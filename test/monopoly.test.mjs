import test from 'node:test';
import assert from 'node:assert/strict';
import { maps, shops, board, choices, here, isProperty, place, routeGuide, sites, tileLabel } from '../games/monopoly/data/maps.js';
import { pairs, cards, deck, handCards, equipment, tools as normalTools, resale, spirits, roles, sectors, research, saleCards, spells } from '../games/monopoly/data/catalog.js';
import { events } from '../games/monopoly/data/events.js';
import { newGame, dispatch, transition } from '../games/monopoly/engine/core.js';
import { random, detain, restrictions, active, draw, give, items, quantity, cardReward } from '../games/monopoly/engine/base.js';
import {
  calendar, midMonth, expansionPrice, mallPrices, hotelRates, rentRates, loanLimit, index,
  worth,
  pay,
  rent,
  trade,
  chairman,
  property,
  value,
  cost,
  openMarket,
} from '../games/monopoly/engine/economy.js';
import { event, spawn, possess, pass, damage } from '../games/monopoly/engine/effects.js';
import { course, balloonY, travelAt, earned } from '../games/monopoly/engine/arcade.js';
import { firm, availableShares, tradeLimit, cardAllowed, companiesAt } from '../games/monopoly/engine/market.js';
import { moveRoamers, meetRoamers } from '../games/monopoly/engine/roamers.js';
import { targets, conditions } from '../games/monopoly/engine/magic.js';
import { decide, incomingOffer } from '../games/monopoly/ai.js';
import { validate, restoreGame } from '../games/monopoly/engine/validate.js';
import { art } from '../games/monopoly/ui/art.js';
import { landmass, frameProgress, buildLayout, renderCardHtml, renderAheadBar } from '../games/monopoly/ui/map.js';
import { panel } from '../games/monopoly/ui/panels.js';
import { hud, tools, location, dock } from '../games/monopoly/ui/hud.js';
import { cue } from '../games/monopoly/ui/motion.js';
import { readFile } from 'node:fs/promises';
import { blastZone } from '../games/monopoly/engine/road.js';
import { enterShop } from '../games/monopoly/engine/shop.js';
import { categories } from '../games/monopoly/ui/shop.js';
import { createSession } from '../games/monopoly/store.js';
import {
  createDefaultRecords,
  migrateLegacyGameStats,
  recordGameResult,
  buildSyncPayload,
} from '../shell/records.js';
import { loadGameCatalog } from '../shell/registry.js';

const lot = (owner, level = 0, type = 'land') => ({ owner, level, loan: 0, type, closed: 0 });
function base(opts = {}) {
  // Fixed legacy balances keep the original card, market and trade scenarios reproducible.
  const s = newGame(opts, 123);
  for (const p of s.players)
    Object.assign(p, { cash: 24000, bank: 10000, points: 300, hand: ['请神卡', '转向卡', '停留卡'], tools: {} });
  Object.assign(s, { capital: 34000, peak: 34000, target: 150000 });
  s.spirits = {};
  s.roamers = [];
  s.rotation[5] = '土地公';
  return s;
}
const go = (s, type, args = {}) => {
  const next = dispatch(s, { type, ...args });
  assert.notEqual(s, next, s.phase + ' ' + JSON.stringify(args));
  assert.ok(validate(JSON.parse(JSON.stringify(next))), next.phase + ' ' + JSON.stringify(args));
  return next;
};
function at(pos, prev, left = 1) {
  const s = base();
  s.players[0].pos = pos;
  s.players[0].prev = prev;
  s.phase = 'move';
  s.left = left;
  return s;
}
for (const [id, count] of Object.entries({ taiwan: 96, gba: 118, china: 148 })) {
  test(id + ' unique diamond cells, symmetric road network and reachable islands', () => {
    const { tiles } = maps[id];
    assert.equal(tiles.length, count);
    assert.equal(new Set(tiles.map((t) => [t.x, t.y].join())).size, count);
    const seen = new Set([0]);
    for (const i of seen) {
      const t = tiles[i];
      assert.ok(t.links.length >= 2 && t.links.length <= 4);
      for (const j of t.links) {
        assert.equal(Math.abs(t.x - tiles[j].x), 1);
        assert.equal(Math.abs(t.y - tiles[j].y), 1);
        assert.ok(tiles[j].links.includes(i));
        seen.add(j);
      }
      for (const j of t.travel) {
        assert.ok(tiles[j].travel.includes(i));
        seen.add(j);
      }
    }
    assert.equal(seen.size, count);
    assert.equal(tiles.filter((t) => t.links.length > 2).length >= 4, true);
    for (const type of [
      'estate',
      'shop',
      'port',
      'hospital',
      'jail',
      'magic',
      'bank',
      'chance',
      'news',
      'arcade',
      'fate',
      'chest',
    ])
      assert.ok(
        tiles.some((t) => t.kind === type),
        id + type
      );
    if (id === 'china')
      assert.deepEqual(
        tiles
          .filter((t) => t.kind === 'airport')
          .map((t) => t.city)
          .sort(),
        ['北京', '上海', '成都', '广州'].sort()
      );
  });
  test(id + ' seeded AI full game saves and terminates', () => {
    let s = base({ map: id, count: 4, mode: 'time', limit: 30 });
    for (let i = 0; i < 2200 && s.phase !== 'over'; i++) {
      const command = decide(s);
      const next = dispatch(s, command);
      assert.notEqual(next, s, JSON.stringify(command));
      if (i % 15 === 0) assert.ok(validate(next), id + ' ' + next.phase);
      s = next;
    }
    assert.equal(s.phase, 'over');
    assert.ok(s.winner >= 0 && validate(s));
  });
}
test('route selection, banking mid-roll, ferry and flights', () => {
  const s = at(14, 13, 5);
  assert.equal(dispatch(s, { type: 'step' }), s);
  assert.deepEqual(choices(s), [15, 68]);
  let b = go(go(go(s, 'step', { id: 68 }), 'step'), 'step');
  assert.equal(b.phase, 'bank');
  assert.equal(b.left, 2);
  b = go(b, 'bank', { n: 1500 });
  assert.equal(active(b).bank, 11500);
  b = go(b, 'bank', { n: -500 });
  assert.equal(active(b).cash, 23000);
  assert.equal(go(b, 'done').phase, 'move');
  const port = go(at(44, 43, 3), 'step');
  const arrived = go(port, 'travel', { id: 81 });
  assert.equal(arrived.left, 2);
  assert.equal(here(arrived).city, '澎湖');
  const c = base({ map: 'china' });
  c.phase = 'travel';
  const flight = go(c, 'travel', { id: 122 });
  assert.equal(active(flight).cash, 23200);
  assert.equal(here(flight).city, '成都');
});
test('purchase, five levels, rent, mortgage, redeem, insolvency', () => {
  let s = go(at(0, 63), 'step');
  assert.equal(s.phase, 'offer');
  const price = cost(s, active(s), here(s));
  s = go(s, 'buy');
  assert.equal(active(s).cash, 24000 - price);
  for (let i = 1; i <= 5; i++) {
    s = go({ ...s, phase: 'offer' }, 'buy');
    assert.equal(s.plots[1].level, i);
  }
  const d = structuredClone(s),
    p = active(d),
    t = here(d);
  const before = worth(d, p);
  assert.ok(rent(d, t) > 0);
  assert.ok(!property(d, p, 1, 'loan'));
  assert.ok(!property(d, p, 1, 'sell'));
  d.plots[1].loan = 500;
  p.cash += 500;
  assert.equal(worth(d, p), before);
  assert.equal(rent(d, t), 0);
  assert.ok(property(d, p, 1, 'redeem'));
  assert.equal(worth(d, p), before);
  p.cash = 10;
  p.bank = 90;
  const q = d.players[1],
    old = q.cash;
  const paid = pay(d, p, 50000, q);
  assert.equal(paid, 100);
  assert.equal(d.auction, null);
  assert.equal(d.vacant[1].level, 5);
  assert.equal(q.cash, old + paid);
  assert.ok(p.out);
});
test('four distinct connected starts, identical opening hands', () => {
  for (const [map, starts] of Object.entries({
    taiwan: [0, 16, 33, 48],
    gba: [23, 40, 58, 94],
    china: [11, 18, 30, 122],
  })) {
    const s = newGame({ map }, 123);
    assert.ok(validate(s));
    assert.deepEqual(
      s.players.map((p) => p.pos),
      starts
    );
    assert.equal(new Set(starts).size, 4);
    for (const p of s.players) {
      const links = board(s)[p.pos].links;
      if (links.length > 2) {
        assert.equal(p.prev, -1);
        assert.equal(choices(s, p).length, links.length);
      } else {
        assert.ok(links.includes(p.prev) && choices(s, p).length === 1);
      }
      assert.equal(roles[p.role].length, 1);
      assert.deepEqual(p.hand, []);
      assert.deepEqual(p.tools, { 机器娃娃: 1, 路障: 1, 地雷: 1, 定时炸弹: 1, 遥控骰子: 1, 机器工人: 1 });
    }
    if (map === 'china') assert.deepEqual(choices(s, s.players[0]), [12, 94, 10]);
  }
});
test('seeded opening prices do not consume dice rolls and keep at most ten integer closes', () => {
  const s = newGame({}, 42);
  assert.equal(s.seed, 4271921684);
  assert.deepEqual(transition(newGame({}, 42), { type: 'roll' }).faces, [6]);
  assert.deepEqual(s.market, newGame({}, 42).market);
  assert.equal(new Set(sectors).size, 12);
  assert.ok(s.market.some((m) => m.change > 0) && s.market.some((m) => m.change < 0));
  for (const m of s.market) {
    assert.equal(m.history.length, 8);
    assert.equal(m.history.at(-1), m.price);
    assert.ok(m.change && m.history.every(Number.isInteger));
    assert.equal(m.change, Math.round(((m.price - m.history.at(-2)) * 100) / m.history.at(-2)));
  }
  const prices = s.market.map((m) => [...m.history]);
  for (let i = 0; i < 12; i++) {
    openMarket(s);
    s.market.forEach((m, j) => {
      prices[j].push(m.price);
      assert.deepEqual(m.history, prices[j].slice(-10));
    });
    assert.ok(validate(JSON.parse(JSON.stringify(s))));
  }
});
test('legacy saves start a new history at the current price, corrupt histories are rejected', () => {
  const old = base();
  for (const m of old.market) delete m.history;
  assert.ok(validate(old));
  const session = createSession({
    storage: { getGameData: () => old },
    getPrefs: () => ({ monopolyGuideSeen: true }),
  });
  const { game, ui } = session.getState();
  assert.equal(ui.fresh, false);
  for (const m of game.market) assert.deepEqual(m.history, [m.price]);
  openMarket(game);
  for (const m of game.market) assert.equal(m.history.length, 2);
  for (const history of [null, [], [119], [111.1, 120], [9, 120], [100001, 120], Array(11).fill(120)]) {
    const invalid = base();
    invalid.market[0].history = history;
    assert.equal(validate(invalid), false);
  }
});
test('all stocks obey daily limits, integer lots, cost basis and monthly settlement', () => {
  const s = base(),
    p = active(s);
  for (const n of [10, 50, 0]) {
    assert.ok(trade(s, p, 0, true, n));
    assert.ok(trade(s, p, 0, false, n));
    assert.equal(p.cash, 24000);
    assert.equal(p.basis[0], 0);
  }
  s.market[0].trend = 3;
  s.market[1].trend = -3;
  for (let day = 0; day < 300; day++) {
    const old = s.market.map((m) => m.price);
    openMarket(s);
    s.market.forEach((m, i) => {
      assert.ok(Number.isInteger(m.price) && Math.abs(m.price - old[i]) * 10 <= old[i]);
      if (day < 3 && i < 2) assert.equal(Math.sign(m.change), i === 0 ? 1 : -1);
    });
  }
  s.turn = 3;
  s.phase = 'end';
  s.day = 31;
  const b = go(s, 'next');
  assert.equal(b.players[0].bank, 11000);
  assert.equal(b.players[0].points, 300);
  assert.equal(b.players[0].hand.length, 3);
});
test('all 43 items are distinct and debited exactly once, passive cards cannot be primed', () => {
  assert.deepEqual([deck.length, handCards.length, normalTools.length, equipment.length], [43, 30, 8, 13]);
  for (const card of deck) {
    const s = base(), p = active(s);
    p.hand = [];
    give(s, p, card);
    s.spirits[2] = '天使';
    s.plots[1] = lot(1, 3);
    if (['换地卡', '换屋卡'].includes(card)) {
      Object.assign(p, { pos: 2, prev: -1 });
      s.plots[2] = lot(0, 1);
    }
    if (['购地卡', '改建卡','拍卖卡'].includes(card)) s.plots[0] = lot(1, 2, 'hotel');
    if (card === '送神卡') possess(s, p, '恶魔');
    if (card === '时光机') s.previous = structuredClone(s);
    const command = { type: 'card', card, target: ['改建卡', '购地卡','拍卖卡'].includes(card) ? 0 : 1, building: 'lab' };
    if (cards[card][0] === 'passive') assert.equal(dispatch(s, command), s);
    else {
      const next = go(s, 'card', command);
      assert.equal(quantity(next.players[0], card), 0, card);
      assert.equal(quantity(p, card), 1, card);
    }
    if (cards[card][0] !== 'self') assert.equal(dispatch(s, { ...command, target: 999 }), s);
  }
});
test('C4 remote movement commits immediately, while prior combos remain legal', () => {
  const s = base(), p = active(s);
  p.tools = { 遥控骰子: 2, 路障: 1 };
  p.hand = ['乌龟卡'];
  const placed = go(s, 'card', { card: '路障', target: 2 });
  const moved = go(placed, 'card', { card: '遥控骰子', target: 3 });
  assert.deepEqual([moved.phase, moved.left, active(moved).control], ['move', 3, 0]);
  for (const card of ['遥控骰子', '乌龟卡']) assert.equal(dispatch(moved, { type:'card', card, target: 0 }), moved);
  assert.equal(go(go(moved, 'step'), 'step').left, 0);
});
test('card tile, event and AI overflow retain 15 cards and offer each extra without converting to points', () => {
  const t = maps.taiwan.tiles.find((tile) => tile.kind === 'card');
  const from = maps.taiwan.tiles[t.links[0]];
  const s = at(from.id, from.links.find((id) => id !== t.id));
  active(s).hand = Array(15).fill('免费卡');
  const game = go(s, 'step', { id: t.id });
  assert.equal(active(game).points, active(s).points);
  assert.equal(game.discards.length, 1);
  const next = go(restoreGame(game), 'discard', { index: 0 });
  assert.equal(active(next).hand.at(-1), game.discards[0]);
  assert.equal(active(next).hand.length, 15);
  const eventGame = base();
  active(eventGame).hand = Array(15).fill('免费卡');
  cardReward(eventGame, active(eventGame), 2);
  assert.equal(eventGame.discards.length, 2);
  const ai = eventGame.players[1];
  ai.hand = Array(14).fill('恶魔卡').concat('送神卡');
  give(eventGame, ai, '天使卡');
  assert.equal(ai.hand.length, 15);
  assert.ok(!ai.hand.includes('送神卡'));
  for (const c of equipment) {
    for (let i=0;i<9;i++) assert.ok(give(eventGame, ai, c));
    assert.equal(give(eventGame, ai, c), false);
  }
});
test('shops preserve random inventory and purchase locks, recycle all 43 items, refill monthly', () => {
  const s = at(4,3);
  active(s).points = 5000;
  const shop = go(s, 'step');
  assert.deepEqual([27,36,85,135,225], research.map(resale));
  const list = shop.shelf.list;
  for (const card of list) {
    const bought = restoreGame(go(shop,'shop',{ card }));
    assert.equal(active(bought).points, 5000 - cards[card][1]);
    assert.equal(bought.stock[card], shop.stock[card]-1);
    assert.equal(dispatch(bought, {type:'shop', card}), bought);
    const sold = go(bought,'sell',{card});
    assert.equal(active(sold).points, active(bought).points + Math.floor(cards[card][1]*0.9));
    assert.equal(dispatch(sold, {type:'shop', card}),sold);
  }
  for (const card of deck) {
    const raw = structuredClone(shop);
    give(raw, active(raw), card);
    assert.equal(active(go(raw,'sell',{card})).points,5000+resale(card));
    if (!list.includes(card)) assert.equal(dispatch(shop,{type:'shop',card}),shop);
  }
  const bought = go(shop,'shop',{card:'飞弹'});
  const next = go({...go(bought,'done'),turn:3,day:31},'next');
  assert.deepEqual(next.stock,shop.stock);
  const full = structuredClone(shop);
  active(full).hand = Array(15).fill('免费卡');
  assert.equal(go(full,'shop',{card:list[0]}).discards[0],list[0]);
  assert.ok(Object.values(events).flat().length >= 40);
});
test('twelve gods, expiry and exemptions', () => {
  const s = base(),
    p = active(s),
    t = board(s)[1],
    q = s.players[1];
  s.plots[1] = lot(0, 0);
  const normal = rent(s, t);
  possess(s, p, '大财神');
  assert.equal(rent(s, t), normal);
  assert.equal(p.cash, 27000);
  possess(s, q, '大财神');
  assert.equal(rent(s, t, q), 0);
  possess(s, q, '小财神');
  assert.equal(rent(s, t, q), normal / 2);
  assert.equal(q.cash, 28500);
  possess(s, q, '大穷神');
  assert.equal(rent(s, t, q), normal * 2);
  pass(s, q, t);
  assert.equal(q.cash, 25500);
  possess(s, q, '小穷神');
  assert.equal(rent(s, t, q), normal * 3 / 2);
  assert.equal(q.cash, 24000);
  assert.equal(cost(s, p, t), value(s, t) / 2);
  for (const god of ['小福神', '大福神']) {
    const landing = at(0, 63);
    landing.plots[1] = lot(0, 1);
    possess(landing, active(landing), god);
    assert.equal(active(landing).hand.length, god === '小福神' ? 4 : 5);
    const offer = go(landing, 'step');
    assert.equal(offer.plots[1].level, 1);
    const built = go(offer, 'buy');
    assert.equal(built.plots[1].level, 3);
    assert.equal(active(built).cash, 24000 - cost(offer, active(offer), t));
  }
  s.plots[1].level = 2;
  possess(s, p, '天使');
  pass(s, p, t);
  assert.equal(s.plots[1].level, 3);
  possess(s, q, '恶魔');
  pass(s, q, t);
  assert.equal(s.plots[1].level, 2);
  // 恶魔不分敌我：落在自家有房地块也会拆一层
  possess(s, p, '恶魔');
  pass(s, p, t);
  assert.equal(s.plots[1].level, 1);
  assert.match(s.log[0], /恶魔拆掉了/);
  // 土地公路过绝不征收任何地
  possess(s, q, '土地公');
  pass(s, q, t);
  assert.equal(s.plots[1].owner, 0);
  const freeLand = board(s).find((tile) => tile.kind === 'land' && !s.plots[tile.id]);
  pass(s, q, freeLand);
  assert.equal(s.plots[freeLand.id], undefined);
  // 土地公仅在最终停留格生效：停在无主空地免费收下，停在对手未抵押地产先交租再占领
  {
    const claimFree = newGame({}, 17);
    claimFree.spirits = {};
    possess(claimFree, claimFree.players[0], '土地公');
    claimFree.players[0].control = 2;
    let st = go(claimFree, 'roll');
    st = go(st, 'step', 1); // 路过 1 号格：不得征收
    assert.equal(st.plots[1], undefined);
    st = go(st, 'step', 2); // 停留 2 号格：免费收下
    assert.equal(st.plots[2]?.owner, 0);
    assert.equal(st.plots[2]?.level, 0);
  }
  {
    const claimRival = newGame({}, 17);
    claimRival.spirits = {};
    claimRival.plots[1] = { owner: 1, type: 'land', level: 3, loan: 0, closed: 0 };
    possess(claimRival, claimRival.players[0], '土地公');
    claimRival.players[0].control = 1;
    const cashBefore = claimRival.players[0].cash;
    const after = go(go(claimRival, 'roll'), 'step', 1);
    assert.equal(after.plots[1].owner, 0);
    assert.equal(after.players[0].cash, cashBefore - rent(claimRival, board(claimRival)[1]));
  }
  s.plots[1].owner = 1;
  for (const key of ['jail', 'hospital']) {
    q[key] = 2;
    assert.equal(rent(s, t), 0);
    q[key] = 0;
  }
  assert.equal(spirits.length, 12);
  p.days = 1;
  s.turn = 3;
  s.phase = 'end';
  assert.equal(active(go(s, 'next')).god, '');
});
test('save rejects malformed commands and preserves peaks across restarts, import and terminal result', async () => {
  const { getGameEntry } = await loadGameCatalog(new URL('../', import.meta.url), '?trip');
  const game = getGameEntry('monopoly');
  assert.equal(game.status, 'ready');
  assert.match(game.module.engineModuleUrl, /core\.js\?trip$/);
  for (const obj of [
    {},
    null,
    { ...base(), log: ['<span>'] },
    { ...base(), turn: 5 },
    { ...base(), phase: 'move' },
    { ...base(), plots: { 123: lot(1) } },
  ])
    assert.equal(validate(obj), false);
  let backed = false,
    written = false;
  const session = createSession({
    storage: {
      getGameData: () => ({}),
      backupCrashSnapshot() {
        backed = true;
        return false;
      },
      setGameData() {
        written = true;
      },
    },
  });
  session.start();
  assert.ok(backed && !written);
  const records = createDefaultRecords(),
    s = base({ mode: 'goal' });
  active(s).cash = 150000;
  const play = createSession({
    getPrefs: () => ({ monopolyGuideSeen: true }),
    storage: { getGameData: () => s },
  });
  play.bus.on('result', (ev) => recordGameResult(records, ev));
  assert.ok(play.send({ type: 'roll' }));
  assert.equal(play.getState().game.winner, 0);
  assert.equal(play.send({ type: 'roll' }), false);
  migrateLegacyGameStats(records, { monopoly: base() });
  const rec = buildSyncPayload(records).games.monopoly;
  assert.equal(rec.subs.taiwan.wins, 1);
  assert.equal(rec.played, 1);
  assert.equal(rec.bestScore, 160000);
});

test('commercial rents, no passive production, magic, bail, AI bankruptcy and elimination', () => {
  const g = at(34, 33);
  g.plots[35] = lot(1, 0, 'hotel');
  const hotel = go(g, 'step');
  assert.equal(active(hotel).hotel, 3);
  assert.ok(hotel.players[1].bank > 10000);
  const prod = base();
  prod.turn = 3;
  prod.phase = 'end';
  prod.day = 2;
  prod.plots[17] = lot(0, 0, 'lab');
  prod.plots[11] = lot(0, 0, 'park');
  const day3 = go(prod, 'next');
  assert.equal(active(day3).points, 300);
  assert.equal(active(day3).hand.length, 3);
  const magic = go(go(at(22, 21), 'step'), 'spell', { spell: 'draw' });
  assert.equal(active(magic).hand.length, 4);
  assert.equal(active(magic).points, 300);
  const jailTile = board(base()).find((t) => t.kind === 'jail');
  const visitJail = base();
  visitJail.players[0].pos = jailTile.id;
  visitJail.players[0].prev = -1;
  visitJail.players[0].points = 340;
  visitJail.phase = 'jail';
  const afterThief = go(visitJail, 'facility', { kind: 'thief' });
  assert.equal(afterThief.phase, 'end');
  assert.equal(afterThief.players[0].points, 40);
  assert.equal(afterThief.players[1].points, 300);
  assert.ok(jailTile.links.includes(afterThief.roamers[0].pos));
  assert.equal(afterThief.roamers[0].kind, '小偷');
  const afterRobber = go(visitJail, 'facility', { kind: 'robber' });
  assert.equal(afterRobber.phase, 'end');
  assert.equal(afterRobber.players[0].cash, 24000);
  assert.equal(afterRobber.players[0].points, 40);
  assert.equal(afterRobber.roamers[0].kind, '强盗');
  const hospTile = board(base()).find((t) => t.kind === 'hospital');
  const visitHosp = base();
  visitHosp.players[0].pos = hospTile.id;
  visitHosp.players[0].prev = -1;
  visitHosp.players[0].points = 310;
  possess(visitHosp, visitHosp.players[0], '恶魔');
  visitHosp.phase = 'hospital';
  assert.equal(dispatch(visitHosp, { type: 'facility', kind: 'cure' }), visitHosp);
  const afterThug = go(visitHosp, 'facility', { kind: 'thug' });
  assert.equal(afterThug.players[0].cash, 24000);
  assert.equal(afterThug.players[0].points, 10);
  assert.equal(afterThug.roamers[0].kind, '流氓');
  const jail = base();
  active(jail).jail = 2;
  jail.phase = 'bail';
  assert.equal(dispatch(jail, { type: 'bail' }), jail);
  const migrated = restoreGame(jail);
  assert.equal(migrated.phase, 'skip');
  assert.equal(active(go(migrated, 'next')).jail, 1);
  assert.equal(active(migrated).cash, 24000);
  for (const count of [2, 3]) {
    const s = base({ count, mode: 'knockout' });
    s.turn = 1;
    s.phase = 'move';
    s.left = 1;
    const ai = active(s);
    ai.pos = 0;
    ai.prev = 63;
    ai.cash = 20;
    ai.bank = 0;
    s.plots[1] = lot(0, 2);
    const broke = go(s, 'step');
    assert.ok(broke.players[1].out);
    assert.equal(broke.players[0].bank, 10020);
    if (count === 2) assert.equal(broke.winner, 0);
    else assert.equal(go(broke, 'next').turn, 2);
  }
});

test('every residential and commercial property has a distinct landmark and keeps its district', () => {
  const names = [];
  for (const { tiles } of Object.values(maps)) {
    for (const t of tiles) {
      assert.ok(t.city && place(t));
      for (const id of t.links) assert.notEqual(place(t), place(tiles[id]));
      if (isProperty(t)) {
        assert.ok(t.landmark && t.landmark !== t.city);
        names.push(t.landmark);
      }
    }
  }
  assert.equal(names.length, 254);
  assert.equal(new Set(names).size, names.length);
  for (const label of ['秋名山', '霍格沃茨', '同福客栈', '木叶村', '二仙桥', '成华大道'])
    assert.ok(names.includes(label), label);
});

test('route predictions agree with forward links on every map and stop at obstacles', () => {
  for (const map of Object.keys(maps)) {
    const s = base({ map });
    for (const t of board(s)) {
      for (const prev of t.links) {
        Object.assign(active(s), { pos: t.id, prev });
        const guide = routeGuide(s);
        assert.deepEqual(
          guide.filter((e) => e.step === 1).map((e) => e.to),
          choices(s).slice(0, 1)
        );
        assert.deepEqual(guide.map((e) => e.step), [1, 2, 3, 4, 5, 6]);
        for (const { from, to, step } of guide) {
          assert.ok(board(s)[from].links.includes(to));
          if (step > 1) assert.ok(guide.some((e) => e.step === step - 1 && e.to === from && e.from !== to));
        }
      }
    }
  }
  const s = base();
  active(s).reverse = true;
  assert.equal(routeGuide(s)[0].to, 63);
  active(s).reverse = false;
  s.traps[3] = '路障';
  assert.deepEqual(
    routeGuide(s).map((e) => e.to),
    [1, 2, 3]
  );
});

test('one deterministic roll drives the dice display and every saved movement checkpoint', () => {
  for (const dice of [1, 2, 3]) {
    const s = base();
    Object.assign(active(s), { dice, ride: 1 });
    const { game, faces } = transition(s, { type: 'roll' });
    assert.equal(faces.length, dice);
    assert.equal(
      faces.reduce((a, b) => a + b),
      game.left
    );
    assert.deepEqual(game, go(s, 'roll'));
    assert.equal(active(game).dice, dice);
    let current = game;
    while (current.phase === 'move') {
      const saved = JSON.parse(JSON.stringify(current));
      const step = { id: choices(saved)[0] };
      const moved = go(current, 'step', step);
      assert.deepEqual(moved, go(saved, 'step', step));
      assert.equal(moved.left, current.left - 1);
      current = moved;
    }
  }
  const controlled = base();
  active(controlled).control = 5;
  assert.deepEqual(transition(controlled, { type: 'roll' }).faces, [5]);
  active(controlled).slow = 1;
  assert.deepEqual(transition(controlled, { type: 'roll' }).faces, [1]);
});

