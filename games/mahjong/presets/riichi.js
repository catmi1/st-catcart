/**
 * 日本立直麻将 (Riichi Mahjong) preset.
 *
 * 136 tiles with honours, a 14-tile dead wall (5 dora indicators + 5 ura + 4
 * rinshan), optional red fives tracked as plain JSON placements, riichi
 * declarations with a 1000-point stick, all three furiten variants, real-yaku
 * gate (dora never counts as a yaku) and riichi fu/han payments.
 */

const query = new URL(import.meta.url).search;
const {
  TILE_KINDS,
  TOTAL_TILES,
  createFullDeck,
  shuffleDeck,
  createSeededRng,
  tilesFromCodes,
} = await import(new URL(`../tiles.js${query}`, import.meta.url).href);
const {
  RIICHI_INITIAL_SCORE,
  RIICHI_STICK_VALUE,
  RIICHI_DORA_SLOTS,
  RIICHI_LIVE_WALL_START,
  RIICHI_MIN_YAKU,
  RED_FIVE_TILES,
  normalizeRiichiPresetOptions,
  createRedFives,
  emptyRedMap,
  doraFromIndicator,
  getRiichiDiscardCandidates,
} = await import(new URL(`../core/riichi.js${query}`, import.meta.url).href);
const {
  YAKU_DEFS,
  RIICHI_PATTERN_TABLE,
  scoreRiichiWin,
  canWin: canWinCore,
  canWinShape,
  getRiichiWaits,
  getRiichiStatus,
  getRiichiYakuWaits,
} = await import(new URL(`../core/riichi-scoring.js${query}`, import.meta.url).href);

export { canWinShape, getRiichiWaits, getRiichiStatus, getRiichiYakuWaits };

export const RIICHI_TOTAL_TILES = TOTAL_TILES;
export const RIICHI_DEFAULT_SCORE = RIICHI_INITIAL_SCORE;
export const RIICHI_RED_FIVE_KEYS = RED_FIVE_TILES;
export { RIICHI_PATTERN_TABLE, YAKU_DEFS };

export function normalizeRiichiOptions(value) {
  return normalizeRiichiPresetOptions(value);
}

function normalizeRiichiScoringCtx(ctx = {}) {
  const seat = Number.isInteger(ctx.seat) ? ctx.seat : 0;
  const riichi = ctx.riichi !== undefined ? Boolean(ctx.riichi) : Boolean(ctx.riichiSeats?.[seat]);
  const doubleRiichi = ctx.doubleRiichi !== undefined ? Boolean(ctx.doubleRiichi) : Boolean(ctx.doubleRiichiSeats?.[seat]);
  const ippatsu = ctx.ippatsu !== undefined ? Boolean(ctx.ippatsu) : Boolean(ctx.ippatsuEligible?.[seat]);
  const doraRevealed = ctx.doraRevealed ?? 1;
  const revealedDora = Array.isArray(ctx.doraIndicators)
    ? ctx.doraIndicators
    : (ctx.deadWall?.dora || []).slice(0, Math.max(0, Math.min(RIICHI_DORA_SLOTS, doraRevealed || 0)));
  const revealedUra = Array.isArray(ctx.uraIndicators)
    ? ctx.uraIndicators
    : (riichi || doubleRiichi)
      ? (ctx.deadWall?.ura || []).slice(0, Math.max(0, Math.min(RIICHI_DORA_SLOTS, doraRevealed || 0)))
      : [];
  const enabled = ctx.presetOptions?.redFives !== undefined
    ? Boolean(ctx.presetOptions.redFives)
    : ctx.redFiveEnabled !== false && ctx.redFives?.enabled !== false;
  return { seat, riichi, doubleRiichi, ippatsu, doraRevealed, revealedDora, revealedUra, enabled };
}

/** Shared shape + real-yaku gate so engine/UI/AI always see riichi/doubleRiichi/ippatsu identically to scoreWin. */
export function canWin(handTiles, melds = [], ctx = {}) {
  const norm = normalizeRiichiScoringCtx(ctx);
  return canWinCore(handTiles, melds, {
    ...ctx,
    seat: norm.seat,
    riichi: norm.riichi,
    doubleRiichi: norm.doubleRiichi,
    ippatsu: norm.ippatsu,
    doraIndicators: norm.revealedDora,
    uraIndicators: norm.revealedUra,
    redFiveEnabled: norm.enabled,
    doraRevealed: norm.doraRevealed,
  });
}

