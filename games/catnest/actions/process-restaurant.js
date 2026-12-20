const query = new URL(import.meta.url).search;
const { RECIPES } = await import(new URL(`../data.js${query}`, import.meta.url).href);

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
  'select-tree-recipe'(tx, ds) {
    const { ui } = tx;
    if (RECIPES[ds.recipeId]) ui.treeRecipeId = String(ds.recipeId);
  },
  'toggle-tree-all-recipes'(tx) {
    const { ui } = tx;
    ui.treeAllRecipesOpen = !ui.treeAllRecipesOpen;
  },
  'set-tree-batches'(tx, ds) {
    const { ui } = tx;
    ui.treeBatches = Number(ds.batches) || 1;
  },
  'queue-material-tree'(tx) {
    const { ui, runCommand } = tx;
    const res = runCommand({ type: 'queue_material_tree', recipeId: ui.treeRecipeId, batches: ui.treeBatches });
    if (res.ok) tx.toast(res.message, 'info');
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
  'jump-recipe-tree'(tx, ds) {
    const { ui } = tx;
    ui.tab = 'process';
    ui.processSubtab = 'tree';
    ui.treeBatches = Number(ds.batches) || 1;
    if (ds.recipeId && RECIPES[ds.recipeId]) ui.treeRecipeId = String(ds.recipeId);
  },
  'return-to-recipe'({ ui }, ds) {
    ui.tab = 'restaurant';
    ui.restCuisine = RECIPES[ds.recipeId]?.cuisine || 'all';
    ui.restDuration = 'all';
    ui.expanded.rest_ready = false;
    ui.restBatches = ui.treeBatches;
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
    const { runCommand } = tx;
    runCommand({ type: 'serve_dish', stoveId: Number(ds.stoveId) });
  },
  'clear-burned-stove'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'clear_burned_stove', stoveId: Number(ds.stoveId) });
  },
  'withdraw-showcase'(tx, ds) {
    const { runCommand } = tx;
    runCommand({
      type: 'withdraw_showcase',
      slotIndex: Number(ds.index),
      recipeId: ds.recipeId || undefined,
      quality: ds.quality || undefined,
      unitPrice: ds.unitPrice ? Number(ds.unitPrice) : undefined,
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
    });
  },
  'buy-nameplate'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'buy_recipe_nameplate', recipeId: ds.recipeId }, { immediate: true });
  },
};
