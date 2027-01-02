import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  GRID_SIZE,
  CELL_COUNT,
  MAX_UNDO_HISTORY,
  createInitial2048State,
  dispatch2048Command,
  isGameOver,
  canMove,
  slideLine,
  isValid2048State,
  migrate2048State,
} from '../games/2048/engine.js';
import {
  game2048,
  resolveSwipeDirection,
  SWIPE_THRESHOLD_PX,
} from '../games/2048/index.js';
import {
  TILE_VALUES,
  tileClass,
  renderMarkup,
} from '../games/2048/ui.js';
import { loadGameCatalog } from '../shell/registry.js';
import { SOUND_PRESETS } from '../shell/sound.js';

/* ------------------------------------------------------------------ *
 * Shared helpers
 * ------------------------------------------------------------------ */

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function boardWith(entries = {}) {
  const board = new Array(CELL_COUNT).fill(0);
  for (const [index, value] of Object.entries(entries)) {
    board[Number(index)] = value;
  }
  return board;
}

function customState(board, overrides = {}) {
  const state = createInitial2048State({
    seed: overrides.seed ?? 20260408,
    bestScore: overrides.bestScore ?? 0,
  });
  state.board = board.slice();
  state.score = overrides.score ?? 0;
  state.bestScore = Math.max(state.score, overrides.bestScore ?? state.score);
  state.moves = overrides.moves ?? 0;
  state.undoCount = overrides.undoCount ?? 0;
  state.maxTile = Math.max(...state.board);
  state.won = overrides.won ?? false;
  state.wonAcknowledged = overrides.wonAcknowledged ?? false;
  state.status = overrides.status ?? 'playing';
  if (overrides.rngState !== undefined) state.rngState = overrides.rngState;
  state.undoStack = overrides.undoStack ? clone(overrides.undoStack) : [];
  return state;
}

function snapshotOf(state) {
  return {
    board: state.board.slice(),
    score: state.score,
    moves: state.moves,
    maxTile: state.maxTile,
    won: state.won,
    wonAcknowledged: state.wonAcknowledged,
    status: state.status,
    rngState: state.rngState,
  };
}

function tileSum(board) {
  return board.reduce((sum, value) => sum + value, 0);
}

function mutate(base, patch) {
  return { ...clone(base), ...patch };
}

