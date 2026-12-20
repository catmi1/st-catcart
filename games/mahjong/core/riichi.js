/**
 * Riichi (日本立直麻将) shared pure helpers.
 *
 * The engine owns turn flow; this module owns the riichi-only data shapes that
 * must stay plain JSON and identical across the engine, preset, AI and UI:
 *   - red-five placement bookkeeping (0..33 tile ids never change),
 *   - dora indicator mapping,
 *   - dead-wall / red-five conservation,
 *   - furiten predicates (discard / temporary / riichi).
 */

const query = new URL(import.meta.url).search;
const {
  TILE_KINDS,
  tileSuit,
  tileRank,
  isNumberTile,
  countsFromTiles,
} = await import(new URL(`../tiles.js${query}`, import.meta.url).href);
const {
  isThirteenOrphans,
  checkSevenPairs,
  decomposeStandardWin,
  getTenpaiWaits,
} = await import(new URL(`./shanten.js${query}`, import.meta.url).href);

export const RIICHI_INITIAL_SCORE = 25000;
export const RIICHI_TOTAL_SCORE = 100000;
export const RIICHI_STICK_VALUE = 1000;
export const RIICHI_DEAD_WALL_SIZE = 14;
export const RIICHI_DORA_SLOTS = 5;
export const RIICHI_URA_SLOTS = 5;
export const RIICHI_RINSHAN_SLOTS = 4;
export const RIICHI_LIVE_WALL_START = 70;
export const RIICHI_MIN_WALL_FOR_RIICHI = 4;
export const RED_FIVE_TILES = [4, 13, 22];

export const WIND_TILES = [27, 28, 29, 30];
export const EAST = 27;
export const SOUTH = 28;
export const WEST = 29;
export const NORTH = 30;

export function normalizeRiichiPresetOptions(value, fallback = null) {
  if (typeof value === 'boolean') return { redFives: value };
  const raw = value && typeof value === 'object' ? value : fallback;
  const enabled = raw && Object.prototype.hasOwnProperty.call(raw, 'redFives')
    ? raw.redFives !== false
    : true;
  return { redFives: enabled };
}

export function emptyRedMap() {
  return { 4: 0, 13: 0, 22: 0 };
}

export function createRedFives(enabled = true) {
  return {
    enabled: Boolean(enabled),
    wall: enabled ? { 4: 1, 13: 1, 22: 1 } : emptyRedMap(),
    deadWall: emptyRedMap(),
    hands: [emptyRedMap(), emptyRedMap(), emptyRedMap(), emptyRedMap()],
    rivers: [emptyRedMap(), emptyRedMap(), emptyRedMap(), emptyRedMap()],
    melds: [emptyRedMap(), emptyRedMap(), emptyRedMap(), emptyRedMap()],
    archived: emptyRedMap(),
  };
}

export function redTotal(redFives) {
  if (!redFives) return 0;
  let total = 0;
  const add = (zone) => {
    for (const tile of RED_FIVE_TILES) total += zone?.[tile] || 0;
  };
  add(redFives.wall);
  add(redFives.deadWall);
  add(redFives.archived);
  for (const zone of redFives.hands || []) add(zone);
  for (const zone of redFives.rivers || []) add(zone);
  for (const zone of redFives.melds || []) add(zone);
  return total;
}

/** Moves one red five of `tile` from `from` to `to`; returns true when moved. */
export function moveRed(from, to, tile) {
  if (!from || !to || !RED_FIVE_TILES.includes(tile)) return false;
  if ((from[tile] || 0) <= 0) return false;
  from[tile] -= 1;
  to[tile] = (to[tile] || 0) + 1;
  return true;
}

export function addRed(to, tile) {
  if (to && RED_FIVE_TILES.includes(tile)) to[tile] = (to[tile] || 0) + 1;
}

export function countRedInZone(zone) {
  if (!zone) return 0;
  let total = 0;
  for (const tile of RED_FIVE_TILES) total += zone[tile] || 0;
  return total;
}

export function countRedInTiles(zone, tiles) {
  if (!zone || !Array.isArray(tiles)) return 0;
  const used = emptyRedMap();
  let total = 0;
  for (const tile of tiles) {
    if (!RED_FIVE_TILES.includes(tile)) continue;
    const remaining = (zone[tile] || 0) - used[tile];
    if (remaining > 0) {
      used[tile] += 1;
      total += 1;
    }
  }
  return total;
}

