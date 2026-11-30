/**
 * Pure win-shape / tenpai / shanten recognition extracted from rules.js.
 *
 * This module owns standard-hand decomposition, seven pairs, thirteen orphans,
 * waiting tiles, discard hints, and the memoized shanten calculators. Scoring
 * (RULES.md §4) lives in presets/hometown.js so presets can swap it out.
 *
 * Hot-reload: propagate the importer's cache-busting query string.
 */

const query = new URL(import.meta.url).search;
const {
  TILE_KINDS,
  ORPHAN_TILES,
  tileSuit,
  tileRank,
  isNumberTile,
  countsFromTiles,
} = await import(new URL(`../tiles.js${query}`, import.meta.url).href);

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

export function getTenpaiWaits(handTiles, melds = [], options = {}) {
  const openCount = melds.length;
  if (handTiles.length + openCount * 3 !== 13) return [];
  const baseCounts = countsFromTiles(handTiles);
  // Count tiles already locked in melds to avoid impossible 5th copy
  const totalOwned = baseCounts.slice();
  for (const m of melds) {
    for (const t of m.tiles) totalOwned[t] += 1;
  }
  const winFilter =
    typeof options.winFilter === 'function'
      ? options.winFilter
      : (trial, meldList) => canWin(trial, meldList);
  const waits = [];
  for (let id = 0; id < TILE_KINDS; id += 1) {
    if (totalOwned[id] >= 4) continue;
    const trial = handTiles.slice();
    trial.push(id);
    if (winFilter(trial, melds, id)) {
      waits.push(id);
    }
  }
  return waits;
}

