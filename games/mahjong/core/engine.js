/**
 * Pure JSON-serializable Mahjong state machine strictly implementing RULES.md.
 * Command -> { state, events } protocol; never mutates input state.
 */

const query = new URL(import.meta.url).search;
const {
  TILE_KINDS,
  ALL_TILE_KINDS,
  FLOWER_START,
  FLOWER_TILES,
  TOTAL_TILES,
  TOTAL_TILES_WITH_FLOWERS,
  tileSuit,
  tileRank,
  isNumberTile,
  isFlowerTile,
  tileMaxCopies,
  countsFromTiles,
  sortTiles,
} = await import(new URL(`../tiles.js${query}`, import.meta.url).href);
const match = await import(new URL(`./match.js${query}`, import.meta.url).href);
const riichiCore = await import(new URL(`./riichi.js${query}`, import.meta.url).href);
const { getTenpaiWaits: getHometownTenpaiWaits } = await import(
  new URL(`./shanten.js${query}`, import.meta.url).href
);
const {
  DEFAULT_PRESET_ID,
  getPresetMeta,
  getLoadedPreset,
  isPresetReady,
} = await import(new URL(`../presets/registry.js${query}`, import.meta.url).href);

// Presets are preloaded by the registry, so every synchronous engine path can
// resolve state.presetId without a hometown fallback.
const hometownPreset = getLoadedPreset(DEFAULT_PRESET_ID);

export const MAHJONG_STATE_VERSION = 1;
export const MAHJONG_SAVE_VERSION = 2;
export const INITIAL_SCORE = hometownPreset.initialScore;
export const REACTION_TIMEOUT_MS = 8000;
export const DEFAULT_MATCH_FORMAT = match.DEFAULT_MATCH_FORMAT;

export function nextSeat(seat) {
  return (seat + 1) % 4;
}

export function getChiCombos(hand, tile) {
  if (!isNumberTile(tile)) return [];
  const rank = tileRank(tile);
  const suit = tileSuit(tile);
  const has = (id) => tileSuit(id) === suit && hand.includes(id);
  const combos = [];

  if (rank >= 3 && has(tile - 2) && has(tile - 1)) {
    combos.push([tile - 2, tile - 1]);
  }
  if (rank >= 2 && rank <= 8 && has(tile - 1) && has(tile + 1)) {
    combos.push([tile - 1, tile + 1]);
  }
  if (rank <= 7 && has(tile + 1) && has(tile + 2)) {
    combos.push([tile + 1, tile + 2]);
  }
  return combos;
}

function removeTilesOnce(hand, toRemove) {
  const next = hand.slice();
  for (const tile of toRemove) {
    const idx = next.indexOf(tile);
    if (idx < 0) {
      throw new Error(`Hand does not contain required tile ${tile}`);
    }
    next.splice(idx, 1);
  }
  return sortTiles(next);
}

function countInHand(hand, tile) {
  let n = 0;
  for (let i = 0; i < hand.length; i += 1) {
    if (hand[i] === tile) n += 1;
  }
  return n;
}

function resolvePreset(state) {
  const id = state?.presetId || DEFAULT_PRESET_ID;
  return getLoadedPreset(id);
}

function isSichuan(state) {
  return resolvePreset(state).id === 'sichuan';
}

function isRiichi(state) {
  return resolvePreset(state).id === 'riichi';
}

function riichiOptionFor(state) {
  return riichiCore.normalizeRiichiPresetOptions(state?.presetOptions);
}

function sichuanVariant(state) {
  return state?.presetOptions?.variant === 'xuezhou' ? 'xuezhou' : 'xuezhan';
}

function dingqueSuitFor(state, seat) {
  const value = state?.dingqueSuits?.[seat];
  return Number.isInteger(value) && value >= 0 && value <= 2 ? value : null;
}

function hasDingqueInHand(state, seat) {
  const suit = dingqueSuitFor(state, seat);
  if (suit === null) return false;
  return (state.hands?.[seat] || []).some((id) => isNumberTile(id) && tileSuit(id) === suit);
}

function isWonSeat(state, seat) {
  return Boolean(state?.wonSeats?.[seat]);
}

/**
 * Seats that still participate in money flow. 血战 exits winners; 血流 keeps
 * everyone in the game (and therefore in gang payments).
 */
function isMoneySeat(state, seat) {
  if (!isSichuan(state)) return true;
  if (sichuanVariant(state) === 'xuezhan') return !isWonSeat(state, seat);
  return true;
}

function moneyOpponents(state, seat) {
  const out = [];
  for (let s = 0; s < 4; s += 1) {
    if (s !== seat && isMoneySeat(state, s)) out.push(s);
  }
  return out;
}

function nextActiveSeat(state, from, { skipWon = null } = {}) {
  const skip = skipWon === null
    ? (isSichuan(state) && sichuanVariant(state) === 'xuezhan')
    : Boolean(skipWon);
  let seat = nextSeat(from);
  for (let guard = 0; guard < 4; guard += 1) {
    if (!skip || !isWonSeat(state, seat)) return seat;
    seat = nextSeat(seat);
  }
  return seat;
}

function normalizePresetOptions(presetId, presetOptions, fallback = null) {
  if (presetId === 'sichuan') {
    const variant = presetOptions?.variant || presetOptions || fallback?.variant || fallback || 'xuezhan';
    return { variant: variant === 'xuezhou' ? 'xuezhou' : 'xuezhan' };
  }
  if (presetId === 'riichi') {
    const source = presetOptions && typeof presetOptions === 'object' ? presetOptions : fallback;
    return riichiCore.normalizeRiichiPresetOptions(source);
  }
  return null;
}

function appliesSichuanFields(state) {
  return (state?.presetId || DEFAULT_PRESET_ID) === 'sichuan';
}

function appliesRiichiFields(state) {
  return (state?.presetId || DEFAULT_PRESET_ID) === 'riichi';
}

function ensureRiichiState(state) {
  if (!appliesRiichiFields(state)) return;
  state.presetOptions = riichiCore.normalizeRiichiPresetOptions(state.presetOptions);
  for (const key of ['riichiSeats', 'doubleRiichiSeats', 'ippatsuEligible', 'furitenPermanent', 'tempFuriten']) {
    if (!Array.isArray(state[key]) || state[key].length !== 4) state[key] = [false, false, false, false];
    state[key] = state[key].map((v) => Boolean(v));
  }
  if (!Array.isArray(state.discardHistoryBySeat) || state.discardHistoryBySeat.length !== 4) {
    state.discardHistoryBySeat = [[], [], [], []];
    for (const d of state.discards || []) {
      if (Number.isInteger(d.seat) && d.seat >= 0 && d.seat < 4) state.discardHistoryBySeat[d.seat].push(d.tile);
    }
  }
  for (let s = 0; s < 4; s += 1) {
    if (!Array.isArray(state.discardHistoryBySeat[s])) state.discardHistoryBySeat[s] = [];
  }
  if (!state.deadWall || typeof state.deadWall !== 'object') {
    state.deadWall = { dora: [], ura: [], rinshan: [], pad: [] };
  }
  for (const key of ['dora', 'ura', 'rinshan']) {
    if (!Array.isArray(state.deadWall[key])) state.deadWall[key] = [];
  }
  if (!Array.isArray(state.deadWall.pad)) state.deadWall.pad = [];
  state.doraRevealed = Math.max(1, Math.min(riichiCore.RIICHI_DORA_SLOTS, Number(state.doraRevealed) || 1));
  state.riichiSticks = Math.max(0, Number(state.riichiSticks) || 0);
  if (!Array.isArray(state.riichiDeposits) || state.riichiDeposits.length !== 4) {
    state.riichiDeposits = [0, 0, 0, 0];
  }
  if (!state.redFives || typeof state.redFives !== 'object') {
    state.redFives = riichiCore.createRedFives(state.presetOptions.redFives !== false);
  } else {
    state.redFives.enabled = state.presetOptions.redFives !== false;
  }
  if (state.pendingRiichi === undefined) state.pendingRiichi = null;
}

function ensureSichuanState(state) {
  if (!appliesSichuanFields(state)) return;
  state.presetOptions = normalizePresetOptions('sichuan', state.presetOptions);
  if (!Array.isArray(state.dingqueSuits) || state.dingqueSuits.length !== 4) {
    state.dingqueSuits = [null, null, null, null];
  }
  if (!Array.isArray(state.wonSeats) || state.wonSeats.length !== 4) {
    state.wonSeats = [false, false, false, false];
  }
  if (!Array.isArray(state.sichuanArchivedTiles)) state.sichuanArchivedTiles = [];
  if (!Array.isArray(state.sichuanWindRainLogs)) state.sichuanWindRainLogs = [];
  if (!Array.isArray(state.sichuanWinRecords)) state.sichuanWinRecords = [];
  if (!Array.isArray(state.sichuanAuditLogs)) state.sichuanAuditLogs = [];
  if (!Array.isArray(state.sichuanRoundStartScores) || state.sichuanRoundStartScores.length !== 4) {
    state.sichuanRoundStartScores = state.scores.slice();
  }
}

function presetSupports(preset, type) {
  return !Array.isArray(preset.actions) || preset.actions.some((a) => a.type === type);
}

/**
 * Claim-level capability gate (F4). Presets may declare
 * `claimActions: { chi, pong, ming_gang, rob_gang }`; omitted flags and legacy
 * presets without the object keep the historical all-claims behavior. This is
 * what lets Batch 3 四川 disable chi/rob-gang without changing hometown/guobiao.
 */
function presetAllowsClaim(preset, action) {
  const table = preset?.claimActions || preset?.claims;
  if (!table || typeof table !== 'object') return true;
  const camel = { ming_gang: 'mingGang', rob_gang: 'robGang' }[action];
  if (table[action] === false) return false;
  if (camel && table[camel] === false) return false;
  return true;
}

function emptyFlowers() {
  return [[], [], [], []];
}

function normalizeFlowerState(state) {
  if (!Array.isArray(state.flowers) || state.flowers.length !== 4) {
    state.flowers = emptyFlowers();
  }
  for (let s = 0; s < 4; s += 1) {
    if (!Array.isArray(state.flowers[s])) state.flowers[s] = [];
    state.flowers[s] = sortTiles(state.flowers[s].filter(isFlowerTile));
  }
}

/**
 * Public visible tiles: discards + exposed melds. Concealed kongs are excluded.
 * `excludeLastDiscard` removes the just-discarded winning tile for 和绝张.
 */
function buildVisibleCounts(state, { excludeLastDiscard = false } = {}) {
  const visible = countsFromTiles(state.discards.map((d) => d.tile));
  for (let s = 0; s < 4; s += 1) {
    for (const m of state.melds[s] || []) {
      if (m.type === 'an_gang') continue;
      for (const t of m.tiles) visible[t] += 1;
    }
  }
  if (excludeLastDiscard && state.discards.length > 0) {
    const last = state.discards[state.discards.length - 1];
    if (visible[last.tile] > 0) visible[last.tile] -= 1;
  }
  return visible;
}

function scoringContextFor(state, seat, {
  isSelfDraw = false,
  isGangFlower = false,
  isRobGang = false,
  winTile = undefined,
  excludeLastDiscard = false,
} = {}) {
  const preset = resolvePreset(state);
  const afterFlower = Boolean(state.turnFlags?.afterFlower);
  const afterGang = Boolean(state.turnFlags?.afterGang);
  const lastDrawWasWallEmpty = Boolean(state.turnFlags?.lastDrawWasWallEmpty);
  const isLastDraw = lastDrawWasWallEmpty && !afterGang && !afterFlower && !isRobGang;
  return {
    handTiles: state.hands[seat],
    melds: state.melds[seat],
    isSelfDraw,
    isGangFlower: isGangFlower && !afterFlower,
    isRobGang,
    isGangDiscard: !isSelfDraw && Boolean(state.lastDiscardWasAfterGang),
    isSeaBottom: isSelfDraw && isLastDraw,
    isLastDraw,
    isLastDiscard: !isSelfDraw && !isRobGang && state.wall.length === 0,
    isAfterFlower: afterFlower,
    winTile,
    seat,
    dealer: state.dealer,
    windRound: state.matchProgress?.windRound || 0,
    matchProgress: state.matchProgress,
    flowers: state.flowers?.[seat] || [],
    visibleCounts: buildVisibleCounts(state, { excludeLastDiscard }),
    dingqueSuit: dingqueSuitFor(state, seat),
    dingqueSuits: Array.isArray(state.dingqueSuits) ? state.dingqueSuits.slice() : null,
    presetOptions: state.presetOptions ? { ...state.presetOptions } : null,
    wonSeats: Array.isArray(state.wonSeats) ? state.wonSeats.slice() : null,
    wallRemaining: state.wall.length,
    deadWall: state.deadWall || null,
    doraRevealed: state.doraRevealed ?? 1,
    riichiSeats: Array.isArray(state.riichiSeats) ? state.riichiSeats.slice() : null,
    doubleRiichiSeats: Array.isArray(state.doubleRiichiSeats) ? state.doubleRiichiSeats.slice() : null,
    ippatsuEligible: Array.isArray(state.ippatsuEligible) ? state.ippatsuEligible.slice() : null,
    riichi: Boolean(state.riichiSeats?.[seat]),
    doubleRiichi: Boolean(state.doubleRiichiSeats?.[seat]),
    ippatsu: Boolean(state.ippatsuEligible?.[seat]),
    riichiSticks: state.riichiSticks || 0,
    honba: state.matchProgress?.honba || 0,
    redFives: state.redFives || null,
    redFiveEnabled: state.presetOptions?.redFives !== false,
    preset,
  };
}

function dealRound({
  seed,
  roundNo,
  dealer,
  scores,
  stats,
  settings,
  presetId = DEFAULT_PRESET_ID,
  presetOptions = null,
  variant = null,
  matchFormat = DEFAULT_MATCH_FORMAT,
  matchProgress = null,
  riichiSticks = 0,
}) {
  const preset = getLoadedPreset(presetId);
  const normalizedPresetOptions = normalizePresetOptions(presetId, presetOptions ?? variant);
  const roundSeed = ((Number(seed) >>> 0) + Math.imul(roundNo, 2654435761)) >>> 0;
  const isRiichiPreset = preset.id === 'riichi';
  const redEnabled = normalizedPresetOptions?.redFives !== false;
  const physicalDeck = isRiichiPreset && typeof preset.deck.shuffleWithRed === 'function'
    ? preset.deck.shuffleWithRed(roundSeed, redEnabled)
    : null;
  const wall = physicalDeck ? physicalDeck.map((c) => c.tile) : preset.deck.shuffle(roundSeed);
  const redWallFlags = physicalDeck ? physicalDeck.map((c) => Boolean(c.red)) : null;
  const hands = [[], [], [], []];
  const flowers = emptyFlowers();
  let redFives = null;
  let deadWall = null;
  let liveWallStart = null;
  let dealerDrawn = null;
  let dealerDrawnIsRed = false;

  if (isRiichiPreset) {
    redFives = riichiCore.createRedFives(redEnabled);
    for (let r = 0; r < 13; r += 1) {
      for (let s = 0; s < 4; s += 1) {
        const tile = wall.pop();
        const isRed = redWallFlags ? Boolean(redWallFlags.pop()) : false;
        hands[s].push(tile);
        if (redWallFlags) {
          if (isRed) riichiCore.moveRed(redFives.wall, redFives.hands[s], tile);
        } else {
          riichiCore.moveRed(redFives.wall, redFives.hands[s], tile);
        }
      }
    }
    const dealerTile = wall.pop();
    const dealerIsRed = redWallFlags ? Boolean(redWallFlags.pop()) : Boolean(redFives?.wall?.[dealerTile]);
    // Red token in the wall belongs to this exact physical tile (one red per id).
    dealerDrawn = dealerTile;
    dealerDrawnIsRed = dealerIsRed;
    hands[dealer].push(dealerTile);
    if (dealerIsRed) riichiCore.moveRed(redFives.wall, redFives.hands[dealer], dealerTile);
    // The 14-tile dead wall lives at the far end of the shuffled wall: five
    // dora indicators, five ura indicators, four rinshan replacement tiles.
    const deadTiles = [];
    const deadRedFlags = [];
    for (let i = 0; i < riichiCore.RIICHI_DEAD_WALL_SIZE; i += 1) {
      const deadTile = wall.pop();
      const deadRed = redWallFlags ? Boolean(redWallFlags.pop()) : Boolean(redFives?.wall?.[deadTile]);
      deadTiles.push(deadTile);
      deadRedFlags.push(deadRed);
      if (deadRed) riichiCore.moveRed(redFives.wall, redFives.deadWall, deadTile);
    }
    deadWall = {
      dora: deadTiles.slice(0, riichiCore.RIICHI_DORA_SLOTS),
      ura: deadTiles.slice(riichiCore.RIICHI_DORA_SLOTS, riichiCore.RIICHI_DORA_SLOTS + riichiCore.RIICHI_URA_SLOTS),
      rinshan: deadTiles.slice(riichiCore.RIICHI_DORA_SLOTS + riichiCore.RIICHI_URA_SLOTS),
      pad: [],
    };
    if (redWallFlags) {
      redFives.wallFlags = redWallFlags;
      redFives.rinshanFlags = deadRedFlags.slice(riichiCore.RIICHI_DORA_SLOTS + riichiCore.RIICHI_URA_SLOTS);
    }
    // The dealer's opening 14th tile is part of the 70-tile live-wall reserve.
    liveWallStart = wall.length + 1;
  } else {
    // Deal 13 tiles to each seat, then the dealer's 14th starting tile.
    for (let r = 0; r < 13; r += 1) {
      for (let s = 0; s < 4; s += 1) {
        hands[s].push(wall.pop());
      }
    }
    const openingTile = wall.pop();
    hands[dealer].push(openingTile);
    dealerDrawn = openingTile;
  }

  // Opening flower replacement, counter-clockwise from the dealer. Every hand
  // flower is exposed and replaced one-for-one until no hand holds a flower.
  let openingFlowShortage = false;
  if (preset.deck?.withFlowers || preset.deck?.hasFlowers) {
    let changed = true;
    let guard = 0;
    while (changed && wall.length > 0 && guard < 400) {
      guard += 1;
      changed = false;
      for (let k = 0; k < 4; k += 1) {
        const seat = (dealer + k) % 4;
        let idx = hands[seat].findIndex(isFlowerTile);
        while (idx >= 0) {
          changed = true;
          const flower = hands[seat].splice(idx, 1)[0];
          flowers[seat].push(flower);
          if (wall.length === 0) {
            openingFlowShortage = true;
            break;
          }
          const replacement = wall.pop();
          hands[seat].push(replacement);
          if (seat === dealer) dealerDrawn = replacement;
          idx = hands[seat].findIndex(isFlowerTile);
        }
        if (openingFlowShortage) break;
      }
      if (openingFlowShortage) break;
    }
    for (let s = 0; s < 4; s += 1) flowers[s] = sortTiles(flowers[s]);
  }
  for (let s = 0; s < 4; s += 1) hands[s] = sortTiles(hands[s]);

  const state = {
    v: MAHJONG_STATE_VERSION,
    presetId,
    ...(normalizedPresetOptions ? { presetOptions: normalizedPresetOptions } : {}),
    matchFormat,
    matchProgress: match.normalizeMatchProgress(
      matchProgress && match.isValidMatchProgress(matchProgress, { matchFormat })
        ? matchProgress
        : null,
      { matchFormat, dealer },
    ),
    seed: Number(seed) >>> 0,
    roundNo,
    dealer,
    scores: scores.slice(),
    stats: {
      ...stats,
      playerSelfDraws: Number.isInteger(stats.playerSelfDraws) ? stats.playerSelfDraws : 0,
    },
    settings: { ...settings },
    phase: preset.id === 'sichuan' ? 'awaiting_dingque' : 'playing', // playing | awaiting_reaction | awaiting_dingque | round_over
    wall,
    hands,
    flowers,
    melds: [[], [], [], []],
    discards: [],
    discardSeq: 0,
    currentTurn: dealer,
    drawnTile: dealerDrawn,
    drawnTileIsRed: Boolean(dealerDrawnIsRed),
    turnFlags: {
      afterGang: false,
      afterFlower: false,
      lastDrawWasWallEmpty: wall.length === 0,
      openingFlowShortage,
    },
    pendingReaction: null,
    lastSettlement: null,
    roundStartSnapshot: {
      scores: scores.slice(),
      stats: {
        ...stats,
        playerSelfDraws: Number.isInteger(stats.playerSelfDraws) ? stats.playerSelfDraws : 0,
      },
      riichiSticks: isRiichiPreset ? Math.max(0, Number(riichiSticks) || 0) : 0,
    },
    ...(isRiichiPreset ? {
      deadWall,
      doraRevealed: 1,
      liveWallStart,
      riichiSticks: Math.max(0, Number(riichiSticks) || 0),
      riichiDeposits: [0, 0, 0, 0],
      riichiSeats: [false, false, false, false],
      doubleRiichiSeats: [false, false, false, false],
      ippatsuEligible: [false, false, false, false],
      furitenPermanent: [false, false, false, false],
      tempFuriten: [false, false, false, false],
      discardHistoryBySeat: [[], [], [], []],
      redFives,
      pendingRiichi: null,
    } : {}),
  };
  if (preset.id === 'sichuan') {
    state.dingqueSuits = [null, null, null, null];
    state.wonSeats = [false, false, false, false];
    state.sichuanArchivedTiles = [];
    state.sichuanWindRainLogs = [];
    state.sichuanWinRecords = [];
    state.sichuanAuditLogs = [];
    state.sichuanRoundStartScores = state.scores.slice();
  }
  if (openingFlowShortage) {
    // Extremely defensive: the final wall tile was itself a flower during the
    // opening replacement. Treat it as an exhaustive draw instead of crashing.
    settleDrawRound(state, []);
  }
  return state;
}

