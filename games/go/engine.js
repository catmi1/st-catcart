/**
 * Go (Weiqi / Baduk) rules engine powered by vendored MIT `@sabaki/go-board`
 * and `@sabaki/influence`.
 *
 * Conventions:
 * - Board signs: EMPTY = 0, BLACK = 1, WHITE = -1 (matches @sabaki/go-board)
 * - Coordinates: { row, col } where row = 0..size-1 (top to bottom), col = 0..size-1 (left to right)
 * - GoBoard vertex order is [col, row] (x, y) — converted cleanly inside this module.
 * - Chinese area scoring with human-readable komi labels (zero decimals in UI).
 */

const query = new URL(import.meta.url).search;
const { default: GoBoard } = await import(
  new URL(`../../vendor/sabaki-go-board.mjs${query}`, import.meta.url).href
);
const { default: influence } = await import(
  new URL(`../../vendor/sabaki-influence.mjs${query}`, import.meta.url).href
);

export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = -1;

export const GO_SIZES = Object.freeze([
  Object.freeze({ size: 9, label: '9 路盘', shortLabel: '9路', komi: 5.5, komiLabel: '5目半', desc: '新手推荐 · 5分钟一局' }),
  Object.freeze({ size: 13, label: '13 路盘', shortLabel: '13路', komi: 6.5, komiLabel: '6目半', desc: '中盘攻防 · 10分钟一局' }),
  Object.freeze({ size: 19, label: '19 路盘', shortLabel: '19路', komi: 7.5, komiLabel: '7目半', desc: '标准大盘 · 完整体验' }),
]);

export const GO_DIFFICULTIES = Object.freeze([
  Object.freeze({ id: 'easy', label: '入门', desc: 'KataGo 轻松陪练，行棋自然留破绽' }),
  Object.freeze({ id: 'medium', label: '进阶', desc: 'KataGo 中段棋力，懂围空与攻守' }),
  Object.freeze({ id: 'hard', label: '高手', desc: 'KataGo 全力推演，布局与官子凌厉' }),
]);

const VALID_SIZES = new Set([9, 13, 19]);
const VALID_DIFFS = new Set(['easy', 'medium', 'hard']);
// Standard Go column labels skip 'I'
const COLS = 'ABCDEFGHJKLMNOPQRST';

export function getSizeMeta(size) {
  return GO_SIZES.find((s) => s.size === size) || GO_SIZES[0];
}

export function getDiffMeta(id) {
  return GO_DIFFICULTIES.find((d) => d.id === id) || GO_DIFFICULTIES[0];
}

export function opponentOf(color) {
  return color === BLACK ? WHITE : BLACK;
}

export function formatGoCoord(row, col, size = 9) {
  if (!isBoardPoint(row, col, size)) return '';
  return `${COLS[col]}${size - row}`;
}

export function formatHalfPoints(val) {
  const abs = Math.abs(val);
  const whole = Math.floor(abs);
  const hasHalf = Math.abs(abs - whole - 0.5) < 0.05;
  if (hasHalf) return whole > 0 ? `${whole}目半` : '半目';
  return `${Math.round(abs)}目`;
}

export function getStarPoints(size) {
  if (size === 9) return [[2, 2], [2, 6], [4, 4], [6, 2], [6, 6]];
  if (size === 13) return [[3, 3], [3, 9], [6, 6], [9, 3], [9, 9]];
  return [
    [3, 3], [3, 9], [3, 15],
    [9, 3], [9, 9], [9, 15],
    [15, 3], [15, 9], [15, 15],
  ];
}

export function createEmptyBoard(size) {
  return Array.from({ length: size }, () => new Array(size).fill(EMPTY));
}

export function cloneBoard(board) {
  return board.map((r) => r.slice());
}

export function serializeBoard(board) {
  let out = '';
  for (let r = 0; r < board.length; r += 1) {
    const row = board[r];
    for (let c = 0; c < row.length; c += 1) {
      out += row[c] === BLACK ? 'B' : row[c] === WHITE ? 'W' : '.';
    }
  }
  return out;
}

