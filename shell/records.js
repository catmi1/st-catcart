/**
 * CatCart personal records & optional global leaderboard data layer.
 *
 * Pure JSON state designed to live under `storageRoot.records`, plus legacy
 * save migration, playtime clamping, mahjong highlight archiving, and
 * timeout-guarded leaderboard HTTP helpers.
 */

const shellQuery = new URL(import.meta.url).search;
const { withRequestSignal } = await import(new URL(`./request.js${shellQuery}`, import.meta.url).href);

export const DEFAULT_LEADERBOARD_API = 'https://rank.catm1.xyz';
export const RECORDS_VERSION = 1;
export const MAX_HIGHLIGHTS = 30;
export const MAX_PLAYTIME_DELTA_MS = 5 * 60 * 1000;
export const LEADERBOARD_REQUEST_TIMEOUT_MS = 8000;
const MIN_RANKED_TIME_SEC = 3;
const RANKED_MIN_TIME_GAMES = new Set(['minesweeper', 'sudoku', 'freecell', 'spider']);

const POKER_HAND_RANK = Object.freeze({
  皇家同花顺: 10,
  同花顺: 9,
  四条: 8,
  金刚: 8,
  铁支: 8,
  葫芦: 7,
  满堂红: 7,
  同花: 6,
  顺子: 5,
  三条: 4,
  两对: 3,
  一对: 2,
  高牌: 1,
  'royal flush': 10,
  'straight flush': 9,
  'four of a kind': 8,
  'full house': 7,
  flush: 6,
  straight: 5,
  'three of a kind': 4,
  'two pair': 3,
  'one pair': 2,
  'high card': 1,
});

export function getPokerHandRank(handName) {
  const key = String(handName || '').trim().toLowerCase();
  if (!key) return 0;
  if (POKER_HAND_RANK[key]) return POKER_HAND_RANK[key];
  for (const [label, rank] of Object.entries(POKER_HAND_RANK)) {
    if (key.includes(label)) return rank;
  }
  return 0;
}

export const MAHJONG_BIG_WIN_THRESHOLDS = Object.freeze({
  guobiao: 12,
  riichi: 5,
  sichuan: 4,
  hometown: 4,
});

const ALPHANUM = 'abcdefghijklmnopqrstuvwxyz0123456789';

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function toNonNegInt(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.floor(n);
}

function toNullableNonNegNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

function toNullableNonNegInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

function cleanText(value, maxLen = 40, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function randomAlnum(length) {
  let out = '';
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(length);
    cryptoObj.getRandomValues(bytes);
    for (let i = 0; i < length; i += 1) {
      out += ALPHANUM[bytes[i] % ALPHANUM.length];
    }
    return out;
  }
  for (let i = 0; i < length; i += 1) {
    out += ALPHANUM[Math.floor(Math.random() * ALPHANUM.length)];
  }
  return out;
}

function generatePlayerId() {
  return `cc_${randomAlnum(12)}`;
}

function generateWriteToken() {
  return randomAlnum(24);
}

function createEmptySubRecord() {
  return {
    wins: 0,
    played: 0,
    bestScore: null,
    bestLevel: null,
    bestTimeSec: null,
    bestRankedTimeSec: null,
    slowestTimeSec: null,
    bestMoves: null,
    bestStreak: null,
    bestFan: null,
    bestFanScore: null,
    bestLength: null,
    bestHand: '',
    bestLabel: '',
  };
}

function hasSubActivity(sub) {
  return (
    sub.wins > 0 ||
    sub.played > 0 ||
    sub.bestScore !== null ||
    sub.bestLevel !== null ||
    sub.bestTimeSec !== null ||
    sub.bestRankedTimeSec !== null ||
    sub.slowestTimeSec !== null ||
    sub.bestMoves !== null ||
    sub.bestStreak !== null ||
    sub.bestFan !== null ||
    sub.bestLength !== null ||
    Boolean(sub.bestHand)
  );
}

function normalizeManorStats(raw) {
  if (!isPlainObject(raw)) return null;
  const m = {
    level: toNonNegInt(raw.level, 0),
    xp: toNonNegInt(raw.xp, 0),
    peakGold: toNonNegInt(raw.peakGold, 0),
    totalRevenue: toNonNegInt(raw.totalRevenue, 0),
    totalSold: toNonNegInt(raw.totalSold, 0),
    fiveStarRecipes: toNonNegInt(raw.fiveStarRecipes, 0),
    petCount: toNonNegInt(raw.petCount, 0),
    certCount: toNonNegInt(raw.certCount, 0),
    furnitureBuilt: toNonNegInt(raw.furnitureBuilt, 0),
    furnitureRefined: toNonNegInt(raw.furnitureRefined, 0),
    expeditionRuns: toNonNegInt(raw.expeditionRuns, 0),
    shardCount: toNonNegInt(raw.shardCount, 0),
    coatCount: toNonNegInt(raw.coatCount, 0),
    fishKingCount: toNonNegInt(raw.fishKingCount, 0),
    heaviestKingKg: toNonNegInt(raw.heaviestKingKg, 0),
    heaviestKingTitle: cleanText(raw.heaviestKingTitle, 36, ''),
    daysPlayed: toNonNegInt(raw.daysPlayed, 0),
  };
  if (
    m.level === 0 &&
    m.xp === 0 &&
    m.peakGold === 0 &&
    m.totalRevenue === 0 &&
    m.totalSold === 0 &&
    m.fiveStarRecipes === 0 &&
    m.petCount === 0 &&
    m.fishKingCount === 0 &&
    m.heaviestKingKg === 0 &&
    m.daysPlayed === 0
  ) {
    return null;
  }
  return m;
}

function mergeManorStats(prev, next) {
  const a = normalizeManorStats(prev);
  const b = normalizeManorStats(next);
  if (!a) return b;
  if (!b) return a;
  const pickHeavier = b.heaviestKingKg > a.heaviestKingKg || (b.heaviestKingKg === a.heaviestKingKg && !a.heaviestKingTitle && b.heaviestKingTitle);
  return {
    level: Math.max(a.level, b.level),
    xp: Math.max(a.xp, b.xp),
    peakGold: Math.max(a.peakGold, b.peakGold),
    totalRevenue: Math.max(a.totalRevenue, b.totalRevenue),
    totalSold: Math.max(a.totalSold, b.totalSold),
    fiveStarRecipes: Math.max(a.fiveStarRecipes, b.fiveStarRecipes),
    petCount: Math.max(a.petCount, b.petCount),
    certCount: Math.max(a.certCount, b.certCount),
    furnitureBuilt: Math.max(a.furnitureBuilt, b.furnitureBuilt),
    furnitureRefined: Math.max(a.furnitureRefined, b.furnitureRefined),
    expeditionRuns: Math.max(a.expeditionRuns, b.expeditionRuns),
    shardCount: Math.max(a.shardCount, b.shardCount),
    coatCount: Math.max(a.coatCount, b.coatCount),
    fishKingCount: Math.max(a.fishKingCount, b.fishKingCount),
    heaviestKingKg: Math.max(a.heaviestKingKg, b.heaviestKingKg),
    heaviestKingTitle: pickHeavier ? b.heaviestKingTitle : a.heaviestKingTitle,
    daysPlayed: Math.max(a.daysPlayed, b.daysPlayed),
  };
}

function normalizeSubRecord(raw, gameId = '') {
  const src = isPlainObject(raw) ? raw : {};
  const bestTimeSec = toNullableNonNegInt(src.bestTimeSec);
  let bestRankedTimeSec = toNullableNonNegInt(src.bestRankedTimeSec);
  if (RANKED_MIN_TIME_GAMES.has(gameId)) {
    if (bestRankedTimeSec !== null && bestRankedTimeSec < MIN_RANKED_TIME_SEC) {
      bestRankedTimeSec = null;
    } else if (bestRankedTimeSec === null && bestTimeSec !== null && bestTimeSec >= MIN_RANKED_TIME_SEC) {
      bestRankedTimeSec = bestTimeSec;
    }
  }
  let slowestTimeSec = toNullableNonNegInt(src.slowestTimeSec);
  if (bestTimeSec !== null && slowestTimeSec !== null && slowestTimeSec < bestTimeSec) {
    slowestTimeSec = bestTimeSec;
  } else if (bestTimeSec !== null && slowestTimeSec === null) {
    slowestTimeSec = bestTimeSec;
  }
  return {
    wins: toNonNegInt(src.wins, 0),
    played: toNonNegInt(src.played, 0),
    bestScore: toNullableNonNegNumber(src.bestScore),
    bestLevel: toNullableNonNegInt(src.bestLevel),
    bestTimeSec,
    bestRankedTimeSec,
    slowestTimeSec,
    bestMoves: toNullableNonNegInt(src.bestMoves),
    bestStreak: toNullableNonNegInt(src.bestStreak),
    bestFan: toNullableNonNegInt(src.bestFan),
    bestFanScore: toNullableNonNegInt(src.bestFanScore),
    bestLength: toNullableNonNegInt(src.bestLength),
    bestHand: cleanText(src.bestHand, 24, ''),
    bestLabel: cleanText(src.bestLabel, 48, ''),
  };
}

