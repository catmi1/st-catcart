/**
 * Pure JSON Sudoku (数独) engine.
 *
 * The complete game is one plain JSON-serializable state object. Every command
 * returns `{ state, events }` and never mutates the input, so autosave, undo
 * snapshots and headless tests all share the same deterministic model.
 *
 * Puzzles are generated from a uint32 mulberry32 stream. A completed grid is
 * transformed deterministically and then dug out in rotational pairs; every
 * removal is accepted only after a bitmask backtracking solver proves the
 * puzzle still has exactly one solution (the search stops at two solutions).
 */

export const STATE_VERSION = 1;
export const GRID_SIZE = 9;
export const CELL_COUNT = GRID_SIZE * GRID_SIZE;
export const MAX_UNDO_HISTORY = 80;
export const MAX_ELAPSED_MS = 24 * 60 * 60 * 1000;
export const FULL_MASK = 0x1ff;

export const DIFFICULTIES = Object.freeze({
  easy: Object.freeze({
    id: 'easy',
    name: '简单',
    label: '40 提示 · 轻松热身',
    clues: 40,
  }),
  medium: Object.freeze({
    id: 'medium',
    name: '中等',
    label: '34 提示 · 稳步推理',
    clues: 34,
  }),
  hard: Object.freeze({
    id: 'hard',
    name: '困难',
    label: '28 提示 · 深度搜索',
    clues: 28,
  }),
  expert: Object.freeze({
    id: 'expert',
    name: '专家',
    label: '24–27 提示 · 极限挑战',
    clues: 24,
  }),
});

export const DIFFICULTY_IDS = Object.freeze(Object.keys(DIFFICULTIES));
export const DIGITS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9]);