export function makeGoBoard(signMap) {
  return new GoBoard(cloneBoard(signMap));
}

/**
 * Evaluate whether placing `color` at (row, col) is legal (not occupied, not suicide, not Ko).
 * Returns { legal, reason, nextBoard, capturedCount }.
 */
export function testGoMove(board, row, col, color, prevBoardKey = '') {
  const size = board.length;
  if (!isBoardPoint(row, col, size)) {
    return { legal: false, reason: 'out_of_bounds' };
  }
  if (board[row][col] !== EMPTY) {
    return { legal: false, reason: 'occupied' };
  }
  const gb = makeGoBoard(board);
  const vertex = [col, row];
  const info = gb.analyzeMove(color, vertex);
  if (info.overwrite) return { legal: false, reason: 'occupied' };
  if (info.suicide) return { legal: false, reason: 'suicide' };

  const after = gb.makeMove(color, vertex, {
    preventOverwrite: true,
    preventSuicide: true,
  });
  const afterKey = serializeBoard(after.signMap);
  if (prevBoardKey && afterKey === prevBoardKey) {
    return { legal: false, reason: 'ko' };
  }
  const capturedCount = after.getCaptures(color);
  return {
    legal: true,
    reason: null,
    nextBoard: after.signMap,
    nextKey: afterKey,
    capturedCount,
    goBoard: after,
  };
}

/**
 * Find all stones currently in Atari (exactly 1 liberty left).
 * Returns Array<{ row, col, color, liberty: [row, col], chainSize }>.
 */
export function findAtariStones(board) {
  const size = board.length;
  const gb = makeGoBoard(board);
  const visited = new Uint8Array(size * size);
  const atariPoints = [];

  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const sign = board[r][c];
      if (sign === EMPTY) continue;
      const idx = r * size + c;
      if (visited[idx]) continue;
      const chain = gb.getChain([c, r]);
      for (const [vx, vy] of chain) {
        visited[vy * size + vx] = 1;
      }
      const libs = gb.getLiberties([c, r]);
      if (libs.length === 1) {
        const lib = [libs[0][1], libs[0][0]];
        for (const [vx, vy] of chain) {
          atariPoints.push({
            row: vy,
            col: vx,
            color: sign,
            liberty: lib,
            chainSize: chain.length,
          });
        }
      }
    }
  }
  return atariPoints;
}

/**
 * Compute real-time territory map and score estimate using @sabaki/influence.
 */
export function analyzeGoSituation(state) {
  const { board, size } = state;
  const meta = getSizeMeta(size);
  const komi = meta.komi;
  let blackStones = 0;
  let whiteStones = 0;

  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (board[r][c] === BLACK) blackStones += 1;
      else if (board[r][c] === WHITE) whiteStones += 1;
    }
  }

  let territoryMap;
  if (blackStones === 0 && whiteStones === 0) {
    territoryMap = createEmptyBoard(size);
  } else {
    territoryMap = influence.map(board, { discrete: true });
  }

  let blackEmpty = 0;
  let whiteEmpty = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (board[r][c] !== EMPTY) continue;
      if (territoryMap[r][c] > 0) blackEmpty += 1;
      else if (territoryMap[r][c] < 0) whiteEmpty += 1;
    }
  }

  // Chinese area count: stones on board + surrounded empty intersections
  const blackArea = blackStones + blackEmpty;
  const whiteArea = whiteStones + whiteEmpty + komi;
  const diff = blackArea - whiteArea; // positive = Black leads
  const leadColor = diff >= 0 ? BLACK : WHITE;

  if (state.status === 'ended') {
    const blackWon = state.winner === BLACK;
    const endLabel = state.endReason === 'resign'
      ? (blackWon ? '白认输·黑胜' : '黑认输·白胜')
      : (state.scoreResult?.summary || (blackWon ? '黑胜' : '白胜'));
    return {
      territoryMap,
      blackStones,
      whiteStones,
      blackEmpty,
      whiteEmpty,
      blackArea: state.scoreResult?.blackPoints ?? blackArea,
      whiteArea: state.scoreResult?.whiteTotal ?? whiteArea,
      komi,
      komiLabel: meta.komiLabel,
      diff: state.scoreResult?.diff ?? (blackWon ? 1 : -1),
      leadColor: state.winner || BLACK,
      leadLabel: endLabel,
      isOpening: false,
      blackWinPct: blackWon ? 100 : 0,
      atariStones: [],
    };
  }

  // Smooth win-rate estimate mapped cleanly to integer 5..95%
  const openingThreshold = size === 9 ? 6 : size === 13 ? 10 : 14;
  const stoneTotal = blackStones + whiteStones;
  const isOpening = stoneTotal < openingThreshold;
  const scale = size === 9 ? 7 : size === 13 ? 11 : 16;
  const rawWin = isOpening ? 0.5 : 1 / (1 + Math.exp(-diff / scale));
  const blackWinPct = Math.max(5, Math.min(95, Math.round(rawWin * 100)));

  return {
    territoryMap,
    blackStones,
    whiteStones,
    blackEmpty,
    whiteEmpty,
    blackArea,
    whiteArea,
    komi,
    komiLabel: meta.komiLabel,
    diff: isOpening ? 0 : diff,
    leadColor: isOpening ? BLACK : leadColor,
    leadLabel: isOpening ? '开局势均' : `${leadColor === BLACK ? '黑' : '白'}领先 ${formatHalfPoints(diff)}`,
    isOpening,
    blackWinPct,
    atariStones: findAtariStones(board),
  };
}

