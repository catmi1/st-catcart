const query = new URL(import.meta.url).search;
const { board, choices, shops } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { spirits, badGod, cards } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { events } = await import(new URL(`../data/events.js${query}`, import.meta.url).href);
const { active, name, note, owned, random, draw, detain } = await import(
  new URL(`./base.js${query}`, import.meta.url).href
);
const { pay, purchase } = await import(new URL(`./economy.js${query}`, import.meta.url).href);

export function improve(lot) {
  if (!lot || lot.loan || lot.type !== 'land' || lot.level >= 5) return false;
  lot.level++;
  return true;
}
export function possess(s, p, god) {
  p.god = god;
  p.days = god ? 5 : 0;
  if (!god) return;
  if (god === '天使') {
    const city = board(s)[p.pos].city;
    for (const t of owned(s, p)) if (t.city === city) improve(s.plots[t.id]);
  }
  note(s, name(p) + '遇见' + god + '，附身五天');
}
export function spawn(s) {
  const free = board(s).filter(
    (t) => !s.spirits[t.id] && !s.traps[t.id] && !s.players.some((p) => p.pos === t.id)
  );
  if (free.length && Object.keys(s.spirits).length < 8)
    s.spirits[free[random(s, free.length)].id] = spirits[random(s, spirits.length)];
}
export function pass(s, p, t) {
  const id = t.id;
  if (s.traps[id]) {
    const trap = s.traps[id];
    delete s.traps[id];
    s.left = 0;
    if (trap === '地雷') {
      detain(s, p, 'hospital');
      return false;
    }
    note(s, name(p) + '被路障拦停');
  }
  if (s.spirits[id]) {
    possess(s, p, s.spirits[id]);
    delete s.spirits[id];
  }
  const lot = s.plots[id];
  switch (p.god) {
    case '大穷神':
      pay(s, p, 100);
      break;
    case '大衰神':
      if (random(s, 20) === 0) {
        detain(s, p, 'hospital');
        return false;
      }
      break;
    case '大福神':
      if (lot?.owner === p.id) {
        improve(lot);
        if (random(s, 3) === 0) draw(s, p);
      }
      break;
    case '小福神':
      if (lot?.owner === p.id && !lot.level) improve(lot);
      break;
    case '土地公':
      if (lot?.type === 'land' && lot.owner !== p.id && !lot.loan && lot.level <= 2) {
        lot.owner = p.id;
        note(s, '土地公帮' + name(p) + '收下了' + t.landmark + '地产');
      }
      break;
    case '恶魔':
      if (lot?.level && lot.owner !== p.id && !lot.loan) lot.level--;
      break;
  }
  return !p.out;
}
export function event(s, p, kind) {
  const pool = events[kind];
  const [title, effect, n] = pool[random(s, pool.length)];
  note(
    s,
    name(p) +
      ' · ' +
      title +
      (['cash', 'points', 'bank'].includes(effect)
        ? (n > 0 ? ' +' : ' ') + n + { cash: ' 现金', points: ' 点券', bank: ' 存款' }[effect]
        : '')
  );
  switch (effect) {
    case 'card':
      draw(s, p, n);
      break;
    case 'points':
      p.points = Math.max(0, p.points + n);
      break;
    case 'bank':
      p.bank += n;
      break;
    case 'cash':
      if (n < 0) pay(s, p, -n);
      else p.cash += n;
      break;
    case 'repair':
      pay(s, p, n * owned(s, p).length);
      break;
    case 'dividend':
      p.cash += n * owned(s, p).length;
      break;
    case 'rise':
    case 'fall':
      s.market[n].trend = effect === 'rise' ? 1 : -1;
      delete s.market[n].byCard;
      break;
    case 'hospital':
    case 'jail':
    case 'sleep':
      detain(s, p, effect, n);
      break;
    case 'bless':
      possess(s, p, spirits[random(s, 6)]);
      break;
    case 'curse':
      possess(s, p, spirits[6 + random(s, 4)]);
      break;
    case 'bike':
      p.dice = 2;
      p.ride = n;
      break;
    case 'slow':
      p.slow = n;
      break;
    case 'free':
      p.free = true;
      break;
    case 'damage':
    case 'build': {
      const targets = owned(s, p)
        .map((t) => s.plots[t.id])
        .filter((l) => l.type === 'land' && !l.loan && (effect === 'build' ? l.level < 5 : l.level > 0));
      if (!targets.length) {
        p.points += 5;
        break;
      }
      for (const lot of targets.slice(0, n))
        if (effect === 'damage') lot.level--;
        else improve(lot);
    }
  }
}
function clearRoad(s, p) {
  let paths = [[p.pos, p.prev]];
  const seen = new Set([p.pos]);
  for (let i = 0; i < 6; i++) {
    const next = [];
    for (const [pos, prev] of paths)
      for (const id of choices(s, { pos, prev, reverse: i === 0 && p.reverse })) {
        if (seen.has(id)) continue;
        seen.add(id);
        delete s.traps[id];
        next.push([id, pos]);
      }
    paths = next;
  }
}
function share(players) {
  const total = players.reduce((sum, p) => sum + p.cash, 0);
  players.forEach((p, i) => {
    p.cash = Math.floor(total / players.length) + Number(i < total % players.length);
  });
}
// 先验证所有目标再消费卡。落地结算由回合控制器统一接手。
export function useCard(s, { card, target, source, building }) {
  const p = active(s),
    slot = p.hand.indexOf(card);
  if (slot < 0 || s.phase !== 'ready' || s.used) return false;
  const kind = cards[card][0],
    t = board(s)[target],
    lot = s.plots[target],
    q = s.players[target];
  if (kind !== 'self' && !Number.isInteger(target)) return false;
  if (kind === 'enemy' && (!q || q.out || q.id === p.id)) return false;
  if ((kind === 'tile' || kind === 'warp') && !t) return false;
  if (kind === 'stock' && !s.market[target]) return false;
  switch (card) {
    case '遥控骰子':
      if (target < 1 || target > 6 || p.slow) return false;
      p.control = target;
      break;
    case '乌龟卡':
      q.slow = 3;
      break;
    case '停留卡':
      s.phase = 'land';
      break;
    case '转向卡':
      if (p.prev === -1) return false;
      p.reverse = !p.reverse;
      break;
    case '路障':
    case '地雷':
      if (s.traps[target] || s.players.some((a) => !a.out && a.pos === target)) return false;
      s.traps[target] = card;
      break;
    case '机车卡':
    case '汽车卡':
      p.dice = card === '汽车卡' ? 3 : 2;
      p.ride = 3;
      break;
    case '传送卡':
      if (source === undefined) {
        p.pos = target;
        p.prev = -1;
        p.reverse = false;
        s.phase = 'arrive';
      } else {
        if (!Number.isInteger(source) || !board(s)[source] || s.traps[target] || s.spirits[target])
          return false;
        const group = s.spirits[source] ? s.spirits : s.traps;
        if (!group[source] || group[source] === '地雷') return false;
        group[target] = group[source];
        delete group[source];
      }
      break;
    case '定时炸弹':
      if (q.bomb) return false;
      q.bomb = 3;
      break;
    case '飞弹':
      if (lot?.level && !lot.loan) lot.level--;
      for (const a of s.players) if (!a.out && a.pos === target) detain(s, a, 'hospital');
      if (p.hospital) s.phase = 'end';
      break;
    case '工程车':
      clearRoad(s, p);
      break;
    case '购地卡':
      if (!purchase(s, p, t, true)) return false;
      break;
    case '改建卡':
      if (
        lot?.owner !== p.id ||
        lot.loan ||
        !shops.includes(lot.type) ||
        !shops.includes(building) ||
        building === lot.type
      )
        return false;
      lot.type = building;
      break;
    case '拆屋卡':
    case '怪兽卡':
      if (!lot?.level || lot.loan) return false;
      lot.level = card === '怪兽卡' ? 0 : lot.level - 1;
      break;
    case '查税卡':
      pay(s, q, Math.floor(q.cash / 10), p);
      break;
    case '查封卡':
      if (!lot || lot.closed) return false;
      lot.closed = 3;
      break;
    case '免费卡':
      if (p.free) return false;
      p.free = true;
      break;
    case '抢夺卡':
      if (!q.hand.length) return false;
      p.hand.push(...q.hand.splice(random(s, q.hand.length), 1));
      break;
    case '嫁祸卡':
      if (!p.bomb && !badGod(p.god)) return false;
      if (p.bomb) {
        q.bomb = p.bomb;
        p.bomb = 0;
      }
      if (badGod(p.god)) {
        q.god = p.god;
        q.days = p.days;
        possess(s, p, '');
      }
      break;
    case '陷害卡':
      detain(s, q, 'jail');
      break;
    case '冬眠卡':
      for (const a of s.players) if (!a.out && a.id !== p.id) detain(s, a, 'sleep');
      break;
    case '均贫卡':
      share([p, q]);
      break;
    case '均富卡':
      share(s.players.filter((a) => !a.out));
      break;
    case '请神卡':
      possess(s, p, spirits[random(s, 6)]);
      break;
    case '送神卡':
      if (!p.god) return false;
      possess(s, p, '');
      break;
    case '红卡':
    case '黑卡':
      s.market[target].trend = card === '红卡' ? 3 : -3;
      s.market[target].byCard = true;
      break;
    default:
      return false;
  }
  p.hand.splice(slot, 1);
  s.used = true;
  note(s, name(p) + '使用了' + card);
  return true;
}
