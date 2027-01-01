const query = new URL(import.meta.url).search;
const { board, choices, tileLabel } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { cards } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { name, note, random, owned, detain, allied } = await import(
  new URL(`./base.js${query}`, import.meta.url).href
);

export const hires = {
  thief: { site: 'jail', kind: '小偷', fee: 60, effect: '偷一半点券，最低 15，或清路障' },
  robber: { site: 'jail', kind: '强盗', fee: 80, effect: '抢走 15% 现金和一张手牌' },
  thug: { site: 'hospital', kind: '流氓', fee: 70, effect: '每处地产收 500，最低 500，最高 4,000' },
  spy: { site: 'hospital', kind: '间谍', fee: 65, effect: '偷最贵的卡，让对手休息一回合' },
};
export const roamerLimit = 4;
export const dangerous = (s, r, p) =>
  r.owner === -1 || (r.owner !== p.id && !allied(p, s.players[r.owner]));
const freeId = (s) => {
  let id = 1;
  while (s.roamers.some((r) => r.id === id)) id++;
  return id;
};

function report(s, cues, r, text, victim) {
  note(s, text);
  if (!cues) return;
  const hostile = victim?.id === 0;
  if (!hostile && (cues.alert?.hostile || (cues.alert && r.owner !== 0 && !victim))) return;
  cues.alert = {
    actor: victim?.id ?? (r.owner < 0 ? s.turn : r.owner), tag: r.kind, text, hostile, fx: true,
    critical: hostile || r.owner === 0, focusTile: r.pos,
  };
  if (victim && cues.alert.critical) cues.encounter = cues.alert;
}

function stealCard(s, r, owner, victim) {
  if (!victim.hand.length) return '，对方没有手牌';
  const prices = victim.hand.map((card) => cards[card][1]);
  const i = r.kind === '间谍' ? prices.indexOf(Math.max(...prices)) : random(s, prices.length);
  const [card] = victim.hand.splice(i, 1);
  if (owner.hand.length < 8) {
    owner.hand.push(card);
    return '，夺走「' + card + '」';
  }
  owner.points += 10;
  return '，夺走「' + card + '」，手满折成 10 点券';
}

// True consumes this roamer. Check each crossed tile, including intermediate steps.
function encounter(s, r, p, cues) {
  if (p.pos !== r.pos || p.out || p.jail || p.hospital || !dangerous(s, r, p)) return false;
  const owner = s.players[r.owner];
  if (!owner) {
    detain(s, p, 'hospital', 2);
    report(s, cues, r, name(p) + '被野狗咬伤，住院 2 天，野狗跑走了', p);
    return true;
  }
  let text = name(owner) + '雇的' + r.kind + '遇到' + name(p);
  if (r.kind === '小偷') {
    const n = Math.min(p.points, Math.max(15, Math.floor(p.points / 2)));
    p.points -= n;
    owner.points += n;
    text += '，偷走 ' + n + ' 点券';
  } else if (r.kind === '间谍') {
    text += stealCard(s, r, owner, p) + '，让' + name(p) + '休息一回合';
    p.sleep = Math.max(p.sleep, 1);
  } else {
    const robbery = r.kind === '强盗';
    const n = robbery
      ? Math.floor((p.cash * 15) / 100)
      : Math.min(p.cash, 4000, Math.max(1, owned(s, p).length) * 500);
    p.cash -= n;
    owner.cash += n;
    text += robbery ? '，抢走 ' + n + ' 现金' + stealCard(s, r, owner, p) : '，收取保护费 ' + n;
  }
  report(s, cues, r, text + '后离开', p);
  return true;
}

export function meetRoamers(s, p, cues) {
  if (s.roamers.some((r) => r.pos === p.pos))
    s.roamers = s.roamers.filter((r) => !encounter(s, r, p, cues));
  return !p.hospital;
}

function walk(s, r, steps, cues) {
  for (let i = 0; i < steps; i++) {
    const links = choices(s, r);
    r.prev = r.pos;
    r.pos = links[random(s, links.length)];
    const trap = s.traps[r.pos];
    if (trap === '地雷' || (trap && r.kind === '小偷')) {
      delete s.traps[r.pos];
      report(s, cues, r, trap === '地雷' ? r.kind + '踩中地雷，被炸离场' : '小偷清除了路障后离开');
      return false;
    }
    if (r.kind === '小偷' && board(s)[r.pos].kind === 'jail') {
      report(s, cues, r, '小偷回到监狱，保释结束');
      return false;
    }
    if (s.players.some((p) => encounter(s, r, p, cues))) return false;
  }
  return true;
}

export function hire(s, p, key, cues) {
  const offer = hires[key];
  if (!offer || offer.site !== s.phase || p.points < offer.fee || s.roamers.length >= roamerLimit) return false;
  p.points -= offer.fee;
  const r = { id: freeId(s), kind: offer.kind, pos: p.pos, prev: -1, owner: p.id, ttl: 8 };
  note(s, name(p) + (s.phase === 'jail' ? '保释' : '雇佣') + r.kind + '，花费 ' + offer.fee + ' 点券');
  if (walk(s, r, 1, cues)) {
    s.roamers.push(r);
    report(s, cues, r, name(p) + '雇的' + r.kind + '出发，已到' + tileLabel(board(s)[r.pos]) + '，行动 8 天');
  }
  return true;
}

export function spawnDog(s, p = null) {
  const dogs = s.roamers.filter((r) => r.kind === '野狗').length;
  if (s.roamers.length >= roamerLimit || dogs >= (p ? 2 : 1)) return;
  const tiles = board(s);
  const empty = (id) => !s.traps[id] && !s.spirits[id] && !s.roamers.some((r) => r.pos === id) &&
    !s.players.some((q) => !q.out && q.pos === id);
  let options = p ? tiles[p.pos].links.filter(empty) : [];
  if (!options.length)
    options = tiles.filter((t) => t.kind === 'land' && !s.plots[t.id] && empty(t.id)).map((t) => t.id);
  if (!options.length) return;
  const pos = options[random(s, options.length)];
  s.roamers.push({ id: freeId(s), kind: '野狗', pos, prev: -1, owner: -1, ttl: 10 });
  note(s, (p ? name(p) + '的土地公离开，' : '') + tileLabel(tiles[pos]) + '出现了野狗');
}

export function moveRoamers(s, cues) {
  if (!s.roamers.length) return;
  s.roamers = s.roamers.filter((r) => {
    if (!walk(s, r, 1 + random(s, r.kind === '野狗' ? 2 : 3), cues)) return false;
    if (--r.ttl) return true;
    note(s, r.kind + '已离开地图');
    return false;
  });
}
