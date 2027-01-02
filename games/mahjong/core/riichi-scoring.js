/**
 * Riichi (日本立直麻将) scoring: yaku, yakuman, fu, dora and payments.
 *
 * Pure data in / plain object out. The engine is responsible for gates
 * (yaku >= 1, furiten) and for moving points; this module only answers
 * "what does this winning hand score".
 */

const query = new URL(import.meta.url).search;
const {
  TILE_KINDS,
  tileSuit,
  tileRank,
  isNumberTile,
  isHonorTile,
  isDragonTile,
  countsFromTiles,
  sortTiles,
  tileName,
} = await import(new URL(`../tiles.js${query}`, import.meta.url).href);
const {
  isThirteenOrphans,
  checkSevenPairs,
  decomposeStandardWin,
} = await import(new URL(`./shanten.js${query}`, import.meta.url).href);
const {
  doraTilesFromIndicators,
  getSeatWind,
  getRoundWind,
  WIND_TILES,
  getFuritenTypes,
} = await import(new URL(`./riichi.js${query}`, import.meta.url).href);

export const RIICHI_MIN_YAKU = 1;

export const YAKU_DEFS = {
  riichi: { name: '立直', han: 1 },
  double_riichi: { name: '两立直', han: 2 },
  ippatsu: { name: '一发', han: 1 },
  tsumo: { name: '门前清自摸和', han: 1 },
  tanyao: { name: '断幺九', han: 1 },
  yakuhai: { name: '役牌', han: 1 },
  pinfu: { name: '平和', han: 1 },
  iipeikou: { name: '一杯口', han: 1 },
  chankan: { name: '抢杠', han: 1 },
  rinshan: { name: '岭上开花', han: 1 },
  haitei: { name: '海底摸月', han: 1 },
  houtei: { name: '河底捞鱼', han: 1 },
  chiitoitsu: { name: '七对子', han: 2 },
  chanta: { name: '混全带幺九', han: 2, openHan: 1 },
  ittsuu: { name: '一气通贯', han: 2, openHan: 1 },
  sanshoku_doujun: { name: '三色同顺', han: 2, openHan: 1 },
  sanshoku_doukou: { name: '三色同刻', han: 2 },
  toitoi: { name: '对对和', han: 2 },
  sanankou: { name: '三暗刻', han: 2 },
  sankantsu: { name: '三杠子', han: 2 },
  shousangen: { name: '小三元', han: 2 },
  honroutou: { name: '混老头', han: 2 },
  honitsu: { name: '混一色', han: 3, openHan: 2 },
  junchan: { name: '纯全带幺九', han: 3, openHan: 2 },
  ryanpeikou: { name: '二杯口', han: 3 },
  chinitsu: { name: '清一色', han: 6, openHan: 5 },
  kokushi: { name: '国士无双', han: 13, yakuman: true },
  suuankou: { name: '四暗刻', han: 13, yakuman: true },
  daisangen: { name: '大三元', han: 13, yakuman: true },
  tsuuiisou: { name: '字一色', han: 13, yakuman: true },
  ryuuiisou: { name: '绿一色', han: 13, yakuman: true },
  chinroutou: { name: '清老头', han: 13, yakuman: true },
  daisuushii: { name: '大四喜', han: 13, yakuman: true },
  shousuushii: { name: '小四喜', han: 13, yakuman: true },
  suukantsu: { name: '四杠子', han: 13, yakuman: true },
  chuuren: { name: '九莲宝灯', han: 13, yakuman: true },
};

const GREEN_TILES = new Set([10, 11, 12, 14, 16, 32]);

export const RIICHI_PATTERN_TABLE = Object.entries(YAKU_DEFS).map(([id, def]) => ({
  id,
  name: def.name,
  base: def.han,
  yakuman: Boolean(def.yakuman),
  description: yakuDescription(id),
}));

