/**
 * Real-time Mahjong Beginner Advisor (脱敏玩家视角实时参谋).
 *
 * Strictly uses redacted player-0 information only (never peeks at opponent
 * hands or wall order). Reuses core/ai.js + core/shanten.js so every advice
 * aligns with the active ruleset (大众 / 国标 / 四川 / 日麻).
 *
 * Hot-reload: propagate import.meta.url query string.
 */

const query = new URL(import.meta.url).search;
const {
  TILE_KINDS,
  tileName,
  tileSuit,
  tileRank,
  isNumberTile,
  isHonorTile,
  isDragonTile,
  countsFromTiles,
} = await import(new URL(`../tiles.js${query}`, import.meta.url).href);
const {
  isMenQingMelds,
  calculateShanten,
  calculateGuobiaoShanten,
} = await import(new URL(`../rules.js${query}`, import.meta.url).href);
const {
  createRedactedView,
  chooseTurnAction,
  chooseReactionAction,
  chooseDingqueSuit,
} = await import(new URL(`./ai.js${query}`, import.meta.url).href);

const SEAT_NAMES = ['你', '右家', '对家', '左家'];
const SUIT_NAMES = ['万', '条', '筒'];

function shantenLabel(sh, canActuallyWin = false) {
  if (canActuallyWin) return '可胡牌';
  if (sh <= 0) return '已听牌';
  if (sh === 1) return '差1张听';
  if (sh === 2) return '差2张听';
  if (sh === 3) return '差3张听';
  return `差${sh}张听`;
}

function calcShanten(presetId, counts, openCount) {
  return presetId === 'guobiao'
    ? calculateGuobiaoShanten(counts, openCount)
    : calculateShanten(counts, openCount);
}

function formatWaitsBrief(waits, maxShow = 3) {
  if (!Array.isArray(waits) || waits.length === 0) return '';
  const names = waits.slice(0, maxShow).map((w) => tileName(typeof w === 'number' ? w : w.tile));
  const suffix = waits.length > maxShow ? `等${waits.length}种` : '';
  return `${names.join('、')}${suffix}`;
}

/**
 * Counts how many unseen tiles strictly reduce shanten (Ukeire).
 * Fast (~0.3ms) and strictly redacted using visibleCounts.
 */
function computeEffectiveDraws(presetId, countsAfterDiscard, openCount, baseSh, visibleCounts) {
  if (baseSh < 0) return { total: 0, kinds: 0 };
  const work = countsAfterDiscard.slice();
  let total = 0;
  let kinds = 0;
  for (let id = 0; id < TILE_KINDS; id += 1) {
    const avail = visibleCounts ? Math.max(0, 4 - (visibleCounts[id] || 0)) : Math.max(0, 4 - work[id]);
    if (avail <= 0 || work[id] >= 4) continue;
    // Quick relevance prune for far-away isolated tiles when shanten >= 1
    if (baseSh >= 1 && work[id] === 0) {
      if (isNumberTile(id)) {
        const r = tileRank(id);
        const near =
          (r >= 2 && work[id - 1] > 0) ||
          (r >= 3 && work[id - 2] > 0) ||
          (r <= 8 && work[id + 1] > 0) ||
          (r <= 7 && work[id + 2] > 0);
        if (!near) continue;
      } else {
        continue;
      }
    }
    work[id] += 1;
    const nextSh = calcShanten(presetId, work, openCount);
    work[id] -= 1;
    if (nextSh < baseSh) {
      total += avail;
      kinds += 1;
    }
  }
  return { total, kinds };
}

