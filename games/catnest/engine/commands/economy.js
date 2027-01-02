const query = new URL(import.meta.url).search;
const {
  QUALITIES, CROPS, FERTILIZERS, ANIMALS, ANIMAL_DIET_ITEMS, AQUATICS, RECIPES, EXPANSION_COSTS, CHORES,
  ITEMS, getItemSellUnitPrice,
} = await import(new URL(`../../data.js${query}`, import.meta.url).href);
const {
  HOUR_MS, getDayKey, formatClockTime, addInventory, creditGold, consumeInventory, generateRerollBasicCommission,
  isEmergencySeedEligible,
} = await import(new URL(`../helpers.js${query}`, import.meta.url).href);
const { clampReserveInput } = await import(new URL(`../validate.js${query}`, import.meta.url).href);
const {
  addXp, harvestPlotInternal, harvestPondSlotInternal,
  collectProcessingJob, pumpProcessingLine,
} = await import(new URL(`../domain-ops.js${query}`, import.meta.url).href);

export const economyCommands = {
  // 仓库、商店、扩建、委托、杂活、简报
  sell_item({ state, command, t, fail, succeed }) {
    const item = ITEMS[command.itemId];
    if (!item) return fail('未知物品');
    const q = QUALITIES[command.quality] ? command.quality : 'normal';
    const qty = Math.max(1, Math.floor(Number(command.qty) || 1));
    const res = consumeInventory(state, item.id, qty, q, false, true);
    if (!res.ok) return fail(`该品质（${QUALITIES[q]?.name || q}）可出售数量不足（检查保留规则或锁定）`);
    const gain = getItemSellUnitPrice(item.id, q) * qty;
    creditGold(state, gain);
    return succeed(`售出 ${item.name}[${QUALITIES[q]?.name}] ×${qty}，获得 ${gain} 金`);
  },

  set_inventory_rule({ state, command, t, fail, succeed }) {
    if (!ITEMS[command.itemId]) return fail('未知物品');
    state.inventoryRules[command.itemId] = {
      mode: ['normal', 'keep', 'lock'].includes(command.mode) ? command.mode : 'normal',
      keepAmount: clampReserveInput(command.keepAmount),
    };
    return succeed('已更新仓库保护规则');
  },

  apply_recommended_reserves({ state, command, t, fail, succeed }) {
    if (!state.furniture?.tool_cabinet?.built) return fail('建造四格工具柜后可批量设置库存保护');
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
  },

  buy_item({ state, command, t, fail, succeed }) {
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
  },

  expand_facility({ state, command, t, fail, succeed }) {
    switch (command.target) {
      case 'plot': {
        const idx = state.plots.length;
        if (idx >= EXPANSION_COSTS.plots.length) return fail('土地已扩建至上限（12 块）');
        const cost = EXPANSION_COSTS.plots[idx];
        if (state.gold < cost) return fail(`金币不足（需 ${cost} 金）`);
        state.gold -= cost;
        state.plots.push({ id: idx, status: 'empty', cropId: null, batchHours: 0, plantedAt: 0, grownMs: 0, lastTickAt: 0, readyAt: 0, witherAt: 0, waterLevel: 1, nextWaterDryAt: 0, bugAt: 0, hasBug: false, antiBug: false, fertilizerId: null, autoRepeat: false, autoPlan: null });
        return succeed(`已扩建第 ${idx + 1} 块土地`);
      }
      case 'stove': {
        const idx = state.restaurant.stoves.length;
        if (idx >= EXPANSION_COSTS.stoves.length) return fail('灶台已达上限（6 口）');
        const cost = EXPANSION_COSTS.stoves[idx];
        if (state.gold < cost) return fail(`金币不足（需 ${cost} 金）`);
        state.gold -= cost;
        state.restaurant.stoves.push({ id: idx, status: 'idle', recipeId: null, batches: 1, doubleIngredients: false, startedAt: 0, readyAt: 0, burnAt: 0, reserveShowcase: false, qualityScore: 0, readyQuality: null, readyServings: 0, readyUnitPrice: 0, readyUnitCost: 0, readyMasteryXp: 0, autoPlan: null });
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
  },

  deliver_commission({ state, command, t, fail, succeed }) {
    const all = [
      ...(state.commissions?.basic || []),
      ...(state.commissions?.bulk || []),
      ...(state.commissions?.pro || []),
      ...(state.commissions?.weave || []),
    ];
    const com = all.find((c) => c.id === command.commissionId);
    if (!com || com.completed) return fail('委托不可交付');
    if (Number.isFinite(com.deadlineMs) && com.deadlineMs > 0 && t >= com.deadlineMs) {
      return fail('该委托已过期，请等待刷新');
    }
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
    creditGold(state, com.rewardGold);
    addXp(state, com.rewardXp);
    return succeed(`交付委托成功，获得 ${com.rewardGold} 金`);
  },

  reroll_commission({ state, command, t, fail, succeed }) {
    if ((state.commissions?.rerollsLeft || 0) <= 0) return fail('今日免费刷新次数已用完');
    const basic = state.commissions?.basic || [];
    if (command.all || !command.commissionId) {
      const pendingIndices = basic.map((c, i) => (c && !c.completed ? i : -1)).filter((i) => i >= 0);
      if (pendingIndices.length === 0) return fail('暂无未完成的基础委托可刷新');
      state.commissions.rerollsLeft -= 1;
      const excludeIds = basic.map((c) => c?.itemId).filter(Boolean);
      const takenDiffs = new Set(basic.filter((c) => c && c.completed && c.difficulty).map((c) => c.difficulty));
      const allDiffs = ['easy', 'medium', 'hard'];
      const targetDiffs = allDiffs.filter((d) => !takenDiffs.has(d));
      for (let k = 0; k < pendingIndices.length; k++) {
        const idx = pendingIndices[k];
        state.commissions.rerollCount = (state.commissions.rerollCount || 0) + 1;
        const diff = targetDiffs[k] || allDiffs[k % allDiffs.length];
        const rep = generateRerollBasicCommission(state, t, {
          rerollSalt: state.commissions.rerollCount + (state.rngStep || 0) + 1,
          excludeItemIds: excludeIds,
          difficulty: diff,
          deadlineMs: basic[idx]?.deadlineMs,
          id: `${basic[idx].id}_ra${state.commissions.rerollCount}`,
        });
        excludeIds.push(rep.itemId);
        basic[idx] = rep;
      }
      return succeed(`已刷新全部 ${pendingIndices.length} 条未完成基础委托`);
    }
    const idx = basic.findIndex((c) => c.id === command.commissionId && !c.completed);
    if (idx < 0) return fail('仅可免费更换未完成的基础委托');
    state.commissions.rerollsLeft -= 1;
    state.commissions.rerollCount = (state.commissions.rerollCount || 0) + 1;
    const excludeItemIds = basic.map((c) => c.itemId).filter(Boolean);
    const replacement = generateRerollBasicCommission(state, t, {
      rerollSalt: state.commissions.rerollCount + (state.rngStep || 0) + 1,
      excludeItemIds,
      deadlineMs: basic[idx]?.deadlineMs,
      id: `${command.commissionId}_r${state.commissions.rerollCount}`,
    });
    basic[idx] = replacement;
    const diffName = replacement.difficulty === 'hard' ? '困难' : (replacement.difficulty === 'medium' ? '中等' : '简单');
    return succeed(`已刷新为【${diffName}】委托`);
  },

  do_chore({ state, command, t, fail, succeed }) {
    const chore = CHORES[command.choreId];
    if (!chore) return fail('未知杂活');
    if (t < (state.chores.nextRefreshAt || 0)) {
      return fail(`杂活冷却中，${formatClockTime(state.chores.nextRefreshAt, t)} 刷新`);
    }
    state.chores.nextRefreshAt = t + 2 * HOUR_MS;
    state.chores.lastChoreId = chore.id;
    creditGold(state, chore.gold);
    for (const rew of chore.rewards) addInventory(state, rew.id, rew.qty, 'normal');
    addXp(state, 3);
    return succeed(`完成「${chore.name}」· ${chore.desc}`);
  },

  claim_emergency_seeds({ state, command, t, fail, succeed }) {
    if (!isEmergencySeedEligible(state)) return fail('当前不满足破产应急种包条件');
    addInventory(state, 'seed_cabbage', 3, 'normal');
    state.emergencyClaimedCount = (state.emergencyClaimedCount || 0) + 1;
    return succeed('已领取应急白菜种子 ×3');
  },

  dismiss_brief({ state, command, t, fail, succeed }) {
    state.pendingBrief = null;
    return succeed('已关闭简报');
  },

  apply_safe_brief({ state, command, t, fail, succeed }) {
    if (!state.furniture?.tool_cabinet?.built) return fail('建造四格工具柜后可批量收取');
    // 仅保留旧指令兼容。简报只做指路，不能借此自动端菜或绕过家具门槛。
    let actions = 0;
    for (const plot of state.plots) {
      if (plot.status === 'mature') {
        harvestPlotInternal(state, plot, t);
        actions += 1;
      } else if (plot.status === 'growing') {
        if (plot.waterLevel <= 0) {
          plot.waterLevel = 1;
          const fert = plot.fertilizerId ? FERTILIZERS[plot.fertilizerId] : null;
          plot.nextWaterDryAt = t + Math.max(4, Math.min(24, plot.batchHours * 0.5) / (fert?.waterNeedFactor || 1)) * HOUR_MS;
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
      if (state.furniture?.paw_basin?.built && a.cleanliness < 80) {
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
    state.pendingBrief = null;
    return succeed(`已安全处理 ${actions} 项待办事项`);
  },

  toggle_manor_pause({ state, t, rawNowMs, succeed }) {
    if (!state.pausedAtMs) {
      state.pausedAtMs = t;
      return succeed('庄园已全量暂停，生长与倒计时全部冻结');
    }
    const resumeMs = Math.max(state.pausedAtMs, Number.isFinite(rawNowMs) ? Math.floor(rawNowMs) : state.pausedAtMs);
    const delta = Math.max(0, resumeMs - state.pausedAtMs);
    const shiftTs = (obj, key) => {
      if (obj && typeof obj[key] === 'number' && Number.isFinite(obj[key]) && obj[key] > 0) {
        obj[key] += delta;
      }
    };
    if (delta > 0) {
      shiftTs(state, 'lastSettledAt');
      for (const plot of state.plots || []) {
        shiftTs(plot, 'plantedAt');
        shiftTs(plot, 'lastTickAt');
        shiftTs(plot, 'readyAt');
        shiftTs(plot, 'witherAt');
        shiftTs(plot, 'nextWaterDryAt');
        shiftTs(plot, 'bugAt');
      }
      shiftTs(state.insectBox, 'lastProducedAt');
      for (const a of state.animals || []) {
        shiftTs(a, 'bornAt');
        shiftTs(a, 'fedUntilMs');
        shiftTs(a, 'hungrySinceMs');
        shiftTs(a, 'nextProduceAt');
        shiftTs(a, 'dirtyCheckAt');
        shiftTs(a, 'sickSinceMs');
        shiftTs(a, 'sickRecoverAt');
      }
      for (const pool of Object.values(state.ponds || {})) {
        for (const slot of pool?.slots || []) {
          shiftTs(slot, 'startedAt');
          shiftTs(slot, 'readyAt');
          shiftTs(slot, 'spoilAt');
          shiftTs(slot, 'dirtySinceMs');
          shiftTs(slot, 'nextDirtyAt');
        }
      }
      for (const line of Object.values(state.processing || {})) {
        for (const task of line?.tasks || []) {
          shiftTs(task, 'startedAt');
          shiftTs(task, 'finishAt');
        }
      }
      for (const stove of state.restaurant?.stoves || []) {
        shiftTs(stove, 'startedAt');
        shiftTs(stove, 'readyAt');
        shiftTs(stove, 'burnAt');
      }
      for (const slot of state.restaurant?.showcase?.slots || []) {
        shiftTs(slot, 'addedAt');
      }
      for (const egg of state.petEggs || []) {
        shiftTs(egg, 'obtainedAt');
        shiftTs(egg, 'hatchAt');
      }
      for (const pet of state.pets || []) {
        if (pet?.task) {
          shiftTs(pet.task, 'startedAt');
          shiftTs(pet.task, 'finishAt');
        }
      }
      for (const exp of state.expeditions?.active || []) {
        shiftTs(exp, 'startedAt');
        shiftTs(exp, 'endAt');
      }
      shiftTs(state.clothCare, 'beddingUntilMs');
      shiftTs(state.clothCare, 'cushionUntilMs');
      shiftTs(state.chores, 'nextRefreshAt');
      if (state.commissions) {
        for (const group of [state.commissions.basic, state.commissions.bulk, state.commissions.pro, state.commissions.weave]) {
          for (const c of group || []) shiftTs(c, 'deadlineMs');
        }
      }
      const resumeDayKey = getDayKey(resumeMs);
      if (state.restaurant?.dailyTrend) {
        state.restaurant.dailyTrend.dayKey = resumeDayKey;
      }
      if (state.restaurant?.salesHistory) {
        state.restaurant.salesHistory.todayKey = resumeDayKey;
      }
    }
    delete state.pausedAtMs;
    return succeed('庄园已恢复运行，所有进度无损衔接');
  },
};
