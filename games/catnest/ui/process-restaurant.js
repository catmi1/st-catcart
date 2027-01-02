const query = new URL(import.meta.url).search;
const { renderStationHeading } = await import(new URL(`./station.js${query}`, import.meta.url).href);
const {
  QUALITIES, formatHoursShort, getMaxCookBatches, getBatchOutputForHours, getActiveStationPets, PROCESSED_GOODS, FEED_AND_BAIT_RECIPES,
  EXPEDITION_EQUIPMENT, EXPEDITION_SUPPLIES, FERTILIZERS, CLOTH_CARE_ITEMS, CUISINES, RECIPE_MASTERY_TIERS, getMasteryTier, getMasteryXpForHours, RECIPES, EXPANSION_COSTS,
  ITEMS, getItemSellUnitPrice, getItemUsages, estimateCookQualityOutcome, getDishSalePrice, isRecipeUnlocked,
  STOVE_WARMER_UNLOCK, SHOWCASE_SLOT_CAPACITY, PREP_CABINET_CAPACITY,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);

const MASTERY_STAR_BONUS = Object.freeze({
  1: '基础售价 · 可连做 1~4 锅',
  2: '售价 +3%',
  3: '解锁连做 6~8 锅（大锅提速）',
  4: '精品成菜率 +8%',
  5: '售价 +8% · 解锁金铭牌',
});
const {
  getCookingDurationMs, getProcessingDurationMs, getTotalInventory, getAvailableInventory,
  getRecipeStaticDependencyChain, getAutomationDiagnostics,
} = await import(new URL(`../engine.js${query}`, import.meta.url).href);
const { HOUR_MS, renderClock, escapeHtml, clampPct, fmtNum, formatSalesRate, renderIngredientLinks, renderItemSourceLink } = await import(new URL(`./shared.js${query}`, import.meta.url).href);

function describeFeedBaitOutput(r) {
  const outId = r.outputId;
  const usages = getItemUsages(outId);
  if (usages?.feedsAnimals?.length) {
    const names = usages.feedsAnimals.map((a) => a.name).join('、');
    const hours = usages.feedsAnimals[0].hours;
    const finePct = Math.round((usages.feedsAnimals[0].fineBonus || 0) * 100);
    const bonus = finePct > 0 ? ` · 精选+${finePct}%` : '';
    return `可喂：${names}（+${formatHoursShort(hours)}/份${bonus}）`;
  }
  if (usages?.feedsPools?.length) {
    const names = usages.feedsPools.map((a) => a.name).join('、');
    return `可作鱼饵：${names}`;
  }
  if (EXPEDITION_SUPPLIES[outId]?.desc) {
    return `用途：${EXPEDITION_SUPPLIES[outId].desc}`;
  }
  if (FERTILIZERS[outId]?.desc) {
    return `用途：菜园施肥（${FERTILIZERS[outId].desc}）`;
  }
  if (outId === 'rice_bran' || outId === 'wheat_bran') {
    return '用途：制作鱼饵与堆肥辅料';
  }
  return '';
}

/* ==========================================================================
 * Page 3: 加工 (V3 紧凑工位队列 · 后两级预告 · 清晰取消与即时区分)
 * ========================================================================== */
function renderPreviewCollapsible(items, lv, isOpen, actName, renderLockedRow) {
  if (items.length === 0) return '';
  return `
    <button type="button" class="cn-collapse-row" data-act="${actName}">
      <span>Lv.${lv + 1}~${lv + 2} 预告 (${items.length} 项 · 远期看图鉴)</span>
      <span>${isOpen ? '收起' : '展开'}</span>
    </button>
    ${isOpen ? `<div class="cn-list">${items.map(renderLockedRow).join('')}</div>` : ''}
  `;
}

