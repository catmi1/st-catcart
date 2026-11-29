/**
 * Pure Mahjong rules: win detection, all-decomposition enumeration, tenpai waits,
 * fast memoized shanten calculation, and table-driven hometown scoring (RULES.md).
 */

const query = new URL(import.meta.url).search;
const {
  TILE_KINDS,
  SUIT_WAN,
  SUIT_TIAO,
  SUIT_TONG,
  DRAGON_TILES,
  ORPHAN_TILES,
  tileSuit,
  tileRank,
  isNumberTile,
  isHonorTile,
  countsFromTiles,
} = await import(new URL(`./tiles.js${query}`, import.meta.url).href);

export const SCORE_CAP = 64;

/**
 * Table-driven base pattern definitions matching RULES.md §4.1 verbatim.
 */
export const PATTERN_TABLE = [
  {
    id: 'thirteen_orphans',
    name: '十三幺',
    base: 16,
    supersedes: [
      'ping_hu',
      'seven_pairs',
      'luxury_seven_pairs',
      'mixed_one_suit',
      'pure_one_suit',
      'all_pungs',
      'pure_straight',
      'small_three_dragons',
      'big_three_dragons',
      'all_melded',
    ],
  },
  {
    id: 'big_three_dragons',
    name: '大三元',
    base: 12,
    supersedes: ['small_three_dragons', 'ping_hu'],
  },
  {
    id: 'pure_one_suit',
    name: '清一色',
    base: 8,
    supersedes: ['mixed_one_suit', 'ping_hu'],
  },
  {
    id: 'luxury_seven_pairs',
    name: '豪华七对',
    base: 8,
    supersedes: ['seven_pairs', 'ping_hu'],
  },
  {
    id: 'small_three_dragons',
    name: '小三元',
    base: 6,
    supersedes: ['ping_hu'],
  },
  {
    id: 'all_pungs',
    name: '碰碰胡',
    base: 4,
    supersedes: ['ping_hu'],
  },
  {
    id: 'seven_pairs',
    name: '七对',
    base: 4,
    supersedes: ['ping_hu'],
  },
  {
    id: 'mixed_one_suit',
    name: '混一色',
    base: 4,
    supersedes: ['ping_hu'],
  },
  {
    id: 'pure_straight',
    name: '一条龙',
    base: 4,
    supersedes: ['ping_hu'],
  },
  {
    id: 'all_melded',
    name: '全求人',
    base: 4,
    supersedes: ['ping_hu'],
  },
  {
    id: 'ping_hu',
    name: '平胡',
    base: 1,
    supersedes: [],
  },
];

const PATTERN_BY_ID = new Map(PATTERN_TABLE.map((p) => [p.id, p]));

export function isThirteenOrphans(counts, openMeldCount = 0) {
  if (openMeldCount !== 0) return false;
  let total = 0;
  let pairCount = 0;
  for (let id = 0; id < TILE_KINDS; id += 1) {
    const c = counts[id];
    if (c === 0) continue;
    total += c;
  }
  if (total !== 14) return false;
  for (const id of ORPHAN_TILES) {
    const c = counts[id];
    if (c < 1 || c > 2) return false;
    if (c === 2) pairCount += 1;
  }
  return pairCount === 1;
}

export function checkSevenPairs(counts, openMeldCount = 0) {
  if (openMeldCount !== 0) return { isSevenPairs: false, isLuxury: false };
  let total = 0;
  let pairs = 0;
  let quads = 0;
  for (let id = 0; id < TILE_KINDS; id += 1) {
    const c = counts[id];
    if (c === 0) continue;
    if (c !== 2 && c !== 4) return { isSevenPairs: false, isLuxury: false };
    total += c;
    pairs += c / 2;
    if (c === 4) quads += 1;
  }
  const ok = total === 14 && pairs === 7;
  return { isSevenPairs: ok, isLuxury: ok && quads >= 1 };
}

/**
 * Enumerates all valid standard decompositions (4 melds + 1 pair) for concealed tiles.
 * Returns array of { pair: number, sets: Array<{ type: 'chi'|'pong', tiles: number[] }> }.
 */
