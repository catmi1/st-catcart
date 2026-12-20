const query = new URL(import.meta.url).search;
const {
  getBatchOutputForHours, CROPS, FERTILIZERS, ANIMALS, ANIMAL_STAGES, ANIMAL_PERSONALITIES,
  INSECT_BOX_LEVELS, FEED_TROUGH_LEVELS, POND_POOLS, AQUATICS, BAITS, POND_EVENTS,
  FEED_AND_BAIT_RECIPES, ITEMS,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { formatClockTime, getTotalInventory, getAvailableInventory } = await import(new URL(`../engine.js${query}`, import.meta.url).href);
const { HOUR_MS, escapeHtml, clampPct, fmtNum } = await import(new URL(`./shared.js${query}`, import.meta.url).href);

/* ==========================================================================
 * Page 1: 菜园 (2 列实体地块格阵 + 点选芯片播种 + 默认折叠高级照料)
 * ========================================================================== */
export function renderFarmPage(state, uiState, nowMs) {
  const plots = state.plots || [];
  const total = plots.length;
  const emptyPlots = plots.filter((p) => p.status === 'empty');
  const matureCount = plots.filter((p) => p.status === 'mature').length;
  const dryCount = plots.filter((p) => p.status === 'growing' && p.waterLevel <= 0).length;
  const bugCount = plots.filter((p) => p.hasBug).length;
  const careNeedCount = dryCount + bugCount;
  const busyCount = total - emptyPlots.length;

  const activeEmpty = emptyPlots.find((p) => p.id === uiState.farmPlotId) || emptyPlots[0] || null;
  const filter = total >= 6 ? (uiState.farmFilter || 'all') : 'all';

  const visiblePlots = plots.filter((p) => {
    if (filter === 'ready') return p.status === 'mature' || p.status === 'withered';
    if (filter === 'care') return (p.status === 'growing' && p.waterLevel <= 0) || p.hasBug;
    if (filter === 'empty') return p.status === 'empty';
    return true;
  });

  const selectedPlot = plots.find((p) => p.id === uiState.farmPlotId) || null;

  const tilesHtml = visiblePlots.map((p) => {
    const pid = Number(p.id) || 0;
    const isSel = (activeEmpty && activeEmpty.id === p.id) || (selectedPlot && selectedPlot.id === p.id && p.status === 'growing');
    let tileCls = 'cn-plot-tile';
    let act = 'select-farm-plot';
    let pillHtml = '<span class="cn-tag">待播种</span>';
    let nameText = '空地 · 待播种';
    let subText = '下方点作物即可下种';
    let progHtml = '';

    if (p.status === 'empty') {
      tileCls += isSel ? ' is-selected' : ' is-empty';
      pillHtml = isSel ? '<span class="cn-tag cn-tag-rare">已选中</span>' : '<span class="cn-tag">空地</span>';
    } else if (p.status === 'growing') {
      const crop = CROPS[p.cropId];
      const totalMs = Math.max(1, (Number(p.batchHours) || 1) * HOUR_MS);
      const pct = clampPct(((Number(p.grownMs) || 0) / totalMs) * 100);
      nameText = `${crop?.name || p.cropId} (${p.batchHours}h)`;
      progHtml = `<div class="cn-plot-prog"><i style="width:${pct}%"></i></div>`;

      if (p.waterLevel <= 0) {
        tileCls += ' is-danger';
        act = 'water-plot';
        pillHtml = '<span class="cn-tag cn-tag-danger">缺水</span>';
        subText = '停长 · 点此浇水';
      } else if (p.hasBug) {
        tileCls += ' is-danger';
        act = 'debug-plot';
        pillHtml = '<span class="cn-tag cn-tag-danger">生虫</span>';
        subText = '减产 · 点此除虫';
      } else {
        if (isSel) tileCls += ' is-selected';
        const remMs = Math.max(0, totalMs - (Number(p.grownMs) || 0));
        pillHtml = `<span class="cn-tag">${p.autoRepeat ? '续种' : '生长中'}</span>`;
        subText = `${formatClockTime(nowMs + remMs, nowMs)} 熟`;
      }
    } else if (p.status === 'mature') {
      const crop = CROPS[p.cropId];
      const baseOut = getBatchOutputForHours(p.batchHours || 1);
      tileCls += ' is-ready';
      act = 'harvest-plot';
      pillHtml = '<span class="cn-tag cn-tag-ok">可收获</span>';
      nameText = `${crop?.name || p.cropId} ×${baseOut}`;
      progHtml = '<div class="cn-plot-prog"><i style="width:100%"></i></div>';
      subText = `${formatClockTime(p.witherAt, nowMs)} 枯 · 点此收`;
    } else if (p.status === 'withered') {
      const crop = CROPS[p.cropId];
      tileCls += ' is-danger';
      act = 'clear-withered-plot';
      pillHtml = '<span class="cn-tag cn-tag-danger">枯萎</span>';
      nameText = `${crop?.name || p.cropId} · 已枯萎`;
      subText = '点此清理地块';
    }

    return `
      <button data-node-key="plot:${escapeHtml(pid)}" type="button" class="${tileCls}" data-act="${act}" data-plot-id="${pid}">
        <div class="cn-plot-top">
          <span class="cn-plot-id cn-num">#${pid + 1} 地块</span>
          ${pillHtml}
        </div>
        <div class="cn-plot-name">${escapeHtml(nameText)}</div>
        ${progHtml}
        <div class="cn-plot-sub cn-num">${escapeHtml(subText)}</div>
      </button>
    `;
  }).join('');

  // 选中生长中地块时的快捷单块开关（如自动续种）
  const growingInspectorHtml = selectedPlot && selectedPlot.status === 'growing'
    ? `
      <div class="cn-entity-card">
        <div class="cn-entity-top">
          <span class="cn-entity-title cn-num">#${selectedPlot.id + 1} ${escapeHtml(CROPS[selectedPlot.cropId]?.name || '')}</span>
          <div class="cn-strip-btns">
            ${selectedPlot.waterLevel <= 0 ? `<button type="button" class="cn-mini-btn is-danger" data-act="water-plot" data-plot-id="${selectedPlot.id}">浇水</button>` : ''}
            ${selectedPlot.hasBug ? `<button type="button" class="cn-mini-btn is-danger" data-act="debug-plot" data-plot-id="${selectedPlot.id}">除虫</button>` : ''}
            <button type="button" class="cn-mini-btn${selectedPlot.autoRepeat ? ' is-gold' : ''}" data-act="toggle-plot-repeat" data-plot-id="${selectedPlot.id}" data-val="${selectedPlot.autoRepeat ? '0' : '1'}">${selectedPlot.autoRepeat ? '已设自动续种' : '设自动续种'}</button>
          </div>
        </div>
      </div>
    `
    : '';

  // 播种卡片数据
  const unlockedCrops = Object.values(CROPS).filter((c) => c.unlockLevel <= state.level || getTotalInventory(state, `seed_${c.id}`) > 0);
  const stockedCrops = unlockedCrops.filter((c) => getTotalInventory(state, `seed_${c.id}`) > 0);
  const selectedCrop = CROPS[uiState.farmCropId] || stockedCrops[0] || unlockedCrops[0] || CROPS.wheat;

  const chipCrops = uiState.farmAllCropsOpen
    ? unlockedCrops
    : (() => {
        const list = [...stockedCrops];
        if (!list.some((c) => c.id === selectedCrop.id)) list.push(selectedCrop);
        if (list.length === 0) return unlockedCrops.slice(0, 4);
        return list;
      })();

  const batches = selectedCrop.batches || [selectedCrop.baseHours];
  const selectedBatch = batches.includes(Number(uiState.farmBatchHours)) ? Number(uiState.farmBatchHours) : batches[0];
  const expectedOut = getBatchOutputForHours(selectedBatch);
  const fert = uiState.farmFertId ? FERTILIZERS[uiState.farmFertId] : null;
  const fertBonusOut = fert?.yieldBonus ? Math.round(expectedOut * (1 + fert.yieldBonus)) : expectedOut;
  const seedStock = getTotalInventory(state, `seed_${selectedCrop.id}`);
  const antiBugStock = getTotalInventory(state, 'anti_bug_powder');

  const advTags = [];
  if (fert) advTags.push(fert.name);
  if (uiState.farmAntiBug) advTags.push('防虫粉');
  if (uiState.farmAutoRepeat) advTags.push('自动续种');
  const advSummary = advTags.length > 0 ? advTags.join('·') : '未启用';

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-quick-strip">
          <span class="cn-strip-label cn-num">菜地 ${busyCount}/${total} 块${emptyPlots.length > 0 ? ` · 空 ${emptyPlots.length}` : ''}</span>
          <div class="cn-strip-btns">
            <button type="button" class="cn-mini-btn${matureCount > 0 ? ' is-good' : ' is-muted'}" data-act="harvest-all-plots"${matureCount === 0 ? ' disabled' : ''}>全收 <span class="cn-num">${matureCount}</span></button>
            <button type="button" class="cn-mini-btn${careNeedCount > 0 ? ' is-danger' : ' is-muted'}" data-act="care-all-plots"${careNeedCount === 0 ? ' disabled' : ''}>全照料</button>
            <button type="button" class="cn-mini-btn is-gold" data-act="switch-tab" data-tab="shop" data-shop-cat="seed">买种子</button>
          </div>
        </div>

        ${total >= 6 ? `
          <div class="cn-chips">
            ${[
              ['all', `全部 ${total}`],
              ['ready', `可收/枯 ${matureCount + plots.filter((p) => p.status === 'withered').length}`],
              ['care', `待照料 ${careNeedCount}`],
              ['empty', `空地 ${emptyPlots.length}`],
            ].map(([k, lbl]) => `
              <button type="button" class="cn-chip${filter === k ? ' is-active' : ''}" data-act="set-farm-filter" data-filter="${k}">${lbl}</button>
            `).join('')}
          </div>
        ` : ''}

        <div class="cn-plot-grid">
          ${tilesHtml || '<div class="cn-empty">当前筛选下暂无地块</div>'}
        </div>

        ${growingInspectorHtml}
      </div>

      <div class="cn-col-right">
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>${activeEmpty ? `播种到 #${activeEmpty.id + 1} 空地` : '播种配置（暂无空地）'}</span>
            <small class="cn-num">${escapeHtml(formatClockTime(nowMs + selectedBatch * HOUR_MS, nowMs))} 熟 · 产${fertBonusOut}</small>
          </div>

          <div class="cn-seed-row">
            ${chipCrops.map((c) => {
              const cnt = getTotalInventory(state, `seed_${c.id}`);
              const on = c.id === selectedCrop.id;
              return `
                <button data-node-key="crop:${escapeHtml(c.id)}" type="button" class="cn-seed-chip${on ? ' is-active' : ''}" data-act="select-farm-crop" data-crop-id="${escapeHtml(c.id)}">
                  <span>${escapeHtml(c.name)}${c.rare ? '★' : ''}</span>
                  <span class="cn-seed-qty cn-num">剩 ${cnt}</span>
                </button>
              `;
            }).join('')}
          </div>

          ${unlockedCrops.length > chipCrops.length || uiState.farmAllCropsOpen ? `
            <button type="button" class="cn-collapse-row" data-act="toggle-farm-all-crops">
              <span>${uiState.farmAllCropsOpen ? '仅看有库存种子' : `展开全部已解锁作物 (${unlockedCrops.length})`}</span>
              <span>${uiState.farmAllCropsOpen ? '收起 ▾' : '展开 ▸'}</span>
            </button>
          ` : ''}

          <div class="cn-batch-grid cn-num">
            ${batches.map((h) => `
              <button type="button" class="cn-batch-pill${selectedBatch === h ? ' is-active' : ''}" data-act="set-farm-batch" data-hours="${h}">
                <b>${h}h</b><span>产${getBatchOutputForHours(h)}</span>
              </button>
            `).join('')}
          </div>

          <button type="button" class="cn-collapse-row" data-act="toggle-farm-advanced">
            <span>高级照料（肥料 · 防虫 · 自动续种）</span>
            <span>${escapeHtml(advSummary)} ${uiState.farmAdvancedOpen ? '▾' : '▸'}</span>
          </button>

          ${uiState.farmAdvancedOpen ? `
            <div class="cn-row-expand">
              <div class="cn-chips">
                <button type="button" class="cn-chip${!uiState.farmFertId ? ' is-active' : ''}" data-act="select-farm-fert" data-fert-id="">不施肥</button>
                ${Object.values(FERTILIZERS).map((f) => {
                  const cnt = getTotalInventory(state, f.id);
                  return `
                    <button data-node-key="fert:${escapeHtml(f.id)}" type="button" class="cn-chip${uiState.farmFertId === f.id ? ' is-active' : ''}" data-act="select-farm-fert" data-fert-id="${escapeHtml(f.id)}" title="${escapeHtml(f.desc)}">
                      ${escapeHtml(f.name)} (${cnt})
                    </button>
                  `;
                }).join('')}
              </div>
              ${fert ? `<div class="cn-muted">${escapeHtml(fert.desc)}</div>` : ''}
              <label class="cn-toggle-row">
                <span>喷施防虫粉 (库存 <span class="cn-num">${antiBugStock}</span>)</span>
                <input type="checkbox" data-input="farm-antibug" data-field-key="farm-antibug"${uiState.farmAntiBug ? ' checked' : ''} />
              </label>
              <label class="cn-toggle-row">
                <span>驻场大师自动续种</span>
                <input type="checkbox" data-input="farm-autorepeat" data-field-key="farm-autorepeat"${uiState.farmAutoRepeat ? ' checked' : ''} />
              </label>
              ${matureCount > 0 ? `
                <button type="button" class="cn-btn cn-btn-sm" data-act="harvest-all-replant">一键收并续种 (${matureCount}块)</button>
              ` : ''}
            </div>
          ` : ''}

          <div class="cn-cta-row">
            <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="plant-selected"${(!activeEmpty || seedStock <= 0) ? ' disabled' : ''}>
              ${activeEmpty ? `播进 #${activeEmpty.id + 1} 空地` : '暂无空地'}
            </button>
            <button type="button" class="cn-btn cn-btn-lg" data-act="plant-all-empty"${(emptyPlots.length === 0 || seedStock <= 0) ? ' disabled' : ''}>
              一键播满 (${Math.min(emptyPlots.length, seedStock)}块)
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

/* ==========================================================================
 * Page 2: 牧渔 (空态友好开局引导 + 实体卡片 + 折叠槽设置 + 鱼塘芯片)
 * ========================================================================== */
function renderRanchTroughSheet(state, uiState) {
  const troughDef = FEED_TROUGH_LEVELS[(state.feedTroughLevel || 1) - 1] || FEED_TROUGH_LEVELS[0];
  const nextTrough = FEED_TROUGH_LEVELS[state.feedTroughLevel || 1] || null;
  const ruleSpeciesId = ANIMALS[uiState.ranchRuleSpecies] ? uiState.ranchRuleSpecies : 'chicken';
  const rule = state.animalFeedRules?.[ruleSpeciesId] || {
    preferInventory: true,
    allowSubstitute: true,
    autoBuy: false,
    maxDailySpend: 200,
    minReserveGold: 100,
  };
  const feedRecipes = Object.values(FEED_AND_BAIT_RECIPES).filter((r) => r.category === 'feed' && r.unlockLevel <= state.level);

  return `
    <div class="cn-sheet" data-ranch-trough="1">
      <div class="cn-sheet-head">
        <span>饲料槽与自动补买设置</span>
        <small class="cn-num">${escapeHtml(troughDef.name)} (${troughDef.hours}h)</small>
      </div>
      <div class="cn-kv">
        <span class="cn-kv-k">自动饲料槽上限 <span class="cn-num">${troughDef.hours} 小时</span></span>
        ${nextTrough ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="upgrade-feed-trough"${state.gold < nextTrough.upgradeCost ? ' disabled' : ''}>升级至 ${nextTrough.hours}h (${fmtNum(nextTrough.upgradeCost)}金)</button>` : '<span class="cn-tag cn-tag-ok">已满级</span>'}
      </div>

      <div class="cn-muted">规则适用物种：</div>
      <div class="cn-chips">
        ${Object.values(ANIMALS).filter((a) => a.unlockLevel <= state.level || state.unlockedSpecies?.includes(a.id)).map((a) => `
          <button data-node-key="rule:${escapeHtml(a.id)}" type="button" class="cn-chip${a.id === ruleSpeciesId ? ' is-active' : ''}" data-act="select-ranch-rule-species" data-species-id="${escapeHtml(a.id)}">${escapeHtml(a.name)}</button>
        `).join('')}
      </div>

      <label class="cn-toggle-row">
        <span>启用自动补买口粮（${escapeHtml(ANIMALS[ruleSpeciesId]?.name || ruleSpeciesId)}）</span>
        <input type="checkbox" data-input="ranch-autobuy" data-field-key="ranch-autobuy:${escapeHtml(ruleSpeciesId)}"${rule.autoBuy ? ' checked' : ''} />
      </label>
      <label class="cn-toggle-row">
        <span>库存优先且允许替代口粮</span>
        <input type="checkbox" data-input="ranch-allowsub" data-field-key="ranch-allowsub:${escapeHtml(ruleSpeciesId)}"${rule.allowSubstitute ? ' checked' : ''} />
      </label>
      <div class="cn-stats cn-stats-2">
        <label class="cn-stat">
          <span class="cn-stat-label">每日预算上限 (金)</span>
          <input type="number" class="cn-input cn-num" min="0" step="50" value="${escapeHtml(uiState.ranchDailySpendDraftBySpecies?.[ruleSpeciesId] ?? (Number.isFinite(Number(rule.maxDailySpend)) ? Number(rule.maxDailySpend) : 200))}" data-input="ranch-daily-spend" data-species-id="${escapeHtml(ruleSpeciesId)}" data-field-key="ranch-daily-spend:${escapeHtml(ruleSpeciesId)}" />
        </label>
        <label class="cn-stat">
          <span class="cn-stat-label">账户保底金 (金)</span>
          <input type="number" class="cn-input cn-num" min="0" step="50" value="${escapeHtml(uiState.ranchMinReserveDraftBySpecies?.[ruleSpeciesId] ?? (Number.isFinite(Number(rule.minReserveGold)) ? Number(rule.minReserveGold) : 100))}" data-input="ranch-min-reserve" data-species-id="${escapeHtml(ruleSpeciesId)}" data-field-key="ranch-min-reserve:${escapeHtml(ruleSpeciesId)}" />
        </label>
      </div>

      ${feedRecipes.length > 0 ? `
        <div class="cn-sheet-head" style="padding-top:4px;">
          <span>快捷制作饲料</span>
          <small>即时完成</small>
        </div>
        <div class="cn-list">
          ${feedRecipes.map((r) => {
            const ingStr = r.ingredients.map((i) => `${ITEMS[i.id]?.name}×${i.qty}(${getAvailableInventory(state, i.id)})`).join(' + ');
            const can1 = r.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
            const can5 = r.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty * 5);
            return `
              <div data-node-key="feed:${escapeHtml(r.id)}" class="cn-row">
                <div class="cn-row-head">
                  <span class="cn-row-title">${escapeHtml(r.name)} → ×${r.outputQty}</span>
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
      ` : ''}
    </div>
  `;
}

function renderRanchSubpage(state, uiState, nowMs) {
  const animals = state.animals || [];
  const troughDef = FEED_TROUGH_LEVELS[(state.feedTroughLevel || 1) - 1] || FEED_TROUGH_LEVELS[0];
  const box = state.insectBox || { unlocked: false, level: 1, count: 0, lastProducedAt: nowMs };
  const boxDef = INSECT_BOX_LEVELS[(box.level || 1) - 1] || INSECT_BOX_LEVELS[0];
  const nextBox = INSECT_BOX_LEVELS[box.level || 1] || null;
  const boxCap = boxDef.cap + ((state.expeditions?.maps?.shallow_creek?.exploration || 0) >= 100 ? 8 : 0);

  // 空牧场友好开局引导
  if (animals.length === 0) {
    const canBuyChicken = state.gold >= ANIMALS.chicken.buyPrice && animals.length < state.ranchCapacity;
    return `
      <div class="cn-empty-hero">
        <div class="cn-empty-hero-title">牧场还是空的（<span class="cn-num">0 / ${state.ranchCapacity}</span> 栏位）</div>
        <div class="cn-empty-hero-desc">养动物可稳定产出蛋、奶、毛绒，内置 48h 产槽不用频繁上线收；买完首只后这里会展示每只动物的饱食与收产卡片。</div>
        <div class="cn-empty-hero-perk">开局福利：首次买新物种送 48h 专属口粮 · 买鸡免费送诱虫箱</div>
        <div class="cn-actions">
          <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="buy-animal" data-id="chicken"${canBuyChicken ? '' : ' disabled'}>买芦花鸡 (120金)</button>
          <button type="button" class="cn-btn cn-btn-lg" data-act="switch-tab" data-tab="shop" data-shop-cat="animal">去动物商店</button>
        </div>
      </div>

      <div class="cn-sheet">
        <div class="cn-sheet-head"><span>1 分钟上手节奏</span><small>随时可在「更多」看</small></div>
        <div class="cn-entity-meta"><span>① 菜园种小麦 / 白菜</span><span>1h 成熟</span></div>
        <div class="cn-entity-meta"><span>② 牧场买鸡得鸡蛋＋诱虫箱</span><span>每 2h 产蛋</span></div>
        <div class="cn-entity-meta"><span>③ 餐厅炒菜卖金币、养咪芽代班</span><span>离线照常结算</span></div>
      </div>

      <button type="button" class="cn-collapse-row" data-act="toggle-ranch-trough">
        <span>⚙ 饲料槽升级与自动补买设置</span>
        <span>${uiState.ranchTroughOpen ? '收起 ▾' : '展开 ▸'}</span>
      </button>
      ${uiState.ranchTroughOpen ? renderRanchTroughSheet(state, uiState) : ''}
    `;
  }

  let minFedMs = Infinity;
  let pendingTotal = 0;
  for (const a of animals) {
    if (a.fedUntilMs < minFedMs) minFedMs = a.fedUntilMs;
    pendingTotal += (a.pendingProducts?.normal || 0) + (a.pendingProducts?.fine || 0) + (a.pendingProducts?.prime || 0);
  }

  const bySpecies = new Map();
  for (const a of animals) {
    if (!bySpecies.has(a.speciesId)) bySpecies.set(a.speciesId, []);
    bySpecies.get(a.speciesId).push(a);
  }

  const speciesHtml = [...bySpecies.entries()].map(([spId, list]) => {
    const sp = ANIMALS[spId];
    const prodName = ITEMS[sp?.productId]?.name || '产物';
    const expKey = `ranch:${spId}`;
    const isExpanded = Boolean(uiState.expanded[expKey]);
    const spPending = list.reduce((s, a) => s + (a.pendingProducts?.normal || 0) + (a.pendingProducts?.fine || 0) + (a.pendingProducts?.prime || 0), 0);
    const spMinFed = Math.min(...list.map((a) => Number(a.fedUntilMs) || 0));
    const remainFeedHours = Math.max(0, Math.round((spMinFed - nowMs) / HOUR_MS));
    const fedPct = clampPct((remainFeedHours / Math.max(1, troughDef.hours)) * 100);
    const avgClean = Math.round(list.reduce((s, a) => s + (a.cleanliness ?? 100), 0) / list.length);
    const spSick = list.filter((a) => a.sick).length;
    const spHungry = list.filter((a) => a.hungrySinceMs).length;
    const activeProduceTimes = list
      .filter((a) => !a.agedOut && !a.hungrySinceMs && Number.isFinite(Number(a.nextProduceAt)))
      .map((a) => Number(a.nextProduceAt));
    const spMinNextProd = activeProduceTimes.length > 0 ? Math.min(...activeProduceTimes) : null;

    const detailHtml = isExpanded ? `
      <div class="cn-row-expand">
        ${list.map((a) => {
          const stage = ANIMAL_STAGES[a.stage] || ANIMAL_STAGES.young;
          const stageLabel = a.agedOut
            ? '养老期(50%)'
            : (a.stage === 'elder' ? '老年期(75%)' : stage.name);
          const pers = ANIMAL_PERSONALITIES[a.personality] || {};
          const pend = (a.pendingProducts?.normal || 0) + (a.pendingProducts?.fine || 0) + (a.pendingProducts?.prime || 0);
          const renameDraft = uiState.animalRenameMap?.[a.uid] ?? a.name;
          const produceLabel = a.hungrySinceMs
            ? '断粮停产'
            : `${a.agedOut ? '养老期(超寿命上限50%) · ' : (a.stage === 'elder' ? '老年期(75%) · ' : '')}下次产出 ${formatClockTime(a.nextProduceAt, nowMs)}`;
          return `
            <div data-node-key="animal:${escapeHtml(a.uid)}" class="cn-card cn-card-muted">
              <div class="cn-row-head">
                <span class="cn-row-title">${escapeHtml(a.name)} <span class="cn-tag">${escapeHtml(stageLabel)}</span> <span class="cn-tag">${escapeHtml(pers.name || a.personality)}</span></span>
                <span class="cn-tag ${a.sick ? 'cn-tag-danger' : 'cn-tag-ok'}">${a.sick ? '生病' : '健康'}</span>
              </div>
              <div class="cn-row-meta cn-num">
                <span>清洁 ${Math.round(a.cleanliness ?? 100)}%</span>
                <span>待收 ${pend}</span>
                <span>口粮至 ${escapeHtml(formatClockTime(a.fedUntilMs, nowMs))}</span>
                <span>${escapeHtml(produceLabel)}</span>
              </div>
              ${a.hungrySinceMs ? `<div class="cn-tag cn-tag-danger cn-num">断粮！离场期限 ${escapeHtml(formatClockTime(a.hungrySinceMs + 24 * HOUR_MS, nowMs))}</div>` : ''}
              <div class="cn-kv">
                <input type="text" class="cn-input" maxlength="14" value="${escapeHtml(renameDraft)}" data-input="animal-rename" data-uid="${escapeHtml(a.uid)}" data-field-key="animal-rename:${escapeHtml(a.uid)}" placeholder="输入新名称" />
                <button type="button" class="cn-btn cn-btn-sm" data-act="rename-animal" data-uid="${escapeHtml(a.uid)}">改名</button>
              </div>
              <div class="cn-actions-wrap">
                <button type="button" class="cn-btn cn-btn-sm" data-act="feed-animal" data-uid="${escapeHtml(a.uid)}">喂食</button>
                <button type="button" class="cn-btn cn-btn-sm" data-act="clean-animal" data-uid="${escapeHtml(a.uid)}">清洁</button>
                <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="collect-animal" data-uid="${escapeHtml(a.uid)}"${pend === 0 ? ' disabled' : ''}>收产 (${pend})</button>
                ${a.sick ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="heal-animal" data-uid="${escapeHtml(a.uid)}">治病</button>` : ''}
                <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="retire-animal" data-uid="${escapeHtml(a.uid)}">安置</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    ` : '';

    return `
      <div data-node-key="species:${escapeHtml(spId)}" class="cn-entity-card${spPending > 0 ? ' is-ready' : ''}${spSick > 0 || spHungry > 0 ? ' is-danger' : ''}">
        <div class="cn-entity-top">
          <span class="cn-entity-title">${escapeHtml(sp?.name || spId)} <span class="cn-num">×${list.length}</span></span>
          ${spSick > 0
            ? `<span class="cn-tag cn-tag-danger cn-num">生病 ${spSick}</span>`
            : (spHungry > 0
              ? `<span class="cn-tag cn-tag-danger cn-num">断粮 ${spHungry}</span>`
              : `<span class="cn-tag ${spPending > 0 ? 'cn-tag-ok' : ''} cn-num">待收${escapeHtml(prodName)} ×${spPending}</span>`)}
        </div>
        <div class="cn-plot-prog"><i style="width:${fedPct}%"></i></div>
        <div class="cn-entity-meta cn-num">
          <span>饱食余 ${remainFeedHours}h · ${escapeHtml(formatClockTime(spMinFed, nowMs))}</span>
          <span>清洁 ${avgClean}%${spMinNextProd !== null ? ` · 下次 ${escapeHtml(formatClockTime(spMinNextProd, nowMs))}` : ''}</span>
        </div>
        <div class="cn-entity-foot">
          <div class="cn-strip-btns">
            <button type="button" class="cn-mini-btn${spPending > 0 ? ' is-gold' : ' is-muted'}" data-act="collect-species-animals" data-species-id="${escapeHtml(spId)}"${spPending === 0 ? ' disabled' : ''}>收${escapeHtml(prodName)}</button>
            <button type="button" class="cn-mini-btn" data-act="feed-species-animals" data-species-id="${escapeHtml(spId)}">喂食</button>
          </div>
          <button type="button" class="cn-mini-btn is-muted" data-act="toggle-expand" data-key="${escapeHtml(expKey)}">${isExpanded ? '收起个体 ▾' : `展开个体 (${list.length}) ▸`}</button>
        </div>
        ${detailHtml}
      </div>
    `;
  }).join('');

  const insectBoxHtml = box.unlocked ? `
    <div data-node-key="insect-box" class="cn-entity-card">
      <div class="cn-entity-top">
        <span class="cn-entity-title">${escapeHtml(boxDef.name)} Lv.${box.level}</span>
        <span class="cn-tag cn-tag-rare cn-num">存虫 ${box.count} / ${boxCap}</span>
      </div>
      <div class="cn-entity-meta cn-num">
        <span>下次产虫 ${escapeHtml(formatClockTime(box.lastProducedAt + 6 * HOUR_MS, nowMs))} (+${boxDef.per6h})</span>
        <span>禽类自动优先取用</span>
      </div>
      <div class="cn-entity-foot">
        <button type="button" class="cn-mini-btn${box.count > 0 ? ' is-gold' : ' is-muted'}" data-act="collect-insect-box"${box.count <= 0 ? ' disabled' : ''}>收入仓库 (${box.count || 0})</button>
        ${nextBox
          ? `<button type="button" class="cn-mini-btn" data-act="upgrade-insect-box"${state.gold < nextBox.upgradeCost ? ' disabled' : ''}>升级箱体 (${fmtNum(nextBox.upgradeCost)}金)</button>`
          : '<span class="cn-tag cn-tag-ok">已满级</span>'}
      </div>
    </div>
  ` : '';

  const openSlotBanner = animals.length < state.ranchCapacity ? `
    <div class="cn-entity-card">
      <div class="cn-entity-top">
        <span class="cn-entity-title">还有 <span class="cn-num">${state.ranchCapacity - animals.length}</span> 个空牧栏（可买奶牛/鸭/兔）</span>
        <button type="button" class="cn-mini-btn is-gold" data-act="switch-tab" data-tab="shop" data-shop-cat="animal">去买动物</button>
      </div>
    </div>
  ` : '';

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-quick-strip">
          <span class="cn-strip-label cn-num">最短余粮 ${escapeHtml(formatClockTime(minFedMs, nowMs))}</span>
          <div class="cn-strip-btns">
            <button type="button" class="cn-mini-btn${pendingTotal > 0 ? ' is-gold' : ' is-muted'}" data-act="collect-all-animals"${pendingTotal === 0 ? ' disabled' : ''}>全收 <span class="cn-num">${pendingTotal}</span></button>
            <button type="button" class="cn-mini-btn" data-act="feed-all-animals">全喂</button>
            <button type="button" class="cn-mini-btn" data-act="clean-all-animals">全洗</button>
            <button type="button" class="cn-mini-btn${uiState.ranchTroughOpen ? ' is-gold' : ''}" data-act="toggle-ranch-trough">⚙ 槽设置</button>
          </div>
        </div>
        <div class="cn-entity-list">
          ${speciesHtml}
          ${insectBoxHtml}
          ${openSlotBanner}
        </div>
      </div>

      ${uiState.ranchTroughOpen ? `<div class="cn-col-right">${renderRanchTroughSheet(state, uiState)}</div>` : ''}
    </div>
  `;
}

function renderPondSubpage(state, uiState, nowMs) {
  const ponds = state.ponds || {};
  const fishKings = state.expeditions?.permanentDiscoveries?.fishKings || [];

  if ((state.level || 1) < 2 && !ponds.shallow?.unlocked) {
    return `
      <div class="cn-empty-hero">
        <div class="cn-empty-hero-title">鱼塘将在庄园 Lv.2 自动开放</div>
        <div class="cn-empty-hero-desc">包含浅水池（Lv.2）、活水塘（Lv.5）和深水咸水池（Lv.7）共 15 种水产，还能钓出永久收藏的「鱼王」记录！</div>
        <div class="cn-empty-hero-perk">先在菜园种下第一批作物并交付委托，很快就能升到 Lv.2</div>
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

  const poolsHtml = Object.values(POND_POOLS).map((def) => {
    const pState = ponds[def.id];
    const nextSlotCost = pState.maxSlots < def.maxSlots ? def.slotCosts[pState.maxSlots] : null;
    const slotsHtml = !pState.unlocked
      ? `
        <div class="cn-kv">
          <span class="cn-kv-k">需 Lv.${def.unlockLevel} · 开启费 ${fmtNum(def.unlockCost)} 金</span>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="unlock-pond" data-pool-id="${def.id}"${(state.level < def.unlockLevel || state.gold < def.unlockCost) ? ' disabled' : ''}>开启${escapeHtml(def.name)}</button>
        </div>
      `
      : (pState.slots || []).map((slot) => {
          const aq = slot.fishId ? AQUATICS[slot.fishId] : null;
          const bait = slot.baitId ? BAITS[slot.baitId] : null;
          const ev = slot.eventTriggered ? POND_EVENTS.find((e) => e.id === slot.eventTriggered) : null;
          let statusLine = '空闲';
          let dirtySubLine = '';
          let rowCls = '';
          const slotId = Number(slot.id) || 0;
          const isDirty = slot.dirtySinceMs !== null && slot.dirtySinceMs !== undefined;
          const baseDirtyHours = Math.max(6, (Number(slot.batchHours) || 2) * 0.6);
          const purifierHours = Math.max(24, baseDirtyHours * 2);
          const purifierAvail = getAvailableInventory(state, 'water_purifier');
          let progPct = 0;

          if (slot.status === 'growing') {
            const totalMs = Math.max(1, (Number(slot.batchHours) || 2) * HOUR_MS);
            progPct = clampPct(((Number(slot.grownMs) || 0) / totalMs) * 100);
            if (isDirty) {
              rowCls = ' is-danger';
              const penaltyAt = Number(slot.dirtySinceMs) + 24 * HOUR_MS;
              const spoilAt = Number(slot.dirtySinceMs) + 48 * HOUR_MS;
              const past24h = nowMs >= penaltyAt || slot.dirtyYieldPenalty;
              statusLine = `水质恶化 · 报废 ${formatClockTime(spoilAt, nowMs)}`;
              dirtySubLine = past24h
                ? `已触发减产30% · 48h报废期限 ${formatClockTime(spoilAt, nowMs)}`
                : `24h减产期限 ${formatClockTime(penaltyAt, nowMs)} · 48h报废期限 ${formatClockTime(spoilAt, nowMs)}`;
            } else {
              const remMs = Math.max(0, totalMs - (Number(slot.grownMs) || 0));
              statusLine = `成熟 ${formatClockTime(nowMs + remMs, nowMs)} · 净水至 ${formatClockTime(slot.nextDirtyAt, nowMs)}`;
            }
          } else if (slot.status === 'mature') {
            progPct = 100;
            rowCls = ' is-ready';
            statusLine = `已成熟 · 报废 ${formatClockTime(slot.spoilAt, nowMs)}`;
          } else if (slot.status === 'spoiled') {
            rowCls = ' is-danger';
            statusLine = '已报废';
          }

          return `
            <div data-node-key="pond-slot:${escapeHtml(def.id)}:${escapeHtml(slotId)}" class="cn-entity-card${rowCls}">
              <div class="cn-entity-top">
                <span class="cn-entity-title">#${slotId + 1} ${aq ? escapeHtml(aq.name) : '空养殖位'}</span>
                <span class="cn-row-right cn-num">${escapeHtml(statusLine)}</span>
              </div>
              ${slot.status === 'growing' || slot.status === 'mature' ? `<div class="cn-plot-prog"><i style="width:${progPct}%"></i></div>` : ''}
              <div class="cn-entity-meta">
                ${bait ? `<span>用饵:${escapeHtml(bait.name)}</span>` : ''}
                ${slot.status !== 'empty' ? `<span class="cn-num">水质 ${Math.round(clampPct(slot.waterQuality ?? 100))}%</span>` : ''}
                ${dirtySubLine ? `<span class="cn-tag cn-tag-danger cn-num">${escapeHtml(dirtySubLine)}</span>` : ''}
                ${ev ? `<span class="cn-tag cn-tag-rare">${escapeHtml(ev.name)}</span>` : ''}
              </div>
              <div class="cn-actions-wrap">
                ${slot.status === 'empty' ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="select-pond-slot" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}">选此位投苗</button>` : ''}
                ${slot.status === 'growing' ? `
                  <button type="button" class="cn-btn cn-btn-sm" data-act="clean-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}"${isDirty ? '' : ' disabled'} title="${isDirty ? '免费清塘换水' : '水质良好，无需免费清塘'}">${isDirty ? '清塘换水' : '水质良好'}</button>
                  <button type="button" class="cn-btn cn-btn-sm" data-act="clean-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}" data-purifier="1"${purifierAvail <= 0 ? ' disabled' : ''}>${isDirty ? `净水剂清塘(至${escapeHtml(formatClockTime(nowMs + purifierHours * HOUR_MS, nowMs))})` : `净水剂保养(延至${escapeHtml(formatClockTime(nowMs + purifierHours * HOUR_MS, nowMs))})`}</button>
                ` : ''}
                ${slot.status === 'mature' ? `
                  <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="harvest-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}" data-king="keep">收获</button>
                  <button type="button" class="cn-btn cn-btn-sm" data-act="harvest-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}" data-king="sell">鱼王售出</button>
                ` : ''}
                ${slot.status === 'spoiled' ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="clear-spoiled-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}">清理报废</button>` : ''}
              </div>
            </div>
          `;
        }).join('');

    return `
      <div data-node-key="pool:${escapeHtml(def.id)}" class="cn-sheet">
        <div class="cn-sheet-head">
          <span>${escapeHtml(def.name)}</span>
          <small class="cn-num">${pState.unlocked ? `${pState.maxSlots}/${def.maxSlots} 位` : '未开放'}</small>
        </div>
        <div class="cn-entity-list">${slotsHtml}</div>
        ${pState.unlocked && nextSlotCost !== null ? `
          <button type="button" class="cn-btn cn-btn-sm" data-act="expand-pond-slot" data-pool-id="${def.id}"${state.gold < nextSlotCost ? ' disabled' : ''}>扩建养殖位 (${fmtNum(nextSlotCost)} 金)</button>
        ` : ''}
      </div>
    `;
  }).join('');

  const poolId = POND_POOLS[uiState.pondPoolId] && ponds[uiState.pondPoolId]?.unlocked ? uiState.pondPoolId : 'shallow';
  const curPool = ponds[poolId];
  const emptySlots = curPool?.unlocked ? (curPool.slots || []).filter((s) => s.status === 'empty') : [];
  const activeSlot = emptySlots.find((s) => s.id === uiState.pondSlotId) || emptySlots[0] || null;
  const poolFish = Object.values(AQUATICS).filter((a) => a.pool === poolId && (a.unlockLevel <= state.level || getTotalInventory(state, `fry_${a.id}`) > 0));
  const selectedFish = poolFish.find((f) => f.id === uiState.pondFishId) || poolFish[0] || null;
  const acceptBaits = selectedFish ? selectedFish.acceptBaits : [];
  const selectedBait = acceptBaits.includes(uiState.pondBaitId) ? uiState.pondBaitId : (acceptBaits[0] || 'herb_bait');
  const baitNeed = selectedFish ? Math.max(1, Math.round(selectedFish.hours / 6)) : 1;
  const fryStock = selectedFish ? getTotalInventory(state, `fry_${selectedFish.id}`) : 0;
  const baitStock = getAvailableInventory(state, selectedBait);
  const baitRecipes = Object.values(FEED_AND_BAIT_RECIPES).filter((r) => r.category === 'bait' && r.unlockLevel <= state.level);

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-quick-strip">
          <span class="cn-strip-label cn-num">鱼王记录 ${fishKings.length} 条</span>
          <div class="cn-strip-btns">
            <button type="button" class="cn-mini-btn${matureCount > 0 ? ' is-good' : ' is-muted'}" data-act="harvest-all-ponds"${matureCount === 0 ? ' disabled' : ''}>全收 (${matureCount})</button>
            <button type="button" class="cn-mini-btn is-gold" data-act="switch-tab" data-tab="shop" data-shop-cat="fry">买鱼苗</button>
          </div>
        </div>
        ${fishKings.length > 0 ? `<div class="cn-muted">最新鱼王：${escapeHtml(fishKings[fishKings.length - 1].title)} (<span class="cn-num">${Number(fishKings[fishKings.length - 1].weightKg) || 0}kg</span>)</div>` : ''}
        ${poolsHtml}
      </div>

      <div class="cn-col-right">
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>投苗与鱼饵配置</span>
            <small>${escapeHtml(POND_POOLS[poolId].name)}</small>
          </div>
          <div class="cn-chips">
            ${Object.values(POND_POOLS).map((p) => `
              <button data-node-key="pond-choice:${escapeHtml(p.id)}" type="button" class="cn-chip${poolId === p.id ? ' is-active' : ''}" data-act="select-pond-pool" data-pool-id="${p.id}"${ponds[p.id]?.unlocked ? '' : ' disabled'}>${escapeHtml(p.name)}</button>
            `).join('')}
          </div>
          ${!curPool?.unlocked ? '<div class="cn-empty">请先在左侧开启该鱼塘。</div>' : `
            ${selectedFish ? `
              <div class="cn-muted">选择水产：</div>
              <div class="cn-seed-row">
                ${poolFish.map((f) => {
                  const cnt = getTotalInventory(state, `fry_${f.id}`);
                  return `
                    <button data-node-key="fish:${escapeHtml(f.id)}" type="button" class="cn-seed-chip${f.id === selectedFish.id ? ' is-active' : ''}" data-act="select-pond-fish" data-fish-id="${escapeHtml(f.id)}">
                      <span>${escapeHtml(f.name)} (${f.hours}h)</span>
                      <span class="cn-seed-qty cn-num">苗 ${cnt}</span>
                    </button>
                  `;
                }).join('')}
              </div>

              <div class="cn-muted">选择鱼饵（需 ${baitNeed} 份）：</div>
              <div class="cn-chips">
                ${acceptBaits.map((bId) => {
                  const b = BAITS[bId];
                  return `
                    <button data-node-key="bait:${escapeHtml(bId)}" type="button" class="cn-chip${bId === selectedBait ? ' is-active' : ''}" data-act="select-pond-bait" data-bait-id="${escapeHtml(bId)}">
                      ${escapeHtml(b?.name || bId)} (${getAvailableInventory(state, bId)})
                    </button>
                  `;
                }).join('')}
              </div>

              <div class="cn-kv-list">
                <div class="cn-kv"><span class="cn-kv-k">鱼苗 / 鱼饵库存</span><span class="cn-kv-v cn-num">苗 ${fryStock} · 饵 ${baitStock} (需${baitNeed})</span></div>
                <div class="cn-kv"><span class="cn-kv-k">净水周期 / 成熟时间</span><span class="cn-kv-v cn-num">${Math.max(6, Math.round(selectedFish.hours * 0.6))}h · ${escapeHtml(formatClockTime(nowMs + selectedFish.hours * HOUR_MS, nowMs))}</span></div>
              </div>
              <label class="cn-toggle-row">
                <span>驻场大师自动续投</span>
                <input type="checkbox" data-input="pond-autorepeat" data-field-key="pond-autorepeat"${uiState.pondAutoRepeat ? ' checked' : ''} />
              </label>
              <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="stock-pond"${(!activeSlot || fryStock < 1 || baitStock < baitNeed) ? ' disabled' : ''}>
                ${activeSlot ? `投放到 #${activeSlot.id + 1} 养殖位` : '暂无空闲养殖位'}
              </button>
            ` : '<div class="cn-empty">当前等级暂无可养殖品种</div>'}
          `}
        </div>

        <div class="cn-sheet">
          <div class="cn-sheet-head"><span>快捷制作鱼饵</span><small>即时完成</small></div>
          <div class="cn-list">
            ${baitRecipes.map((r) => {
              const ingStr = r.ingredients.map((i) => `${ITEMS[i.id]?.name}×${i.qty}(${getAvailableInventory(state, i.id)})`).join(' + ');
              const can1 = r.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
              return `
                <div data-node-key="bait-recipe:${escapeHtml(r.id)}" class="cn-row">
                  <div class="cn-row-head">
                    <span class="cn-row-title">${escapeHtml(r.name)} → ×${r.outputQty}</span>
                    <span class="cn-row-right cn-num">存 ${getTotalInventory(state, r.outputId)}</span>
                  </div>
                  <div class="cn-row-meta">${escapeHtml(ingStr)}</div>
                  <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="craft-feed-bait" data-id="${r.id}" data-qty="1"${can1 ? '' : ' disabled'}>制作 1 批</button>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

export function renderRanchPage(state, uiState, nowMs) {
  const sub = uiState.ranchSubtab === 'pond' ? 'pond' : 'ranch';
  const animals = state.animals || [];
  const pondLabel = (state.level || 1) < 2 && !state.ponds?.shallow?.unlocked ? '鱼塘 · Lv.2 开放' : '鱼塘 · 三池';
  return `
    <div class="cn-seg-tabs">
      <button type="button" class="cn-subtab${sub === 'ranch' ? ' is-active' : ''}" data-act="set-ranch-subtab" data-sub="ranch">牧场 · ${animals.length}/${state.ranchCapacity} 只</button>
      <button type="button" class="cn-subtab${sub === 'pond' ? ' is-active' : ''}" data-act="set-ranch-subtab" data-sub="pond">${pondLabel}</button>
    </div>
    ${sub === 'pond' ? renderPondSubpage(state, uiState, nowMs) : renderRanchSubpage(state, uiState, nowMs)}
  `;
}
