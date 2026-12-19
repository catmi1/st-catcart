import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TILE_KINDS,
  countsFromTiles,
  createSeededRng,
  sortTiles,
  tilesFromCodes,
} from '../games/mahjong/tiles.js';
import {
  canWin,
  getTenpaiWaits,
  getDiscardTenpaiHints,
  scoreWin,
  calculateShanten,
  calculateStandardShanten,
  isMenQingMelds,
  countMissingSuits,
} from '../games/mahjong/rules.js';
import {
  createRedactedView,
  chooseTurnAction,
  chooseReactionAction,
} from '../games/mahjong/ai.js';
import {
  INITIAL_SCORE,
  createInitialMahjongState,
  getTurnLegalActions,
  dispatchMahjongCommand,
  assertTileConservation,
  isValidMahjongState,
} from '../games/mahjong/engine.js';
import { assertPureJson } from '../shell/storage.js';

// ============================================================================
// Independent slow brute-force reference implementations for cross-checking
// ============================================================================

function slowCanWinStandard(counts, neededSets) {
  const work = counts.slice();
  function solveSets(rem) {
    if (rem === 0) return work.every((c) => c === 0);
    let i = 0;
    while (i < TILE_KINDS && work[i] === 0) i += 1;
    if (i === TILE_KINDS) return false;
    if (work[i] >= 3) {
      work[i] -= 3;
      if (solveSets(rem - 1)) return true;
      work[i] += 3;
    }
    if (i < 27 && i % 9 <= 6 && work[i + 1] > 0 && work[i + 2] > 0) {
      work[i] -= 1;
      work[i + 1] -= 1;
      work[i + 2] -= 1;
      if (solveSets(rem - 1)) return true;
      work[i] += 1;
      work[i + 1] += 1;
      work[i + 2] += 1;
    }
    return false;
  }
  for (let p = 0; p < TILE_KINDS; p += 1) {
    if (work[p] < 2) continue;
    work[p] -= 2;
    const ok = solveSets(neededSets);
    work[p] += 2;
    if (ok) return true;
  }
  return false;
}

function slowStandardShanten(counts, openMelds) {
  // Pure direct brute-force over all 34 tiles (independent of suit Pareto cache)
  const work = counts.slice();
  let best = 8;

  function evalTaatsu(idx, sets, taatsu, hasPair) {
    const usable = Math.min(Math.max(0, 4 - (openMelds + sets)), taatsu);
    const sh = 8 - 2 * (openMelds + sets) - usable - (hasPair ? 1 : 0);
    if (sh < best) best = sh;
    if (openMelds + sets + taatsu >= 4) return;

    let i = idx;
    while (i < TILE_KINDS && work[i] === 0) i += 1;
    if (i === TILE_KINDS) return;

    if (work[i] >= 2) {
      work[i] -= 2;
      evalTaatsu(i, sets, taatsu + 1, hasPair);
      work[i] += 2;
    }
    if (i < 27 && i % 9 <= 7 && work[i + 1] > 0) {
      work[i] -= 1;
      work[i + 1] -= 1;
      evalTaatsu(i, sets, taatsu + 1, hasPair);
      work[i] += 1;
      work[i + 1] += 1;
    }
    if (i < 27 && i % 9 <= 6 && work[i + 2] > 0) {
      work[i] -= 1;
      work[i + 2] -= 1;
      evalTaatsu(i, sets, taatsu + 1, hasPair);
      work[i] += 1;
      work[i + 2] += 1;
    }
    evalTaatsu(i + 1, sets, taatsu, hasPair);
  }

  function evalSets(idx, sets, hasPair) {
    let i = idx;
    while (i < TILE_KINDS && work[i] === 0) i += 1;
    if (i === TILE_KINDS) {
      evalTaatsu(0, sets, 0, hasPair);
      return;
    }
    if (work[i] >= 3) {
      work[i] -= 3;
      evalSets(i, sets + 1, hasPair);
      work[i] += 3;
    }
    if (i < 27 && i % 9 <= 6 && work[i + 1] > 0 && work[i + 2] > 0) {
      work[i] -= 1;
      work[i + 1] -= 1;
      work[i + 2] -= 1;
      evalSets(i, sets + 1, hasPair);
      work[i] += 1;
      work[i + 1] += 1;
      work[i + 2] += 1;
    }
    evalSets(i + 1, sets, hasPair);
  }

  evalSets(0, 0, false);
  for (let p = 0; p < TILE_KINDS; p += 1) {
    if (work[p] >= 2) {
      work[p] -= 2;
      evalSets(0, 0, true);
      work[p] += 2;
    }
  }
  return best;
}

test('Cross-check fast shanten & win detection against independent slow brute-force reference', () => {
  const rng = createSeededRng(20261129);
  for (let sample = 0; sample < 250; sample += 1) {
    const openMelds = Math.floor(rng() * 4); // 0..3
    const handSize = (sample % 2 === 0 ? 14 : 13) - openMelds * 3;
    const counts = new Array(TILE_KINDS).fill(0);
    const hand = [];
    // Bias toward clusters so we hit lots of near-winning and multi-meld hands
    const anchorSuit = Math.floor(rng() * 3) * 9;
    while (hand.length < handSize) {
      const id = rng() < 0.7 ? anchorSuit + Math.floor(rng() * 9) : Math.floor(rng() * TILE_KINDS);
      if (counts[id] < 4) {
        counts[id] += 1;
        hand.push(id);
      }
    }
    const fastStd = calculateStandardShanten(counts, openMelds);
    const slowStd = slowStandardShanten(counts, openMelds);
    assert.equal(fastStd, slowStd, `Shanten mismatch on sample ${sample}: hand=${hand}`);

    if (handSize % 3 === 2) {
      const fakeMelds = Array.from({ length: openMelds }, () => ({ type: 'pong', tiles: [27, 27, 27], from: 1 }));
      const stdWin = slowCanWinStandard(counts, 4 - openMelds);
      assert.equal(fastStd === -1, stdWin);
      if (openMelds > 0) {
        assert.equal(canWin(hand, fakeMelds), stdWin);
      }
    }
  }
});

