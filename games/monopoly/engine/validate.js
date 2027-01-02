const query = new URL(import.meta.url).search;
const { restoreLog } = await import(new URL(`../data/legacy-log.js${query}`, import.meta.url).href);
const v = await import(new URL(`../../../vendor/valibot.mjs${query}`, import.meta.url).href);
const { maps, board, here, isProperty, shops } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { capitals, resumeAuction, transition } = await import(new URL(`./core.js${query}`, import.meta.url).href);
const { restock, enterShop } = await import(new URL(`./shop.js${query}`, import.meta.url).href);
const { cardDefaults, restrictions, restrict } = await import(new URL(`./base.js${query}`, import.meta.url).href);
const { deck, spirits, pairs, arcadeGames, research, equipment, saleCards, handCards, aliases } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { elect, held, companiesAt } = await import(new URL(`./market.js${query}`, import.meta.url).href);
const { validVisit, duration } = await import(new URL(`./arcade.js${query}`, import.meta.url).href);
const { openingMarket, historyLimit, levelOf, newLottery, auctionFloor } = await import(
  new URL(`./economy.js${query}`, import.meta.url).href
);
const { conditions, targets, pickCondition } = await import(new URL(`./magic.js${query}`, import.meta.url).href);
const { hires, roamerLimit } = await import(new URL(`./roamers.js${query}`, import.meta.url).href);
const integer = (low, high = Number.MAX_SAFE_INTEGER) =>
  v.pipe(v.number(), v.integer(), v.minValue(low), v.maxValue(high));
const nat = integer(0),
  flag = v.boolean(),
  seat = integer(0, 3);
