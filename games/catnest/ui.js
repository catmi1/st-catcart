/**
 * 《猫窝物语》纯文字高质感响应式渲染模块 (Pure ES Module, Zero Images)
 * - 零 <img>、零剧情、零 NPC 对话、食客绝不说话
 * - 数字与真实钟表时间统一使用 .cn-num（tabular-nums）与 formatClockTime
 * - 严格复用 styles/catnest.css 的 .cn-* 类名体系与 --spa-* 主题令牌
 * - 所有动态文本严格经过 escapeHtml 转义
 */

const query = new URL(import.meta.url).search;
const engineMod = await import(new URL(`./engine.js${query}`, import.meta.url).href);

const {
  DATA,
  EXPEDITION,
  formatClockTime,
  getDayKey,
  getTotalInventory,
  getAvailableInventory,
  getPetJobHours,
  getManorFurnitureEffects,
  computeRecipeMaterialTree,
  getPendingAlerts,
  isEmergencySeedEligible,
  computeJobWage,
} = engineMod;

const {
  LEVEL_XP_THRESHOLDS,
  getPetSlotLimits,
  QUALITIES,
  getBatchOutputForHours,
  CROPS,
  FERTILIZERS,
  ANIMALS,
  ANIMAL_PRODUCTS,
  ANIMAL_STAGES,
  ANIMAL_PERSONALITIES,
  INSECT_BOX_LEVELS,
  FEED_TROUGH_LEVELS,
  ANIMAL_DIET_ITEMS,
  POND_POOLS,
  AQUATICS,
  BAITS,
  POND_EVENTS,
  PROCESSED_GOODS,
  FEED_AND_BAIT_RECIPES,
  EXPEDITION_EQUIPMENT,
  EXPEDITION_SUPPLIES,
  CLOTH_CARE_ITEMS,
  FURNITURE,
  FURNITURE_REFINED_COST,
  CUISINES,
  RECIPE_MASTERY_TIERS,
  getMasteryTier,
  SHARDS,
  RECIPES,
  EXPEDITION_MAPS,
  PET_COATS,
  BASIC_PET_EGGS,
  PET_STAGES,
  PET_PERSONALITIES,
  PET_TALENTS,
  ACADEMY_BRANCHES,
  ACADEMY_TIERS,
  ACADEMY_COURSES,
  TOWN_JOBS,
  getJobProficiencyTier,
  EXPANSION_COSTS,
  CHORES,
  ITEMS,
  getItemSellUnitPrice,
  computeRecipePricing,
  estimateCookQualityOutcome,
} = DATA;

const {
  EXPEDITION_GOALS,
  EXPEDITION_STRATEGIES,
  isPetEligibleForExpedition,
  recommendExpeditionTeam,
  previewExpeditionSetup,
} = EXPEDITION;

const HOUR_MS = 3600_000;

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function clampPct(v) {
  return Math.max(0, Math.min(100, Number(v) || 0));
}

export function fmtNum(n) {
  const v = Math.round(Number(n) || 0);
  return v.toLocaleString('en-US');
}

export function fmtDuration(ms) {
  const totalMin = Math.max(0, Math.round(ms / 60000));
  if (totalMin < 60) return `${totalMin}分钟`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}小时${m}分` : `${h}小时`;
}

export function createDefaultUiState() {
  return {
    tab: 'farm',
    modal: null,
    briefExpanded: false,
    codexTab: 'crops',
    restartArmed: false,
    readOnlyAlert: null,
    readOnlyResetArmed: false,
    expanded: {},
    farmPlotId: null,
    farmCropId: 'wheat',
    farmBatchHours: 1,
    farmFertId: '',
    farmAntiBug: false,
    farmAutoRepeat: false,
    ranchSubtab: 'ranch',
    ranchRuleSpecies: 'chicken',
    ranchDailySpendDraftBySpecies: {},
    ranchMinReserveDraftBySpecies: {},
    pondPoolId: 'shallow',
    pondSlotId: null,
    pondFishId: 'crucian',
    pondBaitId: 'herb_bait',
    pondAutoRepeat: false,
    processSubtab: 'standard',
    processTierFilter: 'all',
    processQuality: 'normal',
    treeRecipeId: 'stir_cabbage',
    treeBatches: 1,
    restCuisine: 'all',
    restDuration: 'all',
    restQuality: 'normal',
    restBatches: 1,
    restStoveId: null,
    restReserveShowcase: true,
    petSubtab: 'list',
    petFilter: 'all',
    selectedPetUid: null,
    petRenameText: '',
    petSecondTalentId: 'soil_affinity',
    animalRenameMap: {},
    jobHours: 6,
    expMapId: 'shallow_creek',
    expGoal: 'balanced',
    expStrategy: 'safe',
    expAdvancedOpen: false,
    expLogsShowAll: false,
    expPetIds: [],
    expSupplies: [],
    expEquipmentUids: [],
    whCat: 'all',
    whQuick: 'all',
    whSearch: '',
    whSelectedItemId: null,
    whRuleMode: 'normal',
    whKeepAmount: 5,
    reserveDraftByItem: {},
    whSellQty: 1,
    whSellQuality: 'normal',
    shopCat: 'seed',
    shopSelectedId: null,
    shopQty: 1,
    landscape: false,
  };
}

function getFeedHoursForItem(itemId) {
  for (const opts of Object.values(ANIMAL_DIET_ITEMS)) {
    const hit = opts.find((o) => o.itemId === itemId);
    if (hit) return hit.hours || 6;
  }
  return null;
}

function getStationAreaLabel(area) {
  const map = {
    farm: '菜园',
    ranch: '牧场',
    pond: '鱼塘',
    processing: '加工坊',
    kitchen: '餐厅灶台',
  };
  return map[area] || area || '未分配';
}

function getPetStatusLabel(pet) {
  if (!pet) return '';
  switch (pet.status) {
    case 'idle': return '在家';
    case 'station': return `驻场·${getStationAreaLabel(pet.stationRole?.area)}`;
    case 'working': return '打工';
    case 'expedition': return '探险';
    case 'studying': return '学习';
    case 'recovering': return '恢复中';
    case 'resting': return '休养';
    default: return pet.status || '在家';
  }
}

function isRecipeUnlocked(state, recipe) {
  if (!recipe) return { ok: false, reason: '未知菜谱' };
  if (recipe.unlockLevel > state.level) {
    return { ok: false, reason: `需庄园 Lv.${recipe.unlockLevel}` };
  }
  const crops = state.expeditions?.permanentDiscoveries?.crops || [];
  const fish = state.expeditions?.permanentDiscoveries?.fish || [];
  for (const reqD of recipe.requiresDiscovery || []) {
    if (!crops.includes(reqD) && !fish.includes(reqD)) {
      return { ok: false, reason: `需探险发现「${ITEMS[reqD]?.name || reqD}」` };
    }
  }
  const shards = state.expeditions?.permanentDiscoveries?.shards || [];
  const totalShards = (recipe.shardsRequired || []).length;
  if (totalShards > 0) {
    const haveShards = recipe.shardsRequired.filter((s) => shards.includes(s)).length;
    if (haveShards < totalShards) {
      return { ok: false, reason: `宴席残页 ${haveShards}/${totalShards}` };
    }
  }
  return { ok: true, reason: null };
}

function countActionableTodos(state, nowMs) {
  let count = 0;
  for (const p of state.plots || []) {
    if (!p) continue;
    if (p.status === 'mature' || p.status === 'withered' || p.hasBug || (p.status === 'growing' && p.waterLevel <= 0)) {
      count += 1;
    }
  }
  if (state.insectBox?.unlocked && (state.insectBox.count || 0) > 0) count += 1;
  for (const a of state.animals || []) {
    if (!a) continue;
    const pend = (a.pendingProducts?.normal || 0) + (a.pendingProducts?.fine || 0) + (a.pendingProducts?.prime || 0);
    if (pend > 0 || a.sick || (a.cleanliness ?? 100) < 60 || a.hungrySinceMs) count += 1;
  }
  for (const pool of Object.values(state.ponds || {})) {
    if (!pool?.unlocked) continue;
    for (const s of pool.slots || []) {
      if (!s) continue;
      if (s.status === 'mature' || s.status === 'spoiled' || s.dirtySinceMs) count += 1;
    }
  }
  for (const line of Object.values(state.processing || {})) {
    for (const t of line?.tasks || []) {
      if (t && t.status === 'done') count += 1;
    }
  }
  for (const s of state.restaurant?.stoves || []) {
    if (s && (s.status === 'ready' || s.status === 'burned')) count += 1;
  }
  for (const egg of state.petEggs || []) {
    if (egg && egg.hatchAt <= nowMs) count += 1;
  }
  for (const pet of state.pets || []) {
    if (pet && pet.sick) count += 1;
  }
  return count;
}

function countOpenCommissions(state) {
  const all = [
    ...(state.commissions?.basic || []),
    ...(state.commissions?.pro || []),
    ...(state.commissions?.weave || []),
  ];
  return all.filter((c) => c && !c.completed).length;
}

function getTabBadges(state, alerts, nowMs) {
  const hasKind = (prefixes) => alerts.some((a) => prefixes.some((p) => a.kind.startsWith(p)));
  const farmReady = (state.plots || []).filter((p) => p && (p.status === 'mature' || p.status === 'withered' || p.hasBug || (p.status === 'growing' && p.waterLevel <= 0))).length;
  const ranchReady =
    (state.animals || []).filter((a) => a && ((a.pendingProducts?.normal || 0) + (a.pendingProducts?.fine || 0) + (a.pendingProducts?.prime || 0) > 0 || a.sick || a.hungrySinceMs)).length +
    Object.values(state.ponds || {}).reduce((s, p) => s + (p?.unlocked ? (p.slots || []).filter((sl) => sl && (sl.status === 'mature' || sl.status === 'spoiled' || sl.dirtySinceMs)).length : 0), 0) +
    (state.insectBox?.unlocked && (state.insectBox.count || 0) > 0 ? 1 : 0);
  const processReady = Object.values(state.processing || {}).reduce((s, l) => s + (l?.tasks || []).filter((t) => t && t.status === 'done').length, 0);
  const restReady = (state.restaurant?.stoves || []).filter((s) => s && (s.status === 'ready' || s.status === 'burned')).length;
  const petReady = (state.petEggs || []).filter((e) => e && e.hatchAt <= nowMs).length + (state.pets || []).filter((p) => p && p.sick).length;

  return {
    farm: { count: farmReady, warn: hasKind(['plot_']) },
    ranch: { count: ranchReady, warn: hasKind(['animal_', 'pond_']) },
    process: { count: processReady, warn: false },
    restaurant: { count: restReady, warn: hasKind(['stove_']) },
    pets: { count: petReady, warn: hasKind(['pet_']) },
    warehouse: { count: 0, warn: false },
    shop: { count: 0, warn: false },
  };
}

function renderHud(state, uiState, alerts, nowMs) {
  const curLv = state.level || 1;
  const curThresh = LEVEL_XP_THRESHOLDS[curLv - 1] ?? 0;
  const nextThresh = LEVEL_XP_THRESHOLDS[curLv] ?? null;
  const xpText = nextThresh !== null
    ? `${fmtNum(Math.max(0, state.xp - curThresh))}/${fmtNum(nextThresh - curThresh)}`
    : '满级';

  const todoCount = countActionableTodos(state, nowMs);
  const commCount = countOpenCommissions(state);
  const topAlert = alerts.find((a) => a.level === 'danger') || alerts[0] || null;
  const hasBrief = Boolean(state.pendingBrief);

  return `
    <header class="cn-hud">
      <div class="cn-hud-row">
        <div class="cn-hud-left">
          <span class="cn-hud-title">猫窝物语</span>
          <span class="cn-hud-lv cn-num">Lv.${curLv} (${xpText})</span>
        </div>
        <span class="cn-hud-gold cn-num">金币 ${fmtNum(state.gold)}</span>
      </div>
      <div class="cn-hud-actions">
        <button type="button" class="cn-hud-pill${(todoCount > 0 || hasBrief) ? ' has-alert' : ''}${uiState.modal === 'brief' ? ' is-active' : ''}" data-act="open-modal" data-modal="brief">
          待处理 <span class="cn-num">${todoCount}</span>
        </button>
        <button type="button" class="cn-hud-pill${uiState.modal === 'commissions' ? ' is-active' : ''}" data-act="open-modal" data-modal="commissions">
          委托 <span class="cn-num">${commCount}</span>
        </button>
        <button type="button" class="cn-hud-pill${uiState.modal === 'codex' ? ' is-active' : ''}" data-act="open-modal" data-modal="codex">
          图鉴
        </button>
        <button type="button" class="cn-hud-pill${uiState.modal === 'more' ? ' is-active' : ''}" data-act="open-modal" data-modal="more">
          更多
        </button>
      </div>
    </header>
    <div class="cn-danger-bar"${topAlert ? '' : ' hidden'}>
      <span class="cn-danger-text cn-num">${topAlert ? escapeHtml(topAlert.message) : ''}</span>
      <button type="button" class="cn-danger-act" data-act="jump-alert" data-kind="${escapeHtml(topAlert?.kind || '')}">前往处理</button>
    </div>
  `;
}

function renderNav(state, uiState, alerts, nowMs) {
  const badges = getTabBadges(state, alerts, nowMs);
  const tabs = [
    { id: 'farm', label: '菜园' },
    { id: 'ranch', label: '牧渔' },
    { id: 'process', label: '加工' },
    { id: 'restaurant', label: '餐厅' },
    { id: 'pets', label: '小宠' },
    { id: 'warehouse', label: '仓库' },
    { id: 'shop', label: '商店' },
  ];
  return `
    <nav class="cn-nav" role="tablist" aria-label="主导航">
      ${tabs.map((t) => {
        const active = uiState.tab === t.id;
        const b = badges[t.id] || { count: 0, warn: false };
        const showDot = b.count > 0 || b.warn;
        return `
          <button type="button" role="tab" aria-selected="${active ? 'true' : 'false'}"
            class="cn-nav-btn${active ? ' is-active' : ''}${b.warn ? ' is-warn' : ''}"
            data-act="switch-tab" data-tab="${t.id}">
            ${showDot ? '<span class="cn-nav-dot" aria-hidden="true"></span>' : ''}
            <span>${t.label}</span>
            ${b.count > 0 ? `<span class="cn-nav-badge cn-num">${b.count}</span>` : ''}
          </button>
        `;
      }).join('')}
    </nav>
  `;
}

/* ==========================================================================
 * Page 1: 菜园
 * ========================================================================== */
function renderFarmPage(state, uiState, nowMs) {
  const plots = state.plots || [];
  const total = plots.length;
  const emptyPlots = plots.filter((p) => p.status === 'empty');
  const matureCount = plots.filter((p) => p.status === 'mature').length;
  const dryCount = plots.filter((p) => p.status === 'growing' && p.waterLevel <= 0).length;
  const bugCount = plots.filter((p) => p.hasBug).length;
  const witheredCount = plots.filter((p) => p.status === 'withered').length;
  const busyCount = total - emptyPlots.length;

  // 按状态合并相同地块
  const groupsMap = new Map();
  for (const p of plots) {
    const key = p.status === 'empty'
      ? 'empty'
      : `${p.status}|${p.cropId}|${p.batchHours}|${p.waterLevel > 0 ? 1 : 0}|${p.hasBug ? 1 : 0}|${p.fertilizerId || ''}`;
    if (!groupsMap.has(key)) groupsMap.set(key, { key, items: [], sample: p });
    groupsMap.get(key).items.push(p);
  }

  const groupsHtml = [...groupsMap.values()].map((g) => {
    const s = g.sample;
    const expKey = `farm:${g.key}`;
    const isExpanded = Boolean(uiState.expanded[expKey]);
    const countBadge = g.items.length > 1 ? `<span class="cn-tag cn-num">×${g.items.length}</span>` : '';
    let title = '空闲土地';
    let rightText = `可用 ${g.items.length} 块`;
    let rowCls = '';
    const meta = [];

    if (s.status === 'growing') {
      const crop = CROPS[s.cropId];
      title = `${crop?.name || s.cropId} (${s.batchHours}h)`;
      if (s.waterLevel <= 0) {
        rowCls = 'is-danger';
        rightText = '缺水停长';
        meta.push('<span class="cn-tag cn-tag-danger">需浇水</span>');
      } else {
        const remMs = Math.max(0, s.batchHours * HOUR_MS - s.grownMs);
        rightText = `成熟 ${formatClockTime(nowMs + remMs, nowMs)}`;
        if (s.nextWaterDryAt > nowMs) {
          meta.push(`需水 <span class="cn-num">${escapeHtml(formatClockTime(s.nextWaterDryAt, nowMs))}</span>`);
        }
      }
      if (s.hasBug) {
        rowCls = 'is-danger';
        meta.push('<span class="cn-tag cn-tag-danger">生虫减产</span>');
      }
      if (s.fertilizerId && FERTILIZERS[s.fertilizerId]) {
        meta.push(`肥:${escapeHtml(FERTILIZERS[s.fertilizerId].name)}`);
      }
      if (s.antiBug) meta.push('已防虫');
      if (s.autoRepeat) meta.push('自动续种');
    } else if (s.status === 'mature') {
      const crop = CROPS[s.cropId];
      title = `${crop?.name || s.cropId} · 可收获`;
      rowCls = 'is-ready';
      rightText = `枯萎 ${formatClockTime(s.witherAt, nowMs)}`;
      meta.push('<span class="cn-tag cn-tag-ok">已成熟</span>');
      if (s.hasBug) meta.push('<span class="cn-tag cn-tag-warn">曾生虫</span>');
    } else if (s.status === 'withered') {
      const crop = CROPS[s.cropId];
      title = `${crop?.name || s.cropId} · 已枯萎`;
      rowCls = 'is-danger';
      rightText = '需清理';
      meta.push('<span class="cn-tag cn-tag-danger">枯萎</span>');
    }

    const detailHtml = isExpanded ? `
      <div class="cn-row-expand">
        ${g.items.map((p) => {
          const plotId = Number(p.id) || 0;
          const btns = [];
          if (p.status === 'growing') {
            if (p.waterLevel <= 0) btns.push(`<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="water-plot" data-plot-id="${plotId}">浇水</button>`);
            if (p.hasBug) btns.push(`<button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="debug-plot" data-plot-id="${plotId}">除虫</button>`);
            btns.push(`<button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="toggle-plot-repeat" data-plot-id="${plotId}" data-val="${p.autoRepeat ? '0' : '1'}">${p.autoRepeat ? '取消续种' : '设自动续种'}</button>`);
          } else if (p.status === 'mature') {
            btns.push(`<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="harvest-plot" data-plot-id="${plotId}">收获</button>`);
            btns.push(`<button type="button" class="cn-btn cn-btn-sm" data-act="harvest-plot" data-plot-id="${plotId}" data-replant="1">收并续种</button>`);
          } else if (p.status === 'withered') {
            btns.push(`<button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="clear-withered-plot" data-plot-id="${plotId}">清理枯萎</button>`);
          } else {
            btns.push(`<button type="button" class="cn-btn cn-btn-sm${uiState.farmPlotId === plotId ? ' cn-btn-primary' : ''}" data-act="select-farm-plot" data-plot-id="${plotId}">选此空地播种</button>`);
          }
          const subTime = p.status === 'growing'
            ? (p.waterLevel <= 0 ? '缺水' : formatClockTime(nowMs + Math.max(0, (Number(p.batchHours) || 0) * HOUR_MS - (Number(p.grownMs) || 0)), nowMs))
            : (p.status === 'mature' ? `枯萎 ${formatClockTime(p.witherAt, nowMs)}` : (p.status === 'withered' ? '枯萎' : '空闲'));
          return `
            <div class="cn-kv">
              <span class="cn-kv-k cn-num">土地 #${plotId + 1} · ${escapeHtml(subTime)}</span>
              <span class="cn-actions-wrap">${btns.join('')}</span>
            </div>
          `;
        }).join('')}
      </div>
    ` : '';

    return `
      <div class="cn-row ${rowCls}">
        <div class="cn-row-head is-clickable" data-act="toggle-expand" data-key="${escapeHtml(expKey)}">
          <div class="cn-row-title">${escapeHtml(title)} ${countBadge}</div>
          <span class="cn-row-right cn-num">${escapeHtml(rightText)}</span>
        </div>
        ${meta.length > 0 ? `<div class="cn-row-meta">${meta.join('')}</div>` : ''}
        <div class="cn-actions-wrap">
          <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="toggle-expand" data-key="${escapeHtml(expKey)}">${isExpanded ? '收起地块' : `展开明细 (${g.items.length})`}</button>
        </div>
        ${detailHtml}
      </div>
    `;
  }).join('');

  // 右栏播种配置
  const unlockedCrops = Object.values(CROPS).filter((c) => c.unlockLevel <= state.level || getTotalInventory(state, `seed_${c.id}`) > 0);
  const selectedCrop = CROPS[uiState.farmCropId] || unlockedCrops[0] || CROPS.wheat;
  const batches = selectedCrop.batches || [selectedCrop.baseHours];
  const selectedBatch = batches.includes(Number(uiState.farmBatchHours)) ? Number(uiState.farmBatchHours) : batches[0];
  const expectedOut = getBatchOutputForHours(selectedBatch);
  const fert = uiState.farmFertId ? FERTILIZERS[uiState.farmFertId] : null;
  const fertBonusOut = fert?.yieldBonus ? Math.round(expectedOut * (1 + fert.yieldBonus)) : expectedOut;
  const seedStock = getTotalInventory(state, `seed_${selectedCrop.id}`);
  const antiBugStock = getTotalInventory(state, 'anti_bug_powder');
  const activePlot = emptyPlots.find((p) => p.id === uiState.farmPlotId) || emptyPlots[0] || null;

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">菜园概览</span>
            <span class="cn-card-sub cn-num">占用 ${busyCount}/${total} · 扩建上限 12</span>
          </div>
          <div class="cn-stats cn-stats-4">
            <div class="cn-stat"><span class="cn-stat-label">空闲土地</span><span class="cn-stat-val cn-num">${emptyPlots.length}</span></div>
            <div class="cn-stat"><span class="cn-stat-label">可收获</span><span class="cn-stat-val is-ok cn-num">${matureCount}</span></div>
            <div class="cn-stat"><span class="cn-stat-label">缺水 / 生虫</span><span class="cn-stat-val${(dryCount + bugCount) > 0 ? ' is-danger' : ''} cn-num">${dryCount} / ${bugCount}</span></div>
            <div class="cn-stat"><span class="cn-stat-label">已枯萎</span><span class="cn-stat-val${witheredCount > 0 ? ' is-danger' : ''} cn-num">${witheredCount}</span></div>
          </div>
          <div class="cn-actions">
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="harvest-all-plots"${matureCount === 0 ? ' disabled' : ''}>一键收获 (${matureCount})</button>
            <button type="button" class="cn-btn cn-btn-sm" data-act="harvest-all-replant"${matureCount === 0 ? ' disabled' : ''}>收并续种</button>
            <button type="button" class="cn-btn cn-btn-sm" data-act="care-all-plots"${(dryCount + bugCount) === 0 ? ' disabled' : ''}>全部照料 (浇水/除虫)</button>
            <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="switch-tab" data-tab="shop" data-shop-cat="seed">去买种子</button>
          </div>
        </div>
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">土地状态</span>
            <span class="cn-card-sub">同类合并展示</span>
          </div>
          <div class="cn-list">${groupsHtml}</div>
        </div>
      </div>

      <div class="cn-col-right">
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">播种配置</span>
            <span class="cn-card-sub cn-num">${activePlot ? `目标：土地 #${(Number(activePlot.id) || 0) + 1}` : '暂无空地'}</span>
          </div>
          ${emptyPlots.length > 1 ? `
            <div class="cn-chips">
              ${emptyPlots.map((p) => {
                const pid = Number(p.id) || 0;
                return `
                <button type="button" class="cn-chip${activePlot?.id === p.id ? ' is-active' : ''}" data-act="select-farm-plot" data-plot-id="${pid}">空地 #${pid + 1}</button>
              `;
              }).join('')}
            </div>
          ` : ''}
          <label class="cn-kv">
            <span class="cn-kv-k">选择作物</span>
            <select class="cn-select" data-input="farm-crop" data-field-key="farm-crop">
              ${unlockedCrops.map((c) => {
                const cnt = getTotalInventory(state, `seed_${c.id}`);
                return `<option value="${escapeHtml(c.id)}"${c.id === selectedCrop.id ? ' selected' : ''}>${escapeHtml(c.name)}${c.rare ? '[珍稀]' : ''} · 种子 ${cnt} (Lv.${c.unlockLevel})</option>`;
              }).join('')}
            </select>
          </label>

          <div class="cn-kv"><span class="cn-kv-k">批次时长</span><span class="cn-kv-v cn-num">预计产出 ${fertBonusOut} 份</span></div>
          <div class="cn-chips">
            ${batches.map((h) => `
              <button type="button" class="cn-chip${selectedBatch === h ? ' is-active' : ''}" data-act="set-farm-batch" data-hours="${h}">${h}h (产${getBatchOutputForHours(h)})</button>
            `).join('')}
          </div>

          <label class="cn-kv">
            <span class="cn-kv-k">施肥选项 (5种)</span>
            <select class="cn-select" data-input="farm-fert" data-field-key="farm-fert">
              <option value=""${!uiState.farmFertId ? ' selected' : ''}>不施肥</option>
              ${Object.values(FERTILIZERS).map((f) => {
                const cnt = getTotalInventory(state, f.id);
                return `<option value="${escapeHtml(f.id)}"${uiState.farmFertId === f.id ? ' selected' : ''}>${escapeHtml(f.name)} (存${cnt}) · ${escapeHtml(f.desc)}</option>`;
              }).join('')}
            </select>
          </label>

          <label class="cn-toggle-row">
            <span>喷施防虫粉 (库存 <span class="cn-num">${antiBugStock}</span>)</span>
            <input type="checkbox" data-input="farm-antibug" data-field-key="farm-antibug"${uiState.farmAntiBug ? ' checked' : ''} />
          </label>
          <label class="cn-toggle-row">
            <span>驻场大师自动续种</span>
            <input type="checkbox" data-input="farm-autorepeat" data-field-key="farm-autorepeat"${uiState.farmAutoRepeat ? ' checked' : ''} />
          </label>

          <div class="cn-kv-list">
            <div class="cn-kv"><span class="cn-kv-k">当前种子库存</span><span class="cn-kv-v cn-num">${seedStock} 粒</span></div>
            <div class="cn-kv"><span class="cn-kv-k">预计成熟钟表时间</span><span class="cn-kv-v cn-num">${escapeHtml(formatClockTime(nowMs + selectedBatch * HOUR_MS, nowMs))}</span></div>
          </div>

          <div class="cn-actions">
            <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="plant-selected"${(!activePlot || seedStock <= 0) ? ' disabled' : ''}>
              播种选中空地
            </button>
            <button type="button" class="cn-btn cn-btn-lg" data-act="plant-all-empty"${(emptyPlots.length === 0 || seedStock <= 0) ? ' disabled' : ''}>
              种满空地 (最多 ${Math.min(emptyPlots.length, seedStock)} 块)
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

