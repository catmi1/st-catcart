const query = new URL(import.meta.url).search;
const { board, isProperty, shops, sites, fixedLevel } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { unlucky } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { name, note, owned, random, allied, disband } = await import(new URL(`./base.js${query}`, import.meta.url).href);
export const index = (s) => s.priceIndex ?? 1;
export const levelOf = (lot) => lot?.level || (lot && !['land', 'plot'].includes(lot.type) ? 1 : 0);
export const buildingAt = (s, id) => s.plots[id] ?? s.vacant?.[id];
// Price the standing floors at their original construction costs, independent of inflation.
const buildRates = [0, 50, 110, 180, 260, 360];
export const value = (s, t, level = levelOf(buildingAt(s, t.id))) =>
  Math.floor(t.base * (100 + buildRates[level]) / 100);
export const bankMode = (s) => s.left > 0 ? 'passBank' : 'stayBank';
export const fuelCost = (s, dice, steps) => ([0, 0, 500, 1000][dice] || 0) * steps * index(s);
export const hotelRates = [1000, 1800, 3000, 4500, 6500];
export const mallRates = [1500, 2500, 4000, 6000, 9000];
export const mallPrices = (s, level) =>
  Array.from({ length: 6 }, (_, i) => mallRates[level - 1] * (i + 1) * index(s));
