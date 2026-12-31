const query = new URL(import.meta.url).search;
const v = await import(new URL(`../../../vendor/valibot.mjs${query}`, import.meta.url).href);
const { maps, board, here, isProperty, shops } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { deck, spirits } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { historyLimit, levelOf } = await import(new URL(`./economy.js${query}`, import.meta.url).href);
const integer = (low, high = Number.MAX_SAFE_INTEGER) =>
  v.pipe(v.number(), v.integer(), v.minValue(low), v.maxValue(high));
const nat = integer(0),
  flag = v.boolean(),
  seat = integer(0, 3);
const six = (schema) => v.pipe(v.array(schema), v.length(6));
const byTile = (schema) => v.record(v.pipe(v.string(), v.regex(/^(0|[1-9]\d{0,2})$/)), schema);
const player = v.strictObject({
  id: seat,
  role: seat,
  pos: nat,
  prev: integer(-1),
  reverse: flag,
  cash: nat,
  bank: nat,
  points: nat,
  out: flag,
  shares: six(nat),
  basis: six(nat),
  hand: v.pipe(v.array(v.picklist(deck)), v.maxLength(8)),
  dice: integer(1, 3),
  ride: seat,
  control: integer(0, 6),
  slow: seat,
  free: flag,
  god: v.picklist(['', ...spirits]),
  days: integer(0, 7),
  hospital: seat,
  jail: seat,
  sleep: seat,
  bomb: seat,
});
const price = integer(10, 100000);
const quote = v.pipe(
  v.strictObject({
    price,
    change: integer(-10, 10),
    trend: integer(-3, 3),
    byCard: v.optional(flag),
    history: v.optional(v.pipe(v.array(price), v.minLength(1), v.maxLength(historyLimit))),
  }),
  v.check((m) => !m.history || m.history.at(-1) === m.price)
);
const schema = v.strictObject({
  v: v.literal(1),
  map: v.picklist(Object.keys(maps)),
  mode: v.picklist(['time', 'goal', 'knockout']),
  limit: v.picklist([30, 60, 90, 180]),
  target: v.picklist([150000, 300000]),
  players: v.pipe(v.array(player), v.minLength(2), v.maxLength(4)),
  day: integer(1),
  turn: seat,
  left: integer(0, 18),
  used: flag,
  seed: integer(0, 4294967295),
  peak: nat,
  winner: integer(-1, 3),
  phase: v.picklist([
    'ready',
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
  market: six(quote),
  plots: byTile(
    v.strictObject({
      owner: seat,
      level: v.optional(integer(0, 5)),
      loan: nat,
      closed: seat,
      type: v.picklist(['land', ...shops]),
    })
  ),
  spirits: byTile(v.picklist(spirits)),
  traps: byTile(v.picklist(['地雷', '路障'])),
  log: v.pipe(
    v.array(v.pipe(v.string(), v.maxLength(140), v.regex(/^[^<>&]*$/))),
    v.minLength(1),
    v.maxLength(30)
  ),
});
export function validate(s) {
  if (!v.safeParse(schema, s, { abortEarly: true }).success) return false;
  const tiles = board(s),
    p = s.players[s.turn];
  if (
    !p ||
    s.players.some(
      (q, i) =>
        q.id !== i ||
        !tiles[q.pos] ||
        (q.prev !== -1 && !tiles[q.pos].links.includes(q.prev)) ||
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
  if (
    !Object.entries(s.plots).every(
      ([i, l]) =>
        s.players[l.owner] &&
        !s.players[l.owner].out &&
        isProperty(tiles[i]) &&
        (tiles[i].kind === 'land' ? l.type === 'land' && l.level !== undefined : shops.includes(l.type))
    )
  )
    return false;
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
  if (['bank', 'shop', 'magic', 'jail', 'hospital'].includes(s.phase)) return s.phase === t.kind;
  if (s.phase === 'bail') return p.jail > 0;
  return true;
}

// The shell also calls validate on imports. Only migrate a validated save when loading it.
export function restoreGame(saved) {
  if (!validate(saved)) return null;
  return {
    ...saved,
    plots: Object.fromEntries(
      Object.entries(saved.plots).map(([id, lot]) => [id, { ...lot, level: levelOf(lot) }])
    ),
    market: saved.market.map((m) =>
      m.history ? m : { ...m, history: [m.price], byCard: Math.abs(m.trend) > 1 }
    ),
  };
}
