/**
 * Gomoku / Renju pure-JS rules engine (15x15).
 *
 * Supports:
 * - Standard freestyle Gomoku (5+ in a row wins)
 * - Renju forbidden-move rules for Black (overline 6+, double-four, double-three)
 * - Three AI difficulty levels ('easy' | 'medium' | 'hard')
 * - Player side choice (1 = Black / first, 2 = White / second)
 * - Pure JSON state + strict save validator
 */

export const BOARD_SIZE = 15;
export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;

export const GOMOKU_DIFFICULTIES = Object.freeze([
  Object.freeze({ id: 'easy', label: '入门', desc: '轻松练手，会挡明四但留破绽' }),
  Object.freeze({ id: 'medium', label: '进阶', desc: '懂防活三双杀，攻守稳健' }),
  Object.freeze({ id: 'hard', label: '高手', desc: '深层连续冲四算杀，步步紧逼' }),
]);

export const GOMOKU_RULES = Object.freeze([
  Object.freeze({ id: 'standard', label: '标准', shortLabel: '标准', desc: '无禁手，任意先连五子即胜' }),
  Object.freeze({ id: 'renju', label: '连珠禁手', shortLabel: '禁手', desc: '黑棋禁三三、四四与长连，攻防更平衡' }),
]);

const DIFFICULTY_IDS = new Set(['easy', 'medium', 'hard']);
const RULE_IDS = new Set(['standard', 'renju']);
const COLS = 'ABCDEFGHIJKLMNO';
const DIRS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

export function formatCoord(row, col) {
  if (!Number.isInteger(row) || !Number.isInteger(col)) return '';
  if (row < 0 || row >= BOARD_SIZE || col < 0 || col >= BOARD_SIZE) return '';
  return `${COLS[col]}${BOARD_SIZE - row}`;
}

export function inBounds(r, c) {
  return Number.isInteger(r) && Number.isInteger(c) && r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE;
}

export function opponentOf(color) {
  return color === BLACK ? WHITE : BLACK;
}

export function createEmptyBoard() {
  return Array.from({ length: BOARD_SIZE }, () => new Array(BOARD_SIZE).fill(EMPTY));
}

export function cloneBoard(board) {
  return board.map((row) => row.slice());
}

/**
 * Count contiguous stones of `color` passing through (r, c) along (dr, dc),
 * assuming (r, c) already holds `color`.
 */
function lineRun(board, r, c, dr, dc, color) {
  const cells = [[r, c]];
  let nr = r + dr;
  let nc = c + dc;
  while (inBounds(nr, nc) && board[nr][nc] === color) {
    cells.push([nr, nc]);
    nr += dr;
    nc += dc;
  }
  nr = r - dr;
  nc = c - dc;
  while (inBounds(nr, nc) && board[nr][nc] === color) {
    cells.unshift([nr, nc]);
    nr -= dr;
    nc -= dc;
  }
  return cells;
}

/**
 * Check if placing `color` at (r, c) produces a winning line.
 * Under Renju rules, Black wins ONLY on exact 5 (6+ is an overline forbidden move).
 */
export function findWinLineAt(board, r, c, color, rule = 'standard') {
  for (const [dr, dc] of DIRS) {
    const run = lineRun(board, r, c, dr, dc, color);
    if (color === BLACK && rule === 'renju') {
      if (run.length === 5) return run;
    } else if (run.length >= 5) {
      return run.slice(0, 5);
    }
  }
  return null;
}

/**
 * Extract 1D line string centered at (r, c) for Renju forbidden-move detection.
 * Returns { cells: Array<[r,c]>, centerIdx: number }.
 */
function extractLine(board, r, c, dr, dc, span = 5) {
  const cells = [];
  for (let k = -span; k <= span; k += 1) {
    const nr = r + dr * k;
    const nc = c + dc * k;
    if (inBounds(nr, nc)) {
      cells.push({ r: nr, c: nc, v: board[nr][nc], k });
    }
  }
  return cells;
}

function isExactFiveAt(board, r, c, dr, dc) {
  return lineRun(board, r, c, dr, dc, BLACK).length === 5;
}

function isOverlineAt(board, r, c) {
  for (const [dr, dc] of DIRS) {
    if (lineRun(board, r, c, dr, dc, BLACK).length >= 6) return true;
  }
  return false;
}

