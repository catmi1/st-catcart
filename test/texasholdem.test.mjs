import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  BIG_BLIND,
  SMALL_BLIND,
  STARTING_CHIPS,
  makeCard,
  evaluateBestHand,
  compareHands,
  createInitialTexasholdemState,
  dispatchTexasholdemCommand,
  isValidTexasholdemState,
  getLegalActions,
  getBeginnerAdvice,
  createRedactedView,
} from '../games/texasholdem/engine.js';
import { renderMarkup } from '../games/texasholdem/ui.js';
import { chooseAiAction } from '../games/texasholdem/ai.js';
import { texasholdemGame } from '../games/texasholdem/index.js';
import { createLiteDom } from './dom-lite.mjs';

const S = 0; // ♠
const H = 1; // ♥
const C = 2; // ♣
const D = 3; // ♦

function sumChips(state) {
  return state.pot + state.players.reduce((acc, p) => acc + p.chips, 0);
}

function createFakeDomEnv({ saved = null, prefs = {}, drawerOpen = false } = {}) {
  const dom = createLiteDom({ drawerOpen });
  const scheduled = new Map();
  let nextTimerId = 1;
  const writes = [];
  const backups = [];
  const toasts = [];
  const sounds = [];
  let prefState = { ...prefs };

  const ctx = {
    container: dom.container,
    storage: {
      getGameData(key) {
        return key === 'texasholdem' ? saved : null;
      },
      setGameData(key, value, opts) {
        if (key === 'texasholdem') {
          saved = JSON.parse(JSON.stringify(value));
          writes.push({ value: saved, opts });
        }
      },
      backupCrashSnapshot(tag) {
        backups.push(tag);
        return true;
      },
      updatePrefs(patch) {
        prefState = { ...prefState, ...patch };
      },
    },
    scheduler: {
      schedule(fn, delay, tag) {
        const id = nextTimerId;
        nextTimerId += 1;
        scheduled.set(id, { fn, delay, tag });
        return id;
      },
      cancel(id) {
        scheduled.delete(id);
      },
    },
    sound: {
      play(cue) {
        sounds.push(cue);
      },
    },
    toast(msg, kind) {
      toasts.push({ msg, kind });
    },
    getPrefs() {
      return { ...prefState };
    },
    setHeaderTitle() {},
  };

  return {
    dom,
    ctx,
    scheduled,
    writes,
    backups,
    toasts,
    sounds,
    getSaved: () => saved,
    getPrefs: () => prefState,
    runNextTimer() {
      const first = scheduled.entries().next();
      if (first.done) return false;
      const [id, entry] = first.value;
      scheduled.delete(id);
      entry.fn();
      return true;
    },
    restore() {
      dom.restore();
    },
  };
}

test('evaluateBestHand accurately classifies all 10 hand categories and wheel straight', () => {
  const royal = evaluateBestHand([
    makeCard(S, 14), makeCard(S, 13), makeCard(S, 12), makeCard(S, 11), makeCard(S, 10),
    makeCard(H, 2), makeCard(D, 3),
  ]);
  assert.equal(royal.categoryId, 'royal_flush');
  assert.equal(royal.name, '皇家同花顺');
  assert.equal(royal.bestCards.length, 5);

  const wheelSF = evaluateBestHand([
    makeCard(H, 14), makeCard(H, 2), makeCard(H, 3), makeCard(H, 4), makeCard(H, 5),
    makeCard(C, 13), makeCard(D, 13),
  ]);
  assert.equal(wheelSF.categoryId, 'straight_flush');
  assert.equal(wheelSF.tiebreakers[0], 5);

  const sixHighSF = evaluateBestHand([
    makeCard(H, 6), makeCard(H, 2), makeCard(H, 3), makeCard(H, 4), makeCard(H, 5),
    makeCard(C, 14), makeCard(D, 14),
  ]);
  assert.equal(compareHands(sixHighSF, wheelSF), 1);

  const quads = evaluateBestHand([
    makeCard(S, 9), makeCard(H, 9), makeCard(C, 9), makeCard(D, 9), makeCard(S, 14),
    makeCard(H, 13), makeCard(C, 2),
  ]);
  assert.equal(quads.categoryId, 'four_of_a_kind');
  assert.equal(quads.tiebreakers[1], 14);

  const fullHouse = evaluateBestHand([
    makeCard(S, 13), makeCard(H, 13), makeCard(C, 13), makeCard(D, 12), makeCard(S, 12),
    makeCard(H, 12), makeCard(C, 4),
  ]);
  assert.equal(fullHouse.categoryId, 'full_house');
  assert.deepEqual(fullHouse.tiebreakers.slice(0, 2), [13, 12]);

  const flush = evaluateBestHand([
    makeCard(C, 14), makeCard(C, 11), makeCard(C, 9), makeCard(C, 5), makeCard(C, 2),
    makeCard(S, 13), makeCard(D, 13),
  ]);
  assert.equal(flush.categoryId, 'flush');

  const wheelStraight = evaluateBestHand([
    makeCard(S, 14), makeCard(H, 2), makeCard(C, 3), makeCard(D, 4), makeCard(S, 5),
    makeCard(H, 9), makeCard(C, 11),
  ]);
  assert.equal(wheelStraight.categoryId, 'straight');
  assert.equal(wheelStraight.name, '顺子 (5高)');

  const trips = evaluateBestHand([
    makeCard(S, 12), makeCard(H, 12), makeCard(C, 12), makeCard(D, 14), makeCard(S, 9),
    makeCard(H, 4), makeCard(D, 2),
  ]);
  assert.equal(trips.categoryId, 'three_of_a_kind');

  const twoPair = evaluateBestHand([
    makeCard(S, 13), makeCard(H, 13), makeCard(C, 9), makeCard(D, 9), makeCard(S, 14),
    makeCard(H, 5), makeCard(D, 2),
  ]);
  assert.equal(twoPair.categoryId, 'two_pair');
  assert.equal(twoPair.name, '两对 (K·9)');

  const onePair = evaluateBestHand([
    makeCard(S, 11), makeCard(H, 11), makeCard(C, 14), makeCard(D, 8), makeCard(S, 4),
    makeCard(H, 3), makeCard(D, 2),
  ]);
  assert.equal(onePair.categoryId, 'one_pair');

  const highCard = evaluateBestHand([
    makeCard(S, 14), makeCard(H, 12), makeCard(C, 9), makeCard(D, 7), makeCard(S, 5),
    makeCard(H, 3), makeCard(D, 2),
  ]);
  assert.equal(highCard.categoryId, 'high_card');

  const order = [royal, sixHighSF, wheelSF, quads, fullHouse, flush, wheelStraight, trips, twoPair, onePair, highCard];
  for (let i = 0; i < order.length - 1; i += 1) {
    assert.equal(compareHands(order[i], order[i + 1]), 1);
    assert.equal(compareHands(order[i + 1], order[i]), -1);
  }
});

