const query = new URL(import.meta.url).search;
const { board, choices, shops, place, sites } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { spirits, gods, badGod, cards, stocks } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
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
export function possess(s, p, god, cues = null) {
  p.god = god;
  p.days = god ? 7 : 0;
  if (!god) return;
  if (god === '天使') {
    const city = board(s)[p.pos].city;
    for (const t of owned(s, p)) if (t.city === city) improve(s.plots[t.id]);
  }
  const tip = gods[god];
  note(s, name(p) + '遇见' + god + '（附身 7 天）：' + tip);
  if (cues && p.id === 0)
    cues.alert = {
      actor: 0,
      tag: (badGod(god) ? '恶神 · ' : '善神 · ') + god,
      text: `${god}附身 7 天：${tip}`,
      hostile: badGod(god),
    };
}
export function spawn(s) {
  const free = board(s).filter(
    (t) => !s.spirits[t.id] && !s.traps[t.id] && !s.players.some((p) => p.pos === t.id)
  );
  if (free.length && Object.keys(s.spirits).length < 8)
    s.spirits[free[random(s, free.length)].id] = spirits[random(s, spirits.length)];
}
export function pass(s, p, t, cues = null) {
  const id = t.id;
  if (s.traps[id]) {
    const trap = s.traps[id];
    delete s.traps[id];
    s.left = 0;
    if (trap === '地雷') {
      detain(s, p, 'hospital');
      const text = name(p) + '踩中地雷，受伤住院 2 天';
      note(s, text);
      if (cues) cues.alert = { actor: p.id, tag: '地雷', text, hostile: p.id === 0 };
      return false;
    }
    const text = name(p) + '被路障拦停在' + place(t);
    note(s, text);
    if (cues && p.id === 0) cues.alert = { actor: p.id, tag: '路障', text, hostile: false };
  }
  if (s.spirits[id]) {
    possess(s, p, s.spirits[id], cues);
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
        const text = name(p) + '被大衰神绊倒，住院 2 天';
        note(s, text);
        if (cues) cues.alert = { actor: p.id, tag: '大衰神', text, hostile: p.id === 0 };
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
      if (t.kind === 'land' && !lot) {
        s.plots[id] = { owner: p.id, level: 0, loan: 0, closed: 0, type: 'land' };
        note(s, '土地公帮' + name(p) + '免费收下了' + t.landmark + '空地');
        if (cues && p.id === 0) cues.pop = { tile: id, text: '土地公收地', tone: 'good' };
      } else if (lot?.type === 'land' && lot.owner !== p.id && !lot.loan && lot.level <= 2) {
        lot.owner = p.id;
        note(s, '土地公帮' + name(p) + '收下了' + t.landmark + '地产');
        if (cues && p.id === 0) cues.pop = { tile: id, text: '土地公抢地', tone: 'good' };
      }
      break;
    case '恶魔':
      if (lot?.type === 'land' && lot.level && !lot.loan) {
        lot.level--;
        note(s, '恶魔拆掉了' + t.landmark + '一层住宅');
        if (cues && (p.id === 0 || lot.owner === 0)) cues.pop = { tile: id, text: '恶魔拆楼', tone: 'bad' };
      }
      break;
  }
  return !p.out;
}
export function event(s, p, kind, cues = null) {
  const pool = events[kind];
  const [title, effect, n] = pool[random(s, pool.length)];
  const extra = ['cash', 'points', 'bank'].includes(effect)
    ? (n > 0 ? ' +' : ' ') + n + { cash: ' 现金', points: ' 点券', bank: ' 存款' }[effect]
    : effect === 'hospital'
      ? `，住院 ${n} 天`
      : effect === 'jail'
        ? `，入狱 ${n} 天`
        : effect === 'sleep'
          ? `，休息 ${n} 天`
          : '';
  const summary = name(p) + ' · ' + title + extra;
  note(s, summary);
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
      // Keep the combined reason + penalty on top of the log so the player sees WHY they were detained.
      s.log[0] = summary;
      if (cues && p.id === 0)
        cues.alert = {
          actor: 0,
          tag: { hospital: '住院', jail: '入狱', sleep: '休息' }[effect],
          text: summary,
          hostile: true,
        };
      break;
    case 'bless':
      possess(s, p, spirits[random(s, 6)], cues);
      break;
    case 'curse':
      possess(s, p, spirits[6 + random(s, 4)], cues);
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
export function clearRoad(s, p) {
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
export function useCard(s, { card, target, source, building }, cues = null) {
  const p = active(s),
    slot = p.hand.indexOf(card);
  if (slot < 0 || s.phase !== 'ready') return false;
  const kind = cards[card][0],
    t = board(s)[target],
    lot = s.plots[target],
    q = s.players[target];
  if (kind !== 'self' && !Number.isInteger(target)) return false;
  if (kind === 'enemy' && (!q || q.out || q.id === p.id)) return false;
  if ((kind === 'tile' || kind === 'warp') && !t) return false;
  if (kind === 'stock' && !s.market[target]) return false;
  let detail = name(p) + '使用了' + card;
  let hostile = false;
  let focusTile;
  switch (card) {
    case '遥控骰子':
      if (target < 1 || target > 6 || p.slow || p.control) return false;
      p.control = target;
      detail = name(p) + '使用遥控骰子，定为 ' + target + ' 步';
      break;
    case '乌龟卡':
      q.slow = 3;
      detail = name(p) + '对' + name(q) + '使用乌龟卡，三回合只能走 1 步';
      hostile = q.id === 0;
      break;
    case '停留卡':
      s.phase = 'land';
      detail = name(p) + '使用停留卡，原地再办一次业务';
      break;
    case '转向卡':
      if (p.prev === -1) return false;
      p.reverse = !p.reverse;
      detail = name(p) + '使用转向卡，掉头前行';
      break;
    case '路障':
    case '地雷':
      if (s.traps[target] || s.players.some((a) => !a.out && a.pos === target)) return false;
      s.traps[target] = card;
      detail = name(p) + '在' + place(t) + '放置了' + card;
      focusTile = target;
      break;
    case '机车卡':
    case '汽车卡':
      p.dice = card === '汽车卡' ? 3 : 2;
      p.ride = 3;
      detail = name(p) + '使用' + card + '，三回合掷 ' + p.dice + ' 颗骰子';
      break;
    case '传送卡':
      if (source === undefined) {
        p.pos = target;
        p.prev = -1;
        p.reverse = false;
        s.phase = 'arrive';
        detail = name(p) + '传送至' + place(t);
        focusTile = target;
      } else {
        if (!Number.isInteger(source) || !board(s)[source] || s.traps[target] || s.spirits[target])
          return false;
        const group = s.spirits[source] ? s.spirits : s.traps;
        if (!group[source] || group[source] === '地雷') return false;
        const moved = group[source];
        group[target] = moved;
        delete group[source];
        detail = name(p) + '把' + moved + '挪到了' + place(t);
        focusTile = target;
      }
      break;
    case '定时炸弹':
      if (q.bomb) return false;
      q.bomb = 3;
      detail = name(p) + '给' + name(q) + '安放定时炸弹，3 天后爆炸';
      hostile = q.id === 0;
      break;
    case '飞弹': {
      const hitNames = [];
      if (lot?.type === 'land' && lot.level && !lot.loan) lot.level--;
      for (const a of s.players)
        if (!a.out && a.pos === target) {
          detain(s, a, 'hospital');
          hitNames.push(name(a));
          if (a.id === 0) hostile = true;
        }
      detail =
        name(p) +
        '向' +
        place(t) +
        '发射飞弹' +
        (hitNames.length ? '，' + hitNames.join('、') + '受伤住院 2 天' : '，炸毁一层建筑');
      focusTile = target;
      if (p.hospital) s.phase = 'end';
      break;
    }
    case '工程车':
      clearRoad(s, p);
      detail = name(p) + '派出工程车清除了前方路障与地雷';
      break;
    case '购地卡': {
      const prevOwner = lot?.owner;
      if (!purchase(s, p, t, { takeover: true })) return false;
      detail =
        name(p) +
        '使用购地卡，强买了' +
        (prevOwner != null ? name(s.players[prevOwner]) + '的' : '') +
        place(t);
      hostile = prevOwner === 0;
      focusTile = target;
      break;
    }
    case '改建卡':
      if (!lot || lot.loan || !shops.includes(lot.type) || !shops.includes(building) || building === lot.type)
        return false;
      hostile = lot.owner === 0 && p.id !== 0;
      lot.type = building;
      if (building === 'park') lot.level = 1;
      detail =
        name(p) +
        '把' +
        (lot.owner === p.id ? '' : name(s.players[lot.owner]) + '的') +
        place(t) +
        '改建为' +
        sites[building];
      focusTile = target;
      break;
    case '拆屋卡':
    case '怪兽卡':
      if (lot?.type !== 'land' || !lot.level || lot.loan) return false;
      hostile = lot.owner === 0;
      lot.level = card === '怪兽卡' ? 0 : lot.level - 1;
      detail =
        name(p) +
        '用' +
        card +
        (card === '怪兽卡' ? '夷平了' : '拆毁了一层') +
        name(s.players[lot.owner]) +
        '的' +
        place(t);
      focusTile = target;
      break;
    case '查税卡': {
      const tax = Math.floor(q.cash / 10);
      pay(s, q, tax, p);
      detail = name(p) + '对' + name(q) + '使用查税卡，收走 ' + tax;
      hostile = q.id === 0;
      break;
    }
    case '查封卡':
      if (!lot || lot.closed) return false;
      lot.closed = 3;
      hostile = lot.owner === 0;
      detail = name(p) + '查封了' + name(s.players[lot.owner]) + '的' + place(t) + ' 3 天';
      focusTile = target;
      break;
    case '免费卡':
      if (p.free) return false;
      p.free = true;
      detail = name(p) + '开启免费卡，下次免付过路费';
      break;
    case '抢夺卡': {
      if (!q.hand.length) return false;
      const [stolen] = q.hand.splice(random(s, q.hand.length), 1);
      p.hand.push(stolen);
      detail = name(p) + '使用抢夺卡，抢走了' + name(q) + '的「' + stolen + '」';
      hostile = q.id === 0;
      break;
    }
    case '嫁祸卡': {
      if (!p.bomb && !badGod(p.god)) return false;
      const movedGod = badGod(p.god) ? p.god : '';
      if (p.bomb) {
        q.bomb = p.bomb;
        p.bomb = 0;
      }
      if (movedGod) {
        q.god = movedGod;
        q.days = p.days;
        possess(s, p, '');
      }
      detail =
        name(p) +
        '把厄运嫁祸给了' +
        name(q) +
        (movedGod ? `（${movedGod}：${gods[movedGod]}）` : '');
      hostile = q.id === 0;
      break;
    }
    case '陷害卡':
      detain(s, q, 'jail');
      detail = name(p) + '使用陷害卡，' + name(q) + '被送进监狱 2 天';
      hostile = q.id === 0;
      break;
    case '冬眠卡':
      for (const a of s.players) if (!a.out && a.id !== p.id) detain(s, a, 'sleep');
      detail = name(p) + '使用冬眠卡，其余人原地休眠 2 天';
      hostile = p.id !== 0;
      break;
    case '均贫卡': {
      const alive = s.players.filter((a) => !a.out);
      const low = Math.min(...alive.map((a) => a.cash));
      for (const a of alive) a.cash = low;
      detail = name(p) + '使用均贫卡，全场现金拉齐为 ' + low;
      hostile = p.id !== 0;
      break;
    }
    case '均富卡':
      share(s.players.filter((a) => !a.out));
      detail = name(p) + '使用均富卡，全场平分现金';
      break;
    case '请神卡': {
      const god = spirits[random(s, 6)];
      possess(s, p, god);
      detail = `${name(p)}请来${god}（7天）：${gods[god]}`;
      break;
    }
    case '送神卡':
      if (!p.god) return false;
      detail = name(p) + '使用送神卡，送走了' + p.god;
      possess(s, p, '');
      break;
    case '红卡':
    case '黑卡':
      s.market[target].trend = card === '红卡' ? 3 : -3;
      s.market[target].byCard = true;
      detail = name(p) + '对' + stocks[target] + '使用' + card + '，连' + (card === '红卡' ? '涨' : '跌') + ' 3 天';
      break;
    default:
      return false;
  }
  p.hand.splice(slot, 1);
  s.used = true;
  note(s, detail);
  const fx = [
    '飞弹',
    '怪兽卡',
    '拆屋卡',
    '陷害卡',
    '冬眠卡',
    '定时炸弹',
    '购地卡',
    '查封卡',
    '抢夺卡',
    '乌龟卡',
    '地雷',
    '请神卡',
    '均贫卡',
  ].includes(card);
  if (cues) cues.alert = { actor: p.id, tag: card, text: detail, hostile, focusTile, fx };
  return true;
}
