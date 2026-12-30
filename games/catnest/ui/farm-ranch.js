const query = new URL(import.meta.url).search;
const {
  PLOT_BUG_GROWTH_RATE, getStationSpeedBonusPct, getBatchOutputForHours, formatHoursShort, CROPS, FERTILIZERS,
  ANIMALS, ANIMAL_DIET_ITEMS, ANIMAL_GROWTH_ITEMS, INSECT_BOX_LEVELS, FEED_TROUGH_LEVELS,
  POND_POOLS, POND_CLEAN_COST, AQUATICS, BAITS, POND_EVENTS, FEED_AND_BAIT_RECIPES, EXPANSION_COSTS,
  ANIMAL_PERSONALITIES, ANIMAL_STAGES, ANIMAL_AGED_OUT, ITEMS,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const {
  formatClockTime, getTotalInventory, getAvailableInventory, getAnimalJuvenileRemainMs, getAnimalLifePercent,
  getStationedFarmAssignments, getInsectBoxStatus, getEffectiveFeedHours, getStationedRanchPets, getStationedPondPets,
  getFarmAutoConfig, getAutomationDiagnostics, isPondDirty, pondWaterPercent, canUsePondPurifier, pondWaterFactor, pondWaterLeftMs,
} = await import(new URL(`../engine.js${query}`, import.meta.url).href);
const {
  HOUR_MS, fmtDuration, escapeHtml, clampPct, fmtNum, hasFarmingMasterPet, hasActiveStationedFarmerMaster,
  renderIngredientLinks, getRanchBadgeBreakdown, renderStatBars,
} = await import(new URL(`./shared.js${query}`, import.meta.url).href);

/* ==========================================================================
 * Page 1: 菜园 (V3 点选不误触 · 三行固定照料 · 无大师证不露自动续种 · 满地无表单)
 * ========================================================================== */
function renderPlotManagerNote(plot, managedByPlotId, hasActiveFarmHelpers) {
  if (!hasActiveFarmHelpers) return '';
  const keeper = managedByPlotId.get(plot.id);
  if (keeper) {
    const cert = keeper.certs?.farming || 1;
    const duties = cert >= 4
      ? '自动浇水/施肥除虫/按计划收种'
      : (cert >= 3 ? '自动浇水/施肥除虫/自动收菜' : (cert >= 2 ? '自动浇水/施肥除虫' : '自动浇水'));
    return `<div class="cn-kv"><span class="cn-kv-k">驻场托管</span><span class="cn-kv-v is-ok">${escapeHtml(keeper.name)} 照看中（${duties}）</span></div>`;
  }
  return '<div class="cn-kv"><span class="cn-kv-k">驻场托管</span><span class="cn-kv-v is-warn">超出管地上限，需手动浇水（农1/2管2块、农3管4块、农4管6块，可升证或增派小宠）</span></div>';
}

function renderPlotAutoPlanBlock(state, uiState, plot, canAutoRepeat, plotDiag, unlockedCrops) {
  if (!canAutoRepeat || !plot) return '';
  const plan = plot.autoPlan || null;
  const planCrop = plan ? CROPS[plan.cropId] : null;
  const planFert = plan?.fertilizerId ? FERTILIZERS[plan.fertilizerId] : null;
  const editorOpen = Boolean(uiState.expanded?.farm_plan_editor);
  const planCropChoice = CROPS[uiState.farmCropId] && unlockedCrops.some((c) => c.id === uiState.farmCropId)
    ? CROPS[uiState.farmCropId]
    : (planCrop || unlockedCrops[0] || CROPS.wheat);
  const planHours = planCropChoice.batches.includes(Number(uiState.farmBatchHours))
    ? Number(uiState.farmBatchHours)
    : planCropChoice.batches[0];
  const antiBugAvail = getAvailableInventory(state, 'anti_bug_powder');

  const statusTag = !plan
    ? '<span class="cn-tag">未设置</span>'
    : (!plan.enabled
      ? '<span class="cn-tag">已暂停</span>'
      : (plotDiag?.state === 'active'
        ? '<span class="cn-tag cn-tag-ok">运转中</span>'
        : '<span class="cn-tag cn-tag-warn">待处理</span>'));

  const summary = planCrop
    ? `${planCrop.name} (${plan.batchHours}h)${planFert ? ` · ${planFert.name}` : ''}${plan.antiBug ? ' · 杀虫剂' : ''}`
    : (plot.autoRepeat && plot.cropId ? `旧版续种：${CROPS[plot.cropId]?.name || plot.cropId} (${plot.batchHours}h)` : '未设自动播种计划');

  return `
    <div class="cn-care-row">
      <div class="cn-care-info">
        <span class="cn-care-label">自动播种</span>
        <span class="cn-care-desc${plotDiag?.state === 'blocked' ? ' is-danger' : (plotDiag?.state === 'active' ? ' is-ok' : '')}">
          ${escapeHtml(summary)} ${statusTag}
          ${plan?.enabled && plotDiag?.reason ? `<br><small>${escapeHtml(plotDiag.reason)}</small>` : ''}
        </span>
      </div>
      <div class="cn-strip-btns">
        ${plan ? `<button type="button" class="cn-btn cn-btn-sm${plan.enabled ? ' cn-btn-warn' : ' cn-btn-primary'}" data-act="toggle-plot-auto-plan" data-plot-id="${plot.id}" data-val="${plan.enabled ? '0' : '1'}">${plan.enabled ? '暂停' : '开启'}</button>` : ''}
        <button type="button" class="cn-btn cn-btn-sm" data-act="toggle-plot-plan-editor" data-plot-id="${plot.id}">${editorOpen ? '收起' : (plan ? '改计划' : '设计划')}</button>
        ${(plan || plot.autoRepeat) ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="clear-plot-auto-plan" data-plot-id="${plot.id}">${plan ? '清空' : '关闭旧续种'}</button>` : ''}
      </div>
    </div>
    ${editorOpen ? `
      <div class="cn-row-expand">
        <div class="cn-muted">设定 #${plot.id + 1} 地块每次成熟后的自动播种目标（农艺大师驻场生效，没库存肥料/杀虫剂时会自动跳过辅料继续播种）：</div>
        <div class="cn-chips">
          ${unlockedCrops.map((c) => `
            <button type="button" class="cn-chip${c.id === planCropChoice.id ? ' is-active' : ''}" data-act="select-farm-crop" data-crop-id="${escapeHtml(c.id)}">${escapeHtml(c.name)} (${getAvailableInventory(state, `seed_${c.id}`)})</button>
          `).join('')}
        </div>
        <div class="cn-chips">
          ${planCropChoice.batches.map((h) => `
            <button type="button" class="cn-chip${planHours === h ? ' is-active' : ''}" data-act="set-farm-batch" data-hours="${h}">${h}h (产${getBatchOutputForHours(h)})</button>
          `).join('')}
        </div>
        <div class="cn-chips">
          <button type="button" class="cn-chip${!uiState.farmFertId ? ' is-active' : ''}" data-act="select-farm-fert" data-fert-id="">不施肥</button>
          ${Object.values(FERTILIZERS).filter((f) => f.unlockLevel <= state.level).map((f) => `
            <button type="button" class="cn-chip${uiState.farmFertId === f.id ? ' is-active' : ''}" data-act="select-farm-fert" data-fert-id="${f.id}">${escapeHtml(f.name)} (${getAvailableInventory(state, f.id)})</button>
          `).join('')}
        </div>
        <label class="cn-toggle-row">
          <span>自动喷库存杀虫剂 (可用 ${antiBugAvail})</span>
          <input type="checkbox" data-input="farm-antibug" data-field-key="farm-antibug"${uiState.farmAntiBug ? ' checked' : ''} />
        </label>
        <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="save-plot-auto-plan" data-plot-id="${plot.id}" data-crop-id="${escapeHtml(planCropChoice.id)}" data-hours="${planHours}">保存并开启 #${plot.id + 1} 自动播种</button>
      </div>
    ` : ''}
  `;
}

function renderPlotActionCard(state, uiState, plot, nowMs, canAutoRepeat, hasStationedMaster, managedByPlotId, hasActiveFarmHelpers, plotDiag, unlockedCrops) {
  if (!plot) return '';

  if (plot.status === 'growing') {
    const crop = CROPS[plot.cropId];
    const totalMs = Math.max(1, (plot.batchHours || 1) * HOUR_MS);
    const pct = clampPct(((plot.grownMs || 0) / totalMs) * 100);
    const rawRemMs = Math.max(0, totalMs - (plot.grownMs || 0));
    const farmSpeed = 1 + getStationSpeedBonusPct(state, 'farm') / 100;
    const growthRate = (plot.hasBug ? PLOT_BUG_GROWTH_RATE : 1) * farmSpeed;
    const remMs = Math.ceil(rawRemMs / growthRate);
    const isDry = plot.waterLevel <= 0;
    const fert = plot.fertilizerId ? FERTILIZERS[plot.fertilizerId] : null;
    const availFerts = Object.values(FERTILIZERS).filter((f) => f.unlockLevel <= state.level);
    const antiBugAvail = getAvailableInventory(state, 'anti_bug_powder');

    return `
      <div data-node-key="plot-care:${plot.id}" class="cn-sheet">
        <div class="cn-sheet-head">
          <span>#${plot.id + 1} ${escapeHtml(crop?.name || plot.cropId)} · 生长中 (${plot.batchHours}h)</span>
          <small class="cn-num">${isDry ? '缺水停长' : `预计 ${escapeHtml(formatClockTime(nowMs + remMs, nowMs))} 熟${plot.hasBug ? '（生虫减速）' : ''}`}</small>
        </div>
        <div class="cn-plot-prog"><i style="width:${pct}%"></i></div>
        ${renderPlotManagerNote(plot, managedByPlotId, hasActiveFarmHelpers)}
        <div class="cn-care-rows">
          <div class="cn-care-row">
            <div class="cn-care-info">
              <span class="cn-care-label">水分</span>
              <span class="cn-care-desc${isDry ? ' is-danger' : ''}">${isDry ? (plot.grownMs <= 0 ? '待浇水开始生长' : '缺水停长') : `下次需水 ${escapeHtml(formatClockTime(plot.nextWaterDryAt, nowMs))}`}</span>
            </div>
            ${isDry
              ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="water-plot" data-plot-id="${plot.id}">浇水</button>`
              : '<span class="cn-tag cn-tag-ok">已浇</span>'}
          </div>
          <div class="cn-care-row">
            <div class="cn-care-info">
              <span class="cn-care-label">虫害</span>
              <span class="cn-care-desc${plot.hasBug ? ' is-danger' : (plot.antiBug ? ' is-ok' : '')}">${plot.hasBug ? '生虫（生长 -25% · 减产 20%，除虫得活虫）' : (plot.antiBug ? '已喷杀虫剂，本批不会再长虫' : '无虫（未喷杀虫剂，途中可能生虫）')}</span>
            </div>
            ${plot.antiBug
              ? '<span class="cn-tag cn-tag-ok">已防虫</span>'
              : (plot.hasBug
                ? `<div class="cn-strip-btns"><button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="debug-plot" data-plot-id="${plot.id}">除虫</button>${antiBugAvail > 0 ? `<button type="button" class="cn-btn cn-btn-sm" data-act="spray-plot" data-plot-id="${plot.id}">喷杀虫剂 (${antiBugAvail})</button>` : ''}</div>`
                : (antiBugAvail > 0
                  ? `<button type="button" class="cn-btn cn-btn-sm" data-act="spray-plot" data-plot-id="${plot.id}">喷杀虫剂 (${antiBugAvail})</button>`
                  : '<button type="button" class="cn-mini-btn" data-act="switch-tab" data-tab="shop" data-shop-cat="tool">买杀虫剂</button>'))}
          </div>
          <div class="cn-care-row">
            <div class="cn-care-info">
              <span class="cn-care-label">肥料</span>
              <span class="cn-care-desc${fert ? ' is-ok' : ''}">${fert ? escapeHtml(fert.name) : '未施肥'}</span>
            </div>
            ${fert
              ? '<span class="cn-tag cn-tag-ok">已施肥</span>'
              : `<button type="button" class="cn-btn cn-btn-sm" data-act="toggle-farm-top-fert">${uiState.farmTopFertPickerOpen ? '收起' : '追肥'}</button>`}
          </div>
        </div>
        ${(!fert && uiState.farmTopFertPickerOpen) ? `
          <div class="cn-row-expand">
            <div class="cn-chips">
              ${availFerts.map((f) => {
                const cnt = getAvailableInventory(state, f.id);
                return `<button type="button" class="cn-chip" data-act="fertilize-plot" data-plot-id="${plot.id}" data-fert-id="${f.id}"${cnt <= 0 ? ' disabled' : ''}>${escapeHtml(f.name)} (${cnt})</button>`;
              }).join('')}
            </div>
          </div>
        ` : ''}
        ${renderPlotAutoPlanBlock(state, uiState, plot, canAutoRepeat, plotDiag, unlockedCrops)}
      </div>
    `;
  }

  if (plot.status === 'mature') {
    const crop = CROPS[plot.cropId];
    const fert = plot.fertilizerId ? FERTILIZERS[plot.fertilizerId] : null;
    let estQty = getBatchOutputForHours(plot.batchHours);
    if (fert?.yieldBonus) estQty = Math.round(estQty * (1 + fert.yieldBonus));
    if (plot.hasBug) estQty = Math.max(1, Math.round(estQty * 0.8));
    const seedAvail = getAvailableInventory(state, `seed_${plot.cropId}`);

    return `
      <div data-node-key="plot-care:${plot.id}" class="cn-sheet">
        <div class="cn-sheet-head">
          <span>#${plot.id + 1} ${escapeHtml(crop?.name || plot.cropId)} · 已成熟</span>
          <small class="cn-num">枯萎 ${escapeHtml(formatClockTime(plot.witherAt, nowMs))}</small>
        </div>
        <div class="cn-kv-list">
          <div class="cn-kv"><span class="cn-kv-k">预计收获</span><span class="cn-kv-v cn-num">${escapeHtml(crop?.name || '')} ×${estQty}${fert ? `（${escapeHtml(fert.name)}）` : ''}</span></div>
          ${plot.hasBug ? '<div class="cn-kv"><span class="cn-kv-k">虫害减产</span><span class="cn-kv-v is-danger">生长期间生虫未除，已直接减产 20%</span></div>' : ''}
        </div>
        <div class="cn-actions-wrap">
          <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="harvest-plot" data-plot-id="${plot.id}">收获 #${plot.id + 1}</button>
          ${state.furniture?.tool_cabinet?.built ? `<button type="button" class="cn-btn cn-btn-sm" data-act="harvest-plot" data-plot-id="${plot.id}" data-replant="1"${seedAvail <= 0 ? ' disabled' : ''}>收后再种一次</button>` : ''}
        </div>
        ${renderPlotAutoPlanBlock(state, uiState, plot, canAutoRepeat, plotDiag, unlockedCrops)}
      </div>
    `;
  }

  if (plot.status === 'withered') {
    return `
      <div data-node-key="plot-care:${plot.id}" class="cn-sheet">
        <div class="cn-sheet-head">
          <span>#${plot.id + 1} 已枯萎</span>
          <small>回收基础堆肥 ×1</small>
        </div>
        <button type="button" class="cn-btn cn-btn-lg cn-btn-warn" data-act="clear-withered-plot" data-plot-id="${plot.id}">清理枯萎地块</button>
      </div>
    `;
  }

  return '';
}

