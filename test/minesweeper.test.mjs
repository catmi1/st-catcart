import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  DIFFICULTIES,
  DIFFICULTY_IDS,
  CELL_HIDDEN,
  CELL_REVEALED,
  CELL_FLAGGED,
  MAX_ELAPSED_MS,
  createInitialMinesweeperState,
  dispatchMinesweeperCommand,
  isValidMinesweeperState,
  normalizeBestTimes,
} from '../games/minesweeper/engine.js';
import {
  solveBoardFromFirstClick,
  generateNoGuessBoard,
  computeMinesweeperAdjacency,
} from '../games/minesweeper/solver.js';
import {
  minesweeperGame,
  LONG_PRESS_MS,
  LONG_PRESS_MOVE_TOLERANCE_PX,
} from '../games/minesweeper/index.js';
import {
  renderMarkup,
  renderBoard,
  formatElapsed,
  formatBest,
  cellContent,
} from '../games/minesweeper/ui.js';
import { loadGameCatalog } from '../shell/registry.js';
import { SOUND_PRESETS } from '../shell/sound.js';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function mutate(base, patch) {
  return { ...clone(base), ...patch };
}

/* ------------------------------------------------------------------ *
 * Engine helpers
 * ------------------------------------------------------------------ */

const BEGINNER_MINES = [1, 2, 6, 7, 17, 21, 24, 34, 59, 70];
const CHORD_MINES = [1, 10, 62, 63, 64, 65, 66, 67, 68, 69];

function customState({
  difficulty = 'beginner',
  mines = BEGINNER_MINES,
  revealed = [],
  flagged = [],
  mode = 'dig',
  seed = 20260408,
  elapsedMs = 0,
  bestTimes,
} = {}) {
  const state = createInitialMinesweeperState({ difficulty, seed, mode, bestTimes });
  const n = state.rows * state.cols;
  const mineMask = new Array(n).fill(0);
  for (const index of mines) mineMask[index] = 1;
  const cellState = new Array(n).fill(CELL_HIDDEN);
  for (const index of revealed) cellState[index] = CELL_REVEALED;
  for (const index of flagged) cellState[index] = CELL_FLAGGED;
  state.mineMask = mineMask;
  state.adj = computeMinesweeperAdjacency(mineMask, state.rows, state.cols);
  state.cellState = cellState;
  state.status = 'playing';
  state.revealedCount = revealed.length;
  state.flagCount = flagged.length;
  state.elapsedMs = elapsedMs;
  state.explodedIndex = null;
  return state;
}

function chordState(mode, misflag = false, elapsedMs = 0) {
  const revealed = [0];
  const flagged = misflag ? [1, 9] : [1, 10];
  return customState({ mines: CHORD_MINES, revealed, flagged, mode, elapsedMs });
}

function wonState() {
  const mines = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const revealed = [];
  for (let i = 10; i < 80; i += 1) revealed.push(i);
  return customState({ mines, revealed, elapsedMs: 5000, bestTimes: { beginner: 9 } });
}

/* ------------------------------------------------------------------ *
 * Solver & no-guess generator
 * ------------------------------------------------------------------ */

test('no-guess generator produces 160/160 solvable boards across the five regular difficulties', () => {
  const counts = {
    beginner: 0,
    intermediate: 0,
    expert: 0,
    master: 0,
    hell: 0,
  };
  const startedAt = Date.now();

  // 噩梦 has its own 20-seed timing test below, so the shared sweep keeps the
  // five regular difficulties and stays fast.
  for (const id of DIFFICULTY_IDS.filter((value) => value !== 'nightmare')) {
    const preset = DIFFICULTIES[id];
    // The huge 大师/地狱 boards are slower to generate, so run 20 of each
    // alongside 40 of the original three while keeping the suite fast.
    const perDifficulty = id === 'master' || id === 'hell' ? 20 : 40;
    const firstIndex = Math.floor((preset.rows * preset.cols) / 2);
    for (let n = 0; n < perDifficulty; n += 1) {
      const generated = generateNoGuessBoard(
        preset.rows,
        preset.cols,
        preset.mines,
        firstIndex,
        0x9e3779b9 + n * 7919 + id.length * 101,
      );
      assert.equal(generated.mineMask.length, preset.rows * preset.cols);
      assert.equal(generated.adj.length, preset.rows * preset.cols);
      assert.equal(
        generated.mineMask.reduce((sum, value) => sum + value, 0),
        preset.mines,
        `${id} board ${n} mine count`,
      );
      assert.equal(generated.mineMask[firstIndex], 0, `${id} first click safe`);
      const firstRow = Math.floor(firstIndex / preset.cols);
      const firstCol = firstIndex % preset.cols;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          const row = firstRow + dr;
          const col = firstCol + dc;
          if (row < 0 || row >= preset.rows || col < 0 || col >= preset.cols) continue;
          assert.equal(
            generated.mineMask[row * preset.cols + col],
            0,
            `${id} board ${n} safe zone`,
          );
        }
      }
      const result = solveBoardFromFirstClick(
        generated.mineMask,
        generated.adj,
        preset.rows,
        preset.cols,
        firstIndex,
      );
      assert.equal(result.solvable, true, `${id} board ${n} must be no-guess`);
      assert.equal(result.revealedCount, preset.rows * preset.cols - preset.mines);
      counts[id] += 1;
    }
  }

  assert.deepEqual(counts, {
    beginner: 40,
    intermediate: 40,
    expert: 40,
    master: 20,
    hell: 20,
  });
  const elapsed = Date.now() - startedAt;
  assert.ok(elapsed < 30000, `160 boards should finish quickly, took ${elapsed}ms`);
});

test('nightmare 22×40 · 212 is 100% no-guess across 20 seeds within a sane budget', () => {
  const preset = DIFFICULTIES.nightmare;
  const seeds = [
    1, 2, 3, 7, 11, 42, 99, 123, 321, 555,
    777, 1001, 2024, 4096, 12345, 54321, 99999, 123456, 777777, 20260101,
  ];
  const firstIndex = Math.floor((preset.rows * preset.cols) / 2);
  const startedAt = Date.now();
  let generatedMs = 0;
  for (const seed of seeds) {
    const started = Date.now();
    const generated = generateNoGuessBoard(
      preset.rows,
      preset.cols,
      preset.mines,
      firstIndex,
      seed,
    );
    generatedMs += Date.now() - started;
    assert.equal(
      generated.mineMask.reduce((sum, value) => sum + value, 0),
      preset.mines,
      `nightmare seed ${seed} mine count`,
    );
    assert.equal(generated.mineMask[firstIndex], 0, `nightmare seed ${seed} first click safe`);
    const result = solveBoardFromFirstClick(
      generated.mineMask,
      generated.adj,
      preset.rows,
      preset.cols,
      firstIndex,
    );
    assert.equal(result.solvable, true, `nightmare seed ${seed} must be no-guess`);
    assert.equal(result.revealedCount, preset.rows * preset.cols - preset.mines);
  }
  assert.equal(
    Math.round((preset.mines / (preset.rows * preset.cols)) * 1000) / 10,
    24.1,
    'nightmare density climbs past hell',
  );
  const elapsed = Date.now() - startedAt;
  assert.ok(elapsed < 20000, `20 nightmare boards should stay under 20s, took ${elapsed}ms`);
  assert.ok(generatedMs < 15000, `nightmare generation took ${generatedMs}ms`);
});

test('generator is deterministic per rngState and returns the advanced state', () => {
  const a = generateNoGuessBoard(9, 9, 10, 40, 123456);
  const b = generateNoGuessBoard(9, 9, 10, 40, 123456);
  assert.deepEqual(a.mineMask, b.mineMask);
  assert.deepEqual(a.adj, b.adj);
  assert.equal(a.rngState, b.rngState);
  assert.ok(Number.isInteger(a.rngState) && a.rngState >= 0 && a.rngState <= 0xffffffff);

  const c = generateNoGuessBoard(9, 9, 10, 40, 123457);
  assert.notDeepEqual(a.mineMask, c.mineMask);
});

test('high-difficulty no-guess generator keeps mines evenly distributed without dense bricks', () => {
  const cases = [
    { id: 'hell', firstIndex: 18 * 20 + 10 },
    { id: 'hell', firstIndex: 0 },
    { id: 'nightmare', firstIndex: Math.floor((40 * 22) / 2) },
  ];
  const sampleCount = 12;

  for (const { id, firstIndex } of cases) {
    const preset = DIFFICULTIES[id];
    const { rows, cols, mines } = preset;
    let totalGe7 = 0;
    let boardsWithFull3x3 = 0;
    let topHalfTotal = 0;

    for (let i = 1; i <= sampleCount; i += 1) {
      const { mineMask, adj } = generateNoGuessBoard(rows, cols, mines, firstIndex, i * 7919);
      const solved = solveBoardFromFirstClick(mineMask, adj, rows, cols, firstIndex);
      assert.equal(solved.solvable, true, `${id} sample ${i} must stay no-guess`);

      let boardGe7 = 0;
      let hasFull3x3 = false;
      for (let r = 0; r <= rows - 3; r += 1) {
        for (let c = 0; c <= cols - 3; c += 1) {
          let count = 0;
          for (let dr = 0; dr < 3; dr += 1) {
            for (let dc = 0; dc < 3; dc += 1) {
              count += mineMask[(r + dr) * cols + (c + dc)];
            }
          }
          if (count >= 7) boardGe7 += 1;
          if (count === 9) hasFull3x3 = true;
        }
      }
      totalGe7 += boardGe7;
      if (hasFull3x3) boardsWithFull3x3 += 1;
      for (let r = 0; r < rows / 2; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          topHalfTotal += mineMask[r * cols + c];
        }
      }
    }

    const avgGe7 = totalGe7 / sampleCount;
    const topShare = topHalfTotal / (mines * sampleCount);
    assert.equal(
      boardsWithFull3x3,
      0,
      `${id} (first=${firstIndex}) should not produce solid 3x3 mine bricks`,
    );
    assert.ok(
      avgGe7 < 2.0,
      `${id} (first=${firstIndex}) 3x3>=7 cluster average should stay natural, got ${avgGe7.toFixed(2)}`,
    );
    assert.ok(
      topShare > 0.42 && topShare < 0.58,
      `${id} (first=${firstIndex}) top/bottom mine share should stay balanced, got ${(topShare * 100).toFixed(1)}%`,
    );
  }
});

