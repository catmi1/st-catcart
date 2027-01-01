const query = new URL(import.meta.url).search;
const { board, choices, tileLabel } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { vouchers } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { name, note, random, owned, detain, give, allied, openRoad } = await import(
  new URL(`./base.js${query}`, import.meta.url).href
);

const { rent } = await import(new URL(`./economy.js${query}`, import.meta.url).href);
export const hires = {
  thief: { site: 'jail', kind: '小偷', fee: vouchers.hire, effect: '偷走对手一半点券，沿途清除路障和地雷' },
  robber: { site: 'jail', kind: '强盗', fee: vouchers.hire, effect: '遇敌抢一张卡，停在银行则抢各对手一半存款' },
  thug: { site: 'hospital', kind: '流氓', fee: vouchers.hire, effect: '遇敌或经过对手地产收保护费，钱归流氓' },
  spy: { site: 'hospital', kind: '间谍', fee: vouchers.hire, effect: '经过对手地产，把该处过路费转给雇主' },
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
  const [card] = victim.hand.splice(random(s, victim.hand.length), 1);
  give(s, owner, card);
  return '，夺走「' + card + '」';
}

function extort(s, victim) {
  const fee = Math.min(victim.cash, 4000, Math.max(1, owned(s, victim).length) * 500);
  victim.cash -= fee;
  return '，收取保护费 ' + fee;
}

// True consumes this roamer. Check each crossed tile, including intermediate steps.
function encounter(s, r, p, cues) {
  if (r.sleep || r.jail || r.kind === '间谍' || p.pos !== r.pos || p.out || p.jail || p.hospital || !dangerous(s, r, p)) return false;
  const owner = s.players[r.owner];
  if (!owner) {
    detain(s, p, 'hospital', 2);
    report(s, cues, r, name(p) + '被野狗咬伤，住院 2 天，野狗跑走了', p);
    return true;
  }
  let text = name(owner) + '雇的' + r.kind + '遇到' + name(p);
  if (r.kind === '小偷') {
    const n = Math.floor(p.points / 2);
    p.points -= n;
    owner.points += n;
    text += '，偷走 ' + n + ' 点券';
  } else if (r.kind === '强盗') text += stealCard(s, r, owner, p);
  else text += extort(s, p);
  report(s, cues, r, text + '后离开', p);
  return true;
}

export function meetRoamers(s, p, cues) {
  if (s.roamers.some((r) => r.pos === p.pos))
    s.roamers = s.roamers.filter((r) => !encounter(s, r, p, cues));
  return !p.hospital;
}

function robBank(s, r, cues) {
  const rivals = s.players.filter((p) => !p.out && dangerous(s, r, p));
  let total = 0;
  for (const p of rivals) {
    const stolen = Math.floor(p.bank / 2);
    p.bank -= stolen;
    total += stolen;
  }
  const owner = s.players[r.owner];
  owner.bank += total;
  report(s, cues, r, name(owner) + '雇的强盗停在银行，抢走各对手一半存款，共 ' + total, rivals.find((p) => !p.id));
}

function visitPlot(s, r, tile, cues) {
  const lot = s.plots[tile.id];
  if (!lot || !['流氓', '间谍'].includes(r.kind)) return false;
  const victim = s.players[lot.owner];
  if (victim.out || !dangerous(s, r, victim)) return false;
  const owner = s.players[r.owner];
  let text = name(owner) + '雇的' + r.kind + '经过' + name(victim) + '的' + tileLabel(tile);
  if (r.kind === '流氓') text += extort(s, victim);
  else {
    const due = Math.min(victim.cash, rent(s, tile, null, null, true));
    if (!due) return false;
    victim.cash -= due;
    owner.cash += due;
    text += '，转交过路费 ' + due;
  }
  report(s, cues, r, text + '后离开', victim);
  return true;
}

function walk(s, r, steps, cues) {
  for (let i = 0; i < steps; i++) {
    const links = choices(s, r);
    delete r.reverse;
    r.prev = r.pos;
    r.pos = links[random(s, links.length)];
    const trap = s.traps[r.pos];
    if (trap && r.kind === '小偷') {
      delete s.traps[r.pos];
      report(s, cues, r, '小偷清除了' + trap);
    } else if (trap === '路障') {
      delete s.traps[r.pos];
      steps = i + 1;
    } else if (trap === '地雷' && i === steps - 1) {
      delete s.traps[r.pos];
      report(s, cues, r, r.kind + '踩中地雷，被炸离场');
      return false;
    }
    const tile = board(s)[r.pos];
    if (r.kind === '强盗' && tile.kind === 'bank' && i === steps - 1) {
      robBank(s, r, cues);
      return false;
    }
    if (r.kind === '小偷' && tile.kind === 'jail') {
      report(s, cues, r, '小偷回到监狱，保释结束');
      return false;
    }
    if (s.players.some((p) => encounter(s, r, p, cues)) || visitPlot(s, r, tile, cues)) return false;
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
  const empty = (id) => openRoad(s, id);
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
    if (r.jail) { r.jail--; return true; }
    if (r.sleep) { r.sleep--; return true; }
    if (r.stay) { r.stay = false; return true; }
    const steps = r.slow ? 1 : 1 + random(s, r.kind === '野狗' ? 2 : 3);
    if (r.slow) r.slow--;
    if (!walk(s, r, steps, cues)) return false;
    if (--r.ttl) return true;
    note(s, r.kind + '已离开地图');
    return false;
  });
}
