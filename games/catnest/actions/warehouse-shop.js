const query = new URL(import.meta.url).search;
const { clampReserveInput } = await import(new URL(`../engine/validate.js${query}`, import.meta.url).href);
const { findShopEntryById, resolveCartSummary } = await import(new URL(`../ui/warehouse-shop.js${query}`, import.meta.url).href);

const { advanceCatnestTime, dispatchCatnestCommand } = await import(new URL(`../engine.js${query}`, import.meta.url).href);

function expansionCommand(id) {
  if (id === 'trough') return { type: 'upgrade_feed_trough' };
  if (id === 'inbox') return { type: 'upgrade_insect_box' };
  if (id.startsWith('pond_u_')) return { type: 'unlock_pond_pool', poolId: id.slice(7) };
  if (id.startsWith('pond_s_')) return { type: 'expand_pond_slot', poolId: id.slice(7) };
  return { type: 'expand_facility', target: id };
}

function purchaseCommand(item) {
  switch (item.kind) {
    case 'item': return { type: 'buy_item', itemId: item.id, qty: item.qty };
    case 'animal': return { type: 'buy_animal', speciesId: item.id };
    case 'pet_egg': return { type: 'buy_pet_egg', coatId: item.coatId };
    case 'expand': return expansionCommand(item.expandId);
    case 'furniture_direct': return { type: 'build_furniture', furnitureId: item.id, useMaterials: false };
  }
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
    const stack = tx.gameState.inventory[ds.id];
    ui.whSellQuality = ['normal', 'fine', 'prime'].find((q) => stack?.[q] > 0) || 'normal';
  },
  'apply-recommended-reserves'(tx) {
    const { ui, runCommand } = tx;
    const res = runCommand({ type: 'apply_recommended_reserves' });
    if (res?.ok) ui.reserveDraftByItem = {};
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
    ui.shopPreviewOpen = false;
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
    tx.runCommand(expansionCommand(ds.expandId || ''), { immediate: true });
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
  'cart-add'(tx, ds) {
    const { ui, toast } = tx;
    const id = ds.id;
    const delta = Math.trunc(Number(ds.delta) || 1);
    if (!id || !delta) return;
    if (!ui.shopCart || typeof ui.shopCart !== 'object') ui.shopCart = {};
    const entry = findShopEntryById(tx.gameState, id);
    if (!entry || entry.kind === 'furniture_info') return;

    const isSingle = entry.kind === 'pet_egg' || entry.kind === 'expand' || entry.kind === 'furniture_direct';
    const curQty = Math.max(0, Math.floor(Number(ui.shopCart[id]) || 0));
    if (delta > 0 && entry.kind === 'animal') {
      const cart = resolveCartSummary(tx.gameState, ui);
      if (cart.animalQty >= cart.ranchFree) {
        toast(`牧场栏位不足（当前空余 ${cart.ranchFree} 位）`, 'warning');
        return;
      }
      const addable = Math.min(delta, cart.ranchFree - cart.animalQty);
      ui.shopCart[id] = curQty + addable;
      return;
    }

    const nextQty = isSingle ? (delta > 0 ? 1 : 0) : Math.max(0, Math.min(999, curQty + delta));
    if (nextQty <= 0) delete ui.shopCart[id];
    else ui.shopCart[id] = entry.kind === 'expand' ? { price: entry.price, name: entry.name } : nextQty;
  },
  'cart-remove'(tx, ds) {
    const { ui } = tx;
    if (!ds.id || !ui.shopCart) return;
    delete ui.shopCart[ds.id];
  },
  'cart-clean-stale'({ gameState, ui }) {
    for (const id of resolveCartSummary(gameState, ui).staleIds) delete ui.shopCart[id];
  },
  'cart-clear'(tx) {
    const { ui } = tx;
    ui.shopCart = {};
  },
  'cart-checkout'(tx) {
    const { ui, toast } = tx;
    if (tx.readOnlyProtected) {
      toast('只读保护模式下禁止写入，请先重试读取或确认清空重开', 'warning');
      return;
    }
    // 按同一时刻结算。自动补粮、餐厅收入等不计入本单花费。
    const time = tx.now();
    const settled = advanceCatnestTime(tx.gameState, time);
    const cart = resolveCartSummary(settled, ui);
    if (cart.staleIds.length) {
      for (const id of cart.staleIds) delete ui.shopCart[id];
      toast('部分商品已失效或扩建价格变动，已移出，请重新确认。本次未扣款', 'warning');
      return;
    }
    if (cart.items.length === 0) {
      toast('购物车是空的', 'warning');
      return;
    }
    if (cart.ranchOver > 0) {
      toast(`牧场栏位不足，超出 ${cart.ranchOver} 只`, 'warning');
      return;
    }
    if (!cart.canAfford) {
      toast(`金币不足，还差 ${cart.shortBy} 金`, 'warning');
      return;
    }

    // 引擎返回新状态。全部成功才发布并写档，失败也不会消耗随机数或改动购物车。
    let candidate = settled;
    const ordered = cart.items.sort((a, b) => Number(b.expandId === 'ranch') - Number(a.expandId === 'ranch'));
    for (const item of ordered) {
      const command = purchaseCommand(item);
      const count = item.kind === 'animal' ? item.qty : 1;
      for (let i = 0; i < count; i++) {
        const result = dispatchCatnestCommand(candidate, command, time);
        if (!result.ok) {
          toast(`整单未购买：${result.reason || '请重新确认商品'}`, 'warning');
          return;
        }
        candidate = result.state;
      }
    }
    if (candidate.gold !== settled.gold - cart.totalCost) {
      toast('价格已变动，请重新确认。本次未扣款', 'warning');
      return;
    }
    tx.gameState = candidate;
    tx.persist(true);
    ui.shopCart = {};
    ui.modal = null;
    toast(`结账成功：购入 ${cart.kindCount} 种共 ${cart.totalQty} 件，共花 ${cart.totalCost} 金，余 ${candidate.gold} 金`, 'info');
  },
};