test('compareHands breaks ties via kickers and returns 0 on exact board/suit tie', () => {
  const pairAceKicker = evaluateBestHand([
    makeCard(S, 10), makeCard(H, 10), makeCard(C, 14), makeCard(D, 7), makeCard(S, 4),
  ]);
  const pairQueenKicker = evaluateBestHand([
    makeCard(C, 10), makeCard(D, 10), makeCard(H, 13), makeCard(S, 7), makeCard(H, 4),
  ]);
  assert.equal(compareHands(pairAceKicker, pairQueenKicker), 1);

  const board = [makeCard(S, 14), makeCard(H, 13), makeCard(C, 12), makeCard(D, 11), makeCard(S, 10)];
  const p1 = evaluateBestHand([makeCard(H, 2), makeCard(C, 3), ...board]);
  const p2 = evaluateBestHand([makeCard(D, 4), makeCard(S, 5), ...board]);
  assert.equal(compareHands(p1, p2), 0);
});

test('deterministic seeded PRNG and blind/dealer rotation in standard and headsup modes', () => {
  const s1 = createInitialTexasholdemState({ seed: 98765, mode: 'standard' });
  const s2 = createInitialTexasholdemState({ seed: 98765, mode: 'standard' });
  assert.deepEqual(s1, s2);
  assert.equal(s1.dealer, 0);
  assert.equal(s1.sbSeat, 1);
  assert.equal(s1.bbSeat, 2);
  assert.equal(s1.currentTurn, 3);
  assert.equal(s1.pot, SMALL_BLIND + BIG_BLIND);
  assert.equal(sumChips(s1), STARTING_CHIPS * 4);

  // Heads-up: dealer is SB, acts first preflop, BB acts first postflop
  let hu = createInitialTexasholdemState({ seed: 112233, mode: 'headsup' });
  assert.equal(hu.players.length, 2);
  assert.equal(hu.dealer, 0);
  assert.equal(hu.sbSeat, 0);
  assert.equal(hu.bbSeat, 1);
  assert.equal(hu.currentTurn, 0, 'heads-up dealer/SB acts first preflop');

  // SB calls 10 -> BB checks -> Flop: BB (seat 1) must act first
  hu = dispatchTexasholdemCommand(hu, { type: 'ACTION', seat: 0, action: 'call' }).state;
  assert.equal(hu.currentTurn, 1);
  hu = dispatchTexasholdemCommand(hu, { type: 'ACTION', seat: 1, action: 'check' }).state;
  assert.equal(hu.phase, 'flop');
  assert.equal(hu.communityCards.length, 3);
  assert.equal(hu.currentTurn, 1, 'heads-up BB acts first postflop');
});

test('min-raise validation, fold-win without showdown, and dealer rotation on NEXT_HAND', () => {
  let state = createInitialTexasholdemState({ seed: 4242, mode: 'standard' });
  // UTG (seat 3) attempts invalid below-min raise
  const invalid = dispatchTexasholdemCommand(state, {
    type: 'ACTION',
    seat: 3,
    action: 'raise',
    amount: 25,
  });
  assert.equal(invalid.events[0].type, 'INVALID_AMOUNT');
  assert.equal(invalid.state.currentTurn, 3);

  // UTG raises to 60, seats 0, 1, 2 fold -> UTG wins without showdown
  state = dispatchTexasholdemCommand(state, { type: 'ACTION', seat: 3, action: 'raise', amount: 60 }).state;
  state = dispatchTexasholdemCommand(state, { type: 'ACTION', seat: 0, action: 'fold' }).state;
  state = dispatchTexasholdemCommand(state, { type: 'ACTION', seat: 1, action: 'fold' }).state;
  const res = dispatchTexasholdemCommand(state, { type: 'ACTION', seat: 2, action: 'fold' });
  state = res.state;

  assert.equal(state.phase, 'hand_over');
  assert.equal(state.showdown.winByFold, true);
  assert.deepEqual(state.showdown.winners, [3]);
  assert.equal(state.players[3].chips, 1000 + 10 + 20);
  assert.equal(sumChips(state), 4000);

  // Next hand rotates dealer from 0 -> 1
  state = dispatchTexasholdemCommand(state, { type: 'NEXT_HAND' }).state;
  assert.equal(state.handNo, 2);
  assert.equal(state.dealer, 1);
  assert.equal(state.sbSeat, 2);
  assert.equal(state.bbSeat, 3);
  assert.equal(state.currentTurn, 0);
});

