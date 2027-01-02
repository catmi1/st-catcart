const query = new URL(import.meta.url).search;
const {
  formatHoursShort, QUALITIES, CROPS, FERTILIZERS, ANIMALS, ANIMAL_GROWTH_ITEMS, BAITS, INSECT_BOX_LEVELS,
  FEED_TROUGH_LEVELS, POND_POOLS, AQUATICS, PROCESSED_GOODS, FEED_AND_BAIT_RECIPES,
  EXPEDITION_SUPPLY_IDS, EXPEDITION_EQUIPMENT, CLOTH_CARE_ITEMS, FURNITURE, RECIPES, EXPANSION_COSTS, BASIC_PET_EGGS, PET_CARE_ITEMS,
  ITEMS, getItemSellUnitPrice, getItemUsages, SHOWCASE_SLOT_CAPACITY,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { getInsectBoxStatus, getTotalInventory, getAvailableInventory } = await import(new URL(`../engine.js${query}`, import.meta.url).href);
const { escapeHtml, fmtNum, formatSalesRate, getFeedHoursForItem } = await import(new URL(`./shared.js${query}`, import.meta.url).href);

/* ==========================================================================
 * Page 6: 仓库 (直出8类分类 · 自动分组排布 · 零结果清空详情 · 品质可售明算)
 * ========================================================================== */
const WAREHOUSE_CATS = Object.freeze([
  ['all', '全部'],
  ['crop', '作物'],
  ['seed_fry', '种苗'],
  ['ranch_pond', '牧渔'],
  ['processed', '加工'],
  ['feed_bait', '粮饵'],
  ['tool', '道具'],
  ['rare', '珍稀'],
]);

function getWarehouseGroupInfo(id, item) {
  if (CROPS[id]) return { cat: 'crop', rank: 0, label: '农作物' };
  if (item.category === 'ranch') return { cat: 'ranch_pond', rank: 1, label: '牧场产物' };
  if (AQUATICS[id] || item.category === 'pond') return { cat: 'ranch_pond', rank: 2, label: '鱼塘水产' };
  if (item.category === 'processed') return { cat: 'processed', rank: 3, label: '加工品' };
  if (id.startsWith('seed_')) return { cat: 'seed_fry', rank: 4, label: '作物种子' };
  if (id.startsWith('fry_')) return { cat: 'seed_fry', rank: 5, label: '鱼塘鱼苗' };
  if (item.subCategory === 'animal_feed') return { cat: 'feed_bait', rank: 6, label: '牧场饲料' };
  if (item.subCategory === 'bait') return { cat: 'feed_bait', rank: 7, label: '鱼塘鱼饵' };
  if (item.subCategory === 'fertilizer' || item.subCategory === 'ranch_care' || id === 'anti_bug_powder' || id === 'water_purifier') {
    return { cat: 'tool', rank: 8, label: '肥料与护理' };
  }
  if (item.category === 'supply' || item.category === 'craft' || item.subCategory === 'pet_care' || item.subCategory === 'pet_training') {
    return { cat: 'tool', rank: 9, label: '探险与小宠' };
  }
  return { cat: 'tool', rank: 10, label: '副产与材料' };
}

function matchesWarehouseCat(entry, cat) {
  if (cat === 'all') return true;
  if (cat === 'rare') return Boolean(entry.item.rare);
  return entry.group.cat === cat;
}

export function renderWarehousePage(state, uiState) {
  const allEntries = Object.entries(state.inventory || {})
    .map(([id, stack]) => {
      const item = ITEMS[id];
      const total = (stack.normal || 0) + (stack.fine || 0) + (stack.prime || 0);
      return item && total > 0
        ? { id, item, stack, total, group: getWarehouseGroupInfo(id, item) }
        : null;
    })
    .filter(Boolean);

  allEntries.sort((a, b) => (
    a.group.rank - b.group.rank
    || (Number(a.item.unlockLevel) || 0) - (Number(b.item.unlockLevel) || 0)
    || (Number(a.item.sellPrice) || 0) - (Number(b.item.sellPrice) || 0)
    || String(a.item.name || '').localeCompare(String(b.item.name || ''), 'zh-Hans-CN')
  ));

  const validCats = new Set(WAREHOUSE_CATS.map(([k]) => k));
  const cat = validCats.has(uiState.whCat) ? uiState.whCat : 'all';
  const quick = uiState.whQuick || 'all';
  const search = (uiState.whSearch || '').trim().toLowerCase();

  const commissionNeedIds = new Set();
  for (const grp of [state.commissions?.basic || [], state.commissions?.bulk || [], state.commissions?.pro || [], state.commissions?.weave || []]) {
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

  const catCounts = Object.fromEntries(WAREHOUSE_CATS.map(([k]) => [k, 0]));
  for (const entry of allEntries) {
    catCounts.all += 1;
    catCounts[entry.group.cat] = (catCounts[entry.group.cat] || 0) + 1;
    if (entry.item.rare) catCounts.rare += 1;
  }

  const filtered = allEntries.filter((entry) => {
    const { id, item, total } = entry;
    if (!matchesWarehouseCat(entry, cat)) return false;

    const rule = state.inventoryRules?.[id] || { mode: 'normal', keepAmount: 0 };
    if (quick === 'commission' && !commissionNeedIds.has(id)) return false;
    if (quick === 'ingredient' && !ingredientIds.has(id)) return false;
    if (quick === 'low' && total > Math.max(3, rule.keepAmount || 0)) return false;
    if (quick === 'protected' && rule.mode === 'normal') return false;
    if (search && !item.name.toLowerCase().includes(search) && !id.toLowerCase().includes(search)) return false;
    return true;
  });

  const hasActiveFilter = cat !== 'all' || quick !== 'all' || search.length > 0;
  const hasQuickFilter = quick !== 'all';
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
      if (crop) usageRows.push({ kind: '菜园播种', detail: `种下后产「${crop.name}」（最短 ${formatHoursShort(crop.baseHours)}）` });
    }
    if (selectedId.startsWith('fry_')) {
      const aq = AQUATICS[selectedId.slice(4)];
      if (aq) usageRows.push({ kind: '鱼塘投苗', detail: `投放至${POND_POOLS[aq.pool]?.name || '鱼塘'}产「${aq.name}」（${formatHoursShort(aq.hours)}）` });
    }
    if (usages?.feedsAnimals?.length) usageRows.push({ kind: '可喂动物', detail: usages.feedsAnimals.map((a) => `${a.name}(+${formatHoursShort(a.hours)})`).join('、') });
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
    const sourceLine = usages?.sourceHint || item.sourceHint || '';
    detailHtml = `
      <div class="cn-sheet-head">
        <span>${escapeHtml(item.name)}</span>
        <small class="cn-num">${availTotal === total ? `持有 ${total}` : `持有 ${total} · 可用 ${availTotal}`}</small>
      </div>
      ${sourceLine ? `<div class="cn-kv is-detail"><span class="cn-kv-k">获取方式</span><span class="cn-kv-v">${escapeHtml(sourceLine)}</span></div>` : ''}

      ${usageRows.length > 2 ? `
        <button type="button" class="cn-collapse-row" data-act="toggle-expand" data-key="usage:${escapeHtml(selectedId)}">物品用途 (${usageRows.length})<span>${uiState.expanded['usage:' + selectedId] ? '收起' : '展开'}</span></button>` : ''}
      ${usageRows.length > 0 && (usageRows.length <= 2 || uiState.expanded['usage:' + selectedId]) ? `
        <div class="cn-kv-list">
          ${usageRows.map((u) => `
            <div class="cn-kv is-detail"><span class="cn-kv-k">${escapeHtml(u.kind)}</span><span class="cn-kv-v">${escapeHtml(u.detail)}</span></div>
          `).join('')}
        </div>
      ` : ''}

      <div class="cn-card-title">库存保护</div>
      <div class="cn-chips">
        <button type="button" class="cn-chip${rule.mode === 'normal' ? ' is-active' : ''}" data-act="set-wh-rule-mode" data-id="${escapeHtml(selectedId)}" data-mode="normal">正常</button>
        <button type="button" class="cn-chip${rule.mode === 'keep' ? ' is-active' : ''}" data-act="set-wh-rule-mode" data-id="${escapeHtml(selectedId)}" data-mode="keep">保留数量</button>
        <button type="button" class="cn-chip${rule.mode === 'lock' ? ' is-active' : ''}" data-act="set-wh-rule-mode" data-id="${escapeHtml(selectedId)}" data-mode="lock">锁定</button>
      </div>
      ${rule.mode === 'keep' ? `
        <div class="cn-kv">
          <span class="cn-kv-k">保留线</span>
          <div style="display:flex;gap:5px;align-items:center;">
            <input type="number" class="cn-input" style="width:76px;" min="0" max="999" value="${escapeHtml(keepDraft)}" data-input="wh-keep-amount" data-id="${escapeHtml(selectedId)}" data-field-key="wh-keep:${escapeHtml(selectedId)}" />
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="save-wh-keep" data-id="${escapeHtml(selectedId)}">保存</button>
          </div>
        </div>
      ` : (rule.mode === 'lock' ? '<div class="cn-muted">已锁定，禁止出售和消耗。</div>' : '')}

      <div class="cn-card-title">出售</div>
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
        <button type="button" class="cn-btn cn-btn-sm${(item.rare || sellQ !== 'normal') ? ' cn-btn-warn' : ' cn-btn-primary'}" data-act="sell-item" data-id="${escapeHtml(selectedId)}" data-qty="1"${availForQ < 1 ? ' disabled' : ''}>卖 1 <span class="cn-action-note">${fmtNum(unitPrice)}金</span></button>
        <button type="button" class="cn-btn cn-btn-sm" data-act="sell-item" data-id="${escapeHtml(selectedId)}" data-qty="5"${availForQ < 5 ? ' disabled' : ''}>卖 5 <span class="cn-action-note">${fmtNum(unitPrice * 5)}金</span></button>
        <button type="button" class="cn-btn cn-btn-sm${(item.rare || sellQ !== 'normal') ? ' cn-btn-warn' : ''}" data-act="sell-item" data-id="${escapeHtml(selectedId)}" data-qty="${Math.max(1, availForQ)}"${availForQ < 1 ? ' disabled' : ''}>卖全可售 <span class="cn-action-note">${availForQ}件·${fmtNum(unitPrice * availForQ)}金</span></button>
      </div>
    `;
  }

  const groupedListHtml = (() => {
    if (filtered.length === 0) return '<div class="cn-empty">未找到匹配物品。</div>';
    const groups = [];
    for (const entry of filtered) {
      const gLabel = entry.group.label;
      const last = groups[groups.length - 1];
      if (last && last.label === gLabel) last.items.push(entry);
      else groups.push({ label: gLabel, items: [entry] });
    }
    const showGroupHeaders = groups.length > 1 || cat === 'all';
    return `
      <div class="cn-list">
        ${groups.map((grp) => `
          ${showGroupHeaders ? `
            <div class="cn-shop-group-head">
              <span>${escapeHtml(grp.label)}</span>
              <small class="cn-num">${grp.items.length} 种</small>
            </div>
          ` : ''}
          ${grp.items.map(({ id, item, total }) => {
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
        `).join('')}
      </div>
    `;
  })();

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span class="cn-head-with-help">仓库清单 (${filtered.length} 种) <button type="button" class="cn-help-btn" data-act="open-guide" data-guide="warehouse" aria-label="仓库玩法说明">?</button></span>
            ${state.furniture?.tool_cabinet?.built ? '<button type="button" class="cn-mini-btn" data-act="apply-recommended-reserves">推荐保留</button>' : ''}
          </div>
          <div class="cn-chip-grid-4">
            ${WAREHOUSE_CATS.map(([k, lbl]) => {
              const cnt = catCounts[k] || 0;
              return `<button type="button" class="cn-chip cn-wh-cat-chip${cat === k ? ' is-active' : ''}${cnt === 0 && k !== 'all' ? ' is-empty' : ''}" data-act="set-wh-cat" data-cat="${k}"><span>${lbl}</span><span class="cn-wh-cat-num cn-num">${cnt}</span></button>`;
            }).join('')}
          </div>
          <div class="cn-search-bar">
            <input type="text" class="cn-input" value="${escapeHtml(uiState.whSearch)}" data-input="wh-search" data-field-key="wh-search" placeholder="搜索物品名称..." />
            <button type="button" class="cn-mini-btn${(uiState.whFiltersOpen || hasQuickFilter) ? ' is-gold' : ''}" data-act="toggle-wh-filters">${uiState.whFiltersOpen ? '收起' : '筛选'}</button>
            ${hasActiveFilter ? '<button type="button" class="cn-mini-btn" data-act="clear-wh-filters">清空</button>' : ''}
          </div>
          ${uiState.whFiltersOpen ? `
            <div class="cn-row-expand">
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
          ${groupedListHtml}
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
    const grpDiff = (Number(a.groupRank) || 0) - (Number(b.groupRank) || 0);
    if (grpDiff !== 0) return grpDiff;
    if (a.sortByPrice || b.sortByPrice) {
      const pDiff = (Number(a.price) || 0) - (Number(b.price) || 0);
      if (pDiff !== 0) return pDiff;
      const lvDiff = (Number(a.unlockLevel) || 0) - (Number(b.unlockLevel) || 0);
      if (lvDiff !== 0) return lvDiff;
    } else {
      const lvDiff = (Number(a.unlockLevel) || 0) - (Number(b.unlockLevel) || 0);
      if (lvDiff !== 0) return lvDiff;
      const hrDiff = (Number(a.sortHours) || 0) - (Number(b.sortHours) || 0);
      if (hrDiff !== 0) return hrDiff;
      const pDiff = (Number(a.price) || 0) - (Number(b.price) || 0);
      if (pDiff !== 0) return pDiff;
    }
    const ordDiff = (Number(a.orderRank) || 0) - (Number(b.orderRank) || 0);
    if (ordDiff !== 0) return ordDiff;
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN');
  });
}

function sortPreviewEntries(list) {
  list.sort((a, b) => {
    const lvDiff = (Number(a.unlockLevel) || 0) - (Number(b.unlockLevel) || 0);
    if (lvDiff !== 0) return lvDiff;
    const grpDiff = (Number(a.groupRank) || 0) - (Number(b.groupRank) || 0);
    if (grpDiff !== 0) return grpDiff;
    const pDiff = (Number(a.price) || 0) - (Number(b.price) || 0);
    if (pDiff !== 0) return pDiff;
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN');
  });
}

const POOL_GROUP_RANK = new Map(Object.keys(POND_POOLS).map((id, rank) => [id, rank]));
const PET_CARE_GROUP = Object.freeze({
  feed: { rank: 2, label: '喂食美食' },
  clean: { rank: 3, label: '洗浴护理' },
  play: { rank: 4, label: '逗乐玩具' },
});
const TOOL_META_DESC = Object.freeze({
  anti_bug_powder: '喷洒后清除虫害，本批作物不再长虫',
  water_purifier: '清理鱼塘异常水质',
  torch: '探险照明补给',
  herb_trowel: '探险采集补给',
  peach_ration: '探险高级干粮补给',
  pet_medicine: '治疗咪芽或牧场动物',
});
const FEED_ITEMS = Object.values(ITEMS).filter((it) =>
  it.buyPrice && (it.subCategory === 'animal_feed' || it.subCategory === 'bait' || it.subCategory === 'byproduct' || it.id === 'ration'));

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
      const seedPrice = Number(ITEMS[seedId]?.buyPrice ?? c.seedBuyPrice) || 0;
      const discovered = !c.rare || state.expeditions.permanentDiscoveries.crops.includes(c.id);
      const unlocked = lv >= c.unlockLevel && discovered;
      pushByLevel({
        id: seedId,
        cat: 'seed',
        groupRank: c.rare ? 1 : 0,
        groupLabel: c.rare ? '珍稀回购' : '常规种子',
        sortHours: c.baseHours,
        name: `${c.name}种子`,
        price: seedPrice,
        unlockLevel: c.unlockLevel,
        meta: `Lv.${c.unlockLevel} · 最短周期 ${formatHoursShort(c.baseHours)}`,
        stock: getTotalInventory(state, seedId),
        stockLabel: '种子',
        productStock: getTotalInventory(state, c.id),
        productLabel: '作物',
        unlocked,
        lockReason: !discovered ? '需探险发现后解锁回购' : `需 Lv.${c.unlockLevel}`,
        kind: 'item',
      });
    }
  } else if (cat === 'animal') {
    for (const a of Object.values(ANIMALS)) {
      const isPoultry = a.category === 'poultry';
      const isPoultryFirst = isPoultry && !state.insectBox?.unlocked;
      pushByLevel({
        id: a.id,
        cat: 'animal',
        groupRank: isPoultry ? 0 : 1,
        groupLabel: isPoultry ? '家禽产蛋' : '牧场畜群',
        name: a.name,
        price: a.buyPrice,
        unlockLevel: a.unlockLevel,
        meta: `Lv.${a.unlockLevel} · 产${ITEMS[a.productId]?.name || ''}${isPoultryFirst ? ' · 首购送诱虫箱' : ''}`,
        stock: (state.animals || []).filter((x) => x.speciesId === a.id).length,
        stockLabel: '在养',
        productStock: getTotalInventory(state, a.productId),
        productLabel: ITEMS[a.productId]?.name || '产物',
        unlocked: lv >= a.unlockLevel,
        lockReason: `需 Lv.${a.unlockLevel}`,
        kind: 'animal',
      });
    }
  } else if (cat === 'fry') {
    for (const a of Object.values(AQUATICS)) {
      const fryId = `fry_${a.id}`;
      const fryPrice = Number(ITEMS[fryId]?.buyPrice ?? a.fryBuyPrice) || 0;
      const discovered = !a.rare || state.expeditions.permanentDiscoveries.fish.includes(a.id);
      const unlocked = lv >= a.unlockLevel && discovered;
      const poolRank = POOL_GROUP_RANK.get(a.pool);
      pushByLevel({
        id: fryId,
        cat: 'fry',
        groupRank: poolRank,
        groupLabel: POND_POOLS[a.pool].name,
        sortHours: a.hours,
        name: `${a.name}苗${a.rare ? '（珍稀回购）' : ''}`,
        price: fryPrice,
        unlockLevel: a.unlockLevel,
        meta: `${POND_POOLS[a.pool].name} · Lv.${a.unlockLevel} · 养殖 ${formatHoursShort(a.hours)}`,
        stock: getTotalInventory(state, fryId),
        stockLabel: '鱼苗',
        productStock: getTotalInventory(state, a.id),
        productLabel: '水产',
        unlocked,
        lockReason: !discovered ? '需探险发现后解锁回购' : `需 Lv.${a.unlockLevel}`,
        kind: 'item',
      });
    }
  } else if (cat === 'feed') {
    for (const it of FEED_ITEMS) {
      const id = it.id;
      const hrs = getFeedHoursForItem(id);
      const bait = BAITS[id];
      const info = id === 'ration'
        ? { rank: 3, label: '探险干粮', desc: '咪芽外出探险基础补给' }
        : it.subCategory === 'byproduct'
          ? { rank: 2, label: '制饵/堆肥辅料', desc: '用于制鱼饵与堆肥，也可加工即时碾制' }
          : bait
            ? { rank: 1, label: '鱼塘诱饵', desc: { herb: '素饵', meat: '荤饵', seafood: '海鲜饵' }[bait.baitType] }
            : { rank: 0, label: '牧场口粮', desc: `单只续粮 +${formatHoursShort(hrs)}` };
      pushByLevel({
        id,
        cat: 'feed',
        groupRank: info.rank,
        groupLabel: info.label,
        name: it.name,
        price: it.buyPrice,
        unlockLevel: it.unlockLevel || 1,
        meta: `${info.desc} · Lv.${it.unlockLevel || 1}`,
        stock: getTotalInventory(state, id),
        unlocked: lv >= (it.unlockLevel || 1),
        lockReason: `需 Lv.${it.unlockLevel || 1}`,
        kind: 'item',
      });
    }
  } else if (cat === 'pet') {
    const collectedCoats = state.expeditions?.permanentDiscoveries?.coats || [];
    let eggIdx = 0;
    for (const eg of Object.values(BASIC_PET_EGGS)) {
      const ownedPetsCount = (state.pets || []).filter((p) => p.coatId === eg.coatId).length;
      const hatchingCount = (state.petEggs || []).filter((e) => e.coatId === eg.coatId).length;
      const hatching = hatchingCount > 0;
      const collected = collectedCoats.includes(eg.coatId);
      const ownedCount = ownedPetsCount + hatchingCount;
      pushByLevel({
        id: `egg_${eg.coatId}`,
        cat: 'pet',
        groupRank: 0,
        groupLabel: '咪芽花色蛋',
        orderRank: eggIdx++,
        coatId: eg.coatId,
        name: eg.name,
        price: eg.buyPrice,
        unlockLevel: eg.unlockLevel,
        meta: `Lv.${eg.unlockLevel} · 孵化 1h${collected ? ' · 已收录' : ''}${hatching ? ' · 孵化中' : ''}`,
        stock: ownedCount,
        unlocked: lv >= eg.unlockLevel,
        lockReason: `需 Lv.${eg.unlockLevel}`,
        kind: 'pet_egg',
      });
    }
    const petIds = [...Object.keys(PET_CARE_ITEMS), 'pet_medicine'];
    for (const id of petIds) {
      const it = ITEMS[id];
      if (!it || !it.buyPrice) continue;
      const careDef = PET_CARE_ITEMS[id];
      const grp = careDef ? (PET_CARE_GROUP[careDef.careAction] || { rank: 5, label: '其他用品' }) : { rank: 5, label: '医疗药品' };
      const desc = it.desc || TOOL_META_DESC[id] || '';
      pushByLevel({
        id,
        cat: 'pet',
        groupRank: grp.rank,
        groupLabel: grp.label,
        sortByPrice: true,
        name: it.name,
        price: it.buyPrice,
        unlockLevel: it.unlockLevel || 1,
        meta: desc ? `${desc} · Lv.${it.unlockLevel || 1}` : `Lv.${it.unlockLevel || 1}`,
        stock: getTotalInventory(state, id),
        unlocked: lv >= (it.unlockLevel || 1),
        lockReason: `需 Lv.${it.unlockLevel || 1}`,
        kind: 'item',
      });
    }
  } else if (cat === 'tool') {
    const fertIds = Object.keys(FERTILIZERS);
    const careIds = ['anti_bug_powder', 'water_purifier', ...Object.keys(ANIMAL_GROWTH_ITEMS), ...Object.keys(CLOTH_CARE_ITEMS)];
    const toolGroups = [
      { rank: 0, label: '菜园肥料', ids: fertIds },
      { rank: 1, label: '庄园护理', ids: careIds },
      { rank: 2, label: '探险补给', ids: EXPEDITION_SUPPLY_IDS },
      { rank: 3, label: '探险装备', ids: Object.keys(EXPEDITION_EQUIPMENT) },
    ];
    for (const grp of toolGroups) {
      for (const id of grp.ids) {
        const it = ITEMS[id];
        if (!it || !it.buyPrice) continue;
        const desc = FERTILIZERS[id]?.desc || ANIMAL_GROWTH_ITEMS[id]?.desc || CLOTH_CARE_ITEMS[id]?.desc || EXPEDITION_EQUIPMENT[id]?.desc || it.desc || TOOL_META_DESC[id] || '';
        pushByLevel({
          id,
          cat: 'tool',
          groupRank: grp.rank,
          groupLabel: grp.label,
          sortByPrice: true,
          name: it.name,
          price: it.buyPrice,
          unlockLevel: it.unlockLevel || 1,
          meta: desc ? `${desc} · Lv.${it.unlockLevel || 1}` : `Lv.${it.unlockLevel || 1}`,
          stock: getTotalInventory(state, id),
          unlocked: lv >= (it.unlockLevel || 1),
          lockReason: `需 Lv.${it.unlockLevel || 1}`,
          kind: 'item',
        });
      }
    }
  } else if (cat === 'expand') {
    const nextPlot = EXPANSION_COSTS.plots[state.plots.length] ?? null;
    const nextStove = state.restaurant.stoves.length < 6 ? EXPANSION_COSTS.stoves[state.restaurant.stoves.length] : null;
    const nextShowcase = EXPANSION_COSTS.showcaseTiers[state.restaurant.showcase.salesTier] || null;
    const nextRanch = EXPANSION_COSTS.ranchCapacitySteps.find((s) => s.cap > state.ranchCapacity) || null;
    const troughLv = Number(state.feedTroughLevel) || 0;
    const nextTrough = FEED_TROUGH_LEVELS[troughLv] || null;
    const nextBox = state.insectBox.unlocked ? (INSECT_BOX_LEVELS[state.insectBox.level] || null) : null;

    if (nextPlot !== null) unlockedEntries.push({ id: 'exp_plot', cat: 'expand', sortByPrice: true, orderRank: 0, expandId: 'plot', name: `菜园扩建 (${state.plots.length}→${state.plots.length + 1}块)`, price: nextPlot, meta: '增加 1 块种植地', unlocked: true, kind: 'expand' });
    if (nextRanch) unlockedEntries.push({ id: 'exp_ranch', cat: 'expand', sortByPrice: true, orderRank: 1, expandId: 'ranch', capacity: nextRanch.cap, name: `牧场栏位 (${state.ranchCapacity}→${nextRanch.cap}只)`, price: nextRanch.cost, meta: '增加活体养殖上限', unlocked: true, kind: 'expand' });
    if (nextBox) unlockedEntries.push({ id: 'exp_box', cat: 'expand', sortByPrice: true, orderRank: 2, expandId: 'inbox', name: `诱虫箱 Lv.${state.insectBox.level + 1}`, price: nextBox.upgradeCost, meta: `${nextBox.per6h}只/6h · 上限${getInsectBoxStatus(state, nextBox.level).cap}`, unlocked: true, kind: 'expand' });
    if (nextTrough) {
      const reqLv = nextTrough.unlockLevel || 3;
      pushByLevel({
        id: 'exp_trough',
        cat: 'expand',
        sortByPrice: true,
        orderRank: 3,
        expandId: 'trough',
        name: troughLv === 0 ? `解锁自动饲料槽 (${nextTrough.cap}份·${formatHoursShort(nextTrough.hours)})` : `自动饲料槽 Lv.${nextTrough.level} (${nextTrough.cap}份·${formatHoursShort(nextTrough.hours)})`,
        price: nextTrough.upgradeCost,
        unlockLevel: reqLv,
        meta: troughLv === 0 ? '手动填粮入槽，动物饿了自动吃槽里余粮' : '扩大槽容量与续航上限',
        unlocked: lv >= reqLv,
        lockReason: `需 Lv.${reqLv}`,
        kind: 'expand',
      });
    }
    if (nextStove !== null) unlockedEntries.push({ id: 'exp_stove', cat: 'expand', sortByPrice: true, orderRank: 4, expandId: 'stove', name: `餐厅灶台 (${state.restaurant.stoves.length}→${state.restaurant.stoves.length + 1}口)`, price: nextStove, meta: '并行开锅 +1', unlocked: true, kind: 'expand' });
    if (nextShowcase) unlockedEntries.push({ id: 'exp_showcase', cat: 'expand', sortByPrice: true, orderRank: 5, expandId: 'showcase', name: `橱窗升级 (${nextShowcase.slots}格·${formatSalesRate(nextShowcase.ratePerHour)})`, price: nextShowcase.cost, meta: `${nextShowcase.name} · 单格上限 ${SHOWCASE_SLOT_CAPACITY} 份`, unlocked: true, kind: 'expand' });
    let procOrd = 6;
    for (const lineKey of ['food', 'compound', 'craft']) {
      const curSlots = state.processing[lineKey].maxSlots;
      const cost = EXPANSION_COSTS.processingSlots[lineKey][curSlots];
      if (cost !== undefined) {
        const lbl = lineKey === 'food' ? '食品加工位' : (lineKey === 'compound' ? '复合加工位' : '织造手作位');
        unlockedEntries.push({ id: `exp_proc_${lineKey}`, cat: 'expand', sortByPrice: true, orderRank: procOrd++, expandId: `proc_${lineKey}`, name: `${lbl} (${curSlots}→${curSlots + 1}位)`, price: cost, meta: '并行加工槽 +1', unlocked: true, kind: 'expand' });
      }
    }
  } else if (cat === 'furniture') {
    const tierLabels = { 1: '1 档 · 金币直购', 2: '2 档 · 进阶建造', 3: '3 档 · 高级建造', 4: '4 档 · 典藏建造' };
    for (const f of Object.values(FURNITURE)) {
      const built = Boolean(state.furniture?.[f.id]?.built);
      if (built) continue;
      const matGold = f.ingredients.reduce((s, i) => s + (ITEMS[i.id]?.sellPrice || 20) * i.qty * 2, 0);
      const directPrice = f.tier === 1 ? f.cost + matGold : f.cost;
      pushByLevel({
        id: f.id,
        cat: 'furniture',
        groupRank: f.tier,
        groupLabel: tierLabels[f.tier] || `${f.tier} 档`,
        name: f.name,
        price: directPrice,
        unlockLevel: f.unlockLevel,
        meta: `Lv.${f.unlockLevel} · ${f.desc}${f.tier > 1 ? ' (材料建造)' : ''}`,
        stock: 0,
        unlocked: lv >= f.unlockLevel,
        lockReason: `需 Lv.${f.unlockLevel}`,
        kind: f.tier === 1 ? 'furniture_direct' : 'furniture_info',
      });
    }
  }

  sortShopEntries(unlockedEntries);
  sortPreviewEntries(previewEntries);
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
  const staleIds = [];
  let animalQty = 0;
  for (const [id, rawQty] of Object.entries(rawCart)) {
    const entry = entryMap.get(id);
    const quote = entry?.kind === 'expand' && typeof rawQty === 'object' && rawQty;
    const qtyNum = quote ? 1 : Math.floor(Number(rawQty) || 0);
    if (!entry || qtyNum <= 0 || (quote && (quote.price !== entry.price || quote.name !== entry.name))) {
      staleIds.push(id);
      continue;
    }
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
  const capacity = items.find((item) => item.expandId === 'ranch')?.capacity ?? state.ranchCapacity;
  const ranchFree = Math.max(0, capacity - (state.animals || []).length);
  const ranchOver = Math.max(0, animalQty - ranchFree);

  return {
    items,
    staleIds,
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
    canCheckout: items.length > 0 && shortBy === 0 && ranchOver === 0 && staleIds.length === 0,
  };
}

export function renderShopCartBar(state, uiState) {
  const cart = resolveCartSummary(state, uiState);
  const origin = uiState.shopOrigin;
  const backLabel = { pets: '小宠', farm: '菜园', ranch: '牧渔' }[origin?.tab];
  const hasItems = cart.totalQty > 0 || cart.staleIds.length > 0;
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
        ${!hasItems && backLabel
          ? `<button type="button" class="cn-btn cn-btn-sm" data-act="switch-tab" data-tab="${escapeHtml(origin.tab)}" data-return-key="${escapeHtml(origin.key)}">回${backLabel}</button>`
          : `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="open-modal" data-modal="cart"${hasItems ? '' : ' disabled'}>${cart.staleIds.length ? '更新购物车' : (hasItems ? `去结账 (${fmtNum(cart.totalCost)}金)` : '去结账')}</button>`}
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
      return `<button type="button" class="cn-btn cn-btn-sm" data-act="jump-pet-furniture" data-id="${e.id}">去建造</button>`;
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
          <button type="button" class="cn-cart-step-btn is-plus" data-act="cart-add" data-id="${escapeHtml(e.id)}" data-delta="1"${animalFull || inCart >= 999 ? ' disabled' : ''} aria-label="增加 1 个">＋</button>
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
        <span class="cn-head-with-help">${escapeHtml(SHOP_CATS.find((c) => c[0] === cat)?.[1] || '商店')} <button type="button" class="cn-help-btn" data-act="open-guide" data-guide="warehouse" aria-label="商店玩法说明">?</button></span>
        <small class="cn-num">${cat === 'animal' ? `牧栏 ${state.animals.length}/${state.ranchCapacity}` : `${unlockedEntries.length} 种`}</small>
      </div>
      ${unlockedEntries.length === 0 ? '<div class="cn-empty">当前等级该分类暂无可购项目。</div>' : (() => {
        const groups = [];
        for (const e of unlockedEntries) {
          const gLabel = e.groupLabel || '';
          const last = groups[groups.length - 1];
          if (last && last.label === gLabel) last.items.push(e);
          else groups.push({ label: gLabel, items: [e] });
        }
        const showGroupHeaders = groups.length > 1 || (cat === 'pet' && Boolean(groups[0]?.label));
        return `
          <div class="cn-list">
            ${groups.map((grp) => `
              ${showGroupHeaders && grp.label ? `
                <div class="cn-shop-group-head">
                  <span>${escapeHtml(grp.label)}</span>
                  <small class="cn-num">${grp.items.length} 项</small>
                </div>
              ` : ''}
              ${grp.items.map((e) => {
                const inCart = cartQtyMap.get(e.id) || 0;
                return `
                  <div data-node-key="shop:${escapeHtml(e.id)}" class="cn-row cn-shop-row${inCart > 0 ? ' is-in-cart' : ''}">
                    <div class="cn-shop-row-main">
                      <div class="cn-row-title">${escapeHtml(e.name)}</div>
                      <div class="cn-row-meta">
                        <span>${escapeHtml(e.meta)}</span>
                        ${e.stock !== undefined
                          ? (e.productStock !== undefined
                            ? `<span class="cn-num">${escapeHtml(e.stockLabel || '自有')} ${e.stock} · ${escapeHtml(e.productLabel || '成品')} ${e.productStock}</span>`
                            : `<span class="cn-num">自有 ${e.stock}</span>`)
                          : ''}
                      </div>
                    </div>
                    <div class="cn-shop-row-price cn-num">${fmtNum(e.price)} 金</div>
                    <div class="cn-shop-row-act">
                      ${renderEntryControls(e)}
                    </div>
                  </div>
                `;
              }).join('')}
            `).join('')}
          </div>
        `;
      })()}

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
