const query = new URL(import.meta.url).search;
const { cards, handCards, saleCards, tools, resale, deck } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { random, note, name, give, remove } = await import(new URL(`./base.js${query}`, import.meta.url).href);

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
  if (type === 'sell') {
    if (!Number.isSafeInteger(p.points + resale(card)) || !remove(p, card)) return false;
    p.points += resale(card);
    note(s, name(p) + '出售「' + card + '」，换得 ' + resale(card) + ' 点券');
  } else {
    if (type !== 'shop' || !s.shelf?.list.includes(card) || s.shelf.bought.includes(card) ||
        !s.stock[card] || p.points < cards[card][1] || !give(s, p, card)) return false;
    s.shelf.bought.push(card);
    s.stock[card]--;
    p.points -= cards[card][1];
    note(s, name(p) + '购入「' + card + '」，花费 ' + cards[card][1] + ' 点券');
  }
  return true;
}
