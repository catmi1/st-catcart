/**
 * Pure JSON Minesweeper engine (无猜扫雷).
 *
 * Every command returns `{ state, events }` and never mutates the input.
 * The board is generated lazily on the first dig so the clicked cell and its
 * neighbours are always guaranteed safe, and the same seed always produces the
 * same no-guess board.
 */

const query = new URL(import.meta.url).search;
const {
  computeMinesweeperAdjacency,
  generateNoGuessBoard,
} = await import(new URL(`./solver.js${query}`, import.meta.url).href);

export const CELL_HIDDEN = 0;
export const CELL_REVEALED = 1;
export const CELL_FLAGGED = 2;

export const MAX_ELAPSED_MS = 24 * 60 * 60 * 1000;

export const DIFFICULTIES = Object.freeze({
  beginner: Object.freeze({
    id: 'beginner',
    name: '初级',
    label: '9×9 · 10雷',
    rows: 9,
    cols: 9,
    mines: 10,
  }),
  intermediate: Object.freeze({
    id: 'intermediate',
    name: '中级',
    label: '16×16 · 40雷',
    rows: 16,
    cols: 16,
    mines: 40,
  }),
  expert: Object.freeze({
    id: 'expert',
    name: '高级',
    label: '16×30 · 99雷',
    rows: 30,
    cols: 16,
    mines: 99,
  }),
  master: Object.freeze({
    id: 'master',
    name: '大师',
    label: '18×32 · 128雷',
    rows: 32,
    cols: 18,
    mines: 128,
  }),
  hell: Object.freeze({
    id: 'hell',
    name: '地狱',
    label: '20×36 · 168雷',
    rows: 36,
    cols: 20,
    mines: 168,
  }),
  nightmare: Object.freeze({
    id: 'nightmare',
    name: '噩梦',
    label: '22×40 · 212雷',
    rows: 40,
    cols: 22,
    mines: 212,
  }),
});

export const DIFFICULTY_IDS = Object.freeze(Object.keys(DIFFICULTIES));

const STATE_VERSION = 1;
const VALID_STATUS = new Set(['ready', 'playing', 'won', 'lost']);
const VALID_MODES = new Set(['dig', 'flag']);
const BEST_TIME_KEYS = DIFFICULTY_IDS;
const EMPTY_BEST_TIMES = Object.freeze({
  beginner: null,
  intermediate: null,
  expert: null,
  master: null,
  hell: null,
  nightmare: null,
});

const neighborCache = new Map();

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonNegativeInt(value) {
  return Number.isInteger(value) && value >= 0;
}

function normalizeSeed(seed) {
  if (seed === undefined || seed === null || !Number.isFinite(Number(seed))) {
    return Date.now() >>> 0;
  }
  return Number(seed) >>> 0;
}

/**
 * Normalize a persisted bestTimes map onto every known difficulty. Legacy
 * saves may carry retired keys (for example the former `portrait` difficulty):
 * unknown keys are ignored, while `master` / `hell` / `nightmare` default to
 * `null` and every surviving record is kept.
 */
export function normalizeBestTimes(raw) {
  const result = {};
  for (const id of BEST_TIME_KEYS) {
    const value = raw && typeof raw === 'object' ? raw[id] : null;
    result[id] = Number.isInteger(value) && value >= 0 ? value : null;
  }
  return result;
}

function getDifficulty(id) {
  if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(DIFFICULTIES, id)) {
    return DIFFICULTIES[id];
  }
  return DIFFICULTIES.beginner;
}

function neighborsOf(index, rows, cols) {
  const key = `${rows}x${cols}`;
  let list = neighborCache.get(key);
  if (!list) {
    list = new Array(rows * cols);
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const cell = row * cols + col;
        const neighbors = [];
        for (let dr = -1; dr <= 1; dr += 1) {
          for (let dc = -1; dc <= 1; dc += 1) {
            if (dr === 0 && dc === 0) continue;
            const nr = row + dr;
            const nc = col + dc;
            if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
              neighbors.push(nr * cols + nc);
            }
          }
        }
        list[cell] = neighbors;
      }
    }
    neighborCache.set(key, list);
  }
  return list[index];
}