test('multi-side-pot settlement and clockwise odd-chip tie split', () => {
  // Construct a deterministic state with unequal stacks & known cards:
  // Dealer=0, seat 1 all-in 100 (best hand: pair of A), seat 2 all-in 300 (pair of K),
  // seat 3 calls 300 (pair of Q), seat 0 folds after posting 20.
  let state = createInitialTexasholdemState({ seed: 777, mode: 'standard' });
  state.dealer = 0;
  state.communityCards = [
    makeCard(S, 14), makeCard(H, 13), makeCard(C, 12), makeCard(D, 7), makeCard(S, 2),
  ];
  state.players[0].chips = 980;
  state.players[0].handBet = 20;
  state.players[0].folded = true;
  state.players[0].holeCards = [makeCard(H, 3), makeCard(C, 4)];

  state.players[1].chips = 0;
  state.players[1].handBet = 100;
  state.players[1].allIn = true;
  state.players[1].holeCards = [makeCard(D, 14), makeCard(C, 5)]; // Pair of A

  state.players[2].chips = 0;
  state.players[2].handBet = 300;
  state.players[2].allIn = true;
  state.players[2].holeCards = [makeCard(D, 13), makeCard(C, 6)]; // Pair of K

  state.players[3].chips = 700;
  state.players[3].handBet = 300;
  state.players[3].streetBet = 300;
  state.players[3].actedThisStreet = true;
  state.players[3].holeCards = [makeCard(D, 12), makeCard(C, 8)]; // Pair of Q

  state.pot = 720;
  state.phase = 'river';
  state.currentBet = 300;
  state.currentTurn = 3;

  // Trigger river close via a quick check-down scenario: set seat 3 chips 700, seat 2 has 10 left to call
  // Easier: start from river with seat 2 and seat 3 able to check, seat 1 already all-in 100
  state.players[2].chips = 10;
  state.players[2].handBet = 290;
  state.players[2].streetBet = 290;
  state.players[2].allIn = false;
  state.players[2].actedThisStreet = false;
  state.players[3].chips = 700;
  state.players[3].handBet = 300;
  state.players[3].streetBet = 300;
  state.players[3].actedThisStreet = true;
  state.pot = 710; // 20 + 100 + 290 + 300
  state.currentTurn = 2;

  // Seat 2 calls 10 (all-in for 300) -> closes river & runs showdown
  const res = dispatchTexasholdemCommand(state, { type: 'ACTION', seat: 2, action: 'call' });
  const end = res.state;
  assert.equal(end.phase, 'hand_over');
  // Main pot = 20 + 100*3 = 320 -> won by seat 1 (Pair of A)
  // Side pot 1 = 200*2 = 400 -> won by seat 2 (Pair of K)
  assert.equal(end.showdown.pots.length, 2);
  assert.equal(end.showdown.pots[0].amount, 320);
  assert.deepEqual(end.showdown.pots[0].winners, [1]);
  assert.equal(end.showdown.pots[1].amount, 400);
  assert.deepEqual(end.showdown.pots[1].winners, [2]);
  assert.equal(end.players[1].chips, 320);
  assert.equal(end.players[2].chips, 400);
  assert.equal(sumChips(end), 2400);

  // Uncalled excess bet is returned cleanly to the lone highest bettor
  let excessState = createInitialTexasholdemState({ seed: 778, mode: 'headsup' });
  excessState.phase = 'river';
  excessState.communityCards = [
    makeCard(S, 14), makeCard(H, 13), makeCard(C, 12), makeCard(D, 7), makeCard(S, 2),
  ];
  excessState.players[0].chips = 200;
  excessState.players[0].handBet = 800;
  excessState.players[0].streetBet = 0;
  excessState.players[0].actedThisStreet = false;
  excessState.players[0].holeCards = [makeCard(D, 14), makeCard(C, 5)];
  excessState.players[1].chips = 700;
  excessState.players[1].handBet = 300;
  excessState.players[1].streetBet = 0;
  excessState.players[1].actedThisStreet = false;
  excessState.players[1].holeCards = [makeCard(D, 13), makeCard(C, 6)];
  excessState.pot = 1100;
  excessState.currentBet = 0;
  excessState.currentTurn = 0;
  excessState = dispatchTexasholdemCommand(excessState, { type: 'ACTION', seat: 0, action: 'allin' }).state;
  excessState = dispatchTexasholdemCommand(excessState, { type: 'ACTION', seat: 1, action: 'call' }).state;
  assert.equal(excessState.phase, 'hand_over');
  assert.equal(sumChips(excessState), 2000);
  assert.equal(excessState.showdown.pots.length, 1);
  assert.equal(excessState.showdown.pots[0].amount, 1000);
  assert.equal(excessState.players[0].chips, 1500);
  assert.equal(excessState.players[1].chips, 500);

  // Odd-chip split test: dealer=0, winners=[2, 3], pot=101 -> seat 2 (closer clockwise left of dealer 0) gets 51, seat 3 gets 50
  let odd = createInitialTexasholdemState({ seed: 888, mode: 'standard' });
  odd.dealer = 0;
  odd.phase = 'river';
  odd.communityCards = [
    makeCard(S, 14), makeCard(H, 13), makeCard(C, 12), makeCard(D, 11), makeCard(S, 10),
  ]; // Broadway straight on board
  odd.players[0].chips = 999;
  odd.players[0].handBet = 1;
  odd.players[0].folded = true;
  odd.players[1].chips = 1000;
  odd.players[1].handBet = 0;
  odd.players[1].folded = true;
  odd.players[2].chips = 950;
  odd.players[2].handBet = 50;
  odd.players[2].streetBet = 0;
  odd.players[2].actedThisStreet = false;
  odd.players[2].holeCards = [makeCard(H, 2), makeCard(C, 3)];
  odd.players[3].chips = 950;
  odd.players[3].handBet = 50;
  odd.players[3].streetBet = 0;
  odd.players[3].actedThisStreet = false;
  odd.players[3].holeCards = [makeCard(D, 4), makeCard(S, 5)];
  odd.pot = 101;
  odd.currentBet = 0;
  odd.currentTurn = 2;

  odd = dispatchTexasholdemCommand(odd, { type: 'ACTION', seat: 2, action: 'check' }).state;
  odd = dispatchTexasholdemCommand(odd, { type: 'ACTION', seat: 3, action: 'check' }).state;
  assert.equal(odd.phase, 'hand_over');
  assert.equal(odd.players[2].chips, 950 + 51);
  assert.equal(odd.players[3].chips, 950 + 50);
  assert.equal(sumChips(odd), 4000);
});

