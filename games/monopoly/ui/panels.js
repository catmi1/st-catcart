const query = new URL(import.meta.url).search;
const { badgeForTile } = await import(new URL(`./map.js${query}`, import.meta.url).href);
const { key, fmt, icon, location, status } = await import(new URL(`./hud.js${query}`, import.meta.url).href);
const { maps, board, here, choices, shops, sites, isProperty, buildings, fixedLevel, tileLabel, gridPoint } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { cards, gods, badGod, unlucky, stocks, arcadeGames, spells, vouchers, research, equipment } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { name, owned, allied, openRoad, items, quantity } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);
const { companiesAt, canSubscribe, cardAllowed } = await import(new URL(`../engine/market.js${query}`, import.meta.url).href);
const { worth, calendar, chairman, value, cost, rent, index, equity, loanLimit, bankMode } = await import(
  new URL(`../engine/economy.js${query}`, import.meta.url).href
);
const { hires, available } = await import(new URL(`../engine/roamers.js${query}`, import.meta.url).href);
const { targets: magicTargets } = await import(new URL(`../engine/magic.js${query}`, import.meta.url).href);
const { nearby, previewClearRoad } = await import(new URL(`../engine/road.js${query}`, import.meta.url).href);
const { fare, ranking, capitals, maxDice, canRewind } = await import(new URL(`../engine/core.js${query}`, import.meta.url).href);
const { arcadePanel } = await import(new URL(`./arcade.js${query}`, import.meta.url).href);
const { shop, cardLabel } = await import(new URL(`./shop.js${query}`, import.meta.url).href);
const { ICONS, glyph, portrait } = await import(new URL(`./icons.js${query}`, import.meta.url).href);

const { guide, facilities, effect, mallRange } = await import(new URL(`./guide.js${query}`, import.meta.url).href);
const { incomingOffer } = await import(new URL(`../ai.js${query}`, import.meta.url).href);
const { exchangePanel } = await import(new URL(`./exchange.js${query}`, import.meta.url).href);
const { partners } = await import(new URL(`../engine/exchange.js${query}`, import.meta.url).href);
const { market, subscription } = await import(new URL(`./market.js${query}`, import.meta.url).href);

const row = (a, b) => `<div class="mp-row"><span>${a}</span><b>${b}</b></div>`;
const descRow = (title, desc, pill = '') =>
  `<div class="mp-desc-row"><div class="mp-desc-top"><b>${title}</b>${pill ? `<em>${pill}</em>` : ''}</div><p>${desc}</p></div>`;
const kv = (...rows) => {
  const list = rows.filter(Boolean);
  return list.length ? `<div class="mp-kv">${list.join('')}</div>` : '';
};
const secHd = (title, hint = '') =>
  `<div class="mp-sec-hd"><span>${title}</span>${hint ? `<em>${hint}</em>` : ''}</div>`;
const seg = (children, cls = '') => `<div class="mp-seg ${cls}">${children.join('')}</div>`;
const group = (...children) => `<div class="mp-actions">${children.join('')}</div>`;
const close = key('close', '返回棋盘');
const companyLink = (s) =>
  canSubscribe(s) && companiesAt(s).length
    ? key('open', companiesAt(s).includes(7) ? '现金认购 · 住院险' : '企业股份 · 现金认购', 'subscription', 'mp-gold mp-banner-btn')
    : '';
const done = key('done', '继续前行');
const section = (title, body, actions = close, style = '', header = '', scrollKey = title, symbol = '') =>
  `<div class="mp-mask ${style}"><section class="mp-sheet" role="dialog" aria-label="${title}"><h3>${symbol ? glyph(symbol) : ''}${title}</h3>${header}<div class="mp-scroll" data-node-key="${scrollKey}">${body}</div>${group(actions)}</section></div>`;

function setup(ui) {
  const c = ui.config;
  const pick = (field, items, cls = '') =>
    seg(
      items.map(([v, title]) => key('config', title, field + ',' + v, c[field] === v ? 'mp-gold' : '')),
      cls
    );
  const modeDetail =
    c.mode === 'time'
      ? pick('limit', [30, 90, 180].map((n) => [n, n + ' 天']), 'mp-seg-sub')
      : c.mode === 'goal'
        ? pick('multiplier', [2, 3].map((n) => [n, n + ' 倍 · ' + fmt(c.capital * n)]), 'mp-seg-sub')
        : '<div class="mp-form-tip">对手全部破产即获胜，不限天数</div>';
  return section(
    '开启旅程',
    '<div class="mp-form">' +
      '<div class="mp-field">' +
        secHd('路线地图', '按规模从小到大') +
        pick(
          'map',
          Object.values(maps).map((m) => [m.id, `<span>${m.name}</span><small>${m.tiles.length} 格</small>`]),
          'mp-seg-cards'
        ) +
      '</div>' +
      '<div class="mp-field">' +
        secHd('参赛人数', '2–4 人') +
        pick('count', [2, 3, 4].map((n) => [n, n + ' 人'])) +
      '</div>' +
      '<div class="mp-field">' +
        secHd('开局资金', '现金存款各半') +
        pick('capital', capitals.map((n) => [n, n / 10000 + '万']), 'mp-seg-3') +
      '</div>' +
      '<div class="mp-field">' +
        secHd('胜利赛制') +
        pick('mode', [['knockout', '破产制'], ['time', '限时赛'], ['goal', '资产赛']]) +
        modeDetail +
      '</div>' +
      '<div class="mp-field mp-field-split">' +
        '<div>' +
          secHd('土地期限', '加盖不续期') +
          pick('lease', [[0, '不限'], [30, '30天'], [60, '60天']]) +
        '</div>' +
        '<div>' +
          secHd('初始载具', '爆炸毁车') +
          pick('vehicle', [['foot', '步行'], ['bike', '机车'], ['car', '汽车']]) +
        '</div>' +
      '</div>' +
    '</div>',
    key('start', '开始游戏', '', 'mp-primary') + (ui.fresh ? '' : close),
    'mp-setup'
  );
}

const canManage = (s) =>
  s.turn === 0 && !s.players[0].sleepwalk && (['ready', 'offer'].includes(s.phase) || (s.phase === 'bank' && !s.left));

function assets(s, ui) {
  const p = s.players[ui.player],
    me = p.id === 0;
  const props = owned(s, p);
  const toolCount = Object.values(p.tools || {}).reduce((a, b) => a + b, 0);
  const seatTabs = seg(
    s.players.map((q) => key('player', name(q), q.id, p.id === q.id ? 'mp-gold' : '')),
    'mp-seg-4'
  );
  const hero = `<div class="mp-asset-hero">
    <div class="mp-asset-top">
      <div class="mp-asset-who">${portrait(p.id)}<strong>${name(p)}</strong>${p.out ? '<em class="mp-pill-bad">已破产 · 乞丐</em>' : ''}</div>
      <div class="mp-asset-total"><small>总资产</small><b>${fmt(worth(s, p))}</b></div>
    </div>
    <div class="mp-ledger">
      <div>现金<b>${fmt(p.cash)}</b></div>
      <div>存款<b>${fmt(p.bank)}</b></div>
      <div>持股市值<b>${fmt(equity(s, p))}</b></div>
    </div>
  </div>`;
  const summary = kv(
    row('所在位置', location(s, board(s)[p.pos])),
    row('点券 / 卡片 / 道具', p.points + ' 点券 · ' + p.hand.length + ' 张卡 · ' + toolCount + ' 件道具'),
    row('当前状态', status(p).join(' · ') || '自由行动'),
    p.loanDebt ? row('待还贷款', fmt(p.loanDebt) + ' · 第 ' + p.loanDue + ' 天到期') : '',
    p.allyDays ? row('盟友', name(s.players[p.ally]) + ' · 余 ' + p.allyDays + ' 天') : '',
    p.bombs?.length ? row('炸弹余步', p.bombs.join('、')) : '',
    p.free ? row('免租状态', '下次免租') : '',
    p.god ? row('附身 · ' + p.god, gods[p.god]) : ''
  );
  const propList = props.length
    ? secHd('名下地产', props.length + ' 处') +
      kv(
        ...props.map((t) => {
          const lot = s.plots[t.id],
            loan = lot.loan;
          return (
            row(location(s, t), fmt(value(s, t))) +
            (lot.project ? progress(lot) : '') +
            (me && loan && canManage(s)
              ? `<div class="mp-kv-act">${key('property', '赎回 ' + fmt(loan), t.id + ',redeem', 'mp-gold', loan > p.cash)}</div>`
              : '')
          );
        })
      )
    : secHd('名下地产', '暂无');
  return section(
    name(p) + (me ? ' · 资产' : ' · 对手资产'),
    hero + summary + propList,
    (partners(s).some((q) => me || q.id === p.id) ? key('partner', '交易公告栏', p.id, 'mp-gold') : '') + close,
    'mp-assets',
    seatTabs,
    'assets-' + p.id
  );
}

function housing(s, t) {
  const lot = s.plots[t.id];
  return `<div class="mp-cards mp-business">${['land', 'chain']
    .map((kind) => {
      const chain = kind === 'chain';
      const due = rent(s, t, null, { ...lot, level: chain ? 1 : lot.level, chain });
      return key(
        'rebuild',
        glyph(kind, 0) +
          '<b>' +
          (chain ? '商业连锁店' : '普通住宅') +
          '</b>' +
          '<small>' +
          (chain ? '每店 2,000，盟友合计' : '同商圈住宅合收') +
          '</small><strong>租金 ' +
          fmt(due) +
          '</strong>',
        kind,
        '',
        !!lot.chain === chain
      );
    })
    .join('')}</div>`;
}

function businessChoices(s, t) {
  const lot = s.plots[t.id];
  if (lot?.type === 'land') return housing(s, t);
  const price = cost(s, s.players[0], t);
  const level = lot?.level || 1;
  return `<div class="mp-cards mp-business">${shops
    .map((type) => {
      const free = type === 'park' || type === 'lab';
      const nextLv = fixedLevel(type) ? 1 : level;
      const built = { ...lot, owner: lot?.owner ?? 0, level: nextLv, type };
      const due = free ? 0 : rent(s, t, null, built);
      return key(
        lot.type === 'plot' ? 'buy' : 'rebuild',
        glyph(type) +
          `<b>${sites[type]}</b><small>${effect(type, nextLv, s, built)}</small><strong>${type === 'gas' ? '停下收油费' : free ? '免过路费' : type === 'mall' ? '随等级和物价上涨' : '每天 ' + fmt(due)}</strong>`,
        type,
        '',
        lot.type === 'plot' ? s.players[0].cash < price : lot.type === type
      );
    })
    .join('')}</div>`;
}