test('solver rejects a classic frontier 50/50 ambiguity instead of guessing', () => {
  const rows = 9;
  const cols = 9;
  const mines = [1, 2, 6, 7, 17, 21, 24, 34, 59, 70];
  const mask = new Array(rows * cols).fill(0);
  for (const index of mines) mask[index] = 1;
  const adj = computeMinesweeperAdjacency(mask, rows, cols);
  const result = solveBoardFromFirstClick(mask, adj, rows, cols, 40);
  assert.equal(result.solvable, false);
  assert.ok(result.stuckFrontier.length > 0);
  assert.ok(result.revealedCount < rows * cols - mines.length);
});

/* ------------------------------------------------------------------ *
 * Engine: presets, creation, first click, flags, chording, win/loss
 * ------------------------------------------------------------------ */

test('six difficulty presets expose the frozen labels and dimensions', () => {
  assert.deepEqual(DIFFICULTIES.beginner, {
    id: 'beginner',
    name: '初级',
    label: '9×9 · 10雷',
    rows: 9,
    cols: 9,
    mines: 10,
  });
  assert.deepEqual(DIFFICULTIES.intermediate, {
    id: 'intermediate',
    name: '中级',
    label: '16×16 · 40雷',
    rows: 16,
    cols: 16,
    mines: 40,
  });
  assert.deepEqual(DIFFICULTIES.expert, {
    id: 'expert',
    name: '高级',
    label: '16×30 · 99雷',
    rows: 30,
    cols: 16,
    mines: 99,
  });
  assert.deepEqual(DIFFICULTIES.master, {
    id: 'master',
    name: '大师',
    label: '18×32 · 128雷',
    rows: 32,
    cols: 18,
    mines: 128,
  });
  assert.deepEqual(DIFFICULTIES.hell, {
    id: 'hell',
    name: '地狱',
    label: '20×36 · 168雷',
    rows: 36,
    cols: 20,
    mines: 168,
  });
  assert.deepEqual(DIFFICULTIES.nightmare, {
    id: 'nightmare',
    name: '噩梦',
    label: '22×40 · 212雷',
    rows: 40,
    cols: 22,
    mines: 212,
  });
  assert.deepEqual(DIFFICULTY_IDS, [
    'beginner',
    'intermediate',
    'expert',
    'master',
    'hell',
    'nightmare',
  ]);
  assert.equal(DIFFICULTIES.portrait, undefined, 'the retired 竖屏 preset is gone');
});

test('initial state is JSON-pure, ready, empty-mined and strict-valid', () => {
  const state = createInitialMinesweeperState({ difficulty: 'intermediate', seed: 42, mode: 'flag' });
  assert.equal(state.v, 1);
  assert.equal(state.difficulty, 'intermediate');
  assert.equal(state.rows, 16);
  assert.equal(state.cols, 16);
  assert.equal(state.mines, 40);
  assert.equal(state.status, 'ready');
  assert.equal(state.mode, 'flag');
  assert.equal(state.mineMask.length, 256);
  assert.equal(state.mineMask.reduce((sum, value) => sum + value, 0), 0);
  assert.equal(state.adj.every((value) => value === 0), true);
  assert.equal(state.cellState.every((value) => value === CELL_HIDDEN), true);
  assert.equal(state.revealedCount, 0);
  assert.equal(state.flagCount, 0);
  assert.equal(state.explodedIndex, null);
  assert.equal(state.elapsedMs, 0);
  assert.equal(state.rngState, 42);
  assert.deepEqual(state.bestTimes, {
    beginner: null,
    intermediate: null,
    expert: null,
    master: null,
    hell: null,
    nightmare: null,
  });
  assert.deepEqual(state, JSON.parse(JSON.stringify(state)));
  assert.equal(isValidMinesweeperState(state), true);
});

test('normalizeBestTimes fills new keys, ignores retired keys and keeps records intact', () => {
  const normalized = normalizeBestTimes({ beginner: 12, portrait: 34 });
  assert.deepEqual(normalized, {
    beginner: 12,
    intermediate: null,
    expert: null,
    master: null,
    hell: null,
    nightmare: null,
  });
  assert.equal('portrait' in normalized, false, 'the retired 竖屏 key is dropped');
  assert.deepEqual(normalizeBestTimes(null), {
    beginner: null,
    intermediate: null,
    expert: null,
    master: null,
    hell: null,
    nightmare: null,
  });
  assert.deepEqual(
    normalizeBestTimes({ beginner: 12, master: 'fast', hell: 4.5, nightmare: 9 }),
    {
      beginner: 12,
      intermediate: null,
      expert: null,
      master: null,
      hell: null,
      nightmare: 9,
    },
  );
});

test('legacy saves with a retired portrait best time stay valid and reject only bad numbers', () => {
  const legacy = createInitialMinesweeperState({ difficulty: 'intermediate', seed: 31 });
  legacy.bestTimes = {
    beginner: 42,
    portrait: 77,
    intermediate: null,
    expert: 123,
  };
  assert.equal(isValidMinesweeperState(legacy), true);
  assert.equal(legacy.bestTimes.master, undefined);
  assert.equal(legacy.bestTimes.hell, undefined);
  assert.equal(legacy.bestTimes.nightmare, undefined);

  const missing = mutate(legacy, { bestTimes: { ...legacy.bestTimes, master: undefined } });
  assert.equal(isValidMinesweeperState(missing), true);
  for (const bad of ['slow', 1.5, -1, MAX_ELAPSED_MS + 1, NaN]) {
    assert.equal(
      isValidMinesweeperState(
        mutate(legacy, { bestTimes: { ...legacy.bestTimes, master: bad } }),
      ),
      false,
      `master best time must reject ${String(bad)}`,
    );
  }
});

test('first click is safe across every difficulty and generates a no-guess board', () => {
  for (const id of DIFFICULTY_IDS) {
    const preset = DIFFICULTIES[id];
    const initial = createInitialMinesweeperState({ difficulty: id, seed: 991 });
    const index = Math.floor((preset.rows * preset.cols) / 2);
    const result = dispatchMinesweeperCommand(initial, { type: 'TAP_CELL', index });
    const next = result.state;
    assert.equal(next.status, 'playing');
    assert.equal(next.mineMask[index], 0);
    const firstRow = Math.floor(index / preset.cols);
    const firstCol = index % preset.cols;
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        const row = firstRow + dr;
        const col = firstCol + dc;
        if (row < 0 || row >= preset.rows || col < 0 || col >= preset.cols) continue;
        assert.equal(next.mineMask[row * preset.cols + col], 0);
      }
    }
    assert.equal(
      next.mineMask.reduce((sum, value) => sum + value, 0),
      preset.mines,
    );
    assert.equal(
      solveBoardFromFirstClick(next.mineMask, next.adj, preset.rows, preset.cols, index).solvable,
      true,
    );
    assert.ok(result.events.some((event) => event.type === 'FIRST_CLICK'));
    assert.ok(result.events.some((event) => event.type === 'REVEALED'));
    assert.equal(isValidMinesweeperState(next), true);
    assert.deepEqual(next, JSON.parse(JSON.stringify(next)));
  }
});

test('flood fill opens zeros and never touches flagged cells', () => {
  const mines = [62, 63, 64, 65, 66, 67, 68, 69, 70, 71];
  const state = customState({ mines, flagged: [9] });
  assert.equal(isValidMinesweeperState(state), true);
  const result = dispatchMinesweeperCommand(state, { type: 'TAP_CELL', index: 0 });
  const next = result.state;
  assert.equal(next.cellState[9], CELL_FLAGGED, 'flag must survive flood fill');
  assert.ok(next.revealedCount > 10);
  assert.equal(next.flagCount, 1);
  assert.equal(isValidMinesweeperState(next), true);
});

test('flag mode toggles flags, dig mode protects flags, and TOGGLE_FLAG works while ready', () => {
  let state = createInitialMinesweeperState({ difficulty: 'beginner', seed: 5 });
  state = dispatchMinesweeperCommand(state, { type: 'SET_MODE', mode: 'flag' }).state;
  let result = dispatchMinesweeperCommand(state, { type: 'TAP_CELL', index: 0 });
  assert.equal(result.state.cellState[0], CELL_FLAGGED);
  assert.equal(result.state.status, 'ready');
  assert.equal(result.state.mineMask.reduce((sum, value) => sum + value, 0), 0);
  assert.deepEqual(result.events, [{ type: 'FLAG_TOGGLED', index: 0, flagged: true }]);

  result = dispatchMinesweeperCommand(result.state, { type: 'TAP_CELL', index: 0 });
  assert.equal(result.state.cellState[0], CELL_HIDDEN);
  assert.equal(result.state.flagCount, 0);

  state = dispatchMinesweeperCommand(result.state, { type: 'SET_MODE', mode: 'dig' }).state;
  state = dispatchMinesweeperCommand(state, { type: 'TOGGLE_FLAG', index: 2 }).state;
  assert.equal(state.cellState[2], CELL_FLAGGED);
  result = dispatchMinesweeperCommand(state, { type: 'TAP_CELL', index: 2 });
  assert.deepEqual(result.events, [{ type: 'FLAGGED_PROTECTED', index: 2 }]);
  assert.equal(result.state, state, 'protected flag should be a safe no-op reference');

  result = dispatchMinesweeperCommand(result.state, { type: 'TAP_CELL', index: 40 });
  assert.equal(result.state.status, 'playing');
  assert.notEqual(result.state.cellState[40], CELL_FLAGGED);
  assert.equal(isValidMinesweeperState(result.state), true);
});