test('RULES.md §4.5 worked scoring examples and hometown multipliers match exactly', () => {
  // Example 1: Non-dealer PingHu + missing 1 suit (+1) + 1 an_gang (+2) + MenQing(x2) + SelfDraw(x2) = x4
  const ex1Hand = tilesFromCodes('1W 2W 3W 4W 5W 6W 2T 3T 4T 8T 8T');
  const ex1Melds = [{ type: 'an_gang', tiles: tilesFromCodes('5W 5W 5W 5W'), from: 1 }];
  const ex1 = scoreWin({
    handTiles: ex1Hand,
    melds: ex1Melds,
    isSelfDraw: true,
    isWinnerDealer: false,
    isPayerDealer: false,
  });
  assert.equal(ex1.baseTotal, 1);
  assert.equal(ex1.missingSuitBonus, 1);
  assert.equal(ex1.anGangBonus, 2);
  assert.equal(ex1.subtotal, 4);
  assert.equal(ex1.isMenQing, true, 'an_gang must preserve menqing');
  assert.equal(ex1.multiplier, 4);
  assert.equal(ex1.singlePayment, 16);

  const ex1DealerPay = scoreWin({
    handTiles: ex1Hand,
    melds: ex1Melds,
    isSelfDraw: true,
    isWinnerDealer: false,
    isPayerDealer: true,
  });
  assert.equal(ex1DealerPay.singlePayment, 17);

  // Example 2: Dealer PureOneSuit(8) + missing 2 suits(+2) + MenQing(x2) + SelfDraw(x2) => 10*4 + 1 = 41 each
  const ex2Hand = tilesFromCodes('1W 2W 3W 2W 3W 4W 5W 6W 7W 7W 8W 9W 9W 9W');
  const ex2 = scoreWin({
    handTiles: ex2Hand,
    melds: [],
    isSelfDraw: true,
    isWinnerDealer: true,
    isPayerDealer: false,
  });
  assert.deepEqual(ex2.patterns.map((p) => p.id), ['pure_one_suit']);
  assert.equal(ex2.baseTotal, 8);
  assert.equal(ex2.missingSuitBonus, 2);
  assert.equal(ex2.subtotal, 10);
  assert.equal(ex2.multiplier, 4);
  assert.equal(ex2.singlePayment, 41);

  // Example 3: Non-dealer pong + ming_gang (breaks menqing!) + MixedOneSuit(4) + missing 2(+2) + ming_gang(+1) = 7
  const ex3Hand = tilesFromCodes('1W 2W 3W 7W 8W 9W 东 东');
  const ex3Melds = [
    { type: 'pong', tiles: tilesFromCodes('中 中 中'), from: 2 },
    { type: 'ming_gang', tiles: tilesFromCodes('5W 5W 5W 5W'), from: 3 },
  ];
  const ex3 = scoreWin({
    handTiles: ex3Hand,
    melds: ex3Melds,
    isSelfDraw: false,
    isWinnerDealer: false,
    isPayerDealer: false,
  });
  assert.equal(ex3.isMenQing, false);
  assert.equal(ex3.baseTotal, 4);
  assert.equal(ex3.missingSuitBonus, 2);
  assert.equal(ex3.mingGangBonus, 1);
  assert.equal(ex3.subtotal, 7);
  assert.equal(ex3.multiplier, 1);
  assert.equal(ex3.singlePayment, 7);

  // Verify bu_gang also breaks menqing and gives +1
  assert.equal(isMenQingMelds([{ type: 'an_gang', tiles: [0, 0, 0, 0], from: 0 }]), true);
  assert.equal(isMenQingMelds([{ type: 'bu_gang', tiles: [0, 0, 0, 0], from: 1 }]), false);
  assert.equal(isMenQingMelds([{ type: 'ming_gang', tiles: [0, 0, 0, 0], from: 1 }]), false);
});

