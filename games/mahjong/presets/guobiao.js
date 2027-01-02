/**
 * 国标麻将 (Chinese Official / Guobiao Mahjong) preset.
 *
 * 1998《中国麻将竞赛规则》:
 *  - 144 tiles (136 + 8 flowers), flowers auto-replaced and never enter a hand.
 *  - 81 fan patterns, 8-fan minimum (flowers are paid but excluded from the gate).
 *  - Select the highest-scoring legal decomposition, then apply supersedes[].
 *
 * The engine reads initialScore / deck / canWin / scoring / settlement from this
 * object through state.presetId; no hometown constant is hard-coded here.
 */

const query = new URL(import.meta.url).search;

const {
  TILE_KINDS,
  TOTAL_TILES_WITH_FLOWERS,
  FLOWER_TILES,
  tileSuit,
  tileRank,
  isNumberTile,
  isHonorTile,
  isDragonTile,
  countsFromTiles,
  tilesFromCodes,
  createFullDeck,
  shuffleDeck,
  sortTiles,
} = await import(new URL(`../tiles.js${query}`, import.meta.url).href);
const {
  isThirteenOrphans,
  checkSevenPairs,
  decomposeStandardWin,
  canWinWithSpecials,
  findCombinationDragonDecompositions,
  isAllNotBy,
  isSevenStar,
  isLianQiDui,
  calculateGuobiaoShanten,
} = await import(new URL(`../core/shanten.js${query}`, import.meta.url).href);

export const MIN_FAN = 8;
export const BASE_POINT = 8;
export const INITIAL_SCORE_GUOBIAO = 200;

