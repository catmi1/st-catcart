/**
 * Pure JSON Tetris engine (Guideline core + full SRS).
 *
 * The entire game lives in one JSON-serializable state object. Every command
 * returns `{ state, events }` and never mutates the input. Randomness is a
 * uint32 mulberry32 stream carried in the state, and the 7-bag queue is also
 * stored as plain JSON, so saves and headless tests are fully deterministic.
 *
 * Coordinate system: board rows grow downward. Rows 0..HIDDEN_ROWS-1 are the
 * hidden spawn buffer; rows HIDDEN_ROWS..BOARD_ROWS-1 are the 20 visible rows.
 * SRS kick tables are published by Guideline in a y-up coordinate system, so
 * every table below is converted to y-down board coordinates. In particular
 * the famous deep T kick `(±1, -2)` is `(±1, +2)` here, i.e. two rows DOWN.
 */

export const STATE_VERSION = 1;
export const BOARD_COLS = 10;
export const VISIBLE_ROWS = 20;
export const HIDDEN_ROWS = 4;
export const BOARD_ROWS = VISIBLE_ROWS + HIDDEN_ROWS;
export const LOCK_DELAY_MS = 500;
export const MAX_LOCK_RESETS = 15;
export const MIN_GRAVITY_MS = 90;
export const SPAWN_GRACE_MS = 120;
export const NEXT_COUNT = 3;
export const BAG_SIZE = 7;
export const LINES_PER_LEVEL = 10;
export const COMBO_BONUS_PER_LEVEL = 50;
export const B2B_MULTIPLIER = 1.5;

export const PIECES = Object.freeze(['I', 'J', 'L', 'O', 'S', 'T', 'Z']);
export const PIECE_SET = new Set(PIECES);
export const STATUSES = Object.freeze(['playing', 'paused', 'gameover']);

/**
 * SRS rotation states. Local coordinates are offsets inside the piece's
 * canonical matrix (3x3 for JLSTZ/T, 4x4 for I, 2x2 for O).
 */
export const SHAPES = Object.freeze({
  I: Object.freeze([
    Object.freeze([[0, 1], [1, 1], [2, 1], [3, 1]]),
    Object.freeze([[2, 0], [2, 1], [2, 2], [2, 3]]),
    Object.freeze([[3, 2], [2, 2], [1, 2], [0, 2]]),
    Object.freeze([[1, 3], [1, 2], [1, 1], [1, 0]]),
  ]),
  J: Object.freeze([
    Object.freeze([[0, 0], [0, 1], [1, 1], [2, 1]]),
    Object.freeze([[2, 0], [1, 0], [1, 1], [1, 2]]),
    Object.freeze([[2, 2], [2, 1], [1, 1], [0, 1]]),
    Object.freeze([[0, 2], [1, 2], [1, 1], [1, 0]]),
  ]),
  L: Object.freeze([
    Object.freeze([[2, 0], [0, 1], [1, 1], [2, 1]]),
    Object.freeze([[2, 2], [1, 0], [1, 1], [1, 2]]),
    Object.freeze([[0, 2], [2, 1], [1, 1], [0, 1]]),
    Object.freeze([[0, 0], [1, 2], [1, 1], [1, 0]]),
  ]),
  O: Object.freeze([
    Object.freeze([[0, 0], [1, 0], [0, 1], [1, 1]]),
    Object.freeze([[0, 0], [1, 0], [0, 1], [1, 1]]),
    Object.freeze([[0, 0], [1, 0], [0, 1], [1, 1]]),
    Object.freeze([[0, 0], [1, 0], [0, 1], [1, 1]]),
  ]),
  S: Object.freeze([
    Object.freeze([[1, 0], [2, 0], [0, 1], [1, 1]]),
    Object.freeze([[2, 1], [2, 2], [1, 0], [1, 1]]),
    Object.freeze([[1, 2], [0, 2], [2, 1], [1, 1]]),
    Object.freeze([[0, 1], [0, 0], [1, 2], [1, 1]]),
  ]),
  T: Object.freeze([
    Object.freeze([[1, 0], [0, 1], [1, 1], [2, 1]]),
    Object.freeze([[2, 1], [1, 0], [1, 1], [1, 2]]),
    Object.freeze([[1, 2], [2, 1], [1, 1], [0, 1]]),
    Object.freeze([[0, 1], [1, 2], [1, 1], [1, 0]]),
  ]),
  Z: Object.freeze([
    Object.freeze([[0, 0], [1, 0], [1, 1], [2, 1]]),
    Object.freeze([[2, 0], [2, 1], [1, 1], [1, 2]]),
    Object.freeze([[2, 2], [1, 2], [1, 1], [0, 1]]),
    Object.freeze([[0, 2], [0, 1], [1, 1], [1, 0]]),
  ]),
});

export const SPAWN = Object.freeze({
  // The bottom row of every spawn shape sits on the first visible row, so
  // the piece is immediately readable at the top of the 20-row well; only
  // the upper nub remains in the hidden buffer.
  I: Object.freeze({ x: 3, y: 3 }),
  J: Object.freeze({ x: 3, y: 3 }),
  L: Object.freeze({ x: 3, y: 3 }),
  O: Object.freeze({ x: 4, y: 3 }),
  S: Object.freeze({ x: 3, y: 3 }),
  T: Object.freeze({ x: 3, y: 3 }),
  Z: Object.freeze({ x: 3, y: 3 }),
});

/**
 * JLSTZ SRS kicks, board coordinates (y grows downward), keyed "from>to".
 * Canonical index 4 is the deep down kick `(±1, +2)`.
 */
export const SRS_KICKS_JLSTZ = Object.freeze({
  '0>1': Object.freeze([[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]]),
  '1>0': Object.freeze([[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]]),
  '1>2': Object.freeze([[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]]),
  '2>1': Object.freeze([[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]]),
  '2>3': Object.freeze([[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]]),
  '3>2': Object.freeze([[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]]),
  '3>0': Object.freeze([[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]]),
  '0>3': Object.freeze([[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]]),
});

