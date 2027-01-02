const query = new URL(import.meta.url).search;
const v = await import(new URL(`../../../vendor/valibot.mjs${query}`, import.meta.url).href);
const {
  SAVE_VERSION, QUALITIES, CROPS, FERTILIZERS, ANIMALS, ANIMAL_STAGES, ANIMAL_PERSONALITIES,
  INSECT_BOX_LEVELS, FEED_TROUGH_LEVELS, POND_POOLS, AQUATICS, BAITS, POND_EVENTS, EXPEDITION_SUPPLY_IDS, EXPEDITION_EQUIPMENT,
  FURNITURE, CUISINES, PROCESSED_GOODS, RECIPES, EXPEDITION_MAPS, PET_COATS, PET_STAGES, PET_PERSONALITIES,
  PET_TALENTS, ACADEMY_COURSES, TOWN_JOBS, EXPANSION_COSTS, CHORES, ITEMS, SHOWCASE_SLOT_CAPACITY, PREP_CABINET_CAPACITY,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { EXPEDITION_GOALS, EXPEDITION_STRATEGIES } = await import(new URL(`../expedition.js${query}`, import.meta.url).href);
const { HOUR_MS, STARTING_GOLD, createEmptyPondSlot, freshPondWater, getDayKey, generateDailyTrend, generateDailyCommissions } = await import(new URL(`./helpers.js${query}`, import.meta.url).href);

export const MAX_GOLD_INPUT = 1_000_000_000;
export const MAX_RESERVE_KEEP = 1_000_000;

/** 创建初始纯 JSON 存档状态 */
export function createInitialCatnestState(opts = {}) {
  const nowMs = Number.isFinite(opts.nowMs) ? Math.floor(opts.nowMs) : Date.now();
  const seed = (Number(opts.seed) >>> 0) || ((nowMs ^ 0x9e3779b9) >>> 0) || 1;

  const maps = {};
  for (const m of Object.values(EXPEDITION_MAPS)) {
    maps[m.id] = {
      unlocked: false,
      exploration: 0,
      runs: 0,
      discoveredNodes: [],
      discoveredEvents: [],
      hiddenEggClaimed: false,
      memorialBought: false,
    };
  }

  const furniture = {};
  for (const f of Object.values(FURNITURE)) {
    furniture[f.id] = { built: false, refined: false };
  }

  const state = {
    v: SAVE_VERSION,
    seed,
    rngStep: 0,
    uidCounter: 10,
    createdAt: nowMs,
    lastSettledAt: nowMs,
    gold: STARTING_GOLD,
    peakGold: STARTING_GOLD,
    xp: 0,
    level: 1,
    inventory: {
      seed_wheat: { normal: 3, fine: 0, prime: 0 },
      seed_cabbage: { normal: 3, fine: 0, prime: 0 },
    },
    inventoryRules: {},
    usedEquipment: [],
    plots: [
      { id: 0, status: 'empty', cropId: null, batchHours: 0, plantedAt: 0, grownMs: 0, lastTickAt: 0, readyAt: 0, witherAt: 0, waterLevel: 1, nextWaterDryAt: 0, bugAt: 0, hasBug: false, antiBug: false, fertilizerId: null, autoRepeat: false, autoPlan: null },
      { id: 1, status: 'empty', cropId: null, batchHours: 0, plantedAt: 0, grownMs: 0, lastTickAt: 0, readyAt: 0, witherAt: 0, waterLevel: 1, nextWaterDryAt: 0, bugAt: 0, hasBug: false, antiBug: false, fertilizerId: null, autoRepeat: false, autoPlan: null },
    ],
    farmAutoConfig: {
      autoBuySeeds: false,
      minReserveGold: 500,
    },
    insectBox: {
      unlocked: false,
      level: 1,
      count: 0,
      lastProducedAt: nowMs,
    },
    ranchCapacity: 4,
    feedTroughLevel: 0,
    feedTroughUnlocked: false,
    feedTroughStock: {},
    unlockedSpecies: [],
    animals: [],
    animalFeedRules: {},
    ponds: {
      shallow: { water: freshPondWater('shallow'), unlocked: false, maxSlots: 2, slots: [0, 1].map(createEmptyPondSlot) },
      flowing: { water: freshPondWater('flowing'), unlocked: false, maxSlots: 2, slots: [0, 1].map(createEmptyPondSlot) },
      deep_sea: { water: freshPondWater('deep_sea'), unlocked: false, maxSlots: 2, slots: [0, 1].map(createEmptyPondSlot) },
    },
    processing: {
      food: { maxSlots: 2, tasks: [] },
      compound: { maxSlots: 2, tasks: [] },
      craft: { maxSlots: 1, tasks: [] },
    },
    processingAuto: {
      enabled: true,
      targets: {},
    },
    restaurant: {
      reserveDefaultMigrated: true,
      warmerUnlocked: false,
      autoCookEnabled: true,
      stoves: [0, 1, 2].map((id) => ({
        id, status: 'idle', recipeId: null, batches: 1, doubleIngredients: false, startedAt: 0, readyAt: 0, burnAt: 0,
        reserveShowcase: false, qualityScore: 0, readyQuality: null, readyServings: 0,
        readyUnitPrice: 0, readyUnitCost: 0, readyMasteryXp: 0, autoPlan: null,
      })),
      showcase: {
        salesTier: 1,
        maxSlots: 3,
        slotCapacity: SHOWCASE_SLOT_CAPACITY,
        slots: [],
      },
      prepCabinet: {
        maxItems: PREP_CABINET_CAPACITY,
        items: [],
      },
      salesHistory: {
        todayKey: getDayKey(nowMs),
        todayRevenue: 0,
        todayCost: 0,
        todayCostCents: 0,
        todayProfit: 0,
        todaySold: 0,
        totalSold: 0,
        totalRevenue: 0,
        byRecipe: {},
      },
      recipeMastery: {},
      dailyTrend: null,
    },
    pets: [],
    petEggs: [
      { uid: 'egg_init', coatId: 'cream_tabby', sourceMapId: null, obtainedAt: nowMs, hatchAt: nowMs + HOUR_MS },
    ],
    recentHatched: [],
    furniture,
    clothCare: {
      beddingUntilMs: 0,
      cushionUntilMs: 0,
    },
    expeditions: {
      tripSeq: 0,
      active: [],
      maps,
      recentLogs: [],
      permanentDiscoveries: {
        crops: [],
        fish: [],
        coats: [],
        blueprints: [],
        shards: [],
        relics: [],
        fishKings: [],
        fishKingTotalCount: 0,
        fishKingSpecies: [],
      },
    },
    commissions: null,
    chores: {
      nextRefreshAt: 0,
      lastChoreId: null,
    },
    emergencyClaimedCount: 0,
    pendingBrief: null,
  };

  state.restaurant.dailyTrend = generateDailyTrend(state, nowMs);
  state.commissions = generateDailyCommissions(state, nowMs);
  return state;
}

const MAX_VALID_TIME_MS = 8.64e15;

// 只做布尔判定，不将解析后的对象写回存档。
const plainObject = v.custom((x) => {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const proto = Object.getPrototypeOf(x);
  return proto === Object.prototype || proto === null;
});
const finiteNumber = v.pipe(v.number(), v.finite());
const nonNegative = v.pipe(v.number(), v.integer(), v.minValue(0));
const positive = v.pipe(v.number(), v.integer(), v.minValue(1));
const safeId = v.pipe(v.string(), v.maxLength(80), v.regex(/^[a-zA-Z0-9_-]+$/));

const ruleChoices = v.picklist(['normal', 'keep', 'lock']);
const plotChoices = v.picklist(['empty', 'growing', 'mature', 'withered']);
const slotChoices = v.picklist(['empty', 'growing', 'mature', 'spoiled']);
const pondSizeChoices = v.picklist(['normal', 'giant', 'king']);
const taskChoices = v.picklist(['queued', 'waiting_deps', 'running', 'done']);
const stoveChoices = v.picklist(['idle', 'cooking', 'ready', 'burned']);
const petChoices = v.picklist(['idle', 'resting', 'station', 'studying', 'working', 'expedition', 'recovering']);

// 仅表单输入允许转换和夹紧。存档校验继续严格拒绝越界或类型不符的值。
function boundedInput(max) {
  const schema = v.pipe(v.number(), v.finite(), v.transform(Math.floor), v.toMinValue(0), v.toMaxValue(max));
  return (value, fallback = 0) => {
    const result = v.safeParse(schema, Number(value));
    return result.success ? (result.output || 0) : fallback;
  };
}

export const clampGoldInput = boundedInput(MAX_GOLD_INPUT);
export const clampReserveInput = boundedInput(MAX_RESERVE_KEEP);

function isPlainObj(x) {
  return v.is(plainObject, x);
}

function isNonNegInt(x, max = Number.MAX_SAFE_INTEGER) {
  return v.is(nonNegative, x) && x <= max;
}

function isPosInt(x, max = Number.MAX_SAFE_INTEGER) {
  return v.is(positive, x) && x <= max;
}

function isFiniteNum(x, min = -Infinity, max = Infinity) {
  return v.is(finiteNumber, x) && x >= min && x <= max;
}

function isTimeMs(x) {
  return isFiniteNum(x, 0, MAX_VALID_TIME_MS);
}

function known(table, key) {
  return typeof key === 'string' && Object.hasOwn(table, key);
}

function isSafeId(x) {
  return v.is(safeId, x);
}

function isStrictPureJson(val, seen = new WeakSet(), depth = 0) {
  if (depth > 40) return false;
  if (val === null) return true;
  const t = typeof val;
  if (t === 'boolean' || t === 'string') return true;
  if (t === 'number') return Number.isFinite(val);
  if (t !== 'object') return false; // undefined, function, symbol, bigint

  if (seen.has(val)) return false;
  seen.add(val);

  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      if (!(i in val)) return false;
      if (!isStrictPureJson(val[i], seen, depth + 1)) return false;
    }
    return true;
  }

  if (!isPlainObj(val)) return false;
  for (const key of Object.keys(val)) {
    if (val[key] === undefined) return false;
    if (!isStrictPureJson(val[key], seen, depth + 1)) return false;
  }
  return true;
}

