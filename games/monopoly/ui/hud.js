const query = new URL(import.meta.url).search;
const { ICONS } = await import(new URL(`./icons.js${query}`, import.meta.url).href);
const { maps, sites, buildings, tileLabel, isProperty } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { badGod } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { name, owned } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);
const { calendar, worth, buildingAt } = await import(new URL(`../engine/economy.js${query}`, import.meta.url).href);
const { partners } = await import(new URL(`../engine/exchange.js${query}`, import.meta.url).href);
export const fmt = (n) => n.toLocaleString('en-US');
export const key = (act, title, value = '', cls = '', disabled = false) =>
  `<button type="button" class="mp-key ${cls}" data-mp="${act}" data-value="${value}" ${disabled ? 'disabled' : ''}>${title}</button>`;
export const location = (s, t) =>
  !isProperty(t) ? tileLabel(t) :
  t.landmark +
  ' · ' +
  (buildingAt(s, t.id)?.chain
    ? '连锁店 · 固定'
    : t.kind === 'land'
      ? buildings[buildingAt(s, t.id)?.level || 0]
      : sites[buildingAt(s, t.id)?.type || t.kind]) +
  (t.plaza && buildingAt(s, t.id)?.level ? ' Lv.' + buildingAt(s, t.id).level : '');
export const icon = (body, angle = 0) =>
  `<svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><g transform="rotate(${angle} 10 10)">${body}</g></svg>`;