/** I-piece SRS kicks in board coordinates (y down). */
export const SRS_KICKS_I = Object.freeze({
  '0>1': Object.freeze([[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]]),
  '1>0': Object.freeze([[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]]),
  '1>2': Object.freeze([[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]]),
  '2>1': Object.freeze([[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]]),
  '2>3': Object.freeze([[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]]),
  '3>2': Object.freeze([[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]]),
  '3>0': Object.freeze([[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]]),
  '0>3': Object.freeze([[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]]),
});

/**
 * Practical 180-degree kicks. Guideline does not freeze a 180 table, so this
 * is a compact symmetric list biased upward (negative rows) to help grounded
 * spins, then sideways / down. Index 4 stays the fifth entry for T-spin rules.
 */
export const SRS_KICKS_180 = Object.freeze([
  Object.freeze([0, 0]),
  Object.freeze([0, -1]),
  Object.freeze([1, 0]),
  Object.freeze([-1, 0]),
  Object.freeze([-1, -2]),
  Object.freeze([1, -2]),
  Object.freeze([0, 1]),
  Object.freeze([2, 0]),
  Object.freeze([-2, 0]),
  Object.freeze([1, 1]),
  Object.freeze([-1, 1]),
]);

export const SRS_KICKS_180_I = Object.freeze([
  Object.freeze([0, 0]),
  Object.freeze([0, -1]),
  Object.freeze([0, -2]),
  Object.freeze([1, 0]),
  Object.freeze([-1, -2]),
  Object.freeze([-2, 0]),
  Object.freeze([2, 0]),
  Object.freeze([1, -1]),
  Object.freeze([-1, -1]),
  Object.freeze([1, -2]),
  Object.freeze([0, 1]),
]);

/** Score table from the Guideline, before level and B2B multipliers. */
export const BASE_CLEAR_SCORES = Object.freeze({
  single: 100,
  double: 300,
  triple: 500,
  tetris: 800,
  tspin_zero: 400,
  tspin_single: 800,
  tspin_double: 1200,
  tspin_triple: 1600,
  tspin_mini: 100,
  tspin_mini_single: 200,
  tspin_mini_double: 400,
  tspin_mini_triple: 600,
});

const VALID_STATUS = new Set(STATUSES);
const VALID_LAST_ACTION = new Set([
  'none',
  'move',
  'rotate',
  'softdrop',
  'harddrop',
  'spawn',
]);
const VALID_CLEAR_ACTIONS = new Set(Object.keys(BASE_CLEAR_SCORES));
const ACTION_LABELS = Object.freeze({
  single: 'SINGLE!',
  double: 'DOUBLE!',
  triple: 'TRIPLE!',
  tetris: 'TETRIS!',
  tspin_zero: 'T-SPIN!',
  tspin_single: 'T-SPIN SINGLE!',
  tspin_double: 'T-SPIN DOUBLE!',
  tspin_triple: 'T-SPIN TRIPLE!',
  tspin_mini: 'T-SPIN MINI!',
  tspin_mini_single: 'T-SPIN MINI SINGLE!',
  tspin_mini_double: 'T-SPIN MINI DOUBLE!',
  tspin_mini_triple: 'T-SPIN MINI TRIPLE!',
});

/* ------------------------------------------------------------------ *
 * Small guards / helpers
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

export function mod4(value) {
  return ((Number(value) % 4) + 4) % 4;
}

export function isPieceType(value) {
  return typeof value === 'string' && PIECE_SET.has(value);
}

export function emptyBoard() {
  return Array.from({ length: BOARD_ROWS }, () => new Array(BOARD_COLS).fill(null));
}

export function cloneBoard(board) {
  return board.map((row) => row.slice());
}

export function isVisibleRow(row) {
  return Number.isInteger(row) && row >= HIDDEN_ROWS && row < BOARD_ROWS;
}

/* ------------------------------------------------------------------ *
 * Deterministic PRNG + 7-bag
 * ------------------------------------------------------------------ */

export function nextRandom(rngState) {
  const nextState = (Number(rngState) + 0x6d2b79f5) >>> 0;
  let t = nextState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return {
    rngState: nextState,
    value: ((t ^ (t >>> 14)) >>> 0) / 4294967296,
  };
}

/** Produces a fresh shuffled bag while advancing the deterministic PRNG. */
export function shuffleBag(rngState) {
  const bag = PIECES.slice();
  let rng = rngState >>> 0;
  for (let i = bag.length - 1; i > 0; i -= 1) {
    const roll = nextRandom(rng);
    rng = roll.rngState;
    const j = Math.min(i, Math.floor(roll.value * (i + 1)));
    const tmp = bag[i];
    bag[i] = bag[j];
    bag[j] = tmp;
  }
  return { bag, rngState: rng };
}

/**
 * Draws one piece from the bag, refilling a fresh 7-bag when it is empty.
 * Returns `{ type, bag, rngState }` and never mutates the input.
 */
export function drawFromBag(bag, rngState) {
  let nextBag = Array.isArray(bag) ? bag.slice() : [];
  let rng = rngState >>> 0;
  if (nextBag.length === 0) {
    const refilled = shuffleBag(rng);
    nextBag = refilled.bag;
    rng = refilled.rngState;
  }
  const type = nextBag.pop();
  return { type, bag: nextBag, rngState: rng };
}

/**
 * Fills `next` up to NEXT_COUNT pieces using the bag. Exported so tests can
 * verify fair 7-packs without driving a whole game.
 */
export function fillNextQueue(next, bag, rngState, count = NEXT_COUNT) {
  const queue = Array.isArray(next) ? next.slice() : [];
  let nextBag = Array.isArray(bag) ? bag.slice() : [];
  let rng = rngState >>> 0;
  while (queue.length < count) {
    const drawn = drawFromBag(nextBag, rng);
    queue.push(drawn.type);
    nextBag = drawn.bag;
    rng = drawn.rngState;
  }
  return { next: queue, bag: nextBag, rngState: rng };
}

/**
 * Returns the first `count` spawn types (current + queue) for fairness tests.
 * The returned bag/rng pair is reusable for the next call.
 */
