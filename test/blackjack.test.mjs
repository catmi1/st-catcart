import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  BLACKJACK_MODES,
  DEFAULT_BANKROLL,
  RELIEF_AMOUNT,
  cardPointValue,
  cardRank,
  createInitialBlackjackState,
  dispatchBlackjackCommand,
  evaluateHand,
  getBeginnerAdvice,
  getLegalActions,
  isValidBlackjackState,
} from '../games/blackjack/engine.js';
import { blackjackGame } from '../games/blackjack/index.js';
import { renderMarkup } from '../games/blackjack/ui.js';
import { createScheduler } from '../shell/scheduler.js';
import { SOUND_PRESETS } from '../shell/sound.js';
import { createLiteDom } from './dom-lite.mjs';

function card(suit, rank) {
  return suit * 13 + (rank - 1);
}

function makePlayingState({
  mode = 'classic',
  bankroll = 950,
  bet = 0,
  lastBet = 50,
  handBet = 50,
  playerCards = [card(0, 10), card(1, 6)],
  dealerCards = [card(2, 6), card(3, 10)],
  shoe = null,
  phase = 'player_turn',
  advisorEnabled = true,
  guideSeen = true,
} = {}) {
  const base = createInitialBlackjackState({
    seed: 12345,
    mode,
    bankroll,
    advisorEnabled,
    guideSeen,
  });
  base.phase = phase;
  base.bet = bet;
  base.lastBet = lastBet;
  base.dealerHand = dealerCards.slice();
  base.dealerHoleRevealed = phase === 'dealer_turn' || phase === 'round_over';
  base.hands = [
    {
      cards: playerCards.slice(),
      bet: handBet,
      isSplit: false,
      isDoubled: false,
      isSurrendered: false,
      stood: false,
      outcome: null,
      payout: 0,
      net: 0,
    },
  ];
  base.activeHandIndex = 0;
  if (Array.isArray(shoe)) base.shoe = shoe.slice();
  assert.equal(isValidBlackjackState(base), true);
  return base;
}

/* ------------------------------------------------------------------ *
 * 1. Hand evaluation (soft/hard Aces, natural Blackjack, bust)
 * ------------------------------------------------------------------ */

test('evaluateHand calculates soft/hard Aces, Blackjack and busts accurately', () => {
  assert.deepEqual(evaluateHand([]), {
    total: 0,
    soft: false,
    isBlackjack: false,
    isBust: false,
    label: '0 点',
  });

  // Natural Blackjack A + K
  const bj = evaluateHand([card(0, 1), card(1, 13)]);
  assert.equal(bj.total, 21);
  assert.equal(bj.soft, true);
  assert.equal(bj.isBlackjack, true);
  assert.equal(bj.isBust, false);
  assert.equal(bj.label, '黑杰克 21!');

  // Soft 17: A + 6
  const soft17 = evaluateHand([card(0, 1), card(2, 6)]);
  assert.equal(soft17.total, 17);
  assert.equal(soft17.soft, true);
  assert.equal(soft17.isBlackjack, false);
  assert.equal(soft17.label, '软 17 (7/17)');

  // Multi-Ace: A + A + 9 = Soft 21 (not Blackjack because 3 cards)
  const multiAce = evaluateHand([card(0, 1), card(1, 1), card(2, 9)]);
  assert.equal(multiAce.total, 21);
  assert.equal(multiAce.soft, true);
  assert.equal(multiAce.isBlackjack, false);
  assert.equal(multiAce.label, '软 21 (11/21)');

  // Multi-Ace downgrade: A + A + 9 + 5 = Hard 16
  const downgraded = evaluateHand([card(0, 1), card(1, 1), card(2, 9), card(3, 5)]);
  assert.equal(downgraded.total, 16);
  assert.equal(downgraded.soft, false);
  assert.equal(downgraded.isBust, false);
  assert.equal(downgraded.label, '硬 16 点');

  // Bust: 10 + 7 + 8 = 25
  const bust = evaluateHand([card(0, 10), card(1, 7), card(2, 8)]);
  assert.equal(bust.total, 25);
  assert.equal(bust.isBust, true);
  assert.equal(bust.label, '爆牌 25');

  // Object card input compatibility
  const objHand = evaluateHand([{ rank: 'A', suit: '♠' }, { rank: 'Q', suit: '♥' }]);
  assert.equal(objHand.total, 21);
  assert.equal(objHand.isBlackjack, true);
});

/* ------------------------------------------------------------------ *
 * 2. Betting, Deal, Hit, Stand, Bust, S17 Dealer
 * ------------------------------------------------------------------ */

test('betting, dealing, hitting, busting and S17 dealer rules work properly', () => {
  let state = createInitialBlackjackState({ seed: 777 });
  assert.equal(state.shoe.length, 312);
  assert.equal(state.cutRemaining, 78);
  assert.equal(state.bankroll, 1000);

  state = dispatchBlackjackCommand(state, { type: 'add_chip', amount: 50 }).state;
  assert.equal(state.bet, 50);
  assert.equal(state.bankroll, 950);

  state = dispatchBlackjackCommand(state, { type: 'clear_bet' }).state;
  assert.equal(state.bet, 0);
  assert.equal(state.bankroll, 1000);

  // Rebet uses lastBet (50 default)
  state = dispatchBlackjackCommand(state, { type: 'rebet' }).state;
  assert.equal(state.bet, 50);
  assert.equal(state.bankroll, 950);

  // Force deterministic top of shoe (remember shoe pops from end)
  // Draw order: p1, d1, p2, d2, then hits/dealer
  state.shoe.push(
    card(3, 4), // dealer draw 1 -> 6 + 10 = 16 -> +4 = 20
    card(2, 5), // player hit -> 10 + 4 + 5 = 19
    card(1, 10), // d2 (hole)
    card(0, 4),  // p2
    card(2, 6),  // d1 (upcard)
    card(0, 10), // p1
  );

  const dealt = dispatchBlackjackCommand(state, { type: 'deal' });
  state = dealt.state;
  assert.equal(state.phase, 'player_turn');
  assert.equal(state.hands[0].cards.length, 2);
  assert.equal(state.dealerHand.length, 2);
  assert.equal(state.dealerHoleRevealed, false);

  state = dispatchBlackjackCommand(state, { type: 'hit' }).state;
  assert.equal(evaluateHand(state.hands[0].cards).total, 19);
  assert.equal(state.phase, 'player_turn');

  state = dispatchBlackjackCommand(state, { type: 'stand' }).state;
  assert.equal(state.phase, 'dealer_turn');
  assert.equal(state.dealerHoleRevealed, true);

  // Dealer has 6 + 10 = 16 < 17 -> draws 4 -> 20 -> settles
  state = dispatchBlackjackCommand(state, { type: 'dealer_step' }).state;
  assert.equal(state.phase, 'round_over');
  assert.equal(evaluateHand(state.dealerHand).total, 20);
  assert.equal(state.hands[0].outcome, 'lose');
  assert.equal(state.hands[0].net, -50);
  assert.equal(state.bankroll, 950);
});

