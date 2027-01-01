const query = new URL(import.meta.url).search;
const {
  formatHoursShort, LEVEL_XP_THRESHOLDS, getPetSlotLimits, getPetDispatchMinStamina, canPetSwitchToTask, getStationSpeedBonusPct, getActiveStationPets, EXPEDITION_SUPPLY_IDS, EXPEDITION_EQUIPMENT, FURNITURE,
  FURNITURE_REFINED_COST, SHARDS, EXPEDITION_MAPS, PET_COATS, PET_STAGES, PET_CARE_ITEMS,
  PET_BASIC_CARE_COSTS, isPetCareFull, PET_PERSONALITIES, PET_PERSONALITY_REROLL_COST,
  PET_TALENTS, PET_TALENT_REROLL_COST, PET_TRAINING_ITEMS, ACADEMY_BRANCHES,
  ACADEMY_TIERS, ACADEMY_COURSES, TOWN_JOBS, getJobProficiencyTier, ITEMS,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const {
  EXPEDITION_GOALS, EXPEDITION_STRATEGIES, isPetEligibleForExpedition, recommendExpeditionTeam,
  previewExpeditionSetup, summarizeExpeditionRewards,
} = await import(new URL(`../expedition.js${query}`, import.meta.url).href);
const {
  getAvailableInventory, getPetJobHours,
  getManorFurnitureEffects, computeJobWage,
} = await import(new URL(`../engine.js${query}`, import.meta.url).href);
const { HOUR_MS, renderClock, escapeHtml, fmtDuration, clampPct, fmtNum, getPetStatusLabel, renderStatBars, renderIngredientLinks } = await import(new URL(`./shared.js${query}`, import.meta.url).href);

/* ==========================================================================
 * Page 5: 小宠 (V3 无重复购蛋键 · 均匀 2px 金框蛋卡 · 探险/家具后两级预告)
 * ========================================================================== */
const CERT_BRANCH_META = Object.freeze({
  farming: { short: '农艺', scope: '驻场菜园生效' },
  husbandry: { short: '牧渔', scope: '驻场牧场/鱼塘生效' },
  cooking: { short: '烹饪', scope: '驻场加工/灶台生效' },
  exploration: { short: '探索', scope: '外出探险生效' },
});

const TALENT_BRANCH_TABS = Object.freeze([
  { id: 'farming', label: '菜园' },
  { id: 'husbandry', label: '牧渔' },
  { id: 'cooking', label: '加工灶台' },
  { id: 'exploration', label: '探索' },
]);

const PERSONALITY_GROUPS = Object.freeze([
  { id: 'farm_ranch', label: '菜园·牧场', ids: ['diligent', 'slow_warm', 'steady', 'clingy'] },
  { id: 'pond_proc', label: '鱼塘·加工', ids: ['tidy', 'brave', 'independent', 'timid'] },
  { id: 'rest_work', label: '餐厅·打工', ids: ['greedy', 'careful', 'warmhearted', 'curious'] },
]);

function renderCategorizedTalentPicker(activePet, availableTalents, selectedId, selectedBranch, pickAct) {
  const validBranch = TALENT_BRANCH_TABS.some((b) => b.id === selectedBranch)
    ? selectedBranch
    : (availableTalents.find((t) => t.id === selectedId)?.branch || availableTalents[0]?.branch || 'farming');
  const branchItems = availableTalents.filter((t) => t.branch === validBranch);
  const effectiveItems = branchItems.length > 0 ? branchItems : availableTalents;
  const picked = effectiveItems.find((t) => t.id === selectedId) || effectiveItems[0] || null;
  const colsCls = effectiveItems.length === 3 ? 'cn-chip-grid-3' : (effectiveItems.length === 2 ? 'cn-chip-grid-2' : 'cn-chip-grid-4');
  return {
    picked,
    html: `
      <div class="cn-chips cn-chip-grid-4">
        ${TALENT_BRANCH_TABS.map((b) => `
          <button type="button" class="cn-chip${validBranch === b.id ? ' is-active' : ''}" data-act="select-pet-talent-branch" data-uid="${escapeHtml(activePet.uid)}" data-branch="${b.id}">${b.label}</button>
        `).join('')}
      </div>
      <div class="cn-chips ${colsCls}">
        ${effectiveItems.map((t) => `
          <button data-node-key="talent:${escapeHtml(t.id)}" type="button" class="cn-chip${picked?.id === t.id ? ' is-active' : ''}" data-act="${pickAct}" data-talent-id="${escapeHtml(t.id)}">${escapeHtml(t.name)}</button>
        `).join('')}
      </div>
      ${picked ? `<div class="cn-cert-ref"><div class="cn-row-head"><span class="cn-row-title">${escapeHtml(picked.name)}</span><span class="cn-tag">${escapeHtml(TALENT_BRANCH_TABS.find((b) => b.id === picked.branch)?.label || '')}</span></div><div class="cn-muted">${escapeHtml(picked.desc)}</div></div>` : ''}
    `,
  };
}

function renderCategorizedPersonalityPicker(activePet, availablePersonalities, selectedId, selectedGroup) {
  const validGroup = PERSONALITY_GROUPS.find((g) => g.id === selectedGroup) || PERSONALITY_GROUPS[0];
  const groupItems = validGroup.ids
    .map((id) => availablePersonalities.find((p) => p.id === id))
    .filter(Boolean);
  const effectiveItems = groupItems.length > 0 ? groupItems : availablePersonalities;
  const picked = effectiveItems.find((p) => p.id === selectedId) || effectiveItems[0] || null;
  const colsCls = effectiveItems.length === 3 ? 'cn-chip-grid-3' : (effectiveItems.length === 2 ? 'cn-chip-grid-2' : 'cn-chip-grid-4');
  return {
    picked,
    html: `
      <div class="cn-chips cn-chip-grid-3">
        ${PERSONALITY_GROUPS.map((g) => `
          <button type="button" class="cn-chip${validGroup.id === g.id ? ' is-active' : ''}" data-act="select-pet-pers-group" data-uid="${escapeHtml(activePet.uid)}" data-group="${g.id}">${g.label}</button>
        `).join('')}
      </div>
      <div class="cn-chips ${colsCls}">
        ${effectiveItems.map((p) => `
          <button type="button" class="cn-chip${picked?.id === p.id ? ' is-active' : ''}" data-act="select-pet-pick-personality" data-personality-id="${escapeHtml(p.id)}">${escapeHtml(p.name)}</button>
        `).join('')}
      </div>
      ${picked ? `<div class="cn-cert-ref"><div class="cn-row-head"><span class="cn-row-title">${escapeHtml(picked.name)}</span><span class="cn-tag">${escapeHtml(validGroup.label)}</span></div><div class="cn-muted">${escapeHtml(picked.desc)}</div></div>` : ''}
    `,
  };
}

function getUnlockedBranchAbilities(branchId, tier) {
  const lv = Number(tier) || 0;
  if (lv <= 0) return [];
  return (ACADEMY_COURSES[branchId] || [])
    .filter((c) => c.tier <= lv)
    .map((c) => `${c.tier}级 ${c.ability}`);
}

function renderCertificateTable(certs) {
  return `
  <div class="cn-cert-ref">
    ${Object.values(ACADEMY_BRANCHES).map((br) => {
      const curLv = Number(certs[br.id]) || 0;
      const meta = CERT_BRANCH_META[br.id] || { short: br.name, scope: '' };
      const rows = (ACADEMY_COURSES[br.id] || []).map((c) => {
        const has = curLv >= c.tier;
        return `<span class="cn-cert-ref-step${has ? ' is-owned' : ''}">${has ? '✓ ' : ''}${c.tier}级 ${escapeHtml(c.ability)}</span>`;
      }).join('');
      return `
        <div class="cn-cert-ref-group">
          <div class="cn-cert-ref-head"><b>${escapeHtml(br.name)}</b><small>${escapeHtml(meta.scope)}</small></div>
          <div class="cn-cert-ref-steps">${rows}</div>
        </div>
      `;
    }).join('')}
  </div>
  `;
}

function buildPetCertSummary(activePet) {
  const certs = activePet.certs || {};
  const earnedRows = [];
  const shortBadges = [];
  for (const br of Object.values(ACADEMY_BRANCHES)) {
    const lv = Number(certs[br.id]) || 0;
    if (lv <= 0) continue;
    const courses = ACADEMY_COURSES[br.id] || [];
    const curCourse = courses.find((c) => c.tier === lv) || courses[lv - 1];
    const unlocked = getUnlockedBranchAbilities(br.id, lv);
    const meta = CERT_BRANCH_META[br.id] || { short: br.name, scope: '' };
    shortBadges.push(`${meta.short[0]}${lv}`);
    earnedRows.push(`
      <div class="cn-cert-item">
        <div class="cn-cert-head">
          <span class="cn-cert-title">${escapeHtml(curCourse?.name || `${meta.short}${lv}级`)} <span class="cn-tag cn-tag-ok cn-num">Lv.${lv}/4</span></span>
          <span class="cn-cert-scope">${escapeHtml(meta.scope)}</span>
        </div>
        <div class="cn-cert-desc">${escapeHtml(unlocked.join(' · '))}</div>
      </div>
    `);
  }
  return { certs, earnedRows, shortBadges };
}

function renderPetCertsDrawer(activePet, uiState, certInfo) {
  const { certs, earnedRows } = certInfo;
  const guideKey = `pet_cert_guide:${activePet.uid}`;
  const guideOpen = Boolean(uiState.expanded?.[guideKey]);
  return `
    <div class="cn-cert-box">
      <div class="cn-card-head">
        <span class="cn-card-title">已获证书与生效能力</span>
        <button type="button" class="cn-mini-btn is-gold" data-act="set-pet-subtab" data-sub="academy">去学院考证</button>
      </div>
      ${earnedRows.length > 0
        ? `<div class="cn-cert-list">${earnedRows.join('')}</div>`
        : '<div class="cn-muted">暂未考证，去【学院】可考 1~4 级自动干活能力。</div>'}
      <button type="button" class="cn-collapse-row" data-act="toggle-expand" data-key="${escapeHtml(guideKey)}">
        <span>4系 1~4 级全证书表</span>
        <span>${guideOpen ? '收起' : '展开'}</span>
      </button>
      ${guideOpen ? `
        ${renderCertificateTable(certs)}
      ` : ''}
    </div>
  `;
}

function renderPetStatBars(p) {
  const stamVal = Math.round(p.stamina || 0);
  const stamMax = Math.max(1, p.maxStamina || 100);
  const stamPct = clampPct((stamVal / stamMax) * 100);
  const cleanVal = Math.round(p.cleanliness ?? 100);
  const moodVal = Math.round(p.happiness ?? 100);
  return renderStatBars([
    { tone: 'stamina', label: '体力', value: stamVal, percent: stamPct },
    { tone: 'clean', label: '洁净', value: cleanVal, percent: cleanVal },
    { tone: 'mood', label: '心情', value: moodVal, percent: moodVal },
  ]);
}

function renderHatchingEggCard(state, nowMs) {
  const eggs = [...(state.petEggs || [])].sort((a, b) => (a.hatchAt || 0) - (b.hatchAt || 0));
  if (eggs.length === 0) return '';
  const soonest = eggs[0];
  const coat = PET_COATS[soonest.coatId] || { name: soonest.coatId };
  const srcMapName = soonest.sourceMapId ? EXPEDITION_MAPS[soonest.sourceMapId]?.name : '';
  const ready = soonest.hatchAt <= nowMs;
  const total = Math.max(1, (soonest.hatchAt || 0) - (soonest.obtainedAt || 0));
  const pct = ready ? 100 : clampPct(((nowMs - (soonest.obtainedAt || 0)) / total) * 100);

  return `
    <div data-node-key="egg:${escapeHtml(soonest.uid)}" class="cn-egg-card">
      <div class="cn-entity-top">
        <span class="cn-entity-title">待孵咪芽蛋 · 「${escapeHtml(coat.name)}」</span>
        ${srcMapName ? `<span class="cn-tag cn-tag-rare">来自「${escapeHtml(srcMapName)}」探险</span>` : ''}
      </div>
      <div class="cn-plot-prog"><i style="width:${pct}%"></i></div>
      <div class="cn-entity-meta cn-num">
        <span>${ready ? '即将自动孵化入列' : renderClock(soonest.hatchAt, nowMs, '自动孵化')}</span>
        ${eggs.slice(1).map((egg) => {
          const eMap = egg.sourceMapId ? EXPEDITION_MAPS[egg.sourceMapId]?.name : '';
          return `<span data-node-key="egg:${escapeHtml(egg.uid)}">${escapeHtml(PET_COATS[egg.coatId]?.name || egg.coatId)}${eMap ? `（${escapeHtml(eMap)}探险）` : ''} · ${renderClock(egg.hatchAt, nowMs)}</span>`;
        }).join('')}
      </div>
    </div>
  `;
}

function renderPetsSubList(state, uiState, nowMs) {
  const pets = state.pets || [];
  const eggs = state.petEggs || [];
  const limits = getPetSlotLimits(state.level);
  const countBy = (st) => pets.filter((p) => p.status === st).length;

  const activePet = pets.find((p) => p.uid === uiState.selectedPetUid) || pets[0] || null;
  const renameVal = activePet ? (uiState.petRenameMap?.[activePet.uid] ?? activePet.name) : '';

  const emptyMsg = eggs.length > 0
    ? '孵化后，咪芽会自动出现在这里。'
    : '前往【商店→小宠】领养基础花色蛋（Lv.2 · 300金）。';

  const listHtml = pets.length === 0
    ? `<div class="cn-empty">${emptyMsg}</div>`
    : `<div class="cn-list">${pets.map((p) => {
        const coat = PET_COATS[p.coatId] || { name: p.coatId };
        const stg = PET_STAGES[p.stage] || PET_STAGES.sprout;
        const selected = activePet?.uid === p.uid;
        return `
          <div data-node-key="pet:${escapeHtml(p.uid)}" class="cn-row is-clickable cn-pet-sortable${selected ? ' is-selected' : ''}${p.sick ? ' is-danger' : ''}" data-act="select-pet" data-uid="${escapeHtml(p.uid)}" data-pet-drag-uid="${escapeHtml(p.uid)}">
            <div class="cn-row-head">
              <span class="cn-row-title">${escapeHtml(p.name)} · ${escapeHtml(coat.name)} <span class="cn-tag">${escapeHtml(stg.name)}</span></span>
              <span class="cn-tag ${p.sick ? 'cn-tag-danger' : (p.status === 'idle' ? '' : 'cn-tag-ok')}">${p.sick ? '生病待治' : escapeHtml(getPetStatusLabel(p))}</span>
            </div>
            ${renderPetStatBars(p)}
            ${p.task?.finishAt ? `<div class="cn-row-meta cn-num"><span>${p.status === 'studying' ? '毕业' : '归来'} ${renderClock(p.task.finishAt, nowMs)}</span></div>` : ''}
          </div>
        `;
      }).join('')}</div>`;

  let detailHtml = '';
  if (activePet) {
    const coat = PET_COATS[activePet.coatId] || { name: activePet.coatId };
    const stg = PET_STAGES[activePet.stage] || PET_STAGES.sprout;
    const pers = PET_PERSONALITIES[activePet.personality] || {};
    const talents = (activePet.talents || []).map((tId) => PET_TALENTS[tId]).filter(Boolean);
    const canTrain2nd = (activePet.stage === 'flower_tail' || activePet.stage === 'full_bloom') && (activePet.talents || []).length < 2 && canPetSwitchToTask(activePet);
    const availableTalents = Object.values(PET_TALENTS).filter((t) => !(activePet.talents || []).includes(t.id));
    const selectedSecondTalent = availableTalents.some((t) => t.id === uiState.petSecondTalentId)
      ? uiState.petSecondTalentId
      : (availableTalents[0]?.id || '');
    const hasMaster = Object.values(activePet.certs || {}).some((c) => c >= 4);
    const hasExpert = Object.keys(TOWN_JOBS).some((jId) => getPetJobHours(activePet, jId) >= 120);
    const memorialCost = hasMaster ? 5000 : 3000;
    const effects = getManorFurnitureEffects(state, nowMs);
    const secondTalentCost = Math.round(1500 * Math.max(0.5, 1 - (effects.talentSpeedBonus || 0)));
    const canAssignStation = !activePet.sick && activePet.stamina > 5
      && (activePet.status === 'station' || ((activePet.status === 'idle' || activePet.status === 'resting') && countBy('station') < limits.station));
    const canToggleRest = activePet.status === 'idle' || activePet.status === 'resting';
    const showMemorialBtn = (hasMaster || hasExpert) && !activePet.memorialBought;
    const infoKey = `pet_info:${activePet.uid}`;
    const infoOpen = Boolean(uiState.expanded?.[infoKey]);
    const traitsKey = `pet_traits:${activePet.uid}`;
    const traitsOpen = Boolean(uiState.expanded?.[traitsKey]);
    const manageKey = `pet_manage:${activePet.uid}`;
    const manageOpen = Boolean(uiState.expanded?.[manageKey]);
    const certInfo = buildPetCertSummary(activePet);

    const petPersKey = `pet_pers:${activePet.uid}`;
    const petPersOpen = Boolean(uiState.expanded?.[petPersKey]);
    const openTalents = talents.filter((t) => Boolean(uiState.expanded?.[`pet_talent:${activePet.uid}:${t.id}`]));
    detailHtml = `
      <div class="cn-sheet-head">
        <span>${escapeHtml(activePet.name)}</span>
        <small class="cn-num">${escapeHtml(coat.name)} · ${escapeHtml(stg.name)} · ${fmtDuration(activePet.careAgeMs || 0)}</small>
      </div>
      <div class="cn-pet-summary-tags">
        <span class="cn-tag ${activePet.sick ? 'cn-tag-danger' : (activePet.status === 'idle' ? '' : 'cn-tag-ok')}">${escapeHtml(getPetStatusLabel(activePet))}</span>
        <button type="button" class="cn-tag cn-tag-btn${petPersOpen ? ' cn-tag-rare' : ''}" data-act="toggle-expand" data-key="${escapeHtml(petPersKey)}" aria-expanded="${petPersOpen ? 'true' : 'false'}">${escapeHtml(pers.name || activePet.personality)}</button>
        ${talents.map((t) => {
          const tKey = `pet_talent:${activePet.uid}:${t.id}`;
          const tOpen = Boolean(uiState.expanded?.[tKey]);
          return `<button type="button" class="cn-tag cn-tag-btn${tOpen ? ' cn-tag-rare' : ''}" data-act="toggle-expand" data-key="${escapeHtml(tKey)}" aria-expanded="${tOpen ? 'true' : 'false'}">${escapeHtml(t.name)}</button>`;
        }).join('')}
        ${activePet.memorialBought ? '<span class="cn-tag cn-tag-ok">专属纪念</span>' : ''}
        ${coat.rare && coat.mapId && EXPEDITION_MAPS[coat.mapId] ? `<span class="cn-tag cn-tag-rare">来自「${escapeHtml(EXPEDITION_MAPS[coat.mapId].name)}」探险</span>` : ''}
      </div>
      ${petPersOpen ? `<div class="cn-muted">性格「${escapeHtml(pers.name || activePet.personality)}」：${escapeHtml(pers.desc || '无额外效果')}</div>` : ''}
      ${openTalents.map((t) => `<div class="cn-muted">天赋「${escapeHtml(t.name)}」：${escapeHtml(t.desc || '无额外效果')}</div>`).join('')}
      ${activePet.status === 'recovering' ? '<div class="cn-muted">休养最多恢复至 35% 体力，喂食可立刻结束休养。</div>' : ''}
      <div class="cn-actions-wrap">
        ${[
          ['feed', '喂食'],
          ['clean', '洗净'],
          ['play', '逗乐'],
        ].map(([careKey, careLabel]) => `
          <button type="button" class="cn-btn cn-btn-sm${uiState.petCareTab === careKey ? ' cn-btn-warn' : ''}" data-act="select-pet-care-tab" data-care="${careKey}">${careLabel}</button>
        `).join('')}
        ${activePet.sick ? (() => {
          const medAvail = getAvailableInventory(state, 'pet_medicine');
          return medAvail > 0
            ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="care-pet" data-uid="${escapeHtml(activePet.uid)}" data-care="heal">治病 (药 ${medAvail})</button>`
            : `<button type="button" class="cn-btn cn-btn-sm" disabled>治病 (缺药剂)</button>`;
        })() : ''}
      </div>
      ${['feed', 'clean', 'play'].includes(uiState.petCareTab) ? (() => {
        const cTab = uiState.petCareTab;
        const cLabel = cTab === 'feed' ? '喂食' : (cTab === 'clean' ? '洗浴' : '逗乐');
        const baseCost = PET_BASIC_CARE_COSTS[cTab] || 0;
        const canPay = baseCost > 0 && (state.gold || 0) >= baseCost;
        const baseFull = isPetCareFull(activePet, cTab);
        const basicTitle = baseCost > 0
          ? (canPay ? `基础${cLabel} (${baseCost}金)` : `免费${cLabel}（金币不足兜底）`)
          : `免费${cLabel}`;
        const basicBtn = baseFull
          ? '状态已满'
          : (baseCost > 0 ? (canPay ? `${cLabel} (${baseCost}金)` : `免费${cLabel}`) : `立即${cLabel}`);
        const basicDesc = cTab === 'feed'
          ? '体力 +25 · 心情 +10'
          : (cTab === 'clean' ? '洁净回满 (100)' : '心情回满 (100)');
        const props = Object.values(PET_CARE_ITEMS)
          .filter((it) => it.careAction === cTab && ((it.unlockLevel || 1) <= (state.level || 1) || getAvailableInventory(state, it.id) > 0))
          .sort((a, b) => ((a.unlockLevel || 1) - (b.unlockLevel || 1)) || (a.buyPrice - b.buyPrice));
        return `
          <div class="cn-row-expand">
            <div class="cn-list">
              <div class="cn-row">
                <div class="cn-row-head">
                  <span class="cn-row-title">${escapeHtml(basicTitle)}</span>
                  <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="care-pet" data-uid="${escapeHtml(activePet.uid)}" data-care="${cTab}"${baseFull ? ' disabled' : ''}>${escapeHtml(basicBtn)}</button>
                </div>
                <div class="cn-row-meta">${escapeHtml(basicDesc)}</div>
              </div>
              ${props.map((pr) => {
                const cnt = getAvailableInventory(state, pr.id);
                return `
                  <div data-node-key="pet-prop:${escapeHtml(pr.id)}" class="cn-row">
                    <div class="cn-row-head">
                      <span class="cn-row-title">${escapeHtml(pr.name)} <span class="cn-tag cn-num">存 ${cnt}</span></span>
                      ${cnt > 0
                        ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="care-pet" data-uid="${escapeHtml(activePet.uid)}" data-care="${cTab}" data-item-id="${escapeHtml(pr.id)}">使用</button>`
                        : `<button type="button" class="cn-btn cn-btn-sm" data-act="switch-tab" data-tab="shop" data-shop-cat="pet" data-shop-item="${escapeHtml(pr.id)}" data-return-key="pet-prop:${escapeHtml(pr.id)}">去买 (${pr.buyPrice}金)</button>`}
                    </div>
                    <div class="cn-row-meta">${escapeHtml(pr.desc)}</div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
      })() : ''}
      <div class="cn-card-title">驻场${activePet.stationRole?.area && getActiveStationPets(state, activePet.stationRole.area).includes(activePet)
        ? ` <span class="cn-tag">驻守+${getStationSpeedBonusPct(state, activePet.stationRole.area)}%</span>` : ''}</div>
      ${!canAssignStation && activePet.status === 'idle' ? `<div class="cn-muted">${activePet.sick ? '治病后才能驻场' : activePet.stamina <= 5 ? '先喂食再驻场' : '驻场名额已满'}</div>` : ''}
      <div class="cn-chips cn-chip-grid-6">
        ${[
          ['', '在家'],
          ['farm', '菜园'],
          ['ranch', '牧场'],
          ['pond', '鱼塘'],
          ['processing', '加工'],
          ['kitchen', '灶台'],
        ].map(([area, lbl]) => {
          const isCur = (activePet.status === 'station' && activePet.stationRole?.area === area) || (!area && activePet.status === 'idle');
          return `<button type="button" class="cn-chip${isCur ? ' is-active' : ''}" data-act="assign-station" data-uid="${escapeHtml(activePet.uid)}" data-area="${area}"${(area ? canAssignStation : (activePet.status === 'station' || activePet.status === 'resting')) ? '' : ' disabled'}>${lbl}</button>`;
        }).join('')}
      </div>
      <div class="cn-pet-cert-line">
        <span class="cn-pet-cert-label">证书</span>
        ${certInfo.shortBadges.length > 0
          ? certInfo.shortBadges.map((b) => `<span class="cn-tag cn-num">${escapeHtml(b)}</span>`).join('')
          : '<span class="cn-muted">暂未考证</span>'}
      </div>
      <div class="cn-seg-tabs cn-pet-detail-tabs">
        <button type="button" class="cn-subtab${infoOpen ? ' is-active' : ''}" data-act="toggle-expand" data-key="${escapeHtml(infoKey)}" aria-expanded="${infoOpen ? 'true' : 'false'}">学院证书</button>
        <button type="button" class="cn-subtab${traitsOpen ? ' is-active' : (canTrain2nd ? ' has-alert' : '')}" data-act="toggle-expand" data-key="${escapeHtml(traitsKey)}" aria-expanded="${traitsOpen ? 'true' : 'false'}">${canTrain2nd ? '天赋性格·新' : '天赋性格'}</button>
        <button type="button" class="cn-subtab${manageOpen ? ' is-active' : (showMemorialBtn ? ' has-alert' : '')}" data-act="toggle-expand" data-key="${escapeHtml(manageKey)}" aria-expanded="${manageOpen ? 'true' : 'false'}">${showMemorialBtn ? '改名·纪念' : '改名休眠'}</button>
      </div>
      ${infoOpen ? renderPetCertsDrawer(activePet, uiState, certInfo) : ''}
      ${traitsOpen ? (() => {
        const canEditTraits = ['idle', 'station', 'resting', 'recovering'].includes(activePet.status);
        const petEditOpen = uiState.petEditUid === activePet.uid ? uiState.petEditMode : '';
        const talentBook = PET_TRAINING_ITEMS.talent_manual;
        const persBook = PET_TRAINING_ITEMS.personality_manual;
        const talentBookAvail = getAvailableInventory(state, talentBook.id);
        const persBookAvail = getAvailableInventory(state, persBook.id);
        const slotIdx = Math.min(Math.max(0, talents.length - 1), Math.max(0, Number(uiState.petRerollSlot) || 0));
        const targetTalent = talents[slotIdx] || null;
        const availablePersonalities = Object.values(PET_PERSONALITIES).filter((p) => p.id !== activePet.personality);
        return `
        <div class="cn-row-expand">
          <div class="cn-kv-list">
            <div class="cn-kv"><span class="cn-kv-k">性格</span><span class="cn-kv-v">${escapeHtml(pers.name || activePet.personality)}${pers.desc ? ` · ${escapeHtml(pers.desc)}` : ''}</span></div>
            <div class="cn-kv"><span class="cn-kv-k">天赋</span><span class="cn-kv-v">${talents.length > 0 ? talents.map((t) => `${escapeHtml(t.name)}（${escapeHtml(t.desc)}）`).join('；') : '无'}</span></div>
          </div>
          <div class="cn-actions-wrap">
            ${talents.length > 0 ? `<button type="button" class="cn-btn cn-btn-sm${petEditOpen === 'talent' ? ' cn-btn-warn' : ''}" data-act="toggle-pet-edit" data-uid="${escapeHtml(activePet.uid)}" data-mode="talent"${canEditTraits ? '' : ' disabled'}>改天赋</button>` : ''}
            <button type="button" class="cn-btn cn-btn-sm${petEditOpen === 'personality' ? ' cn-btn-warn' : ''}" data-act="toggle-pet-edit" data-uid="${escapeHtml(activePet.uid)}" data-mode="personality"${canEditTraits ? '' : ' disabled'}>改性格</button>
            ${canTrain2nd ? `<button type="button" class="cn-btn cn-btn-sm${petEditOpen === 'second_talent' ? ' cn-btn-warn' : ' cn-btn-primary'}" data-act="toggle-pet-edit" data-uid="${escapeHtml(activePet.uid)}" data-mode="second_talent">第二天赋</button>` : ''}
          </div>
          ${petEditOpen === 'talent' && targetTalent ? (() => {
            const directOpen = Boolean(uiState.petEditDirectOpen);
            const tPick = renderCategorizedTalentPicker(activePet, availableTalents, uiState.petPickTalentId, uiState.petTalentBranch, 'select-pet-pick-talent');
            const canBuyDirect = canEditTraits && (talentBookAvail > 0 || (state.gold || 0) >= talentBook.buyPrice);
            return `
            <div class="cn-row-expand">
              ${talents.length > 1 ? `
                <div class="cn-chips cn-chip-grid-2">
                  ${talents.map((t, idx) => `<button type="button" class="cn-chip${slotIdx === idx ? ' is-active' : ''}" data-act="select-reroll-slot" data-slot="${idx}">换「${escapeHtml(t.name)}」</button>`).join('')}
                </div>
              ` : ''}
              <div class="cn-muted">随机重抽「${escapeHtml(targetTalent.name)}」花费 ${fmtNum(PET_TALENT_REROLL_COST)} 金（可能抽到相同项，保留等级和证书）。</div>
              <div class="cn-actions cn-actions-1">
                <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="reroll-pet-talent" data-uid="${escapeHtml(activePet.uid)}" data-slot="${slotIdx}"${(canEditTraits && (state.gold || 0) >= PET_TALENT_REROLL_COST) ? '' : ' disabled'}>随机重抽天赋 (${fmtNum(PET_TALENT_REROLL_COST)}金)</button>
              </div>
              <button type="button" class="cn-collapse-row" data-act="toggle-pet-edit-direct">
                <span>定向指定天赋 · ${talentBookAvail > 0 ? `存书 ${talentBookAvail} 本` : `${fmtNum(talentBook.buyPrice)} 金直购`}</span>
                <span>${directOpen ? '收起' : '展开'}</span>
              </button>
              ${directOpen && tPick.picked ? `
                <div class="cn-row-expand">
                  ${tPick.html}
                  <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="set-pet-talent" data-uid="${escapeHtml(activePet.uid)}" data-slot="${slotIdx}" data-talent-id="${escapeHtml(tPick.picked.id)}"${canBuyDirect ? '' : ' disabled'}>${talentBookAvail > 0 ? `用存书指定 → ${escapeHtml(tPick.picked.name)}` : `花 ${fmtNum(talentBook.buyPrice)} 金指定 → ${escapeHtml(tPick.picked.name)}`}</button>
                </div>
              ` : ''}
            </div>
            `;
          })() : ''}
          ${petEditOpen === 'personality' ? (() => {
            const directOpen = Boolean(uiState.petEditDirectOpen);
            const pPick = renderCategorizedPersonalityPicker(activePet, availablePersonalities, uiState.petPickPersonalityId, uiState.petPersGroup);
            const canBuyDirect = canEditTraits && (persBookAvail > 0 || (state.gold || 0) >= persBook.buyPrice);
            return `
            <div class="cn-row-expand">
              <div class="cn-muted">当前「${escapeHtml(pers.name || activePet.personality)}」· 随机重抽花费 ${fmtNum(PET_PERSONALITY_REROLL_COST)} 金（可能抽到相同性格）。</div>
              <div class="cn-actions cn-actions-1">
                <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="reroll-pet-personality" data-uid="${escapeHtml(activePet.uid)}"${(canEditTraits && (state.gold || 0) >= PET_PERSONALITY_REROLL_COST) ? '' : ' disabled'}>随机重抽性格 (${fmtNum(PET_PERSONALITY_REROLL_COST)}金)</button>
              </div>
              <button type="button" class="cn-collapse-row" data-act="toggle-pet-edit-direct">
                <span>定向指定性格 · ${persBookAvail > 0 ? `存书 ${persBookAvail} 本` : `${fmtNum(persBook.buyPrice)} 金直购`}</span>
                <span>${directOpen ? '收起' : '展开'}</span>
              </button>
              ${directOpen && pPick.picked ? `
                <div class="cn-row-expand">
                  ${pPick.html}
                  <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="set-pet-personality" data-uid="${escapeHtml(activePet.uid)}" data-personality-id="${escapeHtml(pPick.picked.id)}"${canBuyDirect ? '' : ' disabled'}>${persBookAvail > 0 ? `用存书指定 → ${escapeHtml(pPick.picked.name)}` : `花 ${fmtNum(persBook.buyPrice)} 金指定 → ${escapeHtml(pPick.picked.name)}`}</button>
                </div>
              ` : ''}
            </div>
            `;
          })() : ''}
          ${petEditOpen === 'second_talent' && canTrain2nd ? (() => {
            const sPick = renderCategorizedTalentPicker(activePet, availableTalents, selectedSecondTalent, uiState.petTalentBranch, 'select-pet-second-talent');
            return `
            <div class="cn-row-expand">
              <div class="cn-muted">按分类挑选第二天赋，点按即可查看具体生效说明：</div>
              ${sPick.html}
              <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="train-second-talent" data-uid="${escapeHtml(activePet.uid)}"${(state.gold < secondTalentCost || !sPick.picked) ? ' disabled' : ''}>进修第二天赋 · ${escapeHtml(sPick.picked?.name || '')} (${fmtNum(secondTalentCost)}金)</button>
            </div>
            `;
          })() : ''}
        </div>
        `;
      })() : ''}
      ${manageOpen ? `
        <div class="cn-row-expand">
          <div class="cn-kv">
            <input type="text" class="cn-input" maxlength="14" value="${escapeHtml(renameVal)}" data-input="pet-rename" data-uid="${escapeHtml(activePet.uid)}" data-field-key="pet-rename:${escapeHtml(activePet.uid)}" placeholder="输入新名字" />
            <button type="button" class="cn-btn cn-btn-sm" data-act="rename-pet" data-uid="${escapeHtml(activePet.uid)}">改名</button>
          </div>
          <div class="${showMemorialBtn ? 'cn-actions' : 'cn-actions cn-actions-1'}">
            <button type="button" class="cn-btn cn-btn-sm" data-act="toggle-pet-rest" data-uid="${escapeHtml(activePet.uid)}" data-resting="${activePet.status === 'resting' ? '0' : '1'}"${canToggleRest ? '' : ' disabled'}>${activePet.status === 'resting' ? '唤回庭院' : '暂存休眠（冻结消耗）'}</button>
            ${showMemorialBtn
              ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="buy-pet-memorial" data-uid="${escapeHtml(activePet.uid)}"${state.gold < memorialCost ? ' disabled' : ''}>定制纪念 (${fmtNum(memorialCost)}金)</button>`
              : ''}
          </div>
          ${activePet.stage === 'sprout' ? '<div class="cn-muted">幼芽期可考证、驻场或结伴探险；满 24h 长大后可打工与单宠探险。</div>' : ''}
        </div>
      ` : ''}
    `;
  }

  const guideOpen = uiState.expanded?.pet_guide !== undefined ? Boolean(uiState.expanded.pet_guide) : !uiState.petGuideSeen;
  const hasPawBasin = Boolean(state.furniture?.paw_basin?.built);
  const hasDutyBed = Boolean(state.furniture?.duty_bed?.built);

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        ${renderHatchingEggCard(state, nowMs)}
        <button type="button" class="cn-collapse-row" data-act="toggle-expand" data-key="pet_guide">
          <span>小宠新手教程</span>
          <span>${guideOpen ? '收起' : '展开'}</span>
        </button>
        ${guideOpen ? `
          <div class="cn-sheet">
            <div class="cn-muted">
              1. <b>学院上学（不限阶段）</b>：考 1~4 级证，解锁自动浇水、收菜、清塘、端菜。<br>
              2. <b>驻场</b>：派去各区可提供 +4%~15% 基础提速（证书与成长越高越快），考对应证还解锁自动干活。<br>
              3. <b>打工/探险</b>：照料满 24h 进卷尾期解锁（幼芽可随大宠探险）。<br>
              4. <b>休眠</b>：闲置宠可冻结消耗，随时唤回。
            </div>
          </div>
        ` : ''}
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span class="cn-head-with-help">咪芽名单 (${pets.length} 只) <button type="button" class="cn-help-btn" data-act="open-guide" data-guide="pets" aria-label="小宠玩法说明">?</button></span>
            <small class="cn-num">驻场${countBy('station')}/${limits.station} · 打工${countBy('working')}/${limits.job} · 探险${(state.expeditions?.active || []).length}/${limits.expeditionTeams}</small>
          </div>
          ${pets.length >= 2 ? '<div class="cn-pet-sort-hint">长按小宠卡片可上下拖动调整顺序</div>' : ''}
          ${(hasPawBasin || hasDutyBed) ? `
            <div class="cn-quick-strip">
              <span class="cn-strip-label">快捷照料</span>
              <div class="cn-strip-btns">
                ${hasPawBasin ? `<button type="button" class="cn-mini-btn" data-act="care-all-pets"${pets.length === 0 ? ' disabled' : ''} title="跳过休养中咪芽，不含治病">一键喂洗</button>` : ''}
                ${hasDutyBed ? `<button type="button" class="cn-mini-btn" data-act="restore-last-assignments"${pets.length === 0 ? ' disabled' : ''}>续派岗位</button>` : ''}
              </div>
            </div>
          ` : ''}
          ${listHtml}
        </div>
      </div>
      ${detailHtml ? `<div class="cn-col-right">
        <div class="cn-sheet">${detailHtml}</div>
      </div>` : ''}
    </div>
  `;
}

function renderPetsSubAcademy(state, uiState, nowMs) {
  const pets = state.pets || [];
  const activePet = pets.find((p) => p.uid === uiState.selectedPetUid) || pets[0] || null;
  const effects = getManorFurnitureEffects(state, nowMs);

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span class="cn-head-with-help">选择学员 <button type="button" class="cn-help-btn" data-act="open-guide" data-guide="pets" aria-label="学院玩法说明">?</button></span>
            ${effects.tuitionDiscount ? `<small class="cn-num">学费减 ${Math.round(effects.tuitionDiscount * 100)}%</small>` : ''}
          </div>
          ${pets.length === 0 ? '<div class="cn-empty">暂无已孵化咪芽。</div>' : `
            <div class="cn-list">
              ${pets.map((p) => `
                <div data-node-key="academy:${escapeHtml(p.uid)}" class="cn-row is-clickable${activePet?.uid === p.uid ? ' is-selected' : ''}" data-act="select-pet" data-uid="${escapeHtml(p.uid)}">
                  <div class="cn-row-head">
                    <span class="cn-row-title">${escapeHtml(p.name)} <span class="cn-tag">${escapeHtml(PET_STAGES[p.stage]?.name || '')}</span></span>
                    <span class="cn-row-right cn-num">${p.status === 'studying' ? `毕业 ${renderClock(p.task?.finishAt, nowMs)}` : escapeHtml(getPetStatusLabel(p))}</span>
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
            <span>4系下一阶课程</span>
            <small>${activePet ? escapeHtml(activePet.name) : '未选择'}</small>
          </div>
          <button type="button" class="cn-collapse-row" data-act="toggle-expand" data-key="academy_certs">4系 1~4 级全证书表<span>${uiState.expanded.academy_certs ? '收起' : '展开'}</span></button>
          ${uiState.expanded.academy_certs ? renderCertificateTable(activePet?.certs || {}) : ''}
          ${!activePet ? '<div class="cn-empty">先孵化一只咪芽再来报名。</div>' : `
            ${activePet.status === 'station' || activePet.status === 'resting' ? `<div class="cn-muted">当前「${escapeHtml(getPetStatusLabel(activePet))}」，直接报名会自动撤离原状态并开始学习。</div>` : ''}
            <div class="cn-list">
              ${Object.values(ACADEMY_BRANCHES).map((br) => {
                const curTier = activePet.certs?.[br.id] || 0;
                const courses = ACADEMY_COURSES[br.id] || [];
                const nextCourse = courses.find((c) => c.tier === curTier + 1) || null;
                const unlockedList = getUnlockedBranchAbilities(br.id, curTier);
                const unlockedLine = unlockedList.length > 0
                  ? `<div class="cn-row-meta">已掌握：${escapeHtml(unlockedList.join(' · '))}</div>`
                  : '';
                if (!nextCourse) {
                  return `
                    <div data-node-key="branch:${escapeHtml(br.id)}" class="cn-row is-ready">
                      <div class="cn-row-head">
                        <span class="cn-row-title">${escapeHtml(br.name)}</span>
                        <span class="cn-tag cn-tag-ok">大师满级 (4/4)</span>
                      </div>
                      ${unlockedLine}
                    </div>
                  `;
                }
                const tCfg = ACADEMY_TIERS[nextCourse.tier - 1];
                const cost = Math.round(tCfg.cost * (1 - effects.tuitionDiscount));
                const actualHours = tCfg.hours / (1 + effects.studySpeedBonus + (activePet.talents.includes('sharp_memory') ? 0.10 : 0) + (activePet.personality === 'curious' ? 0.08 : 0));
                const canEnroll = canPetSwitchToTask(activePet) && !activePet.sick && state.gold >= cost;
                return `
                  <div data-node-key="branch:${escapeHtml(br.id)}" class="cn-row">
                    <div class="cn-row-head">
                      <span class="cn-row-title">${escapeHtml(nextCourse.name)}</span>
                      <span class="cn-row-right cn-num">${fmtNum(cost)} 金</span>
                    </div>
                    ${unlockedLine}
                    <div class="cn-row-meta">下阶解锁：${escapeHtml(nextCourse.ability)} · ${escapeHtml(fmtDuration(actualHours * HOUR_MS))}</div>
                    <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="start-academy" data-uid="${escapeHtml(activePet.uid)}" data-branch="${br.id}" data-tier="${nextCourse.tier}"${canEnroll ? '' : ' disabled'}>报名 ${nextCourse.tier} 级</button>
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

function renderPetsSubJobs(state, uiState, nowMs) {
  const pets = state.pets || [];
  const activePet = pets.find((p) => p.uid === uiState.selectedPetUid) || pets[0] || null;
  const hours = [2, 6, 12].includes(Number(uiState.jobHours)) ? Number(uiState.jobHours) : 2;
  const limits = getPetSlotLimits(state.level);
  const workingCount = pets.filter((p) => p.status === 'working').length;
  const minStam = getPetDispatchMinStamina(activePet);
  const blocked = !activePet ? '先孵化咪芽再来打工' : activePet.sick ? '先在名单里治病'
    : !canPetSwitchToTask(activePet) ? `当前「${getPetStatusLabel(activePet)}」暂不可派遣` : activePet.stage === 'sprout' ? '成长满 24h 可打工'
    : activePet.stamina < minStam ? `体力至少 ${minStam}，请先喂食` : workingCount >= limits.job ? '打工名额已满' : '';

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span class="cn-head-with-help">选择派遣咪芽 <button type="button" class="cn-help-btn" data-act="open-guide" data-guide="pets" aria-label="打工玩法说明">?</button></span>
            <small class="cn-num">岗位 ${workingCount}/${limits.job}</small>
          </div>
          <div class="cn-chips">
            ${[2, 6, 12].map((h) => `
              <button type="button" class="cn-chip${hours === h ? ' is-active' : ''}" data-act="set-job-hours" data-hours="${h}">${formatHoursShort(h)} 班次</button>
            `).join('')}
          </div>
          ${pets.length === 0 ? '<div class="cn-empty">暂无已孵化咪芽。</div>' : `
            <div class="cn-list">
              ${pets.map((p) => `
                <div data-node-key="jobs:${escapeHtml(p.uid)}" class="cn-row is-clickable${activePet?.uid === p.uid ? ' is-selected' : ''}" data-act="select-pet" data-uid="${escapeHtml(p.uid)}">
                  <div class="cn-row-head">
                    <span class="cn-row-title">${escapeHtml(p.name)}</span>
                    <span class="cn-row-right cn-num">${p.status === 'working' ? `归来 ${renderClock(p.task?.finishAt, nowMs)}` : escapeHtml(getPetStatusLabel(p))}</span>
                  </div>
                  <div class="cn-row-meta cn-num">体力 ${Math.round(p.stamina)}/${p.maxStamina}${p.stage === 'sprout' ? ' · 幼芽(满 24h 可打工)' : ''}</div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
      <div class="cn-col-right">
        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span>镇上打工</span>
            <small>${activePet ? escapeHtml(activePet.name) : '未选择'}</small>
          </div>
          <div class="cn-list">
            ${blocked ? `<div class="cn-empty">${blocked}</div>` : (activePet && (activePet.status === 'station' || activePet.status === 'resting') ? `<div class="cn-muted">当前「${escapeHtml(getPetStatusLabel(activePet))}」，直接派遣会自动撤离原状态并出发打工。</div>` : '')}
            ${Object.values(TOWN_JOBS).filter((job) => !blocked || getPetJobHours(activePet, job.id) > 0).map((job) => {
              const profHours = activePet ? getPetJobHours(activePet, job.id) : 0;
              const profTier = getJobProficiencyTier(profHours);
              const wageRes = activePet ? computeJobWage(state, activePet, job.id, hours) : { ok: false, reason: '请先选择咪芽' };
              const canSend = Boolean(activePet && activePet.stage !== 'sprout' && canPetSwitchToTask(activePet) && !activePet.sick && activePet.stamina >= minStam && workingCount < limits.job && wageRes.ok);
              const perkName = job.perkItemId ? (ITEMS[job.perkItemId]?.name || job.perkItemId) : '';
              const perkQty = wageRes.ok ? (wageRes.perkQty || 0) : ((Number(job.perkQty?.[hours]) || 0) + (activePet?.personality === 'warmhearted' ? 1 : 0));
              const bonusBits = [];
              if (wageRes.ok) {
                if (wageRes.persBonus > 0) bonusBits.push(`热心+${Math.round(wageRes.persBonus * 100)}%`);
                if (wageRes.talentBonus > 0) bonusBits.push(`对口天赋+${Math.round(wageRes.talentBonus * 100)}%`);
                if (wageRes.profBonus > 0) bonusBits.push(`${profTier.name}+${Math.round(wageRes.profBonus * 100)}%`);
              }
              return `
                <div data-node-key="job:${escapeHtml(job.id)}" class="cn-row${canSend ? ' is-ready' : ''}">
                  <div class="cn-row-head">
                    <span class="cn-row-title">${escapeHtml(job.name)} <span class="cn-tag">${escapeHtml(profTier.name)} (${fmtDuration(profHours * HOUR_MS)})</span></span>
                    <span class="cn-row-right cn-num">${wageRes.ok ? `${fmtNum(wageRes.wage)} 金` : `基础 ${fmtNum(job.pay[hours])} 金`}</span>
                  </div>
                  <div class="cn-row-meta">${perkName && perkQty > 0 ? `带回：${escapeHtml(perkName)} ×${perkQty}` : ''}${bonusBits.length ? `${perkName && perkQty > 0 ? ' · ' : ''}${escapeHtml(bonusBits.join(' '))}` : ''}${!wageRes.ok ? `${perkName && perkQty > 0 ? ' · ' : ''}${escapeHtml(wageRes.reason || '')}` : ''}</div>
                  ${blocked ? '' : `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="start-pet-job" data-uid="${escapeHtml(activePet?.uid || '')}" data-job-id="${job.id}"${canSend ? '' : ' disabled'}>派遣 <span class="cn-action-note">${formatHoursShort(hours)}</span></button>`}
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderFullExpeditionNotice(active, limit, level, nowMs) {
  const earliest = Math.min(...active.map((team) => team.endAt));
  let upgrade = '';
  for (let lv = level + 1; lv <= LEVEL_XP_THRESHOLDS.length; lv++) {
    const teams = getPetSlotLimits(lv).expeditionTeams;
    if (teams > limit) {
      upgrade = ` · Lv.${lv} 可同时派 ${teams} 队`;
      break;
    }
  }
  return `<div class="cn-care-desc is-danger" role="status">探险队已满（${active.length}/${limit}）${upgrade}<br>最早归队 ${renderClock(earliest, nowMs)}</div>`;
}

function renderPetsSubExpedition(state, uiState, nowMs) {
  const lv = state.level || 1;
  const allMaps = Object.values(EXPEDITION_MAPS);
  const unlockedMaps = allMaps.filter((m) => state.expeditions?.maps?.[m.id]?.unlocked);
  const activeExps = state.expeditions?.active || [];
  if (lv < 3 && unlockedMaps.length === 0 && activeExps.length === 0) {
    return `
      <div class="cn-empty-hero">
        <div class="cn-empty-hero-title">探险将在庄园 Lv.3 自动开放</div>
        <div class="cn-empty-hero-desc">首发地图「浅溪小径」（Lv.3）可带回珍稀种苗、限定家具图纸、宴席残页与隐藏花色咪芽蛋。</div>
        <div class="cn-actions cn-actions-1">
          <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="switch-tab" data-tab="farm">回到菜园升级</button>
        </div>
      </div>
    `;
  }
  const previewMaps = allMaps.filter((m) => !state.expeditions?.maps?.[m.id]?.unlocked && m.unlockLevel <= lv + 2);
  const visibleMaps = unlockedMaps.length > 0 ? unlockedMaps : previewMaps.slice(0, 1);

  const selectedMapId = EXPEDITION_MAPS[uiState.expMapId] && (unlockedMaps.some((m) => m.id === uiState.expMapId) || previewMaps.some((m) => m.id === uiState.expMapId))
    ? uiState.expMapId
    : (visibleMaps[0]?.id || allMaps[0].id);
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

  const limits = getPetSlotLimits(lv);
  const teamsFull = activeExps.length >= limits.expeditionTeams;
  const fullNotice = teamsFull ? renderFullExpeditionNotice(activeExps, limits.expeditionTeams, lv, nowMs) : '';
  const busyEqUids = new Set();
  for (const actExp of activeExps) {
    for (const u of actExp.equipmentUids || []) busyEqUids.add(u);
  }

  const chosenPets = [...new Set(uiState.expPetIds || [])]
    .filter((id) => {
      const p = (state.pets || []).find((x) => x.uid === id);
      return p && canPetSwitchToTask(p) && !p.sick && (p.stamina ?? 0) >= getPetDispatchMinStamina(p);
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
  const rationAvail = getAvailableInventory(state, 'ration');
  const useRecommended = state.furniture?.bento_box?.built && !uiState.expAdvancedOpen;
  const preview = useRecommended ? recPreview : advPreview;

  const recentLogs = state.expeditions?.recentLogs || [];
  const latestLog = recentLogs[0] && typeof recentLogs[0] === 'object' ? recentLogs[0] : null;
  const latestSm = latestLog?.summary && typeof latestLog.summary === 'object' ? latestLog.summary : null;
  const latestRewards = latestSm ? summarizeExpeditionRewards(latestSm, { isHistorical: true }) : null;
  const latestKey = latestSm ? `explog_latest:${latestSm.mapId}:${latestSm.tripNo ?? latestSm.runNumber}:${latestSm.startMs}` : '';
  const latestOpen = Boolean(latestKey && uiState.expanded?.[latestKey]);
  const mapShards = Object.values(SHARDS).filter((s) => s.mapId === selectedMapId);
  const shardMilestoneLabel = [...new Set(mapShards.map((s) => `${Number(s.milestone) || 75}%`))].join('/');
  const collectedShards = state.expeditions?.permanentDiscoveries?.shards || [];
  const ownedBps = state.expeditions?.permanentDiscoveries?.blueprints || [];

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        ${activeExps.length > 0 ? `
          <div class="cn-sheet">
            <div class="cn-sheet-head"><span>在途探险队</span><small class="cn-num">${activeExps.length}/${limits.expeditionTeams}</small></div>
            <div class="cn-list">
              ${activeExps.map((e) => {
                const m = EXPEDITION_MAPS[e.mapId];
                const names = (e.petIds || []).map((id) => state.pets.find((p) => p.uid === id)?.name || id).join('、');
                return `
                  <div data-node-key="expedition:${escapeHtml(e.uid)}" class="cn-row">
                    <div class="cn-row-head">
                      <span class="cn-row-title">${escapeHtml(m?.name || e.mapId)}</span>
                      <span class="cn-row-right cn-num">归来 ${renderClock(e.endAt, nowMs)}</span>
                    </div>
                    <div class="cn-row-meta">${escapeHtml(names)} · ${escapeHtml(EXPEDITION_GOALS[e.goal]?.name || e.goal)}</div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        ` : ''}

        ${latestSm && latestRewards ? `
          <div class="cn-sheet" data-node-key="exp-latest">
            <div class="cn-sheet-head">
              <span>最近探险归来 · ${escapeHtml(latestSm.mapName || '')} #${Number(latestSm.runNumber) || 1}</span>
              <small class="cn-num">${Number(latestSm.explorationBefore) || 0}%→${Number(latestSm.explorationAfter) || 0}%</small>
            </div>
            <div class="cn-row">
              <div class="cn-row-head is-clickable" data-act="toggle-expand" data-key="${escapeHtml(latestKey)}">
                <span class="cn-row-title">${escapeHtml(Array.isArray(latestSm.petNames) ? latestSm.petNames.join('、') : '')}${latestSm.timeRangeLabel ? ` · ${escapeHtml(latestSm.timeRangeLabel)}` : ''}</span>
                <span class="cn-row-right">${latestOpen ? '收起经过' : '经过'}</span>
              </div>
              ${latestRewards.specials.length > 0 ? `
                <div class="cn-row-meta">
                  ${latestRewards.specials.map((sp) => `<span class="cn-tag cn-tag-rare">${escapeHtml(sp)}</span>`).join(' ')}
                </div>
              ` : ''}
              <div class="cn-row-meta">
                <span>${latestRewards.lootItems.length > 0
                  ? `获得：${escapeHtml(latestRewards.lootItems.join('、'))}`
                  : (latestRewards.specials.length > 0 ? '本次额外拾得如上稀有发现' : '本次未拾得额外物品')}</span>
              </div>
              ${latestOpen ? `
                <div class="cn-log-list">
                  ${(Array.isArray(latestLog.logEntries) ? latestLog.logEntries : []).map((le) => {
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
          </div>
        ` : ''}

        <div class="cn-sheet">
          <div class="cn-sheet-head">
            <span class="cn-head-with-help">选择探险路线 <button type="button" class="cn-help-btn" data-act="open-guide" data-guide="pets" aria-label="探险与小宠说明">?</button></span>
            <small class="cn-num">队列 ${activeExps.length}/${limits.expeditionTeams}</small>
          </div>
          ${unlockedMaps.length === 0 ? '<div class="cn-muted">首个探险地图「浅溪小径」在庄园 Lv.3 开放。</div>' : `
            <div class="cn-list">
              ${unlockedMaps.map((m) => {
                const ms = state.expeditions?.maps?.[m.id] || { unlocked: false, exploration: 0 };
                return `
                  <div data-node-key="map:${escapeHtml(m.id)}" class="cn-row is-clickable${m.id === selectedMapId ? ' is-selected' : ''}" data-act="select-exp-map" data-map-id="${m.id}">
                    <div class="cn-row-head">
                      <span class="cn-row-title">${escapeHtml(m.name)} <span class="cn-tag cn-num">${formatHoursShort(m.hours)}</span></span>
                      <span class="cn-row-right cn-num">探索 ${clampPct(ms.exploration)}%</span>
                    </div>
                    <div class="cn-progress"><div class="cn-progress-bar" style="width:${clampPct(ms.exploration)}%"></div></div>
                  </div>
                `;
              }).join('')}
            </div>
          `}

          ${previewMaps.length > 0 ? `
            <button type="button" class="cn-collapse-row" data-act="toggle-map-preview">
              <span>Lv.${lv + 1}~${lv + 2} 地图预告 (${previewMaps.length} 张 · 全图看图鉴)</span>
              <span>${uiState.mapPreviewOpen || unlockedMaps.length === 0 ? '收起' : '展开'}</span>
            </button>
            ${(uiState.mapPreviewOpen || unlockedMaps.length === 0) ? `
              <div class="cn-list">
                ${previewMaps.map((m) => `
                  <div data-node-key="map:${escapeHtml(m.id)}" class="cn-row is-clickable is-locked${m.id === selectedMapId ? ' is-selected' : ''}" data-act="select-exp-map" data-map-id="${m.id}">
                    <div class="cn-row-head">
                      <span class="cn-row-title">${escapeHtml(m.name)} <span class="cn-tag cn-num">${formatHoursShort(m.hours)} · Lv.${m.unlockLevel}</span></span>
                      <span class="cn-tag">未解锁</span>
                    </div>
                  </div>
                `).join('')}
              </div>
            ` : ''}
          ` : ''}

          ${!mapState.unlocked ? `
            <div class="cn-muted">「${escapeHtml(mapDef.name)}」需庄园 Lv.${mapDef.unlockLevel} 解锁后方可出发，可先预览产出手册。</div>
          ` : `
            <div class="cn-chips">
              ${Object.values(EXPEDITION_GOALS).map((g) => `
                <button type="button" class="cn-chip${goalId === g.id ? ' is-active' : ''}" data-act="set-exp-goal" data-goal="${g.id}">${escapeHtml(g.name)}</button>
              `).join('')}
            </div>
            <div data-node-key="exp-team" class="cn-kv-list">
              ${useRecommended ? `<div class="cn-kv"><span class="cn-kv-k">推荐队伍</span><span class="cn-kv-v">${rec.petIds.map((id) => escapeHtml(state.pets.find((p) => p.uid === id)?.name || id)).join('、') || '无可用咪芽'}</span></div>` : ''}
              <div class="cn-kv"><span class="cn-kv-k">可用干粮${teamsFull ? '' : ' / 返回'}</span><span class="cn-kv-v cn-num">${rationAvail}${preview.rationNeeded ? ` / 需 ${preview.rationNeeded}` : ''}${teamsFull ? '' : ` · ${renderClock(nowMs + mapDef.hours * HOUR_MS, nowMs)}`}</span></div>
            </div>

            ${preview.rationNeeded > rationAvail ? '<button type="button" class="cn-btn cn-btn-sm" data-act="switch-tab" data-tab="shop" data-shop-cat="feed" data-shop-item="ration" data-return-key="exp-team">补充探险干粮</button>' : ''}
            ${state.furniture?.bento_box?.built ? `
              <button type="button" class="cn-collapse-row" data-act="toggle-exp-advanced">
                <span>自定义队伍、补给与装备</span>
                <span>${uiState.expAdvancedOpen ? '收起' : '展开'}</span>
              </button>
            ` : ''}

            ${!useRecommended ? `
              <div class="cn-row-expand">
                <div class="cn-chips">
                  ${Object.values(EXPEDITION_STRATEGIES).map((s) => `
                    <button type="button" class="cn-chip${strategyId === s.id ? ' is-active' : ''}" data-act="set-exp-strategy" data-strategy="${s.id}">${escapeHtml(s.name)}</button>
                  `).join('')}
                </div>
                <div class="cn-kv-k">出战咪芽 (${chosenPets.length}/3)</div>
                <div class="cn-chips">
                  ${(state.pets || []).map((p) => {
                    const picked = chosenPets.includes(p.uid);
                    const eligible = picked || (chosenPets.length < 3 && isPetEligibleForExpedition(p, selectedMapId, hasAdult));
                    const statusSuffix = p.status === 'station' ? '·驻' : (p.status === 'resting' ? '·休' : '');
                    return `<button data-node-key="team:${escapeHtml(p.uid)}" type="button" class="cn-chip${picked ? ' is-active' : ''}" data-act="toggle-exp-pet" data-uid="${escapeHtml(p.uid)}"${eligible ? '' : ' disabled'}>${escapeHtml(p.name)}${statusSuffix} (${Math.round(p.stamina)})</button>`;
                  }).join('')}
                </div>
                <div class="cn-kv-k">补给 (最多 2 件)</div>
                <div class="cn-chips">
                  ${EXPEDITION_SUPPLY_IDS.map((sId) => {
                    const cnt = getAvailableInventory(state, sId);
                    const picked = chosenSupplies.includes(sId);
                    return `<button type="button" class="cn-chip${picked ? ' is-active' : ''}" data-act="toggle-exp-supply" data-id="${sId}"${(!picked && (cnt <= 0 || chosenSupplies.length >= 2)) ? ' disabled' : ''}>${escapeHtml(ITEMS[sId]?.name || sId)} (${cnt})</button>`;
                  }).join('')}
                </div>
                ${usedEq.length || invEqChoices.length ? '<div class="cn-kv-k">耐久装备 (最多 2 件)</div>' : ''}
                <div class="cn-chips">
                  ${usedEq.map((u) => {
                    const picked = chosenEqUids.includes(u.uid);
                    return `<button data-node-key="gear:${escapeHtml(u.uid)}" type="button" class="cn-chip${picked ? ' is-active' : ''}" data-act="toggle-exp-eq" data-ref="${escapeHtml(u.uid)}"${!picked && chosenEqUids.length >= 2 ? ' disabled' : ''}>${escapeHtml(EXPEDITION_EQUIPMENT[u.itemId]?.name)} (${u.durability}/${u.maxDurability})</button>`;
                  }).join('')}
                  ${invEqChoices.map((eq) => {
                    const ref = `inv:${eq.id}`;
                    const picked = chosenEqUids.includes(ref);
                    return `<button type="button" class="cn-chip${picked ? ' is-active' : ''}" data-act="toggle-exp-eq" data-ref="${escapeHtml(ref)}"${!picked && chosenEqUids.length >= 2 ? ' disabled' : ''}>新·${escapeHtml(eq.name)} (${getAvailableInventory(state, eq.id)})</button>`;
                  }).join('')}
                </div>
                <div class="cn-muted cn-num">${chosenPets.length > 0 && !hasAdult ? '幼芽期咪芽不能单独出征' : (advPreview.ok ? `效率 ${Math.round((Number(advPreview.teamEfficiency) || 1) * 100)}% · 容量 ${advPreview.lootSlots} 格 · 耗干粮 ${advPreview.rationNeeded}` : escapeHtml(chosenPets.length ? advPreview.reason : '选 1~3 只健康、体力至少 25 的成年咪芽（驻场/休眠宠点选出发会自动撤离，幼芽可跟队）'))}</div>
                ${fullNotice}
                <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="start-custom-expedition"${(!advPreview.ok || !hasAdult || teamsFull) ? ' disabled' : ''}>按自选阵容出发</button>
              </div>
            ` : `
              ${fullNotice}
              <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="quick-expedition"${(!recPreview.ok || teamsFull) ? ' disabled' : ''}>
                一键推荐并出发
              </button>
            `}
          `}
        </div>
      </div>

      <div class="cn-col-right">
        <div class="cn-sheet">
          <button type="button" class="cn-collapse-row" data-act="toggle-expand" data-key="exp_handbook">
            <span>探险手册 · ${escapeHtml(mapDef.name)} (${mapState.exploration}%)</span>
            <span>${uiState.expanded?.exp_handbook ? '收起' : '展开'}</span>
          </button>
          ${uiState.expanded?.exp_handbook ? `
            <div class="cn-kv-list">
              <div class="cn-kv"><span class="cn-kv-k">前3次保底种苗</span><span class="cn-kv-v">${escapeHtml(ITEMS[mapDef.rewardSeedId]?.name || mapDef.rewardSeedId)}</span></div>
              <div class="cn-kv"><span class="cn-kv-k">50% 家具图纸</span><span class="cn-kv-v">${escapeHtml(FURNITURE[mapDef.furnitureId]?.name || '')} ${ownedBps.includes(mapDef.blueprintId) ? '✓' : ''}</span></div>
              <div class="cn-kv"><span class="cn-kv-k">宴席残页 (${escapeHtml(shardMilestoneLabel)})</span><span class="cn-kv-v">${mapShards.map((s) => `${escapeHtml(s.name)}${collectedShards.includes(s.id) ? '✓' : ''}`).join('、')}</span></div>
              <div class="cn-kv"><span class="cn-kv-k">100% 增益</span><span class="cn-kv-v">${escapeHtml(mapDef.permBonus.desc)}</span></div>
              <div class="cn-kv"><span class="cn-kv-k">隐藏花色蛋</span><span class="cn-kv-v">${escapeHtml(PET_COATS[mapDef.hiddenCoatId]?.name || '')} ${mapState.hiddenEggClaimed ? '✓' : ''}</span></div>
            </div>
          ` : ''}
          ${mapState.exploration >= 100 && !mapState.memorialBought ? `
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="buy-map-memorial" data-map-id="${escapeHtml(mapDef.id)}"${(state.gold < mapDef.memorialCost || getAvailableInventory(state, 'pearl') < 1) ? ' disabled' : ''}>制作地区纪念 (${fmtNum(mapDef.memorialCost)}金 + 珍珠×1)</button>
          ` : (mapState.memorialBought ? '<div class="cn-tag cn-tag-ok">已收藏地区纪念</div>' : '')}
        </div>

        <div class="cn-sheet">
          <button type="button" class="cn-collapse-row" data-act="toggle-expand" data-key="exp_recent_logs">
            <span>探险手账 (${recentLogs.length} 条)</span>
            <span>${uiState.expanded?.exp_recent_logs ? '收起' : '展开'}</span>
          </button>
          ${uiState.expanded?.exp_recent_logs ? (recentLogs.length === 0 ? '<div class="cn-empty">暂无归来记录。</div>' : `
            ${recentLogs.length > 8 ? `
              <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="toggle-exp-logs-all">
                ${uiState.expLogsShowAll ? '收起至最近 8 条' : `展开全部 (${recentLogs.length} 条)`}
              </button>
            ` : ''}
            <div class="cn-list">
              ${recentLogs.slice(0, uiState.expLogsShowAll ? 30 : 8).map((entry) => {
                if (!entry || typeof entry !== 'object') return '';
                const sm = entry.summary && typeof entry.summary === 'object' ? entry.summary : {};
                const expKey = `explog:${sm.mapId}:${sm.tripNo ?? sm.runNumber}:${sm.startMs}`;
                const open = Boolean(uiState.expanded[expKey]);
                const runNo = Number(sm.runNumber) || 1;
                const expBefore = Number(sm.explorationBefore) || 0;
                const expAfter = Number(sm.explorationAfter) || 0;
                const petNamesStr = Array.isArray(sm.petNames) ? sm.petNames.join('、') : '';
                const rewardInfo = summarizeExpeditionRewards(sm, { isHistorical: true });
                const logEntries = Array.isArray(entry.logEntries) ? entry.logEntries : [];
                return `
                  <div data-node-key="log:${escapeHtml(expKey)}" class="cn-row">
                    <div class="cn-row-head is-clickable" data-act="toggle-expand" data-key="${escapeHtml(expKey)}">
                      <span class="cn-row-title">${escapeHtml(sm.mapName || '')} #${runNo} (${escapeHtml(petNamesStr)})</span>
                      <span class="cn-row-right cn-num">${expBefore}%→${expAfter}% · ${open ? '收起' : '详情'}</span>
                    </div>
                    ${rewardInfo.specials.length > 0 ? `
                      <div class="cn-row-meta">
                        ${rewardInfo.specials.map((sp) => `<span class="cn-tag cn-tag-rare">${escapeHtml(sp)}</span>`).join(' ')}
                      </div>
                    ` : ''}
                    <div class="cn-row-meta">
                      <span class="cn-num">${escapeHtml(sm.timeRangeLabel || '')}</span>
                      <span>${escapeHtml(rewardInfo.lootItems.length > 0 ? `获得：${rewardInfo.lootItems.join('、')}` : (rewardInfo.specials.length > 0 ? '含上述稀有发现' : '无额外物品'))}</span>
                    </div>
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
          `) : ''}
        </div>
      </div>
    </div>
  `;
}

function renderPetsSubFurniture(state, uiState, nowMs) {
  const lv = state.level || 1;
  const fMap = state.furniture || {};
  const allFur = Object.values(FURNITURE);
  const builtCount = allFur.filter((f) => fMap[f.id]?.built).length;
  if (lv < 2 && builtCount === 0) {
    return `
      <div class="cn-empty-hero">
        <div class="cn-empty-hero-title">共享家具将在庄园 Lv.2 自动开放</div>
        <div class="cn-empty-hero-desc">建造家具可为全庄园咪芽提供永久恢复与减耗增益，并逐步解锁一键喂洗、全收、全浇除虫等快捷功能。</div>
        <div class="cn-actions cn-actions-1">
          <button type="button" class="cn-btn cn-btn-lg cn-btn-primary" data-act="switch-tab" data-tab="farm">回到菜园升级</button>
        </div>
      </div>
    `;
  }
  const refinedCount = allFur.filter((f) => fMap[f.id]?.refined).length;
  const effects = getManorFurnitureEffects(state, nowMs);
  const ownedBps = state.expeditions?.permanentDiscoveries?.blueprints || [];

  const unlockedFur = allFur.filter((f) => f.unlockLevel <= lv || fMap[f.id]?.built);
  const previewFur = allFur.filter((f) => f.unlockLevel > lv && f.unlockLevel <= lv + 2 && !fMap[f.id]?.built);
  const refineIngHtml = renderIngredientLinks(state, FURNITURE_REFINED_COST.ingredients);

  return `
    <div class="cn-split">
      <div class="cn-col-left">
        <button type="button" class="cn-collapse-row" data-act="toggle-fur-effects">
          <span>共享家具总览 · 初建 ${builtCount}/${allFur.length} · 精装 ${refinedCount}/${allFur.length}</span>
          <span>${uiState.furEffectsOpen ? '收起增益' : '看增益'}</span>
        </button>
        ${uiState.furEffectsOpen ? `
          <div class="cn-sheet">
            <div class="cn-kv-list">
              <div class="cn-kv"><span class="cn-kv-k">累趴恢复加成</span><span class="cn-kv-v cn-num">+${Math.round(effects.staminaRegen * 100)}%</span></div>
              <div class="cn-kv"><span class="cn-kv-k">学院加速 / 折扣</span><span class="cn-kv-v cn-num">+${Math.round(effects.studySpeedBonus * 100)}% / -${Math.round(effects.tuitionDiscount * 100)}%</span></div>
              <div class="cn-kv"><span class="cn-kv-k">打工工资 / 经验</span><span class="cn-kv-v cn-num">+${Math.round(effects.jobPayBonus * 100)}% / +${Math.round(effects.jobXpBonus * 100)}%</span></div>
              <div class="cn-kv"><span class="cn-kv-k">驻场减耗</span><span class="cn-kv-v cn-num">-${Math.round(effects.stationFatigueReduce * 100)}%</span></div>
            </div>
          </div>
        ` : ''}
      </div>

      <div class="cn-col-right">
        <div class="cn-sheet">
          <div class="cn-sheet-head"><span class="cn-head-with-help">家具建造与精装 <button type="button" class="cn-help-btn" data-act="open-guide" data-guide="pets" aria-label="家具玩法说明">?</button></span></div>
          <div class="cn-list">
            ${unlockedFur.length === 0 ? '<div class="cn-empty">当前等级暂无可建家具。</div>' : unlockedFur.map((f) => {
              const fs = fMap[f.id] || { built: false, refined: false };
              const bpOk = !f.blueprintId || ownedBps.includes(f.blueprintId);
              const ingHtml = renderIngredientLinks(state, f.ingredients);
              const hasMats = f.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
              const canBuild = !fs.built && lv >= f.unlockLevel && bpOk && state.gold >= f.cost && hasMats;
              const canRefine = fs.built && !fs.refined && state.gold >= FURNITURE_REFINED_COST.gold && FURNITURE_REFINED_COST.ingredients.every((i) => getAvailableInventory(state, i.id) >= i.qty);
              return `
                <div data-node-key="furniture:${escapeHtml(f.id)}" class="cn-row${fs.refined ? ' is-ready' : ''}">
                  <div class="cn-row-head">
                    <span class="cn-row-title">${escapeHtml(f.name)} <span class="cn-tag cn-num">${f.tier}档·Lv.${f.unlockLevel}</span></span>
                    <span class="cn-row-right cn-num">${fs.refined ? '已精装' : (fs.built ? `精装 ${fmtNum(FURNITURE_REFINED_COST.gold)}金` : `${fmtNum(f.cost)} 金`)}</span>
                  </div>
                  <div class="cn-row-meta"><span>${escapeHtml(f.desc)}</span>${fs.refined ? '' : (fs.built ? `<span>· 精装料:</span>${refineIngHtml}` : `<span>· 料:</span>${ingHtml}`)}${!bpOk ? '<span>· 需探险图纸</span>' : ''}</div>
                  <div class="cn-actions-wrap">
                    ${!fs.built ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="build-furniture" data-id="${f.id}"${canBuild ? '' : ' disabled'}>建造</button>` : ''}
                    ${fs.built && !fs.refined ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="refine-furniture" data-id="${f.id}"${canRefine ? '' : ' disabled'}>精装 (${fmtNum(FURNITURE_REFINED_COST.gold)}金)</button>` : ''}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
          ${previewFur.length > 0 ? `
            <button type="button" class="cn-collapse-row" data-act="toggle-fur-preview">
              <span>Lv.${lv + 1}~${lv + 2} 家具预告 (${previewFur.length} 件 · 全部看图鉴)</span>
              <span>${uiState.furPreviewOpen ? '收起' : '展开'}</span>
            </button>
            ${uiState.furPreviewOpen ? `
              <div class="cn-list">
                ${previewFur.map((f) => `
                  <div data-node-key="furniture-prev:${escapeHtml(f.id)}" class="cn-row is-locked">
                    <div class="cn-row-head">
                      <span class="cn-row-title">${escapeHtml(f.name)} <span class="cn-tag cn-num">${f.tier}档</span></span>
                      <span class="cn-tag">Lv.${f.unlockLevel} 解锁</span>
                    </div>
                    <div class="cn-row-meta">${escapeHtml(f.desc)} · ${fmtNum(f.cost)} 金</div>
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

export function renderPetsPage(state, uiState, nowMs) {
  const sub = uiState.petSubtab || 'list';
  let body = '';
  if (sub === 'academy') body = renderPetsSubAcademy(state, uiState, nowMs);
  else if (sub === 'jobs') body = renderPetsSubJobs(state, uiState, nowMs);
  else if (sub === 'expedition') body = renderPetsSubExpedition(state, uiState, nowMs);
  else if (sub === 'furniture') body = renderPetsSubFurniture(state, uiState, nowMs);
  else body = renderPetsSubList(state, uiState, nowMs);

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
