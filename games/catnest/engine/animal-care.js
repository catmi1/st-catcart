const query = new URL(import.meta.url).search;
const { getActiveStationPets, getStationSpeedBonus, ANIMALS, ANIMAL_PERSONALITIES, FEED_TROUGH_LEVELS, ANIMAL_DIET_ITEMS } = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { HOUR_MS, DAY_MS, getAvailableInventory, consumeInventory } = await import(new URL(`./helpers.js${query}`, import.meta.url).href);

export function pondWaterFactor(state) {
  const pondPets = getStationedPondPets(state);
  let bonus = 0;
  if (pondPets.some((p) => p.certs?.husbandry >= 1)) bonus += 0.15;
  if (pondPets.some((p) => p.personality === 'tidy')) bonus += 0.12;
  return 1 + bonus;
}

export function pondWaterLeftMs(pool, factor) {
  return pool.water.remainingMs > 0 ? Math.max(1, Math.round(pool.water.remainingMs * factor)) : 0;
}

// 保留旧版养殖位字段，便于切换正式版。新逻辑始终读取塘里的水。
export function syncPondWaterSlots(pool, nowMs, factor) {
  const left = pondWaterLeftMs(pool, factor);
  for (const slot of pool.slots) {
    if (slot.status !== 'growing') continue;
    slot.waterQuality = 100 * pool.water.remainingMs / pool.water.capacityMs;
    slot.nextDirtyAt = nowMs + left;
    if (left === 0) slot.dirtySinceMs ??= nowMs;
  }
}

/** 计算动物有效成长毫秒数（促长只缩减幼年期，不透支成年后寿命） */
export function getAnimalEffectiveAgeMs(animal, nowMs) {
  const sp = ANIMALS[animal.speciesId];
  const rawMs = Math.max(0, nowMs - animal.bornAt);
  const boostCapMs = sp ? sp.lifeDays[0] * DAY_MS : 0;
  const boostMs = Math.min(boostCapMs, Math.max(0, Number(animal.growthBoostMs) || 0));
  return rawMs + boostMs;
}

/** 计算幼年动物距离成年的剩余毫秒数（已成年返回 0） */
export function getAnimalJuvenileRemainMs(animal, nowMs) {
  const sp = ANIMALS[animal.speciesId];
  if (!sp) return 0;
  const juvMs = sp.lifeDays[0] * DAY_MS;
  const remain = juvMs - getAnimalEffectiveAgeMs(animal, nowMs);
  return remain <= 1 ? 0 : remain;
}

/** 计算动物当前生命周期阶段 */
export function getAnimalCurrentStage(animal, nowMs) {
  const sp = ANIMALS[animal.speciesId];
  if (!sp) return 'young';
  const effMs = getAnimalEffectiveAgeMs(animal, nowMs);
  const [juv, young, prime] = sp.lifeDays;
  if (juv * DAY_MS - effMs > 1) return 'juvenile';
  const ageDays = effMs / DAY_MS;
  if (ageDays < young) return 'young';
  if (ageDays < prime) return 'prime';
  return 'elder';
}

export function getAnimalLifePercent(animal, nowMs) {
  const sp = ANIMALS[animal.speciesId];
  if (!sp) return 100;
  const lifespan = sp.lifeDays[3] * DAY_MS;
  return 100 * Math.max(0, lifespan - getAnimalEffectiveAgeMs(animal, nowMs)) / lifespan;
}

export function isAnimalAgedOut(animal, nowMs) {
  return getAnimalLifePercent(animal, nowMs) === 0;
}

/** 该物种吃一份指定饲料可维持的小时数和品质加成 */
export function getAnimalFeedHours(animal, itemId) {
  const opts = ANIMAL_DIET_ITEMS[ANIMALS[animal.speciesId]?.diet] || [];
  const hit = opts.find((o) => o.itemId === itemId);
  return hit ? { hours: hit.hours, fineBonus: hit.fineBonus } : null;
}

export const getStationedRanchPets = state => getActiveStationPets(state, 'ranch');
export const getStationedPondPets = state => getActiveStationPets(state, 'pond');
export const getStationedKitchenPets = state => getActiveStationPets(state, 'kitchen');

// 旧档只记录总数，未单列的均为普通品质。自动消耗与手动取回都先用普通粮。
export function takeTroughFeed(state, itemId, qty) {
  const stock = state.feedTroughStock[itemId];
  const grades = state.feedTroughQuality?.[itemId];
  const normal = Math.min(qty, stock - (grades?.fine || 0) - (grades?.prime || 0));
  const fine = Math.min(qty - normal, grades?.fine || 0);
  const prime = qty - normal - fine;
  if (grades) {
    grades.fine -= fine;
    grades.prime -= prime;
    if (!grades.fine && !grades.prime) delete state.feedTroughQuality[itemId];
  }
  if (stock === qty) delete state.feedTroughStock[itemId];
  else state.feedTroughStock[itemId] -= qty;
  return { normal, fine, prime };
}

export function canFeedFromTrough(state, animal) {
  const diet = ANIMALS[animal.speciesId]?.diet;
  return state.feedTroughUnlocked && state.feedTroughLevel > 0
    && (ANIMAL_DIET_ITEMS[diet] || []).some(({ itemId }) => state.feedTroughStock?.[itemId] > 0);
}