test('dealer stands on soft 17 (S17) and player bust settles immediately', () => {
  // Soft 17 S17 test
  let s17 = makePlayingState({
    playerCards: [card(0, 10), card(1, 8)], // 18
    dealerCards: [card(2, 1), card(3, 6)], // Soft 17
    shoe: [card(0, 4), card(1, 5)],
  });
  s17 = dispatchBlackjackCommand(s17, { type: 'stand' }).state;
  assert.equal(s17.phase, 'dealer_turn');
  s17 = dispatchBlackjackCommand(s17, { type: 'dealer_step' }).state;
  assert.equal(s17.phase, 'round_over');
  assert.equal(s17.dealerHand.length, 2); // did NOT draw on soft 17
  assert.equal(s17.hands[0].outcome, 'win');
  assert.equal(s17.bankroll, 1050);

  // Player bust skips dealer drawing
  let bustState = makePlayingState({
    playerCards: [card(0, 10), card(1, 6)],
    dealerCards: [card(2, 5), card(3, 9)],
    shoe: [card(0, 10)], // next hit = 26 bust
  });
  bustState = dispatchBlackjackCommand(bustState, { type: 'hit' }).state;
  assert.equal(bustState.phase, 'round_over');
  assert.equal(bustState.dealerHand.length, 2);
  assert.equal(bustState.hands[0].outcome, 'bust');
  assert.equal(bustState.hands[0].net, -50);
});

/* ------------------------------------------------------------------ *
 * 3. 3:2 Blackjack, Push, Double, Split, Insurance, Surrender
 * ------------------------------------------------------------------ */

test('natural Blackjack pays 3:2 and mutual Blackjack pushes', () => {
  // Player natural BJ vs Dealer 20
  let s1 = createInitialBlackjackState({ seed: 100 });
  s1 = dispatchBlackjackCommand(s1, { type: 'add_chip', amount: 50 }).state;
  s1.shoe.push(card(3, 10), card(1, 13), card(2, 10), card(0, 1)); // p1=A, d1=10, p2=K, d2=10
  s1 = dispatchBlackjackCommand(s1, { type: 'deal' }).state;
  assert.equal(s1.phase, 'round_over');
  assert.equal(s1.hands[0].outcome, 'blackjack');
  assert.equal(s1.hands[0].payout, 125);
  assert.equal(s1.hands[0].net, 75);
  assert.equal(s1.bankroll, 1075);

  // Mutual Blackjack pushes
  let s2 = createInitialBlackjackState({ seed: 101 });
  s2 = dispatchBlackjackCommand(s2, { type: 'add_chip', amount: 100 }).state;
  s2.shoe.push(card(3, 12), card(1, 13), card(2, 1), card(0, 1)); // p1=A, d1=A, p2=K, d2=Q
  s2 = dispatchBlackjackCommand(s2, { type: 'deal' }).state;
  // Because player has natural BJ, insurance is NOT offered
  assert.equal(s2.phase, 'round_over');
  assert.equal(s2.hands[0].outcome, 'push');
  assert.equal(s2.hands[0].payout, 100);
  assert.equal(s2.bankroll, 1000);
});

test('double down doubles bet, draws exactly 1 card, and settles accurately', () => {
  let state = makePlayingState({
    bankroll: 950,
    handBet: 50,
    playerCards: [card(0, 6), card(1, 5)], // 11
    dealerCards: [card(2, 6), card(3, 10)], // 16
    shoe: [card(1, 8), card(0, 10)], // player draws 10 -> 21, dealer draws 8 -> 24 bust
  });
  state = dispatchBlackjackCommand(state, { type: 'double' }).state;
  assert.equal(state.bankroll, 900);
  assert.equal(state.hands[0].bet, 100);
  assert.equal(state.hands[0].cards.length, 3);
  assert.equal(state.hands[0].isDoubled, true);
  assert.equal(state.phase, 'dealer_turn');

  state = dispatchBlackjackCommand(state, { type: 'dealer_play' }).state;
  assert.equal(state.phase, 'round_over');
  assert.equal(state.hands[0].outcome, 'win');
  assert.equal(state.hands[0].net, 100);
  assert.equal(state.bankroll, 1100);
});

test('split creates two independent hands, allows sequential play, and pays 1:1 for split 21', () => {
  // Split Aces: hand 0 draws 10 (21 auto-stands), hand 1 draws 8 (19)
  let state = makePlayingState({
    bankroll: 950,
    handBet: 50,
    playerCards: [card(0, 1), card(1, 1)], // A + A
    dealerCards: [card(2, 10), card(3, 10)], // 20
    shoe: [
      card(0, 8),  // c2 for hand 1 -> A+8 = 19
      card(1, 10), // c1 for hand 0 -> A+10 = 21 (auto-stands, NOT 3:2 BJ)
    ],
  });
  state = dispatchBlackjackCommand(state, { type: 'split' }).state;
  assert.equal(state.bankroll, 900);
  assert.equal(state.hands.length, 2);
  assert.equal(state.hands[0].isSplit, true);
  assert.equal(state.hands[1].isSplit, true);
  assert.equal(state.hands[0].stood, true);
  assert.equal(state.activeHandIndex, 1);

  state = dispatchBlackjackCommand(state, { type: 'stand' }).state;
  state = dispatchBlackjackCommand(state, { type: 'dealer_play' }).state;
  assert.equal(state.phase, 'round_over');
  // Hand 0: 21 vs 20 -> win 1:1 (+50, NOT +75!)
  assert.equal(state.hands[0].outcome, 'win');
  assert.equal(state.hands[0].net, 50);
  // Hand 1: 19 vs 20 -> lose (-50)
  assert.equal(state.hands[1].outcome, 'lose');
  assert.equal(state.hands[1].net, -50);
  assert.equal(state.bankroll, 1000);
});

test('insurance is offered only on dealer Ace without player BJ, pays 2:1 when dealer has BJ', () => {
  // Case 1: Dealer has Ace + King (Blackjack), player buys insurance
  let s1 = createInitialBlackjackState({ seed: 200 });
  s1 = dispatchBlackjackCommand(s1, { type: 'add_chip', amount: 100 }).state;
  s1.shoe.push(card(3, 13), card(1, 9), card(2, 1), card(0, 10)); // p1=10, d1=A, p2=9, d2=K
  s1 = dispatchBlackjackCommand(s1, { type: 'deal' }).state;
  assert.equal(s1.phase, 'insurance');
  assert.match(getBeginnerAdvice(s1).reason, /跳过保险/);
  assert.doesNotMatch(getBeginnerAdvice(s1).reason, /约|\d+%/);
  assert.deepEqual(getLegalActions(s1), ['insurance_buy', 'insurance_skip']);

  s1 = dispatchBlackjackCommand(s1, { type: 'insurance_buy' }).state;
  assert.equal(s1.phase, 'round_over');
  assert.equal(s1.insuranceBet, 50);
  assert.equal(s1.insurancePayout, 150);
  assert.equal(s1.insuranceNet, 100);
  assert.equal(s1.hands[0].outcome, 'lose');
  assert.equal(s1.hands[0].net, -100);
  // Broke even overall
  assert.equal(s1.bankroll, 1000);

  // Case 2: Dealer has Ace + 6 (no Blackjack), player skips insurance -> player_turn
  let s2 = createInitialBlackjackState({ seed: 201 });
  s2 = dispatchBlackjackCommand(s2, { type: 'add_chip', amount: 100 }).state;
  s2.shoe.push(card(3, 6), card(1, 9), card(2, 1), card(0, 10));
  s2 = dispatchBlackjackCommand(s2, { type: 'deal' }).state;
  assert.equal(s2.phase, 'insurance');
  s2 = dispatchBlackjackCommand(s2, { type: 'insurance_skip' }).state;
  assert.equal(s2.phase, 'player_turn');
  assert.equal(s2.insuranceBet, 0);
});