export function createInitialMahjongState({
  seed = Date.now() & 0x7fffffff,
  dealer = 0,
  scores = null,
  roundNo = 1,
  stats = { played: 0, playerWins: 0, selfDraws: 0, playerSelfDraws: 0, multiWins: 0, draws: 0 },
  settings = { aiSpeed: 'normal', showTenpaiHint: true },
  presetId = DEFAULT_PRESET_ID,
  presetOptions = null,
  variant = null,
  matchFormat = DEFAULT_MATCH_FORMAT,
  matchProgress = null,
} = {}) {
  const preset = getLoadedPreset(presetId);
  const initialScores = Array.isArray(scores) && scores.length === 4
    ? scores.slice()
    : [preset.initialScore, preset.initialScore, preset.initialScore, preset.initialScore];
  return dealRound({
    seed,
    roundNo,
    dealer,
    scores: initialScores,
    stats,
    settings,
    presetId,
    presetOptions: presetOptions ?? variant,
    matchFormat,
    matchProgress:
      matchProgress || match.createMatchProgress({ matchFormat, dealer }),
  });
}

function getRiichiTurnLegalActions(state, seat) {
  const preset = resolvePreset(state);
  const supports = (type) => presetSupports(preset, type);
  const hand = state.hands[seat];
  const melds = state.melds[seat];
  const actions = [];
  const drawn = state.drawnTile;

  if (drawn !== null) {
    const ctx = scoringContextFor(state, seat, {
      isSelfDraw: true,
      isGangFlower: Boolean(state.turnFlags?.afterGang),
      winTile: drawn,
    });
    if (supports('SELF_HU') && preset.canWin(hand, melds, ctx)) {
      actions.push({ type: 'SELF_HU', seat });
    }
  }

  if (!state.riichiSeats?.[seat]) {
    if (supports('RIICHI_DECLARE') && riichiCore.canDeclareRiichi(state, seat)) {
      actions.push({
        type: 'RIICHI_DECLARE',
        seat,
        discards: riichiCore.getRiichiDiscardCandidates(hand, melds),
      });
    }
  }

  // Concealed kan: only when the wait shape is unchanged for a riichi player,
  // and at least one rinshan replacement tile remains in the dead wall.
  const hasRinshan = (state.deadWall?.rinshan?.length || 0) > 0;
  if (drawn !== null && state.wall.length > 0 && hasRinshan && supports('AN_GANG')) {
    const seen = new Set();
    for (const tile of hand) {
      if (seen.has(tile) || countInHand(hand, tile) !== 4) continue;
      seen.add(tile);
      if (state.riichiSeats?.[seat] && !riichiCore.isRiichiAnGangAllowed(state, seat, tile)) continue;
      actions.push({ type: 'AN_GANG', seat, tile });
    }
  }

  // Add-gang is forbidden after riichi; it also cannot be done by an open hand
  // that has no pong (there is simply no action) or when all 4 rinshan tiles are gone.
  if (!state.riichiSeats?.[seat] && drawn !== null && state.wall.length > 0 && hasRinshan && supports('BU_GANG')) {
    const seen = new Set();
    for (const meld of melds) {
      if (meld.type !== 'pong') continue;
      const tile = meld.tiles[0];
      if (seen.has(tile) || countInHand(hand, tile) < 1) continue;
      seen.add(tile);
      actions.push({ type: 'BU_GANG', seat, tile });
    }
  }

  if (!supports('DISCARD')) return actions;
  if (state.riichiSeats?.[seat]) {
    // 立直后自动摸切：只允许打出刚摸入的那张牌。
    if (drawn !== null) actions.push({ type: 'DISCARD', seat, tile: drawn });
    return actions;
  }
  const seenDiscard = new Set();
  for (const tile of hand) {
    if (seenDiscard.has(tile)) continue;
    seenDiscard.add(tile);
    actions.push({ type: 'DISCARD', seat, tile });
  }
  return actions;
}

/**
 * Returns all legal actions for the active seat during phase === 'playing'.
 */
export function getTurnLegalActions(state) {
  if (state.phase !== 'playing') return [];
  const seat = state.currentTurn;
  const hand = state.hands[seat];
  const melds = state.melds[seat];
  const actions = [];

  const preset = resolvePreset(state);
  const supports = (type) => presetSupports(preset, type);
  if (isSichuan(state) && isWonSeat(state, seat) && sichuanVariant(state) === 'xuezhan') {
    return actions;
  }
  if (isRiichi(state)) return getRiichiTurnLegalActions(state, seat);
  const dingqueSuit = dingqueSuitFor(state, seat);
  const mustDiscardDingque = hasDingqueInHand(state, seat);

  // 定缺硬约束：缺门还在手里时，只能打缺门花色，且不能胡/碰/杠。
  if (mustDiscardDingque) {
    if (!supports('DISCARD')) return actions;
    const seenDingque = new Set();
    for (const tile of hand) {
      if (isNumberTile(tile) && tileSuit(tile) === dingqueSuit && !seenDingque.has(tile)) {
        seenDingque.add(tile);
        actions.push({ type: 'DISCARD', seat, tile });
      }
    }
    return actions;
  }

  // 1. Self-draw win (only possible right after a draw, i.e., drawnTile !== null).
  // The preset owns the shape + minimum-fan gate (guobiao: 8 main fan).
  if (state.drawnTile !== null) {
    const ctx = scoringContextFor(state, seat, {
      isSelfDraw: true,
      isGangFlower: Boolean(state.turnFlags?.afterGang),
      winTile: state.drawnTile,
    });
    if (supports('SELF_HU') && preset.canWin(hand, melds, ctx)) actions.push({ type: 'SELF_HU', seat });
  }

  // 2. Concealed gang (an_gang) & Add gang (bu_gang) — forbidden when wall is empty (RULES.md §2)
  if (state.drawnTile !== null && state.wall.length > 0 && (supports('AN_GANG') || supports('BU_GANG'))) {
    const seenAnGang = new Set();
    for (const tile of hand) {
      if (!seenAnGang.has(tile) && countInHand(hand, tile) === 4) {
        seenAnGang.add(tile);
        if (isSichuan(state) && dingqueSuit !== null && tileSuit(tile) === dingqueSuit) continue;
        if (supports('AN_GANG')) actions.push({ type: 'AN_GANG', seat, tile });
      }
    }
    const seenBuGang = new Set();
    for (const meld of melds) {
      if (meld.type === 'pong') {
        const t = meld.tiles[0];
        if (!seenBuGang.has(t) && countInHand(hand, t) >= 1) {
          seenBuGang.add(t);
          if (isSichuan(state) && dingqueSuit !== null && tileSuit(t) === dingqueSuit) continue;
          if (supports('BU_GANG')) actions.push({ type: 'BU_GANG', seat, tile: t });
        }
      }
    }
  }

  // 3. Discard any unique tile currently in hand
  const seenDiscard = new Set();
  if (!supports('DISCARD')) return actions;
  for (const tile of hand) {
    if (!seenDiscard.has(tile)) {
      seenDiscard.add(tile);
      actions.push({ type: 'DISCARD', seat, tile });
    }
  }

  return actions;
}

function computeDiscardReactionOptions(state, discarder, tile) {
  const optionsBySeat = {};
  const wallHasTiles = state.wall.length > 0;
  const next = nextSeat(discarder);
  const preset = resolvePreset(state);
  const allowChi = presetAllowsClaim(preset, 'chi');
  const allowPong = presetAllowsClaim(preset, 'pong');
  const allowMingGang = presetAllowsClaim(preset, 'ming_gang');

  for (let s = 0; s < 4; s += 1) {
    if (s === discarder) continue;
    if (isSichuan(state) && sichuanVariant(state) === 'xuezhan' && isWonSeat(state, s)) continue;
    if (isSichuan(state) && hasDingqueInHand(state, s)) continue;
    const dingqueSuit = dingqueSuitFor(state, s);
    if (isSichuan(state) && dingqueSuit !== null && isNumberTile(tile) && tileSuit(tile) === dingqueSuit) {
      continue;
    }
    const hand = state.hands[s];
    const melds = state.melds[s];

    const ctx = scoringContextFor(state, s, {
      isSelfDraw: false,
      winTile: tile,
      excludeLastDiscard: true,
    });
    const riichiMode = isRiichi(state);
    const riichiSeat = riichiMode && Boolean(state.riichiSeats?.[s]);
    const hasYaku = preset.canWin([...hand, tile], melds, ctx);
    const furiten = riichiMode ? riichiCore.isFuriten(state, s) : false;
    const canHu = hasYaku && !furiten;
    const sameCount = countInHand(hand, tile);
    // Wall empty forbids chi/pong/ming_gang (RULES.md §2). A riichi player may
    // never chi/pong/ming-gang.
    const hasRinshan = !riichiMode || (state.deadWall?.rinshan?.length || 0) > 0;
    const canMingGang = allowMingGang && wallHasTiles && hasRinshan && sameCount === 3 && !riichiSeat;
    const canPong = allowPong && wallHasTiles && sameCount >= 2 && !riichiSeat;
    const chiCombos = allowChi && wallHasTiles && s === next && !riichiSeat ? getChiCombos(hand, tile) : [];
    const canChi = chiCombos.length > 0;

    if (canHu || canMingGang || canPong || canChi) {
      optionsBySeat[s] = {
        canHu,
        canMingGang,
        canPong,
        canChi,
        chiCombos,
        ...(riichiMode ? { furiten, hasYaku, riichiSeat } : {}),
      };
    }
  }
  return optionsBySeat;
}

function computeRobGangReactionOptions(state, ganger, tile) {
  const optionsBySeat = {};
  const preset = resolvePreset(state);
  if (!presetAllowsClaim(preset, 'rob_gang')) return optionsBySeat;
  for (let s = 0; s < 4; s += 1) {
    if (s === ganger) continue;
    if (isSichuan(state) && sichuanVariant(state) === 'xuezhan' && isWonSeat(state, s)) continue;
    if (isSichuan(state) && hasDingqueInHand(state, s)) continue;
    const dingqueSuit = dingqueSuitFor(state, s);
    if (isSichuan(state) && dingqueSuit !== null && tileSuit(tile) === dingqueSuit) continue;
    const ctx = scoringContextFor(state, s, {
      isSelfDraw: false,
      isRobGang: true,
      winTile: tile,
    });
    const riichiMode = isRiichi(state);
    const hasYaku = preset.canWin([...state.hands[s], tile], state.melds[s], ctx);
    const furiten = riichiMode ? riichiCore.isFuriten(state, s) : false;
    if (hasYaku && !furiten) {
      optionsBySeat[s] = {
        canHu: true,
        canMingGang: false,
        canPong: false,
        canChi: false,
        chiCombos: [],
        ...(riichiMode ? { furiten, hasYaku, riichiSeat: Boolean(state.riichiSeats?.[s]) } : {}),
      };
    }
  }
  return optionsBySeat;
}

function finalizePendingRiichi(state, events) {
  if (!isRiichi(state) || !state.pendingRiichi) return false;
  const pending = state.pendingRiichi;
  const seat = pending.seat;
  state.pendingRiichi = null;
  if (state.riichiSeats[seat]) return false;
  state.scores[seat] -= riichiCore.RIICHI_STICK_VALUE;
  state.riichiSticks += 1;
  if (!Array.isArray(state.riichiDeposits) || state.riichiDeposits.length !== 4) {
    state.riichiDeposits = [0, 0, 0, 0];
  }
  state.riichiDeposits[seat] += riichiCore.RIICHI_STICK_VALUE;
  state.riichiSeats[seat] = true;
  if (pending.double) state.doubleRiichiSeats[seat] = true;
  state.ippatsuEligible[seat] = true;
  events.push({
    type: 'RIICHI_ESTABLISHED',
    seat,
    tile: pending.tile,
    double: Boolean(pending.double),
    riichiSticks: state.riichiSticks,
  });
  return true;
}

function revealRiichiDora(state, events) {
  if (!isRiichi(state)) return;
  if (state.doraRevealed >= riichiCore.RIICHI_DORA_SLOTS) return;
  state.doraRevealed += 1;
  events.push({
    type: 'DORA_REVEALED',
    count: state.doraRevealed,
    indicator: state.deadWall.dora[state.doraRevealed - 1],
  });
}

function enterRiichiDraw(state, seat, events, { afterGang = false } = {}) {
  ensureRiichiState(state);
  state.lastDiscardWasAfterGang = false;
  state.tempFuriten[seat] = false;
  state.pendingReaction = null;
  state.phase = 'playing';
  state.currentTurn = seat;

  let tile = null;
  let fromRinshan = false;
  let drawnRed = false;
  if (afterGang && state.deadWall.rinshan.length > 0) {
    tile = state.deadWall.rinshan.pop();
    fromRinshan = true;
    if (Array.isArray(state.redFives?.rinshanFlags) && state.redFives.rinshanFlags.length > state.deadWall.rinshan.length) {
      drawnRed = Boolean(state.redFives.rinshanFlags.pop()) && Boolean(state.redFives?.deadWall?.[tile]);
    } else {
      drawnRed = Boolean(state.redFives?.deadWall?.[tile]);
    }
    if (drawnRed) riichiCore.moveRed(state.redFives.deadWall, state.redFives.hands[seat], tile);
    // Keep the dead wall at 14 tiles by shifting the tail tile of the live wall into deadWall.pad.
    if (state.wall.length > 0) {
      const padTile = state.wall.shift();
      let padRed = false;
      if (Array.isArray(state.redFives?.wallFlags) && state.redFives.wallFlags.length > state.wall.length) {
        padRed = Boolean(state.redFives.wallFlags.shift()) && Boolean(state.redFives?.wall?.[padTile]);
      } else if (state.redFives?.wall?.[padTile] && !state.wall.includes(padTile)) {
        padRed = true;
      }
      if (!Array.isArray(state.deadWall.pad)) state.deadWall.pad = [];
      state.deadWall.pad.push(padTile);
      if (padRed) riichiCore.moveRed(state.redFives.wall, state.redFives.deadWall, padTile);
    }
  } else if (state.wall.length > 0) {
    tile = state.wall.pop();
    if (Array.isArray(state.redFives?.wallFlags) && state.redFives.wallFlags.length > state.wall.length) {
      drawnRed = Boolean(state.redFives.wallFlags.pop()) && Boolean(state.redFives?.wall?.[tile]);
    } else {
      drawnRed = Boolean(state.redFives?.wall?.[tile]);
    }
    if (drawnRed) riichiCore.moveRed(state.redFives.wall, state.redFives.hands[seat], tile);
  }
  if (tile === null || tile === undefined) {
    settleDrawRound(state, events);
    return;
  }
  state.hands[seat] = sortTiles([...state.hands[seat], tile]);
  state.drawnTile = tile;
  state.drawnTileIsRed = drawnRed;
  state.turnFlags = {
    afterGang: Boolean(afterGang),
    afterFlower: false,
    lastDrawWasWallEmpty: state.wall.length === 0,
    openingFlowShortage: false,
  };
  events.push({
    type: 'TILE_DRAWN',
    seat,
    tile,
    afterGang: Boolean(afterGang),
    rinshan: fromRinshan,
    wallRemaining: state.wall.length,
    deadWallRemaining: state.deadWall.rinshan.length,
  });
}

function enterDraw(state, seat, events, { afterGang = false } = {}) {
  if (isRiichi(state)) {
    enterRiichiDraw(state, seat, events, { afterGang });
    return;
  }
  normalizeFlowerState(state);
  const preset = resolvePreset(state);
  if (isSichuan(state) && sichuanVariant(state) === 'xuezhan') {
    let guard = 0;
    while (isWonSeat(state, seat) && guard < 4) {
      seat = nextSeat(seat);
      guard += 1;
    }
    if (guard >= 4) {
      settleDrawRound(state, events);
      return;
    }
  }
  state.lastDiscardWasAfterGang = false;
  const flowersEnabled = Boolean(preset.deck?.withFlowers || preset.deck?.hasFlowers);
  let afterFlower = false;

  while (state.wall.length > 0) {
    const tile = state.wall.pop();
    if (flowersEnabled && isFlowerTile(tile)) {
      state.flowers[seat].push(tile);
      state.flowers[seat] = sortTiles(state.flowers[seat]);
      afterFlower = true;
      events.push({
        type: 'FLOWER_DRAWN',
        seat,
        tile,
        afterGang,
        wallRemaining: state.wall.length,
      });
      continue;
    }
    state.hands[seat] = sortTiles([...state.hands[seat], tile]);
    state.currentTurn = seat;
    state.drawnTile = tile;
    state.phase = 'playing';
    state.pendingReaction = null;
    state.turnFlags = {
      afterGang: Boolean(afterGang) && !afterFlower,
      afterFlower,
      lastDrawWasWallEmpty: state.wall.length === 0,
      openingFlowShortage: false,
    };
    events.push({
      type: 'TILE_DRAWN',
      seat,
      tile,
      afterGang: state.turnFlags.afterGang,
      afterFlower,
      wallRemaining: state.wall.length,
    });
    return;
  }

  settleDrawRound(state, events);
}

function recordMatchProgress(state, dealerStays, { drawHonba = false } = {}) {
  const matchFormat = match.isValidMatchFormat(state.matchFormat)
    ? state.matchFormat
    : DEFAULT_MATCH_FORMAT;
  const prev =
    state.matchProgress || match.createMatchProgress({ matchFormat, dealer: state.dealer });
  state.presetId = state.presetId || DEFAULT_PRESET_ID;
  state.matchFormat = matchFormat;
  state.matchProgress = match.advanceMatchProgress(prev, {
    matchFormat,
    dealerStays,
    scores: state.scores,
    drawHonba,
  });
}

function cloneRecords(records) {
  return JSON.parse(JSON.stringify(records || []));
}

function buildFinalHandsSnapshot(state) {
  return [0, 1, 2, 3].map((seat) => ({
    seat,
    hand: sortTiles(state.hands?.[seat] || []),
    melds: JSON.parse(JSON.stringify(state.melds?.[seat] || [])),
  }));
}

function computePlayerWaits(state, winnerSeats = []) {
  if (Array.isArray(winnerSeats) && winnerSeats.includes(0)) return [];
  if (isSichuan(state) && isWonSeat(state, 0)) return [];
  const hand = state.hands?.[0] || [];
  const melds = state.melds?.[0] || [];
  if (hand.length + melds.length * 3 !== 13) return [];
  const preset = resolvePreset(state);
  let waits = [];
  if (typeof preset?.scoring?.getTenpaiWaits === 'function') {
    const ctx = scoringContextFor(state, 0, { isSelfDraw: false });
    waits = preset.scoring.getTenpaiWaits(hand, melds, {
      ...ctx,
      isLastDiscard: false,
      isLastDraw: false,
      isSeaBottom: false,
      isGangFlower: false,
      isRobGang: false,
    });
  } else {
    waits = getHometownTenpaiWaits(hand, melds);
  }
  return Array.from(new Set(Array.isArray(waits) ? waits : [])).sort((a, b) => a - b);
}

/**
 * 流局查花猪 + 查叫 for 四川. Only non-winners are audited; 血流 winners still
 * fund 花猪 compensation because they remain in the game.
 */
function settleSichuanAudit(state) {
  const preset = resolvePreset(state);
  const variant = sichuanVariant(state);
  const nonWinners = [0, 1, 2, 3].filter((s) => !isWonSeat(state, s));
  const flowerPigs = nonWinners.filter((s) => hasDingqueInHand(state, s));
  const pigSet = new Set(flowerPigs);
  const transfers = [];
  const logs = [];
  const scoreDeltas = [0, 0, 0, 0];

  const payees = (variant === 'xuezhan' ? nonWinners : [0, 1, 2, 3])
    .filter((s) => !pigSet.has(s));
  for (const pig of flowerPigs) {
    for (const to of payees) {
      if (to === pig) continue;
      transfers.push({ from: pig, to, amount: 16, kind: 'huazhu' });
      scoreDeltas[pig] -= 16;
      scoreDeltas[to] += 16;
    }
  }
  if (flowerPigs.length > 0) {
    const log = {
      type: 'huazhu',
      roundNo: state.roundNo,
      variant,
      flowerPigs: flowerPigs.slice(),
      payees: payees.slice(),
      amount: 16,
      transfers: transfers.map((t) => ({ ...t })),
    };
    logs.push(log);
    state.sichuanAuditLogs.push(log);
  }

  const ready = [];
  for (const s of nonWinners) {
    if (pigSet.has(s)) continue;
    const ctx = scoringContextFor(state, s, { isSelfDraw: false });
    const waits = preset.scoring.getTenpaiWaits(state.hands[s], state.melds[s], ctx);
    let maxPayment = 0;
    let maxFan = 0;
    for (const tile of waits) {
      const fullHand = sortTiles([...state.hands[s], tile]);
      const bd = preset.scoring.scoreWin({
        ...ctx,
        handTiles: fullHand,
        melds: state.melds[s],
        winTile: tile,
        isSelfDraw: false,
        isSeaBottom: false,
        isLastDraw: false,
        isLastDiscard: false,
        isGangFlower: false,
        isRobGang: false,
        isGangDiscard: false,
        dingqueSuit: ctx.dingqueSuit,
      });
      if (bd && bd.singlePayment > maxPayment) {
        maxPayment = bd.singlePayment;
        maxFan = bd.fan;
      }
    }
    ready.push({ seat: s, waits, maxPayment, maxFan, isTenpai: waits.length > 0 && maxPayment > 0 });
  }

  const tenpai = ready.filter((r) => r.isTenpai);
  const notTenpai = ready.filter((r) => !r.isTenpai);
  for (const payer of notTenpai) {
    for (const winner of tenpai) {
      const amount = winner.maxPayment;
      if (amount <= 0) continue;
      transfers.push({ from: payer.seat, to: winner.seat, amount, kind: 'chajiao' });
      scoreDeltas[payer.seat] -= amount;
      scoreDeltas[winner.seat] += amount;
    }
  }
  if (tenpai.length > 0 || notTenpai.length > 0) {
    const log = {
      type: 'chajiao',
      roundNo: state.roundNo,
      variant,
      tenpai: tenpai.map((r) => ({ seat: r.seat, maxFan: r.maxFan, maxPayment: r.maxPayment, waits: r.waits.slice() })),
      notTenpai: notTenpai.map((r) => r.seat),
      transfers: transfers.filter((t) => t.kind === 'chajiao').map((t) => ({ ...t })),
    };
    logs.push(log);
    state.sichuanAuditLogs.push(log);
  }

  for (let s = 0; s < 4; s += 1) state.scores[s] += scoreDeltas[s];
  return {
    nonWinners,
    flowerPigs,
    payees,
    tenpai: tenpai.map((r) => ({ seat: r.seat, maxFan: r.maxFan, maxPayment: r.maxPayment, waits: r.waits.slice() })),
    notTenpai: notTenpai.map((r) => r.seat),
    transfers,
    scoreDeltas,
    logs,
  };
}