test('rebuy on player bust and NEW_TABLE on table championship', () => {
  let state = createInitialTexasholdemState({ seed: 555, mode: 'headsup' });
  state.players[0].chips = 0;
  state.players[0].eliminated = true;
  state.players[1].chips = 2000;
  state.phase = 'hand_over';
  state.playerBusted = true;
  state.showdown = { winByFold: true, winners: [1], pots: [], revealedSeats: [], evaluations: {}, deltas: [-1000, 1000], totalPot: 2000 };

  const busted = renderMarkup(state, {});
  assert.match(busted, /data-overlay="lost"[^>]*role="dialog"/);
  assert.match(busted, /筹码已归零/);
  assert.match(busted, /data-act="rebuy"/);
  const rebought = dispatchTexasholdemCommand(state, { type: 'REBUY' }).state;
  assert.equal(rebought.playerBusted, false);
  assert.equal(rebought.players[0].chips + rebought.players[0].handBet, 1000);
  assert.equal(rebought.stats.rebuys, 1);
  assert.equal(rebought.phase, 'preflop');

  // Championship reset
  let champ = createInitialTexasholdemState({ seed: 556, mode: 'headsup' });
  champ.players[0].chips = 2000;
  champ.players[1].chips = 0;
  champ.players[1].eliminated = true;
  champ.phase = 'hand_over';
  champ.tableChampion = true;
  const reset = dispatchTexasholdemCommand(champ, { type: 'NEW_TABLE' }).state;
  assert.equal(reset.tableChampion, false);
  assert.equal(reset.handNo, 1);
  assert.equal(sumChips(reset), 2000);
});

test('createRedactedView hides deck and opponent cards, and AI stress test preserves chip conservation', () => {
  const base = createInitialTexasholdemState({ seed: 1024, mode: 'standard' });
  const view1 = createRedactedView(base, 1);
  assert.equal(view1.deck, undefined);
  assert.equal(view1.seed, undefined);
  assert.equal(view1.players[0].holeCards, null);
  assert.equal(view1.players[2].holeCards, null);
  assert.equal(view1.players[3].holeCards, null);
  assert.equal(view1.players[1].holeCards.length, 2);

  for (const mode of ['standard', 'headsup']) {
    let state = createInitialTexasholdemState({ seed: mode === 'standard' ? 31415 : 27182, mode });
    const expectedTotal = state.players.length * STARTING_CHIPS;
    let rebuys = 0;

    for (let hand = 0; hand < 20; hand += 1) {
      let guard = 0;
      while (state.phase !== 'hand_over' && guard < 120) {
        const seat = state.currentTurn;
        const view = createRedactedView(state, seat);
        const start = performance.now();
        const cmd = chooseAiAction(view);
        const elapsed = performance.now() - start;
        assert.ok(elapsed < 10, `AI decision took ${elapsed}ms`);

        const legal = getLegalActions(state, seat);
        assert.ok(legal.some((a) => a.action === cmd.action), `Illegal AI action ${cmd.action}`);
        state = dispatchTexasholdemCommand(state, cmd).state;
        assert.equal(isValidTexasholdemState(state), true);
        guard += 1;
      }
      assert.equal(state.phase, 'hand_over');
      assert.equal(sumChips(state), expectedTotal + rebuys * STARTING_CHIPS);

      if (state.playerBusted) {
        state = dispatchTexasholdemCommand(state, { type: 'REBUY' }).state;
        rebuys += 1;
      } else if (state.tableChampion) {
        state = dispatchTexasholdemCommand(state, { type: 'NEW_TABLE' }).state;
        rebuys = 0;
      } else {
        state = dispatchTexasholdemCommand(state, { type: 'NEXT_HAND' }).state;
      }
    }
  }
});

test('getBeginnerAdvice produces plain-language advice for preflop and postflop draws', () => {
  const pre = createInitialTexasholdemState({ seed: 99, mode: 'tutorial' });
  pre.players[0].holeCards = [makeCard(S, 14), makeCard(H, 14)]; // AA
  pre.currentTurn = 0;
  const preAdv = getBeginnerAdvice(pre);
  assert.ok(preAdv.handLabel.includes('顶级强牌'));
  assert.equal(preAdv.recommendedAction, 'raise');
  assert.ok(preAdv.streetTip.length > 0);

  const post = createInitialTexasholdemState({ seed: 99, mode: 'tutorial' });
  post.phase = 'flop';
  post.players[0].holeCards = [makeCard(H, 14), makeCard(H, 10)];
  post.communityCards = [makeCard(H, 9), makeCard(H, 3), makeCard(S, 2)];
  post.currentTurn = 0;
  post.currentBet = 20;
  post.pot = 60;
  const postAdv = getBeginnerAdvice(post);
  assert.ok(postAdv.drawText.includes('听同花'));
  assert.equal(postAdv.recommendedAction, 'call');
});

