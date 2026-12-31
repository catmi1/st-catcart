import test from 'node:test';
import assert from 'node:assert/strict';
import { maps, shops, board, choices, here, isProperty, place, routeGuide } from '../games/monopoly/data/maps.js';
import { cards, deck, spirits, roles, sectors } from '../games/monopoly/data/catalog.js';
import { events } from '../games/monopoly/data/events.js';
import { newGame, dispatch, transition } from '../games/monopoly/engine/core.js';
import { active, draw } from '../games/monopoly/engine/base.js';
import {
  worth,
  pay,
  rent,
  trade,
  property,
  value,
  cost,
  openMarket,
} from '../games/monopoly/engine/economy.js';
import { possess, pass } from '../games/monopoly/engine/effects.js';
import { decide } from '../games/monopoly/ai.js';
import { validate, restoreGame } from '../games/monopoly/engine/validate.js';
import { art } from '../games/monopoly/ui/art.js';
import { landmass } from '../games/monopoly/ui/map.js';
import { readFile } from 'node:fs/promises';
import { categories, stock } from '../games/monopoly/ui/shop.js';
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
  const s = newGame(opts, 123);
  s.spirits = {};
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
  assert.ok(property(d, p, 1, 'loan'));
  assert.equal(worth(d, p), before);
  assert.equal(rent(d, t), 0);
  assert.ok(property(d, p, 1, 'redeem'));
  assert.equal(worth(d, p), before);
  p.cash = 10;
  p.bank = 90;
  const q = d.players[1],
    old = q.cash;
  const paid = pay(d, p, 50000, q);
  assert.equal(paid, 100 + Math.floor((value(d, t, 5) * 8) / 10));
  assert.equal(q.cash, old + paid);
  assert.ok(p.out);
});
test('four distinct, connected starts and matching role descriptions', () => {
  for (const [map, starts] of Object.entries({
    taiwan: [0, 16, 33, 48],
    gba: [23, 40, 58, 94],
    china: [11, 18, 30, 122],
  })) {
    const s = base({ map });
    assert.ok(validate(s));
    assert.deepEqual(
      s.players.map((p) => p.pos),
      starts
    );
    assert.equal(new Set(starts).size, 4);
    for (const p of s.players) {
      assert.ok(board(s)[p.pos].links.includes(p.prev) && choices(s, p).length);
      const [name, style, description] = roles[p.role];
      assert.ok(name && style && description.includes(p.hand.at(-1)) && description.includes('电脑'));
    }
  }
});
test('seeded opening prices do not consume dice rolls and keep at most ten integer closes', () => {
  const s = newGame({}, 42);
  assert.equal(s.seed, 4271921684);
  assert.deepEqual(transition(newGame({}, 42), { type: 'roll' }).faces, [6]);
  assert.deepEqual(s.market, newGame({}, 42).market);
  assert.equal(new Set(sectors).size, 6);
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
  s.day = 30;
  const b = go(s, 'next');
  assert.equal(b.players[0].bank, 11000);
  assert.equal(b.players[0].points, 90);
  assert.equal(b.players[0].hand.length, 5);
});
test('all cards charge one valid play, stay immutable and allow multi-card combos before rolling', () => {
  const checks = {
    遥控骰子: (s) => active(s).control === 1,
    乌龟卡: (s) => s.players[1].slow === 3,
    停留卡: (s) => s.phase === 'offer',
    转向卡: (s) => choices(s)[0] === 63,
    路障: (s) => s.traps[1] === '路障',
    机车卡: (s) => active(s).dice === 2 && active(s).ride === 3,
    汽车卡: (s) => active(s).dice === 3 && active(s).ride === 3,
    传送卡: (s) => active(s).pos === 1,
    地雷: (s) => s.traps[1] === '地雷',
    定时炸弹: (s) => s.players[1].bomb === 3,
    飞弹: (s) => s.players[1].hospital === 2 && s.plots[1].level === 2,
    工程车: (s) => !s.traps[1],
    购地卡: (s) => s.plots[1].owner === 0,
    改建卡: (s) => s.plots[0].type === 'lab',
    拆屋卡: (s) => s.plots[1].level === 2,
    怪兽卡: (s) => s.plots[1].level === 0,
    查税卡: (s) => active(s).cash === 26400,
    查封卡: (s) => s.plots[1].closed === 3,
    免费卡: (s) => active(s).free,
    抢夺卡: (s) => s.players[1].hand.length === 3,
    嫁祸卡: (s) => s.players[1].bomb === 2 && s.players[1].god === '恶魔' && !active(s).god,
    陷害卡: (s) => s.players[1].jail === 2,
    冬眠卡: (s) => s.players.slice(1).every((p) => p.sleep === 2),
    均贫卡: (s) => s.players.every((p) => p.cash === 20000),
    均富卡: (s) => active(s).cash === 23000,
    请神卡: (s) => active(s).days === 7,
    送神卡: (s) => !active(s).god,
    红卡: (s) => s.market[1].trend === 3,
    黑卡: (s) => s.market[1].trend === -3,
  };
  assert.deepEqual(Object.keys(checks), deck);
  for (const card of deck) {
    const s = base();
    active(s).hand = [card, '免费卡'];
    if (['嫁祸卡', '送神卡'].includes(card)) {
      possess(s, active(s), '恶魔');
      active(s).bomb = 2;
    }
    if (['均贫卡', '均富卡'].includes(card)) s.players[1].cash = 20000;
    if (card === '飞弹') ((s.players[1].pos = 1), (s.players[1].prev = 0));
    if (card === '工程车') s.traps[1] = '地雷';
    if (card === '改建卡') s.plots[0] = lot(0, 0, 'mall');
    s.plots[1] = lot(1, 3);
    const d = go(s, 'card', { card, target: card === '改建卡' ? 0 : 1, building: 'lab' });
    assert.ok(checks[card](d), card);
    assert.equal(active(s).hand.length, 2);
    const second = dispatch(d, { type: 'card', card: '免费卡' });
    if (card === '免费卡' || d.phase !== 'ready') assert.equal(second, d);
    else assert.ok(active(second).free, card + ' should allow comboing a second card in the same turn');
    if (cards[card][0] !== 'self') assert.equal(dispatch(s, { type: 'card', card, target: 999 }), s);
  }
  // Duplicate remote dice in the same turn should not burn a second card.
  const combo = base();
  active(combo).hand = ['请神卡', '遥控骰子', '遥控骰子', '路障'];
  const afterGod = go(combo, 'card', { card: '请神卡' });
  const afterDice = go(afterGod, 'card', { card: '遥控骰子', target: 3 });
  assert.equal(dispatch(afterDice, { type: 'card', card: '遥控骰子', target: 4 }), afterDice);
  const afterBlock = go(afterDice, 'card', { card: '路障', target: 2 });
  assert.equal(afterBlock.traps[2], '路障');
  assert.equal(active(afterBlock).control, 3);
});
test('shop limits, teleport targets, timers and failures', () => {
  const s = base();
  active(s).hand = ['传送卡'];
  s.spirits[2] = '天使';
  const d = go(s, 'card', { card: '传送卡', source: 2, target: 9 });
  assert.equal(d.spirits[9], '天使');
  assert.equal(d.spirits[2], undefined);
  const shop = go(at(4, 3), 'step');
  const bought = go(shop, 'shop', { card: '飞弹' });
  assert.equal(active(bought).points, 20);
  assert.equal(dispatch(bought, { type: 'shop', card: '飞弹' }), bought);
  draw(s, active(s), 15);
  assert.equal(active(s).hand.length, 8);
  const mined = at(0, 63, 6);
  mined.traps[1] = '地雷';
  const hit = go(mined, 'step');
  assert.equal(active(hit).hospital, 2);
  assert.equal(here(hit).city, '澎湖');
  const j = base();
  j.players[0].bomb = 1;
  j.phase = 'end';
  j.turn = 3;
  assert.equal(active(go(j, 'next')).hospital, 2);
  assert.ok(Object.values(events).flat().length >= 40);
});
test('ten gods, expiry and exemptions', () => {
  const s = base(),
    p = active(s),
    t = board(s)[1],
    q = s.players[1];
  s.plots[1] = lot(0, 0);
  const normal = rent(s, t);
  possess(s, p, '大财神');
  assert.equal(rent(s, t), normal * 2);
  possess(s, q, '大财神');
  assert.equal(rent(s, t, q), 0);
  possess(s, q, '小财神');
  assert.equal(rent(s, t, q), normal);
  possess(s, q, '大穷神');
  assert.equal(rent(s, t, q), normal * 4);
  pass(s, q, t);
  assert.equal(q.cash, 23900);
  possess(s, p, '大衰神');
  assert.equal(rent(s, t), 0);
  possess(s, p, '小穷神');
  assert.equal(cost(s, p, t), (value(s, t) * 65) / 100);
  for (const god of ['小福神', '大福神', '天使']) {
    possess(s, p, god);
    pass(s, p, t);
  }
  assert.equal(s.plots[1].level, 3);
  possess(s, q, '恶魔');
  pass(s, q, t);
  assert.equal(s.plots[1].level, 2);
  // 恶魔不分敌我：路过自家有房地块也会拆一层
  possess(s, p, '恶魔');
  pass(s, p, t);
  assert.equal(s.plots[1].level, 1);
  assert.match(s.log[0], /恶魔拆掉了/);
  possess(s, q, '土地公');
  pass(s, q, t);
  assert.equal(s.plots[1].owner, 1);
  // 土地公也会免费收下路过的无主空地
  const freeLand = board(s).find((tile) => tile.kind === 'land' && !s.plots[tile.id]);
  pass(s, q, freeLand);
  assert.equal(s.plots[freeLand.id]?.owner, 1);
  assert.equal(s.plots[freeLand.id]?.level, 0);
  for (const key of ['jail', 'hospital']) {
    q[key] = 2;
    assert.equal(rent(s, t), 0);
    q[key] = 0;
  }
  assert.equal(spirits.length, 10);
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

test('commercial rents, monthly production, magic, bail, AI bankruptcy and elimination', () => {
  const g = at(34, 33);
  g.plots[35] = lot(1, 0, 'hotel');
  const hotel = go(g, 'step');
  assert.equal(active(hotel).sleep, 2);
  assert.ok(hotel.players[1].cash > 24000);
  const prod = base();
  prod.turn = 3;
  prod.phase = 'end';
  prod.day = 2;
  prod.plots[17] = lot(0, 0, 'lab');
  prod.plots[11] = lot(0, 0, 'park');
  const day3 = go(prod, 'next');
  assert.equal(active(day3).points, 64);
  assert.equal(active(day3).hand.length, 5);
  const magic = go(go(at(22, 21), 'step'), 'spell', { spell: 'draw' });
  assert.equal(active(magic).hand.length, 6);
  assert.equal(active(magic).points, 35);
  // 主动路过监狱可保释小偷/强盗；主动路过医院可急诊驱邪或雇佣流氓
  const jailTile = board(base()).find((t) => t.kind === 'jail');
  const visitJail = base();
  visitJail.players[0].pos = jailTile.id;
  visitJail.players[0].prev = -1;
  visitJail.players[0].points = 100;
  visitJail.phase = 'jail';
  visitJail.traps[jailTile.links[0]] = '路障';
  const afterThief = go(visitJail, 'facility', { kind: 'thief' });
  assert.equal(afterThief.phase, 'end');
  assert.equal(afterThief.traps[jailTile.links[0]], undefined);
  assert.equal(afterThief.players[0].points, 70); // -60 + half of 60 = 70
  const afterRobber = go(visitJail, 'facility', { kind: 'robber' });
  assert.equal(afterRobber.phase, 'end');
  assert.ok(afterRobber.players[0].cash > 24000);
  const hospTile = board(base()).find((t) => t.kind === 'hospital');
  const visitHosp = base();
  visitHosp.players[0].pos = hospTile.id;
  visitHosp.players[0].prev = -1;
  visitHosp.players[0].points = 80;
  possess(visitHosp, visitHosp.players[0], '恶魔');
  visitHosp.phase = 'hospital';
  const afterCure = go(visitHosp, 'facility', { kind: 'cure' });
  assert.equal(afterCure.players[0].god, '');
  assert.equal(afterCure.players[0].points, 50);
  const afterThug = go(visitHosp, 'facility', { kind: 'thug' });
  assert.equal(afterThug.players[0].cash, 25000);
  const jail = base();
  active(jail).jail = 2;
  jail.phase = 'bail';
  const bailed = go(jail, 'bail');
  assert.equal(active(bailed).jail, 0);
  assert.equal(active(bailed).cash, 22800);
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
    assert.equal(broke.players[0].cash, 24020);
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
          choices(s)
        );
        assert.deepEqual([...new Set(guide.map((e) => e.step))], [1, 2, 3, 4, 5, 6]);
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
    assert.equal(active(game).dice, 1);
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

test('all 29 shop cards are categorized once and featured picks rotate without consuming RNG', () => {
  assert.deepEqual(
    Object.values(categories)
      .flatMap((group) => Object.keys(group))
      .sort(),
    [...deck].sort()
  );
  assert.equal(new Set(Object.values(categories).flatMap((group) => Object.values(group))).size, 29);
  for (let day = 1; day <= 90; day++) {
    assert.equal(new Set(stock(day, 0)).size, 6);
    assert.ok(stock(day, 0).every((c) => Object.hasOwn(cards, c)));
    assert.notDeepEqual(stock(day, 0), stock(day + 1, 0));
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
  assert.equal(rent(s, tile), Math.floor(single * 1.2));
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
  for (const building of [undefined, 'land', 'bank', 'estate'])
    assert.equal(dispatch(offer, { type: 'buy', building }), offer);
  assert.deepEqual(go(offer, 'done').plots, {});
  for (const building of shops) {
    const poor = structuredClone(offer);
    active(poor).cash = cost(poor, active(poor), t) - 1;
    assert.equal(dispatch(poor, { type: 'buy', building }), poor);
    let s = go(offer, 'buy', { building });
    assert.deepEqual(s.plots[35], lot(0, 1, building));
    assert.equal(worth(s, active(s)), 34000);
    if (building === 'park' || building === 'lab') assert.equal(rent(s, t), 0);
    for (let level = 2; level <= 6; level++) {
      const visit = at(34, 33);
      visit.plots = structuredClone(s.plots);
      const next = go(visit, 'step');
      if (building === 'park' || level === 6) {
        assert.equal(next.phase, 'end');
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
    active(ready).hand = ['改建卡'];
    const curLevel = s.plots[35].level;
    for (const type of shops) {
      const command = { card: '改建卡', target: 35, building: type };
      if (type === building) assert.equal(dispatch(ready, { type: 'card', ...command }), ready);
      else assert.deepEqual(go(ready, 'card', command).plots[35], lot(0, type === 'park' ? 1 : curLevel, type));
    }
    // 改建卡也可改建对手的高级商业广场（如改为免租大公园）
    if (building === 'hotel') {
      const rival = base();
      rival.plots[35] = lot(1, 5, 'hotel');
      active(rival).hand = ['改建卡'];
      const nerfed = go(rival, 'card', { card: '改建卡', target: 35, building: 'park' });
      assert.deepEqual(nerfed.plots[35], lot(1, 1, 'park'));
      assert.equal(rent(nerfed, t), 0);
    }
    for (const legacy of [undefined, 0, 1, 5]) {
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
  assert.equal(active(hotel).sleep, 3);
  assert.equal(hotel.players[1].points, 72);
  const s = base();
  Object.assign(s, { turn: 3, phase: 'end' });
  s.plots[17] = lot(0, 5, 'lab');
  s.plots[11] = lot(0, 5, 'park');
  const day2 = go(s, 'next');
  assert.equal(active(day2).hand.length, 5);
  assert.equal(active(day2).points, 80);
  const paused = structuredClone(s);
  paused.plots[17].closed = 1;
  paused.plots[11].loan = 100;
  assert.equal(active(go(paused, 'next')).points, 60);
  const mall = base();
  mall.plots[0] = lot(0, 5, 'mall');
  const t = here(mall);
  const single = rent(mall, t);
  mall.plots[1] = lot(0);
  assert.equal(rent(mall, t), Math.floor(single * 220 / 100));
});

test('AI selects businesses by role, neighbours and hand and never changes a type on upgrade', () => {
  for (const [role, pair] of [['hotel', 'mall'], ['park', 'mall'], ['park', 'lab'], ['hotel', 'lab']].entries()) {
    for (const [linked, building] of pair.entries()) {
      const s = base();
      Object.assign(s, { turn: 1, phase: 'offer' });
      Object.assign(active(s), { pos: 0, prev: 63, role });
      if (linked) {
        active(s).hand = [];
        s.plots[1] = lot(1);
      }
      assert.deepEqual(decide(s), { type: 'buy', building });
      const built = go(s, 'buy', decide(s));
      const upgrade = { ...built, phase: 'offer' };
      if (building === 'park') {
        assert.equal(decide(upgrade).type, 'done');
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
  day1.players[3].hand = ['飞弹', '抢夺卡', '陷害卡'];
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
  assert.equal(struck.game.players[0].hospital, 2);
  assert.equal(struck.alert?.hostile, true);
  assert.match(struck.alert?.text || '', /飞弹.*住院 2 天/);
  const skipped = base();
  skipped.players[0].hospital = 2;
  skipped.phase = 'skip';
  const res = transition(skipped, { type: 'next' });
  assert.equal(res.alert?.hostile, true);
  assert.match(res.alert?.text || '', /住院休养中.*本回合跳过/);
});
