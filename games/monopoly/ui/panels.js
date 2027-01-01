const query = new URL(import.meta.url).search;
const { key, fmt, icon, location, status } = await import(new URL(`./hud.js${query}`, import.meta.url).href);
const { maps, board, here, choices, shops, sites, isProperty, buildings, fixedLevel, tileLabel, gridPoint } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { cards, gods, badGod, stocks, spells, vouchers } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { name, owned, allied } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);
const { worth, value, cost, rent, index, equity, loanLimit, bankMode } = await import(
  new URL(`../engine/economy.js${query}`, import.meta.url).href
);
const { hires, roamerLimit } = await import(new URL(`../engine/roamers.js${query}`, import.meta.url).href);
const { targets: magicTargets } = await import(new URL(`../engine/magic.js${query}`, import.meta.url).href);
const { fare, ranking } = await import(new URL(`../engine/core.js${query}`, import.meta.url).href);
const { arcadePanel } = await import(new URL(`./arcade.js${query}`, import.meta.url).href);
const { shop, cardLabel } = await import(new URL(`./shop.js${query}`, import.meta.url).href);
const { glyph, portrait } = await import(new URL(`./icons.js${query}`, import.meta.url).href);

const { guide, facilities, effect, mallRange } = await import(new URL(`./guide.js${query}`, import.meta.url).href);
const { market } = await import(new URL(`./market.js${query}`, import.meta.url).href);
const row = (a, b) => `<div class="mp-row"><span>${a}</span><b>${b}</b></div>`;
const group = (...children) => `<div class="mp-actions">${children.join('')}</div>`;
const close = key('close', '返回棋盘');
const done = key('done', '继续前行');
const section = (title, body, actions = close, style = '', header = '', scrollKey = title, symbol = '') =>
  `<div class="mp-mask ${style}"><section class="mp-sheet" role="dialog" aria-label="${title}"><h3>${symbol ? glyph(symbol) : ''}${title}</h3>${header}<div class="mp-scroll" data-node-key="${scrollKey}">${body}</div>${group(actions)}</section></div>`;