function createEmptyGameRecord() {
  return {
    playMs: 0,
    wins: 0,
    played: 0,
    bestScore: null,
    bestTimeSec: null,
    bestRankedTimeSec: null,
    slowestTimeSec: null,
    bestMoves: null,
    bestLevel: null,
    clearedLevels: null,
    bestStreak: null,
    bestFan: null,
    selfDraws: 0,
    perfectWins: 0,
    blackjacks: 0,
    draws: 0,
    championships: 0,
    maxTile: null,
    bestLines: null,
    tetrises: 0,
    bestLength: null,
    bestLabel: '',
    manor: null,
    subs: {},
  };
}

function normalizeGameRecord(raw, gameId = '') {
  const src = isPlainObject(raw) ? raw : {};
  const bestTimeSec = toNullableNonNegInt(src.bestTimeSec);
  let bestRankedTimeSec = toNullableNonNegInt(src.bestRankedTimeSec);
  if (RANKED_MIN_TIME_GAMES.has(gameId)) {
    if (bestRankedTimeSec !== null && bestRankedTimeSec < MIN_RANKED_TIME_SEC) {
      bestRankedTimeSec = null;
    } else if (bestRankedTimeSec === null && bestTimeSec !== null && bestTimeSec >= MIN_RANKED_TIME_SEC) {
      bestRankedTimeSec = bestTimeSec;
    }
  }
  let slowestTimeSec = toNullableNonNegInt(src.slowestTimeSec);
  if (bestTimeSec !== null && slowestTimeSec !== null && slowestTimeSec < bestTimeSec) {
    slowestTimeSec = bestTimeSec;
  } else if (bestTimeSec !== null && slowestTimeSec === null) {
    slowestTimeSec = bestTimeSec;
  }
  const subs = {};
  if (isPlainObject(src.subs)) {
    let count = 0;
    for (const [rawSubId, rawSub] of Object.entries(src.subs)) {
      const subId = cleanText(rawSubId, 24, '');
      if (!subId || !/^[a-z0-9_-]+$/i.test(subId)) continue;
      const normSub = normalizeSubRecord(rawSub, gameId);
      if (!hasSubActivity(normSub)) continue;
      subs[subId] = normSub;
      count += 1;
      if (count >= 12) break;
    }
  }
  return {
    playMs: toNonNegInt(src.playMs, 0),
    wins: toNonNegInt(src.wins, 0),
    played: toNonNegInt(src.played, 0),
    bestScore: toNullableNonNegNumber(src.bestScore),
    bestTimeSec,
    bestRankedTimeSec,
    slowestTimeSec,
    bestMoves: toNullableNonNegInt(src.bestMoves),
    bestLevel: toNullableNonNegInt(src.bestLevel),
    clearedLevels: toNullableNonNegInt(src.clearedLevels),
    bestStreak: toNullableNonNegInt(src.bestStreak),
    bestFan: toNullableNonNegInt(src.bestFan),
    selfDraws: toNonNegInt(src.selfDraws, 0),
    perfectWins: toNonNegInt(src.perfectWins, 0),
    blackjacks: toNonNegInt(src.blackjacks, 0),
    draws: toNonNegInt(src.draws, 0),
    championships: toNonNegInt(src.championships, 0),
    maxTile: toNullableNonNegInt(src.maxTile),
    bestLines: toNullableNonNegInt(src.bestLines),
    tetrises: toNonNegInt(src.tetrises, 0),
    bestLength: toNullableNonNegInt(src.bestLength),
    bestLabel: cleanText(src.bestLabel, 48, ''),
    manor: normalizeManorStats(src.manor),
    subs,
  };
}

function normalizeTileArray(raw, maxLen = 18) {
  if (!Array.isArray(raw)) return [];
  const tiles = [];
  for (const item of raw) {
    const n = Number(item);
    if (!Number.isInteger(n) || n < 0 || n >= 42) continue;
    tiles.push(n);
    if (tiles.length >= maxLen) break;
  }
  return tiles;
}

function normalizeMelds(raw) {
  if (!Array.isArray(raw)) return [];
  const melds = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue;
    const type = cleanText(entry.type, 24, 'peng');
    const tiles = normalizeTileArray(entry.tiles, 4);
    if (tiles.length === 0) continue;
    melds.push({ type, tiles });
    if (melds.length >= 4) break;
  }
  return melds;
}

function normalizeFans(raw) {
  if (!Array.isArray(raw)) return [];
  const fans = [];
  const seen = new Set();
  for (const item of raw) {
    const label = typeof item === 'string'
      ? cleanText(item, 32, '')
      : (isPlainObject(item) ? cleanText(item.name, 32, '') : '');
    if (!label || seen.has(label)) continue;
    seen.add(label);
    fans.push(label);
    if (fans.length >= 16) break;
  }
  return fans;
}

function highlightFingerprint(item) {
  const meldsSig = (item.melds || []).map((m) => `${m.type}:${m.tiles.join(',')}`).join('|');
  return [
    item.presetName,
    item.fanTotal,
    item.scoreDelta,
    item.isSelfDraw ? '1' : '0',
    item.winTile ?? '',
    item.handTiles.join(','),
    meldsSig,
  ].join('::');
}

const MAHJONG_PRESET_IDS = new Set(['guobiao', 'riichi', 'sichuan', 'hometown']);

function inferMahjongPresetId(rawPresetId, presetName) {
  const id = cleanText(rawPresetId, 24, '').toLowerCase();
  if (MAHJONG_PRESET_IDS.has(id)) return id;
  const name = String(presetName || '');
  if (name.includes('立直') || name.includes('日麻')) return 'riichi';
  if (name.includes('四川') || name.includes('川麻') || name.includes('血战')) return 'sichuan';
  if (name.includes('大众') || name.includes('家乡') || name.includes('推倒')) return 'hometown';
  return 'guobiao';
}

export function getMahjongBigWinThreshold(presetId, presetName = '') {
  const pid = inferMahjongPresetId(presetId, presetName);
  return MAHJONG_BIG_WIN_THRESHOLDS[pid] ?? 12;
}

export function isMahjongBigWin(event) {
  if (!isPlainObject(event)) return false;
  const threshold = getMahjongBigWinThreshold(event.presetId, event.presetName);
  const fanTotal = toNonNegInt(event.fanTotal, 0);
  return fanTotal >= threshold;
}

function normalizeHighlight(raw) {
  if (!isPlainObject(raw)) return null;
  const presetName = cleanText(raw.presetName, 32, '麻将');
  const presetId = inferMahjongPresetId(raw.presetId, presetName);
  const fanTotal = toNonNegInt(raw.fanTotal, 0);
  const scoreDeltaNum = Number(raw.scoreDelta);
  const scoreDelta = Number.isFinite(scoreDeltaNum) ? Math.round(scoreDeltaNum) : 0;
  const fans = normalizeFans(raw.fans);
  const handTiles = normalizeTileArray(raw.handTiles, 18);
  const melds = normalizeMelds(raw.melds);
  const winTileRaw = raw.winTile === null || raw.winTile === undefined ? null : Number(raw.winTile);
  const winTile = Number.isInteger(winTileRaw) && winTileRaw >= 0 && winTileRaw < 42 ? winTileRaw : null;
  const isSelfDraw = Boolean(raw.isSelfDraw);
  const createdAt = toNonNegInt(raw.createdAt, 0);
  const shared = Boolean(raw.shared);
  let handHash = 0;
  for (let i = 0; i < handTiles.length; i += 1) {
    handHash = ((handHash * 33) ^ handTiles[i]) >>> 0;
  }
  const fallbackId = `mj_${createdAt || 0}_${fanTotal}_${Math.abs(scoreDelta)}_${handHash.toString(36)}`;
  const id = cleanText(raw.id, 64, fallbackId);

  return {
    id,
    gameId: 'mahjong',
    presetId,
    presetName,
    fanTotal,
    scoreDelta,
    fans,
    handTiles,
    melds,
    winTile,
    isSelfDraw,
    createdAt,
    shared,
  };
}

