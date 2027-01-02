const query = new URL(import.meta.url).search;
const { produce } = await import(new URL(`../../../vendor/immer.mjs${query}`, import.meta.url).href);
const { maps, board, choices, here, isProperty, tileLabel, opening, fixedLevel, previous } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { research, vouchers, stocks, unlucky } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { active, name, note, owned, random, draw, supply, detain, restrictions, restrictionName, allied, disband, cardDefaults, give, remove, quantity, respond, answering, Ask, refillHand } = await import(
  new URL(`./base.js${query}`, import.meta.url).href
);
const {
  calendar, chairman, expand, cost,
  equity,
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
const { firm, service, leads, insure } = await import(new URL(`./market.js${query}`, import.meta.url).href);
const { restock, enterShop, checkout } = await import(new URL(`./shop.js${query}`, import.meta.url).href);
const { exchange, partners } = await import(new URL(`./exchange.js${query}`, import.meta.url).href);
const { useCard, event, pass, spawn, possess, damage, exitFacility } = await import(
  new URL(`./effects.js${query}`, import.meta.url).href
);

const { play } = await import(new URL(`./arcade.js${query}`, import.meta.url).href);
const { pickCondition, cast, resolveFates, flushFateReport, auctionTiles } = await import(new URL(`./magic.js${query}`, import.meta.url).href);
const { deathToll } = await import(new URL(`./spirits.js${query}`, import.meta.url).href);
const { hire, moveRoamers } = await import(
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
      prev: tiles[pos].links.length > 2 ? -1 : previous(tiles[pos]),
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
      sleep: 0, hotel: 0,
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
    spirits: {}, rotation: {},
    traps: {}, stock: restock(), cleared: {}, districts: {},
    log: [opening],
    peak: capital,
    winner: -1,
  };
  for (let i = 0; i < 6; i++) spawn(state, true);
  return state;
}
export const fare = (s, t) => active(s).god === '大财神' || leads(s, active(s), firm[t.kind]) ? 0 : index(s) * (t.kind === 'airport' ? 800 : s.map === 'taiwan' ? 0 : 300);
export const ranking = (s) =>
  s.players.slice().sort((a, b) => Number(a.out) - Number(b.out) || worth(s, b) - worth(s, a) || a.id - b.id);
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
  delete s.shelf;
  delete s.pendingLand;
  delete s.pendingFates;
  delete s.fateDraws;
  delete s.fateLog;
  delete s.pendingTiles;
  delete s.sales;
  s.phase = 'over';
  s.left = 0;
  return true;
}
function dawn(s, cues) {
  const today = calendar(s.day);
  if (today.left === 1) {
    const interests = s.players.map(() => 0);
    for (const p of s.players) {
      if (p.out) continue;
      if (p.loanDebt) {
        interests[p.id] = -1;
        continue;
      }
      const interest = Math.floor(p.bank / 10);
      p.bank += interest;
      interests[p.id] = interest;
      service(s, firm.bank, -interest);
    }
    const ranked = ranking(s);
    const leaders = ranked.filter((p) => !p.out);
    const text = today.month + ' 月结息 · 无贷款者存款利息 10%，资产冠军' + name(leaders[0]) +
      '，资产最低' + name(leaders.at(-1));
    note(s, text);
    cues.alert = { actor: 0, tag: '月度简报', text, fx: true, critical: true };
    cues.report = {
      kind: 'monthEnd',
      title: today.month + ' 月结息 · 月度简报',
      month: today.month,
      myInterest: interests[0],
      myLoanDebt: s.players[0].loanDebt,
      rows: ranked.map((p, i) => ({
        rank: i + 1,
        id: p.id,
        who: name(p),
        worth: worth(s, p),
        out: p.out,
        interest: p.out ? 0 : interests[p.id],
      })),
      items: [text],
      affectedMe: true,
    };
  }
  updatePrices(s);
  if (s.mode === 'time' && s.day >= s.limit) {
    result(s, true);
    return;
  }
  s.day++;
  openMarket(s, cues);
  if (today.left === 1) {
    s.stock = restock();
    s.cleared = {};
  }
  if (calendar(s.day).date === 15) {
    midMonth(s, cues);
    const leader = chairman(s, firm.shop);
    if (leader) {
      const got = draw(s, leader);
      const giftLabel = !leader.id && got[0] ? '「' + got[0] + '」' : '一张卡';
      note(s, '猫掌百货赠董事长' + name(leader) + giftLabel);
      if (cues?.report?.kind === 'lottery') {
        cues.report.chairmanGift = { who: name(leader), card: !leader.id ? got[0] || '' : '' };
      }
    }
  }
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
  for (const p of s.players)
    if (!p.out) {
      if (p.allyDays && p.id < p.ally) {
        if (p.allyDays === 1) disband(s, p);
        else s.players[p.ally].allyDays = --p.allyDays;
      }
      if (p.days && !--p.days) possess(s, p, '');
    }
  moveRoamers(s, cues);
  spawn(s);
  settleLoans(s, cues);
}
function beginTurn(s, newSeat = false, cues = null) {
  if (newSeat) {
    const p = active(s);
    for (const [id, lot] of Object.entries(s.plots)) {
      if (!lot.project || lot.owner !== p.id || --lot.project.remaining) continue;
      const { card } = lot.project;
      delete lot.project;
      const full = !give(s, p, card);
      const text = name(p) + '研发完成「' + card + '」' + (full ? '，该道具已满 9 件' : '，已入包');
      note(s, text);
      if (cues && !p.id && !cues.alert) {
        cues.alert = { actor: 0, tag: '研发完成', text, hostile: false, fx: true, critical: true, focusTile: Number(id) };
      }
    }
  }
  const p = active(s);
  s.phase = p.hospital || p.sleep || p.hotel || p.jail ? 'skip' : p.stay ? 'stay' : 'ready';
}
function next(s, cues) {
  s.left = s.drive = s.driveDice = 0;
  s.used = false;
  delete s.expanded;
  for (const m of s.market) if (m.bought) m.bought = 0;
  do {
    s.turn = (s.turn + 1) % s.players.length;
    if (!s.turn) {
      dawn(s, cues);
      if (s.auction || s.phase === 'over' || result(s)) return;
    }
  } while (active(s).out);
  beginTurn(s, true, cues);
}
function visit(s, p, t, lot, cues) {
  const owner = s.players[lot.owner];
  if (lot.type === 'gas' && leads(s, p, firm.gas)) {
    const text = name(p) + '是石油董事长，免付油费';
    note(s, text);
    if (cues && !p.id) {
      cues.pop = { tile: t.id, text: '你免付油费', tone: 'good' };
      if (!cues.alert) cues.alert = { actor: 0, tag: '董事长特权', text, hostile: false, focusTile: t.id };
    }
    return;
  }
  if (allied(p, owner) || p.god === '大财神' || !rent(s, t)) {
    const text = name(p) + (allied(p, owner) ? '与' + name(owner) + '结盟，' : '') + '免交租金';
    note(s, text);
    if (cues && (!p.id || !owner.id)) {
      cues.pop = { tile: t.id, text: `${name(p)}${allied(p, owner) ? '同盟免租' : '免交租金'}`, tone: p.id ? 'gold' : 'good' };
      if (!cues.alert) cues.alert = { actor: p.id, tag: '免租', text, hostile: false, focusTile: t.id };
    }
    return;
  }
  const hotel = lot.type === 'hotel', mall = lot.type === 'mall', gas = lot.type === 'gas';
  const count = hotel ? 4 : mall ? 6 : 0;
  const spin = count ? random(s, count) + 1 : 1;
  const amount = rent(s, t, p, null, false, spin);
  const reply = amount && (amount >= 2000 * index(s) || amount > p.cash + p.bank)
    ? respond(s, p, '向' + name(owner) + '支付过路费 ' + amount, ['免费卡', '嫁祸卡']) : {};
  const payer = reply.other || p;
  const selfPay = payer === owner;
  if (hotel && payer !== p && !p.out) detain(s, p, 'hotel', spin);
  const receipt = {};
  const paid = amount && reply.card !== '免费卡' && !selfPay ? collectRent(s, t, payer, amount, receipt) : 0;
  if (!amount) p.free = false;
  if (hotel && payer === p && !p.out) {
    detain(s, p, 'hotel', spin);
    if (s.auction) resumeBidding(s, cues);
  }
  const tag = hotel ? '旅馆' : mall ? '购物中心' : gas ? '加油站' : !amount ? '免租' : p.id ? '收租' : '交租';
  const activity = hotel ? (p.out ? '住宿计费 ' : '入住 ') + spin + ' 天，住宿费 ' :
    mall ? '消费 ' + spin + ' 倍，支付 ' : gas ? '支付油费 ' : '交租 ';
  let text;
  if (selfPay) {
    text = hotel
      ? `${name(p)}入住${name(owner)}的旅馆 ${spin} 天，将住宿费转给房东本人，免予扣款`
      : `${name(p)}将过路费转给房东${name(owner)}本人，免予扣款`;
  } else if (hotel && payer !== p) {
    text = `${name(p)}入住${name(owner)}的旅馆 ${spin} 天，${name(payer)}代付住宿费 ${paid}${payer.out ? '，余额不足破产' : ''}`;
  } else {
    text = name(payer) + '向' + name(owner) + (amount && reply.card !== '免费卡' ? activity + paid : '出示免费卡，' + activity + '0') +
      (payer.out ? '，余额不足破产' : '');
  }
  note(s, text);
  if (cues && (!p.id || !owner.id || !payer.id || receipt.partnerId === 0 || count)) {
    if (paid) {
      const popText = !owner.id
        ? (receipt.ownerGain ? `你实收 +${receipt.ownerGain}` : '')
        : receipt.partnerId === 0 && receipt.share
          ? `同盟分成 +${receipt.share}`
          : !payer.id
            ? `你支付 -${paid}`
            : `${name(payer)}付${name(owner)} ${paid}`;
      if (popText) {
        cues.pop = {
          tile: t.id,
          text: popText,
          tone: !owner.id || receipt.partnerId === 0 ? 'good' : !payer.id ? 'bad' : 'gold',
        };
      }
    }
    cues.alert = { actor: p.id, tag, text, hostile: (!p.id || !payer.id) && !!(amount || hotel), fx: !!count,
      ...(count ? { wheel: { count, spin }, critical: !p.id || !owner.id || !payer.id } : {}) };
  }
}
function land(s, cues = null) {
  const p = active(s),
    t = here(s),
    lot = s.plots[t.id];
  s.phase = 'end';
  if (isProperty(t)) {
    if (p.engineer && !p.sleepwalk && lot && lot.owner !== p.id && !(p.god === '土地公' && allied(p, s.players[lot.owner])) && damage(lot, lot.type === 'park')) {
      if (allied(p, s.players[lot.owner])) disband(s, p);
      const text = name(p) + '的工程车拆掉了' + tileLabel(t) + '一层建筑';
      note(s, text);
      if (cues) {
        cues.pop = { tile: t.id, text: `${name(p)}工程车拆 1 层`, tone: p.id ? 'bad' : 'good' };
        if (!cues.alert && (!p.id || lot.owner === 0)) {
          cues.alert = { actor: p.id, tag: '工程车', text, hostile: lot.owner === 0, focusTile: t.id, fx: true };
        }
      }
    }
    if (p.sleepwalk && (!lot || lot.owner === p.id)) return;
    if (lot && lot.owner !== p.id) visit(s, p, t, lot, cues);
    const curLot = s.plots[t.id];
    const inAuction = s.auction?.tile === t.id || s.auction?.rest?.includes(t.id) ||
      s.sales?.some((sale) => sale.tiles.includes(t.id));
    if (!p.out && !p.sleepwalk && !inAuction && p.god === '土地公' && (!curLot ||
        (curLot.owner !== p.id && !curLot.loan && !allied(p, s.players[curLot.owner])))) {
      if (curLot) {
        delete curLot.project;
        curLot.owner = p.id;
        renewLease(s, curLot);
      } else claim(s, p, t);
      const text = '土地公帮' + name(p) + '占领了' + t.landmark;
      note(s, text);
      if (cues) {
        cues.pop = { tile: t.id, text: `${name(p)}的土地公占领`, tone: p.id ? 'bad' : 'good' };
        if (cues.alert) cues.alert.text += '。' + text;
        else cues.alert = { actor: p.id, tag: '土地公', text, hostile: !!p.id, focusTile: t.id, fx: true };
      }
      return;
    }
    if (!curLot || curLot.owner === p.id) {
      if (unlucky(p) && curLot?.type !== 'lab') {
        const text = p.god + '作祟，' + name(p) + '不能买地或建设';
        note(s, text);
        if (cues && !p.id && !cues.alert) {
          cues.alert = { actor: 0, tag: p.god, text, hostile: true, focusTile: t.id };
        }
        return;
      }
      if (!curLot || (!curLot.loan && !curLot.closed)) {
        if (!curLot || curLot.type === 'lab' || (!curLot.chain && !fixedLevel(curLot.type) && levelOf(curLot) < 5)) s.phase = 'offer';
      }
    }
    if (s.phase === 'end' && !p.out && !p.sleepwalk && !p.hotel && ['gas','mall','lab'].includes(curLot?.type))
      s.phase = 'company';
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
    case 'lottery':
    case 'bank':
      s.phase = t.kind;
      break;
    case 'port':
    case 'airport':
      s.phase = 'travel';
      break;
    case 'arcade': {
      if (p.id) awardArcade(s, p, 50 + random(s, 20), cues);
      else {
        random(s, 1);
        s.arcade = { game: t.game, seed: s.seed };
        s.phase = 'arcade';
      }
      break;
    }
    case 'points':
    case 'card':
    case 'gift':
    case 'chest': {
      const text = supply(s, p, t);
      const empty = text === '已清空' || text === '道具已满';
      const supplyLog = empty
        ? `${name(p)}经过${tileLabel(t)}，${text}`
        : t.kind === 'points'
          ? `${name(p)}领走 ${text}`
          : `${name(p)}在${tileLabel(t)}获得${/^\d/.test(text) ? ' ' : ''}${text}`;
      note(s, supplyLog);
      if (cues) {
        const popText = empty ? `${name(p)} · ${text}` : `${name(p)}获得${/^\d/.test(text) ? ' ' : ''}${text}`;
        cues.pop = { tile: t.id, text: popText, tone: empty || p.id ? 'gold' : 'good' };
      }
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
    if (s.auction) {
      s.pendingLand = true;
      s.phase = 'auction';
      return;
    }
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
  if (points && cues) cues.pop = { tile: p.pos, text: `${name(p)}获得 ${points} 点券`, tone: p.id ? 'gold' : 'good' };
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
function finishPendingAfterAuction(s, cues) {
  if (s.auction) return;
  const auctionReport = cues?.report || null;
  if (s.pendingTiles) {
    auctionTiles(s, s.pendingTiles);
    if (s.auction) return;
  }
  if (s.pendingFates) {
    const fateCues = cues ? { ...cues, report: null } : null;
    resolveFates(s, s.pendingFates, fateCues);
    if (fateCues?.report && cues) {
      if (auctionReport) (cues.extraReports ??= []).push(fateCues.report);
      else cues.report = fateCues.report;
    }
    if (s.auction) return;
  } else if (s.fateLog?.length) {
    const fateCues = cues ? { ...cues, report: null } : null;
    flushFateReport(s, fateCues);
    if (fateCues?.report && cues) {
      if (auctionReport) (cues.extraReports ??= []).push(fateCues.report);
      else cues.report = fateCues.report;
    }
  }
  if (s.pendingLand && !active(s).out) {
    delete s.pendingLand;
    if (!result(s)) land(s, cues);
  }
}
function afterBid(s, bankruptcy, cues, cardAuction, eventAuction) {
  if (s.auction) return;
  if (eventAuction) {
    s.phase = 'end';
    finishPendingAfterAuction(s, cues);
    return;
  }
  if (cardAuction) {
    s.phase = 'ready';
    if (s.pendingLand) finishPendingAfterAuction(s, cues);
    return;
  }
  if (bankruptcy) {
    s.phase = 'end';
    finishPendingAfterAuction(s, cues);
  } else beginTurn(s, true, cues);
}
export function resumeAuction(s) {
  const bankruptcy = !s.auction.dawn && s.players[s.auction.lot.owner].out;
  const cardAuction = s.auction.caster != null, eventAuction = s.auction.event;
  resumeBidding(s);
  afterBid(s, bankruptcy, {}, cardAuction, eventAuction);
  if (s.auction) s.phase = 'auction';
  else result(s);
}
function apply(s, c, cues) {
  const p = active(s),
    t = here(s);
  if (s.phase === 'over') return false;
  if (s.phase === 'auction') {
    const bankruptcy = !s.auction.dawn && s.players[s.auction.lot.owner].out;
    const cardAuction = s.auction.caster != null, eventAuction = s.auction.event;
    if (c.type !== 'bid' || !bid(s, c.n, cues)) return false;
    afterBid(s, bankruptcy, cues, cardAuction, eventAuction);
    return true;
  }
  if (s.phase === 'arcade') {
    const outcome = play(s.arcade, c);
    if (!outcome) return false;
    if (outcome.award != null) {
      awardArcade(s, p, outcome.award, cues);
      if (outcome.bomb) note(s, '碰到炸弹，游戏结束，获得 ' + outcome.award + ' 点券');
    }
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
  if (c.type === 'ticket') return buyTicket(s, p, c.n);
  if (c.type === 'subscribe') return trade(s, p, c.i, true, c.n, true);
  if (c.type === 'insure') return insure(s, p);
  if (c.type === 'expand') return expand(s, p, c.id);
  if (c.type === 'trade' && ['ready', 'offer', 'bank'].includes(s.phase)) return trade(s, p, c.i, c.buy, c.n);
  if (c.type === 'property' && ['ready', 'offer', 'bank'].includes(s.phase))
    return property(s, p, c.id, c.action);
  if (
    c.type === 'done' &&
    ['bank', 'travel', 'offer', 'shop', 'magic', 'jail', 'hospital', 'company', 'lottery'].includes(s.phase)
  ) {
    if (s.phase === 'magic') delete s.magic;
    if (s.phase === 'shop') delete s.shelf;
    s.phase = s.left ? 'move' : 'end';
    return true;
  }
  switch (s.phase) {
    case 'ready':
      if (c.type === 'surrender' && !p.id && p.god !== '死神') {
        possess(s, p, '死神', cues);
        s.phase = 'end';
      } else if (c.type === 'roll') {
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
      cues.pop = { tile: t.id, text: `${name(p)}${tag} -${spent}`, tone: 'gold' };
      s.phase = 'end';
      break;
    }
    case 'travel': {
      const fee = fare(s, t);
      if (c.type !== 'travel' || !t.travel.includes(c.id) || p.cash < fee) return false;
      p.cash -= fee;
      service(s, firm[t.kind], fee);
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
        exitFacility(s, q, s.phase, cues);
        note(s, name(p) + '花 ' + vouchers.release + ' 点券帮' + name(q) + (s.phase === 'jail' ? '出狱' : '出院'));
      } else if (!hire(s, p, c.kind, cues)) return false;
      s.phase = 'end';
      break;
    }
    case 'shop': return checkout(s, p, c);
    case 'stay':
      if (c.type !== 'next') return false;
      p.stay = false;
      arriveWithoutRoll(s, cues);
      break;
    case 'skip': {
      if (c.type !== 'next') return false;
      const key = restrictions.find((k) => p[k]);
      if (key) {
        const tag = restrictionName[key];
        const releasing = p[key] === 1 && ['hospital', 'jail'].includes(key);
        const text =
          name(p) +
          tag +
          '中，余 ' +
          p[key] +
          ' 天，本回合跳过' +
          (releasing ? (key === 'hospital' ? '（即将出院）' : '（即将出狱）') : '');
        note(s, text);
        cues.alert = {
          actor: p.id,
          tag,
          text,
          hostile: !p.id,
          fx: true,
          critical: !p.id,
          focusTile: p.pos,
        };
        if (!--p[key] && ['hospital', 'jail'].includes(key)) exitFacility(s, p, key, cues);
      }
      s.phase = 'end';
      break;
    }
    case 'end':
      if (c.type !== 'next') return false;
      if (p.god === '死神' && !p.out) {
        deathToll(s, p, cues);
        if (s.auction || result(s)) break;
      }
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
export function canRewind(s, p = active(s)) {
  if (!s.previous || !quantity(p, '时光机')) return false;
  const prev = s.previous.players[p.id];
  if (!prev) return false;
  if (quantity(prev, '时光机')) return true;
  return Object.values(s.previous.plots).some(
    (lot) => lot.owner === p.id && lot.project?.card === '时光机' && lot.project.remaining === 1
  );
}
function resolve(s, c, answers) {
  const cues = {};
  if (c.type === 'card' && c.card === '时光机') {
    if (s.phase !== 'ready' || active(s).sleepwalk || !canRewind(s, active(s)))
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
    return {
      game,
      alert: {
        actor: active(s).id,
        tag: '时光机',
        text: name(active(s)) + '使用时光机，回到上一回合开始',
        hostile: false,
        fx: true,
      },
    };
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
    } else if (!s.turnStart && ['ready', 'skip', 'stay'].includes(s.phase)) {
      const { previous, ...start } = s;
      draft.turnStart = Object.isFrozen(s) ? start : structuredClone(start);
    }
    if (draft.auction) resumeBidding(draft, cues);
    if (draft.auction) {
      draft.phase = 'auction';
      draft.left = 0;
    } else if (draft.phase !== 'over') {
      if (draft.pendingLand && !active(draft).out) {
        delete draft.pendingLand;
        if (!result(draft)) land(draft, cues);
        if (draft.auction) resumeBidding(draft, cues);
      }
      if (draft.auction) {
        draft.phase = 'auction';
        draft.left = 0;
      } else result(draft);
    }
    if (draft.phase === 'over') delete draft.discards;
    else refillHand(draft);
    });
  } catch (error) {
    if (error === rejected) return { game: s };
    if (!(error instanceof Ask)) throw error;
    const command = Object.fromEntries(Object.entries(c).filter(([, value]) => value !== undefined));
    return { game: { ...s, pending: { ...error.question, command, answers } } };
  }
  // Surface any newly bankrupted player as a formal Bankruptcy Announcement (unless the match already ended).
  const bankruptPlayer = game.players.find((p, i) => p.out && !s.players[i].out);
  if (bankruptPlayer && game.phase !== 'over' && !game.auction && !cues.report) {
    const prevPlayer = s.players[bankruptPlayer.id];
    const stockPool = equity(s, prevPlayer);
    const landCount = owned(s, prevPlayer).length;
    const aliveCount = game.players.filter((q) => !q.out).length;
    cues.report = {
      kind: 'bankrupt',
      title: '破产清算公告',
      who: name(bankruptPlayer),
      seatId: bankruptPlayer.id,
      stockPool,
      landCount,
      aliveCount,
      items: [name(bankruptPlayer) + '破产，成为乞丐，股票清算款转入乐透奖池'],
      affectedMe: true,
    };
  }
  // One step can both trigger an encounter and collect rent or attach a spirit.
  const { encounter, possessions = [], ...feedback } = cues;
  for (const alert of possessions.reverse()) {
    if (alert === feedback.alert || feedback.alert.text.includes(alert.text)) continue;
    feedback.alert = { ...feedback.alert, text: alert.text + '。' + feedback.alert.text,
      hostile: alert.hostile || feedback.alert.hostile, fx: true, critical: true };
  }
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
