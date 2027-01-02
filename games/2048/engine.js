/**
 * Pure JSON 2048 engine.
 *
 * The whole game is a plain JSON-serializable state object. Every command
 * returns `{ state, events }` and never mutates the input, so saves, undo
 * snapshots and headless stress tests all share one deterministic model.
 *
 * Randomness is a uint32 mulberry32 state carried inside the game state;
 * identical seeds and command sequences always produce identical boards.
 */

export const GRID_SIZE = 4;
export const CELL_COUNT = GRID_SIZE * GRID_SIZE;
export const MAX_UNDO_HISTORY = 30;

const STATE_VERSION = 1;
const WIN_TILE = 2048;
const MAX_TILE_VALUE = 131072;
const VALID_STATUS = new Set(['playing', 'lost']);
const VALID_DIRECTIONS = new Set(['up', 'down', 'left', 'right']);

/* ------------------------------------------------------------------ *
 * Low-level helpers
 * ------------------------------------------------------------------ */

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonNegativeInt(value) {
  return Number.isInteger(value) && value >= 0;
}

function isValidRngState(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function isTileValue(value) {
  if (!Number.isInteger(value)) return false;
  if (value < 2 || value > MAX_TILE_VALUE) return false;
  return (value & (value - 1)) === 0;
}

function isValidBoard(board) {
  if (!Array.isArray(board) || board.length !== CELL_COUNT) return false;
  for (const cell of board) {
    if (cell !== 0 && !isTileValue(cell)) return false;
  }
  return true;
}

function boardMax(board) {
  return Math.max(0, ...board);
}

function boardsEqual(a, b) {
  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function normalizeSeed(seed) {
  if (seed === undefined || seed === null || !Number.isFinite(Number(seed))) {
    return Date.now() >>> 0;
  }
  return Number(seed) >>> 0;
}

/* ------------------------------------------------------------------ *
 * Deterministic PRNG (mulberry32) carried inside the JSON state
 * ------------------------------------------------------------------ */

function nextRandom(rngState) {
  const nextState = (rngState + 0x6d2b79f5) >>> 0;
  let t = nextState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return {
    rngState: nextState,
    value: ((t ^ (t >>> 14)) >>> 0) / 4294967296,
  };
}

function spawnRandomTile(board, rngState) {
  const empty = [];
  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (board[i] === 0) empty.push(i);
  }
  if (empty.length === 0) {
    return { board, rngState, spawnedIndex: null, spawnedValue: 0 };
  }

  const positionRoll = nextRandom(rngState);
  const index = empty[Math.floor(positionRoll.value * empty.length)] ?? empty[0];
  const valueRoll = nextRandom(positionRoll.rngState);
  const value = valueRoll.value < 0.9 ? 2 : 4;

  const nextBoard = board.slice();
  nextBoard[index] = value;
  return {
    board: nextBoard,
    rngState: valueRoll.rngState,
    spawnedIndex: index,
    spawnedValue: value,
  };
}

/* ------------------------------------------------------------------ *
 * Creation
 * ------------------------------------------------------------------ */

export function createInitial2048State(options = {}) {
  const seed = normalizeSeed(options.seed);
  const bestScore =
    Number.isInteger(options.bestScore) && options.bestScore >= 0 ? options.bestScore : 0;

  let board = new Array(CELL_COUNT).fill(0);
  let rngState = seed;
  for (let i = 0; i < 2; i += 1) {
    const spawned = spawnRandomTile(board, rngState);
    board = spawned.board;
    rngState = spawned.rngState;
  }

  return {
    v: STATE_VERSION,
    size: GRID_SIZE,
    board,
    score: 0,
    bestScore,
    moves: 0,
    undoCount: 0,
    maxTile: boardMax(board),
    won: false,
    wonAcknowledged: false,
    status: 'playing',
    rngState,
    undoStack: [],
  };
}

/* ------------------------------------------------------------------ *
 * Sliding / merging
 * ------------------------------------------------------------------ */

function slideLineDetailed(line) {
  const compact = [];
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] !== 0) compact.push({ value: line[i], from: i });
  }

  const placed = [];
  let scoreGain = 0;
  for (let i = 0; i < compact.length; ) {
    const current = compact[i];
    const next = compact[i + 1];
    if (next && current.value === next.value && current.value * 2 <= MAX_TILE_VALUE) {
      const value = current.value * 2;
      placed.push({ value, sources: [current.from, next.from], merged: true });
      scoreGain += value;
      i += 2;
    } else {
      placed.push({ value: current.value, sources: [current.from], merged: false });
      i += 1;
    }
  }

  const values = new Array(line.length).fill(0);
  const mergedIndices = [];
  const movements = [];
  for (let target = 0; target < placed.length; target += 1) {
    const entry = placed[target];
    values[target] = entry.value;
    if (entry.merged) mergedIndices.push(target);
    for (const from of entry.sources) {
      if (entry.merged || from !== target) {
        movements.push({
          from,
          to: target,
          value: entry.value,
          merged: entry.merged,
        });
      }
    }
  }

  return { values, scoreGain, mergedIndices, movements };
}

