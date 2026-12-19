/**
 * Texas Hold'em AI decision module.
 * - Strictly consumes only `createRedactedView(state, seat)` (zero access to
 *   undealt deck or hidden opponent hole cards).
 * - Distinct personalities:
 *   - tight (左家): selective, folds junk, bets strong made hands
 *   - aggressive (对家): raises often, continuation-bets and semi-bluffs
 *   - calling (右家): calls wide, rarely folds preflop or with any piece/draw
 * - Sub-millisecond heuristic evaluation, always returns a legal action.
 */

const query = new URL(import.meta.url).search;
const { cardRank, cardSuit, evaluateBestHand } = await import(
  new URL(`./engine.js${query}`, import.meta.url).href
);

function deterministicRoll(view) {
  let h = (view.handNo * 2654435761) >>> 0;
  h = (h ^ (view.mySeat * 1597334677)) >>> 0;
  h = (h ^ (view.pot * 374761393)) >>> 0;
  h = (h ^ (view.currentBet * 668265263)) >>> 0;
  for (const c of view.myHoleCards || []) {
    h = (Math.imul(h ^ (c + 1), 2246822519)) >>> 0;
  }
  for (const c of view.communityCards || []) {
    h = (Math.imul(h ^ (c + 17), 3266489917)) >>> 0;
  }
  h = (h ^ (h >>> 15)) >>> 0;
  return (h % 1000) / 1000;
}

/** Scores 2-card starting hand in [0, 1]. */
function scorePreflopHand(holeCards) {
  if (!Array.isArray(holeCards) || holeCards.length !== 2) return 0.1;
  const r1 = cardRank(holeCards[0]);
  const r2 = cardRank(holeCards[1]);
  const hi = Math.max(r1, r2);
  const lo = Math.min(r1, r2);
  const suited = cardSuit(holeCards[0]) === cardSuit(holeCards[1]);

  if (hi === lo) {
    // Pairs: 22 ~ 0.52 up to AA ~ 0.98
    return Math.min(0.98, 0.48 + (hi / 14) * 0.5);
  }

  let score = (hi * 2 + lo) / 42; // 0.14 .. 0.95
  if (suited) score += 0.08;
  const gap = hi - lo;
  if (gap === 1) score += 0.06;
  else if (gap === 2) score += 0.03;
  else if (gap >= 5) score -= 0.06;

  if (hi === 14) score += 0.08;
  else if (hi === 13 && lo >= 9) score += 0.04;

  return Math.max(0.05, Math.min(0.94, score));
}

function detectDrawStrength(allCards) {
  const suits = [0, 0, 0, 0];
  const ranks = new Set();
  for (const c of allCards) {
    suits[cardSuit(c)] += 1;
    ranks.add(cardRank(c));
  }
  const flushDraw = suits.some((cnt) => cnt === 4);
  if (ranks.has(14)) ranks.add(1);
  let straightDraw = false;
  for (let low = 1; low <= 10; low += 1) {
    let hits = 0;
    for (let r = low; r < low + 5; r += 1) {
      if (ranks.has(r)) hits += 1;
    }
    if (hits === 4) {
      straightDraw = true;
      break;
    }
  }
  return (flushDraw ? 0.18 : 0) + (straightDraw ? 0.12 : 0);
}

/** Scores postflop hand + draw potential in [0, 1]. */
function scorePostflopHand(holeCards, communityCards) {
  const all = [...holeCards, ...communityCards];
  const best = evaluateBestHand(all);
  let base = 0.15;
  switch (best.category) {
    case 9:
    case 8:
      base = 0.99;
      break;
    case 7:
      base = 0.97;
      break;
    case 6:
      base = 0.94;
      break;
    case 5:
      base = 0.88;
      break;
    case 4:
      base = 0.83;
      break;
    case 3:
      base = 0.76;
      break;
    case 2:
      base = 0.64 + (best.tiebreakers[0] / 14) * 0.08;
      break;
    case 1: {
      const boardOnly = communityCards.length >= 5 ? evaluateBestHand(communityCards) : null;
      const isBoardPair =
        boardOnly && boardOnly.category === 1 && boardOnly.tiebreakers[0] === best.tiebreakers[0];
      base = isBoardPair ? 0.24 : 0.42 + (best.tiebreakers[0] / 14) * 0.16;
      break;
    }
    default: {
      const hi = Math.max(cardRank(holeCards[0]), cardRank(holeCards[1]));
      base = 0.12 + (hi / 14) * 0.14;
      break;
    }
  }
  const drawBonus = communityCards.length < 5 ? detectDrawStrength(all) : 0;
  return Math.min(0.99, base + drawBonus);
}

function clampRaiseAmount(raiseAction, desired) {
  const rounded = Math.round(desired);
  return Math.max(raiseAction.minRaiseTo, Math.min(raiseAction.maxRaiseTo, rounded));
}

/**
 * Chooses a legal action using only the redacted view for `view.mySeat`.
 */
