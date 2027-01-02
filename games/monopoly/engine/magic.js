const query = new URL(import.meta.url).search;
const { spells, resale } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { name, note, random, owned, detain, cardReward } = await import(new URL(`./base.js${query}`, import.meta.url).href);
const { worth, auctionCard, improve } = await import(new URL(`./economy.js${query}`, import.meta.url).href);
const { sellBatchValue } = await import(new URL(`./shop.js${query}`, import.meta.url).href);
const { event, damage, turnAround } = await import(new URL(`./effects.js${query}`, import.meta.url).href);

const leaders = (score) => (s, players) => {
  const scores = players.map((p) => score(s, p));
  const best = Math.max(...scores);
  return players.filter((_, i) => scores[i] === best);
};
const vehicle = (dice) => (s, players) => players.filter((p) =>
  (p.sleepwalk ? 1 : p.engineer ? 0 : p.dice) === dice);
const groups = {
  步行的人: vehicle(1),
  骑机车的人: vehicle(2),
  开汽车的人: vehicle(3),
  神明附身的人: (_, players) => players.filter((p) => p.god),
  现金最多的人: leaders((_, p) => p.cash),
  存款最多的人: leaders((_, p) => p.bank),
  土地最多的人: leaders((s, p) => owned(s, p).length),
  房屋最多的人: leaders((s, p) => owned(s, p).filter((t) => s.plots[t.id].level > 0).length),
  点券最多的人: leaders((_, p) => p.points),
  资产最多的人: leaders(worth),
};
export const conditions = Object.keys(groups);
export const targets = (s, condition = s.magic ?? '现金最多的人') =>
  groups[condition]?.(s, s.players.filter((p) => !p.out)) ?? [];
export function pickCondition(s) {
  const valid = conditions.filter((key) => targets(s, key).length);
  return valid[random(s, valid.length)];
}

function addedSince(log, prev) {
  for (let k = 0; k <= log.length; k++) {
    const n = log.length - k;
    if (n <= prev.length && log.slice(k).every((line, i) => line === prev[i])) {
      return log.slice(0, k).reverse();
    }
  }
  return log.slice().reverse();
}
function compactReport(lines) {
  // Drop redundant standalone detain lines (e.g. "你住宿 3 天") immediately preceding a fuller fate line that ends with "，住宿 3 天" or "，你住宿 3 天".
  return lines.filter((line, i) => {
    const next = lines[i + 1];
    if (!next || line === next) return true;
    if (next.endsWith('，' + line)) return false;
    const stripped = line.replace(/^(?:你|橘宝|抹茶|芋泥)/, '');
    return !(stripped && stripped !== line && next.endsWith('，' + stripped));
  });
}

const cloneDraws = (list) => (list || []).map((d) => ({ step: d.step, who: d.who, lines: [...d.lines] }));

export function flushFateReport(s, cues, seats = []) {
  const draws = cloneDraws(s.fateLog);
  delete s.fateLog;
  if (!cues || !draws.length) return;
  const whoList = [...new Set([...draws.map((d) => d.who), ...seats.map((id) => name(s.players[id]))])];
  cues.report = {
    kind: 'magicFate',
    title: '魔法屋 · 连抽 3 张命运',
    who: whoList.join('、'),
    draws,
    items: draws.flatMap((d) => d.lines),
    affectedMe: seats.includes(0) || draws.some((d) => d.who === name(s.players[0])),
  };
}

