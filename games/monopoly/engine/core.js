const query = new URL(import.meta.url).search;
const { produce } = await import(new URL(`../../../vendor/immer.mjs${query}`, import.meta.url).href);
const { maps, board, choices, here, isProperty, tileLabel, opening, fixedLevel, previous } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { research, vouchers, stocks, arcadeGames } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { active, name, note, random, draw, cardReward, detain, allied, disband, cardDefaults, give, remove, quantity, respond, answering, Ask } = await import(
  new URL(`./base.js${query}`, import.meta.url).href
);
const {
  cost,
  worth,
  pay,
  rent,
  collectRent, claim, release, renewLease, updatePrices, index,
  bankMode,
  levelOf,
  purchase,
  property,
  trade,
  openingMarket,
  openMarket,
  borrow,
  repay,
  settleLoans,
  resumeBidding,
  bid,
  newLottery,
  buyTicket,
  midMonth,
} = await import(new URL(`./economy.js${query}`, import.meta.url).href);
const { restock, enterShop, checkout } = await import(new URL(`./shop.js${query}`, import.meta.url).href);
const { exchange, partners } = await import(new URL(`./exchange.js${query}`, import.meta.url).href);
const { useCard, event, pass, spawn, possess, damage, improve } = await import(
  new URL(`./effects.js${query}`, import.meta.url).href
);

const { pickCondition, cast, resolveFates } = await import(new URL(`./magic.js${query}`, import.meta.url).href);
const { hire, moveRoamers, spawnDog } = await import(
  new URL(`./roamers.js${query}`, import.meta.url).href
);