const portfolio = (schema) => v.pipe(v.array(schema), v.check((a) => [6,12].includes(a.length)));
const byTile = (schema) => v.record(v.pipe(v.string(), v.regex(/^(0|[1-9]\d{0,2})$/)), schema);
const player = v.strictObject({
  id: seat,
  role: seat,
  pos: nat,
  prev: integer(-1),
  reverse: flag,
  cash: nat,
  bank: nat,
  loanDebt: v.optional(nat),
  loanDue: v.optional(nat),
  stay: v.optional(flag),
  points: nat,
  out: flag,
  insured: v.optional(flag),
  shares: portfolio(nat),
  basis: portfolio(nat),
  hand: v.optional(v.pipe(v.array(v.picklist([...deck, ...Object.keys(aliases)])), v.maxLength(15))),
  cards: v.optional(v.pipe(v.array(v.picklist([...deck, ...Object.keys(aliases)])), v.maxLength(15))),
  tools: v.optional(v.record(v.picklist(equipment), integer(1, 9))),
  discounts: v.optional(v.record(v.picklist(['机车', '汽车']), integer(1, 9))),
  engineer: v.optional(integer(0, 7)),
  bombs: v.optional(v.array(integer(1, 38))),
  dice: integer(1, 3),
  ride: nat,
  control: integer(0, 6),
  slow: nat,
  free: flag,
  god: v.picklist(['', ...spirits]),
  days: nat,
  hospital: nat, hotel: v.optional(nat),
  jail: nat,
  sleep: nat,
  magicJail: v.optional(flag),
  sleepwalk: v.optional(nat),
  pardon: v.optional(flag),
  revenge: v.optional(flag),
  ally: v.optional(v.nullable(seat)),
  allyDays: v.optional(nat),
  bomb: v.optional(nat),
});
const price = integer(10, 100000);
const quote = v.pipe(
  v.strictObject({
    price,
    change: integer(-10, 10),
    trend: integer(-3, 3),
    byCard: v.optional(flag),
    limit: v.optional(integer(-1,1)), profit: v.optional(integer(-Number.MAX_SAFE_INTEGER)),
    chair: v.optional(v.nullable(seat)), issued: v.optional(integer(1)), float: v.optional(integer(1)),
    quota: v.optional(integer(1)), bought: v.optional(nat),
    halted: v.optional(flag), haltNext: v.optional(flag), newsDay: v.optional(flag), news: v.optional(v.picklist([-1,1])),
    natural: v.optional(v.strictObject({ price, change: integer(-10,10), limit: integer(-1,1) })),
    history: v.optional(v.pipe(v.array(price), v.minLength(1), v.maxLength(historyLimit))),
  }),
  v.check((m) => !m.history || m.history.at(-1) === m.price)
);
const roamer = v.strictObject({
  id: nat,
  kind: v.picklist(['野狗', '恶犬', ...Object.values(hires).map((h) => h.kind)]),
  pos: nat,
  prev: integer(-1),
  owner: integer(-1, 3),
  ttl: integer(1, 10),
  sleep: v.optional(integer(0, 5)), jail: v.optional(integer(0, 5)),
  slow: v.optional(integer(0, 3)), stay: v.optional(flag), reverse: v.optional(flag),
});
const plot = v.strictObject({
  lastFee: v.optional(nat),
  expires: v.optional(integer(1)),
  owner: seat,
  level: v.optional(integer(0, 5)),
  loan: nat,
  closed: nat,
  type: v.picklist(['land', 'plot', ...shops]),
  project: v.optional(v.strictObject({ card: v.picklist(research), remaining: integer(1, 5) })),
  chain: v.optional(flag),
});
const auction = v.strictObject({
  caster: v.optional(seat), event: v.optional(v.literal(true)),
  tile: nat,
  lot: plot,
  price: nat,
  bidder: integer(-1, 3),
  queue: v.pipe(v.array(seat), v.minLength(1), v.maxLength(3)),
  creditor: integer(-1, 3),
  unpaid: nat,
  rest: v.optional(v.pipe(v.array(nat), v.maxLength(2))),
  dawn: v.optional(flag),
});
const schema = v.strictObject({
  v: v.literal(1),
  map: v.picklist(Object.keys(maps)),
  mode: v.picklist(['time', 'goal', 'knockout']),
  limit: v.picklist([30, 60, 90, 180]),
  target: integer(1),
  capital: v.optional(v.picklist([...capitals, 34000])),
  priceIndex: v.optional(integer(1)),
  vacant: v.optional(byTile(v.strictObject({
    type: v.picklist(['land', ...shops]), level: integer(1, 5), chain: v.optional(flag),
  }))),
  previous: v.optional(v.unknown()),
  turnStart: v.optional(v.unknown()),
  lease: v.optional(v.picklist([0, 30, 60])),
  vehicle: v.optional(v.picklist(['foot', 'bike', 'car'])),
  roamers: v.optional(v.pipe(v.array(roamer), v.maxLength(roamerLimit))),
  players: v.pipe(v.array(player), v.minLength(2), v.maxLength(4)),
  day: integer(1),
  offerDay: v.optional(integer(1)),
  turn: seat,
  left: integer(0, 18),
  drive: v.optional(integer(0, 18)),
  driveDice: v.optional(v.picklist([0, 2, 3])),
  magic: v.optional(v.picklist([...conditions, '所有人'])),
  loanResume: v.optional(integer(1)),
  rotation: v.optional(byTile(v.picklist(pairs.flat()))),
  fateDraws: v.optional(integer(1, 2)),
  fateLog: v.optional(
    v.pipe(
      v.array(
        v.strictObject({
          step: integer(1, 3),
          who: v.pipe(v.string(), v.maxLength(16)),
          lines: v.pipe(v.array(v.pipe(v.string(), v.maxLength(140))), v.maxLength(12)),
        })
      ),
      v.maxLength(12)
    )
  ),
  pendingTiles: v.optional(v.pipe(v.array(nat), v.minLength(1), v.maxLength(3))),
  pendingFates: v.optional(v.pipe(v.array(seat), v.minLength(1), v.maxLength(4))),
  pendingLand: v.optional(v.literal(true)),
  expanded: v.optional(flag), closedDay: v.optional(integer(1)), closeNext: v.optional(flag),
  sales: v.optional(v.pipe(v.array(v.strictObject({ seller: seat, tiles: v.pipe(v.array(nat), v.length(3)), dawn: v.optional(flag) })), v.maxLength(3))),
  lottery: v.optional(v.strictObject({ pool: integer(5000), tickets: byTile(seat) })),
  arcade: v.optional(
    v.nullable(
      v.strictObject({
        game: v.picklist([...Object.keys(arcadeGames),'hi_lo','coins']),
        inputs: v.optional(v.pipe(v.array(v.pipe(v.array(nat),v.minLength(2),v.maxLength(3))),v.maxLength(44))),
        started: v.optional(nat), elapsed: v.optional(nat), score: v.optional(integer(0, 100000)),
        used: v.optional(v.pipe(v.array(nat), v.maxLength(44))), speed: v.optional(v.picklist([65,100,150])),
        duration: v.optional(integer(duration, duration + 4000)), travel: v.optional(nat),
        seed: integer(0, 4294967295),
      })
    )
  ),
  auction: v.optional(v.nullable(auction)),
  used: flag,
  seed: integer(0, 4294967295),
  peak: nat,
  winner: integer(-1, 3),
  phase: v.picklist([
    'ready',
    'arcade', 'company', 'lottery',
    'stay',
    'auction',
    'move',
    'offer',
    'bank',
    'travel',
    'shop',
    'magic',
    'jail',
    'hospital',
    'bail',
    'skip',
    'end',
    'over',
  ]),
  market: portfolio(quote),
  plots: byTile(plot),
  spirits: byTile(v.picklist(spirits)),
  traps: byTile(v.picklist(['地雷', '路障', '定时炸弹'])),
  cleared: v.optional(byTile(v.literal(true))),
  districts: v.optional(byTile(integer(-5, 5))),
  stock: v.optional(v.record(v.picklist(saleCards), integer(0, 6))),
  shelf: v.optional(v.strictObject({ list: v.array(v.picklist(saleCards)), bought: v.array(v.picklist(saleCards)) })),
  discards: v.optional(v.pipe(v.array(v.picklist(handCards)), v.minLength(1), v.maxLength(15))),
  pending: v.optional(v.strictObject({
    reason: v.pipe(v.string(), v.regex(/^[^<>&]{1,140}$/)),
    options: v.array(v.picklist(['免费卡', '嫁祸卡', '复仇卡', '免罪卡'])),
    targets: v.array(seat),
    command: v.strictObject({
      type: v.picklist(['step', 'card', 'next', 'spell', 'travel', 'bid', 'facility', 'surrender']),
      kind: v.optional(v.literal('release')), roamer: v.optional(nat),
      id: v.optional(nat), n: v.optional(integer(-1)), card: v.optional(v.picklist(deck)),
      target: v.optional(nat), actor: v.optional(seat), source: v.optional(nat),
      spell: v.optional(v.pipe(v.string(), v.regex(/^[a-z]+$/))),
      structure: v.optional(flag), mode: v.optional(v.picklist(['roamer','building','bomb','object'])),
      cardIndex: v.optional(nat), building: v.optional(v.picklist([...shops, 'land', 'chain'])),
    }),
    answers: v.pipe(v.array(v.strictObject({ card: v.string(), target: v.optional(seat) })), v.maxLength(12)),
  })),
  log: v.pipe(
    v.array(v.pipe(v.string(), v.maxLength(140), v.regex(/^[^<>&]*$/))),
    v.minLength(1),
    v.maxLength(30)
  ),
});
export function validate(s) {
  if (!v.safeParse(schema, s, { abortEarly: true }).success) return false;
  if (s.players.some((p) => p.shares.length !== s.market.length || p.basis.length !== s.market.length)) return false;
  if (s.market.length === 12 && s.market.some((m, i) => [m.limit, m.profit, m.issued, m.float, m.quota, m.bought, m.chair].includes(undefined) ||
      m.issued < m.float || held(s, i) > m.float || m.bought > m.quota ||
      (m.chair != null && !s.players[m.chair]) || (m.natural && (!m.byCard || !m.trend)))) return false;
  if (s.sales && (!s.auction || s.sales.some(({ seller, tiles }) => !s.players[seller]?.out ||
      tiles.some((id) => !board(s)[id] || !isProperty(board(s)[id]) || s.plots[id])))) return false;
  if (s.pendingLand && !s.auction) return false;
  if (s.discards && (s.pending || s.players[0].hand?.length !== 15)) return false;
  if (s.stock && saleCards.some((c) => s.stock[c] === undefined)) return false;
  if (s.shelf && (s.phase !== 'shop' || !s.stock || new Set(s.shelf.list).size !== s.shelf.list.length ||
      s.shelf.list.filter((c) => handCards.includes(c)).length > 15 ||
      s.shelf.bought.some((c) => !s.shelf.list.includes(c)))) return false;
  for (const state of [s.previous, s.turnStart]) {
    if (state === undefined) continue;
    if (!state || state.pending || state.discards || state.previous !== undefined || state.turnStart !== undefined || state.map !== s.map || state.capital !== s.capital ||
        state.players?.length !== s.players.length || !['ready', 'skip', 'bail', 'stay'].includes(state.phase) ||
        !validate(state)) return false;
  }
  const tiles = board(s),
    p = s.players[s.turn];
  if (
    !p || s.offerDay > s.day ||
    s.players.some(
      (q, i) =>
        q.id !== i || !!q.hand === !!q.cards ||
        (q.tools && (!q.hand || q.hand.some((c) => !handCards.includes(c)))) ||
        (!q.tools && equipment.some((c) => (q.hand || q.cards).filter((x) => (aliases[x] || x) === c).length > 9)) ||
        !tiles[q.pos] ||
        (q.prev !== -1 && !tiles[q.pos].links.includes(q.prev)) ||
        (q.magicJail && (!q.jail || (q.id === s.turn && s.phase === 'bail'))) ||
        !!q.loanDebt !== !!q.loanDue ||
        (q.ally == null
          ? !!q.allyDays
          : q.out ||
            !q.allyDays ||
            q.ally === i ||
            s.players[q.ally]?.ally !== i ||
            s.players[q.ally].allyDays !== q.allyDays) ||
        !!q.days !== !!q.god
    )
  )
    return false;
  if (
    [s.traps, s.spirits, s.plots].some((group) =>
      Object.keys(group).some((id) => !tiles[id] || !Number.isInteger(+id))
    )
  )
    return false;
  if (Object.keys(s.cleared || {}).some((id) => !['chest','gift'].includes(tiles[id]?.kind) &&
      !(!s.rotation && [64,89,114,139].includes(+id) && tiles[id]))) return false;
  if (Object.entries(s.rotation || {}).some(([i, god]) => !pairs[i]?.includes(god))) return false;
  if (s.players.some((q) => q.hotel != null && restrictions.filter((k) => q[k]).length > 1)) return false;
  if (s.pending) {
    const { pending, ...before } = s;
    if (!s.stock || !s.players.every((q) => q.tools && q.bombs)) return false;
    try {
      let game = transition(before, pending.command).game;
      for (const answer of pending.answers) {
        if (!game.pending) return false;
        const next = transition(game, { type: 'respond', ...answer }).game;
        if (next === game) return false;
        game = next;
      }
      if (JSON.stringify(game.pending) !== JSON.stringify(pending)) return false;
    } catch { return false; }
  }
  const roamers = s.roamers ?? [];
  if (
    new Set(roamers.map((r) => r.id)).size !== roamers.length ||
    roamers.filter((r) => r.kind === '野狗').length > 2 ||
    (s.rotation && new Set(roamers.map((r) => r.kind)).size !== roamers.length) ||
    roamers.some((r) =>
      !tiles[r.pos] || (r.prev !== -1 && !tiles[r.pos].links.includes(r.prev)) ||
      (['野狗','恶犬'].includes(r.kind) ? r.owner !== -1 : r.ttl > 8 || !s.players[r.owner] || s.players[r.owner].out)
    )
  ) return false;
  const validPlot = (i, lot) =>
    (lot.expires === undefined || (s.lease && lot.expires > s.day)) &&
    tiles[i] &&
    isProperty(tiles[i]) &&
    s.players[lot.owner] &&
    (!lot.chain || (lot.type === 'land' && lot.level > 0)) &&
    (tiles[i].kind === 'land' ? lot.type === 'land' && lot.level !== undefined : (lot.type === 'plot' ? lot.level === 0 : shops.includes(lot.type))) &&
    (!lot.project || (lot.type === 'lab' && research.indexOf(lot.project.card) < lot.level)) &&
    (lot.type !== 'gas' || lot.level === 1);
  if (Object.entries(s.plots).some(([i, l]) => !validPlot(i, l) || s.players[l.owner].out)) return false;
  if (Object.entries(s.vacant ?? {}).some(([id, l]) =>
    s.plots[id] || !validPlot(id, { ...l, owner: 0 }))) return false;
  if (s.lottery) {
    const entries = Object.entries(s.lottery.tickets);
    if (
      entries.some(([n, owner]) => +n < 1 || +n > 36 || !s.players[owner]) ||
      s.lottery.pool < 5000 + entries.length * 500
    )
      return false;
  }
  if (!!s.arcade !== (s.phase === 'arcade') || (s.arcade && (s.turn || here(s).kind !== 'arcade')))
    return false;
  if (s.arcade && s.market.length === 12 && !validVisit(s.arcade, here(s).game)) return false;
  if (!!s.auction !== (s.phase === 'auction')) return false;
  if (s.magic && (s.phase !== 'magic' || (s.magic !== '所有人' && !targets(s).length))) return false;
  if (s.pendingTiles && (!s.auction?.event || s.pendingFates || new Set(s.pendingTiles).size !== s.pendingTiles.length ||
      s.pendingTiles.some((id) => !tiles[id]))) return false;
  if (s.fateDraws && (!s.pendingFates || !s.auction || (!s.auction.event && !s.players[s.auction.lot.owner]?.out))) return false;
  if (s.fateLog && !s.pendingFates && !s.auction) return false;
  if (s.pendingFates && (!s.auction || (!s.auction.event && !s.players[s.auction.lot.owner]?.out) ||
    s.pendingFates.some((id, i, ids) => !s.players[id] || s.players[id].out || (i && ids[i - 1] >= id)))) return false;
  if (s.auction) {
    const { tile, lot, price, bidder, queue, creditor, unpaid } = s.auction;
    if (s.left || s.winner !== -1 || s.plots[tile] || !validPlot(tile, lot) || lot.level === undefined)
      return false;
    const seller = s.players[lot.owner],
      start = auctionFloor(s, tile, lot.level, !s.auction.rest && s.auction.caster == null);
    const rest = s.auction.rest;
    if (s.auction.caster != null) {
      return (s.auction.event ? lot.owner === s.auction.caster : s.turn === s.auction.caster) && !seller.out && !rest && !s.vacant?.[tile] &&
        price >= start && (price - start) % 500 === 0 &&
        (bidder < 0 ? price === start : s.players[bidder]?.cash >= price) &&
        new Set(queue).size === queue.length && !queue.includes(bidder) &&
        [...queue, ...(bidder < 0 ? [] : [bidder])].every((id) => s.players[id] && !s.players[id].out && id !== s.auction.caster);
    }
    if (s.vacant?.[tile] || lot.project || !!rest !== (s.auction.dawn !== undefined) ||
        (rest && (!seller.out || (s.auction.dawn && s.turn !== 0) ||
        new Set(rest).size !== rest.length || rest.some((id) => id === tile || !tiles[id] || !isProperty(tiles[id]) || s.plots[id])))) return false;
    return (
      (seller.out ? !!rest || unpaid > 0 : seller.loanDebt > 0 && seller.loanDue <= s.day && s.turn === 0) &&
      price >= start &&
      (price - start) % 500 === 0 &&
      (bidder < 0 ? price === start : s.players[bidder]?.cash >= price) &&
      (creditor < 0 || !!s.players[creditor]) &&
      new Set(queue).size === queue.length &&
      !queue.includes(bidder) &&
      [...queue, ...(bidder < 0 ? [] : [bidder])].every(
        (id) => s.players[id] && !s.players[id].out && id !== seller.id
      )
    );
  }
  const t = here(s);
  if (s.phase === 'over') return !!s.players[s.winner];
  if (
    s.winner !== -1 ||
    (p.out && s.phase !== 'end') ||
    s.players[0].out ||
    s.players.filter((a) => !a.out).length < 2
  )
    return false;
  if (s.left && !['move', 'bank', 'travel'].includes(s.phase)) return false;
  if (s.phase === 'move') return s.left > 0;
  if (s.phase === 'offer') return isProperty(t) && (!s.plots[t.id] || s.plots[t.id].owner === p.id);
  if (s.phase === 'travel') return t.travel.length > 0;
  if (s.phase === 'company') return !!companiesAt(s).length;
  if (['bank', 'shop', 'magic', 'jail', 'hospital','lottery'].includes(s.phase)) return s.phase === t.kind;
  if (s.phase === 'stay') return !!p.stay;
  if (s.phase === 'bail') return p.jail > 0;
  return true;
}

