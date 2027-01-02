const query = new URL(import.meta.url).search;
const {
  CROPS, ANIMALS, ANIMAL_PRODUCTS, POND_POOLS, POND_CLEAN_COST, POND_PURIFIER_HOURS, POND_MATURE_SPOIL_MIN_HOURS, POND_DIRTY_PENALTY_HOURS, POND_DIRTY_SPOIL_HOURS, AQUATICS, BYPRODUCTS, PROCESSED_GOODS, FEED_AND_BAIT_RECIPES,
  EXPEDITION_EQUIPMENT, CLOTH_CARE_ITEMS, FURNITURE, RECIPE_MASTERY_TIERS, getMasteryTier, SHARDS,
  RECIPES, EXPEDITION_MAPS, PET_COATS, CHORES, ITEMS, formatHoursShort, getRecipeCookHours, getItemSourceDetail, getItemUsages,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { isPondDirty, getTotalInventory, getAvailableInventory, isEmergencySeedEligible } = await import(new URL(`../engine.js${query}`, import.meta.url).href);
const { alertTargetAttrs, renderClock, escapeHtml, fmtNum, fmtDuration, isCommissionDeliverable, countActionableTodos, needsPetCare, renderItemSourceLink, renderIngredientLinks } = await import(new URL(`./shared.js${query}`, import.meta.url).href);
const { resolveCartSummary } = await import(new URL(`./warehouse-shop.js${query}`, import.meta.url).href);

/* ==========================================================================
 * Modals: 杂活 | 简报 | 三类委托 | 图鉴 | 更多 | 只读横幅
 * ========================================================================== */
export function renderChoresModal(state, nowMs, uiState = null) {
  const choreReady = nowMs >= (state.chores?.nextRefreshAt || 0);
  const emergencyOk = isEmergencySeedEligible(state);
  const rewardText = uiState?.choreRewardText || '';

  return `
    <div data-node-key="chores" class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="零成本杂活">
        <div class="cn-modal-head">
          <span class="cn-modal-title">零成本杂活 · 2h 冷却</span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          ${rewardText ? `
            <div class="cn-card-muted" role="status" data-role="chore-reward">
              <div class="cn-row-head">
                <span class="cn-row-title"><span class="cn-tag cn-tag-ok">已收获</span> ${escapeHtml(rewardText)}</span>
              </div>
            </div>
          ` : ''}
          <div class="cn-kv">
            <span class="cn-kv-k">状态</span>
            <span class="cn-kv-v cn-num">${choreReady ? '任选一项' : `冷却 ${renderClock(state.chores.nextRefreshAt, nowMs)}`}</span>
          </div>
          <div class="cn-list">
            ${Object.values(CHORES).map((ch) => `
              <div data-node-key="chore:${escapeHtml(ch.id)}" class="cn-row">
                <div class="cn-row-head">
                  <span class="cn-row-title">${escapeHtml(ch.name)}</span>
                  <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="do-chore" data-id="${ch.id}"${choreReady ? '' : ' disabled'}>去做</button>
                </div>
                <div class="cn-row-meta">${escapeHtml(ch.desc)}</div>
              </div>
            `).join('')}
          </div>
          ${emergencyOk ? `
            <div class="cn-card-muted">
              <div class="cn-card-head"><span class="cn-card-title">山穷水尽应急支援</span></div>
              <div class="cn-muted">当前无金无种无地，可免费领取白菜种子重新起步。</div>
              <button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="claim-emergency-seeds">领取应急白菜种包 (×3)</button>
            </div>
          ` : ''}
        </div>
      </div>
    </div>
  `;
}

function alertLocationLabel(kind = '') {
  if (kind.startsWith('plot_')) return '菜园';
  if (kind.startsWith('animal_')) return '牧渔 · 牧场';
  if (kind.startsWith('pond_')) return '牧渔 · 鱼塘';
  if (kind.startsWith('insect_')) return '牧渔 · 设施';
  if (kind.startsWith('stove_')) return '餐厅';
  if (kind.startsWith('process_')) return '加工坊';
  if (kind.startsWith('pet_')) return '小宠';
  return '庄园';
}

function buildTodoLocationHints(state) {
  const hints = [];
  const plots = state.plots || [];
  const maturePlots = plots.filter((p) => p.status === 'mature').length;
  const bugPlots = plots.filter((p) => p.hasBug && p.status === 'growing').length;
  const dryPlots = plots.filter((p) => p.status === 'growing' && p.waterLevel <= 0).length;
  if (maturePlots > 0 || bugPlots > 0 || dryPlots > 0) {
    const parts = [];
    if (maturePlots > 0) parts.push(`${maturePlots} 块作物已成熟待收`);
    if (dryPlots > 0) parts.push(`${dryPlots} 块缺水`);
    if (bugPlots > 0) parts.push(`${bugPlots} 块长虫`);
    const plot = plots.find((p) => p.status === 'mature' || (p.status === 'growing' && (p.hasBug || p.waterLevel <= 0)));
    hints.push({ plotId: plot?.id, kind: 'plot_todo', place: '菜园', text: parts.join('、') });
  }

  const animals = state.animals || [];
  const refMs = state.lastSettledAt || Date.now();
  const readyAnimals = animals.filter((a) => Object.values(a.pendingProducts || {}).some((qty) => qty > 0)).length;
  const careAnimals = animals.filter((a) => (a.hungrySinceMs != null && (a.fedUntilMs || 0) <= refMs) || a.cleanliness < 60 || a.sick).length;
  if (readyAnimals > 0 || careAnimals > 0) {
    const parts = [];
    if (readyAnimals > 0) parts.push(`${readyAnimals} 只可收产出`);
    if (careAnimals > 0) parts.push(`${careAnimals} 只待喂洗/治疗`);
    const animal = animals.find((a) => (a.hungrySinceMs != null && (a.fedUntilMs || 0) <= refMs) || a.cleanliness < 60 || a.sick || Object.values(a.pendingProducts || {}).some((n) => n > 0));
    hints.push({ speciesId: animal.speciesId, animalUid: animal.uid, kind: 'animal_todo', place: '牧渔 · 牧场', text: parts.join('、') });
  }

  for (const [poolId, pool] of Object.entries(state.ponds || {})) {
    if (!pool?.unlocked) continue;
    const dirty = isPondDirty(pool);
    const ready = pool.slots.filter((s) => s.status === 'mature');
    const spoiled = pool.slots.filter((s) => s.status === 'spoiled');
    const parts = [];
    if (dirty) parts.push('需要清塘');
    if (ready.length) parts.push(`${ready.length} 个养殖位可收获`);
    if (spoiled.length) parts.push(`${spoiled.length} 个养殖位报废待清理`);
    if (parts.length) hints.push({
      poolId, slotId: dirty ? undefined : (ready[0] || spoiled[0]).id,
      kind: dirty ? 'pond_dirty' : 'pond_todo', place: `牧渔 · ${POND_POOLS[poolId].name}`, text: parts.join('、'),
    });
  }

  let procDone = 0;
  for (const line of Object.values(state.processing || {})) {
    for (const q of line?.tasks || []) {
      if (q.status === 'done') procDone += 1;
    }
  }
  if (procDone > 0) {
    hints.push({ kind: 'process_todo', place: '加工坊', text: `${procDone} 份加工成品已完成待收取` });
  }

  const stoves = state.restaurant?.stoves || [];
  const readyStoves = stoves.filter((s) => s.status === 'ready').length;
  const burnedStoves = stoves.filter((s) => s.status === 'burned').length;
  if (readyStoves > 0 || burnedStoves > 0) {
    const parts = [];
    if (readyStoves > 0) parts.push(`${readyStoves} 口灶台已出锅待端菜`);
    if (burnedStoves > 0) parts.push(`${burnedStoves} 口灶台成糊菜(7折)待端出或清理`);
    hints.push({ stoveId: stoves.find((s) => ['ready', 'burned'].includes(s.status)).id, kind: 'stove_todo', place: '餐厅', text: parts.join('、') });
  }

  const pets = state.pets || [];
  const carePets = pets.filter(needsPetCare).length;
  if (carePets > 0) {
    hints.push({ kind: 'pet_todo', place: '小宠', text: `${carePets} 只咪芽待照料` });
  }

  return hints;
}

export function renderBriefModal(state, uiState, alerts) {
  const stillUnread = Boolean(state.pendingBrief && typeof state.pendingBrief === 'object');
  const b = stillUnread
    ? state.pendingBrief
    : (uiState?.briefSnapshot && typeof uiState.briefSnapshot === 'object' ? uiState.briefSnapshot : null);
  const bHazards = Array.isArray(b?.hazards) ? b.hazards : [];
  const alertMessages = new Set(alerts.map((a) => a.message));
  const extraHazards = bHazards.filter((h) => !alertMessages.has(h));
  const expReports = Array.isArray(b?.expeditionReports) ? b.expeditionReports.filter((r) => r && typeof r === 'object') : [];
  const rawCompleted = Array.isArray(b?.completedItems) ? b.completedItems : [];
  const completed = expReports.length > 0
    ? rawCompleted.filter((c) => typeof c === 'string' && !c.startsWith('探险「'))
    : rawCompleted;
  const showAll = Boolean(uiState.briefExpanded);
  const goldDelta = Number(b?.goldDelta) || 0;
  const hasOfflineStats = Boolean(b) && (
    (Number(b.durationMs) || 0) >= 10 * 60 * 1000
    || goldDelta !== 0
    || (Number(b.restaurantSold) || 0) > 0
    || (Number(b.restaurantRevenue) || 0) > 0
    || (Number(b.jobWages) || 0) > 0
  );
  const isPureExpeditionReport = expReports.length > 0 && !hasOfflineStats && extraHazards.length === 0;
  const modalTitle = isPureExpeditionReport
    ? '探险归来总结'
    : (expReports.length > 0 ? '庄园简报 · 含探险归来总结' : '庄园简报与风险提醒');
  const todoHints = buildTodoLocationHints(state);
  const totalRiskCount = alerts.length + extraHazards.length;
  const hasExpandable = !isPureExpeditionReport && (alerts.length > 4 || extraHazards.length > 4 || completed.length > 5);

  return `
    <div data-node-key="brief" class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="${escapeHtml(modalTitle)}">
        <div class="cn-modal-head">
          <span class="cn-modal-title">${escapeHtml(modalTitle)}</span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          ${hasOfflineStats ? `
            <div class="cn-stats cn-stats-4">
              <div class="cn-stat"><span class="cn-stat-label">离开时长</span><span class="cn-stat-val cn-num">${escapeHtml(fmtDuration(Number(b.durationMs) || 0))}</span></div>
              <div class="cn-stat"><span class="cn-stat-label">金币净收支</span><span class="cn-stat-val ${goldDelta >= 0 ? 'is-ok' : 'is-danger'} cn-num">${goldDelta >= 0 ? '+' : ''}${fmtNum(goldDelta)}</span></div>
              <div class="cn-stat"><span class="cn-stat-label">餐厅售出/营收</span><span class="cn-stat-val cn-num">${fmtNum(b.restaurantSold)}份 / ${fmtNum(b.restaurantRevenue)}金</span></div>
              <div class="cn-stat"><span class="cn-stat-label">打工收入</span><span class="cn-stat-val cn-num">+${fmtNum(b.jobWages)}金</span></div>
            </div>
          ` : ''}

          ${expReports.length > 0 ? `
            <div class="cn-card-muted">
              <div class="cn-card-head"><span class="cn-card-title">探险归来收获 (${expReports.length} 趟)</span></div>
              <div class="cn-list">
                ${expReports.map((rep, idx) => {
                  const specials = Array.isArray(rep.specials) ? rep.specials : [];
                  const lootItems = Array.isArray(rep.lootItems) ? rep.lootItems : [];
                  const petsLabel = Array.isArray(rep.petNames) && rep.petNames.length > 0 ? rep.petNames.join('、') : '';
                  const xpVal = Number(rep.xpGained) || 0;
                  return `
                    <div data-node-key="brief-exp:${idx}" class="cn-row">
                      <div class="cn-row-head">
                        <span class="cn-row-title">${escapeHtml(rep.mapName || '')} #${Number(rep.runNumber) || 1}${petsLabel ? `（${escapeHtml(petsLabel)}）` : ''}</span>
                        <span class="cn-row-right cn-num">探索度 ${Number(rep.explorationBefore) || 0}%→${Number(rep.explorationAfter) || 0}%</span>
                      </div>
                      ${specials.length > 0 ? `
                        <div class="cn-row-meta">
                          ${specials.map((sp) => `<span class="cn-tag cn-tag-rare">${escapeHtml(sp)}</span>`).join(' ')}
                        </div>
                      ` : ''}
                      <div class="cn-row-meta">
                        <span>${lootItems.length > 0
                          ? `获得：${escapeHtml(lootItems.join('、'))}`
                          : (specials.length > 0 ? '本次额外拾得如上稀有发现' : '本次未拾得额外物品')}${xpVal > 0 ? ` · 庄园经验 +${xpVal}` : ''}</span>
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>
          ` : ''}

          ${isPureExpeditionReport ? '' : ((totalRiskCount > 0 || todoHints.length > 0) ? `
            <div class="cn-card-muted">
              <div class="cn-card-head">
                <span class="cn-card-title">${totalRiskCount > 0 ? `需处理 ${totalRiskCount} 处` : `待处理 (${todoHints.length})`}</span>
              </div>
              <div class="cn-list">
                ${alerts.slice(0, showAll ? alerts.length : 4).map((a, idx) => {
                  const jumpAttrs = `data-kind="${escapeHtml(a.kind)}" ${alertTargetAttrs(a)}`;
                  return `
                    <div data-node-key="brief-alert:${idx}" class="cn-row">
                      <div class="cn-row-head">
                        <span class="cn-row-title"><span class="cn-tag cn-tag-danger">${escapeHtml(alertLocationLabel(a.kind))}</span> ${escapeHtml(a.message)}</span>
                        <button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="jump-alert" ${jumpAttrs}>前往</button>
                      </div>
                    </div>
                  `;
                }).join('')}
                ${extraHazards.slice(0, showAll ? 20 : 4).map((h, idx) => `
                  <div data-node-key="brief-hazard:${idx}" class="cn-row">
                    <span class="cn-tag cn-tag-danger">${escapeHtml(h)}</span>
                  </div>
                `).join('')}
                ${todoHints.map((t) => `
                  <div data-node-key="brief-todo:${escapeHtml(t.kind)}" class="cn-row">
                    <div class="cn-row-head">
                      <span class="cn-row-title"><span class="cn-tag cn-tag-rare">${escapeHtml(t.place)}</span> ${escapeHtml(t.text)}</span>
                      <button type="button" class="cn-btn cn-btn-sm" data-act="jump-alert" data-kind="${escapeHtml(t.kind)}" ${alertTargetAttrs(t)}>前往</button>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : '<div class="cn-muted">当前庄园各项运转良好，暂无需要紧急处理的位置。</div>')}

          ${completed.length > 0 ? `
            <div class="cn-card-muted">
              <div class="cn-card-head"><span class="cn-card-title">已完成动态 (${completed.length})</span></div>
              <div class="cn-list">
                ${completed.slice(0, showAll ? completed.length : 5).map((c) => `<div class="cn-row"><span class="cn-muted">· ${escapeHtml(c)}</span></div>`).join('')}
              </div>
            </div>
          ` : ''}
        </div>
        <div class="cn-modal-foot">
          ${hasExpandable ? `<button type="button" class="cn-btn cn-btn-sm" data-act="toggle-brief-full">${showAll ? '收起记录' : '展开完整记录'}</button>` : ''}
          ${alerts.length > 0 ? '<button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="view-brief-hazards">定位紧急项</button>' : ''}
          ${stillUnread ? '<button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="dismiss-brief">标为已读</button>' : ''}
          <button type="button" class="cn-btn cn-btn-sm" data-act="close-modal">关闭</button>
        </div>
      </div>
    </div>
  `;
}

export function renderCommissionsModal(state, nowMs) {
  const com = state.commissions || { rerollsLeft: 0, basic: [], bulk: [], pro: [], weave: [] };
  const groups = [
    { title: '基础委托', unlockLv: 1, items: com.basic || [], rerollable: true },
    { title: '大宗收购（清库存 · 溢价 +25%）', unlockLv: 2, items: com.bulk || [], rerollable: false },
    { title: '专业委托', unlockLv: 3, items: com.pro || [], rerollable: false },
    { title: '每日织造委托', unlockLv: 5, items: com.weave || [], rerollable: false },
  ];

  const renderItem = (c, rerollable) => {
    if (!c || typeof c !== 'object') return '';
    const needQty = Number(c.qty) || 0;
    let reqText = '';
    let extraMeta = '';
    const canDeliver = isCommissionDeliverable(state, c);

    if (c.kind === 'weave') {
      const reqs = Array.isArray(c.reqs) ? c.reqs.filter((r) => r && typeof r === 'object') : [];
      reqText = reqs.map((r) => {
        const avail = getAvailableInventory(state, r.id);
        const need = Number(r.qty) || 0;
        return renderItemSourceLink(r.id, `${ITEMS[r.id]?.name || r.id} (当前 ${avail} / 需 ${need})`, { short: !c.completed && avail < need });
      }).join('<span class="cn-ing-sep"> + </span>');
    } else if (c.itemType === 'dish') {
      const prepStock = (state.restaurant?.prepCabinet?.items || []).filter((i) => i && i.recipeId === c.itemId).reduce((s, i) => s + (Number(i.count) || 0), 0);
      const showStock = (state.restaurant?.showcase?.slots || []).filter((i) => i && i.recipeId === c.itemId).reduce((s, i) => s + (Number(i.count) || 0), 0);
      const dishStock = prepStock + showStock;
      reqText = renderItemSourceLink(`recipe:${c.itemId}`, `${RECIPES[c.itemId]?.name || c.itemId} (当前 ${dishStock} / 需 ${needQty})`, { short: !c.completed && dishStock < needQty });
      if (!c.completed && canDeliver && prepStock < needQty) {
        extraMeta = ` · 将从在售橱窗扣 ${needQty - prepStock} 份`;
      }
    } else {
      const avail = getAvailableInventory(state, c.itemId);
      reqText = renderItemSourceLink(c.itemId, `${ITEMS[c.itemId]?.name || c.itemId} (当前 ${avail} / 需 ${needQty})`, { short: !c.completed && avail < needQty });
    }

    const diffMap = {
      easy: { label: '简单', cls: 'cn-tag-ok' },
      medium: { label: '中等', cls: 'cn-tag-rare' },
      hard: { label: '困难', cls: 'cn-tag-danger' },
    };
    const diffBadge = c.difficulty && diffMap[c.difficulty]
      ? `<span class="cn-tag ${diffMap[c.difficulty].cls}">${diffMap[c.difficulty].label}</span>`
      : '';

    return `
      <div data-node-key="commission:${escapeHtml(c.id)}" class="cn-row${c.completed ? ' is-locked' : (canDeliver ? ' is-ready' : '')}">
        <div class="cn-row-head">
          <span class="cn-row-title">${diffBadge}${reqText}</span>
          <span class="cn-row-right cn-num">${c.completed ? '已交付' : `+${fmtNum(c.rewardGold)}金 +${fmtNum(c.rewardXp)}经验`}</span>
        </div>
        <div class="cn-row-meta cn-num">截止 ${renderClock(Number(c.deadlineMs) || 0, nowMs)}${escapeHtml(extraMeta)}</div>
        ${!c.completed ? `
          <div class="cn-actions-wrap">
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="deliver-commission" data-id="${escapeHtml(c.id)}"${canDeliver ? '' : ' disabled'}>交付</button>
            ${rerollable ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="reroll-commission" data-id="${escapeHtml(c.id)}"${(Number(com.rerollsLeft) || 0) <= 0 ? ' disabled' : ''}>免费换单</button>` : ''}
          </div>
        ` : ''}
      </div>
    `;
  };

  return `
    <div data-node-key="commissions" class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="庄园委托">
        <div class="cn-modal-head">
          <span class="cn-modal-title">今日委托 · 免费换单余 <span class="cn-num">${Number(com.rerollsLeft) || 0}</span></span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          ${groups.map((g) => {
            const validItems = (Array.isArray(g.items) ? g.items : []).filter((c) => c && typeof c === 'object');
            const diffRank = { easy: 0, medium: 1, hard: 2 };
            const sorted = [...validItems].sort((a, b) => {
              if (Boolean(a.completed) !== Boolean(b.completed)) return a.completed ? 1 : -1;
              const ad = isCommissionDeliverable(state, a) ? 0 : 1;
              const bd = isCommissionDeliverable(state, b) ? 0 : 1;
              if (ad !== bd) return ad - bd;
              const ar = diffRank[a.difficulty] ?? 9;
              const br = diffRank[b.difficulty] ?? 9;
              if (ar !== br) return ar - br;
              return (Number(a.deadlineMs) || 0) - (Number(b.deadlineMs) || 0);
            });
            const locked = (state.level || 1) < g.unlockLv && sorted.length === 0;
            if (locked && g.unlockLv > state.level + 2) return '';
            return `
              <div class="cn-card-muted">
                <div class="cn-card-head">
                  <span class="cn-card-title">${g.title}</span>
                  ${g.rerollable
                    ? `<div class="cn-strip-btns"><button type="button" class="cn-mini-btn" data-act="reroll-commission" data-all="1"${((Number(com.rerollsLeft) || 0) <= 0 || !sorted.some((c) => !c.completed)) ? ' disabled' : ''}>全部刷新</button></div>`
                    : ''}
                </div>
                ${locked
                  ? `<div class="cn-muted">庄园 Lv.${g.unlockLv} 开放</div>`
                  : (sorted.length === 0
                    ? '<div class="cn-muted">今日已清</div>'
                    : `<div class="cn-list">${sorted.map((c) => renderItem(c, g.rerollable)).join('')}</div>`)}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    </div>
  `;
}

export function renderCodexModal(state, uiState) {
  const cTab = uiState.codexTab || 'crops';
  const tabs = [
    ['crops', `作物${Object.keys(CROPS).length}`],
    ['animals', `动物${Object.keys(ANIMALS).length}`],
    ['aquatics', `水产${Object.keys(AQUATICS).length}`],
    ['processed', `加工${Object.keys(PROCESSED_GOODS).length}`],
    ['materials', `材料/副产${Object.keys(BYPRODUCTS).length}`],
    ['recipes', `菜谱${Object.keys(RECIPES).length}`],
    ['expeditions', `探险${Object.keys(EXPEDITION_MAPS).length}`],
    ['pets', `花色${Object.keys(PET_COATS).length}`],
    ['furniture', `家具${Object.keys(FURNITURE).length}`],
  ];

  let body = '';
  if (cTab === 'crops') {
    body = Object.values(CROPS).map((c) => {
      const unlocked = c.rare
        ? state.expeditions.permanentDiscoveries.crops.includes(c.id)
        : (state.level || 1) >= c.unlockLevel;
      return `<div data-node-key="codex-crop:${escapeHtml(c.id)}" class="cn-kv"><span class="cn-kv-k">${renderItemSourceLink(c.id, c.name)} (Lv.${c.unlockLevel} · 最短周期 ${formatHoursShort(c.baseHours)})</span><span class="cn-kv-v">${unlocked ? (c.rare ? '已发现' : '已解锁') : (c.rare ? '待探险发现' : `Lv.${c.unlockLevel}解锁`)}</span></div>`;
    }).join('');
  } else if (cTab === 'animals') {
    body = Object.values(ANIMALS).map((a) => {
      const owned = state.unlockedSpecies.includes(a.id);
      const lvOk = (state.level || 1) >= a.unlockLevel;
      const prodName = ANIMAL_PRODUCTS[a.productId]?.name || '';
      return `<div data-node-key="codex-animal:${escapeHtml(a.id)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(a.name)}${prodName ? ` → ${renderItemSourceLink(a.productId, prodName)}` : ''} (Lv.${a.unlockLevel})</span><span class="cn-kv-v">${owned ? '已养过' : (lvOk ? '可购入' : `Lv.${a.unlockLevel}解锁`)}</span></div>`;
    }).join('');
  } else if (cTab === 'aquatics') {
    const kings = state.expeditions.permanentDiscoveries.fishKings || [];
    body = Object.values(AQUATICS).map((a) => {
      const poolUnlocked = Boolean(state.ponds?.[a.pool]?.unlocked);
      const discOk = !a.rare || state.expeditions.permanentDiscoveries.fish.includes(a.id);
      const lvOk = (state.level || 1) >= a.unlockLevel;
      const status = !discOk
        ? '待探险发现'
        : (!lvOk ? `Lv.${a.unlockLevel}解锁` : (poolUnlocked ? '已解锁' : `需开${POND_POOLS[a.pool].name}`));
      return `<div data-node-key="codex-fish:${escapeHtml(a.id)}" class="cn-kv"><span class="cn-kv-k">${renderItemSourceLink(a.id, a.name)} (${escapeHtml(POND_POOLS[a.pool].name)} · Lv.${a.unlockLevel} · ${formatHoursShort(a.hours)})</span><span class="cn-kv-v">${escapeHtml(status)}</span></div>`;
    }).join('') + `<div class="cn-card-title">鱼王记录 (${kings.length})</div>` + kings.map((k) => `<div class="cn-muted">${escapeHtml(k.title)} · ${Math.max(1, Math.round(Number(k.weightKg) || 0))}kg${k.action === 'sell' ? ' · 已售出' : ' · 收藏'}</div>`).join('');
  } else if (cTab === 'processed') {
    body = Object.values(PROCESSED_GOODS).map((g) => {
      const bpHtml = (g.byproducts || [])
        .map((b) => `${renderItemSourceLink(b.id, ITEMS[b.id]?.name || b.id)}×${b.qty}`)
        .join('、');
      return `<div data-node-key="codex-good:${escapeHtml(g.id)}" class="cn-kv"><span class="cn-kv-k">${renderItemSourceLink(g.id, g.name)} (Lv.${g.unlockLevel} · ${escapeHtml(formatHoursShort(g.hours))}${bpHtml ? ` · 副产:${bpHtml}` : ''})</span><span class="cn-kv-v cn-num">${(state.level || 1) >= g.unlockLevel ? `${g.sellPrice}金/个 (产${g.outputQty})` : `Lv.${g.unlockLevel}解锁`}</span></div>`;
    }).join('');
  } else if (cTab === 'materials') {
    body = Object.values(BYPRODUCTS).map((b) => {
      const src = ITEMS[b.id]?.sourceHint || '';
      const stock = getTotalInventory(state, b.id);
      return `
        <div data-node-key="codex-mat:${escapeHtml(b.id)}" class="cn-row">
          <div class="cn-row-head">
            <span class="cn-row-title">${renderItemSourceLink(b.id, b.name)} <span class="cn-tag cn-num">Lv.${b.unlockLevel}</span></span>
            <span class="cn-row-right cn-num">存 ${stock}</span>
          </div>
          <div class="cn-row-meta">${escapeHtml(src)}</div>
        </div>
      `;
    }).join('');
  } else if (cTab === 'recipes') {
    body = Object.values(RECIPES).map((r) => {
      const m = state.restaurant.recipeMastery?.[r.id] || { xp: 0, nameplateBought: false };
      const tier = getMasteryTier(m.xp);
      const nextTier = RECIPE_MASTERY_TIERS.find((t) => t.stars === tier.stars + 1) || null;
      const prog = nextTier ? ` (${m.xp}/${nextTier.minXp})` : ' (满星)';
      return `<div data-node-key="codex-recipe:${escapeHtml(r.id)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(r.name)} (Lv.${r.unlockLevel} · ${escapeHtml(formatHoursShort(getRecipeCookHours(r, 1)))})</span><span class="cn-kv-v cn-num">${tier.stars}★${prog}${m.nameplateBought ? ' · 铭牌√' : ''}</span></div>`;
    }).join('');
  } else if (cTab === 'expeditions') {
    const shards = state.expeditions.permanentDiscoveries.shards || [];
    body = Object.values(EXPEDITION_MAPS).map((m) => {
      const ms = state.expeditions.maps[m.id];
      return `<div data-node-key="codex-map:${escapeHtml(m.id)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(m.name)} (Lv.${m.unlockLevel})</span><span class="cn-kv-v cn-num">探索 ${ms?.exploration || 0}%${ms?.memorialBought ? ' · 纪念√' : ''}</span></div>`;
    }).join('') + `<div class="cn-card-title">宴席残页 (${shards.length}/9)</div>` + Object.values(SHARDS).map((s) => `<div class="cn-kv"><span class="cn-kv-k">${escapeHtml(s.name)}</span><span class="cn-kv-v">${shards.includes(s.id) ? '已集得' : '未获得'}</span></div>`).join('');
  } else if (cTab === 'pets') {
    const coats = state.expeditions.permanentDiscoveries.coats || [];
    const memorials = (state.pets || []).filter((p) => p.memorialBought);
    body = Object.values(PET_COATS).map((c) => {
      const mapDef = c.rare && c.mapId ? EXPEDITION_MAPS[c.mapId] : null;
      const src = mapDef ? `${mapDef.name}探险 · Lv.${mapDef.unlockLevel} · 探索100%必得` : '商店→小宠领养';
      return `<div data-node-key="codex-coat:${escapeHtml(c.id)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(c.name)}${c.rare ? ' [限定]' : ''} (${escapeHtml(src)})</span><span class="cn-kv-v">${coats.includes(c.id) ? '已收录' : '未获得'}</span></div>`;
    }).join('')
      + `<div class="cn-card-title">咪芽纪念物 (${memorials.length})</div>` + memorials.map((p) => `<div class="cn-muted">${escapeHtml(p.name)} 专属纪念物</div>`).join('');
  } else {
    body = Object.values(FURNITURE).map((f) => {
      const fs = state.furniture?.[f.id];
      return `<div data-node-key="codex-furniture:${escapeHtml(f.id)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(f.name)} (${f.tier}档·Lv.${f.unlockLevel})</span><span class="cn-kv-v">${fs?.refined ? '精装√' : (fs?.built ? '初建√' : '未建')}</span></div>`;
    }).join('');
  }

  return `
    <div data-node-key="codex" class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="庄园图鉴">
        <div class="cn-modal-head">
          <span class="cn-modal-title">庄园图鉴</span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          <div class="cn-chips cn-modal-tabs">
            ${tabs.map(([k, lbl]) => `<button type="button" class="cn-chip${cTab === k ? ' is-active' : ''}" data-act="set-codex-tab" data-tab="${k}">${lbl}</button>`).join('')}
          </div>
          <div class="${cTab === 'materials' ? 'cn-list' : 'cn-kv-list'}">${body}</div>
        </div>
      </div>
    </div>
  `;
}

