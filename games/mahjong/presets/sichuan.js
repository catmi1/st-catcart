/**
 * 四川麻将 (Sichuan Mahjong) preset — 血战到底 / 血流成河.
 *
 * Rules implemented here:
 *  - 108 tiles: 万/条/筒 only (0..26), four copies each, no honors/flowers.
 *  - No chi. Pong / ming-gang / bu-gang / rob-gang are allowed.
 *  - Opening dingque (定缺) is mandatory; a player may only discard their
 *    missing suit until it is gone, and may never win/pong/gang a tile of it.
 *  - Fan scoring: 1 << min(5, totalFan), capped at 32 points.
 *  - Immediate gang payments (“刮风下雨”) are paid by the engine, but the
 *    payout shape is described here via `windRain`.
 *
 * The engine owns turn flow and mid-round continuation; this module is purely
 * data + pure functions so it remains easy to test.
 */

const query = new URL(import.meta.url).search;

const {
  tileSuit,
  tileRank,
  isNumberTile,
  countsFromTiles,
  createFullDeck,
  shuffleDeck,
  sortTiles,
  tilesFromCodes,
} = await import(new URL(`../tiles.js${query}`, import.meta.url).href);
const {
  checkSevenPairs,
  decomposeStandardWin,
} = await import(new URL(`../core/shanten.js${query}`, import.meta.url).href);

export const SICHUAN_TOTAL_TILES = 108;
export const SICHUAN_SCORE_CAP = 32;
export const SICHUAN_BASE_FAN_CAP = 5;
export const SICHUAN_INITIAL_SCORE = 100;
export const SICHUAN_VARIANTS = ['xuezhan', 'xuezhou'];
export const DEFAULT_SICHUAN_VARIANT = 'xuezhan';
export const SICHUAN_VARIANT_LABELS = {
  xuezhan: '血战到底',
  xuezhou: '血流成河',
};

export const SICHUAN_PATTERN_TABLE = [
  { id: 'pinghu', name: '平胡', base: 0, description: '普通四副一将，底分 1 分' },
  { id: 'pengpenghu', name: '碰碰胡', base: 1, description: '四组刻子/杠 + 一对将' },
  { id: 'qingyise', name: '清一色', base: 2, description: '全部为同一门数牌（万/条/筒）' },
  { id: 'qidui', name: '七对', base: 2, description: '门清七个对子' },
  { id: 'longqidui', name: '龙七对', base: 3, description: '七对中含 1 组四张相同（七对 + 1 根）' },
  { id: 'quandaiyao', name: '全带幺', base: 2, description: '每组牌与将牌都带 1 或 9' },
  { id: 'qingdui', name: '清对', base: 3, description: '清一色 + 碰碰胡' },
  { id: 'jiangdui', name: '将对', base: 3, description: '全部由 2/5/8 组成的碰碰胡' },
  { id: 'qingqidui', name: '清七对', base: 4, description: '同一门七对（可叠加根）' },
  { id: 'jingoudiao', name: '金钩钓', base: 2, description: '四副露，单钓将牌' },
  { id: 'shibaluohan', name: '十八罗汉', base: 4, description: '四副杠（暗杠/明杠/补杠）' },
];

export const SICHUAN_EXTRA_TABLE = [
  { id: 'gen', name: '根', fan: 1, description: '手牌/副露中每 4 张相同牌 +1 番，可多次叠加' },
  { id: 'zimo', name: '自摸', fan: 1, description: '自己摸到和牌张 +1 番' },
  { id: 'gangshangkaihua', name: '杠上开花', fan: 1, description: '杠后补牌自摸 +1 番' },
  { id: 'gangshangpao', name: '杠上炮', fan: 1, description: '杠后打出的牌被别家胡 +1 番' },
  { id: 'qiangganghu', name: '抢杠胡', fan: 1, description: '抢别家补杠的牌胡 +1 番' },
  { id: 'haidilaoyue', name: '海底捞月', fan: 1, description: '摸到牌墙最后一张和牌 +1 番（最后弃牌和牌按海底炮）' },
];

const PATTERN_BY_ID = new Map(SICHUAN_PATTERN_TABLE.map((p) => [p.id, p]));