function yakuDescription(id) {
  const map = {
    riichi: '门清听牌后宣言，交 1000 点供托',
    double_riichi: '第一巡无人鸣牌即立直',
    ippatsu: '立直后一巡内和牌且无人鸣牌',
    tsumo: '门清状态自摸和牌',
    tanyao: '全部由 2~8 的数牌组成',
    yakuhai: '中/发/白、门风或场风的刻子/杠（每组 1 番）',
    pinfu: '门清四顺子 + 非役牌将 + 两面听',
    iipeikou: '门清两组完全相同的顺子',
    chankan: '抢别家补杠的牌和牌',
    rinshan: '杠后从岭上牌自摸',
    haitei: '摸到牌墙最后一张自摸',
    houtei: '别家打出最后一张牌时荣和',
    chiitoitsu: '门清七个对子，固定 25 符',
    chanta: '每组牌与将牌都含幺九或字牌（含字牌）',
    ittsuu: '同花色 123+456+789',
    sanshoku_doujun: '三种花色同序顺子',
    sanshoku_doukou: '三种花色同数字刻子',
    toitoi: '四组刻子/杠 + 一对将',
    sanankou: '三组暗刻/暗杠',
    sankantsu: '三组杠',
    shousangen: '两组箭牌刻子 + 箭牌将',
    honroutou: '全部由幺九与字牌组成',
    honitsu: '单一数牌花色 + 字牌',
    junchan: '每组牌与将牌都含 1/9，且无字牌',
    ryanpeikou: '门清两组一杯口',
    chinitsu: '全部同一数牌花色',
    kokushi: '13 种幺九字牌各 1 张 + 其中 1 种成对',
    suuankou: '四组暗刻/暗杠',
    daisangen: '中发白三组刻子/杠',
    tsuuiisou: '全部由字牌组成',
    ryuuiisou: '全部由绿发与 2/3/4/6/8 条组成',
    chinroutou: '全部由 1/9 数牌组成',
    daisuushii: '东南西北四组刻子/杠',
    shousuushii: '三组风刻 + 风牌将',
    suukantsu: '四组杠',
    chuuren: '门清同一花色 1112345678999 + 任意一张',
  };
  return map[id] || '';
}

function yaku(id, hanOverride = null) {
  const def = YAKU_DEFS[id];
  return { id, name: def.name, han: hanOverride === null ? def.han : hanOverride, base: hanOverride === null ? def.han : hanOverride, yakuman: Boolean(def.yakuman) };
}

function meldToSet(meld) {
  const kan = meld.type === 'ming_gang' || meld.type === 'bu_gang' || meld.type === 'an_gang';
  return {
    kind: kan ? 'kan' : meld.type === 'chi' ? 'chi' : 'pong',
    tiles: meld.tiles.slice(),
    concealed: meld.type === 'an_gang',
  };
}

function allTilesOf(handTiles, melds) {
  const all = handTiles.slice();
  for (const m of melds) for (const t of m.tiles) all.push(t);
  return all;
}

function pairIsValue(pair, ctx) {
  if (isDragonTile(pair)) return true;
  if (!WIND_TILES.includes(pair)) return false;
  return pair === ctx.seatWind || pair === ctx.roundWind;
}

function isTerminalOrHonor(tile) {
  return isHonorTile(tile) || tileRank(tile) === 1 || tileRank(tile) === 9;
}

function setContainsTerminalOrHonor(set) {
  return set.tiles.some(isTerminalOrHonor);
}

function waitInfo(pair, sets, winTile, waitTarget = null) {
  if (waitTarget?.type === 'pair') return { type: 'tanki', fu: 2 };
  if (waitTarget?.type === 'handSet') {
    const targetSet = sets[waitTarget.setIndex];
    if (targetSet && targetSet.tiles.includes(winTile)) {
      if (targetSet.kind === 'chi') {
        const tiles = sortTiles(targetSet.tiles);
        const idx = tiles.indexOf(winTile);
        if (idx === 1) return { type: 'kanchan', fu: 2 };
        const low = tiles[0];
        const high = tiles[2];
        if ((low % 9 === 0 && winTile === high) || (high % 9 === 8 && winTile === low)) {
          return { type: 'penchan', fu: 2 };
        }
        return { type: 'ryanmen', fu: 0 };
      }
      return { type: 'shanpon', fu: 0 };
    }
  }
  if (pair === winTile) return { type: 'tanki', fu: 2 };
  for (const set of sets) {
    if (!set.tiles.includes(winTile)) continue;
    if (set.kind === 'chi') {
      const tiles = sortTiles(set.tiles);
      const idx = tiles.indexOf(winTile);
      if (idx === 1) return { type: 'kanchan', fu: 2 };
      const low = tiles[0];
      const high = tiles[2];
      if ((low % 9 === 0 && winTile === high) || (high % 9 === 8 && winTile === low)) {
        return { type: 'penchan', fu: 2 };
      }
      return { type: 'ryanmen', fu: 0 };
    }
    return { type: 'shanpon', fu: 0 };
  }
  return { type: 'other', fu: 0 };
}

