const query = new URL(import.meta.url).search;
const { board, choices, shops, fixedLevel, previous, tileLabel, sites } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { badGod, cards, stocks, research, unlucky, resale, tools } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { events } = await import(new URL(`../data/events.js${query}`, import.meta.url).href);
const { active, name, note, owned, random, cardReward, detain, restrictions, allied, disband, openRoad, respond, remove, items, give, quantity } = await import(
  new URL(`./base.js${query}`, import.meta.url).href
);
const { pay, purchase, levelOf, index, auctionCard, buildingAt, improve: upgrade } = await import(
  new URL(`./economy.js${query}`, import.meta.url).href
);

const { elect, marketCard, cardAllowed } = await import(new URL(`./market.js${query}`, import.meta.url).href);
const { sellPrice, consumeDiscount } = await import(new URL(`./shop.js${query}`, import.meta.url).href);
const { meetRoamers } = await import(new URL(`./roamers.js${query}`, import.meta.url).href);

const { damage, hitBuilding, blastZone, canBuild, clearTile, clearRoad, warp, swapBuildings,
  crossRoad, injure, nearby, nearest } = await import(new URL(`./road.js${query}`, import.meta.url).href);
export { damage, blastZone, canBuild, clearRoad };

const { possess, summon, spawn } = await import(new URL(`./spirits.js${query}`, import.meta.url).href);
export { possess, spawn };
export const improve = (s, lot) => upgrade(lot);

