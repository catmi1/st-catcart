import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  CAPACITY,
  COLOR_COUNT,
  MAX_BOTTLES,
  MAX_LEVEL,
  MAX_UNDO_HISTORY,
  PALETTE,
  STATE_VERSION,
  colorInfo,
  countCompletedBottles,
  createInitialWatersortState,
  deriveLevelSeed,
  describePourError,
  dispatchWatersortCommand,
  generateWatersortLevel,
  getLevelConfig,
  getPourInfo,
  isBottleComplete,
  isLevelSolved,
  isSolvableWatersort,
  isValidWatersortState,
  nextRandom,
  normalizeLevel,
  solveWatersort,
  topRunLength,
} from '../games/watersort/engine.js';
import { watersortGame } from '../games/watersort/index.js';
import {
  COLOR_SYMBOL_HINTS,
  bottleAriaLabel,
  colorClass,
  columnsForBottleCount,
  renderBottle,
  renderMarkup,
} from '../games/watersort/ui.js';

/* ------------------------------------------------------------------ *
 * Shared helpers
 * ------------------------------------------------------------------ */

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function makeState({
  level = 1,
  bottles,
  seed = 20260501,
  moves = 0,
  status,
  assist = false,
  bestLevel,
  clearedLevels = 0,
  extraBottleUsed,
  undoStack = [],
} = {}) {
  const config = getLevelConfig(level);
  const inferredExtra = extraBottleUsed ?? bottles.length === config.colors + 3;
  return {
    v: STATE_VERSION,
    level,
    seed: seed >>> 0,
    levelSeed: deriveLevelSeed(seed, level),
    capacity: CAPACITY,
    bottles: bottles.map((bottle) => bottle.slice()),
    moves,
    status: status ?? (isLevelSolved(bottles) ? 'won' : 'playing'),
    assist,
    bestLevel: bestLevel ?? Math.max(level, clearedLevels + 1),
    clearedLevels,
    extraBottleUsed: inferredExtra,
    undoStack: clone(undoStack),
  };
}

function patchState(base, patch) {
  return { ...clone(base), ...patch };
}

function assertConservation(bottles, colors) {
  const counts = new Map();
  for (const bottle of bottles) {
    for (const color of bottle) {
      counts.set(color, (counts.get(color) || 0) + 1);
    }
  }
  const used = [...counts.keys()].sort((a, b) => a - b);
  assert.deepEqual(
    used,
    Array.from({ length: colors }, (_, index) => index + 1),
    'colours must be the 1..N prefix',
  );
  for (const color of used) {
    assert.equal(counts.get(color), CAPACITY, `colour ${color} must have exactly 4 layers`);
  }
}

function replaySolution(state, solution) {
  let current = state;
  for (const move of solution) {
    const result = dispatchWatersortCommand(current, {
      type: 'POUR',
      from: move.from,
      to: move.to,
    });
    const poured = result.events.find((event) => event.type === 'POURED');
    assert.ok(poured, `solution move ${JSON.stringify(move)} must be legal`);
    assert.equal(poured.count, move.count, 'solution count must be exact');
    current = result.state;
  }
  return current;
}

function relativeLuminance(hex) {
  const channels = hex
    .replace('#', '')
    .match(/../g)
    .map((part) => parseInt(part, 16) / 255)
    .map((channel) =>
      channel <= 0.03928
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4,
    );
  return (
    channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
  );
}