/** 验证存档是否为合法纯 JSON 状态 */
export function isValidCatnestState(state) {
  if (!isStrictPureJson(state) || !isPlainObj(state)) return false;
  if (state.v !== SAVE_VERSION) return false;
  if (!isNonNegInt(state.seed) || !isNonNegInt(state.rngStep) || !isNonNegInt(state.uidCounter)) return false;
  if (!isTimeMs(state.createdAt) || !isTimeMs(state.lastSettledAt)) return false;
  if (state.pausedAtMs !== undefined && state.pausedAtMs !== null && !isTimeMs(state.pausedAtMs)) return false;
  if (state.peakGold !== undefined && !isFiniteNum(state.peakGold, 0, 1e12)) return false;
  if (!isFiniteNum(state.gold, 0, 1e12) || !isFiniteNum(state.xp, 0, 1e12)) return false;
  if (!Number.isInteger(state.level) || state.level < 1 || state.level > 30) return false;
  if (!isNonNegInt(state.ranchCapacity, 16) || state.ranchCapacity < 4) return false;
  if (!isNonNegInt(state.feedTroughLevel, FEED_TROUGH_LEVELS.length)) return false;
  if (state.feedTroughUnlocked !== undefined && typeof state.feedTroughUnlocked !== 'boolean') return false;
  if (state.feedTroughStock !== undefined) {
    if (!isPlainObj(state.feedTroughStock)) return false;
    for (const [id, cnt] of Object.entries(state.feedTroughStock)) {
      if (!known(ITEMS, id) || !isNonNegInt(cnt, 10000)) return false;
    }
  }
  if (state.feedTroughQuality !== undefined) {
    if (!isPlainObj(state.feedTroughQuality)) return false;
    for (const [id, grades] of Object.entries(state.feedTroughQuality)) {
      if (!known(ITEMS, id) || !isPlainObj(grades) || !isNonNegInt(grades.fine) || !isNonNegInt(grades.prime)) return false;
      if (grades.fine + grades.prime > (state.feedTroughStock?.[id] || 0)) return false;
    }
  }
  if (!Array.isArray(state.unlockedSpecies) || !state.unlockedSpecies.every((s) => typeof s === 'string' && known(ANIMALS, s))) return false;
  if (!isNonNegInt(state.emergencyClaimedCount)) return false;

  // inventory & inventoryRules
  if (!isPlainObj(state.inventory)) return false;
  for (const [id, stack] of Object.entries(state.inventory)) {
    if (!known(ITEMS, id) || !isPlainObj(stack)) return false;
    for (const [q, cnt] of Object.entries(stack)) {
      if (!known(QUALITIES, q) || !isNonNegInt(cnt)) return false;
    }
  }
  if (!isPlainObj(state.inventoryRules)) return false;
  for (const [id, rule] of Object.entries(state.inventoryRules)) {
    if (!known(ITEMS, id) || !isPlainObj(rule)) return false;
    if (!v.is(ruleChoices, rule.mode)) return false;
    if (!isNonNegInt(rule.keepAmount, MAX_RESERVE_KEEP)) return false;
  }

  // usedEquipment
  if (!Array.isArray(state.usedEquipment)) return false;
  for (const eq of state.usedEquipment) {
    if (!isPlainObj(eq) || !isSafeId(eq.uid) || !known(EXPEDITION_EQUIPMENT, eq.itemId)) return false;
    if (!isNonNegInt(eq.durability, 100) || !isPosInt(eq.maxDurability, 100)) return false;
    if (typeof eq.inUse !== 'boolean') return false;
    if (eq.count !== undefined && !isPosInt(eq.count, 100000)) return false;
  }

  // plots
  if (!Array.isArray(state.plots) || state.plots.length < 2 || state.plots.length > EXPANSION_COSTS.plots.length) return false;
  for (const plot of state.plots) {
    if (!isPlainObj(plot) || !isNonNegInt(plot.id, EXPANSION_COSTS.plots.length)) return false;
    if (!v.is(plotChoices, plot.status)) return false;
    if (plot.cropId !== null && !known(CROPS, plot.cropId)) return false;
    if ((plot.status === 'growing' || plot.status === 'mature') && (plot.cropId === null || !(plot.batchHours > 0))) return false;
    if (!isFiniteNum(plot.batchHours, 0, 1000) || !isTimeMs(plot.plantedAt) || !isFiniteNum(plot.grownMs, 0, 1e13)) return false;
    if (!isTimeMs(plot.lastTickAt) || !isTimeMs(plot.readyAt) || !isTimeMs(plot.witherAt)) return false;
    if (!isFiniteNum(plot.waterLevel, 0, 10) || !isTimeMs(plot.nextWaterDryAt) || !isTimeMs(plot.bugAt)) return false;
    if (typeof plot.hasBug !== 'boolean' || typeof plot.antiBug !== 'boolean' || typeof plot.autoRepeat !== 'boolean') return false;
    if (plot.fertilizerId !== null && !known(FERTILIZERS, plot.fertilizerId)) return false;
    if (plot.autoPlan !== undefined && plot.autoPlan !== null) {
      const ap = plot.autoPlan;
      if (!isPlainObj(ap) || typeof ap.enabled !== 'boolean' || !known(CROPS, ap.cropId)) return false;
      if (!isFiniteNum(ap.batchHours, 1, 1000) || typeof ap.antiBug !== 'boolean') return false;
      if (ap.fertilizerId !== null && ap.fertilizerId !== undefined && !known(FERTILIZERS, ap.fertilizerId)) return false;
    }
    if (plot.lastAutoHarvest !== undefined && plot.lastAutoHarvest !== null) {
      const ah = plot.lastAutoHarvest;
      if (!isPlainObj(ah) || typeof ah.petName !== 'string' || ah.petName.length > 60) return false;
      if (!known(CROPS, ah.cropId) || typeof ah.cropName !== 'string' || ah.cropName.length > 40) return false;
      if (!isPosInt(ah.qty, 10000) || !isTimeMs(ah.atMs)) return false;
    }
  }
  if (state.farmAutoConfig !== undefined) {
    if (!isPlainObj(state.farmAutoConfig)) return false;
    if (typeof state.farmAutoConfig.autoBuySeeds !== 'boolean') return false;
    if (!isFiniteNum(state.farmAutoConfig.minReserveGold, 0, MAX_GOLD_INPUT)) return false;
  }

  // insectBox
  if (!isPlainObj(state.insectBox)) return false;
  if (typeof state.insectBox.unlocked !== 'boolean') return false;
  if (!isPosInt(state.insectBox.level, INSECT_BOX_LEVELS.length)) return false;
  if (!isNonNegInt(state.insectBox.count, 1000) || !isTimeMs(state.insectBox.lastProducedAt)) return false;
  if (state.insectBox.lastAutoCollect !== undefined && state.insectBox.lastAutoCollect !== null) {
    const ac = state.insectBox.lastAutoCollect;
    if (!isPlainObj(ac) || typeof ac.petName !== 'string' || ac.petName.length > 60) return false;
    if (!isPosInt(ac.qty, 1000) || !isTimeMs(ac.atMs)) return false;
  }

  // animals & animalFeedRules
  if (!Array.isArray(state.animals) || state.animals.length > 32) return false;
  for (const a of state.animals) {
    if (!isPlainObj(a) || !isSafeId(a.uid) || !known(ANIMALS, a.speciesId)) return false;
    if (typeof a.name !== 'string' || a.name.length > 60 || !known(ANIMAL_PERSONALITIES, a.personality)) return false;
    if (!isTimeMs(a.bornAt) || !known(ANIMAL_STAGES, a.stage) || !isTimeMs(a.fedUntilMs)) return false;
    if (a.hungrySinceMs !== null && !isTimeMs(a.hungrySinceMs)) return false;
    if (!isFiniteNum(a.cleanliness, 0, 100) || !isTimeMs(a.nextProduceAt) || typeof a.sick !== 'boolean') return false;
    if (!isPlainObj(a.pendingProducts)) return false;
    for (const [q, cnt] of Object.entries(a.pendingProducts)) {
      if (!known(QUALITIES, q) || !isNonNegInt(cnt)) return false;
    }
    if (a.yieldCarry !== undefined && !isFiniteNum(a.yieldCarry, 0, 100)) return false;
    if (a.agedOut !== undefined && typeof a.agedOut !== 'boolean') return false;
    if (a.growthBoostMs !== undefined && !isFiniteNum(a.growthBoostMs, 0, 1e12)) return false;
    if (a.lastAutoCollect !== undefined && a.lastAutoCollect !== null) {
      const ac = a.lastAutoCollect;
      if (!isPlainObj(ac) || typeof ac.petName !== 'string' || ac.petName.length > 60) return false;
      if (typeof ac.productName !== 'string' || ac.productName.length > 40) return false;
      if (!isPosInt(ac.qty, 10000) || !isTimeMs(ac.atMs)) return false;
    }
  }
  if (!isPlainObj(state.animalFeedRules)) return false;
  for (const [spId, rule] of Object.entries(state.animalFeedRules)) {
    if (!known(ANIMALS, spId) || !isPlainObj(rule)) return false;
    if (typeof rule.preferInventory !== 'boolean' || typeof rule.allowSubstitute !== 'boolean' || typeof rule.autoBuy !== 'boolean') return false;
    if (!isFiniteNum(rule.maxDailySpend, 0, MAX_GOLD_INPUT) || !isFiniteNum(rule.minReserveGold, 0, MAX_GOLD_INPUT) || !isFiniteNum(rule.dailySpent, 0, MAX_GOLD_INPUT)) return false;
    if (typeof rule.dailySpentDay !== 'string') return false;
  }

  // ponds
  if (!isPlainObj(state.ponds) || Object.keys(state.ponds).length !== 3) return false;
  for (const poolId of ['shallow', 'flowing', 'deep_sea']) {
    const pool = state.ponds[poolId];
    if (!isPlainObj(pool) || typeof pool.unlocked !== 'boolean') return false;
    if (!isPosInt(pool.maxSlots, POND_POOLS[poolId].maxSlots) || !Array.isArray(pool.slots) || pool.slots.length !== pool.maxSlots) return false;
    if (pool.water !== undefined && (!isPlainObj(pool.water)
        || !isFiniteNum(pool.water.capacityMs, 1, 1000 * HOUR_MS)
        || !isFiniteNum(pool.water.remainingMs, 0, pool.water.capacityMs))) return false;
    if (pool.yieldCarryPct !== undefined && (!isPlainObj(pool.yieldCarryPct)
        || Object.entries(pool.yieldCarryPct).some(([id, pct]) => AQUATICS[id]?.pool !== poolId || !isNonNegInt(pct, 99)))) return false;
    const slotIds = new Set();
    for (const slot of pool.slots) {
      if (!isPlainObj(slot) || !isNonNegInt(slot.id, pool.maxSlots - 1) || slotIds.has(slot.id)) return false;
      slotIds.add(slot.id);
      if (!v.is(slotChoices, slot.status)) return false;
      if (slot.fishId !== null && !known(AQUATICS, slot.fishId)) return false;
      if (slot.baitId !== null && !known(BAITS, slot.baitId)) return false;
      if (slot.status !== 'empty' && (AQUATICS[slot.fishId]?.pool !== poolId || !(slot.batchHours > 0))) return false;
      if (!isFiniteNum(slot.batchHours, 0, 1000) || !isTimeMs(slot.startedAt) || !isFiniteNum(slot.grownMs, 0, 1e13)) return false;
      if (!isTimeMs(slot.readyAt) || !isTimeMs(slot.spoilAt) || !isFiniteNum(slot.waterQuality, 0, 100)) return false;
      if (slot.dirtySinceMs !== null && !isTimeMs(slot.dirtySinceMs)) return false;
      if (!isTimeMs(slot.nextDirtyAt) || typeof slot.autoRepeat !== 'boolean') return false;
      if (slot.eventTriggered !== null && !POND_EVENTS.some((e) => e.id === slot.eventTriggered)) return false;
      if (slot.readySizeType !== undefined && slot.readySizeType !== null && !v.is(pondSizeChoices, slot.readySizeType)) return false;
      if (slot.readyWeightKg !== undefined && slot.readyWeightKg !== null && !isFiniteNum(slot.readyWeightKg, 0, 1e6)) return false;
      if (slot.lastAutoHarvest !== undefined && slot.lastAutoHarvest !== null) {
        const ah = slot.lastAutoHarvest;
        if (!isPlainObj(ah) || typeof ah.petName !== 'string' || ah.petName.length > 60) return false;
        if (!known(AQUATICS, ah.fishId) || typeof ah.fishName !== 'string' || ah.fishName.length > 40) return false;
        if (!isPosInt(ah.qty, 10000) || !isTimeMs(ah.atMs)) return false;
      }
    }
  }

  // processing
  if (!isPlainObj(state.processing) || Object.keys(state.processing).length !== 3) return false;
  for (const lineKey of ['food', 'compound', 'craft']) {
    const line = state.processing[lineKey];
    if (!isPlainObj(line) || !isPosInt(line.maxSlots, EXPANSION_COSTS.processingSlots[lineKey].length) || !Array.isArray(line.tasks) || line.tasks.length > 100) return false;
    if (line.lastAutoCollect !== undefined && line.lastAutoCollect !== null) {
      const ac = line.lastAutoCollect;
      if (!isPlainObj(ac) || typeof ac.petName !== 'string' || ac.petName.length > 60) return false;
      if (typeof ac.itemName !== 'string' || ac.itemName.length > 60) return false;
      if (!isPosInt(ac.qty, 10000) || !isTimeMs(ac.atMs)) return false;
    }
    for (const task of line.tasks) {
      if (!isPlainObj(task) || !isSafeId(task.uid) || !isSafeId(task.recipeId) || typeof task.name !== 'string') return false;
      if (!isPosInt(task.qty, 1000) || !isFiniteNum(task.durationMs, 0, 1e13) || !isTimeMs(task.startedAt) || !isTimeMs(task.finishAt)) return false;
      if (!v.is(taskChoices, task.status)) return false;
      if (task.collected !== undefined && task.collected !== false) return false;
      if (!Array.isArray(task.outputs)) return false;
      for (const out of task.outputs) {
        if (!isPlainObj(out) || !known(ITEMS, out.id) || !isPosInt(out.qty)) return false;
        if (out.quality !== undefined && !known(QUALITIES, out.quality)) return false;
      }
      if (task.consumedInputs !== undefined) {
        if (!Array.isArray(task.consumedInputs)) return false;
        for (const ci of task.consumedInputs) {
          if (!isPlainObj(ci) || !known(ITEMS, ci.itemId) || !known(QUALITIES, ci.quality) || !isPosInt(ci.qty, MAX_RESERVE_KEEP)) return false;
        }
      }
    }
  }

  if (state.processingAuto !== undefined) {
    if (!isPlainObj(state.processingAuto) || typeof state.processingAuto.enabled !== 'boolean' || !isPlainObj(state.processingAuto.targets)) return false;
    for (const [gId, rule] of Object.entries(state.processingAuto.targets)) {
      if (!known(PROCESSED_GOODS, gId) || !isPlainObj(rule)) return false;
      if (!isPosInt(rule.targetQty, 99)) return false;
      if (rule.useQuality !== undefined && !known(QUALITIES, rule.useQuality)) return false;
    }
  }

  // restaurant
  const rest = state.restaurant;
  if (!isPlainObj(rest) || !Array.isArray(rest.stoves) || rest.stoves.length < 1 || rest.stoves.length > EXPANSION_COSTS.stoves.length) return false;
  if (rest.reserveDefaultMigrated !== undefined && typeof rest.reserveDefaultMigrated !== 'boolean') return false;
  if (rest.warmerUnlocked !== undefined && typeof rest.warmerUnlocked !== 'boolean') return false;
  if (rest.autoCookEnabled !== undefined && typeof rest.autoCookEnabled !== 'boolean') return false;
  for (const stove of rest.stoves) {
    if (!isPlainObj(stove) || !isNonNegInt(stove.id, EXPANSION_COSTS.stoves.length)) return false;
    if (!v.is(stoveChoices, stove.status)) return false;
    if (stove.recipeId !== null && !known(RECIPES, stove.recipeId)) return false;
    if (!isPosInt(stove.batches, 8) || !isTimeMs(stove.startedAt) || !isTimeMs(stove.readyAt) || !isTimeMs(stove.burnAt)) return false;
    if (stove.doubleIngredients !== undefined && typeof stove.doubleIngredients !== 'boolean') return false;
    if (typeof stove.reserveShowcase !== 'boolean' || !isFiniteNum(stove.qualityScore, 0, 10)) return false;
    if (stove.status !== 'idle' && !stove.recipeId) return false;
    if (stove.readyServings !== undefined && !isNonNegInt(stove.readyServings)) return false;
    for (const key of ['readyUnitPrice', 'readyUnitCost', 'readyMasteryXp']) {
      if (stove[key] !== undefined && !isFiniteNum(stove[key], 0, 1e9)) return false;
    }
    if (stove.actualInputCost !== undefined && !isFiniteNum(stove.actualInputCost, 0, 1e9)) return false;
    if (stove.readyQuality != null && !known(QUALITIES, stove.readyQuality)) return false;
    if (stove.autoPlan !== undefined && stove.autoPlan !== null) {
      const sp = stove.autoPlan;
      if (!isPlainObj(sp) || typeof sp.enabled !== 'boolean' || !known(RECIPES, sp.recipeId)) return false;
      if (!isPosInt(sp.batches, 8)) return false;
      if (sp.doubleIngredients !== undefined && typeof sp.doubleIngredients !== 'boolean') return false;
      if (sp.quality !== undefined && !known(QUALITIES, sp.quality)) return false;
      if (sp.reserveShowcase !== undefined && typeof sp.reserveShowcase !== 'boolean') return false;
    }
    if (stove.lastAutoServe !== undefined && stove.lastAutoServe !== null) {
      const as = stove.lastAutoServe;
      if (!isPlainObj(as) || typeof as.petName !== 'string' || as.petName.length > 60) return false;
      if (typeof as.recipeName !== 'string' || as.recipeName.length > 60) return false;
      if (!isPosInt(as.servings, 10000) || !isTimeMs(as.atMs)) return false;
    }
  }
  if (!isPlainObj(rest.showcase) || !isPosInt(rest.showcase.salesTier, 6) || !isPosInt(rest.showcase.maxSlots, 8)) return false;
  if (!isPosInt(rest.showcase.slotCapacity, SHOWCASE_SLOT_CAPACITY) || !Array.isArray(rest.showcase.slots) || rest.showcase.slots.length > 8) return false;
  for (const slot of rest.showcase.slots) {
    if (!isPlainObj(slot) || !known(RECIPES, slot.recipeId) || !known(QUALITIES, slot.quality)) return false;
    if (!isPosInt(slot.count, SHOWCASE_SLOT_CAPACITY) || !isFiniteNum(slot.unitPrice, 0, 1e9) || !isFiniteNum(slot.unitCost, 0, 1e9)) return false;
    if (slot.salesUnits !== undefined && !isNonNegInt(slot.salesUnits)) return false;
    if (slot.burned !== undefined && typeof slot.burned !== 'boolean') return false;
    if (slot.doubleIngredients !== undefined && typeof slot.doubleIngredients !== 'boolean') return false;
    if (!isTimeMs(slot.addedAt) || !isFiniteNum(slot.salesProgress, 0, SHOWCASE_SLOT_CAPACITY)) return false;
  }
  if (!isPlainObj(rest.prepCabinet) || !isPosInt(rest.prepCabinet.maxItems, 100) || !Array.isArray(rest.prepCabinet.items)) return false;
  let prepTotal = 0;
  for (const item of rest.prepCabinet.items) {
    if (!isPlainObj(item) || !known(RECIPES, item.recipeId) || !known(QUALITIES, item.quality)) return false;
    if (!isPosInt(item.count, rest.prepCabinet.maxItems) || !isFiniteNum(item.unitPrice, 0, 1e9)) return false;
    if (item.unitCost !== undefined && !isFiniteNum(item.unitCost, 0, 1e9)) return false;
    if (item.burned !== undefined && typeof item.burned !== 'boolean') return false;
    if (item.doubleIngredients !== undefined && typeof item.doubleIngredients !== 'boolean') return false;
    prepTotal += item.count;
  }
  if (prepTotal > rest.prepCabinet.maxItems) return false;
  if (!isPlainObj(rest.salesHistory) || typeof rest.salesHistory.todayKey !== 'string') return false;
  if (rest.salesHistory.todayCostCents !== undefined && !isNonNegInt(rest.salesHistory.todayCostCents)) return false;
  if (!isFiniteNum(rest.salesHistory.todayRevenue, 0, 1e12) || !isFiniteNum(rest.salesHistory.todayCost, 0, 1e12)) return false;
  if (!isFiniteNum(rest.salesHistory.todayProfit, -1e12, 1e12) || !isNonNegInt(rest.salesHistory.todaySold)) return false;
  if (!isNonNegInt(rest.salesHistory.totalSold) || !isFiniteNum(rest.salesHistory.totalRevenue, 0, 1e12) || !isPlainObj(rest.salesHistory.byRecipe)) return false;
  if (!isPlainObj(rest.recipeMastery)) return false;
  for (const [rId, m] of Object.entries(rest.recipeMastery)) {
    if (!known(RECIPES, rId) || !isPlainObj(m)) return false;
    if (!isFiniteNum(m.xp, 0, 1e9) || !isNonNegInt(m.cookedCount) || !isNonNegInt(m.soldCount) || typeof m.nameplateBought !== 'boolean') return false;
  }
  if (rest.dailyTrend !== null) {
    if (!isPlainObj(rest.dailyTrend) || typeof rest.dailyTrend.dayKey !== 'string') return false;
    if (!known(CUISINES, rest.dailyTrend.hotCuisine) || !known(CUISINES, rest.dailyTrend.tomorrowHotCuisine)) return false;
    if (!Array.isArray(rest.dailyTrend.recommendedIds) || !rest.dailyTrend.recommendedIds.every((id) => known(RECIPES, id))) return false;
  }

  // pets, petEggs, furniture, clothCare
  if (!Array.isArray(state.pets)) return false;
  for (const p of state.pets) {
    if (!isPlainObj(p) || !isSafeId(p.uid) || typeof p.name !== 'string' || p.name.length > 60) return false;
    if (!known(PET_COATS, p.coatId) || !known(PET_PERSONALITIES, p.personality) || !known(PET_STAGES, p.stage)) return false;
    if (!Array.isArray(p.talents) || !p.talents.every((tl) => known(PET_TALENTS, tl))) return false;
    if (!isTimeMs(p.bornAt) || !isFiniteNum(p.careAgeMs, 0, 1e14)) return false;
    if (!isFiniteNum(p.stamina, 0, 200) || !isFiniteNum(p.maxStamina, 1, 200)) return false;
    if (!isFiniteNum(p.cleanliness, 0, 100) || !isFiniteNum(p.happiness, 0, 100) || typeof p.sick !== 'boolean') return false;
    if (!isPlainObj(p.certs)) return false;
    for (const [br, lv] of Object.entries(p.certs)) {
      if (!known(ACADEMY_COURSES, br) || !isNonNegInt(lv, 4)) return false;
    }
    if (p.jobHours !== undefined) {
      if (!isPlainObj(p.jobHours)) return false;
      for (const [jId, hrs] of Object.entries(p.jobHours)) {
        if (!known(TOWN_JOBS, jId) || !isFiniteNum(hrs, 0, 1e9)) return false;
      }
    }
    if (p.jobXp !== undefined) {
      if (!isPlainObj(p.jobXp)) return false;
      for (const [jId, hrs] of Object.entries(p.jobXp)) {
        if (!known(TOWN_JOBS, jId) || !isFiniteNum(hrs, 0, 1e14)) return false;
      }
    }
    if (!v.is(petChoices, p.status)) return false;
    const task = p.task;
    if (['working', 'studying', 'expedition'].includes(p.status)) {
      if (!isPlainObj(task) || !isTimeMs(task.startedAt) || !isTimeMs(task.finishAt) || task.finishAt <= task.startedAt) return false;
      if (p.status === 'working' && (task.type !== 'job' || !known(TOWN_JOBS, task.jobId)
          || ![2, 6, 12, 24].includes(task.hours) || !isNonNegInt(task.wage, MAX_GOLD_INPUT))) return false;
      if (p.status === 'studying' && (task.type !== 'study' || !known(ACADEMY_COURSES, task.branch) || !isPosInt(task.tier, 4))) return false;
      if (p.status === 'expedition' && (task.type !== 'expedition' || !known(EXPEDITION_MAPS, task.mapId))) return false;
    }
  }
  if (state.recentHatched !== undefined && (!Array.isArray(state.recentHatched)
      || !state.recentHatched.every((h) => isPlainObj(h) && isSafeId(h.uid) && typeof h.name === 'string'))) return false;
  if (!Array.isArray(state.petEggs)) return false;
  for (const egg of state.petEggs) {
    if (!isPlainObj(egg) || !isSafeId(egg.uid) || !known(PET_COATS, egg.coatId)) return false;
    if (egg.sourceMapId !== null && !known(EXPEDITION_MAPS, egg.sourceMapId)) return false;
    if (!isTimeMs(egg.obtainedAt) || !isTimeMs(egg.hatchAt)) return false;
  }
  if (!isPlainObj(state.furniture)) return false;
  for (const [fId, fSt] of Object.entries(state.furniture)) {
    if (!known(FURNITURE, fId) || !isPlainObj(fSt) || typeof fSt.built !== 'boolean' || typeof fSt.refined !== 'boolean') return false;
  }
  if (!isPlainObj(state.clothCare) || !isTimeMs(state.clothCare.beddingUntilMs) || !isTimeMs(state.clothCare.cushionUntilMs)) return false;

  // expeditions
  const exp = state.expeditions;
  if (!isPlainObj(exp) || !Array.isArray(exp.active) || !isPlainObj(exp.maps) || !Array.isArray(exp.recentLogs) || !isPlainObj(exp.permanentDiscoveries)) return false;
  if (exp.tripSeq !== undefined && !isNonNegInt(exp.tripSeq)) return false;
  const away = new Set(state.pets.filter((p) => p.status === 'expedition').map((p) => p.uid));
  for (const act of exp.active) {
    if (!isPlainObj(act) || !isSafeId(act.uid) || !known(EXPEDITION_MAPS, act.mapId)) return false;
    if (!Array.isArray(act.petIds) || act.petIds.length < 1 || act.petIds.length > 3) return false;
    for (const uid of act.petIds) {
      if (!away.delete(uid)) return false;
      const task = state.pets.find((p) => p.uid === uid)?.task;
      if (task?.mapId !== act.mapId || task.finishAt !== act.endAt) return false;
    }
    if (!known(EXPEDITION_GOALS, act.goal) || !known(EXPEDITION_STRATEGIES, act.strategy)) return false;
    if (!Array.isArray(act.supplies) || act.supplies.length > 2 || !act.supplies.every((id) => EXPEDITION_SUPPLY_IDS.includes(id))) return false;
    if (act.supplyQualities !== undefined && (!Array.isArray(act.supplyQualities)
        || act.supplyQualities.length !== act.supplies.length || !act.supplyQualities.every((q) => known(QUALITIES, q)))) return false;
    if (!Array.isArray(act.equipmentUids) || !act.equipmentUids.every((u) => typeof u === 'string')) return false;
    const eqSeen = new Set();
    for (const eqUid of act.equipmentUids) {
      if (eqSeen.has(eqUid)) return false;
      eqSeen.add(eqUid);
      if (!state.usedEquipment.some((e) => e.uid === eqUid)) return false;
    }
    if (!isTimeMs(act.startedAt) || !isTimeMs(act.endAt) || !isPosInt(act.runNumber)) return false;
    if (act.tripNo !== undefined && !isPosInt(act.tripNo)) return false;
  }
  if (away.size) return false;
  for (const mapId of Object.keys(EXPEDITION_MAPS)) {
    const ms = exp.maps[mapId];
    if (!isPlainObj(ms) || typeof ms.unlocked !== 'boolean' || !isFiniteNum(ms.exploration, 0, 100) || !isNonNegInt(ms.runs)) return false;
    if (!Array.isArray(ms.discoveredNodes) || !ms.discoveredNodes.every((n) => typeof n === 'string')) return false;
    if (!Array.isArray(ms.discoveredEvents) || !ms.discoveredEvents.every((e) => typeof e === 'string')) return false;
    if (ms.nextTripNo !== undefined && !isNonNegInt(ms.nextTripNo)) return false;
    if (typeof ms.hiddenEggClaimed !== 'boolean' || typeof ms.memorialBought !== 'boolean') return false;
  }
  const isValidExpLogsList = (list) => {
    if (!Array.isArray(list)) return false;
    for (const log of list) {
      if (!isPlainObj(log) || !isPlainObj(log.summary) || !Array.isArray(log.logEntries)) return false;
      const sm = log.summary;
      if (typeof sm.mapName !== 'string' || typeof sm.timeRangeLabel !== 'string') return false;
      if (!isPosInt(sm.runNumber)) return false;
      if (sm.tripNo !== undefined && !isPosInt(sm.tripNo)) return false;
      if (!isFiniteNum(sm.explorationBefore, 0, 100) || !isFiniteNum(sm.explorationAfter, 0, 100)) return false;
      if (sm.startMs !== undefined && !isTimeMs(sm.startMs)) return false;
      if (sm.endMs !== undefined && !isTimeMs(sm.endMs)) return false;
      if (!Array.isArray(sm.petNames) || !sm.petNames.every((n) => typeof n === 'string')) return false;
      if (!isPlainObj(sm.loot)) return false;
      for (const [id, q] of Object.entries(sm.loot)) {
        if (typeof id !== 'string' || !isNonNegInt(q)) return false;
      }
      for (const le of log.logEntries) {
        if (!isPlainObj(le) || typeof le.timeLabel !== 'string' || typeof le.title !== 'string' || typeof le.text !== 'string') return false;
        if (le.timeMs !== undefined && !isTimeMs(le.timeMs)) return false;
        if (le.triggers !== undefined && (!Array.isArray(le.triggers) || !le.triggers.every((tr) => typeof tr === 'string'))) return false;
      }
    }
    return true;
  };
  if (!isValidExpLogsList(exp.recentLogs)) return false;
  if (exp.journal !== undefined && !isValidExpLogsList(exp.journal)) return false;

  const pd = exp.permanentDiscoveries;
  if (!Array.isArray(pd.crops) || !Array.isArray(pd.fish) || !Array.isArray(pd.coats) || !Array.isArray(pd.blueprints) || !Array.isArray(pd.shards) || !Array.isArray(pd.relics) || !Array.isArray(pd.fishKings)) return false;
  if (!pd.crops.every((x) => typeof x === 'string') || !pd.fish.every((x) => typeof x === 'string') || !pd.coats.every((x) => typeof x === 'string')) return false;
  if (!pd.blueprints.every((x) => typeof x === 'string') || !pd.shards.every((x) => typeof x === 'string') || !pd.relics.every((x) => typeof x === 'string')) return false;
  if (pd.fishKingTotalCount !== undefined && !isNonNegInt(pd.fishKingTotalCount)) return false;
  if (pd.fishKingSpecies !== undefined && (!Array.isArray(pd.fishKingSpecies) || !pd.fishKingSpecies.every((x) => typeof x === 'string'))) return false;
  for (const fk of pd.fishKings) {
    if (!isPlainObj(fk) || !isSafeId(fk.uid) || !known(AQUATICS, fk.fishId)) return false;
    if (typeof fk.title !== 'string' || !isFiniteNum(fk.weightKg, 0, 1e6) || !isTimeMs(fk.caughtAt)) return false;
  }

  // commissions & chores
  if (state.commissions !== null) {
    const c = state.commissions;
    if (!isPlainObj(c) || typeof c.dayKey !== 'string' || !isNonNegInt(c.rerollsLeft)) return false;
    if (c.rerollCount !== undefined && !isNonNegInt(c.rerollCount)) return false;
    if (!Array.isArray(c.basic) || !Array.isArray(c.pro) || !Array.isArray(c.weave)) return false;
    if (c.bulk !== undefined && !Array.isArray(c.bulk)) return false;
    const isValidCommission = (item, groupKey) => {
      if (!isPlainObj(item) || !isSafeId(item.id)) return false;
      if (typeof item.kind !== 'string' || item.kind.length === 0 || item.kind.length > 40) return false;
      if (item.difficulty !== undefined && !['easy', 'medium', 'hard'].includes(item.difficulty)) return false;
      if (!isFiniteNum(item.rewardGold, 0, MAX_GOLD_INPUT) || !isFiniteNum(item.rewardXp, 0, MAX_GOLD_INPUT)) return false;
      if (!isTimeMs(item.deadlineMs) || typeof item.completed !== 'boolean') return false;
      if (item.kind === 'weave' || groupKey === 'weave') {
        if (!Array.isArray(item.reqs) || item.reqs.length === 0) return false;
        return item.reqs.every((r) => isPlainObj(r) && known(ITEMS, r.id) && isPosInt(r.qty, MAX_RESERVE_KEEP));
      }
      if (item.reqs !== undefined) {
        if (!Array.isArray(item.reqs) || !item.reqs.every((r) => isPlainObj(r) && known(ITEMS, r.id) && isPosInt(r.qty, MAX_RESERVE_KEEP))) {
          return false;
        }
      }
      if (typeof item.itemId !== 'string' || item.itemId.length === 0) return false;
      if (item.itemType === 'dish' ? !known(RECIPES, item.itemId) : !known(ITEMS, item.itemId)) return false;
      return isPosInt(item.qty, MAX_RESERVE_KEEP);
    };
    if (!c.basic.every((it) => isValidCommission(it, 'basic'))) return false;
    if (c.bulk && !c.bulk.every((it) => isValidCommission(it, 'bulk'))) return false;
    if (!c.pro.every((it) => isValidCommission(it, 'pro'))) return false;
    if (!c.weave.every((it) => isValidCommission(it, 'weave'))) return false;
  }
  if (!isPlainObj(state.chores) || !isTimeMs(state.chores.nextRefreshAt)) return false;
  if (state.chores.lastChoreId !== null && !known(CHORES, state.chores.lastChoreId)) return false;

  if (state.pendingBrief !== null) {
    const pb = state.pendingBrief;
    if (!isPlainObj(pb)) return false;
    if (!isTimeMs(pb.fromMs) || !isTimeMs(pb.toMs) || !isFiniteNum(pb.durationMs, 0, 1e14)) return false;
    if (!isFiniteNum(pb.goldBefore, 0, 1e12) || !isFiniteNum(pb.goldAfter, 0, 1e12) || !isFiniteNum(pb.goldDelta, -1e12, 1e12)) return false;
    if (!isNonNegInt(pb.restaurantSold) || !isFiniteNum(pb.restaurantRevenue, 0, 1e12)) return false;
    if (!isFiniteNum(pb.jobWages, 0, 1e12) || !isFiniteNum(pb.autoBuySpent, 0, 1e12)) return false;
    if (!Array.isArray(pb.completedItems) || !pb.completedItems.every((s) => typeof s === 'string')) return false;
    if (!Array.isArray(pb.hazards) || !pb.hazards.every((s) => typeof s === 'string')) return false;
    if (pb.hatchedPetsCount !== undefined && !isNonNegInt(pb.hatchedPetsCount)) return false;
    if (pb.expeditionReports !== undefined) {
      if (!Array.isArray(pb.expeditionReports)) return false;
      for (const rep of pb.expeditionReports) {
        if (!isPlainObj(rep) || typeof rep.mapName !== 'string' || typeof rep.rewardText !== 'string') return false;
        if (!isPosInt(rep.runNumber)) return false;
        if (!isFiniteNum(rep.explorationBefore, 0, 100) || !isFiniteNum(rep.explorationAfter, 0, 100)) return false;
        if (!Array.isArray(rep.petNames) || !rep.petNames.every((s) => typeof s === 'string')) return false;
        if (!Array.isArray(rep.specials) || !rep.specials.every((s) => typeof s === 'string')) return false;
        if (!Array.isArray(rep.lootItems) || !rep.lootItems.every((s) => typeof s === 'string')) return false;
      }
    }
  }

  return true;
}

