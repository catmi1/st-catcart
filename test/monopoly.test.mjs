import test from 'node:test';
import assert from 'node:assert/strict';
import { maps, shops, board, choices, here, isProperty, place, routeGuide, sites, tileLabel } from '../games/monopoly/data/maps.js';
import { cards, deck, spirits, roles, sectors, research, saleCards, spells } from '../games/monopoly/data/catalog.js';
import { events } from '../games/monopoly/data/events.js';
import { newGame, dispatch, transition } from '../games/monopoly/engine/core.js';
import { active, draw, cardReward } from '../games/monopoly/engine/base.js';
import {
  mallPrices,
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
import { possess, pass } from '../games/monopoly/engine/effects.js';
import { moveRoamers } from '../games/monopoly/engine/roamers.js';
import { targets, conditions } from '../games/monopoly/engine/magic.js';
import { decide } from '../games/monopoly/ai.js';
import { validate, restoreGame } from '../games/monopoly/engine/validate.js';
import { art } from '../games/monopoly/ui/art.js';
import { landmass, frameProgress, buildLayout, renderCardHtml, renderAheadBar } from '../games/monopoly/ui/map.js';
import { panel } from '../games/monopoly/ui/panels.js';
import { hud, tools, location, dock } from '../games/monopoly/ui/hud.js';
import { cue } from '../games/monopoly/ui/motion.js';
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
  assert.equal(paid, 100);
  assert.equal(d.auction.tile, 1);
  assert.equal(q.cash, old + paid);
  assert.ok(p.out);
});
test('four distinct connected starts, identical opening hands', () => {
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
      assert.equal(roles[p.role].length, 1);
      assert.deepEqual(p.hand, ['遥控骰子', '路障', '请神卡']);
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
  assert.equal(b.players[0].points, 400);
  assert.equal(b.players[0].hand.length, 4);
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
    抢夺卡: (s) => s.players[1].hand.length === 2,
    嫁祸卡: (s) => s.players[1].bomb === 2 && s.players[1].god === '恶魔' && !active(s).god,
    陷害卡: (s) => s.players[1].jail === 2,
    冬眠卡: (s) => s.players.slice(1).every((p) => p.sleep === 2),
    均贫卡: (s) => s.players.every((p) => p.cash === (p.id < 2 ? 22000 : 24000)),
    均富卡: (s) => active(s).cash === 23000,
    请神卡: (s) => active(s).days === 7,
    送神卡: (s) => !active(s).god,
    红卡: (s) => s.market[1].trend === 3,
    黑卡: (s) => s.market[1].trend === -3,
    机器工人: (s) => s.plots[1].level === 4,
    机器娃娃: (s) => !s.traps[1] && !s.spirits[2],
    梦游卡: (s) => s.players[1].sleepwalk === 3,
    免罪卡: (s) => active(s).pardon,
    同盟卡: (s) => active(s).ally === 1 && s.players[1].ally === 0,
    复仇卡: (s) => active(s).revenge,
    核子飞弹: (s) => s.plots[1].level === 0 && active(s).hospital === 3,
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
    s.plots[1] = lot(card === '机器工人' ? 0 : 1, 3);
    if (card === '机器娃娃') {
      s.traps[1] = '路障';
      s.spirits[2] = '恶魔';
    }
    const d = go(s, 'card', { card, target: ['改建卡', '停留卡', '转向卡'].includes(card) ? 0 : 1, building: 'lab' });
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
test('chest and event messages reflect points credited for cards beyond the hand limit', () => {
  const t = maps.taiwan.tiles.find((tile) => tile.kind === 'chest');
  const from = maps.taiwan.tiles[t.links[0]];
  const s = at(from.id, from.links.find((id) => id !== t.id));
  active(s).hand = Array(8).fill('免费卡');
  const { game, pop } = transition(s, { type: 'step', id: t.id });
  assert.equal(active(game).points, active(s).points + 70);
  assert.equal(pop.text, '+70 券');
  assert.equal(game.log[0], '你开宝箱，获得 70 点券');
  const eventGame = base();
  active(eventGame).hand = Array(7).fill('免费卡');
  assert.deepEqual(cardReward(eventGame, active(eventGame), 2), { text: '10 点券和 1 张卡片', pop: '+10 券 +1 卡' });
});

test('shop limits, teleport targets, timers and failures', () => {
  const s = base();
  active(s).hand = ['传送卡'];
  s.spirits[2] = '天使';
  const d = go(s, 'card', { card: '传送卡', source: 2, target: 9 });
  assert.equal(d.spirits[9], '天使');
  assert.equal(d.spirits[2], undefined);
  const visit = at(4, 3);
  active(visit).points = 60;
  const shop = go(visit, 'step');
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
  // 土地公与大小福神遵循《大富翁 4》官方规则：仅最终停留格触发，路过绝不触发
  for (const god of ['小福神', '大福神']) {
    possess(s, p, god);
    pass(s, p, t);
  }
  assert.equal(s.plots[1].level, 0);
  // 停留在自家空地/住宅时小福神、大福神免费建房/加盖
  for (const god of ['小福神', '大福神']) {
    const landing = newGame({}, 17);
    landing.spirits = {};
    landing.plots[1] = { owner: 0, type: 'land', level: god === '小福神' ? 0 : 1, loan: 0, closed: 0 };
    possess(landing, landing.players[0], god);
    landing.players[0].control = 1;
    const after = go(go(landing, 'roll'), 'step', 1);
    assert.equal(after.plots[1].level, god === '小福神' ? 1 : 2);
  }
  s.plots[1].level = 2;
  possess(s, p, '天使');
  pass(s, p, t);
  assert.equal(s.plots[1].level, 3);
  possess(s, q, '恶魔');
  pass(s, q, t);
  assert.equal(s.plots[1].level, 2);
  // 恶魔不分敌我：路过自家有房地块也会拆一层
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
  // 土地公仅在最终停留格生效：停在无主空地免费收下，停在对手未抵押地产直接占领且免租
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
    assert.equal(after.players[0].cash, cashBefore);
  }
  s.plots[1].owner = 1;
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

test('commercial rents, no passive production, magic, bail, AI bankruptcy and elimination', () => {
  const g = at(34, 33);
  g.plots[35] = lot(1, 0, 'hotel');
  const hotel = go(g, 'step');
  assert.equal(active(hotel).sleep, 1);
  assert.ok(hotel.players[1].cash > 24000);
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

test('all 36 cards are categorized once and featured picks rotate without consuming RNG', () => {
  assert.deepEqual(
    Object.values(categories)
      .flatMap((group) => Object.keys(group))
      .sort(),
    [...deck].sort()
  );
  assert.equal(new Set(Object.values(categories).flatMap((group) => Object.values(group))).size, 36);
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
      if (['park', 'gas'].includes(building) || level === 6) {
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
      else assert.deepEqual(go(ready, 'card', command).plots[35], lot(0, ['park', 'gas'].includes(type) ? 1 : curLevel, type));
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
  assert.equal(active(hotel).sleep, 4);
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
  for (const [role, pair] of [['hotel', 'mall'], ['mall', 'park'], ['hotel', 'lab'], ['hotel', 'lab']].entries()) {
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

test('delayed canvas frames cannot rewind effects or produce negative radii', () => {
  for (const duration of [180, 410, 900, 1200]) {
    assert.equal(frameProgress(500, 1000, duration), 0);
    assert.equal(frameProgress(1000 + duration / 2, 1000, duration), 0.5);
    assert.equal(frameProgress(5000, 1000, duration), 1);
  }
});

const overnight = (s, day = s.day) => ({ ...s, phase: 'end', turn: s.players.length - 1, day });
test('voluntary trades use deposits, forced sales cover cash even on a closed or limit-down market', () => {
  const s = base(), p = active(s);
  assert.equal(chairman(s, 0), null);
  assert.ok(trade(s, p, 0, true, 10));
  assert.equal(p.bank, 8800);
  assert.equal(p.cash, 24000);
  assert.equal(chairman(s, 0).id, 0);
  s.players[1].shares[0] = 20;
  assert.equal(chairman(s, 0).id, 1);
  s.market[0].change = 10;
  assert.ok(!trade(s, p, 0, true, 10));
  assert.ok(trade(s, p, 0, false, 10));
  assert.equal(p.bank, 10000);
  s.market[0].change = -10;
  assert.ok(trade(s, p, 0, true, 10));
  assert.ok(!trade(s, p, 0, false, 10));
  s.day = 7;
  const old = structuredClone(s.market);
  openMarket(s);
  assert.deepEqual(s.market, old);
  assert.ok(!trade(s, p, 1, true, 10));
  assert.equal(pay(s, p, 33000), 33000);
  assert.deepEqual([p.bank, p.cash, p.shares[0], p.basis[0]], [0, 1000, 0, 0]);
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
    const cleared = go(rest, 'card', { card: other, target: 1 });
    assert.equal(cleared.market[1].trend, 0);
    assert.ok(!cleared.market[1].byCard);
    assert.match(cleared.log[0], /互相抵消/);
  }
});
test('mid-month dividend, unique lottery tickets, winner, rollover and AI purchase cap', () => {
  const s = base();
  active(s).shares[0] = 20;
  const preview = go(overnight(s, 14), 'next');
  const number = +preview.log.find((line) => line.includes('乐透开出')).match(/\d+/)[0];
  const bought = go(s, 'ticket', { n: number });
  assert.equal(bought.players[0].cash, 23500);
  assert.equal(bought.lottery.pool, 5500);
  for (const n of [number, 0, 31, 2.5]) {
    const rival = { ...bought, turn: 1 };
    assert.equal(dispatch(rival, { type: 'ticket', n }), rival);
  }
  const hit = transition(overnight(bought, 14), { type: 'next' });
  assert.equal(hit.alert.tag, '乐透喜报');
  assert.equal(active(hit.game).cash, 29000);
  assert.equal(active(hit.game).bank, 10000 + hit.game.market[0].price);
  assert.deepEqual(hit.game.lottery, { pool: 5000, tickets: {} });
  const miss = go(s, 'ticket', { n: number % 30 + 1 });
  const next = go(overnight(miss, 14), 'next');
  assert.deepEqual(next.lottery, { pool: 5500, tickets: {} });
  let full = next;
  for (const n of [1, 2, 3]) full = go(full, 'ticket', { n });
  assert.equal(dispatch(full, { type: 'ticket', n: 4 }), full);
  const ai = { ...full, used: true, turn: 1 };
  assert.equal(decide(ai).type, 'ticket');
  assert.notEqual(decide(go(ai, 'ticket', decide(ai))).type, 'ticket');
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
  s.players[1].hand = ['免费卡', '冬眠卡', '路障'];
  for (const cardIndex of [-1, 3, 0.5]) {
    assert.equal(dispatch(s, { type: 'card', card: '抢夺卡', target: 1, cardIndex }), s);
  }
  const chosen = go(s, 'card', { card: '抢夺卡', target: 1, cardIndex: 1 });
  assert.deepEqual(active(chosen).hand, ['冬眠卡']);
  assert.deepEqual(chosen.players[1].hand, ['免费卡', '路障']);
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
test('bomb transfers on pass and landing, damages the original tile before hospital relocation', () => {
  for (const left of [1, 2]) {
    const s = at(0, 63, left);
    Object.assign(s.players[1], { pos: 1, prev: 0 });
    s.players[0].bomb = 1;
    s.plots[1] = lot(1, 3);
    const passed = go(s, 'step');
    assert.deepEqual(passed.players.map((p) => p.bomb), [0, 1, 0, 0]);
    assert.ok(passed.log.some((text) => text.includes('转交')));
    const boom = go({ ...overnight(passed, 3), left: 0 }, 'next');
    assert.equal(boom.plots[1].level, 2);
    assert.equal(boom.players[1].hospital, 2);
  }
});
test('angels and demons affect every eligible house only when passing', () => {
  const s = base(), p = active(s);
  for (const owner of [0, 1]) {
    for (const level of [0, 1, 4, 5]) {
      const l = s.plots[1] = lot(owner, level);
      possess(s, p, '天使');
      assert.equal(l.level, level);
      pass(s, p, board(s)[1]);
      assert.equal(l.level, level ? Math.min(5, level + 1) : 0);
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

test('gas charges once per crossing at the rolled distance, including the last vehicle turn', () => {
  for (const dice of [1, 2, 3]) for (const steps of [1, 5]) {
    const s = base();
    s.plots[35] = lot(1, 1, 'gas');
    Object.assign(active(s), { pos: 34, prev: 33, dice, ride: dice === 1 ? 0 : 1, control: steps });
    const rolled = go(s, 'roll');
    const crossed = go(restoreGame(rolled), 'step', { id: 35 });
    const charge = (dice - 1) * steps * 300;
    assert.equal(active(crossed).cash, 24000 - charge);
    assert.equal(crossed.players[1].cash, 24000 + charge);
    assert.equal(crossed.phase, steps === 1 ? 'end' : 'move');
  }
});
test('only built houses can convert to fixed chains, with uncapped network rent and demolition', () => {
  const s = at(0, 63);
  s.plots[1] = lot(0);
  active(s).hand = ['改建卡', '机器工人'];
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
    const expected = Math.floor(value(city, t, 0) * 38 * (100 + 35 * (count - 1)) / 10000);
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
  assert.deepEqual(go(back, 'card', { card: '怪兽卡', target: 1 }).plots[1], lot(0));
});
test('loan caps, single outstanding debt, early and scheduled repayment and asset accounting', () => {
  const passing = go(at(65, 64, 2), 'step');
  assert.equal(dispatch(passing, { type: 'borrow', n: 10000 }), passing);
  const bank = go(at(65, 64), 'step');
  assert.equal(bank.phase, 'bank');
  for (const n of [20000, 5000, -10000]) assert.equal(dispatch(bank, { type: 'borrow', n }), bank);
  const debt = go(bank, 'borrow', { n: 10000 });
  assert.equal(active(debt).cash, 34000);
  assert.equal(active(debt).loanDue, 31);
  assert.equal(active(debt).loanDebt, 11000);
  assert.equal(worth(debt, active(debt)), 33000);
  assert.equal(dispatch(debt, { type: 'borrow', n: 10000 }), debt);
  const crossing = { ...debt, left: 1 };
  assert.equal(dispatch(crossing, { type: 'repay' }), crossing);
  assert.doesNotMatch(panel(crossing, { panel: 'bank' }), /data-mp="(borrow|repay)"/);
  assert.match(panel(crossing, { panel: 'bank' }), /停留银行才可贷款/);
  assert.match(panel(debt, { panel: 'bank' }), /data-mp="repay"/);
  const early = go(debt, 'repay');
  assert.equal(active(early).cash, 23000);
  assert.equal(active(early).loanDue, 0);
  const rich = structuredClone(bank);
  active(rich).cash = 30000;
  const large = go(rich, 'borrow', { n: 20000 });
  const settled = go({ ...overnight(large, 30), left: 0 }, 'next');
  assert.equal(active(settled).cash, 28000);
  assert.equal(active(settled).loanDebt, 0);
  assert.equal(settled.auction, null);
});
function defaultGame() {
  const s = base();
  Object.assign(s.players[1], { cash: 10500, bank: 0, loanDebt: 11000, loanDue: 31 });
  s.plots[1] = { ...lot(1, 5), chain: true };
  s.plots[2] = lot(1);
  return go(overnight(s, 30), 'next');
}
test('saved ascending auction preserves land, charges only the winner, resumes dawn once', () => {
  const s = defaultGame();
  assert.equal(s.phase, 'auction');
  assert.equal(s.auction.tile, 1);
  assert.equal(worth(s, s.players[1]), value(s, board(s)[1], 5) + value(s, board(s)[2], 0) - 500);
  assert.equal(s.auction.price, Math.floor(value(s, board(s)[1], 5) * 6 / 10));
  assert.deepEqual(s.auction.queue, [0, 2, 3]);
  assert.equal(dispatch(s, { type: 'bid', n: 50 }), s);
  const opening = go(s, 'bid', { n: 0 });
  assert.equal(dispatch(opening, { type: 'bid', n: 0 }), opening);
  const higher = go(restoreGame(JSON.parse(JSON.stringify(opening))), 'bid', { n: 1000 });
  const final = go(go(higher, 'bid', { n: -1 }), 'bid', { n: -1 });
  assert.equal(final.phase, 'ready');
  assert.equal(final.day, 31);
  assert.equal(final.players[0].bank, 11000);
  assert.equal(final.players[0].cash, 24000);
  assert.equal(final.players[2].cash, 23000 - s.auction.price);
  assert.equal(final.players[1].cash, s.auction.price + 500);
  assert.equal(final.players[1].loanDebt, 0);
  assert.deepEqual(final.plots[1], { ...lot(2, 5), chain: true });
  assert.equal(final.plots[2].owner, 1);
  assert.equal(final.auction, null);
  assert.equal(validate({ ...s, auction: { ...s.auction, queue: [1] } }), false);
  assert.equal(validate({ ...s, auction: null }), false);
});
test('concurrent loan defaults, unsold property, and bankruptcy during a rent payment', () => {
  const due = structuredClone(defaultGame());
  Object.assign(due.players[3], { cash: 20, bank: 0, loanDebt: 22000, loanDue: 31 });
  due.plots[3] = lot(3, 1);
  let state = due;
  for (let i = 0; i < 3; i++) state = go(state, 'bid', { n: -1 });
  assert.equal(state.auction.tile, 3);
  assert.ok(!state.plots[1]);
  for (let i = 0; i < 20 && state.auction; i++) state = go(state, 'bid', decide(state));
  assert.ok(state.players[3].out && !state.auction);
  const s = at(0, 63);
  s.turn = 1;
  Object.assign(active(s), { pos: 0, prev: 63, cash: 1, bank: 0 });
  s.plots[1] = lot(0, 5);
  s.plots[2] = lot(1, 0);
  const broke = go(s, 'step');
  assert.ok(broke.players[1].out);
  assert.equal(broke.auction.tile, 2);
  assert.equal(broke.auction.creditor, 0);
  const complete = [-1, 500, -1].reduce((g, n) => go(g, 'bid', { n }), broke);
  assert.equal(complete.plots[2].owner, 2);
  assert.equal(complete.phase, 'end');
  assert.equal(go(complete, 'next').turn, 2);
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
    p.hand.push('飞弹');
  }
  s.plots[1] = lot(0, 4);
  const before = structuredClone(s), next = restoreGame(s);
  assert.ok(validate(next));
  assert.deepEqual(s, before);
  assert.deepEqual(next.players[0].hand, before.players[0].hand);
  assert.equal(next.players[0].loanDebt, 0);
  assert.equal(next.auction, null);
  assert.equal(worth(next, active(next)), worth(s, active(s)));
  assert.equal(go(next, 'ticket', { n: 30 }).lottery.pool, 5500);
  assert.ok(!validate({ ...next, lottery: { pool: 5500, tickets: { 31: 0 } } }));
});

test('worker builds free on own house and upgradeable plazas only', () => {
  for (const [id, type, level] of [[1, 'land', 0], [1, 'land', 4], ...[...shops].map((k) => [0, k, 1])]) {
    for (const patch of [{}, { owner: 1 }, { closed: 1 }, { loan: 800 }, { level: 5 }]) {
      const s = base();
      active(s).hand = ['机器工人'];
      active(s).cash = 0;
      s.plots[id] = { ...lot(0, level, type), ...patch };
      const cmd = { type: 'card', card: '机器工人', target: id };
      if (Object.keys(patch).length || ['park', 'gas'].includes(type)) {
        assert.equal(dispatch(s, cmd), s);
      } else {
        const next = go(s, 'card', cmd);
        assert.deepEqual(next.plots[id], { ...s.plots[id], level: level + 1 });
        assert.equal(active(next).cash, 0);
      }
    }
  }
});

test('doll sweeps ten forward steps through obstacles and forks, respects reverse, keeps good spirits', () => {
  const s = base();
  active(s).hand = ['机器娃娃'];
  s.traps = { 1: '路障', 9: '地雷', 10: '路障', 11: '地雷', 63: '地雷' };
  s.spirits = { 1: '恶魔', 5: '天使', 10: '大衰神', 11: '小穷神', 63: '大穷神' };
  const swept = go(s, 'card', { card: '机器娃娃' });
  assert.deepEqual(swept.traps, { 11: '地雷', 63: '地雷' });
  assert.deepEqual(swept.spirits, { 5: '天使', 11: '小穷神', 63: '大穷神' });
  active(s).reverse = true;
  const reversed = go(s, 'card', { card: '机器娃娃' });
  assert.ok(!reversed.traps[63] && !reversed.spirits[63] && reversed.traps[1]);
  Object.assign(active(s), { pos: 13, prev: 12, reverse: false });
  s.traps = { 15: '地雷', 68: '路障' };
  assert.deepEqual(go(s, 'card', { card: '机器娃娃' }).traps, {});
});

test('sleepwalk takes three automatic turns, cannot play cards, spends down to zero on property', () => {
  const s = base();
  s.turn = 1;
  active(s).hand = ['梦游卡'];
  const hit = transition(s, { type: 'card', card: '梦游卡', target: 0 });
  assert.match(hit.alert.text, /梦游/);
  let game = { ...hit.game, turn: 0 };
  for (let left = 3; left; left--) {
    const p = { ...active(game), control: 1, pos: 0, prev: 63 };
    game = { ...game, turn: 0, phase: 'ready', players: [p, ...game.players.slice(1)] };
    assert.equal(p.sleepwalk, left);
    assert.equal(dispatch(game, { type: 'card', card: '请神卡' }), game);
    assert.deepEqual(decide(game), { type: 'roll' });
    game = dispatch(game, decide(game));
    game = dispatch(game, decide(game));
    assert.equal(game.phase, 'offer');
    const cash = cost(game, active(game), here(game));
    game = { ...game, players: [{ ...active(game), cash }, ...game.players.slice(1)] };
    assert.equal(decide(game).type, 'buy');
    game = go(game, 'buy');
    assert.equal(game.plots[1].level, 3 - left);
    assert.equal(active(game).cash, 0);
    game = { ...go(game, 'next'), turn: 0 };
  }
  assert.equal(active(game).sleepwalk, 0);
  const plaza = at(63, 62);
  active(plaza).sleepwalk = 2;
  const offer = go(plaza, 'step');
  assert.equal(dispatch(offer, decide(offer)).plots[0].type, 'hotel');
  const poor = { ...offer, players: [{ ...active(offer), cash: 0 }, ...offer.players.slice(1)] };
  assert.deepEqual(decide(poor), { type: 'done' });
});

test('pardon covers a single arrest by card or fate, and frees an already jailed player', () => {
  const s = base();
  active(s).hand = ['免罪卡'];
  s.players[1].hand = ['陷害卡', '陷害卡'];
  const ready = go(s, 'card', { card: '免罪卡' });
  const attack = { type: 'card', card: '陷害卡', target: 0 };
  const blocked = transition({ ...ready, turn: 1 }, attack);
  assert.match(blocked.alert.text, /免罪/);
  assert.equal(blocked.game.players[0].jail, 0);
  assert.equal(blocked.game.players[0].pardon, false);
  assert.equal(dispatch(blocked.game, attack).players[0].jail, 2);
  const fate = at(18, 17);
  fate.seed = 100;
  active(fate).pardon = true;
  const outcome = transition(fate, { type: 'step' });
  assert.match(outcome.alert.text, /免罪/);
  assert.equal(active(outcome.game).pos, 19);
  assert.equal(active(outcome.game).pardon, false);
  active(s).jail = 2;
  s.phase = 'bail';
  const free = go(s, 'card', { card: '免罪卡' });
  assert.equal(free.phase, 'ready');
  assert.equal(active(free).jail, 0);
  assert.equal(active(free).cash, 24000);
});

test('alliances waive gas and rent both ways, preserve free pass, prevent attacks, replace both partners and expire', () => {
  const s = base();
  for (const p of s.players) p.hand = ['同盟卡', '同盟卡', '梦游卡', '查封卡', '飞弹', '核子飞弹', '乌龟卡'];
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
      assert.equal(dispatch(walk, { type: 'card', card, target: id }), walk);
    }
    const gas = { ...walk, plots: { 0: lot(target, 1, 'gas') }, drive: 5 };
    assert.ok(pass(gas, p, board(gas)[0]));
    assert.equal(p.cash, 24000);
  }
  for (let i = 1; i <= 5; i++) {
    a = go(overnight(a, i), 'next');
    assert.deepEqual(
      a.players.map((p) => p.allyDays),
      [5 - i, 5 - i, 0, 0]
    );
  }
  assert.ok(a.players.every((p) => p.ally === null));
  assert.equal(go(a, 'card', { card: '梦游卡', target: 1 }).players[1].sleepwalk, 3);
});

test('revenge reflects each eligible attack exactly once, including property and blast attacks', () => {
  const effects = {
    飞弹: (s) => active(s).hospital === 2,
    核子飞弹: (s) => active(s).hospital === 3,
    陷害卡: (s) => active(s).jail === 2,
    查税卡: (s) => active(s).cash === 21601 && s.players[1].cash === 26400,
    抢夺卡: (s) => !active(s).hand.length && s.players[1].hand.at(-1) === '机车卡',
    嫁祸卡: (s) => active(s).bomb === 2 && !s.players[1].bomb,
    定时炸弹: (s) => active(s).bomb === 3,
    乌龟卡: (s) => active(s).slow === 3,
    梦游卡: (s) => active(s).sleepwalk === 3,
    怪兽卡: (s) => !s.plots[2].level,
    拆屋卡: (s) => s.plots[2].level === 2,
    查封卡: (s) => s.plots[2].closed === 3,
    均贫卡: (s) => s.players[1].cash === 24001 && active(s).cash === 24000,
  };
  for (const [card, check] of Object.entries(effects)) {
    const s = base();
    active(s).cash++;
    active(s).hand = [card, '机车卡'];
    active(s).revenge = true;
    if (card === '嫁祸卡') active(s).bomb = 2;
    Object.assign(s.players[1], { pos: 10, prev: 9, revenge: true });
    s.plots = { 2: lot(0, 3), 10: lot(1, 3) };
    const target = cards[card][0] === 'tile' ? 10 : 1;
    const { game, alert } = transition(s, { type: 'card', card, target });
    assert.ok(validate(game) && check(game), card);
    assert.match(alert.text, /复仇卡.*反弹/);
    assert.equal(game.players[1].revenge, false);
    assert.ok(active(game).revenge && !active(game).hand.includes(card));
    assert.deepEqual(game.plots[10], s.plots[10]);
  }
  const s = base();
  active(s).hand = ['拆屋卡'];
  s.players[1].revenge = true;
  s.plots[1] = lot(1);
  const cmd = { type: 'card', card: '拆屋卡', target: 1 };
  assert.equal(dispatch(s, cmd), s);
  const built = { ...s, plots: { 1: lot(1, 1) } };
  assert.equal(active(go(built, 'card', cmd)).hospital, 2);
});

test('nuclear blast follows graph distance two including forks, clearing traps, chains and plazas except mortgages', () => {
  const s = base();
  active(s).hand = ['核子飞弹'];
  s.plots = {
    10: lot(1, 2),
    11: lot(1, 3, 'mall'),
    12: { ...lot(1, 3), chain: true },
    13: { ...lot(2, 4), loan: 500 },
    15: lot(3, 5),
  };
  s.traps = { 11: '路障', 13: '地雷', 15: '地雷', 16: '路障', 68: '地雷' };
  [10, 11, 15, 68].forEach((pos, i) => Object.assign(s.players[i], { pos, prev: -1 }));
  const { game, alert } = transition(s, { type: 'card', card: '核子飞弹', target: 13 });
  assert.equal(alert.focusTile, 13);
  assert.ok(alert.fx && validate(game));
  assert.deepEqual(game.traps, { 16: '路障' });
  assert.deepEqual(
    game.players.map((p) => p.hospital),
    [0, 3, 3, 3]
  );
  assert.ok(game.players.slice(1).every((p) => board(game)[p.pos].kind === 'hospital'));
  assert.equal(game.plots[11], undefined);
  assert.equal(game.plots[12].chain, false);
  assert.deepEqual(
    [10, 12, 13, 15].map((i) => game.plots[i].level),
    [2, 0, 4, 0]
  );
  for (const day of [1, 2]) {
    s.day = day;
    active(s).hand = ['核子飞弹', '梦游卡'];
    assert.equal(decide(s).type, 'roll');
  }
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
  for (const points of [0, 15, 80, 85, 90]) {
    const cmd = { type: 'arcade', points };
    const { game, pop } = transition(visit, cmd);
    assert.equal(active(game).points, 300 + points);
    assert.equal(game.arcade, null);
    assert.equal(game.phase, 'end');
    if (points) assert.equal(pop.text, '+' + points + ' 点券');
    assert.equal(dispatch(game, cmd), game);
  }
  for (const arcade of [null, { game: 'other', seed: 0 }, { ...visit.arcade, seed: -1 }])
    assert.ok(!validate({ ...visit, arcade }));
  const ai = at(23, 22);
  ai.turn = 1;
  Object.assign(active(ai), { pos: 23, prev: 22 });
  const reward = go(ai, 'step');
  assert.equal(reward.phase, 'end');
  assert.deepEqual(reward, go(ai, 'step'));
  assert.ok(active(reward).points >= 320 && active(reward).points <= 350);
  const legacy = base();
  delete legacy.arcade;
  for (const p of legacy.players)
    for (const k of ['sleepwalk', 'ally', 'allyDays', 'pardon', 'revenge']) delete p[k];
  assert.ok(validate(legacy));
  assert.deepEqual(restoreGame(legacy), base());
  for (const patch of [
    { sleepwalk: 4 },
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
  id, kind, pos, prev, owner: kind === '野狗' ? -1 : 1, ttl: kind === '野狗' ? 10 : 8,
});
const kinds = ['小偷', '强盗', '流氓', '间谍', '野狗'];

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
    s.roamers = [wanderer('野狗', 6, 2)];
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
    assert.deepEqual(hired.game.roamers, hit.roamers);
    assert.equal(hired.alert.tag, kind);
    assert.match(hired.alert.text, /离开/);
  }
});

test('each roamer follows seeded links across saves, expires and hits players in either direction', () => {
  for (const kind of kinds) {
    const s = overnight(base());
    s.roamers = [wanderer(kind, 2, 1, 1)];
    const moved = go(s, 'next');
    assert.deepEqual(go(restoreGame(JSON.parse(JSON.stringify(s))), 'next'), moved);
    const r = moved.roamers[0];
    assert.ok(r.pos >= 3 && r.pos <= (kind === '野狗' ? 4 : 5));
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
    assert.deepEqual(game.roamers, []);
    assert.ok(alert.hostile && alert.tag === kind && validate(game));
    assert.equal(game.phase, kind === '野狗' ? 'skip' : 'ready');
    for (const left of [1, 3]) {
      const walk = at(0, 63, left);
      walk.roamers = [wanderer(kind, 1)];
      Object.assign(active(walk), { pardon: true, hand: ['路障', '核子飞弹', '机车卡'] });
      const { game: hit, alert } = transition(walk, { type: 'step' });
      const [victim, owner] = hit.players;
      assert.ok(validate(hit) && alert.hostile && alert.tag === kind);
      assert.ok(hit.log.includes(alert.text));
      assert.equal(hit.roamers.length, 0);
      assert.ok(victim.pardon);
      assert.equal(hit.phase, kind === '野狗' ? 'end' : left === 1 ? 'offer' : 'move');
      assert.equal(hit.left, kind === '野狗' ? 0 : left - 1);
      if (kind === '小偷') assert.deepEqual([victim.points, owner.points], [150, 450]);
      if (kind === '强盗') {
        assert.deepEqual([victim.cash, owner.cash], [24000, 24000]);
        assert.deepEqual([...victim.hand, ...owner.hand].sort(), walk.players.slice(0, 2).flatMap((p) => p.hand).sort());
        assert.equal(owner.hand.length, 4);
      }
      if (kind === '流氓') assert.deepEqual([victim.cash, owner.cash], [23500, 24000]);
      if (kind === '野狗') {
        assert.equal(victim.hospital, 2);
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
  assert.equal(game.roamers.length, 0);
  assert.equal(game.players[1].points, 450);
  assert.ok(game.players[2].cash > 24000);
});

test('thief and thug cap losses, robber converts full-hand loot', () => {
  for (const [points, n] of [[0, 0], [5, 2], [21, 10], [41, 20]]) {
    const s = at(0, 63);
    active(s).points = points;
    s.roamers = [wanderer('小偷', 1)];
    const [p, q] = go(s, 'step').players;
    assert.deepEqual([p.points, q.points], [points - n, 300 + n]);
  }
  for (const [count, cash, n] of [[0, 0, 0], [2, 200, 200], [3, 9000, 1500], [9, 9000, 4000]]) {
    const s = at(0, 63);
    active(s).cash = cash;
    for (const t of board(s).filter((t) => t.kind === 'land').slice(0, count)) s.plots[t.id] = lot(0);
    s.roamers = [wanderer('流氓', 1)];
    const [p, q] = go(s, 'step').players;
    assert.deepEqual([p.cash, p.bank, q.cash], [cash - n, 10000, 24000]);
  }
  const s = overnight(base());
  Object.assign(s.players[0], { pos: 3, prev: 2, sleep: 3 });
  s.players[1].hand = Array(8).fill('机车卡');
  s.roamers = [wanderer('强盗', 2, 1, 1)];
  const [p, q] = go(s, 'next').players;
  assert.deepEqual([p.sleep, p.hand.length, q.hand.length, q.points], [3, 2, 8, 310]);
});

test('owners, allies, detained and eliminated seats are skipped, AI avoids dangerous routes', () => {
  for (const kind of kinds) {
    for (const immune of ['owner', 'ally', 'jail', 'hospital', 'out']) {
      if (kind === '野狗' && ['owner', 'ally'].includes(immune)) continue;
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
  ai.plots[1] = lot(1, 2);
  assert.deepEqual(decide(ai), { type: 'facility', kind: 'spy' });
  assert.equal(go(ai, 'facility', decide(ai)).roamers[0].kind, '间谍');
  ai.roamers = [wanderer('强盗', 9, 1), wanderer('野狗', 8, 2)];
  const bankrupt = structuredClone(ai);
  pay(bankrupt, bankrupt.players[1], 100000);
  assert.deepEqual(bankrupt.roamers.map((r) => r.kind), ['野狗']);
});

test('mines, roadblocks, jail, doll and nuclear radius remove only affected roamers', () => {
  for (const kind of kinds) {
    const s = overnight(base());
    s.roamers = [wanderer(kind, 2, 1, 1)];
    s.traps[3] = '地雷';
    const next = go(s, 'next');
    assert.equal(next.roamers.length, kind === '小偷' ? 1 : 0);
    assert.deepEqual(next.traps, {});
    assert.match(next.log[0], /地雷/);
    for (const card of ['机器娃娃', '核子飞弹']) {
      const sweep = base();
      active(sweep).hand = [card];
      sweep.roamers = [wanderer(kind, 10), wanderer('小偷', 11, 2), wanderer('间谍', 8, 3)];
      assert.deepEqual(go(sweep, 'card', { card, target: 8 }).roamers, [sweep.roamers[1]]);
    }
  }
  const block = overnight(base());
  block.roamers = [wanderer('小偷', 2, 1, 1), wanderer('小偷', 89, 2, 88)];
  block.traps = { 3: '路障', 4: '路障' };
  const end = go(block, 'next');
  assert.equal(end.traps[3], undefined);
  assert.deepEqual(end.roamers.map((r) => r.id), [1]);
  assert.match(end.log[0], /监狱/);
});

test('Land God expiry and ten-day empty-road spawning respect both dog and overall caps', () => {
  const expired = overnight(base());
  for (const p of expired.players) Object.assign(p, { god: '土地公', days: 1 });
  const dogs = go(expired, 'next');
  assert.equal(dogs.roamers.length, 2);
  assert.ok(dogs.roamers.every((r) => r.kind === '野狗' && r.owner === -1 && r.ttl === 10));
  assert.ok(dogs.players.every((p) => !p.god && !p.days));
  const s = overnight(base());
  s.day = 9;
  const day10 = go(s, 'next');
  const [dog] = day10.roamers;
  assert.equal(day10.roamers.length, 1);
  assert.ok(!day10.spirits[dog.pos] && !day10.traps[dog.pos] && !day10.plots[dog.pos]);
  assert.ok(!day10.players.some((p) => p.pos === dog.pos));
  const occupied = { ...s, roamers: [wanderer('野狗', 2, 1, 1)] };
  assert.equal(go(occupied, 'next').roamers.length, 1);
  const full = { ...expired, roamers: kinds.slice(0, 4).map((k, i) => wanderer(k, 2, i, 1)) };
  assert.equal(go(full, 'next').roamers.filter((r) => r.kind === '野狗').length, 0);
});

test('lease resets at purchase, extends from expiry for paid and free upgrades, expires before benefits', () => {
  for (const lease of [30, 60]) {
    const walk = at(0, 63);
    walk.lease = lease;
    const bought = go(go(walk, 'step'), 'buy');
    assert.equal(bought.plots[1].expires, lease + 1);
    const upgraded = go({ ...bought, day: 7, phase: 'offer' }, 'buy');
    assert.equal(upgraded.plots[1].expires, 2 * lease + 1);
    const worker = structuredClone(upgraded);
    worker.phase = 'ready';
    active(worker).hand = ['机器工人'];
    assert.equal(go(worker, 'card', { card: '机器工人', target: 1 }).plots[1].expires, 3 * lease + 1);
    const claimed = at(0, 63);
    claimed.lease = lease;
    possess(claimed, active(claimed), '土地公');
    assert.equal(go(claimed, 'step').plots[1].expires, lease + 1);
    const plaza = base({ lease });
    plaza.phase = 'offer';
    const park = go(plaza, 'buy', { building: 'park' });
    assert.equal(park.plots[0].expires, 1 + lease);
    const due = overnight({ ...park, day: lease, plots: { ...park.plots, ...upgraded.plots } });
    const { game, alert } = transition(due, { type: 'next' });
    assert.ok(validate(game));
    assert.equal(game.plots[0], undefined);
    assert.deepEqual(game.plots[1], upgraded.plots[1]);
    assert.equal(game.players[0].points, 400);
    assert.match(alert.text, /土地到期/);
  }
  const forever = go(go(at(0, 63), 'step'), 'buy');
  assert.equal(forever.plots[1].expires, undefined);
});

test('opening vehicles are fair across roles, last three rolls and survive reload', () => {
  for (const [vehicle, dice] of [['foot', 1], ['bike', 2], ['car', 3]]) {
    let s = base({ vehicle, role: 3 });
    assert.equal(s.vehicle, vehicle);
    assert.ok(s.players.every((p) => p.dice === dice && p.ride === (dice === 1 ? 0 : 3)));
    for (let i = 0; i < 4; i++) {
      const roll = transition(restoreGame(s), { type: 'roll' });
      assert.equal(roll.faces.length, i < 3 ? dice : 1);
      s = { ...roll.game, phase: 'ready', left: 0, drive: 0 };
    }
    assert.equal(active(s).ride, 0);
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
  const dog = wanderer('野狗', 1);
  for (const bad of [
    { lease: 45 }, { vehicle: 'boat' }, { plots: { 1: { ...lot(0), expires: -1 } } },
    { roamers: [dog, dog] }, { roamers: [1, 2, 3].map((id) => ({ ...dog, id })) },
    { roamers: kinds.map((k, i) => wanderer(k, 2, i)) },
    ...[{ kind: '猫' }, { owner: 0 }, { pos: 999 }, { prev: 7 }, { ttl: 0 }, { ttl: 11 },
      { kind: '小偷' }, { kind: '间谍', owner: 1, ttl: 9 }].map((patch) => ({ roamers: [{ ...dog, ...patch }] })),
  ]) assert.equal(restoreGame({ ...raw, ...bad }), null, JSON.stringify(bad));
});

test('card map keeps all road and plaza connectors orthogonal', () => {
  let roads = 0, gates = 0;
  for (const map of Object.values(maps)) {
    const { linksSvg } = buildLayout(map);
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
  }
  assert.deepEqual([roads, gates], [370, 23]);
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
      const expected = isProperty(t) ? t.landmark : (t.station ? t.station + '号' : '') + sites[t.kind];
      assert.equal(tileLabel(t), expected);
      const card = renderCardHtml(s, node, new Set(), t.id, null);
      assert.ok(card.includes('class="mpc-name">' + expected + '</span>'));
      const detail = panel(s, { ...ui, panel: 'detail', tile: t.id });
      assert.ok(detail.includes('<h3>' + location(s, t) + '</h3>'));
      const ahead = renderAheadBar(s);
      const chips = [...ahead.matchAll(/data-value="(\d+)"><span>[^<]+<\/span><b>([^<]+)<\/b>/g)];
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
    clean(panel(s, { ...ui, panel: 'sell', tile: lotId }));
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
    for (const page of ['setup', 'log', 'more', 'stocks', 'over', 'hand', 'lottery', 'gods', 'confirm', 'bail'])
      clean(panel(s, { ...ui, panel: page }));
    for (let guideTab = 0; guideTab < 4; guideTab++)
      clean(panel(s, { ...ui, panel: 'rules', guideTab }));
  }
  assert.deepEqual([stops, ferry], [108, 5]);
  const start = base({ map: 'china' });
  const ahead = renderAheadBar(start);
  for (const label of ['小洋楼街', '煎饼河畔', '宝箱', '1号渡口']) assert.ok(ahead.includes('<b>' + label + '</b>'));
  start.plots[12] = lot(1, 2);
  start.spirits[13] = '恶魔';
  start.traps[14] = '路障';
  const risks = renderAheadBar(start);
  assert.match(risks, /敌地.*小洋楼街.*恶魔.*煎饼河畔.*路障.*宝箱/);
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
  assert.equal(restored.log[1], '电脑1抵达' + tileLabel(maps.china.tiles[122]) + '，交通费 800');
  assert.doesNotMatch(restored.log.join(''), /北京|成都|林薇|华夏|大唐不夜城/);
  assert.deepEqual(restoreGame({ ...game, log: ['你到达 · 赛里木湖', '你到达 · 鸣沙山坡'] }).log,
    ['你到达 · 蓝宝石湖', '你到达 · 沙丘弯道']);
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
  s.players[1].ride = 2;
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
  assert.equal((panel(restored, { panel: 'magic' }).match(/data-mp="spell"/g) || []).length, 7);
  for (const spell of ['slow', 'bless']) assert.equal(dispatch(restored, { type: 'spell', spell }), restored);
});

test('magic affects all targets including the caster with no points, no pardon, and safe demolition', () => {
  const s = visitSite('magic');
  s.magic = '所有人';
  Object.assign(active(s), { points: 0, pardon: true, hand: ['免罪卡', '嫁祸卡'] });
  s.plots[1] = lot(2, 2);
  Object.assign(s.players[1], { pos: 1, prev: 0 });
  assert.equal(Object.keys(spells).length, 7);
  for (const spell of ['hospital', 'jail']) {
    const hit = go(structuredClone(s), 'spell', { spell });
    for (const p of hit.players) {
      assert.equal(p[spell], 3);
      assert.equal(board(hit)[p.pos].kind, spell);
    }
    assert.equal(rent(hit, board(hit)[1]), 0);
    assert.ok(active(hit).pardon);
    assert.deepEqual(active(hit).hand, active(s).hand);
    let turn = go(hit, 'next');
    assert.equal(turn.phase, 'skip');
    assert.equal(dispatch(turn, { type: 'roll' }), turn);
    assert.equal(dispatch(turn, { type: 'card', card: '免罪卡' }), turn);
    for (let i = 0; i < 24; i++) turn = go(turn, 'next');
    assert.equal(turn.phase, 'ready');
    assert.equal(active(turn)[spell], 0);
    assert.ok(!turn.players[0].magicJail && turn.players[0].pardon);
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
  s.seed = 450; // points, fine, prize
  s.magic = '现金最多的人';
  active(s).cash++;
  const result = go(structuredClone(s), 'spell', { spell: 'fate' });
  assert.equal(active(result).cash, 24651);
  assert.equal(active(result).points, 330);
  s.magic = '所有人';
  s.seed = 1200;
  Object.assign(active(s), { cash: 0, bank: 0 });
  s.plots[1] = { ...lot(0), loan: value(s, board(s)[1]) };
  let paused = go(structuredClone(s), 'spell', { spell: 'fate' });
  assert.equal(paused.phase, 'auction');
  assert.deepEqual(paused.pendingFates, [1, 2, 3]);
  paused = restoreGame(structuredClone(paused));
  for (let i = 0; i < 3; i++) paused = go(paused, 'bid', { n: -1 });
  assert.equal(paused.phase, 'over');
  assert.equal(paused.pendingFates, undefined);
  assert.equal(paused.players[0].cash, 0);
  for (const p of paused.players.slice(1))
    assert.ok(paused.log.filter((msg) => msg.startsWith('电脑' + p.id + ' · ')).length >= 3);
});

test('lab research requires an owner visit, stays off shop shelves, and excludes visitors', () => {
  assert.deepEqual(research, [['机器工人'], ['传送卡'], ['传送卡', '机器娃娃'], ['工程车'], ['核子飞弹']]);
  const shop = visitSite('shop');
  assert.deepEqual([1, 2, 3, 4].flatMap((i) => stock(1, i)).sort(), [...saleCards].sort());
  for (const card of research.flat()) {
    assert.equal(dispatch(shop, { type: 'shop', card }), shop);
    assert.ok(!stock(1, 0).includes(card));
  }
  for (let level = 1; level <= 5; level++) {
    for (const steps of [1, 2]) {
      const s = at(34, 33, steps);
      s.plots[35] = lot(0, level, 'lab');
      const earned = go(structuredClone(s), 'step');
      assert.equal(active(earned).hand.length, 4);
      assert.ok(research[level - 1].includes(active(earned).hand.at(-1)));
      s.plots[35].owner = 1;
      const visitor = go(s, 'step');
      assert.deepEqual(visitor.players.map((p) => [p.cash, p.hand]), s.players.map((p) => [p.cash, p.hand]));
    }
  }
});

test('hotel stays scale with level, park is local and mall charges a seeded tier only at checkout', () => {
  for (let level = 1; level <= 5; level++) {
    const s = at(34, 33);
    s.plots[35] = lot(1, level, 'hotel');
    const hotel = go(structuredClone(s), 'step');
    assert.equal(active(hotel).sleep, [1, 2, 2, 3, 4][level - 1]);
    assert.equal(hotel.players[1].points, 300);
    s.plots[35].type = 'mall';
    const prices = mallPrices(s, level);
    const seen = new Set();
    for (const seed of [0, 400, 1400]) {
      s.seed = seed;
      const detail = panel(s, { panel: 'detail', tile: 35 });
      assert.match(detail, /消费区间/);
      assert.ok(detail.includes(prices[0].toLocaleString('en-US')));
      assert.ok(detail.includes(prices[2].toLocaleString('en-US')));
      assert.equal(s.seed, seed);
      const settled = go(s, 'step');
      assert.deepEqual(go(restoreGame(s), 'step'), settled);
      const charge = active(s).cash - active(settled).cash;
      assert.equal(settled.players[1].cash, 24000 + charge);
      seen.add(charge);
    }
    assert.deepEqual([...seen], prices);
  }
  const park = base();
  park.plots[1] = lot(0, 3);
  park.plots[2] = lot(0, 3);
  const [near, far] = [1, 2].map((i) => board(park)[i]);
  const before = rent(park, far);
  park.plots[0] = lot(0, 1, 'park');
  assert.equal(rent(park, near), Math.floor(value(park, near, 0) * 1.3));
  assert.equal(rent(park, far), before);
  const gas = at(34, 33);
  gas.day = 11;
  Object.assign(active(gas), { dice: 3, ride: 1, control: 3 });
  gas.plots[35] = lot(1, 1, 'gas');
  const drove = go({ ...gas, phase: 'ready', left: 0 }, 'roll');
  assert.equal(active(go(restoreGame(drove), 'step')).cash, 24000 - 1980);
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

test('robber must stop at the bank, thug keeps fees and spy redirects only collectable rent', () => {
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
  assert.deepEqual(robbed.players.map((p) => p.bank), [5000, 20000, 10000, 5001]);
  assert.equal(robbed.roamers.length, 0);
  const passed = walk({ ...s, seed: 400 });
  assert.deepEqual(passed.players.map((p) => p.bank), s.players.map((p) => p.bank));
  s.plots[3] = lot(0, 3);
  for (const kind of ['间谍', '流氓']) {
    s.roamers = [wanderer(kind, 2, 1, 1)];
    const hit = walk(s);
    const due = kind === '间谍' ? rent(s, board(s)[3]) : 500;
    assert.equal(hit.players[0].cash, 24000 - due);
    assert.equal(hit.players[1].cash, 24000 + (kind === '间谍' ? due : 0));
    assert.equal(hit.roamers.length, 0);
    s.plots[3].owner = 2;
    assert.equal(walk(s).roamers.length, 1);
    s.plots[3].owner = 0;
  }
  s.roamers = [wanderer('间谍', 2, 1, 1)];
  s.players[0].hospital = 2;
  assert.equal(walk(s).roamers.length, 1);
});

test('AI borrows only at rest and finishes its bank decisions in bounded steps', () => {
  const s = visitSite('bank');
  Object.assign(active(s), { cash: 1200, bank: 0 });
  for (const t of board(s).filter((t) => t.kind === 'land').slice(0, 12)) s.plots[t.id] = lot(0, 5);
  assert.deepEqual(decide({ ...s, left: 2 }), { type: 'done' });
  assert.deepEqual(decide(s), { type: 'borrow', n: 10000 });
  const debt = go(s, 'borrow', decide(s));
  assert.equal(decide(debt).type, 'done');
  const rich = structuredClone(debt);
  active(rich).bank = 10000;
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
  assert.equal(active(guest).sleep, 3);
  s.players[1].jail = 1;
  const inactive = go(s, 'step');
  assert.ok(active(inactive).free);
  assert.equal(active(inactive).sleep, 0);
});

test('fates from magic bypass pardon, and the last survivor cannot create an empty auction', () => {
  const s = visitSite('magic');
  s.magic = '所有人';
  s.seed = 0;
  active(s).pardon = true;
  const hit = go(structuredClone(s), 'spell', { spell: 'fate' });
  assert.ok(active(hit).pardon && active(hit).magicJail);
  s.players.length = 2;
  s.seed = 1200;
  for (const p of s.players) Object.assign(p, { cash: 0, bank: 0 });
  s.plots[1] = { ...lot(1), loan: value(s, board(s)[1]) };
  const ended = go(s, 'spell', { spell: 'fate' });
  assert.equal(ended.phase, 'over');
  assert.equal(ended.winner, 1);
  assert.equal(ended.auction, null);
});