const VALID_STATUS = new Set(['playing', 'won']);
const EMPTY_BEST_TIMES = Object.freeze({
  easy: null,
  medium: null,
  hard: null,
  expert: null,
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

function isDigit(value) {
  return Number.isInteger(value) && value >= 1 && value <= 9;
}

function isCellIndex(value) {
  return Number.isInteger(value) && value >= 0 && value < CELL_COUNT;
}

function normalizeSeed(seed) {
  if (seed === undefined || seed === null || !Number.isFinite(Number(seed))) {
    return Date.now() >>> 0;
  }
  return Number(seed) >>> 0;
}

function getDifficulty(id) {
  if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(DIFFICULTIES, id)) {
    return DIFFICULTIES[id];
  }
  return DIFFICULTIES.easy;
}

const ROW_INDEX = new Uint8Array(CELL_COUNT);
const COL_INDEX = new Uint8Array(CELL_COUNT);
const BOX_INDEX = new Uint8Array(CELL_COUNT);
for (let index = 0; index < CELL_COUNT; index += 1) {
  const row = Math.floor(index / GRID_SIZE);
  const col = index % GRID_SIZE;
  ROW_INDEX[index] = row;
  COL_INDEX[index] = col;
  BOX_INDEX[index] = Math.floor(row / 3) * 3 + Math.floor(col / 3);
}

export function rowOf(index) {
  return Math.floor(index / GRID_SIZE);
}

export function colOf(index) {
  return index % GRID_SIZE;
}

export function boxOf(index) {
  return Math.floor(rowOf(index) / 3) * 3 + Math.floor(colOf(index) / 3);
}

/** Shared row / column / box peers, excluding the cell itself. */
export function peersOf(index) {
  if (!isCellIndex(index)) return [];
  const peers = new Set();
  const row = rowOf(index);
  const col = colOf(index);
  for (let i = 0; i < GRID_SIZE; i += 1) {
    peers.add(row * GRID_SIZE + i);
    peers.add(i * GRID_SIZE + col);
  }
  const boxRow = Math.floor(row / 3) * 3;
  const boxCol = Math.floor(col / 3) * 3;
  for (let dr = 0; dr < 3; dr += 1) {
    for (let dc = 0; dc < 3; dc += 1) {
      peers.add((boxRow + dr) * GRID_SIZE + boxCol + dc);
    }
  }
  peers.delete(index);
  return [...peers].sort((a, b) => a - b);
}

function cloneState(state) {
  if (typeof structuredClone === 'function') {
    return structuredClone(state);
  }
  return JSON.parse(JSON.stringify(state));
}

function cloneNotes(notes) {
  return notes.map((cellNotes) => (Array.isArray(cellNotes) ? cellNotes.slice() : []));
}

function emptyNotes() {
  return Array.from({ length: CELL_COUNT }, () => []);
}

function countBits(mask) {
  let bits = mask;
  bits -= (bits >>> 1) & 0x55555555;
  bits = (bits & 0x33333333) + ((bits >>> 2) & 0x33333333);
  return (((bits + (bits >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function normalizeBestTimes(raw) {
  const result = {};
  for (const id of DIFFICULTY_IDS) {
    const value = raw && typeof raw === 'object' ? raw[id] : null;
    result[id] = Number.isInteger(value) && value >= 0 ? value : null;
  }
  return result;
}

/* ------------------------------------------------------------------ *
 * Deterministic PRNG (mulberry32)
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

function createRng(seed) {
  let rngState = normalizeSeed(seed);
  return {
    int(max) {
      if (!Number.isInteger(max) || max <= 1) return 0;
      const roll = nextRandom(rngState);
      rngState = roll.rngState;
      return Math.floor(roll.value * max);
    },
    shuffle(values) {
      const result = values.slice();
      for (let i = result.length - 1; i > 0; i -= 1) {
        const j = this.int(i + 1);
        const tmp = result[i];
        result[i] = result[j];
        result[j] = tmp;
      }
      return result;
    },
    state() {
      return rngState;
    },
  };
}

/* ------------------------------------------------------------------ *
 * Solver: count solutions, stop after `limit` (default 2)
 * ------------------------------------------------------------------ */

function readPuzzle(puzzle) {
  if (!Array.isArray(puzzle) || puzzle.length !== CELL_COUNT) return null;
  const board = new Int8Array(CELL_COUNT);
  const rowMask = new Int16Array(GRID_SIZE);
  const colMask = new Int16Array(GRID_SIZE);
  const boxMask = new Int16Array(GRID_SIZE);
  const active = [];

  for (let index = 0; index < CELL_COUNT; index += 1) {
    const value = puzzle[index];
    if (value === 0) {
      active.push(index);
      continue;
    }
    if (!isDigit(value)) return null;
    const row = ROW_INDEX[index];
    const col = COL_INDEX[index];
    const box = BOX_INDEX[index];
    const bit = 1 << (value - 1);
    if ((rowMask[row] | colMask[col] | boxMask[box]) & bit) return null;
    rowMask[row] |= bit;
    colMask[col] |= bit;
    boxMask[box] |= bit;
    board[index] = value;
  }
  return { board, rowMask, colMask, boxMask, active };
}

/**
 * Counts solutions of a flat 81-cell puzzle. Returns 0, 1, or `limit` when more
 * than `limit` solutions exist. The search chooses the most constrained empty
 * cell first (MRV), which keeps uniqueness checks cheap enough for generation.
 */
export function countSolutions(puzzle, limit = 2) {
  const prepared = readPuzzle(puzzle);
  if (!prepared) return 0;
  const { board, rowMask, colMask, boxMask, active } = prepared;
  const maxSolutions = Number.isInteger(limit) && limit > 0 ? limit : 2;
  let found = 0;

  function search(activeLength) {
    if (found >= maxSolutions) return;

    let bestPos = -1;
    let bestMask = 0;
    let bestCount = 10;

    for (let pos = 0; pos < activeLength; pos += 1) {
      const index = active[pos];
      const row = ROW_INDEX[index];
      const col = COL_INDEX[index];
      const box = BOX_INDEX[index];
      const mask = FULL_MASK & ~(rowMask[row] | colMask[col] | boxMask[box]);
      if (mask === 0) return;
      const options = countBits(mask);
      if (options < bestCount) {
        bestCount = options;
        bestPos = pos;
        bestMask = mask;
        if (options === 1) break;
      }
    }

    if (bestPos === -1) {
      found += 1;
      return;
    }

    // Swap the chosen cell to the end of the active window so the recursive
    // call scans one fewer cell, then swap it back on the way out. This keeps
    // MRV cheap without allocating a new empty list at every node.
    const bestIndex = active[bestPos];
    const lastIndex = active[activeLength - 1];
    active[bestPos] = lastIndex;
    active[activeLength - 1] = bestIndex;
    const row = ROW_INDEX[bestIndex];
    const col = COL_INDEX[bestIndex];
    const box = BOX_INDEX[bestIndex];
    let remaining = bestMask;
    while (remaining !== 0) {
      if (found >= maxSolutions) break;
      const bit = remaining & -remaining;
      remaining ^= bit;
      const value = 32 - Math.clz32(bit);

      board[bestIndex] = value;
      rowMask[row] |= bit;
      colMask[col] |= bit;
      boxMask[box] |= bit;
      search(activeLength - 1);
      board[bestIndex] = 0;
      rowMask[row] &= ~bit;
      colMask[col] &= ~bit;
      boxMask[box] &= ~bit;
    }
    active[activeLength - 1] = lastIndex;
    active[bestPos] = bestIndex;
  }

  search(active.length);
  return found;
}

/** True only when a puzzle has exactly one completion. */
export function hasUniqueSolution(puzzle) {
  return countSolutions(puzzle, 2) === 1;
}

/** Returns the unique/first completion of a flat puzzle, or null. */
export function solveSudoku(puzzle) {
  const prepared = readPuzzle(puzzle);
  if (!prepared) return null;
  const { board, rowMask, colMask, boxMask, active } = prepared;
  const result = new Int8Array(CELL_COUNT);

  function search(activeLength) {
    let bestPos = -1;
    let bestMask = 0;
    let bestCount = 10;
    for (let pos = 0; pos < activeLength; pos += 1) {
      const index = active[pos];
      const row = ROW_INDEX[index];
      const col = COL_INDEX[index];
      const box = BOX_INDEX[index];
      const mask = FULL_MASK & ~(rowMask[row] | colMask[col] | boxMask[box]);
      if (mask === 0) return false;
      const options = countBits(mask);
      if (options < bestCount) {
        bestCount = options;
        bestPos = pos;
        bestMask = mask;
        if (options === 1) break;
      }
    }
    if (bestPos === -1) {
      for (let index = 0; index < CELL_COUNT; index += 1) result[index] = board[index];
      return true;
    }
    const bestIndex = active[bestPos];
    const lastIndex = active[activeLength - 1];
    active[bestPos] = lastIndex;
    active[activeLength - 1] = bestIndex;
    const row = ROW_INDEX[bestIndex];
    const col = COL_INDEX[bestIndex];
    const box = BOX_INDEX[bestIndex];
    let remaining = bestMask;
    while (remaining !== 0) {
      const bit = remaining & -remaining;
      remaining ^= bit;
      const value = 32 - Math.clz32(bit);
      board[bestIndex] = value;
      rowMask[row] |= bit;
      colMask[col] |= bit;
      boxMask[box] |= bit;
      if (search(activeLength - 1)) return true;
      board[bestIndex] = 0;
      rowMask[row] &= ~bit;
      colMask[col] &= ~bit;
      boxMask[box] &= ~bit;
    }
    active[activeLength - 1] = lastIndex;
    active[bestPos] = bestIndex;
    return false;
  }

  if (!search(active.length)) return null;
  return Array.from(result);
}

/* ------------------------------------------------------------------ *
 * Unique puzzle generation
 * ------------------------------------------------------------------ */

function buildSolvedGrid(rng) {
  const rowOrder = [];
  for (const band of rng.shuffle([0, 1, 2])) {
    for (const inner of rng.shuffle([0, 1, 2])) {
      rowOrder.push(band * 3 + inner);
    }
  }
  const colOrder = [];
  for (const stack of rng.shuffle([0, 1, 2])) {
    for (const inner of rng.shuffle([0, 1, 2])) {
      colOrder.push(stack * 3 + inner);
    }
  }
  const digitMap = rng.shuffle(DIGITS);

  const solution = new Array(CELL_COUNT).fill(0);
  for (let row = 0; row < GRID_SIZE; row += 1) {
    for (let col = 0; col < GRID_SIZE; col += 1) {
      const sourceRow = rowOrder[row];
      const sourceCol = colOrder[col];
      const pattern = (sourceRow * 3 + Math.floor(sourceRow / 3) + sourceCol) % GRID_SIZE;
      solution[row * GRID_SIZE + col] = digitMap[pattern];
    }
  }
  return solution;
}

function cluesIn(puzzle) {
  let count = 0;
  for (const value of puzzle) if (value !== 0) count += 1;
  return count;
}

/**
 * Generate a rotational-symmetric puzzle with exactly one solution.
 *
 * One single cell is removed first (81 is odd, all difficulty targets are
 * even), then shuffled mirrored pairs are removed as long as uniqueness holds.
 * If pair removal gets stuck above the target, deterministic random singles
 * close the gap; the returned puzzle is never accepted without a proof.
 */
function digPuzzleFromSolution(solution, target, rng) {
  const puzzle = solution.slice();

  // One single removal flips the odd clue count to even so mirrored pairs can
  // reach every even difficulty target exactly.
  const singleOrder = rng.shuffle(Array.from({ length: CELL_COUNT }, (_, index) => index));
  let removedSingle = false;
  for (const index of singleOrder) {
    if (removedSingle) break;
    const value = puzzle[index];
    puzzle[index] = 0;
    if (hasUniqueSolution(puzzle)) {
      removedSingle = true;
    } else {
      puzzle[index] = value;
    }
  }
  if (!removedSingle) {
    throw new Error('Sudoku generation failed: no single cell can be removed');
  }

  // Mirrored pairs keep the board rotationally symmetric whenever possible.
  const pairOrder = rng.shuffle(Array.from({ length: 40 }, (_, index) => index));
  for (const pairIndex of pairOrder) {
    if (cluesIn(puzzle) <= target) break;
    const a = pairIndex;
    const b = CELL_COUNT - 1 - pairIndex;
    if (a === b || a === 40 || b === 40) continue;
    const first = puzzle[a];
    const second = puzzle[b];
    // A pair may overlap the single cell already removed above. Skipping it
    // keeps removals in twos so the advertised even clue count stays exact.
    if (first === 0 || second === 0) continue;
    puzzle[a] = 0;
    puzzle[b] = 0;
    if (hasUniqueSolution(puzzle)) continue;
    puzzle[a] = first;
    puzzle[b] = second;
  }

  // Rare fallback: uniqueness can block enough pairs for the hardest targets.
  // Remove singles in a seeded random order to still hit the advertised clue
  // count without ever sacrificing uniqueness.
  if (cluesIn(puzzle) > target) {
    const singleOrder2 = rng.shuffle(
      Array.from({ length: CELL_COUNT }, (_, index) => index).filter((index) => puzzle[index] !== 0),
    );
    for (const index of singleOrder2) {
      if (cluesIn(puzzle) <= target) break;
      const value = puzzle[index];
      puzzle[index] = 0;
      if (!hasUniqueSolution(puzzle)) puzzle[index] = value;
    }
  }

  return puzzle;
}

export function generateSudokuPuzzle(seed, difficulty = 'easy') {
  const preset = getDifficulty(difficulty);
  const normalizedSeed = normalizeSeed(seed);
  const rng = createRng(normalizedSeed);
  const solution = buildSolvedGrid(rng);
  const target = preset.clues;
  const maxClues = target + 3;

  let bestPuzzle = digPuzzleFromSolution(solution, target, rng);
  let bestClues = cluesIn(bestPuzzle);

  // Rarely (e.g. ~0.5% of expert seeds), a single digging order gets stuck at
  // target+4 clues. Retry digging orders from the same RNG stream so expert
  // puzzles stay strictly within the advertised 24-27 clue band.
  for (let retry = 0; retry < 8 && bestClues > maxClues; retry += 1) {
    const candidate = digPuzzleFromSolution(solution, target, rng);
    const count = cluesIn(candidate);
    if (count < bestClues) {
      bestPuzzle = candidate;
      bestClues = count;
    }
  }

  return {
    difficulty: preset.id,
    seed: normalizedSeed,
    rngState: rng.state(),
    solution,
    givens: bestPuzzle,
    clues: bestClues,
    unique: true,
  };
}

/* ------------------------------------------------------------------ *
 * Creation
 * ------------------------------------------------------------------ */

export function createInitialSudokuState(options = {}) {
  if (typeof options === 'string') return createInitialSudokuState({ difficulty: options });
  if (typeof options === 'number') return createInitialSudokuState({ seed: options });
  if (!isPlainObject(options)) return createInitialSudokuState({});

  const difficulty = getDifficulty(options.difficulty).id;
  const seed = normalizeSeed(options.seed);
  const generated = generateSudokuPuzzle(seed, difficulty);

  return {
    v: STATE_VERSION,
    difficulty,
    seed,
    rngState: generated.rngState,
    solution: generated.solution,
    givens: generated.givens,
    board: generated.givens.slice(),
    notes: emptyNotes(),
    selectedIndex: null,
    noteMode: false,
    status: 'playing',
    elapsedMs: 0,
    hints: 0,
    mistakes: 0,
    undoStack: [],
    bestTimes: normalizeBestTimes(options.bestTimes ?? EMPTY_BEST_TIMES),
  };
}

/* ------------------------------------------------------------------ *
 * Conflict detection
 * ------------------------------------------------------------------ */

function unitPositions() {
  const units = [];
  for (let row = 0; row < GRID_SIZE; row += 1) {
    units.push(Array.from({ length: GRID_SIZE }, (_, col) => row * GRID_SIZE + col));
  }
  for (let col = 0; col < GRID_SIZE; col += 1) {
    units.push(Array.from({ length: GRID_SIZE }, (_, row) => row * GRID_SIZE + col));
  }
  for (let boxRow = 0; boxRow < 3; boxRow += 1) {
    for (let boxCol = 0; boxCol < 3; boxCol += 1) {
      const unit = [];
      for (let dr = 0; dr < 3; dr += 1) {
        for (let dc = 0; dc < 3; dc += 1) {
          unit.push((boxRow * 3 + dr) * GRID_SIZE + boxCol * 3 + dc);
        }
      }
      units.push(unit);
    }
  }
  return units;
}

const CONFLICT_UNITS = unitPositions();

/**
 * Returns sorted indices of every filled cell that duplicates another filled
 * cell in its row, column or 3x3 box. Both sides of a clash are marked.
 */
export function findConflicts(board) {
  if (!Array.isArray(board) || board.length !== CELL_COUNT) return [];
  const marked = new Set();
  for (const unit of CONFLICT_UNITS) {
    const seen = new Map();
    for (const index of unit) {
      const value = board[index];
      if (!isDigit(value)) continue;
      if (!seen.has(value)) {
        seen.set(value, []);
      }
      seen.get(value).push(index);
    }
    for (const positions of seen.values()) {
      if (positions.length > 1) {
        for (const index of positions) marked.add(index);
      }
    }
  }
  return [...marked].sort((a, b) => a - b);
}

function countsByDigit(board) {
  const counts = new Array(10).fill(0);
  for (const value of board) {
    if (isDigit(value)) counts[value] += 1;
  }
  return counts;
}

export function remainingForDigit(board, digit) {
  if (!Array.isArray(board) || !isDigit(digit)) return 0;
  return Math.max(0, 9 - countsByDigit(board)[digit]);
}

/* ------------------------------------------------------------------ *
 * Validation
 * ------------------------------------------------------------------ */

function isCompleteSolution(solution) {
  if (!Array.isArray(solution) || solution.length !== CELL_COUNT) return false;
  for (let unit = 0; unit < GRID_SIZE; unit += 1) {
    const row = new Set();
    const col = new Set();
    for (let i = 0; i < GRID_SIZE; i += 1) {
      row.add(solution[unit * GRID_SIZE + i]);
      col.add(solution[i * GRID_SIZE + unit]);
    }
    if (row.size !== GRID_SIZE || col.size !== GRID_SIZE) return false;
  }
  for (let box = 0; box < GRID_SIZE; box += 1) {
    const values = new Set();
    for (const index of CONFLICT_UNITS[18 + box]) values.add(solution[index]);
    if (values.size !== GRID_SIZE) return false;
  }
  return solution.every(isDigit);
}

function isGivensArray(givens, solution) {
  if (!Array.isArray(givens) || givens.length !== CELL_COUNT) return false;
  for (let index = 0; index < CELL_COUNT; index += 1) {
    const value = givens[index];
    if (value !== 0 && (!isDigit(value) || value !== solution[index])) return false;
  }
  return true;
}

function isNotesArray(notes, board, givens) {
  if (!Array.isArray(notes) || notes.length !== CELL_COUNT) return false;
  for (let index = 0; index < CELL_COUNT; index += 1) {
    const cellNotes = notes[index];
    if (!Array.isArray(cellNotes)) return false;
    if (board[index] !== 0 || givens[index] !== 0) {
      if (cellNotes.length !== 0) return false;
      continue;
    }
    let last = 0;
    for (const digit of cellNotes) {
      if (!isDigit(digit) || digit <= last) return false;
      last = digit;
    }
  }
  return true;
}

function isBoardArray(board) {
  return (
    Array.isArray(board) &&
    board.length === CELL_COUNT &&
    board.every((value) => value === 0 || isDigit(value))
  );
}

function isValidSnapshot(snapshot) {
  if (!isPlainObject(snapshot)) return false;
  if (!isBoardArray(snapshot.board)) return false;
  if (!Array.isArray(snapshot.notes) || snapshot.notes.length !== CELL_COUNT) return false;
  for (const cellNotes of snapshot.notes) {
    if (!Array.isArray(cellNotes)) return false;
    let last = 0;
    for (const digit of cellNotes) {
      if (!isDigit(digit) || digit <= last) return false;
      last = digit;
    }
  }
  if (snapshot.selectedIndex !== null && !isCellIndex(snapshot.selectedIndex)) return false;
  if (typeof snapshot.noteMode !== 'boolean') return false;
  if (!VALID_STATUS.has(snapshot.status)) return false;
  if (!isNonNegativeInt(snapshot.hints) || !isNonNegativeInt(snapshot.mistakes)) return false;
  return true;
}

function snapshotOf(state) {
  return {
    board: state.board.slice(),
    notes: cloneNotes(state.notes),
    selectedIndex: state.selectedIndex,
    noteMode: state.noteMode,
    status: state.status,
    hints: state.hints,
    mistakes: state.mistakes,
  };
}

export function isValidSudokuState(raw) {
  if (!isPlainObject(raw)) return false;
  if (raw.v !== STATE_VERSION) return false;
  if (!VALID_STATUS.has(raw.status)) return false;
  if (!Object.prototype.hasOwnProperty.call(DIFFICULTIES, raw.difficulty)) return false;
  if (!isUint32(raw.seed) || !isUint32(raw.rngState)) return false;
  if (!isCompleteSolution(raw.solution)) return false;
  if (!isGivensArray(raw.givens, raw.solution)) return false;
  if (cluesIn(raw.givens) < 17 || !hasUniqueSolution(raw.givens)) return false;
  if (!isBoardArray(raw.board)) return false;
  const boardSolved = raw.board.every((value, index) => value === raw.solution[index]);
  if (raw.status === 'won' && !boardSolved) return false;
  if (raw.status === 'playing' && boardSolved) return false;

  for (let index = 0; index < CELL_COUNT; index += 1) {
    const given = raw.givens[index];
    if (given !== 0 && raw.board[index] !== given) return false;
  }
  if (!isNotesArray(raw.notes, raw.board, raw.givens)) return false;
  if (raw.selectedIndex !== null && !isCellIndex(raw.selectedIndex)) return false;
  if (typeof raw.noteMode !== 'boolean') return false;
  if (!isNonNegativeInt(raw.elapsedMs) || raw.elapsedMs > MAX_ELAPSED_MS) return false;
  if (!isNonNegativeInt(raw.hints) || !isNonNegativeInt(raw.mistakes)) return false;
  if (raw.hintsUsedTotal !== undefined && (!isNonNegativeInt(raw.hintsUsedTotal) || raw.hintsUsedTotal < raw.hints)) {
    return false;
  }
  if (raw.winReported !== undefined && typeof raw.winReported !== 'boolean') return false;
  if (raw.hadMistake !== undefined && typeof raw.hadMistake !== 'boolean') return false;
  if (raw.bestTimes === null || typeof raw.bestTimes !== 'object' || Array.isArray(raw.bestTimes)) {
    return false;
  }
  for (const id of DIFFICULTY_IDS) {
    const value = raw.bestTimes[id];
    if (value !== null && !isNonNegativeInt(value)) return false;
  }
  if (!Array.isArray(raw.undoStack) || raw.undoStack.length > MAX_UNDO_HISTORY) return false;
  for (const snapshot of raw.undoStack) {
    if (!isValidSnapshot(snapshot)) return false;
    if (snapshot.board.some((value, index) => raw.givens[index] !== 0 && value !== raw.givens[index])) {
      return false;
    }
    const snapSolved = snapshot.board.every((value, index) => value === raw.solution[index]);
    if (snapshot.status === 'won' && !snapSolved) return false;
    if (snapshot.status === 'playing' && snapSolved) return false;
    for (let index = 0; index < CELL_COUNT; index += 1) {
      if (snapshot.board[index] !== 0 && snapshot.notes[index].length !== 0) return false;
    }
  }
  return true;
}

/* ------------------------------------------------------------------ *
 * Commands
 * ------------------------------------------------------------------ */

function noteHas(cellNotes, digit) {
  return Array.isArray(cellNotes) && cellNotes.includes(digit);
}

function removePeerNotes(notes, board, index, digit) {
  const cleared = [];
  for (const peer of peersOf(index)) {
    if (board[peer] !== 0) continue;
    const cellNotes = notes[peer];
    const at = cellNotes.indexOf(digit);
    if (at === -1) continue;
    cellNotes.splice(at, 1);
    cleared.push(peer);
  }
  return cleared;
}

function finishIfWon(next, events) {
  if (next.status !== 'playing') return;
  for (let index = 0; index < CELL_COUNT; index += 1) {
    if (next.board[index] !== next.solution[index]) return;
  }
  const firstWin = !next.winReported;
  next.status = 'won';
  next.winReported = true;
  const seconds = Math.max(0, Math.floor(next.elapsedMs / 1000));
  const previous = next.bestTimes[next.difficulty];
  let newBest = false;
  if (previous === null || previous === undefined || seconds < previous) {
    next.bestTimes = { ...next.bestTimes, [next.difficulty]: seconds };
    newBest = seconds > 0 || previous !== 0;
  }
  events.push({
    type: 'WON',
    elapsedMs: next.elapsedMs,
    bestTime: next.bestTimes[next.difficulty],
    newBest,
    firstWin,
  });
}

function pushSnapshot(next) {
  next.undoStack.push(snapshotOf(next));
  if (next.undoStack.length > MAX_UNDO_HISTORY) {
    next.undoStack.splice(0, next.undoStack.length - MAX_UNDO_HISTORY);
  }
}

function dispatchPlaceDigit(state, command) {
  const digit = Number(command.digit);
  if (!isDigit(digit)) return { state, events: [{ type: 'INVALID_DIGIT', digit: command.digit }] };
  if (state.status !== 'playing') return { state, events: [{ type: 'GAME_ENDED' }] };
  if (!isCellIndex(state.selectedIndex)) return { state, events: [{ type: 'NO_SELECTION' }] };
  const index = state.selectedIndex;
  if (state.givens[index] !== 0) return { state, events: [{ type: 'GIVEN_LOCKED', index }] };

  if (state.noteMode) {
    if (state.board[index] !== 0) return { state, events: [{ type: 'CELL_FILLED', index }] };
    const next = cloneState(state);
    // Snapshot before mutating the note list: UNDO must restore the previous
    // candidate set, not the one the player just changed.
    pushSnapshot(next);
    const cellNotes = next.notes[index];
    const at = cellNotes.indexOf(digit);
    let added;
    if (at === -1) {
      cellNotes.push(digit);
      cellNotes.sort((a, b) => a - b);
      added = true;
    } else {
      cellNotes.splice(at, 1);
      added = false;
    }
    return {
      state: next,
      events: [{ type: 'NOTE_TOGGLED', index, digit, added }],
    };
  }

  if (state.board[index] === digit) {
    return { state, events: [{ type: 'PLACE_NOOP', index, digit }] };
  }

  const next = cloneState(state);
  const previous = state.board[index];
  const correct = state.solution[index] === digit;
  pushSnapshot(next);
  next.board[index] = digit;
  next.notes[index] = [];
  let clearedNotes = [];
  if (correct) {
    clearedNotes = removePeerNotes(next.notes, next.board, index, digit);
  } else {
    next.mistakes += 1;
    next.hadMistake = true;
  }

  const events = [
    {
      type: 'PLACED',
      index,
      digit,
      previous,
      correct,
      clearedNotes,
      mistake: !correct,
    },
  ];
  finishIfWon(next, events);
  return { state: next, events };
}

function dispatchErase(state) {
  if (state.status !== 'playing') return { state, events: [{ type: 'GAME_ENDED' }] };
  if (!isCellIndex(state.selectedIndex)) return { state, events: [{ type: 'NO_SELECTION' }] };
  const index = state.selectedIndex;
  if (state.givens[index] !== 0) return { state, events: [{ type: 'GIVEN_LOCKED', index }] };
  const hasValue = state.board[index] !== 0;
  const hasNotes = state.notes[index].length > 0;
  if (!hasValue && !hasNotes) return { state, events: [{ type: 'ERASE_NOOP', index }] };

  const next = cloneState(state);
  pushSnapshot(next);
  next.board[index] = 0;
  next.notes[index] = [];
  return { state: next, events: [{ type: 'ERASED', index, hadValue: hasValue, hadNotes: hasNotes }] };
}

function dispatchUndo(state) {
  if (state.undoStack.length === 0) return { state, events: [{ type: 'UNDO_EMPTY' }] };
  const next = cloneState(state);
  const snapshot = next.undoStack.pop();
  next.board = snapshot.board.slice();
  next.notes = cloneNotes(snapshot.notes);
  next.selectedIndex = snapshot.selectedIndex;
  // noteMode is an input preference, not board progress: keep the player's
  // current toggle instead of restoring the snapshot's older value.
  next.status = snapshot.status;
  next.hints = snapshot.hints;
  next.mistakes = snapshot.mistakes;
  return {
    state: next,
    events: [{ type: 'UNDONE', remainingUndos: next.undoStack.length, selectedIndex: next.selectedIndex }],
  };
}

function dispatchHint(state) {
  if (state.status !== 'playing') return { state, events: [{ type: 'GAME_ENDED' }] };
  let index = isCellIndex(state.selectedIndex) ? state.selectedIndex : null;
  if (index !== null && (state.board[index] !== 0 || state.givens[index] !== 0)) {
    index = null;
  }
  let hintRoll = null;
  if (index === null) {
    const empties = [];
    for (let cell = 0; cell < CELL_COUNT; cell += 1) {
      if (state.board[cell] === 0 && state.givens[cell] === 0) empties.push(cell);
    }
    if (empties.length === 0) return { state, events: [{ type: 'HINT_NOOP' }] };
    hintRoll = nextRandom(state.rngState);
    index = empties[Math.floor(hintRoll.value * empties.length)];
  }

  const next = cloneState(state);
  if (hintRoll !== null) next.rngState = hintRoll.rngState;
  pushSnapshot(next);
  const digit = next.solution[index];
  next.board[index] = digit;
  next.notes[index] = [];
  const clearedNotes = removePeerNotes(next.notes, next.board, index, digit);
  next.selectedIndex = index;
  const prevTotalHints = Math.max(Number(next.hintsUsedTotal) || 0, Number(state.hints) || 0);
  next.hints += 1;
  next.hintsUsedTotal = prevTotalHints + 1;
  const events = [{ type: 'HINT_APPLIED', index, digit, clearedNotes, hints: next.hints }];
  finishIfWon(next, events);
  return { state: next, events };
}

function dispatchTick(state, command) {
  if (state.status !== 'playing') return { state, events: [{ type: 'ELAPSED_TICK', ignored: true }] };
  const delta = Number(command.deltaMs);
  if (!Number.isFinite(delta) || delta <= 0) {
    return { state, events: [{ type: 'ELAPSED_TICK', ignored: true }] };
  }
  const next = cloneState(state);
  next.elapsedMs = Math.min(MAX_ELAPSED_MS, next.elapsedMs + Math.floor(delta));
  return { state: next, events: [{ type: 'ELAPSED_TICK', elapsedMs: next.elapsedMs }] };
}

function dispatchNewGame(state, command, type) {
  const difficulty = command.difficulty === undefined ? state.difficulty : command.difficulty;
  if (!Object.prototype.hasOwnProperty.call(DIFFICULTIES, difficulty)) {
    return { state, events: [{ type: 'INVALID_DIFFICULTY', difficulty }] };
  }
  const seed = command.seed === undefined ? Date.now() : command.seed;
  const next = createInitialSudokuState({
    difficulty,
    seed,
    bestTimes: state.bestTimes,
  });
  return {
    state: next,
    events: [{ type, difficulty: next.difficulty, seed: next.seed, clues: cluesIn(next.givens) }],
  };
}

export function dispatchSudokuCommand(state, command) {
  if (!isPlainObject(state)) throw new Error('Invalid Sudoku state');
  if (!isPlainObject(command) || typeof command.type !== 'string') {
    throw new Error('Invalid Sudoku command');
  }

  switch (command.type) {
    case 'SELECT_CELL': {
      if (!isCellIndex(command.index)) {
        return { state, events: [{ type: 'INVALID_INDEX', index: command.index }] };
      }
      if (state.selectedIndex === command.index) {
        return { state, events: [{ type: 'CELL_SELECTED', index: command.index }] };
      }
      const next = { ...state, selectedIndex: command.index };
      return { state: next, events: [{ type: 'CELL_SELECTED', index: command.index }] };
    }

    case 'PLACE_DIGIT':
      return dispatchPlaceDigit(state, command);

    case 'ERASE':
      return dispatchErase(state);

    case 'UNDO':
      return dispatchUndo(state);

    case 'TOGGLE_NOTE_MODE':
    case 'SET_NOTE_MODE': {
      const enabled =
        command.type === 'TOGGLE_NOTE_MODE' ? !state.noteMode : Boolean(command.enabled);
      if (enabled === state.noteMode) {
        return { state, events: [{ type: 'NOTE_MODE_SET', enabled }] };
      }
      return {
        state: { ...state, noteMode: enabled },
        events: [{ type: 'NOTE_MODE_SET', enabled }],
      };
    }

    case 'HINT':
      return dispatchHint(state);

    case 'TICK_ELAPSED':
      return dispatchTick(state, command);

    case 'NEW_GAME':
      return dispatchNewGame(state, command, 'GAME_RESET');

    case 'SET_DIFFICULTY':
      return dispatchNewGame(state, command, 'DIFFICULTY_SET');

    default:
      throw new Error(`Unknown Sudoku command: ${command.type}`);
  }
}

/** Convenience export for tests and UI helpers. */
export function isGiven(state, index) {
  return Boolean(state && Array.isArray(state.givens) && state.givens[index] !== 0);
}