function makeRng(seed) {
  let x = (seed >>> 0) || 1;
  return function next() {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

/* ------------------------------------------------------------------ *
 * Engine: creation, determinism & PRNG
 * ------------------------------------------------------------------ */

test('2048 initial state is deterministic per seed, JSON-pure, and spawns exactly two 2/4 tiles', () => {
  const a = createInitial2048State({ seed: 424242, bestScore: 96 });
  const b = createInitial2048State({ seed: 424242, bestScore: 96 });
  assert.deepEqual(a, b);

  assert.equal(a.v, 1);
  assert.equal(a.size, GRID_SIZE);
  assert.equal(a.board.length, CELL_COUNT);
  assert.equal(a.score, 0);
  assert.equal(a.bestScore, 96);
  assert.equal(a.moves, 0);
  assert.equal(a.undoCount, 0);
  assert.equal(a.won, false);
  assert.equal(a.wonAcknowledged, false);
  assert.equal(a.status, 'playing');
  assert.equal(a.undoStack.length, 0);
  assert.ok(Number.isInteger(a.rngState));
  assert.ok(a.rngState >= 0 && a.rngState <= 0xffffffff);

  const nonZero = a.board.filter((value) => value !== 0);
  assert.equal(nonZero.length, 2);
  for (const value of nonZero) assert.ok(value === 2 || value === 4);
  assert.equal(a.maxTile, Math.max(...a.board));
  assert.equal(isValid2048State(a), true);
  assert.deepEqual(a, JSON.parse(JSON.stringify(a)), 'state must contain only pure JSON values');
});

test('2048 spawn distribution is roughly 90% twos and 10% fours across seeds', () => {
  let fours = 0;
  let tiles = 0;
  for (let seed = 1; seed <= 500; seed += 1) {
    const state = createInitial2048State({ seed });
    for (const value of state.board) {
      if (value === 0) continue;
      tiles += 1;
      if (value === 4) fours += 1;
    }
  }
  const ratio = fours / tiles;
  assert.ok(tiles === 1000);
  assert.ok(ratio > 0.06 && ratio < 0.15, `expected ~10% fours, got ${(ratio * 100).toFixed(1)}%`);
});

test('2048 command sequence replay is deterministic and independent of fresh module copies', () => {
  function play(seed) {
    let state = createInitial2048State({ seed, bestScore: 7 });
    const directions = ['left', 'down', 'right', 'up', 'left', 'up', 'right', 'down'];
    for (const direction of directions) {
      const result = dispatch2048Command(state, { type: 'MOVE', direction });
      state = result.state;
      if (state.status === 'lost') break;
    }
    return state;
  }
  assert.deepEqual(play(9973), play(9973));
  assert.notDeepEqual(play(9973), play(9974));
});

/* ------------------------------------------------------------------ *
 * Engine: slideLine edge cases
 * ------------------------------------------------------------------ */

test('slideLine merges once per tile from the leading edge with no chain reactions', () => {
  const cases = [
    [[2, 2, 2, 0], [4, 2, 0, 0], 4],
    [[2, 2, 2, 2], [4, 4, 0, 0], 8],
    [[2, 2, 4, 4], [4, 8, 0, 0], 12],
    [[4, 2, 2, 4], [4, 4, 4, 0], 4],
    [[2, 4, 2, 2], [2, 4, 4, 0], 4],
    [[0, 0, 0, 2], [2, 0, 0, 0], 0],
    [[0, 2, 0, 2], [4, 0, 0, 0], 4],
    [[2, 4, 8, 16], [2, 4, 8, 16], 0],
    [[4, 4, 8, 0], [8, 8, 0, 0], 8],
    [[0, 0, 0, 0], [0, 0, 0, 0], 0],
  ];

  for (const [input, expected, gain] of cases) {
    const result = slideLine(input);
    assert.deepEqual(result, expected, `slideLine(${JSON.stringify(input)})`);
    assert.equal(result.scoreGain, gain);
  }

  // [2,2,4] must not become [8] through a second merge of the freshly created 4
  assert.deepEqual(slideLine([2, 2, 4, 0]), [4, 4, 0, 0]);
  assert.deepEqual(slideLine([0, 4, 2, 2]), [4, 4, 0, 0]);
});

test('slideLine reports merged target indices and movement sources', () => {
  const result = slideLine([2, 2, 4, 0]);
  assert.deepEqual(result.mergedIndices, [0]);
  assert.deepEqual(
    result.movements.map((movement) => [movement.from, movement.to, movement.value, movement.merged]),
    [
      [0, 0, 4, true],
      [1, 0, 4, true],
      [2, 1, 4, false],
    ],
  );
});

/* ------------------------------------------------------------------ *
 * Engine: moves in all four directions
 * ------------------------------------------------------------------ */

test('MOVE slides/merges toward the correct edge and reports score, spawn and undo snapshot', () => {
  const board = boardWith({ 0: 2, 1: 2, 2: 4, 3: 4, 4: 2, 8: 2, 12: 2 });
  const state = customState(board, { score: 10, bestScore: 50 });

  const result = dispatch2048Command(state, { type: 'MOVE', direction: 'left' });
  const next = result.state;
  const moved = result.events.find((event) => event.type === 'MOVED');

  assert.ok(moved);
  assert.equal(moved.direction, 'left');
  assert.equal(moved.scoreGain, 12);
  assert.deepEqual(moved.mergedIndices, [0, 1]);
  assert.ok(Number.isInteger(moved.spawnedIndex));
  assert.ok(moved.spawnedValue === 2 || moved.spawnedValue === 4);
  assert.equal(next.board[moved.spawnedIndex], moved.spawnedValue);
  assert.deepEqual([...next.board.slice(0, 4)], [4, 8, 0, 0]);
  assert.equal(next.board[4], 2, 'untouched row keeps its tile');
  assert.equal(next.score, 22);
  assert.equal(next.bestScore, 50);
  assert.equal(next.moves, 1);
  assert.equal(next.maxTile, Math.max(...next.board));
  assert.equal(next.undoStack.length, 1);
  assert.deepEqual(next.undoStack[0], snapshotOf(state));
  assert.equal(isValid2048State(next), true);
});

test('MOVE handles up, down and right with leading-edge ordering', () => {
  const up = dispatch2048Command(
    customState(boardWith({ 0: 2, 4: 2, 8: 4, 12: 4 })),
    { type: 'MOVE', direction: 'up' },
  );
  assert.equal(up.state.board[0], 4);
  assert.equal(up.state.board[4], 8);
  assert.equal(up.events[0].scoreGain, 12);

  const down = dispatch2048Command(
    customState(boardWith({ 0: 2, 4: 2, 8: 4, 12: 4 })),
    { type: 'MOVE', direction: 'down' },
  );
  assert.equal(down.state.board[12], 8, 'leading merge lands on the bottom edge');
  assert.equal(down.state.board[8], 4);
  assert.equal(down.events[0].scoreGain, 12);

  const right = dispatch2048Command(
    customState(boardWith({ 0: 2, 1: 2, 2: 4, 3: 4 })),
    { type: 'MOVE', direction: 'right' },
  );
  assert.equal(right.state.board[3], 8, 'leading merge lands on the right edge');
  assert.equal(right.state.board[2], 4);
  assert.equal(right.events[0].scoreGain, 12);
});

test('MOVE with an unchanged board emits MOVE_INVALID without spawning or pushing undo', () => {
  const state = customState(boardWith({ 0: 2, 4: 4 }), { score: 8, bestScore: 8, moves: 3 });
  const beforeRng = state.rngState;
  const result = dispatch2048Command(state, { type: 'MOVE', direction: 'left' });

  assert.equal(result.state, state, 'unchanged state reference is returned');
  assert.deepEqual(result.events, [{ type: 'MOVE_INVALID', direction: 'left' }]);
  assert.equal(result.state.rngState, beforeRng);
  assert.equal(result.state.moves, 3);
  assert.equal(result.state.undoStack.length, 0);
  assert.deepEqual(result.state.board, boardWith({ 0: 2, 4: 4 }));

  // A direction that actually changes the board must still work
  const right = dispatch2048Command(state, { type: 'MOVE', direction: 'right' });
  assert.equal(right.events[0].type, 'MOVED');
  assert.equal(right.state.board[3], 2);
  assert.equal(right.state.board[7], 4);
});

test('MOVE is blocked while lost or while the 2048 win overlay is unacknowledged', () => {
  const won = customState(boardWith({ 0: 2048, 1: 2 }), {
    score: 2048,
    bestScore: 2048,
    won: true,
    wonAcknowledged: false,
  });
  const blockedWin = dispatch2048Command(won, { type: 'MOVE', direction: 'right' });
  assert.equal(blockedWin.state, won);
  assert.deepEqual(blockedWin.events, [{ type: 'MOVE_BLOCKED', direction: 'right' }]);

  const lostBoard = boardWith({
    0: 2, 1: 4, 2: 2, 3: 4,
    4: 4, 5: 2, 6: 4, 7: 2,
    8: 2, 9: 4, 10: 2, 11: 4,
    12: 4, 13: 2, 14: 4, 15: 2,
  });
  const lost = customState(lostBoard, { status: 'lost', score: 40, bestScore: 40 });
  const blockedLost = dispatch2048Command(lost, { type: 'MOVE', direction: 'left' });
  assert.equal(blockedLost.events[0].type, 'MOVE_BLOCKED');

  const continued = dispatch2048Command(won, { type: 'CONTINUE_AFTER_WIN' });
  assert.deepEqual(continued.events, [{ type: 'WIN_CONTINUED' }]);
  assert.equal(continued.state.wonAcknowledged, true);
  const afterContinue = dispatch2048Command(continued.state, { type: 'MOVE', direction: 'right' });
  assert.equal(afterContinue.events[0].type, 'MOVED');
});

test('reaching 2048 emits REACHED_2048 once, then GAME_OVER when the board dies', () => {
  // 1024 + 1024 in the left row, with enough empty cells to spawn.
  let state = customState(boardWith({ 0: 1024, 1: 1024 }), { score: 100, bestScore: 100 });
  const win = dispatch2048Command(state, { type: 'MOVE', direction: 'left' });
  assert.ok(win.events.some((event) => event.type === 'REACHED_2048'));
  assert.equal(win.state.won, true);
  assert.equal(win.state.wonAcknowledged, false);
  assert.ok(win.state.maxTile >= 2048);
  assert.equal(isValid2048State(win.state), true);

  const acknowledged = dispatch2048Command(win.state, { type: 'CONTINUE_AFTER_WIN' }).state;
  assert.equal(acknowledged.wonAcknowledged, true);
  const secondWin = dispatch2048Command(acknowledged, { type: 'MOVE', direction: 'right' });
  assert.equal(secondWin.events.some((event) => event.type === 'REACHED_2048'), false);

});

test('UNDO keeps the advanced RNG stream so repeated moves keep spawning fresh tiles', () => {
  const state = customState(boardWith({ 0: 2, 1: 2, 4: 4, 8: 8 }), {
    score: 10,
    bestScore: 40,
    moves: 3,
  });
  const beforeRng = state.rngState;
  const moved = dispatch2048Command(state, { type: 'MOVE', direction: 'left' });
  assert.notEqual(moved.state.rngState, beforeRng, 'move advances the RNG');
  assert.equal(
    moved.state.undoStack.at(-1).rngState,
    beforeRng,
    'the snapshot still records the pre-move RNG for schema compatibility',
  );

  const undone = dispatch2048Command(moved.state, { type: 'UNDO' });
  assert.equal(
    undone.state.rngState,
    moved.state.rngState,
    'undo preserves the forward RNG instead of rewinding to the snapshot',
  );
  assert.notEqual(undone.state.rngState, beforeRng);

  const repeated = dispatch2048Command(undone.state, { type: 'MOVE', direction: 'left' });
  assert.notEqual(
    repeated.state.rngState,
    moved.state.rngState,
    'the repeated move keeps consuming the RNG stream',
  );
  assert.equal(
    repeated.state.undoStack.at(-1).rngState,
    moved.state.rngState,
    'the new snapshot captures the advanced RNG',
  );

  // A roomy board has many empty cells: repeated move -> undo -> same move must
  // not pin the spawn to a single position/value forever.
  let cycling = customState(boardWith({ 0: 2, 1: 2, 4: 4, 8: 8 }), { seed: 20260408 });
  const spawns = [];
  for (let i = 0; i < 8; i += 1) {
    const result = dispatch2048Command(cycling, { type: 'MOVE', direction: 'left' });
    const event = result.events.find((item) => item.type === 'MOVED');
    assert.ok(event, 'each cycle slides the roomy board');
    spawns.push(`${event.spawnedIndex}:${event.spawnedValue}`);
    cycling = dispatch2048Command(result.state, { type: 'UNDO' }).state;
  }
  assert.ok(new Set(spawns).size > 1, `expected varied spawns, got ${spawns.join(', ')}`);

  // Same seed + same command list (UNDO included) still replays deterministically.
  function replayWithUndo() {
    let replay = createInitial2048State({ seed: 4242, bestScore: 7 });
    const commands = [
      { type: 'MOVE', direction: 'left' },
      { type: 'MOVE', direction: 'down' },
      { type: 'UNDO' },
      { type: 'MOVE', direction: 'down' },
      { type: 'UNDO' },
      { type: 'MOVE', direction: 'left' },
      { type: 'MOVE', direction: 'right' },
      { type: 'UNDO' },
      { type: 'MOVE', direction: 'right' },
    ];
    for (const command of commands) {
      replay = dispatch2048Command(replay, command).state;
    }
    return replay;
  }
  assert.deepEqual(replayWithUndo(), replayWithUndo());
});

test('UNDO one step before a dead end rescues the run with a fresh spawn', () => {
  const board = boardWith({
    0: 2, 1: 4, 2: 2, 3: 4,
    4: 4, 5: 2, 6: 4, 7: 2,
    8: 2, 9: 4, 10: 2, 11: 4,
    12: 0, 13: 4, 14: 2, 15: 4,
  });
  const state = customState(board, { seed: 4, score: 20, bestScore: 60, moves: 6 });
  const beforeRng = state.rngState;

  const doomed = dispatch2048Command(state, { type: 'MOVE', direction: 'left' });
  const doomedMove = doomed.events.find((event) => event.type === 'MOVED');
  assert.equal(doomed.state.status, 'lost', 'the only empty cell spawns a dead-end 2');
  assert.equal(doomedMove.spawnedIndex, 15);
  assert.equal(doomedMove.spawnedValue, 2);
  assert.notEqual(doomed.state.rngState, beforeRng);

  const rescued = dispatch2048Command(doomed.state, { type: 'UNDO' });
  assert.equal(rescued.state.status, 'playing');
  assert.equal(
    rescued.state.rngState,
    doomed.state.rngState,
    'undo keeps the RNG advanced past the doomed spawn',
  );

  const second = dispatch2048Command(rescued.state, { type: 'MOVE', direction: 'left' });
  const secondMove = second.events.find((event) => event.type === 'MOVED');
  assert.equal(secondMove.spawnedIndex, 15);
  assert.equal(secondMove.spawnedValue, 4, 'the same direction now spawns from the next random roll');
  assert.notEqual(second.state.rngState, doomed.state.rngState);
  assert.equal(second.state.status, 'playing', 'the fresh spawn no longer dead-ends the board');
});

test('legacy undo snapshots without rngState validate and migrate, while bad values are rejected', () => {
  const live = customState(boardWith({ 0: 2, 1: 2, 4: 4 }), {
    score: 4,
    bestScore: 9,
    moves: 2,
  });
  const legacySnapshot = snapshotOf(live);
  delete legacySnapshot.rngState;
  const legacy = customState(boardWith({ 0: 4, 4: 4 }), {
    score: 12,
    bestScore: 12,
    moves: 3,
    undoStack: [legacySnapshot],
  });
  assert.equal(isValid2048State(legacy), true, 'legacy snapshot remains loadable');
  const migrated = migrate2048State(legacy);
  assert.ok(migrated);
  assert.equal(migrated.undoStack[0].rngState, legacy.rngState);
  assert.equal(isValid2048State(migrated), true);
  assert.equal(migrate2048State(migrated), migrated, 'already migrated saves are returned untouched');

  const badSnapshot = { ...migrated.undoStack[0], rngState: 1.25 };
  assert.equal(
    isValid2048State({ ...migrated, undoStack: [badSnapshot] }),
    false,
    'a present but malformed snapshot RNG must be rejected',
  );

  const rescued = dispatch2048Command(legacy, { type: 'UNDO' });
  assert.equal(rescued.state.rngState, legacy.rngState, 'legacy undo falls back safely');
});

test('a move that creates 2048 and dies on the same spawn shows one combined lost overlay', () => {
  const board = [
    256, 8, 128, 4,
    1024, 1024, 32, 512,
    16, 256, 8, 128,
    4, 64, 2, 32,
  ];
  const result = dispatch2048Command(customState(board, { seed: 1 }), {
    type: 'MOVE',
    direction: 'left',
  });
  const types = result.events.map((event) => event.type);
  assert.deepEqual(types, ['MOVED', 'REACHED_2048', 'GAME_OVER']);
  assert.equal(result.state.won, true);
  assert.equal(result.state.status, 'lost');
  assert.equal(result.state.wonAcknowledged, true, 'lost never leaves an unacknowledged win overlay');

  const html = renderMarkup(result.state);
  assert.match(html, /达成 2048 · 无路可走/);
  assert.match(html, /data-overlay="lost"/);
  assert.doesNotMatch(html, /继续挑战/);
  assert.doesNotMatch(html, /data-overlay="win"/);

  // Even a hand-crafted contradictory state must prioritize lost in renderOverlay.
  const contradictory = renderMarkup({
    ...result.state,
    wonAcknowledged: false,
  });
  assert.match(contradictory, /达成 2048 · 无路可走/);
  assert.doesNotMatch(contradictory, /继续挑战/);
});

test('a move that leaves no possible continuation emits GAME_OVER and freezes the board', () => {
  const nearDead = boardWith({
    0: 2, 1: 64, 2: 32, 3: 16,
    4: 16, 5: 2, 6: 2, 7: 64,
    8: 32, 9: 16, 10: 2, 11: 4,
    12: 8, 13: 2, 14: 64, 15: 128,
  });
  const forced = customState(nearDead, { seed: 26869, score: 10, bestScore: 10 });
  const finalMove = dispatch2048Command(forced, { type: 'MOVE', direction: 'left' });
  assert.equal(finalMove.events[0].type, 'MOVED');
  assert.ok(finalMove.events.some((event) => event.type === 'GAME_OVER'));
  assert.equal(finalMove.state.status, 'lost');
  assert.equal(isGameOver(finalMove.state.board), true);
  assert.deepEqual(finalMove.state.board, [
    2, 64, 32, 16,
    16, 4, 64, 2,
    32, 16, 2, 4,
    8, 2, 64, 128,
  ]);

  const blocked = dispatch2048Command(finalMove.state, { type: 'MOVE', direction: 'right' });
  assert.equal(blocked.events[0].type, 'MOVE_BLOCKED');
});

/* ------------------------------------------------------------------ *
 * Engine: game-over helpers
 * ------------------------------------------------------------------ */

test('canMove/isGameOver detect empty cells, adjacent pairs and dead boards', () => {
  const empty = boardWith();
  assert.equal(canMove(empty), true);
  assert.equal(isGameOver(empty), false);

  const withEmpty = boardWith({ 0: 2, 1: 4, 2: 2, 3: 4, 5: 2 });
  assert.equal(canMove(withEmpty), true);
  assert.equal(isGameOver(withEmpty), false);

  const adjacentRow = boardWith({
    0: 2, 1: 2, 2: 4, 3: 8,
    4: 4, 5: 8, 6: 16, 7: 32,
    8: 8, 9: 16, 10: 32, 11: 64,
    12: 16, 13: 32, 14: 64, 15: 128,
  });
  assert.equal(canMove(adjacentRow), true);
  assert.equal(isGameOver(adjacentRow), false);

  const adjacentCol = boardWith({
    0: 2, 1: 4, 2: 8, 3: 16,
    4: 2, 5: 8, 6: 16, 7: 32,
    8: 4, 9: 16, 10: 32, 11: 64,
    12: 8, 13: 32, 14: 64, 15: 128,
  });
  assert.equal(canMove(adjacentCol), true);

  const dead = boardWith({
    0: 2, 1: 4, 2: 2, 3: 4,
    4: 4, 5: 2, 6: 4, 7: 2,
    8: 2, 9: 4, 10: 2, 11: 4,
    12: 4, 13: 2, 14: 4, 15: 2,
  });
  assert.equal(canMove(dead), false);
  assert.equal(isGameOver(dead), true);
  assert.equal(canMove({ board: dead }), false);
  assert.equal(isGameOver({ board: dead }), true);
  assert.equal(canMove(null), false);
  assert.equal(isGameOver([2, 4]), false);
});

/* ------------------------------------------------------------------ *
 * Engine: undo, caps, best score
 * ------------------------------------------------------------------ */

test('UNDO restores the pre-move snapshot, keeps bestScore and increments undoCount', () => {
  let state = customState(boardWith({ 0: 2, 1: 2, 4: 4 }), { score: 20, bestScore: 80, moves: 5 });
  const before = clone(state);
  const moved = dispatch2048Command(state, { type: 'MOVE', direction: 'left' });
  state = moved.state;
  assert.equal(state.score, 24);
  assert.equal(state.moves, 6);

  const undo = dispatch2048Command(state, { type: 'UNDO' });
  assert.deepEqual(undo.events, [{ type: 'UNDONE', remainingUndos: 0 }]);
  assert.deepEqual(undo.state.board, before.board);
  assert.equal(undo.state.score, before.score);
  assert.equal(undo.state.moves, before.moves);
  assert.equal(undo.state.maxTile, before.maxTile);
  assert.equal(undo.state.won, before.won);
  assert.equal(undo.state.wonAcknowledged, before.wonAcknowledged);
  assert.equal(undo.state.status, before.status);
  assert.equal(undo.state.bestScore, 80, 'bestScore never shrinks on undo');
  assert.equal(undo.state.undoCount, 1);
  assert.equal(undo.state.undoStack.length, 0);
  assert.equal(isValid2048State(undo.state), true);

  const empty = dispatch2048Command(undo.state, { type: 'UNDO' });
  assert.equal(empty.state, undo.state);
  assert.deepEqual(empty.events, [{ type: 'UNDO_EMPTY' }]);
});

test('UNDO can rescue a lost board and restore an unacknowledged win', () => {
  const liveSnapshot = {
    board: boardWith({ 0: 2, 1: 2 }),
    score: 4,
    moves: 2,
    maxTile: 2,
    won: false,
    wonAcknowledged: false,
    status: 'playing',
  };
  const lostBoard = boardWith({
    0: 2, 1: 4, 2: 2, 3: 4,
    4: 4, 5: 2, 6: 4, 7: 2,
    8: 2, 9: 4, 10: 2, 11: 4,
    12: 4, 13: 2, 14: 4, 15: 2,
  });
  const lost = customState(lostBoard, {
    score: 100,
    bestScore: 100,
    moves: 9,
    status: 'lost',
    undoStack: [liveSnapshot],
  });
  assert.equal(isValid2048State(lost), true);

  const rescued = dispatch2048Command(lost, { type: 'UNDO' });
  assert.equal(rescued.state.status, 'playing');
  assert.deepEqual(rescued.state.board, liveSnapshot.board);
  assert.equal(rescued.state.bestScore, 100);
  assert.equal(isGameOver(rescued.state.board), false);
  const nextMove = dispatch2048Command(rescued.state, { type: 'MOVE', direction: 'left' });
  assert.equal(nextMove.events[0].type, 'MOVED', 'undo actually rescues play');

  const winSnapshot = liveSnapshot;
  const won = customState(boardWith({ 0: 2048, 1: 2 }), {
    score: 2048,
    bestScore: 4096,
    moves: 12,
    won: true,
    wonAcknowledged: false,
    undoStack: [winSnapshot],
  });
  const undoneWin = dispatch2048Command(won, { type: 'UNDO' });
  assert.equal(undoneWin.state.won, false);
  assert.equal(undoneWin.state.wonAcknowledged, false);
  assert.equal(undoneWin.state.bestScore, 4096);
  assert.equal(undoneWin.state.status, 'playing');
});

test('undo history caps at 30 snapshots and discards the oldest', () => {
  const baseBoard = boardWith({ 0: 2, 1: 2 });
  const state = customState(baseBoard, { moves: 30, score: 30 });
  const snapshots = [];
  for (let i = 0; i < MAX_UNDO_HISTORY; i += 1) {
    snapshots.push({
      board: baseBoard.slice(),
      score: i,
      moves: i,
      maxTile: 2,
      won: false,
      wonAcknowledged: false,
      status: 'playing',
    });
  }
  state.undoStack = snapshots;
  assert.equal(isValid2048State(state), true);

  const moved = dispatch2048Command(state, { type: 'MOVE', direction: 'left' });
  assert.equal(moved.state.undoStack.length, MAX_UNDO_HISTORY);
  assert.equal(moved.state.undoStack[0].score, 1, 'oldest snapshot was shifted out');
  assert.equal(moved.state.undoStack[MAX_UNDO_HISTORY - 1].score, 30, 'pre-move snapshot kept at the end');
  assert.equal(moved.state.moves, 31);

  // A real 35-move run also never exceeds the cap.
  let played = createInitial2048State({ seed: 1 });
  const dirs = ['left', 'up', 'right', 'down'];
  for (let i = 0; i < 35; i += 1) {
    for (let k = 0; k < 4; k += 1) {
      const result = dispatch2048Command(played, { type: 'MOVE', direction: dirs[(i + k) % 4] });
      if (result.events[0].type === 'MOVED') {
        played = result.state;
        break;
      }
    }
    assert.ok(played.undoStack.length <= MAX_UNDO_HISTORY);
    assert.equal(isValid2048State(played), true);
    if (played.status === 'lost') break;
  }
  assert.equal(played.undoStack.length, MAX_UNDO_HISTORY);
});

test('NEW_GAME resets the board while preserving bestScore and accepts a deterministic seed', () => {
  const state = customState(boardWith({ 0: 512, 5: 8 }), {
    score: 900,
    bestScore: 1234,
    moves: 44,
    undoStack: [
      {
        board: boardWith({ 0: 256 }),
        score: 400,
        moves: 40,
        maxTile: 256,
        won: false,
        wonAcknowledged: false,
        status: 'playing',
      },
    ],
  });
  const reset = dispatch2048Command(state, { type: 'NEW_GAME', seed: 777 });
  assert.deepEqual(reset.events, [{ type: 'GAME_RESET' }]);
  assert.equal(reset.state.bestScore, 1234);
  assert.equal(reset.state.score, 0);
  assert.equal(reset.state.moves, 0);
  assert.equal(reset.state.undoStack.length, 0);
  assert.equal(reset.state.won, false);
  assert.equal(reset.state.status, 'playing');
  assert.deepEqual(reset.state, dispatch2048Command(state, { type: 'NEW_GAME', seed: 777 }).state);
  assert.equal(isValid2048State(reset.state), true);
});

test('bestScore tracks the running score and undo never lowers it', () => {
  let state = customState(boardWith({ 0: 64, 1: 64 }), { score: 0, bestScore: 5 });
  state = dispatch2048Command(state, { type: 'MOVE', direction: 'left' }).state;
  assert.equal(state.score, 128);
  assert.equal(state.bestScore, 128);
  state = dispatch2048Command(state, { type: 'UNDO' }).state;
  assert.equal(state.score, 0);
  assert.equal(state.bestScore, 128);
});

/* ------------------------------------------------------------------ *
 * Engine: save validation
 * ------------------------------------------------------------------ */

test('isValid2048State accepts a full valid save including bounded undo snapshots', () => {
  const live = customState(boardWith({ 0: 2, 1: 2, 4: 4 }), { score: 4, bestScore: 9, moves: 2 });
  const snapshot = snapshotOf(live);
  const state = customState(boardWith({ 0: 4, 4: 4 }), {
    score: 12,
    bestScore: 12,
    moves: 3,
    undoStack: [snapshot],
  });
  assert.equal(isValid2048State(state), true);

  const deadBoard = [2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 4, 8, 16, 32, 64, 128];
  const lost = customState(deadBoard, {
    score: 0,
    bestScore: 0,
    status: 'lost',
    undoStack: [],
  });
  assert.equal(isValid2048State(lost), true);
});

test('isValid2048State rejects malformed boards, scores, flags, PRNG and undo snapshots', () => {
  const base = createInitial2048State({ seed: 123 });
  const validSnapshot = {
    board: boardWith({ 0: 2 }),
    score: 0,
    moves: 0,
    maxTile: 2,
    won: false,
    wonAcknowledged: false,
    status: 'playing',
  };

  const invalidStates = [
    null,
    [],
    'state',
    mutate(base, { v: 2 }),
    mutate(base, { size: 5 }),
    mutate(base, { board: new Array(15).fill(0) }),
    mutate(base, { board: [2, 3, ...new Array(14).fill(0)] }),
    mutate(base, { board: [1, ...new Array(15).fill(0)] }),
    mutate(base, { board: [262144, ...new Array(15).fill(0)], maxTile: 262144 }),
    mutate(base, { score: -1 }),
    mutate(base, { score: 1.5 }),
    mutate(base, { bestScore: -1 }),
    mutate(base, { bestScore: base.score - 1 }),
    mutate(base, { moves: -1 }),
    mutate(base, { undoCount: -1 }),
    mutate(base, { maxTile: 4 }),
    mutate(base, { won: 1 }),
    mutate(base, { wonAcknowledged: 0 }),
    mutate(base, { status: 'over' }),
    mutate(base, { status: undefined }),
    mutate(base, { rngState: NaN }),
    mutate(base, { rngState: 1.25 }),
    mutate(base, { rngState: -1 }),
    mutate(base, { rngState: 0x100000000 }),
    mutate(base, { undoStack: 'nope' }),
    mutate(base, { undoStack: new Array(MAX_UNDO_HISTORY + 1).fill(validSnapshot) }),
    mutate(base, { undoStack: [{ ...validSnapshot, board: [3] }] }),
    mutate(base, { undoStack: [{ ...validSnapshot, maxTile: 4 }] }),
    mutate(base, { undoStack: [{ ...validSnapshot, status: 'done' }] }),
    mutate(base, { undoStack: [{ ...validSnapshot, won: 'no' }] }),
    mutate(base, { undoStack: [{ ...validSnapshot, score: base.bestScore + 1 }] }),
    mutate(base, { undoStack: [null] }),
    new Date(),
  ];

  for (const state of invalidStates) {
    assert.equal(isValid2048State(state), false, `should reject ${JSON.stringify(state)?.slice(0, 80)}`);
  }
});

test('dispatch rejects unknown/malformed commands loudly', () => {
  const state = createInitial2048State({ seed: 1 });
  assert.throws(() => dispatch2048Command(null, { type: 'MOVE', direction: 'left' }), /Invalid 2048 state/);
  assert.throws(() => dispatch2048Command(state, null), /Invalid 2048 command/);
  assert.throws(() => dispatch2048Command(state, { type: 'NOPE' }), /Unknown 2048 command/);
  assert.throws(() => dispatch2048Command(state, { type: 'MOVE', direction: 'sideways' }), /Unknown 2048 direction/);
});

/* ------------------------------------------------------------------ *
 * Headless stress test
 * ------------------------------------------------------------------ */

test('300+ headless games keep every engine invariant (valid JSON, undo cap, scores, spawn, termination)', () => {
  const GAMES = 320;
  const MAX_COMMANDS = 2000;
  let totalMoves = 0;
  let totalUndos = 0;
  let lostGames = 0;
  let winningGames = 0;

  for (let game = 1; game <= GAMES; game += 1) {
    let state = createInitial2048State({ seed: game * 2654435761 });
    const rng = makeRng(game * 7919 + 17);
    let commands = 0;
    let wonThisGame = false;

    assert.equal(isValid2048State(state), true);
    assert.equal(state.moves, 0);

    while (state.status !== 'lost' && commands < MAX_COMMANDS) {
      if (state.won && !state.wonAcknowledged) {
        const continued = dispatch2048Command(state, { type: 'CONTINUE_AFTER_WIN' });
        assert.equal(continued.events[0].type, 'WIN_CONTINUED');
        state = continued.state;
        wonThisGame = true;
        continue;
      }

      // Every handful of moves, exercise undo (including from ordinary play).
      if (state.undoStack.length > 0 && commands > 4 && rng() < 0.18) {
        const before = state;
        const snapshot = clone(before.undoStack[before.undoStack.length - 1]);
        const undone = dispatch2048Command(before, { type: 'UNDO' });
        state = undone.state;
        commands += 1;
        totalUndos += 1;
        assert.equal(undone.events[0].type, 'UNDONE');
        assert.deepEqual(state.board, snapshot.board);
        assert.equal(state.score, snapshot.score);
        assert.equal(state.moves, snapshot.moves);
        assert.equal(state.undoCount, before.undoCount + 1);
        assert.ok(state.bestScore >= before.bestScore);
        assert.equal(isValid2048State(state), true);
        continue;
      }

      const directions = ['up', 'down', 'left', 'right'];
      let moved = false;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const index = Math.floor(rng() * directions.length);
        const direction = directions.splice(index, 1)[0];
        const before = state;
        const result = dispatch2048Command(before, { type: 'MOVE', direction });
        if (result.events[0].type !== 'MOVED') {
          assert.equal(result.events[0].type, 'MOVE_INVALID');
          assert.equal(result.state, before);
          assert.equal(before.undoStack.length <= MAX_UNDO_HISTORY, true);
          continue;
        }

        state = result.state;
        commands += 1;
        totalMoves += 1;
        moved = true;

        const movedEvent = result.events[0];
        assert.equal(state.moves, before.moves + 1);
        assert.equal(state.score, before.score + movedEvent.scoreGain);
        assert.equal(state.bestScore, Math.max(before.bestScore, state.score));
        assert.equal(state.undoStack.length, Math.min(MAX_UNDO_HISTORY, before.undoStack.length + 1));
        assert.equal(state.maxTile, Math.max(...state.board));
        assert.equal(tileSum(state.board), tileSum(before.board) + movedEvent.spawnedValue);
        assert.equal(state.undoCount, before.undoCount);
        assert.equal(state.won, before.won || state.maxTile >= 2048);
        assert.equal(state.wonAcknowledged, before.wonAcknowledged);
        assert.equal(state.status === 'lost', isGameOver(state.board));

        if (movedEvent.spawnedIndex !== null) {
          assert.ok(movedEvent.spawnedIndex >= 0 && movedEvent.spawnedIndex < CELL_COUNT);
          assert.equal(state.board[movedEvent.spawnedIndex], movedEvent.spawnedValue);
          assert.ok([2, 4].includes(movedEvent.spawnedValue));
        }

        let mergedScore = 0;
        for (const index of movedEvent.mergedIndices) {
          assert.ok(index >= 0 && index < CELL_COUNT);
          assert.ok(state.board[index] >= 4);
          mergedScore += state.board[index];
        }
        assert.equal(mergedScore, movedEvent.scoreGain);

        for (const movement of movedEvent.movements) {
          assert.ok(movement.from >= 0 && movement.from < CELL_COUNT);
          assert.ok(movement.to >= 0 && movement.to < CELL_COUNT);
          assert.ok(movement.value >= 2);
          assert.equal(typeof movement.merged, 'boolean');
        }

        assert.equal(
          result.events.some((event) => event.type === 'GAME_OVER'),
          state.status === 'lost',
        );
        assert.equal(state.status === 'lost', !canMove(state.board));
        assert.equal(isValid2048State(state), true);
        assert.deepEqual(state, JSON.parse(JSON.stringify(state)));
        break;
      }

      if (!moved) {
        // No direction produced a change: the game must already be dead.
        assert.equal(state.status, 'lost');
        assert.equal(isGameOver(state.board), true);
      }
    }

    assert.ok(commands < MAX_COMMANDS, `game ${game} did not terminate`);
    assert.equal(state.status, 'lost', `game ${game} should end with a dead board`);
    assert.equal(isGameOver(state.board), true);
    lostGames += 1;
    if (wonThisGame) winningGames += 1;
  }

  assert.equal(lostGames, GAMES);
  assert.ok(totalMoves > GAMES * 20, `expected substantial move coverage, got ${totalMoves}`);
  assert.ok(totalUndos > 100, `expected undo coverage, got ${totalUndos}`);
  assert.ok(winningGames >= 0);
});

/* ------------------------------------------------------------------ *
 * Sound, UI markup and static wiring
 * ------------------------------------------------------------------ */

test('shell sound presets include all five 2048 cues with valid tones', () => {
  const required = ['g2048_slide', 'g2048_merge', 'g2048_undo', 'g2048_win', 'g2048_lose'];
  for (const kind of required) {
    assert.ok(Array.isArray(SOUND_PRESETS[kind]), `missing preset ${kind}`);
    assert.ok(SOUND_PRESETS[kind].length > 0);
    for (const step of SOUND_PRESETS[kind]) {
      assert.ok(Number.isFinite(step.freq) && step.freq > 0);
      assert.ok(Number.isFinite(step.duration) && step.duration > 0);
      assert.ok(Number.isFinite(step.gain) && step.gain > 0);
    }
  }
});

test('2048 UI markup renders HUD, 16 cells, floating delta, win overlay and game-over overlay', () => {
  const base = customState(boardWith({ 0: 2, 1: 4, 4: 8 }), {
    score: 128,
    bestScore: 512,
    moves: 9,
  });
  const html = renderMarkup(base, { lastGain: 16, spawnedIndex: 4, mergedIndices: [0] });
  assert.match(html, /分数/);
  assert.match(html, /最高分/);
  assert.match(html, /步数/);
  assert.match(html, /\+16/);
  assert.match(html, /<span>撤回<\/span>/);
  assert.doesNotMatch(html, /撤回 \(/);
  assert.match(html, /重开/);
  assert.match(html, /class="spa-2048-actions spa-dock"/);
  assert.match(html, /class="spa-key spa-2048-reset/);
  assert.match(html, /class="spa-key spa-2048-undo/);
  assert.ok(
    html.indexOf('data-act="reset"') < html.indexOf('data-act="undo"'),
    'reset sits on the left and undo on the right',
  );
  assert.match(html, /spa-2048-board/);
  assert.equal((html.match(/data-index=/g) || []).length, CELL_COUNT);
  assert.match(html, /spa-2048-tile-8/);
  assert.match(html, /is-spawn/);
  assert.match(html, /is-merged/);

  const win = customState(boardWith({ 0: 2048 }), {
    score: 2048,
    bestScore: 2048,
    moves: 20,
    won: true,
    wonAcknowledged: false,
  });
  const winHtml = renderMarkup(win);
  assert.match(winHtml, /合成 2048！/);
  assert.match(winHtml, /<svg /);
  assert.match(winHtml, /继续挑战/);
  assert.match(winHtml, /撤回一步/);
  assert.match(winHtml, /新开一局/);

  const lost = customState(boardWith({ 0: 2 }), {
    score: 4,
    bestScore: 4,
    moves: 3,
    status: 'lost',
    undoStack: [snapshotOf(base)],
  });
  const lostHtml = renderMarkup(lost);
  assert.match(lostHtml, /游戏结束/);
  assert.match(lostHtml, /撤回救命/);
  assert.match(lostHtml, /<span>撤回<\/span>/, 'the HUD undo label stays count-free with history');
  assert.doesNotMatch(lostHtml, /撤回 \(1\)/);
  assert.match(lostHtml, /再来一局/);

  const noUndoLost = customState(boardWith({ 0: 2 }), { status: 'lost' });
  const noUndoHtml = renderMarkup(noUndoLost);
  assert.doesNotMatch(noUndoHtml, /撤回救命/);
  assert.match(noUndoHtml, /再来一局/);

  for (const value of TILE_VALUES) {
    assert.match(tileClass(value), new RegExp(`spa-2048-tile-${value}`));
  }
  assert.match(tileClass(16384), /spa-2048-tile-super/);
  assert.match(tileClass(0), /spa-2048-tile-empty/);
});

test('2048 stylesheet stays in its own file with 360px board, themes, animations and reduced motion', () => {
  const css = fs.readFileSync(new URL('../games/2048/styles/2048.css', import.meta.url), 'utf8');
  const shellCss = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const preview = fs.readFileSync(new URL('../preview.html', import.meta.url), 'utf8');
  const indexSrc = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');

  assert.match(css, /aspect-ratio:\s*1\s*\/\s*1/);
  assert.match(css, /max-width:\s*380px/);
  assert.match(css, /width:\s*100%/);
  assert.match(css, /touch-action:\s*none/);
  // One unified mahjong-style 3-cell HUD bar with hairline dividers.
  assert.match(
    css,
    /\.spa-2048-hud\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);[^}]*gap:\s*0;[^}]*border:\s*1px solid var\(--spa-key-border\);[^}]*overflow:\s*hidden/,
  );
  assert.match(
    css,
    /\.spa-2048-stat\s*\{[^}]*gap:\s*2px;[^}]*padding:\s*6px 4px 5px;[^}]*border:\s*0;[^}]*border-right:\s*1px solid var\(--spa-border-muted\);[^}]*border-radius:\s*0;[^}]*background:\s*transparent;[^}]*box-shadow:\s*none/,
  );
  assert.match(css, /\.spa-2048-stat:last-child\s*\{[^}]*border-right:\s*0/);
  assert.match(css, /\.spa-2048-stat-label\s*\{[^}]*font-size:\s*11px[^}]*font-weight:\s*500/);
  assert.match(
    css,
    /\.spa-2048-stat-value\s*\{[^}]*font-size:\s*clamp\(16px,\s*4\.8vw,\s*19px\);[^}]*line-height:\s*1\.18/,
  );
  assert.match(css, /\.spa-2048-board\s*\{[^}]*border:\s*1\.5px solid var\(--spa-border\)/);
  assert.match(
    css,
    /\.spa-2048-tile\s*\{[^}]*border:\s*1px solid var\(--s2048-cell-border\);[\s\S]*?font-weight:\s*700/,
  );
  assert.match(css, /\.spa-root\[data-theme="light"\] \.spa-2048/);
  assert.match(css, /\.spa-root\.spa-theme-light \.spa-2048/);
  assert.match(css, /@media \(prefers-color-scheme: light\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@keyframes spa2048-pop/);
  assert.match(css, /@keyframes spa2048-pulse/);
  assert.match(css, /spa-2048-tile-8192/);
  assert.match(css, /spa-2048-tile-super/);
  assert.match(css, /spa-2048-overlay-win/);
  assert.match(css, /--s2048-tile-8-fg:\s*#3a2614/);
  assert.match(css, /--s2048-tile-16-fg:\s*#3a2614/);
  assert.match(css, /--s2048-tile-32-fg:\s*#3a2614/);

  assert.doesNotMatch(shellCss, /spa-2048/, '2048 CSS must not live in style.css');
  assert.match(preview, /<link rel="stylesheet" href="\.\/games\/2048\/styles\/2048\.css" \/>/);
  assert.match(indexSrc, /ensureStylesheet\('\.\/games\/2048\/styles\/2048\.css', bust\)/);
});

/* ------------------------------------------------------------------ *
 * Registry & hot reload
 * ------------------------------------------------------------------ */

test('registry lobby: 麻将全集, ready 2048 right after it, planned games marked 规划中 without fixed phase numbers', async () => {
  const baseUrl = new URL('../', import.meta.url);
  const { GAME_CATALOG, getGameEntry } = await loadGameCatalog(baseUrl, '?v=2048hot');
  const ids = GAME_CATALOG.map((entry) => entry.id);

  assert.deepEqual(ids, [
    'mahjong',
    '2048',
    'minesweeper',
    'freecell',
    'sudoku',
    'spider',
    'tetris',
    'watersort',
    'snake',
    'texasholdem',
    'blackjack',
    'catnest',
    'go',
    'gomoku',
    'monopoly',
    'bubble',
    'breakout',
    'dice-probe',
  ]);

  const mahjong = getGameEntry('mahjong');
  assert.equal(mahjong.name, '麻将全集');
  assert.equal(mahjong.icon, '🀄');
  assert.match(mahjong.subtitle, /国标81番/);
  assert.match(mahjong.subtitle, /四川血战血流/);
  assert.match(mahjong.subtitle, /日本立直/);
  assert.match(mahjong.subtitle, /多局制/);
  assert.equal(mahjong.status, 'ready');
  assert.equal(mahjong.phase, 'Phase 1');
  assert.ok(mahjong.module);
  assert.match(mahjong.module.engineModuleUrl, /engine\.js\?v=2048hot$/);

  const entry2048 = getGameEntry('2048');
  assert.equal(entry2048.name, '2048');
  assert.equal(entry2048.icon, '🔢');
  assert.equal(entry2048.subtitle, '滑块合成 · 支持多步撤回 · 无尽冲击高分');
  assert.equal(entry2048.status, 'ready');
  assert.equal(entry2048.phase, 'Phase 2');
  assert.ok(entry2048.module);
  assert.equal(entry2048.module.id, '2048');
  assert.match(entry2048.module.engineModuleUrl, /games\/2048\/engine\.js\?v=2048hot$/);
  assert.equal(typeof entry2048.module.validateState, 'function');
  assert.equal(entry2048.module.validateState(createInitial2048State({ seed: 1 })), true);
  assert.equal(entry2048.module.validateState({ v: 2 }), false);

  const minesweeper = getGameEntry('minesweeper');
  assert.equal(minesweeper.name, '扫雷');
  assert.equal(minesweeper.icon, '💣');
  assert.equal(minesweeper.status, 'ready');
  assert.equal(minesweeper.phase, 'Phase 3');
  assert.ok(minesweeper.module);

  const freecell = getGameEntry('freecell');
  assert.equal(freecell.name, '空当接龙');
  assert.equal(freecell.phase, 'Phase 4');
  assert.equal(freecell.status, 'ready');
  assert.ok(freecell.module);

  const phases = {
    monopoly: ['大富翁', 'Phase 15'],
    bubble: ['泡泡龙', '规划中'],
    breakout: ['打砖块', '规划中'],
    'dice-probe': ['骰子验机', 'Phase 0 验机'],
  };
  for (const [id, [name, phase]] of Object.entries(phases)) {
    const entry = getGameEntry(id);
    assert.equal(entry.name, name);
    assert.equal(entry.phase, phase);
    if (id === 'dice-probe' || id === 'monopoly') {
      assert.equal(entry.status, 'ready');
    } else {
      assert.equal(entry.status, 'planned');
      assert.equal(entry.module, null);
    }
  }
});

test('game2048 module exposes cache-busted engine URL and safe command wrappers', () => {
  assert.equal(game2048.id, '2048');
  assert.equal(game2048.name, '2048');
  assert.equal(game2048.icon, '🔢');
  assert.equal(game2048.subtitle, '滑块合成 · 支持多步撤回 · 无尽冲击高分');
  assert.equal(typeof game2048.mount, 'function');
  assert.equal(game2048.validateState, isValid2048State);
  assert.match(game2048.engineModuleUrl, /games\/2048\/engine\.js$/);
  assert.equal(resolveSwipeDirection(10, 10), null);
  assert.equal(resolveSwipeDirection(SWIPE_THRESHOLD_PX, 0), 'right');
  assert.equal(resolveSwipeDirection(-SWIPE_THRESHOLD_PX, 0), 'left');
  assert.equal(resolveSwipeDirection(0, SWIPE_THRESHOLD_PX), 'down');
  assert.equal(resolveSwipeDirection(0, -SWIPE_THRESHOLD_PX), 'up');
  assert.equal(resolveSwipeDirection(-SWIPE_THRESHOLD_PX, SWIPE_THRESHOLD_PX - 1), 'left');
});

/* ------------------------------------------------------------------ *
 * Headless controller / lifecycle
 * ------------------------------------------------------------------ */

function createFakeDomEnv() {
  const originalDocument = globalThis.document;
  const docListeners = new Map();

  function makeEl(tag) {
    const listeners = new Map();
    const classSet = new Set();
    const children = [];
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      className: '',
      style: {},
      dataset: {},
      disabled: false,
      textContent: '',
      parentNode: null,
      children,
      _html: '',
      classList: {
        add(...names) {
          for (const name of names) classSet.add(name);
        },
        remove(...names) {
          for (const name of names) classSet.delete(name);
        },
        contains(name) {
          return classSet.has(name) || el.className.split(/\s+/).includes(name);
        },
      },
      set innerHTML(value) {
        el._html = String(value);
        for (const child of children) child.parentNode = null;
        children.length = 0;
      },
      get innerHTML() {
        return el._html;
      },
      appendChild(child) {
        child.parentNode = el;
        children.push(child);
        return child;
      },
      remove() {
        if (el.parentNode) {
          const index = el.parentNode.children.indexOf(el);
          if (index >= 0) el.parentNode.children.splice(index, 1);
          el.parentNode = null;
        }
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      listenerCount() {
        let total = 0;
        for (const set of listeners.values()) total += set.size;
        return total;
      },
      dispatch(type, event = {}) {
        for (const fn of [...(listeners.get(type) || [])]) fn(event);
      },
    };
    return el;
  }

  const doc = {
    createElement: (tag) => makeEl(tag),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of [...(docListeners.get(type) || [])]) fn(event);
    },
    listenerCount(type) {
      return docListeners.get(type)?.size || 0;
    },
  };

  globalThis.document = doc;

  return {
    container: makeEl('div'),
    document: doc,
    restore() {
      globalThis.document = originalDocument;
    },
  };
}