function summarizeHandDirection(hand, melds, presetId, dingqueSuit = null, wallRem = 50) {
  const menQing = isMenQingMelds(melds);
  const hasChiMeld = (melds || []).some((m) => m.type === 'chi');
  const suitCounts = [0, 0, 0];
  let honors = 0;
  let dragonPairs = 0;
  let dragonTriplets = 0;
  let pairs = 0;
  let triplets = 0;
  const counts = countsFromTiles(hand);
  for (let id = 0; id < TILE_KINDS; id += 1) {
    const c = counts[id];
    if (!c) continue;
    if (isNumberTile(id)) suitCounts[tileSuit(id)] += c;
    else honors += c;
    if (c >= 2) pairs += 1;
    if (c >= 3) triplets += 1;
    if (isDragonTile(id)) {
      if (c >= 3) dragonTriplets += 1;
      else if (c === 2) dragonPairs += 1;
    }
  }
  for (const m of melds || []) {
    if (m.type === 'chi') {
      const t = m.tiles?.[0];
      if (isNumberTile(t)) suitCounts[tileSuit(t)] += 3;
    } else if (m.tiles?.length) {
      const t = m.tiles[0];
      if (isNumberTile(t)) suitCounts[tileSuit(t)] += 3;
      else honors += 3;
      triplets += 1;
      if (isDragonTile(t)) dragonTriplets += 1;
    }
  }
  const maxSuitCnt = Math.max(...suitCounts);
  const maxSuitIdx = suitCounts.indexOf(maxSuitCnt);
  const minSuitCnt = Math.min(...suitCounts);
  const minSuitIdx = suitCounts.indexOf(minSuitCnt);
  const total = suitCounts[0] + suitCounts[1] + suitCounts[2] + honors;

  if (presetId === 'sichuan' && Number.isInteger(dingqueSuit)) {
    const dqCnt = suitCounts[dingqueSuit];
    if (dqCnt > 0) {
      return {
        short: `先清缺${SUIT_NAMES[dingqueSuit]}`,
        tip: `手里还有 ${dqCnt} 张缺门${SUIT_NAMES[dingqueSuit]}，先全部打光再做牌。`,
      };
    }
  }
  if (wallRem <= 8) {
    return {
      short: '牌墙见底',
      tip: `余牌仅剩 ${wallRem} 张，优先稳打牌河熟张防点炮，有听就抢听。`,
    };
  }
  if (maxSuitCnt >= 9 && honors === 0) {
    return {
      short: `冲${SUIT_NAMES[maxSuitIdx]}清一色`,
      tip: `${SUIT_NAMES[maxSuitIdx]}子占绝对大头，专注留${SUIT_NAMES[maxSuitIdx]}冲清一色。`,
    };
  }
  if (maxSuitCnt >= 7 && honors > 0 && presetId !== 'sichuan') {
    return {
      short: `做${SUIT_NAMES[maxSuitIdx]}混一色`,
      tip: `${SUIT_NAMES[maxSuitIdx]}子加字牌集中，清理其余两门往混一色靠。`,
    };
  }
  if (!hasChiMeld && (triplets >= 3 || (pairs >= 4 && melds.length > 0))) {
    return {
      short: '走碰碰胡',
      tip: '对子与刻子偏多，见对子可碰，顺势凑碰碰胡。',
    };
  }
  if (pairs >= 5 && menQing) {
    return {
      short: '留意七对',
      tip: '门清已有 5 个对子，先别乱吃碰，很接近七对子。',
    };
  }
  if (presetId === 'hometown' && minSuitCnt > 0 && minSuitCnt <= 2 && total >= 10) {
    return {
      short: `顺手缺${SUIT_NAMES[minSuitIdx]}`,
      tip: `${SUIT_NAMES[minSuitIdx]}子最少，清掉可拿缺一门 +1 分，尽量保门清。`,
    };
  }
  if (presetId === 'guobiao') {
    if (!menQing) {
      if (dragonTriplets > 0 || dragonPairs > 0) {
        return {
          short: '副露凑8番',
          tip: '已副露破门清，靠中发白箭刻配合混一色/花龙/三色同顺凑满 8 番。',
        };
      }
      if (hasChiMeld) {
        return {
          short: '顺子凑8番',
          tip: '已吃副露，优先往清龙/花龙/三色三同顺或混一色方向凑满 8 番。',
        };
      }
      return {
        short: '副露凑8番',
        tip: '已副露破门清，优先做碰碰胡(6)+箭刻(2)或混一色(6)达标 8 番。',
      };
    }
    return {
      short: '门清凑8番',
      tip: '保门清(2)配合混一色(6)/清龙/七对，或留中发白箭刻稳过 8 番。',
    };
  }
  if (presetId === 'riichi') {
    return {
      short: menQing ? '保门清立直' : '确保有真役',
      tip: menQing
        ? '保持门清最稳，凑听直接立直拿真役，兼顾断幺九/平和。'
        : '已破门清，注意守住断幺九（全2~8）或役牌，别落成无役。',
    };
  }
  return {
    short: '理牌留好搭',
    tip: '先甩孤张与边张，保留两面顺子搭和对子扩大进张。',
  };
}