const TRAP_GUIDE = {
  路障: '拦停下一位经过的玩家并迫使其停在此格',
  地雷: cards.地雷[2],
  定时炸弹: cards.定时炸弹[2],
};
const ROAMER_DESC = {
  恶犬: '每天随机走 1–2 步。步行遇上会被咬伤住院 3 天；骑机车、开汽车或工程车会直接撞飞它。',
  小偷: '每天走 1–3 步。遇上对手偷走一半点券，沿途收走陷阱、礼物盒和宝箱交给雇主，得手后继续走。',
  强盗: '每天走 1–3 步。遇上对手夺走 1 张手牌，经过或停在银行抢走各对手 20% 存款。',
  流氓: '每天走 1–3 步。遇上对手或经过对手地产，按街区地价收取 20% 保护费。',
  间谍: '每天走 1–3 步。遇上对手或企业格偷走最高一笔股票盈余，经过对手地产偷上次实收费用。',
};
function roamerCard(s, r, showPlace = false) {
  const isDog = r.owner === -1;
  const placeName = tileLabel(board(s)[r.pos]);
  const who = isDog ? '随机游走' : name(s.players[r.owner]) + '雇佣';
  const sub = showPlace ? (isDog ? '当前在 ' + placeName : who + ' · ' + placeName) : who;
  const paused = !!(r.jail || r.sleep || r.stay);
  const statusChips = [
    r.jail ? `关押 ${r.jail} 天` : '',
    r.sleep ? `冬眠 ${r.sleep} 天` : '',
    r.stay ? '下回合原地停留' : '',
    r.slow ? `乌龟慢行余 ${r.slow} 天` : '',
  ].filter(Boolean);
  const ttlText = paused ? `恢复后最多行动 ${r.ttl} 天` : `${r.ttl} 天后离开`;
  const desc = ROAMER_DESC[r.kind] || '每天在地图上随机移动。';
  return (
    `<div class="mp-roamer-card ${isDog ? 'is-dog' : 'is-villain'}">` +
    `<div class="mp-roamer-hd">` +
    `<span class="mp-roamer-ico" aria-hidden="true">${isDog ? ICONS.paw : ICONS.mask}</span>` +
    `<div class="mp-roamer-meta"><strong>${r.kind}</strong><small>${sub}</small></div>` +
    `<em class="mp-roamer-ttl">${ttlText}</em>` +
    `</div>` +
    (statusChips.length
      ? `<div class="mp-roamer-status">${statusChips.map((c) => `<span>${c}</span>`).join('')}</div>`
      : '') +
    `<p class="mp-roamer-desc">${desc}</p>` +
    (showPlace
      ? `<button type="button" class="mp-roamer-go" data-mp="focusTile" data-value="${r.pos}"><span>定位到 ${placeName}</span><b>›</b></button>`
      : '') +
    `</div>`
  );
}
function roamerPanel(s) {
  const body = s.roamers.length
    ? `<div class="mp-roamer-list">${s.roamers.map((r) => roamerCard(s, r, true)).join('')}</div>`
    : '<div class="mp-empty">当前地图上没有恶犬或恶人出没</div>';
  return section('场上出没 · 恶犬与恶人', body, close, 'mp-roamer-sheet', '', 'roamers');
}
function destination(t, ui) {
  return t.travel.includes(ui.destination) ? ui.destination : t.travel[0];
}

// Project the actual road grid, including islands. The bright ring is the selected stop.
function itinerary(s, t, ui) {
  const tiles = board(s);
  const to = destination(t, ui);
  const points = tiles.map(gridPoint);
  const xs = points.map(([x]) => x),
    ys = points.map(([, y]) => y);
  const left = Math.min(...xs) - 2,
    top = Math.min(...ys) - 2;
  const roads = tiles
    .flatMap((a) => a.links.filter((id) => id > a.id).map((id) => `M${points[a.id]}L${points[id]}`))
    .join('');
  const [x, y] = points[t.id],
    [tx, ty] = points[to];
  const picker =
    t.travel.length > 1
      ? seg(t.travel.map((id) => key('destination', tileLabel(tiles[id]), id, id === to ? 'mp-gold' : '')))
      : '';
  return (
    kv(
      row(
        '前往' + tileLabel(tiles[to]),
        fare(s, t) ? '票价 ' + fmt(fare(s, t)) : t.kind === 'airport' ? '免费乘机' : '免费乘船'
      )
    ) +
    `<svg class="mp-itinerary" role="img" aria-label="${tileLabel(t)}到${tileLabel(tiles[to])}" viewBox="${left} ${top} ${Math.max(...xs) - left + 2} ${Math.max(...ys) - top + 2}">
    <path d="${roads}" fill="none" stroke="var(--spa-muted)" stroke-width=".42" opacity=".55"/>
    <path d="M${x} ${y}H${tx}V${ty}" stroke="var(--spa-gold)" stroke-width=".42" stroke-dasharray=".65 .32" fill="none"/>
    <circle cx="${x}" cy="${y}" r=".68" fill="var(--spa-text)"/>
    <circle data-stop="${to}" cx="${tx}" cy="${ty}" r="1.12" stroke="var(--spa-gold)" stroke-width=".42" fill="var(--spa-surface)"/>
    <circle cx="${tx}" cy="${ty}" r=".51" fill="var(--spa-gold)"/></svg>` +
    picker
  );
}

const progress = (lot) =>
  lot.project
    ? row('研发中 · ' + lot.project.card, '还需 ' + lot.project.remaining + ' 个自身回合')
    : row('研发进度', '空闲');