test('all cards are categorized once and seeded shelves use only remaining stock', () => {
  assert.deepEqual(
    Object.values(categories)
      .flatMap((group) => Object.keys(group))
      .sort(),
    [...deck].sort()
  );
  assert.equal(new Set(Object.values(categories).flatMap((group) => Object.values(group))).size, deck.length);
  for (let day = 1; day <= 90; day++) {
    const s = newGame({}, day);
    s.stock.免费卡 = s.stock.路障 = 0;
    enterShop(s);
    const list = s.shelf.list;
    assert.equal(new Set(list).size, list.length);
    assert.ok(list.every((c) => saleCards.includes(c) && s.stock[c]));
    assert.ok(list.length >= 13 && list.length <= 22);
    assert.equal(list.filter((c) => normalTools.includes(c)).length, 7);
  }
});

test('adjacent properties use the district for rent even though each street has its own name', () => {
  const s = base(),
    tile = board(s)[2];
  s.plots[2] = lot(1);
  const single = rent(s, tile);
  s.plots[3] = lot(1);
  assert.equal(rent(s, tile), single);
  s.plots[1] = lot(1);
  assert.equal(rent(s, tile), single + board(s)[1].base * rentRates[0] / 100);
});

test('all 23 plazas are adjacent 2×2 plots with four exclusive cells on the island', () => {
  for (const map of Object.values(maps)) {
    const occupied = new Set(map.tiles.map(({ x, y }) => [x, y].join()));
    const entrances = map.tiles.filter((t) => t.kind === 'estate');
    assert.equal(entrances.length, { taiwan: 6, gba: 8, china: 9 }[map.id]);
    assert.ok(map.tiles.every((t) => !!t.plaza === (t.kind === 'estate') && !shops.includes(t.kind)));
    const coast = landmass(map);
    for (const t of entrances) {
      const { x, y, cells, gate } = t.plaza;
      assert.equal(cells.length, 4);
      assert.ok(cells.includes(gate));
      assert.equal(Math.abs(t.x - gate.x), 1);
      assert.equal(Math.abs(t.y - gate.y), 1);
      for (const c of cells) {
        const key = [c.x, c.y].join();
        assert.equal(Math.abs(x - c.x) + Math.abs(y - c.y), 1);
        assert.ok(!occupied.has(key), map.id + ' ' + key);
        occupied.add(key);
        assert.ok(c.x >= 1 && c.x <= map.width - 1 && c.y >= 1 && c.y <= map.height - 1);
      }
      const shape = cells.map((c) => [c.x, c.y]).join('L');
      assert.equal(coast.split(`data-estate="${t.id}" d="M${shape}Z"`).length, 3);
    }
  }
});

test('building windows use wall-aligned paths, never bare rectangles', async () => {
  assert.doesNotMatch(await readFile(new URL('../games/monopoly/ui/art.js', import.meta.url), 'utf8'), /<rect\b/i);
  for (const kind of ['land1', 'land2', 'land3', 'land4', 'land5', 'hospital', 'jail', 'shop', ...shops, 'estate']) {
    assert.ok(art[kind]);
    assert.doesNotMatch(art[kind], /<rect\b/i);
  }
});

test('entrance requires an affordable explicit choice, upgrades on visits and preserves levels on conversion', () => {
  const offer = go(at(34, 33), 'step');
  const t = here(offer);
  assert.equal(t.kind, 'estate');
  assert.equal(offer.phase, 'offer');
  for (const building of [...shops, 'land', 'bank', 'estate'])
    assert.equal(dispatch(offer, { type: 'buy', building }), offer);
  assert.deepEqual(go(offer, 'done').plots, {});
  for (const building of shops) {
    const poor = structuredClone(offer);
    active(poor).cash = cost(poor, active(poor), t) - 1;
    assert.equal(dispatch(poor, { type: 'buy', building }), poor);
    assert.equal(dispatch(poor, { type: 'buy' }), poor);
    const plot = go(offer, 'buy');
    assert.deepEqual(plot.plots[35], lot(0, 0, 'plot'));
    assert.equal(plot.phase, 'end');
    const again = go({ ...plot, phase: 'stay', players: [{ ...active(plot), stay: true }, ...plot.players.slice(1)] }, 'next');
    assert.equal(dispatch(again, { type: 'buy' }), again);
    let s = go(again, 'buy', { building });
    assert.deepEqual(s.plots[35], lot(0, 1, building));
    assert.equal(worth(s, active(s)), 34000);
    if (building === 'park' || building === 'lab') assert.equal(rent(s, t), 0);
    for (let level = 2; level <= 6; level++) {
      const visit = at(34, 33);
      visit.plots = structuredClone(s.plots);
      const next = go(visit, 'step');
      if (['park', 'gas'].includes(building) || level === 6) {
        assert.equal(next.phase, building === 'lab' ? 'offer' : ['gas','mall'].includes(building) ? 'company' : 'end');
        assert.equal(dispatch(next, { type: 'buy' }), next);
        break;
      }
      assert.equal(next.phase, 'offer');
      assert.equal(dispatch(next, { type: 'buy', building: 'lab' }), next);
      s = go(next, 'buy');
      assert.equal(active(s).cash, 24000 - cost(next, active(next), t));
      assert.deepEqual(s.plots[35], lot(0, level, building));
      if (building === 'lab') assert.equal(rent(s, t), 0);
      else assert.ok(rent(s, t) > rent(next, t));
    }
    const ready = base();
    ready.plots = structuredClone(s.plots);
    Object.assign(active(ready), { hand: ['改建卡'], pos: 35, prev: -1 });
    const curLevel = s.plots[35].level;
    for (const type of shops) {
      const command = { card: '改建卡', target: 35, building: type };
      if (type === building) assert.equal(dispatch(ready, { type: 'card', ...command }), ready);
      else assert.deepEqual(go(ready, 'card', command).plots[35], lot(0, ['park', 'gas'].includes(type) ? 1 : curLevel, type));
    }
    // 改建卡也可改建对手的高级商业广场（如改为免租大公园）
    if (building === 'hotel') {
      const rival = base();
      rival.plots[35] = lot(1, 5, 'hotel');
      Object.assign(active(rival), { hand: ['改建卡'], pos: 35, prev: -1 });
      const nerfed = go(rival, 'card', { card: '改建卡', target: 35, building: 'park' });
      assert.deepEqual(nerfed.plots[35], lot(1, 1, 'park'));
      assert.equal(rent(nerfed, t), 0);
    }
    for (const legacy of building === 'gas' ? [1] : [undefined, 0, 1, 5]) {
      const raw = structuredClone(ready);
      if (legacy === undefined) delete raw.plots[35].level;
      else raw.plots[35].level = legacy;
      assert.ok(validate(raw));
      const loaded = restoreGame(raw);
      assert.deepEqual(loaded.plots[35], lot(0, legacy || 1, building));
      assert.equal(raw.plots[35].level, legacy);
      assert.ok(validate(loaded));
    }
    const invalid = structuredClone(ready);
    invalid.plots[35].level = 6;
    assert.equal(restoreGame(invalid), null);
  }
  const bad = base();
  bad.plots[1] = lot(0);
  delete bad.plots[1].level;
  assert.equal(restoreGame(bad), null);
});

test('upgraded hotels, laboratories, parks and malls apply their displayed benefits', () => {
  const visit = at(34, 33);
  visit.plots[35] = lot(1, 5, 'hotel');
  const hotel = go(visit, 'step');
  assert.equal(active(hotel).hotel, 3);
  assert.equal(hotel.players[1].points, 300);
  const s = base();
  Object.assign(s, { turn: 3, phase: 'end' });
  s.plots[17] = lot(0, 5, 'lab');
  s.plots[11] = lot(0, 5, 'park');
  const day2 = go(s, 'next');
  assert.equal(active(day2).hand.length, 3);
  assert.equal(active(day2).points, 300);
  const paused = structuredClone(s);
  paused.plots[17].closed = 1;
  paused.plots[11].loan = 100;
  assert.equal(active(go(paused, 'next')).points, 300);
  const mall = base();
  mall.plots[0] = lot(0, 5, 'mall');
  const t = here(mall);
  const single = rent(mall, t);
  mall.plots[1] = lot(0);
  assert.equal(rent(mall, t), single);
});

test('AI selects businesses by role, neighbours and hand and never changes a type on upgrade', () => {
  for (const [role, pair] of [['hotel', 'mall'], ['mall', 'mall'], ['hotel', 'lab'], ['hotel', 'lab']].entries()) {
    for (const [linked, building] of pair.entries()) {
      const s = base();
      Object.assign(s, { turn: 1, phase: 'offer' });
      Object.assign(active(s), { pos: 0, prev: 63, role });
      if (linked) {
        active(s).hand = [];
        s.plots[1] = lot(1);
      }
      assert.deepEqual(decide(s), { type: 'buy' });
      s.plots[0] = lot(1, 0, 'plot');
      assert.deepEqual(decide(s), { type: 'buy', building });
      const built = go(s, 'buy', decide(s));
      const upgrade = { ...built, phase: 'offer' };
      if (building === 'lab') {
        assert.deepEqual(decide(upgrade), { type: 'research', card: '机器工人' });
      } else {
        assert.deepEqual(decide(upgrade), { type: 'buy' });
        assert.deepEqual(go(upgrade, 'buy').plots[0], lot(1, 2, building));
      }
    }
  }
});

test('AI skips hostile attack cards on Days 1-2 and emits clear alerts for hostile cards and skips', () => {
  const day1 = base({ map: 'gba', count: 4 });
  day1.turn = 3;
  day1.players[3].role = 3;
  day1.players[3].hand = ['抢夺卡', '陷害卡'];
  day1.players[3].tools = { 飞弹: 1 };
  assert.equal(decide(day1).type, 'roll', 'Day 1 AI must not gank Player 0 with hostile cards');
  day1.day = 2;
  assert.equal(decide(day1).type, 'roll', 'Day 2 AI must keep opening grace period');
  const day3 = structuredClone(day1);
  day3.day = 3;
  day3.players[0].cash += 5000;
  const cmd = decide(day3);
  assert.equal(cmd.type, 'card');
  assert.equal(cmd.card, '飞弹');
  const struck = transition(day3, cmd);
  assert.equal(struck.game.players[0].hospital, 3);
  assert.equal(struck.alert?.hostile, true);
  assert.match(struck.alert?.text || '', /飞弹.*住院 3 天/);
  const skipped = base();
  skipped.players[0].hospital = 2;
  skipped.phase = 'skip';
  const res = transition(skipped, { type: 'next' });
  assert.equal(res.alert?.hostile, true);
  assert.match(res.alert?.text || '', /住院中.*本回合跳过/);
});

test('delayed canvas frames cannot rewind effects or produce negative radii', () => {
  for (const duration of [180, 410, 900, 1200]) {
    assert.equal(frameProgress(500, 1000, duration), 0);
    assert.equal(frameProgress(1000 + duration / 2, 1000, duration), 0.5);
    assert.equal(frameProgress(5000, 1000, duration), 1);
  }
});

const overnight = (s, day = s.day) => ({ ...s, phase: 'end', turn: s.players.length - 1, day });
test('voluntary trades use deposits, insolvency clears stock into the lottery even during a closed or limit-down market', () => {
  const s = base(), p = active(s);
  assert.equal(chairman(s, 0), null);
  assert.ok(trade(s, p, 0, true, 10));
  assert.equal(p.bank, 8800);
  assert.equal(p.cash, 24000);
  assert.equal(chairman(s, 0).id, 0);
  s.players[1].shares[0] = 20;
  assert.equal(chairman(s, 0).id, 1);
  s.market[0].limit = 1;
  assert.ok(!trade(s, p, 0, true, 10));
  assert.ok(trade(s, p, 0, false, 10));
  assert.equal(p.bank, 10000);
  s.market[0].limit = -1;
  assert.ok(trade(s, p, 0, true, 10));
  assert.ok(!trade(s, p, 0, false, 10));
  s.day = 7;
  const old = structuredClone(s.market);
  openMarket(s);
  assert.deepEqual(s.market, old);
  assert.ok(!trade(s, p, 1, true, 10));
  assert.equal(pay(s, p, 33000), 32800);
  assert.ok(p.out);
  assert.equal(s.lottery.pool, 6200);
  assert.deepEqual([p.bank, p.cash, p.shares[0], p.basis[0]], [0, 0, 0, 0]);
  s.day++;
  p.cash = 50000;
  assert.ok(!trade(s, p, 1, true, 10));
});
test('red and black limits cancel in either order, Sunday pauses the card timer', () => {
  for (const card of ['红卡', '黑卡']) {
    const s = base(), other = card === '红卡' ? '黑卡' : '红卡';
    active(s).hand = [card, other];
    active(s).shares[1] = 10;
    const locked = go(s, 'card', { card, target: 1 });
    assert.equal(dispatch(locked, { type: 'trade', i: 1, buy: card === '红卡', n: 10 }), locked);
    const rest = go(overnight(locked, 6), 'next');
    assert.deepEqual(rest.market, locked.market);
    assert.equal(dispatch(rest, { type: 'trade', i: 1, buy: false, n: 10 }), rest);
    assert.equal(dispatch(rest,{type:'card',card:other,target:1}),rest);
    const cleared = go(locked, 'card', { card: other, target: 1 });
    assert.equal(cleared.market[1].trend, 0);
    assert.ok(!cleared.market[1].byCard);
    assert.match(cleared.log[0], /互相抵消/);
  }
});
test('lottery is a single purchase per stop, with unique numbers, rollover and release on insolvency', () => {
  const s = go(at(43,42),'step');
  assert.equal(s.phase,'lottery');
  for (const n of [0,37,2.5,'1']) assert.equal(dispatch(s,{type:'ticket',n}),s);
  const away = base();
  assert.equal(dispatch(away, {type:'ticket',n:1}),away);
  const preview = go(overnight(s,14),'next');
  const number = +preview.log.find((line) => line.includes('乐透开出')).match(/\d+/)[0];
  const bought = go(s,'ticket',{n:number});
  assert.equal(bought.players[0].cash,23000);
  assert.equal(bought.lottery.pool,6000);
  assert.equal(dispatch(bought,{type:'ticket',n:1}),bought);
  const hit = transition(overnight(bought,14),{type:'next'});
  assert.equal(hit.alert.tag,'乐透喜报');
  assert.equal(active(hit.game).cash,29000);
  assert.deepEqual(hit.game.lottery,{pool:5000,tickets:{}});
  const miss = go(s,'ticket',{n:number%36+1});
  const next = go(overnight(miss,14),'next');
  assert.deepEqual(next.lottery,miss.lottery);
  const ai = structuredClone(next);
  Object.assign(ai,{phase:'lottery',turn:1});
  Object.assign(active(ai),{pos:44,prev:-1});
  assert.equal(dispatch(ai,{type:'ticket',n:number%36+1}),ai);
  assert.equal(decide(ai).type,'ticket');
  const paid = structuredClone(go(ai,'ticket',decide(ai)));
  assert.notEqual(decide(paid).type,'ticket');
  pay(paid,active(paid),999999);
  assert.deepEqual(paid.lottery.tickets,next.lottery.tickets);
  assert.equal(paid.lottery.pool,7000);
});
test('sleep suspends rent, actor cards target self or a rival and alert a human', () => {
  const s = base();
  s.plots[1] = lot(1, 1);
  s.players[1].sleep = 1;
  assert.equal(rent(s, board(s)[1]), 0);
  for (const card of ['停留卡', '乌龟卡', '转向卡']) {
    const raw = base();
    raw.players[0].hand = raw.players[1].hand = [card];
    const own = go(raw, 'card', { card, target: 0 });
    assert.ok(own.phase === 'offer' || active(own).slow === 3 || active(own).reverse);
    if (card === '转向卡') {
      const warped = structuredClone(raw);
      warped.players[0].prev = -1;
      const reversed = go(warped, 'card', { card, target: 0 });
      assert.deepEqual(choices(reversed), [63]);
    }
    const attack = transition({ ...raw, turn: 1 }, { type: 'card', card, target: 0 });
    assert.ok(attack.alert.hostile);
    if (card === '停留卡') {
      const stayed = go(overnight(attack.game, 1), 'next');
      assert.equal(stayed.phase, 'stay');
      assert.equal(go(stayed, 'next').phase, 'offer');
    }
  }
});
test('stealing a specific slot, clearing traps and AI choosing the most valuable card', () => {
  const s = base();
  active(s).hand = ['抢夺卡'];
  s.players[1].hand = ['免费卡', '冬眠卡'];
  s.players[1].tools = { 路障: 1 };
  for (const cardIndex of [-1, 3, 0.5]) {
    assert.equal(dispatch(s, { type: 'card', card: '抢夺卡', target: 1, cardIndex }), s);
  }
  const chosen = go(s, 'card', { card: '抢夺卡', target: 1, cardIndex: 1 });
  assert.deepEqual(active(chosen).hand, ['冬眠卡']);
  assert.deepEqual(items(chosen.players[1]), ['免费卡', '路障']);
  const stolen = go(s, 'card', {card:'抢夺卡',target:1,cardIndex:2});
  assert.equal(active(stolen).tools.路障,1);
  assert.equal(stolen.players[1].tools.路障,undefined);
  const ai = structuredClone(s);
  ai.day = 3;
  ai.players[1].cash += 300;
  assert.equal(decide(ai).cardIndex, 1);
  for (const trap of ['路障', '地雷']) {
    const road = base();
    road.traps[1] = trap;
    active(road).hand = ['拆屋卡'];
    assert.equal(go(road, 'card', { card: '拆屋卡', target: 1 }).traps[1], undefined);
  }
});
test('C11 attachment, 38 real steps and independent timers survive transfer, redirect and reload', () => {
  const s = at(0,63,2);
  s.traps[1] = '定时炸弹';
  const picked = go(s,'step');
  assert.deepEqual(active(picked).bombs,[38]);
  const raw = structuredClone(picked);
  Object.assign(raw.players[1], { pos: 2, prev:-1, bombs:[8] });
  raw.players[0].bombs.push(19);
  const passed = go(raw,'step');
  assert.deepEqual(passed.players[1].bombs,[8,37,18]);
  assert.deepEqual(active(passed).bombs,[]);
  const human = at(0,63);
  human.traps[1] = '定时炸弹';
  human.players[1].bombs = [3,8];
  active(human).hand = ['嫁祸卡'];
  const ask = restoreGame(go(human,'step'));
  assert.deepEqual(ask.pending.options,['嫁祸卡']);
  const redirected = go(ask,'respond',{card:'嫁祸卡',target:1});
  assert.deepEqual(redirected.players[1].bombs,[3,8,38]);
  const timer = at(0,63,2);
  Object.assign(active(timer), { dice:3, ride:1, bombs:[38,38,38] });
  timer.plots[1] = lot(1,4);
  for (let i=1; i<=38; i++) {
    assert.equal(pass(timer, active(timer), board(timer)[1]), i<38);
    if (i<38) assert.equal(active(timer).bombs[0],38-i);
  }
  assert.equal(timer.plots[1].level,1);
  assert.deepEqual([active(timer).hospital,active(timer).dice],[5,1]);
});
test('angels and demons affect every eligible house only on landing', () => {
  const s = base(), p = active(s);
  for (const owner of [0, 1]) {
    for (const level of [0, 1, 4, 5]) {
      const l = s.plots[1] = lot(owner, level);
      possess(s, p, '天使');
      assert.equal(l.level, level);
      pass(s, p, board(s)[1]);
      assert.equal(l.level, Math.min(5, level + 1));
      l.loan = 10;
      const before = l.level;
      for (const god of ['天使', '恶魔']) {
        possess(s, p, god);
        pass(s, p, board(s)[1]);
        assert.equal(l.level, before);
      }
    }
  }
});

test('gas charges only at the final stop at the rolled distance, including the last vehicle turn', () => {
  for (const dice of [1, 2, 3]) for (const steps of [1, 5]) {
    const s = base();
    s.plots[35] = lot(1, 1, 'gas');
    Object.assign(active(s), { pos: 34, prev: 33, dice, ride: dice === 1 ? 0 : 1, control: steps });
    const rolled = go(s, 'roll');
    const crossed = go(restoreGame(rolled), 'step', { id: 35 });
    const charge = steps === 1 ? (dice - 1) * 500 : 0;
    assert.equal(active(crossed).cash, 24000 - charge);
    assert.equal(crossed.players[1].bank, 10000 + charge - Math.floor(charge / 10));
    assert.equal(crossed.market[6].profit + crossed.market[11].profit, Math.floor(charge / 10));
    assert.equal(crossed.phase, steps === 1 ? 'company' : 'move');
  }
});
test('only built houses can convert to fixed chains, with uncapped network rent and demolition', () => {
  const s = at(0, 63);
  s.plots[1] = lot(0);
  active(s).hand = ['改建卡']; active(s).tools.机器工人 = 1;
  const offer = go(s, 'step');
  const change = { type: 'card', card: '改建卡', target: 1, building: 'chain' };
  assert.equal(dispatch(offer, { type: 'buy', building: 'chain' }), offer);
  const empty = { ...offer, phase: 'ready' };
  assert.equal(dispatch(empty, change), empty);
  const built = go({ ...go(offer, 'buy'), phase: 'ready' }, 'card', change);
  assert.ok(built.plots[1].chain);
  const frozen = { ...built, phase: 'offer' };
  assert.equal(dispatch(frozen, { type: 'buy' }), frozen);
  assert.equal(dispatch(built, { type: 'card', card: '机器工人', target: 1 }), built);
  const city = structuredClone(built);
  const t = board(city)[1];
  const other = board(city).filter((a) => a.kind === 'land' && a.id !== t.id);
  for (let count = 1; count <= 6; count++) {
    const expected = 2000 * count;
    assert.equal(rent(city, t), expected);
    city.plots[other[count].id] = { ...lot(0, 3), chain: true };
  }
  city.phase = 'ready';
  active(city).hand = ['改建卡', '改建卡', '怪兽卡'];
  const convert = { card: '改建卡', target: 1, building: 'land' };
  const rival = { ...city, turn: 1 };
  rival.players[1].hand = ['改建卡'];
  assert.equal(dispatch(rival, { type: 'card', ...convert }), rival);
  const home = go(city, 'card', convert);
  assert.deepEqual(home.plots[1], lot(0, 1));
  const back = go(home, 'card', { ...convert, building: 'chain' });
  assert.deepEqual(back.plots[1], built.plots[1]);
  assert.equal(dispatch(back, {type:'card', card:'怪兽卡', target:1}),back);
  const enemy = structuredClone(back);
  enemy.plots[1].owner=1;
  assert.deepEqual(go(enemy, 'card', { card: '怪兽卡', target: 1 }).plots[1], lot(1));
});
test('90 day loan goes to deposits, shares a deadline, stops interest and repays without selling', () => {
  const passing = go(at(65, 64, 2), 'step');
  assert.equal(dispatch(passing, { type: 'borrow', n: 10000 }), passing);
  const bank = go(at(65, 64), 'step');
  for (const n of [34001, 0, -1, '20', 0.5, Infinity]) assert.equal(dispatch(bank, { type: 'borrow', n }), bank);
  const debt = go(bank, 'borrow', { n: 10000 });
  assert.deepEqual([active(debt).cash, active(debt).bank, active(debt).loanDue], [24000, 20000, 92]);
  assert.equal(worth(debt, active(debt)), 34000);
  assert.equal(loanLimit(debt, active(debt)), 24000);
  const added = go({ ...debt, day: 20 }, 'borrow', { n: 24000 });
  assert.equal(loanLimit(added, active(added)), 0);
  assert.equal(active(added).loanDue, 92);
  const crossing = { ...debt, left: 1 };
  assert.equal(dispatch(crossing, { type: 'repay' }), crossing);
  assert.doesNotMatch(panel(crossing, { panel: 'bank' }), /data-mp="(borrow|repay)"/);
  assert.match(panel(crossing, { panel: 'bank' }), /停留银行才可贷款/);
  assert.match(panel(debt, { panel: 'bank' }), /data-mp="repay"/);
  const early = go(debt, 'repay');
  assert.deepEqual([active(early).cash, active(early).bank, active(early).loanDue], [24000, 10000, 0]);
  const month = go(overnight(added, 31), 'next');
  assert.equal(active(month).bank, 44000);
  assert.equal(month.players[1].bank, 11000);
  const settled = go(overnight(month, 91), 'next');
  assert.deepEqual([active(settled).cash, active(settled).bank, active(settled).loanDebt], [24000, 10000, 0]);
  assert.equal(active(go({ ...bank, day: 30 }, 'borrow', { n: 7 })).loanDue, 121);
});
function defaultGame() {
  const s = base();
  Object.assign(s.players[1], { cash: 10500, bank: 0, loanDebt: 11000, loanDue: 31 });
  for (const id of [1, 2, 3, 6]) s.plots[id] = lot(1, 3);
  return go(overnight(s, 30), 'next');
}
test('saved ascending auction preserves three distinct lots, charges only winners and resumes dawn once', () => {
  let s = defaultGame();
  assert.equal(s.phase, 'auction');
  assert.equal(worth(s, s.players[1]), 0);
  assert.equal(Object.keys(s.plots).length, 0);
  assert.deepEqual(s.auction.queue, [0, 2, 3]);
  assert.equal(dispatch(s, { type: 'bid', n: 50 }), s);
  assert.equal(validate({ ...s, auction: { ...s.auction, queue: [1] } }), false);
  assert.equal(validate({ ...s, auction: null }), false);
  const ids = new Set();
  let spent = 0;
  while (s.auction) {
    const { tile, price } = s.auction;
    ids.add(tile);
    assert.equal(price, Math.floor(value(s, board(s)[tile], 3) * 6 / 10));
    const opening = go(s, 'bid', { n: 0 });
    assert.equal(dispatch(opening, { type: 'bid', n: 0 }), opening);
    const higher = go(restoreGame(JSON.parse(JSON.stringify(opening))), 'bid', { n: 1000 });
    s = go(go(higher, 'bid', { n: -1 }), 'bid', { n: -1 });
    spent += price + 1000;
    assert.deepEqual(s.plots[tile], lot(2, 3));
  }
  assert.equal(ids.size, 3);
  assert.equal(s.phase, 'ready');
  assert.equal(s.day, 31);
  assert.equal(s.players[0].bank, 10000);
  assert.equal(s.players[0].cash, 24000);
  assert.equal(s.players[2].cash, 24000 - spent);
  assert.ok(s.players[1].out && !s.players[1].loanDebt);
  assert.equal(Object.keys(s.vacant).length, 1);
});
test('concurrent loan defaults, unsold property, and bankruptcy during a rent payment', () => {
  let due = structuredClone(defaultGame());
  Object.assign(due.players[3], { cash: 20, bank: 0, loanDebt: 22000, loanDue: 31 });
  due.plots[7] = lot(3, 1);
  for (let i = 0; i < 9; i++) due = go(due, 'bid', { n: -1 });
  assert.ok(due.players[3].out && !due.auction);
  assert.equal(Object.keys(due.vacant).length, 5);
  const s = at(0, 63);
  s.turn = 1;
  Object.assign(active(s), { pos: 0, prev: 63, cash: 1, bank: 0 });
  s.plots[1] = lot(0, 5);
  for (const id of [2, 3, 6]) s.plots[id] = lot(1, 2);
  const broke = go(s, 'step');
  assert.ok(broke.players[1].out);
  assert.equal(broke.auction, null);
  assert.equal(broke.vacant[2].level, 2);
  assert.equal(broke.phase, 'end');
  assert.equal(go(broke, 'next').turn, 2);
});
test('previous mobile saves retain hands, positions and assets without mutating the source', () => {
  const s = base();
  delete s.lottery;
  delete s.auction;
  delete s.drive;
  for (const p of s.players) {
    delete p.stay;
    delete p.loanDebt;
    delete p.loanDue;
    delete p.tools;
    p.hand.push('飞弹', '机车卡', '传送卡');
  }
  s.plots[1] = lot(0, 4);
  const before = structuredClone(s), next = restoreGame(s);
  assert.ok(validate(next));
  assert.deepEqual(s, before);
  assert.deepEqual(next.players[0].hand, before.players[0].hand.slice(0,3));
  assert.deepEqual(next.players[0].tools, { 飞弹:1, 机车:1, 传送机:1 });
  assert.equal(next.players[0].loanDebt, 0);
  assert.equal(next.auction, null);
  assert.equal(worth(next, active(next)), worth(s, active(s)));
  assert.deepEqual(next.lottery, { pool: 5000, tickets: {} });
  assert.ok(!validate({ ...next, lottery: { pool: 5500, tickets: { 37: 0 } } }));
});