/**
 * End-game Chinese area scoring with obvious dead-stone cleanup (isolated 1-liberty stones
 * inside opponent influence are removed before counting).
 */
export function scoreGoGame(state) {
  const { board, size } = state;
  const meta = getSizeMeta(size);
  const cleaned = cloneBoard(board);

  // Remove obvious dead single/small chains with <= 1 liberty surrounded by enemy influence
  const rawInf = influence.map(cleaned, { discrete: false });
  const gb = makeGoBoard(cleaned);
  const visited = new Uint8Array(size * size);
  let deadBlack = 0;
  let deadWhite = 0;

  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const sign = cleaned[r][c];
      if (sign === EMPTY) continue;
      if (visited[r * size + c]) continue;
      const chain = gb.getChain([c, r]);
      for (const [vx, vy] of chain) visited[vy * size + vx] = 1;
      const libs = gb.getLiberties([c, r]);
      if (chain.length <= 3 && libs.length <= 1) {
        // Check surrounding empty / enemy neighbors
        let enemySurround = 0;
        let totalNear = 0;
        for (const [vx, vy] of chain) {
          for (const [nx, ny] of gb.getNeighbors([vx, vy])) {
            const v = cleaned[ny][nx];
            if (v === sign) continue;
            totalNear += 1;
            if (v === -sign || Math.sign(rawInf[ny][nx]) === -sign) enemySurround += 1;
          }
        }
        if (totalNear > 0 && enemySurround / totalNear >= 0.75) {
          for (const [vx, vy] of chain) cleaned[vy][vx] = EMPTY;
          if (sign === BLACK) deadBlack += chain.length;
          else deadWhite += chain.length;
        }
      }
    }
  }

  // Formal Chinese area scoring: count live stones plus strictly enclosed territory only.
  // Neutral / open dame points touching both colors (or empty board) stay neutral (0).
  const area = influence.areaMap(cleaned);
  let blackPoints = 0;
  let whitePoints = 0;

  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const v = cleaned[r][c];
      if (v === BLACK) {
        blackPoints += 1;
      } else if (v === WHITE) {
        whitePoints += 1;
      } else {
        const owner = area[r][c];
        if (owner > 0) blackPoints += 1;
        else if (owner < 0) whitePoints += 1;
      }
    }
  }

  const whiteTotal = whitePoints + meta.komi;
  const diff = blackPoints - whiteTotal;
  const winner = diff >= 0 ? BLACK : WHITE;

  return {
    winner,
    blackPoints,
    whitePoints,
    komi: meta.komi,
    komiLabel: meta.komiLabel,
    whiteTotal,
    diff,
    deadBlack,
    deadWhite,
    summary: `${winner === BLACK ? '黑胜' : '白胜'} ${formatHalfPoints(diff)}`,
  };
}

