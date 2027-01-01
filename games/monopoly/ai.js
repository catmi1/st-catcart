const query = new URL(import.meta.url).search;
const { board, here, choices, isProperty, fixedLevel } = await import(
  new URL(`./data/maps.js${query}`, import.meta.url).href
);
const { badGod, cards, vouchers, research } = await import(new URL(`./data/catalog.js${query}`, import.meta.url).href);
const { active, allied, openRoad } = await import(new URL(`./engine/base.js${query}`, import.meta.url).href);
const { cost, rent, worth, tradeLimit, closedMarket, value, bankMode, loanLimit, index } = await import(
  new URL(`./engine/economy.js${query}`, import.meta.url).href
);
const { canBuild, blastZone, threatened } = await import(
  new URL(`./engine/effects.js${query}`, import.meta.url).href
);
const { inventory, partners, evaluateExchange } = await import(new URL(`./engine/exchange.js${query}`, import.meta.url).href);
const { dangerous, roamerLimit } = await import(new URL(`./engine/roamers.js${query}`, import.meta.url).href);
const { targets } = await import(new URL(`./engine/magic.js${query}`, import.meta.url).href);
const { fare, sleepwalkAction } = await import(new URL(`./engine/core.js${query}`, import.meta.url).href);

// Look ahead only as far as the visible roll. Avoid mines even on intermediate tiles.
function score(s, p, id, prev, left, distance = s.drive || left) {
  const t = board(s)[id],
    lot = s.plots[id];
  if (s.traps[id] === '地雷' || s.roamers.some((r) => r.kind !== '间谍' && r.pos === id && dangerous(s, r, p))) return -9000;
  let bonus = s.spirits[id] ? (badGod(s.spirits[id]) ? -2500 : 1500) : 0;
  if (left > 1 && !s.traps[id])
    return bonus + Math.max(...t.links.filter((i) => i !== prev).map((i) => score(s, p, i, id, left - 1, distance)));
  if (lot) {
    if (lot.owner === p.id) return bonus + (lot.type === 'plot' || (lot.type === 'lab' && !lot.project) ? 2200 : 800);
    const view = lot.type === 'gas' && !s.drive ? { ...s, driveDice: p.dice, drive: distance } : s;
    return bonus - rent(view, t, p, null, false, lot.type === 'hotel' ? 3 : 4);
  }
  if (t.kind === 'land' && p.cash >= cost(s, p, t))
    return bonus + 1200 + rent(s, t, null, { type: 'land', owner: p.id, level: 0 });
  if (isProperty(t)) return bonus + (p.cash >= cost(s, p, t) ? 1200 : 0);
  return bonus + (t.kind === 'shop' && p.points > 20 ? 1000 : 300);
}
const HOSTILE_CARDS = new Set([
  '飞弹',
  '核子飞弹',
  '梦游卡',
  '嫁祸卡',
  '定时炸弹',
  '地雷',
  '路障',
  '抢夺卡',
  '陷害卡',
  '冬眠卡',
  '乌龟卡',
  '查税卡',
  '均贫卡',
  '拆屋卡',
  '怪兽卡',
  '查封卡',
  '购地卡',
]);
function strategy(s, p) {
  const others = s.players.filter((q) => !q.out && q.id !== p.id && !allied(p, q));
  // Break equal-worth ties across rounds instead of always dogpiling Player 0.
  const order = (q) => (q.id + s.day + p.id) % s.players.length;
  const rival = others.slice().sort((a, b) => worth(s, b) - worth(s, a) || order(a) - order(b))[0];
  if (!s.used) {
    const enemy = others.slice().sort((a, b) => b.cash - a.cash || order(a) - order(b))[0];
    const priority = [['购地卡'], ['红卡'], ['抢夺卡', '冬眠卡'], ['飞弹', '定时炸弹', '地雷']][p.role];
    for (const card of [...priority, ...p.hand]) {
      if (!p.hand.includes(card)) continue;
      // Opening grace period: let everyone establish positions on Days 1-2 before hostile card attacks.
      if (s.day <= 2 && HOSTILE_CARDS.has(card)) continue;
      if (!rival && (HOSTILE_CARDS.has(card) || ['同盟卡', '黑卡'].includes(card))) continue;
      let target = rival?.id;
      if (card === '遥控骰子') {
        if (p.slow) continue;
        const scores = Array.from({ length: 6 }, (_, i) =>
          Math.max(...choices(s).map((id) => score(s, p, id, p.pos, i + 1)))
        );
        target = scores.indexOf(Math.max(...scores)) + 1;
      } else if (card === '时光机') {
        const before = s.previous?.players[p.id];
        if (!before?.hand.includes(card) || worth(s.previous, before) <= worth(s, p) + 5000) continue;
        return { type: 'card', card };
      } else if (card === '传送机' || card === '传送卡') {
        target = board(s).find((tile) => {
          const lot = s.plots[tile.id];
          return lot?.owner === p.id && !lot.loan && !lot.closed && !s.traps[tile.id] &&
            ((lot.type === 'plot' && p.cash >= cost(s, p, tile)) || (lot.type === 'lab' && !lot.project));
        })?.id;
        if (target === undefined) continue;
      } else if (['路障', '地雷'].includes(card)) {
        target = choices(s, rival).find((i) => openRoad(s, i));
        if (target === undefined) continue;
      } else if (card === '改建卡') {
        const home = board(s).find((t) => {
          const lot = s.plots[t.id];
          return lot?.owner === p.id && lot.type === 'land' && lot.level === 1 && !lot.chain && !lot.loan &&
            !board(s).some((b) => b.id !== t.id && b.city === t.city && s.plots[b.id]?.owner === p.id && !s.plots[b.id].chain);
        });
        if (!home) continue;
        return { type: 'card', card, target: home.id, building: 'chain' };
      } else if (card === '机器工人') {
        target = board(s).find((t) => canBuild(p, s.plots[t.id]))?.id;
        if (target === undefined) continue;
      } else if (card === '核子飞弹') {
        target = rival.pos;
        if (rival.hospital || blastZone(s, target).has(p.pos)) continue;
      } else if (card === '飞弹') {
        const lot = s.plots[rival.pos];
        if (p.pos === rival.pos || rival.hospital || (!lot?.level && worth(s, rival) <= worth(s, p)))
          continue;
        target = rival.pos;
      } else if (card === '购地卡') {
        target = board(s).find(
          (t) =>
            t.kind === 'land' &&
            s.plots[t.id]?.owner === rival.id &&
            !s.plots[t.id].loan &&
            !s.plots[t.id].closed &&
            cost(s, p, t) + 2000 < p.cash
        )?.id;
        if (target === undefined) continue;
      } else if (['拆屋卡', '怪兽卡', '查封卡'].includes(card)) {
        target = board(s).find((t) => {
          const l = s.plots[t.id];
          return (
            l?.owner === rival.id &&
            !l.loan &&
            !l.closed &&
            ((l.type === 'land' && l.level) || card === '查封卡')
          );
        })?.id;
        if (target === undefined) continue;
      } else if (cards[card][0] === 'stock') {
        const holdings = card === '红卡' ? p.shares : rival.shares;
        target = holdings.indexOf(Math.max(...holdings));
      } else if (card === '均贫卡') {
        if (enemy.cash <= p.cash + 1500) continue;
        target = enemy.id;
      } else if (card === '查税卡') {
        target = enemy.id;
      } else if (
        (card === '抢夺卡' && !rival.hand.length) ||
        (card === '定时炸弹' && rival.bomb) ||
        (card === '免费卡' && p.free) ||
        (card === '免罪卡' && p.pardon) ||
        (card === '复仇卡' && p.revenge) ||
        (card === '梦游卡' && rival.sleepwalk) ||
        (card === '送神卡' && !badGod(p.god)) ||
        (card === '嫁祸卡' && !badGod(p.god) && !p.bomb) ||
        ['转向卡', '均富卡', '停留卡'].includes(card)
      )
        continue;
      if (threatened(s, card, target).some((a) => allied(p, a))) continue;
      if (card === '抢夺卡') {
        const prices = rival.hand.map((c) => cards[c][1]);
        return { type: 'card', card, target, cardIndex: prices.indexOf(Math.max(...prices)) };
      }
      return { type: 'card', card, target };
    }
  }
  if (s.day > 2 && p.id && p.cash >= 5500 && !Object.values(s.lottery.tickets).includes(p.id)) {
    const n = Array.from({ length: 30 }, (_, i) => 1 + ((s.seed + i + p.id) % 30)).find(
      (n) => s.lottery.tickets[n] == null
    );
    if (n) return { type: 'ticket', n };
  }
  if (closedMarket(s)) return { type: 'roll' };
  const i = p.shares.findIndex(
    (n, i) => n > 0 && !tradeLimit(s.market[i], false) && (p.bank < 1600 || s.market[i].trend < 0)
  );
  if (i >= 0) return { type: 'trade', i, buy: false, n: 0 };
  const picks = s.market
    .map((m, i) => ({ ...m, i }))
    .filter((m) => !tradeLimit(m, true) && m.trend >= 0 && m.price * 10 + 6000 <= p.bank)
    .sort((a, b) => b.trend - a.trend || b.change - a.change);
  if (picks.length && p.shares.every((n) => n === 0) && (p.role === 1 || picks[0].trend > 0))
    return { type: 'trade', i: picks[0].i, buy: true, n: 10 };
  return { type: 'roll' };
}
function chooseBusiness(s, p, t) {
  const linked = board(s).some(({ id, city }) => city === t.city &&
    s.plots[id]?.owner === p.id && s.plots[id].type === 'land' && !s.plots[id].chain);
  if (p.role === 3 && s.players.some((q) => !q.out && q.id !== p.id && q.ride && !allied(p, q))) return 'gas';
  if (p.role >= 2 && p.hand.length < 3) return 'lab';
  return p.role === 1 || (p.role === 0 && linked) ? 'mall' : 'hotel';
}
export function decide(s) {
  const automatic = sleepwalkAction(s);
  if (automatic) return automatic;
  const p = active(s),
    t = here(s);
  switch (s.phase) {
    case 'auction': {
      const a = s.auction,
        bidder = s.players[a.queue[0]];
      const limit = Math.min(bidder.cash - 1500, value(s, board(s)[a.tile], a.lot.level));
      const n = a.bidder < 0 ? 0 : 500;
      return { type: 'bid', n: a.price + n <= limit ? n : -1 };
    }
    case 'arcade':
      return { type: 'arcade', points: 0 };
    case 'ready':
      return strategy(s, p);
    case 'move':
      return {
        type: 'step',
        id: choices(s).sort((a, b) => score(s, p, b, p.pos, s.left) - score(s, p, a, p.pos, s.left))[0],
      };
    case 'offer': {
      const lot = s.plots[t.id];
      if (lot?.closed || lot?.loan || lot?.chain || fixedLevel(lot?.type)) break;
      if (lot?.type === 'lab' && !lot.project && p.hand.length < 8) {
        const card = research.slice(0, lot.level).reverse().find((item) => !p.hand.includes(item));
        if (card) return { type: 'research', card };
      }
      if (lot?.level >= 5) break;
      if (p.cash >= cost(s, p, t) + (p.role === 0 ? 0 : 1200)) {
        if (lot?.type === 'plot') return { type: 'buy', building: chooseBusiness(s, p, t) };
        return { type: 'buy' };
      }
      break;
    }
    case 'bank':
      if (bankMode(s) === 'stayBank') {
        const liquid = p.cash + p.bank;
        if (p.loanDebt && liquid >= p.loanDebt + 5000) return { type: 'repay' };
        if (!p.loanDebt && liquid < 4000 && loanLimit(s, p))
          return { type: 'borrow', n: Math.min(10000, loanLimit(s, p)) };
      }
      if (p.cash < 4000 && p.bank) return { type: 'bank', n: -p.bank };
      if (p.cash > 12000) return { type: 'bank', n: p.cash - 9000 };
      break;
    case 'travel':
      if (p.cash >= fare(s, t) && (t.kind === 'airport' || s.map !== 'taiwan' || p.pos >= 78))
        return { type: 'travel', id: t.travel[s.day % t.travel.length] };
      break;
    case 'bail':
      if (p.hand.includes('免罪卡')) return { type: 'card', card: '免罪卡' };
      if (p.cash > 3500 * index(s)) return { type: 'bail' };
      break;
    case 'shop':
      if (p.points >= 25 && p.hand.length < (p.role === 2 ? 7 : 4))
        return { type: 'shop', card: ['遥控骰子', '机车卡', '抢夺卡', '地雷'][p.role] };
      break;
    case 'magic': {
      const group = targets(s);
      const friendly = group.some((q) => q.id === p.id || allied(p, q));
      return { type: 'spell', spell: friendly ? 'draw' : 'hospital' };
    }
    case 'jail':
    case 'hospital': {
      const partner = s.players.find((q) => !q.out && q[s.phase] && allied(p, q));
      if (partner && p.points >= vouchers.release)
        return { type: 'facility', kind: 'release', target: partner.id };
      const rivals = s.players.filter((q) => !q.out && q.id !== p.id && !allied(p, q));
      if (s.day <= 2 || s.roamers.length >= roamerLimit || !rivals.length) break;
      if (p.points < vouchers.hire) break;
      if (s.phase === 'jail') {
        const rich = rivals.some((q) => q.points >= vouchers.hire * 2);
        return { type: 'facility', kind: rich ? 'thief' : 'robber' };
      }
      const collects = board(s).some((t) => rivals.some((q) => q.id === s.plots[t.id]?.owner) && rent(s, t));
      return { type: 'facility', kind: collects ? 'spy' : 'thug' };
    }
    case 'stay':
    case 'skip':
    case 'end':
      return { type: 'next' };
  }
  return { type: 'done' };
}

// The bulletin is derived from today's holdings, without consuming a dice roll.
// Only bid for a lot in the same district, more shares in a rising holding or a missing tool.
export function incomingOffer(s) {
  if (s.day <= 2 || s.offerDay === s.day) return null;
  const peers = partners(s);
  if (!peers.length) return null;
  const items = inventory(s, s.players[0]);
  for (let i = 0; i < peers.length; i++) {
    const peer = peers[(s.day + i) % peers.length];
    for (const item of items) {
      const { kind, id, price, max, key } = item;
      if (kind === 'plot' && !board(s).some((t) => t.city === board(s)[id].city &&
        s.plots[t.id]?.owner === peer.id && !s.plots[t.id].chain)) continue;
      if (kind === 'stock' && (!peer.shares[id] || s.market[id].change <= 0)) continue;
      if (kind === 'card' && (peer.hand.length >= 3 || peer.hand.includes(id))) continue;
      const qty = Math.min(10, max);
      const offer = { type: 'exchange', partner: peer.id, give: { key, qty }, take: null, cash: -price * qty };
      const { a, error } = evaluateExchange(s, offer);
      if (!error) return { offer, label: a.label };
    }
  }
  return null;
}