function sortAndTrimHighlights(list) {
  const byId = new Map();
  const bySig = new Map();

  for (const item of list) {
    if (!item) continue;
    const sig = highlightFingerprint(item);
    const existing = byId.get(item.id) || bySig.get(sig);
    if (existing) {
      existing.shared = Boolean(existing.shared || item.shared);
      if (item.createdAt > existing.createdAt) {
        existing.createdAt = item.createdAt;
      }
      if (item.fans.length > existing.fans.length) {
        existing.fans = item.fans.slice();
      }
      continue;
    }
    const copy = {
      ...item,
      fans: item.fans.slice(),
      handTiles: item.handTiles.slice(),
      melds: item.melds.map((m) => ({ type: m.type, tiles: m.tiles.slice() })),
    };
    byId.set(copy.id, copy);
    bySig.set(sig, copy);
  }

  return [...byId.values()]
    .sort((a, b) => {
      if (b.fanTotal !== a.fanTotal) return b.fanTotal - a.fanTotal;
      if (b.scoreDelta !== a.scoreDelta) return b.scoreDelta - a.scoreDelta;
      return b.createdAt - a.createdAt;
    })
    .slice(0, MAX_HIGHLIGHTS);
}

/** Create a clean, pure-JSON default records object with stable identity tokens. */
export function createDefaultRecords() {
  return {
    v: RECORDS_VERSION,
    totalPlayMs: 0,
    games: {},
    highlights: [],
    migratedLegacy: {},
    profile: {
      playerId: generatePlayerId(),
      token: generateWriteToken(),
      nickname: '',
      avatarGameId: 'mahjong',
      customAvatar: '',
      favoriteGameId: '',
      bio: '',
    },
    autoSync: true,
    lastSyncAt: 0,
  };
}

/** Normalize any raw records payload into a pure-JSON, schema-safe object. */
export function normalizeRecords(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const rawGames = isPlainObject(src.games) ? src.games : {};
  const games = {};
  let sumPlayMs = 0;

  for (const [rawId, entry] of Object.entries(rawGames)) {
    const gameId = cleanText(rawId, 40, '');
    if (!gameId) continue;
    const normalizedEntry = normalizeGameRecord(entry, gameId);
    games[gameId] = normalizedEntry;
    sumPlayMs += normalizedEntry.playMs;
  }

  const rawHighlights = Array.isArray(src.highlights) ? src.highlights : [];
  const highlights = sortAndTrimHighlights(rawHighlights.map(normalizeHighlight));

  const migratedLegacy = {};
  if (isPlainObject(src.migratedLegacy)) {
    for (const [rawId, flag] of Object.entries(src.migratedLegacy)) {
      const gid = cleanText(rawId, 40, '');
      if (gid && flag === true) migratedLegacy[gid] = true;
    }
  }

  const rawProfile = isPlainObject(src.profile) ? src.profile : {};
  const playerId = cleanText(rawProfile.playerId, 48, '') || generatePlayerId();
  const token = cleanText(rawProfile.token, 128, '') || generateWriteToken();

  return {
    v: RECORDS_VERSION,
    totalPlayMs: Math.max(toNonNegInt(src.totalPlayMs, 0), sumPlayMs),
    games,
    highlights,
    migratedLegacy,
    profile: {
      playerId,
      token,
      nickname: cleanText(rawProfile.nickname, 24, ''),
      avatarGameId: cleanText(rawProfile.avatarGameId, 32, 'mahjong') || 'mahjong',
      customAvatar:
        typeof rawProfile.customAvatar === 'string' &&
        rawProfile.customAvatar.startsWith('data:image/') &&
        rawProfile.customAvatar.length <= 32768
          ? rawProfile.customAvatar
          : '',
      favoriteGameId: cleanText(rawProfile.favoriteGameId, 32, ''),
      bio: cleanText(rawProfile.bio, 60, ''),
    },
    autoSync: typeof src.autoSync === 'boolean' ? src.autoSync : true,
    lastSyncAt: toNonNegInt(src.lastSyncAt, 0),
  };
}

function ensureMutableRecords(records) {
  if (!isPlainObject(records)) {
    return createDefaultRecords();
  }
  const normalized = normalizeRecords(records);
  records.v = normalized.v;
  records.totalPlayMs = normalized.totalPlayMs;
  records.games = normalized.games;
  records.highlights = normalized.highlights;
  records.migratedLegacy = normalized.migratedLegacy;
  records.profile = normalized.profile;
  records.autoSync = normalized.autoSync;
  records.lastSyncAt = normalized.lastSyncAt;
  return records;
}

function ensureGameSlot(records, gameId) {
  const id = cleanText(gameId, 40, '');
  if (!id) return null;
  if (!isPlainObject(records.games)) records.games = {};
  if (!isPlainObject(records.games[id])) {
    records.games[id] = createEmptyGameRecord();
  } else {
    records.games[id] = normalizeGameRecord(records.games[id], id);
  }
  return records.games[id];
}

function ensureSubSlot(entry, subId, gameId = '') {
  const id = cleanText(subId, 24, '');
  if (!id || !/^[a-z0-9_-]+$/i.test(id)) return null;
  if (!isPlainObject(entry.subs)) entry.subs = {};
  if (!isPlainObject(entry.subs[id])) {
    entry.subs[id] = createEmptySubRecord();
  } else {
    entry.subs[id] = normalizeSubRecord(entry.subs[id], gameId);
  }
  return entry.subs[id];
}

function updateBestMoves(entry, moves) {
  const m = toNullableNonNegInt(moves);
  if (m === null || m <= 0) return false;
  if (entry.bestMoves === null || m < entry.bestMoves) {
    entry.bestMoves = m;
    return true;
  }
  return false;
}

function raiseBestScore(entry, score, label = '') {
  const n = toNullableNonNegNumber(score);
  if (n === null) return false;
  if (entry.bestScore === null || n > entry.bestScore) {
    entry.bestScore = n;
    if (label) entry.bestLabel = cleanText(label, 48, entry.bestLabel);
    return true;
  }
  return false;
}

function updateClearTimes(entry, sec, label = '', { minRankedSec = 0 } = {}) {
  const s = toNullableNonNegInt(sec);
  if (s === null) return false;
  let improvedBest = false;
  if (entry.bestTimeSec === null || s < entry.bestTimeSec) {
    entry.bestTimeSec = s;
    improvedBest = true;
    if (label) entry.bestLabel = cleanText(label, 48, entry.bestLabel);
  }
  if (minRankedSec <= 0 || s >= minRankedSec) {
    if (entry.bestRankedTimeSec === null || s < entry.bestRankedTimeSec) {
      entry.bestRankedTimeSec = s;
    }
  }
  if (entry.slowestTimeSec === null || s > entry.slowestTimeSec) {
    entry.slowestTimeSec = s;
  }
  return improvedBest;
}

const MINESWEEPER_DIFF_NAMES = {
  beginner: '初级',
  intermediate: '中级',
  expert: '高级',
  master: '大师',
  hell: '地狱',
  nightmare: '噩梦',
};

const SUDOKU_DIFF_NAMES = {
  easy: '简单',
  medium: '中等',
  hard: '困难',
  expert: '专家',
};

function migrateTimedBestMap(entry, bestTimes, labelMap, fallbackStatus, elapsedMs, fallbackDiff = '', gameId = '') {
  const minRankedSec = RANKED_MIN_TIME_GAMES.has(gameId) ? MIN_RANKED_TIME_SEC : 0;
  let wonCount = 0;
  let bestDiff = '';
  if (isPlainObject(bestTimes)) {
    for (const [diff, rawSec] of Object.entries(bestTimes)) {
      const sec = toNullableNonNegInt(rawSec);
      if (sec === null) continue;
      wonCount += 1;
      const diffName = labelMap[diff] || diff;
      const sub = ensureSubSlot(entry, diff, gameId);
      if (sub) {
        updateClearTimes(sub, sec, `${diffName} ${formatSeconds(sec)}`, { minRankedSec });
        sub.wins = Math.max(sub.wins, 1);
        sub.played = Math.max(sub.played, sub.wins);
      }
      if (updateClearTimes(entry, sec, `${diffName} ${formatSeconds(sec)}`, { minRankedSec })) {
        bestDiff = diffName;
      }
    }
  }
  if (fallbackStatus === 'won') {
    wonCount = Math.max(wonCount, 1);
    const sec = toNullableNonNegInt(Math.floor(toNonNegInt(elapsedMs, 0) / 1000));
    if (sec !== null && (elapsedMs > 0 || entry.bestTimeSec === null)) {
      const diffKey = cleanText(fallbackDiff, 24, '');
      const diffName = (diffKey && labelMap[diffKey]) || bestDiff;
      if (diffKey && labelMap[diffKey]) {
        const sub = ensureSubSlot(entry, diffKey, gameId);
        if (sub) updateClearTimes(sub, sec, `${diffName} ${formatSeconds(sec)}`, { minRankedSec });
      }
      updateClearTimes(entry, sec, diffName ? `${diffName} ${formatSeconds(sec)}` : formatSeconds(sec), { minRankedSec });
    }
  }
  if (wonCount > 0) {
    entry.wins = Math.max(entry.wins, wonCount);
    entry.played = Math.max(entry.played, entry.wins);
  }
}