export function resolveFates(s, seats, cues) {
  let remaining = s.fateDraws ?? 3;
  delete s.pendingFates;
  delete s.fateDraws;
  const draws = cloneDraws(s.fateLog);
  delete s.fateLog;
  for (const [i, id] of seats.entries()) {
    if (!s.players.some((p) => !p.out && p.id !== id)) break;
    const p = s.players[id];
    const startDraw = 4 - remaining;
    let drawNum = startDraw;
    while (remaining && !p.out) {
      const before = s.log.slice();
      remaining--;
      event(s, p, 'fate', cues, true);
      const lines = compactReport(addedSince(s.log, before));
      if (lines.length) draws.push({ step: drawNum, who: name(p), lines });
      drawNum++;
      if (s.auction) {
        const resume = remaining && !p.out;
        const rest = seats.slice(resume ? i : i + 1).filter((seatId) => !s.players[seatId].out);
        if (rest.length) s.pendingFates = rest;
        if (draws.length) s.fateLog = cloneDraws(draws);
        if (resume && rest.length) s.fateDraws = remaining;
        return;
      }
    }
    remaining = 3;
  }
  if (cues && draws.length) {
    const clean = cloneDraws(draws);
    const whoList = [...new Set([...clean.map((d) => d.who), ...seats.map((id) => name(s.players[id]))])];
    cues.report = {
      kind: 'magicFate',
      title: '魔法屋 · 连抽 3 张命运',
      who: whoList.join('、'),
      draws: clean,
      items: clean.flatMap((d) => d.lines),
      affectedMe: seats.includes(0) || clean.some((d) => d.who === name(s.players[0])),
    };
  }
}
export function auctionTiles(s, tiles) {
  delete s.pendingTiles;
  for (const [i, id] of tiles.entries()) {
    const lot = s.plots[id];
    if (lot && auctionCard(s, s.players[lot.owner], id, true)) {
      if (i + 1 < tiles.length) s.pendingTiles = tiles.slice(i + 1);
      return;
    }
  }
  note(s, '没有可拍卖的地产或竞买人');
}

export function cast(s, spell, cues) {
  if (!Object.hasOwn(spells, spell)) return false;
  const group = targets(s);
  if (!group.length) return false;
  const text = '魔法屋 · ' + group.map(name).join('、') + '：' + spells[spell];
  note(s, text);
  const prevLog = s.log.slice();
  if (cues) {
    cues.alert = {
      tag: '魔法屋',
      actor: s.turn,
      text,
      fx: true,
      hostile: spell !== 'draw' && group.some((p) => !p.id),
    };
  }
  if (spell === 'auction') auctionTiles(s, [...new Set(group.map((p) => p.pos))]);
  else if (spell === 'fate') resolveFates(s, group.map((p) => p.id), cues);
  else for (const p of group) {
    switch (spell) {
      case 'sellcards':
      case 'selltools': {
        const cards = spell === 'sellcards';
        const amount = cards ? p.hand.reduce((sum, c) => sum + resale(c), 0)
          : Object.entries(p.tools).reduce((sum, [c, n]) => sum + sellBatchValue(s, p, c, n), 0);
        if (cards) p.hand = [];
        else {
          p.tools = {};
          delete p.discounts;
        }
        p.points += amount;
        note(s, name(p) + '九折变卖' + (cards ? '卡片' : '道具') + '，获得 ' + amount + ' 点券');
        break;
      }
      case 'reverse': turnAround(s, p); break;
      case 'build':
        note(s, name(p) + (improve(s.plots[p.pos]) ? '所在格加盖一层' : '所在格无法加盖'));
        break;
      case 'draw': {
        const reward = cardReward(s, p, 1).text;
        note(s, name(p) + '获得' + (reward.startsWith('「') ? '' : ' ') + reward);
        break;
      }
      case 'stay':
        p.stay = true;
        break;
      case 'hospital':
      case 'jail':
        detain(s, p, spell, 3, cues, true);
        break;
      case 'deposit':
        p.bank += p.cash;
        p.cash = 0;
        break;
      case 'damage':
        if (!damage(s.plots[p.pos])) {
          const message = name(p) + '所在格无可拆房屋，没有损失';
          note(s, message);
          if (!p.id && cues?.alert) cues.alert.text = message;
        } else note(s, name(p) + '所在格房屋拆除一层');
        break;
    }
  }
  if (cues && !cues.report && !s.auction && !s.pendingFates) {
    const rawItems = compactReport(addedSince(s.log, prevLog));
    const items = rawItems.length
      ? rawItems
      : [group.map(name).join('、') + '：' + spells[spell]];
    cues.report = {
      title: '魔法屋 · ' + spells[spell],
      who: group.map(name).join('、'),
      items,
      affectedMe: group.some((p) => p.id === 0),
    };
  }
  delete s.magic;
  s.phase = 'end';
  return true;
}
