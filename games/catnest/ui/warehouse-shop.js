const query = new URL(import.meta.url).search;
const {
  QUALITIES, CROPS, FERTILIZERS, ANIMALS, ANIMAL_DIET_ITEMS, INSECT_BOX_LEVELS,
  FEED_TROUGH_LEVELS, POND_POOLS, AQUATICS, PROCESSED_GOODS, FEED_AND_BAIT_RECIPES,
  EXPEDITION_EQUIPMENT, FURNITURE, RECIPES, EXPANSION_COSTS, BASIC_PET_EGGS, PET_CARE_ITEMS,
  ITEMS, getItemSellUnitPrice, getItemUsages,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { getTotalInventory, getAvailableInventory } = await import(new URL(`../engine.js${query}`, import.meta.url).href);
const { escapeHtml, fmtNum, getFeedHoursForItem } = await import(new URL(`./shared.js${query}`, import.meta.url).href);

/* ==========================================================================
 * Page 6: 仓库 (V3 折叠筛选 · 零结果清空详情 · 锁定禁覆写 · 品质可售明算)
 * ========================================================================== */
export function renderWarehousePage(state, uiState) {
  const allEntries = Object.entries(state.inventory || {})
    .map(([id, stack]) => {
      const item = ITEMS[id];
      const total = (stack.normal || 0) + (stack.fine || 0) + (stack.prime || 0);
      return { id, item, stack, total };
    })
    .filter((e) => e.item && e.total > 0);

  const cat = uiState.whCat || 'all';
  const quick = uiState.whQuick || 'all';
  const search = (uiState.whSearch || '').trim().toLowerCase();

  const commissionNeedIds = new Set();
  for (const grp of [state.commissions?.basic || [], state.commissions?.pro || [], state.commissions?.weave || []]) {
    for (const c of grp) {
      if (!c || typeof c !== 'object' || c.completed) continue;
      if (c.kind === 'weave') {
        for (const r of Array.isArray(c.reqs) ? c.reqs : []) {
          if (r && typeof r === 'object' && r.id) commissionNeedIds.add(r.id);
        }
      } else if (c.itemType !== 'dish' && c.itemId) {
        commissionNeedIds.add(c.itemId);
      }
    }
  }
  const ingredientIds = new Set();
  for (const r of Object.values(RECIPES)) for (const i of r.ingredients) ingredientIds.add(i.id);
  for (const g of Object.values(PROCESSED_GOODS)) for (const i of g.ingredients) ingredientIds.add(i.id);
  for (const f of Object.values(FEED_AND_BAIT_RECIPES)) for (const i of f.ingredients) ingredientIds.add(i.id);
  for (const eq of Object.values(EXPEDITION_EQUIPMENT)) for (const i of eq.ingredients) ingredientIds.add(i.id);
  for (const fur of Object.values(FURNITURE)) for (const i of fur.ingredients) ingredientIds.add(i.id);

  const filtered = allEntries.filter(({ id, item, total }) => {
    if (cat === 'crop' && item.category !== 'crop' && item.category !== 'seed' && !(item.category === 'rare' && (CROPS[id] || id.startsWith('seed_')))) return false;
    if (cat === 'ranch_pond' && item.category !== 'ranch' && item.category !== 'aquatic' && item.category !== 'fry' && !(item.category === 'rare' && (AQUATICS[id] || id.startsWith('fry_')))) return false;
    if (cat === 'processed' && item.category !== 'processed') return false;
    if (cat === 'tool' && !['feed', 'bait', 'tool', 'supply', 'equipment', 'cloth'].includes(item.category)) return false;
    if (cat === 'rare' && !item.rare) return false;

    const rule = state.inventoryRules?.[id] || { mode: 'normal', keepAmount: 0 };
    if (quick === 'commission' && !commissionNeedIds.has(id)) return false;
    if (quick === 'ingredient' && !ingredientIds.has(id)) return false;
    if (quick === 'low' && total > Math.max(3, rule.keepAmount || 0)) return false;
    if (quick === 'protected' && rule.mode === 'normal') return false;
    if (search && !item.name.toLowerCase().includes(search) && !id.toLowerCase().includes(search)) return false;
    return true;
  });

  const hasActiveFilter = cat !== 'all' || quick !== 'all' || search.length > 0;
  const selectedId = filtered.some((x) => x.id === uiState.whSelectedItemId)
    ? uiState.whSelectedItemId
    : (filtered[0]?.id || null);

  let detailHtml = '<div class="cn-empty">无匹配物品，可清空筛选条件重新浏览。</div>';
  if (selectedId && ITEMS[selectedId]) {
    const item = ITEMS[selectedId];
    const stack = state.inventory[selectedId] || { normal: 0, fine: 0, prime: 0 };
    const total = (stack.normal || 0) + (stack.fine || 0) + (stack.prime || 0);
    const rule = state.inventoryRules?.[selectedId] || { mode: 'normal', keepAmount: 0 };
    const usages = getItemUsages(selectedId);
    const usageRows = [];
    if (selectedId.startsWith('seed_')) {
      const crop = CROPS[selectedId.slice(5)];
      if (crop) usageRows.push({ kind: '菜园播种', detail: `种下后产「${crop.name}」（最短 ${crop.baseHours}h）` });
    }
    if (selectedId.startsWith('fry_')) {
      const aq = AQUATICS[selectedId.slice(4)];
      if (aq) usageRows.push({ kind: '鱼塘投苗', detail: `投放至${POND_POOLS[aq.pool]?.name || '鱼塘'}产「${aq.name}」（${aq.hours}h）` });
    }
    if (usages?.feedsAnimals?.length) usageRows.push({ kind: '可喂动物', detail: usages.feedsAnimals.map((a) => `${a.name}(+${a.hours}h)`).join('、') });
    if (usages?.feedsPools?.length) usageRows.push({ kind: '可作鱼饵', detail: usages.feedsPools.map((a) => `${a.name}[${a.pool}]`).join('、') });
    if (usages?.craftsProcessed?.length) usageRows.push({ kind: '可加工', detail: usages.craftsProcessed.map((g) => g.name).join('、') });
    if (usages?.craftsFeedsAndTools?.length) usageRows.push({ kind: '可制粮/饵', detail: usages.craftsFeedsAndTools.map((r) => r.name).join('、') });
    if (usages?.craftsEquipment?.length) usageRows.push({ kind: '织造/布品', detail: usages.craftsEquipment.map((e) => e.name).join('、') });
    if (usages?.craftsFurniture?.length) usageRows.push({ kind: '可建家具', detail: usages.craftsFurniture.map((f) => f.name).join('、') });
    if (usages?.cooksRecipes?.length) usageRows.push({ kind: '可烹菜谱', detail: usages.cooksRecipes.slice(0, 6).map((r) => r.name).join('、') + (usages.cooksRecipes.length > 6 ? ` 等${usages.cooksRecipes.length}道` : '') });
    if (usages?.otherUses?.length && usageRows.length === 0) {
      for (const desc of usages.otherUses.slice(0, 3)) usageRows.push({ kind: '道具用途', detail: desc });
    }

    const sellQ = ['normal', 'fine', 'prime'].includes(uiState.whSellQuality) ? uiState.whSellQuality : 'normal';
    const keepAmt = rule.mode === 'keep' ? (rule.keepAmount || 0) : 0;
    const availForQ = rule.mode === 'lock' ? 0 : Math.min(stack[sellQ] || 0, Math.max(0, total - keepAmt));
    const unitPrice = getItemSellUnitPrice(selectedId, sellQ);
    const keepDraft = uiState.reserveDraftByItem?.[selectedId] ?? String(rule.keepAmount ?? 5);

    const availTotal = getAvailableInventory(state, selectedId);
    detailHtml = `
      <div class="cn-sheet-head">
        <span>${escapeHtml(item.name)} · 用途反查</span>
        <small class="cn-num">${availTotal === total ? `持有 ${total}` : `持有 ${total} · 可用 ${availTotal}`}</small>
      </div>
      <div class="cn-kv-list">
        <div class="cn-kv"><span class="cn-kv-k">品质明细</span><span class="cn-kv-v cn-num">普 ${stack.normal || 0} · 精 ${stack.fine || 0} · 特 ${stack.prime || 0}</span></div>
        <div class="cn-kv"><span class="cn-kv-k">出售单价</span><span class="cn-kv-v cn-num">${QUALITIES[sellQ].name}单价 ${unitPrice} 金</span></div>
      </div>

      ${usageRows.length > 0 ? `
        <div class="cn-card-title">用途去向</div>
        <div class="cn-kv-list">
          ${usageRows.map((u) => `
            <div class="cn-kv"><span class="cn-kv-k">${escapeHtml(u.kind)}</span><span class="cn-kv-v">${escapeHtml(u.detail)}</span></div>
          `).join('')}
        </div>
      ` : '<div class="cn-muted">主要用途：直接出售或提交庄园委托。</div>'}

      <div class="cn-card-title">库存保护规则</div>
      <div class="cn-chips">
        <button type="button" class="cn-chip${rule.mode === 'normal' ? ' is-active' : ''}" data-act="set-wh-rule-mode" data-id="${escapeHtml(selectedId)}" data-mode="normal">正常</button>
        <button type="button" class="cn-chip${rule.mode === 'keep' ? ' is-active' : ''}" data-act="set-wh-rule-mode" data-id="${escapeHtml(selectedId)}" data-mode="keep">保留数量</button>
        <button type="button" class="cn-chip${rule.mode === 'lock' ? ' is-active' : ''}" data-act="set-wh-rule-mode" data-id="${escapeHtml(selectedId)}" data-mode="lock">完全锁定</button>
      </div>
      ${rule.mode === 'keep' ? `
        <div class="cn-kv">
          <span class="cn-kv-k">保留线（高于此数才可用/可售）</span>
          <div style="display:flex;gap:5px;align-items:center;">
            <input type="number" class="cn-input" style="width:76px;" min="0" max="999" value="${escapeHtml(keepDraft)}" data-input="wh-keep-amount" data-id="${escapeHtml(selectedId)}" data-field-key="wh-keep:${escapeHtml(selectedId)}" />
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="save-wh-keep" data-id="${escapeHtml(selectedId)}">保存</button>
          </div>
        </div>
      ` : (rule.mode === 'lock' ? '<div class="cn-muted">当前已完全锁定（禁止出售和作为原料消耗）。如需改保留线请先切到「保留数量」。</div>' : '')}

      <div class="cn-card-title">出售该物品</div>
      <div class="cn-chips">
        ${['normal', 'fine', 'prime'].map((q) => `
          <button type="button" class="cn-chip${sellQ === q ? ' is-active' : ''}" data-act="set-wh-sell-q" data-quality="${q}">${QUALITIES[q].name} (${stack[q] || 0})</button>
        `).join('')}
      </div>
      <div class="cn-kv">
        <span class="cn-kv-k cn-num">预留后可售 ${availForQ} 件</span>
        <span class="cn-kv-v cn-num">${QUALITIES[sellQ].name}单价 ${unitPrice} 金</span>
      </div>
      <div class="cn-actions-wrap">
        <button type="button" class="cn-btn cn-btn-sm${(item.rare || sellQ !== 'normal') ? ' cn-btn-warn' : ' cn-btn-primary'}" data-act="sell-item" data-id="${escapeHtml(selectedId)}" data-qty="1"${availForQ < 1 ? ' disabled' : ''}>卖 1 (${fmtNum(unitPrice)}金)</button>
        <button type="button" class="cn-btn cn-btn-sm" data-act="sell-item" data-id="${escapeHtml(selectedId)}" data-qty="5"${availForQ < 5 ? ' disabled' : ''}>卖 5 (${fmtNum(unitPrice * 5)}金)</button>
        <button type="button" class="cn-btn cn-btn-sm${(item.rare || sellQ !== 'normal') ? ' cn-btn-warn' : ''}" data-act="sell-item" data-id="${escapeHtml(selectedId)}" data-qty="${Math.max(1, availForQ)}"${availForQ < 1 ? ' disabled' : ''}>卖全部可售 (${availForQ} · ${fmtNum(unitPrice * availForQ)}金)</button>
      </div>
    `;
  }

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>仓库清单 (${filtered.length} 种)</span>
            <button type="button" class="cn-mini-btn" data-act="apply-recommended-reserves">推荐保留</button>
          </div>
          <div class="cn-search-bar">
            <input type="text" class="cn-input" value="${escapeHtml(uiState.whSearch)}" data-input="wh-search" data-field-key="wh-search" placeholder="搜索物品名称..." />
            <button type="button" class="cn-mini-btn${(uiState.whFiltersOpen || hasActiveFilter) ? ' is-gold' : ''}" data-act="toggle-wh-filters">${uiState.whFiltersOpen ? '收起' : '筛选'}</button>
            ${hasActiveFilter ? '<button type="button" class="cn-mini-btn" data-act="clear-wh-filters">清空</button>' : ''}
          </div>
          ${uiState.whFiltersOpen ? `
            <div class="cn-row-expand">
              <div class="cn-chips">
                ${[
                  ['all', '全部'],
                  ['crop', '作物/种子'],
                  ['ranch_pond', '牧渔/鱼苗'],
                  ['processed', '加工品'],
                  ['tool', '粮/饵/具'],
                  ['rare', '珍稀'],
                ].map(([k, lbl]) => `
                  <button type="button" class="cn-chip${cat === k ? ' is-active' : ''}" data-act="set-wh-cat" data-cat="${k}">${lbl}</button>
                `).join('')}
              </div>
              <div class="cn-chips">
                ${[
                  ['all', '不限'],
                  ['commission', '委托需要'],
                  ['ingredient', '可作原料'],
                  ['low', '低库存'],
                  ['protected', '已保护'],
                ].map(([k, lbl]) => `
                  <button type="button" class="cn-chip${quick === k ? ' is-active' : ''}" data-act="set-wh-quick" data-quick="${k}">${lbl}</button>
                `).join('')}
              </div>
            </div>
          ` : ''}
          ${filtered.length === 0 ? '<div class="cn-empty">未找到匹配物品。</div>' : `
            <div class="cn-list">
              ${filtered.map(({ id, item, total }) => {
                const rule = state.inventoryRules?.[id] || { mode: 'normal', keepAmount: 0 };
                const avail = getAvailableInventory(state, id);
                const qtyLabel = rule.mode === 'lock'
                  ? `×${total} (已锁)`
                  : (avail < total ? `×${total} (可用 ${avail})` : `×${total}`);
                return `
                  <div data-node-key="wh:${escapeHtml(id)}" class="cn-row is-clickable${selectedId === id ? ' is-selected' : ''}" data-act="select-wh-item" data-id="${escapeHtml(id)}">
                    <div class="cn-row-head">
                      <span class="cn-row-title">${escapeHtml(item.name)} ${rule.mode === 'lock' ? '<span class="cn-tag cn-tag-danger">锁</span>' : (rule.mode === 'keep' ? `<span class="cn-tag cn-tag-warn">留${rule.keepAmount}</span>` : '')}</span>
                      <span class="cn-row-right cn-num">${qtyLabel}</span>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>
      </div>

      <div class="cn-col-right">
        <div class="cn-sheet">${detailHtml}</div>
      </div>
    </div>
  `;
}

/* ==========================================================================
 * Page 7: 商店 (V4 行内加减购物车 + 底部固定结账条 + 结账明细弹窗)
 * ========================================================================== */
const SHOP_CATS = Object.freeze([
  ['seed', '种子'],
  ['animal', '动物'],
  ['fry', '鱼苗'],
  ['feed', '饲料'],
  ['pet', '小宠'],
  ['tool', '工具'],
  ['expand', '扩建'],
  ['furniture', '家具'],
]);

function sortShopEntries(list) {
  list.sort((a, b) => {
    const lvDiff = (Number(a.unlockLevel) || 0) - (Number(b.unlockLevel) || 0);
    if (lvDiff !== 0) return lvDiff;
    return (Number(a.price) || 0) - (Number(b.price) || 0);
  });
}

export function getShopCatalogEntries(state, cat) {
  const lv = state.level || 1;
  const unlockedEntries = [];
  const previewEntries = [];
  const pushByLevel = (entry) => {
    const reqLv = entry.unlockLevel || 1;
    if (entry.unlocked) unlockedEntries.push(entry);
    else if (reqLv <= lv + 2) previewEntries.push(entry);
  };

  if (cat === 'seed') {
    for (const c of Object.values(CROPS)) {
      const seedId = `seed_${c.id}`;
      const seedPrice = Number(ITEMS[seedId]?.buyPrice ?? c.seedPrice) || 0;
      const discovered = !c.rare || state.expeditions.permanentDiscoveries.crops.includes(c.id);
      const unlocked = lv >= c.unlockLevel && discovered;
      pushByLevel({
        id: seedId,
        cat: 'seed',
        name: `${c.name}种子`,
        price: seedPrice,
        unlockLevel: c.unlockLevel,
        meta: `Lv.${c.unlockLevel} · ${c.baseHours}h · 买价 ${seedPrice} 金`,
        stock: getTotalInventory(state, seedId),
        unlocked,
        lockReason: !discovered ? '需探险发现后解锁回购' : `需 Lv.${c.unlockLevel}`,
        kind: 'item',
      });
    }
  } else if (cat === 'animal') {
    for (const a of Object.values(ANIMALS)) {
      const isPoultryFirst = a.category === 'poultry' && !state.insectBox?.unlocked;
      pushByLevel({
        id: a.id,
        cat: 'animal',
        name: a.name,
        price: a.buyPrice,
        unlockLevel: a.unlockLevel,
        meta: `Lv.${a.unlockLevel} · 产${ITEMS[a.productId]?.name || ''}${isPoultryFirst ? ' · 首购送诱虫箱' : ''}`,
        stock: (state.animals || []).filter((x) => x.speciesId === a.id).length,
        unlocked: lv >= a.unlockLevel,
        lockReason: `需 Lv.${a.unlockLevel}`,
        kind: 'animal',
      });
    }
    const collectedCoats = state.expeditions?.permanentDiscoveries?.coats || [];
    for (const eg of Object.values(BASIC_PET_EGGS)) {
      const hatching = (state.petEggs || []).some((e) => e.coatId === eg.coatId);
      const owned = collectedCoats.includes(eg.coatId);
      pushByLevel({
        id: `egg_${eg.coatId}`,
        cat: 'animal',
        coatId: eg.coatId,
        name: eg.name,
        price: eg.buyPrice,
        unlockLevel: eg.unlockLevel,
        meta: `Lv.${eg.unlockLevel} · 1h自动孵化${owned ? ' · 已收录' : ''}${hatching ? ' · 孵化中' : ''}`,
        stock: owned ? 1 : 0,
        unlocked: lv >= eg.unlockLevel,
        lockReason: `需 Lv.${eg.unlockLevel}`,
        kind: 'pet_egg',
      });
    }
  } else if (cat === 'fry') {
    for (const a of Object.values(AQUATICS)) {
      const fryId = `fry_${a.id}`;
      const fryPrice = Number(ITEMS[fryId]?.buyPrice ?? a.fryPrice) || 0;
      const discovered = !a.rare || state.expeditions.permanentDiscoveries.fish.includes(a.id);
      const unlocked = lv >= a.unlockLevel && discovered;
      pushByLevel({
        id: fryId,
        cat: 'fry',
        name: `${a.name}苗`,
        price: fryPrice,
        unlockLevel: a.unlockLevel,
        meta: `${POND_POOLS[a.pool].name} · Lv.${a.unlockLevel} · ${a.hours}h`,
        stock: getTotalInventory(state, fryId),
        unlocked,
        lockReason: !discovered ? '需探险发现后解锁回购' : `需 Lv.${a.unlockLevel}`,
        kind: 'item',
      });
    }
  } else if (cat === 'feed') {
    const feedIds = ['live_bug', 'forage', 'grain_feed', 'mixed_feed', 'fresh_veg_feed', 'herb_bait', 'fishmeal_bait', 'shell_bait', 'ration'];
    for (const id of feedIds) {
      const it = ITEMS[id];
      if (!it || !it.buyPrice) continue;
      const hrs = getFeedHoursForItem(id);
      pushByLevel({
        id,
        cat: 'feed',
        name: it.name,
        price: it.buyPrice,
        unlockLevel: it.unlockLevel || 1,
        meta: `${hrs ? `单只续粮 +${hrs}h` : '基础口粮/探险干粮'} · Lv.${it.unlockLevel || 1}`,
        stock: getTotalInventory(state, id),
        unlocked: lv >= (it.unlockLevel || 1),
        lockReason: `需 Lv.${it.unlockLevel || 1}`,
        kind: 'item',
      });
    }
  } else if (cat === 'pet') {
    const petIds = [...Object.keys(PET_CARE_ITEMS), 'pet_medicine'];
    for (const id of petIds) {
      const it = ITEMS[id];
      if (!it || !it.buyPrice) continue;
      pushByLevel({
        id,
        cat: 'pet',
        name: it.name,
        price: it.buyPrice,
        unlockLevel: it.unlockLevel || 1,
        meta: it.desc || `Lv.${it.unlockLevel || 1}`,
        stock: getTotalInventory(state, id),
        unlocked: lv >= (it.unlockLevel || 1),
        lockReason: `需 Lv.${it.unlockLevel || 1}`,
        kind: 'item',
      });
    }
  } else if (cat === 'tool') {
    const toolIds = [...Object.keys(FERTILIZERS), 'anti_bug_powder', 'water_purifier', 'animal_medicine', 'torch', 'herb_trowel', 'peach_ration'];
    for (const id of toolIds) {
      const it = ITEMS[id];
      if (!it || !it.buyPrice) continue;
      pushByLevel({
        id,
        cat: 'tool',
        name: it.name,
        price: it.buyPrice,
        unlockLevel: it.unlockLevel || 1,
        meta: it.desc || `Lv.${it.unlockLevel || 1}`,
        stock: getTotalInventory(state, id),
        unlocked: lv >= (it.unlockLevel || 1),
        lockReason: `需 Lv.${it.unlockLevel || 1}`,
        kind: 'item',
      });
    }
  } else if (cat === 'expand') {
    const nextPlot = state.plots.length < 18 ? EXPANSION_COSTS.plots[state.plots.length] : null;
    const nextStove = state.restaurant.stoves.length < 6 ? EXPANSION_COSTS.stoves[state.restaurant.stoves.length] : null;
    const nextShowcase = EXPANSION_COSTS.showcaseTiers[state.restaurant.showcase.salesTier] || null;
    const nextRanch = EXPANSION_COSTS.ranchCapacitySteps.find((s) => s.cap > state.ranchCapacity) || null;
    const nextTrough = FEED_TROUGH_LEVELS[state.feedTroughLevel || 1] || null;
    const nextBox = state.insectBox.unlocked ? (INSECT_BOX_LEVELS[state.insectBox.level] || null) : null;

    if (nextPlot !== null) unlockedEntries.push({ id: 'exp_plot', cat: 'expand', expandId: 'plot', name: `菜园扩建 (${state.plots.length}→${state.plots.length + 1}块)`, price: nextPlot, meta: '增加 1 块种植地', unlocked: true, kind: 'expand' });
    if (nextStove !== null) unlockedEntries.push({ id: 'exp_stove', cat: 'expand', expandId: 'stove', name: `餐厅灶台 (${state.restaurant.stoves.length}→${state.restaurant.stoves.length + 1}口)`, price: nextStove, meta: '并行开锅 +1', unlocked: true, kind: 'expand' });
    if (nextShowcase) unlockedEntries.push({ id: 'exp_showcase', cat: 'expand', expandId: 'showcase', name: `橱窗升级 (${nextShowcase.slots}格·${nextShowcase.ratePerHour}份/h)`, price: nextShowcase.cost, meta: `${nextShowcase.name} · 单格上限 64 份`, unlocked: true, kind: 'expand' });
    if (nextRanch) unlockedEntries.push({ id: 'exp_ranch', cat: 'expand', expandId: 'ranch', name: `牧场栏位 (${state.ranchCapacity}→${nextRanch.cap}只)`, price: nextRanch.cost, meta: '增加活体养殖上限', unlocked: true, kind: 'expand' });
    if (nextTrough) unlockedEntries.push({ id: 'exp_trough', cat: 'expand', expandId: 'trough', name: `自动饲料槽 (${nextTrough.hours}h)`, price: nextTrough.upgradeCost, meta: '延长离线续粮保障', unlocked: true, kind: 'expand' });
    if (nextBox) unlockedEntries.push({ id: 'exp_box', cat: 'expand', expandId: 'inbox', name: `诱虫箱 Lv.${state.insectBox.level + 1}`, price: nextBox.upgradeCost, meta: `每6h产${nextBox.per6h} · 上限${nextBox.cap}`, unlocked: true, kind: 'expand' });
    for (const lineKey of ['food', 'compound', 'craft']) {
      const curSlots = state.processing[lineKey].maxSlots;
      const cost = EXPANSION_COSTS.processingSlots[lineKey][curSlots];
      if (cost !== undefined) {
        const lbl = lineKey === 'food' ? '食品加工位' : (lineKey === 'compound' ? '复合加工位' : '织造手作位');
        unlockedEntries.push({ id: `exp_proc_${lineKey}`, cat: 'expand', expandId: `proc_${lineKey}`, name: `${lbl} (${curSlots}→${curSlots + 1}位)`, price: cost, meta: '并行加工槽 +1', unlocked: true, kind: 'expand' });
      }
    }
  } else if (cat === 'furniture') {
    for (const f of Object.values(FURNITURE)) {
      const built = Boolean(state.furniture?.[f.id]?.built);
      const matGold = f.ingredients.reduce((s, i) => s + (ITEMS[i.id]?.sellPrice || 20) * i.qty * 2, 0);
      const directPrice = f.tier === 1 ? f.cost + matGold : f.cost;
      pushByLevel({
        id: f.id,
        cat: 'furniture',
        name: f.name,
        price: directPrice,
        unlockLevel: f.unlockLevel,
        meta: `${f.tier}档·Lv.${f.unlockLevel} · ${f.desc}${f.tier > 1 ? ' (2-4档请在小宠家具页用材料建造)' : ' (1档可折算金币直购)'}`,
        stock: built ? 1 : 0,
        unlocked: lv >= f.unlockLevel && !built,
        lockReason: built ? '已拥有' : `需 Lv.${f.unlockLevel}`,
        kind: f.tier === 1 ? 'furniture_direct' : 'furniture_info',
      });
    }
  }

  sortShopEntries(unlockedEntries);
  sortShopEntries(previewEntries);
  return { unlockedEntries, previewEntries };
}

export function findShopEntryById(state, entryId) {
  for (const [cat] of SHOP_CATS) {
    const { unlockedEntries } = getShopCatalogEntries(state, cat);
    const found = unlockedEntries.find((e) => e.id === entryId);
    if (found) return found;
  }
  return null;
}

export function resolveCartSummary(state, uiState) {
  const rawCart = uiState?.shopCart && typeof uiState.shopCart === 'object' ? uiState.shopCart : {};
  const entryMap = new Map();
  for (const [cat] of SHOP_CATS) {
    const { unlockedEntries } = getShopCatalogEntries(state, cat);
    for (const entry of unlockedEntries) {
      if (entry.kind !== 'furniture_info') entryMap.set(entry.id, entry);
    }
  }

  const items = [];
  let totalQty = 0;
  let totalCost = 0;
  let animalQty = 0;
  for (const [id, rawQty] of Object.entries(rawCart)) {
    const entry = entryMap.get(id);
    const qtyNum = Math.floor(Number(rawQty) || 0);
    if (!entry || qtyNum <= 0) continue;
    const isSingle = entry.kind === 'pet_egg' || entry.kind === 'expand' || entry.kind === 'furniture_direct';
    const qty = isSingle ? 1 : Math.min(999, qtyNum);
    const subtotal = entry.price * qty;
    items.push({ ...entry, qty, isSingle, subtotal });
    totalQty += qty;
    totalCost += subtotal;
    if (entry.kind === 'animal') animalQty += qty;
  }

  const gold = Number(state.gold) || 0;
  const remainingGold = gold - totalCost;
  const shortBy = Math.max(0, totalCost - gold);
  const ranchFree = Math.max(0, (state.ranchCapacity || 0) - (state.animals || []).length);
  const ranchOver = Math.max(0, animalQty - ranchFree);

  return {
    items,
    kindCount: items.length,
    totalQty,
    totalCost,
    gold,
    remainingGold,
    shortBy,
    canAfford: shortBy === 0,
    animalQty,
    ranchFree,
    ranchOver,
    canCheckout: items.length > 0 && shortBy === 0 && ranchOver === 0,
  };
}

export function renderShopCartBar(state, uiState) {
  const cart = resolveCartSummary(state, uiState);
  const hasItems = cart.totalQty > 0;
  return `
    <div data-node-key="shop-cart-bar" class="cn-cart-bar" role="region" aria-label="商店购物车">
      <div class="cn-cart-bar-info">
        ${hasItems ? `
          <div class="cn-cart-bar-top">
            <strong>购物车 <span class="cn-num">${cart.kindCount}</span> 种 · <span class="cn-num">${cart.totalQty}</span> 件</strong>
            <span class="cn-cart-bar-sum ${cart.canAfford ? '' : 'is-danger'} cn-num">合计 ${fmtNum(cart.totalCost)} 金</span>
          </div>
          <div class="cn-cart-bar-sub cn-num">
            ${cart.ranchOver > 0
              ? `<span class="is-danger">牧场栏位不足（空余 ${cart.ranchFree} 位）</span>`
              : (cart.canAfford
                ? `现有 ${fmtNum(cart.gold)} 金 · 买完余 ${fmtNum(cart.remainingGold)} 金`
                : `<span class="is-danger">现有 ${fmtNum(cart.gold)} 金 · 还差 ${fmtNum(cart.shortBy)} 金</span>`)}
          </div>
        ` : `
          <div class="cn-cart-bar-top">
            <span>点商品右侧 <strong>＋</strong> 加入购物车</span>
          </div>
          <div class="cn-cart-bar-sub cn-num">现有 ${fmtNum(cart.gold)} 金</div>
        `}
      </div>
      <div class="cn-cart-bar-acts">
        ${hasItems ? '<button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="cart-clear">清空</button>' : ''}
        <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="open-modal" data-modal="cart"${hasItems ? '' : ' disabled'}>${hasItems ? `去结账 (${fmtNum(cart.totalCost)}金)` : '去结账'}</button>
      </div>
    </div>
  `;
}

export function renderShopPage(state, uiState) {
  const lv = state.level || 1;
  const cat = uiState.shopCat || 'seed';
  const { unlockedEntries, previewEntries } = getShopCatalogEntries(state, cat);
  const cart = resolveCartSummary(state, uiState);
  const cartQtyMap = new Map(cart.items.map((it) => [it.id, it.qty]));

  const renderEntryControls = (e) => {
    const inCart = cartQtyMap.get(e.id) || 0;
    if (e.kind === 'furniture_info') {
      return '<button type="button" class="cn-btn cn-btn-sm" data-act="jump-pet-furniture">去建造</button>';
    }
    const isSingle = e.kind === 'pet_egg' || e.kind === 'expand' || e.kind === 'furniture_direct';
    if (isSingle) {
      if (inCart > 0) {
        return `<button type="button" class="cn-cart-add-btn is-added" data-act="cart-remove" data-id="${escapeHtml(e.id)}" aria-label="移出购物车">已选 ✓</button>`;
      }
      return `<button type="button" class="cn-cart-add-btn" data-act="cart-add" data-id="${escapeHtml(e.id)}" data-delta="1" aria-label="加入购物车">＋</button>`;
    }
    const animalFull = e.kind === 'animal' && cart.animalQty >= cart.ranchFree;
    if (inCart > 0) {
      return `
        <div class="cn-cart-stepper">
          <button type="button" class="cn-cart-step-btn" data-act="cart-add" data-id="${escapeHtml(e.id)}" data-delta="-1" aria-label="减少 1 个">－</button>
          <span class="cn-cart-step-qty cn-num">${inCart}</span>
          <button type="button" class="cn-cart-step-btn" data-act="cart-add" data-id="${escapeHtml(e.id)}" data-delta="1"${animalFull ? ' disabled' : ''} aria-label="增加 1 个">＋</button>
        </div>
      `;
    }
    return `<button type="button" class="cn-cart-add-btn" data-act="cart-add" data-id="${escapeHtml(e.id)}" data-delta="1"${animalFull ? ' disabled' : ''} aria-label="加入购物车">＋</button>`;
  };

  return `
    <div class="cn-subtabs cn-shop-tabs">
      ${SHOP_CATS.map(([k, lbl]) => `
        <button type="button" class="cn-subtab${cat === k ? ' is-active' : ''}" data-act="set-shop-cat" data-cat="${k}">${lbl}</button>
      `).join('')}
    </div>
    <div class="cn-sheet">
      <div class="cn-sheet-head">
        <span>${escapeHtml(SHOP_CATS.find((c) => c[0] === cat)?.[1] || '商店')}</span>
        <small class="cn-num">${cat === 'animal' ? `栏位 ${(state.animals || []).length}/${state.ranchCapacity} · ` : ''}余 ${fmtNum(state.gold)} 金</small>
      </div>
      ${unlockedEntries.length === 0 ? '<div class="cn-empty">当前等级该分类暂无可购项目。</div>' : `
        <div class="cn-list">
          ${unlockedEntries.map((e) => {
            const inCart = cartQtyMap.get(e.id) || 0;
            return `
              <div data-node-key="shop:${escapeHtml(e.id)}" class="cn-row cn-shop-row${inCart > 0 ? ' is-selected' : ''}">
                <div class="cn-shop-row-main">
                  <div class="cn-row-head">
                    <span class="cn-row-title">${escapeHtml(e.name)}</span>
                    <span class="cn-row-right cn-num">${fmtNum(e.price)} 金</span>
                  </div>
                  <div class="cn-row-meta">
                    <span>${escapeHtml(e.meta)}</span>
                    ${e.stock !== undefined ? `<span class="cn-num">自有 ${e.stock}</span>` : ''}
                  </div>
                </div>
                <div class="cn-shop-row-act">
                  ${renderEntryControls(e)}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}

      ${previewEntries.length > 0 ? `
        <button type="button" class="cn-collapse-row" data-act="toggle-shop-preview">
          <span>Lv.${lv + 1}~${lv + 2} 预告 (${previewEntries.length} 项 · 全量看图鉴)</span>
          <span>${uiState.shopPreviewOpen ? '收起' : '展开'}</span>
        </button>
        ${uiState.shopPreviewOpen ? `
          <div class="cn-list">
            ${previewEntries.map((e) => `
              <div data-node-key="shop-prev:${escapeHtml(e.id)}" class="cn-row is-locked">
                <div class="cn-row-head">
                  <span class="cn-row-title">${escapeHtml(e.name)}</span>
                  <span class="cn-tag">${escapeHtml(e.lockReason || `Lv.${e.unlockLevel}`)}</span>
                </div>
                <div class="cn-row-meta">${escapeHtml(e.meta)} · ${fmtNum(e.price)} 金</div>
              </div>
            `).join('')}
          </div>
        ` : ''}
      ` : ''}
    </div>
  `;
}
