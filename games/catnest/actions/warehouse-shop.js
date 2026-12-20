const query = new URL(import.meta.url).search;
const { clampReserveInput } = await import(new URL(`../engine/validate.js${query}`, import.meta.url).href);
const { findShopEntryById, resolveCartSummary } = await import(new URL(`../ui/warehouse-shop.js${query}`, import.meta.url).href);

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
    else ui.shopCart[id] = nextQty;
  },
  'cart-remove'(tx, ds) {
    const { ui } = tx;
    if (!ds.id || !ui.shopCart) return;
    delete ui.shopCart[ds.id];
  },
  'cart-clear'(tx) {
    const { ui } = tx;
    ui.shopCart = {};
  },
  'cart-checkout'(tx) {
    const { ui, runCommand, toast } = tx;
    if (tx.readOnlyProtected) {
      toast('只读保护模式下禁止写入，请先重试读取或确认清空重开', 'warning');
      return;
    }
    const cart = resolveCartSummary(tx.gameState, ui);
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

    const goldBefore = tx.gameState.gold;
    let boughtKinds = 0;
    let boughtQty = 0;
    let failedReason = null;

    for (const item of cart.items) {
      let okCount = 0;
      if (item.kind === 'item') {
        const res = runCommand({ type: 'buy_item', itemId: item.id, qty: item.qty }, { immediate: true, silent: true });
        if (res?.ok) okCount = item.qty;
        else failedReason = res?.reason || failedReason;
      } else if (item.kind === 'animal') {
        for (let i = 0; i < item.qty; i += 1) {
          const res = runCommand({ type: 'buy_animal', speciesId: item.id }, { immediate: true, silent: true });
          if (res?.ok) okCount += 1;
          else {
            failedReason = res?.reason || failedReason;
            break;
          }
        }
      } else if (item.kind === 'pet_egg') {
        const res = runCommand({ type: 'buy_pet_egg', coatId: item.coatId }, { immediate: true, silent: true });
        if (res?.ok) okCount = 1;
        else failedReason = res?.reason || failedReason;
      } else if (item.kind === 'expand') {
        const res = runExpansionById(tx, item.expandId || '');
        if (res?.ok) okCount = 1;
        else failedReason = res?.reason || failedReason;
      } else if (item.kind === 'furniture_direct') {
        const res = runCommand({ type: 'build_furniture', furnitureId: item.id, useMaterials: false }, { immediate: true, silent: true });
        if (res?.ok) okCount = 1;
        else failedReason = res?.reason || failedReason;
      }

      if (okCount > 0) {
        boughtKinds += 1;
        boughtQty += okCount;
        if (okCount >= item.qty) delete ui.shopCart[item.id];
        else ui.shopCart[item.id] = item.qty - okCount;
      }
    }

    const spent = Math.max(0, goldBefore - tx.gameState.gold);
    if (boughtQty > 0) {
      if (Object.keys(ui.shopCart || {}).length === 0) ui.modal = null;
      toast(
        failedReason
          ? `已购入 ${boughtKinds} 种共 ${boughtQty} 件（花 ${spent} 金，余 ${tx.gameState.gold} 金）；部分未购：${failedReason}`
          : `结账成功：购入 ${boughtKinds} 种共 ${boughtQty} 件，共花 ${spent} 金，余 ${tx.gameState.gold} 金`,
        failedReason ? 'warning' : 'info',
      );
    } else {
      toast(failedReason || '结账失败，请检查余额与栏位', 'warning');
    }
  },
};
