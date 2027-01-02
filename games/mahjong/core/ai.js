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
} = await import(new URL(`../tiles.js${query}`, import.meta.url).href);
const {
  isMenQingMelds,
  calculateShanten,
  calculateGuobiaoShanten,
  calculateThirteenOrphansShanten,
} = await import(new URL(`../rules.js${query}`, import.meta.url).href);

const { DEFAULT_PRESET_ID, getLoadedPreset } = await import(
  new URL(`../presets/registry.js${query}`, import.meta.url).href
);
const defaultPreset = getLoadedPreset(DEFAULT_PRESET_ID);

export const DEFAULT_AI_BUDGET_MS = defaultPreset.aiPolicy.defaultBudgetMs;

function presetFor(view) {
  return getLoadedPreset(view?.presetId || DEFAULT_PRESET_ID);
}

function shantenFor(preset, counts, openCount) {
  return preset.id === 'guobiao'
    ? calculateGuobiaoShanten(counts, openCount)
    : calculateShanten(counts, openCount);
}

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
    presetId: state.presetId || DEFAULT_PRESET_ID,
    presetOptions: state.presetOptions ? { ...state.presetOptions } : null,
    phase: state.phase,
    dealer: state.dealer,
    currentTurn: state.currentTurn,
    dingqueSuit: Number.isInteger(state.dingqueSuits?.[seat]) ? state.dingqueSuits[seat] : null,
    dingqueSuits: Array.isArray(state.dingqueSuits) ? state.dingqueSuits.slice() : null,
    wonSeats: Array.isArray(state.wonSeats) ? state.wonSeats.slice() : null,
    hand: state.hands[seat].slice(),
    drawnTile: state.currentTurn === seat ? state.drawnTile : null,
    handCountsBySeat: state.hands.map((h) => h.length),
    melds: safeMelds,
    discards: state.discards.map((d) => ({ seat: d.seat, tile: d.tile, seq: d.seq })),
    flowers: (state.flowers || [[], [], [], []]).map((f) => f.slice()),
    wallRemaining: state.wall.length,
    scores: state.scores.slice(),
    matchProgress: state.matchProgress ? JSON.parse(JSON.stringify(state.matchProgress)) : null,
    turnFlags: { ...state.turnFlags },
    pendingReaction: safeReaction,
    riichiSeats: Array.isArray(state.riichiSeats) ? state.riichiSeats.slice() : null,
    doubleRiichiSeats: Array.isArray(state.doubleRiichiSeats) ? state.doubleRiichiSeats.slice() : null,
    ippatsuEligible: Array.isArray(state.ippatsuEligible) ? state.ippatsuEligible.slice() : null,
    furitenPermanent: Array.isArray(state.furitenPermanent) ? state.furitenPermanent.slice() : null,
    tempFuriten: Array.isArray(state.tempFuriten) ? state.tempFuriten.slice() : null,
    riichiSticks: state.riichiSticks || 0,
    doraRevealed: state.doraRevealed || 0,
    doraIndicators: Array.isArray(state.deadWall?.dora)
      ? state.deadWall.dora.slice(0, Math.max(0, Math.min(5, state.doraRevealed || 0)))
      : [],
    redFiveEnabled: state.redFives?.enabled !== false,
    myRedFives: state.redFives?.hands?.[seat] ? { ...state.redFives.hands[seat] } : null,
    drawnTileIsRed: state.currentTurn === seat ? Boolean(state.drawnTileIsRed) : false,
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
  for (const ind of view.doraIndicators || []) {
    if (Number.isInteger(ind) && ind >= 0 && ind < TILE_KINDS) visible[ind] += 1;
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

function discardSafetyScore(tile, handCounts, visibleCounts, view = null) {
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
  if (view) {
    const threats = [];
    for (let s = 0; s < 4; s += 1) {
      if (s !== view.seat && view.riichiSeats?.[s]) threats.push(s);
    }
    if (threats.length > 0) {
      const pressure = Math.min(3, threats.length);
      if (!isNumberTile(tile)) safety += 0.9 * pressure;
      else {
        const rank = tileRank(tile);
        if (rank === 1 || rank === 9) safety += 0.8 * pressure;
      }
      for (const s of threats) {
        if (view.discards.some((d) => d.seat === s && d.tile === tile)) {
          safety += 1.3;
          break;
        }
      }
    }
  }
  return safety;
}

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Discard fan bonus: the potential LEFT AFTER the discard minus the potential
 * before it. Higher remaining potential is always better (positive delta).
 * This applies to both 四川 and 国标; the old guobiao branch had the sign
 * reversed and actively preferred discards that destroyed fan shape.
 */
export function computeFanBonus(presetId, afterCounts, myMelds, basePotential) {
  const after = presetId === 'sichuan'
    ? sichuanPotential(afterCounts, myMelds)
    : guobiaoPotential(afterCounts, myMelds);
  return after - basePotential;
}

/**
 * Cheap (sub-millisecond) guobiao potential score. It does not attempt a full
 * fan calculation: it only nudges the AI toward keeping one-suit, triplet,
 * seven-pair, dragon/wind and all-simple structures under the 20ms cap.
 */
export function guobiaoPotential(counts, myMelds) {
  let score = 0;
  const suitTotals = [0, 0, 0];
  let honors = 0;
  let pairs = 0;
  let triplets = 0;
  let dragons = 0;
  let winds = 0;
  let simples = 0;
  for (let id = 0; id < TILE_KINDS; id += 1) {
    const c = counts[id];
    if (!c) continue;
    if (id >= 27) {
      honors += c;
      if (id >= 31) dragons += c;
      else winds += c;
    } else {
      suitTotals[tileSuit(id)] += c;
      if (tileRank(id) >= 2 && tileRank(id) <= 8) simples += c;
    }
    if (c >= 2) pairs += 1;
    if (c >= 3) triplets += 1;
  }
  for (const m of myMelds) {
    if (m.type === 'chi') suitTotals[tileSuit(m.tiles[0])] += 3;
    else {
      const t = m.tiles[0];
      if (t >= 27) {
        honors += 3;
        if (t >= 31) dragons += 3;
        else winds += 3;
      } else {
        suitTotals[tileSuit(t)] += 3;
        if (tileRank(t) >= 2 && tileRank(t) <= 8) simples += 3;
      }
    }
  }
  const maxSuit = Math.max(...suitTotals);
  const total = suitTotals.reduce((a, b) => a + b, 0) + honors;
  if (maxSuit >= 9 && total > 0) score += 5.5;
  if (maxSuit + honors >= 9 && maxSuit > 0 && honors > 0) score += 3.2;
  if (triplets >= 3) score += 4.0;
  else if (triplets >= 2) score += 1.8;
  if (pairs >= 4) score += 3.0;
  if (dragons >= 2) score += 2.2;
  if (winds >= 2) score += 1.2;
  if (honors === 0 && simples === total) score += 2.0;
  return score;
}

function hasMissingSuit(hand, dingqueSuit) {
  if (!Number.isInteger(dingqueSuit)) return false;
  return (hand || []).some((id) => isNumberTile(id) && tileSuit(id) === dingqueSuit);
}

/** 定缺：张数最少的一门，张数相同时丢掉对子/搭子更少的一门。 */
export function chooseDingqueSuit(view) {
  const hand = view?.hand || [];
  const counts = [0, 0, 0];
  for (const id of hand) if (isNumberTile(id)) counts[tileSuit(id)] += 1;
  let best = 0;
  let bestScore = Infinity;
  for (let suit = 0; suit < 3; suit += 1) {
    let pairs = 0;
    let connected = 0;
    for (let rank = 1; rank <= 9; rank += 1) {
      const id = suit * 9 + rank - 1;
      const c = counts[id] || 0;
      if (c >= 2) pairs += c >= 3 ? 2 : 1;
      if (rank <= 8 && c > 0 && (counts[id + 1] || 0) > 0) connected += 1;
      if (rank <= 7 && c > 0 && (counts[id + 2] || 0) > 0) connected += 0.5;
    }
    const score = counts[suit] * 100 + pairs * 4 + connected;
    if (score < bestScore) {
      bestScore = score;
      best = suit;
    }
  }
  return best;
}

/** 四川潜力：清一色、碰碰胡、七对、根。 */
function sichuanPotential(counts, myMelds) {
  let maxSuit = 0;
  let triplets = 0;
  let quads = 0;
  let pairs = 0;
  for (let suit = 0; suit < 3; suit += 1) {
    let total = 0;
    for (let rank = 1; rank <= 9; rank += 1) {
      const id = suit * 9 + rank - 1;
      const c = counts[id] || 0;
      total += c;
      if (c >= 3) triplets += 1;
      if (c >= 2) pairs += 1;
      if (c === 4) quads += 1;
    }
    maxSuit = Math.max(maxSuit, total);
  }
  for (const m of myMelds || []) {
    if (m.type === 'chi') continue;
    const t = m.tiles?.[0];
    if (Number.isInteger(t) && t < 27) {
      if (m.type === 'pong') triplets += 1;
      if (m.type === 'an_gang' || m.type === 'ming_gang' || m.type === 'bu_gang') {
        triplets += 1;
        quads += 1;
      }
    }
  }
  let score = maxSuit * 0.8 + triplets * 2.2 + quads * 3 + pairs * 0.8;
  if (maxSuit >= 9) score += 4;
  if (triplets >= 3) score += 3;
  return score;
}

/**
 * Chooses a legal action during the AI's own turn (self_hu / an_gang / bu_gang / discard).
 */
export function chooseTurnAction(
  view,
  legalActions,
  { budgetMs = null, now = nowMs } = {},
) {
  const start = now();
  const preset = presetFor(view);
  const baseBudget = budgetMs === null ? (preset.aiPolicy?.defaultBudgetMs || DEFAULT_AI_BUDGET_MS) : budgetMs;
  const safeBudget = Math.max(0.5, Number(baseBudget) || DEFAULT_AI_BUDGET_MS);
  // Leave generous headroom so synchronous iteration never crosses the 20ms hard ceiling
  const deadline = start + Math.max(0.5, Math.min(safeBudget * 0.5, safeBudget - 5));

  const missingDingque = preset.id === 'sichuan' && hasMissingSuit(view.hand, view.dingqueSuit);

  // 1. Always take self-draw win (unless the dingque is still in hand)
  const selfHu = legalActions.find((a) => a.type === 'SELF_HU');
  if (selfHu && !missingDingque) return selfHu;

  // 2. 定缺未清：只打缺门，绝不碰/杠/胡。
  if (missingDingque) {
    const discard = legalActions.find((a) => a.type === 'DISCARD');
    if (discard) return discard;
    return legalActions[0];
  }

  // 日麻立直后：只自摸、合法暗杠或摸切；绝不主动换牌。
  if (preset.id === 'riichi' && view.riichiSeats?.[view.seat]) {
    const anGang = legalActions.find((a) => a.type === 'AN_GANG');
    if (anGang) return anGang;
    if (view.drawnTile !== null && view.drawnTile !== undefined) {
      const auto = legalActions.find((a) => a.type === 'DISCARD' && a.tile === view.drawnTile);
      if (auto) return auto;
    }
    const discard = legalActions.find((a) => a.type === 'DISCARD');
    if (discard) return discard;
    return legalActions[0];
  }

  const myMelds = view.melds[view.seat];
  const openCount = myMelds.length;
  const handCounts = countsFromTiles(view.hand);
  const currentShanten = shantenFor(preset, handCounts, openCount);
  const riichiDeclare = preset.id === 'riichi'
    ? legalActions.find((a) => a.type === 'RIICHI_DECLARE')
    : null;
  const attachDiscardRed = (act) => {
    if (!act || act.type !== 'DISCARD' || preset.id !== 'riichi') return act;
    if (!view.redFiveEnabled || !view.myRedFives) return act;
    const redCnt = view.myRedFives[act.tile] || 0;
    if (redCnt > 0 && handCounts[act.tile] > redCnt) {
      return { ...act, red: false };
    }
    return act;
  };
  const maybeDeclare = (act) => {
    const clean = attachDiscardRed(act);
    if (!riichiDeclare || !clean || clean.type !== 'DISCARD') return clean;
    if (Array.isArray(riichiDeclare.discards) && riichiDeclare.discards.includes(clean.tile)) {
      return {
        type: 'RIICHI_DECLARE',
        seat: view.seat,
        tile: clean.tile,
        ...(clean.red === false ? { red: false } : {}),
      };
    }
    return clean;
  };
  const menQing = isMenQingMelds(myMelds);
  const fanAware = Boolean(preset.aiPolicy?.fanAware);
  const potentialFor = (counts) => preset.id === 'sichuan'
    ? sichuanPotential(counts, myMelds)
    : guobiaoPotential(counts, myMelds);
  const basePotential = fanAware ? potentialFor(handCounts) : 0;

  // 2. Evaluate concealed gang (an_gang gives +2 and preserves menqing!)
  const anGangs = legalActions.filter((a) => a.type === 'AN_GANG');
  for (const ag of anGangs) {
    if (now() >= deadline) break;
    const afterCounts = handCounts.slice();
    afterCounts[ag.tile] -= 4;
    const nextSh = shantenFor(preset, afterCounts, openCount + 1);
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
    const nextSh = shantenFor(preset, afterCounts, openCount);
    if (nextSh <= currentShanten && (!menQing || currentShanten <= 0 || fanAware)) {
      return bg;
    }
  }

  // 4. Select best discard via shanten + Top-5 tied-shanten Ukeire under strict time budget
  const discards = legalActions.filter((a) => a.type === 'DISCARD');
  if (discards.length === 1) return maybeDeclare(discards[0]);

  const visibleCounts = buildVisibleCounts(view);
  const candidates = [];

  for (const act of discards) {
    if (candidates.length > 0 && now() >= deadline) break;
    const safety = discardSafetyScore(act.tile, handCounts, visibleCounts, view);
    const losingOnlyRedFive = preset.id === 'riichi' && view.redFiveEnabled
      && (view.myRedFives?.[act.tile] || 0) > 0
      && handCounts[act.tile] <= (view.myRedFives?.[act.tile] || 0);
    handCounts[act.tile] -= 1;
    const sh = shantenFor(preset, handCounts, openCount);
    const suitBonus = preset.aiPolicy?.missingSuitBonus ? suitDistributionBonus(handCounts, myMelds) : 0;
    const fanBonus = (fanAware
      ? computeFanBonus(preset.id, handCounts, myMelds, basePotential)
      : 0) - (losingOnlyRedFive ? 1.8 : 0);
    handCounts[act.tile] += 1;
    candidates.push({
      act,
      sh,
      suitBonus,
      fanBonus,
      safety,
      ukeire: 0,
    });
  }

  candidates.sort(
    (a, b) => a.sh - b.sh || b.fanBonus - a.fanBonus || b.suitBonus - a.suitBonus || b.safety - a.safety,
  );

  // Only candidates sharing the minimum shanten can win the final tie-break
  const bestSh = candidates[0].sh;
  const tiedBest = candidates.filter((c) => c.sh === bestSh);
  if (tiedBest.length <= 1 || now() >= deadline) {
    return maybeDeclare(tiedBest[0].act);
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
    const scoreA = a.ukeire * 1.0 + a.suitBonus + a.safety + a.fanBonus * 0.9;
    const scoreB = b.ukeire * 1.0 + b.suitBonus + b.safety + b.fanBonus * 0.9;
    return scoreB - scoreA;
  });

  return maybeDeclare(scored[0].act);
}

