/**
 * Blackjack (21点) pure state machine, shoe PRNG, hand evaluator, and
 * Basic Strategy beginner advisor.
 *
 * Zero DOM dependencies, deterministic Mulberry32 PRNG, pure JSON state.
 * Card encoding: integer 0..51 where suit = Math.floor(id / 13) [0:♠,1:♥,2:♣,3:♦]
 * and rank = (id % 13) + 1 [1:A, 2..10, 11:J, 12:Q, 13:K].
 */

export const SAVE_VERSION = 1;
export const DEFAULT_BANKROLL = 1000;
export const RELIEF_AMOUNT = 1000;
export const MIN_BET = 10;
export const CHIP_VALUES = Object.freeze([10, 25, 50, 100]);
export const SUIT_GLYPHS = Object.freeze(['♠', '♥', '♣', '♦']);
export const RANK_LABELS = Object.freeze([
  '', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K',
]);

export const BLACKJACK_MODES = Object.freeze({
  classic: Object.freeze({
    id: 'classic',
    name: '经典局',
    shortName: '经典局',
    decks: 6,
    cutRatio: 0.25,
    description: '6副牌标准赌场靴 · 庄家软17停牌 · 3:2黑杰克',
  }),
  single: Object.freeze({
    id: 'single',
    name: '单副快局',
    shortName: '单副快局',
    decks: 1,
    cutRatio: 0.25,
    description: '单副52张快节奏 · 更易记牌算牌 · 随时洗牌',
  }),
  tutorial: Object.freeze({
    id: 'tutorial',
    name: '教学局',
    shortName: '教学局',
    decks: 6,
    cutRatio: 0.25,
    forceAdvisor: true,
    description: '6副牌 + 强制实时参谋 + 手把手大白话解说',
  }),
});

export const VALID_MODES = Object.freeze(['classic', 'single', 'tutorial']);
export const VALID_PHASES = Object.freeze([
  'betting',
  'insurance',
  'player_turn',
  'dealer_turn',
  'round_over',
]);

function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function cardSuit(cardId) {
  return Math.floor(cardId / 13);
}

export function cardRank(cardId) {
  return (cardId % 13) + 1;
}

export function cardColor(cardId) {
  const suit = cardSuit(cardId);
  return suit === 1 || suit === 3 ? 'red' : 'black';
}

export function cardPointValue(cardId) {
  const rank = cardRank(cardId);
  if (rank === 1) return 11;
  if (rank >= 10) return 10;
  return rank;
}

export function formatCardLabel(cardId) {
  if (!Number.isInteger(cardId) || cardId < 0 || cardId > 51) return '?';
  return `${RANK_LABELS[cardRank(cardId)]}${SUIT_GLYPHS[cardSuit(cardId)]}`;
}

function normalizeRankInput(card) {
  if (Number.isInteger(card) && card >= 0 && card <= 51) {
    return cardRank(card);
  }
  if (card && typeof card === 'object') {
    const r = card.rank;
    if (Number.isInteger(r) && r >= 1 && r <= 13) return r;
    if (typeof r === 'string') {
      const upper = r.trim().toUpperCase();
      if (upper === 'A') return 1;
      if (upper === 'J') return 11;
      if (upper === 'Q') return 12;
      if (upper === 'K') return 13;
      const num = Number(upper);
      if (Number.isInteger(num) && num >= 2 && num <= 10) return num;
    }
  }
  return null;
}

/**
 * Evaluates a Blackjack hand.
 * Accepts integer card IDs (0..51) or { rank, suit } objects.
 * Returns { total, soft, isBlackjack, isBust, label }.
 */
export function evaluateHand(cards) {
  const list = Array.isArray(cards) ? cards : [];
  if (list.length === 0) {
    return {
      total: 0,
      soft: false,
      isBlackjack: false,
      isBust: false,
      label: '0 点',
    };
  }

  let aces = 0;
  let minTotal = 0;
  for (const card of list) {
    const rank = normalizeRankInput(card);
    if (rank === null) continue;
    if (rank === 1) {
      aces += 1;
      minTotal += 1;
    } else if (rank >= 10) {
      minTotal += 10;
    } else {
      minTotal += rank;
    }
  }

  const soft = aces > 0 && minTotal + 10 <= 21;
  const total = soft ? minTotal + 10 : minTotal;
  const isBlackjack = list.length === 2 && total === 21;
  const isBust = total > 21;

  let label;
  if (isBlackjack) {
    label = '黑杰克 21!';
  } else if (isBust) {
    label = `爆牌 ${total}`;
  } else if (soft) {
    label = `软 ${total} (${total - 10}/${total})`;
  } else {
    label = `硬 ${total} 点`;
  }

  return { total, soft, isBlackjack, isBust, label };
}

export function getModeConfig(mode) {
  return BLACKJACK_MODES[mode] || BLACKJACK_MODES.classic;
}

export function getCutRemaining(mode) {
  const cfg = getModeConfig(mode);
  return Math.floor(cfg.decks * 52 * cfg.cutRatio);
}

export function buildShoe(decks, seed) {
  const count = Math.max(1, Number(decks) || 6);
  const shoe = [];
  for (let d = 0; d < count; d += 1) {
    for (let id = 0; id < 52; id += 1) {
      shoe.push(id);
    }
  }
  const rng = mulberry32(seed >>> 0);
  for (let i = shoe.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = shoe[i];
    shoe[i] = shoe[j];
    shoe[j] = tmp;
  }
  return shoe;
}

