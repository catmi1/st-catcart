/**
 * Go AI & Real-Time Beginner Advisor.
 *
 * Engine architecture:
 * - Hard ('hard') & Advisor deep suggestion: vendored MIT GNU Go 3.8 running
 *   asynchronously in a dedicated Web Worker (`ai-worker.js`), zero UI jank!
 * - Medium ('medium'): GNU Go 3.8 primary with gentle positional blending so
 *   developing players get realistic, exciting mid-game fights.
 * - Easy ('easy') & instant preview / non-Worker fallback: tactical solver
 *   built on vendored MIT `@sabaki/go-board` + `@sabaki/influence` (understands
 *   captures, Atari saves, eye-preservation, star-point openings & territory).
 */

const query = new URL(import.meta.url).search;
const {
  EMPTY,
  BLACK,
  WHITE,
  getSizeMeta,
  getStarPoints,
  formatGoCoord,
  makeGoBoard,
  testGoMove,
  findAtariStones,
  analyzeGoSituation,
  opponentOf,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

const { default: influence } = await import(
  new URL(`../../vendor/sabaki-influence.mjs${query}`, import.meta.url).href
);

// ---- Web Worker bridge to GNU Go 3.8 ----
let sharedWorker = null;
let workerFailed = false;
let reqSeq = 1;
const pendingReqs = new Map();
const CANCELLED = Symbol('unmounted');

function getWorkerUrls() {
  const workerUrl = new URL(`./ai-worker.js${query}`, import.meta.url).href;
  const gnugoUrl = new URL(`../../vendor/gnugo.js${query}`, import.meta.url).href;
  return { workerUrl, gnugoUrl };
}

function getOrCreateWorker() {
  if (workerFailed) return null;
  if (typeof Worker !== 'function') return null;
  if (sharedWorker) return sharedWorker;
  try {
    const { workerUrl } = getWorkerUrls();
    const w = new Worker(workerUrl);
    w.onmessage = (e) => {
      const { id, ok, result, error } = e.data || {};
      const entry = pendingReqs.get(id);
      if (!entry) return;
      pendingReqs.delete(id);
      if (ok) entry.resolve(result);
      else entry.reject(new Error(error || 'worker_error'));
    };
    w.onerror = () => {
      if (w !== sharedWorker) return;
      releaseGnugoWorker({ failed: true });
    };
    sharedWorker = w;
    return w;
  } catch (_) {
    workerFailed = true;
    return null;
  }
}

// The shell mounts one cartridge at a time. Release the old module's worker on exit or hot reload.
export function releaseGnugoWorker({ failed = false } = {}) {
  if (sharedWorker) {
    sharedWorker.onmessage = sharedWorker.onerror = null;
    sharedWorker.terminate();
    sharedWorker = null;
  }
  for (const entry of pendingReqs.values()) entry.reject(failed ? null : CANCELLED);
  pendingReqs.clear();
  workerFailed = failed;
}

export function isGnugoWorkerAvailable() {
  return !workerFailed && typeof Worker === 'function';
}

export function getThinkingGoAdvice(state, situation = null) {
  if (!state || state.status !== 'playing') return null;
  if (state.turn !== state.playerColor) return describeGoMove(state, null, situation);
  const sit = situation || analyzeGoSituation(state);
  const color = state.playerColor;
  const leadBadge = sit.isOpening
    ? '开局布局'
    : (sit.leadColor === color
      ? `领先 ${sit.leadLabel.slice(3)}`
      : `落后 ${sit.leadLabel.slice(3)}`);
  return {
    thinking: true,
    pass: false,
    row: -1,
    col: -1,
    coord: '',
    title: '参谋正在推演本手好棋…',
    badge: leadBadge,
    badgeTone: 'neutral',
    reason: 'GNU Go 正在计算当前盘面最佳落点，算好后会在棋盘直接标出金圈「荐」。',
    source: 'thinking',
  };
}

export function warmupGnugoWorker() {
  const w = getOrCreateWorker();
  if (!w) return Promise.resolve(false);
  const { gnugoUrl } = getWorkerUrls();
  const id = reqSeq++;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingReqs.delete(id);
      resolve(false);
    }, 12000);
    pendingReqs.set(id, {
      resolve: () => { clearTimeout(timer); resolve(true); },
      reject: () => { clearTimeout(timer); resolve(false); },
    });
    w.postMessage({ id, type: 'warmup', gnugoUrl });
  });
}

