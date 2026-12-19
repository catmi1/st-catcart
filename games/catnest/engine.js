/**
 * 《猫窝物语》核心状态机与严格时间轴离线引擎 (Pure ES Module, Pure JSON State)
 * - 严格按真实事件发生时间戳顺序重放离线事件
 * - 同刻严格遵守：完成生产 → 自动收取与端菜 → 自动补充 → 恢复生产 → 判定逾期损失
 * - 幂等离线结算简报（pendingBrief + apply_safe_brief）
 * - 零剧情、零 NPC 对话、防死档破产兜底、纯 JSON 状态保证
 */

const query = new URL(import.meta.url).search;
const dataMod = await import(new URL(`./data.js${query}`, import.meta.url).href);
const expMod = await import(new URL(`./expedition.js${query}`, import.meta.url).href);

export const DATA = dataMod;
export const EXPEDITION = expMod;

const {
  SAVE_VERSION,
  getLevelForXp,
  getPetSlotLimits,
  QUALITIES,
  getBatchOutputForHours,
  CROPS,
  FERTILIZERS,
  ANIMALS,
  ANIMAL_PRODUCTS,
  ANIMAL_STAGES,
  ANIMAL_AGED_OUT,
  ANIMAL_PERSONALITIES,
  INSECT_BOX_LEVELS,
  FEED_TROUGH_LEVELS,
  ANIMAL_DIET_ITEMS,
  POND_POOLS,
  AQUATICS,
  BAITS,
  POND_EVENTS,
  BYPRODUCTS,
  PROCESSED_GOODS,
  FEED_AND_BAIT_RECIPES,
  EXPEDITION_EQUIPMENT,
  EXPEDITION_SUPPLIES,
  CLOTH_CARE_ITEMS,
  FURNITURE,
  FURNITURE_REFINED_COST,
  CUISINES,
  getMasteryXpForHours,
  getMasteryTier,
  RECIPES,
  EXPEDITION_MAPS,
  PET_COATS,
  BASIC_PET_EGGS,
  PET_STAGES,
  getPetStageForCareHours,
  PET_PERSONALITIES,
  PET_TALENTS,
  ACADEMY_TIERS,
  ACADEMY_COURSES,
  TOWN_JOBS,
  getJobProficiencyTier,
  EXPANSION_COSTS,
  CHORES,
  ITEMS,
  getItemSellUnitPrice,
  computeRecipePricing,
  estimateCookQualityOutcome,
} = dataMod;

export { getItemSellUnitPrice };
export const MAX_GOLD_INPUT = 1_000_000_000;
export const MAX_RESERVE_KEEP = 1_000_000;

const {
  createSeededRng,
  resolveExpedition,
  recommendExpeditionTeam,
  previewExpeditionSetup,
  EXPEDITION_GOALS,
  EXPEDITION_STRATEGIES,
} = expMod;

const HOUR_MS = 3600_000;
const DAY_MS = 86400_000;
const BRIEF_MIN_GAP_MS = 10 * 60 * 1000;
const MAX_PROCESSING_QUEUE = 24;
const MAX_FISH_KINGS = 60;
const SALES_PROGRESS_DENOM = 840 * 40 * HOUR_MS;

function cloneState(obj) {
  if (typeof structuredClone === 'function') return structuredClone(obj);
  return JSON.parse(JSON.stringify(obj));
}

function nextSeeded(state) {
  state.rngStep = (Number(state.rngStep) || 0) + 1;
  const rng = createSeededRng(((Number(state.seed) || 1) ^ (state.rngStep * 2654435761)) >>> 0);
  return rng;
}

/** 获取本地自然日键 YYYY-MM-DD */
export function getDayKey(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 获取下一个自然日 00:00:00 时间戳 */
export function getNextDayBoundaryMs(ms) {
  const d = new Date(ms);
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
  return next > ms ? next : ms + DAY_MS;
}

/** 格式化真实钟表时间 */
export function formatClockTime(targetMs, nowMs = Date.now()) {
  if (!Number.isFinite(targetMs)) return '--:--';
  const d = new Date(targetMs);
  const n = new Date(nowMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const tDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const nDay = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
  const diffDays = Math.round((tDay - nDay) / DAY_MS);
  if (diffDays === 0) return `今日 ${hh}:${mm}`;
  if (diffDays === 1) return `明日 ${hh}:${mm}`;
  if (diffDays === 2) return `后日 ${hh}:${mm}`;
  if (diffDays === -1) return `昨日 ${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

function makeUid(state, prefix) {
  state.uidCounter = (Number(state.uidCounter) || 0) + 1;
  return `${prefix}_${state.uidCounter}`;
}

function addInventory(state, itemId, qty, quality = 'normal') {
  if (!itemId || !ITEMS[itemId] || qty <= 0) return;
  if (!state.inventory[itemId]) {
    state.inventory[itemId] = { normal: 0, fine: 0, prime: 0 };
  }
  const q = QUALITIES[quality] ? quality : 'normal';
  state.inventory[itemId][q] = (state.inventory[itemId][q] || 0) + Math.floor(qty);
}

export function getTotalInventory(state, itemId) {
  const stack = state.inventory?.[itemId];
  if (!stack) return 0;
  return (stack.normal || 0) + (stack.fine || 0) + (stack.prime || 0);
}

export function getAvailableInventory(state, itemId, quality = null) {
  const stack = state.inventory?.[itemId];
  if (!stack) return 0;
  const rule = state.inventoryRules?.[itemId];
  if (rule?.mode === 'lock') return 0;
  const keep = rule?.mode === 'keep' ? Math.max(0, Number(rule.keepAmount) || 0) : 0;
  const total = getTotalInventory(state, itemId);
  const availTotal = Math.max(0, total - keep);
  if (!quality) return availTotal;
  return Math.min(availTotal, stack[quality] || 0);
}

function consumeInventory(state, itemId, qty, preferQuality = 'normal', _ignoreRule = false, exactQuality = false) {
  const qNeeded = Math.floor(qty);
  if (qNeeded <= 0) return { ok: true, qualityWeightSum: 0, consumed: { normal: 0, fine: 0, prime: 0 } };
  const q = QUALITIES[preferQuality] ? preferQuality : 'normal';
  const avail = exactQuality ? getAvailableInventory(state, itemId, q) : getAvailableInventory(state, itemId);
  if (avail < qNeeded) return { ok: false, qualityWeightSum: 0, consumed: { normal: 0, fine: 0, prime: 0 } };

  const stack = state.inventory[itemId];
  const order = exactQuality
    ? [q]
    : (q === 'prime'
      ? ['prime', 'fine', 'normal']
      : q === 'fine'
        ? ['fine', 'normal', 'prime']
        : ['normal', 'fine', 'prime']);

  let remain = qNeeded;
  let weightSum = 0;
  const consumed = { normal: 0, fine: 0, prime: 0 };
  for (const qual of order) {
    if (remain <= 0) break;
    const have = stack[qual] || 0;
    const take = Math.min(have, remain);
    if (take > 0) {
      stack[qual] = have - take;
      remain -= take;
      consumed[qual] = take;
      weightSum += take * (QUALITIES[qual]?.weight || 0);
    }
  }
  return { ok: true, qualityWeightSum: weightSum, consumed };
}

function refundConsumedLog(state, consumedLog) {
  for (const prev of consumedLog) {
    for (const [q, n] of Object.entries(prev.consumed || {})) {
      if (n > 0) addInventory(state, prev.id, n, q);
    }
  }
}

function flattenConsumedLog(consumedLog) {
  const flat = [];
  for (const prev of consumedLog || []) {
    for (const [q, n] of Object.entries(prev.consumed || {})) {
      if (n > 0) flat.push({ itemId: prev.id, quality: q, qty: n });
    }
  }
  return flat;
}

/** 读取咪芽职业熟练小时数（统一以小时为单位，兼容旧档毫秒字段） */
export function getPetJobHours(pet, jobId) {
  if (!pet) return 0;
  if (pet.jobHours && pet.jobHours[jobId] !== undefined) {
    return Math.max(0, Number(pet.jobHours[jobId]) || 0);
  }
  const legacy = pet.jobXp?.[jobId];
  if (legacy === undefined) return 0;
  const n = Math.max(0, Number(legacy) || 0);
  return n > 10000 ? n / HOUR_MS : n;
}

/** 汇总已建成家具 + 72h 布品 + 地图永久增益 */
export function getManorFurnitureEffects(state, nowMs = state.lastSettledAt) {
  const effects = {
    staminaRegen: 0,
    hungerDrainReduce: 0,
    cleanDrainReduce: 0,
    happyDecayReduce: 0,
    jobFatigueReduce: 0,
    sickChanceRelReduce: 0,
    studySpeedBonus: 0,
    tuitionDiscount: 0,
    sleepRegenBonus: 0,
    talentSpeedBonus: 0,
    idleHappyRegen: 0,
    healSpeedBonus: 0,
    stationFatigueReduce: 0,
    toolSaveChance: 0,
    supplySaveChance: 0,
    jobXpBonus: 0,
    jobPayBonus: 0,
    expReturnRegen: 0,
    expGatherBonus: 0,
    expWaterFindBonus: 0,
    expColdReduce: 0,
    expSurveyBonus: 0,
    expRareBonus: 0,
    expHiddenRouteBonus: 0,
  };
  for (const [fId, fState] of Object.entries(state.furniture || {})) {
    if (!fState?.built) continue;
    const def = FURNITURE[fId];
    if (!def) continue;
    const val = fState.refined ? def.refinedVal : def.baseVal;
    effects[def.effectKey] = (effects[def.effectKey] || 0) + val;
  }
  if ((state.clothCare?.beddingUntilMs || 0) > nowMs) {
    effects.staminaRegen += 0.08;
  }
  if ((state.clothCare?.cushionUntilMs || 0) > nowMs) {
    effects.stationFatigueReduce += 0.08;
  }
  return effects;
}

function getMapPermBonuses(state) {
  const maps = state.expeditions?.maps || {};
  return {
    insectBoxCap: (maps.shallow_creek?.exploration || 0) >= 100 ? 8 : 0,
    driedFruitExtra: (maps.red_orchard?.exploration || 0) >= 100 ? 1 : 0,
    pondWeedExtra: (maps.stone_bridge?.exploration || 0) >= 100 ? 1 : 0,
    compostExtra: (maps.pine_forest?.exploration || 0) >= 100 ? 1 : 0,
    rareSeedBonus: (maps.cloud_terrace?.exploration || 0) >= 100 ? 0.05 : 0,
    netDurabilityBonus: (maps.distant_bay?.exploration || 0) >= 100 ? 1 : 0,
    lootSlotBonus: (maps.highland_manor?.exploration || 0) >= 100 ? 1 : 0,
  };
}

function addXp(state, amount) {
  const add = Math.max(0, Math.floor(Number(amount) || 0));
  if (add <= 0) return;
  state.xp = (Number(state.xp) || 0) + add;
  const newLevel = getLevelForXp(state.xp);
  if (newLevel > state.level) {
    state.level = newLevel;
    syncUnlocksForLevel(state);
  }
}

function syncUnlocksForLevel(state) {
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

/** 生成某自然日的每日热门菜系、2 道推荐菜与明日预告 */
function generateDailyTrend(state, dayMs) {
  const dayKey = getDayKey(dayMs);
  const cuisineIds = Object.keys(CUISINES);
  // 用固定日期哈希保证同一天内稳定且与明日预告衔接！
  const dayNum = Math.floor((new Date(dayKey + 'T00:00:00').getTime()) / DAY_MS);
  const idxToday = Math.abs((dayNum * 7 + (state.seed || 1)) % cuisineIds.length);
  const idxTomorrow = Math.abs(((dayNum + 1) * 7 + (state.seed || 1)) % cuisineIds.length);
  const hotCuisine = cuisineIds[idxToday];
  const tomorrowHotCuisine = cuisineIds[idxTomorrow];

  // 从已解锁且满足探险前置的菜谱中挑选 2 道推荐菜
  const unlockedSeeds = state.expeditions?.permanentDiscoveries?.crops || [];
  const unlockedFish = state.expeditions?.permanentDiscoveries?.fish || [];
  const collectedShards = state.expeditions?.permanentDiscoveries?.shards || [];

  const eligible = Object.values(RECIPES).filter((r) => {
    if (r.unlockLevel > state.level) return false;
    if (r.requiresDiscovery?.some((d) => !unlockedSeeds.includes(d) && !unlockedFish.includes(d))) return false;
    if (r.shardsRequired?.some((s) => !collectedShards.includes(s))) return false;
    return true;
  });

  const rng = createSeededRng(((dayNum * 1315423911) ^ (state.seed || 1)) >>> 0);
  const pool = [...eligible];
  const recIds = [];
  while (recIds.length < 2 && pool.length > 0) {
    const pickIdx = Math.floor(rng.next() * pool.length);
    recIds.push(pool[pickIdx].id);
    pool.splice(pickIdx, 1);
  }

  return {
    dayKey,
    hotCuisine,
    recommendedIds: recIds,
    tomorrowHotCuisine,
  };
}

/** 生成某自然日三类委托（3 基础 + 1 专业 + 2 每日织造） */
function generateDailyCommissions(state, dayMs, opts = {}) {
  const dayKey = getDayKey(dayMs);
  const dayNum = Math.floor((new Date(dayKey + 'T00:00:00').getTime()) / DAY_MS);
  const salt = Number(opts.rerollSalt) || 0;
  const seedMix = ((dayNum * 2654435761) ^ (state.seed || 1) ^ Math.imul(salt, 1597334677)) >>> 0;
  const rng = createSeededRng(seedMix);
  const lv = state.level || 1;
  const deadlineMs = getNextDayBoundaryMs(dayMs);
  const excludeIds = new Set(opts.excludeItemIds || []);

  const basicPoolAll = Object.values(ITEMS).filter(
    (it) => !it.rare && ['crop', 'ranch', 'pond'].includes(it.category) && it.unlockLevel <= lv
  );
  const basicPool = basicPoolAll.filter((it) => !excludeIds.has(it.id));
  const procPoolAll = Object.values(PROCESSED_GOODS).filter((g) => g.unlockLevel <= lv && g.line !== 'craft');
  const procPool = procPoolAll.filter((g) => !excludeIds.has(g.id));

  const basic = [];
  for (let i = 0; i < 3; i++) {
    const useProc = i === 2 && (procPool.length > 0 || procPoolAll.length > 0);
    const chosenPool = useProc ? (procPool.length > 0 ? procPool : procPoolAll) : (basicPool.length > 0 ? basicPool : basicPoolAll);
    const item = rng.pick(chosenPool) || ITEMS.wheat;
    if (excludeIds.size > 0) excludeIds.add(item.id);
    const qty = useProc ? rng.int(2, 5) : rng.int(4, 10);
    const mult = useProc ? 1.25 : 1.3;
    const rewardGold = Math.max(12, Math.round((item.sellPrice || 6) * qty * mult));
    basic.push({
      id: `com_b_${dayKey}_${i}`,
      kind: useProc ? 'processed' : 'basic',
      itemId: item.id,
      qty,
      rewardGold,
      rewardXp: Math.max(4, Math.round(qty * 1.2)),
      deadlineMs,
      completed: false,
    });
  }

  const pro = [];
  if (lv >= 3) {
    const proChoices = [];
    for (const r of Object.values(RECIPES)) {
      if (r.unlockLevel <= lv && !r.shardsRequired?.length && !r.requiresDiscovery?.length) {
        proChoices.push({ type: 'dish', id: r.id, val: computeRecipePricing(r.id).baseUnitPrice });
      }
    }
    const pick = rng.pick(proChoices);
    if (pick) {
      const qty = rng.int(2, 6);
      pro.push({
        id: `com_p_${dayKey}_0`,
        kind: 'pro',
        itemId: pick.id,
        itemType: 'dish',
        qty,
        rewardGold: Math.round(pick.val * qty * 1.35),
        rewardXp: 15,
        deadlineMs,
        completed: false,
      });
    }
  }

  const weave = [];
  if (lv >= 5) {
    const weaveTemplates = [
      { reqs: [{ id: 'rabbit_fur', qty: 2 }, { id: 'cabbage', qty: 4 }], minLv: 5 },
      { reqs: [{ id: 'wool', qty: 4 }, { id: 'rabbit_fur', qty: 2 }], minLv: 6 },
      { reqs: [{ id: 'cashmere', qty: 3 }, { id: 'yarn', qty: 2 }], minLv: 8 },
      { reqs: [{ id: 'soft_fleece', qty: 2 }, { id: 'alpaca_wool', qty: 1 }], minLv: 9 },
    ].filter((w) => w.minLv <= lv);

    for (let i = 0; i < Math.min(2, weaveTemplates.length); i++) {
      const tpl = weaveTemplates[(dayNum + i) % weaveTemplates.length];
      const baseVal = tpl.reqs.reduce((s, r) => s + (ITEMS[r.id]?.sellPrice || 10) * r.qty, 0);
      weave.push({
        id: `com_w_${dayKey}_${i}`,
        kind: 'weave',
        reqs: tpl.reqs,
        rewardGold: Math.round(baseVal * 1.35) + 30,
        rewardXp: 18,
        deadlineMs,
        completed: false,
      });
    }
  }

  return {
    dayKey,
    rerollsLeft: 1,
    rerollCount: 0,
    basic,
    pro,
    weave,
  };
}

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
    gold: 300,
    xp: 0,
    level: 1,
    inventory: {
      seed_wheat: { normal: 3, fine: 0, prime: 0 },
      seed_cabbage: { normal: 3, fine: 0, prime: 0 },
    },
    inventoryRules: {},
    usedEquipment: [],
    plots: [
      { id: 0, status: 'empty', cropId: null, batchHours: 0, plantedAt: 0, grownMs: 0, lastTickAt: 0, readyAt: 0, witherAt: 0, waterLevel: 1, nextWaterDryAt: 0, bugAt: 0, hasBug: false, antiBug: false, fertilizerId: null, autoRepeat: false },
      { id: 1, status: 'empty', cropId: null, batchHours: 0, plantedAt: 0, grownMs: 0, lastTickAt: 0, readyAt: 0, witherAt: 0, waterLevel: 1, nextWaterDryAt: 0, bugAt: 0, hasBug: false, antiBug: false, fertilizerId: null, autoRepeat: false },
    ],
    insectBox: {
      unlocked: false,
      level: 1,
      count: 0,
      lastProducedAt: nowMs,
    },
    ranchCapacity: 4,
    feedTroughLevel: 1,
    unlockedSpecies: [],
    animals: [],
    animalFeedRules: {},
    ponds: {
      shallow: { unlocked: false, maxSlots: 1, slots: [{ id: 0, status: 'empty', fishId: null, baitId: null, batchHours: 0, startedAt: 0, grownMs: 0, readyAt: 0, spoilAt: 0, waterQuality: 100, dirtySinceMs: null, nextDirtyAt: 0, eventTriggered: null, autoRepeat: false }] },
      flowing: { unlocked: false, maxSlots: 1, slots: [{ id: 0, status: 'empty', fishId: null, baitId: null, batchHours: 0, startedAt: 0, grownMs: 0, readyAt: 0, spoilAt: 0, waterQuality: 100, dirtySinceMs: null, nextDirtyAt: 0, eventTriggered: null, autoRepeat: false }] },
      deep_sea: { unlocked: false, maxSlots: 1, slots: [{ id: 0, status: 'empty', fishId: null, baitId: null, batchHours: 0, startedAt: 0, grownMs: 0, readyAt: 0, spoilAt: 0, waterQuality: 100, dirtySinceMs: null, nextDirtyAt: 0, eventTriggered: null, autoRepeat: false }] },
    },
    processing: {
      food: { maxSlots: 1, tasks: [] },
      compound: { maxSlots: 1, tasks: [] },
      craft: { maxSlots: 1, tasks: [] },
    },
    restaurant: {
      stoves: [
        { id: 0, status: 'idle', recipeId: null, batches: 1, startedAt: 0, readyAt: 0, burnAt: 0, reserveShowcase: true, qualityScore: 0, readyQuality: null, readyServings: 0, readyUnitPrice: 0, readyUnitCost: 0, readyMasteryXp: 0 },
      ],
      showcase: {
        salesTier: 1,
        maxSlots: 2,
        slotCapacity: 64,
        slots: [],
      },
      prepCabinet: {
        maxItems: 24,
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

function isPlainObj(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const proto = Object.getPrototypeOf(x);
  return proto === Object.prototype || proto === null;
}

function isNonNegInt(x, max = Number.MAX_SAFE_INTEGER) {
  return typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= max;
}

function isPosInt(x, max = Number.MAX_SAFE_INTEGER) {
  return typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= max;
}

function isFiniteNum(x, min = -Infinity, max = Infinity) {
  return typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
}

function isTimeMs(x) {
  return typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= MAX_VALID_TIME_MS;
}

function isSafeId(x) {
  return typeof x === 'string' && x.length > 0 && x.length <= 80 && /^[a-zA-Z0-9_-]+$/.test(x);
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
  if (!isFiniteNum(state.gold, 0, 1e12) || !isFiniteNum(state.xp, 0, 1e12)) return false;
  if (!Number.isInteger(state.level) || state.level < 1 || state.level > 30) return false;
  if (!isNonNegInt(state.ranchCapacity, 16) || state.ranchCapacity < 4) return false;
  if (!isPosInt(state.feedTroughLevel, FEED_TROUGH_LEVELS.length)) return false;
  if (!Array.isArray(state.unlockedSpecies) || !state.unlockedSpecies.every((s) => typeof s === 'string' && Boolean(ANIMALS[s]))) return false;
  if (!isNonNegInt(state.emergencyClaimedCount)) return false;

  // inventory & inventoryRules
  if (!isPlainObj(state.inventory)) return false;
  for (const [id, stack] of Object.entries(state.inventory)) {
    if (!ITEMS[id] || !isPlainObj(stack)) return false;
    for (const [q, cnt] of Object.entries(stack)) {
      if (!QUALITIES[q] || !isNonNegInt(cnt)) return false;
    }
  }
  if (!isPlainObj(state.inventoryRules)) return false;
  for (const [id, rule] of Object.entries(state.inventoryRules)) {
    if (!ITEMS[id] || !isPlainObj(rule)) return false;
    if (!['normal', 'keep', 'lock'].includes(rule.mode)) return false;
    if (!isNonNegInt(rule.keepAmount, MAX_RESERVE_KEEP)) return false;
  }

  // usedEquipment
  if (!Array.isArray(state.usedEquipment)) return false;
  for (const eq of state.usedEquipment) {
    if (!isPlainObj(eq) || !isSafeId(eq.uid) || !EXPEDITION_EQUIPMENT[eq.itemId]) return false;
    if (!isNonNegInt(eq.durability, 100) || !isPosInt(eq.maxDurability, 100)) return false;
    if (typeof eq.inUse !== 'boolean') return false;
    if (eq.count !== undefined && !isPosInt(eq.count, 100000)) return false;
  }

  // plots
  if (!Array.isArray(state.plots) || state.plots.length < 2 || state.plots.length > EXPANSION_COSTS.plots.length) return false;
  for (const plot of state.plots) {
    if (!isPlainObj(plot) || !isNonNegInt(plot.id, EXPANSION_COSTS.plots.length)) return false;
    if (!['empty', 'growing', 'mature', 'withered'].includes(plot.status)) return false;
    if (plot.cropId !== null && !CROPS[plot.cropId]) return false;
    if (!isFiniteNum(plot.batchHours, 0, 1000) || !isTimeMs(plot.plantedAt) || !isFiniteNum(plot.grownMs, 0, 1e13)) return false;
    if (!isTimeMs(plot.lastTickAt) || !isTimeMs(plot.readyAt) || !isTimeMs(plot.witherAt)) return false;
    if (!isFiniteNum(plot.waterLevel, 0, 10) || !isTimeMs(plot.nextWaterDryAt) || !isTimeMs(plot.bugAt)) return false;
    if (typeof plot.hasBug !== 'boolean' || typeof plot.antiBug !== 'boolean' || typeof plot.autoRepeat !== 'boolean') return false;
    if (plot.fertilizerId !== null && !FERTILIZERS[plot.fertilizerId]) return false;
  }

  // insectBox
  if (!isPlainObj(state.insectBox)) return false;
  if (typeof state.insectBox.unlocked !== 'boolean') return false;
  if (!isPosInt(state.insectBox.level, INSECT_BOX_LEVELS.length)) return false;
  if (!isNonNegInt(state.insectBox.count, 1000) || !isTimeMs(state.insectBox.lastProducedAt)) return false;

  // animals & animalFeedRules
  if (!Array.isArray(state.animals) || state.animals.length > 32) return false;
  for (const a of state.animals) {
    if (!isPlainObj(a) || !isSafeId(a.uid) || !ANIMALS[a.speciesId]) return false;
    if (typeof a.name !== 'string' || a.name.length > 60 || !ANIMAL_PERSONALITIES[a.personality]) return false;
    if (!isTimeMs(a.bornAt) || !ANIMAL_STAGES[a.stage] || !isTimeMs(a.fedUntilMs)) return false;
    if (a.hungrySinceMs !== null && !isTimeMs(a.hungrySinceMs)) return false;
    if (!isFiniteNum(a.cleanliness, 0, 100) || !isTimeMs(a.nextProduceAt) || typeof a.sick !== 'boolean') return false;
    if (!isPlainObj(a.pendingProducts)) return false;
    for (const [q, cnt] of Object.entries(a.pendingProducts)) {
      if (!QUALITIES[q] || !isNonNegInt(cnt)) return false;
    }
    if (a.yieldCarry !== undefined && !isFiniteNum(a.yieldCarry, 0, 100)) return false;
    if (a.agedOut !== undefined && typeof a.agedOut !== 'boolean') return false;
  }
  if (!isPlainObj(state.animalFeedRules)) return false;
  for (const [spId, rule] of Object.entries(state.animalFeedRules)) {
    if (!ANIMALS[spId] || !isPlainObj(rule)) return false;
    if (typeof rule.preferInventory !== 'boolean' || typeof rule.allowSubstitute !== 'boolean' || typeof rule.autoBuy !== 'boolean') return false;
    if (!isFiniteNum(rule.maxDailySpend, 0, MAX_GOLD_INPUT) || !isFiniteNum(rule.minReserveGold, 0, MAX_GOLD_INPUT) || !isFiniteNum(rule.dailySpent, 0, MAX_GOLD_INPUT)) return false;
    if (typeof rule.dailySpentDay !== 'string') return false;
  }

  // ponds
  if (!isPlainObj(state.ponds)) return false;
  for (const poolId of ['shallow', 'flowing', 'deep_sea']) {
    const pool = state.ponds[poolId];
    if (!isPlainObj(pool) || typeof pool.unlocked !== 'boolean') return false;
    if (!isPosInt(pool.maxSlots, 4) || !Array.isArray(pool.slots) || pool.slots.length < 1 || pool.slots.length > 4) return false;
    for (const slot of pool.slots) {
      if (!isPlainObj(slot) || !isNonNegInt(slot.id, 4)) return false;
      if (!['empty', 'growing', 'mature', 'spoiled'].includes(slot.status)) return false;
      if (slot.fishId !== null && !AQUATICS[slot.fishId]) return false;
      if (slot.baitId !== null && !BAITS[slot.baitId]) return false;
      if (!isFiniteNum(slot.batchHours, 0, 1000) || !isTimeMs(slot.startedAt) || !isFiniteNum(slot.grownMs, 0, 1e13)) return false;
      if (!isTimeMs(slot.readyAt) || !isTimeMs(slot.spoilAt) || !isFiniteNum(slot.waterQuality, 0, 100)) return false;
      if (slot.dirtySinceMs !== null && !isTimeMs(slot.dirtySinceMs)) return false;
      if (!isTimeMs(slot.nextDirtyAt) || typeof slot.autoRepeat !== 'boolean') return false;
      if (slot.eventTriggered !== null && !POND_EVENTS.some((e) => e.id === slot.eventTriggered)) return false;
    }
  }

  // processing
  if (!isPlainObj(state.processing)) return false;
  for (const lineKey of ['food', 'compound', 'craft']) {
    const line = state.processing[lineKey];
    if (!isPlainObj(line) || !isPosInt(line.maxSlots, 3) || !Array.isArray(line.tasks) || line.tasks.length > 100) return false;
    for (const task of line.tasks) {
      if (!isPlainObj(task) || !isSafeId(task.uid) || !isSafeId(task.recipeId) || typeof task.name !== 'string') return false;
      if (!isPosInt(task.qty, 1000) || !isFiniteNum(task.durationMs, 0, 1e13) || !isTimeMs(task.startedAt) || !isTimeMs(task.finishAt)) return false;
      if (!['queued', 'waiting_deps', 'running', 'done'].includes(task.status)) return false;
      if (!Array.isArray(task.outputs)) return false;
      for (const out of task.outputs) {
        if (!isPlainObj(out) || !ITEMS[out.id] || !isPosInt(out.qty)) return false;
        if (out.quality !== undefined && !QUALITIES[out.quality]) return false;
      }
      if (task.consumedInputs !== undefined) {
        if (!Array.isArray(task.consumedInputs)) return false;
        for (const ci of task.consumedInputs) {
          if (!isPlainObj(ci) || !ITEMS[ci.itemId] || !QUALITIES[ci.quality] || !isPosInt(ci.qty, MAX_RESERVE_KEEP)) return false;
        }
      }
    }
  }

  // restaurant
  const rest = state.restaurant;
  if (!isPlainObj(rest) || !Array.isArray(rest.stoves) || rest.stoves.length < 1 || rest.stoves.length > EXPANSION_COSTS.stoves.length) return false;
  for (const stove of rest.stoves) {
    if (!isPlainObj(stove) || !isNonNegInt(stove.id, EXPANSION_COSTS.stoves.length)) return false;
    if (!['idle', 'cooking', 'ready', 'burned'].includes(stove.status)) return false;
    if (stove.recipeId !== null && !RECIPES[stove.recipeId]) return false;
    if (!isPosInt(stove.batches, 10) || !isTimeMs(stove.startedAt) || !isTimeMs(stove.readyAt) || !isTimeMs(stove.burnAt)) return false;
    if (typeof stove.reserveShowcase !== 'boolean' || !isFiniteNum(stove.qualityScore, 0, 10)) return false;
    if (stove.readyQuality != null && !QUALITIES[stove.readyQuality]) return false;
  }
  if (!isPlainObj(rest.showcase) || !isPosInt(rest.showcase.salesTier, 6) || !isPosInt(rest.showcase.maxSlots, 8)) return false;
  if (!isPosInt(rest.showcase.slotCapacity, 64) || !Array.isArray(rest.showcase.slots) || rest.showcase.slots.length > 8) return false;
  for (const slot of rest.showcase.slots) {
    if (!isPlainObj(slot) || !RECIPES[slot.recipeId] || !QUALITIES[slot.quality]) return false;
    if (!isPosInt(slot.count, 64) || !isFiniteNum(slot.unitPrice, 0, 1e9) || !isFiniteNum(slot.unitCost, 0, 1e9)) return false;
    if (!isTimeMs(slot.addedAt) || !isFiniteNum(slot.salesProgress, 0, 64)) return false;
  }
  if (!isPlainObj(rest.prepCabinet) || !isPosInt(rest.prepCabinet.maxItems, 100) || !Array.isArray(rest.prepCabinet.items)) return false;
  let prepTotal = 0;
  for (const item of rest.prepCabinet.items) {
    if (!isPlainObj(item) || !RECIPES[item.recipeId] || !QUALITIES[item.quality]) return false;
    if (!isPosInt(item.count, rest.prepCabinet.maxItems) || !isFiniteNum(item.unitPrice, 0, 1e9)) return false;
    prepTotal += item.count;
  }
  if (prepTotal > rest.prepCabinet.maxItems) return false;
  if (!isPlainObj(rest.salesHistory) || typeof rest.salesHistory.todayKey !== 'string') return false;
  if (!isFiniteNum(rest.salesHistory.todayRevenue, 0, 1e12) || !isFiniteNum(rest.salesHistory.todayCost, 0, 1e12)) return false;
  if (!isFiniteNum(rest.salesHistory.todayProfit, -1e12, 1e12) || !isNonNegInt(rest.salesHistory.todaySold)) return false;
  if (!isNonNegInt(rest.salesHistory.totalSold) || !isFiniteNum(rest.salesHistory.totalRevenue, 0, 1e12) || !isPlainObj(rest.salesHistory.byRecipe)) return false;
  if (!isPlainObj(rest.recipeMastery)) return false;
  for (const [rId, m] of Object.entries(rest.recipeMastery)) {
    if (!RECIPES[rId] || !isPlainObj(m)) return false;
    if (!isFiniteNum(m.xp, 0, 1e9) || !isNonNegInt(m.cookedCount) || !isNonNegInt(m.soldCount) || typeof m.nameplateBought !== 'boolean') return false;
  }
  if (rest.dailyTrend !== null) {
    if (!isPlainObj(rest.dailyTrend) || typeof rest.dailyTrend.dayKey !== 'string') return false;
    if (!CUISINES[rest.dailyTrend.hotCuisine] || !CUISINES[rest.dailyTrend.tomorrowHotCuisine]) return false;
    if (!Array.isArray(rest.dailyTrend.recommendedIds) || !rest.dailyTrend.recommendedIds.every((id) => Boolean(RECIPES[id]))) return false;
  }

  // pets, petEggs, furniture, clothCare
  if (!Array.isArray(state.pets)) return false;
  for (const p of state.pets) {
    if (!isPlainObj(p) || !isSafeId(p.uid) || typeof p.name !== 'string' || p.name.length > 60) return false;
    if (!PET_COATS[p.coatId] || !PET_PERSONALITIES[p.personality] || !PET_STAGES[p.stage]) return false;
    if (!Array.isArray(p.talents) || !p.talents.every((tl) => Boolean(PET_TALENTS[tl]))) return false;
    if (!isTimeMs(p.bornAt) || !isFiniteNum(p.careAgeMs, 0, 1e14)) return false;
    if (!isFiniteNum(p.stamina, 0, 200) || !isFiniteNum(p.maxStamina, 1, 200)) return false;
    if (!isFiniteNum(p.cleanliness, 0, 100) || !isFiniteNum(p.happiness, 0, 100) || typeof p.sick !== 'boolean') return false;
    if (!isPlainObj(p.certs)) return false;
    for (const [br, lv] of Object.entries(p.certs)) {
      if (!ACADEMY_COURSES[br] || !isNonNegInt(lv, 4)) return false;
    }
    if (p.jobHours !== undefined) {
      if (!isPlainObj(p.jobHours)) return false;
      for (const [jId, hrs] of Object.entries(p.jobHours)) {
        if (!TOWN_JOBS[jId] || !isFiniteNum(hrs, 0, 1e9)) return false;
      }
    }
    if (p.jobXp !== undefined) {
      if (!isPlainObj(p.jobXp)) return false;
      for (const [jId, hrs] of Object.entries(p.jobXp)) {
        if (!TOWN_JOBS[jId] || !isFiniteNum(hrs, 0, 1e14)) return false;
      }
    }
    if (!['idle', 'resting', 'station', 'studying', 'working', 'expedition', 'recovering'].includes(p.status)) return false;
  }
  if (!Array.isArray(state.petEggs)) return false;
  for (const egg of state.petEggs) {
    if (!isPlainObj(egg) || !isSafeId(egg.uid) || !PET_COATS[egg.coatId]) return false;
    if (egg.sourceMapId !== null && !EXPEDITION_MAPS[egg.sourceMapId]) return false;
    if (!isTimeMs(egg.obtainedAt) || !isTimeMs(egg.hatchAt)) return false;
  }
  if (!isPlainObj(state.furniture)) return false;
  for (const [fId, fSt] of Object.entries(state.furniture)) {
    if (!FURNITURE[fId] || !isPlainObj(fSt) || typeof fSt.built !== 'boolean' || typeof fSt.refined !== 'boolean') return false;
  }
  if (!isPlainObj(state.clothCare) || !isTimeMs(state.clothCare.beddingUntilMs) || !isTimeMs(state.clothCare.cushionUntilMs)) return false;

  // expeditions
  const exp = state.expeditions;
  if (!isPlainObj(exp) || !Array.isArray(exp.active) || !isPlainObj(exp.maps) || !Array.isArray(exp.recentLogs) || !isPlainObj(exp.permanentDiscoveries)) return false;
  if (exp.tripSeq !== undefined && !isNonNegInt(exp.tripSeq)) return false;
  for (const act of exp.active) {
    if (!isPlainObj(act) || !isSafeId(act.uid) || !EXPEDITION_MAPS[act.mapId]) return false;
    if (!Array.isArray(act.petIds) || !act.petIds.every(isSafeId)) return false;
    if (!EXPEDITION_GOALS[act.goal] || !EXPEDITION_STRATEGIES[act.strategy]) return false;
    if (!Array.isArray(act.supplies) || !act.supplies.every((s) => typeof s === 'string')) return false;
    if (!Array.isArray(act.equipmentUids) || !act.equipmentUids.every((u) => typeof u === 'string')) return false;
    if (!isTimeMs(act.startedAt) || !isTimeMs(act.endAt) || !isPosInt(act.runNumber)) return false;
    if (act.tripNo !== undefined && !isPosInt(act.tripNo)) return false;
  }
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
    if (!isPlainObj(fk) || !isSafeId(fk.uid) || !AQUATICS[fk.fishId]) return false;
    if (typeof fk.title !== 'string' || !isFiniteNum(fk.weightKg, 0, 1e6) || !isTimeMs(fk.caughtAt)) return false;
  }

  // commissions & chores
  if (state.commissions !== null) {
    const c = state.commissions;
    if (!isPlainObj(c) || typeof c.dayKey !== 'string' || !isNonNegInt(c.rerollsLeft)) return false;
    if (c.rerollCount !== undefined && !isNonNegInt(c.rerollCount)) return false;
    if (!Array.isArray(c.basic) || !Array.isArray(c.pro) || !Array.isArray(c.weave)) return false;
    const isValidCommission = (item, groupKey) => {
      if (!isPlainObj(item) || !isSafeId(item.id)) return false;
      if (typeof item.kind !== 'string' || item.kind.length === 0 || item.kind.length > 40) return false;
      if (!isFiniteNum(item.rewardGold, 0, MAX_GOLD_INPUT) || !isFiniteNum(item.rewardXp, 0, MAX_GOLD_INPUT)) return false;
      if (!isTimeMs(item.deadlineMs) || typeof item.completed !== 'boolean') return false;
      if (item.kind === 'weave' || groupKey === 'weave') {
        if (!Array.isArray(item.reqs) || item.reqs.length === 0) return false;
        return item.reqs.every((r) => isPlainObj(r) && Boolean(ITEMS[r.id]) && isPosInt(r.qty, MAX_RESERVE_KEEP));
      }
      if (item.reqs !== undefined) {
        if (!Array.isArray(item.reqs) || !item.reqs.every((r) => isPlainObj(r) && Boolean(ITEMS[r.id]) && isPosInt(r.qty, MAX_RESERVE_KEEP))) {
          return false;
        }
      }
      if (typeof item.itemId !== 'string' || item.itemId.length === 0) return false;
      if (item.itemType === 'dish' ? !RECIPES[item.itemId] : !ITEMS[item.itemId]) return false;
      return isPosInt(item.qty, MAX_RESERVE_KEEP);
    };
    if (!c.basic.every((it) => isValidCommission(it, 'basic'))) return false;
    if (!c.pro.every((it) => isValidCommission(it, 'pro'))) return false;
    if (!c.weave.every((it) => isValidCommission(it, 'weave'))) return false;
  }
  if (!isPlainObj(state.chores) || !isTimeMs(state.chores.nextRefreshAt)) return false;
  if (state.chores.lastChoreId !== null && !CHORES[state.chores.lastChoreId]) return false;

  if (state.pendingBrief !== null) {
    const pb = state.pendingBrief;
    if (!isPlainObj(pb)) return false;
    if (!isTimeMs(pb.fromMs) || !isTimeMs(pb.toMs) || !isFiniteNum(pb.durationMs, 0, 1e14)) return false;
    if (!isFiniteNum(pb.goldBefore, 0, 1e12) || !isFiniteNum(pb.goldAfter, 0, 1e12) || !isFiniteNum(pb.goldDelta, -1e12, 1e12)) return false;
    if (!isNonNegInt(pb.restaurantSold) || !isFiniteNum(pb.restaurantRevenue, 0, 1e12)) return false;
    if (!isFiniteNum(pb.jobWages, 0, 1e12) || !isFiniteNum(pb.autoBuySpent, 0, 1e12)) return false;
    if (!Array.isArray(pb.completedItems) || !pb.completedItems.every((s) => typeof s === 'string')) return false;
    if (!Array.isArray(pb.hazards) || !pb.hazards.every((s) => typeof s === 'string')) return false;
  }

  return true;
}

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
export function getPendingAlerts(state, nowMs = Date.now()) {
  const alerts = [];
  const soonWindowMs = 2 * HOUR_MS;

  for (const stove of state.restaurant?.stoves || []) {
    if (stove.status === 'burned') {
      alerts.push({ level: 'danger', kind: 'stove_burned', message: `灶台 ${stove.id + 1} 已糊锅，请清理` });
    } else if (stove.status === 'ready' && stove.burnAt - nowMs <= soonWindowMs) {
      alerts.push({ level: 'warn', kind: 'stove_soon', deadlineMs: stove.burnAt, message: `灶台 ${stove.id + 1} 将在 ${formatClockTime(stove.burnAt, nowMs)} 前糊锅` });
    }
  }

  for (const plot of state.plots || []) {
    if (plot.status === 'withered') {
      alerts.push({ level: 'danger', kind: 'plot_withered', message: `土地 #${plot.id + 1} 已枯萎` });
    } else if (plot.status === 'mature' && plot.witherAt - nowMs <= soonWindowMs) {
      alerts.push({ level: 'warn', kind: 'plot_wither_soon', deadlineMs: plot.witherAt, message: `土地 #${plot.id + 1} 将在 ${formatClockTime(plot.witherAt, nowMs)} 枯萎` });
    } else if (plot.status === 'growing' && plot.waterLevel <= 0) {
      alerts.push({ level: 'warn', kind: 'plot_dry', message: `土地 #${plot.id + 1} 缺水停长` });
    }
  }

  for (const animal of state.animals || []) {
    if (animal.hungrySinceMs && animal.hungrySinceMs + 24 * HOUR_MS - nowMs <= 6 * HOUR_MS) {
      alerts.push({ level: 'danger', kind: 'animal_starve', message: `${animal.name} 断粮临近饿跑期限` });
    }
    if (animal.sick) {
      alerts.push({ level: 'warn', kind: 'animal_sick', message: `${animal.name} 生病需要治疗` });
    }
  }

  for (const [poolId, pool] of Object.entries(state.ponds || {})) {
    if (!pool.unlocked) continue;
    for (const slot of pool.slots || []) {
      if (slot.status === 'spoiled') {
        alerts.push({ level: 'danger', kind: 'pond_spoiled', message: `${POND_POOLS[poolId].name} #${slot.id + 1} 已报废` });
      } else if (slot.dirtySinceMs) {
        alerts.push({ level: 'warn', kind: 'pond_dirty', message: `${POND_POOLS[poolId].name} #${slot.id + 1} 水质恶化，请清塘` });
      }
    }
  }

  for (const pet of state.pets || []) {
    if (pet.sick) {
      alerts.push({ level: 'warn', kind: 'pet_sick', message: `${pet.name} 生病需要宠物药剂` });
    }
  }

  return alerts;
}

