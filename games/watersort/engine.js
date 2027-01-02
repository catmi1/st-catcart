/**
 * Pure JSON 倒水瓶 (Water Sort Puzzle) engine.
 *
 * The complete game lives in one plain JSON-serializable state object. Every
 * command returns `{ state, events }` and never mutates the input, so saves,
 * undo snapshots and headless stress tests all share one deterministic model.
 *
 * Bottles are arrays of colour ids (1..14) ordered bottom -> top. A colour is
 * never represented by a float or an object: saves stay small and exact.
 *
 * Level generation is a forward deterministic shuffle plus DFS verification:
 *   1. deal every colour unit with a seeded Fisher-Yates shuffle into full
 *      bottles, then append the empty bottles;
 *   2. reject boards that are already solved or not mixed enough;
 *   3. run a depth-first solver under a small fixed node budget; its witness
 *      move list becomes the level's official solution;
 *   4. retry the next deterministic shuffle when verification fails, and fall
 *      back to a trivially solvable board after the attempt budget.
 * Nothing reads the wall clock, so identical seeds and levels always deal
 * identical boards on every device.
 */

export const STATE_VERSION = 1;
export const CAPACITY = 4;
export const EMPTY_BOTTLES = 2;
export const MAX_BOTTLES = 17;
export const MAX_UNDO_HISTORY = 80;
export const MAX_LEVEL = 99999;

/**
 * The final fourteen artisanal potion colours. Hue *and* luminance are split
 * deliberately so adjacent bottles never read as one another; `top` is the
 * luminous meniscus tint and `ink` is the symbol colour for that liquid.
 * CSS mirrors these values in `.spa-ws-c1` ... `.spa-ws-c14`, so the game has
 * no external assets and a save only stores the integer ids.
 */
export const PALETTE = Object.freeze(
  [
    { id: 1, key: 'red', name: '正红', symbol: 'A', hex: '#D62839', top: '#FF7A87', ink: '#FFF7F7' },
    { id: 2, key: 'sapphire', name: '宝蓝', symbol: 'B', hex: '#2E86F0', top: '#8AC2FF', ink: '#F5F9FF' },
    { id: 3, key: 'yellow', name: '明黄', symbol: 'C', hex: '#F2CF35', top: '#FFF2A6', ink: '#2B2100' },
    { id: 4, key: 'forest', name: '森林绿', symbol: 'D', hex: '#187A42', top: '#5FD18D', ink: '#F0FFF5' },
    { id: 5, key: 'amethyst', name: '紫晶', symbol: 'E', hex: '#9647D9', top: '#D19EFF', ink: '#FBF5FF' },
    { id: 6, key: 'orange', name: '橘橙', symbol: 'F', hex: '#F06C1F', top: '#FFB585', ink: '#2E1100' },
    { id: 7, key: 'turquoise', name: '松石青', symbol: 'G', hex: '#18C4D1', top: '#8FF3FA', ink: '#04282B' },
    { id: 8, key: 'rose', name: '玫粉', symbol: 'H', hex: '#E848A8', top: '#FFA6DC', ink: '#FFF5FB' },
    { id: 9, key: 'lime', name: '青柠', symbol: 'I', hex: '#A6D929', top: '#DCF78B', ink: '#1C2B00' },
    { id: 10, key: 'navy', name: '藏青', symbol: 'J', hex: '#22296E', top: '#6770C9', ink: '#EDF0FF' },
    { id: 11, key: 'coffee', name: '咖啡棕', symbol: 'K', hex: '#6E3C1B', top: '#B87B52', ink: '#FFF6ED' },
    { id: 12, key: 'peach', name: '蜜桃', symbol: 'L', hex: '#F7B2A8', top: '#FFE0DB', ink: '#471510' },
    { id: 13, key: 'mint', name: '冰薄荷', symbol: 'M', hex: '#8FF0CF', top: '#D4FFEF', ink: '#073325' },
    { id: 14, key: 'pearl', name: '珍珠白', symbol: 'N', hex: '#E2E8F0', top: '#FFFFFF', ink: '#1E293B' },
  ].map((colour) => Object.freeze(colour)),
);

export const COLOR_COUNT = PALETTE.length;