async function queryGnugoMove(state, timeoutMs = 6000) {
  const w = getOrCreateWorker();
  if (!w) return null;
  const { gnugoUrl } = getWorkerUrls();
  const id = reqSeq++;
  const meta = getSizeMeta(state.size);
  const payload = {
    size: state.size,
    komi: Math.round(meta.komi),
    moves: state.moves.map((m) => ({ row: m.row, col: m.col, pass: Boolean(m.pass) })),
    seed: ((state.moves.length + 1) * 2654435761) >>> 0,
  };
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingReqs.delete(id);
      resolve(null);
    }, timeoutMs);
    pendingReqs.set(id, {
      resolve: (res) => { clearTimeout(timer); resolve(res); },
      reject: (reason) => { clearTimeout(timer); resolve(reason === CANCELLED ? CANCELLED : null); },
    });
    w.postMessage({ id, type: 'genmove', gnugoUrl, payload });
  });
}

// ---- Tactical evaluator backed by @sabaki/go-board & @sabaki/influence ----

/**
 * True if empty (row, col) looks like a genuine single-point eye for `color`,
 * so AI never foolishly fills its own eye.
 */
export function isOwnEye(board, row, col, color) {
  const size = board.length;
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (const [dr, dc] of dirs) {
    const nr = row + dr;
    const nc = col + dc;
    if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
    if (board[nr][nc] !== color) return false;
  }
  // Check diagonals: at least 3 of 4 (or all on edge/corner) belong to self
  const diags = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  let diagTotal = 0;
  let enemyDiag = 0;
  for (const [dr, dc] of diags) {
    const nr = row + dr;
    const nc = col + dc;
    if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
    diagTotal += 1;
    if (board[nr][nc] === -color) enemyDiag += 1;
  }
  if (diagTotal <= 2) return enemyDiag === 0;
  return enemyDiag <= 1;
}