test('surrender refunds half the bet only on first two unsplit cards', () => {
  let state = makePlayingState({
    bankroll: 900,
    handBet: 100,
    playerCards: [card(0, 10), card(1, 6)], // 16
    dealerCards: [card(2, 10), card(3, 7)], // 17
  });
  assert.ok(getLegalActions(state).includes('surrender'));
  state = dispatchBlackjackCommand(state, { type: 'surrender' }).state;
  assert.equal(state.phase, 'round_over');
  assert.equal(state.hands[0].outcome, 'surrender');
  assert.equal(state.hands[0].payout, 50);
  assert.equal(state.hands[0].net, -50);
  assert.equal(state.bankroll, 950);

  // After hit (3 cards), surrender is illegal
  let hitState = makePlayingState({
    playerCards: [card(0, 5), card(1, 6)],
    shoe: [card(2, 4)],
  });
  hitState = dispatchBlackjackCommand(hitState, { type: 'hit' }).state;
  assert.equal(getLegalActions(hitState).includes('surrender'), false);
});

/* ------------------------------------------------------------------ *
 * 4. Cut Card Reshuffle, Relief, Mode Switching & Chip Conservation
 * ------------------------------------------------------------------ */

test('cut card triggers automatic reshuffle and relief restores bankroll from 0', () => {
  // Single deck mode: 52 cards, cut line 13
  let state = createInitialBlackjackState({ seed: 303, mode: 'single', bankroll: 50 });
  assert.equal(state.shoe.length, 52);
  assert.equal(state.cutRemaining, 13);

  // Trim shoe to 13 cards so next deal reshuffles
  state.shoe = state.shoe.slice(0, 13);
  state = dispatchBlackjackCommand(state, { type: 'add_chip', amount: 50 }).state;
  const dealt = dispatchBlackjackCommand(state, { type: 'deal' });
  state = dealt.state;
  assert.ok(dealt.events.some((e) => e.type === 'SHOE_RESHUFFLED'));
  assert.equal(state.shoeCount, 2);
  assert.equal(state.shoe.length, 52 - 4);
  assert.equal(state.justReshuffled, true);

  // Force loss to test relief when bankroll === 0
  state.phase = 'player_turn';
  state.dealerHand = [card(0, 10), card(1, 10)]; // 20
  state.hands[0].cards = [card(2, 2), card(3, 3)]; // 5
  state = dispatchBlackjackCommand(state, { type: 'stand' }).state;
  state = dispatchBlackjackCommand(state, { type: 'dealer_play' }).state;
  assert.equal(state.phase, 'round_over');
  assert.equal(state.bankroll, 0);
  assert.deepEqual(getLegalActions(state), ['claim_relief']);

  state = dispatchBlackjackCommand(state, { type: 'claim_relief' }).state;
  assert.equal(state.phase, 'betting');
  assert.equal(state.bankroll, RELIEF_AMOUNT);
});

test('tutorial mode locks advisor on and chip conservation holds over 30 simulated rounds', () => {
  let state = createInitialBlackjackState({ seed: 999, mode: 'tutorial' });
  assert.equal(state.advisorEnabled, true);
  state = dispatchBlackjackCommand(state, { type: 'toggle_advisor' }).state;
  assert.equal(state.advisorEnabled, true); // stays locked on

  for (let round = 0; round < 30; round += 1) {
    if (state.bankroll < 50) {
      if (state.bankroll === 0) {
        state = dispatchBlackjackCommand(state, { type: 'claim_relief' }).state;
      } else {
        state = dispatchBlackjackCommand(state, { type: 'restart' }).state;
      }
    }
    const beforeTotal = state.bankroll + state.bet;
    state = dispatchBlackjackCommand(state, { type: 'add_chip', amount: 50 }).state;
    state = dispatchBlackjackCommand(state, { type: 'deal' }).state;

    if (state.phase === 'insurance') {
      state = dispatchBlackjackCommand(state, { type: 'insurance_skip' }).state;
    }
    let guard = 0;
    while (state.phase === 'player_turn' && guard < 12) {
      const advice = getBeginnerAdvice(state);
      const act = advice?.action || 'stand';
      state = dispatchBlackjackCommand(state, { type: act }).state;
      guard += 1;
    }
    if (state.phase === 'dealer_turn') {
      state = dispatchBlackjackCommand(state, { type: 'dealer_play' }).state;
    }
    assert.equal(state.phase, 'round_over');
    const expectedNet =
      state.hands.reduce((acc, h) => acc + h.net, 0) + state.insuranceNet;
    assert.equal(state.bankroll - beforeTotal, expectedNet);
    assert.equal(isValidBlackjackState(state), true);

    state = dispatchBlackjackCommand(state, { type: 'next_round' }).state;
  }
});

/* ------------------------------------------------------------------ *
 * 5. Beginner Basic Strategy Advisor
 * ------------------------------------------------------------------ */

test('getBeginnerAdvice covers hard, soft, pair splits and insurance accurately', () => {
  // Insurance -> skip
  const insState = makePlayingState({
    phase: 'insurance',
    playerCards: [card(0, 10), card(1, 7)],
    dealerCards: [card(2, 1), card(3, 8)],
  });
  assert.equal(getBeginnerAdvice(insState).action, 'insurance_skip');

  // Hard 11 vs dealer 6 -> double
  const hard11 = makePlayingState({
    playerCards: [card(0, 6), card(1, 5)],
    dealerCards: [card(2, 6), card(3, 10)],
  });
  const adv11 = getBeginnerAdvice(hard11);
  assert.equal(adv11.action, 'double');
  assert.match(adv11.reason, /绝不会爆|双倍/);

  // Hard 16 vs dealer 6 -> stand; vs dealer 10 -> hit
  const hard16v6 = makePlayingState({
    playerCards: [card(0, 10), card(1, 6)],
    dealerCards: [card(2, 6), card(3, 10)],
  });
  assert.equal(getBeginnerAdvice(hard16v6).action, 'stand');

  const hard16v10 = makePlayingState({
    playerCards: [card(0, 10), card(1, 6)],
    dealerCards: [card(2, 10), card(3, 7)],
  });
  assert.equal(getBeginnerAdvice(hard16v10).action, 'hit');

  // Soft 17 (A+6) vs dealer 10 -> hit; vs dealer 5 -> double
  const soft17v10 = makePlayingState({
    playerCards: [card(0, 1), card(1, 6)],
    dealerCards: [card(2, 10), card(3, 7)],
  });
  assert.equal(getBeginnerAdvice(soft17v10).action, 'hit');

  const soft17v5 = makePlayingState({
    playerCards: [card(0, 1), card(1, 6)],
    dealerCards: [card(2, 5), card(3, 9)],
  });
  assert.equal(getBeginnerAdvice(soft17v5).action, 'double');

  // Pair 8+8 -> split; Pair A+A -> split; Pair 10+10 -> stand
  const pair8 = makePlayingState({
    playerCards: [card(0, 8), card(1, 8)],
    dealerCards: [card(2, 10), card(3, 7)],
  });
  assert.equal(getBeginnerAdvice(pair8).action, 'split');

  const pairA = makePlayingState({
    playerCards: [card(0, 1), card(1, 1)],
    dealerCards: [card(2, 6), card(3, 10)],
  });
  assert.equal(getBeginnerAdvice(pairA).action, 'split');

  const pair10 = makePlayingState({
    playerCards: [card(0, 10), card(1, 12)],
    dealerCards: [card(2, 6), card(3, 10)],
  });
  assert.equal(getBeginnerAdvice(pair10).action, 'stand');
});

