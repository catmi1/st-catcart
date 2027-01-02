/**
 * Go AI & Real-Time Master Advisor powered by vendored MIT KataGo
 * (`Sir-Teo/web-katrain` MCTS + official KataGo `g170-b6c96` neural network
 * running on single-threaded `@tensorflow/tfjs-backend-wasm` inside a Module Web Worker).
 *
 * - Advisor: full-strength KataGo MCTS with real winrate, integer score lead,
 *   PV continuation, and territory ownership map.
 * - Hard / Medium / Easy AI: all powered by KataGo with calibrated visit budgets
 *   and KataGo's temperature-scaled move selection.
 * - Direct in-page KataGo fallback if Worker creation is restricted by host WebView,
 *   plus lightweight `@sabaki/go-board` fallback only when offline/headless without WASM.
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

// ---- Web Worker bridge to KataGo (with direct-module fallback if Worker fails in browser) ----
let sharedWorker = null;
let workerFailed = false;
let directEnginePromise = null;
let directEngineFailed = false;
let reqSeq = 1;
const pendingReqs = new Map();
const CANCELLED = Symbol('unmounted');

function getAssetUrls() {
  return {
    workerUrl: new URL(`./ai-worker.js${query}`, import.meta.url).href,
    modelUrl: new URL(`../../vendor/katago-b6c96.bin.gz${query}`, import.meta.url).href,
    wasmUrl: new URL(`../../vendor/tfjs-backend-wasm.wasm${query}`, import.meta.url).href,
    wasmSimdUrl: new URL(`../../vendor/tfjs-backend-wasm-simd.wasm${query}`, import.meta.url).href,
  };
}

function getOrCreateWorker() {
  if (workerFailed) return null;
  if (typeof Worker !== 'function') return null;
  if (sharedWorker) return sharedWorker;
  try {
    const { workerUrl } = getAssetUrls();
    const w = new Worker(workerUrl, { type: 'module' });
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

async function getDirectKataGoEngine() {
  if (directEngineFailed) return null;
  if (typeof fetch !== 'function' || typeof window === 'undefined') return null;
  if (!directEnginePromise) {
    directEnginePromise = (async () => {
      const eng = await import(
        new URL(`../../vendor/katago-engine.mjs${query}`, import.meta.url).href
      );
      const { modelUrl, wasmUrl, wasmSimdUrl } = getAssetUrls();
      await eng.initKataGo({
        modelUrl,
        wasmPaths: {
          'tfjs-backend-wasm.wasm': wasmUrl,
          'tfjs-backend-wasm-simd.wasm': wasmSimdUrl,
          'tfjs-backend-wasm-threaded-simd.wasm': wasmSimdUrl,
        },
      });
      return eng;
    })().catch(() => {
      directEngineFailed = true;
      directEnginePromise = null;
      return null;
    });
  }
  return directEnginePromise;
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

export const releaseGoWorker = releaseGnugoWorker;

export function isGnugoWorkerAvailable() {
  return (!workerFailed && typeof Worker === 'function')
    || (!directEngineFailed && typeof fetch === 'function' && typeof window !== 'undefined');
}

export const isKataGoAvailable = isGnugoWorkerAvailable;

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
    reason: 'KataGo 正在推演当前盘面最佳落点与后续变化，算好后直接标出金圈「荐」。',
    source: 'thinking',
  };
}

export function warmupGnugoWorker() {
  const w = getOrCreateWorker();
  if (!w) {
    return getDirectKataGoEngine().then((eng) => Boolean(eng));
  }
  const { modelUrl, wasmUrl, wasmSimdUrl } = getAssetUrls();
  const id = reqSeq++;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingReqs.delete(id);
      resolve(false);
    }, 15000);
    pendingReqs.set(id, {
      resolve: () => { clearTimeout(timer); resolve(true); },
      reject: () => {
        clearTimeout(timer);
        getDirectKataGoEngine().then((eng) => resolve(Boolean(eng)));
      },
    });
    w.postMessage({ id, type: 'warmup', modelUrl, wasmUrl, wasmSimdUrl });
  });
}

export const warmupGoWorker = warmupGnugoWorker;

function getSearchBudget(size, mode) {
  if (mode === 'easy') {
    if (size <= 9) return { visits: 8, maxTimeMs: 700 };
    if (size <= 13) return { visits: 6, maxTimeMs: 850 };
    return { visits: 4, maxTimeMs: 950 };
  }
  if (mode === 'medium') {
    if (size <= 9) return { visits: 18, maxTimeMs: 1000 };
    if (size <= 13) return { visits: 14, maxTimeMs: 1150 };
    return { visits: 10, maxTimeMs: 1250 };
  }
  // 'hard' & 'advisor'
  if (size <= 9) return { visits: 48, maxTimeMs: 1500 };
  if (size <= 13) return { visits: 32, maxTimeMs: 1700 };
  return { visits: 20, maxTimeMs: 1900 };
}

function buildKataGoPayload(state, { mode = 'advisor', color = state.turn, includeOwnership = false } = {}) {
  const meta = getSizeMeta(state.size);
  const { visits, maxTimeMs } = getSearchBudget(state.size, mode);
  const prevSnap = Array.isArray(state.history) && state.history.length > 0
    ? state.history[state.history.length - 1]
    : null;
  return {
    size: state.size,
    board: state.board,
    previousBoard: prevSnap?.board || undefined,
    turn: color,
    komi: meta.komi,
    moves: (state.moves || []).map((m) => ({
      row: m.row,
      col: m.col,
      pass: Boolean(m.pass),
      color: m.color,
    })),
    visits,
    maxTimeMs,
    topK: mode === 'easy' ? 6 : 4,
    pvLen: mode === 'advisor' ? 4 : 2,
    includeOwnership,
    ignorePreRootHistory: false,
  };
}

async function queryKataGo(state, opts = {}) {
  const payload = buildKataGoPayload(state, opts);
  const timeoutMs = Math.max(5500, (payload.maxTimeMs || 1500) + 6000);
  const w = getOrCreateWorker();
  if (w) {
    const { modelUrl, wasmUrl, wasmSimdUrl } = getAssetUrls();
    const id = reqSeq++;
    const workerRes = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingReqs.delete(id);
        resolve(null);
      }, timeoutMs);
      pendingReqs.set(id, {
        resolve: (res) => { clearTimeout(timer); resolve(res); },
        reject: (reason) => { clearTimeout(timer); resolve(reason === CANCELLED ? CANCELLED : null); },
      });
      w.postMessage({ id, type: 'analyze', modelUrl, wasmUrl, wasmSimdUrl, payload });
    });
    if (workerRes === CANCELLED) return CANCELLED;
    if (workerRes && !workerRes.fallback) return workerRes;
  }

  // Fallback to direct in-page KataGo if Worker is unavailable in host WebView
  const direct = await getDirectKataGoEngine();
  if (direct) {
    try {
      const analysis = await direct.analyzeGoPosition(payload);
      const top = analysis.moves?.[0] || null;
      return {
        ...analysis,
        row: top && !top.pass ? top.row : -1,
        col: top && !top.pass ? top.col : -1,
        pass: !top || Boolean(top.pass),
        engine: 'katago',
      };
    } catch (_) {}
  }
  return null;
}

function sampleWithTemperature(candidates, temperature) {
  if (!candidates.length) return null;
  if (candidates.length === 1 || temperature <= 0.05) return candidates[0];
  const invT = 1 / Math.max(0.05, temperature);
  const maxW = Math.max(...candidates.map((c) => c.weight), 1e-9);
  const probs = candidates.map((c) => Math.pow(Math.max(1e-6, c.weight / maxW), invT));
  const sum = probs.reduce((a, b) => a + b, 0);
  let r = Math.random() * sum;
  for (let i = 0; i < candidates.length; i += 1) {
    r -= probs[i];
    if (r <= 0) return candidates[i];
  }
  return candidates[0];
}

function selectLegalKataGoMove(state, result, { difficulty = 'hard', color = state.turn } = {}) {
  if (!result) return null;

  // Support simple mock worker responses `{ row, col, pass }` (used in shell unit tests)
  if (!Array.isArray(result.moves) || result.moves.length === 0) {
    if (result.pass) return { pass: true, row: -1, col: -1, engine: result.engine || 'katago' };
    if (Number.isInteger(result.row) && Number.isInteger(result.col)) {
      const check = testGoMove(state.board, result.row, result.col, color, state.prevBoardKey);
      if (check.legal) return { row: result.row, col: result.col, pass: false, engine: result.engine || 'katago' };
    }
    return null;
  }

  const legalMoves = [];
  for (const m of result.moves) {
    if (m.pass || m.row < 0 || m.col < 0) {
      legalMoves.push({
        pass: true,
        row: -1,
        col: -1,
        weight: Math.max(0.001, Number(m.playSelectionValue) || Number(m.visits) || Number(m.prior) || 0.001),
        raw: m,
      });
      continue;
    }
    const check = testGoMove(state.board, m.row, m.col, color, state.prevBoardKey);
    if (!check.legal) continue;
    legalMoves.push({
      pass: false,
      row: m.row,
      col: m.col,
      weight: Math.max(0.001, Number(m.playSelectionValue) || Number(m.visits) || Number(m.prior) || 0.001),
      raw: m,
    });
  }
  if (legalMoves.length === 0) return null;

  const top = legalMoves[0];
  if (top.pass) {
    return { pass: true, row: -1, col: -1, engine: 'katago', analysis: result, chosen: top.raw };
  }

  if (difficulty === 'hard') {
    return { row: top.row, col: top.col, pass: false, engine: 'katago', analysis: result, chosen: top.raw };
  }

  // Easy & Medium: sample cleanly from KataGo's non-pass top candidates using temperature
  const nonPass = legalMoves.filter((m) => !m.pass);
  const pool = difficulty === 'easy' ? nonPass.slice(0, 6) : nonPass.slice(0, 3);
  const temp = difficulty === 'easy' ? 1.25 : 0.42;
  const pick = sampleWithTemperature(pool, temp) || top;
  return { row: pick.row, col: pick.col, pass: false, engine: 'katago', analysis: result, chosen: pick.raw };
}

// ---- Lightweight tactical fallback (only used when offline/headless without WASM/Worker) ----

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

  const saveAtari = new Map();
  for (const a of atariList) {
    if (a.color === color) {
      const key = `${a.liberty[0]},${a.liberty[1]}`;
      saveAtari.set(key, Math.max(saveAtari.get(key) || 0, a.chainSize));
    }
  }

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

      if (test.capturedCount > 0) {
        score += 48 + test.capturedCount * 22;
        motive = 'capture';
      }

      const savedSize = saveAtari.get(key) || 0;
      if (savedSize > 0 && myLibsAfter >= 2) {
        score += 40 + savedSize * 16;
        if (motive === 'territory') motive = 'save';
      }

      if (myLibsAfter <= 1 && test.capturedCount === 0) {
        score -= 55;
      } else if (myLibsAfter === 2) {
        score += 4;
      } else {
        score += Math.min(10, myLibsAfter * 2);
      }

      let threatened = 0;
      for (const [nx, ny] of afterGb.getNeighbors([c, r])) {
        if (test.nextBoard[ny][nx] === opp) {
          const oppLibs = afterGb.getLiberties([nx, ny]).length;
          if (oppLibs === 1) {
            threatened = Math.max(threatened, afterGb.getChain([nx, ny]).length);
          }
        }
      }
      if (threatened > 0 && myLibsAfter >= 2) {
        score += 24 + threatened * 8;
        if (motive === 'territory') motive = 'atari';
      }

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
        if (infBefore) {
          const infVal = infBefore[r][c];
          if (Math.abs(infVal) < 0.35) {
            score += 14;
          } else if (infVal * color > 0.72 && oppAdj === 0) {
            score -= 16;
          } else if (infVal * color < -0.78 && ownAdj === 0 && threatened === 0) {
            score -= 12;
          }
        }
        if (edgeDist === 0 && oppAdj === 0 && ownAdj === 0) score -= 8;
      }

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
 * Synchronous tactical move (fallback only when WASM/Worker unavailable).
 */