export function cost(s, p, t) {
  const lot = s.plots[t.id];
  const base = lot?.owner === p.id ? value(s, t, Math.min(5, levelOf(lot) + 1)) - value(s, t) : value(s, t);
  return base;
}
export const equity = (s, p) => p.shares.reduce((v, n, i) => v + n * s.market[i].price, 0);
export function worth(s, p) {
  if (p.out) return 0;
  const realty = owned(s, p).reduce((a, t) => a + value(s, t) - s.plots[t.id].loan, 0);
  // The debtor still holds the consigned property's equity until the auction closes.
  const a = s.auction;
  const pending = a?.lot.owner === p.id ? value(s, board(s)[a.tile], a.lot.level) - a.lot.loan : 0;
  return p.cash + p.bank - (p.loanDebt || 0) + equity(s, p) + realty + pending;
}
export function updatePrices(s) {
  const alive = s.players.filter((p) => !p.out);
  if (alive.length) s.priceIndex = Math.max(index(s), Math.floor(
    alive.reduce((sum, p) => sum + worth(s, p), 0) / alive.length / s.capital));
}
export const rentRates = [15, 40, 80, 140, 230, 360];
export function collecting(owner, lot) {
  return !!owner && !owner.out && !lot.loan && !lot.closed && !owner.hospital && !owner.jail &&
    !owner.sleepwalk && !owner.sleep && !owner.hotel;
}
function rate(owner, visitor) {
  if (allied(visitor, owner) || visitor?.god === '大财神' || visitor?.free) return 0;
  return ({ 大穷神: 200, 小穷神: 150, 小财神: 50 })[visitor?.god] ?? 100;
}
export function mallQuote(s, lot, visitor = null) {
  const owner = s.players[lot.owner];
  const factor = collecting(owner, lot) ? rate(owner, visitor) : 0;
  return mallPrices(s, levelOf(lot)).map((price) => Math.floor(price * factor / 100));
}
// Replace the inspected lot for previews so a conversion never counts both buildings.
function network(s, t, lot) {
  const owner = s.players[lot.owner];
  let base = 0, partner = 0;
  for (const tile of board(s)) {
    const other = tile.id === t.id ? lot : s.plots[tile.id];
    if (other?.type !== 'land' || !!other.chain !== !!lot.chain) continue;
    const holder = s.players[other.owner];
    if (!collecting(holder, other)) continue;
    if (lot.chain) {
      if (holder.id === owner.id) base += 2000;
      else if (allied(owner, holder)) partner += 2000;
     } else if (tile.city === t.city) {
      const part = Math.floor(tile.base * rentRates[other.level] / 100);
      if (holder.id === owner.id) base += part;
      else if (allied(owner, holder)) partner += part;
    }
  }
  return { base: base + partner, partner };
}
export function rent(s, t, visitor = null, preview = null, settle = false, spin = 1) {
  const lot = preview || s.plots[t.id];
  if (!lot || !collecting(s.players[lot.owner], lot)) return 0;
  const factor = rate(s.players[lot.owner], visitor);
  if (!factor) return 0;
  let base;
  switch (lot.type) {
    case 'gas': return Math.floor(fuelCost(s, s.driveDice, s.drive) * factor / 100);
    case 'mall':
    case 'hotel': {
      const hotel = lot.type === 'hotel';
      base = (hotel ? hotelRates : mallRates)[levelOf(lot) - 1] * (settle ? random(s, hotel ? 4 : 6) + 1 : spin);
      break;
    }
    case 'land': base = network(s, t, lot).base * (s.districts?.[t.district] > 0 ? 2 : 1); break;
    default: return 0;
  }
  return Math.floor(base * index(s) * factor / 100);
}
export function collectRent(s, t, visitor, amount) {
  const lot = s.plots[t.id], owner = s.players[lot.owner];
  const split = lot.type === 'land' && network(s, t, lot);
  const paid = pay(s, visitor, amount);
  if (paid) lot.lastFee = paid;
  const share = split?.partner ? Math.floor(paid * split.partner / split.base) : 0;
  owner.bank += paid - share;
  if (share) {
    s.players[owner.ally].bank += share;
    note(s, name(owner) + '分得 ' + (paid - share) + '，盟友分得 ' + share);
  }
  return paid;
}
export function renewLease(s, lot) {
  if (s.lease) lot.expires = s.day + s.lease;
}
export function release(s, id) {
  const { type, level, chain } = s.plots[id];
  if (level) (s.vacant ??= {})[id] = { type, level, ...(chain ? { chain } : {}) };
  delete s.plots[id];
}
export function claim(s, p, t) {
  const lot = s.plots[t.id] = { type: t.plaza ? 'plot' : 'land', level: 0,
    ...s.vacant?.[t.id], owner: p.id, loan: 0, closed: t.plaza ? 0 : Math.max(0, -(s.districts?.[t.district] || 0)) };
  if (s.vacant) delete s.vacant[t.id];
  renewLease(s, lot);
  return lot;
}
export function improve(lot) {
  if (!lot || lot.loan || lot.chain || fixedLevel(lot.type) || lot.type === 'plot' || levelOf(lot) >= 5) return false;
  lot.level = levelOf(lot) + 1;
  return true;
}
export function purchase(s, p, t, { takeover = false, building } = {}) {
  const old = s.plots[t.id], price = cost(s, p, t);
  if (unlucky(p) || !isProperty(t) || p.cash < price || old?.loan || old?.closed) return false;
  const buildingNow = old?.type === 'plot' && !takeover;
  if (buildingNow ? !shops.includes(building) : building !== undefined) return false;
  if (takeover) {
    if (!old || old.owner === p.id || t.id !== p.pos) return false;
    s.players[old.owner].bank += price;
    delete old.project;
  } else if (old && (old.owner !== p.id || old.chain || fixedLevel(old.type) || levelOf(old) >= 5)) return false;
  p.cash -= price;
  const lot = old || claim(s, p, t);
  if (old && takeover) {
    lot.owner = p.id;
    renewLease(s, lot);
  } else if (old) {
    if (buildingNow) lot.type = building;
    lot.level = buildingNow ? 1 : levelOf(old) + 1;
  }
  if (old && !takeover && ['大福神', '小福神'].includes(p.god) && improve(lot))
    note(s, p.god + '为' + t.landmark + '免费追加一层');
  const title = t.plaza ? sites[lot.type] + (lot.level ? ' Lv.' + lot.level : '') : lot.chain ? '连锁店' : '地产';
  note(s, name(p) + (old && !takeover ? '建设' : '买下') + t.landmark + title + '，花费 ' + price);
  return true;
}
export function property(s, p, id, action) {
  const lot = s.plots[id];
  if (lot?.owner !== p.id || action !== 'redeem' || !lot.loan || p.cash < lot.loan) return false;
  p.cash -= lot.loan;
  lot.loan = 0;
  return true;
}
export const closedMarket = (s) => s.day % 7 === 0;
export function tradeLimit(m, buy) {
  if (buy && (m.change >= 10 || (m.byCard && m.trend > 0))) return '涨停禁买';
  if (!buy && (m.change <= -10 || (m.byCard && m.trend < 0))) return '跌停禁卖';
  return '';
}
export function chairman(s, i) {
  return s.players.reduce((best, p) => (!p.out && p.shares[i] > (best?.shares[i] || 0) ? p : best), null);
}
export function trade(s, p, i, buy, n) {
  const stock = s.market[i];
  if (!stock || !Number.isInteger(i) || ![10, 50, 0].includes(n)) return false;
  if (p.out || typeof buy !== 'boolean' || closedMarket(s) || tradeLimit(stock, buy)) return false;
  const max = buy ? Math.floor(p.bank / stock.price) : p.shares[i];
  const qty = n || max;
  if (qty <= 0 || qty > max) return false;
  const total = qty * stock.price;
  p.bank += buy ? -total : total;
  p.basis[i] = buy ? p.basis[i] + total : Math.floor((p.basis[i] * (p.shares[i] - qty)) / p.shares[i]);
  p.shares[i] += buy ? qty : -qty;
  return true;
}
export const historyLimit = 10;
const changeFrom = (price, old) => Math.round(((price - old) * 100) / old);
export function openingMarket(seed) {
  // Reverse the walk from each fixed opening price on a separate random stream.
  const stream = { seed: ~seed >>> 0 };
  const sign = () => (random(stream, 2) ? 1 : -1);
  const first = sign();
  return [120, 80, 55, 165, 100, 210].map((price, i) => {
    const history = [price];
    // Guarantee both colours at the open and at least one reversal on each chart.
    const direction = i === 0 ? first : i === 1 ? -first : sign();
    const reversal = 2 + random(stream, 6);
    for (let day = 1; day <= 7; day++) {
      const move = day === 1 ? direction : day === reversal ? -direction : sign();
      const percent = move * (3 + random(stream, 6));
      history.unshift(Math.round((history[0] * 100) / (100 + percent)));
    }
    return { price, history, change: changeFrom(price, history.at(-2)), trend: 0 };
  });
}
export function openMarket(s) {
  if (closedMarket(s)) return;
  for (const stock of s.market) {
    const percent = stock.trend ? Math.sign(stock.trend) * 10 : random(s, 21) - 10;
    const old = stock.price;
    stock.price = Math.max(10, Math.min(100000, old + Math.trunc((old * percent) / 100)));
    stock.change = changeFrom(stock.price, old);
    stock.history = [...(stock.history ?? [old]), stock.price].slice(-historyLimit);
    stock.trend -= Math.sign(stock.trend);
    if (!stock.trend && stock.byCard) delete stock.byCard;
  }
}