/**
 * Chooses a reaction (hu / ming_gang / pong / chi / pass) during awaiting_reaction.
 */
export function chooseReactionAction(
  view,
  { budgetMs = null, now = nowMs } = {},
) {
  const preset = presetFor(view);
  const baseBudget = budgetMs === null ? (preset.aiPolicy?.defaultBudgetMs || DEFAULT_AI_BUDGET_MS) : budgetMs;
  const safeBudget = Math.max(0.5, Number(baseBudget) || DEFAULT_AI_BUDGET_MS);
  const deadline = now() + Math.max(0.5, Math.min(safeBudget * 0.65, safeBudget - 4));
  const rx = view.pendingReaction;
  const opts = rx?.myOptions;
  if (!rx || !opts) {
    return { type: 'REACT', seat: view.seat, action: 'pass' };
  }

  // 定缺未清绝不能碰/杠/胡。
  if (preset.id === 'sichuan' && hasMissingSuit(view.hand, view.dingqueSuit)) {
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
  const preserveMenQing = preset.aiPolicy?.preserveMenQing !== false;
  const fanAware = Boolean(preset.aiPolicy?.fanAware);
  const handCounts = countsFromTiles(view.hand);
  const baseShanten = shantenFor(preset, handCounts, openCount);
  const tile = rx.tile;

  // 2. Ming Gang (direct gang breaks menqing -> only take if already open or high value)
  if (opts.canMingGang && now() < deadline) {
    const after = handCounts.slice();
    after[tile] -= 3;
    const nextSh = shantenFor(preset, after, openCount + 1);
    if ((!menQing || !preserveMenQing || fanAware) && nextSh <= baseShanten) {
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
      const sh = shantenFor(preset, after, openCount + 1);
      after[id] += 1;
      if (sh < best) best = sh;
    }
    return best;
  }

  const isRiichiOpenYakuSafe = (meldObj, removedTiles) => {
    if (preset.id !== 'riichi') return true;
    const nextHand = view.hand.slice();
    for (const t of removedTiles) {
      const i = nextHand.indexOf(t);
      if (i >= 0) nextHand.splice(i, 1);
    }
    const nextMelds = [...myMelds, meldObj];
    const roundWindTile = 27 + ((view.matchProgress?.windRound || 0) % 4);
    const seatWindTile = 27 + ((view.seat - view.dealer + 4) % 4);
    // Immediate yakuhai meld guarantees an open yaku.
    if (meldObj.type !== 'chi') {
      const t = meldObj.tiles[0];
      if (isDragonTile(t) || t === roundWindTile || t === seatWindTile) return true;
    }
    // Check if an existing meld is already yakuhai.
    for (const m of myMelds) {
      if (m.type !== 'chi') {
        const t = m.tiles[0];
        if (isDragonTile(t) || t === roundWindTile || t === seatWindTile) return true;
      }
    }
    // Check best post-call discard: if it reaches tenpai, require real open yaku;
    // otherwise require tanyao-only tiles (2-8) or flush concentration so we don't lock into no-yaku.
    const counts = countsFromTiles(nextHand);
    const getYakuWaits = preset.scoring?.getRiichiYakuWaits;
    let bestSh = 8;
    let hasYakuTenpai = false;
    let hasTanyaoPath = false;
    for (let id = 0; id < TILE_KINDS; id += 1) {
      if (now() >= deadline) break;
      if (counts[id] <= 0) continue;
      counts[id] -= 1;
      const sh = shantenFor(preset, counts, openCount + 1);
      if (sh < bestSh) bestSh = sh;
      if (sh === 0 && typeof getYakuWaits === 'function') {
        const rest13 = nextHand.slice();
        rest13.splice(rest13.indexOf(id), 1);
        const yw = getYakuWaits(rest13, nextMelds, {
          seat: view.seat,
          dealer: view.dealer,
          matchProgress: view.matchProgress,
          redFiveEnabled: view.redFiveEnabled,
        });
        if (yw.length > 0) hasYakuTenpai = true;
      }
      if (!hasTanyaoPath) {
        const meldsAllSimple = nextMelds.every((m) => m.tiles.every((x) => isNumberTile(x) && tileRank(x) >= 2 && tileRank(x) <= 8));
        if (meldsAllSimple) {
          let bad = 0;
          for (let k = 0; k < TILE_KINDS; k += 1) {
            if (counts[k] > 0 && (!isNumberTile(k) || tileRank(k) === 1 || tileRank(k) === 9)) bad += counts[k];
          }
          if (bad === 0) hasTanyaoPath = true;
        }
      }
      counts[id] += 1;
    }
    if (bestSh <= 0) return hasYakuTenpai;
    return hasTanyaoPath;
  };

  // 3. Pong
  if (opts.canPong && now() < deadline) {
    const nextSh = bestShantenAfterCall([tile, tile]);
    const isDragonPong = isDragonTile(tile);
    const roundWindTile = 27 + ((view.matchProgress?.windRound || 0) % 4);
    const seatWindTile = 27 + ((view.seat - view.dealer + 4) % 4);
    const isYakuhaiPong = isDragonPong || (preset.id === 'riichi' && (tile === roundWindTile || tile === seatWindTile));
    // Preserve menqing (x2) unless pong reaches tenpai, is yakuhai triplet, or already open
    const worthBreakingMenQing = nextSh <= 0 || isYakuhaiPong;
    if (
      nextSh < baseShanten
      && (!preserveMenQing || !menQing || worthBreakingMenQing)
      && isRiichiOpenYakuSafe({ type: 'pong', tiles: [tile, tile, tile], from: rx.sourceSeat }, [tile, tile])
    ) {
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
    if (
      bestCombo
      && bestSh < baseShanten
      && (!preserveMenQing || !menQing || bestSh <= 0)
      && isRiichiOpenYakuSafe({ type: 'chi', tiles: [...bestCombo, tile].sort((a, b) => a - b), from: rx.sourceSeat }, bestCombo)
    ) {
      return { type: 'REACT', seat: view.seat, action: 'chi', combo: bestCombo.slice() };
    }
  }

  return { type: 'REACT', seat: view.seat, action: 'pass' };
}