/** 81 official fan values, ordered exactly as the rule book. */
export const FAN_TABLE = [
  // 88
  { id: 'dasixi', name: '大四喜', fan: 88, group: 88, supersedes: ['xiaosixi', 'sanfengke', 'quanfengke', 'menfengke', 'yaojiuke', 'pengpenghu'], description: '四副风刻（杠）+ 任意将牌' },
  { id: 'dasanyuan', name: '大三元', fan: 88, group: 88, supersedes: ['xiaosanyuan', 'shuangjianke', 'jianke'], description: '中发白三副刻（杠）' },
  { id: 'lvyise', name: '绿一色', fan: 88, group: 88, supersedes: ['hunyise'], description: '全部由二三四六八条及发组成' },
  { id: 'jiulianbaodeng', name: '九莲宝灯', fan: 88, group: 88, supersedes: ['qingyise', 'menqing', 'danqidiao', 'buqiuren'], description: '门清同一花色 1112345678999 + 任意一张' },
  { id: 'sigang', name: '四杠', fan: 88, group: 88, supersedes: ['sanguang', 'shuangminggang', 'shuangangang', 'angang', 'minggang', 'pengpenghu', 'danqidiao'], description: '四副杠牌' },
  { id: 'lianqidui', name: '连七对', fan: 88, group: 88, supersedes: ['qidui', 'qingyise', 'menqing', 'danqidiao', 'buqiuren'], description: '同一花色七个连续对子' },
  { id: 'shisanyao', name: '十三幺', fan: 88, group: 88, supersedes: ['menqing', 'danqidiao', 'wumenqi', 'buqiuren'], description: '十三种幺九字牌各一张 + 其中一种成对' },

  // 64
  { id: 'qingyaojiu', name: '清幺九', fan: 64, group: 64, supersedes: ['hunyaojiu', 'pengpenghu', 'yaojiuke', 'santongke', 'shuangtongke', 'wuzi'], description: '全部由一、九序数牌刻子/将牌组成' },
  { id: 'xiaosixi', name: '小四喜', fan: 64, group: 64, supersedes: ['sanfengke', 'yaojiuke'], description: '三副风刻 + 另一种风作将' },
  { id: 'xiaosanyuan', name: '小三元', fan: 64, group: 64, supersedes: ['shuangjianke', 'jianke'], description: '两副箭刻 + 另一种箭牌作将' },
  { id: 'ziyise', name: '字一色', fan: 64, group: 64, supersedes: ['hunyaojiu', 'pengpenghu'], description: '全部由字牌组成' },
  { id: 'sianke', name: '四暗刻', fan: 64, group: 64, supersedes: ['sananke', 'shuanganke', 'menqing', 'pengpenghu', 'buqiuren'], description: '四副暗刻（暗杠）' },
  { id: 'yiseshuanglonghui', name: '一色双龙会', fan: 64, group: 64, supersedes: ['qingyise', 'pinghu', 'yibangao', 'laoshaofu', 'queyimen'], description: '同一花色 123、123、789、789 + 5 作将' },

  // 48
  { id: 'yisesitongshun', name: '一色四同顺', fan: 48, group: 48, supersedes: ['yisesantongshun', 'yibangao', 'siguiyi'], description: '同一花色四副相同顺子' },
  { id: 'yisesijiegao', name: '一色四节高', fan: 48, group: 48, supersedes: ['yisesanjiegao', 'pengpenghu'], description: '同一花色四副依次递增一位的刻子' },

  // 32
  { id: 'yisesibugao', name: '一色四步高', fan: 32, group: 32, supersedes: ['yisesanbugao', 'lianliu', 'laoshaofu'], description: '同一花色四副依次递增一位或两位的顺子' },
  { id: 'sanguang', name: '三杠', fan: 32, group: 32, supersedes: ['shuangminggang', 'shuangangang', 'angang', 'minggang'], description: '三副杠牌' },
  { id: 'hunyaojiu', name: '混幺九', fan: 32, group: 32, supersedes: ['pengpenghu', 'yaojiuke'], description: '全部由幺九序数牌和字牌刻子/将牌组成' },

  // 24
  { id: 'qidui', name: '七对', fan: 24, group: 24, supersedes: ['menqing', 'danqidiao', 'buqiuren'], description: '门清七个对子' },
  { id: 'qixingbukao', name: '七星不靠', fan: 24, group: 24, supersedes: ['bukaoo', 'menqing', 'danqidiao', 'wumenqi', 'buqiuren'], description: '七种字牌 + 三种花色七张互不相同的序数牌' },
  { id: 'quanshuangke', name: '全双刻', fan: 24, group: 24, supersedes: ['pengpenghu', 'duanyao', 'wuzi'], description: '全部由二四六八序数牌刻子/将牌组成' },
  { id: 'qingyise', name: '清一色', fan: 24, group: 24, supersedes: ['hunyise', 'wuzi', 'queyimen'], description: '全部为同一花色序数牌' },
  { id: 'yisesantongshun', name: '一色三同顺', fan: 24, group: 24, supersedes: ['yibangao'], description: '同一花色三副相同顺子' },
  { id: 'yisesanjiegao', name: '一色三节高', fan: 24, group: 24, supersedes: ['pengpenghu'], description: '同一花色三副依次递增一位的刻子' },
  { id: 'quand', name: '全大', fan: 24, group: 24, supersedes: ['dayuwu', 'wuzi'], description: '全部由七、八、九序数牌组成' },
  { id: 'quanzhong', name: '全中', fan: 24, group: 24, supersedes: ['duanyao', 'wuzi'], description: '全部由四、五、六序数牌组成' },
  { id: 'quanxiao', name: '全小', fan: 24, group: 24, supersedes: ['xiaoyuwu', 'wuzi'], description: '全部由一、二、三序数牌组成' },

  // 16
  { id: 'qinglong', name: '清龙', fan: 16, group: 16, supersedes: ['lianliu', 'laoshaofu'], description: '同一花色 123、456、789 三副顺子' },
  { id: 'sanseshuanglonghui', name: '三色双龙会', fan: 16, group: 16, supersedes: ['pinghu', 'laoshaofu', 'xixiangfeng', 'wuzi'], description: '两种花色各 123、789，第三种花色 5 作将' },
  { id: 'yisesanbugao', name: '一色三步高', fan: 16, group: 16, supersedes: ['lianliu'], description: '同一花色三副依次递增一位或两位的顺子' },
  { id: 'quandaiwu', name: '全带五', fan: 16, group: 16, supersedes: ['duanyao', 'wuzi'], description: '每副牌及将牌都含五' },
  { id: 'santongke', name: '三同刻', fan: 16, group: 16, supersedes: ['shuangtongke'], description: '三种花色同一序数牌刻子' },
  { id: 'sananke', name: '三暗刻', fan: 16, group: 16, supersedes: ['shuanganke'], description: '三副暗刻（暗杠）' },

  // 12
  { id: 'bukaoo', name: '全不靠', fan: 12, group: 12, supersedes: ['menqing', 'danqidiao', 'wumenqi', 'buqiuren'], description: '同一组 147/258/369 分配下的十四张互不相同牌' },
  { id: 'zuhelong', name: '组合龙', fan: 12, group: 12, supersedes: [], description: '三个花色分别组成 147、258、369 的九张牌 + 一副 + 将' },
  { id: 'dayuwu', name: '大于五', fan: 12, group: 12, supersedes: ['wuzi'], description: '全部由六至九序数牌组成' },
  { id: 'xiaoyuwu', name: '小于五', fan: 12, group: 12, supersedes: ['wuzi'], description: '全部由一至四序数牌组成' },
  { id: 'sanfengke', name: '三风刻', fan: 12, group: 12, supersedes: [], description: '三副风牌刻子' },

  // 8
  { id: 'hualong', name: '花龙', fan: 8, group: 8, supersedes: ['xixiangfeng'], description: '三种花色分别 123、456、789 各一副顺子' },
  { id: 'tuibudao', name: '推不倒', fan: 8, group: 8, supersedes: ['queyimen'], description: '全部由牌面上下对称的牌（1234589筒、245689条及白板）组成' },
  { id: 'sansesantongshun', name: '三色三同顺', fan: 8, group: 8, supersedes: ['xixiangfeng'], description: '三种花色同一序数的三副顺子' },
  { id: 'sansesanjiegao', name: '三色三节高', fan: 8, group: 8, supersedes: [], description: '三种花色依次递增一位的三副刻子' },
  { id: 'wufanhe', name: '无番和', fan: 8, group: 8, supersedes: [], description: '未命中任何其他番种（花牌除外）' },
  { id: 'miaoshouhuichun', name: '妙手回春', fan: 8, group: 8, supersedes: ['zimo'], description: '自摸牌墙最后一张非花牌' },
  { id: 'haidilaoyue', name: '海底捞月', fan: 8, group: 8, supersedes: [], description: '胡别家打出的最后一张牌' },
  { id: 'gangshangkaihua', name: '杠上开花', fan: 8, group: 8, supersedes: ['zimo'], description: '杠后补牌自摸（补花后不按杠开）' },
  { id: 'qiangganghu', name: '抢杠胡', fan: 8, group: 8, supersedes: ['hejuezhang'], description: '抢别家补杠的牌胡' },

  // 6
  { id: 'pengpenghu', name: '碰碰胡', fan: 6, group: 6, supersedes: [], description: '四副刻子/杠 + 将牌' },
  { id: 'hunyise', name: '混一色', fan: 6, group: 6, supersedes: [], description: '一种花色序数牌 + 字牌' },
  { id: 'sansesanbugao', name: '三色三步高', fan: 6, group: 6, supersedes: [], description: '三种花色各一副依次递增一位的顺子' },
  { id: 'wumenqi', name: '五门齐', fan: 6, group: 6, supersedes: [], description: '万、条、筒、风、箭五门齐' },
  { id: 'quanqiuren', name: '全求人', fan: 6, group: 6, supersedes: ['menqing', 'danqidiao'], description: '四副明副露，单钓点炮胡' },
  { id: 'shuangangang', name: '双暗杠', fan: 6, group: 6, supersedes: ['shuanganke', 'angang'], description: '两副暗杠' },
  { id: 'shuangjianke', name: '双箭刻', fan: 6, group: 6, supersedes: ['jianke'], description: '两副箭牌刻子' },

  // 4
  { id: 'quandaiyao', name: '全带幺', fan: 4, group: 4, supersedes: [], description: '每副牌及将牌都带幺九或字牌' },
  { id: 'buqiuren', name: '不求人', fan: 4, group: 4, supersedes: ['menqing', 'zimo'], description: '门清且自摸' },
  { id: 'shuangminggang', name: '双明杠', fan: 4, group: 4, supersedes: ['minggang'], description: '两副明杠' },
  { id: 'hejuezhang', name: '和绝张', fan: 4, group: 4, supersedes: [], description: '场上明面已有三张，胡最后一张' },

  // 2
  { id: 'jianke', name: '箭刻', fan: 2, group: 2, supersedes: [], description: '中发白任一副刻子/杠' },
  { id: 'quanfengke', name: '圈风刻', fan: 2, group: 2, supersedes: [], description: '当前圈风牌的刻子/杠' },
  { id: 'menfengke', name: '门风刻', fan: 2, group: 2, supersedes: [], description: '自己门风牌的刻子/杠' },
  { id: 'menqing', name: '门前清', fan: 2, group: 2, supersedes: [], description: '没有吃碰明杠（暗杠可）' },
  { id: 'pinghu', name: '平和', fan: 2, group: 2, supersedes: ['wuzi'], description: '四副顺子 + 序数牌将' },
  { id: 'siguiyi', name: '四归一', fan: 2, group: 2, supersedes: [], description: '四张相同牌分散在不同副牌中' },
  { id: 'shuangtongke', name: '双同刻', fan: 2, group: 2, supersedes: [], description: '两种花色同一序数牌刻子' },
  { id: 'shuanganke', name: '双暗刻', fan: 2, group: 2, supersedes: [], description: '两副暗刻' },
  { id: 'angang', name: '暗杠', fan: 2, group: 2, supersedes: [], description: '一副暗杠' },
  { id: 'duanyao', name: '断幺', fan: 2, group: 2, supersedes: ['wuzi'], description: '没有幺九和字牌' },

  // 1
  { id: 'yibangao', name: '一般高', fan: 1, group: 1, supersedes: [], description: '同一花色两副相同顺子' },
  { id: 'xixiangfeng', name: '喜相逢', fan: 1, group: 1, supersedes: [], description: '两种花色两副相同顺子' },
  { id: 'lianliu', name: '连六', fan: 1, group: 1, supersedes: [], description: '同一花色两副相连六张的顺子' },
  { id: 'laoshaofu', name: '老少副', fan: 1, group: 1, supersedes: [], description: '同一花色 123 与 789 两副顺子' },
  { id: 'yaojiuke', name: '幺九刻', fan: 1, group: 1, supersedes: [], description: '幺九序数牌或字牌刻子/杠' },
  { id: 'minggang', name: '明杠', fan: 1, group: 1, supersedes: [], description: '一副明杠/补杠' },
  { id: 'queyimen', name: '缺一门', fan: 1, group: 1, supersedes: [], description: '缺少一种序数牌花色' },
  { id: 'wuzi', name: '无字', fan: 1, group: 1, supersedes: [], description: '没有字牌' },
  { id: 'bianzhang', name: '边张', fan: 1, group: 1, supersedes: [], description: '和 12 等 3 或 89 等 7' },
  { id: 'kanzhang', name: '坎张', fan: 1, group: 1, supersedes: [], description: '和两张牌中间的坎张' },
  { id: 'danqidiao', name: '单钓将', fan: 1, group: 1, supersedes: [], description: '单钓将牌' },
  { id: 'zimo', name: '自摸', fan: 1, group: 1, supersedes: [], description: '自己摸牌胡' },
  { id: 'huapai', name: '花牌', fan: 1, group: 1, supersedes: [], description: '每张花牌 1 番（计入支付，不计入 8 番门槛）' },
];