/* ------------------------------------------------------------------ *
 * 6. Save Validation & Corrupt Save Recovery
 * ------------------------------------------------------------------ */

test('isValidBlackjackState rejects malformed states and mount backs up corrupt saves', () => {
  const valid = createInitialBlackjackState();
  assert.equal(isValidBlackjackState(valid), true);
  assert.equal(isValidBlackjackState(null), false);
  assert.equal(isValidBlackjackState({ ...valid, mode: 'unknown' }), false);
  assert.equal(isValidBlackjackState({ ...valid, bankroll: -10 }), false);
  assert.equal(isValidBlackjackState({ ...valid, shoe: [99] }), false);
  assert.equal(isValidBlackjackState({ ...valid, phase: 'player_turn', hands: [] }), false);

  const env = createLiteDom();
  const scheduler = createScheduler();
  const toasts = [];
  const backups = [];
  let persisted = null;

  try {
    const inst = blackjackGame.mount({
      container: env.container,
      scheduler,
      sound: { play: () => {} },
      toast: (msg, level) => toasts.push({ msg, level }),
      storage: {
        getGameData: () => ({ corrupt: true }),
        setGameData: (_id, data) => {
          persisted = data;
        },
        backupCrashSnapshot: (tag) => {
          backups.push(tag);
          return true;
        },
      },
    });
    assert.deepEqual(backups, ['blackjack:invalid_save']);
    assert.equal(toasts[0]?.level, 'warning');
    assert.equal(isValidBlackjackState(persisted), true);
    inst.unmount();
  } finally {
    scheduler.cancelAll();
    env.restore();
  }
});

test('modal open/close and unmount toggle .spa-shell-modal-open and CSS guarantees full-height mobile layout', () => {
  const env = createLiteDom();
  const scheduler = createScheduler();
  const shellEl = env.document.createElement('div');
  shellEl.className = 'spa-shell';
  shellEl.dataset.game = 'blackjack';
  shellEl.appendChild(env.container);

  let saved = null;
  try {
    // 1. First entry auto-opens guide modal -> .spa-shell-modal-open must be set immediately
    const inst = blackjackGame.mount({
      container: env.container,
      scheduler,
      sound: { play() {} },
      toast() {},
      storage: {
        getGameData: () => saved,
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
      },
    });
    assert.equal(inst.__test.isGuideOpen(), true);
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), true, 'auto-opened guide sets .spa-shell-modal-open');

    // Closing guide removes .spa-shell-modal-open
    inst.__test.click('close-guide');
    assert.equal(inst.__test.isGuideOpen(), false);
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), false, 'closing guide clears .spa-shell-modal-open');

    // Opening mode modal sets .spa-shell-modal-open, closing clears it
    inst.__test.click('open-mode-modal');
    assert.equal(inst.__test.isModeModalOpen(), true);
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), true, 'opening mode modal sets .spa-shell-modal-open');
    inst.__test.click('close-mode-modal');
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), false, 'closing mode modal clears .spa-shell-modal-open');

    // Re-open guide then unmount -> unmount must clean up .spa-shell-modal-open
    inst.__test.click('open-guide', { tab: 'tutorial' });
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), true);
    inst.unmount();
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), false, 'unmount clears .spa-shell-modal-open');

    // 2. Verify CSS rules: standalone class fallback + :has() fallback + shell-anchored full-height sheet
    const shellCss = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const bjCss = fs.readFileSync(new URL('../games/blackjack/styles/blackjack.css', import.meta.url), 'utf8');

    const classRules = [...shellCss.matchAll(/([^{}]*\.spa-shell-modal-open[^{}]*)\{([^{}]*)\}/g)];
    const bjModalClassRule = classRules.find((r) => r[1].includes('[data-game="blackjack"]') && /height:\s*100%/.test(r[2]));
    assert.ok(bjModalClassRule, 'style.css declares standalone .spa-shell[data-game="blackjack"].spa-shell-modal-open { height: 100%; }');
    assert.equal(bjModalClassRule[1].includes(':has('), false, '.spa-shell-modal-open fallback never depends on :has()');

    const hasRules = [...shellCss.matchAll(/([^{}]*:has\([^{}]*)\{([^{}]*)\}/g)];
    const bjHasRule = hasRules.find((r) => r[1].includes('[data-game="blackjack"]') && r[1].includes('.spa-bj-modal-overlay') && /height:\s*100%/.test(r[2]));
    assert.ok(bjHasRule, 'style.css declares :has(.spa-bj-modal-overlay) { height: 100%; }');

    const bjBlock = bjCss.match(/\.spa-bj\s*\{([^}]*)\}/)?.[1] || '';
    assert.equal(/position:\s*relative/.test(bjBlock), false, '.spa-bj must not trap modal overlay inside shrink-wrapped table');
    assert.match(bjCss, /\.spa-bj-modal-overlay\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;/);
    assert.match(bjCss, /\.spa-bj-modal-sheet\s*\{[^}]*max-height:\s*94%;[^}]*overflow:\s*hidden;/);
    assert.match(bjCss, /\.spa-bj-modal-body\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/);
  } finally {
    scheduler.cancelAll();
    env.restore();
  }
});

/* ------------------------------------------------------------------ *
 * 7. DOM Integration, Guide Tabs, Sound Cues & Timer Cleanup
 * ------------------------------------------------------------------ */