/** Riichi scoring wrapper: translates engine/AI context into the pure scorer. */
export function scoreWin({
  handTiles,
  melds = [],
  isSelfDraw = false,
  isGangFlower = false,
  isRobGang = false,
  isSeaBottom = false,
  isLastDiscard = false,
  winTile,
  seat = 0,
  dealer = 0,
  matchProgress = null,
  roundWind = null,
  honba = 0,
  riichiSticks = 0,
  riichi = undefined,
  doubleRiichi = undefined,
  ippatsu = undefined,
  riichiSeats = null,
  doubleRiichiSeats = null,
  ippatsuEligible = null,
  deadWall = null,
  doraRevealed = 1,
  doraIndicators = null,
  uraIndicators = null,
  redFives = null,
  redFiveEnabled = true,
  redCount = null,
  presetOptions = null,
  ...rest
} = {}) {
  const norm = normalizeRiichiScoringCtx({
    seat, riichi, doubleRiichi, ippatsu, riichiSeats, doubleRiichiSeats, ippatsuEligible,
    deadWall, doraRevealed, doraIndicators, uraIndicators, redFives, redFiveEnabled, presetOptions,
  });
  const enabled = norm.enabled;

  let computedRed = redCount;
  if (computedRed === null || computedRed === undefined) {
    computedRed = 0;
    if (enabled) {
      const handZone = redFives?.hands?.[seat];
      const meldZone = redFives?.melds?.[seat];
      const full = [...(handTiles || [])];
      for (const m of melds || []) for (const t of m.tiles) full.push(t);
      const seen = emptyRedMap();
      for (const tile of RED_FIVE_TILES) {
        const max = (handZone?.[tile] || 0) + (meldZone?.[tile] || 0);
        for (const t of full) {
          if (t === tile && seen[tile] < max) {
            seen[tile] += 1;
            computedRed += 1;
          }
        }
      }
    }
  }

  return scoreRiichiWin({
    handTiles,
    melds,
    winTile,
    isSelfDraw,
    isGangFlower,
    isRobGang,
    isSeaBottom,
    isLastDiscard,
    seat,
    dealer,
    matchProgress,
    roundWind,
    honba,
    riichiSticks,
    riichi: norm.riichi,
    doubleRiichi: norm.doubleRiichi,
    ippatsu: norm.ippatsu,
    doraIndicators: norm.revealedDora,
    uraIndicators: norm.revealedUra,
    redCount: computedRed,
    redFiveEnabled: enabled,
    redFives,
    doraRevealed,
  });
}

/** Legal waits for a 13-tile hand (shape only, used by tenpai hints/flow). */
export function getTenpaiWaits(handTiles, melds = []) {
  return getRiichiWaits(handTiles, melds);
}

export const settlement = {
  selfDraw({ winnerSeat, dealer, breakdown }) {
    const transfers = [];
    const scoreDeltas = [0, 0, 0, 0];
    const payments = breakdown?.payments || { bySeat: [0, 0, 0, 0] };
    for (let payer = 0; payer < 4; payer += 1) {
      if (payer === winnerSeat) continue;
      const amount = payments.bySeat?.[payer] || 0;
      if (amount <= 0) continue;
      transfers.push({ from: payer, to: winnerSeat, amount, kind: 'riichi' });
      scoreDeltas[payer] -= amount;
      scoreDeltas[winnerSeat] += amount;
    }
    return { transfers, scoreDeltas };
  },
  discardWin({ loserSeat, dealer, winners, isRobGang = false }) {
    const transfers = [];
    const scoreDeltas = [0, 0, 0, 0];
    for (const w of winners) {
      const amount = w.breakdown?.payments?.total || w.breakdown?.singlePayment || 0;
      if (amount <= 0) continue;
      transfers.push({
        from: loserSeat,
        to: w.seat,
        amount,
        kind: isRobGang ? 'chankan' : 'riichi',
      });
      scoreDeltas[loserSeat] -= amount;
      scoreDeltas[w.seat] += amount;
    }
    return { transfers, scoreDeltas };
  },
};

function guideFormulaTiles(codes) {
  return tilesFromCodes(codes);
}

