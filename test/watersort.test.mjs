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
  isWatersortStuck,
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
  renderHud,
  renderMarkup,
  renderToolbar,
  shelfLayoutForBottleCount,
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

const FINAL_PALETTE = [
  ['正红', 'A', '#D62839', '#FF7A87', '#FFF7F7'],
  ['宝蓝', 'B', '#2E86F0', '#8AC2FF', '#F5F9FF'],
  ['明黄', 'C', '#F2CF35', '#FFF2A6', '#2B2100'],
  ['森林绿', 'D', '#187A42', '#5FD18D', '#F0FFF5'],
  ['紫晶', 'E', '#9647D9', '#D19EFF', '#FBF5FF'],
  ['橘橙', 'F', '#F06C1F', '#FFB585', '#2E1100'],
  ['松石青', 'G', '#18C4D1', '#8FF3FA', '#04282B'],
  ['玫粉', 'H', '#E848A8', '#FFA6DC', '#FFF5FB'],
  ['青柠', 'I', '#A6D929', '#DCF78B', '#1C2B00'],
  ['藏青', 'J', '#22296E', '#6770C9', '#EDF0FF'],
  ['咖啡棕', 'K', '#6E3C1B', '#B87B52', '#FFF6ED'],
  ['蜜桃', 'L', '#F7B2A8', '#FFE0DB', '#471510'],
  ['冰薄荷', 'M', '#8FF0CF', '#D4FFEF', '#073325'],
  ['珍珠白', 'N', '#E2E8F0', '#FFFFFF', '#1E293B'],
];