test('REVEAL_CELL bypasses flag mode for hidden cells but never digs through a flag', () => {
  const hidden = customState({ mines: BEGINNER_MINES, mode: 'flag' });
  const revealed = dispatchMinesweeperCommand(hidden, { type: 'REVEAL_CELL', index: 40 });
  assert.equal(revealed.state.mode, 'flag', 'the shortcut must not switch modes');
  assert.equal(revealed.state.status, 'playing');
  assert.equal(revealed.state.cellState[40], CELL_REVEALED);
  assert.ok(revealed.events.some((event) => event.type === 'REVEALED' && event.index === 40));
  assert.equal(isValidMinesweeperState(revealed.state), true);

  const guarded = customState({ mines: BEGINNER_MINES, mode: 'flag', flagged: [40] });
  const protectedResult = dispatchMinesweeperCommand(guarded, {
    type: 'REVEAL_CELL',
    index: 40,
  });
  assert.deepEqual(protectedResult.events, [{ type: 'FLAGGED_PROTECTED', index: 40 }]);
  assert.equal(protectedResult.state, guarded, 'a flag must stay a safe no-op reference');
  assert.equal(protectedResult.state.cellState[40], CELL_FLAGGED);
  assert.equal(protectedResult.state.status, 'playing');
});

test('chording works in dig mode without guessing and opens hidden neighbours', () => {
  const state = chordState('dig');
  assert.equal(isValidMinesweeperState(state), true);
  const result = dispatchMinesweeperCommand(state, { type: 'TAP_CELL', index: 0 });
  assert.equal(result.state.status, 'playing');
  const chorded = result.events.find((event) => event.type === 'CHORDED');
  assert.ok(chorded);
  assert.equal(chorded.hitMine, false);
  assert.deepEqual(chorded.openedIndices, [9]);
  assert.equal(result.state.cellState[9], CELL_REVEALED);
  assert.equal(result.state.mode, 'dig');
  assert.equal(isValidMinesweeperState(result.state), true);
});

test('chording also works in flag mode and still only chords revealed numbers', () => {
  const state = chordState('flag');
  const result = dispatchMinesweeperCommand(state, { type: 'TAP_CELL', index: 0 });
  assert.equal(result.state.mode, 'flag');
  const chorded = result.events.find((event) => event.type === 'CHORDED');
  assert.ok(chorded);
  assert.equal(chorded.hitMine, false);
  assert.deepEqual(chorded.openedIndices, [9]);
  assert.equal(result.state.cellState[9], CELL_REVEALED);
  assert.equal(isValidMinesweeperState(result.state), true);

  const mismatch = dispatchMinesweeperCommand(
    customState({ mines: CHORD_MINES, revealed: [0] }),
    { type: 'TAP_CELL', index: 0 },
  );
  assert.deepEqual(mismatch.events, [{ type: 'CHORD_NOOP', index: 0 }]);
});

test('a mis-flagged chord explodes, reveals every mine, and preserves wrong flags for inspection', () => {
  const state = chordState('flag', true);
  const result = dispatchMinesweeperCommand(state, { type: 'TAP_CELL', index: 0 });
  assert.equal(result.state.status, 'lost');
  assert.equal(result.state.explodedIndex, 10);
  assert.ok(result.events.some((event) => event.type === 'CHORDED' && event.hitMine === true));
  assert.ok(result.events.some((event) => event.type === 'EXPLODED'));
  for (let i = 0; i < result.state.cellState.length; i += 1) {
    if (result.state.mineMask[i] === 1) {
      assert.equal(result.state.cellState[i], CELL_REVEALED, `mine ${i} should be revealed`);
    }
  }
  assert.equal(result.state.cellState[9], CELL_FLAGGED, 'wrong safe flag remains visible');
  assert.equal(isValidMinesweeperState(result.state), true);
  assert.equal(
    dispatchMinesweeperCommand(result.state, { type: 'TAP_CELL', index: 0 }).events[0].type,
    'GAME_ENDED',
  );
});

test('winning reveals the last safe cell, auto-flags every mine and updates bestTimes', () => {
  const state = wonState();
  assert.equal(isValidMinesweeperState(state), true);
  const result = dispatchMinesweeperCommand(state, { type: 'TAP_CELL', index: 80 });
  assert.equal(result.state.status, 'won');
  assert.ok(result.events.some((event) => event.type === 'WON'));
  assert.equal(result.state.revealedCount, 81 - 10);
  assert.equal(result.state.flagCount, 10);
  assert.equal(result.state.bestTimes.beginner, 5);
  for (let i = 0; i < 10; i += 1) assert.equal(result.state.cellState[i], CELL_FLAGGED);
  assert.equal(isValidMinesweeperState(result.state), true);
  assert.deepEqual(
    dispatchMinesweeperCommand(result.state, { type: 'TAP_CELL', index: 80 }).events,
    [{ type: 'GAME_ENDED' }],
  );

  const slower = createInitialMinesweeperState({
    difficulty: 'beginner',
    bestTimes: {
      beginner: 3,
      nightmare: null,
      intermediate: null,
      expert: null,
      master: null,
      hell: null,
    },
  });
  const withBest = wonState();
  withBest.bestTimes = { ...slower.bestTimes };
  const kept = dispatchMinesweeperCommand(withBest, { type: 'TAP_CELL', index: 80 });
  assert.equal(kept.state.bestTimes.beginner, 3, 'slower run must not overwrite best');
});

test('SET_DIFFICULTY and NEW_GAME reset the board while preserving bestTimes and mode', () => {
  const bestTimes = {
    beginner: 12,
    nightmare: null,
    intermediate: null,
    expert: null,
    master: null,
    hell: null,
  };
  const state = customState({ revealed: [0], flagged: [1], mode: 'flag', bestTimes, elapsedMs: 9000 });
  const switched = dispatchMinesweeperCommand(state, {
    type: 'SET_DIFFICULTY',
    difficulty: 'expert',
    seed: 777,
  });
  assert.equal(switched.state.difficulty, 'expert');
  assert.equal(switched.state.rows, 30);
  assert.equal(switched.state.cols, 16);
  assert.equal(switched.state.mines, 99);
  assert.equal(switched.state.status, 'ready');
  assert.equal(switched.state.mode, 'flag');
  assert.deepEqual(switched.state.bestTimes, bestTimes);
  assert.equal(switched.state.rngState, 777);
  assert.equal(switched.state.elapsedMs, 0);
  assert.equal(switched.state.revealedCount, 0);
  assert.equal(isValidMinesweeperState(switched.state), true);

  const reset = dispatchMinesweeperCommand(switched.state, { type: 'NEW_GAME', seed: 888 });
  assert.equal(reset.state.difficulty, 'expert');
  assert.equal(reset.state.mode, 'flag');
  assert.deepEqual(reset.state.bestTimes, bestTimes);
  assert.equal(reset.state.rngState, 888);
  assert.deepEqual(reset.events, [{ type: 'GAME_RESET' }]);
  assert.equal(isValidMinesweeperState(reset.state), true);
});

test('TICK_ELAPSED only advances a playing game and caps safely', () => {
  const state = customState({ elapsedMs: MAX_ELAPSED_MS - 400 });
  const tick = dispatchMinesweeperCommand(state, { type: 'TICK_ELAPSED', deltaMs: 1000 });
  assert.equal(tick.state.elapsedMs, MAX_ELAPSED_MS);
  assert.deepEqual(tick.events, [{ type: 'ELAPSED_TICK', elapsedMs: MAX_ELAPSED_MS }]);
  const capped = dispatchMinesweeperCommand(tick.state, { type: 'TICK_ELAPSED', deltaMs: 9999 });
  assert.equal(capped.state.elapsedMs, MAX_ELAPSED_MS);

  const ready = createInitialMinesweeperState();
  assert.equal(
    dispatchMinesweeperCommand(ready, { type: 'TICK_ELAPSED', deltaMs: 1000 }).state,
    ready,
  );
});

