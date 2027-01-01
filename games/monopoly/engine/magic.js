const query = new URL(import.meta.url).search;
const { spells, resale } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { name, note, random, owned, detain, cardReward } = await import(new URL(`./base.js${query}`, import.meta.url).href);
const { worth, auctionCard, improve } = await import(new URL(`./economy.js${query}`, import.meta.url).href);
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

// Save both the remaining seats and the exact draw within a triple.
export function resolveFates(s, seats, cues) {
  let remaining = s.fateDraws ?? 3;
  delete s.pendingFates;
  delete s.fateDraws;
  for (const [i, id] of seats.entries()) {
    if (!s.players.some((p) => !p.out && p.id !== id)) return;
    const p = s.players[id];
    while (remaining && !p.out) {
      remaining--;
      event(s, p, 'fate', cues, true);
      if (s.auction) {
        const resume = remaining && !p.out;
        const rest = seats.slice(resume ? i : i + 1);
        if (rest.length) s.pendingFates = rest;
        if (resume) s.fateDraws = remaining;
        return;
      }
    }
    remaining = 3;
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
  cues.alert = { tag: '魔法屋', actor: s.turn, text, fx: true,
    hostile: spell !== 'draw' && group.some((p) => !p.id) };
  if (spell === 'auction') auctionTiles(s, [...new Set(group.map((p) => p.pos))]);
  else if (spell === 'fate') resolveFates(s, group.map((p) => p.id), cues);
  else for (const p of group) {
    switch (spell) {
      case 'sellcards':
      case 'selltools': {
        const cards = spell === 'sellcards';
        const amount = cards ? p.hand.reduce((sum, c) => sum + resale(c), 0)
          : Object.entries(p.tools).reduce((sum, [c, n]) => sum + resale(c) * n, 0);
        if (cards) p.hand = [];
        else p.tools = {};
        p.points += amount;
        note(s, name(p) + '九折变卖' + (cards ? '卡片' : '道具') + '，获得 ' + amount + ' 点券');
        break;
      }
      case 'reverse': turnAround(s, p); break;
      case 'build':
        note(s, name(p) + (improve(s.plots[p.pos]) ? '所在格加盖一层' : '所在格无法加盖'));
        break;
      case 'draw':
        note(s, name(p) + '获得 ' + cardReward(s, p, 1).text);
        break;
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
          if (!p.id) cues.alert.text = message;
        } else note(s, name(p) + '所在格房屋拆除一层');
        break;
    }
  }
  delete s.magic;
  s.phase = 'end';
  return true;
}
