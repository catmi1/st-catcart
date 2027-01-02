/**
 * 《猫窝物语》核心状态机与严格时间轴离线引擎 (Pure ES Module, Pure JSON State)
 * - 严格按真实事件发生时间戳顺序重放离线事件
 * - 同刻严格遵守：完成生产 → 自动收取与端菜 → 自动补充 → 恢复生产 → 判定逾期损失
 * - 幂等离线结算简报（pendingBrief + apply_safe_brief）
 * - 零剧情、零 NPC 对话、防死档破产兜底、纯 JSON 状态保证
 */

const query = new URL(import.meta.url).search;
const DATA = await import(new URL(`./data.js${query}`, import.meta.url).href);
const EXPEDITION = await import(new URL(`./expedition.js${query}`, import.meta.url).href);
const { getItemSellUnitPrice } = DATA;
const {
  getDayKey, getNextDayBoundaryMs, getClockParts, formatClockTime, getTotalInventory, getAvailableInventory,
  getPetJobHours, getManorFurnitureEffects, isEmergencySeedEligible, computeJobWage,
  getInsectBoxStatus, upgradeLegacyRestaurantState, isPondDirty, pondWaterPercent, canUsePondPurifier,
} = await import(new URL(`./engine/helpers.js${query}`, import.meta.url).href);
const { MAX_GOLD_INPUT, MAX_RESERVE_KEEP, createInitialCatnestState, isValidCatnestState, repairCatnestSave } = await import(new URL(`./engine/validate.js${query}`, import.meta.url).href);
const {
  getAnimalJuvenileRemainMs, getAnimalJuvenileSpeed, estimateAnimalProduceAt, getAnimalLifePercent,
  getEffectiveFeedHours, getStationedRanchPets, pondWaterFactor, pondWaterLeftMs, getStationedPondPets,
} = await import(new URL(`./engine/animal-care.js${query}`, import.meta.url).href);
const { getStationedFarmAssignments, getPlotResponsiblePet, estimatePlotHarvestQty, getCookingDurationMs, getProcessingDurationMs } = await import(new URL(`./engine/domain-ops.js${query}`, import.meta.url).href);
const {
  getRecipeStaticDependencyChain, getFarmAutoConfig, getSortedProcessingTargets,
  getAutomationDiagnostics, runImmediatePetAutomation,
} = await import(new URL(`./engine/automation.js${query}`, import.meta.url).href);
const { computeRecipeMaterialTree, getPendingAlerts, advanceCatnestTime } = await import(new URL(`./engine/timeline.js${query}`, import.meta.url).href);
const { dispatchCatnestCommand } = await import(new URL(`./engine/commands/index.js${query}`, import.meta.url).href);

export {
  DATA, EXPEDITION, getItemSellUnitPrice, MAX_GOLD_INPUT, MAX_RESERVE_KEEP, getDayKey,
  getNextDayBoundaryMs, getClockParts, formatClockTime, getTotalInventory, getAvailableInventory,
  getPetJobHours, getManorFurnitureEffects, createInitialCatnestState, isValidCatnestState, repairCatnestSave,
  computeRecipeMaterialTree, getPendingAlerts, advanceCatnestTime, isEmergencySeedEligible,
  getEffectiveFeedHours, getStationedRanchPets, pondWaterFactor, pondWaterLeftMs, getStationedPondPets,
  computeJobWage, dispatchCatnestCommand, getAnimalJuvenileRemainMs, getAnimalJuvenileSpeed, estimateAnimalProduceAt,
  getAnimalLifePercent, getStationedFarmAssignments, getPlotResponsiblePet, estimatePlotHarvestQty, getCookingDurationMs, getProcessingDurationMs,
  getInsectBoxStatus, upgradeLegacyRestaurantState, isPondDirty, pondWaterPercent, canUsePondPurifier,
  getRecipeStaticDependencyChain, getFarmAutoConfig, getSortedProcessingTargets,
  getAutomationDiagnostics, runImmediatePetAutomation,
};