/* ==========================================================================
 * Page 2: 牧渔 (牧场 | 鱼塘)
 * ========================================================================== */
function renderRanchSubpage(state, uiState, nowMs) {
  const animals = state.animals || [];
  const troughDef = FEED_TROUGH_LEVELS[(state.feedTroughLevel || 1) - 1] || FEED_TROUGH_LEVELS[0];
  const nextTrough = FEED_TROUGH_LEVELS[state.feedTroughLevel || 1] || null;

  let minFedMs = Infinity;
  let pendingTotal = 0;
  let dirtyCount = 0;
  let sickCount = 0;
  for (const a of animals) {
    if (a.fedUntilMs < minFedMs) minFedMs = a.fedUntilMs;
    pendingTotal += (a.pendingProducts?.normal || 0) + (a.pendingProducts?.fine || 0) + (a.pendingProducts?.prime || 0);
    if ((a.cleanliness ?? 100) < 70) dirtyCount += 1;
    if (a.sick) sickCount += 1;
  }

  // 按物种合并
  const bySpecies = new Map();
  for (const a of animals) {
    if (!bySpecies.has(a.speciesId)) bySpecies.set(a.speciesId, []);
    bySpecies.get(a.speciesId).push(a);
  }

  const speciesHtml = bySpecies.size === 0
    ? '<div class="cn-empty">牧场暂无动物，可前往「商店 → 动物」购买。</div>'
    : [...bySpecies.entries()].map(([spId, list]) => {
        const sp = ANIMALS[spId];
        const expKey = `ranch:${spId}`;
        const isExpanded = Boolean(uiState.expanded[expKey]);
        const spPending = list.reduce((s, a) => s + (a.pendingProducts?.normal || 0) + (a.pendingProducts?.fine || 0) + (a.pendingProducts?.prime || 0), 0);
        const spMinFed = Math.min(...list.map((a) => Number(a.fedUntilMs) || 0));
        const activeProduceTimes = list.filter((a) => !a.agedOut && !a.hungrySinceMs && Number.isFinite(Number(a.nextProduceAt))).map((a) => Number(a.nextProduceAt));
        const spMinNextProd = activeProduceTimes.length > 0 ? Math.min(...activeProduceTimes) : null;
        const spDirty = list.filter((a) => (a.cleanliness ?? 100) < 70).length;
        const spSick = list.filter((a) => a.sick).length;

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
                <div class="cn-card cn-card-muted">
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
          <div class="cn-row${spPending > 0 ? ' is-ready' : ''}${spSick > 0 ? ' is-danger' : ''}">
            <div class="cn-row-head is-clickable" data-act="toggle-expand" data-key="${escapeHtml(expKey)}">
              <div class="cn-row-title">${escapeHtml(sp?.name || spId)} <span class="cn-tag cn-num">×${list.length}</span></div>
              <span class="cn-row-right cn-num">口粮至 ${escapeHtml(formatClockTime(spMinFed, nowMs))}</span>
            </div>
            <div class="cn-row-meta cn-num">
              <span>可收 ${escapeHtml(ITEMS[sp?.productId]?.name || '产物')} ×${spPending}</span>
              ${spMinNextProd !== null ? `<span>下次产出 ${escapeHtml(formatClockTime(spMinNextProd, nowMs))}</span>` : ''}
              ${spDirty > 0 ? `<span class="cn-tag cn-tag-warn">需清洁 ${spDirty}</span>` : ''}
              ${spSick > 0 ? `<span class="cn-tag cn-tag-danger">生病 ${spSick}</span>` : ''}
            </div>
            <div class="cn-actions-wrap">
              <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="toggle-expand" data-key="${escapeHtml(expKey)}">${isExpanded ? '收起个体' : `展开个体 (${list.length})`}</button>
            </div>
            ${detailHtml}
          </div>
        `;
      }).join('');

  // 诱虫箱状态
  const box = state.insectBox || { unlocked: false, level: 1, count: 0, lastProducedAt: nowMs };
  const boxDef = INSECT_BOX_LEVELS[(box.level || 1) - 1] || INSECT_BOX_LEVELS[0];
  const nextBox = INSECT_BOX_LEVELS[box.level || 1] || null;
  const boxCap = boxDef.cap + ((state.expeditions?.maps?.shallow_creek?.exploration || 0) >= 100 ? 8 : 0);

  // 自动补买规则编辑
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
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">牧场概览</span>
            <span class="cn-card-sub cn-num">${animals.length}/${state.ranchCapacity} 只</span>
          </div>
          <div class="cn-stats cn-stats-4">
            <div class="cn-stat"><span class="cn-stat-label">最短口粮保障</span><span class="cn-stat-val cn-num">${animals.length ? escapeHtml(formatClockTime(minFedMs, nowMs)) : '--:--'}</span></div>
            <div class="cn-stat"><span class="cn-stat-label">可收产物</span><span class="cn-stat-val is-ok cn-num">${pendingTotal}</span></div>
            <div class="cn-stat"><span class="cn-stat-label">需清洁 / 生病</span><span class="cn-stat-val${sickCount > 0 ? ' is-danger' : ''} cn-num">${dirtyCount} / ${sickCount}</span></div>
            <div class="cn-stat"><span class="cn-stat-label">诱虫箱</span><span class="cn-stat-val cn-num">${box.unlocked ? `${box.count}/${boxCap}` : '购首禽解锁'}</span></div>
          </div>
          <div class="cn-actions">
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="collect-all-animals"${pendingTotal === 0 ? ' disabled' : ''}>一键收产 (${pendingTotal})</button>
            <button type="button" class="cn-btn cn-btn-sm" data-act="feed-all-animals"${animals.length === 0 ? ' disabled' : ''}>全部喂食</button>
            <button type="button" class="cn-btn cn-btn-sm" data-act="clean-all-animals"${animals.length === 0 ? ' disabled' : ''}>全部清洁</button>
            <button type="button" class="cn-btn cn-btn-sm" data-act="collect-insect-box"${(!box.unlocked || box.count <= 0) ? ' disabled' : ''}>收虫 (${box.count || 0})</button>
          </div>
          ${box.unlocked ? `
            <div class="cn-kv">
              <span class="cn-kv-k">${escapeHtml(boxDef.name)} · 下次产虫 <span class="cn-num">${escapeHtml(formatClockTime(box.lastProducedAt + 6 * HOUR_MS, nowMs))}</span></span>
              ${nextBox ? `<button type="button" class="cn-btn cn-btn-sm" data-act="upgrade-insect-box"${state.gold < nextBox.upgradeCost ? ' disabled' : ''}>升级 (${fmtNum(nextBox.upgradeCost)}金)</button>` : '<span class="cn-tag cn-tag-ok">满级</span>'}
            </div>
          ` : ''}
        </div>
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">动物列表</span>
            <span class="cn-card-sub">按物种合并</span>
          </div>
          <div class="cn-list">${speciesHtml}</div>
        </div>
      </div>

      <div class="cn-col-right">
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">饲料槽与自动补买</span>
            <span class="cn-card-sub cn-num">${escapeHtml(troughDef.name)} (${troughDef.hours}h)</span>
          </div>
          <div class="cn-kv">
            <span class="cn-kv-k">自动饲料槽上限 <span class="cn-num">${troughDef.hours} 小时</span></span>
            ${nextTrough ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="upgrade-feed-trough"${state.gold < nextTrough.upgradeCost ? ' disabled' : ''}>升级至 ${nextTrough.hours}h (${fmtNum(nextTrough.upgradeCost)}金)</button>` : '<span class="cn-tag cn-tag-ok">已满级</span>'}
          </div>
          <label class="cn-kv">
            <span class="cn-kv-k">规则适用物种</span>
            <select class="cn-select" data-input="ranch-rule-species" data-field-key="ranch-rule-species">
              ${Object.values(ANIMALS).map((a) => `<option value="${escapeHtml(a.id)}"${a.id === ruleSpeciesId ? ' selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
            </select>
          </label>
          <label class="cn-toggle-row">
            <span>启用自动补买口粮</span>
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
        </div>

        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">快捷制作饲料</span>
            <span class="cn-card-sub">即时完成</span>
          </div>
          <div class="cn-list">
            ${feedRecipes.map((r) => {
              const ingStr = r.ingredients.map((i) => `${ITEMS[i.id]?.name}×${i.qty}(${getAvailableInventory(state, i.id)})`).join(' + ');
              const can1 = r.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
              const can5 = r.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty * 5);
              return `
                <div class="cn-row">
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
        </div>
      </div>
    </div>
  `;
}

function renderPondSubpage(state, uiState, nowMs) {
  const ponds = state.ponds || {};
  const fishKings = state.expeditions?.permanentDiscoveries?.fishKings || [];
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

          if (slot.status === 'growing') {
            if (isDirty) {
              rowCls = 'is-danger';
              const penaltyAt = Number(slot.dirtySinceMs) + 24 * HOUR_MS;
              const spoilAt = Number(slot.dirtySinceMs) + 48 * HOUR_MS;
              const past24h = nowMs >= penaltyAt || slot.dirtyYieldPenalty;
              statusLine = `水质恶化 · 报废 ${formatClockTime(spoilAt, nowMs)}`;
              dirtySubLine = past24h
                ? `已触发减产30% · 48h报废期限 ${formatClockTime(spoilAt, nowMs)}`
                : `24h减产期限 ${formatClockTime(penaltyAt, nowMs)} · 48h报废期限 ${formatClockTime(spoilAt, nowMs)}`;
            } else {
              const remMs = Math.max(0, (Number(slot.batchHours) || 0) * HOUR_MS - (Number(slot.grownMs) || 0));
              statusLine = `成熟 ${formatClockTime(nowMs + remMs, nowMs)} · 净水至 ${formatClockTime(slot.nextDirtyAt, nowMs)}`;
            }
          } else if (slot.status === 'mature') {
            rowCls = 'is-ready';
            statusLine = `已成熟 · 报废 ${formatClockTime(slot.spoilAt, nowMs)}`;
          } else if (slot.status === 'spoiled') {
            rowCls = 'is-danger';
            statusLine = '已报废';
          }

          return `
            <div class="cn-row ${rowCls}">
              <div class="cn-row-head">
                <span class="cn-row-title">#${slotId + 1} ${aq ? escapeHtml(aq.name) : '空位'}</span>
                <span class="cn-row-right cn-num">${escapeHtml(statusLine)}</span>
              </div>
              <div class="cn-row-meta">
                ${bait ? `<span>用饵:${escapeHtml(bait.name)}</span>` : ''}
                ${slot.status !== 'empty' ? `<span class="cn-num">水质 ${Math.round(clampPct(slot.waterQuality ?? 100))}%</span>` : ''}
                ${dirtySubLine ? `<span class="cn-tag cn-tag-danger cn-num">${escapeHtml(dirtySubLine)}</span>` : ''}
                ${ev ? `<span class="cn-tag cn-tag-rare">${escapeHtml(ev.name)}</span>` : ''}
              </div>
              <div class="cn-actions-wrap">
                ${slot.status === 'empty' ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="select-pond-slot" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}">选此位投苗</button>` : ''}
                ${slot.status === 'growing' ? `
                  <button type="button" class="cn-btn cn-btn-sm" data-act="clean-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}"${isDirty ? '' : ' disabled'} title="${isDirty ? '免费清塘换水' : '水质良好，无需免费清塘'}">${isDirty ? '清塘换水' : '水质良好(无需清塘)'}</button>
                  <button type="button" class="cn-btn cn-btn-sm" data-act="clean-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}" data-purifier="1"${purifierAvail <= 0 ? ' disabled' : ''}>${isDirty ? `净水剂清塘(保洁至${escapeHtml(formatClockTime(nowMs + purifierHours * HOUR_MS, nowMs))})` : `净水剂保养(延至${escapeHtml(formatClockTime(nowMs + purifierHours * HOUR_MS, nowMs))})`}</button>
                ` : ''}
                ${slot.status === 'mature' ? `
                  <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="harvest-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}" data-king="keep">收获</button>
                  <button type="button" class="cn-btn cn-btn-sm" data-act="harvest-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}" data-king="sell">遇鱼王高价售出</button>
                ` : ''}
                ${slot.status === 'spoiled' ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="clear-spoiled-pond" data-pool-id="${escapeHtml(def.id)}" data-slot-id="${slotId}">清理报废</button>` : ''}
              </div>
            </div>
          `;
        }).join('');

    return `
      <div class="cn-card">
        <div class="cn-card-head">
          <span class="cn-card-title">${escapeHtml(def.name)}</span>
          <span class="cn-card-sub cn-num">${pState.unlocked ? `${pState.maxSlots}/${def.maxSlots} 位` : '未开放'}</span>
        </div>
        <div class="cn-list">${slotsHtml}</div>
        ${pState.unlocked && nextSlotCost !== null ? `
          <button type="button" class="cn-btn cn-btn-sm" data-act="expand-pond-slot" data-pool-id="${def.id}"${state.gold < nextSlotCost ? ' disabled' : ''}>扩建养殖位 (${fmtNum(nextSlotCost)} 金)</button>
        ` : ''}
      </div>
    `;
  }).join('');

  // 右栏投苗配置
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
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">鱼塘概览</span>
            <span class="cn-card-sub cn-num">鱼王记录 ${fishKings.length} 条</span>
          </div>
          <div class="cn-actions">
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="harvest-all-ponds"${matureCount === 0 ? ' disabled' : ''}>一键收取水产 (${matureCount})</button>
            <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="switch-tab" data-tab="shop" data-shop-cat="fry">去买鱼苗</button>
          </div>
          ${fishKings.length > 0 ? `<div class="cn-muted">最新鱼王：${escapeHtml(fishKings[fishKings.length - 1].title)} (<span class="cn-num">${Number(fishKings[fishKings.length - 1].weightKg) || 0}kg</span>)</div>` : ''}
        </div>
        ${poolsHtml}
      </div>

      <div class="cn-col-right">
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">投苗与鱼饵配置</span>
            <span class="cn-card-sub">${escapeHtml(POND_POOLS[poolId].name)}</span>
          </div>
          <div class="cn-chips">
            ${Object.values(POND_POOLS).map((p) => `
              <button type="button" class="cn-chip${poolId === p.id ? ' is-active' : ''}" data-act="select-pond-pool" data-pool-id="${p.id}"${ponds[p.id]?.unlocked ? '' : ' disabled'}>${escapeHtml(p.name)}</button>
            `).join('')}
          </div>
          ${!curPool?.unlocked ? '<div class="cn-empty">请先在左侧开启该鱼塘。</div>' : `
            ${selectedFish ? `
              <label class="cn-kv">
                <span class="cn-kv-k">水产品种</span>
                <select class="cn-select" data-input="pond-fish" data-field-key="pond-fish">
                  ${poolFish.map((f) => `<option value="${escapeHtml(f.id)}"${f.id === selectedFish.id ? ' selected' : ''}>${escapeHtml(f.name)} (${f.hours}h · 苗${getTotalInventory(state, `fry_${f.id}`)})</option>`).join('')}
                </select>
              </label>
              <label class="cn-kv">
                <span class="cn-kv-k">选择鱼饵</span>
                <select class="cn-select" data-input="pond-bait" data-field-key="pond-bait">
                  ${acceptBaits.map((bId) => {
                    const b = BAITS[bId];
                    return `<option value="${escapeHtml(bId)}"${bId === selectedBait ? ' selected' : ''}>${escapeHtml(b?.name || bId)} (存${getAvailableInventory(state, bId)})</option>`;
                  }).join('')}
                </select>
              </label>
              <div class="cn-kv-list">
                <div class="cn-kv"><span class="cn-kv-k">鱼苗 / 鱼饵消耗</span><span class="cn-kv-v cn-num">苗 1 (存${fryStock}) · 饵 ${baitNeed} (存${baitStock})</span></div>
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

        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">快捷制作鱼饵</span>
            <span class="cn-card-sub">即时完成</span>
          </div>
          <div class="cn-list">
            ${baitRecipes.map((r) => {
              const ingStr = r.ingredients.map((i) => `${ITEMS[i.id]?.name}×${i.qty}(${getAvailableInventory(state, i.id)})`).join(' + ');
              const can1 = r.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
              return `
                <div class="cn-row">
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

function renderRanchPage(state, uiState, nowMs) {
  const sub = uiState.ranchSubtab === 'pond' ? 'pond' : 'ranch';
  return `
    <div class="cn-subtabs">
      <button type="button" class="cn-subtab${sub === 'ranch' ? ' is-active' : ''}" data-act="set-ranch-subtab" data-sub="ranch">牧场 (${(state.animals || []).length}/${state.ranchCapacity})</button>
      <button type="button" class="cn-subtab${sub === 'pond' ? ' is-active' : ''}" data-act="set-ranch-subtab" data-sub="pond">鱼塘 (三池)</button>
    </div>
    ${sub === 'pond' ? renderPondSubpage(state, uiState, nowMs) : renderRanchSubpage(state, uiState, nowMs)}
  `;
}

/* ==========================================================================
 * Page 3: 加工
 * ========================================================================== */
function renderProcessPage(state, uiState, nowMs) {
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
      <div class="cn-card cn-card-muted">
        <div class="cn-card-head">
          <span class="cn-card-title">${l.name}</span>
          <span class="cn-card-sub cn-num">并行 ${lineState.maxSlots} 位 · 队列 ${tasks.length}</span>
        </div>
        ${tasks.length === 0 ? '<div class="cn-muted">当前空闲</div>' : `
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
              return `
                <div class="cn-row${t.status === 'done' ? ' is-ready' : ''}">
                  <div class="cn-row-head">
                    <span class="cn-row-title">${escapeHtml(t.name)} ×${Number(t.qty) || 1} ${t.status === 'waiting_deps' ? '<span class="cn-tag cn-tag-warn">待料</span>' : ''}</span>
                    <span class="cn-row-right cn-num">${escapeHtml(statusText)}</span>
                  </div>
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
            <div class="cn-row">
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
            <div class="cn-row">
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
            <div class="cn-row">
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
            <div class="cn-kv"><span class="cn-kv-k">${escapeHtml(EXPEDITION_EQUIPMENT[u.itemId]?.name || u.itemId)} ${u.inUse ? '[探险中]' : ''}</span><span class="cn-kv-v cn-num">耐久 ${u.durability}/${u.maxDurability}</span></div>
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
            <div class="cn-row">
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
    // 目标反推
    const recList = Object.values(RECIPES);
    const targetId = RECIPES[uiState.treeRecipeId] ? uiState.treeRecipeId : recList[0].id;
    const batches = Math.max(1, Math.min(4, Number(uiState.treeBatches) || 1));
    const tree = computeRecipeMaterialTree(state, targetId, batches);
    const missingRawEntries = Object.entries(tree?.missingRaw || {});
    const steps = tree?.stepBreakdown || [];
    rightBody = `
      <label class="cn-kv">
        <span class="cn-kv-k">反推目标菜谱</span>
        <select class="cn-select" data-input="tree-recipe" data-field-key="tree-recipe">
          ${recList.map((r) => `<option value="${escapeHtml(r.id)}"${r.id === targetId ? ' selected' : ''}>${escapeHtml(r.name)} (Lv.${r.unlockLevel} · ${r.hours}h)</option>`).join('')}
        </select>
      </label>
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
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">加工工位队列</span>
            <span class="cn-card-sub cn-num">已完成 ${totalDone}</span>
          </div>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="collect-processing"${totalDone === 0 ? ' disabled' : ''}>一键收取已完成 (${totalDone})</button>
          ${(state.clothCare?.beddingUntilMs > nowMs || state.clothCare?.cushionUntilMs > nowMs) ? `
            <div class="cn-muted cn-num">
              ${state.clothCare.beddingUntilMs > nowMs ? `舒眠床品生效至 ${escapeHtml(formatClockTime(state.clothCare.beddingUntilMs, nowMs))} ` : ''}
              ${state.clothCare.cushionUntilMs > nowMs ? `驻场软垫生效至 ${escapeHtml(formatClockTime(state.clothCare.cushionUntilMs, nowMs))}` : ''}
            </div>
          ` : ''}
          ${queueHtml}
        </div>
      </div>

      <div class="cn-col-right">
        <div class="cn-subtabs">
          <button type="button" class="cn-subtab${sub === 'standard' ? ' is-active' : ''}" data-act="set-process-subtab" data-sub="standard">标准加工</button>
          <button type="button" class="cn-subtab${sub === 'feedbait' ? ' is-active' : ''}" data-act="set-process-subtab" data-sub="feedbait">饲料鱼饵</button>
          <button type="button" class="cn-subtab${sub === 'craft' ? ' is-active' : ''}" data-act="set-process-subtab" data-sub="craft">织造手作</button>
          <button type="button" class="cn-subtab${sub === 'tree' ? ' is-active' : ''}" data-act="set-process-subtab" data-sub="tree">目标反推</button>
        </div>
        <div class="cn-card">${rightBody}</div>
      </div>
    </div>
  `;
}

/* ==========================================================================
 * Page 4: 餐厅 (完全静默，零人物对话)
 * ========================================================================== */
function renderRestaurantPage(state, uiState, nowMs) {
  const rest = state.restaurant;
  const hist = rest.salesHistory || {};
  const trend = rest.dailyTrend || { hotCuisine: 'homestyle', recommendedIds: [], tomorrowHotCuisine: 'staple' };
  const showcase = rest.showcase || { salesTier: 1, maxSlots: 2, slotCapacity: 64, slots: [] };
  const tierCfg = EXPANSION_COSTS.showcaseTiers[(showcase.salesTier || 1) - 1] || EXPANSION_COSTS.showcaseTiers[0];
  const prep = rest.prepCabinet || { maxItems: 24, items: [] };
  const stoves = rest.stoves || [];
  const idleStoves = stoves.filter((s) => s.status === 'idle');
  const activeStove = idleStoves.find((s) => s.id === uiState.restStoveId) || idleStoves[0] || null;

  const nonEmptySlots = (showcase.slots || []).filter((s) => s.count > 0);
  const perStackBase = nonEmptySlots.length > 0 ? tierCfg.ratePerHour / nonEmptySlots.length : 0;

  const stovesHtml = stoves.map((s) => {
    const rec = s.recipeId ? RECIPES[s.recipeId] : null;
    let statusTag = '<span class="cn-tag">空闲</span>';
    let timeText = '可开锅';
    let btnHtml = '';
    if (s.status === 'cooking') {
      statusTag = '<span class="cn-tag cn-tag-warn">烹制中</span>';
      timeText = `出锅 ${formatClockTime(s.readyAt, nowMs)}`;
    } else if (s.status === 'ready') {
      statusTag = '<span class="cn-tag cn-tag-ok">出锅待端</span>';
      timeText = `糊锅 ${formatClockTime(s.burnAt, nowMs)}`;
      btnHtml = `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="serve-dish" data-stove-id="${s.id}">端菜上架</button>`;
    } else if (s.status === 'burned') {
      statusTag = '<span class="cn-tag cn-tag-danger">已糊锅</span>';
      timeText = '需清理';
      btnHtml = `<button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="clear-burned-stove" data-stove-id="${s.id}">刷锅清理</button>`;
    } else {
      btnHtml = `<button type="button" class="cn-btn cn-btn-sm${activeStove?.id === s.id ? ' cn-btn-primary' : ''}" data-act="select-stove" data-stove-id="${s.id}">选此灶台</button>`;
    }
    return `
      <div class="cn-row${s.status === 'ready' ? ' is-ready' : (s.status === 'burned' ? ' is-danger' : '')}">
        <div class="cn-row-head">
          <span class="cn-row-title">灶台 ${s.id + 1} ${rec ? `· ${escapeHtml(rec.name)} ×${s.batches}` : ''} ${statusTag}</span>
          <span class="cn-row-right cn-num">${escapeHtml(timeText)}</span>
        </div>
        <div class="cn-row-meta">
          ${s.status !== 'idle' ? `<span>${s.reserveShowcase ? '已预留橱窗' : '未预留橱窗'}</span>` : ''}
          ${btnHtml}
        </div>
      </div>
    `;
  }).join('');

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
        return `
          <div class="cn-row">
            <div class="cn-row-head">
              <span class="cn-row-title">${escapeHtml(rec?.name || slot.recipeId)} [${QUALITIES[slot.quality]?.name || '普通'}]</span>
              <span class="cn-row-right cn-num">${slot.count}/${showcase.slotCapacity} 份</span>
            </div>
            <div class="cn-row-meta cn-num">
              <span>单价 ${displayPrice} 金</span>
              <span>售速 ${speed.toFixed(1)}/h</span>
              <span>预计售罄 ${escapeHtml(formatClockTime(sellOutMs, nowMs))}</span>
            </div>
            <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="withdraw-showcase" data-index="${idx}">撤回至备餐柜</button>
          </div>
        `;
      }).join('');

  const prepHtml = (prep.items || []).length === 0
    ? '<div class="cn-muted">备餐柜空</div>'
    : prep.items.map((it, idx) => `
        <div class="cn-row">
          <div class="cn-row-head">
            <span class="cn-row-title">${escapeHtml(RECIPES[it.recipeId]?.name || it.recipeId)} ×${Number(it.count) || 0}</span>
            <span class="cn-row-right cn-num">${Number(it.unitPrice) || 0} 金/份</span>
          </div>
          <div class="cn-actions">
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="relist-prep" data-index="${idx}">重新上架</button>
            <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="discard-prep" data-index="${idx}">折价处理</button>
          </div>
        </div>
      `).join('');

  // 右栏 44 道菜谱筛选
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

  const recipesHtml = recipes.map((r) => {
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
    const isHot = r.cuisine === trend.hotCuisine;
    const isRec = (trend.recommendedIds || []).includes(r.id);
    const ingChecks = r.ingredients.map((i) => {
      const need = i.qty * useBatches;
      const have = getAvailableInventory(state, i.id);
      return { name: ITEMS[i.id]?.name || i.id, need, have, ok: have >= need };
    });
    const hasAllIngs = ingChecks.every((x) => x.ok);
    const nameplateCost = r.feast ? 8000 : (r.hours >= 24 ? 6000 : 4000);

    return `
      <div class="cn-row${isRec ? ' is-selected' : ''}">
        <div class="cn-row-head">
          <span class="cn-row-title">
            ${escapeHtml(r.name)}
            <span class="cn-tag cn-num">${r.hours}h</span>
            <span class="cn-tag cn-num">${tier.stars}星</span>
            ${isHot ? '<span class="cn-tag cn-tag-warn">热卖+25%速</span>' : ''}
            ${isRec ? '<span class="cn-tag cn-tag-rare">今日推荐+15%价</span>' : ''}
            ${mastery.nameplateBought ? '<span class="cn-tag cn-tag-ok">招牌铭牌</span>' : ''}
          </span>
          <span class="cn-row-right cn-num">均价 ${outcome.expectedUnitPrice}金 (本${outcome.unitCost})</span>
        </div>
        <div class="cn-row-meta">
          <span>${escapeHtml(CUISINES[r.cuisine]?.name || r.cuisine)}</span>
          <span class="cn-num">每锅 ${outcome.batchOutput} 份</span>
          <span class="cn-num">成菜: 普${Math.round(outcome.normalProb * 100)}%(${outcome.normalPrice}金) · 精${Math.round(outcome.fineProb * 100)}%(${outcome.finePrice}金) · 特${Math.round(outcome.primeProb * 100)}%(${outcome.primePrice}金)</span>
          <span>${ingChecks.map((x) => `${escapeHtml(x.name)} ${x.have}/${x.need}`).join(' · ')}</span>
        </div>
        ${!unlock.ok ? `<div class="cn-tag cn-tag-danger">${escapeHtml(unlock.reason)}</div>` : `
          <div class="cn-actions-wrap">
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="cook-dish" data-recipe-id="${escapeHtml(r.id)}"${(!activeStove || !hasAllIngs) ? ' disabled' : ''}>
              开锅${useBatches > 1 ? ` ×${useBatches}` : ''}
            </button>
            ${tier.stars >= 5 && !mastery.nameplateBought ? `
              <button type="button" class="cn-btn cn-btn-sm" data-act="buy-nameplate" data-recipe-id="${escapeHtml(r.id)}"${state.gold < nameplateCost ? ' disabled' : ''}>制作五星铭牌 (${fmtNum(nameplateCost)}金)</button>
            ` : ''}
          </div>
        `}
      </div>
    `;
  }).join('');

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">今日营业数据</span>
            <span class="cn-card-sub cn-num">累计 ${fmtNum(hist.totalRevenue || 0)} 金</span>
          </div>
          <div class="cn-stats cn-stats-4">
            <div class="cn-stat"><span class="cn-stat-label">今日收入</span><span class="cn-stat-val is-gold cn-num">${fmtNum(hist.todayRevenue || 0)}</span></div>
            <div class="cn-stat"><span class="cn-stat-label">今日成本</span><span class="cn-stat-val cn-num">${fmtNum(hist.todayCost || 0)}</span></div>
            <div class="cn-stat"><span class="cn-stat-label">今日净利润</span><span class="cn-stat-val is-ok cn-num">${fmtNum(hist.todayProfit || 0)}</span></div>
            <div class="cn-stat"><span class="cn-stat-label">今日售出</span><span class="cn-stat-val cn-num">${fmtNum(hist.todaySold || 0)} 份</span></div>
          </div>
          <div class="cn-kv-list">
            <div class="cn-kv"><span class="cn-kv-k">今日热门菜系 (+25%售速)</span><span class="cn-kv-v">${escapeHtml(CUISINES[trend.hotCuisine]?.name || '')}</span></div>
            <div class="cn-kv"><span class="cn-kv-k">今日推荐菜 (+15%售价)</span><span class="cn-kv-v">${(trend.recommendedIds || []).map((id) => escapeHtml(RECIPES[id]?.name || id)).join('、') || '暂无'}</span></div>
            <div class="cn-kv"><span class="cn-kv-k">明日预告菜系</span><span class="cn-kv-v">${escapeHtml(CUISINES[trend.tomorrowHotCuisine]?.name || '')}</span></div>
          </div>
        </div>

        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">灶台状态</span>
            <span class="cn-card-sub cn-num">${stoves.length}/6 口</span>
          </div>
          <div class="cn-list">${stovesHtml}</div>
        </div>

        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">橱窗 (${escapeHtml(tierCfg.name)})</span>
            <span class="cn-card-sub cn-num">${nonEmptySlots.length}/${showcase.maxSlots} 格 · 总速 ${tierCfg.ratePerHour}/h</span>
          </div>
          <div class="cn-list">${showcaseHtml}</div>
          ${nonEmptySlots.length > 0 ? '<div class="cn-muted">预计售罄按当前在售格均分计算；他菜售空或跨日热门/推荐变化可能影响实际售速。</div>' : ''}
        </div>

        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">备餐柜</span>
            <span class="cn-card-sub cn-num">${(prep.items || []).reduce((s, it) => s + it.count, 0)}/${prep.maxItems} 份</span>
          </div>
          <div class="cn-list">${prepHtml}</div>
        </div>
      </div>

      <div class="cn-col-right">
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">菜谱大全 (44 道)</span>
            <span class="cn-card-sub cn-num">${activeStove ? `目标: 灶台 ${activeStove.id + 1}` : '无空闲灶台'}</span>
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

/* ==========================================================================
 * Page 5: 小宠 (名单 | 学院 | 打工 | 探险 | 家具)
 * ========================================================================== */
function renderPetsOverviewCard(state, nowMs) {
  const pets = state.pets || [];
  const eggs = state.petEggs || [];
  const recentHatched = state.recentHatched || [];
  const limits = getPetSlotLimits(state.level);
  const countBy = (st) => pets.filter((p) => p.status === st).length;
  const collectedCoats = state.expeditions?.permanentDiscoveries?.coats || [];

  const eggsHtml = eggs.length > 0 ? `
    <div class="cn-actions-wrap">
      ${eggs.map((egg) => {
        const coat = PET_COATS[egg.coatId] || { name: egg.coatId };
        const ready = egg.hatchAt <= nowMs;
        return `<span class="cn-tag cn-num">待孵「${escapeHtml(coat.name)}」· ${ready ? '即将自动孵化' : `预计 ${escapeHtml(formatClockTime(egg.hatchAt, nowMs))} 自动孵化`}</span>`;
      }).join('')}
    </div>
  ` : '';

  const recentHatchedHtml = recentHatched.length > 0 ? `
    <div class="cn-actions-wrap">
      ${recentHatched.slice(0, 3).map((rh) => {
        const coat = PET_COATS[rh.coatId] || { name: rh.coatId };
        const pers = PET_PERSONALITIES[rh.personality] || { name: rh.personality };
        return `<button type="button" class="cn-chip is-active" data-act="select-pet" data-uid="${escapeHtml(rh.uid)}">新孵：${escapeHtml(rh.name)} (${escapeHtml(coat.name)}·${escapeHtml(pers.name)})</button>`;
      }).join('')}
    </div>
  ` : '';

  const basicEggsHtml = `
    <div class="cn-kv">
      <span class="cn-kv-k">领养基础蛋 (Lv.2 · 300金)</span>
      <span class="cn-actions-wrap">
        ${Object.values(BASIC_PET_EGGS).map((eg) => {
          const canAdopt = state.level >= eg.unlockLevel && state.gold >= eg.buyPrice;
          const owned = collectedCoats.includes(eg.coatId);
          return `<button type="button" class="cn-btn cn-btn-sm" data-act="buy-pet-egg" data-coat-id="${escapeHtml(eg.coatId)}"${canAdopt ? '' : ' disabled'}>${escapeHtml(PET_COATS[eg.coatId]?.name || eg.name)}${owned ? '√' : ''}</button>`;
        }).join('')}
      </span>
    </div>
  `;

  return `
    <div class="cn-card">
      <div class="cn-card-head">
        <span class="cn-card-title">咪芽总览 (${pets.length} 只)</span>
        <span class="cn-card-sub cn-num">上限 驻${countBy('station')}/${limits.station} · 工${countBy('working')}/${limits.job} · 探${(state.expeditions?.active || []).length}/${limits.expeditionTeams}</span>
      </div>
      <div class="cn-row-meta cn-num">
        <span>在家 ${countBy('idle')}</span>
        <span>驻场 ${countBy('station')}</span>
        <span>打工 ${countBy('working')}</span>
        <span>探险 ${countBy('expedition')}</span>
        <span>学习 ${countBy('studying')}</span>
        <span>休养 ${countBy('resting')}</span>
      </div>
      ${eggsHtml}
      ${recentHatchedHtml}
      ${basicEggsHtml}
      <div class="cn-actions">
        <button type="button" class="cn-btn cn-btn-sm" data-act="care-all-pets"${pets.length === 0 ? ' disabled' : ''}>全体一键喂洗</button>
        <button type="button" class="cn-btn cn-btn-sm" data-act="restore-last-assignments"${pets.length === 0 ? ' disabled' : ''}>一键续派上次岗位</button>
      </div>
    </div>
  `;
}

function renderPetsSubList(state, uiState, nowMs, overviewHtml = '') {
  const pets = state.pets || [];
  const filtered = uiState.petFilter === 'care'
    ? pets.filter((p) => p.sick || p.stamina < 60 || p.cleanliness < 60 || p.happiness < 60)
    : pets;
  const activePet = pets.find((p) => p.uid === uiState.selectedPetUid) || filtered[0] || pets[0] || null;
  const renameVal = activePet ? (uiState.petRenameText || activePet.name) : '';

  const listHtml = filtered.length === 0
    ? '<div class="cn-empty">暂无符合条件的咪芽（待孵蛋到期后将自动孵化）。</div>'
    : filtered.map((p) => {
        const coat = PET_COATS[p.coatId] || { name: p.coatId };
        const stg = PET_STAGES[p.stage] || PET_STAGES.sprout;
        const selected = activePet?.uid === p.uid;
        return `
          <div class="cn-row is-clickable${selected ? ' is-selected' : ''}${p.sick ? ' is-danger' : ''}" data-act="select-pet" data-uid="${escapeHtml(p.uid)}">
            <div class="cn-row-head">
              <span class="cn-row-title">${escapeHtml(p.name)} <span class="cn-tag">${escapeHtml(coat.name)}</span> <span class="cn-tag">${escapeHtml(stg.name)}</span></span>
              <span class="cn-row-right">${escapeHtml(getPetStatusLabel(p))}</span>
            </div>
            <div class="cn-row-meta cn-num">
              <span>体力 ${Math.round(p.stamina)}/${p.maxStamina}</span>
              <span>清洁 ${Math.round(p.cleanliness)}</span>
              <span>心情 ${Math.round(p.happiness)}</span>
              ${p.sick ? '<span class="cn-tag cn-tag-danger">生病</span>' : ''}
            </div>
          </div>
        `;
      }).join('');

  let detailHtml = '<div class="cn-empty">选择一只咪芽查看详情。</div>';
  if (activePet) {
    const coat = PET_COATS[activePet.coatId] || { name: activePet.coatId };
    const stg = PET_STAGES[activePet.stage] || PET_STAGES.sprout;
    const pers = PET_PERSONALITIES[activePet.personality] || {};
    const talents = (activePet.talents || []).map((tId) => PET_TALENTS[tId]).filter(Boolean);
    const canTrain2nd = (activePet.stage === 'flower_tail' || activePet.stage === 'full_bloom') && (activePet.talents || []).length < 2 && activePet.status === 'idle';
    const availableTalents = Object.values(PET_TALENTS).filter((t) => !(activePet.talents || []).includes(t.id));
    const selectedSecondTalent = availableTalents.some((t) => t.id === uiState.petSecondTalentId)
      ? uiState.petSecondTalentId
      : (availableTalents[0]?.id || '');
    const hasMasterOrExpert = Object.values(activePet.certs || {}).some((c) => c >= 4)
      || Object.keys(TOWN_JOBS).some((jId) => getPetJobHours(activePet, jId) >= 240);
    const effects = getManorFurnitureEffects(state, nowMs);
    const secondTalentCost = Math.round(1500 * Math.max(0.5, 1 - (effects.talentSpeedBonus || 0)));

    detailHtml = `
      <div class="cn-card-head">
        <span class="cn-card-title">${escapeHtml(activePet.name)}</span>
        <span class="cn-card-sub">${escapeHtml(coat.name)} · ${escapeHtml(stg.name)}</span>
      </div>
      <div class="cn-kv-list">
        <div class="cn-kv"><span class="cn-kv-k">状态</span><span class="cn-kv-v">${escapeHtml(getPetStatusLabel(activePet))}${activePet.task?.finishAt ? ` (${escapeHtml(formatClockTime(activePet.task.finishAt, nowMs))})` : ''}</span></div>
        <div class="cn-kv"><span class="cn-kv-k">有效照料时长</span><span class="cn-kv-v cn-num">${Math.floor((activePet.careAgeMs || 0) / HOUR_MS)} 小时</span></div>
        <div class="cn-kv"><span class="cn-kv-k">性格</span><span class="cn-kv-v">${escapeHtml(pers.name || activePet.personality)} · ${escapeHtml(pers.desc || '')}</span></div>
        <div class="cn-kv"><span class="cn-kv-k">天赋</span><span class="cn-kv-v">${talents.map((t) => `${escapeHtml(t.name)}(${escapeHtml(t.desc)})`).join('；')}</span></div>
        <div class="cn-kv"><span class="cn-kv-k">4系证书</span><span class="cn-kv-v cn-num">农${activePet.certs?.farming || 0} · 牧${activePet.certs?.husbandry || 0} · 烹${activePet.certs?.cooking || 0} · 探${activePet.certs?.exploration || 0}</span></div>
      </div>
      <div class="cn-actions-wrap">
        <button type="button" class="cn-btn cn-btn-sm" data-act="care-pet" data-uid="${escapeHtml(activePet.uid)}" data-care="feed">喂食+体力</button>
        <button type="button" class="cn-btn cn-btn-sm" data-act="care-pet" data-uid="${escapeHtml(activePet.uid)}" data-care="clean">洗净</button>
        <button type="button" class="cn-btn cn-btn-sm" data-act="care-pet" data-uid="${escapeHtml(activePet.uid)}" data-care="play">逗乐</button>
        ${activePet.sick ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="care-pet" data-uid="${escapeHtml(activePet.uid)}" data-care="heal">治病(需药剂)</button>` : ''}
      </div>
      <div class="cn-kv">
        <input type="text" class="cn-input" maxlength="14" value="${escapeHtml(renameVal)}" data-input="pet-rename" data-uid="${escapeHtml(activePet.uid)}" data-field-key="pet-rename:${escapeHtml(activePet.uid)}" placeholder="输入新名字" />
        <button type="button" class="cn-btn cn-btn-sm" data-act="rename-pet" data-uid="${escapeHtml(activePet.uid)}">改名</button>
      </div>
      <div class="cn-card-title">驻场分配</div>
      <div class="cn-chips">
        ${[
          ['', '在家'],
          ['farm', '菜园'],
          ['ranch', '牧场'],
          ['pond', '鱼塘'],
          ['processing', '加工坊'],
          ['kitchen', '餐厅灶台'],
        ].map(([area, lbl]) => {
          const isCur = (activePet.status === 'station' && activePet.stationRole?.area === area) || (!area && activePet.status === 'idle');
          return `<button type="button" class="cn-chip${isCur ? ' is-active' : ''}" data-act="assign-station" data-uid="${escapeHtml(activePet.uid)}" data-area="${area}">${lbl}</button>`;
        }).join('')}
      </div>
      <div class="cn-actions">
        <button type="button" class="cn-btn cn-btn-sm" data-act="toggle-pet-rest" data-uid="${escapeHtml(activePet.uid)}" data-resting="${activePet.status === 'resting' ? '0' : '1'}">${activePet.status === 'resting' ? '唤回庭院' : '零消耗休憩'}</button>
        ${hasMasterOrExpert && !activePet.memorialBought ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="buy-pet-memorial" data-uid="${escapeHtml(activePet.uid)}">定制纪念物</button>` : `<span class="cn-tag">${activePet.memorialBought ? '已藏专属纪念物' : '大师/专家后可制纪念物'}</span>`}
      </div>
      ${canTrain2nd ? `
        <div class="cn-kv">
          <select class="cn-select" data-input="pet-second-talent" data-field-key="pet-second-talent:${escapeHtml(activePet.uid)}">
            ${availableTalents.map((t) => `<option value="${escapeHtml(t.id)}"${selectedSecondTalent === t.id ? ' selected' : ''}>${escapeHtml(t.name)} · ${escapeHtml(t.desc)}</option>`).join('')}
          </select>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="train-second-talent" data-uid="${escapeHtml(activePet.uid)}"${state.gold < secondTalentCost ? ' disabled' : ''}>进修第二天赋 (${fmtNum(secondTalentCost)}金)</button>
        </div>
      ` : ''}
    `;
  }

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        ${overviewHtml}
        <div class="cn-card">
          <div class="cn-chips">
            <button type="button" class="cn-chip${uiState.petFilter === 'all' ? ' is-active' : ''}" data-act="set-pet-filter" data-filter="all">全部 (${pets.length})</button>
            <button type="button" class="cn-chip${uiState.petFilter === 'care' ? ' is-active' : ''}" data-act="set-pet-filter" data-filter="care">仅需照料</button>
          </div>
          <div class="cn-list">${listHtml}</div>
        </div>
      </div>
      <div class="cn-col-right">
        <div class="cn-card">${detailHtml}</div>
      </div>
    </div>
  `;
}

function renderPetsSubAcademy(state, uiState, nowMs, overviewHtml = '') {
  const pets = state.pets || [];
  const activePet = pets.find((p) => p.uid === uiState.selectedPetUid) || pets[0] || null;
  const effects = getManorFurnitureEffects(state, nowMs);
  const stageOrder = ['sprout', 'curl', 'flower_tail', 'full_bloom'];

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        ${overviewHtml}
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">选择学员咪芽</span>
            <span class="cn-card-sub">学费折扣 ${Math.round(effects.tuitionDiscount * 100)}%</span>
          </div>
          ${pets.length === 0 ? '<div class="cn-empty">请先孵化咪芽。</div>' : `
            <div class="cn-list">
              ${pets.map((p) => `
                <div class="cn-row is-clickable${activePet?.uid === p.uid ? ' is-selected' : ''}" data-act="select-pet" data-uid="${escapeHtml(p.uid)}">
                  <div class="cn-row-head">
                    <span class="cn-row-title">${escapeHtml(p.name)} (${escapeHtml(PET_STAGES[p.stage]?.name || '')})</span>
                    <span class="cn-row-right">${p.status === 'studying' ? `毕业 ${escapeHtml(formatClockTime(p.task?.finishAt, nowMs))}` : escapeHtml(getPetStatusLabel(p))}</span>
                  </div>
                  <div class="cn-row-meta cn-num">农${p.certs?.farming || 0} · 牧${p.certs?.husbandry || 0} · 烹${p.certs?.cooking || 0} · 探${p.certs?.exploration || 0}</div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
      <div class="cn-col-right">
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">学院课程 (4系 16级)</span>
            <span class="cn-card-sub">${activePet ? escapeHtml(activePet.name) : '未选择'}</span>
          </div>
          ${!activePet ? '<div class="cn-empty">请先在左侧选择咪芽。</div>' : Object.values(ACADEMY_BRANCHES).map((br) => {
            const curTier = activePet.certs?.[br.id] || 0;
            const courses = ACADEMY_COURSES[br.id] || [];
            return `
              <div class="cn-card cn-card-muted">
                <div class="cn-card-head">
                  <span class="cn-card-title">${escapeHtml(br.name)}</span>
                  <span class="cn-card-sub cn-num">当前 ${curTier}/4 级</span>
                </div>
                <div class="cn-list">
                  ${courses.map((c) => {
                    const tCfg = ACADEMY_TIERS[c.tier - 1];
                    const done = curTier >= c.tier;
                    const isNext = c.tier === curTier + 1;
                    const stageOk = stageOrder.indexOf(activePet.stage) >= stageOrder.indexOf(tCfg.minStage);
                    const cost = Math.round(tCfg.cost * (1 - effects.tuitionDiscount));
                    const canEnroll = isNext && activePet.status === 'idle' && !activePet.sick && stageOk && state.gold >= cost;
                    return `
                      <div class="cn-kv">
                        <span class="cn-kv-k">${escapeHtml(c.name)} · ${escapeHtml(c.ability)} <span class="cn-muted cn-num">(${tCfg.hours}h · ${fmtNum(cost)}金 · 需${PET_STAGES[tCfg.minStage].name})</span></span>
                        ${done ? '<span class="cn-tag cn-tag-ok">已毕业</span>' : (isNext ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="start-academy" data-uid="${escapeHtml(activePet.uid)}" data-branch="${br.id}" data-tier="${c.tier}"${canEnroll ? '' : ' disabled'}>报名</button>` : '<span class="cn-tag">待前置</span>')}
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    </div>
  `;
}

function renderPetsSubJobs(state, uiState, nowMs, overviewHtml = '') {
  const pets = state.pets || [];
  const activePet = pets.find((p) => p.uid === uiState.selectedPetUid) || pets[0] || null;
  const hours = [6, 12, 24].includes(Number(uiState.jobHours)) ? Number(uiState.jobHours) : 6;
  const limits = getPetSlotLimits(state.level);
  const workingCount = pets.filter((p) => p.status === 'working').length;

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        ${overviewHtml}
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">选择派遣咪芽</span>
            <span class="cn-card-sub cn-num">岗位 ${workingCount}/${limits.job}</span>
          </div>
          <div class="cn-chips">
            ${[6, 12, 24].map((h) => `
              <button type="button" class="cn-chip${hours === h ? ' is-active' : ''}" data-act="set-job-hours" data-hours="${h}">${h}小时班次</button>
            `).join('')}
          </div>
          ${pets.length === 0 ? '<div class="cn-empty">暂无咪芽</div>' : `
            <div class="cn-list">
              ${pets.map((p) => `
                <div class="cn-row is-clickable${activePet?.uid === p.uid ? ' is-selected' : ''}" data-act="select-pet" data-uid="${escapeHtml(p.uid)}">
                  <div class="cn-row-head">
                    <span class="cn-row-title">${escapeHtml(p.name)}</span>
                    <span class="cn-row-right">${p.status === 'working' ? `归来 ${escapeHtml(formatClockTime(p.task?.finishAt, nowMs))}` : escapeHtml(getPetStatusLabel(p))}</span>
                  </div>
                  <div class="cn-row-meta cn-num">体力 ${Math.round(p.stamina)}/${p.maxStamina}</div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
      <div class="cn-col-right">
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">镇上打工 (8条职业线)</span>
            <span class="cn-card-sub">${activePet ? escapeHtml(activePet.name) : '未选择'}</span>
          </div>
          <div class="cn-list">
            ${Object.values(TOWN_JOBS).map((job) => {
              const profHours = activePet ? getPetJobHours(activePet, job.id) : 0;
              const profTier = getJobProficiencyTier(profHours);
              const wageRes = activePet ? computeJobWage(state, activePet, job.id, hours) : { ok: false, reason: '请先选择咪芽' };
              const canSend = Boolean(activePet && activePet.status === 'idle' && !activePet.sick && activePet.stamina >= 25 && workingCount < limits.job && wageRes.ok);
              return `
                <div class="cn-row">
                  <div class="cn-row-head">
                    <span class="cn-row-title">${escapeHtml(job.name)} <span class="cn-tag">${escapeHtml(profTier.name)} (${Math.floor(profHours)}h)</span></span>
                    <span class="cn-row-right cn-num">${wageRes.ok ? `预计 ${wageRes.wage} 金 (+${Math.round(wageRes.totalBonus * 100)}%)` : `基础 ${job.pay[hours]} 金`}</span>
                  </div>
                  <div class="cn-row-meta">
                    ${wageRes.ok ? '满足上岗要求' : `<span class="cn-tag cn-tag-warn">${escapeHtml(wageRes.reason || '')}</span>`}
                  </div>
                  <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="start-pet-job" data-uid="${escapeHtml(activePet?.uid || '')}" data-job-id="${job.id}"${canSend ? '' : ' disabled'}>派遣 (${hours}h)</button>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderPetsSubExpedition(state, uiState, nowMs, overviewHtml = '') {
  const maps = Object.values(EXPEDITION_MAPS);
  const selectedMapId = EXPEDITION_MAPS[uiState.expMapId] ? uiState.expMapId : maps[0].id;
  const mapDef = EXPEDITION_MAPS[selectedMapId];
  const mapState = state.expeditions?.maps?.[selectedMapId] || { unlocked: false, exploration: 0, runs: 0, discoveredNodes: [], hiddenEggClaimed: false, memorialBought: false };
  const goalId = EXPEDITION_GOALS[uiState.expGoal] ? uiState.expGoal : 'balanced';
  const strategyId = EXPEDITION_STRATEGIES[uiState.expStrategy] ? uiState.expStrategy : 'safe';

  const rec = recommendExpeditionTeam(state, selectedMapId, goalId);
  const recPreview = previewExpeditionSetup(state, {
    mapId: selectedMapId,
    petIds: rec.petIds,
    equipmentIds: rec.equipmentUids.map((u) => (String(u).startsWith('inv:') ? u.slice(4) : state.usedEquipment?.find((e) => e.uid === u)?.itemId)).filter(Boolean),
  });

  const activeExps = state.expeditions?.active || [];
  const limits = getPetSlotLimits(state.level);
  const busyEqUids = new Set();
  for (const actExp of activeExps) {
    for (const u of actExp.equipmentUids || []) busyEqUids.add(u);
  }

  // 高级配装数据（实时按空闲咪芽、未占用装备及可用库存过滤）
  const chosenPets = [...new Set(uiState.expPetIds || [])]
    .filter((id) => {
      const p = (state.pets || []).find((x) => x.uid === id);
      return p && p.status === 'idle' && !p.sick && (p.stamina ?? 0) >= 25;
    })
    .slice(0, 3);
  const hasAdult = chosenPets.some((id) => state.pets.find((p) => p.uid === id)?.stage !== 'sprout');
  const usedEq = (state.usedEquipment || []).filter((e) => !e.inUse && !busyEqUids.has(e.uid) && e.durability > 0);
  const usedEqSet = new Set(usedEq.map((e) => e.uid));
  const invEqChoices = Object.values(EXPEDITION_EQUIPMENT).filter((e) => getAvailableInventory(state, e.id) > 0);
  const chosenEqUids = [];
  const invPickedCount = {};
  for (const ref of [...new Set(uiState.expEquipmentUids || [])]) {
    if (chosenEqUids.length >= 2) break;
    const sRef = String(ref);
    if (sRef.startsWith('inv:')) {
      const itemId = sRef.slice(4);
      const avail = getAvailableInventory(state, itemId);
      if ((invPickedCount[itemId] || 0) < avail) {
        invPickedCount[itemId] = (invPickedCount[itemId] || 0) + 1;
        chosenEqUids.push(sRef);
      }
    } else if (usedEqSet.has(sRef)) {
      chosenEqUids.push(sRef);
    }
  }
  const chosenSupplies = [...new Set(uiState.expSupplies || [])]
    .filter((sId) => getAvailableInventory(state, sId) > 0)
    .slice(0, 2);

  const advEquipmentIds = chosenEqUids
    .map((u) => (String(u).startsWith('inv:') ? u.slice(4) : state.usedEquipment?.find((e) => e.uid === u)?.itemId))
    .filter(Boolean);
  const advPreview = previewExpeditionSetup(state, { mapId: selectedMapId, petIds: chosenPets, equipmentIds: advEquipmentIds });
  const supplyChoices = ['torch', 'herb_trowel', 'peach_ration'];

  const recentLogs = state.expeditions?.recentLogs || [];
  const mapShards = Object.values(SHARDS).filter((s) => s.mapId === selectedMapId);
  const shardMilestoneLabel = [...new Set(mapShards.map((s) => `${Number(s.milestone) || 75}%`))].join('/');
  const collectedShards = state.expeditions?.permanentDiscoveries?.shards || [];
  const ownedBps = state.expeditions?.permanentDiscoveries?.blueprints || [];

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        ${overviewHtml}
        ${activeExps.length > 0 ? `
          <div class="cn-card">
            <div class="cn-card-head">
              <span class="cn-card-title">探险进行中 (${activeExps.length}/${limits.expeditionTeams})</span>
            </div>
            <div class="cn-list">
              ${activeExps.map((e) => {
                const m = EXPEDITION_MAPS[e.mapId];
                const names = (e.petIds || []).map((id) => state.pets.find((p) => p.uid === id)?.name || id).join('、');
                return `
                  <div class="cn-row">
                    <div class="cn-row-head">
                      <span class="cn-row-title">${escapeHtml(m?.name || e.mapId)}</span>
                      <span class="cn-row-right cn-num">归来 ${escapeHtml(formatClockTime(e.endAt, nowMs))}</span>
                    </div>
                    <div class="cn-row-meta">${escapeHtml(names)} · ${escapeHtml(EXPEDITION_GOALS[e.goal]?.name || e.goal)}</div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        ` : ''}

        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">三步快捷出发</span>
            <span class="cn-card-sub cn-num">队列 ${activeExps.length}/${limits.expeditionTeams}</span>
          </div>
          <div class="cn-kv-k">1. 选择探险地图</div>
          <div class="cn-list">
            ${maps.map((m) => {
              const ms = state.expeditions?.maps?.[m.id] || { unlocked: false, exploration: 0 };
              const sel = m.id === selectedMapId;
              return `
                <div class="cn-row is-clickable${sel ? ' is-selected' : ''}" data-act="select-exp-map" data-map-id="${m.id}">
                  <div class="cn-row-head">
                    <span class="cn-row-title">${escapeHtml(m.name)} <span class="cn-tag cn-num">${m.hours}h · Lv.${m.unlockLevel}</span></span>
                    <span class="cn-row-right cn-num">${ms.unlocked ? `探索 ${clampPct(ms.exploration)}%` : '未解锁'}</span>
                  </div>
                  <div class="cn-progress"><div class="cn-progress-bar" style="width:${clampPct(ms.exploration)}%"></div></div>
                </div>
              `;
            }).join('')}
          </div>

          <div class="cn-kv-k">2. 选择探险目标</div>
          <div class="cn-chips">
            ${Object.values(EXPEDITION_GOALS).map((g) => `
              <button type="button" class="cn-chip${goalId === g.id ? ' is-active' : ''}" data-act="set-exp-goal" data-goal="${g.id}">${escapeHtml(g.name)}</button>
            `).join('')}
          </div>
          <div class="cn-muted">${escapeHtml(EXPEDITION_GOALS[goalId].desc)}</div>

          <div class="cn-kv-k">3. 一键推荐配置预览</div>
          <div class="cn-kv-list">
            <div class="cn-kv"><span class="cn-kv-k">推荐队伍</span><span class="cn-kv-v">${rec.petIds.map((id) => escapeHtml(state.pets.find((p) => p.uid === id)?.name || id)).join('、') || '无可用咪芽'}</span></div>
            <div class="cn-kv"><span class="cn-kv-k">基础干粮 / 返回时间</span><span class="cn-kv-v cn-num">${recPreview.rationNeeded || 0}/${getTotalInventory(state, 'ration')} · ${escapeHtml(formatClockTime(nowMs + mapDef.hours * HOUR_MS, nowMs))}</span></div>
          </div>
          <div class="cn-actions">
            <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="quick-expedition"${(!mapState.unlocked || !recPreview.ok || rec.petIds.length === 0 || activeExps.length >= limits.expeditionTeams) ? ' disabled' : ''}>
              一键推荐出发
            </button>
            <button type="button" class="cn-btn cn-btn-lg cn-btn-ghost" data-act="toggle-exp-advanced">
              ${uiState.expAdvancedOpen ? '收起高级配装' : '展开高级配装'}
            </button>
          </div>

          ${uiState.expAdvancedOpen ? `
            <div class="cn-row-expand">
              <div class="cn-card-title">高级配装 (1~3 咪芽 · 2 补给 · 2 装备)</div>
              <div class="cn-chips">
                ${Object.values(EXPEDITION_STRATEGIES).map((s) => `
                  <button type="button" class="cn-chip${strategyId === s.id ? ' is-active' : ''}" data-act="set-exp-strategy" data-strategy="${s.id}">${escapeHtml(s.name)}</button>
                `).join('')}
              </div>
              <div class="cn-muted">${escapeHtml(EXPEDITION_STRATEGIES[strategyId].desc)}</div>
              <div class="cn-kv-k">出战咪芽 (${chosenPets.length}/3)</div>
              <div class="cn-chips">
                ${(state.pets || []).map((p) => {
                  const picked = chosenPets.includes(p.uid);
                  const eligible = picked || (chosenPets.length < 3 && isPetEligibleForExpedition(p, selectedMapId, hasAdult));
                  return `<button type="button" class="cn-chip${picked ? ' is-active' : ''}" data-act="toggle-exp-pet" data-uid="${escapeHtml(p.uid)}"${eligible ? '' : ' disabled'}>${escapeHtml(p.name)} (${Math.round(p.stamina)})</button>`;
                }).join('')}
              </div>
              <div class="cn-kv-k">补给 (最多 2 件)</div>
              <div class="cn-chips">
                ${supplyChoices.map((sId) => {
                  const cnt = getAvailableInventory(state, sId);
                  const picked = chosenSupplies.includes(sId);
                  return `<button type="button" class="cn-chip${picked ? ' is-active' : ''}" data-act="toggle-exp-supply" data-id="${sId}"${(!picked && cnt <= 0) ? ' disabled' : ''}>${escapeHtml(ITEMS[sId]?.name || sId)} (${cnt})</button>`;
                }).join('')}
              </div>
              <div class="cn-kv-k">耐久装备 (最多 2 件)</div>
              <div class="cn-chips">
                ${usedEq.map((u) => {
                  const picked = chosenEqUids.includes(u.uid);
                  return `<button type="button" class="cn-chip${picked ? ' is-active' : ''}" data-act="toggle-exp-eq" data-ref="${escapeHtml(u.uid)}">${escapeHtml(EXPEDITION_EQUIPMENT[u.itemId]?.name)} (${u.durability}/${u.maxDurability})</button>`;
                }).join('')}
                ${invEqChoices.map((eq) => {
                  const ref = `inv:${eq.id}`;
                  const picked = chosenEqUids.includes(ref);
                  return `<button type="button" class="cn-chip${picked ? ' is-active' : ''}" data-act="toggle-exp-eq" data-ref="${escapeHtml(ref)}">新·${escapeHtml(eq.name)} (${getAvailableInventory(state, eq.id)})</button>`;
                }).join('')}
              </div>
              <div class="cn-muted cn-num">${chosenPets.length > 0 && !hasAdult ? '幼芽期咪芽不能单独出征' : (advPreview.ok ? `效率 ×${advPreview.teamEfficiency} · 容量 ${advPreview.lootSlots} 格 · 耗干粮 ${advPreview.rationNeeded}` : escapeHtml(advPreview.reason || ''))}</div>
              <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="start-custom-expedition"${(!mapState.unlocked || !advPreview.ok || chosenPets.length === 0 || !hasAdult || activeExps.length >= limits.expeditionTeams) ? ' disabled' : ''}>自定义出发</button>
            </div>
          ` : ''}
        </div>
      </div>

      <div class="cn-col-right">
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">《探险手册》· ${escapeHtml(mapDef.name)}</span>
            <span class="cn-card-sub cn-num">探索 ${mapState.exploration}% · 已跑 ${mapState.runs} 次</span>
          </div>
          <div class="cn-kv-list">
            <div class="cn-kv"><span class="cn-kv-k">25% / 前3次保底种苗</span><span class="cn-kv-v">${escapeHtml(ITEMS[mapDef.rewardSeedId]?.name || mapDef.rewardSeedId)}</span></div>
            <div class="cn-kv"><span class="cn-kv-k">50% 家具图纸</span><span class="cn-kv-v">${escapeHtml(FURNITURE[mapDef.furnitureId]?.name || '')} ${ownedBps.includes(mapDef.blueprintId) ? '[已得]' : '[未得]'}</span></div>
            <div class="cn-kv"><span class="cn-kv-k">宴席残页 (${escapeHtml(shardMilestoneLabel)})</span><span class="cn-kv-v">${mapShards.map((s) => `${escapeHtml(s.name)}[${Number(s.milestone) || 75}%]${collectedShards.includes(s.id) ? '(√)' : ''}`).join('、')}</span></div>
            <div class="cn-kv"><span class="cn-kv-k">100% 永久增益</span><span class="cn-kv-v">${escapeHtml(mapDef.permBonus.desc)} ${mapState.exploration >= 100 ? '[已生效]' : ''}</span></div>
            <div class="cn-kv"><span class="cn-kv-k">隐藏花色蛋 (100%保底)</span><span class="cn-kv-v">${escapeHtml(PET_COATS[mapDef.hiddenCoatId]?.name || '')} ${mapState.hiddenEggClaimed ? '[已得]' : '[未得]'}</span></div>
            <div class="cn-kv"><span class="cn-kv-k">已探明路段</span><span class="cn-kv-v">${(mapState.discoveredNodes || []).map(escapeHtml).join('、') || '暂无'}</span></div>
          </div>
          ${mapState.exploration >= 100 && !mapState.memorialBought ? `
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="buy-map-memorial" data-map-id="${escapeHtml(mapDef.id)}"${(state.gold < mapDef.memorialCost || getAvailableInventory(state, 'pearl') < 1) ? ' disabled' : ''}>制作地区纪念 (${fmtNum(mapDef.memorialCost)}金 + 珍珠×1)</button>
          ` : (mapState.memorialBought ? '<div class="cn-tag cn-tag-ok">已收藏地区纪念</div>' : '')}
        </div>

        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">最近探险手账</span>
            <span class="cn-card-sub cn-num">${recentLogs.length} 条</span>
          </div>
          ${recentLogs.length === 0 ? '<div class="cn-empty">暂无归来记录。</div>' : `
            ${recentLogs.length > 8 ? `
              <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="toggle-exp-logs-all">
                ${uiState.expLogsShowAll ? '收起至最近 8 条' : `展开全部记录 (${recentLogs.length} 条)`}
              </button>
            ` : ''}
            <div class="cn-list">
              ${recentLogs.slice(0, uiState.expLogsShowAll ? 30 : 8).map((entry, idx) => {
                if (!entry || typeof entry !== 'object') return '';
                const sm = entry.summary && typeof entry.summary === 'object' ? entry.summary : {};
                const expKey = `explog:${idx}`;
                const open = Boolean(uiState.expanded[expKey]);
                const runNo = Number(sm.runNumber) || 1;
                const expBefore = Number(sm.explorationBefore) || 0;
                const expAfter = Number(sm.explorationAfter) || 0;
                const petNamesStr = Array.isArray(sm.petNames) ? sm.petNames.join('、') : '';
                const lootStr = Object.entries(sm.loot || {}).map(([id, qty]) => `${ITEMS[id]?.name || id}×${Number(qty) || 0}`).join('、') || '无';
                const logEntries = Array.isArray(entry.logEntries) ? entry.logEntries : [];
                return `
                  <div class="cn-row">
                    <div class="cn-row-head is-clickable" data-act="toggle-expand" data-key="${escapeHtml(expKey)}">
                      <span class="cn-row-title">${escapeHtml(sm.mapName || '')} #${runNo} (${escapeHtml(petNamesStr)})</span>
                      <span class="cn-row-right cn-num">${expBefore}%→${expAfter}%</span>
                    </div>
                    <div class="cn-row-meta">
                      <span class="cn-num">${escapeHtml(sm.timeRangeLabel || '')}</span>
                      <span>收获:${escapeHtml(lootStr)}</span>
                    </div>
                    <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="toggle-expand" data-key="${escapeHtml(expKey)}">${open ? '收起分时段记录' : '展开分时段手账'}</button>
                    ${open ? `
                      <div class="cn-log-list">
                        ${logEntries.map((le) => {
                          if (!le || typeof le !== 'object') return '';
                          const triggers = Array.isArray(le.triggers) ? le.triggers : [];
                          return `
                          <div class="cn-log-item">
                            <span class="cn-log-time cn-num">${escapeHtml(le.timeLabel || '')}</span>
                            <span><b>${escapeHtml(le.title || '')}</b>：${escapeHtml(le.text || '')}${triggers.length ? ` [${triggers.map(escapeHtml).join('·')}]` : ''}</span>
                          </div>
                        `;
                        }).join('')}
                      </div>
                    ` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>
      </div>
    </div>
  `;
}

function renderPetsSubFurniture(state, nowMs, overviewHtml = '') {
  const fMap = state.furniture || {};
  const allFur = Object.values(FURNITURE);
  const builtCount = allFur.filter((f) => fMap[f.id]?.built).length;
  const refinedCount = allFur.filter((f) => fMap[f.id]?.refined).length;
  const effects = getManorFurnitureEffects(state, nowMs);
  const ownedBps = state.expeditions?.permanentDiscoveries?.blueprints || [];

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        ${overviewHtml}
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">共享家具总览 (24件)</span>
            <span class="cn-card-sub cn-num">初建 ${builtCount}/24 · 精装 ${refinedCount}/24</span>
          </div>
          <div class="cn-kv-list">
            <div class="cn-kv"><span class="cn-kv-k">体力恢复加成</span><span class="cn-kv-v cn-num">+${Math.round(effects.staminaRegen * 100)}%</span></div>
            <div class="cn-kv"><span class="cn-kv-k">学院加速 / 折扣</span><span class="cn-kv-v cn-num">+${Math.round(effects.studySpeedBonus * 100)}% / -${Math.round(effects.tuitionDiscount * 100)}%</span></div>
            <div class="cn-kv"><span class="cn-kv-k">打工工资 / 经验</span><span class="cn-kv-v cn-num">+${Math.round(effects.jobPayBonus * 100)}% / +${Math.round(effects.jobXpBonus * 100)}%</span></div>
            <div class="cn-kv"><span class="cn-kv-k">驻场减耗</span><span class="cn-kv-v cn-num">-${Math.round(effects.stationFatigueReduce * 100)}%</span></div>
          </div>
        </div>
      </div>
      <div class="cn-col-right">
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">4档家具建造与精装</span>
          </div>
          <div class="cn-list">
            ${allFur.map((f) => {
              const fs = fMap[f.id] || { built: false, refined: false };
              const bpOk = !f.blueprintId || ownedBps.includes(f.blueprintId);
              const ingStr = f.ingredients.map((i) => `${ITEMS[i.id]?.name}×${i.qty}(${getAvailableInventory(state, i.id)})`).join(' + ');
              const hasMats = f.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
              const canBuild = !fs.built && state.level >= f.unlockLevel && bpOk && state.gold >= f.cost && hasMats;
              const canRefine = fs.built && !fs.refined && state.gold >= FURNITURE_REFINED_COST.gold && FURNITURE_REFINED_COST.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
              return `
                <div class="cn-row${fs.refined ? ' is-ready' : ''}">
                  <div class="cn-row-head">
                    <span class="cn-row-title">${escapeHtml(f.name)} <span class="cn-tag cn-num">${f.tier}档·Lv.${f.unlockLevel}</span></span>
                    <span class="cn-row-right">${fs.refined ? '已精装' : (fs.built ? '已初建' : `${fmtNum(f.cost)} 金`)}</span>
                  </div>
                  <div class="cn-row-meta">${escapeHtml(f.desc)} · 料:${escapeHtml(ingStr)}${!bpOk ? ' · 需图纸' : ''}</div>
                  <div class="cn-actions-wrap">
                    ${!fs.built ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="build-furniture" data-id="${f.id}"${canBuild ? '' : ' disabled'}>建造</button>` : ''}
                    ${fs.built && !fs.refined ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="refine-furniture" data-id="${f.id}"${canRefine ? '' : ' disabled'}>精装 (${fmtNum(FURNITURE_REFINED_COST.gold)}金)</button>` : ''}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderPetsPage(state, uiState, nowMs) {
  const sub = uiState.petSubtab || 'list';
  const overviewHtml = renderPetsOverviewCard(state, nowMs);

  let body = '';
  if (sub === 'academy') body = renderPetsSubAcademy(state, uiState, nowMs, overviewHtml);
  else if (sub === 'jobs') body = renderPetsSubJobs(state, uiState, nowMs, overviewHtml);
  else if (sub === 'expedition') body = renderPetsSubExpedition(state, uiState, nowMs, overviewHtml);
  else if (sub === 'furniture') body = renderPetsSubFurniture(state, nowMs, overviewHtml);
  else body = renderPetsSubList(state, uiState, nowMs, overviewHtml);

  return `
    <div class="cn-subtabs">
      <button type="button" class="cn-subtab${sub === 'list' ? ' is-active' : ''}" data-act="set-pet-subtab" data-sub="list">名单</button>
      <button type="button" class="cn-subtab${sub === 'academy' ? ' is-active' : ''}" data-act="set-pet-subtab" data-sub="academy">学院</button>
      <button type="button" class="cn-subtab${sub === 'jobs' ? ' is-active' : ''}" data-act="set-pet-subtab" data-sub="jobs">打工</button>
      <button type="button" class="cn-subtab${sub === 'expedition' ? ' is-active' : ''}" data-act="set-pet-subtab" data-sub="expedition">探险</button>
      <button type="button" class="cn-subtab${sub === 'furniture' ? ' is-active' : ''}" data-act="set-pet-subtab" data-sub="furniture">家具</button>
    </div>
    ${body}
  `;
}

/* ==========================================================================
 * Page 6: 仓库 (用途反查 + 保留/锁定 + 出售)
 * ========================================================================== */
function renderWarehousePage(state, uiState) {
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
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">庄园仓库</span>
            <button type="button" class="cn-btn cn-btn-sm" data-act="apply-recommended-reserves">套用推荐保留</button>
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
              ['all', '不限'],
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
                <div class="cn-row is-clickable${selectedId === it.id ? ' is-selected' : ''}" data-act="select-wh-item" data-id="${it.id}">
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
        <div class="cn-card">
          ${!usages ? '<div class="cn-empty">点击左侧任意物品查看用途反查、保留设置与出售。</div>' : `
            <div class="cn-card-head">
              <span class="cn-card-title">${escapeHtml(usages.item.name)} · 用途反查</span>
              <span class="cn-card-sub cn-num">可动用 ${selAvail}</span>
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
 * Page 7: 商店 (种子 | 动物 | 鱼苗 | 饲料 | 工具 | 扩建 | 家具)
 * ========================================================================== */
function renderShopPage(state, uiState) {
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

  // 构建扩建清单
  const expansions = [];
  const plotIdx = state.plots.length;
  if (plotIdx < EXPANSION_COSTS.plots.length) {
    expansions.push({ id: 'plot', cmd: { type: 'expand_facility', target: 'plot' }, name: `扩建第 ${plotIdx + 1} 块菜地`, cost: EXPANSION_COSTS.plots[plotIdx], desc: `当前 ${plotIdx}/12 块` });
  }
  const stoveIdx = state.restaurant.stoves.length;
  if (stoveIdx < EXPANSION_COSTS.stoves.length) {
    expansions.push({ id: 'stove', cmd: { type: 'expand_facility', target: 'stove' }, name: `增设第 ${stoveIdx + 1} 口灶台`, cost: EXPANSION_COSTS.stoves[stoveIdx], desc: `当前 ${stoveIdx}/6 口` });
  }
  const curShowcaseTier = state.restaurant.showcase.salesTier || 1;
  if (EXPANSION_COSTS.showcaseTiers[curShowcaseTier]) {
    const next = EXPANSION_COSTS.showcaseTiers[curShowcaseTier];
    expansions.push({ id: 'showcase', cmd: { type: 'expand_facility', target: 'showcase' }, name: `升级餐厅「${next.name}」`, cost: next.cost, desc: `橱窗 ${next.slots} 格 · ${next.ratePerHour}份/h` });
  }
  const nextRanch = EXPANSION_COSTS.ranchCapacitySteps.find((s) => s.cap > state.ranchCapacity);
  if (nextRanch) {
    expansions.push({ id: 'ranch', cmd: { type: 'expand_facility', target: 'ranch' }, name: `牧场扩容至 ${nextRanch.cap} 只`, cost: nextRanch.cost, desc: `当前上限 ${state.ranchCapacity} 只` });
  }
  const nextTrough = FEED_TROUGH_LEVELS[state.feedTroughLevel || 1];
  if (nextTrough) {
    expansions.push({ id: 'trough', cmd: { type: 'upgrade_feed_trough' }, name: `升级${nextTrough.name}`, cost: nextTrough.upgradeCost, desc: `蓄粮上限 ${nextTrough.hours}h` });
  }
  if (state.insectBox?.unlocked && INSECT_BOX_LEVELS[state.insectBox.level || 1]) {
    const nb = INSECT_BOX_LEVELS[state.insectBox.level || 1];
    expansions.push({ id: 'inbox', cmd: { type: 'upgrade_insect_box' }, name: `升级${nb.name}`, cost: nb.upgradeCost, desc: `每6h产 ${nb.per6h} · 上限 ${nb.cap}` });
  }
  for (const pDef of Object.values(POND_POOLS)) {
    const ps = state.ponds[pDef.id];
    if (!ps.unlocked) {
      expansions.push({ id: `pond_u_${pDef.id}`, cmd: { type: 'unlock_pond_pool', poolId: pDef.id }, name: `开启${pDef.name}`, cost: pDef.unlockCost, desc: `需 Lv.${pDef.unlockLevel}`, minLv: pDef.unlockLevel });
    } else if (ps.maxSlots < pDef.maxSlots) {
      expansions.push({ id: `pond_s_${pDef.id}`, cmd: { type: 'expand_pond_slot', poolId: pDef.id }, name: `${pDef.name}扩建至 ${ps.maxSlots + 1} 位`, cost: pDef.slotCosts[ps.maxSlots], desc: `当前 ${ps.maxSlots}/${pDef.maxSlots} 位` });
    }
  }
  for (const [key, label] of [['food', '食品加工位'], ['compound', '复合加工位'], ['craft', '织造手作位']]) {
    const line = state.processing[key];
    const costs = EXPANSION_COSTS.processingSlots[key];
    if (line.maxSlots < costs.length) {
      expansions.push({ id: `proc_${key}`, cmd: { type: 'expand_facility', target: `proc_${key}` }, name: `扩建${label} (${line.maxSlots + 1}位)`, cost: costs[line.maxSlots], desc: `当前并行 ${line.maxSlots}/${costs.length}` });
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
        <div class="cn-row is-clickable${selSp?.id === a.id ? ' is-selected' : ''}" data-act="select-shop-item" data-id="${escapeHtml(a.id)}">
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
          <div class="cn-row is-clickable${selEgg?.id === eg.id ? ' is-selected' : ''}" data-act="select-shop-item" data-id="${escapeHtml(eg.id)}">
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
        <div class="cn-card-head">
          <span class="cn-card-title">${escapeHtml(selEgg.name)}</span>
          <span class="cn-card-sub">${owned ? '图鉴已收录' : '图鉴未收录'}</span>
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
        <div class="cn-card-head">
          <span class="cn-card-title">${escapeHtml(selSp.name)}</span>
          <span class="cn-card-sub cn-num">牧场 ${state.animals.length}/${state.ranchCapacity}</span>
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
            <div class="cn-row">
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
        <div class="cn-row">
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
    // 突出缺货与可解锁项
    listItems.sort((a, b) => {
      const aStock = getTotalInventory(state, a.id);
      const bStock = getTotalInventory(state, b.id);
      const aUn = a.unlockLevel <= state.level ? 0 : 1;
      const bUn = b.unlockLevel <= state.level ? 0 : 1;
      if (aUn !== bUn) return aUn - bUn;
      return (aStock === 0 ? 0 : 1) - (bStock === 0 ? 0 : 1);
    });
    const selItem = listItems.find((it) => it.id === uiState.shopSelectedId) || listItems[0] || null;
    leftHtml = listItems.map((it) => {
      const stock = getTotalInventory(state, it.id);
      const lvOk = it.unlockLevel <= state.level;
      const rareOk = !it.rare || (it.cropId && state.expeditions.permanentDiscoveries.crops.includes(it.cropId)) || (it.aquaticId && state.expeditions.permanentDiscoveries.fish.includes(it.aquaticId));
      const poolLabel = it.subCategory === 'fry' && it.poolType ? POND_POOLS[it.poolType]?.name : '';
      const aqHours = it.subCategory === 'fry' && it.aquaticId ? AQUATICS[it.aquaticId]?.hours : null;
      return `
        <div class="cn-row is-clickable${selItem?.id === it.id ? ' is-selected' : ''}" data-act="select-shop-item" data-id="${escapeHtml(it.id)}">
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
        <div class="cn-card-head">
          <span class="cn-card-title">${escapeHtml(selItem.name)}</span>
          <span class="cn-card-sub cn-num">单价 ${fmtNum(selItem.buyPrice)} 金 · 存 ${getTotalInventory(state, selItem.id)}</span>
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
        <div class="cn-card">
          <div class="cn-card-head">
            <span class="cn-card-title">庄园商店</span>
            <span class="cn-card-sub cn-num">持有 ${fmtNum(state.gold)} 金</span>
          </div>
          <div class="cn-list">${leftHtml}</div>
        </div>
      </div>
      <div class="cn-col-right">
        <div class="cn-card">${rightHtml}</div>
      </div>
    </div>
  `;
}

/* ==========================================================================
 * 4 Modals: 简报 | 三类委托 | 图鉴 | 更多
 * ========================================================================== */
function renderBriefModal(state, uiState, alerts, nowMs) {
  const b = state.pendingBrief && typeof state.pendingBrief === 'object' ? state.pendingBrief : null;
  const bHazards = Array.isArray(b?.hazards) ? b.hazards : [];
  const hazards = [...bHazards, ...alerts.map((a) => a.message)];
  const completed = Array.isArray(b?.completedItems) ? b.completedItems : [];
  const showAll = Boolean(uiState.briefExpanded);
  const goldDelta = Number(b?.goldDelta) || 0;

  return `
    <div class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="庄园结算简报">
        <div class="cn-modal-head">
          <span class="cn-modal-title">《庄园结算简报》</span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          ${b ? `
            <div class="cn-stats cn-stats-4">
              <div class="cn-stat"><span class="cn-stat-label">离开时长</span><span class="cn-stat-val cn-num">${escapeHtml(fmtDuration(Number(b.durationMs) || 0))}</span></div>
              <div class="cn-stat"><span class="cn-stat-label">金币净收支</span><span class="cn-stat-val ${goldDelta >= 0 ? 'is-ok' : 'is-danger'} cn-num">${goldDelta >= 0 ? '+' : ''}${fmtNum(goldDelta)}</span></div>
              <div class="cn-stat"><span class="cn-stat-label">餐厅售出/营收</span><span class="cn-stat-val cn-num">${fmtNum(b.restaurantSold)}份 / ${fmtNum(b.restaurantRevenue)}金</span></div>
              <div class="cn-stat"><span class="cn-stat-label">打工 / 自动补买</span><span class="cn-stat-val cn-num">+${fmtNum(b.jobWages)} / -${fmtNum(b.autoBuySpent)}</span></div>
            </div>
          ` : '<div class="cn-muted">当前无长时段离线结算记录，可点击下方按钮一键安全收产与照料。</div>'}

          ${hazards.length > 0 ? `
            <div class="cn-card cn-card-muted">
              <div class="cn-card-head"><span class="cn-card-title">优先处理危险项 (${hazards.length})</span></div>
              <div class="cn-list">
                ${hazards.slice(0, showAll ? 20 : 4).map((h) => `<div class="cn-tag cn-tag-danger">${escapeHtml(h)}</div>`).join('')}
              </div>
            </div>
          ` : ''}

          ${completed.length > 0 ? `
            <div class="cn-card cn-card-muted">
              <div class="cn-card-head"><span class="cn-card-title">已完成事项 (${completed.length})</span></div>
              <div class="cn-list">
                ${completed.slice(0, showAll ? 30 : 5).map((c) => `<div class="cn-muted">· ${escapeHtml(c)}</div>`).join('')}
              </div>
            </div>
          ` : ''}
        </div>
        <div class="cn-modal-foot">
          <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="apply-safe-brief">一键处理安全事项</button>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="view-brief-hazards"${alerts.length === 0 ? ' disabled' : ''}>查看危险事项</button>
          <button type="button" class="cn-btn cn-btn-sm" data-act="toggle-brief-full">${showAll ? '收起记录' : '展开完整记录'}</button>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="dismiss-brief">关闭</button>
        </div>
      </div>
    </div>
  `;
}

function renderCommissionsModal(state, nowMs) {
  const com = state.commissions || { rerollsLeft: 0, basic: [], pro: [], weave: [] };
  const groups = [
    { title: '基础委托', items: com.basic || [], rerollable: true },
    { title: '专业委托', items: com.pro || [], rerollable: false },
    { title: '每日织造委托', items: com.weave || [], rerollable: false },
  ];

  const renderItem = (c, rerollable) => {
    if (!c || typeof c !== 'object') return '';
    const needQty = Number(c.qty) || 0;
    let reqText = '';
    let canDeliver = true;
    if (c.kind === 'weave') {
      const reqs = Array.isArray(c.reqs) ? c.reqs.filter((r) => r && typeof r === 'object') : [];
      canDeliver = reqs.length > 0 && reqs.every((r) => getAvailableInventory(state, r.id) >= (Number(r.qty) || 0));
      reqText = reqs.map((r) => `${ITEMS[r.id]?.name || r.id} (当前 ${getAvailableInventory(state, r.id)} / 需 ${Number(r.qty) || 0})`).join(' + ');
    } else if (c.itemType === 'dish') {
      const prepStock = (state.restaurant?.prepCabinet?.items || []).filter((i) => i && i.recipeId === c.itemId).reduce((s, i) => s + (Number(i.count) || 0), 0);
      const showStock = (state.restaurant?.showcase?.slots || []).filter((i) => i && i.recipeId === c.itemId).reduce((s, i) => s + (Number(i.count) || 0), 0);
      const dishStock = prepStock + showStock;
      canDeliver = dishStock >= needQty;
      reqText = `${RECIPES[c.itemId]?.name || c.itemId} (当前 ${dishStock} / 需 ${needQty})`;
    } else {
      const avail = getAvailableInventory(state, c.itemId);
      canDeliver = avail >= needQty;
      reqText = `${ITEMS[c.itemId]?.name || c.itemId} (当前 ${avail} / 需 ${needQty})`;
    }

    return `
      <div class="cn-row${c.completed ? ' is-ready' : ''}">
        <div class="cn-row-head">
          <span class="cn-row-title">${escapeHtml(reqText)}</span>
          <span class="cn-row-right cn-num">${c.completed ? '已交付' : `+${fmtNum(c.rewardGold)}金 +${fmtNum(c.rewardXp)}经验`}</span>
        </div>
        <div class="cn-row-meta cn-num">截止 ${escapeHtml(formatClockTime(Number(c.deadlineMs) || 0, nowMs))}</div>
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
    <div class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="庄园委托">
        <div class="cn-modal-head">
          <span class="cn-modal-title">今日委托 · 免费换单余 <span class="cn-num">${Number(com.rerollsLeft) || 0}</span></span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          ${groups.map((g) => `
            <div class="cn-card cn-card-muted">
              <div class="cn-card-head"><span class="cn-card-title">${g.title}</span></div>
              ${g.items.length === 0 ? '<div class="cn-muted">当前等级暂未开放</div>' : `<div class="cn-list">${g.items.map((c) => renderItem(c, g.rerollable)).join('')}</div>`}
            </div>
          `).join('')}
        </div>
        <div class="cn-modal-foot is-single">
          <button type="button" class="cn-btn cn-btn-sm" data-act="close-modal">关闭</button>
        </div>
      </div>
    </div>
  `;
}

function renderCodexModal(state, uiState) {
  const cTab = uiState.codexTab || 'crops';
  const tabs = [
    ['crops', '作物32'],
    ['animals', '动物12'],
    ['aquatics', '水产15'],
    ['processed', '加工24'],
    ['recipes', '菜谱44'],
    ['expeditions', '探险7'],
    ['pets', '花色'],
    ['furniture', '家具24'],
  ];

  let body = '';
  if (cTab === 'crops') {
    body = Object.values(CROPS).map((c) => {
      const unlocked = !c.rare || state.expeditions.permanentDiscoveries.crops.includes(c.id);
      return `<div class="cn-kv"><span class="cn-kv-k">${escapeHtml(c.name)} (Lv.${c.unlockLevel} · ${c.baseHours}h)</span><span class="cn-kv-v">${unlocked ? (c.rare ? '已发现' : '基础') : '待探险'}</span></div>`;
    }).join('');
  } else if (cTab === 'animals') {
    body = Object.values(ANIMALS).map((a) => {
      const owned = state.unlockedSpecies.includes(a.id);
      return `<div class="cn-kv"><span class="cn-kv-k">${escapeHtml(a.name)} (Lv.${a.unlockLevel})</span><span class="cn-kv-v">${owned ? '已养过' : '未购入'}</span></div>`;
    }).join('');
  } else if (cTab === 'aquatics') {
    const kings = state.expeditions.permanentDiscoveries.fishKings || [];
    body = Object.values(AQUATICS).map((a) => {
      const unlocked = !a.rare || state.expeditions.permanentDiscoveries.fish.includes(a.id);
      return `<div class="cn-kv"><span class="cn-kv-k">${escapeHtml(a.name)} (${escapeHtml(POND_POOLS[a.pool].name)} · ${a.hours}h)</span><span class="cn-kv-v">${unlocked ? '已解锁' : '待探险'}</span></div>`;
    }).join('') + `<div class="cn-card-title">鱼王记录 (${kings.length})</div>` + kings.map((k) => `<div class="cn-muted">${escapeHtml(k.title)} · ${Number(k.weightKg) || 0}kg</div>`).join('');
  } else if (cTab === 'processed') {
    body = Object.values(PROCESSED_GOODS).map((g) => `<div class="cn-kv"><span class="cn-kv-k">${escapeHtml(g.name)} (${g.hours}h)</span><span class="cn-kv-v cn-num">售价 ${g.sellPrice}金</span></div>`).join('');
  } else if (cTab === 'recipes') {
    body = Object.values(RECIPES).map((r) => {
      const m = state.restaurant.recipeMastery?.[r.id] || { xp: 0, nameplateBought: false };
      const tier = getMasteryTier(m.xp);
      return `<div class="cn-kv"><span class="cn-kv-k">${escapeHtml(r.name)} (${r.hours}h)</span><span class="cn-kv-v cn-num">${tier.stars}星${m.nameplateBought ? ' · 铭牌√' : ''}</span></div>`;
    }).join('');
  } else if (cTab === 'expeditions') {
    const shards = state.expeditions.permanentDiscoveries.shards || [];
    body = Object.values(EXPEDITION_MAPS).map((m) => {
      const ms = state.expeditions.maps[m.id];
      return `<div class="cn-kv"><span class="cn-kv-k">${escapeHtml(m.name)}</span><span class="cn-kv-v cn-num">探索 ${ms?.exploration || 0}%${ms?.memorialBought ? ' · 纪念√' : ''}</span></div>`;
    }).join('') + `<div class="cn-card-title">宴席残页 (${shards.length}/9)</div>` + Object.values(SHARDS).map((s) => `<div class="cn-kv"><span class="cn-kv-k">${escapeHtml(s.name)}</span><span class="cn-kv-v">${shards.includes(s.id) ? '已集得' : '未获得'}</span></div>`).join('');
  } else if (cTab === 'pets') {
    const coats = state.expeditions.permanentDiscoveries.coats || [];
    const memorials = (state.pets || []).filter((p) => p.memorialBought);
    body = Object.values(PET_COATS).map((c) => `<div class="cn-kv"><span class="cn-kv-k">${escapeHtml(c.name)} ${c.rare ? '[限定]' : ''}</span><span class="cn-kv-v">${coats.includes(c.id) ? '已收录' : '未获得'}</span></div>`).join('')
      + `<div class="cn-card-title">咪芽纪念物 (${memorials.length})</div>` + memorials.map((p) => `<div class="cn-muted">${escapeHtml(p.name)} 专属纪念物</div>`).join('');
  } else {
    body = Object.values(FURNITURE).map((f) => {
      const fs = state.furniture?.[f.id];
      return `<div class="cn-kv"><span class="cn-kv-k">${escapeHtml(f.name)} (${f.tier}档)</span><span class="cn-kv-v">${fs?.refined ? '精装√' : (fs?.built ? '初建√' : '未建')}</span></div>`;
    }).join('');
  }

  return `
    <div class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="庄园图鉴">
        <div class="cn-modal-head">
          <span class="cn-modal-title">庄园图鉴</span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          <div class="cn-chips">
            ${tabs.map(([k, lbl]) => `<button type="button" class="cn-chip${cTab === k ? ' is-active' : ''}" data-act="set-codex-tab" data-tab="${k}">${lbl}</button>`).join('')}
          </div>
          <div class="cn-kv-list">${body}</div>
        </div>
        <div class="cn-modal-foot is-single">
          <button type="button" class="cn-btn cn-btn-sm" data-act="close-modal">关闭</button>
        </div>
      </div>
    </div>
  `;
}

function renderMoreModal(state, uiState, nowMs) {
  const choreReady = nowMs >= (state.chores?.nextRefreshAt || 0);
  const emergencyOk = isEmergencySeedEligible(state);

  return `
    <div class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="更多功能与规则">
        <div class="cn-modal-head">
          <span class="cn-modal-title">更多 · 杂活与规则速查</span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          <div class="cn-card cn-card-muted">
            <div class="cn-card-head"><span class="cn-card-title">界面显示</span></div>
            <button type="button" class="cn-btn cn-btn-sm" data-act="toggle-landscape">
              ${uiState.landscape ? '切换为竖屏单栏模式' : '切换为横屏双栏模式'}
            </button>
          </div>

          <div class="cn-card cn-card-muted">
            <div class="cn-card-head">
              <span class="cn-card-title">零成本杂活 (三选一 · 2h刷新)</span>
              <span class="cn-card-sub cn-num">${choreReady ? '当前可做' : `刷新 ${escapeHtml(formatClockTime(state.chores.nextRefreshAt, nowMs))}`}</span>
            </div>
            <div class="cn-list">
              ${Object.values(CHORES).map((ch) => `
                <div class="cn-kv">
                  <span class="cn-kv-k">${escapeHtml(ch.name)}：${escapeHtml(ch.desc)}</span>
                  <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="do-chore" data-id="${ch.id}"${choreReady ? '' : ' disabled'}>执行</button>
                </div>
              `).join('')}
            </div>
            <button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="claim-emergency-seeds"${emergencyOk ? '' : ' disabled'}>
              ${emergencyOk ? '领取破产应急白菜种包 (×3)' : '应急白菜种包（仅山穷水尽时可用）'}
            </button>
          </div>

          <div class="cn-card cn-card-muted">
            <div class="cn-card-head"><span class="cn-card-title">核心机制速查</span></div>
            <div class="cn-muted">
              1. 菜园：缺水停长但不直接枯死；成熟后经同批时长未收才枯萎。<br>
              2. 牧场：未喂食停产，断粮超 24h 才会离开；可设自动补买与每日预算上限。<br>
              3. 鱼塘：水质恶化停长，超 48h 或成熟超同批时长报废。<br>
              4. 餐厅：完全静默自动售卖；出锅后经同烹制时长未端会糊锅。<br>
              5. 探险：第 3 次必保底当前地图珍稀种苗，100% 探索度必保底隐藏花色蛋。
            </div>
          </div>

          <div class="cn-card cn-card-muted">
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
        <div class="cn-modal-foot is-single">
          <button type="button" class="cn-btn cn-btn-sm" data-act="close-modal">关闭</button>
        </div>
      </div>
    </div>
  `;
}

function renderReadOnlyBanner(uiState) {
  const ro = uiState.readOnlyAlert;
  if (!ro) return '';
  const reasonLabel = ro.reason === 'storage_read_error'
    ? '读取存档时发生异常'
    : (ro.reason === 'unsupported_version' ? '存档版本不被当前程序支持' : '检测到存档结构损坏');
  return `
    <div class="cn-card cn-row is-danger" role="alert" data-readonly-protect="1">
      <div class="cn-row-head">
        <span class="cn-row-title">只读保护模式：${escapeHtml(reasonLabel)}</span>
        <span class="cn-tag cn-tag-danger">未覆盖原存档</span>
      </div>
      <div class="cn-muted">${escapeHtml(ro.detail || '为防止丢失原有进度，系统已冻结所有写入与覆盖。可先重试读取或导出原档，确认后再清空重开。')}</div>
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

export function renderMarkup(state, uiStateInput = null, nowMsInput = null) {
  const uiState = uiStateInput || createDefaultUiState();
  const nowMs = Number.isFinite(nowMsInput) ? nowMsInput : (state.lastSettledAt || Date.now());
  const alerts = getPendingAlerts(state, nowMs);

  let mainHtml = '';
  switch (uiState.tab) {
    case 'ranch': mainHtml = renderRanchPage(state, uiState, nowMs); break;
    case 'process': mainHtml = renderProcessPage(state, uiState, nowMs); break;
    case 'restaurant': mainHtml = renderRestaurantPage(state, uiState, nowMs); break;
    case 'pets': mainHtml = renderPetsPage(state, uiState, nowMs); break;
    case 'warehouse': mainHtml = renderWarehousePage(state, uiState); break;
    case 'shop': mainHtml = renderShopPage(state, uiState); break;
    case 'farm':
    default:
      mainHtml = renderFarmPage(state, uiState, nowMs);
      break;
  }

  let modalHtml = '';
  if (uiState.modal === 'brief') modalHtml = renderBriefModal(state, uiState, alerts, nowMs);
  else if (uiState.modal === 'commissions') modalHtml = renderCommissionsModal(state, nowMs);
  else if (uiState.modal === 'codex') modalHtml = renderCodexModal(state, uiState);
  else if (uiState.modal === 'more') modalHtml = renderMoreModal(state, uiState, nowMs);

  const hasSplit = uiState.tab !== 'pets' || ['list', 'academy', 'jobs', 'expedition', 'furniture'].includes(uiState.petSubtab || 'list');

  return `
    ${renderHud(state, uiState, alerts, nowMs)}
    <main class="cn-main${hasSplit ? ' has-split' : ''}">
      ${renderReadOnlyBanner(uiState)}
      ${mainHtml}
    </main>
    ${renderNav(state, uiState, alerts, nowMs)}
    ${modalHtml}
  `;
}