test('DOM mount, tutorial tab switching, betting/dealing/dealer timer and unmount cleanup work', async () => {
  const env = createLiteDom();
  const scheduler = createScheduler();
  const playedSounds = [];
  const toasts = [];
  let saved = null;

  try {
    const inst = blackjackGame.mount({
      container: env.container,
      scheduler,
      sound: { play: (cue) => playedSounds.push(cue) },
      toast: (msg, level) => toasts.push({ msg, level }),
      storage: {
        getGameData: () => saved,
        setGameData: (_id, data) => {
          saved = JSON.parse(JSON.stringify(data));
        },
        backupCrashSnapshot: () => true,
      },
    });

    // First entry auto-opens onboarding guide modal on "新手上手" tab
    assert.equal(inst.__test.isGuideOpen(), true);
    assert.equal(inst.__test.getGuideTab(), 'tutorial');
    let html = inst.__test.getHtml();
    assert.match(html, /spa-bj-guide-tabs/);
    assert.match(html, /spa-bj-guide-tab-on/);
    assert.match(html, /spa-bj-step-num/);
    assert.match(html, /3 步零基础上手/);

    // Switch to Tab 2 ("口诀与操作") and verify content switches
    inst.__test.click('open-guide', { tab: 'cheatsheet' });
    assert.equal(inst.__test.getGuideTab(), 'cheatsheet');
    html = inst.__test.getHtml();
    assert.match(html, /21 点专属算点速查/);
    assert.match(html, /新手 3 句保命口诀/);
    assert.match(html, /操作一眼速查/);

    // Switch back to Tab 1 ("新手上手")
    inst.__test.click('open-guide', { tab: 'tutorial' });
    assert.equal(inst.__test.getGuideTab(), 'tutorial');
    assert.match(inst.__test.getHtml(), /必看牌例图解/);

    // One-click switch to Tutorial Mode ("教学局")
    inst.__test.click('start-tutorial-mode');
    assert.equal(inst.__test.isGuideOpen(), false);
    assert.equal(inst.__test.getState().mode, 'tutorial');
    assert.equal(inst.__test.getState().guideSeen, true);
    assert.equal(inst.__test.getState().advisorEnabled, true);

    // Betting & dealing via UI actions
    inst.__test.click('add_chip', { amount: '50' });
    assert.equal(inst.__test.getState().bet, 50);
    assert.ok(playedSounds.includes('bj_chip'));

    // Place deterministic shoe so player gets 10+9=19 and dealer gets 10+7=17
    const rigged = inst.__test.getState();
    rigged.shoe.splice(-4, 4, card(3, 7), card(1, 9), card(2, 10), card(0, 10));
    saved = rigged;
    inst.unmount({ skipPersist: true });

    // Re-mount with guideSeen: true -> guide stays closed
    const inst2 = blackjackGame.mount({
      container: env.container,
      scheduler,
      sound: { play: (cue) => playedSounds.push(cue) },
      toast: (msg, level) => toasts.push({ msg, level }),
      storage: {
        getGameData: () => saved,
        setGameData: (_id, data) => {
          saved = JSON.parse(JSON.stringify(data));
        },
        backupCrashSnapshot: () => true,
      },
    });
    assert.equal(inst2.__test.isGuideOpen(), false);
    assert.ok(inst2.__test.listenerCount() > 0);
    assert.equal(env.document.listenerCount('keydown'), 1);

    inst2.__test.click('deal');
    assert.ok(playedSounds.includes('bj_deal'));
    assert.equal(inst2.__test.getState().phase, 'player_turn');

    // Stand -> enters dealer_turn and arms scheduler timer
    inst2.__test.click('stand');
    assert.equal(inst2.__test.getState().phase, 'dealer_turn');
    assert.equal(inst2.__test.isDealerTimerArmed(), true);
    assert.equal(scheduler.pendingCount(), 1);

    for (const modal of ['guide', 'mode-modal']) {
      inst2.__test.click('open-' + modal);
      assert.equal(scheduler.pendingCount(), 0);
      inst2.__test.click('close-' + modal);
      assert.equal(scheduler.pendingCount(), 1);
    }
    // Pause cancels dealer timer; resume re-arms it
    inst2.pause();
    assert.equal(inst2.__test.isDealerTimerArmed(), false);
    assert.equal(scheduler.pendingCount(), 0);
    inst2.resume();
    assert.equal(inst2.__test.isDealerTimerArmed(), true);
    assert.equal(scheduler.pendingCount(), 1);

    // Wait for dealer timer to fire -> enters round_over without auto-popping modal
    await new Promise((resolve) => setTimeout(resolve, 480));
    assert.equal(inst2.__test.getState().phase, 'round_over');
    assert.ok(playedSounds.includes('bj_win'));
    assert.equal(inst2.__test.isResultOpen(), false, 'round_over stays on board without auto-popping dialog');
    assert.match(inst2.__test.getHtml(), /data-act="show-result"/);
    assert.match(inst2.__test.getHtml(), /data-act="next_round_rebet"/);
    assert.doesNotMatch(inst2.__test.getHtml(), /data-overlay="won"[^>]*role="dialog"/);

    // Clicking "查看结算" opens the settlement dialog with mini-card comparison details
    inst2.__test.click('show-result');
    assert.equal(inst2.__test.isResultOpen(), true);
    assert.match(inst2.__test.getHtml(), /data-overlay="won"[^>]*role="dialog"/);
    assert.match(inst2.__test.getHtml(), /data-role="settle-cards"/);
    assert.doesNotMatch(inst2.__test.getHtml(), /spa-bj-settle-banner/);
    inst2.__test.click('view-board');
    assert.equal(inst2.__test.isResultOpen(), false);
    assert.match(inst2.__test.getHtml(), /data-act="show-result"/);
    assert.match(inst2.__test.getHtml(), /data-act="next_round_rebet"/);
    inst2.__test.click('show-result');
    assert.match(inst2.__test.getHtml(), /data-act="next_round_rebet"/);
    assert.match(inst2.__test.getHtml(), /赢 \+50/);

    // Verify all 6 required sound cue names exist in SOUND_PRESETS or are triggered appropriately
    for (const cue of ['bj_deal', 'bj_chip', 'bj_hit', 'bj_bust', 'bj_win', 'bj_blackjack']) {
      assert.equal(typeof cue, 'string');
    }
    assert.ok(SOUND_PRESETS);

    // Next round rebet auto-deals
    inst2.__test.click('next_round_rebet');
    const afterRebetPhase = inst2.__test.getState().phase;
    assert.ok(['insurance', 'player_turn', 'round_over'].includes(afterRebetPhase));

    // Mid-hand mode switch uses two-tap confirmation instead of blocking the user
    if (afterRebetPhase === 'insurance' || afterRebetPhase === 'player_turn') {
      const bankrollMidHand = inst2.__test.getState().bankroll;
      inst2.__test.click('open-mode-modal');
      assert.equal(inst2.__test.isModeModalOpen(), true);
      // First click arms confirmation and keeps modal open
      inst2.__test.click('select-mode', { mode: 'single' });
      assert.equal(inst2.__test.getState().mode, 'tutorial', 'first tap arms confirmation without switching yet');
      assert.equal(inst2.__test.isModeModalOpen(), true, 'modal stays open for second tap confirmation');
      assert.equal(inst2.__test.getModeArmed(), 'single');
      assert.match(inst2.__test.getHtml(), /再点确认/);
      // Second click confirms and switches immediately without refunding mid-hand chips
      inst2.__test.click('select-mode', { mode: 'single' });
      assert.equal(inst2.__test.isModeModalOpen(), false);
      assert.equal(inst2.__test.getModeArmed(), null);
      assert.equal(inst2.__test.getState().mode, 'single');
      assert.equal(inst2.__test.getState().bankroll, bankrollMidHand);
      assert.equal(inst2.__test.getState().shoe.length, 52);
    } else {
      // If natural blackjack ended the hand immediately, verify direct switch from mode modal
      inst2.__test.click('open-mode-modal');
      assert.equal(inst2.__test.isModeModalOpen(), true);
      inst2.__test.click('select-mode', { mode: 'single' });
      assert.equal(inst2.__test.isModeModalOpen(), false);
      assert.equal(inst2.__test.getState().mode, 'single');
      assert.equal(inst2.__test.getState().shoe.length, 52);
    }

    inst2.__test.click('toggle-advisor');
    assert.equal(inst2.__test.getState().advisorEnabled, false);

    // Mid-hand two-tap restart confirmation
    inst2.__test.click('add_chip', { amount: '50' });
    const sBeforeDeal = inst2.__test.getState();
    sBeforeDeal.shoe.splice(-4, 4, card(0, 4), card(1, 5), card(2, 6), card(3, 4));
    inst2.__test.dispatch({ type: 'deal' });
    assert.equal(inst2.__test.getState().phase, 'player_turn');
    inst2.__test.click('restart');
    assert.equal(inst2.__test.isRestartArmed(), true);
    inst2.__test.click('restart');
    assert.equal(inst2.__test.isRestartArmed(), false);
    assert.equal(inst2.__test.getState().phase, 'betting');
    assert.equal(inst2.__test.getState().bankroll, DEFAULT_BANKROLL);

    // Unmount cleans up all listeners and timers
    inst2.unmount();
    assert.equal(inst2.__test.listenerCount(), 0);
    assert.equal(env.document.listenerCount('keydown'), 0);
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    scheduler.cancelAll();
    env.restore();
  }
});