export function goSubKey(size, difficulty) {
  return `${size}x${size}_${difficulty}`;
}

function normalizeGoSubStats(raw) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (!v || typeof v !== 'object') continue;
      if (!/^(?:9x9|13x13|19x19)_(?:easy|medium|hard)$/.test(k)) continue;
      out[k] = {
        wins: Number.isInteger(v.wins) && v.wins >= 0 ? v.wins : 0,
        losses: Number.isInteger(v.losses) && v.losses >= 0 ? v.losses : 0,
        streak: Number.isInteger(v.streak) && v.streak >= 0 ? v.streak : 0,
        bestStreak: Number.isInteger(v.bestStreak) && v.bestStreak >= 0 ? v.bestStreak : 0,
        bestMoves: Number.isInteger(v.bestMoves) && v.bestMoves > 0 ? v.bestMoves : null,
      };
    }
  }
  return out;
}

function recordOutcomeStats(prevStats, size, diffKey, won, moveCount = 0) {
  const subKey = goSubKey(size, diffKey);
  const bySub = normalizeGoSubStats(prevStats?.bySub);
  const prev = bySub[subKey] || { wins: 0, losses: 0, streak: 0, bestStreak: 0, bestMoves: null };
  const next = { ...prev };
  if (won) {
    next.wins += 1;
    next.streak += 1;
    if (next.streak > next.bestStreak) next.bestStreak = next.streak;
    if (moveCount > 0 && (next.bestMoves === null || moveCount < next.bestMoves)) {
      next.bestMoves = moveCount;
    }
  } else {
    next.losses += 1;
    next.streak = 0;
  }
  bySub[subKey] = next;
  return {
    wins: (prevStats?.wins || 0) + (won ? 1 : 0),
    losses: (prevStats?.losses || 0) + (won ? 0 : 1),
    bySub,
  };
}

export function createInitialGoState(config = {}) {
  const size = VALID_SIZES.has(config.size) ? config.size : 9;
  const difficulty = VALID_DIFFS.has(config.difficulty) ? config.difficulty : 'easy';
  const playerColor = config.playerColor === WHITE ? WHITE : BLACK;
  const board = createEmptyBoard(size);
  return {
    version: 1,
    size,
    difficulty,
    playerColor,
    turn: BLACK,
    status: 'playing', // 'playing' | 'ended'
    winner: null, // null | BLACK | WHITE
    endReason: null, // null | 'score' | 'resign'
    scoreResult: null,
    board,
    prevBoardKey: '',
    captures: { black: 0, white: 0 }, // black = white stones captured by Black
    consecutivePasses: 0,
    moves: [], // Array<{ row, col, color, pass?: boolean, captured?: number }>
    history: [], // Snapshots for exact undo (board, prevBoardKey, captures, consecutivePasses, turn)
    lastMove: null,
    stats: {
      wins: Number.isInteger(config.stats?.wins) && config.stats.wins >= 0 ? config.stats.wins : 0,
      losses: Number.isInteger(config.stats?.losses) && config.stats.losses >= 0 ? config.stats.losses : 0,
      bySub: normalizeGoSubStats(config.stats?.bySub),
    },
  };
}

function isBoardPoint(row, col, size) {
  return Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < size && col >= 0 && col < size;
}

function isGoMove(move, size) {
  if (!move || (move.color !== BLACK && move.color !== WHITE)) return false;
  return move.pass === true ? move.row === -1 && move.col === -1 : isBoardPoint(move.row, move.col, size);
}

function isGoPosition(pos, size) {
  if (!pos || (pos.turn !== BLACK && pos.turn !== WHITE)) return false;
  if (!Array.isArray(pos.board) || pos.board.length !== size) return false;
  for (const row of pos.board) {
    if (!Array.isArray(row) || row.length !== size) return false;
    for (const v of row) {
      if (v !== EMPTY && v !== BLACK && v !== WHITE) return false;
    }
  }
  return [pos.captures?.black, pos.captures?.white, pos.consecutivePasses].every(
    (n) => Number.isSafeInteger(n) && n >= 0,
  ) && (pos.lastMove === null || isGoMove(pos.lastMove, size)) && typeof pos.prevBoardKey === 'string';
}