test('Pattern combinations, supersedes elimination, missing suits cap, sea-bottom/gang-flower exclusivity, and 64 cap', () => {
  // PureOneSuit(8) + PureStraight(4) = 12 (PingHu suppressed)
  const straightPure = scoreWin({
    handTiles: tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2W 3W 4W 9W 9W'),
    melds: [],
    isSelfDraw: false,
  });
  assert.equal(straightPure.baseTotal, 12);
  assert.ok(!straightPure.patterns.some((p) => p.id === 'ping_hu'));

  // Luxury Seven Pairs (8) + PureOneSuit (8) = 16 (SevenPairs suppressed)
  const luxPure = scoreWin({
    handTiles: tilesFromCodes('1T 1T 1T 1T 2T 2T 3T 3T 5T 5T 7T 7T 9T 9T'),
    melds: [],
    isSelfDraw: true,
  });
  assert.equal(luxPure.baseTotal, 16);
  assert.ok(luxPure.patterns.some((p) => p.id === 'luxury_seven_pairs'));
  assert.ok(!luxPure.patterns.some((p) => p.id === 'seven_pairs'));
  assert.equal(luxPure.singlePayment, 64, 'Must cap at 64');

  // BigThreeDragons(12) + MixedOneSuit(4) + AllPungs(4) = 20 (SmallThreeDragons & PingHu suppressed)
  const dragonCombo = scoreWin({
    handTiles: tilesFromCodes('中 中 中 发 发 发 白 白 白 9W 9W'),
    melds: [{ type: 'pong', tiles: tilesFromCodes('1W 1W 1W'), from: 1 }],
    isSelfDraw: false,
  });
  assert.equal(dragonCombo.baseTotal, 20);
  assert.ok(dragonCombo.patterns.some((p) => p.id === 'big_three_dragons'));
  assert.ok(!dragonCombo.patterns.some((p) => p.id === 'small_three_dragons'));

  // Thirteen Orphans = 16 standalone, all-honor missing suits capped at +2
  const orphans = scoreWin({
    handTiles: tilesFromCodes('1W 9W 1T 9T 1B 9B 东 南 西 北 中 发 白 白'),
    melds: [],
    isSelfDraw: true,
  });
  assert.deepEqual(orphans.patterns.map((p) => p.id), ['thirteen_orphans']);
  assert.equal(orphans.baseTotal, 16);
  assert.equal(orphans.missingSuitBonus, 0);
  assert.equal(orphans.singlePayment, 64);

  assert.equal(countMissingSuits(tilesFromCodes('东 东 东 中 中')).bonus, 2);

  // All-honor winning hand should display '全字缺门' with +2 bonus
  const allHonorWin = scoreWin({
    handTiles: tilesFromCodes('东 东 东 南 南 南 西 西 西 北 北 北 中 中'),
    melds: [],
    isSelfDraw: true,
  });
  assert.equal(allHonorWin.missingSuits, 3);
  assert.equal(allHonorWin.missingSuitBonus, 2);
  assert.ok(allHonorWin.extras.some((e) => e.id === 'missing_suit' && e.name === '全字缺门' && e.points === 2));

  // GangFlower + SeaBottom are mutually exclusive: only +2 total
  const gangSea = scoreWin({
    handTiles: tilesFromCodes('1W 2W 3W 4T 5T 6T 7B 8B 9B 东 东 东 中 中'),
    melds: [],
    isSelfDraw: true,
    isGangFlower: true,
    isSeaBottom: true,
  });
  assert.equal(gangSea.specialBonus, 2);
  assert.ok(gangSea.extras.some((e) => e.id === 'gang_flower'));
  assert.ok(!gangSea.extras.some((e) => e.id === 'sea_bottom'));

  // Tenpai hints check
  const hints = getDiscardTenpaiHints(tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 2T 5B 5B 9B'));
  assert.equal(hints.length, 1);
  assert.equal(hints[0].discardTile, tilesFromCodes('9B')[0]);
  assert.deepEqual(
    hints[0].waits.map((w) => w.tile),
    tilesFromCodes('2T 5B'),
  );
});

test('Engine handles multi-win (一炮多响), priority (Hu > Pong > Chi), rob-gang, and empty-wall draw boundaries', () => {
  // Helper to build a valid 136-tile custom state for targeted edge testing
  function makeCustomState({ hands, melds = [[], [], [], []], dealer = 0, currentTurn = 0, wallTail = null }) {
    const used = new Array(TILE_KINDS).fill(0);
    for (let s = 0; s < 4; s += 1) {
      for (const t of hands[s]) used[t] += 1;
      for (const m of melds[s]) {
        for (const t of m.tiles) used[t] += 1;
      }
    }
    const wall = [];
    for (let id = 0; id < TILE_KINDS; id += 1) {
      for (let k = used[id]; k < 4; k += 1) wall.push(id);
    }
    const discards = [];
    if (wallTail !== null) {
      // Move excess wall tiles into discards to force exact remaining wall length
      while (wall.length > wallTail) {
        discards.push({ seat: 3, tile: wall.pop(), seq: discards.length + 1 });
      }
    }
    const state = {
      v: 1,
      seed: 1,
      roundNo: 1,
      dealer,
      scores: [100, 100, 100, 100],
      stats: { played: 0, playerWins: 0, selfDraws: 0, multiWins: 0, draws: 0 },
      settings: { aiSpeed: 'fast', showTenpaiHint: true },
      phase: 'playing',
      wall,
      hands: hands.map(sortTiles),
      melds,
      discards,
      discardSeq: discards.length,
      currentTurn,
      drawnTile: hands[currentTurn][hands[currentTurn].length - 1],
      turnFlags: { afterGang: false, lastDrawWasWallEmpty: wall.length === 0 },
      pendingReaction: null,
      lastSettlement: null,
    };
    assertTileConservation(state);
    return state;
  }

  // 1. Multi-win (一炮多响): Seat 0 discards 5B; Seat 1 & Seat 2 both win on 5B (only 3x 5B used total)
  const multiState = makeCustomState({
    dealer: 0,
    currentTurn: 0,
    hands: [
      tilesFromCodes('1W 1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B'), // discards 5B
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 2B 3B 4B 5B'), // waits 5B (single wait)
      tilesFromCodes('1B 2B 3B 6B 7B 8B 东 东 东 南 南 南 5B'), // waits 5B (single wait)
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 西 西 北 北'),
    ],
  });
  let res = dispatchMahjongCommand(multiState, { type: 'DISCARD', seat: 0, tile: tilesFromCodes('5B')[0] });
  assert.equal(res.state.phase, 'awaiting_reaction');
  assert.equal(res.state.pendingReaction.optionsBySeat[1].canHu, true);
  assert.equal(res.state.pendingReaction.optionsBySeat[2].canHu, true);
  assert.equal(res.state.pendingReaction.optionsBySeat[2].canChi, false, 'Only discarder next seat can chi');

  res = dispatchMahjongCommand(res.state, { type: 'REACT', seat: 1, action: 'hu' });
  res = dispatchMahjongCommand(res.state, { type: 'REACT', seat: 2, action: 'hu' });
  assert.equal(res.state.phase, 'round_over');
  assert.equal(res.state.lastSettlement.kind, 'multi_win');
  assert.deepEqual(res.state.lastSettlement.winners.map((w) => w.seat), [1, 2]);
  assert.equal(res.state.lastSettlement.nextDealer, 1, 'Dealer 0 did not win -> rotates to seat 1');
  assert.equal(res.state.scores.reduce((a, b) => a + b, 0), 400);
  assertTileConservation(res.state);

  // 1b. Priority check: Hu > Pong > Chi (and Pong > Chi when Hu passes)
  const prioState = makeCustomState({
    dealer: 0,
    currentTurn: 0,
    hands: [
      tilesFromCodes('1W 1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B'), // discards 5B (1st 5B)
      tilesFromCodes('4B 6B 1T 2T 3T 4T 5T 6T 7T 8T 9T 西 西'), // seat 1 (next): can chi 5B
      tilesFromCodes('5B 5B 1B 2B 3B 7B 8B 9B 北 北 北 中 中'), // seat 2: can pong 5B (2nd,3rd 5B)
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 发 发 发 5B'), // seat 3: waits 5B (4th 5B)
    ],
  });
  const afterDiscard = dispatchMahjongCommand(prioState, { type: 'DISCARD', seat: 0, tile: tilesFromCodes('5B')[0] }).state;
  assert.equal(afterDiscard.pendingReaction.optionsBySeat[1].canChi, true);
  assert.equal(afterDiscard.pendingReaction.optionsBySeat[2].canPong, true);
  assert.equal(afterDiscard.pendingReaction.optionsBySeat[3].canHu, true);

  // Branch A: Hu beats Pong and Chi
  let branchA = dispatchMahjongCommand(afterDiscard, { type: 'REACT', seat: 1, action: 'chi', combo: tilesFromCodes('4B 6B') }).state;
  branchA = dispatchMahjongCommand(branchA, { type: 'REACT', seat: 2, action: 'pong' }).state;
  branchA = dispatchMahjongCommand(branchA, { type: 'REACT', seat: 3, action: 'hu' }).state;
  assert.equal(branchA.phase, 'round_over');
  assert.deepEqual(branchA.lastSettlement.winners.map((w) => w.seat), [3]);
  assertTileConservation(branchA);

  // Branch B: Hu passes -> Pong beats Chi
  let branchB = dispatchMahjongCommand(afterDiscard, { type: 'REACT', seat: 1, action: 'chi', combo: tilesFromCodes('4B 6B') }).state;
  branchB = dispatchMahjongCommand(branchB, { type: 'REACT', seat: 2, action: 'pong' }).state;
  branchB = dispatchMahjongCommand(branchB, { type: 'REACT', seat: 3, action: 'pass' }).state;
  assert.equal(branchB.phase, 'playing');
  assert.equal(branchB.currentTurn, 2);
  assert.equal(branchB.melds[2][0].type, 'pong');
  assertTileConservation(branchB);

  // 2. Rob-gang (抢杠胡): Seat 0 has pong of 9W and attempts BU_GANG with 4th 9W; Seat 2 robs it!
  const robState = makeCustomState({
    dealer: 0,
    currentTurn: 0,
    melds: [[{ type: 'pong', tiles: tilesFromCodes('9W 9W 9W'), from: 1 }], [], [], []],
    hands: [
      tilesFromCodes('1W 2W 3W 4W 5W 6W 2T 3T 4T 东 9W'), // 11 tiles + 1 pong = 14
      tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
      tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 南 南 7W 8W'), // waits 9W via 7W-8W sequence!
      tilesFromCodes('2B 3B 4B 5B 6B 7B 8B 9B 西 西 北 北 中'),
    ],
  });
  let r2 = dispatchMahjongCommand(robState, { type: 'BU_GANG', seat: 0, tile: tilesFromCodes('9W')[0] });
  assert.equal(r2.state.phase, 'awaiting_reaction');
  assert.equal(r2.state.pendingReaction.kind, 'rob_gang');
  assertTileConservation(r2.state);

  r2 = dispatchMahjongCommand(r2.state, { type: 'REACT', seat: 2, action: 'hu' });
  assert.equal(r2.state.phase, 'round_over');
  assert.equal(r2.state.lastSettlement.kind, 'rob_gang');
  assert.equal(r2.state.melds[0][0].type, 'pong', 'Robbed bu_gang must keep original pong intact');
  assert.ok(r2.state.lastSettlement.winners[0].breakdown.extras.some((e) => e.id === 'rob_gang'));
  assertTileConservation(r2.state);

  // 3. Wall empty: forbids AN_GANG, BU_GANG, PONG, CHI, MING_GANG; allows final discard HU or draw
  const emptyWallState = makeCustomState({
    dealer: 2,
    currentTurn: 0,
    wallTail: 0,
    hands: [
      tilesFromCodes('1W 1W 1W 1W 2W 3W 4W 5W 6W 7W 8W 9W 东 5T'), // has 4x 1W but wall is empty!
      tilesFromCodes('4T 6T 1B 2B 3B 4B 5B 6B 7B 8B 9B 南 南'), // could chi 5T if wall weren't empty
      tilesFromCodes('5T 5T 5T 2T 3T 4T 6T 7T 8T 西 西 北 北'), // could ming_gang/pong 5T if wall weren't empty
      tilesFromCodes('2B 3B 4B 5B 6B 7B 8B 9B 中 中 发 发 白'),
    ],
  });
  const legalEmpty = getTurnLegalActions(emptyWallState);
  assert.ok(!legalEmpty.some((a) => a.type === 'AN_GANG' || a.type === 'BU_GANG'));
  const r3 = dispatchMahjongCommand(emptyWallState, { type: 'DISCARD', seat: 0, tile: tilesFromCodes('5T')[0] });
  // Wall empty forbids chi/pong/ming_gang, but seat 1 still can HU on the final discard (海底炮)
  assert.equal(r3.state.phase, 'awaiting_reaction');
  assert.equal(r3.state.pendingReaction.optionsBySeat[1].canHu, true);
  assert.equal(r3.state.pendingReaction.optionsBySeat[1].canChi, false);
  assert.equal(r3.state.pendingReaction.optionsBySeat[2], undefined, 'Wall empty forbids pong/ming_gang');

  // If seat 1 passes -> draw round (流局) and dealer 2 stays
  const r3Draw = dispatchMahjongCommand(r3.state, { type: 'REACT', seat: 1, action: 'pass' });
  assert.equal(r3Draw.state.phase, 'round_over');
  assert.equal(r3Draw.state.lastSettlement.kind, 'draw');
  assert.equal(r3Draw.state.lastSettlement.nextDealer, 2, 'Dealer stays on draw');
  assertTileConservation(r3Draw.state);

  // If seat 1 wins -> normal discard win (no sea-bottom bonus for discard win)
  const r3Hu = dispatchMahjongCommand(r3.state, { type: 'REACT', seat: 1, action: 'hu' });
  assert.equal(r3Hu.state.phase, 'round_over');
  assert.equal(r3Hu.state.lastSettlement.kind, 'discard_win');
  assert.ok(!r3Hu.state.lastSettlement.winners[0].breakdown.extras.some((e) => e.id === 'sea_bottom'));
  assertTileConservation(r3Hu.state);

  // 4. REACTION_TIMEOUT: whole-window timeout (no seat / discarder seat) and string seat coercion
  const timeoutWindow = dispatchMahjongCommand(prioState, { type: 'DISCARD', seat: 0, tile: tilesFromCodes('5B')[0] }).state;
  // Whole-window timeout with no seat arg resolves all pending seats to pass
  const tAll = dispatchMahjongCommand(timeoutWindow, { type: 'REACTION_TIMEOUT' });
  assert.equal(tAll.state.phase, 'playing');
  assert.equal(tAll.state.currentTurn, 1);
  assertTileConservation(tAll.state);

  // Discarder seat (0, not in optionsBySeat) falls back to whole-window timeout instead of hanging
  const tDiscarder = dispatchMahjongCommand(timeoutWindow, { type: 'REACTION_TIMEOUT', seat: 0 });
  assert.equal(tDiscarder.state.phase, 'playing');
  assert.equal(tDiscarder.state.currentTurn, 1);

  // String seat "1" passes seat 1 specifically without hanging
  const tStr = dispatchMahjongCommand(timeoutWindow, { type: 'REACTION_TIMEOUT', seat: '1' });
  assert.equal(tStr.state.phase, 'awaiting_reaction');
  assert.equal(tStr.state.pendingReaction.choicesBySeat[1].action, 'pass');

  // M2 regression: already-reacted seat receiving REACTION_TIMEOUT must be a no-op (never close window early)
  const reactedSeat1 = dispatchMahjongCommand(timeoutWindow, {
    type: 'REACT',
    seat: 1,
    action: 'chi',
    combo: tilesFromCodes('4B 6B'),
  }).state;
  const dupTimeout = dispatchMahjongCommand(reactedSeat1, { type: 'REACTION_TIMEOUT', seat: 1 });
  assert.equal(dupTimeout.state.phase, 'awaiting_reaction', 'Already-reacted seat timeout must not close window');
  assert.equal(dupTimeout.events[0]?.type, 'IGNORED');
  assert.equal(dupTimeout.state.pendingReaction.choicesBySeat[1].action, 'chi');
  assert.equal(dupTimeout.state.pendingReaction.choicesBySeat[2], undefined);
  assert.equal(dupTimeout.state.pendingReaction.choicesBySeat[3], undefined);
  // String seat '1' already reacted is also a no-op
  const dupTimeoutStr = dispatchMahjongCommand(reactedSeat1, { type: 'REACTION_TIMEOUT', seat: '1' });
  assert.equal(dupTimeoutStr.state.phase, 'awaiting_reaction');
  assert.equal(dupTimeoutStr.events[0]?.type, 'IGNORED');

  // 5. Self-draw clears drawnTile upon round_over while preserving winTile in lastSettlement
  const selfWinState = makeCustomState({
    dealer: 0,
    currentTurn: 0,
    hands: [
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B 5B'),
      tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
      tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 9B 东 东 东 南 南'),
      tilesFromCodes('4B 6B 7B 8B 9B 西 西 西 北 北 北 中 中'),
    ],
  });
  const selfRes = dispatchMahjongCommand(selfWinState, { type: 'SELF_HU', seat: 0 });
  assert.equal(selfRes.state.phase, 'round_over');
  assert.equal(selfRes.state.drawnTile, null);
  assert.ok(selfRes.state.lastSettlement.winTile !== null);
  assert.equal(isValidMahjongState(selfRes.state), true);
});

test('isValidMahjongState strictly rejects corrupted saves (M1 regression suite)', () => {
  const base = createInitialMahjongState({ seed: 42 });
  assert.equal(isValidMahjongState(base), true);

  const clone = (fn) => {
    const c = JSON.parse(JSON.stringify(base));
    fn(c);
    return c;
  };

  assert.equal(isValidMahjongState(clone((s) => { delete s.stats; })), false, 'missing stats');
  assert.equal(isValidMahjongState(clone((s) => { delete s.settings; })), false, 'missing settings');
  assert.equal(isValidMahjongState(clone((s) => { s.scores = ['a', 'b', 'c', 'd']; })), false, 'string scores');
  assert.equal(isValidMahjongState(clone((s) => { s.phase = 'awaiting_reaction'; s.pendingReaction = null; })), false, 'awaiting without pendingReaction');
  assert.equal(isValidMahjongState(clone((s) => { s.phase = 'round_over'; s.lastSettlement = null; s.drawnTile = null; })), false, 'round_over without lastSettlement');
  assert.equal(
    isValidMahjongState(
      clone((s) => {
        s.phase = 'round_over';
        s.drawnTile = null;
        s.lastSettlement = { kind: 'draw', nextDealer: 99, winners: [], scoreDeltas: [0, 0, 0, 0], scoresAfter: [100, 100, 100, 100], robbedTile: null };
      }),
    ),
    false,
    'invalid nextDealer=99',
  );
  assert.equal(
    isValidMahjongState(
      clone((s) => {
        // Put all 136 tiles in wall, empty hands
        for (let i = 0; i < 4; i += 1) {
          s.wall.push(...s.hands[i]);
          s.hands[i] = [];
        }
        s.drawnTile = null;
      }),
    ),
    false,
    'empty hands with all tiles in wall',
  );
  assert.equal(
    isValidMahjongState(
      clone((s) => {
        // 2-tile bogus pong meld
        const t = s.hands[0].splice(0, 2);
        s.melds[0].push({ type: 'pong', tiles: [t[0], t[0]], from: 1 });
        s.wall.push(t[1]);
      }),
    ),
    false,
    '2-tile bogus pong meld',
  );
  assert.equal(
    isValidMahjongState(
      clone((s) => {
        // 3 identical tiles marked as chi
        const t = s.hands[0][0];
        s.melds[0].push({ type: 'chi', tiles: [t, t, t], from: 3 });
      }),
    ),
    false,
    'non-sequence chi meld',
  );
  assert.equal(
    isValidMahjongState(
      clone((s) => {
        // awaiting_reaction missing choicesBySeat
        const t = s.hands[0].pop();
        s.discards.push({ seat: 0, tile: t, seq: 1 });
        s.discardSeq = 1;
        s.drawnTile = null;
        s.phase = 'awaiting_reaction';
        s.pendingReaction = {
          kind: 'discard',
          sourceSeat: 0,
          tile: t,
          optionsBySeat: { 1: { canHu: false, canMingGang: false, canPong: true, canChi: false, chiCombos: [] } },
          remainingMs: 5000,
        };
      }),
    ),
    false,
    'pendingReaction missing choicesBySeat',
  );

  // Build real awaiting_reaction (discard), rob_gang, and round_over states for deep M1 tampering tests
  function makeValidState({ hands, melds = [[], [], [], []], currentTurn = 0, wallTail = null }) {
    const used = new Array(TILE_KINDS).fill(0);
    for (let s = 0; s < 4; s += 1) {
      for (const t of hands[s]) used[t] += 1;
      for (const m of melds[s]) {
        for (const t of m.tiles) used[t] += 1;
      }
    }
    const wall = [];
    for (let id = 0; id < TILE_KINDS; id += 1) {
      for (let k = used[id]; k < 4; k += 1) wall.push(id);
    }
    const discards = [];
    if (wallTail !== null) {
      while (wall.length > wallTail) discards.push({ seat: 3, tile: wall.pop(), seq: discards.length + 1 });
    }
    return {
      v: 1,
      seed: 9,
      roundNo: 1,
      dealer: 0,
      scores: [100, 100, 100, 100],
      stats: { played: 0, playerWins: 0, selfDraws: 0, multiWins: 0, draws: 0 },
      settings: { aiSpeed: 'fast', showTenpaiHint: true },
      phase: 'playing',
      wall,
      hands: hands.map(sortTiles),
      melds,
      discards,
      discardSeq: discards.length,
      currentTurn,
      drawnTile: hands[currentTurn][hands[currentTurn].length - 1],
      turnFlags: { afterGang: false, lastDrawWasWallEmpty: wall.length === 0 },
      pendingReaction: null,
      lastSettlement: null,
    };
  }

  // Deep M1 #1: forged choicesBySeat[1] = { action: 'hu' } when seat 1 can only pong (and seat 2 can chi so window stays open)
  const pongOnlyState = makeValidState({
    hands: [
      tilesFromCodes('1W 1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B'),
      tilesFromCodes('5B 5B 1T 2T 3T 4T 6T 7T 8T 9T 西 西 北'), // seat 1: canPong 5B, cannot hu
      tilesFromCodes('1B 2B 3B 6B 7B 8B 9B 东 东 南 南 中 发'),
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 发 发 白 白'),
    ],
  });
  const rxPong = dispatchMahjongCommand(pongOnlyState, { type: 'DISCARD', seat: 0, tile: tilesFromCodes('5B')[0] }).state;
  assert.equal(isValidMahjongState(rxPong), true);
  const forgedHuChoice = JSON.parse(JSON.stringify(rxPong));
  forgedHuChoice.pendingReaction.choicesBySeat[1] = { action: 'hu' };
  assert.equal(isValidMahjongState(forgedHuChoice), false, 'forged hu choice when seat can only pong must be rejected');

  const forgedOption = JSON.parse(JSON.stringify(rxPong));
  forgedOption.pendingReaction.optionsBySeat[1].canHu = true;
  assert.equal(isValidMahjongState(forgedOption), false, 'forged optionsBySeat.canHu must be rejected by recomputation');

  // Deep M1 #2: rob_gang with sourceSeat pong meld stripped back into hand (136 tiles still conserved!)
  const robBase = makeValidState({
    melds: [[{ type: 'pong', tiles: tilesFromCodes('9W 9W 9W'), from: 1 }], [], [], []],
    hands: [
      tilesFromCodes('1W 2W 3W 4W 5W 6W 2T 3T 4T 东 9W'),
      tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
      tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 南 南 7W 8W'),
      tilesFromCodes('2B 3B 4B 5B 6B 7B 8B 9B 西 西 北 北 中'),
    ],
  });
  const rxRob = dispatchMahjongCommand(robBase, { type: 'BU_GANG', seat: 0, tile: tilesFromCodes('9W')[0] }).state;
  assert.equal(isValidMahjongState(rxRob), true);
  const strippedPongRob = JSON.parse(JSON.stringify(rxRob));
  strippedPongRob.hands[0] = sortTiles([...strippedPongRob.hands[0], ...strippedPongRob.melds[0][0].tiles]);
  strippedPongRob.melds[0] = [];
  assert.equal(isValidMahjongState(strippedPongRob), false, 'rob_gang without source pong meld must be rejected');

  // Deep M1 #3: round_over with all hands dumped into wall (136 tiles conserved) & malformed winners/transfers
  const finishedWin = dispatchMahjongCommand(rxRob, { type: 'REACT', seat: 2, action: 'hu' }).state;
  assert.equal(isValidMahjongState(finishedWin), true);

  const dumpedRoundOver = JSON.parse(JSON.stringify(finishedWin));
  for (let s = 0; s < 4; s += 1) {
    dumpedRoundOver.wall.push(...dumpedRoundOver.hands[s]);
    dumpedRoundOver.hands[s] = [];
    for (const m of dumpedRoundOver.melds[s]) dumpedRoundOver.wall.push(...m.tiles);
    dumpedRoundOver.melds[s] = [];
  }
  assert.equal(isValidMahjongState(dumpedRoundOver), false, 'round_over with emptied hands must be rejected');

  const badWinners = JSON.parse(JSON.stringify(finishedWin));
  badWinners.lastSettlement.winners = [null, 42];
  assert.equal(isValidMahjongState(badWinners), false, 'round_over with malformed winners elements must be rejected');

  const nullTransfers = JSON.parse(JSON.stringify(finishedWin));
  nullTransfers.lastSettlement.transfers = null;
  assert.equal(isValidMahjongState(nullTransfers), false, 'round_over with null transfers must be rejected');

  const playingWithSettlement = clone((s) => {
    s.lastSettlement = finishedWin.lastSettlement;
  });
  assert.equal(isValidMahjongState(playingWithSettlement), false, 'playing phase with non-null lastSettlement must be rejected');

  // Deep M1 #4: forged nextDealer on win & draw
  const badNextDealer = JSON.parse(JSON.stringify(finishedWin));
  badNextDealer.lastSettlement.nextDealer = 2; // dealer 0 lost -> must be 1
  assert.equal(isValidMahjongState(badNextDealer), false, 'forged nextDealer on win must be rejected');

  // Deep M1 #5: round_over rob_gang with loserSeat pong stripped back into hand (136 conserved)
  const strippedRobRoundOver = JSON.parse(JSON.stringify(finishedWin));
  strippedRobRoundOver.hands[0] = sortTiles([...strippedRobRoundOver.hands[0], ...strippedRobRoundOver.melds[0][0].tiles]);
  strippedRobRoundOver.melds[0] = [];
  assert.equal(isValidMahjongState(strippedRobRoundOver), false, 'round_over rob_gang without loser pong must be rejected');

  // Deep M1 #6: forged lastSettlement content (totalWon, breakdown, winTile, transfers/deltas, scores sum)
  const forgedTotalWon = JSON.parse(JSON.stringify(finishedWin));
  forgedTotalWon.lastSettlement.winners[0].totalWon = 9999;
  assert.equal(isValidMahjongState(forgedTotalWon), false, 'forged totalWon must be rejected');

  const forgedNonWinningHand = JSON.parse(JSON.stringify(finishedWin));
  forgedNonWinningHand.lastSettlement.winners[0].hand = tilesFromCodes('1W 2W 4W 5W 7W 8W 1T 3T 5T 7T 9T 东 南 西');
  assert.equal(isValidMahjongState(forgedNonWinningHand), false, 'non-winning hand in settlement must be rejected');

  const forgedDiscardWin = dispatchMahjongCommand(
    makeValidState({
      hands: [
        tilesFromCodes('1W 1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B'),
        tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 2B 3B 4B 5B'),
        tilesFromCodes('1B 2B 3B 6B 7B 8B 东 东 东 南 南 西 西'),
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 北 北 中 中'),
      ],
    }),
    { type: 'DISCARD', seat: 0, tile: tilesFromCodes('5B')[0] },
  ).state;
  const settledDiscard = dispatchMahjongCommand(forgedDiscardWin, { type: 'REACT', seat: 1, action: 'hu' }).state;
  assert.equal(isValidMahjongState(settledDiscard), true);
  const forgedWinTile = JSON.parse(JSON.stringify(settledDiscard));
  forgedWinTile.lastSettlement.winTile = tilesFromCodes('白')[0];
  assert.equal(isValidMahjongState(forgedWinTile), false, 'forged winTile mismatching last discard must be rejected');

  const selfWinBase = makeValidState({
    hands: [
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B 5B'),
      tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
      tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 9B 东 东 东 南 南'),
      tilesFromCodes('4B 6B 7B 8B 9B 西 西 西 北 北 北 中 中'),
    ],
  });
  const settledSelf = dispatchMahjongCommand(selfWinBase, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(isValidMahjongState(settledSelf), true);
  const forgedSelfTransfers = JSON.parse(JSON.stringify(settledSelf));
  forgedSelfTransfers.lastSettlement.transfers = [
    { from: 1, to: 0, amount: 0 },
    { from: 2, to: 0, amount: 0 },
    { from: 3, to: 0, amount: 0 },
  ];
  forgedSelfTransfers.lastSettlement.scoreDeltas = [1, 1, -1, -1];
  assert.equal(isValidMahjongState(forgedSelfTransfers), false, 'forged self_draw transfers/deltas must be rejected');

  // Deep M1 #7: non-zero-sum scores
  assert.equal(isValidMahjongState(clone((s) => { s.scores = [10000, 0, 0, 0]; })), false, 'non-zero-sum scores must be rejected');

  // Deep M1 #8: forged turnFlags (lastDrawWasWallEmpty when wall > 0, afterGang without gang meld)
  assert.equal(
    isValidMahjongState(clone((s) => { s.turnFlags.lastDrawWasWallEmpty = true; })),
    false,
    'forged lastDrawWasWallEmpty when wall is non-empty must be rejected',
  );
  assert.equal(
    isValidMahjongState(clone((s) => { s.turnFlags.afterGang = true; })),
    false,
    'forged afterGang without gang meld must be rejected',
  );

  // Deep M1 #9: draw round forged nextDealer / non-empty wall / non-zero deltas
  const preDrawState = makeValidState({
    wallTail: 0,
    hands: [
      tilesFromCodes('1W 4W 7W 2T 5T 8T 3B 6B 9B 东 南 西 北 9W'),
      tilesFromCodes('1W 4W 7W 2T 5T 8T 3B 6B 9B 东 南 西 北'),
      tilesFromCodes('1W 4W 7W 2T 5T 8T 3B 6B 9B 中 发 白 1T'),
      tilesFromCodes('2W 5W 8W 3T 6T 9T 1B 4B 7B 中 发 白 2B'),
    ],
  });
  const settledDraw = dispatchMahjongCommand(preDrawState, { type: 'DISCARD', seat: 0, tile: tilesFromCodes('9W')[0] }).state;
  assert.equal(settledDraw.phase, 'round_over');
  assert.equal(settledDraw.lastSettlement.kind, 'draw');
  assert.equal(isValidMahjongState(settledDraw), true);

  const forgedDrawNextDealer = JSON.parse(JSON.stringify(settledDraw));
  forgedDrawNextDealer.lastSettlement.nextDealer = 1; // draw must keep dealer=0
  assert.equal(isValidMahjongState(forgedDrawNextDealer), false, 'forged nextDealer on draw must be rejected');

  const forgedDrawNonEmptyWall = JSON.parse(JSON.stringify(settledDraw));
  const movedTile = forgedDrawNonEmptyWall.discards.pop().tile;
  forgedDrawNonEmptyWall.wall.push(movedTile);
  assert.equal(isValidMahjongState(forgedDrawNonEmptyWall), false, 'draw round with non-empty wall must be rejected');

  // Deep M1 #10: rob_gang with empty wall (both awaiting_reaction and round_over, 136 tiles conserved)
  const emptyWallRxRob = JSON.parse(JSON.stringify(rxRob));
  while (emptyWallRxRob.wall.length > 0) {
    emptyWallRxRob.discardSeq += 1;
    emptyWallRxRob.discards.push({ seat: 3, tile: emptyWallRxRob.wall.pop(), seq: emptyWallRxRob.discardSeq });
  }
  assertTileConservation(emptyWallRxRob);
  assert.equal(isValidMahjongState(emptyWallRxRob), false, 'awaiting_reaction rob_gang with empty wall must be rejected');

  const emptyWallSettledRob = JSON.parse(JSON.stringify(finishedWin));
  while (emptyWallSettledRob.wall.length > 0) {
    emptyWallSettledRob.discardSeq += 1;
    emptyWallSettledRob.discards.push({ seat: 3, tile: emptyWallSettledRob.wall.pop(), seq: emptyWallSettledRob.discardSeq });
  }
  assertTileConservation(emptyWallSettledRob);
  assert.equal(isValidMahjongState(emptyWallSettledRob), false, 'round_over rob_gang with empty wall must be rejected');

  // Deep M1 #11: multi_win negative cases (wrong winner order, single winner tagged multi_win, duplicate seat, mismatched deltas)
  const multiWinBase = makeValidState({
    hands: [
      tilesFromCodes('1W 1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B'),
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 2B 3B 4B 5B'),
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 6B 7B 8B 5B'),
      tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 9B 东 东 南 南 西'),
    ],
  });
  let multiWinRx = dispatchMahjongCommand(multiWinBase, { type: 'DISCARD', seat: 0, tile: tilesFromCodes('5B')[0] }).state;
  multiWinRx = dispatchMahjongCommand(multiWinRx, { type: 'REACT', seat: 1, action: 'hu' }).state;
  const settledMulti = dispatchMahjongCommand(multiWinRx, { type: 'REACT', seat: 2, action: 'hu' }).state;
  assert.equal(settledMulti.lastSettlement.kind, 'multi_win');
  assert.equal(settledMulti.lastSettlement.winners.length, 2);
  assert.equal(isValidMahjongState(settledMulti), true);

  const reversedMulti = JSON.parse(JSON.stringify(settledMulti));
  reversedMulti.lastSettlement.winners.reverse();
  reversedMulti.lastSettlement.transfers.reverse();
  assert.equal(isValidMahjongState(reversedMulti), false, 'multi_win with reversed counter-clockwise winner order must be rejected');

  const singleTaggedMulti = JSON.parse(JSON.stringify(settledMulti));
  singleTaggedMulti.lastSettlement.winners = [singleTaggedMulti.lastSettlement.winners[0]];
  singleTaggedMulti.lastSettlement.transfers = [singleTaggedMulti.lastSettlement.transfers[0]];
  const p0 = singleTaggedMulti.lastSettlement.winners[0].totalWon;
  singleTaggedMulti.lastSettlement.scoreDeltas = [-p0, p0, 0, 0];
  singleTaggedMulti.scores = [100 - p0, 100 + p0, 100, 100];
  singleTaggedMulti.lastSettlement.scoresAfter = singleTaggedMulti.scores.slice();
  assert.equal(isValidMahjongState(singleTaggedMulti), false, 'multi_win with only 1 winner must be rejected');

  const dupWinnerMulti = JSON.parse(JSON.stringify(settledMulti));
  dupWinnerMulti.lastSettlement.winners[1] = JSON.parse(JSON.stringify(dupWinnerMulti.lastSettlement.winners[0]));
  assert.equal(isValidMahjongState(dupWinnerMulti), false, 'multi_win with duplicate winner seat must be rejected');

  const tamperedMultiDeltas = JSON.parse(JSON.stringify(settledMulti));
  tamperedMultiDeltas.lastSettlement.scoreDeltas[0] += 1;
  tamperedMultiDeltas.lastSettlement.scoreDeltas[1] -= 1;
  tamperedMultiDeltas.scores[0] += 1;
  tamperedMultiDeltas.scores[1] -= 1;
  tamperedMultiDeltas.lastSettlement.scoresAfter = tamperedMultiDeltas.scores.slice();
  assert.equal(isValidMahjongState(tamperedMultiDeltas), false, 'multi_win with tampered scoreDeltas must be rejected');
});

test('AI redactedView never leaks opponent hands, wall tiles, or opponent concealed gangs', () => {
  const state = createInitialMahjongState({ seed: 777 });
  // Give seat 1 a concealed gang for leak testing
  const t = state.hands[1][0];
  state.melds[1].push({ type: 'an_gang', tiles: [t, t, t, t], from: 1 });

  const view0 = createRedactedView(state, 0);
  assert.equal('wall' in view0, false);
  assert.equal('hands' in view0, false);
  assert.equal(view0.wallRemaining, state.wall.length);
  assert.deepEqual(view0.hand, state.hands[0]);
  assert.equal(view0.melds[1][0].concealed, true);
  assert.equal('tiles' in view0.melds[1][0], false);
});

test('1000 headless 4-AI simulated rounds: zero deadlocks, 136-tile conservation, zero-sum scores, p95 < 12ms', () => {
  const TOTAL_ROUNDS = 1000;
  let state = createInitialMahjongState({ seed: 2026001 });
  let draws = 0;
  let multiWins = 0;
  const winsBySeat = [0, 0, 0, 0];
  const aiLatencies = [];

  for (let r = 0; r < TOTAL_ROUNDS; r += 1) {
    let steps = 0;
    while (state.phase !== 'round_over') {
      steps += 1;
      assert.ok(steps < 400, `Round ${r + 1} exceeded 400 steps (deadlock)`);
      assertTileConservation(state);

      if (state.phase === 'playing') {
        const seat = state.currentTurn;
        const legal = getTurnLegalActions(state);
        const view = createRedactedView(state, seat);
        const t0 = performance.now();
        const cmd = chooseTurnAction(view, legal);
        let dt = performance.now() - t0;
        if (dt >= 20) {
          // Re-measure once to separate real algorithmic overruns from concurrent test-runner OS preemption
          const r0 = performance.now();
          chooseTurnAction(view, legal);
          dt = Math.min(dt, performance.now() - r0);
        }
        aiLatencies.push(dt);
        state = dispatchMahjongCommand(state, cmd).state;
      } else if (state.phase === 'awaiting_reaction') {
        const rxSeats = Object.keys(state.pendingReaction.optionsBySeat).map(Number);
        for (const seat of rxSeats) {
          if (state.phase !== 'awaiting_reaction') break;
          if (state.pendingReaction.choicesBySeat[seat]) continue;
          const view = createRedactedView(state, seat);
          const t0 = performance.now();
          const cmd = chooseReactionAction(view);
          let dt = performance.now() - t0;
          if (dt >= 20) {
            const r0 = performance.now();
            chooseReactionAction(view);
            dt = Math.min(dt, performance.now() - r0);
          }
          aiLatencies.push(dt);
          state = dispatchMahjongCommand(state, cmd).state;
        }
      }
    }

    assertTileConservation(state);
    assert.equal(
      state.scores.reduce((a, b) => a + b, 0),
      INITIAL_SCORE * 4,
      'Scores must remain strictly zero-sum',
    );
    if (state.lastSettlement.kind === 'draw') {
      draws += 1;
    } else {
      if (state.lastSettlement.winners.length > 1) multiWins += 1;
      for (const w of state.lastSettlement.winners) winsBySeat[w.seat] += 1;
    }

    if (r + 1 < TOTAL_ROUNDS) {
      if (state.matchProgress?.finished) {
        assert.equal(state.matchProgress.finishReason, 'bust');
        assert.ok(state.scores.some((s) => s < 0));
        state = dispatchMahjongCommand(state, { type: 'RESET_MATCH' }).state;
      } else {
        state = dispatchMahjongCommand(state, { type: 'START_NEXT_ROUND' }).state;
      }
    }
  }

  aiLatencies.sort((a, b) => a - b);
  const p95 = aiLatencies[Math.floor(aiLatencies.length * 0.95)] || 0;
  const p99 = aiLatencies[Math.floor(aiLatencies.length * 0.99)] || 0;
  const maxLatency = aiLatencies[aiLatencies.length - 1] || 0;
  const totalWins = winsBySeat.reduce((a, b) => a + b, 0);
  const maxWinShare = totalWins > 0 ? Math.max(...winsBySeat) / totalWins : 0;
  const minWinShare = totalWins > 0 ? Math.min(...winsBySeat) / totalWins : 0;

  assert.ok(p95 < 12, `AI p95 latency too high: ${p95.toFixed(2)}ms`);
  assert.ok(p99 < 15, `AI p99 latency too high: ${p99.toFixed(2)}ms`);
  assert.ok(maxLatency < 20, `AI max latency exceeded 20ms hard cap: ${maxLatency.toFixed(2)}ms`);
  assert.ok(maxWinShare - minWinShare < 0.08, `Seat win-rate skew too large: ${winsBySeat.join(',')}`);
  console.info(
    `[Phase1a 1000-round AI sim] draws=${draws} (${((draws / TOTAL_ROUNDS) * 100).toFixed(1)}%), multiWins=${multiWins}, winsBySeat=[${winsBySeat.join(',')}], AI p95=${p95.toFixed(2)}ms, p99=${p99.toFixed(2)}ms, max=${maxLatency.toFixed(2)}ms`,
  );

  // Verify AI budget circuit-breaker immediately degrades to fast legal move when deadline is hit
  const budgetState = createInitialMahjongState({ seed: 12345 });
  const budgetView = createRedactedView(budgetState, budgetState.currentTurn);
  const budgetLegal = getTurnLegalActions(budgetState);
  let clockCalls = 0;
  const fastCutCmd = chooseTurnAction(budgetView, budgetLegal, {
    budgetMs: 20,
    now: () => {
      clockCalls += 1;
      // 1st call is start=0; subsequent calls jump past deadline (25ms) to force circuit-breaker
      return clockCalls === 1 ? 0 : 25;
    },
  });
  assert.ok(
    budgetLegal.some((a) => a.type === fastCutCmd.type && a.tile === fastCutCmd.tile),
    'Circuit-breaker fallback must still return a legal action',
  );
  assert.ok(clockCalls <= 6, `Circuit-breaker should stop early, got ${clockCalls} clock probes`);
});

test('200-round random-action fuzz test: zero crashes, exact tile conservation, no deadlocks', () => {
  const rng = createSeededRng(99887766);
  for (let r = 0; r < 200; r += 1) {
    let state = createInitialMahjongState({ seed: 50000 + r });
    let steps = 0;
    while (state.phase !== 'round_over') {
      steps += 1;
      assert.ok(steps < 400, `Fuzz round ${r} exceeded 400 steps`);
      assertTileConservation(state);
      assert.equal(isValidMahjongState(state), true, `Fuzz round ${r} step ${steps} must pass isValidMahjongState`);
      if (state.phase === 'playing') {
        const legal = getTurnLegalActions(state);
        const pick = legal[Math.floor(rng() * legal.length)];
        state = dispatchMahjongCommand(state, pick).state;
      } else if (state.phase === 'awaiting_reaction') {
        const rx = state.pendingReaction;
        const seats = Object.keys(rx.optionsBySeat).map(Number);
        for (const s of seats) {
          if (state.phase !== 'awaiting_reaction') break;
          if (state.pendingReaction.choicesBySeat[s]) continue;
          const opts = state.pendingReaction.optionsBySeat[s];
          const choices = [{ type: 'REACT', seat: s, action: 'pass' }];
          if (opts.canHu) choices.push({ type: 'REACT', seat: s, action: 'hu' });
          if (opts.canMingGang) choices.push({ type: 'REACT', seat: s, action: 'ming_gang' });
          if (opts.canPong) choices.push({ type: 'REACT', seat: s, action: 'pong' });
          if (opts.canChi) {
            for (const combo of opts.chiCombos) {
              choices.push({ type: 'REACT', seat: s, action: 'chi', combo });
            }
          }
          const pick = choices[Math.floor(rng() * choices.length)];
          state = dispatchMahjongCommand(state, pick).state;
        }
      }
    }
    assertTileConservation(state);
    assert.equal(isValidMahjongState(state), true);
  }
});

test('Every-step JSON serialize/deserialize round-trip produces identical deterministic outcome', () => {
  for (const seed of [101, 202, 303, 404, 505]) {
    let continuous = createInitialMahjongState({ seed });
    let persisted = createInitialMahjongState({ seed });

    while (continuous.phase !== 'round_over') {
      if (continuous.phase === 'playing') {
        const seat = continuous.currentTurn;
        const cmd = chooseTurnAction(createRedactedView(continuous, seat), getTurnLegalActions(continuous));
        continuous = dispatchMahjongCommand(continuous, cmd).state;
        persisted = dispatchMahjongCommand(JSON.parse(JSON.stringify(persisted)), cmd).state;
      } else if (continuous.phase === 'awaiting_reaction') {
        const seats = Object.keys(continuous.pendingReaction.optionsBySeat).map(Number);
        for (const seat of seats) {
          if (continuous.phase !== 'awaiting_reaction') break;
          const cmd = chooseReactionAction(createRedactedView(continuous, seat));
          continuous = dispatchMahjongCommand(continuous, cmd).state;
          persisted = dispatchMahjongCommand(JSON.parse(JSON.stringify(persisted)), cmd).state;
        }
      }
      assertPureJson(persisted, 'mahjong');
      assert.deepEqual(persisted, continuous);
    }
    assert.deepEqual(persisted.lastSettlement, continuous.lastSettlement);
  }
});