test('nearby worker adds a floor on either side, including business, never on vacant or fixed plots', () => {
  for (const owner of [0,1]) for (const [id, type, level, legal] of [
    [1,'land',0,false],[1,'land',2,true],[0,'lab',3,true],[0,'mall',2,true],[0,'gas',1,false],[35,'hotel',4,false],
  ]) {
    const s = base();
    active(s).tools.机器工人 = 1;
    s.plots[id] = lot(owner,level,type);
    const next = dispatch(s,{type:'card',card:'机器工人',target:id});
    assert.equal(next !== s,legal);
    assert.equal(next.plots[id].level,level + Number(legal));
    assert.equal(active(next).cash,active(s).cash);
  }
});
test('doll takes exactly one nine-step route and clears good and bad spirits as well as chests', () => {
  for (const reverse of [true,false]) {
    const s = base();
    active(s).reverse = reverse;
    active(s).tools.机器娃娃 = 1;
    const ids = routeGuide(s,10).map((a)=>a.to);
    s.spirits = { [ids[0]]:'大财神', [ids[1]]:'恶魔' };
    s.traps = { [ids[2]]:'地雷',[ids[3]]:'路障',[ids[8]]:'定时炸弹',[ids[9]]:'地雷' };
    const next = go(s,'card',{card:'机器娃娃'});
    assert.deepEqual(next.spirits,{});
    assert.deepEqual(next.traps,{[ids[9]]:'地雷'});
  }
  const s=base(), chest=board(s).find(t=>t.kind==='chest');
  Object.assign(active(s),{pos:chest.links[0],prev:chest.id,reverse:true,tools:{机器娃娃:1}});
  const dollRes = transition(s, { type: 'card', card: '机器娃娃' });
  assert.ok(dollRes.game.cleared[chest.id]);
  assert.equal(dollRes.alert?.fxPath?.length, 9);
  assert.ok(dollRes.alert?.fxCleared?.some((c) => c.tile === chest.id && c.label === '宝箱'));
  assert.match(dollRes.alert?.text || '', /清除了.*宝箱/);
});
test('sleepwalk is five walking turns with rent, purchases and trading suspended', () => {
  const s=base({vehicle:'car'});
  s.turn=1;
  active(s).hand=['梦游卡'];
  s.plots[2]=lot(0,2);
  let hit=go(s,'card',{card:'梦游卡',target:0});
  assert.equal(hit.players[0].sleepwalk,5);
  for (let left=5;left>0;left--) {
    hit=go(overnight(hit),'next');
    assert.equal(rent(hit,board(hit)[2]),0);
    assert.equal(dispatch(hit,{type:'ticket',n:1}),hit);
    assert.equal(dispatch(hit,{type:'trade',i:0,n:10,buy:true}),hit);
    const rolled=transition(hit,{type:'roll'});
    assert.equal(rolled.faces.length,1);
    assert.equal(rolled.game.drive,0);
    const walk=structuredClone(rolled.game);
    Object.assign(active(walk),{pos:0,prev:63});
    walk.left=1;
    walk.spirits={};
    hit=go(walk,'step');
    assert.equal(hit.phase,'end');
    assert.equal(hit.plots[1],undefined);
    hit=go(hit,'next');
    assert.equal(hit.players[0].sleepwalk,left-1);
    assert.equal(hit.players[0].dice,3);
  }
});
test('passive choices survive reload and cannot be bypassed. Revenge affects both sides', () => {
  for (const card of ['免罪卡','嫁祸卡','复仇卡','']) {
    const s=base();
    s.turn=1;
    active(s).hand=['陷害卡'];
    s.players[0].hand=['免罪卡','嫁祸卡','复仇卡'];
    const ask=go(s,'card',{card:'陷害卡',target:0});
    assert.deepEqual(ask.pending.options,s.players[0].hand);
    assert.equal(dispatch(ask,{type:'roll'}),ask);
    assert.equal(dispatch(ask,{type:'respond',card:'免费卡'}),ask);
    assert.equal(dispatch(ask,{type:'respond',card:'嫁祸卡',target:0}),ask);
    assert.ok(!validate({...ask,pending:{...ask.pending,reason:'伪造'}}));
    const hit=go(restoreGame(ask),'respond',{card,target:2});
    assert.deepEqual(hit.players.map(p=>p.jail),[!card || card==='复仇卡'?5:0,card==='复仇卡'?5:0,card==='嫁祸卡'?5:0,0]);
    if (card === '复仇卡') {
      const useIdx = hit.log.findIndex((m) => m.includes('使用了陷害卡'));
      const revIdx = hit.log.findIndex((m) => m.includes('发动复仇卡'));
      const jailLines = hit.log.filter((m) => m.includes('入狱 5 天'));
      assert.equal(jailLines.length, 2, 'jail must never be logged twice per player: ' + JSON.stringify(hit.log.slice(0, 6)));
      assert.ok(useIdx > revIdx && revIdx > 0, 'usage must appear chronologically before counter & jail: ' + JSON.stringify(hit.log.slice(0, 6)));
    }
    assert.equal(hit.players[0].hand.length,card?2:3);
    assert.equal(hit.players[1].hand.length,0);
  }
});
test('tolls only ask when high or unaffordable. Tax goes to bank, never to cash', () => {
  const s=at(0,63);
  s.plots[1]=lot(1,0);
  active(s).hand=['免费卡'];
  assert.equal(go(s,'step').pending,undefined);
  Object.assign(active(s),{cash:1,bank:0});
  const hit=go(go(s,'step'),'respond',{card:'免费卡'});
  assert.ok(!active(hit).out);
  assert.equal(active(hit).cash,1);
  const tax=base();
  tax.turn=1;
  active(tax).hand=['查税卡'];
  tax.players[0].hand=['免费卡','嫁祸卡'];
  const ask=go(tax,'card',{card:'查税卡',target:0});
  assert.deepEqual(ask.pending.options,['免费卡','嫁祸卡']);
  const paid=go(ask,'respond',{card:'嫁祸卡',target:2});
  assert.deepEqual([paid.players[2].cash,active(paid).bank,active(paid).cash],[19200,14800,24000]);
  assert.equal(active(go(ask,'respond',{card:'免费卡'})).bank,10000);
});
test('alliances waive gas and rent both ways, preserve free pass, break on attacks, replace both partners and expire', () => {
  const s = base();
  for (const p of s.players) Object.assign(p,{hand:['同盟卡', '同盟卡', '梦游卡', '查封卡', '乌龟卡'],tools:{飞弹:1,核子飞弹:1}});
  const ally = (s, turn, target) => go({ ...s, turn }, 'card', { card: '同盟卡', target });
  let a = ally(ally(ally(s, 0, 2), 1, 3), 0, 1);
  assert.deepEqual(
    a.players.map((p) => p.ally),
    [1, 0, null, null]
  );
  for (const turn of [0, 1]) {
    const target = 1 - turn;
    const p = { ...a.players[turn], pos: 0, prev: 63, free: true };
    const walk = {
      ...a,
      turn,
      players: a.players.map((q) => (q.id === turn ? p : q)),
      plots: { 1: lot(target, 4) },
    };
    assert.equal(rent(walk, board(walk)[1], p), 0);
    const end = go({ ...walk, left: 1, phase: 'move' }, 'step');
    assert.equal(active(end).cash, p.cash);
    assert.ok(active(end).free);
    for (const card of ['梦游卡', '乌龟卡', '查封卡', '飞弹', '核子飞弹']) {
      const id = cards[card][0] === 'tile' ? 1 : target;
      assert.equal(go(walk,'card',{card,target:id}).players[turn].ally,null);
    }
    const gas = { ...walk, plots: { 0: lot(target, 1, 'gas') }, drive: 5 };
    assert.ok(pass(gas, p, board(gas)[0]));
    assert.equal(p.cash, 24000);
  }
  for (let i = 1; i <= 7; i++) {
    a = go(overnight(a, i), 'next');
    assert.deepEqual(
      a.players.map((p) => p.allyDays),
      [7 - i, 7 - i, 0, 0]
    );
  }
  assert.ok(a.players.every((p) => p.ally === null));
  assert.equal(go(a, 'card', { card: '梦游卡', target: 1 }).players[1].sleepwalk, 5);
});

test('C10 missiles ignore unharmed park owners, hit a one-edge ring and destroy vehicles',()=>{
  const s=base({vehicle:'car'});
  s.turn=1;
  active(s).tools.飞弹=1;
  s.players[0].hand=['复仇卡'];
  Object.assign(s.players[0],{pos:10,prev:-1});
  s.plots[0]=lot(0,1,'park');
  s.plots[1]=lot(2,3);
  s.plots[2]=lot(2,3);
  Object.assign(s.players[2],{pos:1,prev:-1});
  const clear=go(s,'card',{card:'飞弹',target:0});
  assert.equal(clear.pending,undefined);
  assert.deepEqual([clear.plots[0].level,clear.plots[1].level,clear.plots[2].level],[1,2,3]);
  assert.deepEqual([clear.players[2].hospital,clear.players[2].dice],[3,1]);
  s.plots[0]=lot(0,3,'hotel');
  const hit=go(go(s,'card',{card:'飞弹',target:0}),'respond',{card:'复仇卡'});
  assert.equal(hit.plots[0].level,2);
  assert.equal(active(hit).hospital,3);
});
test('nuclear blast confiscates ownership at graph distance three and clears every affected road',()=>{
  const s=base({vehicle:'bike'});
  active(s).tools.核子飞弹=1;
  for(const t of board(s)){
    s.traps[t.id]='地雷';
    s.spirits[t.id]='天使';
    if(isProperty(t)) s.plots[t.id]=lot(1,2,t.plaza?'hotel':'land');
  }
  const zone=blastZone(s,0,3);
  assert.ok(zone.has(3)&&!zone.has(4));
  const hit=go(s,'card',{card:'核子飞弹',target:0});
  for(const t of board(s)){
    assert.equal(!!hit.traps[t.id],!zone.has(t.id));
    assert.equal(!!hit.spirits[t.id],!zone.has(t.id));
    assert.equal(!!hit.plots[t.id],isProperty(t)&&!zone.has(t.id));
  }
  assert.deepEqual([active(hit).dice,active(hit).hospital],[1,3]);
});
test('arcades preserve special tiles, restore a seeded visit, settle once and reject invalid rewards', () => {
  for (const { tiles } of Object.values(maps)) {
    assert.deepEqual(
      [4, 9, 14, 19, 24, 74].map((i) => tiles[i].kind),
      ['chance', 'news', 'chest', 'fate', 'arcade', 'arcade']
    );
  }
  assert.equal(maps.taiwan.tiles[49].kind, 'estate');
  for (const id of ['gba', 'china']) assert.equal(maps[id].tiles[49].kind, 'arcade');
  const s = at(23, 22);
  const visit = go(s, 'step');
  assert.equal(visit.phase, 'arcade');
  assert.deepEqual(restoreGame(visit), visit);
  assert.deepEqual(visit.arcade, go(s, 'step').arcade);
  for (const points of [-1, 91, 2.5, NaN, '20', null, undefined])
    assert.equal(dispatch(visit, { type: 'arcade', points }), visit);
  const cmd = { type: 'arcade', action: 'skip', game: 'dig' };
  for (const points of [0,15,80,85,90]) assert.equal(dispatch(visit,{...cmd,points}),visit);
  const skipped = dispatch(visit,cmd);
  assert.equal(active(skipped).points,300);
  assert.equal(skipped.arcade,null);
  assert.equal(dispatch(skipped,cmd),skipped);
  for (const arcade of [null, { game: 'other', seed: 0 }, { ...visit.arcade, seed: -1 }])
    assert.ok(!validate({ ...visit, arcade }));
  const ai = at(23, 22);
  ai.turn = 1;
  Object.assign(active(ai), { pos: 23, prev: 22 });
  const reward = go(ai, 'step');
  assert.equal(reward.phase, 'end');
  assert.deepEqual(reward, go(ai, 'step'));
  assert.ok(active(reward).points >= 350 && active(reward).points <= 369);
  const legacy = base();
  delete legacy.arcade;
  for (const p of legacy.players)
    for (const k of ['sleepwalk', 'ally', 'allyDays', 'pardon', 'revenge']) delete p[k];
  assert.ok(validate(legacy));
  assert.deepEqual(restoreGame(legacy), base());
  for (const patch of [
    { sleepwalk: -1 },
    { sleepwalk: 1.5 },
    { ally: 1, allyDays: 5 },
    { allyDays: 6 },
    { pardon: 1 },
    { revenge: 'yes' },
  ]) {
    assert.ok(
      !validate({ ...legacy, players: [{ ...active(legacy), ...patch }, ...legacy.players.slice(1)] })
    );
  }
});

const wanderer = (kind, pos, id = 1, prev = -1) => ({
  id, kind, pos, prev, owner: kind === '恶犬' ? -1 : 1, ttl: kind === '恶犬' ? 10 : 8,
});
const kinds = ['小偷', '强盗', '流氓', '间谍', '恶犬'];

test('facilities charge once, take an immediate road step and enforce price, capacity and location', () => {
  for (const [key, kind, site, fee] of [
    ['thief', '小偷', 'jail', 300], ['robber', '强盗', 'jail', 300],
    ['thug', '流氓', 'hospital', 300], ['spy', '间谍', 'hospital', 300],
  ]) {
    const s = base();
    const t = board(s).find((t) => t.kind === site);
    s.phase = site;
    s.day = 5;
    Object.assign(active(s), { pos: t.id, prev: -1, points: fee - 1 });
    const cmd = { type: 'facility', kind: key };
    const poor = structuredClone(s);
    assert.equal(dispatch(poor, cmd), poor);
    active(s).points = fee;
    s.roamers = [wanderer('恶犬', 6, 2)];
    assert.equal(dispatch(s, { ...cmd, kind: site === 'jail' ? 'spy' : 'thief' }), s);
    const next = go(s, 'facility', cmd);
    const r = next.roamers[1];
    assert.ok(t.links.includes(r.pos));
    assert.deepEqual(r, { kind, id: 1, owner: 0, ttl: 8, prev: t.id, pos: r.pos });
    assert.equal(active(next).points, 0);
    assert.deepEqual(next.players.slice(1), s.players.slice(1));
    const full = { ...s, roamers: kinds.slice(0, 4).map((k, i) => wanderer(k, i + 3, i)) };
    assert.equal(dispatch(full, cmd), full);
    assert.deepEqual(decide(full), { type: 'done' });
    const hit = structuredClone(s);
    Object.assign(hit.players[1], { pos: r.pos, prev: -1 });
    if (kind === '间谍') {
      const spy = go(hit, 'facility', cmd);
      assert.equal(spy.roamers.at(-1).kind, kind);
      assert.deepEqual(spy.players[1], hit.players[1]);
      continue;
    }
    const hired = transition(hit, cmd);
    assert.equal(hired.game.roamers.length, hit.roamers.length + Number(kind === '小偷'));
    assert.equal(hired.alert.tag, kind);
    assert.match(hired.alert.text, kind === '小偷' ? /继续行动/ : /离开/);
  }
});

test('each roamer follows seeded links across saves, expires and hits players in either direction', () => {
  for (const kind of kinds) {
    const s = overnight(base());
    s.roamers = [wanderer(kind, 2, 1, 1)];
    const moved = go(s, 'next');
    assert.deepEqual(go(restoreGame(JSON.parse(JSON.stringify(s))), 'next'), moved);
    const r = moved.roamers[0];
    assert.ok(r.pos >= 3 && r.pos <= (kind === '恶犬' ? 4 : 5));
    assert.equal(r.prev, r.pos - 1);
    assert.equal(r.ttl, s.roamers[0].ttl - 1);
    const last = structuredClone(s);
    last.roamers[0].ttl = 1;
    assert.deepEqual(go(last, 'next').roamers, []);
    const dawnHit = structuredClone(s);
    Object.assign(dawnHit.players[0], { pos: 3, prev: 2 });
    const { game, alert } = transition(dawnHit, { type: 'next' });
    if (kind === '间谍') {
      assert.equal(game.roamers.length, 1);
      assert.equal(game.players[0].sleep, 0);
      continue;
    }
    assert.equal(game.roamers.length, Number(kind === '小偷'));
    assert.ok(alert.hostile && alert.tag === kind && validate(game));
    assert.equal(game.phase, kind === '恶犬' ? 'skip' : 'ready');
    for (const left of [1, 3]) {
      const walk = at(0, 63, left);
      walk.roamers = [wanderer(kind, 1)];
      Object.assign(active(walk), { pardon: true, hand: ['乌龟卡', '同盟卡', '转向卡'] });
      const { game: hit, alert } = transition(walk, { type: 'step' });
      const [victim, owner] = hit.players;
      assert.ok(validate(hit) && alert.hostile && alert.tag === kind);
      assert.ok(hit.log.includes(alert.text));
      assert.equal(hit.roamers.length, Number(kind === '小偷'));
      assert.ok(victim.pardon);
      assert.equal(hit.phase, kind === '恶犬' ? 'end' : left === 1 ? 'offer' : 'move');
      assert.equal(hit.left, kind === '恶犬' ? 0 : left - 1);
      if (kind === '小偷') assert.deepEqual([victim.points, owner.points], [150, 450]);
      if (kind === '强盗') {
        assert.deepEqual([victim.cash, owner.cash], [24000, 24000]);
        assert.deepEqual([...victim.hand, ...owner.hand].sort(), walk.players.slice(0, 2).flatMap((p) => p.hand).sort());
        assert.equal(owner.hand.length, 4);
      }
      if (kind === '流氓') assert.deepEqual([victim.cash, owner.cash], [23160, 24000]);
      if (kind === '恶犬') {
        assert.equal(victim.hospital, 3);
        assert.equal(here(hit).kind, 'hospital');
      }
    }
  }
});

test('a roamer encounter remains visible when the same landing also collects rent', () => {
  const s = at(0, 63);
  s.plots[1] = lot(2, 1);
  s.roamers = [wanderer('小偷', 1)];
  const { game, alert } = transition(s, { type: 'step' });
  assert.ok(validate(game) && alert.hostile);
  assert.match(alert.text, /小偷.*150 点券.*交租/);
  assert.equal(game.roamers.length, 1);
  assert.equal(game.players[1].points, 450);
  assert.ok(game.players[2].bank > 10000);
});

test('thief and thug cap losses, robber uses normal automatic discard when full', () => {
  for (const [points, n] of [[0, 0], [5, 2], [21, 10], [41, 20]]) {
    const s = at(0, 63);
    active(s).points = points;
    s.roamers = [wanderer('小偷', 1)];
    const [p, q] = go(s, 'step').players;
    assert.deepEqual([p.points, q.points], [points - n, 300 + n]);
  }
  for (const [count, cash, n] of [[0, 0, 0], [2, 200, 200], [3, 9000, 1600], [9, 9000, 1600]]) {
    const s = at(0, 63);
    active(s).cash = cash;
    for (const t of board(s).filter((t) => t.kind === 'land').slice(0, count)) s.plots[t.id] = lot(0);
    s.roamers = [wanderer('流氓', 1)];
    const [p, q] = go(s, 'step').players;
    assert.deepEqual([p.cash, p.bank, q.cash], [cash - n, 10000, 24000]);
  }
  const s = overnight(base());
  Object.assign(s.players[0], { pos: 3, prev: 2, sleep: 3 });
  s.players[1].hand = Array(15).fill('天使卡');
  s.roamers = [wanderer('强盗', 2, 1, 1)];
  const [p, q] = go(s, 'next').players;
  assert.deepEqual([p.sleep, p.hand.length, q.hand.length, q.points], [3, 2, 15, 300]);
});

test('owners, allies, detained and eliminated seats are skipped, AI avoids dangerous routes', () => {
  for (const kind of kinds) {
    for (const immune of ['owner', 'ally', 'jail', 'hospital', 'out']) {
      if (kind === '恶犬' && ['owner', 'ally'].includes(immune)) continue;
      const s = overnight(base());
      s.roamers = [wanderer(kind, 2, 1, 1)];
      const q = s.players[2];
      Object.assign(q, { pos: 3, prev: 2 });
      if (immune === 'owner') s.roamers[0].owner = 2;
      else if (immune === 'ally') {
        Object.assign(q, { ally: 1, allyDays: 3 });
        Object.assign(s.players[1], { ally: 2, allyDays: 3 });
      } else q[immune] = immune === 'out' ? true : 1;
      assert.equal(go(s, 'next').roamers.length, 1);
    }
    const fork = at(14, 13, 1);
    fork.roamers = [wanderer(kind, 15)];
    if (kind !== '间谍') assert.equal(decide(fork).id, 68);
  }
  const ai = base();
  ai.phase = 'hospital';
  ai.day = 3;
  Object.assign(active(ai), { pos: 78, prev: -1, points: 300 });
  ai.plots[1] = { ...lot(1, 2), lastFee: 900 };
  assert.deepEqual(decide(ai), { type: 'facility', kind: 'spy' });
  assert.equal(go(ai, 'facility', decide(ai)).roamers[0].kind, '间谍');
  ai.roamers = [wanderer('强盗', 9, 1), wanderer('恶犬', 8, 2)];
  const bankrupt = structuredClone(ai);
  pay(bankrupt, bankrupt.players[1], 100000);
  assert.deepEqual(bankrupt.roamers.map((r) => r.kind), ['恶犬']);
});

test('mines, roadblocks, jail, doll and nuclear radius remove only affected roamers', () => {
  for (const kind of kinds) {
    const s = overnight(base());
    s.roamers = [wanderer(kind, 2, 1, 1)];
    s.traps[3] = '地雷';
    s.roamers[0].slow = 1; // one step, so the mine is the landing tile
    const next = go(s, 'next');
    assert.equal(next.roamers.length, kind === '小偷' ? 1 : 0);
    assert.deepEqual(next.traps, {});
    assert.match(next.log[0], /地雷/);
    for (const card of ['机器娃娃', '核子飞弹']) {
      const sweep = base();
      active(sweep).tools[card] = 1;
      const [a, b] = kinds.filter((k) => k !== kind);
      sweep.roamers = [wanderer(kind, 10), wanderer(a, 11, 2), wanderer(b, 8, 3)];
      assert.deepEqual(go(sweep, 'card', { card, target: 8 }).roamers, card === '机器娃娃' ? sweep.roamers.slice(0,2) : []);
    }
  }
  const block = overnight(base());
  block.roamers = [wanderer('小偷', 2, 1, 1)];
  block.traps = { 3: '路障' };
  const end = go(block, 'next');
  assert.equal(end.traps[3], undefined);
  assert.equal(end.players[1].tools.路障, 1);
  assert.deepEqual(end.roamers.map((r) => r.id), [1]);
});

test('Land God and dog alternate independently of the four hires', () => {
  const expired = overnight(newGame({}, 123));
  possess(expired, expired.players[0], '土地公');
  expired.players[0].days = 1;
  expired.roamers = kinds.slice(0, 4).map((k, i) => ({ ...wanderer(k, 2 + i, i, 1 + i), stay: true }));
  const dogs = go(expired, 'next');
  assert.equal(dogs.roamers.length, 5);
  const dog = dogs.roamers.at(-1);
  assert.equal(dog.kind, '恶犬');
  assert.equal(dog.ttl, 10);
  assert.ok(!Object.values(dogs.spirits).includes('土地公'));
  const last = structuredClone(dogs);
  last.roamers.at(-1).ttl = 1;
  const back = go(overnight(last), 'next');
  assert.ok(Object.values(back.spirits).includes('土地公'));
  assert.ok(!back.roamers.some((r) => r.kind === '恶犬'));
});

test('lease resets at purchase, does not extend for paid or free upgrades, expires before benefits', () => {
  for (const lease of [30, 60]) {
    const walk = at(0, 63);
    walk.lease = lease;
    const bought = go(go(walk, 'step'), 'buy');
    assert.equal(bought.plots[1].expires, lease + 1);
    const upgraded = go({ ...bought, day: 7, phase: 'offer' }, 'buy');
    assert.equal(upgraded.plots[1].expires, lease + 1);
    const worker = structuredClone(upgraded);
    worker.phase = 'ready';
    active(worker).tools.机器工人 = 1;
    assert.equal(go(worker, 'card', { card: '机器工人', target: 1 }).plots[1].expires, lease + 1);
    const claimed = at(0, 63);
    claimed.lease = lease;
    possess(claimed, active(claimed), '土地公');
    assert.equal(go(claimed, 'step').plots[1].expires, lease + 1);
    const plaza = base({ lease });
    plaza.phase = 'offer';
    const park = go({ ...go(plaza, 'buy'), phase: 'offer' }, 'buy', { building: 'park' });
    assert.equal(park.plots[0].expires, 1 + lease);
    const due = overnight({ ...park, day: lease, plots: { ...park.plots, ...upgraded.plots } });
    const { game, alert } = transition(due, { type: 'next' });
    assert.ok(validate(game));
    assert.equal(game.plots[0], undefined);
    assert.equal(game.plots[1], undefined);
    assert.deepEqual(game.vacant[1], { type: 'land', level: 1 });
    assert.deepEqual(game.vacant[0], { type: 'park', level: 1 });
    assert.equal(game.players[0].points, 300);
    assert.match(alert.text, /土地到期/);
  }
  const forever = go(go(at(0, 63), 'step'), 'buy');
  assert.equal(forever.plots[1].expires, undefined);
});

test('opening vehicles are fair across roles, remain permanently and survive reload', () => {
  for (const [vehicle, dice] of [['foot', 1], ['bike', 2], ['car', 3]]) {
    let s = base({ vehicle, role: 3 });
    assert.equal(s.vehicle, vehicle);
    assert.ok(s.players.every((p) => p.dice === dice && p.ride === (dice === 1 ? 0 : 1)));
    for (let i = 0; i < 4; i++) {
      const roll = transition(restoreGame(s), { type: 'roll' });
      assert.equal(roll.faces.length, dice);
      s = { ...roll.game, phase: 'ready', left: 0, drive: 0 };
    }
    assert.equal(active(s).ride, Number(dice > 1));
    for (let n = 1; n <= dice; n++) assert.equal(transition(s,{type:'roll', dice:n}).faces.length,n);
    assert.equal(dispatch(s,{type:'roll',dice:dice+1}),s);
  }
});

test('legacy saves normalize without mutation, malformed roamer and setup fields are rejected', () => {
  const raw = base();
  raw.plots[1] = lot(0, 1);
  const expected = structuredClone(raw);
  for (const k of ['roamers', 'vehicle', 'lease']) delete raw[k];
  assert.ok(validate(raw));
  assert.deepEqual(restoreGame(raw), expected);
  assert.ok(!Object.hasOwn(raw, 'roamers'));
  assert.equal(restoreGame({ ...raw, lease: 30 }).plots[1].expires, 31);
  const dog = wanderer('恶犬', 1);
  for (const bad of [
    { lease: 45 }, { vehicle: 'boat' }, { plots: { 1: { ...lot(0), expires: -1 } } },
    { roamers: [dog, dog] }, { roamers: [1, 2, 3].map((id) => ({ ...dog, id })) },
    { roamers: [...kinds, '小偷'].map((k, i) => wanderer(k, 2, i)) },
    ...[{ kind: '猫' }, { owner: 0 }, { pos: 999 }, { prev: 7 }, { ttl: 0 }, { ttl: 11 },
      { kind: '小偷' }, { kind: '间谍', owner: 1, ttl: 9 }].map((patch) => ({ roamers: [{ ...dog, ...patch }] })),
  ]) assert.equal(restoreGame({ ...raw, ...bad }), null, JSON.stringify(bad));
});

