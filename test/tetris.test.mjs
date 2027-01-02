import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  B2B_MULTIPLIER,
  BAG_SIZE,
  BASE_CLEAR_SCORES,
  BOARD_COLS,
  BOARD_ROWS,
  HIDDEN_ROWS,
  LOCK_DELAY_MS,
  MAX_LOCK_RESETS,
  MIN_GRAVITY_MS,
  NEXT_COUNT,
  PIECES,
  SHAPES,
  SPAWN_GRACE_MS,
  SRS_KICKS_180,
  SRS_KICKS_180_I,
  SRS_KICKS_I,
  SRS_KICKS_JLSTZ,
  STATE_VERSION,
  VISIBLE_ROWS,
  actionLabel,
  canMovePiece,
  clearActionFor,
  collides,
  createInitialTetrisState,
  detectTSpin,
  dispatchTetrisCommand,
  drawFromBag,
  emptyBoard,
  getDropDistance,
  getGhostCells,
  getGhostPiece,
  getGhostY,
  getGravityMs,
  getPieceCells,
  isDifficultClear,
  isGroundedPiece,
  isValidTetrisState,
  levelForLines,
  nextRandom,
  rotatePiece,
  scoreClear,
  shuffleBag,
} from '../games/tetris/engine.js';

import {
  DAS_MS,
  FLASH_MS,
  TICK_MS,
  TWO_TAP_CONFIRM_MS,
  tetrisGame,
} from '../games/tetris/index.js';

import {
  PIECE_NAMES,
  formatCombo,
  formatFlash,
  miniCells,
  renderBoard,
  renderControls,
  renderMarkup,
  renderMiniPiece,
} from '../games/tetris/ui.js';

/* ------------------------------------------------------------------ *
 * Shared helpers
 * ------------------------------------------------------------------ */

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function boardFromRows(rows) {
  const board = emptyBoard();
  rows.forEach((row, y) => {
    for (let x = 0; x < BOARD_COLS; x += 1) {
      board[y][x] = row[x] === '#' ? 'J' : null;
    }
  });
  return board;
}

function fillRow(state, y, except = []) {
  for (let x = 0; x < BOARD_COLS; x += 1) {
    state.board[y][x] = except.includes(x) ? null : 'J';
  }
}

function withPiece(state, type, x, y, rotation = 0) {
  state.current = { type, x, y, rotation };
  state.lastAction = 'move';
  state.lastKickIndex = -1;
  state.lastRotation = rotation;
  state.grounded = isGroundedPiece(state.board, state.current);
  state.lockElapsedMs = 0;
  state.lockResets = 0;
  return state;
}

/**
 * Standard TSD cavity used by the acceptance test:
 *
 *   row18  .....#....
 *   row20  ......#...
 *   row21  ####..####
 *   row22  ####.#####
 *   row23  .....#....
 *
 * The T starts flat above the notch. CW rotation only fits with SRS kick
 * index 4, the deep `(x-1, y+2)` kick, and leaves a full T-Spin Double.
 */
function makeTsdState(overrides = {}) {
  const state = createInitialTetrisState({ seed: 424242 });
  state.board = emptyBoard();
  fillRow(state, 21, [5, 6]);
  fillRow(state, 22, [5]);
  state.board[18][5] = 'L';
  state.board[20][6] = 'L';
  state.board[23][5] = 'J';
  withPiece(state, 'T', 5, 18, 0);
  return Object.assign(state, overrides);
}

/* ------------------------------------------------------------------ *
 * Board / shape / randomiser
 * ------------------------------------------------------------------ */

test('board constants expose 10x20 visible plus 4 hidden buffer rows', () => {
  assert.equal(BOARD_COLS, 10);
  assert.equal(VISIBLE_ROWS, 20);
  assert.equal(HIDDEN_ROWS, 4);
  assert.equal(BOARD_ROWS, 24);
  assert.equal(BOARD_ROWS, VISIBLE_ROWS + HIDDEN_ROWS);
  assert.deepEqual(PIECES, ['I', 'J', 'L', 'O', 'S', 'T', 'Z']);
  assert.equal(BAG_SIZE, 7);
  assert.equal(NEXT_COUNT, 3);
  assert.equal(LOCK_DELAY_MS, 500);
  assert.equal(MAX_LOCK_RESETS, 15);
  assert.equal(B2B_MULTIPLIER, 1.5);

  const state = createInitialTetrisState({ seed: 20260101 });
  assert.equal(state.board.length, BOARD_ROWS);
  assert.equal(state.board[0].length, BOARD_COLS);
  assert.equal(state.next.length, NEXT_COUNT);
  assert.equal(state.status, 'playing');
  assert.equal(isValidTetrisState(state), true);
});

test('all seven pieces have four canonical SRS rotation states', () => {
  for (const type of PIECES) {
    assert.equal(SHAPES[type].length, 4, `${type} rotations`);
    const unique = new Set();
    for (let rotation = 0; rotation < 4; rotation += 1) {
      const cells = SHAPES[type][rotation];
      assert.equal(cells.length, 4, `${type}/${rotation} cell count`);
      for (const [x, y] of cells) {
        assert.ok(Number.isInteger(x) && Number.isInteger(y));
      }
      unique.add(cells.map(([x, y]) => `${x},${y}`).join('|'));
    }
    // The O piece is rotationally invariant by design; every other piece has
    // four visually distinct orientations.
    assert.equal(unique.size, type === 'O' ? 1 : 4, `${type} distinct states`);
  }
  assert.deepEqual(SHAPES.T[0], [[1, 0], [0, 1], [1, 1], [2, 1]]);
  assert.deepEqual(SHAPES.T[1], [[2, 1], [1, 0], [1, 1], [1, 2]]);
  assert.deepEqual(SHAPES.T[2], [[1, 2], [2, 1], [1, 1], [0, 1]]);
  assert.deepEqual(SHAPES.T[3], [[0, 1], [1, 2], [1, 1], [1, 0]]);
});

test('deterministic PRNG and 7-bag never repeat inside a bag', () => {
  const first = nextRandom(12345);
  const second = nextRandom(12345);
  assert.deepEqual(first, second);
  assert.ok(first.value >= 0 && first.value < 1);
  assert.notEqual(nextRandom(1).value, nextRandom(2).value);

  let bag = [];
  let rngState = 777;
  const sequence = [];
  for (let i = 0; i < 70; i += 1) {
    const drawn = drawFromBag(bag, rngState);
    bag = drawn.bag;
    rngState = drawn.rngState;
    sequence.push(drawn.type);
  }
  for (let i = 0; i < sequence.length; i += BAG_SIZE) {
    const pack = sequence.slice(i, i + BAG_SIZE);
    assert.equal(new Set(pack).size, BAG_SIZE, `pack ${i / BAG_SIZE}`);
    assert.deepEqual([...pack].sort(), [...PIECES].sort());
  }

  const shuffled = shuffleBag(999);
  assert.equal(shuffled.bag.length, BAG_SIZE);
  assert.deepEqual([...shuffled.bag].sort(), [...PIECES].sort());
});

test('initial current + next + bag is exactly one fair 7-pack and seed-stable', () => {
  const a = createInitialTetrisState({ seed: 20260202 });
  const b = createInitialTetrisState({ seed: 20260202 });
  const c = createInitialTetrisState({ seed: 20260203 });
  assert.deepEqual(a, b);
  assert.notDeepEqual([a.current.type, ...a.next, ...a.bag], [c.current.type, ...c.next, ...c.bag]);

  const seven = [a.current.type, ...a.next, ...a.bag];
  assert.equal(seven.length, 7);
  assert.equal(new Set(seven).size, 7);
  assert.deepEqual([...seven].sort(), [...PIECES].sort());
  assert.equal(a.next.length, NEXT_COUNT);
  assert.ok(a.bag.length <= BAG_SIZE);
});

/* ------------------------------------------------------------------ *
 * SRS tables / rotation
 * ------------------------------------------------------------------ */

test('JLSTZ and I SRS tables contain all eight 5-point transitions', () => {
  const transitions = ['0>1', '1>0', '1>2', '2>1', '2>3', '3>2', '3>0', '0>3'];
  for (const key of transitions) {
    assert.equal(SRS_KICKS_JLSTZ[key].length, 5, `JLSTZ ${key}`);
    assert.equal(SRS_KICKS_I[key].length, 5, `I ${key}`);
  }
  // Board coordinates are y-down. The famous deep kick published as
  // (±1, -2) in y-up Guideline tables is therefore (±1, +2) here.
  assert.deepEqual(SRS_KICKS_JLSTZ['0>1'][4], [-1, 2]);
  assert.deepEqual(SRS_KICKS_JLSTZ['2>3'][4], [1, 2]);
  assert.deepEqual(SRS_KICKS_JLSTZ['1>0'][4], [1, -2]);
  assert.deepEqual(SRS_KICKS_JLSTZ['3>2'][4], [-1, -2]);
  assert.deepEqual(SRS_KICKS_JLSTZ['0>1'][0], [0, 0]);
  assert.deepEqual(SRS_KICKS_I['0>1'][0], [0, 0]);
  assert.ok(SRS_KICKS_180.length >= 5);
  assert.ok(SRS_KICKS_180_I.length >= 5);
  assert.deepEqual(SRS_KICKS_180[0], [0, 0]);
  assert.deepEqual(SRS_KICKS_180_I[0], [0, 0]);
});

test('T rotates at the floor using the SRS up-left kick', () => {
  const state = createInitialTetrisState({ seed: 1 });
  state.board = emptyBoard();
  withPiece(state, 'T', 3, 22, 0);
  const result = rotatePiece(state, 1);
  const event = result.events[0];
  assert.equal(event.type, 'ROTATE');
  assert.equal(event.kickIndex, 2);
  assert.deepEqual(event.kick, [-1, -1]);
  assert.equal(result.state.current.rotation, 1);
  assert.equal(collides(result.state.board, result.state.current), false);
});

test('I rotates at the floor with the 5th SRS kick and lands on the stack', () => {
  const state = createInitialTetrisState({ seed: 2 });
  state.board = emptyBoard();
  withPiece(state, 'I', 3, 22, 0);
  const result = rotatePiece(state, 1);
  assert.equal(result.events[0].kickIndex, 4);
  assert.deepEqual(result.events[0].kick, [1, -2]);
  assert.deepEqual(getPieceCells(result.state.current), [
    { x: 6, y: 20 },
    { x: 6, y: 21 },
    { x: 6, y: 22 },
    { x: 6, y: 23 },
  ]);
});

test('180-degree rotation uses practical kicks, including wall recovery', () => {
  const state = createInitialTetrisState({ seed: 3 });
  state.board = emptyBoard();
  withPiece(state, 'T', -1, 5, 1);
  const result = rotatePiece(state, 2);
  assert.equal(result.events[0].type, 'ROTATE');
  assert.equal(result.events[0].direction, 3);
  assert.equal(result.events[0].kickIndex, 2);
  assert.deepEqual(result.events[0].kick, [1, 0]);
  assert.equal(result.state.current.x, 0);
  assert.equal(result.state.current.y, 5);
  assert.equal(collides(result.state.board, result.state.current), false);
});

test('O piece never kicks or changes its occupied cells', () => {
  const state = createInitialTetrisState({ seed: 4 });
  state.board = emptyBoard();
  withPiece(state, 'O', 4, 5, 0);
  const before = getPieceCells(state.current);
  for (const dir of [1, -1, 2, 1]) {
    const result = rotatePiece(state, dir);
    assert.equal(result.events[0].type, 'ROTATE');
    assert.equal(result.events[0].kickIndex, 0);
    assert.deepEqual(result.events[0].kick, [0, 0]);
    assert.deepEqual(getPieceCells(result.state.current), before);
  }
});