export function chooseTacticalGoMove(state, { difficulty = 'easy', color = state.turn } = {}) {
  const cands = scoreTacticalCandidates(state, color);
  if (cands.length === 0) return { pass: true, row: -1, col: -1, engine: 'tactical' };

  const minMovesForPass = state.size === 9 ? 28 : state.size === 13 ? 65 : 130;
  if (state.moves.length >= minMovesForPass && cands[0].score < 0) {
    return { pass: true, row: -1, col: -1, engine: 'tactical' };
  }
  if (state.consecutivePasses >= 1 && cands[0].score < 8) {
    return { pass: true, row: -1, col: -1, engine: 'tactical' };
  }

  if (difficulty === 'easy') {
    const pool = cands[0].score >= 45 ? 1 : Math.min(4, cands.length);
    const pick = cands[(state.moves.length * 3 + 1) % pool];
    return { row: pick.row, col: pick.col, pass: false, motive: pick.motive, engine: 'tactical' };
  }

  const top = cands[0];
  return { row: top.row, col: top.col, pass: false, motive: top.motive, engine: 'tactical' };
}

/**
 * Async AI move dispatcher for all 3 difficulty levels — powered by KataGo.
 */
export async function chooseGoMoveAsync(state, { difficulty = state.difficulty, color = state.turn } = {}) {
  if (state.status !== 'playing') return null;

  const mode = difficulty === 'easy' || difficulty === 'medium' ? difficulty : 'hard';
  const kata = await queryKataGo(state, { mode, color, includeOwnership: false });
  if (kata === CANCELLED) return null;
  if (kata) {
    const picked = selectLegalKataGoMove(state, kata, { difficulty: mode, color });
    if (picked) return picked;
  }

  return chooseTacticalGoMove(state, { difficulty: mode, color });
}