function detectCommonYaku(allTiles, pair, sets, ctx, menzen, wait = null) {
  const out = [];
  const suits = new Set();
  let honors = 0;
  let simples = 0;
  let terminalsOrHonors = 0;
  let allGreen = true;
  for (const tile of allTiles) {
    if (isHonorTile(tile)) honors += 1;
    else {
      suits.add(tileSuit(tile));
      if (tileRank(tile) >= 2 && tileRank(tile) <= 8) simples += 1;
    }
    if (isTerminalOrHonor(tile)) terminalsOrHonors += 1;
    if (!GREEN_TILES.has(tile)) allGreen = false;
  }
  const allSimple = honors === 0 && simples === allTiles.length;
  if (allSimple) out.push(yaku('tanyao'));

  // Yakuhai triplets / kans (double wind counts twice).
  for (const set of sets) {
    if (set.kind === 'chi') continue;
    const tile = set.tiles[0];
    if (isDragonTile(tile)) out.push({ ...yaku('yakuhai', 1), name: `役牌·${tileName(tile)}` });
    else if (WIND_TILES.includes(tile)) {
      if (tile === ctx.seatWind) out.push({ ...yaku('yakuhai', 1), name: `役牌·自风${tileName(tile)}` });
      if (tile === ctx.roundWind) out.push({ ...yaku('yakuhai', 1), name: `役牌·场风${tileName(tile)}` });
    }
  }

  // Pinfu (closed, all sequences, non-value pair, ryanmen wait).
  if (menzen && sets.every((s) => s.kind === 'chi') && !pairIsValue(pair, ctx)) {
    const w = wait || waitInfo(pair, sets, ctx.winTile);
    if (w.type === 'ryanmen') out.push(yaku('pinfu'));
  }

  // Iipeikou / ryanpeikou from identical sequences.
  const seqCounts = new Map();
  for (const set of sets) {
    if (set.kind !== 'chi') continue;
    const key = sortTiles(set.tiles).join(',');
    seqCounts.set(key, (seqCounts.get(key) || 0) + 1);
  }
  let identicalPairs = 0;
  for (const n of seqCounts.values()) identicalPairs += Math.floor(n / 2);
  if (menzen) {
    if (identicalPairs >= 2) out.push(yaku('ryanpeikou'));
    else if (identicalPairs === 1) out.push(yaku('iipeikou'));
  }

  // Sanshoku doujun.
  const chiKeys = new Set(sets.filter((s) => s.kind === 'chi').map((s) => sortTiles(s.tiles).join(',')));
  for (let start = 1; start <= 7; start += 1) {
    const has = [0, 1, 2].every((suit) => chiKeys.has([suit * 9 + start - 1, suit * 9 + start, suit * 9 + start + 1].join(',')));
    if (has) {
      const def = YAKU_DEFS.sanshoku_doujun;
      out.push(yaku('sanshoku_doujun', menzen ? def.han : def.openHan));
      break;
    }
  }

  // Ittsuu.
  for (let suit = 0; suit < 3; suit += 1) {
    const base = suit * 9;
    const needed = [[base, base + 1, base + 2], [base + 3, base + 4, base + 5], [base + 6, base + 7, base + 8]];
    if (needed.every((seq) => chiKeys.has(seq.join(',')))) {
      const def = YAKU_DEFS.ittsuu;
      out.push(yaku('ittsuu', menzen ? def.han : def.openHan));
      break;
    }
  }

  // Chanta / junchan (must contain at least one sequence; all-triplet hands score honroutou instead).
  const pairTerminalHonor = isTerminalOrHonor(pair);
  const hasSequence = sets.some((s) => s.kind === 'chi');
  const everySet = sets.every(setContainsTerminalOrHonor) && pairTerminalHonor;
  if (everySet && sets.length > 0 && hasSequence) {
    if (honors > 0) {
      const def = YAKU_DEFS.chanta;
      out.push(yaku('chanta', menzen ? def.han : def.openHan));
    } else {
      const def = YAKU_DEFS.junchan;
      out.push(yaku('junchan', menzen ? def.han : def.openHan));
    }
  }

  // Toitoi / sanankou / sankantsu / shousangen / honroutou.
  const pongs = sets.filter((s) => s.kind !== 'chi');
  if (pongs.length === sets.length && sets.length > 0) out.push(yaku('toitoi'));
  const concealedTriplets = pongs.filter((s) => s.concealed).length;
  if (concealedTriplets >= 3) out.push(yaku('sanankou'));
  const kans = sets.filter((s) => s.kind === 'kan').length;
  if (kans >= 3) out.push(yaku('sankantsu'));
  const dragonSets = pongs.filter((s) => isDragonTile(s.tiles[0])).length;
  if (dragonSets === 2 && isDragonTile(pair)) out.push(yaku('shousangen'));
  if (terminalsOrHonors === allTiles.length && pongs.length === sets.length) out.push(yaku('honroutou'));

  // Sanshoku doukou.
  for (let rank = 1; rank <= 9; rank += 1) {
    const ids = [rank - 1, rank + 8, rank + 17];
    if (ids.every((id) => pongs.some((s) => s.tiles[0] === id))) {
      out.push(yaku('sanshoku_doukou'));
      break;
    }
  }

  // Honitsu / chinitsu.
  if (suits.size === 1) {
    if (honors > 0) {
      const def = YAKU_DEFS.honitsu;
      out.push(yaku('honitsu', menzen ? def.han : def.openHan));
    } else {
      const def = YAKU_DEFS.chinitsu;
      out.push(yaku('chinitsu', menzen ? def.han : def.openHan));
    }
  }

  return { yaku: out, allGreen, allHonor: honors === allTiles.length, allTerminal: terminalsOrHonors === allTiles.length && honors === 0, suits, honors };
}