test('palette exposes the final 14-colour potion matrix with distinct hues', () => {
  assert.equal(PALETTE.length, 14);
  assert.equal(COLOR_COUNT, 14);
  assert.equal(COLOR_SYMBOL_HINTS.length, 14);

  const ids = new Set();
  const keys = new Set();
  const hexes = new Set();
  const symbols = new Set();
  const names = new Set();

  for (const [index, color] of PALETTE.entries()) {
    const [name, symbol, hex, top, ink] = FINAL_PALETTE[index];
    assert.equal(color.id, index + 1);
    assert.equal(color.name, name);
    assert.equal(color.symbol, symbol);
    assert.equal(color.hex, hex);
    assert.equal(color.top, top);
    assert.equal(color.ink, ink);
    assert.equal(Number.isInteger(color.id), true);
    assert.equal(ids.has(color.id), false);
    assert.equal(keys.has(color.key), false);
    assert.equal(hexes.has(color.hex.toLowerCase()), false);
    assert.equal(symbols.has(color.symbol), false);
    assert.equal(names.has(color.name), false);
    assert.match(color.hex, /^#[0-9a-f]{6}$/i);
    assert.match(color.top, /^#[0-9a-f]{6}$/i);
    assert.match(color.ink, /^#[0-9a-f]{6}$/i);
    assert.match(color.symbol, /^[A-N]$/);
    assert.ok(color.name.length >= 2);
    // Ink stays legible as the swatch glyph on its own liquid.
    const swatchRatio = contrastRatio(color.hex, color.ink);
    assert.ok(
      swatchRatio >= 3.2,
      `${color.name} swatch contrast ${swatchRatio.toFixed(2)} < 3.2`,
    );
    ids.add(color.id);
    keys.add(color.key);
    hexes.add(color.hex.toLowerCase());
    symbols.add(color.symbol);
    names.add(color.name);
    assert.deepEqual(colorInfo(color.id), color);
  }
  // The in-game A-N badge is a smoked charcoal pill with cream text, so every
  // liquid colour keeps identical 17:1 contrast.
  assert.ok(contrastRatio('#101014', '#FDF8EE') >= 10);
  assert.deepEqual(
    [...ids].sort((a, b) => a - b),
    Array.from({ length: 14 }, (_, i) => i + 1),
  );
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
  assert.equal(columnsForBottleCount(7), 4);
  assert.equal(columnsForBottleCount(10), 5);
  assert.equal(columnsForBottleCount(11), 6);
  assert.equal(columnsForBottleCount(13), 5);
  assert.equal(columnsForBottleCount(16), 6);
  assert.equal(columnsForBottleCount(0), 1);
  assert.equal(COLOR_SYMBOL_HINTS, 'ABCDEFGHIJKLMN');
});

test('shelf tiers stay balanced, capped at six vials and cover the 17-bottle ceiling', () => {
  const expected = new Map([
    [5, [5]],
    [6, [6]],
    [7, [4, 3]],
    [8, [4, 4]],
    [9, [5, 4]],
    [10, [5, 5]],
    [11, [6, 5]],
    [12, [6, 6]],
    [13, [5, 4, 4]],
    [14, [5, 5, 4]],
    [15, [6, 5, 4]],
    [16, [6, 6, 4]],
    [17, [6, 6, 5]],
  ]);
  for (const [count, rows] of expected) {
    assert.deepEqual(shelfLayoutForBottleCount(count), rows, `layout for ${count}`);
    assert.equal(rows.reduce((sum, size) => sum + size, 0), count);
    assert.ok(rows.every((size) => size >= 1 && size <= 6));
    assert.equal(
      shelfLayoutForBottleCount(count).length,
      count <= 6 ? 1 : count <= 12 ? 2 : 3,
    );
    assert.equal(columnsForBottleCount(count), Math.max(...rows));
  }
  for (let count = 1; count <= 17; count += 1) {
    const rows = shelfLayoutForBottleCount(count);
    assert.equal(rows.reduce((sum, size) => sum + size, 0), count);
    assert.ok(rows.every((size) => size <= 6), `row cap at ${count}`);
    // No tier may be more than one vial shorter than the one above it.
    for (let i = 1; i < rows.length; i += 1) {
      assert.ok(
        rows[i - 1] - rows[i] <= 1 || count >= 13,
        `tier ${i} of ${count} is too lopsided`,
      );
    }
  }
  assert.deepEqual(shelfLayoutForBottleCount(0), [1]);
  assert.deepEqual(shelfLayoutForBottleCount(18), [6, 6, 6]);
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
  assert.equal(capped.nodes, 1, 'stop searching all siblings at the node budget');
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

test('markup renders the slim 4-cell HUD, four retro keys and layered shelves', () => {
  const state = createInitialWatersortState({ level: 3, seed: 6060 });
  assert.equal(state.bottles.length, 7);
  const html = renderMarkup(state, { selection: 0, invalidIndex: 1 });
  assert.match(html, /class="spa-ws-panel/);
  assert.match(html, /data-ws-level="3"/);
  assert.match(html, /data-ws-status="playing"/);
  assert.equal((html.match(/data-ws-bottle=/g) || []).length, state.bottles.length);
  assert.equal((html.match(/data-ws-layer=/g) || []).length, 20);
  assert.match(html, /is-selected/);
  assert.match(html, /is-invalid/);
  assert.match(html, /data-ws-columns="4"/);
  assert.match(html, /style="--ws-cols:4"/);
  assert.match(html, /data-ws-rows="2"/);
  assert.match(html, /data-ws-row-sizes="4,4"/);
  assert.match(html, /spa-ws-bottle-spacer/);
  assert.equal(
    (html.match(/spa-ws-shelf-ledge/g) || []).length,
    2,
    'one physical ledge per bottle tier',
  );
  assert.equal(
    (html.match(/data-ws-row-size=/g) || []).length,
    2,
  );

  // Row 1: exactly four HUD cells in the requested order, no extra meta line.
  const hud = renderHud(state);
  assert.equal((hud.match(/data-role=/g) || []).length, 4);
  assert.match(hud, /data-role="level">Lv 3</);
  assert.match(hud, /data-role="cleared">0\/5</);
  assert.match(hud, /data-role="moves">0</);
  assert.match(hud, /data-role="best">Lv 3</);
  assert.ok(hud.indexOf('关卡') < hud.indexOf('归色'));
  assert.ok(hud.indexOf('归色') < hud.indexOf('步数'));
  assert.ok(hud.indexOf('步数') < hud.indexOf('最高'));
  assert.doesNotMatch(html, /spa-ws-meta/);
  assert.doesNotMatch(html, /第 3 关 · 5 色/);

  // Row 2: undo is literally two characters, never a step count.
  assert.match(html, /<span>撤回<\/span>/);
  assert.doesNotMatch(html, /撤回 \(/);
  const undoableHtml = renderMarkup({ ...state, undoStack: [{}, {}] });
  assert.match(undoableHtml, /<span>撤回<\/span>/, 'the undo label never appends a step count');
  assert.doesNotMatch(undoableHtml, /撤回 \(2\)/);
  const toolbar = renderToolbar(state);
  const spentToolbar = renderToolbar({ ...state, extraBottleUsed: true });
  assert.match(toolbar, /加瓶 ×1/);
  assert.match(spentToolbar, /加瓶已用/);
  assert.match(spentToolbar, /data-act="add-bottle"[^>]*disabled/);
  assert.match(html, /重置/);
  assert.match(html, /重开/);
  assert.match(html, /色标 关/);
  assert.match(toolbar, /class="spa-ws-actions spa-dock"/);
  assert.match(toolbar, /class="spa-key spa-ws-btn" data-act="reset-progress"/);
  assert.match(toolbar, /class="spa-key spa-ws-btn" data-act="restart"/);
  assert.match(toolbar, /class="spa-key spa-ws-btn spa-ws-assist-btn/);
  assert.match(toolbar, /class="spa-key spa-ws-btn spa-ws-add-btn is-soft/);
  assert.ok(
    toolbar.indexOf('data-act="reset-progress"') < toolbar.indexOf('data-act="restart"') &&
      toolbar.indexOf('data-act="restart"') < toolbar.indexOf('data-act="assist"') &&
      toolbar.indexOf('data-act="assist"') < toolbar.indexOf('data-act="add-bottle"') &&
      toolbar.indexOf('data-act="add-bottle"') < toolbar.indexOf('data-act="undo"'),
    'left reset/restart/assist, right rescue-bottle/undo with undo last',
  );
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /点瓶选起，再点同色顶层或空瓶倒入/);
  assert.doesNotMatch(html, /is-assist/);
  assert.doesNotMatch(html, /data-overlay="win"/);

  const assistHtml = renderMarkup({ ...state, assist: true }, { selection: null });
  assert.match(assistHtml, /spa-ws-panel is-assist/);
  assert.match(assistHtml, /色标 开/);
  assert.match(assistHtml, /aria-pressed="true"/);
  assert.doesNotMatch(assistHtml, /is-selected/);

  // No old clutter: no fluorescent star, no empty plus, no bottom numbering.
  assert.doesNotMatch(html, /★/);
  assert.doesNotMatch(html, /＋/);
  assert.doesNotMatch(html, /spa-ws-bottle-star|spa-ws-bottle-num/);
  assert.equal(
    (html.match(/aria-label="第 /g) || []).length,
    state.bottles.length,
    'every bottle keeps a full accessible label',
  );

  assert.equal(renderMarkup(null), '');
  assert.equal(renderMarkup({}), '');
});

test('empty, partial, sealed and layer-fusion classes are exact', () => {
  const complete = renderBottle([1, 1, 1, 1], 0);
  assert.match(complete, /is-complete/);
  assert.match(complete, /data-ws-complete="true"/);
  assert.match(complete, /spa-ws-bottle-cork/);
  assert.match(complete, /aria-label="第 1 瓶，4 层/);
  assert.match(complete, /已完成/);
  assert.doesNotMatch(complete, /★|spa-ws-bottle-num|spa-ws-bottle-star/);
  assert.equal((complete.match(/is-surface/g) || []).length, 1);
  assert.equal(
    (complete.match(/has-seam/g) || []).length,
    0,
    'four identical layers must fuse into one continuous body',
  );

  const empty = renderBottle([], 3);
  assert.match(empty, /is-empty/);
  assert.match(empty, /空瓶/);
  assert.match(empty, /data-ws-height="0"/);
  assert.doesNotMatch(empty, /spa-ws-bottle-cork/, 'empty bottles carry no cork');
  assert.doesNotMatch(empty, /spa-ws-layer/);
  assert.doesNotMatch(empty, /＋/);

  const mixed = renderBottle([1, 1, 2], 2, { selection: 2 });
  assert.match(mixed, /is-selected/);
  assert.match(mixed, /spa-ws-c1/);
  assert.match(mixed, /spa-ws-c2/);
  assert.equal((mixed.match(/spa-ws-layer-label/g) || []).length, 3);
  // 1|1 fuse; only the 2 -> 1 boundary owns a seam, and only layer 2 is the surface.
  assert.equal((mixed.match(/has-seam/g) || []).length, 1);
  assert.equal((mixed.match(/is-surface/g) || []).length, 1);
  assert.match(mixed, /spa-ws-bottle-caret/);
  assert.doesNotMatch(mixed, /spa-ws-bottle-cork/);
  assert.equal(colorClass(7), 'spa-ws-c7');
  assert.match(bottleAriaLabel([1, 1, 2], 0), /正红A×2、宝蓝B/);
  assert.match(bottleAriaLabel([], 9), /第 10 瓶，空瓶/);
});

test('the win overlay is a gold-bordered apothecary card with a crimson CTA', () => {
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
  assert.match(html, /spa-ws-win-card/);
  assert.match(html, /第 1 关 · 归色完成！/);
  assert.match(html, /1 步 · 3 色全部封口/);
  assert.match(html, /下一关 · 4 色 6 瓶/);
  const final = renderMarkup({ ...won, level: MAX_LEVEL });
  assert.doesNotMatch(final, /data-act="next-level"/);
  assert.match(final, /重玩本关/);
  assert.match(html, /spa-btn-primary/);
  assert.match(html, /is-complete/);
  assert.doesNotMatch(html, /累计通关/);
});

/* ------------------------------------------------------------------ *
 * CSS contract
 * ------------------------------------------------------------------ */

test('watersort.css is scoped, self-contained and ships the final 14-colour matrix', () => {
  const css = fs.readFileSync(
    new URL('../games/watersort/styles/watersort.css', import.meta.url),
    'utf8',
  );
  const lower = css.toLowerCase();
  assert.match(css, /\.spa-ws\b/);
  assert.doesNotMatch(css, /@import/i);
  assert.doesNotMatch(css, /url\(/i);
  assert.doesNotMatch(css, /https?:\/\//i);

  for (let id = 1; id <= 14; id += 1) {
    assert.match(css, new RegExp(`\\.spa-ws-c${id}\\s*\\{`), `missing .spa-ws-c${id}`);
  }
  for (const color of PALETTE) {
    assert.ok(lower.includes(color.hex.toLowerCase()), `CSS must contain ${color.hex}`);
    assert.ok(lower.includes(color.top.toLowerCase()), `CSS must contain top ${color.top}`);
    assert.ok(lower.includes(color.ink.toLowerCase()), `CSS must contain ink ${color.ink}`);
    const block = css.match(new RegExp(`\\.spa-ws-c${color.id}\\s*\\{([^}]*)\\}`));
    assert.ok(block, `missing colour block ${color.id}`);
    assert.match(block[1], /--ws-layer-color:/);
    assert.match(block[1], /--ws-layer-top:/);
    assert.match(block[1], /--ws-layer-ink:/);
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

  /* ---- four skins: dark G3, classic light, tavern dark, tavern light ----- */
  assert.match(css, /data-theme="light"/);
  assert.match(css, /spa-theme-light/);
  assert.match(css, /data-theme-pref="tavern"/);
  assert.match(css, /--ws-card-bg: var\(--spa-surface/);
  assert.match(css, /--ws-card-border: var\(--spa-border/);
  assert.match(css, /--ws-stage-bg: #16151a/);
  assert.match(css, /--ws-stage-bg: #d1cec2/);
  assert.match(css, /--ws-stage-bg: var\(--spa-bg/);
  assert.match(css, /@media \(prefers-color-scheme: light\)/);
  assert.match(
    css,
    /\.spa-root:not\(\[data-theme="dark"\]\):not\(\.spa-theme-dark\):not\(\[data-theme-pref="tavern"\]\) \.spa-ws/,
  );
  assert.match(css, /\[data-theme-pref="tavern"\]\[data-theme="dark"\]/);
  assert.match(css, /\[data-theme-pref="tavern"\]\[data-theme="light"\]/);
  assert.match(css, /\[data-theme-pref="tavern"\]\.spa-theme-dark/);
  assert.match(css, /\[data-theme-pref="tavern"\]\.spa-theme-light/);

  /* ---- HARD RULE: exactly two glass-outline states ----------------------- */
  assert.match(css, /--ws-glass-rim: #c9beab/);
  assert.match(css, /--ws-glass-rim: #494b45/);
  assert.match(css, /--ws-glass-sel-rim: #f3d589/);
  assert.match(css, /--ws-glass-sel-rim: #b22e46/);
  const normalRim = css.match(/border:\s*2px solid var\(--ws-glass-rim\)/g) || [];
  const selectedRim =
    css.match(/border-color:\s*var\(--ws-glass-sel-rim\)/g) || [];
  assert.equal(normalRim.length, 2, 'neck + tube share one normal rim');
  assert.equal(selectedRim.length, 2, 'neck + tube share one selected rim');
  assert.doesNotMatch(css, /dashed/);
  assert.doesNotMatch(css, /--ws-glass-empty-rim/);
  assert.doesNotMatch(css, /\.spa-ws-bottle\.is-empty\s+\.spa-ws-bottle-glass/);
  assert.doesNotMatch(css, /\.spa-ws-bottle\.is-empty\s+\.spa-ws-bottle-neck/);
  const completeBlocks = [
    ...css.matchAll(/\.spa-ws-bottle\.is-complete[^{]*\{([^}]*)\}/g),
  ].map((match) => match[1]);
  assert.ok(completeBlocks.length >= 1, 'completed state must exist');
  for (const block of completeBlocks) {
    assert.doesNotMatch(
      block,
      /border(-color)?\s*:/,
      'a corked full bottle must never recolour its glass rim',
    );
  }
  assert.match(completeBlocks.join('\n'), /opacity:\s*1/);
  assert.match(css, /\.spa-ws-bottle\.is-complete \.spa-ws-bottle-cork/);
  assert.match(css, /spa-ws-bottle\.is-selected/);
  assert.match(css, /translateY\(-11px\)/);
  assert.match(css, /\.spa-ws-bottle-caret/);
  assert.match(css, /border-top: 5\.5px solid var\(--ws-glass-sel-rim\)/);

  /* ---- slender rolled-lip vial, one shine, cork stopper ------------------ */
  assert.match(css, /\.spa-ws-bottle-neck/);
  assert.match(css, /width: 114%/);
  assert.match(css, /aspect-ratio: 1 \/ 2\.35/);
  assert.match(css, /\.spa-ws-glass-shine/);
  assert.doesNotMatch(css, /spa-ws-layer-gloss/);
  assert.doesNotMatch(css, /spa-ws-bottle-star/);
  assert.doesNotMatch(css, /spa-ws-bottle-num/);
  assert.doesNotMatch(css, /content:\s*["'](?:＋|★)["']/);
  assert.match(css, /\.spa-ws-bottle-cork::after/);

  /* ---- shelf tiers, fused liquid and assist badges ----------------------- */
  assert.match(css, /\.spa-ws-grid/);
  assert.match(css, /--ws-cols/);
  assert.match(css, /width: calc\(/);
  assert.match(css, /\.spa-ws-shelf-row/);
  assert.match(css, /\.spa-ws-shelf-ledge/);
  const stageRule = css.match(/\.spa-ws-stage\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(stageRule, /border:\s*1px solid var\(--spa-key-border\)/, 'stage frame matches the 1px cartridge line');
  assert.match(stageRule, /border-radius:\s*8px/);
  assert.doesNotMatch(stageRule, /border:\s*2px/);
  assert.match(css, /justify-content: center/);
  assert.match(css, /padding: 26px 6px 12px/);
  const stagePaddings = [
    ...css.matchAll(/\.spa-ws-stage\s*\{([^}]*)\}/g),
  ].flatMap((match) =>
    [...match[1].matchAll(/padding:\s*([\d.]+)px/g)].map((m) => Number(m[1])),
  );
  assert.ok(stagePaddings.length >= 4, 'base + every responsive stage padding');
  assert.ok(
    stagePaddings.every((top) => top >= 24),
    `stage padding-top must stay >= 24px, got ${stagePaddings.join(',')}`,
  );
  assert.match(css, /\.spa-ws-bottle\.is-selected \.spa-ws-bottle-caret\s*\{[^}]*display: block/);
  assert.match(css, /\.spa-ws-layer\.has-seam/);
  assert.match(css, /\.spa-ws-layer\.is-surface::before/);
  assert.match(css, /--ws-layer-top/);
  const layerRule = css.match(/\.spa-ws-layer\s*\{([^}]*)\}/);
  assert.ok(layerRule, 'base layer rule');
  assert.doesNotMatch(layerRule[1], /border-top|box-shadow/, 'no per-layer fake strips');
  assert.match(css, /\.spa-ws-panel\.is-assist \.spa-ws-layer-label/);
  assert.match(css, /spa-ws-layer-label/);

  /* ---- victory card, shake and reduced motion --------------------------- */
  const winCard = css.match(/\.spa-ws-win-card\s*\{([^}]*)\}/);
  assert.ok(winCard, 'win card rule');
  assert.match(winCard[1], /border:\s*2px solid var\(--ws-gold\)/);
  assert.match(css, /\.spa-ws-win-title[\s\S]{0,120}color: var\(--ws-gold\)/);
  assert.match(css, /\.spa-ws-next[\s\S]{0,200}background: var\(--ws-accent\)/);
  assert.doesNotMatch(css, /--spa-good|#4ade80|#22c55e/i);
  assert.match(css, /spa-ws-bottle\.is-invalid/);
  assert.match(css, /@keyframes spa-ws-shake/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media \(max-width: 380px\)/);
  assert.match(css, /@media \(max-width: 340px\)/);
  assert.match(css, /@media \(max-height: 690px\)/);
  assert.match(css, /@media \(max-height: 600px\)/);
  assert.match(css, /animation: none/);

  /* ---- 4H二审 regressions ---------------------------------------------- */
  // 1. Colour-assist hover must outrank .spa-btn:hover and keep its crimson
  //    background, so a light-skin white label never lands on grey.
  const assistHoverBlocks = [
    ...css.matchAll(
      /\.spa-root \.spa-ws \.spa-ws-assist-btn\.is-on:hover:not\(:disabled\)[^{]*\{([^}]*)\}/g,
    ),
  ].map((match) => match[1]);
  assert.ok(assistHoverBlocks.length >= 1, 'assist hover lock exists');
  assert.match(
    assistHoverBlocks.join('\n'),
    /background:\s*var\(--spa-accent\)/,
    'assist hover keeps the native crimson accent background',
  );
  assert.match(
    assistHoverBlocks.join('\n'),
    /color:\s*var\(--spa-accent-fg\)/,
    'assist hover keeps the white accent label',
  );

  // 2. Reduced motion flattens only unselected bottles; a selected vial keeps
  //    its -11px lift even while hovered.
  const reduceBlock =
    css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(reduceBlock, /\.spa-ws-bottle:not\(\.is-selected\):hover/);
  assert.match(reduceBlock, /\.spa-ws-bottle:not\(\.is-selected\):active/);
  assert.doesNotMatch(reduceBlock, /\.spa-ws-bottle\.is-selected:hover/);
  assert.match(reduceBlock, /\.spa-ws-bottle\.is-selected\s*\{[^}]*translateY\(-11px\)/);

  // 3. Auto light carries the same 0.72 glass shine as explicit light.
  const autoLightBlock =
    css.match(
      /@media \(prefers-color-scheme: light\)\s*\{([\s\S]*?)\n\}/,
    )?.[1] || '';
  assert.match(autoLightBlock, /\.spa-ws-glass-shine/);
  assert.match(autoLightBlock, /rgba\(255, 255, 255, 0\.72\)/);

  // 4. <=340px six-per-row vials: 39px cap + 6px gap leaves 264px inside 340px
  //    and the 114% rolled lip overhang (39 * 7% = 2.73px per side, 5.46px
  //    between neighbours) stays below the 6px gap, so lips never touch.
  const narrow340 = css.match(/@media \(max-width: 340px\)\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  const cap340 = Number(narrow340.match(/\.spa-ws-bottle,\s*\.spa-ws-bottle-spacer\s*\{[^}]*max-width:\s*(\d+)px/)?.[1]);
  assert.equal(cap340, 39, `340px bottle cap should be 39px, got ${cap340}`);
  assert.match(narrow340, /--ws-row-gap:\s*6px/, '340px row gap is 6px');
  const gap340 = Number(narrow340.match(/--ws-row-gap:\s*(\d+)px/)?.[1]);
  assert.ok(cap340 * 0.07 * 2 < gap340, '340px lip overhang stays inside the gap');

  // 5. <=380px keeps 44px vials with a 7px gap: 6*44 + 5*7 = 299px and the
  //    6.16px neighbour lip overhang stays below 7px.
  const narrow380 = css.match(/@media \(max-width: 380px\)\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(narrow380, /--ws-row-gap:\s*7px/, '380px row gap is 7px');
  const cap380 = Number(narrow380.match(/\.spa-ws-bottle,\s*\.spa-ws-bottle-spacer\s*\{[^}]*max-width:\s*(\d+)px/)?.[1]);
  assert.equal(cap380, 44, `380px bottle cap should be 44px, got ${cap380}`);
  const gap380 = Number(narrow380.match(/--ws-row-gap:\s*(\d+)px/)?.[1]);
  assert.ok(cap380 * 0.07 * 2 < gap380, '380px lip overhang stays inside the gap');

  // 6. Short screens (<=690px tall) also use 39px vials and a 6px row gap so
  //    the lips clear each other in the three-tier shelf layout.
  const short690 = css.match(/@media \(max-height: 690px\)\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(short690, /--ws-row-gap:\s*6px/, 'short-screen row gap is 6px');
  const cap690 = Number(short690.match(/\.spa-ws-bottle,\s*\.spa-ws-bottle-spacer\s*\{[^}]*max-width:\s*(\d+)px/)?.[1]);
  assert.equal(cap690, 39, `<=690px-tall bottle cap should be 39px, got ${cap690}`);
  const gap690 = Number(short690.match(/--ws-row-gap:\s*(\d+)px/)?.[1]);
  assert.ok(cap690 * 0.07 * 2 < gap690, 'short-screen lip overhang stays inside the gap');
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
    blank: () =>
      root.dispatch('click', {
        target: {
          dataset: {},
          closest() {
            return null;
          },
        },
      }),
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

    // A non-pourable open target switches selection in ONE tap, Spider-style:
    // no shake, no toast and no old-source lock.
    view.tap(3);
    view.tap(1);
    assert.equal(view.instance.__test.getSelection(), 1, 'selection follows the new bottle');
    assert.equal(view.instance.__test.getInvalidIndex(), null, 'no invalid shake is kept');
    assert.doesNotMatch(view.instance.__test.getHtml(), /is-invalid/);
    assert.deepEqual(view.toasts, [], 'a switch is silent');
    state = view.instance.__test.getState();
    assert.equal(state.moves, 0);

    // The switched source can pour legally into the empty bottle right away.
    view.tap(4);
    state = view.instance.__test.getState();
    assert.equal(state.moves, 1);
    assert.equal(view.instance.__test.getSelection(), null);
    assert.equal(view.instance.__test.getInvalidIndex(), null);

    view.click('undo');
    // Tapping blank stage/shelf chrome drops the lifted vial immediately.
    view.tap(0);
    assert.equal(view.instance.__test.getSelection(), 0);
    view.blank();
    assert.equal(view.instance.__test.getSelection(), null);
    assert.equal(view.instance.__test.getState().moves, 0);
    assert.equal(view.instance.__test.getInvalidIndex(), null);
    assert.equal(view.sounds.at(-1), 'tap', 'blank tap gives a soft pickup-down cue');

    view.click('undo');
    // Empty bottle as a source is a silent shake: no banner, just the cue.
    const beforeMoves = view.instance.__test.getState().moves;
    const toastsBefore = view.toasts.length;
    view.tap(4);
    assert.equal(view.instance.__test.getState().moves, beforeMoves);
    assert.equal(view.toasts.length, toastsBefore, 'an empty-source tap stays silent');
    assert.equal(view.instance.__test.getInvalidIndex(), 4);
    assert.match(view.instance.__test.getHtml(), /is-invalid/);
    assert.ok(view.sounds.includes('ws_invalid'));

    view.tap(99);
    assert.equal(view.instance.__test.getState().moves, beforeMoves);

    view.instance.unmount();

    // Tapping a sealed (complete) bottle cancels instead of switching to it.
    const sealed = mountWaterSort(env, makeState({
      bottles: [
        [1, 1, 1, 1],
        [2, 2, 3, 3],
        [2, 2, 3, 3],
        [],
        [],
      ],
    }));
    sealed.tap(1);
    assert.equal(sealed.instance.__test.getSelection(), 1);
    sealed.tap(0);
    assert.equal(sealed.instance.__test.getSelection(), null, 'sealed bottle clears the pick');
    assert.equal(sealed.sounds.at(-1), 'tap');
    assert.equal(sealed.instance.__test.getState().moves, 0);
    sealed.instance.unmount();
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

test('#09/#10: watersort blocks duplicate win after undo and keeps usedUndo across reload', () => {
  const env = createFakeDomEnv();
  try {
    // Almost-solved board: level 1 expects 3 colors + 2 empty = 5 bottles
    const almostSolved = makeState({
      level: 1,
      seed: 314,
      bottles: [
        [1, 1, 1],
        [1],
        [2, 2, 2, 2],
        [3, 3, 3, 3],
        [],
      ],
    });
    let stored = clone(almostSolved);
    const events = [];
    const makeCtx = () => ({
      container: env.container,
      storage: {
        getGameData: () => clone(stored),
        setGameData: (_id, d) => { stored = clone(d); },
      },
      sound: { play() {} },
      toast() {},
      getPrefs: () => ({}),
      onGameEvent: (ev) => events.push(ev),
    });

    // Pour 1->4 (non-winning move into empty bottle), undo, then reload
    const inst1 = watersortGame.mount(makeCtx());
    inst1.__test.dispatch({ type: 'POUR', from: 1, to: 4 });
    inst1.__test.dispatch({ type: 'UNDO' });
    assert.equal(inst1.__test.getState().usedUndo, true);
    inst1.unmount();

    // Reload from saved state and complete the level -> perfect MUST be false
    assert.equal(isValidWatersortState(stored), true);
    const inst2 = watersortGame.mount(makeCtx());
    inst2.__test.dispatch({ type: 'POUR', from: 1, to: 0 });
    assert.equal(inst2.__test.getState().status, 'won');
    assert.equal(events.length, 1);
    assert.equal(events[0].perfect, false);

    // #09: Undo after win and re-win must NOT emit duplicate win event
    inst2.__test.dispatch({ type: 'UNDO' });
    assert.equal(inst2.__test.getState().status, 'playing');
    inst2.__test.dispatch({ type: 'POUR', from: 1, to: 0 });
    assert.equal(inst2.__test.getState().status, 'won');
    assert.equal(events.length, 1);
    inst2.unmount();
  } finally {
    env.restore();
  }
});

test('v0.13.2.2 audit fix: watersort reports clearedLevels so replaying Lv.1 cannot inflate records', async () => {
  const { createDefaultRecords, recordGameResult } = await import('../shell/records.js');
  const env = createFakeDomEnv();
  const events = [];
  try {
    const almostSolved = makeState({
      level: 1,
      seed: 315,
      bottles: [
        [1, 1, 1],
        [1],
        [2, 2, 2, 2],
        [3, 3, 3, 3],
        [],
      ],
    });
    let stored = clone(almostSolved);
    const inst = watersortGame.mount({
      container: env.container,
      storage: {
        getGameData: () => clone(stored),
        setGameData: (_id, d) => { stored = clone(d); },
      },
      sound: { play() {} },
      toast() {},
      getPrefs: () => ({}),
      onGameEvent: (ev) => events.push(ev),
    });
    inst.__test.dispatch({ type: 'POUR', from: 1, to: 0 });
    assert.equal(events.length, 1);
    assert.equal(events[0].clearedLevels, 1, 'WON event must carry state.clearedLevels');

    const rec = createDefaultRecords();
    recordGameResult(rec, events[0]);
    recordGameResult(rec, events[0]); // Simulate replaying Lv.1 and winning again
    assert.equal(rec.games.watersort.clearedLevels, 1, 'replaying Lv.1 must not inflate clearedLevels');
    inst.unmount();
  } finally {
    env.restore();
  }
});

test('v0.13.8.2 adding or undoing the rescue bottle never shifts existing bottles or changes shelf rows/columns', () => {
  const levelsToCheck = [1, 2, 3, 5, 7, 10, 13, 17, 21, 26, 31, 36];
  for (const lv of levelsToCheck) {
    const before = createInitialWatersortState({ level: lv, seed: 20261228 });
    const added = dispatchWatersortCommand(before, { type: 'ADD_BOTTLE' }).state;
    const htmlBefore = renderMarkup(before);
    const htmlAfter = renderMarkup(added);

    const colsBefore = htmlBefore.match(/data-ws-columns="(\d+)"/)?.[1];
    const colsAfter = htmlAfter.match(/data-ws-columns="(\d+)"/)?.[1];
    const rowsBefore = htmlBefore.match(/data-ws-rows="(\d+)"/)?.[1];
    const rowsAfter = htmlAfter.match(/data-ws-rows="(\d+)"/)?.[1];
    const sizesBefore = htmlBefore.match(/data-ws-row-sizes="([^"]+)"/)?.[1];
    const sizesAfter = htmlAfter.match(/data-ws-row-sizes="([^"]+)"/)?.[1];

    assert.equal(colsBefore, colsAfter, `Lv.${lv}: columns must stay identical after ADD_BOTTLE`);
    assert.equal(rowsBefore, rowsAfter, `Lv.${lv}: row count must stay identical after ADD_BOTTLE`);
    assert.equal(sizesBefore, sizesAfter, `Lv.${lv}: shelf row sizes must stay identical after ADD_BOTTLE`);
    assert.equal((htmlBefore.match(/spa-ws-bottle-spacer/g) || []).length, 1, `Lv.${lv}: reserves 1 trailing spacer before ADD_BOTTLE`);
    assert.equal((htmlAfter.match(/spa-ws-bottle-spacer/g) || []).length, 0, `Lv.${lv}: extra bottle fills spacer cleanly`);
  }
});

test('RESET_PROGRESS returns to Lv.1 with fresh board while preserving assist and records', () => {
  const state = createInitialWatersortState({
    level: 12,
    seed: 20261231,
    assist: true,
    bestLevel: 15,
    clearedLevels: 14,
  });
  const added = dispatchWatersortCommand(state, { type: 'ADD_BOTTLE' }).state;
  const reset = dispatchWatersortCommand(added, { type: 'RESET_PROGRESS', seed: 987654 });
  assert.deepEqual(reset.events, [{ type: 'PROGRESS_RESET', level: 1, previousLevel: 12 }]);
  assert.equal(reset.state.level, 1);
  assert.equal(reset.state.seed, 987654);
  assert.equal(reset.state.moves, 0);
  assert.equal(reset.state.status, 'playing');
  assert.equal(reset.state.assist, true);
  assert.equal(reset.state.bestLevel, 15);
  assert.equal(reset.state.clearedLevels, 14);
  assert.equal(reset.state.extraBottleUsed, false);
  assert.deepEqual(reset.state.undoStack, []);
  assert.equal(reset.state.bottles.length, 5);
  assert.equal(isValidWatersortState(reset.state), true);

  // Default seed derivation stays deterministic and differs from prior seed
  const resetDefault = dispatchWatersortCommand(state, { type: 'RESET_PROGRESS' });
  assert.equal(resetDefault.state.level, 1);
  assert.notEqual(resetDefault.state.seed, state.seed);
  assert.equal(isValidWatersortState(resetDefault.state), true);
});

test('controller reset button enforces two-step confirmation and safely resets to Lv.1', () => {
  const env = createFakeDomEnv();
  try {
    const saved = createInitialWatersortState({
      level: 8,
      seed: 445566,
      assist: true,
      bestLevel: 10,
      clearedLevels: 9,
    });
    const view = mountWaterSort(env, saved);

    // 1. First tap opens confirmation overlay; progress is untouched
    view.tap(0);
    assert.equal(view.instance.__test.getSelection(), 0);
    view.click('reset-progress');
    assert.equal(view.instance.__test.isConfirmResetOpen(), true);
    assert.equal(view.instance.__test.getSelection(), null);
    assert.equal(view.instance.__test.getState().level, 8);
    assert.match(view.instance.__test.getHtml(), /data-overlay="confirm-reset"/);
    assert.match(view.instance.__test.getHtml(), /从第 1 关重新开始？/);
    assert.match(view.instance.__test.getHtml(), /当前第 8 关进度将清零（保留最高纪录 Lv 10）/);

    // 2. While dialog is open, bottle taps and shortcuts (except Escape) are blocked
    view.tap(0);
    assert.equal(view.instance.__test.getSelection(), null);
    view.key('a');
    assert.equal(view.instance.__test.getState().extraBottleUsed, false);
    view.key('r');
    assert.equal(view.instance.__test.getState().level, 8);

    // 3. Cancel button closes overlay without resetting
    view.click('cancel-reset');
    assert.equal(view.instance.__test.isConfirmResetOpen(), false);
    assert.doesNotMatch(view.instance.__test.getHtml(), /data-overlay="confirm-reset"/);
    assert.equal(view.instance.__test.getState().level, 8);

    // 4. Escape and backdrop click also cancel cleanly
    view.click('reset-progress');
    assert.equal(view.instance.__test.isConfirmResetOpen(), true);
    view.key('Escape');
    assert.equal(view.instance.__test.isConfirmResetOpen(), false);
    assert.equal(view.instance.__test.getState().level, 8);

    view.click('reset-progress');
    view.root.dispatch('click', {
      target: {
        dataset: { overlay: 'confirm-reset' },
        closest() { return null; },
      },
    });
    assert.equal(view.instance.__test.isConfirmResetOpen(), false);
    assert.equal(view.instance.__test.getState().level, 8);

    // 5. Confirming resets to Lv.1, persists immediately, and keeps bestLevel/clearedLevels/assist
    view.click('reset-progress');
    view.click('confirm-reset');
    assert.equal(view.instance.__test.isConfirmResetOpen(), false);
    assert.doesNotMatch(view.instance.__test.getHtml(), /data-overlay="confirm-reset"/);
    const after = view.instance.__test.getState();
    assert.equal(after.level, 1);
    assert.equal(after.moves, 0);
    assert.equal(after.status, 'playing');
    assert.equal(after.assist, true);
    assert.equal(after.bestLevel, 10);
    assert.equal(after.clearedLevels, 9);
    assert.equal(after.bottles.length, 5);
    assert.equal(view.getStored().level, 1);
    assert.equal(view.getStored().bestLevel, 10);
    assert.equal(view.writes.at(-1).immediate, true);

    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('v0.13.18.92 audit fixes: cross-reload win dedup, stuck detection, sealed source lock, and undo snapshot bounds', () => {
  // 1. Sealed/complete bottle cannot be poured out
  const sealed = createInitialWatersortState({ seed: 1, level: 1 });
  sealed.bottles = [[1, 1, 1, 1], [2, 2, 3, 3], [3, 3, 2, 2], [], []];
  assert.equal(getPourInfo(sealed, 0, 3).ok, false);
  assert.equal(getPourInfo(sealed, 0, 3).reason, 'source-complete');

  // 2. Undo snapshot with bestLevel < current level must fail validation
  const badHist = createInitialWatersortState({ seed: 1, level: 2 });
  badHist.undoStack = [{
    bottles: badHist.bottles.map((b) => b.slice()),
    moves: 0,
    status: 'playing',
    extraBottleUsed: false,
    clearedLevels: 0,
    bestLevel: 0,
  }];
  assert.equal(isValidWatersortState(badHist), false);

  // 3. Reproducible Lv.5 seed 6 stuck position is detected
  let stuck = createInitialWatersortState({ seed: 6, level: 5 });
  for (const [f, t] of [[4, 7], [3, 7], [3, 4], [7, 8], [6, 7], [1, 7], [1, 8]]) {
    stuck = dispatchWatersortCommand(stuck, { type: 'POUR', from: f - 1, to: t - 1 }).state;
  }
  assert.equal(isWatersortStuck(stuck), true, 'Lv.5 seed 6 sequence must be flagged as stuck');

  // 4. Win -> undo -> reload -> re-win must only emit game_result once
  const env = createFakeDomEnv();
  try {
    const events = [];
    const oneMove = createInitialWatersortState({ seed: 9, level: 1 });
    oneMove.bottles = [[1, 1, 1], [1], [2, 2, 2, 2], [3, 3, 3, 3], []];
    let saved = clone(oneMove);
    const makeMount = () => watersortGame.mount({
      container: env.container,
      storage: {
        getGameData: () => clone(saved),
        setGameData: (_, v) => { saved = clone(v); },
      },
      sound: { play() {} },
      toast() {},
      onGameEvent: (e) => events.push(e),
    });
    const inst1 = makeMount();
    inst1.__test.dispatch({ type: 'POUR', from: 1, to: 0 });
    assert.equal(events.length, 1);
    inst1.__test.dispatch({ type: 'UNDO' });
    inst1.unmount();

    const inst2 = makeMount();
    inst2.__test.dispatch({ type: 'POUR', from: 1, to: 0 });
    assert.equal(events.length, 1, 're-winning after undo + reload must not double-report win');
    inst2.unmount();
  } finally {
    env.restore();
  }
});
