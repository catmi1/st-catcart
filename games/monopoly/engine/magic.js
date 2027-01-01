const query = new URL(import.meta.url).search;
const { spells } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { name, note, random, owned, detain, cardReward } = await import(new URL(`./base.js${query}`, import.meta.url).href);
const { worth } = await import(new URL(`./economy.js${query}`, import.meta.url).href);
const { event, damage } = await import(new URL(`./effects.js${query}`, import.meta.url).href);

const leaders = (score) => (s, players) => {
  const scores = players.map((p) => score(s, p));
  const best = Math.max(...scores);
  return players.filter((_, i) => scores[i] === best);
};
const vehicle = (dice) => (s, players) => players.filter((p) =>
  (p.id === s.turn && s.driveDice ? s.driveDice : p.dice) === dice);
const groups = {
  所有人: (_, players) => players,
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
export const targets = (s, condition = s.magic ?? '所有人') =>
  groups[condition](s, s.players.filter((p) => !p.out));
export function pickCondition(s) {
  const valid = conditions.filter((key) => targets(s, key).length);
  return valid[random(s, valid.length)];
}

// Each target gets at most three events. Suspend at an auction before resolving the next seat.
export function resolveFates(s, seats, cues) {
  delete s.pendingFates;
  for (const [i, id] of seats.entries()) {
    // A sole survivor wins immediately and cannot bid on their own bankruptcy.
    if (!s.players.some((p) => !p.out && p.id !== id)) return;
    const p = s.players[id];
    for (let n = 0; n < 3 && !p.out; n++) event(s, p, 'fate', cues, true);
    if (s.auction) {
      if (i + 1 < seats.length) s.pendingFates = seats.slice(i + 1);
      return;
    }
  }
}

export function cast(s, spell, cues) {
  if (!Object.hasOwn(spells, spell)) return false;
  const group = targets(s);
  const text = '魔法屋 · ' + group.map(name).join('、') + '：' + spells[spell];
  note(s, text);
  cues.alert = { tag: '魔法屋', actor: s.turn, text, fx: true,
    hostile: spell !== 'draw' && group.some((p) => !p.id) };
  if (spell === 'fate') resolveFates(s, group.map((p) => p.id), cues);
  else for (const p of group) {
    switch (spell) {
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
