const query = new URL(import.meta.url).search;
const { sites } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { stocks, cards, equipment } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { name, note, owned, items: possessions, quantity, give, remove } = await import(new URL(`./base.js${query}`, import.meta.url).href);
const { elect } = await import(new URL(`./market.js${query}`, import.meta.url).href);
const { value, canBid, closedMarket, tradeLimit } = await import(new URL(`./economy.js${query}`, import.meta.url).href);

export function partners(s) {
  if (s.pending || s.discards || s.phase !== 'ready' || s.turn || !canBid(s.players[0])) return [];
  return s.players.slice(1).filter(canBid);
}

// Only keys and quantities cross the UI boundary. Re-price against the current holdings.
export function inventory(s, p) {
  const items = [];
  for (const t of owned(s, p)) {
    const lot = s.plots[t.id];
    if (lot.loan || lot.closed) continue;
    const kind = lot.chain ? '连锁店' : lot.type === 'land' ? '住宅' : sites[lot.type];
    const term = lot.expires ? ' 剩' + (lot.expires - s.day) + '天' : '';
    const label = t.landmark + ' ' + (lot.level ? kind + lot.level + '级' : lot.type === 'plot' ? '已购未建' : '空地') + term;
    const price = lot.expires ? Math.floor(value(s, t) * Math.min(s.lease, lot.expires - s.day) / s.lease) : value(s, t);
    items.push({ key: 'plot:' + t.id, kind: 'plot', id: t.id, label, price, max: 1 });
  }
  if (!closedMarket(s)) p.shares.forEach((max, id) => {
    const m = s.market[id];
    if (max && !tradeLimit(m, true) && !tradeLimit(m, false))
      items.push({ key: 'stock:' + id, kind: 'stock', id, label: stocks[id], price: m.price, max });
  });
  for (const card of new Set(possessions(p))) {
    items.push({ key: 'card:' + card, kind: 'card', id: card, label: card, price: cards[card][1] * 40, max: 1 });
  }
  return items;
}

function line(s, p, item) {
  if (item === null) return { total: 0, label: '' };
  const asset = inventory(s, p).find((a) => a.key === item?.key);
  const qty = item?.qty;
  if (!asset || !Number.isSafeInteger(qty) || qty < 1 || qty > asset.max) return null;
  const total = asset.price * qty;
  if (!Number.isSafeInteger(total)) return null;
  const label = asset.label + (asset.kind === 'stock' ? ' × ' + qty + '股' : '');
  return { ...asset, qty, total, label };
}

// Positive cash goes from the human to the counterparty. A negative amount is an asking price.
export function evaluateExchange(s, { partner, give, take, cash }) {
  const me = s.players[0], peer = partners(s).find((p) => p.id === partner);
  if (!peer) return { error: '现在无法与这位对手交易' };
  const a = line(s, me, give), b = line(s, peer, take);
  if (!a || !b) return { error: '请核对资产和股数' };
  if (a.key === b.key) return { error: '请选两种不同的资产，或用现金买卖' };
  if (!Number.isSafeInteger(cash) || (!a.key && cash <= 0) || (!b.key && cash >= 0))
    return { error: '请核对付款方和整数金额' };
  if (cash > me.cash || -cash > peer.cash) return { error: '付款方现金不足' };
  for (const [item, recipient] of [[a, peer], [b, me]]) {
    if (item.kind === 'card' && equipment.includes(item.id) && quantity(recipient, item.id) >= 9)
      return { error: '接收方该道具已满 9 件' };
  }
  // A cash sale records the amount actually paid. For swaps, use the
  // counter-asset's quoted value plus the cash paid by the new holder.
  a.basis = Math.max(0, b.total - cash);
  b.basis = Math.max(0, a.total + cash);
  for (const [item, recipient] of [[a, peer], [b, me]]) {
    if (item.kind === 'stock' && (!Number.isSafeInteger(recipient.shares[item.id] + item.qty) ||
      !Number.isSafeInteger(recipient.basis[item.id] + item.basis))) return { error: '持股金额过大' };
  }
  if (![me.cash - cash, peer.cash + cash, a.total + cash].every(Number.isSafeInteger))
    return { error: '交易金额过大' };
  if (cash < 0 && peer.cash + cash < 1500 + Math.max(0, (peer.loanDebt || 0) - peer.bank))
    return { error: name(peer) + '想留些现金周转' };
  if (a.total + cash < b.total) return { error: name(peer) + '拒绝了报价，差 ' + (b.total - a.total) + ' 现金' };
  return { peer, a, b };
}

function deliver(s, from, to, item) {
  const { id, qty } = item;
  if (item.kind === 'plot') {
    delete s.plots[id].project;
    s.plots[id].owner = to.id;
  }
  if (item.kind === 'stock') {
    from.basis[id] = Math.floor(from.basis[id] * (from.shares[id] - qty) / from.shares[id]);
    from.shares[id] -= qty;
    to.shares[id] += qty;
    to.basis[id] += item.basis;
  }
}

export function exchange(s, command) {
  const { peer, a, b, error } = evaluateExchange(s, command);
  if (error) return false;
  const me = s.players[0], cash = command.cash;
  // Clear both outgoing slots before testing either recipient's capacity.
  if (a.kind === 'card') remove(me, a.id);
  if (b.kind === 'card') remove(peer, b.id);
  if (a.kind === 'card') give(s, peer, a.id);
  if (b.kind === 'card') give(s, me, b.id);
  deliver(s, me, peer, a);
  deliver(s, peer, me, b);
  for (const item of [a, b]) if (item.kind === 'stock') elect(s, item.id);
  me.cash -= cash;
  peer.cash += cash;
  const side = (item, amount) => [item.label, amount > 0 && amount + '现金'].filter(Boolean).join('和');
  note(s, '你用' + side(a, cash) + '向' + name(peer) + '换得' + side(b, -cash));
  s.offerDay = s.day;
  return true;
}
