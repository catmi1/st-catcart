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
  },
  'set-rest-cuisine'(tx, ds) {
    const { ui } = tx;
    ui.restCuisine = ds.cuisine || 'all';
  },
  'set-rest-dur'(tx, ds) {
    const { ui } = tx;
    ui.restDuration = ds.dur || 'all';
  },
  'set-rest-quality'(tx, ds) {
    const { ui } = tx;
    ui.restQuality = ds.quality || 'normal';
  },
  'set-rest-batches'(tx, ds) {
    const { ui } = tx;
    ui.restBatches = Number(ds.batches) || 1;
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
    runCommand({
      type: 'cook_dish',
      stoveId: idleStove.id,
      recipeId: ds.recipeId,
      batches: ui.restBatches,
      quality: ui.restQuality,
      reserveShowcase: ui.restReserveShowcase,
    });
  },
  'serve-dish'(tx, ds) {
    const res = tx.runCommand({ type: 'serve_dish', stoveId: Number(ds.stoveId) });
    if (res?.ok && res.message && res.message.includes('糊菜')) tx.toast(res.message, 'info');
  },
  'unlock-stove-warmer'(tx) {
    const res = tx.runCommand({ type: 'unlock_stove_warmer' }, { immediate: true });
    if (res?.ok && res.message) tx.toast(res.message, 'info');
  },
  'clear-burned-stove'(tx, ds) {
    const res = tx.runCommand({ type: 'clear_burned_stove', stoveId: Number(ds.stoveId) });
    if (res?.ok && res.message) tx.toast(res.message, 'info');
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
    });
  },
  'buy-nameplate'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'buy_recipe_nameplate', recipeId: ds.recipeId }, { immediate: true });
  },
};
