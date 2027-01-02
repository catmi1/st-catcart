export const processActions = {
  'set-process-subtab'(tx, ds) {
    const { ui } = tx;
    ui.processSubtab = ds.sub || 'standard';
    if (ui.processSubtab === 'standard') ui.processTierFilter = 'all';
  },
  'set-proc-filter'(tx, ds) {
    const { ui } = tx;
    ui.processTierFilter = ds.filter || 'all';
  },
  'set-proc-quality'(tx, ds) {
    const { ui } = tx;
    ui.processQuality = ds.quality || 'normal';
  },
  'start-processing'(tx, ds) {
    const { ui, runCommand } = tx;
    runCommand({ type: 'start_processing', recipeId: ds.id, qty: Number(ds.qty) || 1, useQuality: ui.processQuality });
  },
  'craft-feed-bait'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'craft_feed_or_bait', recipeId: ds.id, qty: Number(ds.qty) || 1 });
  },
  'craft-equipment'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'craft_equipment', equipmentId: ds.id });
  },
  'craft-cloth-care'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'craft_cloth_care', itemId: ds.id });
  },
  'use-cloth-care'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'use_cloth_care', itemId: ds.id });
  },
  'collect-processing'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'collect_processing', line: ds.line || undefined, taskUid: ds.uid || undefined });
  },
  'cancel-processing'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'cancel_processing', taskUid: ds.uid });
  },
  'select-stove'(tx, ds) {
    const { ui } = tx;
    ui.restStoveId = Number(ds.stoveId);
    ui.cancelCookStoveId = null;
  },
  'set-rest-cuisine'(tx, ds) {
    const { ui } = tx;
    ui.restCookOrder = null;
    ui.restCuisine = ds.cuisine || 'all';
  },
  'set-rest-dur'(tx, ds) {
    const { ui } = tx;
    ui.restCookOrder = null;
    ui.restDuration = ds.dur || 'all';
  },
  'set-rest-quality'(tx, ds) {
    const { ui } = tx;
    ui.restCookOrder = null;
    ui.restQuality = ds.quality || 'normal';
  },
  'set-rest-batches'(tx, ds) {
    const { ui } = tx;
    ui.restCookOrder = null;
    ui.restBatches = Number(ds.batches) || 1;
  },
  'cycle-rest-batches'(tx, ds) {
    const { ui } = tx;
    ui.restCookOrder = null;
    const has3Star = ds.max === '8';
    const steps = has3Star ? [1, 2, 4, 8] : [1, 2, 3, 4];
    const idx = steps.indexOf(Number(ui.restBatches) || 1);
    ui.restBatches = steps[(idx + 1) % steps.length];
  },
  'toggle-rest-double-ing'(tx) {
    const { ui } = tx;
    ui.restCookOrder = null;
    ui.restDoubleIng = !ui.restDoubleIng;
  },
  'toggle-rest-options'(tx) {
    const { ui } = tx;
    ui.restOptionsOpen = !ui.restOptionsOpen;
  },
  'toggle-rest-preview'(tx) {
    const { ui } = tx;
    ui.restPreviewOpen = !ui.restPreviewOpen;
  },
  'toggle-rest-trend'(tx) {
    const { ui } = tx;
    ui.restTrendOpen = !ui.restTrendOpen;
  },
  'toggle-proc-preview'(tx) {
    const { ui } = tx;
    ui.procPreviewOpen = !ui.procPreviewOpen;
  },
  'cook-dish'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    const idleStove = tx.gameState.restaurant.stoves.find((s) => s.status === 'idle' && s.id === ui.restStoveId)
      || tx.gameState.restaurant.stoves.find((s) => s.status === 'idle');
    if (!idleStove) {
      toast('暂无空闲灶台', 'warning');
      return;
    }
    const res = runCommand({
      type: 'cook_dish',
      stoveId: idleStove.id,
      recipeId: ds.recipeId,
      batches: ui.restBatches,
      doubleIngredients: Boolean(ui.restDoubleIng),
      quality: ui.restQuality,
      reserveShowcase: ui.restReserveShowcase,
    });
    if (res.ok && ds.recipeOrder) ui.restCookOrder = ds.recipeOrder;
  },
  'serve-dish'(tx, ds) {
    const res = tx.runCommand({ type: 'serve_dish', stoveId: Number(ds.stoveId) });
    if (!res?.ok) return;
    const next = res.state.restaurant.stoves.find((s) => s.status === 'ready');
    tx.ui.restStoveId = next?.id ?? Number(ds.stoveId);
    if (res.message?.includes('糊菜')) tx.toast(res.message, 'info');
  },
  'unlock-stove-warmer'(tx) {
    const res = tx.runCommand({ type: 'unlock_stove_warmer' }, { immediate: true });
    if (res?.ok && res.message) tx.toast(res.message, 'info');
  },
  'clear-burned-stove'(tx, ds) {
    const res = tx.runCommand({ type: 'clear_burned_stove', stoveId: Number(ds.stoveId) });
    if (res?.ok && res.message) tx.toast(res.message, 'info');
  },
  'cancel-cook'(tx, ds) {
    const stoveId = Number(ds.stoveId);
    if (tx.ui.cancelCookStoveId !== stoveId) {
      tx.ui.cancelCookStoveId = stoveId;
      return;
    }
    const res = tx.runCommand({ type: 'cancel_cook', stoveId });
    if (res?.ok) {
      tx.ui.cancelCookStoveId = null;
      if (res.message) tx.toast(res.message, 'info');
    }
  },
  'dismiss-cancel-cook'(tx) {
    tx.ui.cancelCookStoveId = null;
  },
  'withdraw-showcase'(tx, ds) {
    const { runCommand } = tx;
    runCommand({
      type: 'withdraw_showcase',
      slotIndex: Number(ds.index),
      recipeId: ds.recipeId || undefined,
      quality: ds.quality || undefined,
      unitPrice: ds.unitPrice ? Number(ds.unitPrice) : undefined,
      burned: ds.burned === '1' ? true : (ds.burned === '0' ? false : undefined),
      doubleIngredients: ds.double === '1' ? true : (ds.double === '0' ? false : undefined),
    });
  },
  'relist-prep'(tx, ds) {
    const { runCommand } = tx;
    runCommand({
      type: 'relist_prep',
      index: Number(ds.index),
      recipeId: ds.recipeId || undefined,
      quality: ds.quality || undefined,
      unitPrice: ds.unitPrice ? Number(ds.unitPrice) : undefined,
      burned: ds.burned === '1' ? true : (ds.burned === '0' ? false : undefined),
      doubleIngredients: ds.double === '1' ? true : (ds.double === '0' ? false : undefined),
    });
  },
  'discard-prep'(tx, ds) {
    const { runCommand } = tx;
    runCommand({
      type: 'discard_prep',
      index: Number(ds.index),
      recipeId: ds.recipeId || undefined,
      quality: ds.quality || undefined,
      unitPrice: ds.unitPrice ? Number(ds.unitPrice) : undefined,
      burned: ds.burned === '1' ? true : (ds.burned === '0' ? false : undefined),
      doubleIngredients: ds.double === '1' ? true : (ds.double === '0' ? false : undefined),
    });
  },
  'buy-nameplate'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'buy_recipe_nameplate', recipeId: ds.recipeId }, { immediate: true });
  },
  'toggle-proc-auto'(tx, ds) {
    const { runCommand, toast } = tx;
    const res = runCommand({ type: 'set_processing_auto_enabled', enabled: ds.val === '1' });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'set-proc-auto-target'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    const cmd = {
      type: 'set_processing_auto_target',
      recipeId: ds.id,
    };
    if (ds.applyQuality === '1') cmd.useQuality = ui.processQuality || 'normal';
    if (ds.delta !== undefined) cmd.delta = Number(ds.delta);
    else cmd.targetQty = Number(ds.target || 0);
    const res = runCommand(cmd);
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'toggle-rest-auto'(tx, ds) {
    const { runCommand, toast } = tx;
    const res = runCommand({ type: 'set_restaurant_auto_enabled', enabled: ds.val === '1' });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'set-stove-auto-plan'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    const stoveId = ds.stoveId !== undefined
      ? Number(ds.stoveId)
      : (tx.gameState.restaurant.stoves.find((s) => s.id === ui.restStoveId)?.id ?? 0);
    const cmd = { type: 'set_stove_auto_plan', stoveId };
    if (ds.clear === '1') {
      cmd.clear = true;
    } else if (ds.toggleOnly === '1') {
      cmd.enabled = ds.val === '1';
    } else {
      cmd.enabled = ds.val !== '0';
      cmd.recipeId = ds.recipeId;
      cmd.batches = Number(ds.batches) || ui.restBatches || 1;
      cmd.doubleIngredients = Boolean(ui.restDoubleIng);
      cmd.quality = ui.restQuality || 'normal';
      cmd.reserveShowcase = Boolean(ui.restReserveShowcase);
    }
    const res = runCommand(cmd);
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'sync-recipe-auto-prep'(tx, ds) {
    const { runCommand, toast } = tx;
    const res = runCommand({
      type: 'sync_recipe_auto_prep',
      recipeId: ds.recipeId,
      batches: Number(ds.batches) || 2,
    });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
};