export function getDiscardTenpaiHints(handTiles, melds = [], visibleCounts = null, options = {}) {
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
    const waits = getTenpaiWaits(nextHand, melds, options);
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



// ============================================================================
// Guobiao special winning shapes (组合龙 / 全不靠 / 七星不靠 / 连七对)
// ============================================================================

/** Six suit↔rank-group assignments for 组合龙 / 全不靠. */
export const SPECIAL_GROUP_ASSIGNMENTS = (() => {
  const out = [];
  const base = [0, 1, 2];
  for (let a = 0; a < 3; a += 1) {
    for (let b = 0; b < 3; b += 1) {
      if (b === a) continue;
      for (let c = 0; c < 3; c += 1) {
        if (c === a || c === b) continue;
        out.push([base[a], base[b], base[c]]);
      }
    }
  }
  return out;
})();

const RANK_GROUP = [0, 1, 2, 0, 1, 2, 0, 1, 2];

function numberGroupOf(tileId) {
  if (!isNumberTile(tileId)) return -1;
  return RANK_GROUP[tileRank(tileId) - 1];
}

function numberSuitOf(tileId) {
  return tileSuit(tileId);
}

export function assignmentNumberSlots(assignment) {
  const slots = [];
  for (let suit = 0; suit < 3; suit += 1) {
    const group = assignment[suit];
    for (let rank = 1; rank <= 9; rank += 1) {
      if (RANK_GROUP[rank - 1] !== group) continue;
      slots.push(suit * 9 + rank - 1);
    }
  }
  return slots;
}

function assignmentMatchesHand(counts, assignment) {
  for (let id = 0; id < 27; id += 1) {
    if (counts[id] === 0) continue;
    if (numberGroupOf(id) !== assignment[numberSuitOf(id)]) return false;
  }
  return true;
}

/** 连七对: seven consecutive pairs in one suit, no honors. Closed hand only. */
export function isLianQiDui(counts, openMeldCount = 0) {
  if (openMeldCount !== 0) return false;
  let total = 0;
  let first = -1;
  for (let id = 0; id < TILE_KINDS; id += 1) {
    if (counts[id] === 0) continue;
    if (counts[id] !== 2) return false;
    if (id >= 27) return false;
    if (first < 0) first = id;
    total += counts[id];
  }
  if (total !== 14 || first < 0) return false;
  const suit = tileSuit(first);
  for (let i = 0; i < 7; i += 1) {
    const id = first + i;
    if (id >= 27 || tileSuit(id) !== suit || counts[id] !== 2) return false;
  }
  return true;
}

/** 全不靠: 14 distinct tiles from one 16-tile assignment set. */
export function isAllNotBy(counts, openMeldCount = 0) {
  if (openMeldCount !== 0) return false;
  let total = 0;
  for (let id = 0; id < TILE_KINDS; id += 1) {
    if (counts[id] > 1) return false;
    total += counts[id];
  }
  if (total !== 14) return false;
  return SPECIAL_GROUP_ASSIGNMENTS.some((assignment) => assignmentMatchesHand(counts, assignment));
}

/** 七星不靠: all seven honors + seven distinct number tiles of one assignment. */
export function isSevenStar(counts, openMeldCount = 0) {
  if (openMeldCount !== 0) return false;
  let total = 0;
  for (let id = 0; id < TILE_KINDS; id += 1) {
    if (counts[id] > 1) return false;
    total += counts[id];
  }
  if (total !== 14) return false;
  for (let id = 27; id < 34; id += 1) if (counts[id] !== 1) return false;
  let numbers = 0;
  for (let id = 0; id < 27; id += 1) numbers += counts[id];
  if (numbers !== 7) return false;
  return SPECIAL_GROUP_ASSIGNMENTS.some((assignment) => assignmentMatchesHand(counts, assignment));
}

/**
 * 组合龙: 9 specific tiles (147/258/369 across three suits, any suit assignment)
 * plus one standard set + pair (or one open meld + pair).
 */
export function findCombinationDragonDecompositions(counts, openMeldCount = 0) {
  if (openMeldCount > 1) return [];
  const out = [];
  for (const assignment of SPECIAL_GROUP_ASSIGNMENTS) {
    const slots = assignmentNumberSlots(assignment);
    if (!slots.every((id) => counts[id] >= 1)) continue;
    const rem = counts.slice();
    for (const id of slots) rem[id] -= 1;
    const pairs = decomposeStandardWin(rem, 1 - openMeldCount);
    for (const d of pairs) {
      out.push({
        kind: 'combination_dragon',
        assignment: assignment.slice(),
        slots: slots.slice(),
        sets: slots.map((id) => ({ type: 'special', tiles: [id] })),
        pair: d.pair,
        extraSets: d.sets,
      });
    }
  }
  return out;
}

export function isCombinationDragon(counts, openMeldCount = 0) {
  return findCombinationDragonDecompositions(counts, openMeldCount).length > 0;
}

/** Includes the special shapes without changing the legacy canWin contract. */
export function canWinWithSpecials(handTiles, melds = []) {
  if (canWin(handTiles, melds)) return true;
  const openCount = melds.length;
  if (handTiles.length + openCount * 3 !== 14) return false;
  const counts = countsFromTiles(handTiles);
  for (let id = 0; id < TILE_KINDS; id += 1) if (counts[id] > 4) return false;
  if (openCount === 0 && (isAllNotBy(counts) || isSevenStar(counts) || isLianQiDui(counts))) {
    return true;
  }
  return findCombinationDragonDecompositions(counts, openCount).length > 0;
}

/** Extra special-shape shanten used by the guobiao preset/AI. */
export function calculateSpecialShanten(counts, openMeldCount = 0) {
  let best = 8;
  if (openMeldCount === 0 && isAllNotBy(counts)) return -1;
  if (openMeldCount === 0 && isSevenStar(counts)) return -1;

  if (openMeldCount === 0) {
    // All-not-by: usable distinct slots from the best assignment, duplicates are discards.
    for (const assignment of SPECIAL_GROUP_ASSIGNMENTS) {
      let usable = 0;
      let total = 0;
      let valid = true;
      for (let id = 0; id < TILE_KINDS; id += 1) {
        const c = counts[id];
        if (c === 0) continue;
        total += c;
        if (id >= 27) usable += 1;
        else if (numberGroupOf(id) === assignment[numberSuitOf(id)]) usable += 1;
        else if (c > 0) {
          // Off-assignment tiles are always discards, not usable.
        }
      }
      if (total === 13 && valid) best = Math.min(best, 13 - usable);
    }
    // Seven-star: seven honors and seven number categories, each missing draw is one shanten.
    {
      let honors = 0;
      for (let id = 27; id < 34; id += 1) if (counts[id] > 0) honors += 1;
      for (const assignment of SPECIAL_GROUP_ASSIGNMENTS) {
        let nums = 0;
        for (let id = 0; id < 27; id += 1) {
          if (counts[id] > 0 && numberGroupOf(id) === assignment[numberSuitOf(id)]) nums += 1;
        }
        const unique = honors + Math.min(7, nums);
        if (unique > 0) best = Math.min(best, Math.max(0, 13 - unique));
      }
    }
  }

  if (openMeldCount <= 1) {
    for (const assignment of SPECIAL_GROUP_ASSIGNMENTS) {
      const slots = assignmentNumberSlots(assignment);
      let missingSlots = 0;
      const rem = counts.slice();
      for (const id of slots) {
        if (rem[id] > 0) rem[id] -= 1;
        else missingSlots += 1;
      }
      const remSh = calculateStandardShanten(rem, openMeldCount + 3);
      const sh = remSh < 0 ? -1 : Math.max(0, missingSlots) + remSh;
      if (sh < best) best = sh;
    }
  }

  return best;
}

export function calculateGuobiaoShanten(counts, openMeldCount = 0) {
  let best = calculateShanten(counts, openMeldCount);
  const special = calculateSpecialShanten(counts, openMeldCount);
  if (special < best) best = special;
  return best;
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