// These games can set records long before a terminal event. Re-read only
// maxima, never the number of played or won rounds, on subsequent merges.
function syncArcadePeaks(target, gameId, save) {
  if (!isPlainObject(save)) return;
  const legacy = !target.migratedLegacy[gameId];
  target.migratedLegacy[gameId] = true;
  const score = toNonNegInt(save.score);
  const best = Math.max(score, toNonNegInt(save.bestScore));
  const lines = toNonNegInt(save.lines);
  const active = best > 0 || lines > 0 || toNonNegInt(save.moves) > 0 || save.won === true;
  if (!active) return;
  const entry = ensureGameSlot(target, gameId);
  if (legacy) entry.played = Math.max(entry.played, 1);
  raiseBestScore(entry, best, `${best}分`);
  if (gameId === '2048') {
    const tile = Math.max(toNonNegInt(save.bestTile), toNonNegInt(save.maxTile));
    if (tile > (entry.maxTile || 0)) entry.maxTile = tile;
    if (entry.maxTile >= 64) entry.bestLabel = `最大块 ${entry.maxTile}`;
    if (legacy && save.won === true) {
      entry.wins = Math.max(entry.wins, 1);
      entry.played = Math.max(entry.played, entry.wins);
    }
  } else if (gameId === 'tetris') {
    const maxLines = Math.max(lines, toNonNegInt(save.bestLines));
    const level = Math.max(toNonNegInt(save.level), toNonNegInt(save.bestLevel));
    if (level > (entry.bestLevel || 0)) entry.bestLevel = level;
    if (maxLines > (entry.bestLines || 0)) entry.bestLines = maxLines;
    if (entry.bestLines) entry.bestLabel = `最多消行 ${entry.bestLines} 行`;
  } else {
    // The legacy bestScore spans both modes. Only a known run has a mode.
    const current = save.mode === 'wrap' ? 'wrap' : 'classic';
    for (const mode of ['classic', 'wrap']) {
      const prior = save.modeBests?.[mode];
      const modeScore = Math.max(mode === current ? score : 0, toNonNegInt(prior?.score));
      if (!modeScore) continue;
      const length = Math.max(toNonNegInt(prior?.length),
        mode === current && score && Array.isArray(save.snake) ? save.snake.length : 0);
      const sub = ensureSubSlot(entry, mode, gameId);
      raiseBestScore(sub, modeScore, `${modeScore}分`);
      if (length > (sub.bestLength || 0)) sub.bestLength = length;
      if (length > (entry.bestLength || 0)) entry.bestLength = length;
    }
    const oldLength = toNonNegInt(save.bestLength);
    if (oldLength > (entry.bestLength || 0)) entry.bestLength = oldLength;
  }
}

/**
 * Import personal bests & win counts from legacy `snapshot.games` without
 * overwriting higher/better existing records. Counters migrate once. Historical bests may improve on later saves.
 */
export function migrateLegacyGameStats(records, gamesMap) {
  const target = ensureMutableRecords(records);
  if (!isPlainObject(gamesMap)) return target;

  for (const id of ['2048', 'tetris', 'snake']) syncArcadePeaks(target, id, gamesMap[id]);

  // Minesweeper
  if (isPlainObject(gamesMap.minesweeper) && !target.migratedLegacy.minesweeper) {
    const g = gamesMap.minesweeper;
    const entry = ensureGameSlot(target, 'minesweeper');
    migrateTimedBestMap(entry, g.bestTimes, MINESWEEPER_DIFF_NAMES, g.status, g.elapsedMs, g.difficulty, 'minesweeper');
    if ((g.revealedCount > 0 || g.elapsedMs > 0 || g.status === 'lost') && entry.played === 0) {
      entry.played = 1;
    }
    target.migratedLegacy.minesweeper = true;
  }

  // Sudoku
  if (isPlainObject(gamesMap.sudoku) && !target.migratedLegacy.sudoku) {
    const g = gamesMap.sudoku;
    const entry = ensureGameSlot(target, 'sudoku');
    migrateTimedBestMap(entry, g.bestTimes, SUDOKU_DIFF_NAMES, g.status, g.elapsedMs, g.difficulty, 'sudoku');
    if ((g.elapsedMs > 0 || g.hints > 0 || g.mistakes > 0) && entry.played === 0) {
      entry.played = 1;
    }
    target.migratedLegacy.sudoku = true;
  }

  // Freecell
  if (isPlainObject(gamesMap.freecell) && !target.migratedLegacy.freecell) {
    const g = gamesMap.freecell;
    const entry = ensureGameSlot(target, 'freecell');
    const wins = toNonNegInt(g.wins, 0);
    const played = Math.max(toNonNegInt(g.gamesPlayed, 0), wins);
    entry.wins = Math.max(entry.wins, wins);
    entry.played = Math.max(entry.played, played);
    if (g.status === 'won' && Number.isFinite(Number(g.elapsedMs))) {
      const sec = toNonNegInt(Math.floor(Number(g.elapsedMs) / 1000), 0);
      const mv = toNonNegInt(g.moves, 0);
      if (mv > 0) updateBestMoves(entry, mv);
      updateClearTimes(entry, sec, mv > 0 ? `${mv} 步通关` : formatSeconds(sec), { minRankedSec: MIN_RANKED_TIME_SEC });
      entry.wins = Math.max(entry.wins, 1);
      entry.played = Math.max(entry.played, entry.wins);
    }
    target.migratedLegacy.freecell = true;
  }

  // Spider
  if (isPlainObject(gamesMap.spider) && !target.migratedLegacy.spider) {
    const g = gamesMap.spider;
    const entry = ensureGameSlot(target, 'spider');
    const wins = toNonNegInt(g.wins, 0);
    const played = Math.max(toNonNegInt(g.gamesPlayed, 0), wins);
    entry.wins = Math.max(entry.wins, wins);
    entry.played = Math.max(entry.played, played);
    if (g.status === 'won' && Number.isFinite(Number(g.elapsedMs))) {
      const sec = toNonNegInt(Math.floor(Number(g.elapsedMs) / 1000), 0);
      const mv = toNonNegInt(g.moves, 0);
      const modeKey = g.mode === 4 ? '4suit' : g.mode === 2 ? '2suit' : '1suit';
      const sub = ensureSubSlot(entry, modeKey, 'spider');
      if (mv > 0) {
        updateBestMoves(entry, mv);
        if (sub) updateBestMoves(sub, mv);
      }
      const lbl = mv > 0 ? `${mv} 步通关` : formatSeconds(sec);
      if (sub) updateClearTimes(sub, sec, lbl, { minRankedSec: MIN_RANKED_TIME_SEC });
      updateClearTimes(entry, sec, lbl, { minRankedSec: MIN_RANKED_TIME_SEC });
      entry.wins = Math.max(entry.wins, 1);
      entry.played = Math.max(entry.played, entry.wins);
    }
    target.migratedLegacy.spider = true;
  }

  // Watersort
  if (isPlainObject(gamesMap.watersort) && !target.migratedLegacy.watersort) {
    const g = gamesMap.watersort;
    const entry = ensureGameSlot(target, 'watersort');
    const lvl = Math.max(
      toNonNegInt(g.bestLevel, 0),
      toNonNegInt(g.level, 0),
      toNonNegInt(g.clearedLevels, 0),
    );
    const cleared = Math.max(toNonNegInt(g.clearedLevels, 0), lvl > 1 ? lvl - 1 : 0);
    if (lvl > 0 && (entry.bestLevel === null || lvl > entry.bestLevel)) {
      entry.bestLevel = lvl;
    }
    if (cleared > 0) {
      entry.clearedLevels = Math.max(entry.clearedLevels ?? 0, cleared);
      entry.wins = Math.max(entry.wins, cleared);
      entry.bestLabel = `已通 ${entry.clearedLevels} 关`;
    }
    if (entry.wins > 0 || toNonNegInt(g.moves, 0) > 0 || lvl > 1) {
      entry.played = Math.max(entry.played, entry.wins, 1);
    }
    target.migratedLegacy.watersort = true;
  }

  // Mahjong (v2 slots container or v1 direct state)
  if (isPlainObject(gamesMap.mahjong) && !target.migratedLegacy.mahjong) {
    const g = gamesMap.mahjong;
    const entry = ensureGameSlot(target, 'mahjong');
    let totalWins = 0;
    let totalPlayed = 0;
    let totalSelfDraws = 0;
    const resolvePlayerSelfDraws = (statsObj, winsCount) => {
      if (!isPlainObject(statsObj)) return 0;
      if (statsObj.playerSelfDraws !== undefined) {
        return toNonNegInt(statsObj.playerSelfDraws, 0);
      }
      if (winsCount <= 0) return 0;
      return Math.min(winsCount, toNonNegInt(statsObj.selfDraws, 0));
    };
    if (g.v === 2 && isPlainObject(g.slots)) {
      const byPreset = new Map();
      for (const [slotKey, slot] of Object.entries(g.slots)) {
        if (!isPlainObject(slot) || !isPlainObject(slot.stats)) continue;
        const w = toNonNegInt(slot.stats.playerWins, 0);
        const pl = Math.max(toNonNegInt(slot.stats.played, 0), w);
        const sd = resolvePlayerSelfDraws(slot.stats, w);
        totalWins += w;
        totalPlayed += pl;
        totalSelfDraws += sd;
        const rawPid = slot.presetId || String(slotKey).split(':')[0];
        if (MAHJONG_PRESET_IDS.has(rawPid) && (w > 0 || pl > 0)) {
          const acc = byPreset.get(rawPid) || { wins: 0, played: 0 };
          acc.wins += w;
          acc.played += pl;
          byPreset.set(rawPid, acc);
        }
      }
      for (const [pid, acc] of byPreset.entries()) {
        const sub = ensureSubSlot(entry, pid, 'mahjong');
        if (sub) {
          sub.wins = Math.max(sub.wins, acc.wins);
          sub.played = Math.max(sub.played, acc.played, sub.wins);
        }
      }
    } else if (isPlainObject(g.stats)) {
      totalWins = toNonNegInt(g.stats.playerWins, 0);
      totalPlayed = Math.max(toNonNegInt(g.stats.played, 0), totalWins);
      totalSelfDraws = resolvePlayerSelfDraws(g.stats, totalWins);
      const pid = inferMahjongPresetId(g.presetId, '');
      if (totalWins > 0 || totalPlayed > 0) {
        const sub = ensureSubSlot(entry, pid, 'mahjong');
        if (sub) {
          sub.wins = Math.max(sub.wins, totalWins);
          sub.played = Math.max(sub.played, totalPlayed, sub.wins);
        }
      }
    }
    entry.wins = Math.max(entry.wins, totalWins);
    entry.played = Math.max(entry.played, totalPlayed, entry.wins);
    entry.selfDraws = Math.max(entry.selfDraws, totalSelfDraws);
    target.migratedLegacy.mahjong = true;
  }

  // Texas Hold'em (never write an unplayed mode's initial startingChips into subs[mode])
  if (isPlainObject(gamesMap.texasholdem) && !target.migratedLegacy.texasholdem) {
    const g = gamesMap.texasholdem;
    const entry = ensureGameSlot(target, 'texasholdem');
    const me = Array.isArray(g.players) ? g.players[0] : null;
    const chips = toNullableNonNegInt(me?.chips);
    const startingChips = toNonNegInt(g.startingChips, 1000);
    const handNo = toNonNegInt(g.handNo, 0);
    const handsPlayed = toNonNegInt(g.stats?.handsPlayed, 0);
    const champs = toNonNegInt(g.stats?.championships, 0);
    const handsWon = toNonNegInt(g.stats?.handsWon, 0);
    if (chips !== null && (handsPlayed > 0 || handNo > 1 || chips > startingChips)) {
      raiseBestScore(entry, chips, `${chips}筹码`);
      if (handsPlayed > 0 && chips > 0 && (chips > startingChips || handNo > 1)) {
        const modeKey = g.mode === 'headsup' ? 'headsup' : 'standard';
        const sub = ensureSubSlot(entry, modeKey, 'texasholdem');
        if (sub) raiseBestScore(sub, chips, `${chips}筹码`);
      }
    }
    entry.wins = Math.max(entry.wins, handsWon);
    entry.played = Math.max(entry.played, handsPlayed, entry.wins);
    entry.championships = Math.max(entry.championships, champs);
    target.migratedLegacy.texasholdem = true;
  }

  // Blackjack
  if (isPlainObject(gamesMap.blackjack) && !target.migratedLegacy.blackjack) {
    const g = gamesMap.blackjack;
    const entry = ensureGameSlot(target, 'blackjack');
    const st = isPlainObject(g.stats) ? g.stats : {};
    const wins = toNonNegInt(st.wins, 0);
    const rounds = toNonNegInt(st.rounds, 0);
    const bjs = toNonNegInt(st.blackjacks, 0);
    const pushes = toNonNegInt(st.pushes, 0);
    const bestStreak = Math.max(toNonNegInt(st.bestStreak, 0), toNonNegInt(st.streak, 0));
    entry.wins = Math.max(entry.wins, wins);
    entry.played = Math.max(entry.played, rounds, entry.wins);
    entry.blackjacks = Math.max(entry.blackjacks, bjs);
    entry.draws = Math.max(entry.draws, pushes);
    if (bestStreak > 0 && (entry.bestStreak === null || bestStreak > entry.bestStreak)) {
      entry.bestStreak = bestStreak;
      entry.bestLabel = `${bestStreak}连胜`;
    } else if (rounds > 0 && entry.bestStreak === null) {
      entry.bestStreak = 0;
    }
    const bankroll = toNullableNonNegInt(g.bankroll);
    if (bankroll !== null && (rounds > 0 || bankroll > 1000)) {
      raiseBestScore(entry, bankroll);
    }
    target.migratedLegacy.blackjack = true;
  }

  // CatNest Story: persistent manor save, synced monotonically on every merge
  if (isPlainObject(gamesMap.catnest)) {
    syncCatnestRecordFromSave(target, gamesMap.catnest);
  }

  // A mid-turn save can precede the result event. Merge peaks without counting a game twice.
  const trip = gamesMap.monopoly;
  if (['taiwan', 'gba', 'china'].includes(trip?.map) && Number.isSafeInteger(trip.peak) && trip.peak > 0) {
    const entry = ensureGameSlot(target, 'monopoly');
    const label = '最高资产 ' + trip.peak;
    raiseBestScore(entry, trip.peak, label);
    raiseBestScore(ensureSubSlot(entry, trip.map, 'monopoly'), trip.peak, label);
  }

  // Go & Gomoku: migrate legacy unscoped easy/medium/hard sub keys and sync live save stats monotonically
  syncBoardGameRecordFromSave(target, 'go', gamesMap.go, '9x9');
  syncBoardGameRecordFromSave(target, 'gomoku', gamesMap.gomoku, 'standard');

  return target;
}