/** 计算动物当前生命周期阶段 */
function getAnimalCurrentStage(animal, nowMs) {
  const sp = ANIMALS[animal.speciesId];
  if (!sp) return 'young';
  const ageDays = Math.max(0, (nowMs - animal.bornAt) / DAY_MS);
  const [juv, young, prime] = sp.lifeDays;
  if (ageDays < juv) return 'juvenile';
  if (ageDays < young) return 'young';
  if (ageDays < prime) return 'prime';
  return 'elder';
}

function isAnimalAgedOut(animal, nowMs) {
  const sp = ANIMALS[animal.speciesId];
  if (!sp) return false;
  const ageDays = Math.max(0, (nowMs - animal.bornAt) / DAY_MS);
  return ageDays >= sp.lifeDays[3];
}

/** 判断是否处于断粮停产状态 */
function getAnimalFeedHours(animal, itemId) {
  const opts = ANIMAL_DIET_ITEMS[ANIMALS[animal.speciesId]?.diet] || [];
  const hit = opts.find((o) => o.itemId === itemId);
  return hit ? { hours: hit.hours, fineBonus: hit.fineBonus } : null;
}

function getStationedRanchPets(state) {
  return (state.pets || []).filter((p) => p.status === 'station' && !p.sick && (p.stamina || 0) > 5 && p.stationRole?.area === 'ranch');
}

function getStationedKitchenPets(state) {
  return (state.pets || []).filter((p) => p.status === 'station' && !p.sick && (p.stamina || 0) > 5 && p.stationRole?.area === 'kitchen');
}

function canStationHelperFeedAnimal(state, animal, nowMs) {
  const sp = ANIMALS[animal.speciesId];
  if (!sp) return false;
  const rule = state.animalFeedRules?.[animal.speciesId] || {
    preferInventory: true,
    allowSubstitute: true,
  };
  if (!rule.preferInventory) return false;
  if (
    sp.diet === 'poultry'
    && getAvailableInventory(state, 'live_bug') < 1
    && state.insectBox?.unlocked
    && (state.insectBox.count || 0) > 0
    && state.inventoryRules?.live_bug?.mode !== 'lock'
  ) {
    const keepAmt = state.inventoryRules?.live_bug?.mode === 'keep' ? Math.max(0, Number(state.inventoryRules.live_bug.keepAmount) || 0) : 0;
    const curTot = getTotalInventory(state, 'live_bug');
    const needToAvail = Math.max(1, keepAmt + 1 - curTot);
    if (state.insectBox.count >= needToAvail) return true;
  }
  const dietOpts = ANIMAL_DIET_ITEMS[sp.diet] || [];
  for (const o of dietOpts) {
    if (getAvailableInventory(state, o.itemId) >= 1) return true;
    if (!rule.allowSubstitute) break;
  }
  return false;
}