test('rotation blocked in every orientation reports ROTATE_BLOCKED', () => {
  const state = createInitialTetrisState({ seed: 5 });
  state.board = emptyBoard();
  withPiece(state, 'I', 3, 10, 0);
  // Surround the four-way rotation envelope with solid blocks, leaving the
  // current I cells untouched.
  for (let y = 9; y <= 14; y += 1) {
    for (let x = 1; x <= 8; x += 1) {
      if (y === 11) continue;
      state.board[y][x] = 'J';
    }
  }
  const result = rotatePiece(state, 1);
  assert.equal(result.events[0].type, 'ROTATE_BLOCKED');
  assert.equal(result.state.current.rotation, 0);
});

/* ------------------------------------------------------------------ *
 * T-Spin detection / scoring
 * ------------------------------------------------------------------ */

test('3-corner rule distinguishes full T-Spin from Mini T-Spin', () => {
  const full = createInitialTetrisState({ seed: 6 });
  full.board = emptyBoard();
  withPiece(full, 'T', 4, 10, 1);
  full.lastAction = 'rotate';
  full.lastKickIndex = 0;
  full.board[10][4] = 'J';
  full.board[10][6] = 'J';
  full.board[12][4] = 'J';
  full.board[12][6] = 'J';
  const fullResult = detectTSpin(full);
  assert.equal(fullResult.full, true);
  assert.equal(fullResult.mini, false);
  assert.equal(fullResult.frontCount, 2);

  const mini = clone(full);
  mini.board[12][6] = null;
  const miniResult = detectTSpin(mini);
  assert.equal(miniResult.full, false);
  assert.equal(miniResult.mini, true);
  assert.equal(miniResult.occupiedCount, 3);
  assert.equal(miniResult.frontCount, 1);

  const notRotated = clone(full);
  notRotated.lastAction = 'move';
  assert.equal(detectTSpin(notRotated), null);

  const onlyTwo = clone(full);
  onlyTwo.board[12][6] = null;
  onlyTwo.board[10][4] = null;
  assert.equal(detectTSpin(onlyTwo), null);

  const notT = clone(full);
  notT.current.type = 'L';
  assert.equal(detectTSpin(notT), null);
});

test('fifth-kick T rotation is a full T-Spin even with one front corner', () => {
  const state = createInitialTetrisState({ seed: 7 });
  state.board = emptyBoard();
  withPiece(state, 'T', 4, 10, 1);
  state.lastAction = 'rotate';
  state.lastKickIndex = 4;
  state.board[10][4] = 'J';
  state.board[12][4] = 'J';
  state.board[10][6] = 'J';
  const result = detectTSpin(state);
  assert.equal(result.full, true);
  assert.equal(result.mini, false);
  assert.equal(result.frontCount, 1);
});

test('full SRS T-Spin Double cavity locks through kick index 4', () => {
  const state = makeTsdState();
  assert.equal(isValidTetrisState(state), true);

  const rotated = rotatePiece(state, 1);
  const rotateEvent = rotated.events[0];
  assert.equal(rotateEvent.type, 'ROTATE');
  assert.equal(rotateEvent.kickIndex, 4);
  assert.deepEqual(rotateEvent.kick, [-1, 2]);
  assert.equal(rotated.state.current.x, 4);
  assert.equal(rotated.state.current.y, 20);
  assert.equal(rotated.state.grounded, true);

  const detected = detectTSpin(rotated.state);
  assert.equal(detected.full, true);
  assert.equal(detected.mini, false);
  assert.equal(detected.frontCount, 2);
  assert.equal(detected.occupiedCount, 3);
  assert.equal(detected.kickIndex, 4);

  const locked = dispatchTetrisCommand(rotated.state, { type: 'HARD_DROP' });
  const clear = locked.events.find((event) => event.type === 'CLEAR');
  assert.ok(clear, 'TSD must emit CLEAR');
  assert.equal(clear.action, 'tspin_double');
  assert.equal(clear.label, 'T-SPIN DOUBLE!');
  assert.equal(clear.lines, 2);
  assert.equal(clear.points, 1200);
  assert.equal(locked.state.score, 1200);
  assert.equal(locked.state.lines, 2);
  assert.equal(locked.state.lastClear.action, 'tspin_double');
  assert.equal(locked.state.lastClear.b2b, false);
  assert.equal(locked.state.b2b, true);
  assert.equal(locked.state.status, 'playing');
});

test('T-Spin Triple uses the same deep SRS kick and scores 1600', () => {
  const state = createInitialTetrisState({ seed: 43 });
  state.board = emptyBoard();
  fillRow(state, 21, [5]);
  fillRow(state, 22, [5, 6]);
  fillRow(state, 23, [5]);
  state.board[19][5] = 'L';
  withPiece(state, 'T', 5, 19, 0);

  const rotated = rotatePiece(state, 1);
  assert.equal(rotated.events[0].kickIndex, 4);
  assert.deepEqual(rotated.events[0].kick, [-1, 2]);
  assert.equal(rotated.state.grounded, true);
  const tspin = detectTSpin(rotated.state);
  assert.equal(tspin.full, true);
  assert.equal(tspin.occupiedCount, 4);

  const locked = dispatchTetrisCommand(rotated.state, { type: 'HARD_DROP' });
  const clear = locked.events.find((event) => event.type === 'CLEAR');
  assert.equal(clear.action, 'tspin_triple');
  assert.equal(clear.lines, 3);
  assert.equal(clear.points, 1600);
  assert.equal(locked.state.score, 1600);
  assert.equal(locked.state.lines, 3);
});

test('Back-to-Back TSD pays 1.5x and survives into the next difficult clear', () => {
  const first = makeTsdState();
  const firstLocked = dispatchTetrisCommand(
    dispatchTetrisCommand(first, { type: 'ROTATE_CW' }).state,
    { type: 'HARD_DROP' },
  );
  assert.equal(firstLocked.state.score, 1200);
  assert.equal(firstLocked.state.b2b, true);

  const second = makeTsdState({
    score: firstLocked.state.score,
    bestScore: firstLocked.state.score,
    lines: firstLocked.state.lines,
    b2b: true,
    combo: 1,
  });
  const secondLocked = dispatchTetrisCommand(
    dispatchTetrisCommand(second, { type: 'ROTATE_CW' }).state,
    { type: 'HARD_DROP' },
  );
  const clear = secondLocked.events.find((event) => event.type === 'CLEAR');
  assert.equal(clear.action, 'tspin_double');
  assert.equal(clear.b2b, true);
  assert.equal(clear.base, 1800);
  assert.equal(clear.points, 1850, '1800 B2B + 50 combo');
  assert.equal(secondLocked.state.score, 1200 + 1850);
  assert.equal(secondLocked.state.b2b, true);
  assert.ok(secondLocked.events.some((event) => event.type === 'B2B'));
  assert.ok(secondLocked.events.some((event) => event.type === 'COMBO'));
});

test('a T-Spin with no line clear pays T-Spin Zero instead of zero', () => {
  const state = createInitialTetrisState({ seed: 21 });
  state.board = emptyBoard();
  withPiece(state, 'T', 3, 21, 0);
  state.board[21][3] = 'J';
  state.board[21][5] = 'J';
  state.board[23][3] = 'J';
  state.board[23][4] = 'J';
  state.board[23][5] = 'J';
  state.grounded = true;
  state.lastAction = 'rotate';
  state.lastKickIndex = 0;
  state.lastRotation = 0;

  const result = dispatchTetrisCommand(state, { type: 'HARD_DROP' });
  const clear = result.events.find((event) => event.type === 'CLEAR');
  assert.equal(clear, undefined, 'zero-line spin must not emit CLEAR');
  assert.ok(result.events.some((event) => event.type === 'TSPIN'));
  assert.equal(result.state.lastClear.action, 'tspin_zero');
  assert.equal(result.state.lastClear.points, 400);
  assert.equal(result.state.score, 400);
  assert.equal(result.state.lines, 0);
  assert.equal(result.state.b2b, false);
});

/**
 * Three-corner cavity used by the falling-spin regressions: a T in rotation 1
 * lands at (4, 10) with corners (4,10), (4,12) and (6,12) filled. The upper
 * right front corner is left open so the piece can actually fall into the
 * pocket; the 3-corner rule would still fire if the rotation flag survived.
 */
function makeCornerCavity(seed) {
  const state = createInitialTetrisState({ seed });
  state.board = emptyBoard();
  state.board[10][4] = 'J';
  state.board[12][4] = 'J';
  state.board[12][6] = 'J';
  return state;
}

test('high-air rotation plus a real fall never counts as a T-Spin', () => {
  const state = makeCornerCavity(70);
  withPiece(state, 'T', 4, 5, 0);
  const rotated = rotatePiece(state, 1);
  assert.equal(rotated.events[0].type, 'ROTATE');
  assert.equal(rotated.events[0].kickIndex, 0, 'open air needs no deep kick');
  assert.equal(rotated.state.current.y, 5);
  assert.equal(rotated.state.grounded, false);

  const dropped = dispatchTetrisCommand(rotated.state, { type: 'HARD_DROP' });
  assert.equal(dropped.events[0].distance, 5, 'the piece must fall through open air');
  const lock = dropped.events.find((event) => event.type === 'LOCK');
  assert.deepEqual(lock.cells, [
    { x: 6, y: 11 },
    { x: 5, y: 10 },
    { x: 5, y: 11 },
    { x: 5, y: 12 },
  ]);
  assert.equal(dropped.events.some((event) => event.type === 'TSPIN'), false);
  assert.equal(dropped.state.lastClear, null);
});

test('gravity dropping the piece clears the pending T-Spin flag', () => {
  const state = makeCornerCavity(73);
  withPiece(state, 'T', 4, 9, 1);
  state.lastAction = 'rotate';
  state.lastKickIndex = 0;
  state.lastRotateTurns = 1;
  assert.equal(state.grounded, false);

  const tick = dispatchTetrisCommand(state, { type: 'TICK', deltaMs: getGravityMs(1) });
  assert.equal(tick.state.current.y, 10);
  assert.equal(tick.state.lastAction, 'none');
  assert.equal(tick.state.lastKickIndex, -1);
  assert.equal(detectTSpin(tick.state), null);

  const locked = dispatchTetrisCommand(tick.state, { type: 'HARD_DROP' });
  assert.equal(locked.events.some((event) => event.type === 'TSPIN'), false);
  assert.equal(locked.state.lastClear, null);
});

test('zero-distance hard drop after a grounded rotation keeps the T-Spin', () => {
  const state = makeTsdState();
  const rotated = rotatePiece(state, 1);
  assert.equal(rotated.state.current.y, 20);
  assert.equal(rotated.state.grounded, true);

  const locked = dispatchTetrisCommand(rotated.state, { type: 'HARD_DROP' });
  assert.equal(locked.events[0].distance, 0);
  assert.ok(
    locked.events.some((event) => event.type === 'TSPIN' && event.tspin === 'full'),
    'a grounded T rotation still locks as a full T-Spin',
  );
});

test('180-degree kick index 4 is not upgraded to a full T-Spin', () => {
  const state = createInitialTetrisState({ seed: 71 });
  state.board = emptyBoard();
  withPiece(state, 'T', 4, 10, 1);
  state.lastAction = 'rotate';
  state.lastKickIndex = 4;
  state.lastRotateTurns = 2;
  state.board[10][4] = 'J';
  state.board[12][4] = 'J';
  state.board[10][6] = 'J';

  const as180 = detectTSpin(state);
  assert.equal(as180.occupiedCount, 3);
  assert.equal(as180.frontCount, 1);
  assert.equal(as180.kickIndex, 4);
  assert.equal(as180.full, false);
  assert.equal(as180.mini, true);

  state.lastRotateTurns = 1;
  assert.equal(detectTSpin(state).full, true, 'the same kick on a 90-degree spin is full');

  const flip = rotatePiece(withPiece(clone(state), 'T', 3, 5, 0), 2);
  assert.equal(flip.events[0].type, 'ROTATE');
  assert.equal(flip.state.lastRotateTurns, 2);
  const quarter = rotatePiece(withPiece(clone(state), 'T', 3, 5, 0), 1);
  assert.equal(quarter.state.lastRotateTurns, 1);
});