function cloneState(state) {
  if (typeof structuredClone === 'function') {
    return structuredClone(state);
  }
  return JSON.parse(JSON.stringify(state));
}

function countStates(cellState) {
  let revealedCount = 0;
  let flagCount = 0;
  for (const value of cellState) {
    if (value === CELL_REVEALED) revealedCount += 1;
    else if (value === CELL_FLAGGED) flagCount += 1;
  }
  return { revealedCount, flagCount };
}

function createReadyState({ difficulty = 'beginner', seed, mode = 'dig', bestTimes } = {}) {
  const preset = getDifficulty(difficulty);
  const n = preset.rows * preset.cols;
  return {
    v: STATE_VERSION,
    difficulty: preset.id,
    rows: preset.rows,
    cols: preset.cols,
    mines: preset.mines,
    status: 'ready',
    mode: VALID_MODES.has(mode) ? mode : 'dig',
    mineMask: new Array(n).fill(0),
    adj: new Array(n).fill(0),
    cellState: new Array(n).fill(CELL_HIDDEN),
    revealedCount: 0,
    flagCount: 0,
    explodedIndex: null,
    elapsedMs: 0,
    rngState: normalizeSeed(seed),
    bestTimes:
      bestTimes === undefined
        ? { ...EMPTY_BEST_TIMES }
        : normalizeBestTimes(bestTimes),
  };
}

/**
 * Create a fresh ready-to-play state. Accepts either an options object
 * (`{ difficulty, seed, mode, bestTimes }`) or a difficulty id / seed for
 * convenient headless testing.
 */
export function createInitialMinesweeperState(options = {}) {
  if (typeof options === 'string') return createReadyState({ difficulty: options });
  if (typeof options === 'number') return createReadyState({ seed: options });
  if (!isPlainObject(options)) return createReadyState();
  return createReadyState({
    difficulty: options.difficulty,
    seed: options.seed,
    mode: options.mode,
    bestTimes: options.bestTimes,
  });
}

function revealMines(next) {
  for (let i = 0; i < next.cellState.length; i += 1) {
    if (next.mineMask[i] !== 1) continue;
    if (next.cellState[i] === CELL_REVEALED) continue;
    if (next.cellState[i] === CELL_FLAGGED) next.flagCount -= 1;
    next.cellState[i] = CELL_REVEALED;
    next.revealedCount += 1;
  }
}

function finishLost(next, explodedIndex) {
  next.status = 'lost';
  next.explodedIndex = explodedIndex;
  if (next.cellState[explodedIndex] === CELL_FLAGGED) next.flagCount -= 1;
  if (next.cellState[explodedIndex] !== CELL_REVEALED) next.revealedCount += 1;
  next.cellState[explodedIndex] = CELL_REVEALED;
  revealMines(next);
}

function finishWon(next) {
  next.status = 'won';
  next.explodedIndex = null;
  for (let i = 0; i < next.cellState.length; i += 1) {
    if (next.mineMask[i] !== 1) continue;
    if (next.cellState[i] !== CELL_FLAGGED) {
      next.cellState[i] = CELL_FLAGGED;
      next.flagCount += 1;
    }
  }
  const seconds = Math.max(0, Math.floor(next.elapsedMs / 1000));
  const previous = next.bestTimes?.[next.difficulty];
  if (
    previous === null ||
    previous === undefined ||
    !Number.isInteger(previous) ||
    seconds < previous
  ) {
    next.bestTimes = { ...next.bestTimes, [next.difficulty]: seconds };
  }
}

/**
 * Reveal a safe cell and flood-fill every connected zero. Flagged cells are
 * never touched. Returns the list of newly revealed indices.
 */
function revealSafeWithFlood(next, startIndex) {
  const n = next.cellState.length;
  if (
    startIndex < 0 ||
    startIndex >= n ||
    next.cellState[startIndex] === CELL_REVEALED ||
    next.cellState[startIndex] === CELL_FLAGGED ||
    next.mineMask[startIndex] === 1
  ) {
    return [];
  }
  const opened = [];
  const queue = [];
  next.cellState[startIndex] = CELL_REVEALED;
  next.revealedCount += 1;
  opened.push(startIndex);
  if (next.adj[startIndex] === 0) queue.push(startIndex);

  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    for (const neighbor of neighborsOf(current, next.rows, next.cols)) {
      if (next.cellState[neighbor] !== CELL_HIDDEN) continue;
      if (next.mineMask[neighbor] === 1) continue;
      next.cellState[neighbor] = CELL_REVEALED;
      next.revealedCount += 1;
      opened.push(neighbor);
      if (next.adj[neighbor] === 0) queue.push(neighbor);
    }
  }
  return opened;
}