function finishSichuanRound(state, events, reason = 'wall_exhausted') {
  ensureSichuanState(state);
  const preset = resolvePreset(state);
  const audit = state.wall.length === 0 ? settleSichuanAudit(state) : {
    nonWinners: [0, 1, 2, 3].filter((s) => !isWonSeat(state, s)),
    flowerPigs: [],
    payees: [],
    tenpai: [],
    notTenpai: [],
    transfers: [],
    scoreDeltas: [0, 0, 0, 0],
    logs: [],
  };
  const wins = cloneRecords(state.sichuanWinRecords);
  const windRain = cloneRecords(state.sichuanWindRainLogs);
  const transfers = [];
  for (const r of wins) for (const tr of r.transfers || []) transfers.push({ ...tr });
  for (const r of windRain) for (const tr of r.transfers || []) transfers.push({ ...tr });
  for (const tr of audit.transfers || []) transfers.push({ ...tr });

  const firstWin = wins[0] || null;
  const nextDealer = firstWin ? firstWin.winnerSeat : state.dealer;
  const scoreDeltas = state.scores.map((score, s) => score - (state.sichuanRoundStartScores?.[s] ?? score));

  state.phase = 'round_over';
  clearDrawnTile(state);
  state.pendingReaction = null;
  state.lastDiscardWasAfterGang = false;
  state.turnFlags = {
    afterGang: false,
    afterFlower: false,
    lastDrawWasWallEmpty: false,
    openingFlowShortage: Boolean(state.turnFlags?.openingFlowShortage),
  };
  state.stats.played += 1;
  if (wins.some((r) => (r.winnerSeat ?? r.seat) === 0)) state.stats.playerWins += 1;
  if (wins.length === 0) state.stats.draws += 1;

  const lastWin = wins[wins.length - 1] || null;
  const sichuanWinnerSeats = wins.map((r) => r.winnerSeat ?? r.seat);
  state.lastSettlement = {
    kind: wins.length > 0 ? 'sichuan_win' : 'sichuan_draw',
    reason,
    roundNo: state.roundNo,
    roundWind: state.matchProgress?.windRound || 0,
    dealer: state.dealer,
    nextDealer,
    winTile: lastWin?.winTile ?? null,
    robbedTile: null,
    loserSeat: lastWin?.loserSeat ?? null,
    winners: cloneRecords(wins),
    transfers,
    scoreDeltas,
    scoresAfter: state.scores.slice(),
    wins,
    windRainLogs: windRain,
    audit,
    auditLogs: cloneRecords(state.sichuanAuditLogs),
    variant: sichuanVariant(state),
    archivedTiles: state.sichuanArchivedTiles.slice(),
    firstWinner: firstWin ? firstWin.winnerSeat : null,
    finalHands: buildFinalHandsSnapshot(state),
    playerWaits: computePlayerWaits(state, sichuanWinnerSeats),
  };
  recordMatchProgress(state, nextDealer === state.dealer);
  events.push({
    type: reason === 'wall_exhausted' ? 'SICHUAN_DRAW' : 'SICHUAN_ROUND_OVER',
    roundNo: state.roundNo,
    nextDealer,
    variant: sichuanVariant(state),
    winners: wins.map((r) => r.winnerSeat),
  });
}

function settleDrawRound(state, events) {
  if (isRiichi(state)) {
    settleRiichiDraw(state, events);
    return;
  }
  if (isSichuan(state)) {
    ensureSichuanState(state);
    finishSichuanRound(state, events, 'wall_exhausted');
    return;
  }
  state.phase = 'round_over';
  clearDrawnTile(state);
  state.pendingReaction = null;
  state.turnFlags = {
    afterGang: false,
    afterFlower: false,
    lastDrawWasWallEmpty: false,
    openingFlowShortage: Boolean(state.turnFlags?.openingFlowShortage),
  };
  state.stats.played += 1;
  state.stats.draws += 1;
  state.lastSettlement = {
    kind: 'draw',
    roundNo: state.roundNo,
    dealer: state.dealer,
    nextDealer: state.dealer, // Dealer stays on draw (RULES.md §4.4)
    winTile: null,
    robbedTile: null,
    loserSeat: null,
    winners: [],
    transfers: [],
    scoreDeltas: [0, 0, 0, 0],
    scoresAfter: state.scores.slice(),
    finalHands: buildFinalHandsSnapshot(state),
    playerWaits: computePlayerWaits(state, []),
  };
  recordMatchProgress(state, true); // draw repeats the original dealer (RULES.md §4.4)
  events.push({ type: 'ROUND_DRAW', roundNo: state.roundNo });
}

function continueSichuanAfterWin(state, events, sourceSeat) {
  const variant = sichuanVariant(state);
  const nonWinners = [0, 1, 2, 3].filter((s) => !isWonSeat(state, s));
  if (state.wall.length === 0) {
    finishSichuanRound(state, events, 'wall_exhausted');
    return;
  }
  if (variant === 'xuezhan' && nonWinners.length <= 1) {
    finishSichuanRound(state, events, 'last_survivor');
    return;
  }
  state.phase = 'playing';
  state.pendingReaction = null;
  clearDrawnTile(state);
  state.turnFlags = { afterGang: false, afterFlower: false, lastDrawWasWallEmpty: false };
  const next = nextActiveSeat(state, sourceSeat);
  enterDraw(state, next, events, { afterGang: false });
}

function settleSichuanSelfDrawWin(state, winnerSeat, events) {
  ensureSichuanState(state);
  const preset = resolvePreset(state);
  const afterFlower = Boolean(state.turnFlags.afterFlower);
  const isGangFlower = Boolean(state.turnFlags.afterGang) && !afterFlower;
  const isLastDraw = Boolean(state.turnFlags.lastDrawWasWallEmpty) && !isGangFlower && !afterFlower;
  const winTile = state.drawnTile;
  if (winTile === null || winTile === undefined) {
    throw new Error('Self-draw requires a drawn tile');
  }
  const fullHand = state.hands[winnerSeat].slice();
  const ctx = scoringContextFor(state, winnerSeat, {
    isSelfDraw: true,
    isGangFlower,
    winTile,
  });
  const breakdown = preset.scoring.scoreWin({
    ...ctx,
    handTiles: fullHand,
    melds: state.melds[winnerSeat],
    isSelfDraw: true,
    isGangFlower,
    isRobGang: false,
    isSeaBottom: isLastDraw,
    isLastDraw,
    isAfterFlower: afterFlower,
    winTile,
    seat: winnerSeat,
    dealer: state.dealer,
    windRound: state.matchProgress?.windRound || 0,
    matchProgress: state.matchProgress,
    flowers: state.flowers?.[winnerSeat] || [],
    visibleCounts: buildVisibleCounts(state),
    dingqueSuit: dingqueSuitFor(state, winnerSeat),
  });
  if (!breakdown) throw new Error(`Invalid self-draw win for seat ${winnerSeat}`);

  const payers = moneyOpponents(state, winnerSeat);
  const payout = preset.settlement.selfDraw({
    winnerSeat,
    dealer: state.dealer,
    breakdown,
    state,
    payers,
  });
  const deltas = payout.scoreDeltas.slice();
  for (let s = 0; s < 4; s += 1) state.scores[s] += deltas[s];
  const totalWon = payout.transfers
    .filter((t) => t.to === winnerSeat)
    .reduce((sum, t) => sum + t.amount, 0);

  // Hand conservation: archive the freshly drawn winning tile, return to 13.
  state.hands[winnerSeat] = removeTilesOnce(state.hands[winnerSeat], [winTile]);
  state.sichuanArchivedTiles.push(winTile);
  clearDrawnTile(state);
  state.wonSeats[winnerSeat] = true;
  state.stats.selfDraws += 1;
  if (winnerSeat === 0) state.stats.playerSelfDraws = (state.stats.playerSelfDraws || 0) + 1;

  const record = {
    type: 'self_draw',
    kind: 'self_draw',
    roundNo: state.roundNo,
    variant: sichuanVariant(state),
    winnerSeat,
    seat: winnerSeat,
    dealer: state.dealer,
    winTile,
    loserSeat: null,
    isSelfDraw: true,
    isGangFlower: Boolean(isGangFlower),
    isGangDiscard: false,
    isRobGang: false,
    isSeaBottom: Boolean(isLastDraw),
    hand: fullHand.slice(),
    melds: JSON.parse(JSON.stringify(state.melds[winnerSeat])),
    breakdown,
    totalWon,
    transfers: payout.transfers.map((t) => ({ ...t })),
    scoreDeltas: deltas,
  };
  state.sichuanWinRecords.push(record);
  events.push({
    type: 'SICHUAN_WIN',
    kind: 'self_draw',
    winnerSeat,
    winners: [winnerSeat],
    winTile,
    continued: true,
    deltas,
  });
  continueSichuanAfterWin(state, events, winnerSeat);
}

function settleSichuanDiscardOrRobWin(state, loserSeat, tile, winnerSeats, { isRobGang = false } = {}, events) {
  ensureSichuanState(state);
  const preset = resolvePreset(state);
  const orderedWinners = [...winnerSeats].sort(
    (a, b) => ((a - loserSeat + 4) % 4) - ((b - loserSeat + 4) % 4),
  );
  const visibleCounts = buildVisibleCounts(state, { excludeLastDiscard: !isRobGang });
  const winnersReport = [];

  for (const wSeat of orderedWinners) {
    if (isSichuan(state) && sichuanVariant(state) === 'xuezhan' && isWonSeat(state, wSeat)) {
      throw new Error(`Seat ${wSeat} already won and cannot win again in 血战到底`);
    }
    const fullHand = sortTiles([...state.hands[wSeat], tile]);
    const ctx = scoringContextFor(state, wSeat, {
      isSelfDraw: false,
      isRobGang,
      winTile: tile,
      excludeLastDiscard: !isRobGang,
    });
    const breakdown = preset.scoring.scoreWin({
      ...ctx,
      handTiles: fullHand,
      melds: state.melds[wSeat],
      isSelfDraw: false,
      isGangFlower: false,
      isRobGang,
      isSeaBottom: false,
      isLastDiscard: !isRobGang && state.wall.length === 0,
      winTile: tile,
      seat: wSeat,
      dealer: state.dealer,
      windRound: state.matchProgress?.windRound || 0,
      matchProgress: state.matchProgress,
      flowers: state.flowers?.[wSeat] || [],
      visibleCounts,
      dingqueSuit: dingqueSuitFor(state, wSeat),
    });
    if (!breakdown) throw new Error(`Invalid discard/rob win for seat ${wSeat}`);
    winnersReport.push({
      seat: wSeat,
      hand: fullHand,
      melds: JSON.parse(JSON.stringify(state.melds[wSeat])),
      breakdown,
      totalWon: 0,
    });
  }

  const payout = preset.settlement.discardWin({
    loserSeat,
    dealer: state.dealer,
    winners: winnersReport,
    isRobGang,
    state,
  });
  const deltas = payout.scoreDeltas.slice();
  for (let s = 0; s < 4; s += 1) state.scores[s] += deltas[s];
  for (const report of winnersReport) {
    report.totalWon = payout.transfers
      .filter((t) => t.to === report.seat)
      .reduce((sum, t) => sum + t.amount, 0);
  }

  if (isRobGang) {
    // The 4th tile left the ganger's hand when BU_GANG opened the window; it is
    // now archived so the 108-tile count remains exact.
    state.sichuanArchivedTiles.push(tile);
  }
  for (const report of winnersReport) {
    const record = {
      type: isRobGang ? 'rob_gang' : 'discard_win',
      kind: isRobGang ? 'rob_gang' : (orderedWinners.length > 1 ? 'multi_win' : 'discard_win'),
      roundNo: state.roundNo,
      variant: sichuanVariant(state),
      winnerSeat: report.seat,
      seat: report.seat,
      dealer: state.dealer,
      winTile: tile,
      loserSeat,
      isSelfDraw: false,
      isGangFlower: false,
      isGangDiscard: Boolean(state.lastDiscardWasAfterGang) && !isRobGang,
      isRobGang: Boolean(isRobGang),
      hand: report.hand.slice(),
      melds: JSON.parse(JSON.stringify(report.melds)),
      breakdown: report.breakdown,
      totalWon: report.totalWon,
      transfers: payout.transfers
        .filter((t) => t.to === report.seat || t.from === report.seat)
        .map((t) => ({ ...t })),
      scoreDeltas: deltas.slice(),
    };
    state.sichuanWinRecords.push(record);
    state.wonSeats[report.seat] = true;
  }
  if (orderedWinners.length > 1) state.stats.multiWins += 1;

  state.pendingReaction = null;
  clearDrawnTile(state);
  events.push({
    type: 'SICHUAN_WIN',
    kind: isRobGang ? 'rob_gang' : (orderedWinners.length > 1 ? 'multi_win' : 'discard_win'),
    winnerSeat: orderedWinners[0],
    winners: orderedWinners.slice(),
    loserSeat,
    winTile: tile,
    continued: true,
    deltas,
  });
  continueSichuanAfterWin(state, events, loserSeat);
}

function settleRiichiSelfDrawWin(state, winnerSeat, events) {
  ensureRiichiState(state);
  const preset = resolvePreset(state);
  const isGangFlower = Boolean(state.turnFlags.afterGang);
  const isLastDraw = Boolean(state.turnFlags.lastDrawWasWallEmpty) && !isGangFlower;
  const winTile = state.drawnTile;
  if (winTile === null || winTile === undefined) throw new Error('Self-draw requires a drawn tile');
  const ctx = scoringContextFor(state, winnerSeat, {
    isSelfDraw: true,
    isGangFlower,
    winTile,
  });
  const breakdown = preset.scoring.scoreWin({
    ...ctx,
    handTiles: state.hands[winnerSeat],
    melds: state.melds[winnerSeat],
    isSelfDraw: true,
    isGangFlower,
    isRobGang: false,
    isSeaBottom: isLastDraw,
    isLastDiscard: false,
    winTile,
    seat: winnerSeat,
    dealer: state.dealer,
    isWinnerDealer: winnerSeat === state.dealer,
    redCount: riichiRedCountForWin(state, winnerSeat, { isSelfDraw: true, tile: winTile }),
  });
  if (!breakdown) throw new Error(`Invalid riichi self-draw win for seat ${winnerSeat}`);
  if (breakdown.meetsMinFan === false) throw new Error('无役不能自摸胡');

  const scoresBeforeSettlement = state.scores.slice();
  const deposits = Array.isArray(state.riichiDeposits) && state.riichiDeposits.length === 4
    ? state.riichiDeposits.slice()
    : [0, 0, 0, 0];
  const scoresBefore = scoresBeforeSettlement.map((v, s) => v + (deposits[s] || 0));
  const payout = preset.settlement.selfDraw({
    winnerSeat,
    dealer: state.dealer,
    breakdown,
    state,
  });
  const deltas = payout.scoreDeltas.slice();
  for (let s = 0; s < 4; s += 1) state.scores[s] += deltas[s];
  const sticksBefore = state.riichiSticks;
  const pot = sticksBefore * riichiCore.RIICHI_STICK_VALUE;
  if (pot > 0) {
    state.scores[winnerSeat] += pot;
    deltas[winnerSeat] += pot;
  }
  state.riichiSticks = 0;
  const finalDeltas = state.scores.map((v, s) => v - scoresBefore[s]);
  const winnerWon = payout.transfers
    .filter((t) => t.to === winnerSeat)
    .reduce((sum, t) => sum + t.amount, 0) + pot;

  state.phase = 'round_over';
  clearDrawnTile(state);
  state.pendingReaction = null;
  state.pendingRiichi = null;
  state.stats.played += 1;
  state.stats.selfDraws += 1;
  if (winnerSeat === 0) {
    state.stats.playerWins += 1;
    state.stats.playerSelfDraws = (state.stats.playerSelfDraws || 0) + 1;
  }
  const nextDealer = winnerSeat === state.dealer ? state.dealer : nextSeat(state.dealer);
  state.lastSettlement = {
    kind: 'self_draw',
    variant: 'riichi',
    roundNo: state.roundNo,
    roundWind: state.matchProgress?.windRound || 0,
    dealer: state.dealer,
    nextDealer,
    winTile,
    robbedTile: null,
    loserSeat: null,
    winners: [{
      seat: winnerSeat,
      hand: state.hands[winnerSeat].slice(),
      melds: JSON.parse(JSON.stringify(state.melds[winnerSeat])),
      breakdown,
      totalWon: winnerWon,
    }],
    transfers: payout.transfers.map((t) => ({ ...t })),
    scoreDeltas: finalDeltas,
    scoresBefore,
    scoresAfter: state.scores.slice(),
    potPaid: pot,
    potSeat: pot > 0 ? winnerSeat : null,
    riichiDeposits: deposits,
    riichiSticksBefore: sticksBefore,
    honba: state.matchProgress?.honba || 0,
    finalHands: buildFinalHandsSnapshot(state),
    playerWaits: computePlayerWaits(state, [winnerSeat]),
  };
  recordMatchProgress(state, winnerSeat === state.dealer);
  events.push({ type: 'ROUND_WIN', kind: 'self_draw', winners: [winnerSeat], deltas: finalDeltas, pot });
}

function settleRiichiDiscardOrRobWin(state, loserSeat, tile, winnerSeats, { isRobGang = false } = {}, events) {
  ensureRiichiState(state);
  const preset = resolvePreset(state);
  const orderedWinners = [...winnerSeats].sort(
    (a, b) => ((a - loserSeat + 4) % 4) - ((b - loserSeat + 4) % 4),
  );
  const scoresBeforeSettlement = state.scores.slice();
  const deposits = Array.isArray(state.riichiDeposits) && state.riichiDeposits.length === 4
    ? state.riichiDeposits.slice()
    : [0, 0, 0, 0];
  const scoresBefore = scoresBeforeSettlement.map((v, s) => v + (deposits[s] || 0));
  const winnersReport = [];
  for (const wSeat of orderedWinners) {
    const fullHand = sortTiles([...state.hands[wSeat], tile]);
    const ctx = scoringContextFor(state, wSeat, {
      isSelfDraw: false,
      isRobGang,
      winTile: tile,
      excludeLastDiscard: !isRobGang,
    });
    const breakdown = preset.scoring.scoreWin({
      ...ctx,
      handTiles: fullHand,
      melds: state.melds[wSeat],
      isSelfDraw: false,
      isGangFlower: false,
      isRobGang,
      isSeaBottom: false,
      isLastDiscard: !isRobGang && state.wall.length === 0,
      winTile: tile,
      seat: wSeat,
      dealer: state.dealer,
      isWinnerDealer: wSeat === state.dealer,
      isPayerDealer: loserSeat === state.dealer,
      redCount: riichiRedCountForWin(state, wSeat, {
        isSelfDraw: false,
        sourceSeat: loserSeat,
        tile,
        isRobGang,
      }),
    });
    if (!breakdown) throw new Error(`Invalid riichi discard/rob win for seat ${wSeat}`);
    if (breakdown.meetsMinFan === false) throw new Error('无役不能荣和');
    winnersReport.push({
      seat: wSeat,
      hand: fullHand,
      melds: JSON.parse(JSON.stringify(state.melds[wSeat])),
      breakdown,
      totalWon: 0,
    });
  }

  const payout = preset.settlement.discardWin({
    loserSeat,
    dealer: state.dealer,
    winners: winnersReport,
    isRobGang,
    state,
  });
  for (let s = 0; s < 4; s += 1) state.scores[s] += payout.scoreDeltas[s];
  const sticksBefore = state.riichiSticks;
  const pot = sticksBefore * riichiCore.RIICHI_STICK_VALUE;
  const potSeat = orderedWinners[0];
  if (pot > 0) state.scores[potSeat] += pot;
  state.riichiSticks = 0;
  for (const report of winnersReport) {
    report.totalWon = payout.transfers
      .filter((t) => t.to === report.seat)
      .reduce((sum, t) => sum + t.amount, 0) + (report.seat === potSeat ? pot : 0);
  }

  const dealerWon = orderedWinners.includes(state.dealer);
  const nextDealer = dealerWon ? state.dealer : nextSeat(state.dealer);
  state.phase = 'round_over';
  clearDrawnTile(state);
  state.pendingReaction = null;
  state.pendingRiichi = null;
  state.stats.played += 1;
  if (orderedWinners.length > 1) state.stats.multiWins += 1;
  if (orderedWinners.includes(0)) state.stats.playerWins += 1;
  const finalDeltas = state.scores.map((v, s) => v - scoresBefore[s]);
  state.lastSettlement = {
    kind: isRobGang ? 'rob_gang' : orderedWinners.length > 1 ? 'multi_win' : 'discard_win',
    variant: 'riichi',
    roundNo: state.roundNo,
    roundWind: state.matchProgress?.windRound || 0,
    dealer: state.dealer,
    nextDealer,
    winTile: tile,
    robbedTile: isRobGang ? tile : null,
    loserSeat,
    winners: winnersReport,
    transfers: payout.transfers.map((t) => ({ ...t })),
    scoreDeltas: finalDeltas,
    scoresBefore,
    scoresAfter: state.scores.slice(),
    potPaid: pot,
    potSeat: pot > 0 ? potSeat : null,
    riichiDeposits: deposits,
    riichiSticksBefore: sticksBefore,
    honba: state.matchProgress?.honba || 0,
    finalHands: buildFinalHandsSnapshot(state),
    playerWaits: computePlayerWaits(state, orderedWinners),
  };
  recordMatchProgress(state, dealerWon);
  events.push({
    type: 'ROUND_WIN',
    kind: state.lastSettlement.kind,
    winners: orderedWinners,
    loserSeat,
    deltas: finalDeltas,
    pot,
  });
}

