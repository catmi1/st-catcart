const query = new URL(import.meta.url).search;
const { LEVEL_XP_THRESHOLDS, CROPS, ANIMAL_DIET_ITEMS, PROCESSED_GOODS, ITEMS } = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { getTotalInventory } = await import(new URL(`../engine.js${query}`, import.meta.url).href);

export const HOUR_MS = 3600_000;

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

export function getFeedHoursForItem(itemId) {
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

export function getPetStatusLabel(pet) {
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

export function isRecipeUnlocked(state, recipe) {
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

export function renderOnboardingGuide(state, uiState) {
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

export function renderHud(state, uiState, alerts, nowMs) {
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
    <header data-node-key="hud" class="cn-hud">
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

export function renderNav(state, uiState, alerts, nowMs) {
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
    <nav data-node-key="nav" class="cn-nav" role="tablist" aria-label="主导航">
      ${tabs.map((t) => {
        const active = uiState.tab === t.id;
        const b = badges[t.id] || { count: 0, warn: false };
        const showDot = b.count > 0 || b.warn;
        return `
          <button data-node-key="tab:${escapeHtml(t.id)}" type="button" role="tab" aria-selected="${active ? 'true' : 'false'}"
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