export const canBid = (p) => !p.out && !p.hospital && !p.jail && !p.sleep && !p.hotel && !p.sleepwalk;
export function auctionFloor(s, tile, level, legacy = false) {
  const t = board(s)[tile];
  if (!legacy) return Math.floor(value(s, t, level) * 6 / 10);
  // Old in-progress bids must stay on their original 500-unit increments.
  const base = t.base - (t.kind === 'land' ? 400 : 0);
  const floors = Math.max(0, level - Number(t.kind === 'estate'));
  const oldValue = Math.floor(base * (100 + Math.floor((s.day - 1) / 5) * 5) * (2 + floors) / 200);
  return Math.floor(oldValue * 6 / 10);
}
function startAuction(s, seller, tiles, dawn) {
  const queue = s.players.filter(canBid).map((p) => p.id);
  if (!queue.length || !tiles.length) return;
  const [tile, ...rest] = tiles;
  const lot = { type: board(s)[tile].plaza ? 'plot' : 'land', level: 0, ...s.vacant[tile],
    owner: seller.id, loan: 0, closed: 0 };
  delete s.vacant[tile];
  const price = auctionFloor(s, tile, lot.level);
  s.auction = { tile, lot, price, bidder: -1, creditor: -1, unpaid: 0, queue, rest, dawn };
  note(s, board(s)[tile].landmark + '进入拍卖，底价 ' + price);
}
export function pay(s, p, amount, recipient, dawn = false) {
  const cash = Math.min(p.cash, amount);
  const bank = Math.min(p.bank, amount - cash);
  p.cash -= cash;
  p.bank -= bank;
  const actual = cash + bank;
  if (recipient) recipient.cash += actual;
  if (actual === amount) return actual;
  disband(s, p);
  s.lottery.pool += equity(s, p);
  p.shares.fill(0);
  p.basis.fill(0);
  p.out = true;
  p.god = '';
  p.days = 0;
  p.loanDebt = p.loanDue = 0;
  s.roamers = s.roamers.filter((r) => r.owner !== p.id);
  const ids = owned(s, p).map((t) => t.id);
  for (const id of ids) release(s, id);
  note(s, name(p) + '破产，成为乞丐，股票清算款转入乐透奖池');
  if (ids.length > 3) {
    const selected = Array.from({ length: 3 }, () => ids.splice(random(s, ids.length), 1)[0]);
    startAuction(s, p, selected, dawn);
  }
  return actual;
}

