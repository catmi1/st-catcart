/**
 * Public Mahjong engine facade.
 *
 * The pure state machine lives in ./core/engine.js; this file only wires the
 * hot-reload query string and re-exports the stable v1 public surface plus the
 * v2 multi-slot save helpers. Existing imports keep working unchanged.
 */

const query = new URL(import.meta.url).search;
const core = await import(new URL(`./core/engine.js${query}`, import.meta.url).href);

export const {
  MAHJONG_STATE_VERSION,
  MAHJONG_SAVE_VERSION,
  INITIAL_SCORE,
  REACTION_TIMEOUT_MS,
  DEFAULT_MATCH_FORMAT,
  nextSeat,
  getChiCombos,
  createInitialMahjongState,
  getTurnLegalActions,
  dispatchMahjongCommand,
  assertTileConservation,
  isValidMahjongState,
  getSaveSlotKey,
  createMahjongSaveContainer,
  writeMahjongSaveSlot,
  getActiveMahjongState,
  normalizeMahjongSave,
  isValidMahjongSave,
} = core;