test('DOM integration: tutorial tabs switching, mode switch, actions, sounds, and timer cleanup', () => {
  const env = createFakeDomEnv();
  try {
    const instance = texasholdemGame.mount(env.ctx);
    // First visit auto-opens tutorial guide on 'tutorial' tab
    let html = instance.__test.getHtml();
    assert.match(html, /data-role="guide-modal"/);
    assert.match(html, /3 步上手/);
    assert.match(html, /data-act="switch-guide-tab" data-tab="tutorial"/);
    assert.match(html, /data-act="switch-guide-tab" data-tab="hands"/);

    // Click '牌型大小表' tab -> verifies switch to hands tab & all 10 hand categories
    instance.__test.click('switch-guide-tab', { tab: 'hands' });
    html = instance.__test.getHtml();
    assert.match(html, /data-guide-tab-body="hands"/);
    assert.match(html, /皇家同花顺/);
    assert.match(html, /高牌/);

    // Click '3步上手' tab -> switches back smoothly
    instance.__test.click('switch-guide-tab', { tab: 'tutorial' });
    html = instance.__test.getHtml();
    assert.match(html, /data-guide-tab-body="tutorial"/);
    assert.match(html, /4 个动作人话速懂/);

    // Both mode entry points protect a live hand, including a resumed one.
    const beforeSwitch = instance.__test.getState();
    instance.__test.click('enter-tutorial');
    assert.deepEqual(instance.__test.getState(), beforeSwitch);
    assert.match(instance.__test.getHtml(), /确认放弃本手/);
    instance.__test.click('enter-tutorial');
    assert.equal(instance.__test.getState().mode, 'tutorial');
    assert.equal(instance.__test.getUi().guideOpen, false);
    assert.match(instance.__test.getHtml(), /data-role="tutorial-street"/);

    // Switch back to standard via mode modal
    instance.__test.click('open-mode-modal');
    assert.match(instance.__test.getHtml(), /data-role="mode-modal"/);
    instance.__test.click('select-mode', { mode: 'headsup' });
    assert.equal(instance.__test.getState().mode, 'tutorial');
    assert.match(instance.__test.getHtml(), /确认放弃本手/);
    instance.__test.click('close-mode-modal');
    instance.__test.click('open-mode-modal');
    instance.__test.click('select-mode', { mode: 'headsup' });
    assert.equal(instance.__test.getState().mode, 'tutorial');
    instance.__test.click('select-mode', { mode: 'headsup' });
    assert.equal(instance.__test.getState().mode, 'headsup');
    assert.equal(instance.__test.getUi().modeModalOpen, false);

    // Heads-up: dealer (seat 0) acts first preflop -> test preset + raise + check/call flow
    instance.__test.click('preset-raise', { preset: 'min' });
    instance.__test.click('action-raise');
    assert.ok(env.sounds.includes('th_chip'));

    // Cycle AI speed and toggle advice
    instance.__test.click('cycle-speed');
    assert.equal(instance.__test.getState().settings.aiSpeed, 'slow');
    instance.__test.click('toggle-advice');
    assert.equal(instance.__test.getState().settings.showAdvice, false);
    instance.__test.click('toggle-advice');
    assert.equal(instance.__test.getState().settings.showAdvice, true);

    // Advance AI turns until hand_over or player's turn
    let safety = 0;
    while (
      instance.__test.getState().phase !== 'hand_over' &&
      safety < 40
    ) {
      if (instance.__test.getState().currentTurn === 0) {
        const legal = getLegalActions(instance.__test.getState(), 0);
        if (legal.some((a) => a.action === 'check')) {
          instance.__test.click('action-check');
          assert.ok(env.sounds.includes('th_check'));
        } else {
          instance.__test.click('action-fold');
          assert.ok(env.sounds.includes('th_fold'));
        }
      } else if (!env.runNextTimer()) {
        break;
      }
      safety += 1;
    }

    if (instance.__test.getState().phase === 'hand_over') {
      assert.ok(env.sounds.includes('th_win') || env.sounds.includes('th_lose'));
      assert.match(instance.__test.getHtml(), /data-role="settlement-card"/);
      instance.__test.click('next-hand');
      assert.ok(env.sounds.includes('th_deal'));
    }

    // Re-open tutorial via top dock '教程' button and close via 'close-guide'
    instance.__test.click('open-tutorial');
    assert.equal(instance.__test.getUi().guideOpen, true);
    assert.equal(instance.__test.hasAiTimer(), false);
    instance.__test.click('close-guide');
    assert.equal(env.getPrefs().texasholdemGuideDismissed, true);
    assert.equal(instance.__test.getUi().guideOpen, false);

    // Pause clears pending timers; unmount cleans up all listeners & timers
    instance.pause();
    assert.equal(instance.__test.hasAiTimer(), false);
    assert.equal(env.scheduled.size, 0);
    instance.resume();
    instance.unmount();
    assert.equal(env.scheduled.size, 0);
    assert.equal(instance.__test.listenerCount(), 0);
    assert.equal(env.dom.document.listenerCount('keydown'), 0);
  } finally {
    env.restore();
  }
});

