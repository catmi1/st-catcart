const query = new URL(import.meta.url).search;
const {
  QUALITIES, CROPS, PLOT_BUG_GROWTH_RATE, getBatchOutputForHours, ANIMALS, ANIMAL_PERSONALITIES,
  FEED_TROUGH_LEVELS, POND_POOLS, POND_DIRTY_PENALTY_HOURS, POND_DIRTY_SPOIL_HOURS, PROCESSED_GOODS, RECIPES, getPetStageForCareHours,
  getStationSpeedBonus, EXPANSION_COSTS, computeRecipePricing, getDishSalePrice,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const {
  HOUR_MS, DAY_MS, BRIEF_MIN_GAP_MS, SALES_PROGRESS_DENOM, STARTING_GOLD, creditGold, cloneState, getNextDayBoundaryMs,
  formatClockTime, getAvailableInventory, getManorFurnitureEffects, getInsectBoxStatus,
  migrateLegacyCommissions, migratePondWater, isPondDirty,
} = await import(new URL(`./helpers.js${query}`, import.meta.url).href);
const {
  getAnimalJuvenileRemainMs, getAnimalJuvenileSpeed, estimateAnimalProduceAt, getStationedRanchPets, getStationedKitchenPets,
  pondWaterFactor, pondWaterLeftMs, syncPondWaterSlots, canFeedFromTrough, canStationHelperFeedAnimal,
} = await import(new URL(`./animal-care.js${query}`, import.meta.url).href);
const { simulatePlaceServings, getStationedFarmAssignments, getStationedKitchenAssignments } = await import(new URL(`./domain-ops.js${query}`, import.meta.url).href);
const { canAutoFertilizePlot, canAutoPlantPlotNow, findNextAutoProcessingCandidate, canAutoCookStoveNow } = await import(new URL(`./automation.js${query}`, import.meta.url).href);
const { completeProduction, applyAutomationAndExpiry } = await import(new URL(`./timeline-step.js${query}`, import.meta.url).href);

/** 计算菜谱目标反推缺料树 */
export function computeRecipeMaterialTree(state, recipeId, batches = 1) {
  const recipe = RECIPES[recipeId];
  if (!recipe) return null;
  const count = Math.max(1, Math.floor(Number(batches) || 1));
  const missingRaw = {};
  const missingProcessed = {};
  const stepMap = new Map();
  const tempHave = {};

  function getTempAvail(id) {
    if (tempHave[id] === undefined) {
      tempHave[id] = getAvailableInventory(state, id);
    }
    return tempHave[id];
  }

  function resolveNeed(itemId, qtyNeeded, depth = 0) {
    const have = getTempAvail(itemId);
    const use = Math.min(have, qtyNeeded);
    tempHave[itemId] = have - use;
    const deficit = qtyNeeded - use;
    if (deficit <= 0) return;

    const proc = PROCESSED_GOODS[itemId];
    if (proc && depth < 4) {
      const crafts = Math.ceil(deficit / proc.outputQty);
      missingProcessed[itemId] = (missingProcessed[itemId] || 0) + deficit;
      // 递归解析原料后再登记本层（天然形成拓扑顺序：底层在前、高层在后）
      for (const ing of proc.ingredients) {
        resolveNeed(ing.id, ing.qty * crafts, depth + 1);
      }
      const existing = stepMap.get(itemId);
      if (existing) {
        existing.deficit += deficit;
        existing.craftsNeeded = Math.ceil(existing.deficit / proc.outputQty);
      } else {
        stepMap.set(itemId, {
          itemId,
          name: proc.name,
          deficit,
          craftsNeeded: crafts,
          hoursPerCraft: proc.hours,
          line: proc.line,
          depth,
        });
      }
    } else {
      missingRaw[itemId] = (missingRaw[itemId] || 0) + deficit;
    }
  }

  for (const ing of recipe.ingredients) {
    resolveNeed(ing.id, ing.qty * count, 0);
  }

  // 保持向后兼容的展示顺序（顶层优先）与拓扑排序供入队使用
  const topoSteps = Array.from(stepMap.values());
  const stepBreakdown = [...topoSteps].sort((a, b) => a.depth - b.depth);
  const batchOut = getBatchOutputForHours(recipe.hours) * count;
  return {
    recipeId,
    recipeName: recipe.name,
    batches: count,
    expectedServings: batchOut,
    canCookNow: Object.keys(missingRaw).length === 0 && Object.keys(missingProcessed).length === 0,
    missingProcessed,
    missingRaw,
    stepBreakdown,
    topoSteps,
  };
}

/** 查询当前高危提醒 */
export function getPendingAlerts(state, nowMsInput = Date.now()) {
  const nowMs = state?.pausedAtMs ? state.pausedAtMs : nowMsInput;
  const alerts = [];
  const soonWindowMs = 2 * HOUR_MS;

  for (const stove of state.restaurant?.stoves || []) {
    if (stove.status === 'burned') {
      alerts.push({ level: 'warn', kind: 'stove_burned', stoveId: stove.id, message: `灶台 ${stove.id + 1} 过火成糊菜（7折降价），可端出或清理` });
    } else if (stove.status === 'ready' && !state.restaurant?.warmerUnlocked && stove.burnAt > 0 && stove.burnAt - nowMs <= soonWindowMs) {
      alerts.push({ level: 'warn', kind: 'stove_soon', stoveId: stove.id, deadlineMs: stove.burnAt, message: `灶台 ${stove.id + 1} 将在 ${formatClockTime(stove.burnAt, nowMs)} 糊锅` });
    }
  }

  for (const plot of state.plots || []) {
    if (plot.status === 'withered') {
      alerts.push({ level: 'danger', kind: 'plot_withered', plotId: plot.id, message: `土地 #${plot.id + 1} 已枯萎` });
    } else if (plot.status === 'mature' && plot.witherAt - nowMs <= soonWindowMs) {
      alerts.push({ level: 'warn', kind: 'plot_wither_soon', plotId: plot.id, deadlineMs: plot.witherAt, message: `土地 #${plot.id + 1} 将在 ${formatClockTime(plot.witherAt, nowMs)} 枯萎` });
    } else if (plot.status === 'growing' && plot.waterLevel <= 0 && (plot.grownMs > 0 || (nowMs - (plot.plantedAt || 0)) >= 10 * 60_000)) {
      alerts.push({ level: 'warn', kind: 'plot_dry', plotId: plot.id, message: plot.grownMs <= 0 ? `土地 #${plot.id + 1} 刚种下，请浇水开始生长` : `土地 #${plot.id + 1} 缺水停长` });
    }
  }

  for (const animal of state.animals || []) {
    if (animal.hungrySinceMs && animal.fedUntilMs <= nowMs && animal.hungrySinceMs + 24 * HOUR_MS - nowMs <= 6 * HOUR_MS) {
      alerts.push({ level: 'danger', kind: 'animal_starve', animalUid: animal.uid, speciesId: animal.speciesId, message: `${animal.name} 断粮临近饿跑期限` });
    }
    if (animal.sick) {
      alerts.push({ level: 'warn', kind: 'animal_sick', animalUid: animal.uid, speciesId: animal.speciesId, message: `${animal.name} 生病需要治疗` });
    }
  }

  for (const [poolId, pool] of Object.entries(state.ponds || {})) {
    if (!pool.unlocked) continue;
    if (isPondDirty(pool)) {
      alerts.push({ level: 'warn', kind: 'pond_dirty', poolId, message: `${POND_POOLS[poolId].name} 需要清塘` });
    }
    for (const slot of pool.slots || []) {
      if (slot.status === 'spoiled') {
        alerts.push({ level: 'danger', kind: 'pond_spoiled', poolId, slotId: slot.id, message: `${POND_POOLS[poolId].name} #${slot.id + 1} 已报废` });
      }
    }
  }

  if (state.insectBox?.unlocked) {
    const { cap, count, near, full } = getInsectBoxStatus(state);
    if (full) {
      alerts.push({ level: 'warn', kind: 'insect_box_full', message: `诱虫箱已满 (${count}/${cap})，已停止产虫，请及时收取` });
    } else if (near) {
      alerts.push({ level: 'warn', kind: 'insect_box_nearly_full', message: `诱虫箱快满了 (${count}/${cap})，记得去收取` });
    }
  }

  for (const pet of state.pets || []) {
    if (pet.sick) {
      alerts.push({ level: 'warn', kind: 'pet_sick', petUid: pet.uid, message: `${pet.name} 生病需要宠物药剂` });
    }
  }

  return alerts;
}

/** 内部核心：推进连续销量（只处理到 dtMs，且不跨越天边界） */
function applyShowcaseSalesForInterval(state, curT, dtMs, briefCtx) {
  if (dtMs <= 0) return;
  const showcase = state.restaurant.showcase;
  const nonEmpty = showcase.slots.filter((s) => s && s.count > 0);
  if (nonEmpty.length === 0) return;

  const tierCfg = EXPANSION_COSTS.showcaseTiers[(showcase.salesTier || 1) - 1] || EXPANSION_COSTS.showcaseTiers[0];
  const rate10 = Math.round(tierCfg.ratePerHour * 10);
  const nSlots = nonEmpty.length;
  const kitchenPets = getStationedKitchenPets(state);
  const warmSalesMul = kitchenPets.some((p) => p.personality === 'warmhearted') ? 1.06 : 1;
  const useExactUnits = warmSalesMul === 1 && nSlots >= 1 && nSlots <= 8 && (840 % nSlots === 0);
  const hotCuisine = state.restaurant.dailyTrend?.hotCuisine;
  const recIds = state.restaurant.dailyTrend?.recommendedIds || [];
  const hasFlavorKnack = kitchenPets.some((p) => (p.talents || []).includes('flavor_knack'));

  for (const stack of nonEmpty) {
    const rec = RECIPES[stack.recipeId];
    if (!rec) continue;
    const isHot = rec.cuisine === hotCuisine;
    const isRec = recIds.includes(stack.recipeId);

    let sold = 0;
    const baseUnits = stack.salesUnits !== undefined
      ? Math.max(0, Math.round(stack.salesUnits))
      : Math.max(0, Math.round((stack.salesProgress || 0) * SALES_PROGRESS_DENOM));
    const deltaUnits = useExactUnits
      ? Math.round(dtMs * (840 / nSlots) * rate10 * (isHot ? 5 : 4))
      : Math.round(dtMs * (SALES_PROGRESS_DENOM * tierCfg.ratePerHour * (isHot ? 1.25 : 1.0) * warmSalesMul) / (nSlots * HOUR_MS));
    const nextUnits = baseUnits + Math.max(0, deltaUnits);
    sold = Math.min(stack.count, Math.floor(nextUnits / SALES_PROGRESS_DENOM));
    const remUnits = Math.max(0, Math.round(nextUnits - sold * SALES_PROGRESS_DENOM));
    stack.salesUnits = stack.count - sold > 0 ? remUnits : 0;
    stack.salesProgress = Math.round((stack.salesUnits / SALES_PROGRESS_DENOM) * 1e9) / 1e9;

    if (sold > 0) {
      stack.count -= sold;
      const unitSalePrice = getDishSalePrice(stack.unitPrice, isRec, isHot, hasFlavorKnack);
      const rev = sold * unitSalePrice;
      const unitCostCents = Math.round((stack.unitCost || 0) * 100);
      creditGold(state, rev);

      const hist = state.restaurant.salesHistory;
      hist.todayRevenue += rev;
      hist.todayCostCents = (hist.todayCostCents ?? Math.round((hist.todayCost || 0) * 100)) + unitCostCents * sold;
      hist.todayCost = Math.round(hist.todayCostCents / 100);
      hist.todayProfit = Math.round((hist.todayRevenue * 100 - hist.todayCostCents) / 100);
      hist.todaySold += sold;
      hist.totalSold += sold;
      hist.totalRevenue += rev;
      hist.byRecipe[stack.recipeId] = (hist.byRecipe[stack.recipeId] || 0) + sold;

      const m = state.restaurant.recipeMastery[stack.recipeId];
      if (m) m.soldCount = (m.soldCount || 0) + sold;

      if (briefCtx) {
        briefCtx.restaurantSold += sold;
        briefCtx.restaurantRevenue += rev;
      }
    }
  }
  // 清理已售空槽位
  showcase.slots = showcase.slots.filter((s) => s && s.count > 0);
}

/** 统一计算咪芽各状态下的体力 / 清洁 / 心情每小时衰减率：在家慢，不在家干活（驻场/学习/打工/探险）大幅消耗 */
export function getPetDrainRates(pet, effects) {
  if (!pet || pet.status === 'resting') {
    return { stamina: 0, clean: 0, happy: 0 };
  }
  const fatigueMult = Math.max(
    0.4,
    1
      - (pet.status === 'station' ? effects?.stationFatigueReduce || 0 : pet.status === 'working' ? effects?.jobFatigueReduce || 0 : 0)
      - (effects?.hungerDrainReduce || 0),
  );
  const cleanMult = Math.max(0.5, 1 - (effects?.cleanDrainReduce || 0));
  const happyMult = Math.max(0.5, 1 - (effects?.happyDecayReduce || 0));
  switch (pet.status) {
    case 'station': {
      const area = pet.stationRole?.area || 'farm';
      if (area === 'kitchen' || area === 'processing') {
        // 室内守灶/加工：耗体力和心情为主，洁净掉得较慢
        return { stamina: 4.75 * fatigueMult, clean: 2.75 * cleanMult, happy: 3.75 * happyMult };
      }
      // 室外菜园/牧场/鱼塘：泥土与水塘最易弄脏，体力次之，心情掉得慢
      return { stamina: 3.5 * fatigueMult, clean: 5.75 * cleanMult, happy: 2.25 * happyMult };
    }
    case 'studying':
      // 学习：烧脑心情掉最狠，体力第二，坐教室几乎不脏
      return { stamina: 5.25 * fatigueMult, clean: 1.0 * cleanMult, happy: 7.25 * happyMult };
    case 'working':
      // 打工：干活累且上班较闷，洁净中等消耗
      return { stamina: 6.25 * fatigueMult, clean: 2.75 * cleanMult, happy: 5.5 * happyMult };
    case 'expedition':
      // 探险：翻山越岭最累最脏，但出门玩心情几乎不掉
      return { stamina: 7.25 * fatigueMult, clean: 6.5 * cleanMult, happy: 1.5 * happyMult };
    case 'recovering':
      return { stamina: 0, clean: 0.5 * cleanMult, happy: 0.25 * happyMult };
    case 'idle':
    default:
      return { stamina: 0.75 * fatigueMult, clean: 0.5 * cleanMult, happy: 0.25 * happyMult };
  }
}

/** 计算给定时间点下一个离散事件时间戳 */
function findNextDiscreteEventMs(state, curT, maxT) {
  let nextT = maxT;
  const dayBound = getNextDayBoundaryMs(curT);
  if (dayBound < nextT) nextT = dayBound;
  if (state.commissions) {
    let maxCommissionDeadline = 0;
    for (const group of [state.commissions.basic, state.commissions.bulk, state.commissions.pro, state.commissions.weave]) {
      for (const c of group || []) {
        if (Number.isFinite(c?.deadlineMs) && c.deadlineMs > maxCommissionDeadline) {
          maxCommissionDeadline = c.deadlineMs;
        }
      }
    }
    if (maxCommissionDeadline > curT && maxCommissionDeadline < nextT) {
      nextT = maxCommissionDeadline;
    }
  }
  const effects = getManorFurnitureEffects(state, curT);

  // 72h 布品到期边界
  if ((state.clothCare?.beddingUntilMs || 0) > curT && state.clothCare.beddingUntilMs < nextT) {
    nextT = state.clothCare.beddingUntilMs;
  }
  if ((state.clothCare?.cushionUntilMs || 0) > curT && state.clothCare.cushionUntilMs < nextT) {
    nextT = state.clothCare.cushionUntilMs;
  }

  const activeStationPets = (state.pets || []).filter((p) => p.status === 'station' && !p.sick && p.stamina > 5);

  // 刚派驻、补货、填槽后已有可执行项。先结算这些工作，不能等到下一次产出或刷新。
  const soon = Math.min(nextT, curT + 1);
  let needGoldForAutoBuy = false;
  for (const { pet, plots } of getStationedFarmAssignments(state, activeStationPets)) {
    const tier = pet.certs.farming;
    for (const plot of plots) {
      if (tier >= 3 && plot.status === 'mature' && plot.cropId && CROPS[plot.cropId]) return soon;
      if (tier >= 4 && plot.status === 'empty' && plot.autoPlan?.enabled) {
        const plantCk = canAutoPlantPlotNow(state, plot, pet);
        if (plantCk.ok) return soon;
        if (plantCk.blockedByGold) needGoldForAutoBuy = true;
      }
      if (plot.status !== 'growing') continue;
      if (plot.waterLevel <= 0 || (tier >= 2 && plot.hasBug)) return soon;
      if (tier >= 2 && !plot.fertilizerId && canAutoFertilizePlot(plot) && getAvailableInventory(state, 'basic_compost') >= 1) return soon;
    }
  }
  if (activeStationPets.some((p) => p.stationRole?.area === 'processing' && p.certs?.cooking >= 2)) {
    if (Object.values(state.processing).some((line) => line.tasks.some((task) => task.status === 'done' && !task.collected))) return soon;
    if (findNextAutoProcessingCandidate(state)) return soon;
  }
  if (state.insectBox?.unlocked) {
    const { full } = getInsectBoxStatus(state);
    const hasInsectKeeper = activeStationPets.some(
      (p) => (p.stationRole?.area === 'ranch' || p.stationRole?.area === 'pond') && (p.certs?.husbandry || 0) >= 1,
    );
    if (hasInsectKeeper && full) return soon;
  }
  const pondKeepers = activeStationPets.filter((p) => p.stationRole?.area === 'pond'
    || (p.stationRole?.area === 'ranch' && p.certs?.husbandry >= 4));
  const canCleanPond = pondKeepers.some((p) => p.certs?.husbandry >= 2
    && (p.stamina >= 8 || getAvailableInventory(state, 'water_purifier') > 0));
  const canHarvestPond = pondKeepers.some((p) => p.certs?.husbandry >= 3);
  if ((canCleanPond || canHarvestPond) && Object.values(state.ponds).some((pool) => pool.unlocked
    && pool.slots.some((slot) => (slot.status === 'growing' && slot.dirtySinceMs && canCleanPond)
      || (slot.status === 'mature' && canHarvestPond)))) return soon;

  // 驻场厨师看管的已出锅或自动做菜空闲灶台：有空位立刻在 curT + 1 处理，满窗则登记等待腾位
  const waitingServeSlots = [];
  for (const { stoves: assignedStoves } of getStationedKitchenAssignments(state, activeStationPets)) {
    for (const stove of assignedStoves) {
      if (stove.status === 'ready' && stove.recipeId) {
        const rec = RECIPES[stove.recipeId];
        if (!rec) continue;
        const existingMastery = state.restaurant.recipeMastery[rec.id];
        const masteryXp = existingMastery?.xp || 0;
        const quality = QUALITIES[stove.readyQuality] ? stove.readyQuality : 'normal';
        const isDouble = Boolean(stove.doubleIngredients);
        const pricing = computeRecipePricing(rec.id, masteryXp, quality, isDouble);
        const servings = stove.readyServings > 0 ? stove.readyServings : pricing.batchOutput * (stove.batches || 1);
        const unitPrice = stove.readyUnitPrice > 0 ? stove.readyUnitPrice : pricing.unitPrice;
        const sim = simulatePlaceServings(state, rec.id, quality, servings, stove, unitPrice, false, isDouble);
        if (sim.ok) {
          if (curT + 1 < nextT) nextT = curT + 1;
        } else {
          waitingServeSlots.push({ recipeId: rec.id, quality, unitPrice, doubleIngredients: isDouble });
        }
      } else if (stove.status === 'idle' && stove.autoPlan?.enabled) {
        const ck = canAutoCookStoveNow(state, stove);
        if (ck.ok) {
          if (curT + 1 < nextT) nextT = curT + 1;
        } else if (ck.blockedByShowcase) {
          waitingServeSlots.push({ recipeId: ck.recipeId, quality: ck.quality, unitPrice: ck.unitPrice, doubleIngredients: Boolean(ck.doubleIngredients) });
        }
      }
    }
  }

  // 橱窗售罄时刻 & 等待端菜灶台的腾位时刻
  const showcase = state.restaurant.showcase;
  const nonEmpty = showcase.slots.filter((s) => s && s.count > 0);
  if (nonEmpty.length > 0) {
    const tierCfg = EXPANSION_COSTS.showcaseTiers[(showcase.salesTier || 1) - 1] || EXPANSION_COSTS.showcaseTiers[0];
    const rate10 = Math.round(tierCfg.ratePerHour * 10);
    const nSlots = nonEmpty.length;
    const warmSalesMul = getStationedKitchenPets(state).some((p) => p.personality === 'warmhearted') ? 1.06 : 1;
    const useExactUnits = warmSalesMul === 1 && nSlots >= 1 && nSlots <= 8 && (840 % nSlots === 0);
    const hotCuisine = state.restaurant.dailyTrend?.hotCuisine;

    for (const s of nonEmpty) {
      const rec = RECIPES[s.recipeId];
      const isHot = rec?.cuisine === hotCuisine;
      let sellOutT = maxT;
      let nextUnitSaleT = maxT;
      const needUnitCheck = needGoldForAutoBuy || waitingServeSlots.some(
        (w) => w.recipeId === s.recipeId && w.quality === s.quality && w.unitPrice === s.unitPrice && Boolean(w.doubleIngredients) === Boolean(s.doubleIngredients),
      );
      const baseUnits = s.salesUnits !== undefined
        ? Math.max(0, Math.round(s.salesUnits))
        : Math.max(0, Math.round((s.salesProgress || 0) * SALES_PROGRESS_DENOM));
      if (useExactUnits) {
        const hot4 = isHot ? 5 : 4;
        const remainUnits = Math.max(1, s.count * SALES_PROGRESS_DENOM - baseUnits);
        const unitRatePerMs = (840 / nSlots) * rate10 * hot4;
        if (unitRatePerMs > 0) {
          sellOutT = curT + Math.ceil(remainUnits / unitRatePerMs);
          if (needUnitCheck) {
            const oneUnitNeeded = Math.max(1, SALES_PROGRESS_DENOM - baseUnits);
            nextUnitSaleT = curT + Math.ceil(oneUnitNeeded / unitRatePerMs);
          }
        }
      } else {
        const rate = ((tierCfg.ratePerHour / nSlots) / HOUR_MS) * (isHot ? 1.25 : 1.0) * warmSalesMul;
        const curProgress = baseUnits / SALES_PROGRESS_DENOM;
        if (rate > 0) {
          const remain = Math.max(0.0001, s.count - curProgress);
          sellOutT = Math.ceil(curT + remain / rate);
          if (needUnitCheck) {
            const oneRemain = Math.max(0.0001, 1 - curProgress);
            nextUnitSaleT = Math.ceil(curT + oneRemain / rate);
          }
        }
      }
      if (sellOutT > curT && sellOutT < nextT) nextT = sellOutT;
      if (nextUnitSaleT > curT && nextUnitSaleT < nextT) nextT = nextUnitSaleT;
    }
  }

  // 作物地块生长与枯萎边界
  const farmSpeed = 1 + getStationSpeedBonus(state, 'farm');
  for (const plot of state.plots) {
    if (plot.status === 'growing') {
      if (plot.waterLevel > 0 && plot.nextWaterDryAt > curT && plot.nextWaterDryAt < nextT) {
        nextT = plot.nextWaterDryAt;
      }
      if (!plot.hasBug && !plot.antiBug && plot.bugAt > curT && plot.bugAt < nextT) {
        nextT = plot.bugAt;
      }
      if (plot.waterLevel > 0) {
        const rate = (plot.hasBug ? PLOT_BUG_GROWTH_RATE : 1) * farmSpeed;
        const remMs = Math.max(1, plot.batchHours * HOUR_MS - plot.grownMs);
        const estReady = curT + Math.ceil(remMs / rate);
        if (estReady < nextT) nextT = estReady;
      }
    } else if (plot.status === 'mature') {
      if (plot.witherAt > curT && plot.witherAt < nextT) nextT = plot.witherAt;
    }
  }

  // 诱虫箱
  if (state.insectBox?.unlocked) {
    if (!getInsectBoxStatus(state).full) {
      const boxTick = state.insectBox.lastProducedAt + 6 * HOUR_MS;
      if (boxTick > curT && boxTick < nextT) nextT = boxTick;
    }
  }

  // 牧场动物（口粮、生产、寿命分界、清洁阈值与生病检查、治愈）
  const ranchPets = getStationedRanchPets(state);
  const ranchHelpers = activeStationPets.filter(
    (p) => p.stationRole?.area === 'ranch' || (p.stationRole?.area === 'pond' && (p.certs?.husbandry || 0) >= 4),
  );
  const hasRanchFeedHelper = ranchHelpers.some((p) => (p.certs?.husbandry || 0) >= 1);
  const troughLv = Number(state.feedTroughLevel) || 0;
  const troughHours = (troughLv > 0 ? FEED_TROUGH_LEVELS[troughLv - 1]?.hours : 48) || 48;
  const hasAnimalFriend = ranchPets.some((p) => (p.talents || []).includes('animal_friend'));
  const hasCollector = ranchHelpers.some((p) => p.certs?.husbandry >= 3);
  const hasCleanKeeper = ranchHelpers.some((p) => (p.certs?.husbandry || 0) >= 2);
  const hasGentleCare = ranchPets.some((p) => (p.talents || []).includes('gentle_care'));
  const ranchSpeed = 1 + getStationSpeedBonus(state, 'ranch');
  const ranchJuvSpeed = getAnimalJuvenileSpeed(state, ranchPets);

  for (const a of state.animals) {
    if (a.removed) continue;
    const sp = ANIMALS[a.speciesId];
    const fedUntilInt = Math.ceil(a.fedUntilMs || 0);
    if ((a.fedUntilMs <= curT && canFeedFromTrough(state, a))
      || (hasCleanKeeper && a.cleanliness <= 70)
      || (a.sick && hasGentleCare && !a.sickRecoverAt)
      || (hasCollector && Object.values(a.pendingProducts).some((n) => n > 0))) return soon;
    if (hasRanchFeedHelper) {
      const tFeed6h = fedUntilInt - 6 * HOUR_MS;
      if (tFeed6h > curT && tFeed6h < nextT) {
        nextT = tFeed6h;
      } else if (tFeed6h <= curT && a.fedUntilMs < curT + troughHours * HOUR_MS && canStationHelperFeedAnimal(state, a, curT)) {
        if (curT + 1 < nextT) nextT = curT + 1;
      }
    }
    if (fedUntilInt > curT && fedUntilInt < nextT) nextT = fedUntilInt;
    const starveBase = a.hungrySinceMs || (a.fedUntilMs <= curT ? fedUntilInt : null);
    if (starveBase !== null) {
      const starveAt = Math.ceil(starveBase) + 24 * HOUR_MS;
      if (starveAt > curT && starveAt < nextT) nextT = starveAt;
    }
    if (!a.sick && a.fedUntilMs > curT && a.nextProduceAt > curT) {
      const prodT = estimateAnimalProduceAt(state, a, curT, ranchPets);
      if (prodT > curT && prodT < nextT) nextT = prodT;
    }
    // 寿命阶段切换边界（幼年期受驻守与温柔照护共同提速影响）
    if (sp) {
      const juvRem = getAnimalJuvenileRemainMs(a, curT);
      if (juvRem > 0 && !a.sick && a.fedUntilMs > curT) {
        const juvDoneT = curT + Math.ceil(juvRem / ranchJuvSpeed);
        if (juvDoneT > curT && juvDoneT < nextT) nextT = juvDoneT;
      }
      const boostMs = Math.min(sp.lifeDays[0] * DAY_MS, Math.max(0, Number(a.growthBoostMs) || 0));
      for (const d of sp.lifeDays) {
        const lifeT = Math.ceil(a.bornAt + d * DAY_MS - boostMs);
        if (lifeT > curT && lifeT < nextT) nextT = lifeT;
      }
    }
    // 清洁度衰减边界（70 自动清洁、30 触发脏乱生病检查）
    const pers = ANIMAL_PERSONALITIES[a.personality] || {};
    const cleanDecayPerHour = 1.2 * (pers.cleanDecayFactor || 1.0) * (hasAnimalFriend ? 0.85 : 1.0);
    if (cleanDecayPerHour > 0) {
      if (hasCleanKeeper && a.cleanliness > 70) {
        const tClean70 = curT + Math.ceil(((a.cleanliness - 70) / cleanDecayPerHour) * HOUR_MS);
        if (tClean70 > curT && tClean70 < nextT) nextT = tClean70;
      }
      if (!a.sick && a.cleanliness > 30) {
        const tDirty30 = curT + Math.ceil(((a.cleanliness - 30) / cleanDecayPerHour) * HOUR_MS);
        if (tDirty30 > curT && tDirty30 < nextT) nextT = tDirty30;
      }
    }
    if (!a.sick && (a.cleanliness ?? 100) <= 30 && a.dirtyCheckAt > curT && a.dirtyCheckAt < nextT) {
      nextT = a.dirtyCheckAt;
    }
    if (a.sick && hasGentleCare && a.sickRecoverAt > curT && a.sickRecoverAt < nextT) {
      nextT = a.sickRecoverAt;
    }
  }

  // 鱼塘
  const pondSpeed = 1 + getStationSpeedBonus(state, 'pond');
  const waterFactor = pondWaterFactor(state);
  for (const pool of Object.values(state.ponds)) {
    if (!pool.unlocked) continue;
    for (const slot of pool.slots) {
      if (slot.status === 'growing') {
        if (!slot.dirtySinceMs) {
          const left = pondWaterLeftMs(pool, waterFactor);
          if (left > 0) nextT = Math.min(nextT, curT + left);
          const remMs = Math.max(1, slot.batchHours * HOUR_MS - slot.grownMs);
          const estReady = curT + Math.ceil(remMs / pondSpeed);
          if (estReady < nextT) nextT = estReady;
        }
        if (slot.dirtySinceMs) {
          if (!slot.dirtyYieldPenalty) {
            const penaltyAt = slot.dirtySinceMs + POND_DIRTY_PENALTY_HOURS * HOUR_MS;
            if (penaltyAt > curT && penaltyAt < nextT) nextT = penaltyAt;
          }
          const spoilDirty = slot.dirtySinceMs + POND_DIRTY_SPOIL_HOURS * HOUR_MS;
          if (spoilDirty > curT && spoilDirty < nextT) nextT = spoilDirty;
        }
      } else if (slot.status === 'mature') {
        if (slot.spoilAt > curT && slot.spoilAt < nextT) nextT = slot.spoilAt;
      }
    }
  }

  // 加工任务
  for (const line of Object.values(state.processing)) {
    for (const t of line.tasks) {
      if (t.status === 'running' && t.finishAt > curT && t.finishAt < nextT) {
        nextT = t.finishAt;
      }
    }
  }

  // 灶台
  for (const stove of state.restaurant.stoves) {
    if (stove.status === 'cooking' && stove.readyAt > curT && stove.readyAt < nextT) nextT = stove.readyAt;
    if (stove.status === 'ready' && !state.restaurant.warmerUnlocked && stove.burnAt > curT && stove.burnAt < nextT) nextT = stove.burnAt;
  }

  // 咪芽蛋、任务与体力耗尽/休养恢复 35% 边界
  for (const egg of state.petEggs) {
    if (egg.hatchAt > curT && egg.hatchAt < nextT) nextT = egg.hatchAt;
  }
  for (const pet of state.pets) {
    if (pet.task?.finishAt && pet.task.finishAt > curT && pet.task.finishAt < nextT) {
      nextT = pet.task.finishAt;
    }
    if (pet.status === 'station' || pet.status === 'expedition') {
      const drainPerHour = getPetDrainRates(pet, effects).stamina;
      if (drainPerHour > 0) {
        if (pet.status === 'station' && pet.stamina > 5) {
          const t5 = curT + Math.max(1, Math.ceil(((pet.stamina - 5) / drainPerHour) * HOUR_MS));
          if (t5 > curT && t5 < nextT) nextT = t5;
        }
        if (pet.stamina > 0) {
          const t0 = curT + Math.max(1, Math.ceil((pet.stamina / drainPerHour) * HOUR_MS));
          if (t0 > curT && t0 < nextT) nextT = t0;
        }
      }
      if (pet.status === 'station' && !pet.sick && pet.stamina > 5) {
        const curAgeMs = pet.careAgeMs || 0;
        const ageRate = 1 + (effects.talentSpeedBonus || 0);
        for (const h of [24, 120, 360]) {
          const thrMs = h * HOUR_MS;
          if (curAgeMs < thrMs) {
            const tStage = curT + Math.max(1, Math.ceil((thrMs - curAgeMs) / ageRate));
            if (tStage > curT && tStage < nextT) nextT = tStage;
            break;
          }
        }
      }
    } else if (pet.status === 'recovering') {
      const targetStam = pet.maxStamina * 0.35;
      if (pet.stamina < targetStam) {
        const regenPerHour = 12 * (1 + effects.staminaRegen + effects.sleepRegenBonus + effects.healSpeedBonus);
        if (regenPerHour > 0) {
          const tRec = curT + Math.max(1, Math.ceil(((targetStam - pet.stamina) / regenPerHour) * HOUR_MS));
          if (tRec > curT && tRec < nextT) nextT = tRec;
        }
      }
    }
  }
  for (const exp of state.expeditions.active) {
    if (exp.endAt > curT && exp.endAt < nextT) nextT = exp.endAt;
  }

  return nextT;
}

/** 严格按时间轴推进离线模拟 */
export function advanceCatnestTime(inputState, nowMs = Date.now(), opts = {}) {
  const state = cloneState(inputState);
  // 在旧简报被阅读、替换或清空前保留实有余额，兼容没有 peakGold 的存档。
  state.peakGold = Math.max(STARTING_GOLD, state.peakGold ?? 0, state.gold,
    state.pendingBrief?.goldBefore ?? 0, state.pendingBrief?.goldAfter ?? 0);
  // 早期免费赠送的一级槽不算购买。二级以上是旧档已付费升级。
  if (state.feedTroughUnlocked == null) state.feedTroughUnlocked = state.feedTroughLevel > 1;
  if (!state.feedTroughUnlocked) state.feedTroughLevel = 0;
  state.feedTroughStock ??= {};
  migrateLegacyCommissions(state, state.lastSettledAt || nowMs);
  for (const [id, pool] of Object.entries(state.ponds)) migratePondWater(pool, id, state.lastSettledAt);
  if (state.pausedAtMs) return state;
  const targetMs = Math.floor(Number(nowMs) || state.lastSettledAt);
  if (targetMs <= state.lastSettledAt) return state;

  const startMs = state.lastSettledAt;
  const elapsedMs = targetMs - startMs;
  const makeBrief = elapsedMs >= BRIEF_MIN_GAP_MS;

  const briefCtx = {
    fromMs: startMs,
    toMs: targetMs,
    durationMs: elapsedMs,
    goldBefore: state.gold,
    restaurantSold: 0,
    restaurantRevenue: 0,
    jobWages: 0,
    autoBuySpent: 0,
    completedItems: [],
    autoNotices: [],
    expeditionReports: [],
    hatchedPetsCount: 0,
    hazards: [],
    timelineEvents: [],
  };

  let curT = startMs;
  let guard = 0;
  const MAX_STEPS = Math.max(1, Math.floor(Number(opts.maxSteps) || 50000));

  while (curT < targetMs && guard < MAX_STEPS) {
    guard += 1;
    for (const pet of state.pets) {
      if (pet.status === 'station' && pet.stamina <= 0) {
        pet.status = 'recovering';
        pet.stationRole = null;
      }
      if (pet.status === 'recovering' && pet.stamina >= pet.maxStamina * 0.35 - 1e-9) {
        pet.status = 'idle';
      }
    }
    const nextT = findNextDiscreteEventMs(state, curT, targetMs);
    if (nextT <= curT) break;
    const dt = nextT - curT;
    const effects = getManorFurnitureEffects(state, curT);

    // 1. 推进连续进程 [curT, nextT]
    if (dt > 0) {
      applyShowcaseSalesForInterval(state, curT, dt, briefCtx);
      const farmSpeed = 1 + getStationSpeedBonus(state, 'farm');
      const pondSpeed = 1 + getStationSpeedBonus(state, 'pond');
      const ranchBonus = getStationSpeedBonus(state, 'ranch');
      const gentleJuvBonus = getStationedRanchPets(state).some((p) => p.talents?.includes('gentle_care')) ? 0.10 : 0;

      for (const plot of state.plots) {
        if (plot.status === 'growing' && plot.waterLevel > 0) {
          const rate = (plot.hasBug ? PLOT_BUG_GROWTH_RATE : 1) * farmSpeed;
          plot.grownMs += dt * rate;
          if (plot.nextWaterDryAt <= nextT && plot.nextWaterDryAt > 0) {
            plot.waterLevel = 0;
          }
        }
      }

      const waterFactor = pondWaterFactor(state);
      for (const pool of Object.values(state.ponds)) {
        if (!pool.unlocked || !pool.slots.some((s) => s.status === 'growing')) continue;
        const water = pool.water;
        water.remainingMs = dt >= pondWaterLeftMs(pool, waterFactor) ? 0 : water.remainingMs - dt / waterFactor;
        for (const slot of pool.slots) {
          if (slot.status === 'growing' && !slot.dirtySinceMs) {
            slot.grownMs += dt * pondSpeed;
          }
        }
      }

      const ranchPetsPre = getStationedRanchPets(state);
      const hasAnimalFriend = ranchPetsPre.some((p) => (p.talents || []).includes('animal_friend'));

      for (const a of state.animals) {
        if (a.removed) continue;
        const pers = ANIMAL_PERSONALITIES[a.personality] || {};
        const cleanLoss = (dt / HOUR_MS) * 1.2 * (pers.cleanDecayFactor || 1.0) * (hasAnimalFriend ? 0.85 : 1.0);
        a.cleanliness = Math.max(0, (a.cleanliness ?? 100) - cleanLoss);
        if (a.cleanliness <= 30 && !a.sick && !a.dirtyCheckAt) {
          a.dirtyCheckAt = nextT + 6 * HOUR_MS;
        }
        // 断粮或生病期间冻结生产进度时钟（顺延 nextProduceAt，绝不补粮追发）
        if (a.sick || a.fedUntilMs <= curT || a.hungrySinceMs !== null) {
          a.nextProduceAt += dt;
          a.produceRemainingMs = Math.max(1, a.nextProduceAt - nextT);
        } else if (ranchBonus > 0 || gentleJuvBonus > 0) {
          const sp = ANIMALS[a.speciesId];
          const juvRem = sp ? getAnimalJuvenileRemainMs(a, curT) : 0;
          if (sp && juvRem > 0) {
            const juvMs = sp.lifeDays[0] * DAY_MS;
            const juvSpeed = 1 + ranchBonus + gentleJuvBonus;
            const juvDt = Math.min(dt, juvRem / juvSpeed);
            const adultDt = Math.max(0, dt - juvDt);
            const juvAdd = juvDt * (ranchBonus + gentleJuvBonus);
            const adultAdd = adultDt * ranchBonus;
            a.growthBoostMs = Math.min(juvMs, (Number(a.growthBoostMs) || 0) + juvAdd);
            a.nextProduceAt -= (juvAdd + adultAdd);
          } else if (ranchBonus > 0) {
            a.nextProduceAt -= dt * ranchBonus;
          }
        }
      }

      for (const pet of state.pets) {
        if (pet.status === 'resting') continue;
        const drain = getPetDrainRates(pet, effects);
        // 课程和有薪班次全程计入成长。驻场与探险仅计入体力耗尽前的时间。
        const grows = !pet.sick && (pet.stamina > 0 || !['station', 'expedition'].includes(pet.status));
        const happyRegen = pet.status === 'idle' ? 0.3 * effects.idleHappyRegen : 0;
        if (pet.status === 'recovering') {
          const regenPerHour = 12 * (1 + effects.staminaRegen + effects.sleepRegenBonus + effects.healSpeedBonus);
          pet.stamina = Math.min(pet.maxStamina * 0.35, pet.stamina + (dt / HOUR_MS) * regenPerHour);
          if (pet.stamina >= pet.maxStamina * 0.35 - 1e-9) {
            pet.status = 'idle';
          }
        } else if (drain.stamina > 0) {
          pet.stamina = Math.max(0, pet.stamina - (dt / HOUR_MS) * drain.stamina);
          if (pet.stamina <= 1e-9) {
            pet.stamina = 0;
            if (pet.status === 'station') {
              pet.status = 'recovering';
              pet.stationRole = null;
              briefCtx.completedItems.push(`${pet.name} 体力耗尽，已回家休养`);
            }
          }
        }
        pet.cleanliness = Math.max(0, pet.cleanliness - (dt / HOUR_MS) * drain.clean);
        pet.happiness = Math.min(100, Math.max(0, pet.happiness + (dt / HOUR_MS) * (happyRegen - drain.happy)));
        if (grows) {
          pet.careAgeMs = (pet.careAgeMs || 0) + dt * (1 + effects.talentSpeedBonus);
          pet.stage = getPetStageForCareHours(pet.careAgeMs / HOUR_MS);
        }
      }
    }

    // 2. 在精确时刻 nextT 执行严格五步顺序：
    //    (1) 完成生产 → (2) 自动收取与端菜 → (3) 自动补充 → (4) 恢复生产 → (5) 判定逾期损失
    const ranchPets = completeProduction(state, nextT, effects, briefCtx);
    applyAutomationAndExpiry(state, nextT, effects, briefCtx, ranchPets);

    curT = nextT;
  }

  // 触及安全步数上限时只提交实际推进到的 curT，绝不跳标未处理时间
  state.lastSettledAt = curT;
  const finalFactor = pondWaterFactor(state);
  for (const pool of Object.values(state.ponds)) syncPondWaterSlots(pool, curT, finalFactor);
  if (curT < targetMs) {
    state.settlementIncomplete = true;
  } else {
    delete state.settlementIncomplete;
  }

  const hasMilestoneBrief = briefCtx.expeditionReports.length > 0 || briefCtx.hatchedPetsCount > 0;
  const hasBriefContent = briefCtx.restaurantSold > 0
    || briefCtx.jobWages > 0
    || briefCtx.autoBuySpent > 0
    || briefCtx.completedItems.length > 0
    || briefCtx.hazards.length > 0
    || hasMilestoneBrief;

  const showBrief = (makeBrief && hasBriefContent) || hasMilestoneBrief;
  if (showBrief) {
    const prev = state.pendingBrief;
    if (prev && typeof prev === 'object') {
      const fromMs = Math.min(prev.fromMs ?? startMs, startMs);
      const toMs = Math.max(prev.toMs ?? curT, curT);
      const mergedReports = [
        ...(Array.isArray(prev.expeditionReports) ? prev.expeditionReports : []),
        ...briefCtx.expeditionReports,
      ].slice(-10);
      state.pendingBrief = {
        fromMs,
        toMs,
        durationMs: Math.max(0, toMs - fromMs),
        goldBefore: prev.goldBefore ?? briefCtx.goldBefore,
        goldAfter: state.gold,
        goldDelta: state.gold - (prev.goldBefore ?? briefCtx.goldBefore),
        restaurantSold: (prev.restaurantSold || 0) + briefCtx.restaurantSold,
        restaurantRevenue: (prev.restaurantRevenue || 0) + briefCtx.restaurantRevenue,
        jobWages: (prev.jobWages || 0) + briefCtx.jobWages,
        autoBuySpent: (prev.autoBuySpent || 0) + briefCtx.autoBuySpent,
        completedItems: [...(prev.completedItems || []), ...briefCtx.completedItems].slice(-20),
        expeditionReports: mergedReports,
        hatchedPetsCount: (prev.hatchedPetsCount || 0) + (briefCtx.hatchedPetsCount || 0),
        hazards: [...(prev.hazards || []), ...briefCtx.hazards].slice(-12),
      };
    } else {
      state.pendingBrief = {
        fromMs: startMs,
        toMs: curT,
        durationMs: Math.max(0, curT - startMs),
        goldBefore: briefCtx.goldBefore,
        goldAfter: state.gold,
        goldDelta: state.gold - briefCtx.goldBefore,
        restaurantSold: briefCtx.restaurantSold,
        restaurantRevenue: briefCtx.restaurantRevenue,
        jobWages: briefCtx.jobWages,
        autoBuySpent: briefCtx.autoBuySpent,
        completedItems: briefCtx.completedItems.slice(-20),
        expeditionReports: briefCtx.expeditionReports.slice(-10),
        hatchedPetsCount: briefCtx.hatchedPetsCount || 0,
        hazards: briefCtx.hazards.slice(-12),
      };
    }
  } else if (typeof opts.onAutoNotices === 'function' && briefCtx.autoNotices.length > 0) {
    opts.onAutoNotices(briefCtx.autoNotices);
  }

  return state;
}