if (FAN_TABLE.length !== 81) {
  throw new Error(`Guobiao fan table must contain exactly 81 patterns, got ${FAN_TABLE.length}`);
}
export const FAN_BY_ID = new Map(FAN_TABLE.map((p) => [p.id, p]));
export const FAN_BY_NAME = new Map(FAN_TABLE.map((p) => [p.name, p]));
const FAN_ORDER_INDEX = new Map(FAN_TABLE.map((p, i) => [p.id, i]));
export const FAN_GROUPS = [88, 64, 48, 32, 24, 16, 12, 8, 6, 4, 2, 1];
export const FAN_GROUP_COUNTS = Object.freeze(
  FAN_GROUPS.reduce((acc, g) => {
    acc[g] = FAN_TABLE.filter((p) => p.group === g).length;
    return acc;
  }, {}),
);

const GREEN_TILES = new Set([10, 11, 12, 14, 16, 32]); // 2,3,4,6,8 T + 发
const PUSH_DOWN_TILES = new Set([10, 12, 13, 14, 16, 17, 18, 19, 20, 21, 22, 25, 26, 33]); // 2,4,5,6,8,9 T + 1,2,3,4,5,8,9 B + 白
const WIND_NAMES = ['东', '南', '西', '北'];

function add(map, id, n = 1) {
  map.set(id, (map.get(id) || 0) + n);
}

function patternEntry(id) {
  const p = FAN_BY_ID.get(id);
  return { id: p.id, name: p.name, base: p.fan, count: 1, points: p.fan };
}

function normalizeMeld(m) {
  const tiles = Array.isArray(m?.tiles) ? m.tiles.slice().sort((a, b) => a - b) : [];
  const type = m?.type || 'pong';
  const isChi = type === 'chi';
  return {
    kind: isChi ? 'chi' : 'pong',
    type,
    tiles,
    concealed: type === 'an_gang',
    isGang: type === 'an_gang' || type === 'ming_gang' || type === 'bu_gang',
    suit: isChi || tiles[0] < 27 ? tileSuit(tiles[0]) : -1,
    start: isChi ? tileRank(tiles[0]) : 0,
    tile: isChi ? -1 : tiles[0],
  };
}

function normalizeConcealedSet(s) {
  const tiles = s.tiles.slice().sort((a, b) => a - b);
  return {
    kind: s.type === 'chi' ? 'chi' : 'pong',
    type: s.type === 'chi' ? 'chi' : 'pong',
    tiles,
    concealed: true,
    isGang: false,
    suit: s.type === 'chi' ? tileSuit(tiles[0]) : -1,
    start: s.type === 'chi' ? tileRank(tiles[0]) : 0,
    tile: s.type === 'chi' ? -1 : tiles[0],
  };
}

function isClosedMelds(melds) {
  return melds.every((m) => m.type === 'an_gang');
}

function allNumberSuits(tiles) {
  const suits = new Set();
  for (const id of tiles) if (isNumberTile(id)) suits.add(tileSuit(id));
  return suits;
}

function hasWindTile(tiles) {
  return tiles.some((id) => id >= 27 && id <= 30);
}

function hasDragonTile(tiles) {
  return tiles.some((id) => id >= 31 && id <= 33);
}

function everySetAndPairHas(tiles, predicate) {
  return tiles.every(predicate);
}

function setContainsFive(set) {
  if (set.kind === 'chi') return set.start <= 5 && set.start + 2 >= 5;
  return tileRank(set.tile) === 5;
}

function setContainsTerminalOrHonor(set) {
  if (set.kind === 'chi') return set.start === 1 || set.start === 7;
  return isHonorTile(set.tile) || tileRank(set.tile) === 1 || tileRank(set.tile) === 9;
}

/**
 * 暗刻阶梯：只统计已经归一化为 `concealed` 的刻子，绝不能再按 melds 二次累加
 * 暗杠（normalizeMeld 已把 an_gang 作为 concealed pong 放进 sets）。
 * 点炮边界：若该刻子的牌在门内恰好 3 张，则第 3 张只能来自点炮牌，按国标该
 * 刻子算明刻；若门内已有 3 张（共 4 张）或点炮牌用在顺子/将牌里，原暗刻不受影响。
 */
function concealCounts(sets, handCounts, winTile, isSelfDraw) {
  let n = 0;
  for (const s of sets) {
    if (s.kind !== 'pong' || !s.concealed) continue;
    if (!isSelfDraw && winTile !== undefined && s.tile === winTile && (handCounts[s.tile] || 0) === 3) continue;
    n += 1;
  }
  return n;
}

function collectTripletRanks(sets) {
  const byRank = new Map();
  for (const s of sets) {
    if (s.kind !== 'pong' || isHonorTile(s.tile)) continue;
    const rank = tileRank(s.tile);
    if (!byRank.has(rank)) byRank.set(rank, new Set());
    byRank.get(rank).add(tileSuit(s.tile));
  }
  return byRank;
}

function hasConsecutiveTriplets(setList, suit, length) {
  const starts = new Set(
    setList
      .filter((s) => s.kind === 'pong' && !isHonorTile(s.tile) && tileSuit(s.tile) === suit)
      .map((s) => tileRank(s.tile)),
  );
  for (let start = 1; start + length - 1 <= 9; start += 1) {
    let ok = true;
    for (let i = 0; i < length; i += 1) if (!starts.has(start + i)) ok = false;
    if (ok) return true;
  }
  return false;
}

function hasStepSequences(setList, suit, length, step) {
  const starts = [...new Set(
    setList
      .filter((s) => s.kind === 'chi' && tileSuit(s.tiles[0]) === suit)
      .map((s) => s.start),
  )].sort((a, b) => a - b);
  for (const start of starts) {
    let ok = true;
    for (let i = 1; i < length; i += 1) if (!starts.includes(start + step * i)) ok = false;
    if (ok) return true;
  }
  return false;
}