function settleRiichiDraw(state, events) {
  ensureRiichiState(state);
  const preset = resolvePreset(state);
  const scoresBeforeSettlement = state.scores.slice();
  const deposits = Array.isArray(state.riichiDeposits) && state.riichiDeposits.length === 4
    ? state.riichiDeposits.slice()
    : [0, 0, 0, 0];
  const scoresBefore = scoresBeforeSettlement.map((v, s) => v + (deposits[s] || 0));
  const ready = [];
  for (let s = 0; s < 4; s += 1) {
    const waits = preset.scoring.getTenpaiWaits(state.hands[s], state.melds[s]);
    ready.push({ seat: s, isTenpai: waits.length > 0, waits });
  }
  const tenpai = ready.filter((r) => r.isTenpai);
  const noten = ready.filter((r) => !r.isTenpai);
  const transfers = [];
  const scoreDeltas = [0, 0, 0, 0];
  if (tenpai.length > 0 && tenpai.length < 4) {
    // Total 3000: each noten payer pays 3000/notenCount, split evenly across
    // the tenpai seats (750 each for 2/2, 1000 each for 1/3 and 3/1).
    const perPair = 3000 / (noten.length * tenpai.length);
    for (const payer of noten) {
      for (const winner of tenpai) {
        transfers.push({ from: payer.seat, to: winner.seat, amount: perPair, kind: 'noten' });
        scoreDeltas[payer.seat] -= perPair;
        scoreDeltas[winner.seat] += perPair;
      }
    }
  }
  for (let s = 0; s < 4; s += 1) state.scores[s] += scoreDeltas[s];
  const dealerTenpai = tenpai.some((r) => r.seat === state.dealer);
  const nextDealer = dealerTenpai ? state.dealer : nextSeat(state.dealer);
  state.phase = 'round_over';
  clearDrawnTile(state);
  state.pendingReaction = null;
  state.pendingRiichi = null;
  state.turnFlags = { afterGang: false, afterFlower: false, lastDrawWasWallEmpty: false };
  state.stats.played += 1;
  state.stats.draws += 1;
  recordMatchProgress(state, dealerTenpai, { drawHonba: true });
  let finalPotPaid = 0;
  let finalPotSeat = null;
  if (match.isMatchFinished(state.matchProgress) && state.riichiSticks > 0) {
    // Standard Japanese Mahjong rule: remaining riichi sticks at match end go to 1st place.
    const topSeat = state.matchProgress.rankings?.[0]?.seat ?? 0;
    finalPotPaid = state.riichiSticks * riichiCore.RIICHI_STICK_VALUE;
    finalPotSeat = topSeat;
    state.scores[topSeat] += finalPotPaid;
    state.riichiSticks = 0;
    state.matchProgress.rankings = match.computeRankings(state.scores);
  }
  const finalDeltas = state.scores.map((v, s) => v - scoresBefore[s]);
  state.lastSettlement = {
    kind: 'draw',
    variant: 'riichi',
    roundNo: state.roundNo,
    roundWind: state.matchProgress?.windRound || 0,
    dealer: state.dealer,
    nextDealer,
    winTile: null,
    robbedTile: null,
    loserSeat: null,
    winners: [],
    transfers,
    scoreDeltas: finalDeltas,
    scoresBefore,
    scoresAfter: state.scores.slice(),
    potPaid: finalPotPaid,
    potSeat: finalPotSeat,
    finalPotPaid,
    finalPotSeat,
    riichiDeposits: deposits,
    riichiDraw: {
      tenpai: tenpai.map((r) => ({ seat: r.seat, waits: r.waits.slice() })),
      noten: noten.map((r) => r.seat),
      penalty: 3000,
    },
    riichiSticks: state.riichiSticks,
    honba: state.matchProgress?.honba || 0,
    finalHands: buildFinalHandsSnapshot(state),
    playerWaits: computePlayerWaits(state, []),
  };
  events.push({
    type: 'ROUND_DRAW',
    roundNo: state.roundNo,
    variant: 'riichi',
    tenpai: tenpai.map((r) => r.seat),
    noten: noten.map((r) => r.seat),
  });
}

function settleSelfDrawWin(state, winnerSeat, events) {
  if (isRiichi(state)) {
    settleRiichiSelfDrawWin(state, winnerSeat, events);
    return;
  }
  if (isSichuan(state)) {
    settleSichuanSelfDrawWin(state, winnerSeat, events);
    return;
  }
  const preset = resolvePreset(state);
  normalizeFlowerState(state);
  const afterFlower = Boolean(state.turnFlags.afterFlower);
  const isGangFlower = Boolean(state.turnFlags.afterGang) && !afterFlower;
  const isLastDraw = Boolean(state.turnFlags.lastDrawWasWallEmpty) && !isGangFlower && !afterFlower;
  const isWinnerDealer = winnerSeat === state.dealer;
  const winTile = state.drawnTile;

  const baseBreakdown = preset.scoring.scoreWin({
    handTiles: state.hands[winnerSeat],
    melds: state.melds[winnerSeat],
    isSelfDraw: true,
    isGangFlower,
    isRobGang: false,
    isSeaBottom: isLastDraw,
    isLastDraw,
    isAfterFlower: afterFlower,
    winTile,
    seat: winnerSeat,
    dealer: state.dealer,
    windRound: state.matchProgress?.windRound || 0,
    matchProgress: state.matchProgress,
    flowers: state.flowers[winnerSeat],
    visibleCounts: buildVisibleCounts(state),
    isWinnerDealer,
    isPayerDealer: false,
  });
  if (!baseBreakdown) {
    throw new Error(`Invalid self-draw win for seat ${winnerSeat}`);
  }
  if (baseBreakdown.meetsMinFan === false) {
    throw new Error(`Self-draw does not meet the preset minimum fan`);
  }

  const payout = preset.settlement.selfDraw({
    winnerSeat,
    dealer: state.dealer,
    breakdown: baseBreakdown,
    state,
  });
  const deltas = payout.scoreDeltas.slice();
  const transfers = payout.transfers;
  const winnerWon = transfers
    .filter((t) => t.to === winnerSeat)
    .reduce((sum, t) => sum + t.amount, 0);

  for (let s = 0; s < 4; s += 1) {
    state.scores[s] += deltas[s];
  }

  const nextDealer = isWinnerDealer ? state.dealer : nextSeat(state.dealer);
  state.phase = 'round_over';
  clearDrawnTile(state);
  state.pendingReaction = null;
  state.stats.played += 1;
  state.stats.selfDraws += 1;
  if (winnerSeat === 0) {
    state.stats.playerWins += 1;
    state.stats.playerSelfDraws = (state.stats.playerSelfDraws || 0) + 1;
  }

  state.lastSettlement = {
    kind: 'self_draw',
    roundNo: state.roundNo,
    roundWind: state.matchProgress?.windRound || 0,
    dealer: state.dealer,
    nextDealer,
    winTile,
    robbedTile: null,
    loserSeat: null,
    winners: [
      {
        seat: winnerSeat,
        hand: state.hands[winnerSeat].slice(),
        flowers: (state.flowers?.[winnerSeat] || []).slice(),
        melds: JSON.parse(JSON.stringify(state.melds[winnerSeat])),
        breakdown: baseBreakdown,
        totalWon: winnerWon,
      },
    ],
    transfers,
    scoreDeltas: deltas,
    scoresAfter: state.scores.slice(),
    finalHands: buildFinalHandsSnapshot(state),
    playerWaits: computePlayerWaits(state, [winnerSeat]),
  };
  recordMatchProgress(state, isWinnerDealer);

  events.push({ type: 'ROUND_WIN', kind: 'self_draw', winners: [winnerSeat], deltas });
}

function settleDiscardOrRobWin(state, loserSeat, tile, winnerSeats, { isRobGang = false } = {}, events) {
  if (isRiichi(state)) {
    settleRiichiDiscardOrRobWin(state, loserSeat, tile, winnerSeats, { isRobGang }, events);
    return;
  }
  if (isSichuan(state)) {
    settleSichuanDiscardOrRobWin(state, loserSeat, tile, winnerSeats, { isRobGang }, events);
    return;
  }
  const preset = resolvePreset(state);
  normalizeFlowerState(state);

  // Deterministic order: counter-clockwise starting from loser's next seat.
  const orderedWinners = [...winnerSeats].sort(
    (a, b) => ((a - loserSeat + 4) % 4) - ((b - loserSeat + 4) % 4),
  );
  const isLastDiscard = !isRobGang && state.wall.length === 0;
  const visibleCounts = buildVisibleCounts(state, { excludeLastDiscard: !isRobGang });
  const winnersReport = [];

  for (const wSeat of orderedWinners) {
    const fullHand = sortTiles([...state.hands[wSeat], tile]);
    const breakdown = preset.scoring.scoreWin({
      handTiles: fullHand,
      melds: state.melds[wSeat],
      isSelfDraw: false,
      isGangFlower: false,
      isRobGang,
      isSeaBottom: false,
      isLastDiscard,
      winTile: tile,
      seat: wSeat,
      dealer: state.dealer,
      windRound: state.matchProgress?.windRound || 0,
      matchProgress: state.matchProgress,
      flowers: state.flowers[wSeat],
      visibleCounts,
      isWinnerDealer: wSeat === state.dealer,
      isPayerDealer: loserSeat === state.dealer,
    });
    if (!breakdown) {
      throw new Error(`Invalid discard/rob win for seat ${wSeat}`);
    }
    if (breakdown.meetsMinFan === false) {
      throw new Error(`Discard/rob win does not meet the preset minimum fan`);
    }
    winnersReport.push({
      seat: wSeat,
      hand: fullHand,
      flowers: (state.flowers?.[wSeat] || []).slice(),
      melds: JSON.parse(JSON.stringify(state.melds[wSeat])),
      breakdown,
      totalWon: 0,
    });
  }

  const payout = preset.settlement.discardWin({
    loserSeat,
    dealer: state.dealer,
    winners: winnersReport,
    isRobGang,
    state,
  });
  const deltas = payout.scoreDeltas.slice();
  const transfers = payout.transfers;
  for (const report of winnersReport) {
    report.totalWon = transfers
      .filter((t) => t.to === report.seat)
      .reduce((sum, t) => sum + t.amount, 0);
  }

  for (let s = 0; s < 4; s += 1) {
    state.scores[s] += deltas[s];
  }

  // Next dealer: dealer stays if dealer is among winners; otherwise dealer's next seat.
  const dealerWon = orderedWinners.includes(state.dealer);
  const nextDealer = dealerWon ? state.dealer : nextSeat(state.dealer);

  state.phase = 'round_over';
  clearDrawnTile(state);
  state.pendingReaction = null;
  state.stats.played += 1;
  if (orderedWinners.length > 1) state.stats.multiWins += 1;
  if (orderedWinners.includes(0)) state.stats.playerWins += 1;

  state.lastSettlement = {
    kind: isRobGang ? 'rob_gang' : orderedWinners.length > 1 ? 'multi_win' : 'discard_win',
    roundNo: state.roundNo,
    roundWind: state.matchProgress?.windRound || 0,
    dealer: state.dealer,
    nextDealer,
    winTile: tile,
    robbedTile: isRobGang ? tile : null,
    loserSeat,
    winners: winnersReport,
    transfers,
    scoreDeltas: deltas,
    scoresAfter: state.scores.slice(),
    finalHands: buildFinalHandsSnapshot(state),
    playerWaits: computePlayerWaits(state, orderedWinners),
  };
  recordMatchProgress(state, dealerWon);

  events.push({
    type: 'ROUND_WIN',
    kind: state.lastSettlement.kind,
    winners: orderedWinners,
    loserSeat,
    deltas,
  });
}

function applySichuanWindRain(state, seat, tile, meldType, { fromSeat = null } = {}, events) {
  if (!isSichuan(state)) return null;
  ensureSichuanState(state);
  const amount = resolvePreset(state).windRain?.[meldType] ?? 0;
  if (amount <= 0) return null;
  const payers = meldType === 'ming_gang'
    ? (Number.isInteger(fromSeat) && isMoneySeat(state, fromSeat) && fromSeat !== seat ? [fromSeat] : [])
    : moneyOpponents(state, seat);
  const scoreDeltas = [0, 0, 0, 0];
  const transfers = [];
  for (const payer of payers) {
    transfers.push({ from: payer, to: seat, amount, kind: 'wind_rain' });
    scoreDeltas[payer] -= amount;
    scoreDeltas[seat] += amount;
  }
  for (let s = 0; s < 4; s += 1) state.scores[s] += scoreDeltas[s];
  const log = {
    type: meldType,
    label: resolvePreset(state).windRain?.label?.[meldType] || meldType,
    roundNo: state.roundNo,
    variant: sichuanVariant(state),
    seat,
    tile,
    amount,
    fromSeat: fromSeat ?? null,
    payers: payers.slice(),
    transfers,
    scoreDeltas,
    scoresAfter: state.scores.slice(),
  };
  state.sichuanWindRainLogs.push(log);
  events.push({
    type: 'SICHUAN_WIND_RAIN',
    meldType,
    seat,
    tile,
    amount,
    payers: payers.slice(),
    transfers,
    deltas: scoreDeltas,
  });
  return log;
}

function noteRiichiCall(state) {
  if (!isRiichi(state)) return;
  for (let s = 0; s < 4; s += 1) state.ippatsuEligible[s] = false;
}

function applyRiichiPassFuriten(state, rx, claimSeat) {
  if (!isRiichi(state)) return;
  for (let s = 0; s < 4; s += 1) {
    if (s === rx.sourceSeat || s === claimSeat) continue;
    const waits = riichiCore.getShapeWaits(state.hands[s], state.melds[s]);
    if (!waits.includes(rx.tile)) continue;
    if (state.riichiSeats[s]) state.furitenPermanent[s] = true;
    else state.tempFuriten[s] = true;
  }
}

function finalizeReactionWindow(state, events) {
  const rx = state.pendingReaction;
  if (!rx) return;
  if (isRiichi(state)) ensureRiichiState(state);

  const seats = Object.keys(rx.optionsBySeat).map(Number);
  for (const s of seats) {
    if (!rx.choicesBySeat[s]) return; // Still waiting on another seat
  }

  const huSeats = seats.filter((s) => rx.choicesBySeat[s].action === 'hu');

  if (rx.kind === 'rob_gang') {
    if (huSeats.length > 0) {
      // Rob-gang win: bu_gang fails, original pong stays intact, tile is robbed (RULES.md §2)
      if (isRiichi(state)) state.pendingRiichi = null;
      settleDiscardOrRobWin(state, rx.sourceSeat, rx.tile, huSeats, { isRobGang: true }, events);
      return;
    }
    // All passed -> bu_gang succeeds! Upgrade pong meld and draw replacement tile
    const ganger = rx.sourceSeat;
    const pongMeld = state.melds[ganger].find((m) => m.type === 'pong' && m.tiles[0] === rx.tile);
    if (!pongMeld) {
      throw new Error(`Missing pong meld for bu_gang tile ${rx.tile}`);
    }
    applyRiichiPassFuriten(state, rx, ganger);
    finalizePendingRiichi(state, events);
    noteRiichiCall(state);
    pongMeld.type = 'bu_gang';
    pongMeld.tiles = [rx.tile, rx.tile, rx.tile, rx.tile];
    if (isRiichi(state)) riichiCore.moveRed(state.redFives.archived, state.redFives.melds[ganger], rx.tile);
    events.push({ type: 'MELD_CREATED', seat: ganger, meldType: 'bu_gang', tile: rx.tile });
    applySichuanWindRain(state, ganger, rx.tile, 'bu_gang', {}, events);
    revealRiichiDora(state, events);
    enterDraw(state, ganger, events, { afterGang: true });
    return;
  }

  // Normal discard reaction resolution: Hu (multi-win) > MingGang / Pong > Chi > Pass
  if (huSeats.length > 0) {
    if (isRiichi(state)) state.pendingRiichi = null;
    settleDiscardOrRobWin(state, rx.sourceSeat, rx.tile, huSeats, { isRobGang: false }, events);
    return;
  }

  const mingGangSeat = seats.find((s) => rx.choicesBySeat[s].action === 'ming_gang');
  const pongSeat = seats.find((s) => rx.choicesBySeat[s].action === 'pong');
  const chiSeat = seats.find((s) => rx.choicesBySeat[s].action === 'chi');
  const claimSeat = mingGangSeat !== undefined ? mingGangSeat : pongSeat !== undefined ? pongSeat : chiSeat;

  applyRiichiPassFuriten(state, rx, claimSeat);
  finalizePendingRiichi(state, events);

  if (mingGangSeat !== undefined) {
    const claimed = state.discards.pop();
    if (!claimed || claimed.tile !== rx.tile) {
      throw new Error('Discard claim mismatch for ming_gang');
    }
    state.hands[mingGangSeat] = removeTilesOnce(state.hands[mingGangSeat], [rx.tile, rx.tile, rx.tile]);
    if (isRiichi(state)) {
      for (let i = 0; i < 3; i += 1) riichiCore.moveRed(state.redFives.hands[mingGangSeat], state.redFives.melds[mingGangSeat], rx.tile);
      if (claimed.red !== false) {
        riichiCore.moveRed(state.redFives.rivers[rx.sourceSeat], state.redFives.melds[mingGangSeat], rx.tile);
      }
      state.tempFuriten[mingGangSeat] = false;
      noteRiichiCall(state);
    }
    state.melds[mingGangSeat].push({
      type: 'ming_gang',
      tiles: [rx.tile, rx.tile, rx.tile, rx.tile],
      from: rx.sourceSeat,
    });
    events.push({ type: 'MELD_CREATED', seat: mingGangSeat, meldType: 'ming_gang', tile: rx.tile });
    applySichuanWindRain(state, mingGangSeat, rx.tile, 'ming_gang', { fromSeat: rx.sourceSeat }, events);
    revealRiichiDora(state, events);
    enterDraw(state, mingGangSeat, events, { afterGang: true });
    return;
  }

  if (pongSeat !== undefined) {
    const claimed = state.discards.pop();
    if (!claimed || claimed.tile !== rx.tile) {
      throw new Error('Discard claim mismatch for pong');
    }
    state.hands[pongSeat] = removeTilesOnce(state.hands[pongSeat], [rx.tile, rx.tile]);
    if (isRiichi(state)) {
      for (let i = 0; i < 2; i += 1) riichiCore.moveRed(state.redFives.hands[pongSeat], state.redFives.melds[pongSeat], rx.tile);
      if (claimed.red !== false) {
        riichiCore.moveRed(state.redFives.rivers[rx.sourceSeat], state.redFives.melds[pongSeat], rx.tile);
      }
      state.tempFuriten[pongSeat] = false;
      noteRiichiCall(state);
    }
    state.melds[pongSeat].push({
      type: 'pong',
      tiles: [rx.tile, rx.tile, rx.tile],
      from: rx.sourceSeat,
    });
    state.currentTurn = pongSeat;
    clearDrawnTile(state);
    state.phase = 'playing';
    state.pendingReaction = null;
    state.turnFlags = { afterGang: false, afterFlower: false, lastDrawWasWallEmpty: false };
    events.push({ type: 'MELD_CREATED', seat: pongSeat, meldType: 'pong', tile: rx.tile });
    return;
  }

  if (chiSeat !== undefined) {
    const combo = rx.choicesBySeat[chiSeat].combo;
    const claimed = state.discards.pop();
    if (!claimed || claimed.tile !== rx.tile) {
      throw new Error('Discard claim mismatch for chi');
    }
    state.hands[chiSeat] = removeTilesOnce(state.hands[chiSeat], combo);
    if (isRiichi(state)) {
      for (const t of combo) riichiCore.moveRed(state.redFives.hands[chiSeat], state.redFives.melds[chiSeat], t);
      if (claimed.red !== false) {
        riichiCore.moveRed(state.redFives.rivers[rx.sourceSeat], state.redFives.melds[chiSeat], rx.tile);
      }
      state.tempFuriten[chiSeat] = false;
      noteRiichiCall(state);
    }
    state.melds[chiSeat].push({
      type: 'chi',
      tiles: sortTiles([...combo, rx.tile]),
      from: rx.sourceSeat,
    });
    state.currentTurn = chiSeat;
    clearDrawnTile(state);
    state.phase = 'playing';
    state.pendingReaction = null;
    state.turnFlags = { afterGang: false, afterFlower: false, lastDrawWasWallEmpty: false };
    events.push({ type: 'MELD_CREATED', seat: chiSeat, meldType: 'chi', tile: rx.tile, combo });
    return;
  }

  // Everyone passed -> draw for next seat (or draw round if wall empty)
  enterDraw(state, nextSeat(rx.sourceSeat), events, { afterGang: false });
}

