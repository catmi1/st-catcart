const query = new URL(import.meta.url).search;
const { key, fmt, icon, location, status } = await import(new URL(`./hud.js${query}`, import.meta.url).href);
const { maps, board, here, choices, shops, sites, isProperty, buildings } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { cards, gods, roles, stocks } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { name, owned } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);
const { worth, value, cost, rent, index, equity } = await import(
  new URL(`../engine/economy.js${query}`, import.meta.url).href
);
const { fare, ranking } = await import(new URL(`../engine/core.js${query}`, import.meta.url).href);
const { shop } = await import(new URL(`./shop.js${query}`, import.meta.url).href);
const { art } = await import(new URL(`./art.js${query}`, import.meta.url).href);

const row = (a, b) => `<div class="mp-row"><span>${a}</span><b>${b}</b></div>`;
const group = (...children) => `<div class="mp-actions">${children.join('')}</div>`;
const close = key('close', '返回棋盘');
const done = key('done', '继续前行');
const section = (title, body, actions = close, style = '') =>
  `<div class="mp-mask ${style}"><section class="mp-sheet" role="dialog" aria-label="${title}"><h3>${title}</h3><div class="mp-scroll" data-node-key="${title}">${body}</div>${group(actions)}</section></div>`;
const rulebook = [
  [
    '怎么开始',
    '先选地图、人数和赛制。每天每人走一回合，金边表示轮到谁。掷骰前可用一张卡，金色数字是前方步数，路口点箭头选方向。',
  ],
  [
    '看地图',
    '单指拖动，双指缩放。点小地图跳过去，点跟人回到当前玩家。点地砖看价格、神明和路障。飞机和船能跨区，途中换乘保留余下步数。',
  ],
  [
    '买地收租',
    '停在空地可以买地，再停到自己的住宅就能加盖。同一商圈内每多一块相邻的自家地加收两成，购物中心加成翻倍。旅馆让对手休息两天，研究所每三天送卡，公园每天送券。',
  ],
  [
    '钱与股票',
    '路过银行能存取，每十五天存款加一成，另送月度宝箱。每五天物价涨五点。股票每天最多涨跌一成。缺钱会自动取款、卖股、抵押再卖地。抵押期间停租。',
  ],
  [
    '用卡与神明',
    '道具屋用点券买卡，最多八张，满手时赠卡折为十点券。路遇神明会附身五天，后来的会替换前一位。住院或入狱期间收不到租金。点顶栏头像定位，点资产查看全员状态。',
  ],
  [
    '怎样获胜',
    '资产是现金、存款、股票和房价之和，扣掉抵押款。限时赛到期比资产，目标赛先达标获胜。淘汰赛每五天扣当天数乘四十的维护费，撑到最后获胜。资产相同按座次排。',
  ],
];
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
      row('赛制', '') +
      options('mode', [
        ['time', '财富榜'],
        ['goal', '资产赛'],
        ['knockout', '淘汰赛'],
      ]) +
      (c.mode === 'time'
        ? options(
            'limit',
            [30, 60, 90].map((n) => [n, n + ' 天'])
          )
        : c.mode === 'goal'
          ? options('target', [
              [150000, '150,000'],
              [300000, '300,000'],
            ])
          : '每五天缴纳维护费，最后一人获胜'),
    key('start', '开始游戏', '', 'mp-primary') + (ui.fresh ? '' : close)
  );
}
function market(s, ui) {
  const me = s.players[0],
    qty = ui.qty;
  const line = s.market
    .map(({ price, change, trend }, i) => {
      const n = me.shares[i];
      const buttons = ['买', '卖']
        .map((label, j) =>
          key(
            'trade',
            label,
            i + ',' + j,
            '',
            !canManage(s) || (j ? n : Math.floor(me.cash / price)) < (qty || 1)
          )
        )
        .join('');
      return `<div class="mp-quote"><span>${stocks[i]}<small>${n ? '持 ' + n + ' 股 · 成本 ' + Math.round(me.basis[i] / n) : '未持有'}</small></span><b class="${change > 0 ? 'mp-red' : change < 0 ? 'mp-green' : ''}">${price}<small>${change > 0 ? '+' : ''}${change}%${trend ? (trend > 0 ? ' 红' : ' 黑') + Math.abs(trend) : ''}</small></b>${buttons}</div>`;
    })
    .join('');
  return section(
    '证券行情 · 第' + s.day + '天',
    row('现金', fmt(me.cash)) +
      group(...[10, 50, 0].map((n) => key('qty', n ? n + ' 股' : '全仓', n, n === qty ? 'mp-gold' : ''))) +
      line +
      row('持股市值', fmt(equity(s, me))) +
      row('持仓盈亏', fmt(equity(s, me) - me.basis.reduce((a, b) => a + b))) +
      (!canManage(s) ? '轮到你时可交易' : '')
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
    name(p) + ' · ' + roles[p.role].join(' · '),
    group(...s.players.map((q) => key('player', name(q), q.id, p.id === q.id ? 'mp-gold' : ''))) +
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
function offer(s, t, detail = false) {
  const p = s.players[0],
    lot = s.plots[t.id],
    price = cost(s, p, t);
  const next = { owner: 0, level: lot ? lot.level + 1 : 0, type: t.kind };
  const title = location(s, t),
    label = lot ? '加盖' + buildings[next.level] : '买下地块';
  const kind = lot?.type || t.kind;
  const drawing = art[kind === 'land' ? 'land' + (lot?.level || 0) : kind];
  const preview = `<svg class="mp-model" viewBox="-34 -50 68 70"><path d="M-32 0 0-17 32 0 0 17Z" fill="var(--mp-top)" stroke="var(--spa-gold)"/>${drawing}</svg>`;
  if (detail)
    return section(
      title,
      preview +
        (isProperty(t)
          ? row('商圈', t.city) +
            row('归属', lot ? name(s.players[lot.owner]) : '待售') +
            row('市值', fmt(value(s, t))) +
            row('过路费', fmt(rent(s, t, p, lot || next))) +
            (lot?.closed ? '查封剩 ' + lot.closed + ' 天' : '') +
            (lot?.loan ? '已抵押' : '')
          : '') +
        (s.spirits[t.id] ? row(s.spirits[t.id], gods[s.spirits[t.id]]) : '') +
        (s.traps[t.id] || '') +
        t.travel.map((id) => row('前往', board(s)[id].city)).join(''),
      (p.hand.includes('路障') && !s.turn && s.phase === 'ready' && !s.used
        ? key('block', '放路障', t.id, '', !!s.traps[t.id] || s.players.some((q) => !q.out && q.pos === t.id))
        : '') + close
    );
  return section(
    title,
    preview +
      row('商圈', t.city) +
      row(lot ? '加盖费用' : '购地价格', fmt(price)) +
      row('建成后过路费', fmt(rent(s, t, null, next))) +
      (kind === 'land' && next.level < 5
        ? row('下次加盖', fmt(Math.floor((value(s, t, 0) * (p.god === '小穷神' ? 65 : 50)) / 100)))
        : '') +
      row(p.cash >= price ? '购后余现金' : '现金还差', fmt(Math.abs(p.cash - price))) +
      (price > p.cash ? group(key('player', '处理资产', 0), key('open', '卖出股票', 'stocks')) : ''),
    key('buy', label + ' · ' + fmt(price), '', 'mp-primary', p.cash < price) +
      key('done', '暂不' + (lot ? '加盖' : '购买')),
    'mp-low'
  );
}
function hand(s, ui) {
  const list = s.players[0].hand;
  return section(
    '手牌道具 · ' + list.length + ' / 8',
    (s.used ? '本回合已用卡' : '掷骰前可用一张卡') +
      `<div class="mp-cards">${list.map((c) => key('pick', `<b>${c}</b><small>${cards[c][2]}</small>`, c, ui.card === c ? 'mp-gold' : '', s.turn !== 0 || s.phase !== 'ready' || s.used)).join('')}</div>` +
      (!list.length ? '手牌用完了，路过道具屋记得补充' : ''),
    (ui.card ? key('use', '使用 · ' + ui.card, '', 'mp-primary') : '') + key('close', '收起手牌'),
    'mp-low'
  );
}
function targets(s, ui) {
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
          : kind === 'warp'
            ? [key('aim', '自己移动', 'tile'), key('aim', '移动路障或神明', 'source')]
            : shops.map((k) => key('rebuild', sites[k], k, '', s.plots[ui.tile]?.type === k));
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
export function panel(s, ui) {
  const me = s.players[0],
    t = here(s),
    fee = fare(s, t);
  switch (ui.panel || prompt(s)) {
    case 'rules':
      return section(
        '大富翁 · 玩法说明',
        rulebook
          .map(
            ([title, text], i) => `<details ${i ? '' : 'open'}><summary>${title}</summary>${text}</details>`
          )
          .join('') +
          `<details><summary>十位神明</summary>${Object.entries(gods)
            .map(([g, d]) => row(g, d))
            .join('')}</details>`,
        key('close', ui.fresh ? '选择地图' : '知道了', '', 'mp-primary')
      );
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
          s.mode === 'time' ? s.limit + ' 天财富榜' : s.mode === 'goal' ? fmt(s.target) + ' 资产赛' : '淘汰赛'
        ) +
          row('物价指数', index(s) + '%') +
          row('距离月结', 15 - ((s.day - 1) % 15) + ' 天') +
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
      return market(s, ui);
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
          row('月息 10%', '还有 ' + (15 - ((s.day - 1) % 15)) + ' 天月结') +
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