export function renderMoreModal(state, uiState) {
  const todoCount = countActionableTodos(state);
  const hasBrief = Boolean(state.pendingBrief);
  const isPaused = Boolean(state.pausedAtMs);

  return `
    <div data-node-key="more" class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="更多功能与规则">
        <div class="cn-modal-head">
          <span class="cn-modal-title">更多 · 简报、暂停与存档</span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          <div class="cn-card-muted">
            <div class="cn-card-head">
              <span class="cn-card-title">庄园简报与运行控制</span>
              <span class="cn-card-sub cn-num">${isPaused ? '当前已全局暂停' : `待关注 ${todoCount} 项`}</span>
            </div>
            <div class="cn-actions">
              <button type="button" class="cn-btn cn-btn-sm${hasBrief ? ' cn-btn-primary' : (todoCount > 0 ? ' cn-btn-warn' : '')}" data-act="open-modal" data-modal="brief">${hasBrief ? '查看未读简报' : (todoCount > 0 ? `查看待处理位置 (${todoCount})` : '查看待处理位置')}</button>
              <button type="button" class="cn-btn cn-btn-sm${isPaused ? ' cn-btn-warn' : ''}" data-act="toggle-manor-pause" aria-pressed="${isPaused ? 'true' : 'false'}">${isPaused ? '恢复运行' : '全局暂停'}</button>
            </div>
          </div>

          <div class="cn-card-muted">
            <div class="cn-card-head">
              <span class="cn-card-title">新手与玩法手册</span>
              <button type="button" class="cn-mini-btn" data-act="open-guide" data-guide="farm">分章查看</button>
            </div>
            <button type="button" class="cn-collapse-row" data-act="toggle-expand" data-key="more_rules">
              <span>玩法机制速查</span>
              <span>${uiState.expanded?.more_rules ? '收起' : '展开'}</span>
            </button>
            ${uiState.expanded?.more_rules ? `
              <div class="cn-muted">
                · <b>菜园</b>：缺水停长不枯；熟后超同批时长枯萎；农艺大师解锁自动续种。<br>
                · <b>牧渔</b>：断粮超 24h 离场；鱼塘脏水停长、超 ${POND_DIRTY_PENALTY_HOURS}h 减产 30%、超 ${POND_DIRTY_SPOIL_HOURS}h 报废。<br>
                · <b>餐厅</b>：开局自带 3 口灶台与 3 格橱窗自动售卖；菜谱反复做升星（2★+3%价，默认可连做 1~4 锅，3★解锁 6~8 锅，4★+8%精品，5★+8%价+铭牌）；食材多时可开「双倍加料」翻倍清料且耗时不变。<br>
                · <b>小宠</b>：学院不限阶段考证，详情可查能力；外出干活大幅消耗三值，及时喂洗逗乐；闲置可休眠。
              </div>
            ` : ''}
          </div>

          <div class="cn-card-muted">
            <div class="cn-card-head"><span class="cn-card-title">庄园存档管理</span></div>
            ${uiState.restartArmed ? `
              <div class="cn-actions">
                <button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="confirm-restart">确认重开（清空存档）</button>
                <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="cancel-restart">取消</button>
              </div>
            ` : `
              <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="arm-restart">重开庄园</button>
            `}
          </div>
        </div>
      </div>
    </div>
  `;
}

