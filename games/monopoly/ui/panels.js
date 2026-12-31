const query = new URL(import.meta.url).search;
const { key, fmt, icon, location, status } = await import(new URL(`./hud.js${query}`, import.meta.url).href);
const { maps, board, here, choices, shops, sites, isProperty, buildings } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { cards, gods, badGod, roles, stocks } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { name, owned } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);
const { worth, value, cost, rent, index, equity } = await import(
  new URL(`../engine/economy.js${query}`, import.meta.url).href
);
const { fare, ranking } = await import(new URL(`../engine/core.js${query}`, import.meta.url).href);
const { shop, cardLabel } = await import(new URL(`./shop.js${query}`, import.meta.url).href);
const { art, artFor } = await import(new URL(`./art.js${query}`, import.meta.url).href);

const { guide, model, effect } = await import(new URL(`./guide.js${query}`, import.meta.url).href);
const { market } = await import(new URL(`./market.js${query}`, import.meta.url).href);
const row = (a, b) => `<div class="mp-row"><span>${a}</span><b>${b}</b></div>`;
const group = (...children) => `<div class="mp-actions">${children.join('')}</div>`;
const close = key('close', '返回棋盘');
const done = key('done', '继续前行');
const section = (title, body, actions = close, style = '', header = '', scrollKey = title) =>
  `<div class="mp-mask ${style}"><section class="mp-sheet" role="dialog" aria-label="${title}"><h3>${title}</h3>${header}<div class="mp-scroll" data-node-key="${scrollKey}">${body}</div>${group(actions)}</section></div>`;
