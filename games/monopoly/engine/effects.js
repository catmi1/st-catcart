const query = new URL(import.meta.url).search;
const { board, choices, shops, fixedLevel, previous, tileLabel, sites } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { spirits, gods, badGod, cards, stocks, research } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { events } = await import(new URL(`../data/events.js${query}`, import.meta.url).href);
const { active, name, note, owned, random, cardReward, detain, allied, disband, openRoad, respond, remove, items, give, quantity } = await import(
  new URL(`./base.js${query}`, import.meta.url).href
);
const { pay, purchase, levelOf, index, auctionCard, buildingAt } = await import(
  new URL(`./economy.js${query}`, import.meta.url).href
);

const { meetRoamers } = await import(new URL(`./roamers.js${query}`, import.meta.url).href);

const { damage, hitBuilding, blastZone, canBuild, clearTile, clearRoad, warp, swapBuildings,
  crossRoad, injure, nearby, nearest } = await import(new URL(`./road.js${query}`, import.meta.url).href);
export { damage, blastZone, canBuild, clearRoad };

export function improve(s, lot) {
  if (!lot || lot.loan || lot.chain || lot.type !== 'land' || lot.level >= 5) return false;
  lot.level++;
  return true;
}
export function possess(s, p, god, cues = null) {
  if (badGod(god)) p = respond(s, p, god + '附身', ['嫁祸卡']).other || p;
  p.god = god;
  p.days = god ? 7 : 0;
  if (!god) return;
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
  const free = board(s).filter((t) => openRoad(s, t.id));
  if (free.length && Object.keys(s.spirits).length < 8)
    s.spirits[free[random(s, free.length)].id] = spirits[random(s, spirits.length)];
}
export function pass(s, p, t, cues = null, walking = true) {
  const id = t.id;
  if (!crossRoad(s, p, id, cues, walking) || !meetRoamers(s, p, cues)) return false;
  for (const beggar of s.players.filter((q) => q.out && q.pos === id)) {
    const gift = 100 * index(s);
    const donate = p.cash >= gift;
    if (donate) p.cash -= gift;
    const dest = random(s, board(s).length - 1);
    beggar.pos = dest >= id ? dest + 1 : dest;
    beggar.prev = -1;
    note(s, name(p) + '遇见乞丐' + name(beggar) + (donate ? '，施舍 ' + gift : '，现金不足免施舍'));
  }
  if (s.spirits[id]) {
    possess(s, p, s.spirits[id], cues);
    delete s.spirits[id];
  }
  const lot = s.plots[id];
  switch (p.god) {
    case '大穷神':
      pay(s, p, 100 * index(s));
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
    case '天使':
      if (lot?.level && improve(s, lot)) {
        note(s, '天使为' + t.landmark + '加盖一层');
        if (cues && (!p.id || !lot.owner)) cues.pop = { tile: id, text: '天使加盖', tone: 'good' };
      }
      break;
    case '恶魔':
      if (damage(lot)) {
        note(s, '恶魔拆掉了' + t.landmark + '一层建筑');
        if (cues && (p.id === 0 || lot.owner === 0)) cues.pop = { tile: id, text: '恶魔拆楼', tone: 'bad' };
      }
      break;
  }
  return !p.out;
}
export function event(s, p, kind, cues = null, magic = false) {
  const pool = events[kind];
  const [title, effect, raw] = pool[random(s, pool.length)];
  const n = (raw < 0 && effect === 'cash') || effect === 'repair' ? raw * index(s) : raw;
  const tag = { news: '新闻头条', chance: '机会奇遇', fate: '命运事件' }[kind] || '随机事件';
  const showBanner = (text, hostile = false, popText = '', popTone = 'gold', force = false) => {
    note(s, text);
    if (cues && popText && (force || !p.id)) cues.pop = { tile: p.pos, text: popText, tone: popTone };
    if (cues && (force || !p.id)) cues.alert = { actor: p.id, tag, text, hostile };
  };
  if (['hospital', 'jail', 'sleep'].includes(effect)) {
    const extra = { hospital: `，住院 ${n} 天`, jail: `，入狱 ${n} 天`, sleep: `，休息 ${n} 天` }[effect];
    const summary = name(p) + ' · ' + title + extra;
    if (!detain(s, p, effect, n, cues, magic)) {
      s.log[0] = title + '，' + s.log[0];
      return;
    }
    s.log[0] = summary;
    if (cues && !p.id)
      cues.alert = {
        actor: 0,
        tag: { hospital: '住院', jail: '入狱', sleep: '休息' }[effect],
        text: summary,
        hostile: true,
      };
    return;
  }
  const alive = s.players.filter((q) => !q.out);
  switch (effect) {
    case 'allPoints':
      for (const q of alive) q.points += n;
      showBanner(`${title}：全场在场玩家各得 ${n} 点券`, false, `+${n} 券`, 'good', true);
      return;
    case 'mostLand': {
      const winner = alive.reduce((best, q) => (owned(s, q).length > owned(s, best).length ? q : best), alive[0]);
      winner.cash += n;
      showBanner(`${title}：地产最多的${name(winner)}获补贴 ${n}`, false, winner.id === 0 ? `+${n}` : '', 'good', true);
      return;
    }
    case 'mostBank': {
      const winner = alive.reduce((best, q) => (q.bank > best.bank ? q : best), alive[0]);
      winner.bank += n;
      showBanner(`${title}：存款最多的${name(winner)}获红利 ${n}`, false, winner.id === 0 ? `存款 +${n}` : '', 'good', true);
      return;
    }
    case 'leastCash': {
      const winner = alive.reduce((best, q) => (q.cash < best.cash ? q : best), alive[0]);
      winner.cash += n;
      showBanner(`${title}：现金最少的${name(winner)}领到补助 ${n}`, false, winner.id === 0 ? `+${n}` : '', 'good', true);
      return;
    }
    case 'card': {
      const reward = cardReward(s, p, n);
      showBanner(`${name(p)} · ${title}，获得 ${reward.text}`, false, reward.pop, 'good');
      return;
    }
    case 'points':
      p.points = Math.max(0, p.points + n);
      showBanner(`${name(p)} · ${title}，点券 ${n > 0 ? '+' : ''}${n}`, n < 0, `${n > 0 ? '+' : ''}${n} 券`, n > 0 ? 'good' : 'bad');
      return;
    case 'bank':
      p.bank += n;
      showBanner(`${name(p)} · ${title}，存款 +${n}`, false, `存款 +${n}`, 'good');
      return;
    case 'cash':
      if (n < 0) {
        if (fine(s, p, -n, title)) return;
      }
      else p.cash += n;
      showBanner(`${name(p)} · ${title}，现金 ${n > 0 ? '+' : ''}${n}`, n < 0, `${n > 0 ? '+' : ''}${n}`, n > 0 ? 'good' : 'bad');
      return;
    case 'repair': {
      const bill = n * owned(s, p).length;
      if (bill && fine(s, p, bill, title)) return;
      showBanner(
        bill ? `${name(p)} · ${title}，名下地产共支出 ${bill}` : `${name(p)} · ${title}，名下暂无地产免交费用`,
        bill > 0,
        bill ? `-${bill}` : '免交',
        bill ? 'bad' : 'gold'
      );
      return;
    }
    case 'dividend': {
      const gain = n * owned(s, p).length;
      p.cash += gain;
      showBanner(
        gain ? `${name(p)} · ${title}，凭名下地产分红 +${gain}` : `${name(p)} · ${title}，名下暂无地产未领分红`,
        false,
        gain ? `+${gain}` : '',
        'good'
      );
      return;
    }
    case 'rise':
    case 'fall':
      s.market[n].trend = effect === 'rise' ? 1 : -1;
      delete s.market[n].byCard;
      showBanner(
        `${title}：「${stocks[n]}」明日看${effect === 'rise' ? '涨' : '跌'}`,
        effect === 'fall',
        stocks[n] + (effect === 'rise' ? '看涨' : '看跌'),
        effect === 'rise' ? 'good' : 'bad',
        true
      );
      return;
    case 'bless':
      note(s, name(p) + ' · ' + title);
      possess(s, p, spirits[random(s, 6)], cues);
      return;
    case 'curse':
      note(s, name(p) + ' · ' + title);
      possess(s, p, spirits[6 + random(s, 4)], cues);
      return;
    case 'bike':
      p.dice = Math.max(2, p.dice);
      p.ride = 1;
      showBanner(`${name(p)} · ${title}，已装备载具`, false, '载具', 'good');
      return;
    case 'slow':
      p.slow = n;
      showBanner(`${name(p)} · ${title}，接下来 ${n} 回合只能走 1 步`, true, `慢行${n}回合`, 'bad');
      return;
    case 'free':
      p.free = true;
      showBanner(`${name(p)} · ${title}，下次免交一次过路费`, false, '免租 1 次', 'good');
      return;
    case 'damage':
    case 'build': {
      const targets = owned(s, p)
        .map((t) => s.plots[t.id])
        .filter((l) => l.type === 'land' && !l.loan && (effect === 'build' ? !l.chain && l.level < 5 : l.level > 0));
      if (!targets.length) {
        p.points += 5;
        showBanner(`${name(p)} · ${title}，暂无可改建住宅改赠 5 点券`, false, '+5 券', 'gold');
        return;
      }
      const list = targets.slice(0, n);
      for (const lot of list)
        if (effect === 'damage') damage(lot);
        else improve(s, lot);
      showBanner(
        effect === 'damage'
          ? `${name(p)} · ${title}，${list.length} 处住宅受损降级`
          : `${name(p)} · ${title}，${list.length} 处住宅免费加盖一层`,
        effect === 'damage',
        effect === 'damage' ? '住宅受损' : '免费加盖',
        effect === 'damage' ? 'bad' : 'good'
      );
    }
  }
}
function fine(s, p, bill, title) {
  const large = bill >= 2000 * index(s) || bill > p.cash + p.bank;
  const { card, other } = respond(s, p, title + '，支付 ' + bill, large ? ['免罪卡', '嫁祸卡'] : ['免罪卡']);
  if (card !== '免罪卡') pay(s, other || p, bill);
  return !!card;
}
function share(players) {
  const amount = Math.floor(players.reduce((sum, p) => sum + p.cash, 0) / players.length);
  for (const q of players) q.cash = amount;
}
const control = {
  乌龟卡: '慢行 3 回合', 停留卡: '原地停留', 转向卡: '掉头', 陷害卡: '入狱 5 天', 梦游卡: '梦游 5 回合',
};
function affect(s, q, card, cues) {
  const npc = !!q.kind;
  switch (card) {
    case '乌龟卡': q.slow = 3; break;
    case '停留卡':
      if (!npc && q.id === s.turn) s.phase = 'arrive';
      else q.stay = true;
      break;
    case '转向卡':
      if (q.prev === -1) q.prev = previous(board(s)[q.pos]);
      q.reverse = !q.reverse;
      break;
    case '陷害卡':
      if (npc) q.jail = 5;
      else detain(s, q, 'jail', 5, cues, false, true);
      break;
    case '梦游卡': q.sleepwalk = 5; break;
  }
  note(s, (q.kind || name(q)) + control[card]);
}
function counter(s, p, q, card, extra = []) {
  if (!q || q.kind || q === p) return {};
  if (allied(p, q)) disband(s, p);
  if (q.revenge) {
    q.revenge = false;
    note(s, name(q) + '发动复仇卡');
    return { card: '复仇卡' };
  }
  return respond(s, q, name(p) + '使用' + card, [...extra, '复仇卡']);
}
function attack(s, p, q, card, cues) {
  if (card === '停留卡' && q.stay) return false;
  const choices = card === '陷害卡' ? ['免罪卡', '嫁祸卡'] : card === '梦游卡' ? ['嫁祸卡'] : [];
  const reply = counter(s, p, q, card, choices);
  if (reply.card !== '免罪卡') affect(s, reply.other || q, card, cues);
  if (reply.card === '复仇卡') affect(s, p, card, cues);
  if (p.jail || p.sleepwalk || p.stay) s.phase = 'end';
  return true;
}
function district(s, t) {
  return board(s).filter((a) => a.city === t.city && a.kind === 'land');
}
export function threatened(s, card, target) {
  const t = board(s)[target];
  if (['actor', 'enemy'].includes(cards[card][0])) return card === '同盟卡' || !s.players[target] ? [] : [s.players[target]];
  if (!t) return [];
  const nuclear = card === '核子飞弹', missile = nuclear || card === '飞弹';
  const zone = missile ? blastZone(s, target, nuclear ? 3 : 1)
    : ['恶魔卡', '查封卡'].includes(card) && !t.plaza ? district(s, t).map((a) => a.id) : [target];
  const victims = new Set();
  for (const id of zone) {
    if (missile) for (const q of s.players) if (!q.out && q.pos === id && (q.hospital < 3 || q.dice > 1 || q.engineer)) victims.add(q);
    const l = s.plots[id];
    if (!l || (missile && !nuclear && (!levelOf(l) || l.loan || l.type === 'park'))) continue;
    if (card === '恶魔卡' && (l.chain || !l.level)) continue;
    if (card === '查封卡' && l.closed) continue;
    victims.add(s.players[l.owner]);
  }
  return [...victims];
}
function bombard(s, p, card, target) {
  const nuclear = card === '核子飞弹';
  const zone = blastZone(s, target, nuclear ? 3 : 1);
  const hits = s.players.filter((q) => !q.out && zone.has(q.pos));
  const victims = threatened(s, card, target);
  const retaliate = victims.filter((q) => counter(s, p, q, card).card === '复仇卡');
  if (nuclear) s.roamers = s.roamers.filter((r) => !zone.has(r.pos));
  for (const id of zone) {
    if (!nuclear) hitBuilding(s, id);
    else {
      clearTile(s, id);
      delete s.plots[id];
      delete s.vacant[id];
    }
  }
  for (const q of new Set([...hits, ...(retaliate.length ? [p] : [])])) injure(s, q, 3);
  if (p.hospital) s.phase = 'end';
  return [name(p) + '向' + tileLabel(board(s)[target]) + '发射' + card +
    (hits.length ? '，' + hits.map(name).join('、') + '住院 3 天' : '') +
    (retaliate.length ? '，复仇卡让发射者也住院' : ''), victims.some((q) => !q.id)];
}
function districtCard(s, card, t) {
  if (!t.district) return false;
  if (card === '查封卡' && t.plaza) {
    const lot = s.plots[t.id];
    if (!lot?.level || lot.closed) return false;
    lot.closed = 5;
    return true;
  }
  const tiles = district(s, t);
  if (card === '天使卡' || card === '恶魔卡') {
    let changed = false;
    for (const tile of tiles) {
      const l = buildingAt(s, tile.id);
      if (!l || l.chain) continue;
      if (card === '天使卡') {
        if (l.owner != null && improve(s, l)) changed = true;
      } else if (hitBuilding(s, tile.id, true)) changed = true;
    }
    return changed;
  }
  const sign = card === '涨价卡' ? 1 : -1;
  const value = s.districts[t.district] * sign < 0 ? 0 : sign * 5;
  s.districts[t.district] = value;
  for (const { id } of tiles) if (s.plots[id]) s.plots[id].closed = Math.max(0, -value);
  return true;
}
function convert(lot, building) {
  if (!levelOf(lot) || lot.loan) return false;
  if (lot.type === 'land') {
    if (building !== (lot.chain ? 'land' : 'chain')) return false;
    if (lot.chain) delete lot.chain;
    else {
      lot.chain = true;
      lot.level = 1;
    }
  } else {
    if (!shops.includes(building) || building === lot.type) return false;
    delete lot.project;
    lot.type = building;
    if (fixedLevel(building)) lot.level = 1;
  }
  return true;
}
function take(s, p, q, slot) {
  const item = items(q)[slot];
  if (!Number.isInteger(slot) || !item || !give(s, p, item)) return false;
  remove(q, item);
  note(s, name(p) + '从' + name(q) + '抢走了「' + item + '」');
  return true;
}
export function useCard(s, command, cues = null) {
  const { card, source, building, cardIndex, roamer } = command;
  const p = active(s);
  if (!Object.hasOwn(cards, card) || p.sleepwalk || s.phase !== 'ready' || !quantity(p, card)) return false;
  const kind = cards[card][0];
  let target = command.target;
  if (['购地卡', '改建卡', '拍卖卡'].includes(card)) {
    target ??= p.pos;
    if (target !== p.pos) return false;
  }
  if (kind === 'actor') target ??= p.id;
  const t = board(s)[target], lot = s.plots[target], foot = s.plots[p.pos];
  const npc = roamer == null ? null : s.roamers.find((r) => r.id === roamer && r.kind !== '野狗');
  if (roamer != null && (!npc || !['乌龟卡', '停留卡', '转向卡', '陷害卡'].includes(card))) return false;
  const q = npc || s.players[target];
  if (kind === 'passive' || (!npc && kind !== 'self' && !Number.isInteger(target))) return false;
  if (['actor', 'enemy'].includes(kind) && (!q || q.out || (kind === 'enemy' && q === p))) return false;
  if (['tile', 'warp'].includes(kind) && !t) return false;
  if (kind === 'stock' && !s.market[target]) return false;
  const original = s.log[0];
  let detail = name(p) + '使用了' + card;
  let hostile = !!p.id && !npc && q?.id === 0 && kind !== 'self' && card !== '同盟卡';
  const focusTile = ['tile', 'warp'].includes(kind) ? target : undefined;
  // The whole draft is discarded for a rejected command, including this slot.
  remove(p, card);
  switch (card) {
    case '机器工人':
      if (!nearby(s, p, target) || !canBuild(p, lot)) return false;
      lot.level = levelOf(lot) + 1;
      detail += '，' + tileLabel(t) + '加盖至 ' + lot.level + ' 级';
      break;
    case '机器娃娃':
      clearRoad(s, p);
      detail += '，清扫前方 9 步';
      break;
    case '梦游卡':
    case '陷害卡':
    case '转向卡':
    case '停留卡':
    case '乌龟卡':
      if (!attack(s, p, q, card, cues)) return false;
      break;
    case '同盟卡':
      disband(s, p);
      disband(s, q);
      p.ally = q.id;
      q.ally = p.id;
      p.allyDays = q.allyDays = 7;
      detail = name(p) + '与' + name(q) + '结盟 7 天';
      break;
    case '遥控骰子':
      if (target < 1 || target > 6 || p.slow || p.control) return false;
      p.control = target;
      break;
    case '路障':
    case '地雷':
    case '定时炸弹':
      if (!openRoad(s, target) || (card === '路障' && !nearby(s, p, target))) return false;
      s.traps[target] = card;
      detail = name(p) + '在' + tileLabel(t) + '放置了' + card;
      break;
    case '机车':
    case '汽车':
      p.dice = card === '汽车' ? 3 : 2;
      p.ride = 1;
      break;
    case '传送机': {
      const victim = s.players[command.actor] || s.players[s.plots[source]?.owner];
      if (!warp(s, p, command)) return false;
      if (victim && allied(p, victim)) disband(s, p);
      detail += '，目的地为' + tileLabel(t);
      break;
    }
    case '核子飞弹':
    case '飞弹':
      [detail, hostile] = bombard(s, p, card, target);
      break;
    case '工程车': p.engineer = 7; break;
    case '换地卡':
      if (!foot || !lot || foot.loan || lot.loan || t.kind !== board(s)[p.pos].kind || foot.owner === lot.owner) return false;
      if ([foot, lot].some((l) => allied(p, s.players[l.owner]))) disband(s, p);
      [lot.owner, foot.owner] = [foot.owner, lot.owner];
      delete lot.project;
      delete foot.project;
      detail += '，与' + tileLabel(t) + '交换产权';
      break;
    case '换屋卡':
      if (!swapBuildings(s, p.pos, target)) return false;
      if ([foot, lot].some((l) => l && allied(p, s.players[l.owner]))) disband(s, p);
      detail += '，与' + tileLabel(t) + '交换建筑';
      break;
    case '拍卖卡':
      if (!auctionCard(s, p)) return false;
      if (allied(p, s.players[foot.owner])) disband(s, p);
      break;
    case '购地卡': {
      const owner = s.players[lot?.owner];
      if (!purchase(s, p, t, { takeover: true })) return false;
      if (allied(p, owner)) disband(s, p);
      detail += '，买下' + tileLabel(t);
      break;
    }
    case '改建卡':
      if (!convert(lot, building)) return false;
      if (allied(p, s.players[lot.owner])) disband(s, p);
      detail += '，改为' + (lot.chain ? '连锁店' : sites[building] || '住宅');
      break;
    case '拆屋卡':
    case '怪兽卡': {
      if (card === '拆屋卡' && s.traps[target] && !command.structure) {
        detail += '，清除了' + s.traps[target];
        delete s.traps[target];
        break;
      }
      if (card === '怪兽卡' && (!lot || lot.owner === p.id)) return false;
      if (!hitBuilding(s, target, card === '怪兽卡' || lot?.type === 'park')) return false;
      const reply = counter(s, p, s.players[lot?.owner], card);
      if (reply.card === '复仇卡') {
        const own = owned(s, p).find((a) => s.plots[a.id].level && !s.plots[a.id].loan);
        if (own) hitBuilding(s, own.id, card === '怪兽卡');
      }
      detail += '，' + tileLabel(t) + '受损';
      break;
    }
    case '查税卡': {
      const tax = Math.floor(q.cash / 5);
      if (allied(p, q)) disband(s, p);
      const reply = respond(s, q, '查税 ' + tax, ['免费卡', '嫁祸卡']);
      const payer = reply.other || q;
      if (reply.card !== '免费卡') {
        const paid = pay(s, payer, tax);
        p.bank += paid;
        detail += '，收取 ' + paid + ' 存入银行';
      }
      break;
    }
    case '天使卡':
    case '恶魔卡':
    case '涨价卡':
    case '查封卡': {
      const victims = ['恶魔卡', '查封卡'].includes(card) ? threatened(s, card, target) : [];
      if (!districtCard(s, card, t)) return false;
      if (victims.some((a) => allied(p, a))) disband(s, p);
      detail += '，' + (card === '查封卡' && t.plaza ? tileLabel(t) : '第 ' + t.district + ' 商圈');
      break;
    }
    case '抢夺卡':
      if (!take(s, p, q, cardIndex ?? 0)) return false;
      if (allied(p, q)) disband(s, p);
      break;
    case '冬眠卡':
      for (const a of s.players) {
        if (a === p || a.out || a.sleep || a.jail || a.hospital || a.sleepwalk) continue;
        if (allied(p, a)) disband(s, p);
        detain(s, a, 'sleep', 5);
      }
      for (const r of s.roamers) if (r.kind !== '野狗' && !r.jail && !r.sleep) r.sleep = 5;
      detail += '，其他活跃角色休眠 5 天';
      break;
    case '均贫卡':
      if (allied(p, q) && q.cash > p.cash) disband(s, p);
      share([p, q]);
      break;
    case '均富卡': share(s.players.filter((a) => !a.out)); break;
    case '请神卡': {
      const id = nearest(s, p);
      if (id == null) return false;
      possess(s, p, s.spirits[id], cues);
      delete s.spirits[id];
      break;
    }
    case '送神卡':
      if (badGod(p.god) && command.mode !== 'bomb') possess(s, p, '');
      else if (p.bombs.length) p.bombs.splice(p.bombs.indexOf(Math.min(...p.bombs)), 1);
      else return false;
      break;
    case '红卡':
    case '黑卡': {
      const quote = s.market[target], trend = card === '红卡' ? 3 : -3;
      if (quote.byCard && quote.trend * trend < 0) {
        quote.trend = 0;
        delete quote.byCard;
        detail = stocks[target] + '的红卡与黑卡互相抵消，恢复正常波动';
      } else {
        quote.trend = trend;
        quote.byCard = true;
        detail += '，' + stocks[target] + (trend > 0 ? '连涨' : '连跌') + ' 3 天';
      }
      break;
    }
    default: return false;
  }
  if (s.log[0] !== original && !card.includes('飞弹')) detail += '，' + s.log[0];
  s.used = true;
  note(s, detail);
  if (cues && card !== '遥控骰子') cues.alert = {
    actor: p.id, tag: card, text: detail, hostile, focusTile,
    fx: !['转向卡', '停留卡', '红卡', '黑卡', '同盟卡'].includes(card), critical: card === '核子飞弹',
  };
  return true;
}