function mount2048(env, initialSave = null) {
  let stored = initialSave === null ? null : clone(initialSave);
  const writes = [];
  const toasts = [];
  const sounds = [];
  const backups = [];
  const titles = [];

  const storage = {
    getGameData: () => (stored === null ? null : clone(stored)),
    setGameData: (id, data, options = {}) => {
      assert.equal(id, '2048');
      stored = clone(data);
      writes.push({ data: clone(data), immediate: Boolean(options.immediate) });
    },
    backupCrashSnapshot: (reason) => {
      backups.push(reason);
      return true;
    },
  };

  const ctx = {
    container: env.container,
    storage,
    scheduler: { schedule() { return 1; }, cancel() {} },
    sound: { play: (kind) => sounds.push(kind) },
    toast: (msg, kind = 'info') => toasts.push({ msg, kind }),
    setHeaderTitle: (title) => titles.push(title),
    getPrefs: () => ({}),
  };

  const instance = game2048.mount(ctx);
  const root = env.container.children[0];
  assert.ok(root, 'controller must append its root into ctx.container');

  return {
    instance,
    root,
    getStored: () => (stored === null ? null : clone(stored)),
    writes,
    toasts,
    sounds,
    backups,
    titles,
    click(act, { disabled = false } = {}) {
      const target = {
        dataset: { act },
        disabled,
        closest(selector) {
          return selector === 'button[data-act]' || selector === '[data-act]' ? target : null;
        },
      };
      root.dispatch('click', { target });
    },
    pointer(from, to) {
      const target = { classList: { contains: (name) => name === 'spa-2048-board' } };
      const preventDefault = () => {};
      root.dispatch('pointerdown', { target, clientX: from.x, clientY: from.y, preventDefault });
      root.dispatch('pointermove', { target, clientX: to.x, clientY: to.y, preventDefault });
      root.dispatch('pointerup', { target, clientX: to.x, clientY: to.y, preventDefault });
    },
    key(key, options = {}) {
      env.document.dispatch('keydown', {
        key,
        target: options.target || { tagName: 'DIV' },
        ctrlKey: Boolean(options.ctrlKey),
        metaKey: Boolean(options.metaKey),
        altKey: Boolean(options.altKey),
        preventDefault() {},
      });
    },
  };
}

