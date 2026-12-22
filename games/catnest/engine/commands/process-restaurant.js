const query = new URL(import.meta.url).search;
const {
  PROCESSED_GOODS, FEED_AND_BAIT_RECIPES, EXPEDITION_EQUIPMENT, CLOTH_CARE_ITEMS,
  getMasteryTier, getRecipeCookMinutes, getStationSpeedBonus, RECIPES, ITEMS, computeRecipePricing, isRecipeUnlocked,
} = await import(new URL(`../../data.js${query}`, import.meta.url).href);
const {
  HOUR_MS, MAX_PROCESSING_QUEUE, nextSeeded, makeUid, addInventory, getAvailableInventory,
  consumeInventory, refundConsumedLog, flattenConsumedLog, getMapPermBonuses,
} = await import(new URL(`../helpers.js${query}`, import.meta.url).href);
const { getStationedKitchenPets } = await import(new URL(`../animal-care.js${query}`, import.meta.url).href);
const {
  addXp, simulatePlaceServings, commitPlaceServings, tryServeStoveToShowcase,
  buildProcessedOutputs, getProcessingDurationMs, collectProcessingJob, pumpProcessingLine,
} = await import(new URL(`../domain-ops.js${query}`, import.meta.url).href);
const { computeRecipeMaterialTree } = await import(new URL(`../timeline.js${query}`, import.meta.url).href);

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
    if (cc.id === 'soft_bedding') state.clothCare.beddingUntilMs = t + dur;
    else state.clothCare.cushionUntilMs = t + dur;
    return succeed(`已启用 72h ${cc.name}`);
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

    const kitchenSpeed = 1 + getStationSpeedBonus(state, 'kitchen');
    const baseCookMs = getRecipeCookMinutes(rec.hours) * 60_000 * batches;
    const durMs = Math.max(60000, Math.round(baseCookMs / kitchenSpeed));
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
  },

  serve_dish({ state, command, t, fail, succeed }) {
    const stove = state.restaurant.stoves.find((s) => s.id === command.stoveId);
    if (!stove) return fail('灶台不存在');
    const sr = tryServeStoveToShowcase(state, stove, t);
    if (!sr.ok) return fail(sr.reason);
    return succeed(`已端出「${sr.recipeName} ×${sr.served}」上架`);
  },

  clear_burned_stove({ state, command, t, fail, succeed }) {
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
  },

  withdraw_showcase({ state, command, t, fail, succeed }) {
    const slots = state.restaurant.showcase.slots;
    let idx = Number(command.slotIndex);
    if (command.recipeId) {
      const wantQ = command.quality || 'normal';
      const wantP = Number(command.unitPrice);
      const cur = slots[idx];
      if (!cur || cur.recipeId !== command.recipeId || cur.quality !== wantQ || (Number.isFinite(wantP) && wantP > 0 && cur.unitPrice !== wantP)) {
        idx = slots.findIndex((s) => s && s.recipeId === command.recipeId && s.quality === wantQ && (!Number.isFinite(wantP) || wantP <= 0 || s.unitPrice === wantP));
      }
    }
    const slot = slots[idx];
    if (!slot || slot.count <= 0) return fail('橱窗格为空或已售罄');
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
    if (slot.count <= 0) slots.splice(idx, 1);
    return succeed(`已撤回 ${RECIPES[slot.recipeId]?.name} ×${qty} 至备餐柜`);
  },

  relist_prep({ state, command, t, fail, succeed }) {
    const items = state.restaurant.prepCabinet.items;
    let idx = Number(command.index);
    if (command.recipeId) {
      const wantQ = command.quality || 'normal';
      const wantP = Number(command.unitPrice);
      const cur = items[idx];
      if (!cur || cur.recipeId !== command.recipeId || (cur.quality || 'normal') !== wantQ || (Number.isFinite(wantP) && wantP > 0 && cur.unitPrice !== wantP)) {
        idx = items.findIndex((it) => it && it.recipeId === command.recipeId && (it.quality || 'normal') === wantQ && (!Number.isFinite(wantP) || wantP <= 0 || it.unitPrice === wantP));
      }
    }
    const item = items[idx];
    if (!item) return fail('备餐柜无此料理');
    const sim = simulatePlaceServings(state, item.recipeId, item.quality || 'normal', item.count, null, item.unitPrice);
    if (sim.showcaseSpace <= 0) return fail('橱窗格位已满或已为预留灶台保留');
    const moveCount = Math.min(item.count, sim.showcaseSpace);
    const unitCost = computeRecipePricing(item.recipeId).unitCost;
    commitPlaceServings(state, item.recipeId, item.quality || 'normal', moveCount, item.unitPrice, unitCost, t, null);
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
      const cur = items[idx];
      if (!cur || cur.recipeId !== command.recipeId || (cur.quality || 'normal') !== wantQ || (Number.isFinite(wantP) && wantP > 0 && cur.unitPrice !== wantP)) {
        idx = items.findIndex((it) => it && it.recipeId === command.recipeId && (it.quality || 'normal') === wantQ && (!Number.isFinite(wantP) || wantP <= 0 || it.unitPrice === wantP));
      }
    }
    const item = items[idx];
    if (!item) return fail('备餐柜无此料理');
    const gain = Math.max(1, Math.round(item.unitPrice * item.count * 0.5));
    state.gold += gain;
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