const TUTORIAL = {
  title: '日本立直麻将 · 小屁胡保命 3 招',
  lead: '日麻和国标/川麻最大的区别：必须有“役”才让胡！宝牌、赤五、里宝只加番，永远不算役。不会做役？先背熟下面 3 招。',
  core: {
    title: '一图看懂：无役不能胡',
    text: '牌型再顺，只要没有真役，胡牌按钮就不会亮。宝牌（表宝/里宝/赤五）只负责加分，不能当役。',
    compare: [
      { label: '起胡门槛', value: '至少 1 个真役', tone: 'warn' },
      { label: '宝牌', value: '只加番 · 不算役', tone: 'warn' },
      { label: '振听', value: '只能自摸 · 不能荣和', tone: 'muted' },
    ],
    tiles: guideFormulaTiles('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 9B 9B'),
  },
  steps: [
    {
      n: '1',
      title: '先记住「必须有役」，宝牌只加分不算役',
      text: '没有立直/断幺/役牌/平和等真役，哪怕听牌也不能点炮或自摸胡。牌桌顶部「指示 → 宝牌」栏已帮你算好真正宝牌（指示牌的下一张），赤五红牌自带 +1 番，但都不算真役。',
      note: '顶栏打开「参谋:开」，无役或振听时会直接提醒你改做哪种役。',
    },
    {
      n: '2',
      title: '新手 3 招保命，任选其一就能稳胡',
      text: '① 门清听牌后点「立直」交 1000 点；② 全打 2~8 做「断幺九」（吃碰了也能胡）；③ 碰出中发白或门风/场风拿「役牌」。',
      note: '新手优先走立直或断幺九，最简单也最不容易无役卡死。',
    },
    {
      n: '3',
      title: '避开三种振听（振听后只能自摸）',
      text: '自己牌河里打过任一张听口＝舍牌振听；能胡却点「过」＝同巡振听；立直后漏胡任意可胡张＝永久振听。',
      note: '振听不是不能胡，而是不能点炮胡/抢杠，只能靠自己摸到自摸胡。',
    },
  ],
  formulas: [
    {
      tag: '① 立直',
      title: '不吃不碰凑听牌，交 1000 点买役',
      formula: '立直 1 番 + 门清自摸 1 番 + 宝牌 = 随便胡',
      body: '门清状态凑到听牌，点「立直」再点要打的牌，交 1000 点供托。之后系统自动摸切，听牌就能胡；立直胡牌还会翻里宝牌。',
      tiles: guideFormulaTiles('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 5B'),
      note: '立直后不能再吃碰明杠，也不能主动换牌。',
    },
    {
      tag: '② 断幺九',
      title: '全打 2~8，吃碰了也能胡',
      formula: '断幺九 1 番，副露不降番',
      body: '把 1、9、字牌全部打掉，只留 2~8 的数牌。断幺九是少数副露也不掉番的役，新手最容易做。',
      tiles: guideFormulaTiles('2W 3W 4W 5W 6W 7W 3T 4T 5T 6T 7T 8T 2B 2B'),
      note: '赤五也算 5，仍然可以保留。',
    },
    {
      tag: '③ 役牌',
      title: '碰中/发/白、门风或场风',
      formula: '役牌 1 番（每组），碰出即锁定',
      body: '中、发、白任意一组刻子，或自己的门风/当前场风一组刻子，立刻有役；其余牌按标准胡牌形（3 组顺子/刻子 + 1 对将）凑齐就能胡。',
      tiles: guideFormulaTiles('中 中 中 2W 3W 4W 5W 6W 7W 3T 4T 5T 8B 8B'),
      note: '门风/场风会随座位和局数变化，中发白永远有效。',
    },
  ],
  pitfalls: [
    { n: '①', text: '宝牌≠役：手里 4 张宝牌也可能无役不能胡，先确认有没有立直/断幺/役牌/平和。' },
    { n: '②', text: '舍牌振听：自己牌河里出现过的听口，哪怕被别家吃碰走，也算振听；振听只能自摸。' },
    { n: '③', text: '同巡振听：能胡却点“过”后，同巡不能再荣和；立直振听：立直后错过任何可胡牌，本局永久振听。' },
  ],
};

