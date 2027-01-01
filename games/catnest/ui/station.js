const query = new URL(import.meta.url).search;
const {
  ACADEMY_BRANCHES, STATION_AREA_BRANCH, getActiveStationPets, getStationSpeedBonusPct,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { escapeHtml } = await import(new URL(`./shared.js${query}`, import.meta.url).href);

const guides = {
  farm: ['farm', '菜园'], ranch: ['ranch', '牧场'], pond: ['pond', '鱼塘'],
  processing: ['process', '加工坊'], kitchen: ['restaurant', '餐厅'],
};

function activeEffects(state, area, pets, diag) {
  const tier = Math.max(...pets.map(p => p.certs?.[STATION_AREA_BRANCH[area]] || 0));
  const has = id => pets.some(p => p.talents?.includes(id));
  const tags = [`驻守+${getStationSpeedBonusPct(state, area)}%`];
  if (area === 'ranch') {
    if (tier >= 1) tags.push('口粮+15%', '自动喂养');
    if (tier >= 1 && state.insectBox?.unlocked) tags.push('满箱收虫');
    if (tier >= 2) tags.push('自动清洁', '精选+10%');
    if (tier >= 3) tags.push('自动收产', '产量+15%');
    if (tier >= 4) tags.push('兼管鱼塘');
    if (has('feed_saver')) tags.push('耗粮-8%');
    if (has('animal_friend')) tags.push('变脏、生病-15%');
    if (has('gentle_care')) tags.push('自然康复');
  } else if (area === 'pond') {
    if (tier >= 1) tags.push('清水期+15%');
    if (tier >= 1 && state.insectBox?.unlocked) tags.push('满箱收虫');
    if (tier >= 2) {
      if (pets.some(p => p.certs?.husbandry >= 2 && p.stamina >= 8) || diag.hasPurifier) tags.push('自动换水');
      tags.push('精选+10%', '好事件+10%');
    }
    if (tier >= 3) tags.push('自动收获', '产量+15%');
    const giant = (tier >= 4 ? 5 : 0) + (has('water_listener') ? 6 : 0);
    if (giant) tags.push(`巨型+${giant}%`);
    if (tier >= 4) {
      tags.push('鱼王+2%', '兼管牧场');
      if (Object.values(state.ponds).some(pool => pool.unlocked && pool.slots.some(s => s.autoRepeat && ['growing', 'mature'].includes(s.status)))) tags.push('自动续投');
    }
  } else if (area === 'farm') {
    const assigned = [...new Set(diag.keeperByPlotId.values())];
    const manages = (level, talent) => assigned.some(p => p.certs.farming >= level && (!talent || p.talents?.includes(talent)));
    if (assigned.length) tags.push(`托管 ${diag.keeperByPlotId.size}/${state.plots.length}`, '自动浇水');
    if (manages(2)) tags.push('自动施肥', '自动除虫');
    if (manages(3)) tags.push('自动收获');
    if (state.plots.some(p => diag.plotStatusById.get(p.id)?.state === 'active'
      || (!p.autoPlan && p.autoRepeat && diag.keeperByPlotId.get(p.id)?.certs.farming >= 4))) tags.push('自动续种');
    if (has('leaf_bug_sense')) tags.push('省药率25%');
    if (manages(2, 'leaf_bug_sense')) tags.push('活虫+1');
    if (manages(3, 'soil_affinity')) tags.push('精选+8%');
    if (assigned.some(p => p.personality === 'careful')) tags.push('细心精选+5%');
    if (manages(3, 'harvest_hand')) tags.push('产量+8%');
    if (manages(3, 'seed_keeper')) tags.push('留种+10%');
  } else if (area === 'processing') {
    if (tier >= 2) tags.push('自动收取');
    if (!diag.blockedGlobal && diag.targets.some(t => t.status !== 'blocked')) tags.push('自动补料');
  } else if (area === 'kitchen') {
    if (tier >= 1 && !state.restaurant.warmerUnlocked) tags.push('防糊时长+25%');
    if (tier >= 1 || has('flavor_knack')) tags.push(`熟练度${has('flavor_knack') ? '+25%' : ''}${tier >= 1 ? '+1' : ''}`);
    if (diag.keeperByStoveId.size) tags.push(`自动端菜${diag.keeperByStoveId.size}灶`);
    if ([...diag.stoveStatusById.values()].some(s => s.state === 'active')) tags.push('自动开锅');
    if (has('flame_sense')) tags.push('精选+6%');
    if (pets.some(p => p.personality === 'careful')) tags.push('细心精选+5%');
    if (has('pastry_hand')) tags.push('烘焙精选+10%', '烘焙特级+5%');
    if (has('flavor_knack')) tags.push('热卖或推荐+5%');
    if (has('thrifty_cook')) tags.push('连做省料率25%');
  }
  return tags;
}

export function renderStationHeading(state, area, title, diag) {
  const [guide, label] = guides[area];
  const heading = `<span class="cn-head-with-help">${escapeHtml(title)}<button type="button" class="cn-help-btn" data-act="open-guide" data-guide="${guide}" aria-label="${label}玩法说明">?</button></span>`;
  const pets = getActiveStationPets(state, area);
  if (!pets.length) return `<span class="cn-strip-label">${heading}</span>`;
  const branch = STATION_AREA_BRANCH[area];
  const course = ACADEMY_BRANCHES[branch].name.replace(/系$/, '');
  const names = pets.map(p => {
    const level = p.certs?.[branch];
    return `<span class="cn-duty-pet"><b>${escapeHtml(p.name)}</b>${level ? `<small>（${course}${level}级）</small>` : ''}</span>`;
  });
  const tags = activeEffects(state, area, pets, diag);
  return `<span class="cn-strip-label cn-duty-title">${heading}</span>
    <span class="cn-duty-pets"><span class="cn-duty-pets-label">驻守小宠：</span>${names.join('<span class="cn-duty-sep">、</span>')}</span>
    <span class="cn-duty-tags">${tags.map(tag =>
      `<span class="cn-tag">${escapeHtml(tag)}</span>`).join('')}</span>`;
}
