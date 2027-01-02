const query = new URL(import.meta.url).search;
const { board } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { cards, handCards, equipment, tools, vouchers } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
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
  (!['chest', 'gift'].includes(board(s)[id]?.kind) || s.cleared?.[id]) && !s.traps[id] && !s.spirits[id] && !s.roamers.some((r) => r.pos === id) &&
  !s.players.some((p) => !p.out && p.pos === id);
export const active = (s) => s.players[s.turn];
const seatNames = ['你', '橘宝', '抹茶', '芋泥'];
export const name = (p) => seatNames[p.id] || '橘宝';
export function note(s, text) {
  s.log.unshift(text);
  s.log.length = Math.min(30, s.log.length);
}
// 可重放的掷骰、抽卡与行情，读档不会重抽。
export function random(s, n) {
  s.seed = (Math.imul(s.seed, 1664525) + 1013904223) >>> 0;
  return Math.floor((s.seed * n) / 4294967296);
}
export const items = (p) => [...p.hand, ...equipment.filter((c) => p.tools?.[c])];
export const quantity = (p, c) => equipment.includes(c) ? p.tools?.[c] || 0 : p.hand.filter((x) => x === c).length;
export function remove(p, c) {
  if (equipment.includes(c) && p.tools?.[c]) {
    if (!--p.tools[c]) delete p.tools[c];
    if (p.discounts?.[c]) {
      const rem = p.tools?.[c] || 0;
      if (p.discounts[c] > rem) {
        if (rem) p.discounts[c] = rem;
        else delete p.discounts[c];
        if (!Object.keys(p.discounts).length) delete p.discounts;
      }
    }
  } else {
    const i = p.hand.indexOf(c);
    if (i < 0) return false;
    p.hand.splice(i, 1);
  }
  return true;
}
export function give(s, p, c) {
  if (equipment.includes(c)) {
    if (quantity(p, c) >= 9) return false;
    p.tools[c] = quantity(p, c) + 1;
  } else if (p.hand.length < 15) p.hand.push(c);
  else if (p.id) {
    p.hand.push(c);
    p.hand.splice(cheapest(p.hand), 1);
  } else (s.discards ??= []).push(c);
  return true;
}
// A second effect in the same command may consume a card before the discard prompt opens.
export function refillHand(s) {
  if (!s.discards) return;
  const hand = s.players[0].hand;
  while (hand.length < 15 && s.discards.length) hand.push(s.discards.shift());
  if (!s.discards.length) delete s.discards;
}
export const cheapest = (list) => list.reduce((best, c, i) => cards[c][1] < cards[list[best]][1] ? i : best, 0);
export function draw(s, p, count = 1) {
  const got = [];
  for (let i = 0; i < count; i++) {
    const c = handCards[random(s, handCards.length)];
    give(s, p, c);
    got.push(c);
  }
  return got;
}
export function cardReward(s, p, count, points = 0) {
  p.points += points;
  const got = draw(s, p, count);
  const cardText = !count ? '' : !p.id && got.length <= 2 ? got.map((c) => '「' + c + '」').join('、') : count + ' 张卡片';
  return {
    text: [points && points + ' 点券', cardText].filter(Boolean).join('和 '),
    pop: [points && '+' + points + ' 券', !count ? '' : !p.id && got.length === 1 ? '+' + got[0] : '+' + count + ' 卡'].filter(Boolean).join(' '),
  };
}

export function supply(s, p, tile) {
  if (s.cleared[tile.id]) return '已清空';
  if (tile.kind === 'points') return cardReward(s, p, 0, tile.points).text;
  if (tile.kind === 'card') return cardReward(s, p, 1).text;
  if (tile.kind === 'gift') {
    const pool = tools.filter((c) => quantity(p, c) < 9);
    if (!pool.length) return '道具已满';
    const item = pool[random(s, pool.length)];
    give(s, p, item);
    s.cleared[tile.id] = true;
    return item;
  }
  s.cleared[tile.id] = true;
  return cardReward(s, p, 0, vouchers.chest).text;
}

// Re-run a suspended command from its original seed. No half-applied payments,
// mutable callbacks or Immer proxies are stored in the save.
const decisions = new WeakMap();
export function answering(s, answers) {
  decisions.set(s, [...answers]);
}
export class Ask extends Error {
  constructor(reason, options, targets) {
    super(reason);
    this.question = { reason, options, targets };
  }
}
export function respond(s, p, reason, allowed) {
  const targets = s.players.filter((q) => q !== p && !q.out).map((q) => q.id);
  const options = allowed.filter((c) => p.hand.includes(c) && (c !== '嫁祸卡' || targets.length));
  if (!options.length || p.out || p.sleepwalk) return {};
  let answer;
  if (!p.id) {
    const queue = decisions.get(s);
    if (!queue) return {};
    if (!queue.length) throw new Ask(reason, options, targets);
    answer = queue.shift();
  } else {
    const rivals = targets.map((id) => s.players[id]).filter((q) => !allied(p, q));
    const richest = rivals.sort((a, b) => b.cash + b.bank - a.cash - a.bank)[0];
    answer = { card: options.find((c) => c !== '嫁祸卡' || richest), target: richest?.id };
  }
  const { card, target } = answer;
  if (!card || !options.includes(card) || (card === '嫁祸卡' && !targets.includes(target))) return {};
  remove(p, card);
  const other = card === '嫁祸卡' ? s.players[target] : null;
  if (other && allied(p, other)) disband(s, p);
  note(s, name(p) + '发动' + card + (other ? '，转给' + name(other) : ''));
  return { card, other };
}
export const restrictions = ['hospital', 'jail', 'hotel', 'sleep', 'sleepwalk'];
export const restrictionName = { hospital: '住院', jail: '入狱', hotel: '住宿', sleep: '冬眠', sleepwalk: '梦游' };
export function restrict(p, kind, days) {
  for (const key of restrictions) p[key] = key === kind ? days : 0;
  p.magicJail = false;
}
export function detain(s, p, kind, days = 2, cues = null, magic = false, resolved = false) {
  if (kind === 'jail' && p.pardon) {
    p.pardon = false;
    const text = name(p) + '的免罪卡生效，免于入狱';
    note(s, text);
    if (cues) cues.alert = { actor: p.id, tag: '免罪卡', text, hostile: false, fx: true };
    return false;
  }
  if (!resolved && (kind === 'jail' || magic)) {
    const { card, other } = respond(s, p, restrictionName[kind] + ' ' + days + ' 天', ['免罪卡', '嫁祸卡']);
    if (card === '免罪卡') return false;
    if (other) p = other;
  }
  let insured = false;
  if (kind === 'hospital' && p.insured) {
    insured = true;
    delete p.insured;
    p.bank += 2000;
    s.market[7].profit -= 2000;
    note(s, name(p) + '获住院险理赔 2000，已存入银行');
  }
  restrict(p, kind, Math.max(p[kind] || 0, days));
  if (kind === 'hospital' || kind === 'jail') {
    p.pos = board(s).find((t) => t.kind === kind).id;
    p.prev = -1;
    p.reverse = false;
  }
  const text = name(p) + restrictionName[kind] + ' ' + days + ' 天';
  note(s, text);
  if (cues && !cues.alert) {
    cues.alert = {
      actor: p.id,
      tag: restrictionName[kind],
      text: insured ? text + '（住院险赔付 2,000 已存银行）' : text,
      hostile: !p.id,
      fx: true,
      critical: !p.id,
      focusTile: p.pos,
    };
  }
  return true;
}
export const owned = (s, p) => board(s).filter((t) => s.plots[t.id]?.owner === p.id);