function hasThreeSuitSameSequence(setList, length) {
  const counts = new Map();
  for (const s of setList) {
    if (s.kind !== 'chi') continue;
    const key = s.start;
    if (!counts.has(key)) counts.set(key, new Set());
    counts.get(key).add(tileSuit(s.tiles[0]));
  }
  for (const suits of counts.values()) if (suits.size >= 3) return true;
  return false;
}

function hasThreeSuitStepSequences(setList) {
  const bySuit = [[], [], []];
  for (const s of setList) {
    if (s.kind !== 'chi') continue;
    bySuit[tileSuit(s.tiles[0])].push(s.start);
  }
  for (const a of bySuit[0]) {
    for (const b of bySuit[1]) {
      for (const c of bySuit[2]) {
        const arr = [a, b, c].sort((x, y) => x - y);
        if (arr[1] - arr[0] === 1 && arr[2] - arr[1] === 1) {
          return true;
        }
      }
    }
  }
  return false;
}

function hasThreeSuitStepTriplets(setList) {
  const trips = [];
  for (const s of setList) {
    if (s.kind === 'pong' && !isHonorTile(s.tile)) {
      trips.push({ rank: tileRank(s.tile), suit: tileSuit(s.tile) });
    }
  }
  for (const a of trips) {
    for (const b of trips) {
      for (const c of trips) {
        if (a.suit === b.suit || b.suit === c.suit || a.suit === c.suit) continue;
        const arr = [a.rank, b.rank, c.rank].sort((x, y) => x - y);
        if (arr[1] - arr[0] === 1 && arr[2] - arr[1] === 1) return true;
      }
    }
  }
  return false;
}

function hasThreeSuitSameTriplet(setList, need = 3) {
  const byRank = collectTripletRanks(setList);
  for (const suits of byRank.values()) if (suits.size >= need) return true;
  return false;
}

function detectNineGates(handTiles, melds) {
  if (melds.length !== 0 || handTiles.length !== 14) return false;
  const firstSuit = tileSuit(handTiles[0]);
  if (firstSuit === 3) return false;
  let base = firstSuit * 9;
  const counts = countsFromTiles(handTiles);
  for (const id of handTiles) if (tileSuit(id) !== firstSuit) return false;
  if (counts[base] < 3 || counts[base + 8] < 3) return false;
  for (let i = 1; i <= 7; i += 1) if (counts[base + i] < 1) return false;
  return true;
}

function detectLianQiDui(counts) {
  return isLianQiDui(counts, 0);
}