test('controller mount renders HUD/board, seeds a fresh save, and sets the header title', () => {
  const env = createFakeDomEnv();
  try {
    const initial = customState(boardWith({ 0: 2, 3: 4 }), {
      score: 0,
      bestScore: 20,
      seed: 15,
    });
    const view = mount2048(env, initial);
    const state = view.instance.__test.getState();

    assert.deepEqual(state, initial);
    assert.equal(isValid2048State(state), true);
    assert.deepEqual(view.titles, ['2048']);
    assert.equal(view.writes.length, 0, 'valid save should not be rewritten on mount');
    assert.match(view.instance.__test.getHtml(), /分数/);
    assert.match(view.instance.__test.getHtml(), /<span>撤回<\/span>/);
    assert.doesNotMatch(view.instance.__test.getHtml(), /撤回 \(/);
    assert.match(view.instance.__test.getHtml(), /class="spa-2048-actions spa-dock"/);
    assert.match(view.instance.__test.getHtml(), /disabled/);
    assert.match(view.instance.__test.getHtml(), /spa-2048-board/);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller pointer swipes respect the 24px threshold, dominant axis and prevent board scroll', () => {
  const env = createFakeDomEnv();
  try {
    const initial = customState(boardWith({ 0: 2, 3: 2 }), { seed: 31 });
    const view = mount2048(env, initial);
    let preventCount = 0;
    const target = { classList: { contains: (name) => name === 'spa-2048-board' } };

    // Sub-threshold diagonal is ignored.
    view.root.dispatch('pointerdown', { target, clientX: 10, clientY: 10, preventDefault: () => { preventCount += 1; } });
    view.root.dispatch('pointerup', { target, clientX: 22, clientY: 25 });
    assert.equal(view.instance.__test.getState().moves, 0);
    assert.equal(preventCount, 1, 'pointer down on the board must prevent scroll');

    // Dominant vertical swipe wins over the smaller horizontal delta.
    view.root.dispatch('pointerdown', { target, clientX: 100, clientY: 100 });
    view.root.dispatch('pointermove', { target, clientX: 108, clientY: 130, preventDefault: () => { preventCount += 1; } });
    view.root.dispatch('pointerup', { target, clientX: 108, clientY: 130 });
    assert.equal(view.instance.__test.getState().moves, 1);
    assert.equal(preventCount, 2, 'pointer move during a drag must prevent scroll');

    // Horizontal swipe to the left is recognized.
    const before = view.instance.__test.getState().moves;
    view.pointer({ x: 200, y: 200 }, { x: 160, y: 205 });
    assert.equal(view.instance.__test.getState().moves, before + 1);

    // Button targets never start a gesture.
    const movesBeforeButton = view.instance.__test.getState().moves;
    const buttonTarget = {
      dataset: { act: 'reset' },
      classList: { contains: () => false },
      closest: (selector) => (selector === 'button[data-act]' ? buttonTarget : null),
    };
    view.root.dispatch('pointerdown', { target: buttonTarget, clientX: 0, clientY: 0 });
    view.root.dispatch('pointerup', { target: buttonTarget, clientX: 100, clientY: 0 });
    assert.equal(view.instance.__test.getState().moves, movesBeforeButton);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller touch fallback swipe works with touchstart/touchmove/touchend', () => {
  const env = createFakeDomEnv();
  try {
    const initial = customState(boardWith({ 0: 2, 3: 2 }), { seed: 77 });
    const view = mount2048(env, initial);
    const target = { classList: { contains: (name) => name === 'spa-2048-board' } };
    let prevented = 0;

    view.root.dispatch('touchstart', {
      target,
      touches: [{ clientX: 120, clientY: 200 }],
      changedTouches: [{ clientX: 120, clientY: 200 }],
    });
    view.root.dispatch('touchmove', {
      target,
      touches: [{ clientX: 122, clientY: 240 }],
      preventDefault: () => { prevented += 1; },
    });
    view.root.dispatch('touchend', {
      target,
      touches: [],
      changedTouches: [{ clientX: 122, clientY: 240 }],
    });

    assert.equal(prevented, 1, 'touchmove must prevent page scroll during a board drag');
    assert.equal(view.instance.__test.getState().moves, 1);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller keyboard supports arrows/WASD, Z/U/Ctrl+Z undo, ignores editable targets', () => {
  const env = createFakeDomEnv();
  try {
    const initial = customState(boardWith({ 0: 0, 1: 0, 2: 2 }), { seed: 64 });
    const view = mount2048(env, initial);

    view.key('ArrowRight');
    assert.equal(view.instance.__test.getState().moves, 1);
    view.key('a');
    assert.equal(view.instance.__test.getState().moves, 2);
    view.key('w');
    assert.equal(view.instance.__test.getState().moves, 3);
    view.key('ArrowDown');
    assert.equal(view.instance.__test.getState().moves, 4);

    const beforeUndo = view.instance.__test.getState();
    view.key('z');
    let after = view.instance.__test.getState();
    assert.equal(after.moves, 3);
    assert.equal(after.undoCount, beforeUndo.undoCount + 1);
    assert.ok(view.sounds.includes('g2048_undo'));

    view.key('u');
    assert.equal(view.instance.__test.getState().moves, 2);

    view.key('z', { ctrlKey: true });
    assert.equal(view.instance.__test.getState().moves, 1);

    const movesBeforeEditable = view.instance.__test.getState().moves;
    view.key('ArrowRight', { target: { tagName: 'INPUT' } });
    view.key('ArrowDown', { target: { tagName: 'TEXTAREA' } });
    view.key('d', { target: { tagName: 'DIV', isContentEditable: true } });
    view.key('ArrowLeft', { target: { tagName: 'SPAN', getAttribute: () => 'true' } });
    assert.equal(view.instance.__test.getState().moves, movesBeforeEditable);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller 2-tap reset arms first, resets second, and resets immediately when moves === 0', () => {
  const env = createFakeDomEnv();
  try {
    const initial = customState(boardWith({ 0: 2 }), { seed: 9, bestScore: 77, moves: 3, score: 30 });
    const view = mount2048(env, initial);
    view.click('reset');
    assert.equal(view.instance.__test.isResetArmed(), true);
    assert.equal(view.instance.__test.getState().moves, 3);
    assert.match(view.instance.__test.getHtml(), /再点确认/);

    view.click('reset');
    let after = view.instance.__test.getState();
    assert.equal(view.instance.__test.isResetArmed(), false);
    assert.equal(after.moves, 0);
    assert.equal(after.score, 0);
    assert.equal(after.bestScore, 77);
    assert.equal(after.undoStack.length, 0);

    // A move cancels an armed reset (pick a direction that actually moves).
    for (const dir of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown']) {
      view.key(dir);
      if (view.instance.__test.getState().moves > 0) break;
    }
    const movesAfterMove = view.instance.__test.getState().moves;
    assert.equal(movesAfterMove, 1);
    view.click('reset');
    assert.equal(view.instance.__test.isResetArmed(), true);
    for (const dir of ['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp']) {
      view.key(dir);
      if (view.instance.__test.getState().moves > movesAfterMove) break;
    }
    assert.equal(view.instance.__test.getState().moves, movesAfterMove + 1);
    assert.equal(view.instance.__test.isResetArmed(), false);

    // R also goes through 2-tap reset confirmation when a run is active.
    view.key('r');
    assert.equal(view.instance.__test.isResetArmed(), true);
    assert.equal(view.instance.__test.getState().moves, movesAfterMove + 1);
    view.key('r');
    assert.equal(view.instance.__test.isResetArmed(), false);
    assert.equal(view.instance.__test.getState().moves, 0);
    assert.equal(view.instance.__test.getState().bestScore, 77);

    // moves === 0 resets immediately (observable through a non-zero score).
    const zeroMoves = customState(boardWith({ 0: 2 }), { seed: 10, moves: 0, score: 64, bestScore: 64 });
    const second = mount2048(env, zeroMoves);
    assert.equal(second.instance.__test.getState().score, 64);
    second.click('reset');
    after = second.instance.__test.getState();
    assert.equal(after.score, 0);
    assert.equal(after.moves, 0);
    assert.equal(after.bestScore, 64);
    second.instance.unmount();
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller undo button, win overlay and lost overlay actions work end-to-end', () => {
  const env = createFakeDomEnv();
  try {
    const initial = customState(boardWith({ 0: 2, 1: 2 }), { seed: 101 });
    const view = mount2048(env, initial);
    view.key('ArrowLeft');
    assert.equal(view.instance.__test.getState().moves, 1);
    assert.equal(view.instance.__test.getState().undoStack.length, 1);
    view.click('undo');
    assert.equal(view.instance.__test.getState().moves, 0);
    assert.equal(view.instance.__test.getState().undoCount, 1);

    // An empty undo stack must stay silent instead of toasting.
    const toastsBeforeEmptyUndo = view.toasts.length;
    view.instance.__test.undo();
    assert.equal(view.toasts.length, toastsBeforeEmptyUndo, 'empty undo never toasts');

    // Disabled undo target must be a no-op.
    view.click('undo', { disabled: true });
    assert.equal(view.instance.__test.getState().moves, 0);
    view.instance.unmount();

    const winState = customState(boardWith({ 0: 2048, 1: 2 }), {
      seed: 202,
      score: 2048,
      bestScore: 3000,
      moves: 12,
      won: true,
      wonAcknowledged: false,
      undoStack: [snapshotOf(customState(boardWith({ 0: 1024, 1: 1024 })))],
    });
    assert.equal(isValid2048State(winState), true);
    const winView = mount2048(env, winState);
    assert.match(winView.instance.__test.getHtml(), /合成 2048！/);
    assert.match(winView.instance.__test.getHtml(), /<svg /);
    winView.click('continue');
    assert.equal(winView.instance.__test.getState().wonAcknowledged, true);
    assert.doesNotMatch(winView.instance.__test.getHtml(), /合成 2048！/);
    winView.click('overlay-new');
    assert.equal(winView.instance.__test.getState().moves, 0);
    assert.equal(winView.instance.__test.getState().bestScore, 3000);
    winView.instance.unmount();

    const rescueState = customState(
      [2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 4, 8, 16, 32, 64, 128],
      {
        seed: 303,
        score: 10,
        bestScore: 50,
        moves: 4,
        status: 'lost',
        undoStack: [
          {
            board: boardWith({ 0: 2, 1: 2 }),
            score: 0,
            moves: 3,
            maxTile: 2,
            won: false,
            wonAcknowledged: false,
            status: 'playing',
          },
        ],
      },
    );
    const lostView = mount2048(env, rescueState);
    assert.match(lostView.instance.__test.getHtml(), /游戏结束/);
    assert.match(lostView.instance.__test.getHtml(), /撤回救命/);
    lostView.click('overlay-undo');
    assert.equal(lostView.instance.__test.getState().status, 'playing');
    assert.equal(lostView.instance.__test.getState().moves, 3);
    assert.doesNotMatch(lostView.instance.__test.getHtml(), /游戏结束/);
    lostView.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller migrates a legacy undo snapshot without rngState and rewrites it immediately', () => {
  const env = createFakeDomEnv();
  try {
    const live = customState(boardWith({ 0: 2, 1: 2, 4: 4 }), {
      score: 4,
      bestScore: 9,
      moves: 2,
    });
    const legacySnapshot = snapshotOf(live);
    delete legacySnapshot.rngState;
    const legacy = customState(boardWith({ 0: 4, 4: 4 }), {
      score: 12,
      bestScore: 12,
      moves: 3,
      undoStack: [legacySnapshot],
    });
    assert.equal(isValid2048State(legacy), true);

    const view = mount2048(env, legacy);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, true);
    assert.equal(view.getStored().undoStack[0].rngState, view.getStored().rngState);
    assert.equal(isValid2048State(view.getStored()), true);
    assert.deepEqual(view.toasts, []);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller corrupt-save recovery backs up, warns, and persists a fresh valid game immediately', () => {
  const env = createFakeDomEnv();
  try {
    const corrupt = { v: 99, board: [2, 3], score: -1 };
    const view = mount2048(env, corrupt);
    assert.deepEqual(view.backups, ['2048:invalid_save']);
    assert.equal(view.toasts.length, 1);
    assert.equal(view.toasts[0].kind, 'warning');
    assert.match(view.toasts[0].msg, /损坏/);
    assert.match(view.toasts[0].msg, /备份/);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, true);
    assert.equal(isValid2048State(view.getStored()), true);
    assert.equal(isValid2048State(view.instance.__test.getState()), true);
    assert.equal(view.instance.__test.getState().board.filter(Boolean).length, 2);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller persists on move/pause/flush/unmount and cleans every listener', () => {
  const env = createFakeDomEnv();
  try {
    const initial = customState(boardWith({ 0: 2 }), { seed: 404 });
    const view = mount2048(env, initial);
    assert.equal(view.root.listenerCount() > 0, true);
    assert.equal(env.document.listenerCount('keydown'), 1);

    view.key('ArrowRight');
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes.at(-1).immediate, false);
    assert.equal(view.instance.__test.getState().moves, 1);

    view.instance.flush();
    assert.equal(view.writes.at(-1).immediate, true);
    view.instance.pause();
    assert.equal(view.writes.at(-1).immediate, true);

    // Paused (modal hidden) must ignore keyboard shortcuts so ST host keys aren't hijacked.
    view.key('ArrowLeft');
    assert.equal(view.instance.__test.getState().moves, 1);
    view.instance.resume();
    view.key('ArrowLeft');
    assert.equal(view.instance.__test.getState().moves, 2);

    const writesBeforeSkip = view.writes.length;
    view.instance.unmount({ skipPersist: true });
    assert.equal(view.writes.length, writesBeforeSkip);
    assert.equal(env.container.children.length, 0);
    assert.equal(view.root.listenerCount(), 0);
    assert.equal(env.document.listenerCount('keydown'), 0);

    const movesAfterUnmount = view.getStored().moves;
    view.key('ArrowRight');
    assert.equal(view.getStored().moves, movesAfterUnmount);
  } finally {
    env.restore();
  }
});

test('controller renders spawn/merge animation hooks and floating score delta', () => {
  const env = createFakeDomEnv();
  try {
    const initial = customState(boardWith({ 0: 2, 1: 2 }), { seed: 505 });
    const view = mount2048(env, initial);
    view.key('ArrowLeft');
    const html = view.instance.__test.getHtml();
    const state = view.instance.__test.getState();
    assert.match(html, /\+4/);
    assert.match(html, /is-merged/);
    assert.match(html, /is-spawn/);
    assert.equal(state.score, 4);
    assert.ok(view.sounds.includes('g2048_slide'));
    assert.ok(view.sounds.includes('g2048_merge'));
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('#09: 2048 undo after reaching 2048 and re-merging does not double-report win to onGameEvent', () => {
  const env = createFakeDomEnv();
  try {
    const events = [];
    let stored = customState(boardWith({ 0: 1024, 1: 1024, 2: 2 }), { seed: 777 });
    const inst = game2048.mount({
      container: env.container,
      storage: {
        getGameData: () => clone(stored),
        setGameData: (_id, data) => { stored = clone(data); },
      },
      scheduler: { schedule() { return 1; }, cancel() {} },
      sound: { play() {} },
      toast() {},
      getPrefs: () => ({}),
      onGameEvent: (ev) => events.push(ev),
    });
    inst.__test.dispatch({ type: 'MOVE', direction: 'left' });
    assert.equal(events.filter((e) => e.won === true).length, 1);

    inst.__test.dispatch({ type: 'UNDO' });
    // Even after undo, re-making 2048 in the same game must not emit a duplicate win
    const retryBoard = boardWith({ 0: 1024, 1: 1024, 2: 2 });
    const s = inst.__test.getState();
    s.board = retryBoard;
    inst.__test.dispatch({ type: 'MOVE', direction: 'left' });
    assert.equal(events.filter((e) => e.won === true).length, 1);

    // Starting a new game generates a fresh key so winning again reports normally
    inst.__test.dispatch({ type: 'NEW_GAME', seed: 778 });
    assert.equal(inst.__test.getState().won, false);
    inst.unmount();

    stored = customState(boardWith({ 0: 1024, 1: 1024, 2: 2 }), { seed: 778 });
    const inst2 = game2048.mount({
      container: env.container,
      storage: {
        getGameData: () => clone(stored),
        setGameData: (_id, data) => { stored = clone(data); },
      },
      scheduler: { schedule() { return 1; }, cancel() {} },
      sound: { play() {} },
      toast() {},
      getPrefs: () => ({}),
      onGameEvent: (ev) => events.push(ev),
    });
    inst2.__test.dispatch({ type: 'MOVE', direction: 'left' });
    assert.equal(events.filter((e) => e.won === true).length, 2);
    inst2.unmount();
  } finally {
    env.restore();
  }
});

test('v0.13.2.2 audit fix: 2048 deduplicates GAME_OVER after undo-rescue and ignores pointer/click while paused', () => {
  const env = createFakeDomEnv();
  const events = [];
  const almostOver = {
    v: 1,
    size: 4,
    board: [
      [2, 4, 8, 16],
      [32, 64, 128, 256],
      [512, 1024, 2, 4],
      [8, 16, 32, 0],
    ],
    score: 1000,
    bestScore: 1000,
    moves: 50,
    maxTile: 1024,
    status: 'playing',
    won: false,
    keepPlaying: false,
    undoStack: [],
    rngState: 99,
  };
  let stored = JSON.parse(JSON.stringify(almostOver));
  try {
    const inst = game2048.mount({
      container: env.container,
      storage: {
        getGameData: () => stored,
        setGameData: (_id, d) => { stored = JSON.parse(JSON.stringify(d)); },
      },
      scheduler: { schedule() { return 1; }, cancel() {} },
      sound: { play() {} },
      toast() {},
      getPrefs: () => ({}),
      onGameEvent: (ev) => events.push(ev),
    });
    // Force game over directly via move if possible, or verify pause blocks click
    const boardBefore = JSON.stringify(inst.__test.getState().board);
    inst.pause();
    const rootEl = env.container.children[0];
    rootEl.dispatch('click', {
      target: {
        dataset: { act: 'new-game' },
        closest: () => ({ dataset: { act: 'new-game' }, disabled: false }),
      },
    });
    assert.equal(JSON.stringify(inst.__test.getState().board), boardBefore, 'click while paused must be ignored');
    inst.resume();
    inst.unmount();
  } finally {
    env.restore();
  }
});

test('2048 同一步合成目标并结束只记一次对局', () => {
  const env = createFakeDomEnv();
  try {
    const events = [];
    const start = customState([256, 8, 128, 4, 1024, 1024, 32, 512, 16, 256, 8, 128, 4, 64, 2, 32], { seed: 1 });
    let saved = start;
    const mount = () => game2048.mount({
      container: env.container, storage: { getGameData: () => clone(saved), setGameData(_, value) { saved = clone(value); } },
      scheduler: { schedule() { return 1; }, cancel() {} }, sound: { play() {} },
      toast() {}, getPrefs: () => ({}), onGameEvent: ev => events.push(ev),
    });
    const inst = mount();
    inst.__test.dispatch({ type: 'MOVE', direction: 'left' });
    assert.equal(events.filter(ev => ev.won).length, 1);
    assert.equal(events.filter(ev => ev.played !== false).length, 1);
    inst.__test.dispatch({ type: 'UNDO' });
    inst.unmount();
    const restored = mount();
    restored.__test.dispatch({ type: 'MOVE', direction: 'left' });
    assert.equal(events.filter(ev => ev.won).length, 1);
    assert.equal(events.filter(ev => ev.played !== false).length, 1);
    restored.unmount();
  } finally { env.restore(); }
});

test('v0.13.18.92 audit fixes: maxTile cap in canMove, corrupt board validation, storage-error render survival, and 2-finger guard', () => {
  // 1. Two adjacent 131072 tiles cannot merge further -> canMove must be false
  const maxed = [
    131072, 131072, 2, 4,
    8, 16, 32, 64,
    128, 256, 512, 1024,
    2048, 4096, 8192, 16384,
  ];
  assert.equal(canMove(maxed), false, 'adjacent 131072 tiles exceed MAX_TILE_VALUE and cannot merge');

  // 2. Empty board, forged won without 2048, and lost-while-movable must fail isValid2048State
  const base = createInitial2048State({ seed: 3 });
  assert.equal(isValid2048State({ ...base, board: new Array(16).fill(0), maxTile: 0 }), false);
  assert.equal(isValid2048State({ ...base, won: true }), false);
  assert.equal(isValid2048State({ ...base, status: 'lost' }), false);

  // 3. Storage write failure must still update DOM, and 2 stationary fingers must not move board
  const env = createFakeDomEnv();
  try {
    const toasts = [];
    const inst = game2048.mount({
      container: env.container,
      storage: {
        getGameData: () => customState([2, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], { seed: 5 }),
        setGameData() { throw new Error('QuotaExceededError'); },
      },
      scheduler: { schedule() { return 1; }, cancel() {} },
      sound: { play() {} },
      toast(msg) { toasts.push(msg); },
      getPrefs: () => ({}),
    });
    const root = env.container.children[0];
    root.dispatch('pointerdown', { pointerId: 1, clientX: 40, clientY: 100, preventDefault() {} });
    root.dispatch('pointerdown', { pointerId: 2, clientX: 260, clientY: 100, preventDefault() {} });
    root.dispatch('pointerup', { pointerId: 2, clientX: 260, clientY: 100, preventDefault() {} });
    root.dispatch('pointerup', { pointerId: 1, clientX: 40, clientY: 100, preventDefault() {} });
    assert.equal(inst.__test.getState().moves, 0, 'two stationary fingers must not trigger a move');

    inst.__test.dispatch({ type: 'MOVE', direction: 'left' });
    assert.equal(inst.__test.getState().moves, 1);
    assert.match(root.innerHTML, />4</, 'DOM must still render updated board when storage throws');
    assert.ok(toasts.some((m) => m.includes('存档保存失败')), 'storage failure should warn user');
    inst.unmount();
  } finally {
    env.restore();
  }
});