function detectYakuman({ pair, sets, allTiles, menzen, ctx, common }) {
  const out = [];
  const pongs = sets.filter((s) => s.kind !== 'chi');
  const dragonSets = pongs.filter((s) => isDragonTile(s.tiles[0])).length;
  const windSets = pongs.filter((s) => WIND_TILES.includes(s.tiles[0])).length;
  const concealedTriplets = pongs.filter((s) => s.concealed).length;
  const kans = sets.filter((s) => s.kind === 'kan').length;

  if (dragonSets === 3) out.push(yaku('daisangen'));
  if (common.allHonor) out.push(yaku('tsuuiisou'));
  if (common.allGreen) out.push(yaku('ryuuiisou'));
  if (common.allTerminal) out.push(yaku('chinroutou'));
  if (windSets === 4) out.push(yaku('daisuushii'));
  else if (windSets === 3 && WIND_TILES.includes(pair)) out.push(yaku('shousuushii'));
  if (concealedTriplets === 4) out.push(yaku('suuankou'));
  if (kans === 4) out.push(yaku('suukantsu'));
  if (
    menzen &&
    sets.every((s) => s.kind !== 'kan') &&
    allTiles.length === 14 &&
    common.suits.size === 1 &&
    common.honors === 0
  ) {
    const counts = countsFromTiles(allTiles);
    const suit = [...common.suits][0];
    const base = suit * 9;
    const required = [3, 1, 1, 1, 1, 1, 1, 1, 3];
    const ok = required.every((minCount, i) => counts[base + i] >= minCount);
    if (ok) out.push(yaku('chuuren'));
  }
  // ctx-driven situational yaku handled by caller; yakuman detection only shape.
  return out;
}

function computeFu({ kind, pair, sets, ctx, menzen, wait }) {
  if (kind === 'chiitoi') return { fu: 25, details: [{ label: '七对子固定', fu: 25 }], waitType: 'other' };
  const details = [{ label: '底符', fu: 20 }];
  let fu = 20;
  if (ctx.isSelfDraw && !(menzen && sets.every((s) => s.kind === 'chi') && !pairIsValue(pair, ctx) && wait.type === 'ryanmen')) {
    fu += 2;
    details.push({ label: '自摸', fu: 2 });
  } else if (!ctx.isSelfDraw && menzen) {
    fu += 10;
    details.push({ label: '门清荣和', fu: 10 });
  }
  if (wait.fu > 0) {
    fu += wait.fu;
    details.push({ label: wait.type === 'tanki' ? '单骑听' : wait.type === 'kanchan' ? '嵌张听' : '边张听', fu: wait.fu });
  }
  if (isDragonTile(pair)) {
    fu += 2;
    details.push({ label: '箭牌将', fu: 2 });
  }
  if (WIND_TILES.includes(pair)) {
    if (pair === ctx.roundWind) {
      fu += 2;
      details.push({ label: '场风将', fu: 2 });
    }
    if (pair === ctx.seatWind) {
      fu += 2;
      details.push({ label: '自风将', fu: 2 });
    }
  }
  for (const set of sets) {
    if (set.kind === 'chi') continue;
    const terminalHonor = isTerminalOrHonor(set.tiles[0]);
    let base = terminalHonor ? 4 : 2;
    if (set.kind === 'kan') base *= 4;
    if (set.concealed) base *= 2;
    fu += base;
    details.push({ label: `${set.concealed ? '暗' : '明'}${set.kind === 'kan' ? '杠' : '刻'}`, fu: base });
  }
  const pinfu = menzen && sets.every((s) => s.kind === 'chi') && !pairIsValue(pair, ctx) && wait.type === 'ryanmen';
  if (pinfu) return { fu: ctx.isSelfDraw ? 20 : 30, details: [{ label: ctx.isSelfDraw ? '平和自摸' : '平和荣和', fu: ctx.isSelfDraw ? 20 : 30 }], waitType: wait.type };
  if (fu === 20 && !menzen) fu = 30;
  const rounded = Math.ceil(fu / 10) * 10;
  return { fu: rounded, details, waitType: wait.type, rawFu: fu };
}

function limitForHan(han) {
  if (han >= 13) return { name: '役满', base: 8000 };
  if (han >= 11) return { name: '三倍满', base: 6000 };
  if (han >= 8) return { name: '倍满', base: 4000 };
  if (han >= 6) return { name: '跳满', base: 3000 };
  if (han >= 5) return { name: '满贯', base: 2000 };
  return null;
}