/** Exact unlock table requested by the cartridge spec. */
const LEVEL_STEPS = Object.freeze([
  { min: 1, colors: 3 },
  { min: 2, colors: 4 },
  { min: 3, colors: 5 },
  { min: 5, colors: 6 },
  { min: 7, colors: 7 },
  { min: 10, colors: 8 },
  { min: 13, colors: 9 },
  { min: 17, colors: 10 },
  { min: 21, colors: 11 },
  { min: 26, colors: 12 },
  { min: 31, colors: 13 },
  { min: 36, colors: 14 },
]);

const VALID_STATUS = new Set(['playing', 'won']);

const POUR_ERROR_MESSAGES = Object.freeze({
  'bad-state': '牌面数据异常，先重开本关',
  'bad-index': '没有这个水瓶',
  'same-bottle': '同一个瓶子不用倒，再点一次可取消选中',
  'empty-source': '空瓶不能作为起点',
  'target-full': '目标瓶已经满了',
  'color-mismatch': '只能倒进空瓶或相同颜色的顶层',
  'not-playing': '本关已通关，点「下一关」继续',
  'no-space': '目标瓶没有空位',
});

/* ------------------------------------------------------------------ *
 * Guards and small helpers
 * ------------------------------------------------------------------ */

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonNegativeInt(value) {
  return Number.isInteger(value) && value >= 0;
}

