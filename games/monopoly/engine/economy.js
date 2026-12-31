const query = new URL(import.meta.url).search;
const { board, isProperty } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { name, note, owned, random } = await import(new URL(`./base.js${query}`, import.meta.url).href);
export const index = (s) => 100 + Math.floor((s.day - 1) / 5) * 5;
export const value = (s, t, level = s.plots[t.id]?.level || 0) =>
  Math.floor((t.base * index(s) * (2 + level)) / 200);
export const cost = (s, p, t) =>
  Math.floor(
    ((s.plots[t.id]?.owner === p.id ? value(s, t, 0) / 2 : value(s, t)) * (p.god === '小穷神' ? 130 : 100)) /
      100
  );
export const equity = (s, p) => p.shares.reduce((v, n, i) => v + n * s.market[i].price, 0);
export const worth = (s, p) =>
  p.out
    ? 0
    : p.cash + p.bank + equity(s, p) + owned(s, p).reduce((a, t) => a + value(s, t) - s.plots[t.id].loan, 0);
export const rentRates = [20, 38, 65, 100, 150, 220];
export function rent(s, t, visitor = null, preview = null) {
  const lot = preview || s.plots[t.id];
  if (!lot) return 0;
  const owner = s.players[lot.owner];
  if (
    lot.loan ||
    lot.closed ||
    owner.hospital ||
    owner.jail ||
    owner.god === '大衰神' ||
    visitor?.god === '大财神' ||
    visitor?.free
  )
    return 0;
  const adjacent = t.links.filter(
    (i) => board(s)[i].city === t.city && s.plots[i]?.owner === owner.id
  ).length;
  const factor = lot.type === 'mall' ? 2 : 1;
  const due = Math.floor((value(s, t, 0) * rentRates[lot.level] * (100 + 20 * adjacent * factor)) / 10000);
  return Math.floor(
    (due *
      (owner.god === '大财神' ? 2 : 1) *
      (visitor?.god === '大穷神' ? 150 : visitor?.god === '小财神' ? 50 : 100)) /
      100
  );
}
export function purchase(s, p, t, takeover = false) {
  const old = s.plots[t.id],
    price = cost(s, p, t);
  if (!isProperty(t) || p.cash < price || old?.loan || old?.closed) return false;
  if (takeover) {
    if (t.kind !== 'land' || old?.owner === p.id) return false;
    if (old) s.players[old.owner].cash += price;
  } else if (old && (old.owner !== p.id || t.kind !== 'land' || old.level >= 5)) return false;
  p.cash -= price;
  if (old) {
    if (takeover) old.owner = p.id;
    else old.level++;
  } else s.plots[t.id] = { owner: p.id, level: 0, loan: 0, closed: 0, type: t.kind };
  note(s, name(p) + (old && !takeover ? '加盖' : '买下') + t.landmark + '地产，花费 ' + price);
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
export function trade(s, p, i, buy, n) {
  const stock = s.market[i];
  if (!stock || !Number.isInteger(i) || ![10, 50, 0].includes(n)) return false;
  const max = buy ? Math.floor(p.cash / stock.price) : p.shares[i];
  const qty = n || max;
  if (qty <= 0 || qty > max) return false;
  const total = qty * stock.price;
  p.cash += buy ? -total : total;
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
// 强制支出依次动用存款、卖股、抵押与出售。只将实际收到的部分转给债主。
export function pay(s, p, amount, recipient) {
  p.cash -= amount;
  if (p.cash < 0) {
    const n = Math.min(-p.cash, p.bank);
    p.bank -= n;
    p.cash += n;
    for (let i = 0; i < p.shares.length && p.cash < 0; i++) if (p.shares[i]) trade(s, p, i, false, 0);
    for (const action of ['loan', 'sell']) {
      if (p.cash >= 0) break;
      for (const t of owned(s, p)) {
        if (p.cash >= 0) break;
        property(s, p, t.id, action);
      }
    }
    note(s, name(p) + (p.cash < 0 ? '破产离场' : '已自动动用资产补足现金'));
  }
  const actual = amount + Math.min(0, p.cash);
  if (recipient) recipient.cash += actual;
  if (p.cash < 0) {
    p.cash = 0;
    p.out = true;
  }
  return actual;
}