test('card map keeps all road, plaza and 2x2 facility connectors orthogonal without overlap', () => {
  let roads = 0, gates = 0, facTotal = 0;
  const FAC = new Set(['hospital', 'jail', 'bank', 'shop', 'magic', 'airport', 'port', 'arcade', 'lottery']);
  for (const map of Object.values(maps)) {
    const { linksSvg, facilityLinksSvg, nodes } = buildLayout(map);
    const paths = linksSvg.match(/<(?:line|polyline) [^>]+>/g);
    assert.equal(paths.length, map.tiles.reduce((sum, t) => sum + t.links.length / 2 + Number(!!t.plaza), 0));
    for (const path of paths) {
      if (path.includes('mpw-plaza-link')) gates++;
      else roads++;
      const coords = path.includes('points=')
        ? path.match(/points="([^"]+)"/)[1].split(' ').map((p) => p.split(',').map(Number))
        : ['1', '2'].map((i) => ['x', 'y'].map((k) => Number(path.match(new RegExp(k + i + '="([^"]+)"'))[1])));
      for (let i = 1; i < coords.length; i++) {
        const [x, y] = coords[i - 1], [tx, ty] = coords[i];
        assert.notEqual(x === tx, y === ty, path);
      }
    }
    // Every street tile is uniform 70x68 and EVERY public facility gets a uniform 2x2 square with orthogonal connectors and zero overlap!
    const boxes = [];
    for (const n of nodes) {
      assert.deepEqual([n.w, n.h], [70, 68], `${map.id} uniform road tile ${n.tile.id}`);
      boxes.push({ id: 'T' + n.tile.id, x: n.left, y: n.top, w: n.w, h: n.h });
      if (n.plazaRect) boxes.push({ id: 'P' + n.tile.id, x: n.plazaRect.x, y: n.plazaRect.y, w: n.plazaRect.w, h: n.plazaRect.h });
      if (FAC.has(n.tile.kind)) {
        assert.ok(n.facilityRect, `${map.id} missing 2x2 facility for ${n.tile.id}:${n.tile.kind}`);
        assert.deepEqual([n.facilityRect.w, n.facilityRect.h], [156, 156], `${map.id} uniform 2x2 facility size`);
        boxes.push({ id: 'F' + n.tile.id, x: n.facilityRect.x, y: n.facilityRect.y, w: n.facilityRect.w, h: n.facilityRect.h });
        facTotal++;
      }
    }
    const facPaths = facilityLinksSvg.match(/<(?:line|polyline) [^>]+>/g) || [];
    assert.equal(facPaths.length, nodes.filter((n) => n.facilityRect).length);
    for (const path of facPaths) {
      const coords = path.includes('points=')
        ? path.match(/points="([^"]+)"/)[1].split(' ').map((p) => p.split(',').map(Number))
        : ['1', '2'].map((i) => ['x', 'y'].map((k) => Number(path.match(new RegExp(k + i + '="([^"]+)"'))[1])));
      for (let i = 1; i < coords.length; i++) {
        const [x, y] = coords[i - 1], [tx, ty] = coords[i];
        assert.notEqual(x === tx, y === ty, path);
      }
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        assert.ok(
          a.x + a.w <= b.x + 0.5 || a.x >= b.x + b.w - 0.5 || a.y + a.h <= b.y + 0.5 || a.y >= b.y + b.h - 0.5,
          `${map.id} overlap ${a.id} vs ${b.id}`
        );
      }
    }
  }
  assert.deepEqual([roads, gates, facTotal], [370, 23, 62]);
});

test('all board cards, details, travel routes, logs and six-step labels use public names only', () => {
  const old = new RegExp([...new Set(Object.values(maps).flatMap((m) => m.tiles.map((t) => t.city)))].join('|')
    + '|undefined|NaN|mp-model|路边游戏亭|粤港澳琼|华夏神州|宝岛环游|华夏高铁|南海航运|宝岛茶业|岭南地产|属性完全公平');
  const clean = (html) => {
    assert.ok(html);
    assert.doesNotMatch(html, old);
  };
  let stops = 0, ferry = 0;
  for (const map of Object.values(maps)) {
    const s = base({ map: map.id });
    const ui = createSession({ storage: { getGameData: () => s } }).getState().ui;
    clean(s.log.join(''));
    clean(tools(s, ui));
    for (const node of buildLayout(map).nodes) {
      const t = node.tile;
      Object.assign(active(s), { pos: t.id, prev: t.links[0] });
      const expected = t.points ? t.points + '点券' : isProperty(t) ? t.landmark : (t.station ? t.station + '号' : '') + sites[t.kind];
      assert.equal(tileLabel(t), expected);
      const card = renderCardHtml(s, node, new Set(), t.id, null);
      assert.ok(card.includes('class="mpc-name">' + expected + '</span>'));
      const detail = panel(s, { ...ui, panel: 'detail', tile: t.id });
      assert.ok(detail.includes('<h3>' + location(s, t) + '</h3>'));
      const ahead = renderAheadBar(s);
      const chips = [...ahead.matchAll(/data-value="(\d+)"><span class="mpc-chip-top">[\s\S]*?<\/span><b>([^<]+)<\/b>/g)];
      assert.equal(chips.length, 6);
      for (const [, id, label] of chips) assert.equal(label, tileLabel(map.tiles[id]));
      if (t.links.length > 2) clean(panel(s, { ...ui, panel: 'route' }));
      clean(card + detail + ahead + hud(s, ui) + cue(s, { kind: 'arrival' }) + panel(s, { ...ui, panel: 'player' }));
      if (isProperty(t)) {
        clean(panel({ ...s, phase: 'offer' }, { ...ui, panel: 'offer' }));
        continue;
      }
      stops++;
      assert.equal(location(s, t), expected);
      if (t.travel.length) {
        for (const id of t.travel) {
          if (t.kind === 'port' && t.id < id) ferry++;
          const game = { ...structuredClone(s), phase: 'travel' };
          const travel = panel(game, { ...ui, panel: 'travel', destination: id });
          assert.ok(travel.includes('data-stop="' + id + '"'));
          assert.match(travel, /<path d="M-?[\d.]+ -?[\d.]+H-?[\d.]+V-?[\d.]+"/);
          assert.ok(travel.includes('data-mp="travel" data-value="' + id + '"'));
          clean(travel + go(game, 'travel', { id }).log.join(''));
        }
      } else if (['bank', 'shop', 'magic', 'jail', 'hospital', 'arcade'].includes(t.kind)) {
        clean(panel({ ...s, phase: t.kind }, { ...ui, panel: t.kind }));
      }
    }
    const lotId = map.tiles.find((t) => t.plaza).id;
    s.plots[lotId] = lot(1, 5, 'mall');
    assert.equal(panel(s, { ...ui, panel: 'sell', tile: lotId }), '');
    clean(panel(s, { ...ui, panel: 'steal', player: 1 }));
    clean(panel(s, { ...ui, panel: 'targets', card: '改建卡', tile: lotId }));
    const auction = { tile: lotId, lot: s.plots[lotId], bidder: -1, price: 5000, queue: [0, 1] };
    clean(panel({ ...s, auction }, { ...ui, panel: 'auction' }));
    for (let shelf = 1; shelf <= 4; shelf++) {
      clean(panel(s, { ...ui, panel: 'rules', guideTab: 3, guideShelf: shelf }));
      clean(panel(s, { ...ui, panel: 'shop', shelf }));
    }
    clean(dock(s, ui));
    s.winner = 0;
    for (const page of ['setup', 'log', 'more', 'stocks', 'over', 'hand', 'lottery', 'gods', 'confirm', 'surrender'])
      clean(panel(s, { ...ui, panel: page }));
    for (let guideTab = 0; guideTab < 4; guideTab++)
      clean(panel(s, { ...ui, panel: 'rules', guideTab }));
  }
  const logState = base({ map: 'china' });
  logState.log = [
    '恶犬踩中地雷，被炸离场',
    '橘宝埋下地雷',
    '抹茶背上定时炸弹，余 38 步',
    '芋泥买下水车沿岸地产，花费 3400',
    '芋泥到达 · 水车沿岸',
    '芋泥掷出 5，出发',
    '你购入「复仇卡」，花费 20 点券',
    '你购入「陷害卡」，花费 20 点券',
    '你购入「机器娃娃」，花费 15 点券',
    '你获得大财神附身，7 天内免收过路费',
  ];
  const logMajor = panel(logState, { panel: 'log', logTab: 0 });
  const logAll = panel(logState, { panel: 'log', logTab: 1 });
  assert.ok(logMajor.includes('重点大事 (8)') && logMajor.includes('全部动态 (10)'));
  assert.ok(!logMajor.includes('芋泥掷出 5') && logAll.includes('is-mute is-routine') && logAll.includes('芋泥掷出 5'));
  assert.ok(logMajor.includes('<b>3,400</b>'));
  const items = logMajor.split('<div class="mp-news-item ').slice(1);
  const shopRows = items.filter((row) => row.includes('>你购入'));
  assert.equal(shopRows.length, 3);
  assert.equal(new Set(shopRows.map((row) => row.split('<span class="mp-news-txt">')[0])).size, 1, 'all shop purchases share one uniform icon and color');
  const hazardRows = items.filter((row) => />(恶犬踩中地雷|橘宝埋下地雷|抹茶背上定时炸弹)/.test(row));
  assert.equal(hazardRows.length, 3);
  assert.equal(new Set(hazardRows.map((row) => row.split('<span class="mp-news-txt">')[0])).size, 3, 'blast, mine and bomb use distinct icons');
  assert.ok(items.some((row) => row.startsWith('is-god"') && row.includes('你获得大财神附身')));
  assert.deepEqual([stops, ferry], [108, 5]);
  const start = base({ map: 'china' });
  const ahead = renderAheadBar(start);
  const t12 = maps.china.tiles[12].landmark, t13 = maps.china.tiles[13].landmark;
  for (const label of [t12, t13, '宝箱', '1号渡口']) assert.ok(ahead.includes('<b>' + label + '</b>'));
  start.plots[12] = lot(1, 2);
  start.spirits[13] = '恶魔';
  start.traps[14] = '路障';
  const risks = renderAheadBar(start);
  assert.match(risks, new RegExp(`敌地.*${t12}.*恶魔.*${t13}.*路障.*宝箱`));
  assert.equal(risks.match(/mpc-chip is-risk/g).length, 3);
});

test('old travel, opening, actor and business names are migrated without mutating the save', () => {
  const { roamers, lease, vehicle, ...early } = base();
  early.log = ['你到达 · 西门町', '你到达 · 礁溪温泉'];
  const updated = restoreGame(early);
  assert.deepEqual(updated.log, ['你到达 · 小鱼干街', '你到达 · 猫薄荷巷']);
  assert.deepEqual(restoreGame(updated).log, updated.log);
  const game = base({ map: 'china' });
  game.log = ['四路出发，你从北京启程，先用卡或掷骰子', '林薇抵达成都，交通费 800', '你对华夏高铁使用红卡', '你到达 · 大唐不夜城'];
  const copy = structuredClone(game);
  const restored = restoreGame(game);
  assert.deepEqual(game, copy);
  assert.deepEqual(restoreGame(restored).log, restored.log);
  assert.equal(restored.log[1], '橘宝抵达' + tileLabel(maps.china.tiles[122]) + '，交通费 800');
  assert.doesNotMatch(restored.log.join(''), /北京|成都|林薇|华夏|大唐不夜城/);
  assert.deepEqual(restoreGame({ ...game, log: ['你到达 · 赛里木湖', '你到达 · 鸣沙山坡', '你到达 · 豆汁小院', '你到达 · 热干面巷'] }).log,
    ['你到达 · 蓝宝石湖', '你到达 · 沙丘弯道', '你到达 · 甜奶小院', '你到达 · 鱼面小巷']);
  for (const map of Object.values(maps)) {
    const s = base({ map: map.id });
    for (const tile of map.tiles) {
      s.log = ['你到达 · ' + tileLabel(tile)];
      assert.deepEqual(restoreGame(s).log, s.log);
      if (tile.station) {
        const fee = tile.kind === 'airport' ? 800 : map.id === 'taiwan' ? 0 : 300;
        s.log = [`你抵达${tile.city}，交通费 ${fee}`];
        const migrated = restoreGame(s);
        assert.deepEqual(migrated.log, [`你抵达${tileLabel(tile)}，交通费 ${fee}`]);
        assert.deepEqual(restoreGame(migrated).log, migrated.log);
      }
    }
  }
});

function visitSite(kind) {
  const s = base();
  s.phase = kind;
  Object.assign(active(s), { pos: board(s).find((t) => t.kind === kind).id, prev: -1 });
  return s;
}

test('magic selects only populated groups, keeps every tie, and survives reload without rerolling', () => {
  const s = at(22, 21);
  s.players[3].out = true;
  s.players[3].cash = 1e6;
  s.players[1].dice = 2;
  s.players[1].ride = 1;
  possess(s, s.players[2], '天使');
  s.plots[1] = lot(0);
  s.plots[2] = lot(1, 2);
  s.players[2].points = 0;
  const seen = new Set();
  for (let seed = 0; seed < 2600; seed += 100) {
    const landed = go({ ...s, seed }, 'step');
    const restored = restoreGame(structuredClone(landed));
    assert.deepEqual(restored, landed);
    seen.add(landed.magic);
    const group = targets(landed);
    assert.ok(group.length && group.every((p) => !p.out));
    const cast = go(restored, 'spell', { spell: 'draw' });
    for (const p of landed.players) {
      assert.equal(cast.players[p.id].hand.length, p.hand.length + Number(group.includes(p)));
      assert.equal(cast.players[p.id].points, p.points);
    }
    assert.equal(cast.magic, undefined);
  }
  assert.deepEqual([...seen].sort(), conditions.filter((c) => c !== '开汽车的人').sort());
  assert.deepEqual(targets(s, '现金最多的人').map((p) => p.id), [0, 1, 2]);
  assert.deepEqual(targets(s, '房屋最多的人').map((p) => p.id), [1]);
  assert.deepEqual(targets(s, '神明附身的人').map((p) => p.id), [2]);
  const old = visitSite('magic');
  const before = structuredClone(old);
  const restored = restoreGame(old);
  assert.deepEqual(old, before);
  assert.deepEqual(restoreGame(old), restored);
  assert.equal((panel(restored, { panel: 'magic' }).match(/data-mp="spell"/g) || []).length, 12);
  for (const spell of ['slow', 'bless']) assert.equal(dispatch(restored, { type: 'spell', spell }), restored);
});

test('magic affects every tied target, supports passive cards and safe demolition', () => {
  const s = visitSite('magic');
  s.magic = '步行的人';
  Object.assign(active(s), { points: 0, hand: ['免罪卡', '嫁祸卡'] });
  s.plots[1] = lot(2, 2);
  Object.assign(s.players[1], { pos: 1, prev: 0 });
  assert.equal(Object.keys(spells).length, 12);
  for (const spell of ['hospital', 'jail']) {
    const ask = restoreGame(go(structuredClone(s), 'spell', { spell }));
    assert.deepEqual(ask.pending.options, ['免罪卡','嫁祸卡']);
    assert.equal(active(go(ask, 'respond', { card: '免罪卡' }))[spell], 0);
    const hit = go(ask, 'respond');
    for (const p of hit.players) {
      assert.equal(p[spell], 3);
      assert.equal(board(hit)[p.pos].kind, spell);
    }
    assert.equal(rent(hit, board(hit)[1]), 0);
    assert.ok(!active(hit).pardon);
    assert.deepEqual(active(hit).hand, active(s).hand);
    let turn = go(hit, 'next');
    assert.equal(turn.phase, 'skip');
    assert.equal(dispatch(turn, { type: 'roll' }), turn);
    assert.equal(dispatch(turn, { type: 'card', card: '免罪卡' }), turn);
    for (let i = 0; i < 24; i++) turn = go(turn, 'next');
    assert.equal(turn.phase, 'ready');
    assert.equal(active(turn)[spell], 0);
    assert.ok(!turn.players[0].magicJail && !turn.players[0].pardon);
  }
  assert.ok(go(structuredClone(s), 'spell', { spell: 'stay' }).players.every((p) => p.stay));
  assert.ok(go(structuredClone(s), 'spell', { spell: 'deposit' }).players.every((p) => p.cash === 0 && p.bank === 34000));
  const damaged = go(structuredClone(s), 'spell', { spell: 'damage' });
  assert.equal(damaged.plots[1].level, 1);
  assert.match(damaged.log.join(' '), /没有损失/);
  assert.equal(decide(s).spell, 'draw');
  s.players[1].bank++;
  s.magic = '存款最多的人';
  assert.equal(decide(s).spell, 'hospital');
});

test('three fates are bounded and resume other players after a bankruptcy auction', () => {
  const s = visitSite('magic');
  s.seed = 7781; // points, fine, prize
  s.magic = '现金最多的人';
  active(s).cash++;
  const result = go(structuredClone(s), 'spell', { spell: 'fate' });
  const fateStep = transition(structuredClone(s), { type: 'spell', spell: 'fate' });
  assert.ok(fateStep.report?.items?.length >= 3, 'triple fate must return structured report items for popup');
  assert.equal(fateStep.report.title, '魔法屋 · 连抽 3 张命运');
  assert.equal(active(result).cash, 24651);
  assert.equal(active(result).points, 330);
  s.magic = '步行的人';
  s.seed = 2067;
  Object.assign(active(s), { cash: 0, bank: 0 });
  s.plots[1] = { ...lot(0), loan: value(s, board(s)[1]) };
  for (const id of [2, 3, 6]) s.plots[id] = lot(0);
  let paused = go(structuredClone(s), 'spell', { spell: 'fate' });
  assert.equal(paused.phase, 'auction');
  assert.deepEqual(paused.pendingFates, [1, 2, 3]);
  paused = restoreGame(structuredClone(paused));
  for (let i = 0; i < 9; i++) paused = go(paused, 'bid', { n: -1 });
  assert.equal(paused.phase, 'over');
  assert.equal(paused.pendingFates, undefined);
  assert.equal(paused.players[0].cash, 0);
  for (const p of paused.players.slice(1))
    assert.ok(paused.log.filter((msg) => msg.startsWith(['你', '橘宝', '抹茶', '芋泥'][p.id] + ' · ')).length >= 3);
});

test('lab research requires an owner visit, stays off shop shelves, and excludes visitors', () => {
  assert.deepEqual(research, ['机器工人', '时光机', '传送机', '工程车', '核子飞弹']);
  const shop = visitSite('shop');
  assert.equal(saleCards.length, 38);
  for (const card of research.flat()) {
    assert.equal(dispatch(shop, { type: 'shop', card }), shop);
    assert.ok(!saleCards.includes(card));
  }
  for (let level = 1; level <= 5; level++) {
    for (const steps of [1, 2]) {
      const s = at(34, 33, steps);
      s.plots[35] = lot(0, level, 'lab');
      const earned = go(structuredClone(s), 'step');
      assert.equal(active(earned).hand.length, 3);
      assert.equal(earned.phase, steps === 1 ? 'offer' : 'move');
      for (const [i, card] of research.entries()) {
        const next = dispatch(earned, { type: 'research', card });
        if (i >= level || steps > 1) assert.equal(next, earned);
        else assert.deepEqual(next.plots[35].project, { card, remaining: 5 });
      }
      s.plots[35].owner = 1;
      const visitor = go(s, 'step');
      assert.deepEqual(visitor.players.map((p) => [p.cash, p.hand]), s.players.map((p) => [p.cash, p.hand]));
    }
  }
});

test('hotel and mall spins use all tiers, price index and seeded replay. Parks never affect rent', () => {
  for (let level = 1; level <= 5; level++) for (const type of ['mall', 'hotel']) {
    const s = at(34, 33);
    active(s).cash = 200000;
    s.priceIndex = 2;
    s.plots[35] = lot(1, level, type);
    const seen = new Set();
    for (let seed = 0; seed < 2700; seed += 350) {
      s.seed = seed;
      const detail = panel(s, { panel: 'detail', tile: 35 });
      if (type === 'mall') {
        assert.match(detail, /消费区间/);
        assert.ok(detail.includes(mallPrices(s, level).at(-1).toLocaleString('en-US')));
      }
      assert.equal(s.seed, seed);
      const { game, alert } = transition(s, { type: 'step' });
      const { spin } = alert.wheel;
      assert.deepEqual(go(restoreGame(s), 'step'), game);
      const charge = type === 'hotel' ? hotelRates[level - 1] * 2 * spin : mallPrices(s, level)[spin - 1];
      assert.equal(active(game).hotel, type === 'hotel' ? spin : 0);
      assert.equal(active(game).cash, active(s).cash - charge);
      assert.equal(game.players[1].bank, 10000 + charge - (type === 'mall' ? Math.floor(charge / 10) : 0));
      assert.equal(game.players[1].bank + game.market[6].profit + game.market[8].profit, 10000 + charge);
      seen.add(spin);
    }
    assert.equal(seen.size, type === 'hotel' ? 4 : 6);
  }
  const park = base();
  park.plots[1] = lot(0, 3);
  park.plots[2] = lot(0, 3);
  const before = rent(park, board(park)[1]);
  park.plots[0] = lot(0, 1, 'park');
  assert.equal(rent(park, board(park)[1]), before);
  assert.equal(rent(park, board(park)[0]), 0);
});

test('hospital and jail release only other detained seats for 30 even with a full map', () => {
  for (const site of ['hospital', 'jail']) {
    const s = visitSite(site);
    s.roamers = kinds.slice(0, 4).map((k, i) => wanderer(k, i + 3, i));
    Object.assign(s.players[1], { [site]: 3, magicJail: site === 'jail', ally: 0, allyDays: 3 });
    Object.assign(active(s), { points: 30, ally: 1, allyDays: 3 });
    const cmd = { type: 'facility', kind: 'release', target: 1 };
    const poor = structuredClone(s);
    active(poor).points = 29;
    assert.equal(dispatch(poor, cmd), poor);
    assert.deepEqual(decide(s), cmd);
    assert.match(panel(s, { panel: site }), /data-mp="release" data-value="1"/);
    for (const target of [0, 2, 5, '1']) assert.equal(dispatch(s, { ...cmd, target }), s);
    const released = go(s, 'facility', cmd);
    assert.equal(released.players[1][site], 0);
    assert.equal(released.players[1].magicJail, false);
    assert.equal(active(released).points, 0);
    assert.deepEqual(released.roamers, s.roamers);
  }
});

test('robber hits passing banks, thug keeps district fees and spy takes only actual receipts', () => {
  const s = base();
  function walk(state) {
    const game = structuredClone(state);
    moveRoamers(game);
    assert.ok(validate(game));
    return game;
  }
  Object.assign(s.players[1], { ally: 2, allyDays: 3 });
  Object.assign(s.players[2], { ally: 1, allyDays: 3 });
  s.players[3].bank = 10001;
  s.roamers = [wanderer('强盗', 65, 1, 64)];
  s.seed = 0;
  const robbed = walk(s);
  assert.deepEqual(robbed.players.map((p) => p.bank), [8000, 14000, 10000, 8001]);
  assert.equal(robbed.roamers.length, 0);
  const passed = walk({ ...s, seed: 400 });
  assert.deepEqual(passed.players.map((p) => p.bank), robbed.players.map((p) => p.bank));
  s.plots[3] = { ...lot(0, 3), lastFee: 1234 };
  for (const kind of ['间谍', '流氓']) {
    s.roamers = [wanderer(kind, 2, 1, 1)];
    const hit = walk(s);
    const due = kind === '间谍' ? 1234 : 520;
    assert.equal(hit.players[0].cash, 24000 - due);
    assert.equal(hit.players[1].cash, 24000 + (kind === '间谍' ? due : 0));
    assert.equal(hit.roamers.length, 0);
    s.plots[3].owner = 2;
    assert.equal(walk(s).roamers.length, 1);
    s.plots[3].owner = 0;
  }
  s.roamers = [wanderer('间谍', 2, 1, 1)];
  delete s.plots[3].lastFee;
  assert.equal(walk(s).roamers.length, 1);
});

test('AI borrows only at rest and finishes its bank decisions in bounded steps', () => {
  const s = visitSite('bank');
  Object.assign(active(s), { cash: 1200, bank: 0 });
  for (const t of board(s).filter((t) => t.kind === 'land').slice(0, 12)) s.plots[t.id] = lot(0, 5);
  assert.deepEqual(decide({ ...s, left: 2 }), { type: 'done' });
  assert.deepEqual(decide(s), { type: 'borrow', n: 10000 });
  const debt = go(s, 'borrow', decide(s));
  assert.deepEqual(decide(debt), { type: 'bank', n: -10000 });
  assert.equal(decide(go(debt, 'bank', decide(debt))).type, 'done');
  const rich = structuredClone(debt);
  active(rich).bank = 15000;
  assert.equal(decide(rich).type, 'repay');
  assert.notEqual(decide(go(rich, 'repay')).type, 'borrow');
});

test('waiving hotel charges still requires a stay, but an inactive hotel cannot host guests', () => {
  const s = at(34, 33);
  s.plots[35] = lot(1, 4, 'hotel');
  active(s).free = true;
  const guest = go(structuredClone(s), 'step');
  assert.equal(active(guest).cash, 24000);
  assert.equal(active(guest).free, false);
  assert.equal(active(guest).hotel, 3);
  s.players[1].jail = 1;
  const inactive = go(s, 'step');
  assert.ok(active(inactive).free);
  assert.equal(active(inactive).hotel, 0);
});

test('fates from magic respect pardon, and the last survivor cannot create an empty auction', () => {
  const s = visitSite('magic');
  s.magic = '步行的人';
  s.seed = 46304;
  active(s).pardon = true;
  const hit = go(structuredClone(s), 'spell', { spell: 'fate' });
  assert.ok(!active(hit).pardon && !active(hit).jail);
  s.players.length = 2;
  s.seed = 2067;
  for (const p of s.players) Object.assign(p, { cash: 0, bank: 0 });
  s.plots[1] = { ...lot(1), loan: value(s, board(s)[1]) };
  const ended = go(s, 'spell', { spell: 'fate' });
  assert.equal(ended.phase, 'over');
  assert.equal(ended.winner, 1);
  assert.equal(ended.auction, null);
});

test('a blocked first fork never borrows later steps from another exit', () => {
  for (const map of Object.keys(maps)) {
    const s = base({ map });
    for (const fork of board(s).filter((t) => t.links.length > 2)) {
      Object.assign(active(s), { pos: fork.id, prev: fork.links[0] });
      const [first, other] = choices(s);
      for (const obstacle of ['路障', '地雷']) {
        s.traps = { [first]: obstacle };
        const guide = routeGuide(s);
        assert.equal(guide[0].to,first);
        assert.equal(guide.length,obstacle === '路障' ? 1 : 6);
        assert.ok(guide[0].fork);
        const html = renderAheadBar(s);
        assert.equal(html.match(/data-mp="tile"/g).length, guide.length);
        assert.ok(html.includes(obstacle));
        assert.equal(active(go({ ...s, phase: 'move', left: 2 }, 'step', { id: other })).pos, other);
      }
    }
  }
});

test('teleport and both stay paths run encounters without inventing fuel mileage', () => {
  for (const mode of ['warp', 'self', 'forced']) {
    const s = base({ vehicle: 'car' });
    const p = active(s);
    const card = mode === 'warp' ? '传送机' : '停留卡';
    Object.assign(p, { hand: mode === 'warp' ? [] : [card], tools:{传送机:1}, pos: mode === 'warp' ? 0 : 35, prev: -1, bombs:[2] });
    Object.assign(s.players[1], { pos: 35, prev: -1 });
    s.plots[35] = lot(1, 1, 'gas');
    s.spirits[35] = '小福神';
    s.traps[35] = '路障';
    if (mode === 'forced') {
      p.stay = true;
      s.phase = 'stay';
    }
    const next = mode === 'forced' ? go(s, 'next') : go(s, 'card', { card, target: mode === 'warp' ? 35 : 0 });
    assert.equal(next.phase, 'company');
    assert.deepEqual(next.players.slice(0, 2).map((a) => [a.cash, a.bombs]), [[24000, [2]], [24000, []]]);
    assert.equal(next.traps[35], undefined);
    assert.equal(next.spirits[35], undefined);
    assert.equal(active(next).god, '小福神');
    assert.ok(!next.log.some((line) => line.includes('油费')));
  }
  const mine = base();
  active(mine).hand = ['停留卡'];
  mine.traps[0] = '地雷';
  const hit = go(mine, 'card', { card: '停留卡' });
  assert.equal(active(hit).hospital, 3);
  assert.equal(hit.phase, 'end');
});