function isUint32(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function normalizeSeed(seed) {
  if (seed === undefined || seed === null || !Number.isFinite(Number(seed))) {
    return Date.now() >>> 0;
  }
  return Number(seed) >>> 0;
}

export function normalizeLevel(level) {
  const numeric = Math.floor(Number(level));
  if (!Number.isFinite(numeric) || numeric < 1) return 1;
  return Math.min(MAX_LEVEL, numeric);
}

export function getLevelConfig(level) {
  const normalized = normalizeLevel(level);
  let colors = LEVEL_STEPS[0].colors;
  for (const step of LEVEL_STEPS) {
    if (normalized >= step.min) colors = step.colors;
  }
  return {
    level: normalized,
    colors,
    emptyBottles: EMPTY_BOTTLES,
    bottles: colors + EMPTY_BOTTLES,
    capacity: CAPACITY,
    layers: colors * CAPACITY,
  };
}

export function colorInfo(colorId) {
  if (!Number.isInteger(colorId) || colorId < 1 || colorId > COLOR_COUNT) return null;
  return PALETTE[colorId - 1];
}

export function topColor(bottle) {
  if (!Array.isArray(bottle) || bottle.length === 0) return 0;
  return bottle[bottle.length - 1];
}

/** Number of identical layers sitting on top of a bottle, 0 when empty. */
export function topRunLength(bottle) {
  if (!Array.isArray(bottle) || bottle.length === 0) return 0;
  const color = bottle[bottle.length - 1];
  let count = 1;
  for (let i = bottle.length - 2; i >= 0; i -= 1) {
    if (bottle[i] !== color) break;
    count += 1;
  }
  return count;
}

export function isBottleComplete(bottle, capacity = CAPACITY) {
  if (!Array.isArray(bottle) || bottle.length !== capacity || capacity <= 0) return false;
  const color = bottle[0];
  for (let i = 1; i < bottle.length; i += 1) {
    if (bottle[i] !== color) return false;
  }
  return true;
}

/** A board is solved when every bottle is either empty or a full one-colour bottle. */
export function isLevelSolved(bottles, capacity = CAPACITY) {
  if (!Array.isArray(bottles)) return false;
  for (const bottle of bottles) {
    if (!Array.isArray(bottle)) return false;
    if (bottle.length === 0) continue;
    if (!isBottleComplete(bottle, capacity)) return false;
  }
  return true;
}

export function countCompletedBottles(bottles, capacity = CAPACITY) {
  if (!Array.isArray(bottles)) return 0;
  let total = 0;
  for (const bottle of bottles) {
    if (isBottleComplete(bottle, capacity)) total += 1;
  }
  return total;
}

export function describePourError(reason) {
  return POUR_ERROR_MESSAGES[reason] || '这一倒不行，换个瓶子试试';
}

/* ------------------------------------------------------------------ *
 * Deterministic PRNG (mulberry32)
 * ------------------------------------------------------------------ */

export function nextRandom(rngState) {
  const nextState = (rngState + 0x6d2b79f5) >>> 0;
  let t = nextState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return {
    rngState: nextState,
    value: ((t ^ (t >>> 14)) >>> 0) / 4294967296,
  };
}

export function createRng(seed) {
  let state = normalizeSeed(seed);
  return {
    next() {
      const roll = nextRandom(state);
      state = roll.rngState;
      return roll.value;
    },
    get state() {
      return state;
    },
  };
}

function mixSeed(seed, level, attempt) {
  let x = (normalizeSeed(seed) ^ Math.imul(level + 1, 0x9e3779b1)) >>> 0;
  x = (x ^ Math.imul(attempt + 1, 0x85ebca6b)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

export function deriveLevelSeed(seed, level) {
  return mixSeed(seed, normalizeLevel(level), 0);
}

/* ------------------------------------------------------------------ *
 * Deterministic shuffle + DFS verification
 * ------------------------------------------------------------------ */

function analyzeBoard(bottles, capacity = CAPACITY) {
  let mixed = 0;
  let partial = 0;
  let completed = 0;
  let empty = 0;
  for (const bottle of bottles) {
    if (bottle.length === 0) {
      empty += 1;
      continue;
    }
    let isMixed = false;
    for (let i = 1; i < bottle.length; i += 1) {
      if (bottle[i] !== bottle[0]) {
        isMixed = true;
        break;
      }
    }
    if (isMixed) mixed += 1;
    if (isBottleComplete(bottle, capacity)) completed += 1;
    else partial += 1;
  }
  return { mixed, partial, completed, empty };
}

function randomBottles(colors, rng) {
  const units = [];
  for (let color = 1; color <= colors; color += 1) {
    for (let i = 0; i < CAPACITY; i += 1) units.push(color);
  }
  // Fisher-Yates driven by the state-carried PRNG stream: identical seeds and
  // levels always deal identical boards.
  for (let i = units.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng.next() * (i + 1));
    const swap = units[i];
    units[i] = units[j];
    units[j] = swap;
  }
  const bottles = [];
  for (let color = 0; color < colors; color += 1) {
    bottles.push(units.slice(color * CAPACITY, color * CAPACITY + CAPACITY));
  }
  for (let i = 0; i < EMPTY_BOTTLES; i += 1) bottles.push([]);
  return bottles;
}

function isSolvedBoard(bottles, capacity = CAPACITY) {
  return isLevelSolved(bottles, capacity);
}

/**
 * Lightweight depth-first solver used to *verify* generated boards and to
 * produce a replayable solution for tests.
 *
 * Completed (full one-colour) bottles are inert: all four units of that colour
 * already live there, so touching one can only make the board worse. Bottle
 * order does not matter for reachability, so visited states are canonicalised
 * by sorting the bottles. Boards whose search exceeds `maxNodes` are treated as
 * "not verified" and the generator simply deals another board.
 *
 * @returns {{ok:boolean, solution:Array|null, nodes:number, aborted:boolean}}
 */
export function solveWatersort(input, options = {}) {
  const source = Array.isArray(input) ? input : input?.bottles;
  const capacity = Number.isInteger(options.capacity)
    ? options.capacity
    : (Number.isInteger(input?.capacity) ? input.capacity : CAPACITY);
  const maxNodes =
    Number.isInteger(options.maxNodes) && options.maxNodes > 0
      ? options.maxNodes
      : 20000;

  if (!Array.isArray(source) || source.length === 0 || source.length > MAX_BOTTLES) {
    return { ok: false, solution: null, nodes: 0, aborted: false };
  }
  const bottles = [];
  for (const bottle of source) {
    if (!Array.isArray(bottle) || bottle.length > capacity) {
      return { ok: false, solution: null, nodes: 0, aborted: false };
    }
    bottles.push(bottle.slice());
  }

  let remaining = 0;
  for (const bottle of bottles) {
    if (bottle.length > 0 && !isBottleComplete(bottle, capacity)) remaining += 1;
  }

  let nodes = 0;
  let aborted = false;
  const seen = new Set();
  const path = [];
  // Only two bottles change per pour. Keep the other bottle keys across DFS branches.
  const bottleKeys = bottles.map((bottle) => bottle.join(','));

  function search(board, activeCount) {
    if (nodes >= maxNodes) {
      aborted = true;
      return false;
    }
    nodes += 1;
    if (activeCount === 0) return true;

    const key = bottleKeys.slice().sort().join('|');
    if (seen.has(key)) return false;
    seen.add(key);

    const moves = [];
    for (let from = 0; from < board.length; from += 1) {
      const sourceBottle = board[from];
      if (sourceBottle.length === 0) continue;
      if (isBottleComplete(sourceBottle, capacity)) continue;
      const color = sourceBottle[sourceBottle.length - 1];
      const run = topRunLength(sourceBottle);
      const sourceLength = sourceBottle.length;
      for (let to = 0; to < board.length; to += 1) {
        if (to === from) continue;
        const target = board[to];
        const targetLength = target.length;
        if (targetLength >= capacity) continue;
        if (targetLength > 0 && target[targetLength - 1] !== color) continue;
        const amount = Math.min(run, capacity - targetLength);
        if (amount <= 0) continue;
        // Relocating a uniformly-coloured partial bottle to an empty slot can
        // never make progress; skip those pointless shuffles.
        if (targetLength === 0 && run === sourceLength) continue;
        const completes =
          targetLength + amount === capacity &&
          (targetLength === 0 || target.every((layer) => layer === color));
        let score = 0;
        if (completes) score += 100;
        if (targetLength > 0) score += 20;
        if (amount === run) score += 5;
        if (amount === sourceLength) score += 3;
        moves.push({ from, to, amount, score, sourceLength, targetLength });
      }
    }

    moves.sort(
      (a, b) => b.score - a.score || a.from - b.from || a.to - b.to,
    );

    for (const move of moves) {
      const chunk = board[move.from].splice(
        board[move.from].length - move.amount,
        move.amount,
      );
      board[move.to].push(...chunk);

      let nextRemaining = activeCount;
      if (move.sourceLength - move.amount === 0) nextRemaining -= 1;
      if (move.targetLength === 0) {
        // An empty destination becomes an active bottle unless the pour fills
        // it completely (impossible here because a full source run is inert).
        nextRemaining += 1;
      } else if (
        move.targetLength + move.amount === capacity &&
        board[move.to].every((layer) => layer === board[move.to][0])
      ) {
        nextRemaining -= 1;
      }

      const fromKey = bottleKeys[move.from];
      const toKey = bottleKeys[move.to];
      bottleKeys[move.from] = board[move.from].join(',');
      bottleKeys[move.to] = board[move.to].join(',');
      path.push({ from: move.from, to: move.to, count: move.amount });
      if (search(board, nextRemaining)) return true;
      if (aborted) return false;
      path.pop();
      bottleKeys[move.from] = fromKey;
      bottleKeys[move.to] = toKey;

      const back = board[move.to].splice(
        board[move.to].length - move.amount,
        move.amount,
      );
      board[move.from].push(...back);
    }

    return false;
  }

  const ok = search(bottles, remaining);
  return {
    ok,
    solution: ok ? path.map((move) => ({ ...move })) : null,
    nodes,
    aborted,
  };
}

export function isSolvableWatersort(input, options = {}) {
  return solveWatersort(input, options).ok;
}

/**
 * Generates one guaranteed-solvable level.
 *
 * A deterministic shuffle deals the board, then the DFS solver must either
 * prove it solvable within a small node budget or the next shuffle is tried.
 * The solver's move list is the official solution, so a generated board is
 * never handed to the player without a witnessed winning line.
 *
 * @param {number} level 1-based endless level.
 * @param {number} seed  uint32 run seed.
 * @returns {{level:number, seed:number, levelSeed:number, colors:number,
 *   bottles:number[][], solution:Array<{from:number,to:number,count:number}>,
 *   scrambleMoves:number, metrics:object, verified:boolean}}
 */
export function generateWatersortLevel(level, seed = Date.now()) {
  const config = getLevelConfig(level);
  const baseSeed = normalizeSeed(seed);
  const levelSeed = deriveLevelSeed(baseSeed, config.level);
  const rng = createRng(levelSeed);
  const minSolutionMoves = Math.max(5, config.colors * 2);
  // Small deterministic node budgets keep the worst case under 30ms even on a
  // phone: easy boards finish in a few hundred nodes, hard ones are discarded
  // and the next shuffle is tried. No wall-clock cutoff is used, so identical
  // seeds always produce identical boards on every device.
  const maxAttempts = config.colors >= 12 ? 10 : 8;
  const nodeBudget =
    config.colors >= 12 ? 500 : config.colors >= 10 ? 1000 : 2000;

  let best = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const bottles = randomBottles(config.colors, rng);
    if (isSolvedBoard(bottles)) continue;
    const metrics = analyzeBoard(bottles);
    if (metrics.mixed < Math.min(2, config.colors)) continue;

    const verified = solveWatersort(
      { bottles, capacity: CAPACITY },
      { maxNodes: nodeBudget },
    );
    if (!verified.ok) continue;

    const candidate = {
      bottles,
      solution: verified.solution,
      metrics,
      nodes: verified.nodes,
      verified: true,
    };
    if (!best || candidate.solution.length > best.solution.length) best = candidate;
    if (candidate.solution.length >= minSolutionMoves) break;
  }

  if (!best) {
    // Deterministic emergency board: split the first colour across the last
    // empty bottle. Still legal and solvable (one pour puts it back), just
    // easy. The DFS path above virtually always succeeds first.
    const bottles = [];
    for (let color = 1; color <= config.colors; color += 1) {
      bottles.push(new Array(CAPACITY).fill(color));
    }
    for (let i = 0; i < EMPTY_BOTTLES; i += 1) bottles.push([]);
    const emptyIndex = bottles.length - 1;
    const chunk = bottles[0].splice(CAPACITY - 2, 2);
    bottles[emptyIndex].push(...chunk);
    best = {
      bottles,
      solution: [{ from: emptyIndex, to: 0, count: 2 }],
      metrics: analyzeBoard(bottles),
      nodes: 0,
      verified: false,
    };
  }

  return {
    level: config.level,
    seed: baseSeed,
    levelSeed,
    colors: config.colors,
    bottles: best.bottles,
    solution: best.solution.map((move) => ({ ...move })),
    scrambleMoves: best.solution.length,
    metrics: best.metrics,
    verified: best.verified === true,
  };
}

/* ------------------------------------------------------------------ *
 * State creation / validation
 * ------------------------------------------------------------------ */

export function createInitialWatersortState(options = {}) {
  const level = normalizeLevel(options.level ?? 1);
  const seed = normalizeSeed(options.seed);
  const config = getLevelConfig(level);
  const generated = generateWatersortLevel(level, seed);
  const bestLevel =
    isNonNegativeInt(options.bestLevel) && options.bestLevel >= level
      ? options.bestLevel
      : level;
  const clearedLevels = isNonNegativeInt(options.clearedLevels)
    ? options.clearedLevels
    : 0;

  return {
    v: STATE_VERSION,
    level,
    seed: generated.seed,
    levelSeed: generated.levelSeed,
    capacity: config.capacity,
    bottles: generated.bottles,
    moves: 0,
    status: 'playing',
    assist: options.assist === true,
    bestLevel,
    clearedLevels,
    extraBottleUsed: false,
    undoStack: [],
  };
}

function inspectBottles(bottles, capacity = CAPACITY) {
  if (!Array.isArray(bottles)) return null;
  if (bottles.length < 3 || bottles.length > MAX_BOTTLES) return null;
  const counts = new Array(COLOR_COUNT + 1).fill(0);
  for (const bottle of bottles) {
    if (!Array.isArray(bottle) || bottle.length > capacity) return null;
    for (const color of bottle) {
      if (!Number.isInteger(color) || color < 1 || color > COLOR_COUNT) return null;
      counts[color] += 1;
    }
  }
  let colors = 0;
  for (let color = 1; color <= COLOR_COUNT; color += 1) {
    if (counts[color] === 0) continue;
    if (counts[color] !== capacity) return null;
    colors = color;
  }
  // Colours must be the prefix 1..colors: strict saves are cheap to check and
  // let the renderer assume a compact 1..N palette.
  for (let color = 1; color <= colors; color += 1) {
    if (counts[color] !== capacity) return null;
  }
  if (colors < 1) return null;
  return { colors, counts };
}

function hasLevelBottleCount(bottles, colors, extraBottleUsed) {
  const expected = colors + EMPTY_BOTTLES + (extraBottleUsed ? 1 : 0);
  return Array.isArray(bottles) && bottles.length === expected;
}

function isValidBottleSetForLevel(bottles, colors, extraBottleUsed, capacity = CAPACITY) {
  const info = inspectBottles(bottles, capacity);
  if (!info || info.colors !== colors) return false;
  return hasLevelBottleCount(bottles, colors, extraBottleUsed);
}

function isValidSnapshot(snapshot, levelColors, level) {
  if (!isPlainObject(snapshot)) return false;
  if (!isNonNegativeInt(snapshot.moves)) return false;
  if (!VALID_STATUS.has(snapshot.status)) return false;
  if (typeof snapshot.extraBottleUsed !== 'boolean') return false;
  if (!isNonNegativeInt(snapshot.clearedLevels)) return false;
  if (!isNonNegativeInt(snapshot.bestLevel)) return false;
  if (Number.isInteger(level) && snapshot.bestLevel < level) return false;
  if (snapshot.clearedLevels > snapshot.bestLevel) return false;
  if (!isValidBottleSetForLevel(
    snapshot.bottles,
    levelColors,
    snapshot.extraBottleUsed,
  )) {
    return false;
  }
  const solved = isLevelSolved(snapshot.bottles);
  if (snapshot.status === 'won' && !solved) return false;
  if (snapshot.status === 'playing' && solved) return false;
  return true;
}

export function isValidWatersortState(raw) {
  if (!isPlainObject(raw)) return false;
  if (raw.v !== STATE_VERSION) return false;
  if (!Number.isInteger(raw.level) || raw.level < 1 || raw.level > MAX_LEVEL) return false;
  if (raw.capacity !== CAPACITY) return false;
  if (!isUint32(raw.seed)) return false;
  if (!isUint32(raw.levelSeed)) return false;
  if (!isNonNegativeInt(raw.moves)) return false;
  if (!VALID_STATUS.has(raw.status)) return false;
  if (typeof raw.assist !== 'boolean') return false;
  if (!isNonNegativeInt(raw.bestLevel) || raw.bestLevel < raw.level) return false;
  if (!isNonNegativeInt(raw.clearedLevels)) return false;
  if (raw.clearedLevels > raw.bestLevel) return false;
  if (typeof raw.extraBottleUsed !== 'boolean') return false;
  if (raw.usedUndo !== undefined && typeof raw.usedUndo !== 'boolean') return false;
  if (raw.winReported !== undefined && typeof raw.winReported !== 'boolean') return false;
  if (!Array.isArray(raw.undoStack) || raw.undoStack.length > MAX_UNDO_HISTORY) {
    return false;
  }

  const config = getLevelConfig(raw.level);
  if (!isValidBottleSetForLevel(
    raw.bottles,
    config.colors,
    raw.extraBottleUsed,
  )) {
    return false;
  }

  const solved = isLevelSolved(raw.bottles);
  if (raw.status === 'won' && !solved) return false;
  if (raw.status === 'playing' && solved) return false;

  for (const snapshot of raw.undoStack) {
    if (!isValidSnapshot(snapshot, config.colors, raw.level)) return false;
    if (snapshot.moves > raw.moves) return false;
    if (snapshot.bestLevel > raw.bestLevel) return false;
    if (snapshot.clearedLevels > raw.clearedLevels) return false;
  }
  return true;
}

/* ------------------------------------------------------------------ *
 * Rules / command dispatch
 * ------------------------------------------------------------------ */

/** Returns `{ ok, reason, count, color }` for a prospective pour. */
export function getPourInfo(state, from, to) {
  if (!isPlainObject(state) || !Array.isArray(state.bottles)) {
    return { ok: false, reason: 'bad-state', count: 0, color: 0 };
  }
  if (state.status !== 'playing') {
    return { ok: false, reason: 'not-playing', count: 0, color: 0 };
  }
  const bottleCount = state.bottles.length;
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < 0 ||
    from >= bottleCount ||
    to >= bottleCount
  ) {
    return { ok: false, reason: 'bad-index', count: 0, color: 0 };
  }
  if (from === to) {
    return { ok: false, reason: 'same-bottle', count: 0, color: 0 };
  }
  const source = state.bottles[from];
  const target = state.bottles[to];
  if (!Array.isArray(source) || !Array.isArray(target)) {
    return { ok: false, reason: 'bad-state', count: 0, color: 0 };
  }
  if (source.length === 0) {
    return { ok: false, reason: 'empty-source', count: 0, color: 0 };
  }
  const capacity = state.capacity || CAPACITY;
  if (isBottleComplete(source, capacity)) {
    return {
      ok: false,
      reason: 'source-complete',
      count: 0,
      color: source[source.length - 1],
    };
  }
  if (target.length >= capacity) {
    return { ok: false, reason: 'target-full', count: 0, color: 0 };
  }
  const color = source[source.length - 1];
  if (target.length > 0 && target[target.length - 1] !== color) {
    return { ok: false, reason: 'color-mismatch', count: 0, color };
  }
  const count = Math.min(topRunLength(source), capacity - target.length);
  if (count <= 0) return { ok: false, reason: 'no-space', count: 0, color };
  return { ok: true, reason: null, count, color };
}