export function drawSpawnSequence(current, bag, rngState, count = 1) {
  let nextBag = Array.isArray(bag) ? bag.slice() : [];
  let rng = rngState >>> 0;
  const types = [];
  if (isPieceType(current)) types.push(current);
  while (types.length < count) {
    const drawn = drawFromBag(nextBag, rng);
    types.push(drawn.type);
    nextBag = drawn.bag;
    rng = drawn.rngState;
  }
  return { types, bag: nextBag, rngState: rng };
}

/* ------------------------------------------------------------------ *
 * Geometry / locking helpers
 * ------------------------------------------------------------------ */

export function getPieceCells(piece) {
  if (!isPlainObject(piece) || !isPieceType(piece.type)) return [];
  const rotation = mod4(piece.rotation);
  const shape = SHAPES[piece.type][rotation] || SHAPES[piece.type][0];
  return shape.map(([x, y]) => ({ x: piece.x + x, y: piece.y + y }));
}

export function isCellBlocked(board, x, y) {
  if (!Array.isArray(board) || x < 0 || x >= BOARD_COLS || y >= BOARD_ROWS) {
    return true;
  }
  // Cells above the buffer are treated as open space for SRS kicks.
  if (y < 0) return false;
  return board[y]?.[x] !== null && board[y]?.[x] !== undefined;
}

export function collides(board, piece) {
  for (const cell of getPieceCells(piece)) {
    if (isCellBlocked(board, cell.x, cell.y)) return true;
  }
  return false;
}

export function canMovePiece(board, piece, dx, dy) {
  return !collides(board, { ...piece, x: piece.x + dx, y: piece.y + dy });
}

export function isGroundedPiece(board, piece) {
  return !canMovePiece(board, piece, 0, 1);
}

/** Number of rows a hard drop would fall. */
export function getDropDistance(board, piece) {
  let distance = 0;
  while (canMovePiece(board, piece, 0, distance + 1)) distance += 1;
  return distance;
}

export function getGhostY(board, piece) {
  return piece.y + getDropDistance(board, piece);
}

export function getGhostPiece(board, piece) {
  return { ...piece, y: getGhostY(board, piece) };
}

export function getGhostCells(state) {
  return getPieceCells(getGhostPiece(state.board, state.current));
}

/** Speed curve: level 1 = 850ms, progressively faster, clamped at 90ms for mobile playability. */
export function getGravityMs(level) {
  const safeLevel = Math.max(1, Math.floor(Number(level) || 1));
  return Math.max(MIN_GRAVITY_MS, Math.round(850 * Math.pow(0.87, safeLevel - 1)));
}

export function levelForLines(lines) {
  const safeLines = Math.max(0, Math.floor(Number(lines) || 0));
  return 1 + Math.floor(safeLines / LINES_PER_LEVEL);
}

/* ------------------------------------------------------------------ *
 * Spawn / bag state
 * ------------------------------------------------------------------ */

function createPiece(type) {
  const spawn = SPAWN[type] || SPAWN.T;
  return {
    type,
    rotation: 0,
    x: spawn.x,
    y: spawn.y,
  };
}

function spawnInto(state, type, options = {}) {
  const nextState = state;
  nextState.current = createPiece(type);
  nextState.lockElapsedMs = 0;
  nextState.gravityAccumMs = 0;
  nextState.lockResets = 0;
  nextState.lowestY = nextState.current.y;
  nextState.lastAction = 'spawn';
  nextState.lastKickIndex = -1;
  nextState.lastRotation = 0;
  nextState.lastRotateTurns = 0;
  nextState.grounded = isGroundedPiece(nextState.board, nextState.current);
  const graceMs = Number.isInteger(options.graceMs) && options.graceMs > 0 ? options.graceMs : 0;
  nextState.spawnGraceMs = nextState.grounded ? 0 : graceMs;
  if (collides(nextState.board, nextState.current)) {
    nextState.status = 'gameover';
    return { ok: false, events: [] };
  }
  return { ok: true, events: [] };
}

function spawnNextPiece(state, options = {}) {
  const filled = fillNextQueue(state.next, state.bag, state.rngState, NEXT_COUNT);
  let next = filled.next;
  let bag = filled.bag;
  let rngState = filled.rngState;

  if (next.length === 0) {
    const drawn = drawFromBag(bag, rngState);
    next.push(drawn.type);
    bag = drawn.bag;
    rngState = drawn.rngState;
  }

  const type = next.shift();
  const after = fillNextQueue(next, bag, rngState, NEXT_COUNT);
  state.next = after.next;
  state.bag = after.bag;
  state.rngState = after.rngState;
  return spawnInto(state, type, options);
}

/* ------------------------------------------------------------------ *
 * Creation
 * ------------------------------------------------------------------ */

export function createInitialTetrisState(options = {}) {
  const seed = normalizeSeed(options.seed);
  const bestScore = isNonNegativeInt(options.bestScore) ? options.bestScore : 0;
  let status = 'playing';
  if (options.status === 'paused') status = 'paused';

  let rngState = seed;
  let bag = [];
  let next = [];
  const filled = fillNextQueue(next, bag, rngState, NEXT_COUNT);
  next = filled.next;
  bag = filled.bag;
  rngState = filled.rngState;

  const first = next.shift();
  const after = fillNextQueue(next, bag, rngState, NEXT_COUNT);
  next = after.next;
  bag = after.bag;
  rngState = after.rngState;

  const state = {
    v: STATE_VERSION,
    seed,
    rngState,
    board: emptyBoard(),
    current: createPiece(first),
    next,
    bag,
    hold: null,
    canHold: true,
    score: 0,
    bestScore,
    lines: 0,
    level: 1,
    combo: 0,
    b2b: false,
    status,
    grounded: false,
    lockElapsedMs: 0,
    lockResets: 0,
    lowestY: SPAWN[first]?.y ?? SPAWN.T.y,
    spawnGraceMs: 0,
    gravityAccumMs: 0,
    lastAction: 'spawn',
    lastKickIndex: -1,
    lastRotation: 0,
    lastRotateTurns: 0,
    lastClear: null,
  };
  state.grounded = isGroundedPiece(state.board, state.current);
  if (collides(state.board, state.current)) {
    state.status = 'gameover';
  }
  return state;
}