test('strict validator accepts legal saves and rejects malformed or inconsistent ones', () => {
  const playing = dispatchMinesweeperCommand(
    createInitialMinesweeperState({ difficulty: 'beginner', seed: 123 }),
    { type: 'TAP_CELL', index: 40 },
  ).state;
  assert.equal(isValidMinesweeperState(playing), true);

  const won = dispatchMinesweeperCommand(wonState(), { type: 'TAP_CELL', index: 80 }).state;
  const lost = dispatchMinesweeperCommand(chordState('dig', true), {
    type: 'TAP_CELL',
    index: 0,
  }).state;
  assert.equal(isValidMinesweeperState(won), true);
  assert.equal(isValidMinesweeperState(lost), true);

  const invalid = [
    null,
    [],
    'state',
    new Date(),
    mutate(playing, { v: 2 }),
    mutate(playing, { difficulty: 'nope' }),
    mutate(playing, { rows: 16 }),
    mutate(playing, { cols: 16 }),
    mutate(playing, { mines: 99 }),
    mutate(playing, { status: 'done' }),
    mutate(playing, { mode: 'paint' }),
    mutate(playing, { mineMask: playing.mineMask.slice(0, 80) }),
    mutate(playing, { mineMask: new Array(81).fill(0) }),
    mutate(playing, { mineMask: [2, ...playing.mineMask.slice(1)] }),
    mutate(playing, { adj: new Array(81).fill(0) }),
    mutate(playing, { adj: [9, ...playing.adj.slice(1)] }),
    mutate(playing, { cellState: playing.cellState.slice(0, 80) }),
    mutate(playing, { cellState: [3, ...playing.cellState.slice(1)] }),
    mutate(playing, { revealedCount: playing.revealedCount + 1 }),
    mutate(playing, { flagCount: 1 }),
    mutate(playing, { elapsedMs: -1 }),
    mutate(playing, { elapsedMs: MAX_ELAPSED_MS + 1 }),
    mutate(playing, { rngState: -1 }),
    mutate(playing, { rngState: 1.5 }),
    mutate(playing, { rngState: 0x100000000 }),
    mutate(playing, { bestTimes: [] }),
    mutate(playing, { bestTimes: { beginner: -1, nightmare: null, intermediate: null, expert: null } }),
    mutate(playing, { explodedIndex: 0 }),
    mutate(playing, { status: 'won' }),
    mutate(playing, { status: 'lost' }),
    mutate(won, { bestTimes: { ...won.bestTimes, beginner: undefined } }),
    mutate(createInitialMinesweeperState(), { mineMask: playing.mineMask }),
    mutate(createInitialMinesweeperState(), { adj: playing.adj }),
    mutate(createInitialMinesweeperState(), { elapsedMs: 1000 }),
  ];
  for (const state of invalid) {
    assert.equal(
      isValidMinesweeperState(state),
      false,
      `should reject ${JSON.stringify(state)?.slice(0, 90)}`,
    );
  }
});

test('dispatch rejects malformed commands and unknown command types loudly', () => {
  const state = createInitialMinesweeperState();
  assert.throws(() => dispatchMinesweeperCommand(null, { type: 'TAP_CELL', index: 0 }), /Invalid Minesweeper state/);
  assert.throws(() => dispatchMinesweeperCommand(state, null), /Invalid Minesweeper command/);
  assert.throws(() => dispatchMinesweeperCommand(state, { type: 'NOPE' }), /Unknown Minesweeper command/);
  assert.throws(() => dispatchMinesweeperCommand(state, { type: 'SET_MODE', mode: 'paint' }), /Unknown Minesweeper mode/);
  assert.throws(
    () => dispatchMinesweeperCommand(state, { type: 'SET_DIFFICULTY', difficulty: 'nope' }),
    /Unknown Minesweeper difficulty/,
  );
});

/* ------------------------------------------------------------------ *
 * UI markup
 * ------------------------------------------------------------------ */

test('UI markup renders difficulty pills, stats, segmented mode, reset and every cell', () => {
  const state = createInitialMinesweeperState({ difficulty: 'expert', seed: 1 });
  const html = renderMarkup(state, { resetArmed: true, difficultyArmed: 'nightmare' });
  assert.match(html, /初级/);
  assert.match(html, /中级/);
  assert.match(html, /高级/);
  assert.match(html, /大师/);
  assert.match(html, /地狱/);
  assert.match(html, /噩梦/);
  assert.doesNotMatch(html, /竖屏/);
  assert.match(html, /剩余/);
  assert.match(html, /用时/);
  assert.match(html, /最佳/);
  assert.match(html, /挖雷/);
  assert.match(html, /插旗/);
  assert.match(html, /<svg /);
  assert.equal((html.match(/<svg /g) || []).length >= 3, true, 'HUD icons remain');
  assert.match(html, /class="spa-ms-actions spa-dock"/);
  assert.match(html, /class="spa-ms-mode" role="group" aria-label="挖雷或插旗模式"/);
  assert.match(html, /spa-ms-reset[^"]*" data-act="reset" aria-label="重新开始"/);
  assert.match(html, /再点确认/);
  assert.match(html, /spa-ms-board is-cols-16/);
  assert.equal((html.match(/data-index=/g) || []).length, 480);

  const beginner = renderMarkup(createInitialMinesweeperState({ difficulty: 'beginner' }));
  assert.doesNotMatch(beginner, /is-portrait/);
  assert.match(beginner, /is-cols-9/);
  assert.doesNotMatch(beginner, /spa-ms-viewport is-scroll/);
  assert.match(beginner, /data-index="80"/);

  const intermediate = renderMarkup(createInitialMinesweeperState({ difficulty: 'intermediate' }));
  assert.match(intermediate, /spa-ms-viewport is-scroll/);
  assert.match(intermediate, /is-cols-16/);

  const master = renderMarkup(createInitialMinesweeperState({ difficulty: 'master' }));
  const hell = renderMarkup(createInitialMinesweeperState({ difficulty: 'hell' }));
  const nightmare = renderMarkup(createInitialMinesweeperState({ difficulty: 'nightmare' }));
  assert.match(master, /is-cols-18/);
  assert.match(hell, /is-cols-20/);
  assert.match(nightmare, /is-cols-22/);
  assert.match(nightmare, /spa-ms-viewport is-scroll/);
  assert.doesNotMatch(nightmare, /is-portrait/);
  assert.equal((nightmare.match(/data-index=/g) || []).length, 880);
  assert.match(nightmare, /data-index="879"/);
});

test('armed difficulty pill replaces its label cleanly instead of overflowing', () => {
  const state = createInitialMinesweeperState({ difficulty: 'expert', seed: 1 });
  const html = renderMarkup(state, { difficultyArmed: 'expert' });
  assert.match(html, /再点确认/);
  assert.doesNotMatch(html, /16×30 · 99雷 · 再点确认/);
  assert.doesNotMatch(html, /spa-ms-diff-label">[^<]*再点确认/);
  assert.match(html, /data-mode="dig"/);
  assert.match(html, /短按挖雷 · 长按插旗 · 右键插旗 · 点数字快开/);
  assert.doesNotMatch(html, /短按插旗 · 长按挖雷/);

  const flag = renderMarkup(createInitialMinesweeperState({ difficulty: 'beginner', mode: 'flag' }));
  assert.match(flag, /data-mode="flag"/);
  assert.match(flag, /短按插旗 · 长按挖雷 · 右键插旗 · 点数字快开/);
  assert.doesNotMatch(flag, /短按挖雷 · 长按插旗/);
});

test('result dialog keeps the board inspectable with mine, explosion and wrong-flag glyphs', () => {
  const lost = dispatchMinesweeperCommand(chordState('dig', true), {
    type: 'TAP_CELL',
    index: 0,
  }).state;
  const lostHtml = renderMarkup(lost);
  assert.doesNotMatch(lostHtml, /踩雷了/);
  assert.doesNotMatch(lostHtml, /spa-ms-banner/);
  assert.match(lostHtml, /is-wrong-flag/);
  assert.match(lostHtml, /is-exploded/);
  assert.match(lostHtml, /is-mine/);
  assert.match(cellContent(lost, 9), /<svg /);
  assert.match(cellContent(lost, 10), /<svg /);
  assert.equal(
    lostHtml.match(/data-role="remaining">(\d+)/)?.[1],
    '0',
    'remaining mines are cleared on loss instead of going negative',
  );

  const won = dispatchMinesweeperCommand(wonState(), { type: 'TAP_CELL', index: 80 }).state;
  const wonHtml = renderMarkup(won);
  assert.match(wonHtml, /无猜通关！/);
  assert.match(wonHtml, /<svg /);
  assert.match(wonHtml, /data-overlay="won"[^>]*role="dialog"/);
  assert.match(wonHtml, /用时 00:05 · 最佳 00:05/);
  assert.match(formatElapsed(125000), /02:05/);
  assert.equal(formatBest(null), '--');
  assert.equal(formatBest(65), '01:05');
});

/* ------------------------------------------------------------------ *
 * Registry, styles & sound wiring
 * ------------------------------------------------------------------ */

test('registry lists ready Minesweeper right after 2048 and preserves 麻将全集 + 规划中 items', async () => {
  const baseUrl = new URL('../', import.meta.url);
  const { GAME_CATALOG, getGameEntry } = await loadGameCatalog(baseUrl, '?v=mshot');
  assert.deepEqual(
    GAME_CATALOG.map((entry) => entry.id),
    ['mahjong', '2048', 'minesweeper', 'freecell', 'sudoku', 'spider', 'tetris', 'watersort', 'snake', 'texasholdem', 'blackjack', 'catnest', 'go', 'gomoku', 'monopoly', 'bubble', 'breakout', 'dice-probe'],
  );

  const mahjong = getGameEntry('mahjong');
  assert.equal(mahjong.name, '麻将全集');
  assert.equal(mahjong.status, 'ready');
  assert.equal(mahjong.phase, 'Phase 1');

  const entry = getGameEntry('minesweeper');
  assert.equal(entry.name, '扫雷');
  assert.equal(entry.icon, '💣');
  assert.equal(entry.subtitle, '无猜版 · 六难度 · 挖雷/插旗切换 · 长按反向快捷操作 · 点数字快开');
  assert.equal(entry.status, 'ready');
  assert.equal(entry.phase, 'Phase 3');
  assert.ok(entry.module);
  assert.equal(entry.module.id, 'minesweeper');
  assert.match(entry.module.engineModuleUrl, /games\/minesweeper\/engine\.js\?v=mshot$/);
  assert.equal(typeof entry.module.validateState, 'function');
  assert.equal(entry.module.validateState(createInitialMinesweeperState({ seed: 1 })), true);

  const freecell = getGameEntry('freecell');
  assert.equal(freecell.name, '空当接龙');
  assert.equal(freecell.icon, '🃏');
  assert.equal(freecell.status, 'ready');
  assert.equal(freecell.phase, 'Phase 4');
  assert.ok(freecell.module);

  for (const id of ['bubble', 'breakout']) {
    const planned = getGameEntry(id);
    assert.equal(planned.status, 'planned');
    assert.equal(planned.phase, '规划中');
    assert.equal(planned.module, null);
  }
  assert.equal(getGameEntry('dice-probe').status, 'ready');
});

test('minesweeper CSS lives in its own file and is wired for 360px portrait + hot reload', () => {
  const css = fs.readFileSync(
    new URL('../games/minesweeper/styles/minesweeper.css', import.meta.url),
    'utf8',
  );
  const shellCss = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const preview = fs.readFileSync(new URL('../preview.html', import.meta.url), 'utf8');
  const indexSrc = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const soundSrc = fs.readFileSync(new URL('../shell/sound.js', import.meta.url), 'utf8');

  assert.doesNotMatch(shellCss, /spa-ms/, 'minesweeper CSS must not leak into style.css');
  assert.match(css, /max-width:\s*380px/);
  assert.match(css, /grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /\.spa-ms-diff\s*\{[^}]*font-size:\s*10\.5px/);
  assert.match(shellCss, /\.spa-root \.spa-dock \.spa-key\s*\{[^}]*height:\s*32px/);
  assert.match(shellCss, /\.spa-root \.spa-dock \.spa-key\s*\{[^}]*font-weight:\s*500/);
  assert.match(
    css,
    /\.spa-ms-board\.is-cols-16,\s*\.spa-ms-board\.is-cols-18,\s*\.spa-ms-board\.is-cols-20,\s*\.spa-ms-board\.is-cols-22\s*\{[^}]*grid-template-columns:\s*repeat\(var\(--ms-cols\),\s*32px\)/,
  );
  assert.match(css, /@media\s*\(max-width:\s*330px\)[\s\S]*minmax\(30px,\s*1fr\)/);
  assert.doesNotMatch(css, /#2558d9/);
  assert.match(shellCss, /\.spa-key\.is-active[^{]*\{[^}]*background:\s*var\(--spa-accent\)/);
  assert.doesNotMatch(css, /spa-ms-diff-label/, 'difficulty keys are pure text now');
  assert.match(css, /touch-action:\s*pan-x pan-y/);
  assert.match(css, /\.spa-ms-board\.is-cols-9\s*\{[^}]*touch-action:\s*pan-y/);
  assert.match(css, /overflow:\s*auto/);
  assert.match(
    css,
    /\.spa-ms-viewport\.is-scroll\s*\{[^}]*max-height:\s*clamp\(260px,\s*56dvh,\s*480px\)/,
  );
  assert.match(css, /\.spa-ms-viewport\.is-scroll\s*\{[^}]*max-height:\s*56vh/);
  assert.doesNotMatch(css, /overscroll-behavior:\s*contain/);
  assert.doesNotMatch(css, /\.spa-ms-viewport[^{]*\{[^}]*overscroll-behavior/);
  assert.doesNotMatch(css, /\.spa-ms-board[^{]*\{[^}]*overscroll-behavior/);
  assert.match(css, /prefers-color-scheme: light/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /\.spa-root\[data-theme="light"\] \.spa-ms/);
  assert.match(css, /\.spa-ms-cell\s*\{[^}]*-webkit-touch-callout:\s*none/);
  assert.match(css, /\.spa-ms\[data-mode="flag"\] \.spa-ms-board\s*\{[^}]*border-color:\s*var\(--spa-warn-border\)/);
  assert.match(shellCss, /\.spa-root \.spa-dock \.spa-key\s*\{[^}]*overflow:\s*hidden/);
  assert.match(css, /\.spa-ms-actions\s*\{[^}]*display:\s*flex;[^}]*align-items:\s*stretch;[^}]*gap:\s*6px/);
  assert.match(css, /\.spa-root \.spa-dock \.spa-ms-reset\s*\{[^}]*flex:\s*0 0 74px;[^}]*min-height:\s*34px/);
  assert.match(css, /\.spa-ms-mode\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*1fr 1fr;[^}]*border:\s*1px solid var\(--spa-key-border\);[^}]*box-shadow:\s*0 1px 0 var\(--spa-key-border\)/);
  assert.match(css, /\.spa-ms-mode-btn\s*\{[^}]*min-height:\s*28px;[^}]*font-weight:\s*500/);
  assert.match(css, /\.spa-ms-mode-btn\.is-active\s*\{[^}]*background:\s*var\(--spa-surface-2\);[^}]*font-weight:\s*600/);
  assert.match(css, /\.spa-ms-mode-btn\[data-mode="flag"\]\.is-active\s*\{[^}]*background:\s*var\(--spa-warn-bg\);[^}]*color:\s*var\(--spa-warn\)/);
  assert.match(css, /\.spa-ms-difficulties\s*\{[^}]*grid-template-columns:\s*repeat\(6/);
  assert.match(css, /\.spa-ms-difficulties\s*\{[^}]*gap:\s*4px/);
  assert.match(css, /@media\s*\(max-width:\s*380px\)[\s\S]*\.spa-root \.spa-dock \.spa-ms-diff\s*\{[^}]*font-size:\s*10px/);
  assert.match(css, /\.spa-ms-stat\s*\{[^}]*border:\s*1px solid var\(--spa-key-border\);[^}]*box-shadow:\s*0 1px 0 var\(--spa-key-border\)/);
  assert.match(css, /\.spa-ms-stat-value\s*\{[^}]*font-weight:\s*700/);
  assert.match(css, /\.spa-ms-board\.is-cols-22 \.spa-ms-cell\s*\{[^}]*font-size:\s*15px/);
  assert.doesNotMatch(css, /is-portrait/, 'the retired portrait board branch is gone');
  assert.doesNotMatch(css, /spa-ms-banner/);
  assert.match(preview, /<link rel="stylesheet" href="\.\/games\/minesweeper\/styles\/minesweeper\.css" \/>/);
  assert.match(indexSrc, /ensureStylesheet\('\.\/games\/minesweeper\/styles\/minesweeper\.css', bust\)/);
  for (const preset of ['ms_reveal', 'ms_flag', 'ms_chord', 'ms_win', 'ms_boom']) {
    assert.match(soundSrc, new RegExp(`${preset}:`));
    assert.ok(Array.isArray(SOUND_PRESETS[preset]));
    assert.ok(SOUND_PRESETS[preset].length > 0);
    for (const step of SOUND_PRESETS[preset]) {
      assert.ok(Number.isFinite(step.freq) && step.freq > 0);
      assert.ok(Number.isFinite(step.duration) && step.duration > 0);
      assert.ok(Number.isFinite(step.gain) && step.gain > 0);
    }
  }
});

