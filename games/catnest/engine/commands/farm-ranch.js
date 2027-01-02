const query = new URL(import.meta.url).search;
const {
  formatHoursShort, getActiveStationPets, CROPS, FERTILIZERS, ANIMALS, ANIMAL_PERSONALITIES, ANIMAL_GROWTH_ITEMS, INSECT_BOX_LEVELS, FEED_TROUGH_LEVELS,
  ANIMAL_DIET_ITEMS, POND_POOLS, POND_CLEAN_COST, POND_PURIFIER_HOURS, AQUATICS, BAITS, ITEMS,
} = await import(new URL(`../../data.js${query}`, import.meta.url).href);
const {
  HOUR_MS, DAY_MS, createEmptyPondSlot, isPondDirty, pondWaterPercent, canUsePondPurifier, cleanPondWater, nextSeeded, getDayKey, makeUid, addInventory, getAvailableInventory,
  consumeInventory, refundConsumedLog, getManorFurnitureEffects, getMapPermBonuses,
} = await import(new URL(`../helpers.js${query}`, import.meta.url).href);
const { clampGoldInput } = await import(new URL(`../validate.js${query}`, import.meta.url).href);
const {
  getAnimalCurrentStage, getAnimalJuvenileRemainMs, getAnimalFeedHours, getEffectiveFeedHours, pondWaterFactor, syncPondWaterSlots, takeTroughFeed,
} = await import(new URL(`../animal-care.js${query}`, import.meta.url).href);
const {
  addXp, resetPlotToEmpty, harvestPlotInternal, plantPlotInternal, harvestPondSlotInternal,
} = await import(new URL(`../domain-ops.js${query}`, import.meta.url).href);
const {
  getFarmAutoConfig, runImmediatePetAutomation,
} = await import(new URL(`../automation.js${query}`, import.meta.url).href);

function getPlotWaterIntervalHours(plot, state) {
  const fert = plot.fertilizerId ? FERTILIZERS[plot.fertilizerId] : null;
  const hasMoistureKeeper = state && getActiveStationPets(state, 'farm').some((p) => p.talents?.includes('leaf_bug_sense'));
  return Math.max(4, Math.min(24, (plot.batchHours || 1) * 0.5) / (fert?.waterNeedFactor || 1)) * (hasMoistureKeeper ? 1.25 : 1);
}

function feedFromInventory(state, a, requestedItemId, t) {
  const sp = ANIMALS[a.speciesId];
  const opts = ANIMAL_DIET_ITEMS[sp.diet] || [];
  const feedId = requestedItemId || opts.find((o) => getAvailableInventory(state, o.itemId) > 0)?.itemId;
  if (!feedId) return '仓库暂无对应口粮';
  const info = getAnimalFeedHours(a, feedId);
  if (!info) return '该物种不吃此饲料';
  const troughLv = Number(state.feedTroughLevel) || 0;
  const troughHours = (troughLv > 0 ? FEED_TROUGH_LEVELS[troughLv - 1]?.hours : 48) || 48;
  if (Math.round((a.fedUntilMs - t) / HOUR_MS) >= troughHours) return '已经吃得很饱了';
  if (!consumeInventory(state, feedId, 1, 'normal', false).ok) return '口粮不足或受保护';
  const effHours = getEffectiveFeedHours(state, a, info.hours);
  const wasHungry = a.fedUntilMs <= t || a.hungrySinceMs !== null;
  a.fedUntilMs = Math.min(t + troughHours * HOUR_MS, Math.round(Math.max(t, a.fedUntilMs) + effHours * HOUR_MS));
  a.hungrySinceMs = null;
  a.lastFeedFineBonus = info.fineBonus;
  if (wasHungry && a.nextProduceAt <= t) {
    const rem = (a.produceRemainingMs != null && a.produceRemainingMs > 0)
      ? a.produceRemainingMs
      : sp.cycleHours * HOUR_MS;
    a.nextProduceAt = t + rem;
  }
  a.produceRemainingMs = null;
  return null;
}