/* ------------------------------------------------------------------ *
 * Validation / migration
 * ------------------------------------------------------------------ */

function isValidBoardShape(board) {
  if (!Array.isArray(board) || board.length !== BOARD_ROWS) return false;
  for (const row of board) {
    if (!Array.isArray(row) || row.length !== BOARD_COLS) return false;
    for (const cell of row) {
      if (cell !== null && !isPieceType(cell)) return false;
    }
  }
  return true;
}

function isValidPiece(piece) {
  return (
    isPlainObject(piece) &&
    isPieceType(piece.type) &&
    Number.isInteger(piece.rotation) &&
    piece.rotation >= 0 &&
    piece.rotation <= 3 &&
    Number.isInteger(piece.x) &&
    piece.x >= -4 &&
    piece.x <= BOARD_COLS + 2 &&
    Number.isInteger(piece.y) &&
    piece.y >= -HIDDEN_ROWS - 4 &&
    piece.y <= BOARD_ROWS + 2
  );
}

function isValidLastClear(value) {
  if (value === null) return true;
  if (!isPlainObject(value)) return false;
  if (!VALID_CLEAR_ACTIONS.has(value.action)) return false;
  if (!isNonNegativeInt(value.lines)) return false;
  if (!isNonNegativeInt(value.points)) return false;
  if (typeof value.b2b !== 'boolean') return false;
  if (!isNonNegativeInt(value.combo)) return false;
  return true;
}

export function isValidTetrisState(raw) {
  if (!isPlainObject(raw)) return false;
  if (raw.v !== STATE_VERSION) return false;
  if (!isUint32(raw.seed) || !isUint32(raw.rngState)) return false;
  if (!isValidBoardShape(raw.board)) return false;
  if (!isValidPiece(raw.current)) return false;
  // An active (playing/paused) piece must physically fit the well: every solid
  // cell that has entered the board stays in columns and never sits inside an
  // already-locked block. Hidden-buffer rows above the board stay exempt.
  if (raw.status === 'playing' || raw.status === 'paused') {
    for (const cell of getPieceCells(raw.current)) {
      if (cell.x < 0 || cell.x >= BOARD_COLS) return false;
      if (cell.y >= BOARD_ROWS) return false;
      if (cell.y < 0) continue;
      if (raw.board[cell.y][cell.x] !== null) return false;
    }
    if (raw.grounded !== isGroundedPiece(raw.board, raw.current)) return false;
    if (raw.lockElapsedMs > LOCK_DELAY_MS * 2) return false;
  }
  if (!Array.isArray(raw.next) || raw.next.length !== NEXT_COUNT) return false;
  if (!raw.next.every(isPieceType)) return false;
  if (!Array.isArray(raw.bag) || raw.bag.length > BAG_SIZE) return false;
  if (!raw.bag.every(isPieceType)) return false;
  if (raw.hold !== null && !isPieceType(raw.hold)) return false;
  if (typeof raw.canHold !== 'boolean') return false;
  if (!isNonNegativeInt(raw.score) || !isNonNegativeInt(raw.bestScore)) return false;
  if (!isNonNegativeInt(raw.lines)) return false;
  if (raw.bestLines !== undefined && !isNonNegativeInt(raw.bestLines)) return false;
  if (raw.bestLevel !== undefined && !isNonNegativeInt(raw.bestLevel)) return false;
  if (!isNonNegativeInt(raw.level) || raw.level < 1) return false;
  if (!isNonNegativeInt(raw.combo)) return false;
  if (typeof raw.b2b !== 'boolean') return false;
  if (!VALID_STATUS.has(raw.status)) return false;
  if (typeof raw.grounded !== 'boolean') return false;
  if (!isNonNegativeInt(raw.lockElapsedMs)) return false;
  if (!isNonNegativeInt(raw.lockResets) || raw.lockResets > MAX_LOCK_RESETS) return false;
  if (
    raw.lowestY !== undefined &&
    (!Number.isInteger(raw.lowestY) || raw.lowestY < -HIDDEN_ROWS - 4 || raw.lowestY > BOARD_ROWS + 2)
  ) {
    return false;
  }
  if (raw.spawnGraceMs !== undefined && !isNonNegativeInt(raw.spawnGraceMs)) return false;
  if (!isNonNegativeInt(raw.gravityAccumMs)) return false;
  if (!VALID_LAST_ACTION.has(raw.lastAction)) return false;
  if (!Number.isInteger(raw.lastKickIndex) || raw.lastKickIndex < -1 || raw.lastKickIndex > 10) {
    return false;
  }
  if (!Number.isInteger(raw.lastRotation) || raw.lastRotation < 0 || raw.lastRotation > 3) {
    return false;
  }
  // 0 means "not the result of a rotation"; 1 is a 90-degree turn and 2 a
  // 180-degree turn. Older snapshots predate the field, so only validate it
  // when present.
  if (
    raw.lastRotateTurns !== undefined &&
    (!Number.isInteger(raw.lastRotateTurns) || raw.lastRotateTurns < 0 || raw.lastRotateTurns > 2)
  ) {
    return false;
  }
  if (!isValidLastClear(raw.lastClear)) return false;
  // Level is derived during play, but keep validation tolerant of imported
  // snapshots that tune level independently (e.g. practice/training saves).
  if (raw.level < levelForLines(raw.lines)) return false;
  return true;
}

/**
 * Migrates legacy or partially corrupt JSON. Returns null when the state is
 * irrecoverable; the controller then backs it up and starts afresh.
 */
export function migrateTetrisState(raw) {
  if (isValidTetrisState(raw)) return raw;
  if (!isPlainObject(raw)) return null;
  return null;
}

/* ------------------------------------------------------------------ *
 * State copy
 * ------------------------------------------------------------------ */

function copyState(state, cloneBoardData = false) {
  return {
    ...state,
    board: cloneBoardData ? cloneBoard(state.board) : state.board,
    current: { ...state.current },
    next: state.next.slice(),
    bag: state.bag.slice(),
    hold: state.hold,
    lastClear: state.lastClear ? { ...state.lastClear } : null,
  };
}