function buildCandidatePatterns(candidate, ctx) {
  const matched = new Map();
  const { handTiles, melds, allTiles, ctxFlags: f } = ctx;
  const openCount = melds.length;
  const sets = candidate.sets || [];
  const pair = candidate.pair;
  const numberSuits = allNumberSuits(allTiles);
  const hasHonor = allTiles.some(isHonorTile);
  const pureOneSuit = numberSuits.size === 1 && !hasHonor;
  const mixedOneSuit = numberSuits.size === 1 && hasHonor;
  const allPungs = sets.length > 0 && sets.every((s) => s.kind === 'pong');

  // --- universal / tile-set patterns ---
  if (pureOneSuit) add(matched, 'qingyise');
  else if (mixedOneSuit) add(matched, 'hunyise');
  if (allTiles.every(isHonorTile)) add(matched, 'ziyise');
  if (!hasHonor) add(matched, 'wuzi');
  if (numberSuits.size === 2) add(matched, 'queyimen');
  if (!hasHonor && allTiles.every((id) => isNumberTile(id) && tileRank(id) >= 2 && tileRank(id) <= 8)) {
    add(matched, 'duanyao');
  }
  if (allTiles.every((id) => GREEN_TILES.has(id))) add(matched, 'lvyise');
  if (allTiles.every((id) => PUSH_DOWN_TILES.has(id))) add(matched, 'tuibudao');
  if (numberSuits.size === 3 && hasWindTile(allTiles) && hasDragonTile(allTiles)) add(matched, 'wumenqi');

  if (candidate.kind === 'thirteen_orphans') {
    add(matched, 'shisanyao');
  } else if (candidate.kind === 'seven_pairs') {
    add(matched, 'qidui');
  } else if (candidate.kind === 'lian_qidui') {
    add(matched, 'lianqidui');
  } else if (candidate.kind === 'all_not_by') {
    add(matched, 'bukaoo');
  } else if (candidate.kind === 'seven_star') {
    add(matched, 'qixingbukao');
  } else {
    if (candidate.kind === 'combination_dragon') add(matched, 'zuhelong');
    if (allPungs) add(matched, 'pengpenghu');

    const allTerminalHonor = allTiles.every(
      (id) => isHonorTile(id) || tileRank(id) === 1 || tileRank(id) === 9,
    );
    const pongsOnly = allPungs;
    if (pongsOnly && allTerminalHonor) {
      if (!hasHonor) add(matched, 'qingyaojiu');
      else add(matched, 'hunyaojiu');
    }

    // Wind/dragon triplets and pairs.
    const pongs = sets.filter((s) => s.kind === 'pong');
    const pongTiles = new Set(pongs.map((s) => s.tile));
    const windPongs = [...pongTiles].filter((id) => id >= 27 && id <= 30);
    const dragonPongs = [...pongTiles].filter(isDragonTile);
    if (windPongs.length === 4) add(matched, 'dasixi');
    if (windPongs.length === 3) {
      add(matched, 'sanfengke');
      if (pair >= 27 && pair <= 30) add(matched, 'xiaosixi');
    }
    if (dragonPongs.length === 3) add(matched, 'dasanyuan');
    if (dragonPongs.length === 2) {
      add(matched, 'shuangjianke');
      if (isDragonTile(pair)) add(matched, 'xiaosanyuan');
    }
    if (dragonPongs.length >= 1) add(matched, 'jianke');
    const roundWindTile = 27 + f.windRound;
    const seatWindTile = 27 + f.seatWind;
    if (pongTiles.has(roundWindTile)) add(matched, 'quanfengke');
    if (pongTiles.has(seatWindTile)) add(matched, 'menfengke');

    for (const s of pongs) {
      if (isDragonTile(s.tile) || s.tile === roundWindTile || s.tile === seatWindTile) continue;
      if (isHonorTile(s.tile) || tileRank(s.tile) === 1 || tileRank(s.tile) === 9) {
        add(matched, 'yaojiuke');
      }
    }

    if (candidate.kind !== 'combination_dragon' && sets.length >= 2 && hasThreeSuitSameTriplet(sets, 3)) {
      add(matched, 'santongke');
    }
    if (candidate.kind !== 'combination_dragon' && sets.length >= 2 && hasThreeSuitSameTriplet(sets, 2)) {
      add(matched, 'shuangtongke');
    }
    if (hasThreeSuitStepTriplets(sets)) add(matched, 'sansesanjiegao');
    for (let suit = 0; suit < 3; suit += 1) {
      if (hasConsecutiveTriplets(sets, suit, 4)) add(matched, 'yisesijiegao');
      else if (hasConsecutiveTriplets(sets, suit, 3)) add(matched, 'yisesanjiegao');
      if (hasStepSequences(sets, suit, 4, 1) || hasStepSequences(sets, suit, 4, 2)) add(matched, 'yisesibugao');
      else if (hasStepSequences(sets, suit, 3, 1) || hasStepSequences(sets, suit, 3, 2)) add(matched, 'yisesanbugao');
    }
    if (hasThreeSuitSameSequence(sets, 3)) add(matched, 'sansesantongshun');
    if (hasThreeSuitStepSequences(sets)) add(matched, 'sansesanbugao');

    const chiBySuit = [[], [], []];
    for (const s of sets) if (s.kind === 'chi') chiBySuit[tileSuit(s.tiles[0])].push(s.start);
    for (let suit = 0; suit < 3; suit += 1) {
      const starts = chiBySuit[suit];
      if (starts.filter((x) => x === 1).length >= 2 && starts.filter((x) => x === 7).length >= 2) {
        if (pair === suit * 9 + 4) add(matched, 'yiseshuanglonghui');
      }
      if (starts.includes(1) && starts.includes(4) && starts.includes(7)) add(matched, 'qinglong');
      if (starts.includes(1) && starts.includes(7)) add(matched, 'laoshaofu');
      for (let s = 1; s <= 4; s += 1) {
        if (starts.includes(s) && starts.includes(s + 3)) add(matched, 'lianliu');
      }
      const seen = new Map();
      for (const s of starts) seen.set(s, (seen.get(s) || 0) + 1);
      for (const n of seen.values()) {
        if (n >= 4) add(matched, 'yisesitongshun');
        else if (n >= 3) add(matched, 'yisesantongshun');
        else if (n >= 2) add(matched, 'yibangao');
      }
    }
    for (let start = 1; start <= 7; start += 1) {
      const suitSet = new Set();
      for (const s of sets) {
        if (s.kind === 'chi' && s.start === start) suitSet.add(tileSuit(s.tiles[0]));
      }
      if (suitSet.size >= 2) add(matched, 'xixiangfeng');
    }
    // 花龙 / 三色双龙会.
    const hasStartSuit = new Map();
    for (const s of sets) {
      if (s.kind !== 'chi') continue;
      const key = s.start;
      if (!hasStartSuit.has(key)) hasStartSuit.set(key, new Set());
      hasStartSuit.get(key).add(tileSuit(s.tiles[0]));
    }
    if (hasStartSuit.get(1) && hasStartSuit.get(4) && hasStartSuit.get(7)) {
      for (const a of hasStartSuit.get(1)) {
        for (const b of hasStartSuit.get(4)) {
          for (const c of hasStartSuit.get(7)) {
            if (a !== b && b !== c && a !== c) add(matched, 'hualong');
          }
        }
      }
    }
    const longSuits = [];
    for (let suit = 0; suit < 3; suit += 1) {
      const starts = chiBySuit[suit];
      if (starts.includes(1) && starts.includes(7)) longSuits.push(suit);
    }
    if (longSuits.length >= 2 && pair !== undefined && isNumberTile(pair) && tileRank(pair) === 5) {
      const pairSuit = tileSuit(pair);
      if (longSuits.filter((s) => s !== pairSuit).length >= 2) add(matched, 'sanseshuanglonghui');
    }

    if (sets.length > 0 && sets.every((s) => s.kind === 'chi') && pair !== undefined && !isHonorTile(pair)) {
      add(matched, 'pinghu');
    }
    if (sets.length > 0 && everySetAndPairHas([...sets, { kind: 'pair', tile: pair }], (s) => setContainsFive(s))) {
      add(matched, 'quandaiwu');
    }
    if (sets.length > 0 && everySetAndPairHas([...sets, { kind: 'pair', tile: pair }], (s) => setContainsTerminalOrHonor(s))) {
      add(matched, 'quandaiyao');
    }

    // 一色三步高 is already checked; 全大/全中/全小.
    if (allTiles.every((id) => isNumberTile(id) && tileRank(id) >= 7)) add(matched, 'quand');
    if (allTiles.every((id) => isNumberTile(id) && tileRank(id) >= 4 && tileRank(id) <= 6)) add(matched, 'quanzhong');
    if (allTiles.every((id) => isNumberTile(id) && tileRank(id) <= 3)) add(matched, 'quanxiao');
    if (allTiles.every((id) => isNumberTile(id) && tileRank(id) >= 6)) add(matched, 'dayuwu');
    if (allTiles.every((id) => isNumberTile(id) && tileRank(id) <= 4)) add(matched, 'xiaoyuwu');
    if (allTiles.every((id) => isNumberTile(id) && tileRank(id) % 2 === 0)) {
      if (allPungs) add(matched, 'quanshuangke');
    }

    // 四归一: each tile kind with four copies split across non-kong groups
    // counts once (two such kinds => ×2). Kong tiles never count.
    // `melds` is the raw { type, tiles, from } shape, so filter by type and
    // expand every tile of each kong (明杠/暗杠/补杠) into the exclusion set.
    const gangTiles = new Set(
      melds
        .filter((m) => m?.type === 'an_gang' || m?.type === 'ming_gang' || m?.type === 'bu_gang')
        .flatMap((m) => m.tiles || []),
    );
    let siguiyiCount = 0;
    for (let id = 0; id < TILE_KINDS; id += 1) {
      if (ctx.allCounts[id] === 4 && !gangTiles.has(id)) siguiyiCount += 1;
    }
    if (siguiyiCount > 0) add(matched, 'siguiyi', siguiyiCount);

    // Wait shape patterns, based on this concrete decomposition.
    // Only concealed groups can supply the winning tile, and the waiting hand
    // must have a unique wait (1 wait tile); at most one of 单钓将/边张/坎张 applies.
    if (ctx.winTile !== undefined && ctx.isUniqueWait && candidate.kind !== 'combination_dragon') {
      const wt = ctx.winTile;
      if (pair === wt) {
        add(matched, 'danqidiao');
      } else {
        let waitKind = null;
        for (const s of sets) {
          if (!s.concealed || s.kind !== 'chi' || !s.tiles.includes(wt)) continue;
          const wr = tileRank(wt);
          if ((s.start === 1 && wr === 3) || (s.start === 7 && wr === 7)) {
            waitKind = 'bianzhang';
            break;
          }
          if (wr === s.start + 1) {
            waitKind = 'kanzhang';
            break;
          }
        }
        if (waitKind) add(matched, waitKind);
      }
    } else if (ctx.winTile !== undefined && ctx.isUniqueWait && candidate.kind === 'combination_dragon' && pair === ctx.winTile) {
      add(matched, 'danqidiao');
    }

    // Concealed triplet ladder. `sets` already carries the normalized
    // concealed flag (an_gang => true, pong/ming_gang/bu_gang => false), so a
    // single filter is authoritative and no meld loop may double-count.
    const anKe = concealCounts(
      sets,
      countsFromTiles(handTiles),
      ctx.winTile,
      f.isSelfDraw,
    );
    if (anKe >= 4) add(matched, 'sianke');
    else if (anKe === 3) add(matched, 'sananke');
    else if (anKe === 2) add(matched, 'shuanganke');
  }

  // 四归一 also applies to 七对 (four copies split across two pairs); kong tiles never count.
  if (candidate.kind === 'seven_pairs') {
    let siguiyiCount = 0;
    for (let id = 0; id < TILE_KINDS; id += 1) {
      if (ctx.allCounts[id] === 4) siguiyiCount += 1;
    }
    if (siguiyiCount > 0) add(matched, 'siguiyi', siguiyiCount);
  }

  // Closed/self-draw/endgame patterns apply to every winning shape.
  const closed = isClosedMelds(melds);
  if (!closed) {
    // open hand
  } else if (f.isSelfDraw) {
    add(matched, 'buqiuren');
  } else {
    add(matched, 'menqing');
  }
  // 全求人只认明副露：暗杠仍属门内，不能凑成四副明副露。
  if (melds.filter((m) => m.type !== 'an_gang').length === 4 && !f.isSelfDraw) add(matched, 'quanqiuren');
  if (f.isSelfDraw) add(matched, 'zimo');

  // Gang ladder.
  const anGangCount = melds.filter((m) => m.type === 'an_gang').length;
  const mingGangCount = melds.filter((m) => m.type === 'ming_gang' || m.type === 'bu_gang').length;
  const totalGangs = anGangCount + mingGangCount;
  if (totalGangs >= 4) add(matched, 'sigang');
  else if (totalGangs === 3) add(matched, 'sanguang');
  if (anGangCount >= 2) add(matched, 'shuangangang');
  else if (anGangCount === 1) add(matched, 'angang');
  if (mingGangCount >= 2) add(matched, 'shuangminggang');
  else if (mingGangCount === 1) add(matched, 'minggang');

  // Situational fan.
  if (f.isGangFlower) add(matched, 'gangshangkaihua');
  if (f.isRobGang) add(matched, 'qiangganghu');
  if (f.isLastDraw) add(matched, 'miaoshouhuichun');
  if (f.isLastDiscard) add(matched, 'haidilaoyue');
  if (f.hejuezhang) add(matched, 'hejuezhang');

  // 连七对/九莲 are solid candidates, but their structural candidates still
  // need to be able to surface (handled by candidate.kind above).
  if (candidate.kind === 'lian_qidui') {
    // no further structural work
  } else if (detectNineGates(handTiles, melds) && candidate.kind !== 'thirteen_orphans') {
    add(matched, 'jiulianbaodeng');
  }

  return matched;
}