function setup(ui) {
  const c = ui.config;
  const options = (field, items) =>
    group(
      ...items.map(([v, title]) => key('config', title, field + ',' + v, c[field] === v ? 'mp-gold' : ''))
    );
  return section(
    '开启旅程',
    row('路线', '从小到大') +
      options(
        'map',
        Object.values(maps).map((m) => [m.id, m.name + '<br>' + m.tiles.length + ' 格'])
      ) +
      row('人数', '你和电脑对手') +
      options(
        'count',
        [2, 3, 4].map((n) => [n, n + ' 人'])
      ) +
      row('角色', '其余角色担任对手') +
      options(
        'role',
        roles.map(([n, r], i) => [i, n + ' · ' + r])
      ) +
      `<div class="mp-note"><b>${roles[c.role][0]}（${roles[c.role][1]}）</b>${roles[c.role][2]}</div>` +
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
          : '<small>不限天数，把对手全部逼破产即获胜（经典大富翁默认玩法）</small>'),
    key('start', '开始游戏', '', 'mp-primary') + (ui.fresh ? '' : close)
  );
}
const canManage = (s) => s.turn === 0 && ['ready', 'bank', 'offer'].includes(s.phase);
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
    name(p) + ' · ' + roles[p.role][0] + '（' + roles[p.role][1] + '）',
    group(...s.players.map((q) => key('player', name(q), q.id, p.id === q.id ? 'mp-gold' : ''))) +
      `<div class="mp-note">${roles[p.role][2]}</div>` +
      row('所在位置', p.out ? '出局' : location(s, board(s)[p.pos])) +
      row('总资产', fmt(worth(s, p))) +
      row('现金 / 存款', fmt(p.cash) + ' / ' + fmt(p.bank)) +
      row('持股市值', fmt(equity(s, p))) +
      row('点券 / 手牌', p.points + ' / ' + p.hand.length) +
      row('当前状态', status(p).join(' ') || '自由行动') +
      (p.free ? '下次免租' : '') +
      (p.god ? row(p.god, gods[p.god]) : '') +
      actions,
    close
  );
}
function businessChoices(s, t) {
  const lot = s.plots[t.id];
  const price = cost(s, s.players[0], t);
  const level = lot?.level || 1;
  return `<div class="mp-cards mp-business">${shops.map((type) => {
    const free = type === 'park' || type === 'lab';
    const nextLv = type === 'park' ? 1 : level;
    const due = free ? 0 : rent(s, t, null, { ...lot, owner: lot?.owner ?? 0, level: nextLv, type });
    return key(
      lot ? 'rebuild' : 'buy',
      model(type === 'park' ? 'park' : type + nextLv) +
        `<b>${sites[type]}</b><small>${effect(type, nextLv)}</small><strong>${free ? '免过路费' : '租金 ' + fmt(due)}</strong>`,
      type,
      '',
      lot ? lot.type === type : s.players[0].cash < price
    );
  }).join('')}</div>`;
}
function offer(s, t, detail = false) {
  const p = s.players[0],
    lot = s.plots[t.id],
    price = cost(s, p, t);
  const balance = row(p.cash >= price ? '支付后余现金' : '现金还差', fmt(Math.abs(p.cash - price))) +
    (price > p.cash ? group(key('player', '处理资产', 0), key('open', '卖出股票', 'stocks')) : '');
  if (t.plaza && !lot && !detail)
    return section(
      '4 格大型商业空地 · 买下并修建',
      row(t.city + ' · ' + t.landmark, '地价 ' + fmt(price)) +
        balance + '<b>点选一座建筑，立即买地并建成 Lv.1</b>' + businessChoices(s, t),
      key('done', '暂不购买'),
      'mp-low'
    );
  if (!detail && (lot?.loan || lot?.closed || lot?.type === 'park' || lot?.level >= 5))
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
  const next = { owner: 0, level: lot ? lot.level + 1 : 0, type: lot?.type || t.kind };
  const title = location(s, t),
    label = t.plaza ? '加盖至 Lv.' + next.level : lot ? '加盖' + buildings[next.level] : '买下地块';
  const kind = lot?.type || t.kind;
  const drawing = artFor(kind, lot ? lot.level : 0);
  const preview = `<svg class="mp-model" viewBox="-34 -50 68 70"><path d="M-32 0 0-17 32 0 0 17Z" fill="var(--mp-top)" stroke="var(--spa-gold)"/>${drawing}</svg>`;
  if (detail)
    return section(
      title,
      preview +
        (isProperty(t)
          ? row('商圈', t.city) +
            row('归属', lot ? name(s.players[lot.owner]) : '待售') +
            row('市值', fmt(value(s, t))) +
            (t.plaza && !lot ? row('停在入口', '买地后四选一修建') :
              row('过路费', kind === 'park' || kind === 'lab' ? '免过路费' : fmt(rent(s, t, p, lot || next)))) +
            (t.plaza && lot ? row('建筑效果', effect(kind, lot.level)) : '') +
            (lot?.closed ? '查封剩 ' + lot.closed + ' 天' : '') +
            (lot?.loan ? '已抵押' : '')
          : '') +
        (s.spirits[t.id] ? row(s.spirits[t.id], gods[s.spirits[t.id]]) : '') +
        (s.traps[t.id] || '') +
        t.travel.map((id) => row('前往', board(s)[id].city)).join(''),
      (p.hand.includes('路障') && !s.turn && s.phase === 'ready'
        ? key('block', '放路障', t.id, '', !!s.traps[t.id] || s.players.some((q) => !q.out && q.pos === t.id))
        : '') + close
    );
  return section(
    title,
    preview +
      row('商圈', t.city) +
      row(lot ? '加盖费用' : '购地价格', fmt(price)) +
      row('建成后过路费', kind === 'park' || kind === 'lab' ? '免过路费' : fmt(rent(s, t, null, next))) +
      (t.plaza ? row('加盖后', effect(kind, next.level)) : '') +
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
  const locked = s.turn !== 0 || s.phase !== 'ready';
  return section(
    '手牌道具 · ' + list.length + ' / 8',
    `<div class="mp-row"><span>${locked ? '轮到你且掷骰前可用' : '掷骰前可连续使用多张卡'}</span><b>${list.length} / 8 张</b></div>` +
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
      (!list.length ? '<div class="mp-note">手牌用完了，路过道具屋或踩宝箱记得补充</div>' : ''),
    (ui.card ? key('use', '使用 · ' + ui.card, '', 'mp-primary') : '') + key('close', '收起手牌'),
    'mp-low'
  );
}
function targets(s, ui) {
  if (ui.card === '改建卡')
    return section(ui.card, cards[ui.card][2] + businessChoices(s, board(s)[ui.tile]), key('open', '返回手牌', 'hand'));
  const kind = cards[ui.card][0];
  const buttons =
    kind === 'steps'
      ? [1, 2, 3, 4, 5, 6].map((i) => key('fire', i + ' 步', i))
      : kind === 'stock'
        ? stocks.map((n, i) => key('fire', n, i))
        : kind === 'enemy'
          ? s.players
              .slice(1)
              .filter((p) => !p.out)
              .map((p) => key('fire', name(p) + ' · ' + fmt(p.cash), p.id))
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
        const arrow = icon(
          '<path d="M2 10H18M11 3l7 7-7 7"/>',
          (Math.atan2(a.y - t.y, a.x - t.x) * 180) / Math.PI
        );
        return key('step', arrow + location(s, a) + ' ' + (s.traps[i] || s.spirits[i] || ''), i);
      })
      .join(''),
    '',
    'mp-low'
  );
}
export function prompt(s) {
  if (s.phase === 'over') return 'over';
  if (s.turn) return '';
  if (s.phase === 'move') return choices(s).length > 1 ? 'route' : '';
  return ['ready', 'end', 'skip'].includes(s.phase) ? '' : s.phase;
}
function godPanel(s) {
  const me = s.players[0];
  const cardOf = (p) => {
    const evil = badGod(p.god);
    const tip =
      p.id === 0 && evil
        ? me.hand.includes('送神卡') || me.hand.includes('嫁祸卡')
          ? '<p class="mp-god-hint">你手里有送神卡或嫁祸卡，掷骰前点下方「打开手牌」就能立刻甩掉。</p>'
          : '<p class="mp-god-hint">路过道具屋可买「送神卡」送走，或「嫁祸卡」转给对手。</p>'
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
    me.god && badGod(me.god) && s.turn === 0 && s.phase === 'ready' && (me.hand.includes('送神卡') || me.hand.includes('嫁祸卡'))
      ? key('open', '打开手牌甩掉', 'hand', 'mp-primary')
      : '';
  return section('当前附身神明', body, openHand + close);
}
export function panel(s, ui) {
  const me = s.players[0],
    t = here(s),
    fee = fare(s, t);
  switch (ui.panel || prompt(s)) {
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
        row(
          maps[s.map].name,
          s.mode === 'time' ? s.limit + ' 天限时赛' : s.mode === 'goal' ? fmt(s.target) + ' 资产赛' : '无限期破产制'
        ) +
          row('物价指数', index(s) + '%') +
          row('距离月结', 30 - ((s.day - 1) % 30) + ' 天') +
          row('本局最高资产', fmt(s.peak)) +
          group(key('open', '新闻回顾', 'log'), key('open', '重新开局', 'setup'))
      );
    case 'log':
      return section('新闻回顾', s.log.map((m) => `<div class="mp-row">${m}</div>`).join(''));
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
      return offer(s, board(s)[ui.tile], true);
    case 'offer':
      return offer(s, t);
    case 'route':
      return route(s);
    case 'bank':
      return section(
        t.city + '银行',
        row('现金', fmt(me.cash)) +
          row('存款', fmt(me.bank)) +
          row('月息 10%', '还有 ' + (30 - ((s.day - 1) % 30)) + ' 天月结') +
          group(
            ...[1000, 5000, 0].flatMap((n) => [
              key('bank', n ? '存 ' + fmt(n) : '全存', n || me.cash, '', !me.cash || me.cash < n),
              key('bank', n ? '取 ' + fmt(n) : '全取', -(n || me.bank), '', !me.bank || me.bank < n),
            ])
          ),
        done
      );
    case 'bail':
      return section(
        '服刑中',
        '还有 ' + me.jail + ' 天，保释后可立即行动',
        key('bail', '保释 · 1,200', '', 'mp-primary', me.cash < 1200) + key('done', '继续服刑')
      );
    case 'travel':
      return section(
        t.city + sites[t.kind],
        row('交通费', fmt(fee)) +
          group(...t.travel.map((i) => key('travel', '前往' + board(s)[i].city, i, '', me.cash < fee))),
        done
      );
    case 'magic':
      return section(
        '魔法屋 · ' + me.points + ' 点券',
        '每次花费 25 点券' +
          group(
            ...['请善神', '抽两张卡', '对手慢行两天'].map((n, i) =>
              key('spell', n, ['bless', 'draw', 'slow'][i], '', me.points < 25)
            )
          ),
        key('done', '离开')
      );
    case 'jail':
      return section(
        t.city + '监狱 · 雇佣恶人（' + me.points + ' 点券）',
        '<div class="mp-note">正常路过监狱不会坐牢，可以花点券保释里面的小偷或强盗替你干活：</div>' +
          row('保释小偷 · 60 点券', '偷点券最多对手一半点券 + 清前方 6 步障碍') +
          row('保释强盗 · 80 点券', '抢现金最多对手 15% 现金 + 抽走一张手牌') +
          group(
            key('facility', '保释小偷 · 60券', 'thief', 'mp-gold', me.points < 60),
            key('facility', '保释强盗 · 80券', 'robber', 'mp-primary', me.points < 80)
          ),
        key('done', '平安离开')
      );
    case 'hospital': {
      const cursed = badGod(me.god) || me.bomb > 0;
      return section(
        t.city + '医院 · 大厅服务（' + me.points + ' 点券）',
        '<div class="mp-note">正常路过医院不会住院，可以花点券急诊驱邪或雇佣流氓收保护费：</div>' +
          row('急诊驱邪 · 30 点券', cursed ? '立刻送走恶神/拆定时炸弹' : '当前未染恶神或炸弹') +
          row('雇佣流氓 · 70 点券', '向地产最多对手收每处 500（保底 1,000）保护费') +
          group(
            key('facility', '急诊驱邪 · 30券', 'cure', 'mp-gold', me.points < 30 || !cursed),
            key('facility', '雇佣流氓 · 70券', 'thug', 'mp-primary', me.points < 70)
          ),
        key('done', '平安离开')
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