function addScore(state, points) {
  if (!Number.isFinite(points) || points <= 0) return;
  state.score += Math.round(points);
  if (state.score > state.bestScore) state.bestScore = state.score;
}

/* ------------------------------------------------------------------ *
 * T-Spin detection
 * ------------------------------------------------------------------ */

const T_FRONT_CORNERS = Object.freeze({
  0: Object.freeze([[-1, -1], [1, -1]]),
  1: Object.freeze([[1, -1], [1, 1]]),
  2: Object.freeze([[-1, 1], [1, 1]]),
  3: Object.freeze([[-1, -1], [-1, 1]]),
});

function cornerOccupied(state, x, y) {
  // Out-of-bounds corners count as occupied under the 3-corner rule.
  if (x < 0 || x >= BOARD_COLS || y < 0 || y >= BOARD_ROWS) return true;
  return state.board[y][x] !== null;
}

/**
 * Guideline 3-corner T-Spin detection.
 *
 * Full T-Spin when both front corners are filled, or when the rotation used
 * the fifth kick (kickIndex 4). Otherwise 3 filled corners with one front
 * corner is a T-Spin Mini.
 */
export function detectTSpin(state) {
  if (!isPlainObject(state) || !isValidPiece(state.current)) return null;
  if (state.current.type !== 'T') return null;
  if (state.lastAction !== 'rotate') return null;

  const centerX = state.current.x + 1;
  const centerY = state.current.y + 1;
  const corners = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];
  const occupied = corners.map(([dx, dy]) => cornerOccupied(state, centerX + dx, centerY + dy));
  const occupiedCount = occupied.filter(Boolean).length;
  if (occupiedCount < 3) return null;

  const front = T_FRONT_CORNERS[mod4(state.current.rotation)] || T_FRONT_CORNERS[0];
  const frontOccupied = front.map(([dx, dy]) => cornerOccupied(state, centerX + dx, centerY + dy));
  const frontCount = frontOccupied.filter(Boolean).length;
  const kickIndex = Number.isInteger(state.lastKickIndex) ? state.lastKickIndex : -1;
  // The fifth kick only upgrades a 90-degree spin to a full T-Spin. The
  // practical 180 table reuses indices 4/5 for a left/right pair, so treating
  // them the same would make the 180 kick asymmetric.
  const lastRotateTurns =
    state.lastRotateTurns === 2 || state.lastRotateTurns === -2 ? 2 : 1;
  const full = frontCount === 2 || (kickIndex === 4 && lastRotateTurns === 1);

  return {
    full,
    mini: !full,
    occupiedCount,
    frontCount,
    kickIndex,
    corners: { nw: occupied[0], ne: occupied[1], sw: occupied[2], se: occupied[3] },
  };
}

/* ------------------------------------------------------------------ *
 * Scoring
 * ------------------------------------------------------------------ */

export function clearActionFor(tspin, lines) {
  if (tspin) {
    const full = Boolean(tspin.full);
    if (lines <= 0) return full ? 'tspin_zero' : 'tspin_mini';
    if (lines === 1) return full ? 'tspin_single' : 'tspin_mini_single';
    if (lines === 2) return full ? 'tspin_double' : 'tspin_mini_double';
    return full ? 'tspin_triple' : 'tspin_mini_triple';
  }
  if (lines === 1) return 'single';
  if (lines === 2) return 'double';
  if (lines === 3) return 'triple';
  if (lines >= 4) return 'tetris';
  return null;
}

export function actionLabel(action) {
  return ACTION_LABELS[action] || '';
}

export function isDifficultClear(action) {
  return (
    action === 'tetris' ||
    action === 'tspin_single' ||
    action === 'tspin_double' ||
    action === 'tspin_triple' ||
    action === 'tspin_mini_single' ||
    action === 'tspin_mini_double' ||
    action === 'tspin_mini_triple'
  );
}

/**
 * Scores one lock.
 *
 * @param {object} input
 * @param {string|null} input.action clear action id
 * @param {number} input.lines cleared rows
 * @param {boolean} input.b2b whether the previous difficult clear chained
 * @param {number} input.combo consecutive clear count INCLUDING this one
 * @param {number} input.level current level
 * @returns {{points:number, base:number, b2bApplied:boolean, comboBonus:number, difficult:boolean}}
 */
export function scoreClear({ action, lines, b2b = false, combo = 0, level = 1 }) {
  if (!action) {
    return { points: 0, base: 0, b2bApplied: false, comboBonus: 0, difficult: false };
  }
  const safeLevel = Math.max(1, Math.floor(Number(level) || 1));
  const baseTable = BASE_CLEAR_SCORES[action] || 0;
  const difficult = isDifficultClear(action) && Number(lines) > 0;
  const b2bApplied = Boolean(b2b) && difficult && Number(lines) > 0;
  let base = baseTable * safeLevel;
  if (b2bApplied) base = Math.round(base * B2B_MULTIPLIER);
  const safeCombo = Math.max(0, Math.floor(Number(combo) || 0));
  const comboBonus =
    notClearing(action) || safeCombo <= 1
      ? 0
      : COMBO_BONUS_PER_LEVEL * (safeCombo - 1) * safeLevel;
  return {
    points: base + comboBonus,
    base,
    b2bApplied,
    comboBonus,
    difficult: Boolean(difficult),
  };
}

function notClearing(action) {
  return action === 'tspin_zero' || action === 'tspin_mini';
}

/* ------------------------------------------------------------------ *
 * Locking
 * ------------------------------------------------------------------ */

function clearFullRows(board) {
  const remaining = [];
  const clearedRows = [];
  for (let y = 0; y < BOARD_ROWS; y += 1) {
    const full = board[y].every((cell) => cell !== null);
    if (full) {
      clearedRows.push(y);
    } else {
      remaining.push(board[y].slice());
    }
  }
  while (remaining.length < BOARD_ROWS) {
    remaining.unshift(new Array(BOARD_COLS).fill(null));
  }
  return { board: remaining, lines: clearedRows.length, clearedRows };
}

