/**
 * Real-time Mahjong Beginner Advisor (脱敏玩家视角实时参谋).
 *
 * Powered by the official MIT `@kobalab/majiang-ai@1.3.0` + `@kobalab/majiang-core@1.4.1`
 * (電脳麻将) expected-value & defense engine via `kobalab-adapter.js`.
 * Strictly redacted to seat 0's visible table information only.
 *
 * Hot-reload: propagate import.meta.url query string.
 */

const query = new URL(import.meta.url).search;
const {
  tileName,
  tileSuit,
  tileRank,
  isNumberTile,
  isHonorTile,
  isDragonTile,
  countsFromTiles,
} = await import(new URL(`../tiles.js${query}`, import.meta.url).href);
const { isMenQingMelds } = await import(new URL(`../rules.js${query}`, import.meta.url).href);
const { createRedactedView, chooseDingqueSuit } = await import(
  new URL(`./ai.js${query}`, import.meta.url).href
);
const { doraTilesFromIndicators } = await import(new URL(`./riichi.js${query}`, import.meta.url).href);
const {
  evaluateTurnWithKobalab,
  evaluateReactionWithKobalab,
  evaluateHandSummaryWithKobalab,
  isSichuanDingqueTile,
} = await import(new URL(`./kobalab-adapter.js${query}`, import.meta.url).href);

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

function formatWaitsBrief(waits, maxShow = 3) {
  if (!Array.isArray(waits) || waits.length === 0) return '';
  const names = waits.slice(0, maxShow).map((w) => tileName(typeof w === 'number' ? w : w.tile));
  const suffix = waits.length > maxShow ? `等${waits.length}种` : '';
  return `${names.join('、')}${suffix}`;
}

function handHasDoraOrRed(hand, state) {
  if (!state || state.presetId !== 'riichi') return false;
  const redMap = state.redFives?.enabled !== false ? state.redFives?.hands?.[0] : null;
  if (redMap && Object.values(redMap).some((v) => v > 0)) return true;
  const indicators = Array.isArray(state.deadWall?.dora)
    ? state.deadWall.dora.slice(0, Math.max(0, Math.min(5, state.doraRevealed || 0)))
    : [];
  const doraSet = new Set(doraTilesFromIndicators(indicators));
  return hand.some((t) => doraSet.has(t));
}

function riichiDoraLoss(tile, counts, state) {
  if (!state || state.presetId !== 'riichi') return { dora: 0, red: false };
  const indicators = Array.isArray(state.deadWall?.dora)
    ? state.deadWall.dora.slice(0, Math.max(0, Math.min(5, state.doraRevealed || 0)))
    : [];
  let dora = 0;
  for (const d of doraTilesFromIndicators(indicators)) if (d === tile) dora += 1;
  const redCnt = state.redFives?.enabled !== false ? (state.redFives?.hands?.[0]?.[tile] || 0) : 0;
  return { dora, red: redCnt > 0 && (counts[tile] || 0) <= redCnt };
}

function dominantSuitHint(hand, melds) {
  const counts = [0, 0, 0];
  let honors = 0;
  for (const t of hand) {
    if (isNumberTile(t)) counts[tileSuit(t)] += 1;
    else honors += 1;
  }
  for (const m of melds || []) {
    const t0 = m.tiles?.[0];
    if (t0 == null) continue;
    if (isNumberTile(t0)) counts[tileSuit(t0)] += 3;
    else honors += 3;
  }
  const maxSuit = Math.max(...counts);
  const idx = counts.indexOf(maxSuit);
  if (maxSuit >= 9 && honors === 0) return `${SUIT_NAMES[idx]}清一色`;
  if (maxSuit + honors >= 10 && honors > 0) return `${SUIT_NAMES[idx]}混一色`;
  return null;
}