/** 修复历史旧档因浮点毫秒导致的 salesUnits/fedUntilMs 误差，并按活跃探险重建装备占用状态 */
export function repairCatnestSave(state) {
  if (!isPlainObj(state)) return false;
  let repaired = false;
  if (Array.isArray(state.animals)) {
    for (const a of state.animals) {
      if (isPlainObj(a) && typeof a.fedUntilMs === 'number' && Number.isFinite(a.fedUntilMs) && !Number.isInteger(a.fedUntilMs)) {
        a.fedUntilMs = Math.round(a.fedUntilMs);
        repaired = true;
      }
    }
  }
  if (Array.isArray(state.restaurant?.showcase?.slots)) {
    for (const sl of state.restaurant.showcase.slots) {
      if (isPlainObj(sl) && typeof sl.salesUnits === 'number' && Number.isFinite(sl.salesUnits) && sl.salesUnits >= 0 && !Number.isInteger(sl.salesUnits)) {
        sl.salesUnits = Math.round(sl.salesUnits);
        repaired = true;
      }
    }
  }
  if (Array.isArray(state.usedEquipment) && Array.isArray(state.expeditions?.active)) {
    const activeEqUids = new Set();
    for (const act of state.expeditions.active) {
      if (Array.isArray(act?.equipmentUids)) {
        for (const uid of act.equipmentUids) activeEqUids.add(uid);
      }
    }
    for (const eq of state.usedEquipment) {
      if (!isPlainObj(eq) || typeof eq.uid !== 'string') continue;
      const shouldUse = activeEqUids.has(eq.uid);
      if (eq.inUse !== shouldUse) {
        eq.inUse = shouldUse;
        repaired = true;
      }
    }
  }
  return repaired;
}