function explainDiscardReason(tile, hand, melds, nextSh, presetId, visibleCounts, wallRem) {
  const counts = countsFromTiles(hand);
  const name = tileName(tile);
  const nextCounts = counts.slice();
  if (nextCounts[tile] > 0) nextCounts[tile] -= 1;
  const draws = computeEffectiveDraws(presetId, nextCounts, melds.length, nextSh, visibleCounts);
  const drawHint = draws.total > 0 ? `，有效进张 ${draws.total} 张` : '';
  const isSingle = counts[tile] === 1;

  if (wallRem <= 8 && visibleCounts && visibleCounts[tile] >= 2) {
    return `牌墙余 ${wallRem} 张，${name}场上已见 ${visibleCounts[tile]} 张较安全${drawHint}。`;
  }
  if (isHonorTile(tile) && isSingle) {
    return `${name}是孤张字牌无法组顺子，先打最不伤搭子${drawHint}。`;
  }
  if (isNumberTile(tile) && isSingle) {
    const r = tileRank(tile);
    const isolated =
      !(r >= 2 && counts[tile - 1] > 0) &&
      !(r >= 3 && counts[tile - 2] > 0) &&
      !(r <= 8 && counts[tile + 1] > 0) &&
      !(r <= 7 && counts[tile + 2] > 0);
    if (isolated) {
      return `${name}前后均无靠张，甩掉它保留主干搭子${drawHint}。`;
    }
    if (r === 1 || r === 9) {
      return `${name}是边张靠张面窄，留中间好搭子进张更宽${drawHint}。`;
    }
  }
  if (visibleCounts && visibleCounts[tile] >= 3) {
    return `场上已现 ${visibleCounts[tile]} 张${name}难再凑对，打出最不亏${drawHint}。`;
  }
  const dir = summarizeHandDirection(hand, melds, presetId, null, wallRem);
  return `打${name}后牌形最顺${drawHint}；${dir.tip}`;
}

/**
 * Computes real-time beginner advice for seat 0.
 * Returns null when the round is over (no filler advice on settlement).
 */