// The shell also calls validate on imports. Only migrate a validated save when loading it.
export function restoreGame(saved) {
  if (!validate(saved)) return null;
  // Resolving an old auction can touch nested holdings, cash and queued events.
  saved = structuredClone(saved);
  const normalizeLot = (lot) => ({
    ...lot, level: levelOf(lot),
    ...(saved.lease ? { expires: lot.expires ?? saved.day + saved.lease } : {}),
  });
  const game = {
    stock: restock(), districts: {}, cleared: {}, rotation: {},
    ...saved,
    capital: saved.capital ?? 34000,
    vacant: saved.vacant ?? {},
    priceIndex: saved.priceIndex ?? 1,
    log: restoreLog(saved),
    lease: saved.lease ?? 0,
    vehicle: saved.vehicle ?? 'foot',
    roamers: saved.roamers ?? [],
    lottery: saved.lottery ?? newLottery(),
    arcade: saved.arcade ?? null,
    auction: saved.auction?.rest ? saved.auction : saved.auction ? { ...saved.auction, lot: normalizeLot(saved.auction.lot) } : null,
    drive: saved.drive ?? 0,
    driveDice: saved.driveDice ?? (saved.drive ? (saved.players[saved.turn].dice === 3 || saved.drive > 12 ? 3 : 2) : 0),
    players: saved.players.map(({ hand, cards, bomb, ...p }) => {
      const q = { ...cardDefaults, loanDebt: 0, loanDue: 0, stay: false, engineer: 0,
        bombs: bomb ? [Math.min(38, bomb * 13)] : [], tools: {}, ...p, hand: [], ride: Number(p.dice > 1) };
      if (p.shares.length === 6) {
        q.shares = p.shares.concat(Array(6).fill(0));
        q.basis = p.basis.concat(Array(6).fill(0));
      }
      for (const item of hand || cards) {
        const c = aliases[item] || item;
        if (equipment.includes(c)) q.tools[c] = (q.tools[c] || 0) + 1;
        else q.hand.push(c);
      }
      const site = board(saved)[p.pos].kind;
      const key = ['hospital','jail'].includes(site) && q[site] ? site : restrictions.find((k) => q[k]);
      const hotel = p.hotel == null && key === 'sleep' && saved.plots[p.pos]?.type === 'hotel';
      restrict(q, hotel ? 'hotel' : key, q[key] || 0);
      return q;
    }),
    plots: Object.fromEntries(
      Object.entries(saved.plots).map(([id, lot]) => [id, normalizeLot(lot)])
    ),
    market: saved.market.map((m) =>
      m.history ? m : { ...m, history: [m.price] }
    ),
  };
  if (saved.market.length === 6) {
    game.market = openingMarket(saved.seed).map((base, i) => {
      const old = game.market[i];
      if (!old) return base;
      const limit = Math.abs(old.change) === 10 ? Math.sign(old.change) : 0;
      const m = { ...base, ...old, limit, float: Math.max(base.float, held(game, i)), issued: Math.max(base.issued, held(game, i)) };
      if (m.trend && (m.byCard || Math.abs(m.trend) > 1)) m.byCard = true;
      else if (m.trend) { m.news = m.trend; m.trend = 0; }
      return m;
    });
    game.market.forEach((_, i) => elect(game, i));
    if (game.arcade) game.arcade = { game: here(game).game, seed: game.arcade.seed };
  }
  for (const [n, owner] of Object.entries(game.lottery.tickets)) if (game.players[owner].out) delete game.lottery.tickets[n];
  if (game.phase === 'bail') game.phase = 'skip';
  for (const id of Object.keys(game.cleared))
    if (!['chest', 'gift'].includes(board(game)[id].kind)) delete game.cleared[id];
  const seen = new Set();
  for (const p of game.players) if (p.god && !p.out) {
    const pair = pairs.find((group) => group.includes(p.god));
    if (!pair) continue;
    if (seen.has(pair)) { p.god = ''; p.days = 0; }
    else seen.add(pair);
  }
  game.roamers = game.roamers.filter((r) => {
    if (r.kind === '野狗') r.kind = '恶犬';
    const key = r.kind === '恶犬' ? pairs[5] : r.kind;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  for (const [id, god] of Object.entries(game.spirits)) {
    const pair = pairs.find((group) => group.includes(god));
    if (!pair || seen.has(pair)) delete game.spirits[id];
    else seen.add(pair);
  }
  if (!saved.rotation) for (const [i, pair] of pairs.entries()) {
    const god = [...game.players.map((p) => p.god), ...Object.values(game.spirits), ...game.roamers.map((r) => r.kind)]
      .find((g) => pair.includes(g));
    if (god) game.rotation[i] = pair.find((g) => g !== god);
  }
  for (const key of ['previous', 'turnStart']) if (game[key]) game[key] = restoreGame(game[key]);
  if (game.phase === 'shop' && !game.shelf) enterShop(game);
  if (game.phase === 'magic' && (!game.magic || game.magic === '所有人')) game.magic = pickCondition(game);
  if (game.auction) resumeAuction(game);
  return game;
}