export const capitals = [10000, 30000, 50000, 100000, 200000, 300000];
export const starterKit = ['机器娃娃', '路障', '地雷', '定时炸弹', '遥控骰子', '机器工人'];
export const defaults = {
  map: 'taiwan', count: 4, role: 0, mode: 'knockout', limit: 90, capital: 200000, multiplier: 2,
  lease: 0, vehicle: 'foot',
};
export function newGame(config = {}, seed = Date.now()) {
  const { map, count, role, mode, limit, capital, multiplier, lease, vehicle } = { ...defaults, ...config };
  const tiles = board({ map });
  const starts = maps[map].starts || [maps[map].start];
  const players = Array.from({ length: count }, (_, id) => {
    const pos = starts[id % starts.length];
    return {
      id,
      role: (role + id) % 4,
      pos,
      prev: previous(tiles[pos]),
      reverse: false,
      cash: capital / 2,
      bank: capital / 2,
      loanDebt: 0,
      loanDue: 0,
      stay: false,
      points: vouchers.opening,
      out: false,
      shares: stocks.map(() => 0),
      basis: stocks.map(() => 0),
      hand: [], tools: Object.fromEntries(starterKit.map((c) => [c, 1])),
      dice: { foot: 1, bike: 2, car: 3 }[vehicle],
      ride: vehicle === 'foot' ? 0 : 1, engineer: 0,
      control: 0,
      slow: 0,
      free: false,
      god: '',
      days: 0,
      hospital: 0,
      jail: 0,
      sleep: 0,
      ...cardDefaults,
      bombs: [],
    };
  });
  const state = {
    v: 1,
    map,
    mode,
    limit,
    target: capital * multiplier,
    capital, priceIndex: 1, vacant: {},
    lease,
    vehicle,
    roamers: [],
    players,
    day: 1,
    turn: 0,
    left: 0,
    used: false,
    phase: 'ready',
    seed: seed >>> 0,
    market: openingMarket(seed),
    lottery: newLottery(),
    arcade: null,
    auction: null,
    drive: 0,
    driveDice: 0,
    plots: {},
    spirits: {},
    traps: {}, stock: restock(), cleared: {}, districts: {},
    log: [opening],
    peak: capital,
    winner: -1,
  };
  for (let i = 0; i < 5; i++) spawn(state);
  return state;
}
export const fare = (s, t) => index(s) * (t.kind === 'airport' ? 800 : s.map === 'taiwan' ? 0 : 300);
export const ranking = (s) => s.players.slice().sort((a, b) => worth(s, b) - worth(s, a) || a.id - b.id);
function result(s, timeout = false) {
  s.peak = Math.max(s.peak, worth(s, s.players[0]));
  const alive = s.players.filter((p) => !p.out);
  if (
    !timeout &&
    !s.players[0].out &&
    alive.length > 1 &&
    !(s.mode === 'goal' && alive.some((p) => worth(s, p) >= s.target))
  )
    return false;
  s.winner = (ranking(s).find((p) => !p.out) || ranking(s)[0]).id;
  s.arcade = null;
  delete s.magic;
  s.phase = 'over';
  s.left = 0;
  return true;
}
function dawn(s, cues) {
  if (s.day % 30 === 0) {
    s.stock = restock();
    s.cleared = {};
    for (const p of s.players)
      if (!p.out) {
        if (!p.loanDebt) p.bank += Math.floor(p.bank / 10);
        p.points += vouchers.month;
        draw(s, p);
      }
    note(s, `月结到账 · 无贷款者存款利息一成，送 ${vouchers.month} 点券和一张卡，满 15 张需弃一张`);
  }
  updatePrices(s);
  if (s.mode === 'time' && s.day >= s.limit) {
    result(s, true);
    return;
  }
  s.day++;
  openMarket(s);
  if (s.day % 30 === 15) midMonth(s, cues);
  spawn(s);
  for (const [id, lot] of Object.entries(s.plots)) {
    if (s.lease && lot.expires <= s.day) {
      const text = name(s.players[lot.owner]) + '的' + tileLabel(board(s)[id]) + '土地到期，保留建筑待售';
      release(s, id);
      note(s, text);
      if (!lot.owner && !cues.alert)
        cues.alert = { actor: 0, tag: '土地到期', text, hostile: true, focusTile: Number(id) };
      continue;
    }
    if (lot.closed) lot.closed--;
  }
  for (const id of Object.keys(s.districts)) {
    s.districts[id] -= Math.sign(s.districts[id]);
    if (!s.districts[id]) delete s.districts[id];
  }
  const departing = [];
  for (const p of s.players)
    if (!p.out) {
      if (p.allyDays && p.id < p.ally) {
        if (p.allyDays === 1) disband(s, p);
        else s.players[p.ally].allyDays = --p.allyDays;
      }
      if (p.god === '小福神') p.points += 10;
      if (p.days && !--p.days) {
        if (p.god === '土地公') departing.push(p);
        possess(s, p, '');
      }
    }
  moveRoamers(s, cues);
  for (const p of departing) spawnDog(s, p);
  if (s.day % 10 === 0) spawnDog(s);
  settleLoans(s);
}
function beginTurn(s, newSeat = false) {
  if (newSeat) {
    const p = active(s);
    for (const lot of Object.values(s.plots)) {
      if (!lot.project || lot.owner !== p.id || --lot.project.remaining) continue;
      const { card } = lot.project;
      delete lot.project;
      const full = !give(s, p, card);
      note(s, name(p) + '研发完成「' + card + '」' + (full ? '，该道具已满 9 件' : '，已入包'));
    }
  }
  const p = active(s);
  s.phase = p.hospital || p.sleep || p.magicJail ? 'skip' : p.jail ? 'bail' : p.stay ? 'stay' : 'ready';
}
function next(s, cues) {
  s.left = s.drive = s.driveDice = 0;
  s.used = false;
  do {
    s.turn = (s.turn + 1) % s.players.length;
    if (!s.turn) {
      dawn(s, cues);
      if (s.auction || s.phase === 'over' || result(s)) return;
    }
  } while (active(s).out);
  beginTurn(s, true);
}
function visit(s, p, t, lot, cues) {
  const owner = s.players[lot.owner];
  if (allied(p, owner) || p.god === '大财神' || !rent(s, t)) {
    note(s, name(p) + (allied(p, owner) ? '与' + name(owner) + '结盟，' : '') + '免交租金');
    return;
  }
  const hotel = lot.type === 'hotel', mall = lot.type === 'mall', gas = lot.type === 'gas';
  const count = hotel ? 4 : mall ? 6 : 0;
  const spin = count ? random(s, count) + 1 : 1;
  const amount = rent(s, t, p, null, false, spin);
  const reply = amount && (amount >= 2000 * index(s) || amount > p.cash + p.bank)
    ? respond(s, p, '向' + name(owner) + '支付过路费 ' + amount, ['免费卡', '嫁祸卡']) : {};
  const payer = reply.other || p;
  const paid = amount && reply.card !== '免费卡' ? collectRent(s, t, payer, amount) : 0;
  if (!amount) p.free = false;
  if (hotel && !p.out) detain(s, p, 'sleep', spin);
  const tag = hotel ? '旅馆' : mall ? '购物中心' : gas ? '加油站' : !amount ? '免租' : p.id ? '收租' : '交租';
  const activity = hotel ? (p.out ? '住宿计费 ' : '入住 ') + spin + ' 天，住宿费 ' :
    mall ? '消费 ' + spin + ' 倍，支付 ' : gas ? '支付油费 ' : '交租 ';
  const text = name(payer) + '向' + name(owner) + (amount && reply.card !== '免费卡' ? activity + paid : '出示免费卡，' + activity + '0') +
    (payer.out ? '，余额不足破产' : '');
  note(s, text);
  if (cues && (!p.id || !owner.id || count)) {
    if (paid) cues.pop = { tile: t.id, text: p.id ? '收费 ' + paid : '-' + paid, tone: p.id ? 'good' : 'bad' };
    cues.alert = { actor: p.id, tag, text, hostile: !p.id && !!(amount || hotel), fx: !!count,
      ...(count ? { wheel: { count, spin }, critical: !p.id || !owner.id } : {}) };
  }
}
function land(s, cues = null) {
  const p = active(s),
    t = here(s),
    lot = s.plots[t.id];
  s.phase = 'end';
  if (isProperty(t)) {
    if (p.engineer && !p.sleepwalk && lot && lot.owner !== p.id && damage(lot, lot.type === 'park')) {
      if (allied(p, s.players[lot.owner])) disband(s, p);
      note(s, '工程车拆掉了' + tileLabel(t) + '一层建筑');
    }
    if (p.sleepwalk && (!lot || lot.owner === p.id)) return;
    if (!p.sleepwalk && p.god === '土地公') {
      if (!lot && !t.plaza) {
        claim(s, p, t);
        note(s, '土地公显灵，帮' + name(p) + '免费收下了' + t.landmark + '空地');
        if (cues && p.id === 0) cues.pop = { tile: t.id, text: '土地公收地', tone: 'good' };
        return;
      }
      if (lot && lot.owner !== p.id && !lot.loan) {
        delete lot.project;
        lot.owner = p.id;
        renewLease(s, lot);
        note(s, '土地公显灵，帮' + name(p) + '免费占领了' + t.landmark);
        if (cues && (p.id === 0 || lot.owner === 0)) cues.pop = { tile: t.id, text: '土地公占领', tone: 'good' };
        return;
      }
    }
    if (!lot || lot.owner === p.id) {
      if (lot && lot.owner === p.id && !lot.loan && !lot.closed) {
        if (p.god === '大福神' && improve(s, lot)) {
          if (random(s, 3) === 0) draw(s, p);
          note(s, '大福神显灵，帮' + name(p) + '免费加盖了' + t.landmark);
          if (cues && p.id === 0) cues.pop = { tile: t.id, text: '福神加盖', tone: 'good' };
          return;
        }
        if (p.god === '小福神' && !lot.level && improve(s, lot)) {
          note(s, '小福神显灵，帮' + name(p) + '免费建起平房');
          if (cues && p.id === 0) cues.pop = { tile: t.id, text: '福神建房', tone: 'good' };
          return;
        }
      }
      if (!lot || (!lot.loan && !lot.closed)) {
        if (!lot || lot.type === 'lab' || (!lot.chain && !fixedLevel(lot.type) && levelOf(lot) < 5)) s.phase = 'offer';
      }
    } else visit(s, p, t, lot, cues);
    return;
  }
  switch (t.kind) {
    case 'magic':
      s.magic = pickCondition(s);
      s.phase = 'magic';
      break;
    case 'shop':
      enterShop(s);
      s.phase = 'shop';
      break;
    case 'bank':
      s.phase = t.kind;
      break;
    case 'port':
    case 'airport':
      s.phase = 'travel';
      break;
    case 'arcade': {
      if (p.id) awardArcade(s, p, 20 + random(s, 31), cues);
      else {
        const games = Object.keys(arcadeGames);
        s.arcade = { game: games[random(s, games.length)], seed: s.seed };
        s.phase = 'arcade';
      }
      break;
    }
    case 'chest': {
      if (s.cleared[t.id]) { note(s, '宝箱已清空'); break; }
      const reward = cardReward(s, p, 1, vouchers.chest);
      note(s, name(p) + '开宝箱，获得 ' + reward.text);
      if (cues) cues.pop = { tile: t.id, text: reward.pop, tone: 'good' };
      break;
    }
    case 'jail':
    case 'hospital':
      s.phase = t.kind;
      break;
    default:
      event(s, p, t.kind, cues);
  }
}
function arrive(s, cues = null, walking = true) {
  const t = here(s),
    p = active(s);
  if (!pass(s, p, t, cues, walking)) {
    s.left = 0;
    s.phase = 'end';
    return;
  }
  if (!s.left) {
    land(s, cues);
    return;
  }
  if (t.kind === 'bank') s.phase = 'bank';
  else if (t.travel.length) s.phase = 'travel';
  else s.phase = 'move';
}
function arriveWithoutRoll(s, cues) {
  s.left = s.drive = s.driveDice = 0;
  arrive(s, cues, false);
}
export const maxDice = (p) => p.engineer || p.sleepwalk || p.slow || p.control ? 1 : p.dice;
function roll(s, p, count = maxDice(p)) {
  const dice = Array.from({ length: count }, () => random(s, 6) + 1);
  s.left = p.slow ? 1 : p.control || dice.reduce((a, b) => a + b);
  s.drive = !p.engineer && !p.sleepwalk && p.dice > 1 ? s.left : 0;
  s.driveDice = s.drive ? p.dice : 0;
  const faces = p.control || p.slow ? [s.left] : dice;
  note(s, name(p) + '掷出 ' + faces.join(' + ') + '，出发');
  p.control = 0;
  if (p.slow) p.slow--;
  s.phase = 'move';
  return faces;
}
function awardArcade(s, p, points, cues) {
  p.points += points;
  note(s, name(p) + (points ? '在游乐厅赢得 ' + points + ' 点券' : '离开了游乐厅'));
  if (points && cues) cues.pop = { tile: p.pos, text: '+' + points + ' 点券', tone: 'good' };
  s.arcade = null;
  s.phase = 'end';
}

