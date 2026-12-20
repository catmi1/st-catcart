const query = new URL(import.meta.url).search;
const { ANIMALS, ANIMAL_PERSONALITIES, FEED_TROUGH_LEVELS, ANIMAL_DIET_ITEMS, ITEMS } = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { HOUR_MS, DAY_MS, getDayKey, getTotalInventory, getAvailableInventory, consumeInventory } = await import(new URL(`./helpers.js${query}`, import.meta.url).href);

/** 计算动物当前生命周期阶段 */
export function getAnimalCurrentStage(animal, nowMs) {
  const sp = ANIMALS[animal.speciesId];
  if (!sp) return 'young';
  const ageDays = Math.max(0, (nowMs - animal.bornAt) / DAY_MS);
  const [juv, young, prime] = sp.lifeDays;
  if (ageDays < juv) return 'juvenile';
  if (ageDays < young) return 'young';
  if (ageDays < prime) return 'prime';
  return 'elder';
}

export function isAnimalAgedOut(animal, nowMs) {
  const sp = ANIMALS[animal.speciesId];
  if (!sp) return false;
  const ageDays = Math.max(0, (nowMs - animal.bornAt) / DAY_MS);
  return ageDays >= sp.lifeDays[3];
}

/** 判断是否处于断粮停产状态 */
export function getAnimalFeedHours(animal, itemId) {
  const opts = ANIMAL_DIET_ITEMS[ANIMALS[animal.speciesId]?.diet] || [];
  const hit = opts.find((o) => o.itemId === itemId);
  return hit ? { hours: hit.hours, fineBonus: hit.fineBonus } : null;
}

export function getStationedRanchPets(state) {
  return (state.pets || []).filter((p) => p.status === 'station' && !p.sick && (p.stamina || 0) > 5 && p.stationRole?.area === 'ranch');
}

export function getStationedKitchenPets(state) {
  return (state.pets || []).filter((p) => p.status === 'station' && !p.sick && (p.stamina || 0) > 5 && p.stationRole?.area === 'kitchen');
}

export function canStationHelperFeedAnimal(state, animal, nowMs) {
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

export function tryFeedAnimalAtTime(state, animal, nowMs, briefCtx, opts = {}) {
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