function tryFeedAnimalAtTime(state, animal, nowMs, briefCtx, opts = {}) {
  const sp = ANIMALS[animal.speciesId];
  if (!sp) return false;
  const troughHours = FEED_TROUGH_LEVELS[(state.feedTroughLevel || 1) - 1]?.hours || 48;
  const todayKey = getDayKey(nowMs);
  const rule = state.animalFeedRules[animal.speciesId] || {
    preferInventory: true,
    allowSubstitute: true,
    autoBuy: false,
    maxDailySpend: 200,
    minReserveGold: 100,
    dailySpent: 0,
    dailySpentDay: todayKey,
  };
  if (rule.dailySpentDay !== todayKey) {
    rule.dailySpent = 0;
    rule.dailySpentDay = todayKey;
  }
  state.animalFeedRules[animal.speciesId] = rule;

  const dietOpts = ANIMAL_DIET_ITEMS[sp.diet] || [];
  const pers = ANIMAL_PERSONALITIES[animal.personality] || {};
  const feedFactor = pers.feedFactor || 1.0;

  const ranchPets = opts.ranchPets || getStationedRanchPets(state);
  const hasFeedSaver = ranchPets.some((p) => (p.talents || []).includes('feed_saver'));
  const hasHusbandry1 = ranchPets.some((p) => (p.certs?.husbandry || 0) >= 1);
  const saveFactor = (hasFeedSaver ? 1 / 0.92 : 1.0) * (hasHusbandry1 ? 1.10 : 1.0);

  let fedAny = false;
  const targetUntil = nowMs + troughHours * HOUR_MS;
  const wasHungry = animal.fedUntilMs <= nowMs || animal.hungrySinceMs !== null;

  while (animal.fedUntilMs < targetUntil) {
    let chosen = null;
    if (rule.preferInventory) {
      // 禽类且诱虫箱有现货时，优先直接消耗诱虫箱活虫，不先动仓库存货
      if (
        sp.diet === 'poultry'
        && state.insectBox?.unlocked
        && (state.insectBox.count || 0) > 0
        && state.inventoryRules?.live_bug?.mode !== 'lock'
      ) {
        const liveBugOpt = dietOpts.find((o) => o.itemId === 'live_bug');
        if (liveBugOpt) {
          chosen = { ...liveBugOpt, source: 'insect_box' };
        }
      }

      if (!chosen) {
        for (const o of dietOpts) {
          if (getAvailableInventory(state, o.itemId) >= 1) {
            chosen = { ...o, source: 'inventory' };
            break;
          }
          if (!rule.allowSubstitute) break;
        }
      }
    }
    if (!chosen && !opts.inventoryOnly && rule.autoBuy) {
      for (const o of dietOpts) {
        const buyPrice = ITEMS[o.itemId]?.buyPrice;
        if (buyPrice != null && state.gold - buyPrice >= rule.minReserveGold && (rule.dailySpent + buyPrice) <= rule.maxDailySpend) {
          chosen = { ...o, source: 'shop', cost: buyPrice };
          break;
        }
        if (!rule.allowSubstitute) break;
      }
    }
    if (!chosen) break;

    if (chosen.source === 'insect_box') {
      if (!state.insectBox || (state.insectBox.count || 0) < 1) break;
      state.insectBox.count -= 1;
    } else if (chosen.source === 'inventory') {
      if (!consumeInventory(state, chosen.itemId, 1, 'normal', false).ok) break;
    } else {
      state.gold -= chosen.cost;
      rule.dailySpent += chosen.cost;
      if (briefCtx) briefCtx.autoBuySpent += chosen.cost;
    }

    const effectiveHours = (chosen.hours / feedFactor) * saveFactor;
    animal.fedUntilMs = Math.min(targetUntil, Math.max(nowMs, animal.fedUntilMs) + effectiveHours * HOUR_MS);
    animal.lastFeedFineBonus = chosen.fineBonus || 0;
    animal.hungrySinceMs = null;
    if (wasHungry && animal.nextProduceAt <= nowMs) {
      const rem = (animal.produceRemainingMs != null && animal.produceRemainingMs > 0)
        ? animal.produceRemainingMs
        : sp.cycleHours * HOUR_MS;
      animal.nextProduceAt = nowMs + rem;
    }
    animal.produceRemainingMs = null;
    fedAny = true;
    if (opts.stopAtHoursAhead != null) {
      if (animal.fedUntilMs > nowMs + opts.stopAtHoursAhead * HOUR_MS) break;
    } else if (animal.fedUntilMs >= nowMs + 24 * HOUR_MS) {
      break;
    }
  }

  return fedAny;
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
  const useExactUnits = nSlots >= 1 && nSlots <= 8 && (840 % nSlots === 0);
  const hotCuisine = state.restaurant.dailyTrend?.hotCuisine;
  const recIds = state.restaurant.dailyTrend?.recommendedIds || [];
  const hasFlavorKnack = getStationedKitchenPets(state).some((p) => (p.talents || []).includes('flavor_knack'));

  for (const stack of nonEmpty) {
    const rec = RECIPES[stack.recipeId];
    if (!rec) continue;
    const isHot = rec.cuisine === hotCuisine;
    const isRec = recIds.includes(stack.recipeId);
    const recMul = isRec ? 1.15 : 1.0;
    const flavorMul = (hasFlavorKnack && (isHot || isRec)) ? 1.05 : 1.0;

    let sold = 0;
    if (useExactUnits) {
      const hot4 = isHot ? 5 : 4;
      const baseUnits = stack.salesUnits !== undefined
        ? stack.salesUnits
        : Math.round((stack.salesProgress || 0) * SALES_PROGRESS_DENOM);
      const deltaUnits = dtMs * (840 / nSlots) * rate10 * hot4;
      const nextUnits = baseUnits + deltaUnits;
      sold = Math.min(stack.count, Math.floor(nextUnits / SALES_PROGRESS_DENOM));
      const remUnits = Math.max(0, nextUnits - sold * SALES_PROGRESS_DENOM);
      stack.salesUnits = stack.count - sold > 0 ? remUnits : 0;
      stack.salesProgress = Math.round((stack.salesUnits / SALES_PROGRESS_DENOM) * 1e9) / 1e9;
    } else {
      const perStackBasePerMs = (tierCfg.ratePerHour / nSlots) / HOUR_MS;
      const ratePerMs = perStackBasePerMs * (isHot ? 1.25 : 1.0);
      stack.salesProgress = (stack.salesProgress || 0) + dtMs * ratePerMs;
      sold = Math.min(stack.count, Math.floor(stack.salesProgress));
      stack.salesProgress -= sold;
    }

    if (sold > 0) {
      stack.count -= sold;
      const unitSalePrice = Math.max(1, Math.round(stack.unitPrice * recMul * flavorMul));
      const rev = sold * unitSalePrice;
      const unitCostCents = Math.round((stack.unitCost || 0) * 100);
      state.gold += rev;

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

/** 计算给定时间点下一个离散事件时间戳 */
function findNextDiscreteEventMs(state, curT, maxT) {
  let nextT = maxT;
  const dayBound = getNextDayBoundaryMs(curT);
  if (dayBound < nextT) nextT = dayBound;
  const effects = getManorFurnitureEffects(state, curT);

  // 72h 布品到期边界
  if ((state.clothCare?.beddingUntilMs || 0) > curT && state.clothCare.beddingUntilMs < nextT) {
    nextT = state.clothCare.beddingUntilMs;
  }
  if ((state.clothCare?.cushionUntilMs || 0) > curT && state.clothCare.cushionUntilMs < nextT) {
    nextT = state.clothCare.cushionUntilMs;
  }

  const activeStationPets = (state.pets || []).filter((p) => p.status === 'station' && !p.sick && p.stamina > 5);

  // 驻场厨师看管的已出锅灶台：若有空位立刻在 curT + 1 端出，若满窗则收集等待腾位键
  const waitingServeSlots = [];
  for (const { stoves: assignedStoves } of getStationedKitchenAssignments(state, activeStationPets)) {
    for (const stove of assignedStoves) {
      if (stove.status !== 'ready' || !stove.recipeId) continue;
      const rec = RECIPES[stove.recipeId];
      if (!rec) continue;
      const existingMastery = state.restaurant.recipeMastery[rec.id];
      const masteryXp = existingMastery?.xp || 0;
      const quality = QUALITIES[stove.readyQuality] ? stove.readyQuality : 'normal';
      const pricing = computeRecipePricing(rec.id, masteryXp, quality);
      const servings = stove.readyServings > 0 ? stove.readyServings : pricing.batchOutput * (stove.batches || 1);
      const unitPrice = stove.readyUnitPrice > 0 ? stove.readyUnitPrice : pricing.unitPrice;
      const sim = simulatePlaceServings(state, rec.id, quality, servings, stove, unitPrice);
      if (sim.ok) {
        if (curT + 1 < nextT) nextT = curT + 1;
      } else {
        waitingServeSlots.push({ recipeId: rec.id, quality, unitPrice });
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
    const useExactUnits = nSlots >= 1 && nSlots <= 8 && (840 % nSlots === 0);
    const hotCuisine = state.restaurant.dailyTrend?.hotCuisine;

    for (const s of nonEmpty) {
      const rec = RECIPES[s.recipeId];
      const isHot = rec?.cuisine === hotCuisine;
      let sellOutT = maxT;
      let nextUnitSaleT = maxT;
      const needUnitCheck = waitingServeSlots.some(
        (w) => w.recipeId === s.recipeId && w.quality === s.quality && w.unitPrice === s.unitPrice,
      );
      if (useExactUnits) {
        const hot4 = isHot ? 5 : 4;
        const baseUnits = s.salesUnits !== undefined
          ? s.salesUnits
          : Math.round((s.salesProgress || 0) * SALES_PROGRESS_DENOM);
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
        const rate = ((tierCfg.ratePerHour / nSlots) / HOUR_MS) * (isHot ? 1.25 : 1.0);
        if (rate > 0) {
          const remain = Math.max(0.0001, s.count - (s.salesProgress || 0));
          sellOutT = Math.ceil(curT + remain / rate);
          if (needUnitCheck) {
            const oneRemain = Math.max(0.0001, 1 - (s.salesProgress || 0));
            nextUnitSaleT = Math.ceil(curT + oneRemain / rate);
          }
        }
      }
      if (sellOutT > curT && sellOutT < nextT) nextT = sellOutT;
      if (nextUnitSaleT > curT && nextUnitSaleT < nextT) nextT = nextUnitSaleT;
    }
  }

  // 作物地块事件与中级农夫自动施肥离散起点
  if (getAvailableInventory(state, 'basic_compost') >= 1) {
    for (const { pet, plots: assignedPlots } of getStationedFarmAssignments(state, activeStationPets)) {
      if ((pet.certs?.farming || 0) < 2) continue;
      for (const plot of assignedPlots) {
        if (plot.status === 'growing' && !plot.fertilizerId) {
          const remMs = Math.max(0, plot.batchHours * HOUR_MS - plot.grownMs);
          if (remMs > 1 && curT + 1 < nextT) {
            nextT = curT + 1;
          }
        }
      }
    }
  }

  for (const plot of state.plots) {
    if (plot.status === 'growing') {
      if (plot.waterLevel > 0 && plot.nextWaterDryAt > curT && plot.nextWaterDryAt < nextT) {
        nextT = plot.nextWaterDryAt;
      }
      if (!plot.hasBug && !plot.antiBug && plot.bugAt > curT && plot.bugAt < nextT) {
        nextT = plot.bugAt;
      }
      if (plot.waterLevel > 0) {
        const remMs = Math.max(1, plot.batchHours * HOUR_MS - plot.grownMs);
        const estReady = curT + remMs;
        if (estReady < nextT) nextT = estReady;
      }
    } else if (plot.status === 'mature') {
      if (plot.witherAt > curT && plot.witherAt < nextT) nextT = plot.witherAt;
    }
  }

  // 诱虫箱
  if (state.insectBox?.unlocked) {
    const boxDef = INSECT_BOX_LEVELS[(state.insectBox.level || 1) - 1] || INSECT_BOX_LEVELS[0];
    const perm = getMapPermBonuses(state);
    if (state.insectBox.count < boxDef.cap + perm.insectBoxCap) {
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
  const troughHours = FEED_TROUGH_LEVELS[(state.feedTroughLevel || 1) - 1]?.hours || 48;
  const hasAnimalFriend = ranchPets.some((p) => (p.talents || []).includes('animal_friend'));
  const hasCleanKeeper = ranchHelpers.some((p) => (p.certs?.husbandry || 0) >= 2);
  const hasGentleCare = ranchPets.some((p) => (p.talents || []).includes('gentle_care'));

  for (const a of state.animals) {
    if (a.removed) continue;
    const sp = ANIMALS[a.speciesId];
    if (hasRanchFeedHelper) {
      const tFeed6h = a.fedUntilMs - 6 * HOUR_MS;
      if (tFeed6h > curT && tFeed6h < nextT) {
        nextT = tFeed6h;
      } else if (tFeed6h <= curT && a.fedUntilMs < curT + troughHours * HOUR_MS && canStationHelperFeedAnimal(state, a, curT)) {
        if (curT + 1 < nextT) nextT = curT + 1;
      }
    }
    if (a.fedUntilMs > curT && a.fedUntilMs < nextT) nextT = a.fedUntilMs;
    const starveBase = a.hungrySinceMs || (a.fedUntilMs <= curT ? a.fedUntilMs : null);
    if (starveBase !== null) {
      const starveAt = starveBase + 24 * HOUR_MS;
      if (starveAt > curT && starveAt < nextT) nextT = starveAt;
    }
    if (!a.sick && a.fedUntilMs > curT && a.nextProduceAt > curT && a.nextProduceAt < nextT) {
      nextT = a.nextProduceAt;
    }
    // 寿命阶段切换边界
    if (sp) {
      for (const d of sp.lifeDays) {
        const lifeT = a.bornAt + d * DAY_MS;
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
  for (const pool of Object.values(state.ponds)) {
    if (!pool.unlocked) continue;
    for (const slot of pool.slots) {
      if (slot.status === 'growing') {
        if (!slot.dirtySinceMs && slot.nextDirtyAt > curT && slot.nextDirtyAt < nextT) {
          nextT = slot.nextDirtyAt;
        }
        if (!slot.dirtySinceMs) {
          const remMs = Math.max(1, slot.batchHours * HOUR_MS - slot.grownMs);
          const estReady = curT + remMs;
          if (estReady < nextT) nextT = estReady;
        }
        if (slot.dirtySinceMs) {
          if (!slot.dirtyYieldPenalty) {
            const penaltyAt = slot.dirtySinceMs + 24 * HOUR_MS;
            if (penaltyAt > curT && penaltyAt < nextT) nextT = penaltyAt;
          }
          const spoilDirty = slot.dirtySinceMs + 48 * HOUR_MS;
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
    if (stove.status === 'ready' && stove.burnAt > curT && stove.burnAt < nextT) nextT = stove.burnAt;
  }

  // 咪芽蛋、任务与体力耗尽/休养恢复 80% 边界
  for (const egg of state.petEggs) {
    if (egg.hatchAt > curT && egg.hatchAt < nextT) nextT = egg.hatchAt;
  }
  for (const pet of state.pets) {
    if (pet.task?.finishAt && pet.task.finishAt > curT && pet.task.finishAt < nextT) {
      nextT = pet.task.finishAt;
    }
    if (pet.status === 'station') {
      const drainPerHour = 2.2 * Math.max(0.4, 1 - effects.stationFatigueReduce - effects.hungerDrainReduce);
      if (drainPerHour > 0) {
        if (pet.stamina > 5) {
          const t5 = curT + Math.max(1, Math.ceil(((pet.stamina - 5) / drainPerHour) * HOUR_MS));
          if (t5 > curT && t5 < nextT) nextT = t5;
        }
        if (pet.stamina > 0) {
          const t0 = curT + Math.max(1, Math.ceil((pet.stamina / drainPerHour) * HOUR_MS));
          if (t0 > curT && t0 < nextT) nextT = t0;
        }
      }
    } else if (pet.status === 'recovering') {
      const targetStam = pet.maxStamina * 0.8;
      if (pet.stamina < targetStam) {
        const regenPerHour = 18 * (1 + effects.staminaRegen + effects.sleepRegenBonus + effects.healSpeedBonus);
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

/** 统计其他高优先级灶台预留的橱窗格数 */
function countReservedShowcaseSlots(state, forStove = null) {
  let reserved = 0;
  const slotCap = state.restaurant?.showcase?.slotCapacity || 64;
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

/** 模拟将一定份数菜品放入橱窗/备餐柜（严格遵守单格<=64、槽位数<=上限及预留、备餐柜<=24，且仅合并同价槽位） */
function simulatePlaceServings(state, recipeId, quality, servings, forStove = null, unitPrice = null) {
  const showcase = state.restaurant.showcase;
  const slotCap = showcase.slotCapacity || 64;
  let existingSpace = 0;
  for (const s of showcase.slots) {
    if (s.recipeId === recipeId && s.quality === quality && (unitPrice === null || s.unitPrice === unitPrice) && s.count < slotCap) {
      existingSpace += slotCap - s.count;
    }
  }
  const effectiveMaxSlots = Math.max(0, showcase.maxSlots - countReservedShowcaseSlots(state, forStove));
  const freeNewSlots = Math.max(0, effectiveMaxSlots - showcase.slots.length);
  const showcaseSpace = existingSpace + freeNewSlots * slotCap;
  if (showcaseSpace <= 0) {
    return { ok: false, reason: '橱窗已满', showcaseSpace: 0, toShowcase: 0, toPrep: 0 };
  }
  const toShowcase = Math.min(servings, showcaseSpace);
  const toPrep = servings - toShowcase;
  if (toPrep > 0) {
    const prep = state.restaurant.prepCabinet;
    const prepUsed = (prep.items || []).reduce((sum, it) => sum + (it.count || 0), 0);
    const prepFree = Math.max(0, (prep.maxItems || 24) - prepUsed);
    if (toPrep > prepFree) {
      return { ok: false, reason: '橱窗与备餐柜容量不足', showcaseSpace, toShowcase: 0, toPrep: 0 };
    }
  }
  return { ok: true, showcaseSpace, toShowcase, toPrep };
}

function commitPlaceServings(state, recipeId, quality, servings, unitPrice, unitCost, nowMs, forStove = null) {
  const showcase = state.restaurant.showcase;
  const slotCap = showcase.slotCapacity || 64;
  let remaining = servings;

  for (const s of showcase.slots) {
    if (remaining <= 0) break;
    if (s.recipeId === recipeId && s.quality === quality && s.unitPrice === unitPrice && s.count < slotCap) {
      const add = Math.min(remaining, slotCap - s.count);
      s.count += add;
      remaining -= add;
    }
  }

  const effectiveMaxSlots = Math.max(0, showcase.maxSlots - countReservedShowcaseSlots(state, forStove));
  while (remaining > 0 && showcase.slots.length < effectiveMaxSlots) {
    const put = Math.min(remaining, slotCap);
    showcase.slots.push({
      recipeId,
      quality,
      count: put,
      unitPrice,
      unitCost,
      addedAt: nowMs,
      salesProgress: 0,
      salesUnits: 0,
    });
    remaining -= put;
  }

  if (remaining > 0) {
    const prep = state.restaurant.prepCabinet;
    const match = prep.items.find((it) => it.recipeId === recipeId && it.quality === quality && it.unitPrice === unitPrice);
    if (match) {
      match.count += remaining;
    } else {
      prep.items.push({ recipeId, quality, count: remaining, unitPrice });
    }
  }
}

/** 内部：锁定出锅料理品质与收益（只在出锅时刻触发一次） */
function finalizeStoveReadyOutcome(state, stove, nowMs) {
  const recipe = RECIPES[stove.recipeId];
  if (!recipe) return;
  const mastery = state.restaurant.recipeMastery[recipe.id] || { xp: 0, cookedCount: 0, soldCount: 0, nameplateBought: false };
  const kitchenPets = getStationedKitchenPets(state);
  const hasFlameSense = kitchenPets.some((p) => (p.talents || []).includes('flame_sense'));
  const hasPastryHand = kitchenPets.some((p) => (p.talents || []).includes('pastry_hand'));
  const hasFlavorKnack = kitchenPets.some((p) => (p.talents || []).includes('flavor_knack'));
  const hasCooking1 = kitchenPets.some((p) => (p.certs?.cooking || 0) >= 1);

  const dist = estimateCookQualityOutcome(recipe.id, mastery.xp, stove.qualityScore || 0, {
    flameSense: hasFlameSense,
    pastryHand: hasPastryHand,
  });
  const rng = nextSeeded(state);
  const roll = rng.next();
  const quality = roll < dist.primeProb
    ? 'prime'
    : (roll < dist.primeProb + dist.fineProb ? 'fine' : 'normal');
  const pricing = computeRecipePricing(recipe.id, mastery.xp, quality);
  const servings = pricing.batchOutput * (stove.batches || 1);
  const baseMastery = getMasteryXpForHours(recipe.hours) * (stove.batches || 1);
  const masteryGain = Math.ceil(baseMastery * (hasFlavorKnack ? 1.25 : 1)) + (hasCooking1 ? 1 : 0);

  const cookMs = recipe.hours * (stove.batches || 1) * HOUR_MS;
  stove.status = 'ready';
  stove.readyQuality = quality;
  stove.readyServings = servings;
  stove.readyUnitPrice = pricing.unitPrice;
  stove.readyUnitCost = pricing.unitCost;
  stove.readyMasteryXp = masteryGain;
  stove.burnAt = nowMs + (hasCooking1 ? Math.round(cookMs * 1.25) : cookMs);
}

/** 内部：把炉灶成菜放入橱窗（严格幂等，容量不足时不修改随机数或熟练度） */
function tryServeStoveToShowcase(state, stove, nowMs) {
  if (stove.status !== 'ready' || !stove.recipeId) return { ok: false, reason: '灶台未出锅' };
  const recipe = RECIPES[stove.recipeId];
  if (!recipe) return { ok: false, reason: '未知菜谱' };

  const existingMastery = state.restaurant.recipeMastery[recipe.id];
  const masteryXp = existingMastery?.xp || 0;
  const quality = QUALITIES[stove.readyQuality] ? stove.readyQuality : 'normal';
  const pricing = computeRecipePricing(recipe.id, masteryXp, quality);
  const servings = stove.readyServings > 0 ? stove.readyServings : pricing.batchOutput * (stove.batches || 1);
  const unitPrice = stove.readyUnitPrice > 0 ? stove.readyUnitPrice : pricing.unitPrice;
  const unitCost = stove.readyUnitCost > 0 ? stove.readyUnitCost : pricing.unitCost;
  const gainedMastery = stove.readyMasteryXp > 0
    ? stove.readyMasteryXp
    : getMasteryXpForHours(recipe.hours) * (stove.batches || 1);

  const sim = simulatePlaceServings(state, recipe.id, quality, servings, stove, unitPrice);
  if (!sim.ok) {
    return { ok: false, reason: sim.reason };
  }

  commitPlaceServings(state, recipe.id, quality, servings, unitPrice, unitCost, nowMs, stove);

  const mastery = state.restaurant.recipeMastery[recipe.id] || { xp: 0, cookedCount: 0, soldCount: 0, nameplateBought: false };
  state.restaurant.recipeMastery[recipe.id] = mastery;
  mastery.xp += gainedMastery;
  mastery.cookedCount = (mastery.cookedCount || 0) + (stove.batches || 1);
  addXp(state, Math.max(4, recipe.hours * 3 * (stove.batches || 1)));

  stove.status = 'idle';
  stove.recipeId = null;
  stove.batches = 1;
  stove.startedAt = 0;
  stove.readyAt = 0;
  stove.burnAt = 0;
  stove.qualityScore = 0;
  stove.readyQuality = null;
  stove.readyServings = 0;
  stove.readyUnitPrice = 0;
  stove.readyUnitCost = 0;
  stove.readyMasteryXp = 0;

  return { ok: true, served: servings, recipeName: recipe.name, quality };
}

function resetPlotToEmpty(plot, preserveAutoRepeat = false) {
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
  if (!preserveAutoRepeat) plot.autoRepeat = false;
}

/** 内部：收获成熟地块 */
function harvestPlotInternal(state, plot, nowMs, stationedPet = null) {
  if (plot.status !== 'mature' || !plot.cropId) return null;
  const crop = CROPS[plot.cropId];
  const fert = plot.fertilizerId ? FERTILIZERS[plot.fertilizerId] : null;
  const perm = getMapPermBonuses(state);
  const rng = nextSeeded(state);

  let qty = getBatchOutputForHours(plot.batchHours);
  if (fert?.yieldBonus) qty = Math.round(qty * (1 + fert.yieldBonus));
  if (plot.hasBug) qty = Math.max(1, Math.round(qty * 0.8));
  if (stationedPet?.talents?.includes('harvest_hand')) qty = Math.round(qty * 1.08);

  let fineProb = 0.08 + (fert?.fineBonus || 0) + (stationedPet?.talents?.includes('soil_affinity') ? 0.08 : 0);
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
    const extraSeedProb = (fert?.rareSeedBonus || 0) + perm.rareSeedBonus + (stationedPet?.talents?.includes('seed_keeper') ? 0.10 : 0);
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
function plantPlotInternal(state, plot, cropId, batchHours, fertilizerId, antiBug, autoRepeat, nowMs, stationedFarmer = null) {
  const crop = CROPS[cropId];
  if (!crop) return { ok: false, reason: '未知作物' };
  if (crop.unlockLevel > state.level) return { ok: false, reason: `需要庄园 Lv.${crop.unlockLevel}` };
  if (plot.status !== 'empty') return { ok: false, reason: '土地非空闲' };
  const hours = crop.batches.includes(batchHours) ? batchHours : crop.baseHours;
  const seedId = `seed_${cropId}`;
  const seedRes = consumeInventory(state, seedId, 1, 'normal', false);
  if (!seedRes.ok) return { ok: false, reason: `${crop.name}种子不足或受保护` };

  let fert = null;
  if (fertilizerId && FERTILIZERS[fertilizerId]) {
    if (consumeInventory(state, fertilizerId, 1, 'normal', false).ok) {
      fert = FERTILIZERS[fertilizerId];
    }
  }
  let useAntiBug = false;
  if (antiBug) {
    const hasLeafSense = stationedFarmer?.talents?.includes('leaf_bug_sense')
      || (state.pets || []).some((p) => p.status === 'station' && !p.sick && p.stamina > 5 && p.stationRole?.area === 'farm' && p.talents?.includes('leaf_bug_sense'));
    const savedByTalent = hasLeafSense && nextSeeded(state).chance(0.25);
    if (savedByTalent || consumeInventory(state, 'anti_bug_powder', 1, 'normal', false).ok) {
      useAntiBug = true;
    }
  }

  const waterIntervalHours = Math.max(4, Math.min(24, hours * 0.5) / (fert?.waterNeedFactor || 1));
  plot.status = 'growing';
  plot.cropId = cropId;
  plot.batchHours = hours;
  plot.plantedAt = nowMs;
  plot.grownMs = 0;
  plot.lastTickAt = nowMs;
  plot.readyAt = nowMs + hours * HOUR_MS;
  plot.witherAt = 0;
  plot.waterLevel = 1;
  plot.nextWaterDryAt = nowMs + waterIntervalHours * HOUR_MS;
  plot.hasBug = false;
  plot.antiBug = useAntiBug;
  plot.bugAt = useAntiBug ? 0 : (nowMs + Math.round(hours * 0.45 * HOUR_MS));
  plot.fertilizerId = fert ? fert.id : null;
  plot.autoRepeat = Boolean(autoRepeat);
  return { ok: true };
}

/** 内部：收获成熟鱼塘槽位 */
function harvestPondSlotInternal(state, poolId, slot, nowMs, claimKingMode = 'keep', stationedPet = null) {
  if (slot.status !== 'mature' || !slot.fishId) return null;
  const aq = AQUATICS[slot.fishId];
  const bait = BAITS[slot.baitId];
  const rng = nextSeeded(state);
  const perm = getMapPermBonuses(state);
  const effects = getManorFurnitureEffects(state, nowMs);

  let qty = Math.max(1, Math.round(getBatchOutputForHours(slot.batchHours) * 0.5));
  if (slot.dirtyYieldPenalty || (slot.dirtySinceMs && nowMs - slot.dirtySinceMs >= 24 * HOUR_MS)) {
    // 脏水持续超过 24h 减产 30%
    qty = Math.max(1, Math.round(qty * 0.7));
  }
  if (slot.eventTriggered === 'feeding_frenzy') qty += 1;

  // 体型（普通 / 巨型 +50% / 鱼王）
  let giantProb = 0.08 + (bait?.giantBonus || 0) + (stationedPet?.talents?.includes('water_listener') ? 0.06 : 0) + (effects.expWaterFindBonus || 0);
  let kingProb = 0.015 + (bait?.kingBonus || 0);
  if (slot.eventTriggered === 'giant_shadow' && !slot.dirtySinceMs) {
    giantProb += 0.25;
    kingProb += 0.04;
  }

  let sizeType = 'normal';
  let fishKingRecord = null;
  const roll = rng.next();
  if (roll < kingProb) {
    sizeType = 'king';
    const pd = state.expeditions.permanentDiscoveries;
    const kingNo = Math.max(pd.fishKingTotalCount || 0, pd.fishKings.length || 0) + 1;
    pd.fishKingTotalCount = kingNo;
    if (!Array.isArray(pd.fishKingSpecies)) pd.fishKingSpecies = [];
    if (!pd.fishKingSpecies.includes(aq.id)) pd.fishKingSpecies.push(aq.id);

    const weight = Math.round((aq.baseWeightKg * (2.6 + rng.next() * 1.4)) * 100) / 100;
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
      state.gold += aq.sellPrice * 4;
    } else if (claimKingMode === 'release') {
      addXp(state, 35);
    }
    // 基础份依然给玩家一份食材
    addInventory(state, aq.id, qty, 'prime');
  } else if (roll < kingProb + giantProb) {
    sizeType = 'giant';
    qty = Math.max(qty + 1, Math.round(qty * 1.5));
    addInventory(state, aq.id, qty, 'fine');
  } else {
    addInventory(state, aq.id, qty, 'normal');
  }

  // 珍稀水产首次收获解锁繁育 + 返还 1 鱼苗
  if (aq.rare) {
    if (!state.expeditions.permanentDiscoveries.fish.includes(aq.id)) {
      state.expeditions.permanentDiscoveries.fish.push(aq.id);
    }
    addInventory(state, `fry_${aq.id}`, 1, 'normal');
  }

  // 池塘随机事件副产物
  if (slot.eventTriggered === 'pearl_shell') addInventory(state, 'pearl', 1, 'normal');
  if (slot.eventTriggered === 'pond_relic') addInventory(state, 'pond_relic', 1, 'normal');
  if (slot.eventTriggered === 'wild_fry') {
    const commonPoolFish = Object.values(AQUATICS).filter((f) => f.pool === poolId && !f.rare);
    const gift = rng.pick(commonPoolFish);
    if (gift) addInventory(state, `fry_${gift.id}`, 1, 'normal');
  }
  if (slot.eventTriggered === 'weed_bloom') addInventory(state, 'waterweed', 2, 'normal');
  if (perm.pondWeedExtra > 0) addInventory(state, 'waterweed', perm.pondWeedExtra, 'normal');

  addXp(state, Math.max(3, slot.batchHours * 2));

  const prevFishId = slot.fishId;
  const prevBaitId = slot.baitId;
  const prevAuto = slot.autoRepeat;

  slot.status = 'empty';
  slot.fishId = null;
  slot.baitId = null;
  slot.batchHours = 0;
  slot.startedAt = 0;
  slot.grownMs = 0;
  slot.readyAt = 0;
  slot.spoilAt = 0;
  slot.waterQuality = 100;
  slot.dirtySinceMs = null;
  slot.dirtyYieldPenalty = false;
  slot.nextDirtyAt = 0;
  slot.eventTriggered = null;

  return { fishId: prevFishId, fishName: aq.name, qty, sizeType, fishKingRecord, prevBaitId, prevAuto };
}

/** 内部：孵化一枚咪芽蛋 */
function hatchPetEggInternal(state, egg, customName, nowMs) {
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
function buildProcessedOutputs(state, g, qty, avgWeight) {
  const rng = nextSeeded(state);
  const outQuality = rng.chance(Math.min(0.5, avgWeight * 0.25)) ? 'fine' : 'normal';
  const perm = getMapPermBonuses(state);
  const extraOut = g.id === 'dried_fruit' ? perm.driedFruitExtra * qty : 0;
  const outputs = [{ id: g.id, qty: g.outputQty * qty + extraOut, quality: outQuality }];
  for (const bp of g.byproducts || []) {
    outputs.push({ id: bp.id, qty: bp.qty * qty, quality: 'normal' });
  }
  return outputs;
}

/** 计算加工时长（含烹饪初级证备料加速） */
function getProcessingDurationMs(state, baseHours, qty) {
  const hasCooking1Proc = (state.pets || []).some(
    (p) => p.status === 'station' && !p.sick && (p.stamina || 0) > 5 && p.stationRole?.area === 'processing' && (p.certs?.cooking || 0) >= 1
  );
  const speedMul = hasCooking1Proc ? 0.92 : 1.0;
  return Math.max(60000, Math.round(baseHours * qty * HOUR_MS * speedMul));
}

/** 检查是否存在依赖等待中的加工任务 */
function hasWaitingProcessingTasks(state) {
  for (const line of Object.values(state.processing || {})) {
    if ((line.tasks || []).some((t) => t.status === 'waiting_deps')) return true;
  }
  return false;
}

/** 将依赖等待中的任务拉起进入队列（当所需原料齐备时原子扣料并入列） */
function promoteWaitingProcessingTasks(state, nowMs) {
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
function collectProcessingJob(state, lineKey, task, nowMs) {
  if (!task || task.status !== 'done' || task.collected) return 0;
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

/** 内部：启动已排队加工任务 */
function pumpProcessingLine(state, lineKey, nowMs) {
  const line = state.processing[lineKey];
  if (!line) return;
  let runningCount = line.tasks.filter((t) => t.status === 'running').length;
  for (const t of line.tasks) {
    if (runningCount >= line.maxSlots) break;
    if (t.status === 'queued') {
      t.status = 'running';
      t.startedAt = nowMs;
      t.finishAt = nowMs + t.durationMs;
      runningCount += 1;
    }
  }
}

/** 为驻场农夫分配确定性固定地块索引 */
function getStationedFarmAssignments(state, activeStationPets) {
  const assignments = [];
  const usedPlots = new Set();
  for (const pet of activeStationPets) {
    if (pet.stationRole?.area !== 'farm') continue;
    const fCert = pet.certs?.farming || 0;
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
function getStationedKitchenAssignments(state, activeStationPets) {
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

/** 严格按时间轴推进离线模拟 */
export function advanceCatnestTime(inputState, nowMs = Date.now(), opts = {}) {
  const state = cloneState(inputState);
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
    hazards: [],
    timelineEvents: [],
  };

  let curT = startMs;
  let guard = 0;
  const MAX_STEPS = Math.max(1, Math.floor(Number(opts.maxSteps) || 50000));

  while (curT < targetMs && guard < MAX_STEPS) {
    guard += 1;
    const nextT = findNextDiscreteEventMs(state, curT, targetMs);
    if (nextT <= curT) break;
    const dt = nextT - curT;
    const effects = getManorFurnitureEffects(state, curT);

    // 1. 推进连续进程 [curT, nextT]
    if (dt > 0) {
      applyShowcaseSalesForInterval(state, curT, dt, briefCtx);

      for (const plot of state.plots) {
        if (plot.status === 'growing' && plot.waterLevel > 0) {
          plot.grownMs += dt;
          if (plot.nextWaterDryAt <= nextT && plot.nextWaterDryAt > 0) {
            plot.waterLevel = 0;
          }
        }
      }

      for (const pool of Object.values(state.ponds)) {
        if (!pool.unlocked) continue;
        for (const slot of pool.slots) {
          if (slot.status === 'growing' && !slot.dirtySinceMs) {
            slot.grownMs += dt;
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
        }
      }

      for (const pet of state.pets) {
        if (pet.status === 'resting') continue;
        const activeFactor = pet.status === 'idle' ? 0.25 : 1.0;
        const wasPositiveStam = pet.stamina > 0;
        if (pet.status === 'idle' || pet.status === 'recovering') {
          const regenPerHour = (pet.status === 'recovering' ? 18 : 10) * (1 + effects.staminaRegen + effects.sleepRegenBonus + (pet.status === 'recovering' ? effects.healSpeedBonus : 0));
          pet.stamina = Math.min(pet.maxStamina, pet.stamina + (dt / HOUR_MS) * regenPerHour);
          if (pet.status === 'recovering' && pet.stamina >= pet.maxStamina * 0.8 - 1e-9) {
            pet.status = 'idle';
          }
        } else if (pet.status === 'station') {
          const drainPerHour = 2.2 * Math.max(0.4, 1 - effects.stationFatigueReduce - effects.hungerDrainReduce);
          pet.stamina = Math.max(0, pet.stamina - (dt / HOUR_MS) * drainPerHour);
          if (pet.stamina <= 1e-9) pet.stamina = 0;
        }
        pet.cleanliness = Math.max(0, pet.cleanliness - (dt / HOUR_MS) * 1.0 * activeFactor * Math.max(0.5, 1 - effects.cleanDrainReduce));
        pet.happiness = Math.max(0, pet.happiness - (dt / HOUR_MS) * 0.8 * activeFactor * Math.max(0.5, 1 - effects.happyDecayReduce));
        if (pet.status === 'idle' && effects.idleHappyRegen > 0) {
          pet.happiness = Math.min(100, pet.happiness + (dt / HOUR_MS) * 3 * effects.idleHappyRegen);
        }
        if (!pet.sick && (pet.status === 'idle' || pet.status === 'recovering' || wasPositiveStam)) {
          pet.careAgeMs = (pet.careAgeMs || 0) + dt * (1 + effects.talentSpeedBonus);
          pet.stage = getPetStageForCareHours(pet.careAgeMs / HOUR_MS);
        }
      }
    }

    // 2. 在精确时刻 nextT 执行严格五步顺序：
    //    (1) 完成生产 → (2) 自动收取与端菜 → (3) 自动补充 → (4) 恢复生产 → (5) 判定逾期损失

    // --- (1) 完成生产 ---
    const dayKeyAtT = getDayKey(nextT);
    if (state.restaurant.dailyTrend?.dayKey !== dayKeyAtT) {
      state.restaurant.dailyTrend = generateDailyTrend(state, nextT);
      state.commissions = generateDailyCommissions(state, nextT);
      state.restaurant.salesHistory.todayKey = dayKeyAtT;
      state.restaurant.salesHistory.todayRevenue = 0;
      state.restaurant.salesHistory.todayCost = 0;
      state.restaurant.salesHistory.todayCostCents = 0;
      state.restaurant.salesHistory.todayProfit = 0;
      state.restaurant.salesHistory.todaySold = 0;
    }

    // 孵化咪芽蛋
    const remainingEggs = [];
    for (const egg of state.petEggs) {
      if (egg.hatchAt <= nextT) {
        const hatched = hatchPetEggInternal(state, egg, null, nextT);
        briefCtx.completedItems.push(`咪芽「${hatched.name}」破壳孵化`);
      } else {
        remainingEggs.push(egg);
      }
    }
    state.petEggs = remainingEggs;

    // 探险归来结算
    const remainingExps = [];
    for (const exp of state.expeditions.active) {
      if (exp.endAt <= nextT) {
        const expPets = exp.petIds.map((id) => state.pets.find((p) => p.uid === id)).filter(Boolean);
        const eqObjs = (exp.equipmentUids || []).map((uid) => state.usedEquipment.find((e) => e.uid === uid)).filter(Boolean);
        const mapState = state.expeditions.maps[exp.mapId];
        const permBonuses = getMapPermBonuses(state);
        const res = resolveExpedition({
          mapId: exp.mapId,
          pets: expPets,
          goal: exp.goal,
          strategy: exp.strategy,
          supplies: exp.supplies,
          equipment: eqObjs,
          mapState,
          collectedShards: state.expeditions.permanentDiscoveries.shards,
          ownedBlueprints: state.expeditions.permanentDiscoveries.blueprints,
          unlockedSeeds: state.expeditions.permanentDiscoveries.crops.map((c) => `seed_${c}`),
          unlockedFish: state.expeditions.permanentDiscoveries.fish.map((f) => `fry_${f}`),
          furniture: state.furniture,
          permBonuses,
          startMs: exp.startedAt,
          endMs: exp.endAt,
          seed: state.seed,
          runNumber: exp.runNumber,
          tripNo: exp.tripNo || exp.runNumber,
        });

        // 写回探险结果
        mapState.runs += 1;
        mapState.exploration = res.explorationAfter;
        for (const n of res.newNodes) {
          if (!mapState.discoveredNodes.includes(n)) mapState.discoveredNodes.push(n);
        }
        for (const evId of res.triggeredEvents) {
          if (!mapState.discoveredEvents.includes(evId)) mapState.discoveredEvents.push(evId);
        }
        if (res.blueprintFound && !state.expeditions.permanentDiscoveries.blueprints.includes(res.blueprintFound)) {
          state.expeditions.permanentDiscoveries.blueprints.push(res.blueprintFound);
        }
        for (const sId of res.shardsGained) {
          if (!state.expeditions.permanentDiscoveries.shards.includes(sId)) {
            state.expeditions.permanentDiscoveries.shards.push(sId);
          }
        }
        if (res.hiddenEggFound) {
          mapState.hiddenEggClaimed = true;
          state.petEggs.push({
            uid: makeUid(state, 'egg'),
            coatId: res.hiddenEggFound,
            sourceMapId: exp.mapId,
            obtainedAt: nextT,
            hatchAt: nextT + 2 * HOUR_MS,
          });
        }
        for (const [itemId, qty] of Object.entries(res.loot)) {
          addInventory(state, itemId, qty, 'normal');
          if (itemId.startsWith('seed_')) {
            const cropId = itemId.slice(5);
            if (CROPS[cropId]?.rare && !state.expeditions.permanentDiscoveries.crops.includes(cropId)) {
              state.expeditions.permanentDiscoveries.crops.push(cropId);
            }
          }
          if (itemId.startsWith('fry_')) {
            const fId = itemId.slice(4);
            if (AQUATICS[fId]?.rare && !state.expeditions.permanentDiscoveries.fish.includes(fId)) {
              state.expeditions.permanentDiscoveries.fish.push(fId);
            }
          }
        }
        for (const [sId, used] of Object.entries(res.consumedSupplies)) {
          const carried = exp.supplies.filter((x) => x === sId).length;
          const refund = Math.max(0, carried - used);
          if (refund > 0) addInventory(state, sId, refund, 'normal');
        }
        for (const sId of new Set(exp.supplies)) {
          if (!res.consumedSupplies[sId]) {
            const carried = exp.supplies.filter((x) => x === sId).length;
            if (carried > 0) addInventory(state, sId, carried, 'normal');
          }
        }
        // 扣装备实际触发耐久并按 (itemId, durability) 规范归并、耗尽清除
        for (const eq of eqObjs) {
          const usedDur = res.equipmentUsedCounts[eq.uid] || 0;
          eq.durability = Math.max(0, eq.durability - usedDur);
          eq.inUse = false;
        }
        const mergedUsed = [];
        const eqGroupMap = new Map();
        for (const eq of state.usedEquipment) {
          if (eq.durability <= 0) continue;
          if (eq.inUse) {
            mergedUsed.push(eq);
            continue;
          }
          const gKey = `${eq.itemId}|${eq.durability}|${eq.maxDurability}`;
          const existing = eqGroupMap.get(gKey);
          if (existing) {
            existing.count = (existing.count || 1) + (eq.count || 1);
          } else {
            const copy = { ...eq, count: eq.count || 1 };
            eqGroupMap.set(gKey, copy);
            mergedUsed.push(copy);
          }
        }
        state.usedEquipment = mergedUsed;

        for (const pet of expPets) {
          const fat = res.petFatigueById[pet.uid] || 10;
          pet.stamina = Math.max(0, pet.stamina - fat);
          pet.totalExpeditions = (pet.totalExpeditions || 0) + 1;
          if (res.sickPetIds.includes(pet.uid)) pet.sick = true;
          pet.status = pet.stamina < 15 ? 'recovering' : 'idle';
          pet.task = null;
        }

        addXp(state, res.xpGained);
        state.expeditions.recentLogs.unshift({ summary: res.summary, logEntries: res.logEntries });
        if (state.expeditions.recentLogs.length > 30) state.expeditions.recentLogs.length = 30;
        syncUnlocksForLevel(state);

        briefCtx.completedItems.push(`探险「${EXPEDITION_MAPS[exp.mapId].name}」归来（探索度 ${res.explorationAfter}%）`);
      } else {
        remainingExps.push(exp);
      }
    }
    state.expeditions.active = remainingExps;

    // 学院毕业与打工结算
    for (const pet of state.pets) {
      if (pet.status === 'studying' && pet.task && pet.task.finishAt <= nextT) {
        const { branch, tier } = pet.task;
        pet.certs[branch] = Math.max(pet.certs[branch] || 0, tier);
        pet.status = 'idle';
        pet.task = null;
        addXp(state, tier * 20);
        briefCtx.completedItems.push(`${pet.name} 取得学院证书`);
      } else if (pet.status === 'working' && pet.task && pet.task.finishAt <= nextT) {
        const { jobId, hours, wage } = pet.task;
        state.gold += wage;
        briefCtx.jobWages += wage;
        const thriftyMul = (pet.talents || []).includes('thrifty_cook') ? 1.10 : 1.0;
        const jobHoursGain = hours * (1 + effects.jobXpBonus) * thriftyMul;
        if (!pet.jobHours) pet.jobHours = {};
        if (pet.jobHours[jobId] === undefined) {
          const migrated = getPetJobHours(pet, jobId);
          if (migrated > 0 || pet.jobXp?.[jobId] !== undefined) {
            pet.jobHours[jobId] = migrated;
          }
        }
        if (pet.jobXp && jobId in pet.jobXp) {
          delete pet.jobXp[jobId];
          if (Object.keys(pet.jobXp).length === 0) delete pet.jobXp;
        }
        pet.jobHours[jobId] = (pet.jobHours[jobId] || 0) + jobHoursGain;
        const fatigue = Math.round(hours * 1.4 * Math.max(0.5, 1 - effects.jobFatigueReduce - effects.hungerDrainReduce));
        pet.stamina = Math.max(0, pet.stamina - fatigue);
        pet.status = pet.stamina < 15 ? 'recovering' : 'idle';
        pet.task = null;
        addXp(state, Math.round(hours * 1.5));
        briefCtx.completedItems.push(`${pet.name} 打工归来 +${wage} 金`);
      }
    }

    // 地块成熟与生虫
    for (const plot of state.plots) {
      if (plot.status === 'growing') {
        if (!plot.hasBug && !plot.antiBug && plot.bugAt > 0 && plot.bugAt <= nextT) {
          plot.hasBug = true;
          plot.bugAt = 0;
        }
        if (plot.grownMs >= plot.batchHours * HOUR_MS) {
          plot.status = 'mature';
          plot.witherAt = nextT + plot.batchHours * HOUR_MS;
          briefCtx.completedItems.push(`土地 #${plot.id + 1}（${CROPS[plot.cropId]?.name}）已成熟`);
        }
      }
    }

    // 诱虫箱产虫（O(1) 数学除法，禁止无界循环）
    if (state.insectBox?.unlocked) {
      const boxDef = INSECT_BOX_LEVELS[(state.insectBox.level || 1) - 1] || INSECT_BOX_LEVELS[0];
      const cap = boxDef.cap + getMapPermBonuses(state).insectBoxCap;
      const stepMs = 6 * HOUR_MS;
      if (nextT >= state.insectBox.lastProducedAt + stepMs) {
        const cycles = Math.floor((nextT - state.insectBox.lastProducedAt) / stepMs);
        if (cycles > 0) {
          state.insectBox.lastProducedAt += cycles * stepMs;
          if (state.insectBox.count < cap) {
            state.insectBox.count = Math.min(cap, state.insectBox.count + cycles * boxDef.per6h);
          }
        }
      }
    }

    // 牧场动物寿命、生病、康复与产出
    const ranchPetsStep1 = getStationedRanchPets(state);
    const hasAnimalFriendStep1 = ranchPetsStep1.some((p) => (p.talents || []).includes('animal_friend'));
    const hasGentleCareStep1 = ranchPetsStep1.some((p) => (p.talents || []).includes('gentle_care'));

    for (const a of state.animals) {
      if (a.removed) continue;
      const stage = getAnimalCurrentStage(a, nextT);
      const agedOut = isAnimalAgedOut(a, nextT);
      a.stage = stage;
      a.agedOut = agedOut;
      const sp = ANIMALS[a.speciesId];
      const pers = ANIMAL_PERSONALITIES[a.personality] || {};

      // 温柔照护自然康复
      if (a.sick && hasGentleCareStep1) {
        if (!a.sickRecoverAt) {
          a.sickRecoverAt = nextT + Math.round((12 * HOUR_MS) / (1 + effects.healSpeedBonus));
        } else if (a.sickRecoverAt <= nextT) {
          a.sick = false;
          a.sickRecoverAt = 0;
          a.dirtyCheckAt = 0;
          briefCtx.completedItems.push(`${a.name} 经温柔照护已康复`);
        }
      }

      // 长期脏乱触发确定性周期生病检查
      if (!a.sick && (a.cleanliness ?? 100) <= 30 && a.dirtyCheckAt > 0 && a.dirtyCheckAt <= nextT) {
        const sickProb = Math.min(0.6, 0.20 * (pers.sickFactor || 1.0) * (1 - effects.sickChanceRelReduce) * (hasAnimalFriendStep1 ? 0.85 : 1.0));
        if (nextSeeded(state).chance(sickProb)) {
          a.sick = true;
          a.sickSinceMs = nextT;
          if (hasGentleCareStep1) {
            a.sickRecoverAt = nextT + Math.round((12 * HOUR_MS) / (1 + effects.healSpeedBonus));
          }
          briefCtx.hazards.push(`${a.name} 因环境脏乱生病`);
        }
        a.dirtyCheckAt = nextT + 6 * HOUR_MS;
      }

      if (a.sick) continue;
      if (stage === 'juvenile') {
        if (a.nextProduceAt <= nextT) a.nextProduceAt = nextT + sp.cycleHours * HOUR_MS;
        continue;
      }

      const cycleMs = sp.cycleHours * HOUR_MS;
      const maxCacheCycles = Math.max(1, Math.floor(48 / sp.cycleHours));
      const maxCacheQty = maxCacheCycles * sp.qtyPerCycle;
      let prodIter = 0;
      const maxProdIter = maxCacheCycles + 2;

      while (a.nextProduceAt <= nextT && a.fedUntilMs >= a.nextProduceAt && prodIter < maxProdIter) {
        prodIter += 1;
        const cachedTotal = (a.pendingProducts.normal || 0) + (a.pendingProducts.fine || 0) + (a.pendingProducts.prime || 0);
        if (cachedTotal >= maxCacheQty) {
          const endLimit = Math.min(nextT, a.fedUntilMs);
          const skipCycles = Math.floor((endLimit - a.nextProduceAt) / cycleMs) + 1;
          a.nextProduceAt += Math.max(1, skipCycles) * cycleMs;
          break;
        }
        const rng = nextSeeded(state);
        const stg = ANIMAL_STAGES[stage] || ANIMAL_STAGES.young;
        // 老年期（75%）与养老期（超寿命上限 agedOut=true，50%）
        let stageFactor = agedOut ? ANIMAL_AGED_OUT.yieldFactor : (stg.yieldFactor || 1.0);
        if (stage === 'young' && pers.youngFactor) stageFactor *= pers.youngFactor;
        const affBonus = (a.personality === 'affectionate' && ranchPetsStep1.length > 0) ? (pers.yieldBonus || 0) : (a.personality === 'affectionate' ? 0 : (pers.yieldBonus || 0));
        const exactQty = sp.qtyPerCycle * stageFactor * (1 + affBonus);

        a.yieldCarry = (a.yieldCarry || 0) + exactQty;
        const qty = Math.floor(a.yieldCarry + 1e-9);
        a.yieldCarry = Math.max(0, Math.round((a.yieldCarry - qty) * 1e6) / 1e6);

        if (qty > 0) {
          const room = Math.max(0, maxCacheQty - cachedTotal);
          const added = Math.min(qty, room);
          if (added > 0) {
            let fineProb = 0.06 + stg.fineBonus + (a.lastFeedFineBonus || 0);
            if (a.cleanliness >= 60 && pers.fineWhenCleanBonus) fineProb += pers.fineWhenCleanBonus;
            if (stage === 'prime' && pers.primeFineBonus) fineProb += pers.primeFineBonus;

            const q = rng.chance(Math.min(0.6, fineProb)) ? 'fine' : 'normal';
            a.pendingProducts[q] = (a.pendingProducts[q] || 0) + added;
            a.totalProduced = (a.totalProduced || 0) + added;
          }
        }
        a.nextProduceAt += cycleMs;
      }
    }

    // 鱼塘水质恶化与成熟
    for (const [poolId, pool] of Object.entries(state.ponds)) {
      if (!pool.unlocked) continue;
      for (const slot of pool.slots) {
        if (slot.status === 'growing') {
          if (!slot.dirtySinceMs && slot.grownMs >= slot.batchHours * HOUR_MS) {
            slot.status = 'mature';
            slot.spoilAt = nextT + slot.batchHours * HOUR_MS;
            if (!slot.eventTriggered) {
              const rng = nextSeeded(state);
              if (rng.chance(0.45 + (effects.expWaterFindBonus || 0))) {
                slot.eventTriggered = rng.pick(POND_EVENTS).id;
              }
            }
            briefCtx.completedItems.push(`${POND_POOLS[poolId].name} #${slot.id + 1}（${AQUATICS[slot.fishId]?.name}）已成熟`);
          } else if (!slot.dirtySinceMs && slot.nextDirtyAt > 0 && slot.nextDirtyAt <= nextT) {
            slot.waterQuality = 25;
            slot.dirtySinceMs = nextT;
          } else if (slot.dirtySinceMs && !slot.dirtyYieldPenalty && nextT - slot.dirtySinceMs >= 24 * HOUR_MS) {
            slot.dirtyYieldPenalty = true;
          }
        }
      }
    }

    // 加工任务完成
    for (const [lineKey, line] of Object.entries(state.processing)) {
      for (const t of line.tasks) {
        if (t.status === 'running' && t.finishAt <= nextT) {
          t.status = 'done';
          briefCtx.completedItems.push(`加工「${t.name}×${t.qty}」已完成`);
        }
      }
      pumpProcessingLine(state, lineKey, nextT);
    }

    // 灶台出锅（出锅时刻一次性锁定品质与份数）
    for (const stove of state.restaurant.stoves) {
      if (stove.status === 'cooking' && stove.readyAt <= nextT) {
        const rec = RECIPES[stove.recipeId];
        finalizeStoveReadyOutcome(state, stove, nextT);
        briefCtx.completedItems.push(`灶台 ${stove.id + 1}「${rec?.name}」出锅待端`);
      }
    }

    // --- (2) 自动收取与端菜 (驻场咪芽，按确定性固定槽位分配，完全独立于刷新粒度) ---
    const activeStationPets = state.pets.filter((p) => p.status === 'station' && !p.sick && p.stamina > 5);
    const farmAutoReplantList = [];
    const pondAutoRestockList = [];

    // 2a. 农田固定地块分配
    for (const { pet, plots: assignedPlots } of getStationedFarmAssignments(state, activeStationPets)) {
      const fCert = pet.certs?.farming || 0;
      const hasLeafSense = (pet.talents || []).includes('leaf_bug_sense');
      for (const plot of assignedPlots) {
        if (plot.status === 'growing') {
          if (fCert >= 1 && plot.waterLevel <= 0) {
            plot.waterLevel = 1;
            const fert = plot.fertilizerId ? FERTILIZERS[plot.fertilizerId] : null;
            plot.nextWaterDryAt = nextT + Math.max(4, Math.min(24, plot.batchHours * 0.5) / (fert?.waterNeedFactor || 1)) * HOUR_MS;
          }
          if (fCert >= 2 && !plot.fertilizerId && getAvailableInventory(state, 'basic_compost') >= 1) {
            const savedTool = effects.toolSaveChance > 0 && nextSeeded(state).chance(effects.toolSaveChance);
            if (savedTool || consumeInventory(state, 'basic_compost', 1, 'normal', false).ok) {
              plot.fertilizerId = 'basic_compost';
            }
          }
          if (fCert >= 2 && plot.hasBug) {
            plot.hasBug = false;
            plot.bugAt = 0;
            addInventory(state, 'live_bug', hasLeafSense ? 2 : 1, 'normal');
          }
        } else if (plot.status === 'mature' && fCert >= 4) {
          const res = harvestPlotInternal(state, plot, nextT, pet);
          if (res) {
            briefCtx.completedItems.push(`${pet.name} 自动收获 ${res.cropName}×${res.qty}`);
            if (res.prevAutoRepeat) {
              farmAutoReplantList.push({ plot, cropId: res.cropId, batchHours: res.prevBatchHours, pet });
            }
          }
        }
      }
    }

    // 2b. 牧场与鱼塘（按岗位汇总最高牧渔证书等级，完全独立于咪芽排列顺序）
    const ranchHelpers = activeStationPets
      .filter((p) => p.stationRole?.area === 'ranch' || (p.stationRole?.area === 'pond' && (p.certs?.husbandry || 0) >= 4))
      .sort((a, b) => (b.certs?.husbandry || 0) - (a.certs?.husbandry || 0));
    const maxRanchHCert = ranchHelpers.length > 0 ? (ranchHelpers[0].certs?.husbandry || 0) : 0;

    if (maxRanchHCert > 0) {
      for (const a of state.animals) {
        if (a.removed) continue;
        if (maxRanchHCert >= 1 && a.fedUntilMs <= nextT + 6 * HOUR_MS) {
          // 牧渔初级证：复用规则引擎主动从仓库/诱虫箱喂食（严格遵守禁止替代）
          tryFeedAnimalAtTime(state, a, nextT, briefCtx, {
            ranchPets: ranchHelpers,
            inventoryOnly: true,
            stopAtHoursAhead: 6,
          });
        }
        if (maxRanchHCert >= 2 && a.cleanliness <= 70 + 1e-9) {
          a.cleanliness = 100;
          a.dirtyCheckAt = 0;
        }
        if (maxRanchHCert >= 3) {
          const sp = ANIMALS[a.speciesId];
          for (const q of ['normal', 'fine', 'prime']) {
            const cnt = a.pendingProducts[q] || 0;
            if (cnt > 0) {
              addInventory(state, sp.productId, cnt, q);
              a.pendingProducts[q] = 0;
            }
          }
        }
      }
    }

    const pondHelpers = activeStationPets
      .filter((p) => p.stationRole?.area === 'pond' || (p.stationRole?.area === 'ranch' && (p.certs?.husbandry || 0) >= 4))
      .sort((a, b) => (b.certs?.husbandry || 0) - (a.certs?.husbandry || 0));
    const maxPondHCert = pondHelpers.length > 0 ? (pondHelpers[0].certs?.husbandry || 0) : 0;
    const bestPondHarvester = pondHelpers.find((p) => (p.talents || []).includes('water_listener')) || pondHelpers[0] || null;
    const pondCleanerPet = pondHelpers.find((p) => (p.certs?.husbandry || 0) >= 2 && p.stamina >= 8) || pondHelpers[0] || null;

    if (maxPondHCert > 0) {
      for (const [poolId, pool] of Object.entries(state.ponds)) {
        if (!pool.unlocked) continue;
        for (const slot of pool.slots) {
          if (maxPondHCert >= 2 && slot.dirtySinceMs && pondCleanerPet) {
            const hasPurifier = getAvailableInventory(state, 'water_purifier') >= 1;
            let usedPurifier = false;
            if (hasPurifier) {
              const savedTool = effects.toolSaveChance > 0 && nextSeeded(state).chance(effects.toolSaveChance);
              usedPurifier = savedTool || consumeInventory(state, 'water_purifier', 1, 'normal', false).ok;
            }
            if (usedPurifier || pondCleanerPet.stamina >= 8) {
              if (!usedPurifier) pondCleanerPet.stamina = Math.max(0, pondCleanerPet.stamina - 4);
              if (nextT - slot.dirtySinceMs >= 24 * HOUR_MS) slot.dirtyYieldPenalty = true;
              slot.waterQuality = 100;
              slot.dirtySinceMs = null;
              const baseDirtyMs = Math.max(6, slot.batchHours * 0.6) * HOUR_MS;
              slot.nextDirtyAt = nextT + (usedPurifier ? Math.max(24 * HOUR_MS, baseDirtyMs * 2) : baseDirtyMs);
            }
          }
          if (maxPondHCert >= 3 && slot.status === 'mature') {
            const res = harvestPondSlotInternal(state, poolId, slot, nextT, 'keep', bestPondHarvester);
            if (res && res.prevAuto && maxPondHCert >= 4) {
              pondAutoRestockList.push({ poolId, slot, fishId: res.fishId, baitId: res.prevBaitId });
            }
          }
        }
      }
    }

    // 2c. 加工自动收取与依赖拉起
    for (const pet of activeStationPets) {
      if (pet.stationRole?.area !== 'processing') continue;
      const cCert = pet.certs?.cooking || 0;
      if (cCert >= 2) {
        for (const [lineKey, line] of Object.entries(state.processing)) {
          const doneTasks = line.tasks.filter((t) => t.status === 'done');
          for (const t of doneTasks) {
            collectProcessingJob(state, lineKey, t, nextT);
          }
        }
      }
    }
    if (hasWaitingProcessingTasks(state)) {
      promoteWaitingProcessingTasks(state, nextT);
    }

    // 2d. 厨房固定灶台分配（高级 1 口，大师 2 口）
    const kitchenAssignments = getStationedKitchenAssignments(state, activeStationPets);
    for (let pass = 0; pass < state.restaurant.stoves.length; pass++) {
      let servedAny = false;
      for (const { pet, stoves: assignedStoves } of kitchenAssignments) {
        for (const stove of assignedStoves) {
          if (stove.status === 'ready') {
            const sr = tryServeStoveToShowcase(state, stove, nextT);
            if (sr.ok) {
              briefCtx.completedItems.push(`${pet.name} 自动端出「${sr.recipeName}」`);
              servedAny = true;
            }
          }
        }
      }
      if (!servedAny) break;
    }

    // --- (3) 自动补充 ---
    for (const a of state.animals) {
      if (a.removed) continue;
      if (a.fedUntilMs <= nextT) {
        tryFeedAnimalAtTime(state, a, nextT, briefCtx, { ranchPets: ranchPetsStep1 });
        if (a.fedUntilMs <= nextT && !a.hungrySinceMs) {
          a.hungrySinceMs = a.fedUntilMs;
          a.produceRemainingMs = Math.max(1, a.nextProduceAt - nextT);
        }
      }
    }

    // --- (4) 恢复生产 ---
    for (const item of farmAutoReplantList) {
      const crop = CROPS[item.cropId];
      const keepMin = crop?.rare ? 1 : 0;
      if (getAvailableInventory(state, `seed_${item.cropId}`) > keepMin) {
        const useAntiBug = Boolean(item.pet?.talents?.includes('leaf_bug_sense'));
        plantPlotInternal(state, item.plot, item.cropId, item.batchHours, null, useAntiBug, true, nextT, item.pet);
      }
    }
    for (const item of pondAutoRestockList) {
      const aq = AQUATICS[item.fishId];
      if (!aq) continue;
      const keepMin = aq.rare ? 1 : 0;
      const fryId = `fry_${item.fishId}`;
      const baitNeed = Math.max(1, Math.round(aq.hours / 6));
      if (getAvailableInventory(state, fryId) > keepMin && getAvailableInventory(state, item.baitId) >= baitNeed) {
        const fryRes = consumeInventory(state, fryId, 1, 'normal', false);
        const baitRes = fryRes.ok ? consumeInventory(state, item.baitId, baitNeed, 'normal', false) : { ok: false };
        if (fryRes.ok && baitRes.ok) {
          item.slot.status = 'growing';
          item.slot.fishId = aq.id;
          item.slot.baitId = item.baitId;
          item.slot.batchHours = aq.hours;
          item.slot.startedAt = nextT;
          item.slot.grownMs = 0;
          item.slot.readyAt = nextT + aq.hours * HOUR_MS;
          item.slot.spoilAt = 0;
          item.slot.waterQuality = 100;
          item.slot.dirtySinceMs = null;
          item.slot.dirtyYieldPenalty = false;
          item.slot.nextDirtyAt = nextT + Math.max(6, aq.hours * 0.6) * HOUR_MS;
          item.slot.eventTriggered = null;
          item.slot.autoRepeat = true;
        } else {
          if (fryRes.ok) refundConsumedLog(state, [{ id: fryId, consumed: fryRes.consumed }]);
          if (baitRes.ok) refundConsumedLog(state, [{ id: item.baitId, consumed: baitRes.consumed }]);
        }
      }
    }

    // --- (5) 判定逾期损失（严格晚于保护动作） ---
    for (const plot of state.plots) {
      if (plot.status === 'mature' && plot.witherAt <= nextT) {
        plot.status = 'withered';
        briefCtx.hazards.push(`土地 #${plot.id + 1} 成熟超时枯萎`);
      }
    }
    for (const a of state.animals) {
      if (!a.removed && a.hungrySinceMs && a.hungrySinceMs + 24 * HOUR_MS <= nextT) {
        a.removed = true;
        briefCtx.hazards.push(`${a.name}（${ANIMALS[a.speciesId]?.name}）断粮超 24 小时已离场`);
      }
    }
    state.animals = state.animals.filter((a) => !a.removed);

    for (const [poolId, pool] of Object.entries(state.ponds)) {
      if (!pool.unlocked) continue;
      for (const slot of pool.slots) {
        if ((slot.status === 'mature' && slot.spoilAt <= nextT) || (slot.status === 'growing' && slot.dirtySinceMs && slot.dirtySinceMs + 48 * HOUR_MS <= nextT)) {
          slot.status = 'spoiled';
          briefCtx.hazards.push(`${POND_POOLS[poolId].name} #${slot.id + 1} 逾期报废`);
        }
      }
    }
    for (const stove of state.restaurant.stoves) {
      if (stove.status === 'ready' && stove.burnAt <= nextT) {
        stove.status = 'burned';
        briefCtx.hazards.push(`灶台 ${stove.id + 1} 出锅超时糊锅`);
      }
    }

    curT = nextT;
  }

  // 触及安全步数上限时只提交实际推进到的 curT，绝不跳标未处理时间
  state.lastSettledAt = curT;
  if (curT < targetMs) {
    state.settlementIncomplete = true;
  } else {
    delete state.settlementIncomplete;
  }

  const hasBriefContent = briefCtx.restaurantSold > 0
    || briefCtx.jobWages > 0
    || briefCtx.autoBuySpent > 0
    || briefCtx.completedItems.length > 0
    || briefCtx.hazards.length > 0;

  if (makeBrief && hasBriefContent) {
    const prev = state.pendingBrief;
    if (prev && typeof prev === 'object') {
      const fromMs = Math.min(prev.fromMs ?? startMs, startMs);
      const toMs = Math.max(prev.toMs ?? curT, curT);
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
        hazards: briefCtx.hazards.slice(-12),
      };
    }
  }

  return state;
}

/** 破产防死档条件检查 */
export function isEmergencySeedEligible(state) {
  const minSeedCost = CROPS.cabbage.seedBuyPrice;
  if (state.gold >= minSeedCost) return false;
  // 仓库是否有可用种子
  for (const crop of Object.values(CROPS)) {
    if (getTotalInventory(state, `seed_${crop.id}`) > 0) return false;
  }
  // 是否有可出售普通物资
  for (const [id, item] of Object.entries(ITEMS)) {
    if (!item.rare && (item.sellPrice || 0) > 0 && getTotalInventory(state, id) > 0) return false;
  }
  // 是否有进行中生产
  if (state.plots.some((p) => p.status === 'growing' || p.status === 'mature')) return false;
  if (state.restaurant.stoves.some((s) => s.status === 'cooking' || s.status === 'ready')) return false;
  if (state.restaurant.showcase.slots.length > 0) return false;
  if (state.pets.some((p) => p.status === 'working' || p.status === 'expedition')) return false;
  return true;
}

/** 计算咪芽打工加成工资（证书+性格+天赋+熟练度+家具加法封顶 40%） */
export function computeJobWage(state, pet, jobId, hours) {
  const job = TOWN_JOBS[jobId];
  if (!job) return { ok: false, reason: '未知职业' };
  if (pet.stage === 'sprout') return { ok: false, reason: '幼芽期尚不能外出打工' };

  // 证书检查
  let certTier = 0;
  if (job.reqBranch === 'dual_3') {
    const qualifiedBranches = Object.values(pet.certs || {}).filter((t) => t >= 3);
    if (qualifiedBranches.length < 2) return { ok: false, reason: '需要两个不同专业达到高级证' };
    certTier = Math.min(...qualifiedBranches);
  } else {
    certTier = pet.certs?.[job.reqBranch] || 0;
    if (certTier < job.reqTier) return { ok: false, reason: `需要对应专业 ${ACADEMY_TIERS[job.reqTier - 1]?.name}证` };
  }

  const basePay = job.pay[hours];
  if (!basePay) return { ok: false, reason: '无效班次时长' };

  const certBonus = certTier > 0 ? (ACADEMY_TIERS[certTier - 1]?.payBonus || 0) : 0;
  const persBonus = job.goodPersonalities.includes(pet.personality) ? 0.05 : 0;
  const talentBonus = job.goodTalents.some((t) => (pet.talents || []).includes(t)) ? 0.05 : 0;
  const profHours = getPetJobHours(pet, jobId);
  const profBonus = getJobProficiencyTier(profHours).payBonus;
  const furEffects = getManorFurnitureEffects(state);
  const furBonus = furEffects.jobPayBonus || 0;

  const totalBonus = Math.min(0.40, certBonus + persBonus + talentBonus + profBonus + furBonus);
  const wage = Math.round(basePay * (1 + totalBonus));
  return { ok: true, basePay, totalBonus, wage };
}

/** 统一分发游戏指令 */
export function dispatchCatnestCommand(inputState, command, nowMs = Date.now()) {
  if (!command || typeof command.type !== 'string') {
    return { state: cloneState(inputState), ok: false, reason: '无效指令' };
  }

  const preEggIds = command.type === 'hatch_egg'
    ? new Set((inputState.petEggs || []).map((e) => e.uid))
    : null;
  const prePetsLen = command.type === 'hatch_egg' ? (inputState.pets || []).length : 0;

  const state = advanceCatnestTime(inputState, nowMs);
  const t = state.lastSettledAt;
  const fail = (reason) => ({ state, ok: false, reason });
  const succeed = (message, extra = {}) => {
    if (command.type !== 'queue_material_tree' && hasWaitingProcessingTasks(state)) {
      promoteWaitingProcessingTasks(state, t);
    }
    return { state, ok: true, message, ...extra };
  };

  switch (command.type) {
    // ------------------------------------------------------------------ 菜园
    case 'plant_crop': {
      const plot = state.plots.find((p) => p.id === command.plotId);
      if (!plot) return fail('地块不存在');
      const res = plantPlotInternal(
        state,
        plot,
        command.cropId,
        Number(command.batchHours) || 0,
        command.fertilizerId || null,
        Boolean(command.antiBug),
        Boolean(command.autoRepeat),
        t
      );
      if (!res.ok) return fail(res.reason);
      return succeed(`已播下${CROPS[command.cropId].name}`);
    }

    case 'water_plot': {
      const plot = state.plots.find((p) => p.id === command.plotId);
      if (!plot || plot.status !== 'growing') return fail('无需浇水');
      plot.waterLevel = 1;
      plot.nextWaterDryAt = t + Math.max(4, plot.batchHours * 0.5) * HOUR_MS;
      return succeed('已浇水');
    }

    case 'water_all_plots': {
      let count = 0;
      for (const plot of state.plots) {
        if (plot.status === 'growing' && plot.waterLevel <= 0) {
          plot.waterLevel = 1;
          plot.nextWaterDryAt = t + Math.max(4, plot.batchHours * 0.5) * HOUR_MS;
          count += 1;
        }
      }
      return succeed(`已浇水 ${count} 块地`);
    }

    case 'debug_plot': {
      const plot = state.plots.find((p) => p.id === command.plotId);
      if (!plot || !plot.hasBug) return fail('当前无虫害');
      plot.hasBug = false;
      plot.bugAt = 0;
      addInventory(state, 'live_bug', 1, 'normal');
      return succeed('已除虫并获得活虫 ×1');
    }

    case 'debug_all_plots': {
      let bugs = 0;
      for (const plot of state.plots) {
        if (plot.hasBug) {
          plot.hasBug = false;
          plot.bugAt = 0;
          bugs += 1;
        }
      }
      if (bugs > 0) addInventory(state, 'live_bug', bugs, 'normal');
      return succeed(`除虫获得活虫 ×${bugs}`);
    }

    case 'harvest_plot': {
      const plot = state.plots.find((p) => p.id === command.plotId);
      if (!plot || plot.status !== 'mature') return fail('尚未成熟');
      const res = harvestPlotInternal(state, plot, t);
      if (command.replant && res) {
        plantPlotInternal(state, plot, res.cropId, res.prevBatchHours, null, false, res.prevAutoRepeat, t);
      }
      return succeed(`收获 ${res.cropName} ×${res.qty}`);
    }

    case 'harvest_all_plots': {
      let count = 0;
      for (const plot of state.plots) {
        if (plot.status === 'mature') {
          const res = harvestPlotInternal(state, plot, t);
          if (res) {
            count += 1;
            if (command.replant) {
              plantPlotInternal(state, plot, res.cropId, res.prevBatchHours, null, false, res.prevAutoRepeat, t);
            }
          }
        }
      }
      return succeed(`已收获 ${count} 块地`);
    }

    case 'clear_withered_plot': {
      const plot = state.plots.find((p) => p.id === command.plotId);
      if (!plot || plot.status !== 'withered') return fail('地块未枯萎');
      resetPlotToEmpty(plot, false);
      addInventory(state, 'basic_compost', 1, 'normal');
      return succeed('已清理枯萎作物，回收基础堆肥 ×1');
    }

    case 'set_plot_auto_repeat': {
      const plot = state.plots.find((p) => p.id === command.plotId);
      if (!plot) return fail('地块不存在');
      plot.autoRepeat = Boolean(command.autoRepeat);
      return succeed('已更新续种设置');
    }

    // ------------------------------------------------------------------ 牧场 & 诱虫箱
    case 'buy_animal': {
      const sp = ANIMALS[command.speciesId];
      if (!sp) return fail('未知动物');
      if (sp.unlockLevel > state.level) return fail(`需要庄园 Lv.${sp.unlockLevel}`);
      if (state.animals.length >= state.ranchCapacity) return fail('牧场栏位已满');
      if (state.gold < sp.buyPrice) return fail('金币不足');

      state.gold -= sp.buyPrice;
      const rng = nextSeeded(state);
      const personality = rng.pick(Object.keys(ANIMAL_PERSONALITIES));
      const isFirstOfSpecies = !state.unlockedSpecies.includes(sp.id);
      if (isFirstOfSpecies) state.unlockedSpecies.push(sp.id);

      // 新购买送 24h 口粮，首次购入新物种送 48h 对应口粮（不设万能饲料）
      const giftHours = isFirstOfSpecies ? 48 : 24;
      const dietDefaultItem = ANIMAL_DIET_ITEMS[sp.diet][0].itemId;
      const giftFeedQty = Math.ceil(giftHours / (ANIMAL_DIET_ITEMS[sp.diet][0].hours || 6));
      if (isFirstOfSpecies) {
        addInventory(state, dietDefaultItem, giftFeedQty, 'normal');
      }

      // 首禽免费赠送诱虫箱
      if (sp.category === 'poultry' && !state.insectBox.unlocked) {
        state.insectBox.unlocked = true;
        state.insectBox.level = 1;
        state.insectBox.lastProducedAt = t;
      }

      const animal = {
        uid: makeUid(state, 'ani'),
        speciesId: sp.id,
        name: (command.name && String(command.name).trim()) || `${sp.name}#${state.animals.length + 1}`,
        personality,
        bornAt: t,
        stage: 'juvenile',
        fedUntilMs: t + 24 * HOUR_MS,
        hungrySinceMs: null,
        cleanliness: 100,
        lastFeedFineBonus: 0,
        pendingProducts: { normal: 0, fine: 0, prime: 0 },
        nextProduceAt: t + Math.max(sp.lifeDays[0] * DAY_MS, sp.cycleHours * HOUR_MS),
        sick: false,
        totalProduced: 0,
      };
      state.animals.push(animal);
      return succeed(`购入 ${animal.name}${isFirstOfSpecies ? `（获赠 48h ${ITEMS[dietDefaultItem].name}）` : ''}`);
    }

    case 'feed_animal': {
      const a = state.animals.find((x) => x.uid === command.animalUid);
      if (!a) return fail('动物不存在');
      const sp = ANIMALS[a.speciesId];
      const opts = ANIMAL_DIET_ITEMS[sp.diet] || [];
      const feedId = command.feedItemId || opts.find((o) => getAvailableInventory(state, o.itemId) > 0)?.itemId;
      if (!feedId) return fail('仓库暂无对应口粮');
      const info = getAnimalFeedHours(a, feedId);
      if (!info) return fail('该物种不吃此饲料');
      const troughHours = FEED_TROUGH_LEVELS[(state.feedTroughLevel || 1) - 1]?.hours || 48;
      if (a.fedUntilMs >= t + troughHours * HOUR_MS) return fail('饲料槽已装满');
      if (!consumeInventory(state, feedId, 1, 'normal', false).ok) return fail('口粮不足或受保护');
      const pers = ANIMAL_PERSONALITIES[a.personality] || {};
      const ranchPets = getStationedRanchPets(state);
      const hasFeedSaver = ranchPets.some((p) => (p.talents || []).includes('feed_saver'));
      const hasHusbandry1 = ranchPets.some((p) => (p.certs?.husbandry || 0) >= 1);
      const saveFactor = (hasFeedSaver ? 1 / 0.92 : 1.0) * (hasHusbandry1 ? 1.10 : 1.0);
      const effHours = (info.hours / (pers.feedFactor || 1.0)) * saveFactor;
      const wasHungry = a.fedUntilMs <= t || a.hungrySinceMs !== null;
      a.fedUntilMs = Math.min(t + troughHours * HOUR_MS, Math.max(t, a.fedUntilMs) + effHours * HOUR_MS);
      a.hungrySinceMs = null;
      a.lastFeedFineBonus = info.fineBonus;
      if (wasHungry && a.nextProduceAt <= t) {
        const rem = (a.produceRemainingMs != null && a.produceRemainingMs > 0)
          ? a.produceRemainingMs
          : sp.cycleHours * HOUR_MS;
        a.nextProduceAt = t + rem;
      }
      a.produceRemainingMs = null;
      return succeed(`已喂食 ${a.name}`);
    }

    case 'feed_all_animals': {
      let fedCount = 0;
      for (const a of state.animals) {
        if (tryFeedAnimalAtTime(state, a, t, null)) fedCount += 1;
      }
      return succeed(`已为 ${fedCount} 只动物补充口粮`);
    }

    case 'clean_animal': {
      const a = state.animals.find((x) => x.uid === command.animalUid);
      if (!a) return fail('动物不存在');
      a.cleanliness = 100;
      a.dirtyCheckAt = 0;
      return succeed(`已清洁 ${a.name}`);
    }

    case 'clean_all_animals': {
      for (const a of state.animals) {
        a.cleanliness = 100;
        a.dirtyCheckAt = 0;
      }
      return succeed('已全部清洁');
    }

    case 'heal_animal': {
      const a = state.animals.find((x) => x.uid === command.animalUid);
      if (!a || !a.sick) return fail('动物当前健康');
      if (getAvailableInventory(state, 'pet_medicine') < 1) return fail('缺少宠物药剂');
      const effects = getManorFurnitureEffects(state, t);
      const savedMed = effects.healSpeedBonus > 0 && nextSeeded(state).chance(effects.healSpeedBonus);
      if (!savedMed && !consumeInventory(state, 'pet_medicine', 1, 'normal', false).ok) return fail('缺少宠物药剂');
      a.sick = false;
      a.sickSinceMs = 0;
      a.sickRecoverAt = 0;
      a.dirtyCheckAt = 0;
      return succeed(`已治愈 ${a.name}${savedMed ? '（小药柜节省了 1 份药剂）' : ''}`);
    }

    case 'collect_animal': {
      const a = state.animals.find((x) => x.uid === command.animalUid);
      if (!a) return fail('动物不存在');
      const sp = ANIMALS[a.speciesId];
      let got = 0;
      for (const q of ['normal', 'fine', 'prime']) {
        const n = a.pendingProducts[q] || 0;
        if (n > 0) {
          addInventory(state, sp.productId, n, q);
          a.pendingProducts[q] = 0;
          got += n;
        }
      }
      if (got === 0) return fail('暂无可收产物');
      return succeed(`收取 ${ITEMS[sp.productId].name} ×${got}`);
    }

    case 'collect_all_animals': {
      let total = 0;
      for (const a of state.animals) {
        const sp = ANIMALS[a.speciesId];
        for (const q of ['normal', 'fine', 'prime']) {
          const n = a.pendingProducts[q] || 0;
          if (n > 0) {
            addInventory(state, sp.productId, n, q);
            a.pendingProducts[q] = 0;
            total += n;
          }
        }
      }
      return succeed(`共收取牧场产物 ×${total}`);
    }

    case 'retire_animal': {
      const idx = state.animals.findIndex((x) => x.uid === command.animalUid);
      if (idx < 0) return fail('动物不存在');
      const a = state.animals[idx];
      state.animals.splice(idx, 1);
      addXp(state, 10);
      return succeed(`已将 ${a.name} 送往镇上牧场安置`);
    }

    case 'update_feed_rule':
    case 'set_animal_feed_rule': {
      if (!ANIMALS[command.speciesId]) return fail('未知物种');
      const todayKey = getDayKey(t);
      const prevRule = state.animalFeedRules[command.speciesId];
      const prevSpent = prevRule?.dailySpentDay === todayKey ? (prevRule.dailySpent || 0) : 0;
      const rawMax = command.rule?.maxDailySpend;
      const rawMin = command.rule?.minReserveGold;
      const maxDailySpend = (rawMax !== '' && rawMax !== null && rawMax !== undefined && Number.isFinite(Number(rawMax)))
        ? Math.min(MAX_GOLD_INPUT, Math.max(0, Math.floor(Number(rawMax))))
        : 200;
      const minReserveGold = (rawMin !== '' && rawMin !== null && rawMin !== undefined && Number.isFinite(Number(rawMin)))
        ? Math.min(MAX_GOLD_INPUT, Math.max(0, Math.floor(Number(rawMin))))
        : 100;
      state.animalFeedRules[command.speciesId] = {
        preferInventory: Boolean(command.rule?.preferInventory ?? true),
        allowSubstitute: Boolean(command.rule?.allowSubstitute ?? true),
        autoBuy: Boolean(command.rule?.autoBuy ?? false),
        maxDailySpend,
        minReserveGold,
        dailySpent: prevSpent,
        dailySpentDay: todayKey,
      };
      return succeed('已保存自动补粮规则');
    }

    case 'collect_insect_box': {
      if (!state.insectBox.unlocked) return fail('尚未解锁诱虫箱');
      const n = state.insectBox.count || 0;
      if (n <= 0) return fail('诱虫箱暂无活虫');
      addInventory(state, 'live_bug', n, 'normal');
      state.insectBox.count = 0;
      return succeed(`收取活虫 ×${n}`);
    }

    case 'upgrade_insect_box': {
      if (!state.insectBox.unlocked) return fail('尚未解锁诱虫箱');
      const nextLv = (state.insectBox.level || 1) + 1;
      const cfg = INSECT_BOX_LEVELS[nextLv - 1];
      if (!cfg) return fail('诱虫箱已满级');
      if (state.gold < cfg.upgradeCost) return fail('金币不足');
      state.gold -= cfg.upgradeCost;
      state.insectBox.level = nextLv;
      return succeed(`已升级为 ${cfg.name}`);
    }

    case 'upgrade_feed_trough': {
      const nextLv = (state.feedTroughLevel || 1) + 1;
      const cfg = FEED_TROUGH_LEVELS[nextLv - 1];
      if (!cfg) return fail('饲料槽已满级');
      if (state.gold < cfg.upgradeCost) return fail('金币不足');
      state.gold -= cfg.upgradeCost;
      state.feedTroughLevel = nextLv;
      return succeed(`已升级为 ${cfg.name}（${cfg.hours}h）`);
    }

    // ------------------------------------------------------------------ 鱼塘
    case 'unlock_pond_pool': {
      const poolDef = POND_POOLS[command.poolId];
      const pool = state.ponds[command.poolId];
      if (!poolDef || !pool) return fail('未知鱼塘');
      if (pool.unlocked) return fail('已解锁');
      if (state.level < poolDef.unlockLevel) return fail(`需要庄园 Lv.${poolDef.unlockLevel}`);
      if (state.gold < poolDef.unlockCost) return fail('金币不足');
      state.gold -= poolDef.unlockCost;
      pool.unlocked = true;
      return succeed(`已开放 ${poolDef.name}`);
    }

    case 'expand_pond_slot': {
      const poolDef = POND_POOLS[command.poolId];
      const pool = state.ponds[command.poolId];
      if (!poolDef || !pool || !pool.unlocked) return fail('请先解锁该鱼塘');
      if (pool.maxSlots >= poolDef.maxSlots) return fail('养殖位已满');
      const cost = poolDef.slotCosts[pool.maxSlots];
      if (state.gold < cost) return fail('金币不足');
      state.gold -= cost;
      const newId = pool.slots.length;
      pool.maxSlots += 1;
      pool.slots.push({ id: newId, status: 'empty', fishId: null, baitId: null, batchHours: 0, startedAt: 0, grownMs: 0, readyAt: 0, spoilAt: 0, waterQuality: 100, dirtySinceMs: null, nextDirtyAt: 0, eventTriggered: null, autoRepeat: false });
      return succeed(`${poolDef.name} 扩建至 ${pool.maxSlots} 位`);
    }

    case 'stock_pond': {
      const pool = state.ponds[command.poolId];
      if (!pool || !pool.unlocked) return fail('鱼塘未开放');
      const slot = pool.slots.find((s) => s.id === command.slotId);
      if (!slot || slot.status !== 'empty') return fail('养殖位非空闲');
      const aq = AQUATICS[command.fishId];
      if (!aq || aq.pool !== command.poolId) return fail('池型不匹配');
      if (aq.unlockLevel > state.level) return fail(`需要庄园 Lv.${aq.unlockLevel}`);
      const baitId = command.baitId;
      if (!aq.acceptBaits.includes(baitId)) return fail('鱼饵食性不匹配');

      const fryId = `fry_${aq.id}`;
      const baitNeed = Math.max(1, Math.round(aq.hours / 6));
      if (getAvailableInventory(state, fryId) < 1) return fail(`${aq.name}苗不足或受保护`);
      if (getAvailableInventory(state, baitId) < baitNeed) return fail(`${BAITS[baitId].name}不足（需 ${baitNeed} 份）`);

      const fryRes = consumeInventory(state, fryId, 1, 'normal', false);
      const baitRes = fryRes.ok ? consumeInventory(state, baitId, baitNeed, 'normal', false) : { ok: false };
      if (!fryRes.ok || !baitRes.ok) {
        if (fryRes.ok) refundConsumedLog(state, [{ id: fryId, consumed: fryRes.consumed }]);
        if (baitRes.ok) refundConsumedLog(state, [{ id: baitId, consumed: baitRes.consumed }]);
        return fail('鱼苗或鱼饵扣除失败');
      }

      const hasPondHelper1 = (state.pets || []).some(
        (p) => p.status === 'station' && !p.sick && p.stamina > 5 && (p.stationRole?.area === 'pond' || p.stationRole?.area === 'ranch') && (p.certs?.husbandry || 0) >= 1
      );
      const dirtyBonus = hasPondHelper1 ? 1.15 : 1.0;

      slot.status = 'growing';
      slot.fishId = aq.id;
      slot.baitId = baitId;
      slot.batchHours = aq.hours;
      slot.startedAt = t;
      slot.grownMs = 0;
      slot.readyAt = t + aq.hours * HOUR_MS;
      slot.spoilAt = 0;
      slot.waterQuality = 100;
      slot.dirtySinceMs = null;
      slot.dirtyYieldPenalty = false;
      slot.nextDirtyAt = t + Math.round(Math.max(6, aq.hours * 0.6) * HOUR_MS * dirtyBonus);
      slot.eventTriggered = null;
      slot.autoRepeat = Boolean(command.autoRepeat);
      return succeed(`已投放 ${aq.name}苗`);
    }

    case 'clean_pond': {
      const pool = state.ponds[command.poolId];
      const slot = pool?.slots.find((s) => s.id === command.slotId);
      if (!slot || slot.status !== 'growing') return fail('当前状态无需清塘');
      const wasDirty = slot.dirtySinceMs !== null;
      if (!wasDirty && !command.usePurifier) {
        return fail('当前水质良好，无需免费清塘（可使用净水剂提前保养）');
      }
      if (command.usePurifier) {
        if (!consumeInventory(state, 'water_purifier', 1, 'normal', false).ok) return fail('缺少净水剂或已受保护');
      }
      if (wasDirty && t - slot.dirtySinceMs >= 24 * HOUR_MS) {
        slot.dirtyYieldPenalty = true;
      }
      slot.waterQuality = 100;
      slot.dirtySinceMs = null;
      const baseDirtyMs = Math.max(6, slot.batchHours * 0.6) * HOUR_MS;
      const dirtyIntervalMs = command.usePurifier ? Math.max(24 * HOUR_MS, baseDirtyMs * 2) : baseDirtyMs;
      slot.nextDirtyAt = t + dirtyIntervalMs;

      let weedQty = 0;
      if (wasDirty) {
        weedQty = 1 + getMapPermBonuses(state).pondWeedExtra;
        addInventory(state, 'waterweed', weedQty, 'normal');
      }
      return succeed(
        wasDirty
          ? `已清塘换水，获得水草 ×${weedQty}${command.usePurifier ? '（净水剂已延长保质周期）' : ''}`
          : '已使用净水剂提前保养，延长下次变脏周期'
      );
    }

    case 'harvest_pond': {
      const pool = state.ponds[command.poolId];
      const slot = pool?.slots.find((s) => s.id === command.slotId);
      if (!slot || slot.status !== 'mature') return fail('尚未成熟');
      const res = harvestPondSlotInternal(state, command.poolId, slot, t, command.claimKingMode || 'keep');
      return succeed(`收获 ${res.fishName} ×${res.qty}${res.fishKingRecord ? `（${res.fishKingRecord.title}！）` : ''}`, { fishKing: res.fishKingRecord });
    }

    case 'harvest_all_ponds': {
      let count = 0;
      for (const [poolId, pool] of Object.entries(state.ponds)) {
        if (!pool.unlocked) continue;
        for (const slot of pool.slots) {
          if (slot.status === 'mature') {
            harvestPondSlotInternal(state, poolId, slot, t, 'keep');
            count += 1;
          }
        }
      }
      return succeed(`已收取 ${count} 处水产`);
    }

    case 'clear_spoiled_pond': {
      const pool = state.ponds[command.poolId];
      const slot = pool?.slots.find((s) => s.id === command.slotId);
      if (!slot || slot.status !== 'spoiled') return fail('该养殖位未报废');
      slot.status = 'empty';
      slot.fishId = null;
      slot.spoilAt = 0;
      slot.dirtySinceMs = null;
      slot.dirtyYieldPenalty = false;
      return succeed('已清理鱼塘');
    }

    // ------------------------------------------------------------------ 加工与手作
    case 'start_processing': {
      const g = PROCESSED_GOODS[command.recipeId];
      if (!g) return fail('未知加工配方');
      if (g.unlockLevel > state.level) return fail(`需要庄园 Lv.${g.unlockLevel}`);
      const line = state.processing[g.line];
      if (line.tasks.length >= MAX_PROCESSING_QUEUE) {
        return fail(`该加工线队列已达上限（${MAX_PROCESSING_QUEUE} 项）`);
      }
      const qty = Math.max(1, Math.min(20, Math.floor(Number(command.qty) || 1)));
      const prefQ = command.useQuality === 'prime' || command.useQuality === 'fine' ? command.useQuality : 'normal';

      // 先校验与扣除
      const consumedLog = [];
      let totalWeight = 0;
      let totalIngCount = 0;
      for (const ing of g.ingredients) {
        const res = consumeInventory(state, ing.id, ing.qty * qty, prefQ, false);
        if (!res.ok) {
          refundConsumedLog(state, consumedLog);
          return fail(`${ITEMS[ing.id]?.name || ing.id} 不足`);
        }
        consumedLog.push({ id: ing.id, consumed: res.consumed });
        totalWeight += res.qualityWeightSum;
        totalIngCount += ing.qty * qty;
      }

      const avgWeight = totalIngCount > 0 ? totalWeight / totalIngCount : 0;
      const outputs = buildProcessedOutputs(state, g, qty, avgWeight);

      const task = {
        uid: makeUid(state, 'proc'),
        recipeId: g.id,
        name: g.name,
        qty,
        useQuality: prefQ,
        durationMs: getProcessingDurationMs(state, g.hours, qty),
        startedAt: 0,
        finishAt: 0,
        status: 'queued',
        consumedInputs: flattenConsumedLog(consumedLog),
        outputs,
      };
      line.tasks.push(task);
      pumpProcessingLine(state, g.line, t);
      return succeed(`已排入加工「${g.name} ×${qty}」`);
    }

    case 'craft_feed_or_bait': {
      const r = FEED_AND_BAIT_RECIPES[command.recipeId];
      if (!r) return fail('未知饲料/鱼饵配方');
      if (r.unlockLevel > state.level) return fail(`需要庄园 Lv.${r.unlockLevel}`);
      const qty = Math.max(1, Math.min(20, Math.floor(Number(command.qty) || 1)));
      const consumedLog = [];
      for (const ing of r.ingredients) {
        const res = consumeInventory(state, ing.id, ing.qty * qty, 'normal', false);
        if (!res.ok) {
          refundConsumedLog(state, consumedLog);
          return fail(`${ITEMS[ing.id]?.name || ing.id} 不足`);
        }
        consumedLog.push({ id: ing.id, consumed: res.consumed });
      }
      const perm = getMapPermBonuses(state);
      const extraCompost = r.outputId === 'basic_compost' ? perm.compostExtra * qty : 0;
      addInventory(state, r.outputId, r.outputQty * qty + extraCompost, 'normal');
      for (const ex of r.extraOutputs || []) {
        addInventory(state, ex.id, ex.qty * qty, 'normal');
      }
      addXp(state, qty * 2);
      return succeed(`制成 ${ITEMS[r.outputId].name} ×${r.outputQty * qty + extraCompost}`);
    }

    case 'craft_equipment': {
      const eq = EXPEDITION_EQUIPMENT[command.equipmentId];
      if (!eq) return fail('未知探险装备');
      if (eq.unlockLevel > state.level) return fail(`需要庄园 Lv.${eq.unlockLevel}`);
      if (state.processing.craft.tasks.length >= MAX_PROCESSING_QUEUE) {
        return fail(`织造工坊队列已达上限（${MAX_PROCESSING_QUEUE} 项）`);
      }
      const consumedLog = [];
      for (const ing of eq.ingredients) {
        const res = consumeInventory(state, ing.id, ing.qty, 'normal', false);
        if (!res.ok) {
          refundConsumedLog(state, consumedLog);
          return fail(`${ITEMS[ing.id]?.name} 不足`);
        }
        consumedLog.push({ id: ing.id, consumed: res.consumed });
      }
      const task = {
        uid: makeUid(state, 'proc'),
        recipeId: eq.id,
        name: eq.name,
        qty: 1,
        durationMs: getProcessingDurationMs(state, eq.hours, 1),
        startedAt: 0,
        finishAt: 0,
        status: 'queued',
        consumedInputs: flattenConsumedLog(consumedLog),
        outputs: [{ id: eq.id, qty: 1, quality: 'normal' }],
      };
      state.processing.craft.tasks.push(task);
      pumpProcessingLine(state, 'craft', t);
      return succeed(`已排入织造「${eq.name}」`);
    }

    case 'craft_cloth_care': {
      const cc = CLOTH_CARE_ITEMS[command.itemId];
      if (!cc) return fail('未知布品');
      if (cc.unlockLevel > state.level) return fail(`需要庄园 Lv.${cc.unlockLevel}`);
      const consumedLog = [];
      for (const ing of cc.ingredients) {
        const res = consumeInventory(state, ing.id, ing.qty, 'normal', false);
        if (!res.ok) {
          refundConsumedLog(state, consumedLog);
          return fail(`${ITEMS[ing.id]?.name} 不足`);
        }
        consumedLog.push({ id: ing.id, consumed: res.consumed });
      }
      addInventory(state, cc.id, 1, 'normal');
      return succeed(`制成 ${cc.name}`);
    }

    case 'use_cloth_care': {
      const cc = CLOTH_CARE_ITEMS[command.itemId];
      if (!cc) return fail('未知布品');
      if (!consumeInventory(state, cc.id, 1, 'normal', false).ok) return fail(`${cc.name}不足`);
      const dur = cc.durationHours * HOUR_MS;
      if (cc.id === 'soft_bedding') state.clothCare.beddingUntilMs = t + dur;
      else state.clothCare.cushionUntilMs = t + dur;
      return succeed(`已启用 72h ${cc.name}`);
    }

    case 'collect_processing': {
      let collected = 0;
      for (const [lineKey, line] of Object.entries(state.processing)) {
        if (command.line && command.line !== lineKey) continue;
        const doneTasks = line.tasks.filter((task) => task.status === 'done' && (!command.taskUid || command.taskUid === task.uid));
        for (const task of doneTasks) {
          collected += collectProcessingJob(state, lineKey, task, t);
        }
      }
      return succeed(`收取加工产物 ×${collected}`);
    }

    case 'cancel_processing': {
      for (const [lineKey, line] of Object.entries(state.processing)) {
        const idx = line.tasks.findIndex((tk) => tk.uid === command.taskUid);
        if (idx < 0) continue;
        const tk = line.tasks[idx];
        if (tk.status !== 'waiting_deps' && tk.status !== 'queued') {
          return fail('仅可取消等待原料或尚未开始的任务');
        }
        if (tk.status === 'queued') {
          if (Array.isArray(tk.consumedInputs) && tk.consumedInputs.length > 0) {
            for (const ci of tk.consumedInputs) {
              addInventory(state, ci.itemId, ci.qty, ci.quality);
            }
          } else {
            const g = PROCESSED_GOODS[tk.recipeId];
            if (g) {
              for (const ing of g.ingredients) addInventory(state, ing.id, ing.qty * tk.qty, 'normal');
            } else if (EXPEDITION_EQUIPMENT[tk.recipeId]) {
              for (const ing of EXPEDITION_EQUIPMENT[tk.recipeId].ingredients) addInventory(state, ing.id, ing.qty, 'normal');
            }
          }
        }
        line.tasks.splice(idx, 1);
        pumpProcessingLine(state, lineKey, t);
        return succeed(`已取消「${tk.name}」`);
      }
      return fail('未找到该加工任务');
    }

    case 'queue_material_tree': {
      const tree = computeRecipeMaterialTree(state, command.recipeId, command.batches || 1);
      if (!tree) return fail('未知菜谱');
      const steps = tree.topoSteps || [...tree.stepBreakdown].reverse();
      if (steps.length === 0) return fail('当前无需前置加工');

      let queuedNow = 0;
      let queuedWaiting = 0;
      for (const step of steps) {
        const g = PROCESSED_GOODS[step.itemId];
        if (!g) continue;
        const line = state.processing[g.line];
        if (!line || line.tasks.length >= MAX_PROCESSING_QUEUE) continue;
        if (g.unlockLevel > state.level) continue;

        const qty = Math.max(1, Math.min(20, step.craftsNeeded));
        const consumedLog = [];
        let totalWeight = 0;
        let totalIngCount = 0;
        const missingDeps = [];

        for (const ing of g.ingredients) {
          const need = ing.qty * qty;
          const avail = getAvailableInventory(state, ing.id);
          if (avail < need) missingDeps.push({ id: ing.id, need: need - avail });
        }

        let startedNow = false;
        if (missingDeps.length === 0) {
          let ok = true;
          for (const ing of g.ingredients) {
            const res = consumeInventory(state, ing.id, ing.qty * qty, 'normal', false);
            if (!res.ok) {
              refundConsumedLog(state, consumedLog);
              ok = false;
              break;
            }
            consumedLog.push({ id: ing.id, consumed: res.consumed });
            totalWeight += res.qualityWeightSum;
            totalIngCount += ing.qty * qty;
          }
          if (ok) {
            const avgWeight = totalIngCount > 0 ? totalWeight / totalIngCount : 0;
            line.tasks.push({
              uid: makeUid(state, 'proc'),
              recipeId: g.id,
              name: g.name,
              qty,
              useQuality: 'normal',
              durationMs: getProcessingDurationMs(state, g.hours, qty),
              startedAt: 0,
              finishAt: 0,
              status: 'queued',
              consumedInputs: flattenConsumedLog(consumedLog),
              outputs: buildProcessedOutputs(state, g, qty, avgWeight),
            });
            pumpProcessingLine(state, g.line, t);
            queuedNow += 1;
            startedNow = true;
          }
        }

        if (!startedNow) {
          const baseOut = [{ id: g.id, qty: g.outputQty * qty, quality: 'normal' }];
          for (const bp of g.byproducts || []) baseOut.push({ id: bp.id, qty: bp.qty * qty, quality: 'normal' });
          line.tasks.push({
            uid: makeUid(state, 'proc'),
            recipeId: g.id,
            name: g.name,
            qty,
            useQuality: 'normal',
            durationMs: getProcessingDurationMs(state, g.hours, qty),
            startedAt: 0,
            finishAt: 0,
            status: 'waiting_deps',
            missingDeps: missingDeps.length > 0 ? missingDeps : g.ingredients.map((i) => ({ id: i.id, need: i.qty * qty })),
            outputs: baseOut,
          });
          queuedWaiting += 1;
        }
      }

      const totalQueued = queuedNow + queuedWaiting;
      if (totalQueued === 0) return fail('加工队列已满或未解锁对应加工项');
      return succeed(`已排入 ${totalQueued} 项前置加工（立即排产 ${queuedNow} 项，等待原料 ${queuedWaiting} 项）`, { tree, queuedNow, queuedWaiting });
    }

    // ------------------------------------------------------------------ 餐厅
    case 'cook_dish': {
      const stove = state.restaurant.stoves.find((s) => s.id === command.stoveId);
      if (!stove || stove.status !== 'idle') return fail('灶台非空闲');
      const rec = RECIPES[command.recipeId];
      if (!rec) return fail('未知菜谱');
      if (rec.unlockLevel > state.level) return fail(`需要庄园 Lv.${rec.unlockLevel}`);

      // 检查珍稀食材首次发现与宴席残页
      for (const reqD of rec.requiresDiscovery || []) {
        const foundCrop = state.expeditions.permanentDiscoveries.crops.includes(reqD);
        const foundFish = state.expeditions.permanentDiscoveries.fish.includes(reqD);
        if (!foundCrop && !foundFish) return fail(`尚未通过探险发现「${ITEMS[reqD]?.name || reqD}」`);
      }
      for (const sId of rec.shardsRequired || []) {
        if (!state.expeditions.permanentDiscoveries.shards.includes(sId)) return fail('尚未集齐该宴席全部探险残页');
      }

      const mastery = state.restaurant.recipeMastery[rec.id] || { xp: 0, cookedCount: 0, soldCount: 0, nameplateBought: false };
      const tier = getMasteryTier(mastery.xp);
      const batches = tier.batchUnlock ? Math.max(1, Math.min(4, Math.floor(Number(command.batches) || 1))) : 1;
      const prefQ = command.quality === 'prime' || command.quality === 'fine' ? command.quality : 'normal';

      const consumedLog = [];
      let totalWeight = 0;
      let totalIngs = 0;
      for (const ing of rec.ingredients) {
        const res = consumeInventory(state, ing.id, ing.qty * batches, prefQ, false);
        if (!res.ok) {
          refundConsumedLog(state, consumedLog);
          return fail(`${ITEMS[ing.id]?.name || ing.id} 不足`);
        }
        consumedLog.push({ id: ing.id, consumed: res.consumed });
        totalWeight += res.qualityWeightSum;
        totalIngs += ing.qty * batches;
      }

      // 精打细算天赋：批量烹饪（>=2锅）有概率省下 1 份辅料
      const hasThriftyCook = getStationedKitchenPets(state).some((p) => (p.talents || []).includes('thrifty_cook'));
      if (hasThriftyCook && batches >= 2) {
        const eligible = rec.ingredients.filter((ing) => ing.qty * batches >= 2);
        if (eligible.length > 0 && nextSeeded(state).chance(0.25)) {
          const savedIng = eligible[eligible.length - 1];
          addInventory(state, savedIng.id, 1, 'normal');
        }
      }

      const durMs = rec.hours * batches * HOUR_MS;
      stove.status = 'cooking';
      stove.recipeId = rec.id;
      stove.batches = batches;
      stove.startedAt = t;
      stove.readyAt = t + durMs;
      stove.burnAt = 0;
      stove.reserveShowcase = Boolean(command.reserveShowcase ?? true);
      stove.qualityScore = totalIngs > 0 ? totalWeight / totalIngs : 0;
      stove.readyQuality = null;
      stove.readyServings = 0;
      stove.readyUnitPrice = 0;
      stove.readyUnitCost = 0;
      stove.readyMasteryXp = 0;
      return succeed(`灶台 ${stove.id + 1} 开始烹制「${rec.name}」`);
    }

    case 'serve_dish': {
      const stove = state.restaurant.stoves.find((s) => s.id === command.stoveId);
      if (!stove) return fail('灶台不存在');
      const sr = tryServeStoveToShowcase(state, stove, t);
      if (!sr.ok) return fail(sr.reason);
      return succeed(`已端出「${sr.recipeName} ×${sr.served}」上架`);
    }

    case 'clear_burned_stove': {
      const stove = state.restaurant.stoves.find((s) => s.id === command.stoveId);
      if (!stove || stove.status !== 'burned') return fail('灶台未糊锅');
      stove.status = 'idle';
      stove.recipeId = null;
      stove.batches = 1;
      stove.startedAt = 0;
      stove.readyAt = 0;
      stove.burnAt = 0;
      stove.qualityScore = 0;
      stove.readyQuality = null;
      stove.readyServings = 0;
      stove.readyUnitPrice = 0;
      stove.readyUnitCost = 0;
      stove.readyMasteryXp = 0;
      addInventory(state, 'basic_compost', 1, 'normal');
      return succeed('已刷净灶台，回收基础堆肥 ×1');
    }

    case 'withdraw_showcase': {
      const idx = Number(command.slotIndex);
      const slot = state.restaurant.showcase.slots[idx];
      if (!slot || slot.count <= 0) return fail('橱窗格为空');
      const qty = Math.min(slot.count, Math.max(1, Math.floor(Number(command.count) || slot.count)));
      const prep = state.restaurant.prepCabinet;
      const curPrepTotal = prep.items.reduce((s, it) => s + it.count, 0);
      if (curPrepTotal + qty > (prep.maxItems || 24)) return fail('备餐柜容量不足');
      slot.count -= qty;
      const match = prep.items.find((it) => it.recipeId === slot.recipeId && it.quality === slot.quality && it.unitPrice === slot.unitPrice);
      if (match) {
        match.count += qty;
      } else {
        prep.items.push({ recipeId: slot.recipeId, quality: slot.quality, count: qty, unitPrice: slot.unitPrice });
      }
      if (slot.count <= 0) state.restaurant.showcase.slots.splice(idx, 1);
      return succeed(`已撤回 ${RECIPES[slot.recipeId]?.name} ×${qty} 至备餐柜`);
    }

    case 'relist_prep': {
      const idx = Number(command.index);
      const item = state.restaurant.prepCabinet.items[idx];
      if (!item) return fail('备餐柜无此料理');
      const sim = simulatePlaceServings(state, item.recipeId, item.quality || 'normal', item.count, null, item.unitPrice);
      if (sim.showcaseSpace <= 0) return fail('橱窗格位已满或已为预留灶台保留');
      const moveCount = Math.min(item.count, sim.showcaseSpace);
      const unitCost = computeRecipePricing(item.recipeId).unitCost;
      commitPlaceServings(state, item.recipeId, item.quality || 'normal', moveCount, item.unitPrice, unitCost, t, null);
      item.count -= moveCount;
      if (item.count <= 0) state.restaurant.prepCabinet.items.splice(idx, 1);
      return succeed(moveCount < (moveCount + item.count) ? `已部分上架 ×${moveCount}，其余保留备餐柜` : '已重新上架');
    }

    case 'discard_prep': {
      const idx = Number(command.index);
      const item = state.restaurant.prepCabinet.items[idx];
      if (!item) return fail('备餐柜无此料理');
      const gain = Math.max(1, Math.round(item.unitPrice * item.count * 0.5));
      state.gold += gain;
      state.restaurant.prepCabinet.items.splice(idx, 1);
      return succeed(`已折价处理，获得 ${gain} 金`);
    }

    case 'buy_recipe_nameplate': {
      const rec = RECIPES[command.recipeId];
      if (!rec) return fail('未知菜谱');
      const m = state.restaurant.recipeMastery[rec.id];
      if (!m || getMasteryTier(m.xp).stars < 5) return fail('需要达到 5 星绝活');
      if (m.nameplateBought) return fail('已制作招牌铭牌');
      const cost = rec.feast ? 8000 : (rec.hours >= 24 ? 6000 : 4000);
      if (state.gold < cost) return fail('金币不足');
      state.gold -= cost;
      m.nameplateBought = true;
      return succeed(`已制作「${rec.name}」五星招牌铭牌`);
    }

    // ------------------------------------------------------------------ 咪芽、学院、打工、家具、探险
    case 'hatch_egg': {
      const idx = state.petEggs.findIndex((e) => e.uid === command.eggUid);
      if (idx < 0) {
        if (preEggIds?.has(command.eggUid) && state.pets.length > prePetsLen) {
          const hatchedPet = state.pets[state.pets.length - 1];
          if (command.name && String(command.name).trim()) {
            hatchedPet.name = String(command.name).trim().slice(0, 30);
          }
          return succeed(`「${hatchedPet.name}」已到期自动孵化`, { pet: hatchedPet });
        }
        return fail('蛋不存在');
      }
      const egg = state.petEggs[idx];
      if (egg.hatchAt > t) return fail('尚未到孵化时间');
      const pet = hatchPetEggInternal(state, egg, command.name, t);
      state.petEggs.splice(idx, 1);
      return succeed(`「${pet.name}」孵化成功`, { pet });
    }

    case 'buy_pet_egg': {
      const basicIds = Object.keys(BASIC_PET_EGGS);
      const collectedCoats = state.expeditions?.permanentDiscoveries?.coats || [];
      let coatId = command.coatId;
      if (!coatId) {
        coatId = basicIds.find((c) => !collectedCoats.includes(c))
          || basicIds[(state.pets.length + state.petEggs.length) % basicIds.length];
      }
      const eggDef = BASIC_PET_EGGS[coatId];
      if (!eggDef) return fail('未知基础花色咪芽蛋');
      if (state.level < eggDef.unlockLevel) return fail(`需要庄园 Lv.${eggDef.unlockLevel}`);
      if (state.gold < eggDef.buyPrice) return fail(`金币不足（需 ${eggDef.buyPrice} 金）`);
      state.gold -= eggDef.buyPrice;
      const newEgg = {
        uid: makeUid(state, 'egg'),
        coatId: eggDef.coatId,
        sourceMapId: null,
        obtainedAt: t,
        hatchAt: t + HOUR_MS,
      };
      state.petEggs.push(newEgg);
      return succeed(`领养了「${eggDef.name}」（1 小时后孵化）`, { egg: newEgg });
    }

    case 'care_pet': {
      const pet = state.pets.find((p) => p.uid === command.petUid);
      if (!pet) return fail('咪芽不存在');
      if (command.action === 'heal') {
        if (!pet.sick) return fail('当前健康');
        if (getAvailableInventory(state, 'pet_medicine') < 1) return fail('缺少宠物药剂');
        const effects = getManorFurnitureEffects(state, t);
        const savedMed = effects.healSpeedBonus > 0 && nextSeeded(state).chance(effects.healSpeedBonus);
        if (!savedMed && !consumeInventory(state, 'pet_medicine', 1, 'normal', false).ok) return fail('缺少宠物药剂');
        pet.sick = false;
        if (effects.healSpeedBonus > 0) {
          pet.stamina = Math.min(pet.maxStamina, pet.stamina + Math.round(100 * effects.healSpeedBonus));
        }
        return succeed(`${pet.name} 已恢复健康${savedMed ? '（小药柜节省了 1 份药剂）' : ''}`);
      }
      if (command.action === 'clean') pet.cleanliness = 100;
      if (command.action === 'play') pet.happiness = 100;
      if (command.action === 'feed' || command.action === 'rest') {
        pet.stamina = Math.min(pet.maxStamina, pet.stamina + 25);
        pet.happiness = Math.min(100, pet.happiness + 10);
      }
      return succeed(`已照料 ${pet.name}`);
    }

    case 'care_all_pets': {
      for (const pet of state.pets) {
        if (pet.status === 'resting') continue;
        pet.cleanliness = 100;
        pet.happiness = Math.min(100, pet.happiness + 20);
        if (pet.status === 'idle' || pet.status === 'recovering') {
          pet.stamina = Math.min(pet.maxStamina, pet.stamina + 15);
        }
      }
      return succeed('已完成全员基础照料');
    }

    case 'toggle_pet_resting': {
      const pet = state.pets.find((p) => p.uid === command.petUid);
      if (!pet) return fail('咪芽不存在');
      if (command.resting) {
        if (pet.status !== 'idle') return fail('请先结束当前工作再入休憩');
        pet.status = 'resting';
        return succeed(`${pet.name} 进入零消耗休憩`);
      } else {
        if (pet.status !== 'resting') return fail('未处于休憩状态');
        pet.status = 'idle';
        return succeed(`${pet.name} 已唤回庭院`);
      }
    }

    case 'assign_pet_station': {
      const pet = state.pets.find((p) => p.uid === command.petUid);
      if (!pet) return fail('咪芽不存在');
      if (!command.area) {
        if (pet.status === 'station') {
          pet.status = 'idle';
          pet.stationRole = null;
        }
        return succeed(`已取消 ${pet.name} 驻场`);
      }
      if (pet.status !== 'idle' && pet.status !== 'station') return fail('咪芽正在忙碌');
      if (pet.sick) return fail('生病中无法驻场');
      const limits = getPetSlotLimits(state.level);
      const curStations = state.pets.filter((p) => p.status === 'station' && p.uid !== pet.uid).length;
      if (curStations >= limits.station) return fail(`当前等级最多同时驻场 ${limits.station} 只`);
      pet.status = 'station';
      pet.stationRole = { area: command.area };
      pet.lastAssignment = { type: 'station', area: command.area };
      return succeed(`${pet.name} 已驻守 ${command.area}`);
    }

    case 'start_academy_course': {
      const pet = state.pets.find((p) => p.uid === command.petUid);
      if (!pet || pet.status !== 'idle') return fail('咪芽当前不可上学');
      if (pet.sick) return fail('请先治疗生病');
      const courses = ACADEMY_COURSES[command.branch];
      if (!courses) return fail('未知学院系别');
      const curTier = pet.certs?.[command.branch] || 0;
      const targetTier = command.tier ? Number(command.tier) : curTier + 1;
      if (targetTier !== curTier + 1 || targetTier > 4) return fail('须按初中高大师逐级考证');

      const tierCfg = ACADEMY_TIERS[targetTier - 1];
      const stageOrder = ['sprout', 'curl', 'flower_tail', 'full_bloom'];
      if (stageOrder.indexOf(pet.stage) < stageOrder.indexOf(tierCfg.minStage)) {
        return fail(`需要咪芽达到「${dataMod.PET_STAGES[tierCfg.minStage].name}」`);
      }
      const effects = getManorFurnitureEffects(state, t);
      const cost = Math.round(tierCfg.cost * (1 - effects.tuitionDiscount));
      if (state.gold < cost) return fail(`学费不足（需 ${cost} 金）`);

      const speedMult = 1 + effects.studySpeedBonus + (pet.talents.includes('sharp_memory') ? 0.10 : 0);
      const durMs = Math.round((tierCfg.hours * HOUR_MS) / speedMult);
      state.gold -= cost;
      pet.status = 'studying';
      pet.task = { type: 'study', branch: command.branch, tier: targetTier, startedAt: t, finishAt: t + durMs };
      return succeed(`${pet.name} 开始修读 ${courses[targetTier - 1].name}`);
    }

    case 'train_second_talent': {
      const pet = state.pets.find((p) => p.uid === command.petUid);
      if (!pet || pet.status !== 'idle') return fail('咪芽当前不可训练');
      if (pet.stage === 'sprout' || pet.stage === 'curl') return fail('需要花尾期以上才能进修第二天赋');
      if (pet.talents.length >= 2) return fail('已掌握双天赋');
      if (!PET_TALENTS[command.talentId] || pet.talents.includes(command.talentId)) return fail('天赋无效或重复');
      const effects = getManorFurnitureEffects(state, t);
      const cost = Math.round(1500 * Math.max(0.5, 1 - effects.talentSpeedBonus));
      if (state.gold < cost) return fail(`学费不足（${cost} 金）`);
      state.gold -= cost;
      pet.talents.push(command.talentId);
      return succeed(`${pet.name} 习得第二天赋「${PET_TALENTS[command.talentId].name}」`);
    }

    case 'start_pet_job': {
      const pet = state.pets.find((p) => p.uid === command.petUid);
      if (!pet || pet.status !== 'idle') return fail('咪芽当前不可派遣打工');
      if (pet.sick || pet.stamina < 25) return fail('状态或体力不足');
      const limits = getPetSlotLimits(state.level);
      const activeJobs = state.pets.filter((p) => p.status === 'working').length;
      if (activeJobs >= limits.job) return fail(`同时打工名额已达上限（${limits.job}）`);

      const hours = Number(command.hours) || 6;
      const wageRes = computeJobWage(state, pet, command.jobId, hours);
      if (!wageRes.ok) return fail(wageRes.reason);

      pet.status = 'working';
      pet.task = { type: 'job', jobId: command.jobId, hours, wage: wageRes.wage, startedAt: t, finishAt: t + hours * HOUR_MS };
      pet.lastAssignment = { type: 'job', jobId: command.jobId, hours };
      return succeed(`${pet.name} 前往「${TOWN_JOBS[command.jobId].name}」（${hours}h，预计 ${wageRes.wage} 金）`);
    }

    case 'restore_last_assignments': {
      let restored = 0;
      for (const pet of state.pets) {
        if (pet.status !== 'idle' || !pet.lastAssignment) continue;
        if (pet.lastAssignment.type === 'station') {
          const r = dispatchCatnestCommand(state, { type: 'assign_pet_station', petUid: pet.uid, area: pet.lastAssignment.area }, t);
          if (r.ok) { Object.assign(state, r.state); restored += 1; }
        } else if (pet.lastAssignment.type === 'job') {
          const r = dispatchCatnestCommand(state, { type: 'start_pet_job', petUid: pet.uid, jobId: pet.lastAssignment.jobId, hours: pet.lastAssignment.hours }, t);
          if (r.ok) { Object.assign(state, r.state); restored += 1; }
        }
      }
      return succeed(`已按上次安排恢复 ${restored} 只咪芽岗位`);
    }

    case 'build_furniture': {
      const fur = FURNITURE[command.furnitureId];
      if (!fur) return fail('未知家具');
      const fState = state.furniture[fur.id];
      if (fState.built) return fail('已建造');
      if (fur.unlockLevel > state.level) return fail(`需要庄园 Lv.${fur.unlockLevel}`);
      if (fur.blueprintId && !state.expeditions.permanentDiscoveries.blueprints.includes(fur.blueprintId)) {
        return fail('尚未获得该限定家具图纸');
      }
      // Tier 1 允许直买成品折算；全部都允许花金币+材料建造（若缺材料则不扣）
      if (state.gold < fur.cost) return fail(`金币不足（需 ${fur.cost} 金）`);
      if (command.useMaterials !== false) {
        const consumedLog = [];
        let missing = false;
        for (const ing of fur.ingredients) {
          const res = consumeInventory(state, ing.id, ing.qty, 'normal');
          if (!res.ok) {
            missing = true;
            break;
          }
          consumedLog.push({ id: ing.id, consumed: res.consumed });
        }
        if (missing) {
          for (const prev of consumedLog) {
            for (const [q, n] of Object.entries(prev.consumed)) if (n > 0) addInventory(state, prev.id, n, q);
          }
          if (fur.tier === 1 && !command.useMaterials) {
            // fallback covered below
          } else {
            return fail('织造材料不足');
          }
        }
      } else if (fur.tier > 1) {
        return fail('二档以上家具须消耗对应织造材料');
      } else {
        const matGold = fur.ingredients.reduce((s, i) => s + (ITEMS[i.id]?.sellPrice || 20) * i.qty * 2, 0);
        if (state.gold < fur.cost + matGold) return fail(`直接折算购买共需 ${fur.cost + matGold} 金`);
        state.gold -= matGold;
      }

      state.gold -= fur.cost;
      fState.built = true;
      addXp(state, 25);
      return succeed(`已购置共享家具「${fur.name}」`);
    }

    case 'refine_furniture': {
      const fur = FURNITURE[command.furnitureId];
      const fState = state.furniture[command.furnitureId];
      if (!fur || !fState?.built) return fail('请先初建该家具');
      if (fState.refined) return fail('已精装');
      if (state.gold < FURNITURE_REFINED_COST.gold) return fail('金币不足');
      const consumedLog = [];
      for (const ing of FURNITURE_REFINED_COST.ingredients) {
        const res = consumeInventory(state, ing.id, ing.qty, 'normal');
        if (!res.ok) {
          for (const prev of consumedLog) {
            for (const [q, n] of Object.entries(prev.consumed)) if (n > 0) addInventory(state, prev.id, n, q);
          }
          return fail(`${ITEMS[ing.id]?.name} 不足`);
        }
        consumedLog.push({ id: ing.id, consumed: res.consumed });
      }
      state.gold -= FURNITURE_REFINED_COST.gold;
      fState.refined = true;
      addXp(state, 40);
      return succeed(`已精装「${fur.name}」`);
    }

    case 'buy_pet_memorial': {
      const pet = state.pets.find((p) => p.uid === command.petUid);
      if (!pet) return fail('咪芽不存在');
      if (pet.memorialBought) return fail('已制作专属纪念物');
      const hasMaster = Object.values(pet.certs || {}).some((c) => c >= 4);
      const hasExpert = Object.keys(TOWN_JOBS).some((jId) => getPetJobHours(pet, jId) >= 240);
      if (!hasMaster && !hasExpert) return fail('需要取得大师证或职业专家等级');
      const cost = hasMaster ? 5000 : 3000;
      if (state.gold < cost) return fail('金币不足');
      state.gold -= cost;
      pet.memorialBought = true;
      return succeed(`已为 ${pet.name} 定制专属纪念物`);
    }

    case 'start_expedition': {
      const map = EXPEDITION_MAPS[command.mapId];
      const mapState = state.expeditions.maps[command.mapId];
      if (!map || !mapState) return fail('未知探险地图');
      syncUnlocksForLevel(state);
      if (!mapState.unlocked) return fail(`需要庄园 Lv.${map.unlockLevel} 且先完成前序地图`);

      const limits = getPetSlotLimits(state.level);
      if (state.expeditions.active.length >= limits.expeditionTeams) {
        return fail(`探险队数量已达上限（${limits.expeditionTeams} 队）`);
      }

      const petIds = [...new Set(command.petIds || [])].slice(0, 3);
      if (petIds.length === 0) return fail('请选择 1~3 只咪芽');
      const teamPets = petIds.map((id) => state.pets.find((p) => p.uid === id)).filter(Boolean);
      if (teamPets.length !== petIds.length) return fail('包含无效咪芽');
      if (teamPets.some((p) => p.status !== 'idle' || p.sick || p.stamina < 25)) return fail('部分咪芽状态不佳或正在忙碌');
      if (teamPets.every((p) => p.stage === 'sprout')) return fail('幼芽期咪芽不能单独出征');

      const rationNeed = teamPets.length * Math.max(1, Math.round(map.hours / 6));
      if (getAvailableInventory(state, 'ration') < rationNeed) {
        return fail(`基础干粮不足或受保护（需 ${rationNeed} 份）`);
      }

      // 先校验所选旧装备与背包装备是否可用，禁止选择正在被其他在途队伍占用的装备
      const busyEqUids = new Set();
      for (const actExp of state.expeditions.active) {
        for (const u of actExp.equipmentUids || []) busyEqUids.add(u);
      }
      const eqRefs = [...new Set(command.equipmentUids || [])].slice(0, 2);
      const eqRequests = [];
      const invEqNeeds = {};
      for (const ref of eqRefs) {
        if (String(ref).startsWith('inv:')) {
          const itemId = String(ref).slice(4);
          if (!EXPEDITION_EQUIPMENT[itemId]) return fail('包含未知探险装备');
          invEqNeeds[itemId] = (invEqNeeds[itemId] || 0) + 1;
          if (getAvailableInventory(state, itemId) < invEqNeeds[itemId]) {
            return fail(`${EXPEDITION_EQUIPMENT[itemId].name} 库存不足或已锁定`);
          }
          eqRequests.push({ kind: 'inv', itemId });
        } else {
          const eqObj = state.usedEquipment.find((e) => e.uid === ref);
          if (!eqObj || eqObj.durability <= 0) return fail('所选装备已损坏或不存在');
          if (eqObj.inUse || busyEqUids.has(eqObj.uid)) return fail('所选装备正在其他探险队使用中');
          eqRequests.push({ kind: 'used', eqObj });
        }
      }

      const consumedLog = [];
      const rationRes = consumeInventory(state, 'ration', rationNeed, 'normal', false);
      if (!rationRes.ok) return fail(`基础干粮不足（需 ${rationNeed} 份）`);
      consumedLog.push({ id: 'ration', consumed: rationRes.consumed });

      const supplies = [];
      for (const sId of (command.supplies || []).slice(0, 2)) {
        if ((sId === 'torch' || sId === 'herb_trowel' || sId === 'peach_ration')) {
          const sRes = consumeInventory(state, sId, 1, 'normal', false);
          if (sRes.ok) {
            consumedLog.push({ id: sId, consumed: sRes.consumed });
            supplies.push(sId);
          }
        }
      }

      const eqUids = [];
      const perm = getMapPermBonuses(state);
      for (const req of eqRequests) {
        if (req.kind === 'inv') {
          const eqDef = EXPEDITION_EQUIPMENT[req.itemId];
          const eqRes = consumeInventory(state, req.itemId, 1, 'normal', false);
          if (eqRes.ok) {
            const extraDur = req.itemId === 'durable_net' ? perm.netDurabilityBonus : 0;
            const eqObj = {
              uid: makeUid(state, 'eq'),
              itemId: req.itemId,
              durability: eqDef.maxDurability + extraDur,
              maxDurability: eqDef.maxDurability + extraDur,
              inUse: true,
              count: 1,
            };
            state.usedEquipment.push(eqObj);
            eqUids.push(eqObj.uid);
          }
        } else {
          const eqObj = req.eqObj;
          if ((eqObj.count || 1) > 1) {
            eqObj.count -= 1;
            const splitObj = {
              uid: makeUid(state, 'eq'),
              itemId: eqObj.itemId,
              durability: eqObj.durability,
              maxDurability: eqObj.maxDurability,
              inUse: true,
              count: 1,
            };
            state.usedEquipment.push(splitObj);
            eqUids.push(splitObj.uid);
          } else {
            eqObj.inUse = true;
            eqUids.push(eqObj.uid);
          }
        }
      }

      for (const p of teamPets) {
        p.status = 'expedition';
        p.task = { type: 'expedition', mapId: map.id, startedAt: t, finishAt: t + map.hours * HOUR_MS };
      }

      state.expeditions.tripSeq = (Number(state.expeditions.tripSeq) || 0) + 1;
      const tripNo = state.expeditions.tripSeq;
      mapState.nextTripNo = Math.max(Number(mapState.nextTripNo) || 0, mapState.runs || 0) + 1;

      const exp = {
        uid: makeUid(state, 'exp'),
        mapId: map.id,
        petIds,
        goal: command.goal || 'balanced',
        strategy: command.strategy || 'safe',
        supplies,
        equipmentUids: eqUids,
        startedAt: t,
        endAt: t + map.hours * HOUR_MS,
        runNumber: mapState.nextTripNo,
        tripNo,
      };
      state.expeditions.active.push(exp);
      return succeed(`队伍已出发前往「${map.name}」（${map.hours}h）`, { tripNo, runNumber: mapState.nextTripNo });
    }

    case 'buy_map_memorial': {
      const map = EXPEDITION_MAPS[command.mapId];
      const mapState = state.expeditions.maps[command.mapId];
      if (!map || !mapState) return fail('未知地图');
      if (mapState.exploration < 100) return fail('需要地图探索度达到 100%');
      if (mapState.memorialBought) return fail('已收藏该地区纪念');
      if (state.gold < map.memorialCost) return fail('金币不足');
      if (getAvailableInventory(state, 'pearl') < 1) return fail('需要 1 颗珍珠镶嵌纪念收藏');
      consumeInventory(state, 'pearl', 1, 'normal');
      state.gold -= map.memorialCost;
      mapState.memorialBought = true;
      return succeed(`已制作「${map.name}」地区纪念收藏`);
    }

    // ------------------------------------------------------------------ 仓库、商店、扩建、委托、杂活、简报
    case 'sell_item': {
      const item = ITEMS[command.itemId];
      if (!item) return fail('未知物品');
      const q = QUALITIES[command.quality] ? command.quality : 'normal';
      const qty = Math.max(1, Math.floor(Number(command.qty) || 1));
      const res = consumeInventory(state, item.id, qty, q, false, true);
      if (!res.ok) return fail(`该品质（${QUALITIES[q]?.name || q}）可出售数量不足（检查保留规则或锁定）`);
      const gain = getItemSellUnitPrice(item.id, q) * qty;
      state.gold += gain;
      return succeed(`售出 ${item.name}[${QUALITIES[q]?.name}] ×${qty}，获得 ${gain} 金`);
    }

    case 'set_inventory_rule': {
      if (!ITEMS[command.itemId]) return fail('未知物品');
      const rawKeep = Number(command.keepAmount);
      state.inventoryRules[command.itemId] = {
        mode: ['normal', 'keep', 'lock'].includes(command.mode) ? command.mode : 'normal',
        keepAmount: Number.isFinite(rawKeep) ? Math.min(MAX_RESERVE_KEEP, Math.max(0, Math.floor(rawKeep))) : 0,
      };
      return succeed('已更新仓库保护规则');
    }

    case 'apply_recommended_reserves': {
      const recommendedKeep = {};
      for (const a of state.animals) {
        const dietOpt = ANIMAL_DIET_ITEMS[ANIMALS[a.speciesId]?.diet]?.[0];
        if (dietOpt) {
          recommendedKeep[dietOpt.itemId] = (recommendedKeep[dietOpt.itemId] || 0) + 4;
        }
      }
      for (const crop of Object.values(CROPS)) {
        if (crop.rare) {
          recommendedKeep[`seed_${crop.id}`] = Math.max(recommendedKeep[`seed_${crop.id}`] || 0, 1);
        }
      }
      for (const aq of Object.values(AQUATICS)) {
        if (aq.rare) {
          recommendedKeep[`fry_${aq.id}`] = Math.max(recommendedKeep[`fry_${aq.id}`] || 0, 1);
        }
      }
      for (const [itemId, recKeep] of Object.entries(recommendedKeep)) {
        const cur = state.inventoryRules[itemId];
        // 绝不将已完全锁定的规则降级为普通保留
        if (cur?.mode === 'lock') continue;
        // 幂等重算：保留已有规则与推荐值的较大者
        const nextKeep = cur?.mode === 'keep'
          ? Math.max(Number(cur.keepAmount) || 0, recKeep)
          : recKeep;
        state.inventoryRules[itemId] = { mode: 'keep', keepAmount: nextKeep };
      }
      return succeed('已幂等套用动物口粮、珍稀种子与珍稀鱼苗推荐保护');
    }

    case 'buy_item': {
      const item = ITEMS[command.itemId];
      if (!item || item.buyPrice == null) return fail('商店不出售此物品');
      if (item.unlockLevel > state.level) return fail(`需要庄园 Lv.${item.unlockLevel}`);
      if (item.rare) {
        const unlocked = (item.cropId && state.expeditions.permanentDiscoveries.crops.includes(item.cropId))
          || (item.aquaticId && state.expeditions.permanentDiscoveries.fish.includes(item.aquaticId));
        if (!unlocked) return fail('需先通过探险首次发现后才可回购');
      }
      const qty = Math.max(1, Math.min(999, Math.floor(Number(command.qty) || 1)));
      const totalCost = item.buyPrice * qty;
      if (state.gold < totalCost) return fail(`金币不足（需 ${totalCost} 金）`);
      state.gold -= totalCost;
      addInventory(state, item.id, qty, 'normal');
      return succeed(`购入 ${item.name} ×${qty}`);
    }

    case 'expand_facility': {
      switch (command.target) {
        case 'plot': {
          const idx = state.plots.length;
          if (idx >= EXPANSION_COSTS.plots.length) return fail('土地已扩建至上限（12 块）');
          const cost = EXPANSION_COSTS.plots[idx];
          if (state.gold < cost) return fail(`金币不足（需 ${cost} 金）`);
          state.gold -= cost;
          state.plots.push({ id: idx, status: 'empty', cropId: null, batchHours: 0, plantedAt: 0, grownMs: 0, lastTickAt: 0, readyAt: 0, witherAt: 0, waterLevel: 1, nextWaterDryAt: 0, bugAt: 0, hasBug: false, antiBug: false, fertilizerId: null, autoRepeat: false });
          return succeed(`已扩建第 ${idx + 1} 块土地`);
        }
        case 'stove': {
          const idx = state.restaurant.stoves.length;
          if (idx >= EXPANSION_COSTS.stoves.length) return fail('灶台已达上限（6 口）');
          const cost = EXPANSION_COSTS.stoves[idx];
          if (state.gold < cost) return fail(`金币不足（需 ${cost} 金）`);
          state.gold -= cost;
          state.restaurant.stoves.push({ id: idx, status: 'idle', recipeId: null, batches: 1, startedAt: 0, readyAt: 0, burnAt: 0, reserveShowcase: true, qualityScore: 0, readyQuality: null, readyServings: 0, readyUnitPrice: 0, readyUnitCost: 0, readyMasteryXp: 0 });
          return succeed(`已增设第 ${idx + 1} 口灶台`);
        }
        case 'showcase': {
          const curTier = state.restaurant.showcase.salesTier || 1;
          const nextCfg = EXPANSION_COSTS.showcaseTiers[curTier];
          if (!nextCfg) return fail('餐厅橱窗已满级');
          if (state.gold < nextCfg.cost) return fail(`金币不足（需 ${nextCfg.cost} 金）`);
          state.gold -= nextCfg.cost;
          state.restaurant.showcase.salesTier = nextCfg.tier;
          state.restaurant.showcase.maxSlots = nextCfg.slots;
          return succeed(`已升级为「${nextCfg.name}」（${nextCfg.slots} 格橱窗）`);
        }
        case 'ranch': {
          const idx = EXPANSION_COSTS.ranchCapacitySteps.findIndex((s) => s.cap > state.ranchCapacity);
          if (idx < 0) return fail('牧场容量已达上限');
          const step = EXPANSION_COSTS.ranchCapacitySteps[idx];
          if (state.gold < step.cost) return fail(`金币不足（需 ${step.cost} 金）`);
          state.gold -= step.cost;
          state.ranchCapacity = step.cap;
          return succeed(`牧场扩容至 ${step.cap} 只`);
        }
        case 'proc_food':
        case 'proc_compound':
        case 'proc_craft': {
          const key = command.target.slice(5);
          const line = state.processing[key];
          const costs = EXPANSION_COSTS.processingSlots[key];
          if (line.maxSlots >= costs.length) return fail('加工位已达上限');
          const cost = costs[line.maxSlots];
          if (state.gold < cost) return fail(`金币不足（需 ${cost} 金）`);
          state.gold -= cost;
          line.maxSlots += 1;
          pumpProcessingLine(state, key, t);
          return succeed(`加工线扩建至 ${line.maxSlots} 位`);
        }
        default:
          return fail('未知扩建项目');
      }
    }

    case 'deliver_commission': {
      const all = [
        ...(state.commissions?.basic || []),
        ...(state.commissions?.pro || []),
        ...(state.commissions?.weave || []),
      ];
      const com = all.find((c) => c.id === command.commissionId);
      if (!com || com.completed) return fail('委托不可交付');
      if (com.kind === 'weave') {
        const consumedLog = [];
        for (const r of com.reqs) {
          const res = consumeInventory(state, r.id, r.qty, 'normal');
          if (!res.ok) {
            for (const prev of consumedLog) for (const [q, n] of Object.entries(prev.consumed)) if (n > 0) addInventory(state, prev.id, n, q);
            return fail(`${ITEMS[r.id]?.name} 不足`);
          }
          consumedLog.push({ id: r.id, consumed: res.consumed });
        }
      } else if (com.itemType === 'dish') {
        // 先原子校验备餐柜与橱窗总量充足后再统一扣除
        const prep = state.restaurant.prepCabinet.items;
        const slots = state.restaurant.showcase.slots;
        const totalPrep = prep.filter((it) => it.recipeId === com.itemId).reduce((s, it) => s + (it.count || 0), 0);
        const totalShow = slots.filter((sl) => sl.recipeId === com.itemId).reduce((s, sl) => s + (sl.count || 0), 0);
        if (totalPrep + totalShow < com.qty) {
          return fail(`尚缺料理「${RECIPES[com.itemId]?.name}」×${com.qty - (totalPrep + totalShow)}`);
        }
        let rem = com.qty;
        for (let i = prep.length - 1; i >= 0 && rem > 0; i--) {
          if (prep[i].recipeId === com.itemId) {
            const take = Math.min(rem, prep[i].count);
            prep[i].count -= take;
            rem -= take;
            if (prep[i].count <= 0) prep.splice(i, 1);
          }
        }
        for (let i = slots.length - 1; i >= 0 && rem > 0; i--) {
          if (slots[i].recipeId === com.itemId) {
            const take = Math.min(rem, slots[i].count);
            slots[i].count -= take;
            rem -= take;
            if (slots[i].count <= 0) slots.splice(i, 1);
          }
        }
      } else {
        if (!consumeInventory(state, com.itemId, com.qty, 'normal', false).ok) {
          return fail(`${ITEMS[com.itemId]?.name} 不足`);
        }
      }
      com.completed = true;
      state.gold += com.rewardGold;
      addXp(state, com.rewardXp);
      return succeed(`交付委托成功，获得 ${com.rewardGold} 金`);
    }

    case 'reroll_commission': {
      if ((state.commissions?.rerollsLeft || 0) <= 0) return fail('今日免费刷新次数已用完');
      const idx = (state.commissions?.basic || []).findIndex((c) => c.id === command.commissionId && !c.completed);
      if (idx < 0) return fail('仅可免费更换未完成的基础委托');
      state.commissions.rerollsLeft -= 1;
      state.commissions.rerollCount = (state.commissions.rerollCount || 0) + 1;
      const excludeItemIds = (state.commissions.basic || []).map((c) => c.itemId).filter(Boolean);
      const fresh = generateDailyCommissions(state, t, {
        rerollSalt: state.commissions.rerollCount + (state.rngStep || 0) + 1,
        excludeItemIds,
      });
      const replacement = fresh.basic.find((b) => !excludeItemIds.includes(b.itemId)) || fresh.basic[0];
      state.commissions.basic[idx] = { ...replacement, id: `${command.commissionId}_r${state.commissions.rerollCount}` };
      return succeed('已刷新该委托');
    }

    case 'do_chore': {
      const chore = CHORES[command.choreId];
      if (!chore) return fail('未知杂活');
      if (t < (state.chores.nextRefreshAt || 0)) {
        return fail(`杂活冷却中，${formatClockTime(state.chores.nextRefreshAt, t)} 刷新`);
      }
      state.chores.nextRefreshAt = t + 2 * HOUR_MS;
      state.chores.lastChoreId = chore.id;
      state.gold += chore.gold;
      for (const rew of chore.rewards) addInventory(state, rew.id, rew.qty, 'normal');
      addXp(state, 3);
      return succeed(`完成「${chore.name}」：${chore.desc}`);
    }

    case 'claim_emergency_seeds': {
      if (!isEmergencySeedEligible(state)) return fail('当前不满足破产应急种包条件');
      addInventory(state, 'seed_cabbage', 3, 'normal');
      state.emergencyClaimedCount = (state.emergencyClaimedCount || 0) + 1;
      return succeed('已领取应急白菜种子 ×3');
    }

    case 'dismiss_brief': {
      state.pendingBrief = null;
      return succeed('已关闭简报');
    }

    case 'apply_safe_brief': {
      // 安全一键处理：收成熟作物/牧场/鱼塘(不动鱼王)/加工/有格可端菜/免费浇水除虫清洁，绝不卖珍稀、不花钱、不动最后稀有种
      let actions = 0;
      for (const plot of state.plots) {
        if (plot.status === 'mature') {
          harvestPlotInternal(state, plot, t);
          actions += 1;
        } else if (plot.status === 'growing') {
          if (plot.waterLevel <= 0) {
            plot.waterLevel = 1;
            plot.nextWaterDryAt = t + Math.max(4, plot.batchHours * 0.5) * HOUR_MS;
            actions += 1;
          }
          if (plot.hasBug) {
            plot.hasBug = false;
            plot.bugAt = 0;
            addInventory(state, 'live_bug', 1, 'normal');
            actions += 1;
          }
        }
      }
      for (const a of state.animals) {
        const sp = ANIMALS[a.speciesId];
        for (const q of ['normal', 'fine', 'prime']) {
          const cnt = a.pendingProducts[q] || 0;
          if (cnt > 0) {
            addInventory(state, sp.productId, cnt, q);
            a.pendingProducts[q] = 0;
            actions += 1;
          }
        }
        if (a.cleanliness < 80) {
          a.cleanliness = 100;
          actions += 1;
        }
      }
      for (const [poolId, pool] of Object.entries(state.ponds)) {
        if (!pool.unlocked) continue;
        for (const slot of pool.slots) {
          if (slot.status === 'mature') {
            harvestPondSlotInternal(state, poolId, slot, t, 'keep');
            actions += 1;
          }
        }
      }
      for (const [lineKey, line] of Object.entries(state.processing)) {
        const doneTasks = line.tasks.filter((task) => task.status === 'done');
        for (const task of doneTasks) {
          if (collectProcessingJob(state, lineKey, task, t) > 0) actions += 1;
        }
      }
      for (const stove of state.restaurant.stoves) {
        if (stove.status === 'ready') {
          const sr = tryServeStoveToShowcase(state, stove, t);
          if (sr.ok) actions += 1;
        }
      }
      state.pendingBrief = null;
      return succeed(`已安全处理 ${actions} 项待办事项`);
    }

    default:
      return fail(`未实现的指令: ${command.type}`);
  }
}
