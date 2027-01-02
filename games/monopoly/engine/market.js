const query = new URL(import.meta.url).search;
const { random, name, note } = await import(new URL(`./base.js${query}`, import.meta.url).href);
const { stocks } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { here } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);

// The same companies trade in all three cities. Never reorder the original six listings.
export const firm = { port: 1, lab: 3, construction: 5, bank: 6, insurance: 7, shop: 8, airport: 9, auto: 10, gas: 11 };
export const privileges = [
  '', '免船票', '', '研究所加盖半价', '', '掷骰前每回合可指定自家一处半价加盖',
  '停留银行多借 10000', '免保费，保单盈亏按持股结算', '每月 15 日赠一张卡',
  '免机票', '道具屋购车半价', '免油费',
];
export function companiesAt(s, tile = here(s)) {
  const type = s.plots[tile.id]?.type ?? s.vacant?.[tile.id]?.type;
  if (type === 'gas') return [firm.gas];
  if (type === 'lab') return [firm.lab, firm.construction];
  if (type === 'mall') return [firm.shop];
  return ({ bank: [6,7], hospital: [7], shop: [8,10], port: [1], airport: [9], estate: [5] })[tile.kind] || [];
}
export const canSubscribe = (s) => !s.left && ['bank','shop','travel','offer','company','hospital'].includes(s.phase);
export const held = (s, i) => s.players.reduce((n, p) => n + (p.out ? 0 : p.shares[i]), 0);
export function chairman(s, i) {
  const last = s.players[s.market[i].chair];
  const incumbent = last && !last.out && last.shares[i] ? last : null;
  return s.players.reduce((best, p) => !p.out && p.shares[i] > (best?.shares[i] || 0) ? p : best, incumbent);
}
export function elect(s, i) {
  s.market[i].chair = chairman(s, i)?.id ?? null;
}
export const leads = (s, p, i) => p != null && i != null && chairman(s, i)?.id === p.id;
export const closedMarket = (s) => s.day % 7 === 0 || s.closedDay === s.day;
export function tradeLimit(m, buy) {
  if (m.halted) return '停牌';
  if (buy && m.limit === 1) return '涨停禁买';
  if (!buy && m.limit === -1) return '跌停禁卖';
  return '';
}
export function availableShares(s, p, i, cash = false) {
  const m = s.market[i];
  if (closedMarket(s) || tradeLimit(m, true)) return 0;
  return Math.max(0, Math.min(m.issued - held(s,i), m.float - held(s,i), m.quota - m.bought,
    cash ? 1000 : Infinity, Math.floor((cash ? p.cash : p.bank) / m.price)));
}
export function trade(s, p, i, buy, n, cash = false) {
  const m = s.market[i];
  if (!Number.isInteger(i) || !m || !Number.isSafeInteger(n) || n < 0 || p.out ||
      typeof buy !== 'boolean' || closedMarket(s) || tradeLimit(m, buy)) return false;
  if (cash && (!buy || !n || !canSubscribe(s) || !companiesAt(s).includes(i) || p.id !== s.turn)) return false;
  const max = buy ? availableShares(s, p, i, cash) : p.shares[i];
  const qty = n || max;
  if (!qty || qty > max) return false;
  const total = qty * m.price, account = cash ? 'cash' : 'bank';
  p[account] += buy ? -total : total;
  p.basis[i] = buy ? p.basis[i] + total : Math.floor(p.basis[i] * (p.shares[i] - qty) / p.shares[i]);
  p.shares[i] += buy ? qty : -qty;
  if (buy) m.bought += qty;
  elect(s, i);
  if (cash) note(s, name(p) + '用现金 ' + total + ' 认购' + stocks[i] + ' ' + qty + ' 股');
  return true;
}
export const historyLimit = 10;
const changeFrom = (price, old) => Math.round(((price - old) * 100) / old);
export function openingMarket(seed) {
  // Reverse the walk from each fixed opening price on a separate random stream.
  const stream = { seed: ~seed >>> 0 };
  const sign = () => (random(stream, 2) ? 1 : -1);
  const first = sign();
  return [120, 80, 55, 165, 100, 210, 95, 65, 75, 130, 115, 90].map((price, i) => {
    const history = [price];
    // Guarantee both colours at the open and at least one reversal on each chart.
    const direction = i === 0 ? first : i === 1 ? -first : sign();
    const reversal = 2 + random(stream, 6);
    for (let day = 1; day <= 7; day++) {
      const move = day === 1 ? direction : day === reversal ? -direction : sign();
      const percent = move * (3 + random(stream, 6));
      history.unshift(Math.round((history[0] * 100) / (100 + percent)));
    }
    return { price, history, limit: 0, profit: 0, chair: null, issued: 20000 + i * 1000,
      float: 8000 + i * 500, quota: 1200 + i * 50, bought: 0, change: changeFrom(price, history.at(-2)), trend: 0 };
  });
}
// Reprice today's single candle from the previous close. A reversal restores the
// exact pre-card quote and never consumes another random draw.
function priceAt(m, old, percent) {
  m.price = Math.max(10, Math.min(100000, old + Math.trunc(old * percent / 100)));
  m.limit = Math.abs(percent) === 10 ? Math.sign(percent) : 0;
  m.change = changeFrom(m.price, old);
  m.history[m.history.length - 1] = m.price;
}
export const cardAllowed = (s, m) => !!m && !closedMarket(s) && !m.halted && !m.newsDay;
export function marketCard(m, direction) {
  if (m.byCard && m.trend * direction < 0) {
    if (m.natural) {
      Object.assign(m, m.natural);
      m.history[m.history.length - 1] = m.price;
    }
    m.trend = 0;
    delete m.natural;
    delete m.byCard;
    return false;
  }
  m.natural ??= { price: m.price, change: m.change, limit: m.limit };
  m.byCard = true;
  m.trend = 3 * direction;
  priceAt(m, m.history.at(-2) ?? m.natural.price, direction * 10);
  return true;
}
export function openMarket(s, cues = null) {
  if (s.day % 7 === 0) return;
  if (s.closeNext) {
    delete s.closeNext;
    s.closedDay = s.day;
    const text = '证券市场今日临时休市';
    note(s, text);
    if (cues && !cues.alert) cues.alert = { actor: 0, tag: '股市休市', text, fx: true, critical: true };
    return;
  }
  if (closedMarket(s)) return;
  delete s.closedDay;
  for (const m of s.market) {
    // Count a card day only if that session actually ran under the card.
    if (m.natural) {
      m.trend -= Math.sign(m.trend);
      delete m.natural;
      if (!m.trend) delete m.byCard;
    }
    delete m.newsDay;
    delete m.halted;
    if (m.haltNext) {
      delete m.haltNext;
      m.halted = true;
      continue;
    }
    const old = m.price;
    m.history = [...m.history, old].slice(-historyLimit);
    if (m.news) {
      priceAt(m, old, m.news * 10);
      m.newsDay = true;
      delete m.news;
    } else {
      priceAt(m, old, random(s, 21) - 10);
      if (m.trend) {
        m.byCard = true;
        m.natural = { price: m.price, change: m.change, limit: m.limit };
        priceAt(m, old, Math.sign(m.trend) * 10);
      }
    }
  }
}

export function service(s, i, amount) {
  // Clearing fees come from actual turnover. Transfers of principal are never income.
  const fee = amount > 0 && i !== firm.bank ? Math.floor(amount / 100) : 0;
  s.market[firm.bank].profit += fee;
  s.market[i].profit += amount - fee;
}
export function insure(s, p) {
  if (!canSubscribe(s) || !companiesAt(s).includes(firm.insurance) || p.insured) return false;
  const fee = leads(s, p, firm.insurance) ? 0 : 500;
  if (p.cash < fee) return false;
  p.cash -= fee;
  p.insured = true;
  service(s, firm.insurance, fee);
  note(s, name(p) + '投保住院险，花费 ' + fee + '，下次住院赔付 2000');
  return true;
}