function makeStats() {
  return {
    rounds: 0,
    wins: 0,
    losses: 0,
    pushes: 0,
    blackjacks: 0,
    streak: 0,
    bestStreak: 0,
  };
}

function makeHand(cards, bet, { isSplit = false } = {}) {
  return {
    cards: cards.slice(),
    bet,
    isSplit,
    isDoubled: false,
    isSurrendered: false,
    stood: false,
    outcome: null,
    payout: 0,
    net: 0,
  };
}

export function createInitialBlackjackState({
  seed = 20260410,
  mode = 'classic',
  bankroll = DEFAULT_BANKROLL,
  advisorEnabled = true,
  guideSeen = false,
} = {}) {
  const safeMode = VALID_MODES.includes(mode) ? mode : 'classic';
  const cfg = getModeConfig(safeMode);
  const safeSeed = Number.isInteger(seed) && seed >= 0 ? (seed >>> 0) : 20260410;
  const safeBankroll = Number.isInteger(bankroll) && bankroll >= 0 ? bankroll : DEFAULT_BANKROLL;
  return {
    version: SAVE_VERSION,
    mode: safeMode,
    phase: 'betting',
    seed: safeSeed,
    shoeCount: 1,
    cutRemaining: getCutRemaining(safeMode),
    shoe: buildShoe(cfg.decks, safeSeed),
    justReshuffled: false,
    bankroll: safeBankroll,
    bet: 0,
    lastBet: 50,
    insuranceBet: 0,
    insurancePayout: 0,
    insuranceNet: 0,
    dealerHand: [],
    dealerHoleRevealed: false,
    hands: [],
    activeHandIndex: 0,
    advisorEnabled: cfg.forceAdvisor ? true : Boolean(advisorEnabled),
    guideSeen: Boolean(guideSeen),
    stats: makeStats(),
  };
}

function isHalfChip(val) {
  return typeof val === 'number' && Number.isFinite(val) && Number.isInteger(val * 2);
}

function isNonNegHalfChip(val) {
  return isHalfChip(val) && val >= 0;
}

export function isValidBlackjackState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return false;
  if (state.version !== SAVE_VERSION) return false;
  if (!VALID_MODES.includes(state.mode)) return false;
  if (!VALID_PHASES.includes(state.phase)) return false;
  if (!Number.isInteger(state.seed) || state.seed < 0) return false;
  if (!Number.isInteger(state.shoeCount) || state.shoeCount < 1) return false;
  if (!Number.isInteger(state.cutRemaining) || state.cutRemaining < 0) return false;

  const cfg = getModeConfig(state.mode);
  if (!Array.isArray(state.shoe) || state.shoe.length > cfg.decks * 52) return false;
  for (const card of state.shoe) {
    if (!Number.isInteger(card) || card < 0 || card > 51) return false;
  }

  const chipFields = ['bankroll', 'bet', 'lastBet', 'insuranceBet', 'insurancePayout'];
  for (const key of chipFields) {
    if (!isNonNegHalfChip(state[key])) return false;
  }
  if (!isHalfChip(state.insuranceNet)) return false;
  if (typeof state.dealerHoleRevealed !== 'boolean') return false;
  if (typeof state.advisorEnabled !== 'boolean') return false;
  if (typeof state.guideSeen !== 'boolean') return false;

  if (!Array.isArray(state.dealerHand)) return false;
  for (const card of state.dealerHand) {
    if (!Number.isInteger(card) || card < 0 || card > 51) return false;
  }

  if (!Array.isArray(state.hands) || state.hands.length > 2) return false;
  for (const hand of state.hands) {
    if (!hand || typeof hand !== 'object' || Array.isArray(hand)) return false;
    if (!Array.isArray(hand.cards) || hand.cards.length === 0) return false;
    for (const card of hand.cards) {
      if (!Number.isInteger(card) || card < 0 || card > 51) return false;
    }
    if (!isHalfChip(hand.bet) || hand.bet <= 0) return false;
    if (!isNonNegHalfChip(hand.payout)) return false;
    if (!isHalfChip(hand.net)) return false;
    if (
      typeof hand.isSplit !== 'boolean' ||
      typeof hand.isDoubled !== 'boolean' ||
      typeof hand.isSurrendered !== 'boolean' ||
      typeof hand.stood !== 'boolean'
    ) {
      return false;
    }
  }

  if (!Number.isInteger(state.activeHandIndex) || state.activeHandIndex < 0) return false;
  if (state.phase === 'betting') {
    if (state.hands.length !== 0 || state.dealerHand.length !== 0) return false;
  } else {
    if (state.hands.length < 1 || state.dealerHand.length < 2) return false;
    if (state.phase === 'insurance') {
      if (state.hands.length !== 1 || state.dealerHand.length !== 2 || state.dealerHoleRevealed) return false;
    }
    if (state.phase === 'player_turn') {
      if (state.dealerHoleRevealed) return false;
      if (state.activeHandIndex >= state.hands.length) return false;
      const activeHand = state.hands[state.activeHandIndex];
      const activeEval = evaluateHand(activeHand.cards);
      if (activeHand.stood || activeHand.isSurrendered || activeEval.isBust || activeEval.total >= 21) {
        return false;
      }
    }
    if (state.phase === 'dealer_turn' || state.phase === 'round_over') {
      if (!state.dealerHoleRevealed) return false;
    }
  }

  const stats = state.stats;
  if (!stats || typeof stats !== 'object' || Array.isArray(stats)) return false;
  for (const key of ['rounds', 'wins', 'losses', 'pushes', 'blackjacks', 'streak', 'bestStreak']) {
    if (!Number.isInteger(stats[key]) || stats[key] < 0) return false;
  }

  return true;
}