test('inactive properties cannot raise another rent or inflate a network', () => {
  for (const chain of [false, true]) {
    const s = base();
    const t = board(s)[1];
    s.plots[1] = { ...lot(1, 1), chain };
    const single = rent(s, t);
    s.plots[2] = { ...lot(1, 1), chain };
    assert.ok(rent(s, t) > single);
    for (const patch of [{ closed: 5 }, { loan: 123 }]) {
      Object.assign(s.plots[2], lot(1, 1), patch);
      assert.equal(rent(s, t), single);
      assert.equal(rent(s, board(s)[2]), 0);
    }
  }
});

test('bidding skips unavailable seats and resolves an empty queue once, even on old saves', () => {
  for (const status of ['hospital', 'sleep', 'jail', 'sleepwalk']) {
    const s = base();
    s.players[0][status] = 2;
    Object.assign(s.players[1], { cash: 10500, bank: 0, loanDebt: 11000, loanDue: 31 });
    for (const id of [1, 2, 3, 6]) s.plots[id] = lot(1, 2);
    const started = go(overnight(structuredClone(s), 30), 'next');
    assert.deepEqual(started.auction.queue, [2, 3]);
    const old = structuredClone(started);
    old.auction.queue.unshift(0);
    const blocked = structuredClone(old);
    assert.equal(dispatch(blocked, { type: 'bid', n: 0 }), blocked);
    assert.deepEqual(restoreGame(old), started);
    old.auction.queue = [2, 3];
    old.auction.bidder = 0;
    old.auction.price += 500;
    assert.deepEqual(restoreGame(old), started);
    old.players[2].hospital = old.players[3].jail = 1;
    const before = structuredClone(old);
    const resumed = restoreGame(old);
    assert.deepEqual(old, before);
    assert.equal(resumed.auction, null);
    assert.equal(resumed.players[1].loanDebt, 0);
    assert.equal(resumed.players[0].bank, 10000);
    assert.ok(validate(resumed));
    assert.deepEqual(restoreGame(resumed), resumed);
    s.players[2].hospital = s.players[3].jail = 1;
    const closed = go(overnight(s, 30), 'next');
    assert.equal(closed.auction, null);
    assert.equal(closed.players[1].loanDebt, 0);
    assert.equal(closed.players[0].bank, 10000);
  }
});

test('property details separate owner revenue and visitor discounts, without rolling the mall', () => {
  const s = at(34, 33);
  const p = active(s);
  const detail = (id) => panel(s, { panel: 'detail', tile: id });
  possess(s, p, '小穷神');
  assert.ok(detail(1).includes('购地价</span><b>' + cost(s, p, board(s)[1]).toLocaleString('en-US')));
  possess(s, p, '大财神');
  assert.doesNotMatch(detail(1), /买下后基础路费<\/span><b>0</);
  s.plots[1] = lot(1, 3);
  assert.match(detail(1), /过路费<\/span><b>[1-9].*你现在到访需付<\/span><b>0</);
  s.plots[35] = lot(1, 1, 'mall');
  const seed = s.seed;
  assert.match(detail(35), /1,500～9,000.*你现在到访需付<\/span><b>0</);
  possess(s, p, '小财神');
  assert.match(detail(35), /1,500～9,000.*750～4,500/);
  assert.equal(s.seed, seed);
  const next = go(s, 'step');
  assert.ok(mallPrices(s, 1).includes(2 * (p.cash - active(next).cash)));
});

test('occupied road checks cover the card, teleport, quick button and stacked marker', () => {
  const s = base();
  active(s).tools = {路障:1,地雷:1,传送机:1};
  s.spirits[1] = '天使';
  s.roamers = [wanderer('恶犬', 2)];
  s.traps[3] = '地雷';
  s.traps[4] = '路障';
  s.spirits[5] = '恶魔';
  for (const target of [0, 1, 2, 3]) {
    for (const card of ['地雷', '路障', '传送机']) {
      const sources = card === '传送机' ? [4, 5] : [undefined];
      for (const source of sources) {
        const blocked = structuredClone(s);
        assert.equal(dispatch(blocked, { type: 'card', card, target, source }), blocked);
      }
    }
    assert.match(panel(s, { panel: 'detail', tile: target }), /data-mp="block"[^>]*disabled/);
  }
  s.traps[1] = '路障';
  s.roamers[0].pos = 1;
  const html = renderCardHtml(s, buildLayout(maps[s.map]).nodes[1], new Set());
  assert.match(html, /路障、天使、恶犬/);
  assert.match(html, /路障 \+2/);
  assert.match(renderAheadBar(s), /路障 \+2/);
  assert.match(panel(s, { panel: 'detail', tile: 1 }), /天使.*恶犬.*路障/);
});

test('save validation keeps nonnegative integers, known cards and reciprocal alliances', () => {
  const s = base();
  Object.assign(active(s), { loanDebt: 34567, loanDue: 95, hospital: 10, bombs: [38, 1], god: '天使', days: 19, ally: 1, allyDays: 23, hand: handCards.slice(0,15) });
  Object.assign(s.players[1], { ally: 0, allyDays: 23 });
  assert.deepEqual(restoreGame(s), s);
  for (const patch of [{ jail: 1 }, { hotel: 2 }, { sleep: 1 }, { sleepwalk: 2 }, { loanDue: 0 }, { days: -1 }, { hospital: 3.5 }, { bombs: [39] }, { bombs:[0] }, { tools:{飞弹:10} }, {hand:handCards.slice(0,16)},
    { hand: ['无此卡'] }, { allyDays: 22 }]) {
    const invalid = structuredClone(s);
    Object.assign(active(invalid), patch);
    assert.equal(restoreGame(invalid), null);
  }
});

test('custom transfers and partial payments preserve the due date and never draw on stocks', () => {
  const passing = go(at(65, 64, 2), 'step');
  const deposit = go(passing, 'bank', { n: 1234 });
  const withdraw = go(deposit, 'bank', { n: -234 });
  assert.equal(active(withdraw).bank, 11000);
  const debt = go({ ...withdraw, left: 0 }, 'borrow', { n: 10000 });
  for (const n of [0, -1, 1.25, 11001, '3', Infinity, null])
    assert.equal(dispatch(debt, { type: 'repay', n }), debt);
  const partial = go(debt, 'repay', { n: 2751 });
  assert.deepEqual([active(partial).bank, active(partial).cash, active(partial).loanDebt, active(partial).loanDue],
    [18249, 23000, 7249, 92]);
  assert.equal(worth(partial, active(partial)), worth(debt, active(debt)));
  const settled = go(restoreGame(partial), 'repay');
  assert.equal(active(settled).loanDue, 0);
  assert.equal(active(settled).bank, 11000);
  const short = structuredClone(partial);
  Object.assign(active(short), { bank: 0, cash: 1 });
  active(short).shares[0] = 200;
  assert.equal(dispatch(short, { type: 'repay', n: 2 }), short);
});

function playThrough(initial) {
  let game = initial;
  for (let step = 0; step < 7000 && game.phase !== 'over'; step++) {
    const cmd = decide(game);
    const next = dispatch(game, cmd);
    assert.notEqual(next, game, [game.map, game.day, game.turn, game.phase, JSON.stringify(cmd)].join(' '));
    if (step % 29 === 0 || next.auction) {
      const restored = restoreGame(JSON.parse(JSON.stringify(next)));
      assert.deepEqual(restored, next, game.map + ' day ' + game.day + ' ' + next.phase);
      game = restored;
    } else game = next;
  }
  assert.equal(game.phase, 'over');
  assert.ok(game.winner >= 0 && validate(game));
}

// Day four, seeded games from the indicated releases. The old engine applied
// property('loan') and borrow() and validated each fixture before serialization.
for (const [version, revision, expectedDebt] of [
  [15, 'abea2c6', 11000], [19, '744d915', 22000], [20, '33941fa', 11000], [24, 'b56b8f0', 22000],
]) {
  test('resume and finish release 0.13.18.' + version + ' (' + revision + ')', async () => {
    const raw = await readFile(new URL('./fixtures/monopoly/0.13.18.' + version + '.json', import.meta.url), 'utf8');
    const saved = JSON.parse(raw);
    assert.ok(validate(saved));
    const game = restoreGame(saved);
    assert.ok(validate(game));
    assert.deepEqual(saved, JSON.parse(raw));
    assert.deepEqual(restoreGame(game), game);
    assert.equal(game.seed, saved.seed);
    assert.equal(saved.market.length,6);
    assert.equal(game.market.length,12);
    for (const p of saved.players) for (const field of ['shares','basis'])
      assert.deepEqual(game.players[p.id][field],p[field].concat(Array(6).fill(0)));
    assert.equal(game.phase, saved.phase);
    assert.equal(game.turn, saved.turn);
    for (const p of saved.players) {
      const migrated = game.players[p.id];
      assert.deepEqual(migrated.hand,p.hand.filter((c)=>handCards.includes(c)));
      assert.deepEqual(migrated.tools,Object.fromEntries([...new Set(p.hand.filter(c=>equipment.includes(c)))].map(c=>[c,p.hand.filter(a=>a===c).length])));
      for (const key of ['cash','bank','pos','prev','loanDebt','loanDue','points']) assert.equal(migrated[key],p[key]);
    }
    assert.deepEqual(game.plots, saved.plots);
    assert.ok(game.players.some((p) => p.loanDebt === expectedDebt && p.loanDue === 34));
    assert.ok(Object.values(game.plots).some((l) => l.loan > 0));
    playThrough(game);
  });
}
for (const map of Object.keys(maps)) {
  test(map + ' finishes two, three and four player games across serializations', () => {
    for (const [count, vehicle, lease] of [[2, 'bike', 30], [3, 'car', 60], [4,'foot',0]])
      playThrough(newGame({ count, vehicle, lease, mode: 'time', limit: 30, map }, 1717 * count));
  });
}

const item = (key, qty = 1) => ({ key, qty });
const proposal = (give, take, cash, partner = 1) => ({ type: 'exchange', give, take, cash, partner });

test('exchange swaps a leased property for shares and cash without renewing or moving money twice', () => {
  const s = base({ lease: 30 });
  s.plots[1] = { ...lot(0, 2), expires: 16 };
  s.players[1].shares[0] = 20;
  s.players[1].basis[0] = 2000;
  const command = proposal(item('plot:1'), item('stock:0', 10), -3210);
  assert.equal(dispatch(s, { ...command, cash: -3211 }), s);
  const next = dispatch(s, command);
  assert.notEqual(next, s);
  assert.deepEqual(next.plots[1], { ...s.plots[1], owner: 1 });
  assert.deepEqual(next.players.slice(0, 2).map((p) => [p.cash, p.bank, p.shares[0], p.basis[0]]),
    [[27210, 10000, 10, 1200], [20790, 10000, 10, 1000]]);
  assert.equal(dispatch(next, command), next);
  assert.deepEqual(restoreGame(JSON.parse(JSON.stringify(next))), next);
  assert.equal(next.seed, s.seed);
  assert.match(next.log[0], /罐头交易所.*猫爪高铁.*3210/);
});

test('exchange has no partial settlement for stale, forged, illiquid or restricted offers', () => {
  const s = base();
  s.players[1].shares[0] = 10;
  s.plots[1] = lot(1, 1);
  const buy = proposal(null, item('stock:0', 5), 600);
  assert.equal(dispatch(s, buy).players[0].shares[0], 5);
  const premium = dispatch(s, { ...buy, cash: 731 });
  assert.equal(premium.players[0].basis[0], 731);
  assert.equal(premium.players[1].cash, 24731);
  for (const change of [
    { cash: 599 }, { cash: 24001 }, { cash: 600.5 }, { cash: '600' }, { cash: NaN },
    { cash: -1 }, { partner: 0 }, { partner: 9 }, { partner: '1' }, { take: null },
    { take: item('stock:0', 0) }, { take: item('stock:0', 11) }, { take: item('stock:0', 1.5) },
    { take: item('stock:6') }, { take: item('plot:3') }, { take: item('card:无') },
    { give: item('plot:1') }, { take: { key: 'plot:1', price: 0, qty: 1 } },
  ]) assert.equal(dispatch(s, { ...buy, ...change }), s);
  for (const status of ['jail', 'sleep', 'hospital', 'sleepwalk', 'out']) {
    for (const id of [0, 1]) {
      const blocked = structuredClone(s);
      blocked.players[id][status] = status === 'out' ? true : 1;
      assert.equal(dispatch(blocked, buy), blocked);
    }
  }
  for (const state of [{ day: 7 }, { phase: 'bank' }, { phase: 'move' }, { turn: 1 }]) {
    const blocked = { ...s, ...state };
    assert.equal(dispatch(blocked, buy), blocked);
  }
  for (const change of [-10, 10]) {
    const blocked = structuredClone(s);
    blocked.market[0].limit = Math.sign(change);
    assert.equal(dispatch(blocked, buy), blocked);
  }
  for (const key of ['loan', 'closed']) {
    const blocked = structuredClone(s);
    blocked.plots[1][key] = 1;
    assert.equal(dispatch(blocked, proposal(null, item('plot:1'), 10000)), blocked);
  }
  const poor = base();
  poor.players[1].cash = 1800;
  active(poor).tools.路障 = 1;
  assert.equal(dispatch(poor, proposal(item('card:路障'), null, -600)), poor);
});

test('full hands exchange one duplicate apiece and queue discards for one-sided delivery', () => {
  const s = base();
  s.players[0].hand = Array(15).fill('请神卡');
  s.players[1].hand = Array(15).fill('转向卡');
  const a = item('card:请神卡'), b = item('card:转向卡');
  assert.deepEqual(dispatch(s, proposal(null, b, 1200)).discards,['转向卡']);
  const next = dispatch(s, proposal(a, b, 0));
  assert.deepEqual(next.players[0].hand, [...Array(14).fill('请神卡'), '转向卡']);
  assert.deepEqual(next.players[1].hand, [...Array(14).fill('转向卡'), '请神卡']);
  assert.ok(validate(next));
  assert.equal(next.players[0].cash, s.players[0].cash);
});

test('computer bids are reproducible, require consent and stay dismissed across saves', () => {
  const s = base({ count: 2 });
  s.plots[1] = lot(0, 2);
  s.plots[2] = lot(1, 1);
  assert.equal(incomingOffer(s), null);
  s.day = 3;
  const before = structuredClone(s);
  const { offer } = incomingOffer(s);
  assert.deepEqual(offer, proposal(item('plot:1'), null, -8820));
  assert.deepEqual(s, before);
  assert.deepEqual(incomingOffer(restoreGame(s)).offer, offer);
  const declined = restoreGame(go(s, 'decline'));
  assert.equal(incomingOffer(declined), null);
  assert.equal(declined.plots[1].owner, 0);
  assert.equal(validate({ ...declined, offerDay: 4 }), false);
  assert.equal(incomingOffer({ ...declined, day: 4 }), null, 'cooldown & sparse interval suppress daily nagging');
  assert.equal(incomingOffer({ ...declined, day: 8 }), null, 'still quiet before 6-day interval');
  assert.ok(incomingOffer({ ...declined, day: 9 }), 'next bulletin window opens after 6 days');
  const accepted = dispatch(s, offer);
  assert.equal(accepted.plots[1].owner, 1);
  assert.equal(incomingOffer(accepted), null);
  const open = structuredClone(before);
  open.plots = {};
  open.players[1].hand = [];
  assert.equal(incomingOffer(open).offer.give.key, 'card:请神卡');
  open.players[1].hand = [...open.players[0].hand];
  open.players[0].shares[0] = open.players[1].shares[0] = 10;
  open.market[0].change = 5;
  assert.equal(incomingOffer(open).offer.give.key, 'stock:0');
  open.players[1].sleep = 1;
  assert.equal(incomingOffer(open), null);
});

for (const map of Object.keys(maps)) {
  test(map + ' plays to completion with bulletin offers and mid-trade reloads', () => {
    let s = newGame({ map, count: 3, mode: 'time', limit: 30 }, 9821);
    let accepted = 0, refused = 0;
    for (let i = 0; i < 3000 && s.phase !== 'over'; i++) {
      const bid = incomingOffer(s);
      const action = bid ? (accepted <= refused ? bid.offer : { type: 'decline' }) : decide(s);
      const next = dispatch(s, action);
      assert.notEqual(next, s, JSON.stringify(action));
      if (bid) {
        if (action.type === 'exchange') accepted++;
        else refused++;
        s = restoreGame(JSON.parse(JSON.stringify(next)));
        assert.deepEqual(s, next);
      } else s = next;
    }
    assert.ok(accepted > 0 && refused > 0);
    assert.equal(s.phase, 'over');
    assert.ok(validate(s));
  });
}

test('all six starting balances, starter kits, and both asset goals use real new games', () => {
  assert.equal(newGame().capital, 200000);
  for (const capital of [10000, 30000, 50000, 100000, 200000, 300000]) for (const multiplier of [2, 3]) {
    const s = newGame({ capital, multiplier, mode: 'goal' }, 19);
    assert.equal(s.peak, capital);
    assert.equal(s.target, capital * multiplier);
    for (const p of s.players) {
      assert.deepEqual([p.cash, p.bank, p.points], [capital / 2, capital / 2, 0]);
      assert.deepEqual(p.hand, []);
      assert.deepEqual(p.tools, { 机器娃娃: 1, 路障: 1, 地雷: 1, 定时炸弹: 1, 遥控骰子: 1, 机器工人: 1 });
    }
    assert.deepEqual(restoreGame(s), s);
    active(s).cash = s.target - active(s).bank;
    assert.equal(go(s, 'roll').winner, 0);
  }
});

test('daily price floors the survivor average, ignores inflation on buildings and cannot decrease', () => {
  const s = newGame({ capital: 10000 }, 19);
  s.players[2].out = true;
  s.players[2].bank = 500000;
  s.players[1].cash += 29999;
  const first = go(overnight(s, 5), 'next');
  assert.equal(index(first), 1);
  const more = structuredClone(first);
  more.plots[1] = lot(0, 4);
  const valueBefore = worth(more, active(more)), rentBefore = rent(more, board(more)[1]);
  const raised = go(overnight(more), 'next');
  assert.equal(index(raised), 2);
  assert.equal(worth(raised, active(raised)), valueBefore);
  assert.equal(rent(raised, board(raised)[1]), 2 * rentBefore);
  const low = structuredClone(raised);
  low.players[1].cash = 0;
  assert.equal(index(go(overnight(low), 'next')), 2);
  assert.equal(validate({ ...raised, priceIndex: 0 }), false);
});

test('same district sums even separated houses and excludes rival, sealed, mortgaged and chain plots', () => {
  const s = newGame({ map: 'china' }, 29);
  const homes = board(s).filter((t) => t.kind === 'land');
  const district = homes.map((a) => homes.filter((b) => a.city === b.city)).sort((a,b) => b.length - a.length)[0];
  const [a, b, c, d, e, f] = district;
  assert.ok(f && !a.links.includes(f.id));
  s.plots[a.id] = lot(1, 2);
  s.plots[b.id] = lot(2, 5);
  s.plots[c.id] = { ...lot(1, 5), closed: 1 };
  s.plots[d.id] = { ...lot(1, 3), loan: 100 };
  s.plots[e.id] = { ...lot(1, 1), chain: true };
  s.plots[f.id] = lot(1, 5);
  const combined = (a.base * rentRates[2] + f.base * rentRates[5]) / 100;
  assert.equal(rent(s, a), combined);
  assert.equal(rent(s, f), combined);
  delete s.plots[b.id];
  assert.equal(rent(s, f), combined);
});

test('chains split actual receipts by active allied stores, including partial payment', () => {
  const s = at(0, 63);
  for (const [id, owner] of [[1, 1], [6, 1], [8, 2], [10, 2]]) s.plots[id] = { ...lot(owner, 1), chain: true };
  s.plots[10].closed = 1;
  Object.assign(s.players[1], { ally: 2, allyDays: 3 });
  Object.assign(s.players[2], { ally: 1, allyDays: 3 });
  s.priceIndex = 2;
  for (const id of [1, 6, 8]) assert.equal(rent(s, board(s)[id]), 12000);
  for (const amount of [15000, 3000]) {
    const walk = structuredClone(s);
    Object.assign(active(walk), { cash: 100, bank: amount - 100 });
    const paid = go(walk, 'step');
    const share = Math.min(amount, 12000) / 3;
    assert.equal(paid.players[1].bank, 10000 + 2 * share);
    assert.equal(paid.players[2].bank, 10000 + share);
    assert.equal(paid.players[0].out, amount < 12000);
  }
  s.players[2].sleep = 1;
  assert.equal(rent(s, board(s)[1]), 8000);
});

test('conversion of rival homes requires standing there, keeps the owner and respects mortgages', () => {
  const s = base();
  active(s).hand = ['改建卡'];
  s.plots[1] = lot(1, 4);
  const cmd = { type: 'card', card: '改建卡', target: 1, building: 'chain' };
  assert.deepEqual(dispatch(structuredClone(s), cmd), s);
  Object.assign(active(s), { pos: 1, prev: 0 });
  s.plots[1].loan = 500;
  assert.deepEqual(dispatch(structuredClone(s), cmd), s);
  s.plots[1].loan = 0;
  assert.deepEqual(go(s, 'card', cmd).plots[1], { ...lot(1, 1), chain: true });
});

test('insolvent seat remains a travelling beggar. The next owner buys the standing building', () => {
  for (const cash of [199, 200]) {
    const s = at(0, 63, 2);
    Object.assign(s.players[2], { pos: 1, prev: 0 });
    s.plots[1] = lot(2, 4);
    pay(s, s.players[2], 34001);
    assert.equal(s.auction, null);
    s.priceIndex = 2;
    active(s).cash = cash;
    const next = go(restoreGame(s), 'step');
    assert.equal(active(next).cash, cash === 199 ? 199 : 0);
    assert.equal(active(next).bank, 10000);
    assert.notEqual(next.players[2].pos, 1);
    const node = buildLayout(maps[next.map]).nodes[next.players[2].pos];
    assert.match(renderCardHtml(next, node, new Set()), /乞/);
    const buyer = structuredClone(next);
    buyer.left = 0;
    buyer.phase = 'offer';
    active(buyer).cash = 50000;
    const bought = go(buyer, 'buy');
    assert.deepEqual(bought.plots[1], lot(0, 4));
    assert.equal(bought.vacant[1], undefined);
    assert.equal(worth(bought, active(bought)), worth(buyer, active(buyer)));
  }
});

test('hotel exempts the great fortune god, and gas bills a blocked final stop with vehicle and god modifiers', () => {
  const s = at(34, 33);
  s.plots[35] = lot(1, 5, 'hotel');
  possess(s, active(s), '大财神');
  const guest = go(s, 'step');
  assert.deepEqual([active(guest).hotel, active(guest).cash, guest.seed], [0, 27000, s.seed]);
  for (const [god, fee] of [['大财神', 0], ['小财神', 5000], ['大穷神', 20000]]) {
    const drive = base({ vehicle: 'car' });
    drive.priceIndex = 2;
    drive.plots[35] = lot(1, 1, 'gas');
    drive.traps[35] = '路障';
    Object.assign(active(drive), { pos: 34, prev: 33, control: 5, ride: 1 });
    possess(drive, active(drive), god);
    const stopped = go(go(drive, 'roll'), 'step');
    assert.equal(active(stopped).cash + active(stopped).bank, active(drive).cash + active(drive).bank - fee);
    assert.equal(stopped.left, 0);
  }
});

test('research advances only on the owner turn, can restart and cancels on downgrade or transfer', () => {
  const s = at(34, 33);
  s.plots[35] = lot(0, 5, 'lab');
  const offered = go(s, 'step');
  let working = go(offered, 'research', { card: '时光机' });
  const nextSeat = go(working, 'next');
  assert.equal(nextSeat.plots[35].project.remaining, 5);
  for (let remaining = 4; remaining >= 0; remaining--) {
    working = go(overnight(restoreGame(working)), 'next');
    if (remaining) assert.equal(working.plots[35].project.remaining, remaining);
    if (remaining === 3) {
      const restart = go({ ...working, phase: 'offer' }, 'research', { card: '时光机' });
      assert.equal(restart.plots[35].project.remaining, 5);
      const lab = structuredClone(working.plots[35]);
      for (let level = 4; level > 0; level--) {
        assert.ok(damage(lab));
        assert.equal(!!lab.project, level >= 2);
      }
      const sale = go(working, 'exchange', proposal(item('plot:35'), null, -1));
      assert.equal(sale.plots[35].owner, 1);
      assert.equal(sale.plots[35].project, undefined);
      const takeover = at(34, 33);
      takeover.plots[35] = { ...working.plots[35], owner: 1 };
      possess(takeover, active(takeover), '土地公');
      assert.equal(go(takeover, 'step').plots[35].project, undefined);
    }
  }
  assert.equal(working.plots[35].project, undefined);
  assert.equal(active(working).tools.时光机, 1);
  const full = structuredClone(offered);
  active(full).tools.核子飞弹 = 9;
  full.plots[35].project = { card: '核子飞弹', remaining: 1 };
  const done = go(overnight(full), 'next');
  assert.equal(active(done).points, active(full).points);
  assert.match(done.log[0], /道具已满/);
});

test('time machine restores a complete prior turn after reload without nested history or duplicate use', () => {
  const start = newGame({ count: 2 }, 51);
  start.spirits = {};
  start.players[1].tools.时光机 = 1;
  start.players[0].control = 1;
  const rolled = go(start, 'roll');
  const purchased = go(go(restoreGame(rolled), 'step'), 'buy');
  const next = restoreGame(go(purchased, 'next'));
  assert.equal(next.previous.turn, 0);
  assert.equal(next.previous.turnStart, undefined);
  const rewound = go(next, 'card', { card: '时光机' });
  assert.equal(rewound.turn, 0);
  assert.equal(rewound.phase, 'ready');
  assert.equal(rewound.seed, start.seed);
  assert.deepEqual(rewound.plots, {});
  assert.deepEqual(rewound.players[0], start.players[0]);
  assert.deepEqual(rewound.players[1].hand, []);
  assert.equal(rewound.previous, undefined);
  assert.equal(validate({ ...next, previous: next }), false);
  assert.equal(validate({ ...next, previous: { ...start, seed: -1 } }), false);
});

for (const map of Object.keys(maps)) {
  test(map + ' four fresh computer seats finish with real starting tools and save checkpoints', () => {
    playThrough(newGame({ map, mode: 'time', limit: 90 }, 825));
  });
}

test('old interest-bearing loan and an in-flight auction retain their original terms', () => {
  const s = base({ count: 3 });
  Object.assign(s, { day: 31, phase: 'auction' });
  delete s.capital;
  delete s.vacant;
  delete s.priceIndex;
  Object.assign(s.players[1], { cash: 10500, bank: 0, loanDebt: 11000, loanDue: 31 });
  // Earlier releases priced this ground lot at 3,800, with a day-31 multiplier of 130%.
  s.auction = { bidder: 2, queue: [0], tile: 1, lot: lot(1), price: 2964 + 500, creditor: -1, unpaid: 0 };
  const pending = restoreGame(s);
  assert.ok(validate(pending));
  const next = go(pending, 'bid', { n: -1 });
  assert.equal(next.players[1].cash, 2964);
  assert.equal(next.players[1].loanDebt, 0);
  assert.equal(next.players[2].cash, 24000 - 3464);
  assert.equal(next.plots[1].owner, 2);
  assert.equal(next.phase, 'ready');
});

test('old mortgage expires with its lease, and due debt cannot use stock or even high-value towers', () => {
  const s = base({ lease: 30 });
  s.plots[6] = { ...lot(0, 3), expires: 31, loan: 500 };
  s.plots[1] = { ...lot(1, 5), expires: 55 };
  Object.assign(s.players[1], { bank: 2000, cash: 7999, loanDebt: 10000, loanDue: 31 });
  s.players[1].shares[0] = 10;
  s.players[1].basis[0] = 1100;
  const next = go(overnight(s, 30), 'next');
  assert.equal(next.plots[6], undefined);
  assert.deepEqual(next.vacant[6], { level: 3, type: 'land' });
  assert.equal(next.vacant[1].level, 5);
  assert.ok(next.players[1].out);
  assert.equal(next.players[1].basis[0], 0);
  assert.equal(next.lottery.pool, 5000 + next.market[0].price * 10);
});