function shuffleRiichiDeckWithRed(seed, redEnabled = true) {
  const base = createFullDeck();
  const cards = base.map((tile, idx) => ({
    tile,
    red: Boolean(redEnabled) && RED_FIVE_TILES.includes(tile) && idx % 4 === 0,
  }));
  const rng = createSeededRng(seed);
  for (let i = cards.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = cards[i];
    cards[i] = cards[j];
    cards[j] = tmp;
  }
  return cards;
}

export const preset = {
  id: 'riichi',
  name: '日本麻将',
  shortName: '日麻',
  icon: '🌸',
  subtitle: '136张 · 立直/振听 · 宝牌/赤五 · 番符算分',
  initialScore: RIICHI_INITIAL_SCORE,
  scoreCap: 8000,
  deck: {
    totalTiles: TOTAL_TILES,
    tileKinds: TILE_KINDS,
    hasFlowers: false,
    withFlowers: false,
    withHonors: true,
    createDeck: () => createFullDeck(),
    shuffle: (seed) => shuffleDeck(seed),
    shuffleWithRed: (seed, redEnabled = true) => shuffleRiichiDeckWithRed(seed, redEnabled),
  },
  claims: { chi: true, pong: true, mingGang: true, robGang: true },
  claimActions: { chi: true, pong: true, ming_gang: true, rob_gang: true },
  actions: [
    { type: 'DISCARD', label: '出牌', phase: 'playing' },
    { type: 'RIICHI_DECLARE', label: '立直', phase: 'playing' },
    { type: 'SELF_HU', label: '自摸胡', phase: 'playing' },
    { type: 'AN_GANG', label: '暗杠', phase: 'playing' },
    { type: 'BU_GANG', label: '补杠', phase: 'playing' },
    { type: 'REACT', label: '响应', phase: 'awaiting_reaction' },
    { type: 'START_NEXT_ROUND', label: '下一局', phase: 'round_over' },
    { type: 'RESET_MATCH', label: '重置战绩', phase: 'round_over' },
  ],
  canWin,
  canWinShape,
  getTenpaiWaits,
  getRiichiStatus,
  getRiichiDiscardCandidates,
  scoring: {
    scoreWin,
    scoreCap: 8000,
    minFan: RIICHI_MIN_YAKU,
    basePoint: 1,
    patternTable: RIICHI_PATTERN_TABLE,
    getTenpaiWaits,
    getRiichiStatus,
    getRiichiYakuWaits,
    settlement,
    doraFromIndicator,
  },
  settlement,
  aiPolicy: {
    defaultBudgetMs: 20,
    hardCeilingMs: 20,
    topCandidates: 4,
    fanAware: true,
    preserveMenQing: true,
    riichiAware: true,
    riichiSafetyWeight: 2.4,
    targetPatterns: ['riichi', 'pinfu', 'tanyao', 'yakuhai', 'iipeikou', 'honitsu'],
  },
  guide: {
    title: '日本麻将 · 役种与番符速查',
    formula: '基本点 = 符 × 2^(2+番)；满贯2000 / 跳满3000 / 倍满4000 / 三倍满6000 / 役满8000（庄家加半，百点进位）',
    multipliers: [
      '1 番起胡：必须至少有 1 个真役；宝牌/赤宝/里宝只加番',
      '立直：门清听牌交 1000 点供托，胡牌收走全部供托',
      '本场：荣和 +300，自摸每家 +100；荒牌流局 3000 点不听罚符',
      '赤五：5W/5T/5B 各 1 枚，每枚 +1 番',
    ],
    extras: [
      '宝牌指示牌 5 张，开杠多翻 1 张；立直胡牌翻等量里宝牌',
      '平和自摸 20 符、平和荣和 30 符；七对子固定 25 符',
      '振听分三种：舍牌振听 / 同巡振听 / 立直振听，振听只能自摸',
      '一炮多响：放炮者付每家；供托由逆时针距放炮者最近的一家独得',
    ],
    patterns: RIICHI_PATTERN_TABLE.map((p) => ({
      id: p.id,
      name: p.name,
      base: p.base,
      description: p.description,
      yakuman: p.yakuman,
    })),
    extraPatterns: [],
    tutorial: TUTORIAL,
  },
};

// Tiles for tutorial formulas must be plain 0..33 ids; helper kept exported for UI tests.
export { TUTORIAL as RIICHI_TUTORIAL };

export default preset;
export const riichiPreset = preset;