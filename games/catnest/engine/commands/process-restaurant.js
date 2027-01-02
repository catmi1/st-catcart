const query = new URL(import.meta.url).search;
const {
  formatHoursShort, getActiveStationPets, PROCESSED_GOODS, FEED_AND_BAIT_RECIPES, EXPEDITION_EQUIPMENT, CLOTH_CARE_ITEMS,
  getMasteryTier, getMaxCookBatches, RECIPES, ITEMS, getItemSellUnitPrice, computeRecipePricing, isRecipeUnlocked,
  STOVE_WARMER_UNLOCK, PREP_CABINET_CAPACITY,
} = await import(new URL(`../../data.js${query}`, import.meta.url).href);
const {
  HOUR_MS, MAX_PROCESSING_QUEUE, nextSeeded, makeUid, addInventory, creditGold, getAvailableInventory,
  consumeInventory, refundConsumedLog, flattenConsumedLog, getMapPermBonuses,
} = await import(new URL(`../helpers.js${query}`, import.meta.url).href);
const { getStationedKitchenPets } = await import(new URL(`../animal-care.js${query}`, import.meta.url).href);
const {
  addXp, simulatePlaceServings, commitPlaceServings, tryServeStoveToShowcase,
  buildProcessedOutputs, getCookingDurationMs, getProcessingDurationMs, collectProcessingJob, pumpProcessingLine,
} = await import(new URL(`../domain-ops.js${query}`, import.meta.url).href);
const { computeRecipeMaterialTree } = await import(new URL(`../timeline.js${query}`, import.meta.url).href);
const {
  MAX_PROC_TARGET_QTY, getRecipeStaticDependencyChain, runImmediatePetAutomation,
} = await import(new URL(`../automation.js${query}`, import.meta.url).href);

