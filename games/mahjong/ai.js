/**
 * Public Mahjong AI facade (stable exports, hot-reload aware).
 * Implementation lives in ./core/ai.js and reads its budget from the active preset.
 */

const query = new URL(import.meta.url).search;
const core = await import(new URL(`./core/ai.js${query}`, import.meta.url).href);

export const {
  DEFAULT_AI_BUDGET_MS,
  createRedactedView,
  chooseTurnAction,
  chooseReactionAction,
  chooseDingqueSuit,
  guobiaoPotential,
  computeFanBonus,
} = core;