function isExactFiveAnyDir(board, r, c) {
  for (const [dr, dc] of DIRS) {
    if (lineRun(board, r, c, dr, dc, BLACK).length === 5) return true;
  }
  return false;
}

/**
 * Count how many distinct "fours" (open four or straight/broken four) Black creates
 * along a single direction (dr, dc) through (r, c), assuming board[r][c] === BLACK.
 * A move makes a four along (dr, dc) for each empty spot on that line where
 * playing Black would immediately form an exact 5.
 * Note: an open four (0BBBB0) has 2 winning spots but counts as 1 four along this line,
 * whereas a double-four in one line (B0BBB0B -> BB0B0BB etc.) has 2 separate fours
 * when the two winning points do not share the same 4-stone segment of length 4.
 */
function countFoursInDir(board, r, c, dr, dc) {
  const line = extractLine(board, r, c, dr, dc, 5);
  const winEmptyIndices = [];
  for (let i = 0; i < line.length; i += 1) {
    if (line[i].v !== EMPTY) continue;
    const { r: er, c: ec } = line[i];
    board[er][ec] = BLACK;
    const run = lineRun(board, er, ec, dr, dc, BLACK);
    const exact5WithStone = run.length === 5 && run.some(([rr, cc]) => rr === r && cc === c);
    board[er][ec] = EMPTY;
    if (exact5WithStone) winEmptyIndices.push(i);
  }
  if (winEmptyIndices.length === 0) return 0;
  if (winEmptyIndices.length === 1) return 1;
  // Two winning spots on the same line: check if it is a single open four (0BBBB0 -> distance 5)
  // vs two distinct broken fours on the same line (e.g. B0BBB0B -> distance 4 or 6, or B0B0B0B).
  const first = line[winEmptyIndices[0]];
  const last = line[winEmptyIndices[winEmptyIndices.length - 1]];
  const dist = Math.max(Math.abs(last.r - first.r), Math.abs(last.c - first.c));
  // If dist === 5 and all 4 points strictly between them are Black, it's a single straight open-four.
  if (winEmptyIndices.length === 2 && dist === 5) {
    let allBlack = true;
    for (let step = 1; step < 5; step += 1) {
      if (board[first.r + dr * step][first.c + dc * step] !== BLACK) {
        allBlack = false;
        break;
      }
    }
    if (allBlack) return 1;
  }
  return 2;
}

/**
 * True if placing Black at (er, ec) along (dr, dc) forms a straight open-four (0BBBB0)
 * that is itself not a forbidden move for Black.
 */
function isStraightOpenFourAt(board, r, c, dr, dc) {
  const run = lineRun(board, r, c, dr, dc, BLACK);
  if (run.length !== 4) return false;
  const head = run[0];
  const tail = run[3];
  const beforeR = head[0] - dr;
  const beforeC = head[1] - dc;
  const afterR = tail[0] + dr;
  const afterC = tail[1] + dc;
  if (!inBounds(beforeR, beforeC) || !inBounds(afterR, afterC)) return false;
  if (board[beforeR][beforeC] !== EMPTY || board[afterR][afterC] !== EMPTY) return false;
  // Neither outer extension may cause an overline (i.e. 1 step beyond must not be Black).
  const b2r = beforeR - dr;
  const b2c = beforeC - dc;
  const a2r = afterR + dr;
  const a2c = afterC + dc;
  if (inBounds(b2r, b2c) && board[b2r][b2c] === BLACK) return false;
  if (inBounds(a2r, a2c) && board[a2r][a2c] === BLACK) return false;
  return true;
}

/**
 * Check if Black's stone at (r, c) creates an "open three" along (dr, dc):
 * there exists an empty spot on this line where playing Black creates a legal
 * straight open-four (0BBBB0) that is not itself a forbidden move.
 */
function hasOpenThreeInDir(board, r, c, dr, dc, depth = 0) {
  if (depth > 2) return false;
  // If this line already forms a four, it's not counted as an open three.
  if (countFoursInDir(board, r, c, dr, dc) > 0) return false;
  const line = extractLine(board, r, c, dr, dc, 4);
  for (let i = 0; i < line.length; i += 1) {
    if (line[i].v !== EMPTY) continue;
    const { r: er, c: ec } = line[i];
    board[er][ec] = BLACK;
    const run4 = lineRun(board, er, ec, dr, dc, BLACK);
    const includesStone = run4.length === 4 && run4.some(([rr, cc]) => rr === r && cc === c);
    const makesOpenFour = includesStone && isStraightOpenFourAt(board, er, ec, dr, dc);
    let legal = makesOpenFour;
    if (legal) {
      // The promoting point itself must not be a forbidden move for Black.
      board[er][ec] = EMPTY;
      const forbid = getRenjuForbiddenReasonInternal(board, er, ec, depth + 1);
      legal = !forbid;
    } else {
      board[er][ec] = EMPTY;
    }
    if (legal) return true;
  }
  return false;
}