export function canStationHelperFeedAnimal(state, animal, nowMs) {
  const sp = ANIMALS[animal.speciesId];
  if (!sp) return false;
  const rule = state.animalFeedRules?.[animal.speciesId] || { allowSubstitute: true };
  const dietOpts = ANIMAL_DIET_ITEMS[sp.diet] || [];
  if (canFeedFromTrough(state, animal)) return true;
  if (
    sp.diet === 'poultry'
    && state.insectBox?.unlocked
    && (state.insectBox.count || 0) > 0
    && state.inventoryRules?.live_bug?.mode !== 'lock'
  ) {
    return true;
  }
  for (const o of dietOpts) {
    if (getAvailableInventory(state, o.itemId) >= 1) return true;
    if (rule.allowSubstitute === false) break;
  }
  return false;
}

export function getAnimalJuvenileSpeed(state, ranchPets = getStationedRanchPets(state)) {
  const base = 1 + getStationSpeedBonus(state, 'ranch');
  const gentle = (ranchPets || []).some((p) => (p.talents || []).includes('gentle_care')) ? 0.10 : 0;
  return base + gentle;
}

export function estimateAnimalProduceAt(state, animal, nowMs, ranchPets = getStationedRanchPets(state)) {
  const nextAt = animal?.nextProduceAt || 0;
  if (!nextAt || nextAt <= nowMs) return nextAt || nowMs;
  const ranchSpeed = 1 + getStationSpeedBonus(state, 'ranch');
  const juvSpeed = getAnimalJuvenileSpeed(state, ranchPets);
  const remProd = Math.max(0, nextAt - nowMs);
  const juvRem = getAnimalJuvenileRemainMs(animal, nowMs);
  if (juvRem <= 0 || juvSpeed === ranchSpeed) {
    return nowMs + Math.ceil(remProd / ranchSpeed);
  }
  if (remProd <= juvRem) {
    return nowMs + Math.ceil(remProd / juvSpeed);
  }
  const juvWall = Math.ceil(juvRem / juvSpeed);
  const adultWall = Math.ceil((remProd - juvRem) / ranchSpeed);
  return nowMs + juvWall + adultWall;
}

export function getEffectiveFeedHours(state, animal, hours, ranchPets = getStationedRanchPets(state)) {
  const feedFactor = ANIMAL_PERSONALITIES[animal.personality]?.feedFactor || 1;
  const saver = ranchPets.some((p) => p.talents?.includes('feed_saver'));
  const steady = ranchPets.some((p) => p.personality === 'steady');
  const certified = ranchPets.some((p) => p.certs?.husbandry >= 1);
  return hours / feedFactor * (saver ? 1.10 : 1) * (steady ? 1.10 : 1) * (certified ? 1.15 : 1);
}

export function tryFeedAnimalAtTime(state, animal, nowMs, briefCtx, opts = {}) {
  const sp = ANIMALS[animal.speciesId];
  if (!sp) return false;
  const troughLv = Number(state.feedTroughLevel) || 0;
  const troughOnly = Boolean(opts.troughOnly);
  const byStationPet = Boolean(opts.byStationPet);
  if (troughOnly && troughLv <= 0) return false;

  const troughCfg = troughLv > 0 ? FEED_TROUGH_LEVELS[troughLv - 1] : null;
  const troughHours = troughCfg?.hours || 48;
  if (!state.feedTroughStock || typeof state.feedTroughStock !== 'object') {
    state.feedTroughStock = {};
  }

  const dietOpts = ANIMAL_DIET_ITEMS[sp.diet] || [];
  const ranchPets = opts.ranchPets || getStationedRanchPets(state);

  let fedAny = false;
  const targetUntil = nowMs + troughHours * HOUR_MS;
  const wasHungry = animal.fedUntilMs <= nowMs || animal.hungrySinceMs !== null;

  while (animal.fedUntilMs < targetUntil) {
    let chosen = null;

    // 1) 自动饲料槽（已花钱解锁）：只吃玩家手动填进槽里的对应口粮，绝不自己翻仓库或扣金币
    if (troughLv > 0) {
      for (const o of dietOpts) {
        if ((Number(state.feedTroughStock[o.itemId]) || 0) >= 1) {
          chosen = { ...o, source: 'trough' };
          break;
        }
      }
    }

    // 2) 仅持牧渔初级证的驻场小宠（花钱考证解锁）在槽内无粮时，才帮主人从诱虫箱/仓库取粮喂动物
    if (!chosen && byStationPet && !troughOnly) {
      const rule = state.animalFeedRules?.[animal.speciesId] || { allowSubstitute: true };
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
          if (rule.allowSubstitute === false) break;
        }
      }
    }

    if (!chosen) break;

    if (chosen.source === 'trough') {
      takeTroughFeed(state, chosen.itemId, 1);
    } else if (chosen.source === 'insect_box') {
      if (!state.insectBox || (state.insectBox.count || 0) < 1) break;
      state.insectBox.count -= 1;
    } else if (chosen.source === 'inventory') {
      if (!consumeInventory(state, chosen.itemId, 1, 'normal', false).ok) break;
    }

    const effectiveHours = getEffectiveFeedHours(state, animal, chosen.hours, ranchPets);
    animal.fedUntilMs = Math.min(targetUntil, Math.round(Math.max(nowMs, animal.fedUntilMs) + effectiveHours * HOUR_MS));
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