function ceil100(n) {
  return Math.ceil(n / 100) * 100;
}

function computePayments({ basePoints, winnerSeat, dealer, honba, isSelfDraw, limitName, yakumanCount }) {
  const bySeat = [0, 0, 0, 0];
  let total = 0;
  if (isSelfDraw) {
    if (winnerSeat === dealer) {
      for (let s = 0; s < 4; s += 1) {
        if (s === winnerSeat) continue;
        bySeat[s] = ceil100(basePoints * 2) + honba * 100;
        total += bySeat[s];
      }
    } else {
      for (let s = 0; s < 4; s += 1) {
        if (s === winnerSeat) continue;
        bySeat[s] = (s === dealer ? ceil100(basePoints * 2) : ceil100(basePoints)) + honba * 100;
        total += bySeat[s];
      }
    }
  } else {
    total = ceil100(basePoints * (winnerSeat === dealer ? 6 : 4)) + honba * 300;
    bySeat[winnerSeat] = total;
  }
  return {
    type: isSelfDraw ? 'tsumo' : 'ron',
    basePoints,
    limitName: limitName || null,
    yakumanCount: yakumanCount || 0,
    honba,
    total,
    bySeat,
  };
}

function evaluateStandard({ pair, sets, ctx, allTiles, openMelds, waitTarget = null }) {
  // Mark the ron-completed triplet as open; an an-kan is always concealed.
  let marked = false;
  const evaluatedSets = sets.map((set, idx) => {
    const copy = { ...set, tiles: set.tiles.slice() };
    if (!ctx.isSelfDraw) {
      if (waitTarget) {
        if (waitTarget.type === 'handSet' && waitTarget.setIndex === idx && copy.kind === 'pong') {
          copy.concealed = false;
        }
      } else if (!marked && copy.kind === 'pong' && copy.tiles[0] === ctx.winTile && pair !== ctx.winTile) {
        copy.concealed = false;
        marked = true;
      }
    }
    return copy;
  });
  const menzen = openMelds.every((m) => m.type === 'an_gang');
  const wait = waitInfo(pair, evaluatedSets, ctx.winTile, waitTarget);
  const common = detectCommonYaku(allTiles, pair, evaluatedSets, ctx, menzen, wait);
  const yakuman = detectYakuman({ pair, sets: evaluatedSets, allTiles, menzen, ctx, common });
  const fu = computeFu({ kind: 'standard', pair, sets: evaluatedSets, ctx, menzen, wait });
  return { kind: 'standard', pair, sets: evaluatedSets, menzen, wait, yaku: common.yaku, yakuman, fu: fu.fu, fuDetails: fu.details, waitType: wait.type };
}

function evaluateSevenPairs({ handTiles, allTiles, ctx, openMelds, menzen }) {
  const counts = countsFromTiles(handTiles);
  const sp = checkSevenPairs(counts, openMelds.length);
  if (!sp.isSevenPairs || sp.isLuxury) return null;
  const yakuList = [yaku('chiitoitsu')];
  const suits = new Set();
  let honors = 0;
  for (const t of allTiles) {
    if (isHonorTile(t)) honors += 1;
    else suits.add(tileSuit(t));
  }
  if (honors === 0 && allTiles.every((t) => tileRank(t) >= 2 && tileRank(t) <= 8)) yakuList.push(yaku('tanyao'));
  if (allTiles.every((t) => isTerminalOrHonor(t))) yakuList.push(yaku('honroutou'));
  if (suits.size === 1) {
    yakuList.push(yaku(honors > 0 ? 'honitsu' : 'chinitsu', honors > 0 ? 3 : 6));
  }
  const yakuman = [];
  if (allTiles.every(isHonorTile)) yakuman.push(yaku('tsuuiisou'));
  if (allTiles.every((t) => GREEN_TILES.has(t))) yakuman.push(yaku('ryuuiisou'));
  if (allTiles.every((t) => isTerminalOrHonor(t) && !isHonorTile(t))) yakuman.push(yaku('chinroutou'));
  return { kind: 'chiitoi', pair: null, sets: [], menzen: true, wait: { type: 'other', fu: 0 }, waitType: 'other', yaku: yakuList, yakuman, fu: 25, fuDetails: [{ label: '七对子固定', fu: 25 }] };
}

function addSituationalYaku(list, ctx) {
  const out = [];
  if (ctx.doubleRiichi) out.push(yaku('double_riichi'));
  else if (ctx.riichi) out.push(yaku('riichi'));
  if (ctx.ippatsu && (ctx.riichi || ctx.doubleRiichi)) out.push(yaku('ippatsu'));
  if (ctx.isSelfDraw && ctx.menzen) out.push(yaku('tsumo'));
  if (ctx.isRobGang) out.push(yaku('chankan'));
  if (ctx.isGangFlower) out.push(yaku('rinshan'));
  if (ctx.isSelfDraw && ctx.isSeaBottom) out.push(yaku('haitei'));
  if (!ctx.isSelfDraw && ctx.isLastDiscard) out.push(yaku('houtei'));
  return out;
}