function finishCommand(next, events) {
  if (next.status === 'playing') {
    const n = next.rows * next.cols;
    let safeRevealed = 0;
    for (let i = 0; i < n; i += 1) {
      if (next.cellState[i] === CELL_REVEALED && next.mineMask[i] === 0) {
        safeRevealed += 1;
      }
    }
    if (safeRevealed === n - next.mines) {
      finishWon(next);
      events.push({
        type: 'WON',
        elapsedMs: next.elapsedMs,
        bestTime: next.bestTimes[next.difficulty],
      });
    }
  }
  return { state: next, events };
}

function dispatchTap(state, command, { forceReveal = false } = {}) {
  const index = command.index;
  if (!Number.isInteger(index) || index < 0 || index >= state.cellState.length) {
    return { state, events: [{ type: 'INVALID_INDEX', index }] };
  }
  if (state.status === 'won' || state.status === 'lost') {
    return { state, events: [{ type: 'GAME_ENDED' }] };
  }

  const cell = state.cellState[index];

  if (cell === CELL_REVEALED) {
    if (state.adj[index] <= 0) {
      return { state, events: [{ type: 'CHORD_NOOP', index }] };
    }
    let flaggedCount = 0;
    const hiddenNeighbors = [];
    for (const neighbor of neighborsOf(index, state.rows, state.cols)) {
      if (state.cellState[neighbor] === CELL_FLAGGED) flaggedCount += 1;
      else if (state.cellState[neighbor] === CELL_HIDDEN) hiddenNeighbors.push(neighbor);
    }
    if (flaggedCount !== state.adj[index] || hiddenNeighbors.length === 0) {
      return { state, events: [{ type: 'CHORD_NOOP', index }] };
    }

    const next = cloneState(state);
    const openedIndices = [];
    let hitMine = false;
    let explodedIndex = null;

    for (const neighbor of hiddenNeighbors) {
      if (next.cellState[neighbor] !== CELL_HIDDEN) continue;
      if (next.mineMask[neighbor] === 1) {
        hitMine = true;
        if (explodedIndex === null) explodedIndex = neighbor;
        continue;
      }
      openedIndices.push(...revealSafeWithFlood(next, neighbor));
    }

    if (hitMine) {
      finishLost(next, explodedIndex);
      return {
        state: next,
        events: [
          {
            type: 'CHORDED',
            openedIndices,
            hitMine: true,
            explodedIndex,
          },
          { type: 'EXPLODED', index: explodedIndex },
        ],
      };
    }

    const events = [{ type: 'CHORDED', openedIndices, hitMine: false }];
    return finishCommand(next, events);
  }

  if (state.mode === 'flag' && !forceReveal) {
    return dispatchToggleFlag(state, index);
  }

  if (cell === CELL_FLAGGED) {
    return { state, events: [{ type: 'FLAGGED_PROTECTED', index }] };
  }

  let next = cloneState(state);
  let firstClick = false;
  if (next.status === 'ready') {
    const generated = generateNoGuessBoard(
      next.rows,
      next.cols,
      next.mines,
      index,
      next.rngState,
    );
    next.mineMask = generated.mineMask;
    next.adj = generated.adj;
    next.rngState = generated.rngState;
    next.status = 'playing';
    next.elapsedMs = 0;
    firstClick = true;
  }

  if (next.mineMask[index] === 1) {
    finishLost(next, index);
    return {
      state: next,
      events: [
        ...(firstClick ? [{ type: 'FIRST_CLICK', index }] : []),
        { type: 'EXPLODED', index },
      ],
    };
  }

  const openedIndices = revealSafeWithFlood(next, index);
  const events = [];
  if (firstClick) events.push({ type: 'FIRST_CLICK', index });
  events.push({ type: 'REVEALED', openedIndices, index });
  return finishCommand(next, events);
}

