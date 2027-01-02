/**
 * 《猫窝物语》小宠全链路自动化引擎（方案 C：菜园计划 + 加工常备库存线 + 厨房自动开锅）
 * - 严格由持证驻场小宠驱动，零免费白送，零偷偷花钱（仅在玩家显式开启普通种子补买且高于金币保底线时生效）
 * - 单一真源：findNextDiscreteEventMs、timeline-step 与 UI 诊断共用完全一致的前置判定
 * - 严格遵守仓库保留/锁定规则，绝不动受保护库存
 */

const query = new URL(import.meta.url).search;
const {
  CROPS, FERTILIZERS, PROCESSED_GOODS, RECIPES, ITEMS, QUALITIES,
  SHOWCASE_SLOT_CAPACITY, PREP_CABINET_CAPACITY,
  getMasteryTier, getMaxCookBatches, isRecipeUnlocked, computeRecipePricing,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const {
  MAX_PROCESSING_QUEUE, nextSeeded, makeUid, addInventory, creditGold, getTotalInventory, getAvailableInventory,
  consumeInventory, refundConsumedLog, flattenConsumedLog, pumpProcessingLine,
} = await import(new URL(`./helpers.js${query}`, import.meta.url).href);
const { getStationedKitchenPets } = await import(new URL(`./animal-care.js${query}`, import.meta.url).href);
const {
  simulatePlaceServings, buildProcessedOutputs, getCookingDurationMs, getProcessingDurationMs,
  plantPlotInternal, getStationedFarmAssignments, getStationedKitchenAssignments,
} = await import(new URL(`./domain-ops.js${query}`, import.meta.url).href);

export const DEFAULT_FARM_AUTO_CONFIG = Object.freeze({
  autoBuySeeds: false,
  minReserveGold: 500,
});

export const MAX_PROC_TARGET_QTY = 99;
export const MAX_AUTO_PROC_BATCH = 5;

const depthCache = new Map();

/** 计算标准加工品依赖深度（0=初级加工，1=一级复合，2=二级复合如海味浓汤） */
export function getProcessedGoodDepth(goodId, visiting = new Set()) {
  if (!PROCESSED_GOODS[goodId]) return -1;
  if (depthCache.has(goodId)) return depthCache.get(goodId);
  if (visiting.has(goodId)) return 0;
  visiting.add(goodId);
  let maxChild = -1;
  for (const ing of PROCESSED_GOODS[goodId].ingredients || []) {
    if (PROCESSED_GOODS[ing.id]) {
      maxChild = Math.max(maxChild, getProcessedGoodDepth(ing.id, visiting));
    }
  }
  visiting.delete(goodId);
  const depth = maxChild + 1;
  depthCache.set(goodId, depth);
  return depth;
}

/**
 * 解析一道菜谱的完整静态前置链（不扣除当前库存，专用于“一键同步备料”和界面链路展示）
 * 返回：
 * - processedDeps: 拓扑升序（底层初级在前，高层复合在后）[{ itemId, name, qtyNeeded, depth, unlockLevel, line }]
 * - rawDeps: 源头原料列表 [{ itemId, name, qtyNeeded, isCrop }]
 */
export function getRecipeStaticDependencyChain(recipeId, batches = 1) {
  const recipe = RECIPES[recipeId];
  if (!recipe) return null;
  const mult = Math.max(1, Math.min(16, Math.floor(Number(batches) || 1)));
  const procTotals = new Map();
  const rawTotals = new Map();

  function walk(itemId, qty, depth = 0) {
    const proc = PROCESSED_GOODS[itemId];
    if (proc && depth < 6) {
      procTotals.set(itemId, (procTotals.get(itemId) || 0) + qty);
      const crafts = Math.ceil(qty / Math.max(1, proc.outputQty || 1));
      for (const ing of proc.ingredients || []) {
        walk(ing.id, ing.qty * crafts, depth + 1);
      }
    } else {
      rawTotals.set(itemId, (rawTotals.get(itemId) || 0) + qty);
    }
  }

  for (const ing of recipe.ingredients || []) {
    walk(ing.id, ing.qty * mult, 0);
  }

  const processedDeps = Array.from(procTotals.entries())
    .map(([itemId, qtyNeeded]) => {
      const g = PROCESSED_GOODS[itemId];
      return {
        itemId,
        name: g.name,
        qtyNeeded,
        depth: getProcessedGoodDepth(itemId),
        unlockLevel: g.unlockLevel || 1,
        line: g.line,
      };
    })
    .sort((a, b) => a.depth - b.depth || a.unlockLevel - b.unlockLevel || a.itemId.localeCompare(b.itemId));

  const rawDeps = Array.from(rawTotals.entries())
    .map(([itemId, qtyNeeded]) => ({
      itemId,
      name: ITEMS[itemId]?.name || itemId,
      qtyNeeded,
      isCrop: Boolean(CROPS[itemId]),
    }))
    .sort((a, b) => (a.isCrop === b.isCrop ? a.itemId.localeCompare(b.itemId) : (a.isCrop ? -1 : 1)));

  return { recipeId, recipeName: recipe.name, batches: mult, processedDeps, rawDeps };
}

/** 规范化读取菜园自动补种配置 */
export function getFarmAutoConfig(state) {
  const cfg = state?.farmAutoConfig;
  return {
    autoBuySeeds: Boolean(cfg?.autoBuySeeds),
    minReserveGold: Number.isFinite(Number(cfg?.minReserveGold)) ? Math.max(0, Math.floor(Number(cfg.minReserveGold))) : DEFAULT_FARM_AUTO_CONFIG.minReserveGold,
  };
}

/** 判断农艺 2 级是否允许给该地块自动施基础堆肥（若地块开启了自动计划且明确选不施肥，则尊重计划不额外施肥） */
export function canAutoFertilizePlot(plot) {
  if (!plot) return false;
  if (plot.autoPlan?.enabled && !plot.autoPlan.fertilizerId) return false;
  return true;
}

/** 检查单个空闲地块是否可由农艺大师立即按计划自动播种 */
export function canAutoPlantPlotNow(state, plot, pet) {
  if (!plot || plot.status !== 'empty') return { ok: false, reason: '地块非空闲' };
  const plan = plot.autoPlan;
  if (!plan || !plan.enabled) return { ok: false, reason: '未开启自动播种计划' };
  if (!pet || (pet.certs?.farming || 0) < 4) return { ok: false, reason: '需农艺大师(4级)驻场菜园' };
  const crop = CROPS[plan.cropId];
  if (!crop) return { ok: false, reason: '未知目标作物' };
  if (crop.unlockLevel > (state.level || 1)) return { ok: false, reason: `需庄园 Lv.${crop.unlockLevel}` };
  const seedId = `seed_${crop.id}`;
  const keepMin = crop.rare ? 1 : 0;
  const availSeeds = getAvailableInventory(state, seedId);
  if (availSeeds > keepMin) {
    return { ok: true, mode: 'inventory', crop, seedId, price: 0 };
  }
  const cfg = getFarmAutoConfig(state);
  if (!crop.rare && cfg.autoBuySeeds) {
    const price = Math.max(1, Math.floor(Number(crop.seedBuyPrice) || 0));
    if (state.gold - price >= cfg.minReserveGold) {
      return { ok: true, mode: 'buy', crop, seedId, price };
    }
    return {
      ok: false,
      blockedByGold: true,
      goldNeeded: Math.max(1, cfg.minReserveGold + price - state.gold),
      reason: `${crop.name}种子不足（金币低于保底线 ${cfg.minReserveGold} 金，未自动补买）`,
    };
  }
  return {
    ok: false,
    reason: crop.rare
      ? `${crop.name}珍稀种子不足（至少需留 1 份保种，不自动购买）`
      : `${crop.name}种子不足`,
  };
}

/** 执行单个地块的自动播种（支持库存播种或玩家已授权的普通种子按原价补买） */
export function tryAutoPlantPlot(state, plot, pet, nextT, briefCtx = null) {
  const check = canAutoPlantPlotNow(state, plot, pet);
  if (!check.ok) return check;
  const plan = plot.autoPlan;
  const batchHours = check.crop.batches.includes(Number(plan.batchHours))
    ? Number(plan.batchHours)
    : check.crop.baseHours;
  const fertId = plan.fertilizerId && FERTILIZERS[plan.fertilizerId] && FERTILIZERS[plan.fertilizerId].unlockLevel <= (state.level || 1)
    ? plan.fertilizerId
    : null;
  // 严格遵守计划中的杀虫剂开关，绝不因天赋在玩家明确关闭喷药时偷偷扣杀虫剂
  const useAntiBug = Boolean(plan.antiBug);

  let bought = false;
  if (check.mode === 'buy') {
    if (state.gold < check.price) return { ok: false, reason: '金币不足' };
    state.gold -= check.price;
    bought = true;
  }

  const res = plantPlotInternal(
    state,
    plot,
    check.crop.id,
    batchHours,
    fertId,
    useAntiBug,
    true,
    nextT,
    pet,
    { skipSeedConsume: bought },
  );
  if (!res.ok) {
    if (bought) creditGold(state, check.price);
    return res;
  }
  if (bought && briefCtx) {
    briefCtx.autoBuySpent = (briefCtx.autoBuySpent || 0) + check.price;
  }
  if (briefCtx) {
    briefCtx.completedItems.push(
      bought
        ? `${pet.name} 补买种子(-${check.price}金)并自动播下「${check.crop.name}」`
        : `${pet.name} 自动播下土地 #${plot.id + 1}「${check.crop.name}」`,
    );
  }
  return { ok: true, bought, price: bought ? check.price : 0, cropName: check.crop.name };
}

/** 统计所有等待前置原料（waiting_deps）任务正在等候的原料总量，防止自动备料抢走已有待料单的原料 */
export function getWaitingDepsReservedMap(state) {
  const reserved = new Map();
  for (const line of Object.values(state?.processing || {})) {
    for (const t of line?.tasks || []) {
      if (t.status !== 'waiting_deps') continue;
      const g = PROCESSED_GOODS[t.recipeId];
      if (!g) continue;
      const qty = Math.max(1, Number(t.qty) || 1);
      for (const ing of g.ingredients || []) {
        reserved.set(ing.id, (reserved.get(ing.id) || 0) + ing.qty * qty);
      }
    }
  }
  return reserved;
}

/** 统计某种加工品的在制+待收+待料预计产量 */
export function getInFlightProcessedQty(state, goodId) {
  const g = PROCESSED_GOODS[goodId];
  if (!g) return 0;
  const line = state.processing?.[g.line];
  if (!line || !Array.isArray(line.tasks)) return 0;
  let total = 0;
  for (const t of line.tasks) {
    if (t.collected) continue;
    for (const out of t.outputs || []) {
      if (out.id === goodId) total += Math.max(0, Number(out.qty) || 0);
    }
  }
  return total;
}

/** 统计某种加工品当前有效存量（总库存 + 在制/待收/待料预计产出，避免保留数导致重复刷爆仓库） */
export function getEffectiveProcessedStock(state, goodId) {
  return getTotalInventory(state, goodId) + getInFlightProcessedQty(state, goodId);
}

/** 获取按依赖深度（底层初级优先）排好序的加工常备目标列表 */
export function getSortedProcessingTargets(state) {
  const targets = state?.processingAuto?.targets;
  if (!targets || typeof targets !== 'object') return [];
  return Object.entries(targets)
    .filter(([id, rule]) => Boolean(PROCESSED_GOODS[id]) && Number(rule?.targetQty) > 0)
    .map(([id, rule]) => ({
      good: PROCESSED_GOODS[id],
      targetQty: Math.min(MAX_PROC_TARGET_QTY, Math.max(1, Math.floor(Number(rule.targetQty) || 0))),
      useQuality: rule.useQuality === 'prime' || rule.useQuality === 'fine' ? rule.useQuality : 'normal',
      depth: getProcessedGoodDepth(id),
    }))
    .sort((a, b) => a.depth - b.depth || a.good.unlockLevel - b.good.unlockLevel || a.good.id.localeCompare(b.good.id));
}

/** 查找下一个可立即自动排入空闲加工位的备料任务（无副作用，供 timeline 和执行共用） */
export function findNextAutoProcessingCandidate(state) {
  if (state?.processingAuto?.enabled === false) return null;
  const entries = getSortedProcessingTargets(state);
  if (entries.length === 0) return null;
  const lv = state.level || 1;
  const waitingReserved = getWaitingDepsReservedMap(state);

  for (const entry of entries) {
    const { good, targetQty, useQuality } = entry;
    if ((good.unlockLevel || 1) > lv) continue;
    // 成品已在仓库完全锁定时暂停该目标自动备料，防止无限消耗原料
    if (state.inventoryRules?.[good.id]?.mode === 'lock') continue;
    const line = state.processing?.[good.line];
    if (!line || !Array.isArray(line.tasks)) continue;
    if (line.tasks.length >= MAX_PROCESSING_QUEUE) continue;
    const runningOrQueued = line.tasks.filter((t) => t.status === 'running' || t.status === 'queued').length;
    if (runningOrQueued >= (line.maxSlots || 1)) continue;

    const effective = getEffectiveProcessedStock(state, good.id);
    if (effective >= targetQty) continue;

    const deficit = targetQty - effective;
    const craftsNeeded = Math.ceil(deficit / Math.max(1, good.outputQty || 1));
    let maxCraft = Math.min(craftsNeeded, MAX_AUTO_PROC_BATCH);
    for (const ing of good.ingredients || []) {
      const avail = Math.max(0, getAvailableInventory(state, ing.id) - (waitingReserved.get(ing.id) || 0));
      maxCraft = Math.min(maxCraft, Math.floor(avail / Math.max(1, ing.qty || 1)));
    }
    if (maxCraft >= 1) {
      return { good, qty: maxCraft, useQuality };
    }
  }
  return null;
}

/** 驻场加工小宠（烹饪 ≥2 级）按常备库存线自动填满空闲并行加工位 */
export function tryAutoQueueProcessing(state, pet, nextT, briefCtx = null) {
  if (!pet || (pet.certs?.cooking || 0) < 2) return 0;
  let queued = 0;
  for (let iter = 0; iter < 12; iter++) {
    const cand = findNextAutoProcessingCandidate(state);
    if (!cand) break;
    const { good, qty, useQuality } = cand;
    const line = state.processing[good.line];
    const consumedLog = [];
    let totalWeight = 0;
    let totalIngCount = 0;
    let ok = true;
    for (const ing of good.ingredients || []) {
      const res = consumeInventory(state, ing.id, ing.qty * qty, useQuality, false);
      if (!res.ok) {
        refundConsumedLog(state, consumedLog);
        ok = false;
        break;
      }
      consumedLog.push({ id: ing.id, consumed: res.consumed });
      totalWeight += res.qualityWeightSum;
      totalIngCount += ing.qty * qty;
    }
    if (!ok) break;

    const avgWeight = totalIngCount > 0 ? totalWeight / totalIngCount : 0;
    const task = {
      uid: makeUid(state, 'proc'),
      recipeId: good.id,
      name: good.name,
      qty,
      useQuality,
      durationMs: getProcessingDurationMs(state, good.hours, qty),
      startedAt: 0,
      finishAt: 0,
      status: 'queued',
      consumedInputs: flattenConsumedLog(consumedLog),
      outputs: buildProcessedOutputs(state, good, qty, avgWeight),
    };
    line.tasks.push(task);
    pumpProcessingLine(state, good.line, nextT);
    queued += 1;
    if (briefCtx) {
      briefCtx.completedItems.push(`${pet.name} 自动备料「${good.name} ×${qty}」`);
    }
  }
  return queued;
}

/** 检查单口空闲灶台当前是否可由驻场厨师自动开锅（无副作用，供 timeline 和执行共用） */
export function canAutoCookStoveNow(state, stove) {
  if (state?.restaurant?.autoCookEnabled === false) return { ok: false, reason: '厨房自动做菜已暂停' };
  if (!stove || stove.status !== 'idle') return { ok: false, reason: '灶台忙碌中' };
  const plan = stove.autoPlan;
  if (!plan || !plan.enabled) return { ok: false, reason: '未开启自动做菜' };
  const rec = RECIPES[plan.recipeId];
  if (!rec) return { ok: false, reason: '未知菜谱' };
  const unlock = isRecipeUnlocked(state, rec);
  if (!unlock.ok) return { ok: false, reason: unlock.reason };

  const mastery = state.restaurant?.recipeMastery?.[rec.id] || { xp: 0 };
  const tier = getMasteryTier(mastery.xp);
  const maxBatches = getMaxCookBatches(tier);
  const batches = Math.max(1, Math.min(maxBatches, Math.floor(Number(plan.batches) || 1)));
  const doubleIngredients = Boolean(plan.doubleIngredients);
  const ingMult = doubleIngredients ? 2 : 1;
  const quality = plan.quality === 'prime' || plan.quality === 'fine' ? plan.quality : 'normal';

  const missing = [];
  for (const ing of rec.ingredients || []) {
    const need = ing.qty * batches * ingMult;
    const avail = getAvailableInventory(state, ing.id);
    if (avail < need) {
      missing.push({ id: ing.id, name: ITEMS[ing.id]?.name || ing.id, need: need - avail });
    }
  }
  if (missing.length > 0) {
    const text = missing.map((m) => `${m.name}×${m.need}`).join('、');
    return { ok: false, missing, reason: `缺原料：${text}` };
  }

  // 防爆堵与多灶防争抢保护：
  // 1) 同菜同状态若在橱窗已有未满槽可合并堆叠，不强制锁死新空槽（解决多灶做常见菜互相卡死）；
  // 2) 需要新开槽位时，扣除其他在煮/待端灶台预计需要的新增槽数，并确保随机出精选/特级时仍有空位或备餐柜可接住。
  const showcase = state.restaurant?.showcase || { maxSlots: 3, slotCapacity: SHOWCASE_SLOT_CAPACITY, slots: [] };
  const slotCap = showcase.slotCapacity || SHOWCASE_SLOT_CAPACITY;
  const prep = state.restaurant?.prepCabinet || { maxItems: PREP_CABINET_CAPACITY, items: [] };
  const prepUsed = (prep.items || []).reduce((sum, it) => sum + (it.count || 0), 0);
  const prepFree = Math.max(0, (prep.maxItems || PREP_CABINET_CAPACITY) - prepUsed);

  let otherNewSlotsNeeded = 0;
  for (const other of state.restaurant?.stoves || []) {
    if (!other || other.id === stove.id || other.status === 'idle') continue;
    const oRec = other.recipeId ? RECIPES[other.recipeId] : null;
    const oDouble = Boolean(other.doubleIngredients);
    const oBurned = other.status === 'burned';
    const oQual = other.readyQuality && QUALITIES[other.readyQuality] ? other.readyQuality : 'normal';
    const oPricing = oRec ? computeRecipePricing(oRec.id, state.restaurant?.recipeMastery?.[oRec.id]?.xp || 0, oQual, oDouble) : null;
    const oPrice = other.readyUnitPrice > 0 ? other.readyUnitPrice : (oPricing?.unitPrice ?? null);
    const oServings = other.readyServings > 0
      ? other.readyServings
      : (oPricing ? oPricing.batchOutput * (other.batches || 1) : 1);
    let oExistingSpace = 0;
    if (oRec) {
      for (const sl of showcase.slots || []) {
        if (sl.recipeId === oRec.id && sl.quality === oQual && Boolean(sl.burned) === oBurned && Boolean(sl.doubleIngredients) === oDouble && (oPrice === null || sl.unitPrice === oPrice) && sl.count < slotCap) {
          oExistingSpace += slotCap - sl.count;
        }
      }
    }
    const overflow = Math.max(0, oServings - oExistingSpace);
    if (overflow > 0) {
      otherNewSlotsNeeded += Math.max(1, Math.ceil(overflow / slotCap));
    }
  }

  const pricing = computeRecipePricing(rec.id, mastery.xp, 'normal', doubleIngredients);
  const expectedServings = pricing.batchOutput * batches;
  const freeNewSlotsAfterOthers = Math.max(0, (showcase.maxSlots || 3) - (showcase.slots || []).length - otherNewSlotsNeeded);
  const sim = simulatePlaceServings(state, rec.id, 'normal', expectedServings, stove, pricing.unitPrice, false, doubleIngredients);
  const canMergeWithPrepSafety = (sim.existingSpace || 0) >= expectedServings && prepFree >= expectedServings;
  if (!sim.ok || (freeNewSlotsAfterOthers < 1 && !canMergeWithPrepSafety)) {
    return {
      ok: false,
      blockedByShowcase: true,
      recipeId: rec.id,
      quality: 'normal',
      unitPrice: pricing.unitPrice,
      doubleIngredients,
      reason: '橱窗空位不足（含在煮灶台占位），待售出腾位后自动开锅',
    };
  }

  return {
    ok: true,
    recipe: rec,
    batches,
    doubleIngredients,
    quality,
    reserveShowcase: Boolean(plan.reserveShowcase),
  };
}

/** 驻场厨师（烹饪 ≥3 级）按灶台自动计划开锅 */
export function tryAutoCookStove(state, stove, pet, nextT, briefCtx = null) {
  if (!pet || (pet.certs?.cooking || 0) < 3) return { ok: false, reason: '需烹饪高级(3级)以上小宠驻场餐厅' };
  const check = canAutoCookStoveNow(state, stove);
  if (!check.ok) return check;
  const { recipe: rec, batches, doubleIngredients, quality: prefQ, reserveShowcase } = check;
  const ingMult = doubleIngredients ? 2 : 1;

  const consumedLog = [];
  let totalWeight = 0;
  let totalIngs = 0;
  for (const ing of rec.ingredients || []) {
    const res = consumeInventory(state, ing.id, ing.qty * batches * ingMult, prefQ, false);
    if (!res.ok) {
      refundConsumedLog(state, consumedLog);
      return { ok: false, reason: `${ITEMS[ing.id]?.name || ing.id} 不足` };
    }
    consumedLog.push({ id: ing.id, consumed: res.consumed, lastQuality: res.lastQuality });
    totalWeight += res.qualityWeightSum;
    totalIngs += ing.qty * batches * ingMult;
  }

  const hasThriftyCook = getStationedKitchenPets(state).some((p) => (p.talents || []).includes('thrifty_cook'));
  if (hasThriftyCook && batches >= 2) {
    const saved = consumedLog.at(-1);
    if (saved && nextSeeded(state).chance(0.25)) {
      addInventory(state, saved.id, 1, saved.lastQuality);
    }
  }

  const durMs = getCookingDurationMs(state, rec, batches);
  stove.status = 'cooking';
  stove.recipeId = rec.id;
  stove.batches = batches;
  stove.doubleIngredients = Boolean(doubleIngredients);
  stove.startedAt = nextT;
  stove.readyAt = nextT + durMs;
  stove.burnAt = 0;
  stove.reserveShowcase = reserveShowcase;
  stove.qualityScore = totalIngs > 0 ? totalWeight / totalIngs : 0;
  stove.readyQuality = null;
  stove.readyServings = 0;
  stove.readyUnitPrice = 0;
  stove.readyUnitCost = 0;
  stove.readyMasteryXp = 0;
  stove.lastAutoServe = null;

  if (briefCtx) {
    briefCtx.completedItems.push(`${pet.name} 在 ${stove.id + 1}号灶自动开锅「${rec.name}${doubleIngredients ? '(双倍加料)' : ''} ×${batches}」`);
  }
  return { ok: true, recipeName: rec.name, batches, doubleIngredients };
}

/** 玩家改完计划或刚派驻小宠后，立即尝试触发一轮同刻可执行的小宠自动播种/备料/开锅 */
export function runImmediatePetAutomation(state, nowMs) {
  if (!state || state.pausedAtMs) return { planted: 0, processed: 0, cooked: 0 };
  const activeStationPets = (state.pets || []).filter((p) => p.status === 'station' && !p.sick && p.stamina > 5);
  let planted = 0;
  let processed = 0;
  let cooked = 0;

  // 1. 菜园空闲且有自动计划的地块（农艺 4 级）
  for (const { pet, plots } of getStationedFarmAssignments(state, activeStationPets)) {
    if ((pet.certs?.farming || 0) < 4) continue;
    for (const plot of plots) {
      if (plot.status === 'empty' && plot.autoPlan?.enabled) {
        if (tryAutoPlantPlot(state, plot, pet, nowMs, null).ok) planted += 1;
      }
    }
  }

  // 2. 加工常备库存线（烹饪 2 级）
  const procKeeper = activeStationPets.find((p) => p.stationRole?.area === 'processing' && (p.certs?.cooking || 0) >= 2);
  if (procKeeper) {
    processed += tryAutoQueueProcessing(state, procKeeper, nowMs, null);
  }

  // 3. 厨房空闲且有自动做菜计划的灶台（烹饪 3/4 级）
  for (const { pet, stoves } of getStationedKitchenAssignments(state, activeStationPets)) {
    for (const stove of stoves) {
      if (stove.status === 'idle' && stove.autoPlan?.enabled) {
        if (tryAutoCookStove(state, stove, pet, nowMs, null).ok) cooked += 1;
      }
    }
  }

  return { planted, processed, cooked };
}

/** 纯只读自动化诊断：告诉 UI 每块地、加工区、每口灶台当前是运转中还是卡在何处 */
export function getAutomationDiagnostics(state) {
  const pets = state?.pets || [];
  const activeStationPets = pets.filter((p) => p.status === 'station' && !p.sick && p.stamina > 5);
  const restingOrSickIn = (area, minBranch, minCert) => pets.some(
    (p) => (p.certs?.[minBranch] || 0) >= minCert
      && (p.status === 'recovering' || (p.status === 'station' && p.stationRole?.area === area && (p.sick || p.stamina <= 5))),
  );

  // 1. 菜园每块地诊断
  const farmAssignments = getStationedFarmAssignments(state, activeStationPets);
  const farmKeeperByPlotId = new Map();
  for (const { pet, plots } of farmAssignments) {
    for (const p of plots) farmKeeperByPlotId.set(p.id, pet);
  }
  const hasAnyFarmMaster = pets.some((p) => (p.certs?.farming || 0) >= 4);
  const plotStatusById = new Map();
  for (const plot of state.plots || []) {
    const plan = plot.autoPlan;
    const keeper = farmKeeperByPlotId.get(plot.id) || null;
    if (!plan || !plan.enabled) {
      plotStatusById.set(plot.id, { state: 'off', keeperName: keeper?.name || null, reason: '' });
      continue;
    }
    if (!hasAnyFarmMaster) {
      plotStatusById.set(plot.id, { state: 'blocked', keeperName: null, reason: '需农艺大师(4级)解锁自动播种' });
      continue;
    }
    if (!keeper || (keeper.certs?.farming || 0) < 4) {
      const tired = restingOrSickIn('farm', 'farming', 4);
      const reason = tired
        ? '农艺大师体力不足/生病休养中'
        : (keeper ? `${keeper.name} 仅农艺 ${keeper.certs.farming} 级，需 4 级大师续种` : '未派农艺大师驻场或超出管地上限');
      plotStatusById.set(plot.id, { state: 'blocked', keeperName: keeper?.name || null, reason });
      continue;
    }
    if (plot.status === 'empty') {
      const check = canAutoPlantPlotNow(state, plot, keeper);
      if (!check.ok) {
        plotStatusById.set(plot.id, { state: 'blocked', keeperName: keeper.name, reason: check.reason });
        continue;
      }
    }
    plotStatusById.set(plot.id, { state: 'active', keeperName: keeper.name, reason: `${keeper.name} 托管运转中` });
  }

  // 2. 加工常备线诊断
  const hasAnyCooking2 = pets.some((p) => (p.certs?.cooking || 0) >= 2);
  const procKeeper = activeStationPets.find((p) => p.stationRole?.area === 'processing' && (p.certs?.cooking || 0) >= 2) || null;
  const procEnabled = state.processingAuto?.enabled !== false;
  const sortedTargets = getSortedProcessingTargets(state);
  const procBlockedGlobal = !procEnabled
    ? '已手动暂停自动备料'
    : (!hasAnyCooking2
      ? '需先让小宠考取烹饪中级(2级)证'
      : (!procKeeper
        ? (restingOrSickIn('processing', 'cooking', 2) ? '加工小宠体力不足/生病休养中' : '需派烹饪 2 级以上小宠驻场加工')
        : ''));

  const waitingReservedDiag = getWaitingDepsReservedMap(state);
  const targetDiagnostics = sortedTargets.map(({ good, targetQty, useQuality, depth }) => {
    const totalStock = getTotalInventory(state, good.id);
    const avail = getAvailableInventory(state, good.id);
    const inFlight = getInFlightProcessedQty(state, good.id);
    const effective = totalStock + inFlight;
    const isLockedOut = state.inventoryRules?.[good.id]?.mode === 'lock';
    let status = 'ok';
    let reason = '库存充足';
    if (isLockedOut) {
      status = 'blocked';
      reason = '成品已在仓库锁定，自动备料已暂停';
    } else if (effective < targetQty) {
      if (procBlockedGlobal) {
        status = 'blocked';
        reason = procBlockedGlobal;
      } else if ((good.unlockLevel || 1) > (state.level || 1)) {
        status = 'blocked';
        reason = `需庄园 Lv.${good.unlockLevel}`;
      } else {
        const missingIngs = [];
        for (const ing of good.ingredients || []) {
          const have = Math.max(0, getAvailableInventory(state, ing.id) - (waitingReservedDiag.get(ing.id) || 0));
          if (have < ing.qty) {
            missingIngs.push(`${ITEMS[ing.id]?.name || ing.id}×${ing.qty - have}`);
          }
        }
        if (missingIngs.length > 0) {
          status = 'blocked';
          reason = `缺原料：${missingIngs.join('、')}`;
        } else {
          const line = state.processing?.[good.line];
          const busy = (line?.tasks || []).filter((t) => t.status === 'running' || t.status === 'queued').length;
          if (busy >= (line?.maxSlots || 1)) {
            status = 'working';
            reason = '等待空闲工位自动排入';
          } else {
            status = 'working';
            reason = `${procKeeper.name} 自动补料中`;
          }
        }
      }
    } else if (inFlight > 0) {
      status = 'working';
      reason = `补料在制 (+${inFlight})`;
    }
    return { good, targetQty, useQuality, depth, totalStock, avail, inFlight, effective, status, reason };
  });

  // 3. 厨房每口灶台诊断
  const hasAnyCooking3 = pets.some((p) => (p.certs?.cooking || 0) >= 3);
  const kitchenAssignments = getStationedKitchenAssignments(state, activeStationPets);
  const stoveKeeperById = new Map();
  let managedStoveCap = 0;
  for (const { pet, stoves } of kitchenAssignments) {
    managedStoveCap += (pet.certs?.cooking || 0) >= 4 ? 2 : 1;
    for (const s of stoves) stoveKeeperById.set(s.id, pet);
  }
  const restAutoEnabled = state.restaurant?.autoCookEnabled !== false;
  const stoveStatusById = new Map();
  for (const stove of state.restaurant?.stoves || []) {
    const plan = stove.autoPlan;
    const keeper = stoveKeeperById.get(stove.id) || null;
    if (!plan || !plan.enabled) {
      stoveStatusById.set(stove.id, { state: 'off', keeperName: keeper?.name || null, reason: '' });
      continue;
    }
    if (!restAutoEnabled) {
      stoveStatusById.set(stove.id, { state: 'paused', keeperName: keeper?.name || null, reason: '厨房自动做菜总开关已暂停' });
      continue;
    }
    if (!hasAnyCooking3) {
      stoveStatusById.set(stove.id, { state: 'blocked', keeperName: null, reason: '需烹饪高级(3级)以上小宠解锁自动做菜' });
      continue;
    }
    if (!keeper) {
      const tired = restingOrSickIn('kitchen', 'cooking', 3);
      stoveStatusById.set(stove.id, {
        state: 'blocked',
        keeperName: null,
        reason: tired ? '厨师小宠体力不足/生病休养中' : '未派烹饪 3 级以上小宠驻餐厅，或超出看管灶台上限',
      });
      continue;
    }
    if (stove.status === 'burned') {
      stoveStatusById.set(stove.id, {
        state: 'blocked',
        keeperName: keeper.name,
        reason: '灶台已成糊菜(7折降价)，需先手动端出或清理后才会恢复自动开锅',
      });
      continue;
    }
    if (stove.status === 'ready' && stove.recipeId) {
      const rec = RECIPES[stove.recipeId];
      const mXp = state.restaurant?.recipeMastery?.[stove.recipeId]?.xp || 0;
      const q = QUALITIES[stove.readyQuality] ? stove.readyQuality : 'normal';
      const isDouble = Boolean(stove.doubleIngredients);
      const pr = rec ? computeRecipePricing(rec.id, mXp, q, isDouble) : null;
      const serv = stove.readyServings > 0 ? stove.readyServings : (pr ? pr.batchOutput * (stove.batches || 1) : 1);
      const uPrice = stove.readyUnitPrice > 0 ? stove.readyUnitPrice : (pr?.unitPrice || 1);
      const simReady = simulatePlaceServings(state, stove.recipeId, q, serv, stove, uPrice, false, isDouble);
      if (!simReady.ok) {
        stoveStatusById.set(stove.id, {
          state: 'blocked',
          keeperName: keeper.name,
          reason: '已出锅但橱窗与备餐柜已满，待售出腾位后自动端出',
        });
        continue;
      }
    }
    if (stove.status === 'idle') {
      const check = canAutoCookStoveNow(state, stove);
      if (!check.ok) {
        stoveStatusById.set(stove.id, { state: 'blocked', keeperName: keeper.name, reason: check.reason });
        continue;
      }
    }
    stoveStatusById.set(stove.id, { state: 'active', keeperName: keeper.name, reason: `${keeper.name} 托管运转中` });
  }

  return {
    farm: {
      hasAnyMaster: hasAnyFarmMaster,
      plotStatusById,
      keeperByPlotId: farmKeeperByPlotId,
    },
    processing: {
      enabled: procEnabled,
      hasAnyCooking2,
      keeperName: procKeeper?.name || null,
      blockedGlobal: procBlockedGlobal,
      targets: targetDiagnostics,
    },
    kitchen: {
      enabled: restAutoEnabled,
      hasAnyCooking3,
      managedStoveCap,
      stoveStatusById,
      keeperByStoveId: stoveKeeperById,
    },
  };
}