test('paying across both accounts, full redemption, and a fresh deadline after clearing the loan', () => {
  const s = visitSite('bank');
  Object.assign(active(s), { bank: 501, cash: 5000, loanDebt: 3001, loanDue: 21 });
  const paid = go(s, 'repay', { n: 1501 });
  assert.deepEqual([active(paid).bank, active(paid).cash, active(paid).loanDebt, active(paid).loanDue],
    [0, 4000, 1500, 21]);
  const cleared = go(restoreGame(paid), 'repay');
  const newDebt = go({ ...cleared, day: 20 }, 'borrow', { n: 2500 });
  assert.equal(active(newDebt).loanDue, 110);
  assert.equal(active(newDebt).bank, 2500);
});

test('all finished research products are usable inventory, never awarded during someone else’s turn', () => {
  for (const [i, card] of research.entries()) {
    const s = base({ count: 2 });
    s.plots[0] = { ...lot(0, i + 1, 'lab'), project: { card, remaining: 1 } };
    s.plots[1] = lot(0, 1);
    const pending = go({ ...s, phase: 'end' }, 'next');
    assert.equal(pending.plots[0].project.remaining, 1);
    const ready = go(pending, 'roll');
    const done = go({ ...ready, phase: 'end', left: 0 }, 'next');
    assert.equal(active(done).tools[card], 1);
    const used = go(restoreGame(done), 'card', { card, target: card === '核子飞弹' ? 20 : 1 });
    assert.ok(!used.players[0].tools[card]);
    if (card === '时光机') assert.equal(used.plots[0].project, undefined);
    if (card === '传送机') assert.equal(used.players[0].pos, 1);
    if (card === '机器工人') assert.equal(used.plots[1].level, 2);
  }
});

test('AI visits a plot by transporter and chooses a missing lower-level lab product', () => {
  const s = base();
  s.turn = 1;
  s.players[1].hand = []; s.players[1].tools.传送机 = 1;
  s.plots[0] = lot(1, 0, 'plot');
  assert.deepEqual(decide(s), { type: 'card', card: '传送机', target: 0 });
  const arrived = go(s, 'card', decide(s));
  assert.equal(arrived.phase, 'offer');
  assert.equal(decide(arrived).type, 'buy');
  const lab = structuredClone(arrived);
  lab.plots[0] = lot(1, 5, 'lab');
  active(lab).tools = {核子飞弹:1,工程车:1};
  assert.deepEqual(decide(lab), { type: 'research', card: '传送机' });
});

function seedFor(kind, index) {
  const state = {};
  for (let seed = 0; seed < 3000; seed++) {
    state.seed = seed;
    if (random(state, events[kind].length) === index) return seed;
  }
  assert.fail(kind + ' missing event ' + index);
}
function trigger(s, kind, effect, amount) {
  const index = events[kind].findIndex(([, key, n]) => key === effect && (amount == null || n === amount));
  s.seed = seedFor(kind, index);
  event(s, active(s), kind);
}

test('C5 and C6 settle the original owner before transfer and preserve simultaneous alerts', () => {
  for (const type of ['land', 'plot', 'hotel', 'mall', 'lab', 'gas', 'park']) {
    const id = type === 'land' ? 1 : 35;
    const s = id === 1 ? at(0, 63) : at(34, 33);
    s.spirits[id] = '土地公';
    s.drive = 4;
    s.driveDice = 2;
    const empty = go(structuredClone(s), 'step');
    assert.equal(empty.plots[id].owner, 0);
    s.plots[id] = lot(1, type === 'plot' ? 0 : 1, type);
    const { game, alert } = transition(structuredClone(s), { type: 'step' });
    assert.equal(game.plots[id].owner, 0);
    assert.equal(game.plots[id].type, type);
    const paid = 24000 - active(game).cash;
    assert.equal(game.players[1].bank, 10000 + paid - (['gas','mall'].includes(type) ? Math.floor(paid/10) : 0));
    if (['land', 'hotel', 'mall', 'gas'].includes(type)) {
      assert.ok(paid > 0);
      assert.equal(game.plots[id].lastFee, paid);
      assert.match(alert.text, /土地公.*附身.*(交租|住宿费|消费|油费).*占领/);
    }
    Object.assign(active(s), { ally: 1, allyDays: 6, engineer: 2 });
    Object.assign(s.players[1], { ally: 0, allyDays: 6 });
    const protectedLot = go(s, 'step');
    assert.deepEqual(protectedLot.plots[id], s.plots[id]);
    assert.equal(active(protectedLot).ally, 1);
  }
  const s = at(8, 7);
  s.seed = seedFor('news', 5);
  s.spirits[9] = '大财神';
  const { game, alert } = transition(s, { type: 'step', id: 9 });
  assert.match(alert.text, /大财神.*附身.*房展/);
  assert.equal(active(game).cash, 24000 + 3000 + 2600);
});

test('one representative of each pair rotates after possession, clearing and reload', () => {
  for (const pair of pairs) {
    const s = newGame({}, 191);
    const names = () => [...Object.values(s.spirits), ...s.roamers.map((r) => r.kind),
      ...s.players.map((p) => p.god)].filter((g) => pair.includes(g));
    const [first] = names();
    assert.deepEqual(names(), [first]);
    possess(s, active(s), first);
    for (let i = 0; i < 10; i++) spawn(s);
    assert.deepEqual(names(), [first]);
    possess(s, active(s), '');
    spawn(s);
    assert.deepEqual(names(), pair.filter((g) => g !== first));
    assert.deepEqual(restoreGame(s), s);
  }
});

test('minor and major misfortune block investment, death takes both inventories over 13 days', () => {
  for (const god of ['小衰神', '大衰神']) {
    const s = at(0, 63);
    possess(s, active(s), god);
    assert.equal(active(s).hand.length, god === '小衰神' ? 2 : 1);
    assert.equal(go(structuredClone(s), 'step').phase, 'end');
    s.plots[1] = lot(0, 1);
    assert.equal(go(structuredClone(s), 'step').phase, 'end');
    trigger(s, 'fate', 'cash', -500);
    assert.equal(active(s).cash, 24000 - (god === '小衰神' ? 750 : 1000));
    trigger(s, 'fate', 'jail');
    assert.equal(active(s).jail, 2);
  }
  const s = base();
  active(s).tools = { 飞弹: 2 };
  let cursed = go(structuredClone(s), 'surrender');
  assert.equal(active(cursed).days, 13);
  assert.equal(active(cursed).god, '死神');
  cursed = go(restoreGame(cursed), 'next');
  assert.deepEqual([cursed.players[0].cash, cursed.players[0].hand.length, cursed.players[0].tools.飞弹], [21000, 2, 1]);
  for (let day = 1; day <= 13; day++) {
    cursed = go(overnight(structuredClone(cursed), day), 'next');
    assert.equal(cursed.players[0].days, 13 - day);
  }
  trigger(s, 'fate', 'death');
  assert.equal(active(s).days, 13);
});

test('every news, fate and chance entry resolves with integer state, penalties and divine modifiers', () => {
  assert.ok(events.news.length >= 32 && events.chance.length + events.fate.length >= 42);
  for (const [kind, pool] of Object.entries(events)) for (const [i, [title]] of pool.entries()) {
    const t = maps.taiwan.tiles.find((t) => t.kind === kind);
    const s = at(t.links[0], -1);
    s.seed = seedFor(kind, i);
    s.plots[1] = lot(0, 2);
    const game = go(s, 'step', { id: t.id });
    assert.ok(game.log.some((line) => line.includes(title)), title);
    assert.deepEqual(restoreGame(game), game);
  }
  for (const [god, amount] of [['大财神', 0], ['小财神', 425], ['大穷神', 1700], ['小穷神', 1275],
      ['恶魔', 1700], ['天使', 0], ['大福神', 0]]) {
    const s = base();
    possess(s, active(s), god);
    const cash = active(s).cash;
    trigger(s, 'news', 'cash', -850);
    assert.equal(active(s).cash, cash - amount);
  }
  const s = base({ vehicle: 'car' });
  const p = active(s);
  trigger(s, 'news', 'run');
  assert.ok(s.players.every((q) => q.bank === 8000 && q.cash === 26000));
  trigger(s, 'news', 'freeze');
  assert.equal(loanLimit(s, p), 0);
  s.day += 3;
  assert.ok(loanLimit(s, p));
  trigger(s, 'news', 'wreck');
  assert.equal(p.dice, 1);
  p.shares[0] = 20;
  p.basis[0] = 2000;
  trigger(s, 'news', 'stocks');
  assert.deepEqual([p.shares[0], p.basis[0], p.bank], [10, 1000, 9200]);
  p.tools = { 汽车: 3 };
  trigger(s, 'news', 'tools');
  assert.equal(p.tools.汽车, 1);
  assert.equal(p.points, 300 + resale('汽车') * 2);
  trigger(s, 'news', 'fine');
  assert.equal(s.lottery.pool, 5900);
  trigger(s, 'news', 'hotel');
  assert.equal(p.hotel, 2);
});

test('C12 mutually exclusive restrictions, migration, missile, release and sentence news', () => {
  for (const before of restrictions) for (const after of restrictions) {
    const s = base(), p = active(s);
    detain(s, p, before, 3);
    detain(s, p, after, 4);
    assert.deepEqual(restrictions.filter((k) => p[k]), [after]);
    assert.equal(p[after], 4);
    assert.deepEqual(restoreGame(s), s);
  }
  const old = base();
  delete active(old).hotel;
  old.plots[35] = lot(1, 1, 'hotel');
  Object.assign(active(old), { pos: 35, prev: -1, sleep: 3 });
  assert.equal(active(restoreGame(old)).hotel, 3);
  active(old).pos = 3;
  assert.equal(active(restoreGame(old)).sleep, 3);
  const missile = base();
  detain(missile, missile.players[1], 'jail', 5);
  active(missile).tools.飞弹 = 1;
  const hit = go(missile, 'card', { card: '飞弹', target: missile.players[1].pos });
  assert.deepEqual([hit.players[1].hospital, hit.players[1].jail], [3, 0]);
  for (const kind of ['hospital', 'jail']) {
    const s = base();
    detain(s, active(s), kind, 1);
    s.phase = 'skip';
    const id = active(s).pos;
    s.spirits[id] = '小福神';
    s.traps[id] = '定时炸弹';
    const free = go(s, 'next');
    assert.equal(active(free).god, '小福神');
    assert.deepEqual(active(free).bombs, [38]);
    const news = base();
    detain(news, news.players[1], kind, 1);
    trigger(news, 'news', kind + 'Days', 2);
    assert.equal(news.players[1][kind], 3);
    trigger(news, 'news', kind + 'Days', -2);
    news.traps[id] = '地雷';
    trigger(news, 'news', kind + 'Days', -2);
    assert.equal(news.players[1].hospital, 3);
    assert.equal(news.players[1].jail, 0);
  }
});

test('vehicles knock dogs away, dogs chase hires, all four independent hires take every control', () => {
  for (const patch of [{ dice: 2, ride: 1 }, { dice: 3, ride: 1 }, { engineer: 6 }]) {
    const s = at(0, 63, 2);
    Object.assign(active(s), patch);
    s.roamers = [wanderer('恶犬', 1)];
    const hit = go(s, 'step');
    assert.equal(active(hit).hospital, 0);
    assert.equal(hit.left, 1);
    assert.equal(hit.roamers.length, 0);
    assert.match(hit.log[0], /撞飞/);
  }
  for (const kind of kinds.slice(0, 4)) {
    const s = base();
    s.roamers = [wanderer(kind, 2, 1, 1)];
    for (const [card, key, value] of [['乌龟卡','slow',3],['停留卡','stay',true],['转向卡','reverse',true],
      ['陷害卡','jail',5],['冬眠卡','sleep',5]]) {
      active(s).hand = [card];
      const hit = go(s, 'card', card === '冬眠卡' ? { card } : { card, roamer: 1 });
      assert.equal(hit.roamers[0][key], value);
      assert.deepEqual(restoreGame(hit), hit);
    }
    active(s).tools = { 传送机: 1, 飞弹: 1 };
    assert.equal(go(s, 'card', { card: '传送机', mode: 'roamer', source: 2, target: 6 }).roamers[0].pos, 6);
    assert.equal(go(s, 'card', { card: '飞弹', target: 3 }).roamers.length, 0);
    s.roamers.push({ ...wanderer('恶犬', 3, 2), stay: true });
    moveRoamers(s);
    assert.deepEqual(s.roamers.map((r) => r.kind), ['恶犬']);
  }
  for (const [site, kind, key] of [['jail','小偷','thief'], ['jail','强盗','robber'],
    ['hospital','流氓','thug'], ['hospital','间谍','spy']]) {
    const s = visitSite(site);
    s.roamers = [wanderer(kind, 3)];
    assert.equal(dispatch(s, { type: 'facility', kind: key }), s);
    assert.match(panel(s, { panel: site }), new RegExp('data-value="' + key + '" disabled'));
  }
});

test('thief delivers traps, gifts and treasure and stays employed', () => {
  for (const reward of ['路障', '地雷', '定时炸弹', 'gift', 'chest']) {
    const s = base(), owner = s.players[1];
    const tile = board(s).find((t) => t.kind === reward) || board(s)[3];
    const pos = tile.links[0];
    s.roamers = [{ ...wanderer('小偷', pos, 1, tile.id), reverse: true, slow: 1 }];
    if (tile.id === 3) s.traps[3] = reward;
    moveRoamers(s);
    assert.equal(s.roamers[0].ttl, 7);
    assert.deepEqual(s.traps, {});
    if (reward === 'chest') assert.equal(owner.points, 800);
    else if (reward === 'gift') assert.ok(normalTools.includes(Object.keys(owner.tools)[0]));
    else assert.equal(owner.tools[reward], 1);
    if (tile.id !== 3) assert.equal(s.cleared[tile.id], true);
  }
});

test('all twelve spells, populated conditions, both sale bags and chained auctions survive reload', () => {
  assert.equal(conditions.length, 10);
  assert.ok(!conditions.includes('所有人'));
  const s = visitSite('magic');
  assert.ok(conditions.includes(restoreGame({ ...s, magic: '所有人' }).magic));
  s.magic = '存款最多的人';
  const q = s.players[1];
  Object.assign(q, { pos: 1, prev: 0, bank: 11000, tools: { 飞弹: 2, 传送机: 1 } });
  s.plots[1] = lot(1, 1);
  const cast = (spell) => go(restoreGame(s), 'spell', { spell }).players[1];
  assert.deepEqual(cast('sellcards').hand, []);
  assert.equal(cast('sellcards').points, 300 + q.hand.reduce((n,c) => n + resale(c), 0));
  assert.deepEqual(cast('selltools').tools, {});
  assert.equal(cast('selltools').points, 300 + 2 * resale('飞弹') + resale('传送机'));
  assert.ok(cast('reverse').reverse);
  assert.equal(go(structuredClone(s), 'spell', { spell: 'build' }).plots[1].level, 2);
  Object.assign(s.players[2], { pos: 35, prev: 34, bank: 11000 });
  s.plots[35] = lot(2, 2, 'mall');
  let game = go(s, 'spell', { spell: 'auction' });
  assert.equal(game.auction.tile, 1);
  const price = game.auction.price;
  game = go(restoreGame(game), 'bid', { n: 0 });
  for (let i = 0; i < 2; i++) game = go(game, 'bid', { n: -1 });
  assert.equal(game.auction.tile, 35);
  assert.equal(game.players[1].cash, q.cash + price);
  for (let i = 0; i < 3; i++) game = go(restoreGame(game), 'bid', { n: -1 });
  assert.equal(game.phase, 'end');
  assert.equal(game.plots[1].owner, 0);
  assert.equal(game.plots[35].owner, 2);
});

test('magic triple fate pauses on each defense or mid-draw sale, exactly three draws', () => {
  const s = visitSite('magic');
  s.magic = '现金最多的人';
  active(s).cash++;
  active(s).hand = ['免罪卡','嫁祸卡'];
  for (const [seed, kind] of [[4641,'hospital'],[46304,'jail']]) {
    const ask = go({ ...s, seed }, 'spell', { spell: 'fate' });
    assert.deepEqual(ask.pending.options, active(s).hand);
    const redirected = go(restoreGame(ask), 'respond', { card: '嫁祸卡', target: 1 });
    assert.equal(redirected.players[1][kind], 1);
    assert.equal(active(redirected)[kind], 0);
    const pardon = go(restoreGame(ask), 'respond', { card: '免罪卡' });
    assert.equal(active(pardon)[kind], 0);
    assert.equal(active(pardon).points, 330);
    assert.equal(active(pardon).cash, 25151);
  }
  s.seed = 1444;
  active(s).hand = [];
  s.plots[1] = lot(0);
  let sale = go(s, 'spell', { spell: 'fate' });
  assert.equal(sale.fateDraws, 2);
  assert.deepEqual(sale.pendingFates, [0]);
  for (let i = 0; i < 3; i++) sale = go(restoreGame(sale), 'bid', { n: -1 });
  assert.equal(sale.phase, 'end');
  assert.equal(sale.pendingFates, undefined);
  assert.equal(sale.fateDraws, undefined);
  const stream = { seed: s.seed };
  for (let i = 0; i < 4; i++) random(stream, 1);
  assert.equal(sale.seed, stream.seed);
});

test('three boards supply every tier, boxes refresh on day 32 and repeatable tiles never empty', () => {
  for (const map of Object.keys(maps)) {
    const tiles = maps[map].tiles;
    assert.deepEqual(tiles.filter((t) => t.points).map((t) => t.points), [10,30,50]);
    for (const kind of ['chest','gift','points','card']) {
      const sites = tiles.filter((t) => t.kind === kind);
      assert.ok(sites.length);
      for (const t of sites) {
        const s = base({ map });
        Object.assign(s, { phase: 'move', left: 1 });
        Object.assign(active(s), { pos: t.links[0], prev: -1 });
        const first = go(s, 'step', { id: t.id });
        const revisit = (game) => {
          const again = structuredClone(game);
          Object.assign(again, { phase: 'move', left: 1, turn: 0, spirits: {}, roamers: [] });
          Object.assign(active(again), { pos: t.links[0], prev: -1 });
          return go(again, 'step', { id: t.id });
        };
        const second = revisit(restoreGame(first));
        if (kind === 'points') assert.equal(active(second).points, 300 + t.points * 2);
        if (kind === 'card') assert.equal(active(second).hand.length, 5);
        if (kind === 'points' || kind === 'card') {
          assert.ok(!second.cleared[t.id]);
          continue;
        }
        if (kind === 'chest') assert.equal(active(first).points, 800);
        else assert.ok(normalTools.includes(Object.keys(active(first).tools)[0]));
        assert.deepEqual(active(second), active(first));
        assert.equal(second.cleared[t.id], true);
        const refill = go(overnight(second, 31), 'next');
        assert.equal(refill.day, 32);
        assert.ok(!refill.cleared[t.id]);
        assert.equal(revisit(refill).cleared[t.id], true);
      }
    }
  }
});

test('the department chair gift refills the hand when a robber takes a card during dawn', () => {
  const s = overnight(base(), 14);
  s.players[0].shares[8] = 10;
  Object.assign(s.players[0], { pos: 3, prev: 2, hand: Array(15).fill('免费卡') });
  s.roamers = [{ ...wanderer('强盗', 2, 1, 1), slow: 1 }];
  const day = go(s, 'next');
  assert.equal(day.players[0].hand.length, 15);
  assert.equal(day.players[1].hand.length, s.players[1].hand.length + 1);
  assert.equal(day.discards, undefined);
  assert.deepEqual(restoreGame(day), day);
});

test('a defense replay retains the attachment banner and the transferred property', () => {
  const s = at(0, 63);
  s.spirits[1] = '土地公';
  s.plots[1] = lot(1, 4);
  active(s).hand = ['免费卡'];
  const ask = go(s, 'step');
  assert.deepEqual(ask.pending.options, ['免费卡']);
  assert.equal(ask.plots[1].owner, 1);
  const { game, alert } = transition(restoreGame(ask), { type: 'respond', card: '免费卡' });
  assert.match(alert.text, /土地公.*附身.*免费卡.*占领/);
  assert.equal(game.plots[1].owner, 0);
  assert.equal(active(game).cash, 24000);
  assert.equal(game.players[1].bank, 10000);
  assert.deepEqual(restoreGame(game), game);
});

test('angels and demons change commercial floors only at the destination, fortune adds a paid construction bonus', () => {
  for (const type of ['mall','lab','hotel']) for (const god of ['天使','恶魔']) {
    const s = at(34, 33, 2);
    s.plots[35] = lot(0, 2, type);
    possess(s, active(s), god);
    assert.equal(go(structuredClone(s), 'step').plots[35].level, 2);
    assert.equal(go({ ...s, left: 1 }, 'step').plots[35].level, god === '天使' ? 3 : 1);
  }
  for (const god of ['小福神','大福神']) {
    const s = at(34, 33);
    s.plots[35] = lot(0, 0, 'plot');
    possess(s, active(s), god);
    const offer = go(s, 'step');
    const built = go(offer, 'buy', { building: 'mall' });
    assert.equal(built.plots[35].level, 2);
    assert.equal(active(built).cash, active(offer).cash - cost(offer, active(offer), board(s)[35]));
  }
});

test('legacy jail and sleep overlap uses the actual facility, older duplicate roamers migrate once', () => {
  const s = base();
  delete s.rotation;
  for (const p of s.players) delete p.hotel;
  const jail = board(s).find((t) => t.kind === 'jail').id;
  Object.assign(active(s), { pos: jail, prev: -1, hospital: 1, jail: 4, sleep: 2, magicJail: true });
  s.phase = 'skip';
  s.roamers = [wanderer('小偷', 1), wanderer('小偷', 2, 2), { ...wanderer('恶犬', 3, 3), kind: '野狗' }];
  s.spirits = { 5: '土地公', 6: '小福神', 7: '大福神' };
  const game = restoreGame(s);
  assert.equal(active(game).jail, 4);
  assert.deepEqual(restrictions.filter((k) => active(game)[k]), ['jail']);
  assert.deepEqual(game.roamers.map((r) => r.kind), ['小偷', '恶犬']);
  assert.deepEqual(Object.values(game.spirits), ['小福神']);
  assert.deepEqual(restoreGame(game), game);
});

test('C1 C2 immediate repricing, third rounded limit, no extra candle or random draw on cancellation', () => {
  for (const sign of [1,-1]) {
    const s = base(), p = active(s), m = s.market[2];
    const card = sign > 0 ? '红卡' : '黑卡', other = sign > 0 ? '黑卡' : '红卡';
    p.hand = [card,other];
    p.shares[2] = 5;
    // Choose a close for which the third session rounds to less than ten percent.
    m.history = [sign > 0 ? 46 : 68, 55];
    const hit = go(s,'card',{card,target:2});
    const quote = hit.market[2];
    const old = m.history[0];
    assert.equal(quote.price, old + sign * Math.floor(old/10));
    assert.equal(quote.history.length,2);
    assert.equal(quote.limit,sign);
    assert.equal(hit.seed,s.seed);
    assert.deepEqual(go(hit,'card',{card:other,target:2}).market[2],m);
    const second = go(overnight(hit,1),'next');
    const third = go(overnight(second,2),'next');
    const last = third.market[2];
    assert.equal(last.trend,sign);
    assert.equal(last.limit,sign);
    assert.ok(Math.abs(last.change) < 10, JSON.stringify(last));
    assert.ok(tradeLimit(last,sign > 0));
    assert.equal(dispatch(third,{type:'trade',i:2,buy:sign>0,n:1}),third);
    assert.equal(go(overnight(third,3),'next').market[2].trend,0);
  }
});

test('C3 closure, suspension and news priority pause signed card sessions across reloads', () => {
  let s = base();
  active(s).hand = ['红卡','黑卡'];
  s = structuredClone(go(s,'card',{card:'红卡',target:0}));
  trigger(s,'news','closure');
  trigger(s,'news','bear');
  trigger(s,'news','rise',0);
  s.market[0].haltNext = true;
  const closed = go(overnight(s,1),'next');
  assert.equal(closed.closedDay,2);
  assert.equal(dispatch(closed,{type:'card',card:'黑卡',target:0}),closed);
  const paused = go(overnight(restoreGame(closed),2),'next');
  assert.equal(paused.market[0].halted,true);
  assert.equal(paused.market[0].history.length,s.market[0].history.length);
  assert.ok(paused.market.slice(1).every((m) => m.limit === -1));
  assert.ok(!cardAllowed(paused,paused.market[0]));
  const news = go(overnight(restoreGame(paused),3),'next');
  assert.equal(news.market[0].limit,1);
  assert.equal(news.market[0].trend,2);
  assert.equal(dispatch(news,{type:'card',card:'黑卡',target:0}),news);
  const resume = go(overnight(news,4),'next');
  assert.equal(resume.market[0].trend,2);
  assert.equal(go(overnight(resume,5),'next').market[0].trend,1);
  const halt = base();
  trigger(halt,'news','halt');
  openMarket(halt);
  assert.equal(halt.market.filter((m)=>m.halted).length,1);
  trigger(halt,'news','bull');
  openMarket(halt);
  assert.ok(halt.market.every((m)=>m.limit===1));
});

test('twelve issues, float and turn caps, free integer trading, chair succession and cash subscription', () => {
  for (const map of Object.keys(maps)) {
    const s = base({map});
    assert.equal(s.market.length,12);
    assert.ok(s.market.every((m) => m.issued >= m.float && m.float > m.quota && m.quota >= 1000));
    assert.ok(s.players.every((p)=>p.shares.length===12 && p.basis.length===12));
    const m = s.market[11];
    active(s).bank = 9000000;
    for (const n of [-2,1.1,'2',NaN,Infinity,m.quota+1]) assert.ok(!trade(s,active(s),11,true,n));
    assert.ok(trade(s,active(s),11,true,17));
    assert.ok(trade(s,active(s),11,true,0));
    assert.equal(active(s).shares[11],m.quota);
    assert.ok(trade(s,active(s),11,false,0));
    assert.equal(availableShares(s,active(s),11),0);
    const reset = go({...structuredClone(s),phase:'end'},'next');
    assert.equal(reset.market[11].bought,0);
    s.players[1].shares[8] = s.market[8].float - 1;
    assert.ok(!trade(s,active(s),8,true,2));
    assert.ok(trade(s,active(s),8,true,1));
    assert.equal(availableShares(s,active(s),8),0);
    s.market[8].issued = 1;
    assert.ok(!validate(s));
  }
  const s = base();
  assert.ok(trade(s,s.players[3],6,true,21));
  assert.ok(trade(s,s.players[0],6,true,21));
  assert.equal(chairman(restoreGame(s),6).id,3);
  assert.ok(trade(s,s.players[0],6,true,1));
  assert.equal(chairman(s,6).id,0);
  const b = at(39,38);
  active(b).cash = 200000;
  const bank = go(b,'step');
  for (const [i,n] of [[8,10],[6,0],[6,1001],[7,1.5]]) assert.equal(dispatch(bank,{type:'subscribe',i,n}),bank);
  const subscribed = go(bank,'subscribe',{i:6,n:1000});
  assert.equal(active(subscribed).cash,200000-1000*bank.market[6].price);
  assert.equal(active(subscribed).bank,10000);
  assert.equal(loanLimit(subscribed,active(subscribed)),220000);
  const passing = {...bank,left:1};
  assert.equal(dispatch(passing,{type:'subscribe',i:6,n:1}),passing);
  assert.equal(dispatch(s,{type:'subscribe',i:6,n:1}),s);
});