test('corrupted save triggers backupCrashSnapshot and resets cleanly', () => {
  const env = createFakeDomEnv({ saved: { bad: true } });
  try {
    const instance = texasholdemGame.mount(env.ctx);
    assert.deepEqual(env.backups, ['texasholdem:invalid_save']);
    assert.equal(env.toasts[0].kind, 'warning');
    assert.equal(isValidTexasholdemState(instance.__test.getState()), true);
    instance.unmount();
  } finally {
    env.restore();
  }
});

test('status-pills CSS forbids horizontal scrolling and compacts for 360px portrait', () => {
  const css = fs.readFileSync(
    new URL('../games/texasholdem/styles/texasholdem.css', import.meta.url),
    'utf8',
  );
  const pillsMatch = css.match(/\.spa-th-status-pills\s*\{([^}]*)\}/);
  assert.ok(pillsMatch, '.spa-th-status-pills rule must exist');
  assert.doesNotMatch(pillsMatch[1], /overflow-x\s*:\s*auto/);
  assert.match(pillsMatch[1], /overflow\s*:\s*hidden/);
  assert.doesNotMatch(css, /\.spa-th-status-pills\s*\{[^}]*overflow-x\s*:\s*auto/);
  assert.match(css, /@media\s*\(max-width:\s*370px\)[\s\S]*\.spa-th-hand-no\s*\{[^}]*display:\s*none/);
});

test('#23: controller emits championship=true when tableChampion is true', () => {
  const initial = createInitialTexasholdemState({ mode: 'headsup', seed: 11 });
  const community = [makeCard(S, 14), makeCard(H, 13), makeCard(C, 9), makeCard(D, 4), makeCard(S, 2)];
  const p0Cards = [makeCard(H, 14), makeCard(D, 14)];
  const p1Cards = [makeCard(C, 3), makeCard(D, 7)];
  const used = new Set([...community, ...p0Cards, ...p1Cards]);
  initial.deck = Array.from({ length: 52 }, (_, i) => i).filter((c) => !used.has(c));
  initial.players[0].chips = 2000;
  initial.players[1].chips = 0;
  initial.players[1].allIn = true;
  initial.players[1].streetBet = 10;
  initial.players[1].handBet = 10;
  initial.players[0].streetBet = 10;
  initial.players[0].handBet = 10;
  initial.pot = 20;
  initial.currentBet = 10;
  initial.currentTurn = 0;
  initial.communityCards = community;
  initial.players[0].holeCards = p0Cards;
  initial.players[1].holeCards = p1Cards;
  initial.phase = 'river';
  assert.equal(isValidTexasholdemState(initial), true);

  const env = createFakeDomEnv({ saved: initial, prefs: { texasholdemGuideDismissed: true } });
  const gameEvents = [];
  env.ctx.onGameEvent = (ev) => gameEvents.push(ev);
  try {
    const inst = texasholdemGame.mount(env.ctx);
    inst.__test.click('action-check');
    assert.equal(inst.__test.getState().phase, 'hand_over');
    assert.equal(inst.__test.getState().tableChampion, true);
    assert.match(inst.__test.getHtml(), /data-overlay="won"[^>]*role="dialog"/);
    assert.match(inst.__test.getHtml(), /整桌夺冠/);
    assert.deepEqual(env.toasts, []);
    inst.__test.click('view-board');
    assert.match(inst.__test.getHtml(), /data-act="show-result"/);
    inst.__test.click('show-result');
    assert.match(inst.__test.getHtml(), /data-act="new-table"/);
    const ev = gameEvents.find((e) => e.type === 'game_result');
    assert.ok(ev);
    assert.equal(ev.won, true);
    assert.equal(ev.championship, true);
    inst.unmount();
  } finally {
    env.restore();
  }
});

test('#24: short-stack all-in does not reopen raise for acted players, lone actor cannot raise, and blind all-in emits HAND_OVER', () => {
  // 1. Short-stack all-in (< minRaise) keeps actedThisStreet=true, blocking raise for seat 0
  const base = createInitialTexasholdemState({ mode: 'standard', seed: 99 });
  base.phase = 'flop';
  base.communityCards = [makeCard(S, 2), makeCard(H, 7), makeCard(C, 9)];
  base.currentBet = 100;
  base.lastFullRaise = 100;
  base.pot = 200;
  base.players.forEach((p, idx) => {
    p.folded = idx === 3;
    p.eliminated = false;
    p.allIn = false;
    p.streetBet = idx === 0 ? 100 : idx === 1 ? 100 : idx === 2 ? 0 : 0;
    p.handBet = p.streetBet;
    p.actedThisStreet = idx === 0 || idx === 1;
    p.chips = idx === 2 ? 130 : 800;
  });
  base.currentTurn = 2; // seat 2 goes short all-in to 130 (+30 < 100)
  const afterShort = dispatchTexasholdemCommand(base, { type: 'ACTION', seat: 2, action: 'allin' });
  assert.equal(afterShort.state.currentTurn, 0);
  const legal0 = getLegalActions(afterShort.state, 0).map((a) => a.action);
  assert.deepEqual(legal0, ['fold', 'call'], 'acted seat 0 can only fold/call after short all-in');

  // 2. When all other active players are all-in, lone non-allIn seat gets no raise option
  const loneState = createInitialTexasholdemState({ mode: 'headsup', seed: 77 });
  loneState.phase = 'flop';
  loneState.communityCards = [makeCard(S, 3), makeCard(H, 8), makeCard(C, 11)];
  loneState.currentBet = 200;
  loneState.players[0].chips = 800;
  loneState.players[0].streetBet = 50;
  loneState.players[0].actedThisStreet = false;
  loneState.players[1].chips = 0;
  loneState.players[1].streetBet = 200;
  loneState.players[1].allIn = true;
  loneState.currentTurn = 0;
  const loneLegal = getLegalActions(loneState, 0).map((a) => a.action);
  assert.deepEqual(loneLegal, ['fold', 'call'], 'lone non-allIn actor must not see meaningless raise/allin');

  // 3. Blind all-in auto-showdown on NEXT_HAND emits HAND_OVER
  const blindSetup = createInitialTexasholdemState({ mode: 'headsup', seed: 55 });
  blindSetup.phase = 'hand_over';
  blindSetup.players[0].chips = 1995;
  blindSetup.players[1].chips = 5;
  const nextRes = dispatchTexasholdemCommand(blindSetup, { type: 'NEXT_HAND', seed: 56 });
  assert.equal(nextRes.state.phase, 'hand_over');
  assert.ok(nextRes.events.some((e) => e.type === 'HAND_OVER'), 'blind all-in showdown must emit HAND_OVER');
});