function riichiRedCountForWin(state, seat, { isSelfDraw = false, sourceSeat = null, tile = null, isRobGang = false } = {}) {
  if (!isRiichi(state)) return 0;
  const red = state.redFives;
  let count = riichiCore.countRedInZone(red.hands?.[seat]) + riichiCore.countRedInZone(red.melds?.[seat]);
  if (!isSelfDraw) {
    if (isRobGang) {
      if ((red.archived?.[tile] || 0) > 0) count += 1;
    } else {
      const lastDiscard = state.discards?.[state.discards.length - 1];
      const hasExplicitFlag =
        lastDiscard &&
        lastDiscard.seat === sourceSeat &&
        lastDiscard.tile === tile &&
        typeof lastDiscard.red === 'boolean';
      if (hasExplicitFlag) {
        if (lastDiscard.red) count += 1;
      } else if ((red.rivers?.[sourceSeat]?.[tile] || 0) > 0) {
        count += 1;
      }
    }
  }
  return Math.max(0, Math.min(3, count));
}

function clearDrawnTile(state) {
  state.drawnTile = null;
  state.drawnTileIsRed = false;
}

function performDiscard(state, seat, tile, options, events) {
  if (state.phase !== 'playing') {
    throw new Error(`Cannot DISCARD during phase ${state.phase}`);
  }
  if (seat !== state.currentTurn) {
    throw new Error(`Not seat ${seat}'s turn (current: ${state.currentTurn})`);
  }
  if (isSichuan(state) && sichuanVariant(state) === 'xuezhan' && isWonSeat(state, seat)) {
    throw new Error('血战到底已胡家不能继续出牌');
  }
  if (!Number.isInteger(tile) || tile < 0 || tile >= TILE_KINDS) throw new Error(`Invalid discard tile ${tile}`);
  if (isSichuan(state) && hasDingqueInHand(state, seat)) {
    const suit = dingqueSuitFor(state, seat);
    if (!isNumberTile(tile) || tileSuit(tile) !== suit) {
      throw new Error('定缺未清：只能打出缺门花色');
    }
  }
  const riichiMode = isRiichi(state);
  if (riichiMode) {
    ensureRiichiState(state);
    if (state.riichiSeats[seat] && (state.drawnTile === null || state.drawnTile !== tile)) {
      throw new Error('立直后只能摸切刚摸入的那张牌');
    }
    if (options.riichi) {
      if (state.riichiSeats[seat]) throw new Error('已经立直，不能再次宣言');
      if (!riichiCore.canDeclareRiichi(state, seat)) throw new Error('当前不满足立直条件');
      if (!riichiCore.getRiichiDiscardCandidates(state.hands[seat], state.melds[seat]).includes(tile)) {
        throw new Error(`打 ${tile} 后不能听牌，不能立直`);
      }
    }
    // 摸切 / 刚摸入牌：red-fives share the same tile id, so the caller cannot
    // tell red from normal by id. When riichi forces tsumogiri, follow the drawn
    // token; otherwise prefer keeping a red five whenever a normal copy exists.
    const redInHand = state.redFives.hands[seat][tile] || 0;
    const copies = countInHand(state.hands[seat], tile);
    if (options.red === undefined) {
      if (state.riichiSeats[seat] && state.drawnTile !== null && state.drawnTile === tile) {
        options.red = Boolean(state.drawnTileIsRed);
      } else if (redInHand > 0 && copies > redInHand) {
        options.red = false;
      } else if (state.drawnTile !== null && state.drawnTile === tile) {
        options.red = Boolean(state.drawnTileIsRed);
      }
    }
    if (options.red === false) {
      if (redInHand > 0 && redInHand >= copies) {
        throw new Error('手中只剩赤五，不能当作普通五打出');
      }
    }
  }

  // Declining a self-draw win after riichi is permanent furiten.
  if (riichiMode && state.riichiSeats[seat] && state.drawnTile !== null) {
    const preset = resolvePreset(state);
    const ctx = scoringContextFor(state, seat, {
      isSelfDraw: true,
      isGangFlower: Boolean(state.turnFlags?.afterGang),
      winTile: state.drawnTile,
    });
    if (preset.canWin(state.hands[seat], state.melds[seat], ctx)) {
      state.furitenPermanent[seat] = true;
    }
  }

  const wasAfterGang = Boolean(state.turnFlags?.afterGang);
  const doubleRiichi = riichiMode && options.riichi ? riichiCore.isDoubleRiichiState(state, seat) : false;
  state.hands[seat] = removeTilesOnce(state.hands[seat], [tile]);
  state.discardSeq += 1;
  if (riichiMode) {
    state.discardHistoryBySeat[seat].push(tile);
    const discardedRed = options.red !== false
      ? riichiCore.moveRed(state.redFives.hands[seat], state.redFives.rivers[seat], tile)
      : false;
    state.discards.push({ seat, tile, seq: state.discardSeq, red: discardedRed });
    if (options.riichi) {
      state.pendingRiichi = { seat, tile, double: doubleRiichi };
    } else if (state.riichiSeats[seat]) {
      state.ippatsuEligible[seat] = false;
    }
  } else {
    state.discards.push({ seat, tile, seq: state.discardSeq });
  }
  clearDrawnTile(state);
  state.lastDiscardWasAfterGang = wasAfterGang;
  state.turnFlags = { afterGang: false, afterFlower: false, lastDrawWasWallEmpty: false };
  events.push({ type: 'TILE_DISCARDED', seat, tile, riichi: Boolean(options.riichi) });

  const optionsBySeat = computeDiscardReactionOptions(state, seat, tile);
  const respondingSeats = Object.keys(optionsBySeat);
  if (respondingSeats.length === 0) {
    finalizePendingRiichi(state, events);
    enterDraw(state, nextSeat(seat), events, { afterGang: false });
  } else {
    state.phase = 'awaiting_reaction';
    state.pendingReaction = {
      kind: 'discard',
      sourceSeat: seat,
      tile,
      optionsBySeat,
      choicesBySeat: {},
      remainingMs: REACTION_TIMEOUT_MS,
    };
    events.push({ type: 'REACTION_OPENED', kind: 'discard', tile, seats: respondingSeats.map(Number) });
  }
}

export function dispatchMahjongCommand(state, command) {
  if (!state || typeof state !== 'object') {
    throw new Error('Invalid mahjong state');
  }
  if (!command || typeof command !== 'object' || typeof command.type !== 'string') {
    throw new Error('Invalid mahjong command');
  }

  const next = JSON.parse(JSON.stringify(state));
  if (!next.presetId) next.presetId = DEFAULT_PRESET_ID;
  if (!isPresetReady(next.presetId)) {
    const meta = getPresetMeta(next.presetId);
    const err = new Error(`${meta?.name || next.presetId}即将上线`);
    err.code = 'PRESET_NOT_READY';
    err.presetId = next.presetId;
    throw err;
  }
  if (!match.isValidMatchFormat(next.matchFormat)) next.matchFormat = DEFAULT_MATCH_FORMAT;
  if (
    !match.isValidMatchProgress(next.matchProgress, { matchFormat: next.matchFormat })
  ) {
    next.matchProgress = match.createMatchProgress({
      matchFormat: next.matchFormat,
      dealer: next.dealer,
    });
  }
  if (isRiichi(next)) ensureRiichiState(next);
  const events = [];

  switch (command.type) {
    case 'SELECT_DINGQUE': {
      if (!isSichuan(next)) throw new Error('SELECT_DINGQUE is only available in 四川麻将');
      if (next.phase !== 'awaiting_dingque') {
        throw new Error(`Cannot SELECT_DINGQUE during phase ${next.phase}`);
      }
      ensureSichuanState(next);
      const seat = command.seat;
      const suit = command.suit;
      if (!Number.isInteger(seat) || seat < 0 || seat > 3) throw new Error('Invalid dingque seat');
      if (!Number.isInteger(suit) || suit < 0 || suit > 2) throw new Error('Invalid dingque suit');
      if (next.dingqueSuits[seat] !== null) throw new Error(`Seat ${seat} already chose dingque`);
      next.dingqueSuits[seat] = suit;
      events.push({ type: 'DINGQUE_SELECTED', seat, suit });
      if (next.dingqueSuits.every((v) => Number.isInteger(v))) {
        next.phase = 'playing';
        next.currentTurn = next.dealer;
        const dealerHand = next.hands[next.dealer];
        const keptDrawn =
          next.drawnTile !== null &&
          next.drawnTile !== undefined &&
          dealerHand.includes(next.drawnTile)
            ? next.drawnTile
            : null;
        next.drawnTile = keptDrawn !== null
          ? keptDrawn
          : (dealerHand.length === 14 ? dealerHand[dealerHand.length - 1] : null);
        next.turnFlags = {
          afterGang: false,
          afterFlower: false,
          lastDrawWasWallEmpty: next.wall.length === 0,
          openingFlowShortage: false,
        };
        events.push({ type: 'DINGQUE_COMPLETE', dingqueSuits: next.dingqueSuits.slice() });
      }
      return { state: next, events };
    }

    case 'DISCARD': {
      performDiscard(next, command.seat, command.tile, {
        riichi: Boolean(command.riichi),
        red: command.red,
      }, events);
      return { state: next, events };
    }

    case 'RIICHI_DECLARE': {
      if (!isRiichi(next)) throw new Error('RIICHI_DECLARE is only available in 日本麻将');
      const seat = command.seat;
      if (seat !== next.currentTurn) throw new Error('Not this seat\'s turn');
      let tile = command.tile;
      if (tile === undefined || tile === null) tile = next.drawnTile;
      if (!Number.isInteger(tile) || !next.hands[seat].includes(tile)) {
        throw new Error('立直宣言必须指定一张手牌');
      }
      performDiscard(next, seat, tile, { riichi: true, red: command.red }, events);
      return { state: next, events };
    }

    case 'SELF_HU': {
      if (next.phase !== 'playing' || command.seat !== next.currentTurn || next.drawnTile === null) {
        throw new Error('SELF_HU not allowed in current state');
      }
      if (isSichuan(next) && (hasDingqueInHand(next, command.seat) || (sichuanVariant(next) === 'xuezhan' && isWonSeat(next, command.seat)))) {
        throw new Error('定缺未清或已胡，不能自摸胡');
      }
      {
        const preset = resolvePreset(next);
        const ctx = scoringContextFor(next, command.seat, {
          isSelfDraw: true,
          isGangFlower: Boolean(next.turnFlags?.afterGang),
          winTile: next.drawnTile,
        });
        if (!preset.canWin(next.hands[command.seat], next.melds[command.seat], ctx)) {
          throw new Error('Hand is not a winning hand');
        }
      }
      settleSelfDrawWin(next, command.seat, events);
      return { state: next, events };
    }

    case 'AN_GANG': {
      if (next.phase !== 'playing' || command.seat !== next.currentTurn || next.drawnTile === null) {
        throw new Error('AN_GANG not allowed in current state');
      }
      if (next.wall.length === 0) {
        throw new Error('AN_GANG forbidden when wall is empty');
      }
      const tile = command.tile;
      if (countInHand(next.hands[command.seat], tile) !== 4) {
        throw new Error(`AN_GANG requires 4 copies of tile ${tile}`);
      }
      if (isSichuan(next) && hasDingqueInHand(next, command.seat)) {
        throw new Error('定缺未清：不能杠牌');
      }
      if (isSichuan(next) && dingqueSuitFor(next, command.seat) === tileSuit(tile)) {
        throw new Error('不能杠缺门花色的牌');
      }
      if (isRiichi(next)) {
        ensureRiichiState(next);
        if ((next.deadWall?.rinshan?.length || 0) <= 0) {
          throw new Error('岭上牌已耗尽，本局不能再开杠');
        }
        if (next.riichiSeats[command.seat] && !riichiCore.isRiichiAnGangAllowed(next, command.seat, tile)) {
          throw new Error('立直后暗杠不能改变听口');
        }
      }
      next.hands[command.seat] = removeTilesOnce(next.hands[command.seat], [tile, tile, tile, tile]);
      if (isRiichi(next)) {
        for (let i = 0; i < 4; i += 1) {
          riichiCore.moveRed(next.redFives.hands[command.seat], next.redFives.melds[command.seat], tile);
        }
        noteRiichiCall(next);
      }
      next.melds[command.seat].push({
        type: 'an_gang',
        tiles: [tile, tile, tile, tile],
        from: command.seat,
      });
      events.push({ type: 'MELD_CREATED', seat: command.seat, meldType: 'an_gang', tile });
      applySichuanWindRain(next, command.seat, tile, 'an_gang', {}, events);
      revealRiichiDora(next, events);
      enterDraw(next, command.seat, events, { afterGang: true });
      return { state: next, events };
    }

    case 'BU_GANG': {
      if (next.phase !== 'playing' || command.seat !== next.currentTurn || next.drawnTile === null) {
        throw new Error('BU_GANG not allowed in current state');
      }
      if (next.wall.length === 0) {
        throw new Error('BU_GANG forbidden when wall is empty');
      }
      const tile = command.tile;
      if (isSichuan(next) && hasDingqueInHand(next, command.seat)) {
        throw new Error('定缺未清：不能杠牌');
      }
      if (isSichuan(next) && dingqueSuitFor(next, command.seat) === tileSuit(tile)) {
        throw new Error('不能杠缺门花色的牌');
      }
      if (isRiichi(next)) {
        ensureRiichiState(next);
        if ((next.deadWall?.rinshan?.length || 0) <= 0) {
          throw new Error('岭上牌已耗尽，本局不能再开杠');
        }
        if (next.riichiSeats[command.seat]) {
          throw new Error('立直后不能补杠');
        }
      }
      const pongMeld = next.melds[command.seat].find((m) => m.type === 'pong' && m.tiles[0] === tile);
      if (!pongMeld || countInHand(next.hands[command.seat], tile) < 1) {
        throw new Error(`BU_GANG requires existing pong meld and 4th copy of tile ${tile}`);
      }
      // Remove 4th tile from hand; held either in pendingReaction (if robbable) or upgraded immediately
      next.hands[command.seat] = removeTilesOnce(next.hands[command.seat], [tile]);
      clearDrawnTile(next);
      if (isRiichi(next)) riichiCore.moveRed(next.redFives.hands[command.seat], next.redFives.archived, tile);

      const robOpts = computeRobGangReactionOptions(next, command.seat, tile);
      const robSeats = Object.keys(robOpts);
      if (robSeats.length === 0) {
        pongMeld.type = 'bu_gang';
        pongMeld.tiles = [tile, tile, tile, tile];
        if (isRiichi(next)) {
          riichiCore.moveRed(next.redFives.archived, next.redFives.melds[command.seat], tile);
          noteRiichiCall(next);
        }
        events.push({ type: 'MELD_CREATED', seat: command.seat, meldType: 'bu_gang', tile });
        applySichuanWindRain(next, command.seat, tile, 'bu_gang', {}, events);
        revealRiichiDora(next, events);
        enterDraw(next, command.seat, events, { afterGang: true });
      } else {
        next.phase = 'awaiting_reaction';
        next.pendingReaction = {
          kind: 'rob_gang',
          sourceSeat: command.seat,
          tile,
          optionsBySeat: robOpts,
          choicesBySeat: {},
          remainingMs: REACTION_TIMEOUT_MS,
        };
        events.push({ type: 'REACTION_OPENED', kind: 'rob_gang', tile, seats: robSeats.map(Number) });
      }
      return { state: next, events };
    }

    case 'REACT': {
      if (next.phase !== 'awaiting_reaction' || !next.pendingReaction) {
        throw new Error('No pending reaction window');
      }
      const seat = command.seat;
      const opts = next.pendingReaction.optionsBySeat[seat];
      if (!opts) {
        throw new Error(`Seat ${seat} has no pending reaction`);
      }
      if (next.pendingReaction.choicesBySeat[seat]) {
        return { state: next, events: [{ type: 'IGNORED', reason: 'already_reacted' }] };
      }

      const action = command.action;
      if (action === 'hu') {
        if (!opts.canHu) throw new Error(`Seat ${seat} cannot HU`);
        next.pendingReaction.choicesBySeat[seat] = { action: 'hu' };
      } else if (action === 'ming_gang') {
        if (!opts.canMingGang) throw new Error(`Seat ${seat} cannot MING_GANG`);
        next.pendingReaction.choicesBySeat[seat] = { action: 'ming_gang' };
      } else if (action === 'pong') {
        if (!opts.canPong) throw new Error(`Seat ${seat} cannot PONG`);
        next.pendingReaction.choicesBySeat[seat] = { action: 'pong' };
      } else if (action === 'chi') {
        if (!opts.canChi) throw new Error(`Seat ${seat} cannot CHI`);
        const combo = Array.isArray(command.combo) ? sortTiles(command.combo) : opts.chiCombos[0];
        const valid = opts.chiCombos.some((c) => c[0] === combo[0] && c[1] === combo[1]);
        if (!valid) throw new Error(`Invalid CHI combo for seat ${seat}`);
        next.pendingReaction.choicesBySeat[seat] = { action: 'chi', combo };
      } else if (action === 'pass') {
        next.pendingReaction.choicesBySeat[seat] = { action: 'pass' };
      } else {
        throw new Error(`Unknown reaction action: ${action}`);
      }

      events.push({ type: 'REACTION_RECORDED', seat, action });
      finalizeReactionWindow(next, events);
      return { state: next, events };
    }

    case 'UPDATE_REACTION_MS': {
      if (next.pendingReaction) {
        next.pendingReaction.remainingMs = Math.max(0, Math.round(Number(command.remainingMs) || 0));
      }
      return { state: next, events };
    }

    case 'REACTION_TIMEOUT': {
      if (next.phase !== 'awaiting_reaction' || !next.pendingReaction) {
        return { state: next, events };
      }
      const rx = next.pendingReaction;
      const optionSeats = Object.keys(rx.optionsBySeat).map(Number);
      const hasSeatArg = command.seat !== undefined && command.seat !== null && command.seat !== '';
      const parsedSeat = hasSeatArg ? Number(command.seat) : NaN;
      const isRespondingSeat = Number.isInteger(parsedSeat) && Boolean(rx.optionsBySeat[parsedSeat]);

      if (isRespondingSeat) {
        if (rx.choicesBySeat[parsedSeat]) {
          // Seat already reacted -> no-op (consistent with REACT already_reacted), never close window early
          return { state: next, events: [{ type: 'IGNORED', reason: 'already_reacted' }] };
        }
        rx.choicesBySeat[parsedSeat] = { action: 'pass' };
        events.push({ type: 'REACTION_TIMEOUT_PASS', seat: parsedSeat });
      } else {
        // Whole-window timeout (no seat arg, or non-responding seat fallback): pass all undecided seats
        for (const s of optionSeats) {
          if (!rx.choicesBySeat[s]) {
            rx.choicesBySeat[s] = { action: 'pass' };
            events.push({ type: 'REACTION_TIMEOUT_PASS', seat: s });
          }
        }
      }
      finalizeReactionWindow(next, events);
      return { state: next, events };
    }

    case 'START_NEXT_ROUND': {
      if (next.phase !== 'round_over' || !next.lastSettlement) {
        throw new Error('Cannot start next round before current round ends');
      }
      if (match.isMatchFinished(next.matchProgress)) {
        throw new Error('本场已到终局 (match finished)；请用 RESET_MATCH 或 SWITCH_MODE 开启新一场');
      }
      const fresh = dealRound({
        seed: next.seed,
        roundNo: next.roundNo + 1,
        dealer: next.lastSettlement.nextDealer,
        scores: next.scores,
        stats: next.stats,
        settings: next.settings,
        presetId: next.presetId,
        presetOptions: next.presetOptions,
        matchFormat: next.matchFormat,
        matchProgress: next.matchProgress,
        riichiSticks: next.riichiSticks || 0,
      });
      events.push({ type: 'ROUND_STARTED', roundNo: fresh.roundNo, dealer: fresh.dealer });
      return { state: fresh, events };
    }

    case 'SWITCH_MODE': {
      const presetId = command.presetId || next.presetId || DEFAULT_PRESET_ID;
      const matchFormat =
        command.matchFormat || next.matchFormat || DEFAULT_MATCH_FORMAT;
      if (!match.isValidMatchFormat(matchFormat)) {
        throw new Error(`Unknown match format: ${matchFormat}`);
      }
      if (!isPresetReady(presetId)) {
        const meta = getPresetMeta(presetId);
        const err = new Error(`${meta?.name || presetId}即将上线`);
        err.code = 'PRESET_NOT_READY';
        err.presetId = presetId;
        throw err;
      }
      const targetPreset = getLoadedPreset(presetId);
      const initialScore = targetPreset.initialScore;
      const requestedOptions = command.presetOptions ?? command.variant ?? (presetId === next.presetId ? next.presetOptions : null);
      const presetOptions = normalizePresetOptions(presetId, requestedOptions);
      const fresh = createInitialMahjongState({
        seed: Number.isFinite(Number(command.seed))
          ? Number(command.seed)
          : (next.seed + 131) >>> 0,
        settings: next.settings,
        presetId,
        presetOptions,
        matchFormat,
        scores: [initialScore, initialScore, initialScore, initialScore],
      });
      events.push({
        type: 'MODE_SWITCHED',
        presetId,
        presetOptions,
        matchFormat,
        roundNo: fresh.roundNo,
      });
      return { state: fresh, events };
    }

    case 'UPDATE_SETTINGS': {
      const patch = command.settings || {};
      if (['fast', 'normal', 'slow'].includes(patch.aiSpeed)) {
        next.settings.aiSpeed = patch.aiSpeed;
      }
      if (typeof patch.showTenpaiHint === 'boolean') {
        next.settings.showTenpaiHint = patch.showTenpaiHint;
      }
      if (typeof patch.showAdvisor === 'boolean') {
        next.settings.showAdvisor = patch.showAdvisor;
      }
      return { state: next, events };
    }

    case 'RESTART_ROUND': {
      if (next.phase === 'round_over') {
        throw new Error('Cannot restart a finished round; use START_NEXT_ROUND or RESET_MATCH');
      }
      const freshSeed = Number.isFinite(Number(command.seed))
        ? Number(command.seed) >>> 0
        : (next.seed + 7919) >>> 0;
      const snap = isPlainObj(next.roundStartSnapshot) ? next.roundStartSnapshot : null;
      const restoreScores = Array.isArray(snap?.scores) && snap.scores.length === 4
        ? snap.scores
        : (isSichuan(next) && Array.isArray(next.sichuanRoundStartScores) && next.sichuanRoundStartScores.length === 4
          ? next.sichuanRoundStartScores
          : next.scores);
      const restoreStats = isPlainObj(snap?.stats) ? snap.stats : next.stats;
      const restoreSticks = Number.isInteger(snap?.riichiSticks)
        ? snap.riichiSticks
        : (next.riichiSticks || 0);
      const fresh = dealRound({
        seed: freshSeed,
        roundNo: next.roundNo,
        dealer: next.dealer,
        scores: restoreScores,
        stats: restoreStats,
        settings: next.settings,
        presetId: next.presetId,
        presetOptions: next.presetOptions,
        matchFormat: next.matchFormat,
        matchProgress: next.matchProgress,
        riichiSticks: restoreSticks,
      });
      events.push({ type: 'ROUND_RESTARTED', roundNo: fresh.roundNo, dealer: fresh.dealer });
      return { state: fresh, events };
    }

    case 'RESET_MATCH': {
      const fresh = createInitialMahjongState({
        seed: Number.isFinite(Number(command.seed)) ? Number(command.seed) : (next.seed + 131) >>> 0,
        settings: next.settings,
        presetId: next.presetId,
        presetOptions: next.presetOptions,
        matchFormat: next.matchFormat,
      });
      events.push({
        type: 'MATCH_RESET',
        presetId: fresh.presetId,
        presetOptions: fresh.presetOptions || null,
        matchFormat: fresh.matchFormat,
      });
      return { state: fresh, events };
    }

    default:
      throw new Error(`Unknown mahjong command: ${command.type}`);
  }
}