export function getMahjongAdvice(
  state,
  preset,
  {
    legalTurnActions = [],
    discardHintsMap = new Map(),
    readyWaits = [],
    diffanHint = null,
    riichiStatus = null,
    visibleCounts = null,
  } = {},
) {
  if (!state || state.phase === 'round_over') return null;
  const presetId = preset?.id || state.presetId || 'hometown';
  const hand = state.hands?.[0] || [];
  const melds = state.melds?.[0] || [];
  const wallRem = state.wall?.length ?? 50;

  // Sichuan xuezhan already won & spectating
  const sichuanWonOut = presetId === 'sichuan'
    && state.presetOptions?.variant !== 'xuezhou'
    && Boolean(state.wonSeats?.[0]);
  if (sichuanWonOut) {
    return {
      tone: 'safe',
      badge: '已胡牌',
      actionLabel: '观战等待',
      reason: '你已胡牌安全上岸，静等其他几家打完本局即可。',
      recommendTile: null,
      recommendAct: null,
      recommendSuit: null,
    };
  }

  const view = createRedactedView(state, 0);

  // 1. Sichuan Dingque phase
  if (state.phase === 'awaiting_dingque') {
    const chosen = state.dingqueSuits?.[0];
    if (Number.isInteger(chosen)) {
      return {
        tone: 'neutral',
        badge: '已定缺',
        actionLabel: `已选缺${SUIT_NAMES[chosen]}`,
        reason: `你已定缺${SUIT_NAMES[chosen]}，等其余三家选完立即开打。`,
        recommendTile: null,
        recommendAct: null,
        recommendSuit: null,
      };
    }
    const suit = chooseDingqueSuit(view);
    const suitCnt = [0, 0, 0];
    for (const t of hand) if (isNumberTile(t)) suitCnt[tileSuit(t)] += 1;
    return {
      tone: 'good',
      badge: '开局定缺',
      actionLabel: `推荐 缺${SUIT_NAMES[suit]}`,
      reason: `手里万${suitCnt[0]}张、条${suitCnt[1]}张、筒${suitCnt[2]}张，${SUIT_NAMES[suit]}最少且搭子少，先缺这门最稳。`,
      recommendTile: null,
      recommendAct: 'pick-dingque',
      recommendSuit: suit,
    };
  }

  // 2. Player reaction window (Chi / Pong / MingGang / Hu / Pass)
  if (state.phase === 'awaiting_reaction' && state.pendingReaction) {
    const rx = state.pendingReaction;
    const myOpts = rx.optionsBySeat?.[0];
    if (myOpts && !rx.choicesBySeat?.[0]) {
      const cmd = chooseReactionAction(view);
      const tName = tileName(rx.tile);
      if (cmd.action === 'hu') {
        const isRob = rx.kind === 'rob_gang';
        return {
          tone: 'good',
          badge: isRob ? '抢杠机会' : '可胡牌',
          actionLabel: isRob ? `抢杠胡 ${tName}` : `胡 ${tName}`,
          reason: isRob
            ? `对手补杠的${tName}正好是你听的牌，直接抢杠胡拿下！`
            : `这张${tName}已满足胡牌条件，别犹豫直接点「胡」！`,
          recommendTile: null,
          recommendAct: 'rx-hu',
          recommendSuit: null,
        };
      }
      if (cmd.action === 'ming_gang') {
        return {
          tone: 'good',
          badge: '建议开杠',
          actionLabel: `杠 ${tName}`,
          reason: presetId === 'sichuan'
            ? `直杠${tName}当场收刮风下雨杠分，还能补摸 1 张不拖进度。`
            : `明杠${tName}加分并补摸 1 张，当前进牌节奏不亏。`,
          recommendTile: null,
          recommendAct: 'rx-ming-gang',
          recommendSuit: null,
        };
      }
      if (cmd.action === 'pong') {
        const isDragon = isDragonTile(rx.tile);
        return {
          tone: 'good',
          badge: '建议碰牌',
          actionLabel: `碰 ${tName}`,
          reason: isDragon
            ? `碰出箭牌${tName}稳拿番/役，还能直接缩短离听牌的步数。`
            : `碰掉${tName}能让手牌离听牌更近一步，果断拿下。`,
          recommendTile: null,
          recommendAct: 'rx-pong',
          recommendSuit: null,
        };
      }
      if (cmd.action === 'chi') {
        const comboText = Array.isArray(cmd.combo) ? cmd.combo.map(tileName).join('·') : tName;
        return {
          tone: 'good',
          badge: '建议吃牌',
          actionLabel: `吃 ${tName}（用${comboText}）`,
          reason: `吃进${tName}配${comboText}成顺子，离听牌更近一步。`,
          recommendTile: null,
          recommendAct: 'rx-chi',
          recommendSuit: null,
        };
      }
      const dqSuit = state.dingqueSuits?.[0];
      const hasDq = presetId === 'sichuan' && Number.isInteger(dqSuit)
        && hand.some((t) => isNumberTile(t) && tileSuit(t) === dqSuit);
      const menQing = isMenQingMelds(melds);
      let passReason = `吃/碰${tName}无法加快听牌，还容易拆散搭子，先点「过」更稳。`;
      if (hasDq) {
        passReason = `手里还有缺门${SUIT_NAMES[dqSuit]}未打完，清完前不能碰杠胡，先点「过」。`;
      } else if (menQing && (presetId === 'hometown' || presetId === 'riichi')) {
        passReason = presetId === 'riichi'
          ? `现在门清能立直，吃/碰${tName}会破门清且不立刻听牌，先「过」更划算。`
          : `现在门清（×2），吃/碰${tName}会丢翻倍且未立刻听牌，先「过」更值。`;
      }
      return {
        tone: 'neutral',
        badge: '建议过牌',
        actionLabel: '点「过」跳过',
        reason: passReason,
        recommendTile: null,
        recommendAct: 'rx-pass',
        recommendSuit: null,
      };
    }
  }

  // 3. Player's own turn
  if (state.phase === 'playing' && state.currentTurn === 0) {
    const cmd = legalTurnActions.length > 0 ? chooseTurnAction(view, legalTurnActions) : null;

    if (presetId === 'riichi' && state.riichiSeats?.[0]) {
      if (cmd?.type === 'SELF_HU') {
        return {
          tone: 'good',
          badge: '可胡牌',
          actionLabel: '自摸胡',
          reason: '立直自摸成功！点「自摸胡」直接收割并翻里宝牌。',
          recommendTile: null,
          recommendAct: 'self-hu',
          recommendSuit: null,
        };
      }
      if (cmd?.type === 'AN_GANG') {
        return {
          tone: 'good',
          badge: '可暗杠',
          actionLabel: `暗杠 ${tileName(cmd.tile)}`,
          reason: `立直后可合法暗杠${tileName(cmd.tile)}，不改听口还能多翻宝牌、补摸岭上牌。`,
          recommendTile: null,
          recommendAct: 'turn-gang',
          recommendSuit: null,
        };
      }
      return {
        tone: 'safe',
        badge: '已立直',
        actionLabel: '自动摸切',
        reason: '立直后手牌已锁定，等待自动摸切或自摸听口牌。',
        recommendTile: null,
        recommendAct: null,
        recommendSuit: null,
      };
    }

    if (cmd?.type === 'SELF_HU') {
      return {
        tone: 'good',
        badge: '可胡牌',
        actionLabel: '自摸胡',
        reason: '自摸成型且已达起胡条件，直接点「自摸胡」拿下这一局！',
        recommendTile: null,
        recommendAct: 'self-hu',
        recommendSuit: null,
      };
    }

    if (cmd?.type === 'RIICHI_DECLARE') {
      const waits = discardHintsMap.get(cmd.tile) || [];
      const rem = waits.reduce((s, w) => s + (w.remaining || 0), 0);
      const waitStr = waits.length ? `听 ${formatWaitsBrief(waits)}（余${rem}张）` : '直接听牌';
      return {
        tone: 'good',
        badge: '可立直',
        actionLabel: `立直 · 打 ${tileName(cmd.tile)}`,
        reason: `点「立直」打${tileName(cmd.tile)}即可${waitStr}，稳锁 1 番真役还能翻里宝牌。`,
        recommendTile: cmd.tile,
        recommendAct: 'declare-riichi',
        recommendSuit: null,
      };
    }

    if (cmd?.type === 'AN_GANG' || cmd?.type === 'BU_GANG') {
      const isAn = cmd.type === 'AN_GANG';
      const tName = tileName(cmd.tile);
      return {
        tone: 'good',
        badge: isAn ? '可暗杠' : '可补杠',
        actionLabel: `${isAn ? '暗杠' : '补杠'} ${tName}`,
        reason: isAn
          ? `暗杠${tName}既加分多摸 1 张，又不破门清，放心开杠。`
          : `补杠${tName}多摸 1 张并加分${presetId === 'sichuan' ? '（当场收杠分）' : ''}，不拖慢进度。`,
        recommendTile: null,
        recommendAct: 'turn-gang',
        recommendSuit: null,
      };
    }

    if (cmd?.type === 'DISCARD') {
      const tile = cmd.tile;
      const tName = tileName(tile);
      const dqSuit = state.dingqueSuits?.[0];
      const dqTiles = presetId === 'sichuan' && Number.isInteger(dqSuit)
        ? hand.filter((t) => isNumberTile(t) && tileSuit(t) === dqSuit)
        : [];
      if (dqTiles.length > 0) {
        return {
          tone: 'warn',
          badge: `先打缺${SUIT_NAMES[dqSuit]}`,
          actionLabel: `打 ${tName}`,
          reason: `手里还有 ${dqTiles.length} 张缺门（${SUIT_NAMES[dqSuit]}），清完前不能碰杠胡。`,
          recommendTile: tile,
          recommendAct: null,
          recommendSuit: null,
        };
      }

      const waits = discardHintsMap.get(tile);
      if (waits && waits.length > 0) {
        const rem = waits.reduce((s, w) => s + (w.remaining || 0), 0);
        const riichiNoYaku = presetId === 'riichi' && riichiStatus?.noYaku;
        return {
          tone: riichiNoYaku ? 'warn' : 'good',
          badge: riichiNoYaku ? '听牌·无役' : '打即听牌',
          actionLabel: `打 ${tName}`,
          reason: riichiNoYaku
            ? `打${tName}虽听 ${formatWaitsBrief(waits)} 但暂时无役，留意立直或转断幺/役牌。`
            : `打${tName}立刻听牌！可胡 ${formatWaitsBrief(waits)}（场上共余 ${rem} 张）。`,
          recommendTile: tile,
          recommendAct: null,
          recommendSuit: null,
        };
      }

      if (diffanHint && presetId === 'guobiao') {
        const menQing = isMenQingMelds(melds);
        return {
          tone: 'warn',
          badge: `差番 ${diffanHint.maxFan}/8`,
          actionLabel: `打 ${tName}`,
          reason: `牌型已听但最高仅 ${diffanHint.maxFan} 番（缺8番），打${tName}尝试改凑高番${menQing ? '或保门清' : ''}。`,
          recommendTile: tile,
          recommendAct: null,
          recommendSuit: null,
        };
      }

      const nextCounts = countsFromTiles(hand);
      if (nextCounts[tile] > 0) nextCounts[tile] -= 1;
      const nextSh = Math.max(0, calcShanten(presetId, nextCounts, melds.length));
      return {
        tone: nextSh <= 1 ? 'safe' : 'neutral',
        badge: shantenLabel(nextSh, false),
        actionLabel: `打 ${tName}`,
        reason: explainDiscardReason(tile, hand, melds, nextSh, presetId, visibleCounts, wallRem),
        recommendTile: tile,
        recommendAct: null,
        recommendSuit: null,
      };
    }
  }

  // 4. Waiting on other seats
  if (readyWaits.length > 0) {
    const rem = readyWaits.reduce((s, t) => s + Math.max(0, 4 - (visibleCounts?.[t] || 0)), 0);
    const waitNames = formatWaitsBrief(readyWaits);
    let extra = '，静候自摸或他家点炮。';
    let tone = 'good';
    let badge = '已听牌';
    if (presetId === 'riichi' && riichiStatus?.furiten) {
      extra = '（振听仅能自摸，不能点炮胡）';
      tone = 'warn';
      badge = '听牌·振听';
    } else if (presetId === 'riichi' && riichiStatus?.noYaku) {
      extra = '（当前无役，下轮留意立直/断幺/役牌）';
      tone = 'warn';
      badge = '听牌·无役';
    }
    return {
      tone,
      badge,
      actionLabel: `听 ${waitNames}`,
      reason: `可胡 ${waitNames}（场上共余 ${rem} 张）${extra}`,
      recommendTile: null,
      recommendAct: null,
      recommendSuit: null,
    };
  }

  if (diffanHint && presetId === 'guobiao') {
    return {
      tone: 'warn',
      badge: `差番 ${diffanHint.maxFan}/8`,
      actionLabel: '等待换张凑番',
      reason: `牌型已听但最高仅 ${diffanHint.maxFan} 番（不足 8 番），下轮摸牌尝试凑高番。`,
      recommendTile: null,
      recommendAct: null,
      recommendSuit: null,
    };
  }

  const counts = countsFromTiles(hand);
  // 13-tile hand waiting on others can NEVER be "可胡牌" (canActuallyWin = false)
  const sh = Math.max(0, calcShanten(presetId, counts, melds.length));
  const dir = summarizeHandDirection(hand, melds, presetId, state.dingqueSuits?.[0], wallRem);
  const actor = SEAT_NAMES[state.currentTurn] || '对手';
  return {
    tone: 'neutral',
    badge: shantenLabel(sh, false),
    actionLabel: dir.short,
    reason: `${actor}思考中 · ${dir.tip}`,
    recommendTile: null,
    recommendAct: null,
    recommendSuit: null,
  };
}