export function normalizeSichuanVariant(value) {
  const raw = typeof value === 'string' ? value : value?.variant;
  return raw === 'xuezhou' ? 'xuezhou' : DEFAULT_SICHUAN_VARIANT;
}

export function normalizeSichuanPresetOptions(value) {
  return { variant: normalizeSichuanVariant(value) };
}

export function hasDingqueTile(handTiles, dingqueSuit) {
  if (!Number.isInteger(dingqueSuit) || dingqueSuit < 0 || dingqueSuit > 2) return false;
  return (handTiles || []).some((id) => isNumberTile(id) && tileSuit(id) === dingqueSuit);
}

function allTilesOf(handTiles, melds) {
  const all = Array.isArray(handTiles) ? handTiles.slice() : [];
  for (const m of melds || []) for (const t of m.tiles || []) all.push(t);
  return all;
}

function patternEntry(id, count = 1) {
  const p = PATTERN_BY_ID.get(id);
  return { id: p.id, name: p.name, base: p.base, count, points: p.base * count };
}

function makeBreakdown({ patterns, extras, totalFan, isSelfDraw, isGangFlower, isRobGang, winTile, isMenQing }) {
  const baseTotal = patterns.reduce((sum, p) => sum + p.points, 0);
  const extraTotal = extras.reduce((sum, e) => sum + e.points, 0);
  const fan = Math.max(0, Math.min(SICHUAN_BASE_FAN_CAP, baseTotal + extraTotal));
  const singlePayment = Math.min(SICHUAN_SCORE_CAP, 1 << fan);
  const rawTotal = totalFan ?? (baseTotal + extraTotal);
  return {
    presetId: 'sichuan',
    patterns,
    extras,
    baseTotal,
    extraTotal,
    subtotal: rawTotal,
    totalFan: fan,
    rawFan: rawTotal,
    fan,
    cappedFan: fan,
    multiplier: 1,
    dealerBonus: 0,
    singlePayment,
    scoreCap: SICHUAN_SCORE_CAP,
    meetsMinFan: true,
    eligible: true,
    isEligible: true,
    isMenQing: Boolean(isMenQing),
    isSelfDraw: Boolean(isSelfDraw),
    isGangFlower: Boolean(isGangFlower),
    isRobGang: Boolean(isRobGang),
    winTile,
  };
}

function isAllPungsSets(sets) {
  return sets.length > 0 && sets.every((s) => s.type !== 'chi');
}

function setHasTerminal(set) {
  if (set.type === 'chi') {
    const ranks = set.tiles.map(tileRank);
    return ranks.includes(1) || ranks.includes(9);
  }
  const r = tileRank(set.tiles[0]);
  return r === 1 || r === 9;
}

function allPungsAre258(sets, pair) {
  if (!sets.every((s) => s.type !== 'chi')) return false;
  const ok = (id) => isNumberTile(id) && [2, 5, 8].includes(tileRank(id));
  if (!ok(pair)) return false;
  return sets.every((s) => ok(s.tiles[0]));
}

function standardCandidates(handTiles, melds) {
  const openCount = melds.length;
  const counts = countsFromTiles(handTiles);
  const decomps = decomposeStandardWin(counts, 4 - openCount);
  const openSets = melds.map((m) => ({
    type: m.type === 'chi' ? 'chi' : 'pong',
    tiles: m.tiles.slice(),
  }));
  return decomps.map((d) => {
    const sets = [...openSets, ...d.sets];
    return { kind: 'standard', pair: d.pair, sets };
  });
}

/**
 * Core shape + dingque gate. `ctx.dingqueSuit` is mandatory at the table; when
 * omitted (pure unit tests / guide examples) the dingque gate is skipped.
 */
export function canWin(handTiles, melds = [], ctx = {}) {
  const hand = Array.isArray(handTiles) ? handTiles : [];
  const openMelds = Array.isArray(melds) ? melds : [];
  if (hand.length + openMelds.length * 3 !== 14) return false;
  if (ctx.dingqueSuit !== undefined && ctx.dingqueSuit !== null) {
    if (hasDingqueTile(hand, ctx.dingqueSuit)) return false;
  }
  const counts = countsFromTiles(hand);
  for (let id = 0; id < 34; id += 1) if (counts[id] > 4) return false;
  if (melds.length === 0 && checkSevenPairs(counts, 0).isSevenPairs) return true;
  return decomposeStandardWin(counts, 4 - openMelds.length).length > 0;
}