test('locking entirely inside the hidden buffer is a Guideline lock out', () => {
  const state = createInitialTetrisState({ seed: 72 });
  state.board = emptyBoard();
  fillRow(state, 3);
  withPiece(state, 'T', 3, 1, 0);

  const result = dispatchTetrisCommand(state, { type: 'HARD_DROP' });
  assert.equal(result.events[0].distance, 0);
  assert.ok(result.events.some((event) => event.type === 'LOCK_OUT'));
  assert.equal(result.state.status, 'gameover');
  assert.equal(
    result.state.board[HIDDEN_ROWS - 1].every((cell) => cell === 'J'),
    true,
    'locked cells must not be written on a lock out',
  );
});

test('scoring table matches Guideline values, level and combo', () => {
  assert.equal(BASE_CLEAR_SCORES.single, 100);
  assert.equal(BASE_CLEAR_SCORES.double, 300);
  assert.equal(BASE_CLEAR_SCORES.triple, 500);
  assert.equal(BASE_CLEAR_SCORES.tetris, 800);
  assert.equal(BASE_CLEAR_SCORES.tspin_zero, 400);
  assert.equal(BASE_CLEAR_SCORES.tspin_single, 800);
  assert.equal(BASE_CLEAR_SCORES.tspin_double, 1200);
  assert.equal(BASE_CLEAR_SCORES.tspin_triple, 1600);
  assert.equal(BASE_CLEAR_SCORES.tspin_mini, 100);
  assert.equal(BASE_CLEAR_SCORES.tspin_mini_single, 200);
  assert.equal(BASE_CLEAR_SCORES.tspin_mini_double, 400);

  assert.equal(scoreClear({ action: 'single', lines: 1 }).points, 100);
  assert.equal(scoreClear({ action: 'double', lines: 2 }).points, 300);
  assert.equal(scoreClear({ action: 'triple', lines: 3 }).points, 500);
  assert.equal(scoreClear({ action: 'tetris', lines: 4 }).points, 800);
  assert.equal(scoreClear({ action: 'tspin_zero', lines: 0 }).points, 400);
  assert.equal(scoreClear({ action: 'tspin_single', lines: 1 }).points, 800);
  assert.equal(scoreClear({ action: 'tspin_double', lines: 2 }).points, 1200);
  assert.equal(scoreClear({ action: 'tspin_triple', lines: 3 }).points, 1600);
  assert.equal(scoreClear({ action: 'tspin_mini', lines: 0 }).points, 100);
  assert.equal(scoreClear({ action: 'tspin_mini_single', lines: 1 }).points, 200);
  assert.equal(scoreClear({ action: 'tspin_mini_double', lines: 2 }).points, 400);

  const leveled = scoreClear({ action: 'double', lines: 2, level: 3 });
  assert.equal(leveled.base, 900);
  const b2b = scoreClear({ action: 'tetris', lines: 4, b2b: true });
  assert.equal(b2b.base, 1200);
  assert.equal(b2b.b2bApplied, true);
  const combo = scoreClear({ action: 'single', lines: 1, combo: 3, level: 2 });
  assert.equal(combo.base, 200);
  assert.equal(combo.comboBonus, 200);
  assert.equal(combo.points, 400);

  assert.equal(clearActionFor({ full: true }, 0), 'tspin_zero');
  assert.equal(clearActionFor({ full: true }, 1), 'tspin_single');
  assert.equal(clearActionFor({ full: true }, 2), 'tspin_double');
  assert.equal(clearActionFor({ full: true }, 3), 'tspin_triple');
  assert.equal(clearActionFor({ full: false }, 2), 'tspin_mini_double');
  assert.equal(clearActionFor(null, 4), 'tetris');
  assert.equal(isDifficultClear('tetris'), true);
  assert.equal(isDifficultClear('tspin_double'), true);
  assert.equal(isDifficultClear('double'), false);
  assert.match(actionLabel('tspin_double'), /T-SPIN DOUBLE/);
});

/* ------------------------------------------------------------------ *
 * Lock delay / hold / ghost / gravity
 * ------------------------------------------------------------------ */

test('500ms lock delay locks exactly on time', () => {
  const state = createInitialTetrisState({ seed: 8 });
  state.board = emptyBoard();
  withPiece(state, 'T', 3, 22, 0);
  state.grounded = true;

  const before = dispatchTetrisCommand(state, { type: 'TICK', deltaMs: 499 });
  assert.equal(before.state.status, 'playing');
  assert.equal(before.state.lockElapsedMs, 499);
  assert.equal(before.events[0].type, 'TICK');

  const locked = dispatchTetrisCommand(before.state, { type: 'TICK', deltaMs: 1 });
  assert.ok(locked.events.some((event) => event.type === 'LOCK'));
  assert.notDeepEqual(locked.state.current, before.state.current);
  assert.equal(locked.state.lockElapsedMs, 0);
});

test('move/rotate reset lock delay at most 15 times per piece', () => {
  const state = createInitialTetrisState({ seed: 9 });
  state.board = emptyBoard();
  withPiece(state, 'T', 3, 22, 0);
  state.grounded = true;

  let current = state;
  for (let i = 0; i < MAX_LOCK_RESETS; i += 1) {
    const direction = i % 2 === 0 ? 'right' : 'left';
    const result = dispatchTetrisCommand(current, { type: 'MOVE', direction });
    current = result.state;
    assert.equal(result.events[0].type, 'MOVE');
    assert.equal(current.lockResets, i + 1);
    assert.equal(current.lockElapsedMs, 0);
  }
  assert.equal(current.lockResets, MAX_LOCK_RESETS);

  current.lockElapsedMs = 240;
  const sixteenth = dispatchTetrisCommand(current, { type: 'MOVE', direction: 'right' });
  assert.equal(sixteenth.events[0].type, 'MOVE');
  assert.equal(sixteenth.state.lockResets, MAX_LOCK_RESETS);
  assert.equal(sixteenth.state.lockElapsedMs, 240, 'no reset after the cap');

  const rotationReset = createInitialTetrisState({ seed: 10 });
  rotationReset.board = emptyBoard();
  withPiece(rotationReset, 'T', 3, 22, 0);
  rotationReset.grounded = true;
  const rotated = dispatchTetrisCommand(rotationReset, { type: 'ROTATE_CW' });
  assert.equal(rotated.events[0].type, 'ROTATE');
  assert.equal(rotated.state.lockResets, 1);
  assert.equal(rotated.state.lockElapsedMs, 0);

  const lock = dispatchTetrisCommand(current, { type: 'TICK', deltaMs: LOCK_DELAY_MS });
  assert.ok(lock.events.some((event) => event.type === 'LOCK'));
});

test('hold is limited to one use per piece and swaps correctly', () => {
  const state = createInitialTetrisState({ seed: 11 });
  const firstType = state.current.type;
  const queued = state.next[0];

  const held = dispatchTetrisCommand(state, { type: 'HOLD' });
  assert.equal(held.events[0].type, 'HOLD');
  assert.equal(held.state.hold, firstType);
  assert.equal(held.state.current.type, queued);
  assert.equal(held.state.canHold, false);

  const blocked = dispatchTetrisCommand(held.state, { type: 'HOLD' });
  assert.equal(blocked.events[0].type, 'HOLD_BLOCKED');
  assert.deepEqual(blocked.state.current, held.state.current);
  assert.equal(blocked.state.hold, firstType);

  const locked = dispatchTetrisCommand(held.state, { type: 'HARD_DROP' });
  assert.equal(locked.state.canHold, true);
  const lockedType = locked.state.current.type;
  const swapped = dispatchTetrisCommand(locked.state, { type: 'HOLD' });
  assert.equal(swapped.events[0].type, 'HOLD');
  assert.equal(swapped.state.current.type, firstType);
  assert.equal(swapped.state.hold, lockedType);
  assert.equal(swapped.state.canHold, false);
});

test('ghost is the landing position and never mutates the board', () => {
  const state = createInitialTetrisState({ seed: 12 });
  state.board = emptyBoard();
  withPiece(state, 'T', 3, 1, 0);
  const beforeBoard = clone(state.board);
  const beforePiece = { ...state.current };

  assert.equal(getDropDistance(state.board, state.current), 21);
  assert.equal(getGhostY(state.board, state.current), 22);
  const ghost = getGhostPiece(state.board, state.current);
  assert.equal(ghost.y, 22);
  assert.equal(ghost.x, state.current.x);
  assert.equal(ghost.rotation, state.current.rotation);
  assert.deepEqual(getGhostCells(state), getPieceCells(ghost));
  assert.equal(getGhostCells(state).every((cell) => cell.y >= HIDDEN_ROWS), true);
  assert.deepEqual(state.board, beforeBoard);
  assert.deepEqual(state.current, beforePiece);

  state.board[20][4] = 'J';
  assert.equal(getGhostY(state.board, state.current), 18);
  assert.equal(canMovePiece(state.board, state.current, 0, 1), true);
  assert.equal(isGroundedPiece(state.board, { ...state.current, y: 18 }), true);
});

test('gravity accelerates with level and never goes below the floor', () => {
  assert.ok(getGravityMs(1) > getGravityMs(2));
  assert.ok(getGravityMs(2) > getGravityMs(5));
  assert.ok(getGravityMs(99) >= 45);
  assert.equal(levelForLines(0), 1);
  assert.equal(levelForLines(9), 1);
  assert.equal(levelForLines(10), 2);
  assert.equal(levelForLines(25), 3);

  const state = createInitialTetrisState({ seed: 13 });
  const result = dispatchTetrisCommand(state, { type: 'TICK', deltaMs: getGravityMs(1) });
  assert.equal(result.state.current.y, state.current.y + 1);
  const huge = dispatchTetrisCommand(result.state, { type: 'TICK', deltaMs: 100000 });
  assert.ok(huge.state.current.y <= 23);
  assert.equal(huge.state.status, 'playing');
  assert.equal(isValidTetrisState(huge.state), true);
});

/* ------------------------------------------------------------------ *
 * Line clears, levels, game over, JSON
 * ------------------------------------------------------------------ */

test('full row clear removes rows, scores, and raises the level', () => {
  const state = createInitialTetrisState({ seed: 14 });
  state.board = emptyBoard();
  fillRow(state, 22, [4, 5]);
  fillRow(state, 23, [4, 5]);
  withPiece(state, 'O', 4, 22, 0);
  state.grounded = true;

  const result = dispatchTetrisCommand(state, { type: 'HARD_DROP' });
  const clear = result.events.find((event) => event.type === 'CLEAR');
  assert.equal(clear.action, 'double');
  assert.equal(clear.lines, 2);
  assert.equal(clear.points, 300);
  assert.equal(result.state.lines, 2);
  assert.equal(result.state.level, 1, '2 lines must not level up');
  assert.equal(result.state.score, 300);
  assert.equal(result.state.board.length, BOARD_ROWS);
  assert.equal(result.state.board.every((row) => row.length === BOARD_COLS), true);
  assert.equal(result.state.board[23].every((cell) => cell === null), true);

  const nine = createInitialTetrisState({ seed: 15 });
  nine.board = emptyBoard();
  fillRow(nine, 22, [4, 5]);
  fillRow(nine, 23, [4, 5]);
  nine.lines = 9;
  nine.level = levelForLines(9);
  withPiece(nine, 'O', 4, 22, 0);
  nine.grounded = true;
  const levelUp = dispatchTetrisCommand(nine, { type: 'HARD_DROP' });
  assert.equal(levelUp.state.lines, 11);
  assert.equal(levelUp.state.level, 2);
  assert.ok(getGravityMs(levelUp.state.level) < getGravityMs(1));
});

