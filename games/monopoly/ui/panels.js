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
const { nearby } = await import(new URL(`../engine/road.js${query}`, import.meta.url).href);
const { fare, ranking, capitals, maxDice } = await import(new URL(`../engine/core.js${query}`, import.meta.url).href);
const { arcadePanel } = await import(new URL(`./arcade.js${query}`, import.meta.url).href);
const { shop, cardLabel } = await import(new URL(`./shop.js${query}`, import.meta.url).href);
const { glyph, portrait } = await import(new URL(`./icons.js${query}`, import.meta.url).href);

const { guide, facilities, effect, mallRange } = await import(new URL(`./guide.js${query}`, import.meta.url).href);
const { incomingOffer } = await import(new URL(`../ai.js${query}`, import.meta.url).href);
const { exchangePanel } = await import(new URL(`./exchange.js${query}`, import.meta.url).href);
const { partners } = await import(new URL(`../engine/exchange.js${query}`, import.meta.url).href);
const { market, subscription } = await import(new URL(`./market.js${query}`, import.meta.url).href);
const row = (a, b) => `<div class="mp-row"><span>${a}</span><b>${b}</b></div>`;
const group = (...children) => `<div class="mp-actions">${children.join('')}</div>`;
const close = key('close', '返回棋盘');
const companyLink = (s) => canSubscribe(s) && companiesAt(s).length ?
  key('open', companiesAt(s).includes(7) ? '现金认购 · 住院险' : '企业股份 · 现金认购', 'subscription', 'mp-gold') : '';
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
      row('开局资金', '现金和存款各半') +
      options('capital', capitals.map((n) => [n, n / 10000 + '万'])) +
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
          ? options('multiplier', [2, 3].map((n) => [n, n + ' 倍 · ' + fmt(c.capital * n)]))
          : '<small>不限天数，对手全部破产即获胜</small>') +
      row('土地期限', '加盖不续期，保留建筑') +
      options('lease', [[0, '不限'], [30, '30 天'], [60, '60 天']]) +
      row('初始载具', '永久使用，爆炸毁车') +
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
        (lot.project ? progress(lot) : '') +
        (me && loan && canManage(s)
          ? group(key('property', '赎回 ' + loan, t.id + ',redeem', '', loan > p.cash))
          : '')
      );
    })
    .join('');
  return section(
    name(p) + (me ? ' · 资产' : ' · 对手资产'),
    group(...s.players.map((q) => key('player', name(q), q.id, p.id === q.id ? 'mp-gold' : ''))) +
      row(portrait(p.id) + name(p), p.out ? '已破产 · 乞丐' : '在场') +
      row('所在位置', location(s, board(s)[p.pos])) +
      row('总资产', fmt(worth(s, p))) +
      row('现金 / 存款', fmt(p.cash) + ' / ' + fmt(p.bank)) +
      (p.loanDebt ? row('待还贷款', fmt(p.loanDebt) + ' · 第 ' + p.loanDue + ' 天到期') : '') +
      row('持股市值', fmt(equity(s, p))) +
      row('点券 / 卡片 / 道具', p.points + ' / ' + p.hand.length + ' / ' + Object.values(p.tools || {}).reduce((a,b) => a + b, 0)) +
      (p.bombs?.length ? row('炸弹剩余步数', p.bombs.join('、')) : '') +
      row('当前状态', status(p).join(' ') || '自由行动') +
      (p.allyDays ? row('盟友', name(s.players[p.ally]) + ' · 余 ' + p.allyDays + ' 天') : '') +
      (p.free ? '下次免租' : '') +
      (p.god ? row(p.god, gods[p.god]) : '') +
      actions,
    (partners(s).some((q) => me || q.id === p.id) ? key('partner', '交易公告栏', p.id, 'mp-gold') : '') + close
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
  地雷: cards.地雷[2], 定时炸弹: cards.定时炸弹[2],
};
function roamerRow(s, r, showPlace = false) {
  const owner = r.owner === -1 ? '步行被咬住院 3 天，载具撞飞恶犬' : name(s.players[r.owner]) + '雇佣';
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
  return row('前往' + tileLabel(tiles[to]), fare(s, t) ? '票价 ' + fmt(fare(s, t)) : t.kind === 'airport' ? '免费乘机' : '免费乘船') +
    `<svg class="mp-itinerary" role="img" aria-label="${tileLabel(t)}到${tileLabel(tiles[to])}" viewBox="${left} ${top} ${Math.max(...xs) - left + 2} ${Math.max(...ys) - top + 2}">
    <path d="${roads}" fill="none" stroke="var(--spa-muted)" stroke-width=".42" opacity=".55"/>
    <path d="M${x} ${y}H${tx}V${ty}" stroke="var(--spa-gold)" stroke-width=".42" stroke-dasharray=".65 .32" fill="none"/>
    <circle cx="${x}" cy="${y}" r=".68" fill="var(--spa-text)"/>
    <circle data-stop="${to}" cx="${tx}" cy="${ty}" r="1.12" stroke="var(--spa-gold)" stroke-width=".42" fill="var(--spa-surface)"/>
    <circle cx="${tx}" cy="${ty}" r=".51" fill="var(--spa-gold)"/></svg>` + picker;
}