function formatTurnDiscardReason(result, hand, melds, presetId, state, visibleCounts, wallRem) {
  const tile = result.tile;
  const name = tileName(tile);
  const counts = countsFromTiles(hand);
  const isSingle = counts[tile] === 1;
  const waitHint = result.waits > 0 ? `，有效进张 ${result.waits} 张` : '';
  const doraNote = presetId === 'riichi' && handHasDoraOrRed(hand, state) ? '并护住宝牌/赤宝' : '';

  if (result.isDefensive) {
    return `对手已立直，打安全度高的${name}避险防守，防止点炮。`;
  }

  if (result.brokeOutOfZeroEv) {
    const route = dominantSuitHint(hand, melds);
    const routeText = route ? `转${route}冲满 8 番` : '拆掉低番杂张改凑 8 番';
    return `原听口不足起胡条件，主动退一步打${name}，${routeText}！`;
  }

  const loss = riichiDoraLoss(tile, counts, state);
  if (loss.red || loss.dora > 0) {
    return `${name}虽是${loss.red ? '赤宝' : '宝牌'}，但打出期望收益最高${waitHint}。`;
  }

  if (wallRem <= 8 && visibleCounts && visibleCounts[tile] >= 2) {
    return `牌墙仅余 ${wallRem} 张，${name}场上已现 ${visibleCounts[tile]} 张较稳妥${waitHint}。`;
  }

  if (isHonorTile(tile) && isSingle) {
    return `${name}是孤张字牌难成搭子，先打它保留好形${doraNote}${waitHint}。`;
  }

  if (isNumberTile(tile) && isSingle) {
    const r = tileRank(tile);
    const isolated =
      !(r >= 2 && counts[tile - 1] > 0) &&
      !(r >= 3 && counts[tile - 2] > 0) &&
      !(r <= 8 && counts[tile + 1] > 0) &&
      !(r <= 7 && counts[tile + 2] > 0);
    if (isolated) {
      return `${name}前后无靠张，甩掉它保留中张好搭${doraNote}${waitHint}。`;
    }
    if (r === 1 || r === 9) {
      return `${name}是边张靠张面窄，留中间搭子进张更宽${doraNote}${waitHint}。`;
    }
  }

  const route = dominantSuitHint(hand, melds);
  if (route && presetId === 'guobiao') {
    return `按期望打点打${name}，顺势往${route}凑满 8 番${waitHint}。`;
  }

  return `打${name}兼顾向听进度与成牌打点期望最高${doraNote}${waitHint}。`;
}