export function canPour(state, from, to) {
  return getPourInfo(state, from, to).ok;
}

export function hasAnyLegalPour(state) {
  if (!isPlainObject(state) || state.status !== 'playing' || !Array.isArray(state.bottles)) {
    return false;
  }
  const count = state.bottles.length;
  for (let from = 0; from < count; from += 1) {
    for (let to = 0; to < count; to += 1) {
      if (from !== to && getPourInfo(state, from, to).ok) return true;
    }
  }
  return false;
}

export function isWatersortStuck(state) {
  return isPlainObject(state) && state.status === 'playing' && !hasAnyLegalPour(state);
}

function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

function snapshotOf(state) {
  return {
    bottles: state.bottles.map((bottle) => bottle.slice()),
    moves: state.moves,
    status: state.status,
    extraBottleUsed: state.extraBottleUsed,
    clearedLevels: state.clearedLevels,
    bestLevel: state.bestLevel,
  };
}

function pushSnapshot(state, next) {
  next.undoStack.push(snapshotOf(state));
  if (next.undoStack.length > MAX_UNDO_HISTORY) {
    next.undoStack.splice(0, next.undoStack.length - MAX_UNDO_HISTORY);
  }
}

function dispatchPour(state, command) {
  const from = Number(command.from);
  const to = Number(command.to);
  const info = getPourInfo(state, from, to);
  if (!info.ok) {
    return {
      state,
      events: [{ type: 'INVALID_POUR', from, to, reason: info.reason }],
    };
  }

  const next = cloneState(state);
  pushSnapshot(state, next);

  const moved = next.bottles[from].splice(
    next.bottles[from].length - info.count,
    info.count,
  );
  next.bottles[to].push(...moved);
  next.moves += 1;

  const completed = isBottleComplete(next.bottles[to], next.capacity);
  const events = [
    {
      type: 'POURED',
      from,
      to,
      color: info.color,
      count: info.count,
      sourceLeft: next.bottles[from].length,
      targetHeight: next.bottles[to].length,
      completed,
    },
  ];
  if (completed) {
    events.push({ type: 'BOTTLE_COMPLETE', bottle: to, color: info.color });
  }

  if (isLevelSolved(next.bottles, next.capacity)) {
    next.status = 'won';
    next.winReported = true;
    next.clearedLevels = Math.max(next.clearedLevels, next.level);
    next.bestLevel = Math.max(next.bestLevel, next.level + 1);
    events.push({
      type: 'WON',
      level: next.level,
      moves: next.moves,
      clearedLevels: next.clearedLevels,
      bestLevel: next.bestLevel,
    });
  }

  return { state: next, events };
}

