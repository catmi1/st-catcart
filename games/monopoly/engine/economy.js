const query = new URL(import.meta.url).search;
const { board, isProperty, shops, sites, fixedLevel } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { name, note, owned, random, allied, disband } = await import(new URL(`./base.js${query}`, import.meta.url).href);
export const index = (s) => 100 + Math.floor((s.day - 1) / 5) * 5;
// A new business includes its first floor in the purchase price.
export const levelOf = (lot) => lot?.level || (lot && lot.type !== 'land' ? 1 : 0);
export const value = (s, t, level = levelOf(s.plots[t.id])) =>
  Math.floor((t.base * index(s) * (2 + Math.max(0, level - (t.kind === 'estate' ? 1 : 0)))) / 200);
export const hotelDays = [1, 2, 2, 3, 4];
export const bankMode = (s) => s.left > 0 ? 'passBank' : 'stayBank';
export const fuelCost = (s, dice, steps) => Math.floor([0, 0, 300, 600][dice] * steps * index(s) / 100);
const mallBase = [1500, 2500, 4000, 6000, 9000];
export const mallPrices = (s, level) =>
  [1, 1.5, 2].map((factor) => Math.floor(mallBase[level - 1] * factor * index(s) / 100));
export const cost = (s, p, t) =>
  Math.floor(
    ((s.plots[t.id]?.owner === p.id ? value(s, t, 0) / 2 : value(s, t)) * (p.god === '小穷神' ? 130 : 100)) /
      100
  );