export function assertRedFiveConservation(state) {
  const red = state?.redFives;
  if (!red) throw new Error('Riichi state is missing redFives');
  const expected = red.enabled ? 3 : 0;
  for (const tile of RED_FIVE_TILES) {
    let count = 0;
    const zones = [
      red.wall,
      red.deadWall,
      red.archived,
      ...(red.hands || []),
      ...(red.rivers || []),
      ...(red.melds || []),
    ];
    for (const zone of zones) count += zone?.[tile] || 0;
    const max = red.enabled ? 1 : 0;
    if (count !== max) {
      throw new Error(`Red five conservation failed for tile ${tile}: expected ${max}, got ${count}`);
    }
  }
  const total = redTotal(red);
  if (total !== expected) {
    throw new Error(`Red five conservation failed: expected ${expected}, got ${total}`);
  }
  return true;
}

/**
 * Indicator -> dora tile. Number ranks cycle 1→2…9→1, winds cycle
 * 东→南→西→北→东 and the spec's dragons map 白(33)→发(32)→中(31)→白(33).
 */
export function doraFromIndicator(indicator) {
  if (!Number.isInteger(indicator) || indicator < 0 || indicator >= TILE_KINDS) return null;
  if (isNumberTile(indicator)) {
    const suit = tileSuit(indicator);
    const rank = tileRank(indicator);
    return suit * 9 + (rank % 9);
  }
  if (indicator >= EAST && indicator <= NORTH) {
    return EAST + ((indicator - EAST + 1) % 4);
  }
  if (indicator === 31) return 33;
  if (indicator === 32) return 31;
  if (indicator === 33) return 32;
  return null;
}

export function doraTilesFromIndicators(indicators) {
  return (indicators || []).map(doraFromIndicator).filter((id) => Number.isInteger(id));
}

export function getSeatWind(seat, dealer) {
  return EAST + ((seat - dealer + 4) % 4);
}

export function getRoundWind(matchProgress) {
  const windRound = Number.isInteger(matchProgress?.windRound) ? matchProgress.windRound : 0;
  return windRound === 1 ? SOUTH : EAST;
}

function isRiichiShapeWin(handTiles, melds = []) {
  const openCount = melds?.length || 0;
  if (!Array.isArray(handTiles) || handTiles.length + openCount * 3 !== 14) return false;
  const counts = countsFromTiles(handTiles);
  for (let id = 0; id < TILE_KINDS; id += 1) if (counts[id] > 4) return false;
  if (openCount === 0 && isThirteenOrphans(counts, 0)) return true;
  const sp = checkSevenPairs(counts, openCount);
  if (sp.isSevenPairs && !sp.isLuxury) return true;
  return decomposeStandardWin(counts, 4 - openCount).length > 0;
}

/** Shape-only waits: 13 effective tiles in, tile ids out. */
export function getShapeWaits(handTiles, melds = []) {
  if (!Array.isArray(handTiles)) return [];
  if (handTiles.length + (melds?.length || 0) * 3 !== 13) return [];
  return getTenpaiWaits(handTiles, melds, { winFilter: isRiichiShapeWin });
}

export function getDiscardFuritenWaits(state, seat) {
  let hand = state?.hands?.[seat] || [];
  const melds = state?.melds?.[seat] || [];
  if (hand.length + melds.length * 3 === 14) {
    hand = hand.slice();
    const idx = state?.drawnTile !== null && state?.drawnTile !== undefined
      ? hand.lastIndexOf(state.drawnTile)
      : -1;
    if (idx >= 0) hand.splice(idx, 1);
    else hand.pop();
  }
  const waits = getShapeWaits(hand, melds);
  if (waits.length === 0) return [];
  const history = state?.discardHistoryBySeat?.[seat] || [];
  const shown = state?.discards?.filter((d) => d.seat === seat).map((d) => d.tile) || [];
  const all = new Set([...history, ...shown]);
  return waits.filter((tile) => all.has(tile));
}

export function isDiscardFuriten(state, seat) {
  return getDiscardFuritenWaits(state, seat).length > 0;
}

