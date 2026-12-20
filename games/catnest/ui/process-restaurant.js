const query = new URL(import.meta.url).search;
const {
  QUALITIES, getBatchOutputForHours, PROCESSED_GOODS, FEED_AND_BAIT_RECIPES,
  EXPEDITION_EQUIPMENT, CLOTH_CARE_ITEMS, CUISINES, getMasteryTier, RECIPES, EXPANSION_COSTS,
  ITEMS, estimateCookQualityOutcome,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { formatClockTime, getTotalInventory, getAvailableInventory, computeRecipeMaterialTree } = await import(new URL(`../engine.js${query}`, import.meta.url).href);
const { HOUR_MS, escapeHtml, clampPct, fmtNum, isRecipeUnlocked } = await import(new URL(`./shared.js${query}`, import.meta.url).href);

/* ==========================================================================
 * Page 3: 加工 (紧凑工位实体卡 + 分段切换 + 芯片反推)
 * ========================================================================== */
export function renderProcessPage(state, uiState, nowMs) {
  const proc = state.processing || {};
  const lines = [
    { key: 'food', name: '食品加工位' },
    { key: 'compound', name: '复合加工位' },
    { key: 'craft', name: '织造手作位' },
  ];
  let totalDone = 0;
  const queueHtml = lines.map((l) => {
    const lineState = proc[l.key] || { maxSlots: 1, tasks: [] };
    const tasks = lineState.tasks || [];
    totalDone += tasks.filter((t) => t.status === 'done').length;
    return `
      <div data-node-key="line:${escapeHtml(l.key)}" class="cn-entity-card">
        <div class="cn-entity-top">
          <span class="cn-entity-title">${l.name}</span>
          <span class="cn-card-sub cn-num">并行 ${lineState.maxSlots} 位 · 队列 ${tasks.length}</span>
        </div>
        ${tasks.length === 0 ? '<div class="cn-muted">当前空闲，可从下方选择配方排单</div>' : `
          <div class="cn-list">
            ${tasks.map((t) => {
              const statusText = t.status === 'done'
                ? '已完成'
                : (t.status === 'running'
                  ? `完工 ${formatClockTime(t.finishAt, nowMs)}`
                  : (t.status === 'waiting_deps' ? '等待前置原料' : '排队中'));
              const missingStr = t.status === 'waiting_deps'
                ? (t.missingDeps || []).map((m) => `${ITEMS[m.id]?.name || m.id}缺${Number(m.need) || 0}`).join('、')
                : '';
              const canCancel = t.status === 'waiting_deps' || t.status === 'queued';
              const dur = Math.max(1, Number(t.durationMs) || HOUR_MS);
              const pct = t.status === 'done'
                ? 100
                : (t.status === 'running' ? clampPct(((nowMs - (t.startedAt || 0)) / dur) * 100) : 0);
              return `
                <div data-node-key="task:${escapeHtml(t.uid)}" class="cn-row${t.status === 'done' ? ' is-ready' : ''}">
                  <div class="cn-row-head">
                    <span class="cn-row-title">${escapeHtml(t.name)} ×${Number(t.qty) || 1} ${t.status === 'waiting_deps' ? '<span class="cn-tag cn-tag-warn">待料</span>' : ''}</span>
                    <span class="cn-row-right cn-num">${escapeHtml(statusText)}</span>
                  </div>
                  ${t.status === 'running' || t.status === 'done' ? `<div class="cn-plot-prog"><i style="width:${pct}%"></i></div>` : ''}
                  ${t.status === 'waiting_deps' ? `<div class="cn-row-meta">缺口：${escapeHtml(missingStr || '等待前置产出')}</div>` : ''}
                  <div class="cn-actions-wrap">
                    ${t.status === 'done' ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="collect-processing" data-line="${escapeHtml(l.key)}" data-uid="${escapeHtml(t.uid)}">收取</button>` : ''}
                    ${canCancel ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="cancel-processing" data-uid="${escapeHtml(t.uid)}">取消排队</button>` : ''}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `}
      </div>
    `;
  }).join('');

  const sub = uiState.processSubtab || 'standard';
  let rightBody = '';

  if (sub === 'standard') {
    const tierFilter = uiState.processTierFilter || 'all';
    const prefQ = uiState.processQuality || 'normal';
    const goods = Object.values(PROCESSED_GOODS).filter((g) => (tierFilter === 'all' || g.tier === tierFilter) && g.unlockLevel <= state.level);
    goods.sort((a, b) => {
      const aCan = a.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty) ? 0 : 1;
      const bCan = b.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty) ? 0 : 1;
      return aCan - bCan;
    });
    rightBody = `
      <div class="cn-chips">
        <button type="button" class="cn-chip${tierFilter === 'all' ? ' is-active' : ''}" data-act="set-proc-filter" data-filter="all">全部 (${goods.length})</button>
        <button type="button" class="cn-chip${tierFilter === 'primary' ? ' is-active' : ''}" data-act="set-proc-filter" data-filter="primary">初级加工</button>
        <button type="button" class="cn-chip${tierFilter === 'compound' ? ' is-active' : ''}" data-act="set-proc-filter" data-filter="compound">复合加工</button>
      </div>
      <div class="cn-chips">
        ${['normal', 'fine', 'prime'].map((q) => `
          <button type="button" class="cn-chip${prefQ === q ? ' is-active' : ''}" data-act="set-proc-quality" data-quality="${q}">优先${QUALITIES[q].name}料</button>
        `).join('')}
      </div>
      <div class="cn-list">
        ${goods.map((g) => {
          const ingStr = g.ingredients.map((i) => `${ITEMS[i.id]?.name}×${i.qty}(${getAvailableInventory(state, i.id)})`).join(' + ');
          const can1 = g.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
          const can3 = g.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty * 3);
          const bpStr = (g.byproducts || []).map((b) => `${ITEMS[b.id]?.name}×${b.qty}`).join('、');
          return `
            <div data-node-key="good:${escapeHtml(g.id)}" class="cn-row${can1 ? ' is-ready' : ''}">
              <div class="cn-row-head">
                <span class="cn-row-title">${escapeHtml(g.name)} → ×${g.outputQty} <span class="cn-tag cn-num">${g.hours}h</span></span>
                <span class="cn-row-right cn-num">存 ${getTotalInventory(state, g.id)}</span>
              </div>
              <div class="cn-row-meta">${escapeHtml(ingStr)}${bpStr ? ` · 副产:${escapeHtml(bpStr)}` : ''}</div>
              <div class="cn-actions">
                <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="start-processing" data-id="${g.id}" data-qty="1"${can1 ? '' : ' disabled'}>加工 ×1</button>
                <button type="button" class="cn-btn cn-btn-sm" data-act="start-processing" data-id="${g.id}" data-qty="3"${can3 ? '' : ' disabled'}>加工 ×3</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  } else if (sub === 'feedbait') {
    const items = Object.values(FEED_AND_BAIT_RECIPES).filter((r) => r.unlockLevel <= state.level);
    rightBody = `
      <div class="cn-list">
        ${items.map((r) => {
          const ingStr = r.ingredients.map((i) => `${ITEMS[i.id]?.name}×${i.qty}(${getAvailableInventory(state, i.id)})`).join(' + ');
          const can1 = r.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
          const can5 = r.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty * 5);
          return `
            <div data-node-key="craft:${escapeHtml(r.id)}" class="cn-row">
              <div class="cn-row-head">
                <span class="cn-row-title">${escapeHtml(r.name)} → ${escapeHtml(ITEMS[r.outputId]?.name || r.outputId)} ×${r.outputQty}</span>
                <span class="cn-row-right cn-num">存 ${getTotalInventory(state, r.outputId)}</span>
              </div>
              <div class="cn-row-meta">${escapeHtml(ingStr)}</div>
              <div class="cn-actions">
                <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="craft-feed-bait" data-id="${r.id}" data-qty="1"${can1 ? '' : ' disabled'}>制 1 份</button>
                <button type="button" class="cn-btn cn-btn-sm" data-act="craft-feed-bait" data-id="${r.id}" data-qty="5"${can5 ? '' : ' disabled'}>制 5 份</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  } else if (sub === 'craft') {
    const eqs = Object.values(EXPEDITION_EQUIPMENT).filter((e) => e.unlockLevel <= state.level);
    const cares = Object.values(CLOTH_CARE_ITEMS).filter((c) => c.unlockLevel <= state.level);
    const used = state.usedEquipment || [];
    rightBody = `
      <div class="cn-card-title">4 件耐久探险装备</div>
      <div class="cn-list">
        ${eqs.map((eq) => {
          const ingStr = eq.ingredients.map((i) => `${ITEMS[i.id]?.name}×${i.qty}(${getAvailableInventory(state, i.id)})`).join(' + ');
          const can = eq.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
          return `
            <div data-node-key="equipment:${escapeHtml(eq.id)}" class="cn-row">
              <div class="cn-row-head">
                <span class="cn-row-title">${escapeHtml(eq.name)} <span class="cn-tag cn-num">耐久 ${eq.maxDurability} · ${eq.hours}h</span></span>
                <span class="cn-row-right cn-num">新件存 ${getTotalInventory(state, eq.id)}</span>
              </div>
              <div class="cn-row-meta">${escapeHtml(eq.desc)} · 料:${escapeHtml(ingStr)}</div>
              <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="craft-equipment" data-id="${eq.id}"${can ? '' : ' disabled'}>排入织造</button>
            </div>
          `;
        }).join('')}
      </div>
      ${used.length > 0 ? `
        <div class="cn-card-title">已启用耐久装备 (${used.length})</div>
        <div class="cn-list">
          ${used.map((u) => `
            <div data-node-key="used:${escapeHtml(u.uid)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(EXPEDITION_EQUIPMENT[u.itemId]?.name || u.itemId)} ${u.inUse ? '[探险中]' : ''}</span><span class="cn-kv-v cn-num">耐久 ${u.durability}/${u.maxDurability}</span></div>
          `).join('')}
        </div>
      ` : ''}
      <div class="cn-card-title">72h 布品养护</div>
      <div class="cn-list">
        ${cares.map((cc) => {
          const ingStr = cc.ingredients.map((i) => `${ITEMS[i.id]?.name}×${i.qty}(${getAvailableInventory(state, i.id)})`).join(' + ');
          const can = cc.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
          const stock = getTotalInventory(state, cc.id);
          return `
            <div data-node-key="cloth:${escapeHtml(cc.id)}" class="cn-row">
              <div class="cn-row-head">
                <span class="cn-row-title">${escapeHtml(cc.name)}</span>
                <span class="cn-row-right cn-num">存 ${stock}</span>
              </div>
              <div class="cn-row-meta">${escapeHtml(cc.desc)} · 料:${escapeHtml(ingStr)}</div>
              <div class="cn-actions">
                <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="craft-cloth-care" data-id="${cc.id}"${can ? '' : ' disabled'}>制作</button>
                <button type="button" class="cn-btn cn-btn-sm" data-act="use-cloth-care" data-id="${cc.id}"${stock <= 0 ? ' disabled' : ''}>启用 72h</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  } else {
    const recList = Object.values(RECIPES);
    const unlockedRecs = recList.filter((r) => r.unlockLevel <= state.level);
    const targetId = RECIPES[uiState.treeRecipeId] ? uiState.treeRecipeId : recList[0].id;
    const shownRecs = uiState.treeAllRecipesOpen
      ? recList
      : (() => {
          const base = unlockedRecs.length > 0 ? unlockedRecs.slice(0, 8) : recList.slice(0, 8);
          if (!base.some((r) => r.id === targetId)) base.unshift(RECIPES[targetId]);
          return base;
        })();
    const batches = Math.max(1, Math.min(4, Number(uiState.treeBatches) || 1));
    const tree = computeRecipeMaterialTree(state, targetId, batches);
    const missingRawEntries = Object.entries(tree?.missingRaw || {});
    const steps = tree?.stepBreakdown || [];

    rightBody = `
      <div class="cn-muted">点击目标菜谱反推所需全部前后置原料：</div>
      <div class="cn-seed-row">
        ${shownRecs.map((r) => `
          <button data-node-key="tree:${escapeHtml(r.id)}" type="button" class="cn-seed-chip${r.id === targetId ? ' is-active' : ''}" data-act="select-tree-recipe" data-recipe-id="${escapeHtml(r.id)}">
            <span>${escapeHtml(r.name)}</span>
            <span class="cn-seed-qty cn-num">Lv.${r.unlockLevel}·${r.hours}h</span>
          </button>
        `).join('')}
      </div>
      <button type="button" class="cn-collapse-row" data-act="toggle-tree-all-recipes">
        <span>${uiState.treeAllRecipesOpen ? '收起菜谱列表' : `展开全部 ${recList.length} 道菜谱`}</span>
        <span>${uiState.treeAllRecipesOpen ? '收起 ▾' : '展开 ▸'}</span>
      </button>
      <div class="cn-chips">
        ${[1, 2, 3, 4].map((b) => `
          <button type="button" class="cn-chip${batches === b ? ' is-active' : ''}" data-act="set-tree-batches" data-batches="${b}">${b} 锅 (${getBatchOutputForHours(RECIPES[targetId].hours) * b} 份)</button>
        `).join('')}
      </div>
      <div class="cn-card cn-card-muted">
        <div class="cn-card-head">
          <span class="cn-card-title">${escapeHtml(tree.recipeName)} ×${tree.batches} 缺料分析</span>
          <span class="cn-tag ${tree.canCookNow ? 'cn-tag-ok' : 'cn-tag-warn'}">${tree.canCookNow ? '原料齐备' : '尚缺原料'}</span>
        </div>
        <div class="cn-kv-list">
          <div class="cn-kv"><span class="cn-kv-k">前置加工缺口</span><span class="cn-kv-v cn-num">${steps.length} 项</span></div>
          ${steps.map((s) => `<div class="cn-kv"><span class="cn-kv-k">需加工：${escapeHtml(s.name)}</span><span class="cn-kv-v cn-num">缺 ${s.deficit} (需排 ${s.craftsNeeded} 批 · ${s.hoursPerCraft * s.craftsNeeded}h)</span></div>`).join('')}
          <div class="cn-kv"><span class="cn-kv-k">原始材料缺口</span><span class="cn-kv-v cn-num">${missingRawEntries.length} 项</span></div>
          ${missingRawEntries.map(([id, qty]) => `<div class="cn-kv"><span class="cn-kv-k">缺原料：${escapeHtml(ITEMS[id]?.name || id)}</span><span class="cn-kv-v is-danger cn-num">缺 ${qty}</span></div>`).join('')}
        </div>
        <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="queue-material-tree"${steps.length === 0 ? ' disabled' : ''}>
          一键排入前置加工队列 (${steps.length} 项)
        </button>
      </div>
    `;
  }

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-quick-strip">
          <span class="cn-strip-label cn-num">加工工位 · 已完成 ${totalDone}</span>
          <button type="button" class="cn-mini-btn${totalDone > 0 ? ' is-good' : ' is-muted'}" data-act="collect-processing"${totalDone === 0 ? ' disabled' : ''}>一键收取 (${totalDone})</button>
        </div>
        ${(state.clothCare?.beddingUntilMs > nowMs || state.clothCare?.cushionUntilMs > nowMs) ? `
          <div class="cn-muted cn-num">
            ${state.clothCare.beddingUntilMs > nowMs ? `舒眠床品生效至 ${escapeHtml(formatClockTime(state.clothCare.beddingUntilMs, nowMs))} ` : ''}
            ${state.clothCare.cushionUntilMs > nowMs ? `驻场软垫生效至 ${escapeHtml(formatClockTime(state.clothCare.cushionUntilMs, nowMs))}` : ''}
          </div>
        ` : ''}
        <div class="cn-entity-list">${queueHtml}</div>
      </div>

      <div class="cn-col-right">
        <div class="cn-subtabs">
          <button type="button" class="cn-subtab${sub === 'standard' ? ' is-active' : ''}" data-act="set-process-subtab" data-sub="standard">标准加工</button>
          <button type="button" class="cn-subtab${sub === 'feedbait' ? ' is-active' : ''}" data-act="set-process-subtab" data-sub="feedbait">饲料鱼饵</button>
          <button type="button" class="cn-subtab${sub === 'craft' ? ' is-active' : ''}" data-act="set-process-subtab" data-sub="craft">织造手作</button>
          <button type="button" class="cn-subtab${sub === 'tree' ? ' is-active' : ''}" data-act="set-process-subtab" data-sub="tree">目标反推</button>
        </div>
        <div class="cn-sheet">${rightBody}</div>
      </div>
    </div>
  `;
}

/* ==========================================================================
 * Page 4: 餐厅 (纯静默：风尚横条 + 2 列灶台格阵 + 橱窗 + 原料齐全优先菜谱)
 * ========================================================================== */
export function renderRestaurantPage(state, uiState, nowMs) {
  const rest = state.restaurant;
  const hist = rest.salesHistory || {};
  const trend = rest.dailyTrend || { hotCuisine: 'homestyle', recommendedIds: [], tomorrowHotCuisine: 'staple' };
  const showcase = rest.showcase || { salesTier: 1, maxSlots: 2, slotCapacity: 64, slots: [] };
  const tierCfg = EXPANSION_COSTS.showcaseTiers[(showcase.salesTier || 1) - 1] || EXPANSION_COSTS.showcaseTiers[0];
  const prep = rest.prepCabinet || { maxItems: 24, items: [] };
  const stoves = rest.stoves || [];
  const idleStoves = stoves.filter((s) => s.status === 'idle');
  const readyStoves = stoves.filter((s) => s.status === 'ready');
  const activeStove = idleStoves.find((s) => s.id === uiState.restStoveId) || idleStoves[0] || null;

  const nonEmptySlots = (showcase.slots || []).filter((s) => s.count > 0);
  const perStackBase = nonEmptySlots.length > 0 ? tierCfg.ratePerHour / nonEmptySlots.length : 0;
  const prepCount = (prep.items || []).reduce((s, it) => s + (Number(it.count) || 0), 0);

  const stovesHtml = stoves.map((s) => {
    const rec = s.recipeId ? RECIPES[s.recipeId] : null;
    let tileCls = 'cn-plot-tile';
    let act = 'select-stove';
    let pillHtml = '<span class="cn-tag">空闲</span>';
    let nameText = '点下方菜谱开锅';
    let subText = '支持预留橱窗防糊';
    let progHtml = '';

    if (s.status === 'cooking') {
      const totalMs = Math.max(1, (Number(s.readyAt) || 0) - (Number(s.startedAt) || 0));
      const pct = clampPct(((nowMs - (Number(s.startedAt) || 0)) / totalMs) * 100);
      pillHtml = '<span class="cn-tag cn-tag-warn">烹制中</span>';
      nameText = `${rec?.name || s.recipeId} ×${s.batches}`;
      progHtml = `<div class="cn-plot-prog"><i style="width:${pct}%"></i></div>`;
      subText = `${formatClockTime(s.readyAt, nowMs)} 出锅${s.reserveShowcase ? ' · 已留窗' : ''}`;
    } else if (s.status === 'ready') {
      tileCls += ' is-ready';
      act = 'serve-dish';
      pillHtml = '<span class="cn-tag cn-tag-ok">已出锅</span>';
      nameText = `${rec?.name || s.recipeId} ×${s.readyServings || getBatchOutputForHours(rec?.hours || 1) * (s.batches || 1)}`;
      progHtml = '<div class="cn-plot-prog"><i style="width:100%"></i></div>';
      subText = `${formatClockTime(s.burnAt, nowMs)} 糊 · 点此上架`;
    } else if (s.status === 'burned') {
      tileCls += ' is-danger';
      act = 'clear-burned-stove';
      pillHtml = '<span class="cn-tag cn-tag-danger">已糊锅</span>';
      nameText = `${rec?.name || '灶台'} · 已糊`;
      subText = '点此刷锅清理';
    } else {
      tileCls += (activeStove?.id === s.id) ? ' is-selected' : ' is-empty';
      pillHtml = (activeStove?.id === s.id) ? '<span class="cn-tag cn-tag-rare">已选中</span>' : '<span class="cn-tag">空闲</span>';
    }

    return `
      <button data-node-key="stove:${escapeHtml(s.id)}" type="button" class="${tileCls}" data-act="${act}" data-stove-id="${s.id}">
        <div class="cn-plot-top">
          <span class="cn-plot-id cn-num">${s.id + 1}号灶</span>
          ${pillHtml}
        </div>
        <div class="cn-plot-name">${escapeHtml(nameText)}</div>
        ${progHtml}
        <div class="cn-plot-sub cn-num">${escapeHtml(subText)}</div>
      </button>
    `;
  }).join('');

  // 旧档没有菜品 UID。同一时刻的同价同品质批次用各自的重复次数区分。
  const stacks = new Map();
  function stackKey(item) {
    const key = [item.recipeId, item.quality, item.unitPrice, item.addedAt].join(':');
    const occurrence = stacks.get(key) || 0;
    stacks.set(key, occurrence + 1);
    return `${key}:${occurrence}`;
  }

  const showcaseHtml = nonEmptySlots.length === 0
    ? '<div class="cn-empty">橱窗暂无菜品，出锅端菜后自动售卖。</div>'
    : nonEmptySlots.map((slot, idx) => {
        const rec = RECIPES[slot.recipeId];
        const isHot = rec?.cuisine === trend.hotCuisine;
        const isRec = (trend.recommendedIds || []).includes(slot.recipeId);
        const speed = perStackBase * (isHot ? 1.25 : 1.0);
        const remainHours = speed > 0 ? Math.max(0, slot.count - (slot.salesProgress || 0)) / speed : 0;
        const sellOutMs = nowMs + remainHours * HOUR_MS;
        const displayPrice = Math.max(1, Math.round(slot.unitPrice * (isRec ? 1.15 : 1.0)));
        const mastery = rest.recipeMastery?.[slot.recipeId] || { xp: 0 };
        const stars = getMasteryTier(mastery.xp).stars;
        return `
          <div data-node-key="showcase:${escapeHtml(stackKey(slot))}" class="cn-entity-card">
            <div class="cn-entity-top">
              <span class="cn-entity-title">橱窗在售 · ${escapeHtml(rec?.name || slot.recipeId)} [${QUALITIES[slot.quality]?.name || '普通'}]</span>
              <span class="cn-row-right cn-num">余 ${slot.count}/${showcase.slotCapacity} 份</span>
            </div>
            <div class="cn-entity-meta cn-num">
              <span>${displayPrice}金/份 · 售速 ${speed.toFixed(1)} 份/h · 预计 ${escapeHtml(formatClockTime(sellOutMs, nowMs))} 售罄</span>
              <span>${'★'.repeat(stars)}</span>
            </div>
            <div class="cn-entity-foot">
              <span class="cn-muted">${isHot ? '热卖+25%速 ' : ''}${isRec ? '推荐+15%价' : ''}</span>
              <button type="button" class="cn-mini-btn" data-act="withdraw-showcase" data-index="${idx}">撤回备餐柜</button>
            </div>
          </div>
        `;
      }).join('');

  const prepHtml = (prep.items || []).length === 0 ? '' : `
    <div class="cn-sheet">
      <div class="cn-sheet-head"><span>备餐柜</span><small class="cn-num">${prepCount}/${prep.maxItems} 份</small></div>
      <div class="cn-list">
        ${prep.items.map((it, idx) => `
          <div data-node-key="prep:${escapeHtml(stackKey(it))}" class="cn-row">
            <div class="cn-row-head">
              <span class="cn-row-title">${escapeHtml(RECIPES[it.recipeId]?.name || it.recipeId)} ×${Number(it.count) || 0}</span>
              <span class="cn-row-right cn-num">${Number(it.unitPrice) || 0} 金/份</span>
            </div>
            <div class="cn-actions">
              <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="relist-prep" data-index="${idx}">重新上架</button>
              <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="discard-prep" data-index="${idx}">折价处理</button>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  // 右栏菜谱筛选与优先级排序（原料齐全 + 已解锁排最前）
  const cFilter = uiState.restCuisine || 'all';
  const dFilter = uiState.restDuration || 'all';
  const cookQ = uiState.restQuality || 'normal';
  const batches = Math.max(1, Math.min(4, Number(uiState.restBatches) || 1));
  const stationedKitchenPets = (state.pets || []).filter(
    (p) => p.status === 'station' && !p.sick && (p.stamina || 0) > 5 && p.stationRole?.area === 'kitchen',
  );
  const hasFlameSense = stationedKitchenPets.some((p) => (p.talents || []).includes('flame_sense'));
  const hasPastryHand = stationedKitchenPets.some((p) => (p.talents || []).includes('pastry_hand'));

  const recipes = Object.values(RECIPES).filter((r) => {
    if (cFilter !== 'all' && r.cuisine !== cFilter) return false;
    if (dFilter === 'short' && r.hours > 2) return false;
    if (dFilter === 'mid' && (r.hours < 5 || r.hours > 6)) return false;
    if (dFilter === 'h12' && r.hours !== 12) return false;
    if (dFilter === 'h24' && r.hours !== 24) return false;
    if (dFilter === 'feast' && r.hours < 36) return false;
    return true;
  });

  const cookOrder = cookQ === 'prime'
    ? ['prime', 'fine', 'normal']
    : (cookQ === 'fine' ? ['fine', 'normal', 'prime'] : ['normal', 'fine', 'prime']);

  const preparedRecipes = recipes.map((r) => {
    const unlock = isRecipeUnlocked(state, r);
    const mastery = rest.recipeMastery?.[r.id] || { xp: 0, cookedCount: 0, soldCount: 0, nameplateBought: false };
    const tier = getMasteryTier(mastery.xp);
    const useBatches = tier.batchUnlock ? batches : 1;
    let totalWeight = 0;
    let totalIngs = 0;
    for (const ing of r.ingredients) {
      const need = ing.qty * useBatches;
      const availTotal = getAvailableInventory(state, ing.id);
      const stack = state.inventory?.[ing.id] || {};
      let remain = Math.min(need, availTotal);
      for (const qual of cookOrder) {
        if (remain <= 0) break;
        const take = Math.min(remain, Number(stack[qual]) || 0);
        if (take > 0) {
          totalWeight += take * (QUALITIES[qual]?.weight || 0);
          remain -= take;
        }
      }
      totalIngs += need;
    }
    const previewAvgWeight = totalIngs > 0 ? totalWeight / totalIngs : 0;
    const outcome = estimateCookQualityOutcome(r.id, mastery.xp, previewAvgWeight, {
      flameSense: hasFlameSense,
      pastryHand: hasPastryHand,
    });
    const ingChecks = r.ingredients.map((i) => {
      const need = i.qty * useBatches;
      const have = getAvailableInventory(state, i.id);
      return { name: ITEMS[i.id]?.name || i.id, need, have, ok: have >= need };
    });
    const hasAllIngs = ingChecks.every((x) => x.ok);
    const shardsTotal = (r.shardsRequired || []).length;
    const shardsHave = shardsTotal > 0
      ? r.shardsRequired.filter((s) => (state.expeditions?.permanentDiscoveries?.shards || []).includes(s)).length
      : 0;
    return { r, unlock, mastery, tier, useBatches, outcome, ingChecks, hasAllIngs, shardsTotal, shardsHave };
  });

  preparedRecipes.sort((a, b) => {
    const score = (x) => (x.unlock.ok ? 0 : 2) + (x.hasAllIngs ? 0 : 1);
    const diff = score(a) - score(b);
    if (diff !== 0) return diff;
    return a.r.unlockLevel - b.r.unlockLevel;
  });

  const recipesHtml = preparedRecipes.map(({ r, unlock, mastery, tier, useBatches, outcome, ingChecks, hasAllIngs, shardsTotal, shardsHave }) => {
    const isHot = r.cuisine === trend.hotCuisine;
    const isRec = (trend.recommendedIds || []).includes(r.id);
    const nameplateCost = r.feast ? 8000 : (r.hours >= 24 ? 6000 : 4000);
    const shardsMeta = shardsTotal > 0 ? ` · 残页 ${shardsHave}/${shardsTotal}` : '';

    return `
      <div data-node-key="recipe:${escapeHtml(r.id)}" class="cn-row${isRec ? ' is-selected' : (unlock.ok && hasAllIngs ? ' is-ready' : '')}">
        <div class="cn-row-head">
          <span class="cn-row-title">
            ${escapeHtml(r.name)}
            <span class="cn-tag cn-num">${r.hours}h</span>
            <span class="cn-tag cn-num">${tier.stars}★</span>
            ${isHot ? '<span class="cn-tag cn-tag-warn">热卖+25%速</span>' : ''}
            ${isRec ? '<span class="cn-tag cn-tag-rare">推荐+15%价</span>' : ''}
            ${mastery.nameplateBought ? '<span class="cn-tag cn-tag-ok">铭牌</span>' : ''}
          </span>
          <span class="cn-row-right cn-num">${outcome.expectedUnitPrice}金/份</span>
        </div>
        <div class="cn-row-meta">
          <span>${escapeHtml(CUISINES[r.cuisine]?.name || r.cuisine)} · 产${outcome.batchOutput}份 · 本${outcome.unitCost}金${escapeHtml(shardsMeta)}</span>
          <span>${ingChecks.map((x) => `${escapeHtml(x.name)} ${x.have}/${x.need}`).join(' · ')}</span>
          <span class="cn-num">成菜: 普${Math.round(outcome.normalProb * 100)}%(${outcome.normalPrice}金) · 精${Math.round(outcome.fineProb * 100)}%(${outcome.finePrice}金) · 特${Math.round(outcome.primeProb * 100)}%(${outcome.primePrice}金)</span>
        </div>
        ${!unlock.ok ? `<div class="cn-tag cn-tag-danger">${escapeHtml(unlock.reason)}</div>` : `
          <div class="cn-actions-wrap">
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="cook-dish" data-recipe-id="${escapeHtml(r.id)}"${(!activeStove || !hasAllIngs) ? ' disabled' : ''}>
              ${hasAllIngs ? `开锅${useBatches > 1 ? ` ×${useBatches}` : ''}` : '缺料'}
            </button>
            ${tier.stars >= 5 && !mastery.nameplateBought ? `
              <button type="button" class="cn-btn cn-btn-sm" data-act="buy-nameplate" data-recipe-id="${escapeHtml(r.id)}"${state.gold < nameplateCost ? ' disabled' : ''}>五星铭牌 (${fmtNum(nameplateCost)}金)</button>
            ` : ''}
          </div>
        `}
      </div>
    `;
  }).join('');

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-trend-bar">
          <div class="cn-trend-row">
            <span>今日营收 <b class="cn-num" style="color:var(--spa-gold)">+${fmtNum(hist.todayRevenue || 0)}金</b>（净利 <span class="cn-num">${(hist.todayProfit || 0) >= 0 ? '+' : ''}${fmtNum(hist.todayProfit || 0)}</span> · 售 <span class="cn-num">${fmtNum(hist.todaySold || 0)}</span> 份）</span>
            <span class="cn-tag cn-tag-rare">热卖·${escapeHtml(CUISINES[trend.hotCuisine]?.name || '')} +25%</span>
          </div>
          <div class="cn-trend-row cn-muted">
            <span>推荐菜 +15%：${(trend.recommendedIds || []).map((id) => escapeHtml(RECIPES[id]?.name || id)).join(' · ') || '暂无'}</span>
            <span>明日：${escapeHtml(CUISINES[trend.tomorrowHotCuisine]?.name || '')}</span>
          </div>
        </div>

        <div class="cn-quick-strip">
          <span class="cn-strip-label cn-num">灶台 ${stoves.length}/6 口 · 橱窗 ${nonEmptySlots.length}/${showcase.maxSlots} 格 (${escapeHtml(tierCfg.name)})</span>
          <div class="cn-strip-btns">
            ${readyStoves.length > 0 ? `<button type="button" class="cn-mini-btn is-good" data-act="serve-dish" data-stove-id="${readyStoves[0].id}">端走熟菜 (${readyStoves.length})</button>` : ''}
            <span class="cn-mini-btn is-muted cn-num">备餐柜 ${prepCount}</span>
          </div>
        </div>

        <div class="cn-plot-grid">${stovesHtml}</div>
        <div class="cn-entity-list">${showcaseHtml}</div>
        ${prepHtml}
      </div>

      <div class="cn-col-right">
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>开锅菜谱（原料齐全优先 · ${recipes.length} 道）</span>
            <small class="cn-num">${activeStove ? `目标: ${activeStove.id + 1}号灶` : '无空闲灶台'}</small>
          </div>
          <div class="cn-chips">
            <button type="button" class="cn-chip${cFilter === 'all' ? ' is-active' : ''}" data-act="set-rest-cuisine" data-cuisine="all">全菜系</button>
            ${Object.values(CUISINES).map((c) => `
              <button type="button" class="cn-chip${cFilter === c.id ? ' is-active' : ''}" data-act="set-rest-cuisine" data-cuisine="${c.id}">${escapeHtml(c.name)}</button>
            `).join('')}
          </div>
          <div class="cn-chips">
            ${[
              ['all', '全部时长'],
              ['short', '1-2h'],
              ['mid', '5-6h'],
              ['h12', '12h'],
              ['h24', '24h'],
              ['feast', '36-48h宴席'],
            ].map(([k, lbl]) => `
              <button type="button" class="cn-chip${dFilter === k ? ' is-active' : ''}" data-act="set-rest-dur" data-dur="${k}">${lbl}</button>
            `).join('')}
          </div>
          <div class="cn-chips">
            ${['normal', 'fine', 'prime'].map((q) => `
              <button type="button" class="cn-chip${cookQ === q ? ' is-active' : ''}" data-act="set-rest-quality" data-quality="${q}">优先${QUALITIES[q].name}料</button>
            `).join('')}
            ${[1, 2, 3, 4].map((b) => `
              <button type="button" class="cn-chip${batches === b ? ' is-active' : ''}" data-act="set-rest-batches" data-batches="${b}">连做${b}锅(3★)</button>
            `).join('')}
          </div>
          <label class="cn-toggle-row">
            <span>开锅时预留橱窗位置</span>
            <input type="checkbox" data-input="rest-reserve" data-field-key="rest-reserve"${uiState.restReserveShowcase ? ' checked' : ''} />
          </label>
          <div class="cn-list">${recipesHtml}</div>
        </div>
      </div>
    </div>
  `;
}