function applySupersedes(matched) {
  // Apply supersedes top-down by fan value. A pattern that is itself
  // superseded must NOT delete its own lower patterns (e.g. 不求人 is
  // superseded by 四暗刻, so its `supersedes: ['zimo']` must not fire and
  // 自摸 still counts as 1 fan).
  const ordered = [...matched.keys()].sort((a, b) => {
    const fa = FAN_BY_ID.get(a)?.fan || 0;
    const fb = FAN_BY_ID.get(b)?.fan || 0;
    if (fb !== fa) return fb - fa;
    return FAN_ORDER_INDEX.get(a) - FAN_ORDER_INDEX.get(b);
  });
  const survivors = new Map();
  const superseded = new Set();
  for (const id of ordered) {
    if (superseded.has(id)) continue;
    survivors.set(id, matched.get(id));
    const def = FAN_BY_ID.get(id);
    if (!def) continue;
    for (const lower of def.supersedes) superseded.add(lower);
  }
  return survivors;
}

function scoreCandidate(candidate, ctx) {
  const matched = applySupersedes(buildCandidatePatterns(candidate, ctx));
  // 无番和 is a fallback that must survive dedup: add it only after
  // supersedes resolution, and only when no other non-flower fan remains.
  let hasOtherFan = false;
  for (const id of matched.keys()) {
    if (id !== 'wufanhe' && id !== 'huapai') {
      hasOtherFan = true;
      break;
    }
  }
  if (!hasOtherFan) matched.set('wufanhe', 1);

  let mainFan = 0;
  const patterns = [];
  for (const def of FAN_TABLE) {
    const count = matched.get(def.id) || 0;
    if (!count || def.id === 'huapai') continue;
    const entry = {
      id: def.id,
      name: def.name,
      base: def.fan,
      count,
      points: def.fan * count,
    };
    patterns.push(entry);
    mainFan += entry.points;
  }
  return { patterns, mainFan, matched };
}

function enumerateCandidates(handTiles, melds) {
  const openCount = melds.length;
  const handCounts = countsFromTiles(handTiles);
  const candidates = [];
  const addStandard = (d, kind = 'standard', extra = {}) => {
    const openSets = melds.map(normalizeMeld);
    const concealedSets = d.sets.map(normalizeConcealedSet);
    candidates.push({
      kind,
      pair: d.pair,
      sets: [...openSets, ...concealedSets],
      ...extra,
    });
  };

  if (openCount === 0) {
    const counts = countsFromTiles(handTiles);
    if (isThirteenOrphans(counts, 0)) {
      candidates.push({ kind: 'thirteen_orphans', pair: undefined, sets: [] });
    }
    const sp = checkSevenPairs(counts, 0);
    if (sp.isSevenPairs) {
      candidates.push({
        kind: isLianQiDui(counts, 0) ? 'lian_qidui' : 'seven_pairs',
        pair: undefined,
        sets: [],
      });
    }
    if (isAllNotBy(counts, 0)) {
      candidates.push({ kind: isSevenStar(counts, 0) ? 'seven_star' : 'all_not_by', pair: undefined, sets: [] });
    }
  }

  for (const d of decomposeStandardWin(handCounts, 4 - openCount)) addStandard(d);

  if (openCount <= 1) {
    for (const d of findCombinationDragonDecompositions(handCounts, openCount)) {
      const openSets = melds.map(normalizeMeld);
      const extraSets = d.extraSets.map(normalizeConcealedSet);
      candidates.push({
        kind: 'combination_dragon',
        pair: d.pair,
        sets: [...openSets, ...d.sets.map((s) => ({ kind: 'special', tiles: s.tiles.slice(), concealed: true })), ...extraSets],
        extraSets,
      });
    }
  }
  return candidates;
}

function hasWinningShape(handTiles, melds) {
  if (handTiles.length + melds.length * 3 !== 14) return false;
  return canWinWithSpecials(handTiles, melds);
}