function scoreSevenPairs(handTiles, ctx) {
  const counts = countsFromTiles(handTiles);
  const sp = checkSevenPairs(counts, 0);
  if (!sp.isSevenPairs) return null;
  const all = handTiles.slice();
  const suits = new Set(all.map(tileSuit));
  const pure = suits.size === 1;
  const roots = [];
  for (let id = 0; id < 27; id += 1) if (counts[id] === 4) roots.push(id);
  const patterns = [];
  let rootExtra = roots.length;
  if (pure) {
    patterns.push(patternEntry('qingqidui'));
  } else if (roots.length >= 1) {
    patterns.push(patternEntry('longqidui'));
    rootExtra = roots.length - 1;
  } else {
    patterns.push(patternEntry('qidui'));
  }
  return { patterns, rootExtra, roots, isSelfDraw: ctx.isSelfDraw };
}

function scoreStandard(candidate, handTiles, melds, ctx) {
  const all = allTilesOf(handTiles, melds);
  const suits = new Set(all.map(tileSuit));
  const pure = suits.size === 1;
  const allPungs = isAllPungsSets(candidate.sets);
  const jiang = allPungs && allPungsAre258(candidate.sets, candidate.pair);
  const allTerminal = [...candidate.sets, { type: 'pong', tiles: [candidate.pair, candidate.pair, candidate.pair] }]
    .every(setHasTerminal);
  const exposedCount = melds.filter((m) => m.type !== 'an_gang').length;
  const kongs = melds.filter((m) => m.type === 'an_gang' || m.type === 'ming_gang' || m.type === 'bu_gang').length;
  const patterns = [];

  if (jiang) {
    patterns.push(patternEntry('jiangdui'));
  } else if (allPungs && pure) {
    patterns.push(patternEntry('qingdui'));
  } else {
    if (allPungs) patterns.push(patternEntry('pengpenghu'));
    if (pure) patterns.push(patternEntry('qingyise'));
  }
  if (allTerminal) patterns.push(patternEntry('quandaiyao'));
  if (exposedCount === 4) patterns.push(patternEntry('jingoudiao'));
  if (kongs === 4) patterns.push(patternEntry('shibaluohan'));
  if (patterns.length === 0) patterns.push(patternEntry('pinghu'));

  const counts = countsFromTiles(all);
  const roots = [];
  for (let id = 0; id < 27; id += 1) if (counts[id] === 4) roots.push(id);
  return { patterns, rootExtra: roots.length, roots, isSelfDraw: ctx.isSelfDraw };
}

function addGenExtras(extras, n) {
  if (n <= 0) return;
  extras.push({ id: 'gen', name: `根×${n}`, points: n });
}

/**
 * Full 川麻 scoring. Returns null when the hand is not a legal winning shape or
 * when the dingque tile is still in hand.
 */
