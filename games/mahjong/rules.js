/**
 * Backward-compatible Mahjong rules facade.
 *
 * Win-shape / tenpai / shanten logic now lives in ./core/shanten.js.
 * Hometown table-driven scoring lives in ./presets/hometown.js.
 * Every historical named export is preserved here for old callers/tests.
 *
 * Hot-reload: propagate the importer's cache-busting query string.
 */

const query = new URL(import.meta.url).search;

const shanten = await import(new URL(`./core/shanten.js${query}`, import.meta.url).href);
const hometown = await import(new URL(`./presets/hometown.js${query}`, import.meta.url).href);

export const {
  isThirteenOrphans,
  checkSevenPairs,
  decomposeStandardWin,
  canWin,
  getTenpaiWaits,
  getDiscardTenpaiHints,
  calculateStandardShanten,
  calculateSevenPairsShanten,
  calculateThirteenOrphansShanten,
  calculateShanten,
  calculateSpecialShanten,
  calculateGuobiaoShanten,
  isAllNotBy,
  isSevenStar,
  isCombinationDragon,
  isLianQiDui,
  canWinWithSpecials,
} = shanten;

export const {
  SCORE_CAP,
  PATTERN_TABLE,
  resolveBasePatterns,
  isMenQingMelds,
  countMissingSuits,
  computeSinglePayment,
  scoreWin,
} = hometown;