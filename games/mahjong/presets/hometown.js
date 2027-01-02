/**
 * 大众麻将 (Hometown Mahjong) — the first fully playable preset.
 *
 * This file owns the complete hometown rule set: deck, legal actions, the
 * table-driven scoring engine (RULES.md §4), AI policy, and the rule guide.
 * rules.js is now a compatibility facade that re-exports these names.
 *
 * Hot-reload: propagate the app's cache-busting query string to every import.
 */

const query = new URL(import.meta.url).search;

const {
  TILE_KINDS,
  TOTAL_TILES,
  SUIT_WAN,
  SUIT_TIAO,
  SUIT_TONG,
  DRAGON_TILES,
  tileSuit,
  tileRank,
  isNumberTile,
  isHonorTile,
  countsFromTiles,
  tilesFromCodes,
  createFullDeck,
  shuffleDeck,
} = await import(new URL(`../tiles.js${query}`, import.meta.url).href);
const {
  isThirteenOrphans,
  checkSevenPairs,
  decomposeStandardWin,
  canWin,
} = await import(new URL(`../core/shanten.js${query}`, import.meta.url).href);

export const SCORE_CAP = 64;

/**
 * Table-driven base pattern definitions matching RULES.md §4.1 verbatim.
 */
export const PATTERN_TABLE = [
  {
    id: 'thirteen_orphans',
    name: '十三幺',
    base: 16,
    supersedes: [
      'ping_hu',
      'seven_pairs',
      'luxury_seven_pairs',
      'mixed_one_suit',
      'pure_one_suit',
      'all_pungs',
      'pure_straight',
      'small_three_dragons',
      'big_three_dragons',
      'all_melded',
    ],
  },
  {
    id: 'big_three_dragons',
    name: '大三元',
    base: 12,
    supersedes: ['small_three_dragons', 'ping_hu'],
  },
  {
    id: 'pure_one_suit',
    name: '清一色',
    base: 8,
    supersedes: ['mixed_one_suit', 'ping_hu'],
  },
  {
    id: 'luxury_seven_pairs',
    name: '豪华七对',
    base: 8,
    supersedes: ['seven_pairs', 'ping_hu'],
  },
  {
    id: 'small_three_dragons',
    name: '小三元',
    base: 6,
    supersedes: ['ping_hu'],
  },
  {
    id: 'all_pungs',
    name: '碰碰胡',
    base: 4,
    supersedes: ['ping_hu'],
  },
  {
    id: 'seven_pairs',
    name: '七对',
    base: 4,
    supersedes: ['ping_hu'],
  },
  {
    id: 'mixed_one_suit',
    name: '混一色',
    base: 4,
    supersedes: ['ping_hu'],
  },
  {
    id: 'pure_straight',
    name: '一条龙',
    base: 4,
    supersedes: ['ping_hu'],
  },
  {
    id: 'all_melded',
    name: '全求人',
    base: 4,
    supersedes: ['ping_hu'],
  },
  {
    id: 'ping_hu',
    name: '平胡',
    base: 1,
    supersedes: [],
  },
];

const PATTERN_BY_ID = new Map(PATTERN_TABLE.map((p) => [p.id, p]));

/**
 * Resolves table-driven base patterns via supersedes[] elimination and sums bases.
 */
export function resolveBasePatterns(matchedIds) {
  const matchedSet = new Set(matchedIds);
  const suppressed = new Set();
  for (const id of matchedSet) {
    const def = PATTERN_BY_ID.get(id);
    if (!def) continue;
    for (const s of def.supersedes) {
      suppressed.add(s);
    }
  }
  const kept = [];
  let baseTotal = 0;
  for (const def of PATTERN_TABLE) {
    if (matchedSet.has(def.id) && !suppressed.has(def.id)) {
      kept.push({ id: def.id, name: def.name, base: def.base });
      baseTotal += def.base;
    }
  }
  return { patterns: kept, baseTotal };
}

export function isMenQingMelds(melds = []) {
  // Only an_gang preserves menqing; chi, pong, ming_gang, bu_gang all break menqing
  return melds.every((m) => m.type === 'an_gang');
}

export function countMissingSuits(allTiles) {
  let hasWan = false;
  let hasTiao = false;
  let hasTong = false;
  for (let i = 0; i < allTiles.length; i += 1) {
    const suit = tileSuit(allTiles[i]);
    if (suit === SUIT_WAN) hasWan = true;
    else if (suit === SUIT_TIAO) hasTiao = true;
    else if (suit === SUIT_TONG) hasTong = true;
  }
  const present = (hasWan ? 1 : 0) + (hasTiao ? 1 : 0) + (hasTong ? 1 : 0);
  const missing = 3 - present;
  return {
    missingSuits: missing,
    bonus: Math.min(2, missing),
  };
}