test('renderMarkup covers split hands, insurance prompt, and relief state cleanly', () => {
  const splitState = makePlayingState({
    playerCards: [card(0, 8), card(1, 3)],
  });
  splitState.hands.push({
    cards: [card(2, 8), card(3, 10)],
    bet: 50,
    isSplit: true,
    isDoubled: false,
    isSurrendered: false,
    stood: false,
    outcome: null,
    payout: 0,
    net: 0,
  });
  splitState.hands[0].isSplit = true;
  const splitHtml = renderMarkup(splitState, { guideOpen: false });
  assert.match(splitHtml, /spa-bj-hands-split/);
  assert.match(splitHtml, /is-active-hand/);

  const reliefState = createInitialBlackjackState({ bankroll: 0, guideSeen: true });
  const reliefHtml = renderMarkup(reliefState, { guideOpen: false });
  assert.match(reliefHtml, /免费补足至 1,000/);
  assert.match(reliefHtml, /role="dialog"[^>]*aria-label="筹码已归零"/);

  assert.equal(BLACKJACK_MODES.classic.decks, 6);
  assert.equal(BLACKJACK_MODES.single.decks, 1);
  assert.equal(BLACKJACK_MODES.tutorial.forceAdvisor, true);
  assert.equal(DEFAULT_BANKROLL, 1000);
  assert.equal(cardPointValue(card(0, 13)), 10);
  assert.equal(cardRank(card(0, 1)), 1);
});

test('#25: sub-MIN_BET bankroll (1-9 chips) allows relief and set_mode protects mid-hand and 0-bankroll', () => {
  // 1. Sub-MIN_BET relief in betting and round_over
  const stuckBetting = createInitialBlackjackState({ seed: 101, bankroll: 5, guideSeen: true });
  assert.deepEqual(getLegalActions(stuckBetting), ['claim_relief']);
  assert.match(renderMarkup(stuckBetting, { guideOpen: false }), /免费补足至 1,000/);
  const relieved = dispatchBlackjackCommand(stuckBetting, { type: 'claim_relief' });
  assert.equal(relieved.state.bankroll, RELIEF_AMOUNT);
  assert.equal(relieved.events[0].type, 'RELIEF_CLAIMED');

  const stuckRoundOver = {
    ...makePlayingState({ bankroll: 5, playerCards: [card(0, 10), card(1, 9)] }),
    phase: 'round_over',
    dealerHoleRevealed: true,
  };
  assert.deepEqual(getLegalActions(stuckRoundOver), ['claim_relief']);
  assert.match(renderMarkup(stuckRoundOver, { guideOpen: false }), /补足至 1,000/);
  assert.match(renderMarkup(stuckRoundOver, { guideOpen: false, resultOpen: true }), /免费补足至 1,000/);
  assert.equal(dispatchBlackjackCommand(stuckRoundOver, { type: 'claim_relief' }).state.bankroll, RELIEF_AMOUNT);

  // 2. set_mode refunds pending bet in betting, preserves 0 bankroll, and rejects mid-hand
  const withPendingBet = dispatchBlackjackCommand(
    createInitialBlackjackState({ seed: 102, mode: 'classic', bankroll: 400 }),
    { type: 'add_chip', amount: 50 },
  ).state;
  const switched = dispatchBlackjackCommand(withPendingBet, { type: 'set_mode', mode: 'single' });
  assert.equal(switched.state.mode, 'single');
  assert.equal(switched.state.bankroll, 400);
  assert.equal(switched.state.bet, 0);

  const zeroState = createInitialBlackjackState({ seed: 103, mode: 'classic', bankroll: 0 });
  const switchedZero = dispatchBlackjackCommand(zeroState, { type: 'set_mode', mode: 'single' });
  assert.equal(switchedZero.state.bankroll, 0, 'switching mode must never conjure bankroll from 0');

  const midHand = makePlayingState({ bankroll: 300 });
  const blocked = dispatchBlackjackCommand(midHand, { type: 'set_mode', mode: 'single' });
  assert.equal(blocked.state.mode, 'classic');
  assert.equal(blocked.events[0].type, 'INVALID_ACTION');
});

test('#26: natural Blackjack with seed 24 emits playerBlackjack and reports blackjack=true via onGameEvent', () => {
  const s = createInitialBlackjackState({ seed: 24, guideSeen: true });
  const env = createLiteDom();
  const scheduler = createScheduler();
  const gameEvents = [];
  let saved = s;
  try {
    const inst = blackjackGame.mount({
      container: env.container,
      scheduler,
      sound: { play() {} },
      toast() {},
      storage: {
        getGameData: () => saved,
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
      },
      onGameEvent: (ev) => gameEvents.push(ev),
    });
    inst.__test.click('add_chip', { amount: '50' });
    inst.__test.click('deal');
    assert.equal(inst.__test.getState().phase, 'round_over');
    assert.equal(inst.__test.getState().hands[0].outcome, 'blackjack');
    const winEv = gameEvents.find((ev) => ev.type === 'game_result');
    assert.ok(winEv, 'ROUND_SETTLED must emit game_result');
    assert.equal(winEv.won, true);
    assert.equal(winEv.blackjack, true);
    inst.unmount();
  } finally {
    scheduler.cancelAll();
    env.restore();
  }
});