export function exitFacility(s, p, kind, cues) {
  p[kind] = 0;
  p.magicJail = false;
  const id = p.pos;
  if (crossRoad(s, p, id, cues, false) && s.spirits[id]) possess(s, p, s.spirits[id], cues);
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
    const text = name(p) + '遇见乞丐' + name(beggar) + (donate ? '，施舍 ' + gift : '，现金不足免施舍');
    note(s, text);
    if (cues && !p.id) {
      cues.pop = { tile: id, text: donate ? '你施舍 -' + gift : '遇见乞丐', tone: donate ? 'bad' : 'gold' };
      if (!cues.alert) cues.alert = { actor: 0, tag: '遇见乞丐', text, hostile: false, focusTile: id };
    }
  }
  if (s.spirits[id]) {
    possess(s, p, s.spirits[id], cues);
    delete s.spirits[id];
  }
  if (s.left) return !p.out;
  const lot = buildingAt(s, id);
  switch (p.god) {
    case '天使':
      if (improve(s, lot)) {
        const text = '天使为' + t.landmark + '加盖一层';
        note(s, text);
        if (cues && (!p.id || !lot.owner)) {
          cues.pop = { tile: id, text: `${name(p)}的天使加盖`, tone: 'good' };
          if (!cues.alert) cues.alert = { actor: p.id, tag: '天使', text, hostile: false, focusTile: id, fx: true };
        }
      }
      break;
    case '恶魔':
      if (hitBuilding(s, id)) {
        const text = '恶魔拆掉了' + t.landmark + '一层建筑';
        note(s, text);
        if (cues && (p.id === 0 || lot.owner === 0)) {
          cues.pop = { tile: id, text: `${name(p)}的恶魔拆楼`, tone: 'bad' };
          if (!cues.alert) cues.alert = { actor: p.id, tag: '恶魔', text, hostile: true, focusTile: id, fx: true };
        }
      }
      break;
  }
  return !p.out;
}
function addedLogSince(log, prev) {
  for (let k = 0; k <= log.length; k++) {
    const n = log.length - k;
    if (n <= prev.length && log.slice(k).every((line, i) => line === prev[i])) {
      return log.slice(0, k).reverse();
    }
  }
  return log.slice().reverse();
}
function compactEventLines(lines) {
  return lines.filter((line, i) => {
    const next = lines[i + 1];
    if (!next || line === next) return true;
    if (next.endsWith('，' + line)) return false;
    const stripped = line.replace(/^(?:你|橘宝|抹茶|芋泥)/, '');
    return !(stripped && stripped !== line && next.endsWith('，' + stripped));
  });
}
export function event(s, p, kind, cues = null, magic = false) {
  const prevLog = !magic && !p.id && cues ? s.log.slice() : null;
  const info = {};
  runEvent(s, p, kind, cues, magic, info);
  if (prevLog && info.tag && !s.auction && !s.pending && !cues.report) {
    const lines = compactEventLines(addedLogSince(s.log, prevLog));
    if (lines.length) {
      cues.report = {
        kind: 'eventCard',
        eventKind: kind,
        tag: info.tag,
        title: info.tag,
        headline: info.title,
        harmful: info.harmful,
        lines,
        items: lines,
        affectedMe: true,
      };
    }
  }
}
function runEvent(s, p, kind, cues = null, magic = false, info = null) {
  const pool = events[kind];
  const [title, effect, raw] = pool[random(s, pool.length)];
  const harmful = ['hospitalDays','jailDays'].includes(effect) ? raw > 0 : raw < 0 ||
    ['hospital','jail','sleep','hotel','sleepwalk','fine','repair','curse','death','slow','damage','wreck',
      'stocks','tools','auction','run','stay','reverse'].includes(effect);
  const tag = { news: '新闻头条', chance: '机会奇遇', fate: '命运事件' }[kind] || '随机事件';
  if (info) Object.assign(info, { tag, title, harmful });
  const gain = (q, amount) => Math.ceil(amount * ({ 大财神: 200, 小财神: 150, 大穷神: 50, 恶魔: 50 }[q.god] || 100) / 100);
  const loss = (q, amount) => Math.ceil(amount * ({ 小财神: 50, 大穷神: 200, 小穷神: 150,
    大衰神: 200, 小衰神: 150, 恶魔: 200, 死神: 200 }[q.god] || 100) / 100);
  const blocked = (q) => ['天使','大福神'].includes(q.god) || (q.god === '小福神' && random(s, 10) < 7) ||
    (q.god === '大财神' && ['cash','fine','repair'].includes(effect));
  let n = raw;
  if (['cash','fine','repair','bank','points','card','dividend','build','damage','slow',
       'hospital','jail','hotel','sleep','sleepwalk','tools'].includes(effect)) {
    n = harmful ? Math.sign(raw) * loss(p, Math.abs(raw)) : gain(p, raw);
    if (['fine','repair'].includes(effect) || (effect === 'cash' && n < 0)) n *= index(s);
  }
  const showBanner = (text, hostile = false, popText = '', popTone = 'gold', force = false) => {
    note(s, text);
    if (cues && popText && (force || !p.id)) {
      const labeled = force || /^(你|橘宝|抹茶|芋泥)/.test(popText)
        ? popText
        : `${name(p)} ${popText}`;
      cues.pop = { tile: p.pos, text: labeled, tone: popTone };
    }
    if (cues && (force || !p.id)) cues.alert = { actor: p.id, tag, text, hostile };
  };
  const alive = s.players.filter((q) => !q.out);
  if (effect === 'hospitalDays' || effect === 'jailDays') {
    const key = effect === 'hospitalDays' ? 'hospital' : 'jail';
    const changes = [];
    for (const q of alive.filter((q) => q[key])) {
      if (harmful && blocked(q)) { changes.push(name(q) + '获保护'); continue; }
      q[key] = Math.max(0, q[key] + (harmful ? loss(q, raw) : -gain(q, -raw)));
      changes.push(name(q) + (q[key] ? '余 ' + q[key] + ' 天' : '恢复自由'));
      if (!q[key]) exitFacility(s, q, key, cues);
    }
    showBanner(title + '，' + (changes.join('、') || '无人受影响'), harmful, '', '', true);
    return;
  }
  if (effect === 'run') {
    for (const q of alive) if (!blocked(q)) {
      const amount = Math.min(q.bank, Math.floor(q.bank * loss(q, raw) / 100));
      q.bank -= amount;
      q.cash += amount;
    }
    showBanner(title + '，存款的 ' + raw + '% 转为现金，受神明影响', true, '', '', true);
    return;
  }
  if (effect === 'auction' && kind === 'news') {
    const sellers = alive.filter((q) => owned(s, q).some((t) => !s.plots[t.id].loan));
    if (sellers.length) p = sellers[random(s, sellers.length)];
  }
  if (harmful && blocked(p)) return showBanner(name(p) + ' · ' + title + '，' + p.god + '挡下厄运');
  if (restrictions.includes(effect)) {
    detain(s, p, effect, n, cues, magic);
    const tail = s.log[0].startsWith(name(p)) ? s.log[0].slice(name(p).length) : s.log[0];
    showBanner(name(p) + ' · ' + title + '，' + tail, true);
    return;
  }
  if (magic && harmful && !['cash','fine','repair','curse','death'].includes(effect)) {
    const { card, other } = respond(s, p, title, ['免罪卡','嫁祸卡']);
    if (card === '免罪卡') return;
    if (other) p = other;
  }
  switch (effect) {
    case 'freeze':
      s.loanResume = s.day + n;
      return showBanner(title + '，第 ' + s.loanResume + ' 天恢复', true, '', '', true);
    case 'fine':
      return fine(s, p, n, title, magic, true, showBanner);
    case 'wreck':
      p.dice = 1;
      p.ride = p.engineer = 0;
      return showBanner(name(p) + ' · ' + title + '，改为步行', true);
    case 'stocks': {
      let total = 0;
      p.shares.forEach((count, i) => {
        if (!count) return;
        const sold = Math.ceil(count / n);
        p.shares[i] -= sold;
        elect(s, i);
        p.basis[i] = Math.floor(p.basis[i] * p.shares[i] / count);
        total += sold * s.market[i].price;
      });
      p.bank += total;
      return showBanner(name(p) + ' · ' + title + '，变卖股票存入 ' + total, true);
    }
    case 'tools': {
      let total = 0;
      for (let i = 0; i < n; i++) {
        const list = Object.keys(p.tools);
        if (!list.length) break;
        const item = list[random(s, list.length)];
        const val = sellPrice(s, p, item);
        consumeDiscount(p, item, 1);
        remove(p, item);
        total += val;
      }
      p.points += total;
      return showBanner(name(p) + ' · ' + title + '，换得 ' + total + ' 点券', true);
    }
    case 'auction': {
      const lots = owned(s, p).filter((t) => !s.plots[t.id].loan);
      const tile = lots.length && lots[random(s, lots.length)];
      const ok = tile && auctionCard(s, p, tile.id, true);
      return showBanner(name(p) + ' · ' + title + '，' + (ok ? tile.landmark : '暂无可拍土地或竞买人'), true, '', '', true);
    }
    case 'gift': {
      const list = tools.filter((c) => quantity(p, c) < 9);
      if (!list.length) return showBanner(`${name(p)} · ${title}，道具已满`);
      const item = list[random(s, list.length)];
      give(s, p, item);
      return showBanner(`${name(p)} · ${title}，获得${item}`, false, `${name(p)}获得${item}`, 'good');
    }
    case 'stay': p.stay = true; return showBanner(name(p) + ' · ' + title + '，下回合停留', true);
    case 'reverse': turnAround(s, p); return showBanner(name(p) + ' · ' + title + '，调头', true);
    case 'death':
      note(s, name(p) + ' · ' + title);
      return possess(s, p, '死神', cues, magic);
    case 'allPoints':
      for (const q of alive) q.points += gain(q, n);
      showBanner(`${title}：在场玩家领券，基础 ${n} 点券`, false, !s.players[0].out ? `你获得 ${gain(s.players[0], n)} 点券` : '', 'good', true);
      return;
    case 'mostLand': {
      const winner = alive.reduce((best, q) => (owned(s, q).length > owned(s, best).length ? q : best), alive[0]);
      n = gain(winner, n);
      winner.cash += n;
      showBanner(`${title}：地产最多的${name(winner)}获补贴 ${n}`, false, winner.id === 0 ? `你获补贴 +${n}` : '', 'good', true);
      return;
    }
    case 'mostBank': {
      const winner = alive.reduce((best, q) => (q.bank > best.bank ? q : best), alive[0]);
      n = gain(winner, n);
      winner.bank += n;
      showBanner(`${title}：存款最多的${name(winner)}获红利 ${n}`, false, winner.id === 0 ? `你存款 +${n}` : '', 'good', true);
      return;
    }
    case 'leastCash': {
      const winner = alive.reduce((best, q) => (q.cash < best.cash ? q : best), alive[0]);
      n = gain(winner, n);
      winner.cash += n;
      showBanner(`${title}：现金最少的${name(winner)}领到补助 ${n}`, false, winner.id === 0 ? `你领补助 +${n}` : '', 'good', true);
      return;
    }
    case 'card': {
      const reward = cardReward(s, p, n);
      showBanner(`${name(p)} · ${title}，获得${reward.text.startsWith('「') ? '' : ' '}${reward.text}`, false, reward.pop, 'good');
      return;
    }
    case 'points': {
      const before = p.points;
      p.points = Math.max(0, p.points + n);
      const delta = p.points - before;
      showBanner(
        delta
          ? `${name(p)} · ${title}，点券 ${delta > 0 ? '+' : ''}${delta}`
          : `${name(p)} · ${title}，点券本为 0 未扣减`,
        delta < 0,
        delta ? `${delta > 0 ? '+' : ''}${delta} 券` : '',
        delta > 0 ? 'good' : 'bad'
      );
      return;
    }
    case 'bank':
      p.bank += n;
      showBanner(`${name(p)} · ${title}，存款 +${n}`, false, `存款 +${n}`, 'good');
      return;
    case 'cash':
      if (n < 0) {
        if (fine(s, p, -n, title, magic)) return;
      }
      else p.cash += n;
      showBanner(`${name(p)} · ${title}，现金 ${n > 0 ? '+' : ''}${n}`, n < 0, `${n > 0 ? '+' : ''}${n}`, n > 0 ? 'good' : 'bad');
      return;
    case 'repair': {
      const bill = n * owned(s, p).length;
      if (bill && fine(s, p, bill, title, magic)) return;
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
    case 'closure':
      s.closeNext = true;
      return showBanner(title + '，下个交易日休市', false, '', '', true);
    case 'halt': {
      const i = random(s, s.market.length);
      s.market[i].haltNext = true;
      return showBanner(title + '，' + stocks[i] + '下个交易日停牌', false, '', '', true);
    }
    case 'bull':
    case 'bear':
    case 'rise':
    case 'fall': {
      const all = ['bull', 'bear'].includes(effect);
      const up = ['bull', 'rise'].includes(effect);
      s.market.forEach((m, i) => {
        if (!all && i !== n) return;
        m.news = up ? 1 : -1;
        if (!all) m.profit += up ? 1500 : -1500;
      });
      return showBanner(title + '，' + (all ? '全市' : stocks[n] + '经营' + (up ? '+1500' : '-1500')) +
        '下次开盘' + (up ? '涨停' : '跌停'), false, '', '', true);
    }
    case 'bless':
      note(s, name(p) + ' · ' + title);
      summon(s, p, false, cues);
      return;
    case 'curse':
      note(s, name(p) + ' · ' + title);
      summon(s, p, true, cues, magic);
      return;
    case 'car':
    case 'bike': {
      const want = effect === 'car' ? 3 : 2;
      const alreadyHas = p.ride && p.dice >= want;
      p.dice = Math.max(want, p.dice);
      p.ride = 1;
      const rideName = effect === 'car' ? '汽车' : '机车';
      showBanner(
        alreadyHas
          ? `${name(p)} · ${title}，已有${p.dice === 3 ? '汽车' : '机车'}保持原装备`
          : `${name(p)} · ${title}，已装备${rideName}`,
        false,
        alreadyHas ? '' : rideName,
        'good'
      );
      return;
    }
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
function fine(s, p, bill, title, magic, pool = false, banner) {
  const large = bill >= 2000 * index(s) || bill > p.cash + p.bank;
  const { card, other } = respond(s, p, title + '，支付 ' + bill, large || magic ? ['免罪卡', '嫁祸卡'] : ['免罪卡']);
  const paid = card === '免罪卡' ? 0 : pay(s, other || p, bill);
  if (!pool) s.lottery.pool += paid;
  if (pool) {
    s.lottery.pool += paid;
    banner(name(other || p) + ' · ' + title + '，入池 ' + paid, !!paid);
  }
  return !!card;
}
function share(players) {
  const amount = Math.floor(players.reduce((sum, p) => sum + p.cash, 0) / players.length);
  for (const q of players) q.cash = amount;
}
const control = {
  乌龟卡: '慢行 3 回合', 停留卡: '原地停留', 转向卡: '掉头', 陷害卡: '入狱 5 天', 梦游卡: '梦游 5 回合',
};
export function turnAround(s, q) {
  if (q.prev === -1) q.prev = previous(board(s)[q.pos]);
  q.reverse = !q.reverse;
}
function affect(s, q, card, cues) {
  const npc = !!q.kind;
  switch (card) {
    case '乌龟卡': q.slow = 3; break;
    case '停留卡':
      if (!npc && q.id === s.turn) s.phase = 'arrive';
      else q.stay = true;
      break;
    case '转向卡':
      turnAround(s, q);
      break;
    case '陷害卡':
      if (npc) q.jail = 5;
      else detain(s, q, 'jail', 5, cues, false, true);
      break;
    case '梦游卡': detain(s, q, 'sleepwalk', 5, cues, false, true); break;
  }
  // detain() already records the exact jail/sleepwalk log line; avoid emitting duplicates.
  if (npc || !['陷害卡', '梦游卡'].includes(card)) note(s, (q.kind || name(q)) + control[card]);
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
  if (card === '停留卡' && q.stay) return null;
  const targetName = q.kind || (q === p ? '自己' : name(q));
  // Record card usage FIRST so chronological log order is always: use -> counter -> effect!
  note(s, name(p) + '对' + targetName + '使用了' + card);
  const choices = card === '陷害卡' ? ['免罪卡', '嫁祸卡'] : card === '梦游卡' ? ['嫁祸卡'] : [];
  const reply = counter(s, p, q, card, choices);
  const victim = reply.other || q;
  if (reply.card !== '免罪卡') affect(s, victim, card, cues);
  if (reply.card === '复仇卡') affect(s, p, card, cues);
  if (p.jail || p.sleepwalk || p.stay) s.phase = 'end';
  const eff = control[card];
  const victimName = victim.kind || name(victim);
  if (reply.card === '免罪卡') return { text: name(p) + '对' + targetName + '使用了' + card + '，' + targetName + '发动免罪卡免于处罚', victim };
  if (reply.card === '嫁祸卡') return { text: name(p) + '对' + targetName + '使用了' + card + '，' + targetName + '嫁祸给' + victimName + '，' + victimName + eff, victim };
  if (reply.card === '复仇卡') return { text: name(p) + '对' + targetName + '使用了' + card + '，' + victimName + eff + '；' + targetName + '发动复仇卡反击，' + name(p) + eff, victim };
  return { text: name(p) + '对' + targetName + '使用了' + card + '，' + victimName + eff, victim };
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
    : (card === '恶魔卡' && t.district) || (card === '查封卡' && !t.plaza) ? district(s, t).map((a) => a.id) : [target];
  const victims = new Set();
  for (const id of zone) {
    if (missile) for (const q of s.players) if (!q.out && q.pos === id && (q.hospital < 3 || q.dice > 1 || q.engineer)) victims.add(q);
    const l = s.plots[id];
    if (!l || (missile && !nuclear && (!levelOf(l) || l.loan || l.type === 'park'))) continue;
    if (card === '恶魔卡' && (l.chain || !l.level || l.loan)) continue;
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
  s.roamers = s.roamers.filter((r) => !zone.has(r.pos));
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
  const npc = roamer == null ? null : s.roamers.find((r) => r.id === roamer && r.kind !== '恶犬');
  if (roamer != null && (!npc || !['乌龟卡', '停留卡', '转向卡', '陷害卡'].includes(card))) return false;
  const q = npc || s.players[target];
  if (kind === 'passive' || (!npc && kind !== 'self' && !Number.isInteger(target))) return false;
  if (['actor', 'enemy'].includes(kind) && (!q || q.out || (kind === 'enemy' && q === p))) return false;
  if (['tile', 'warp'].includes(kind) && !t) return false;
  if (kind === 'stock' && !cardAllowed(s, s.market[target])) return false;
  const original = s.log[0];
  let detail = name(p) + '使用了' + card;
  let logged = false;
  let alertTag = card;
  let hostile = !!p.id && !npc && q?.id === 0 && kind !== 'self' && card !== '同盟卡';
  let focusTile = ['tile', 'warp'].includes(kind) ? target : ['actor', 'enemy'].includes(kind) ? q?.pos : p.pos;
  let fxTiles = focusTile != null ? [focusTile] : [];
  let fxPath = null;
  let fxCleared = null;
  let fxFrom = null;
  // The whole draft is discarded for a rejected command, including this slot.
  remove(p, card);
  switch (card) {
    case '机器工人':
      if (unlucky(p) || !nearby(s, p, target) || !canBuild(p, lot)) return false;
      lot.level = levelOf(lot) + 1;
      detail += '，' + tileLabel(t) + '加盖至 ' + lot.level + ' 级';
      break;
    case '机器娃娃': {
      const swept = clearRoad(s, p, target);
      fxPath = swept.path;
      fxCleared = swept.clearedTiles;
      fxTiles = swept.path;
      focusTile = swept.path[Math.min(2, swept.path.length - 1)] ?? p.pos;
      detail += swept.cleared.length
        ? '，清扫前方 9 步，清除了 ' + swept.cleared.join('、')
        : '，清扫前方 9 步，沿途无障碍';
      break;
    }
    case '梦游卡':
    case '陷害卡':
    case '转向卡':
    case '停留卡':
    case '乌龟卡': {
      const result = attack(s, p, q, card, cues);
      if (!result) return false;
      detail = result.text;
      if (p.id && !result.victim?.kind && result.victim?.id === 0) hostile = true;
      logged = true;
      break;
    }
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
      fxFrom = source != null ? source : (command.actor != null ? s.players[command.actor]?.pos : p.pos);
      if (!warp(s, p, command)) return false;
      if (p.id && victim?.id === 0) hostile = true;
      if (victim && allied(p, victim)) disband(s, p);
      detail += '，目的地为' + tileLabel(t);
      break;
    }
    case '核子飞弹':
    case '飞弹':
      fxTiles = [...blastZone(s, target, card === '核子飞弹' ? 3 : 1)];
      [detail, hostile] = bombard(s, p, card, target);
      break;
    case '工程车': p.engineer = 7; break;
    case '换地卡':
      if (!foot || !lot || foot.loan || lot.loan || t.kind !== board(s)[p.pos].kind || foot.owner === lot.owner) return false;
      if (p.id && (foot.owner === 0 || lot.owner === 0)) hostile = true;
      if ([foot, lot].some((l) => allied(p, s.players[l.owner]))) disband(s, p);
      [lot.owner, foot.owner] = [foot.owner, lot.owner];
      delete lot.project;
      delete foot.project;
      fxFrom = p.pos;
      fxTiles = [p.pos, target];
      detail += '，与' + tileLabel(t) + '交换产权';
      break;
    case '换屋卡':
      if (!swapBuildings(s, p.pos, target)) return false;
      if (p.id && [foot, lot].some((l) => l?.owner === 0)) hostile = true;
      if ([foot, lot].some((l) => l && allied(p, s.players[l.owner]))) disband(s, p);
      fxFrom = p.pos;
      fxTiles = [p.pos, target];
      detail += '，与' + tileLabel(t) + '交换建筑';
      break;
    case '拍卖卡':
      if (!auctionCard(s, p)) return false;
      if (p.id && foot.owner === 0) hostile = true;
      if (allied(p, s.players[foot.owner])) disband(s, p);
      break;
    case '购地卡': {
      const owner = s.players[lot?.owner];
      if (!purchase(s, p, t, { takeover: true })) return false;
      if (p.id && owner?.id === 0) hostile = true;
      if (allied(p, owner)) disband(s, p);
      const actorName = name(p);
      const boughtLine = s.log[0] || '';
      const rest = boughtLine.startsWith(actorName) ? boughtLine.slice(actorName.length) : boughtLine;
      detail = actorName + '使用购地卡，' + (rest || '买下' + tileLabel(t));
      s.log[0] = detail;
      logged = true;
      break;
    }
    case '改建卡':
      if (!convert(lot, building)) return false;
      if (p.id && lot.owner === 0) hostile = true;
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
      const targetOwner = lot?.owner;
      if (!hitBuilding(s, target, card === '怪兽卡' || lot?.type === 'park')) return false;
      if (p.id && targetOwner === 0) hostile = true;
      const reply = counter(s, p, s.players[targetOwner], card);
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
      if (p.id && payer.id === 0) hostile = true;
      if (reply.card !== '免费卡') {
        if (payer === p) {
          detail += '，' + name(q) + '转回给' + name(p) + '，税款自抵未扣款';
        } else {
          const paid = pay(s, payer, tax);
          if (!p.out) p.bank += paid;
          detail += '，收取 ' + paid + ' 存入银行';
        }
      }
      break;
    }
    case '天使卡':
    case '恶魔卡':
    case '涨价卡':
    case '查封卡': {
      const victims = ['恶魔卡', '查封卡'].includes(card) ? threatened(s, card, target) : [];
      if (!districtCard(s, card, t)) return false;
      if (p.id && victims.some((a) => !a.id)) hostile = true;
      if (victims.some((a) => allied(p, a))) disband(s, p);
      fxTiles = card === '查封卡' && t.plaza ? [target] : district(s, t).map((a) => a.id);
      detail += '，' + (card === '查封卡' && t.plaza ? tileLabel(t) : '第 ' + t.district + ' 商圈');
      break;
    }
    case '抢夺卡': {
      if (!take(s, p, q, cardIndex ?? 0)) return false;
      if (allied(p, q)) disband(s, p);
      const actorName = name(p);
      const takeLine = s.log[0] || '';
      const rest = takeLine.startsWith(actorName) ? takeLine.slice(actorName.length) : takeLine;
      detail = actorName + '使用抢夺卡，' + rest;
      s.log[0] = detail;
      logged = true;
      break;
    }
    case '冬眠卡':
      fxTiles = [];
      for (const a of s.players) {
        if (a === p || a.out || a.sleep || a.hotel || a.jail || a.hospital || a.sleepwalk) continue;
        if (allied(p, a)) disband(s, p);
        detain(s, a, 'sleep', 5);
        if (!a.id) hostile = true;
        fxTiles.push(a.pos);
      }
      for (const r of s.roamers) if (r.kind !== '恶犬' && !r.jail && !r.sleep) r.sleep = 5;
      detail += '，其他活跃角色休眠 5 天';
      break;
    case '均贫卡': {
      const myBefore = s.players[0].cash;
      if (allied(p, q) && q.cash > p.cash) disband(s, p);
      share([p, q]);
      if (p.id && s.players[0].cash < myBefore) hostile = true;
      break;
    }
    case '均富卡': {
      const myBefore = s.players[0].cash;
      share(s.players.filter((a) => !a.out));
      if (p.id && s.players[0].cash < myBefore) hostile = true;
      break;
    }
    case '请神卡': {
      const id = nearest(s, p);
      if (id == null) return false;
      const god = s.spirits[id];
      fxFrom = id;
      possess(s, p, god, cues);
      delete s.spirits[id];
      alertTag = (badGod(god) ? '恶神' : '善神') + ' · ' + god;
      hostile = badGod(god) && (!p.id || s.players[0].god === god);
      const actorName = name(p);
      const godLine = s.log[0] || '';
      const rest = godLine.startsWith(actorName) ? godLine.slice(actorName.length) : godLine;
      detail = actorName + '使用请神卡，' + rest;
      if (s.log[0] !== original) s.log[0] = detail;
      else note(s, detail);
      logged = true;
      break;
    }
    case '送神卡':
      if (badGod(p.god) && command.mode !== 'bomb') possess(s, p, '');
      else if (p.bombs.length) p.bombs.splice(p.bombs.indexOf(Math.min(...p.bombs)), 1);
      else return false;
      break;
    case '红卡':
    case '黑卡': {
      const direction = card === '红卡' ? 1 : -1;
      if (card === '黑卡' && p.id && s.players[0].shares[target] > 0) hostile = true;
      detail += marketCard(s.market[target], direction)
        ? '，' + stocks[target] + '从今天起' + (direction > 0 ? '涨停' : '跌停') + ' 3 个交易日'
        : '，' + stocks[target] + '红卡与黑卡互相抵消，恢复原行情';
      break;
    }
    default: return false;
  }
  if (!logged && s.log[0] !== original && !card.includes('飞弹')) detail += '，' + s.log[0];
  if (p.out) s.phase = 'end';
  s.used = true;
  if (!logged) note(s, detail);
  if (cues && card !== '遥控骰子') cues.alert = {
    actor: p.id, tag: alertTag, text: detail, hostile, focusTile,
    fxTiles, fxPath, fxCleared, fxFrom,
    fx: !['红卡', '黑卡'].includes(card), critical: card === '核子飞弹',
  };
  return true;
}