function detectSuitPatterns(allTiles) {
  const numberSuits = new Set();
  let hasHonor = false;
  for (let i = 0; i < allTiles.length; i += 1) {
    const id = allTiles[i];
    if (isHonorTile(id)) hasHonor = true;
    else numberSuits.add(tileSuit(id));
  }
  return {
    isPureOneSuit: numberSuits.size === 1 && !hasHonor,
    isMixedOneSuit: numberSuits.size === 1 && hasHonor,
  };
}

function hasPureStraight(allSets) {
  // Checks if there are chi sequences 123, 456, 789 of the same number suit
  const seqBySuit = [new Set(), new Set(), new Set()];
  for (const set of allSets) {
    if (set.type !== 'chi') continue;
    const minTile = Math.min(...set.tiles);
    if (!isNumberTile(minTile)) continue;
    const suit = tileSuit(minTile);
    const rank = tileRank(minTile);
    if (rank === 1 || rank === 4 || rank === 7) {
      seqBySuit[suit].add(rank);
    }
  }
  return seqBySuit.some((s) => s.has(1) && s.has(4) && s.has(7));
}

function evaluateDragonPatterns(allSets, pairTile) {
  const dragonTriplets = new Set();
  for (const set of allSets) {
    if (set.type === 'chi') continue;
    const t = set.tiles[0];
    if (DRAGON_TILES.includes(t)) dragonTriplets.add(t);
  }
  const isBig = dragonTriplets.size === 3;
  const isSmall = !isBig && dragonTriplets.size === 2 && DRAGON_TILES.includes(pairTile);
  return { isBigThreeDragons: isBig, isSmallThreeDragons: isSmall };
}

export function computeSinglePayment(subtotal, multiplier, isWinnerDealer, isPayerDealer) {
  const dealerBonus = isWinnerDealer || isPayerDealer ? 1 : 0;
  return Math.min(SCORE_CAP, subtotal * multiplier + dealerBonus);
}

/**
 * Full scoring engine strictly implementing RULES.md §4.
 */