export function scoreRiichiWin({
  handTiles,
  melds = [],
  winTile,
  isSelfDraw = false,
  isGangFlower = false,
  isRobGang = false,
  isSeaBottom = false,
  isLastDiscard = false,
  isWinnerDealer = false,
  isPayerDealer = false,
  seat = 0,
  dealer = 0,
  roundWind = null,
  matchProgress = null,
  honba = 0,
  riichiSticks = 0,
  riichi = false,
  doubleRiichi = false,
  ippatsu = false,
  doraIndicators = null,
  uraIndicators = null,
  redCount = 0,
  redFiveEnabled = true,
  redFives = null,
  doraRevealed = null,
  ...rest
} = {}) {
  if (!Array.isArray(handTiles) || !Array.isArray(melds)) return null;
  const openCount = melds.length;
  if (handTiles.length + openCount * 3 !== 14) return null;
  const counts = countsFromTiles(handTiles);
  for (let id = 0; id < TILE_KINDS; id += 1) if (counts[id] > 4) return null;
  const allTiles = allTilesOf(handTiles, melds);
  const menzen = melds.every((m) => m.type === 'an_gang');
  const roundWindValue = roundWind !== null ? roundWind : getRoundWind(matchProgress);
  const ctx = {
    isSelfDraw,
    isGangFlower,
    isRobGang,
    isSeaBottom,
    isLastDiscard,
    winTile: winTile !== undefined ? winTile : handTiles[handTiles.length - 1],
    seat,
    dealer,
    seatWind: getSeatWind(seat, dealer),
    roundWind: roundWindValue,
    riichi,
    doubleRiichi,
    ippatsu,
    menzen,
    redFiveEnabled,
    redFives,
  };
  if (ctx.winTile === undefined || ctx.winTile === null || !countsFromTiles([ctx.winTile])[ctx.winTile]) {
    // A caller may pass a winTile that is already represented in handTiles; both
    // shapes are accepted, the hand count stays authoritative.
  }

  const candidates = [];
  if (openCount === 0 && isThirteenOrphans(counts, 0)) {
    candidates.push({ kind: 'kokushi', pair: null, sets: [], menzen: true, wait: { type: 'other', fu: 0 }, waitType: 'other', yaku: [], yakuman: [yaku('kokushi')], fu: 0, fuDetails: [] });
  }
  const sp = evaluateSevenPairs({ handTiles, allTiles, ctx, openMelds: melds, menzen });
  if (sp) candidates.push(sp);
  const openSets = melds.map(meldToSet);
  for (const d of decomposeStandardWin(counts, 4 - openCount)) {
    const sets = [...openSets, ...d.sets.map((s) => ({ kind: s.type, tiles: s.tiles.slice(), concealed: true }))];
    const waitTargets = [];
    if (d.pair === ctx.winTile) waitTargets.push({ type: 'pair' });
    for (let i = 0; i < d.sets.length; i += 1) {
      if (d.sets[i].tiles.includes(ctx.winTile)) {
        waitTargets.push({ type: 'handSet', setIndex: openSets.length + i });
      }
    }
    if (waitTargets.length === 0) waitTargets.push(null);
    for (const waitTarget of waitTargets) {
      candidates.push(evaluateStandard({
        pair: d.pair,
        sets,
        ctx,
        allTiles,
        openMelds: melds,
        waitTarget,
      }));
    }
  }

  if (candidates.length === 0) return null;

  const revealed = doraRevealed !== null
    ? doraRevealed
    : (Array.isArray(doraIndicators) ? doraIndicators.length : (Array.isArray(uraIndicators) ? uraIndicators.length : 1));
  const doraList = Array.isArray(doraIndicators) ? doraIndicators : [];
  const uraList = Array.isArray(uraIndicators) ? uraIndicators : [];
  const doraCounts = countsFromTiles(allTiles);
  let doraHan = 0;
  for (const d of doraTilesFromIndicators(doraList)) doraHan += doraCounts[d] || 0;
  let uraHan = 0;
  for (const d of doraTilesFromIndicators(uraList)) uraHan += doraCounts[d] || 0;
  const redHan = redFiveEnabled ? Math.max(0, Math.min(3, Number(redCount) || 0)) : 0;

  let best = null;
  for (const cand of candidates) {
    const situational = addSituationalYaku([], ctx);
    const normalYaku = [...cand.yaku, ...situational];
    const yakumanList = cand.yakuman.slice();
    const yakumanCount = yakumanList.length;
    const yakuHan = yakumanCount > 0
      ? yakumanCount * 13
      : normalYaku.reduce((sum, y) => sum + y.han, 0);
    const han = yakumanCount > 0 ? yakuHan : yakuHan + doraHan + uraHan + redHan;
    const meetsMinFan = yakumanCount > 0 || yakuHan >= RIICHI_MIN_YAKU;
    const limit = yakumanCount > 0 ? { base: 8000 * yakumanCount } : limitForHan(han);
    const basePoints = yakumanCount > 0
      ? 8000 * yakumanCount
      : limit
        ? limit.base
        : Math.min(2000, Math.round(cand.fu * (2 ** (2 + han))));
    const candidate = {
      ...cand,
      yaku: normalYaku,
      yakuman: yakumanList,
      yakumanCount,
      yakuHan,
      doraHan,
      uraHan,
      redHan,
      han,
      fu: cand.fu,
      meetsMinFan,
      basePoints,
    };
    if (
      !best
      || Number(candidate.meetsMinFan) > Number(best.meetsMinFan)
      || (candidate.meetsMinFan === best.meetsMinFan && candidate.yakumanCount > best.yakumanCount)
      || (candidate.meetsMinFan === best.meetsMinFan && candidate.yakumanCount === best.yakumanCount && candidate.basePoints > best.basePoints)
      || (candidate.meetsMinFan === best.meetsMinFan && candidate.yakumanCount === best.yakumanCount && candidate.basePoints === best.basePoints && candidate.han > best.han)
      || (candidate.meetsMinFan === best.meetsMinFan && candidate.yakumanCount === best.yakumanCount && candidate.basePoints === best.basePoints && candidate.han === best.han && candidate.fu > best.fu)
    ) {
      best = candidate;
    }
  }

  const yakumanList = best.yakuman || [];
  const isYakuman = yakumanList.length > 0;
  const limit = isYakuman
    ? { name: '役满', base: 8000 * yakumanList.length }
    : limitForHan(best.han);
  let basePoints;
  if (isYakuman) basePoints = 8000 * yakumanList.length;
  else if (limit) basePoints = limit.base;
  else basePoints = Math.min(2000, Math.round(best.fu * (2 ** (2 + best.han))));
  const payments = computePayments({
    basePoints,
    winnerSeat: seat,
    dealer,
    honba,
    isSelfDraw,
    limitName: limit?.name || null,
    yakumanCount: yakumanList.length,
  });

  const yakuList = isYakuman ? yakumanList.map((y) => ({ ...y, han: 13 })) : best.yaku;
  const patterns = yakuList.map((y) => ({ id: y.id, name: y.name, base: y.han, count: 1 }));
  const extras = [];
  if (!isYakuman) {
    if (best.doraHan > 0) extras.push({ id: 'dora', name: `表宝牌×${best.doraHan}`, points: best.doraHan });
    if (best.uraHan > 0) extras.push({ id: 'ura_dora', name: `里宝牌×${best.uraHan}`, points: best.uraHan });
    if (best.redHan > 0) extras.push({ id: 'red_dora', name: `赤宝牌×${best.redHan}`, points: best.redHan });
    for (const e of extras) yakuList.push({ id: e.id, name: e.name, han: e.points, dora: true });
  }

  const meetsMinFan = isYakuman || best.yakuHan >= RIICHI_MIN_YAKU;
  return {
    presetId: 'riichi',
    patterns,
    extras,
    yaku: yakuList,
    yakuman: yakumanList,
    yakumanCount: yakumanList.length,
    isYakuman,
    yakuHan: best.yakuHan,
    doraHan: isYakuman ? 0 : best.doraHan,
    uraHan: isYakuman ? 0 : best.uraHan,
    redHan: isYakuman ? 0 : best.redHan,
    doraTotal: isYakuman ? 0 : best.doraHan + best.uraHan + best.redHan,
    han: best.han,
    totalFan: best.han,
    fan: best.han,
    cappedFan: best.han,
    fu: best.fu,
    fuDetails: best.fuDetails,
    baseTotal: best.yakuHan,
    subtotal: best.han,
    multiplier: 1,
    dealerBonus: 0,
    singlePayment: payments.total,
    payments,
    limitName: limit?.name || null,
    basePoints,
    honba,
    riichiSticks,
    isMenQing: menzen,
    isSelfDraw,
    isGangFlower,
    isRobGang,
    isSeaBottom,
    isLastDiscard,
    winTile: ctx.winTile,
    waitType: best.waitType,
    pair: best.pair,
    sets: best.sets,
    seat,
    dealer,
    roundWind: roundWindValue,
    seatWind: ctx.seatWind,
    meetsMinFan,
    eligible: meetsMinFan,
    isEligible: meetsMinFan,
    doraIndicators: doraList.slice(),
    uraIndicators: uraList.slice(),
    doraRevealed: revealed,
  };
}

