/**
 * 《猫窝物语》纯文字高质感响应式渲染模块 (Pure ES Module, Zero Images)
 * - 零 <img>、零剧情、零人物对白、纯静默经营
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
  CLOTH_CARE_ITEMS,
  FURNITURE,
  FURNITURE_REFINED_COST,
  CUISINES,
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
    guideDismissed: false,
    visitedPets: false,
    guideStep5Done: false,
    expanded: {},
    farmPlotId: null,
    farmFilter: 'all',
    farmCropId: 'wheat',
    farmBatchHours: 1,
    farmFertId: '',
    farmAntiBug: false,
    farmAutoRepeat: false,
    farmAllCropsOpen: false,
    farmAdvancedOpen: false,
    ranchSubtab: 'ranch',
    ranchTroughOpen: false,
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
    treeAllRecipesOpen: false,
    restCuisine: 'all',
    restDuration: 'all',
    restQuality: 'normal',
    restBatches: 1,
    restStoveId: null,
    restReserveShowcase: true,
    restAllRecipesOpen: false,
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

/**
 * 新手 5 步轻指引条（严格只读存档状态，不污染存档 schema）
 */
function getOnboardingStep(state, uiState) {
  if (uiState.guideDismissed) return null;
  if ((state.level || 1) >= 4 && uiState.guideStep5Done) return null;

  const plots = state.plots || [];
  const hasAnyCropInInv = Object.values(CROPS).some((c) => getTotalInventory(state, c.id) > 0);
  const hasAnyProcessedInInv = Object.values(PROCESSED_GOODS).some((g) => getTotalInventory(state, g.id) > 0);
  const hasCookedOrSold =
    Object.keys(state.restaurant?.recipeMastery || {}).length > 0
    || (state.restaurant?.stoves || []).some((s) => s && s.status !== 'idle')
    || (state.restaurant?.showcase?.slots || []).length > 0
    || (state.restaurant?.prepCabinet?.items || []).length > 0
    || (state.restaurant?.salesHistory?.totalSold || 0) > 0;
  const hasProcessing = Object.values(state.processing || {}).some((l) => (l?.tasks || []).length > 0) || hasAnyProcessedInInv;
  const hasCompletedCommission =
    Boolean(uiState.guideStep5Done)
    || [...(state.commissions?.basic || []), ...(state.commissions?.pro || []), ...(state.commissions?.weave || [])].some((c) => c && c.completed);

  const hasPlanted =
    plots.some((p) => p && p.status !== 'empty')
    || (state.xp || 0) > 0
    || hasAnyCropInInv
    || hasCookedOrSold
    || hasProcessing
    || getTotalInventory(state, 'seed_wheat') < 3
    || getTotalInventory(state, 'seed_cabbage') < 3;

  if (!hasPlanted) {
    return {
      step: 1,
      title: '新手第 1 步',
      text: '点下方空地，种下小麦和小白菜',
      act: 'jump-guide',
      tab: 'farm',
    };
  }

  const hasHarvestedOrAnimal =
    hasAnyCropInInv
    || hasCookedOrSold
    || hasProcessing
    || (state.animals || []).length > 0
    || (state.unlockedSpecies || []).length > 0
    || (state.xp || 0) >= 4;

  const hasEggWaiting = (state.petEggs || []).length > 0 && (state.pets || []).length === 0;
  if (hasEggWaiting && !uiState.visitedPets && (state.level || 1) === 1 && !hasHarvestedOrAnimal && !hasCompletedCommission) {
    return {
      step: 2,
      title: '新手第 2 步',
      text: '去【小宠】查看你的第一颗咪芽蛋',
      act: 'jump-guide',
      tab: 'pets',
    };
  }

  if (!hasHarvestedOrAnimal) {
    return {
      step: 3,
      title: '新手第 3 步',
      text: '等待菜熟收获，或在【商店】买首只芦花鸡（送诱虫箱）',
      act: 'jump-guide',
      tab: 'shop',
      shopCat: 'animal',
    };
  }

  if (!hasCookedOrSold && !hasProcessing) {
    return {
      step: 4,
      title: '新手第 4 步',
      text: '去【餐厅】炒第一道清炒小白菜，或去【加工】磨面粉',
      act: 'jump-guide',
      tab: 'restaurant',
    };
  }

  if (!hasCompletedCommission && (state.level || 1) < 5) {
    return {
      step: 5,
      title: '新手第 5 步',
      text: '点顶部【委托】交付首张订单赚启动金',
      act: 'open-modal',
      modal: 'commissions',
    };
  }

  return null;
}

