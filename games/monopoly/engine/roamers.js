const query = new URL(import.meta.url).search;
const { board, choices, tileLabel } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { vouchers } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { name, note, random, supply, detain, give, allied, openRoad } = await import(
  new URL(`./base.js${query}`, import.meta.url).href
);

const { companiesAt } = await import(new URL(`./market.js${query}`, import.meta.url).href);
const { stocks } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { index } = await import(new URL(`./economy.js${query}`, import.meta.url).href);
export const hires = {
  thief: { site: 'jail', kind: '小偷', fee: vouchers.hire, effect: '偷走对手一半点券，沿途收走陷阱、礼物盒和宝箱交给雇主，得手后继续走' },
  robber: { site: 'jail', kind: '强盗', fee: vouchers.hire, effect: '遇敌抢一张卡，经过或停在银行抢各对手 20% 存款' },
  thug: { site: 'hospital', kind: '流氓', fee: vouchers.hire, effect: '按落点与同街区该对手其他地价之和的 20% 乘物价收保护费，钱归流氓' },
  spy: { site: 'hospital', kind: '间谍', fee: vouchers.hire, effect: '遇企业格或对手股东，偷走其中最高一笔正盈余。经过对手地产也能偷上次实收费用' },
};
export const roamerLimit = 5;
export const available = (s, kind) => !s.roamers.some((r) => r.kind === kind);
export const driving = (p) => !p.sleepwalk && (p.engineer || p.dice > 1);
export const spyIncome = (lot, enterprise = null) => enterprise?.profit ?? lot.lastFee ?? 0;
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
  const hostile = victim?.id === 0 && !(r.kind === '恶犬' && driving(victim));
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

export function protectionFee(s, victim, tile) {
  const district = board(s).filter((t) => t.city === tile.city && t.id !== tile.id && s.plots[t.id]?.owner === victim.id);
  return Math.floor((tile.base + district.reduce((sum, t) => sum + t.base, 0)) * index(s) / 5);
}
function extort(s, victim, tile) {
  const fee = Math.min(victim.cash, protectionFee(s, victim, tile));
  victim.cash -= fee;
  return '，收取保护费 ' + fee;
}

function stealProfit(s, r, indices, cues, victim) {
  const i = indices.filter((i) => s.market[i].profit > 0).sort((a,b) => s.market[b].profit - s.market[a].profit)[0];
  if (i == null) return false;
  const amount = spyIncome(null, s.market[i]), owner = s.players[r.owner];
  s.market[i].profit = 0;
  owner.cash += amount;
  report(s, cues, r, name(owner) + '雇的间谍偷走' + stocks[i] + '盈余 ' + amount, victim);
  return true;
}

// True consumes this roamer. Check each crossed tile, including intermediate steps.
function encounter(s, r, p, cues) {
  if (r.sleep || r.jail || p.pos !== r.pos || p.out || p.jail || p.hospital || p.hotel || !dangerous(s, r, p)) return false;
  if (r.kind === '间谍') return stealProfit(s, r, p.shares.flatMap((n,i) => n ? [i] : []), cues, p);
  const owner = s.players[r.owner];
  if (!owner) {
    const hit = driving(p);
    if (!hit) detain(s, p, 'hospital', 3);
    report(s, cues, r, name(p) + (hit ? '开车撞飞了恶犬' : '被恶犬咬伤，住院 3 天'), p);
    return true;
  }
  let text = name(owner) + '雇的' + r.kind + '遇到' + name(p);
  if (r.kind === '小偷') {
    const n = Math.floor(p.points / 2);
    p.points -= n;
    owner.points += n;
    text += '，偷走 ' + n + ' 点券';
  } else if (r.kind === '强盗') text += stealCard(s, r, owner, p);
  else text += extort(s, p, board(s)[r.pos]);
  const stays = r.kind === '小偷';
  report(s, cues, r, text + (stays ? '，继续行动' : '后离开'), p);
  return !stays;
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
    const stolen = Math.floor(p.bank / 5);
    p.bank -= stolen;
    total += stolen;
  }
  const owner = s.players[r.owner];
  owner.bank += total;
  report(s, cues, r, name(owner) + '雇的强盗经过银行，抢走各对手 20% 存款，共 ' + total, rivals.find((p) => !p.id));
}