const LEGACY_BOARD_DIFFS = ['easy', 'medium', 'hard'];

function mergeSubSlotMonotonic(dst, src) {
  if (!dst || !src) return;
  dst.wins = Math.max(dst.wins, toNonNegInt(src.wins, 0));
  dst.played = Math.max(dst.played, toNonNegInt(src.played, 0), dst.wins);
  const st = toNullableNonNegInt(src.bestStreak);
  if (st !== null && (dst.bestStreak === null || st > dst.bestStreak)) dst.bestStreak = st;
  const mv = toNullableNonNegInt(src.bestMoves);
  if (mv !== null && mv > 0 && (dst.bestMoves === null || mv < dst.bestMoves)) dst.bestMoves = mv;
  if (src.bestLabel && !dst.bestLabel) dst.bestLabel = cleanText(src.bestLabel, 48, '');
}

function syncBoardGameRecordFromSave(target, gameId, save, defaultPrefix) {
  const existingEntry = target.games?.[gameId];
  // Migrate any v0.13.5.10 bare 'easy'|'medium'|'hard' sub keys into scoped '<prefix>_<diff>' keys
  if (isPlainObject(existingEntry?.subs)) {
    for (const diff of LEGACY_BOARD_DIFFS) {
      if (isPlainObject(existingEntry.subs[diff])) {
        const scopedKey = `${defaultPrefix}_${diff}`;
        const dst = ensureSubSlot(existingEntry, scopedKey, gameId);
        mergeSubSlotMonotonic(dst, existingEntry.subs[diff]);
        delete existingEntry.subs[diff];
      }
    }
  }
  if (!isPlainObject(save)) return;
  const st = isPlainObject(save.stats) ? save.stats : {};
  const bySub = isPlainObject(st.bySub) ? st.bySub : null;
  const totalWins = toNonNegInt(st.wins, 0);
  const totalLosses = toNonNegInt(st.losses, 0);
  const totalDraws = toNonNegInt(st.draws, 0);
  const totalPlayed = totalWins + totalLosses + totalDraws;
  if (totalPlayed === 0 && !bySub) return;

  const entry = ensureGameSlot(target, gameId);
  entry.wins = Math.max(entry.wins, totalWins);
  entry.draws = Math.max(entry.draws, totalDraws);
  entry.played = Math.max(entry.played, totalPlayed, entry.wins);
  if (bySub) {
    for (const [subKey, rawSub] of Object.entries(bySub)) {
      if (!isPlainObject(rawSub)) continue;
      const w = toNonNegInt(rawSub.wins, 0);
      const l = toNonNegInt(rawSub.losses, 0);
      const d = toNonNegInt(rawSub.draws, 0);
      const pl = w + l + d;
      const bs = toNonNegInt(rawSub.bestStreak, 0);
      const bm = toNullableNonNegInt(rawSub.bestMoves);
      if (pl === 0 && bs === 0 && bm === null) continue;
      const dst = ensureSubSlot(entry, subKey, gameId);
      mergeSubSlotMonotonic(dst, { wins: w, played: pl, bestStreak: bs > 0 ? bs : null, bestMoves: bm });
      if (bs > 0 && (entry.bestStreak === null || bs > entry.bestStreak)) entry.bestStreak = bs;
      if (bm !== null && bm > 0 && (entry.bestMoves === null || bm < entry.bestMoves)) entry.bestMoves = bm;
    }
  }
}