function scoreTacticalCandidates(state, color) {
  const { board, size, prevBoardKey, moves } = state;
  const opp = opponentOf(color);
  const gbBefore = makeGoBoard(board);
  const infBefore = moves.length > 0 ? influence.map(board, { discrete: false }) : null;
  const stars = new Set(getStarPoints(size).map(([r, c]) => `${r},${c}`));
  const atariList = findAtariStones(board);

  // Build quick lookup for atari liberties
  const saveAtari = new Map(); // "r,c" -> max own chain size saved
  const killAtari = new Map(); // "r,c" -> max opp chain size captured
  for (const a of atariList) {
    const key = `${a.liberty[0]},${a.liberty[1]}`;
    if (a.color === color) {
      saveAtari.set(key, Math.max(saveAtari.get(key) || 0, a.chainSize));
    } else {
      killAtari.set(key, Math.max(killAtari.get(key) || 0, a.chainSize));
    }
  }

  // Opening fast path: prefer unoccupied star points / 3-4 points in first few moves
  const candidates = [];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (board[r][c] !== EMPTY) continue;
      if (isOwnEye(board, r, c, color)) continue;

      const test = testGoMove(board, r, c, color, prevBoardKey);
      if (!test.legal) continue;

      const afterGb = test.goBoard;
      const myLibsAfter = afterGb.getLiberties([c, r]).length;
      const key = `${r},${c}`;

      let score = 0;
      let motive = 'territory';

      // 1. Capture stones!
      if (test.capturedCount > 0) {
        score += 48 + test.capturedCount * 22;
        motive = 'capture';
      }

      // 2. Save own group in Atari (only if it actually gains liberties!)
      const savedSize = saveAtari.get(key) || 0;
      if (savedSize > 0 && myLibsAfter >= 2) {
        score += 40 + savedSize * 16;
        if (motive === 'territory') motive = 'save';
      }

      // 3. Avoid self-Atari (dropping into 1 liberty without capturing)
      if (myLibsAfter <= 1 && test.capturedCount === 0) {
        score -= 55;
      } else if (myLibsAfter === 2) {
        score += 4;
      } else {
        score += Math.min(10, myLibsAfter * 2);
      }

      // 4. Put opponent chain into Atari (threaten capture)
      let threatened = 0;
      for (const [nx, ny] of afterGb.getNeighbors([c, r])) {
        if (test.nextBoard[ny][nx] === opp) {
          const oppLibs = afterGb.getLiberties([nx, ny]).length;
          if (oppLibs === 1) {
            const chainLen = afterGb.getChain([nx, ny]).length;
            threatened = Math.max(threatened, chainLen);
          }
        }
      }
      if (threatened > 0 && myLibsAfter >= 2) {
        score += 24 + threatened * 8;
        if (motive === 'territory') motive = 'atari';
      }

      // 5. Connect / cut check (diagonal + orthogonal neighbors)
      let ownAdj = 0;
      let oppAdj = 0;
      for (const [nx, ny] of gbBefore.getNeighbors([c, r])) {
        if (board[ny][nx] === color) ownAdj += 1;
        else if (board[ny][nx] === opp) oppAdj += 1;
      }
      if (ownAdj >= 2 && oppAdj >= 1 && myLibsAfter >= 2) {
        score += 18;
        if (motive === 'territory') motive = 'connect';
      } else if (oppAdj >= 2 && myLibsAfter >= 2) {
        score += 14;
        if (motive === 'territory') motive = 'cut';
      } else if (oppAdj === 1 && ownAdj === 1) {
        score += 11;
      } else if (oppAdj === 1 || ownAdj === 1) {
        score += 6;
      }

      // 6. Opening star points & 3rd/4th line value (金角银边草肚皮)
      const edgeDist = Math.min(r, c, size - 1 - r, size - 1 - c);
      if (moves.length < (size === 9 ? 10 : 18)) {
        if (stars.has(key)) {
          score += 22;
          if (motive === 'territory') motive = 'opening';
        } else if (edgeDist === 2 || edgeDist === 3) {
          score += 10;
        } else if (edgeDist === 0) {
          score -= 10;
        }
      } else {
        // Mid/late game: prefer neutral frontier between territories (avoid playing deep in already settled space)
        if (infBefore) {
          const infVal = infBefore[r][c];
          if (Math.abs(infVal) < 0.35) {
            score += 14; // Contested boundary!
          } else if (infVal * color > 0.72 && oppAdj === 0) {
            score -= 16; // Deep inside own settled territory
          } else if (infVal * color < -0.78 && ownAdj === 0 && threatened === 0) {
            score -= 12; // Reckless dive deep inside opponent fortress
          }
        }
        if (edgeDist === 0 && oppAdj === 0 && ownAdj === 0) score -= 8;
      }

      // Slight proximity bonus to last move (keep local fight coherent)
      if (state.lastMove && !state.lastMove.pass && state.lastMove.row >= 0) {
        const dist = Math.abs(r - state.lastMove.row) + Math.abs(c - state.lastMove.col);
        if (dist <= 2) score += 6;
        else if (dist <= 4) score += 3;
      }

      candidates.push({ row: r, col: c, score, motive, captured: test.capturedCount });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

/**
 * Synchronous tactical move (used for Easy difficulty, instant preview, and fallback).
 */
export function chooseTacticalGoMove(state, { difficulty = 'easy', color = state.turn } = {}) {
  const cands = scoreTacticalCandidates(state, color);
  if (cands.length === 0) return { pass: true, row: -1, col: -1, engine: 'tactical' };

  // If best remaining move is clearly pointless (all negative, late game), pass gracefully!
  const minMovesForPass = state.size === 9 ? 28 : state.size === 13 ? 65 : 130;
  if (state.moves.length >= minMovesForPass && cands[0].score < 0) {
    return { pass: true, row: -1, col: -1, engine: 'tactical' };
  }
  // If opponent just passed and no worthwhile neutral points left, agree to pass and score
  if (state.consecutivePasses >= 1 && cands[0].score < 8) {
    return { pass: true, row: -1, col: -1, engine: 'tactical' };
  }

  if (difficulty === 'easy') {
    // Easy: take obvious captures/saves when huge, otherwise pick softly among top 3-4
    const pool = cands[0].score >= 45 ? 1 : Math.min(4, cands.length);
    const pick = cands[(state.moves.length * 3 + 1) % pool];
    return { row: pick.row, col: pick.col, pass: false, motive: pick.motive, engine: 'tactical' };
  }

  const top = cands[0];
  return { row: top.row, col: top.col, pass: false, motive: top.motive, engine: 'tactical' };
}

/**
 * Async AI move dispatcher for all 3 difficulty levels.
 * - 'easy': friendly tactical partner (fast < 80ms)
 * - 'medium': GNU Go 3.8 primary (75% GNU Go / 25% tactical top-2 on non-urgent turns)
 * - 'hard': pure GNU Go 3.8 full strength
 */
export async function chooseGoMoveAsync(state, { difficulty = state.difficulty, color = state.turn } = {}) {
  if (state.status !== 'playing') return null;

  if (difficulty === 'easy') {
    return chooseTacticalGoMove(state, { difficulty: 'easy', color });
  }

  // Try GNU Go 3.8 worker first for Medium and Hard
  const gnu = await queryGnugoMove(state, state.size === 19 ? 8000 : 5500);
  if (gnu === CANCELLED) return null;
  if (gnu && !gnu.fallback) {
    if (gnu.pass) {
      return { pass: true, row: -1, col: -1, engine: 'gnugo' };
    }
    const test = testGoMove(state.board, gnu.row, gnu.col, color, state.prevBoardKey);
    if (test.legal) {
      // For medium: occasionally soften non-urgent moves by blending with #2 tactical candidate
      if (difficulty === 'medium' && state.moves.length > 6 && state.moves.length % 4 === 3) {
        const cands = scoreTacticalCandidates(state, color);
        if (cands.length >= 2 && cands[0].score < 42) {
          return { row: cands[1].row, col: cands[1].col, pass: false, engine: 'gnugo-mix' };
        }
      }
      return { row: gnu.row, col: gnu.col, pass: false, engine: 'gnugo' };
    }
  }

  // Seamless fallback (e.g. after a pass or in Node tests without Web Worker)
  return chooseTacticalGoMove(state, { difficulty: 'hard', color });
}

/**
 * Translate any recommended (row, col) or pass into plain-Chinese beginner-friendly advice.
 */
export function describeGoMove(state, move, situation = null, { source = 'tactical' } = {}) {
  if (!state || state.status !== 'playing') return null;
  if (state.turn !== state.playerColor) {
    return {
      waiting: true,
      title: '等待对手思考落子…',
      badge: '对手回合',
      badgeTone: 'neutral',
      reason: '轮到你落子时，参谋会在棋盘用金圈「荐」标出好棋并说明理由。',
    };
  }

  const sit = situation || analyzeGoSituation(state);
  const color = state.playerColor;
  const opp = opponentOf(color);
  const leadBadge = sit.isOpening
    ? '开局布局'
    : (sit.leadColor === color
      ? `领先 ${sit.leadLabel.slice(3)}`
      : `落后 ${sit.leadLabel.slice(3)}`);
  const badgeTone = sit.isOpening || sit.leadColor === color ? 'good' : 'warn';

  if (!move || move.pass) {
    return {
      pass: true,
      row: -1,
      col: -1,
      coord: '停一手',
      title: '建议「停一手」准备结算',
      badge: leadBadge,
      badgeTone,
      reason: '棋盘边界基本定型，再下已难增加地盘，点击底栏「停一手」或「结算」即可点目。',
      source,
    };
  }

  const { row, col } = move;
  const coord = formatGoCoord(row, col, state.size);
  const test = testGoMove(state.board, row, col, color, state.prevBoardKey);
  if (!test.legal) return null;

  const atariBefore = sit.atariStones || [];
  const savesOwn = atariBefore.find(
    (a) => a.color === color && a.liberty[0] === row && a.liberty[1] === col,
  );
  const afterGb = test.goBoard;
  let threatensOpp = 0;
  for (const [nx, ny] of afterGb.getNeighbors([col, row])) {
    if (test.nextBoard[ny][nx] === opp && afterGb.getLiberties([nx, ny]).length === 1) {
      threatensOpp = Math.max(threatensOpp, afterGb.getChain([nx, ny]).length);
    }
  }
  const gbBefore = makeGoBoard(state.board);
  let ownAdj = 0;
  let oppAdj = 0;
  for (const [nx, ny] of gbBefore.getNeighbors([col, row])) {
    if (state.board[ny][nx] === color) ownAdj += 1;
    else if (state.board[ny][nx] === opp) oppAdj += 1;
  }

  const stars = new Set(getStarPoints(state.size).map(([r, c]) => `${r},${c}`));
  const edgeDist = Math.min(row, col, state.size - 1 - row, state.size - 1 - col);
  let tag = '围空扩张';
  let reason = `落在 ${coord} 能稳步扩大自己的地盘，同时挤压白棋的发展空间。`;

  if (test.capturedCount > 0) {
    tag = `提吃 ${test.capturedCount} 子`;
    reason = `直接落子 ${coord} 堵死对方最后一口气，立刻提掉 ${test.capturedCount} 颗敌子并稳拿大片实地！`;
  } else if (savesOwn) {
    tag = '救出危棋';
    reason = `你这串棋只剩最后一口气了！赶紧落在 ${coord} 延气脱险，保住整块棋不被吃光。`;
  } else if (threatensOpp > 0) {
    tag = '叫吃施压';
    reason = `落子 ${coord} 把对方 ${threatensOpp} 颗棋逼到只剩 1 口气，逼迫对手忙于救子、你趁机抢先手！`;
  } else if (state.moves.length < 6 && stars.has(`${row},${col}`)) {
    tag = '金角占星';
    reason = `开局口诀「金角银边草肚皮」：先占住 ${coord} 星位，用最少棋子就能在角落围出大地盘。`;
  } else if (ownAdj >= 2 && oppAdj >= 1) {
    tag = '补断连片';
    reason = `在 ${coord} 把旁边的己方棋子连成一体，既防对手切开吃子，又让自己的棋形更厚实。`;
  } else if (oppAdj >= 2) {
    tag = '分断反击';
    reason = `切入 ${coord} 把对手两块棋分开，让对方顾此失彼，顺手压缩对手的围空。`;
  } else if (edgeDist === 2 || edgeDist === 3) {
    tag = '守边围地';
    reason = `${coord} 位于边角黄金线（三四路），既方便围住边上实地，又不容易被对手一口吞掉。`;
  } else {
    tag = '大场争先';
    reason = `${coord} 是当前盘面价值最高的要点，占住这里能让你的地盘和外势同步领先。`;
  }

  return {
    pass: false,
    row,
    col,
    coord,
    title: `推荐落子 ${coord}（${tag}）`,
    badge: source === 'gnugo' ? `GNU Go · ${leadBadge}` : leadBadge,
    badgeTone,
    reason,
    source,
  };
}

/**
 * Fast synchronous preview advice (instant UI feedback before GNU Go finishes).
 */
export function getQuickGoAdvice(state, situation = null) {
  if (!state || state.status !== 'playing') return null;
  if (state.turn !== state.playerColor) return describeGoMove(state, null, situation);
  const move = chooseTacticalGoMove(state, { difficulty: 'hard', color: state.playerColor });
  return describeGoMove(state, move, situation, { source: 'tactical' });
}

/**
 * Deep GNU Go 3.8 powered advice (runs in Web Worker, updates advisor seamlessly).
 */
export async function getDeepGoAdviceAsync(state, situation = null) {
  if (!state || state.status !== 'playing' || state.turn !== state.playerColor) return null;
  const gnu = await queryGnugoMove(state, state.size === 19 ? 7000 : 4500);
  if (gnu === CANCELLED) return null;
  if (gnu && !gnu.fallback) {
    if (gnu.pass) {
      return describeGoMove(state, { pass: true }, situation, { source: 'gnugo' });
    }
    const test = testGoMove(state.board, gnu.row, gnu.col, state.playerColor, state.prevBoardKey);
    if (test.legal) {
      return describeGoMove(state, { row: gnu.row, col: gnu.col, pass: false }, situation, {
        source: 'gnugo',
      });
    }
  }
  return getQuickGoAdvice(state, situation);
}