export const loanLimit = (s, p) => s.loanResume > s.day ? 0 : Math.max(0, worth(s, p) - p.loanDebt);
const bankHoliday = (day) => day % 7 === 0 || day % 30 === 0;
export function borrow(s, p, n) {
  if (p.out || !Number.isSafeInteger(n) || n <= 0 || n > loanLimit(s, p) ||
      !Number.isSafeInteger(p.bank + n) || !Number.isSafeInteger(p.loanDebt + n)) return false;
  if (!p.loanDebt) {
    p.loanDue = s.day + 90;
    while (bankHoliday(p.loanDue)) p.loanDue++;
  }
  p.bank += n;
  p.loanDebt += n;
  note(s, name(p) + '贷款 ' + n + ' 存入银行，第 ' + p.loanDue + ' 天到期');
  return true;
}
export function repay(s, p, amount = p.loanDebt) {
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > p.loanDebt || p.cash + p.bank < amount)
    return false;
  const fromBank = Math.min(amount, p.bank);
  p.bank -= fromBank;
  p.cash -= amount - fromBank;
  p.loanDebt -= amount;
  if (!p.loanDebt) p.loanDue = 0;
  note(s, name(p) + (p.loanDebt ? '偿还 ' + amount + '，还欠 ' + p.loanDebt : '还清贷款 ' + amount));
  return true;
}
// Pause dawn for each default. A saved auction resumes here, without repeating monthly awards.
export function settleLoans(s) {
  for (const p of s.players) {
    if (p.out || !p.loanDebt || p.loanDue > s.day) continue;
    if (s.players[0].out || !s.players.some((q) => !q.out && q.id !== p.id)) return;
    if (!repay(s, p)) pay(s, p, p.loanDebt, null, true);
    if (s.auction) return;
  }
}