/**
 * Full 国标 scoring. Always returns a breakdown for a valid shape, even below
 * the 8-fan gate, so callers can show "未满8番" without re-scoring.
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
  isAfterFlower = false,
  winTile,
  seat = 0,
  dealer = 0,
  windRound = null,
  matchProgress = null,
  flowers = [],
  visibleCounts = null,
  visibleTiles = null,
  seatWind = null,
} = {}) {
  const hand = Array.isArray(handTiles) ? handTiles.slice() : [];
  if (!hasWinningShape(hand, melds)) return null;

  const allTiles = hand.slice();
  for (const m of melds) for (const t of m.tiles) allTiles.push(t);
  const allCounts = countsFromTiles(allTiles);
  const win = winTile !== undefined && winTile !== null ? winTile : hand[hand.length - 1];
  const flowerCount = Array.isArray(flowers) ? flowers.length : 0;

  let visible = visibleCounts || null;
  if (!visible && Array.isArray(visibleTiles)) visible = countsFromTiles(visibleTiles);
  let hejuezhang = false;
  if (visible && Number.isInteger(win)) {
    hejuezhang = (visible[win] || 0) >= 3;
  }

  const roundWind = windRound !== null && windRound !== undefined && Number.isFinite(Number(windRound))
    ? Number(windRound)
    : Number(matchProgress?.windRound) || 0;
  const resolvedSeatWind = Number.isInteger(seatWind)
    ? seatWind
    : ((Number(seat) || 0) - (Number(dealer) || 0) + 4) % 4;

  const isUniqueWait = (() => {
    if (!Number.isInteger(win)) return false;
    const idx = hand.indexOf(win);
    if (idx < 0) return false;
    const rest = hand.slice();
    rest.splice(idx, 1);
    const owned = countsFromTiles(rest);
    for (const m of melds) for (const t of m.tiles) owned[t] += 1;
    let waitCount = 0;
    for (let id = 0; id < TILE_KINDS; id += 1) {
      if (owned[id] >= 4) continue;
      if (hasWinningShape([...rest, id], melds)) {
        waitCount += 1;
        if (waitCount > 1) return false;
      }
    }
    return waitCount === 1;
  })();

  const ctx = {
    handTiles: hand,
    melds,
    allTiles,
    allCounts,
    winTile: win,
    isUniqueWait,
    ctxFlags: {
      seat: Number(seat) || 0,
      dealer: Number(dealer) || 0,
      windRound: roundWind,
      seatWind: resolvedSeatWind,
      isSelfDraw: Boolean(isSelfDraw),
      isGangFlower: Boolean(isGangFlower) && !isAfterFlower,
      isRobGang: Boolean(isRobGang),
      isLastDraw: Boolean(isLastDraw) || (Boolean(isSeaBottom) && Boolean(isSelfDraw) && !isAfterFlower && !isGangFlower),
      isLastDiscard: Boolean(isLastDiscard) || (Boolean(isSeaBottom) && !isSelfDraw),
      hejuezhang,
    },
  };

  const candidates = enumerateCandidates(hand, melds);
  if (candidates.length === 0) return null;

  let best = null;
  for (const candidate of candidates) {
    const scored = scoreCandidate(candidate, ctx);
    if (!best || scored.mainFan > best.mainFan || (scored.mainFan === best.mainFan && scored.patterns.length > best.patterns.length)) {
      best = scored;
    }
  }
  if (!best) return null;

  const mainFan = best.mainFan;
  const totalFan = mainFan + flowerCount;
  const meetsMinFan = mainFan >= MIN_FAN;
  const extras = flowerCount > 0
    ? [{ id: 'huapai', name: `花牌×${flowerCount}`, points: flowerCount }]
    : [];

  return {
    presetId: 'guobiao',
    patterns: best.patterns,
    baseTotal: totalFan,
    subtotal: totalFan,
    multiplier: 1,
    dealerBonus: 0,
    singlePayment: totalFan + BASE_POINT,
    mainFan,
    flowerFan: flowerCount,
    totalFan,
    fan: totalFan,
    minFan: MIN_FAN,
    meetsMinFan,
    eligible: meetsMinFan,
    isEligible: meetsMinFan,
    flowerCount,
    isSelfDraw: Boolean(isSelfDraw),
    isMenQing: isClosedMelds(melds),
    isGangFlower: ctx.ctxFlags.isGangFlower,
    isRobGang: Boolean(isRobGang),
    isSeaBottom: ctx.ctxFlags.isLastDraw,
    isLastDiscard: Boolean(isLastDiscard),
    isAfterFlower: Boolean(isAfterFlower),
    hejuezhang,
    seat: ctx.ctxFlags.seat,
    dealer: ctx.ctxFlags.dealer,
    roundWind,
    seatWind: resolvedSeatWind,
    winTile: win,
    extras,
  };
}

/** Shape + 8-fan gate used by the engine, UI and AI. */
export function canWin(handTiles, melds = [], ctx = {}) {
  if (!hasWinningShape(handTiles, melds)) return false;
  const bd = scoreWin({ ...ctx, handTiles, melds });
  return Boolean(bd && bd.meetsMinFan);
}

export function getTenpaiWaitsGuobiao(handTiles, melds = [], ctx = {}) {
  const openCount = melds.length;
  if (handTiles.length + openCount * 3 !== 13) return [];
  const owned = countsFromTiles(handTiles);
  for (const m of melds) for (const t of m.tiles) owned[t] += 1;
  const waits = [];
  const cleanCtx = {
    ...ctx,
    isLastDiscard: false,
    isLastDraw: false,
    isSeaBottom: false,
    isGangFlower: false,
    isRobGang: false,
  };
  for (let id = 0; id < TILE_KINDS; id += 1) {
    if (owned[id] >= 4) continue;
    const trial = [...handTiles, id];
    const discardBd = scoreWin({ ...cleanCtx, handTiles: trial, melds, winTile: id, isSelfDraw: false });
    const selfBd = scoreWin({ ...cleanCtx, handTiles: trial, melds, winTile: id, isSelfDraw: true });
    if ((discardBd && discardBd.meetsMinFan) || (selfBd && selfBd.meetsMinFan)) waits.push(id);
  }
  return waits;
}

export const GUOBIAO_PATTERN_DESCRIPTIONS = Object.fromEntries(FAN_TABLE.map((p) => [p.id, p.description]));

function guidePatterns() {
  return FAN_TABLE.map((p) => ({
    id: p.id,
    name: p.name,
    base: p.fan,
    group: p.group,
    supersedes: p.supersedes.slice(),
    description: p.description,
  }));
}

function supersedesLabel(pattern) {
  if (!Array.isArray(pattern.supersedes) || pattern.supersedes.length === 0) return '';
  const names = pattern.supersedes.map((id) => FAN_BY_ID.get(id)?.name || id).join('、');
  return `不叠加：${names}`;
}

export const settlement = {
  basePoint: BASE_POINT,
  minFan: MIN_FAN,
  selfDraw({ winnerSeat, dealer, breakdown }) {
    const amount = breakdown.totalFan + BASE_POINT;
    const transfers = [];
    const scoreDeltas = [0, 0, 0, 0];
    for (let payer = 0; payer < 4; payer += 1) {
      if (payer === winnerSeat) continue;
      transfers.push({ from: payer, to: winnerSeat, amount });
      scoreDeltas[payer] -= amount;
      scoreDeltas[winnerSeat] += amount;
    }
    return { transfers, scoreDeltas };
  },
  discardWin({ loserSeat, dealer, winners }) {
    const transfers = [];
    const scoreDeltas = [0, 0, 0, 0];
    for (const w of winners) {
      const amount = w.breakdown.totalFan + BASE_POINT;
      for (let payer = 0; payer < 4; payer += 1) {
        if (payer === w.seat) continue;
        const pay = payer === loserSeat ? amount : BASE_POINT;
        transfers.push({ from: payer, to: w.seat, amount: pay });
        scoreDeltas[payer] -= pay;
        scoreDeltas[w.seat] += pay;
      }
    }
    return { transfers, scoreDeltas };
  },
};