/**
 * Slide/merge a single line toward index 0.
 *
 * Returns the resulting plain array (so `slideLine([2,2,2,0])` is directly
 * deep-equal to `[4,2,0,0]`) with non-enumerable `scoreGain`,
 * `mergedIndices` and `movements` metadata for engine/render consumers.
 */
export function slideLine(line) {
  const source = Array.isArray(line) ? line : [];
  const detail = slideLineDetailed(source);
  const result = detail.values;
  Object.defineProperties(result, {
    scoreGain: { value: detail.scoreGain, enumerable: false },
    mergedIndices: { value: detail.mergedIndices.slice(), enumerable: false },
    movements: { value: detail.movements.slice(), enumerable: false },
  });
  return result;
}

const LINE_GROUPS = {
  left: Array.from({ length: GRID_SIZE }, (_, row) =>
    Array.from({ length: GRID_SIZE }, (_, col) => row * GRID_SIZE + col),
  ),
  right: Array.from({ length: GRID_SIZE }, (_, row) =>
    Array.from({ length: GRID_SIZE }, (_, col) => row * GRID_SIZE + (GRID_SIZE - 1 - col)),
  ),
  up: Array.from({ length: GRID_SIZE }, (_, col) =>
    Array.from({ length: GRID_SIZE }, (_, row) => row * GRID_SIZE + col),
  ),
  down: Array.from({ length: GRID_SIZE }, (_, col) =>
    Array.from({ length: GRID_SIZE }, (_, row) => (GRID_SIZE - 1 - row) * GRID_SIZE + col),
  ),
};

function applyMove(board, direction) {
  const nextBoard = new Array(CELL_COUNT).fill(0);
  let scoreGain = 0;
  const mergedIndices = [];
  const movements = [];

  for (const group of LINE_GROUPS[direction]) {
    const detail = slideLineDetailed(group.map((index) => board[index]));
    scoreGain += detail.scoreGain;
    for (let pos = 0; pos < group.length; pos += 1) {
      nextBoard[group[pos]] = detail.values[pos];
    }
    for (const mergedPos of detail.mergedIndices) {
      mergedIndices.push(group[mergedPos]);
    }
    for (const movement of detail.movements) {
      movements.push({
        from: group[movement.from],
        to: group[movement.to],
        value: movement.value,
        merged: movement.merged,
      });
    }
  }

  return { board: nextBoard, scoreGain, mergedIndices, movements };
}

/* ------------------------------------------------------------------ *
 * Game-over detection
 * ------------------------------------------------------------------ */

function resolveBoard(boardOrState) {
  if (Array.isArray(boardOrState)) return boardOrState;
  if (isPlainObject(boardOrState) && Array.isArray(boardOrState.board)) {
    return boardOrState.board;
  }
  return null;
}

export function canMove(boardOrState) {
  const board = resolveBoard(boardOrState);
  if (!isValidBoard(board)) return false;

  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (board[i] === 0) return true;
  }
  for (let row = 0; row < GRID_SIZE; row += 1) {
    for (let col = 0; col < GRID_SIZE; col += 1) {
      const value = board[row * GRID_SIZE + col];
      if (value * 2 > MAX_TILE_VALUE) continue;
      if (col + 1 < GRID_SIZE && board[row * GRID_SIZE + col + 1] === value) return true;
      if (row + 1 < GRID_SIZE && board[(row + 1) * GRID_SIZE + col] === value) return true;
    }
  }
  return false;
}