/**
 * Invariant check: verifies exact 136-tile conservation (4 copies of every tile 0..33).
 */
export function assertTileConservation(state) {
  const preset = resolvePreset(state);
  const deck = preset.deck || {};
  const withFlowers = Boolean(deck.withFlowers || deck.hasFlowers);
  const withHonors = deck.withHonors !== false && deck.tileKinds !== 27;
  const regularKinds = withHonors ? TILE_KINDS : 27;
  const expectedTotal = Number.isFinite(deck.totalTiles)
    ? deck.totalTiles
    : (regularKinds * 4) + (withFlowers ? FLOWER_TILES.length : 0);
  const counts = new Array(ALL_TILE_KINDS).fill(0);
  let total = 0;

  const add = (id) => {
    if (!Number.isInteger(id) || id < 0 || id >= ALL_TILE_KINDS) {
      throw new Error(`Invalid tile id in state: ${id}`);
    }
    const isFlower = id >= FLOWER_START && id < ALL_TILE_KINDS;
    if (isFlower && !withFlowers) {
      throw new Error(`Flower tile ${id} is illegal for deck without flowers`);
    }
    if (!isFlower && id >= regularKinds) {
      throw new Error(`Honor tile ${id} is illegal for 108-tile deck`);
    }
    counts[id] += 1;
    total += 1;
  };

  for (const t of state.wall) add(t);
  for (let s = 0; s < 4; s += 1) {
    for (const t of state.hands[s]) add(t);
    for (const m of state.melds[s]) {
      for (const t of m.tiles) add(t);
    }
  }
  for (const d of state.discards) add(d.tile);
  for (let s = 0; s < 4; s += 1) {
    for (const t of state.flowers?.[s] || []) add(t);
  }
  for (const t of state.sichuanArchivedTiles || []) add(t);
  if (isRiichi(state)) {
    const deadWall = state.deadWall || {};
    for (const t of deadWall.dora || []) add(t);
    for (const t of deadWall.ura || []) add(t);
    for (const t of deadWall.rinshan || []) add(t);
    for (const t of deadWall.pad || []) add(t);
  }

  // During a rob-gang window the 4th tile is held outside the normal zones.
  if (state.pendingReaction && state.pendingReaction.kind === 'rob_gang') {
    add(state.pendingReaction.tile);
  }
  // Classic presets keep the robbed tile only in lastSettlement. Sichuan stores
  // it in sichuanArchivedTiles above, so never count it twice.
  if (
    state.lastSettlement &&
    state.lastSettlement.robbedTile !== null &&
    state.lastSettlement.robbedTile !== undefined &&
    !Array.isArray(state.sichuanArchivedTiles)
  ) {
    add(state.lastSettlement.robbedTile);
  }

  if (total !== expectedTotal) {
    throw new Error(`Tile conservation failed: expected ${expectedTotal}, got ${total}`);
  }
  if (isRiichi(state)) riichiCore.assertRedFiveConservation(state);
  for (let id = 0; id < ALL_TILE_KINDS; id += 1) {
    if (id < regularKinds) {
      if (counts[id] !== 4) {
        throw new Error(`Tile conservation failed for tile ${id}: expected 4, got ${counts[id]}`);
      }
    } else if (id < TILE_KINDS) {
      if (counts[id] !== 0) {
        throw new Error(`Tile conservation failed for honor tile ${id}: expected 0, got ${counts[id]}`);
      }
    } else if (withFlowers) {
      const expected = FLOWER_TILES.includes(id) ? 1 : 0;
      if (counts[id] !== expected) {
        throw new Error(`Tile conservation failed for flower ${id}: expected ${expected}, got ${counts[id]}`);
      }
    } else if (counts[id] !== 0) {
      throw new Error(`Tile conservation failed for illegal tile ${id}`);
    }
  }
  return true;
}

function isValidMeld(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
  if (!['chi', 'pong', 'ming_gang', 'bu_gang', 'an_gang'].includes(m.type)) return false;
  if (!Number.isInteger(m.from) || m.from < 0 || m.from > 3) return false;
  if (!Array.isArray(m.tiles)) return false;
  for (const t of m.tiles) {
    if (!Number.isInteger(t) || t < 0 || t >= TILE_KINDS) return false;
  }
  if (m.type === 'pong') {
    return m.tiles.length === 3 && m.tiles[0] === m.tiles[1] && m.tiles[1] === m.tiles[2];
  }
  if (m.type === 'chi') {
    if (m.tiles.length !== 3) return false;
    const s = sortTiles(m.tiles);
    return (
      isNumberTile(s[0]) &&
      isNumberTile(s[1]) &&
      isNumberTile(s[2]) &&
      tileSuit(s[0]) === tileSuit(s[1]) &&
      tileSuit(s[1]) === tileSuit(s[2]) &&
      s[1] === s[0] + 1 &&
      s[2] === s[1] + 1
    );
  }
  // ming_gang / bu_gang / an_gang
  return (
    m.tiles.length === 4 &&
    m.tiles[0] === m.tiles[1] &&
    m.tiles[1] === m.tiles[2] &&
    m.tiles[2] === m.tiles[3]
  );
}

function isPlainObj(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function isValidTileIdInt(t) {
  return Number.isInteger(t) && t >= 0 && t < TILE_KINDS;
}

function isValidWallTileIdInt(t) {
  return Number.isInteger(t) && t >= 0 && t < ALL_TILE_KINDS;
}

function isSameChiCombos(actual, expected) {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i += 1) {
    const a = actual[i];
    const e = expected[i];
    if (!Array.isArray(a) || a.length !== 2 || a[0] !== e[0] || a[1] !== e[1]) {
      return false;
    }
  }
  return true;
}

function isValidSettlementWinner(w) {
  if (!isPlainObj(w)) return false;
  if (!Number.isInteger(w.seat) || w.seat < 0 || w.seat > 3) return false;
  if (typeof w.totalWon !== 'number' || !Number.isFinite(w.totalWon) || w.totalWon < 0) return false;
  if (!Array.isArray(w.melds) || w.melds.length > 4) return false;
  for (const m of w.melds) {
    if (!isValidMeld(m)) return false;
  }
  if (!Array.isArray(w.hand) || !w.hand.every(isValidTileIdInt)) return false;
  if (w.hand.length + w.melds.length * 3 !== 14) return false;

  const bd = w.breakdown;
  if (!isPlainObj(bd)) return false;
  if (!Array.isArray(bd.patterns) || !Array.isArray(bd.extras)) return false;
  for (const p of bd.patterns) {
    if (!isPlainObj(p) || typeof p.id !== 'string' || typeof p.name !== 'string' || typeof p.base !== 'number' || !Number.isFinite(p.base)) {
      return false;
    }
  }
  for (const e of bd.extras) {
    if (!isPlainObj(e) || typeof e.id !== 'string' || typeof e.name !== 'string' || typeof e.points !== 'number' || !Number.isFinite(e.points)) {
      return false;
    }
  }
  for (const numField of ['baseTotal', 'subtotal', 'multiplier', 'singlePayment']) {
    if (typeof bd[numField] !== 'number' || !Number.isFinite(bd[numField])) return false;
  }
  if (typeof bd.isMenQing !== 'boolean' || typeof bd.isSelfDraw !== 'boolean') return false;
  return true;
}

function sameIntArray(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameMelds(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].type !== b[i].type || a[i].from !== b[i].from || !sameIntArray(a[i].tiles, b[i].tiles)) {
      return false;
    }
  }
  return true;
}

function sameTransfers(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].from !== b[i].from || a[i].to !== b[i].to || a[i].amount !== b[i].amount) {
      return false;
    }
  }
  return true;
}

function hasAnyGangMeld(melds) {
  return melds.some((m) => m.type === 'an_gang' || m.type === 'ming_gang' || m.type === 'bu_gang');
}

function isValidTileForPreset(preset, tile) {
  if (!Number.isInteger(tile) || tile < 0 || tile >= ALL_TILE_KINDS) return false;
  const deck = preset?.deck || {};
  const withFlowers = Boolean(deck.withFlowers || deck.hasFlowers);
  const withHonors = deck.withHonors !== false && deck.tileKinds !== 27;
  if (tile >= FLOWER_START) return withFlowers;
  if (tile >= TILE_KINDS) return false;
  if (tile >= 27) return withHonors;
  return true;
}

function isValidSichuanWinRecord(record) {
  if (!isPlainObj(record)) return false;
  if (!Number.isInteger(record.seat) || record.seat < 0 || record.seat > 3) return false;
  if (!['self_draw', 'discard_win', 'multi_win', 'rob_gang'].includes(record.kind)) return false;
  if (!Number.isInteger(record.winnerSeat) || record.winnerSeat !== record.seat) return false;
  if (!isValidTileIdInt(record.winTile)) return false;
  if (record.loserSeat !== null && (!Number.isInteger(record.loserSeat) || record.loserSeat < 0 || record.loserSeat > 3)) {
    return false;
  }
  if (!Array.isArray(record.transfers)) return false;
  for (const tr of record.transfers) {
    if (!isPlainObj(tr) || !Number.isInteger(tr.from) || !Number.isInteger(tr.to) || !Number.isInteger(tr.amount)) return false;
  }
  if (!Array.isArray(record.scoreDeltas) || record.scoreDeltas.length !== 4) return false;
  if (!record.scoreDeltas.every((n) => Number.isInteger(n))
    || record.scoreDeltas.reduce((a, b) => a + b, 0) !== 0) return false;
  return isValidSettlementWinner({
    seat: record.seat,
    hand: record.hand,
    melds: record.melds,
    breakdown: record.breakdown,
    totalWon: record.totalWon,
  });
}

function validateSichuanStateFields(raw) {
  if (!isPlainObj(raw.presetOptions) || !['xuezhan', 'xuezhou'].includes(raw.presetOptions.variant)) {
    return false;
  }
  if (!Array.isArray(raw.dingqueSuits) || raw.dingqueSuits.length !== 4) return false;
  if (!raw.dingqueSuits.every((v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 2))) return false;
  if (!Array.isArray(raw.wonSeats) || raw.wonSeats.length !== 4) return false;
  if (!raw.wonSeats.every((v) => typeof v === 'boolean')) return false;
  if (!Array.isArray(raw.sichuanArchivedTiles)) return false;
  if (!raw.sichuanArchivedTiles.every((t) => isValidTileIdInt(t) && t < 27)) return false;
  if (!Array.isArray(raw.sichuanWindRainLogs)) return false;
  for (const log of raw.sichuanWindRainLogs) {
    if (!isPlainObj(log)) return false;
    if (!Number.isInteger(log.seat) || log.seat < 0 || log.seat > 3) return false;
    if (!Array.isArray(log.transfers)) return false;
    for (const tr of log.transfers) {
      if (!isPlainObj(tr) || !Number.isInteger(tr.from) || !Number.isInteger(tr.to)
        || tr.from < 0 || tr.from > 3 || tr.to < 0 || tr.to > 3 || tr.from === tr.to
        || !Number.isInteger(tr.amount) || tr.amount < 0) return false;
    }
  }
  if (!Array.isArray(raw.sichuanWinRecords)) return false;
  if (!raw.sichuanWinRecords.every(isValidSichuanWinRecord)) return false;
  if (!Array.isArray(raw.sichuanAuditLogs)) return false;
  if (!raw.sichuanAuditLogs.every((l) => isPlainObj(l))) return false;
  if (!Array.isArray(raw.sichuanRoundStartScores) || raw.sichuanRoundStartScores.length !== 4) return false;
  if (!raw.sichuanRoundStartScores.every((n) => Number.isInteger(n))) return false;
  for (const s of [0, 1, 2, 3]) {
    const hasRecord = raw.sichuanWinRecords.some((r) => r.seat === s);
    if (raw.wonSeats[s] !== hasRecord) return false;
  }
  if (raw.presetOptions.variant === 'xuezhan') {
    const seen = new Set();
    for (const r of raw.sichuanWinRecords) {
      if (seen.has(r.seat)) return false;
      seen.add(r.seat);
    }
  }
  return true;
}

function isValidSettlementRevealFields(st) {
  if (st.finalHands !== undefined) {
    if (!Array.isArray(st.finalHands) || st.finalHands.length !== 4) return false;
    const seen = new Set();
    for (const entry of st.finalHands) {
      if (!isPlainObj(entry) || !Number.isInteger(entry.seat) || entry.seat < 0 || entry.seat > 3) return false;
      if (seen.has(entry.seat)) return false;
      seen.add(entry.seat);
      if (!Array.isArray(entry.hand) || !entry.hand.every(isValidTileIdInt)) return false;
      if (!Array.isArray(entry.melds) || entry.melds.length > 4) return false;
      for (const m of entry.melds) {
        if (!isValidMeld(m)) return false;
      }
    }
  }
  if (st.playerWaits !== undefined) {
    if (!Array.isArray(st.playerWaits) || !st.playerWaits.every(isValidTileIdInt)) return false;
    if (new Set(st.playerWaits).size !== st.playerWaits.length) return false;
  }
  return true;
}

function validateSichuanRoundOver(raw) {
  ensureSichuanState(raw);
  if (raw.pendingReaction !== null || raw.drawnTile !== null) return false;
  const st = raw.lastSettlement;
  if (!isPlainObj(st)) return false;
  if (!isValidSettlementRevealFields(st)) return false;
  if (!['sichuan_win', 'sichuan_draw'].includes(st.kind)) return false;
  if (st.roundNo !== raw.roundNo || st.dealer !== raw.dealer) return false;
  if (!Number.isInteger(st.nextDealer) || st.nextDealer < 0 || st.nextDealer > 3) return false;
  if (!Array.isArray(st.wins) || !Array.isArray(st.windRainLogs) || !Array.isArray(st.transfers)) return false;
  if (!isPlainObj(st.audit)) return false;
  if (!Array.isArray(st.wins) || st.wins.length !== raw.sichuanWinRecords.length) return false;
  if (!deepEqualJson(st.wins, raw.sichuanWinRecords)) return false;
  if (!deepEqualJson(st.windRainLogs, raw.sichuanWindRainLogs)) return false;
  if (!deepEqualJson(st.archivedTiles, raw.sichuanArchivedTiles)) return false;
  if (!Array.isArray(st.scoreDeltas) || st.scoreDeltas.length !== 4) return false;
  if (!st.scoreDeltas.every((n) => Number.isInteger(n))) return false;
  if (st.scoreDeltas.reduce((a, b) => a + b, 0) !== 0) return false;
  if (!Array.isArray(st.scoresAfter) || !sameIntArray(st.scoresAfter, raw.scores)) return false;
  const expectedNextDealer = st.wins.length > 0 ? st.wins[0].winnerSeat : raw.dealer;
  if (st.nextDealer !== expectedNextDealer) return false;
  if (st.firstWinner !== (st.wins.length > 0 ? st.wins[0].winnerSeat : null)) return false;
  if (st.robbedTile !== null) return false;
  if (st.winTile !== null && !isValidTileIdInt(st.winTile)) return false;
  if (raw.presetOptions.variant === 'xuezhan' && st.wins.length > 0) {
    const remaining = raw.wonSeats.filter((v) => !v).length;
    if (remaining > 1 && raw.wall.length !== 0) return false;
  }

  const transfers = [];
  for (const r of st.wins) for (const tr of r.transfers || []) transfers.push(tr);
  for (const r of st.windRainLogs) for (const tr of r.transfers || []) transfers.push(tr);
  for (const tr of st.audit.transfers || []) transfers.push(tr);
  if (!sameTransfers(st.transfers, transfers)) return false;
  const summed = [0, 0, 0, 0];
  for (const tr of transfers) {
    if (!isPlainObj(tr) || !Number.isInteger(tr.from) || !Number.isInteger(tr.to)
      || tr.from < 0 || tr.from > 3 || tr.to < 0 || tr.to > 3 || tr.from === tr.to
      || !Number.isInteger(tr.amount) || tr.amount < 0) return false;
    summed[tr.from] -= tr.amount;
    summed[tr.to] += tr.amount;
  }
  if (!sameIntArray(st.scoreDeltas, summed)) return false;
  const derived = raw.sichuanRoundStartScores.map((v, s) => raw.scores[s] - v);
  if (!sameIntArray(st.scoreDeltas, derived)) return false;
  return true;
}

function validateRiichiStateFields(raw) {
  if (!isPlainObj(raw.presetOptions) || typeof raw.presetOptions.redFives !== 'boolean') return false;
  for (const key of ['riichiSeats', 'doubleRiichiSeats', 'ippatsuEligible', 'furitenPermanent', 'tempFuriten']) {
    if (!Array.isArray(raw[key]) || raw[key].length !== 4 || !raw[key].every((v) => typeof v === 'boolean')) return false;
  }
  if (!Array.isArray(raw.discardHistoryBySeat) || raw.discardHistoryBySeat.length !== 4) return false;
  for (const list of raw.discardHistoryBySeat) {
    if (!Array.isArray(list) || !list.every(isValidTileIdInt)) return false;
  }
  if (!isPlainObj(raw.deadWall)) return false;
  if (!Array.isArray(raw.deadWall.dora) || raw.deadWall.dora.length !== 5) return false;
  if (!Array.isArray(raw.deadWall.ura) || raw.deadWall.ura.length !== 5) return false;
  if (!Array.isArray(raw.deadWall.rinshan) || raw.deadWall.rinshan.length > 4) return false;
  if (raw.deadWall.pad !== undefined && (!Array.isArray(raw.deadWall.pad) || raw.deadWall.pad.length > 4)) return false;
  for (const list of [raw.deadWall.dora, raw.deadWall.ura, raw.deadWall.rinshan, ...(raw.deadWall.pad ? [raw.deadWall.pad] : [])]) {
    if (!list.every(isValidTileIdInt)) return false;
  }
  if (!Number.isInteger(raw.doraRevealed) || raw.doraRevealed < 1 || raw.doraRevealed > 5) return false;
  if (!Number.isInteger(raw.riichiSticks) || raw.riichiSticks < 0) return false;
  if (raw.riichiDeposits !== undefined) {
    if (!Array.isArray(raw.riichiDeposits) || raw.riichiDeposits.length !== 4) return false;
    if (!raw.riichiDeposits.every((n) => Number.isInteger(n) && n >= 0 && n % riichiCore.RIICHI_STICK_VALUE === 0)) return false;
  }
  // Legacy saves predate the flag: absent is valid, present must be boolean.
  if (raw.drawnTileIsRed !== undefined && typeof raw.drawnTileIsRed !== 'boolean') return false;
  if (raw.pendingRiichi !== null && raw.pendingRiichi !== undefined) {
    if (!isPlainObj(raw.pendingRiichi)) return false;
    if (!Number.isInteger(raw.pendingRiichi.seat) || raw.pendingRiichi.seat < 0 || raw.pendingRiichi.seat > 3) return false;
    if (!isValidTileIdInt(raw.pendingRiichi.tile)) return false;
    if (typeof raw.pendingRiichi.double !== 'boolean') return false;
  }
  if (!isPlainObj(raw.redFives)) return false;
  if (typeof raw.redFives.enabled !== 'boolean') return false;
  for (const key of ['wall', 'deadWall', 'archived']) {
    if (!isPlainObj(raw.redFives[key])) return false;
  }
  for (const key of ['hands', 'rivers', 'melds']) {
    if (!Array.isArray(raw.redFives[key]) || raw.redFives[key].length !== 4) return false;
    if (!raw.redFives[key].every(isPlainObj)) return false;
  }
  if (raw.redFives.wallFlags !== undefined) {
    if (!Array.isArray(raw.redFives.wallFlags) || raw.redFives.wallFlags.length !== raw.wall.length) return false;
    if (!raw.redFives.wallFlags.every((v) => typeof v === 'boolean')) return false;
    for (const tile of riichiCore.RED_FIVE_TILES) {
      let flagged = 0;
      for (let i = 0; i < raw.wall.length; i += 1) {
        if (raw.redFives.wallFlags[i] && !riichiCore.RED_FIVE_TILES.includes(raw.wall[i])) return false;
        if (raw.redFives.wallFlags[i] && raw.wall[i] === tile) flagged += 1;
      }
      if (flagged !== (raw.redFives.wall[tile] || 0)) return false;
    }
  }
  if (raw.redFives.rinshanFlags !== undefined) {
    if (!Array.isArray(raw.redFives.rinshanFlags) || raw.redFives.rinshanFlags.length !== raw.deadWall.rinshan.length) return false;
    if (!raw.redFives.rinshanFlags.every((v) => typeof v === 'boolean')) return false;
    for (const tile of riichiCore.RED_FIVE_TILES) {
      let flagged = 0;
      for (let i = 0; i < raw.deadWall.rinshan.length; i += 1) {
        if (raw.redFives.rinshanFlags[i] && !riichiCore.RED_FIVE_TILES.includes(raw.deadWall.rinshan[i])) return false;
        if (raw.redFives.rinshanFlags[i] && raw.deadWall.rinshan[i] === tile) flagged += 1;
      }
      if (flagged > (raw.redFives.deadWall[tile] || 0)) return false;
    }
  }
  try {
    riichiCore.assertRedFiveConservation(raw);
  } catch (_) {
    return false;
  }
  return true;
}