function getRenjuForbiddenReasonInternal(board, r, c, depth = 0) {
  if (!inBounds(r, c) || board[r][c] !== EMPTY) return null;
  board[r][c] = BLACK;
  try {
    // Exact five always wins and overrides any forbidden move!
    if (isExactFiveAnyDir(board, r, c)) return null;
    if (isOverlineAt(board, r, c)) return 'overline';
    let fours = 0;
    for (const [dr, dc] of DIRS) {
      fours += countFoursInDir(board, r, c, dr, dc);
      if (fours >= 2) return 'double_four';
    }
    let openThrees = 0;
    for (const [dr, dc] of DIRS) {
      if (hasOpenThreeInDir(board, r, c, dr, dc, depth)) {
        openThrees += 1;
        if (openThrees >= 2) return 'double_three';
      }
    }
    return null;
  } finally {
    board[r][c] = EMPTY;
  }
}

/**
 * Return Renju forbidden reason for Black at empty (r, c):
 * 'overline' | 'double_four' | 'double_three' | null
 */
export function getRenjuForbiddenReason(board, r, c) {
  return getRenjuForbiddenReasonInternal(board, r, c, 0);
}

export function forbiddenReasonLabel(reason) {
  if (reason === 'overline') return '长连禁手（超过五子）';
  if (reason === 'double_four') return '四四禁手';
  if (reason === 'double_three') return '三三禁手';
  return '';
}

/**
 * List all forbidden points for Black near existing stones (fast scan for board hints).
 */
export function listForbiddenPoints(board, rule = 'renju') {
  if (rule !== 'renju') return [];
  const work = cloneBoard(board);
  const visited = new Uint8Array(BOARD_SIZE * BOARD_SIZE);
  const out = [];
  for (let r = 0; r < BOARD_SIZE; r += 1) {
    for (let c = 0; c < BOARD_SIZE; c += 1) {
      if (work[r][c] !== BLACK) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const key = nr * BOARD_SIZE + nc;
          if (visited[key] || work[nr][nc] !== EMPTY) continue;
          visited[key] = 1;
          const reason = getRenjuForbiddenReason(work, nr, nc);
          if (reason) out.push({ row: nr, col: nc, reason });
        }
      }
    }
  }
  return out;
}

export function gomokuSubKey(rule, difficulty) {
  return `${rule}_${difficulty}`;
}

function normalizeGomokuSubStats(raw) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (!v || typeof v !== 'object') continue;
      if (!/^(?:standard|renju)_(?:easy|medium|hard)$/.test(k)) continue;
      out[k] = {
        wins: Number.isInteger(v.wins) && v.wins >= 0 ? v.wins : 0,
        losses: Number.isInteger(v.losses) && v.losses >= 0 ? v.losses : 0,
        draws: Number.isInteger(v.draws) && v.draws >= 0 ? v.draws : 0,
        streak: Number.isInteger(v.streak) && v.streak >= 0 ? v.streak : 0,
        bestStreak: Number.isInteger(v.bestStreak) && v.bestStreak >= 0 ? v.bestStreak : 0,
        bestMoves: Number.isInteger(v.bestMoves) && v.bestMoves > 0 ? v.bestMoves : null,
      };
    }
  }
  return out;
}

function recordGomokuOutcome(prevStats, rule, difficulty, outcome, moveCount = 0) {
  const key = gomokuSubKey(rule, difficulty);
  const bySub = normalizeGomokuSubStats(prevStats?.bySub);
  const prev = bySub[key] || { wins: 0, losses: 0, draws: 0, streak: 0, bestStreak: 0, bestMoves: null };
  const next = { ...prev };
  let wins = prevStats?.wins || 0;
  let losses = prevStats?.losses || 0;
  let draws = prevStats?.draws || 0;
  if (outcome === 'win') {
    wins += 1;
    next.wins += 1;
    next.streak += 1;
    if (next.streak > next.bestStreak) next.bestStreak = next.streak;
    if (moveCount > 0 && (next.bestMoves === null || moveCount < next.bestMoves)) {
      next.bestMoves = moveCount;
    }
  } else if (outcome === 'loss') {
    losses += 1;
    next.losses += 1;
    next.streak = 0;
  } else {
    draws += 1;
    next.draws += 1;
  }
  bySub[key] = next;
  return { wins, losses, draws, bySub };
}