function lockCurrent(state) {
  const next = copyState(state, true);
  const cells = getPieceCells(next.current);
  const tspin = detectTSpin(next);
  const events = [];

  // Guideline lock-out: a piece that locks entirely above the visible well
  // (the hidden spawn buffer) ends the run even when no cell is above y=0.
  const allAboveWell = cells.every((cell) => cell.y < HIDDEN_ROWS);
  if (cells.some((cell) => cell.y < 0) || allAboveWell) {
    next.status = 'gameover';
    next.lockElapsedMs = 0;
    next.grounded = false;
    events.push({ type: 'LOCK_OUT', cells });
    events.push({ type: 'GAMEOVER', score: next.score, lines: next.lines });
    return { state: next, events };
  }

  for (const cell of cells) {
    if (cell.y >= 0 && cell.y < BOARD_ROWS && cell.x >= 0 && cell.x < BOARD_COLS) {
      next.board[cell.y][cell.x] = next.current.type;
    }
  }

  const cleared = clearFullRows(next.board);
  next.board = cleared.board;
  const lines = cleared.lines;
  next.combo = lines > 0 ? next.combo + 1 : 0;

  const action = clearActionFor(tspin, lines);
  const b2bWasActive = next.b2b;
  const scoring = scoreClear({
    action,
    lines,
    b2b: b2bWasActive,
    combo: next.combo,
    level: next.level,
  });
  addScore(next, scoring.points);

  next.lines += lines;
  next.level = levelForLines(next.lines);
  next.lastClear = action
    ? {
        action,
        label: actionLabel(action),
        lines,
        points: scoring.points,
        base: scoring.base,
        b2b: scoring.b2bApplied,
        combo: next.combo,
        difficult: scoring.difficult,
        level: next.level,
        clearedRows: cleared.clearedRows.slice(),
      }
    : null;

  if (lines > 0) {
    next.b2b = Boolean(scoring.difficult);
  }

  next.canHold = true;
  next.lockElapsedMs = 0;
  next.lockResets = 0;
  next.gravityAccumMs = 0;
  next.grounded = false;
  next.lastAction = 'none';
  next.lastKickIndex = -1;
  next.lastRotation = 0;
  next.lastRotateTurns = 0;

  events.push({
    type: 'LOCK',
    cells,
    lines,
    tspin: Boolean(tspin),
    action,
    points: scoring.points,
    b2b: scoring.b2bApplied,
    combo: next.combo,
    level: next.level,
  });

  if (tspin) {
    events.push({
      type: 'TSPIN',
      tspin: tspin.full ? 'full' : 'mini',
      lines,
      kickIndex: tspin.kickIndex,
      corners: tspin.corners,
      action,
    });
  }
  if (lines > 0) {
    events.push({
      type: 'CLEAR',
      action,
      label: actionLabel(action),
      lines,
      points: scoring.points,
      base: scoring.base,
      combo: next.combo,
      comboBonus: scoring.comboBonus,
      b2b: scoring.b2bApplied,
      difficult: scoring.difficult,
      level: next.level,
      clearedRows: cleared.clearedRows.slice(),
    });
    if (action === 'tetris') events.push({ type: 'TETRIS', lines });
    if (scoring.b2bApplied) events.push({ type: 'B2B', action, points: scoring.points });
    if (next.combo >= 2) events.push({ type: 'COMBO', combo: next.combo });
  }

  const spawned = spawnNextPiece(next, { graceMs: SPAWN_GRACE_MS });
  if (!spawned.ok) {
    events.push({ type: 'GAMEOVER', score: next.score, lines: next.lines });
  }
  return { state: next, events };
}

/* ------------------------------------------------------------------ *
 * Movement / rotation
 * ------------------------------------------------------------------ */

/**
 * Guideline Extended Placement: reaching a new deepest row clears the 15-move
 * lock-reset counter, while staying at or above the prior lowest row keeps it.
 */
function trackLowestRow(state, prevY) {
  const baseline = Number.isInteger(state.lowestY) ? Math.max(state.lowestY, prevY) : prevY;
  if (state.current.y > baseline) {
    state.lowestY = state.current.y;
    state.lockResets = 0;
  } else {
    state.lowestY = baseline;
  }
}

function refreshGrounding(state, options = {}) {
  const wasGrounded = Boolean(state.grounded);
  const grounded = isGroundedPiece(state.board, state.current);
  state.grounded = grounded;

  if (!grounded) {
    // Stepping off a ledge at the same height consumes a lock reset so sliding
    // on/off a step cannot stall lock delay forever.
    if (wasGrounded && options.resetLock && state.lockResets < MAX_LOCK_RESETS) {
      state.lockResets += 1;
      state.lockElapsedMs = 0;
    }
    return;
  }

  if (!wasGrounded) {
    if (options.resetLock) {
      if (state.lockResets < MAX_LOCK_RESETS) {
        state.lockElapsedMs = 0;
      }
    } else {
      state.lockElapsedMs = 0;
    }
    return;
  }

  if (options.resetLock && state.lockResets < MAX_LOCK_RESETS) {
    state.lockElapsedMs = 0;
    state.lockResets += 1;
  }
}

function moveHorizontal(state, dx) {
  const next = copyState(state);
  if (!canMovePiece(next.board, next.current, dx, 0)) {
    return { state: next, events: [{ type: 'MOVE_BLOCKED', dx }] };
  }
  next.current.x += dx;
  next.lastAction = 'move';
  refreshGrounding(next, { resetLock: true });
  return {
    state: next,
    events: [
      {
        type: 'MOVE',
        dx,
        cells: getPieceCells(next.current),
        grounded: next.grounded,
        lockResets: next.lockResets,
      },
    ],
  };
}

function getKickList(type, from, to) {
  if (type === 'O') return [[0, 0]];
  if (to === mod4(from + 2)) {
    return type === 'I' ? SRS_KICKS_180_I : SRS_KICKS_180;
  }
  if (type === 'I') return SRS_KICKS_I[`${from}>${to}`] || [[0, 0]];
  return SRS_KICKS_JLSTZ[`${from}>${to}`] || [[0, 0]];
}

/**
 * Rotates the current piece. `direction` may be 1 (CW), -1 (CCW) or 2 (180).
 * Returns the first SRS kick that fits, and records `kickIndex` for T-Spins.
 */