function offer(s, t, ui = null) {
  const detail = !!ui;
  const p = s.players[0],
    lot = s.plots[t.id],
    price = cost(s, p, t);
  const balanceRow = row(p.cash >= price ? '支付后余现金' : '现金还差', fmt(Math.abs(p.cash - price)));
  if (!detail && t.plaza && !lot)
    return section(
      location(s, t),
      companyLink(s) +
        kv(row('商业地价', fmt(price)), balanceRow) +
        `<div class="mp-note">${s.vacant?.[t.id] ? '购买后直接接手原有建筑。' : '先买产权，下次停在这里再五选一建设。'}</div>`,
      key('buy', '购买产权 · ' + fmt(price), '', 'mp-primary', p.cash < price) + key('done', '暂不购买'),
      'mp-low',
      '',
      'offer-plaza',
      'estate'
    );
  if (!detail && lot?.type === 'plot')
    return section(
      location(s, t),
      companyLink(s) + kv(row('建设费用 · 1 级', fmt(price)), balanceRow) + businessChoices(s, t),
      key('done', '暂不建设'),
      'mp-low',
      '',
      'offer-build',
      'estate'
    );
  if (!detail && lot?.type === 'lab' && !lot.loan && !lot.closed)
    return section(
      location(s, t),
      companyLink(s) +
        kv(
          progress(lot),
          lot.level < 5 ? row('升至 Lv.' + (lot.level + 1) + ' 解锁', research[lot.level] + ' · ' + fmt(price)) : ''
        ) +
        '<div class="mp-note">任选已解锁项目，5 个自身回合后入包；重选将重新计时。</div>' +
        secHd('选择研发项目') +
        group(...research.slice(0, lot.level).map((card) => key('research', card, card, lot.project?.card === card ? 'mp-gold' : ''))),
      (!unlucky(p) && lot.level < 5
        ? key('buy', '升至 Lv.' + (lot.level + 1) + ' · ' + fmt(price), '', 'mp-primary', p.cash < price)
        : '') + key('done', '离开'),
      'mp-low',
      '',
      'offer-lab',
      'lab'
    );
  if (!detail && lot?.chain)
    return section(location(s, t), '<div class="mp-note">连锁店固定 1 级不可加盖，可用改建卡改回住宅。</div>', done, '', '', 'offer-chain', 'chain');
  if (!detail && (lot?.loan || lot?.closed || fixedLevel(lot?.type) || lot?.level >= 5))
    return section(
      location(s, t),
      `<div class="mp-note">${
        lot.loan
          ? '该地块已抵押，赎回后才可继续加盖。'
          : lot.closed
            ? '查封期间暂不可加盖。'
            : lot.type === 'park'
              ? '大公园固定 1 级，免收过路费。'
              : '该建筑已升至最高等级。'
      }</div>`,
      (lot.loan ? key('player', '处理资产', 0) : '') + key('done', '继续前行')
    );

  const next = { ...lot, owner: 0, level: lot ? lot.level + 1 : 0, type: lot?.type || t.kind, ...s.vacant?.[t.id] };
  const title = location(s, t),
    label = t.plaza ? '加盖至 Lv.' + next.level : lot ? '加盖' + buildings[next.level] : '买下地块';
  const kind = lot?.type || s.vacant?.[t.id]?.type || t.kind;
  const quote = (holder, visitor = null) => {
    const min = rent(s, t, visitor, holder);
    return holder.type === 'hotel' && min ? fmt(min) + '～' + fmt(min * 4) : fmt(min);
  };
  const sym = next.chain ? 'chain' : kind === 'plot' ? 'estate' : kind;

  if (detail) {
    const siteInfo = facilities[t.kind];
    const SITE_META = {
      gift: { sub: '街头补给 · 每月初 1 号补满', chip: s.cleared[t.id] ? '已清空' : '可领取', dot: true, tone: 'supply' },
      chest: { sub: '街头补给 · 每月初 1 号补满', chip: s.cleared[t.id] ? '已清空' : '500 点券', dot: true, tone: 'supply' },
      points: { sub: '街头补给 · 停下即可领取', chip: '+' + (t.points || 0) + ' 点券', tone: 'supply' },
      card: { sub: '街头补给 · 停下随机抽卡', chip: '随机卡片', tone: 'supply' },
      news: { sub: '街头事件 · 触发随机都市快报', chip: '全城事件', tone: 'evt' },
      chance: { sub: '街头事件 · 好运奖励居多', chip: '机遇', tone: 'evt' },
      fate: { sub: '街头事件 · 吉凶难料', chip: '命运', tone: 'evt' },
      arcade: { sub: '公共设施 · 游玩小游戏赢点券', chip: arcadeGames[t.game] || '小游戏', tone: 'fac-arcade' },
      bank: { sub: '公共设施 · 存取款与贷款', chip: '金融机构', tone: 'fac-bank' },
      shop: { sub: '公共设施 · 用点券购买卡具', chip: '补给商店', tone: 'fac-shop' },
      magic: { sub: '公共设施 · 抽取对象施展魔法', chip: '奇术', tone: 'fac-magic' },
      hospital: { sub: '公共设施 · 疗伤或雇佣特殊人手', chip: '医疗中心', tone: 'fac-hospital' },
      jail: { sub: '公共设施 · 拘留或保释特殊人手', chip: '拘留所', tone: 'fac-jail' },
      lottery: { sub: '公共设施 · 每月 15 日开奖', chip: '乐透奖池', tone: 'fac-lottery' },
      airport: { sub: '交通枢纽 · 乘机跨岛直达', chip: '航空站', tone: 'fac-airport' },
      port: { sub: '交通枢纽 · 乘船往返岛屿', chip: '水运码头', tone: 'fac-port' },
    };
    const propStage = isProperty(t) ? title.split(' · ').slice(1).join(' · ') : '';
    const siteMeta = SITE_META[t.kind] || { sub: '棋盘地点', chip: '', tone: 'evt' };
    const headTitle = isProperty(t) ? t.landmark : title;
    const headSub = isProperty(t) ? `第 ${t.district} 商圈${propStage ? ' · ' + propStage : ''}` : siteMeta.sub;
    const headChip = isProperty(t)
      ? `<span class="mp-spot-chip${lot ? ' is-owned' : ''}">${lot ? '<i></i>' + name(s.players[lot.owner]) + '持有' : '无主待售'}</span>`
      : siteMeta.chip
        ? `<span class="mp-spot-chip${s.cleared[t.id] ? ' is-muted' : ''}">${siteMeta.dot ? '<i></i>' : ''}${siteMeta.chip}</span>`
        : '';
    const headCls = isProperty(t)
      ? lot
        ? 'is-owned'
        : 'is-land'
      : 'is-' + siteMeta.tone;
    const headStyle = isProperty(t) && lot ? ` style="--mp-spot-c:var(--spa-seat-${lot.owner})"` : '';
    const spotHead = `<div class="mp-spot-head ${headCls}"${headStyle}>
      <div class="mp-spot-ico">${glyph(sym, lot?.owner)}</div>
      <div class="mp-spot-meta">
        <div class="mp-spot-title-row"><strong class="mp-spot-title">${headTitle}</strong>${headChip}</div>
        <div class="mp-spot-sub">${headSub}</div>
      </div>
    </div>`;
    let kpi = '';
    if (isProperty(t)) {
      const rightLabel =
        t.plaza && (!lot || kind === 'plot')
          ? '建造方式'
          : kind === 'gas'
            ? '车辆油费'
            : kind === 'mall'
              ? '消费区间'
              : lot
                ? '过路费'
                : '基础路费';
      const rightVal =
        t.plaza && (!lot || kind === 'plot')
          ? s.vacant?.[t.id]
            ? '接手原建筑'
            : '买后再建'
          : kind === 'gas'
            ? '按步数计费'
            : kind === 'mall'
              ? mallRange(s, (lot || next).level, lot || next)
              : kind === 'park' || kind === 'lab'
                ? '免过路费'
                : quote(lot || next);
      kpi = `<div class="mp-spot-stats"><div><span>${lot ? '当前估值' : '购地价'}</span><b>${fmt(lot ? value(s, t) : price)}</b></div><div><span>${rightLabel}</span><b>${rightVal}</b></div></div>`;
    }
    const extra = kv(
      lot && s.lease ? row('土地期限', '还剩 ' + (lot.expires - s.day) + ' 天') : '',
      lot && lot.owner !== p.id && !['plot', 'park', 'lab', 'gas'].includes(kind)
        ? row('你现在到访需付', kind === 'mall' ? mallRange(s, lot.level, lot, p) : quote(lot, p))
        : '',
      t.plaza && lot && !['plot', 'mall'].includes(kind) ? row('建筑效果', effect(kind, lot.level, s, lot)) : '',
      ['gas', 'mall'].includes(kind) ? row('实收分账', '地主九成，企业一成') : '',
      kind === 'lab' && lot ? progress(lot) : '',
      lot?.chain ? row('连锁计费', '每店 2,000 乘物价，按店数分账') : '',
      !lot && !t.plaza && isProperty(t) ? row('经营说明', '同商圈自家住宅合收；盖房后可改建连锁店') : '',
      s.districts?.[t.district] > 0 && !t.plaza ? row('租金翻倍', '还剩 ' + s.districts[t.district] + ' 天') : '',
      lot?.closed ? row('查封状态', '查封中，还剩 ' + lot.closed + ' 天停收租') : '',
      lot?.loan ? row('抵押状态', '已抵押给银行，赎回前停收租') : '',
      s.cleared[t.id] ? row('补给状态', '已清空，下月初补充') : '',
      lot?.lastFee ? row('上次实收', fmt(lot.lastFee)) : '',
      s.spirits[t.id] ? row('地上神明 · ' + s.spirits[t.id], gods[s.spirits[t.id]]) : ''
    );
    const tileRoamers = s.roamers.filter((r) => r.pos === t.id);
    const roamerBlock = tileRoamers.length
      ? `<div class="mp-roamer-list">${tileRoamers.map((r) => roamerCard(s, r, false)).join('')}</div>`
      : '';
    const trapBlock = s.traps[t.id]
      ? kv(row('地面陷阱 · ' + s.traps[t.id], TRAP_GUIDE[s.traps[t.id]] || s.traps[t.id]))
      : '';
    return section(
      title,
      spotHead +
        (isProperty(t) ? kpi : siteInfo ? `<p class="mp-spot-desc">${siteInfo}</p>` : '') +
        extra +
        roamerBlock +
        trapBlock +
        (t.travel.length ? itinerary(s, t, ui) : ''),
      (quantity(p, '路障') && !p.sleepwalk && !s.turn && s.phase === 'ready'
        ? key('block', '放路障', t.id, '', !openRoad(s, t.id) || !nearby(s, p, t.id))
        : '') + close,
      'mp-detail'
    );
  }

  const offerKpi = `<div class="mp-kpi">
    <div><small>${lot ? '加盖费用' : '购地价格'}</small><b>${fmt(price)}</b></div>
    <div><small>${kind === 'mall' ? '建成后消费' : '建成后路费'}</small><b>${
      kind === 'mall' ? mallRange(s, next.level, next) : kind === 'park' || kind === 'lab' ? '免过路费' : quote(next)
    }</b></div>
  </div>`;
  const offerMeta = kv(
    row('所属商圈', '第 ' + t.district + ' 商圈'),
    t.plaza && kind !== 'mall' ? row('加盖效果', effect(kind, next.level, s, next)) : '',
    kind === 'land' && !next.chain && next.level < 5
      ? row('下次加盖', fmt(cost({ ...s, plots: { ...s.plots, [t.id]: next } }, p, t)))
      : '',
    balanceRow
  );
  return section(
    title,
    companyLink(s) + offerKpi + offerMeta,
    key('buy', label + ' · ' + fmt(price), '', 'mp-primary', p.cash < price) +
      key('done', '暂不' + (lot ? '加盖' : '购买')),
    'mp-low',
    '',
    'offer-main',
    sym
  );
}

function hand(s, ui) {
  const p = s.players[0],
    tools = ui.bag === 1;
  const list = tools ? equipment.filter((c) => quantity(p, c)) : p.hand;
  const locked = p.sleepwalk || s.turn !== 0 || s.phase !== 'ready';
  const tabs = seg([
    key('bag', '卡片 (' + p.hand.length + '/15)', 0, !tools ? 'mp-gold' : ''),
    key('bag', '道具', 1, tools ? 'mp-gold' : ''),
  ]);
  return section(
    '背包',
    '<div class="mp-form-tip">' +
      (locked ? '轮到你且清醒时，掷骰前可用' : tools ? '每种道具最多带 9 件' : '被动卡遇事自动询问，无需提前开启') +
      '</div>' +
      '<div class="mp-cards mp-stock">' +
      list
        .map((c) => {
          const passive = cards[c][0] === 'passive',
            noPrev = c === '时光机' && !s.previous,
            justGot = c === '时光机' && !!s.previous && !canRewind(s, p),
            missing = noPrev || justGot;
          const badge = tools ? ' ×' + quantity(p, c) : passive ? '被动 · ' : '';
          return key(
            'pick',
            cardLabel(c, { showPrice: false }) +
              '<small>' +
              badge +
              (tools ? ' · ' : '') +
              (noPrev ? '暂无上一回合可回退' : justGot ? '本回合刚获得，下回合方可使用' : cards[c][2]) +
              '</small>',
            c,
            ui.card === c ? 'mp-gold' : '',
            locked ||
              passive ||
              missing ||
              (cards[c][0] === 'stock' && !s.market.some((m) => cardAllowed(s, m))) ||
              (unlucky(p) && ['购地卡', '机器工人'].includes(c))
          );
        })
        .join('') +
      '</div>' +
      (!list.length ? '<div class="mp-empty">这里还没有' + (tools ? '道具' : '卡片') + '</div>' : ''),
    (ui.card ? key('use', '使用 · ' + ui.card, '', 'mp-primary') : '') + key('close', '收起背包'),
    'mp-bag',
    tabs,
    'bag-' + Number(tools)
  );
}

function responsePanel(s) {
  const { options, targets, reason } = s.pending;
  const buttons = options.flatMap((c) =>
    c === '嫁祸卡'
      ? targets.map((id) => key('respond', '嫁祸给' + name(s.players[id]), c + ',' + id))
      : [key('respond', '使用 ' + c, c, 'mp-gold')]
  );
  return section(
    '遭遇事件 · 是否反制？',
    `<div class="mp-note">${reason}</div>` +
      kv(...options.map((c) => descRow(c, cards[c][2]))) +
      group(...buttons),
    key('respond', '不用卡')
  );
}