function renderOnboardingGuide(state, uiState) {
  const step = getOnboardingStep(state, uiState);
  if (!step) return '';
  const dataAttrs = step.act === 'open-modal'
    ? `data-act="open-modal" data-modal="${escapeHtml(step.modal)}"`
    : `data-act="jump-guide" data-tab="${escapeHtml(step.tab)}"${step.shopCat ? ` data-shop-cat="${escapeHtml(step.shopCat)}"` : ''}`;

  return `
    <div class="cn-guide-bar" role="region" aria-label="新手引导">
      <button type="button" class="cn-guide-main" ${dataAttrs}>
        <span><strong>${escapeHtml(step.title)}</strong> · ${escapeHtml(step.text)}</span>
      </button>
      <div class="cn-guide-side">
        <span class="cn-guide-step cn-num">${step.step}/5</span>
        <button type="button" class="cn-guide-close" data-act="dismiss-guide" aria-label="关闭新手指引">×</button>
      </div>
    </div>
  `;
}

function renderHud(state, uiState, alerts, nowMs) {
  const curLv = state.level || 1;
  const curThresh = LEVEL_XP_THRESHOLDS[curLv - 1] ?? 0;
  const nextThresh = LEVEL_XP_THRESHOLDS[curLv] ?? null;
  const xpCur = Math.max(0, (state.xp || 0) - curThresh);
  const xpNeed = nextThresh !== null ? Math.max(1, nextThresh - curThresh) : 1;
  const xpPct = nextThresh !== null ? clampPct((xpCur / xpNeed) * 100) : 100;
  const xpText = nextThresh !== null ? `${fmtNum(xpCur)}/${fmtNum(xpNeed)}` : '满级';

  const todoCount = countActionableTodos(state, nowMs);
  const commCount = countOpenCommissions(state);
  const topAlert = alerts.find((a) => a.level === 'danger') || alerts[0] || null;
  const hasBrief = Boolean(state.pendingBrief);

  return `
    <header class="cn-hud">
      <div class="cn-hud-row">
        <div class="cn-hud-lvwrap">
          <span class="cn-hud-lv cn-num">Lv.${curLv}</span>
          <div class="cn-xp-track" aria-hidden="true"><div class="cn-xp-fill" style="width:${xpPct}%"></div></div>
          <span class="cn-xp-txt cn-num">${escapeHtml(xpText)}</span>
        </div>
        <div class="cn-hud-gold cn-num">${fmtNum(state.gold)}<small>金</small></div>
      </div>
      <div class="cn-hud-actions">
        <button type="button" class="cn-hud-pill${(todoCount > 0 || hasBrief) ? ' has-alert' : ''}${uiState.modal === 'brief' ? ' is-active' : ''}" data-act="open-modal" data-modal="brief">
          待办 <span class="cn-num">${todoCount}</span>
        </button>
        <button type="button" class="cn-hud-pill${commCount > 0 ? ' has-alert' : ''}${uiState.modal === 'commissions' ? ' is-active' : ''}" data-act="open-modal" data-modal="commissions">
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
 * Page 1: 菜园 (2 列实体地块格阵 + 点选芯片播种 + 默认折叠高级照料)
 * ========================================================================== */
function renderFarmPage(state, uiState, nowMs) {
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
      <button type="button" class="${tileCls}" data-act="${act}" data-plot-id="${pid}">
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
                <button type="button" class="cn-seed-chip${on ? ' is-active' : ''}" data-act="select-farm-crop" data-crop-id="${escapeHtml(c.id)}">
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
                    <button type="button" class="cn-chip${uiState.farmFertId === f.id ? ' is-active' : ''}" data-act="select-farm-fert" data-fert-id="${escapeHtml(f.id)}" title="${escapeHtml(f.desc)}">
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
          <button type="button" class="cn-chip${a.id === ruleSpeciesId ? ' is-active' : ''}" data-act="select-ranch-rule-species" data-species-id="${escapeHtml(a.id)}">${escapeHtml(a.name)}</button>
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
              <div class="cn-row">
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
      <div class="cn-entity-card${spPending > 0 ? ' is-ready' : ''}${spSick > 0 || spHungry > 0 ? ' is-danger' : ''}">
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
    <div class="cn-entity-card">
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
            <div class="cn-entity-card${rowCls}">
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
      <div class="cn-sheet">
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
              <button type="button" class="cn-chip${poolId === p.id ? ' is-active' : ''}" data-act="select-pond-pool" data-pool-id="${p.id}"${ponds[p.id]?.unlocked ? '' : ' disabled'}>${escapeHtml(p.name)}</button>
            `).join('')}
          </div>
          ${!curPool?.unlocked ? '<div class="cn-empty">请先在左侧开启该鱼塘。</div>' : `
            ${selectedFish ? `
              <div class="cn-muted">选择水产：</div>
              <div class="cn-seed-row">
                ${poolFish.map((f) => {
                  const cnt = getTotalInventory(state, `fry_${f.id}`);
                  return `
                    <button type="button" class="cn-seed-chip${f.id === selectedFish.id ? ' is-active' : ''}" data-act="select-pond-fish" data-fish-id="${escapeHtml(f.id)}">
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
                    <button type="button" class="cn-chip${bId === selectedBait ? ' is-active' : ''}" data-act="select-pond-bait" data-bait-id="${escapeHtml(bId)}">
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

/* ==========================================================================
 * Page 3: 加工 (紧凑工位实体卡 + 分段切换 + 芯片反推)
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
      <div class="cn-entity-card">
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
                <div class="cn-row${t.status === 'done' ? ' is-ready' : ''}">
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
            <div class="cn-row${can1 ? ' is-ready' : ''}">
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
          <button type="button" class="cn-seed-chip${r.id === targetId ? ' is-active' : ''}" data-act="select-tree-recipe" data-recipe-id="${escapeHtml(r.id)}">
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
function renderRestaurantPage(state, uiState, nowMs) {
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
      <button type="button" class="${tileCls}" data-act="${act}" data-stove-id="${s.id}">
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
          <div class="cn-entity-card">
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
      <div class="cn-row${isRec ? ' is-selected' : (unlock.ok && hasAllIngs ? ' is-ready' : '')}">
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

/* ==========================================================================
 * Page 5: 小宠 (待孵醒目卡 + 紧凑岗位摘要 + 实体名单 + 三步探险 + 折叠高级配装)
 * ========================================================================== */
function renderPetsOverviewCard(state, nowMs) {
  const pets = state.pets || [];
  const eggs = state.petEggs || [];
  const recentHatched = state.recentHatched || [];
  const limits = getPetSlotLimits(state.level);
  const countBy = (st) => pets.filter((p) => p.status === st).length;
  const collectedCoats = state.expeditions?.permanentDiscoveries?.coats || [];

  const eggsHtml = eggs.length > 0 ? `
    <div class="cn-entity-card is-selected">
      <div class="cn-entity-top">
        <span class="cn-entity-title">待孵咪芽蛋 (${eggs.length})</span>
        <span class="cn-tag cn-tag-rare">到期自动孵化</span>
      </div>
      <div class="cn-list">
        ${eggs.map((egg) => {
          const coat = PET_COATS[egg.coatId] || { name: egg.coatId };
          const ready = egg.hatchAt <= nowMs;
          const total = Math.max(1, (egg.hatchAt || 0) - (egg.obtainedAt || 0));
          const pct = ready ? 100 : clampPct(((nowMs - (egg.obtainedAt || 0)) / total) * 100);
          return `
            <div class="cn-kv-list">
              <div class="cn-kv">
                <span class="cn-kv-k">「${escapeHtml(coat.name)}」蛋</span>
                <span class="cn-kv-v cn-num">${ready ? '即将自动孵化' : `预计 ${escapeHtml(formatClockTime(egg.hatchAt, nowMs))} 自动孵化`}</span>
              </div>
              <div class="cn-plot-prog"><i style="width:${pct}%"></i></div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  ` : '';

  const recentHatchedHtml = recentHatched.length > 0 ? `
    <div class="cn-chips">
      ${recentHatched.slice(0, 3).map((rh) => {
        const coat = PET_COATS[rh.coatId] || { name: rh.coatId };
        const pers = PET_PERSONALITIES[rh.personality] || { name: rh.personality };
        return `<button type="button" class="cn-chip is-active" data-act="select-pet" data-uid="${escapeHtml(rh.uid)}">新孵：${escapeHtml(rh.name)} (${escapeHtml(coat.name)}·${escapeHtml(pers.name)})</button>`;
      }).join('')}
    </div>
  ` : '';

  const basicEggsHtml = `
    <div class="cn-kv-list">
      <div class="cn-kv">
        <span class="cn-kv-k">领养基础花色蛋 (Lv.2 · 300金)</span>
        <span class="cn-kv-v cn-num">已收录 ${collectedCoats.length}/11</span>
      </div>
      <div class="cn-chips">
        ${Object.values(BASIC_PET_EGGS).map((eg) => {
          const canBuy = state.level >= eg.unlockLevel && state.gold >= eg.buyPrice;
          const owned = collectedCoats.includes(eg.coatId);
          return `<button type="button" class="cn-chip${owned ? ' is-active' : ''}" data-act="buy-pet-egg" data-coat-id="${escapeHtml(eg.coatId)}"${canBuy ? '' : ' disabled'}>${escapeHtml(eg.name)}${owned ? '✓' : ''}</button>`;
        }).join('')}
      </div>
    </div>
  `;

  return `
    ${eggsHtml}
    <div class="cn-sheet">
      <div class="cn-sheet-head">
        <span>咪芽总览 (${pets.length} 只)</span>
        <small class="cn-num">驻${countBy('station')}/${limits.station} · 工${countBy('working')}/${limits.job} · 探${(state.expeditions?.active || []).length}/${limits.expeditionTeams}</small>
      </div>
      <div class="cn-entity-meta cn-num">
        <span>在家 ${countBy('idle')}</span>
        <span>驻场 ${countBy('station')}</span>
        <span>打工 ${countBy('working')}</span>
        <span>探险 ${countBy('expedition')}</span>
        <span>学习 ${countBy('studying')}</span>
        <span>休养 ${countBy('resting')}</span>
      </div>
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
        const stamPct = clampPct(((p.stamina || 0) / Math.max(1, p.maxStamina || 100)) * 100);
        return `
          <div class="cn-entity-card${selected ? ' is-selected' : ''}${p.sick ? ' is-danger' : ''}" data-act="select-pet" data-uid="${escapeHtml(p.uid)}" style="cursor:pointer;">
            <div class="cn-entity-top">
              <span class="cn-entity-title">${escapeHtml(p.name)} · ${escapeHtml(coat.name)} <span class="cn-tag">${escapeHtml(stg.name)}</span></span>
              <span class="cn-tag ${p.status === 'idle' ? '' : 'cn-tag-ok'}">${escapeHtml(getPetStatusLabel(p))}</span>
            </div>
            <div class="cn-plot-prog"><i style="width:${stamPct}%"></i></div>
            <div class="cn-entity-meta cn-num">
              <span>体力 ${Math.round(p.stamina)}/${p.maxStamina} · 清洁 ${Math.round(p.cleanliness)} · 心情 ${Math.round(p.happiness)}</span>
              <span>${p.task?.finishAt ? escapeHtml(formatClockTime(p.task.finishAt, nowMs)) : (p.sick ? '生病待治' : '')}</span>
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
      <div class="cn-sheet-head">
        <span>${escapeHtml(activePet.name)}</span>
        <small>${escapeHtml(coat.name)} · ${escapeHtml(stg.name)}</small>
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
        <div class="cn-kv-list">
          <div class="cn-muted">进修第二天赋（选天赋芯片）：</div>
          <div class="cn-chips">
            ${availableTalents.map((t) => `
              <button type="button" class="cn-chip${selectedSecondTalent === t.id ? ' is-active' : ''}" data-act="select-pet-second-talent" data-talent-id="${escapeHtml(t.id)}" title="${escapeHtml(t.desc)}">${escapeHtml(t.name)}</button>
            `).join('')}
          </div>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="train-second-talent" data-uid="${escapeHtml(activePet.uid)}"${state.gold < secondTalentCost ? ' disabled' : ''}>进修第二天赋 (${fmtNum(secondTalentCost)}金)</button>
        </div>
      ` : ''}
    `;
  }

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        ${overviewHtml}
        <div class="cn-sheet">
          <div class="cn-chips">
            <button type="button" class="cn-chip${uiState.petFilter === 'all' ? ' is-active' : ''}" data-act="set-pet-filter" data-filter="all">全部 (${pets.length})</button>
            <button type="button" class="cn-chip${uiState.petFilter === 'care' ? ' is-active' : ''}" data-act="set-pet-filter" data-filter="care">仅需照料</button>
          </div>
          <div class="cn-entity-list">${listHtml}</div>
        </div>
      </div>
      <div class="cn-col-right">
        <div class="cn-sheet">${detailHtml}</div>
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
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>选择学员咪芽</span>
            <small>学费折扣 ${Math.round(effects.tuitionDiscount * 100)}%</small>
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
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>学院课程 (4系 16级)</span>
            <small>${activePet ? escapeHtml(activePet.name) : '未选择'}</small>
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
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>选择派遣咪芽</span>
            <small class="cn-num">岗位 ${workingCount}/${limits.job}</small>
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
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>镇上打工 (8条职业线)</span>
            <small>${activePet ? escapeHtml(activePet.name) : '未选择'}</small>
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
          <div class="cn-sheet">
            <div class="cn-sheet-head"><span>探险进行中</span><small class="cn-num">${activeExps.length}/${limits.expeditionTeams}</small></div>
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

        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>三步快捷出发</span>
            <small class="cn-num">队列 ${activeExps.length}/${limits.expeditionTeams}</small>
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

          <div class="cn-kv-k">3. 一键推荐出发</div>
          <div class="cn-kv-list">
            <div class="cn-kv"><span class="cn-kv-k">推荐队伍</span><span class="cn-kv-v">${rec.petIds.map((id) => escapeHtml(state.pets.find((p) => p.uid === id)?.name || id)).join('、') || '无可用咪芽'}</span></div>
            <div class="cn-kv"><span class="cn-kv-k">基础干粮 / 返回时间</span><span class="cn-kv-v cn-num">${recPreview.rationNeeded || 0}/${getTotalInventory(state, 'ration')} · ${escapeHtml(formatClockTime(nowMs + mapDef.hours * HOUR_MS, nowMs))}</span></div>
          </div>

          <button type="button" class="cn-collapse-row" data-act="toggle-exp-advanced">
            <span>高级配装（自选队伍 · 补给 · 2件耐久装备 · 策略）</span>
            <span>${uiState.expAdvancedOpen ? '收起 ▾' : '自动推荐 ▸'}</span>
          </button>

          ${uiState.expAdvancedOpen ? `
            <div class="cn-row-expand">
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

          <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="quick-expedition"${(!mapState.unlocked || !recPreview.ok || rec.petIds.length === 0 || activeExps.length >= limits.expeditionTeams) ? ' disabled' : ''}>
            一键推荐并出发
          </button>
        </div>
      </div>

      <div class="cn-col-right">
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>《探险手册》· ${escapeHtml(mapDef.name)}</span>
            <small class="cn-num">探索 ${mapState.exploration}% · 已跑 ${mapState.runs} 次</small>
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

        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>最近探险手账</span>
            <small class="cn-num">${recentLogs.length} 条</small>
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
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>共享家具总览 (24件)</span>
            <small class="cn-num">初建 ${builtCount}/24 · 精装 ${refinedCount}/24</small>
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
        <div class="cn-sheet">
          <div class="cn-sheet-head"><span>4档家具建造与精装</span></div>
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
 * Page 6: 仓库 (搜索 + 分类芯片 + 紧凑清单 + 用途反查与品质芯片出售)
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
        <div class="cn-row is-clickable${selSp?.id === a.id ? ' is-selected' : (unlocked && state.gold >= a.buyPrice ? ' is-ready' : '')}" data-act="select-shop-item" data-id="${escapeHtml(a.id)}">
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
            <div class="cn-row${can ? ' is-ready' : ''}">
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
        <div class="cn-row is-clickable${selItem?.id === it.id ? ' is-selected' : (affordable && stock === 0 ? ' is-ready' : '')}" data-act="select-shop-item" data-id="${escapeHtml(it.id)}">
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

/* ==========================================================================
 * 4 Modals: 简报 | 三类委托 | 图鉴 | 更多
 * ========================================================================== */
function renderBriefModal(state, uiState, alerts) {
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

  const hasSplit = (uiState.tab !== 'ranch' || uiState.ranchSubtab === 'pond' || (state.animals || []).length > 0 && uiState.ranchTroughOpen)
    && (uiState.tab !== 'pets' || ['list', 'academy', 'jobs', 'expedition', 'furniture'].includes(uiState.petSubtab || 'list'));

  return `
    ${renderHud(state, uiState, alerts, nowMs)}
    <main class="cn-main${hasSplit ? ' has-split' : ''}">
      ${renderReadOnlyBanner(uiState)}
      ${renderOnboardingGuide(state, uiState)}
      ${mainHtml}
    </main>
    ${renderNav(state, uiState, alerts, nowMs)}
    ${modalHtml}
  `;
}