export function auctionCard(s, p, tile = p.pos, event = false) {
  const lot = s.plots[tile];
  const queue = s.players.filter((q) => q !== p && canBid(q)).map((q) => q.id);
  if (!lot || lot.loan || !queue.length) return false;
  const price = auctionFloor(s, tile, lot.level);
  s.auction = { tile, lot: { ...lot }, price, bidder: -1, creditor: -1, unpaid: 0, queue, caster: p.id, ...(event && { event }) };
  delete s.plots[tile];
  return true;
}
export function bid(s, n) {
  const a = s.auction;
  const id = a.queue[0],
    p = s.players[id];
  if (!canBid(p)) return false;
  if (n !== -1) {
    if (!(a.bidder < 0 ? [0, 500, 1000, 5000] : [500, 1000, 5000]).includes(n) || a.price + n > p.cash) return false;
    if (a.bidder >= 0) a.queue.push(a.bidder);
    a.bidder = id;
    a.price += n;
    note(s, name(p) + '出价 ' + a.price);
  }
  a.queue.shift();
  if (!a.queue.length) finishAuction(s);
  return true;
}
// Older saves may have suspended bidding on a detained player.
export function resumeBidding(s) {
  const a = s.auction;
  a.queue = a.queue.filter((id) => canBid(s.players[id]));
  if (a.bidder >= 0 && !canBid(s.players[a.bidder])) {
    a.bidder = -1;
    a.price = auctionFloor(s, a.tile, a.lot.level, !a.rest && a.caster == null);
  }
  if (!a.queue.length) finishAuction(s);
}
function finishAuction(s) {
  const a = s.auction;
  const seller = s.players[a.lot.owner],
    winner = s.players[a.bidder];
  const title = board(s)[a.tile].landmark;
  if (a.caster != null) {
    if (!winner) {
      s.plots[a.tile] = a.lot;
      note(s, title + '流拍，归还原地主');
      s.auction = null;
      return;
    }
    s.players[a.caster].cash += a.price;
    delete a.lot.project;
    note(s, name(s.players[a.caster]) + '收到拍卖款 ' + a.price);
  }
  if (winner) {
    winner.cash -= a.price;
    s.plots[a.tile] = { ...a.lot, owner: winner.id, loan: 0 };
    renewLease(s, s.plots[a.tile]);
    note(s, name(winner) + '以 ' + a.price + ' 拍得' + title);
  } else {
    note(s, title + '流拍，保留建筑待售');
    if (a.lot.level) s.vacant[a.tile] = { type: a.lot.type, level: a.lot.level, ...(a.lot.chain ? { chain: true } : {}) };
  }
  s.auction = null;
  if (a.caster != null) return;
  if (a.rest) {
    startAuction(s, seller, a.rest, a.dawn);
    if (!s.auction && a.dawn) settleLoans(s);
    return;
  }
  // Finish a pre-upgrade sale at its original terms.
  const net = Math.max(0, a.price - a.lot.loan);
  if (seller.out) {
    if (a.creditor >= 0) s.players[a.creditor].cash += Math.min(net, a.unpaid);
  } else {
    seller.cash += net;
    settleLoans(s);
  }
}

export const newLottery = (pool = 5000) => ({ pool, tickets: {} });
export function buyTicket(s, p, n) {
  const { tickets } = s.lottery;
  if (
    !Number.isInteger(n) ||
    n < 1 ||
    n > 30 ||
    tickets[n] != null ||
    p.cash < 500 ||
    Object.values(tickets).filter((id) => id === p.id).length >= 3
  )
    return false;
  p.cash -= 500;
  s.lottery.pool += 500;
  tickets[n] = p.id;
  note(s, name(p) + '购买了 ' + n + ' 号乐透彩票');
  return true;
}
export function midMonth(s, cues) {
  for (const p of s.players) {
    if (p.out) continue;
    const dividend = Math.floor(equity(s, p) / 20);
    if (!dividend) continue;
    p.bank += dividend;
    note(s, name(p) + '收到股东分红 ' + dividend + '，已存入银行');
  }
  const { pool, tickets } = s.lottery;
  const n = random(s, 30) + 1;
  const winner = s.players[tickets[n]];
  const won = winner && !winner.out;
  if (won) winner.cash += pool;
  const text =
    '乐透开出 ' + n + ' 号，' + (won ? name(winner) + '独得 ' + pool : '无人中奖，' + pool + ' 滚存下期');
  note(s, text);
  if (won) cues.alert = { actor: winner.id, tag: '乐透喜报', text, hostile: false, fx: true };
  s.lottery = newLottery(won ? 5000 : pool);
}