function validateRiichiRoundOver(raw) {
  ensureRiichiState(raw);
  if (raw.pendingReaction !== null || raw.drawnTile !== null) return false;
  const st = raw.lastSettlement;
  if (!isPlainObj(st) || st.variant !== 'riichi') return false;
  if (!isValidSettlementRevealFields(st)) return false;
  if (!['draw', 'self_draw', 'discard_win', 'multi_win', 'rob_gang'].includes(st.kind)) return false;
  if (st.roundNo !== raw.roundNo || st.dealer !== raw.dealer) return false;
  if (!Number.isInteger(st.nextDealer) || st.nextDealer < 0 || st.nextDealer > 3) return false;
  if (!Array.isArray(st.transfers) || !Array.isArray(st.scoreDeltas) || st.scoreDeltas.length !== 4) return false;
  if (!st.scoreDeltas.every((n) => Number.isInteger(n))) return false;
  if (!Array.isArray(st.scoresBefore) || st.scoresBefore.length !== 4) return false;
  if (!Array.isArray(st.scoresAfter) || !sameIntArray(st.scoresAfter, raw.scores)) return false;
  const derived = st.scoresBefore.map((v, s) => raw.scores[s] - v);
  if (!sameIntArray(st.scoreDeltas, derived)) return false;
  if (!Number.isInteger(st.potPaid) || st.potPaid < 0) return false;
  const deposits = Array.isArray(st.riichiDeposits) && st.riichiDeposits.length === 4
    ? st.riichiDeposits
    : [0, 0, 0, 0];
  if (!deposits.every((n) => Number.isInteger(n) && n >= 0)) return false;
  for (const tr of st.transfers) {
    if (!isPlainObj(tr) || !Number.isInteger(tr.from) || tr.from < 0 || tr.from > 3
      || !Number.isInteger(tr.to) || tr.to < 0 || tr.to > 3 || tr.from === tr.to
      || !Number.isInteger(tr.amount) || tr.amount < 0) return false;
  }
  const preset = resolvePreset(raw);
  const transferNet = [0, 0, 0, 0];
  for (const tr of st.transfers) {
    transferNet[tr.from] -= tr.amount;
    transferNet[tr.to] += tr.amount;
  }
  if (st.kind === 'draw') {
    if (!Array.isArray(st.winners) || st.winners.length !== 0) return false;
    if (!isPlainObj(st.riichiDraw)) return false;
    if (!Array.isArray(st.riichiDraw.tenpai) || !Array.isArray(st.riichiDraw.noten)) return false;
    if (!st.riichiDraw.tenpai.every((r) => isPlainObj(r) && Number.isInteger(r.seat) && r.seat >= 0 && r.seat <= 3)) return false;
    if (!st.riichiDraw.noten.every((s) => Number.isInteger(s) && s >= 0 && s <= 3)) return false;
    const tenpaiSeats = new Set(st.riichiDraw.tenpai.map((r) => r.seat));
    const notenSeats = new Set(st.riichiDraw.noten);
    if (tenpaiSeats.size !== st.riichiDraw.tenpai.length || notenSeats.size !== st.riichiDraw.noten.length) return false;
    if (tenpaiSeats.size + notenSeats.size !== 4) return false;
    for (const s of notenSeats) if (tenpaiSeats.has(s)) return false;
    const dealerTenpai = tenpaiSeats.has(raw.dealer);
    const expected = dealerTenpai ? raw.dealer : nextSeat(raw.dealer);
    if (st.nextDealer !== expected) return false;
    for (let s = 0; s < 4; s += 1) {
      if (raw.hands[s].length + raw.melds[s].length * 3 !== 13) return false;
    }
    const expectedDrawTransfers = [];
    if (tenpaiSeats.size > 0 && tenpaiSeats.size < 4) {
      const perPair = 3000 / (notenSeats.size * tenpaiSeats.size);
      for (const payer of st.riichiDraw.noten) {
        for (const winner of st.riichiDraw.tenpai) {
          expectedDrawTransfers.push({ from: payer, to: winner.seat, amount: perPair });
        }
      }
    }
    if (!sameTransfers(st.transfers, expectedDrawTransfers)) return false;
    const expectedScores = st.scoresBefore.map((v, s) => v + transferNet[s] - deposits[s] + (st.potPaid > 0 && st.potSeat === s ? st.potPaid : 0));
    if (!sameIntArray(expectedScores, raw.scores)) return false;
  } else {
    if (!Array.isArray(st.winners) || st.winners.length === 0) return false;
    for (const w of st.winners) {
      if (!isValidSettlementWinner(w)) return false;
    }
    const winnerSeats = new Set(st.winners.map((w) => w.seat));
    if (winnerSeats.size !== st.winners.length) return false;
    const expected = winnerSeats.has(raw.dealer) ? raw.dealer : nextSeat(raw.dealer);
    if (st.nextDealer !== expected) return false;
    let expectedPayout;
    if (st.kind === 'self_draw') {
      if (st.winners.length !== 1 || st.loserSeat !== null) return false;
      expectedPayout = preset.settlement.selfDraw({
        winnerSeat: st.winners[0].seat,
        dealer: raw.dealer,
        breakdown: st.winners[0].breakdown,
        state: raw,
      });
    } else {
      if (!Number.isInteger(st.loserSeat) || st.loserSeat < 0 || st.loserSeat > 3) return false;
      if (winnerSeats.has(st.loserSeat)) return false;
      if (st.kind === 'discard_win' && st.winners.length !== 1) return false;
      if (st.kind === 'multi_win' && st.winners.length < 2) return false;
      if (st.kind === 'rob_gang' && st.robbedTile !== st.winTile) return false;
      expectedPayout = preset.settlement.discardWin({
        loserSeat: st.loserSeat,
        dealer: raw.dealer,
        winners: st.winners,
        isRobGang: st.kind === 'rob_gang',
        state: raw,
      });
    }
    if (!sameTransfers(st.transfers, expectedPayout.transfers)) return false;
    const potReceiver = st.potPaid > 0 ? (Number.isInteger(st.potSeat) ? st.potSeat : st.winners[0].seat) : null;
    const expectedScores = st.scoresBefore.map((v, s) => v + transferNet[s] - deposits[s] + (potReceiver === s ? st.potPaid : 0));
    if (!sameIntArray(expectedScores, raw.scores)) return false;
  }
  try {
    assertTileConservation(raw);
  } catch (_) {
    return false;
  }
  return true;
}

function validateRoundState(raw) {
  if (!isPlainObj(raw)) return false;
  if (raw.v !== MAHJONG_STATE_VERSION) return false;
  if (raw.presetId !== undefined && typeof raw.presetId !== 'string') return false;
  const presetId = raw.presetId || DEFAULT_PRESET_ID;
  if (!isPresetReady(presetId)) return false;
  let preset;
  try {
    preset = getLoadedPreset(presetId);
  } catch (_) {
    return false;
  }
  const withFlowers = Boolean(preset.deck?.withFlowers || preset.deck?.hasFlowers);
  const isSichuanPreset = preset.id === 'sichuan';
  const isRiichiPreset = preset.id === 'riichi';
  if (isSichuanPreset && raw.presetOptions === undefined) {
    raw.presetOptions = { variant: 'xuezhan' };
  }
  if (isRiichiPreset && raw.presetOptions === undefined) {
    raw.presetOptions = { redFives: true };
  }
  if (!Array.isArray(raw.wall) || !Array.isArray(raw.hands) || raw.hands.length !== 4) return false;
  if (!Array.isArray(raw.melds) || raw.melds.length !== 4) return false;
  if (!Array.isArray(raw.discards)) return false;
  if (isSichuanPreset && !validateSichuanStateFields(raw)) return false;
  if (isRiichiPreset && !validateRiichiStateFields(raw)) return false;
  if (!isSichuanPreset && !isRiichiPreset && raw.presetOptions !== undefined && raw.presetOptions !== null) return false;
  if (raw.matchFormat !== undefined && !match.isValidMatchFormat(raw.matchFormat)) return false;
  if (
    raw.matchProgress !== undefined &&
    !match.isValidMatchProgress(raw.matchProgress, {
      matchFormat: raw.matchFormat || DEFAULT_MATCH_FORMAT,
    })
  ) {
    return false;
  }
  if (!Number.isInteger(raw.seed) || raw.seed < 0) return false;
  if (!Number.isInteger(raw.roundNo) || raw.roundNo < 1) return false;
  if (!['playing', 'awaiting_reaction', 'awaiting_dingque', 'round_over'].includes(raw.phase)) return false;
  if (!Number.isInteger(raw.dealer) || raw.dealer < 0 || raw.dealer > 3) return false;
  if (!Number.isInteger(raw.currentTurn) || raw.currentTurn < 0 || raw.currentTurn > 3) return false;
  if (!Number.isInteger(raw.discardSeq) || raw.discardSeq < 0) return false;

  // Scores (zero-sum integers totaling preset.initialScore * 4), stats, settings, turnFlags
  if (
    !Array.isArray(raw.scores) ||
    raw.scores.length !== 4 ||
    !raw.scores.every((n) => Number.isInteger(n))
  ) {
    return false;
  }
  const scoreSum = raw.scores.reduce((a, b) => a + b, 0);
  if (isRiichiPreset) {
    if (scoreSum + (raw.riichiSticks || 0) * riichiCore.RIICHI_STICK_VALUE !== preset.initialScore * 4) return false;
  } else if (scoreSum !== preset.initialScore * 4) {
    return false;
  }
  if (!isPlainObj(raw.stats)) return false;
  for (const k of ['played', 'playerWins', 'selfDraws', 'multiWins', 'draws']) {
    if (!Number.isInteger(raw.stats[k]) || raw.stats[k] < 0) return false;
  }
  if (
    raw.stats.playerSelfDraws !== undefined &&
    (!Number.isInteger(raw.stats.playerSelfDraws) || raw.stats.playerSelfDraws < 0)
  ) {
    return false;
  }
  if (!isPlainObj(raw.settings)) return false;
  if (!['fast', 'normal', 'slow'].includes(raw.settings.aiSpeed)) return false;
  if (typeof raw.settings.showTenpaiHint !== 'boolean') return false;
  if (raw.settings.showAdvisor !== undefined && typeof raw.settings.showAdvisor !== 'boolean') return false;
  if (!isPlainObj(raw.turnFlags)) return false;
  if (typeof raw.turnFlags.afterGang !== 'boolean' || typeof raw.turnFlags.lastDrawWasWallEmpty !== 'boolean') {
    return false;
  }
  if (raw.turnFlags.afterFlower !== undefined && typeof raw.turnFlags.afterFlower !== 'boolean') return false;

  // Flowers are a separate, fully public zone. New guobiao saves always carry
  // 4 arrays; legacy hometown v1 states may omit them entirely.
  if (raw.flowers !== undefined) {
    if (!Array.isArray(raw.flowers) || raw.flowers.length !== 4) return false;
    for (let s = 0; s < 4; s += 1) {
      if (!Array.isArray(raw.flowers[s])) return false;
      if (!raw.flowers[s].every((t) => isFlowerTile(t))) return false;
      if (!withFlowers && raw.flowers[s].length > 0) return false;
    }
  } else if (withFlowers) {
    return false;
  }

  // Wall, hands, melds, discards structure
  if (!Array.isArray(raw.wall) || !Array.isArray(raw.hands) || raw.hands.length !== 4) return false;
  if (!raw.wall.every((t) => isValidTileForPreset(preset, t))) return false;
  if (!Array.isArray(raw.melds) || raw.melds.length !== 4) return false;
  if (!Array.isArray(raw.discards)) return false;
  if (raw.discardSeq < raw.discards.length) return false;
  let prevSeq = 0;
  for (const d of raw.discards) {
    if (
      !isPlainObj(d) ||
      !Number.isInteger(d.seat) ||
      d.seat < 0 ||
      d.seat > 3 ||
      !isValidTileForPreset(preset, d.tile) ||
      !Number.isInteger(d.seq) ||
      d.seq <= prevSeq ||
      d.seq > raw.discardSeq ||
      (d.red !== undefined && typeof d.red !== 'boolean')
    ) {
      return false;
    }
    prevSeq = d.seq;
  }

  for (let s = 0; s < 4; s += 1) {
    if (!Array.isArray(raw.hands[s]) || !Array.isArray(raw.melds[s])) return false;
    if (!raw.hands[s].every((t) => isValidTileForPreset(preset, t))) return false;
    if (raw.melds[s].length > 4) return false;
    for (const m of raw.melds[s]) {
      if (!isValidMeld(m)) return false;
      if (!m.tiles.every((t) => isValidTileForPreset(preset, t))) return false;
    }
  }

  // Phase-specific hand size, drawnTile, turnFlags, pendingReaction & lastSettlement invariants
  if (raw.phase === 'awaiting_dingque') {
    if (!isSichuanPreset) return false;
    if (raw.pendingReaction !== null || raw.lastSettlement !== null) return false;
    if (raw.currentTurn !== raw.dealer) return false;
    for (let s = 0; s < 4; s += 1) {
      const effective = raw.hands[s].length + raw.melds[s].length * 3;
      if (effective !== (s === raw.dealer ? 14 : 13)) return false;
    }
    if (raw.drawnTile !== null && !raw.hands[raw.dealer].includes(raw.drawnTile)) return false;
    if (raw.dingqueSuits.every((v) => Number.isInteger(v))) return false;
    if (raw.wonSeats.some(Boolean)) return false;
    if (raw.sichuanWinRecords.length > 0 || raw.sichuanArchivedTiles.length > 0) return false;
  } else if (raw.phase === 'playing') {
    if (raw.pendingReaction !== null) return false;
    if (raw.lastSettlement !== null) return false;
    if (isSichuanPreset) {
      if (!raw.dingqueSuits.every((v) => Number.isInteger(v))) return false;
      if (raw.presetOptions.variant === 'xuezhan' && raw.wonSeats[raw.currentTurn]) return false;
    }
    for (let s = 0; s < 4; s += 1) {
      const effective = raw.hands[s].length + raw.melds[s].length * 3;
      const expected = s === raw.currentTurn ? 14 : 13;
      if (effective !== expected) return false;
    }
    if (raw.drawnTile !== null) {
      if (!isValidTileForPreset(preset, raw.drawnTile) || !raw.hands[raw.currentTurn].includes(raw.drawnTile)) {
        return false;
      }
      if (raw.turnFlags.lastDrawWasWallEmpty !== (raw.wall.length === 0)) return false;
      if (raw.turnFlags.afterGang && !hasAnyGangMeld(raw.melds[raw.currentTurn])) return false;
    } else {
      // After pong/chi (no draw): every turn flag must be false, and a riichi
      // seat can never claim pong/chi so it must always hold a drawnTile.
      if (isRiichiPreset && raw.riichiSeats?.[raw.currentTurn]) return false;
      if (raw.turnFlags.afterGang || raw.turnFlags.afterFlower || raw.turnFlags.lastDrawWasWallEmpty) return false;
    }
  } else if (raw.phase === 'awaiting_reaction') {
    if (raw.drawnTile !== null) return false;
    if (raw.lastSettlement !== null) return false;
    if (!isPlainObj(raw.pendingReaction)) return false;
    const rx = raw.pendingReaction;
    if (!['discard', 'rob_gang'].includes(rx.kind)) return false;
    if (!Number.isInteger(rx.sourceSeat) || rx.sourceSeat < 0 || rx.sourceSeat > 3) return false;
    if (!isValidTileForPreset(preset, rx.tile)) return false;
    if (!isPlainObj(rx.optionsBySeat) || Object.keys(rx.optionsBySeat).length === 0) return false;
    if (!isPlainObj(rx.choicesBySeat)) return false;
    if (typeof rx.remainingMs !== 'number' || !Number.isFinite(rx.remainingMs) || rx.remainingMs < 0) {
      return false;
    }
    for (let s = 0; s < 4; s += 1) {
      const effective = raw.hands[s].length + raw.melds[s].length * 3;
      if (effective !== 13) return false;
    }

    // Verify source context and turnFlags match reaction kind
    if (rx.kind === 'discard') {
      if (raw.turnFlags.afterGang || raw.turnFlags.lastDrawWasWallEmpty) return false;
      if (raw.discards.length === 0) return false;
      const lastDiscard = raw.discards[raw.discards.length - 1];
      if (lastDiscard.seat !== rx.sourceSeat || lastDiscard.tile !== rx.tile) return false;
    } else {
      // rob_gang: sourceSeat must have an existing pong meld for rx.tile and wall must not be empty
      if (raw.wall.length === 0) return false;
      if (raw.turnFlags.lastDrawWasWallEmpty) return false;
      if (raw.turnFlags.afterGang && !hasAnyGangMeld(raw.melds[rx.sourceSeat])) return false;
      const hasPong = raw.melds[rx.sourceSeat].some((m) => m.type === 'pong' && m.tiles[0] === rx.tile);
      if (!hasPong) return false;
    }

    // Recompute optionsBySeat from actual hands/melds/wall so forged options cannot slip through
    const expectedOpts =
      rx.kind === 'discard'
        ? computeDiscardReactionOptions(raw, rx.sourceSeat, rx.tile)
        : computeRobGangReactionOptions(raw, rx.sourceSeat, rx.tile);
    const expectedKeys = Object.keys(expectedOpts).sort();
    const actualKeys = Object.keys(rx.optionsBySeat).sort();
    if (expectedKeys.length === 0 || expectedKeys.length !== actualKeys.length) return false;
    for (let i = 0; i < expectedKeys.length; i += 1) {
      if (actualKeys[i] !== expectedKeys[i]) return false;
      const k = expectedKeys[i];
      const opt = rx.optionsBySeat[k];
      const exp = expectedOpts[k];
      if (!isPlainObj(opt)) return false;
      if (
        opt.canHu !== exp.canHu ||
        opt.canMingGang !== exp.canMingGang ||
        opt.canPong !== exp.canPong ||
        opt.canChi !== exp.canChi ||
        !isSameChiCombos(opt.chiCombos, exp.chiCombos)
      ) {
        return false;
      }
    }

    // Validate every recorded choice in choicesBySeat against recomputed options
    const choiceKeys = Object.keys(rx.choicesBySeat);
    if (choiceKeys.length >= expectedKeys.length) return false; // Already fully decided should not be awaiting_reaction
    for (const k of choiceKeys) {
      if (!expectedOpts[k]) return false;
      const choice = rx.choicesBySeat[k];
      if (!isPlainObj(choice) || typeof choice.action !== 'string') return false;
      const exp = expectedOpts[k];
      if (choice.action === 'pass') {
        continue;
      } else if (choice.action === 'hu') {
        if (!exp.canHu) return false;
      } else if (choice.action === 'ming_gang') {
        if (!exp.canMingGang) return false;
      } else if (choice.action === 'pong') {
        if (!exp.canPong) return false;
      } else if (choice.action === 'chi') {
        if (!exp.canChi || !Array.isArray(choice.combo) || choice.combo.length !== 2) return false;
        if (!choice.combo.every(isValidTileIdInt)) return false;
        const sortedCombo = sortTiles(choice.combo);
        const match = exp.chiCombos.some((c) => c[0] === sortedCombo[0] && c[1] === sortedCombo[1]);
        if (!match) return false;
      } else {
        return false;
      }
    }
  } else if (raw.phase === 'round_over') {
    if (isSichuanPreset) {
      const ok = validateSichuanRoundOver(raw);
      if (!ok) return false;
      try {
        assertTileConservation(raw);
        return true;
      } catch (_) {
        return false;
      }
    }
    if (isRiichiPreset) {
      return validateRiichiRoundOver(raw);
    }
    if (raw.pendingReaction !== null) return false;
    if (raw.drawnTile !== null) return false;
    const st = raw.lastSettlement;
    if (!isPlainObj(st)) return false;
    if (!isValidSettlementRevealFields(st)) return false;
    if (!['draw', 'self_draw', 'discard_win', 'multi_win', 'rob_gang'].includes(st.kind)) return false;
    if (st.roundNo !== raw.roundNo) return false;
    if (st.dealer !== raw.dealer) return false;
    if (!Number.isInteger(st.nextDealer) || st.nextDealer < 0 || st.nextDealer > 3) return false;
    if (!Array.isArray(st.winners)) return false;
    if (!Array.isArray(st.transfers)) return false;
    if (!Array.isArray(st.scoreDeltas) || st.scoreDeltas.length !== 4) return false;
    if (!st.scoreDeltas.every((n) => Number.isInteger(n))) return false;
    if (st.scoreDeltas.reduce((a, b) => a + b, 0) !== 0) return false;
    if (!Array.isArray(st.scoresAfter) || st.scoresAfter.length !== 4) return false;
    if (!st.scoresAfter.every((n, i) => Number.isInteger(n) && n === raw.scores[i])) {
      return false;
    }

    for (const tr of st.transfers) {
      if (
        !isPlainObj(tr) ||
        !Number.isInteger(tr.from) ||
        tr.from < 0 ||
        tr.from > 3 ||
        !Number.isInteger(tr.to) ||
        tr.to < 0 ||
        tr.to > 3 ||
        tr.from === tr.to ||
        !Number.isInteger(tr.amount) ||
        tr.amount < 0
      ) {
        return false;
      }
    }

    const winnerSeatSet = new Set();
    for (const w of st.winners) {
      if (!isValidSettlementWinner(w)) return false;
      if (winnerSeatSet.has(w.seat)) return false;
      winnerSeatSet.add(w.seat);
    }

    // Derive exact nextDealer from kind/dealer/winners (RULES.md §4.4)
    const expectedNextDealer =
      st.kind === 'draw'
        ? raw.dealer
        : winnerSeatSet.has(raw.dealer)
          ? raw.dealer
          : nextSeat(raw.dealer);
    if (st.nextDealer !== expectedNextDealer) return false;

    if (st.kind === 'draw') {
      if (st.winners.length !== 0 || st.transfers.length !== 0) return false;
      if (st.loserSeat !== null || st.winTile !== null || st.robbedTile !== null) return false;
      if (!st.scoreDeltas.every((d) => d === 0)) return false;
      if (raw.wall.length !== 0) return false;
      if (raw.turnFlags.afterGang || raw.turnFlags.lastDrawWasWallEmpty) return false;
      for (let s = 0; s < 4; s += 1) {
        if (raw.hands[s].length + raw.melds[s].length * 3 !== 13) return false;
      }
    } else if (st.kind === 'self_draw') {
      if (st.winners.length !== 1 || st.transfers.length !== 3) return false;
      if (st.loserSeat !== null || st.robbedTile !== null) return false;
      if (!isValidTileIdInt(st.winTile)) return false;
      const w = st.winners[0];
      const wSeat = w.seat;
      if (wSeat !== raw.currentTurn) return false;
      if (!raw.hands[wSeat].includes(st.winTile)) return false;
      if (raw.turnFlags.lastDrawWasWallEmpty !== (raw.wall.length === 0)) return false;
      if (raw.turnFlags.afterGang && !hasAnyGangMeld(raw.melds[wSeat])) return false;
      for (let s = 0; s < 4; s += 1) {
        const expected = s === wSeat ? 14 : 13;
        if (raw.hands[s].length + raw.melds[s].length * 3 !== expected) return false;
      }

      // Cross-check winner hand/melds and recompute breakdown, transfers, and scoreDeltas
      if (!sameIntArray(w.hand, sortTiles(raw.hands[wSeat]))) return false;
      if (!sameMelds(w.melds, raw.melds[wSeat])) return false;

      const afterFlower = Boolean(raw.turnFlags.afterFlower);
      const isGangFlower = Boolean(raw.turnFlags.afterGang) && !afterFlower;
      const isLastDraw = Boolean(raw.turnFlags.lastDrawWasWallEmpty) && !isGangFlower && !afterFlower;
      const expectedBd = preset.scoring.scoreWin({
        handTiles: raw.hands[wSeat],
        melds: raw.melds[wSeat],
        isSelfDraw: true,
        isGangFlower,
        isRobGang: false,
        isSeaBottom: isLastDraw,
        isLastDraw,
        isAfterFlower: afterFlower,
        winTile: st.winTile,
        seat: wSeat,
        dealer: raw.dealer,
        matchProgress: raw.matchProgress,
        windRound: Number.isInteger(st.roundWind) ? st.roundWind : Number.isInteger(st.windRound) ? st.windRound : (raw.matchProgress?.windRound || 0),
        flowers: raw.flowers?.[wSeat] || [],
        visibleCounts: buildVisibleCounts(raw),
        isWinnerDealer: wSeat === raw.dealer,
        isPayerDealer: false,
      });
      if (!expectedBd || JSON.stringify(w.breakdown) !== JSON.stringify(expectedBd)) return false;

      const expectedPayout = preset.settlement.selfDraw({
        winnerSeat: wSeat,
        dealer: raw.dealer,
        breakdown: expectedBd,
        state: raw,
      });
      const expectedDeltas = expectedPayout.scoreDeltas;
      const expectedTransfers = expectedPayout.transfers;
      const expectedWon = expectedTransfers
        .filter((t) => t.to === wSeat)
        .reduce((sum, t) => sum + t.amount, 0);
      if (w.totalWon !== expectedWon) return false;
      if (!sameIntArray(st.scoreDeltas, expectedDeltas)) return false;
      if (!sameTransfers(st.transfers, expectedTransfers)) return false;
    } else {
      // discard_win | multi_win | rob_gang
      if (!Number.isInteger(st.loserSeat) || st.loserSeat < 0 || st.loserSeat > 3) return false;
      if (!isValidTileIdInt(st.winTile)) return false;
      if (winnerSeatSet.has(st.loserSeat)) return false;
      if (st.kind === 'discard_win') {
        if (st.winners.length !== 1 || st.robbedTile !== null) return false;
      } else if (st.kind === 'multi_win') {
        if (st.winners.length < 2 || st.winners.length > 3 || st.robbedTile !== null) return false;
      } else {
        // rob_gang
        if (st.winners.length < 1 || st.winners.length > 3 || st.robbedTile !== st.winTile) return false;
        if (raw.wall.length === 0) return false;
        if (raw.turnFlags.lastDrawWasWallEmpty) return false;
        if (raw.turnFlags.afterGang && !hasAnyGangMeld(raw.melds[st.loserSeat])) return false;
        const hasPong = raw.melds[st.loserSeat].some((m) => m.type === 'pong' && m.tiles[0] === st.winTile);
        if (!hasPong) return false;
      }
      if (st.kind !== 'rob_gang') {
        if (raw.turnFlags.afterGang || raw.turnFlags.lastDrawWasWallEmpty) return false;
        if (raw.discards.length === 0) return false;
        const lastDiscard = raw.discards[raw.discards.length - 1];
        if (lastDiscard.seat !== st.loserSeat || lastDiscard.tile !== st.winTile) return false;
      }
      if (st.transfers.length === 0) return false;
      for (let s = 0; s < 4; s += 1) {
        if (raw.hands[s].length + raw.melds[s].length * 3 !== 13) return false;
      }

      // Winners must be ordered counter-clockwise from loserSeat and match recomputed scoreWin
      const expectedOrder = st.winners
        .map((w) => w.seat)
        .sort((a, b) => ((a - st.loserSeat + 4) % 4) - ((b - st.loserSeat + 4) % 4));
      if (!sameIntArray(st.winners.map((w) => w.seat), expectedOrder)) return false;

      const isPayerDealer = st.loserSeat === raw.dealer;
      const isLastDiscard = st.kind !== 'rob_gang' && raw.wall.length === 0;
      const visibleCounts = buildVisibleCounts(raw, { excludeLastDiscard: st.kind !== 'rob_gang' });
      const expectedWinners = [];
      for (const w of st.winners) {
        const fullHand = sortTiles([...raw.hands[w.seat], st.winTile]);
        if (!sameIntArray(w.hand, fullHand)) return false;
        if (!sameMelds(w.melds, raw.melds[w.seat])) return false;
        const expectedBd = preset.scoring.scoreWin({
          handTiles: fullHand,
          melds: raw.melds[w.seat],
          isSelfDraw: false,
          isGangFlower: false,
          isRobGang: st.kind === 'rob_gang',
          isSeaBottom: false,
          isLastDiscard,
          winTile: st.winTile,
          seat: w.seat,
          dealer: raw.dealer,
          matchProgress: raw.matchProgress,
          windRound: Number.isInteger(st.roundWind) ? st.roundWind : Number.isInteger(st.windRound) ? st.windRound : (raw.matchProgress?.windRound || 0),
          flowers: raw.flowers?.[w.seat] || [],
          visibleCounts,
          isWinnerDealer: w.seat === raw.dealer,
          isPayerDealer,
        });
        if (!expectedBd || JSON.stringify(w.breakdown) !== JSON.stringify(expectedBd)) return false;
        expectedWinners.push({ seat: w.seat, breakdown: expectedBd });
      }
      const expectedPayout = preset.settlement.discardWin({
        loserSeat: st.loserSeat,
        dealer: raw.dealer,
        winners: expectedWinners,
        isRobGang: st.kind === 'rob_gang',
        state: raw,
      });
      const expectedDeltas = expectedPayout.scoreDeltas;
      const expectedTransfers = expectedPayout.transfers;
      for (const w of st.winners) {
        const expectedWon = expectedTransfers
          .filter((t) => t.to === w.seat)
          .reduce((sum, t) => sum + t.amount, 0);
        if (w.totalWon !== expectedWon) return false;
      }
      if (!sameIntArray(st.scoreDeltas, expectedDeltas)) return false;
      if (!sameTransfers(st.transfers, expectedTransfers)) return false;
    }
  }

  try {
    assertTileConservation(raw);
    return true;
  } catch (_) {
    return false;
  }
}