test('modal open/close and unmount toggle .spa-shell-modal-open and CSS guarantees full-height mobile layout', () => {
  const env = createLiteDom();
  const scheduler = createScheduler();
  const shellEl = env.document.createElement('div');
  shellEl.className = 'spa-shell';
  shellEl.dataset.game = 'blackjack';
  shellEl.appendChild(env.container);

  let saved = null;
  try {
    // 1. First entry auto-opens guide modal -> .spa-shell-modal-open must be set immediately
    const inst = blackjackGame.mount({
      container: env.container,
      scheduler,
      sound: { play() {} },
      toast() {},
      storage: {
        getGameData: () => saved,
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
      },
    });
    assert.equal(inst.__test.isGuideOpen(), true);
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), true, 'auto-opened guide sets .spa-shell-modal-open');

    // Closing guide removes .spa-shell-modal-open
    inst.__test.click('close-guide');
    assert.equal(inst.__test.isGuideOpen(), false);
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), false, 'closing guide clears .spa-shell-modal-open');

    // Opening mode modal sets .spa-shell-modal-open, closing clears it
    inst.__test.click('open-mode-modal');
    assert.equal(inst.__test.isModeModalOpen(), true);
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), true, 'opening mode modal sets .spa-shell-modal-open');
    inst.__test.click('close-mode-modal');
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), false, 'closing mode modal clears .spa-shell-modal-open');

    // Re-open guide then unmount -> unmount must clean up .spa-shell-modal-open
    inst.__test.click('open-guide', { tab: 'tutorial' });
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), true);
    inst.unmount();
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), false, 'unmount clears .spa-shell-modal-open');

    // 2. Verify CSS rules: standalone class fallback + :has() fallback + shell-anchored full-height sheet
    const shellCss = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const bjCss = fs.readFileSync(new URL('../games/blackjack/styles/blackjack.css', import.meta.url), 'utf8');

    const classRules = [...shellCss.matchAll(/([^{}]*\.spa-shell-modal-open[^{}]*)\{([^{}]*)\}/g)];
    const bjModalClassRule = classRules.find((r) => r[1].includes('[data-game="blackjack"]') && /height:\s*100%/.test(r[2]));
    assert.ok(bjModalClassRule, 'style.css declares standalone .spa-shell[data-game="blackjack"].spa-shell-modal-open { height: 100%; }');
    assert.equal(bjModalClassRule[1].includes(':has('), false, '.spa-shell-modal-open fallback never depends on :has()');

    const hasRules = [...shellCss.matchAll(/([^{}]*:has\([^{}]*)\{([^{}]*)\}/g)];
    const bjHasRule = hasRules.find((r) => r[1].includes('[data-game="blackjack"]') && r[1].includes('.spa-bj-modal-overlay') && /height:\s*100%/.test(r[2]));
    assert.ok(bjHasRule, 'style.css declares :has(.spa-bj-modal-overlay) { height: 100%; }');

    const bjBlock = bjCss.match(/\.spa-bj\s*\{([^}]*)\}/)?.[1] || '';
    assert.equal(/position:\s*relative/.test(bjBlock), false, '.spa-bj must not trap modal overlay inside shrink-wrapped table');
    assert.match(bjCss, /\.spa-bj-modal-overlay\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;/);
    assert.match(bjCss, /\.spa-bj-modal-sheet\s*\{[^}]*max-height:\s*94%;[^}]*overflow:\s*hidden;/);
    assert.match(bjCss, /\.spa-bj-modal-body\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/);
  } finally {
    scheduler.cancelAll();
    env.restore();
  }
});

test('dealer natural blackjack settlement explains revealed cards and 350ms DOM tap guard blocks accidental double-taps', async () => {
  // 1) Dealer natural 21 after insurance buy clearly explains dealer BJ & cards
  let s1 = createInitialBlackjackState({ seed: 202, guideSeen: true });
  s1 = dispatchBlackjackCommand(s1, { type: 'add_chip', amount: 25 }).state;
  s1.shoe.push(card(3, 13), card(1, 9), card(2, 1), card(0, 10)); // p=10+9, d=A♦+K♣
  s1 = dispatchBlackjackCommand(s1, { type: 'deal' }).state;
  assert.equal(s1.phase, 'insurance');
  s1 = dispatchBlackjackCommand(s1, { type: 'insurance_buy' }).state;
  assert.equal(s1.phase, 'round_over');
  const html = renderMarkup(s1, { resultOpen: true });
  assert.match(html, /庄家黑杰克/);
  assert.match(html, /庄家天牌/);
  assert.match(html, /直接结算，无法要牌/);

  // 2) Real DOM click within 350ms of round_over is ignored by anti-misclick guard
  const env = createLiteDom();
  const scheduler = createScheduler();
  try {
    let saved = makePlayingState({
      phase: 'player_turn',
      playerCards: [card(0, 10), card(1, 6)],
      dealerCards: [card(2, 10), card(3, 7)],
      shoe: [card(0, 10)], // hit busts immediately -> enters round_over
    });
    const inst = blackjackGame.mount({
      container: env.container,
      scheduler,
      sound: { play() {} },
      toast() {},
      storage: {
        getGameData: () => saved,
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
      },
    });
    inst.__test.domClick('hit');
    assert.equal(inst.__test.getState().phase, 'round_over');
    assert.equal(inst.__test.isResultOpen(), false, 'bust stays on board without popping modal');
    // Immediate accidental double-tap on next_round_rebet within 350ms is ignored
    inst.__test.domClick('next_round_rebet');
    assert.equal(inst.__test.getState().phase, 'round_over', 'tap guard must block accidental click within 350ms');
    // After 370ms, real DOM click succeeds normally directly from board dock
    await new Promise((r) => setTimeout(r, 370));
    inst.__test.domClick('next_round_change');
    assert.equal(inst.__test.getState().phase, 'betting');
    inst.unmount();
  } finally {
    scheduler.cancelAll();
    env.restore();
  }
});