export function renderProcessPage(state, uiState, nowMs) {
  const proc = state.processing || {};
  const lines = [
    { key: 'food', name: '食品线' },
    { key: 'compound', name: '复合线' },
    { key: 'craft', name: '织造线' },
  ];
  let totalDone = 0;
  const activeLines = [];
  const idleNames = [];

  for (const l of lines) {
    const lineState = proc[l.key] || { maxSlots: 1, tasks: [] };
    const tasks = lineState.tasks || [];
    totalDone += tasks.filter((t) => t.status === 'done').length;
    if (tasks.length === 0) idleNames.push(`${l.name}(${lineState.maxSlots}位)`);
    else activeLines.push({ ...l, lineState, tasks });
  }

  const queueHtml = activeLines.map((l) => {
    const orderRank = { done: 0, waiting_deps: 1, running: 2, queued: 3 };
    const sorted = [...l.tasks].sort((a, b) => (orderRank[a.status] ?? 9) - (orderRank[b.status] ?? 9));
    return `
      <div data-node-key="line:${escapeHtml(l.key)}" class="cn-sheet">
        <div class="cn-sheet-head">
          <span>${l.name}</span>
          <small class="cn-num">并行 ${l.lineState.maxSlots} 位 · 队列 ${l.tasks.length}/24</small>
        </div>
        <div class="cn-list">
          ${sorted.map((t) => {
            const statusHtml = t.status === 'done'
              ? '已完成'
              : (t.status === 'running'
                ? `完工 ${renderClock(t.finishAt, nowMs)}`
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
                  <span class="cn-row-title">${escapeHtml(t.name)} ×${Number(t.qty) || 1}</span>
                  <span class="cn-row-right cn-num">${statusHtml}</span>
                </div>
                ${t.status === 'running' || t.status === 'done' ? `<div class="cn-plot-prog"><i style="width:${pct}%"></i></div>` : ''}
                ${missingStr ? `<div class="cn-row-meta">${escapeHtml(missingStr)}</div>` : ''}
                ${(t.status === 'done' || canCancel) ? `
                  <div class="cn-actions-wrap">
                    ${t.status === 'done' ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="collect-processing" data-line="${escapeHtml(l.key)}" data-uid="${escapeHtml(t.uid)}">收取</button>` : ''}
                    ${canCancel ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="cancel-processing" data-uid="${escapeHtml(t.uid)}">取消排队</button>` : ''}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }).join('');

  const lv = state.level || 1;
  const sub = ['standard', 'feedbait', 'craft'].includes(uiState.processSubtab) ? uiState.processSubtab : 'standard';
  const procDiag = getAutomationDiagnostics(state).processing;
  const procTargetsMap = state.processingAuto?.targets || {};
  let rightBody = '';

  if (sub === 'standard') {
    const tierFilter = uiState.processTierFilter || 'all';
    const prefQ = uiState.processQuality || 'normal';
    const allUnlocked = Object.values(PROCESSED_GOODS).filter((g) => g.unlockLevel <= lv);
    const canMake = (g) => g.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
    const goods = allUnlocked.filter((g) => tierFilter === 'all' || (tierFilter === 'ready' ? canMake(g) : g.tier === tierFilter));
    goods.sort((a, b) => {
      const aCan = canMake(a) ? 0 : 1;
      const bCan = canMake(b) ? 0 : 1;
      return aCan - bCan || a.unlockLevel - b.unlockLevel;
    });
    const previewGoods = Object.values(PROCESSED_GOODS)
      .filter((g) => g.unlockLevel > lv && g.unlockLevel <= lv + 2 && (tierFilter === 'all' || g.tier === tierFilter))
      .sort((a, b) => a.unlockLevel - b.unlockLevel);

    const procOptOpen = Boolean(uiState.expanded?.proc_quality_opts);
    const prefQShort = prefQ === 'prime' ? '特' : (prefQ === 'fine' ? '精' : '普');
    rightBody = `
      <div class="cn-filter-bar">
        <div class="cn-chips">
          <button type="button" class="cn-chip${tierFilter === 'all' ? ' is-active' : ''}" data-act="set-proc-filter" data-filter="all">全部 (${allUnlocked.length})</button>
          <button type="button" class="cn-chip${tierFilter === 'ready' ? ' is-active' : ''}" data-act="set-proc-filter" data-filter="ready">可做 ${allUnlocked.filter(canMake).length}</button>
          <button type="button" class="cn-chip${tierFilter === 'primary' ? ' is-active' : ''}" data-act="set-proc-filter" data-filter="primary">初级</button>
          <button type="button" class="cn-chip${tierFilter === 'compound' ? ' is-active' : ''}" data-act="set-proc-filter" data-filter="compound">复合</button>
        </div>
        <button type="button" class="cn-mini-btn${procOptOpen || prefQ !== 'normal' ? ' is-gold' : ''}" data-act="toggle-expand" data-key="proc_quality_opts">用料:${prefQShort}</button>
      </div>
      ${procOptOpen ? `
        <div class="cn-row-expand">
          <div class="cn-muted">原料取用顺序（后期有精选/特级原料时，选高品质更易出高价成品；平时保持普通即可）：</div>
          <div class="cn-chips">
            ${['normal', 'fine', 'prime'].map((q) => `
              <button type="button" class="cn-chip${prefQ === q ? ' is-active' : ''}" data-act="set-proc-quality" data-quality="${q}">优先${QUALITIES[q].name}</button>
            `).join('')}
          </div>
        </div>
      ` : ''}
      <div class="cn-list">
        ${goods.map((g) => {
          const ingHtml = renderIngredientLinks(state, g.ingredients);
          const can1 = g.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
          const can3 = g.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty * 3);
          const can5 = g.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty * 5);
          const bpHtml = (g.byproducts || []).map((b) => renderItemSourceLink(b.id, `${ITEMS[b.id]?.name || b.id}×${b.qty}`)).join('、');
          const curT = procDiag.hasAnyCooking2 ? (Number(procTargetsMap[g.id]?.targetQty) || 0) : 0;
          return `
            <div data-node-key="good:${escapeHtml(g.id)}" class="cn-row${can1 ? ' is-ready' : ''}">
              <div class="cn-row-head">
                <span class="cn-row-title">${escapeHtml(g.name)} ×${g.outputQty} <span class="cn-tag cn-num">${escapeHtml(formatHoursShort(getProcessingDurationMs(state, g.hours, 1) / HOUR_MS))}</span></span>
                <span class="cn-row-right cn-num">存 ${getTotalInventory(state, g.id)}</span>
              </div>
              <div class="cn-row-meta">${ingHtml}${bpHtml ? `<span>· 副产:</span>${bpHtml}` : ''}</div>
              <div class="cn-actions-wrap">
                <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="start-processing" data-id="${g.id}" data-qty="1"${can1 ? '' : ' disabled'}>排单 ×1</button>
                <button type="button" class="cn-btn cn-btn-sm" data-act="start-processing" data-id="${g.id}" data-qty="3"${can3 ? '' : ' disabled'}>排单 ×3</button>
                <button type="button" class="cn-btn cn-btn-sm" data-act="start-processing" data-id="${g.id}" data-qty="5"${can5 ? '' : ' disabled'}>排单 ×5</button>
                ${procDiag.hasAnyCooking2 && curT <= 0 ? `<button type="button" class="cn-btn cn-btn-sm" data-act="set-proc-auto-target" data-id="${g.id}" data-delta="4" data-apply-quality="1">设常备</button>` : ''}
              </div>
              ${curT > 0 ? `
                <div class="cn-actions-wrap">
                  <button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="set-proc-auto-target" data-id="${g.id}" data-delta="-4">常备 ${curT} (-4)</button>
                  <button type="button" class="cn-btn cn-btn-sm" data-act="set-proc-auto-target" data-id="${g.id}" data-delta="4" data-apply-quality="1"${curT >= 99 ? ' disabled' : ''}>${curT >= 99 ? '已满 99' : '常备 +4'}</button>
                  <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="set-proc-auto-target" data-id="${g.id}" data-target="0">取消常备</button>
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
      ${renderPreviewCollapsible(previewGoods, lv, uiState.procPreviewOpen, 'toggle-proc-preview', (g) => `
        <div data-node-key="good-prev:${escapeHtml(g.id)}" class="cn-row is-locked">
          <div class="cn-row-head">
            <span class="cn-row-title">${escapeHtml(g.name)} <span class="cn-tag cn-num">${escapeHtml(formatHoursShort(getProcessingDurationMs(state, g.hours, 1) / HOUR_MS))}</span></span>
            <span class="cn-tag">Lv.${g.unlockLevel} 解锁</span>
          </div>
          <div class="cn-row-meta">${renderIngredientLinks(state, g.ingredients, { style: 'plain' })}</div>
        </div>
      `)}
    `;
  } else if (sub === 'feedbait') {
    const items = Object.values(FEED_AND_BAIT_RECIPES).filter((r) => r.unlockLevel <= lv);
    const previewItems = Object.values(FEED_AND_BAIT_RECIPES)
      .filter((r) => r.unlockLevel > lv && r.unlockLevel <= lv + 2)
      .sort((a, b) => a.unlockLevel - b.unlockLevel);

    rightBody = `
      <div class="cn-muted">点按任意原料可查获取方式（缺料高亮显示）</div>
      <div class="cn-list">
        ${items.map((r) => {
          const ingHtml = renderIngredientLinks(state, r.ingredients);
          const extraOut = (r.extraOutputs || []).map((ex) => ` + ${ITEMS[ex.id]?.name || ex.id} ×${ex.qty}`).join('');
          const usageText = describeFeedBaitOutput(r);
          const can1 = r.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
          const can5 = r.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty * 5);
          return `
            <div data-node-key="craft:${escapeHtml(r.id)}" class="cn-row">
              <div class="cn-row-head">
                <span class="cn-row-title">${escapeHtml(r.name || ITEMS[r.outputId]?.name)} ×${r.outputQty}${escapeHtml(extraOut)}</span>
                <span class="cn-row-right cn-num">存 ${getTotalInventory(state, r.outputId)}</span>
              </div>
              ${usageText ? `<div class="cn-muted">${escapeHtml(usageText)}</div>` : ''}
              <div class="cn-row-meta">${ingHtml}</div>
              <div class="cn-actions">
                <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="craft-feed-bait" data-id="${r.id}" data-qty="1"${can1 ? '' : ' disabled'}>制 1 批</button>
                <button type="button" class="cn-btn cn-btn-sm" data-act="craft-feed-bait" data-id="${r.id}" data-qty="5"${can5 ? '' : ' disabled'}>制 5 批</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
      ${renderPreviewCollapsible(previewItems, lv, uiState.procPreviewOpen, 'toggle-proc-preview', (r) => {
        const extraOut = (r.extraOutputs || []).map((ex) => ` + ${ITEMS[ex.id]?.name || ex.id} ×${ex.qty}`).join('');
        const usageText = describeFeedBaitOutput(r);
        return `
        <div data-node-key="craft-prev:${escapeHtml(r.id)}" class="cn-row is-locked">
          <div class="cn-row-head">
            <span class="cn-row-title">${escapeHtml(ITEMS[r.outputId]?.name || r.name)} ×${r.outputQty}${escapeHtml(extraOut)}</span>
            <span class="cn-tag">Lv.${r.unlockLevel} 解锁</span>
          </div>
          ${usageText ? `<div class="cn-muted">${escapeHtml(usageText)}</div>` : ''}
          <div class="cn-row-meta">${renderIngredientLinks(state, r.ingredients, { style: 'plain' })}</div>
        </div>
      `;
      })}
    `;
  } else {
    const eqs = Object.values(EXPEDITION_EQUIPMENT).filter((e) => e.unlockLevel <= lv);
    const cares = Object.values(CLOTH_CARE_ITEMS).filter((c) => c.unlockLevel <= lv);
    const previewCraft = [
      ...Object.values(EXPEDITION_EQUIPMENT).filter((e) => e.unlockLevel > lv && e.unlockLevel <= lv + 2),
      ...Object.values(CLOTH_CARE_ITEMS).filter((c) => c.unlockLevel > lv && c.unlockLevel <= lv + 2),
    ].sort((a, b) => a.unlockLevel - b.unlockLevel);
    const used = state.usedEquipment || [];

    rightBody = `
      <div class="cn-card-title">探险装备（织造线）</div>
      ${eqs.length === 0 ? '<div class="cn-muted">暂未解锁</div>' : `
        <div class="cn-list">
          ${eqs.map((eq) => {
            const ingHtml = renderIngredientLinks(state, eq.ingredients);
            const can = eq.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
            return `
              <div data-node-key="equipment:${escapeHtml(eq.id)}" class="cn-row">
                <div class="cn-row-head">
                  <span class="cn-row-title">${escapeHtml(eq.name)} <span class="cn-tag cn-num">耐久 ${eq.maxDurability} · ${formatHoursShort(getProcessingDurationMs(state, eq.hours, 1) / HOUR_MS)}</span></span>
                  <span class="cn-row-right cn-num">新件 ${getAvailableInventory(state, eq.id)}</span>
                </div>
                <div class="cn-row-meta"><span>${escapeHtml(eq.desc)} · 料:</span>${ingHtml}</div>
                <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="craft-equipment" data-id="${eq.id}"${can ? '' : ' disabled'}>排入织造</button>
              </div>
            `;
          }).join('')}
        </div>
      `}
      ${used.length > 0 ? `
        <div class="cn-card-title">已启用耐久装备 (${used.length})</div>
        <div class="cn-kv-list">
          ${used.map((u) => `
            <div data-node-key="used:${escapeHtml(u.uid)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(EXPEDITION_EQUIPMENT[u.itemId]?.name || u.itemId)} ${u.inUse ? '[探险中]' : ''}</span><span class="cn-kv-v cn-num">耐久 ${u.durability}/${u.maxDurability}</span></div>
          `).join('')}
        </div>
      ` : ''}
      <div class="cn-card-title">布品养护</div>
      ${cares.length === 0 ? '<div class="cn-muted">暂未解锁</div>' : `
        <div class="cn-list">
          ${cares.map((cc) => {
            const ingHtml = renderIngredientLinks(state, cc.ingredients);
            const can = cc.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
            const avail = getAvailableInventory(state, cc.id);
            return `
              <div data-node-key="cloth:${escapeHtml(cc.id)}" class="cn-row">
                <div class="cn-row-head">
                  <span class="cn-row-title">${escapeHtml(cc.name)}</span>
                  <span class="cn-row-right cn-num">可用 ${avail}</span>
                </div>
                <div class="cn-row-meta"><span>${escapeHtml(cc.desc)} · 料:</span>${ingHtml}</div>
                <div class="cn-actions">
                  <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="craft-cloth-care" data-id="${cc.id}"${can ? '' : ' disabled'}>即时制作</button>
                  <button type="button" class="cn-btn cn-btn-sm" data-act="use-cloth-care" data-id="${cc.id}"${avail <= 0 ? ' disabled' : ''}>启用 <span class="cn-action-note">${formatHoursShort(cc.durationHours)}</span></button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
      ${renderPreviewCollapsible(previewCraft, lv, uiState.procPreviewOpen, 'toggle-proc-preview', (item) => `
        <div data-node-key="craft-prev:${escapeHtml(item.id)}" class="cn-row is-locked">
          <div class="cn-row-head">
            <span class="cn-row-title">${escapeHtml(item.name)}</span>
            <span class="cn-tag">Lv.${item.unlockLevel} 解锁</span>
          </div>
          <div class="cn-row-meta">${escapeHtml(item.desc || '')}</div>
        </div>
      `)}
    `;
  }

  const hasToolCabinet = Boolean(state.furniture?.tool_cabinet?.built);
  const showTargets = Boolean(uiState.expanded.proc_targets);
  const blockedTargets = procDiag.targets.filter(t => t.status === 'blocked').length;
  const autoCollectedNotes = lines
    .map((l) => {
      const lineState = proc[l.key];
      const ac = lineState?.lastAutoCollect;
      if (!ac) return '';
      const hasDone = (lineState.tasks || []).some((t) => t.status === 'done');
      if (hasDone) return '';
      return `${l.name}：${ac.itemName} ×${ac.qty} 已被 ${ac.petName} 自动收取`;
    })
    .filter(Boolean);

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-quick-strip">
          ${renderStationHeading(state, 'processing', !hasToolCabinet && totalDone ? `加工工位 · 已完成 ${totalDone}` : '加工工位', procDiag)}
          ${hasToolCabinet ? `<button type="button" class="cn-mini-btn${totalDone > 0 ? ' is-good' : ' is-muted'}" data-act="collect-processing"${totalDone === 0 ? ' disabled' : ''}>一键收取 (${totalDone})</button>` : ''}
        </div>
        ${(state.clothCare?.beddingUntilMs > nowMs || state.clothCare?.cushionUntilMs > nowMs) ? `
          <div class="cn-muted cn-num">
            ${state.clothCare.beddingUntilMs > nowMs ? `舒眠床品 ${renderClock(state.clothCare.beddingUntilMs, nowMs, '到期')} ` : ''}
            ${state.clothCare.cushionUntilMs > nowMs ? `驻场软垫 ${renderClock(state.clothCare.cushionUntilMs, nowMs, '到期')}` : ''}
          </div>
        ` : ''}
        ${queueHtml}
        ${idleNames.length > 0 ? `<div class="cn-muted">空闲工位：${escapeHtml(idleNames.join(' · '))}</div>` : ''}
        ${autoCollectedNotes.map((lineNote) => `<div class="cn-muted">${escapeHtml(lineNote)}</div>`).join('')}
        ${procDiag.hasAnyCooking2 || procDiag.targets.length ? `<div data-node-key="proc-auto-card" class="cn-sheet">
          <div class="cn-sheet-head">
            <span>自动备料</span>
            ${procDiag.hasAnyCooking2 ? `<button type="button" class="cn-mini-btn${procDiag.enabled ? ' is-good' : ''}" data-act="toggle-proc-auto" data-val="${procDiag.enabled ? '0' : '1'}">${procDiag.enabled ? '已开启' : '已关闭'}</button>` : '<span class="cn-tag">需烹饪2级</span>'}
          </div>
          ${procDiag.enabled && procDiag.targets.length && procDiag.blockedGlobal ? `<div class="cn-muted">${escapeHtml(procDiag.blockedGlobal)}</div>` : ''}
          <button type="button" class="cn-collapse-row" data-act="toggle-expand" data-key="proc_targets" aria-expanded="${showTargets}">
            <span>常备库存线 (${procDiag.targets.length})${blockedTargets && !procDiag.blockedGlobal ? ` · ${blockedTargets}项待处理` : ''}</span>
            <span>${showTargets ? '收起' : '设置'}</span>
          </button>
          ${showTargets && !procDiag.targets.length ? '<div class="cn-muted">在加工品上点「设常备」，或从灶台同步备料。</div>' : ''}
          ${showTargets && procDiag.targets.length ? `
            <div class="cn-list">
              ${procDiag.targets.map((td) => {
                const tagCls = td.status === 'ok' ? 'cn-tag-ok' : (td.status === 'working' ? '' : 'cn-tag-warn');
                const tagTxt = td.status === 'ok' ? '充足' : (td.status === 'working' ? '补料中' : '卡住');
                return `
                  <div data-node-key="proc-target:${escapeHtml(td.good.id)}" class="cn-row">
                    <div class="cn-row-head">
                      <span class="cn-row-title">${escapeHtml(td.good.name)}${td.useQuality && td.useQuality !== 'normal' ? ` <span class="cn-tag">${td.useQuality === 'prime' ? '特料' : '精料'}</span>` : ''} <span class="cn-tag ${tagCls}">${tagTxt}</span></span>
                      <span class="cn-row-right cn-num">存 ${td.totalStock}${td.inFlight > 0 ? `+在制${td.inFlight}` : ''} / 目标 ${td.targetQty}</span>
                    </div>
                    ${td.status === 'blocked' && td.reason !== procDiag.blockedGlobal ? `<div class="cn-row-meta">${escapeHtml(td.reason)}</div>` : ''}
                    <div class="cn-actions-wrap">
                      <button type="button" class="cn-btn cn-btn-sm" data-act="set-proc-auto-target" data-id="${escapeHtml(td.good.id)}" data-delta="-2">-2</button>
                      <button type="button" class="cn-btn cn-btn-sm" data-act="set-proc-auto-target" data-id="${escapeHtml(td.good.id)}" data-delta="2"${td.targetQty >= 99 ? ' disabled' : ''}>${td.targetQty >= 99 ? '已满 99' : '+2'}</button>
                      <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="set-proc-auto-target" data-id="${escapeHtml(td.good.id)}" data-target="0">移除</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          ` : ''}
        </div>` : ''}
      </div>

      <div class="cn-col-right">
        <div class="cn-subtabs">
          <button type="button" class="cn-subtab${sub === 'standard' ? ' is-active' : ''}" data-act="set-process-subtab" data-sub="standard">标准加工</button>
          <button type="button" class="cn-subtab${sub === 'feedbait' ? ' is-active' : ''}" data-act="set-process-subtab" data-sub="feedbait">饲料与饵</button>
          <button type="button" class="cn-subtab${sub === 'craft' ? ' is-active' : ''}" data-act="set-process-subtab" data-sub="craft">织造手作</button>
        </div>
        <div class="cn-sheet">${rightBody}</div>
      </div>
    </div>
  `;
}

/* ==========================================================================
 * Page 4: 餐厅 (V3 无总道数 · 当级可做+后两级预告 · 选项折叠 · 批次身份校验)
 * ========================================================================== */
export function renderRestaurantPage(state, uiState, nowMs) {
  const rest = state.restaurant || {};
  const stoves = rest.stoves || [];
  const showcase = rest.showcase || { maxSlots: 3, salesTier: 1, slotCapacity: SHOWCASE_SLOT_CAPACITY, slots: [] };
  const prep = rest.prepCabinet || { maxItems: PREP_CABINET_CAPACITY, items: [] };
  const trend = rest.dailyTrend || {};
  const hist = rest.salesHistory || {};
  const lv = state.level || 1;
  const tierCfg = EXPANSION_COSTS.showcaseTiers[(showcase.salesTier || 1) - 1] || EXPANSION_COSTS.showcaseTiers[0];
  const nextStoveCost = stoves.length < 6 ? EXPANSION_COSTS.stoves[stoves.length] : null;
  const nextShowcaseTier = EXPANSION_COSTS.showcaseTiers[showcase.salesTier] || null;
  const hotCuisineName = CUISINES[trend.hotCuisine]?.name || '无';
  const recNames = (trend.recommendedIds || []).map((id) => RECIPES[id]?.name || id).join('、') || '无';

  const idleStoves = stoves.filter((s) => s.status === 'idle');
  const activeStove = stoves.find((s) => s.id === uiState.restStoveId) || stoves.find((s) => s.status === 'ready') || idleStoves[0] || stoves[0] || null;
  const cookTargetStove = activeStove?.status === 'idle' ? activeStove : (idleStoves[0] || null);
  const autoDiagAll = getAutomationDiagnostics(state);
  const kitchenDiag = autoDiagAll.kitchen;
  const procDiagRest = autoDiagAll.processing;

  const hasAny3Star = Object.values(rest.recipeMastery || {}).some((m) => getMasteryTier(m?.xp || 0).stars >= 3);
  const maxSelectableBatches = hasAny3Star ? 8 : 4;
  const batches = Math.max(1, Math.min(maxSelectableBatches, Number(uiState.restBatches) || 1));
  const doubleIng = Boolean(uiState.restDoubleIng);
  const ingMult = doubleIng ? 2 : 1;
  const prefQ = uiState.restQuality || 'normal';
  const cuisineFilter = uiState.restCuisine || 'all';
  const durFilter = uiState.restDuration || 'all';

  const matchesFilters = (r) => {
    if (cuisineFilter !== 'all' && r.cuisine !== cuisineFilter) return false;
    if (durFilter === 'short' && r.hours > 2) return false;
    if (durFilter === 'mid' && (r.hours < 5 || r.hours > 6)) return false;
    if (durFilter === '12h' && r.hours !== 12) return false;
    if (durFilter === '24h' && r.hours !== 24) return false;
    if (durFilter === 'feast' && r.hours < 36) return false;
    return true;
  };

  const allRecs = Object.values(RECIPES).filter(matchesFilters);
  const unlockedRecs = [];
  const previewRecs = [];
  for (const r of allRecs) {
    const u = isRecipeUnlocked(state, r);
    if (u.ok) unlockedRecs.push(r);
    else if (r.unlockLevel <= lv + 2) previewRecs.push({ r, reason: u.reason });
  }

  const canMake = (r) => {
    const count = Math.min(getMaxCookBatches(getMasteryTier(rest.recipeMastery?.[r.id]?.xp || 0)), batches);
    return r.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty * count * ingMult);
  };
  const readyCount = unlockedRecs.filter(canMake).length;
  // 本次点单期间耗尽原料的菜留在原位，直到切页或重新筛选，避免连点误开下一道菜。
  const order = new Map((uiState.restCookOrder || []).map((id, i) => [id, i]));
  const visibleRecs = uiState.expanded.rest_ready ? unlockedRecs.filter((r) => order.has(r.id) || canMake(r)) : unlockedRecs;
  visibleRecs.sort((a, b) => {
    const prev = (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size);
    if (prev) return prev;
    const aCan = canMake(a) ? 0 : 1;
    const bCan = canMake(b) ? 0 : 1;
    if (aCan !== bCan) return aCan - bCan;
    return a.unlockLevel - b.unlockLevel || a.hours - b.hours;
  });
  previewRecs.sort((a, b) => a.r.unlockLevel - b.r.unlockLevel || a.r.hours - b.r.hours);

  const stoveGridHtml = `
    <div class="cn-plot-grid${stoves.length === 1 ? ' is-single' : ' is-stove-grid'}">
      ${stoves.map((s) => {
        const isSel = activeStove && activeStove.id === s.id;
        let cls = ' is-empty';
        let tag = `<span class="cn-tag">${isSel ? '已选空灶' : '空闲'}</span>`;
        let name = '待开锅';
        let sub = '';
        let progHtml = '';

        if (s.status === 'idle' && s.autoPlan?.enabled) {
          const planRec = RECIPES[s.autoPlan.recipeId];
          const sDiag = kitchenDiag.stoveStatusById.get(s.id);
          tag = sDiag?.state === 'blocked'
            ? '<span class="cn-tag cn-tag-warn">自动待处理</span>'
            : (sDiag?.state === 'paused' ? '<span class="cn-tag">自动已停</span>' : '<span class="cn-tag cn-tag-ok">自动待锅</span>');
          name = `${planRec?.name || s.autoPlan.recipeId}${s.autoPlan.doubleIngredients ? '[浓香]' : ''} ×${s.autoPlan.batches || 1}`;
          sub = !isSel && sDiag?.state === 'blocked'
            ? escapeHtml(sDiag.reason)
            : (s.lastAutoServe ? `已被${escapeHtml(s.lastAutoServe.petName)}端出` : '');
        } else if (s.status === 'idle' && s.lastAutoServe) {
          tag = '<span class="cn-tag cn-tag-ok">已自动端</span>';
          name = `已被${s.lastAutoServe.petName}端出`;
          sub = `${escapeHtml(s.lastAutoServe.recipeName)} ×${s.lastAutoServe.servings}份`;
        } else if (s.status === 'cooking') {
          const rec = RECIPES[s.recipeId];
          const dur = Math.max(1, (s.readyAt || 0) - (s.startedAt || 0));
          const pct = clampPct(((nowMs - (s.startedAt || 0)) / dur) * 100);
          cls = '';
          tag = s.doubleIngredients ? '<span class="cn-tag cn-tag-rare">浓香烹制</span>' : '<span class="cn-tag">烹制中</span>';
          name = `${rec?.name || s.recipeId} ×${s.batches || 1}`;
          progHtml = `<div class="cn-plot-prog"><i style="width:${pct}%"></i></div>`;
          sub = renderClock(s.readyAt, nowMs, '出锅');
        } else if (s.status === 'ready') {
          const rec = RECIPES[s.recipeId];
          cls = ' is-ready';
          tag = s.doubleIngredients ? '<span class="cn-tag cn-tag-ok">浓香待端</span>' : '<span class="cn-tag cn-tag-ok">待端菜</span>';
          name = `${rec?.name || s.recipeId} ×${s.batches || 1}`;
          progHtml = '<div class="cn-plot-prog"><i style="width:100%"></i></div>';
          sub = isSel ? '' : (rest.warmerUnlocked || !s.burnAt) ? '保温中' : renderClock(s.burnAt, nowMs, '糊锅');
        } else if (s.status === 'burned') {
          const rec = RECIPES[s.recipeId];
          cls = ' is-ready';
          tag = '<span class="cn-tag cn-tag-warn">糊菜降价</span>';
          name = `${rec?.name || s.recipeId || '料理'} ×${s.batches || 1}`;
          progHtml = '<div class="cn-plot-prog"><i style="width:100%"></i></div>';
          sub = '7折出售';
        }

        return `
          <button data-node-key="stove:${s.id}" type="button" class="cn-plot-tile${cls}${isSel ? ' is-selected' : ''}" data-act="select-stove" data-stove-id="${s.id}">
            <div class="cn-plot-top">
              <span class="cn-plot-id cn-num">${s.id + 1}号灶</span>
              ${tag}
            </div>
            <div class="cn-plot-name">${escapeHtml(name)}</div>
            ${progHtml}
            ${sub ? `<div class="cn-plot-sub cn-num">${sub}</div>` : ''}
          </button>
        `;
      }).join('')}
    </div>
  `;

  const selectedStoveActionHtml = activeStove && activeStove.status === 'cooking' ? (() => {
    const rec = RECIPES[activeStove.recipeId];
    return `
      <div class="cn-sheet cn-serve-sheet">
        <div class="cn-sheet-head">
          <span class="cn-detail-title">${activeStove.id + 1}号灶 · ${escapeHtml(rec?.name || activeStove.recipeId)} ×${activeStove.batches || 1}</span>
          <button type="button" class="cn-mini-btn${uiState.cancelCookStoveId === activeStove.id ? ' is-danger' : ''}" data-act="${uiState.cancelCookStoveId === activeStove.id ? 'dismiss-cancel-cook' : 'cancel-cook'}" data-stove-id="${activeStove.id}">取消烹制</button>
        </div>
        ${uiState.cancelCookStoveId === activeStove.id ? `
          <div class="cn-row-expand">
            <div class="cn-muted">取消后清空灶台，已投入原料不退，不计进度。</div>
            <div class="cn-actions">
              <button type="button" class="cn-btn cn-btn-sm" data-act="dismiss-cancel-cook">继续烹制</button>
              <button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="cancel-cook" data-stove-id="${activeStove.id}">确认取消</button>
            </div>
          </div>
        ` : `<div class="cn-muted cn-num">预计出锅 ${renderClock(activeStove.readyAt, nowMs)}</div>`}
      </div>
    `;
  })() : (activeStove && (activeStove.status === 'ready' || activeStove.status === 'burned') ? `
    <div class="cn-sheet cn-serve-sheet">
      <div class="cn-sheet-head">
        <span>${activeStove.id + 1}号灶 · ${activeStove.status === 'ready' ? '已出锅' : '糊菜降价 (7折)'}</span>
        <small class="cn-num">${activeStove.status === 'ready' ? ((rest.warmerUnlocked || !activeStove.burnAt) ? '恒温保温中' : `糊锅 ${renderClock(activeStove.burnAt, nowMs)}`) : '品质降普通 · 仍可售卖'}</small>
      </div>
      ${activeStove.status === 'ready' ? `
        <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="serve-dish" data-stove-id="${activeStove.id}">端出 ${activeStove.id + 1}号灶「${escapeHtml(RECIPES[activeStove.recipeId]?.name || '')}」至橱窗</button>
      ` : `
        <div class="cn-actions">
          <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="serve-dish" data-stove-id="${activeStove.id}">端出糊菜 (7折降价)</button>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="clear-burned-stove" data-stove-id="${activeStove.id}">清理倒掉 (+1堆肥)</button>
        </div>
      `}
    </div>
  ` : '');

  const selectedStoveAutoHtml = activeStove ? (() => {
    const plan = activeStove.autoPlan || null;
    const planRec = plan ? RECIPES[plan.recipeId] : null;
    const sDiag = kitchenDiag.stoveStatusById.get(activeStove.id);
    if (!planRec) return '';
    const syncBatches = Math.min(16, Math.max(2, (plan.batches || 1) * (plan.doubleIngredients ? 2 : 1) * 2));
    const depChain = getRecipeStaticDependencyChain(planRec.id, syncBatches);
    const hasProcDeps = Boolean(depChain && depChain.processedDeps.length > 0);
    const cropDeps = (depChain?.rawDeps || []).filter((d) => d.isCrop);
    const statusTag = !plan.enabled || sDiag?.state === 'paused'
      ? '<span class="cn-tag">已暂停</span>'
      : (sDiag?.state === 'active'
        ? '<span class="cn-tag cn-tag-ok">运转中</span>'
        : '<span class="cn-tag cn-tag-warn">待处理</span>');
    const depsKey = `stove_deps:${activeStove.id}`;
    const showDeps = Boolean(uiState.expanded[depsKey]);
    return `
      <div data-node-key="stove-auto:${activeStove.id}" class="cn-sheet">
        <div class="cn-sheet-head">
          <span>${activeStove.id + 1}号灶 · 自动做菜计划</span>
          ${statusTag}
        </div>
        ${!plan.enabled || activeStove.status !== 'idle' ? `<div class="cn-muted">循环 ${escapeHtml(planRec.name)}${plan.doubleIngredients ? '（双倍加料）' : ''} ×${plan.batches || 1} 锅</div>` : ''}
        ${sDiag?.state === 'blocked' ? `<div class="cn-care-desc is-danger">${escapeHtml(sDiag.reason)}</div>` : ''}
        ${hasProcDeps || cropDeps.length ? `
          <button type="button" class="cn-collapse-row" data-act="toggle-expand" data-key="${depsKey}" aria-expanded="${showDeps}">
            备料详情<span>${showDeps ? '收起' : '展开'}</span>
          </button>
        ` : ''}
        ${showDeps ? `
          <div class="cn-kv-list">
            ${hasProcDeps ? `<div class="cn-kv"><span class="cn-kv-k">前置加工链</span><span class="cn-kv-v">${escapeHtml(depChain.processedDeps.map((d) => `${d.name}×${d.qtyNeeded}`).join(' → '))}</span></div>` : ''}
            ${cropDeps.length > 0 ? `<div class="cn-kv"><span class="cn-kv-k">源头作物</span><span class="cn-kv-v">${cropDeps.map((d) => renderItemSourceLink(d.itemId, d.name)).join(' · ')}</span></div>` : ''}
          </div>
        ` : ''}
        <div class="cn-actions-wrap">
          <button type="button" class="cn-btn cn-btn-sm${plan.enabled ? ' cn-btn-warn' : ' cn-btn-primary'}" data-act="set-stove-auto-plan" data-stove-id="${activeStove.id}" data-toggle-only="1" data-val="${plan.enabled ? '0' : '1'}">${plan.enabled ? '暂停自动' : '恢复自动'}</button>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="set-stove-auto-plan" data-stove-id="${activeStove.id}" data-clear="1">清空计划</button>
          ${hasProcDeps ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="sync-recipe-auto-prep" data-recipe-id="${escapeHtml(planRec.id)}" data-batches="${syncBatches}"${procDiagRest.hasAnyCooking2 ? '' : ' disabled'}>${procDiagRest.hasAnyCooking2 ? `一键同步加工备料 (备${syncBatches}锅量)` : '一键备料需烹饪2级'}</button>` : ''}
        </div>
      </div>
    `;
  })() : '';

  const kitchenPets = getActiveStationPets(state, 'kitchen');
  const flavorKnack = kitchenPets.some((p) => p.talents?.includes('flavor_knack'));
  const warmSalesMul = kitchenPets.some((p) => p.personality === 'warmhearted') ? 1.06 : 1;
  const showcaseRows = (showcase.slots || []).map((sl, idx) => {
    const rec = RECIPES[sl.recipeId];
    const isHot = rec?.cuisine === trend.hotCuisine;
    const isRec = (trend.recommendedIds || []).includes(sl.recipeId);
    const activeSlots = Math.max(1, showcase.slots.length);
    const ratePerHour = (tierCfg.ratePerHour / activeSlots) * (isHot ? 1.25 : 1) * warmSalesMul;
    const etaMs = ratePerHour > 0 ? Math.round((Math.max(0, sl.count - (sl.salesProgress || 0)) / ratePerHour) * HOUR_MS) : 0;
    const hotKey = `showcase_hot_${idx}`;
    const recKey = `showcase_rec_${idx}`;
    const hotOpen = Boolean(uiState.expanded?.[hotKey]);
    const recOpen = Boolean(uiState.expanded?.[recKey]);
    return `
      <div data-node-key="showcase:${escapeHtml(sl.recipeId)}:${escapeHtml(sl.quality)}:${idx}" class="cn-row">
        <div class="cn-row-head">
          <span class="cn-row-title">${escapeHtml(rec?.name || sl.recipeId)} [${QUALITIES[sl.quality]?.name || '普'}] ×${sl.count}${sl.doubleIngredients ? ' <span class="cn-tag cn-tag-rare">浓香</span>' : ''}${sl.burned ? ' <span class="cn-tag cn-tag-warn">糊菜降价</span>' : ''} ${isHot ? `<button type="button" class="cn-tag cn-tag-warn cn-tag-btn" data-act="toggle-expand" data-key="${hotKey}">热卖</button>` : ''} ${isRec ? `<button type="button" class="cn-tag cn-tag-rare cn-tag-btn" data-act="toggle-expand" data-key="${recKey}">推荐</button>` : ''}</span>
          <span class="cn-row-right cn-num">${fmtNum(getDishSalePrice(sl.unitPrice, isRec, isHot, flavorKnack))}金/份</span>
        </div>
        ${isRec && recOpen ? '<div class="cn-muted">今日推荐菜：单份售价 +15%</div>' : ''}
        ${isHot && hotOpen ? '<div class="cn-muted">今日热卖菜系：橱窗售卖速度 +25%</div>' : ''}
        <div class="cn-row-meta cn-num">${formatSalesRate(tierCfg.ratePerHour, activeSlots, isHot, warmSalesMul)} · 预计售罄 ${renderClock(nowMs + etaMs, nowMs)}</div>
        <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="withdraw-showcase" data-index="${idx}" data-recipe-id="${escapeHtml(sl.recipeId)}" data-quality="${escapeHtml(sl.quality)}" data-unit-price="${Number(sl.unitPrice) || 0}" data-burned="${sl.burned ? '1' : '0'}" data-double="${sl.doubleIngredients ? '1' : '0'}">撤回备餐柜</button>
      </div>
    `;
  }).join('');

  const prepUsed = (prep.items || []).reduce((s, i) => s + (i.count || 0), 0);
  const prepRows = (prep.items || []).map((it, idx) => {
    const halfGain = Math.max(1, Math.round((Number(it.unitPrice) || 0) * (Number(it.count) || 0) * 0.5));
    return `
      <div data-node-key="prep:${escapeHtml(it.recipeId)}:${escapeHtml(it.quality)}:${idx}" class="cn-row">
        <div class="cn-row-head">
          <span class="cn-row-title">${escapeHtml(RECIPES[it.recipeId]?.name || it.recipeId)} [${QUALITIES[it.quality]?.name || '普'}] ×${it.count}${it.doubleIngredients ? ' <span class="cn-tag cn-tag-rare">浓香</span>' : ''}${it.burned ? ' <span class="cn-tag cn-tag-warn">糊菜降价</span>' : ''}</span>
          <span class="cn-row-right cn-num">${fmtNum(it.unitPrice)}金/份</span>
        </div>
        <div class="cn-actions">
          <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="relist-prep" data-index="${idx}" data-recipe-id="${escapeHtml(it.recipeId)}" data-quality="${escapeHtml(it.quality)}" data-unit-price="${Number(it.unitPrice) || 0}" data-burned="${it.burned ? '1' : '0'}" data-double="${it.doubleIngredients ? '1' : '0'}">重新上架</button>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="discard-prep" data-index="${idx}" data-recipe-id="${escapeHtml(it.recipeId)}" data-quality="${escapeHtml(it.quality)}" data-unit-price="${Number(it.unitPrice) || 0}" data-burned="${it.burned ? '1' : '0'}" data-double="${it.doubleIngredients ? '1' : '0'}">半价处理 (+${fmtNum(halfGain)}金)</button>
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <button type="button" class="cn-collapse-row" data-act="toggle-rest-trend">
          <span>今日趋势 · 热卖:${escapeHtml(hotCuisineName)} · 推荐:${escapeHtml(recNames)}</span>
          <span>${uiState.restTrendOpen ? '收起' : '经营详情'}</span>
        </button>
        ${uiState.restTrendOpen ? `
          <div class="cn-sheet">
            <div class="cn-kv-list">
              <div class="cn-kv"><span class="cn-kv-k">热卖菜系（售速 +25%）</span><span class="cn-kv-v">${escapeHtml(hotCuisineName)}</span></div>
              <div class="cn-kv"><span class="cn-kv-k">今日推荐（售价 +15%）</span><span class="cn-kv-v">${escapeHtml(recNames)}</span></div>
              <div class="cn-kv"><span class="cn-kv-k">明日预告</span><span class="cn-kv-v">${escapeHtml(CUISINES[trend.tomorrowHotCuisine || trend.tomorrowCuisine]?.name || '待定')}</span></div>
              <div class="cn-kv"><span class="cn-kv-k">今日营收 / 净利</span><span class="cn-kv-v cn-num">${fmtNum(hist.todayRevenue)}金 / ${fmtNum((hist.todayRevenue || 0) - (hist.todayCost || 0))}金</span></div>
              <div class="cn-kv"><span class="cn-kv-k">售卖能力</span><span class="cn-kv-v cn-num">${formatSalesRate(tierCfg.ratePerHour)} · 单格上限 ${showcase.slotCapacity || SHOWCASE_SLOT_CAPACITY}</span></div>
            </div>
            <div class="cn-actions-wrap">
              ${nextStoveCost !== null ? `<button type="button" class="cn-btn cn-btn-sm" data-act="run-expand" data-expand-id="stove"${state.gold < nextStoveCost ? ' disabled' : ''}>加购灶台 (${fmtNum(nextStoveCost)}金)</button>` : ''}
              ${nextShowcaseTier ? `<button type="button" class="cn-btn cn-btn-sm" data-act="run-expand" data-expand-id="showcase"${state.gold < nextShowcaseTier.cost ? ' disabled' : ''}>升橱窗 (${fmtNum(nextShowcaseTier.cost)}金)</button>` : ''}
            </div>
          </div>
        ` : ''}

        ${rest.warmerUnlocked
          ? '<div class="cn-quick-strip"><span class="cn-strip-label">恒温保温灶具 <span class="cn-tag cn-tag-ok">永久防糊</span></span><small class="cn-muted">出锅自动保温</small></div>'
          : `<div class="cn-quick-strip"><span class="cn-strip-label">${escapeHtml(STOVE_WARMER_UNLOCK.name)} · 永久防糊</span><button type="button" class="cn-mini-btn${(lv >= STOVE_WARMER_UNLOCK.unlockLevel && state.gold >= STOVE_WARMER_UNLOCK.cost) ? ' is-gold' : ''}" data-act="unlock-stove-warmer"${(lv < STOVE_WARMER_UNLOCK.unlockLevel || state.gold < STOVE_WARMER_UNLOCK.cost) ? ' disabled' : ''}>${lv < STOVE_WARMER_UNLOCK.unlockLevel ? `需 Lv.${STOVE_WARMER_UNLOCK.unlockLevel} (${fmtNum(STOVE_WARMER_UNLOCK.cost)}金)` : `解锁 (${fmtNum(STOVE_WARMER_UNLOCK.cost)}金)`}</button></div>`}

        ${kitchenDiag.hasAnyCooking3 ? `
          <div class="cn-quick-strip">
            <span class="cn-strip-label">自动做菜</span>
            <button type="button" class="cn-mini-btn${kitchenDiag.enabled ? ' is-good' : ''}" data-act="toggle-rest-auto" data-val="${kitchenDiag.enabled ? '0' : '1'}">${kitchenDiag.enabled ? '已开启' : '已关闭'}</button>
          </div>
        ` : ''}

        ${stoveGridHtml}
        ${selectedStoveActionHtml}
        ${selectedStoveAutoHtml}

        ${(showcase.slots || []).length > 0 ? `
          <div class="cn-sheet">
            <div class="cn-sheet-head"><span>在售橱窗</span><small class="cn-num">${showcase.slots.length}/${showcase.maxSlots} 格</small></div>
            <div class="cn-list">${showcaseRows}</div>
          </div>
        ` : '<div class="cn-muted">橱窗暂无菜品，出锅端菜后自动静默售卖。</div>'}

        ${(prep.items || []).length > 0 ? `
          <div class="cn-sheet">
            <div class="cn-sheet-head"><span>备餐柜</span><small class="cn-num">${prepUsed}/${prep.maxItems} 份</small></div>
            <div class="cn-list">${prepRows}</div>
          </div>
        ` : ''}
      </div>

      <div class="cn-col-right">
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            ${renderStationHeading(state, 'kitchen', '点单开锅', kitchenDiag)}
            <small>${cookTargetStove ? `目标: ${cookTargetStove.id + 1}号灶` : '暂无空灶'}</small>
          </div>
          <button type="button" class="cn-collapse-row" data-act="toggle-expand" data-key="rest_star_guide">
            <span>菜谱升星说明</span>
            <span>${uiState.expanded?.rest_star_guide ? '收起' : '查看'}</span>
          </button>
          ${uiState.expanded?.rest_star_guide ? `
            <div class="cn-cert-ref">
              <div class="cn-muted">反复做菜涨熟练度升星（单锅基础时长 20m~40m +1、1h40m~2h +2、4h +4、8h +8、12h +12、16h +14）：</div>
              <div class="cn-cert-ref-steps">
                ${RECIPE_MASTERY_TIERS.map((t) => `<span class="cn-cert-ref-step">${t.stars}★ (${t.minXp}点)：${escapeHtml(MASTERY_STAR_BONUS[t.stars] || '')}</span>`).join('')}
              </div>
            </div>
          ` : ''}

          <div class="cn-chip-grid-2">
            <button type="button" class="cn-chip${uiState.expanded.rest_ready ? ' is-active' : ''}" data-act="toggle-expand" data-key="rest_ready" aria-pressed="${Boolean(uiState.expanded.rest_ready)}">只看可做 (${readyCount})</button>
            <button type="button" class="cn-chip${uiState.restOptionsOpen ? ' is-active' : ''}" data-act="toggle-rest-options">${uiState.restOptionsOpen ? '收起选项' : '更多选项'}</button>
          </div>
          <div class="cn-rest-quick-grid">
            <button type="button" class="cn-chip${batches > 1 ? ' is-active' : ''}" data-act="cycle-rest-batches" data-max="${maxSelectableBatches}">连做 ${batches} 锅 · 点切换</button>
            <button type="button" class="cn-chip${doubleIng ? ' is-active' : ''}" data-act="toggle-rest-double-ing" aria-pressed="${doubleIng}">双倍加料：${doubleIng ? '开 · 料×2' : '关'}</button>
          </div>
          <div class="cn-chips cn-chip-grid-3">
            <button type="button" class="cn-chip${cuisineFilter === 'all' ? ' is-active' : ''}" data-act="set-rest-cuisine" data-cuisine="all">全菜系</button>
            ${Object.values(CUISINES).map((c) => `
              <button type="button" class="cn-chip${cuisineFilter === c.id ? ' is-active' : ''}" data-act="set-rest-cuisine" data-cuisine="${c.id}">${escapeHtml(c.name)}</button>
            `).join('')}
          </div>

          ${uiState.restOptionsOpen ? `
            <div class="cn-row-expand">
              <div class="cn-chips cn-chip-grid-3">
                ${[
                  ['all', '全部时长'],
                  ['short', '40m内'],
                  ['mid', '1h40m–2h'],
                  ['12h', '4h'],
                  ['24h', '8h'],
                  ['feast', '宴席'],
                ].map(([k, lbl]) => `
                  <button type="button" class="cn-chip${durFilter === k ? ' is-active' : ''}" data-act="set-rest-dur" data-dur="${k}">${lbl}</button>
                `).join('')}
              </div>
              <div class="cn-chips cn-chip-grid-3">
                ${['normal', 'fine', 'prime'].map((q) => `
                  <button type="button" class="cn-chip${prefQ === q ? ' is-active' : ''}" data-act="set-rest-quality" data-quality="${q}">优先${QUALITIES[q].name}料</button>
                `).join('')}
              </div>
              <div class="cn-chips cn-chip-grid-4">
                ${(hasAny3Star ? [1, 2, 4, 8] : [1, 2, 3, 4]).map((b) => `
                  <button type="button" class="cn-chip${batches === b ? ' is-active' : ''}" data-act="set-rest-batches" data-batches="${b}">连做 ${b} 锅</button>
                `).join('')}
              </div>
              <label class="cn-toggle-row">
                <span>双倍加料（耗时不变 · 清料 ×2 · 提精品率）</span>
                <input type="checkbox" data-input="rest-double-ing" data-field-key="rest-double-ing"${doubleIng ? ' checked' : ''} />
              </label>
              <label class="cn-toggle-row">
                <span>开锅时优先预留橱窗位</span>
                <input type="checkbox" data-input="rest-reserve" data-field-key="rest-reserve"${uiState.restReserveShowcase ? ' checked' : ''} />
              </label>
            </div>
          ` : ''}

          <div class="cn-list">
            ${visibleRecs.length === 0 ? '<div class="cn-empty">当前筛选下没有菜谱，换个分类或取消筛选。</div>' : visibleRecs.map((r) => {
              const mast = rest.recipeMastery?.[r.id] || { xp: 0, nameplateBought: false };
              const mTier = getMasteryTier(mast.xp);
              const nextTier = RECIPE_MASTERY_TIERS.find((t) => t.stars === mTier.stars + 1) || null;
              const xpPerBatch = getMasteryXpForHours(r.hours);
              const effBatches = Math.min(getMaxCookBatches(mTier), batches);
              const effIngMult = effBatches * ingMult;
              const cookDurLabel = formatHoursShort(getCookingDurationMs(state, r, effBatches) / HOUR_MS);
              const canCook = r.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty * effIngMult);
              const outQty = getBatchOutputForHours(r.hours) * effBatches;
              const isHot = r.cuisine === trend.hotCuisine;
              const isRec = (trend.recommendedIds || []).includes(r.id);
              const prefOrder = prefQ === 'prime'
                ? ['prime', 'fine', 'normal']
                : (prefQ === 'fine' ? ['fine', 'normal', 'prime'] : ['normal', 'fine', 'prime']);
              let totalWeight = 0;
              let totalIngs = 0;
              let ingSellValue = 0;
              for (const ing of r.ingredients) {
                const need = ing.qty * effIngMult;
                const stack = state.inventory?.[ing.id] || { normal: 0, fine: 0, prime: 0 };
                let remain = Math.min(need, getAvailableInventory(state, ing.id));
                let taken = 0;
                for (const qual of prefOrder) {
                  if (remain <= 0) break;
                  const take = Math.min(remain, Number(stack[qual]) || 0);
                  if (take > 0) {
                    totalWeight += take * (QUALITIES[qual]?.weight || 0);
                    ingSellValue += take * getItemSellUnitPrice(ing.id, qual);
                    taken += take;
                    remain -= take;
                  }
                }
                if (taken < need) {
                  ingSellValue += (need - taken) * getItemSellUnitPrice(ing.id, 'normal');
                }
                totalIngs += need;
              }
              const previewAvgWeight = totalIngs > 0 ? totalWeight / totalIngs : 0;
              const est = estimateCookQualityOutcome(r.id, mast.xp, previewAvgWeight, {
                flameSense: kitchenPets.some((p) => (p.talents || []).includes('flame_sense')),
                careful: kitchenPets.some((p) => p.personality === 'careful'),
                doubleIngredients: doubleIng,
              });
              const unitSalePrice = getDishSalePrice(
                previewAvgWeight > 0 ? est.expectedUnitPrice : est.normalPrice,
                isRec,
                isHot,
                flavorKnack,
              );
              const potRevenue = unitSalePrice * outQty;
              const potProfit = potRevenue - ingSellValue;
              const profitLabel = potProfit >= 0 ? `赚${fmtNum(potProfit)}金` : `亏${fmtNum(-potProfit)}金`;
              const ingHtml = renderIngredientLinks(state, r.ingredients, { mult: effIngMult, style: 'slash', sep: ' · ' });
              const starKey = `recipe_star:${r.id}`;
              const starOpen = Boolean(uiState.expanded?.[starKey]);
              const masteryLine = nextTier
                ? `熟练 ${mast.xp}/${nextTier.minXp}（每锅+${xpPerBatch} · 升${nextTier.stars}★ ${MASTERY_STAR_BONUS[nextTier.stars]}）`
                : '5★ 满熟练 · 售价 +8% · 精品率 +8%';

              return `
                <div data-node-key="recipe:${escapeHtml(r.id)}" class="cn-row${canCook ? ' is-ready' : ''}">
                  <div class="cn-row-head">
                    <span class="cn-row-title">
                      ${escapeHtml(r.name)}
                      <span class="cn-tag cn-num">${escapeHtml(cookDurLabel)}</span>
                      <button type="button" class="cn-tag cn-tag-rare cn-tag-btn cn-num" data-act="toggle-expand" data-key="${escapeHtml(starKey)}">${mTier.stars}★${nextTier ? ` ${mast.xp}/${nextTier.minXp}` : ''}</button>
                      ${isHot ? '<span class="cn-tag cn-tag-warn">热</span>' : ''}
                      ${isRec ? '<span class="cn-tag cn-tag-rare">推</span>' : ''}
                    </span>
                    <span class="cn-row-right cn-num">共${fmtNum(potRevenue)}金</span>
                  </div>
                  <div class="cn-row-meta cn-num">
                    <span>产${outQty}份 · ${fmtNum(unitSalePrice)}金/份 · 料${fmtNum(ingSellValue)}金 · <strong class="${potProfit >= 0 ? 'cn-profit-ok' : 'cn-profit-loss'}">${profitLabel}</strong></span>
                  </div>
                  <div class="cn-row-meta cn-num">
                    ${ingHtml}
                    ${canCook || starOpen || uiState.restOptionsOpen ? `<span>成菜: 普${100 - Math.round(est.fineProb * 100) - Math.round(est.primeProb * 100)}%/精${Math.round(est.fineProb * 100)}%/特${Math.round(est.primeProb * 100)}%</span>` : ''}
                  </div>
                  ${starOpen ? `
                    <div class="cn-cert-ref">
                      <div class="cn-row-meta cn-num">${escapeHtml(masteryLine)}</div>
                      <div class="cn-cert-ref-steps">
                        ${RECIPE_MASTERY_TIERS.map((t) => `<span class="cn-cert-ref-step${mTier.stars >= t.stars ? ' is-owned' : ''}">${mTier.stars >= t.stars ? '✓ ' : ''}${t.stars}★(${t.minXp}点) ${escapeHtml(MASTERY_STAR_BONUS[t.stars] || '')}</span>`).join('')}
                      </div>
                    </div>
                  ` : ''}
                  <div class="cn-actions-wrap">
                    <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="cook-dish" data-recipe-id="${r.id}"${(!canCook || !cookTargetStove) ? ' disabled' : ''}>${!cookTargetStove ? '暂无空灶' : (canCook ? `${doubleIng ? '浓香开锅' : '开锅'} (${effBatches}锅)` : '原料不足')}</button>
                    ${kitchenDiag.hasAnyCooking3 && activeStove ? `<button type="button" class="cn-btn cn-btn-sm${activeStove.autoPlan?.enabled && activeStove.autoPlan?.recipeId === r.id ? ' cn-btn-warn' : ''}" data-act="set-stove-auto-plan" data-stove-id="${activeStove.id}" data-recipe-id="${r.id}" data-batches="${effBatches}">${activeStove.autoPlan?.enabled && activeStove.autoPlan?.recipeId === r.id ? `${activeStove.id + 1}号灶自动中` : `设为${activeStove.id + 1}号灶自动`}</button>` : ''}
                    ${mTier.stars >= 5 && !mast.nameplateBought ? (() => {
                      const npCost = r.feast ? 8000 : (r.hours >= 24 ? 6000 : 4000);
                      return `<button type="button" class="cn-btn cn-btn-sm" data-act="buy-nameplate" data-recipe-id="${r.id}"${(state.gold || 0) < npCost ? ' disabled' : ''}>5★铭牌 (${fmtNum(npCost)}金)</button>`;
                    })() : ''}
                  </div>
                </div>
              `;
            }).join('')}
          </div>

          ${previewRecs.length > 0 ? `
            <button type="button" class="cn-collapse-row" data-act="toggle-rest-preview">
              <span>Lv.${lv + 1}~${lv + 2} 菜谱预告 (${previewRecs.length} 道 · 更多看图鉴)</span>
              <span>${uiState.restPreviewOpen ? '收起' : '展开'}</span>
            </button>
            ${uiState.restPreviewOpen ? `
              <div class="cn-list">
                ${previewRecs.map(({ r, reason }) => `
                  <div data-node-key="recipe-prev:${escapeHtml(r.id)}" class="cn-row is-locked">
                    <div class="cn-row-head">
                      <span class="cn-row-title">${escapeHtml(r.name)} <span class="cn-tag cn-num">${escapeHtml(formatHoursShort(getCookingDurationMs(state, r, 1) / HOUR_MS))}</span></span>
                      <span class="cn-tag">${escapeHtml(reason || `Lv.${r.unlockLevel}`)}</span>
                    </div>
                    <div class="cn-row-meta">${renderIngredientLinks(state, r.ingredients, { style: 'plain', sep: ' · ' })}</div>
                  </div>
                `).join('')}
              </div>
            ` : ''}
          ` : ''}
        </div>
      </div>
    </div>
  `;
}