export function scoreWin({
  handTiles,
  melds = [],
  isSelfDraw = false,
  isGangFlower = false,
  isRobGang = false,
  isSeaBottom = false,
  isLastDiscard = false,
  isLastDraw = false,
  isGangDiscard = false,
  winTile,
  dingqueSuit = null,
  seat = 0,
  ...rest
} = {}) {
  const openMelds = Array.isArray(melds) ? melds : [];
  if (!canWin(handTiles, openMelds, { dingqueSuit })) return null;
  const all = allTilesOf(handTiles, openMelds);
  const candidates = [];
  const sp = scoreSevenPairs(handTiles, { isSelfDraw });
  if (sp) candidates.push(sp);
  for (const c of standardCandidates(handTiles, openMelds)) {
    candidates.push(scoreStandard(c, handTiles, melds, { isSelfDraw }));
  }
  if (candidates.length === 0) return null;

  let best = null;
  for (const cand of candidates) {
    const extras = [];
    addGenExtras(extras, cand.rootExtra);
    if (isSelfDraw) extras.push({ id: 'zimo', name: '自摸', points: 1 });
    if (isGangFlower) extras.push({ id: 'gangshangkaihua', name: '杠上开花', points: 1 });
    if (isRobGang) extras.push({ id: 'qiangganghu', name: '抢杠胡', points: 1 });
    if (isGangDiscard) extras.push({ id: 'gangshangpao', name: '杠上炮', points: 1 });
    if (isSeaBottom || isLastDraw) {
      extras.push({ id: 'haidilaoyue', name: '海底捞月', points: 1 });
    } else if (isLastDiscard) {
      extras.push({ id: 'haidilaoyue', name: '海底捞月', points: 1 });
    }
    const raw = cand.patterns.reduce((n, p) => n + p.points, 0)
      + extras.reduce((n, e) => n + e.points, 0);
    const fan = Math.min(SICHUAN_BASE_FAN_CAP, raw);
    const scored = { ...cand, extras, rawFan: raw, fan };
    if (
      !best ||
      scored.fan > best.fan ||
      (scored.fan === best.fan && scored.patterns.length > best.patterns.length)
    ) {
      best = scored;
    }
  }

  const isMenQing = openMelds.every((m) => m.type === 'an_gang');
  const breakdown = makeBreakdown({
    patterns: best.patterns,
    extras: best.extras,
    totalFan: best.rawFan,
    isSelfDraw,
    isGangFlower,
    isRobGang,
    winTile: winTile !== undefined ? winTile : handTiles[handTiles.length - 1],
    isMenQing,
  });
  breakdown.roots = best.roots.slice();
  breakdown.rootCount = best.roots.length;
  breakdown.dingqueSuit = dingqueSuit;
  breakdown.seat = seat;
  breakdown.isGangDiscard = Boolean(isGangDiscard);
  breakdown.rawFan = best.rawFan;
  breakdown.fan = Math.min(SICHUAN_BASE_FAN_CAP, best.rawFan);
  breakdown.totalFan = breakdown.fan;
  return breakdown;
}

/** Legal tenpai waits, excluding the player's own dingque suit. */
export function getTenpaiWaitsSichuan(handTiles, melds = [], ctx = {}) {
  if (handTiles.length + melds.length * 3 !== 13) return [];
  const owned = countsFromTiles(handTiles);
  for (const m of melds) for (const t of m.tiles) owned[t] += 1;
  const waits = [];
  const dingqueSuit = ctx.dingqueSuit;
  for (let id = 0; id < 27; id += 1) {
    if (owned[id] >= 4) continue;
    if (Number.isInteger(dingqueSuit) && tileSuit(id) === dingqueSuit) continue;
    const trial = sortTiles([...handTiles, id]);
    if (canWin(trial, melds, { dingqueSuit })) waits.push(id);
  }
  return waits;
}

/** Max 查叫 payment for a tenpai hand (0 when not ready). */
export function getMaxWaitPayment(handTiles, melds = [], ctx = {}) {
  const waits = getTenpaiWaitsSichuan(handTiles, melds, ctx);
  let max = 0;
  let bestFan = 0;
  for (const id of waits) {
    const trial = sortTiles([...handTiles, id]);
    const discardBd = scoreWin({
      ...ctx,
      handTiles: trial,
      melds,
      winTile: id,
      isSelfDraw: false,
      dingqueSuit: ctx.dingqueSuit,
    });
    if (discardBd && discardBd.singlePayment > max) {
      max = discardBd.singlePayment;
      bestFan = discardBd.fan;
    }
  }
  return { waits, maxPayment: max, maxFan: bestFan };
}

export const settlement = {
  selfDraw({ winnerSeat, breakdown, payers = null }) {
    const transfers = [];
    const scoreDeltas = [0, 0, 0, 0];
    const amount = breakdown.singlePayment;
    const payerSeats = Array.isArray(payers)
      ? payers.filter((s) => Number.isInteger(s) && s >= 0 && s < 4 && s !== winnerSeat)
      : [0, 1, 2, 3].filter((s) => s !== winnerSeat);
    for (const payer of payerSeats) {
      transfers.push({ from: payer, to: winnerSeat, amount });
      scoreDeltas[payer] -= amount;
      scoreDeltas[winnerSeat] += amount;
    }
    return { transfers, scoreDeltas };
  },
  discardWin({ loserSeat, winners }) {
    const transfers = [];
    const scoreDeltas = [0, 0, 0, 0];
    for (const w of winners) {
      const amount = w.breakdown.singlePayment;
      transfers.push({ from: loserSeat, to: w.seat, amount });
      scoreDeltas[loserSeat] -= amount;
      scoreDeltas[w.seat] += amount;
    }
    return { transfers, scoreDeltas };
  },
};