function discardPanel(s) {
  const list = [...s.players[0].hand, s.discards[0]];
  return section(
    '卡片已满 · 选一张弃掉',
    `<div class="mp-note">新抽到 <b>${list[15]}</b>（${cards[list[15]][2]}），请从 16 张中选一张弃置。</div>` +
      '<div class="mp-discard-grid">' +
      list
        .map((c, i) =>
          key(
            'discard',
            `<span>${i === 15 ? '<em>新</em>' : ''}${c}</span><small>${cards[c][1]}券</small>`,
            i,
            i === 15 ? 'mp-gold' : ''
          )
        )
        .join('') +
      '</div>',
    ''
  );
}

function targets(s, ui) {
  if (ui.card === '机器娃娃') {
    const me = s.players[0];
    const t = board(s)[me.pos];
    const tiles = board(s);
    return section(
      '机器娃娃 · 选择清扫方向',
      `<div class="mp-note">选择要派出的岔路方向，机器娃娃将沿该方向走 9 步并清空沿途陷阱、神明、恶人、恶犬与宝箱。</div>` +
        '<div class="mp-route-list">' +
        choices(s, me)
          .map((i) => {
            const a = tiles[i];
            const [x, y] = gridPoint(t),
              [tx, ty] = gridPoint(a);
            const arrow = icon('<path d="M2 10H18M11 3l7 7-7 7"/>', (Math.atan2(ty - y, tx - x) * 180) / Math.PI);
            const swept = previewClearRoad(s, me, i);
            const summary = swept.cleared.length
              ? '将清除：' + swept.cleared.slice(0, 4).join('、') + (swept.cleared.length > 4 ? ` 等 ${swept.cleared.length} 项` : '')
              : '前 9 步沿途无障碍';
            return key(
              'fire',
              `<span class="mp-dir-ico">${arrow}</span><span class="mp-dir-info"><b>往 ${location(s, a)} 方向</b><span class="mp-dir-dest">${summary}</span></span>`,
              i,
              'mp-dir-btn'
            );
          })
          .join('') +
        '</div>',
      key('open', '返回背包', 'hand') + close,
      'mp-low mp-route'
    );
  }
  if (ui.card === '改建卡')
    return section(
      ui.card,
      `<div class="mp-note">${cards[ui.card][2]}</div>` + businessChoices(s, board(s)[ui.tile]),
      key('open', '返回背包', 'hand') + close
    );
  const kind = cards[ui.card][0];
  const buttons =
    kind === 'steps'
      ? [1, 2, 3, 4, 5, 6].map((i) => key('fire', i + ' 步', i))
      : kind === 'stock'
        ? stocks.map((n, i) => key('fire', n, i, '', !cardAllowed(s, s.market[i])))
        : kind === 'enemy' || kind === 'actor'
          ? s.players
              .slice(kind === 'actor' ? 0 : 1)
              .filter((p) => !p.out)
              .map((p) => {
                const alreadyStay = ui.card === '停留卡' && !!p.stay;
                return key(
                  'fire',
                  (p.id ? name(p) : '自己') +
                    ' · ' +
                    (ui.card === '抢夺卡' ? items(p).length + ' 件' : fmt(p.cash)) +
                    (alreadyStay ? '（已停留）' : ''),
                  p.id,
                  '',
                  (ui.card === '抢夺卡' && !items(p).length) || alreadyStay
                );
              })
          : [
              ...s.players
                .filter((p) => !p.out && !p.hospital && !p.jail && !p.hotel)
                .map((p) => key('warpActor', '传送' + name(p), p.id)),
              key('aim', '神明或陷阱', 'object'),
              key('aim', '移动恶人', 'roamer'),
              key('aim', '迁移建筑', 'building'),
            ];
  if (kind === 'actor' || ui.card === '陷害卡') {
    for (const r of s.roamers) {
      if (r.kind === '恶犬') continue;
      const alreadyStay = ui.card === '停留卡' && !!r.stay;
      buttons.push(
        key(
          'roamer',
          r.kind + ' · ' + tileLabel(board(s)[r.pos]) + (alreadyStay ? '（已停留）' : ''),
          r.id,
          '',
          alreadyStay
        )
      );
    }
  }
  return section(
    ui.card,
    `<div class="mp-note">${cards[ui.card][2]}</div>` +
      (kind === 'steps' ? `<div class="mp-steps-pick">${buttons.join('')}</div>` : group(...buttons)),
    key('open', '返回背包', 'hand') + close
  );
}

function branchLandings(s, firstId) {
  const limit = Math.max(1, s.left || 1);
  const me = s.players[s.turn];
  const startPos = me.pos;
  const walking = me.dice === 1 && !me.engineer;
  const initBombs = (me.bombs || []).slice();
  const hasPeerAt = (pos) => s.players.some((q) => !q.out && q.id !== me.id && q.pos === pos);
  const queue = [{ pos: firstId, prev: startPos, step: 1, bombs: initBombs }];
  const seen = new Set([`${firstId}:${startPos}:1:${initBombs.join(',')}`]);
  const landings = [];
  const seenLand = new Set();
  while (queue.length) {
    const cur = queue.shift();
    const peerHere = hasPeerAt(cur.pos);
    let bomb = false;
    const nextBombs = [];
    for (const timer of cur.bombs) {
      if (timer <= 1) bomb = true;
      else if (!peerHere) nextBombs.push(timer - 1);
    }
    if (!bomb && s.traps[cur.pos] === '定时炸弹') nextBombs.push(38);
    const dog = !bomb && walking && s.roamers.some((r) => r.kind === '恶犬' && r.pos === cur.pos);
    const blocked = !bomb && !dog && s.traps[cur.pos] === '路障';
    const stopKind = bomb ? 'bomb' : dog ? 'dog' : blocked ? 'block' : '';
    if (stopKind || cur.step >= limit) {
      const k = `${cur.pos}:${stopKind}`;
      if (!seenLand.has(k)) {
        seenLand.add(k);
        landings.push({ id: cur.pos, blocked, stopKind, step: cur.step });
      }
      continue;
    }
    const exits = choices(s, { pos: cur.pos, prev: cur.prev, reverse: false });
    if (!exits.length) {
      const k = `${cur.pos}:`;
      if (!seenLand.has(k)) {
        seenLand.add(k);
        landings.push({ id: cur.pos, blocked: false, stopKind: '', step: cur.step });
      }
      continue;
    }
    for (const nextId of exits) {
      const sk = `${nextId}:${cur.pos}:${cur.step + 1}:${nextBombs.join(',')}`;
      if (!seen.has(sk)) {
        seen.add(sk);
        queue.push({ pos: nextId, prev: cur.pos, step: cur.step + 1, bombs: nextBombs });
      }
    }
  }
  return landings;
}

function landingBrief(s, tileId) {
  const tiles = board(s);
  const tile = tiles[tileId];
  const lot = s.plots[tileId];
  const me = s.players[s.turn];
  const b = badgeForTile(s, tileId);
  const tag = b ? ` · ${b.label}` : '';
  if (isProperty(tile)) {
    if (!lot) return `${tileLabel(tile)}（${tile.plaza ? '商业无主' : '无主'} ¥${fmt(value(s, tile))}）${tag}`;
    if (lot.owner === me.id) {
      const st = lot.loan ? '已抵押' : lot.closed ? '查封中' : '自家';
      return `${tileLabel(tile)}（${st}）${tag}`;
    }
    const owner = s.players[lot.owner];
    if (allied(me, owner)) return `${tileLabel(tile)}（${name(owner)} · 同盟免租）${tag}`;
    if (lot.loan || lot.closed) return `${tileLabel(tile)}（${name(owner)} · 免租）${tag}`;
    if (lot.type === 'hotel' || lot.type === 'mall') return `${tileLabel(tile)}（${name(owner)}的${sites[lot.type]}）${tag}`;
    const toll = rent(s, tile, me);
    return `${tileLabel(tile)}（${name(owner)}${toll ? ` · 租 ¥${fmt(toll)}` : ' · 免租'}）${tag}`;
  }
  if (s.cleared?.[tileId]) return `${tileLabel(tile)}（已清空）${tag}`;
  return `${tileLabel(tile)}${tag}`;
}

function route(s) {
  const t = here(s);
  const tiles = board(s);
  return section(
    '岔路选向 · 余 ' + s.left + ' 步',
    '<div class="mp-route-list">' +
      choices(s)
        .map((i) => {
          const a = tiles[i];
          const [x, y] = gridPoint(t),
            [tx, ty] = gridPoint(a);
          const arrow = icon('<path d="M2 10H18M11 3l7 7-7 7"/>', (Math.atan2(ty - y, tx - x) * 180) / Math.PI);
          const b = badgeForTile(s, i);
          const landings = branchLandings(s, i);
          let destLine = '';
          const stopPrefix = (k) =>
            k === 'bomb' ? '炸弹将在此格引爆' : k === 'dog' ? '遇恶犬停在' : k === 'block' ? '遇路障停在' : '本次停在';
          const stopSuffix = (k) => (k === 'bomb' ? '(引爆)' : k === 'dog' ? '(恶犬)' : k === 'block' ? '(路障)' : '');
          if (s.left <= 1) {
            const firstKind = landings[0]?.stopKind || '';
            destLine = `${firstKind ? stopPrefix(firstKind) : '本次将停此格'} · ${landingBrief(s, i)}`;
          } else if (landings.length === 1) {
            const land = landings[0];
            destLine = `${stopPrefix(land.stopKind)}：${landingBrief(s, land.id)}`;
          } else if (landings.length > 1) {
            const list = landings
              .slice(0, 3)
              .map((l) => tileLabel(tiles[l.id]) + stopSuffix(l.stopKind))
              .join(' / ');
            destLine = `途中另有岔路，可停：${list}${landings.length > 3 ? ' 等' : ''}`;
          }
          return key(
            'step',
            `<span class="mp-dir-ico">${arrow}</span><span class="mp-dir-info"><b>${location(s, a)}</b><span class="mp-dir-dest">${destLine}</span>${b && s.left > 1 ? `<em>第一步有${b.title}</em>` : ''}</span>`,
            i,
            'mp-dir-btn'
          );
        })
        .join('') +
      '</div>',
    '',
    'mp-low mp-route'
  );
}