test('Tetris clear scores 800 and is Back-to-Back difficult', () => {
  const state = createInitialTetrisState({ seed: 16 });
  state.board = emptyBoard();
  for (let y = 20; y < 24; y += 1) fillRow(state, y, [5]);
  withPiece(state, 'I', 3, 20, 1);
  state.grounded = true;
  const result = dispatchTetrisCommand(state, { type: 'HARD_DROP' });
  const clear = result.events.find((event) => event.type === 'CLEAR');
  assert.equal(clear.action, 'tetris');
  assert.equal(clear.lines, 4);
  assert.equal(clear.points, 800);
  assert.equal(result.state.lines, 4);
  assert.equal(result.state.b2b, true);
  assert.ok(result.events.some((event) => event.type === 'TETRIS'));
});

test('soft drop and hard drop award 1 and 2 points per row', () => {
  const state = createInitialTetrisState({ seed: 17 });
  state.board = emptyBoard();
  withPiece(state, 'T', 3, 1, 0);
  const soft = dispatchTetrisCommand(state, { type: 'SOFT_DROP' });
  assert.equal(soft.state.score, 1);
  assert.equal(soft.state.current.y, 2);
  assert.deepEqual(soft.events[0], {
    type: 'SOFT_DROP',
    cells: getPieceCells(soft.state.current),
    points: 1,
    grounded: false,
  });

  const hard = dispatchTetrisCommand(state, { type: 'HARD_DROP' });
  assert.equal(hard.state.score, 42, '1 soft row + 21 hard rows x 2');
  assert.equal(hard.events[0].distance, 21);
});

test('spawn collision after a lock ends the game', () => {
  const state = createInitialTetrisState({ seed: 18 });
  for (let x = 3; x <= 6; x += 1) {
    state.board[3][x] = 'J';
    state.board[4][x] = 'J';
  }
  const result = dispatchTetrisCommand(state, { type: 'HARD_DROP' });
  assert.equal(result.state.status, 'gameover');
  assert.ok(result.events.some((event) => event.type === 'GAMEOVER'));
});

test('state is pure JSON and validation rejects corrupt snapshots', () => {
  const state = createInitialTetrisState({ seed: 19 });
  const json = JSON.stringify(state);
  assert.deepEqual(JSON.parse(json), state);
  assert.equal(isValidTetrisState(JSON.parse(json)), true);
  assert.equal(state.v, STATE_VERSION);

  const hasFunction = (value) => {
    if (typeof value === 'function') return true;
    if (!value || typeof value !== 'object') return false;
    return Object.values(value).some(hasFunction);
  };
  assert.equal(hasFunction(state), false);

  const wrongVersion = clone(state);
  wrongVersion.v = 99;
  assert.equal(isValidTetrisState(wrongVersion), false);

  const shortBoard = clone(state);
  shortBoard.board.pop();
  assert.equal(isValidTetrisState(shortBoard), false);

  const badCell = clone(state);
  badCell.board[0][0] = 'Q';
  assert.equal(isValidTetrisState(badCell), false);

  const badStatus = clone(state);
  badStatus.status = 'winner';
  assert.equal(isValidTetrisState(badStatus), false);

  const badNext = clone(state);
  badNext.next.pop();
  assert.equal(isValidTetrisState(badNext), false);

  const badHold = clone(state);
  badHold.hold = 'Q';
  assert.equal(isValidTetrisState(badHold), false);

  const badResets = clone(state);
  badResets.lockResets = MAX_LOCK_RESETS + 1;
  assert.equal(isValidTetrisState(badResets), false);

  const badTurns = clone(state);
  badTurns.lastRotateTurns = 3;
  assert.equal(isValidTetrisState(badTurns), false);

  const legacyTurns = clone(state);
  delete legacyTurns.lastRotateTurns;
  assert.equal(isValidTetrisState(legacyTurns), true, 'pre-existing saves stay valid');

  const badLevel = clone(state);
  badLevel.lines = 20;
  badLevel.level = 1;
  assert.equal(isValidTetrisState(badLevel), false);

  assert.deepEqual(dispatchTetrisCommand(state, { type: 'PAUSE' }).state.status, 'paused');
  assert.equal(
    dispatchTetrisCommand(state, { type: 'NEW_GAME', seed: 77 }).state.seed,
    77,
  );
});

test('validation rejects out-of-range and overlapping active pieces', () => {
  const state = createInitialTetrisState({ seed: 23 });
  assert.equal(isValidTetrisState(state), true);

  const farRight = clone(state);
  farRight.current = { ...farRight.current, x: BOARD_COLS + 3 };
  assert.equal(isValidTetrisState(farRight), false, 'active piece beyond the right wall');

  const farLeft = clone(state);
  farLeft.current = { ...farLeft.current, x: -5 };
  assert.equal(isValidTetrisState(farLeft), false, 'active piece beyond the left wall');

  const tooHigh = clone(state);
  tooHigh.current = { ...tooHigh.current, y: -HIDDEN_ROWS - 5 };
  assert.equal(isValidTetrisState(tooHigh), false, 'active piece far above the spawn buffer');

  const tooLow = clone(state);
  tooLow.current = { ...tooLow.current, y: BOARD_ROWS + 3 };
  assert.equal(isValidTetrisState(tooLow), false, 'active piece far below the well');

  // Lock a block under every in-board cell of the active piece: impossible.
  const overlapping = clone(state);
  const cells = getPieceCells(overlapping.current).filter(
    (cell) => cell.y >= 0 && cell.y < BOARD_ROWS,
  );
  assert.ok(cells.length > 0);
  for (const cell of cells) overlapping.board[cell.y][cell.x] = overlapping.current.type;
  assert.equal(isValidTetrisState(overlapping), false, 'active piece cannot overlap locked cells');

  // Same board is acceptable for a finished run: there is no active piece.
  const gameover = clone(overlapping);
  gameover.status = 'gameover';
  assert.equal(isValidTetrisState(gameover), true);
});

/* ------------------------------------------------------------------ *
 * UI / styles
 * ------------------------------------------------------------------ */