/** Shape + real-yaku gate used by SELF_HU / ron / rob-gang. Dora never counts. */
export function canWin(handTiles, melds = [], ctx = {}) {
  if (!Array.isArray(handTiles)) return false;
  if (handTiles.length + (melds?.length || 0) * 3 !== 14) return false;
  const breakdown = scoreRiichiWin({
    ...ctx,
    handTiles,
    melds,
    isSelfDraw: Boolean(ctx.isSelfDraw),
    winTile: ctx.winTile !== undefined ? ctx.winTile : handTiles[handTiles.length - 1],
  });
  return Boolean(breakdown && breakdown.meetsMinFan);
}

/** Shape-only helper (no yaku/dora gate) for tenpai and AI. */
export function canWinShape(handTiles, melds = []) {
  if (!Array.isArray(handTiles)) return false;
  if (handTiles.length + (melds?.length || 0) * 3 !== 14) return false;
  const counts = countsFromTiles(handTiles);
  for (let id = 0; id < TILE_KINDS; id += 1) if (counts[id] > 4) return false;
  if ((melds?.length || 0) === 0 && isThirteenOrphans(counts, 0)) return true;
  const sp = checkSevenPairs(counts, melds?.length || 0);
  if (sp.isSevenPairs && !sp.isLuxury) return true;
  return decomposeStandardWin(counts, 4 - (melds?.length || 0)).length > 0;
}

