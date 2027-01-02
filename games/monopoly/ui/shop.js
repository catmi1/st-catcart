const query = new URL(import.meta.url).search;
const { cards, saleCards, equipment, resale } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { items, quantity } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);
const { key } = await import(new URL(`./hud.js${query}`, import.meta.url).href);

export const categories = {
  走位: {
    遥控骰子: 'M5 4h14q2 0 2 2v13q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M7 8h.4M17 8h.4M12 12.5h.4M7 17h.4M17 17h.4',
    停留卡: 'M8 5v14M16 5v14M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0',
    转向卡: 'M9 4 3 10l6 6M3 10h10q7 0 7 6v4',
    机车:
      'M2 16a4 4 0 1 0 8 0 4 4 0 1 0-8 0M14 16a4 4 0 1 0 8 0 4 4 0 1 0-8 0M6 16l4-7h6l2 7M13 5h3l1 4M4 9h6',
    汽车: 'M3 17v-6l4-6h10l4 6v6H3ZM5 17v3m14-3v3M4 11h16M6 14h2m8 0h2',
    时光机: 'M4 6a10 10 0 1 1-1 9M4 2v6h6M12 6v6l4 3',
    传送机: 'M2 12h20M15 5l7 7-7 7M4 5v14',
    工程车: 'M2 16h15V9h-5l-2-5H5v9H2zM5 19h9M17 12l5-5v9h-5M6 9h6',
    机器娃娃: 'M12 2v3M7 7h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM9 11h.5M14.5 11h.5M9 15h6M4 12H2M22 12h-2M9 18v3M15 18v3',
  },
  攻防: {
    路障: 'M3 7h18v8H3zM6 15v5m12-5v5M4 14l5-6m1 6 5-6m1 6 4-5',
    乌龟卡: 'M3 14q0-9 8-9t8 9H3M19 14q5 0 3-5h-3M6 15l-2 4m11-4 2 4M8 6l-1 7m6-7 2 7',
    地雷: 'M3 17q1-9 9-9t9 9H3M12 8V3M6 9 3 6m15 3 3-3M2 20h20',
    定时炸弹: 'M3 14a7 7 0 1 0 14 0 7 7 0 1 0-14 0M13 7l2-3 3 3-2 2m2-6 2-1m0 5h2M10 10v4l3 1',
    飞弹: 'M6 14Q10 4 21 3q-1 11-11 15ZM7 12H2l5-5h4m1 10v5l5-5v-4M6 18l-3 3M14 9l1 1',
    抢夺卡: 'M4 10v9h16v-9M3 6h18v4H3zM12 6v13m-1-13Q3-2 5 6m8 0q8-8 6 0',
    嫁祸卡: 'M3 8h16l-4-4m6 12H5l4 4M19 8l-4 4M5 16l4-4',
    陷害卡: 'M4 3h16v18H4zM9 4v16M15 4v16M4 12h16',
    冬眠卡: 'M12 2v20M3 7l18 10M3 17 21 7M8 4l4 4 4-4M8 20l4-4 4 4',
    请神卡: 'M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3zM19 2v5m-2-3h5',
    送神卡: 'M3 6v14h13v-4M7 15 20 2m-9 0h9v9',
    梦游卡: 'M18 14a7 7 0 0 1-9-9 7.5 7.5 0 1 0 9 9ZM13 4h4l-4 5h4M17 9h3l-3 3h3',
    免罪卡: 'M12 2l8 4v6c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10V6l8-4ZM9 12l2 2 4-4',
    同盟卡: 'M7 11a4 4 0 1 1 6.4 3.2L12 15.5l-1.4-1.3A4 4 0 0 1 7 11Zm10 2a4 4 0 1 1-6.4-3.2L12 8.5l1.4 1.3A4 4 0 0 1 17 13Z',
    复仇卡: 'M13 2L4 14h7l-1 8 9-12h-7l1-8Z',
    核子飞弹: 'M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0M12 3a9 9 0 0 1 7.8 4.5l-4.2 2.4A4.2 4.2 0 0 0 12 7.8V3ZM4.2 7.5A9 9 0 0 1 12 3v4.8a4.2 4.2 0 0 0-3.6 2.1L4.2 7.5ZM12 21a9 9 0 0 1-7.8-4.5l4.2-2.4a4.2 4.2 0 0 0 7.2 0l4.2 2.4A9 9 0 0 1 12 21Z',
  },
  地产: {
    换地卡: 'M3 7h17l-4-4M21 17H4l4 4M6 10v4m12-4v4',
    换屋卡: 'M2 10l10-8 10 8M5 10v10h14V10M8 12h8l-3-3m3 7H8l3 3',
    拍卖卡: 'M4 21h16M3 11l9-9 6 6-9 9zM13 13l8 8',
    天使卡: 'M12 20Q2 18 2 5q9 2 10 9 1-7 10-9 0 13-10 15M8 3h8',
    恶魔卡: 'M3 2l5 5h8l5-5-1 14-8 6-8-6zM7 11l3 2m7-2-3 2',
    涨价卡: 'M3 20h18M6 15V9m6 6V3l-4 4m4-4 4 4m2 8v-5',
    购地卡: 'M2 11l10-8 10 8M5 10v11h14V10M12 11v7m-3-4h6',
    改建卡: 'M3 20V8l7-4v16M10 10h10v10M2 20h20M6 10v1m0 4v1m8-2h2',
    拆屋卡: 'M4 19 15 8m-4-4 3-2 8 8-3 3zM3 21h18',
    怪兽卡: 'M4 10 2 3l7 4h6l7-4-2 7v7l-8 5-8-5zM7 11l3 2m7-2-3 2m-4 4h4',
    查封卡: 'M4 10h16v11H4zM7 10V7a5 5 0 1 1 10 0v3M12 14v3',
    机器工人: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.1-3.1a5 5 0 0 1-6.9 6.9l-6.6 6.6a2.1 2.1 0 1 1-3-3l6.6-6.6a5 5 0 0 1 6.9-6.9z',
  },
  资本: {
    红卡: 'M3 19 10 12l4 3 7-10m-7 0h7v7',
    黑卡: 'M3 5l7 7 4-3 7 10m-7 0h7v-7',
    查税卡: 'M2 10a8 8 0 1 0 16 0 8 8 0 1 0-16 0m14 6 6 6M7 7l3 3 3-3m-3 3v4m-3-3h6',
    免费卡: 'M12 2 3 6v6q0 6 9 10 9-4 9-10V6ZM8 12l3 3 5-6',
    均贫卡: 'M3 6h18M12 3v18m-5 0h10M5 7l-4 8h8Zm14 0-4 8h8Z',
    均富卡: 'M3 18v-7l5 3 4-9 4 9 5-3v7zM4 21h16',
  },
};
const { shopPrice, sellPrice } = await import(new URL(`../engine/shop.js${query}`, import.meta.url).href);
const groups = Object.values(categories);
const groupNames = Object.keys(categories);
export function cardLabel(c, { showPrice = true, selling = false, ask } = {}) {
  const i = groups.findIndex((group) => Object.hasOwn(group, c));
  const price = ask ?? (selling ? resale(c) : cards[c][1]);
  const icon = `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="2"><path d="${groups[i][c]}"/></svg>`;
  const badge = showPrice ? `<strong>${selling || saleCards.includes(c) ? price + ' 券' : '非卖品'}</strong>` : `<strong class="mp-cat-tag">${groupNames[i]}</strong>`;
  return `<span class="mp-good" style="--mp-ink:var(--spa-seat-${i})">
    ${icon}<b>${c}</b>${badge}</span>`;
}
export function shop(s, ui, section, link = '') {
  const p = s.players[0], selling = ui.shelf === 2;
  const tabs = ['卡片', '道具', '出售换券'].map((tab, i) =>
    key('shelf', tab, i, i === ui.shelf ? 'mp-gold' : '')).join('');
  const list = selling ? [...new Set(items(p))]
    : (s.shelf?.list || []).filter((c) => equipment.includes(c) === (ui.shelf === 1));
  const item = (c) => {
    const count = quantity(p, c), sold = s.shelf?.bought.includes(c);
    const reason = selling ? '' : sold ? '本次已购' : equipment.includes(c) && count >= 9 ? '已满 9 件'
      : p.points < shopPrice(s, p, c) ? '点券不足' : '';
    const info = selling ? '持有 ×' + count : '库存 ' + s.stock[c] + (count ? ' · 有' + count : '');
    return key(selling ? 'sell' : 'shop', cardLabel(c, { selling, ask: selling ? sellPrice(s, p, c) : shopPrice(s, p, c) }) + '<small>' + cards[c][2] +
      '</small><span class="mp-stock-foot">' + info + (reason ? '<em>' + reason + '</em>' : '') + '</span>',
      c, ui.shopNotice === c ? 'mp-bought' : '', !!reason);
  };
  const banner = ui.shopNotice ? s.log[0] : selling ? '点选卖出一件，研究所道具也能回收' : '每格限购一次，每月补货';
  return section('道具屋 · ' + p.points + ' 点券',
    link + '<div class="mp-shop-banner">' + banner + '</div><div class="mp-cards mp-stock">' +
      (list.map(item).join('') || '<div class="mp-empty">暂无可选物品</div>') + '</div>',
    key('done', '离开道具屋', '', 'mp-primary'), 'mp-shop', '<div class="mp-seg">' + tabs + '</div>',
    'shop-' + ui.shelf, 'shop');
}