export function isGameOver(boardOrState) {
  const board = resolveBoard(boardOrState);
  if (!isValidBoard(board)) return false;
  return !canMove(board);
}

/* ------------------------------------------------------------------ *
 * Validation
 * ------------------------------------------------------------------ */

function isValidSnapshot(snapshot) {
  if (!isPlainObject(snapshot)) return false;
  if (!isValidBoard(snapshot.board)) return false;
  if (!isNonNegativeInt(snapshot.score)) return false;
  if (!isNonNegativeInt(snapshot.moves)) return false;
  if (!isNonNegativeInt(snapshot.maxTile)) return false;
  if (snapshot.maxTile !== boardMax(snapshot.board)) return false;
  if (snapshot.maxTile === 0) return false;
  if (typeof snapshot.won !== 'boolean') return false;
  if (typeof snapshot.wonAcknowledged !== 'boolean') return false;
  if (!VALID_STATUS.has(snapshot.status)) return false;
  if (snapshot.won && snapshot.maxTile < WIN_TILE) return false;
  if (snapshot.wonAcknowledged && !snapshot.won) return false;
  if (snapshot.status === 'lost' && canMove(snapshot.board)) return false;
  if (snapshot.status === 'playing' && !canMove(snapshot.board)) return false;
  // v0.5.2 snapshots predate per-snapshot RNG state. Keep accepting them so
  // existing saves can still be loaded and migrated; only a present value must
  // be a valid uint32.
  if (snapshot.rngState !== undefined && !isValidRngState(snapshot.rngState)) return false;
  return true;
}

export function isValid2048State(raw) {
  if (!isPlainObject(raw)) return false;
  if (raw.v !== STATE_VERSION) return false;
  if (raw.size !== GRID_SIZE) return false;
  if (!isValidBoard(raw.board)) return false;
  if (!isNonNegativeInt(raw.score)) return false;
  if (!isNonNegativeInt(raw.bestScore)) return false;
  if (raw.bestScore < raw.score) return false;
  if (raw.wonBeforeUndo !== undefined && typeof raw.wonBeforeUndo !== 'boolean') return false;
  if (raw.lostBeforeUndo !== undefined && typeof raw.lostBeforeUndo !== 'boolean') return false;
  if (raw.bestTile !== undefined && !isNonNegativeInt(raw.bestTile)) return false;
  if (!isNonNegativeInt(raw.moves)) return false;
  if (!isNonNegativeInt(raw.undoCount)) return false;
  if (raw.maxTile !== boardMax(raw.board)) return false;
  if (raw.maxTile === 0) return false;
  if (typeof raw.won !== 'boolean') return false;
  if (typeof raw.wonAcknowledged !== 'boolean') return false;
  if (!VALID_STATUS.has(raw.status)) return false;
  if (raw.won && raw.maxTile < WIN_TILE) return false;
  if (raw.wonAcknowledged && !raw.won) return false;
  if (raw.status === 'lost' && canMove(raw.board)) return false;
  if (raw.status === 'playing' && !canMove(raw.board)) return false;
  if (!isValidRngState(raw.rngState)) return false;
  if (!Array.isArray(raw.undoStack) || raw.undoStack.length > MAX_UNDO_HISTORY) {
    return false;
  }
  for (const snapshot of raw.undoStack) {
    if (!isValidSnapshot(snapshot)) return false;
    if (snapshot.score > raw.bestScore) return false;
  }
  return true;
}

/* ------------------------------------------------------------------ *
 * Commands
 * ------------------------------------------------------------------ */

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

/**
 * Upgrades legacy v1 saves whose undo snapshots predate `rngState`.
 * Returns the migrated state, the original state when nothing changed, or
 * null when the save is not valid.
 */
export function migrate2048State(raw) {
  if (!isValid2048State(raw)) return null;
  if (!raw.undoStack.some((snapshot) => snapshot.rngState === undefined)) return raw;
  return {
    ...raw,
    undoStack: raw.undoStack.map((snapshot) =>
      snapshot.rngState === undefined
        ? { ...snapshot, rngState: raw.rngState }
        : snapshot,
    ),
  };
}

function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

