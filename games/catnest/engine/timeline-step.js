const query = new URL(import.meta.url).search;
const {
  CROPS, FERTILIZERS, ANIMALS, ANIMAL_STAGES, ANIMAL_AGED_OUT, ANIMAL_PERSONALITIES,
  POND_POOLS, POND_MATURE_SPOIL_MIN_HOURS, POND_DIRTY_PENALTY_HOURS, POND_DIRTY_SPOIL_HOURS, AQUATICS, POND_EVENTS, RECIPES, EXPEDITION_MAPS, PET_COATS, TOWN_JOBS, ITEMS,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { resolveExpedition, summarizeExpeditionRewards } = await import(new URL(`../expedition.js${query}`, import.meta.url).href);
const {
  HOUR_MS, nextSeeded, getDayKey, makeUid, addInventory, creditGold, getAvailableInventory,
  consumeInventory, refundConsumedLog, getPetJobHours, cleanPondWater, getMapPermBonuses, getInsectBoxStatus, generateDailyTrend,
  generateDailyCommissions,
} = await import(new URL(`./helpers.js${query}`, import.meta.url).href);
const { getAnimalCurrentStage, isAnimalAgedOut, getStationedRanchPets, getStationedPondPets, tryFeedAnimalAtTime } = await import(new URL(`./animal-care.js${query}`, import.meta.url).href);
const {
  addXp, syncUnlocksForLevel, finalizeStoveReadyOutcome, applyStoveBurnOutcome, tryServeStoveToShowcase,
  harvestPlotInternal, plantPlotInternal, finalizePondSlotOutcome, harvestPondSlotInternal, hatchPetEggInternal,
  hasWaitingProcessingTasks, promoteWaitingProcessingTasks, collectProcessingJob,
  pumpProcessingLine, getStationedFarmAssignments, getStationedKitchenAssignments,
} = await import(new URL(`./domain-ops.js${query}`, import.meta.url).href);
const {
  canAutoFertilizePlot, tryAutoPlantPlot, tryAutoQueueProcessing, tryAutoCookStove,
} = await import(new URL(`./automation.js${query}`, import.meta.url).href);

export function completeProduction(state, nextT, effects, briefCtx) {
  // --- (1) 完成生产 ---
  const dayKeyAtT = getDayKey(nextT);
  if (state.restaurant.dailyTrend?.dayKey !== dayKeyAtT) {
    state.restaurant.dailyTrend = generateDailyTrend(state, nextT);
    state.restaurant.salesHistory.todayKey = dayKeyAtT;
    state.restaurant.salesHistory.todayRevenue = 0;
    state.restaurant.salesHistory.todayCost = 0;
    state.restaurant.salesHistory.todayCostCents = 0;
    state.restaurant.salesHistory.todayProfit = 0;
    state.restaurant.salesHistory.todaySold = 0;
  }
  let maxCommissionDeadline = 0;
  if (state.commissions) {
    for (const group of [state.commissions.basic, state.commissions.bulk, state.commissions.pro, state.commissions.weave]) {
      for (const c of group || []) {
        if (Number.isFinite(c?.deadlineMs) && c.deadlineMs > maxCommissionDeadline) {
          maxCommissionDeadline = c.deadlineMs;
        }
      }
    }
  }
  const commissionsExpired = !state.commissions
    || (maxCommissionDeadline > 0 ? nextT >= maxCommissionDeadline : state.commissions.dayKey !== dayKeyAtT);
  if (commissionsExpired) {
    state.commissions = generateDailyCommissions(state, nextT);
  }

  // 孵化咪芽蛋
  const remainingEggs = [];
  for (const egg of state.petEggs) {
    if (egg.hatchAt <= nextT) {
      const hatched = hatchPetEggInternal(state, egg, null, nextT);
      const coatName = PET_COATS[hatched.coatId]?.name || hatched.coatId;
      const srcMap = egg.sourceMapId ? EXPEDITION_MAPS[egg.sourceMapId]?.name : null;
      const srcLabel = srcMap
        ? `（来自「${srcMap}」探险隐藏蛋）`
        : egg.uid === 'egg_init'
          ? '（开局赠送）'
          : '（商店领养）';
      briefCtx.hatchedPetsCount = (briefCtx.hatchedPetsCount || 0) + 1;
      briefCtx.completedItems.push(`新咪芽「${hatched.name} · ${coatName}」破壳入列${srcLabel}`);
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
      // Older trips only stored item IDs. New trips return the actual grade withdrawn.
      const used = { ...res.consumedSupplies };
      for (const [index, id] of exp.supplies.entries()) {
        if (used[id] > 0) used[id] -= 1;
        else addInventory(state, id, 1, exp.supplyQualities?.[index] || 'normal');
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

      const rewardInfo = summarizeExpeditionRewards(res.summary);
      if (!Array.isArray(briefCtx.expeditionReports)) briefCtx.expeditionReports = [];
      briefCtx.expeditionReports.push({
        mapId: exp.mapId,
        mapName: res.summary.mapName || EXPEDITION_MAPS[exp.mapId]?.name || exp.mapId,
        runNumber: res.summary.runNumber || mapState.runs || 1,
        petNames: Array.isArray(res.summary.petNames) ? [...res.summary.petNames] : [],
        explorationBefore: res.explorationBefore,
        explorationAfter: res.explorationAfter,
        specials: [...rewardInfo.specials],
        lootItems: [...rewardInfo.lootItems],
        rewardText: rewardInfo.text,
        xpGained: res.xpGained,
      });
      briefCtx.completedItems.push(
        `探险「${EXPEDITION_MAPS[exp.mapId].name}」归来（探索度 ${res.explorationBefore}%→${res.explorationAfter}%），${rewardInfo.text}`,
      );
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
      pet.status = pet.stamina < 15 ? 'recovering' : 'idle';
      pet.task = null;
      addXp(state, tier * 20);
      briefCtx.completedItems.push(`${pet.name} 取得学院证书`);
    } else if (pet.status === 'working' && pet.task && pet.task.finishAt <= nextT) {
      const { jobId, hours, wage } = pet.task;
      creditGold(state, wage);
      briefCtx.jobWages += wage;
      const jobDef = TOWN_JOBS[jobId];
      const perkItemId = pet.task.perkItemId || jobDef?.perkItemId || null;
      const perkQty = pet.task.perkQty !== undefined
        ? Number(pet.task.perkQty) || 0
        : (perkItemId ? (Number(jobDef?.perkQty?.[hours]) || 0) : 0);
      if (perkItemId && perkQty > 0 && ITEMS[perkItemId]) {
        addInventory(state, perkItemId, perkQty, 'normal');
      }
      const jobHoursGain = hours * (1 + effects.jobXpBonus);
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
      const rawFatigue = hours * 0.5 * Math.max(0.4, 1 - effects.jobFatigueReduce - effects.hungerDrainReduce);
      const fatigue = Math.round(rawFatigue * 100) / 100;
      pet.stamina = Math.max(0, Math.round((pet.stamina - fatigue) * 100) / 100);
      pet.status = pet.stamina < 15 ? 'recovering' : 'idle';
      pet.task = null;
      addXp(state, Math.round(hours * 1.5));
      const perkNote = perkItemId && perkQty > 0 && ITEMS[perkItemId] ? `、${ITEMS[perkItemId].name}×${perkQty}` : '';
      briefCtx.completedItems.push(`${pet.name} 打工归来 +${wage} 金${perkNote}`);
    }
  }

  // 地块成熟与生虫
  const hasFarmSproutKeeper = state.pets.some((p) => p.status === 'station' && !p.sick && p.stamina > 5 && p.stationRole?.area === 'farm' && p.talents?.includes('seed_keeper'));
  for (const plot of state.plots) {
    if (plot.status === 'growing') {
      if (!plot.hasBug && !plot.antiBug && plot.bugAt > 0 && plot.bugAt <= nextT) {
        plot.hasBug = true;
        plot.bugAt = 0;
      }
      if (plot.grownMs >= plot.batchHours * HOUR_MS - 1e-6) {
        plot.grownMs = plot.batchHours * HOUR_MS;
        plot.status = 'mature';
        plot.witherAt = nextT + Math.round(plot.batchHours * HOUR_MS * (hasFarmSproutKeeper ? 1.5 : 1));
        briefCtx.completedItems.push(`土地 #${plot.id + 1}（${CROPS[plot.cropId]?.name}）已成熟`);
      }
    }
  }

  // 诱虫箱产虫（O(1) 数学除法，禁止无界循环）
  if (state.insectBox?.unlocked) {
    const { def: boxDef, cap } = getInsectBoxStatus(state);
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
  const maxRanchHCertStep1 = ranchPetsStep1.reduce((m, p) => Math.max(m, Number(p.certs?.husbandry) || 0), 0);
  const hasAnimalFriendStep1 = ranchPetsStep1.some((p) => (p.talents || []).includes('animal_friend'));
  const hasGentleCareStep1 = ranchPetsStep1.some((p) => (p.talents || []).includes('gentle_care'));
  const hasClingyRanchStep1 = ranchPetsStep1.some((p) => p.personality === 'clingy');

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
      const certYieldBonus = maxRanchHCertStep1 >= 3 ? 0.15 : 0;
      const exactQty = sp.qtyPerCycle * stageFactor * (1 + affBonus + certYieldBonus);

      a.yieldCarry = (a.yieldCarry || 0) + exactQty;
      const qty = Math.floor(a.yieldCarry + 1e-9);
      a.yieldCarry = Math.max(0, Math.round((a.yieldCarry - qty) * 1e6) / 1e6);

      if (qty > 0) {
        const room = Math.max(0, maxCacheQty - cachedTotal);
        const added = Math.min(qty, room);
        if (added > 0) {
          let fineProb = 0.06 + stg.fineBonus + (a.lastFeedFineBonus || 0) + (maxRanchHCertStep1 >= 2 ? 0.10 : 0) + (hasClingyRanchStep1 ? 0.05 : 0);
          if (a.cleanliness >= 60 && pers.fineWhenCleanBonus) fineProb += pers.fineWhenCleanBonus;
          if (stage === 'prime' && pers.primeFineBonus) fineProb += pers.primeFineBonus;

          const q = rng.chance(Math.min(0.7, fineProb)) ? 'fine' : 'normal';
          a.pendingProducts[q] = (a.pendingProducts[q] || 0) + added;
          a.totalProduced = (a.totalProduced || 0) + added;
        }
      }
      a.nextProduceAt += cycleMs;
    }
  }

  // 鱼塘水质恶化与成熟
  const pondPetsStep1 = getStationedPondPets(state);
  const maxPondHCertStep1 = pondPetsStep1.reduce((m, p) => Math.max(m, Number(p.certs?.husbandry) || 0), 0);
  const hasBravePondStep1 = pondPetsStep1.some((p) => p.personality === 'brave');
  for (const [poolId, pool] of Object.entries(state.ponds)) {
    if (!pool.unlocked) continue;
    for (const slot of pool.slots) {
      if (slot.status === 'growing') {
        if (!slot.dirtySinceMs && slot.grownMs >= slot.batchHours * HOUR_MS - 1e-6) {
          slot.grownMs = slot.batchHours * HOUR_MS;
          slot.status = 'mature';
          slot.dirtySinceMs = null;
          slot.spoilAt = nextT + Math.max(POND_MATURE_SPOIL_MIN_HOURS, slot.batchHours * 2) * HOUR_MS;
          if (!slot.eventTriggered) {
            const rng = nextSeeded(state);
            const eventProb = 0.45 + (effects.expWaterFindBonus || 0) + (maxPondHCertStep1 >= 2 ? 0.10 : 0) + (hasBravePondStep1 ? 0.06 : 0);
            if (rng.chance(Math.min(0.85, eventProb))) {
              slot.eventTriggered = rng.pick(POND_EVENTS).id;
            }
          }
          const outcome = finalizePondSlotOutcome(state, poolId, slot, nextT);
          const kingNote = outcome?.sizeType === 'king' ? '（发现鱼王！）' : '';
          briefCtx.completedItems.push(`${POND_POOLS[poolId].name} #${slot.id + 1}（${AQUATICS[slot.fishId]?.name}）已长成可收${kingNote}`);
        } else if (!slot.dirtySinceMs && pool.water.remainingMs === 0) {
          slot.dirtySinceMs = nextT;
        } else if (slot.dirtySinceMs && !slot.dirtyYieldPenalty && nextT - slot.dirtySinceMs >= POND_DIRTY_PENALTY_HOURS * HOUR_MS) {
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
  return ranchPetsStep1;
}

export function applyAutomationAndExpiry(state, nextT, effects, briefCtx, ranchPetsStep1) {
  // --- (2) 自动收取与端菜 (驻场咪芽，按确定性固定槽位分配，完全独立于刷新粒度) ---
  const activeStationPets = state.pets.filter((p) => p.status === 'station' && !p.sick && p.stamina > 5);
  const farmAutoReplantList = [];
  const pondAutoRestockList = [];

  // 2a. 农田固定地块分配
  const anyFarmMoisturePet = activeStationPets.some((p) => p.stationRole?.area === 'farm' && p.talents?.includes('leaf_bug_sense'));
  for (const { pet, plots: assignedPlots } of getStationedFarmAssignments(state, activeStationPets)) {
    const fCert = pet.certs?.farming || 0;
    for (const plot of assignedPlots) {
      if (plot.status === 'growing') {
        if (fCert >= 1 && plot.waterLevel <= 0) {
          plot.waterLevel = 1;
          const fert = plot.fertilizerId ? FERTILIZERS[plot.fertilizerId] : null;
          const waterHrs = Math.max(4, Math.min(24, plot.batchHours * 0.5) / (fert?.waterNeedFactor || 1)) * (anyFarmMoisturePet ? 1.25 : 1);
          plot.nextWaterDryAt = nextT + waterHrs * HOUR_MS;
        }
        if (fCert >= 2 && !plot.fertilizerId && canAutoFertilizePlot(plot) && getAvailableInventory(state, 'basic_compost') >= 1) {
          const saveProb = (effects.toolSaveChance || 0) + (anyFarmMoisturePet ? 0.15 : 0);
          const savedTool = saveProb > 0 && nextSeeded(state).chance(Math.min(0.5, saveProb));
          if (savedTool || consumeInventory(state, 'basic_compost', 1, 'normal', false).ok) {
            plot.fertilizerId = 'basic_compost';
          }
        }
        if (fCert >= 2 && plot.hasBug) {
          plot.hasBug = false;
          plot.bugAt = 0;
          addInventory(state, 'live_bug', 1, 'normal');
        }
      } else if (plot.status === 'mature' && fCert >= 3) {
        const res = harvestPlotInternal(state, plot, nextT, pet);
        if (res) {
          plot.lastAutoHarvest = {
            petName: String(pet.name || '小宠').slice(0, 40),
            cropId: res.cropId,
            cropName: res.cropName,
            qty: res.qty,
            atMs: nextT,
          };
          const note = `${pet.name} 自动收获 ${res.cropName}×${res.qty}`;
          briefCtx.completedItems.push(note);
          briefCtx.autoNotices?.push(note);
          if (fCert >= 4) {
            if (plot.autoPlan) {
              if (plot.autoPlan.enabled) {
                farmAutoReplantList.push({ plot, pet, useAutoPlan: true });
              }
            } else if (res.prevAutoRepeat) {
              farmAutoReplantList.push({ plot, cropId: res.cropId, batchHours: res.prevBatchHours, pet, useAutoPlan: false });
            }
          }
        }
      } else if (plot.status === 'empty' && fCert >= 4 && plot.autoPlan?.enabled) {
        farmAutoReplantList.push({ plot, pet, useAutoPlan: true });
      }
    }
  }

  // 2b. 牧场与鱼塘（按岗位汇总最高牧渔证书等级，完全独立于咪芽排列顺序）
  const ranchHelpers = ranchPetsStep1;
  const maxRanchHCert = ranchHelpers.reduce((max, p) => Math.max(max, p.certs?.husbandry || 0), 0);
  const boxWasFull = state.insectBox?.unlocked && getInsectBoxStatus(state).full;

  if (maxRanchHCert > 0) {
    for (const a of state.animals) {
      if (a.removed) continue;
      if (maxRanchHCert >= 1 && a.fedUntilMs <= nextT + 6 * HOUR_MS) {
        // 牧渔初级证：持证驻场小宠帮主人照料牧场（优先槽内余粮，其次仓库/诱虫箱）
        tryFeedAnimalAtTime(state, a, nextT, briefCtx, {
          ranchPets: ranchHelpers,
          byStationPet: true,
          stopAtHoursAhead: 6,
        });
      }
      if (maxRanchHCert >= 2 && a.cleanliness <= 70 + 1e-9) {
        a.cleanliness = 100;
        a.dirtyCheckAt = 0;
      }
      if (maxRanchHCert >= 3) {
        const sp = ANIMALS[a.speciesId];
        let collected = 0;
        for (const q of ['normal', 'fine', 'prime']) {
          const cnt = a.pendingProducts[q] || 0;
          if (cnt > 0) {
            addInventory(state, sp.productId, cnt, q);
            a.pendingProducts[q] = 0;
            collected += cnt;
          }
        }
        if (collected > 0) {
          const collector = ranchHelpers.find((p) => (p.certs?.husbandry || 0) >= 3) || ranchHelpers[0];
          a.lastAutoCollect = {
            petName: String(collector?.name || '驻场小宠').slice(0, 40),
            productName: String(ITEMS[sp.productId]?.name || '产物').slice(0, 40),
            qty: collected,
            atMs: nextT,
          };
        }
      }
    }
  }

  const pondHelpers = getStationedPondPets(state)
    .sort((a, b) => (b.certs?.husbandry || 0) - (a.certs?.husbandry || 0));
  const maxPondHCert = pondHelpers.length > 0 ? (pondHelpers[0].certs?.husbandry || 0) : 0;
  const bestPondHarvester = pondHelpers.find((p) => (p.talents || []).includes('water_listener')) || pondHelpers[0] || null;
  const pondCleanerPet = pondHelpers.find((p) => (p.certs?.husbandry || 0) >= 2 && p.stamina >= 8) || pondHelpers[0] || null;

  // 同刻优先从箱内喂家禽，满箱的剩余部分仍由持证小宠收走。
  if (boxWasFull && state.insectBox.count > 0) {
    const keeper = activeStationPets.find((p) => ['ranch', 'pond'].includes(p.stationRole?.area) && p.certs?.husbandry >= 1);
    if (keeper) {
      const taken = state.insectBox.count;
      addInventory(state, 'live_bug', taken, 'normal');
      state.insectBox.count = 0;
      state.insectBox.lastAutoCollect = {
        petName: String(keeper.name || '小宠').slice(0, 40),
        qty: taken,
        atMs: nextT,
      };
      briefCtx.completedItems.push(`${keeper.name} 自动收取满箱活虫 ×${taken}`);
    }
  }

  if (maxPondHCert > 0) {
    for (const [poolId, pool] of Object.entries(state.ponds)) {
      if (!pool.unlocked) continue;
      const needsWater = pool.slots.some((slot) => slot.status === 'growing'
        || (slot.status === 'mature' && maxPondHCert >= 4 && slot.autoRepeat));
      if (maxPondHCert >= 2 && pool.water.remainingMs === 0 && needsWater && pondCleanerPet) {
        let usedPurifier = false;
        if (getAvailableInventory(state, 'water_purifier') >= 1) {
          const savedTool = effects.toolSaveChance > 0 && nextSeeded(state).chance(effects.toolSaveChance);
          usedPurifier = savedTool || consumeInventory(state, 'water_purifier', 1, 'normal', false).ok;
        }
        if (usedPurifier || pondCleanerPet.stamina >= 8) {
          if (!usedPurifier) pondCleanerPet.stamina = Math.max(0, pondCleanerPet.stamina - 4);
          cleanPondWater(pool, poolId, nextT, usedPurifier);
        }
      }
      for (const slot of pool.slots) {
        if (maxPondHCert >= 3 && slot.status === 'mature') {
          const res = harvestPondSlotInternal(state, poolId, slot, nextT, 'keep', bestPondHarvester);
          if (res) {
            slot.lastAutoHarvest = {
              petName: String(bestPondHarvester?.name || '驻场小宠').slice(0, 40),
              fishId: res.fishId,
              fishName: res.fishName,
              qty: res.qty,
              atMs: nextT,
            };
            const note = `${bestPondHarvester?.name || '驻场小宠'} 自动收获 ${res.fishName}×${res.qty}`;
            briefCtx.completedItems.push(note);
            briefCtx.autoNotices?.push(note);
            if (res.prevAuto && maxPondHCert >= 4) {
              pondAutoRestockList.push({ poolId, slot, fishId: res.fishId, baitId: res.prevBaitId });
            }
          }
        }
      }
    }
  }

  // 2c. 加工自动收取、依赖拉起与常备库存自动补料
  let activeProcKeeper = null;
  for (const pet of activeStationPets) {
    if (pet.stationRole?.area !== 'processing') continue;
    const cCert = pet.certs?.cooking || 0;
    if (cCert >= 2) {
      if (!activeProcKeeper) activeProcKeeper = pet;
      for (const [lineKey, line] of Object.entries(state.processing)) {
        const doneTasks = line.tasks.filter((t) => t.status === 'done');
        for (const t of doneTasks) {
          const collectedQty = collectProcessingJob(state, lineKey, t, nextT);
          if (collectedQty > 0) {
            line.lastAutoCollect = {
              petName: String(pet.name || '小宠').slice(0, 40),
              itemName: String(t.name || '成品').slice(0, 40),
              qty: collectedQty,
              atMs: nextT,
            };
          }
        }
      }
    }
  }
  if (hasWaitingProcessingTasks(state)) {
    promoteWaitingProcessingTasks(state, nextT);
  }
  if (activeProcKeeper) {
    tryAutoQueueProcessing(state, activeProcKeeper, nextT, briefCtx);
  }

  // 2d. 厨房固定灶台分配（高级 1 口，大师 2 口：自动端菜 + 自动开锅）
  const kitchenAssignments = getStationedKitchenAssignments(state, activeStationPets);
  for (let pass = 0; pass < state.restaurant.stoves.length; pass++) {
    let servedAny = false;
    for (const { pet, stoves: assignedStoves } of kitchenAssignments) {
      for (const stove of assignedStoves) {
        if (stove.status === 'ready') {
          const sr = tryServeStoveToShowcase(state, stove, nextT);
          if (sr.ok) {
            stove.lastAutoServe = {
              petName: String(pet.name || '小宠').slice(0, 40),
              recipeName: String(sr.recipeName || '料理').slice(0, 40),
              servings: Math.max(1, Number(sr.served) || 1),
              atMs: nextT,
            };
            briefCtx.completedItems.push(`${pet.name} 自动端出「${sr.recipeName}」`);
            servedAny = true;
          }
        }
      }
    }
    if (!servedAny) break;
  }
  let autoCookedAny = false;
  for (const { pet, stoves: assignedStoves } of kitchenAssignments) {
    for (const stove of assignedStoves) {
      if (stove.status === 'idle' && stove.autoPlan?.enabled) {
        if (tryAutoCookStove(state, stove, pet, nextT, briefCtx).ok) {
          autoCookedAny = true;
        }
      }
    }
  }
  // 厨房自动开锅若扣走了加工品，立即让驻场加工小宠补排空闲工位
  if (autoCookedAny && activeProcKeeper) {
    tryAutoQueueProcessing(state, activeProcKeeper, nextT, briefCtx);
  }

  // --- (3) 自动补充（仅已花钱解锁的自动饲料槽且只吃手动填入槽里的粮） ---
  for (const a of state.animals) {
    if (a.removed) continue;
    if (a.fedUntilMs > nextT && a.hungrySinceMs !== null) {
      a.hungrySinceMs = null;
    }
    if (a.fedUntilMs <= nextT) {
      tryFeedAnimalAtTime(state, a, nextT, briefCtx, { ranchPets: ranchPetsStep1, troughOnly: true });
      if (a.fedUntilMs <= nextT && !a.hungrySinceMs) {
        a.hungrySinceMs = a.fedUntilMs;
        a.produceRemainingMs = Math.max(1, a.nextProduceAt - nextT);
      }
    }
  }

  // --- (4) 恢复生产 ---
  for (const item of farmAutoReplantList) {
    if (item.useAutoPlan) {
      tryAutoPlantPlot(state, item.plot, item.pet, nextT, briefCtx);
      continue;
    }
    const crop = CROPS[item.cropId];
    const keepMin = crop?.rare ? 1 : 0;
    if (getAvailableInventory(state, `seed_${item.cropId}`) > keepMin) {
      plantPlotInternal(state, item.plot, item.cropId, item.batchHours, null, false, true, nextT, item.pet);
    }
  }
  for (const item of pondAutoRestockList) {
    const aq = AQUATICS[item.fishId];
    if (!aq || state.ponds[item.poolId].water.remainingMs === 0) continue;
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
        item.slot.dirtySinceMs = null;
        item.slot.dirtyYieldPenalty = false;
        item.slot.eventTriggered = null;
        item.slot.autoRepeat = true;
        item.slot.readySizeType = null;
        item.slot.readyWeightKg = null;
        item.slot.lastAutoHarvest = null;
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
      briefCtx.hazards.push(`${a.name}（${ANIMALS[a.speciesId]?.name}）断粮超 24h 已离场`);
    }
  }
  state.animals = state.animals.filter((a) => !a.removed);

  for (const [poolId, pool] of Object.entries(state.ponds)) {
    if (!pool.unlocked) continue;
    for (const slot of pool.slots) {
      if ((slot.status === 'mature' && slot.spoilAt <= nextT) || (slot.status === 'growing' && slot.dirtySinceMs && slot.dirtySinceMs + POND_DIRTY_SPOIL_HOURS * HOUR_MS <= nextT)) {
        slot.status = 'spoiled';
        slot.dirtySinceMs = null;
        slot.readySizeType = null;
        slot.readyWeightKg = null;
        briefCtx.hazards.push(`${POND_POOLS[poolId].name} #${slot.id + 1} 逾期报废`);
      }
    }
  }
  for (const stove of state.restaurant.stoves) {
    if (stove.status === 'ready' && !state.restaurant.warmerUnlocked && stove.burnAt > 0 && stove.burnAt <= nextT) {
      const rec = RECIPES[stove.recipeId];
      applyStoveBurnOutcome(state, stove);
      briefCtx.hazards.push(`灶台 ${stove.id + 1}「${rec?.name || '料理'}」过火成糊菜（7折降价，仍可端出）`);
    }
  }
}