export function renderFarmPage(state, uiState, nowMs) {
  const plots = state.plots || [];
  const activeStationPets = (state.pets || []).filter((p) => p.status === 'station' && !p.sick && p.stamina > 5);
  const farmAssignments = getStationedFarmAssignments(state, activeStationPets);
  const managedByPlotId = new Map();
  for (const { pet, plots: assignedPlots } of farmAssignments) {
    for (const p of assignedPlots) managedByPlotId.set(p.id, pet);
  }
  const hasActiveFarmHelpers = farmAssignments.length > 0;
  const managedPlotCount = managedByPlotId.size;
  const canAutoRepeat = hasFarmingMasterPet(state);
  const hasStationedMaster = hasActiveStationedFarmerMaster(state);
  const farmDiag = getAutomationDiagnostics(state).farm;
  const farmAutoCfg = getFarmAutoConfig(state);
  const matureCount = plots.filter((p) => p && p.status === 'mature').length;
  const dryCount = plots.filter((p) => p && p.status === 'growing' && p.waterLevel <= 0).length;
  const bugCount = plots.filter((p) => p && p.status === 'growing' && p.hasBug).length;
  const needCarePlotCount = plots.filter(
    (p) => p && (p.status === 'withered' || (p.status === 'growing' && (p.hasBug || p.waterLevel <= 0))),
  ).length;
  const emptyPlots = plots.filter((p) => p && p.status === 'empty');

  const farmFilter = uiState.farmFilter || 'all';
  const filteredPlots = plots.filter((p) => {
    if (!p) return false;
    if (farmFilter === 'mature') return p.status === 'mature';
    if (farmFilter === 'care') return p.status === 'withered' || (p.status === 'growing' && (p.hasBug || p.waterLevel <= 0));
    if (farmFilter === 'empty') return p.status === 'empty';
    return true;
  });

  const selectedPlot = filteredPlots.find((p) => p.id === uiState.farmPlotId) || filteredPlots[0] || null;
  const nextPlotCost = EXPANSION_COSTS.plots[plots.length] ?? null;

  const unlockedCrops = Object.values(CROPS)
    .filter((c) => {
      if (c.unlockLevel > state.level) return false;
      if (c.rare && c.id !== uiState.farmRepeatCropId && !state.expeditions?.permanentDiscoveries?.crops?.includes(c.id) && getTotalInventory(state, `seed_${c.id}`) <= 0) return false;
      return true;
    })
    .sort((a, b) => {
      if (a.unlockLevel !== b.unlockLevel) return a.unlockLevel - b.unlockLevel;
      const pa = Number(ITEMS[`seed_${a.id}`]?.buyPrice ?? a.seedPrice) || 0;
      const pb = Number(ITEMS[`seed_${b.id}`]?.buyPrice ?? b.seedPrice) || 0;
      return pa - pb;
    });
  const stockedCrops = unlockedCrops.filter((c) => getAvailableInventory(state, `seed_${c.id}`) > 0);
  // 连种时用完的种子留在原位，避免下一次点击误种其他作物。
  const plantingChoices = uiState.farmRepeatCropId
    ? unlockedCrops.filter((c) => c.id === uiState.farmRepeatCropId || stockedCrops.includes(c))
    : stockedCrops;
  const shownCrops = uiState.farmAllCropsOpen
    ? unlockedCrops
    : (plantingChoices.length > 0 ? plantingChoices : unlockedCrops.slice(0, 6));

  const selectedCrop = CROPS[uiState.farmCropId] && shownCrops.some((c) => c.id === uiState.farmCropId)
    ? CROPS[uiState.farmCropId]
    : (stockedCrops[0] || unlockedCrops[0] || CROPS.wheat);
  const farmSpeedPct = getStationSpeedBonusPct(state, 'farm');
  const batchHours = selectedCrop.batches.includes(Number(uiState.farmBatchHours))
    ? Number(uiState.farmBatchHours)
    : selectedCrop.batches[0];
  const seedStock = getAvailableInventory(state, `seed_${selectedCrop.id}`);
  const fertObj = uiState.farmFertId && FERTILIZERS[uiState.farmFertId] ? FERTILIZERS[uiState.farmFertId] : null;
  const fertAvail = fertObj ? getAvailableInventory(state, fertObj.id) : 0;
  const antiBugAvail = getAvailableInventory(state, 'anti_bug_powder');
  const plantableCount = Math.min(emptyPlots.length, seedStock);

  const extras = [
    fertObj && (fertAvail ? fertObj.name : '肥料已用完'),
    uiState.farmAntiBug && (antiBugAvail ? '杀虫剂' : '杀虫剂已用完'),
    canAutoRepeat && uiState.farmAutoRepeat && '续种',
  ].filter(Boolean);
  const tilesHtml = filteredPlots.length === 0
    ? '<div class="cn-empty">当前筛选下暂无地块。</div>'
    : `
      <div class="cn-plot-grid">
        ${filteredPlots.map((p) => {
          const isSel = selectedPlot && p.id === selectedPlot.id;
          let cls = '';
          let tag = '<span class="cn-tag">空闲</span>';
          let name = '点选播种';
          let sub = '';
          let progHtml = '';

          if (p.status === 'empty') {
            cls = ' is-empty';
            const pDiag = farmDiag.plotStatusById.get(p.id);
            if (p.autoPlan?.enabled) {
              const pCrop = CROPS[p.autoPlan.cropId];
              tag = pDiag?.state === 'blocked'
                ? '<span class="cn-tag cn-tag-warn">自动待料</span>'
                : '<span class="cn-tag cn-tag-ok">自动计划</span>';
              name = `自动·${pCrop?.name || p.autoPlan.cropId} (${p.autoPlan.batchHours}h)`;
              sub = pDiag?.reason || '农艺大师驻场自动播';
            }
          } else if (p.status === 'growing') {
            const crop = CROPS[p.cropId];
            const totalMs = Math.max(1, (p.batchHours || 1) * HOUR_MS);
            const pct = clampPct(((p.grownMs || 0) / totalMs) * 100);
            const rawRemMs = Math.max(0, totalMs - (p.grownMs || 0));
            const farmSpeed = 1 + getStationSpeedBonusPct(state, 'farm') / 100;
            const growthRate = (p.hasBug ? PLOT_BUG_GROWTH_RATE : 1) * farmSpeed;
            const remMs = Math.ceil(rawRemMs / growthRate);
            const isDry = p.waterLevel <= 0;
            name = `${crop?.name || p.cropId} (${p.batchHours}h)`;
            progHtml = `<div class="cn-plot-prog"><i style="width:${pct}%"></i></div>`;
            if (isDry && p.hasBug) {
              cls = ' is-danger';
              tag = '<span class="cn-tag cn-tag-danger">缺水·有虫</span>';
              sub = '缺水停长 · 生虫减速减产';
            } else if (isDry) {
              cls = ' is-danger';
              tag = '<span class="cn-tag cn-tag-danger">缺水停长</span>';
              sub = '点选下方浇水恢复';
            } else if (p.hasBug) {
              cls = ' is-danger';
              tag = '<span class="cn-tag cn-tag-warn">有虫·减速</span>';
              sub = `减速25% · ${formatClockTime(nowMs + remMs, nowMs)}熟`;
            } else {
              tag = `<span class="cn-tag">${p.fertilizerId ? '已施肥' : '生长中'}</span>`;
              sub = `${formatClockTime(nowMs + remMs, nowMs)} 熟`;
            }
          } else if (p.status === 'mature') {
            const crop = CROPS[p.cropId];
            cls = ' is-ready';
            tag = p.hasBug
              ? '<span class="cn-tag cn-tag-warn">成熟·减产</span>'
              : '<span class="cn-tag cn-tag-ok">可收获</span>';
            name = `${crop?.name || p.cropId} (${p.batchHours}h)`;
            progHtml = '<div class="cn-plot-prog"><i style="width:100%"></i></div>';
            sub = `枯萎 ${formatClockTime(p.witherAt, nowMs)}`;
          } else if (p.status === 'withered') {
            cls = ' is-danger';
            tag = '<span class="cn-tag cn-tag-danger">已枯萎</span>';
            name = '作物枯萎';
            sub = '点选清理回收堆肥';
          }

          return `
            <button data-node-key="plot:${p.id}" type="button" class="cn-plot-tile${cls}${isSel ? ' is-selected' : ''}" data-act="select-farm-plot" data-plot-id="${p.id}">
              <div class="cn-plot-top">
                <span class="cn-plot-id cn-num">#${p.id + 1} 地块</span>
                ${tag}
              </div>
              <div class="cn-plot-name">${escapeHtml(name)}</div>
              ${progHtml}
              <div class="cn-plot-sub cn-num">${escapeHtml(sub)}</div>
            </button>
          `;
        }).join('')}
      </div>
    `;

  const plantingSheetHtml = selectedPlot && selectedPlot.status === 'empty' ? `
    <div data-node-key="farm-plant" class="cn-sheet">
      <div class="cn-sheet-head">
        <span>播种到 #${selectedPlot.id + 1} 地块</span>
        <small class="cn-num">${escapeHtml(formatClockTime(nowMs + Math.ceil(batchHours * HOUR_MS / (1 + farmSpeedPct / 100)), nowMs))} 熟 · 产${getBatchOutputForHours(batchHours)}</small>
      </div>
      ${renderPlotManagerNote(selectedPlot, managedByPlotId, hasActiveFarmHelpers)}
      ${renderPlotAutoPlanBlock(state, uiState, selectedPlot, canAutoRepeat, farmDiag.plotStatusById.get(selectedPlot.id), unlockedCrops)}
      ${plantingChoices.length === 0 ? `
        <div class="cn-empty">暂无可用种子（检查仓库保护或前往商店补种）。</div>
        <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="switch-tab" data-tab="shop" data-shop-cat="seed">去商店买种子</button>
      ` : `
        <div class="cn-seed-row">
          ${shownCrops.map((c) => {
            const cnt = getAvailableInventory(state, `seed_${c.id}`);
            const active = c.id === selectedCrop.id;
            return `
              <button data-node-key="crop:${escapeHtml(c.id)}" type="button" class="cn-seed-chip${active ? ' is-active' : ''}" data-act="select-farm-crop" data-crop-id="${escapeHtml(c.id)}">
                <span>${escapeHtml(c.name)}</span>
                <span class="cn-seed-qty cn-num">可用 ${cnt}</span>
              </button>
            `;
          }).join('')}
        </div>
        ${unlockedCrops.length > shownCrops.length || uiState.farmAllCropsOpen ? `
          <button type="button" class="cn-collapse-row" data-act="toggle-farm-all-crops">
            <span>${uiState.farmAllCropsOpen ? '仅显示有库存的种子' : `展开全部已解锁作物 (${unlockedCrops.length})`}</span>
            <span>${uiState.farmAllCropsOpen ? '收起' : '展开'}</span>
          </button>
        ` : ''}

        <div class="cn-batch-grid">
          ${selectedCrop.batches.map((h) => `
            <button data-node-key="batch:${h}" type="button" class="cn-batch-pill${batchHours === h ? ' is-active' : ''}" data-act="set-farm-batch" data-hours="${h}">
              <b class="cn-num">${h}h</b>
              <span class="cn-num">产${getBatchOutputForHours(h)}</span>
            </button>
          `).join('')}
        </div>

        <button type="button" class="cn-collapse-row" data-act="toggle-farm-advanced">
          <span>${canAutoRepeat ? '辅料与续种' : '肥料与防虫'}</span>
          <span>${uiState.farmAdvancedOpen ? '收起' : (extras.join(' · ') || '选填')}</span>
        </button>

        ${uiState.farmAdvancedOpen ? `
          <div class="cn-row-expand">
            <div class="cn-chips">
              <button type="button" class="cn-chip${!uiState.farmFertId ? ' is-active' : ''}" data-act="select-farm-fert" data-fert-id="">不施肥</button>
              ${Object.values(FERTILIZERS).filter((f) => f.unlockLevel <= state.level).map((f) => `
                <button type="button" class="cn-chip${uiState.farmFertId === f.id ? ' is-active' : ''}" data-act="select-farm-fert" data-fert-id="${f.id}">${escapeHtml(f.name)} (${getAvailableInventory(state, f.id)})</button>
              `).join('')}
            </div>
            <label class="cn-toggle-row">
              <span>播种时喷杀虫剂 (可用 ${antiBugAvail})</span>
              <input type="checkbox" data-input="farm-antibug" data-field-key="farm-antibug"${uiState.farmAntiBug ? ' checked' : ''} />
            </label>
            ${canAutoRepeat ? `
              <label class="cn-toggle-row">
                <span>自动续种 (${hasStationedMaster ? '大师生效' : '需大师驻场'})</span>
                <input type="checkbox" data-input="farm-autorepeat" data-field-key="farm-autorepeat"${uiState.farmAutoRepeat ? ' checked' : ''} />
              </label>
            ` : ''}
          </div>
        ` : ''}

        <div class="cn-cta-row">
          <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="plant-selected" data-crop-id="${selectedCrop.id}" data-hours="${batchHours}"${seedStock <= 0 ? ' disabled' : ''}>
            ${seedStock <= 0 ? '种子已用完' : `种到 #${selectedPlot.id + 1} 地块`}
          </button>
          ${state.furniture?.tool_cabinet?.built ? `
            <button type="button" class="cn-btn cn-btn-lg" data-act="plant-all-empty" data-crop-id="${selectedCrop.id}" data-hours="${batchHours}"${plantableCount === 0 ? ' disabled' : ''}>
              一键播满 (${plantableCount}块)
            </button>
          ` : ''}
        </div>
      `}
    </div>
  ` : '';

  const allOccupiedFooter = emptyPlots.length === 0 ? `
    <div class="cn-quick-strip">
      <span class="cn-strip-label">全部 ${plots.length} 块地均有作物</span>
      ${nextPlotCost !== null ? `
        <button type="button" class="cn-mini-btn is-gold" data-act="run-expand" data-expand-id="plot"${state.gold < nextPlotCost ? ' disabled' : ''}>扩建第 ${plots.length + 1} 块地 (${fmtNum(nextPlotCost)}金)</button>
      ` : `<span class="cn-tag cn-tag-ok">已满 ${EXPANSION_COSTS.plots.length} 块</span>`}
    </div>
  ` : '';

  const hasToolCabinet = Boolean(state.furniture?.tool_cabinet?.built);
  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-quick-strip">
          <span class="cn-strip-label cn-num cn-head-with-help">菜地 ${plots.length - emptyPlots.length}/${plots.length} 块${farmSpeedPct > 0 ? ` <span class="cn-tag cn-tag-ok">驻守 +${farmSpeedPct}%</span>` : ''}${hasActiveFarmHelpers ? ` <span class="cn-tag ${managedPlotCount >= plots.length ? 'cn-tag-ok' : 'cn-tag-warn'}" title="农1/农2每只管2块地、农3管4块、农4管6块">托管 ${managedPlotCount}/${plots.length}</span>` : ''} <button type="button" class="cn-help-btn" data-act="open-guide" data-guide="farm" aria-label="菜园玩法说明">?</button></span>
          <div class="cn-strip-btns">
            ${hasToolCabinet ? `<button type="button" class="cn-mini-btn${matureCount > 0 ? ' is-good' : ' is-muted'}" data-act="harvest-all-plots"${matureCount === 0 ? ' disabled' : ''}>全收 ${matureCount}</button>` : ''}
            ${hasToolCabinet ? `<button type="button" class="cn-mini-btn${(dryCount + bugCount) > 0 ? ' is-gold' : ' is-muted'}" data-act="care-all-plots"${(dryCount + bugCount) === 0 ? ' disabled' : ''}>全浇除虫</button>` : ''}
            <button type="button" class="cn-mini-btn is-gold" data-act="switch-tab" data-tab="shop" data-shop-cat="seed">买种子</button>
          </div>
        </div>
        ${plots.length >= 6 ? `
          <div class="cn-chips">
            <button type="button" class="cn-chip${farmFilter === 'all' ? ' is-active' : ''}" data-act="set-farm-filter" data-filter="all">全部 ${plots.length}</button>
            <button type="button" class="cn-chip${farmFilter === 'mature' ? ' is-active' : ''}" data-act="set-farm-filter" data-filter="mature">可收 ${matureCount}</button>
            <button type="button" class="cn-chip${farmFilter === 'care' ? ' is-active' : ''}" data-act="set-farm-filter" data-filter="care">待照料 ${needCarePlotCount}</button>
            <button type="button" class="cn-chip${farmFilter === 'empty' ? ' is-active' : ''}" data-act="set-farm-filter" data-filter="empty">空地 ${emptyPlots.length}</button>
          </div>
        ` : ''}
        ${canAutoRepeat ? `
          <button type="button" class="cn-collapse-row" data-act="toggle-expand" data-key="farm_auto_cfg">
            <span>自动播种补买设置 · ${farmAutoCfg.autoBuySeeds ? `允许补买普通种 (留${fmtNum(farmAutoCfg.minReserveGold)}金)` : '仅用库存种子'}</span>
            <span>${uiState.expanded?.farm_auto_cfg ? '收起' : '设置'}</span>
          </button>
          ${uiState.expanded?.farm_auto_cfg ? `
            <div class="cn-sheet">
              <div class="cn-care-row">
                <div class="cn-care-info">
                  <span class="cn-care-label">普通种补买</span>
                  <span class="cn-care-desc">缺种时按商店原价自动补买普通种子（绝不代买珍稀种子，且严守仓库保护）</span>
                </div>
                <button type="button" class="cn-btn cn-btn-sm${farmAutoCfg.autoBuySeeds ? ' cn-btn-primary' : ''}" data-act="set-farm-auto-buy" data-val="${farmAutoCfg.autoBuySeeds ? '0' : '1'}">${farmAutoCfg.autoBuySeeds ? '已开启' : '未开启'}</button>
              </div>
              ${farmAutoCfg.autoBuySeeds ? `
                <div class="cn-muted">金币保底线（余额低于此数时停止代买）：</div>
                <div class="cn-chips">
                  ${[0, 300, 500, 1000, 2000].map((g) => `
                    <button type="button" class="cn-chip${farmAutoCfg.minReserveGold === g ? ' is-active' : ''}" data-act="set-farm-min-reserve" data-gold="${g}">留 ${fmtNum(g)} 金</button>
                  `).join('')}
                </div>
              ` : ''}
            </div>
          ` : ''}
        ` : ''}
        ${tilesHtml}
      </div>

      <div class="cn-col-right">
        ${selectedPlot && selectedPlot.status !== 'empty' ? renderPlotActionCard(state, uiState, selectedPlot, nowMs, canAutoRepeat, hasStationedMaster, managedByPlotId, hasActiveFarmHelpers, farmDiag.plotStatusById.get(selectedPlot.id), unlockedCrops) : ''}
        ${plantingSheetHtml}
        ${allOccupiedFooter}
        ${emptyPlots.length > 0 && nextPlotCost !== null ? `
          <div class="cn-quick-strip">
            <span class="cn-strip-label">菜园扩建（上限 ${EXPANSION_COSTS.plots.length} 块）</span>
            <button type="button" class="cn-mini-btn is-gold" data-act="run-expand" data-expand-id="plot"${state.gold < nextPlotCost ? ' disabled' : ''}>开垦第 ${plots.length + 1} 块 (${fmtNum(nextPlotCost)}金)</button>
          </div>
        ` : ''}
      </div>
    </div>
  `;
}

/* ==========================================================================
 * Page 2: 牧渔 (3 段独立子页：牧场活体 | 鱼塘单池 | 长期设施)
 * ========================================================================== */
function renderHusbandryStationNote(state, area) {
  const helpers = (area === 'ranch' ? getStationedRanchPets(state) : getStationedPondPets(state))
    .sort((a, b) => (b.certs?.husbandry || 0) - (a.certs?.husbandry || 0));
  if (helpers.length === 0) return '';
  const lead = helpers[0];
  const cert = Number(lead.certs?.husbandry) || 0;
  const speedPct = getStationSpeedBonusPct(state, area);
  const perks = [`提速 +${speedPct}%`];
  if (area === 'ranch') {
    if (cert >= 1) perks.push('自动喂养 · 口粮+15% · 满箱收虫');
    if (cert >= 2) perks.push('自动清洁 · 精选+10%');
    if (cert >= 3) perks.push('自动收产 · 产量+15%');
    if (cert >= 4) perks.push('双管牧渔');
  } else {
    if (cert >= 1) perks.push('满箱收虫');
    if (cert >= 2) perks.push('自动换水 · 精选/事件+10%');
    if (cert >= 3) perks.push('自动收获 · 产量+15%');
    if (cert >= 4) perks.push('自动续投 · 巨型+5% · 鱼王+2%');
  }
  const names = helpers.map((p) => p.name).join('、');
  return `<div class="cn-kv"><span class="cn-kv-k">驻场托管</span><span class="cn-kv-v is-ok">${escapeHtml(names)}${cert > 0 ? `（牧渔${cert}级）` : ''}：${escapeHtml(perks.join(' · '))}</span></div>`;
}

function renderRanchFacilitiesSubpage(state, uiState, nowMs) {
  const box = state.insectBox || { unlocked: false, level: 1, count: 0, lastProducedAt: nowMs };
  const { def: boxDef, cap: boxCap, full: boxFull, near: boxNearFull } = getInsectBoxStatus(state);
  const nextBox = INSECT_BOX_LEVELS[box.level] || null;

  const troughLv = Number(state.feedTroughLevel) || 0;
  const troughDef = troughLv > 0 ? FEED_TROUGH_LEVELS[troughLv - 1] : null;
  const nextTrough = FEED_TROUGH_LEVELS[troughLv] || null;
  const troughStock = state.feedTroughStock || {};
  const troughUsed = Object.values(troughStock).reduce((s, n) => s + (Number(n) || 0), 0);
  const troughCap = troughDef?.cap || 0;
  const troughRoom = Math.max(0, troughCap - troughUsed);

  const allFeedIds = [...new Set(Object.values(ANIMAL_DIET_ITEMS).flat().map((o) => o.itemId))];
  const stockedFeedIds = allFeedIds.filter((id) => getAvailableInventory(state, id) > 0);
  const selectableFeedIds = stockedFeedIds.length > 0 ? stockedFeedIds : allFeedIds.slice(0, 6);
  const selectedFeedId = selectableFeedIds.includes(uiState.troughFeedId)
    ? uiState.troughFeedId
    : (selectableFeedIds[0] || 'grain_poultry_feed');
  const selectedFeedAvail = getAvailableInventory(state, selectedFeedId);
  const maxCanFill = Math.min(troughRoom, selectedFeedAvail);
  const filledEntries = Object.entries(troughStock).filter(([, qty]) => (Number(qty) || 0) > 0);

  return `
    <div data-node-key="insect-box" class="cn-sheet${box.unlocked && boxFull ? ' is-danger' : (box.unlocked && boxNearFull ? ' is-ready' : '')}">
      <div class="cn-sheet-head">
        <span class="cn-head-with-help">${box.unlocked ? `${escapeHtml(boxDef.name)} Lv.${box.level}` : '诱虫箱'}${box.unlocked && boxFull ? ' <span class="cn-tag cn-tag-danger">已满停产</span>' : (box.unlocked && boxNearFull ? ' <span class="cn-tag cn-tag-warn">快满了</span>' : '')} <button type="button" class="cn-help-btn" data-act="open-guide" data-guide="facilities" aria-label="设施玩法说明">?</button></span>
        <small class="cn-num">${box.unlocked ? `存虫 ${box.count} / ${boxCap}` : '未解锁'}</small>
      </div>
      ${box.unlocked ? `
        <div class="cn-muted">每 6 小时产活虫，快满或存满时顶部会提醒，及时收取进仓库喂家禽或制鱼饵（派持牧渔证小宠驻守牧场/鱼塘可满箱自动收）。</div>
        <div class="cn-kv-list">
          <div class="cn-kv"><span class="cn-kv-k">下次产虫</span><span class="cn-kv-v cn-num${boxFull ? ' is-danger' : (boxNearFull ? ' is-warn' : '')}">${boxFull ? '已满停产，请尽快收取' : `${escapeHtml(formatClockTime(box.lastProducedAt + 6 * HOUR_MS, nowMs))} (+${Math.min(boxDef.per6h, boxCap - box.count)})${boxNearFull ? ' · 即将满箱' : ''}`}</span></div>
        </div>
        <div class="cn-actions">
          <button type="button" class="cn-btn cn-btn-sm${box.count > 0 ? ' cn-btn-primary' : ''}" data-act="collect-insect-box"${box.count <= 0 ? ' disabled' : ''}>收取 (${box.count || 0})</button>
          ${nextBox
            ? `<button type="button" class="cn-btn cn-btn-sm" data-act="upgrade-insect-box"${state.gold < nextBox.upgradeCost ? ' disabled' : ''}>升级 Lv.${box.level + 1} (${fmtNum(nextBox.upgradeCost)}金)</button>`
            : '<span class="cn-tag cn-tag-ok">已满级</span>'}
        </div>
      ` : `
        <div class="cn-muted">商店买首只家禽免费附赠，永久产活虫。</div>
        <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="switch-tab" data-tab="shop" data-shop-cat="animal">去买芦花鸡</button>
      `}
    </div>

    <div data-node-key="trough-sheet" class="cn-sheet">
      <div class="cn-sheet-head">
        <span class="cn-head-with-help">自动饲料槽${troughDef ? ` Lv.${troughLv}` : ' · 未解锁'} <button type="button" class="cn-help-btn" data-act="open-guide" data-guide="facilities" aria-label="饲料槽用法说明">?</button></span>
        <small class="cn-num">${troughDef ? `单只饱腹上限 ${troughDef.hours}h` : `需 Lv.${nextTrough?.unlockLevel || 3}`}</small>
      </div>
      ${!troughDef ? `
        <div class="cn-muted">解锁后可手动把饲料填入槽中，动物饿了自动吃槽里的粮。</div>
        <div class="cn-actions cn-actions-1">
          <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="upgrade-feed-trough"${((state.level || 1) < (nextTrough?.unlockLevel || 3) || state.gold < (nextTrough?.upgradeCost || 1200)) ? ' disabled' : ''}>花钱解锁自动饲料槽 (${fmtNum(nextTrough?.upgradeCost || 1200)}金)</button>
        </div>
      ` : `
        <div class="cn-muted">槽只消耗手填口粮。持证小宠驻场会另取仓库或虫箱的粮。</div>
        <div class="cn-actions">
          ${nextTrough
            ? `<button type="button" class="cn-btn cn-btn-sm" data-act="upgrade-feed-trough"${state.gold < nextTrough.upgradeCost ? ' disabled' : ''}>升级 ${nextTrough.cap}份/${nextTrough.hours}h (${fmtNum(nextTrough.upgradeCost)}金)</button>`
            : '<span class="cn-tag cn-tag-ok">已满级</span>'}
          <button type="button" class="cn-btn cn-btn-sm" data-act="switch-tab" data-tab="process" data-process-sub="feedbait">去制饲料</button>
        </div>

        <div class="cn-card-title">当前槽内余粮 (${troughUsed}/${troughCap})</div>
        ${filledEntries.length === 0
          ? '<div class="cn-muted">槽里是空的，请在下方选饲料手动填入。</div>'
          : `<div class="cn-list">${filledEntries.map(([itemId, qty]) => `
              <div data-node-key="trough-item:${escapeHtml(itemId)}" class="cn-row">
                <div class="cn-row-head">
                  <span class="cn-row-title">${escapeHtml(ITEMS[itemId]?.name || itemId)} <span class="cn-tag cn-num">×${Number(qty) || 0}</span></span>
                  <div class="cn-strip-btns">
                    <button type="button" class="cn-mini-btn" data-act="empty-feed-trough" data-item-id="${escapeHtml(itemId)}" data-qty="1">取1</button>
                    <button type="button" class="cn-mini-btn" data-act="empty-feed-trough" data-item-id="${escapeHtml(itemId)}" data-qty="${Number(qty) || 1}">全取</button>
                  </div>
                </div>
              </div>
            `).join('')}</div>`}

        <div class="cn-card-title">手动选饲料填入（余位 ${troughRoom} 份）</div>
        <div class="cn-chips-scroll">
          ${selectableFeedIds.map((id) => {
            const avail = getAvailableInventory(state, id);
            return `<button data-node-key="trough-pick:${escapeHtml(id)}" type="button" class="cn-chip${selectedFeedId === id ? ' is-active' : ''}" data-act="select-trough-feed" data-item-id="${escapeHtml(id)}">${escapeHtml(ITEMS[id]?.name || id)} (${avail})</button>`;
          }).join('')}
        </div>
        ${maxCanFill > 0 ? `
          <div class="cn-actions-wrap">
            ${[1, 5, 10].filter((n) => n < maxCanFill).map((n) => `
              <button type="button" class="cn-btn cn-btn-sm" data-act="fill-feed-trough" data-item-id="${escapeHtml(selectedFeedId)}" data-qty="${n}">填入 ${n} 份</button>`).join('')}
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="fill-feed-trough" data-item-id="${escapeHtml(selectedFeedId)}" data-qty="${maxCanFill}">${maxCanFill === troughRoom ? '填满' : '全部填入'} (${maxCanFill})</button>
          </div>
        ` : (troughRoom ? '<button type="button" class="cn-btn cn-btn-sm" data-act="switch-tab" data-tab="shop" data-shop-cat="feed" data-return-key="trough-sheet">没有可用口粮 · 去购买</button>' : '<div class="cn-muted">槽已满，可先取出余粮。</div>')}
      `}
    </div>
  `;
}

function pendingCount(a) {
  return (a.pendingProducts?.normal || 0) + (a.pendingProducts?.fine || 0) + (a.pendingProducts?.prime || 0);
}

function renderAnimalBars(animals, nowMs, troughHours) {
  // 合并卡逐项显示最低值，避免平均数掩盖需要照料的个体。
  const fed = Math.min(...animals.map(a => Math.max(0, a.fedUntilMs - nowMs)));
  const clean = Math.min(...animals.map(a => a.cleanliness ?? 100));
  const life = Math.min(...animals.map(a => getAnimalLifePercent(a, nowMs)));
  const bar = (tone, label, percent) => ({ tone, label, percent, value: `${percent}%` });
  return renderStatBars([
    bar('stamina', '饱食', clampPct(Math.ceil(100 * fed / (troughHours * HOUR_MS)))),
    bar('clean', '清洁', Math.floor(clean)),
    bar('mood', '寿命', Math.ceil(life)),
  ]);
}

function renderAnimalCollectButton(animal, productName, count, speciesId) {
  const target = speciesId
    ? `data-act="collect-species-animals" data-species-id="${escapeHtml(speciesId)}"`
    : `data-act="collect-animal" data-uid="${escapeHtml(animal.uid)}"`;
  return `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" ${target}${count === 0 ? ' disabled' : ''}>收${escapeHtml(productName)} (${count})</button>`;
}