export function scoreWin({
  handTiles,
  melds = [],
  isSelfDraw = false,
  isGangFlower = false,
  isRobGang = false,
  isSeaBottom = false,
  isWinnerDealer = false,
  isPayerDealer = false,
}) {
  const openCount = melds.length;
  if (handTiles.length + openCount * 3 !== 14) {
    return null;
  }

  const counts = countsFromTiles(handTiles);
  const allTiles = handTiles.slice();
  for (const m of melds) {
    for (const t of m.tiles) allTiles.push(t);
  }

  const suitFlags = detectSuitPatterns(allTiles);
  const candidates = [];

  // 1. Thirteen orphans
  if (isThirteenOrphans(counts, openCount)) {
    candidates.push(resolveBasePatterns(['thirteen_orphans']));
  }

  // 2. Seven pairs / Luxury seven pairs
  const sp = checkSevenPairs(counts, openCount);
  if (sp.isSevenPairs) {
    const ids = [sp.isLuxury ? 'luxury_seven_pairs' : 'seven_pairs'];
    if (suitFlags.isPureOneSuit) ids.push('pure_one_suit');
    else if (suitFlags.isMixedOneSuit) ids.push('mixed_one_suit');
    candidates.push(resolveBasePatterns(ids));
  }

  // 3. Standard 4-sets + 1-pair decompositions (pick highest scoring valid decomposition)
  const decomps = decomposeStandardWin(counts, 4 - openCount);
  const isAllMelded =
    openCount === 4 &&
    !isSelfDraw &&
    melds.every((m) => m.type !== 'an_gang');

  for (const d of decomps) {
    const allSets = [
      ...melds.map((m) => ({ type: m.type === 'chi' ? 'chi' : 'pong', tiles: m.tiles })),
      ...d.sets,
    ];
    const ids = ['ping_hu'];
    if (suitFlags.isPureOneSuit) ids.push('pure_one_suit');
    else if (suitFlags.isMixedOneSuit) ids.push('mixed_one_suit');

    if (allSets.every((s) => s.type !== 'chi')) {
      ids.push('all_pungs');
    }
    if (hasPureStraight(allSets)) {
      ids.push('pure_straight');
    }
    const dragons = evaluateDragonPatterns(allSets, d.pair);
    if (dragons.isBigThreeDragons) ids.push('big_three_dragons');
    else if (dragons.isSmallThreeDragons) ids.push('small_three_dragons');

    if (isAllMelded) {
      ids.push('all_melded');
    }
    candidates.push(resolveBasePatterns(ids));
  }

  if (candidates.length === 0) return null;

  // Pick the decomposition with maximum baseTotal
  candidates.sort((a, b) => b.baseTotal - a.baseTotal);
  const bestBase = candidates[0];

  // Independent additive bonuses (RULES.md §4.2)
  const { missingSuits, bonus: missingSuitBonus } = countMissingSuits(allTiles);

  let anGangCount = 0;
  let mingGangCount = 0;
  for (const m of melds) {
    if (m.type === 'an_gang') anGangCount += 1;
    else if (m.type === 'ming_gang' || m.type === 'bu_gang') mingGangCount += 1;
  }
  const anGangBonus = anGangCount * 2;
  const mingGangBonus = mingGangCount * 1;

  const extras = [];
  if (missingSuitBonus > 0) {
    extras.push({
      id: 'missing_suit',
      name: missingSuits === 1 ? '缺一门' : missingSuits === 2 ? '缺两门' : '全字缺门',
      points: missingSuitBonus,
    });
  }
  if (anGangCount > 0) {
    extras.push({ id: 'an_gang', name: `暗杠×${anGangCount}`, points: anGangBonus });
  }
  if (mingGangCount > 0) {
    extras.push({ id: 'ming_gang', name: `明杠×${mingGangCount}`, points: mingGangBonus });
  }
  let specialBonus = 0;
  if (isGangFlower) {
    specialBonus += 2;
    extras.push({ id: 'gang_flower', name: '杠上开花', points: 2 });
  }
  if (isRobGang) {
    specialBonus += 2;
    extras.push({ id: 'rob_gang', name: '抢杠胡', points: 2 });
  }
  // Sea bottom and gang flower are mutually exclusive (RULES.md §2 & §4.2)
  if (isSeaBottom && !isGangFlower) {
    specialBonus += 2;
    extras.push({ id: 'sea_bottom', name: '海底捞月', points: 2 });
  }

  const subtotal = bestBase.baseTotal + missingSuitBonus + anGangBonus + mingGangBonus + specialBonus;

  // Multipliers (RULES.md §4.3): MenQing x2, SelfDraw x2, both x4
  const isMenQing = isMenQingMelds(melds);
  const menQingMult = isMenQing ? 2 : 1;
  const selfDrawMult = isSelfDraw ? 2 : 1;
  const multiplier = menQingMult * selfDrawMult;

  const dealerBonus = isWinnerDealer || isPayerDealer ? 1 : 0;
  const singlePayment = computeSinglePayment(subtotal, multiplier, isWinnerDealer, isPayerDealer);

  return {
    patterns: bestBase.patterns,
    baseTotal: bestBase.baseTotal,
    missingSuits,
    missingSuitBonus,
    anGangCount,
    mingGangCount,
    anGangBonus,
    mingGangBonus,
    specialBonus,
    extras,
    subtotal,
    isMenQing,
    isSelfDraw,
    menQingMult,
    selfDrawMult,
    multiplier,
    dealerBonus,
    singlePayment,
  };
}

export const HOMETOWN_PATTERN_DESCRIPTIONS = {
  thirteen_orphans: '门清 13 种幺九字牌各 1 张 + 任意 1 种成对',
  big_three_dragons: '中、发、白三组刻子或杠',
  pure_one_suit: '全部为单一数牌花色（无字牌）',
  luxury_seven_pairs: '门清七对，且含至少 1 组 4 张同牌（无杠）',
  small_three_dragons: '中发白两组刻/杠 + 第三种作将牌',
  all_pungs: '4 组全刻子或杠 + 1 对将牌',
  seven_pairs: '门清 7 个对子',
  mixed_one_suit: '单一数牌花色 + 字牌（须同时含数牌与字牌）',
  pure_straight: '同花色 123 + 456 + 789 三组顺子',
  all_melded: '4 组全明副露（不含暗杠），单钓点炮胡',
  ping_hu: '普通兜底胡牌型（命中大牌时自动吃掉）',
};

function guidePatterns() {
  return PATTERN_TABLE.map((p) => ({
    id: p.id,
    name: p.name,
    base: p.base,
    supersedes: p.supersedes.slice(),
    description: HOMETOWN_PATTERN_DESCRIPTIONS[p.id] || '',
  }));
}