export function getLegalActions(state) {
  if (!state) return [];
  switch (state.phase) {
    case 'betting': {
      const actions = [];
      if (state.bankroll < MIN_BET && state.bet === 0) {
        actions.push('claim_relief');
      } else {
        for (const chip of CHIP_VALUES) {
          if (state.bankroll >= chip) actions.push(`add_chip:${chip}`);
        }
        if (state.bet > 0) actions.push('clear_bet');
        if (state.lastBet > 0 && state.bankroll + state.bet >= MIN_BET && state.bet !== Math.min(state.lastBet, state.bankroll + state.bet)) {
          actions.push('rebet');
        }
        if (state.bet >= MIN_BET) actions.push('deal');
      }
      return actions;
    }
    case 'insurance':
      return ['insurance_buy', 'insurance_skip'];
    case 'player_turn': {
      const hand = state.hands[state.activeHandIndex];
      if (!hand) return [];
      const ev = evaluateHand(hand.cards);
      if (ev.isBust || ev.total >= 21 || hand.stood) return [];
      const actions = ['hit', 'stand'];
      if (hand.cards.length === 2) {
        if (state.bankroll >= hand.bet) actions.push('double');
        if (
          state.hands.length === 1 &&
          state.bankroll >= hand.bet &&
          cardPointValue(hand.cards[0]) === cardPointValue(hand.cards[1])
        ) {
          actions.push('split');
        }
        if (state.hands.length === 1 && !hand.isSplit) {
          actions.push('surrender');
        }
      }
      return actions;
    }
    case 'dealer_turn':
      return ['dealer_step'];
    case 'round_over': {
      if (state.bankroll < MIN_BET) return ['claim_relief'];
      return ['next_round', 'rebet'];
    }
    default:
      return [];
  }
}

function drawCard(state, events) {
  if (state.shoe.length === 0) {
    reshuffleShoe(state, events, 'empty');
  }
  return state.shoe.pop();
}

function reshuffleShoe(state, events, reason = 'cut') {
  const cfg = getModeConfig(state.mode);
  state.shoeCount += 1;
  const nextSeed = (state.seed ^ Math.imul(state.shoeCount, 0x9e3779b9)) >>> 0;
  state.shoe = buildShoe(cfg.decks, nextSeed);
  state.cutRemaining = getCutRemaining(state.mode);
  state.justReshuffled = true;
  events.push({ type: 'SHOE_RESHUFFLED', shoeCount: state.shoeCount, reason });
}

function settleRound(state, events) {
  const dEval = evaluateHand(state.dealerHand);
  state.dealerHoleRevealed = true;
  state.phase = 'round_over';

  let totalNet = state.insuranceNet;
  let hasBlackjackWin = false;
  let allBust = true;
  let anyWin = false;

  for (let i = 0; i < state.hands.length; i += 1) {
    const hand = state.hands[i];
    const pEval = evaluateHand(hand.cards);
    if (!pEval.isBust) allBust = false;

    let payout = 0;
    let outcome = 'lose';

    if (hand.isSurrendered) {
      payout = hand.bet / 2;
      outcome = 'surrender';
    } else if (pEval.isBust) {
      payout = 0;
      outcome = 'bust';
    } else if (!hand.isSplit && pEval.isBlackjack && !dEval.isBlackjack) {
      payout = hand.bet + (hand.bet * 3) / 2;
      outcome = 'blackjack';
      hasBlackjackWin = true;
      anyWin = true;
    } else if (!hand.isSplit && pEval.isBlackjack && dEval.isBlackjack) {
      payout = hand.bet;
      outcome = 'push';
    } else if (dEval.isBlackjack) {
      payout = 0;
      outcome = 'lose';
    } else if (dEval.isBust || pEval.total > dEval.total) {
      payout = hand.bet * 2;
      outcome = 'win';
      anyWin = true;
    } else if (pEval.total === dEval.total) {
      payout = hand.bet;
      outcome = 'push';
    } else {
      payout = 0;
      outcome = 'lose';
    }

    hand.outcome = outcome;
    hand.payout = payout;
    hand.net = payout - hand.bet;
    state.bankroll += payout;
    totalNet += hand.net;
  }

  state.stats.rounds += 1;
  if (hasBlackjackWin) state.stats.blackjacks += 1;

  if (totalNet > 0 || (totalNet === 0 && anyWin && state.hands.length === 1)) {
    state.stats.wins += 1;
    state.stats.streak += 1;
    state.stats.bestStreak = Math.max(state.stats.bestStreak, state.stats.streak);
  } else if (totalNet < 0) {
    state.stats.losses += 1;
    state.stats.streak = 0;
  } else {
    state.stats.pushes += 1;
  }

  events.push({
    type: 'ROUND_SETTLED',
    totalNet,
    hasBlackjackWin,
    playerBlackjack: hasBlackjackWin,
    allBust,
    dealerTotal: dEval.total,
    outcomes: state.hands.map((h) => ({ outcome: h.outcome, net: h.net, payout: h.payout })),
  });
}