function contrastRatio(a, b) {
  const first = relativeLuminance(a);
  const second = relativeLuminance(b);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

/* ------------------------------------------------------------------ *
 * Palette & level curve
 * ------------------------------------------------------------------ */

test('palette exposes 14 distinct colours with high-contrast labels', () => {
  assert.equal(PALETTE.length, 14);
  assert.equal(COLOR_COUNT, 14);
  assert.equal(COLOR_SYMBOL_HINTS.length, 14);

  const ids = new Set();
  const keys = new Set();
  const hexes = new Set();
  const symbols = new Set();
  const names = new Set();

  for (const color of PALETTE) {
    assert.equal(Number.isInteger(color.id), true);
    assert.equal(ids.has(color.id), false);
    assert.equal(keys.has(color.key), false);
    assert.equal(hexes.has(color.hex), false);
    assert.equal(symbols.has(color.symbol), false);
    assert.equal(names.has(color.name), false);
    assert.match(color.hex, /^#[0-9a-f]{6}$/i);
    assert.match(color.ink, /^#[0-9a-f]{6}$/i);
    assert.match(color.symbol, /^[A-N]$/);
    assert.ok(color.name.length >= 2);
    // The symbol badge paints `ink` as background and `hex` as text.
    const ratio = contrastRatio(color.hex, color.ink);
    assert.ok(ratio >= 4.4, `${color.name} label contrast ${ratio.toFixed(2)} < 4.4`);
    ids.add(color.id);
    keys.add(color.key);
    hexes.add(color.hex);
    symbols.add(color.symbol);
    names.add(color.name);
    assert.deepEqual(colorInfo(color.id), color);
  }
  assert.deepEqual([...ids].sort((a, b) => a - b), Array.from({ length: 14 }, (_, i) => i + 1));
  assert.equal(colorInfo(0), null);
  assert.equal(colorInfo(15), null);
  assert.equal(colorInfo('A'), null);

  assert.match(describePourError('color-mismatch'), /相同颜色/);
  assert.match(describePourError('target-full'), /满了/);
  assert.match(describePourError('empty-source'), /空瓶/);
  assert.equal(typeof describePourError('mystery'), 'string');
  assert.ok(describePourError('mystery').length > 0);
});

test('level curve matches the requested endless bottle growth exactly', () => {
  const expected = [
    [1, 3, 5],
    [2, 4, 6],
    [3, 5, 7],
    [4, 5, 7],
    [5, 6, 8],
    [6, 6, 8],
    [7, 7, 9],
    [8, 7, 9],
    [9, 7, 9],
    [10, 8, 10],
    [11, 8, 10],
    [12, 8, 10],
    [13, 9, 11],
    [14, 9, 11],
    [15, 9, 11],
    [16, 9, 11],
    [17, 10, 12],
    [18, 10, 12],
    [19, 10, 12],
    [20, 10, 12],
    [21, 11, 13],
    [22, 11, 13],
    [23, 11, 13],
    [24, 11, 13],
    [25, 11, 13],
    [26, 12, 14],
    [27, 12, 14],
    [28, 12, 14],
    [29, 12, 14],
    [30, 12, 14],
    [31, 13, 15],
    [32, 13, 15],
    [33, 13, 15],
    [34, 13, 15],
    [35, 13, 15],
    [36, 14, 16],
    [37, 14, 16],
    [38, 14, 16],
    [39, 14, 16],
    [40, 14, 16],
  ];
  for (const [level, colors, bottles] of expected) {
    const config = getLevelConfig(level);
    assert.equal(config.colors, colors, `Lv${level} colours`);
    assert.equal(config.bottles, bottles, `Lv${level} bottles`);
    assert.equal(config.emptyBottles, 2);
    assert.equal(config.capacity, 4);
    assert.equal(config.bottles, colors + 2);
    assert.equal(config.layers, colors * 4);
  }
  assert.equal(getLevelConfig(100).colors, 14);
  assert.equal(getLevelConfig(100).bottles, 16);
  assert.equal(getLevelConfig(40).bottles, 16);
  assert.equal(MAX_BOTTLES, 17);
  assert.equal(normalizeLevel(undefined), 1);
  assert.equal(normalizeLevel(0), 1);
  assert.equal(normalizeLevel(-9), 1);
  assert.equal(normalizeLevel(3.9), 3);
  assert.equal(normalizeLevel(10 ** 9), MAX_LEVEL);
});

/* ------------------------------------------------------------------ *
 * Deterministic PRNG & generation
 * ------------------------------------------------------------------ */

test('mulberry32 stream, level seeds and shuffles are deterministic', () => {
  const first = nextRandom(123456);
  const second = nextRandom(123456);
  assert.deepEqual(first, second);
  assert.ok(first.value >= 0 && first.value < 1);
  assert.equal(nextRandom(0xffffffff).rngState, 0x6d2b79f4);

  assert.equal(deriveLevelSeed(777, 3), deriveLevelSeed(777, 3));
  assert.notEqual(deriveLevelSeed(777, 3), deriveLevelSeed(777, 4));
  assert.notEqual(deriveLevelSeed(777, 3), deriveLevelSeed(778, 3));

  const a = generateWatersortLevel(6, 424242);
  const b = generateWatersortLevel(6, 424242);
  assert.deepEqual(a, b);
  const c = generateWatersortLevel(6, 424243);
  assert.notDeepEqual(a.bottles, c.bottles);

  const stateA = createInitialWatersortState({ level: 8, seed: 9911 });
  const stateB = createInitialWatersortState({ level: 8, seed: 9911 });
  assert.deepEqual(stateA, stateB);
  assert.deepEqual(stateA, JSON.parse(JSON.stringify(stateA)));
  const stateC = createInitialWatersortState({ level: 8, seed: 9912 });
  assert.notDeepEqual(stateA.bottles, stateC.bottles);
});

test('Lv1-Lv40 generation is colour-exact, never pre-solved, verified and replayable under 30ms', () => {
  let totalMs = 0;
  let maxMs = 0;
  let previousColors = 0;

  for (let level = 1; level <= 40; level += 1) {
    const config = getLevelConfig(level);
    const started = performance.now();
    const generated = generateWatersortLevel(level, 123456789);
    const elapsed = performance.now() - started;
    totalMs += elapsed;
    maxMs = Math.max(maxMs, elapsed);

    assert.equal(generated.level, level);
    assert.equal(generated.colors, config.colors);
    assert.equal(generated.bottles.length, config.bottles, `Lv${level} bottle count`);
    assert.equal(generated.verified, true, `Lv${level} must be DFS verified`);
    assert.ok(generated.solution.length >= 5, `Lv${level} needs a real solution`);
    assert.equal(generated.scrambleMoves, generated.solution.length);
    assert.ok(config.colors >= previousColors, 'colour count must never shrink');
    previousColors = config.colors;

    for (const bottle of generated.bottles) {
      assert.ok(Array.isArray(bottle));
      assert.ok(bottle.length <= CAPACITY);
    }
    assertConservation(generated.bottles, config.colors);
    assert.equal(isLevelSolved(generated.bottles), false, `Lv${level} must not start solved`);
    assert.ok(generated.metrics.mixed >= Math.min(2, config.colors));
    assert.ok(
      generated.solution.every(
        (move) =>
          Number.isInteger(move.from) &&
          Number.isInteger(move.to) &&
          Number.isInteger(move.count) &&
          move.count >= 1 &&
          move.count <= CAPACITY,
      ),
    );

    const state = createInitialWatersortState({ level, seed: 123456789 });
    assert.deepEqual(state.bottles, generated.bottles);
    assert.equal(state.level, level);
    assert.equal(state.capacity, CAPACITY);
    assert.equal(state.moves, 0);
    assert.equal(state.status, 'playing');
    assert.equal(state.extraBottleUsed, false);
    assert.deepEqual(state.undoStack, []);
    assert.equal(state.bestLevel, level);
    assert.equal(state.clearedLevels, 0);
    assert.equal(isValidWatersortState(state), true);

    const won = replaySolution(state, generated.solution);
    assert.equal(won.status, 'won', `Lv${level} solution must finish the board`);
    assert.equal(won.moves, generated.solution.length);
    assert.equal(won.clearedLevels, level);
    assert.equal(won.bestLevel, level + 1);
    assert.equal(isLevelSolved(won.bottles), true);
    assert.equal(isValidWatersortState(won), true);
  }

  assert.ok(totalMs / 40 < 30, `average generation ${(totalMs / 40).toFixed(1)}ms`);
  assert.ok(maxMs < 30, `slowest generation ${maxMs.toFixed(1)}ms must stay under 30ms`);
});

test('bottle-count helpers and solved checks have exact boundaries', () => {
  assert.equal(topRunLength([]), 0);
  assert.equal(topRunLength([1]), 1);
  assert.equal(topRunLength([2, 1, 1, 1]), 3);
  assert.equal(topRunLength([1, 2, 1, 2]), 1);
  assert.equal(topRunLength(null), 0);

  assert.equal(isBottleComplete([1, 1, 1, 1]), true);
  assert.equal(isBottleComplete([1, 1, 1]), false);
  assert.equal(isBottleComplete([1, 1, 2, 1]), false);
  assert.equal(isBottleComplete([]), false);
  assert.equal(isBottleComplete(null), false);
  assert.equal(isLevelSolved([[], [1, 1, 1, 1], [2, 2, 2, 2]]), true);
  assert.equal(isLevelSolved([[], [1, 1, 1]]), false);
  assert.equal(isLevelSolved(null), false);
  assert.equal(countCompletedBottles([[1, 1, 1, 1], [2, 2], []]), 1);
  assert.equal(countCompletedBottles(null), 0);

  assert.equal(columnsForBottleCount(5), 5);
  assert.equal(columnsForBottleCount(6), 6);
  assert.equal(columnsForBottleCount(7), 5);
  assert.equal(columnsForBottleCount(10), 5);
  assert.equal(columnsForBottleCount(11), 6);
  assert.equal(columnsForBottleCount(16), 6);
  assert.equal(columnsForBottleCount(0), 1);
  assert.equal(COLOR_SYMBOL_HINTS, 'ABCDEFGHIJKLMN');
});

/* ------------------------------------------------------------------ *
 * Pour rules & events
 * ------------------------------------------------------------------ */

test('a matching top run is truncated by the target free space', () => {
  // 1×4, 2×4, 3×4; bottle 1 has three layers with room for exactly one.
  const state = makeState({
    bottles: [
      [1, 2, 2, 2],
      [3, 3, 2],
      [1, 1, 3, 3],
      [1],
      [],
    ],
  });
  assert.equal(isValidWatersortState(state), true);
  assert.deepEqual(getPourInfo(state, 0, 1), {
    ok: true,
    reason: null,
    count: 1,
    color: 2,
  });

  const before = clone(state);
  const result = dispatchWatersortCommand(state, { type: 'POUR', from: 0, to: 1 });
  assert.deepEqual(state, before, 'engine must not mutate the input state');
  assert.notEqual(result.state, state);
  assert.equal(result.state.moves, 1);
  assert.equal(result.state.undoStack.length, 1);
  assert.deepEqual(result.state.bottles[0], [1, 2, 2]);
  assert.deepEqual(result.state.bottles[1], [3, 3, 2, 2]);
  assert.equal(result.state.bottles[1].length, CAPACITY);
  assert.equal(isBottleComplete(result.state.bottles[1]), false);
  assert.equal(result.state.status, 'playing');

  const poured = result.events.find((event) => event.type === 'POURED');
  assert.deepEqual(poured, {
    type: 'POURED',
    from: 0,
    to: 1,
    color: 2,
    count: 1,
    sourceLeft: 3,
    targetHeight: 4,
    completed: false,
  });
  assert.deepEqual(result.events.map((event) => event.type), ['POURED']);
  assert.deepEqual(result.state.undoStack[0], {
    bottles: before.bottles,
    moves: 0,
    status: 'playing',
    extraBottleUsed: false,
    clearedLevels: 0,
    bestLevel: 1,
  });
  assert.equal(isValidWatersortState(result.state), true);
});

test('a pour that fills a target with one colour emits BOTTLE_COMPLETE', () => {
  const state = makeState({
    bottles: [
      [1, 1, 1, 2],
      [2, 2, 2],
      [3, 3, 3, 3],
      [1],
      [],
    ],
  });
  const result = dispatchWatersortCommand(state, { type: 'POUR', from: 0, to: 1 });
  assert.deepEqual(result.state.bottles[0], [1, 1, 1]);
  assert.deepEqual(result.state.bottles[1], [2, 2, 2, 2]);
  assert.equal(isBottleComplete(result.state.bottles[1]), true);
  assert.deepEqual(
    result.events.map((event) => event.type),
    ['POURED', 'BOTTLE_COMPLETE'],
  );
  assert.equal(result.events[0].count, 1);
  assert.equal(result.events[0].completed, true);
  assert.deepEqual(result.events[1], { type: 'BOTTLE_COMPLETE', bottle: 1, color: 2 });
  assert.equal(isValidWatersortState(result.state), true);
});

test('a contiguous run pours into an empty bottle and can empty its source', () => {
  const state = makeState({
    bottles: [
      [1, 1, 2, 2],
      [2, 2],
      [3, 3, 3, 3],
      [1, 1],
      [],
    ],
  });
  const result = dispatchWatersortCommand(state, { type: 'POUR', from: 1, to: 4 });
  assert.equal(result.events[0].type, 'POURED');
  assert.equal(result.events[0].count, 2);
  assert.deepEqual(result.state.bottles[1], []);
  assert.deepEqual(result.state.bottles[4], [2, 2]);
  assert.equal(result.state.moves, 1);
  assert.equal(isValidWatersortState(result.state), true);
});

test('invalid pours are rejected with precise reasons and leave the state untouched', () => {
  const state = makeState({
    bottles: [
      [1, 2, 2, 2],
      [3, 3, 2],
      [1, 1, 3, 3],
      [1],
      [],
    ],
  });

  const cases = [
    [{ from: 0, to: 0 }, 'same-bottle'],
    [{ from: 4, to: 2 }, 'empty-source'],
    [{ from: 0, to: 1 }, null], // legal, used only to seed a full target below
    [{ from: 0, to: 99 }, 'bad-index'],
    [{ from: -1, to: 2 }, 'bad-index'],
    [{ from: 0, to: 3 }, 'color-mismatch'],
  ];

  for (const [move, reason] of cases) {
    if (reason === null) continue;
    const result = dispatchWatersortCommand(state, { type: 'POUR', ...move });
    assert.equal(result.state, state, 'invalid pour returns the identical state');
    assert.deepEqual(result.events, [
      { type: 'INVALID_POUR', from: move.from, to: move.to, reason },
    ]);
    assert.equal(result.state.moves, 0);
    assert.equal(result.state.undoStack.length, 0);
  }

  // Fill bottle 1, then try to pour onto it again.
  const filled = dispatchWatersortCommand(state, { type: 'POUR', from: 0, to: 1 }).state;
  assert.equal(filled.bottles[1].length, 4);
  const full = dispatchWatersortCommand(filled, { type: 'POUR', from: 0, to: 1 });
  assert.deepEqual(full.events, [
    { type: 'INVALID_POUR', from: 0, to: 1, reason: 'target-full' },
  ]);

  const won = makeState({
    bottles: [
      [1, 1, 1, 1],
      [2, 2, 2, 2],
      [3, 3, 3, 3],
      [],
      [],
    ],
  });
  assert.equal(won.status, 'won');
  assert.deepEqual(dispatchWatersortCommand(won, { type: 'POUR', from: 1, to: 3 }).events, [
    { type: 'INVALID_POUR', from: 1, to: 3, reason: 'not-playing' },
  ]);
});

test('an invalid command shape throws while bad bottle indexes are soft errors', () => {
  const state = createInitialWatersortState({ level: 1, seed: 5 });
  assert.throws(() => dispatchWatersortCommand(state, null), /Invalid watersort command/);
  assert.throws(
    () => dispatchWatersortCommand(state, { type: 'NOPE' }),
    /Unknown watersort command/,
  );
  assert.throws(() => dispatchWatersortCommand(null, { type: 'UNDO' }), /Invalid watersort state/);
  assert.equal(dispatchWatersortCommand(state, { type: 'POUR', from: 'a', to: 1 }).events[0].reason, 'bad-index');
});

/* ------------------------------------------------------------------ *
 * Win, undo, restart, add bottle, next level
 * ------------------------------------------------------------------ */

test('the final pour wins, records progress, and undo restores every field', () => {
  const state = makeState({
    bottles: [
      [1, 1, 1, 1],
      [2, 2, 2, 2],
      [3, 3, 3],
      [3],
      [],
    ],
    clearedLevels: 0,
    bestLevel: 1,
  });
  assert.equal(state.status, 'playing');
  assert.equal(isLevelSolved(state.bottles), false);

  const result = dispatchWatersortCommand(state, { type: 'POUR', from: 3, to: 2 });
  assert.deepEqual(
    result.events.map((event) => event.type),
    ['POURED', 'BOTTLE_COMPLETE', 'WON'],
  );
  assert.equal(result.state.status, 'won');
  assert.equal(result.state.moves, 1);
  assert.equal(result.state.clearedLevels, 1);
  assert.equal(result.state.bestLevel, 2);
  assert.equal(isLevelSolved(result.state.bottles), true);
  assert.equal(isValidWatersortState(result.state), true);
  assert.deepEqual(result.events[2], {
    type: 'WON',
    level: 1,
    moves: 1,
    clearedLevels: 1,
    bestLevel: 2,
  });

  const undone = dispatchWatersortCommand(result.state, { type: 'UNDO' });
  assert.deepEqual(undone.events, [{ type: 'UNDONE', remainingUndos: 0 }]);
  assert.equal(undone.state.status, 'playing');
  assert.equal(undone.state.moves, 0);
  assert.equal(undone.state.clearedLevels, 0);
  assert.equal(undone.state.bestLevel, 1);
  assert.deepEqual(undone.state.bottles, state.bottles);
  assert.equal(undone.state.undoStack.length, 0);
  assert.equal(isValidWatersortState(undone.state), true);

  assert.deepEqual(dispatchWatersortCommand(undone.state, { type: 'UNDO' }).events, [
    { type: 'UNDO_EMPTY' },
  ]);
  assert.deepEqual(
    dispatchWatersortCommand(undone.state, { type: 'NEXT_LEVEL' }).events,
    [{ type: 'NEXT_BLOCKED', reason: 'not-won' }],
  );
});

test('multiple pours can be undone step by step and restart regenerates the same level', () => {
  const generated = generateWatersortLevel(4, 31337);
  const initial = createInitialWatersortState({ level: 4, seed: 31337 });
  assert.deepEqual(generated.bottles, initial.bottles);

  let state = initial;
  for (let i = 0; i < 4; i += 1) {
    const move = generated.solution[i];
    const result = dispatchWatersortCommand(state, {
      type: 'POUR',
      from: move.from,
      to: move.to,
    });
    assert.equal(result.events[0].type, 'POURED');
    state = result.state;
  }
  assert.equal(state.moves, 4);
  assert.equal(state.undoStack.length, 4);

  for (let i = 0; i < 4; i += 1) {
    const result = dispatchWatersortCommand(state, { type: 'UNDO' });
    assert.equal(result.events[0].type, 'UNDONE');
    state = result.state;
  }
  assert.equal(state.moves, 0);
  assert.equal(state.undoStack.length, 0);
  assert.deepEqual(state.bottles, initial.bottles);
  assert.equal(isValidWatersortState(state), true);

  // Play one move, add the rescue bottle, then restart: both reset while the
  // run-level stats and the assist preference stay put.
  state = dispatchWatersortCommand(state, {
    type: 'POUR',
    from: generated.solution[0].from,
    to: generated.solution[0].to,
  }).state;
  state = dispatchWatersortCommand(state, { type: 'TOGGLE_ASSIST' }).state;
  assert.equal(state.assist, true);
  state = dispatchWatersortCommand(state, { type: 'ADD_BOTTLE' }).state;
  assert.equal(state.bottles.length, getLevelConfig(4).bottles + 1);

  const restarted = dispatchWatersortCommand(state, { type: 'RESTART_LEVEL' });
  assert.equal(restarted.events[0].type, 'LEVEL_RESTARTED');
  assert.equal(restarted.state.level, 4);
  assert.equal(restarted.state.moves, 0);
  assert.equal(restarted.state.assist, true);
  assert.equal(restarted.state.extraBottleUsed, false);
  assert.equal(restarted.state.bottles.length, getLevelConfig(4).bottles);
  assert.deepEqual(restarted.state.bottles, initial.bottles);
  assert.deepEqual(restarted.state.undoStack, []);
  assert.equal(restarted.state.status, 'playing');
  assert.equal(isValidWatersortState(restarted.state), true);
});

test('the rescue bottle can be added once per level, undone, and never exceeds one', () => {
  let state = createInitialWatersortState({ level: 2, seed: 8080 });
  const baseBottles = state.bottles.length;

  const added = dispatchWatersortCommand(state, { type: 'ADD_BOTTLE' });
  assert.equal(added.events[0].type, 'EXTRA_BOTTLE_ADDED');
  assert.equal(added.state.bottles.length, baseBottles + 1);
  assert.deepEqual(added.state.bottles[baseBottles], []);
  assert.equal(added.state.extraBottleUsed, true);
  assert.equal(added.state.undoStack.length, 1);
  assert.equal(added.state.moves, 0);
  assert.equal(isValidWatersortState(added.state), true);

  const second = dispatchWatersortCommand(added.state, { type: 'ADD_BOTTLE' });
  assert.equal(second.state, added.state);
  assert.deepEqual(second.events, [{ type: 'EXTRA_BOTTLE_ALREADY_USED' }]);
  assert.equal(second.state.bottles.length, baseBottles + 1);

  const undone = dispatchWatersortCommand(added.state, { type: 'UNDO' });
  assert.equal(undone.state.bottles.length, baseBottles);
  assert.equal(undone.state.extraBottleUsed, false);
  assert.deepEqual(undone.state.bottles, state.bottles);

  // Once the level is won the rescue action is closed.
  const win = makeState({
    bottles: [
      [1, 1, 1, 1],
      [2, 2, 2, 2],
      [3, 3, 3, 3],
      [],
      [],
    ],
    status: 'won',
    clearedLevels: 1,
    bestLevel: 2,
  });
  assert.equal(isValidWatersortState(win), true);
  const blocked = dispatchWatersortCommand(win, { type: 'ADD_BOTTLE' });
  assert.deepEqual(blocked.events, [{ type: 'ADD_BOTTLE_BLOCKED', reason: 'not-playing' }]);
  assert.equal(blocked.state, win);
});

test('next level starts the following level with fresh tools and preserved stats', () => {
  const state = makeState({
    bottles: [
      [1, 1, 1, 1],
      [2, 2, 2, 2],
      [3, 3, 3],
      [3],
      [],
    ],
    clearedLevels: 0,
    bestLevel: 1,
  });
  const won = dispatchWatersortCommand(state, { type: 'POUR', from: 3, to: 2 }).state;
  const next = dispatchWatersortCommand(won, { type: 'NEXT_LEVEL' });
  assert.equal(next.events[0].type, 'LEVEL_STARTED');
  assert.equal(next.state.level, 2);
  assert.equal(next.state.status, 'playing');
  assert.equal(next.state.moves, 0);
  assert.equal(next.state.clearedLevels, 1);
  assert.equal(next.state.bestLevel, 2);
  assert.equal(next.state.extraBottleUsed, false);
  assert.deepEqual(next.state.undoStack, []);
  assert.equal(next.state.bottles.length, 6);
  assert.equal(getLevelConfig(next.state.level).colors, 4);
  assert.equal(next.state.bestLevel >= next.state.level, true);
  assert.equal(isValidWatersortState(next.state), true);
});

/* ------------------------------------------------------------------ *
 * Solver & save validation
 * ------------------------------------------------------------------ */

test('the DFS solver reports solved, capped and malformed boards honestly', () => {
  const solved = makeState({
    bottles: [
      [1, 1, 1, 1],
      [2, 2, 2, 2],
      [3, 3, 3, 3],
      [],
      [],
    ],
  });
  assert.equal(solved.status, 'won');
  const trivial = solveWatersort(solved);
  assert.equal(trivial.ok, true);
  assert.deepEqual(trivial.solution, []);
  assert.equal(trivial.nodes, 1);
  assert.equal(trivial.aborted, false);

  const generated = generateWatersortLevel(14, 4242);
  assert.equal(isSolvableWatersort({ bottles: generated.bottles }), true);
  const capped = solveWatersort(
    { bottles: generated.bottles },
    { maxNodes: 1 },
  );
  assert.equal(capped.ok, false);
  assert.equal(capped.aborted, true);
  assert.equal(capped.solution, null);

  assert.equal(solveWatersort(null).ok, false);
  assert.equal(solveWatersort({ bottles: [[1, 1, 1, 1, 1]] }).ok, false);
  assert.equal(solveWatersort({ bottles: 'nope' }).ok, false);
});

test('strict save validation accepts real states and rejects every corruption class', () => {
  const base = makeState({
    bottles: [
      [1, 1, 2],
      [2, 2, 3],
      [3, 3, 1],
      [1, 2, 3],
      [],
    ],
  });
  assert.equal(isValidWatersortState(base), true);
  assert.equal(isValidWatersortState(clone(base)), true);
  assert.equal(watersortGame.validateState(base), true);

  const invalid = [
    null,
    undefined,
    [],
    {},
    patchState(base, { v: 2 }),
    patchState(base, { capacity: 5 }),
    patchState(base, { level: 0 }),
    patchState(base, { level: 1.5 }),
    patchState(base, { seed: -1 }),
    patchState(base, { seed: 1.5 }),
    patchState(base, { levelSeed: -5 }),
    patchState(base, { moves: -1 }),
    patchState(base, { status: 'paused' }),
    patchState(base, { assist: 1 }),
    patchState(base, { bestLevel: 0 }),
    patchState(base, { bestLevel: 0.5 }),
    patchState(base, { clearedLevels: 9, bestLevel: 1 }),
    patchState(base, { clearedLevels: -1 }),
    patchState(base, { extraBottleUsed: true }),
    patchState(base, { extraBottleUsed: 'yes' }),
    patchState(base, { undoStack: null }),
    patchState(base, { undoStack: {} }),
    patchState(base, { status: 'won' }),
  ];

  const wrongCount = clone(base);
  wrongCount.bottles[0].pop();
  invalid.push(wrongCount);

  const duplicateColor = clone(base);
  duplicateColor.bottles[0][0] = 2;
  invalid.push(duplicateColor);

  const outOfRange = clone(base);
  outOfRange.bottles[0][0] = 15;
  invalid.push(outOfRange);

  const overCapacity = clone(base);
  overCapacity.bottles[0].push(1);
  invalid.push(overCapacity);

  const gapColor = clone(base);
  gapColor.bottles[0][0] = 4;
  gapColor.bottles[1][0] = 4;
  gapColor.bottles[2][0] = 4;
  gapColor.bottles[3][0] = 4;
  invalid.push(gapColor);

  const extraLength = makeState({
    bottles: [...base.bottles.map((bottle) => bottle.slice()), []],
    extraBottleUsed: true,
  });
  assert.equal(isValidWatersortState(extraLength), true);
  invalid.push(patchState(extraLength, { extraBottleUsed: false }));

  const solvedPlaying = makeState({
    bottles: [
      [1, 1, 1, 1],
      [2, 2, 2, 2],
      [3, 3, 3, 3],
      [],
      [],
    ],
    status: 'playing',
  });
  invalid.push(solvedPlaying);

  const played = dispatchWatersortCommand(base, { type: 'POUR', from: 0, to: 4 }).state;
  assert.equal(played.undoStack.length, 1);
  const validSnapshot = played.undoStack[0];
  assert.equal(isValidWatersortState(played), true);
  invalid.push(
    patchState(played, {
      undoStack: [{ ...clone(validSnapshot), moves: played.moves + 5 }],
    }),
  );
  invalid.push(
    patchState(played, {
      undoStack: [null],
    }),
  );
  invalid.push(
    patchState(played, {
      undoStack: [{ ...clone(validSnapshot), bottles: [[1, 2, 3]] }],
    }),
  );

  for (const candidate of invalid) {
    assert.equal(
      isValidWatersortState(candidate),
      false,
      `expected invalid: ${JSON.stringify(candidate)?.slice(0, 90)}`,
    );
  }

  assert.equal(MAX_UNDO_HISTORY, 80);
  const tooMany = patchState(played, {
    undoStack: new Array(MAX_UNDO_HISTORY + 1).fill(clone(validSnapshot)),
  });
  assert.equal(isValidWatersortState(tooMany), false);
});

/* ------------------------------------------------------------------ *
 * UI (pure strings)
 * ------------------------------------------------------------------ */

test('markup renders every bottle, selection, invalid shake, toolbar and assist state', () => {
  const state = createInitialWatersortState({ level: 3, seed: 6060 });
  const html = renderMarkup(state, { selection: 0, invalidIndex: 1 });
  assert.match(html, /class="spa-ws-panel/);
  assert.match(html, /data-ws-level="3"/);
  assert.match(html, /data-ws-status="playing"/);
  assert.equal((html.match(/data-ws-bottle=/g) || []).length, state.bottles.length);
  assert.equal((html.match(/data-ws-layer=/g) || []).length, 20);
  assert.match(html, /is-selected/);
  assert.match(html, /is-invalid/);
  assert.match(html, /data-ws-columns="5"/);
  assert.match(html, /style="--ws-cols:5"/);
  assert.match(html, /<span>撤回<\/span>/);
  assert.doesNotMatch(html, /撤回 \(/);
  const undoableHtml = renderMarkup({ ...state, undoStack: [{}, {}] });
  assert.match(undoableHtml, /<span>撤回<\/span>/, 'the undo label never appends a step count');
  assert.doesNotMatch(undoableHtml, /撤回 \(2\)/);
  assert.match(html, /重开/);
  assert.match(html, /加瓶 ×1/);
  assert.match(html, /色标 关/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /先点一瓶，再点目标瓶/);
  assert.doesNotMatch(html, /is-assist/);
  assert.doesNotMatch(html, /data-overlay="win"/);

  const assistHtml = renderMarkup({ ...state, assist: true }, { selection: null });
  assert.match(assistHtml, /spa-ws-panel is-assist/);
  assert.match(assistHtml, /色标 开/);
  assert.match(assistHtml, /aria-pressed="true"/);
  assert.doesNotMatch(assistHtml, /is-selected/);

  assert.equal(renderMarkup(null), '');
  assert.equal(renderMarkup({}), '');
});

test('completed, empty, layer labels and aria descriptions are exact', () => {
  const complete = renderBottle([1, 1, 1, 1], 0);
  assert.match(complete, /is-complete/);
  assert.match(complete, /data-ws-complete="true"/);
  assert.match(complete, /★/);
  assert.match(complete, /aria-label="第 1 瓶，4 层/);
  assert.match(complete, /已完成/);

  const empty = renderBottle([], 3);
  assert.match(empty, /is-empty/);
  assert.match(empty, /空瓶/);
  assert.match(empty, /data-ws-height="0"/);

  const mixed = renderBottle([1, 1, 2], 2, { selection: 2 });
  assert.match(mixed, /is-selected/);
  assert.match(mixed, /spa-ws-c1/);
  assert.match(mixed, /spa-ws-c2/);
  assert.equal((mixed.match(/spa-ws-layer-label/g) || []).length, 3);
  assert.match(mixed, /spa-ws-layer-label/);
  assert.equal(colorClass(7), 'spa-ws-c7');
  assert.match(bottleAriaLabel([1, 1, 2], 0), /正红A×2、钴蓝B/);
  assert.match(bottleAriaLabel([], 9), /第 10 瓶，空瓶/);
});

test('the win overlay shows the next level and the completed state keeps the star', () => {
  const nearWin = makeState({
    bottles: [
      [1, 1, 1, 1],
      [2, 2, 2, 2],
      [3, 3, 3],
      [3],
      [],
    ],
  });
  const before = renderMarkup(nearWin);
  assert.equal((before.match(/is-complete/g) || []).length, 2);
  assert.doesNotMatch(before, /spa-ws-overlay/);

  const won = dispatchWatersortCommand(nearWin, { type: 'POUR', from: 3, to: 2 }).state;
  const html = renderMarkup(won);
  assert.match(html, /data-overlay="win"/);
  assert.match(html, /第 1 关 · 通关！/);
  assert.match(html, /1 步/);
  assert.match(html, /下一关 · 4 色 6 瓶/);
  assert.match(html, /累计通关/);
  assert.match(html, /is-complete/);
});

/* ------------------------------------------------------------------ *
 * CSS contract
 * ------------------------------------------------------------------ */

test('watersort.css is strictly scoped, self-contained and ships all 14 colours', () => {
  const css = fs.readFileSync(
    new URL('../games/watersort/styles/watersort.css', import.meta.url),
    'utf8',
  );
  assert.match(css, /\.spa-ws\b/);
  assert.doesNotMatch(css, /@import/i);
  assert.doesNotMatch(css, /url\(/i);
  assert.doesNotMatch(css, /https?:\/\//i);

  for (let id = 1; id <= 14; id += 1) {
    assert.match(css, new RegExp(`\\.spa-ws-c${id}\\s*\\{`), `missing .spa-ws-c${id}`);
  }
  for (const color of PALETTE) {
    assert.ok(
      css.toLowerCase().includes(color.hex.toLowerCase()),
      `CSS must contain ${color.hex}`,
    );
    assert.ok(
      css.toLowerCase().includes(color.ink.toLowerCase()),
      `CSS must contain ink ${color.ink}`,
    );
  }

  // No global element/id selectors: every rule target must include .spa-ws.
  const selectorLines = css.split('\n').filter((line) => {
    const trimmed = line.trim();
    if (!trimmed.endsWith('{')) return false;
    if (trimmed.startsWith('@')) return false;
    if (/^(from|to|\d+%)/.test(trimmed)) return false;
    return true;
  });
  assert.ok(selectorLines.length > 40);
  for (const line of selectorLines) {
    assert.ok(line.includes('.spa-ws'), `unscoped selector: ${line.trim()}`);
  }
  assert.doesNotMatch(
    css,
    /(^|\n)\s*(?:html|body|:root|\*|button|input|textarea|select|a|div|span)\s*[,{]/,
  );

  assert.match(css, /data-theme="light"/);
  assert.match(css, /spa-theme-light/);
  assert.match(css, /data-theme-pref="tavern"/);
  assert.match(css, /--ws-card-bg: var\(--spa-surface/);
  assert.match(css, /--ws-card-border: var\(--spa-border/);
  assert.match(css, /--ws-stage-bg: var\(--spa-surface-2/);
  assert.match(css, /@media \(prefers-color-scheme: light\)/);
  assert.match(
    css,
    /\.spa-root:not\(\[data-theme="dark"\]\):not\(\.spa-theme-dark\) \.spa-ws/,
  );
  assert.match(css, /@media \(max-width: 380px\)/);
  assert.match(css, /@media \(max-width: 330px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /spa-ws-layer-label/);
  assert.match(css, /spa-ws-bottle\.is-selected/);
  assert.match(css, /translateY\(-9px\)/);
  assert.match(css, /aspect-ratio: 1 \/ 1\.95/);
  assert.match(css, /spa-ws-bottle\.is-complete/);
  assert.match(css, /spa-ws-bottle\.is-invalid/);
  assert.match(css, /spa-ws-grid/);
  assert.match(css, /flex-wrap: wrap/);
  assert.match(css, /justify-content: center/);
  assert.match(css, /data-ws-columns="5"/);
  assert.match(css, /flex-basis: calc/);
  assert.match(css, /--ws-gap/);
});

/* ------------------------------------------------------------------ *
 * Headless controller
 * ------------------------------------------------------------------ */

function createFakeDomEnv({ drawerOpen = false } = {}) {
  const originalDocument = globalThis.document;
  const docListeners = new Map();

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

  globalThis.document = documentMock;
  return {
    container: makeEl('div'),
    document: documentMock,
    restore() {
      globalThis.document = originalDocument;
    },
  };
}

function actionTarget(act, disabled = false) {
  const target = {
    dataset: { act },
    disabled,
    closest(selector) {
      if (selector === '[data-act]') return target;
      if (selector === '[data-ws-bottle]') return null;
      return null;
    },
  };
  return target;
}

function bottleTarget(index) {
  const target = {
    dataset: { wsBottle: String(index) },
    disabled: false,
    closest(selector) {
      if (selector === '[data-ws-bottle]') return target;
      if (selector === '[data-act]') return null;
      return null;
    },
  };
  return target;
}

function mountWaterSort(env, initialSave = null, options = {}) {
  let stored = initialSave === null ? null : clone(initialSave);
  const writes = [];
  const toasts = [];
  const sounds = [];
  const backups = [];
  const titles = [];

  const storage = {
    getGameData(id) {
      assert.equal(id, 'watersort');
      if (options.getThrows) throw new Error('storage read failed');
      return stored === null ? null : clone(stored);
    },
    setGameData(id, data, writeOptions = {}) {
      assert.equal(id, 'watersort');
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
    sound: { play: (kind) => sounds.push(kind) },
    toast: (message, kind = 'info') => toasts.push({ message, kind }),
    setHeaderTitle: (title) => titles.push(title),
    getPrefs: () => ({}),
  };

  const instance = watersortGame.mount(ctx);
  const root = env.container.children[0];
  assert.ok(root, 'controller must append its root');

  function key(value, keyOptions = {}) {
    env.document.dispatch('keydown', {
      key: value,
      target: keyOptions.target || { tagName: 'DIV' },
      ctrlKey: Boolean(keyOptions.ctrlKey),
      metaKey: Boolean(keyOptions.metaKey),
      altKey: Boolean(keyOptions.altKey),
      preventDefault() {},
    });
  }

  return {
    instance,
    root,
    getStored: () => (stored === null ? null : clone(stored)),
    writes,
    toasts,
    sounds,
    backups,
    titles,
    tap: (index) => root.dispatch('click', { target: bottleTarget(index) }),
    click: (act, disabled = false) =>
      root.dispatch('click', { target: actionTarget(act, disabled) }),
    key,
  };
}

function fixtureState(overrides = {}) {
  return makeState({
    bottles: [
      [1, 1, 2],
      [2, 2],
      [3, 3, 3],
      [1, 1, 2, 3],
      [],
    ],
    ...overrides,
  });
}

test('controller metadata, fresh mount, title, persistence and listener wiring', () => {
  assert.equal(watersortGame.id, 'watersort');
  assert.equal(watersortGame.name, '倒水瓶');
  assert.equal(watersortGame.icon, '🧪');
  assert.match(watersortGame.subtitle, /色标|无尽/);
  assert.match(watersortGame.engineModuleUrl, /\/games\/watersort\/engine\.js$/);
  assert.equal(typeof watersortGame.validateState, 'function');
  assert.equal(watersortGame.validateState(createInitialWatersortState({ level: 1 })), true);
  assert.equal(watersortGame.validateState({}), false);

  const env = createFakeDomEnv();
  try {
    const view = mountWaterSort(env);
    assert.deepEqual(view.titles, ['倒水瓶']);
    assert.equal(view.root.className, 'spa-ws');
    assert.match(view.instance.__test.getHtml(), /spa-ws-panel/);
    assert.match(view.instance.__test.getHtml(), /data-ws-bottle="0"/);
    assert.equal(view.instance.__test.getSelection(), null);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, false);
    assert.equal(isValidWatersortState(view.getStored()), true);
    assert.equal(view.getStored().level, 1);
    assert.equal(env.document.listenerCount('keydown'), 1);
    assert.ok(view.instance.__test.listenerCount() >= 1);

    view.instance.flush();
    assert.equal(view.writes.length, 2);
    assert.equal(view.writes[1].immediate, true);
    assert.deepEqual(view.getStored(), view.instance.__test.getState());

    view.instance.unmount();
    assert.equal(env.document.listenerCount('keydown'), 0);
    assert.equal(env.container.children.length, 0);
  } finally {
    env.restore();
  }
});

test('controller loads a valid save without rewriting it', () => {
  const env = createFakeDomEnv();
  try {
    const saved = createInitialWatersortState({ level: 6, seed: 1234, assist: true });
    const view = mountWaterSort(env, saved);
    assert.deepEqual(view.titles, ['倒水瓶']);
    assert.equal(view.writes.length, 0);
    const state = view.instance.__test.getState();
    assert.equal(state.level, 6);
    assert.equal(state.assist, true);
    assert.match(view.instance.__test.getHtml(), /is-assist/);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller backs up corrupt saves, warns, and starts a valid run', () => {
  const env = createFakeDomEnv();
  try {
    const corrupt = { ...createInitialWatersortState({ level: 1 }), v: 99 };
    const view = mountWaterSort(env, corrupt);
    assert.deepEqual(view.backups, ['watersort:invalid_save']);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, true);
    assert.equal(isValidWatersortState(view.getStored()), true);
    assert.equal(view.toasts.length, 1);
    assert.match(view.toasts[0].message, /损坏/);
    assert.equal(view.toasts[0].kind, 'warning');

    const noBackup = mountWaterSort(env, corrupt, { backupReturns: false });
    assert.match(noBackup.toasts[0].message, /备份失败/);
    noBackup.instance.unmount();

    const unreadable = mountWaterSort(env, null, { getThrows: true });
    assert.equal(isValidWatersortState(unreadable.getStored()), true);
    unreadable.instance.unmount();

    const unwritable = mountWaterSort(env, corrupt, { setThrows: true });
    assert.equal(unwritable.writes.length, 0);
    assert.ok(unwritable.root);
    unwritable.instance.unmount();
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller selects, lifts, pours, rejects invalid targets and undoes', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountWaterSort(env, fixtureState());
    view.tap(0);
    assert.equal(view.instance.__test.getSelection(), 0);
    assert.match(view.instance.__test.getHtml(), /is-selected/);
    assert.ok(view.sounds.includes('ws_select'));

    view.tap(0);
    assert.equal(view.instance.__test.getSelection(), null);
    assert.doesNotMatch(view.instance.__test.getHtml(), /is-selected/);

    view.tap(0);
    view.tap(4);
    let state = view.instance.__test.getState();
    assert.equal(state.moves, 1);
    assert.deepEqual(state.bottles[0], [1, 1]);
    assert.deepEqual(state.bottles[4], [2]);
    assert.equal(view.instance.__test.getSelection(), null);
    assert.ok(view.sounds.includes('ws_pour'));
    assert.equal(view.getStored().moves, 1);

    view.click('undo');
    state = view.instance.__test.getState();
    assert.equal(state.moves, 0);
    assert.deepEqual(state.bottles[4], []);
    assert.ok(view.sounds.includes('ws_undo'));

    // Color mismatch keeps the source selected so the player can retry.
    view.tap(3);
    view.tap(1);
    assert.equal(view.instance.__test.getSelection(), 3);
    assert.equal(view.instance.__test.getInvalidIndex(), 1);
    assert.match(view.instance.__test.getHtml(), /is-invalid/);
    assert.ok(view.sounds.includes('ws_invalid'));
    assert.deepEqual(view.toasts, [], 'a failed pour is silent and relies on the shake');
    state = view.instance.__test.getState();
    assert.equal(state.moves, 0);

    // A legal retry clears the shake and selection.
    view.tap(4);
    state = view.instance.__test.getState();
    assert.equal(state.moves, 1);
    assert.equal(view.instance.__test.getSelection(), null);
    assert.equal(view.instance.__test.getInvalidIndex(), null);

    view.click('undo');
    // Empty bottle as a source is a soft rejection.
    const beforeMoves = view.instance.__test.getState().moves;
    view.tap(4);
    assert.equal(view.instance.__test.getState().moves, beforeMoves);
    assert.match(view.toasts.at(-1).message, /空瓶不能作为起点/);
    assert.ok(view.sounds.includes('ws_invalid'));

    view.tap(99);
    assert.equal(view.instance.__test.getState().moves, beforeMoves);

    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller wins, shows the banner, sounds complete/win and starts the next level', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountWaterSort(env, makeState({
      bottles: [
        [1, 1, 1, 1],
        [2, 2, 2, 2],
        [3, 3, 3],
        [3],
        [],
      ],
    }));
    view.tap(3);
    view.tap(2);
    const won = view.instance.__test.getState();
    assert.equal(won.status, 'won');
    assert.equal(won.clearedLevels, 1);
    assert.equal(won.bestLevel, 2);
    assert.equal(won.moves, 1);
    assert.ok(view.sounds.includes('ws_pour'));
    assert.ok(view.sounds.includes('ws_complete'));
    assert.ok(view.sounds.includes('ws_win'));
    assert.match(view.instance.__test.getHtml(), /data-overlay="win"/);
    assert.match(view.instance.__test.getHtml(), /下一关/);
    assert.deepEqual(view.toasts, [], 'the win overlay replaces the completion toast');
    assert.equal(view.getStored().status, 'won');

    view.click('next-level');
    const next = view.instance.__test.getState();
    assert.equal(next.level, 2);
    assert.equal(next.status, 'playing');
    assert.equal(next.moves, 0);
    assert.equal(next.bottles.length, 6);
    assert.equal(next.clearedLevels, 1);
    assert.equal(next.bestLevel, 2);
    assert.doesNotMatch(view.instance.__test.getHtml(), /data-overlay="win"/);
    assert.deepEqual(view.toasts, [], 'starting the next level stays quiet');
    assert.equal(view.getStored().level, 2);

    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller undo after a win restores playable state and hides the banner', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountWaterSort(env, makeState({
      bottles: [
        [1, 1, 1, 1],
        [2, 2, 2, 2],
        [3, 3, 3],
        [3],
        [],
      ],
    }));
    view.tap(3);
    view.tap(2);
    assert.equal(view.instance.__test.getState().status, 'won');
    view.click('undo');
    const restored = view.instance.__test.getState();
    assert.equal(restored.status, 'playing');
    assert.equal(restored.moves, 0);
    assert.equal(restored.clearedLevels, 0);
    assert.equal(restored.bestLevel, 1);
    assert.doesNotMatch(view.instance.__test.getHtml(), /data-overlay="win"/);
    assert.ok(view.sounds.includes('ws_undo'));
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller toolbar toggles assist, adds one rescue bottle, restarts and warns on empty undo', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountWaterSort(env, createInitialWatersortState({ level: 3, seed: 9090 }));
    const initial = view.instance.__test.getState();
    assert.equal(initial.bottles.length, 7);

    view.click('assist');
    assert.equal(view.instance.__test.getState().assist, true);
    assert.match(view.instance.__test.getHtml(), /is-assist/);
    assert.equal(view.getStored().assist, true);

    view.click('add-bottle');
    let state = view.instance.__test.getState();
    assert.equal(state.bottles.length, 8);
    assert.equal(state.extraBottleUsed, true);
    assert.equal(state.moves, 0);
    assert.equal(state.undoStack.length, 1);
    assert.deepEqual(state.bottles[7], []);
    assert.match(view.instance.__test.getHtml(), /加瓶已用/);
    assert.ok(view.sounds.includes('ws_select'));
    assert.deepEqual(view.toasts, [], 'adding the rescue bottle is announced by the toolbar');

    view.click('add-bottle');
    state = view.instance.__test.getState();
    assert.equal(state.bottles.length, 8);
    assert.deepEqual(view.toasts, [], 'a second rescue bottle is disabled without a toast');
    assert.ok(view.sounds.includes('ws_invalid'));

    view.click('undo');
    state = view.instance.__test.getState();
    assert.equal(state.bottles.length, 7);
    assert.equal(state.extraBottleUsed, false);
    assert.equal(state.assist, true);

    view.click('undo');
    assert.deepEqual(view.toasts, [], 'an empty undo stack is silent');
    assert.equal(view.instance.__test.getState().moves, 0);

    const solution = generateWatersortLevel(3, 9090).solution;
    view.tap(solution[0].from);
    view.tap(solution[0].to);
    assert.equal(view.instance.__test.getState().moves, 1);

    view.click('restart');
    state = view.instance.__test.getState();
    assert.equal(state.moves, 0);
    assert.equal(state.extraBottleUsed, false);
    assert.equal(state.assist, true);
    assert.deepEqual(state.bottles, initial.bottles);
    assert.deepEqual(state.undoStack, []);
    assert.deepEqual(view.toasts, [], 'restarting the level is silent');
    assert.match(view.instance.__test.getHtml(), /加瓶 ×1/);

    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller keyboard shortcuts handle undo, restart, add, assist, escape and next', () => {
  const env = createFakeDomEnv();
  try {
    const generated = generateWatersortLevel(2, 777);
    const view = mountWaterSort(env, createInitialWatersortState({ level: 2, seed: 777 }));
    view.tap(generated.solution[0].from);
    view.tap(generated.solution[0].to);
    assert.equal(view.instance.__test.getState().moves, 1);

    view.key('z');
    assert.equal(view.instance.__test.getState().moves, 0);
    view.tap(generated.solution[0].from);
    view.tap(generated.solution[0].to);
    view.key('z', { ctrlKey: true });
    assert.equal(view.instance.__test.getState().moves, 0);

    view.key('l');
    assert.equal(view.instance.__test.getState().assist, true);
    view.key('a');
    assert.equal(view.instance.__test.getState().extraBottleUsed, true);
    view.key('r');
    const restarted = view.instance.__test.getState();
    assert.equal(restarted.moves, 0);
    assert.equal(restarted.extraBottleUsed, false);
    assert.equal(restarted.assist, true);

    view.tap(0);
    assert.equal(view.instance.__test.getSelection(), 0);
    view.key('Escape');
    assert.equal(view.instance.__test.getSelection(), null);

    const assistBefore = view.instance.__test.getState().assist;
    view.key('l', { target: { tagName: 'INPUT' } });
    view.key('l', { target: { tagName: 'DIV', isContentEditable: true } });
    assert.equal(view.instance.__test.getState().assist, assistBefore);

    view.key('n');
    assert.equal(view.instance.__test.getState().level, 2);
    view.instance.unmount();
  } finally {
    env.restore();
  }

  const drawerEnv = createFakeDomEnv({ drawerOpen: true });
  try {
    const drawerView = mountWaterSort(drawerEnv, createInitialWatersortState({ level: 1 }));
    drawerView.key('l');
    assert.equal(drawerView.instance.__test.getState().assist, false);
    drawerView.instance.unmount();
  } finally {
    drawerEnv.restore();
  }

  const winEnv = createFakeDomEnv();
  try {
    const winView = mountWaterSort(winEnv, makeState({
      bottles: [
        [1, 1, 1, 1],
        [2, 2, 2, 2],
        [3, 3, 3],
        [3],
        [],
      ],
    }));
    winView.tap(3);
    winView.tap(2);
    assert.equal(winView.instance.__test.getState().status, 'won');
    winView.key('n');
    assert.equal(winView.instance.__test.getState().level, 2);
    winView.instance.unmount();
  } finally {
    winEnv.restore();
  }
});

test('controller pauses, resumes, flushes and removes every listener on unmount', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountWaterSort(env, fixtureState());
    view.tap(0);
    assert.equal(view.instance.__test.getSelection(), 0);

    view.instance.pause();
    assert.equal(view.instance.__test.getSelection(), null);
    assert.equal(view.writes.at(-1).immediate, true);
    const movesBefore = view.instance.__test.getState().moves;
    view.tap(0);
    view.click('assist');
    assert.equal(view.instance.__test.getState().moves, movesBefore);
    assert.equal(view.instance.__test.getState().assist, false);

    view.instance.resume();
    view.tap(0);
    assert.equal(view.instance.__test.getSelection(), 0);
    view.tap(0);

    const writesBeforeSkip = view.writes.length;
    view.instance.unmount({ skipPersist: true });
    assert.equal(view.writes.length, writesBeforeSkip);
    assert.equal(env.document.listenerCount('keydown'), 0);
    assert.equal(env.container.children.length, 0);
  } finally {
    env.restore();
  }

  const flushEnv = createFakeDomEnv();
  try {
    const view = mountWaterSort(flushEnv, fixtureState());
    view.instance.flush();
    assert.equal(view.writes.at(-1).immediate, true);
    view.instance.unmount();
  } finally {
    flushEnv.restore();
  }
});

test('paused input cannot undo or restart and compatibility lifecycle aliases work', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountWaterSort(env, fixtureState());
    view.tap(0);
    view.tap(4);
    const before = view.instance.__test.getState();
    assert.equal(before.moves, 1);
    assert.equal(before.undoStack.length, 1);

    view.instance.onPause();
    assert.equal(view.instance.__test.getSelection(), null);
    view.click('undo');
    view.click('restart');
    view.instance.__test.undo();
    view.instance.__test.restart();
    assert.deepEqual(view.instance.__test.getState(), before, 'paused actions must be ignored');

    view.instance.onResume();
    view.instance.__test.undo();
    assert.equal(view.instance.__test.getState().moves, 0);
    assert.equal(view.instance.__test.getState().undoStack.length, 0);

    view.instance.destroy({ skipPersist: true });
    assert.equal(env.container.children.length, 0);
    assert.equal(env.document.listenerCount('keydown'), 0);
  } finally {
    env.restore();
  }
});

test('controller soft command boundaries and JSON-only persistence', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountWaterSort(env, fixtureState());
    view.instance.__test.dispatch({ type: 'NEXT_LEVEL' });
    assert.match(view.toasts.at(-1).message, /先完成本关/);
    assert.equal(view.instance.__test.getState().level, 1);

    view.instance.__test.dispatch({ type: 'TOGGLE_ASSIST' });
    assert.equal(view.instance.__test.getState().assist, true);
    assert.equal(view.getStored().assist, true);

    view.instance.__test.dispatch({ type: 'ADD_BOTTLE' });
    assert.equal(view.instance.__test.getState().bottles.length, 6);
    const toastsAfterNextBlocked = view.toasts.length;
    view.instance.__test.dispatch({ type: 'ADD_BOTTLE' });
    assert.equal(view.toasts.length, toastsAfterNextBlocked, 'reusing the rescue bottle stays silent');

    view.tap(0);
    view.tap(0);
    view.key('n');
    view.key('Escape');
    view.key('z');
    view.key('u');

    const stored = view.getStored();
    assert.deepEqual(stored, JSON.parse(JSON.stringify(stored)));
    assert.equal(isValidWatersortState(stored), true);
    for (const sound of view.sounds) {
      assert.ok(
        ['ws_select', 'ws_pour', 'ws_complete', 'ws_invalid', 'ws_undo', 'ws_win', 'tap'].includes(
          sound,
        ),
        `unexpected sound ${sound}`,
      );
    }
    view.instance.unmount();
  } finally {
    env.restore();
  }
});