export function createInitialGomokuState(config = {}) {
  const difficulty = DIFFICULTY_IDS.has(config.difficulty) ? config.difficulty : 'medium';
  const rule = RULE_IDS.has(config.rule) ? config.rule : 'standard';
  const playerColor = config.playerColor === WHITE ? WHITE : BLACK;
  return {
    version: 1,
    size: BOARD_SIZE,
    difficulty,
    rule,
    playerColor,
    turn: BLACK,
    status: 'playing', // 'playing' | 'won' | 'draw'
    winner: null, // null | BLACK | WHITE
    winReason: null, // null | 'five' | 'resign' | 'draw'
    winLine: [],
    board: createEmptyBoard(),
    moves: [], // Array<{ row, col, color }>
    lastMove: null,
    stats: {
      wins: Number.isInteger(config.stats?.wins) && config.stats.wins >= 0 ? config.stats.wins : 0,
      losses: Number.isInteger(config.stats?.losses) && config.stats.losses >= 0 ? config.stats.losses : 0,
      draws: Number.isInteger(config.stats?.draws) && config.stats.draws >= 0 ? config.stats.draws : 0,
      bySub: normalizeGomokuSubStats(config.stats?.bySub),
    },
  };
}

export function isValidGomokuState(state) {
  if (!state || typeof state !== 'object') return false;
  if (state.size !== BOARD_SIZE) return false;
  if (!DIFFICULTY_IDS.has(state.difficulty)) return false;
  if (!RULE_IDS.has(state.rule)) return false;
  if (state.playerColor !== BLACK && state.playerColor !== WHITE) return false;
  if (state.turn !== BLACK && state.turn !== WHITE) return false;
  if (!['playing', 'won', 'draw'].includes(state.status)) return false;
  if (!Array.isArray(state.board) || state.board.length !== BOARD_SIZE) return false;
  for (const row of state.board) {
    if (!Array.isArray(row) || row.length !== BOARD_SIZE) return false;
    for (const v of row) {
      if (v !== EMPTY && v !== BLACK && v !== WHITE) return false;
    }
  }
  if (!Number.isSafeInteger(state.stats?.wins) || state.stats.wins < 0) return false;
  if (!Array.isArray(state.winLine) || !state.winLine.every(
    (point) => Array.isArray(point) && inBounds(point[0], point[1]),
  )) return false;
  if (!Array.isArray(state.moves)) return false;
  const replay = createEmptyBoard();
  let expectedColor = BLACK;
  for (const m of state.moves) {
    if (!m || !inBounds(m.row, m.col) || m.color !== expectedColor) return false;
    if (replay[m.row][m.col] !== EMPTY) return false;
    replay[m.row][m.col] = m.color;
    expectedColor = opponentOf(expectedColor);
  }
  for (let r = 0; r < BOARD_SIZE; r += 1) {
    for (let c = 0; c < BOARD_SIZE; c += 1) {
      if (state.board[r][c] !== replay[r][c]) return false;
    }
  }
  if (state.moves.length === 0) {
    if (state.lastMove !== null) return false;
  } else {
    const last = state.moves[state.moves.length - 1];
    if (!state.lastMove || state.lastMove.row !== last.row || state.lastMove.col !== last.col || state.lastMove.color !== last.color) {
      return false;
    }
  }
  if (state.status === 'playing') {
    if (state.turn !== expectedColor || state.winner !== null) return false;
  } else if (state.status === 'won') {
    if (state.winner !== BLACK && state.winner !== WHITE) return false;
  }
  return true;
}