export function renderCartModal(state, uiState) {
  const cart = resolveCartSummary(state, uiState);

  return `
    <div data-node-key="cart" class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="购物车结账">
        <div class="cn-modal-head">
          <span class="cn-modal-title">购物车结账</span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          ${cart.staleIds.length ? '<div class="cn-muted" role="alert">有商品已失效或变价，请先移除再结账。<button type="button" class="cn-mini-btn" data-act="cart-clean-stale">移除失效项</button></div>' : ''}
          ${cart.items.length === 0 ? '<div class="cn-empty">购物车是空的，去商店点 ＋ 挑选商品吧。</div>' : `
            <div class="cn-list">
              ${cart.items.map((it) => {
                const animalFull = it.kind === 'animal' && cart.animalQty >= cart.ranchFree;
                return `
                  <div data-node-key="cart:${escapeHtml(it.id)}" class="cn-row cn-cart-item-row">
                    <div class="cn-cart-item-info">
                      <div class="cn-row-title">${escapeHtml(it.name)}</div>
                      <div class="cn-row-meta cn-num">
                        <span>${fmtNum(it.price)} 金 × ${it.qty}</span>
                        <span class="cn-cart-item-sub">小计 ${fmtNum(it.subtotal)} 金</span>
                      </div>
                    </div>
                    <div class="cn-cart-item-acts">
                      ${it.isSingle ? '' : `
                        <button type="button" class="cn-cart-step-btn" data-act="cart-add" data-id="${escapeHtml(it.id)}" data-delta="-1" aria-label="减少 1 个">－</button>
                        <button type="button" class="cn-cart-step-btn is-plus" data-act="cart-add" data-id="${escapeHtml(it.id)}" data-delta="1"${animalFull || it.qty >= 999 ? ' disabled' : ''} aria-label="增加 1 个">＋</button>
                        ${it.kind === 'item' ? `<button type="button" class="cn-cart-step-btn is-wide" data-act="cart-add" data-id="${escapeHtml(it.id)}" data-delta="5"${it.qty > 994 ? ' disabled' : ''} aria-label="增加 5 个">+5</button>` : ''}
                      `}
                      <button type="button" class="cn-cart-del-btn" data-act="cart-remove" data-id="${escapeHtml(it.id)}" aria-label="移除该商品">删</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>

            <div class="cn-card-muted cn-cart-summary" data-role="cart-summary">
              <div class="cn-kv-list">
                <div class="cn-kv"><span class="cn-kv-k">购买清单</span><span class="cn-kv-v cn-num">${cart.kindCount} 种 · 共 ${cart.totalQty} 件</span></div>
                <div class="cn-kv"><span class="cn-kv-k">一共需要</span><span class="cn-kv-v cn-num">${fmtNum(cart.totalCost)} 金</span></div>
                <div class="cn-kv"><span class="cn-kv-k">当前拥有</span><span class="cn-kv-v cn-num">${fmtNum(cart.gold)} 金</span></div>
                <div class="cn-kv">
                  <span class="cn-kv-k">买完还剩</span>
                  <span class="cn-kv-v ${cart.canAfford ? 'is-ok' : 'is-danger'} cn-num">${cart.canAfford ? `${fmtNum(cart.remainingGold)} 金` : `还差 ${fmtNum(cart.shortBy)} 金`}</span>
                </div>
                ${cart.ranchOver > 0 ? `<div class="cn-kv"><span class="cn-kv-k">牧场栏位</span><span class="cn-kv-v is-danger cn-num">超出 ${cart.ranchOver} 只（当前空余 ${cart.ranchFree} 位）</span></div>` : ''}
              </div>
            </div>
          `}
        </div>
        <div class="cn-modal-foot">
          ${cart.items.length > 0 ? '<button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="cart-clear">清空</button>' : ''}
          <button type="button" class="cn-btn cn-btn-sm" data-act="close-modal">继续逛</button>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="cart-checkout"${cart.canCheckout ? '' : ' disabled'}>${cart.items.length > 0 ? `确认结账 (${fmtNum(cart.totalCost)}金)` : '确认结账'}</button>
        </div>
      </div>
    </div>
  `;
}

const GUIDE_SECTIONS = Object.freeze([
  {
    id: 'farm',
    name: '菜园',
    what: '种菜拿基础食材和升级经验，是最稳的起点。',
    how: [
      '点空地 → 选种子和时长（越久产量越高）→ 播种，刚种下记得浇水才会开始长。',
      '缺水会停长但不会直接枯死；长虫不会停长，只是生长变慢 25%，且成熟前没除虫会直接减产 20%（成熟后不可再除虫）。生长中除虫可白得活虫，或直接喷「杀虫剂」让本批不再长虫。',
      '成熟后要在枯萎前收获。建好四格工具柜可批量照料、收获或收后再种一次。',
    ],
    tips: '把考过农艺证的小宠派去菜园驻场可自动托管地块：农1/农2每只管 2 块地（农1自动浇水、农2加施肥除虫），农3管 4 块并自动收熟菜，农4大师管 6 块并解锁每块地自定义「自动播种计划」（可选普通种子补买并设金币保底线）；多派小宠可累加管地数。',
  },
  {
    id: 'ranch',
    name: '牧场',
    what: '养鸡、鸭、牛、兔、蜂等活体动物，源源不断收蛋、奶、毛和蜜。',
    how: [
      '去【商店 → 动物】买动物，首只家禽会免费送你永久诱虫箱。',
      '平时需要自己点「喂食」从仓库喂粮；后期花钱解锁【设施 → 自动饲料槽】并手动往槽里填粮，或派持牧渔证的小宠驻场，才会自动续粮。',
      '点红色按钮收产物。同种动物合在一张卡上，点按钮直接收齐同种；点「逐只照料」可清洁、治病或查看性格。',
      '牧栏初始 4 位，可在牧场下方直接扩建（上限 16 位）。',
    ],
    tips: '同种动物的三条分别显示最低值。寿命归零后进入养老期，仍有一半产量。幼年期暂不产出，可在【商店 → 工具】买促长剂或促长膏加速成年。断粮超 24h 会离场。',
  },
  {
    id: 'pond',
    name: '鱼塘',
    what: '养各类河鲜海鲜做高价菜，收获时还有机会钓出永久收藏的「鱼王」。',
    how: [
      '先买鱼苗并备好对应鱼饵（草团素饵/虫肉荤饵等，可在鱼塘底部的「快捷制饵」即时做）。',
      '每口池子开启默认自带 2 个养殖位，最高可扩建至 6 位；「在养 2/2 位 · 可扩至 6 位」表示当前 2 坑满养，想再加坑点扩建。',
      '水产养大可收时有小概率出现稀有「鱼王」（遇「巨物踪迹」事件、用深海特级饵或派牧渔大师驻守可提高概率）；只有真的出了鱼王才会亮出「留鱼王进图鉴 / 卖鱼王」选项，平时点「收获」直接入仓库。',
    ],
    tips: `同塘共用水质，浅水池、活水塘、深水咸水池分别能养 ${POND_POOLS.shallow.waterHours}h、${POND_POOLS.flowing.waterHours}h、${POND_POOLS.deep_sea.waterHours}h。空塘不耗水，收鱼换鱼也不换水。水质未满随时可清，整塘一次 ${POND_CLEAN_COST} 金。用净水剂可换水 ${POND_PURIFIER_HOURS}h，不另扣金。水质 25% 及以下清塘可得水草。长成后至少保留 ${POND_MATURE_SPOIL_MIN_HOURS}h；水质降到 0% 停长，停长 ${POND_DIRTY_PENALTY_HOURS}h 减产 30%，${POND_DIRTY_SPOIL_HOURS}h 报废。`,
  },
  {
    id: 'facilities',
    name: '设施',
    what: '管理「诱虫箱」和须花钱解锁的「自动饲料槽」。',
    how: [
      '诱虫箱：每隔 6h 自动产活虫，快满或存满时顶部和设施页签会提醒，记得收取；派持牧渔证的小宠驻守牧场/鱼塘可满箱自动收。',
      '自动饲料槽：初始未解锁，庄园 Lv.3 后花 1,200 金解锁。解锁后只消耗手动填入槽内的饲料。',
      '选饲料和份数填入，动物饿了会吃匹配的粮。优先消耗普通品质，点「取1」或「全取」按原品质退回仓库。',
    ],
    tips: '槽空就停。另派持牧渔证的小宠驻场时，小宠会从诱虫箱或仓库取可用粮，遵守库存保护。',
  },
  {
    id: 'process',
    name: '加工',
    what: '把初级农牧产做成面粉、黄油、豆腐等高级原料，或做饲料、鱼饵和探险装备。',
    how: [
      '标准加工：需要排队耗时（食品/复合/织造 3 条线独立并行），完工点收取。做「面粉」会副产麦麸、「虾干」副产虾干碎、「贝干」副产贝壳。',
      '右上角「用料:普」：用来选优先消耗普通/精选/特级原料。前期没高品质原料时不用管，保持「普」即可；后期有精选/特级原料时改选高品质，能做出更值钱的高品质成品。',
      '饲料与饵：即时完成不占工位；任何配方或菜谱里点按原料名都能立刻查看获取方式并一键直达。',
    ],
    tips: '派烹饪 2 级小宠驻场加工可自动收取成品、推进待料单，并按「常备库存线」从初级到复合自动补做加工品（严守仓库保护，不占满队列）；遇到不知道哪来的材料，点材料名就能查来源。',
  },
  {
    id: 'restaurant',
    name: '餐厅',
    what: '最核心的赚钱引擎！做好菜端上橱窗就会自动静默卖钱。',
    how: [
      '开局自带 3 口灶台与 3 格橱窗，可同时开 3 口锅加快清食材！每锅按时长产出多份（如 20m 产 2 份、40m 产 4 份），点单页会直接算好整锅共卖、单份售价、原料直卖价与净赚；煮好点「端出」进橱窗就会自动售卖。',
      '大锅连做与双倍加料：1★ 即可连做 1~4 锅，3★ 解锁连做 6~8 锅且多锅一起炖更省时；食材积压时可开「双倍加料」（耗时不变、消耗 2 倍料并提高单价与精品率），还可在顶部【委托 → 大宗收购】整批清货。',
      '菜谱星级（1★~5★）：反复做同一道菜会自动涨熟练度升星！2★售价+3%，3★解锁 6~8 锅连做，4★精品率+8%，5★售价+8% 还能买金铭牌。点菜谱的星级胶囊可随时看进度。',
      '防糊与恒温：出锅后至少保底 6h（或 2 倍原菜谱时长）才过火；就算超时成糊菜也不会白费，可按 7 折降价照常端出售卖（标有「糊菜降价」），也可倒掉回收堆肥。庄园 Lv.3 可花 1,200 金解锁「恒温保温灶具」，所有灶台永久保温不再糊锅！',
    ],
    tips: '派烹饪 3 级以上小宠驻餐厅可托管灶台（高级管 1 口、大师管 2 口）：自动端菜并按「自动做菜计划」循环开锅；选好菜后点「一键同步加工备料」即可自动把所需多层加工链加入加工区常备线。',
  },
  {
    id: 'pets',
    name: '小宠',
    what: '你的庄园小帮手，能驻场自动干活、去镇上打工赚钱、外出探险带回珍稀种苗和图纸。',
    how: [
      '点「喂食 / 洗净 / 逗乐」照料三值；在家闲着掉得慢，只要出去驻场/学习/打工/探险三值都会大幅消耗，记得及时喂洗。',
      '派去菜园/牧场/鱼塘/加工/灶台驻守会直接带来 +4%~15% 提速（对应证书越高、长得越大越快，多宠同区基础最高 +20%，牧渔证额外提速 10%，大师额外提速 25%）；考证后还能自动干活。',
      '去【学院】考 1~4 级证（幼芽期就能学！），考完在详情点开「学院证书」就能随时查看具体生效能力。',
      '满 24h 后可以打工或独自探险，出发需要至少 25 体力。休眠会冻结消耗。',
    ],
    tips: '累趴会回家，最多恢复到 35% 体力，喂食可立即结束休养。基础花色蛋在【商店→小宠】领养，7 款限定花色蛋分别产自 7 张探险地图（单图探索 100% 必保底，详见图鉴→花色）。家具全庄园共享，一档可在商店直接买。',
  },
  {
    id: 'warehouse',
    name: '仓库与商店',
    what: '看存货、查某件东西能干嘛用、设置保护防误卖，以及逛商店加购物车一起买。',
    how: [
      '仓库点任意物品，能直接看到普/精/特品质明细、它可以做什么菜/喂什么动物，以及按品质卖钱。',
      '库存保护：「正常」随便用，「保留数量」会至少留下指定数量防误卖误消耗，「锁定」彻底禁止消耗和出售。',
      '商店按 8 大类整理好了，点 ＋ 加入购物车，底部一点直接算清总价和剩余金币一次结账。',
    ],
    tips: '珍稀种子和稀缺原料建议在仓库设个「保留数量」，建好四格工具柜后也能使用「推荐保留」，避免做菜或卖货时手滑清空。',
  },
]);

export function renderGuideModal(state, uiState) {
  const curId = GUIDE_SECTIONS.some((s) => s.id === uiState.guideTab) ? uiState.guideTab : 'farm';
  const sec = GUIDE_SECTIONS.find((s) => s.id === curId) || GUIDE_SECTIONS[0];

  return `
    <div data-node-key="guide" class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="玩法说明手册">
        <div class="cn-modal-head">
          <span class="cn-modal-title">玩法说明 · ${escapeHtml(sec.name)}</span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          <div class="cn-chips cn-modal-tabs">
            ${GUIDE_SECTIONS.map((s) => `
              <button type="button" class="cn-chip${s.id === curId ? ' is-active' : ''}" data-act="set-guide-tab" data-tab="${s.id}">${escapeHtml(s.name)}</button>
            `).join('')}
          </div>
          <div class="cn-card-muted">
            <div class="cn-guide-copy">${escapeHtml(sec.what)}</div>
          </div>
          <div class="cn-card-muted">
            <div class="cn-card-title">怎么操作</div>
            <div class="cn-guide-steps">
              ${sec.how.map((line, i) => `<div class="cn-guide-step-row"><b class="cn-num">${i + 1}.</b><span>${escapeHtml(line)}</span></div>`).join('')}
            </div>
          </div>
          <div class="cn-card-muted">
            <div class="cn-card-title">小提醒</div>
            <div class="cn-muted">${escapeHtml(sec.tips)}</div>
          </div>
        </div>
        <div class="cn-modal-foot is-single">
          <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="close-modal">知道了</button>
        </div>
      </div>
    </div>
  `;
}

function renderJumpBtn(jump, isPrimary = false) {
  if (!jump) return '';
  const attrs = [
    jump.modal ? `data-jump-modal="${escapeHtml(jump.modal)}"` : '',
    jump.tab ? `data-jump-tab="${escapeHtml(jump.tab)}"` : '',
    jump.sub ? `data-jump-sub="${escapeHtml(jump.sub)}"` : '',
    jump.targetKey ? `data-target-key="${escapeHtml(jump.targetKey)}"` : '',
    jump.shopCat ? `data-shop-cat="${escapeHtml(jump.shopCat)}"` : '',
    jump.cropId ? `data-crop-id="${escapeHtml(jump.cropId)}"` : '',
    jump.poolId ? `data-pool-id="${escapeHtml(jump.poolId)}"` : '',
  ].filter(Boolean).join(' ');
  return `<button type="button" class="cn-btn cn-btn-sm${isPrimary ? ' cn-btn-primary' : ''}" data-act="jump-item-source" ${attrs}>${escapeHtml(jump.label || '前往获取')}</button>`;
}

export function renderItemSourceModal(state, uiState) {
  const rawId = String(uiState.sourceItemId || '');
  const closeLabel = uiState.sourceReturnModal ? '返回' : '关闭';

  if (rawId.startsWith('recipe:')) {
    const rec = RECIPES[rawId.slice(7)];
    if (!rec) return '';
    return `
      <div data-node-key="item-source" class="cn-modal-backdrop" data-act="close-modal-backdrop">
        <div class="cn-modal" role="dialog" aria-label="${escapeHtml(rec.name)}获取方式">
          <div class="cn-modal-head">
            <span class="cn-modal-title">${escapeHtml(rec.name)} · 获取方式</span>
            <button type="button" class="cn-modal-close" data-act="close-modal">${closeLabel}</button>
          </div>
          <div class="cn-modal-body">
            <div class="cn-card-muted">
              <div class="cn-card-head">
                <span class="cn-card-title">怎么获得</span>
                <span class="cn-tag cn-num">Lv.${rec.unlockLevel} · ${formatHoursShort(getRecipeCookHours(rec))}</span>
              </div>
              <div class="cn-muted">在【餐厅 → 点单开锅】烹饪出锅后端出即可获得。</div>
            </div>
            <div class="cn-card-muted">
              <div class="cn-card-title">所需原料（点原料名可查来源）</div>
              <div class="cn-row-meta">${renderIngredientLinks(state, rec.ingredients, { style: 'slash', sep: ' · ' })}</div>
            </div>
          </div>
          <div class="cn-modal-foot">
            ${renderJumpBtn({ tab: 'restaurant', label: '去餐厅开锅' }, true)}
            <button type="button" class="cn-btn cn-btn-sm" data-act="close-modal">${closeLabel}</button>
          </div>
        </div>
      </div>
    `;
  }

  const detail = getItemSourceDetail(rawId);
  if (!detail) return '';
  const { item, methods, primaryJump, secondaryJump } = detail;
  const total = getTotalInventory(state, rawId);
  const avail = getAvailableInventory(state, rawId);
  const usages = getItemUsages(rawId);

  // 收集可直接点链查看的前置原料（如标准加工品原料、副产对应主产物的原料、饲料/装备原料）
  const prereqList = [];
  const seenPrereq = new Set();
  const addPrereqs = (ings) => {
    for (const ing of ings || []) {
      if (!ing?.id || seenPrereq.has(ing.id) || ing.id === rawId) continue;
      seenPrereq.add(ing.id);
      prereqList.push(ing);
    }
  };
  if (PROCESSED_GOODS[rawId]) addPrereqs(PROCESSED_GOODS[rawId].ingredients);
  for (const g of Object.values(PROCESSED_GOODS)) {
    if ((g.byproducts || []).some((b) => b.id === rawId)) addPrereqs(g.ingredients);
  }
  for (const r of Object.values(FEED_AND_BAIT_RECIPES)) {
    if (r.outputId === rawId || (r.extraOutputs || []).some((ex) => ex.id === rawId)) addPrereqs(r.ingredients);
  }
  if (EXPEDITION_EQUIPMENT[rawId]) addPrereqs(EXPEDITION_EQUIPMENT[rawId].ingredients);
  if (CLOTH_CARE_ITEMS[rawId]) addPrereqs(CLOTH_CARE_ITEMS[rawId].ingredients);

  const usageLines = [];
  if (usages?.feedsAnimals?.length) usageLines.push(`喂动物：${usages.feedsAnimals.map((a) => a.name).join('、')}`);
  if (usages?.feedsPools?.length) usageLines.push(`作鱼饵：${usages.feedsPools.slice(0, 5).map((a) => a.name).join('、')}${usages.feedsPools.length > 5 ? ' 等' : ''}`);
  if (usages?.craftsProcessed?.length) usageLines.push(`可加工：${usages.craftsProcessed.map((g) => g.name).join('、')}`);
  if (usages?.craftsFeedsAndTools?.length) usageLines.push(`可制粮/饵/肥：${usages.craftsFeedsAndTools.map((r) => r.name).join('、')}`);
  if (usages?.craftsEquipment?.length) usageLines.push(`织造/布品：${usages.craftsEquipment.map((e) => e.name).join('、')}`);
  if (usages?.craftsFurniture?.length) usageLines.push(`建家具：${usages.craftsFurniture.slice(0, 4).map((f) => f.name).join('、')}${usages.craftsFurniture.length > 4 ? ` 等${usages.craftsFurniture.length}件` : ''}`);
  if (usages?.cooksRecipes?.length) usageLines.push(`可做菜：${usages.cooksRecipes.slice(0, 5).map((r) => r.name).join('、')}${usages.cooksRecipes.length > 5 ? ` 等${usages.cooksRecipes.length}道` : ''}`);
  if (usageLines.length === 0 && usages?.otherUses?.length) usageLines.push(usages.otherUses[0]);

  const extraShop = methods.find(({ jump }) => jump?.tab === 'shop' && jump !== primaryJump && jump !== secondaryJump);
  const footBtns = [
    ...[primaryJump, secondaryJump, extraShop?.jump].filter(Boolean).map((jump, i) =>
      renderJumpBtn(jump.tab === 'shop' ? { ...jump, targetKey: `shop:${item.id}` } : jump, i === 0)),

    `<button type="button" class="cn-btn cn-btn-sm" data-act="close-modal">${closeLabel}</button>`,
  ].filter(Boolean);

  return `
    <div data-node-key="item-source" class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="${escapeHtml(item.name)}获取方式">
        <div class="cn-modal-head">
          <span class="cn-modal-title">${escapeHtml(item.name)} · 获取方式</span>
          <button type="button" class="cn-modal-close" data-act="close-modal">${closeLabel}</button>
        </div>
        <div class="cn-modal-body">
          <div class="cn-kv">
            <span class="cn-kv-k">解锁等级 · 当前持有</span>
            <span class="cn-kv-v cn-num">Lv.${item.unlockLevel || 1} · ${avail === total ? `存 ${total}` : `存 ${total} (可用 ${avail})`}</span>
          </div>

          <div class="cn-card-muted">
            <div class="cn-card-title">怎么获得</div>
            <div class="cn-list">
              ${methods.map((m, idx) => `
                <div data-node-key="src-method:${idx}" class="cn-row">
                  <div class="cn-row-head">
                    <span class="cn-row-title"><span class="cn-tag cn-tag-rare">${escapeHtml(m.label)}</span></span>
                  </div>
                  <div class="cn-row-meta">${escapeHtml(m.detail)}</div>
                </div>
              `).join('')}
            </div>
          </div>

          ${prereqList.length > 0 ? `
            <div class="cn-card-muted">
              <div class="cn-card-title">前置原料（点按继续查来源）</div>
              <div class="cn-row-meta">${renderIngredientLinks(state, prereqList)}</div>
            </div>
          ` : ''}

          ${usageLines.length > 0 ? `
            <div class="cn-card-muted">
              <div class="cn-card-title">主要用途</div>
              <div class="cn-muted">${usageLines.map((line) => `· ${escapeHtml(line)}`).join('<br>')}</div>
            </div>
          ` : ''}
        </div>
        <div class="cn-modal-foot${footBtns.length === 1 ? ' is-single' : ''}">
          ${footBtns.join('')}
        </div>
      </div>
    </div>
  `;
}

export function renderReadOnlyBanner(uiState) {
  const ro = uiState.readOnlyAlert;
  if (!ro) return '';
  const reasonLabel = ro.reason === 'storage_read_error'
    ? '读取存档时发生异常'
    : (ro.reason === 'unsupported_version' ? '存档版本不被当前程序支持' : '检测到存档结构损坏');
  return `
    <div data-node-key="readonly" class="cn-entity-card is-danger" role="alert" data-readonly-protect="1">
      <div class="cn-entity-top">
        <span class="cn-entity-title">只读保护模式：${escapeHtml(reasonLabel)}</span>
        <span class="cn-tag cn-tag-danger">未覆盖原存档</span>
      </div>
      <div class="cn-muted">${escapeHtml(ro.detail || '为防止丢失原有进度，系统已冻结所有写入与覆盖。可先重试读取或查看导出指引，确认后再清空重开。')}</div>
      ${ro.exportHint ? `<div class="cn-row-meta">${escapeHtml(ro.exportHint)}</div>` : ''}
      <div class="cn-actions-wrap">
        <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="retry-load-save">重试读取</button>
        <button type="button" class="cn-btn cn-btn-sm" data-act="export-corrupt-hint">导出原档提示</button>
        ${uiState.readOnlyResetArmed ? `
          <button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="confirm-readonly-reset">确认清空重开</button>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="cancel-readonly-reset">取消</button>
        ` : `
          <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="arm-readonly-reset">确认清空重开</button>
        `}
      </div>
    </div>
  `;
}
