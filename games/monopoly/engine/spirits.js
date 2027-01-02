const query = new URL(import.meta.url).search;
const { board } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { pairs, gods, badGod } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { name, note, openRoad, random, allied, respond, draw, remove, refillHand } = await import(new URL(`./base.js${query}`, import.meta.url).href);
const { index, pay } = await import(new URL(`./economy.js${query}`, import.meta.url).href);
const { spawnDog } = await import(new URL(`./roamers.js${query}`, import.meta.url).href);

const groupOf = (god) => pairs.findIndex((pair) => pair.includes(god));
const held = (s, pair) => s.players.some((p) => !p.out && pair.includes(p.god)) ||
  (pair.includes('恶犬') && s.roamers.some((r) => r.kind === '恶犬'));
function rotate(s, god) {
  const i = groupOf(god);
  if (i >= 0) (s.rotation ??= {})[i] = pairs[i].find((g) => g !== god);
}
export function spawn(s, opening = false) {
  const onRoad = Object.values(s.spirits);
  const free = pairs.filter((pair) => !held(s, pair) && !pair.some((g) => onRoad.includes(g)));
  if (!free.length) return;
  // Six positions plus four size draws preserve the original opening dice stream.
  const pair = opening ? free[0] : free[random(s, free.length)];
  const i = pairs.indexOf(pair);
  const god = s.rotation[i] || pair[opening && i >= 4 ? 0 : random(s, 2)];
  if (god === '恶犬') return spawnDog(s);
  const tiles = board(s).filter((t) => openRoad(s, t.id));
  if (!tiles.length) return;
  s.spirits[tiles[random(s, tiles.length)].id] = god;
  rotate(s, god);
}
export function summon(s, p, evil, cues, magic = false) {
  const choices = pairs.flatMap((pair, i) => {
    if (held(s, pair)) return [];
    const current = Object.values(s.spirits).find((g) => pair.includes(g)) || s.rotation[i];
    return pair.filter((g) => g !== '恶犬' && (!current || current === g) && badGod(g) === evil);
  });
  if (choices.length) possess(s, p, choices[random(s, choices.length)], cues, magic);
  else note(s, '神明都在忙，本次未能召来');
}
function loseCards(s, p, count) {
  while (count-- && p.hand.length) p.hand.splice(random(s, p.hand.length), 1);
  if (!p.id) refillHand(s);
}
export function deathToll(s, p, cues = null) {
  loseCards(s, p, 1);
  const tools = Object.keys(p.tools);
  if (tools.length) remove(p, tools[random(s, tools.length)]);
  const paid = pay(s, p, 3000 * index(s));
  const text = name(p) + '遭死神索取卡片和道具，另付 ' + paid;
  note(s, text);
  if (cues && !p.id) {
    cues.alert = { actor: 0, tag: '死神索取', text, hostile: true, fx: true };
  }
}
export function possess(s, p, god, cues = null, magic = false) {
  if (badGod(god)) {
    const reply = respond(s, p, god + '附身', magic ? ['免罪卡','嫁祸卡'] : ['嫁祸卡']);
    if (reply.card === '免罪卡') return;
    p = reply.other || p;
  }
  if (p.god) rotate(s, p.god);
  p.god = god;
  p.days = god === '死神' ? 13 : god ? 7 : 0;
  if (!god) return;
  const pair = pairs[groupOf(god)] || [god];
  for (const [id, value] of Object.entries(s.spirits)) if (pair.includes(value)) delete s.spirits[id];
  for (const q of s.players) if (p !== q && pair.includes(q.god)) { q.god = ''; q.days = 0; }
  if (god === '土地公') s.roamers = s.roamers.filter((r) => r.kind !== '恶犬');
  rotate(s, god);
  const amount = 3000 * index(s);
  switch (god) {
    case '大财神': p.cash += amount; break;
    case '大穷神': pay(s, p, amount); break;
    case '小财神':
    case '小穷神':
      for (const q of s.players) if (q !== p && !q.out && !allied(p, q)) {
        const [from, to] = god === '小财神' ? [q, p] : [p, q];
        const cash = Math.min(500, from.cash);
        from.cash -= cash;
        to.cash += cash;
      }
      break;
    case '大福神': draw(s, p, 2); break;
    case '小福神': draw(s, p); break;
    case '小衰神': loseCards(s, p, 1); break;
    case '大衰神': loseCards(s, p, Math.ceil(p.hand.length / 2)); break;
  }
  const text = p.out
    ? name(p) + '遇见' + god + '，余额不足破产'
    : name(p) + '遇见' + god + '，附身 ' + p.days + ' 天，' + gods[god];
  note(s, text);
  if (cues && !p.id) {
    cues.alert = { actor: p.id, tag: (badGod(god) ? '恶神 · ' : '善神 · ') + god,
      text, hostile: badGod(god), critical: true, fx: true };
    (cues.possessions ??= []).push(cues.alert);
  }
}