const dice = icon(
  '<rect x="2" y="2" width="16" height="16" rx="3"/><path d="M5 6h2m6 0h2M9 10h2m-6 4h2m6 0h2"/>'
);
export const shell = `<div class="mp-head"></div><div class="mp-stage"><div class="mp-view"></div><div class="mp-cue" role="status"></div><div class="mp-tools"></div></div><div class="mp-bottom"></div><div class="mp-panel"></div>`;
export function statusTags(p) {
  return [
    ['梦游', p.sleepwalk, 'bad', '天'],
    ['同盟', p.allyDays, 'good', '天'],
    ['住院', p.hospital, 'bad', '天'],
    ['坐牢', p.jail, 'bad', '天'],
    ['住宿', p.hotel, 'bad', '天'],
    ['冬眠', p.sleep, 'bad', '天'],
    ['炸弹', p.bombs?.length && Math.min(...p.bombs), 'bad', '步'],
    ['停留', !!p.stay, 'bad', ''],
    [p.god, p.days, p.god ? (badGod(p.god) ? 'evil' : 'god') : 'good', '天'],
    ['乌龟', p.slow, 'bad', '回'],
    ['工程', p.engineer, 'good', '回'],
    ['免租', p.free, 'good', ''],
    ['免罪', p.pardon, 'good', ''],
    ['复仇', p.revenge, 'good', ''],
  ]
    .filter(([, n]) => n)
    .map(([label, n, tone, unit]) => ({ label: n === true ? label : label + n + unit, tone }));
}
export function status(p) {
  return statusTags(p).map((item) => item.label);
}
const RIDE_ICON = {
  汽车: '<svg viewBox="0 0 22 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 10V7.5L4.8 3.5h8.4L16.8 7H20v3H2Z" fill="currentColor" fill-opacity=".22"/><circle cx="6.2" cy="10.8" r="1.9" fill="var(--mp-paper)"/><circle cx="15.8" cy="10.8" r="1.9" fill="var(--mp-paper)"/></svg>',
  机车: '<svg viewBox="0 0 22 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5.2" cy="10.2" r="2.5"/><circle cx="16.8" cy="10.2" r="2.5"/><path d="M5.2 10.2L9 6h4.5l3.3 4.2M12.5 3.2h2.4l-1.4 2.8M7.5 6h2"/></svg>',
};
export function hud(s, ui, hasBid = false) {
  const me = s.players[0];
  const players = s.players
    .map((p) => {
      const tags = statusTags(p);
      const ride = !p.out && p.ride ? (p.dice === 3 ? '汽车' : '机车') : '';
      const rideSlot = ride
        ? `<span class="mp-pl-ride" title="${ride}" aria-label="${ride}">${RIDE_ICON[ride]}</span>`
        : `<span class="mp-pl-ride is-empty" aria-hidden="true"></span>`;
      const tagBtn = tags.length
        ? `<button type="button" class="mp-pl-tags" data-mp="status" data-value="${p.id}" aria-label="查看${name(p)}状态说明"><b>${tags.map(({ label, tone }) => `<em class="mp-tag-${tone}">${label}</em>`).join('')}</b></button>`
        : `<div class="mp-pl-tags is-empty" aria-hidden="true"></div>`;
      return `<div class="mp-pl ${s.turn === p.id ? 'mp-turn' : ''}" data-value="${p.id}">
        <button type="button" class="mp-pl-main" data-mp="locate" aria-label="定位${name(p)}" data-value="${p.id}">
          <span class="mp-pl-top"><span class="mp-pl-who"><i style="background:var(--spa-seat-${p.id})"></i><strong>${name(p)}</strong></span><small>${owned(s, p).length + Number(!p.out && s.auction?.lot.owner === p.id)}地</small>${rideSlot}</span>
          <span class="mp-pl-val">${p.out ? '乞丐' : fmt(worth(s, p))}</span>
        </button>${tagBtn}</div>`;
    })
    .join('');
  const news = ui.target
    ? `使用${ui.card} · ${ui.target === 'source' ? '点选要移动的物件或建筑' : '点选目标格'}`
    : s.log[0];
  const { month, date } = calendar(s.day);
  const roamerCount = s.roamers.length;
  const firstVillain = s.roamers.find((r) => r.owner !== -1);
  const lead = firstVillain || s.roamers[0];
  const hasVillain = !!firstVillain;
  const roamerLabel =
    roamerCount === 1
      ? `${lead.kind}出没`
      : roamerCount > 1
        ? `${lead.kind}等${roamerCount}个`
        : '';
  const roamerChip =
    !ui.target && roamerCount
      ? `<button type="button" class="mp-roamer-chip ${hasVillain ? 'is-villain' : 'is-dog'}" data-mp="open" data-value="roamers" aria-label="查看场上出没的恶犬与恶人">${hasVillain ? ICONS.mask : ICONS.paw}<b>${roamerLabel}</b></button>`
      : '';
  return `<div class="mp-hud"><strong>第${s.day}天<small>${month}/${date}</small></strong>${[
    ['现金', me.cash],
    ['存款', me.bank],
    ['点券', me.points],
  ]
    .map(([title, n]) => `<span><small>${title}</small>${fmt(n)}</span>`)
    .join(
      ''
    )}${key('open', '股市', 'stocks')}${key('open', '规则', 'rules')}${key('open', '更多', 'more')}</div>
    <div class="mp-players" style="--mp-cols:${s.players.length}">${players}</div>
    <div class="mp-news-bar"><button type="button" class="mp-news" data-mp="${ui.target ? 'cancel' : 'open'}" data-value="log"><strong>${ui.target ? '取消' : '新闻'}</strong><span>${news}</span></button>${roamerChip}</div>`;
}
export function dock(s, ui, hasBid = false) {
  const ready = s.turn === 0 && s.phase === 'ready' && !s.players[0].sleepwalk,
    me = s.players[0],
    canTrade = partners(s).length > 0;
  const roll = ready
    ? dice + (me.control ? '走 ' + me.control + ' 步' : me.engineer || me.slow ? '掷单骰' : me.ride ? '选骰子' : '掷骰子')
    : s.left
      ? '还剩 ' + s.left + ' 步'
      : name(s.players[s.turn]) + '回合';
  return `<div class="mp-dock">${ui.target ? key('cancel', '取消选格') : key('roll', roll, '', 'mp-primary', !ready)}${key('open', '背包', 'hand', 'mp-gold')}${key('open', '交易', 'exchange', hasBid ? 'mp-gold mp-has-bid' : '', !canTrade)}${key('player', '资产', 0)}${key('speed', ['1x', '2x', '极速'][ui.speed])}</div>`;
}
export function tools(s, ui) {
  const me = s.players[0];
  const anyGod = s.players.some((p) => !p.out && p.god);
  const godPill = me.god
    ? `<button type="button" class="mp-god-pill ${badGod(me.god) ? 'mp-god-bad' : 'mp-god-good'}" data-mp="open" data-value="gods"><b>${me.god} · ${me.days}天</b><span>看效果</span></button>`
    : anyGod
      ? `<button type="button" class="mp-god-pill mp-god-other" data-mp="open" data-value="gods"><b>场上神明</b><span>看效果</span></button>`
      : '';
  return (
    `<span>${maps[s.map].name} · ${maps[s.map].tiles.length}格</span>` +
    key('follow', icon('<circle cx="10" cy="10" r="8"/><circle cx="10" cy="10" r="3"/>') + '跟人') +
    key(
      'overview',
      icon('<rect x="2" y="2" width="16" height="16" rx="2"/><path d="M6 10h8"/>') +
        (ui.overview ? '详图' : '概览')
    ) +
    godPill
  );
}
