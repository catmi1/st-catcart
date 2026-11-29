/**
 * Desensitized Mahjong AI (redactedView only — never sees opponent hands or wall).
 * Uses fast memoized shanten + Top-5 candidate Ukeire + hometown missing-suit & menqing awareness,
 * bounded by a strict synchronous time budget.
 */

const query = new URL(import.meta.url).search;
const {
  TILE_KINDS,
  SUIT_HONOR,
  DRAGON_TILES,
  ORPHAN_TILES,
  tileSuit,
  tileRank,
  isNumberTile,
  isDragonTile,
  countsFromTiles,
} = await import(new URL(`./tiles.js${query}`, import.meta.url).href);
const {
  isMenQingMelds,
  calculateShanten,
  calculateThirteenOrphansShanten,
} = await import(new URL(`./rules.js${query}`, import.meta.url).href);

export const DEFAULT_AI_BUDGET_MS = 20;

/**
 * Builds a strictly redacted view for a single seat.
 * Contains NO opponent hands and NO wall tiles (only wallRemaining count).
 */
export function createRedactedView(state, seat) {
  const safeMelds = state.melds.map((seatMelds, s) =>
    seatMelds.map((m) => {
      if (m.type === 'an_gang' && s !== seat) {
        return { type: 'an_gang', concealed: true, from: m.from, count: 4 };
      }
      return {
        type: m.type,
        tiles: m.tiles.slice(),
        from: m.from,
      };
    }),
  );

  let safeReaction = null;
  if (state.pendingReaction) {
    const myOpts = state.pendingReaction.optionsBySeat[seat] || null;
    safeReaction = {
      kind: state.pendingReaction.kind,
      sourceSeat: state.pendingReaction.sourceSeat,
      tile: state.pendingReaction.tile,
      myOptions: myOpts ? JSON.parse(JSON.stringify(myOpts)) : null,
      remainingMs: state.pendingReaction.remainingMs,
    };
  }

  return {
    seat,
    phase: state.phase,
    dealer: state.dealer,
    currentTurn: state.currentTurn,
    hand: state.hands[seat].slice(),
    drawnTile: state.currentTurn === seat ? state.drawnTile : null,
    handCountsBySeat: state.hands.map((h) => h.length),
    melds: safeMelds,
    discards: state.discards.map((d) => ({ seat: d.seat, tile: d.tile, seq: d.seq })),
    wallRemaining: state.wall.length,
    scores: state.scores.slice(),
    turnFlags: { ...state.turnFlags },
    pendingReaction: safeReaction,
  };
}

function buildVisibleCounts(view) {
  const visible = countsFromTiles(view.hand);
  for (const d of view.discards) {
    visible[d.tile] += 1;
  }
  for (let s = 0; s < 4; s += 1) {
    for (const m of view.melds[s]) {
      if (m.concealed) continue;
      for (const t of m.tiles) visible[t] += 1;
    }
  }
  return visible;
}

const ORPHAN_SET = new Set(ORPHAN_TILES);

function isRelevantDraw(counts, id, checkOrphans) {
  if (counts[id] > 0) return true;
  if (checkOrphans && ORPHAN_SET.has(id)) return true;
  if (!isNumberTile(id)) return false;
  const rank = tileRank(id);
  if (rank >= 2 && counts[id - 1] > 0) return true;
  if (rank >= 3 && counts[id - 2] > 0) return true;
  if (rank <= 8 && counts[id + 1] > 0) return true;
  if (rank <= 7 && counts[id + 2] > 0) return true;
  return false;
}

function countUkeire(counts, openMeldCount, currentShanten, visibleCounts, deadlineMs, clockNow = nowMs) {
  let ukeire = 0;
  // Isolated orphan tiles can only reduce shanten if thirteen-orphans is competitive
  const checkOrphans =
    openMeldCount === 0 && calculateThirteenOrphansShanten(counts) <= currentShanten;
  for (let id = 0; id < TILE_KINDS; id += 1) {
    if (deadlineMs && clockNow() >= deadlineMs) break;
    const avail = 4 - visibleCounts[id];
    if (avail <= 0 || counts[id] >= 4) continue;
    if (!isRelevantDraw(counts, id, checkOrphans)) continue;
    counts[id] += 1;
    const nextSh = calculateShanten(counts, openMeldCount);
    counts[id] -= 1;
    if (nextSh < currentShanten) {
      ukeire += avail;
    }
  }
  return ukeire;
}