// Both the human scheduler and AI follow this blind route, without evaluating rivals or retaining cash.
export function sleepwalkAction(s) {
  const p = active(s);
  if (!p.sleepwalk || s.auction || ['arcade', 'over'].includes(s.phase)) return null;
  switch (s.phase) {
    case 'ready':
      return { type: 'roll' };
    case 'move':
      return { type: 'step', id: choices(s)[0] };
    case 'offer': return { type: 'done' };
    case 'stay':
    case 'skip':
    case 'end':
      return { type: 'next' };
    default:
      return { type: 'done' };
  }
}
function afterBid(s, bankruptcy, cues, cardAuction) {
  if (s.auction) return;
  if (cardAuction) { s.phase = 'ready'; return; }
  if (bankruptcy) {
    s.phase = 'end';
    if (s.pendingFates) resolveFates(s, s.pendingFates, cues);
  } else beginTurn(s, true);
}
export function resumeAuction(s) {
  const bankruptcy = !s.auction.dawn && s.players[s.auction.lot.owner].out;
  const cardAuction = s.auction.caster != null;
  resumeBidding(s);
  afterBid(s, bankruptcy, {}, cardAuction);
  if (s.auction) s.phase = 'auction';
  else result(s);
}
function apply(s, c, cues) {
  const p = active(s),
    t = here(s);
  if (s.phase === 'over') return false;
  if (s.phase === 'auction') {
    const bankruptcy = !s.auction.dawn && s.players[s.auction.lot.owner].out;
    const cardAuction = s.auction.caster != null;
    if (c.type !== 'bid' || !bid(s, c.n)) return false;
    afterBid(s, bankruptcy, cues, cardAuction);
    return true;
  }
  if (s.phase === 'arcade') {
    if (c.type !== 'arcade' || !Number.isSafeInteger(c.points) || c.points < 0 || c.points > 90) return false;
    awardArcade(s, p, c.points, cues);
    return true;
  }
  const automatic = sleepwalkAction(s);
  if (automatic) {
    if (automatic.type !== c.type) return false;
    c = automatic;
  }
  if (s.phase === 'bank' && bankMode(s) === 'passBank' && !['bank', 'done'].includes(c.type)) return false;
  if (c.type === 'exchange') return exchange(s, c);
  if (c.type === 'decline' && s.offerDay !== s.day && partners(s).length) {
    s.offerDay = s.day;
    return true;
  }
  if (c.type === 'ticket' && s.phase !== 'magic' && !p.out && !['skip', 'stay', 'end', 'bail'].includes(s.phase))
    return buyTicket(s, p, c.n);
  if (c.type === 'trade' && ['ready', 'offer', 'bank'].includes(s.phase)) return trade(s, p, c.i, c.buy, c.n);
  if (c.type === 'property' && ['ready', 'offer', 'bank'].includes(s.phase))
    return property(s, p, c.id, c.action);
  if (
    c.type === 'done' &&
    ['bank', 'travel', 'offer', 'shop', 'magic', 'jail', 'hospital', 'bail'].includes(s.phase)
  ) {
    if (s.phase === 'magic') delete s.magic;
    if (s.phase === 'shop') delete s.shelf;
    if (s.phase === 'bail') s.phase = 'skip';
    else s.phase = s.left ? 'move' : 'end';
    return true;
  }
  switch (s.phase) {
    case 'ready':
      if (c.type === 'roll') {
        if (c.dice !== undefined && (!Number.isInteger(c.dice) || c.dice < 1 || c.dice > maxDice(p))) return false;
        cues.faces = roll(s, p, c.dice);
      }
      else if (c.type === 'card' && useCard(s, c, cues)) {
        if (c.card === '遥控骰子') cues.faces = roll(s, p);
        if (s.phase === 'arrive') arriveWithoutRoll(s, cues);
      } else return false;
      break;
    case 'move': {
      const options = choices(s);
      const id = c.id ?? (options.length === 1 ? options[0] : null);
      if (c.type !== 'step' || !options.includes(id)) return false;
      cues.to = id;
      p.prev = p.pos;
      p.pos = id;
      p.reverse = false;
      s.left--;
      const destination = here(s);
      if (!s.left || s.traps[id] || destination.kind === 'bank' || destination.travel.length)
        note(s, name(p) + '到达 · ' + tileLabel(destination));
      arrive(s, cues);
      break;
    }
    case 'bank': {
      if (c.type === 'borrow') return borrow(s, p, c.n);
      if (c.type === 'repay') return repay(s, p, c.n);
      if (c.type !== 'bank' || !Number.isSafeInteger(c.n) || !c.n || c.n > p.cash || -c.n > p.bank ||
          !Number.isSafeInteger(p.cash - c.n) || !Number.isSafeInteger(p.bank + c.n))
        return false;
      p.cash -= c.n;
      p.bank += c.n;
      break;
    }
    case 'offer': {
      if (c.type === 'research') {
        const lab = s.plots[t.id];
        if (lab?.owner !== p.id || lab.type !== 'lab' || lab.loan || lab.closed ||
            !research.slice(0, lab.level).includes(c.card)) return false;
        lab.project = { card: c.card, remaining: 5 };
        note(s, name(p) + '开始研发「' + c.card + '」，还需 5 个自身回合');
        s.phase = 'end';
        return true;
      }
      const before = p.cash;
      if (c.type !== 'buy' || !purchase(s, p, t, { building: c.building })) return false;
      const spent = before - p.cash;
      const lot = s.plots[t.id];
      const tag = lot.level ? '升至 Lv.' + lot.level : '购地';
      cues.pop = { tile: t.id, text: `${tag} -${spent}`, tone: 'gold' };
      s.phase = 'end';
      break;
    }
    case 'travel': {
      const fee = fare(s, t);
      if (c.type !== 'travel' || !t.travel.includes(c.id) || p.cash < fee) return false;
      p.cash -= fee;
      cues.to = c.id;
      p.pos = c.id;
      p.prev = -1;
      p.reverse = false;
      note(s, name(p) + '抵达' + tileLabel(here(s)) + '，交通费 ' + fee);
      if (!pass(s, p, here(s), cues, false)) s.left = 0;
      s.phase = s.left ? 'move' : 'end';
      break;
    }
    case 'magic':
      return c.type === 'spell' && cast(s, c.spell, cues);
    case 'jail':
    case 'hospital': {
      if (c.type !== 'facility') return false;
      if (c.kind === 'release') {
        const q = s.players[c.target];
        if (!Number.isInteger(c.target) || !q || q.id === p.id || q.out || !q[s.phase] || p.points < vouchers.release)
          return false;
        p.points -= vouchers.release;
        q[s.phase] = 0;
        if (s.phase === 'jail') q.magicJail = false;
        note(s, name(p) + '花 ' + vouchers.release + ' 点券帮' + name(q) + (s.phase === 'jail' ? '出狱' : '出院'));
      } else if (!hire(s, p, c.kind, cues)) return false;
      s.phase = 'end';
      break;
    }
    case 'shop': return checkout(s, p, c);
    case 'bail':
      if (p.magicJail) return false;
      if (c.type !== 'bail' || p.cash < 1200 * index(s)) return false;
      p.cash -= 1200 * index(s);
      p.jail = 0;
      beginTurn(s);
      break;
    case 'stay':
      if (c.type !== 'next') return false;
      p.stay = false;
      arriveWithoutRoll(s, cues);
      break;
    case 'skip': {
      if (c.type !== 'next') return false;
      const reason = p.hospital
        ? `住院休养中（余 ${p.hospital} 天）`
        : p.sleep
          ? `休息中（余 ${p.sleep} 天）`
          : p.jail
            ? `服刑中（余 ${p.jail} 天）`
            : '暂停一回合';
      const text = name(p) + reason + '，本回合跳过';
      note(s, text);
      if (p.id === 0)
        cues.alert = { actor: 0, tag: p.hospital ? '住院' : p.jail ? '服刑' : '休息', text, hostile: true };
      for (const key of ['sleep', 'hospital', 'jail']) if (p[key]) p[key]--;
      if (!p.jail) p.magicJail = false;
      s.phase = 'end';
      break;
    }
    case 'end':
      if (c.type !== 'next') return false;
      if (p.sleepwalk) p.sleepwalk--;
      if (p.engineer) p.engineer--;
      next(s, cues);
      break;
    default:
      return false;
  }
  return true;
}
// Presentation cues are derived in the same transition as the save, never replayed into it.
const rejected = Symbol('invalid command');
export function transition(s, c) {
  if (s.discards?.length) {
    const p = s.players[0];
    if (c.type !== 'discard' || !Number.isInteger(c.index) || c.index < 0 || c.index > p.hand.length) return { game: s };
    return { game: produce(s, (d) => {
      const hand = d.players[0].hand;
      hand.push(d.discards.shift());
      note(d, '你弃掉了' + hand.splice(c.index, 1)[0]);
      if (!d.discards.length) delete d.discards;
    }) };
  }
  const { pending, ...base } = s;
  if (!pending) return resolve(s, c, []);
  if (c.type !== 'respond' || (c.card && !pending.options.includes(c.card)) ||
      (c.card === '嫁祸卡' && !pending.targets.includes(c.target))) return { game: s };
  const answer = c.card === '嫁祸卡' ? { card: c.card, target: c.target } : { card: c.card || '' };
  return resolve(base, pending.command, [...pending.answers, answer]);
}
function resolve(s, c, answers) {
  const cues = {};
  if (c.type === 'card' && c.card === '时光机') {
    if (s.phase !== 'ready' || active(s).sleepwalk || !quantity(active(s), c.card) || !s.previous)
      return { game: s };
    const game = produce(s.previous, (draft) => {
      if (!remove(draft.players[s.turn], c.card)) {
        // A just-delivered prototype was still in the lab at the checkpoint.
        // Consume that order too so replaying the same turn cannot mint it again.
        const lab = Object.values(draft.plots).find((lot) => lot.owner === s.turn &&
          lot.project?.card === c.card && lot.project.remaining === 1);
        if (lab) delete lab.project;
      }
      draft.peak = Math.max(draft.peak, s.peak);
      note(draft, name(active(s)) + '使用时光机，回到上一回合开始');
    });
    return { game };
  }
  let game;
  try {
    game = produce(s, (draft) => {
    answering(draft, answers);
    if (!apply(draft, c, cues)) throw rejected;
    // Keep two flat checkpoints while a turn is in progress. Neither contains history.
    if (draft.turn !== s.turn || draft.day !== s.day) {
      if (s.turnStart) draft.previous = s.turnStart;
      else delete draft.previous;
      delete draft.turnStart;
    } else if (!s.turnStart && ['ready', 'skip', 'bail', 'stay'].includes(s.phase)) {
      const { previous, ...start } = s;
      draft.turnStart = Object.isFrozen(s) ? start : structuredClone(start);
    }
    if (draft.auction) {
      draft.phase = 'auction';
      draft.left = 0;
    } else if (draft.phase !== 'over') result(draft);
    if (draft.phase === 'over') delete draft.discards;
    });
  } catch (error) {
    if (error === rejected) return { game: s };
    if (!(error instanceof Ask)) throw error;
    const command = Object.fromEntries(Object.entries(c).filter(([, value]) => value !== undefined));
    return { game: { ...s, pending: { ...error.question, command, answers } } };
  }
  // One step can both trigger an encounter and collect rent or attach a spirit.
  const { encounter, ...feedback } = cues;
  if (encounter && encounter !== feedback.alert) {
    feedback.alert = {
      ...feedback.alert,
      text: encounter.text + '。' + feedback.alert.text,
      hostile: encounter.hostile || feedback.alert.hostile,
      critical: true,
    };
  }
  return { game, ...feedback };
}
export function dispatch(s, c) {
  return transition(s, c).game;
}