/**
 * Sync CatNest Story manor milestones & 4 leaderboard sub-tracks directly from
 * the live save, preserving monotonic historical peaks (peakGold, heaviestKing, etc.).
 */
export function syncCatnestRecordFromSave(records, save, nowMs = Date.now()) {
  const target = ensureMutableRecords(records);
  if (!isPlainObject(save)) return target;

  const existing = isPlainObject(target.games?.catnest) ? normalizeGameRecord(target.games.catnest, 'catnest') : null;
  const level = Math.max(1, toNonNegInt(save.level, 1));
  const xp = toNonNegInt(save.xp, 0);
  const gold = toNonNegInt(save.gold, 0);
  // 这里也会在庄园尚未载入时执行。旧档只能从实际余额、简报和已记录的成绩补齐。
  const peakGold = Math.max(300, gold, toNonNegInt(save.peakGold),
    toNonNegInt(save.pendingBrief?.goldBefore), toNonNegInt(save.pendingBrief?.goldAfter),
    toNonNegInt(existing?.bestScore), toNonNegInt(existing?.subs?.wealth?.bestScore));
  const sales = isPlainObject(save.restaurant?.salesHistory) ? save.restaurant.salesHistory : {};
  const totalRevenue = toNonNegInt(sales.totalRevenue, 0);
  const totalSold = toNonNegInt(sales.totalSold, 0);

  let fiveStarRecipes = 0;
  if (isPlainObject(save.restaurant?.recipeMastery)) {
    for (const m of Object.values(save.restaurant.recipeMastery)) {
      if (isPlainObject(m) && toNonNegInt(m.xp, 0) >= 120) fiveStarRecipes += 1;
    }
  }

  const pets = Array.isArray(save.pets) ? save.pets : [];
  const petCount = pets.length;
  let certCount = 0;
  for (const p of pets) {
    if (isPlainObject(p?.certs)) {
      for (const lv of Object.values(p.certs)) certCount += toNonNegInt(lv, 0);
    }
  }

  let furnitureBuilt = 0;
  let furnitureRefined = 0;
  if (isPlainObject(save.furniture)) {
    for (const f of Object.values(save.furniture)) {
      if (f?.built) furnitureBuilt += 1;
      if (f?.refined) furnitureRefined += 1;
    }
  }

  let expeditionRuns = toNonNegInt(save.expeditions?.tripSeq, 0);
  if (isPlainObject(save.expeditions?.maps)) {
    let mapRuns = 0;
    for (const mp of Object.values(save.expeditions.maps)) mapRuns += toNonNegInt(mp?.runs, 0);
    expeditionRuns = Math.max(expeditionRuns, mapRuns);
  }

  const pd = isPlainObject(save.expeditions?.permanentDiscoveries) ? save.expeditions.permanentDiscoveries : {};
  const shardCount = Array.isArray(pd.shards) ? pd.shards.length : 0;
  const coatCount = Array.isArray(pd.coats) ? pd.coats.length : 0;
  const kings = Array.isArray(pd.fishKings) ? pd.fishKings : [];
  const fishKingCount = Math.max(toNonNegInt(pd.fishKingTotalCount, 0), kings.length);
  let heaviestKingKg = 0;
  let heaviestKingTitle = '';
  for (const fk of kings) {
    const w = Number(fk?.weightKg);
    if (!Number.isFinite(w) || w <= 0) continue;
    const rounded = Math.max(1, Math.round(w));
    if (rounded > heaviestKingKg) {
      heaviestKingKg = rounded;
      heaviestKingTitle = cleanText(fk?.title, 36, '');
    }
  }

  const hasPlotActivity = Array.isArray(save.plots) && save.plots.some((pl) => pl && pl.status && pl.status !== 'empty');
  const hasAnimalActivity = Array.isArray(save.animals) && save.animals.length > 0;
  const hasRealProgress = Boolean(
    existing?.manor ||
    (existing?.playMs || 0) > 0 ||
    level > 1 ||
    xp > 0 ||
    gold !== 300 || peakGold > 300 ||
    totalRevenue > 0 ||
    totalSold > 0 ||
    fiveStarRecipes > 0 ||
    petCount > 0 ||
    furnitureBuilt > 0 ||
    expeditionRuns > 0 ||
    fishKingCount > 0 ||
    hasPlotActivity ||
    hasAnimalActivity,
  );
  if (!hasRealProgress) return target;

  const createdAt = toNonNegInt(save.createdAt, 0);
  const settledAt = Math.max(toNonNegInt(save.lastSettledAt, 0), toNonNegInt(nowMs, 0));
  const daysPlayed = createdAt > 0 && settledAt >= createdAt
    ? Math.max(1, Math.floor((settledAt - createdAt) / 86_400_000) + 1)
    : 1;

  const entry = ensureGameSlot(target, 'catnest');
  const merged = mergeManorStats(entry.manor, {
    level,
    xp,
    peakGold,
    totalRevenue,
    totalSold,
    fiveStarRecipes,
    petCount,
    certCount,
    furnitureBuilt,
    furnitureRefined,
    expeditionRuns,
    shardCount,
    coatCount,
    fishKingCount,
    heaviestKingKg,
    heaviestKingTitle,
    daysPlayed,
  });
  entry.manor = merged;
  entry.bestLevel = Math.max(entry.bestLevel ?? 0, merged.level);
  raiseBestScore(entry, merged.peakGold, `Lv.${merged.level} · 最高 ${merged.peakGold.toLocaleString('en-US')}金`);
  entry.bestLabel = `Lv.${merged.level} · 最高 ${merged.peakGold.toLocaleString('en-US')}金`;

  const subLevel = ensureSubSlot(entry, 'level', 'catnest');
  if (subLevel) {
    subLevel.bestLevel = Math.max(subLevel.bestLevel ?? 0, merged.level);
    subLevel.bestScore = Math.max(subLevel.bestScore ?? 0, merged.xp);
    subLevel.bestLabel = `开荒 ${merged.daysPlayed}天 · 咪芽 ${merged.petCount}只`;
  }

  const subWealth = ensureSubSlot(entry, 'wealth', 'catnest');
  if (subWealth) {
    subWealth.bestScore = Math.max(subWealth.bestScore ?? 0, merged.peakGold);
    subWealth.bestLevel = Math.max(subWealth.bestLevel ?? 0, merged.level);
    subWealth.bestLabel = merged.totalRevenue > 0
      ? `餐厅总营收 ${merged.totalRevenue.toLocaleString('en-US')}金`
      : '庄园财富纪录';
  }

  if (merged.totalSold > 0 || merged.fiveStarRecipes > 0) {
    const subChef = ensureSubSlot(entry, 'chef', 'catnest');
    if (subChef) {
      subChef.bestLevel = Math.max(subChef.bestLevel ?? 0, merged.fiveStarRecipes);
      subChef.bestScore = Math.max(subChef.bestScore ?? 0, merged.totalSold);
      subChef.bestLabel = merged.fiveStarRecipes > 0
        ? `累计售出 ${merged.totalSold.toLocaleString('en-US')} 份`
        : (merged.totalRevenue > 0 ? `累计营收 ${merged.totalRevenue.toLocaleString('en-US')}金` : '冲刺首道 5★ 菜谱');
    }
  }

  if (merged.heaviestKingKg > 0 || merged.fishKingCount > 0) {
    const subKing = ensureSubSlot(entry, 'fishking', 'catnest');
    if (subKing) {
      subKing.bestScore = Math.max(subKing.bestScore ?? 0, merged.heaviestKingKg);
      subKing.bestLevel = Math.max(subKing.bestLevel ?? 0, merged.fishKingCount);
      subKing.bestLabel = merged.heaviestKingTitle || '鱼王纪录';
    }
  }

  return target;
}

/**
 * Accumulate active gameplay duration for `gameId`, clamping each single tick
 * so OS sleep/background pauses cannot corrupt total playtime.
 */
export function recordPlaytime(records, gameId, deltaMs, { maxDeltaMs = MAX_PLAYTIME_DELTA_MS } = {}) {
  const target = ensureMutableRecords(records);
  const id = cleanText(gameId, 40, '');
  if (!id) return target;
  const rawDelta = Number(deltaMs);
  if (!Number.isFinite(rawDelta) || rawDelta <= 0) return target;
  const cap = Number.isFinite(Number(maxDeltaMs)) && Number(maxDeltaMs) > 0
    ? Math.floor(Number(maxDeltaMs))
    : MAX_PLAYTIME_DELTA_MS;
  const clamped = Math.min(cap, Math.floor(rawDelta));
  if (clamped <= 0) return target;

  const entry = ensureGameSlot(target, id);
  entry.playMs += clamped;
  target.totalPlayMs += clamped;
  return target;
}