export function isValidGoState(state) {
  if (!state || !VALID_SIZES.has(state.size) || !VALID_DIFFS.has(state.difficulty)) return false;
  if (state.playerColor !== BLACK && state.playerColor !== WHITE) return false;
  if (state.status !== 'playing' && state.status !== 'ended') return false;
  if (!isGoPosition(state, state.size)) return false;
  if (!Array.isArray(state.moves) || !state.moves.every((move) => isGoMove(move, state.size))) return false;
  if (!Array.isArray(state.history) || state.history.length > state.moves.length
    || !state.history.every((snap) => isGoPosition(snap, state.size))) return false;
  if (state.status === 'ended') {
    if (state.winner !== BLACK && state.winner !== WHITE) return false;
    if (state.endReason !== 'score' && state.endReason !== 'resign') return false;
    if (state.endReason === 'score' && (!state.scoreResult || typeof state.scoreResult !== 'object' || state.scoreResult.winner !== state.winner)) {
      return false;
    }
  } else {
    if (state.winner !== null || state.endReason !== null) return false;
    if (state.consecutivePasses > 1) return false;
  }
  if (state.moves.length > 0 && state.history.length > 0) {
    const lastMove = state.moves[state.moves.length - 1];
    const lastSnap = state.history[state.history.length - 1];
    const expectedPrevKey = lastMove.pass ? '' : serializeBoard(lastSnap.board);
    if (state.prevBoardKey !== expectedPrevKey) return false;
    if (state.status === 'playing' && state.turn !== opponentOf(lastMove.color)) return false;
  }
  return true;
}

export function minMovesForEarlyScore(size) {
  if (size === 9) return 24;
  if (size === 13) return 50;
  return 100;
}

export function canScoreGoNow(state) {
  if (!state || state.status !== 'playing') return false;
  if (state.turn !== state.playerColor) return false;
  return state.consecutivePasses >= 1 || state.moves.length >= minMovesForEarlyScore(state.size);
}

function makeSnapshot(state) {
  return {
    board: cloneBoard(state.board),
    prevBoardKey: state.prevBoardKey,
    captures: { ...state.captures },
    consecutivePasses: state.consecutivePasses,
    turn: state.turn,
    lastMove: state.lastMove ? { ...state.lastMove } : null,
  };
}