function advancePlayerTurnOrDealer(state, events) {
  while (state.activeHandIndex < state.hands.length) {
    const hand = state.hands[state.activeHandIndex];
    const ev = evaluateHand(hand.cards);
    if (ev.isBust || ev.total === 21) {
      hand.stood = true;
    }
    if (!hand.stood) {
      return;
    }
    state.activeHandIndex += 1;
  }

  // All hands resolved.
  const allFinishedWithoutDealer = state.hands.every(
    (h) => h.isSurrendered || evaluateHand(h.cards).isBust,
  );
  if (allFinishedWithoutDealer) {
    settleRound(state, events);
    return;
  }

  state.phase = 'dealer_turn';
  state.dealerHoleRevealed = true;
  events.push({ type: 'DEALER_TURN_STARTED', dealerCards: state.dealerHand.slice() });
}

function startNewDeal(state, events) {
  if (state.bet < MIN_BET) {
    events.push({ type: 'INVALID_ACTION', reason: '请先放置筹码下注' });
    return;
  }

  state.justReshuffled = false;
  if (state.shoe.length <= state.cutRemaining || state.shoe.length < 15) {
    reshuffleShoe(state, events, 'cut');
  }

  const wager = state.bet;
  state.lastBet = wager;
  state.bet = 0;
  state.insuranceBet = 0;
  state.insurancePayout = 0;
  state.insuranceNet = 0;

  const p1 = drawCard(state, events);
  const d1 = drawCard(state, events);
  const p2 = drawCard(state, events);
  const d2 = drawCard(state, events);

  state.hands = [makeHand([p1, p2], wager)];
  state.activeHandIndex = 0;
  state.dealerHand = [d1, d2];
  state.dealerHoleRevealed = false;

  events.push({ type: 'ROUND_DEALT', wager });

  const pEval = evaluateHand(state.hands[0].cards);
  const dEval = evaluateHand(state.dealerHand);
  const dealerShowsAce = cardRank(d1) === 1;
  const maxInsurance = wager / 2;

  if (dealerShowsAce && !pEval.isBlackjack && maxInsurance > 0 && state.bankroll >= maxInsurance) {
    state.phase = 'insurance';
    events.push({ type: 'INSURANCE_OFFERED', cost: maxInsurance });
    return;
  }

  if (pEval.isBlackjack || dEval.isBlackjack) {
    settleRound(state, events);
    return;
  }

  state.phase = 'player_turn';
}

function resolveInsuranceDecision(state, buy, events) {
  const wager = state.hands[0].bet;
  const cost = wager / 2;
  if (buy) {
    if (cost <= 0 || state.bankroll < cost) {
      events.push({ type: 'INVALID_ACTION', reason: '筹码不足以购买保险' });
      return;
    }
    state.bankroll -= cost;
    state.insuranceBet = cost;
  } else {
    state.insuranceBet = 0;
  }

  const dEval = evaluateHand(state.dealerHand);
  if (dEval.isBlackjack) {
    if (state.insuranceBet > 0) {
      state.insurancePayout = state.insuranceBet * 3;
      state.insuranceNet = state.insurancePayout - state.insuranceBet;
      state.bankroll += state.insurancePayout;
    } else {
      state.insurancePayout = 0;
      state.insuranceNet = 0;
    }
    events.push({
      type: 'INSURANCE_RESOLVED',
      bought: buy,
      dealerBlackjack: true,
      insuranceNet: state.insuranceNet,
    });
    settleRound(state, events);
    return;
  }

  state.insurancePayout = 0;
  state.insuranceNet = -state.insuranceBet;
  events.push({
    type: 'INSURANCE_RESOLVED',
    bought: buy,
    dealerBlackjack: false,
    insuranceNet: state.insuranceNet,
  });

  state.phase = 'player_turn';
  advancePlayerTurnOrDealer(state, events);
}

function runDealerStep(state, events) {
  if (state.phase !== 'dealer_turn') return;
  if (!state.dealerHoleRevealed) {
    state.dealerHoleRevealed = true;
    events.push({ type: 'DEALER_REVEALED', dealerCards: state.dealerHand.slice() });
    return;
  }
  const dEval = evaluateHand(state.dealerHand);
  // S17: dealer must hit on <= 16, stands on all 17s (soft or hard)
  if (dEval.total < 17) {
    const card = drawCard(state, events);
    state.dealerHand.push(card);
    const nextEval = evaluateHand(state.dealerHand);
    events.push({ type: 'DEALER_DREW', card, total: nextEval.total });
    if (nextEval.total >= 17) {
      settleRound(state, events);
    }
  } else {
    settleRound(state, events);
  }
}