function dispatchToggleFlag(state, index) {
  if (!Number.isInteger(index) || index < 0 || index >= state.cellState.length) {
    return { state, events: [{ type: 'INVALID_INDEX', index }] };
  }
  if (state.status === 'won' || state.status === 'lost') {
    return { state, events: [{ type: 'GAME_ENDED' }] };
  }
  if (state.cellState[index] === CELL_REVEALED) {
    return { state, events: [{ type: 'FLAG_NOOP', index }] };
  }
  const next = cloneState(state);
  let flagged = false;
  if (next.cellState[index] === CELL_HIDDEN) {
    next.cellState[index] = CELL_FLAGGED;
    next.flagCount += 1;
    flagged = true;
  } else if (next.cellState[index] === CELL_FLAGGED) {
    next.cellState[index] = CELL_HIDDEN;
    next.flagCount -= 1;
    flagged = false;
  }
  return { state: next, events: [{ type: 'FLAG_TOGGLED', index, flagged }] };
}

export function dispatchMinesweeperCommand(state, command) {
  if (!isPlainObject(state)) throw new Error('Invalid Minesweeper state');
  if (!command || typeof command !== 'object' || typeof command.type !== 'string') {
    throw new Error('Invalid Minesweeper command');
  }

  switch (command.type) {
    case 'TAP_CELL':
      return dispatchTap(state, command);

    // Long-press in flag mode is the inverse shortcut: reveal the hidden cell
    // even though a short tap in this mode toggles a flag. Flagged cells stay
    // protected, so an accidental hold can never detonate a flagged mine.
    case 'REVEAL_CELL':
      return dispatchTap(state, command, { forceReveal: true });

    case 'TOGGLE_FLAG':
      return dispatchToggleFlag(state, command.index);

    case 'SET_MODE': {
      if (!VALID_MODES.has(command.mode)) {
        throw new Error(`Unknown Minesweeper mode: ${command.mode}`);
      }
      if (state.mode === command.mode) {
        return { state, events: [] };
      }
      const next = cloneState(state);
      next.mode = command.mode;
      return { state: next, events: [{ type: 'MODE_SET', mode: next.mode }] };
    }

    case 'SET_DIFFICULTY': {
      if (!DIFFICULTIES[command.difficulty]) {
        throw new Error(`Unknown Minesweeper difficulty: ${command.difficulty}`);
      }
      const preset = DIFFICULTIES[command.difficulty];
      const next = createReadyState({
        difficulty: preset.id,
        seed: command.seed,
        mode: state.mode,
        bestTimes: state.bestTimes,
      });
      return {
        state: next,
        events: [{ type: 'DIFFICULTY_SET', difficulty: preset.id }],
      };
    }

    case 'NEW_GAME': {
      const next = createReadyState({
        difficulty: state.difficulty,
        seed: command.seed,
        mode: state.mode,
        bestTimes: state.bestTimes,
      });
      return { state: next, events: [{ type: 'GAME_RESET' }] };
    }

    case 'TICK_ELAPSED': {
      const delta = Number(command.deltaMs);
      if (state.status !== 'playing' || !Number.isFinite(delta) || delta <= 0) {
        return { state, events: [] };
      }
      const next = cloneState(state);
      next.elapsedMs = Math.min(MAX_ELAPSED_MS, next.elapsedMs + Math.floor(delta));
      return {
        state: next,
        events: [{ type: 'ELAPSED_TICK', elapsedMs: next.elapsedMs }],
      };
    }

    default:
      throw new Error(`Unknown Minesweeper command: ${command.type}`);
  }
}

/* ------------------------------------------------------------------ *
 * Save validation
 * ------------------------------------------------------------------ */

function adjMatches(mineMask, adj, rows, cols) {
  const expected = computeMinesweeperAdjacency(mineMask, rows, cols);
  for (let i = 0; i < expected.length; i += 1) {
    if (adj[i] !== expected[i]) return false;
  }
  return true;
}

