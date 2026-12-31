/**
 * Spider Solitaire solver & hint coordinator:
 * - Primary: vendored MIT `dealbreaker@2.1.0` (Rust + WASM) fair determinized
 *   Monte Carlo solver running in a Web Worker (never peeks at hidden cards).
 * - Fallback & 4-suit tactical backup: deep multi-ply Beam Search from engine.js.
 * - Supports cycling through the top ranked hints on repeated hint clicks.
 */

const query = new URL(import.meta.url).search;
const {
  COLUMN_COUNT,
  STOCK_ROUND_SIZE,
  cardRank,
  cardSuit,
  findHintsRanked,
  formatCardLabel,
  getMovableRun,
  validateMove,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

const DB_RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];
const DB_SUITS = ['S', 'H', 'C', 'D'];
const CANCELLED = Symbol('spider_solver_cancelled');

let sharedWorker = null;
let workerFailed = false;
const directSolvers = new Map();
let directFailed = false;
let directModPromise = null;
let reqSeq = 1;
let solverGeneration = 0;
let latestAsyncSeq = 0;
const pendingReqs = new Map();

let cachedSig = '';
let cachedList = [];
let cachedCycleIdx = 0;

function getAssetUrls() {
  return {
    workerUrl: new URL(`./solver-worker.js${query}`, import.meta.url).href,
    wasmUrl: new URL(`../../vendor/dealbreaker_bg.wasm${query}`, import.meta.url).href,
  };
}

export function spiderPresetForMode(mode) {
  if (Number(mode) === 4) return 'spider';
  if (Number(mode) === 2) return 'spider-2suit';
  return 'spider-1suit';
}

function spiderCardToDb(card, faceDown = false) {
  const rank = DB_RANKS[cardRank(card) - 1];
  const suit = DB_SUITS[cardSuit(card)];
  return faceDown ? `~${rank}${suit}` : `${rank}${suit}`;
}

export function spiderStateToDealbreaker(state) {
  const tableau = state.cascades.map((col, idx) => {
    const up = state.faceUp[idx] || 0;
    const hiddenCount = Math.max(0, col.length - up);
    return col.map((c, pos) => spiderCardToDb(c, pos < hiddenCount));
  });
  // Dealbreaker pops from the end of stock[0] onto tableau[0..9]; our engine splices from index 0.
  const stockPile = [];
  for (let i = state.stock.length - 1; i >= 0; i -= 1) {
    stockPile.push(spiderCardToDb(state.stock[i], true));
  }
  const foundation = Array.from({ length: 8 }, (_, idx) => {
    const run = state.collectedRuns?.[idx];
    if (!Array.isArray(run) || run.length === 0) return [];
    return run.map((c) => spiderCardToDb(c, false));
  });
  return {
    piles: {
      stock: [stockPile],
      foundation,
      tableau,
    },
    seed: state.dealSeed || 1,
  };
}

function stateSignature(state) {
  return `${state.mode}|${state.moves}|${state.deals}|${state.completedRuns}|${state.cascades.map((c, i) => `${state.faceUp[i]}:${c.join('.')}`).join('/')}`;
}

function describeSpiderHint(state, hint) {
  if (hint.stock) {
    return hint.reason || '当前暂无更优走法，建议点右上「发牌」发一轮新牌';
  }
  const lead = formatCardLabel(hint.cards[0]);
  const qty = hint.cards.length > 1 ? `${lead} 等 ${hint.cards.length} 张` : lead;
  const destCol = state.cascades[hint.to.column];
  const destText = destCol.length === 0
    ? `移到第 ${hint.to.column + 1} 列空位`
    : `叠到 ${formatCardLabel(destCol[destCol.length - 1])} 上`;
  const tags = [];
  if (hint.completesRun) tags.push('可收齐整组');
  if (hint.sameSuit) tags.push('同花相连');
  if (hint.revealsHidden) tags.push('翻开暗牌');
  if (hint.clearsColumn) tags.push('腾出空列');
  if (hint.solverWins > 0 && hint.solverSamples > 0) {
    tags.push(`模拟胜率 ${hint.solverWins}/${hint.solverSamples}`);
  }
  const note = tags.length > 0 ? `（${tags.join(' · ')}）` : '';
  return `把 ${qty} ${destText}${note}`;
}