export function dispatchGomokuCommand(state, cmd) {
  if (!cmd || typeof cmd !== 'object') return { state, ok: false, error: 'invalid_command' };

  if (cmd.type === 'new_game' || cmd.type === 'set_config') {
    const next = createInitialGomokuState({
      difficulty: cmd.difficulty ?? state.difficulty,
      rule: cmd.rule ?? state.rule,
      playerColor: cmd.playerColor ?? state.playerColor,
      stats: state.stats,
    });
    return { state: next, ok: true, event: 'new_game' };
  }

  if (cmd.type === 'place') {
    if (state.status !== 'playing') return { state, ok: false, error: 'game_over' };
    const { row, col } = cmd;
    if (!inBounds(row, col)) return { state, ok: false, error: 'out_of_bounds' };
    if (state.board[row][col] !== EMPTY) return { state, ok: false, error: 'occupied' };
    const color = cmd.color ?? state.turn;
    if (color !== state.turn) return { state, ok: false, error: 'wrong_turn' };

    if (color === BLACK && state.rule === 'renju') {
      const work = cloneBoard(state.board);
      const forbid = getRenjuForbiddenReason(work, row, col);
      if (forbid) {
        return { state, ok: false, error: 'forbidden', forbiddenReason: forbid };
      }
    }

    const board = cloneBoard(state.board);
    board[row][col] = color;
    const moves = state.moves.concat([{ row, col, color }]);
    const lastMove = { row, col, color };
    const winLine = findWinLineAt(board, row, col, color, state.rule);

    if (winLine) {
      const outcome = color === state.playerColor ? 'win' : 'loss';
      const stats = state.settled
        ? state.stats
        : recordGomokuOutcome(state.stats, state.rule, state.difficulty, outcome, moves.length);
      return {
        state: {
          ...state,
          board,
          moves,
          lastMove,
          status: 'won',
          winner: color,
          winReason: 'five',
          winLine,
          settled: true,
          stats,
        },
        ok: true,
        event: 'win',
      };
    }

    if (moves.length >= BOARD_SIZE * BOARD_SIZE) {
      const stats = state.settled
        ? state.stats
        : recordGomokuOutcome(state.stats, state.rule, state.difficulty, 'draw', moves.length);
      return {
        state: {
          ...state,
          board,
          moves,
          lastMove,
          status: 'draw',
          winner: null,
          winReason: 'draw',
          winLine: [],
          settled: true,
          stats,
        },
        ok: true,
        event: 'draw',
      };
    }

    return {
      state: {
        ...state,
        board,
        moves,
        lastMove,
        turn: opponentOf(color),
      },
      ok: true,
      event: 'place',
    };
  }

  if (cmd.type === 'undo') {
    if (state.moves.length === 0) return { state, ok: false, error: 'no_moves' };
    // Undo back to player's turn: if it's currently player's turn and >=2 moves (or AI moved last),
    // pop back 2 moves; if player just moved (or won on player's move), pop 1 move.
    const board = cloneBoard(state.board);
    const moves = state.moves.slice();
    const popOne = () => {
      const m = moves.pop();
      if (m) board[m.row][m.col] = EMPTY;
      return m;
    };

    if (state.status !== 'playing') {
      // Allow undo from finished game to review/replay before the fatal move
      const last = popOne();
      if (last && last.color !== state.playerColor && moves.length > 0) {
        popOne();
      }
    } else if (state.turn === state.playerColor) {
      // Pop AI reply + player's previous move (unless player is White and only Black's opening exists)
      if (moves.length === 1 && state.playerColor === WHITE) {
        return { state, ok: false, error: 'no_player_moves' };
      }
      popOne();
      if (moves.length > 0 && moves[moves.length - 1].color === state.playerColor) {
        popOne();
      }
    } else {
      // AI was thinking: pop player's move
      popOne();
    }

    const lastMove = moves.length ? moves[moves.length - 1] : null;
    const nextTurn = lastMove ? opponentOf(lastMove.color) : BLACK;
    return {
      state: {
        ...state,
        board,
        moves,
        lastMove,
        turn: nextTurn,
        status: 'playing',
        winner: null,
        winReason: null,
        winLine: [],
      },
      ok: true,
      event: 'undo',
    };
  }

  if (cmd.type === 'resign') {
    if (state.status !== 'playing') return { state, ok: false, error: 'game_over' };
    const winner = opponentOf(state.playerColor);
    const stats = state.settled
      ? state.stats
      : recordGomokuOutcome(state.stats, state.rule, state.difficulty, 'loss', state.moves.length);
    return {
      state: {
        ...state,
        status: 'won',
        winner,
        winReason: 'resign',
        winLine: [],
        settled: true,
        stats,
      },
      ok: true,
      event: 'resign',
    };
  }

  return { state, ok: false, error: 'unknown_command' };
}