function visitPlot(s, r, tile, cues) {
  const lot = s.plots[tile.id];
  if (!lot || !['流氓', '间谍'].includes(r.kind)) return false;
  const victim = s.players[lot.owner];
  if (victim.out || !dangerous(s, r, victim)) return false;
  const owner = s.players[r.owner];
  let text = name(owner) + '雇的' + r.kind + '经过' + name(victim) + '的' + tileLabel(tile);
  if (r.kind === '流氓') text += extort(s, victim, tile);
  else {
    const due = Math.min(victim.cash + victim.bank, spyIncome(lot));
    if (!due) return false;
    const cash = Math.min(victim.cash, due);
    victim.cash -= cash;
    victim.bank -= due - cash;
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
    const tile = board(s)[r.pos];
    const dog = r.kind === '恶犬';
    for (const other of s.roamers) {
      if (other.pos !== r.pos || other.retired || dog === (other.kind === '恶犬')) continue;
      report(s, cues, r, '恶犬咬退了' + (dog ? other : r).kind);
      if (!dog) return false;
      other.retired = true;
    }
    if (r.kind === '小偷' && ['gift', 'chest'].includes(tile.kind) && !s.cleared[tile.id])
      report(s, cues, r, '小偷为雇主收取' + tileLabel(tile) + '，' + supply(s, s.players[r.owner], tile));
    const trap = s.traps[r.pos];
    if (trap && r.kind === '小偷') {
      delete s.traps[r.pos];
      report(s, cues, r, '小偷清除了' + trap + (give(s, s.players[r.owner], trap) ? '，已交给雇主' : '，雇主背包已满'));
    } else if (trap === '路障') {
      delete s.traps[r.pos];
      steps = i + 1;
    } else if (trap === '地雷' && i === steps - 1) {
      delete s.traps[r.pos];
      report(s, cues, r, r.kind + '踩中地雷，被炸离场');
      return false;
    }
    if (r.kind === '间谍' && stealProfit(s, r, companiesAt(s, tile), cues)) return false;
    if (r.kind === '强盗' && tile.kind === 'bank') {
      robBank(s, r, cues);
      return false;
    }
    if (s.players.some((p) => encounter(s, r, p, cues)) || visitPlot(s, r, tile, cues)) return false;
  }
  return true;
}

export function hire(s, p, key, cues) {
  const offer = hires[key];
  if (!offer || offer.site !== s.phase || p.points < offer.fee || !available(s, offer.kind)) return false;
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
  if (!available(s, '恶犬') || Object.values(s.spirits).includes('土地公') ||
      s.players.some((q) => q.god === '土地公' && !q.out)) return false;
  const tiles = board(s);
  const empty = (id) => openRoad(s, id);
  let options = p ? tiles[p.pos].links.filter(empty) : [];
  if (!options.length)
    options = tiles.filter((t) => t.kind === 'land' && !s.plots[t.id] && empty(t.id)).map((t) => t.id);
  if (!options.length) options = tiles.filter((t) => empty(t.id)).map((t) => t.id);
  if (!options.length) return;
  const pos = options[random(s, options.length)];
  s.roamers.push({ id: freeId(s), kind: '恶犬', pos, prev: -1, owner: -1, ttl: 10 });
  s.rotation[5] = '土地公';
  note(s, (p ? name(p) + '的土地公离开，' : '') + tileLabel(tiles[pos]) + '出现了恶犬');
}

export function moveRoamers(s, cues) {
  if (!s.roamers.length) return;
  s.roamers = s.roamers.filter((r) => {
    if (r.retired) return false;
    if (r.jail) { r.jail--; return true; }
    if (r.sleep) { r.sleep--; return true; }
    if (r.stay) { r.stay = false; return true; }
    const steps = r.slow ? 1 : 1 + random(s, r.kind === '恶犬' ? 2 : 3);
    if (r.slow) r.slow--;
    if (!walk(s, r, steps, cues)) return false;
    if (--r.ttl) return true;
    note(s, r.kind + '已离开地图');
    return false;
  }).filter((r) => !r.retired);
}