function renderRanchAnimalsSubpage(state, uiState, nowMs) {
  const animals = state.animals || [];
  if (animals.length === 0) {
    return `
      <div class="cn-empty-hero">
        <div class="cn-empty-hero-title">牧场暂无活体动物 <button type="button" class="cn-help-btn" data-act="open-guide" data-guide="ranch" aria-label="牧场玩法说明">?</button></div>
        <div class="cn-empty-hero-perk">首购芦花鸡 (120金) 送永久诱虫箱</div>
        <div class="cn-actions">
          <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="switch-tab" data-tab="shop" data-shop-cat="animal">去买动物</button>
          <button type="button" class="cn-btn cn-btn-lg" data-act="set-ranch-subtab" data-sub="facilities">设施</button>
        </div>
      </div>
    `;
  }

  let pendingTotal = 0;
  let dirtyTotal = 0;
  const groups = new Map();
  for (const a of animals) {
    if (!a) continue;
    const p = pendingCount(a);
    pendingTotal += p;
    if ((a.cleanliness ?? 100) < 60) dirtyTotal += 1;
    if (!groups.has(a.speciesId)) groups.set(a.speciesId, []);
    groups.get(a.speciesId).push(a);
  }

  const hasToolCabinet = Boolean(state.furniture?.tool_cabinet?.built);
  const hasRoundMat = Boolean(state.furniture?.round_mat?.built);
  const hasPawBasin = Boolean(state.furniture?.paw_basin?.built);
  const ranchSpeedPct = getStationSpeedBonusPct(state, 'ranch');
  const ranchSpeed = 1 + ranchSpeedPct / 100;
  const etaForRanch = (ts) => nowMs + Math.ceil(Math.max(0, (ts || nowMs) - nowMs) / ranchSpeed);
  const speciesHtml = [...groups.entries()].map(([spId, list]) => {
    const sp = ANIMALS[spId];
    const prodName = ITEMS[sp?.productId]?.name || '产物';
    const spPending = list.reduce((s, a) => s + pendingCount(a), 0);
    const spSick = list.filter((a) => a.sick).length;
    const spHungry = list.filter((a) => a.hungrySinceMs && (a.fedUntilMs || 0) <= nowMs).length;
    const spDirty = list.filter((a) => (a.cleanliness ?? 100) < 60).length;
    const spJuvenile = list.filter((a) => a.stage === 'juvenile').length;
    const spMinFed = list.reduce((m, a) => Math.min(m, a.fedUntilMs || 0), Infinity);
    const spMinNextProd = list.filter((a) => !a.sick && !a.hungrySinceMs).reduce((m, a) => Math.min(m, a.nextProduceAt || Infinity), Infinity);
    const remainFeedHours = Math.max(0, Math.round((spMinFed - nowMs) / HOUR_MS));
    const troughLvNow = Number(state.feedTroughLevel) || 0;
    const troughHours = (troughLvNow > 0 ? FEED_TROUGH_LEVELS[troughLvNow - 1]?.hours : 48) || 48;
    const expKey = `ranch:${spId}`;
    const isExpanded = Boolean(uiState.expanded[expKey]);
    const single = list.length === 1 ? list[0] : null;
    const feed = ANIMAL_DIET_ITEMS[sp.diet].find((o) => getAvailableInventory(state, o.itemId) > 0);
    const shopFeed = ANIMAL_DIET_ITEMS[sp.diet].find(({ itemId }) => ITEMS[itemId]?.buyPrice && ITEMS[itemId].unlockLevel <= state.level);
    const feedLabel = feed ? `喂${ITEMS[feed.itemId].name}` : '买口粮';
    const growthItems = Object.values(ANIMAL_GROWTH_ITEMS).map((it) => ({
      item: it,
      avail: getAvailableInventory(state, it.id),
    }));
    const ownedGrowthItems = growthItems.filter((g) => g.avail > 0);

    const renderSingleAnimalBody = (a, isNested = true) => {
      const pend = pendingCount(a);
      const stage = a.agedOut ? ANIMAL_AGED_OUT : ANIMAL_STAGES[a.stage];
      const stageLabel = stage.yieldFactor ? `${stage.name}(产量${Math.round(stage.yieldFactor * 100)}%)` : stage.name;
      const pers = ANIMAL_PERSONALITIES[a.personality] || {};
      const persKey = `ani_pers:${a.uid}`;
      const persOpen = Boolean(uiState.expanded[persKey]);
      const manageKey = `manage:${a.uid}`;
      const manage = uiState.expanded[manageKey];
      const renameDraft = uiState.animalRenameMap?.[a.uid] ?? a.name;
      const juvRemainMs = a.stage === 'juvenile' ? Math.ceil(getAnimalJuvenileRemainMs(a, nowMs) / ranchSpeed) : 0;
      const juvRemainLabel = juvRemainMs > 0
        ? (juvRemainMs < HOUR_MS ? '不足 1h 成年' : `还需 ${Math.ceil(juvRemainMs / HOUR_MS)}h 成年`)
        : '';
      const etaProdAt = etaForRanch(a.nextProduceAt);
      const produceLabel = a.sick ? '生病停产' : a.hungrySinceMs
        ? '断粮停产'
        : (a.stage === 'juvenile'
          ? `${juvRemainLabel ? `${juvRemainLabel} · ` : ''}首产预计 ${formatClockTime(etaProdAt, nowMs)}`
          : `下次产出 ${formatClockTime(etaProdAt, nowMs)}`);
      const aniRemHours = Math.max(0, Math.round((a.fedUntilMs - nowMs) / HOUR_MS));
      const aniFull = aniRemHours >= troughHours;
      const aniHungry = Boolean(a.hungrySinceMs && (a.fedUntilMs || 0) <= nowMs);
      const aniDirty = (a.cleanliness ?? 100) < 60;
      const feedGain = feed && !aniFull
        ? Math.min(getEffectiveFeedHours(state, a, feed.hours), troughHours - Math.max(0, (a.fedUntilMs - nowMs) / HOUR_MS))
        : 0;

      const inner = `
        <div class="${isNested ? 'cn-row-head' : 'cn-entity-top'}">
          <span class="${isNested ? 'cn-row-title' : 'cn-entity-title'}">${escapeHtml(isNested ? a.name : `${sp?.name || spId}${a.name && a.name !== `${sp?.name}#1` ? ` · ${a.name}` : ''}`)} <span class="cn-tag">${escapeHtml(stageLabel)}</span> <button type="button" class="cn-tag cn-tag-btn${persOpen ? ' cn-tag-rare' : ''}" data-act="toggle-expand" data-key="${escapeHtml(persKey)}" aria-expanded="${persOpen ? 'true' : 'false'}">${escapeHtml(pers.name || a.personality)}</button></span>
          <div class="cn-strip-btns">
            ${a.sick ? '<span class="cn-tag cn-tag-danger">生病</span>' : ''}
            ${aniHungry ? '<span class="cn-tag cn-tag-danger">断粮</span>' : ''}
            ${aniDirty ? '<span class="cn-tag cn-tag-warn">需清洁</span>' : ''}
            ${(!a.sick && !aniHungry && !aniDirty) ? (isNested ? '<span class="cn-tag cn-tag-ok">健康</span>' : `<span class="cn-tag ${pend > 0 ? 'cn-tag-ok' : ''} cn-num">待收${escapeHtml(prodName)} ×${pend}</span>`) : (!isNested && pend > 0 ? `<span class="cn-tag cn-tag-ok cn-num">待收 ×${pend}</span>` : '')}
          </div>
        </div>
        ${persOpen ? `<div class="cn-muted">性格「${escapeHtml(pers.name || a.personality)}」：${escapeHtml(pers.desc || '无额外效果')}</div>` : ''}
        ${renderAnimalBars([a], nowMs, troughHours)}
        <div class="cn-row-meta cn-num">
          <span>余粮 ${aniRemHours}/${troughHours}h${a.fedUntilMs > nowMs ? ` · ${escapeHtml(formatClockTime(a.fedUntilMs, nowMs))}耗尽` : ''}</span>
          ${isNested ? `<span>待收 ${pend}</span>` : ''}
          <span>${escapeHtml(produceLabel)}</span>
        </div>
        ${aniHungry ? `<div class="cn-care-desc is-danger cn-num">离场期限 ${escapeHtml(formatClockTime(a.hungrySinceMs + 24 * HOUR_MS, nowMs))}</div>` : ''}
        <div class="cn-actions-wrap">
          ${feed || aniFull ? `<button type="button" class="cn-btn cn-btn-sm" data-act="feed-animal" data-uid="${escapeHtml(a.uid)}"${aniFull ? ' disabled' : ''}>${aniFull ? '已吃饱' : `${escapeHtml(feedLabel)} +${formatHoursShort(feedGain)}`}</button>`
            : `<button type="button" class="cn-btn cn-btn-sm" data-act="switch-tab" data-tab="shop" data-shop-cat="feed" data-shop-item="${escapeHtml(shopFeed?.itemId || '')}" data-return-key="animal:${escapeHtml(a.uid)}">买口粮</button>`}
          <button type="button" class="cn-btn cn-btn-sm${aniDirty ? ' cn-btn-warn' : ''}" data-act="clean-animal" data-uid="${escapeHtml(a.uid)}"${a.cleanliness >= 100 ? ' disabled' : ''}>${aniDirty ? '立即清洁' : '清洁'}</button>
          ${renderAnimalCollectButton(a, prodName, pend)}
          ${a.stage === 'juvenile' ? (ownedGrowthItems.length > 0
            ? ownedGrowthItems.map(({ item, avail }) => `<button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="boost-animal-growth" data-uid="${escapeHtml(a.uid)}" data-item-id="${escapeHtml(item.id)}">${escapeHtml(item.name)} +${item.growthHours}h (${avail})</button>`).join('')
            : `<button type="button" class="cn-btn cn-btn-sm" data-act="switch-tab" data-tab="shop" data-shop-cat="tool" data-shop-item="animal_growth_tonic" data-return-key="animal:${escapeHtml(a.uid)}">买促长剂</button>`) : ''}
          ${a.sick ? (() => {
            const medAvail = getAvailableInventory(state, 'pet_medicine');
            return medAvail > 0
              ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="heal-animal" data-uid="${escapeHtml(a.uid)}">治病 (药 ${medAvail})</button>`
              : `<button type="button" class="cn-btn cn-btn-sm" data-act="switch-tab" data-tab="shop" data-shop-cat="pet" data-shop-item="pet_medicine" data-return-key="animal:${escapeHtml(a.uid)}">买药剂</button>`;
          })() : ''}
        </div>
        <button type="button" class="cn-collapse-row" data-act="toggle-expand" data-key="${escapeHtml(manageKey)}">改名 · 安置<span>${manage ? '收起' : '展开'}</span></button>
        ${manage ? `
          <div class="cn-kv">
            <input type="text" class="cn-input" maxlength="14" value="${escapeHtml(renameDraft)}" data-input="animal-rename" data-uid="${escapeHtml(a.uid)}" data-field-key="animal-rename:${escapeHtml(a.uid)}" placeholder="输入新名称" />
            <button type="button" class="cn-btn cn-btn-sm" data-act="rename-animal" data-uid="${escapeHtml(a.uid)}">改名</button>
          </div>
          ${uiState.retireUid === a.uid ? `
            <div class="cn-muted">安置后无法领回，未收的产物也会失去。</div>
            <div class="cn-actions">
              <button type="button" class="cn-btn cn-btn-sm" data-act="cancel-retire">取消</button>
              <button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="retire-animal" data-uid="${escapeHtml(a.uid)}">确认安置</button>
            </div>
          ` : `<button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="retire-animal" data-uid="${escapeHtml(a.uid)}">送往镇上安置</button>`}
        ` : ''}
      `;
      if (isNested) {
        return `<div data-node-key="animal:${escapeHtml(a.uid)}" class="cn-row${a.sick || aniHungry ? ' is-danger' : (aniDirty || pend > 0 ? ' is-ready' : '')}">${inner}</div>`;
      }
      return `<div data-node-key="animal:${escapeHtml(a.uid)}" class="cn-entity-card${pend > 0 || aniDirty ? ' is-ready' : ''}${a.sick || aniHungry ? ' is-danger' : ''}">${inner}</div>`;
    };

    // 单只物种直接铺开照料，不摆多余的「逐只照料 (1)」按钮
    if (single) {
      return renderSingleAnimalBody(single, false);
    }

    const nextReady = list.find(a => pendingCount(a) > 0) || list[0];
    const detailHtml = isExpanded ? `
      <div class="cn-row-expand">
        <div class="cn-list">
          ${list.map((a) => renderSingleAnimalBody(a, true)).join('')}
        </div>
      </div>
    ` : '';

    return `
      <div data-node-key="species:${escapeHtml(spId)}" class="cn-entity-card${spPending > 0 || spDirty > 0 ? ' is-ready' : ''}${spSick > 0 || spHungry > 0 ? ' is-danger' : ''}">
        <div class="cn-entity-top">
          <span class="cn-entity-title">${escapeHtml(sp?.name || spId)} <span class="cn-num">×${list.length}</span>${spJuvenile > 0 ? `<span class="cn-tag">幼年 ${spJuvenile}</span>` : ''}</span>
          <div class="cn-strip-btns">
            ${spSick > 0 ? `<span class="cn-tag cn-tag-danger cn-num">生病 ${spSick}</span>` : ''}
            ${spHungry > 0 ? `<span class="cn-tag cn-tag-danger cn-num">断粮 ${spHungry}</span>` : ''}
            ${spDirty > 0 ? `<span class="cn-tag cn-tag-warn cn-num">需清洁 ${spDirty}</span>` : ''}
            ${(spSick === 0 && spHungry === 0 && spDirty === 0) ? `<span class="cn-tag ${spPending > 0 ? 'cn-tag-ok' : ''} cn-num">共待收${escapeHtml(prodName)} ×${spPending}</span>` : (spPending > 0 ? `<span class="cn-tag cn-tag-ok cn-num">共待收 ×${spPending}</span>` : '')}
          </div>
        </div>
        ${renderAnimalBars(list, nowMs, troughHours)}
        <div class="cn-entity-meta cn-num">
          <span>各项最低 · 余粮 ${remainFeedHours}h${spMinFed > nowMs ? ` · ${escapeHtml(formatClockTime(spMinFed, nowMs))}耗尽` : ''}</span>
          ${spMinNextProd < Infinity ? `<span>${spJuvenile === list.length ? '首产' : '下次'} ${escapeHtml(formatClockTime(etaForRanch(spMinNextProd), nowMs))}</span>` : ''}
        </div>
        <div class="cn-actions-wrap">
          ${renderAnimalCollectButton(nextReady, prodName, hasToolCabinet ? spPending : pendingCount(nextReady), hasToolCabinet ? spId : null)}
          ${hasRoundMat && feed && remainFeedHours < troughHours ? `<button type="button" class="cn-btn cn-btn-sm" data-act="feed-species-animals" data-species-id="${spId}">各喂1份</button>` : ''}
          <button type="button" class="cn-btn cn-btn-sm${!isExpanded && (spDirty > 0 || spSick > 0 || spHungry > 0) ? ' cn-btn-warn' : ''}" data-act="toggle-expand" data-key="${escapeHtml(expKey)}">${isExpanded ? '收起个体' : `逐只照料 (${list.length})`}</button>
        </div>
        ${detailHtml}
      </div>
    `;
  }).join('');

  return `
    <div class="cn-quick-strip">
      <span class="cn-strip-label cn-num cn-head-with-help">牧栏 ${animals.length}/${state.ranchCapacity}${ranchSpeedPct > 0 ? ` <span class="cn-tag cn-tag-ok">驻守 +${ranchSpeedPct}%</span>` : ''} <button type="button" class="cn-help-btn" data-act="open-guide" data-guide="ranch" aria-label="牧场玩法说明">?</button></span>
      <div class="cn-strip-btns">
        ${hasToolCabinet ? `<button type="button" class="cn-mini-btn${pendingTotal > 0 ? ' is-good' : ' is-muted'}" data-act="collect-all-animals"${pendingTotal === 0 ? ' disabled' : ''}>全收 ${pendingTotal}</button>` : ''}
        ${hasRoundMat ? '<button type="button" class="cn-mini-btn" data-act="feed-all-animals">全喂 · 各1份</button>' : ''}
        ${hasPawBasin ? `<button type="button" class="cn-mini-btn${dirtyTotal > 0 ? ' is-gold' : ''}" data-act="clean-all-animals">全洗${dirtyTotal > 0 ? ` (${dirtyTotal})` : ''}</button>` : ''}
        <button type="button" class="cn-mini-btn is-gold" data-act="switch-tab" data-tab="shop" data-shop-cat="animal">买动物</button>
      </div>
    </div>
    ${renderHusbandryStationNote(state, 'ranch')}
    <div class="cn-entity-list">${speciesHtml}</div>
  `;
}

function renderPondSubpage(state, uiState, nowMs) {
  const ponds = state.ponds || {};
  const fishKings = state.expeditions?.permanentDiscoveries?.fishKings || [];

  if ((state.level || 1) < 2 && !ponds.shallow?.unlocked) {
    return `
      <div class="cn-empty-hero">
        <div class="cn-empty-hero-title">鱼塘将在庄园 Lv.2 自动开放</div>
        <div class="cn-empty-hero-desc">包含浅水池（Lv.2）、活水塘（Lv.5）和深水咸水池（Lv.7）共 15 种水产，还能钓出永久收藏的「鱼王」。</div>
        <div class="cn-actions cn-actions-1">
          <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="switch-tab" data-tab="farm">回到菜园升级</button>
        </div>
      </div>
    `;
  }

  let matureCount = 0;
  for (const pool of Object.values(ponds)) {
    if (!pool.unlocked) continue;
    for (const s of pool.slots || []) if (s.status === 'mature') matureCount += 1;
  }

  const poolId = POND_POOLS[uiState.pondPoolId] ? uiState.pondPoolId : 'shallow';
  const def = POND_POOLS[poolId];
  const pState = ponds[poolId] || { unlocked: false, maxSlots: 0, slots: [] };
  const nextSlotCost = pState.unlocked && pState.maxSlots < def.maxSlots ? def.slotCosts[pState.maxSlots] : null;
  const allSlots = pState.unlocked ? (pState.slots || []) : [];
  const emptySlots = allSlots.filter((s) => s.status === 'empty');
  const usedSlotCount = allSlots.length - emptySlots.length;
  const activeSlot = emptySlots.find((s) => s.id === uiState.pondSlotId) || emptySlots[0] || null;
  const canPondAutoRepeat = (state.pets || []).some((p) => p && (p.certs?.husbandry || 0) >= 4);
  const pondSpeedPct = getStationSpeedBonusPct(state, 'pond');
  const pondSpeed = 1 + pondSpeedPct / 100;

  const dirty = isPondDirty(pState);
  const waterPct = pondWaterPercent(pState);
  const full = waterPct === 100;
  const insufficientGold = state.gold < POND_CLEAN_COST;
  const cleanLabel = full ? '水质已满' : `清塘 · ${POND_CLEAN_COST} 金${insufficientGold ? '（不足）' : ''}`;
  const waterLeft = pondWaterLeftMs(pState, pondWaterFactor(state));
  const waterEnd = (state.lastSettledAt ?? nowMs) + waterLeft;
  const needMidClean = allSlots.some((s) => s.status === 'growing'
    && s.batchHours * HOUR_MS - s.grownMs > waterLeft * pondSpeed);
  const purifierAvail = getAvailableInventory(state, 'water_purifier');
  const waterHint = dirty ? '请先清塘' : needMidClean
    ? `需清塘 ${formatClockTime(waterEnd, nowMs)}` : `还能养 ${fmtDuration(Math.max(60000, waterLeft))}`;

  const slotCapText = pState.maxSlots < def.maxSlots
    ? `在养 ${usedSlotCount}/${pState.maxSlots} 位 · 可扩至 ${def.maxSlots} 位`
    : `在养 ${usedSlotCount}/${pState.maxSlots} 位（已满扩）`;

  const poolHtml = !pState.unlocked
    ? `
      <div data-node-key="pool:${escapeHtml(def.id)}" class="cn-empty-hero">
        <div class="cn-empty-hero-title">${escapeHtml(def.name)} · 尚未开启</div>
        <div class="cn-empty-hero-desc">需庄园 Lv.${def.unlockLevel} · 开启费用 ${fmtNum(def.unlockCost)} 金</div>
        <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="unlock-pond" data-pool-id="${def.id}"${(state.level < def.unlockLevel || state.gold < def.unlockCost) ? ' disabled' : ''}>开启${escapeHtml(def.name)}</button>
      </div>
    `
    : `
      <div data-node-key="pool:${escapeHtml(def.id)}" class="cn-sheet">
        <div class="cn-sheet-head">
          <span>${escapeHtml(def.name)}${pondSpeedPct > 0 ? ` <span class="cn-tag cn-tag-ok">驻守 +${pondSpeedPct}%</span>` : ''}</span>
          <small class="cn-num">${escapeHtml(slotCapText)}</small>
        </div>
        <div class="cn-kv">
          <span class="cn-tag cn-num ${dirty ? 'cn-tag-danger' : waterPct <= 25 ? 'cn-tag-warn' : 'cn-tag-ok'}">整塘水质 ${waterPct}%</span>
          <span class="cn-kv-v">${escapeHtml(waterHint)}</span>
        </div>
        <div class="cn-actions-wrap">
          <button type="button" class="cn-btn cn-btn-sm${waterPct <= 25 ? ' cn-btn-warn' : ''}" data-act="clean-pond" data-pool-id="${def.id}"${full || insufficientGold ? ' disabled' : ''}>${cleanLabel}</button>
          ${purifierAvail ? `<button type="button" class="cn-btn cn-btn-sm" data-act="clean-pond" data-pool-id="${def.id}" data-purifier="1"${!canUsePondPurifier(pState) ? ' disabled' : ''}>净水剂 24h (${purifierAvail})</button>` : ''}
        </div>
        <div class="cn-list">
          ${allSlots.map((slot) => {
            const aq = slot.fishId ? AQUATICS[slot.fishId] : null;
            const bait = slot.baitId ? BAITS[slot.baitId] : null;
            const ev = slot.eventTriggered ? POND_EVENTS.find((e) => e.id === slot.eventTriggered) : null;
            const slotId = Number(slot.id) || 0;
            const isDirty = slot.dirtySinceMs !== null && slot.dirtySinceMs !== undefined;
            let badgeHtml = '<span class="cn-tag">空闲</span>';
            let metaParts = [];
            let rowCls = '';
            let progPct = 0;

            if (slot.status === 'growing') {
              const totalMs = Math.max(1, (Number(slot.batchHours) || 2) * HOUR_MS);
              progPct = clampPct(((Number(slot.grownMs) || 0) / totalMs) * 100);
              if (isDirty) {
                rowCls = ' is-danger';
                const penaltyAt = Number(slot.dirtySinceMs) + 24 * HOUR_MS;
                const spoilAt = Number(slot.dirtySinceMs) + 48 * HOUR_MS;
                badgeHtml = `<span class="cn-tag cn-tag-danger cn-num">脏水停长</span>`;
                metaParts.push(
                  nowMs >= penaltyAt || slot.dirtyYieldPenalty
                    ? `已减产30% · 报废 ${formatClockTime(spoilAt, nowMs)}`
                    : `停长中 · 减产 ${formatClockTime(penaltyAt, nowMs)}`,
                );
              } else {
                const rawRemMs = Math.max(0, totalMs - (Number(slot.grownMs) || 0));
                // 生长进度计到上次结算，切页时不能把成熟时间往后推。
                const readyAt = (state.lastSettledAt ?? nowMs) + Math.ceil(rawRemMs / pondSpeed);
                badgeHtml = '<span class="cn-tag cn-tag-ok">养殖中</span>';
                metaParts.push(`预计熟 ${formatClockTime(readyAt, nowMs)}`);
              }
              if (bait) metaParts.push(bait.name);
            } else if (slot.status === 'mature') {
              progPct = 100;
              const isKingReady = slot.readySizeType === 'king';
              const isGiantReady = slot.readySizeType === 'giant';
              rowCls = isKingReady ? ' is-selected' : ' is-ready';
              badgeHtml = isKingReady
                ? '<span class="cn-tag cn-tag-rare">鱼王现身！</span>'
                : (isGiantReady ? '<span class="cn-tag cn-tag-ok">巨型可收</span>' : '<span class="cn-tag cn-tag-ok">可收获</span>');
              if (isKingReady && aq) {
                const kingWeightInt = Math.max(1, Math.round(Number(slot.readyWeightKg) || 1));
                metaParts.push(`稀有鱼王 ${kingWeightInt}kg`);
              }
              metaParts.push(`报废 ${formatClockTime(slot.spoilAt, nowMs)}`);
              if (bait) metaParts.push(bait.name);
            } else if (slot.status === 'spoiled') {
              rowCls = ' is-danger';
              badgeHtml = '<span class="cn-tag cn-tag-danger">已报废</span>';
              metaParts.push('清理后可重新投苗');
            } else {
              if (activeSlot && activeSlot.id === slotId) {
                rowCls = ' is-selected';
                badgeHtml = '<span class="cn-tag cn-tag-rare">待投苗</span>';
              }
              metaParts.push('下方选择鱼苗和鱼饵即可投放');
            }

            let actionsHtml = '';
            if (slot.status === 'empty' && emptySlots.length > 1) {
              actionsHtml = `<div class="cn-actions-wrap"><button type="button" class="cn-btn cn-btn-sm${activeSlot?.id === slotId ? ' cn-btn-primary' : ''}" data-act="select-pond-slot" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}">${activeSlot?.id === slotId ? '已选此位' : '选此位投苗'}</button></div>`;
            } else if (slot.status === 'mature') {
              if (slot.readySizeType === 'king' && aq) {
                const sellGold = aq.sellPrice * 4;
                actionsHtml = `
                  <div class="cn-actions">
                    <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="harvest-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}" data-king="keep">留鱼王进图鉴</button>
                    <button type="button" class="cn-btn cn-btn-sm" data-act="harvest-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}" data-king="sell">卖鱼王 (+${fmtNum(sellGold)}金)</button>
                  </div>
                `;
              } else {
                const btnLabel = slot.readySizeType === 'giant' ? '收获巨型水产' : '收获';
                actionsHtml = `
                  <div class="cn-actions cn-actions-1">
                    <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="harvest-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}" data-king="keep">${btnLabel}</button>
                  </div>
                `;
              }
            } else if (slot.status === 'spoiled') {
              actionsHtml = `<div class="cn-actions cn-actions-1"><button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="clear-spoiled-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}">清理报废</button></div>`;
            }

            return `
              <div data-node-key="pond-slot:${escapeHtml(def.id)}:${slotId}" class="cn-row${rowCls}">
                <div class="cn-row-head">
                  <span class="cn-row-title">#${slotId + 1} ${aq ? escapeHtml(aq.name) : '空养殖位'}${ev ? ` <span class="cn-tag cn-tag-rare">${escapeHtml(ev.name)}</span>` : ''}</span>
                  ${badgeHtml}
                </div>
                ${slot.status === 'growing' || slot.status === 'mature' ? `<div class="cn-plot-prog"><i style="width:${progPct}%"></i></div>` : ''}
                <div class="cn-row-meta cn-num">${escapeHtml(metaParts.join(' · '))}</div>
                ${actionsHtml}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

  const poolFish = pState.unlocked
    ? Object.values(AQUATICS)
        .filter((a) => a.pool === poolId && (a.unlockLevel <= state.level || getTotalInventory(state, `fry_${a.id}`) > 0))
        .sort((a, b) => {
          if (a.unlockLevel !== b.unlockLevel) return a.unlockLevel - b.unlockLevel;
          const pa = Number(ITEMS[`fry_${a.id}`]?.buyPrice ?? a.fryPrice) || 0;
          const pb = Number(ITEMS[`fry_${b.id}`]?.buyPrice ?? b.fryPrice) || 0;
          return pa - pb;
        })
    : [];
  const selectedFish = poolFish.find((f) => f.id === uiState.pondFishId) || poolFish[0] || null;
  const acceptBaits = selectedFish ? selectedFish.acceptBaits : [];
  const selectedBait = acceptBaits.includes(uiState.pondBaitId) ? uiState.pondBaitId : (acceptBaits[0] || 'herb_bait');
  const baitNeed = selectedFish ? Math.max(1, Math.round(selectedFish.hours / 6)) : 1;
  const fryStock = selectedFish ? getAvailableInventory(state, `fry_${selectedFish.id}`) : 0;
  const baitStock = getAvailableInventory(state, selectedBait);
  const baitRecipes = Object.values(FEED_AND_BAIT_RECIPES).filter((r) => r.category === 'bait' && r.unlockLevel <= state.level);
  const baitOpen = Boolean(uiState.expanded?.pond_bait);
  const baitSummary = [...new Set(baitRecipes.map((r) => r.outputId))]
    .slice(0, 3)
    .map((bId) => `${BAITS[bId]?.name || ITEMS[bId]?.name || bId} ${getTotalInventory(state, bId)}`)
    .join(' · ');

  const hasPondToolCabinet = Boolean(state.furniture?.tool_cabinet?.built);
  const { pondByPool } = getRanchBadgeBreakdown(state, nowMs);

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-quick-strip">
          <span class="cn-strip-label cn-num cn-head-with-help">鱼王记录 ${fishKings.length} 条 <button type="button" class="cn-help-btn" data-act="open-guide" data-guide="pond" aria-label="鱼塘玩法说明">?</button></span>
          <div class="cn-strip-btns">
            ${hasPondToolCabinet ? `<button type="button" class="cn-mini-btn${matureCount > 0 ? ' is-good' : ' is-muted'}" data-act="harvest-all-ponds"${matureCount === 0 ? ' disabled' : ''}>全收 ${matureCount}</button>` : ''}
            <button type="button" class="cn-mini-btn is-gold" data-act="switch-tab" data-tab="shop" data-shop-cat="fry">买鱼苗</button>
          </div>
        </div>
        <div class="cn-chips">
          ${Object.values(POND_POOLS).map((p) => {
            const pCnt = pondByPool[p.id] || 0;
            const label = ponds[p.id]?.unlocked
              ? `${p.name}${pCnt > 0 ? ` (${pCnt})` : ''}`
              : `${p.name} (Lv.${p.unlockLevel})`;
            return `<button data-node-key="pond-choice:${escapeHtml(p.id)}" type="button" class="cn-chip${poolId === p.id ? ' is-active' : ''}${pCnt > 0 && poolId !== p.id ? ' has-alert' : ''}" data-act="select-pond-pool" data-pool-id="${p.id}">${escapeHtml(label)}</button>`;
          }).join('')}
        </div>
        ${fishKings.length > 0 ? `<div class="cn-muted">最新鱼王：${escapeHtml(fishKings[fishKings.length - 1].title)} (<span class="cn-num">${Math.max(1, Math.round(Number(fishKings[fishKings.length - 1].weightKg) || 0))}kg</span>)</div>` : ''}
        ${renderHusbandryStationNote(state, 'pond')}
        ${poolHtml}
      </div>

      ${pState.unlocked ? `
        <div class="cn-col-right">
          ${activeSlot && selectedFish ? `
            <div class="cn-sheet">
              <div class="cn-sheet-head">
                <span>投苗到 ${escapeHtml(def.name)} #${activeSlot.id + 1}</span>
                <small class="cn-num">${escapeHtml(formatClockTime(nowMs + Math.ceil(selectedFish.hours * HOUR_MS / pondSpeed), nowMs))} 熟</small>
              </div>
              <div class="cn-seed-row">
                ${poolFish.map((f) => `
                  <button data-node-key="fish:${escapeHtml(f.id)}" type="button" class="cn-seed-chip${f.id === selectedFish.id ? ' is-active' : ''}" data-act="select-pond-fish" data-fish-id="${escapeHtml(f.id)}">
                    <span>${escapeHtml(f.name)} (${f.hours}h)</span>
                    <span class="cn-seed-qty cn-num">苗 ${getAvailableInventory(state, `fry_${f.id}`)}</span>
                  </button>
                `).join('')}
              </div>
              <div class="cn-chips">
                ${acceptBaits.map((bId) => `
                  <button data-node-key="bait:${escapeHtml(bId)}" type="button" class="cn-chip${bId === selectedBait ? ' is-active' : ''}" data-act="select-pond-bait" data-bait-id="${escapeHtml(bId)}">
                    ${escapeHtml(BAITS[bId]?.name || bId)} (${getAvailableInventory(state, bId)})
                  </button>
                `).join('')}
              </div>
              <div class="cn-kv-list">
                <div class="cn-kv"><span class="cn-kv-k">可用苗 / 饵</span><span class="cn-kv-v cn-num">苗 ${fryStock}/1 · 饵 ${baitStock}/${baitNeed}</span></div>
              </div>
              ${canPondAutoRepeat ? `
                <label class="cn-toggle-row">
                  <span>牧渔大师驻场自动续投</span>
                  <input type="checkbox" data-input="pond-autorepeat" data-field-key="pond-autorepeat"${uiState.pondAutoRepeat ? ' checked' : ''} />
                </label>
              ` : ''}
              ${!dirty && selectedFish.hours * HOUR_MS > waterLeft * pondSpeed ? `<div class="cn-care-desc is-danger">本批中途需清塘 · ${escapeHtml(formatClockTime(nowMs + waterLeft, nowMs))}</div>` : ''}
              <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="stock-pond" data-fish-id="${selectedFish.id}" data-bait-id="${selectedBait}"${(dirty || fryStock < 1 || baitStock < baitNeed || selectedFish.unlockLevel > state.level) ? ' disabled' : ''}>
                ${dirty ? '请先清塘再投苗' : selectedFish.unlockLevel > state.level ? `需庄园 Lv.${selectedFish.unlockLevel} 才可投放` : `投放到 #${activeSlot.id + 1} 养殖位`}
              </button>
            </div>
          ` : ''}

          ${nextSlotCost !== null ? `
            <div class="cn-quick-strip">
              <span class="cn-strip-label cn-num">${emptySlots.length === 0 ? `已开 ${pState.maxSlots} 个位均在养` : `可扩建至 ${def.maxSlots} 个养殖位`}</span>
              <button type="button" class="cn-mini-btn is-gold" data-act="expand-pond-slot" data-pool-id="${def.id}"${state.gold < nextSlotCost ? ' disabled' : ''}>扩建第 ${pState.maxSlots + 1} 位 (${fmtNum(nextSlotCost)}金)</button>
            </div>
          ` : ''}

          ${baitRecipes.length > 0 ? `
            <div class="cn-sheet">
              <button type="button" class="cn-collapse-row" data-act="toggle-expand" data-key="pond_bait">
                <span>快捷制饵 · ${escapeHtml(baitSummary || '即时完成')}</span>
                <span>${baitOpen ? '收起' : '展开'}</span>
              </button>
              ${baitOpen ? `
                <div class="cn-list">
                  ${baitRecipes.map((r) => {
                    const ingHtml = renderIngredientLinks(state, r.ingredients);
                    const can1 = r.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
                    return `
                      <div data-node-key="bait-recipe:${escapeHtml(r.id)}" class="cn-row${can1 ? ' is-ready' : ''}">
                        <div class="cn-row-head">
                          <span class="cn-row-title">${escapeHtml(r.name || ITEMS[r.outputId]?.name)} ×${r.outputQty}</span>
                          <span class="cn-row-right cn-num">存 ${getTotalInventory(state, r.outputId)}</span>
                        </div>
                        <div class="cn-row-meta">${ingHtml}</div>
                        <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="craft-feed-bait" data-id="${r.id}" data-qty="1"${can1 ? '' : ' disabled'}>${can1 ? '制作 1 批' : '材料不足'}</button>
                      </div>
                    `;
                  }).join('')}
                </div>
              ` : ''}
            </div>
          ` : ''}
        </div>
      ` : ''}
    </div>
  `;
}

export function renderRanchPage(state, uiState, nowMs) {
  const sub = uiState.ranchSubtab === 'pond' ? 'pond' : (uiState.ranchSubtab === 'facilities' ? 'facilities' : 'ranch');
  const { count, cap, near, full } = getInsectBoxStatus(state);
  const breakdown = getRanchBadgeBreakdown(state, nowMs);
  const ranchBadge = breakdown.ranch > 0 ? ` (${breakdown.ranch})` : '';
  const pondBadge = breakdown.pond > 0 ? ` (${breakdown.pond})` : '';
  const facBadge = full ? ' (满)' : (near ? ` (${count}/${cap})` : '');

  return `
    <div class="cn-seg-tabs">
      <button type="button" class="cn-subtab${sub === 'ranch' ? ' is-active' : ''}${ranchBadge ? ' has-alert' : ''}" data-act="set-ranch-subtab" data-sub="ranch">牧场${escapeHtml(ranchBadge)}</button>
      <button type="button" class="cn-subtab${sub === 'pond' ? ' is-active' : ''}${pondBadge ? ' has-alert' : ''}" data-act="set-ranch-subtab" data-sub="pond">鱼塘${escapeHtml(pondBadge)}</button>
      <button type="button" class="cn-subtab${sub === 'facilities' ? ' is-active' : ''}${facBadge ? ' has-alert' : ''}" data-act="set-ranch-subtab" data-sub="facilities">设施${escapeHtml(facBadge)}</button>
    </div>
    ${sub === 'pond'
      ? renderPondSubpage(state, uiState, nowMs)
      : (sub === 'facilities'
        ? renderRanchFacilitiesSubpage(state, uiState, nowMs)
        : renderRanchAnimalsSubpage(state, uiState, nowMs))}
  `;
}