export function decomposeStandardWin(counts, neededSets) {
  const results = [];
  const seenKeys = new Set();
  const work = counts.slice();

  function searchSets(startIdx, setsAcc, pairTile) {
    let idx = startIdx;
    while (idx < TILE_KINDS && work[idx] === 0) idx += 1;
    if (idx === TILE_KINDS) {
      if (setsAcc.length === neededSets) {
        const key = `${pairTile}|${setsAcc.map((s) => `${s.type}:${s.tiles.join(',')}`).join(';')}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          results.push({
            pair: pairTile,
            sets: setsAcc.map((s) => ({ type: s.type, tiles: s.tiles.slice() })),
          });
        }
      }
      return;
    }

    // Try pung (triplet)
    if (work[idx] >= 3) {
      work[idx] -= 3;
      setsAcc.push({ type: 'pong', tiles: [idx, idx, idx] });
      searchSets(idx, setsAcc, pairTile);
      setsAcc.pop();
      work[idx] += 3;
    }

    // Try chi (sequence) for number tiles rank 1..7
    if (isNumberTile(idx) && tileRank(idx) <= 7 && work[idx + 1] > 0 && work[idx + 2] > 0) {
      work[idx] -= 1;
      work[idx + 1] -= 1;
      work[idx + 2] -= 1;
      setsAcc.push({ type: 'chi', tiles: [idx, idx + 1, idx + 2] });
      searchSets(idx, setsAcc, pairTile);
      setsAcc.pop();
      work[idx] += 1;
      work[idx + 1] += 1;
      work[idx + 2] += 1;
    }
  }

  for (let pair = 0; pair < TILE_KINDS; pair += 1) {
    if (work[pair] < 2) continue;
    work[pair] -= 2;
    searchSets(0, [], pair);
    work[pair] += 2;
  }

  return results;
}

export function canWin(handTiles, melds = []) {
  const openCount = melds.length;
  if (handTiles.length + openCount * 3 !== 14) return false;
  const counts = countsFromTiles(handTiles);
  for (let id = 0; id < TILE_KINDS; id += 1) {
    if (counts[id] > 4) return false;
  }
  if (isThirteenOrphans(counts, openCount)) return true;
  if (checkSevenPairs(counts, openCount).isSevenPairs) return true;
  return decomposeStandardWin(counts, 4 - openCount).length > 0;
}

export function getTenpaiWaits(handTiles, melds = []) {
  const openCount = melds.length;
  if (handTiles.length + openCount * 3 !== 13) return [];
  const baseCounts = countsFromTiles(handTiles);
  // Count tiles already locked in melds to avoid impossible 5th copy
  const totalOwned = baseCounts.slice();
  for (const m of melds) {
    for (const t of m.tiles) totalOwned[t] += 1;
  }
  const waits = [];
  for (let id = 0; id < TILE_KINDS; id += 1) {
    if (totalOwned[id] >= 4) continue;
    const trial = handTiles.slice();
    trial.push(id);
    if (canWin(trial, melds)) {
      waits.push(id);
    }
  }
  return waits;
}

export function getDiscardTenpaiHints(handTiles, melds = [], visibleCounts = null) {
  const openCount = melds.length;
  if (handTiles.length + openCount * 3 !== 14) return [];
  const tried = new Set();
  const hints = [];

  for (let i = 0; i < handTiles.length; i += 1) {
    const discardTile = handTiles[i];
    if (tried.has(discardTile)) continue;
    tried.add(discardTile);

    const nextHand = handTiles.slice();
    nextHand.splice(i, 1);
    const waits = getTenpaiWaits(nextHand, melds);
    if (waits.length > 0) {
      hints.push({
        discardTile,
        waits: waits.map((tile) => ({
          tile,
          remaining: visibleCounts ? Math.max(0, 4 - (visibleCounts[tile] || 0)) : null,
        })),
      });
    }
  }
  return hints;
}

/**
 * Resolves table-driven base patterns via supersedes[] elimination and sums bases.
 */
export function resolveBasePatterns(matchedIds) {
  const matchedSet = new Set(matchedIds);
  const suppressed = new Set();
  for (const id of matchedSet) {
    const def = PATTERN_BY_ID.get(id);
    if (!def) continue;
    for (const s of def.supersedes) {
      suppressed.add(s);
    }
  }
  const kept = [];
  let baseTotal = 0;
  for (const def of PATTERN_TABLE) {
    if (matchedSet.has(def.id) && !suppressed.has(def.id)) {
      kept.push({ id: def.id, name: def.name, base: def.base });
      baseTotal += def.base;
    }
  }
  return { patterns: kept, baseTotal };
}

export function isMenQingMelds(melds = []) {
  // Only an_gang preserves menqing; chi, pong, ming_gang, bu_gang all break menqing
  return melds.every((m) => m.type === 'an_gang');
}

export function countMissingSuits(allTiles) {
  let hasWan = false;
  let hasTiao = false;
  let hasTong = false;
  for (let i = 0; i < allTiles.length; i += 1) {
    const suit = tileSuit(allTiles[i]);
    if (suit === SUIT_WAN) hasWan = true;
    else if (suit === SUIT_TIAO) hasTiao = true;
    else if (suit === SUIT_TONG) hasTong = true;
  }
  const present = (hasWan ? 1 : 0) + (hasTiao ? 1 : 0) + (hasTong ? 1 : 0);
  const missing = 3 - present;
  return {
    missingSuits: missing,
    bonus: Math.min(2, missing),
  };
}

function detectSuitPatterns(allTiles) {
  const numberSuits = new Set();
  let hasHonor = false;
  for (let i = 0; i < allTiles.length; i += 1) {
    const id = allTiles[i];
    if (isHonorTile(id)) hasHonor = true;
    else numberSuits.add(tileSuit(id));
  }
  return {
    isPureOneSuit: numberSuits.size === 1 && !hasHonor,
    isMixedOneSuit: numberSuits.size === 1 && hasHonor,
  };
}

function hasPureStraight(allSets) {
  // Checks if there are chi sequences 123, 456, 789 of the same number suit
  const seqBySuit = [new Set(), new Set(), new Set()];
  for (const set of allSets) {
    if (set.type !== 'chi') continue;
    const minTile = Math.min(...set.tiles);
    if (!isNumberTile(minTile)) continue;
    const suit = tileSuit(minTile);
    const rank = tileRank(minTile);
    if (rank === 1 || rank === 4 || rank === 7) {
      seqBySuit[suit].add(rank);
    }
  }
  return seqBySuit.some((s) => s.has(1) && s.has(4) && s.has(7));
}

function evaluateDragonPatterns(allSets, pairTile) {
  const dragonTriplets = new Set();
  for (const set of allSets) {
    if (set.type === 'chi') continue;
    const t = set.tiles[0];
    if (DRAGON_TILES.includes(t)) dragonTriplets.add(t);
  }
  const isBig = dragonTriplets.size === 3;
  const isSmall = !isBig && dragonTriplets.size === 2 && DRAGON_TILES.includes(pairTile);
  return { isBigThreeDragons: isBig, isSmallThreeDragons: isSmall };
}

export function computeSinglePayment(subtotal, multiplier, isWinnerDealer, isPayerDealer) {
  const dealerBonus = isWinnerDealer || isPayerDealer ? 1 : 0;
  return Math.min(SCORE_CAP, subtotal * multiplier + dealerBonus);
}

/**
 * Full scoring engine strictly implementing RULES.md §4.
 */
export function scoreWin({
  handTiles,
  melds = [],
  isSelfDraw = false,
  isGangFlower = false,
  isRobGang = false,
  isSeaBottom = false,
  isWinnerDealer = false,
  isPayerDealer = false,
}) {
  const openCount = melds.length;
  if (handTiles.length + openCount * 3 !== 14) {
    return null;
  }

  const counts = countsFromTiles(handTiles);
  const allTiles = handTiles.slice();
  for (const m of melds) {
    for (const t of m.tiles) allTiles.push(t);
  }

  const suitFlags = detectSuitPatterns(allTiles);
  const candidates = [];

  // 1. Thirteen orphans
  if (isThirteenOrphans(counts, openCount)) {
    candidates.push(resolveBasePatterns(['thirteen_orphans']));
  }

  // 2. Seven pairs / Luxury seven pairs
  const sp = checkSevenPairs(counts, openCount);
  if (sp.isSevenPairs) {
    const ids = [sp.isLuxury ? 'luxury_seven_pairs' : 'seven_pairs'];
    if (suitFlags.isPureOneSuit) ids.push('pure_one_suit');
    else if (suitFlags.isMixedOneSuit) ids.push('mixed_one_suit');
    candidates.push(resolveBasePatterns(ids));
  }

  // 3. Standard 4-sets + 1-pair decompositions (pick highest scoring valid decomposition)
  const decomps = decomposeStandardWin(counts, 4 - openCount);
  const isAllMelded =
    openCount === 4 &&
    !isSelfDraw &&
    melds.every((m) => m.type !== 'an_gang');

  for (const d of decomps) {
    const allSets = [
      ...melds.map((m) => ({ type: m.type === 'chi' ? 'chi' : 'pong', tiles: m.tiles })),
      ...d.sets,
    ];
    const ids = ['ping_hu'];
    if (suitFlags.isPureOneSuit) ids.push('pure_one_suit');
    else if (suitFlags.isMixedOneSuit) ids.push('mixed_one_suit');

    if (allSets.every((s) => s.type !== 'chi')) {
      ids.push('all_pungs');
    }
    if (hasPureStraight(allSets)) {
      ids.push('pure_straight');
    }
    const dragons = evaluateDragonPatterns(allSets, d.pair);
    if (dragons.isBigThreeDragons) ids.push('big_three_dragons');
    else if (dragons.isSmallThreeDragons) ids.push('small_three_dragons');

    if (isAllMelded) {
      ids.push('all_melded');
    }
    candidates.push(resolveBasePatterns(ids));
  }

  if (candidates.length === 0) return null;

  // Pick the decomposition with maximum baseTotal
  candidates.sort((a, b) => b.baseTotal - a.baseTotal);
  const bestBase = candidates[0];

  // Independent additive bonuses (RULES.md §4.2)
  const { missingSuits, bonus: missingSuitBonus } = countMissingSuits(allTiles);

  let anGangCount = 0;
  let mingGangCount = 0;
  for (const m of melds) {
    if (m.type === 'an_gang') anGangCount += 1;
    else if (m.type === 'ming_gang' || m.type === 'bu_gang') mingGangCount += 1;
  }
  const anGangBonus = anGangCount * 2;
  const mingGangBonus = mingGangCount * 1;

  const extras = [];
  if (missingSuitBonus > 0) {
    extras.push({
      id: 'missing_suit',
      name: missingSuits === 1 ? '缺一门' : missingSuits === 2 ? '缺两门' : '全字缺门',
      points: missingSuitBonus,
    });
  }
  if (anGangCount > 0) {
    extras.push({ id: 'an_gang', name: `暗杠×${anGangCount}`, points: anGangBonus });
  }
  if (mingGangCount > 0) {
    extras.push({ id: 'ming_gang', name: `明杠×${mingGangCount}`, points: mingGangBonus });
  }
  let specialBonus = 0;
  if (isGangFlower) {
    specialBonus += 2;
    extras.push({ id: 'gang_flower', name: '杠上开花', points: 2 });
  }
  if (isRobGang) {
    specialBonus += 2;
    extras.push({ id: 'rob_gang', name: '抢杠胡', points: 2 });
  }
  // Sea bottom and gang flower are mutually exclusive (RULES.md §2 & §4.2)
  if (isSeaBottom && !isGangFlower) {
    specialBonus += 2;
    extras.push({ id: 'sea_bottom', name: '海底捞月', points: 2 });
  }

  const subtotal = bestBase.baseTotal + missingSuitBonus + anGangBonus + mingGangBonus + specialBonus;

  // Multipliers (RULES.md §4.3): MenQing x2, SelfDraw x2, both x4
  const isMenQing = isMenQingMelds(melds);
  const menQingMult = isMenQing ? 2 : 1;
  const selfDrawMult = isSelfDraw ? 2 : 1;
  const multiplier = menQingMult * selfDrawMult;

  const dealerBonus = isWinnerDealer || isPayerDealer ? 1 : 0;
  const singlePayment = computeSinglePayment(subtotal, multiplier, isWinnerDealer, isPayerDealer);

  return {
    patterns: bestBase.patterns,
    baseTotal: bestBase.baseTotal,
    missingSuits,
    missingSuitBonus,
    anGangCount,
    mingGangCount,
    anGangBonus,
    mingGangBonus,
    specialBonus,
    extras,
    subtotal,
    isMenQing,
    isSelfDraw,
    menQingMult,
    selfDrawMult,
    multiplier,
    dealerBonus,
    singlePayment,
  };
}

// ============================================================================
// Fast Memoized Shanten Calculator (Suit Pareto-Frontier Decomposition)
// ============================================================================

const suitFrontierCache = new Map();

function getSuitParetoFrontier(counts, offset = 0) {
  let key = 0;
  let totalTiles = 0;
  for (let i = 0; i < 9; i += 1) {
    const v = counts[offset + i];
    key = key * 5 + v;
    totalTiles += v;
  }
  const cached = suitFrontierCache.get(key);
  if (cached) return cached;

  // Best taatsu count for each possible set count (0..4)
  const bestTaatsuBySets = [-1, -1, -1, -1, -1];
  const work = [
    counts[offset],
    counts[offset + 1],
    counts[offset + 2],
    counts[offset + 3],
    counts[offset + 4],
    counts[offset + 5],
    counts[offset + 6],
    counts[offset + 7],
    counts[offset + 8],
  ];

  function dfsTaatsu(idx, sets, taatsu, remTiles) {
    const cap = 4 - sets;
    if (taatsu >= cap) {
      if (cap > bestTaatsuBySets[sets]) bestTaatsuBySets[sets] = cap;
      return;
    }
    if (taatsu + (remTiles >> 1) <= bestTaatsuBySets[sets]) {
      return;
    }
    let i = idx;
    while (i < 9 && work[i] === 0) i += 1;
    if (i === 9) {
      if (taatsu > bestTaatsuBySets[sets]) bestTaatsuBySets[sets] = taatsu;
      return;
    }
    // Pair
    if (work[i] >= 2) {
      work[i] -= 2;
      dfsTaatsu(i, sets, taatsu + 1, remTiles - 2);
      work[i] += 2;
    }
    // Adjacent wait (ryanmen/penchan)
    if (i <= 7 && work[i + 1] > 0) {
      work[i] -= 1;
      work[i + 1] -= 1;
      dfsTaatsu(i, sets, taatsu + 1, remTiles - 2);
      work[i] += 1;
      work[i + 1] += 1;
    }
    // Gap wait (kanchan)
    if (i <= 6 && work[i + 2] > 0) {
      work[i] -= 1;
      work[i + 2] -= 1;
      dfsTaatsu(i, sets, taatsu + 1, remTiles - 2);
      work[i] += 1;
      work[i + 2] += 1;
    }
    // Skip single tile
    const saved = work[i];
    work[i] = 0;
    dfsTaatsu(i + 1, sets, taatsu, remTiles - saved);
    work[i] = saved;
  }

  function dfsSets(idx, sets, remTiles) {
    let i = idx;
    while (i < 9 && work[i] === 0) i += 1;
    if (i === 9 || sets === 4) {
      dfsTaatsu(0, sets, 0, remTiles);
      return;
    }
    if (work[i] >= 3) {
      work[i] -= 3;
      dfsSets(i, sets + 1, remTiles - 3);
      work[i] += 3;
    }
    if (i <= 6 && work[i + 1] > 0 && work[i + 2] > 0) {
      work[i] -= 1;
      work[i + 1] -= 1;
      work[i + 2] -= 1;
      dfsSets(i, sets + 1, remTiles - 3);
      work[i] += 1;
      work[i + 1] += 1;
      work[i + 2] += 1;
    }
    // Also explore skipping set at i (could be better used as taatsu or pair elsewhere)
    dfsSets(i + 1, sets, remTiles);
  }

  dfsSets(0, 0, totalTiles);

  // Convert to Pareto frontier (discard dominated pairs)
  const frontier = [];
  for (let s = 4; s >= 0; s -= 1) {
    const t = bestTaatsuBySets[s];
    if (t < 0) continue;
    let dominated = false;
    for (const [es, et] of frontier) {
      if (es >= s && es + et >= s + t) {
        dominated = true;
        break;
      }
    }
    if (!dominated) {
      frontier.push([s, t]);
    }
  }

  if (suitFrontierCache.size > 30000) {
    suitFrontierCache.clear();
  }
  suitFrontierCache.set(key, frontier);
  return frontier;
}

export function calculateStandardShanten(counts, openMeldCount = 0) {
  let minShanten = 8;

  function evalWithoutPair(work, hasPair) {
    let honorSets = 0;
    let honorTaatsu = 0;
    for (let id = 27; id < TILE_KINDS; id += 1) {
      if (work[id] >= 3) honorSets += 1;
      else if (work[id] === 2) honorTaatsu += 1;
    }

    const f0 = getSuitParetoFrontier(work, 0);
    const f1 = getSuitParetoFrontier(work, 9);
    const f2 = getSuitParetoFrontier(work, 18);

    for (let i0 = 0; i0 < f0.length; i0 += 1) {
      const [s0, t0] = f0[i0];
      for (let i1 = 0; i1 < f1.length; i1 += 1) {
        const [s1, t1] = f1[i1];
        for (let i2 = 0; i2 < f2.length; i2 += 1) {
          const [s2, t2] = f2[i2];
          const totalSets = openMeldCount + s0 + s1 + s2 + honorSets;
          const rawTaatsu = t0 + t1 + t2 + honorTaatsu;
          const usableTaatsu = Math.min(Math.max(0, 4 - totalSets), rawTaatsu);
          const sh = 8 - 2 * totalSets - usableTaatsu - (hasPair ? 1 : 0);
          if (sh < minShanten) minShanten = sh;
        }
      }
    }
  }

  evalWithoutPair(counts, false);
  for (let id = 0; id < TILE_KINDS; id += 1) {
    if (counts[id] >= 2) {
      counts[id] -= 2;
      evalWithoutPair(counts, true);
      counts[id] += 2;
    }
  }
  return minShanten;
}

export function calculateSevenPairsShanten(counts) {
  let pairs = 0;
  let unique = 0;
  for (let id = 0; id < TILE_KINDS; id += 1) {
    const c = counts[id];
    if (c > 0) unique += 1;
    if (c >= 2) pairs += 1;
    if (c === 4) pairs += 1;
  }
  // Cap at 7 pairs (luxury seven pairs allows 4-of-a-kind as 2 pairs in our rules)
  const effectivePairs = Math.min(7, pairs);
  return 6 - effectivePairs;
}

export function calculateThirteenOrphansShanten(counts) {
  let uniqueOrphans = 0;
  let hasPair = false;
  for (const id of ORPHAN_TILES) {
    if (counts[id] >= 1) uniqueOrphans += 1;
    if (counts[id] >= 2) hasPair = true;
  }
  return 13 - uniqueOrphans - (hasPair ? 1 : 0);
}

/**
 * Returns minimum shanten (-1 means complete winning hand, 0 means tenpai).
 */
export function calculateShanten(counts, openMeldCount = 0) {
  let best = calculateStandardShanten(counts, openMeldCount);
  if (openMeldCount === 0) {
    const sp = calculateSevenPairsShanten(counts);
    if (sp < best) best = sp;
    const to = calculateThirteenOrphansShanten(counts);
    if (to < best) best = to;
  }
  return best;
}