const progress = (lot) => lot.project
  ? row('研发中 · ' + lot.project.card, '还需 ' + lot.project.remaining + ' 个自身回合')
  : row('研发进度', '空闲');
function offer(s, t, ui = null) {
  const detail = !!ui;
  const p = s.players[0],
    lot = s.plots[t.id],
    price = cost(s, p, t);
  const balance = companyLink(s) + row(p.cash >= price ? '支付后余现金' : '现金还差', fmt(Math.abs(p.cash - price)));
  if (!detail && t.plaza && !lot)
    return section(location(s, t), row('商业地价', fmt(price)) + balance +
      (s.vacant?.[t.id] ? '购买后接手原有建筑' : '先买地，下次停在这里再选择设施。'),
      key('buy', '购买产权 · ' + fmt(price), '', 'mp-primary', p.cash < price) + key('done', '暂不购买'), 'mp-low');
  if (!detail && lot?.type === 'plot')
    return section(location(s, t), row('选择设施 · 1 级', '建设费 ' + fmt(price)) +
      balance + businessChoices(s, t), key('done', '暂不建设'), 'mp-low');
  if (!detail && lot?.type === 'lab' && !lot.loan && !lot.closed)
    return section(location(s, t), companyLink(s) + progress(lot) + '<small>任选一项，5 个自身回合后入包。重选从头开始。</small>' +
      group(...research.slice(0, lot.level).map((card) => key('research', card, card))) +
      (lot.level < 5 ? row('升级解锁', research[lot.level]) + row('升级费用',fmt(price)) : ''),
      (!unlucky(p) && lot.level < 5 ? key('buy', '升至 Lv.' + (lot.level + 1) + ' · ' + fmt(price), '', 'mp-primary', p.cash < price) : '') +
      key('done', '离开'), 'mp-low');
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
  const next = { ...lot, owner: 0, level: lot ? lot.level + 1 : 0, type: lot?.type || t.kind, ...s.vacant?.[t.id] };
  const title = location(s, t),
    label = t.plaza
      ? '加盖至 Lv.' + next.level
      : lot
        ? '加盖' + buildings[next.level]
        : '买下地块';
  const kind = lot?.type || s.vacant?.[t.id]?.type || t.kind;
  const quote = (holder, visitor = null) => {
    const min = rent(s, t, visitor, holder);
    return holder.type === 'hotel' && min ? fmt(min) + '～' + fmt(min * 4) : fmt(min);
  };
  const preview = glyph(next.chain ? 'chain' : kind === 'plot' ? 'estate' : kind, lot?.owner);
  if (detail) {
    const siteInfo = facilities[t.kind];
    return section(
      title,
      preview +
        (isProperty(t)
          ? row('所属商圈', '第 ' + t.district + ' 商圈') +
            row('当前归属', lot ? name(s.players[lot.owner]) : '无主待售') +
            row(lot ? '当前估值' : '购地价', fmt(lot ? value(s, t) : price)) +
            (lot && s.lease ? row('土地期限', '还剩 ' + (lot.expires - s.day) + ' 天') : '') +
            (t.plaza && (!lot || kind === 'plot')
              ? row('建造规则', s.vacant?.[t.id] ? '购买后接手原有建筑' : '购地后再次停留，可付费五选一建造')
              : kind === 'gas'
                ? row('车辆油费', '按本次总步数和物价计费')
                : kind === 'mall' ? row('消费区间', mallRange(s, (lot || next).level, lot || next))
                : row(
                    lot ? '过路费' : '买下后基础路费',
                    kind === 'park' || kind === 'lab' ? '免过路费' : quote(lot || next)
                  )) +
            (!lot && !t.plaza
              ? row('经营说明', '同商圈自家住宅一起收租，先盖房，再用改建卡改成连锁店')
              : '') +
            (lot && lot.owner !== p.id && !['plot', 'park', 'lab', 'gas'].includes(kind)
              ? row('你现在到访需付', kind === 'mall' ? mallRange(s, lot.level, lot, p) : quote(lot, p))
              : '') +
            (t.plaza && lot && !['plot', 'mall'].includes(kind) ? row('建筑效果', effect(kind, lot.level, s, lot)) : '') +
            (['gas','mall'].includes(kind) ? row('实收分账', '地主九成，企业一成') : '') +
            (kind === 'lab' && lot ? progress(lot) : '') +
            (lot?.chain ? row('连锁计费', '每店 2,000 乘物价，按双方营业店数分账') : '') +
            (s.districts?.[t.district] > 0 && !t.plaza ? row('租金翻倍', '还剩 ' + s.districts[t.district] + ' 天') : '') +
            (lot?.closed ? row('查封状态', '查封中，还剩 ' + lot.closed + ' 天停收租') : '') +
            (lot?.loan ? row('抵押状态', '已抵押给银行，赎回前停收租') : '')
          : siteInfo
            ? `<p class="mp-note">${siteInfo}</p>`
            : '') +
        (t.game ? row('本格项目', arcadeGames[t.game]) : '') +
        (s.cleared[t.id] ? row('已清空', '下月初补充') : '') +
        (lot?.lastFee ? row('上次实收', fmt(lot.lastFee)) : '') +
        (s.spirits[t.id] ? row('地上神明 · ' + s.spirits[t.id], gods[s.spirits[t.id]]) : '') +
        s.roamers.filter((r) => r.pos === t.id).map((r) => roamerRow(s, r)).join('') +
        (s.traps[t.id] ? row('地面陷阱 · ' + s.traps[t.id], TRAP_GUIDE[s.traps[t.id]] || s.traps[t.id]) : '') +
        (t.travel.length ? itinerary(s, t, ui) : ''),
      (quantity(p, '路障') && !p.sleepwalk && !s.turn && s.phase === 'ready'
        ? key('block', '放路障', t.id, '', !openRoad(s, t.id) || !nearby(s, p, t.id))
        : '') + close
    );
  }
  return section(
    title,
    preview +
      row('所属商圈', '第 ' + t.district + ' 商圈') +
      row(lot ? '加盖费用' : '购地价格', fmt(price)) +
      (kind === 'mall' ? row('建成后消费区间', mallRange(s, next.level, next)) : row('建成后过路费', kind === 'park' || kind === 'lab' ? '免过路费' : quote(next))) +
      (t.plaza && kind !== 'mall' ? row('加盖后', effect(kind, next.level, s, next)) : '') +
      (kind === 'land' && !next.chain && next.level < 5
        ? row('下次加盖', fmt(cost({ ...s, plots: { ...s.plots, [t.id]: next } }, p, t)))
        : '') +
      balance,
    key('buy', label + ' · ' + fmt(price), '', 'mp-primary', p.cash < price) +
      key('done', '暂不' + (lot ? '加盖' : '购买')),
    'mp-low'
  );
}
function hand(s, ui) {
  const p = s.players[0], tools = ui.bag === 1;
  const list = tools ? equipment.filter((c) => quantity(p, c)) : p.hand;
  const locked = p.sleepwalk || s.turn !== 0 || s.phase !== 'ready';
  const tabs = group(key('bag', '卡片 (' + p.hand.length + '/15)', 0, !tools ? 'mp-gold' : ''),
    key('bag', '道具', 1, tools ? 'mp-gold' : ''));
  return section('背包',
    '<div class="mp-note">' + (locked ? '轮到你且清醒时，掷骰前可用' : tools ? '每种最多 9 件' : '被动卡遇事自动询问') + '</div>' +
    '<div class="mp-cards mp-stock">' + list.map((c) => {
      const passive = cards[c][0] === 'passive', missing = c === '时光机' && !s.previous;
      const badge = tools ? ' ×' + quantity(p, c) : passive ? '被动 · ' : '';
      return key('pick', cardLabel(c, { showPrice: false }) + '<small>' + badge +
        (tools ? ' · ' : '') + (missing ? '暂无上一回合可回退' : cards[c][2]) + '</small>', c,
        ui.card === c ? 'mp-gold' : '', locked || passive || missing || (cards[c][0] === 'stock' && !s.market.some((m) => cardAllowed(s,m))) || (unlucky(p) && ['购地卡','机器工人'].includes(c)));
    }).join('') + '</div>' + (!list.length ? '<p>这里还没有' + (tools ? '道具' : '卡片') + '</p>' : ''),
    (ui.card ? key('use', '使用 · ' + ui.card, '', 'mp-primary') : '') + key('close', '收起背包'),
    'mp-low', tabs, 'bag-' + Number(tools));
}
function responsePanel(s) {
  const { options, targets, reason } = s.pending;
  const buttons = options.flatMap((c) => c === '嫁祸卡'
    ? targets.map((id) => key('respond', '嫁祸给' + name(s.players[id]), c + ',' + id))
    : [key('respond', c, c, 'mp-gold')]);
  return section('要使用反制卡吗？', '<p>' + reason + '</p>' +
    options.map((c) => '<p><b>' + c + '</b> · ' + cards[c][2] + '</p>').join('') + group(...buttons),
    key('respond', '不用卡'));
}
function discardPanel(s) {
  const list = [...s.players[0].hand, s.discards[0]];
  return section('卡片已满 · 选择弃掉一张', '新卡为「' + list[15] + '」' +
    group(...list.map((c, i) => key('discard', (i === 15 ? '新 · ' : '') + c + ' ' + cards[c][1] + '券', i))), '');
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
        ? stocks.map((n, i) => key('fire', n, i, '', !cardAllowed(s, s.market[i])))
        : kind === 'enemy' || kind === 'actor'
          ? s.players
              .slice(kind === 'actor' ? 0 : 1)
              .filter((p) => !p.out)
              .map((p) =>
                key(
                  'fire',
                  (p.id ? name(p) : '自己') +
                    ' · ' +
                    (ui.card === '抢夺卡' ? items(p).length + ' 种 / 张' : fmt(p.cash)),
                  p.id,
                  '',
                  (ui.card === '抢夺卡' && !items(p).length) || (ui.card === '停留卡' && !!p.stay)
                )
              )
          : [...s.players.filter((p) => !p.out && !p.hospital && !p.jail && !p.hotel).map((p) => key('warpActor', '传送' + name(p), p.id)),
              key('aim', '神明或陷阱', 'object'), key('aim', '移动恶人', 'roamer'), key('aim', '迁移建筑', 'building')];
  if (kind === 'actor' || ui.card === '陷害卡') {
    for (const r of s.roamers) if (r.kind !== '恶犬')
      buttons.push(key('roamer', r.kind + ' · ' + tileLabel(board(s)[r.pos]), r.id));
  }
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
        return key('step', arrow + location(s, a) + ' ' + (badgeForTile(s, i)?.title || ''), i);
      })
      .join(''),
    '',
    'mp-low'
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
function godPanel(s) {
  const me = s.players[0];
  const cardOf = (p) => {
    const evil = badGod(p.god);
    const tip =
      p.id === 0 && evil
        ? me.hand.includes('送神卡')
          ? '<p class="mp-god-hint">掷骰前可用送神卡送走。</p>'
          : '<p class="mp-god-hint">停在道具屋可买「送神卡」送走。下次遇到恶神时可用嫁祸卡。</p>'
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
    (me.hand.includes('送神卡'))
      ? key('open', '打开手牌甩掉', 'hand', 'mp-primary')
      : '';
  return section('当前附身神明', body, openHand + close);
}
export function panel(s, ui) {
  const me = s.players[0],
    t = here(s),
    fee = fare(s, t);
  switch (ui.panel || (s.pending || s.discards ? prompt(s) : s.auction ? 'auction' : prompt(s))) {
    case 'respond': return responsePanel(s);
    case 'discard': return discardPanel(s);
    case 'dice': return section(me.dice === 3 ? '汽车' : '机车', '本回合掷几颗骰子？' +
      group(...Array.from({ length: maxDice(me) }, (_, i) => key('dice', (i + 1) + ' 颗', i + 1))));
    case 'remove': return section('送神卡', group(key('clean', '送走恶神', 'god'), key('clean', '解除炸弹', 'bomb')));
    case 'demolish': return section('拆屋卡', group(key('demolish', '拆建筑', 1), key('demolish', '清陷阱', 0)));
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
              key('steal', cardLabel(c, { showPrice: false }) + '<small>' + cards[c][2] + '</small>', i, '', equipment.includes(c) && quantity(me, c) >= 9)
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
    case 'exchange':
      return exchangePanel(s, ui, section, close);
    case 'surrender':
      return section('向死神投降', '放弃本回合，死神附身 13 天。每回合丢卡和道具，另付 3000 乘物价。',
        key('surrender', '确认投降') + close);
    case 'more':
      return section(
        '更多',
        (partners(s).length ? key('partner', incomingOffer(s) ? '交易公告栏 · 有新报价' : '交易公告栏', 0) : '') +
        row('乐透奖池',fmt(s.lottery.pool)) +
          row(
            maps[s.map].name,
            s.mode === 'time'
              ? s.limit + ' 天限时赛'
              : s.mode === 'goal'
                ? fmt(s.target) + ' 资产赛'
                : '无限期破产制'
          ) +
          row('物价指数', index(s) + ' 倍') +
          row(calendar(s.day).month + ' 月 ' + calendar(s.day).date + ' 日 · 距月结', calendar(s.day).left + ' 天') +
          row('本局最高资产', fmt(s.peak)) +
          group(key('open', '新闻回顾', 'log'), key('open', '重新开局', 'setup'),
            ...(!s.turn && s.phase === 'ready' && !me.sleepwalk && me.god !== '死神' ?
              [key('open', '投降召唤死神', 'surrender')] : []))
      );
    case 'log':
      return section(
        '新闻回顾',
        s.roamers.map((r) => roamerRow(s, r, true)).join('') +
          s.log.map((m) => `<div class="mp-row">${m}</div>`).join('')
      );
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
    case 'bank':
      return section(
        sites.bank + (s.left ? ' · 路过' : ' · 停留'),
        row('现金', fmt(me.cash)) +
          row('存款', fmt(me.bank)) +
          row(me.loanDebt ? '借款期间停发存息' : '月息 10%', '还有 ' + (calendar(s.day).left) + ' 天月结') +
          group(
            ...[1000, 5000, 0].flatMap((n) => [
              key('bank', n ? '存 ' + fmt(n) : '全存', n || me.cash, '', !me.cash || me.cash < n),
              key('bank', n ? '取 ' + fmt(n) : '全取', -(n || me.bank), '', !me.bank || me.bank < n),
            ])
          ) +
          '<div class="mp-transfer"><input data-field-key="bank-amount" aria-label="自定金额" inputmode="numeric" type="text" placeholder="输入整数" autocomplete="off">' +
          key('transfer', '存入', 'deposit', '', !me.cash) + key('transfer', '取出', 'withdraw', '', !me.bank) +
          (!s.left ? key('transfer', '还款', 'repay', '', !me.loanDebt || (!me.cash && !me.bank)) : '') + '</div>' +
          (bankMode(s) === 'passBank' ? '<p>路过只能存取款，停留银行才可贷款/还款。</p>' : loanPanel(s, me) + companyLink(s)),
        done, '', '', 'bank', 'bank'
      );
    case 'travel':
      return section(
        tileLabel(t),
        companyLink(s) + itinerary(s, t, ui) + (me.cash < fee ? '<small>现金不足</small>' : ''),
        key('travel', '前往' + tileLabel(board(s)[destination(t, ui)]), destination(t, ui), 'mp-primary', me.cash < fee) + done,
        '', '', 'travel', t.kind
      );
    case 'magic':
      return section(
        '魔法屋 · 免费',
        row('抽中条件', s.magic ?? '现金最多的人') +
          row('一起生效', magicTargets(s).map(name).join('、')) +
          '<p>住院、坐牢和命运处罚可用免罪卡或嫁祸卡。变卖按九折换券。</p>' +
          group(...Object.entries(spells).map(([id, label]) => key('spell', label, id))),
        key('done', '离开'), '', '', 'magic', 'magic'
      );
    case 'jail':
    case 'hospital': {
      const hospital = s.phase === 'hospital';
      const releases = s.players.filter((q) => q.id && !q.out && q[s.phase]).map((q) =>
        key('release', '帮' + name(q) + (hospital ? '出院' : '出狱') + ' · ' + vouchers.release + '券',
          q.id, '', me.points < vouchers.release));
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
        '<div class="mp-note">' + (full ? '地图已有 4 名游荡者，暂时无法雇人。'
          : '出门先走一步，每天走 1 到 3 步，最多 8 天。同种只雇一人，小偷可多次出手。') + '</div>' +
          (releases.length ? group(...releases) : row(hospital ? '代办出院' : '保释玩家', '暂无可帮助的玩家')) +
          companyLink(s) + offers.map(([, h]) => row(h.kind, h.effect)).join(''),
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
  const allowed = !s.turn && s.phase === 'lottery' && !p.sleepwalk;
  const hint = p.cash < 1000 ? '现金不足' : '点号码立即购买，每次停留限一张';
  const buttons = Array.from({ length: 36 }, (_, i) => {
    const n = i + 1,
      owner = tickets[n];
    return key(
      'ticket',
      '<b>' + n + '</b><small>' + (owner == null ? '未售' : name(s.players[owner])) + '</small>',
      n,
      owner === 0 ? 'mp-mine' : '',
      !allowed || p.cash < 1000 || owner != null
    );
  });
  const c = calendar(s.day), days = c.date < 15 ? 15 - c.date : c.days - c.date + 15;
  return section(
    '彩票屋 · 每月 15 日开奖',
    row('本期奖池', fmt(pool) + ' · ' + days + ' 天后开奖') +
      row('每张 1000 · 已有 ' + count + ' 张', '现金 ' + fmt(p.cash)) +
      '<div class="mp-numbers">' +
      buttons.join('') +
      '</div>' +
      '<div class="mp-note">' +
      hint +
      ' · 空奖时号码和奖池一起滚存</div>',
    key('done','离开彩票屋')
  );
}
function loanPanel(s, p) {
  const limit = loanLimit(s, p);
  return (chairman(s,6)?.id === p.id ? row('银行董事长','已加 10000 融资额度') : '') + (s.loanResume > s.day ? row('暂停放款', '第 ' + s.loanResume + ' 天恢复') : '') + row('90 天免息 · 存入银行', '还可借 ' + fmt(limit)) +
    group(key('transfer', '按输入金额借款', 'borrow', '', !limit),
      key('borrow', '借 10,000', 10000, '', limit < 10000)) +
    row(p.loanDebt ? '待还 ' + fmt(p.loanDebt) : '暂无欠款',
      p.loanDebt ? '第 ' + p.loanDue + ' 天到期 · 先扣存款' : '追加借款共用到期日') +
    group(p.loanDebt
      ? key('repay', '提前还清 · ' + fmt(p.loanDebt), '', 'mp-gold', p.bank + p.cash < p.loanDebt)
      : key('borrow', '借满额度 · ' + fmt(limit), limit, '', !limit));
}
function auctionPanel(s) {
  const a = s.auction,
    t = board(s)[a.tile],
    lot = a.lot,
    bidder = s.players[a.queue[0]];
  const title = lot.chain ? '连锁店' : lot.type === 'land' ? buildings[lot.level] : sites[lot.type];
  const raise = (n, label) =>
    key('bid', label, n, '', (n === 0 && a.bidder >= 0) || !!bidder.id || bidder.cash < a.price + n);
  const reason = a.caster != null ? '款归' + name(s.players[a.caster]) : a.dawn || !s.players[lot.owner].out ? '贷款到期' : '破产';
  return section(
    '地产拍卖会 · ' + reason,
    glyph(lot.chain ? 'chain' : lot.type === 'plot' ? 'estate' : lot.type, lot.owner) +
      row(t.landmark, title + (lot.level ? ' · Lv.' + lot.level : '')) +
      row('市值', fmt(value(s, t, lot.level))) +
      row(a.bidder < 0 ? '六折底价' : '领先 · ' + name(s.players[a.bidder]), fmt(a.price)) +
      row('轮到' + name(bidder) + '出价', '现金 ' + fmt(bidder.cash)) +
      group(
        raise(0, '按底价'),
        raise(500, '+500'),
        raise(1000, '+1000'),
        raise(5000, '+5000'),
        key('bid', '跳过本地块', -1, '', !!bidder.id)
      ),
    '',
    'mp-auction'
  );
}