function supersedesLabel(pattern) {
  if (!Array.isArray(pattern.supersedes) || pattern.supersedes.length === 0) return '';
  if (pattern.supersedes.length >= PATTERN_TABLE.length - 1) {
    return '吃掉其他全部基础牌型（不叠加）';
  }
  const names = pattern.supersedes
    .map((id) => PATTERN_TABLE.find((x) => x.id === id)?.name || id)
    .join('、');
  return `不叠加：${names}`;
}

/**
 * Preset-owned payout model. The engine never hard-codes hometown multipliers;
 * it asks this object for transfers and derives zero-sum score deltas.
 */
export const settlement = {
  selfDraw({ winnerSeat, dealer, breakdown }) {
    const transfers = [];
    const scoreDeltas = [0, 0, 0, 0];
    const isWinnerDealer = winnerSeat === dealer;
    for (let payer = 0; payer < 4; payer += 1) {
      if (payer === winnerSeat) continue;
      const amount = computeSinglePayment(
        breakdown.subtotal,
        breakdown.multiplier,
        isWinnerDealer,
        payer === dealer,
      );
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

export const preset = {
  id: 'hometown',
  name: '大众麻将',
  shortName: '大众',
  icon: '🀄',
  subtitle: '136张 · 缺门/暗杠/门清自摸4倍/一炮多响',
  initialScore: 100,
  canWin,
  deck: {
    totalTiles: TOTAL_TILES,
    tileKinds: TILE_KINDS,
    hasFlowers: false,
    withFlowers: false,
    createDeck: () => createFullDeck(),
    shuffle: (seed) => shuffleDeck(seed),
  },
  // Claim-level capabilities consumed by core/engine.js (F4). Explicit here so
  // future presets (e.g. 四川禁吃) can opt out without touching other rulesets.
  claimActions: { chi: true, pong: true, ming_gang: true, rob_gang: true },
  actions: [
    { type: 'DISCARD', label: '出牌', phase: 'playing' },
    { type: 'SELF_HU', label: '自摸胡', phase: 'playing' },
    { type: 'AN_GANG', label: '暗杠', phase: 'playing' },
    { type: 'BU_GANG', label: '补杠', phase: 'playing' },
    { type: 'REACT', label: '响应', phase: 'awaiting_reaction' },
    { type: 'REACT', label: '过', phase: 'awaiting_reaction' },
    { type: 'START_NEXT_ROUND', label: '下一局', phase: 'round_over' },
    { type: 'RESET_MATCH', label: '重置战绩', phase: 'round_over' },
  ],
  settlement,
  scoring: {
    scoreCap: SCORE_CAP,
    patternTable: PATTERN_TABLE,
    scoreWin: scoreWin,
    computeSinglePayment: computeSinglePayment,
    isMenQingMelds: isMenQingMelds,
    countMissingSuits: countMissingSuits,
    isThirteenOrphans: isThirteenOrphans,
    checkSevenPairs: checkSevenPairs,
  },
  aiPolicy: {
    defaultBudgetMs: 20,
    hardCeilingMs: 20,
    topCandidates: 4,
    preserveMenQing: true,
    missingSuitBonus: true,
    orphanAware: true,
  },
  guide: {
    title: '大众麻将 · 番型与算分',
    tutorial: {
      title: '大众麻将 · 零基础入门指南',
      lead: '最适合新手入门的经典玩法：没有起胡门槛，凑齐「4 副 + 1 对将」就能胡！记住保门清、攒缺门，一局轻松翻倍。',
      core: {
        title: '一图流：大众麻将核心规则',
        text: '136 张牌（万/条/筒 + 东南西北中发白，无花牌），平胡也能直接胡；想要分高就保门清、争自摸、打缺门！',
        compare: [
          { label: '起胡门槛', value: '零门槛 · 凑成就能胡', tone: 'good' },
          { label: '倍率', value: '门清 ×2 · 自摸 ×2 · 合计 ×4', tone: 'good' },
          { label: '加分', value: '缺1门 +1 · 缺2门 +2 · 暗杠 +2', tone: 'warn' },
        ],
      },
      steps: [
        {
          n: '1',
          title: '先理牌，再双击打出',
          text: '轮到你时先看手牌：尽量保留顺子（如 234）和对子/刻子，把孤零零的单张风牌或边张双击打出。',
          note: '不知道打哪张？开启顶栏「参谋:开」，会直接标出推荐打的牌和原因！',
        },
        {
          n: '2',
          title: '少乱吃碰，保住门清 ×2',
          text: '全程不吃、不碰、不明杠就叫「门清」，胡牌直接 ×2；如果再自摸，就是「门清自摸 ×4」！',
          note: '手里暗摸 4 张开的「暗杠」既 +2 分又不破门清，看到别错过。',
        },
        {
          n: '3',
          title: '顺手打掉一门，白拿缺门分',
          text: '万/条/筒里哪门最少就优先打光它：缺 1 门 +1 分，缺 2 门或全字 +2 分，还能顺便往混一色/清一色靠。',
          note: '带「听」角标的牌表示打掉立刻听牌，点选一下就能预览能胡哪几张、场上还剩几张。',
        },
      ],
      formulas: [
        {
          tag: '① 最稳赢法',
          title: '门清自摸 + 缺一门（直接 ×4）',
          formula: '(平胡 1 + 缺一门 1) × 门清自摸 4 = 8 分/家（涉及庄家 +1）',
          body: '不用贪大牌！忍住不吃不碰，顺手清掉最少的一门花色，自己摸胡就能闲家各收 8 分、庄家另加 1 分！',
          tiles: tilesFromCodes('1W 2W 3W 4W 5W 6W 3T 4T 5T 7T 8T 9T 8W 8W'),
          note: '上例没有筒子（缺一门 +1），全程不吃碰且自摸，三家齐付轻松大赚（庄家胡或输每笔另 +1 分）。',
        },
        {
          tag: '② 进阶高分',
          title: '混一色 4 + 缺两门 2',
          formula: '(混一色 4 + 缺两门 2) × 门清 2 = 12 分起',
          body: '起手某一门花色特别多时，只留这门数牌 + 字牌（东南西北中发白），另外两门全打掉。',
          tiles: tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 东 东 东 中 中'),
          note: '同时凑出一条龙（123+456+789）还能再叠加 +4 分！',
        },
        {
          tag: '③ 爽碰路线',
          title: '碰碰胡 4 + 暗杠 2',
          formula: '碰碰胡 4 + 暗杠 2 + 缺门/副露，见对子就碰',
          body: '手里对子多（3~4 对以上）时果断走碰碰胡：见对子就碰成刻子，暗摸 4 张直接暗杠（+2 分且不破门清）。',
          tiles: tilesFromCodes('2W 2W 2W 5T 5T 5T 8B 8B 8B 发 发 发 发 9W 9W'),
          note: '上例含四张发财作暗杠（+2 分）；若中/发/白全部凑成刻子就是大三元（12 分），两组刻+一对将就是小三元（6 分）。',
        },
        {
          tag: '④ 懒人捷径',
          title: '七对 4 / 豪华七对 8',
          formula: '门清 7 个对子，不用管顺子刻子',
          body: '起手摸了四五个对子时直接做七对，别碰牌！若里面藏了一组 4 张一样的牌（不开杠），直接翻倍成豪华七对 8 分！',
          tiles: tilesFromCodes('1W 1W 5W 5W 2T 2T 6T 6T 3B 3B 8B 8B 中 中'),
          note: '七对必须是门清状态，一旦吃碰就做不了七对。',
        },
      ],
      pitfalls: [
        { n: '①', text: '能不乱吃碰就别乱吃碰：吃、碰、明杠都会破门清，直接少掉 ×2 倍率（除非能快速做大牌或立刻听牌）。' },
        { n: '②', text: '暗杠 +2 且不破门清，明杠/补杠只 +1 且会破门清；手里暗摸 4 张时放心暗杠。' },
        { n: '③', text: '大众麻将支持「一炮多响」：一张牌同时点炮多家时，每个胡家都会独立向点炮者收分；庄家胡或输额外 +1 分。' },
      ],
    },
    formula: `单家应付 = min(${SCORE_CAP}, 小计 × 倍率 + 庄家附加)`,
    multipliers: ['门清 ×2', '自摸 ×2', '门清自摸 ×4', '庄赢/庄付 +1（倍率外）'],
    extras: [
      '缺1门 +1 / 缺2门或全字 +2',
      '暗杠 +2（不破门清）· 明杠/补杠 +1（破门清）',
      '杠上开花 +2 · 抢杠胡 +2 · 海底捞月 +2（与杠开互斥）',
    ],
    patterns: guidePatterns(),
    describeSupersedes: supersedesLabel,
  },
};

export default preset;
/** Explicit alias for consumers that prefer the descriptive name. */
export const hometownPreset = preset;