function formatIntegerLead(playerLead) {
  const rounded = Math.round(playerLead);
  if (rounded === 0) return '局面均势';
  return rounded > 0 ? `领先 ${rounded}目` : `落后 ${Math.abs(rounded)}目`;
}

/**
 * Translate KataGo's recommendation (or fallback move) into plain-Chinese advice
 * with real winrate %, integer lead, and PV continuation (zero decimals).
 */
export function describeGoMove(state, move, situation = null, { source = 'tactical', analysis = null } = {}) {
  if (!state || state.status !== 'playing') return null;
  if (state.turn !== state.playerColor) {
    return {
      waiting: true,
      title: '等待对手思考落子…',
      badge: '对手回合',
      badgeTone: 'neutral',
      reason: '轮到你落子时，KataGo 参谋会在棋盘用金圈「荐」标出好棋并给出现场变化。',
    };
  }

  const sit = situation || analyzeGoSituation(state);
  const color = state.playerColor;
  const opp = opponentOf(color);
  const isBlack = color === BLACK;

  // Prefer real KataGo winrate & score lead over heuristic flood-fill!
  const hasKataEval = analysis && Number.isFinite(analysis.rootWinRate) && Number.isFinite(analysis.rootScoreLead);
  let leadBadge;
  let badgeTone;
  let evalClause = '';

  let kataBlackWinPct = null;
  let kataBlackLead = null;
  if (hasKataEval) {
    const chosenMoveInfo = analysis.moves?.[0];
    const blackWr = Number.isFinite(chosenMoveInfo?.winRate) ? chosenMoveInfo.winRate : analysis.rootWinRate;
    const blackLead = Number.isFinite(chosenMoveInfo?.scoreLead) ? chosenMoveInfo.scoreLead : analysis.rootScoreLead;
    const playerWr = isBlack ? blackWr : 1 - blackWr;
    const playerLead = isBlack ? blackLead : -blackLead;
    const winPct = Math.max(1, Math.min(99, Math.round(playerWr * 100)));
    kataBlackWinPct = Math.max(1, Math.min(99, Math.round(blackWr * 100)));
    kataBlackLead = blackLead;
    leadBadge = `KataGo 胜率${winPct}%`;
    badgeTone = winPct >= 46 ? 'good' : 'warn';
    evalClause = formatIntegerLead(playerLead);
  } else {
    leadBadge = sit.isOpening
      ? '开局布局'
      : (sit.leadColor === color
        ? `领先 ${sit.leadLabel.slice(3)}`
        : `落后 ${sit.leadLabel.slice(3)}`);
    badgeTone = sit.isOpening || sit.leadColor === color ? 'good' : 'warn';
  }

  if (!move || move.pass) {
    return {
      pass: true,
      row: -1,
      col: -1,
      coord: '停一手',
      title: '建议「停一手」准备结算',
      badge: leadBadge,
      badgeTone,
      reason: hasKataEval
        ? `当前${evalClause}，双方边界已基本定型，点底栏「停一手」或「结算」即可点目。`
        : '棋盘边界基本定型，再下已难增加地盘，点击底栏「停一手」或「结算」即可点目。',
      source,
      ownership: analysis?.ownership || null,
      blackWinPct: kataBlackWinPct,
      blackLead: kataBlackLead,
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
  let tag = '大场争先';
  let coreReason = `落在 ${coord} 兼顾围空与外势。`;

  if (test.capturedCount > 0) {
    tag = `提吃 ${test.capturedCount} 子`;
    coreReason = `提掉 ${test.capturedCount} 子稳拿实地`;
  } else if (savesOwn) {
    tag = '救出危棋';
    coreReason = `己方只剩 1 气，落 ${coord} 延气脱险`;
  } else if (threatensOpp > 0) {
    tag = '叫吃施压';
    coreReason = `紧逼对方 ${threatensOpp} 子只剩 1 气抢先手`;
  } else if (state.moves.length < 6 && stars.has(`${row},${col}`)) {
    tag = '占角布局';
    coreReason = `开局占 ${coord} 要点围角效率高`;
  } else if (ownAdj >= 2 && oppAdj >= 1) {
    tag = '补断连片';
    coreReason = `在 ${coord} 连牢断点厚实棋形`;
  } else if (oppAdj >= 2) {
    tag = '分断反击';
    coreReason = `切入 ${coord} 分断对手压制围空`;
  } else if (oppAdj >= 1) {
    tag = '贴身缠斗';
    coreReason = `在 ${coord} 紧贴对手争夺要点`;
  } else if (edgeDist === 2 || edgeDist === 3) {
    tag = '守边围地';
    coreReason = `${coord} 占住三四路兼顾实地外势`;
  } else {
    tag = '全局要点';
    coreReason = `${coord} 是当前全盘价值最高急所`;
  }

  let reason = `${coreReason}。`;
  if (hasKataEval) {
    const pv = Array.isArray(analysis.moves?.[0]?.pv) ? analysis.moves[0].pv : [];
    const p1 = pv[1] && String(pv[1]).toLowerCase() !== 'pass' ? pv[1] : '';
    const p2 = pv[2] && String(pv[2]).toLowerCase() !== 'pass' ? pv[2] : '';
    const followParts = [];
    if (evalClause) followParts.push(evalClause);
    if (p1 && p2) {
      followParts.push(`预计对手应 ${p1} 后你走 ${p2}`);
    } else if (p1) {
      followParts.push(`预计对手应 ${p1}`);
    }
    const alt = analysis.moves?.[1];
    if (alt && !alt.pass && alt.row >= 0 && alt.col >= 0 && Number.isFinite(alt.pointsLost)) {
      const topLoss = Number(analysis.moves[0]?.pointsLost) || 0;
      if (Math.abs(alt.pointsLost - topLoss) <= 1.2) {
        const altCoord = formatGoCoord(alt.row, alt.col, state.size);
        if (altCoord && altCoord !== coord) {
          followParts.push(`次选 ${altCoord}`);
        }
      }
    }
    reason = `${coreReason}；${followParts.join('，')}。`;
  }

  return {
    pass: false,
    row,
    col,
    coord,
    title: `推荐落子 ${coord}（${tag}）`,
    badge: leadBadge,
    badgeTone,
    reason,
    source,
    ownership: analysis?.ownership || null,
    blackWinPct: kataBlackWinPct,
    blackLead: kataBlackLead,
  };
}

/**
 * Fast synchronous preview advice (only used as last-resort offline fallback).
 */
export function getQuickGoAdvice(state, situation = null) {
  if (!state || state.status !== 'playing') return null;
  if (state.turn !== state.playerColor) return describeGoMove(state, null, situation);
  const move = chooseTacticalGoMove(state, { difficulty: 'hard', color: state.playerColor });
  return describeGoMove(state, move, situation, { source: 'tactical' });
}

/**
 * Full-strength KataGo MCTS advice (runs in Web Worker, returns real winrate,
 * score lead, PV continuation, and territory ownership).
 */
export async function getDeepGoAdviceAsync(state, situation = null) {
  if (!state || state.status !== 'playing' || state.turn !== state.playerColor) return null;
  const kata = await queryKataGo(state, { mode: 'advisor', color: state.playerColor, includeOwnership: true });
  if (kata === CANCELLED) return null;
  if (kata) {
    const picked = selectLegalKataGoMove(state, kata, { difficulty: 'hard', color: state.playerColor });
    if (picked) {
      return describeGoMove(
        state,
        picked.pass ? { pass: true } : { row: picked.row, col: picked.col, pass: false },
        situation,
        { source: 'katago', analysis: kata },
      );
    }
  }
  return getQuickGoAdvice(state, situation);
}
