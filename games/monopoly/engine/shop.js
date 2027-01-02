const query = new URL(import.meta.url).search;
const { cards, handCards, saleCards, tools, resale, deck } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { random, note, name, give, remove } = await import(new URL(`./base.js${query}`, import.meta.url).href);

const { firm, leads, service } = await import(new URL(`./market.js${query}`, import.meta.url).href);
const vehicle = (c) => ['机车','汽车'].includes(c);
export const shopPrice = (s, p, c) => vehicle(c) && leads(s, p, firm.auto) ? Math.ceil(cards[c][1] / 2) : cards[c][1];
export const sellPrice = (s, p, c) => vehicle(c) ? Math.min(resale(c), Math.floor(shopPrice(s, p, c) * 9 / 10)) : resale(c);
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
    p.points += refund;
    service(s, company, -refund);
    note(s, name(p) + '出售「' + card + '」，换得 ' + refund + ' 点券');
  } else {
    if (type !== 'shop' || !s.shelf?.list.includes(card) || s.shelf.bought.includes(card) ||
        !s.stock[card] || p.points < price || !give(s, p, card)) return false;
    s.shelf.bought.push(card);
    s.stock[card]--;
    p.points -= price;
    service(s, company, price);
    note(s, name(p) + '购入「' + card + '」，花费 ' + price + ' 点券');
  }
  return true;
}