export function mapDealbreakerSpiderStep(state, candidate) {
  const step = candidate?.step;
  if (!step) return null;
  if (step.type === 'deal') {
    const hasEmpty = state.cascades.some((c) => c.length === 0);
    if (state.stock.length === 0 || hasEmpty) return null;
    return {
      stock: true,
      remainingRounds: state.stock.length / STOCK_ROUND_SIZE,
      solverWins: candidate.wins || 0,
      solverSamples: candidate.samples || 0,
      reason: '当前牌面已整理到位，建议点「发牌」发一轮新牌',
    };
  }
  if (step.type !== 'move' || step.from?.group !== 'tableau' || step.to?.group !== 'tableau') {
    return null;
  }
  const fromCol = Number(step.from.index);
  const toCol = Number(step.to.index);
  const count = Math.max(1, Number(step.count) || 1);
  if (!Number.isInteger(fromCol) || !Number.isInteger(toCol) || fromCol < 0 || fromCol >= COLUMN_COUNT || toCol < 0 || toCol >= COLUMN_COUNT) {
    return null;
  }
  const srcCascade = state.cascades[fromCol];
  if (!Array.isArray(srcCascade) || srcCascade.length < count) return null;
  const cardPos = srcCascade.length - count;
  const run = getMovableRun(state, fromCol, cardPos);
  if (!run || run.cards.length !== count) return null;
  if (!validateMove(state, run.from, { column: toCol }).ok) return null;

  const firstVisible = srcCascade.length - state.faceUp[fromCol];
  const destCascade = state.cascades[toCol];
  const sameSuit = destCascade.length > 0 && cardSuit(destCascade[destCascade.length - 1]) === run.suit;
  const revealsHidden = cardPos > 0 && cardPos === firstVisible;
  const clearsColumn = cardPos === 0 && destCascade.length > 0;

  // Reject pointless lateral hops between two identical-rank off-suit parents
  // so Monte Carlo rollouts never suggest oscillating back-and-forth moves.
  if (!sameSuit && !revealsHidden && !clearsColumn && cardPos > firstVisible && destCascade.length > 0) {
    const parent = srcCascade[cardPos - 1];
    const runRank = cardRank(run.cards[0]);
    if (cardRank(parent) === runRank + 1 && cardSuit(parent) !== run.suit) {
      return null;
    }
  }
  // Reject moving a whole column into an empty column (pure no-op shuffle).
  if (cardPos === 0 && destCascade.length === 0) {
    return null;
  }

  const mapped = {
    from: run.from,
    to: { column: toCol },
    cards: run.cards.slice(),
    length: run.cards.length,
    suit: run.suit,
    sameSuit,
    revealsHidden,
    clearsColumn,
    solverWins: candidate.wins || 0,
    solverSamples: candidate.samples || 0,
  };
  mapped.reason = describeSpiderHint(state, mapped);
  return mapped;
}

function getOrCreateWorker() {
  if (workerFailed || typeof Worker !== 'function') return null;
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
      releaseSpiderSolver({ failed: true });
    };
    sharedWorker = w;
    return w;
  } catch (_) {
    workerFailed = true;
    return null;
  }
}

async function getDirectSolver(presetId) {
  if (directFailed) return null;
  if (directSolvers.has(presetId)) return directSolvers.get(presetId);
  try {
    if (!directModPromise) {
      directModPromise = (async () => {
        const mod = await import(
          new URL(`../../vendor/dealbreaker-engine.mjs${query}`, import.meta.url).href
        );
        if (typeof process !== 'undefined' && typeof process.getBuiltinModule === 'function') {
          const fs = process.getBuiltinModule('node:fs');
          const url = process.getBuiltinModule('node:url');
          const wasmPath = url.fileURLToPath(new URL('../../vendor/dealbreaker_bg.wasm', import.meta.url));
          mod.initFromBytes(fs.readFileSync(wasmPath));
        } else {
          const { wasmUrl } = getAssetUrls();
          await mod.init(wasmUrl);
        }
        return mod;
      })();
    }
    const mod = await directModPromise;
    const solver = mod.Solver.fromPreset(presetId);
    directSolvers.set(presetId, solver);
    return solver;
  } catch (_) {
    directFailed = true;
    directModPromise = null;
    return null;
  }
}

function callWorker(type, payload) {
  const worker = getOrCreateWorker();
  if (!worker) return Promise.resolve(null);
  const { wasmUrl } = getAssetUrls();
  return new Promise((resolve, reject) => {
    const id = reqSeq++;
    pendingReqs.set(id, { resolve, reject });
    try {
      worker.postMessage({ id, type, wasmUrl, ...payload });
    } catch (err) {
      pendingReqs.delete(id);
      reject(err);
    }
  });
}

export function warmupSpiderSolver(mode = 1) {
  const w = getOrCreateWorker();
  if (!w) return Promise.resolve(false);
  return callWorker('warmup', { presetId: spiderPresetForMode(mode) }).then(() => true).catch(() => false);
}

export function releaseSpiderSolver(options = {}) {
  solverGeneration += 1;
  latestAsyncSeq += 1;
  if (options.failed) workerFailed = true;
  if (sharedWorker) {
    try { sharedWorker.terminate(); } catch (_) {}
    sharedWorker = null;
  }
  for (const [, entry] of pendingReqs) {
    entry.reject(CANCELLED);
  }
  pendingReqs.clear();
  cachedSig = '';
  cachedList = [];
  cachedCycleIdx = 0;
}