test('modal open/close and unmount toggle .spa-shell-modal-open and CSS guarantees full-height mobile layout', () => {
  const env = createFakeDomEnv();
  const shellEl = env.dom.document.createElement('div');
  shellEl.className = 'spa-shell';
  shellEl.dataset.game = 'texasholdem';
  shellEl.appendChild(env.ctx.container);

  try {
    // 1. First entry auto-opens tutorial guide -> .spa-shell-modal-open must be set immediately
    const inst = texasholdemGame.mount(env.ctx);
    assert.equal(inst.__test.getUi().guideOpen, true);
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), true, 'auto-opened guide sets .spa-shell-modal-open');

    // Closing guide removes .spa-shell-modal-open
    inst.__test.click('close-guide');
    assert.equal(inst.__test.getUi().guideOpen, false);
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), false, 'closing guide clears .spa-shell-modal-open');

    // Opening mode modal sets .spa-shell-modal-open, closing clears it
    inst.__test.click('open-mode-modal');
    assert.equal(inst.__test.getUi().modeModalOpen, true);
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), true, 'opening mode modal sets .spa-shell-modal-open');
    inst.__test.click('close-mode-modal');
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), false, 'closing mode modal clears .spa-shell-modal-open');

    // Re-open guide then unmount -> unmount must clean up .spa-shell-modal-open
    inst.__test.click('open-tutorial');
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), true);
    inst.unmount();
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), false, 'unmount clears .spa-shell-modal-open');

    // 2. Verify CSS rules: standalone class fallback + :has() fallback + shell-anchored full-height sheet
    const shellCss = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const thCss = fs.readFileSync(new URL('../games/texasholdem/styles/texasholdem.css', import.meta.url), 'utf8');

    const classRules = [...shellCss.matchAll(/([^{}]*\.spa-shell-modal-open[^{}]*)\{([^{}]*)\}/g)];
    const thModalClassRule = classRules.find((r) => r[1].includes('[data-game="texasholdem"]') && /height:\s*100%/.test(r[2]));
    assert.ok(thModalClassRule, 'style.css declares standalone .spa-shell[data-game="texasholdem"].spa-shell-modal-open { height: 100%; }');
    assert.equal(thModalClassRule[1].includes(':has('), false, '.spa-shell-modal-open fallback never depends on :has()');

    const hasRules = [...shellCss.matchAll(/([^{}]*:has\([^{}]*)\{([^{}]*)\}/g)];
    for (const overlaySel of ['.spa-th-guide-overlay', '.spa-th-mode-overlay']) {
      const thHasRule = hasRules.find((r) => r[1].includes('[data-game="texasholdem"]') && r[1].includes(overlaySel) && /height:\s*100%/.test(r[2]));
      assert.ok(thHasRule, `style.css declares :has(${overlaySel}) { height: 100%; }`);
    }

    const thBlock = thCss.match(/\.spa-th\s*\{([^}]*)\}/)?.[1] || '';
    assert.equal(/position:\s*relative/.test(thBlock), false, '.spa-th must not trap modal overlay inside shrink-wrapped table');
    assert.match(thCss, /\.spa-th-guide-overlay,\s*\.spa-th-mode-overlay\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;/);
    assert.match(thCss, /\.spa-th-guide-sheet,\s*\.spa-th-mode-sheet\s*\{[^}]*max-height:\s*94%;[^}]*overflow:\s*hidden;/);
    assert.match(thCss, /\.spa-th-guide-head\s*\{[^}]*flex:\s*0 0 auto;/);
    assert.match(thCss, /\.spa-th-guide-body\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/);
  } finally {
    env.restore();
  }
});