export const processCommands = {
  // 加工与手作
  start_processing({ state, command, t, fail, succeed }) {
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
      consumedLog.push({ id: ing.id, consumed: res.consumed, lastQuality: res.lastQuality });
      totalWeight += res.qualityWeightSum;
      totalIngCount += ing.qty * qty;
    }

    // 精打细算天赋：驻加工坊排单时 10% 概率省下 1 份原料
    const hasThriftyProc = getActiveStationPets(state, 'processing').some((p) => (p.talents || []).includes('thrifty_cook'));
    if (hasThriftyProc) {
      const saved = consumedLog.at(-1);
      if (saved && nextSeeded(state).chance(0.10)) {
        addInventory(state, saved.id, 1, saved.lastQuality);
        if (saved.consumed && saved.consumed[saved.lastQuality] > 0) {
          saved.consumed[saved.lastQuality] -= 1;
        }
      }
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
  },

  craft_feed_or_bait({ state, command, t, fail, succeed }) {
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
    const extraText = (r.extraOutputs || []).map((ex) => ` + ${ITEMS[ex.id]?.name || ex.id} ×${ex.qty * qty}`).join('');
    return succeed(`制成 ${ITEMS[r.outputId].name} ×${r.outputQty * qty + extraCompost}${extraText}`);
  },

  craft_equipment({ state, command, t, fail, succeed }) {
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
  },

  craft_cloth_care({ state, command, t, fail, succeed }) {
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
  },

  use_cloth_care({ state, command, t, fail, succeed }) {
    const cc = CLOTH_CARE_ITEMS[command.itemId];
    if (!cc) return fail('未知布品');
    if (!consumeInventory(state, cc.id, 1, 'normal', false).ok) return fail(`${cc.name}不足`);
    const dur = cc.durationHours * HOUR_MS;
    if (cc.id === 'soft_bedding') {
      state.clothCare.beddingUntilMs = Math.max(t, state.clothCare.beddingUntilMs || 0) + dur;
    } else {
      state.clothCare.cushionUntilMs = Math.max(t, state.clothCare.cushionUntilMs || 0) + dur;
    }
    return succeed(`已启用${cc.name} · +${formatHoursShort(cc.durationHours)}`);
  },

  collect_processing({ state, command, t, fail, succeed }) {
    const singleOnLine = command.line && state.processing[command.line]?.tasks?.filter((task) => task.status === 'done').length === 1;
    if (!command.taskUid && !singleOnLine && !state.furniture?.tool_cabinet?.built) {
      return fail('需先建造家具「四格工具柜」解锁加工坊一键收取');
    }
    let collected = 0;
    for (const [lineKey, line] of Object.entries(state.processing)) {
      if (command.line && command.line !== lineKey) continue;
      const doneTasks = line.tasks.filter((task) => task.status === 'done' && (!command.taskUid || command.taskUid === task.uid));
      for (const task of doneTasks) {
        collected += collectProcessingJob(state, lineKey, task, t);
      }
    }
    return succeed(`收取加工产物 ×${collected}`);
  },

  cancel_processing({ state, command, t, fail, succeed }) {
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
  },

  queue_material_tree({ state, command, t, fail, succeed }) {
    if (!state.furniture?.tool_cabinet?.built) return fail('建造四格工具柜后可一键排入前置加工');
    const recipe = RECIPES[command.recipeId];
    const unlock = isRecipeUnlocked(state, recipe);
    if (!unlock.ok) return fail(unlock.reason);
    const tree = computeRecipeMaterialTree(state, command.recipeId, Math.min(4, command.batches || 1));
    if (!tree) return fail('未知菜谱');
    const steps = tree.topoSteps || [...tree.stepBreakdown].reverse();
    if (steps.length === 0) return fail('当前无需前置加工');

    const remaining = new Map();
    for (const step of steps) {
      const goods = PROCESSED_GOODS[step.itemId];
      if (!goods || goods.unlockLevel > state.level) return fail('前置加工尚未解锁');
      const line = state.processing[goods.line];
      const room = remaining.get(line) ?? MAX_PROCESSING_QUEUE - line.tasks.length;
      if (room < 1) return fail('加工队列空间不足，本次未排单');
      remaining.set(line, room - 1);
    }
    let queuedNow = 0;
    let queuedWaiting = 0;
    for (const step of steps) {
      const g = PROCESSED_GOODS[step.itemId];
      const line = state.processing[g.line];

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
  },

  // 餐厅
  cook_dish({ state, command, t, fail, succeed }) {
    const stove = state.restaurant.stoves.find((s) => s.id === command.stoveId);
    if (!stove || stove.status !== 'idle') return fail('灶台非空闲');
    const rec = RECIPES[command.recipeId];
    const unlock = isRecipeUnlocked(state, rec);
    if (!unlock.ok) return fail(unlock.reason);

    const mastery = state.restaurant.recipeMastery[rec.id] || { xp: 0, cookedCount: 0, soldCount: 0, nameplateBought: false };
    const tier = getMasteryTier(mastery.xp);
    const maxBatches = getMaxCookBatches(tier);
    const batches = Math.max(1, Math.min(maxBatches, Math.floor(Number(command.batches) || 1)));
    const doubleIngredients = Boolean(command.doubleIngredients);
    const ingMult = doubleIngredients ? 2 : 1;
    const prefQ = command.quality === 'prime' || command.quality === 'fine' ? command.quality : 'normal';

    const consumedLog = [];
    let totalWeight = 0;
    let totalIngs = 0;
    let actualInputCost = 0;
    for (const ing of rec.ingredients) {
      const need = ing.qty * batches * ingMult;
      const res = consumeInventory(state, ing.id, need, prefQ, false);
      if (!res.ok) {
        refundConsumedLog(state, consumedLog);
        return fail(`${ITEMS[ing.id]?.name || ing.id} 不足`);
      }
      consumedLog.push({ id: ing.id, consumed: res.consumed, lastQuality: res.lastQuality });
      for (const [q, cnt] of Object.entries(res.consumed || {})) {
        if (cnt > 0) actualInputCost += cnt * getItemSellUnitPrice(ing.id, q);
      }
      totalWeight += res.qualityWeightSum;
      totalIngs += need;
    }

    // 精打细算天赋：批量烹饪（>=2锅）有 20% 概率省下 1 份辅料
    const hasThriftyCook = getStationedKitchenPets(state).some((p) => (p.talents || []).includes('thrifty_cook'));
    if (hasThriftyCook && batches >= 2) {
      const saved = consumedLog.at(-1);
      if (saved && nextSeeded(state).chance(0.20)) {
        addInventory(state, saved.id, 1, saved.lastQuality);
        actualInputCost = Math.max(0, actualInputCost - getItemSellUnitPrice(saved.id, saved.lastQuality));
      }
    }

    const durMs = getCookingDurationMs(state, rec, batches);
    stove.status = 'cooking';
    stove.recipeId = rec.id;
    stove.batches = batches;
    stove.doubleIngredients = doubleIngredients;
    stove.startedAt = t;
    stove.readyAt = t + durMs;
    stove.burnAt = 0;
    stove.reserveShowcase = Boolean(command.reserveShowcase);
    stove.qualityScore = totalIngs > 0 ? totalWeight / totalIngs : 0;
    stove.actualInputCost = Math.round(actualInputCost * 100) / 100;
    stove.readyQuality = null;
    stove.readyServings = 0;
    stove.readyUnitPrice = 0;
    stove.readyUnitCost = 0;
    stove.readyMasteryXp = 0;
    return succeed(`灶台 ${stove.id + 1} 开始烹制「${rec.name}${doubleIngredients ? '（双倍加料）' : ''}」`);
  },

  cancel_cook({ state, command, t, fail, succeed }) {
    const stove = state.restaurant.stoves.find((s) => s.id === command.stoveId);
    if (!stove || stove.status !== 'cooking') return fail('仅烹制中的灶台可取消');
    const recName = RECIPES[stove.recipeId]?.name || stove.recipeId;
    stove.status = 'idle';
    stove.recipeId = null;
    stove.batches = 1;
    stove.doubleIngredients = false;
    stove.startedAt = 0;
    stove.readyAt = 0;
    stove.burnAt = 0;
    stove.qualityScore = 0;
    stove.actualInputCost = 0;
    stove.readyQuality = null;
    stove.readyServings = 0;
    stove.readyUnitPrice = 0;
    stove.readyUnitCost = 0;
    stove.readyMasteryXp = 0;
    const pausedPlan = Boolean(stove.autoPlan?.enabled);
    if (pausedPlan) stove.autoPlan.enabled = false;
    return succeed(`已取消烹制「${recName}」（原料不退${pausedPlan ? '，已暂停该灶台自动烹饪' : ''}）`);
  },

  cancel_cook({ state, command, t, fail, succeed }) {
    const stove = state.restaurant.stoves.find((s) => s.id === command.stoveId);
    if (!stove || stove.status !== 'cooking') return fail('仅烹制中的灶台可取消');
    const recName = RECIPES[stove.recipeId]?.name || stove.recipeId;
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
    return succeed(`已取消烹制「${recName}」（原料不退）`);
  },

  serve_dish({ state, command, t, fail, succeed }) {
    const stove = state.restaurant.stoves.find((s) => s.id === command.stoveId);
    if (!stove) return fail('灶台不存在');
    const sr = tryServeStoveToShowcase(state, stove, t);
    if (!sr.ok) return fail(sr.reason);
    return succeed(
      sr.isBurned
        ? `已端出「${sr.recipeName}（糊菜降价7折）×${sr.served}」上架`
        : `已端出「${sr.recipeName} ×${sr.served}」上架`,
    );
  },

  unlock_stove_warmer({ state, t, fail, succeed }) {
    if (state.restaurant.warmerUnlocked) return fail('恒温保温灶具已解锁');
    if ((state.level || 1) < STOVE_WARMER_UNLOCK.unlockLevel) {
      return fail(`需要庄园 Lv.${STOVE_WARMER_UNLOCK.unlockLevel}`);
    }
    if (state.gold < STOVE_WARMER_UNLOCK.cost) {
      return fail(`金币不足（需 ${STOVE_WARMER_UNLOCK.cost} 金）`);
    }
    state.gold -= STOVE_WARMER_UNLOCK.cost;
    state.restaurant.warmerUnlocked = true;
    for (const stove of state.restaurant.stoves || []) {
      if (stove.status === 'ready') stove.burnAt = 0;
    }
    return succeed(`已解锁「${STOVE_WARMER_UNLOCK.name}」，所有灶台永久保温不再糊锅`);
  },

  set_processing_auto_enabled({ state, command, t, fail, succeed }) {
    const enabled = Boolean(command.enabled);
    if (!state.processingAuto || typeof state.processingAuto !== 'object') {
      state.processingAuto = { enabled, targets: {} };
    } else {
      state.processingAuto.enabled = enabled;
    }
    const autoRes = enabled ? runImmediatePetAutomation(state, t) : { processed: 0 };
    return succeed(enabled
      ? `已开启加工自动备料${autoRes.processed > 0 ? `，小宠已排入 ${autoRes.processed} 单` : ''}`
      : '已暂停加工自动备料');
  },

  set_processing_auto_target({ state, command, t, fail, succeed }) {
    const g = PROCESSED_GOODS[command.recipeId];
    if (!g) return fail('未知标准加工品');
    if (g.unlockLevel > (state.level || 1)) return fail(`需要庄园 Lv.${g.unlockLevel}`);
    if (!state.processingAuto || typeof state.processingAuto !== 'object') {
      state.processingAuto = { enabled: true, targets: {} };
    }
    if (!state.processingAuto.targets || typeof state.processingAuto.targets !== 'object') {
      state.processingAuto.targets = {};
    }
    const prev = state.processingAuto.targets[g.id];
    const prevQty = Number(prev?.targetQty) || 0;
    let nextQty;
    if (command.delta !== undefined) {
      nextQty = prevQty + Math.trunc(Number(command.delta) || 0);
    } else {
      nextQty = Math.floor(Number(command.targetQty) || 0);
    }
    if (nextQty <= 0) {
      delete state.processingAuto.targets[g.id];
      return succeed(`已移除「${g.name}」常备库存`);
    }
    const hasCooking2 = (state.pets || []).some((p) => (p.certs?.cooking || 0) >= 2);
    if (!hasCooking2) return fail('需先让小宠考取烹饪中级(2级)证方可设置自动备料');
    const clamped = Math.min(MAX_PROC_TARGET_QTY, Math.max(1, nextQty));
    const useQuality = (command.useQuality === 'normal' || command.useQuality === 'fine' || command.useQuality === 'prime')
      ? command.useQuality
      : (prev?.useQuality || 'normal');
    state.processingAuto.targets[g.id] = { targetQty: clamped, useQuality };
    const autoRes = state.processingAuto.enabled !== false ? runImmediatePetAutomation(state, t) : { processed: 0 };
    return succeed(`「${g.name}」常备库存设为 ${clamped}${autoRes.processed > 0 ? '，小宠已开始补料' : ''}`);
  },

  set_restaurant_auto_enabled({ state, command, t, fail, succeed }) {
    const enabled = Boolean(command.enabled);
    state.restaurant.autoCookEnabled = enabled;
    const autoRes = enabled ? runImmediatePetAutomation(state, t) : { cooked: 0 };
    return succeed(enabled
      ? `已开启厨房自动做菜${autoRes.cooked > 0 ? `，厨师已开锅 ${autoRes.cooked} 口` : ''}`
      : '已暂停厨房自动做菜');
  },

  set_stove_auto_plan({ state, command, t, fail, succeed }) {
    const stove = state.restaurant.stoves.find((s) => s.id === Number(command.stoveId));
    if (!stove) return fail('灶台不存在');
    if (command.clear) {
      stove.autoPlan = null;
      return succeed(`已清空 ${stove.id + 1}号灶自动做菜计划`);
    }
    const prev = stove.autoPlan || null;
    const enabled = command.enabled === undefined ? Boolean(prev?.enabled ?? true) : Boolean(command.enabled);
    if (enabled) {
      const hasCooking3 = (state.pets || []).some((p) => (p.certs?.cooking || 0) >= 3);
      if (!hasCooking3) return fail('需先让小宠考取烹饪高级(3级)以上证方可开启自动做菜');
    }
    const recipeId = String(command.recipeId || prev?.recipeId || '');
    const rec = RECIPES[recipeId];
    const unlock = isRecipeUnlocked(state, rec);
    if (!unlock.ok) return fail(unlock.reason);
    const mastery = state.restaurant.recipeMastery[rec.id] || { xp: 0 };
    const maxBatches = getMaxCookBatches(getMasteryTier(mastery.xp));
    const reqBatches = Math.floor(Number(command.batches ?? prev?.batches ?? 1) || 1);
    const batches = Math.max(1, Math.min(maxBatches, reqBatches));
    const rawQ = command.quality ?? prev?.quality ?? 'normal';
    const quality = rawQ === 'prime' || rawQ === 'fine' ? rawQ : 'normal';
    const doubleIngredients = command.doubleIngredients !== undefined
      ? Boolean(command.doubleIngredients)
      : Boolean(prev?.doubleIngredients);
    const reserveShowcase = command.reserveShowcase !== undefined
      ? Boolean(command.reserveShowcase)
      : Boolean(prev?.reserveShowcase);

    stove.autoPlan = {
      enabled,
      recipeId: rec.id,
      batches,
      doubleIngredients,
      quality,
      reserveShowcase,
    };
    const autoRes = enabled ? runImmediatePetAutomation(state, t) : { cooked: 0 };
    return succeed(
      enabled
        ? `${stove.id + 1}号灶已设为自动做「${rec.name}${doubleIngredients ? '(双倍加料)' : ''} ×${batches}锅」${autoRes.cooked > 0 ? '，厨师已立即开锅' : ''}`
        : `已暂停 ${stove.id + 1}号灶自动做菜`,
    );
  },

  sync_recipe_auto_prep({ state, command, t, fail, succeed }) {
    const hasCooking2 = (state.pets || []).some((p) => (p.certs?.cooking || 0) >= 2);
    if (!hasCooking2) return fail('需先让小宠考取烹饪中级(2级)证方可启用自动备料');
    const rec = RECIPES[command.recipeId];
    const unlock = isRecipeUnlocked(state, rec);
    if (!unlock.ok) return fail(unlock.reason);
    const batches = Math.max(1, Math.min(16, Math.floor(Number(command.batches) || 2)));
    const chain = getRecipeStaticDependencyChain(rec.id, batches);
    if (!chain || chain.processedDeps.length === 0) return fail(`「${rec.name}」不需要加工前置材料`);

    if (!state.processingAuto || typeof state.processingAuto !== 'object') {
      state.processingAuto = { enabled: true, targets: {} };
    }
    if (!state.processingAuto.targets || typeof state.processingAuto.targets !== 'object') {
      state.processingAuto.targets = {};
    }
    const wasPaused = state.processingAuto.enabled === false;

    const lv = state.level || 1;
    const synced = [];
    const locked = [];
    for (const dep of chain.processedDeps) {
      if (dep.unlockLevel > lv) {
        locked.push(`${dep.name}(Lv.${dep.unlockLevel})`);
        continue;
      }
      const prev = state.processingAuto.targets[dep.itemId];
      const nextTarget = Math.min(MAX_PROC_TARGET_QTY, Math.max(Number(prev?.targetQty) || 0, dep.qtyNeeded));
      state.processingAuto.targets[dep.itemId] = {
        targetQty: nextTarget,
        useQuality: prev?.useQuality || 'normal',
      };
      synced.push(`${dep.name}≥${nextTarget}`);
    }
    if (synced.length === 0) {
      return fail(`前置加工尚未解锁：${locked.join('、')}`);
    }
    const autoRes = wasPaused ? { processed: 0 } : runImmediatePetAutomation(state, t);
    const lockedNote = locked.length > 0 ? `（未解锁跳过：${locked.join('、')}）` : '';
    const pausedNote = wasPaused ? '（自动备料仍为暂停状态，需在加工页开启后生效）' : '';
    return succeed(
      `已同步备料线：${synced.join('、')}${autoRes.processed > 0 ? `，加工小宠已排入 ${autoRes.processed} 单` : ''}${pausedNote}${lockedNote}`,
      { synced, locked },
    );
  },

  clear_burned_stove({ state, command, t, fail, succeed }) {
    const stove = state.restaurant.stoves.find((s) => s.id === command.stoveId);
    if (!stove || stove.status !== 'burned') return fail('灶台未糊锅');
    stove.status = 'idle';
    stove.recipeId = null;
    stove.batches = 1;
    stove.doubleIngredients = false;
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
  },

  withdraw_showcase({ state, command, t, fail, succeed }) {
    const slots = state.restaurant.showcase.slots;
    let idx = Number(command.slotIndex);
    if (command.recipeId) {
      const wantQ = command.quality || 'normal';
      const wantP = Number(command.unitPrice);
      const wantBurned = command.burned === undefined ? null : Boolean(command.burned);
      const wantDouble = command.doubleIngredients === undefined ? null : Boolean(command.doubleIngredients);
      const cur = slots[idx];
      const matches = (s) => s && s.recipeId === command.recipeId && s.quality === wantQ
        && (!Number.isFinite(wantP) || wantP <= 0 || s.unitPrice === wantP)
        && (wantBurned === null || Boolean(s.burned) === wantBurned)
        && (wantDouble === null || Boolean(s.doubleIngredients) === wantDouble);
      if (!matches(cur)) {
        idx = slots.findIndex(matches);
      }
    }
    const slot = slots[idx];
    if (!slot || slot.count <= 0) return fail('橱窗格为空或已售罄');
    const qty = Math.min(slot.count, Math.max(1, Math.floor(Number(command.count) || slot.count)));
    const prep = state.restaurant.prepCabinet;
    const curPrepTotal = prep.items.reduce((s, it) => s + it.count, 0);
    if (curPrepTotal + qty > (prep.maxItems || PREP_CABINET_CAPACITY)) return fail('备餐柜容量不足');
    slot.count -= qty;
    const isBurned = Boolean(slot.burned);
    const isDouble = Boolean(slot.doubleIngredients);
    const slotCost = Number.isFinite(slot.unitCost) ? slot.unitCost : computeRecipePricing(slot.recipeId, 0, 'normal', isDouble).unitCost;
    const match = prep.items.find((it) => it.recipeId === slot.recipeId && it.quality === slot.quality && Boolean(it.burned) === isBurned && Boolean(it.doubleIngredients) === isDouble && it.unitPrice === slot.unitPrice);
    if (match) {
      const oldCount = match.count || 0;
      const oldCost = Number.isFinite(match.unitCost) ? match.unitCost : slotCost;
      match.count = oldCount + qty;
      match.unitCost = Math.round(((oldCount * oldCost + qty * slotCost) / match.count) * 100) / 100;
    } else {
      const entry = { recipeId: slot.recipeId, quality: slot.quality, count: qty, unitPrice: slot.unitPrice, unitCost: slotCost };
      if (isBurned) entry.burned = true;
      if (isDouble) entry.doubleIngredients = true;
      prep.items.push(entry);
    }
    if (slot.count <= 0) slots.splice(idx, 1);
    return succeed(`已撤回 ${RECIPES[slot.recipeId]?.name} ×${qty} 至备餐柜`);
  },

  relist_prep({ state, command, t, fail, succeed }) {
    const items = state.restaurant.prepCabinet.items;
    let idx = Number(command.index);
    if (command.recipeId) {
      const wantQ = command.quality || 'normal';
      const wantP = Number(command.unitPrice);
      const wantBurned = command.burned === undefined ? null : Boolean(command.burned);
      const wantDouble = command.doubleIngredients === undefined ? null : Boolean(command.doubleIngredients);
      const cur = items[idx];
      const matches = (it) => it && it.recipeId === command.recipeId && (it.quality || 'normal') === wantQ
        && (!Number.isFinite(wantP) || wantP <= 0 || it.unitPrice === wantP)
        && (wantBurned === null || Boolean(it.burned) === wantBurned)
        && (wantDouble === null || Boolean(it.doubleIngredients) === wantDouble);
      if (!matches(cur)) {
        idx = items.findIndex(matches);
      }
    }
    const item = items[idx];
    if (!item) return fail('备餐柜无此料理');
    const isBurned = Boolean(item.burned);
    const isDouble = Boolean(item.doubleIngredients);
    const sim = simulatePlaceServings(state, item.recipeId, item.quality || 'normal', item.count, null, item.unitPrice, isBurned, isDouble);
    if (sim.showcaseSpace <= 0) return fail('橱窗格位已满或已为预留灶台保留');
    const moveCount = Math.min(item.count, sim.showcaseSpace);
    const unitCost = Number.isFinite(item.unitCost) && item.unitCost > 0
      ? item.unitCost
      : computeRecipePricing(item.recipeId, 0, 'normal', isDouble).unitCost;
    commitPlaceServings(state, item.recipeId, item.quality || 'normal', moveCount, item.unitPrice, unitCost, t, null, isBurned, isDouble);
    item.count -= moveCount;
    if (item.count <= 0) items.splice(idx, 1);
    return succeed(moveCount < (moveCount + item.count) ? `已部分上架 ×${moveCount}，其余保留备餐柜` : '已重新上架');
  },

  discard_prep({ state, command, t, fail, succeed }) {
    const items = state.restaurant.prepCabinet.items;
    let idx = Number(command.index);
    if (command.recipeId) {
      const wantQ = command.quality || 'normal';
      const wantP = Number(command.unitPrice);
      const wantBurned = command.burned === undefined ? null : Boolean(command.burned);
      const wantDouble = command.doubleIngredients === undefined ? null : Boolean(command.doubleIngredients);
      const cur = items[idx];
      const matches = (it) => it && it.recipeId === command.recipeId && (it.quality || 'normal') === wantQ
        && (!Number.isFinite(wantP) || wantP <= 0 || it.unitPrice === wantP)
        && (wantBurned === null || Boolean(it.burned) === wantBurned)
        && (wantDouble === null || Boolean(it.doubleIngredients) === wantDouble);
      if (!matches(cur)) {
        idx = items.findIndex(matches);
      }
    }
    const item = items[idx];
    if (!item) return fail('备餐柜无此料理');
    const gain = Math.max(1, Math.round(item.unitPrice * item.count * 0.5));
    creditGold(state, gain);
    items.splice(idx, 1);
    return succeed(`已折价处理，获得 ${gain} 金`);
  },

  buy_recipe_nameplate({ state, command, t, fail, succeed }) {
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
  },

};