function dispatchUndo(state) {
  if (!Array.isArray(state.undoStack) || state.undoStack.length === 0) {
    return { state, events: [{ type: 'UNDO_EMPTY' }] };
  }
  const next = cloneState(state);
  const previous = next.undoStack.pop();
  next.bottles = previous.bottles.map((bottle) => bottle.slice());
  next.moves = previous.moves;
  next.status = previous.status;
  next.extraBottleUsed = previous.extraBottleUsed;
  next.clearedLevels = previous.clearedLevels;
  next.bestLevel = previous.bestLevel;
  next.usedUndo = true;
  return {
    state: next,
    events: [{ type: 'UNDONE', remainingUndos: next.undoStack.length }],
  };
}

function dispatchAddBottle(state) {
  if (state.status !== 'playing') {
    return {
      state,
      events: [{ type: 'ADD_BOTTLE_BLOCKED', reason: 'not-playing' }],
    };
  }
  if (state.extraBottleUsed) {
    return {
      state,
      events: [{ type: 'EXTRA_BOTTLE_ALREADY_USED' }],
    };
  }
  const next = cloneState(state);
  pushSnapshot(state, next);
  next.bottles.push([]);
  next.extraBottleUsed = true;
  return {
    state: next,
    events: [
      {
        type: 'EXTRA_BOTTLE_ADDED',
        index: next.bottles.length - 1,
        bottleCount: next.bottles.length,
      },
    ],
  };
}