export function prompt(s) {
  if (s.pending) return 'respond';
  if (s.discards) return 'discard';
  if (s.phase === 'over') return 'over';
  if (s.auction) return s.auction.queue[0] === 0 ? 'auction' : '';
  if (s.turn || (s.players[0].sleepwalk && s.phase !== 'arcade')) return '';
  if (s.phase === 'move') return choices(s).length > 1 ? 'route' : '';
  return ['ready', 'end', 'skip', 'stay'].includes(s.phase) ? '' : s.phase;
}

function statusPanel(s, ui) {
  const p = s.players[ui.player] || s.players[0];
  const entries = [];
  if (p.god) {
    const evil = badGod(p.god);
    entries.push({
      title: p.god,
      badge: (evil ? '恶神' : '善神') + ' · 剩 ' + p.days + ' 天',
      desc: gods[p.god],
      hint: evil ? '可用「送神卡」送走，遇恶神也可提前留「嫁祸卡」转嫁。' : '',
      tone: evil ? 'evil' : 'god',
    });
  }
  if (p.bombs?.length) {
    entries.push({
      title: '定时炸弹',
      badge: '余 ' + p.bombs.join('、') + ' 步',
      desc: '再走满倒计时步数就会引爆，毁车、住院 5 天并拆脚下房子 1 层。',
      hint: '走路擦肩经过别人会自动甩给对方；也可用「送神卡」提前拆掉。',
      tone: 'bad',
    });
  }
  if (p.hospital) entries.push({ title: '住院', badge: '剩 ' + p.hospital + ' 天', desc: '养伤期间跳过回合，不可收租，也不能参与拍卖。', tone: 'bad' });
  if (p.jail) entries.push({ title: '坐牢', badge: '剩 ' + p.jail + ' 天', desc: '服刑期间跳过回合，不可收租，也不能参与拍卖。', tone: 'bad' });
  if (p.hotel) entries.push({ title: '旅馆住宿', badge: '剩 ' + p.hotel + ' 天', desc: '在对手大旅馆留宿期间跳过回合。', tone: 'bad' });
  if (p.sleep) entries.push({ title: '冬眠', badge: '剩 ' + p.sleep + ' 天', desc: '休眠期间跳过回合，暂停收租与拍卖。', tone: 'bad' });
  if (p.sleepwalk) entries.push({ title: '梦游', badge: '剩 ' + p.sleepwalk + ' 天', desc: '自动行走且不触发买地、收租与交易。', tone: 'bad' });
  if (p.slow) entries.push({ title: '乌龟卡', badge: '剩 ' + p.slow + ' 回合', desc: '掷骰固定只走 1 步。', tone: 'bad' });
  if (p.stay) entries.push({ title: '停留', badge: '下回合', desc: '原地停留一回合，并再次触发当前格效果。', tone: 'bad' });
  if (p.engineer) entries.push({ title: '工程车', badge: '剩 ' + p.engineer + ' 回合', desc: '固定掷单骰，停在对手房子上时自动拆掉 1 层。', tone: 'good' });
  if (p.ride) {
    const car = p.dice === 3;
    entries.push({
      title: car ? '汽车' : '机车',
      badge: '永久装备',
      desc: `每次行动可自选掷 1–${p.dice} 颗骰子，遇恶犬直接撞飞；踩雷或中飞弹会毁车。`,
      tone: 'good',
    });
  }
  if (p.allyDays && s.players[p.ally]) {
    entries.push({
      title: '同盟 · ' + name(s.players[p.ally]),
      badge: '剩 ' + p.allyDays + ' 天',
      desc: '互免过路费与加油费，连锁店收益共享；互相攻击会立刻解盟。',
      tone: 'good',
    });
  }
  if (p.free) entries.push({ title: '免租', badge: '生效中', desc: '下次踩到对手地产可免付一次过路费。', tone: 'good' });
  if (p.pardon) entries.push({ title: '免罪', badge: '生效中', desc: '下次被陷害或判罚入狱时自动免罪。', tone: 'good' });
  if (p.revenge) entries.push({ title: '复仇', badge: '生效中', desc: '下次遭到对手攻击卡或飞弹打击时自动反击对方。', tone: 'good' });
  const body = entries.length
    ? entries
        .map(
          (e) => `<div class="mp-god-card mp-god-card-${e.tone || 'good'}">
          <div class="mp-god-top"><strong>${e.title}</strong><i>${e.badge}</i></div>
          <p>${e.desc}</p>${e.hint ? `<p class="mp-god-hint">${e.hint}</p>` : ''}</div>`
        )
        .join('')
    : '<div class="mp-note">当前没有任何特殊状态，可自由行动。</div>';
  return section(
    name(p) + ' · 当前状态',
    body,
    key('locate', '定位位置', p.id) + key('player', '查看资产', p.id) + close,
    '',
    '',
    'status-' + p.id
  );
}

function godPanel(s) {
  const me = s.players[0];
  const cardOf = (p) => {
    const evil = badGod(p.god);
    const tip =
      p.id === 0 && evil
        ? me.hand.includes('送神卡')
          ? '<p class="mp-god-hint">掷骰前可用送神卡送走。</p>'
          : '<p class="mp-god-hint">停在道具屋可买「送神卡」送走；下次遇恶神也可用嫁祸卡。</p>'
        : '';
    return `<div class="mp-god-card ${evil ? 'mp-god-card-evil' : 'mp-god-card-god'}">
      <div class="mp-god-top"><strong>${name(p)} · ${p.god}</strong><i>${evil ? '恶神' : '善神'} · 剩 ${p.days} 天</i></div>
      <p>${gods[p.god]}</p>${tip}</div>`;
  };
  const active = s.players.filter((p) => !p.out && p.god);
  const body = active.length
    ? active.map(cardOf).join('')
    : '<div class="mp-note">当前还没有神明或恶魔附身，路过地图上的神明或使用请神卡即可附身 7 天。</div>';
  const openHand =
    me.god && badGod(me.god) && s.turn === 0 && !me.sleepwalk && s.phase === 'ready' && me.hand.includes('送神卡')
      ? key('open', '打开背包甩掉', 'hand', 'mp-primary')
      : '';
  return section('当前附身神明', body, openHand + close);
}