export const equity = (s, p) => p.shares.reduce((v, n, i) => v + n * s.market[i].price, 0);
export function worth(s, p) {
  if (p.out) return 0;
  const realty = owned(s, p).reduce((a, t) => a + value(s, t) - s.plots[t.id].loan, 0);
  // The debtor still holds the consigned property's equity until the auction closes.
  const a = s.auction;
  const pending = a?.lot.owner === p.id ? value(s, board(s)[a.tile], a.lot.level) - a.lot.loan : 0;
  return p.cash + p.bank - (p.loanDebt || 0) + equity(s, p) + realty + pending;
}
export const rentRates = [20, 38, 65, 100, 150, 220];
export function collecting(owner, lot) {
  return !lot.loan && !lot.closed && !owner.hospital && !owner.jail && !owner.sleep && owner.god !== '大衰神';
}
export function rent(s, t, visitor = null, preview = null, settle = false) {
  const lot = preview || s.plots[t.id];
  if (!lot || lot.type === 'park' || lot.type === 'lab' || lot.type === 'gas') return 0;
  const owner = s.players[lot.owner];
  if (allied(visitor, owner) || !collecting(owner, lot) || visitor?.god === '大财神' || visitor?.free) return 0;
  const level = levelOf(lot);
  let due;
  if (lot.type === 'mall') {
    const prices = mallPrices(s, level);
    // Only an actual purchase advances the random stream. AI estimates use the middle tier.
    due = prices[settle ? random(s, prices.length) : 1];
  } else {
    let bonus = 0;
    if (lot.chain) {
      for (const [id, other] of Object.entries(s.plots))
        if (+id !== t.id && other.owner === owner.id && other.chain) bonus += 35;
    } else {
      for (const id of t.links) {
        const neighbour = s.plots[id];
        if (!neighbour || board(s)[id].city !== t.city || neighbour.chain) continue;
        if (neighbour.type === 'park') {
          if (!neighbour.loan && !neighbour.closed) bonus += 10;
        } else if (neighbour.owner === owner.id) bonus += 20;
      }
    }
    due = Math.floor((value(s, t, 0) * rentRates[level] * (100 + bonus)) / 10000);
  }
  return Math.floor(
    (due *
      (owner.god === '大财神' ? 2 : 1) *
      (visitor?.god === '大穷神' ? 200 : visitor?.god === '小财神' ? 50 : 100)) /
      100
  );
}
export function renewLease(s, lot, upgrade = false) {
  if (s.lease) lot.expires = (upgrade ? lot.expires ?? s.day : s.day) + s.lease;
}
export function purchase(s, p, t, { takeover = false, building } = {}) {
  const old = s.plots[t.id],
    price = cost(s, p, t);
  if (!isProperty(t) || p.cash < price || old?.loan || old?.closed) return false;
  const build = !old && t.kind === 'estate';
  const foundation = !takeover && old?.type === 'land' && !old.level;
  if (
    build
      ? !shops.includes(building)
      : building !== undefined && !(foundation && building === 'land')
  )
    return false;
  if (takeover) {
    if (t.kind !== 'land' || old?.owner === p.id) return false;
    if (old) s.players[old.owner].cash += price;
  } else if (old && (old.owner !== p.id || old.chain || fixedLevel(old.type) || levelOf(old) >= 5)) return false;
  p.cash -= price;
  if (old) {
    if (takeover) old.owner = p.id;
    else old.level = levelOf(old) + 1;
  } else {
    s.plots[t.id] = { owner: p.id, level: build ? 1 : 0, loan: 0, closed: 0, type: building || 'land' };
  }
  const lot = s.plots[t.id];
  renewLease(s, lot, old && !takeover);
  const title = t.kind === 'estate' ? sites[lot.type] + ' Lv.' + lot.level : lot.chain ? '连锁店' : '地产';
  note(s, name(p) + (old && !takeover ? '加盖' : '买下') + t.landmark + title + '，花费 ' + price);
  return true;
}
export function property(s, p, id, action) {
  const lot = s.plots[id];
  if (lot?.owner !== p.id) return false;
  const v = value(s, board(s)[id]);
  if (action === 'sell') {
    p.cash += Math.max(0, Math.floor((v * 8) / 10) - lot.loan);
    delete s.plots[id];
  } else if (action === 'loan' && !lot.loan) {
    lot.loan = Math.floor(v / 2);
    p.cash += lot.loan;
  } else if (action === 'redeem' && lot.loan > 0 && p.cash >= lot.loan) {
    p.cash -= lot.loan;
    lot.loan = 0;
  } else return false;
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

// Forced sales pay the bill directly, even outside trading hours.
function liquidate(s, p, amount) {
  const n = Math.min(Math.max(0, amount - p.cash), p.bank);
  p.bank -= n;
  p.cash += n;
  for (let i = 0; i < p.shares.length && p.cash < amount; i++) {
    p.cash += p.shares[i] * s.market[i].price;
    p.shares[i] = p.basis[i] = 0;
  }
}
const byValue = (s, p) => owned(s, p).sort((a, b) => value(s, b) - value(s, a));
function consign(s, p, t, creditor = -1, unpaid = 0) {
  const price = Math.floor((value(s, t) * 6) / 10);
  const lot = s.plots[t.id];
  delete s.plots[t.id];
  s.auction = {
    tile: t.id,
    lot,
    price,
    bidder: -1,
    creditor,
    unpaid,
    queue: s.players.filter((q) => !q.out && q.id !== p.id).map((q) => q.id),
  };
  note(s, name(p) + '的' + t.landmark + '进入拍卖，底价 ' + price);
}
// Only one lot is withheld from liquidation, and only on actual bankruptcy.
export function pay(s, p, amount, recipient, auction = true) {
  const short = p.cash < amount;
  if (short) liquidate(s, p, amount);
  let reserved;
  if (p.cash < amount) {
    const lots = byValue(s, p);
    const proceeds = lots.reduce(
      (sum, t) => sum + Math.max(0, Math.floor((value(s, t) * 8) / 10) - s.plots[t.id].loan),
      0
    );
    if (auction && p.cash + proceeds < amount) reserved = lots.shift();
    for (const action of ['loan', 'sell']) {
      for (const t of lots) {
        if (p.cash >= amount) break;
        property(s, p, t.id, action);
      }
    }
  }
  const actual = Math.min(p.cash, amount);
  p.cash -= actual;
  if (recipient) recipient.cash += actual;
  if (actual < amount) {
    disband(s, p);
    p.out = true;
    if (s.roamers.length) s.roamers = s.roamers.filter((r) => r.owner !== p.id);
    p.loanDebt = p.loanDue = 0;
    if (reserved) consign(s, p, reserved, recipient?.id, amount - actual);
    note(s, name(p) + '破产离场');
  } else if (short) note(s, name(p) + '已自动动用资产补足现金');
  return actual;
}

export const loanLimit = (s, p) => Math.min(20000, Math.max(0, Math.floor(worth(s, p) / 2)));
export function borrow(s, p, n) {
  if (p.loanDebt || ![10000, 20000].includes(n) || n > loanLimit(s, p)) return false;
  p.cash += n;
  p.loanDebt = (n * 11) / 10;
  p.loanDue = s.day + 30;
  note(s, name(p) + '贷款 ' + n + '，第 ' + p.loanDue + ' 天还本付息 ' + p.loanDebt);
  return true;
}
export function repay(s, p) {
  if (!p.loanDebt || p.cash + p.bank < p.loanDebt) return false;
  const debt = p.loanDebt;
  liquidate(s, p, debt);
  p.cash -= debt;
  p.loanDebt = p.loanDue = 0;
  note(s, name(p) + '还清贷款本息 ' + debt);
  return true;
}
// Pause dawn for each default. A saved auction resumes here, without repeating monthly awards.
export function settleLoans(s) {
  for (const p of s.players) {
    if (p.out || !p.loanDebt || p.loanDue > s.day) continue;
    if (s.players[0].out || !s.players.some((q) => !q.out && q.id !== p.id)) return;
    liquidate(s, p, p.loanDebt);
    if (repay(s, p)) continue;
    const top = byValue(s, p)[0];
    if (top) {
      consign(s, p, top);
      return;
    }
    pay(s, p, p.loanDebt);
  }
}

export function bid(s, n) {
  const a = s.auction;
  const id = a.queue[0],
    p = s.players[id];
  if (n !== -1) {
    if (!(a.bidder < 0 ? [0, 500, 1000] : [500, 1000]).includes(n) || a.price + n > p.cash) return false;
    if (a.bidder >= 0) a.queue.push(a.bidder);
    a.bidder = id;
    a.price += n;
    note(s, name(p) + '出价 ' + a.price);
  }
  a.queue.shift();
  if (a.queue.length) return true;
  const seller = s.players[a.lot.owner],
    winner = s.players[a.bidder];
  const title = board(s)[a.tile].landmark;
  if (winner) {
    winner.cash -= a.price;
    s.plots[a.tile] = { ...a.lot, owner: winner.id, loan: 0 };
    renewLease(s, s.plots[a.tile]);
    note(s, name(winner) + '以 ' + a.price + ' 拍得' + title);
  } else note(s, title + '流拍，银行按底价收回');
  const net = Math.max(0, a.price - a.lot.loan);
  s.auction = null;
  if (seller.out) {
    if (a.creditor >= 0) s.players[a.creditor].cash += Math.min(net, a.unpaid);
  } else {
    seller.cash += net;
    pay(s, seller, seller.loanDebt, null, false);
    seller.loanDebt = seller.loanDue = 0;
    if (!seller.out) note(s, name(seller) + '拍卖后还清贷款');
    settleLoans(s);
  }
  return true;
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
