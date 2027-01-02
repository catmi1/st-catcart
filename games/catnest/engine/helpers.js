const query = new URL(import.meta.url).search;
const {
  formatDurationMinutes, formatLocalClock, POND_POOLS, POND_PURIFIER_HOURS, POND_DIRTY_PENALTY_HOURS, INSECT_BOX_LEVELS, getInsectBoxAlertThreshold, QUALITIES, CROPS, PROCESSED_GOODS, FURNITURE, CUISINES, RECIPES, ACADEMY_TIERS, TOWN_JOBS,
  EXPANSION_COSTS, getJobProficiencyTier, ITEMS, computeRecipePricing, STOVE_BURN_MIN_HOURS, STOVE_BURN_COOK_MULT, SHOWCASE_SLOT_CAPACITY, PREP_CABINET_CAPACITY,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { createSeededRng } = await import(new URL(`../expedition.js${query}`, import.meta.url).href);

export const HOUR_MS = 3600_000;
export const DAY_MS = 86400_000;
export const BRIEF_MIN_GAP_MS = 10 * 60 * 1000;
export const MAX_PROCESSING_QUEUE = 24;
export const MAX_FISH_KINGS = 60;
export const SALES_PROGRESS_DENOM = 840 * 40 * HOUR_MS;

export const STARTING_GOLD = 300;

// 先记入账时的余额。同一轮离线结算中的自动补种也可能马上花掉它。
export function creditGold(state, amount) {
  state.gold += amount;
  state.peakGold = Math.max(state.peakGold ?? STARTING_GOLD, state.gold);
}

export function cloneState(obj) {
  if (typeof structuredClone === 'function') return structuredClone(obj);
  return JSON.parse(JSON.stringify(obj));
}

export function nextSeeded(state) {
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

export function getClockParts(targetMs, nowMs = Date.now()) {
  const clock = formatLocalClock(targetMs, nowMs);
  const remaining = clock !== '--:--' && targetMs > nowMs ? formatDurationMinutes(Math.ceil((targetMs - nowMs) / 60_000)) : '';
  return { remaining, clock };
}

export function formatClockTime(targetMs, nowMs) {
  const { remaining, clock } = getClockParts(targetMs, nowMs);
  return remaining ? `${clock}（${remaining}后）` : clock;
}

export function makeUid(state, prefix) {
  state.uidCounter = (Number(state.uidCounter) || 0) + 1;
  return `${prefix}_${state.uidCounter}`;
}

export function addInventory(state, itemId, qty, quality = 'normal') {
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

export function consumeInventory(state, itemId, qty, preferQuality = 'normal', _ignoreRule = false, exactQuality = false) {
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
  let lastQuality = null;
  const consumed = { normal: 0, fine: 0, prime: 0 };
  for (const qual of order) {
    if (remain <= 0) break;
    const have = stack[qual] || 0;
    const take = Math.min(have, remain);
    if (take > 0) {
      stack[qual] = have - take;
      remain -= take;
      consumed[qual] = take;
      lastQuality = qual;
      weightSum += take * (QUALITIES[qual]?.weight || 0);
    }
  }
  return { ok: true, qualityWeightSum: weightSum, consumed, lastQuality };
}

export function refundConsumedLog(state, consumedLog) {
  for (const prev of consumedLog) {
    for (const [q, n] of Object.entries(prev.consumed || {})) {
      if (n > 0) addInventory(state, prev.id, n, q);
    }
  }
}

export function flattenConsumedLog(consumedLog) {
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

export function getMapPermBonuses(state) {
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

export function getInsectBoxStatus(state, level = state.insectBox?.level) {
  const box = state.insectBox;
  const def = INSECT_BOX_LEVELS[(level || 1) - 1] || INSECT_BOX_LEVELS[0];
  const cap = def.cap + getMapPermBonuses(state).insectBoxCap;
  const count = box?.unlocked ? box.count : 0;
  const full = count >= cap;
  const near = !full && count >= getInsectBoxAlertThreshold(cap, def.per6h);
  return { def, cap, count, near, full };
}

/** 生成某自然日的每日热门菜系、2 道推荐菜与明日预告 */
export function generateDailyTrend(state, dayMs) {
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

const COMMISSION_DIFFICULTIES = Object.freeze(['easy', 'medium', 'hard']);

export function buildBasicCommission(state, dayKey, deadlineMs, rng, difficulty, id, excludeIds) {
  const lv = state.level || 1;
  const diff = COMMISSION_DIFFICULTIES.includes(difficulty) ? difficulty : 'easy';
  const basicPoolAll = Object.values(ITEMS).filter(
    (it) => !it.rare && ['crop', 'ranch', 'pond'].includes(it.category) && it.unlockLevel <= lv
  );
  const easyPoolAll = Object.values(ITEMS).filter(
    (it) => !it.rare && ['crop', 'ranch'].includes(it.category) && it.unlockLevel <= lv
  );
  const procPoolAll = Object.values(PROCESSED_GOODS).filter((g) => g.unlockLevel <= lv && g.line !== 'craft');

  const pickFrom = (poolAll) => {
    const filtered = poolAll.filter((it) => !excludeIds.has(it.id));
    return rng.pick(filtered.length > 0 ? filtered : poolAll);
  };

  let useProc = false;
  let item = null;
  let qty = 2;
  let mult = 1.3;
  let xpBase = 5;

  if (diff === 'easy') {
    item = pickFrom(easyPoolAll.length > 0 ? easyPoolAll : basicPoolAll) || ITEMS.wheat;
    qty = lv <= 2 ? 2 : (lv <= 6 ? rng.int(2, 3) : rng.int(3, 4));
    mult = 1.30;
    xpBase = 5;
  } else if (diff === 'medium') {
    item = pickFrom(basicPoolAll) || ITEMS.wheat;
    qty = lv <= 2 ? rng.int(3, 4) : (lv <= 6 ? rng.int(4, 5) : rng.int(5, 7));
    mult = 1.45;
    xpBase = 8;
  } else {
    const procFiltered = procPoolAll.filter((it) => !excludeIds.has(it.id));
    useProc = procFiltered.length > 0;
    item = useProc ? (rng.pick(procFiltered) || ITEMS.wheat) : (pickFrom(basicPoolAll) || ITEMS.wheat);
    qty = useProc
      ? (lv <= 3 ? rng.int(1, 2) : (lv <= 8 ? rng.int(2, 3) : rng.int(3, 4)))
      : (lv <= 2 ? rng.int(5, 6) : (lv <= 6 ? rng.int(6, 8) : rng.int(8, 10)));
    mult = useProc ? 1.65 : 1.70;
    xpBase = 12;
  }

  excludeIds.add(item.id);
  const rewardGold = Math.max(12, Math.round((item.sellPrice || 6) * qty * mult));
  const rewardXp = Math.max(xpBase, Math.round(xpBase + qty * (diff === 'hard' ? 1.5 : 0.8)));

  return {
    id,
    kind: useProc ? 'processed' : 'basic',
    difficulty: diff,
    itemId: item.id,
    qty,
    rewardGold,
    rewardXp,
    deadlineMs,
    completed: false,
  };
}

export function generateRerollBasicCommission(state, dayMs, opts = {}) {
  const dayKey = getDayKey(dayMs);
  const dayNum = Math.floor((new Date(dayKey + 'T00:00:00').getTime()) / DAY_MS);
  const salt = Number(opts.rerollSalt) || 1;
  const seedMix = ((dayNum * 2654435761) ^ (state.seed || 1) ^ Math.imul(salt, 1597334677)) >>> 0;
  const rng = createSeededRng(seedMix);
  const deadlineMs = Number.isFinite(opts.deadlineMs) && opts.deadlineMs > 0
    ? opts.deadlineMs
    : getNextDayBoundaryMs(dayMs);
  const excludeIds = new Set(opts.excludeItemIds || []);
  const diff = COMMISSION_DIFFICULTIES.includes(opts.difficulty)
    ? opts.difficulty
    : (rng.pick(COMMISSION_DIFFICULTIES) || 'easy');
  const id = opts.id || `com_b_${dayKey}_r${salt}`;
  return buildBasicCommission(state, dayKey, deadlineMs, rng, diff, id, excludeIds);
}

/** 生成每日大宗收购单（Lv.2 起每天 3 单，优先收购仓库积压最多的常见食材与副产，溢价 +25%） */
export function buildBulkCommissions(state, dayKey, deadlineMs, rng) {
  const lv = state.level || 1;
  if (lv < 2) return [];

  const isBulkEligible = (it) => Boolean(
    it && !it.rare && (it.sellPrice || 0) > 0
    && !it.id.startsWith('seed_') && !it.id.startsWith('fry_')
    && (['crop', 'ranch', 'pond', 'processed', 'material'].includes(it.category) || it.id === 'live_bug')
  );

  // 1. 优先从仓库中挑出当前可用量 >= 10 且未锁定的大宗囤货（按可用量降序）
  const stocked = Object.values(ITEMS)
    .filter((it) => isBulkEligible(it) && state.inventoryRules?.[it.id]?.mode !== 'lock')
    .map((it) => ({ item: it, avail: getAvailableInventory(state, it.id) }))
    .filter((x) => x.avail >= 10)
    .sort((a, b) => b.avail - a.avail || a.item.id.localeCompare(b.item.id));

  const picked = [];
  const usedIds = new Set();
  for (const entry of stocked) {
    if (picked.length >= 3) break;
    const qty = entry.avail >= 15
      ? Math.min(40, Math.max(15, Math.floor((entry.avail * 0.6) / 5) * 5))
      : 10;
    picked.push({ item: entry.item, qty });
    usedIds.add(entry.item.id);
  }

  // 2. 不足 3 单时，从当前等级已解锁的常见农牧水产补齐
  if (picked.length < 3) {
    const fallbackPool = Object.values(ITEMS).filter(
      (it) => !it.rare && ['crop', 'ranch', 'pond'].includes(it.category) && (it.unlockLevel || 1) <= lv && !usedIds.has(it.id),
    );
    while (picked.length < 3 && fallbackPool.length > 0) {
      const idx = Math.floor(rng.next() * fallbackPool.length);
      const item = fallbackPool.splice(idx, 1)[0];
      if (!item) break;
      usedIds.add(item.id);
      picked.push({ item, qty: rng.pick([15, 20, 25]) });
    }
  }

  return picked.map(({ item, qty }, i) => ({
    id: `com_bulk_${dayKey}_${i}`,
    kind: 'bulk',
    itemId: item.id,
    qty,
    rewardGold: Math.max(20, Math.round((item.sellPrice || 6) * qty * 1.25)),
    rewardXp: Math.max(8, Math.min(25, Math.round(qty * 0.6))),
    deadlineMs,
    completed: false,
  }));
}

/** 自动迁移旧版未分难度的未完成基础委托至新版 1简单+1中等+1困难，保留已完成项，并补齐大宗收购单 */
export function migrateLegacyCommissions(state, nowMs) {
  if (!state?.commissions || typeof state.commissions !== 'object') return false;
  const basic = state.commissions.basic;
  let changed = false;

  const t = Number.isFinite(Number(nowMs)) ? Math.floor(Number(nowMs)) : (state.lastSettledAt || Date.now());
  const dayKey = state.commissions.dayKey || getDayKey(t);
  const dayNum = Math.floor((new Date(dayKey + 'T00:00:00').getTime()) / DAY_MS);
  const deadlineMs = (Array.isArray(basic) && basic[0]?.deadlineMs) || getNextDayBoundaryMs(t);

  if (Array.isArray(basic) && basic.length > 0 && basic.some((c) => c && !c.completed && !c.difficulty)) {
    const seedMix = ((dayNum * 2654435761) ^ (state.seed || 1) ^ 0x51a7b3c9) >>> 0;
    const rng = createSeededRng(seedMix);

    const takenDiffs = new Set(
      basic.filter((c) => c && (c.completed || c.difficulty)).map((c) => c.difficulty).filter(Boolean),
    );
    const missingDiffs = COMMISSION_DIFFICULTIES.filter((d) => !takenDiffs.has(d));
    const excludeIds = new Set(
      basic.filter((c) => c && (c.completed || c.difficulty)).map((c) => c.itemId).filter(Boolean),
    );

    let diffCursor = 0;
    for (let i = 0; i < basic.length; i++) {
      const c = basic[i];
      if (!c || c.completed || c.difficulty) continue;
      const diff = missingDiffs[diffCursor] || COMMISSION_DIFFICULTIES[i % COMMISSION_DIFFICULTIES.length];
      diffCursor += 1;
      basic[i] = buildBasicCommission(state, dayKey, deadlineMs, rng, diff, `com_b_${dayKey}_m${i}`, excludeIds);
    }
    state.commissions.rerollsLeft = Math.max(Number(state.commissions.rerollsLeft) || 0, 1);
    changed = true;
  }

  if (state.commissions.bulk === undefined) {
    const bulkSeed = ((dayNum * 2654435761) ^ (state.seed || 1) ^ 0x2f6e2b1d) >>> 0;
    state.commissions.bulk = buildBulkCommissions(state, dayKey, deadlineMs, createSeededRng(bulkSeed));
    changed = true;
  }
  return changed;
}

/** 生成某自然日四类委托（3 基础：1 简单 + 1 中等 + 1 困难；3 大宗收购；1 专业；2 每日织造） */
export function generateDailyCommissions(state, dayMs, opts = {}) {
  const dayKey = getDayKey(dayMs);
  const dayNum = Math.floor((new Date(dayKey + 'T00:00:00').getTime()) / DAY_MS);
  const salt = Number(opts.rerollSalt) || 0;
  const seedMix = ((dayNum * 2654435761) ^ (state.seed || 1) ^ Math.imul(salt, 1597334677)) >>> 0;
  const rng = createSeededRng(seedMix);
  const lv = state.level || 1;
  const deadlineMs = Number.isFinite(opts.deadlineMs) && opts.deadlineMs > 0
    ? opts.deadlineMs
    : getNextDayBoundaryMs(dayMs);
  const excludeIds = new Set(opts.excludeItemIds || []);

  const basic = COMMISSION_DIFFICULTIES.map((diff, i) =>
    buildBasicCommission(state, dayKey, deadlineMs, rng, diff, `com_b_${dayKey}_${i}`, excludeIds),
  );
  const bulk = buildBulkCommissions(state, dayKey, deadlineMs, createSeededRng((seedMix ^ 0x2f6e2b1d) >>> 0));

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
    bulk,
    pro,
    weave,
  };
}

/** 内部：启动已排队加工任务 */
export function pumpProcessingLine(state, lineKey, nowMs) {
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

// 每口塘共用一份水。只累计有水产生长的时间，空塘、成熟待收和暂停均不消耗。
export function freshPondWater(poolId, purifier = false) {
  const capacityMs = (purifier ? POND_PURIFIER_HOURS : POND_POOLS[poolId].waterHours) * HOUR_MS;
  return { capacityMs, remainingMs: capacityMs };
}

export function isPondDirty(pool) {
  return pool.water?.remainingMs === 0 || pool.slots.some((s) => s.status === 'growing' && s.dirtySinceMs != null);
}

// 显示与扣费共用同一百分比，满水质时连续点击不会重复扣费。
export function pondWaterPercent(pool) {
  if (isPondDirty(pool)) return 0;
  const { remainingMs, capacityMs } = pool.water;
  return Math.max(remainingMs <= capacityMs / 4 ? 1 : 26, Math.round(100 * remainingMs / capacityMs));
}

export function canUsePondPurifier(pool) {
  return Math.round(100 * pool.water.remainingMs / (POND_PURIFIER_HOURS * HOUR_MS)) < 100;
}

export function cleanPondWater(pool, poolId, nowMs, purifier) {
  const fresh = freshPondWater(poolId, purifier);
  const previous = pool.water;
  if (!purifier && previous.capacityMs > fresh.capacityMs && previous.remainingMs > 0) {
    // 普通清塘只补基础时长，按比例保留尚未用完的净水剂加成。
    const bonus = (previous.capacityMs - fresh.capacityMs) * previous.remainingMs / previous.capacityMs;
    fresh.capacityMs += Math.round(bonus);
    fresh.remainingMs = fresh.capacityMs;
  }
  pool.water = fresh;
  for (const slot of pool.slots) {
    if (slot.status !== 'growing') continue;
    if (slot.dirtySinceMs != null && nowMs - slot.dirtySinceMs >= POND_DIRTY_PENALTY_HOURS * HOUR_MS) slot.dirtyYieldPenalty = true;
    slot.dirtySinceMs = null;
  }
}

// 旧版按养殖位定时变脏。并行养殖取最长已养时长，不叠加；保留净水剂期限及已发生的停长。
export function migratePondWater(pool, poolId, nowMs) {
  if (pool.water) return false;
  const water = freshPondWater(poolId);
  const growing = pool.slots.filter((s) => s.status === 'growing');
  let used = 0;
  let protectedMs = 0;
  for (const slot of growing) {
    const left = slot.nextDirtyAt - nowMs;
    const oldInterval = Math.max(3, slot.batchHours * 0.6) * HOUR_MS;
    const elapsed = Math.max(0, nowMs - slot.startedAt);
    if (slot.nextDirtyAt - slot.startedAt >= DAY_MS && left > 0) protectedMs = Math.max(protectedMs, left);
    const sinceClean = slot.nextDirtyAt > slot.startedAt + oldInterval * 1.15 + 1
      ? Math.max(0, oldInterval - left) : elapsed;
    used = Math.max(used, sinceClean);
  }
  if (isPondDirty(pool)) {
    water.remainingMs = 0;
    for (const slot of growing) slot.dirtySinceMs ??= nowMs;
  } else if (protectedMs > 0) {
    water.capacityMs = Math.max(POND_PURIFIER_HOURS * HOUR_MS, protectedMs);
    water.remainingMs = protectedMs;
  } else {
    water.remainingMs = Math.max(1, water.capacityMs - used);
  }
  pool.water = water;
  return true;
}

export function createEmptyPondSlot(id) {
  return {
    id, status: 'empty', fishId: null, baitId: null, batchHours: 0, startedAt: 0,
    grownMs: 0, readyAt: 0, spoilAt: 0, waterQuality: 100, dirtySinceMs: null,
    nextDirtyAt: 0, dirtyYieldPenalty: false, eventTriggered: null, autoRepeat: false,
    readySizeType: null, readyWeightKg: null, lastAutoHarvest: null,
  };
}

/** 老存档设施保底升级：餐厅补齐 3 口灶台与 3 格橱窗、食品/复合加工线补齐 2 工位、鱼塘三池补齐 2 养殖位（幂等） */
export function upgradeLegacyRestaurantState(state) {
  const rest = state?.restaurant;
  if (!rest || typeof rest !== 'object') return false;
  let changed = false;
  if (Array.isArray(rest.stoves) && rest.stoves.length < 3) {
    const usedIds = new Set(rest.stoves.map((s) => Number(s?.id)).filter(Number.isInteger));
    let nextId = 0;
    while (rest.stoves.length < 3) {
      while (usedIds.has(nextId)) nextId += 1;
      usedIds.add(nextId);
      rest.stoves.push({
        id: nextId,
        status: 'idle',
        recipeId: null,
        batches: 1,
        startedAt: 0,
        readyAt: 0,
        burnAt: 0,
        reserveShowcase: false,
        qualityScore: 0,
        readyQuality: null,
        readyServings: 0,
        readyUnitPrice: 0,
        readyUnitCost: 0,
        readyMasteryXp: 0,
      });
      nextId += 1;
      changed = true;
    }
  }
  if (!rest.reserveDefaultMigrated && Array.isArray(rest.stoves)) {
    for (const s of rest.stoves) {
      if (s && s.reserveShowcase) s.reserveShowcase = false;
    }
    rest.reserveDefaultMigrated = true;
    changed = true;
  }
  // 迁移老存档已出锅的待端菜：按原出锅时刻补齐新版保底 6h（或 2 倍做菜时长）保护期限，保留原本更长的期限
  if (Array.isArray(rest.stoves)) {
    const hasCooking1 = (state.pets || []).some(
      (p) => p && p.status === 'station' && !p.sick && (p.stamina || 0) > 5 && p.stationRole?.area === 'kitchen' && (p.certs?.cooking || 0) >= 1,
    );
    for (const s of rest.stoves) {
      if (!s || s.status !== 'ready' || !s.recipeId) continue;
      if (rest.warmerUnlocked) {
        if (s.burnAt > 0) {
          s.burnAt = 0;
          changed = true;
        }
        continue;
      }
      if (s.burnAt > 0 && s.readyAt > 0) {
        const rec = RECIPES[s.recipeId];
        if (!rec) continue;
        const cookMs = rec.hours * (s.batches || 1) * HOUR_MS;
        const baseGrace = Math.max(STOVE_BURN_MIN_HOURS * HOUR_MS, cookMs * STOVE_BURN_COOK_MULT);
        const minBurnAt = s.readyAt + (hasCooking1 ? Math.round(baseGrace * 1.25) : baseGrace);
        if (s.burnAt < minBurnAt) {
          s.burnAt = minBurnAt;
          changed = true;
        }
      }
    }
  }
  const showcase = rest.showcase;
  if (showcase && typeof showcase === 'object') {
    const tierCfg = EXPANSION_COSTS.showcaseTiers[(showcase.salesTier || 1) - 1] || EXPANSION_COSTS.showcaseTiers[0];
    if (tierCfg && (Number(showcase.maxSlots) || 0) < tierCfg.slots) {
      showcase.maxSlots = tierCfg.slots;
      changed = true;
    }
    if ((Number(showcase.slotCapacity) || 0) < SHOWCASE_SLOT_CAPACITY) {
      showcase.slotCapacity = SHOWCASE_SLOT_CAPACITY;
      changed = true;
    }
  }
  const prepCab = rest.prepCabinet;
  if (prepCab && typeof prepCab === 'object' && (Number(prepCab.maxItems) || 0) < PREP_CABINET_CAPACITY) {
    prepCab.maxItems = PREP_CABINET_CAPACITY;
    changed = true;
  }
  // 加工线：食品线/复合线保底 2 并行槽位
  if (state?.processing && typeof state.processing === 'object') {
    for (const lineKey of ['food', 'compound']) {
      const line = state.processing[lineKey];
      if (line && typeof line === 'object' && (Number(line.maxSlots) || 1) < 2) {
        line.maxSlots = 2;
        // 从上次结算时刻启用新增工位，不能等老任务完工或下次刷新才开工。
        pumpProcessingLine(state, lineKey, state.lastSettledAt);
        changed = true;
      }
    }
  }
  // 鱼塘：三池默认自带 2 养殖位
  if (state?.ponds && typeof state.ponds === 'object') {
    for (const poolId of ['shallow', 'flowing', 'deep_sea']) {
      const pool = state.ponds[poolId];
      if (!pool || typeof pool !== 'object' || !Array.isArray(pool.slots)) continue;
      if ((Number(pool.maxSlots) || 1) < 2) {
        pool.maxSlots = 2;
        changed = true;
      }
      if (pool.slots.length === 1 && pool.maxSlots === 2) {
        pool.slots.push(createEmptyPondSlot(1));
        changed = true;
      }
      if (migratePondWater(pool, poolId, state.lastSettledAt)) changed = true;
      for (const slot of pool.slots) {
        if (slot && slot.status !== 'growing' && slot.dirtySinceMs !== null) {
          slot.dirtySinceMs = null;
          changed = true;
        }
      }
    }
  }
  if (Array.isArray(state?.animals)) {
    const refMs = Number(state.lastSettledAt) || 0;
    for (const a of state.animals) {
      if (a && a.hungrySinceMs !== null && refMs > 0 && (a.fedUntilMs || 0) > refMs) {
        a.hungrySinceMs = null;
        changed = true;
      }
    }
  }
  return changed;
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

/** 计算咪芽打工加成工资与带回特产（证书+热心性格+对口天赋+熟练度+家具加法封顶 80%） */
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
  const persBonus = pet.personality === 'warmhearted' ? 0.10 : 0;
  const talentBonus = job.goodTalents.some((t) => (pet.talents || []).includes(t)) ? 0.15 : 0;
  const profHours = getPetJobHours(pet, jobId);
  const profBonus = getJobProficiencyTier(profHours).payBonus;
  const furEffects = getManorFurnitureEffects(state);
  const furBonus = furEffects.jobPayBonus || 0;

  const totalBonus = Math.min(0.80, certBonus + persBonus + talentBonus + profBonus + furBonus);
  const wage = Math.round(basePay * (1 + totalBonus));
  const perkItemId = job.perkItemId || null;
  const perkQty = perkItemId ? (Number(job.perkQty?.[hours]) || 0) : 0;
  return { ok: true, basePay, totalBonus, wage, certBonus, persBonus, talentBonus, profBonus, furBonus, perkItemId, perkQty };
}