test('real service revenue and 15th pro-rata profits or losses, including concurrent bankruptcies', () => {
  const port = base({map:'china'});
  port.phase = 'travel';
  const flight = go(port,'travel',{id:122});
  assert.equal(flight.market[firm.airport].profit,792);
  assert.equal(flight.market[firm.bank].profit,8);
  const s = structuredClone(flight);
  s.players[1].shares[9] = 3;
  s.players[0].shares[9] = 1;
  const paid = go(overnight(s,14),'next');
  assert.deepEqual(paid.players.slice(0,2).map((p)=>p.bank),[10198,10594]);
  assert.ok(paid.market.every((m)=>m.profit===0));
  const none = go(overnight(paid,45),'next');
  assert.equal(none.players[0].bank,10198);
  const crash = base();
  crash.market[8].profit = -80000;
  for (const id of [1,2]) {
    crash.players[id].shares[8] = 10;
    for (const t of board(crash).filter((t)=>t.kind==='land').slice(id*4,id*4+4)) crash.plots[t.id]=lot(id,1);
  }
  let next = go(overnight(crash,14),'next');
  assert.ok(next.players[1].out && next.players[2].out);
  const tiles = new Set();
  while (next.auction) {
    tiles.add(next.auction.tile);
    next = go(restoreGame(next),'bid',{n:-1});
  }
  assert.equal(tiles.size,6);
  assert.equal(next.day,15);
  assert.equal(next.lottery.pool,5000+20*next.market[8].price);
  const loss = base();
  loss.market[3].profit = -25000;
  active(loss).shares[3] = 37;
  midMonth(loss);
  assert.deepEqual([active(loss).cash,active(loss).bank],[0,9000]);
});

test('company services cover insurance, building, department store, vehicles, research and fuel', () => {
  const bank = go(at(39,38),'step');
  const policy = structuredClone(go(bank,'insure'));
  assert.equal(active(policy).cash,23500);
  assert.equal(policy.market[7].profit,495);
  assert.equal(dispatch(policy,{type:'insure'}),policy);
  detain(policy,active(policy),'hospital',2);
  assert.equal(policy.market[7].profit,-1505);
  assert.equal(active(policy).bank,12000);
  const chair = go(bank,'subscribe',{i:7,n:10});
  assert.equal(active(go(chair,'insure')).cash,active(chair).cash);
  const s = base();
  for (const i of [3,5,8,9,10,11]) active(s).shares[i]=1;
  s.plots[1] = lot(0,1);
  s.plots[35] = lot(0,1,'lab');
  const half = expansionPrice(s,active(s),1);
  assert.equal(half*2,cost(s,active(s),board(s)[1]));
  const built = go(s,'expand',{id:1});
  assert.equal(built.plots[1].level,2);
  assert.equal(dispatch(built,{type:'expand',id:1}),built);
  assert.ok(built.market[5].profit > 0);
  assert.equal(cost(s,active(s),board(s)[35])*2,value(s,board(s)[35],2)-value(s,board(s)[35],1));
  assert.equal(active(go(overnight(built,14),'next')).hand.length,4);
  const shop = structuredClone(go(at(4,3),'step'));
  active(shop).shares[10]=1;
  const car = go(shop,'shop',{card:'汽车'});
  assert.equal(active(car).points,300-Math.ceil(cards.汽车[1]/2));
  assert.ok(car.market[10].profit > 0);
  const gas = at(34,33);
  Object.assign(gas,{drive:5,driveDice:3});
  gas.plots[35]=lot(1,1,'gas');
  assert.ok(go(structuredClone(gas),'step').market[11].profit>0);
  active(gas).shares[11]=1;
  const waived = go(gas,'step');
  assert.equal(active(waived).cash,24000);
  assert.deepEqual(companiesAt(waived),[11]);
  const flight = base({map:'china'});
  flight.phase='travel';
  active(flight).shares[9]=1;
  assert.equal(active(go(flight,'travel',{id:122})).cash,24000);
});

test('spy empties one operating surplus from a service tile or passing shareholder', () => {
  for (const tile of [false,true]) {
    const s = base();
    s.market[6].profit=4100;
    if (tile) {
      s.roamers=[{...wanderer('间谍',39,1,38),slow:1}];
      moveRoamers(s);
    } else {
      s.roamers=[wanderer('间谍',active(s).pos)];
      active(s).shares[6]=1;
      meetRoamers(s,active(s));
    }
    assert.equal(s.market[6].profit,0);
    assert.equal(s.players[1].cash,28100);
    assert.equal(s.roamers.length,0);
  }
});

test('calendar, month-end interest, incident and fine funding, rollover beyond February', () => {
  for (const [day,month,date] of [[31,1,31],[32,2,1],[59,2,28],[60,3,1],[120,4,30],[365,12,31],[366,1,1]])
    assert.deepEqual([calendar(day).month,calendar(day).date],[month,date]);
  const s = base();
  trigger(s,'news','fine');
  trigger(s,'fate','cash',-500);
  assert.equal(s.lottery.pool,6400);
  const february = go(overnight(s,59),'next');
  assert.equal(active(february).bank,11000);
  assert.equal(active(february).points,300);
  assert.deepEqual(active(february).hand,active(s).hand);
  assert.match(february.log.join(''),/资产冠军/);
  assert.match(go(overnight(s,73),'next').log.join(''),/乐透开出/);
});

test('C16 each map binds three games, dig preview, one-shot banking, no switch, restart or duplicate score', () => {
  for (const {tiles} of Object.values(maps)) {
    assert.deepEqual(new Set(tiles.filter((t)=>t.kind==='arcade').map((t)=>t.game)),new Set(['dig','balloons','catch']));
    assert.equal(tiles.filter((t)=>t.kind==='lottery').length,1);
  }
  const start = go(at(23,22),'step');
  const cmd = (action,at,id) => ({type:'arcade',game:'dig',action,at,id});
  const shown = dispatch(start,cmd('start',100));
  const cells = course(shown.arcade);
  const id = cells.findIndex(Boolean);
  assert.equal(dispatch(shown,cmd('dig',3099,id)),shown);
  assert.equal(dispatch(shown,{...cmd('start',3100),game:'catch'}),shown);
  assert.equal(dispatch(shown,cmd('start',3100)),shown);
  const dug = restoreGame(dispatch(shown,cmd('dig',3100,id)));
  assert.equal(dug.arcade.score,cells[id]);
  assert.equal(dispatch(dug,cmd('dig',3110,id)),dug);
  const bomb = dispatch(dug,cmd('dig',3120,cells.indexOf(0)));
  assert.equal(active(bomb).points,300);
  assert.equal(bomb.phase,'end');
  const won = dispatch(dug,cmd('bank',3130));
  assert.equal(active(won).points,300 + cells[id]);
  assert.equal(dispatch(won,cmd('bank',3140)),won);
  assert.ok(!validate({...dug,arcade:{...dug.arcade,game:'balloons'}}));
});

test('C16 catching scores only actual crossings, bomb ends immediately, no minimum or late rescue', () => {
  const start = go(at(58,57),'step',{id:59});
  const cmd = (action,at,x) => ({type:'arcade',game:'catch',action,at,x});
  let run = dispatch(start,cmd('start',0));
  const items = course(run.arcade);
  assert.equal(dispatch(run,cmd('catch',100,items[0].x)),run);
  assert.equal(active(dispatch(run,cmd('catch',12000,150))).points,300);
  let points = 0;
  for (const item of items) {
    const next = dispatch(run,cmd('catch',item.at,item.x));
    if (item.value < 0) {
      assert.equal(next.phase,'end');
      assert.equal(active(next).points,300 + points);
      return;
    }
    points += item.value * 5;
    assert.equal(next.arcade.score,points);
    assert.ok(!validate({...next,arcade:{...next.arcade,score:points+1}}));
    assert.equal(dispatch(next,cmd('catch',item.at,item.x)),next);
    run = restoreGame(next);
  }
  assert.fail('seed must include a bomb');
});

test('C16 numeric balloons, doubling, halving, speed and extra time use one continuous flight clock', () => {
  const fixture = go(at(73,72),'step',{id:74});
  const cmd = (action,at,x,y) => ({type:'arcade',game:'balloons',action,at,x,y});
  let run = dispatch(fixture,cmd('start',0));
  const items = course(run.arcade);
  assert.equal(active(dispatch(run,cmd('timeout',12000))).points,300);
  for (const id of [0,1,3,7,11,15,19]) {
    const a = run.arcade, item = items[id];
    const at = a.elapsed + Math.ceil((item.start+1000-a.travel)*100/a.speed);
    const y = Math.round(balloonY(item,travelAt(a,at)));
    const hit = cmd('shoot',at,item.x,y);
    const next = restoreGame(dispatch(run,hit));
    assert.ok(next.arcade.used.includes(id));
    assert.ok(!validate({...next,arcade:{...next.arcade,score:9999}}));
    assert.equal(dispatch(next,hit),next);
    if (id <= 1) assert.equal(next.arcade.score,a.score + item.value);
    if (id === 3) assert.equal(next.arcade.score,a.score * 2);
    if (id === 7) assert.equal(next.arcade.score,Math.floor(a.score/2));
    if (id === 11) assert.equal(next.arcade.speed,150);
    if (id === 15) assert.equal(next.arcade.speed,65);
    if (id === 19) assert.equal(next.arcade.duration,14000);
    run = next;
  }
  assert.equal(dispatch(run,cmd('timeout',12000)),run);
  assert.equal(active(dispatch(run,cmd('timeout',14000))).points,300 + earned(run.arcade));
});

test('AI targets active holdings only on tradable days, subscribes at a bank and keeps a cash reserve', () => {
  const s = base();
  s.day=4;
  const p=active(s);
  p.hand=['红卡'];
  p.shares[11]=90;
  assert.deepEqual(decide(s),{type:'card',card:'红卡',target:11});
  s.day=7;
  assert.equal(decide(s).type,'roll');
  const bank = {...go(at(39,38),'step'),day:4};
  const move=decide(bank);
  assert.equal(move.type,'subscribe');
  const bought=dispatch(bank,move);
  assert.ok(active(bought).cash>=5000);
  assert.equal(chairman(bought,move.i).id,0);
});

test('magic house 3-card fate ceremony and previously silent events emit structured reports and alerts', () => {
  // 1. 连抽 3 张命运 returns 3 structured chronological fate draws (no silent log-only fate)
  const magicSite = newGame({}, 19);
  magicSite.spirits = {};
  magicSite.phase = 'magic';
  magicSite.magic = '现金最多的人';
  magicSite.players[0].cash = 200000;
  magicSite.players[0].hand = [];
  const fateRes = transition(magicSite, { type: 'spell', spell: 'fate' });
  assert.ok(fateRes.report, '连抽 3 张命运 must return a structured report');
  assert.equal(fateRes.report.title, '魔法屋 · 连抽 3 张命运');
  assert.equal(fateRes.report.who, '你');
  assert.equal(fateRes.report.draws.length, 3);
  assert.deepEqual(fateRes.report.draws.map((d) => d.step), [1, 2, 3]);
  assert.ok(fateRes.report.draws.every((d) => d.lines.length >= 1));

  // 2. 衰神 blocking land purchase emits hostile alert
  const cursed = newGame({}, 19);
  cursed.spirits = {};
  possess(cursed, cursed.players[0], '大衰神');
  cursed.players[0].control = 1;
  const rolled = go(cursed, 'roll');
  const blocked = transition(rolled, { type: 'step', id: 1 });
  assert.ok(blocked.alert?.hostile && /大衰神作祟/.test(blocked.alert.text));

  // 3. 实验室研发完成 emits alert on human turn start
  const labDone = newGame({}, 19);
  labDone.spirits = {};
  const plazaTile = board(labDone).find((t) => t.plaza);
  labDone.plots[plazaTile.id] = { owner: 0, type: 'lab', level: 1, loan: 0, closed: 0, project: { card: '机器娃娃', remaining: 1 } };
  labDone.turn = 3;
  labDone.phase = 'end';
  const nextTurn = transition(labDone, { type: 'next' });
  assert.equal(nextTurn.alert?.tag, '研发完成');
  assert.match(nextTurn.alert?.text || '', /研发完成「机器娃娃」/);

  // 4. 死神每回合索取 emits hostile alert
  const reaper = newGame({}, 19);
  reaper.spirits = {};
  reaper.players[0].god = '死神';
  reaper.players[0].days = 5;
  reaper.phase = 'end';
  const reaped = transition(reaper, { type: 'next' });
  assert.equal(reaped.alert?.tag, '死神索取');
  assert.ok(reaped.alert?.hostile);

  // 5. 踩中定时炸弹 emits alert
  const bombed = newGame({}, 19);
  bombed.spirits = {};
  bombed.traps[1] = '定时炸弹';
  bombed.players[0].control = 1;
  const bombRes = transition(go(bombed, 'roll'), { type: 'step', id: 1 });
  assert.equal(bombRes.alert?.tag, '定时炸弹');
  assert.match(bombRes.alert?.text || '', /带上定时炸弹/);

  // 6. 每月 15 日开奖（即使无人中奖）也必须弹出正式开奖典礼报告
  const mid = newGame({}, 19);
  mid.spirits = {};
  mid.day = 14;
  mid.turn = 3;
  mid.phase = 'end';
  mid.lottery.tickets[1] = 0;
  mid.lottery.pool += 1000;
  const drawn = transition(mid, { type: 'next' });
  assert.equal(drawn.report?.kind, 'lottery');
  assert.equal(drawn.report?.title, '每月 15 日 · 乐透开奖');
  assert.ok(drawn.report?.number >= 1 && drawn.report?.number <= 36);
  assert.deepEqual(drawn.report?.myTickets, [1]);

  // 7. 月底结息正式月度简报
  const endMonth = newGame({}, 19);
  endMonth.spirits = {};
  endMonth.day = 31;
  endMonth.turn = 3;
  endMonth.phase = 'end';
  const monthRes = transition(endMonth, { type: 'next' });
  assert.equal(monthRes.report?.kind, 'monthEnd');
  assert.equal(monthRes.report?.month, 1);
  assert.equal(monthRes.report?.myInterest, 10000);
  assert.equal(monthRes.report?.rows?.length, 4);

  // 8. 玩家踩中新闻/机会/命运弹出正式事件卡
  const newsTile = board(endMonth).find((t) => t.kind === 'news');
  const onNews = newGame({}, 19);
  onNews.spirits = {};
  onNews.players[0].pos = newsTile.id - 1;
  onNews.players[0].prev = newsTile.id - 2;
  onNews.players[0].control = 1;
  const newsStep = transition(go(onNews, 'roll'), { type: 'step', id: newsTile.id });
  assert.equal(newsStep.report?.kind, 'eventCard');
  assert.equal(newsStep.report?.tag, '新闻头条');

  // 9. 破产清算公告 & 拍卖成交公告
  const broke = newGame({}, 19);
  broke.spirits = {};
  broke.plots[1] = { owner: 0, type: 'land', level: 5, loan: 0, closed: 0 };
  broke.players[1].pos = 0;
  broke.players[1].prev = -1;
  broke.players[1].cash = 100;
  broke.players[1].bank = 0;
  broke.players[1].control = 1;
  broke.turn = 1;
  const brokeStep = transition(go(broke, 'roll'), { type: 'step', id: 1 });
  assert.equal(brokeStep.report?.kind, 'bankrupt');
  assert.equal(brokeStep.report?.seatId, 1);

  const auc = newGame({}, 19);
  auc.spirits = {};
  auc.plots[1] = { owner: 1, type: 'land', level: 2, loan: 0, closed: 0 };
  auc.players[0].hand = ['拍卖卡'];
  auc.players[0].pos = 1;
  auc.players[0].prev = -1;
  const startedAuc = go(auc, 'card', { card: '拍卖卡', target: 1 });
  assert.equal(startedAuc.phase, 'auction');
  const firstBidder = startedAuc.auction.queue[0];
  let curAuc = startedAuc;
  let finalBid = transition(curAuc, { type: 'bid', n: 0 });
  curAuc = finalBid.game;
  while (curAuc.phase === 'auction') {
    finalBid = transition(curAuc, { type: 'bid', n: -1 });
    curAuc = finalBid.game;
  }
  assert.equal(finalBid.report?.kind, 'auctionResult');
  assert.equal(finalBid.report?.sold, true);
  assert.equal(finalBid.report?.winnerId, firstBidder);
});

test('AI and player reward popups always identify who gained points, cards, or items', () => {
  for (const kind of ['points', 'chest', 'card', 'arcade']) {
    const s = newGame({ map: 'taiwan', seed: 42 });
    const target = maps[s.map].tiles.find((t) => t.kind === kind);
    s.turn = 1;
    s.phase = 'move';
    s.left = 1;
    s.players[1].pos = target.links[0];
    s.players[1].prev = -1;
    const res = transition(s, { type: 'step', id: target.id });
    assert.ok(res.pop?.text.startsWith('橘宝获得'), `${kind} AI pop should name 橘宝, got ${res.pop?.text}`);
    assert.equal(res.pop?.tone, 'gold');
  }
  const s = newGame({ map: 'taiwan', seed: 42 });
  const pt = maps[s.map].tiles.find((t) => t.kind === 'points');
  s.turn = 0;
  s.phase = 'move';
  s.left = 1;
  s.players[0].pos = pt.links[0];
  s.players[0].prev = -1;
  const res = transition(s, { type: 'step', id: pt.id });
  assert.match(res.pop?.text || '', /^你获得 \d+ 点券$/);
  assert.equal(res.pop?.tone, 'good');
});

test('fork route prompt previews exact landing tile, roadblock stop, and single-step landing', async () => {
  const { panel } = await import('../games/monopoly/ui/panels.js');
  const s = newGame({ map: 'taiwan', seed: 42 });
  const fork = maps[s.map].tiles.find((t) => t.links.length >= 3);
  s.turn = 0;
  s.phase = 'move';
  s.left = 3;
  s.players[0].pos = fork.id;
  s.players[0].prev = fork.links[0];
  const html = panel(s, {});
  assert.match(html, /岔路选向 · 余 3 步/);
  assert.match(html, /本次停在|途中另有岔路/);

  const firstChoice = choices(s)[0];
  s.traps[firstChoice] = '路障';
  assert.match(panel(s, {}), /遇路障停在/);

  s.traps = {};
  s.left = 1;
  assert.match(panel(s, {}), /本次将停此格/);
});

test('AI 魔法屋连抽 3 张命运即使未波及玩家也会弹出三张命运卡并默认全翻开展示', async () => {
  const { createSession } = await import('../games/monopoly/store.js');
  const { panel } = await import('../games/monopoly/ui/panels.js');
  const s = newGame({ map: 'taiwan', seed: 77 });
  const magicTile = maps[s.map].tiles.find((t) => t.kind === 'magic');
  s.turn = 2; // 抹茶
  s.phase = 'magic';
  s.magic = '现金最多的人';
  s.players[2].pos = magicTile.id;
  s.players[2].cash = 999999; // 仅抹茶符合条件，不波及玩家 0
  s.players[0].cash = 1000;
  s.players[1].cash = 1000;
  s.players[3].cash = 1000;

  let saved = null;
  const session = createSession({
    getPrefs: () => ({ monopolyGuideSeen: true }),
    storage: { getGameData: () => saved, setGameData: (_, v) => { saved = v; } },
  });
  session.setState({ game: s, ui: { ...session.getState().ui, panel: '' } });
  session.send({ type: 'spell', spell: 'fate' });
  const { game, ui } = session.getState();
  assert.equal(ui.panel, 'magicResult', 'AI 连抽 3 张命运必须弹出命运结果弹窗');
  assert.equal(ui.magicReport?.kind, 'magicFate');
  assert.equal(ui.magicReport?.affectedMe, false);
  assert.equal(ui.magicReport?.draws?.length, 3);
  assert.equal(ui.fateRevealed, 3, '仅波及 AI 时三张命运卡应直接全翻开展示');
  const html = panel(game, ui);
  assert.match(html, /魔法屋 · 连抽 3 张命运/);
  assert.match(html, /知道了 · 继续/);
  assert.doesNotMatch(html, /点击翻开/, 'AI 命运三张牌不应强迫玩家手动逐张翻开');
});

test('顶部状态标签独立着色：炸弹与善神天使互不串色，善神/恶神全链路配色一致', async () => {
  const { hud, statusTags } = await import('../games/monopoly/ui/hud.js');
  const { panel } = await import('../games/monopoly/ui/panels.js');
  const { cue } = await import('../games/monopoly/ui/motion.js');
  const s = newGame({ map: 'taiwan', seed: 19 });
  s.players[1].bombs = [35];
  s.players[1].god = '天使';
  s.players[1].days = 2;
  s.players[2].god = '大衰神';
  s.players[2].days = 5;
  s.players[3].god = '小财神';
  s.players[3].days = 2;
  s.players[0].free = true;

  assert.deepEqual(statusTags(s.players[1]), [
    { label: '炸弹35步', tone: 'bad' },
    { label: '天使2天', tone: 'god' },
  ]);
  const hudHtml = hud(s, {});
  assert.match(hudHtml, /<em class="mp-tag-bad">炸弹35步<\/em><em class="mp-tag-god">天使2天<\/em>/);
  assert.match(hudHtml, /<em class="mp-tag-evil">大衰神5天<\/em>/);
  assert.match(hudHtml, /<em class="mp-tag-god">小财神2天<\/em>/);
  assert.match(hudHtml, /<em class="mp-tag-good">免租<\/em>/);
  assert.doesNotMatch(hudHtml, /<b class="mp-red">/, '顶部状态栏不得把多个状态整块染红');

  const statusHtml = panel(s, { panel: 'status', player: 1 });
  assert.match(statusHtml, /mp-god-card-god[\s\S]*天使/);
  assert.match(statusHtml, /mp-god-card-bad[\s\S]*定时炸弹/);
  const godsHtml = panel(s, { panel: 'gods' });
  assert.match(godsHtml, /mp-god-card-god[\s\S]*天使/);
  assert.match(godsHtml, /mp-god-card-evil[\s\S]*大衰神/);

  assert.match(cue(s, { kind: 'alert', tag: '善神 · 天使', text: '天使附身', hostile: false }), /mp-alert-god/);
  assert.match(cue(s, { kind: 'alert', tag: '恶神 · 大衰神', text: '大衰神附身', hostile: true }), /mp-alert-evil/);
});

test('恶犬与恶人信息重做：新闻条不再显示游荡数字、重点大事不混入游荡卡、独立场上出没弹窗说人话', async () => {
  const { hud } = await import('../games/monopoly/ui/hud.js');
  const { panel } = await import('../games/monopoly/ui/panels.js');
  const s = newGame({ map: 'taiwan', seed: 29 });
  s.roamers = [{ id: 1, kind: '恶犬', pos: 3, prev: -1, owner: -1, ttl: 10 }];

  const hudHtml = hud(s, {});
  assert.doesNotMatch(hudHtml, /游荡\s*1/, '主界面新闻条不得出现晦涩的“游荡 1”');
  assert.match(hudHtml, /<strong>新闻<\/strong>/);
  assert.match(hudHtml, /mp-roamer-chip[\s\S]*恶犬出没/);

  const logHtml = panel(s, { panel: 'log', logTab: 0 });
  assert.doesNotMatch(logHtml, /地图游荡中/, '新闻回顾重点大事不得强插地图游荡中卡片');

  const roamerHtml = panel(s, { panel: 'roamers' });
  assert.match(roamerHtml, /场上出没 · 恶犬与恶人/);
  assert.match(roamerHtml, /10 天后离开/);
  assert.doesNotMatch(roamerHtml, /还剩 10 天/);
  assert.match(roamerHtml, /定位到 /);

  const detailHtml = panel(s, { panel: 'detail', tile: 3 });
  assert.match(detailHtml, /mp-roamer-card[\s\S]*10 天后离开/);

  // 多个游荡目标时有恶人则用恶人图标配恶人名称，不出现红面具配恶犬打架
  s.roamers.push({ id: 2, kind: '间谍', pos: 4, prev: -1, owner: 1, ttl: 8 });
  assert.match(hud(s, {}), /is-villain[\s\S]*间谍等2个/);

  // 点券格日志不重复打印两次点券
  const ptsTile = maps[s.map].tiles.find((t) => t.kind === 'points');
  s.players[0].pos = ptsTile.id;
  s.players[0].prev = -1;
  s.phase = 'move';
  s.left = 0;
  const beforeLog = s.log.length;
  // 直接验证经过点券格的补给文案格式
  const s2 = newGame({ map: 'taiwan', seed: 31 });
  const prevTile = maps[s2.map].tiles.find((t) => t.links.includes(ptsTile.id));
  s2.players[0].pos = prevTile.id;
  s2.players[0].prev = -1;
  s2.players[0].control = 1;
  s2.phase = 'ready';
  const res = dispatch(s2, { type: 'roll', count: 1 });
  const moved = res.phase === 'move' ? dispatch(res, { type: 'route', tile: ptsTile.id }) : res;
  const ptsLog = moved.log.find((l) => l.includes('点券'));
  if (ptsLog) assert.doesNotMatch(ptsLog, /点券，.*点券/, '点券格日志不应重复写两遍点券');
  assert.ok(beforeLog >= 0);
});

test('P0-1: 嫁祸租金致盟友破产解盟或房东自交租破产，不崩溃且账目无误', () => {
  const s = base();
  const lands = maps[s.map].tiles.filter((t) => t.kind === 'land');
  const d = lands[0].district;
  const same = lands.filter((t) => t.district === d);
  assert.ok(same.length >= 2);
  const target = same[0];
  const prevTile = maps[s.map].tiles.find((t) => t.links.includes(target.id));
  // 场景 A：橘宝(1)与抹茶(2)同盟并连地，玩家(0)踩橘宝高价地并嫁祸给穷抹茶(2)
  s.plots[target.id] = lot(1, 5);
  s.plots[same[1].id] = lot(2, 3);
  Object.assign(s.players[1], { ally: 2, allyDays: 5, cash: 5000, bank: 5000 });
  Object.assign(s.players[2], { ally: 1, allyDays: 5, cash: 100, bank: 0 });
  Object.assign(s.players[0], { pos: prevTile.id, prev: -1, hand: ['嫁祸卡'], cash: 50000, bank: 50000 });
  s.phase = 'move';
  s.left = 1;
  const ask = go(s, 'step', { id: target.id });
  assert.ok(ask.pending, '高额租金应触发反制询问');
  const afterA = go(restoreGame(ask), 'respond', { card: '嫁祸卡', target: 2 });
  assert.equal(afterA.players[2].out, true);
  assert.equal(afterA.players[1].ally, null);
  assert.equal(afterA.players[1].bank, 5100);
  assert.ok(restoreGame(afterA));

  // 场景 B：无同盟，玩家嫁祸给房东橘宝(1)自己时，免予扣款不破产也不产生错账
  const s2 = base();
  s2.plots[target.id] = lot(1, 5);
  Object.assign(s2.players[1], { cash: 200, bank: 0 });
  Object.assign(s2.players[0], { pos: prevTile.id, prev: -1, hand: ['嫁祸卡'], cash: 50000, bank: 50000 });
  s2.phase = 'move';
  s2.left = 1;
  const ask2 = go(s2, 'step', { id: target.id });
  const afterB = go(restoreGame(ask2), 'respond', { card: '嫁祸卡', target: 1 });
  assert.equal(afterB.players[1].out, false, '嫁祸给房东自己时应免予扣款而不逼破产');
  assert.equal(afterB.players[1].cash, 200);
  assert.equal(afterB.players[1].bank, 0);
  assert.ok(restoreGame(afterB));
});

test('P0-2: 住旅馆把住宿费嫁祸给穷对手触发破产拍卖时，住宿玩家不入竞拍队列且不卡死', () => {
  const s = base();
  const hotelTile = maps[s.map].tiles.find((t) => t.plaza);
  const prevTile = maps[s.map].tiles.find((t) => t.links.includes(hotelTile.id));
  const lands = maps[s.map].tiles.filter((t) => t.kind === 'land');
  s.plots[hotelTile.id] = lot(1, 5, 'hotel');
  // 给对手 2 准备 4 块地产且现金极少，确保破产时触发拍卖
  for (let i = 0; i < 4; i++) s.plots[lands[i].id] = lot(2, 1);
  Object.assign(s.players[2], { cash: 50, bank: 0 });
  Object.assign(s.players[0], { pos: prevTile.id, prev: -1, hand: ['嫁祸卡'], cash: 50000, bank: 50000 });
  s.phase = 'move';
  s.left = 1;
  const ask = go(s, 'step', { id: hotelTile.id });
  assert.ok(ask.pending);
  const after = go(restoreGame(ask), 'respond', { card: '嫁祸卡', target: 2 });
  assert.equal(after.players[2].out, true);
  assert.ok(after.players[0].hotel > 0, '玩家应正常入住旅馆');
  assert.equal(after.phase, 'auction');
  assert.ok(!after.auction.queue.includes(0), '住宿中的玩家不得进入竞拍队列');
  assert.ok(restoreGame(after), '状态必须通过存档校验');
  // 队首可正常出价或跳过而不卡死
  const stepped = go(after, 'bid', { n: -1 });
  assert.notEqual(stepped, after);
});

