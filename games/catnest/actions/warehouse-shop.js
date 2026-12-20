const query = new URL(import.meta.url).search;
const { clampReserveInput } = await import(new URL(`../engine/validate.js${query}`, import.meta.url).href);

function runExpansionById(tx, expandId) {
  const { runCommand } = tx;
  if (expandId === 'plot' || expandId === 'stove' || expandId === 'showcase' || expandId === 'ranch') {
    return runCommand({ type: 'expand_facility', target: expandId }, { immediate: true });
  }
  if (expandId === 'trough') return runCommand({ type: 'upgrade_feed_trough' }, { immediate: true });
  if (expandId === 'inbox') return runCommand({ type: 'upgrade_insect_box' }, { immediate: true });
  if (expandId.startsWith('pond_u_')) {
    return runCommand({ type: 'unlock_pond_pool', poolId: expandId.slice(7) }, { immediate: true });
  }
  if (expandId.startsWith('pond_s_')) {
    return runCommand({ type: 'expand_pond_slot', poolId: expandId.slice(7) }, { immediate: true });
  }
  if (expandId.startsWith('proc_')) {
    return runCommand({ type: 'expand_facility', target: expandId }, { immediate: true });
  }
  return null;
}

export const warehouseActions = {
  'set-wh-cat'(tx, ds) {
    const { ui } = tx;
    ui.whCat = ds.cat || 'all';
  },
  'set-wh-quick'(tx, ds) {
    const { ui } = tx;
    ui.whQuick = ds.quick || 'all';
  },
  'toggle-wh-filters'(tx) {
    const { ui } = tx;
    ui.whFiltersOpen = !ui.whFiltersOpen;
  },
  'clear-wh-filters'(tx) {
    const { ui } = tx;
    ui.whCat = 'all';
    ui.whQuick = 'all';
    ui.whSearch = '';
  },
  'toggle-shop-preview'(tx) {
    const { ui } = tx;
    ui.shopPreviewOpen = !ui.shopPreviewOpen;
  },
  'select-wh-item'(tx, ds) {
    const { ui } = tx;
    ui.whSelectedItemId = ds.id || null;
  },
  'apply-recommended-reserves'(tx) {
    const { runCommand } = tx;
    runCommand({ type: 'apply_recommended_reserves' });
  },
  'set-wh-rule-mode'(tx, ds) {
    const { ui, runCommand } = tx;
    const draft = ui.reserveDraftByItem?.[ds.id];
    const ruleKeep = tx.gameState.inventoryRules?.[ds.id]?.keepAmount;
    const keepAmt = clampReserveInput(draft === '' ? NaN : draft, clampReserveInput(ruleKeep, 5));
    runCommand({ type: 'set_inventory_rule', itemId: ds.id, mode: ds.mode, keepAmount: keepAmt });
  },
  'save-wh-keep'(tx, ds) {
    const { ui, runCommand } = tx;
    const curMode = tx.gameState.inventoryRules?.[ds.id]?.mode || 'normal';
    if (curMode === 'lock') return;
    const draft = ui.reserveDraftByItem?.[ds.id];
    const ruleKeep = tx.gameState.inventoryRules?.[ds.id]?.keepAmount;
    const keepAmt = draft !== undefined ? clampReserveInput(draft) : clampReserveInput(ruleKeep, 5);
    ui.reserveDraftByItem[ds.id] = String(keepAmt);
    runCommand({ type: 'set_inventory_rule', itemId: ds.id, mode: 'keep', keepAmount: keepAmt });
  },
  'set-wh-sell-q'(tx, ds) {
    const { ui } = tx;
    ui.whSellQuality = ds.quality || 'normal';
  },
  'sell-item'(tx, ds) {
    const { ui, runCommand } = tx;
    runCommand({ type: 'sell_item', itemId: ds.id, quality: ui.whSellQuality, qty: Number(ds.qty) || 1 });
  },
  'set-shop-cat'(tx, ds) {
    const { ui } = tx;
    ui.shopCat = ds.cat || 'seed';
    ui.shopSelectedId = null;
    ui.shopQty = 1;
  },
  'select-shop-item'(tx, ds) {
    const { ui } = tx;
    ui.shopSelectedId = ds.id || null;
    ui.shopQty = 1;
  },
  'set-shop-qty'(tx, ds) {
    const { ui } = tx;
    ui.shopQty = Number(ds.qty) || 1;
  },
  'buy-item'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'buy_item', itemId: ds.id, qty: Number(ds.qty) || 1 });
  },
  'buy-animal'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'buy_animal', speciesId: ds.id }, { immediate: true });
  },
  'run-expand'(tx, ds) {
    runExpansionById(tx, ds.expandId || '');
  },
  'buy-furniture-gold'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'build_furniture', furnitureId: ds.id, useMaterials: false }, { immediate: true });
  },
  'jump-pet-furniture'(tx) {
    const { ui } = tx;
    ui.tab = 'pets';
    ui.petSubtab = 'furniture';
  },
};