test('showdown settlement uses aligned 4-column grid with empty card placeholder and 350ms anti-misclick guard', async () => {
  const thCss = fs.readFileSync(new URL('../games/texasholdem/styles/texasholdem.css', import.meta.url), 'utf8');
  assert.match(thCss, /\.spa-th-settle-row\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:/);

  let state = createInitialTexasholdemState({ seed: 909, mode: 'standard' });
  state.phase = 'hand_over';
  state.players[0].folded = true;
  state.showdown = {
    winByFold: false,
    winners: [2],
    pots: [{ name: '主池', amount: 264, winners: [2] }],
    revealedSeats: [2, 3],
    evaluations: { 2: { name: '顺子 (J高)' }, 3: { name: '一对 (2)' } },
    deltas: [0, -20, 142, -122],
    totalPot: 264,
  };
  // Routine hand_over stays on board with 查看结算 + 下一局 (no auto-modal, no click-next-hand filler)
  const boardHtml = renderMarkup(state, {});
  assert.doesNotMatch(boardHtml, /data-overlay=/, 'routine hand_over must not auto-open modal');
  assert.match(boardHtml, /data-act="show-result"[^>]*>查看结算</);
  assert.match(boardHtml, /data-act="next-hand"[^>]*>下一局</);
  assert.doesNotMatch(boardHtml, /点「下一局」继续发牌/, 'routine hand_over suppresses redundant next-hand advisor filler');

  // Opening settlement modal via resultOpen shows aligned 4-column grid with empty card placeholder
  const html = renderMarkup(state, { resultOpen: true });
  assert.match(html, /class="spa-th-settle-cards is-empty"/);
  assert.match(html, /class="spa-th-settle-delta spa-th-delta-pos"/);

  // Anti-misclick guard on hand_over -> next-hand
  const env = createFakeDomEnv();
  try {
    let live = createInitialTexasholdemState({ seed: 910, mode: 'headsup' });
    live.currentTurn = 0;
    live.currentBet = 100;
    live.players[0].streetBet = 20;
    live.players[0].chips = 980;
    env.ctx.storage.getGameData = () => live;
    env.ctx.storage.setGameData = (_id, d) => { live = JSON.parse(JSON.stringify(d)); };
    const inst = texasholdemGame.mount(env.ctx);
    inst.__test.click('close-guide');
    inst.__test.domClick('action-fold');
    assert.equal(inst.__test.getState().phase, 'hand_over');
    // Immediate double-tap on next-hand within 350ms must be ignored
    inst.__test.domClick('next-hand');
    assert.equal(inst.__test.getState().phase, 'hand_over', 'tap guard must block accidental next-hand click within 350ms');
    await new Promise((r) => setTimeout(r, 370));
    inst.__test.domClick('next-hand');
    assert.equal(inst.__test.getState().phase, 'preflop');
    inst.unmount();
  } finally {
    env.restore();
  }
});

test('v0.13.2.2 audit fix: postflop advisor suppresses straight draw when straight is made and detects 10-J-Q-K as OESD', () => {
  const s = createInitialTexasholdemState({ seed: 42 });
  s.phase = 'flop';
  // Made straight 5-6-7-8-9: should NOT report straight draw
  s.players[0].holeCards = [makeCard(S, 5), makeCard(H, 6)];
  s.communityCards = [makeCard(C, 7), makeCard(D, 8), makeCard(S, 9)];
  const madeAdvice = getBeginnerAdvice(s);
  assert.doesNotMatch(madeAdvice.drawText, /顺/, 'made straight must not report straight draw');

  // 10-J-Q-K open-ended straight draw (needs 9 or A): must report 听两头顺, not 卡顺听牌
  s.players[0].holeCards = [makeCard(S, 10), makeCard(H, 11)];
  s.communityCards = [makeCard(C, 12), makeCard(D, 13), makeCard(S, 2)];
  const broadwayAdvice = getBeginnerAdvice(s);
  assert.match(broadwayAdvice.drawText, /听两头顺/, '10-J-Q-K must be detected as open-ended straight draw');
  assert.doesNotMatch(broadwayAdvice.drawText, /卡顺/);
});


test('v0.13.18.91 德州扑克体检回归：短筹码大盲保持名义门槛、TDA49连续小额全下重开加注权、坏档拦截', () => {
  // 1) 短筹码大盲不降低全桌跟注门槛
  const s = createInitialTexasholdemState({ mode: 'standard', seed: 77 });
  const shortState = {
    ...s,
    phase: 'hand_over',
    players: s.players.map((p, idx) => ({ ...p, chips: idx === 3 ? 10 : 1000, eliminated: false, folded: false, allIn: false })),
    dealer: 1,
  };
  const nextHand = dispatchTexasholdemCommand(shortState, { type: 'NEXT_HAND' }).state;
  assert.equal(nextHand.currentBet, nextHand.bigBlind, '大盲筹码不足时全桌仍须按名义大盲 20 跟注');

  // 2) TDA Rule 49: 两人先跟 20，另外两人分别小额全下到 30、40（累计 +20 >= lastFullRaise），重开加注权
  const tda = createInitialTexasholdemState({ mode: 'standard', seed: 88 });
  const p = tda.players.map((pl) => ({ ...pl, chips: 1000, streetBet: 0, handBet: 0, folded: false, allIn: false, actedThisStreet: false, facedBetAtLastAction: -1 }));
  p[0].chips = 980; p[0].streetBet = 20; p[0].handBet = 20; p[0].actedThisStreet = true; p[0].facedBetAtLastAction = 20;
  p[1].chips = 980; p[1].streetBet = 20; p[1].handBet = 20; p[1].actedThisStreet = true; p[1].facedBetAtLastAction = 20;
  p[2].chips = 10;  p[2].streetBet = 20; p[2].handBet = 20; // all-in to 30
  p[3].chips = 20;  p[3].streetBet = 20; p[3].handBet = 20; // all-in to 40
  const st0 = { ...tda, players: p, pot: 80, currentBet: 20, lastFullRaise: 20, currentTurn: 2 };
  const st1 = dispatchTexasholdemCommand(st0, { type: 'ACTION', seat: 2, action: 'allin' }).state;
  assert.equal(st1.currentBet, 30);
  const st2 = dispatchTexasholdemCommand(st1, { type: 'ACTION', seat: 3, action: 'allin' }).state;
  assert.equal(st2.currentBet, 40);
  const actions0 = getLegalActions(st2, 0).map((a) => a.action);
  assert.ok(actions0.includes('raise'), '累计加注达到完整加注额后必须恢复加注权');

  // 3) 损坏存档：清空剩余牌堆不得通过校验
  assert.equal(isValidTexasholdemState({ ...tda, deck: [] }), false);
});