test('minesweeper dark palette and scrollbars isolate SillyTavern purple', () => {
  const css = fs.readFileSync(
    new URL('../games/minesweeper/styles/minesweeper.css', import.meta.url),
    'utf8',
  );

  assert.match(
    css,
    /\.spa-ms\s*\{[^}]*--ms-hidden-bg:\s*#34343b;[^}]*--ms-hidden-bg-2:\s*#26262c;[^}]*--ms-hidden-border:\s*#4b4b56;[^}]*--ms-bevel-hi:\s*#4a4a54;[^}]*--ms-bevel-lo:\s*#18181d;[^}]*--ms-revealed-bg:\s*#1d1d22;[^}]*--ms-revealed-border:\s*#2e2e36;[^}]*--ms-flag-bg:\s*#36212a;[^}]*--ms-board-bg:\s*#141418;[^}]*--ms-grid-line:\s*#2a2a32;/,
  );
  assert.doesNotMatch(css, /#4a453e|#6f675b|#615a4f|#242329/);
  assert.match(css, /--ms-scroll-thumb:\s*#4b4b56;[\s\S]*--ms-scroll-track:\s*#16161b;/);

  assert.match(
    css,
    /\.spa-ms-viewport,\s*\.spa-ms-viewport\.is-scroll\s*\{[^}]*scrollbar-width:\s*thin;[^}]*scrollbar-color:\s*var\(--ms-scroll-thumb\)\s+var\(--ms-scroll-track\)/,
  );
  assert.match(
    css,
    /\.spa-ms-viewport::-webkit-scrollbar,\s*\.spa-ms-viewport\.is-scroll::-webkit-scrollbar\s*\{[^}]*width:\s*6px;[^}]*height:\s*6px/,
  );
  assert.match(
    css,
    /\.spa-ms-viewport::-webkit-scrollbar-track,\s*\.spa-ms-viewport\.is-scroll::-webkit-scrollbar-track\s*\{[^}]*background:\s*var\(--ms-scroll-track\)/,
  );
  assert.match(
    css,
    /\.spa-ms-viewport::-webkit-scrollbar-thumb,\s*\.spa-ms-viewport\.is-scroll::-webkit-scrollbar-thumb\s*\{[^}]*background:\s*var\(--ms-scroll-thumb\);[^}]*border-radius:\s*999px/,
  );
  assert.match(
    css,
    /\.spa-ms-viewport::-webkit-scrollbar-corner,\s*\.spa-ms-viewport\.is-scroll::-webkit-scrollbar-corner\s*\{[^}]*background:\s*var\(--ms-scroll-track\)/,
  );

  assert.equal((css.match(/--ms-scroll-thumb:\s*#9a9688/g) || []).length, 2);
  assert.equal((css.match(/--ms-scroll-track:\s*#d5d1c5/g) || []).length, 2);
  assert.match(
    css,
    /\.spa-root\[data-theme-pref="tavern"\]\[data-theme\] \.spa-ms\s*\{[^}]*--ms-scroll-thumb:\s*var\(--spa-border\);[^}]*--ms-scroll-track:\s*var\(--spa-bg\)/,
  );
});

test('minesweeperGame metadata exposes a cache-busted engine URL and validator', () => {
  assert.equal(minesweeperGame.id, 'minesweeper');
  assert.equal(minesweeperGame.name, '扫雷');
  assert.equal(minesweeperGame.icon, '💣');
  assert.equal(
    minesweeperGame.subtitle,
    '无猜版 · 六难度 · 挖雷/插旗切换 · 长按反向快捷操作 · 点数字快开',
  );
  assert.equal(typeof minesweeperGame.mount, 'function');
  assert.equal(minesweeperGame.validateState, isValidMinesweeperState);
  assert.match(minesweeperGame.engineModuleUrl, /games\/minesweeper\/engine\.js$/);
});

/* ------------------------------------------------------------------ *
 * Headless controller DOM
 * ------------------------------------------------------------------ */

function createFakeDomEnv({ drawerOpen = false } = {}) {
  const originalDocument = globalThis.document;
  const docListeners = new Map();

  function makeEl(tag) {
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      className: '',
      style: {},
      dataset: {},
      disabled: false,
      hidden: false,
      parentNode: null,
      children,
      _html: '',
      _subEls: new Map(),
      classList: {
        add() {},
        remove() {},
        contains() {
          return false;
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
      querySelector(selector) {
        if (!el._subEls.has(selector)) el._subEls.set(selector, makeEl('div'));
        return el._subEls.get(selector);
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
    };
    return el;
  }

  const doc = {
    createElement: (tag) => makeEl(tag),
    querySelector(selector) {
      if (selector === '.spa-drawer:not([hidden])') return drawerOpen ? makeEl('div') : null;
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

  globalThis.document = doc;
  return {
    container: makeEl('div'),
    document: doc,
    restore() {
      globalThis.document = originalDocument;
    },
  };
}

function cellTarget(index) {
  const cell = {
    dataset: { index: String(index) },
    disabled: false,
    closest(selector) {
      if (selector === '.spa-ms-cell[data-index]' || selector === '[data-index]') return cell;
      return null;
    },
  };
  return cell;
}

function actionTarget(act, extra = {}) {
  const target = {
    dataset: { act, ...extra },
    disabled: false,
    closest(selector) {
      return selector === '[data-act]' ? target : null;
    },
  };
  return target;
}

function mountMinesweeper(env, initialSave = null) {
  let stored = initialSave === null ? null : clone(initialSave);
  const writes = [];
  const toasts = [];
  const sounds = [];
  const backups = [];
  const titles = [];
  const scheduled = new Map();
  let nextScheduleId = 1;

  const scheduler = {
    schedule(fn, delay, tag) {
      const id = nextScheduleId++;
      scheduled.set(id, { fn, delay, tag });
      return id;
    },
    cancel(id) {
      scheduled.delete(id);
    },
    getRemainingMs() {
      return 1000;
    },
    pendingCount() {
      return scheduled.size;
    },
  };

  const storage = {
    getGameData: (id) => {
      assert.equal(id, 'minesweeper');
      return stored === null ? null : clone(stored);
    },
    setGameData: (id, data, options = {}) => {
      assert.equal(id, 'minesweeper');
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
    scheduler,
    sound: { play: (kind) => sounds.push(kind) },
    toast: (msg, kind = 'info') => toasts.push({ msg, kind }),
    setHeaderTitle: (title) => titles.push(title),
    getPrefs: () => ({}),
  };

  const instance = minesweeperGame.mount(ctx);
  const root = env.container.children[0];
  assert.ok(root, 'controller must append its root');

  function click(action, extra = {}) {
    root.dispatch('click', { target: actionTarget(action, extra) });
  }

  function tap(index) {
    root.dispatch('click', { target: cellTarget(index) });
  }

  function pressStart(index, x = 10, y = 10) {
    root.dispatch('pointerdown', {
      target: cellTarget(index),
      clientX: x,
      clientY: y,
      pointerType: 'touch',
      preventDefault() {},
    });
  }

  function pressMove(x, y) {
    root.dispatch('pointermove', { clientX: x, clientY: y, preventDefault() {} });
  }

  function pressEnd(x = 10, y = 10) {
    root.dispatch('pointerup', { clientX: x, clientY: y });
  }

  function key(key, options = {}) {
    env.document.dispatch('keydown', {
      key,
      target: options.target || { tagName: 'DIV' },
      ctrlKey: Boolean(options.ctrlKey),
      metaKey: Boolean(options.metaKey),
      altKey: Boolean(options.altKey),
      repeat: Boolean(options.repeat),
      preventDefault() {},
    });
  }

  return {
    instance,
    root,
    scheduled,
    getStored: () => (stored === null ? null : clone(stored)),
    writes,
    toasts,
    sounds,
    backups,
    titles,
    click,
    tap,
    pressStart,
    pressMove,
    pressEnd,
    key,
    runTimer() {
      const entry = scheduled.entries().next().value;
      if (!entry) return false;
      const [id, task] = entry;
      scheduled.delete(id);
      task.fn();
      return true;
    },
  };
}

test('controller mounts, seeds a fresh save, sets the header title and renders 81 cells', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountMinesweeper(env);
    assert.deepEqual(view.titles, ['扫雷']);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, false);
    assert.equal(isValidMinesweeperState(view.getStored()), true);
    assert.match(view.instance.__test.getHtml(), /剩余/);
    assert.match(view.instance.__test.getHtml(), /<svg /);
    assert.equal((view.instance.__test.getHtml().match(/data-index=/g) || []).length, 81);
    assert.equal(view.instance.__test.isTimerArmed(), false);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('renderBoard never leaks adjacency or mines for hidden and flagged cells', () => {
  const mines = BEGINNER_MINES.slice();
  const hidden = 40;
  const flagged = 41;
  assert.equal(mines.includes(hidden), false);
  const state = customState({
    mines,
    revealed: [0],
    flagged: [flagged],
  });
  const html = renderBoard(state);

  const cellTag = (index) => {
    const match = html.match(new RegExp(`<button[^>]*data-index="${index}"[^>]*>`));
    assert.ok(match, `cell ${index} must render`);
    return match[0];
  };

  const hiddenTag = cellTag(hidden);
  assert.match(hiddenTag, /class="[^"]*is-hidden/);
  assert.doesNotMatch(hiddenTag, /data-adj=/, 'hidden cells must not expose adjacency');
  assert.doesNotMatch(hiddenTag, /data-mine=/, 'hidden cells must not expose mine flags');

  const flaggedTag = cellTag(flagged);
  assert.match(flaggedTag, /class="[^"]*is-flagged/);
  assert.doesNotMatch(flaggedTag, /data-adj=/, 'flagged cells must not expose adjacency');
  assert.doesNotMatch(flaggedTag, /data-mine=/, 'flagged cells must not expose mine flags');

  const revealedTag = cellTag(0);
  assert.match(revealedTag, /class="[^"]*is-revealed/);
  assert.match(revealedTag, new RegExp(`data-adj="${state.adj[0]}"`));
  assert.match(revealedTag, new RegExp(`data-mine="${state.mineMask[0]}"`));

  // The CSS cursor rule depends on data-adj existing only on revealed cells.
  const css = fs.readFileSync(new URL('../games/minesweeper/styles/minesweeper.css', import.meta.url), 'utf8');
  assert.match(css, /\.spa-ms-cell\.is-revealed:not\(\[data-adj="0"\]\)/);
});

test('controller long-press in dig mode flags and suppresses the trailing tap', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountMinesweeper(env, createInitialMinesweeperState({ seed: 7 }));
    view.pressStart(40);
    view.instance.__test.advanceLongPress();
    view.pressEnd();
    view.tap(40);
    const state = view.instance.__test.getState();
    assert.equal(state.mode, 'dig');
    assert.equal(state.cellState[40], CELL_FLAGGED);
    assert.equal(state.flagCount, 1);
    assert.ok(view.sounds.includes('ms_flag'));
    assert.ok(LONG_PRESS_MS > 300 && LONG_PRESS_MS < 500);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller long-press in flag mode digs hidden cells and protects flagged cells', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountMinesweeper(
      env,
      customState({ mines: BEGINNER_MINES, mode: 'flag' }),
    );
    view.pressStart(40);
    view.instance.__test.advanceLongPress();
    view.pressEnd();
    view.tap(40);
    let state = view.instance.__test.getState();
    assert.equal(state.mode, 'flag', 'the shortcut must not switch modes');
    assert.equal(state.status, 'playing');
    assert.equal(state.cellState[40], CELL_REVEALED);
    assert.equal(state.flagCount, 0);
    assert.ok(view.sounds.includes('ms_reveal'));
    view.instance.unmount();

    const guarded = mountMinesweeper(
      env,
      customState({ mines: BEGINNER_MINES, mode: 'flag', flagged: [40] }),
    );
    guarded.pressStart(40);
    guarded.instance.__test.advanceLongPress();
    guarded.pressEnd();
    guarded.tap(40);
    state = guarded.instance.__test.getState();
    assert.equal(state.status, 'playing', 'holding a flagged safe cell must not explode');
    assert.equal(state.cellState[40], CELL_FLAGGED, 'a flagged cell stays flagged');
    assert.equal(state.flagCount, 1);
    guarded.instance.unmount();
  } finally {
    env.restore();
  }
});

test('document pointer release cancels a hold dragged out of the board and unmount unbinds it', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountMinesweeper(env, customState({ mines: BEGINNER_MINES }));
    assert.equal(env.document.listenerCount('pointerup'), 1);
    assert.equal(env.document.listenerCount('pointercancel'), 1);

    view.pressStart(40);
    // Pointer left the board (no root pointerup): releasing over the title bar
    // must cancel the 380ms hold instead of planting a flag later.
    env.document.dispatch('pointerup', { pointerId: 9, clientX: 300, clientY: 2 });
    view.instance.__test.advanceLongPress();
    view.pressEnd(300, 2);
    let state = view.instance.__test.getState();
    assert.equal(state.cellState[40], CELL_HIDDEN, 'releasing outside the board must never flag');
    assert.equal(state.flagCount, 0);

    view.pressStart(40);
    env.document.dispatch('pointercancel', { pointerId: 9 });
    view.instance.__test.advanceLongPress();
    state = view.instance.__test.getState();
    assert.equal(state.cellState[40], CELL_HIDDEN, 'a cancelled pointer never flags');

    view.instance.unmount();
    assert.equal(env.document.listenerCount('pointerup'), 0, 'document pointerup is cleaned up');
    assert.equal(env.document.listenerCount('pointercancel'), 0, 'document pointercancel is cleaned up');
  } finally {
    env.restore();
  }
});

test('controller movement >8px cancels long-press and the trailing tap', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountMinesweeper(env);
    view.pressStart(40);
    view.pressMove(10 + LONG_PRESS_MOVE_TOLERANCE_PX + 2, 10);
    view.instance.__test.advanceLongPress();
    view.pressEnd(30, 10);
    view.tap(40);
    const state = view.instance.__test.getState();
    assert.equal(state.cellState[40], CELL_HIDDEN);
    assert.equal(state.status, 'ready');
    assert.equal(state.flagCount, 0);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('Android contextmenu right after long-press never double-toggles the flag', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountMinesweeper(env, createInitialMinesweeperState({ seed: 19 }));
    let prevented = 0;
    view.pressStart(40);
    view.instance.__test.advanceLongPress();
    let state = view.instance.__test.getState();
    assert.equal(state.cellState[40], CELL_FLAGGED);
    assert.equal(state.flagCount, 1);

    // Android WebView fires contextmenu while the finger is still down, right
    // after our 380ms long-press has already toggled the flag once.
    view.root.dispatch('contextmenu', {
      target: cellTarget(40),
      preventDefault: () => {
        prevented += 1;
      },
    });
    assert.equal(prevented, 1, 'native menu must always be suppressed');
    state = view.instance.__test.getState();
    assert.equal(state.cellState[40], CELL_FLAGGED, 'contextmenu must not clear the flag');
    assert.equal(state.flagCount, 1);

    // A delayed contextmenu arriving after pointerup is still suppressed.
    const delayed = mountMinesweeper(env, createInitialMinesweeperState({ seed: 20 }));
    delayed.pressStart(40);
    delayed.instance.__test.advanceLongPress();
    delayed.pressEnd();
    delayed.root.dispatch('contextmenu', {
      target: cellTarget(40),
      preventDefault: () => {},
    });
    const delayedState = delayed.instance.__test.getState();
    assert.equal(delayedState.cellState[40], CELL_FLAGGED);
    assert.equal(delayedState.flagCount, 1);
    delayed.instance.unmount();

    // A standalone right-click (no long press) still toggles normally.
    const desktop = mountMinesweeper(env, createInitialMinesweeperState({ seed: 21 }));
    desktop.root.dispatch('contextmenu', {
      target: cellTarget(41),
      preventDefault: () => {},
    });
    const desktopState = desktop.instance.__test.getState();
    assert.equal(desktopState.cellState[41], CELL_FLAGGED);
    assert.equal(desktopState.flagCount, 1);
    desktop.instance.unmount();
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller supports desktop right-click flags and tap chording in both modes', () => {
  const env = createFakeDomEnv();
  try {
    const ready = mountMinesweeper(env, createInitialMinesweeperState({ seed: 11 }));
    let prevented = 0;
    ready.root.dispatch('contextmenu', {
      target: cellTarget(40),
      preventDefault: () => {
        prevented += 1;
      },
    });
    assert.equal(prevented, 1);
    assert.equal(ready.instance.__test.getState().cellState[40], CELL_FLAGGED);
    ready.instance.unmount();

    const dig = mountMinesweeper(env, chordState('dig'));
    dig.tap(0);
    let state = dig.instance.__test.getState();
    assert.equal(state.cellState[9], CELL_REVEALED);
    assert.ok(dig.sounds.includes('ms_chord'));
    dig.instance.unmount();

    const flag = mountMinesweeper(env, chordState('flag'));
    flag.tap(0);
    state = flag.instance.__test.getState();
    assert.equal(state.mode, 'flag');
    assert.equal(state.cellState[9], CELL_REVEALED);
    assert.ok(flag.sounds.includes('ms_chord'));
    flag.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller 2-tap reset/difficulty guards active play, while ready boards reset immediately', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountMinesweeper(env, createInitialMinesweeperState({ seed: 17 }));
    view.click('difficulty', { difficulty: 'nightmare' });
    let state = view.instance.__test.getState();
    assert.equal(state.difficulty, 'nightmare');
    assert.equal(state.rows, 40);
    assert.equal(state.cols, 22);
    assert.equal(state.mines, 212);
    assert.equal(state.status, 'ready');
    assert.equal(view.instance.__test.isDifficultyArmed(), null);

    view.tap(20);
    state = view.instance.__test.getState();
    assert.equal(state.status, 'playing');
    // Clicking the already active difficulty pill must not arm or reset mid-game.
    view.click('difficulty', { difficulty: 'nightmare' });
    assert.equal(view.instance.__test.isDifficultyArmed(), null);
    view.click('difficulty', { difficulty: 'intermediate' });
    state = view.instance.__test.getState();
    assert.equal(state.difficulty, 'nightmare');
    assert.equal(view.instance.__test.isDifficultyArmed(), 'intermediate');
    assert.match(view.instance.__test.getHtml(), /再点确认/);
    view.click('difficulty', { difficulty: 'intermediate' });
    assert.equal(view.instance.__test.getState().difficulty, 'intermediate');
    assert.equal(view.instance.__test.isDifficultyArmed(), null);
    view.tap(40);
    assert.equal(view.instance.__test.getState().status, 'playing');

    view.click('reset');
    assert.equal(view.instance.__test.isResetArmed(), true);
    assert.equal(view.instance.__test.getState().status, 'playing');
    view.click('reset');
    assert.equal(view.instance.__test.isResetArmed(), false);
    assert.equal(view.instance.__test.getState().status, 'ready');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller timer runs via scheduler, pauses/resumes cleanly and blocks keyboard shortcuts', () => {
  const env = createFakeDomEnv();
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    const view = mountMinesweeper(env);
    view.tap(40);
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.equal(view.scheduled.size, 1);
    assert.equal(view.instance.__test.isTimerArmed(), true);

    now += 1000;
    assert.equal(view.runTimer(), true);
    assert.equal(view.instance.__test.getState().elapsedMs, 1000);
    assert.equal(view.scheduled.size, 1, 'each tick rearms the next timer');

    view.instance.pause();
    assert.equal(view.instance.__test.isTimerArmed(), false);
    assert.equal(view.scheduled.size, 0);
    const modeBefore = view.instance.__test.getState().mode;
    view.key('f');
    assert.equal(view.instance.__test.getState().mode, modeBefore);

    view.instance.resume();
    assert.equal(view.instance.__test.isTimerArmed(), true);
    assert.equal(view.scheduled.size, 1);
    view.key('f');
    assert.notEqual(view.instance.__test.getState().mode, modeBefore);
    view.instance.unmount();
  } finally {
    Date.now = realNow;
    env.restore();
  }
});

test('controller ELAPSED_TICK only updates the clock, keeps one timer across moves, and throttles persistence', () => {
  const env = createFakeDomEnv();
  const realNow = Date.now;
  let now = 2_000_000;
  Date.now = () => now;
  try {
    const view = mountMinesweeper(env);
    view.tap(40);
    const firstTimerId = [...view.scheduled.keys()][0];
    assert.ok(firstTimerId);

    // A real move must not cancel/restart the active timer.
    now += 1500;
    view.instance.__test.dispatch({ type: 'SET_MODE', mode: 'flag' });
    assert.deepEqual([...view.scheduled.keys()], [firstTimerId], 'move leaves the live timer untouched');

    const htmlBeforeTick = view.root.innerHTML;
    const clockEl = view.root.querySelector('[data-role="elapsed"]');
    const writesBeforeTick = view.writes.length;
    now += 500;
    assert.equal(view.runTimer(), true);
    assert.equal(view.instance.__test.getState().elapsedMs, 2000, 'wall-clock delta includes time spent in the move');
    assert.equal(view.root.innerHTML, htmlBeforeTick, 'timer tick must not rebuild the board DOM');
    assert.equal(clockEl.textContent, '00:02');
    assert.equal(view.writes.length, writesBeforeTick, 'timer persistence is throttled');

    for (let i = 0; i < 4; i += 1) {
      now += 1000;
      assert.equal(view.runTimer(), true);
      assert.equal(view.root.innerHTML, htmlBeforeTick, 'no full render on later ticks');
      assert.equal(view.writes.length, writesBeforeTick);
    }
    now += 1000;
    assert.equal(view.runTimer(), true);
    assert.equal(view.writes.length, writesBeforeTick + 1, 'persist once after >= 5000ms');
    assert.equal(clockEl.textContent, '00:07');
    assert.equal(view.scheduled.size, 1);
    view.instance.unmount();
  } finally {
    Date.now = realNow;
    env.restore();
  }
});

test('controller keyboard ignores editable targets and open drawers', () => {
  const env = createFakeDomEnv({ drawerOpen: true });
  let drawerView = null;
  try {
    drawerView = mountMinesweeper(env);
    drawerView.key('f');
    assert.equal(drawerView.instance.__test.getState().mode, 'dig');
  } finally {
    drawerView?.instance?.unmount();
    env.restore();
  }

  const env2 = createFakeDomEnv();
  try {
    const view = mountMinesweeper(env2);
    view.key('f', { target: { tagName: 'INPUT' } });
    view.key('f', { target: { tagName: 'DIV', isContentEditable: true } });
    assert.equal(view.instance.__test.getState().mode, 'dig');
    view.instance.unmount();
  } finally {
    env2.restore();
  }
});

test('controller upgrades a legacy save, drops retired portrait records and keeps the rest', () => {
  const env = createFakeDomEnv();
  try {
    const legacy = createInitialMinesweeperState({ difficulty: 'intermediate', seed: 41 });
    legacy.bestTimes = {
      beginner: 42,
      portrait: 77,
      intermediate: null,
      expert: 123,
    };
    assert.equal(isValidMinesweeperState(legacy), true);

    const view = mountMinesweeper(env, legacy);
    assert.deepEqual(view.backups, []);
    assert.deepEqual(view.toasts, []);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, false);
    assert.deepEqual(view.getStored().bestTimes, {
      beginner: 42,
      intermediate: null,
      expert: 123,
      master: null,
      hell: null,
      nightmare: null,
    });
    assert.equal('portrait' in view.getStored().bestTimes, false);
    assert.equal(isValidMinesweeperState(view.getStored()), true);
    assert.equal(view.instance.__test.getState().difficulty, 'intermediate');
    assert.equal(view.instance.__test.getState().bestTimes.expert, 123);
    assert.equal((view.instance.__test.getHtml().match(/data-index=/g) || []).length, 256);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller safely migrates an old portrait-difficulty save without a crash or backup', () => {
  const env = createFakeDomEnv();
  try {
    const retired = {
      ...createInitialMinesweeperState({ difficulty: 'beginner', seed: 73, mode: 'flag' }),
      difficulty: 'portrait',
      rows: 16,
      cols: 9,
      mines: 25,
      mineMask: new Array(16 * 9).fill(0),
      adj: new Array(16 * 9).fill(0),
      cellState: new Array(16 * 9).fill(CELL_HIDDEN),
      bestTimes: { beginner: 42, portrait: 77 },
    };
    assert.equal(isValidMinesweeperState(retired), false, 'portrait is no longer a valid preset');

    const view = mountMinesweeper(env, retired);
    assert.deepEqual(view.backups, [], 'a known retired difficulty is not corruption');
    assert.equal(view.toasts.length, 1);
    assert.equal(view.toasts[0].kind, 'info');
    assert.match(view.toasts[0].msg, /竖屏.*下线/);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, true);
    const state = view.instance.__test.getState();
    assert.equal(state.difficulty, 'beginner');
    assert.equal(state.rows, 9);
    assert.equal(state.cols, 9);
    assert.equal(state.status, 'ready');
    assert.equal(state.mode, 'flag');
    assert.deepEqual(state.bestTimes, {
      beginner: 42,
      intermediate: null,
      expert: null,
      master: null,
      hell: null,
      nightmare: null,
    });
    assert.equal(isValidMinesweeperState(view.getStored()), true);
    view.click('mode', { mode: 'dig' });
    assert.doesNotThrow(() => view.tap(40));
    assert.equal(view.instance.__test.getState().status, 'playing');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller corrupt-save recovery backs up, warns and writes a fresh valid game immediately', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountMinesweeper(env, { v: 99, difficulty: 'beginner', rows: 2 });
    assert.deepEqual(view.backups, ['minesweeper:invalid_save']);
    assert.equal(view.toasts.length, 1);
    assert.equal(view.toasts[0].kind, 'warning');
    assert.match(view.toasts[0].msg, /损坏/);
    assert.match(view.toasts[0].msg, /备份/);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, true);
    assert.equal(isValidMinesweeperState(view.getStored()), true);
    assert.equal(view.instance.__test.getState().status, 'ready');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller persists on move/pause/flush/unmount and cleans every listener + timer', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountMinesweeper(env);
    assert.ok(view.root.listenerCount() > 0);
    assert.equal(env.document.listenerCount('keydown'), 1);

    view.tap(40);
    assert.equal(view.writes.at(-1).immediate, false);
    view.instance.flush();
    assert.equal(view.writes.at(-1).immediate, true);
    view.instance.pause();
    assert.equal(view.writes.at(-1).immediate, true);
    assert.equal(view.scheduled.size, 0);
    assert.equal(env.container.children.length, 1);

    const writesBeforeSkip = view.writes.length;
    view.instance.unmount({ skipPersist: true });
    assert.equal(view.writes.length, writesBeforeSkip);
    assert.equal(env.container.children.length, 0);
    assert.equal(view.root.listenerCount(), 0);
    assert.equal(env.document.listenerCount('keydown'), 0);
    assert.equal(view.scheduled.size, 0);

    const stateAfter = view.getStored();
    view.key('f');
    assert.equal(view.getStored().mode, stateAfter.mode);
  } finally {
    env.restore();
  }
});
test('win shows celebration dialog while loss stays on revealed minefield with one-tap restart', () => {
  const env = createFakeDomEnv();
  try {
    // Loss: stays on board (no blocking modal), top reset highlights as "再来一局" for immediate restart
    const lossView = mountMinesweeper(env, chordState('dig', true, 8000));
    lossView.tap(0);
    const lostSaved = lossView.getStored();
    assert.equal(lostSaved.status, 'lost');
    assert.doesNotMatch(lossView.root.innerHTML, /spa-result|data-overlay="lost"/, 'loss must not cover minefield with a modal');
    assert.match(lossView.root.innerHTML, /is-exploded/);
    assert.match(lossView.root.innerHTML, /data-act="reset"[^>]*>[\s\S]*再来一局/);
    lossView.click('reset');
    assert.equal(lossView.getStored().status, 'ready');
    assert.deepEqual(lossView.toasts, []);
    lossView.instance.unmount();

    // Win: shows celebration dialog with view-board + overlay-new
    const winView = mountMinesweeper(env, wonState());
    winView.tap(80);
    const wonSaved = winView.getStored();
    assert.ok(winView.root.innerHTML.includes('无猜通关！'));
    assert.match(winView.root.innerHTML, /data-act="overlay-new"/);
    assert.match(winView.root.innerHTML, /查看雷区/);
    winView.click('view-board');
    assert.doesNotMatch(winView.root.innerHTML, /spa-result/);
    assert.match(winView.root.innerHTML, /is-flagged/);
    assert.deepEqual(winView.getStored(), wonSaved);
    winView.instance.unmount();
    const restored = mountMinesweeper(env, wonSaved);
    assert.ok(restored.root.innerHTML.includes('无猜通关！'));
    restored.click('overlay-new');
    assert.equal(restored.getStored().status, 'ready');
    assert.deepEqual([...winView.toasts, ...restored.toasts], []);
    restored.instance.unmount();
  } finally {
    env.restore();
  }
});