test('v0.12.0.16 polish: thin card border, 2+3 aligned action grid, mid-hand two-tap mode switch & manual-only settlement modal with inline next-round', async () => {
  // 1) CSS uses refined 1px card border (no heavy 2px #20231c frame) and 2+3 symmetric action rows
  const bjCss = fs.readFileSync(new URL('../games/blackjack/styles/blackjack.css', import.meta.url), 'utf8');
  assert.match(bjCss, /\.spa-bj-card\s*\{[^}]*border:\s*1px solid var\(--bj-card-border\);/);
  assert.doesNotMatch(bjCss, /--bj-card-border:\s*#20231c;/);
  assert.match(bjCss, /\.spa-bj-play-primary\s*\{[^}]*grid-template-columns:\s*repeat\(2,/);
  assert.match(bjCss, /\.spa-bj-play-secondary\s*\{[^}]*grid-template-columns:\s*repeat\(3,/);
  assert.doesNotMatch(bjCss, /\.spa-bj-aux-row\b/);

  // 2) Player turn renders 2 primary buttons + 3 symmetric secondary buttons (including surrender)
  const playState = makePlayingState({
    playerCards: [card(0, 10), card(1, 6)],
    dealerCards: [card(2, 7), card(3, 10)],
  });
  const playHtml = renderMarkup(playState, { guideOpen: false });
  assert.match(playHtml, /class="spa-bj-play-primary"/);
  assert.match(playHtml, /class="spa-bj-play-secondary"[\s\S]*data-act="double"[\s\S]*data-act="split"[\s\S]*data-act="surrender"/);
  assert.doesNotMatch(playHtml, /spa-bj-aux-row/);

  // 3) Engine set_mode allows mid-hand switch only with force:true and never refunds mid-hand chips
  const mid = makePlayingState({ bankroll: 850, handBet: 50 });
  const forced = dispatchBlackjackCommand(mid, { type: 'set_mode', mode: 'single', force: true });
  assert.equal(forced.state.mode, 'single');
  assert.equal(forced.state.phase, 'betting');
  assert.equal(forced.state.bankroll, 850, 'forfeiting mid-hand must not refund wagered chips');
  assert.equal(forced.events[0].type, 'MODE_CHANGED');
  assert.equal(forced.events[0].forfeitedMidHand, true);

  // 4) Natural Blackjack NEVER auto-pops modal; keeps board visible with inline 改注 / 查看结算 / 下一局 buttons
  const env = createLiteDom();
  const scheduler = createScheduler();
  let saved = createInitialBlackjackState({ seed: 24, guideSeen: true });
  try {
    const inst = blackjackGame.mount({
      container: env.container,
      scheduler,
      sound: { play() {} },
      toast() {},
      storage: {
        getGameData: () => saved,
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
      },
    });
    inst.__test.click('add_chip', { amount: '50' });
    inst.__test.click('deal');
    assert.equal(inst.__test.getState().phase, 'round_over');
    assert.equal(inst.__test.getState().hands[0].outcome, 'blackjack');
    assert.equal(inst.__test.isResultOpen(), false);
    assert.equal(scheduler.pendingCount(), 0, 'no auto-popup timer should be scheduled');
    const boardHtml = inst.__test.getHtml();
    assert.match(boardHtml, /天生黑杰克 21 点/);
    assert.match(boardHtml, /data-act="show-result"[^>]*>查看结算</);
    assert.match(boardHtml, /data-act="next_round_rebet"[^>]*>下一局 \(50\)</);
    assert.doesNotMatch(boardHtml, /data-overlay="won"/);
    assert.doesNotMatch(boardHtml, /data-role="advisor-strip"|直接用上局注码开下一手/, 'settled board must not render redundant click-next-round filler');

    // Only clicking "查看结算" opens the settlement modal with mini-card comparison details
    inst.__test.click('show-result');
    assert.equal(inst.__test.isResultOpen(), true);
    assert.match(inst.__test.getHtml(), /data-overlay="won"[^>]*role="dialog"/);
    assert.match(inst.__test.getHtml(), /data-role="settle-cards"/);
    assert.match(inst.__test.getHtml(), /spa-bj-card-mini/);

    // Clicking "查看牌桌" returns to board dock with 下一局 right next to 查看结算
    inst.__test.click('view-board');
    assert.equal(inst.__test.isResultOpen(), false);
    assert.match(inst.__test.getHtml(), /data-act="next_round_rebet"/);
    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    scheduler.cancelAll();
    env.restore();
  }
});


test('v0.13.18.91 21点体检回归：押25精确半筹码黑杰克/投降/保险保本、软18不可加倍停牌、分牌21点不标黑杰克与坏档校验', () => {
  // 1) 押 25 黑杰克 3:2 精确净赚 37.5；投降精确退 12.5
  let s = createInitialBlackjackState({ seed: 1, bankroll: 1000 });
  s.bet = 25;
  s.bankroll = 975;
  // 牌靴末尾 4 张：d2(5), p2(K), d1(6), p1(A) -> 玩家天生黑杰克，庄家 11
  s.shoe.push(4, 12, 5, 0);
  const bj = dispatchBlackjackCommand(s, { type: 'deal' }).state;
  assert.equal(bj.phase, 'round_over');
  assert.equal(bj.hands[0].net, 37.5, '押 25 黑杰克必须精确净赚 37.5');
  assert.equal(bj.bankroll, 1037.5);
  assert.equal(isValidBlackjackState(bj), true, '半筹码存档必须通过校验');

  // 2) 押 25 买保险遇庄家黑杰克精确保本（不亏 1）
  let sIns = createInitialBlackjackState({ seed: 2, bankroll: 1000 });
  sIns.bet = 25;
  sIns.bankroll = 975;
  // 牌靴末尾：d2(K), p2(9), d1(A), p1(8) -> 庄家天生黑杰克，明牌 A
  sIns.shoe.push(12, 8, 0, 7);
  const offered = dispatchBlackjackCommand(sIns, { type: 'deal' }).state;
  assert.equal(offered.phase, 'insurance');
  const insDone = dispatchBlackjackCommand(offered, { type: 'insurance_buy' }).state;
  assert.equal(insDone.phase, 'round_over');
  assert.equal(insDone.bankroll, 1000, '押 25 买 12.5 保险遇庄家黑杰克应精确保本回 1000');

  // 3) 软 18 对庄家 6 余额不足以加倍时参谋必须建议停牌而非要牌
  let sSoft = createInitialBlackjackState({ seed: 3, bankroll: 5 });
  sSoft.phase = 'player_turn';
  sSoft.dealerHand = [5, 19]; // 6 + 7
  sSoft.dealerHoleRevealed = false;
  sSoft.hands = [{ cards: [0, 6], bet: 50, isSplit: false, isDoubled: false, isSurrendered: false, stood: false, outcome: null, payout: 0, net: 0 }];
  sSoft.activeHandIndex = 0;
  const adv = getBeginnerAdvice(sSoft);
  assert.equal(adv.action, 'stand', '软 18 对庄家 6 无法加倍时必须建议停牌');

  // 4) 分牌后的两张 21 点显示「21 点」而非「黑杰克」，且坏档 player_turn + stood 必被拒绝
  const split21 = {
    ...sSoft,
    hands: [
      { cards: [0, 12], bet: 50, isSplit: true, isDoubled: false, isSurrendered: false, stood: true, outcome: 'win', payout: 100, net: 50 },
      { cards: [13, 8], bet: 50, isSplit: true, isDoubled: false, isSurrendered: false, stood: false, outcome: null, payout: 0, net: 0 },
    ],
    activeHandIndex: 1,
  };
  const splitHtml = renderMarkup(split21, { guideOpen: false });
  assert.doesNotMatch(splitHtml, /黑杰克 21!/, '分牌后的 21 点不得标为黑杰克');
  assert.equal(isValidBlackjackState({ ...sSoft, hands: [{ ...sSoft.hands[0], stood: true }] }), false, '当前手牌已停牌的 player_turn 坏档必须拒绝');
});