// ============================================================================
// Independent per-mode save container (v2): { v:2, activeKey, slots }
// ============================================================================

const SAVE_MIRROR_KEYS = [
  'presetId',
  'presetOptions',
  'matchFormat',
  'matchProgress',
  'seed',
  'roundNo',
  'dealer',
  'scores',
  'stats',
  'settings',
  'phase',
  'wall',
  'hands',
  'flowers',
  'melds',
  'discards',
  'discardSeq',
  'currentTurn',
  'drawnTile',
  'turnFlags',
  'pendingReaction',
  'lastSettlement',
  'dingqueSuits',
  'wonSeats',
  'sichuanArchivedTiles',
  'sichuanWindRainLogs',
  'sichuanWinRecords',
  'sichuanAuditLogs',
  'sichuanRoundStartScores',
  'deadWall',
  'doraRevealed',
  'liveWallStart',
  'riichiSticks',
  'riichiSeats',
  'doubleRiichiSeats',
  'ippatsuEligible',
  'furitenPermanent',
  'tempFuriten',
  'discardHistoryBySeat',
  'redFives',
  'pendingRiichi',
  'riichiDeposits',
  'roundStartSnapshot',
];

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function deepEqualJson(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqualJson(a[i], b[i])) return false;
    }
    return true;
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!deepEqualJson(a[key], b[key])) return false;
  }
  return true;
}

/**
 * `sichuan` adds the variant dimension so 血战/血流 never share a slot:
 *   sichuan:xuezhan:endless, sichuan:xuezhou:east, ...
 * Legacy presets keep `preset:format`. The helper accepts either
 * `getSaveSlotKey(id, format, options)` or `getSaveSlotKey(id, variant, format)`
 * to stay friendly to callers/tests.
 */
export function getSaveSlotKey(
  presetId = DEFAULT_PRESET_ID,
  matchFormat = DEFAULT_MATCH_FORMAT,
  presetOptions = null,
) {
  const id = presetId || DEFAULT_PRESET_ID;
  let format = matchFormat || DEFAULT_MATCH_FORMAT;
  let options = presetOptions;
  if (id === 'sichuan') {
    if (
      (format === 'xuezhan' || format === 'xuezhou') &&
      match.isValidMatchFormat(presetOptions)
    ) {
      options = { variant: format };
      format = presetOptions;
    }
    const variant = normalizePresetOptions('sichuan', options)?.variant || 'xuezhan';
    return `sichuan:${variant}:${format}`;
  }
  if (id === 'riichi') {
    const redFives = normalizePresetOptions('riichi', options)?.redFives !== false;
    return redFives ? `riichi:${format}` : `riichi:nored:${format}`;
  }
  return `${id}:${format}`;
}

function cloneSlots(slots) {
  const out = {};
  for (const [key, value] of Object.entries(slots || {})) {
    out[key] = cloneJson(value);
  }
  return out;
}

function stateDefaults(state) {
  const next = cloneJson(state);
  if (!next.presetId) next.presetId = DEFAULT_PRESET_ID;
  if (next.presetId === 'sichuan') {
    next.presetOptions = normalizePresetOptions('sichuan', next.presetOptions);
    if (!Array.isArray(next.dingqueSuits) || next.dingqueSuits.length !== 4) next.dingqueSuits = [null, null, null, null];
    if (!Array.isArray(next.wonSeats) || next.wonSeats.length !== 4) next.wonSeats = [false, false, false, false];
    if (!Array.isArray(next.sichuanArchivedTiles)) next.sichuanArchivedTiles = [];
    if (!Array.isArray(next.sichuanWindRainLogs)) next.sichuanWindRainLogs = [];
    if (!Array.isArray(next.sichuanWinRecords)) next.sichuanWinRecords = [];
    if (!Array.isArray(next.sichuanAuditLogs)) next.sichuanAuditLogs = [];
    if (!Array.isArray(next.sichuanRoundStartScores) || next.sichuanRoundStartScores.length !== 4) {
      next.sichuanRoundStartScores = next.scores.slice();
    }
  }
  if (next.presetId === 'riichi') {
    next.presetOptions = normalizePresetOptions('riichi', next.presetOptions);
    for (const key of ['riichiSeats', 'doubleRiichiSeats', 'ippatsuEligible', 'furitenPermanent', 'tempFuriten']) {
      if (!Array.isArray(next[key]) || next[key].length !== 4) next[key] = [false, false, false, false];
    }
    if (!Array.isArray(next.discardHistoryBySeat) || next.discardHistoryBySeat.length !== 4) {
      next.discardHistoryBySeat = [[], [], [], []];
    }
    if (!next.deadWall || typeof next.deadWall !== 'object') {
      next.deadWall = { dora: [], ura: [], rinshan: [] };
    }
    if (!next.redFives) next.redFives = riichiCore.createRedFives(next.presetOptions.redFives !== false);
    if (!Number.isInteger(next.doraRevealed)) next.doraRevealed = 1;
    if (!Number.isInteger(next.riichiSticks)) next.riichiSticks = 0;
    if (next.pendingRiichi === undefined) next.pendingRiichi = null;
  }
  if (!Array.isArray(next.flowers) || next.flowers.length !== 4) next.flowers = emptyFlowers();
  if (!next.turnFlags || typeof next.turnFlags !== 'object') {
    next.turnFlags = { afterGang: false, afterFlower: false, lastDrawWasWallEmpty: false };
  }
  if (typeof next.turnFlags.afterFlower !== 'boolean') next.turnFlags.afterFlower = false;
  if (!match.isValidMatchFormat(next.matchFormat)) next.matchFormat = DEFAULT_MATCH_FORMAT;
  if (
    !match.isValidMatchProgress(next.matchProgress, { matchFormat: next.matchFormat })
  ) {
    next.matchProgress = match.createMatchProgress({
      matchFormat: next.matchFormat,
      dealer: next.dealer,
    });
  }
  return next;
}

function buildContainer(slots, activeState) {
  const state = stateDefaults(activeState);
  if (!isPresetReady(state.presetId)) {
    const err = new Error(`Preset "${state.presetId}" is not ready`);
    err.code = 'PRESET_NOT_READY';
    err.presetId = state.presetId;
    throw err;
  }
  const activeKey = getSaveSlotKey(state.presetId, state.matchFormat, state.presetOptions);
  const readySlots = {};
  for (const [key, slot] of Object.entries(cloneSlots(slots))) {
    if (isPresetReady(slot?.presetId || DEFAULT_PRESET_ID)) readySlots[key] = slot;
  }
  const nextSlots = { ...readySlots, [activeKey]: cloneJson(state) };
  const container = { v: MAHJONG_SAVE_VERSION, activeKey, slots: nextSlots };
  // Flat mirror keeps v1 consumers (storage import/export, legacy tests, and
  // other tooling) able to read roundNo/scores/phase without knowing about slots.
  for (const key of SAVE_MIRROR_KEYS) {
    if (key in state) container[key] = cloneJson(state[key]);
  }
  return container;
}

/** Creates a fresh v2 container holding `state` as its active slot. */
export function createMahjongSaveContainer(state) {
  return buildContainer({}, state);
}

/** Adds/replaces the slot for `state` while leaving every other slot intact. */
export function writeMahjongSaveSlot(container, state) {
  let slots = {};
  if (container && container.v === MAHJONG_SAVE_VERSION) {
    slots = container.slots || {};
  } else if (container && container.v === MAHJONG_STATE_VERSION) {
    // Writing onto a legacy v1 state upgrades it into its own slot first.
    slots = {
      [getSaveSlotKey(container.presetId, container.matchFormat, container.presetOptions)]: cloneJson(container),
    };
  }
  return buildContainer(slots, state);
}

export function getActiveMahjongState(container) {
  if (!container || container.v !== MAHJONG_SAVE_VERSION) return null;
  const active = container.slots?.[container.activeKey];
  if (!active) return null;
  if (!isPresetReady(active.presetId || DEFAULT_PRESET_ID)) return null;
  return cloneJson(active);
}

/**
 * Accepts a legacy v1 round state or a v2 multi-slot container and returns
 * `{ state, container, upgraded }`, or null when anything is corrupted.
 */
export function normalizeMahjongSave(raw) {
  if (!isPlainObj(raw)) return null;

  if (raw.v === MAHJONG_STATE_VERSION) {
    if (!validateRoundState(raw)) return null;
    const state = stateDefaults(raw);
    // LOW-1: legacy round_over states may carry a stale dealerIndex. The
    // authoritative next dealer is lastSettlement.nextDealer.
    if (
      state.phase === 'round_over' &&
      state.lastSettlement &&
      state.matchProgress &&
      !state.matchProgress.finished
    ) {
      state.matchProgress.dealerIndex = state.lastSettlement.nextDealer;
    }
    return {
      state,
      container: createMahjongSaveContainer(state),
      upgraded: true,
    };
  }

  if (raw.v !== MAHJONG_SAVE_VERSION) return null;
  if (!isPlainObj(raw.slots) || typeof raw.activeKey !== 'string' || !raw.activeKey) return null;

  const slots = {};
  for (const [key, slot] of Object.entries(raw.slots)) {
    const presetId = slot?.presetId || DEFAULT_PRESET_ID;
    // Isolate unready-preset slots instead of letting mount treat them as
    // hometown data. If the active slot itself is unready it stays absent and
    // normalize returns null; mount performs the friendly fallback.
    if (!isPresetReady(presetId)) continue;
    // Isolate one corrupt inactive slot instead of discarding the whole
    // multi-mode save. The active slot is still checked below: if it is the
    // broken/mis-keyed one it stays absent and normalize returns null, which
    // matches the unready-preset fallback above.
    if (!validateRoundStateSafe(slot)) continue;
    const matchFormat = match.isValidMatchFormat(slot.matchFormat)
      ? slot.matchFormat
      : DEFAULT_MATCH_FORMAT;
    if (key !== getSaveSlotKey(presetId, matchFormat, slot.presetOptions)) continue;
    slots[key] = cloneJson(slot);
  }
  if (!slots[raw.activeKey]) return null;

  const activeState = stateDefaults(slots[raw.activeKey]);
  if (!validateRoundState(activeState)) return null;

  // Reject forged flat mirrors so imports cannot smuggle inconsistent data.
  for (const key of SAVE_MIRROR_KEYS) {
    if (!(key in raw)) continue;
    if (!deepEqualJson(raw[key], activeState[key])) return null;
  }

  return {
    state: activeState,
    container: buildContainer(slots, activeState),
    upgraded: false,
  };
}

/**
 * Strict validator for both save shapes. v1 receives the original round-state
 * checks; v2 validates every slot, key↔state pairing, active key, and mirror.
 */
export function isValidMahjongSave(raw) {
  try {
    if (raw?.v === MAHJONG_STATE_VERSION) return validateRoundStateSafe(raw);
    if (raw?.v !== MAHJONG_SAVE_VERSION) return false;
    // Strict validator: normalizeMahjongSave now isolates one bad inactive slot
    // for a friendly mount fallback, so imports get their own whole-save gate
    // here. Every slot must be ready, valid, and stored under its canonical key.
    if (!isPlainObj(raw.slots)) return false;
    if (typeof raw.activeKey !== 'string' || !raw.activeKey) return false;
    for (const [key, slot] of Object.entries(raw.slots)) {
      const presetId = slot?.presetId || DEFAULT_PRESET_ID;
      if (!isPresetReady(presetId)) return false;
      if (!validateRoundStateSafe(slot)) return false;
      const matchFormat = match.isValidMatchFormat(slot.matchFormat)
        ? slot.matchFormat
        : DEFAULT_MATCH_FORMAT;
      if (key !== getSaveSlotKey(presetId, matchFormat, slot.presetOptions)) return false;
    }
    if (!raw.slots[raw.activeKey]) return false;
    return normalizeMahjongSave(raw) !== null;
  } catch (_) {
    return false;
  }
}

function validateRoundStateSafe(raw) {
  try {
    return validateRoundState(raw);
  } catch (_) {
    return false;
  }
}

/**
 * Combined public validator: legacy v1 state, v2 container, or the v2 flat
 * mirror used on disk (same object shape as a container) all pass only when
 * their underlying round states are valid.
 */
export function isValidMahjongState(raw) {
  try {
    if (raw?.v === MAHJONG_SAVE_VERSION) return isValidMahjongSave(raw);
    return validateRoundStateSafe(raw);
  } catch (_) {
    return false;
  }
}