function dispatchRestart(state) {
  const fresh = createInitialWatersortState({
    seed: state.seed,
    level: state.level,
    assist: state.assist,
    bestLevel: state.bestLevel,
    clearedLevels: state.clearedLevels,
  });
  return {
    state: fresh,
    events: [{ type: 'LEVEL_RESTARTED', level: fresh.level }],
  };
}

function dispatchResetProgress(state, command = {}) {
  const nextSeed =
    command.seed !== undefined
      ? normalizeSeed(command.seed)
      : ((state.seed + 0x9e3779b1) >>> 0);
  const fresh = createInitialWatersortState({
    seed: nextSeed,
    level: 1,
    assist: state.assist,
    bestLevel: Math.max(1, state.bestLevel),
    clearedLevels: state.clearedLevels,
  });
  return {
    state: fresh,
    events: [
      {
        type: 'PROGRESS_RESET',
        level: fresh.level,
        previousLevel: state.level,
      },
    ],
  };
}

function dispatchNextLevel(state) {
  if (state.status !== 'won') {
    return { state, events: [{ type: 'NEXT_BLOCKED', reason: 'not-won' }] };
  }
  if (state.level >= MAX_LEVEL) {
    return { state, events: [{ type: 'NEXT_BLOCKED', reason: 'max-level' }] };
  }
  const level = state.level + 1;
  const fresh = createInitialWatersortState({
    seed: state.seed,
    level,
    assist: state.assist,
    bestLevel: Math.max(state.bestLevel, level),
    clearedLevels: state.clearedLevels,
  });
  return {
    state: fresh,
    events: [
      {
        type: 'LEVEL_STARTED',
        level: fresh.level,
        colors: getLevelConfig(fresh.level).colors,
        bottleCount: fresh.bottles.length,
      },
    ],
  };
}

function dispatchToggleAssist(state) {
  const next = cloneState(state);
  next.assist = !next.assist;
  return {
    state: next,
    events: [{ type: 'ASSIST_TOGGLED', assist: next.assist }],
  };
}

export function dispatchWatersortCommand(state, command) {
  if (!state || typeof state !== 'object') {
    throw new Error('Invalid watersort state');
  }
  if (!command || typeof command !== 'object' || typeof command.type !== 'string') {
    throw new Error('Invalid watersort command');
  }

  switch (command.type) {
    case 'POUR':
      return dispatchPour(state, command);
    case 'UNDO':
      return dispatchUndo(state);
    case 'ADD_BOTTLE':
      return dispatchAddBottle(state);
    case 'RESTART_LEVEL':
      return dispatchRestart(state);
    case 'RESET_PROGRESS':
      return dispatchResetProgress(state, command);
    case 'NEXT_LEVEL':
      return dispatchNextLevel(state);
    case 'TOGGLE_ASSIST':
      return dispatchToggleAssist(state);
    default:
      throw new Error(`Unknown watersort command: ${command.type}`);
  }
}
