const query = new URL(import.meta.url).search;
const { board } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { deck, roles } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
export const active = (s) => s.players[s.turn];
export const name = (p) => (p.id === 0 ? '你' : roles[p.role][0]);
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
    if (p.hand.length < 8) p.hand.push(deck[random(s, deck.length)]);
    else p.points += 10;
  }
}
export function detain(s, p, kind, days = 2) {
  p[kind] = Math.max(p[kind], days);
  if (kind !== 'sleep') {
    p.pos = board(s).find((t) => t.kind === kind).id;
    p.prev = -1;
    p.reverse = false;
  }
  note(s, name(p) + { hospital: '住院', jail: '入狱', sleep: '休息' }[kind] + days + '天');
}
export const owned = (s, p) => board(s).filter((t) => s.plots[t.id]?.owner === p.id);