/** Shape-only waits for 13 effective tiles. */
export function getRiichiWaits(handTiles, melds = []) {
  if (!Array.isArray(handTiles)) return [];
  if (handTiles.length + (melds?.length || 0) * 3 !== 13) return [];
  const owned = countsFromTiles(handTiles);
  for (const m of melds || []) for (const t of m.tiles) owned[t] += 1;
  const waits = [];
  for (let id = 0; id < TILE_KINDS; id += 1) {
    if (owned[id] >= 4) continue;
    if (canWinShape([...handTiles, id], melds)) waits.push(id);
  }
  return waits;
}

/** Real-yaku waits among the shape waits (used by the "无役" UI badge). */
export function getRiichiYakuWaits(handTiles, melds = [], ctx = {}) {
  const waits = getRiichiWaits(handTiles, melds);
  return waits.filter((tile) => canWin([...handTiles, tile], melds, { ...ctx, isSelfDraw: false, winTile: tile }));
}

export function getRiichiStatus(state, seat) {
  const hand = state?.hands?.[seat] || [];
  const melds = state?.melds?.[seat] || [];
  const effective = hand.length + melds.length * 3;
  let thirteen = hand;
  if (effective === 14) {
    thirteen = hand.slice();
    const idx = state?.drawnTile !== null && state?.drawnTile !== undefined
      ? thirteen.lastIndexOf(state.drawnTile)
      : -1;
    if (idx >= 0) thirteen.splice(idx, 1);
    else thirteen.pop();
  }
  const waits = getRiichiWaits(thirteen, melds);
  const ctx = {
    seat,
    dealer: state?.dealer || 0,
    matchProgress: state?.matchProgress,
    riichi: Boolean(state?.riichiSeats?.[seat]),
    doubleRiichi: Boolean(state?.doubleRiichiSeats?.[seat]),
    ippatsu: Boolean(state?.ippatsuEligible?.[seat]),
    redFiveEnabled: state?.redFives?.enabled !== false,
  };
  const yakuWaits = getRiichiYakuWaits(thirteen, melds, ctx);
  const selfDrawYakuWaits = waits.filter((tile) => canWin([...thirteen, tile], melds, { ...ctx, isSelfDraw: true, winTile: tile }));
  const canSelfHuNow = effective === 14 && state?.currentTurn === seat && state?.drawnTile !== null && state?.drawnTile !== undefined
    && canWin(hand, melds, { ...ctx, isSelfDraw: true, winTile: state.drawnTile });
  const tsumoOnly = waits.length > 0 && yakuWaits.length === 0 && selfDrawYakuWaits.length > 0;
  const furitenTypes = getFuritenTypes(state, seat);
  return {
    seat,
    tenpai: waits.length > 0,
    waits,
    yakuWaits,
    selfDrawYakuWaits,
    hasYaku: yakuWaits.length > 0,
    tsumoOnly,
    canSelfHuNow,
    noYaku: waits.length > 0 && yakuWaits.length === 0,
    riichi: Boolean(state?.riichiSeats?.[seat]),
    doubleRiichi: Boolean(state?.doubleRiichiSeats?.[seat]),
    furiten: furitenTypes.length > 0,
    furitenTypes,
  };
}