function hintKey(h) {
  if (!h) return '';
  if (h.stock) return 'STOCK';
  return `${h.from.column}:${h.from.cardPos}->${h.to.column}`;
}

export function hasSpiderHintCache(state) {
  if (!state || state.status !== 'playing') return false;
  return stateSignature(state) === cachedSig && cachedList.length > 0;
}

/**
 * Synchronous 0ms hint step: cycles cached top-3 moves on repeated clicks, or
 * computes immediate 2-ply Beam Search candidates so the board responds in 0ms.
 */
export function getSpiderHintSync(state) {
  if (!state || state.status !== 'playing') return { hint: null, fromCache: false };
  const sig = stateSignature(state);
  if (sig === cachedSig && cachedList.length > 0) {
    cachedCycleIdx = (cachedCycleIdx + 1) % cachedList.length;
    return { hint: cachedList[cachedCycleIdx], fromCache: true };
  }
  const beamCandidates = findHintsRanked(state, 3).map((cand) => (
    cand.stock ? cand : { ...cand, reason: describeSpiderHint(state, cand) }
  ));
  if (beamCandidates.length === 0) {
    cachedSig = '';
    cachedList = [];
    cachedCycleIdx = 0;
    return { hint: null, fromCache: false };
  }
  cachedSig = sig;
  cachedList = beamCandidates;
  cachedCycleIdx = 0;
  return { hint: cachedList[0], fromCache: false };
}

/**
 * Primary async hint entry for Spider:
 * Runs vendored `dealbreaker` fair Monte Carlo solver (never peeks hidden cards)
 * and merges top winning moves ahead of the 2-ply Beam Search candidates.
 */
export async function requestSpiderHintAsync(state) {
  if (!state || state.status !== 'playing') return null;
  const gen = solverGeneration;
  const myAsyncSeq = ++latestAsyncSeq;
  const sig = stateSignature(state);
  const presetId = spiderPresetForMode(state.mode);
  const dbState = spiderStateToDealbreaker(state);
  const hintOpts = state.mode === 4
    ? { samples: 3, max_candidates: 3, solve: { timeout_ms: 130, max_states: 14000 } }
    : { samples: 4, max_candidates: 3, solve: { timeout_ms: 140, max_states: 16000 } };

  const hasWorkerRuntime = typeof Worker === 'function';
  let report = null;
  try {
    report = await callWorker('hints', { presetId, stateData: dbState, options: hintOpts });
  } catch (err) {
    if (err === CANCELLED || gen !== solverGeneration) return null;
    report = null;
  }
  if (gen !== solverGeneration || myAsyncSeq !== latestAsyncSeq) return null;

  // 浏览器环境 Worker 失败时不再阻塞主线程，直接沿用公平 2-ply Beam Search 候选；Node 环境允许直连 WASM
  if (!report && !hasWorkerRuntime) {
    try {
      const direct = await getDirectSolver(presetId);
      if (gen !== solverGeneration || myAsyncSeq !== latestAsyncSeq) return null;
      if (direct) report = direct.hints(dbState, hintOpts);
    } catch (_) {
      report = null;
    }
  }
  if (gen !== solverGeneration || myAsyncSeq !== latestAsyncSeq) return null;

  const merged = [];
  const seen = new Set();

  if (report && Array.isArray(report.candidates)) {
    for (const cand of report.candidates) {
      if ((cand?.wins || 0) <= 0) continue;
      const mapped = mapDealbreakerSpiderStep(state, cand);
      if (!mapped) continue;
      const key = hintKey(mapped);
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(mapped);
      }
    }
  }

  const beamCandidates = findHintsRanked(state, 3);
  for (const cand of beamCandidates) {
    const withReason = cand.stock ? cand : { ...cand, reason: describeSpiderHint(state, cand) };
    const key = hintKey(withReason);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(withReason);
    }
    if (merged.length >= 3) break;
  }

  if (gen !== solverGeneration || myAsyncSeq !== latestAsyncSeq) return null;

  if (merged.length === 0) {
    if (cachedSig === sig) {
      cachedSig = '';
      cachedList = [];
      cachedCycleIdx = 0;
    }
    return null;
  }

  const nextList = merged.slice(0, 3);
  if (cachedSig === sig) {
    // 同一盘面后台细化完成时保留玩家当前轮换位置，避免连点提示重复同一条建议
    cachedList = nextList;
    if (cachedCycleIdx >= nextList.length) cachedCycleIdx = 0;
  } else {
    cachedSig = sig;
    cachedList = nextList;
    cachedCycleIdx = 0;
  }
  return cachedList[cachedCycleIdx];
}