/**
 * Record a completed round/run result for a cartridge, keeping personal bests
 * as well as both fastest (`bestTimeSec`) and slowest (`slowestTimeSec`) clears.
 */
export function recordGameResult(records, payload) {
  const target = ensureMutableRecords(records);
  if (!isPlainObject(payload)) return target;
  const id = cleanText(payload.gameId, 40, '');
  if (!id) return target;
  const entry = ensureGameSlot(target, id);

  const label = cleanText(payload.bestLabel ?? payload.label, 48, '');
  const sub = payload.subId ? ensureSubSlot(entry, payload.subId, id) : null;
  const minRankedSec = RANKED_MIN_TIME_GAMES.has(id) ? MIN_RANKED_TIME_SEC : 0;
  const won = payload.won === true;
  if (won) {
    entry.wins += 1;
    if (sub) sub.wins += 1;
  }
  if (payload.played !== false) {
    const inc = typeof payload.played === 'number' && Number.isFinite(payload.played) && payload.played > 0
      ? Math.floor(payload.played)
      : 1;
    entry.played += inc;
    if (sub) sub.played += inc;
  } else if (won) {
    if (entry.played < entry.wins) entry.played = entry.wins;
    if (sub && sub.played < sub.wins) sub.played = sub.wins;
  }

  if (payload.score !== undefined && payload.score !== null) {
    const scoreLbl = label || `${toNonNegInt(payload.score, 0)}分`;
    raiseBestScore(entry, payload.score, scoreLbl);
    if (sub) raiseBestScore(sub, payload.score, scoreLbl);
  }

  if (payload.moves !== undefined && payload.moves !== null && payload.won !== false) {
    updateBestMoves(entry, payload.moves);
    if (sub) updateBestMoves(sub, payload.moves);
  }

  const rawSec = payload.timeSec !== undefined
    ? payload.timeSec
    : (payload.elapsedSec !== undefined
      ? payload.elapsedSec
      : (payload.elapsedMs !== undefined && payload.elapsedMs !== null
        ? Math.floor(Number(payload.elapsedMs) / 1000)
        : null));
  if (rawSec !== null && payload.won !== false) {
    const sec = toNullableNonNegInt(rawSec);
    if (sec !== null) {
      const timeLbl = label || formatSeconds(sec);
      updateClearTimes(entry, sec, timeLbl, { minRankedSec });
      if (sub) updateClearTimes(sub, sec, timeLbl, { minRankedSec });
    }
  }

  if (payload.level !== undefined && payload.level !== null) {
    const lvl = toNullableNonNegInt(payload.level);
    if (lvl !== null && (entry.bestLevel === null || lvl > entry.bestLevel)) {
      entry.bestLevel = lvl;
      if (id !== 'watersort' && id !== 'tetris' && (label || !entry.bestLabel)) {
        entry.bestLabel = label || `第${lvl}关`;
      }
    }
  }

  if (payload.clearedLevels !== undefined && payload.clearedLevels !== null) {
    const cl = toNullableNonNegInt(payload.clearedLevels);
    if (cl !== null && cl > 0 && (entry.clearedLevels === null || cl > entry.clearedLevels)) {
      entry.clearedLevels = cl;
    }
  } else if (id === 'watersort' && won) {
    entry.clearedLevels = Math.max(entry.clearedLevels ?? 0, entry.wins);
  }
  if (id === 'watersort' && entry.clearedLevels !== null && entry.clearedLevels > 0) {
    entry.bestLabel = `已通 ${entry.clearedLevels} 关`;
  }

  if (payload.streak !== undefined && payload.streak !== null) {
    const streak = toNullableNonNegInt(payload.streak);
    if (streak !== null) {
      if (entry.bestStreak === null || streak > entry.bestStreak) {
        entry.bestStreak = streak;
        if (label || !entry.bestLabel) {
          entry.bestLabel = label || `${streak}连胜`;
        }
      }
      if (sub && (sub.bestStreak === null || streak > sub.bestStreak)) {
        sub.bestStreak = streak;
        if (label || !sub.bestLabel) {
          sub.bestLabel = label || `${streak}连胜`;
        }
      }
    }
  }

  if (payload.fanTotal !== undefined && payload.fanTotal !== null) {
    const fan = toNullableNonNegInt(payload.fanTotal);
    if (fan !== null) {
      if (entry.bestFan === null || fan > entry.bestFan) entry.bestFan = fan;
      if (sub) {
        const sc = payload.score !== undefined && payload.score !== null ? toNonNegInt(payload.score, 0) : null;
        if (sub.bestFan === null || fan > sub.bestFan) {
          sub.bestFan = fan;
          sub.bestFanScore = sc;
        } else if (fan === sub.bestFan && sc !== null && (sub.bestFanScore === null || sc > sub.bestFanScore)) {
          sub.bestFanScore = sc;
        }
      }
    }
  }
  if (payload.isSelfDraw === true) entry.selfDraws += 1;
  if (payload.perfect === true) entry.perfectWins += 1;
  if (payload.blackjack === true) entry.blackjacks += 1;
  if (payload.draw === true) entry.draws += 1;
  if (payload.championship === true) entry.championships += 1;
  if (payload.maxTile !== undefined && payload.maxTile !== null) {
    const mt = toNullableNonNegInt(payload.maxTile);
    if (mt !== null && (entry.maxTile === null || mt > entry.maxTile)) entry.maxTile = mt;
  }
  if (payload.lines !== undefined && payload.lines !== null) {
    const ln = toNullableNonNegInt(payload.lines);
    if (ln !== null && (entry.bestLines === null || ln > entry.bestLines)) entry.bestLines = ln;
  }
  if (payload.tetrises !== undefined && payload.tetrises !== null) {
    const tc = toNonNegInt(payload.tetrises, 0);
    if (tc > 0) entry.tetrises += tc;
  }
  if (payload.snakeLength !== undefined && payload.snakeLength !== null) {
    const sl = toNullableNonNegInt(payload.snakeLength);
    if (sl !== null) {
      if (entry.bestLength === null || sl > entry.bestLength) entry.bestLength = sl;
      if (sub && (sub.bestLength === null || sl > sub.bestLength)) sub.bestLength = sl;
    }
  }
  if (payload.bestHand && sub) {
    const bh = cleanText(payload.bestHand, 24, '');
    if (bh) {
      const nextRank = getPokerHandRank(bh);
      const prevRank = getPokerHandRank(sub.bestHand);
      if (!sub.bestHand || nextRank > prevRank || (prevRank === 0 && nextRank > 0)) {
        sub.bestHand = bh;
      }
    }
  }

  if (label && !entry.bestLabel) {
    entry.bestLabel = label;
  }
  if (sub && label && !sub.bestLabel) {
    sub.bestLabel = label;
  }

  return target;
}

/**
 * Archive a mahjong winning-hand highlight with full outcome details
 * (`saved`, `replaced`, `duplicate`, `dropped`, `reason`).
 */
export function saveMahjongHighlight(records, event) {
  const target = ensureMutableRecords(records);
  if (!isPlainObject(event)) {
    return { records: target, saved: false, replaced: false, duplicate: false, dropped: null, reason: 'invalid' };
  }
  const item = normalizeHighlight({
    ...event,
    gameId: 'mahjong',
    createdAt: event.createdAt ?? Date.now(),
  });
  if (!item) {
    return { records: target, saved: false, replaced: false, duplicate: false, dropped: null, reason: 'invalid' };
  }
  const prevList = target.highlights.slice();
  const itemSig = highlightFingerprint(item);
  const alreadyExists = prevList.some((h) => h.id === item.id || highlightFingerprint(h) === itemSig);
  const nextList = sortAndTrimHighlights([...prevList, item]);
  target.highlights = nextList;

  if (alreadyExists) {
    return { records: target, saved: true, replaced: false, duplicate: true, dropped: null, reason: '' };
  }
  const kept = nextList.some((h) => h.id === item.id || highlightFingerprint(h) === itemSig);
  if (!kept) {
    return { records: target, saved: false, replaced: false, duplicate: false, dropped: item, reason: 'full' };
  }
  const nextIds = new Set(nextList.map((h) => h.id));
  const evicted = prevList.find((h) => !nextIds.has(h.id)) || null;
  return { records: target, saved: true, replaced: Boolean(evicted), duplicate: false, dropped: evicted, reason: '' };
}

/**
 * Archive a mahjong winning-hand highlight, deduplicating and retaining the top
 * 30 hands sorted by fanTotal desc, scoreDelta desc, createdAt desc.
 */
