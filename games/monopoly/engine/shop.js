const query = new URL(import.meta.url).search;
const { cards, handCards, saleCards, tools, resale, deck } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { random, note, name, give, remove } = await import(new URL(`./base.js${query}`, import.meta.url).href);

const { firm, leads, service } = await import(new URL(`./market.js${query}`, import.meta.url).href);
const vehicle = (c) => ['机车','汽车'].includes(c);
const discountCost = (c) => Math.ceil(cards[c][1] / 2);
const discountResale = (c) => Math.floor(discountCost(c) * 9 / 10);
export const shopPrice = (s, p, c) => vehicle(c) && leads(s, p, firm.auto) ? discountCost(c) : cards[c][1];
export function sellPrice(s, p, c) {
  if (!vehicle(c)) return resale(c);
  if ((p.discounts?.[c] || 0) > 0 || leads(s, p, firm.auto)) return Math.min(resale(c), discountResale(c));
  return resale(c);
}
export function consumeDiscount(p, c, count = 1) {
  if (!vehicle(c) || !p.discounts?.[c]) return 0;
  const used = Math.min(p.discounts[c], count);
  p.discounts[c] -= used;
  if (!p.discounts[c]) delete p.discounts[c];
  if (!Object.keys(p.discounts).length) delete p.discounts;
  return used;
}
export function sellBatchValue(s, p, c, count) {
  if (!vehicle(c)) return resale(c) * count;
  if (leads(s, p, firm.auto)) {
    consumeDiscount(p, c, count);
    return Math.min(resale(c), discountResale(c)) * count;
  }
  const disc = consumeDiscount(p, c, count);
  return disc * Math.min(resale(c), discountResale(c)) + (count - disc) * resale(c);
}
export const restock = () => Object.fromEntries(saleCards.map((c) => [c, 6]));
export function enterShop(s) {
  const pool = handCards.filter((c) => s.stock[c]);
  const count = Math.min(pool.length, 6 + random(s, 10));
  s.shelf = {
    list: Array.from({ length: count }, () => pool.splice(random(s, pool.length), 1)[0])
      .concat(tools.filter((c) => s.stock[c])),
    bought: [],
  };
}
export function checkout(s, p, { type, card }) {
  if (!deck.includes(card)) return false;
  const company = vehicle(card) ? firm.auto : firm.shop;
  const price = shopPrice(s, p, card);
  if (type === 'sell') {
    const refund = sellPrice(s, p, card);
    if (!Number.isSafeInteger(p.points + refund) || !remove(p, card)) return false;
    consumeDiscount(p, card, 1);
    p.points += refund;
    service(s, company, -refund);
    note(s, name(p) + '出售「' + card + '」，换得 ' + refund + ' 点券');
  } else {
    if (type !== 'shop' || !s.shelf?.list.includes(card) || s.shelf.bought.includes(card) ||
        !s.stock[card] || p.points < price || !give(s, p, card)) return false;
    if (vehicle(card) && price < cards[card][1]) {
      p.discounts ??= {};
      p.discounts[card] = Math.min(9, (p.discounts[card] || 0) + 1);
    }
    s.shelf.bought.push(card);
    s.stock[card]--;
    p.points -= price;
    service(s, company, price);
    note(s, name(p) + '购入「' + card + '」，花费 ' + price + ' 点券');
  }
  return true;
}