function dispatchMove(state, command) {
  const direction = command.direction;
  if (!VALID_DIRECTIONS.has(direction)) {
    throw new Error(`Unknown 2048 direction: ${direction}`);
  }

  if (state.status === 'lost' || (state.won && !state.wonAcknowledged)) {
    return {
      state,
      events: [{ type: 'MOVE_BLOCKED', direction }],
    };
  }

  const applied = applyMove(state.board, direction);
  if (boardsEqual(state.board, applied.board)) {
    return {
      state,
      events: [{ type: 'MOVE_INVALID', direction }],
    };
  }

  const next = cloneState(state);

  next.undoStack.push(snapshotOf(state));
  if (next.undoStack.length > MAX_UNDO_HISTORY) {
    next.undoStack.splice(0, next.undoStack.length - MAX_UNDO_HISTORY);
  }

  next.board = applied.board;
  next.moves = state.moves + 1;
  next.score = state.score + applied.scoreGain;
  next.bestScore = Math.max(state.bestScore, next.score);

  const spawned = spawnRandomTile(next.board, next.rngState);
  next.board = spawned.board;
  next.rngState = spawned.rngState;
  next.maxTile = boardMax(next.board);

  const events = [
    {
      type: 'MOVED',
      direction,
      scoreGain: applied.scoreGain,
      mergedIndices: applied.mergedIndices.slice(),
      spawnedIndex: spawned.spawnedIndex,
      spawnedValue: spawned.spawnedValue,
      movements: applied.movements.slice(),
    },
  ];

  if (!state.won && next.maxTile >= 2048) {
    next.won = true;
    events.push({ type: 'REACHED_2048', maxTile: next.maxTile });
  }

  if (isGameOver(next.board)) {
    next.status = 'lost';
    // A winning move can also create the final dead board. The lost state
    // takes priority so the player is not trapped in win -> immediate loss.
    if (next.won) next.wonAcknowledged = true;
    events.push({
      type: 'GAME_OVER',
      score: next.score,
      bestScore: next.bestScore,
      maxTile: next.maxTile,
    });
  }

  return { state: next, events };
}

function dispatchUndo(state) {
  if (state.undoStack.length === 0) {
    return { state, events: [{ type: 'UNDO_EMPTY' }] };
  }

  const next = cloneState(state);
  const previous = next.undoStack.pop();

  // Undo changes the board, but does not revoke this run's reported result.
  if (state.won) next.wonBeforeUndo = true;
  if (state.status === 'lost') next.lostBeforeUndo = true;
  next.bestTile = Math.max(state.bestTile || 0, state.maxTile);
  next.board = previous.board.slice();
  next.score = previous.score;
  next.moves = previous.moves;
  next.maxTile = boardMax(next.board);
  next.won = previous.won;
  next.wonAcknowledged = previous.wonAcknowledged;
  next.status = previous.status;
  // Keep the current forward RNG state instead of rewinding to the snapshot's
  // `previous.rngState`. Undo restores the board, but reusing the pre-move RNG
  // would make a repeated move spawn the exact same tile (undo becomes a
  // useless "rescue"). Consuming the stream forward keeps repeated moves fresh
  // while `same seed + same command sequence (UNDO included)` stays replayable.
  next.bestScore = Math.max(state.bestScore, previous.score);
  next.undoCount += 1;

  return {
    state: next,
    events: [{ type: 'UNDONE', remainingUndos: next.undoStack.length }],
  };
}

export function dispatch2048Command(state, command) {
  if (!state || typeof state !== 'object') {
    throw new Error('Invalid 2048 state');
  }
  if (!command || typeof command !== 'object' || typeof command.type !== 'string') {
    throw new Error('Invalid 2048 command');
  }

  switch (command.type) {
    case 'MOVE':
      return dispatchMove(state, command);

    case 'UNDO':
      return dispatchUndo(state);

    case 'CONTINUE_AFTER_WIN': {
      if (!state.won) {
        return { state, events: [] };
      }
      const next = cloneState(state);
      next.wonAcknowledged = true;
      return { state: next, events: [{ type: 'WIN_CONTINUED' }] };
    }

    case 'NEW_GAME': {
      const seed = command.seed === undefined ? Date.now() : command.seed;
      const fresh = createInitial2048State({
        seed,
        bestScore: state.bestScore,
      });
      fresh.bestTile = Math.max(state.bestTile || 0, state.maxTile);
      return { state: fresh, events: [{ type: 'GAME_RESET' }] };
    }

    default:
      throw new Error(`Unknown 2048 command: ${command.type}`);
  }
}