export function chooseAiAction(view) {
  const seat = view.mySeat;
  const me = view.players[seat];
  const legal = view.legalActions || [];
  const checkAct = legal.find((a) => a.action === 'check');
  const callAct = legal.find((a) => a.action === 'call');
  const raiseAct = legal.find((a) => a.action === 'raise');
  const allinAct = legal.find((a) => a.action === 'allin');
  const foldAct = legal.find((a) => a.action === 'fold');

  if (legal.length === 0) {
    return { type: 'ACTION', seat, action: 'check' };
  }

  const style = me?.style || 'tight';
  const toCall = callAct ? callAct.amount : 0;
  const potOdds = toCall > 0 ? toCall / Math.max(1, view.pot + toCall) : 0;
  const roll = deterministicRoll(view);

  const strength =
    view.phase === 'preflop'
      ? scorePreflopHand(view.myHoleCards)
      : scorePostflopHand(view.myHoleCards, view.communityCards);

  const bb = view.bigBlind || 20;
  const pot = Math.max(bb, view.pot || bb);

  if (style === 'tight') {
    // Tight: disciplined fold threshold, value raise with strong hands
    if (strength >= 0.78) {
      if (raiseAct && (view.currentBet <= bb * 4 || strength >= 0.88)) {
        const size = view.currentBet === 0
          ? Math.max(raiseAct.minRaiseTo, Math.floor(pot * 0.65))
          : Math.max(raiseAct.minRaiseTo, view.currentBet + Math.floor(pot * 0.5));
        if (size >= me.streetBet + me.chips && allinAct && strength >= 0.9) {
          return { type: 'ACTION', seat, action: 'allin' };
        }
        return { type: 'ACTION', seat, action: 'raise', amount: clampRaiseAmount(raiseAct, size) };
      }
      if (callAct) return { type: 'ACTION', seat, action: 'call' };
      if (checkAct) return { type: 'ACTION', seat, action: 'check' };
    }
    if (strength >= 0.55) {
      if (checkAct) {
        if (raiseAct && roll < 0.28) {
          return { type: 'ACTION', seat, action: 'raise', amount: raiseAct.minRaiseTo };
        }
        return { type: 'ACTION', seat, action: 'check' };
      }
      if (callAct && (toCall <= bb * 3 || potOdds < 0.34)) {
        return { type: 'ACTION', seat, action: 'call' };
      }
    }
    if (checkAct) return { type: 'ACTION', seat, action: 'check' };
    if (callAct && toCall <= bb && strength >= 0.42) {
      return { type: 'ACTION', seat, action: 'call' };
    }
    return { type: 'ACTION', seat, action: foldAct ? 'fold' : legal[0].action };
  }

  if (style === 'aggressive') {
    // Aggressive: raises often with good hands and mixes semi-bluffs
    if (strength >= 0.68 || (checkAct && strength >= 0.48 && roll < 0.45)) {
      if (raiseAct && view.currentBet <= bb * 6) {
        const mult = strength >= 0.85 ? 0.8 : 0.55;
        const desired = view.currentBet === 0
          ? Math.max(raiseAct.minRaiseTo, Math.floor(pot * mult))
          : Math.max(raiseAct.minRaiseTo, view.currentBet + Math.max(bb, Math.floor(pot * mult)));
        if (desired >= me.streetBet + me.chips && allinAct && strength >= 0.86) {
          return { type: 'ACTION', seat, action: 'allin' };
        }
        return { type: 'ACTION', seat, action: 'raise', amount: clampRaiseAmount(raiseAct, desired) };
      }
      if (callAct && (strength >= 0.65 || toCall <= pot)) {
        return { type: 'ACTION', seat, action: 'call' };
      }
      if (checkAct) return { type: 'ACTION', seat, action: 'check' };
    }
    if (strength >= 0.44 || (view.phase === 'preflop' && toCall <= bb && roll < 0.7)) {
      if (checkAct) return { type: 'ACTION', seat, action: 'check' };
      if (callAct && (toCall <= bb * 4 || potOdds < 0.4)) {
        return { type: 'ACTION', seat, action: 'call' };
      }
    }
    if (checkAct) return { type: 'ACTION', seat, action: 'check' };
    if (callAct && toCall <= bb * 0.5) return { type: 'ACTION', seat, action: 'call' };
    return { type: 'ACTION', seat, action: foldAct ? 'fold' : legal[0].action };
  }

  // Calling station (右家): loves seeing flops & showdowns, rarely raises without monsters
  if (strength >= 0.86 && raiseAct && roll < 0.65) {
    const desired = Math.max(raiseAct.minRaiseTo, view.currentBet + bb);
    return { type: 'ACTION', seat, action: 'raise', amount: clampRaiseAmount(raiseAct, desired) };
  }
  if (checkAct) {
    if (raiseAct && strength >= 0.72 && roll < 0.25) {
      return { type: 'ACTION', seat, action: 'raise', amount: raiseAct.minRaiseTo };
    }
    return { type: 'ACTION', seat, action: 'check' };
  }
  if (callAct) {
    if (strength >= 0.32 || toCall <= bb * 2 || potOdds <= 0.36) {
      return { type: 'ACTION', seat, action: 'call' };
    }
  }
  return { type: 'ACTION', seat, action: foldAct ? 'fold' : legal[0].action };
}