function suitDistributionBonus(counts, myMelds) {
  // Hometown rule rewards missing 1 suit (+1) or missing 2 suits (+2)
  const suitCnt = [0, 0, 0];
  for (let id = 0; id < 27; id += 1) {
    suitCnt[tileSuit(id)] += counts[id];
  }
  for (const m of myMelds) {
    if (m.concealed) continue;
    for (const t of m.tiles) {
      if (isNumberTile(t)) suitCnt[tileSuit(t)] += 1;
    }
  }
  let missing = 0;
  for (let s = 0; s < 3; s += 1) {
    if (suitCnt[s] === 0) missing += 1;
  }
  return Math.min(2, missing) * 2.2;
}

function discardSafetyScore(tile, handCounts, visibleCounts) {
  // Prefer discarding already-seen tiles late in the hand (safer against dealing in)
  const seen = visibleCounts[tile];
  let safety = seen * 0.4;
  if (tileSuit(tile) === SUIT_HONOR) {
    safety += isDragonTile(tile) ? -0.3 : 0.4;
  } else {
    const r = tileRank(tile);
    if (r === 1 || r === 9) safety += 0.3;
  }
  // Slightly penalize dropping the last tile of a dragon pair
  if (DRAGON_TILES.includes(tile) && handCounts[tile] >= 2) {
    safety -= 1.2;
  }
  return safety;
}

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Chooses a legal action during the AI's own turn (self_hu / an_gang / bu_gang / discard).
 */
export function chooseTurnAction(
  view,
  legalActions,
  { budgetMs = DEFAULT_AI_BUDGET_MS, now = nowMs } = {},
) {
  const start = now();
  const safeBudget = Math.max(0.5, Number(budgetMs) || DEFAULT_AI_BUDGET_MS);
  // Leave generous headroom so synchronous iteration never crosses the 20ms hard ceiling
  const deadline = start + Math.max(0.5, Math.min(safeBudget * 0.5, safeBudget - 5));

  // 1. Always take self-draw win
  const selfHu = legalActions.find((a) => a.type === 'SELF_HU');
  if (selfHu) return selfHu;

  const myMelds = view.melds[view.seat];
  const openCount = myMelds.length;
  const handCounts = countsFromTiles(view.hand);
  const currentShanten = calculateShanten(handCounts, openCount);
  const menQing = isMenQingMelds(myMelds);

  // 2. Evaluate concealed gang (an_gang gives +2 and preserves menqing!)
  const anGangs = legalActions.filter((a) => a.type === 'AN_GANG');
  for (const ag of anGangs) {
    if (now() >= deadline) break;
    const afterCounts = handCounts.slice();
    afterCounts[ag.tile] -= 4;
    const nextSh = calculateShanten(afterCounts, openCount + 1);
    if (nextSh <= currentShanten) {
      return ag;
    }
  }

  // 3. Evaluate add-gang (bu_gang: already broke menqing via pong, +1 bonus)
  const buGangs = legalActions.filter((a) => a.type === 'BU_GANG');
  for (const bg of buGangs) {
    if (now() >= deadline) break;
    const afterCounts = handCounts.slice();
    afterCounts[bg.tile] -= 1;
    const nextSh = calculateShanten(afterCounts, openCount);
    if (nextSh <= currentShanten && (!menQing || currentShanten <= 0)) {
      return bg;
    }
  }

  // 4. Select best discard via shanten + Top-5 tied-shanten Ukeire under strict time budget
  const discards = legalActions.filter((a) => a.type === 'DISCARD');
  if (discards.length === 1) return discards[0];

  const visibleCounts = buildVisibleCounts(view);
  const candidates = [];

  for (const act of discards) {
    if (candidates.length > 0 && now() >= deadline) break;
    const safety = discardSafetyScore(act.tile, handCounts, visibleCounts);
    handCounts[act.tile] -= 1;
    const sh = calculateShanten(handCounts, openCount);
    const suitBonus = suitDistributionBonus(handCounts, myMelds);
    handCounts[act.tile] += 1;
    candidates.push({
      act,
      sh,
      suitBonus,
      safety,
      ukeire: 0,
    });
  }

  candidates.sort((a, b) => a.sh - b.sh || b.suitBonus - a.suitBonus || b.safety - a.safety);

  // Only candidates sharing the minimum shanten can win the final tie-break
  const bestSh = candidates[0].sh;
  const tiedBest = candidates.filter((c) => c.sh === bestSh);
  if (tiedBest.length <= 1 || now() >= deadline) {
    return tiedBest[0].act;
  }

  // Compute Ukeire for up to Top-4 minimum-shanten candidates
  const topK = Math.min(4, tiedBest.length);
  for (let i = 0; i < topK; i += 1) {
    if (now() >= deadline) break;
    const cand = tiedBest[i];
    handCounts[cand.act.tile] -= 1;
    cand.ukeire = countUkeire(handCounts, openCount, cand.sh, visibleCounts, deadline, now);
    handCounts[cand.act.tile] += 1;
  }

  const scored = tiedBest.slice(0, topK);
  scored.sort((a, b) => {
    const scoreA = a.ukeire * 1.0 + a.suitBonus + a.safety;
    const scoreB = b.ukeire * 1.0 + b.suitBonus + b.safety;
    return scoreB - scoreA;
  });

  return scored[0].act;
}