export function rotatePiece(state, direction) {
  const next = copyState(state);
  const from = mod4(next.current.rotation);
  const is180 = direction === 2 || direction === -2 || direction === '180';
  let to;
  if (is180) {
    to = mod4(from + 2);
  } else if (direction === -1 || direction === 'ccw' || direction === 'left') {
    to = mod4(from - 1);
  } else {
    to = mod4(from + 1);
  }

  const kicks = getKickList(next.current.type, from, to);
  for (let kickIndex = 0; kickIndex < kicks.length; kickIndex += 1) {
    const [dx, dy] = kicks[kickIndex];
    const candidate = {
      ...next.current,
      rotation: to,
      x: next.current.x + dx,
      y: next.current.y + dy,
    };
    if (!collides(next.board, candidate)) {
      const prevY = next.current.y;
      next.current = candidate;
      next.lastAction = 'rotate';
      next.lastKickIndex = kickIndex;
      next.lastRotation = to;
      next.lastRotateTurns = is180 ? 2 : 1;
      trackLowestRow(next, prevY);
      refreshGrounding(next, { resetLock: true });
      return {
        state: next,
        events: [
          {
            type: 'ROTATE',
            direction: to,
            from,
            kickIndex,
            kick: [dx, dy],
            cells: getPieceCells(next.current),
            grounded: next.grounded,
            lockResets: next.lockResets,
          },
        ],
      };
    }
  }

  return {
    state: next,
    events: [{ type: 'ROTATE_BLOCKED', direction: to, from }],
  };
}

function softDrop(state) {
  const next = copyState(state);
  if (!canMovePiece(next.board, next.current, 0, 1)) {
    refreshGrounding(next, { resetLock: false });
    return {
      state: next,
      events: [{ type: 'SOFT_DROP_BLOCKED', grounded: next.grounded }],
    };
  }
  const prevY = next.current.y;
  next.current.y += 1;
  next.spawnGraceMs = 0;
  next.lastAction = 'softdrop';
  addScore(next, 1);
  trackLowestRow(next, prevY);
  refreshGrounding(next, { resetLock: false });
  return {
    state: next,
    events: [
      {
        type: 'SOFT_DROP',
        cells: getPieceCells(next.current),
        points: 1,
        grounded: next.grounded,
      },
    ],
  };
}

function hardDrop(state) {
  const next = copyState(state);
  const distance = getDropDistance(next.board, next.current);
  next.current.y += distance;
  addScore(next, distance * 2);
  // A zero-distance hard drop (already grounded after the rotation) keeps
  // lastAction/lastKickIndex, so it still locks as a T-Spin. Any real fall
  // between the rotation and the lock invalidates the spin, otherwise
  // high-air rotations become fake T-Spins.
  if (distance > 0) {
    next.lastAction = 'harddrop';
    next.lastKickIndex = -1;
    next.lastRotateTurns = 0;
  }
  next.grounded = true;
  next.lockElapsedMs = 0;
  const result = lockCurrent(next);
  const events = [
    {
      type: 'HARD_DROP',
      distance,
      points: distance * 2,
    },
    ...result.events,
  ];
  return { state: result.state, events };
}

function holdPiece(state) {
  const next = copyState(state);
  if (!next.canHold) {
    return { state: next, events: [{ type: 'HOLD_BLOCKED' }] };
  }
  const previousType = next.current.type;
  let spawnType;
  if (next.hold === null) {
    next.hold = previousType;
    spawnType = next.next.shift() || null;
    if (spawnType) {
      const filled = fillNextQueue(next.next, next.bag, next.rngState, NEXT_COUNT);
      next.next = filled.next;
      next.bag = filled.bag;
      next.rngState = filled.rngState;
    }
  } else {
    spawnType = next.hold;
    next.hold = previousType;
  }
  next.canHold = false;
  if (!spawnType) {
    return {
      state: next,
      events: [{ type: 'HOLD', from: previousType, to: null }],
    };
  }
  const spawned = spawnInto(next, spawnType);
  const events = [
    {
      type: 'HOLD',
      from: previousType,
      to: spawnType,
      cells: getPieceCells(next.current),
    },
    ...spawned.events,
  ];
  if (!spawned.ok) {
    events.push({ type: 'GAMEOVER', score: next.score, lines: next.lines });
  }
  return { state: next, events };
}

/* ------------------------------------------------------------------ *
 * Ticks: gravity + lock delay
 * ------------------------------------------------------------------ */

function tickState(state, deltaMs) {
  const next = copyState(state);
  if (next.status !== 'playing') {
    return { state: next, events: [{ type: 'TICK_IGNORED', reason: next.status }] };
  }

  let budget = Math.max(0, Number(deltaMs) || 0);
  const gravityMs = getGravityMs(next.level);
  let changed = false;
  let lockTriggered = false;

  // Guard against pathological deltas (a tab restored weeks later, or a test
  // passing Infinity) while still respecting the requested elapsed time.
  const maxIterations = 4096;
  let iterations = 0;

  while (budget > 0 && iterations < maxIterations && next.status === 'playing') {
    iterations += 1;

    if (next.grounded) {
      next.spawnGraceMs = 0;
      next.lockElapsedMs += budget;
      budget = 0;
      if (next.lockElapsedMs >= LOCK_DELAY_MS) {
        lockTriggered = true;
      }
      break;
    }

    if ((next.spawnGraceMs || 0) > 0) {
      const grace = next.spawnGraceMs;
      if (budget < grace) {
        next.spawnGraceMs = grace - budget;
        budget = 0;
        break;
      }
      budget -= grace;
      next.spawnGraceMs = 0;
      if (budget <= 0) break;
    }

    const wait = Math.max(1, gravityMs - next.gravityAccumMs);
    if (budget < wait) {
      next.gravityAccumMs += budget;
      budget = 0;
      break;
    }

    budget -= wait;
    next.gravityAccumMs = 0;
    if (canMovePiece(next.board, next.current, 0, 1)) {
      const prevY = next.current.y;
      next.current.y += 1;
      changed = true;
      next.lockElapsedMs = 0;
      next.lastAction = 'none';
      next.lastKickIndex = -1;
      next.lastRotateTurns = 0;
      trackLowestRow(next, prevY);
      next.grounded = isGroundedPiece(next.board, next.current);
    } else {
      next.grounded = true;
      next.lockElapsedMs = 0;
      next.gravityAccumMs = 0;
    }
  }

  if (lockTriggered) {
    return lockCurrent(next);
  }

  return {
    state: next,
    events: [
      {
        type: 'TICK',
        changed,
        grounded: next.grounded,
        lockElapsedMs: next.lockElapsedMs,
      },
    ],
  };
}