export function dispatchBlackjackCommand(prevState, command) {
  const state = cloneState(prevState);
  const events = [];
  const type = command?.type;

  switch (type) {
    case 'add_chip': {
      if (state.phase !== 'betting') {
        events.push({ type: 'INVALID_ACTION', reason: '当前阶段不能加注' });
        break;
      }
      const amount = Number(command.amount);
      if (!Number.isInteger(amount) || amount <= 0 || state.bankroll < amount) {
        events.push({ type: 'INVALID_ACTION', reason: '筹码不足' });
        break;
      }
      state.bankroll -= amount;
      state.bet += amount;
      state.justReshuffled = false;
      events.push({ type: 'CHIP_ADDED', amount, bet: state.bet });
      break;
    }

    case 'clear_bet': {
      if (state.phase !== 'betting') {
        events.push({ type: 'INVALID_ACTION', reason: '当前阶段不能清零下注' });
        break;
      }
      if (state.bet > 0) {
        state.bankroll += state.bet;
        state.bet = 0;
        events.push({ type: 'BET_CLEARED' });
      }
      break;
    }

    case 'rebet': {
      if (state.phase === 'round_over') {
        if (state.bankroll < MIN_BET) {
          events.push({ type: 'INVALID_ACTION', reason: '筹码不足，请先领救济金' });
          break;
        }
        state.dealerHand = [];
        state.dealerHoleRevealed = false;
        state.hands = [];
        state.activeHandIndex = 0;
        state.insuranceBet = 0;
        state.insurancePayout = 0;
        state.insuranceNet = 0;
        state.phase = 'betting';
        if (state.shoe.length <= state.cutRemaining) {
          reshuffleShoe(state, events, 'cut');
        }
      } else if (state.phase !== 'betting') {
        events.push({ type: 'INVALID_ACTION', reason: '当前阶段不能续押' });
        break;
      }
      const target = Math.min(state.lastBet || 50, state.bankroll + state.bet);
      if (target < MIN_BET) {
        events.push({ type: 'INVALID_ACTION', reason: '筹码不足以续押' });
        break;
      }
      state.bankroll = state.bankroll + state.bet - target;
      state.bet = target;
      events.push({ type: 'REBET_PLACED', bet: state.bet });
      if (command.autoDeal) {
        startNewDeal(state, events);
      }
      break;
    }

    case 'next_round': {
      if (state.phase !== 'round_over') {
        events.push({ type: 'INVALID_ACTION', reason: '本局尚未结束' });
        break;
      }
      state.dealerHand = [];
      state.dealerHoleRevealed = false;
      state.hands = [];
      state.activeHandIndex = 0;
      state.insuranceBet = 0;
      state.insurancePayout = 0;
      state.insuranceNet = 0;
      state.phase = 'betting';
      state.justReshuffled = false;
      if (state.shoe.length <= state.cutRemaining) {
        reshuffleShoe(state, events, 'cut');
      }
      if (command.rebet && state.bankroll >= MIN_BET) {
        const target = Math.min(state.lastBet || 50, state.bankroll);
        state.bankroll -= target;
        state.bet = target;
        events.push({ type: 'REBET_PLACED', bet: state.bet });
        if (command.autoDeal) {
          startNewDeal(state, events);
        }
      } else {
        events.push({ type: 'NEXT_ROUND_READY' });
      }
      break;
    }

    case 'deal': {
      if (state.phase !== 'betting') {
        events.push({ type: 'INVALID_ACTION', reason: '当前不在下注阶段' });
        break;
      }
      startNewDeal(state, events);
      break;
    }

    case 'insurance_buy': {
      if (state.phase !== 'insurance') {
        events.push({ type: 'INVALID_ACTION', reason: '当前没有保险选项' });
        break;
      }
      resolveInsuranceDecision(state, true, events);
      break;
    }

    case 'insurance_skip': {
      if (state.phase !== 'insurance') {
        events.push({ type: 'INVALID_ACTION', reason: '当前没有保险选项' });
        break;
      }
      resolveInsuranceDecision(state, false, events);
      break;
    }

    case 'hit': {
      if (state.phase !== 'player_turn') {
        events.push({ type: 'INVALID_ACTION', reason: '现在不是你的回合' });
        break;
      }
      const hand = state.hands[state.activeHandIndex];
      if (!hand || hand.stood || evaluateHand(hand.cards).isBust) break;
      const card = drawCard(state, events);
      hand.cards.push(card);
      const ev = evaluateHand(hand.cards);
      events.push({
        type: 'PLAYER_HIT',
        handIndex: state.activeHandIndex,
        card,
        total: ev.total,
        isBust: ev.isBust,
      });
      advancePlayerTurnOrDealer(state, events);
      break;
    }

    case 'stand': {
      if (state.phase !== 'player_turn') {
        events.push({ type: 'INVALID_ACTION', reason: '现在不是你的回合' });
        break;
      }
      const hand = state.hands[state.activeHandIndex];
      if (!hand || hand.stood) break;
      hand.stood = true;
      events.push({ type: 'PLAYER_STOOD', handIndex: state.activeHandIndex });
      advancePlayerTurnOrDealer(state, events);
      break;
    }

    case 'double': {
      if (state.phase !== 'player_turn') {
        events.push({ type: 'INVALID_ACTION', reason: '现在不是你的回合' });
        break;
      }
      const hand = state.hands[state.activeHandIndex];
      if (!hand || hand.cards.length !== 2 || state.bankroll < hand.bet) {
        events.push({ type: 'INVALID_ACTION', reason: '仅前两张且筹码足够时才能双倍' });
        break;
      }
      state.bankroll -= hand.bet;
      hand.bet *= 2;
      hand.isDoubled = true;
      const card = drawCard(state, events);
      hand.cards.push(card);
      hand.stood = true;
      const ev = evaluateHand(hand.cards);
      events.push({
        type: 'PLAYER_DOUBLED',
        handIndex: state.activeHandIndex,
        card,
        bet: hand.bet,
        total: ev.total,
        isBust: ev.isBust,
      });
      advancePlayerTurnOrDealer(state, events);
      break;
    }

    case 'split': {
      if (state.phase !== 'player_turn') {
        events.push({ type: 'INVALID_ACTION', reason: '现在不是你的回合' });
        break;
      }
      const hand = state.hands[state.activeHandIndex];
      if (
        !hand ||
        state.hands.length !== 1 ||
        hand.cards.length !== 2 ||
        cardPointValue(hand.cards[0]) !== cardPointValue(hand.cards[1]) ||
        state.bankroll < hand.bet
      ) {
        events.push({ type: 'INVALID_ACTION', reason: '需要两张同点数牌且筹码足够才能分牌' });
        break;
      }
      const baseBet = hand.bet;
      state.bankroll -= baseBet;
      const c1 = drawCard(state, events);
      const c2 = drawCard(state, events);
      state.hands = [
        makeHand([hand.cards[0], c1], baseBet, { isSplit: true }),
        makeHand([hand.cards[1], c2], baseBet, { isSplit: true }),
      ];
      state.activeHandIndex = 0;
      events.push({ type: 'PLAYER_SPLIT', bet: baseBet });
      advancePlayerTurnOrDealer(state, events);
      break;
    }

    case 'surrender': {
      if (state.phase !== 'player_turn') {
        events.push({ type: 'INVALID_ACTION', reason: '现在不是你的回合' });
        break;
      }
      const hand = state.hands[state.activeHandIndex];
      if (!hand || state.hands.length !== 1 || hand.isSplit || hand.cards.length !== 2) {
        events.push({ type: 'INVALID_ACTION', reason: '仅未分牌的前两张可投降' });
        break;
      }
      hand.isSurrendered = true;
      hand.stood = true;
      events.push({ type: 'PLAYER_SURRENDERED', handIndex: 0 });
      settleRound(state, events);
      break;
    }

    case 'dealer_step': {
      runDealerStep(state, events);
      break;
    }

    case 'dealer_play': {
      let guard = 0;
      while (state.phase === 'dealer_turn' && guard < 20) {
        runDealerStep(state, events);
        guard += 1;
      }
      break;
    }

    case 'claim_relief': {
      if (state.phase !== 'betting' && state.phase !== 'round_over') {
        events.push({ type: 'INVALID_ACTION', reason: '请先完成当前手牌再领救济金' });
        break;
      }
      if (state.bankroll >= MIN_BET || (state.phase === 'betting' && state.bet > 0)) {
        events.push({ type: 'INVALID_ACTION', reason: '筹码充足，暂无需救济金' });
        break;
      }
      state.bankroll = RELIEF_AMOUNT;
      state.bet = 0;
      state.dealerHand = [];
      state.dealerHoleRevealed = false;
      state.hands = [];
      state.activeHandIndex = 0;
      state.insuranceBet = 0;
      state.insurancePayout = 0;
      state.insuranceNet = 0;
      state.phase = 'betting';
      events.push({ type: 'RELIEF_CLAIMED', amount: RELIEF_AMOUNT, bankroll: state.bankroll });
      break;
    }

    case 'set_mode': {
      const nextMode = VALID_MODES.includes(command.mode) ? command.mode : null;
      if (!nextMode) {
        events.push({ type: 'INVALID_ACTION', reason: '无效模式' });
        break;
      }
      const isMidHand =
        state.phase === 'insurance' ||
        state.phase === 'player_turn' ||
        state.phase === 'dealer_turn';
      if (isMidHand && !command.force) {
        events.push({ type: 'INVALID_ACTION', reason: '牌局进行中，请先完成本手后再切换模式' });
        break;
      }
      const nextSeed = Number.isInteger(command.seed) && command.seed >= 0
        ? (command.seed >>> 0)
        : ((state.seed + 101) >>> 0);
      const keepStats = state.stats;
      const keepGuide = state.guideSeen;
      // Only refund un-dealt table chips in betting phase; mid-hand forfeit keeps remaining bankroll (no chip exploit)
      const refundedBankroll = state.phase === 'betting' ? state.bankroll + state.bet : state.bankroll;
      const fresh = createInitialBlackjackState({
        seed: nextSeed,
        mode: nextMode,
        bankroll: refundedBankroll,
        advisorEnabled: nextMode === 'tutorial' ? true : state.advisorEnabled,
        guideSeen: keepGuide,
      });
      fresh.stats = keepStats;
      Object.assign(state, fresh);
      events.push({ type: 'MODE_CHANGED', mode: nextMode, forfeitedMidHand: isMidHand });
      break;
    }

    case 'toggle_advisor': {
      if (state.mode === 'tutorial') {
        state.advisorEnabled = true;
        events.push({ type: 'ADVISOR_LOCKED_ON' });
      } else {
        state.advisorEnabled = command.enabled !== undefined
          ? Boolean(command.enabled)
          : !state.advisorEnabled;
        events.push({ type: 'ADVISOR_TOGGLED', enabled: state.advisorEnabled });
      }
      break;
    }

    case 'dismiss_onboarding': {
      state.guideSeen = true;
      events.push({ type: 'ONBOARDING_DISMISSED' });
      break;
    }

    case 'restart': {
      const nextSeed = Number.isInteger(command.seed) && command.seed >= 0
        ? (command.seed >>> 0)
        : ((state.seed + 0x9e3779b9) >>> 0);
      const fresh = createInitialBlackjackState({
        seed: nextSeed,
        mode: state.mode,
        bankroll: DEFAULT_BANKROLL,
        advisorEnabled: state.advisorEnabled,
        guideSeen: state.guideSeen,
      });
      Object.assign(state, fresh);
      events.push({ type: 'GAME_RESTARTED' });
      break;
    }

    default:
      events.push({ type: 'INVALID_ACTION', reason: `未知指令: ${String(type)}` });
      break;
  }

  return { state, events };
}