/**
 * Chooses a reaction (hu / ming_gang / pong / chi / pass) during awaiting_reaction.
 */
export function chooseReactionAction(
  view,
  { budgetMs = DEFAULT_AI_BUDGET_MS, now = nowMs } = {},
) {
  const safeBudget = Math.max(0.5, Number(budgetMs) || DEFAULT_AI_BUDGET_MS);
  const deadline = now() + Math.max(0.5, Math.min(safeBudget * 0.65, safeBudget - 4));
  const rx = view.pendingReaction;
  const opts = rx?.myOptions;
  if (!rx || !opts) {
    return { type: 'REACT', seat: view.seat, action: 'pass' };
  }

  // 1. Always win if able (including rob_gang and multi-win)
  if (opts.canHu) {
    return { type: 'REACT', seat: view.seat, action: 'hu' };
  }
  if (now() >= deadline) {
    return { type: 'REACT', seat: view.seat, action: 'pass' };
  }

  const myMelds = view.melds[view.seat];
  const openCount = myMelds.length;
  const menQing = isMenQingMelds(myMelds);
  const handCounts = countsFromTiles(view.hand);
  const baseShanten = calculateShanten(handCounts, openCount);
  const tile = rx.tile;

  // 2. Ming Gang (direct gang breaks menqing -> only take if already open or high value)
  if (opts.canMingGang && now() < deadline) {
    const after = handCounts.slice();
    after[tile] -= 3;
    const nextSh = calculateShanten(after, openCount + 1);
    if (!menQing && nextSh <= baseShanten) {
      return { type: 'REACT', seat: view.seat, action: 'ming_gang' };
    }
  }

  // Helper: evaluate minimum shanten after calling pong/chi (must discard 1 tile afterward)
  function bestShantenAfterCall(removedTiles) {
    const after = handCounts.slice();
    for (const t of removedTiles) after[t] -= 1;
    let best = 8;
    for (let id = 0; id < TILE_KINDS; id += 1) {
      if (now() >= deadline) break;
      if (after[id] <= 0) continue;
      after[id] -= 1;
      const sh = calculateShanten(after, openCount + 1);
      after[id] += 1;
      if (sh < best) best = sh;
    }
    return best;
  }

  // 3. Pong
  if (opts.canPong && now() < deadline) {
    const nextSh = bestShantenAfterCall([tile, tile]);
    const isDragonPong = isDragonTile(tile);
    // Preserve menqing (x2) unless pong reaches tenpai, is dragon triplet, or already open
    const worthBreakingMenQing = nextSh <= 0 || isDragonPong;
    if (nextSh < baseShanten && (!menQing || worthBreakingMenQing)) {
      return { type: 'REACT', seat: view.seat, action: 'pong' };
    }
  }

  // 4. Chi (only for next seat)
  if (opts.canChi && Array.isArray(opts.chiCombos) && opts.chiCombos.length > 0 && now() < deadline) {
    let bestCombo = null;
    let bestSh = 8;
    for (const combo of opts.chiCombos) {
      if (now() >= deadline) break;
      const sh = bestShantenAfterCall(combo);
      if (sh < bestSh) {
        bestSh = sh;
        bestCombo = combo;
      }
    }
    // Preserve menqing (x2) unless chi gets us directly into tenpai
    if (bestCombo && bestSh < baseShanten && (!menQing || bestSh <= 0)) {
      return { type: 'REACT', seat: view.seat, action: 'chi', combo: bestCombo.slice() };
    }
  }

  return { type: 'REACT', seat: view.seat, action: 'pass' };
}