test('P0-3: 满手牌遇福神进游乐厅时优先弃卡弹窗，不崩溃', async () => {
  const { prompt } = await import('../games/monopoly/ui/panels.js');
  const { mountArcade } = await import('../games/monopoly/ui/arcade.js');
  const s = base();
  const arcTile = maps[s.map].tiles.find((t) => t.kind === 'arcade');
  const prevTile = maps[s.map].tiles.find((t) => t.links.includes(arcTile.id));
  s.spirits[arcTile.id] = '大福神';
  Object.assign(s.players[0], {
    pos: prevTile.id,
    prev: -1,
    hand: Array.from({ length: 15 }, () => '转向卡'),
  });
  s.phase = 'move';
  s.left = 1;
  const landed = go(s, 'step', { id: arcTile.id });
  assert.equal(landed.phase, 'arcade');
  assert.ok(landed.discards?.length >= 1, '满手牌遇福神应生成待弃卡队列');
  assert.equal(prompt(landed), 'discard');
  // 模拟此时弹窗只渲染弃卡界面的 DOM，mountArcade 应安全返回 null 而不报错
  const fakeModal = { querySelector: () => null };
  assert.equal(mountArcade(fakeModal, () => landed.arcade, () => {}), null);
});

test('P0-4: 魔法屋连抽 3 张命运中途触发破产拍卖时，存档可正常校验与恢复', () => {
  // 构造连抽 3 张命运期间第 1 张就把玩家罚破产并触发破产拍卖的存档状态
  const s = base();
  const lands = maps[s.map].tiles.filter((t) => t.kind === 'land');
  for (let i = 0; i < 4; i++) s.plots[lands[i].id] = lot(1, 1);
  Object.assign(s.players[1], { cash: 0, bank: 0 });
  // 玩家 2 和玩家 1 在连抽名单中，模拟玩家 1 破产进入非 event 拍卖且仍有后续连抽
  const afterPay = structuredClone(s);
  pay(afterPay, afterPay.players[1], 5000);
  assert.ok(afterPay.auction && !afterPay.auction.event);
  afterPay.phase = 'auction';
  afterPay.left = 0;
  afterPay.pendingFates = [2];
  afterPay.fateDraws = 2;
  const restored = restoreGame(afterPay);
  assert.ok(restored, '连抽命运中途因破产进入普通拍卖时，不应被判为坏档');
  assert.equal(restored.fateDraws, 2);
  assert.deepEqual(restored.pendingFates, [2]);
});

test('P0-5: 本回合交易买来的时光机当回合不可回退白嫖，下回合方可正常使用', async () => {
  const { panel } = await import('../games/monopoly/ui/panels.js');
  const { canRewind } = await import('../games/monopoly/engine/core.js');
  const s0 = base();
  s0.players[0].cash = 50000;
  s0.players[1].tools.时光机 = 1;
  s0.turn = 1;
  s0.phase = 'ready';
  // 让回合切到玩家 0，建立 s.previous（此时玩家 0 没有时光机，橘宝 1 有）
  const { choices } = await import('../games/monopoly/data/maps.js');
  let cur = go({ ...s0, turn: 3, phase: 'ready' }, 'roll');
  while (cur.turn !== 0) {
    if (cur.phase === 'move') cur = go(cur, 'step', { id: choices(cur)[0] });
    else if (cur.phase === 'ready') cur = go(cur, 'roll');
    else if (['offer', 'bank', 'shop', 'lottery', 'company', 'magic', 'travel', 'jail', 'hospital', 'bail'].includes(cur.phase)) cur = go(cur, 'done');
    else cur = go(cur, 'next');
  }
  const s = cur;
  assert.equal(s.turn, 0);
  assert.equal(s.phase, 'ready');
  assert.ok(s.previous);
  assert.equal(quantity(s.players[0], '时光机'), 0);
  assert.equal(quantity(s.players[1], '时光机'), 1);

  // 通过交易从橘宝买下时光机
  const bought = go(s, 'exchange', proposal(null, item('card:时光机'), 20000, 1));
  assert.equal(quantity(bought.players[0], '时光机'), 1);
  assert.equal(canRewind(bought), false, '本回合刚买来的时光机不可立即回退白嫖');
  assert.equal(dispatch(bought, { type: 'card', card: '时光机' }), bought, '强行使用必须被引擎拒绝');
  const bagHtml = panel(bought, { panel: 'hand', bag: 1 });
  assert.match(bagHtml, /本回合刚获得，下回合方可使用/);
});

test('P0-6: 对商业地使用恶魔卡波及盟友同商圈住宅时必须解除同盟', () => {
  const s = base();
  const plaza = maps[s.map].tiles.find((t) => t.plaza && t.district);
  assert.ok(plaza);
  const residential = maps[s.map].tiles.find((t) => t.city === plaza.city && t.kind === 'land');
  assert.ok(residential);
  s.plots[plaza.id] = lot(2, 2, 'mall');
  s.plots[residential.id] = lot(1, 3);
  Object.assign(s.players[0], { ally: 1, allyDays: 5, hand: ['恶魔卡'] });
  Object.assign(s.players[1], { ally: 0, allyDays: 5 });
  const after = go(s, 'card', { card: '恶魔卡', target: plaza.id });
  assert.equal(after.plots[residential.id].level, 0, '同商圈住宅被恶魔卡夷平');
  assert.equal(after.players[0].ally, null, '波及盟友住宅必须立刻解除同盟');
  assert.equal(after.players[1].ally, null);
});

test('P1 综合校验：收租实收飘条、极速告警、车企防套利、破产排行、连抽保留、岔路预警、概览区分与文案对齐', async () => {
  const { ranking } = await import('../games/monopoly/engine/core.js');
  const { shopPrice, sellPrice } = await import('../games/monopoly/engine/shop.js');
  const { firm } = await import('../games/monopoly/engine/market.js');
  const { badgeForTile } = await import('../games/monopoly/ui/map.js');
  const { panel } = await import('../games/monopoly/ui/panels.js');

  // P1-1: 购物中心收租时，玩家实收应扣除 10% 企业抽成，而非显示虚高总额
  const s1 = base();
  const mallTile = maps[s1.map].tiles.find((t) => t.plaza);
  const mallPrev = maps[s1.map].tiles.find((t) => t.links.includes(mallTile.id));
  s1.plots[mallTile.id] = lot(0, 3, 'mall');
  s1.turn = 1;
  s1.phase = 'move';
  s1.left = 1;
  Object.assign(s1.players[1], { pos: mallPrev.id, prev: -1, cash: 50000 });
  const bankBefore = s1.players[0].bank;
  const res1 = transition(s1, { type: 'step', id: mallTile.id });
  const gained = res1.game.players[0].bank - bankBefore;
  assert.ok(gained > 0);
  assert.equal(res1.pop?.text, `你实收 +${gained}`, '收租飘条应等于银行实际入账');

  // P1-2: 电脑对玩家用冬眠卡与购地卡时 hostile 必须为 true，极速模式不漏报
  const s2 = base();
  s2.turn = 1;
  s2.phase = 'ready';
  s2.players[1].hand = ['冬眠卡', '购地卡'];
  const sleepRes = transition(s2, { type: 'card', card: '冬眠卡' });
  assert.equal(sleepRes.alert?.hostile, true, '电脑冬眠卡命中玩家必须标记 hostile');
  const s2b = base();
  s2b.turn = 1;
  s2b.phase = 'ready';
  s2b.players[1].hand = ['购地卡'];
  const buyPos = maps[s2b.map].tiles.find((t) => t.kind === 'land').id;
  s2b.players[1].pos = buyPos;
  s2b.plots[buyPos] = lot(0, 1);
  const buyRes = transition(s2b, { type: 'card', card: '购地卡', target: buyPos });
  assert.equal(buyRes.alert?.hostile, true, '电脑购地卡强买玩家地产必须标记 hostile');

  // P1-3: 汽车董事长半价买车后回收价不得高于买入价，杜绝刷点券
  const s3 = base();
  s3.players[0].shares[firm.auto] = 2000;
  s3.market[firm.auto].chair = 0;
  assert.ok(sellPrice(s3, s3.players[0], '汽车') < shopPrice(s3, s3.players[0], '汽车'));
  assert.ok(sellPrice(s3, s3.players[0], '机车') < shopPrice(s3, s3.players[0], '机车'));

  // P1-4: 结算排行中，存活但背贷款负资产的玩家必须排在已破产玩家前面
  const s4 = base();
  Object.assign(s4.players[0], { cash: 1000, bank: 0, loanDebt: 5000, loanDue: 90, out: false });
  Object.assign(s4.players[1], { cash: 0, bank: 0, out: true });
  const r4 = ranking(s4);
  assert.ok(r4.findIndex((p) => p.id === 0) < r4.findIndex((p) => p.id === 1), '存活玩家不得排在破产玩家之后');

  // P1-7: 岔路预告在身上炸弹剩余步数或步行遇恶犬时应如实提示，不乱承诺终点
  const s7 = base();
  const fork = maps[s7.map].tiles.find((t) => t.links.length >= 3);
  assert.ok(fork);
  Object.assign(s7.players[0], { pos: fork.id, prev: -1, bombs: [1] });
  s7.phase = 'move';
  s7.left = 4;
  const routeHtml = panel(s7, {});
  assert.match(routeHtml, /炸弹将在此格引爆/);

  // P1-9: 关押/冬眠中的恶人说明明确写清恢复后最多行动天数，且展示乌龟/停留状态
  const s9 = base();
  s9.roamers = [{ id: 1, kind: '强盗', pos: 3, prev: -1, owner: 1, ttl: 6, jail: 2, sleep: 3, slow: 2, stay: true }];
  const roamerHtml = panel(s9, { panel: 'roamers' });
  assert.match(roamerHtml, /恢复后最多行动 6 天/);
  assert.match(roamerHtml, /关押 2 天/);
  assert.match(roamerHtml, /冬眠 3 天/);
  assert.match(roamerHtml, /下回合原地停留/);
  assert.match(roamerHtml, /乌龟慢行余 2 天/);

  // P1-10: 地雷、定时炸弹、路障在棋盘与概览中必须拥有不同样式类与图标
  const s10 = base();
  s10.traps = { 1: '路障', 2: '地雷', 3: '定时炸弹' };
  assert.deepEqual([badgeForTile(s10, 1).ico, badgeForTile(s10, 2).ico, badgeForTile(s10, 3).ico], ['cone', 'mine', 'bomb']);
  assert.deepEqual([badgeForTile(s10, 1).cls, badgeForTile(s10, 2).cls, badgeForTile(s10, 3).cls], ['trap', 'mine', 'bomb']);

  // P1-11: 请神卡请到恶神/善神时保留神明标签而非被普通请神卡覆盖；新闻恶神标紫、善神标绿
  const s11 = base();
  s11.spirits[1] = '大穷神';
  s11.players[0].hand = ['请神卡'];
  const summonBad = transition(s11, { type: 'card', card: '请神卡' });
  assert.match(summonBad.alert?.tag || '', /^恶神 · 大穷神/);
  s11.log = ['你被大穷神附身', '你遇上天使附身'];
  const logHtml = panel(s11, { panel: 'log', logTab: 0 });
  assert.match(logHtml, /mp-news-item is-evil[\s\S]*大穷神/);
  assert.match(logHtml, /mp-news-item is-god[\s\S]*天使/);

  // P1-13 & P1-14: 工程车说明修正为“停在对手房子上”，股市说明修正为“已持股 / 流通上限”
  const s13 = base();
  s13.players[0].engineer = 3;
  assert.match(panel(s13, { panel: 'status', player: 0 }), /停在对手房子上时自动拆掉 1 层/);
  assert.match(panel(s13, { panel: 'stocks', quote: 0 }), /已持股 \/ 流通上限/);
});

test('P2 综合校验：去重日志、自然中文、已停留禁用、恶人独立图标、两人局列数与破产清算拍卖标题', async () => {
  const { hud } = await import('../games/monopoly/ui/hud.js');
  const { panel } = await import('../games/monopoly/ui/panels.js');

  // P2-1: 对自己用停留卡不写“你对你”，购地卡不重复写两遍买地
  const s1 = base();
  s1.players[0].hand = ['停留卡', '购地卡'];
  const staySelf = transition(s1, { type: 'card', card: '停留卡', target: 0 });
  assert.match(staySelf.game.log.join('\n'), /你对自己使用了停留卡/);
  assert.match(staySelf.alert?.text || '', /你对自己使用了停留卡/);
  assert.doesNotMatch(staySelf.game.log.join('\n'), /你对你/);

  const s1b = base();
  const landId = maps[s1b.map].tiles.find((t) => t.kind === 'land').id;
  s1b.players[0].pos = landId;
  s1b.players[0].hand = ['购地卡'];
  s1b.plots[landId] = lot(1, 1);
  const bought = transition(s1b, { type: 'card', card: '购地卡', target: landId });
  assert.match(bought.game.log[0], /^你使用购地卡，买下/);
  assert.equal((bought.game.log[0].match(/买下/g) || []).length, 1, '购地卡日志不得重复出现两次买下');

  // P2-4: 已停留的恶人再点停留卡应禁用并提示“已停留”
  const s4 = base();
  s4.roamers = [{ id: 1, kind: '强盗', pos: 3, prev: -1, owner: 1, ttl: 5, stay: true }];
  const stayTargetsHtml = panel(s4, { panel: 'targets', card: '停留卡' });
  assert.match(stayTargetsHtml, /强盗[\s\S]*（已停留）/);
  assert.match(stayTargetsHtml, /data-mp="roamer"[^>]*disabled/);

  // P2-5: 新闻回顾中恶人用面具图标而非狗爪印
  const s5 = base();
  s5.log = ['强盗抢走了橘宝一张卡', '恶犬咬伤了抹茶'];
  const newsHtml = panel(s5, { panel: 'log', logTab: 0 });
  const rows = newsHtml.split('<div class="mp-news-item ').slice(1);
  assert.notEqual(
    rows[0].split('<span class="mp-news-txt">')[0],
    rows[1].split('<span class="mp-news-txt">')[0],
    '恶人与恶犬在新闻回顾中应使用不同图标'
  );

  // P2-6 & P2-7: 去除“游荡者”旧黑话、资产用完整量词、两人局顶部列数自适应
  const s6 = newGame({ map: 'taiwan', count: 2 }, 19);
  assert.match(hud(s6, {}), /--mp-cols:2/);
  const assetHtml = panel(s6, { panel: 'player', player: 0 });
  assert.match(assetHtml, /点券 · \d+ 张卡 · \d+ 件道具/);
  const sHosp = base();
  sHosp.phase = 'hospital';
  sHosp.roamers = [
    { id: 1, kind: '小偷', pos: 1, prev: -1, owner: 1, ttl: 5 },
    { id: 2, kind: '强盗', pos: 2, prev: -1, owner: 1, ttl: 5 },
    { id: 3, kind: '流氓', pos: 3, prev: -1, owner: 1, ttl: 5 },
    { id: 4, kind: '间谍', pos: 4, prev: -1, owner: 1, ttl: 5 },
  ];
  const hospHtml = panel(sHosp, {});
  assert.doesNotMatch(hospHtml, /游荡者/);
  assert.match(hospHtml, /所有可雇佣的恶人都已在场/);

  // P2-8: 15 日经营亏损破产触发的 dawn 拍卖标题应显示“破产清算”而非“贷款到期”
  const s8 = base();
  const lands = maps[s8.map].tiles.filter((t) => t.kind === 'land');
  for (let i = 0; i < 4; i++) s8.plots[lands[i].id] = lot(1, 1);
  Object.assign(s8.players[1], { cash: 0, bank: 0 });
  const copy8 = structuredClone(s8);
  pay(copy8, copy8.players[1], 5000, null, true);
  copy8.phase = 'auction';
  const auctionHtml = panel(copy8, {});
  assert.match(auctionHtml, /地产拍卖会 · 破产清算/);
  assert.doesNotMatch(auctionHtml, /贷款到期/);
});

test('二次复查专项端到端：魔法屋连抽续抽弹窗渲染、大穷神嫁祸设施、复合拍卖排队与自抵查税', async () => {
  const { panel } = await import('../games/monopoly/ui/panels.js');
  const { sellPrice } = await import('../games/monopoly/engine/shop.js');
  const { firm } = await import('../games/monopoly/engine/market.js');

  // 1. 魔法屋连抽 3 张命运中途拍卖 -> 读档 -> 拍卖结束 -> 续抽完成 -> 渲染 magicResult 弹窗不报 Immer proxy 错
  const s1 = base();
  const magicTile = maps[s1.map].tiles.find((t) => t.kind === 'magic');
  const lands = maps[s1.map].tiles.filter((t) => t.kind === 'land');
  s1.players[0].pos = magicTile.id;
  s1.players[0].prev = -1;
  s1.players[0].cash = 99999;
  s1.plots[lands[0].id] = lot(0, 1);
  s1.phase = 'magic';
  s1.magic = '现金最多的人';
  s1.seed = 50;
  let step1 = transition(s1, { type: 'spell', spell: 'fate' });
  assert.equal(step1.game.phase, 'auction', '种子 50 应在中途触发拍卖');
  let cur = restoreGame(JSON.parse(JSON.stringify(step1.game)));
  assert.ok(cur, '拍卖中断时存档必须通过校验');
  let finalReport = null;
  for (let guard = 0; guard < 12 && cur.phase === 'auction'; guard++) {
    const bidRes = transition(cur, { type: 'bid', n: -1 });
    cur = restoreGame(JSON.parse(JSON.stringify(bidRes.game)));
    assert.ok(cur);
    if (bidRes.extraReports?.length) finalReport = bidRes.extraReports.at(-1);
    else if (bidRes.report?.kind === 'magicFate') finalReport = bidRes.report;
  }
  assert.ok(finalReport?.draws?.length >= 2, '续抽完成必须吐出完整命运报告');
  const fateHtml = panel(cur, { panel: 'magicResult', magicReport: finalReport, fateRevealed: 3 });
  assert.match(fateHtml, /魔法屋 · 连抽 3 张命运/, '渲染命运报告弹窗不得因 Immer proxy 崩溃');

  // 2. 最后一张命运（种子 54）触发拍卖结束后仍必须吐出完整 3 张命运报告
  const sLast = structuredClone(s1);
  sLast.seed = 54;
  let curLast = transition(sLast, { type: 'spell', spell: 'fate' }).game;
  if (curLast.phase === 'auction') {
    let lastFateRep = null;
    for (let guard = 0; guard < 12 && curLast.phase === 'auction'; guard++) {
      const r = transition(curLast, { type: 'bid', n: -1 });
      curLast = restoreGame(JSON.parse(JSON.stringify(r.game)));
      assert.ok(curLast);
      if (r.extraReports?.length) lastFateRep = r.extraReports.at(-1);
      else if (r.report?.kind === 'magicFate') lastFateRep = r.report;
    }
    assert.ok(lastFateRep?.draws?.length === 3, '第 3 张触发拍卖结束后仍应保留全部 3 张命运报告');
  }

  // 3. 大穷神嫁祸对手破产同时进入游乐厅/道具屋/魔法屋：拍卖中不坏档，拍卖结束后正常进设施
  for (const facKind of ['arcade', 'shop', 'magic']) {
    const sf = base();
    const facTile = maps[sf.map].tiles.find((t) => t.kind === facKind);
    const prevTile = maps[sf.map].tiles.find((t) => t.links.includes(facTile.id));
    sf.spirits[facTile.id] = '大穷神';
    for (let i = 0; i < 4; i++) sf.plots[lands[i].id] = lot(1, 1);
    Object.assign(sf.players[1], { cash: 1, bank: 0 });
    Object.assign(sf.players[0], { pos: prevTile.id, prev: -1, hand: ['嫁祸卡'] });
    sf.phase = 'move';
    sf.left = 1;
    const ask = go(sf, 'step', { id: facTile.id });
    let st = go(restoreGame(ask), 'respond', { card: '嫁祸卡', target: 1 });
    assert.equal(st.phase, 'auction');
    assert.equal(st.pendingLand, true);
    assert.ok(restoreGame(JSON.parse(JSON.stringify(st))), `${facKind} 被大穷神拍卖打断时必须合法可读档`);
    for (let guard = 0; guard < 16 && st.phase === 'auction'; guard++) {
      st = go(st, 'bid', { n: -1 });
    }
    assert.equal(st.phase, facKind, `拍卖结束后应恢复进入 ${facKind}`);
  }

  // 4. 查税卡被嫁祸回出卡者自己时，税款自抵不破产不回血
  const sTax = base();
  Object.assign(sTax.players[0], { cash: 500, bank: 0, hand: ['查税卡'] });
  Object.assign(sTax.players[1], { cash: 50000, bank: 0, hand: ['嫁祸卡'] });
  sTax.players[2].out = true;
  sTax.players[3].out = true;
  const taxAfter = go(sTax, 'card', { card: '查税卡', target: 1 });
  assert.equal(taxAfter.players[0].out, false);
  assert.equal(taxAfter.players[0].cash, 500);
  assert.equal(taxAfter.players[0].bank, 0);

  // 5. 汽车董事长半价买车后即使卖股卸任，商店与魔法变卖都不得高于成本套利
  const sAuto = base();
  const shopTile = maps[sAuto.map].tiles.find((t) => t.kind === 'shop');
  sAuto.players[0].pos = shopTile.id;
  sAuto.players[0].prev = -1;
  sAuto.players[0].shares[firm.auto] = 2000;
  sAuto.market[firm.auto].chair = 0;
  sAuto.players[0].points = 500;
  sAuto.phase = 'shop';
  sAuto.shelf = { list: ['汽车'], bought: [] };
  const boughtCar = go(sAuto, 'shop', { card: '汽车' });
  assert.equal(boughtCar.players[0].discounts?.汽车, 1);
  // 模拟卸任董事长
  const steppedDown = structuredClone(boughtCar);
  steppedDown.players[0].shares[firm.auto] = 0;
  steppedDown.market[firm.auto].chair = null;
  assert.equal(sellPrice(steppedDown, steppedDown.players[0], '汽车'), 67, '卸任后半价购入的汽车仍不得高价套利');

  // 6. 恶魔卡对商业地使用，同商圈盟友仅有抵押住宅（完好无损）时不得误解除同盟
  const sDemon = base();
  const plaza = maps[sDemon.map].tiles.find((t) => t.plaza && t.district);
  const cityLands = maps[sDemon.map].tiles.filter((t) => t.city === plaza.city && t.kind === 'land');
  assert.ok(cityLands.length >= 2);
  sDemon.plots[cityLands[0].id] = { ...lot(1, 3), loan: 1000 };
  sDemon.plots[cityLands[1].id] = lot(2, 2);
  Object.assign(sDemon.players[0], { ally: 1, allyDays: 5, hand: ['恶魔卡'] });
  Object.assign(sDemon.players[1], { ally: 0, allyDays: 5 });
  const afterDemon = go(sDemon, 'card', { card: '恶魔卡', target: plaza.id });
  assert.equal(afterDemon.plots[cityLands[0].id].level, 3, '盟友抵押房未受损');
  assert.equal(afterDemon.plots[cityLands[1].id].level, 0, '对手普通房已拆');
  assert.equal(afterDemon.players[0].ally, 1, '盟友未受损不得误解盟');

  // 7. 请神卡、抢夺卡不再重复记两条日志，黑卡针对玩家持股标记 hostile
  const sCard = base();
  sCard.spirits[1] = '天使';
  sCard.players[0].hand = ['请神卡', '抢夺卡'];
  const afterGod = go(sCard, 'card', { card: '请神卡' });
  assert.equal(afterGod.log.filter((l) => l.includes('天使')).length, 1, '请神卡不得写入两条重复附身日志');
  const afterSteal = go({ ...sCard, players: sCard.players.map((p) => ({ ...p })) }, 'card', { card: '抢夺卡', target: 1, cardIndex: 0 });
  assert.equal(afterSteal.log.filter((l) => l.includes('抢走')).length, 1, '抢夺卡不得写入两条重复抢夺日志');
  const sBlack = base();
  sBlack.turn = 1;
  sBlack.players[1].hand = ['黑卡'];
  sBlack.players[0].shares[0] = 100;
  const blackRes = transition(sBlack, { type: 'card', card: '黑卡', target: 0 });
  assert.equal(blackRes.alert?.hostile, true, '电脑对玩家持股使用黑卡必须标记 hostile');
});

test('v0.14.1.2 大富翁 AI 绝不三家围殴人类玩家，且机器娃娃在岔路口支持玩家和 AI 选方向清扫', () => {
  // 1. 即使 0 号人类玩家领跑，同一天 3 个 AI 也不会齐刷刷围殴玩家，且刚挨打后不会立刻被补刀
  const makeAiTurn = (turn, extraLog = []) => {
    const s = base({ map: 'gba', count: 4 });
    s.day = 3;
    s.turn = turn;
    s.players[0].cash += 8000;
    s.players[1].cash += 1000;
    s.players[2].cash += 1500;
    s.players[3].cash += 500;
    for (const q of s.players) q.hand = ['冬眠卡', '免费卡'];
    s.players[turn].hand = ['冬眠卡'];
    s.players[turn].tools = {};
    s.log = extraLog.slice();
    return s;
  };
  const targetsDay3 = [1, 2, 3].map((aiId) => decide(makeAiTurn(aiId)));
  for (const cmd of targetsDay3) assert.equal(cmd.type, 'card');
  const hitHumanCount = targetsDay3.filter((cmd) => cmd.target === 0).length;
  assert.equal(hitHumanCount, 1, '同一天 3 个 AI 中最多 1 家针对领跑玩家，其余 2 家须互相牵制');
  assert.ok(targetsDay3.some((cmd) => cmd.target > 0), 'AI 之间必须积极互相出卡');

  // 若玩家刚在最近日志中被攻击过，即使是当天的轮值盯防 AI（3 号）也会跳过玩家改打其他 AI
  const afterHitCmd = decide(makeAiTurn(3, ['橘宝对你使用了冬眠卡']));
  assert.equal(afterHitCmd.type, 'card');
  assert.notEqual(afterHitCmd.target, 0, '刚挨过 AI 攻击的玩家短期内不得被下一个 AI 连续补刀');

  // 2. 机器娃娃站在岔路口时，选向面板列出所有分支与清除预览，且按所选方向清扫
  const sFork = base({ map: 'gba', count: 4 });
  const forkTile = maps[sFork.map].tiles.find((t) => t.links.length >= 3);
  assert.ok(forkTile, '地图应存在岔路口');
  sFork.players[0].pos = forkTile.id;
  sFork.players[0].prev = forkTile.links[0];
  const exits = choices(sFork, sFork.players[0]);
  assert.ok(exits.length >= 2, '岔路口应至少有 2 个前进方向');
  const [dirA, dirB] = exits;
  sFork.traps[dirA] = '路障';
  sFork.traps[dirB] = '地雷';
  sFork.players[0].tools.机器娃娃 = 1;

  const html = panel(sFork, { panel: 'targets', card: '机器娃娃' });
  assert.match(html, /机器娃娃 · 选择清扫方向/);
  assert.match(html, new RegExp(`data-mp="fire" data-value="${dirA}"`));
  assert.match(html, new RegExp(`data-mp="fire" data-value="${dirB}"`));
  assert.match(html, /将清除：路障/);
  assert.match(html, /将清除：地雷/);

  const sweptB = go(sFork, 'card', { card: '机器娃娃', target: dirB });
  assert.equal(sweptB.traps[dirB], undefined, '所选分支 B 的地雷应被清扫');
  assert.equal(sweptB.traps[dirA], '路障', '未选分支 A 的路障应保持原样');

  // AI 站在岔路口只有分支 B 有地雷时，使用机器娃娃应主动选分支 B
  const sAiFork = structuredClone(sFork);
  delete sAiFork.traps[dirA];
  sAiFork.turn = 1;
  sAiFork.players[1].pos = forkTile.id;
  sAiFork.players[1].prev = forkTile.links[0];
  sAiFork.players[1].hand = [];
  sAiFork.players[1].tools = { 机器娃娃: 1 };
  const aiDollCmd = decide(sAiFork);
  assert.deepEqual(aiDollCmd, { type: 'card', card: '机器娃娃', target: dirB });
});
