const query = new URL(import.meta.url).search;
const { board, choices, shops, fixedLevel, previous, tileLabel, sites } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { spirits, gods, badGod, cards, stocks, research } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { events } = await import(new URL(`../data/events.js${query}`, import.meta.url).href);
const { active, name, note, owned, random, cardReward, detain, allied, disband, openRoad } = await import(
  new URL(`./base.js${query}`, import.meta.url).href
);
const { pay, purchase, levelOf, index } = await import(
  new URL(`./economy.js${query}`, import.meta.url).href
);

const { meetRoamers } = await import(new URL(`./roamers.js${query}`, import.meta.url).href);

export function improve(s, lot) {
  if (!lot || lot.loan || lot.chain || lot.type !== 'land' || lot.level >= 5) return false;
  lot.level++;
  return true;
}
export function possess(s, p, god, cues = null) {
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
export function damage(lot) {
  if (!lot?.level || lot.loan || !['land', 'lab'].includes(lot.type)) return false;
  if (lot.type === 'lab') {
    if (!--lot.level) lot.type = 'plot';
    if (lot.project && research.indexOf(lot.project.card) >= lot.level) delete lot.project;
    return true;
  }
  if (!--lot.level) delete lot.chain;
  return true;
}
export function pass(s, p, t, cues = null) {
  const id = t.id;
  if (!meetRoamers(s, p, cues)) return false;
  if (p.bomb) {
    const q = s.players.find((a) => a.id !== p.id && !a.out && a.pos === id && !a.bomb);
    if (q) {
      q.bomb = p.bomb;
      p.bomb = 0;
      const text = name(p) + '将定时炸弹转交给' + name(q) + '，还剩 ' + q.bomb + ' 天';
      note(s, text);
      if (cues) cues.alert = { actor: p.id, tag: '炸弹转手', text, hostile: !q.id };
    }
  }
  for (const beggar of s.players.filter((q) => q.out && q.pos === id)) {
    const gift = 100 * index(s);
    const donate = p.cash >= gift;
    if (donate) p.cash -= gift;
    const dest = random(s, board(s).length - 1);
    beggar.pos = dest >= id ? dest + 1 : dest;
    beggar.prev = -1;
    note(s, name(p) + '遇见乞丐' + name(beggar) + (donate ? '，施舍 ' + gift : '，现金不足免施舍'));
  }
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
    const text = name(p) + '被路障拦停在' + tileLabel(t);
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
      if (n < 0) pay(s, p, -n);
      else p.cash += n;
      showBanner(`${name(p)} · ${title}，现金 ${n > 0 ? '+' : ''}${n}`, n < 0, `${n > 0 ? '+' : ''}${n}`, n > 0 ? 'good' : 'bad');
      return;
    case 'repair': {
      const bill = n * owned(s, p).length;
      if (bill) pay(s, p, bill);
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
      p.dice = 2;
      p.ride = n;
      showBanner(`${name(p)} · ${title}，接下来 ${n} 回合掷两颗骰子`, false, '双骰机车', 'good');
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
export function clearRoad(s, p, steps = 6, sweep = false) {
  let paths = [[p.pos, p.prev]];
  const seen = new Set([p.pos]);
  for (let i = 0; i < steps; i++) {
    const next = [];
    for (const [pos, prev] of paths)
      for (const id of choices(s, { pos, prev, reverse: i === 0 && p.reverse })) {
        if (seen.has(id)) continue;
        seen.add(id);
        delete s.traps[id];
        if (sweep && badGod(s.spirits[id])) delete s.spirits[id];
        next.push([id, pos]);
      }
    paths = next;
  }
  if (sweep) {
    seen.delete(p.pos);
    s.roamers = s.roamers.filter((r) => !seen.has(r.pos));
  }
}
export function canBuild(p, lot) {
  return lot?.owner === p.id && !lot.loan && !lot.closed && !lot.chain && lot.type !== 'plot' && !fixedLevel(lot.type) && levelOf(lot) < 5;
}
export function blastZone(s, target) {
  const tiles = board(s);
  const zone = new Set([target]);
  for (const id of tiles[target].links) {
    zone.add(id);
    for (const next of tiles[id].links) zone.add(next);
  }
  return zone;
}
const counterable = new Set([
  '飞弹',
  '核子飞弹',
  '陷害卡',
  '查税卡',
  '抢夺卡',
  '嫁祸卡',
  '定时炸弹',
  '乌龟卡',
  '梦游卡',
  '怪兽卡',
  '拆屋卡',
  '查封卡',
  '均贫卡',
]);
function vulnerable(lot, card) {
  return card === '查封卡' ? lot && !lot.closed : lot?.type === 'land' && lot.level && !lot.loan;
}
// Resolve all affected rivals before mutating anything. A blast can trigger at most one counter.
export function threatened(s, card, target) {
  const kind = cards[card][0];
  if (kind === 'enemy' || kind === 'actor') return card === '同盟卡' ? [] : [s.players[target]];
  const missile = card === '飞弹' || card === '核子飞弹';
  if (!missile && !['怪兽卡', '拆屋卡', '查封卡', '购地卡', '改建卡'].includes(card)) return [];
  const zone = card === '核子飞弹' ? blastZone(s, target) : new Set([target]);
  const victims = new Set();
  for (const id of zone) {
    if (missile) for (const a of s.players) if (!a.out && a.pos === id) victims.add(a);
    const lot = s.plots[id];
    if (lot && (card !== '拆屋卡' || vulnerable(lot, card))) victims.add(s.players[lot.owner]);
  }
  return [...victims];
}
function share(players) {
  const total = players.reduce((sum, p) => sum + p.cash, 0);
  players.forEach((p, i) => {
    p.cash = Math.floor(total / players.length) + Number(i < total % players.length);
  });
}
// 先验证所有目标再消费卡。落地结算由回合控制器统一接手。
export function useCard(s, { card, target, source, building, cardIndex }, cues = null) {
  const caster = active(s),
    slot = caster.hand.indexOf(card);
  if (slot < 0 || caster.sleepwalk || (s.phase !== 'ready' && !(card === '免罪卡' && s.phase === 'bail')))
    return false;
  let p = caster;
  const kind = cards[card][0];
  if (['转向卡', '停留卡'].includes(card) && target === undefined) target = p.id;
  let t = board(s)[target],
    lot = s.plots[target],
    q = s.players[target];
  if (kind !== 'self' && !Number.isInteger(target)) return false;
  if (['actor', 'enemy'].includes(kind) && (!q || q.out || (kind === 'enemy' && q.id === p.id))) return false;
  if ((kind === 'tile' || kind === 'warp') && !t) return false;
  if (kind === 'stock' && !s.market[target]) return false;
  if (
    (card === '定时炸弹' && q.bomb) ||
    (card === '抢夺卡' &&
      (!q.hand.length ||
        (cardIndex !== undefined && (!Number.isInteger(cardIndex) || !q.hand[cardIndex])))) ||
    (card === '嫁祸卡' && !p.bomb && !badGod(p.god)) ||
    (card === '查封卡' && !vulnerable(lot, card)) ||
    (['拆屋卡', '怪兽卡'].includes(card) &&
      !vulnerable(lot, card) &&
      !(card === '拆屋卡' && (lot?.type !== 'land' || !lot.level) && s.traps[target]))
  )
    return false;
  const victims = threatened(s, card, target);
  if (victims.some((a) => allied(p, a))) return false;
  const counter = counterable.has(card) && victims.find((a) => a !== p && a.revenge);

  if (counter) {
    counter.revenge = false;
    p = counter;
    q = caster;
    if (kind === 'tile') {
      target = ['飞弹', '核子飞弹'].includes(card)
        ? caster.pos
        : owned(s, caster).find((tile) => vulnerable(s.plots[tile.id], card))?.id;
      t = board(s)[target];
      lot = s.plots[target];
    }
  }
  let detail = name(p) + '使用了' + card;
  let hostile = false;
  let focusTile;
  // Reflected demolition and seals share one fallback when the attacker owns no eligible plot.
  switch (target === undefined && counter ? null : card) {
    case null:
      detain(s, caster, 'hospital');
      s.phase = 'end';
      detail = name(caster) + '没有可反击的地产，住院 2 天';
      hostile = !caster.id;
      break;
    case '机器工人':
      if (!canBuild(p, lot)) return false;
      lot.level = levelOf(lot) + 1;
      detail = name(p) + '派机器工人为' + tileLabel(t) + '免费加盖至 ' + lot.level + ' 级';
      focusTile = target;
      break;
    case '机器娃娃':
      clearRoad(s, p, 10, true);
      detail = name(p) + '派机器娃娃扫清了前方十步的陷阱、恶神、恶人与野狗';
      break;
    case '梦游卡':
      q.sleepwalk = 3;
      detail = name(q) + '开始梦游，三回合内自动掷骰、买地盖楼，不能用卡';
      hostile = !q.id;
      break;
    case '免罪卡':
      if (p.jail) {
        p.jail = 0;
        detail = name(p) + '使用免罪卡，立即出狱';
      } else {
        if (p.pardon) return false;
        p.pardon = true;
        detail = name(p) + '启用免罪卡，下次免于入狱';
      }
      break;
    case '同盟卡':
      disband(s, p);
      disband(s, q);
      p.ally = q.id;
      q.ally = p.id;
      p.allyDays = q.allyDays = 5;
      detail = name(p) + '与' + name(q) + '结盟五天，互免租金和油费';
      break;
    case '复仇卡':
      if (p.revenge) return false;
      p.revenge = true;
      detail = name(p) + '启用复仇卡，下一次受到攻击时反弹';
      break;
    case '遥控骰子':
      if (target < 1 || target > 6 || p.slow || p.control) return false;
      p.control = target;
      detail = name(p) + '使用遥控骰子，定为 ' + target + ' 步';
      break;
    case '乌龟卡':
      q.slow = 3;
      detail = name(p) + '对' + name(q) + '使用乌龟卡，三回合只能走 1 步';
      hostile = !q.id && !!p.id;
      break;
    case '停留卡':
      if (q.id === p.id) s.phase = 'arrive';
      else if (q.stay) return false;
      else q.stay = true;
      detail = name(p) + '使用停留卡，' + (p.id === q.id ? '原地再办一次业务' : name(q) + '下回合原地停留');
      hostile = !q.id && !!p.id;
      break;
    case '转向卡':
      // After teleportation there is no incoming edge. Use the same orientation as a fresh start.
      if (q.prev === -1) q.prev = previous(board(s)[q.pos]);
      q.reverse = !q.reverse;
      detail = name(p) + '使用转向卡，让' + name(q) + '掉头前行';
      hostile = !q.id && !!p.id;
      break;
    case '路障':
    case '地雷':
      if (!openRoad(s, target)) return false;
      s.traps[target] = card;
      detail = name(p) + '在' + tileLabel(t) + '放置了' + card;
      focusTile = target;
      break;
    case '机车卡':
    case '汽车卡':
      p.dice = card === '汽车卡' ? 3 : 2;
      p.ride = 3;
      detail = name(p) + '使用' + card + '，三回合掷 ' + p.dice + ' 颗骰子';
      break;
    case '传送机':
    case '传送卡':
      if (source === undefined) {
        p.pos = target;
        p.prev = -1;
        p.reverse = false;
        s.phase = 'arrive';
        detail = name(p) + '传送至' + tileLabel(t);
        focusTile = target;
      } else {
        if (!Number.isInteger(source) || !board(s)[source] || !openRoad(s, target))
          return false;
        const group = s.spirits[source] ? s.spirits : s.traps;
        if (!group[source] || group[source] === '地雷') return false;
        const moved = group[source];
        group[target] = moved;
        delete group[source];
        detail = name(p) + '把' + moved + '挪到了' + tileLabel(t);
        focusTile = target;
      }
      break;
    case '定时炸弹':
      q.bomb = 3;
      detail = name(p) + '给' + name(q) + '安放定时炸弹，3 天后爆炸';
      hostile = q.id === 0;
      break;
    case '核子飞弹':
    case '飞弹': {
      const nuclear = card === '核子飞弹',
        days = nuclear ? 3 : 2;
      const zone = nuclear ? blastZone(s, target) : new Set([target]);
      if (nuclear) s.roamers = s.roamers.filter((r) => !zone.has(r.pos));
      const hits = s.players.filter((a) => !a.out && zone.has(a.pos) && a !== counter);
      for (const id of zone) {
        const plot = s.plots[id];
        if (nuclear) delete s.traps[id];
        if (!plot || plot.loan || plot.owner === counter?.id) continue;
        if (!nuclear) damage(plot);
        else if (plot.type === 'land') {
          plot.level = 0;
          plot.chain = false;
        } else delete s.plots[id];
        if (!plot.owner && caster.id) hostile = true;
      }
      for (const a of hits) detain(s, a, 'hospital', days);
      hostile ||= hits.some((a) => !a.id);
      detail =
        name(p) +
        '向' +
        tileLabel(t) +
        '发射' +
        card +
        (hits.length ? '，' + hits.map(name).join('、') + '受伤住院 ' + days + ' 天' : '');
      focusTile = target;
      if (caster.hospital) s.phase = 'end';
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
        tileLabel(t);
      hostile = prevOwner === 0;
      focusTile = target;
      break;
    }
    case '改建卡':
      if (lot?.type === 'land') {
        if ((lot.owner !== p.id && (target !== p.pos || lot.chain)) || lot.loan || !lot.level || building !== (lot.chain ? 'land' : 'chain'))
          return false;
        hostile = lot.owner === 0 && p.id !== 0;
        if (lot.chain) delete lot.chain;
        else {
          lot.chain = true;
          lot.level = 1;
        }
        detail = name(p) + '把' + tileLabel(t) + '改建为' + (lot.chain ? '连锁店' : '普通住宅');
        focusTile = target;
        break;
      }
      if (!lot || lot.loan || !shops.includes(lot.type) || !shops.includes(building) || building === lot.type)
        return false;
      hostile = lot.owner === 0 && p.id !== 0;
      delete lot.project;
      lot.type = building;
      if (fixedLevel(building)) lot.level = 1;
      detail =
        name(p) +
        '把' +
        (lot.owner === p.id ? '' : name(s.players[lot.owner]) + '的') +
        tileLabel(t) +
        '改建为' +
        sites[building];
      focusTile = target;
      break;
    case '拆屋卡':
    case '怪兽卡':
      if (card === '拆屋卡' && (lot?.type !== 'land' || !lot.level) && s.traps[target]) {
        detail = name(p) + '用拆屋卡清除了' + tileLabel(t) + '的' + s.traps[target];
        delete s.traps[target];
        focusTile = target;
        break;
      }
      if (!damage(lot)) return false;
      hostile = lot.owner === 0;
      if (card === '怪兽卡') {
        lot.level = 0;
        delete lot.chain;
      }
      detail =
        name(p) +
        '用' +
        card +
        (card === '怪兽卡' ? '夷平了' : '拆毁了一层') +
        name(s.players[lot.owner]) +
        '的' +
        tileLabel(t);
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
      detail = name(p) + '查封了' + name(s.players[lot.owner]) + '的' + tileLabel(t) + ' 3 天';
      focusTile = target;
      break;
    case '免费卡':
      if (p.free) return false;
      p.free = true;
      detail = name(p) + '开启免费卡，下次免付过路费';
      break;
    case '抢夺卡': {
      // The spent card cannot itself be stolen on reflection.
      if (counter) cardIndex = q.hand.findIndex((_, i) => i !== slot);
      else if (cardIndex === undefined) cardIndex = random(s, q.hand.length);
      if (cardIndex < 0) {
        detail = name(q) + '已无其他手牌';
        break;
      }
      if (counter && p.hand.length >= 8) {
        detail = name(p) + '手牌已满，无法领取';
        break;
      }
      const [stolen] = q.hand.splice(cardIndex, 1);
      p.hand.push(stolen);
      detail = name(p) + '使用抢夺卡，抢走了' + name(q) + '的「' + stolen + '」';
      hostile = q.id === 0;
      break;
    }
    case '嫁祸卡': {
      if (counter) {
        detail = '厄运仍留在' + name(caster) + '身上';
        break;
      }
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
      detail = name(p) + '把厄运嫁祸给了' + name(q) + (movedGod ? `（${movedGod}：${gods[movedGod]}）` : '');
      hostile = q.id === 0;
      break;
    }
    case '陷害卡':
      if (!detain(s, q, 'jail', 2, cues)) {
        detail = s.log.shift();
        break;
      }
      if (counter) s.phase = 'end';
      detail = name(p) + '使用陷害卡，' + name(q) + '被送进监狱 2 天';
      hostile = q.id === 0;
      break;
    case '冬眠卡':
      for (const a of s.players) if (!a.out && a.id !== p.id && !allied(p, a)) detain(s, a, 'sleep');
      detail = name(p) + '使用冬眠卡，非盟友原地休眠 2 天';
      hostile = !!p.id && !allied(p, s.players[0]);
      break;
    case '均贫卡': {
      share([p, q]);
      detail = name(p) + '使用均贫卡，与' + name(q) + '平分现金';
      hostile = q.id === 0;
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
      if (
        s.market[target].byCard &&
        (card === '红卡' ? s.market[target].trend < 0 : s.market[target].trend > 0)
      ) {
        s.market[target].trend = 0;
        delete s.market[target].byCard;
        detail = stocks[target] + '的红卡与黑卡互相抵消，恢复正常波动';
        break;
      }
      s.market[target].trend = card === '红卡' ? 3 : -3;
      s.market[target].byCard = true;
      detail =
        name(p) + '对' + stocks[target] + '使用' + card + '，连' + (card === '红卡' ? '涨' : '跌') + ' 3 天';
      break;
    default:
      return false;
  }
  caster.hand.splice(counter && card === '抢夺卡' ? caster.hand.indexOf(card) : slot, 1);
  if (counter) detail = name(counter) + '发动复仇卡！' + card + '反弹，' + detail;
  s.used = true;
  note(s, detail);
  const fx =
    !!counter ||
    [
      '核子飞弹',
      '梦游卡',
      '机器工人',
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
  if (cues)
    cues.alert = {
      actor: caster.id,
      tag: cues.alert?.tag || card,
      text: detail,
      hostile,
      focusTile,
      fx: fx || !!cues.alert?.fx,
      critical: !!counter || cues.alert?.tag === '免罪卡' || card === '核子飞弹',
    };
  return true;
}
