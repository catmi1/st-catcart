/**
 * Tile encoding and deterministic shuffle utilities for Chinese Mahjong.
 *
 * Tile IDs (0..33) — unchanged 136-tile core:
 *   0..8   : 1W..9W (万, suit 0)
 *   9..17  : 1T..9T (条, suit 1)
 *   18..26 : 1B..9B (筒, suit 2)
 *   27..30 : East, South, West, North (风, suit 3)
 *   31..33 : Red(中), Green(发), White(白) (箭, suit 3)
 *
 * Flower extension (34..41), only used by presets whose deck.hasFlowers is true:
 *   34..37 : 春 夏 秋 冬
 *   38..41 : 梅 兰 竹 菊
 */

export const TILE_KINDS = 34;
export const TOTAL_TILES = 136;

export const FLOWER_START = 34;
export const FLOWER_COUNT = 8;
export const ALL_TILE_KINDS = 42;
export const TOTAL_TILES_WITH_FLOWERS = 144;
export const FLOWER_TILES = Array.from({ length: FLOWER_COUNT }, (_, i) => FLOWER_START + i);

export const SUIT_WAN = 0;
export const SUIT_TIAO = 1;
export const SUIT_TONG = 2;
export const SUIT_HONOR = 3;
export const SUIT_FLOWER = 4;

export const DRAGON_TILES = [31, 32, 33];
export const WIND_TILES = [27, 28, 29, 30];
export const ORPHAN_TILES = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

const CN_NUMS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const HONOR_NAMES = ['东风', '南风', '西风', '北风', '红中', '发财', '白板'];
const HONOR_SHORT = ['东', '南', '西', '北', '中', '发', '白'];
const SUIT_CN = ['万', '条', '筒', '字'];
const SUIT_CODE = ['W', 'T', 'B', 'Z'];
export const FLOWER_NAMES = ['春', '夏', '秋', '冬', '梅', '兰', '竹', '菊'];
export const FLOWER_CODES = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8'];
const FLOWER_SHORT = ['春', '夏', '秋', '冬', '梅', '兰', '竹', '菊'];

export function isValidTileId(id) {
  // Historical contract: only the 34 regular tile kinds.
  return Number.isInteger(id) && id >= 0 && id < TILE_KINDS;
}

export function isValidAllTileId(id) {
  return Number.isInteger(id) && id >= 0 && id < ALL_TILE_KINDS;
}

export function isFlowerTile(id) {
  return Number.isInteger(id) && id >= FLOWER_START && id < ALL_TILE_KINDS;
}

export function tileMaxCopies(id) {
  if (isFlowerTile(id)) return 1;
  if (isValidTileId(id)) return 4;
  return 0;
}

export function tileSuit(id) {
  if (isFlowerTile(id)) return SUIT_FLOWER;
  if (id < 9) return SUIT_WAN;
  if (id < 18) return SUIT_TIAO;
  if (id < 27) return SUIT_TONG;
  return SUIT_HONOR;
}

export function tileRank(id) {
  if (id >= 27) return 0;
  return (id % 9) + 1;
}

export function isNumberTile(id) {
  return id >= 0 && id < 27;
}

export function isHonorTile(id) {
  return id >= 27 && id < 34;
}

export function isDragonTile(id) {
  return id >= 31 && id <= 33;
}

export function tileName(id) {
  if (isFlowerTile(id)) return FLOWER_NAMES[id - FLOWER_START];
  if (!isValidTileId(id)) return '?';
  if (id >= 27) return HONOR_NAMES[id - 27];
  return `${CN_NUMS[tileRank(id)]}${SUIT_CN[tileSuit(id)]}`;
}

export function tileShort(id) {
  if (isFlowerTile(id)) return FLOWER_SHORT[id - FLOWER_START];
  if (!isValidTileId(id)) return '?';
  if (id >= 27) return HONOR_SHORT[id - 27];
  return `${tileRank(id)}${SUIT_CODE[tileSuit(id)]}`;
}

export function tileFromCode(code) {
  const s = String(code || '').trim().toUpperCase();
  if (s === '春' || s === 'H1') return 34;
  if (s === '夏' || s === 'H2') return 35;
  if (s === '秋' || s === 'H3') return 36;
  if (s === '冬' || s === 'H4') return 37;
  if (s === '梅' || s === 'H5') return 38;
  if (s === '兰' || s === 'H6') return 39;
  if (s === '竹' || s === 'H7') return 40;
  if (s === '菊' || s === 'H8') return 41;
  const honorIdx = HONOR_SHORT.indexOf(s);
  if (honorIdx >= 0) return 27 + honorIdx;
  const m = /^([1-9])([WTB])$/.exec(s);
  if (!m) throw new Error(`Invalid tile code: ${code}`);
  const rank = Number(m[1]) - 1;
  const suitIdx = SUIT_CODE.indexOf(m[2]);
  return suitIdx * 9 + rank;
}

export function tilesFromCodes(list) {
  const arr = typeof list === 'string' ? list.trim().split(/\s+/).filter(Boolean) : list;
  return arr.map(tileFromCode);
}

/**
 * Builds a physical deck. `withHonors: false` keeps only the three numeric
 * suits (0..26, four copies each = 108 tiles), which is the 四川麻将 deck.
 * Flowers are appended after the regular tiles and remain single-copy.
 */
export function createFullDeck({ withFlowers = false, withHonors = true } = {}) {
  const deck = [];
  const regularKinds = withHonors ? TILE_KINDS : 27;
  for (let id = 0; id < regularKinds; id += 1) {
    deck.push(id, id, id, id);
  }
  if (withFlowers) {
    for (const id of FLOWER_TILES) deck.push(id);
  }
  return deck;
}

/** Historical alias: 136 tiles by default, 108 when honors are disabled. */
export function createDeck({ withFlowers = false, withHonors = true } = {}) {
  return createFullDeck({ withFlowers, withHonors });
}

export function countsFromTiles(tiles) {
  // 42 slots so callers can inspect flower counts without an out-of-bounds write.
  const counts = new Array(ALL_TILE_KINDS).fill(0);
  for (let i = 0; i < tiles.length; i += 1) {
    const id = tiles[i];
    if (Number.isInteger(id) && id >= 0 && id < ALL_TILE_KINDS) counts[id] += 1;
  }
  return counts;
}

export function sortTiles(tiles) {
  return [...tiles].sort((a, b) => a - b);
}

export function createSeededRng(seed = 123456789) {
  let s = (Number(seed) >>> 0) || 1;
  return function next() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleDeck(seed, { withFlowers = false, withHonors = true } = {}) {
  const deck = createFullDeck({ withFlowers, withHonors });
  const rng = createSeededRng(seed);
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}
