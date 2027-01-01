const query = new URL(import.meta.url).search;
const { board } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { saleCards } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
export const cardDefaults = { magicJail: false, sleepwalk: 0, pardon: false, ally: null, allyDays: 0, revenge: false };
export const allied = (p, q) => !!p?.allyDays && p.ally === q?.id;
export function disband(s, p) {
  if (!p.allyDays) return;
  const partner = s.players[p.ally];
  partner.ally = p.ally = null;
  partner.allyDays = p.allyDays = 0;
}
// Existing buildings do not occupy the road. Moving pawns may still meet on it.
export const openRoad = (s, id) =>
  !s.traps[id] && !s.spirits[id] && !s.roamers.some((r) => r.pos === id) &&
  !s.players.some((p) => !p.out && p.pos === id);
export const active = (s) => s.players[s.turn];
export const name = (p) => (p.id === 0 ? '你' : '电脑' + p.id);
export function note(s, text) {
  s.log.unshift(text);
  s.log.length = Math.min(30, s.log.length);
}
// 可重放的掷骰、抽卡与行情，读档不会重抽。
export function random(s, n) {
  s.seed = (Math.imul(s.seed, 1664525) + 1013904223) >>> 0;
  return Math.floor((s.seed * n) / 4294967296);
}
export function draw(s, p, count = 1) {
  for (let i = 0; i < count; i++) {
    if (p.hand.length < 8) p.hand.push(saleCards[random(s, saleCards.length)]);
    else note(s, name(p) + '手牌已满，无法领取');
  }
}

export function cardReward(s, p, count, points = 0) {
  const before = p.hand.length, balance = p.points;
  p.points += points;
  draw(s, p, count);
  const gained = p.hand.length - before, paid = p.points - balance;
  const rewards = [paid && paid + ' 点券', gained && gained + ' 张卡片'].filter(Boolean).join('和 ');
  return {
    text: rewards + (gained < count ? (rewards ? '，' : '') + '手牌已满无法领卡' : ''),
    pop: [paid && '+' + paid + ' 券', gained && '+' + gained + ' 卡', gained < count && '手满'].filter(Boolean).join(' '),
  };
}
export function detain(s, p, kind, days = 2, cues = null, magic = false) {
  if (kind === 'jail' && p.pardon && !magic) {
    p.pardon = false;
    const text = name(p) + '的免罪卡生效，免于入狱';
    note(s, text);
    if (cues) cues.alert = { actor: p.id, tag: '免罪卡', text, hostile: false, fx: true };
    return false;
  }
  if (kind === 'jail' && magic) p.magicJail = true;
  p[kind] = Math.max(p[kind], days);
  if (kind !== 'sleep') {
    p.pos = board(s).find((t) => t.kind === kind).id;
    p.prev = -1;
    p.reverse = false;
  }
  note(s, name(p) + { hospital: '住院', jail: '入狱', sleep: '休息' }[kind] + days + '天');
  return true;
}
export const owned = (s, p) => board(s).filter((t) => s.plots[t.id]?.owner === p.id);