test('markup renders the final HUD, big board, unified rail and twin thumb pods', () => {
  const state = createInitialTetrisState({ seed: 20 });
  const html = renderMarkup(state, {
    flash: { action: 'tspin_double', label: 'T-SPIN DOUBLE!', points: 1200, b2b: true, combo: 3 },
  });
  assert.match(html, /class="spa-tt/);
  assert.equal((html.match(/<div class="spa-tt-cell/g) || []).length, 200);
  assert.match(html, /data-role="board"/);

  // The old handheld bezel, fake screws, repeated brandbar and CRT scanlines
  // must be completely gone: the CatCart shell owns the cartridge chrome.
  assert.doesNotMatch(html, /spa-tt-(?:bezel|screw|brandbar|scanlines)/);

  // Top 4-cell information strip, in the approved order.
  for (const [label, role] of [
    ['分数', 'score'],
    ['最高', 'best'],
    ['等级', 'level'],
    ['消行', 'lines'],
  ]) {
    assert.match(html, new RegExp(`<span class="spa-tt-stat-k">${label}</span>`));
    assert.match(html, new RegExp(`data-role="${role}"`));
  }
  assert.match(html, /class="spa-tt-stat is-score"/);
  assert.match(html, /class="spa-tt-stat is-best"/);

  // Chinese rail copy stays, but COMBO / B2B remain English by design.
  assert.match(html, /下一个/);
  assert.match(html, /暂存/);
  assert.match(html, /COMBO/);
  assert.match(html, /B2B/);
  assert.equal((html.match(/class="spa-tt-next-slot/g) || []).length, 3);
  assert.equal((html.match(/spa-tt-next-slot is-first/g) || []).length, 1);
  assert.equal((html.match(/spa-tt-next-slot is-sub/g) || []).length, 2);
  assert.match(html, /T-SPIN DOUBLE!/);
  assert.match(html, /COMBO ×3/);

  // Rotation + hard drop actions, plus the pure movement pad.
  assert.equal((html.match(/data-tt-act="(?:ccw|cw|flip|hard)"/g) || []).length, 4);
  assert.match(html, /data-tt-act="left"/);
  assert.match(html, /data-tt-act="soft"/);
  assert.match(html, /data-tt-act="right"/);
  assert.match(html, /data-tt-act="hold"/);

  // The gold HOLD key is its own right-rail button, never inside the deck.
  const deckStart = html.indexOf('class="spa-tt-deck"');
  const holdAt = html.indexOf('data-tt-act="hold"');
  assert.ok(deckStart > 0, 'deck exists');
  assert.ok(holdAt > 0 && holdAt < deckStart, 'HOLD lives in the rail above the deck');
  assert.match(html, /class="spa-tt-holdkey[^"]*" data-tt-act="hold"/);

  const controls = renderControls(state);
  assert.match(controls, /aria-label="掌机按键区"/);
  assert.equal((controls.match(/class="spa-tt-pad/g) || []).length, 2);
  assert.doesNotMatch(controls, /data-tt-act="hold"/);
  assert.match(controls, /class="spa-tt-pad is-left"/);
  assert.match(controls, /class="spa-tt-pad is-right"/);
  assert.match(controls, /data-tt-act="left"[\s\S]*?←/);
  assert.match(controls, /data-tt-act="right"[\s\S]*?→/);
  assert.match(controls, /data-tt-act="soft"[\s\S]*?软降/);
  assert.match(controls, /data-tt-act="hard"[\s\S]*?硬降/);
  assert.match(controls, /class="spa-tt-key is-sub is-hard"/);

  const boardHtml = renderBoard(state);
  assert.equal((boardHtml.match(/class="spa-tt-cell/g) || []).length, 200);
  assert.match(boardHtml, /is-ghost/);

  const paused = renderMarkup({ ...state, status: 'paused' });
  assert.match(paused, /data-overlay="paused"/);
  assert.match(paused, /已暂停/);
  assert.match(paused, /data-tt-act="pause"[\s\S]*?继续/);
  assert.match(paused, /data-tt-act="new"[\s\S]*?重开/);
  assert.match(paused, /class="spa-tt-holdkey is-used"[\s\S]*?aria-disabled="true"/);

  const over = renderMarkup({ ...state, status: 'gameover' });
  assert.match(over, /data-overlay="gameover"/);
  assert.match(over, /GAME OVER/);
  assert.match(over, /class="spa-tt-holdkey is-used"/);
});

test('mini previews stay centred, compact and exactly four cells lit', () => {
  for (const type of PIECES) {
    const html = renderMiniPiece(type);
    assert.match(html, new RegExp(`is-${type.toLowerCase()}`));
    assert.equal((html.match(/spa-tt-mini-cell is-on/g) || []).length, 4);
    const cells = miniCells(type);
    assert.equal(cells.length, 4);
    assert.ok(cells.every(([x, y]) => x >= 0 && x <= 3 && y >= 0 && y <= 1));
    const width = Math.max(...cells.map(([x]) => x)) + 1;
    const height = Math.max(...cells.map(([, y]) => y)) + 1;
    assert.equal((html.match(/class="spa-tt-mini-cell/g) || []).length, width * height);
    assert.match(html, new RegExp(`--tt-mini-w:${width};--tt-mini-h:${height}`));
    assert.ok(PIECE_NAMES[type].length > 0);
  }

  // I is a single row, O is a tight 2x2, and the rest are 3x2: all centred by
  // CSS `place-content: center` rather than by spawn-rotation offsets.
  assert.match(renderMiniPiece('I'), /--tt-mini-w:4;--tt-mini-h:1/);
  assert.match(renderMiniPiece('O'), /--tt-mini-w:2;--tt-mini-h:2/);
  assert.match(renderMiniPiece('T'), /--tt-mini-w:3;--tt-mini-h:2/);
  assert.match(renderMiniPiece('O', { compact: true }), /is-compact/);

  assert.match(renderMiniPiece(null, { empty: true, label: '空' }), /is-empty/);
  assert.match(renderMiniPiece(null, { empty: true, label: '空' }), /aria-label="空"/);

  assert.equal(formatCombo(1), '');
  assert.equal(formatCombo(2), 'COMBO ×2');
  assert.equal(formatFlash(null), '');
  assert.match(
    formatFlash({ label: 'TETRIS!', points: 800, b2b: true, combo: 2 }),
    /B2B TETRIS!/,
  );
  assert.match(renderControls(createInitialTetrisState()), /掌机按键区/);
});

test('tetris.css carries the v3-B Famicom bricks, themes and short-screen fit', () => {
  const css = fs.readFileSync(
    new URL('../games/tetris/styles/tetris.css', import.meta.url),
    'utf8',
  );
  assert.match(css, /\.spa-tt \{/);
  assert.match(css, /\.spa-tt-hud \{[\s\S]*?grid-template-columns: 1\.28fr 1\.22fr 0\.72fr 0\.78fr/);
  assert.match(css, /\.spa-tt-stage-row \{[\s\S]*?minmax\(0, 1fr\) 92px[\s\S]*?gap: 8px/);
  assert.match(css, /\.spa-tt-cell/);
  assert.match(css, /\.spa-tt-key/);
  assert.match(css, /\.spa-tt-flash/);
  assert.match(css, /@keyframes spaTtFlash/);
  assert.match(css, /@keyframes spaTtClear/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media \(max-width: 380px\)/);
  assert.match(css, /@media \(max-width: 340px\)/);
  assert.match(css, /@media \(max-height: 730px\)/);
  assert.match(css, /@media \(max-height: 670px\)/);
  assert.match(css, /@media \(max-height: 600px\)/);
  assert.match(
    css,
    /@media \(orientation: landscape\) and \(max-height: 560px\)\s*\{[\s\S]*?\.spa-tt\s*\{[^}]*max-width:\s*310px/,
    'short landscape phones keep a readable 10-column board instead of a height-derived needle',
  );
  assert.match(css, /\.spa-root\[data-theme="light"\] \.spa-tt/);
  assert.match(css, /data-theme-pref="tavern"/);
  assert.doesNotMatch(css, /spa-tt-(?:bezel|screw|brandbar|scanlines)/);
  assert.doesNotMatch(css, /--tt-piece-[ab]/);
  assert.doesNotMatch(css, /@import/);
  assert.doesNotMatch(css, /url\(/);
  assert.doesNotMatch(css, /(^|\n)\s*(body|html|div|button|canvas)\s*\{/);

  // Exact enamel palette from the approved final design.
  const palette = {
    i: ['#48a4a6', '#296b6e'],
    o: ['#e0b44c', '#99731f'],
    t: ['#8f63b0', '#573473'],
    s: ['#58a165', '#2e6639'],
    z: ['#c74252', '#7a1f2b'],
    j: ['#4c75b8', '#28477d'],
    l: ['#d97c3e', '#8c4619'],
  };
  for (const [type, [face, lip]] of Object.entries(palette)) {
    assert.match(
      css,
      new RegExp(`\\.is-${type} \\{[^}]*--tt-pc:\\s*${face};[^}]*--tt-pc-lo:\\s*${lip}`),
      `${type.toUpperCase()} keeps the final enamel palette`,
    );
  }

  const brickStart = css.indexOf('.spa-tt-cell.is-filled {');
  const brickEnd = css.indexOf('.spa-tt-cell.is-active {');
  assert.ok(brickStart > 0 && brickEnd > brickStart);
  const brick = css.slice(brickStart, brickEnd);
  assert.match(brick, /background: var\(--tt-pc\)/);
  assert.match(brick, /border: 1\.5px solid var\(--tt-brick-ink\)/);
  assert.match(brick, /border-radius: 1\.5px/);
  assert.match(brick, /box-shadow: inset -2px -2px 0 var\(--tt-pc-lo\)/);
  assert.match(css, /\.spa-tt-cell\.is-filled::before \{[\s\S]*?width: 3px;[\s\S]*?height: 3px;/);
  assert.match(css, /background: #fbf5e6/);
  assert.match(
    css,
    /box-shadow: 3px 0 0 rgba\(251, 245, 230, 0\.65\), 0 3px 0 rgba\(251, 245, 230, 0\.65\)/,
  );

  const ghostStart = css.indexOf('.spa-tt-cell.is-ghost {');
  const ghostEnd = css.indexOf('.spa-tt-cell.is-clearing {');
  assert.ok(ghostStart > 0 && ghostEnd > ghostStart);
  const ghost = css.slice(ghostStart, ghostEnd);
  assert.match(ghost, /border: 1\.5px dashed var\(--tt-pc\)/);
  assert.match(ghost, /color-mix\(in srgb, var\(--tt-pc\) 16%, var\(--tt-cell-bg\)\)/);

  const miniStart = css.indexOf('.spa-tt-mini-cell.is-on {');
  const miniEnd = css.indexOf('.spa-tt-mini-cell.is-on::before');
  assert.ok(miniStart > 0 && miniEnd > miniStart);
  const mini = css.slice(miniStart, miniEnd);
  assert.match(mini, /background: var\(--tt-pc\)/);
  assert.match(mini, /border: 1px solid var\(--tt-brick-ink\)/);
  assert.match(mini, /box-shadow: inset -1\.5px -1\.5px 0 var\(--tt-pc-lo\)/);
  assert.match(css, /\.spa-tt-mini-cell\.is-on::before \{[\s\S]*?width: 2px;[\s\S]*?height: 2px;/);
  assert.match(css, /\.spa-tt-mini \{[\s\S]*?place-content: center/);
  assert.match(css, /grid-template-columns: repeat\(var\(--tt-mini-w, 4\), var\(--tt-mini-px\)\)/);
  assert.match(css, /grid-template-rows: repeat\(var\(--tt-mini-h, 2\), var\(--tt-mini-px\)\)/);

  // Twin framed thumb pods and the rail-bottom HOLD key.
  const deckStart = css.indexOf('.spa-tt-deck {');
  const padStart = css.indexOf('.spa-tt-pad {');
  assert.ok(deckStart > 0 && padStart > deckStart);
  const deck = css.slice(deckStart, padStart);
  assert.match(deck, /grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/);
  assert.match(deck, /column-gap: 10px/);
  assert.match(deck, /touch-action: none/);
  const pad = css.slice(padStart, css.indexOf('.spa-tt-key-row {'));
  assert.match(pad, /gap: 8px/);
  assert.match(pad, /touch-action: none/);
  assert.match(pad, /border: 2px solid var\(--spa-border/);
  assert.match(pad, /background: var\(--spa-surface-2/);
  assert.match(pad, /box-shadow: var\(--spa-shadow-card/);
  assert.match(css, /\.spa-tt-holdkey \{[\s\S]*?margin-top: auto/);

  // Light shell must keep dark text on grey keys and readable action keys.
  const lightStart = css.indexOf('.spa-root[data-theme="light"] .spa-tt,');
  const lightEnd = css.indexOf('/* Auto light mode.');
  assert.ok(lightStart > 0 && lightEnd > lightStart);
  const lightCss = css.slice(lightStart, lightEnd);
  for (const cls of [
    'spa-tt-holdkey',
    'spa-tt-hold-title',
    'spa-tt-hold-cta',
    'spa-tt-tac-b2b.is-on',
    'spa-tt-key.is-hard',
  ]) {
    assert.match(lightCss, new RegExp(`\\.${cls.replace('.', '\\.')}\\b`), `${cls} needs a light override`);
  }
  assert.match(lightCss, /--tt-score-fg: #b22e46/);
  assert.match(lightCss, /--tt-hold-fg: #6b4200/);
  assert.match(lightCss, /--tt-b2b-fg: #871a2d/);

  // Auto light must explicitly exclude both dark and the Tavern host skins.
  assert.match(
    css,
    /\.spa-root:not\(\[data-theme="dark"\]\):not\(\.spa-theme-dark\):not\(\[data-theme-pref="tavern"\]\) \.spa-tt/,
  );

  const tavernStart = css.indexOf('data-theme-pref="tavern"');
  const tavernCss = css.slice(tavernStart);
  for (const shellVar of [
    '--spa-bg',
    '--spa-surface',
    '--spa-surface-2',
    '--spa-border',
    '--spa-text',
    '--spa-muted',
    '--spa-accent',
    '--spa-accent-fg',
    '--spa-gold',
    '--spa-danger',
  ]) {
    assert.match(tavernCss, new RegExp(`var\\(${shellVar}\\b`), `${shellVar} must be mapped in Tavern`);
  }
});

test('style.css shrink-wraps Tetris and keeps two independent drawer fallbacks', () => {
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  assert.match(css, /\.spa-shell\[data-game="tetris"\]\s*\{\s*height: auto;\s*\}/);

  const drawerRule = css.match(
    /\.spa-shell\[data-game="tetris"\]\.spa-shell-drawer-open\s*\{[^}]*height: 100%;/,
  );
  const hasRule = css.match(
    /\.spa-shell\[data-game="tetris"\]:has\(\.spa-drawer:not\(\[hidden\]\)\)\s*\{[^}]*height: 100%;/,
  );
  assert.ok(drawerRule, 'class fallback must be its own rule');
  assert.ok(hasRule, ':has() fallback must be its own rule');
  assert.ok(
    drawerRule.index !== undefined && hasRule.index !== undefined && drawerRule.index < hasRule.index,
    'drawer fallbacks stay as two separate rules for old WebViews',
  );
});
/* ------------------------------------------------------------------ *
 * Headless controller harness
 * ------------------------------------------------------------------ */

function createFakeDomEnv({ drawerOpen = false } = {}) {
  const originalDocument = globalThis.document;
  const originalWindow = globalThis.window;
  const docListeners = new Map();
  const winListeners = new Map();

  function makeEl(tag) {
    const listeners = new Map();
    const classSet = new Set();
    const children = [];
    const element = {
      tagName: String(tag || 'div').toUpperCase(),
      className: '',
      style: {},
      dataset: {},
      disabled: false,
      hidden: false,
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
          return classSet.has(name) || element.className.split(/\s+/).includes(name);
        },
        toggle(name, force) {
          const on = force === undefined ? !element.classList.contains(name) : Boolean(force);
          if (on) classSet.add(name);
          else classSet.delete(name);
          return on;
        },
      },
      set innerHTML(value) {
        element._html = String(value);
        for (const child of children) child.parentNode = null;
        children.length = 0;
      },
      get innerHTML() {
        return element._html;
      },
      appendChild(child) {
        child.parentNode = element;
        children.push(child);
        return child;
      },
      remove() {
        if (!element.parentNode) return;
        const index = element.parentNode.children.indexOf(element);
        if (index >= 0) element.parentNode.children.splice(index, 1);
        element.parentNode = null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      listenerCount(type) {
        if (type) return listeners.get(type)?.size || 0;
        let total = 0;
        for (const set of listeners.values()) total += set.size;
        return total;
      },
      dispatch(type, event = {}) {
        for (const fn of [...(listeners.get(type) || [])]) fn(event);
      },
      setPointerCapture() {},
      releasePointerCapture() {},
      closest() {
        return null;
      },
    };
    return element;
  }

  const documentMock = {
    createElement: (tag) => makeEl(tag),
    querySelector(selector) {
      if (selector === '.spa-drawer:not([hidden])') {
        return drawerOpen ? makeEl('div') : null;
      }
      return null;
    },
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

  const windowMock = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of [...(winListeners.get(type) || [])]) fn(event);
    },
    listenerCount(type) {
      return winListeners.get(type)?.size || 0;
    },
  };

  globalThis.document = documentMock;
  globalThis.window = windowMock;
  return {
    container: makeEl('div'),
    document: documentMock,
    window: windowMock,
    restore() {
      globalThis.document = originalDocument;
      if (originalWindow === undefined) delete globalThis.window;
      else globalThis.window = originalWindow;
    },
  };
}

function createSchedulerMock() {
  let nextId = 1;
  const tasks = new Map();
  const history = [];
  function schedule(fn, delay, tag = 'timer') {
    const id = nextId++;
    tasks.set(id, { id, fn, delay, tag });
    history.push({ id, delay, tag });
    return id;
  }
  function cancel(id) {
    return tasks.delete(id);
  }
  function cancelAll() {
    tasks.clear();
  }
  function runNext() {
    const entry = tasks.entries().next();
    if (entry.done) return null;
    const [id, task] = entry.value;
    tasks.delete(id);
    task.fn();
    return task;
  }
  function runAll(limit = 200) {
    let count = 0;
    while (tasks.size > 0 && count < limit) {
      runNext();
      count += 1;
    }
    return count;
  }
  return {
    schedule,
    cancel,
    cancelAll,
    runNext,
    runAll,
    pendingCount: () => tasks.size,
    history,
  };
}

function mountTetris(env, initialSave = null, options = {}) {
  let stored = initialSave === null ? null : clone(initialSave);
  const writes = [];
  const toasts = [];
  const sounds = [];
  const backups = [];
  const titles = [];
  const scheduler = createSchedulerMock();

  const storage = {
    getGameData(id) {
      assert.equal(id, 'tetris');
      if (options.getThrows) throw new Error('storage read failed');
      return stored === null ? null : clone(stored);
    },
    setGameData(id, data, writeOptions = {}) {
      assert.equal(id, 'tetris');
      if (options.setThrows) throw new Error('storage write failed');
      stored = clone(data);
      writes.push({ data: clone(data), immediate: Boolean(writeOptions.immediate) });
    },
    backupCrashSnapshot(reason) {
      backups.push(reason);
      if (options.backupThrows) throw new Error('backup failed');
      return options.backupReturns ?? true;
    },
  };

  const ctx = {
    container: env.container,
    storage,
    scheduler,
    sound: { play: (kind) => sounds.push(kind) },
    toast: (message, kind = 'info') => toasts.push({ message, kind }),
    setHeaderTitle: (title) => titles.push(title),
    getPrefs: () => ({}),
  };

  const instance = tetrisGame.mount(ctx);
  const root = env.container.children[0];
  assert.ok(root, 'controller must append its root');

  function key(value, keyOptions = {}) {
    env.document.dispatch('keydown', {
      key: value,
      target: keyOptions.target || { tagName: 'DIV' },
      repeat: Boolean(keyOptions.repeat),
      preventDefault() {},
    });
  }

  return {
    instance,
    root,
    scheduler,
    getStored: () => (stored === null ? null : clone(stored)),
    writes,
    toasts,
    sounds,
    backups,
    titles,
    key,
    pointerDown(act, pointerId = 1) {
      root.dispatch('pointerdown', {
        target: {
          dataset: { ttAct: act },
          setPointerCapture() {},
        },
        pointerId,
        button: 0,
        pointerType: 'touch',
        preventDefault() {},
      });
    },
    pointerUp(pointerId) {
      root.dispatch('pointerup', pointerId === undefined ? {} : { pointerId });
    },
    click(act) {
      root.dispatch('click', {
        target: { dataset: { ttAct: act } },
        preventDefault() {},
      });
    },
  };
}

/* ------------------------------------------------------------------ *
 * Controller
 * ------------------------------------------------------------------ */

test('controller metadata, fresh mount, scheduled loop and teardown', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountTetris(env);
    assert.equal(tetrisGame.id, 'tetris');
    assert.equal(tetrisGame.name, '俄罗斯方块');
    assert.equal(tetrisGame.icon, '🧱');
    assert.ok(tetrisGame.subtitle.length > 0);
    assert.equal(typeof tetrisGame.mount, 'function');
    assert.equal(tetrisGame.engineModuleUrl.endsWith('/games/tetris/engine.js'), true);

    assert.deepEqual(view.titles, ['俄罗斯方块']);
    assert.equal(view.scheduler.pendingCount(), 1);
    assert.equal(view.scheduler.history.at(-1).tag, 'tetris-tick');
    assert.equal(view.scheduler.history.at(-1).delay, TICK_MS);
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.equal(view.instance.__test.isTickArmed(), true);
    assert.ok(view.instance.__test.getHtml().length > 1000);
    assert.equal(env.document.listenerCount('keydown'), 1);
    assert.ok(view.instance.__test.listenerCount() >= 4);
    assert.equal(typeof view.instance.destroy, 'function');
    assert.equal(typeof view.instance.onPause, 'function');
    assert.equal(typeof view.instance.onResume, 'function');

    view.instance.unmount();
    assert.equal(env.container.children.length, 0);
    assert.equal(env.document.listenerCount('keydown'), 0);
    assert.equal(view.root.listenerCount(), 0);
    assert.equal(view.scheduler.pendingCount(), 0);
    assert.equal(view.instance.__test.isTickArmed(), false);
  } finally {
    env.restore();
  }
});

test('loaded running save rehydrates paused, persists pause, and never resumes on resume()', () => {
  const env = createFakeDomEnv();
  try {
    const saved = createInitialTetrisState({ seed: 30 });
    saved.status = 'playing';
    const view = mountTetris(env, saved);
    assert.equal(view.instance.__test.getState().status, 'paused');
    assert.equal(view.scheduler.pendingCount(), 0);
    assert.equal(view.writes.at(-1).data.status, 'paused');
    assert.equal(view.writes.at(-1).immediate, true);

    view.instance.resume();
    assert.equal(view.instance.__test.getState().status, 'paused');
    assert.equal(view.scheduler.pendingCount(), 0);

    view.instance.__test.tap('pause');
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.equal(view.scheduler.pendingCount(), 1);

    view.instance.pause();
    assert.equal(view.instance.__test.getState().status, 'paused');
    assert.equal(view.scheduler.pendingCount(), 0);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('invalid saves back up, toast, and start a clean game', () => {
  const env = createFakeDomEnv();
  try {
    const corrupt = { v: STATE_VERSION, board: 'broken' };
    const view = mountTetris(env, corrupt);
    assert.deepEqual(view.backups, ['tetris:invalid_save']);
    assert.equal(view.toasts.length, 1);
    assert.match(view.toasts[0].message, /损坏/);
    assert.equal(view.toasts[0].kind, 'warning');
    assert.equal(isValidTetrisState(view.instance.__test.getState()), true);
    assert.equal(view.writes.at(-1).immediate, true);
    view.instance.unmount();

    const noBackup = mountTetris(createFakeDomEnv(), corrupt, { backupReturns: false });
    assert.match(noBackup.toasts[0].message, /备份失败/);
    noBackup.instance.unmount();

    const envThrow = createFakeDomEnv();
    const backupThrows = mountTetris(envThrow, corrupt, { backupThrows: true });
    assert.match(backupThrows.toasts[0].message, /备份失败/);
    backupThrows.instance.unmount();
    envThrow.restore();
  } finally {
    env.restore();
  }
});

test('storage read/write failures do not break mount or cleanup', () => {
  const env = createFakeDomEnv();
  try {
    const saved = createInitialTetrisState({ seed: 31 });
    saved.status = 'paused';
    const readableFail = mountTetris(env, saved, { getThrows: true });
    assert.equal(readableFail.instance.__test.getState().status, 'playing');
    readableFail.instance.unmount();

    const unwritable = mountTetris(env, saved, { setThrows: true });
    assert.equal(unwritable.instance.__test.getState().status, 'paused');
    assert.equal(unwritable.writes.length, 0);
    unwritable.instance.unmount();
  } finally {
    env.restore();
  }
});

test('pointer controls trigger immediately and DAS stops on pointerup', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountTetris(env);
    const start = view.instance.__test.getState();
    view.pointerDown('left');
    const afterLeft = view.instance.__test.getState();
    assert.equal(afterLeft.current.x, start.current.x - 1);
    assert.equal(view.instance.__test.isRepeatArmed(), true);
    assert.ok(view.sounds.includes('tt_move'));

    view.pointerUp();
    assert.equal(view.instance.__test.isRepeatArmed(), false);

    const beforeRotate = view.instance.__test.getState();
    view.pointerDown('cw');
    const afterRotate = view.instance.__test.getState();
    assert.notEqual(afterRotate.current.rotation, beforeRotate.current.rotation);
    assert.equal(view.instance.__test.isRepeatArmed(), false);
    assert.ok(view.sounds.includes('tt_rotate'));

    const beforeHold = view.instance.__test.getState();
    view.pointerDown('hold');
    const afterHold = view.instance.__test.getState();
    assert.equal(afterHold.hold, beforeHold.current.type);
    assert.equal(afterHold.canHold, false);
    assert.ok(view.sounds.includes('tt_hold'));

    view.pointerDown('hold');
    assert.equal(view.toasts.length, 0, 'a second hold is blocked without a toast');

    view.pointerDown('hard');
    assert.ok(view.sounds.includes('tt_drop'));
    assert.equal(view.instance.__test.isRepeatArmed(), false);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('blur, visibilitychange, contextmenu and flush all abort DAS/ARR', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountTetris(env);

    view.pointerDown('left');
    assert.equal(view.instance.__test.isRepeatArmed(), true);
    env.window.dispatch('blur');
    assert.equal(view.instance.__test.isRepeatArmed(), false);
    assert.equal(
      view.instance.__test.getState().status,
      'playing',
      'a legacy window stub without matchMedia keeps the old no-pause behaviour',
    );

    view.pointerDown('right');
    assert.equal(view.instance.__test.isRepeatArmed(), true);
    env.document.hidden = true;
    env.document.dispatch('visibilitychange');
    assert.equal(view.instance.__test.isRepeatArmed(), false);

    env.document.hidden = false;
    view.pointerDown('left');
    assert.equal(view.instance.__test.isRepeatArmed(), true);
    env.document.dispatch('visibilitychange');
    assert.equal(view.instance.__test.isRepeatArmed(), true, 'visible tab keeps DAS');

    view.root.dispatch('contextmenu', {});
    assert.equal(view.instance.__test.isRepeatArmed(), false);

    view.pointerDown('right');
    assert.equal(view.instance.__test.isRepeatArmed(), true);
    view.instance.flush();
    assert.equal(view.instance.__test.isRepeatArmed(), false);
    assert.equal(view.writes.at(-1).immediate, true);

    view.instance.unmount();
    assert.equal(env.window.listenerCount('blur'), 0);
    assert.equal(env.document.listenerCount('visibilitychange'), 0);
  } finally {
    env.restore();
  }
});

test('fine-pointer window blur auto-pauses Tetris; touch sessions keep playing', () => {
  const fineEnv = createFakeDomEnv();
  try {
    fineEnv.window.matchMedia = (query) => ({
      media: query,
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    });
    const view = mountTetris(fineEnv);
    assert.equal(view.instance.__test.getState().status, 'playing');
    fineEnv.window.dispatch('blur');
    assert.equal(
      view.instance.__test.getState().status,
      'paused',
      'desktop Alt-Tab freezes the falling piece instead of letting it hit the floor',
    );
    assert.equal(view.instance.__test.isTickArmed(), false, 'gravity is cleared while blurred');
    view.instance.unmount();
  } finally {
    fineEnv.restore();
  }

  const touchEnv = createFakeDomEnv();
  try {
    touchEnv.window.matchMedia = (query) => ({
      media: query,
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    });
    const view = mountTetris(touchEnv);
    touchEnv.window.dispatch('blur');
    assert.equal(
      view.instance.__test.getState().status,
      'playing',
      'a coarse pointer (Android rotation / system dialog blur) never auto-pauses',
    );
    assert.equal(view.instance.__test.isTickArmed(), true);
    view.instance.unmount();
  } finally {
    touchEnv.restore();
  }
});

test('a second thumb tapping rotate or hard drop does not cancel DAS', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountTetris(env);

    view.pointerDown('left', 11);
    assert.equal(view.instance.__test.isRepeatArmed(), true);
    view.pointerDown('cw', 22);
    assert.equal(view.instance.__test.isRepeatArmed(), true, 'rotate must not stop DAS');
    view.pointerUp(22);
    assert.equal(view.instance.__test.isRepeatArmed(), true, 'other pointer release keeps DAS');
    view.pointerDown('hard', 33);
    assert.equal(view.instance.__test.isRepeatArmed(), true, 'hard drop must not stop DAS');
    view.pointerUp(33);
    assert.equal(view.instance.__test.isRepeatArmed(), true);
    view.pointerUp(11);
    assert.equal(view.instance.__test.isRepeatArmed(), false, 'owner release stops DAS');

    // Long presses can synthesise a click after the 700ms pointerdown guard;
    // pointerup refreshes it so the tap is not applied twice.
    view.pointerDown('left', 44);
    view.pointerUp(44);
    const settled = view.instance.__test.getState();
    view.click('left');
    assert.deepEqual(view.instance.__test.getState().current, settled.current);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('held direction keys repeat, while rotations stay one-shot and buttons own Space', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountTetris(env);
    const initial = view.instance.__test.getState();

    view.key('ArrowLeft', { repeat: true });
    assert.equal(view.instance.__test.getState().current.x, initial.current.x - 1);
    view.key('ArrowLeft', { repeat: true });
    assert.equal(view.instance.__test.getState().current.x, initial.current.x - 2);

    view.key('ArrowRight', { repeat: true });
    assert.equal(view.instance.__test.getState().current.x, initial.current.x - 1);

    const beforeSoft = view.instance.__test.getState();
    view.key('ArrowDown', { repeat: true });
    const afterSoft = view.instance.__test.getState();
    assert.equal(afterSoft.current.y, beforeSoft.current.y + 1, 'held Down keeps soft dropping');
    assert.equal(afterSoft.score, beforeSoft.score + 1);

    const beforeRotate = view.instance.__test.getState();
    view.key('z', { repeat: true });
    view.key('x', { repeat: true });
    assert.equal(view.instance.__test.getState().current.rotation, beforeRotate.current.rotation);

    const beforeSpace = view.instance.__test.getState();
    view.key(' ', { target: { tagName: 'BUTTON' } });
    assert.equal(view.instance.__test.getState().current.y, beforeSpace.current.y, 'Space on a focused button never hard-drops');
    assert.equal(view.instance.__test.getState().score, beforeSpace.score);
    view.key('Enter', { target: { tagName: 'button' } });
    assert.equal(view.instance.__test.getState().current.y, beforeSpace.current.y, 'Enter on a focused button is left alone');

    view.key(' ');
    assert.ok(view.sounds.includes('tt_drop'), 'Space on the page still hard-drops');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('keyboard mapping covers rotate, 180, hold, hard drop and pause', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountTetris(env);
    const initial = view.instance.__test.getState();

    view.key('ArrowLeft');
    assert.equal(view.instance.__test.getState().current.x, initial.current.x - 1);
    view.key('ArrowRight');
    assert.equal(view.instance.__test.getState().current.x, initial.current.x);

    const beforeCcw = view.instance.__test.getState();
    view.key('z');
    assert.notEqual(view.instance.__test.getState().current.rotation, beforeCcw.current.rotation);
    view.key('x');
    assert.equal(view.instance.__test.getState().current.rotation, beforeCcw.current.rotation);

    view.key('a');
    assert.equal(view.instance.__test.getState().current.rotation, (beforeCcw.current.rotation + 2) % 4);
    view.key('c');
    assert.equal(view.instance.__test.getState().canHold, false);
    assert.ok(view.instance.__test.getState().hold);

    view.key('p');
    assert.equal(view.instance.__test.getState().status, 'paused');
    assert.equal(view.scheduler.pendingCount(), 0);
    const pausedX = view.instance.__test.getState().current.x;
    view.key('ArrowLeft');
    assert.equal(view.instance.__test.getState().current.x, pausedX);
    view.key('p');
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.equal(view.scheduler.pendingCount(), 1);

    view.key(' ');
    assert.ok(view.sounds.includes('tt_drop'));
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller maps tetris and gameover engine events to their sounds', () => {
  const env = createFakeDomEnv();
  try {
    const tetris = createInitialTetrisState({ seed: 33 });
    tetris.board = emptyBoard();
    for (let y = 20; y < 24; y += 1) fillRow(tetris, y, [5]);
    tetris.current = { type: 'I', x: 3, y: 20, rotation: 1 };
    tetris.grounded = true;
    tetris.status = 'paused';
    const tetrisView = mountTetris(env, tetris);
    tetrisView.instance.__test.tap('pause');
    tetrisView.pointerDown('hard');
    assert.ok(tetrisView.sounds.includes('tt_tetris'));
    assert.ok(tetrisView.sounds.includes('tt_clear'));
    tetrisView.instance.unmount();

    const over = createInitialTetrisState({ seed: 34 });
    for (let x = 3; x <= 6; x += 1) {
      over.board[3][x] = 'J';
      over.board[4][x] = 'J';
    }
    // Park the active piece away from the blocked spawn rows: a paused save
    // must be physically legal, then the next spawn after the hard drop hits
    // the blocks and ends the run.
    over.current = { type: 'S', rotation: 0, x: 0, y: 10 };
    over.status = 'paused';
    const overView = mountTetris(env, over);
    overView.instance.__test.tap('pause');
    overView.pointerDown('hard');
    assert.equal(overView.instance.__test.getState().status, 'gameover');
    assert.ok(overView.sounds.includes('tt_gameover'));
    assert.deepEqual(overView.toasts, [], 'the game-over overlay replaces the toast');
    overView.instance.unmount();
  } finally {
    env.restore();
  }
});

test('scheduler ticks advance gravity and lock through the controller', () => {
  const env = createFakeDomEnv();
  try {
    const state = createInitialTetrisState({ seed: 32 });
    state.board = emptyBoard();
    state.current = { type: 'T', x: 3, y: 21, rotation: 0 };
    state.grounded = false;
    state.status = 'paused';

    const view = mountTetris(env, state);
    assert.equal(view.instance.__test.getState().status, 'paused');
    assert.equal(view.scheduler.pendingCount(), 0);
    view.instance.__test.tap('pause');
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.equal(view.scheduler.pendingCount(), 1);

    const dropY = view.instance.__test.getState().current.y;
    view.scheduler.runNext();
    assert.equal(view.instance.__test.getState().current.y, dropY, 'level 1 gravity is slower than one UI tick');
    assert.equal(view.scheduler.pendingCount(), 1, 'next gravity tick is armed');

    const before = view.instance.__test.getState();
    view.instance.__test.tick(850 + LOCK_DELAY_MS);
    const after = view.instance.__test.getState();
    assert.notDeepEqual(after.current, before.current);
    assert.ok(view.sounds.includes('tt_lock'));
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('pause/unmount clears every timer and does not leak listeners', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountTetris(env);
    view.pointerDown('left');
    assert.equal(view.instance.__test.isRepeatArmed(), true);
    view.instance.pause();
    assert.equal(view.instance.__test.isRepeatArmed(), false);
    assert.equal(view.instance.__test.isTickArmed(), false);
    assert.equal(view.scheduler.pendingCount(), 0);

    view.instance.destroy();
    assert.equal(view.instance.__test.isRepeatArmed(), false);
    assert.equal(view.instance.__test.isTickArmed(), false);
    assert.equal(view.scheduler.pendingCount(), 0);
    assert.equal(env.document.listenerCount('keydown'), 0);
    assert.equal(view.root.listenerCount(), 0);

    const fresh = mountTetris(env);
    fresh.pointerDown('hard');
    fresh.instance.unmount();
    assert.equal(fresh.instance.__test.isRepeatArmed(), false);
    assert.equal(fresh.scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('flash callout appears for a T-Spin Double and expires via tracked timer', async () => {
  const state = makeTsdState();
  const env = createFakeDomEnv();
  try {
    const view = mountTetris(env, state);
    assert.equal(view.instance.__test.getState().status, 'paused');
    view.instance.__test.tap('pause');
    // Replace controller state indirectly through a real command sequence:
    // rotate then hard drop are driven via keyboard for authenticity.
    view.key('x');
    view.key(' ');
    const flash = view.instance.__test.getFlash();
    assert.ok(flash);
    assert.equal(flash.label, 'T-SPIN DOUBLE!');
    assert.equal(flash.points, 1200);
    assert.match(view.instance.__test.getHtml(), /T-SPIN DOUBLE!/);
    assert.ok(view.sounds.includes('tt_tspin'));
    assert.ok(view.sounds.includes('tt_clear'));

    await new Promise((resolve) => setTimeout(resolve, FLASH_MS + 80));
    assert.equal(view.instance.__test.getFlash(), null);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller resets to a valid fresh game and persists best score', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountTetris(env);
    const before = view.instance.__test.getState();
    view.instance.__test.dispatch({ type: 'NEW_GAME', seed: 99 });
    const state = view.instance.__test.getState();
    assert.equal(state.seed, 99);
    assert.equal(state.status, 'playing');
    assert.equal(state.score, 0);
    assert.equal(state.lines, 0);
    assert.equal(state.level, 1);
    assert.equal(state.bestScore >= before.bestScore, true);
    assert.equal(isValidTetrisState(state), true);
    view.instance.unmount();
    assert.ok(view.writes.length > 0);
  } finally {
    env.restore();
  }
});

test('restart is one tap with no progress or after game over', () => {
  const env = createFakeDomEnv();
  try {
    const fresh = mountTetris(env);
    const writesBefore = fresh.writes.length;
    fresh.instance.__test.tap('new');
    assert.equal(fresh.instance.__test.isNewArmed(), false, 'a fresh run restarts at once');
    assert.equal(fresh.instance.__test.getState().status, 'playing');
    assert.ok(fresh.writes.length > writesBefore, 'the restart is persisted');
    fresh.instance.unmount();

    const over = createInitialTetrisState({ seed: 71 });
    over.status = 'gameover';
    const overView = mountTetris(env, over);
    overView.instance.__test.tap('new');
    assert.equal(overView.instance.__test.isNewArmed(), false, 'game over restarts at once');
    assert.equal(overView.instance.__test.getState().status, 'playing');
    assert.equal(overView.instance.__test.getState().score, 0);
    overView.instance.unmount();
  } finally {
    env.restore();
  }
});

test('mid-run restart arms in place, never drops the run, and needs a second tap', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountTetris(env);
    view.instance.__test.tap('hard');
    const live = view.instance.__test.getState();
    assert.equal(live.board.some((row) => row.some(Boolean)), true, 'a piece is on the board');

    const writesBefore = view.writes.length;
    view.instance.__test.tap('new');
    assert.equal(view.instance.__test.isNewArmed(), true);
    assert.deepEqual(view.instance.__test.getState(), live, 'arming leaves the run untouched');
    assert.equal(view.writes.length, writesBefore, 'arming does not persist anything');
    assert.match(view.instance.__test.getHtml(), /class="spa-key spa-tt-sys-btn is-armed"/);
    assert.match(view.instance.__test.getHtml(), /确认\?/);
    assert.deepEqual(view.toasts, [], 'arming never pops a toast');

    view.instance.__test.tap('new');
    const reset = view.instance.__test.getState();
    assert.equal(view.instance.__test.isNewArmed(), false);
    assert.equal(reset.status, 'playing');
    assert.equal(reset.score, 0);
    assert.equal(reset.lines, 0);
    assert.equal(reset.board.some((row) => row.some(Boolean)), false, 'the second tap clears the board');
    assert.equal(reset.hold, null);
    assert.doesNotMatch(view.instance.__test.getHtml(), /确认\?/);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('a mid-run action or pause cancels the armed restart', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountTetris(env);
    view.instance.__test.tap('left');
    for (const act of ['left', 'right', 'soft', 'cw', 'ccw', 'flip', 'hard', 'hold']) {
      if (!view.instance.__test.isNewArmed()) {
        view.instance.__test.tap('new');
        assert.equal(view.instance.__test.isNewArmed(), true, `${act} setup must arm`);
      }
      view.instance.__test.tap(act);
      assert.equal(view.instance.__test.isNewArmed(), false, `${act} must cancel the confirmation`);
    }

    view.instance.__test.tap('new');
    assert.equal(view.instance.__test.isNewArmed(), true);
    view.instance.__test.tap('pause');
    assert.equal(view.instance.__test.isNewArmed(), false, 'pause must cancel the confirmation');

    // The paused overlay's own restart button arms and confirms in place.
    view.instance.__test.tap('new');
    assert.equal(view.instance.__test.isNewArmed(), true);
    assert.match(view.instance.__test.getHtml(), /spa-tt-overlay-btn is-armed" data-tt-act="new"/);
    assert.match(view.instance.__test.getHtml(), /再点确认/);
    assert.equal(view.instance.__test.getState().status, 'paused', 'arming keeps the pause');
    view.instance.__test.tap('new');
    assert.equal(view.instance.__test.isNewArmed(), false);
    assert.equal(view.instance.__test.getState().status, 'playing');

    view.instance.__test.tap('left');
    view.instance.__test.tap('new');
    assert.equal(view.instance.__test.isNewArmed(), true);
    view.instance.pause();
    assert.equal(view.instance.__test.isNewArmed(), false, 'lifecycle pause must cancel it');

    view.instance.__test.tap('new');
    assert.equal(view.instance.__test.isNewArmed(), true);
    view.instance.destroy();
    assert.equal(view.instance.__test.isNewArmed(), false, 'teardown must cancel it');
  } finally {
    env.restore();
  }
});

test('restart confirmation expires after the two-tap window', () => {
  const env = createFakeDomEnv();
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  let view = null;
  try {
    view = mountTetris(env);
    view.instance.__test.tap('left');

    let armCallback = null;
    globalThis.setTimeout = (fn, ms) => {
      armCallback = fn;
      assert.equal(ms, TWO_TAP_CONFIRM_MS);
      return 4242;
    };
    globalThis.clearTimeout = () => {};

    view.instance.__test.tap('new');
    assert.equal(view.instance.__test.isNewArmed(), true);
    assert.equal(typeof armCallback, 'function', 'arming schedules the auto-cancel timer');

    armCallback();
    assert.equal(view.instance.__test.isNewArmed(), false);
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.match(view.instance.__test.getHtml(), /重开/);
    assert.doesNotMatch(view.instance.__test.getHtml(), /确认\?/);
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    view?.instance.unmount();
    env.restore();
  }
});

test('#11: tetris gravity-tick CLEAR persists board without blocking main thread mid-game', () => {
  const env = createFakeDomEnv();
  try {
    const preClear = createInitialTetrisState({ seed: 7 });
    for (let y = 20; y < 24; y += 1) fillRow(preClear, y, [5]);
    withPiece(preClear, 'I', 3, 20, 1);
    preClear.grounded = true;
    preClear.lockElapsedMs = 490; // next 50ms gravity tick crosses LOCK_DELAY_MS and triggers 4-line CLEAR
    assert.equal(isValidTetrisState(preClear), true);

    const view = mountTetris(env, preClear);
    // Mount pauses a playing save, so resume first
    view.instance.__test.dispatch({ type: 'RESUME' });
    const writesBefore = view.writes.length;

    // Advance one gravity tick
    assert.equal(view.scheduler.pendingCount(), 1);
    view.scheduler.runNext();

    const latestWrite = view.writes[view.writes.length - 1];
    assert.ok(view.writes.length > writesBefore, 'gravity tick CLEAR must persist updated board');
    assert.equal(latestWrite.immediate, false, 'mid-game CLEAR avoids synchronous full-save stutter');
    assert.equal(latestWrite.data.lines, 4);
    assert.equal(latestWrite.data.status, 'playing');

    // Lifecycle pause/unmount still flushes synchronously.
    view.instance.pause();
    assert.equal(view.writes.at(-1).immediate, true);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('lowest-row descent resets lockResets under Guideline Extended Placement, without allowing same-row stalling', () => {
  const state = createInitialTetrisState({ seed: 88 });
  state.board = emptyBoard();
  // Create a ledge at row 17 on the left half so the piece rests at y=15, then
  // can slide right and drop to the empty floor.
  for (let x = 0; x <= 5; x += 1) state.board[17][x] = 'J';
  withPiece(state, 'T', 2, 15, 0);
  state.lowestY = 15;
  state.grounded = true;

  let cur = state;
  for (let i = 0; i < 6; i += 1) {
    cur = dispatchTetrisCommand(cur, { type: 'MOVE', direction: i % 2 === 0 ? 'left' : 'right' }).state;
  }
  assert.equal(cur.lockResets, 6);
  assert.equal(cur.lowestY, 15);

  // Slide right off the ledge until airborne.
  while (cur.grounded) {
    cur = dispatchTetrisCommand(cur, { type: 'MOVE', direction: 'right' }).state;
  }
  assert.ok(cur.lockResets >= 6);

  // Dropping 1 row below lowestY=15 resets lockResets to 0.
  const dropped = dispatchTetrisCommand(cur, { type: 'TICK', deltaMs: getGravityMs(cur.level) }).state;
  assert.equal(dropped.current.y, 16);
  assert.equal(dropped.lowestY, 16);
  assert.equal(dropped.lockResets, 0);

  // Staying on the same floor still enforces the 15-reset cap.
  const softFloor = dispatchTetrisCommand(dropped, { type: 'SOFT_DROP' }).state;
  assert.equal(softFloor.lowestY, 17);
  assert.equal(softFloor.lockResets, 0);
});

test('newly spawned piece after lock gets SPAWN_GRACE_MS reaction cushion while accepting immediate input', () => {
  assert.equal(SPAWN_GRACE_MS, 120);
  assert.equal(MIN_GRAVITY_MS, 90);
  assert.equal(getGravityMs(99), MIN_GRAVITY_MS);

  const state = createInitialTetrisState({ seed: 91 });
  state.board = emptyBoard();
  state.level = 18;
  state.lines = 170;
  const locked = dispatchTetrisCommand(state, { type: 'HARD_DROP' }).state;
  assert.equal(locked.spawnGraceMs, SPAWN_GRACE_MS);

  const spawnY = locked.current.y;
  // Immediate rotation works during the grace window.
  const rotated = dispatchTetrisCommand(locked, { type: 'ROTATE_CW' }).state;
  assert.notEqual(rotated.current.rotation, locked.current.rotation);
  assert.equal(rotated.spawnGraceMs, SPAWN_GRACE_MS);

  // Advancing less than SPAWN_GRACE_MS does not drop the piece yet.
  const midGrace = dispatchTetrisCommand(rotated, { type: 'TICK', deltaMs: SPAWN_GRACE_MS - 10 }).state;
  assert.equal(midGrace.current.y, spawnY);
  assert.equal(midGrace.spawnGraceMs, 10);

  // Crossing grace + 1 gravity step drops exactly 1 row.
  const afterGrace = dispatchTetrisCommand(midGrace, {
    type: 'TICK',
    deltaMs: 10 + getGravityMs(midGrace.level),
  }).state;
  assert.equal(afterGrace.spawnGraceMs, 0);
  assert.equal(afterGrace.current.y, spawnY + 1);
});

test('blocked rotation emits tt_blocked feedback without resetting lock delay', () => {
  const env = createFakeDomEnv();
  try {
    const trapped = createInitialTetrisState({ seed: 92 });
    trapped.board = emptyBoard();
    withPiece(trapped, 'I', 3, 10, 0);
    for (let y = 9; y <= 14; y += 1) {
      for (let x = 1; x <= 8; x += 1) {
        if (y === 11) continue;
        trapped.board[y][x] = 'J';
      }
    }
    trapped.grounded = true;
    trapped.lockElapsedMs = 200;
    trapped.status = 'paused';

    const view = mountTetris(env, trapped);
    view.instance.__test.tap('pause');
    view.pointerDown('cw');
    assert.ok(view.sounds.includes('tt_blocked'));
    assert.equal(view.instance.__test.getState().lockElapsedMs, 200);
    assert.equal(view.instance.__test.getState().current.rotation, 0);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('scheduled gravity lands on every row deadline, including levels faster than the old 50ms tick', () => {
  const env = createFakeDomEnv();
  try {
    for (const level of [1, 10, 13, 14, 15, 16, 25]) {
      const saved = createInitialTetrisState({ seed: 123 });
      Object.assign(saved, { status: 'paused', level, lines: (level - 1) * 10,
        current: { type: 'T', rotation: 0, x: 3, y: 6 } });
      const view = mountTetris(env, saved);
      view.instance.__test.tap('pause');
      const gravity = getGravityMs(level);
      let elapsed = 0;
      let y = 6;
      while (elapsed < 12 * gravity) {
        assert.equal(view.scheduler.pendingCount(), 1);
        const { delay } = view.scheduler.runNext();
        assert.ok(delay > 0 && delay <= TICK_MS);
        elapsed += delay;
        const current = view.instance.__test.getState().current;
        if (current.y !== y) {
          assert.equal(current.y, y + 1);
          assert.equal(elapsed % gravity, 0, 'no jitter between rows');
        }
        assert.equal(current.y, 6 + Math.floor(elapsed / gravity));
        y = current.y;
      }
      view.instance.unmount();
      assert.equal(view.scheduler.pendingCount(), 0);
    }
  } finally {
    env.restore();
  }
});

test('v0.13.18.92 audit fixes: ledge stepping consumes lockResets and out-of-bounds piece saves are rejected', () => {
  // 1. Repeatedly stepping off and back onto a ledge at the same Y must exhaust lockResets and lock
  let s = createInitialTetrisState({ seed: 42 });
  // Single block on row 21 col 4: O-piece at x=3, y=19 occupies cols 4..5 (grounded on col 4),
  // stepping right to x=4 occupies cols 5..6 (airborne), stepping back left to x=3 re-grounds it.
  s.board[21][4] = 'I';
  s.current = { type: 'O', rot: 0, x: 3, y: 19 };
  s.grounded = true;
  s.lockElapsedMs = 0;
  s.lockResets = 0;
  s.lowestY = 19;
  let locked = false;
  for (let i = 0; i < 30 && s.status === 'playing'; i += 1) {
    const t = dispatchTetrisCommand(s, { type: 'TICK', deltaMs: 450 });
    s = t.state;
    if (t.events.some((ev) => ev.type === 'LOCK')) {
      locked = true;
      break;
    }
    s = dispatchTetrisCommand(s, { type: 'MOVE_RIGHT' }).state;
    s = dispatchTetrisCommand(s, { type: 'MOVE_LEFT' }).state;
  }
  assert.equal(locked, true, 'ledge dance must exhaust lockResets and lock the piece');

  // 2. Active piece below the board bottom must fail save validation
  const oob = createInitialTetrisState({ seed: 7 });
  oob.current = { ...oob.current, y: 25 };
  assert.equal(isValidTetrisState(oob), false, 'piece below bottom row must be rejected');
});
