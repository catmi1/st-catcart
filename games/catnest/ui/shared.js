const query = new URL(import.meta.url).search;
const { formatDurationMinutes, LEVEL_XP_THRESHOLDS, CROPS, ANIMAL_DIET_ITEMS, PROCESSED_GOODS, ITEMS } = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { getClockParts, isPondDirty, getInsectBoxStatus, getTotalInventory, getAvailableInventory } = await import(new URL(`../engine.js${query}`, import.meta.url).href);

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

export function renderStatBars(stats) {
  return `<div class="cn-pet-bars">
    ${stats.map(({ tone, label, value, percent }) => `
      <div class="cn-pet-bar-item">
        <div class="cn-pet-bar-head is-${tone}"><span>${label}</span><b>${value}</b></div>
        <div class="cn-pet-bar-track is-${tone}"><i style="width:${clampPct(percent)}%"></i></div>
      </div>`).join('')}
  </div>`;
}

export function fmtNum(n) {
  const v = Math.round(Number(n) || 0);
  return v.toLocaleString('en-US');
}

// 换成最短的整数小时周期，避免把每小时不足一份的售速显示成一份；热心加成时显示精确速率。
export function formatSalesRate(baseRate, slots = 1, hot = false, warmMul = 1) {
  if (warmMul !== 1) {
    const perHour = (baseRate / Math.max(1, slots)) * (hot ? 1.25 : 1) * warmMul;
    if (perHour >= 1) {
      const rounded = Math.round(perHour * 100) / 100;
      return `${rounded}份/1小时`;
    }
    const mins = Math.max(1, Math.round(60 / perHour));
    return `1份/${formatDurationMinutes(mins)}`;
  }
  const units = Math.round(baseRate * 10) * (hot ? 5 : 4);
  const divisor = 40 * slots;
  let a = units;
  let b = divisor;
  while (b) [a, b] = [b, a % b];
  const hours = divisor / a;
  return `${units / a}份/${formatDurationMinutes(hours * 60)}`;
}

export function renderClock(targetMs, nowMs, event = '') {
  const { remaining, clock } = getClockParts(targetMs, nowMs);
  const label = event ? `<em class="cn-timer-ev">${escapeHtml(event)}</em>` : '';
  const countdown = remaining ? `<small>${remaining}后</small>` : '';
  return `<span class="cn-timer cn-num"><span class="cn-timer-main"><b>${clock}</b>${label}</span>${countdown}</span>`;
}

export function renderTimePill(label, targetMs, nowMs) {
  const { remaining, clock } = getClockParts(targetMs, nowMs);
  return `<div class="cn-time-pill cn-num"><div class="cn-time-pill-top"><span class="cn-time-pill-k">${escapeHtml(label)}</span>${remaining ? `<small class="cn-time-pill-rem">${remaining}后</small>` : ''}</div><b class="cn-time-pill-v">${clock}</b></div>`;
}

export function fmtDuration(ms, round = Math.round) {
  return formatDurationMinutes(round(ms / 60000));
}

