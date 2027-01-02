const query = new URL(import.meta.url).search;
const {
  formatHoursShort, getLevelForXp, getPetSlotLimits, QUALITIES, getBatchOutputForHours, getPondOutputForHours, CROPS, PLOT_BUG_CHANCE, FERTILIZERS,
  AQUATICS, BAITS, PROCESSED_GOODS, getMasteryXpForHours, RECIPES, EXPEDITION_MAPS, PET_COATS,
  PET_PERSONALITIES, PET_TALENTS, TOWN_JOBS, STATION_AREA_NAMES, getActiveStationPets, getStationSpeedBonusPct, getPetDispatchMinStamina, canPetSwitchToTask, ITEMS,
  getStationSpeedBonus, getRecipeCookHours, computeRecipePricing, estimateCookQualityOutcome,
  STOVE_BURN_MIN_HOURS, STOVE_BURN_COOK_MULT, STOVE_BURNED_DISCOUNT, SHOWCASE_SLOT_CAPACITY, PREP_CABINET_CAPACITY,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const {
  HOUR_MS, MAX_FISH_KINGS, nextSeeded, makeUid, addInventory, creditGold, getAvailableInventory,
  createEmptyPondSlot, pumpProcessingLine, consumeInventory, refundConsumedLog, flattenConsumedLog, getManorFurnitureEffects,
  getMapPermBonuses, computeJobWage,
} = await import(new URL(`./helpers.js${query}`, import.meta.url).href);
const { getStationedKitchenPets, getStationedPondPets } = await import(new URL(`./animal-care.js${query}`, import.meta.url).href);

export function addXp(state, amount) {
  const add = Math.max(0, Math.floor(Number(amount) || 0));
  if (add <= 0) return;
  state.xp = (Number(state.xp) || 0) + add;
  const newLevel = getLevelForXp(state.xp);
  if (newLevel > state.level) {
    state.level = newLevel;
    syncUnlocksForLevel(state);
  }
}

export function syncUnlocksForLevel(state) {
  // 浅水池在 Lv.2 自动开放
  if (state.level >= 2 && state.ponds?.shallow && !state.ponds.shallow.unlocked) {
    state.ponds.shallow.unlocked = true;
  }
  // 地图按等级 + 前图首通同步解锁
  for (const map of Object.values(EXPEDITION_MAPS)) {
    const mState = state.expeditions.maps[map.id];
    if (!mState) continue;
    const prevDone = !map.prevMapId || (state.expeditions.maps[map.prevMapId]?.runs || 0) > 0;
    if (state.level >= map.unlockLevel && prevDone) {
      mState.unlocked = true;
    }
  }
}

/** 统计其他高优先级灶台预留的橱窗格数 */
function countReservedShowcaseSlots(state, forStove = null) {
  let reserved = 0;
  const slotCap = state.restaurant?.showcase?.slotCapacity || SHOWCASE_SLOT_CAPACITY;
  for (const s of state.restaurant?.stoves || []) {
    if (s.status !== 'cooking' && s.status !== 'ready') continue;
    if (!s.reserveShowcase) continue;
    if (forStove) {
      if (s.id === forStove.id) continue;
      if (forStove.reserveShowcase) {
        if (s.readyAt > forStove.readyAt) continue;
        if (s.readyAt === forStove.readyAt && s.id > forStove.id) continue;
      }
    }
    const rec = s.recipeId ? RECIPES[s.recipeId] : null;
    const expectedServings = s.readyServings > 0
      ? s.readyServings
      : (rec ? getBatchOutputForHours(rec.hours) * (s.batches || 1) : 1);
    reserved += Math.max(1, Math.ceil(expectedServings / slotCap));
  }
  return reserved;
}

/** 模拟将一定份数菜品放入橱窗/备餐柜（严格遵守单格/槽位/备餐柜上限及预留，且仅合并同价同状态槽位） */
export function simulatePlaceServings(state, recipeId, quality, servings, forStove = null, unitPrice = null, burned = false, doubleIngredients = false) {
  const showcase = state.restaurant.showcase;
  const slotCap = showcase.slotCapacity || SHOWCASE_SLOT_CAPACITY;
  const isBurned = Boolean(burned);
  const isDouble = Boolean(doubleIngredients);
  let existingSpace = 0;
  for (const s of showcase.slots) {
    if (s.recipeId === recipeId && s.quality === quality && Boolean(s.burned) === isBurned && Boolean(s.doubleIngredients) === isDouble && (unitPrice === null || s.unitPrice === unitPrice) && s.count < slotCap) {
      existingSpace += slotCap - s.count;
    }
  }
  const effectiveMaxSlots = Math.max(0, showcase.maxSlots - countReservedShowcaseSlots(state, forStove));
  const freeNewSlots = Math.max(0, effectiveMaxSlots - showcase.slots.length);
  const showcaseSpace = existingSpace + freeNewSlots * slotCap;
  if (showcaseSpace <= 0) {
    return { ok: false, reason: '橱窗已满', showcaseSpace: 0, existingSpace: 0, toShowcase: 0, toPrep: 0 };
  }
  const toShowcase = Math.min(servings, showcaseSpace);
  const toPrep = servings - toShowcase;
  if (toPrep > 0) {
    const prep = state.restaurant.prepCabinet;
    const prepUsed = (prep.items || []).reduce((sum, it) => sum + (it.count || 0), 0);
    const prepFree = Math.max(0, (prep.maxItems || PREP_CABINET_CAPACITY) - prepUsed);
    if (toPrep > prepFree) {
      return { ok: false, reason: '橱窗与备餐柜容量不足', showcaseSpace, existingSpace, toShowcase: 0, toPrep: 0 };
    }
  }
  return { ok: true, showcaseSpace, existingSpace, toShowcase, toPrep };
}

export function commitPlaceServings(state, recipeId, quality, servings, unitPrice, unitCost, nowMs, forStove = null, burned = false, doubleIngredients = false) {
  const showcase = state.restaurant.showcase;
  const slotCap = showcase.slotCapacity || SHOWCASE_SLOT_CAPACITY;
  const isBurned = Boolean(burned);
  const isDouble = Boolean(doubleIngredients);
  let remaining = servings;

  for (const s of showcase.slots) {
    if (remaining <= 0) break;
    if (s.recipeId === recipeId && s.quality === quality && Boolean(s.burned) === isBurned && Boolean(s.doubleIngredients) === isDouble && s.unitPrice === unitPrice && s.count < slotCap) {
      const add = Math.min(remaining, slotCap - s.count);
      const oldCount = s.count || 0;
      const oldCost = Number(s.unitCost) || 0;
      s.count = oldCount + add;
      s.unitCost = Math.round(((oldCount * oldCost + add * unitCost) / s.count) * 100) / 100;
      remaining -= add;
    }
  }

  const effectiveMaxSlots = Math.max(0, showcase.maxSlots - countReservedShowcaseSlots(state, forStove));
  while (remaining > 0 && showcase.slots.length < effectiveMaxSlots) {
    const put = Math.min(remaining, slotCap);
    const entry = {
      recipeId,
      quality,
      count: put,
      unitPrice,
      unitCost,
      addedAt: nowMs,
      salesProgress: 0,
      salesUnits: 0,
    };
    if (isBurned) entry.burned = true;
    if (isDouble) entry.doubleIngredients = true;
    showcase.slots.push(entry);
    remaining -= put;
  }

  if (remaining > 0) {
    const prep = state.restaurant.prepCabinet;
    const match = prep.items.find((it) => it.recipeId === recipeId && it.quality === quality && Boolean(it.burned) === isBurned && Boolean(it.doubleIngredients) === isDouble && it.unitPrice === unitPrice);
    if (match) {
      const oldCount = match.count || 0;
      const oldCost = Number.isFinite(match.unitCost) ? match.unitCost : unitCost;
      match.count = oldCount + remaining;
      match.unitCost = Math.round(((oldCount * oldCost + remaining * unitCost) / match.count) * 100) / 100;
    } else {
      const pEntry = { recipeId, quality, count: remaining, unitPrice, unitCost };
      if (isBurned) pEntry.burned = true;
      if (isDouble) pEntry.doubleIngredients = true;
      prep.items.push(pEntry);
    }
  }
}

/** 内部：计算灶台糊锅 7 折后的普通单价（严格整数） */
export function computeBurnedUnitPrice(state, recipeId, doubleIngredients = false) {
  const masteryXp = state.restaurant?.recipeMastery?.[recipeId]?.xp || 0;
  const baseNormal = computeRecipePricing(recipeId, masteryXp, 'normal', Boolean(doubleIngredients)).unitPrice;
  return Math.max(1, Math.round(baseNormal * STOVE_BURNED_DISCOUNT));
}

/** 内部：将出锅超时的灶台转为「糊菜降价（7 折）」状态 */
export function applyStoveBurnOutcome(state, stove) {
  if (!stove || !stove.recipeId) return;
  const recipe = RECIPES[stove.recipeId];
  const masteryXp = state.restaurant?.recipeMastery?.[stove.recipeId]?.xp || 0;
  const isDouble = Boolean(stove.doubleIngredients);
  const pricing = computeRecipePricing(stove.recipeId, masteryXp, 'normal', isDouble);
  stove.status = 'burned';
  stove.readyQuality = 'normal';
  stove.readyServings = stove.readyServings > 0
    ? stove.readyServings
    : pricing.batchOutput * (stove.batches || 1);
  stove.readyUnitPrice = computeBurnedUnitPrice(state, stove.recipeId, isDouble);
  const actualUnitCost = stove.actualInputCost > 0 && stove.readyServings > 0
    ? Math.round((stove.actualInputCost / stove.readyServings) * 100) / 100
    : pricing.unitCost;
  stove.readyUnitCost = stove.readyUnitCost > 0 ? stove.readyUnitCost : actualUnitCost;
  stove.readyMasteryXp = stove.readyMasteryXp > 0
    ? stove.readyMasteryXp
    : (recipe ? getMasteryXpForHours(recipe.hours) * (stove.batches || 1) : 1);
  stove.burnAt = 0;
}

/** 内部：锁定出锅料理品质与收益（只在出锅时刻触发一次） */
export function finalizeStoveReadyOutcome(state, stove, nowMs) {
  const recipe = RECIPES[stove.recipeId];
  if (!recipe) return;
  const mastery = state.restaurant.recipeMastery[recipe.id] || { xp: 0, cookedCount: 0, soldCount: 0, nameplateBought: false };
  const kitchenPets = getStationedKitchenPets(state);
  const hasFlameSense = kitchenPets.some((p) => (p.talents || []).includes('flame_sense'));
  const hasCareful = kitchenPets.some((p) => p.personality === 'careful');
  const hasFlavorKnack = kitchenPets.some((p) => (p.talents || []).includes('flavor_knack'));
  const hasCooking1 = kitchenPets.some((p) => (p.certs?.cooking || 0) >= 1);
  const isDouble = Boolean(stove.doubleIngredients);

  const dist = estimateCookQualityOutcome(recipe.id, mastery.xp, stove.qualityScore || 0, {
    flameSense: hasFlameSense,
    careful: hasCareful,
    doubleIngredients: isDouble,
  });
  const rng = nextSeeded(state);
  const roll = rng.next();
  const quality = roll < dist.primeProb
    ? 'prime'
    : (roll < dist.primeProb + dist.fineProb ? 'fine' : 'normal');
  const pricing = computeRecipePricing(recipe.id, mastery.xp, quality, isDouble);
  const servings = pricing.batchOutput * (stove.batches || 1);
  const baseMastery = getMasteryXpForHours(recipe.hours) * (stove.batches || 1);
  const masteryGain = Math.ceil(baseMastery * (hasFlavorKnack ? 1.20 : 1)) + (hasCooking1 ? 1 : 0);

  const cookMs = recipe.hours * (stove.batches || 1) * HOUR_MS;
  stove.status = 'ready';
  stove.readyQuality = quality;
  stove.readyServings = servings;
  stove.readyUnitPrice = pricing.unitPrice;
  stove.readyUnitCost = stove.actualInputCost > 0 && servings > 0
    ? Math.round((stove.actualInputCost / servings) * 100) / 100
    : pricing.unitCost;
  stove.readyMasteryXp = masteryGain;
  if (state.restaurant?.warmerUnlocked) {
    stove.burnAt = 0;
  } else {
    const baseGraceMs = Math.max(STOVE_BURN_MIN_HOURS * HOUR_MS, cookMs * STOVE_BURN_COOK_MULT);
    stove.burnAt = nowMs + (hasCooking1 ? Math.round(baseGraceMs * 1.25) : baseGraceMs);
  }
}

/** 内部：把炉灶成菜（含糊菜 7 折降价）放入橱窗（严格幂等，容量不足时不修改随机数或熟练度） */
export function tryServeStoveToShowcase(state, stove, nowMs) {
  if ((stove.status !== 'ready' && stove.status !== 'burned') || !stove.recipeId) return { ok: false, reason: '灶台未出锅' };
  const recipe = RECIPES[stove.recipeId];
  if (!recipe) return { ok: false, reason: '未知菜谱' };

  const isBurned = stove.status === 'burned';
  const isDouble = Boolean(stove.doubleIngredients);
  const existingMastery = state.restaurant.recipeMastery[recipe.id];
  const masteryXp = existingMastery?.xp || 0;
  const quality = isBurned ? 'normal' : (QUALITIES[stove.readyQuality] ? stove.readyQuality : 'normal');
  const pricing = computeRecipePricing(recipe.id, masteryXp, quality, isDouble);
  const servings = stove.readyServings > 0 ? stove.readyServings : pricing.batchOutput * (stove.batches || 1);
  const unitPrice = isBurned
    ? (stove.readyUnitPrice > 0 ? Math.min(stove.readyUnitPrice, computeBurnedUnitPrice(state, recipe.id, isDouble)) : computeBurnedUnitPrice(state, recipe.id, isDouble))
    : (stove.readyUnitPrice > 0 ? stove.readyUnitPrice : pricing.unitPrice);
  const unitCost = stove.readyUnitCost > 0 ? stove.readyUnitCost : pricing.unitCost;
  const gainedMastery = stove.readyMasteryXp > 0
    ? stove.readyMasteryXp
    : getMasteryXpForHours(recipe.hours) * (stove.batches || 1);

  const sim = simulatePlaceServings(state, recipe.id, quality, servings, stove, unitPrice, isBurned, isDouble);
  if (!sim.ok) {
    return { ok: false, reason: sim.reason };
  }

  commitPlaceServings(state, recipe.id, quality, servings, unitPrice, unitCost, nowMs, stove, isBurned, isDouble);

  const mastery = state.restaurant.recipeMastery[recipe.id] || { xp: 0, cookedCount: 0, soldCount: 0, nameplateBought: false };
  state.restaurant.recipeMastery[recipe.id] = mastery;
  mastery.xp += gainedMastery;
  mastery.cookedCount = (mastery.cookedCount || 0) + (stove.batches || 1);
  addXp(state, Math.max(4, recipe.hours * 3 * (stove.batches || 1)));

  stove.status = 'idle';
  stove.recipeId = null;
  stove.batches = 1;
  stove.doubleIngredients = false;
  stove.startedAt = 0;
  stove.readyAt = 0;
  stove.burnAt = 0;
  stove.qualityScore = 0;
  stove.readyQuality = null;
  stove.readyServings = 0;
  stove.readyUnitPrice = 0;
  stove.readyUnitCost = 0;
  stove.actualInputCost = 0;
  stove.readyMasteryXp = 0;
  stove.lastAutoServe = null;

  return { ok: true, served: servings, recipeName: recipe.name, quality, isBurned, isDouble, unitPrice };
}

export function resetPlotToEmpty(plot, preserveAutoRepeat = false) {
  plot.status = 'empty';
  plot.cropId = null;
  plot.batchHours = 0;
  plot.plantedAt = 0;
  plot.grownMs = 0;
  plot.lastTickAt = 0;
  plot.readyAt = 0;
  plot.witherAt = 0;
  plot.waterLevel = 1;
  plot.nextWaterDryAt = 0;
  plot.bugAt = 0;
  plot.hasBug = false;
  plot.antiBug = false;
  plot.fertilizerId = null;
  plot.lastAutoHarvest = null;
  if (!preserveAutoRepeat) plot.autoRepeat = false;
}

export function getPlotResponsiblePet(state, plotId) {
  const assignments = getStationedFarmAssignments(state);
  for (const { pet, plots } of assignments) {
    if (plots.some((pl) => pl.id === plotId)) return pet;
  }
  return null;
}

export function estimatePlotHarvestQty(state, plot, stationedPet = null) {
  if (!plot || !plot.cropId) return 0;
  const fert = plot.fertilizerId ? FERTILIZERS[plot.fertilizerId] : null;
  const pet = stationedPet || getPlotResponsiblePet(state, plot.id);
  let qty = getBatchOutputForHours(plot.batchHours);
  if (fert?.yieldBonus) qty = Math.round(qty * (1 + fert.yieldBonus));
  if (plot.hasBug) qty = Math.max(1, Math.round(qty * 0.8));
  if (pet?.talents?.includes('harvest_hand')) qty = Math.round(qty * 1.08);
  const hasSlowWarm = pet?.personality === 'slow_warm'
    || getActiveStationPets(state, 'farm').some((p) => p.personality === 'slow_warm');
  if (hasSlowWarm && (plot.batchHours || 0) >= 6) qty = Math.ceil(qty * 1.06);
  return qty;
}

/** 内部：收获成熟地块 */
export function harvestPlotInternal(state, plot, nowMs, stationedPet = null) {
  if (plot.status !== 'mature' || !plot.cropId) return null;
  const crop = CROPS[plot.cropId];
  const fert = plot.fertilizerId ? FERTILIZERS[plot.fertilizerId] : null;
  const perm = getMapPermBonuses(state);
  const rng = nextSeeded(state);
  const activePet = stationedPet || getPlotResponsiblePet(state, plot.id);
  const qty = estimatePlotHarvestQty(state, plot, activePet);

  let fineProb = 0.08 + (fert?.fineBonus || 0)
    + (activePet?.talents?.includes('soil_affinity') ? 0.08 : 0);
  let primeProb = 0.02 + (fert?.primeBonus || 0);
  const roll = rng.next();
  const quality = roll < primeProb ? 'prime' : (roll < primeProb + fineProb ? 'fine' : 'normal');

  addInventory(state, crop.id, qty, quality);

  // 珍稀作物首次收获解锁留种 + 保底返还 1 份种子
  if (crop.rare) {
    if (!state.expeditions.permanentDiscoveries.crops.includes(crop.id)) {
      state.expeditions.permanentDiscoveries.crops.push(crop.id);
    }
    let seedsBack = 1;
    const extraSeedProb = (fert?.rareSeedBonus || 0) + perm.rareSeedBonus;
    if (rng.chance(extraSeedProb)) seedsBack += 1;
    addInventory(state, `seed_${crop.id}`, seedsBack, 'normal');
  }

  addXp(state, Math.max(2, plot.batchHours * 2));

  const prevCropId = plot.cropId;
  const prevBatchHours = plot.batchHours;
  const prevAutoRepeat = plot.autoRepeat;

  resetPlotToEmpty(plot, true);

  return { cropId: prevCropId, cropName: crop.name, qty, quality, prevBatchHours, prevAutoRepeat };
}

/** 内部：种植地块 */
export function plantPlotInternal(state, plot, cropId, batchHours, fertilizerId, antiBug, autoRepeat, nowMs, stationedFarmer = null, opts = {}) {
  const crop = CROPS[cropId];
  if (!crop) return { ok: false, reason: '未知作物' };
  if (crop.unlockLevel > state.level) return { ok: false, reason: `需要庄园 Lv.${crop.unlockLevel}` };
  if (plot.status !== 'empty') return { ok: false, reason: '土地非空闲' };
  const hours = crop.batches.includes(batchHours) ? batchHours : crop.baseHours;
  if (!opts.skipSeedConsume) {
    const seedId = `seed_${cropId}`;
    const seedRes = consumeInventory(state, seedId, 1, 'normal', false);
    if (!seedRes.ok) return { ok: false, reason: `${crop.name}种子不足或受保护` };
  }

  const hasMoistureKeeper = stationedFarmer?.talents?.includes('leaf_bug_sense')
    || getActiveStationPets(state, 'farm').some((p) => p.talents?.includes('leaf_bug_sense'));
  let fert = null;
  if (fertilizerId && FERTILIZERS[fertilizerId]) {
    const hasFertStock = getAvailableInventory(state, fertilizerId) >= 1;
    const savedFert = hasFertStock && hasMoistureKeeper && nextSeeded(state).chance(0.15);
    if (savedFert || consumeInventory(state, fertilizerId, 1, 'normal', false).ok) {
      fert = FERTILIZERS[fertilizerId];
    }
  }
  let useAntiBug = false;
  if (antiBug) {
    if (consumeInventory(state, 'anti_bug_powder', 1, 'normal', false).ok) {
      useAntiBug = true;
    }
  }

  const hasAutoWaterFarmer = Boolean(stationedFarmer?.certs?.farming)
    || getStationedFarmAssignments(state, state.pets.filter((p) => p.status === 'station' && !p.sick && p.stamina > 5))
      .some(({ plots }) => plots.includes(plot));
  const waterIntervalHours = Math.max(4, Math.min(24, hours * 0.5) / (fert?.waterNeedFactor || 1)) * (hasMoistureKeeper ? 1.25 : 1);
  plot.status = 'growing';
  plot.cropId = cropId;
  plot.batchHours = hours;
  plot.plantedAt = nowMs;
  plot.grownMs = 0;
  plot.lastTickAt = nowMs;
  plot.readyAt = nowMs + hours * HOUR_MS;
  plot.witherAt = 0;
  plot.waterLevel = hasAutoWaterFarmer ? 1 : 0;
  plot.nextWaterDryAt = hasAutoWaterFarmer ? (nowMs + waterIntervalHours * HOUR_MS) : nowMs;
  plot.hasBug = false;
  plot.antiBug = useAntiBug;
  const willGetBug = !useAntiBug && nextSeeded(state).chance(PLOT_BUG_CHANCE);
  plot.bugAt = willGetBug ? (nowMs + Math.round(hours * 0.45 * HOUR_MS)) : 0;
  plot.fertilizerId = fert ? fert.id : null;
  plot.autoRepeat = Boolean(autoRepeat);
  plot.lastAutoHarvest = null;
  return { ok: true };
}

/** 内部：计算并锁定成熟鱼塘槽位的体型（普通 / 巨型 / 鱼王）与鱼王重量 */
export function finalizePondSlotOutcome(state, poolId, slot, nowMs, stationedPet = null, sharedRng = null) {
  if (!slot || slot.status !== 'mature' || !slot.fishId) return null;
  const aq = AQUATICS[slot.fishId];
  if (!aq) return null;
  const bait = BAITS[slot.baitId];
  const rng = sharedRng || nextSeeded(state);
  const effects = getManorFurnitureEffects(state, nowMs);
  const pondPets = getStationedPondPets(state);
  const maxHCert = pondPets.reduce((m, p) => Math.max(m, Number(p.certs?.husbandry) || 0), 0);
  const effectivePet = stationedPet || pondPets.find((p) => (p.talents || []).includes('water_listener')) || pondPets[0] || null;

  let giantProb = 0.08 + (bait?.giantBonus || 0) + (effectivePet?.talents?.includes('water_listener') ? 0.06 : 0) + (pondPets.some((p) => p.personality === 'brave') ? 0.04 : 0) + (effects.expWaterFindBonus || 0) + (maxHCert >= 4 ? 0.05 : 0);
  let kingProb = 0.015 + (bait?.kingBonus || 0) + (maxHCert >= 4 ? 0.02 : 0);
  if (slot.eventTriggered === 'giant_shadow' && !slot.dirtySinceMs) {
    giantProb += 0.25;
    kingProb += 0.04;
  }

  const roll = rng.next();
  if (roll < kingProb) {
    slot.readySizeType = 'king';
    slot.readyWeightKg = Math.round((aq.baseWeightKg * (2.6 + rng.next() * 1.4)) * 100) / 100;
  } else if (roll < kingProb + giantProb) {
    slot.readySizeType = 'giant';
    slot.readyWeightKg = null;
  } else {
    slot.readySizeType = 'normal';
    slot.readyWeightKg = null;
  }
  return { sizeType: slot.readySizeType, weightKg: slot.readyWeightKg };
}

/** 内部：收获成熟鱼塘槽位 */
export function harvestPondSlotInternal(state, poolId, slot, nowMs, claimKingMode = 'keep', stationedPet = null) {
  if (slot.status !== 'mature' || !slot.fishId) return null;
  const aq = AQUATICS[slot.fishId];
  const rng = nextSeeded(state);
  const perm = getMapPermBonuses(state);
  const pondPets = getStationedPondPets(state);
  const maxHCert = pondPets.reduce((m, p) => Math.max(m, Number(p.certs?.husbandry) || 0), 0);

  let qty = getPondOutputForHours(slot.batchHours);
  if (slot.dirtyYieldPenalty || (slot.dirtySinceMs && nowMs - slot.dirtySinceMs >= 24 * HOUR_MS)) {
    // 脏水持续超过 24h 减产 30%
    qty = Math.max(1, Math.round(qty * 0.7));
  }
  if (maxHCert >= 3) {
    // 按鱼种累计不足一条的奖励，避免每批两条的小鱼固定多送一条。
    const pool = state.ponds[poolId];
    const carry = pool.yieldCarryPct ??= {};
    const bonus = (carry[aq.id] || 0) + qty * 15;
    qty += Math.floor(bonus / 100);
    carry[aq.id] = bonus % 100;
  }
  if (slot.eventTriggered === 'feeding_frenzy') qty += 1;

  // 若老存档或直接构造的 mature 槽尚未预锁定体型，则在收获瞬间兜底锁定
  if (!slot.readySizeType) {
    finalizePondSlotOutcome(state, poolId, slot, nowMs, stationedPet, rng);
  }
  const sizeType = slot.readySizeType || 'normal';
  let quality = 'normal';
  let fishKingRecord = null;
  let kingGoldSold = 0;

  if (sizeType === 'king') {
    const pd = state.expeditions.permanentDiscoveries;
    const kingNo = Math.max(pd.fishKingTotalCount || 0, pd.fishKings.length || 0) + 1;
    pd.fishKingTotalCount = kingNo;
    if (!Array.isArray(pd.fishKingSpecies)) pd.fishKingSpecies = [];
    if (!pd.fishKingSpecies.includes(aq.id)) pd.fishKingSpecies.push(aq.id);

    const weight = Number(slot.readyWeightKg) > 0
      ? Number(slot.readyWeightKg)
      : Math.round((aq.baseWeightKg * (2.6 + rng.next() * 1.4)) * 100) / 100;
    fishKingRecord = {
      uid: makeUid(state, 'fk'),
      fishId: aq.id,
      fishName: aq.name,
      number: kingNo,
      weightKg: weight,
      title: aq.isFish ? `${aq.name}王·#${kingNo}` : `珍品${aq.name}·#${kingNo}`,
      caughtAt: nowMs,
      action: claimKingMode,
    };
    pd.fishKings.push(fishKingRecord);
    if (pd.fishKings.length > MAX_FISH_KINGS) {
      // 保留每个物种最重一条 + 最新记录至上限 60 条
      const bestBySpecies = new Map();
      for (const rec of pd.fishKings) {
        const prev = bestBySpecies.get(rec.fishId);
        if (!prev || rec.weightKg > prev.weightKg) bestBySpecies.set(rec.fishId, rec);
      }
      const keepSet = new Set(bestBySpecies.values());
      for (let idx = pd.fishKings.length - 1; idx >= 0 && keepSet.size < MAX_FISH_KINGS; idx--) {
        keepSet.add(pd.fishKings[idx]);
      }
      pd.fishKings = Array.from(keepSet).sort((a, b) => a.caughtAt - b.caughtAt).slice(-MAX_FISH_KINGS);
    }

    if (claimKingMode === 'sell') {
      kingGoldSold = aq.sellPrice * 4;
      creditGold(state, kingGoldSold);
    } else if (claimKingMode === 'release') {
      addXp(state, 35);
    }
    quality = 'prime';
    // 基础份依然给玩家一份食材
    addInventory(state, aq.id, qty, quality);
  } else if (sizeType === 'giant') {
    qty = Math.max(qty + 1, Math.round(qty * 1.5));
    quality = 'fine';
    addInventory(state, aq.id, qty, quality);
  } else {
    const fineUpgrade = maxHCert >= 2 && rng.chance(0.10);
    quality = fineUpgrade ? 'fine' : 'normal';
    addInventory(state, aq.id, qty, quality);
  }

  const extraRewards = [];

  // 珍稀水产首次收获解锁繁育 + 返还 1 鱼苗
  if (aq.rare) {
    if (!state.expeditions.permanentDiscoveries.fish.includes(aq.id)) {
      state.expeditions.permanentDiscoveries.fish.push(aq.id);
    }
    addInventory(state, `fry_${aq.id}`, 1, 'normal');
    extraRewards.push(`${aq.name}苗×1`);
  }

  // 池塘随机事件副产物
  if (slot.eventTriggered === 'pearl_shell') {
    addInventory(state, 'pearl', 1, 'normal');
    extraRewards.push('珍珠×1');
  }
  if (slot.eventTriggered === 'pond_relic') {
    addInventory(state, 'pond_relic', 1, 'normal');
    extraRewards.push('塘底旧物×1');
  }
  if (slot.eventTriggered === 'wild_fry') {
    const unlockedPoolFish = Object.values(AQUATICS).filter((f) => f.pool === poolId && !f.rare && (f.unlockLevel || 1) <= (state.level || 1));
    const commonPoolFish = unlockedPoolFish.length > 0
      ? unlockedPoolFish
      : Object.values(AQUATICS).filter((f) => f.pool === poolId && !f.rare);
    const gift = rng.pick(commonPoolFish);
    if (gift) {
      addInventory(state, `fry_${gift.id}`, 1, 'normal');
      extraRewards.push(`${gift.name}苗×1`);
    }
  }
  if (slot.eventTriggered === 'weed_bloom') {
    addInventory(state, 'waterweed', 2, 'normal');
    extraRewards.push('水草×2');
  }
  if (perm.pondWeedExtra > 0) {
    addInventory(state, 'waterweed', perm.pondWeedExtra, 'normal');
    extraRewards.push(`水草×${perm.pondWeedExtra}`);
  }

  addXp(state, Math.max(3, slot.batchHours * 2));

  const prevFishId = slot.fishId;
  const prevBaitId = slot.baitId;
  const prevAuto = slot.autoRepeat;

  Object.assign(slot, createEmptyPondSlot(slot.id));

  return {
    fishId: prevFishId,
    fishName: aq.name,
    qty,
    quality,
    sizeType,
    fishKingRecord,
    kingGoldSold,
    extraRewards,
    prevBaitId,
    prevAuto,
  };
}

/** 内部：孵化一枚咪芽蛋 */
export function hatchPetEggInternal(state, egg, customName, nowMs) {
  const rng = nextSeeded(state);
  const persKeys = Object.keys(PET_PERSONALITIES);
  const talentKeys = Object.keys(PET_TALENTS);
  const personality = rng.pick(persKeys);
  const innateTalent = rng.pick(talentKeys);
  const coat = PET_COATS[egg.coatId] || PET_COATS.cream_tabby;

  if (!state.expeditions.permanentDiscoveries.coats.includes(coat.id)) {
    state.expeditions.permanentDiscoveries.coats.push(coat.id);
  }

  const defaultNames = ['团栗', '豆包', '糯米', '奶泡', '栗子', '芝麻', '棉球', '小柑', '云团', '麦芽'];
  const name = (customName && String(customName).trim()) || `${defaultNames[state.pets.length % defaultNames.length]}${state.pets.length >= defaultNames.length ? state.pets.length + 1 : ''}`;

  const pet = {
    uid: makeUid(state, 'pet'),
    name,
    coatId: coat.id,
    personality,
    talents: [innateTalent],
    bornAt: nowMs,
    careAgeMs: 0,
    stage: 'sprout',
    stamina: 100,
    maxStamina: 100,
    cleanliness: 100,
    happiness: 100,
    sick: false,
    certs: { farming: 0, husbandry: 0, cooking: 0, exploration: 0 },
    jobHours: {},
    status: 'idle',
    stationRole: null,
    task: null,
    lastAssignment: null,
    memorialBought: false,
    totalExpeditions: 0,
  };
  state.pets.push(pet);
  if (!Array.isArray(state.recentHatched)) state.recentHatched = [];
  state.recentHatched.unshift({
    uid: pet.uid,
    name: pet.name,
    coatId: pet.coatId,
    personality: pet.personality,
    talent: innateTalent,
    hatchedAt: nowMs,
  });
  if (state.recentHatched.length > 5) state.recentHatched.length = 5;
  return pet;
}

/** 构造已扣料加工任务的输出列表 */
export function buildProcessedOutputs(state, g, qty, avgWeight) {
  const rng = nextSeeded(state);
  const procPets = getActiveStationPets(state, 'processing');
  const timidFineBonus = procPets.some((p) => p.personality === 'timid') ? 0.05 : 0;
  const outQuality = rng.chance(Math.min(0.55, avgWeight * 0.25 + timidFineBonus)) ? 'fine' : 'normal';
  const perm = getMapPermBonuses(state);
  const extraOut = g.id === 'dried_fruit' ? perm.driedFruitExtra * qty : 0;
  const bonusCraft = procPets.some((p) => p.talents?.includes('pastry_hand')) && rng.chance(0.08) ? 1 : 0;
  const outputs = [{ id: g.id, qty: g.outputQty * qty + extraOut + bonusCraft, quality: outQuality }];
  for (const bp of g.byproducts || []) {
    outputs.push({ id: bp.id, qty: bp.qty * qty, quality: 'normal' });
  }
  return outputs;
}

/** 开工时按当前驻守提速锁定时长，界面预览与实际排入任务共用。 */
export function getCookingDurationMs(state, recipe, batches) {
  return Math.max(60000, Math.round(getRecipeCookHours(recipe, batches) * HOUR_MS / (1 + getStationSpeedBonus(state, 'kitchen'))));
}

export function getProcessingDurationMs(state, baseHours, qty) {
  const speed = 1 + getStationSpeedBonus(state, 'processing');
  return Math.max(60000, Math.round((baseHours * qty * HOUR_MS) / speed));
}

/** 检查是否存在依赖等待中的加工任务 */
export function hasWaitingProcessingTasks(state) {
  for (const line of Object.values(state.processing || {})) {
    if ((line.tasks || []).some((t) => t.status === 'waiting_deps')) return true;
  }
  return false;
}

/** 将依赖等待中的任务拉起进入队列（当所需原料齐备时原子扣料并入列） */
export function promoteWaitingProcessingTasks(state, nowMs) {
  let promoted = 0;
  // 多轮扫描以支持同刻连环拉起（仅当库存已存在前置产物时）
  let changed = true;
  let iter = 0;
  while (changed && iter < 8) {
    changed = false;
    iter += 1;
    for (const [lineKey, line] of Object.entries(state.processing || {})) {
      for (const t of line.tasks) {
        if (t.status !== 'waiting_deps') continue;
        const g = PROCESSED_GOODS[t.recipeId];
        if (!g) continue;
        const prefQ = t.useQuality || 'normal';
        const consumedLog = [];
        let totalWeight = 0;
        let totalIngCount = 0;
        const missingDeps = [];

        for (const ing of g.ingredients) {
          const need = ing.qty * t.qty;
          const avail = getAvailableInventory(state, ing.id);
          if (avail < need) {
            missingDeps.push({ id: ing.id, need: need - avail });
          }
        }
        if (missingDeps.length > 0) {
          t.missingDeps = missingDeps;
          continue;
        }

        let failed = false;
        for (const ing of g.ingredients) {
          const res = consumeInventory(state, ing.id, ing.qty * t.qty, prefQ, false);
          if (!res.ok) {
            refundConsumedLog(state, consumedLog);
            failed = true;
            break;
          }
          consumedLog.push({ id: ing.id, consumed: res.consumed });
          totalWeight += res.qualityWeightSum;
          totalIngCount += ing.qty * t.qty;
        }
        if (failed) continue;

        const avgWeight = totalIngCount > 0 ? totalWeight / totalIngCount : 0;
        t.consumedInputs = flattenConsumedLog(consumedLog);
        t.outputs = buildProcessedOutputs(state, g, t.qty, avgWeight);
        t.durationMs = getProcessingDurationMs(state, g.hours, t.qty);
        t.status = 'queued';
        delete t.missingDeps;
        promoted += 1;
        changed = true;
      }
      pumpProcessingLine(state, lineKey, nowMs);
    }
  }
  return promoted;
}

/** 统一收取单个已完成加工任务（发且只发一次庄园经验，并推进依赖等待队列） */
export function collectProcessingJob(state, lineKey, task, nowMs) {
  if (!task || task.status !== 'done') return 0;
  if (task.collected) {
    const line = state.processing[lineKey];
    if (line) line.tasks = line.tasks.filter((t) => t !== task);
    return 0;
  }
  task.collected = true;
  let qty = 0;
  for (const out of task.outputs || []) {
    addInventory(state, out.id, out.qty, out.quality || 'normal');
    qty += out.qty;
  }
  addXp(state, 4);
  const line = state.processing[lineKey];
  if (line) {
    line.tasks = line.tasks.filter((t) => t !== task);
  }
  promoteWaitingProcessingTasks(state, nowMs);
  pumpProcessingLine(state, lineKey, nowMs);
  return qty;
}

export { pumpProcessingLine };

/** 为驻场农夫分配确定性固定地块索引 */
export function getStationedFarmAssignments(state, activeStationPets = getActiveStationPets(state, 'farm')) {
  const assignments = [];
  const usedPlots = new Set();
  for (const pet of activeStationPets) {
    if (pet.stationRole?.area !== 'farm') continue;
    const fCert = pet.certs?.farming || 0;
    if (fCert < 1) continue;
    const maxManage = fCert >= 4 ? 6 : (fCert >= 3 ? 4 : 2);
    const assigned = [];
    for (let idx = 0; idx < state.plots.length && assigned.length < maxManage; idx++) {
      if (!usedPlots.has(idx)) {
        usedPlots.add(idx);
        assigned.push(state.plots[idx]);
      }
    }
    assignments.push({ pet, plots: assigned });
  }
  return assignments;
}

/** 为驻场厨师分配确定性固定灶台索引（高级 1 口，大师 2 口） */
export function getStationedKitchenAssignments(state, activeStationPets) {
  const assignments = [];
  const usedStoves = new Set();
  for (const pet of activeStationPets) {
    if (pet.stationRole?.area !== 'kitchen') continue;
    const cCert = pet.certs?.cooking || 0;
    const maxServe = cCert >= 4 ? 2 : (cCert >= 3 ? 1 : 0);
    if (maxServe <= 0) continue;
    const assigned = [];
    for (let idx = 0; idx < state.restaurant.stoves.length && assigned.length < maxServe; idx++) {
      if (!usedStoves.has(idx)) {
        usedStoves.add(idx);
        assigned.push(state.restaurant.stoves[idx]);
      }
    }
    assignments.push({ pet, stoves: assigned });
  }
  return assignments;
}

export function assignPetStation({ state, command, t, fail, succeed }) {
  const pet = state.pets.find((p) => p.uid === command.petUid);
  if (!pet) return fail('咪芽不存在');
  if (!command.area) {
    if (pet.status === 'station') {
      pet.status = 'idle';
      pet.stationRole = null;
    } else if (pet.status === 'resting') {
      pet.status = 'idle';
    }
    return succeed(`已让 ${pet.name} 回到庭院`);
  }
  if (!canPetSwitchToTask(pet)) return fail('咪芽正在忙碌');
  if (!['farm', 'ranch', 'pond', 'processing', 'kitchen'].includes(command.area)) return fail('未知驻场区域');
  if (pet.sick) return fail('生病中无法驻场');
  if (pet.stamina <= 5) return fail('体力不足，请先喂食再驻场');
  const limits = getPetSlotLimits(state.level);
  const curStations = state.pets.filter((p) => p.status === 'station' && p.uid !== pet.uid).length;
  if (curStations >= limits.station) return fail(`当前等级最多同时驻场 ${limits.station} 只`);
  pet.status = 'station';
  pet.stationRole = { area: command.area };
  pet.lastAssignment = { type: 'station', area: command.area };
  const areaName = STATION_AREA_NAMES[command.area] || command.area;
  const speedPct = getStationSpeedBonusPct(state, command.area);
  return succeed(`${pet.name} 已驻守${areaName}（+${speedPct}% 速度）`);
}

export function startPetJob({ state, command, t, fail, succeed }) {
  const pet = state.pets.find((p) => p.uid === command.petUid);
  if (!pet || !canPetSwitchToTask(pet)) return fail('咪芽当前不可派遣打工');
  if (pet.sick || pet.stamina < getPetDispatchMinStamina(pet)) return fail('状态或体力不足');
  const limits = getPetSlotLimits(state.level);
  const activeJobs = state.pets.filter((p) => p.status === 'working').length;
  if (activeJobs >= limits.job) return fail(`同时打工名额已达上限（${limits.job}）`);

  const hours = Number(command.hours) || 2;
  const wageRes = computeJobWage(state, pet, command.jobId, hours);
  if (!wageRes.ok) return fail(wageRes.reason);

  const prevArea = pet.status === 'station' ? STATION_AREA_NAMES[pet.stationRole?.area] : '';
  const wasResting = pet.status === 'resting';
  pet.stationRole = null;
  pet.status = 'working';
  pet.task = {
    type: 'job',
    jobId: command.jobId,
    hours,
    wage: wageRes.wage,
    perkItemId: wageRes.perkItemId,
    perkQty: wageRes.perkQty,
    startedAt: t,
    finishAt: t + hours * HOUR_MS,
  };
  pet.lastAssignment = { type: 'job', jobId: command.jobId, hours };
  const perkNote = wageRes.perkItemId && wageRes.perkQty > 0 && ITEMS[wageRes.perkItemId]
    ? ` + ${ITEMS[wageRes.perkItemId].name}×${wageRes.perkQty}`
    : '';
  const switchNote = prevArea ? `，已自动撤离${prevArea}驻场` : (wasResting ? '，已自动结束休眠' : '');
  return succeed(`${pet.name} 前往「${TOWN_JOBS[command.jobId].name}」（${formatHoursShort(hours)}，预计 ${wageRes.wage} 金${perkNote}${switchNote}）`);
}