test('v0.13.2.2 audit fix: flagging while ready keeps save valid and preserves bestTimes across reload', () => {
  const initial = createInitialMinesweeperState({ seed: 77, difficulty: 'beginner' });
  initial.bestTimes.beginner = 12;
  initial.bestTimes.expert = 88;
  const flagged = dispatchMinesweeperCommand(initial, { type: 'TOGGLE_FLAG', index: 5 }).state;
  assert.equal(flagged.status, 'ready');
  assert.equal(flagged.flagCount, 1);
  assert.equal(isValidMinesweeperState(flagged), true, 'ready board with flags must pass save validation');

  const env = createFakeDomEnv();
  try {
    const view = mountMinesweeper(env, flagged);
    assert.deepEqual(view.toasts, [], 'mounting a ready-flagged save must not trigger corrupt-save warning');
    assert.equal(view.instance.__test.getState().bestTimes.beginner, 12);
    assert.equal(view.instance.__test.getState().bestTimes.expert, 88);
    assert.equal(view.instance.__test.getState().flagCount, 1);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('v0.13.18.92 audit fixes: playing save forbids revealed mines, pause flushes sub-second elapsed, and R ignores repeat', () => {
  // 1. Playing save with a revealed mine must fail validation
  const base = createInitialMinesweeperState({ seed: 1, difficulty: 'beginner' });
  const started = dispatchMinesweeperCommand(base, { type: 'TAP_CELL', index: 40 }).state;
  const mineIdx = started.mineMask.findIndex((m) => m === 1);
  const forged = clone(started);
  forged.cellState[mineIdx] = 1;
  forged.revealedCount += 1;
  assert.equal(isValidMinesweeperState(forged), false, 'playing save with a revealed mine must be rejected');

  // 2. Sub-second pause/resume accumulates elapsed time and R repeat does not bypass two-tap reset
  const env = createFakeDomEnv();
  const realNow = Date.now;
  let fakeNow = 10_000;
  Date.now = () => fakeNow;
  try {
    const view = mountMinesweeper(env, started);
    fakeNow += 900;
    view.instance.pause();
    assert.ok(view.instance.__test.getState().elapsedMs >= 900, 'pause must flush sub-second elapsedMs');
    view.instance.resume();
    fakeNow += 900;
    view.instance.pause();
    assert.ok(view.instance.__test.getState().elapsedMs >= 1800, 'repeated sub-second pauses must accumulate elapsedMs');
    view.instance.resume();

    view.key('r');
    assert.equal(view.instance.__test.getState().status, 'playing', 'first R arms reset');
    view.key('r', { repeat: true });
    assert.equal(view.instance.__test.getState().status, 'playing', 'repeated R keydown must be ignored');
    view.instance.unmount();
  } finally {
    Date.now = realNow;
    env.restore();
  }
});