export function getFuritenTypes(state, seat) {
  const types = [];
  if (isDiscardFuriten(state, seat)) types.push('discard');
  if (state?.furitenPermanent?.[seat]) types.push('riichi');
  if (state?.tempFuriten?.[seat]) types.push('temporary');
  return types;
}

export function isFuriten(state, seat) {
  return getFuritenTypes(state, seat).length > 0;
}

/** A discarded/robbed tile counts as a wait when the 13-tile shape waits on it. */
export function isWaitTileForSeat(state, seat, tile) {
  return getShapeWaits(state?.hands?.[seat], state?.melds?.[seat]).includes(tile);
}

export function isRiichiSeat(state, seat) {
  return Boolean(state?.riichiSeats?.[seat]);
}

export function aliveRiichiSeats(state) {
  const out = [];
  for (let s = 0; s < 4; s += 1) if (state?.riichiSeats?.[s]) out.push(s);
  return out;
}

export function riichiDoraIndicators(state) {
  const revealed = Math.max(0, Math.min(RIICHI_DORA_SLOTS, state?.doraRevealed || 0));
  return (state?.deadWall?.dora || []).slice(0, revealed);
}

export function riichiUraIndicators(state, includeUra) {
  if (!includeUra) return [];
  const revealed = Math.max(0, Math.min(RIICHI_DORA_SLOTS, state?.doraRevealed || 0));
  return (state?.deadWall?.ura || []).slice(0, revealed);
}

/** A concealed kan is only legal for a riichi player when the drawn tile forms the quad and the wait shape is unchanged. */
export function isRiichiAnGangAllowed(state, seat, tile) {
  const hand = state?.hands?.[seat] || [];
  const melds = state?.melds?.[seat] || [];
  if (Number.isInteger(state?.drawnTile) && state.drawnTile !== tile) return false;
  let copies = 0;
  for (const t of hand) if (t === tile) copies += 1;
  if (copies !== 4) return false;
  const beforeHand = hand.slice();
  const effectiveLen = beforeHand.length + melds.length * 3;
  if (effectiveLen === 14) {
    const dropIdx = beforeHand.indexOf(tile);
    if (dropIdx < 0) return false;
    beforeHand.splice(dropIdx, 1);
  }
  const before = new Set(getShapeWaits(beforeHand, melds));
  if (before.size === 0) return false;
  const afterHand = hand.slice();
  for (let i = 0; i < 4; i += 1) afterHand.splice(afterHand.indexOf(tile), 1);
  const after = new Set(getShapeWaits(afterHand, [...melds, { type: 'an_gang', tiles: [tile, tile, tile, tile] }]));
  if (before.size !== after.size) return false;
  for (const t of before) if (!after.has(t)) return false;
  return true;
}

/** True when a 14-tile hand has at least one discard leaving a tenpai shape. */
export function getRiichiDiscardCandidates(handTiles, melds = []) {
  if (!Array.isArray(handTiles) || handTiles.length + (melds?.length || 0) * 3 !== 14) return [];
  const tried = new Set();
  const out = [];
  for (let i = 0; i < handTiles.length; i += 1) {
    const tile = handTiles[i];
    if (tried.has(tile)) continue;
    tried.add(tile);
    const rest = handTiles.slice();
    rest.splice(i, 1);
    if (getShapeWaits(rest, melds).length > 0) out.push(tile);
  }
  return out;
}

export function canDeclareRiichi(state, seat) {
  if (!state || state.phase !== 'playing' || state.currentTurn !== seat) return false;
  if (state.drawnTile === null || state.drawnTile === undefined) return false;
  if (state.riichiSeats?.[seat]) return false;
  if (state.wall.length < RIICHI_MIN_WALL_FOR_RIICHI) return false;
  if ((state.scores?.[seat] || 0) < RIICHI_STICK_VALUE) return false;
  if (!(state.melds?.[seat] || []).every((m) => m.type === 'an_gang')) return false;
  return getRiichiDiscardCandidates(state.hands[seat], state.melds[seat]).length > 0;
}

/** First uninterrupted turn = no calls yet and this seat never discarded. */
export function isDoubleRiichiState(state, seat) {
  const called = (state?.melds || []).some((list) => (list || []).length > 0);
  if (called) return false;
  const ownDiscards = (state?.discards || []).filter((d) => d.seat === seat).length;
  return ownDiscards === 0 && (state?.discardSeq || 0) < 4;
}

