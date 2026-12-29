/**
 * FreeCell solver & hint engine powered by vendored MIT `dealbreaker@2.1.0`
 * (Rust + WebAssembly) running in a dedicated Web Worker with direct-WASM
 * and multi-criteria heuristic fallback.
 *
 * - Solves real winning lines (~100ms mean) and caches the winning sequence so
 *   follow-up hints are instant when the player follows the line.
 * - Detects proven unsolvable positions and advises undoing instead of
 *   suggesting pointless shuffle loops.
 */

const query = new URL(import.meta.url).search;
const {
  CASCADE_COUNT,
  FREECELL_COUNT,
  FOUNDATION_COUNT,
  cardColor,
  cardRank,
  cardSuit,
  canStackOnCascade,
  formatCardLabel,
  getMovableTail,
  isTriviallyWinnable,
  maxMovableCards,
  validateFreecellDestination,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

const DB_RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];
const DB_SUITS = ['S', 'H', 'C', 'D'];
const SUIT_NAMES = ['♠', '♥', '♣', '♦'];
const CANCELLED = Symbol('freecell_solver_cancelled');

let sharedWorker = null;
let workerFailed = false;
let directSolverPromise = null;
let directSolverFailed = false;
let reqSeq = 1;
let solverGeneration = 0;
const pendingReqs = new Map();

// Cache of the latest solved winning line so consecutive hint clicks are 0ms
let cachedLine = null; // { states: Map<sig, { step, remaining }> }

function getAssetUrls() {
  return {
    workerUrl: new URL(`./solver-worker.js${query}`, import.meta.url).href,
    wasmUrl: new URL(`../../vendor/dealbreaker_bg.wasm${query}`, import.meta.url).href,
  };
}

export function cardToDealbreaker(card) {
  return `${DB_RANKS[cardRank(card) - 1]}${DB_SUITS[cardSuit(card)]}`;
}

export function freecellStateToDealbreaker(state) {
  const cell = state.freecells.map((c) => (c === null ? [] : [cardToDealbreaker(c)]));
  const foundation = state.foundations.map((height, suit) => {
    const pile = [];
    for (let rank = 1; rank <= height; rank += 1) {
      pile.push(`${DB_RANKS[rank - 1]}${DB_SUITS[suit]}`);
    }
    return pile;
  });
  const tableau = state.cascades.map((col) => col.map((c) => cardToDealbreaker(c)));
  return {
    piles: { cell, foundation, tableau },
    seed: state.dealSeed || 1,
  };
}

function stateSignature(state) {
  const f = state.freecells.map((c) => (c === null ? '_' : c)).join(',');
  const fn = state.foundations.join(',');
  const cs = state.cascades.map((col) => col.join('.')).join('|');
  return `${f}#${fn}#${cs}`;
}

function zoneFromDealbreakerGroup(group) {
  if (group === 'cell') return 'freecell';
  if (group === 'foundation') return 'foundation';
  if (group === 'tableau') return 'cascade';
  return null;
}

/**
 * Translate a dealbreaker `move` step into our engine's explicit location pair
 * and verify legality against our own engine rules.
 */
export function mapDealbreakerStep(state, step) {
  if (!step || step.type !== 'move' || !step.from || !step.to) return null;
  const fromZone = zoneFromDealbreakerGroup(step.from.group);
  const toZone = zoneFromDealbreakerGroup(step.to.group);
  const fromIndex = Number(step.from.index);
  const toIndex = Number(step.to.index);
  const count = Math.max(1, Number(step.count) || 1);
  if (!fromZone || !toZone || !Number.isInteger(fromIndex) || !Number.isInteger(toIndex)) return null;

  let from;
  if (fromZone === 'cascade') {
    const col = state.cascades[fromIndex];
    if (!Array.isArray(col) || col.length < count) return null;
    from = { zone: 'cascade', index: fromIndex, cardPos: col.length - count };
  } else {
    from = { zone: fromZone, index: fromIndex };
  }
  const to = { zone: toZone, index: toIndex };
  const source = getMovableTail(state, from);
  if (!source || source.cards.length !== count) return null;
  if (!validateFreecellDestination(state, source, to).ok) return null;
  return { from: source.from, to, cards: source.cards.slice() };
}