function setup(ui) {
  const c = ui.config;
  const options = (field, items) =>
    group(...items.map(([v, title]) => key('config', title, field + ',' + v, c[field] === v ? 'mp-gold' : '')));
  return section(
    '开启旅程',
    row('路线', '从小到大') +
      options(
        'map',
        Object.values(maps).map((m) => [m.id, m.name + '<br>' + m.tiles.length + ' 格'])
      ) +
      row('人数', '2–4 人') +
      options(
        'count',
        [2, 3, 4].map((n) => [n, n + ' 人'])
      ) +
      row('赛制', '') +
      options('mode', [
        ['knockout', '破产制'],
        ['time', '限时赛'],
        ['goal', '资产赛'],
      ]) +
      (c.mode === 'time'
        ? options(
            'limit',
            [30, 90, 180].map((n) => [n, n + ' 天'])
          )
        : c.mode === 'goal'
          ? options('target', [
              [150000, '150,000'],
              [300000, '300,000'],
            ])
          : '<small>不限天数，对手全部破产即获胜</small>') +
      row('土地期限', '加盖可续期') +
      options('lease', [[0, '不限'], [30, '30 天'], [60, '60 天']]) +
      row('初始载具', '车辆可用三回合') +
      options('vehicle', [['foot', '步行'], ['bike', '机车'], ['car', '汽车']]),
    key('start', '开始游戏', '', 'mp-primary') + (ui.fresh ? '' : close)
  );
}
const canManage = (s) => s.turn === 0 && !s.players[0].sleepwalk && (['ready', 'offer'].includes(s.phase) || (s.phase === 'bank' && !s.left));
function assets(s, ui) {
  const p = s.players[ui.player],
    me = p.id === 0;
  const actions = owned(s, p)
    .map((t) => {
      const lot = s.plots[t.id],
        loan = lot.loan;
      return (
        row(location(s, t), fmt(value(s, t))) +
        (me && canManage(s)
          ? group(
              key(
                'property',
                loan ? '赎回 ' + loan : '抵押 ' + Math.floor(value(s, t) / 2),
                t.id + ',' + (loan ? 'redeem' : 'loan'),
                '',
                loan > p.cash
              ),
              key('sell', '变卖 ' + Math.max(0, Math.floor((value(s, t) * 8) / 10) - loan), t.id)
            )
          : '')
      );
    })
    .join('');
  return section(
    name(p) + (me ? ' · 资产' : ' · 对手资产'),
    group(...s.players.map((q) => key('player', name(q), q.id, p.id === q.id ? 'mp-gold' : ''))) +
      row(portrait(p.id) + name(p), p.out ? '已出局' : '在场') +
      row('所在位置', p.out ? '出局' : location(s, board(s)[p.pos])) +
      row('总资产', fmt(worth(s, p))) +
      row('现金 / 存款', fmt(p.cash) + ' / ' + fmt(p.bank)) +
      (p.loanDebt ? row('待还本息', fmt(p.loanDebt) + ' · 第 ' + p.loanDue + ' 天到期') : '') +
      row('持股市值', fmt(equity(s, p))) +
      row('点券 / 手牌', p.points + ' / ' + p.hand.length) +
      row('当前状态', status(p).join(' ') || '自由行动') +
      (p.allyDays ? row('盟友', name(s.players[p.ally]) + ' · 余 ' + p.allyDays + ' 天') : '') +
      (p.free ? '下次免租' : '') +
      (p.god ? row(p.god, gods[p.god]) : '') +
      actions,
    close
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
          (chain ? '固定 1 级，每多一家 +35%' : '商圈每邻一地 +20%') +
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
      const due = free ? 0 : rent(s, t, null, { ...lot, owner: lot?.owner ?? 0, level: nextLv, type });
      return key(
        lot ? 'rebuild' : 'buy',
        glyph(type) +
          `<b>${sites[type]}</b><small>${effect(type, nextLv, s)}</small><strong>${type === 'gas' ? '路过或停下收油费' : free ? '免过路费' : type === 'mall' ? '随等级和物价上涨' : '租金 ' + fmt(due)}</strong>`,
        type,
        '',
        lot ? lot.type === type : s.players[0].cash < price
      );
    })
    .join('')}</div>`;
}
const TRAP_GUIDE = {
  路障: '拦停下一位经过的玩家并迫使其停在此格',
  地雷: '踩中即炸伤住院 2 天，小偷能清雷，其余恶人与野狗踩雷离场',
};
function roamerRow(s, r, showPlace = false) {
  const owner = r.owner === -1 ? '遇上玩家咬伤住院 2 天' : name(s.players[r.owner]) + '雇佣';
  const where = showPlace ? ' · ' + tileLabel(board(s)[r.pos]) : '';
  return row(r.kind + where, owner + ' · 还剩 ' + r.ttl + ' 天');
}
function destination(t, ui) {
  return t.travel.includes(ui.destination) ? ui.destination : t.travel[0];
}

// Project the actual road grid, including islands. The bright ring is the selected stop.
function itinerary(s, t, ui) {
  const tiles = board(s);
  const to = destination(t, ui);
  const points = tiles.map(gridPoint);
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  const left = Math.min(...xs) - 2, top = Math.min(...ys) - 2;
  const roads = tiles.flatMap((a) => a.links.filter((id) => id > a.id)
    .map((id) => `M${points[a.id]}L${points[id]}`)).join('');
  const [x, y] = points[t.id], [tx, ty] = points[to];
  const picker = t.travel.length > 1
    ? group(...t.travel.map((id) => key('destination', tileLabel(tiles[id]), id, id === to ? 'mp-gold' : '')))
    : '';
  return row('前往' + tileLabel(tiles[to]), fare(s, t) ? '票价 ' + fmt(fare(s, t)) : '免费乘船') +
    `<svg class="mp-itinerary" role="img" aria-label="${tileLabel(t)}到${tileLabel(tiles[to])}" viewBox="${left} ${top} ${Math.max(...xs) - left + 2} ${Math.max(...ys) - top + 2}">
    <path d="${roads}" fill="none" stroke="var(--spa-muted)" stroke-width=".42" opacity=".55"/>
    <path d="M${x} ${y}H${tx}V${ty}" stroke="var(--spa-gold)" stroke-width=".42" stroke-dasharray=".65 .32" fill="none"/>
    <circle cx="${x}" cy="${y}" r=".68" fill="var(--spa-text)"/>
    <circle data-stop="${to}" cx="${tx}" cy="${ty}" r="1.12" stroke="var(--spa-gold)" stroke-width=".42" fill="var(--spa-surface)"/>
    <circle cx="${tx}" cy="${ty}" r=".51" fill="var(--spa-gold)"/></svg>` + picker;
}

function offer(s, t, ui = null) {
  const detail = !!ui;
  const p = s.players[0],
    lot = s.plots[t.id],
    price = cost(s, p, t);
  const balance =
    row(p.cash >= price ? '支付后余现金' : '现金还差', fmt(Math.abs(p.cash - price))) +
    (price > p.cash ? group(key('player', '处理资产', 0)) : '');
  if (t.plaza && !lot && !detail)
    return section(
      '4 格大型商业空地 · 买下并修建',
      row(t.landmark, '地价 ' + fmt(price)) +
        balance +
        '<b>点选一座建筑，立即买地并建成 Lv.1</b>' +
        businessChoices(s, t),
      key('done', '暂不购买'),
      'mp-low'
    );
  if (!detail && lot?.chain)
    return section(location(s, t), '连锁店不可加盖，可用改建卡改回住宅。', done);
  if (!detail && (lot?.loan || lot?.closed || fixedLevel(lot?.type) || lot?.level >= 5))
    return section(
      location(s, t),
      lot.loan
        ? '已抵押，赎回后可加盖'
        : lot.closed
          ? '查封期间不能加盖'
          : lot.type === 'park'
            ? '大公园固定 1 级，免收过路费'
            : '已经满级',
      (lot.loan ? key('player', '处理资产', 0) : '') + key('done', '继续前行')
    );
  const next = { ...lot, owner: 0, level: lot ? lot.level + 1 : 0, type: lot?.type || t.kind };
  const title = location(s, t),
    label = t.plaza
      ? '加盖至 Lv.' + next.level
      : lot
        ? '加盖' + buildings[next.level]
        : '买下地块';
  const kind = lot?.type || t.kind;
  const preview = glyph(lot?.chain ? 'chain' : kind, lot?.owner);
  if (detail) {
    const siteInfo = facilities[t.kind];
    return section(
      title,
      preview +
        (isProperty(t)
          ? row('所属商圈', '第 ' + t.district + ' 商圈') +
            row('当前归属', lot ? name(s.players[lot.owner]) : '无主待售') +
            row(lot ? '当前估值' : '购地价', fmt(value(s, t))) +
            (lot && s.lease ? row('土地期限', '还剩 ' + (lot.expires - s.day) + ' 天') : '') +
            (t.plaza && !lot
              ? row('建造规则', '买下后可在旅馆/研究所/公园/购物中心/加油站五选一')
              : kind === 'gas'
                ? row('车辆油费', '按本次总步数和物价计费')
                : kind === 'mall' ? row('消费区间', mallRange(s, lot.level))
                : row(
                    lot ? '过路费' : '买下后基础路费',
                    kind === 'park' || kind === 'lab' ? '免过路费' : fmt(rent(s, t, p, lot || next))
                  )) +
            (!lot && !t.plaza
              ? row('经营说明', '同商圈连片收租递增，先盖房，再用改建卡改成连锁店')
              : '') +
            (t.plaza && lot ? row('建筑效果', effect(kind, lot.level, s)) : '') +
            (lot?.chain ? row('连锁加成', '不可加盖，同主每多一家加租 35%') : '') +
            (lot?.closed ? row('查封状态', '查封中，还剩 ' + lot.closed + ' 天停收租') : '') +
            (lot?.loan ? row('抵押状态', '已抵押给银行，赎回前停收租') : '')
          : siteInfo
            ? `<p class="mp-note">${siteInfo}</p>`
            : '') +
        (s.spirits[t.id] ? row('地上神明 · ' + s.spirits[t.id], gods[s.spirits[t.id]]) : '') +
        s.roamers.filter((r) => r.pos === t.id).map((r) => roamerRow(s, r)).join('') +
        (s.traps[t.id] ? row('地面陷阱 · ' + s.traps[t.id], TRAP_GUIDE[s.traps[t.id]] || s.traps[t.id]) : '') +
        (t.travel.length ? itinerary(s, t, ui) : ''),
      (p.hand.includes('路障') && !p.sleepwalk && !s.turn && s.phase === 'ready'
        ? key('block', '放路障', t.id, '', !!s.traps[t.id] || s.players.some((q) => !q.out && q.pos === t.id))
        : '') + close
    );
  }
  return section(
    title,
    preview +
      row('所属商圈', '第 ' + t.district + ' 商圈') +
      row(lot ? '加盖费用' : '购地价格', fmt(price)) +
      (kind === 'mall' ? row('建成后消费区间', mallRange(s, next.level)) : row('建成后过路费', kind === 'park' || kind === 'lab' ? '免过路费' : fmt(rent(s, t, null, next)))) +
      (t.plaza ? row('加盖后', effect(kind, next.level, s)) : '') +
      (kind === 'land' && next.level < 5
        ? row('下次加盖', fmt(Math.floor((value(s, t, 0) * (p.god === '小穷神' ? 65 : 50)) / 100)))
        : '') +
      balance,
    key('buy', label + ' · ' + fmt(price), '', 'mp-primary', p.cash < price) +
      key('done', '暂不' + (lot ? '加盖' : '购买')),
    'mp-low'
  );
}
function hand(s, ui) {
  const list = s.players[0].hand;
  const locked = s.players[0].sleepwalk || s.turn !== 0 || s.phase !== 'ready';
  return section(
    '手牌道具 · ' + list.length + ' / 8',
    `<div class="mp-row"><span>${s.players[0].sleepwalk ? '梦游中，暂时不能用卡' : locked ? '轮到你且掷骰前可用' : '掷骰前可连续使用多张卡'}</span><b>${list.length} / 8 张</b></div>` +
      `<div class="mp-cards mp-stock">${list
        .map((c) =>
          key(
            'pick',
            `${cardLabel(c, { showPrice: false })}<small>${cards[c][2]}</small>`,
            c,
            ui.card === c ? 'mp-gold' : '',
            locked
          )
        )
        .join('')}</div>` +
      (!list.length ? '<div class="mp-note">手牌用完了，在道具屋或宝箱格记得补充</div>' : ''),
    (ui.card ? key('use', '使用 · ' + ui.card, '', 'mp-primary') : '') + key('close', '收起手牌'),
    'mp-low'
  );
}
function targets(s, ui) {
  if (ui.card === '改建卡')
    return section(
      ui.card,
      cards[ui.card][2] + businessChoices(s, board(s)[ui.tile]),
      key('open', '返回手牌', 'hand')
    );
  const kind = cards[ui.card][0];
  const buttons =
    kind === 'steps'
      ? [1, 2, 3, 4, 5, 6].map((i) => key('fire', i + ' 步', i))
      : kind === 'stock'
        ? stocks.map((n, i) => key('fire', n, i))
        : kind === 'enemy' || kind === 'actor'
          ? s.players
              .slice(kind === 'actor' ? 0 : 1)
              .filter((p) => !p.out)
              .map((p) =>
                key(
                  'fire',
                  (p.id ? name(p) : '自己') +
                    ' · ' +
                    (ui.card === '抢夺卡' ? p.hand.length + ' 张' : fmt(p.cash)),
                  p.id,
                  '',
                  (ui.card !== '同盟卡' && allied(s.players[0], p)) ||
                  (ui.card === '抢夺卡' && !p.hand.length) || (ui.card === '停留卡' && !!p.stay)
                )
              )
          : [key('aim', '自己移动', 'tile'), key('aim', '移动路障或神明', 'source')];
  return section(ui.card, cards[ui.card][2] + group(...buttons), key('open', '返回手牌', 'hand'));
}
function route(s) {
  const t = here(s);
  return section(
    '选择方向 · 余 ' + s.left + ' 步',
    choices(s)
      .map((i) => {
        const a = board(s)[i];
        const [x, y] = gridPoint(t), [tx, ty] = gridPoint(a);
        const arrow = icon(
          '<path d="M2 10H18M11 3l7 7-7 7"/>',
          (Math.atan2(ty - y, tx - x) * 180) / Math.PI
        );
        return key('step', arrow + location(s, a) + ' ' + (s.traps[i] || s.roamers.find((r) => r.pos === i)?.kind || s.spirits[i] || ''), i);
      })
      .join(''),
    '',
    'mp-low'
  );
}
export function prompt(s) {
  if (s.phase === 'over') return 'over';
  if (s.auction) return s.auction.queue[0] === 0 ? 'auction' : '';
  if (s.turn || (s.players[0].sleepwalk && s.phase !== 'arcade')) return '';
  if (s.phase === 'move') return choices(s).length > 1 ? 'route' : '';
  return ['ready', 'end', 'skip', 'stay'].includes(s.phase) ? '' : s.phase;
}
function godPanel(s) {
  const me = s.players[0];
  const cardOf = (p) => {
    const evil = badGod(p.god);
    const tip =
      p.id === 0 && evil
        ? me.hand.includes('送神卡') || me.hand.includes('嫁祸卡')
          ? '<p class="mp-god-hint">你手里有送神卡或嫁祸卡，掷骰前点下方「打开手牌」就能立刻甩掉。</p>'
          : '<p class="mp-god-hint">停在道具屋可买「送神卡」送走，或「嫁祸卡」转给对手。</p>'
        : '';
    return `<div class="mp-god-card ${evil ? 'mp-god-card-bad' : 'mp-god-card-good'}">
      <div class="mp-god-top"><strong>${name(p)} · ${p.god}</strong><i>${evil ? '恶神' : '善神'} · 剩 ${p.days} 天</i></div>
      <p>${gods[p.god]}</p>${tip}</div>`;
  };
  const active = s.players.filter((p) => !p.out && p.god);
  const body = active.length
    ? active.map(cardOf).join('')
    : '<div class="mp-note">当前还没有神明或恶魔附身，路过地图上的神明或使用请神卡就会附身 7 天。</div>';
  const openHand =
    me.god &&
    badGod(me.god) &&
    s.turn === 0 && !me.sleepwalk &&
    s.phase === 'ready' &&
    (me.hand.includes('送神卡') || me.hand.includes('嫁祸卡'))
      ? key('open', '打开手牌甩掉', 'hand', 'mp-primary')
      : '';
  return section('当前附身神明', body, openHand + close);
}
export function panel(s, ui) {
  const me = s.players[0],
    t = here(s),
    fee = fare(s, t);
  switch (ui.panel || (s.auction ? 'auction' : prompt(s))) {
    case 'arcade':
      return arcadePanel(section);
    case 'auction':
      return auctionPanel(s);
    case 'lottery':
      return lotteryPanel(s);
    case 'steal': {
      const rival = s.players[ui.player];
      return section(
        '挑选' + name(rival) + '的手牌',
        '<div class="mp-cards mp-stock">' +
          rival.hand
            .map((c, i) =>
              key('steal', cardLabel(c, { showPrice: false }) + '<small>' + cards[c][2] + '</small>', i)
            )
            .join('') +
          '</div>',
        key('pickRival', '重选对手') + close
      );
    }
    case 'gods':
      return godPanel(s);
    case 'rules':
      return guide(ui, section);
    case 'setup':
      return setup(ui);
    case 'confirm':
      return section(
        '放弃本局重开',
        '开新局会替换本局进度，历史纪录保留。',
        key('new', '确认重开', '', 'mp-primary') + close
      );
    case 'more':
      return section(
        '更多',
        key('open', '乐透彩票 · 奖池 ' + fmt(s.lottery.pool), 'lottery', 'mp-gold') +
          row(
            maps[s.map].name,
            s.mode === 'time'
              ? s.limit + ' 天限时赛'
              : s.mode === 'goal'
                ? fmt(s.target) + ' 资产赛'
                : '无限期破产制'
          ) +
          row('物价指数', index(s) + '%') +
          row('距离月结', 30 - ((s.day - 1) % 30) + ' 天') +
          row('本局最高资产', fmt(s.peak)) +
          group(key('open', '新闻回顾', 'log'), key('open', '重新开局', 'setup'))
      );
    case 'log':
      return section(
        '新闻回顾',
        s.roamers.map((r) => roamerRow(s, r, true)).join('') +
          s.log.map((m) => `<div class="mp-row">${m}</div>`).join('')
      );
    case 'player':
      return assets(s, ui);
    case 'sell':
      return section(
        '确认变卖',
        location(s, board(s)[ui.tile]),
        key('property', '确认卖出', ui.tile + ',sell', 'mp-primary') + key('player', '取消', 0)
      );
    case 'stocks':
      return market(s, ui, section, canManage(s));
    case 'hand':
      return hand(s, ui);
    case 'shop':
      return shop(s, ui, section);
    case 'targets':
      return targets(s, ui);
    case 'detail':
      return offer(s, board(s)[ui.tile], ui);
    case 'offer':
      return offer(s, t);
    case 'route':
      return route(s);
    case 'bank':
      return section(
        sites.bank + (s.left ? ' · 路过' : ' · 停留'),
        row('现金', fmt(me.cash)) +
          row('存款', fmt(me.bank)) +
          row('月息 10%', '还有 ' + (30 - ((s.day - 1) % 30)) + ' 天月结') +
          group(
            ...[1000, 5000, 0].flatMap((n) => [
              key('bank', n ? '存 ' + fmt(n) : '全存', n || me.cash, '', !me.cash || me.cash < n),
              key('bank', n ? '取 ' + fmt(n) : '全取', -(n || me.bank), '', !me.bank || me.bank < n),
            ])
          ) +
          (bankMode(s) === 'passBank' ? '<p>路过只能存取款，停留银行才可贷款/还款。</p>' : loanPanel(s, me)),
        done, '', '', 'bank', 'bank'
      );
    case 'bail':
      return section(
        '服刑中',
        '还有 ' + me.jail + ' 天，保释后可立即行动',
        (me.hand.includes('免罪卡') ? key('pardon', '使用免罪卡') : '') +
        key('bail', '保释 · 1,200', '', 'mp-primary', me.cash < 1200) + key('done', '继续服刑')
      );
    case 'travel':
      return section(
        tileLabel(t),
        itinerary(s, t, ui) + (me.cash < fee ? '<small>现金不足</small>' : ''),
        key('travel', '前往' + tileLabel(board(s)[destination(t, ui)]), destination(t, ui), 'mp-primary', me.cash < fee) + done,
        '', '', 'travel', t.kind
      );
    case 'magic':
      return section(
        '魔法屋 · 免费',
        row('抽中条件', s.magic ?? '所有人') +
          row('一起生效', magicTargets(s).map(name).join('、')) +
          '<p>选一项魔法。魔法导致的住院、坐牢不能用卡抵挡。</p>' +
          group(...Object.entries(spells).map(([id, label]) => key('spell', label, id))),
        key('done', '离开'), '', '', 'magic', 'magic'
      );
    case 'jail':
    case 'hospital': {
      const hospital = s.phase === 'hospital';
      const releases = s.players.filter((q) => q.id && !q.out && q[s.phase]).map((q) =>
        key('release', '帮' + name(q) + (hospital ? '出院' : '出狱') + ' · ' + vouchers.release + '券',
          q.id, '', me.points < vouchers.release));
      const full = s.roamers.length >= roamerLimit;
      const offers = Object.entries(hires).filter(([, h]) => h.site === s.phase);
      const buttons = offers.map(([keyName, h]) => {
        const disabled = full || me.points < h.fee;
        const label = hospital
          ? '雇佣' + h.kind + ' · ' + h.fee + '券'
          : `<span>保释${h.kind} <span style="white-space:nowrap">· ${h.fee}券</span></span>`;
        return key('facility', label, keyName, disabled ? '' : 'mp-gold', disabled);
      });
      return section(
        sites[s.phase] + ' · ' + me.points + ' 点券',
        '<div class="mp-note">' + (full ? '地图已有 4 名游荡者，暂时无法雇人。'
          : '出门先走一步，每天走 1 到 3 步，最多 8 天。完成一次任务后离开，放过盟友。') + '</div>' +
          (releases.length ? group(...releases) : row(hospital ? '代办出院' : '保释玩家', '暂无可帮助的玩家')) +
          offers.map(([, h]) => row(h.kind, h.effect)).join(''),
        buttons.join('') + key('done', '平安离开'), '', '', s.phase, s.phase
      );
    }
    case 'over':
      return section(
        s.winner === 0 ? '恭喜夺冠' : name(s.players[s.winner]) + '夺冠',
        row(maps[s.map].name, '第 ' + s.day + ' 天') +
          ranking(s)
            .map((p, i) => row(i + 1 + ' · ' + name(p), p.out ? '破产' : fmt(worth(s, p))))
            .join('') +
          row('本局最高资产', fmt(s.peak)),
        key('open', '再来一局', 'setup', 'mp-primary') + key('open', '新闻回顾', 'log')
      );
    default:
      return '';
  }
}

function lotteryPanel(s) {
  const { pool, tickets } = s.lottery,
    p = s.players[0];
  const count = Object.values(tickets).filter((id) => !id).length;
  const allowed = !s.turn && !s.players[0].sleepwalk && !(s.phase === 'bank' && s.left) && !['magic', 'arcade', 'auction', 'skip', 'stay', 'end', 'bail', 'over'].includes(s.phase);
  const hint = !allowed
    ? '轮到你时可购买'
    : count >= 3
      ? '本期已买满'
      : p.cash < 500
        ? '现金不足'
        : '点号码立即购买';
  const buttons = Array.from({ length: 30 }, (_, i) => {
    const n = i + 1,
      owner = tickets[n];
    return key(
      'ticket',
      '<b>' + n + '</b><small>' + (owner == null ? '未售' : name(s.players[owner])) + '</small>',
      n,
      owner === 0 ? 'mp-mine' : '',
      !allowed || count >= 3 || p.cash < 500 || owner != null
    );
  });
  const days = (15 - (s.day % 30) + 30) % 30 || 30;
  return section(
    '乐透彩票 · 每月 15 日开奖',
    row('本期奖池', fmt(pool) + ' · ' + days + ' 天后开奖') +
      row('每注 500 · 已买 ' + count + ' / 3', '现金 ' + fmt(p.cash)) +
      '<div class="mp-numbers">' +
      buttons.join('') +
      '</div>' +
      '<div class="mp-note">' +
      hint +
      ' · 无人中奖则奖池滚存</div>',
    close
  );
}
function loanPanel(s, p) {
  if (p.loanDebt)
    return (
      row('贷款本息 ' + fmt(p.loanDebt), '第 ' + p.loanDue + ' 天到期') +
      group(key('repay', '提前还清 · ' + fmt(p.loanDebt), '', 'mp-gold', p.bank + p.cash < p.loanDebt))
    );
  const limit = loanLimit(s, p);
  return (
    row('向银行贷款', '30 天 · 月息 10% · 限一笔') +
    group(...[10000, 20000].map((n) => key('borrow', '借 ' + fmt(n), n, '', n > limit)))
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
  const reason = s.players[lot.owner].out ? '破产' : '贷款到期';
  return section(
    '地产拍卖会 · ' + reason,
    glyph(lot.chain ? 'chain' : lot.type, lot.owner) +
      row(t.landmark, title + ' · Lv.' + lot.level) +
      row('市值', fmt(value(s, t, lot.level))) +
      row(a.bidder < 0 ? '六折底价' : '领先 · ' + name(s.players[a.bidder]), fmt(a.price)) +
      row('轮到' + name(bidder) + '出价', '现金 ' + fmt(bidder.cash)) +
      group(
        raise(0, '按底价'),
        raise(500, '+500'),
        raise(1000, '+1000'),
        key('bid', '放弃', -1, '', !!bidder.id)
      ),
    '',
    'mp-auction'
  );
}