export function recordMahjongHighlight(records, event) {
  return saveMahjongHighlight(records, event).records;
}

/** Remove a saved mahjong highlight by ID (manual unfavorite). */
export function removeMahjongHighlight(records, highlightId) {
  const target = ensureMutableRecords(records);
  const id = cleanText(highlightId, 64, '');
  if (!id) return target;
  target.highlights = target.highlights.filter((item) => item.id !== id);
  return target;
}

/** Toggle whether a stored mahjong highlight is shared on the global wall. */
export function setHighlightShared(records, highlightId, shared) {
  const target = ensureMutableRecords(records);
  const id = cleanText(highlightId, 64, '');
  if (!id) return target;
  for (const item of target.highlights) {
    if (item.id === id) {
      item.shared = typeof shared === 'boolean' ? shared : !item.shared;
      break;
    }
  }
  return target;
}

/** Format cumulative duration in human-readable Chinese (`6小时24分` / `32分` / `45秒`). */
export function formatDuration(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '0分';
  const totalSeconds = Math.floor(n / 1000);
  if (totalSeconds <= 0) return '0分';
  if (totalSeconds < 60) return `${totalSeconds}秒`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours}小时${minutes}分` : `${hours}小时`;
  }
  return `${minutes}分`;
}

/**
 * Format elapsed seconds as `04:28` (default `'clock'`) or `48分19秒` (`style: 'zh'`).
 */
export function formatSeconds(sec, { style = 'clock' } = {}) {
  if (sec === null || sec === undefined || sec === '') return '--';
  const n = Number(sec);
  if (!Number.isFinite(n) || n < 0) return '--';
  const total = Math.floor(n);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (v) => String(v).padStart(2, '0');

  if (style === 'zh') {
    if (hours > 0) {
      return `${hours}小时${pad(minutes)}分${pad(seconds)}秒`;
    }
    if (minutes > 0) {
      return `${minutes}分${pad(seconds)}秒`;
    }
    return `${seconds}秒`;
  }

  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

function hasAnyGameActivity(entry) {
  return (
    entry.playMs > 0 ||
    entry.wins > 0 ||
    entry.played > 0 ||
    entry.bestScore !== null ||
    entry.bestTimeSec !== null ||
    entry.bestRankedTimeSec !== null ||
    entry.slowestTimeSec !== null ||
    entry.bestLevel !== null ||
    (entry.clearedLevels !== null && entry.clearedLevels > 0) ||
    entry.bestStreak !== null ||
    Boolean(entry.manor)
  );
}

/**
 * Build a sanitized, minimal JSON payload for `POST /api/sync` without leaking
 * internal UI state or unshared private highlights.
 */
export function buildSyncPayload(records) {
  const normalized = normalizeRecords(records);
  const activeGames = {};
  let totalWins = 0;
  let playedGamesCount = 0;
  let favoriteGameId = normalized.profile.avatarGameId || 'mahjong';
  let topScoreWeight = -1;

  for (const [gameId, entry] of Object.entries(normalized.games)) {
    if (!hasAnyGameActivity(entry)) continue;
    const cleanSubs = {};
    if (isPlainObject(entry.subs)) {
      for (const [sid, sub] of Object.entries(entry.subs)) {
        if (hasSubActivity(sub)) cleanSubs[sid] = { ...sub };
      }
    }
    activeGames[gameId] = {
      ...entry,
      ...(entry.manor ? { manor: { ...entry.manor } } : {}),
      ...(Object.keys(cleanSubs).length > 0 ? { subs: cleanSubs } : {}),
    };
    if (!entry.manor) delete activeGames[gameId].manor;
    if (Object.keys(cleanSubs).length === 0) delete activeGames[gameId].subs;
    totalWins += entry.wins;
    playedGamesCount += 1;
    const weight = entry.playMs > 0 ? entry.playMs : (entry.wins * 60_000 + entry.played * 1000);
    if (weight > topScoreWeight) {
      topScoreWeight = weight;
      favoriteGameId = gameId;
    }
  }

  const sharedHighlights = normalized.highlights
    .filter((item) => item.shared)
    .map((item) => ({
      id: item.id,
      gameId: item.gameId,
      presetId: item.presetId || inferMahjongPresetId('', item.presetName),
      presetName: item.presetName,
      fanTotal: item.fanTotal,
      scoreDelta: item.scoreDelta,
      fans: item.fans.slice(),
      handTiles: item.handTiles.slice(),
      melds: item.melds.map((m) => ({ type: m.type, tiles: m.tiles.slice() })),
      winTile: item.winTile,
      isSelfDraw: item.isSelfDraw,
      createdAt: item.createdAt,
    }));

  const chosenFav = normalized.profile.favoriteGameId || favoriteGameId;

  return {
    v: RECORDS_VERSION,
    playerId: normalized.profile.playerId,
    token: normalized.profile.token,
    profile: {
      nickname: normalized.profile.nickname || '匿名猫友',
      avatarGameId: normalized.profile.avatarGameId || 'mahjong',
      customAvatar: normalized.profile.customAvatar || '',
      favoriteGameId: chosenFav,
      bio: normalized.profile.bio || '',
    },
    summary: {
      totalPlayMs: normalized.totalPlayMs,
      totalWins,
      playedGamesCount,
      sharedHighlightsCount: sharedHighlights.length,
      favoriteGameId: chosenFav,
    },
    games: activeGames,
    highlights: sharedHighlights,
  };
}

function normalizeApiBase(apiBase) {
  const raw = typeof apiBase === 'string' && apiBase.trim() ? apiBase.trim() : DEFAULT_LEADERBOARD_API;
  return raw.replace(/\/+$/, '');
}

async function requestJson(url, options, fetchImpl, timeoutMs, signal) {
  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: '当前环境不支持网络请求' };
  }
  const safeTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? Math.floor(Number(timeoutMs))
    : LEADERBOARD_REQUEST_TIMEOUT_MS;
  try {
    return await withRequestSignal(signal, safeTimeout, async (requestSignal) => {
      const res = await fetchImpl(url, { ...options, signal: requestSignal });
      let data = null;
      try {
        if (typeof res?.json === 'function') {
          data = await res.json();
        } else if (typeof res?.text === 'function') {
          const text = await res.text();
          data = text ? JSON.parse(text) : null;
        }
      } catch (_) {
        data = null;
      }

      if (!res || !res.ok) {
        const status = Number(res?.status) || 0;
        const msg = (isPlainObject(data) && (data.error || data.message)) || `请求失败 (${status || 'network'})`;
        return { ok: false, status, error: String(msg) };
      }

      if (data === null) {
        return { ok: false, status: Number(res.status) || 200, error: '服务端返回数据格式异常' };
      }

      return { ok: true, status: Number(res.status) || 200, data };
    });
  } catch (err) {
    const isAbort = err?.name === 'AbortError';
    return {
      ok: false,
      error: isAbort ? '连接全服排行榜超时，请稍后再试' : (err?.message || '网络连接失败'),
    };
  }
}

/** Sync local player summary, best records and shared highlights to the cloud leaderboard. */
export async function syncToLeaderboard(
  records,
  {
    apiBase = DEFAULT_LEADERBOARD_API,
    fetchImpl = globalThis.fetch,
    timeoutMs = LEADERBOARD_REQUEST_TIMEOUT_MS,
    signal,
    clientSyncAt,
  } = {},
) {
  const payload = buildSyncPayload(records);
  if (Number.isInteger(clientSyncAt) && clientSyncAt > 0) {
    payload.clientSyncAt = clientSyncAt;
  }
  const url = `${normalizeApiBase(apiBase)}/api/sync`;
  const result = await requestJson(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    fetchImpl,
    timeoutMs,
    signal,
  );
  if (!result.ok) return result;
  const syncedAt = toNonNegInt(result.data?.syncedAt, Date.now()) || Date.now();
  return {
    ok: true,
    status: result.status,
    data: result.data,
    syncedAt,
  };
}

/** Fetch global leaderboard rankings, fun boards, and player cards from `/api/boards`. */
export async function fetchLeaderboardBoards({
  apiBase = DEFAULT_LEADERBOARD_API,
  fetchImpl = globalThis.fetch,
  timeoutMs = LEADERBOARD_REQUEST_TIMEOUT_MS,
  signal,
  rosterLimit = null,
  compact = false,
} = {}) {
  const params = [];
  if (Number.isInteger(rosterLimit) && rosterLimit > 0) params.push(`rosterLimit=${rosterLimit}`);
  if (compact) params.push('compact=1');
  const qs = params.length > 0 ? `?${params.join('&')}` : '';
  const url = `${normalizeApiBase(apiBase)}/api/boards${qs}`;
  return requestJson(
    url,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
    },
    fetchImpl,
    timeoutMs,
    signal,
  );
}