export function createDefaultUiState() {
  return {
    tab: 'farm',
    modal: null,
    sourceItemId: null,
    sourceReturnModal: null,
    guideTab: 'farm',
    briefExpanded: false,
    codexTab: 'crops',
    restartArmed: false,
    readOnlyAlert: null,
    readOnlyResetArmed: false,
    briefSnapshot: null,
    choreRewardText: null,
    guideDismissed: false,
    visitedPets: false,
    petGuideSeen: false,
    guideStep5Done: false,
    expanded: {},
    farmPlotId: null,
    farmFilter: 'all',
    farmCropId: 'wheat',
    farmRepeatCropId: null,
    farmBatchHours: 1,
    farmFertId: '',
    farmAntiBug: false,
    farmAutoRepeat: false,
    farmAllCropsOpen: false,
    farmAdvancedOpen: false,
    farmTopFertPickerOpen: false,
    uprootPlotId: null,
    ranchSubtab: 'ranch',
    retireUid: null,
    troughFeedId: 'grain_poultry_feed',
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
    procPreviewOpen: false,
    restCuisine: 'all',
    restDuration: 'all',
    restQuality: 'normal',
    restBatches: 1,
    restDoubleIng: false,
    restStoveId: null,
    cancelCookStoveId: null,
    restCookOrder: null,
    restReserveShowcase: false,
    restOptionsOpen: false,
    restPreviewOpen: false,
    restTrendOpen: false,
    restAllRecipesOpen: false,
    petSubtab: 'list',
    petCareTab: '',
    selectedPetUid: null,
    petRenameMap: {},
    petEditUid: null,
    petEditMode: '',
    petEditDirectOpen: false,
    petRerollSlot: 0,
    petTalentBranch: 'farming',
    petPersGroup: 'farm_ranch',
    petPickTalentId: '',
    petPickPersonalityId: '',
    petSecondTalentId: 'soil_affinity',
    animalRenameMap: {},
    jobHours: 2,
    expMapId: 'shallow_creek',
    expGoal: 'balanced',
    expStrategy: 'safe',
    expAdvancedOpen: false,
    expLogsShowAll: false,
    mapPreviewOpen: false,
    furPreviewOpen: false,
    furEffectsOpen: false,
    expPetIds: [],
    expSupplies: [],
    expEquipmentUids: [],
    whCat: 'all',
    whQuick: 'all',
    whSearch: '',
    whFiltersOpen: false,
    whSelectedItemId: null,
    whRuleMode: 'normal',
    whKeepAmount: 5,
    reserveDraftByItem: {},
    whSellQty: 1,
    whSellQuality: 'normal',
    shopCat: 'seed',
    shopOrigin: null,
    shopPreviewOpen: false,
    shopCart: {},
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

/**
 * 渲染可点查来源的单个物品内联按钮（用于原料、副产、缺口、委托等）
 */
export function renderItemSourceLink(itemId, label, opts = {}) {
  const isShort = Boolean(opts.short);
  const extraCls = opts.extraClass ? ` ${opts.extraClass}` : '';
  const safeId = escapeHtml(itemId);
  const safeLabel = escapeHtml(label);
  return `<button type="button" class="cn-ing-btn${isShort ? ' is-short' : ''}${extraCls}" data-act="open-item-source" data-item-id="${safeId}" title="点按查看获取方式">${safeLabel}</button>`;
}

/**
 * 渲染一组可点按查来源的原料胶囊（保留原有数量/库存文字，缺料自动标示）
 * @param {object} state
 * @param {Array<{id:string, qty:number}>} ingredients
 * @param {{ mult?: number, style?: 'paren'|'slash'|'plain', sep?: string }} opts
 */
export function renderIngredientLinks(state, ingredients = [], opts = {}) {
  const mult = Math.max(1, Number(opts.mult) || 1);
  const style = opts.style || 'paren';
  const sep = opts.sep ?? ' + ';
  return ingredients.map((i) => {
    const name = ITEMS[i.id]?.name || i.id;
    const need = (Number(i.qty) || 0) * mult;
    if (style === 'plain') {
      return renderItemSourceLink(i.id, `${name}×${need}`);
    }
    const avail = getAvailableInventory(state, i.id);
    const short = avail < need;
    const text = style === 'slash'
      ? `${name} ${avail}/${need}`
      : `${name}×${need}(${avail})`;
    return renderItemSourceLink(i.id, text, { short });
  }).join(`<span class="cn-ing-sep">${escapeHtml(sep)}</span>`);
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

export function isCommissionDeliverable(state, c) {
  if (!c || typeof c !== 'object' || c.completed) return false;
  const needQty = Number(c.qty) || 0;
  if (c.kind === 'weave') {
    const reqs = Array.isArray(c.reqs) ? c.reqs.filter((r) => r && typeof r === 'object') : [];
    return reqs.length > 0 && reqs.every((r) => getAvailableInventory(state, r.id) >= (Number(r.qty) || 0));
  }
  if (c.itemType === 'dish') {
    const prepStock = (state.restaurant?.prepCabinet?.items || []).filter((i) => i && i.recipeId === c.itemId).reduce((s, i) => s + (Number(i.count) || 0), 0);
    const showStock = (state.restaurant?.showcase?.slots || []).filter((i) => i && i.recipeId === c.itemId).reduce((s, i) => s + (Number(i.count) || 0), 0);
    return prepStock + showStock >= needQty;
  }
  return getAvailableInventory(state, c.itemId) >= needQty;
}

export function countDeliverableCommissions(state) {
  const all = [
    ...(state.commissions?.basic || []),
    ...(state.commissions?.bulk || []),
    ...(state.commissions?.pro || []),
    ...(state.commissions?.weave || []),
  ];
  return all.filter((c) => isCommissionDeliverable(state, c)).length;
}

export function needsPetCare(pet) {
  return pet.sick || (pet.status !== 'resting' && (pet.stamina < 60 || pet.cleanliness < 60 || pet.happiness < 60));
}

export function getRanchBadgeBreakdown(state, nowMsInput = null) {
  const nowMs = Number.isFinite(nowMsInput) ? nowMsInput : (state?.lastSettledAt || Date.now());
  const animalsNeed = (state?.animals || []).filter((a) => {
    if (!a) return false;
    const hasPending = (a.pendingProducts?.normal || 0) + (a.pendingProducts?.fine || 0) + (a.pendingProducts?.prime || 0) > 0;
    const isHungry = Boolean(a.hungrySinceMs && (a.fedUntilMs || 0) <= nowMs);
    return hasPending || a.sick || (a.cleanliness ?? 100) < 60 || isHungry;
  }).length;
  const pondByPool = {};
  let pondNeed = 0;
  for (const [poolId, pool] of Object.entries(state?.ponds || {})) {
    if (!pool?.unlocked) {
      pondByPool[poolId] = 0;
      continue;
    }
    const cnt = (pool.slots || []).filter(
      (sl) => sl && (sl.status === 'mature' || sl.status === 'spoiled'),
    ).length + Number(isPondDirty(pool));
    pondByPool[poolId] = cnt;
    pondNeed += cnt;
  }
  const insectAlert = getInsectBoxStatus(state);
  const facilitiesNeed = (insectAlert.near || insectAlert.full) ? 1 : 0;
  return {
    ranch: animalsNeed,
    pond: pondNeed,
    pondByPool,
    facilities: facilitiesNeed,
    total: animalsNeed + pondNeed + facilitiesNeed,
  };
}

function getTabBadges(state, alerts, nowMsInput = null) {
  const hasKind = (prefixes) => alerts.some((a) => prefixes.some((p) => a.kind.startsWith(p)));
  const farmReady = (state.plots || []).filter((p) => p && (p.status === 'mature' || p.status === 'withered' || (p.status === 'growing' && (p.hasBug || p.waterLevel <= 0)))).length;
  const ranchBreakdown = getRanchBadgeBreakdown(state, nowMsInput);
  const processReady = Object.values(state.processing || {}).reduce((s, l) => s + (l?.tasks || []).filter((t) => t && t.status === 'done').length, 0);
  const restReady = (state.restaurant?.stoves || []).filter((s) => s && (s.status === 'ready' || s.status === 'burned')).length;
  const petReady = (state.pets || []).filter(needsPetCare).length;

  return {
    farm: { count: farmReady, warn: hasKind(['plot_']) },
    ranch: { count: ranchBreakdown.total, warn: hasKind(['animal_', 'pond_', 'insect_']) },
    process: { count: processReady, warn: false },
    restaurant: { count: restReady, warn: hasKind(['stove_']) },
    pets: { count: petReady, warn: hasKind(['pet_']) },
    warehouse: { count: 0, warn: false },
    shop: { count: 0, warn: false },
  };
}

export function countActionableTodos(state, nowMsInput = null) {
  const b = getTabBadges(state, [], nowMsInput);
  return b.farm.count + b.ranch.count + b.process.count + b.restaurant.count + b.pets.count;
}

/**
 * 新手 5 步轻指引条（严格只读存档状态，避免杂活 XP 误推进）
 */
function getOnboardingStep(state, uiState) {
  if (uiState.guideDismissed) return null;
  if (state.level >= 5 || uiState.guideStep5Done || state.pausedAtMs) return null;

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
    || [...(state.commissions?.basic || []), ...(state.commissions?.bulk || []), ...(state.commissions?.pro || []), ...(state.commissions?.weave || [])].some((c) => c && c.completed);

  const hasPlanted =
    plots.some((p) => p && p.status !== 'empty')
    || hasAnyCropInInv
    || hasCookedOrSold
    || hasProcessing
    || getTotalInventory(state, 'seed_wheat') < 3
    || getTotalInventory(state, 'seed_cabbage') < 3;

  if (!hasPlanted) {
    return {
      step: 1,
      title: '新手第 1 步',
      text: '到菜园播种，种完浇水',
      act: 'jump-guide',
      tab: 'farm',
    };
  }

  const hasHarvestedOrAnimal =
    hasAnyCropInInv
    || hasCookedOrSold
    || hasProcessing
    || (state.animals || []).length > 0
    || (state.unlockedSpecies || []).length > 0;

  const hasEggWaiting = (state.petEggs || []).length > 0 && (state.pets || []).length === 0;
  if (hasEggWaiting && !uiState.visitedPets && (state.level || 1) === 1 && !hasHarvestedOrAnimal && !hasCompletedCommission) {
    const dryPlot = plots.find((p) => p.status === 'growing' && p.waterLevel <= 0);
    if (dryPlot) return {
      step: 2,
      title: '新手第 2 步',
      text: `给 #${dryPlot.id + 1} 浇水，作物才会生长`,
      act: 'jump-alert',
      plotId: dryPlot.id,
    };
    return {
      step: 2,
      title: '新手第 2 步',
      text: '到【小宠】查看咪芽蛋和教程',
      act: 'jump-guide',
      tab: 'pets',
    };
  }

  if (!hasHarvestedOrAnimal) {
    const hasMaturePlot = plots.some((p) => p && p.status === 'mature');
    if (hasMaturePlot) {
      return {
        step: 3,
        title: '新手第 3 步',
        text: '菜地已成熟，回【菜园】收下第一批作物',
        act: 'jump-guide',
        tab: 'farm',
      };
    }
    return {
      step: 3,
      title: '新手第 3 步',
      text: '去【商店】买首只芦花鸡（送诱虫箱）',
      act: 'jump-guide',
      tab: 'shop',
      shopCat: 'animal',
    };
  }

  if (!hasCookedOrSold && !hasProcessing) {
    return {
      step: 4,
      title: '新手第 4 步',
      text: getAvailableInventory(state, 'cabbage') >= 2 ? '去【餐厅】做清炒小白菜'
        : getAvailableInventory(state, 'wheat') >= 2 ? '去【餐厅】做猫耳小馒头' : '到【菜园】收两份小白菜或小麦再开锅',
      act: 'jump-guide',
      tab: getAvailableInventory(state, 'cabbage') >= 2 || getAvailableInventory(state, 'wheat') >= 2 ? 'restaurant' : 'farm',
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

export function renderOnboardingGuide(state, uiState, alerts = []) {
  if (uiState.readOnlyAlert) return '';
  if (alerts.length > 0) return '';
  if (state.pendingBrief) {
    return `
      <div class="cn-guide-bar" role="region" aria-label="未读简报提醒">
        <button type="button" class="cn-guide-main" data-act="open-modal" data-modal="brief">
          <span><strong>庄园简报</strong> · 离线期间有新产出与动态，点击查看</span>
        </button>
        <div class="cn-guide-side">
          <button type="button" class="cn-mini-btn is-gold" data-act="open-modal" data-modal="brief">查看</button>
        </div>
      </div>
    `;
  }
  const step = getOnboardingStep(state, uiState);
  if (!step) return '';
  const dataAttrs = step.act === 'open-modal'
    ? `data-act="open-modal" data-modal="${escapeHtml(step.modal)}"`
    : step.act === 'jump-alert' ? `data-act="jump-alert" data-kind="plot_dry" data-plot-id="${step.plotId}"`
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

export function alertTargetAttrs(target) {
  return ['plotId', 'speciesId', 'animalUid', 'poolId', 'slotId', 'stoveId', 'petUid']
    .filter((key) => target[key] != null)
    .map((key) => `data-${key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())}="${escapeHtml(target[key])}"`)
    .join(' ');
}

export function renderHud(state, uiState, alerts, nowMs) {
  const curLv = state.level || 1;
  const curThresh = LEVEL_XP_THRESHOLDS[curLv - 1] ?? 0;
  const nextThresh = LEVEL_XP_THRESHOLDS[curLv] ?? null;
  const xpCur = Math.max(0, (state.xp || 0) - curThresh);
  const xpNeed = nextThresh !== null ? Math.max(1, nextThresh - curThresh) : 1;
  const xpPct = nextThresh !== null ? clampPct((xpCur / xpNeed) * 100) : 100;
  const xpText = nextThresh !== null ? `${fmtNum(xpCur)}/${fmtNum(xpNeed)}` : '满级';

  const choreReady = nowMs >= (state.chores?.nextRefreshAt || 0);
  const deliverCount = countDeliverableCommissions(state);
  const todoCount = countActionableTodos(state, nowMs);
  const hasBrief = Boolean(state.pendingBrief);
  const isPaused = Boolean(state.pausedAtMs);
  const topAlert = alerts.find((a) => a.level === 'danger') || alerts[0] || null;

  const alertAttrs = topAlert ? `data-kind="${escapeHtml(topAlert.kind)}" ${alertTargetAttrs(topAlert)}` : '';

  return `
    <header data-node-key="hud" class="cn-hud">
      <div class="cn-hud-row">
        <div class="cn-hud-lvwrap">
          <span class="cn-hud-lv cn-num">Lv.${curLv}</span>
          <div class="cn-xp-track" aria-hidden="true"><div class="cn-xp-fill" style="width:${xpPct}%"></div></div>
          <span class="cn-xp-txt cn-num">${escapeHtml(xpText)}</span>
        </div>
        <div class="cn-hud-right">
          <div class="cn-hud-gold cn-num">${fmtNum(state.gold)}<small>金</small></div>
        </div>
      </div>
      <div class="cn-hud-actions">
        <button type="button" class="cn-hud-pill${choreReady ? ' has-alert' : ''}${uiState.modal === 'chores' ? ' is-active' : ''}" data-act="open-modal" data-modal="chores">
          杂活
        </button>
        <button type="button" class="cn-hud-pill${deliverCount > 0 ? ' has-alert' : ''}${uiState.modal === 'commissions' ? ' is-active' : ''}" data-act="open-modal" data-modal="commissions">
          委托${deliverCount > 0 ? ` <span class="cn-num">${deliverCount}</span>` : ''}
        </button>
        <button type="button" class="cn-hud-pill${uiState.modal === 'codex' ? ' is-active' : ''}" data-act="open-modal" data-modal="codex">
          图鉴
        </button>
        <button type="button" class="cn-hud-pill${uiState.landscape ? ' is-active' : ''}" data-act="toggle-landscape">
          ${uiState.landscape ? '竖屏' : '横屏'}
        </button>
        <button type="button" class="cn-hud-pill${(hasBrief || todoCount > 0 || isPaused) ? ' has-alert' : ''}${uiState.modal === 'more' || uiState.modal === 'brief' ? ' is-active' : ''}" data-act="open-modal" data-modal="more">
          更多
        </button>
      </div>
    </header>
    <div class="cn-pause-bar" role="status"${isPaused ? '' : ' hidden'}>
      <span class="cn-pause-text">庄园已全量暂停 · 生长、消耗与倒计时已冻结</span>
      <button type="button" class="cn-pause-act" data-act="toggle-manor-pause">恢复运行</button>
    </div>
    <div class="cn-danger-bar"${topAlert && !isPaused ? '' : ' hidden'}>
      <span class="cn-danger-text cn-num">${topAlert ? escapeHtml(topAlert.message) : ''}</span>
      <button type="button" class="cn-danger-act" data-act="jump-alert" ${alertAttrs}>前往处理</button>
    </div>
  `;
}

export function renderNav(state, uiState, alerts, nowMs = null) {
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