function dealerUpLabel(val) {
  if (val === 11) return 'A';
  return String(val);
}

/**
 * Beginner Basic Strategy Advisor (S17 6-deck / general basic strategy).
 * Returns { action, actionLabel, badge, tone, reason }.
 */
export function getBeginnerAdvice(state) {
  if (!state) return null;

  if (state.phase === 'betting') {
    if (state.bankroll < MIN_BET && state.bet === 0) {
      return {
        action: 'claim_relief',
        actionLabel: '领救济金',
        badge: '免费补充',
        tone: 'good',
        reason: '筹码不足最小下注，点「免费补足至 1,000」马上回桌继续！',
      };
    }
    if (state.bet < MIN_BET) {
      return {
        action: 'add_chip',
        actionLabel: '先放筹码',
        badge: '等待下注',
        tone: 'info',
        reason: '点下面 +10 / +25 / +50 / +100 筹码放到桌心，然后点红色「发牌」。',
      };
    }
    return {
      action: 'deal',
      actionLabel: '发牌',
      badge: `已押 ${state.bet}`,
      tone: 'good',
      reason: '筹码已到位！点「发牌」各发两张牌，凑近 21 点又别爆掉就赢。',
    };
  }

  if (state.phase === 'insurance') {
    return {
      action: 'insurance_skip',
      actionLabel: '跳过保险',
      badge: '不建议买',
      tone: 'safe',
      reason: '庄家底牌是 10 点，保险才赔。长期看不划算，建议跳过保险。',
    };
  }

  if (state.phase === 'dealer_turn') {
    return {
      action: null,
      actionLabel: '等待庄家',
      badge: '庄家补牌中',
      tone: 'info',
      reason: '庄家翻开暗牌：不到 17 点必须补牌，到 17 点（含软 17）立即停牌结算。',
    };
  }

  if (state.phase === 'round_over') {
    if (state.bankroll < MIN_BET) {
      return {
        action: 'claim_relief',
        actionLabel: '领救济金',
        badge: '免费补充',
        tone: 'good',
        reason: '筹码不足最小下注，点下方「免费补足至 1,000」立刻满血复活！',
      };
    }
    return {
      action: 'next_round',
      actionLabel: '续押下一局',
      badge: '已结算',
      tone: 'good',
      reason: '点「续押下一局」直接用上局注码开下一手，或点「改注」重选筹码。',
    };
  }

  // player_turn
  const hand = state.hands[state.activeHandIndex];
  if (!hand) return null;
  const ev = evaluateHand(hand.cards);
  const legal = new Set(getLegalActions(state));
  const dealerCard = state.dealerHand[0];
  const dealerVal = cardPointValue(dealerCard); // 2..10, 11 for Ace
  const dLabel = dealerUpLabel(dealerVal);
  const dealerWeak = dealerVal >= 2 && dealerVal <= 6;

  // 1. Pair splitting check
  if (legal.has('split') && hand.cards.length === 2) {
    const p1 = cardPointValue(hand.cards[0]);
    const p2 = cardPointValue(hand.cards[1]);
    if (p1 === p2) {
      if (p1 === 11) {
        return {
          action: 'split',
          actionLabel: '分牌',
          badge: '绝佳分牌',
          tone: 'good',
          reason: '一对 A 合一起只能算 2 或 12 点，拆成两手各带一张 A 更容易拿 21 点！',
        };
      }
      if (p1 === 8) {
        return {
          action: 'split',
          actionLabel: '分牌',
          badge: '拆掉16点',
          tone: 'good',
          reason: '16 点是最难受的牌，果断把一对 8 拆成两手 8 点，翻身机会大得多！',
        };
      }
      if (p1 === 9 && ![7, 10, 11].includes(dealerVal)) {
        return {
          action: 'split',
          actionLabel: '分牌',
          badge: '拆牌扩优',
          tone: 'good',
          reason: `庄家明牌 ${dLabel} 不强，把一对 9 分成两手高起点牌赢面更大！`,
        };
      }
      if ((p1 === 2 || p1 === 3 || p1 === 7) && dealerVal >= 2 && dealerVal <= 7) {
        return {
          action: 'split',
          actionLabel: '分牌',
          badge: '拆牌更优',
          tone: 'good',
          reason: `庄家明牌 ${dLabel} 偏弱，把一对 ${p1} 分成两手重新起跑更划算！`,
        };
      }
      if (p1 === 6 && dealerWeak) {
        return {
          action: 'split',
          actionLabel: '分牌',
          badge: '避开12点',
          tone: 'good',
          reason: `12 点很尴尬，庄家明牌 ${dLabel} 容易爆，分牌拼两手更好打！`,
        };
      }
      if (p1 === 4 && (dealerVal === 5 || dealerVal === 6)) {
        return {
          action: 'split',
          actionLabel: '分牌',
          badge: '趁庄家弱',
          tone: 'good',
          reason: `庄家明牌 ${dLabel} 极弱，分一对 4 多开一路抢赢面！`,
        };
      }
    }
  }

  // 2. Soft totals (usable Ace counted as 11)
  if (ev.soft) {
    if (ev.total >= 19) {
      return {
        action: 'stand',
        actionLabel: '停牌',
        badge: '稳赢大牌',
        tone: 'safe',
        reason: `你已经有软 ${ev.total} 点很稳了，停牌坐等庄家补牌！`,
      };
    }
    if (ev.total === 18) {
      if (dealerVal >= 3 && dealerVal <= 6 && legal.has('double')) {
        return {
          action: 'double',
          actionLabel: '双倍 ×2',
          badge: '加倍良机',
          tone: 'good',
          reason: `软 18 遇到庄家弱牌 ${dLabel}，加倍多赢一份；而且有 A 兜底不会爆！`,
        };
      }
      if (dealerVal >= 2 && dealerVal <= 8) {
        return {
          action: 'stand',
          actionLabel: '停牌',
          badge: '稳健停牌',
          tone: 'safe',
          reason: `18 点对上庄家 ${dLabel} 已经够稳，直接停牌最省心！`,
        };
      }
      return {
        action: 'hit',
        actionLabel: '要牌',
        badge: '绝不会爆',
        tone: 'safe',
        reason: `庄家明牌 ${dLabel} 很强，你有 A 算软 18，再要牌 A 会自动变 1 绝不会爆！`,
      };
    }
    if (ev.total === 17 && dealerVal >= 3 && dealerVal <= 6 && legal.has('double')) {
      return {
        action: 'double',
        actionLabel: '双倍 ×2',
        badge: '绝不会爆',
        tone: 'good',
        reason: `你有 A 算软 17 不会爆，庄家明牌 ${dLabel} 很弱，双倍最划算！`,
      };
    }
    if ((ev.total === 15 || ev.total === 16) && dealerVal >= 4 && dealerVal <= 6 && legal.has('double')) {
      return {
        action: 'double',
        actionLabel: '双倍 ×2',
        badge: '绝不会爆',
        tone: 'good',
        reason: `软 ${ev.total} 再补一张不会爆，趁庄家明牌 ${dLabel} 偏弱直接双倍！`,
      };
    }
    if ((ev.total === 13 || ev.total === 14) && (dealerVal === 5 || dealerVal === 6) && legal.has('double')) {
      return {
        action: 'double',
        actionLabel: '双倍 ×2',
        badge: '绝不会爆',
        tone: 'good',
        reason: `庄家明牌 ${dLabel} 最容易爆，软 ${ev.total} 不会爆牌，双倍抓机会！`,
      };
    }
    return {
      action: 'hit',
      actionLabel: '要牌',
      badge: '绝不会爆',
      tone: 'safe',
      reason: `你有 A 算软 ${ev.total}，再要牌 A 会自动变 1 不会爆，继续补高点数！`,
    };
  }

  // 3. Hard totals
  if (ev.total >= 17) {
    return {
      action: 'stand',
      actionLabel: '停牌',
      badge: '稳健停牌',
      tone: 'safe',
      reason: `你已经有硬 ${ev.total} 点，再要牌非常容易爆掉，稳稳停牌！`,
    };
  }

  if (ev.total >= 13 && ev.total <= 16) {
    if (dealerWeak) {
      return {
        action: 'stand',
        actionLabel: '停牌',
        badge: '小心爆牌',
        tone: 'warn',
        reason: `庄家明牌 ${dLabel} 必须补牌且很容易爆，你 ${ev.total} 点先停牌让庄家去冒险！`,
      };
    }
    return {
      action: 'hit',
      actionLabel: '要牌',
      badge: '小心爆牌',
      tone: 'warn',
      reason: `庄家明牌 ${dLabel} 偏强，硬 ${ev.total} 点不补很难赢，搏一张要牌${legal.has('surrender') && ev.total === 16 && dealerVal >= 9 ? '（怕爆也可投降保一半）' : ''}！`,
    };
  }

  if (ev.total === 12) {
    if (dealerVal >= 4 && dealerVal <= 6) {
      return {
        action: 'stand',
        actionLabel: '停牌',
        badge: '小心爆牌',
        tone: 'warn',
        reason: `庄家明牌 ${dLabel} 最容易爆，12 点先停牌别自己撞枪口！`,
      };
    }
    return {
      action: 'hit',
      actionLabel: '要牌',
      badge: '小心爆牌',
      tone: 'warn',
      reason: `12 点只有抽到 10/J/Q/K 才会爆（不到 1/3），对上庄家 ${dLabel} 还是要牌更划算。`,
    };
  }

  if (ev.total === 11) {
    if (dealerVal !== 11 && legal.has('double')) {
      return {
        action: 'double',
        actionLabel: '双倍 ×2',
        badge: '绝不会爆',
        tone: 'good',
        reason: `你 11 点绝不会爆，庄家明牌 ${dLabel}，抽到 10 点牌就是 21，双倍最划算！`,
      };
    }
    return {
      action: 'hit',
      actionLabel: '要牌',
      badge: '绝不会爆',
      tone: 'safe',
      reason: '你 11 点无论来什么牌都绝不会爆，放心要牌冲 21 点！',
    };
  }

  if (ev.total === 10) {
    if (dealerVal <= 9 && legal.has('double')) {
      return {
        action: 'double',
        actionLabel: '双倍 ×2',
        badge: '绝不会爆',
        tone: 'good',
        reason: `你 10 点绝不会爆，庄家明牌 ${dLabel} 不及你强，双倍搏 20 点最划算！`,
      };
    }
    return {
      action: 'hit',
      actionLabel: '要牌',
      badge: '绝不会爆',
      tone: 'safe',
      reason: '你 10 点怎么要都不会爆，放心要牌！',
    };
  }

  if (ev.total === 9) {
    if (dealerVal >= 3 && dealerVal <= 6 && legal.has('double')) {
      return {
        action: 'double',
        actionLabel: '双倍 ×2',
        badge: '绝不会爆',
        tone: 'good',
        reason: `庄家明牌 ${dLabel} 偏弱，你 9 点怎么要都不会爆，双倍加码赢面大！`,
      };
    }
    return {
      action: 'hit',
      actionLabel: '要牌',
      badge: '绝不会爆',
      tone: 'safe',
      reason: '你 9 点绝不会爆，继续要牌凑高点数！',
    };
  }

  return {
    action: 'hit',
    actionLabel: '要牌',
    badge: '绝不会爆',
    tone: 'safe',
    reason: `你现在才 ${ev.total} 点，无论来什么牌都绝不会爆，放心要牌！`,
  };
}