export function dispatchGoCommand(state, cmd) {
  if (!cmd || typeof cmd !== 'object') return { state, ok: false, error: 'invalid_command' };

  if (cmd.type === 'new_game' || cmd.type === 'set_config') {
    const next = createInitialGoState({
      size: cmd.size ?? state.size,
      difficulty: cmd.difficulty ?? state.difficulty,
      playerColor: cmd.playerColor ?? state.playerColor,
      stats: state.stats,
    });
    return { state: next, ok: true, event: 'new_game' };
  }

  if (cmd.type === 'place') {
    if (state.status !== 'playing') return { state, ok: false, error: 'game_over' };
    const color = cmd.color ?? state.turn;
    if (color !== state.turn) return { state, ok: false, error: 'wrong_turn' };
    const { row, col } = cmd;
    const test = testGoMove(state.board, row, col, color, state.prevBoardKey);
    if (!test.legal) return { state, ok: false, error: test.reason };

    const currKey = serializeBoard(state.board);
    const captures = {
      black: state.captures.black + (color === BLACK ? test.capturedCount : 0),
      white: state.captures.white + (color === WHITE ? test.capturedCount : 0),
    };
    const move = { row, col, color, captured: test.capturedCount };
    const history = state.history.slice(-60);
    history.push(makeSnapshot(state));

    return {
      state: {
        ...state,
        board: test.nextBoard,
        prevBoardKey: currKey,
        captures,
        consecutivePasses: 0,
        turn: opponentOf(color),
        moves: state.moves.concat([move]),
        history,
        lastMove: move,
      },
      ok: true,
      event: test.capturedCount > 0 ? 'capture' : 'place',
      capturedCount: test.capturedCount,
    };
  }

  if (cmd.type === 'pass') {
    if (state.status !== 'playing') return { state, ok: false, error: 'game_over' };
    const color = cmd.color ?? state.turn;
    if (color !== state.turn) return { state, ok: false, error: 'wrong_turn' };
    const nextPasses = state.consecutivePasses + 1;
    const move = { row: -1, col: -1, color, pass: true };
    const history = state.history.slice(-60);
    history.push(makeSnapshot(state));

    if (nextPasses >= 2) {
      const scoreResult = scoreGoGame(state);
      const stats = recordOutcomeStats(
        state.stats,
        state.size,
        state.difficulty,
        scoreResult.winner === state.playerColor,
        state.moves.length + 1,
      );
      return {
        state: {
          ...state,
          consecutivePasses: nextPasses,
          status: 'ended',
          winner: scoreResult.winner,
          endReason: 'score',
          scoreResult,
          moves: state.moves.concat([move]),
          history,
          lastMove: move,
          stats,
        },
        ok: true,
        event: 'score_end',
      };
    }

    return {
      state: {
        ...state,
        prevBoardKey: '', // Ko clears after a pass
        consecutivePasses: nextPasses,
        turn: opponentOf(color),
        moves: state.moves.concat([move]),
        history,
        lastMove: move,
      },
      ok: true,
      event: 'pass',
    };
  }

  if (cmd.type === 'score_now') {
    if (state.status !== 'playing') return { state, ok: false, error: 'game_over' };
    if (!cmd.force && !canScoreGoNow(state)) {
      return { state, ok: false, error: 'too_early' };
    }
    const scoreResult = scoreGoGame(state);
    const stats = recordOutcomeStats(
      state.stats,
      state.size,
      state.difficulty,
      scoreResult.winner === state.playerColor,
      state.moves.length,
    );
    return {
      state: {
        ...state,
        status: 'ended',
        winner: scoreResult.winner,
        endReason: 'score',
        scoreResult,
        stats,
      },
      ok: true,
      event: 'score_end',
    };
  }

  if (cmd.type === 'resign') {
    if (state.status !== 'playing') return { state, ok: false, error: 'game_over' };
    const winner = opponentOf(state.playerColor);
    const stats = recordOutcomeStats(state.stats, state.size, state.difficulty, false, state.moves.length);
    return {
      state: {
        ...state,
        status: 'ended',
        winner,
        endReason: 'resign',
        scoreResult: null,
        stats,
      },
      ok: true,
      event: 'resign',
    };
  }

  if (cmd.type === 'undo') {
    if (state.status !== 'playing') {
      return { state, ok: false, error: 'game_over' };
    }
    if (!state.history || state.history.length === 0) {
      return { state, ok: false, error: 'no_history' };
    }
    const history = state.history.slice();
    const moves = state.moves.slice();
    let snap = history.pop();
    moves.pop();

    // If undoing on player's turn after AI already replied, step back one more to player's previous turn
    if (
      state.status === 'playing' &&
      state.turn === state.playerColor &&
      snap.turn !== state.playerColor &&
      history.length > 0
    ) {
      snap = history.pop();
      moves.pop();
    } else if (
      state.status === 'ended' &&
      snap.turn !== state.playerColor &&
      history.length > 0
    ) {
      snap = history.pop();
      moves.pop();
    }

    return {
      state: {
        ...state,
        board: snap.board,
        prevBoardKey: snap.prevBoardKey,
        captures: snap.captures,
        consecutivePasses: snap.consecutivePasses,
        turn: snap.turn,
        lastMove: snap.lastMove,
        moves,
        history,
        status: 'playing',
        winner: null,
        endReason: null,
        scoreResult: null,
      },
      ok: true,
      event: 'undo',
    };
  }

  return { state, ok: false, error: 'unknown_command' };
}