function describeMove(state, move, { solved = false, remainingSteps = 0 } = {}) {
  const lead = formatCardLabel(move.cards[0]);
  const countText = move.cards.length > 1 ? `${lead} 等 ${move.cards.length} 张` : lead;
  let targetText = '';
  if (move.to.zone === 'foundation') {
    targetText = `收入 ${SUIT_NAMES[move.to.index]} 收牌区`;
  } else if (move.to.zone === 'freecell') {
    targetText = `暂存到空当 ${move.to.index + 1}`;
  } else {
    const destCol = state.cascades[move.to.index];
    targetText = destCol.length === 0
      ? `移到第 ${move.to.index + 1} 列空位`
      : `叠到 ${formatCardLabel(destCol[destCol.length - 1])} 上`;
  }
  const suffix = solved && remainingSteps > 0 ? `（必胜路线，余 ${remainingSteps} 步）` : '';
  return `把 ${countText} ${targetText}${suffix}`;
}

function applyMoveToLightState(state, move) {
  const next = {
    freecells: state.freecells.slice(),
    foundations: state.foundations.slice(),
    cascades: state.cascades.map((c) => c.slice()),
  };
  let moved;
  if (move.from.zone === 'freecell') {
    moved = [next.freecells[move.from.index]];
    next.freecells[move.from.index] = null;
  } else {
    const col = next.cascades[move.from.index];
    moved = col.splice(move.from.cardPos, move.cards.length);
  }
  if (move.to.zone === 'freecell') next.freecells[move.to.index] = moved[0];
  else if (move.to.zone === 'foundation') next.foundations[move.to.index] += 1;
  else next.cascades[move.to.index].push(...moved);
  return next;
}

function cacheSolvedLine(initialState, steps) {
  if (!Array.isArray(steps) || steps.length === 0) {
    cachedLine = null;
    return;
  }
  const map = new Map();
  let cur = {
    freecells: initialState.freecells.slice(),
    foundations: initialState.foundations.slice(),
    cascades: initialState.cascades.map((c) => c.slice()),
  };
  for (let i = 0; i < steps.length; i += 1) {
    const mapped = mapDealbreakerStep(cur, steps[i]);
    if (!mapped) break;
    map.set(stateSignature(cur), { move: mapped, remainingSteps: steps.length - i });
    cur = applyMoveToLightState(cur, mapped);
    // Also record post-auto-safe state signature if safe foundation advances happen
    if (initialState.autoSafe) {
      let progressed = true;
      while (progressed) {
        progressed = false;
        const oppMin = (card) => (cardColor(card) === 'black'
          ? Math.min(cur.foundations[1], cur.foundations[3])
          : Math.min(cur.foundations[0], cur.foundations[2]));
        const isSafe = (card) => {
          const r = cardRank(card);
          return cur.foundations[cardSuit(card)] === r - 1 && (r <= 2 || oppMin(card) >= r - 1);
        };
        for (let fi = 0; fi < FREECELL_COUNT; fi += 1) {
          const c = cur.freecells[fi];
          if (c !== null && isSafe(c)) {
            cur.freecells[fi] = null;
            cur.foundations[cardSuit(c)] += 1;
            progressed = true;
            break;
          }
        }
        if (progressed) continue;
        for (let ci = 0; ci < CASCADE_COUNT; ci += 1) {
          const col = cur.cascades[ci];
          if (col.length > 0 && isSafe(col[col.length - 1])) {
            const c = col.pop();
            cur.foundations[cardSuit(c)] += 1;
            progressed = true;
            break;
          }
        }
      }
    }
  }
  cachedLine = map.size > 0 ? map : null;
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
      releaseFreecellSolver({ failed: true });
    };
    sharedWorker = w;
    return w;
  } catch (_) {
    workerFailed = true;
    return null;
  }
}