function summarizeWaitingTip(hand, melds, presetId, state, wallRem) {
  const menQing = isMenQingMelds(melds);
  const dqSuit = state.dingqueSuits?.[0];
  if (presetId === 'sichuan' && Number.isInteger(dqSuit)) {
    const dqCnt = hand.filter((t) => isSichuanDingqueTile(t, dqSuit)).length;
    if (dqCnt > 0) {
      return {
        short: `先清缺${SUIT_NAMES[dqSuit]}`,
        tip: `手里还有 ${dqCnt} 张缺门${SUIT_NAMES[dqSuit]}，先全部打光再做牌。`,
      };
    }
  }
  if (wallRem <= 8) {
    return {
      short: '牌墙见底',
      tip: `余牌仅剩 ${wallRem} 张，优先稳打熟张防点炮，有听就抢听。`,
    };
  }
  const route = dominantSuitHint(hand, melds);
  if (route) {
    return {
      short: `冲${route}`,
      tip: `手牌往${route}高度集中，清理杂色牌收益最高。`,
    };
  }
  if (presetId === 'guobiao') {
    return {
      short: menQing ? '门清凑8番' : '副露凑8番',
      tip: menQing
        ? '保门清配合混一色/清龙/七对或箭刻，稳稳凑满 8 番。'
        : '已副露破门清，重点往混一色/碰碰胡/清龙凑满 8 番。',
    };
  }
  if (presetId === 'riichi') {
    return {
      short: menQing ? '保门清立直' : '确保有真役',
      tip: menQing
        ? '保持门清护好宝牌，凑听直接立直拿真役。'
        : '已副露破门清，确保守住断幺九或役牌真役。',
    };
  }
  return {
    short: '理牌留好搭',
    tip: '先甩孤张与边张，保留两面顺子搭与对子扩大进张。',
  };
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

  // 1. Sichuan opening Dingque phase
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
    const view = createRedactedView(state, 0);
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

  // 2. Player reaction window (Hu / MingGang / Pong / Chi / Pass)
  if (state.phase === 'awaiting_reaction' && state.pendingReaction) {
    const rx = state.pendingReaction;
    const myOpts = rx.optionsBySeat?.[0];
    if (myOpts && !rx.choicesBySeat?.[0]) {
      const tName = tileName(rx.tile);
      const dqSuit = state.dingqueSuits?.[0];
      const hasDq = presetId === 'sichuan' && hand.some((t) => isSichuanDingqueTile(t, dqSuit));

      if (myOpts.canHu && !hasDq) {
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

      if (hasDq) {
        return {
          tone: 'neutral',
          badge: '先清缺门',
          actionLabel: '点「过」跳过',
          reason: `手里还有缺门${SUIT_NAMES[dqSuit]}未打完，清完前不能碰杠胡，先点「过」。`,
          recommendTile: null,
          recommendAct: 'rx-pass',
          recommendSuit: null,
        };
      }

      const rxRes = evaluateReactionWithKobalab(state, preset);
      if (rxRes.action === 'ming_gang') {
        return {
          tone: 'good',
          badge: '建议开杠',
          actionLabel: `杠 ${tName}`,
          reason: presetId === 'sichuan'
            ? `直杠${tName}当场收刮风下雨杠分，还能补摸 1 张且期望更高。`
            : `明杠${tName}补摸加分且提升整体打点期望，可以开杠。`,
          recommendTile: null,
          recommendAct: 'rx-ming-gang',
          recommendSuit: null,
        };
      }
      if (rxRes.action === 'pong') {
        return {
          tone: 'good',
          badge: '建议碰牌',
          actionLabel: `碰 ${tName}`,
          reason: isDragonTile(rx.tile)
            ? `碰出箭牌${tName}稳拿番/役，还能直接提速听牌。`
            : `碰掉${tName}能明显提高成牌速度与打点期望，果断拿下。`,
          recommendTile: null,
          recommendAct: 'rx-pong',
          recommendSuit: null,
        };
      }
      if (rxRes.action === 'chi') {
        const comboText = Array.isArray(rxRes.combo) ? rxRes.combo.map(tileName).join('·') : tName;
        return {
          tone: 'good',
          badge: '建议吃牌',
          actionLabel: `吃 ${tName}（用${comboText}）`,
          reason: `吃进${tName}配${comboText}成顺子，整体和牌期望高于过牌。`,
          recommendTile: null,
          recommendAct: 'rx-chi',
          recommendSuit: null,
        };
      }

      const route = dominantSuitHint(hand, melds);
      const menQing = isMenQingMelds(melds);
      let passBadge = '建议过牌';
      let passReason = `吃/碰${tName}会拉低成牌期望或破坏牌型，点「过」更划算。`;
      if (route && isNumberTile(rx.tile) && presetId === 'guobiao') {
        passBadge = '保护大番';
        passReason = `吃/碰杂色${tName}会破坏${route}凑 8 番的路线导致差番，果断过牌！`;
      } else if (menQing && (presetId === 'riichi' || presetId === 'guobiao' || presetId === 'hometown')) {
        passReason = presetId === 'riichi'
          ? `现在门清能立直，吃/碰${tName}副露后期望反而更低，先点「过」。`
          : presetId === 'guobiao'
            ? `现在门清（+2番），吃/碰${tName}容易凑不够 8 番，先点「过」。`
            : `现在门清（×2），吃/碰${tName}丢翻倍不划算，先点「过」。`;
      }
      return {
        tone: 'neutral',
        badge: passBadge,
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
    const selfHu = legalTurnActions.find((a) => a.type === 'SELF_HU');
    const dqSuit = state.dingqueSuits?.[0];
    const dqTiles = presetId === 'sichuan' && Number.isInteger(dqSuit)
      ? hand.filter((t) => isSichuanDingqueTile(t, dqSuit))
      : [];

    if (selfHu && dqTiles.length === 0) {
      return {
        tone: 'good',
        badge: '可胡牌',
        actionLabel: '自摸胡',
        reason: presetId === 'riichi' && state.riichiSeats?.[0]
          ? '立直自摸成功！点「自摸胡」直接收割并翻里宝牌。'
          : '自摸成型且已达起胡条件，直接点「自摸胡」拿下这一局！',
        recommendTile: null,
        recommendAct: 'self-hu',
        recommendSuit: null,
      };
    }

    if (presetId === 'riichi' && state.riichiSeats?.[0]) {
      const anGang = legalTurnActions.find((a) => a.type === 'AN_GANG');
      if (anGang) {
        return {
          tone: 'good',
          badge: '可暗杠',
          actionLabel: `暗杠 ${tileName(anGang.tile)}`,
          reason: `立直后可合法暗杠${tileName(anGang.tile)}，不改听口还能多翻宝牌补摸岭上牌。`,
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

    if (dqTiles.length > 0) {
      const legalDiscards = new Set(
        legalTurnActions.filter((a) => a.type === 'DISCARD').map((a) => a.tile),
      );
      const dqTile = dqTiles.find((t) => legalDiscards.has(t)) ?? dqTiles[0];
      return {
        tone: 'warn',
        badge: `先打缺${SUIT_NAMES[dqSuit]}`,
        actionLabel: `打 ${tileName(dqTile)}`,
        reason: `手里还有 ${dqTiles.length} 张缺门（${SUIT_NAMES[dqSuit]}），清完前不能碰杠胡。`,
        recommendTile: dqTile,
        recommendAct: null,
        recommendSuit: null,
      };
    }

    // Delegate turn decision directly to official MIT @kobalab/majiang-ai
    const turnRes = evaluateTurnWithKobalab(state, preset, legalTurnActions);

    if (turnRes.action === 'an_gang' || turnRes.action === 'bu_gang') {
      const isAn = turnRes.action === 'an_gang';
      const tName = tileName(turnRes.tile);
      return {
        tone: 'good',
        badge: isAn ? '可暗杠' : '可补杠',
        actionLabel: `${isAn ? '暗杠' : '补杠'} ${tName}`,
        reason: isAn
          ? `暗杠${tName}既加分多摸 1 张又不破门清，整体期望更高。`
          : `补杠${tName}多摸 1 张加分${presetId === 'sichuan' ? '（当场收杠分）' : ''}，期望更优。`,
        recommendTile: null,
        recommendAct: 'turn-gang',
        recommendSuit: null,
      };
    }

    if (turnRes.action === 'riichi' && turnRes.tile !== null) {
      const waits = discardHintsMap.get(turnRes.tile) || turnRes.tingpai || [];
      const rem = waits.reduce((s, w) => s + (typeof w === 'object' ? (w.remaining || 0) : 1), 0);
      const waitStr = waits.length ? `听 ${formatWaitsBrief(waits)}${rem > 0 ? `（余${rem}张）` : ''}` : '直接听牌';
      return {
        tone: 'good',
        badge: '可立直',
        actionLabel: `立直 · 打 ${tileName(turnRes.tile)}`,
        reason: `点「立直」打${tileName(turnRes.tile)}即可${waitStr}，稳锁 1 番真役还能翻里宝牌。`,
        recommendTile: turnRes.tile,
        recommendAct: 'declare-riichi',
        recommendSuit: null,
      };
    }

    if (turnRes.tile !== null) {
      const dTile = turnRes.tile;
      const qualifiedWaits = discardHintsMap?.get(dTile);
      if (qualifiedWaits && qualifiedWaits.length > 0 && !turnRes.brokeOutOfZeroEv) {
        const rem = qualifiedWaits.reduce((s, w) => s + (w.remaining || 0), 0);
        const riichiNoYaku = presetId === 'riichi' && riichiStatus?.noYaku;
        return {
          tone: riichiNoYaku ? 'warn' : 'good',
          badge: riichiNoYaku ? '听牌·无役' : '打即听牌',
          actionLabel: `打 ${tileName(dTile)}`,
          reason: riichiNoYaku
            ? `打${tileName(dTile)}虽听 ${formatWaitsBrief(qualifiedWaits)} 但无役，留意立直或转断幺/役牌。`
            : `打${tileName(dTile)}立刻听牌！可胡 ${formatWaitsBrief(qualifiedWaits)}（场上共余 ${rem} 张）。`,
          recommendTile: dTile,
          recommendAct: null,
          recommendSuit: null,
        };
      }

      const route = dominantSuitHint(hand, melds);
      let badge = shantenLabel(turnRes.shanten, false);
      let tone = turnRes.shanten <= 1 ? 'safe' : 'neutral';
      if (turnRes.isDefensive) {
        badge = '防立直·避险';
        tone = 'warn';
      } else if (turnRes.brokeOutOfZeroEv) {
        badge = route ? `破差番·转${route}` : '退步凑高番';
        tone = 'good';
      } else if (diffanHint && presetId === 'guobiao' && turnRes.shanten === 0) {
        badge = `差番 ${diffanHint.maxFan}/8`;
        tone = 'warn';
      }

      return {
        tone,
        badge,
        actionLabel: `打 ${tileName(dTile)}`,
        reason: formatTurnDiscardReason(turnRes, hand, melds, presetId, state, visibleCounts, wallRem),
        recommendTile: dTile,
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
    const route = dominantSuitHint(hand, melds);
    return {
      tone: 'warn',
      badge: route ? `转${route}` : `差番 ${diffanHint.maxFan}/8`,
      actionLabel: route ? `下轮转${route}` : '等待换张凑番',
      reason: route
        ? `当前仅 ${diffanHint.maxFan} 番差番，下轮摸牌优先甩杂牌转${route}凑满 8 番。`
        : `牌型已听但最高仅 ${diffanHint.maxFan} 番（不足 8 番），下轮摸牌尝试改凑高番。`,
      recommendTile: null,
      recommendAct: null,
      recommendSuit: null,
    };
  }

  const summary = evaluateHandSummaryWithKobalab(state, preset);
  const dir = summarizeWaitingTip(hand, melds, presetId, state, wallRem);
  const actor = SEAT_NAMES[state.currentTurn] || '对手';
  return {
    tone: 'neutral',
    badge: shantenLabel(summary.shanten, false),
    actionLabel: dir.short,
    reason: `${actor}思考中 · ${dir.tip}`,
    recommendTile: null,
    recommendAct: null,
    recommendSuit: null,
  };
}