/* ------------------------------------------------------------------ *
 * Pause / new game
 * ------------------------------------------------------------------ */

function pauseState(state) {
  const next = copyState(state);
  if (next.status !== 'playing') {
    return { state: next, events: [{ type: 'PAUSE_IGNORED', status: next.status }] };
  }
  next.status = 'paused';
  return { state: next, events: [{ type: 'PAUSED' }] };
}

function resumeState(state) {
  const next = copyState(state);
  if (next.status !== 'paused') {
    return { state: next, events: [{ type: 'RESUME_IGNORED', status: next.status }] };
  }
  next.status = 'playing';
  next.gravityAccumMs = 0;
  next.spawnGraceMs = 0;
  next.grounded = isGroundedPiece(next.board, next.current);
  return { state: next, events: [{ type: 'RESUMED' }] };
}

function newGameState(state, options = {}) {
  const fresh = createInitialTetrisState({
    seed: options.seed ?? Date.now(),
    bestScore: Math.max(state?.bestScore || 0, state?.score || 0),
    status: 'playing',
  });
  fresh.bestLines = Math.max(state?.bestLines || 0, state?.lines || 0);
  fresh.bestLevel = Math.max(state?.bestLevel || 0, state?.level || 1);
  return { state: fresh, events: [{ type: 'NEW_GAME', seed: fresh.seed }] };
}

/* ------------------------------------------------------------------ *
 * Command dispatch
 * ------------------------------------------------------------------ */

function normalizeRotation(command) {
  const raw = command.direction ?? command.dir ?? command.rotation ?? command.turns;
  if (raw === -1 || raw === 3 || raw === 'ccw' || raw === 'left') return -1;
  if (raw === 2 || raw === -2 || raw === '180' || raw === 'flip') return 2;
  return 1;
}

/**
 * Main pure command entry point.
 *
 * Supported command types:
 *  - MOVE {direction:'left'|'right'} / LEFT / RIGHT
 *  - ROTATE {direction:1|-1|2|cw|ccw|180} / ROTATE_CW / ROTATE_CCW / ROTATE_180
 *  - SOFT_DROP / DOWN, HARD_DROP / DROP
 *  - HOLD, PAUSE, RESUME, TOGGLE_PAUSE
 *  - TICK {deltaMs}
 *  - NEW_GAME / RESET {seed?}
 */
export function dispatchTetrisCommand(state, command) {
  if (!isPlainObject(state) || !isPlainObject(command)) {
    return { state, events: [{ type: 'INVALID_STATE' }] };
  }
  const type = String(command.type || '').toUpperCase();

  switch (type) {
    case 'MOVE': {
      if (state.status !== 'playing') {
        return { state: copyState(state), events: [{ type: 'MOVE_IGNORED', status: state.status }] };
      }
      const direction = String(command.direction || '').toLowerCase();
      const dx = direction === 'left' || command.dx === -1 ? -1 : 1;
      return moveHorizontal(state, dx);
    }
    case 'LEFT':
    case 'MOVE_LEFT':
      if (state.status !== 'playing') {
        return { state: copyState(state), events: [{ type: 'MOVE_IGNORED', status: state.status }] };
      }
      return moveHorizontal(state, -1);
    case 'RIGHT':
    case 'MOVE_RIGHT':
      if (state.status !== 'playing') {
        return { state: copyState(state), events: [{ type: 'MOVE_IGNORED', status: state.status }] };
      }
      return moveHorizontal(state, 1);
    case 'ROTATE':
    case 'ROTATE_CW':
    case 'CW':
    case 'ROTATE_CCW':
    case 'CCW':
    case 'ROTATE_180':
    case 'FLIP':
    case 'FLIP180': {
      if (state.status !== 'playing') {
        return { state: copyState(state), events: [{ type: 'ROTATE_IGNORED', status: state.status }] };
      }
      let direction = normalizeRotation(command);
      if (type === 'ROTATE_CCW' || type === 'CCW') direction = -1;
      else if (type === 'ROTATE_CW' || type === 'CW') direction = 1;
      else if (type === 'ROTATE_180' || type === 'FLIP' || type === 'FLIP180') direction = 2;
      return rotatePiece(state, direction);
    }
    case 'SOFT_DROP':
    case 'DOWN':
    case 'MOVE_DOWN':
      if (state.status !== 'playing') {
        return { state: copyState(state), events: [{ type: 'SOFT_DROP_IGNORED', status: state.status }] };
      }
      return softDrop(state);
    case 'HARD_DROP':
    case 'DROP': {
      if (state.status !== 'playing') {
        return { state: copyState(state), events: [{ type: 'HARD_DROP_IGNORED', status: state.status }] };
      }
      return hardDrop(state);
    }
    case 'HOLD':
    case 'SWAP':
      if (state.status !== 'playing') {
        return { state: copyState(state), events: [{ type: 'HOLD_IGNORED', status: state.status }] };
      }
      return holdPiece(state);
    case 'TICK':
    case 'TICKS': {
      const deltaMs = Number(command.deltaMs ?? command.ms ?? command.delta ?? 0);
      return tickState(state, deltaMs);
    }
    case 'PAUSE':
      return pauseState(state);
    case 'RESUME':
      return resumeState(state);
    case 'TOGGLE_PAUSE':
      return state.status === 'playing' ? pauseState(state) : resumeState(state);
    case 'NEW_GAME':
    case 'RESET':
    case 'RESTART':
      return newGameState(state, command);
    default:
      return { state: copyState(state), events: [{ type: 'UNKNOWN_COMMAND', command: type }] };
  }
}

export const TETRIS_PIECES = PIECES;
export const TETRIS_SHAPES = SHAPES;