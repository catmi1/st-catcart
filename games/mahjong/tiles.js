/**
 * Tile encoding and deterministic shuffle utilities for 136-tile Chinese Mahjong.
 *
 * Tile IDs (0..33):
 *   0..8   : 1W..9W (万, suit 0)
 *   9..17  : 1T..9T (条, suit 1)
 *   18..26 : 1B..9B (筒, suit 2)
 *   27..30 : East, South, West, North (风, suit 3)
 *   31..33 : Red(中), Green(发), White(白) (箭, suit 3)
 */

export const TILE_KINDS = 34;
export const TOTAL_TILES = 136;

export const SUIT_WAN = 0;
export const SUIT_TIAO = 1;
export const SUIT_TONG = 2;
export const SUIT_HONOR = 3;

export const DRAGON_TILES = [31, 32, 33];
export const WIND_TILES = [27, 28, 29, 30];
export const ORPHAN_TILES = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

const CN_NUMS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const HONOR_NAMES = ['东风', '南风', '西风', '北风', '红中', '发财', '白板'];
const HONOR_SHORT = ['东', '南', '西', '北', '中', '发', '白'];
const SUIT_CN = ['万', '条', '筒', '字'];
const SUIT_CODE = ['W', 'T', 'B', 'Z'];

export function isValidTileId(id) {
  return Number.isInteger(id) && id >= 0 && id < TILE_KINDS;
}

export function tileSuit(id) {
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
  if (!isValidTileId(id)) return '?';
  if (id >= 27) return HONOR_NAMES[id - 27];
  return `${CN_NUMS[tileRank(id)]}${SUIT_CN[tileSuit(id)]}`;
}

export function tileShort(id) {
  if (!isValidTileId(id)) return '?';
  if (id >= 27) return HONOR_SHORT[id - 27];
  return `${tileRank(id)}${SUIT_CODE[tileSuit(id)]}`;
}

export function tileFromCode(code) {
  const s = String(code || '').trim().toUpperCase();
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

export function createFullDeck() {
  const deck = [];
  for (let id = 0; id < TILE_KINDS; id += 1) {
    deck.push(id, id, id, id);
  }
  return deck;
}

export function countsFromTiles(tiles) {
  const counts = new Array(TILE_KINDS).fill(0);
  for (let i = 0; i < tiles.length; i += 1) {
    counts[tiles[i]] += 1;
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

export function shuffleDeck(seed) {
  const deck = createFullDeck();
  const rng = createSeededRng(seed);
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}