/** 刮风下雨: direct-gang 2 / add-gang 1 / concealed-gang 2, per eligible payer. */
export const windRain = {
  ming_gang: 2,
  bu_gang: 1,
  an_gang: 2,
  label: { ming_gang: '直杠', bu_gang: '补杠', an_gang: '暗杠（下雨）' },
};

function guidePatterns() {
  return SICHUAN_PATTERN_TABLE.map((p) => ({
    id: p.id,
    name: p.name,
    base: p.base,
    description: p.description,
  }));
}

export const preset = {
  id: 'sichuan',
  name: '四川麻将',
  shortName: '四川',
  icon: '🌶️',
  subtitle: '108张无字 · 定缺 · 血战到底/血流成河 · 5番封顶',
  initialScore: SICHUAN_INITIAL_SCORE,
  scoreCap: SICHUAN_SCORE_CAP,
  deck: {
    totalTiles: SICHUAN_TOTAL_TILES,
    tileKinds: 27,
    hasFlowers: false,
    withFlowers: false,
    withHonors: false,
    createDeck: () => createFullDeck({ withFlowers: false, withHonors: false }),
    shuffle: (seed) => shuffleDeck(seed, { withFlowers: false, withHonors: false }),
  },
  // Both names are exposed: `claims` is the Batch 3 documentation shape while
  // `claimActions` is the engine's historical capability table.
  claims: {
    chi: false,
    pong: true,
    mingGang: true,
    robGang: true,
  },
  claimActions: { chi: false, pong: true, ming_gang: true, rob_gang: true },
  actions: [
    { type: 'SELECT_DINGQUE', label: '定缺', phase: 'awaiting_dingque' },
    { type: 'DISCARD', label: '出牌', phase: 'playing' },
    { type: 'SELF_HU', label: '自摸胡', phase: 'playing' },
    { type: 'AN_GANG', label: '暗杠', phase: 'playing' },
    { type: 'BU_GANG', label: '补杠', phase: 'playing' },
    { type: 'REACT', label: '响应', phase: 'awaiting_reaction' },
    { type: 'START_NEXT_ROUND', label: '下一局', phase: 'round_over' },
    { type: 'RESET_MATCH', label: '重置战绩', phase: 'round_over' },
  ],
  canWin,
  scoring: {
    scoreWin,
    scoreCap: SICHUAN_SCORE_CAP,
    minFan: 0,
    basePoint: 1,
    patternTable: SICHUAN_PATTERN_TABLE,
    extraTable: SICHUAN_EXTRA_TABLE,
    getTenpaiWaits: getTenpaiWaitsSichuan,
    getMaxWaitPayment,
    settlement,
  },
  settlement,
  windRain,
  aiPolicy: {
    defaultBudgetMs: 20,
    hardCeilingMs: 20,
    topCandidates: 4,
    fanAware: true,
    preserveMenQing: false,
    missingSuitBonus: true,
    dingqueAware: true,
    targetPatterns: ['qingyise', 'pengpenghu', 'qingdui', 'qidui', 'longqidui', 'jingoudiao'],
  },
  guide: {
    title: '四川麻将 · 番型速查',
    formula: '单家应付 = min(32, 2^min(5, 总番))：0番1分、1番2分、2番4分、3番8分、4番16分、5番及以上32分',
    multipliers: [
      '5 番封顶：单家最多付 32 分',
      '定缺必须先打完：缺门未清不能胡/碰/杠，只能打缺门',
      '血战到底：胡牌即退出，打到只剩 1 家或牌墙摸尽',
      '血流成河：胡牌后继续摸打，可多次胡牌',
    ],
    extras: [
      '刮风下雨即时结算：直杠点杠者付2；补杠其余未退家各付1；暗杠其余未退家各付2',
      '根：每 4 张相同牌 +1 番，可多次叠加',
      '自摸/杠上开花/杠上炮/抢杠胡/海底捞月 各 +1 番',
      '流局查花猪：花猪向每位非花猪赔 16 分；再查叫，未听牌者赔听牌者最大番分',
    ],
    patterns: guidePatterns(),
    extraPatterns: SICHUAN_EXTRA_TABLE.map((p) => ({
      id: p.id,
      name: p.name,
      base: p.fan,
      description: p.description,
    })),
    tutorial: {
      title: '四川麻将 · 3 步入门',
      lead: '先定缺，再打缺，最后做清一色/碰碰胡/带根；血战到底一胡就退出，血流成河胡了还能再胡。',
      core: {
        title: '一图流：108 张无字牌',
        text: '四川只用万/条/筒共 108 张，没有字牌和花牌；开局必须先定缺一门，缺门没打完之前只能打缺门，也不能胡/碰/杠。',
        compare: [
          { label: '牌数', value: '108 张（无字无花）', tone: 'muted' },
          { label: '吃牌', value: '禁止吃，只可碰/杠', tone: 'warn' },
          { label: '封顶', value: '5 番 = 32 分', tone: 'good' },
        ],
      },
      steps: [
        { n: '1', title: '开局定缺：先选最少的一门打光', text: '发完牌必须从万/条/筒里选 1 门不要（系统标 ★ 推荐最少的一门）。缺门牌没打干净前只能打缺门，不能碰、杠或胡。', note: '手里只要清完缺门，就立刻解除限制！' },
        { n: '2', title: '只能碰/杠（不能吃），攒根冲高番', text: '四川麻将没有吃牌，只靠摸、碰、杠组牌。每凑齐 4 张相同的牌就是 1 个「根」（+1 番，暗抱手里或开杠都算）。', note: '血战到底一胡就退出等别人打完；血流成河胡完还能继续摸打连胡！' },
        { n: '3', title: '刮风下雨即时收分，流局查花猪/查叫', text: '总番 5 番封顶：0番1分、1番2分、2番4分、3番8分、4番16分、5番32分。开杠当场收杠分，摸空牌墙还没打完缺门要按「花猪」赔 16 分！', note: '开顶栏「参谋:开」可实时提示定缺、出牌和碰杠时机。' },
      ],
      formulas: [
        {
          tag: '① 清一色',
          title: '同一门做到底',
          formula: '清一色 2 番 + 自摸 1 番 = 8 分/家',
          body: '三门只留一门，先打光另外两门；清一色可与碰碰胡组成清对（3 番）。',
          tiles: tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2W 3W 4W 5W 5W'),
          note: '清一色 + 碰碰胡 = 清对 3 番；再带一根就是 4 番。',
        },
        {
          tag: '② 带根对对胡',
          title: '碰碰胡 + 根',
          formula: '碰碰胡 1 番 + 根 1 番 + 自摸 1 番 = 8 分/家',
          body: '四组刻子/杠加一对将（仅留两门，已清缺门）；四张相同牌成杠或留在手里都算根。',
          tiles: tilesFromCodes('1W 1W 1W 1W 3T 3T 3T 5W 5W 5W 8T 8T 8T 9T 9T'),
          note: '上例仅万、条两门（缺筒），1 万四张作根；实际开杠时根仍照算，杠分另计。',
        },
        {
          tag: '③ 金钩钓',
          title: '四副露单钓',
          formula: '金钩钓 2 番 + 碰碰胡 1 番 + 自摸 1 番 = 16 分/家',
          body: '四组副露全部亮出（仅留两门），手里只剩一张将牌单钓；四碰必带碰碰胡，叠加起来分很高。',
          tiles: tilesFromCodes('1W 1W 1W 3T 3T 3T 5W 5W 5W 7T 7T 7T 9T 9T'),
          note: '金钩钓 2 番 + 碰碰胡 1 番，带根或自摸还能继续翻倍（5 番 32 分封顶）。',
        },
      ],
      pitfalls: [
        { n: '①', text: '缺门没打完前不能胡、碰、杠；点非缺门手牌会被拦下，先打缺门。' },
        { n: '②', text: '血战到底胡了立刻退出，别再用已胡家的牌算番；血流成河胡后还要继续摸打，可二次胡。' },
        { n: '③', text: '流局花猪赔 16 分且不参与查叫；听牌才有查叫收分，别为了贪杠把听口拆了。' },
      ],
    },
  },
};

export default preset;
export const sichuanPreset = preset;