export const preset = {
  id: 'guobiao',
  name: '国标麻将',
  shortName: '国标',
  icon: '🏆',
  subtitle: '144张含花 · 81番 · 8番起胡 · 国标算分',
  initialScore: INITIAL_SCORE_GUOBIAO,
  deck: {
    totalTiles: TOTAL_TILES_WITH_FLOWERS,
    tileKinds: TILE_KINDS,
    flowerTiles: FLOWER_TILES,
    hasFlowers: true,
    withFlowers: true,
    createDeck: () => createFullDeck({ withFlowers: true }),
    shuffle: (seed) => shuffleDeck(seed, { withFlowers: true }),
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
    { type: 'START_NEXT_ROUND', label: '下一局', phase: 'round_over' },
    { type: 'RESET_MATCH', label: '重置战绩', phase: 'round_over' },
  ],
  canWin,
  settlement,
  scoring: {
    scoreWin,
    scoreCap: null,
    minFan: MIN_FAN,
    basePoint: BASE_POINT,
    patternTable: FAN_TABLE,
    getTenpaiWaits: getTenpaiWaitsGuobiao,
    settlement,
  },
  aiPolicy: {
    defaultBudgetMs: 20,
    hardCeilingMs: 20,
    topCandidates: 4,
    minFan: MIN_FAN,
    fanAware: true,
    preserveMenQing: false,
    missingSuitBonus: false,
    targetPatterns: [
      'qingyise', 'hunyise', 'pengpenghu', 'qidui', 'sansesantongshun',
      'qinglong', 'duanyao', 'quanfengke', 'menfengke', 'jianke',
    ],
  },
  guide: {
    title: '国标麻将 · 81番速查',
    tutorial: {
      title: '国标新手教程：从小屁胡到 8 番',
      lead: '你已经在「小屁胡」里滚瓜烂熟？国标只多一道门槛：主番 ≥ 8 番。',
      core: {
        title: '一图流：国标和大众最大的区别',
        text: '大众能小屁胡 → 国标必须主番 ≥ 8 番才让胡！花牌(+1)只加钱，不计入 8 番门槛（+1 分/张）。',
        compare: [
          { label: '大众', value: '小屁胡也能胡', tone: 'muted' },
          { label: '国标', value: '主番 ≥ 8 番才让胡', tone: 'good' },
          { label: '花牌', value: '+1 分/张 · 不进 8 番门槛', tone: 'warn' },
        ],
      },
      steps: [
        {
          n: '1',
          title: '开局先定方向，别乱吃碰成小屁胡',
          text: '摸完 13 张牌先扫一眼：哪门数牌最多就往混一色(6)/清一色(24)靠；对子多就走碰碰胡(6)或七对(24)；顺子齐就冲清龙(16)/花龙(8)。',
          note: '不知道怎么选？开顶栏「参谋:开」，系统会实时提醒你打哪张、往哪凑。',
        },
        {
          n: '2',
          title: '盯紧中发白与门风/圈风，白赚 2 番',
          text: '碰出红中/发财/白板直接 +2 番（箭刻）；碰出自己门风或当前圈风也各 +2 番，跟碰碰胡/混一色一拼立马过 8 番！',
          note: '摸到春夏秋冬/梅兰竹菊花牌会自动补牌，每张结算 +1 番，但不算进 8 番门槛。',
        },
        {
          n: '3',
          title: '看懂「听」与「差番」，算清底分 8',
          text: '手牌带「听」角标代表打掉它不仅听牌而且已够 8 番；如果提示「差番」，说明牌型已听但番数不够，要换张凑高番或保门清。',
          note: '点炮胡时点炮者付（总番+8），另两家也各付底分 8；自摸时三家各付（总番+8）。',
        },
      ],
      formulas: [
        {
          tag: '① 最稳起手',
          title: '混一色 6 + 门清 2',
          formula: '混一色 6 + 门清 2 = 8 番',
          body: '选一门数牌（万/条/筒）做到底，再留 1～2 组字牌。全程不吃不碰，等别人点炮或自摸。',
          tiles: tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 东 东 东 南 南'),
          note: '自摸时为「混一色 6 + 不求人 4 = 10 番」（门清自摸直接计不求人，混一色不再叠加缺一门）。',
        },
        {
          tag: '② 最无脑碰',
          title: '碰碰胡 6 + 箭刻 2',
          formula: '碰碰胡 6 + 箭刻 2 = 8 番',
          body: '见对子就碰，优先把中/发/白碰成一组。四组刻子 + 一对将，哪怕全副露也够 8 番。',
          tiles: tilesFromCodes('1W 1W 1W 4W 4W 4W 7T 7T 7T 中 中 中 9B 9B'),
          note: '箭刻 = 中/发/白任意一组刻子或杠；碰出中发白后，胡牌自动带 2 番。缺一门、幺九刻等还会额外加番。',
        },
        {
          tag: '③ 顺子免碰',
          title: '清龙 16 / 花龙 8 / 三色三同顺 8',
          formula: '清龙 16 番 · 花龙 8 番 · 三色三同顺 8 番',
          body: '不想碰牌就做顺子：同门 123+456+789 是清龙；三门各 123/456/789 是花龙；三门同一条顺子是三色三同顺。',
          tiles: tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2W 3W 4W 5B 5B'),
          note: '上例清龙：同门 123、456、789 各一组，再补 234 万 + 五筒将，16 番直接越过门槛。',
        },
        {
          tag: '④ 小番拼盘',
          title: '把「小屁胡」拆成 8 番',
          formula: '断幺 2 + 一般高 1 + 喜相逢 1 + 缺门 1 + 单钓将 1 + 门清 2 = 8 番',
          body: '全打 2～8、缺一门、不要字牌，再留两组相同顺子和一组异门同顺；小番也能稳稳凑够 8 番。',
          tiles: tilesFromCodes('2W 2W 2W 3W 3W 4W 4W 5W 5W 3T 4T 5T 8T 8T'),
          note: '上例：2 万刻 + 345 万两副（一般高）+ 345 条（喜相逢）+ 8 条将；和 8 条，断幺不再加计无字，正好 8 番。',
        },
      ],
      pitfalls: [
        { n: '①', text: '花牌会自动补牌并 +1 分/张，但只算支付番，绝不能拿来凑 8 番门槛。' },
        { n: '②', text: '别人打出第 4 张绝张时，胡牌白送「和绝张」4 番；看到场上已现 3 张，别放过。' },
        { n: '③', text: '左下角「听」只提示够 8 番的听口；出现「差番」说明牌型已听但番数不够，先做混一色/碰碰胡/清龙或留门清。' },
      ],
    },
    formula: '自摸：其余3家各付（总番+8）；点炮/抢杠：点炮者付（总番+8），另两家各付8（各家独立结算）',
    multipliers: [
      '8番起胡：花牌不计入8番门槛',
      '花牌 1番/张：计入支付番数',
      '底分 8：自摸/点炮统一加底分',
      '庄家不另加分：连庄只推进局顺与本场标记',
    ],
    extras: [
      '圈风=当前 windRound（东/南）；门风=(座次-庄家+4)%4',
      '和绝张：牌河+明副露已有3张，胡最后1张',
      '一炮多响（本卡带自定义规则）：各胡家独立按自身总番收付，分数严格零和',
      '妙手回春=自摸最后一张非花牌；海底捞月=胡最后一张弃牌',
      '补花后胡牌按自摸计，不与杠上开花叠加',
    ],
    patterns: guidePatterns(),
    groups: FAN_GROUPS,
    groupCounts: FAN_GROUP_COUNTS,
    describeSupersedes: supersedesLabel,
  },
};

export default preset;
export const guobiaoPreset = preset;
export { calculateGuobiaoShanten };