export function isValidMinesweeperState(raw) {
  if (!isPlainObject(raw)) return false;
  if (raw.v !== STATE_VERSION) return false;
  if (typeof raw.difficulty !== 'string' || !DIFFICULTIES[raw.difficulty]) return false;
  const preset = DIFFICULTIES[raw.difficulty];
  if (raw.rows !== preset.rows || raw.cols !== preset.cols || raw.mines !== preset.mines) {
    return false;
  }
  if (!VALID_STATUS.has(raw.status)) return false;
  if (!VALID_MODES.has(raw.mode)) return false;

  const n = raw.rows * raw.cols;
  if (!Array.isArray(raw.mineMask) || raw.mineMask.length !== n) return false;
  if (!Array.isArray(raw.adj) || raw.adj.length !== n) return false;
  if (!Array.isArray(raw.cellState) || raw.cellState.length !== n) return false;

  let mineCount = 0;
  for (const value of raw.mineMask) {
    if (value !== 0 && value !== 1) return false;
    if (value === 1) mineCount += 1;
  }
  for (const value of raw.adj) {
    if (!Number.isInteger(value) || value < 0 || value > 8) return false;
  }
  for (const value of raw.cellState) {
    if (value !== CELL_HIDDEN && value !== CELL_REVEALED && value !== CELL_FLAGGED) return false;
  }

  if (raw.status === 'ready') {
    if (mineCount !== 0) return false;
    if (raw.adj.some((value) => value !== 0)) return false;
    if (raw.revealedCount !== 0) return false;
    if (raw.elapsedMs !== 0) return false;
  } else {
    if (mineCount !== preset.mines) return false;
    if (!adjMatches(raw.mineMask, raw.adj, raw.rows, raw.cols)) return false;
  }

  const counts = countStates(raw.cellState);
  if (raw.revealedCount !== counts.revealedCount) return false;
  if (raw.flagCount !== counts.flagCount) return false;
  if (raw.status === 'playing' && raw.revealedCount >= n - preset.mines) return false;
  if (!isNonNegativeInt(raw.elapsedMs) || raw.elapsedMs > MAX_ELAPSED_MS) return false;
  if (!Number.isInteger(raw.rngState) || raw.rngState < 0 || raw.rngState > 0xffffffff) {
    return false;
  }

  if (!isPlainObject(raw.bestTimes)) return false;
  for (const key of BEST_TIME_KEYS) {
    const value = raw.bestTimes[key];
    // Legacy saves predate the newer difficulties, so a missing entry is
    // legal; any present value must still be a sane non-negative integer.
    if (value === undefined || value === null) continue;
    if (!Number.isInteger(value) || value < 0 || value > MAX_ELAPSED_MS) return false;
  }

  if (raw.status === 'ready' || raw.status === 'playing') {
    if (raw.explodedIndex !== null) return false;
  }

  if (raw.status === 'playing') {
    for (let i = 0; i < n; i += 1) {
      if (raw.mineMask[i] === 1 && raw.cellState[i] === CELL_REVEALED) return false;
    }
  }

  if (raw.status === 'won') {
    if (raw.explodedIndex !== null) return false;
    if (raw.revealedCount !== n - preset.mines) return false;
    if (raw.flagCount !== preset.mines) return false;
    for (let i = 0; i < n; i += 1) {
      if (raw.mineMask[i] === 1) {
        if (raw.cellState[i] !== CELL_FLAGGED) return false;
      } else if (raw.cellState[i] !== CELL_REVEALED) {
        return false;
      }
    }
    // A finished board must record its own time (legacy saves never won on
    // the newer difficulties, so a missing entry is still inconsistent here).
    if (!Number.isInteger(raw.bestTimes[raw.difficulty])) return false;
  }

  if (raw.status === 'lost') {
    if (
      !Number.isInteger(raw.explodedIndex) ||
      raw.explodedIndex < 0 ||
      raw.explodedIndex >= n ||
      raw.mineMask[raw.explodedIndex] !== 1 ||
      raw.cellState[raw.explodedIndex] !== CELL_REVEALED
    ) {
      return false;
    }
    for (let i = 0; i < n; i += 1) {
      if (raw.mineMask[i] === 1 && raw.cellState[i] !== CELL_REVEALED) return false;
    }
    if (raw.revealedCount <= n - preset.mines) {
      // A lost board with a revealed mine but no safe cell is still legal; the
      // board can be lost on the very first click only if the generator failed,
      // which our engine prevents. Keep only the mine-count upper bound.
    }
  }

  return true;
}

export { getDifficulty as getMinesweeperDifficulty };