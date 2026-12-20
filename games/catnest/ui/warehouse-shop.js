const query = new URL(import.meta.url).search;
const {
  QUALITIES, ANIMALS, INSECT_BOX_LEVELS, FEED_TROUGH_LEVELS, POND_POOLS, AQUATICS, FURNITURE,
  BASIC_PET_EGGS, EXPANSION_COSTS, ITEMS, getItemSellUnitPrice,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { DATA, getTotalInventory, getAvailableInventory } = await import(new URL(`../engine.js${query}`, import.meta.url).href);
const { escapeHtml, fmtNum, getFeedHoursForItem } = await import(new URL(`./shared.js${query}`, import.meta.url).href);

/* ==========================================================================
 * Page 6: 仓库 (搜索 + 分类芯片 + 紧凑清单 + 用途反查与品质芯片出售)
 * ========================================================================== */
export function renderWarehousePage(state, uiState) {
  const cat = uiState.whCat || 'all';
  const quick = uiState.whQuick || 'all';
  const search = (uiState.whSearch || '').trim().toLowerCase();

  const commissionItemIds = new Set();
  for (const c of [...(state.commissions?.basic || []), ...(state.commissions?.weave || [])]) {
    if (!c || c.completed) continue;
    if (c.itemId) commissionItemIds.add(c.itemId);
    for (const r of (Array.isArray(c.reqs) ? c.reqs : [])) if (r?.id) commissionItemIds.add(r.id);
  }

  const allItems = Object.values(ITEMS).filter((it) => {
    const qty = getTotalInventory(state, it.id);
    const hasRule = state.inventoryRules?.[it.id]?.mode && state.inventoryRules[it.id].mode !== 'normal';
    if (quick === 'low') {
      if (it.unlockLevel > state.level && qty === 0) return false;
      const threshold = Math.max(3, state.inventoryRules?.[it.id]?.keepAmount || 0);
      if (qty >= threshold) return false;
    } else if (qty <= 0 && !hasRule) {
      return false;
    }

    if (cat === 'crop' && it.category !== 'crop' && it.category !== 'seed') return false;
    if (cat === 'ranch_pond' && !['ranch', 'pond', 'fry'].includes(it.category)) return false;
    if (cat === 'processed' && !['processed', 'material'].includes(it.category)) return false;
    if (cat === 'feed' && it.category !== 'feed') return false;
    if (cat === 'craft' && !['craft', 'supply'].includes(it.category)) return false;
    if (cat === 'rare' && !it.rare) return false;

    if (quick === 'commission' && !commissionItemIds.has(it.id)) return false;
    if (quick === 'craftable') {
      const usages = DATA.getItemUsages(it.id);
      if (!usages || (usages.craftsProcessed.length + usages.cooksRecipes.length + usages.craftsFeedsAndTools.length === 0)) return false;
    }

    if (search && !it.name.toLowerCase().includes(search) && !it.id.toLowerCase().includes(search)) return false;
    return true;
  });

  const selectedId = allItems.some((it) => it.id === uiState.whSelectedItemId)
    ? uiState.whSelectedItemId
    : (uiState.whSelectedItemId && ITEMS[uiState.whSelectedItemId] ? uiState.whSelectedItemId : (allItems[0]?.id || null));
  const usages = selectedId ? DATA.getItemUsages(selectedId) : null;
  const selStack = selectedId ? (state.inventory?.[selectedId] || { normal: 0, fine: 0, prime: 0 }) : null;
  const selRule = selectedId ? (state.inventoryRules?.[selectedId] || { mode: 'normal', keepAmount: 0 }) : null;
  const selAvail = selectedId ? getAvailableInventory(state, selectedId) : 0;
  const sellQ = QUALITIES[uiState.whSellQuality] ? uiState.whSellQuality : 'normal';
  const selAvailByQ = selectedId ? getAvailableInventory(state, selectedId, sellQ) : 0;
  const unitSellPrice = usages ? getItemSellUnitPrice(usages.item.id, sellQ) : 0;
  const ruleKeepVal = Number.isFinite(Number(selRule?.keepAmount)) ? Number(selRule.keepAmount) : 5;
  const draftKeepVal = selectedId ? uiState.reserveDraftByItem?.[selectedId] : undefined;
  const keepInputVal = draftKeepVal !== undefined ? draftKeepVal : ruleKeepVal;

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>庄园仓库</span>
            <button type="button" class="cn-mini-btn is-gold" data-act="apply-recommended-reserves">一键推荐保留</button>
          </div>
          <input type="search" class="cn-input" value="${escapeHtml(uiState.whSearch || '')}" data-input="wh-search" data-field-key="wh-search" placeholder="搜索物品名称..." />
          <div class="cn-chips">
            ${[
              ['all', '全部'],
              ['crop', '作物'],
              ['ranch_pond', '牧渔'],
              ['processed', '加工'],
              ['feed', '饲料'],
              ['craft', '手作'],
              ['rare', '珍稀'],
            ].map(([k, lbl]) => `
              <button type="button" class="cn-chip${cat === k ? ' is-active' : ''}" data-act="set-wh-cat" data-cat="${k}">${lbl}</button>
            `).join('')}
          </div>
          <div class="cn-chips">
            ${[
              ['all', '全部'],
              ['low', '库存不足'],
              ['commission', '可交委托'],
              ['craftable', '可作原料'],
            ].map(([k, lbl]) => `
              <button type="button" class="cn-chip${quick === k ? ' is-active' : ''}" data-act="set-wh-quick" data-quick="${k}">${lbl}</button>
            `).join('')}
          </div>
          <div class="cn-list">
            ${allItems.length === 0 ? '<div class="cn-empty">无匹配库存物品。</div>' : allItems.map((it) => {
              const stack = state.inventory?.[it.id] || { normal: 0, fine: 0, prime: 0 };
              const tot = (stack.normal || 0) + (stack.fine || 0) + (stack.prime || 0);
              const rule = state.inventoryRules?.[it.id];
              return `
                <div data-node-key="warehouse:${escapeHtml(it.id)}" class="cn-row is-clickable${selectedId === it.id ? ' is-selected' : ''}" data-act="select-wh-item" data-id="${it.id}">
                  <div class="cn-row-head">
                    <span class="cn-row-title">
                      ${escapeHtml(it.name)}
                      ${it.rare ? '<span class="cn-tag cn-tag-rare">珍稀</span>' : ''}
                      ${rule?.mode === 'lock' ? '<span class="cn-tag cn-tag-warn">已锁定</span>' : (rule?.mode === 'keep' ? `<span class="cn-tag cn-num">保留${rule.keepAmount}</span>` : '')}
                    </span>
                    <span class="cn-row-right cn-num">×${tot} (${it.sellPrice}金)</span>
                  </div>
                  ${(stack.fine > 0 || stack.prime > 0) ? `<div class="cn-row-meta cn-num">普${stack.normal || 0} · 精${stack.fine || 0} · 特${stack.prime || 0}</div>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>

      <div class="cn-col-right">
        <div class="cn-sheet">
          ${!usages ? '<div class="cn-empty">点击左侧任意物品查看用途反查、保留设置与出售。</div>' : `
            <div class="cn-sheet-head">
              <span>${escapeHtml(usages.item.name)} · 用途反查</span>
              <small class="cn-num">可动用 ${selAvail}</small>
            </div>
            <div class="cn-kv-list">
              <div class="cn-kv"><span class="cn-kv-k">库存明细</span><span class="cn-kv-v cn-num">普 ${selStack.normal || 0} / 精 ${selStack.fine || 0} / 特 ${selStack.prime || 0}</span></div>
              <div class="cn-kv"><span class="cn-kv-k">来源说明</span><span class="cn-kv-v">${escapeHtml(usages.sourceHint || '')}</span></div>
              ${usages.feedsAnimals.length ? `<div class="cn-kv"><span class="cn-kv-k">可喂动物</span><span class="cn-kv-v">${usages.feedsAnimals.map((a) => escapeHtml(a.name)).join('、')}</span></div>` : ''}
              ${usages.feedsPools.length ? `<div class="cn-kv"><span class="cn-kv-k">适用水产</span><span class="cn-kv-v">${usages.feedsPools.map((p) => escapeHtml(p.name)).join('、')}</span></div>` : ''}
              ${usages.craftsProcessed.length ? `<div class="cn-kv"><span class="cn-kv-k">可加工</span><span class="cn-kv-v">${usages.craftsProcessed.map((p) => escapeHtml(p.name)).join('、')}</span></div>` : ''}
              ${usages.craftsFeedsAndTools.length ? `<div class="cn-kv"><span class="cn-kv-k">可制料/饵</span><span class="cn-kv-v">${usages.craftsFeedsAndTools.map((p) => escapeHtml(p.name)).join('、')}</span></div>` : ''}
              ${usages.cooksRecipes.length ? `<div class="cn-kv"><span class="cn-kv-k">可做菜谱</span><span class="cn-kv-v">${usages.cooksRecipes.map((r) => escapeHtml(r.name)).join('、')}</span></div>` : ''}
              ${usages.craftsEquipment.length ? `<div class="cn-kv"><span class="cn-kv-k">可制装备/布品</span><span class="cn-kv-v">${usages.craftsEquipment.map((e) => escapeHtml(e.name)).join('、')}</span></div>` : ''}
              ${usages.craftsFurniture.length ? `<div class="cn-kv"><span class="cn-kv-k">可制家具</span><span class="cn-kv-v">${usages.craftsFurniture.map((f) => escapeHtml(f.name)).join('、')}</span></div>` : ''}
              ${usages.otherUses.length ? `<div class="cn-kv"><span class="cn-kv-k">其他用途</span><span class="cn-kv-v">${usages.otherUses.map(escapeHtml).join('；')}</span></div>` : ''}
            </div>

            <div class="cn-card cn-card-muted">
              <div class="cn-card-title">保护规则与安全保留</div>
              <div class="cn-chips">
                ${[
                  ['normal', '正常使用'],
                  ['keep', '保留安全量'],
                  ['lock', '完全锁定'],
                ].map(([m, lbl]) => `
                  <button type="button" class="cn-chip${(selRule?.mode || 'normal') === m ? ' is-active' : ''}" data-act="set-wh-rule-mode" data-id="${usages.item.id}" data-mode="${m}">${lbl}</button>
                `).join('')}
              </div>
              <div class="cn-kv">
                <span class="cn-kv-k">保留数量</span>
                <input type="number" class="cn-input cn-num" min="0" value="${escapeHtml(keepInputVal)}" data-input="wh-keep-amount" data-id="${escapeHtml(usages.item.id)}" data-field-key="wh-keep-amount:${escapeHtml(usages.item.id)}" />
                <button type="button" class="cn-btn cn-btn-sm" data-act="save-wh-keep" data-id="${escapeHtml(usages.item.id)}">保存保留</button>
              </div>
            </div>

            <div class="cn-card cn-card-muted">
              <div class="cn-card-title">出售物资 (${escapeHtml(QUALITIES[sellQ]?.name || '普通')}单价 ${unitSellPrice} 金 · 该品质存 ${selStack[sellQ] || 0} / 预留后可售 ${selAvailByQ})</div>
              <div class="cn-chips">
                ${['normal', 'fine', 'prime'].map((q) => `
                  <button type="button" class="cn-chip${sellQ === q ? ' is-active' : ''}" data-act="set-wh-sell-q" data-quality="${q}">${QUALITIES[q].name} (${selStack[q] || 0})</button>
                `).join('')}
              </div>
              <div class="cn-actions-wrap">
                <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="sell-item" data-id="${escapeHtml(usages.item.id)}" data-qty="1"${selAvailByQ < 1 ? ' disabled' : ''}>卖 1 个</button>
                <button type="button" class="cn-btn cn-btn-sm" data-act="sell-item" data-id="${escapeHtml(usages.item.id)}" data-qty="5"${selAvailByQ < 5 ? ' disabled' : ''}>卖 5 个</button>
                <button type="button" class="cn-btn cn-btn-sm" data-act="sell-item" data-id="${escapeHtml(usages.item.id)}" data-qty="${Math.max(1, selAvailByQ)}"${selAvailByQ < 1 ? ' disabled' : ''}>全部可售 (${selAvailByQ})</button>
              </div>
            </div>
          `}
        </div>
      </div>
    </div>
  `;
}

/* ==========================================================================
 * Page 7: 商店 (7分类芯片 + 突出可买/缺货 + 余额与快捷份数)
 * ========================================================================== */
export function renderShopPage(state, uiState) {
  const cat = uiState.shopCat || 'seed';
  const cats = [
    ['seed', '种子'],
    ['animal', '动物'],
    ['fry', '鱼苗'],
    ['feed', '饲料'],
    ['tool', '工具'],
    ['expand', '扩建'],
    ['furniture', '家具'],
  ];

  let listItems = [];
  if (cat === 'seed') {
    listItems = Object.values(ITEMS).filter((it) => it.subCategory === 'seed' && it.buyPrice != null);
  } else if (cat === 'fry') {
    listItems = Object.values(ITEMS).filter((it) => it.subCategory === 'fry' && it.buyPrice != null);
  } else if (cat === 'feed') {
    listItems = Object.values(ITEMS).filter((it) => it.category === 'feed' && it.buyPrice != null);
  } else if (cat === 'tool') {
    listItems = Object.values(ITEMS).filter((it) => (it.category === 'supply' || it.category === 'craft' || it.id === 'peach_ration') && it.buyPrice != null);
  }

  const expansions = [];
  const plotIdx = state.plots.length;
  if (plotIdx < EXPANSION_COSTS.plots.length) {
    expansions.push({ id: 'plot', name: `扩建第 ${plotIdx + 1} 块菜地`, cost: EXPANSION_COSTS.plots[plotIdx], desc: `当前 ${plotIdx}/12 块` });
  }
  const stoveIdx = state.restaurant.stoves.length;
  if (stoveIdx < EXPANSION_COSTS.stoves.length) {
    expansions.push({ id: 'stove', name: `增设第 ${stoveIdx + 1} 口灶台`, cost: EXPANSION_COSTS.stoves[stoveIdx], desc: `当前 ${stoveIdx}/6 口` });
  }
  const curShowcaseTier = state.restaurant.showcase.salesTier || 1;
  if (EXPANSION_COSTS.showcaseTiers[curShowcaseTier]) {
    const next = EXPANSION_COSTS.showcaseTiers[curShowcaseTier];
    expansions.push({ id: 'showcase', name: `升级餐厅「${next.name}」`, cost: next.cost, desc: `橱窗 ${next.slots} 格 · ${next.ratePerHour}份/h` });
  }
  const nextRanch = EXPANSION_COSTS.ranchCapacitySteps.find((s) => s.cap > state.ranchCapacity);
  if (nextRanch) {
    expansions.push({ id: 'ranch', name: `牧场扩容至 ${nextRanch.cap} 只`, cost: nextRanch.cost, desc: `当前上限 ${state.ranchCapacity} 只` });
  }
  const nextTrough = FEED_TROUGH_LEVELS[state.feedTroughLevel || 1];
  if (nextTrough) {
    expansions.push({ id: 'trough', name: `升级${nextTrough.name}`, cost: nextTrough.upgradeCost, desc: `蓄粮上限 ${nextTrough.hours}h` });
  }
  if (state.insectBox?.unlocked && INSECT_BOX_LEVELS[state.insectBox.level || 1]) {
    const nb = INSECT_BOX_LEVELS[state.insectBox.level || 1];
    expansions.push({ id: 'inbox', name: `升级${nb.name}`, cost: nb.upgradeCost, desc: `每6h产 ${nb.per6h} · 上限 ${nb.cap}` });
  }
  for (const pDef of Object.values(POND_POOLS)) {
    const ps = state.ponds[pDef.id];
    if (!ps.unlocked) {
      expansions.push({ id: `pond_u_${pDef.id}`, name: `开启${pDef.name}`, cost: pDef.unlockCost, desc: `需 Lv.${pDef.unlockLevel}`, minLv: pDef.unlockLevel });
    } else if (ps.maxSlots < pDef.maxSlots) {
      expansions.push({ id: `pond_s_${pDef.id}`, name: `${pDef.name}扩建至 ${ps.maxSlots + 1} 位`, cost: pDef.slotCosts[ps.maxSlots], desc: `当前 ${ps.maxSlots}/${pDef.maxSlots} 位` });
    }
  }
  for (const [key, label] of [['food', '食品加工位'], ['compound', '复合加工位'], ['craft', '织造手作位']]) {
    const line = state.processing[key];
    const costs = EXPANSION_COSTS.processingSlots[key];
    if (line.maxSlots < costs.length) {
      expansions.push({ id: `proc_${key}`, name: `扩建${label} (${line.maxSlots + 1}位)`, cost: costs[line.maxSlots], desc: `当前并行 ${line.maxSlots}/${costs.length}` });
    }
  }

  let leftHtml = '';
  let rightHtml = '';

  if (cat === 'animal') {
    const animals = Object.values(ANIMALS);
    const basicEggs = Object.values(BASIC_PET_EGGS);
    const collectedCoats = state.expeditions?.permanentDiscoveries?.coats || [];
    const selEgg = basicEggs.find((eg) => eg.id === uiState.shopSelectedId || eg.coatId === uiState.shopSelectedId) || null;
    const selSp = selEgg ? null : (ANIMALS[uiState.shopSelectedId] || animals[0]);

    leftHtml = animals.map((a) => {
      const unlocked = a.unlockLevel <= state.level;
      return `
        <div data-node-key="shop-animal:${escapeHtml(a.id)}" class="cn-row is-clickable${selSp?.id === a.id ? ' is-selected' : (unlocked && state.gold >= a.buyPrice ? ' is-ready' : '')}" data-act="select-shop-item" data-id="${escapeHtml(a.id)}">
          <div class="cn-row-head">
            <span class="cn-row-title">${escapeHtml(a.name)} ${unlocked ? '' : `<span class="cn-tag cn-tag-warn">Lv.${a.unlockLevel}</span>`}</span>
            <span class="cn-row-right cn-num">${fmtNum(a.buyPrice)} 金</span>
          </div>
          <div class="cn-row-meta">周期 ${a.cycleHours}h · 产${escapeHtml(ITEMS[a.productId]?.name || a.productId)} ×${a.qtyPerCycle}</div>
        </div>
      `;
    }).join('') + `
      <div class="cn-card-title">基础花色咪芽蛋领养 (${basicEggs.length}种 · Lv.2 · 300金)</div>
      ${basicEggs.map((eg) => {
        const unlocked = eg.unlockLevel <= state.level;
        const owned = collectedCoats.includes(eg.coatId);
        const canAdopt = unlocked && state.gold >= eg.buyPrice;
        return `
          <div data-node-key="shop-egg:${escapeHtml(eg.id)}" class="cn-row is-clickable${selEgg?.id === eg.id ? ' is-selected' : ''}" data-act="select-shop-item" data-id="${escapeHtml(eg.id)}">
            <div class="cn-row-head">
              <span class="cn-row-title">${escapeHtml(eg.name)} ${unlocked ? '' : `<span class="cn-tag cn-tag-warn">Lv.${eg.unlockLevel}</span>`} ${owned ? '<span class="cn-tag cn-tag-ok">已收录</span>' : '<span class="cn-tag">未收录</span>'}</span>
              <span class="cn-row-right cn-num">${fmtNum(eg.buyPrice)} 金</span>
            </div>
            <div class="cn-row-meta">${escapeHtml(eg.desc)}</div>
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="buy-pet-egg" data-coat-id="${escapeHtml(eg.coatId)}"${canAdopt ? '' : ' disabled'}>领养 (${fmtNum(eg.buyPrice)}金)</button>
          </div>
        `;
      }).join('')}
    `;

    if (selEgg) {
      const canAdopt = selEgg.unlockLevel <= state.level && state.gold >= selEgg.buyPrice;
      const owned = collectedCoats.includes(selEgg.coatId);
      rightHtml = `
        <div class="cn-sheet-head">
          <span>${escapeHtml(selEgg.name)}</span>
          <small>${owned ? '图鉴已收录' : '图鉴未收录'}</small>
        </div>
        <div class="cn-kv-list">
          <div class="cn-kv"><span class="cn-kv-k">解锁等级</span><span class="cn-kv-v cn-num">Lv.${selEgg.unlockLevel}</span></div>
          <div class="cn-kv"><span class="cn-kv-k">领养费用</span><span class="cn-kv-v cn-num">${fmtNum(selEgg.buyPrice)} 金</span></div>
          <div class="cn-kv"><span class="cn-kv-k">购后余额</span><span class="cn-kv-v cn-num">${fmtNum(state.gold - selEgg.buyPrice)} 金</span></div>
          <div class="cn-kv"><span class="cn-kv-k">说明</span><span class="cn-kv-v">${escapeHtml(selEgg.desc)}（领养 1h 后自动孵化）</span></div>
        </div>
        <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="buy-pet-egg" data-coat-id="${escapeHtml(selEgg.coatId)}"${canAdopt ? '' : ' disabled'}>确认领养 ${escapeHtml(selEgg.name)}</button>
      `;
    } else {
      const canBuy = selSp.unlockLevel <= state.level && state.animals.length < state.ranchCapacity && state.gold >= selSp.buyPrice;
      rightHtml = `
        <div class="cn-sheet-head">
          <span>${escapeHtml(selSp.name)}</span>
          <small class="cn-num">牧场 ${state.animals.length}/${state.ranchCapacity}</small>
        </div>
        <div class="cn-kv-list">
          <div class="cn-kv"><span class="cn-kv-k">解锁等级</span><span class="cn-kv-v cn-num">Lv.${selSp.unlockLevel}</span></div>
          <div class="cn-kv"><span class="cn-kv-k">售价</span><span class="cn-kv-v cn-num">${fmtNum(selSp.buyPrice)} 金</span></div>
          <div class="cn-kv"><span class="cn-kv-k">购后余额</span><span class="cn-kv-v cn-num">${fmtNum(state.gold - selSp.buyPrice)} 金</span></div>
          <div class="cn-kv"><span class="cn-kv-k">赠礼</span><span class="cn-kv-v">自带 24h 饱腹（首购该物种再送 48h 口粮）</span></div>
        </div>
        <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="buy-animal" data-id="${escapeHtml(selSp.id)}"${canBuy ? '' : ' disabled'}>购入 ${escapeHtml(selSp.name)}</button>
      `;
    }
  } else if (cat === 'expand') {
    leftHtml = expansions.length === 0
      ? '<div class="cn-empty">所有设施均已扩建至满级！</div>'
      : expansions.map((ex) => {
          const lvOk = !ex.minLv || state.level >= ex.minLv;
          const can = lvOk && state.gold >= ex.cost;
          return `
            <div data-node-key="expand:${escapeHtml(ex.id)}" class="cn-row${can ? ' is-ready' : ''}">
              <div class="cn-row-head">
                <span class="cn-row-title">${escapeHtml(ex.name)}</span>
                <span class="cn-row-right cn-num">${fmtNum(ex.cost)} 金</span>
              </div>
              <div class="cn-row-meta">${escapeHtml(ex.desc)} · 购后余额 <span class="cn-num">${fmtNum(state.gold - ex.cost)}</span></div>
              <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="run-expand" data-expand-id="${ex.id}"${can ? '' : ' disabled'}>立即扩建</button>
            </div>
          `;
        }).join('');
    rightHtml = '<div class="cn-empty">在左侧选择要扩建的庄园设施（土地 2→12、灶台 1→6、橱窗 2→8、牧场/饲料槽/诱虫箱、三池鱼塘、加工位）。</div>';
  } else if (cat === 'furniture') {
    const t1 = Object.values(FURNITURE).filter((f) => f.tier === 1);
    leftHtml = t1.map((f) => {
      const built = state.furniture?.[f.id]?.built;
      const matGold = f.ingredients.reduce((s, i) => s + (ITEMS[i.id]?.sellPrice || 20) * i.qty * 2, 0);
      const total = f.cost + matGold;
      return `
        <div data-node-key="shop-furniture:${escapeHtml(f.id)}" class="cn-row">
          <div class="cn-row-head">
            <span class="cn-row-title">${escapeHtml(f.name)} (一档)</span>
            <span class="cn-row-right cn-num">${built ? '已拥有' : `${fmtNum(total)} 金`}</span>
          </div>
          <div class="cn-row-meta">${escapeHtml(f.desc)}</div>
          ${!built ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="buy-furniture-gold" data-id="${f.id}"${(state.level < f.unlockLevel || state.gold < total) ? ' disabled' : ''}>金币直购 (${fmtNum(total)}金)</button>` : ''}
        </div>
      `;
    }).join('');
    rightHtml = `
      <div class="cn-empty">二档及以上家具须在「小宠 → 家具」消耗织造材料建造。</div>
      <button type="button" class="cn-btn cn-btn-sm" data-act="jump-pet-furniture">前往小宠家具工坊</button>
    `;
  } else {
    listItems.sort((a, b) => {
      const aStock = getTotalInventory(state, a.id);
      const bStock = getTotalInventory(state, b.id);
      const aUn = a.unlockLevel <= state.level ? 0 : 1;
      const bUn = b.unlockLevel <= state.level ? 0 : 1;
      if (aUn !== bUn) return aUn - bUn;
      const aAffordable = state.gold >= a.buyPrice ? 0 : 1;
      const bAffordable = state.gold >= b.buyPrice ? 0 : 1;
      if (aAffordable !== bAffordable) return aAffordable - bAffordable;
      return (aStock === 0 ? 0 : 1) - (bStock === 0 ? 0 : 1);
    });
    const selItem = listItems.find((it) => it.id === uiState.shopSelectedId) || listItems[0] || null;
    leftHtml = listItems.map((it) => {
      const stock = getTotalInventory(state, it.id);
      const lvOk = it.unlockLevel <= state.level;
      const rareOk = !it.rare || (it.cropId && state.expeditions.permanentDiscoveries.crops.includes(it.cropId)) || (it.aquaticId && state.expeditions.permanentDiscoveries.fish.includes(it.aquaticId));
      const poolLabel = it.subCategory === 'fry' && it.poolType ? POND_POOLS[it.poolType]?.name : '';
      const aqHours = it.subCategory === 'fry' && it.aquaticId ? AQUATICS[it.aquaticId]?.hours : null;
      const affordable = lvOk && rareOk && state.gold >= it.buyPrice;
      return `
        <div data-node-key="shop-item:${escapeHtml(it.id)}" class="cn-row is-clickable${selItem?.id === it.id ? ' is-selected' : (affordable && stock === 0 ? ' is-ready' : '')}" data-act="select-shop-item" data-id="${escapeHtml(it.id)}">
          <div class="cn-row-head">
            <span class="cn-row-title">
              ${escapeHtml(it.name)}
              ${poolLabel ? `<span class="cn-tag">${escapeHtml(poolLabel)}</span>` : ''}
              ${aqHours ? `<span class="cn-tag cn-num">${aqHours}h</span>` : ''}
              ${stock === 0 && lvOk ? '<span class="cn-tag cn-tag-warn">缺货</span>' : ''}
              ${!lvOk ? `<span class="cn-tag">Lv.${it.unlockLevel}</span>` : ''}
              ${it.rare && !rareOk ? '<span class="cn-tag cn-tag-rare">待探险发现</span>' : ''}
            </span>
            <span class="cn-row-right cn-num">${fmtNum(it.buyPrice)} 金 · 存${stock}</span>
          </div>
        </div>
      `;
    }).join('');

    if (selItem) {
      const qty = Math.max(1, Math.min(999, Number(uiState.shopQty) || 1));
      const totalCost = selItem.buyPrice * qty;
      const lvOk = selItem.unlockLevel <= state.level;
      const rareOk = !selItem.rare || (selItem.cropId && state.expeditions.permanentDiscoveries.crops.includes(selItem.cropId)) || (selItem.aquaticId && state.expeditions.permanentDiscoveries.fish.includes(selItem.aquaticId));
      const canBuy = lvOk && rareOk && state.gold >= totalCost;
      const feedHours = getFeedHoursForItem(selItem.id);
      const poolInfo = selItem.subCategory === 'fry' && selItem.poolType
        ? `${POND_POOLS[selItem.poolType]?.name || ''} · ${AQUATICS[selItem.aquaticId]?.hours || ''}h · 需Lv.${selItem.unlockLevel}`
        : `需Lv.${selItem.unlockLevel}`;

      rightHtml = `
        <div class="cn-sheet-head">
          <span>${escapeHtml(selItem.name)}</span>
          <small class="cn-num">单价 ${fmtNum(selItem.buyPrice)} 金 · 存 ${getTotalInventory(state, selItem.id)}</small>
        </div>
        <div class="cn-muted">${escapeHtml(poolInfo)} · ${escapeHtml(selItem.sourceHint || '')} · 已解锁物品可购</div>
        <div class="cn-chips">
          ${[1, 5, 10, 20].map((q) => `
            <button type="button" class="cn-chip${qty === q ? ' is-active' : ''}" data-act="set-shop-qty" data-qty="${q}">×${q}</button>
          `).join('')}
        </div>
        ${feedHours ? `
          <div class="cn-chips">
            ${[24, 48, 72].map((h) => {
              const q = Math.ceil(h / feedHours);
              return `<button type="button" class="cn-chip${qty === q ? ' is-active' : ''}" data-act="set-shop-qty" data-qty="${q}">按${h}h份 (×${q})</button>`;
            }).join('')}
          </div>
        ` : ''}
        <div class="cn-kv-list">
          <div class="cn-kv"><span class="cn-kv-k">合计花费</span><span class="cn-kv-v is-gold cn-num">${fmtNum(totalCost)} 金</span></div>
          <div class="cn-kv"><span class="cn-kv-k">购买后余额</span><span class="cn-kv-v cn-num">${fmtNum(state.gold - totalCost)} 金</span></div>
        </div>
        <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="buy-item" data-id="${selItem.id}" data-qty="${qty}"${canBuy ? '' : ' disabled'}>确认购买 ×${qty}</button>
      `;
    } else {
      rightHtml = '<div class="cn-empty">暂无商品。</div>';
    }
  }

  return `
    <div class="cn-chips">
      ${cats.map(([k, lbl]) => `
        <button type="button" class="cn-chip${cat === k ? ' is-active' : ''}" data-act="set-shop-cat" data-cat="${k}">${lbl}</button>
      `).join('')}
    </div>
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>庄园商店</span>
            <small class="cn-num">持有 ${fmtNum(state.gold)} 金</small>
          </div>
          <div class="cn-list">${leftHtml}</div>
        </div>
      </div>
      <div class="cn-col-right">
        <div class="cn-sheet">${rightHtml}</div>
      </div>
    </div>
  `;
}