function diceFaceSvg(n) {
  const dots = {
    1: [[12, 12]],
    2: [[7.5, 7.5], [16.5, 16.5]],
    3: [[7, 7], [12, 12], [17, 17]],
  }[n] || [[12, 12]];
  return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/>${dots.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.6" fill="currentColor" stroke="none"/>`).join('')}</svg>`;
}

export function panel(s, ui) {
  const me = s.players[0],
    t = here(s),
    fee = fare(s, t);
  switch (ui.panel || (s.pending || s.discards ? prompt(s) : s.auction ? 'auction' : prompt(s))) {
    case 'respond':
      return responsePanel(s);
    case 'discard':
      return discardPanel(s);
    case 'dice': {
      const max = maxDice(me);
      return section(
        me.dice === 3 ? '驾驶汽车 · 选骰子' : '骑乘机车 · 选骰子',
        '<div class="mp-form-tip">决定本回合前进节奏（最多 ' + max + ' 颗）</div>' +
          '<div class="mp-dice-pick">' +
          Array.from({ length: max }, (_, i) =>
            key('dice', diceFaceSvg(i + 1) + `<b>${i + 1} 颗</b><small>走 ${i + 1}–${(i + 1) * 6} 步</small>`, i + 1, i + 1 === max ? 'mp-gold' : '')
          ).join('') +
          '</div>',
        close
      );
    }
    case 'remove':
      return section('送神卡 · 选择目标', group(key('clean', '送走恶神', 'god', 'mp-gold'), key('clean', '解除炸弹', 'bomb')));
    case 'demolish':
      return section('拆屋卡 · 选择效果', group(key('demolish', '拆除建筑', 1, 'mp-gold'), key('demolish', '清除陷阱', 0)));
    case 'arcade':
      return arcadePanel(section, t.game);
    case 'company':
    case 'subscription':
      return subscription(s, section, s.phase === 'company');
    case 'auction':
      return auctionPanel(s);
    case 'lottery':
      return lotteryPanel(s);
    case 'steal': {
      const rival = s.players[ui.player];
      return section(
        '挑选' + name(rival) + '的背包',
        '<div class="mp-cards mp-stock">' +
          items(rival)
            .map((c, i) =>
              key(
                'steal',
                cardLabel(c, { showPrice: false }) + '<small>' + cards[c][2] + '</small>',
                i,
                '',
                equipment.includes(c) && quantity(me, c) >= 9
              )
            )
            .join('') +
          '</div>',
        key('pickRival', '重选对手') + close
      );
    }
    case 'gods':
      return godPanel(s);
    case 'roamers':
      return roamerPanel(s);
    case 'status':
      return statusPanel(s, ui);
    case 'rules':
      return guide(ui, section);
    case 'setup':
      return setup(ui);
    case 'confirm':
      return section(
        '放弃本局重开',
        '<div class="mp-note">开新局会替换当前进度，历史战绩仍会保留。</div>',
        key('new', '确认重开', '', 'mp-primary') + close
      );
    case 'exchange':
      return exchangePanel(s, ui, section, close);
    case 'surrender':
      return section(
        '向死神投降',
        '<div class="mp-note">放弃本回合，死神附身 13 天：每回合丢弃卡片与道具，另付 3,000 乘物价。</div>',
        key('surrender', '确认投降', '', 'mp-primary') + close
      );
    case 'more': {
      const cal = calendar(s.day);
      const modeText =
        s.mode === 'time' ? s.limit + ' 天限时赛' : s.mode === 'goal' ? fmt(s.target) + ' 资产赛' : '无限期破产制';
      const hasBid = incomingOffer(s);
      return section(
        '更多',
        `<div class="mp-kpi mp-kpi-grid">
          <div><small>${maps[s.map].name}</small><b>${modeText}</b></div>
          <div><small>物价指数</small><b>${index(s)} 倍</b></div>
          <div><small>乐透奖池</small><b>${fmt(s.lottery.pool)}</b></div>
          <div><small>本局最高 · 距月结 ${cal.left} 天</small><b>${fmt(s.peak)}</b></div>
        </div>` +
          (partners(s).length
            ? key('partner', hasBid ? '交易公告栏 · 有新报价' : '交易公告栏', 0, (hasBid ? 'mp-gold ' : '') + 'mp-banner-btn')
            : '') +
          group(
            key('open', '新闻回顾', 'log'),
            key('open', '重新开局', 'setup'),
            ...(!s.turn && s.phase === 'ready' && !me.sleepwalk && me.god !== '死神'
              ? [key('open', '投降召唤死神', 'surrender', 'mp-danger-key')]
              : [])
          )
      );
    }
    case 'log':
      return logPanel(s, ui);
    case 'player':
      return assets(s, ui);
    case 'stocks':
      return market(s, ui, section, canManage(s));
    case 'hand':
      return hand(s, ui);
    case 'shop':
      return shop(s, ui, section, companyLink(s));
    case 'targets':
      return targets(s, ui);
    case 'detail':
      return offer(s, board(s)[ui.tile], ui);
    case 'offer':
      return offer(s, t);
    case 'route':
      return route(s);
    case 'bank': {
      const interestText = me.loanDebt
        ? '借款中停发存息'
        : '月息 10% · ' + calendar(s.day).left + ' 天后月结';
      return section(
        sites.bank + (s.left ? ' · 路过' : ' · 停留'),
        `<div class="mp-bank-head">
          <div class="mp-kpi"><div><small>现金</small><b>${fmt(me.cash)}</b></div><div><small>存款</small><b>${fmt(me.bank)}</b></div></div>
          <div class="mp-bank-sub">${interestText}</div>
        </div>` +
          '<div class="mp-bank-quick">' +
          [1000, 5000, 0].map((n) => key('bank', n ? '存 ' + fmt(n) : '全存', n || me.cash, '', !me.cash || me.cash < n)).join('') +
          [1000, 5000, 0].map((n) => key('bank', n ? '取 ' + fmt(n) : '全取', -(n || me.bank), '', !me.bank || me.bank < n)).join('') +
          '</div>' +
          '<div class="mp-transfer"><input data-field-key="bank-amount" aria-label="自定金额" inputmode="numeric" type="text" placeholder="输入整数金额" autocomplete="off">' +
          key('transfer', '存入', 'deposit', '', !me.cash) +
          key('transfer', '取出', 'withdraw', '', !me.bank) +
          (!s.left ? key('transfer', '还款', 'repay', '', !me.loanDebt || (!me.cash && !me.bank)) : '') +
          '</div>' +
          (bankMode(s) === 'passBank'
            ? '<div class="mp-form-tip">路过仅支持存取款，停留银行才可贷款与还款</div>'
            : loanPanel(s, me) + companyLink(s)),
        done,
        'mp-bank-sheet',
        '',
        'bank',
        'bank'
      );
    }
    case 'travel':
      return section(
        tileLabel(t),
        companyLink(s) + itinerary(s, t, ui) + (me.cash < fee ? '<div class="mp-form-tip">现金不足，无法购票</div>' : ''),
        key('travel', '前往' + tileLabel(board(s)[destination(t, ui)]), destination(t, ui), 'mp-primary', me.cash < fee) + done,
        '',
        '',
        'travel',
        t.kind
      );
    case 'magicResult': {
      const r = ui.magicReport;
      if (!r?.items?.length) return '';
      if (r.kind === 'lottery') {
        const numText = String(r.number).padStart(2, '0');
        const meWon = r.won && r.winnerId === 0;
        const ticketHtml = r.myTickets?.length
          ? r.myTickets
              .map(
                (num) =>
                  `<span class="mp-lotto-num${num === r.number ? ' is-hit' : ''}">${String(num).padStart(2, '0')} 号</span>`
              )
              .join('')
          : '<span class="mp-lotto-none">本期未购票</span>';
        const outcomeHtml = r.won
          ? `<div class="mp-lotto-outcome is-win"><em>${meWon ? '恭喜你中头奖' : '头奖得主 · ' + r.winner}</em><strong>${fmt(r.pool)}</strong><small>奖金已直接存入现金</small></div>`
          : `<div class="mp-lotto-outcome"><em>本期无人中奖</em><strong>奖池 ${fmt(r.pool)}</strong><small>奖金与号码自动滚存至下月 15 日</small></div>`;
        const divHtml = r.dividends?.length
          ? secHd('本月股东分红结算') +
            kv(
              ...r.dividends.map((d) =>
                row(
                  d.who,
                  `<span class="${d.amount > 0 ? 'mp-good-txt' : 'mp-bad-txt'}">${d.amount > 0 ? '+' : '-'}${fmt(Math.abs(d.amount))}</span>`
                )
              )
            )
          : '';
        const giftHtml = r.chairmanGift
          ? kv(
              row(
                '猫掌百货董事长礼',
                r.chairmanGift.card
                  ? `${r.chairmanGift.who}获赠「${r.chairmanGift.card}」`
                  : `${r.chairmanGift.who}获赠 1 张卡片`
              )
            )
          : '';
        return section(
          r.title,
          `<div class="mp-lotto-stage">
            <span class="mp-lotto-kicker">本期开奖号码</span>
            <div class="mp-lotto-ball${r.won ? ' is-win' : ''}"><b>${numText}</b><small>号</small></div>
            ${outcomeHtml}
          </div>` +
            kv(
              row('你的选号', `<span class="mp-lotto-picks">${ticketHtml}</span>`),
              row('本期售出', r.soldCount ? '共 ' + r.soldCount + ' 注' : '本期无人购票')
            ) +
            divHtml +
            giftHtml,
          key('close', meWon ? '开心领奖 · 继续' : '知道了 · 继续', '', 'mp-primary'),
          'mp-magic-result mp-lottery-draw',
          '',
          'lottery-draw',
          'lottery'
        );
      }
      if (r.kind === 'monthEnd') {
        const interestText =
          r.myInterest < 0
            ? '当前有未还贷款，本月停发存息'
            : r.myInterest > 0
              ? '存款利息 +' + fmt(r.myInterest)
              : '本月无存款利息';
        const rankHtml = kv(
          ...(r.rows || []).map((it) => {
            const noteStr = it.out
              ? '已破产'
              : it.interest < 0
                ? '借款停息'
                : it.interest > 0
                  ? '存息 +' + fmt(it.interest)
                  : '无存息';
            return row(
              `<span class="mp-rank-num ${it.rank === 1 && !it.out ? 'is-top' : ''}">#${it.rank}</span>${portrait(it.id)}${it.who}`,
              `<span class="mp-month-val"><b>${it.out ? '已破产' : fmt(it.worth)}</b><small>${noteStr}</small></span>`
            );
          })
        );
        return section(
          r.title,
          `<div class="mp-ceremony-hero is-${r.myInterest > 0 ? 'good' : 'gold'}">
            <span class="mp-lotto-kicker">第 ${r.month} 月银行结算（月息 10%）</span>
            <strong>${interestText}</strong>
            <small>道具屋已全量补货 · 地图宝箱与礼物格已刷新</small>
          </div>` +
            secHd('本月资产排行') +
            rankHtml,
          key('close', '收下简报 · 进入下月', '', 'mp-primary'),
          'mp-magic-result mp-month-end',
          '',
          'month-end',
          'bank'
        );
      }
      if (r.kind === 'eventCard') {
        const lines = r.lines || r.items;
        const joined = lines.join(' ');
        const isBad =
          r.harmful ||
          /-\d|住院|入狱|坐牢|住宿|冬眠|沉睡|梦游|滞留|停留|爆胎|慢\s*\d|死神|衰神|穷神|恶魔|罚款|变卖|拍卖|失火|毁车|吹坏|修缮|迷失|掉头|遗失|扣|跌停|休市|停牌|挤兑/.test(
            joined
          );
        const isGood =
          !isBad &&
          (/\+\d|获赠|获得|理赔|中奖|汇款|福星|财神|福神|天使|土地公|涨停|补贴|红利|分红|免租|新车|顺风车|翻新|加盖|特赦|提前出院/.test(
            joined
          ) ||
            r.eventKind === 'chance');
        const tone = isBad ? 'bad' : isGood ? 'good' : 'gold';
        const mood = r.eventKind === 'news' ? (isBad ? '利空' : isGood ? '利好' : '快讯') : isBad ? '凶' : isGood ? '吉' : '运';
        const firstIco = classifyLog(lines[0] || '').ico;
        const head = r.headline || '';
        const cleaned = lines
          .map((line) => {
            if (!head) return line;
            for (const pre of ['你 · ' + head + '，', '你 · ' + head + '：', head + '，', head + '：']) {
              if (line.startsWith(pre)) return line.slice(pre.length);
            }
            if (line === '你 · ' + head || line === head) return '';
            return line;
          })
          .filter(Boolean);
        const bodyLines = cleaned.length ? cleaned : lines;
        const bodyHtml = bodyLines
          .map((line, li) => `<p class="${li ? 'mp-fate-extra' : 'mp-fate-main'}">${highlightLogText(line)}</p>`)
          .join('');
        const icoKind = r.eventKind === 'news' ? 'news' : r.eventKind === 'chance' ? 'chance' : 'fate';
        return section(
          r.tag,
          `<div class="mp-event-stage is-${tone}">
            <div class="mp-event-top">
              <span class="mp-event-ico" aria-hidden="true">${LOG_ICONS[firstIco]}</span>
              <strong>${r.headline || r.tag}</strong>
              <em>${mood}</em>
            </div>
            <div class="mp-event-copy">${bodyHtml}</div>
          </div>`,
          key('close', '知道了 · 继续', '', 'mp-primary'),
          'mp-magic-result mp-event-card',
          '',
          'event-card',
          icoKind
        );
      }
      if (r.kind === 'bankrupt') {
        return section(
          r.title,
          `<div class="mp-ceremony-hero is-bad">
            <span class="mp-lotto-kicker">资金耗尽 · 资产清算</span>
            <strong>${portrait(r.seatId)}${r.who} 破产出局</strong>
            <small>名下地产全部收回，本人化为乞丐游荡街头</small>
          </div>` +
            kv(
              row('股票清算入奖池', r.stockPool ? '+' + fmt(r.stockPool) : '无持股'),
              row('收回名下地产', r.landCount ? r.landCount + ' 处' : '无地产'),
              row('场上剩余竞争者', r.aliveCount + ' 位')
            ),
          key('close', '知道了 · 继续', '', 'mp-primary'),
          'mp-magic-result mp-bankrupt-card',
          '',
          'bankrupt',
          'news'
        );
      }
      if (r.kind === 'auctionResult') {
        const meWon = r.sold && r.winnerId === 0;
        const heroTitle = r.sold
          ? (meWon ? '恭喜你拍得 ' : r.winner + ' 拍得 ') + r.landmark
          : r.landmark + ' 本次流拍';
        const heroSub = r.sold
          ? '成交价 ' + fmt(r.price) + (r.caster ? ' · 拍卖款归' + r.caster : '')
          : r.caster
            ? '流拍地产已归还原地主'
            : '保留原有建筑，重新开放购买';
        return section(
          r.title,
          `<div class="mp-ceremony-hero is-${r.sold ? (meWon ? 'good' : 'gold') : 'gold'}">
            <span class="mp-lotto-kicker">${r.sold ? '落槌成交' : '无人应价'}</span>
            <strong>${heroTitle}</strong>
            <small>${heroSub}</small>
          </div>` +
            kv(
              row('拍卖地块', r.landmark + (r.level ? ' · Lv.' + r.level : '')),
              row(r.sold ? '成交价格' : '结果', r.sold ? fmt(r.price) : '流拍待售')
            ),
          key('close', meWon ? '收下产权 · 继续' : '知道了 · 继续', '', 'mp-primary'),
          'mp-magic-result mp-auction-result',
          '',
          'auction-result',
          'land'
        );
      }
      if (r.draws?.length) {
        const revealed = Math.max(1, ui.fateRevealed || 1);
        const total = r.draws.length;
        const allOpen = revealed >= total;
        const cardsHtml = r.draws
          .map((d, idx) => {
            const open = idx < revealed;
            const cardTitle = r.who.includes('、') ? d.who + ' · 第 ' + d.step + ' 张命运' : '第 ' + d.step + ' 张命运';
            if (!open) {
              return `<button type="button" class="mp-fate-card is-closed" data-mp="revealFate" data-value="${idx + 1}"><span class="mp-fate-back-ico" aria-hidden="true">${LOG_ICONS.star}</span><b>${cardTitle}</b><small>点击翻开</small></button>`;
            }
            const first = classifyLog(d.lines[0] || '');
            const joined = d.lines.join(' ');
            const isBad = /-\d|住院|入狱|坐牢|住宿|冬眠|沉睡|梦游|滞留|停留|爆胎|慢\s*\d|死神|衰神|穷神|恶魔|罚款|变卖|拍卖|失火|毁车|吹坏|修缮|迷失|掉头|遗失|扣/.test(joined);
            const isGood = !isBad && (/\+\d|获赠|获得|理赔|中奖|汇款|福星|财神|福神|天使|土地公/.test(joined) || d.lines.some((l) => classifyLog(l).tone === 'good'));
            const tone = isBad ? 'bad' : isGood ? 'good' : 'gold';
            const mood = tone === 'bad' ? '凶' : tone === 'good' ? '吉' : '运';
            const body = d.lines
              .map((line, li) => `<p class="${li ? 'mp-fate-extra' : 'mp-fate-main'}">${highlightLogText(line)}</p>`)
              .join('');
            return `<div class="mp-fate-card is-open is-${tone}"><div class="mp-fate-hd"><span class="mp-fate-idx"><i class="mp-fate-ico" aria-hidden="true">${LOG_ICONS[first.ico]}</i>${cardTitle}</span><em>${mood}</em></div>${body}</div>`;
          })
          .join('');
        const actions = allOpen
          ? key('close', r.affectedMe ? '收下命运 · 继续' : '知道了 · 继续', '', 'mp-primary')
          : key('revealFate', '翻开一张', revealed + 1, 'mp-primary') +
            key('revealFate', '全部翻开', total);
        return section(
          r.title,
          `<div class="mp-form-tip">生效对象：${r.who} · 共 ${total} 张命运卡</div><div class="mp-fate-deck">${cardsHtml}</div>`,
          actions,
          'mp-magic-result mp-fate-result',
          '',
          'magic-result',
          'magic'
        );
      }
      const rows = r.items
        .map((msg) => {
          const item = classifyLog(msg);
          return `<div class="mp-news-item is-${item.tone}"><span class="mp-news-ico" aria-hidden="true">${LOG_ICONS[item.ico]}</span><span class="mp-news-txt">${highlightLogText(msg)}</span></div>`;
        })
        .join('');
      return section(
        r.title,
        `<div class="mp-form-tip">生效对象：${r.who}</div><div class="mp-kv mp-news-list">${rows}</div>`,
        key('close', '我知道了', '', 'mp-primary'),
        'mp-magic-result',
        '',
        'magic-result',
        'magic'
      );
    }
    case 'magic':
      return section(
        '魔法屋 · 免费',
        `<div class="mp-magic-banner">
          <div><small>抽中条件</small><b>${s.magic ?? '现金最多的人'}</b></div>
          <div><small>一起生效</small><b>${magicTargets(s).map(name).join('、')}</b></div>
        </div>` +
          '<div class="mp-form-tip">住院、坐牢与命运处罚可用免罪/嫁祸卡；变卖按九折换券</div>' +
          '<div class="mp-spells">' +
          Object.entries(spells)
            .map(([id, label]) => key('spell', label, id))
            .join('') +
          '</div>',
        key('done', '离开'),
        '',
        '',
        'magic',
        'magic'
      );
    case 'jail':
    case 'hospital': {
      const hospital = s.phase === 'hospital';
      const releases = s.players
        .filter((q) => q.id && !q.out && q[s.phase])
        .map((q) =>
          key(
            'release',
            '帮' + name(q) + (hospital ? '出院' : '出狱') + ' · ' + vouchers.release + '券',
            q.id,
            'mp-gold',
            me.points < vouchers.release
          )
        );
      const full = Object.values(hires).every((h) => !available(s, h.kind));
      const offers = Object.entries(hires).filter(([, h]) => h.site === s.phase);
      const buttons = offers.map(([keyName, h]) => {
        const disabled = !available(s, h.kind) || me.points < h.fee;
        const label = hospital
          ? '雇佣' + h.kind + ' · ' + h.fee + '券'
          : `<span>保释${h.kind} <span style="white-space:nowrap">· ${h.fee}券</span></span>`;
        return key('facility', label, keyName, disabled ? '' : 'mp-gold', disabled);
      });
      return section(
        sites[s.phase] + ' · ' + me.points + ' 点券',
        '<div class="mp-note">' +
          (full
            ? '所有可雇佣的恶人都已在场，暂时无法再雇人。'
            : '出门先走一步，每天走 1–3 步，最多 8 天；同种仅雇一人，小偷可多次出手。') +
          '</div>' +
          (releases.length ? secHd(hospital ? '代办出院' : '保释玩家') + group(...releases) : '') +
          companyLink(s) +
          secHd(hospital ? '可雇佣人手' : '可保释恶人') +
          kv(...offers.map(([, h]) => descRow(h.kind, h.effect, h.fee + ' 券'))),
        buttons.join('') + key('done', '平安离开'),
        '',
        '',
        s.phase,
        s.phase
      );
    }
    case 'over':
      return section(
        s.winner === 0 ? '恭喜夺冠' : name(s.players[s.winner]) + '夺冠',
        `<div class="mp-kpi"><div><small>${maps[s.map].name}</small><b>第 ${s.day} 天</b></div><div><small>本局最高资产</small><b>${fmt(s.peak)}</b></div></div>` +
          kv(
            ...ranking(s).map((p, i) =>
              row(
                `<span class="mp-rank-num ${i === 0 ? 'is-top' : ''}">#${i + 1}</span>${portrait(p.id)}${name(p)}`,
                p.out ? '已破产' : fmt(worth(s, p))
              )
            )
          ),
        key('open', '再来一局', 'setup', 'mp-primary') + key('open', '新闻回顾', 'log')
      );
    default:
      return '';
  }
}

const LOG_ICONS = {
  dice: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="15.5" cy="15.5" r="1.4" fill="currentColor" stroke="none"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 21s6-5.4 6-10.5a6 6 0 1 0-12 0C6 15.6 12 21 12 21Z"/><circle cx="12" cy="10.5" r="2.2"/></svg>',
  blast: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 2l2.2 5.2L20 5l-2 5.5L22.5 13l-5 2 2 5.5-5.3-2.2L12 22.5l-2.2-4.2L4.5 20.5l2-5.5-5-2 4.5-2.5L4 5l5.8 2.2Z"/></svg>',
  bomb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10.5" cy="14" r="6"/><path d="M15 9.5l2.8-2.8M18 4v2.2M20.2 6.2H18"/></svg>',
  mine: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.8"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.8 5.8l2 2M16.2 16.2l2 2M18.2 5.8l-2 2M7.8 16.2l-2 2"/></svg>',
  cone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 4L5 20h14L12 4Z"/><path d="M8.5 12h7M7 16h10"/></svg>',
  robot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v3M6 8h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z"/><circle cx="9.5" cy="12.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="14.5" cy="12.5" r="1.1" fill="currentColor" stroke="none"/><path d="M9 16h6"/></svg>',
  hospital: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/></svg>',
  jail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 4v16M15 4v16M4 12h16"/></svg>',
  house: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-5.5h4V21"/></svg>',
  shop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M5 7h14l1 13H4L5 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/></svg>',
  card: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="m12 8 3 4-3 4-3-4Z"/></svg>',
  bank: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8.5 7.5 3.5 4.5 3.5-4.5M8.5 12h7m-7 3h7m-3.5-3v5.5"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l2.6 5.6L21 9.5l-4.5 4.3 1.1 6.2L12 17l-5.6 3 1.1-6.2L3 9.5l6.4-.9Z"/></svg>',
  skull: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a7.5 7.5 0 0 0-7.5 7.5c0 2.7 1.4 5 3.5 6.2V19a1.5 1.5 0 0 0 1.5 1.5h5A1.5 1.5 0 0 0 16 19v-2.3c2.1-1.2 3.5-3.5 3.5-6.2A7.5 7.5 0 0 0 12 3Z"/><circle cx="9.2" cy="11" r="1.4" fill="currentColor" stroke="none"/><circle cx="14.8" cy="11" r="1.4" fill="currentColor" stroke="none"/><path d="M10 17.5v3M14 17.5v3"/></svg>',
  cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 15h10.5a3.5 3.5 0 0 0 .4-7A5 5 0 0 0 8.2 6.8 3.8 3.8 0 0 0 7 15Z"/><path d="M12.5 15l-2 3.8h3l-1.5 3.2"/></svg>',
  paw: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="7.5" cy="8.5" r="2"/><circle cx="12" cy="6.2" r="2"/><circle cx="16.5" cy="8.5" r="2"/><path d="M12 11.2c-3.3 0-5.6 2.8-5.6 5.1 0 1.7 1.4 2.8 3 2.8 1.1 0 1.9-.5 2.6-.5s1.5.5 2.6.5c1.6 0 3-1.1 3-2.8 0-2.3-2.3-5.1-5.6-5.1Z"/></svg>',
  mask: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 8c3-2 6-2 9 0 3-2 6-2 9 0v5c0 4-3.5 7-9 7s-9-3-9-7V8Zm5 4a1.6 1.6 0 1 0 0 3.2A1.6 1.6 0 0 0 8 12Zm8 0a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Z"/></svg>',
  news: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 8h8M8 12h5M8 16h8"/></svg>',
};

function classifyLog(msg) {
  if (/掷出\s*\d+/.test(msg)) return { ico: 'dice', tone: 'mute', routine: true };
  if (/到达\s*·/.test(msg)) return { ico: 'pin', tone: 'mute', routine: true };
  // Match shop buying/selling & receiving cards/items FIRST so card names inside 「...」 never trigger blast/bomb icons!
  if (/购入|出售|回收|变卖/.test(msg)) return { ico: 'shop', tone: 'gold', routine: false };
  if (/研发完成/.test(msg)) return { ico: 'star', tone: 'good', routine: false };
  if (/获得\s*「|获赠/.test(msg)) return { ico: 'star', tone: 'good', routine: false };
  if (/住院|出院|医院|病房/.test(msg)) return { ico: 'hospital', tone: 'bad', routine: false };
  if (/坐牢|入狱|出狱|保释|监狱|刑期/.test(msg)) return { ico: 'jail', tone: 'bad', routine: false };
  if (/踩中|被炸|引爆|飞弹|核子|爆炸|毁车|拆屋|夷平|破产/.test(msg)) return { ico: 'blast', tone: 'bad', routine: false };
  if (/定时炸弹|炸弹/.test(msg)) return { ico: 'bomb', tone: 'bad', routine: false };
  if (/地雷/.test(msg)) return { ico: 'mine', tone: 'bad', routine: false };
  if (/路障/.test(msg)) return { ico: 'cone', tone: 'gold', routine: false };
  if (/机器娃娃/.test(msg)) return { ico: 'robot', tone: 'gold', routine: false };
  if (/恶犬/.test(msg)) return { ico: 'paw', tone: 'bad', routine: false };
  if (/小偷|强盗|流氓|间谍/.test(msg)) return { ico: 'mask', tone: 'bad', routine: false };
  if (/死神/.test(msg)) return { ico: 'skull', tone: 'evil', routine: false };
  if (/衰神|穷神|恶魔/.test(msg)) return { ico: 'cloud', tone: 'evil', routine: false };
  if (/财神|福神|天使|土地公/.test(msg)) return { ico: 'star', tone: 'god', routine: false };
  if (/宝箱|礼物|获赠/.test(msg)) return { ico: 'star', tone: 'good', routine: false };
  if (/买下|加盖|收租|过路费|成交|拍卖|改建|赎回|抵押|连锁|接手/.test(msg)) return { ico: 'house', tone: 'gold', routine: false };
  if (/存入|取出|存款|贷款|还款|买入|卖出|认购|分红|发息|收息|奖池|中奖|彩票|点券|现金|涨|跌|股|返还|补贴|红利|汇款/.test(msg)) return { ico: 'bank', tone: 'gold', routine: false };
  if (/使用|施放|魔法|清扫|同盟|送神|免租|免罪|复仇|嫁祸|研发|抽到/.test(msg)) return { ico: 'card', tone: 'gold', routine: false };
  if (/获得/.test(msg)) return { ico: 'star', tone: 'good', routine: false };
  return { ico: 'news', tone: 'gold', routine: false };
}

function highlightLogText(msg) {
  return msg.replace(/(?<!\d)(\d{3,})(?!\d)/g, (_, n) => '<b>' + fmt(Number(n)) + '</b>');
}

function logPanel(s, ui) {
  const showAll = ui.logTab === 1;
  const parsed = s.log.map((msg) => ({ msg, ...classifyLog(msg) }));
  const major = parsed.filter((item) => !item.routine);
  const list = showAll || !major.length ? parsed : major;
  const tabs = seg([
    key('logTab', '重点大事 (' + major.length + ')', 0, !showAll ? 'mp-gold' : ''),
    key('logTab', '全部动态 (' + parsed.length + ')', 1, showAll ? 'mp-gold' : ''),
  ]);
  const feed = list.length
    ? '<div class="mp-kv mp-news-list">' +
      list
        .map(
          (item) =>
            '<div class="mp-news-item is-' + item.tone + (item.routine ? ' is-routine' : '') + '"><span class="mp-news-ico" aria-hidden="true">' + LOG_ICONS[item.ico] + '</span><span class="mp-news-txt">' + highlightLogText(item.msg) + '</span></div>'
        )
        .join('') +
      '</div>'
    : '<div class="mp-empty">暂无动态记录</div>';
  return section('新闻回顾', feed, close, 'mp-log-sheet', tabs, 'log-' + Number(showAll), 'news');
}

function lotteryPanel(s) {
  const { pool, tickets } = s.lottery,
    p = s.players[0];
  const count = Object.values(tickets).filter((id) => !id).length;
  const allowed = !s.turn && s.phase === 'lottery' && !p.sleepwalk;
  const hint = p.cash < 1000 ? '现金不足 1,000' : '点号码立购，每停限一张；空奖时号码与奖池滚存';
  const buttons = Array.from({ length: 36 }, (_, i) => {
    const n = i + 1,
      owner = tickets[n];
    return key(
      'ticket',
      '<b>' + n + '</b>' + (owner == null ? '' : `<small>${owner === 0 ? '你' : '电' + owner}</small>`),
      n,
      owner === 0 ? 'mp-mine' : owner != null ? 'mp-taken' : '',
      !allowed || p.cash < 1000 || owner != null
    );
  });
  const c = calendar(s.day),
    days = c.date < 15 ? 15 - c.date : c.days - c.date + 15;
  return section(
    '彩票屋 · 每月 15 日开奖',
    `<div class="mp-kpi">
      <div><small>本期奖池 · ${days} 天后开奖</small><b>${fmt(pool)}</b></div>
      <div><small>单注 1,000 · 已购 ${count} 张</small><b>${fmt(p.cash)}</b></div>
    </div>` +
      '<div class="mp-numbers">' +
      buttons.join('') +
      '</div>' +
      '<div class="mp-form-tip">' +
      hint +
      '</div>',
    key('done', '离开彩票屋'),
    '',
    '',
    'lottery',
    'lottery'
  );
}

function loanPanel(s, p) {
  const limit = loanLimit(s, p);
  return (
    '<div class="mp-loan-card">' +
    secHd('免息贷款 · 90 天', '放款进存款，可追加') +
    kv(
      chairman(s, 6)?.id === p.id ? row('银行董事长特权', '额度 +10,000') : '',
      s.loanResume > s.day ? row('暂停放款', '第 ' + s.loanResume + ' 天恢复') : '',
      row('当前可借额度', fmt(limit)),
      row(
        p.loanDebt ? '待还 ' + fmt(p.loanDebt) : '当前无欠款',
        p.loanDebt ? '第 ' + p.loanDue + ' 天到期 · 先扣存款' : '借款期间停发存息'
      )
    ) +
    group(
      key('transfer', '按输入金额借', 'borrow', '', !limit),
      key('borrow', '借 10,000', 10000, '', limit < 10000),
      p.loanDebt
        ? key('repay', '提前还清 · ' + fmt(p.loanDebt), '', 'mp-gold', p.bank + p.cash < p.loanDebt)
        : key('borrow', '借满 · ' + fmt(limit), limit, '', !limit)
    ) +
    '</div>'
  );
}

function auctionPanel(s) {
  const a = s.auction,
    t = board(s)[a.tile],
    lot = a.lot,
    bidder = s.players[a.queue[0]];
  const title = lot.chain ? '连锁店' : lot.type === 'land' ? buildings[lot.level] : sites[lot.type];
  const raise = (n, label) =>
    key('bid', label, n, '', (n === 0 && a.bidder >= 0) || !!bidder.id || bidder.cash < a.price + n);
  const reason =
    a.caster != null ? '款归' + name(s.players[a.caster]) : s.players[lot.owner].out ? '破产清算' : '贷款到期';
  return section(
    '地产拍卖会 · ' + reason,
    `<div class="mp-hero">${glyph(lot.chain ? 'chain' : lot.type === 'plot' ? 'estate' : lot.type, lot.owner)}
      <div><strong>${t.landmark}</strong><div class="mp-tags"><span class="mp-tag">${title}${lot.level ? ' Lv.' + lot.level : ''}</span><span class="mp-tag">市值 ${fmt(value(s, t, lot.level))}</span></div></div>
    </div>` +
      `<div class="mp-kpi">
        <div><small>${a.bidder < 0 ? '六折底价' : '领先 · ' + name(s.players[a.bidder])}</small><b>${fmt(a.price)}</b></div>
        <div><small>轮到${name(bidder)}</small><b>现金 ${fmt(bidder.cash)}</b></div>
      </div>` +
      group(
        raise(0, '按底价'),
        raise(500, '+500'),
        raise(1000, '+1,000'),
        raise(5000, '+5,000'),
        key('bid', '跳过本地块', -1, '', !!bidder.id)
      ),
    '',
    'mp-auction'
  );
}