async function getDirectSolver() {
  if (directSolverFailed) return null;
  if (!directSolverPromise) {
    directSolverPromise = (async () => {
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
      return mod.Solver.fromPreset('freecell');
    })().catch(() => {
      directSolverFailed = true;
      directSolverPromise = null;
      return null;
    });
  }
  return directSolverPromise;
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

export function warmupFreecellSolver() {
  const w = getOrCreateWorker();
  if (!w) return Promise.resolve(false);
  return callWorker('warmup', {}).then(() => true).catch(() => false);
}

export function releaseFreecellSolver(options = {}) {
  solverGeneration += 1;
  if (options.failed) workerFailed = true;
  if (sharedWorker) {
    try { sharedWorker.terminate(); } catch (_) {}
    sharedWorker = null;
  }
  for (const [, entry] of pendingReqs) {
    entry.reject(CANCELLED);
  }
  pendingReqs.clear();
  cachedLine = null;
}

/**
 * Fast synchronous heuristic fallback when WASM is unavailable or a rare deal
 * exceeds the solver budget. Scores foundation pulls, uncovering needed low
 * cards, building alternating runs, freeing cells/columns, and filters futile
 * column-to-empty-column shuffles.
 */
export function findFreecellHintSync(state, { excludeKey = null } = {}) {
  if (!state || state.status !== 'playing') return null;
  if (isTriviallyWinnable(state)) {
    return {
      kind: 'autocomplete',
      reason: '牌列已排好，点上方「一键自动收牌」即可过关！',
    };
  }

  const emptyFree = state.freecells.filter((c) => c === null).length;
  const emptyCols = state.cascades.filter((c) => c.length === 0).length;
  const neededRanks = state.foundations.map((h) => h + 1);
  const candidates = [];

  const evaluateTarget = (source, to) => {
    if (!validateFreecellDestination(state, source, to).ok) return;
    const key = `${source.from.zone}:${source.from.index}:${source.from.cardPos ?? 0}->${to.zone}:${to.index}`;
    if (excludeKey && key === excludeKey) return;

    const lead = source.cards[0];
    let score = 0;

    if (to.zone === 'foundation') {
      score = 1000 - cardRank(lead) * 15;
    } else if (to.zone === 'cascade') {
      const dest = state.cascades[to.index];
      if (dest.length === 0) {
        // Moving an entire column base into an empty column accomplishes nothing
        if (source.from.zone === 'cascade' && source.from.cardPos === 0) return;
        score = source.from.zone === 'freecell' ? 190 : 120;
        if (cardRank(lead) === 13) score += 80;
      } else {
        score = 320 + source.cards.length * 18;
        if (source.from.zone === 'freecell') score += 95;
        if (source.from.zone === 'cascade' && source.from.cardPos === 0) score += 160;
      }
    } else if (to.zone === 'freecell') {
      // Avoid filling the last freecell unless uncovering an immediately needed card
      score = emptyFree <= 1 ? 15 : 55;
    }

    // Bonus for uncovering a card needed by foundations right now or soon
    if (source.from.zone === 'cascade' && source.from.cardPos > 0) {
      const srcCol = state.cascades[source.from.index];
      const uncovered = srcCol[source.from.cardPos - 1];
      const need = neededRanks[cardSuit(uncovered)];
      if (cardRank(uncovered) === need) score += 260;
      else if (cardRank(uncovered) === need + 1) score += 110;
      // Avoid splitting an already valid alternating sequence unless moving to foundation
      if (to.zone !== 'foundation' && canStackOnCascade(lead, uncovered)) {
        score -= 220;
      }
    }

    if (score > 0) {
      candidates.push({
        kind: 'move',
        from: source.from,
        to,
        cards: source.cards.slice(),
        score,
        key,
      });
    }
  };

  for (let i = 0; i < FREECELL_COUNT; i += 1) {
    const src = getMovableTail(state, { zone: 'freecell', index: i });
    if (!src) continue;
    evaluateTarget(src, { zone: 'foundation', index: cardSuit(src.cards[0]) });
    for (let c = 0; c < CASCADE_COUNT; c += 1) evaluateTarget(src, { zone: 'cascade', index: c });
  }

  for (let c = 0; c < CASCADE_COUNT; c += 1) {
    const col = state.cascades[c];
    if (col.length === 0) continue;
    const maxCap = maxMovableCards(emptyFree, emptyCols, false);
    const startMin = Math.max(0, col.length - maxCap);
    for (let pos = col.length - 1; pos >= startMin; pos -= 1) {
      const src = getMovableTail(state, { zone: 'cascade', index: c, cardPos: pos });
      if (!src) break;
      if (src.cards.length === 1) {
        evaluateTarget(src, { zone: 'foundation', index: cardSuit(src.cards[0]) });
        for (let fi = 0; fi < FREECELL_COUNT; fi += 1) {
          if (state.freecells[fi] === null) {
            evaluateTarget(src, { zone: 'freecell', index: fi });
            break;
          }
        }
      }
      let triedEmpty = false;
      for (let dest = 0; dest < CASCADE_COUNT; dest += 1) {
        if (dest === c) continue;
        if (state.cascades[dest].length === 0) {
          if (triedEmpty) continue;
          triedEmpty = true;
        }
        evaluateTarget(src, { zone: 'cascade', index: dest });
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  return {
    kind: 'move',
    from: best.from,
    to: best.to,
    cards: best.cards,
    solved: false,
    reason: describeMove(state, best, { solved: false }),
  };
}

/**
 * Primary async hint entry:
 * 1) Instant autocomplete notice if trivially winnable
 * 2) 0ms lookup from cached dealbreaker winning line
 * 3) Rust/WASM dealbreaker full solve (Worker in browser, direct WASM fallback)
 * 4) Heuristic fallback if budget exceeded
 */
export async function requestFreecellHintAsync(state) {
  if (!state || state.status !== 'playing') return null;
  if (isTriviallyWinnable(state)) {
    return {
      kind: 'autocomplete',
      reason: '牌列已排好，点上方「一键自动收牌」即可过关！',
    };
  }

  const sig = stateSignature(state);
  if (cachedLine && cachedLine.has(sig)) {
    const entry = cachedLine.get(sig);
    const source = getMovableTail(state, entry.move.from);
    if (source && validateFreecellDestination(state, source, entry.move.to).ok) {
      return {
        kind: 'move',
        from: entry.move.from,
        to: entry.move.to,
        cards: entry.move.cards,
        solved: true,
        remainingSteps: entry.remainingSteps,
        reason: describeMove(state, entry.move, { solved: true, remainingSteps: entry.remainingSteps }),
      };
    }
  }

  const gen = solverGeneration;
  let solveRes = null;
  const dbState = freecellStateToDealbreaker(state);
  const solveOpts = { timeout_ms: 450, max_states: 100000 };
  const hasWorkerRuntime = typeof Worker === 'function';
  try {
    solveRes = await callWorker('solve', { stateData: dbState, options: solveOpts });
  } catch (err) {
    if (err === CANCELLED || gen !== solverGeneration) return null;
    solveRes = null;
  }
  if (gen !== solverGeneration) return null;

  // 浏览器环境 Worker 失败时不再在主线程跑重型 WASM，直接降级至轻量启发提示；Node 测试环境允许直连 WASM
  if (!solveRes && !hasWorkerRuntime) {
    try {
      const direct = await getDirectSolver();
      if (gen !== solverGeneration) return null;
      if (direct) solveRes = direct.solve(dbState, solveOpts);
    } catch (_) {
      solveRes = null;
    }
  }
  if (gen !== solverGeneration) return null;

  if (solveRes) {
    if (solveRes.outcome === 'unsolvable') {
      cachedLine = null;
      return {
        kind: 'unsolvable',
        reason: '当前牌局已无解，建议点「撤回」退几步试试',
      };
    }
    if (solveRes.outcome === 'solved' && Array.isArray(solveRes.steps) && solveRes.steps.length > 0) {
      if (gen !== solverGeneration) return null;
      cacheSolvedLine(state, solveRes.steps);
      const first = mapDealbreakerStep(state, solveRes.steps[0]);
      if (first) {
        return {
          kind: 'move',
          from: first.from,
          to: first.to,
          cards: first.cards,
          solved: true,
          remainingSteps: solveRes.steps.length,
          reason: describeMove(state, first, { solved: true, remainingSteps: solveRes.steps.length }),
        };
      }
    }
  }

  return findFreecellHintSync(state);
}