export const farmCommands = {
  // 菜园
  plant_crop({ state, command, t, fail, succeed }) {
    const plot = state.plots.find((p) => p.id === command.plotId);
    if (!plot) return fail('地块不存在');
    const hasFarmingMaster = (state.pets || []).some((p) => (p.certs?.farming || 0) >= 4);
    const autoRepeat = Boolean(command.autoRepeat) && hasFarmingMaster;
    const res = plantPlotInternal(
      state,
      plot,
      command.cropId,
      Number(command.batchHours) || 0,
      command.fertilizerId || null,
      Boolean(command.antiBug),
      autoRepeat,
      t
    );
    if (!res.ok) return fail(res.reason);
    if (autoRepeat) {
      plot.autoPlan = {
        enabled: true,
        cropId: plot.cropId,
        batchHours: plot.batchHours,
        fertilizerId: plot.fertilizerId || null,
        antiBug: Boolean(plot.antiBug),
      };
    }
    return succeed(`已播下${CROPS[command.cropId].name}`);
  },

  water_plot({ state, command, t, fail, succeed }) {
    const plot = state.plots.find((p) => p.id === command.plotId);
    if (!plot || plot.status !== 'growing') return fail('无需浇水');
    plot.waterLevel = 1;
    plot.nextWaterDryAt = t + getPlotWaterIntervalHours(plot, state) * HOUR_MS;
    return succeed('已浇水');
  },

  water_all_plots({ state, command, t, fail, succeed }) {
    if (!state.furniture?.tool_cabinet?.built) return fail('需先建造家具「四格工具柜」解锁一键全浇');
    let count = 0;
    for (const plot of state.plots) {
      if (plot.status === 'growing' && plot.waterLevel <= 0) {
        plot.waterLevel = 1;
        plot.nextWaterDryAt = t + getPlotWaterIntervalHours(plot, state) * HOUR_MS;
        count += 1;
      }
    }
    return succeed(`已浇水 ${count} 块地`);
  },

  fertilize_plot({ state, command, t, fail, succeed }) {
    const plot = state.plots.find((p) => p.id === command.plotId);
    if (!plot || plot.status !== 'growing') return fail('仅生长中的地块可追肥');
    if (plot.fertilizerId) return fail('本批作物已施过肥');
    const fertId = String(command.fertilizerId || '');
    const fert = FERTILIZERS[fertId];
    if (!fert) return fail('未知肥料');
    if ((fert.unlockLevel || 1) > state.level) return fail(`需要庄园 Lv.${fert.unlockLevel}`);
    const hasMoistureKeeper = getActiveStationPets(state, 'farm').some((p) => p.talents?.includes('leaf_bug_sense'));
    const hasFertStock = getAvailableInventory(state, fert.id) >= 1;
    const savedFert = hasFertStock && hasMoistureKeeper && nextSeeded(state).chance(0.15);
    if (!savedFert && !consumeInventory(state, fert.id, 1, 'normal', false).ok) return fail(`${fert.name}不足或受保护`);
    plot.fertilizerId = fert.id;
    if ((fert.waterNeedFactor || 1) < 1 && plot.waterLevel > 0) {
      plot.nextWaterDryAt = Math.max(plot.nextWaterDryAt || 0, t + getPlotWaterIntervalHours(plot, state) * HOUR_MS);
    }
    return succeed(savedFert ? `已追施 ${fert.name}（润土护苗省下 1 份肥料）` : `已追施 ${fert.name}`);
  },

  debug_plot({ state, command, t, fail, succeed }) {
    const plot = state.plots.find((p) => p.id === command.plotId);
    if (!plot || !plot.hasBug) return fail('当前无虫害');
    if (plot.status !== 'growing') return fail('作物已成熟，无法再除虫');
    plot.hasBug = false;
    plot.bugAt = 0;
    addInventory(state, 'live_bug', 1, 'normal');
    return succeed('已除虫并获得活虫 ×1');
  },

  debug_all_plots({ state, command, t, fail, succeed }) {
    if (!state.furniture?.tool_cabinet?.built) return fail('需先建造家具「四格工具柜」解锁一键除虫');
    let bugs = 0;
    for (const plot of state.plots) {
      if (plot.status === 'growing' && plot.hasBug) {
        plot.hasBug = false;
        plot.bugAt = 0;
        bugs += 1;
      }
    }
    if (bugs > 0) addInventory(state, 'live_bug', bugs, 'normal');
    return succeed(`除虫获得活虫 ×${bugs}`);
  },

  spray_plot({ state, command, t, fail, succeed }) {
    const plot = state.plots.find((p) => p.id === command.plotId);
    if (!plot || plot.status !== 'growing') return fail('仅生长中的作物可喷杀虫剂');
    if (plot.antiBug) return fail('本批作物已喷过杀虫剂');
    if (!consumeInventory(state, 'anti_bug_powder', 1, 'normal', false).ok) {
      return fail('杀虫剂不足或受保护');
    }
    const hadBug = Boolean(plot.hasBug);
    plot.hasBug = false;
    plot.antiBug = true;
    plot.bugAt = 0;
    return succeed(hadBug ? '已喷杀虫剂，虫害已清除且本批不再长虫' : '已喷杀虫剂，本批作物不再长虫');
  },

  harvest_plot({ state, command, t, fail, succeed }) {
    const plot = state.plots.find((p) => p.id === command.plotId);
    if (!plot || plot.status !== 'mature') return fail('尚未成熟');
    if (command.replant && !state.furniture?.tool_cabinet?.built) return fail('建造四格工具柜后可收后再种');
    const res = harvestPlotInternal(state, plot, t);
    if (command.replant && res) {
      plantPlotInternal(state, plot, res.cropId, res.prevBatchHours, null, false, res.prevAutoRepeat, t);
    }
    return succeed(`收获 ${res.cropName} ×${res.qty}`);
  },

  harvest_all_plots({ state, command, t, fail, succeed }) {
    if (!state.furniture?.tool_cabinet?.built) return fail('需先建造家具「四格工具柜」解锁菜园一键全收');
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
  },

  clear_withered_plot({ state, command, t, fail, succeed }) {
    const plot = state.plots.find((p) => p.id === command.plotId);
    if (!plot || plot.status !== 'withered') return fail('地块未枯萎');
    resetPlotToEmpty(plot, false);
    addInventory(state, 'basic_compost', 1, 'normal');
    return succeed('已清理枯萎作物，回收基础堆肥 ×1');
  },

  uproot_plot({ state, command, t, fail, succeed }) {
    const plot = state.plots.find((p) => p.id === command.plotId);
    if (!plot || plot.status !== 'growing') return fail('仅生长中的地块可拔除');
    const cropName = CROPS[plot.cropId]?.name || plot.cropId;
    resetPlotToEmpty(plot, false);
    const pausedPlan = Boolean(plot.autoPlan?.enabled);
    if (pausedPlan) plot.autoPlan.enabled = false;
    return succeed(`已拔除「${cropName}」（种子与肥药不退${pausedPlan ? '，已暂停该地块自动播种' : ''}）`);
  },

  set_plot_auto_repeat({ state, command, t, fail, succeed }) {
    const plot = state.plots.find((p) => p.id === command.plotId);
    if (!plot) return fail('地块不存在');
    const nextVal = Boolean(command.autoRepeat);
    if (nextVal) {
      const hasFarmingMaster = (state.pets || []).some((p) => (p.certs?.farming || 0) >= 4);
      if (!hasFarmingMaster) return fail('需持有农艺大师证方可开启自动续种');
    }
    plot.autoRepeat = nextVal;
    return succeed('已更新续种设置');
  },

  set_plot_auto_plan({ state, command, t, fail, succeed }) {
    const plot = state.plots.find((p) => p.id === Number(command.plotId));
    if (!plot) return fail('地块不存在');
    if (command.clear) {
      plot.autoPlan = null;
      plot.autoRepeat = false;
      return succeed(`已清空 #${plot.id + 1} 地块自动播种计划`);
    }
    const prev = plot.autoPlan || null;
    const enabled = command.enabled === undefined ? Boolean(prev?.enabled ?? true) : Boolean(command.enabled);
    if (enabled) {
      const hasFarmingMaster = (state.pets || []).some((p) => (p.certs?.farming || 0) >= 4);
      if (!hasFarmingMaster) return fail('需先让小宠考取农艺大师(4级)证方可开启自动播种');
    }
    const cropId = String(command.cropId || prev?.cropId || plot.cropId || '');
    const crop = CROPS[cropId];
    if (!crop) return fail('请选择要自动播种的作物');
    if (crop.unlockLevel > (state.level || 1)) return fail(`需要庄园 Lv.${crop.unlockLevel}`);
    if (crop.rare && !state.expeditions?.permanentDiscoveries?.crops?.includes(crop.id) && getAvailableInventory(state, `seed_${crop.id}`) <= 0) {
      return fail(`尚未发现珍稀作物「${crop.name}」`);
    }
    const reqHours = Number(command.batchHours ?? prev?.batchHours ?? plot.batchHours ?? crop.baseHours);
    const batchHours = crop.batches.includes(reqHours) ? reqHours : crop.baseHours;
    const rawFert = command.fertilizerId !== undefined ? command.fertilizerId : (prev?.fertilizerId ?? null);
    const fertilizerId = rawFert && FERTILIZERS[rawFert] && FERTILIZERS[rawFert].unlockLevel <= (state.level || 1)
      ? String(rawFert)
      : null;
    const antiBug = command.antiBug !== undefined ? Boolean(command.antiBug) : Boolean(prev?.antiBug);

    plot.autoPlan = {
      enabled,
      cropId: crop.id,
      batchHours,
      fertilizerId,
      antiBug,
    };
    plot.autoRepeat = enabled;
    const autoRes = enabled ? runImmediatePetAutomation(state, t) : { planted: 0 };
    return succeed(
      enabled
        ? `#${plot.id + 1} 地块已设为自动种「${crop.name} (${formatHoursShort(batchHours)})」${autoRes.planted > 0 ? '，小宠已立即播下' : ''}`
        : `已暂停 #${plot.id + 1} 地块自动播种`,
    );
  },

  set_farm_auto_config({ state, command, t, fail, succeed }) {
    const prev = getFarmAutoConfig(state);
    const autoBuySeeds = command.autoBuySeeds !== undefined ? Boolean(command.autoBuySeeds) : prev.autoBuySeeds;
    if (autoBuySeeds) {
      const hasFarmingMaster = (state.pets || []).some((p) => (p.certs?.farming || 0) >= 4);
      if (!hasFarmingMaster) return fail('需先让小宠考取农艺大师(4级)证');
    }
    const minReserveGold = command.minReserveGold !== undefined
      ? clampGoldInput(command.minReserveGold, prev.minReserveGold)
      : prev.minReserveGold;
    state.farmAutoConfig = { autoBuySeeds, minReserveGold };
    if (autoBuySeeds) runImmediatePetAutomation(state, t);
    return succeed(
      autoBuySeeds
        ? `已允许补买普通种子（金币保底线 ${minReserveGold} 金）`
        : '已关闭自动补买种子（仅用仓库库存）',
    );
  },

  // 牧场 & 诱虫箱
  buy_animal({ state, command, t, fail, succeed }) {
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
  },

  feed_animal({ state, command, t, fail, succeed }) {
    const a = state.animals.find((x) => x.uid === command.animalUid);
    if (!a) return fail('动物不存在');
    const error = feedFromInventory(state, a, command.feedItemId, t);
    if (error) return fail(error);
    return succeed(`已喂食 ${a.name}`);
  },

  feed_all_animals({ state, command, t, fail, succeed }) {
    if (!state.furniture?.round_mat?.built) return fail('需先建造家具「圆绒食垫」解锁牧场一键全喂');
    let fedCount = 0;
    // 玩家主动全喂与逐只手动喂食相同，每只至多用一份仓库口粮，保留槽内储备。
    for (const a of state.animals) {
      if (command.speciesId && a.speciesId !== command.speciesId) continue;
      if (!feedFromInventory(state, a, null, t)) fedCount += 1;
    }
    if (!fedCount) return fail('没有可喂的动物，请检查余粮和仓库保护');
    return succeed(`已为 ${fedCount} 只动物各喂 1 份仓库口粮`);
  },

  clean_animal({ state, command, t, fail, succeed }) {
    const a = state.animals.find((x) => x.uid === command.animalUid);
    if (!a) return fail('动物不存在');
    a.cleanliness = 100;
    a.dirtyCheckAt = 0;
    return succeed(`已清洁 ${a.name}`);
  },

  clean_all_animals({ state, command, t, fail, succeed }) {
    if (!state.furniture?.paw_basin?.built) return fail('需先建造家具「浅水洗爪盆」解锁牧场一键全洗');
    for (const a of state.animals) {
      a.cleanliness = 100;
      a.dirtyCheckAt = 0;
    }
    return succeed('已全部清洁');
  },

  heal_animal({ state, command, t, fail, succeed }) {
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
  },

  boost_animal_growth({ state, command, t, fail, succeed }) {
    const a = state.animals.find((x) => x.uid === command.animalUid);
    if (!a) return fail('动物不存在');
    const sp = ANIMALS[a.speciesId];
    if (!sp) return fail('未知动物');
    const item = ANIMAL_GROWTH_ITEMS[String(command.itemId || '')];
    if (!item) return fail('未知促长道具');
    const remainBefore = getAnimalJuvenileRemainMs(a, t);
    if (remainBefore <= 0) {
      a.stage = getAnimalCurrentStage(a, t);
      return fail('该动物已成年，无需使用促长道具');
    }
    if (!consumeInventory(state, item.id, 1, 'normal', false).ok) {
      return fail(`${item.name}不足或已受保护`);
    }
    const juvMs = sp.lifeDays[0] * DAY_MS;
    const addMs = Math.min(remainBefore, item.growthHours * HOUR_MS);
    a.growthBoostMs = Math.min(juvMs, (Number(a.growthBoostMs) || 0) + addMs);
    const remainAfter = getAnimalJuvenileRemainMs(a, t);
    a.stage = getAnimalCurrentStage(a, t);
    if (remainAfter > 0) {
      a.nextProduceAt = t + remainAfter;
      if (a.hungrySinceMs !== null) a.produceRemainingMs = Math.max(1, remainAfter);
      const remHours = remainAfter / HOUR_MS;
      return succeed(`${a.name} 成长加速 +${formatHoursShort(item.growthHours)}（还需 ${formatHoursShort(remHours)} 成年）`);
    }
    a.stage = 'young';
    a.nextProduceAt = Math.min(a.nextProduceAt || (t + sp.cycleHours * HOUR_MS), t + sp.cycleHours * HOUR_MS);
    if (a.hungrySinceMs !== null) a.produceRemainingMs = Math.max(1, a.nextProduceAt - t);
    return succeed(`${a.name} 已成年进入青年期，开始按周期产出`);
  },

  collect_animal({ state, command, t, fail, succeed }) {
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
    a.lastAutoCollect = null;
    return succeed(`收取 ${ITEMS[sp.productId].name} ×${got}`);
  },

  collect_all_animals({ state, command, t, fail, succeed }) {
    if (!command.speciesId && !state.furniture?.tool_cabinet?.built) {
      return fail('需先建造家具「四格工具柜」解锁牧场一键全收');
    }
    let total = 0;
    for (const a of state.animals) {
      if (command.speciesId && a.speciesId !== command.speciesId) continue;
      const sp = ANIMALS[a.speciesId];
      let gotOne = 0;
      for (const q of ['normal', 'fine', 'prime']) {
        const n = a.pendingProducts[q] || 0;
        if (n > 0) {
          addInventory(state, sp.productId, n, q);
          a.pendingProducts[q] = 0;
          total += n;
          gotOne += n;
        }
      }
      if (gotOne > 0) a.lastAutoCollect = null;
    }
    if (command.speciesId) {
      if (total === 0) return fail('暂无可收产物');
      const prodName = ITEMS[ANIMALS[command.speciesId]?.productId]?.name || '产物';
      return succeed(`收取 ${prodName} ×${total}`);
    }
    return succeed(`共收取牧场产物 ×${total}`);
  },

  retire_animal({ state, command, t, fail, succeed }) {
    const idx = state.animals.findIndex((x) => x.uid === command.animalUid);
    if (idx < 0) return fail('动物不存在');
    const a = state.animals[idx];
    state.animals.splice(idx, 1);
    addXp(state, 10);
    return succeed(`已将 ${a.name} 送往镇上牧场安置`);
  },

  set_animal_feed_rule({ state, command, t, fail, succeed }) {
    if (!ANIMALS[command.speciesId]) return fail('未知物种');
    const todayKey = getDayKey(t);
    const prevRule = state.animalFeedRules[command.speciesId];
    const prevSpent = prevRule?.dailySpentDay === todayKey ? (prevRule.dailySpent || 0) : 0;
    const rawMax = command.rule?.maxDailySpend;
    const rawMin = command.rule?.minReserveGold;
    const maxDailySpend = rawMax === '' || rawMax == null ? 200 : clampGoldInput(rawMax, 200);
    const minReserveGold = rawMin === '' || rawMin == null ? 100 : clampGoldInput(rawMin, 100);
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
  },

  collect_insect_box({ state, command, t, fail, succeed }) {
    if (!state.insectBox.unlocked) return fail('尚未解锁诱虫箱');
    const n = state.insectBox.count || 0;
    if (n <= 0) return fail('诱虫箱暂无活虫');
    addInventory(state, 'live_bug', n, 'normal');
    state.insectBox.count = 0;
    state.insectBox.lastAutoCollect = null;
    return succeed(`收取活虫 ×${n}`);
  },

  upgrade_insect_box({ state, command, t, fail, succeed }) {
    if (!state.insectBox.unlocked) return fail('尚未解锁诱虫箱');
    const nextLv = (state.insectBox.level || 1) + 1;
    const cfg = INSECT_BOX_LEVELS[nextLv - 1];
    if (!cfg) return fail('诱虫箱已满级');
    if (state.gold < cfg.upgradeCost) return fail('金币不足');
    state.gold -= cfg.upgradeCost;
    state.insectBox.level = nextLv;
    return succeed(`已升级为 ${cfg.name}`);
  },

  upgrade_feed_trough({ state, command, t, fail, succeed }) {
    const curLv = Number(state.feedTroughLevel) || 0;
    const nextLv = curLv + 1;
    const cfg = FEED_TROUGH_LEVELS[nextLv - 1];
    if (!cfg) return fail('自动饲料槽已满级');
    if (cfg.unlockLevel && (state.level || 1) < cfg.unlockLevel) {
      return fail(`需要庄园 Lv.${cfg.unlockLevel}`);
    }
    if (state.gold < cfg.upgradeCost) return fail(`金币不足（需 ${cfg.upgradeCost} 金）`);
    state.gold -= cfg.upgradeCost;
    state.feedTroughLevel = nextLv;
    state.feedTroughUnlocked = true;
    if (!state.feedTroughStock || typeof state.feedTroughStock !== 'object') {
      state.feedTroughStock = {};
    }
    return succeed(curLv === 0
      ? `已解锁 ${cfg.name}（容量 ${cfg.cap} 份 · ${formatHoursShort(cfg.hours)}）`
      : `已升级为 ${cfg.name}（容量 ${cfg.cap} 份 · ${formatHoursShort(cfg.hours)}）`);
  },

  fill_feed_trough({ state, command, t, fail, succeed }) {
    const lv = Number(state.feedTroughLevel) || 0;
    const cfg = lv > 0 ? FEED_TROUGH_LEVELS[lv - 1] : null;
    if (!cfg) return fail('请先花钱解锁自动饲料槽');
    const itemId = String(command.itemId || '');
    const allDietIds = new Set(Object.values(ANIMAL_DIET_ITEMS).flat().map((o) => o.itemId));
    if (!allDietIds.has(itemId)) return fail('该物品不能作为动物饲料');
    if (!state.feedTroughStock || typeof state.feedTroughStock !== 'object') state.feedTroughStock = {};
    const used = Object.values(state.feedTroughStock).reduce((s, n) => s + (Number(n) || 0), 0);
    const room = Math.max(0, cfg.cap - used);
    if (room <= 0) return fail(`饲料槽已满（${cfg.cap} 份）`);
    const avail = getAvailableInventory(state, itemId);
    if (avail <= 0) return fail(`${ITEMS[itemId]?.name || itemId} 仓库可用数量不足`);
    const reqQty = Math.max(1, Math.floor(Number(command.qty) || 1));
    const putQty = Math.min(reqQty, room, avail);
    if (putQty <= 0) return fail('无法填入饲料');
    const res = consumeInventory(state, itemId, putQty, 'normal', false);
    if (!res.ok) return fail('仓库饲料不足或已受保护');
    if (res.consumed.fine || res.consumed.prime) {
      state.feedTroughQuality ??= {};
      const grades = state.feedTroughQuality[itemId] ??= { fine: 0, prime: 0 };
      grades.fine += res.consumed.fine;
      grades.prime += res.consumed.prime;
    }
    state.feedTroughStock[itemId] = (Number(state.feedTroughStock[itemId]) || 0) + putQty;
    return succeed(`已往饲料槽填入 ${ITEMS[itemId]?.name || itemId} ×${putQty}`);
  },

  empty_feed_trough({ state, command, t, fail, succeed }) {
    const lv = Number(state.feedTroughLevel) || 0;
    if (lv <= 0) return fail('尚未解锁自动饲料槽');
    const itemId = String(command.itemId || '');
    if (!state.feedTroughStock || typeof state.feedTroughStock !== 'object') return fail('饲料槽是空的');
    const cur = Number(state.feedTroughStock[itemId]) || 0;
    if (cur <= 0) return fail('槽内没有该饲料');
    const takeQty = Math.min(cur, Math.max(1, Math.floor(Number(command.qty) || 1)));
    refundConsumedLog(state, [{ id: itemId, consumed: takeTroughFeed(state, itemId, takeQty) }]);
    return succeed(`已从饲料槽取出 ${ITEMS[itemId]?.name || itemId} ×${takeQty} 回仓库`);
  },

  // 鱼塘
  unlock_pond_pool({ state, command, t, fail, succeed }) {
    const poolDef = POND_POOLS[command.poolId];
    const pool = state.ponds[command.poolId];
    if (!poolDef || !pool) return fail('未知鱼塘');
    if (pool.unlocked) return fail('已解锁');
    if (state.level < poolDef.unlockLevel) return fail(`需要庄园 Lv.${poolDef.unlockLevel}`);
    if (state.gold < poolDef.unlockCost) return fail('金币不足');
    state.gold -= poolDef.unlockCost;
    pool.unlocked = true;
    return succeed(`已开放 ${poolDef.name}`);
  },

  expand_pond_slot({ state, command, t, fail, succeed }) {
    const poolDef = POND_POOLS[command.poolId];
    const pool = state.ponds[command.poolId];
    if (!poolDef || !pool || !pool.unlocked) return fail('请先解锁该鱼塘');
    if (pool.maxSlots >= poolDef.maxSlots) return fail('养殖位已满');
    const cost = poolDef.slotCosts[pool.maxSlots];
    if (state.gold < cost) return fail('金币不足');
    state.gold -= cost;
    const newId = pool.slots.length;
    pool.maxSlots += 1;
    pool.slots.push(createEmptyPondSlot(newId));
    return succeed(`${poolDef.name} 扩建至 ${pool.maxSlots} 位`);
  },

  stock_pond({ state, command, t, fail, succeed }) {
    const pool = state.ponds[command.poolId];
    if (!pool || !pool.unlocked) return fail('鱼塘未开放');
    const slot = pool.slots.find((s) => s.id === command.slotId);
    if (!slot || slot.status !== 'empty') return fail('养殖位非空闲');
    if (isPondDirty(pool)) return fail('请先清塘再投苗');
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

    slot.status = 'growing';
    slot.fishId = aq.id;
    slot.baitId = baitId;
    slot.batchHours = aq.hours;
    slot.startedAt = t;
    slot.grownMs = 0;
    slot.readyAt = t + aq.hours * HOUR_MS;
    slot.spoilAt = 0;
    slot.dirtySinceMs = null;
    slot.dirtyYieldPenalty = false;
    syncPondWaterSlots(pool, t, pondWaterFactor(state));
    slot.eventTriggered = null;
    slot.readySizeType = null;
    slot.readyWeightKg = null;
    slot.lastAutoHarvest = null;
    slot.autoRepeat = Boolean(command.autoRepeat) && state.pets.some((p) => p.certs?.husbandry >= 4);
    return succeed(`已投放 ${aq.name}苗`);
  },

  clean_pond({ state, command, t, fail, succeed }) {
    const pool = state.ponds[command.poolId];
    if (!pool?.unlocked || !pool.water) return fail('鱼塘未开放');
    const quality = pondWaterPercent(pool);
    if (command.usePurifier) {
      if (!canUsePondPurifier(pool)) return fail('已使用净水剂');
      if (!consumeInventory(state, 'water_purifier', 1, 'normal', false).ok) return fail('缺少净水剂或已受保护');
    } else {
      if (quality === 100) return fail('水质已满');
      if (state.gold < POND_CLEAN_COST) return fail(`清塘需 ${POND_CLEAN_COST} 金，金币不足`);
      state.gold -= POND_CLEAN_COST;
    }
    cleanPondWater(pool, command.poolId, t, command.usePurifier);
    syncPondWaterSlots(pool, t, pondWaterFactor(state));

    const weedQty = quality <= 25 ? 1 + getMapPermBonuses(state).pondWeedExtra : 0;
    if (weedQty) addInventory(state, 'waterweed', weedQty, 'normal');
    const cost = command.usePurifier ? `净水剂已生效，清水期 ${POND_PURIFIER_HOURS}h` : `花费 ${POND_CLEAN_COST} 金`;
    return succeed(`已清塘换水，${cost}${weedQty ? `，获得水草 ×${weedQty}` : ''}`);
  },

  harvest_pond({ state, command, t, fail, succeed }) {
    const pool = state.ponds[command.poolId];
    const slot = pool?.slots.find((s) => s.id === command.slotId);
    if (!slot || slot.status !== 'mature') return fail('尚未长成');
    const mode = command.claimKingMode || 'keep';
    const res = harvestPondSlotInternal(state, command.poolId, slot, t, mode);
    const extraText = res.extraRewards?.length ? ` · 附带：${res.extraRewards.join('、')}` : '';
    let msg;
    if (res.fishKingRecord) {
      const weightInt = Math.max(1, Math.round(Number(res.fishKingRecord.weightKg) || 0));
      msg = mode === 'sell'
        ? `售出鱼王「${res.fishKingRecord.title}」+${res.kingGoldSold}金，另获 ${res.fishName} ×${res.qty}（特级，已入仓库）${extraText}`
        : `钓获鱼王「${res.fishKingRecord.title}」（${weightInt}kg）已收录！另获 ${res.fishName} ×${res.qty}（特级，已入仓库）${extraText}`;
    } else if (res.sizeType === 'giant') {
      msg = `收获巨型 ${res.fishName} ×${res.qty}（精选，已入仓库）${extraText}`;
    } else {
      const qNote = res.quality === 'fine' ? '精选，' : '';
      msg = `收获 ${res.fishName} ×${res.qty}（${qNote}已入仓库）${extraText}`;
    }
    return succeed(msg, { fishKing: res.fishKingRecord });
  },

  harvest_all_ponds({ state, command, t, fail, succeed }) {
    if (!state.furniture?.tool_cabinet?.built) return fail('需先建造家具「四格工具柜」解锁鱼塘一键全收');
    let count = 0;
    let totalQty = 0;
    let kingCount = 0;
    for (const [poolId, pool] of Object.entries(state.ponds)) {
      if (!pool.unlocked) continue;
      for (const slot of pool.slots) {
        if (slot.status === 'mature') {
          const res = harvestPondSlotInternal(state, poolId, slot, t, 'keep');
          count += 1;
          totalQty += res?.qty || 0;
          if (res?.fishKingRecord) kingCount += 1;
        }
      }
    }
    return succeed(
      kingCount > 0
        ? `已收取 ${count} 处水产（共 ${totalQty} 份入库，含 ${kingCount} 条鱼王已收录）`
        : `已收取 ${count} 处水产（共 ${totalQty} 份，已入仓库）`,
    );
  },

  clear_spoiled_pond({ state, command, t, fail, succeed }) {
    const pool = state.ponds[command.poolId];
    const slot = pool?.slots.find((s) => s.id === command.slotId);
    if (!slot || slot.status !== 'spoiled') return fail('该养殖位未报废');
    Object.assign(slot, createEmptyPondSlot(slot.id));
    return succeed('已清理鱼塘');
  },

};
