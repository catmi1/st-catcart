import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  CARD_COUNT,
  CASCADE_COUNT,
  FREECELL_COUNT,
  FOUNDATION_COUNT,
  MAX_UNDO_HISTORY,
  cardColor,
  cardRank,
  cardSuit,
  canStackOnCascade,
  createInitialFreecellState,
  dealCascades,
  dispatchFreecellCommand,
  formatCardLabel,
  getMovableTail,
  isTriviallyWinnable,
  isFreecellStuck,
  isValidFreecellState,
  maxMovableCards,
} from '../games/freecell/engine.js';
import {
  freecellGame,
  DOUBLE_TAP_MS,
  TWO_TAP_CONFIRM_MS,
} from '../games/freecell/index.js';
import {
  formatDealNumber,
  formatElapsed,
  parseDealNumber,
  renderCard,
  renderCascades,
  renderMarkup,
} from '../games/freecell/ui.js';
import { loadGameCatalog } from '../shell/registry.js';
import { SOUND_PRESETS } from '../shell/sound.js';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function card(suit, rank) {
  return suit * 13 + (rank - 1);
}

function snapshotOf(state) {
  return {
    freecells: state.freecells.slice(),
    foundations: state.foundations.slice(),
    cascades: state.cascades.map((cascade) => cascade.slice()),
    moves: state.moves,
  };
}

function usedCardsFromFoundations(foundations) {
  const cards = [];
  for (let suit = 0; suit < 4; suit += 1) {
    for (let rank = 1; rank <= foundations[suit]; rank += 1) {
      cards.push(card(suit, rank));
    }
  }
  return cards;
}

/**
 * Builds a strict-valid custom position. Any cards not explicitly placed are
 * spread across `fillColumns` (by default every empty cascade).
 */
function makeState({
  seed = 20260409,
  foundations = [0, 0, 0, 0],
  freecells = [null, null, null, null],
  cascades = [[], [], [], [], [], [], [], []],
  fillColumns = null,
  mode = 'smart',
  autoSafe = false,
  status = 'playing',
  moves = 0,
  undoCount = 0,
  wins = 0,
  gamesPlayed = 0,
  elapsedMs = 0,
  undoStack = [],
} = {}) {
  assert.equal(foundations.length, FOUNDATION_COUNT);
  assert.equal(freecells.length, FREECELL_COUNT);
  assert.equal(cascades.length, CASCADE_COUNT);

  const columns = cascades.map((column) => column.slice());
  const used = new Set(usedCardsFromFoundations(foundations));
  const add = (value) => {
    assert.ok(Number.isInteger(value) && value >= 0 && value < CARD_COUNT);
    assert.equal(used.has(value), false, `duplicate card ${formatCardLabel(value)}`);
    used.add(value);
  };
  for (const value of freecells) if (value !== null) add(value);
  for (const column of columns) for (const value of column) add(value);

  const remaining = Array.from({ length: CARD_COUNT }, (_, index) => index).filter(
    (value) => !used.has(value),
  );
  if (remaining.length > 0) {
    const targets =
      fillColumns ||
      columns.map((column, index) => (column.length === 0 ? index : -1)).filter((index) => index >= 0);
    assert.ok(targets.length > 0, 'remaining cards need a fill target');
    remaining.forEach((value, index) => columns[targets[index % targets.length]].push(value));
  }

  const state = createInitialFreecellState({ seed, mode, autoSafe });
  state.foundations = foundations.slice();
  state.freecells = freecells.slice();
  state.cascades = columns;
  state.status = status;
  state.moves = moves;
  state.undoCount = undoCount;
  state.wins = wins;
  state.gamesPlayed = gamesPlayed;
  state.elapsedMs = elapsedMs;
  state.undoStack = undoStack.map((snapshot) => clone(snapshot));
  assert.equal(isValidFreecellState(state), true, 'fixture must be a valid save');
  return state;
}

function allCardsInState(state) {
  const cards = usedCardsFromFoundations(state.foundations);
  for (const value of state.freecells) if (value !== null) cards.push(value);
  for (const column of state.cascades) cards.push(...column);
  return cards;
}

function assertConservation(state) {
  const cards = allCardsInState(state);
  assert.equal(cards.length, CARD_COUNT);
  assert.equal(new Set(cards).size, CARD_COUNT);
  for (let value = 0; value < CARD_COUNT; value += 1) {
    assert.ok(cards.includes(value), `missing card ${value}`);
  }
}

/* ------------------------------------------------------------------ *
 * Card helpers, deal determinism & supermove math
 * ------------------------------------------------------------------ */

test('card encoding helpers, labels, colors and stacking rules are exact', () => {
  assert.equal(cardSuit(0), 0);
  assert.equal(cardSuit(51), 3);
  assert.equal(cardRank(0), 1);
  assert.equal(cardRank(9), 10);
  assert.equal(cardRank(12), 13);
  assert.equal(cardColor(0), 'black');
  assert.equal(cardColor(13), 'red');
  assert.equal(cardColor(26), 'black');
  assert.equal(cardColor(39), 'red');

  assert.equal(formatCardLabel(0), 'A♠');
  assert.equal(formatCardLabel(9), '10♠');
  assert.equal(formatCardLabel(12), 'K♠');
  assert.equal(formatCardLabel(13), 'A♥');
  assert.equal(formatCardLabel(25), 'K♥');
  assert.equal(formatCardLabel(51), 'K♦');
  assert.equal(formatCardLabel(-1), '?');

  const sixHearts = card(1, 6);
  const sevenSpades = card(0, 7);
  const sevenDiamonds = card(3, 7);
  assert.equal(canStackOnCascade(sixHearts, sevenSpades), true);
  assert.equal(canStackOnCascade(sixHearts, sevenDiamonds), false, 'same red color');
  assert.equal(canStackOnCascade(card(1, 5), card(0, 7)), false, 'rank gap');
  assert.equal(canStackOnCascade(card(1, 6), card(0, 8)), false, 'rank gap too large');
});

test('deterministic 52-card deal uses the 7,7,7,7,6,6,6,6 shape and exact conservation', () => {
  const a = dealCascades(987654321);
  const b = dealCascades(987654321);
  const c = dealCascades(987654322);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.deepEqual(a.map((column) => column.length), [7, 7, 7, 7, 6, 6, 6, 6]);
  assertConservation({ freecells: [null, null, null, null], foundations: [0, 0, 0, 0], cascades: a });

  const stateA = createInitialFreecellState({ seed: 987654321, mode: 'manual', autoSafe: false });
  const stateB = createInitialFreecellState({ seed: 987654321, mode: 'manual', autoSafe: false });
  assert.deepEqual(stateA, stateB);
  assert.equal(stateA.dealSeed, 987654321);
  assert.equal(stateA.status, 'playing');
  assert.equal(stateA.mode, 'manual');
  assert.equal(stateA.autoSafe, false);
  assert.equal(stateA.moves, 0);
  assert.equal(stateA.undoCount, 0);
  assert.equal(stateA.wins, 0);
  assert.equal(stateA.gamesPlayed, 0);
  assert.equal(stateA.elapsedMs, 0);
  assert.deepEqual(stateA.undoStack, []);
  assert.equal(isValidFreecellState(stateA), true);
  assert.deepEqual(stateA, JSON.parse(JSON.stringify(stateA)));
});

test('supermove math counts a non-empty destination but subtracts the destination empty column', () => {
  assert.equal(maxMovableCards(0, 0, false), 1);
  assert.equal(maxMovableCards(0, 0, true), 1);
  assert.equal(maxMovableCards(4, 0, false), 5);
  assert.equal(maxMovableCards(4, 0, true), 5);
  assert.equal(maxMovableCards(2, 3, false), 24);
  assert.equal(maxMovableCards(2, 3, true), 12, 'critical empty-cascade -1 rule');
  assert.equal(maxMovableCards(3, 2, false), 16);
  assert.equal(maxMovableCards(3, 2, true), 8);
  assert.equal(maxMovableCards(1, 8, false), 512);
  assert.equal(maxMovableCards(1, 8, true), 256);
});

test('isTriviallyWinnable requires every cascade to be strictly descending in rank', () => {
  const descending = {
    cascades: [[card(3, 8), card(2, 7), card(1, 6)], [], [], [], [], [], [], []],
  };
  assert.equal(isTriviallyWinnable(descending), true);

  const ascending = {
    cascades: [[card(1, 6), card(2, 7)], [], [], [], [], [], [], []],
  };
  assert.equal(isTriviallyWinnable(ascending), false);

  const duplicateRank = {
    cascades: [[card(1, 6), card(2, 6)], [], [], [], [], [], [], []],
  };
  assert.equal(isTriviallyWinnable(duplicateRank), false);
  assert.equal(isTriviallyWinnable(null), false);
});

/* ------------------------------------------------------------------ *
 * SMART_TAP destination priority
 * ------------------------------------------------------------------ */

test('SMART_TAP sends a single card to a foundation before any cascade', () => {
  const state = makeState({
    foundations: [1, 0, 0, 0],
    cascades: [[card(0, 2)], [card(1, 3)], [], [], [], [], [], []],
    fillColumns: [2, 3, 4, 5, 6, 7],
  });
  const result = dispatchFreecellCommand(state, {
    type: 'SMART_TAP',
    location: { zone: 'cascade', index: 0, cardPos: 0 },
  });
  const moved = result.events.find((event) => event.type === 'MOVED');
  assert.deepEqual(moved.to, { zone: 'foundation', index: 0 });
  assert.equal(result.state.foundations[0], 2);
  assert.equal(result.state.cascades[0].length, 0);
  assert.equal(result.state.moves, 1);
  assert.equal(result.state.undoStack.length, 1);
  assert.equal(isValidFreecellState(result.state), true);
});

test('SMART_TAP prefers a matching non-empty cascade over an empty cascade', () => {
  const state = makeState({
    cascades: [[card(1, 6)], [card(0, 7)], [], [], [], [], [], []],
    fillColumns: [2, 3, 4, 5, 6, 7],
  });
  const result = dispatchFreecellCommand(state, {
    type: 'SMART_TAP',
    location: { zone: 'cascade', index: 0 },
  });
  assert.deepEqual(result.events[0].to, { zone: 'cascade', index: 1 });
  assert.deepEqual(result.state.cascades[1], [card(0, 7), card(1, 6)]);
  assert.equal(isValidFreecellState(result.state), true);
});

test('SMART_TAP prefers an empty cascade over an empty freecell for an uncovering move', () => {
  const fullDeck = Array.from({ length: CARD_COUNT }, (_, index) => index);
  const state = makeState({ cascades: [fullDeck, [], [], [], [], [], [], []] });
  const result = dispatchFreecellCommand(state, {
    type: 'SMART_TAP',
    location: { zone: 'cascade', index: 0 },
  });
  assert.deepEqual(result.events[0].to, { zone: 'cascade', index: 1 });
  assert.equal(result.state.freecells.every((value) => value === null), true);
  assert.equal(result.state.cascades[1].length, 1);
});

test('SMART_TAP avoids a useless empty-to-empty hop and parks a lone card in a freecell', () => {
  const state = makeState({
    foundations: [12, 12, 12, 11],
    cascades: [
      [card(3, 13)],
      [card(0, 13), card(1, 13), card(2, 13), card(3, 12)],
      [],
      [],
      [],
      [],
      [],
      [],
    ],
  });
  assert.equal(isValidFreecellState(state), true);
  const result = dispatchFreecellCommand(state, {
    type: 'SMART_TAP',
    location: { zone: 'cascade', index: 0 },
  });
  assert.deepEqual(result.events[0].to, { zone: 'freecell', index: 0 });
  assert.equal(result.state.cascades[0].length, 0);
  assert.equal(result.state.freecells[0], card(3, 13));
});

test('SMART_TAP rejects a middle card that is not part of an ordered tail run', () => {
  const state = makeState({
    cascades: [[card(3, 7), card(1, 2)], [], [], [], [], [], [], []],
    fillColumns: [2, 3, 4, 5, 6, 7],
  });
  const result = dispatchFreecellCommand(state, {
    type: 'SMART_TAP',
    location: { zone: 'cascade', index: 0, cardPos: 0 },
  });
  assert.deepEqual(result.events, [{ type: 'INVALID_TAP', reason: '这叠牌不是连续尾段' }]);
  assert.equal(result.state, state);
});

test('SMART_TAP refuses an empty-to-empty hop for a base run but still moves a cardPos > 0 run', () => {
  const baseRun = [card(3, 8), card(2, 7), card(1, 6)];
  const hiddenBlackNines = [card(0, 9), card(2, 9), card(1, 2)];

  const atBase = makeState({
    cascades: [baseRun, hiddenBlackNines, [], [], [], [], [], []],
    fillColumns: [2, 3, 4, 5, 6],
    autoSafe: false,
  });
  assert.equal(atBase.cascades[7].length, 0, 'one empty destination cascade remains');
  const refused = dispatchFreecellCommand(atBase, {
    type: 'SMART_TAP',
    location: { zone: 'cascade', index: 0, cardPos: 0 },
  });
  assert.deepEqual(refused.events.map((event) => event.type), ['NO_LEGAL_MOVE']);
  assert.equal(refused.state, atBase, 'base run must not hop to an equally empty column');

  const uncovering = makeState({
    cascades: [[card(2, 13), ...baseRun], hiddenBlackNines, [], [], [], [], [], []],
    fillColumns: [2, 3, 4, 5, 6],
    autoSafe: false,
  });
  assert.equal(uncovering.cascades[7].length, 0, 'one empty destination cascade remains');
  const moved = dispatchFreecellCommand(uncovering, {
    type: 'SMART_TAP',
    location: { zone: 'cascade', index: 0, cardPos: 1 },
  });
  const moveEvent = moved.events.find((event) => event.type === 'MOVED');
  assert.ok(moveEvent, 'cardPos > 0 run may uncover cards into the empty cascade');
  assert.deepEqual(moveEvent.to, { zone: 'cascade', index: 7 });
  assert.deepEqual(moved.state.cascades[7], baseRun);
  assert.deepEqual(moved.state.cascades[0], [card(2, 13)]);
});

test('SMART_TAP moves a valid alternating-color run with a matching destination', () => {
  const state = makeState({
    cascades: [
      [card(3, 8), card(2, 7), card(1, 6)],
      [card(0, 9)],
      [],
      [],
      [],
      [],
      [],
      [],
    ],
    fillColumns: [2, 3, 4, 5, 6, 7],
  });
  const result = dispatchFreecellCommand(state, {
    type: 'SMART_TAP',
    location: { zone: 'cascade', index: 0, cardPos: 0 },
  });
  assert.equal(result.events[0].type, 'MOVED');
  assert.deepEqual(result.events[0].to, { zone: 'cascade', index: 1 });
  assert.deepEqual(result.state.cascades[1].slice(-3), [
    card(3, 8),
    card(2, 7),
    card(1, 6),
  ]);
  assert.equal(result.state.cascades[0].length, 0);
  assert.equal(isValidFreecellState(result.state), true);
});

/* ------------------------------------------------------------------ *
 * Explicit MOVE validation
 * ------------------------------------------------------------------ */

test('MOVE supports cascade -> freecell and freecell -> foundation with single-card rules', () => {
  const cascadeState = makeState({
    cascades: [[card(1, 6)], [], [], [], [], [], [], []],
    fillColumns: [2, 3, 4, 5, 6, 7],
  });
  const toFreecell = dispatchFreecellCommand(cascadeState, {
    type: 'MOVE',
    from: { zone: 'cascade', index: 0 },
    to: { zone: 'freecell', index: 0 },
  });
  assert.equal(toFreecell.events[0].type, 'MOVED');
  assert.equal(toFreecell.state.freecells[0], card(1, 6));
  assert.equal(toFreecell.state.cascades[0].length, 0);

  const foundationState = makeState({
    foundations: [1, 1, 1, 1],
    freecells: [card(0, 2), null, null, null],
    fillColumns: [0, 1, 2, 3, 4, 5, 6, 7],
  });
  const toFoundation = dispatchFreecellCommand(foundationState, {
    type: 'MOVE',
    from: { zone: 'freecell', index: 0 },
    to: { zone: 'foundation', index: 0 },
  });
  assert.equal(toFoundation.events[0].type, 'MOVED');
  assert.equal(toFoundation.state.foundations[0], 2);
  assert.equal(toFoundation.state.freecells[0], null);

  const freecellHop = dispatchFreecellCommand(foundationState, {
    type: 'MOVE',
    from: { zone: 'freecell', index: 0 },
    to: { zone: 'freecell', index: 1 },
  });
  assert.equal(freecellHop.events[0].type, 'INVALID_MOVE');

  const sameColumn = dispatchFreecellCommand(cascadeState, {
    type: 'MOVE',
    from: { zone: 'cascade', index: 0 },
    to: { zone: 'cascade', index: 0 },
  });
  assert.equal(sameColumn.events[0].type, 'INVALID_MOVE');
});

test('MOVE rejects a run larger than the non-empty-destination supermove limit', () => {
  const freecells = [card(0, 2), card(1, 2), card(2, 2), card(3, 2)];
  const state = makeState({
    freecells,
    cascades: [
      [card(3, 8), card(2, 7), card(1, 6)],
      [card(0, 9)],
      [],
      [],
      [],
      [],
      [],
      [],
    ],
    fillColumns: [2, 3, 4, 5, 6, 7],
  });
  assert.equal(state.freecells.every((value) => value !== null), true);
  assert.equal(state.cascades.every((column) => column.length > 0), true);
  assert.equal(maxMovableCards(0, 0, false), 1);
  const result = dispatchFreecellCommand(state, {
    type: 'MOVE',
    from: { zone: 'cascade', index: 0, cardPos: 0 },
    to: { zone: 'cascade', index: 1 },
  });
  assert.equal(result.events[0].type, 'INVALID_MOVE');
  assert.match(result.events[0].reason, /Supermove/);
  assert.equal(result.state, state);
});

test('MOVE rejects invalid source tails and foundation suit/order mismatches', () => {
  const badTail = makeState({
    cascades: [[card(3, 7), card(1, 2)], [], [], [], [], [], [], []],
    fillColumns: [2, 3, 4, 5, 6, 7],
  });
  const invalidTail = dispatchFreecellCommand(badTail, {
    type: 'MOVE',
    from: { zone: 'cascade', index: 0, cardPos: 0 },
    to: { zone: 'cascade', index: 1 },
  });
  assert.equal(invalidTail.events[0].type, 'INVALID_MOVE');

  const state = makeState({
    foundations: [1, 0, 0, 0],
    freecells: [card(1, 2), null, null, null],
    fillColumns: [0, 1, 2, 3, 4, 5, 6, 7],
  });
  const wrongSuit = dispatchFreecellCommand(state, {
    type: 'MOVE',
    from: { zone: 'freecell', index: 0 },
    to: { zone: 'foundation', index: 0 },
  });
  assert.equal(wrongSuit.events[0].type, 'INVALID_MOVE');
  assert.match(wrongSuit.events[0].reason, /花色/);
});

/* ------------------------------------------------------------------ *
 * Safe auto-foundation & undo transaction
 * ------------------------------------------------------------------ */

test('safe auto-foundation moves rank <= 2 inside the same undo transaction', () => {
  const state = makeState({
    foundations: [1, 1, 1, 1],
    cascades: [
      [card(0, 2)],
      [card(1, 2)],
      [card(2, 2)],
      [card(3, 2)],
      [],
      [],
      [],
      [],
    ],
    fillColumns: [4, 5, 6, 7],
    autoSafe: true,
  });
  const before = snapshotOf(state);
  const result = dispatchFreecellCommand(state, {
    type: 'SMART_TAP',
    location: { zone: 'cascade', index: 0 },
  });
  assert.deepEqual(result.events[0].to, { zone: 'foundation', index: 0 });
  const auto = result.events.find((event) => event.type === 'AUTO_FOUNDATION');
  assert.ok(auto);
  assert.equal(auto.moves.length, 3);
  assert.deepEqual(result.state.foundations, [2, 2, 2, 2]);
  assert.equal(result.state.moves, 1);
  assert.equal(result.state.undoStack.length, 1);
  assert.deepEqual(result.state.undoStack[0], before);

  const undone = dispatchFreecellCommand(result.state, { type: 'UNDO' });
  assert.deepEqual(undone.state.foundations, [1, 1, 1, 1]);
  assert.equal(undone.state.cascades[0].length, 1);
  assert.equal(undone.state.cascades[1].length, 1);
  assert.equal(undone.state.moves, 0);
  assert.equal(undone.state.undoStack.length, 0);
  assert.equal(undone.state.undoCount, 1);
  assert.equal(isValidFreecellState(undone.state), true);
});

test('auto-safe only takes a rank 3 when both opposite-color foundations are ready', () => {
  function makeRankThreeBase(foundations) {
    return makeState({
      foundations,
      cascades: [[card(0, 3)], [card(1, 9)], [], [], [], [], [], []],
      fillColumns: [2, 3, 4, 5, 6, 7],
      autoSafe: true,
    });
  }

  const unsafe = makeRankThreeBase([2, 0, 0, 0]);
  const unsafeResult = dispatchFreecellCommand(unsafe, {
    type: 'MOVE',
    from: { zone: 'cascade', index: 1 },
    to: { zone: 'freecell', index: 0 },
  });
  assert.equal(unsafeResult.state.foundations[0], 2, 'opposite foundations not ready');
  assert.deepEqual(unsafeResult.state.cascades[0], [card(0, 3)]);

  const safe = makeRankThreeBase([2, 2, 1, 2]);
  const safeResult = dispatchFreecellCommand(safe, {
    type: 'MOVE',
    from: { zone: 'cascade', index: 1 },
    to: { zone: 'freecell', index: 0 },
  });
  assert.equal(safeResult.state.foundations[0], 3, '3♠ should auto-foundation');
  assert.equal(safeResult.state.cascades[0].length, 0);
  assert.ok(safeResult.events.some((event) => event.type === 'AUTO_FOUNDATION'));
});

/* ------------------------------------------------------------------ *
 * AUTO_COMPLETE, UNDO, replay and new game
 * ------------------------------------------------------------------ */

test('AUTO_COMPLETE is available only for a trivially winnable board and sweeps to victory', () => {
  const random = createInitialFreecellState({ seed: 7 });
  const unavailable = dispatchFreecellCommand(random, { type: 'AUTO_COMPLETE' });
  assert.deepEqual(unavailable.events, [{ type: 'AUTO_COMPLETE_UNAVAILABLE' }]);
  assert.equal(unavailable.state, random);

  const trivial = makeState({
    foundations: [12, 12, 12, 12],
    cascades: [[card(0, 13)], [card(1, 13)], [card(2, 13)], [card(3, 13)], [], [], [], []],
    wins: 4,
  });
  assert.equal(isTriviallyWinnable(trivial), true);
  const result = dispatchFreecellCommand(trivial, { type: 'AUTO_COMPLETE' });
  const completed = result.events.find((event) => event.type === 'AUTO_COMPLETED');
  assert.deepEqual(completed.movedCards, [card(0, 13), card(1, 13), card(2, 13), card(3, 13)]);
  assert.equal(completed.count, 4);
  assert.equal(result.state.status, 'won');
  assert.deepEqual(result.state.foundations, [13, 13, 13, 13]);
  assert.equal(result.state.moves, 1);
  assert.equal(result.state.wins, 5);
  assert.equal(result.state.undoStack.length, 1);
  assert.ok(result.events.some((event) => event.type === 'WON'));
  assert.equal(isValidFreecellState(result.state), true);

  const blockedUndo = dispatchFreecellCommand(result.state, { type: 'UNDO' });
  assert.deepEqual(blockedUndo.events, [{ type: 'GAME_ENDED' }]);
  assert.equal(blockedUndo.state, result.state);
  const blockedWin = dispatchFreecellCommand(result.state, { type: 'AUTO_COMPLETE' });
  assert.deepEqual(blockedWin.events, [{ type: 'GAME_ENDED' }]);
});

test('UNDO restores every moved card and blocks after victory', () => {
  const state = makeState({
    cascades: [[card(1, 6)], [card(0, 7)], [], [], [], [], [], []],
    fillColumns: [2, 3, 4, 5, 6, 7],
    autoSafe: false,
  });
  const moved = dispatchFreecellCommand(state, {
    type: 'SMART_TAP',
    location: { zone: 'cascade', index: 0 },
  });
  assert.equal(moved.state.moves, 1);
  const undone = dispatchFreecellCommand(moved.state, { type: 'UNDO' });
  assert.deepEqual(undone.state.cascades, state.cascades);
  assert.deepEqual(undone.state.freecells, state.freecells);
  assert.deepEqual(undone.state.foundations, state.foundations);
  assert.equal(undone.state.moves, 0);
  assert.equal(undone.state.undoCount, 1);
  assert.equal(undone.events[0].type, 'UNDONE');
  assert.equal(undone.events[0].remainingUndos, 0);

  const empty = dispatchFreecellCommand(undone.state, { type: 'UNDO' });
  assert.deepEqual(empty.events, [{ type: 'UNDO_EMPTY' }]);
  assert.equal(empty.state, undone.state);
});

test('undo history is capped at MAX_UNDO_HISTORY and drops the oldest snapshot', () => {
  let state = makeState({
    foundations: [12, 12, 12, 12],
    freecells: [card(0, 13), card(1, 13), card(2, 13), card(3, 13)],
    cascades: [[], [], [], [], [], [], [], []],
    autoSafe: false,
  });
  for (let i = 0; i < 30; i += 1) {
    const toCascade = dispatchFreecellCommand(state, {
      type: 'MOVE',
      from: { zone: 'freecell', index: 0 },
      to: { zone: 'cascade', index: 0 },
    });
    assert.equal(toCascade.events[0].type, 'MOVED');
    state = dispatchFreecellCommand(toCascade.state, {
      type: 'MOVE',
      from: { zone: 'cascade', index: 0 },
      to: { zone: 'freecell', index: 0 },
    }).state;
  }
  assert.equal(state.moves, 60);
  assert.equal(state.undoStack.length, MAX_UNDO_HISTORY);
  assert.equal(state.undoStack[0].moves, 10, 'oldest ten snapshots were trimmed');
  assert.equal(state.undoStack.at(-1).moves, 59);
  assert.equal(isValidFreecellState(state), true);
});

test('REPLAY_DEAL restores the exact same deal and keeps mode, autoSafe, wins and gamesPlayed', () => {
  const state = makeState({
    seed: 424242,
    mode: 'manual',
    autoSafe: false,
    moves: 3,
    elapsedMs: 9000,
    wins: 5,
    gamesPlayed: 9,
    cascades: [[card(1, 6)], [card(0, 7)], [], [], [], [], [], []],
    fillColumns: [2, 3, 4, 5, 6, 7],
  });
  const result = dispatchFreecellCommand(state, { type: 'REPLAY_DEAL' });
  assert.deepEqual(result.state.cascades, dealCascades(424242));
  assert.equal(result.state.dealSeed, 424242);
  assert.equal(result.state.mode, 'manual');
  assert.equal(result.state.autoSafe, false);
  assert.equal(result.state.wins, 5);
  assert.equal(result.state.gamesPlayed, 9);
  assert.equal(result.state.moves, 0);
  assert.equal(result.state.elapsedMs, 0);
  assert.deepEqual(result.state.undoStack, []);
  assert.equal(result.events[0].type, 'DEAL_REPLAYED');
  assert.equal(isValidFreecellState(result.state), true);
});

test('NEW_GAME uses a new seed, increments gamesPlayed for a played game and preserves stats', () => {
  const state = makeState({
    seed: 12,
    mode: 'manual',
    autoSafe: false,
    moves: 4,
    wins: 3,
    gamesPlayed: 8,
  });
  const result = dispatchFreecellCommand(state, { type: 'NEW_GAME', seed: 777 });
  assert.equal(result.state.dealSeed, 777);
  assert.deepEqual(result.state.cascades, dealCascades(777));
  assert.equal(result.state.mode, 'manual');
  assert.equal(result.state.autoSafe, false);
  assert.equal(result.state.wins, 3);
  assert.equal(result.state.gamesPlayed, 9);
  assert.equal(result.state.moves, 0);
  assert.equal(result.events[0].type, 'GAME_RESET');

  const fresh = createInitialFreecellState({ seed: 100, gamesPlayed: 2 });
  const freshResult = dispatchFreecellCommand(fresh, { type: 'NEW_GAME', seed: 101 });
  assert.equal(freshResult.state.gamesPlayed, 2, 'untouched deal is not counted');
});

test('mode/autoSafe toggles and elapsed ticks validate and operate safely', () => {
  const state = createInitialFreecellState({ seed: 5 });
  const manual = dispatchFreecellCommand(state, { type: 'SET_MODE', mode: 'manual' });
  assert.equal(manual.state.mode, 'manual');
  assert.equal(manual.events[0].type, 'MODE_SET');
  assert.throws(
    () => dispatchFreecellCommand(state, { type: 'SET_MODE', mode: 'paint' }),
    /Unknown FreeCell mode/,
  );

  const noAuto = dispatchFreecellCommand(manual.state, { type: 'SET_AUTO_SAFE', autoSafe: false });
  assert.equal(noAuto.state.autoSafe, false);
  assert.equal(noAuto.events[0].type, 'AUTO_SAFE_SET');
  assert.throws(
    () => dispatchFreecellCommand(state, { type: 'SET_AUTO_SAFE', autoSafe: 'yes' }),
    /boolean/,
  );

  const tick = dispatchFreecellCommand(noAuto.state, { type: 'TICK_ELAPSED', deltaMs: 1500 });
  assert.equal(tick.state.elapsedMs, 1500);
  assert.deepEqual(tick.events, [{ type: 'ELAPSED_TICK', elapsedMs: 1500 }]);
  const noop = dispatchFreecellCommand(tick.state, { type: 'TICK_ELAPSED', deltaMs: 0 });
  assert.equal(noop.state, tick.state);
  assert.deepEqual(noop.events, []);
  const won = dispatchFreecellCommand(
    makeState({
      foundations: [13, 13, 13, 13],
      status: 'won',
    }),
    { type: 'TICK_ELAPSED', deltaMs: 1000 },
  );
  assert.equal(won.state.status, 'won');
  assert.equal(won.state.elapsedMs, 0);
});

/* ------------------------------------------------------------------ *
 * Strict save validation
 * ------------------------------------------------------------------ */

test('isValidFreecellState accepts legal playing/won saves with bounded undo snapshots', () => {
  const before = makeState({
    foundations: [1, 1, 1, 1],
    cascades: [[card(0, 2)], [card(1, 2)], [], [], [], [], [], []],
    fillColumns: [2, 3, 4, 5, 6, 7],
    moves: 1,
  });
  const playing = clone(before);
  playing.moves = 2;
  playing.undoStack = [snapshotOf(before)];
  assert.equal(isValidFreecellState(playing), true);

  const won = dispatchFreecellCommand(
    makeState({
      foundations: [12, 12, 12, 12],
      cascades: [[card(0, 13)], [card(1, 13)], [card(2, 13)], [card(3, 13)], [], [], [], []],
    }),
    { type: 'AUTO_COMPLETE' },
  ).state;
  assert.equal(isValidFreecellState(won), true);
});

test('strict validator enforces exact 52-card conservation, snapshots and scalar fields', () => {
  const base = createInitialFreecellState({ seed: 123 });
  const validSnapshot = {
    freecells: [null, null, null, null],
    foundations: [0, 0, 0, 0],
    cascades: base.cascades.map((column) => column.slice()),
    moves: 0,
  };
  const invalid = [
    null,
    [],
    'state',
    new Date(),
    { ...clone(base), v: 2 },
    { ...clone(base), dealSeed: -1 },
    { ...clone(base), dealSeed: 1.5 },
    { ...clone(base), dealSeed: 0x100000000 },
    { ...clone(base), status: 'over' },
    { ...clone(base), mode: 'paint' },
    { ...clone(base), autoSafe: 1 },
    { ...clone(base), moves: -1 },
    { ...clone(base), moves: 1.5 },
    { ...clone(base), undoCount: -1 },
    { ...clone(base), wins: -1 },
    { ...clone(base), gamesPlayed: -1 },
    { ...clone(base), elapsedMs: -1 },
    { ...clone(base), foundations: [14, 0, 0, 0] },
    { ...clone(base), freecells: [null, null, null] },
    { ...clone(base), cascades: base.cascades.slice(0, 7) },
    { ...clone(base), undoStack: 'nope' },
    { ...clone(base), undoStack: new Array(MAX_UNDO_HISTORY + 1).fill(validSnapshot) },
    { ...clone(base), undoStack: [{ ...clone(validSnapshot), moves: 1 }] },
    { ...clone(base), undoStack: [{ ...clone(validSnapshot), freecells: [base.cascades[0][0], null, null, null] }] },
    { ...clone(base), undoStack: [{ ...clone(validSnapshot), cascades: base.cascades.map((column) => column.slice(0, -1)) }] },
    { ...clone(base), undoStack: [{ ...clone(validSnapshot), foundations: [1, 0, 0, 0] }] },
  ];

  const duplicate = clone(base);
  duplicate.freecells[0] = duplicate.cascades[0][0];
  invalid.push(duplicate);

  const missing = clone(base);
  missing.cascades[7].pop();
  invalid.push(missing);

  const extraFoundation = clone(base);
  extraFoundation.foundations[0] = 1;
  invalid.push(extraFoundation);

  invalid.push({ ...clone(base), status: 'won' });
  const validWon = dispatchFreecellCommand(
    makeState({
      foundations: [12, 12, 12, 12],
      cascades: [[card(0, 13)], [card(1, 13)], [card(2, 13)], [card(3, 13)], [], [], [], []],
    }),
    { type: 'AUTO_COMPLETE' },
  ).state;
  invalid.push({ ...clone(validWon), status: 'playing' });

  for (const state of invalid) {
    assert.equal(
      isValidFreecellState(state),
      false,
      `should reject ${JSON.stringify(state)?.slice(0, 100)}`,
    );
  }

  assert.equal(
    isValidFreecellState({
      ...clone(base),
      undoStack: [validSnapshot],
    }),
    true,
    'a zero-move snapshot is structurally valid',
  );
});

test('validator accepts a valid capped undo snapshot and rejects snapshot card duplication', () => {
  const base = createInitialFreecellState({ seed: 99 });
  const snapshot = snapshotOf(base);
  const state = clone(base);
  state.moves = 1;
  state.undoStack = [snapshot];
  assert.equal(isValidFreecellState(state), true);

  const broken = clone(state);
  broken.undoStack[0].freecells[0] = broken.undoStack[0].cascades[0][0];
  assert.equal(isValidFreecellState(broken), false);
});

/* ------------------------------------------------------------------ *
 * Headless stress test
 * ------------------------------------------------------------------ */

test('120 randomized headless games keep 52-card conservation and validity at every step', () => {
  function makeRng(seed) {
    let value = seed >>> 0 || 1;
    return function next() {
      value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
      return value / 4294967296;
    };
  }

  let successfulMoves = 0;
  let undos = 0;
  let autoCompletions = 0;
  const games = 120;

  for (let game = 1; game <= games; game += 1) {
    let state = createInitialFreecellState({ seed: game * 2654435761 });
    const rng = makeRng(game * 7919 + 31);
    assert.equal(isValidFreecellState(state), true);
    assertConservation(state);

    for (let step = 0; step < 45; step += 1) {
      const roll = rng();
      let result = null;

      if (state.status === 'won') {
        break;
      } else if (roll < 0.4) {
        const zone = rng() < 0.5 ? 'freecell' : 'cascade';
        const index = zone === 'freecell' ? Math.floor(rng() * FREECELL_COUNT) : Math.floor(rng() * CASCADE_COUNT);
        const location = { zone, index };
        if (zone === 'cascade' && rng() < 0.5) {
          const length = state.cascades[index].length;
          if (length > 0) location.cardPos = Math.floor(rng() * length);
        }
        result = dispatchFreecellCommand(state, { type: 'SMART_TAP', location });
        if (result.events.some((event) => event.type === 'MOVED')) successfulMoves += 1;
      } else if (roll < 0.64) {
        const fromZone = rng() < 0.5 ? 'freecell' : 'cascade';
        const fromIndex = fromZone === 'freecell' ? Math.floor(rng() * FREECELL_COUNT) : Math.floor(rng() * CASCADE_COUNT);
        const from = { zone: fromZone, index: fromIndex };
        if (fromZone === 'cascade' && state.cascades[fromIndex].length > 0 && rng() < 0.5) {
          from.cardPos = Math.floor(rng() * state.cascades[fromIndex].length);
        }
        const toZone = rng() < 0.34 ? 'freecell' : rng() < 0.5 ? 'foundation' : 'cascade';
        const toIndex =
          toZone === 'freecell'
            ? Math.floor(rng() * FREECELL_COUNT)
            : toZone === 'foundation'
              ? Math.floor(rng() * FOUNDATION_COUNT)
              : Math.floor(rng() * CASCADE_COUNT);
        result = dispatchFreecellCommand(state, { type: 'MOVE', from, to: { zone: toZone, index: toIndex } });
        if (result.events.some((event) => event.type === 'MOVED')) successfulMoves += 1;
      } else if (roll < 0.74) {
        result = dispatchFreecellCommand(state, { type: 'UNDO' });
        if (result.events[0]?.type === 'UNDONE') undos += 1;
      } else if (roll < 0.83) {
        result = dispatchFreecellCommand(state, { type: 'AUTO_COMPLETE' });
        if (result.events.some((event) => event.type === 'AUTO_COMPLETED')) autoCompletions += 1;
      } else if (roll < 0.93) {
        result = dispatchFreecellCommand(state, { type: 'TICK_ELAPSED', deltaMs: Math.floor(rng() * 1800) });
      } else {
        result = dispatchFreecellCommand(state, {
          type: 'SET_AUTO_SAFE',
          autoSafe: rng() < 0.5,
        });
      }

      state = result.state;
      assert.equal(isValidFreecellState(state), true, `game ${game} step ${step}`);
      assertConservation(state);
      assert.ok(state.undoStack.length <= MAX_UNDO_HISTORY);
      assert.deepEqual(state, JSON.parse(JSON.stringify(state)));
      assert.equal(state.status === 'won', state.foundations.every((height) => height === 13));
    }
  }

  assert.ok(successfulMoves > games * 3, `expected many moves, got ${successfulMoves}`);
  assert.ok(undos > 40, `expected undo coverage, got ${undos}`);
  assert.ok(autoCompletions >= 0);
});

/* ------------------------------------------------------------------ *
 * Registry, styles & sound wiring
 * ------------------------------------------------------------------ */

test('registry moves ready FreeCell right after Minesweeper and keeps planned games last', async () => {
  const baseUrl = new URL('../', import.meta.url);
  const { GAME_CATALOG, getGameEntry } = await loadGameCatalog(baseUrl, '?v=fcshot');
  assert.deepEqual(
    GAME_CATALOG.map((entry) => entry.id),
    ['mahjong', '2048', 'minesweeper', 'freecell', 'sudoku', 'spider', 'tetris', 'watersort', 'snake', 'texasholdem', 'blackjack', 'catnest', 'go', 'gomoku', 'monopoly', 'bubble', 'breakout', 'dice-probe'],
  );

  const entry = getGameEntry('freecell');
  assert.equal(entry.name, '空当接龙');
  assert.equal(entry.icon, '🃏');
  assert.equal(entry.subtitle, '单点智能移牌 · 一键自动收牌 · 支持撤回与重玩');
  assert.equal(entry.status, 'ready');
  assert.equal(entry.phase, 'Phase 4');
  assert.ok(entry.module);
  assert.equal(entry.module.id, 'freecell');
  assert.match(entry.module.engineModuleUrl, /games\/freecell\/engine\.js\?v=fcshot$/);
  assert.equal(typeof entry.module.validateState, 'function');
  assert.equal(entry.module.validateState(createInitialFreecellState({ seed: 1 })), true);
  assert.equal(entry.module.validateState({ v: 2 }), false);

  for (const id of ['monopoly', 'bubble', 'breakout']) {
    const planned = getGameEntry(id);
    assert.equal(planned.status, 'planned');
    assert.equal(planned.phase, '规划中');
    assert.equal(planned.module, null);
  }
});

test('freecellGame metadata exposes a cache-busted engine URL and validator', () => {
  assert.equal(freecellGame.id, 'freecell');
  assert.equal(freecellGame.name, '空当接龙');
  assert.equal(freecellGame.icon, '🃏');
  assert.equal(
    freecellGame.subtitle,
    '单点智能移牌 · 一键自动收牌 · 支持撤回与重玩',
  );
  assert.equal(typeof freecellGame.mount, 'function');
  assert.equal(freecellGame.validateState, isValidFreecellState);
  assert.match(freecellGame.engineModuleUrl, /games\/freecell\/engine\.js$/);
});

test('FreeCell CSS lives in its own file and is wired for 360px portrait + hot reload', () => {
  const css = fs.readFileSync(
    new URL('../games/freecell/styles/freecell.css', import.meta.url),
    'utf8',
  );
  const shellCss = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const preview = fs.readFileSync(new URL('../preview.html', import.meta.url), 'utf8');
  const indexSrc = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const soundSrc = fs.readFileSync(new URL('../shell/sound.js', import.meta.url), 'utf8');

  assert.doesNotMatch(shellCss, /spa-fc/, 'FreeCell CSS must not leak into style.css');
  assert.match(css, /max-width:\s*344px/);
  assert.match(css, /grid-template-columns:\s*repeat\(8,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /gap:\s*3px/);
  assert.match(css, /height:\s*58px/);
  assert.match(css, /min-height:\s*58px/);
  assert.match(css, /margin-top:\s*-24px/);
  assert.match(css, /\.spa-fc-actions\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0,\s*1\.55fr\) repeat\(4,\s*minmax\(0,\s*1fr\)\);[^}]*gap:\s*5px/);
  assert.match(css, /\.spa-fc-mode\s*\{[^}]*height:\s*32px;[^}]*display:\s*grid;[^}]*grid-template-columns:\s*1fr 1fr/);
  assert.match(css, /\.spa-fc-mode-btn\.is-active[\s\S]*?var\(--spa-key-soft-bg\)/);
  assert.doesNotMatch(css, /\.spa-fc-hint-slot\s*\{[^}]*min-height/, 'idle selection slot adds no blank row');
  assert.match(css, /\.spa-fc-modal-x\s*\{[^}]*min-width:\s*36px;[^}]*min-height:\s*36px/);
  assert.match(css, /\.spa-fc-copy-btn\s*\{[^}]*min-height:\s*36px/);
  assert.match(css, /@media\s*\(max-width:\s*340px\)[\s\S]*\.spa-fc-cascades\s*\{[^}]*gap:\s*2px;[^}]*padding:\s*2px/);
  assert.match(css, /\.spa-fc-autobar/);
  assert.match(css, /--fc-card-bg/);
  assert.match(css, /prefers-color-scheme: light/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /\.spa-root\[data-theme="light"\] \.spa-fc/);
  assert.doesNotMatch(css, /spa-fc-victory/);
  assert.match(preview, /<link rel="stylesheet" href="\.\/games\/freecell\/styles\/freecell\.css" \/>/);
  assert.match(indexSrc, /ensureStylesheet\('\.\/games\/freecell\/styles\/freecell\.css', bust\)/);
  for (const preset of ['fc_move', 'fc_foundation', 'fc_undo', 'fc_win', 'fc_invalid']) {
    assert.match(soundSrc, new RegExp(`${preset}:`));
    assert.ok(Array.isArray(SOUND_PRESETS[preset]));
    assert.ok(SOUND_PRESETS[preset].length > 0);
    for (const step of SOUND_PRESETS[preset]) {
      assert.ok(Number.isFinite(step.freq) && step.freq > 0);
      assert.ok(Number.isFinite(step.duration) && step.duration > 0);
      assert.ok(Number.isFinite(step.gain) && step.gain > 0);
    }
  }
});

/* ------------------------------------------------------------------ *
 * UI markup
 * ------------------------------------------------------------------ */

test('UI markup renders compact meta, four actions, eight slots and eight cascades', () => {
  const state = makeState({
    seed: 12345,
    cascades: [[card(1, 6)], [card(0, 7)], [], [], [], [], [], []],
    fillColumns: [2, 3, 4, 5, 6, 7],
  });
  const html = renderMarkup(state);
  assert.match(html, /#牌局号/);
  assert.match(html, /步数/);
  assert.match(html, /用时/);
  assert.match(html, /胜局/);
  assert.match(html, /<span>撤回<\/span>/);
  assert.doesNotMatch(html, /撤回 \(/);
  const undoableHtml = renderMarkup({ ...state, undoStack: [{}, {}, {}] });
  assert.match(undoableHtml, /<span>撤回<\/span>/, 'undo label never prints the step count');
  assert.doesNotMatch(undoableHtml, /撤回 \(3\)/);
  assert.match(html, /智能/);
  assert.match(html, /重玩/);
  assert.match(html, /新局/);
  assert.match(html, /class="spa-fc-actions spa-dock"/);
  assert.match(html, /class="spa-key spa-fc-btn/);
  assert.match(html, /class="spa-fc-mode" role="group" aria-label="智能或点选模式"/);
  assert.match(html, /spa-fc-mode-btn is-active is-soft" data-act="mode" data-mode="smart"/);
  assert.match(html, /class="spa-fc-mode-btn" data-act="mode" data-mode="manual"/);
  assert.doesNotMatch(html, /spa-fc-actions[^>]*>[^]*?<svg /, 'the action rail is pure text');
  const actionsHtml = html.slice(
    html.indexOf('class="spa-fc-actions'),
    html.indexOf('</div>', html.indexOf('data-act="undo"')),
  );
  assert.ok(
    actionsHtml.indexOf('data-act="mode"') < actionsHtml.indexOf('data-act="new"') &&
      actionsHtml.indexOf('data-act="new"') < actionsHtml.indexOf('data-act="replay"') &&
      actionsHtml.indexOf('data-act="replay"') < actionsHtml.indexOf('data-act="hint"') &&
      actionsHtml.indexOf('data-act="hint"') < actionsHtml.indexOf('data-act="undo"'),
    'left nested mode segment aligned with deal number, then new/replay/hint, undo anchored last',
  );
  assert.match(html, /spa-fc-slots/);
  assert.equal((html.match(/data-fc-zone="freecell"/g) || []).length, 4);
  assert.equal((html.match(/data-fc-zone="foundation"/g) || []).length, 4);
  assert.match(html, /spa-fc-slot-watermark/);
  assert.match(html, /spa-fc-cascades/);
  assert.doesNotMatch(html, /spa-fc-hint-slot/, 'no idle hint row between slots and cascades');
  assert.equal((html.match(/class="spa-fc-card /g) || []).length, CARD_COUNT);
  assert.match(html, /spa-fc-card-head/);
  assert.match(html, /spa-fc-card-rank/);
  assert.match(html, /spa-fc-card-suit/);
  assert.match(html, /spa-fc-card-center/);
  assert.equal((html.match(/class="spa-fc-cascade[ "]/g) || []).length, 8);
  assert.match(html, /智能模式点牌自动找位置/);
});

test('UI covered cascade cards hide the center suit glyph and keep the bottom card uncovered', () => {
  const cascadeState = {
    cascades: [[card(1, 6), card(0, 7), card(2, 8)], [], [], [], [], [], [], []],
  };
  const html = renderCascades(cascadeState);
  const cardHtml = (pos) =>
    html.match(new RegExp(`<button[^>]*data-fc-pos="${pos}"[\\s\\S]*?</button>`))?.[0] || '';

  assert.equal((html.match(/is-covered/g) || []).length, 2, 'only the two stacked cards are covered');
  assert.equal((html.match(/spa-fc-card-center/g) || []).length, 1, 'only the last card shows the center suit');

  for (const pos of [0, 1]) {
    assert.match(cardHtml(pos), /class="spa-fc-card [^"]*is-covered/, `covered card ${pos} carries is-covered`);
    assert.equal(cardHtml(pos).includes('spa-fc-card-center'), false, `covered card ${pos} omits the center glyph`);
  }
  const last = cardHtml(2);
  assert.ok(last, 'last card markup exists');
  assert.equal(last.includes('is-covered'), false, 'last card is not covered');
  assert.match(last, /spa-fc-card-center/, 'last card shows the center glyph');

  const legacyPlain = renderCard(card(1, 6), 0, 0);
  assert.equal(legacyPlain.includes('is-covered'), false, 'renderCard stays backwards compatible');
  assert.match(legacyPlain, /spa-fc-card-center/);

  const css = fs.readFileSync(new URL('../games/freecell/styles/freecell.css', import.meta.url), 'utf8');
  assert.match(
    css,
    /\.spa-fc-card\.is-covered \.spa-fc-card-center,\s*\.spa-fc-card:not\(:last-child\) \.spa-fc-card-center\s*\{\s*display:\s*none;/,
    'CSS hides the center glyph on covered cards as a fallback',
  );
});

test('UI banner is prominent only when trivially winnable and victory shows stats', () => {
  const normal = renderMarkup(createInitialFreecellState({ seed: 1 }));
  assert.doesNotMatch(normal, /一键自动收牌/);

  const trivial = makeState({
    foundations: [12, 12, 12, 12],
    cascades: [[card(0, 13)], [card(1, 13)], [card(2, 13)], [card(3, 13)], [], [], [], []],
    moves: 30,
    wins: 2,
  });
  const html = renderMarkup(trivial);
  assert.match(html, /一键自动收牌/);
  assert.match(html, /<svg /);
  assert.match(html, /data-act="auto"/);

  const won = dispatchFreecellCommand(trivial, { type: 'AUTO_COMPLETE' }).state;
  const wonHtml = renderMarkup(won);
  assert.match(wonHtml, /清空牌桌！/);
  assert.match(wonHtml, /<svg /);
  assert.match(wonHtml, /31 步/);
  assert.match(wonHtml, /累计胜局 3/);
  assert.match(wonHtml, /再来一局/);
  assert.doesNotMatch(wonHtml, /一键自动收牌/);
});

test('UI selection highlight and hint mark a run and format helpers stay stable', () => {
  const state = makeState({
    cascades: [
      [card(3, 8), card(2, 7), card(1, 6)],
      [card(0, 9)],
      [],
      [],
      [],
      [],
      [],
      [],
    ],
    fillColumns: [2, 3, 4, 5, 6, 7],
  });
  const html = renderMarkup(state, {
    selection: { zone: 'cascade', index: 0, cardPos: 0, count: 3 },
  });
  // Only the 3 selected cards carry is-selected; column frame never gets a red ring and no push-down hint banner appears
  assert.equal((html.match(/is-selected/g) || []).length, 3);
  assert.doesNotMatch(html, /spa-fc-cascade[^"]*is-selected/, 'column wrapper must never receive is-selected');
  assert.doesNotMatch(html, /spa-fc-hint-slot|spa-fc-selection-hint/, 'selecting cards must never inject a shifting banner');

  // Selecting only the bottom card (cardPos: 2) highlights strictly that 1 card, leaving cards 0 and 1 untouched
  const singleHtml = renderMarkup(state, {
    selection: { zone: 'cascade', index: 0, cardPos: 2, count: 1 },
  });
  assert.equal((singleHtml.match(/is-selected/g) || []).length, 1, 'single selection marks only that one card');
  assert.doesNotMatch(singleHtml, /spa-fc-cascade[^"]*is-selected/);
  assert.doesNotMatch(singleHtml, /spa-fc-hint-slot|spa-fc-selection-hint/);

  const css = fs.readFileSync(new URL('../games/freecell/styles/freecell.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.spa-fc-cascade\.is-selected/, 'CSS never paints a red ring around the entire column');
  assert.doesNotMatch(css, /\.spa-fc-selection-hint/, 'CSS removes shifting selection hint banner');
  assert.match(css, /\.spa-fc-card\s*\{[^}]*border:\s*1px solid var\(--fc-card-border\);/);
  assert.doesNotMatch(css, /--fc-card-border:\s*#20231c;/);

  assert.equal(formatElapsed(0), '00:00');
  assert.equal(formatElapsed(61000), '01:01');
  assert.equal(formatElapsed(3661000), '1:01:01');
  assert.match(formatDealNumber(12345), /^#[0-9A-Z]+$/);
});

test('parseDealNumber accepts #/case/1-7 base36 digits and rejects overflow or junk', () => {
  assert.equal(formatDealNumber(parseDealNumber('#0DBYLZW')), '#0DBYLZW');
  assert.equal(parseDealNumber('#0DBYLZW'), parseDealNumber('0dbylzw'));
  assert.equal(parseDealNumber('#0DBYLZW'), parseDealNumber('0DBYLZW'));
  assert.equal(parseDealNumber('   #0dbylzw   '), parseDealNumber('0DBYLZW'));
  assert.equal(parseDealNumber('1'), 1);
  assert.equal(parseDealNumber(1), 1);
  assert.equal(parseDealNumber('#0000001'), 1);
  assert.equal(parseDealNumber('0'), 0);
  assert.equal(parseDealNumber('1Z141Z3'), 0xffffffff);
  assert.equal(formatDealNumber(parseDealNumber('1z141z3')), '#1Z141Z3');

  assert.equal(parseDealNumber(''), null);
  assert.equal(parseDealNumber('   '), null);
  assert.equal(parseDealNumber('#'), null);
  assert.equal(parseDealNumber('ZZZZZZZ'), null, 'base36 7 digits above uint32 must be rejected');
  assert.equal(parseDealNumber('0DBYLZW0'), null, 'more than 7 digits is rejected');
  assert.equal(parseDealNumber('0DB-LZW'), null);
  assert.equal(parseDealNumber('牌局'), null);
  assert.equal(parseDealNumber(null), null);
  assert.equal(parseDealNumber(undefined), null);
  assert.equal(parseDealNumber(Number.NaN), null);
  assert.equal(parseDealNumber(-1), null);
});

/* ------------------------------------------------------------------ *
 * Headless controller
 * ------------------------------------------------------------------ */

function createFakeDomEnv({ drawerOpen = false } = {}) {
  const originalDocument = globalThis.document;
  const docListeners = new Map();

  function makeEl(tag) {
    const listeners = new Map();
    const classSet = new Set();
    const children = [];
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      className: '',
      style: {},
      dataset: {},
      disabled: false,
      hidden: false,
      parentNode: null,
      children,
      _html: '',
      _subEls: new Map(),
      classList: {
        add(...names) {
          for (const name of names) classSet.add(name);
        },
        remove(...names) {
          for (const name of names) classSet.delete(name);
        },
        contains(name) {
          return classSet.has(name) || el.className.split(/\s+/).includes(name);
        },
      },
      set innerHTML(value) {
        el._html = String(value);
        for (const child of children) child.parentNode = null;
        children.length = 0;
      },
      get innerHTML() {
        return el._html;
      },
      appendChild(child) {
        child.parentNode = el;
        children.push(child);
        return child;
      },
      remove() {
        if (el.parentNode) {
          const index = el.parentNode.children.indexOf(el);
          if (index >= 0) el.parentNode.children.splice(index, 1);
          el.parentNode = null;
        }
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      querySelector(selector) {
        if (!el._subEls.has(selector)) el._subEls.set(selector, makeEl('div'));
        return el._subEls.get(selector);
      },
      closest(selector) {
        let node = el;
        while (node) {
          if (selector.startsWith('.') && node.classList?.contains?.(selector.slice(1))) return node;
          node = node.parentNode || null;
        }
        return null;
      },
      listenerCount(type) {
        if (type) return listeners.get(type)?.size || 0;
        let total = 0;
        for (const set of listeners.values()) total += set.size;
        return total;
      },
      dispatch(type, event = {}) {
        for (const fn of [...(listeners.get(type) || [])]) fn(event);
      },
    };
    return el;
  }

  const doc = {
    createElement: (tag) => makeEl(tag),
    querySelector(selector) {
      if (selector === '.spa-drawer:not([hidden])') return drawerOpen ? makeEl('div') : null;
      return null;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of [...(docListeners.get(type) || [])]) fn(event);
    },
    listenerCount(type) {
      return docListeners.get(type)?.size || 0;
    },
  };

  globalThis.document = doc;
  return {
    container: makeEl('div'),
    document: doc,
    restore() {
      globalThis.document = originalDocument;
    },
  };
}

function locationTarget(zone, index, cardPos) {
  const target = {
    dataset: {
      fcZone: zone,
      fcIndex: String(index),
    },
    disabled: false,
    closest(selector) {
      return selector === '[data-fc-zone]' ? target : null;
    },
  };
  if (cardPos !== undefined) target.dataset.fcPos = String(cardPos);
  return target;
}

function actionTarget(act, extra = {}) {
  const target = {
    dataset: { act, ...extra },
    disabled: false,
    closest(selector) {
      return selector === '[data-act]' ? target : null;
    },
  };
  return target;
}

function mountFreecell(env, initialSave = null) {
  let stored = initialSave === null ? null : clone(initialSave);
  const writes = [];
  const toasts = [];
  const sounds = [];
  const backups = [];
  const titles = [];
  const scheduled = new Map();
  let nextScheduleId = 1;

  const scheduler = {
    schedule(fn, delay, tag) {
      const id = nextScheduleId++;
      scheduled.set(id, { fn, delay, tag });
      return id;
    },
    cancel(id) {
      scheduled.delete(id);
    },
  };

  const storage = {
    getGameData: (id) => {
      assert.equal(id, 'freecell');
      return stored === null ? null : clone(stored);
    },
    setGameData: (id, data, options = {}) => {
      assert.equal(id, 'freecell');
      stored = clone(data);
      writes.push({ data: clone(data), immediate: Boolean(options.immediate) });
    },
    backupCrashSnapshot: (reason) => {
      backups.push(reason);
      return true;
    },
  };

  const ctx = {
    container: env.container,
    storage,
    scheduler,
    sound: { play: (kind) => sounds.push(kind) },
    toast: (msg, kind = 'info') => toasts.push({ msg, kind }),
    setHeaderTitle: (title) => titles.push(title),
    getPrefs: () => ({}),
  };

  const instance = freecellGame.mount(ctx);
  const root = env.container.children[0];
  assert.ok(root, 'controller must append its root');

  function click(action, extra = {}) {
    root.dispatch('click', { target: actionTarget(action, extra) });
  }

  function tap(location) {
    root.dispatch('click', {
      target: locationTarget(location.zone, location.index, location.cardPos),
    });
  }

  function key(value, options = {}) {
    env.document.dispatch('keydown', {
      key: value,
      target: options.target || { tagName: 'DIV' },
      ctrlKey: Boolean(options.ctrlKey),
      metaKey: Boolean(options.metaKey),
      altKey: Boolean(options.altKey),
      preventDefault() {},
    });
  }

  return {
    instance,
    root,
    scheduled,
    getStored: () => (stored === null ? null : clone(stored)),
    writes,
    toasts,
    sounds,
    backups,
    titles,
    click,
    tap,
    key,
    runTimer() {
      const entry = scheduled.entries().next().value;
      if (!entry) return false;
      const [id, task] = entry;
      scheduled.delete(id);
      task.fn();
      return true;
    },
  };
}

function manualStackState() {
  return makeState({
    cascades: [[card(1, 6)], [card(0, 7)], [], [], [], [], [], []],
    fillColumns: [2, 3, 4, 5, 6, 7],
    autoSafe: false,
    mode: 'manual',
  });
}

test('controller mounts a fresh save, sets the header title and starts the timer', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountFreecell(env);
    assert.deepEqual(view.titles, ['空当接龙']);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, false);
    assert.equal(isValidFreecellState(view.getStored()), true);
    assert.equal(view.instance.__test.isTimerArmed(), true);
    assert.equal(view.scheduled.size, 1);
    assert.match(view.instance.__test.getHtml(), /#牌局号/);
    assert.match(view.instance.__test.getHtml(), /spa-fc-cascades/);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller mode segment switches by data-mode and still toggles without it', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountFreecell(env, manualStackState());
    assert.equal(view.instance.__test.getState().mode, 'manual');
    view.click('mode', { mode: 'smart' });
    assert.equal(view.instance.__test.getState().mode, 'smart');
    view.click('mode', { mode: 'smart' });
    assert.equal(view.instance.__test.getState().mode, 'smart', 'tapping the active half is a no-op');
    view.click('mode', { mode: 'manual' });
    assert.equal(view.instance.__test.getState().mode, 'manual');
    view.instance.__test.click('mode');
    assert.equal(view.instance.__test.getState().mode, 'smart', 'legacy toggle call stays compatible');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller smart tap moves a card and manual mode selects then taps a destination', () => {
  const env = createFakeDomEnv();
  try {
    const smart = mountFreecell(env, manualStackState());
    smart.instance.__test.toggleMode();
    let state = smart.instance.__test.getState();
    assert.equal(state.mode, 'smart');
    smart.tap({ zone: 'cascade', index: 0, cardPos: 0 });
    state = smart.instance.__test.getState();
    assert.equal(state.moves, 1);
    assert.deepEqual(state.cascades[1], [card(0, 7), card(1, 6)]);
    assert.ok(smart.sounds.includes('fc_move'));
    smart.instance.unmount();

    const manual = mountFreecell(env, manualStackState());
    manual.tap({ zone: 'cascade', index: 0, cardPos: 0 });
    assert.deepEqual(manual.instance.__test.getSelection(), {
      zone: 'cascade',
      index: 0,
      cardPos: 0,
      count: 1,
    });
    const selectedHtml = manual.instance.__test.getHtml();
    assert.equal((selectedHtml.match(/is-selected/g) || []).length, 1);
    assert.doesNotMatch(selectedHtml, /spa-fc-cascade[^"]*is-selected|spa-fc-selection-hint|spa-fc-hint-slot/);
    manual.tap({ zone: 'cascade', index: 1 });
    state = manual.instance.__test.getState();
    assert.equal(state.moves, 1);
    assert.deepEqual(state.cascades[1], [card(0, 7), card(1, 6)]);
    assert.equal(manual.instance.__test.getSelection(), null);
    manual.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller detects a double tap on the selected card and runs SMART_TAP', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountFreecell(env, manualStackState());
    view.tap({ zone: 'cascade', index: 0, cardPos: 0 });
    assert.ok(view.instance.__test.getSelection());
    view.tap({ zone: 'cascade', index: 0, cardPos: 0 });
    const state = view.instance.__test.getState();
    assert.equal(state.moves, 1);
    assert.deepEqual(state.cascades[1], [card(0, 7), card(1, 6)]);
    assert.equal(view.instance.__test.getSelection(), null);
    assert.ok(DOUBLE_TAP_MS > 200 && DOUBLE_TAP_MS < 600);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller auto-complete banner finishes the game and undo works before victory', () => {
  const env = createFakeDomEnv();
  try {
    const undoView = mountFreecell(env, { ...manualStackState(), mode: 'smart' });
    undoView.tap({ zone: 'cascade', index: 0, cardPos: 0 });
    undoView.instance.__test.undo();
    assert.equal(undoView.instance.__test.getState().moves, 0);
    assert.ok(undoView.sounds.includes('fc_undo'));
    undoView.instance.unmount();

    const trivial = makeState({
      foundations: [12, 12, 12, 12],
      cascades: [[card(0, 13)], [card(1, 13)], [card(2, 13)], [card(3, 13)], [], [], [], []],
      wins: 2,
    });
    const view = mountFreecell(env, trivial);
    assert.match(view.instance.__test.getHtml(), /一键自动收牌/);
    view.click('auto');
    const state = view.instance.__test.getState();
    assert.equal(state.status, 'won');
    assert.equal(state.wins, 3);
    assert.match(view.instance.__test.getHtml(), /清空牌桌/);
    assert.ok(view.sounds.includes('fc_win'));
    assert.match(view.root.innerHTML, /data-role="victory" role="dialog"/);
    assert.match(view.root.innerHTML, /查看牌桌/);
    view.click('view-board');
    assert.doesNotMatch(view.root.innerHTML, /spa-result/);
    assert.deepEqual(view.instance.__test.getState(), state);
    assert.deepEqual(view.toasts, []);
    view.click('replay');
    assert.equal(view.instance.__test.getState().dealSeed, trivial.dealSeed);
    assert.equal(view.instance.__test.getState().status, 'playing');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller replay and new game require a second tap during active play', () => {
  const env = createFakeDomEnv();
  try {
    const state = makeState({
      seed: 333,
      moves: 2,
      elapsedMs: 4000,
      mode: 'smart',
      autoSafe: false,
      cascades: [[card(1, 6)], [card(0, 7)], [], [], [], [], [], []],
      fillColumns: [2, 3, 4, 5, 6, 7],
    });
    const view = mountFreecell(env, state);
    view.click('replay');
    assert.equal(view.instance.__test.isResetArmed(), true);
    assert.equal(view.instance.__test.getState().moves, 2);
    assert.match(view.instance.__test.getHtml(), /再点确认/);
    view.click('replay');
    assert.equal(view.instance.__test.isResetArmed(), false);
    const replayed = view.instance.__test.getState();
    assert.deepEqual(replayed.cascades, dealCascades(333));
    assert.equal(replayed.moves, 0);
    assert.equal(replayed.elapsedMs, 0);
    view.instance.unmount();

    const newView = mountFreecell(env, state);
    newView.click('new');
    assert.equal(newView.instance.__test.isNewArmed(), true);
    newView.click('new');
    const next = newView.instance.__test.getState();
    assert.equal(newView.instance.__test.isNewArmed(), false);
    assert.equal(next.moves, 0);
    assert.equal(next.gamesPlayed, 1);
    assert.ok(TWO_TAP_CONFIRM_MS >= 2000);
    newView.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller keyboard supports undo Z/U/Ctrl+Z, M, A and 2-tap R with guards', () => {
  const env = createFakeDomEnv();
  try {
    const state = manualStackState();
    state.mode = 'smart';
    const view = mountFreecell(env, state);
    view.key('m');
    assert.equal(view.instance.__test.getState().mode, 'manual');
    view.key('m');
    assert.equal(view.instance.__test.getState().mode, 'smart');

    view.tap({ zone: 'cascade', index: 0, cardPos: 0 });
    assert.equal(view.instance.__test.getState().moves, 1);
    view.key('z');
    assert.equal(view.instance.__test.getState().moves, 0);
    view.tap({ zone: 'cascade', index: 0, cardPos: 0 });
    view.key('u');
    assert.equal(view.instance.__test.getState().moves, 0);
    view.tap({ zone: 'cascade', index: 0, cardPos: 0 });
    view.key('z', { ctrlKey: true });
    assert.equal(view.instance.__test.getState().moves, 0);

    const modeBeforeEditable = view.instance.__test.getState().mode;
    view.key('m', { target: { tagName: 'INPUT' } });
    view.key('m', { target: { tagName: 'DIV', isContentEditable: true } });
    assert.equal(view.instance.__test.getState().mode, modeBeforeEditable);

    view.tap({ zone: 'cascade', index: 0, cardPos: 0 });
    assert.equal(view.instance.__test.getState().moves, 1);
    view.key('r');
    assert.equal(view.instance.__test.isNewArmed(), true);
    view.key('r');
    assert.equal(view.instance.__test.getState().moves, 0);

    const autoView = mountFreecell(
      env,
      makeState({
        foundations: [12, 12, 12, 12],
        cascades: [[card(0, 13)], [card(1, 13)], [card(2, 13)], [card(3, 13)], [], [], [], []],
      }),
    );
    autoView.key('a');
    assert.equal(autoView.instance.__test.getState().status, 'won');
    autoView.instance.unmount();
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller timer pauses/resumes cleanly and keyboard is blocked while paused or drawer-open', () => {
  const env = createFakeDomEnv();
  const realNow = Date.now;
  let now = 3_000_000;
  Date.now = () => now;
  try {
    const view = mountFreecell(env, manualStackState());
    assert.equal(view.scheduled.size, 1);
    now += 1000;
    assert.equal(view.runTimer(), true);
    assert.equal(view.instance.__test.getState().elapsedMs, 1000);
    assert.equal(view.scheduled.size, 1, 'timer rearms');

    view.instance.pause();
    assert.equal(view.instance.__test.isTimerArmed(), false);
    assert.equal(view.scheduled.size, 0);
    const modeBefore = view.instance.__test.getState().mode;
    view.key('m');
    assert.equal(view.instance.__test.getState().mode, modeBefore);

    view.instance.resume();
    assert.equal(view.instance.__test.isTimerArmed(), true);
    assert.equal(view.scheduled.size, 1);
    view.key('m');
    assert.notEqual(view.instance.__test.getState().mode, modeBefore);
    view.instance.unmount();
  } finally {
    Date.now = realNow;
    env.restore();
  }

  const drawerEnv = createFakeDomEnv({ drawerOpen: true });
  let drawerView = null;
  try {
    drawerView = mountFreecell(drawerEnv, manualStackState());
    drawerView.key('m');
    assert.equal(drawerView.instance.__test.getState().mode, 'manual');
  } finally {
    drawerView?.instance?.unmount();
    drawerEnv.restore();
  }
});

test('controller ELAPSED_TICK keeps the deal modal DOM and one timer alive while throttling persistence', () => {
  const env = createFakeDomEnv();
  const realNow = Date.now;
  let now = 4_000_000;
  Date.now = () => now;
  try {
    const view = mountFreecell(env, manualStackState());
    const firstTimerId = [...view.scheduled.keys()][0];
    assert.ok(firstTimerId);

    now += 1500;
    view.instance.__test.dispatch({ type: 'SET_AUTO_SAFE', autoSafe: true });
    assert.deepEqual([...view.scheduled.keys()], [firstTimerId], 'move leaves the active clock untouched');

    view.click('deal-modal');
    const htmlBeforeTick = view.instance.__test.getHtml();
    assert.match(htmlBeforeTick, /spa-fc-modal-backdrop/);
    assert.match(htmlBeforeTick, /data-role="deal-input"/);
    const clockEl = view.root.querySelector('[data-role="elapsed"]');
    const writesBeforeTick = view.writes.length;
    now += 500;
    assert.equal(view.runTimer(), true);
    assert.equal(view.instance.__test.getState().elapsedMs, 2000, 'wall-clock delta includes time spent in the move');
    assert.equal(view.instance.__test.getHtml(), htmlBeforeTick, 'timer tick must not re-render the deal modal');
    assert.equal(clockEl.textContent, '00:02');
    assert.equal(view.writes.length, writesBeforeTick, 'timer persistence is throttled');

    for (let i = 0; i < 4; i += 1) {
      now += 1000;
      assert.equal(view.runTimer(), true);
      assert.equal(view.instance.__test.getHtml(), htmlBeforeTick, 'no full render on later ticks');
      assert.equal(view.writes.length, writesBeforeTick);
    }
    now += 1000;
    assert.equal(view.runTimer(), true);
    assert.equal(view.writes.length, writesBeforeTick + 1, 'persist once after >= 5000ms');
    assert.equal(clockEl.textContent, '00:07');
    assert.equal(view.scheduled.size, 1);
    view.instance.unmount();
  } finally {
    Date.now = realNow;
    env.restore();
  }
});

test('controller switches selection in one tap on another movable card and clears on invalid target or blank tap', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountFreecell(env, manualStackState());
    view.tap({ zone: 'cascade', index: 0, cardPos: 0 });
    assert.deepEqual(view.instance.__test.getSelection(), {
      zone: 'cascade',
      index: 0,
      cardPos: 0,
      count: 1,
    });
    const toastsBefore = view.toasts.length;

    // 1) Tapping an illegal non-movable target (empty foundation) clears selection immediately
    view.tap({ zone: 'foundation', index: 0 });
    assert.equal(view.instance.__test.getState().moves, 0);
    assert.equal(view.instance.__test.getSelection(), null, 'illegal non-movable target cancels selection cleanly');
    assert.equal(view.toasts.length, toastsBefore, 'cancelling selection is silent');

    // 2) Tapping another movable card that cannot accept the drop switches selection in one tap
    view.tap({ zone: 'cascade', index: 1, cardPos: 0 });
    assert.equal(view.instance.__test.getSelection().index, 1);
    view.tap({ zone: 'cascade', index: 0, cardPos: 0 });
    assert.equal(view.instance.__test.getState().moves, 0, 'red 7 cannot stack on black 6');
    assert.deepEqual(view.instance.__test.getSelection(), {
      zone: 'cascade',
      index: 0,
      cardPos: 0,
      count: 1,
    }, 'switches straight to the newly tapped movable card without needing to deselect first');

    // 3) Tapping blank table area clears selection immediately
    view.root.dispatch('click', { target: view.root });
    assert.equal(view.instance.__test.getSelection(), null, 'blank table tap clears selection');

    // 4) Valid move still succeeds cleanly and clears selection
    view.tap({ zone: 'cascade', index: 0, cardPos: 0 });
    view.tap({ zone: 'cascade', index: 1 });
    assert.equal(view.instance.__test.getState().moves, 1);
    assert.equal(view.instance.__test.getSelection(), null, 'successful move clears selection');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller smart taps on foundations and empty slots stay silent', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountFreecell(
      env,
      makeState({
        cascades: [[card(1, 6)], [card(0, 7)], [], [], [], [], [], []],
        fillColumns: [2, 3, 4, 5, 6],
        mode: 'smart',
      }),
    );
    const soundsBefore = view.sounds.length;
    const toastsBefore = view.toasts.length;
    view.tap({ zone: 'foundation', index: 0 });
    view.tap({ zone: 'freecell', index: 0 });
    view.tap({ zone: 'cascade', index: 7 });
    assert.equal(view.instance.__test.getState().moves, 0);
    assert.equal(view.sounds.length, soundsBefore, 'no invalid buzz');
    assert.equal(view.toasts.length, toastsBefore, 'no error toast');
    assert.equal(view.instance.__test.getSelection(), null);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller deal modal opens, jumps deterministically, and closes via Escape/cancel/backdrop', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountFreecell(env);
    const before = view.instance.__test.getState();
    const beforeNumber = formatDealNumber(before.dealSeed);

    view.click('deal-modal');
    let html = view.instance.__test.getHtml();
    assert.ok(html.includes('class="spa-fc-modal-backdrop"'));
    assert.ok(html.includes('指定牌局 / 跳局'));
    assert.ok(html.includes(`当前：<strong data-role="current-deal">${beforeNumber}</strong>`));
    assert.ok(html.includes('data-role="deal-form"'));
    assert.ok(html.includes('data-role="deal-input"'));
    assert.ok(html.includes('data-act="deal-copy"'));
    assert.ok(html.includes('data-act="deal-cancel"'));
    assert.ok(html.includes('type="submit"'));
    assert.ok(html.includes('支持 0 ~ 1Z141Z3'));

    view.root.dispatch('input', {
      target: { dataset: { role: 'deal-input' }, value: '#0DBYLZW' },
    });
    let prevented = false;
    view.root.dispatch('submit', {
      target: {
        dataset: { role: 'deal-form' },
        querySelector: () => ({ value: '#0DBYLZW' }),
      },
      preventDefault() { prevented = true; },
    });
    assert.equal(prevented, true);

    const expectedSeed = parseDealNumber('#0DBYLZW');
    const state = view.instance.__test.getState();
    assert.equal(state.dealSeed, expectedSeed);
    assert.equal(state.moves, 0);
    assert.equal(view.getStored().dealSeed, expectedSeed);
    assert.equal(view.toasts.at(-1).msg, '已跳至牌局 #0DBYLZW');
    assert.equal(view.instance.__test.getHtml().includes('spa-fc-modal-backdrop'), false);

    const expectedDeal = createInitialFreecellState({ seed: expectedSeed });
    assert.deepEqual(state.cascades, expectedDeal.cascades);
    assert.deepEqual(state.freecells, expectedDeal.freecells);
    assert.deepEqual(state.foundations, expectedDeal.foundations);

    view.click('deal-modal');
    assert.ok(view.instance.__test.getHtml().includes('spa-fc-modal-backdrop'));
    const escapeSpies = { prevented: 0, stopped: 0, immediate: 0 };
    env.document.dispatch('keydown', {
      key: 'Escape',
      target: { tagName: 'DIV' },
      preventDefault() { escapeSpies.prevented += 1; },
      stopPropagation() { escapeSpies.stopped += 1; },
      stopImmediatePropagation() { escapeSpies.immediate += 1; },
    });
    assert.deepEqual(escapeSpies, { prevented: 1, stopped: 1, immediate: 1 });
    assert.equal(view.instance.__test.getHtml().includes('spa-fc-modal-backdrop'), false);
    assert.equal(view.instance.__test.getState().dealSeed, expectedSeed, 'Escape must not start a game');

    view.click('deal-modal');
    view.click('deal-cancel');
    assert.equal(view.instance.__test.getHtml().includes('spa-fc-modal-backdrop'), false);

    view.click('deal-modal');
    view.root.dispatch('click', { target: { dataset: { role: 'deal-backdrop' } } });
    assert.equal(view.instance.__test.getHtml().includes('spa-fc-modal-backdrop'), false);

    view.click('deal-modal');
    view.root.dispatch('input', {
      target: { dataset: { role: 'deal-input' }, value: 'ZZZZZZZ' },
    });
    view.root.dispatch('submit', {
      target: {
        dataset: { role: 'deal-form' },
        querySelector: () => ({ value: 'ZZZZZZZ' }),
      },
      preventDefault() {},
    });
    assert.equal(view.instance.__test.getState().dealSeed, expectedSeed, 'invalid input keeps the deal');
    html = view.instance.__test.getHtml();
    assert.ok(html.includes('data-role="deal-error"'));
    assert.ok(html.includes('牌局号无效'));
    assert.equal(view.toasts.at(-1).msg, '已跳至牌局 #0DBYLZW', 'inline deal error needs no duplicate toast');

    view.click('deal-cancel');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller corrupt-save recovery backs up, warns and writes a fresh valid game immediately', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountFreecell(env, { v: 99, cascades: 'broken' });
    assert.deepEqual(view.backups, ['freecell:invalid_save']);
    assert.equal(view.toasts.length, 1);
    assert.equal(view.toasts[0].kind, 'warning');
    assert.match(view.toasts[0].msg, /损坏/);
    assert.match(view.toasts[0].msg, /备份/);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, true);
    assert.equal(isValidFreecellState(view.getStored()), true);
    assert.equal(view.instance.__test.getState().status, 'playing');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller persists on commands/pause/flush/unmount and cleans every listener + timer', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountFreecell(env, manualStackState());
    assert.ok(view.root.listenerCount() > 0);
    assert.equal(env.document.listenerCount('keydown'), 1);
    assert.equal(view.writes.length, 0, 'valid save is not rewritten on mount');

    view.instance.__test.dispatch({ type: 'SET_AUTO_SAFE', autoSafe: true });
    assert.equal(view.writes.at(-1).immediate, false);
    view.instance.flush();
    assert.equal(view.writes.at(-1).immediate, true);
    view.instance.pause();
    assert.equal(view.writes.at(-1).immediate, true);
    assert.equal(view.scheduled.size, 0);
    assert.equal(env.container.children.length, 1);

    const writesBeforeSkip = view.writes.length;
    view.instance.unmount({ skipPersist: true });
    assert.equal(view.writes.length, writesBeforeSkip);
    assert.equal(env.container.children.length, 0);
    assert.equal(view.root.listenerCount(), 0);
    assert.equal(env.document.listenerCount('keydown'), 0);
    assert.equal(view.scheduled.size, 0);

    const stateAfter = view.getStored();
    view.key('m');
    assert.equal(view.getStored().mode, stateAfter.mode);
  } finally {
    env.restore();
  }
});

test('deal modal open/close and unmount toggle .spa-shell-modal-open on parent shell', () => {
  const env = createFakeDomEnv();
  const shellEl = env.document.createElement('div');
  shellEl.className = 'spa-shell';
  shellEl.dataset.game = 'freecell';
  shellEl.appendChild(env.container);

  try {
    const view = mountFreecell(env, manualStackState());
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), false);
    view.click('deal-modal');
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), true);
    view.click('deal-cancel');
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), false);
    view.click('deal-modal');
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), true);
    view.instance.unmount();
    assert.equal(shellEl.classList.contains('spa-shell-modal-open'), false);
  } finally {
    env.restore();
  }
});
test('FreeCell deadlock checks every exposed card and allows undo, replay and a new deal', () => {
  // All four 5s and 9s cover the columns. Moving the last king to a
  // free cell leaves neither consecutive ranks nor a foundation move.
  const ranks = (rank) => [0, 1, 2, 3].map((suit) => card(suit, rank));
  const tops = [...ranks(5), ...ranks(9)];
  const kings = ranks(13);
  const initial = makeState({ freecells: kings.slice(0, 3).concat(null) });
  const cards = initial.cascades.flat().filter((c) => !tops.includes(c) && c !== kings[3]);
  initial.cascades = tops.map((top, i) => [...cards.slice(5 * i, 5 * i + 5), top]);
  initial.cascades[0].push(kings[3]);
  assert.ok(isValidFreecellState(initial));
  assert.equal(isFreecellStuck(initial), false);
  const env = createFakeDomEnv();
  try {
    const view = mountFreecell(env, initial);
    view.tap({ zone: 'cascade', index: 0, cardPos: 6 });
    const stuck = view.getStored();
    assert.equal(isFreecellStuck(stuck), true);
    assert.match(view.root.innerHTML, /data-role="stuck" role="dialog"/);
    assert.match(view.root.innerHTML, /撤回一步/);
    assert.match(view.root.innerHTML, /重玩本局/);
    assert.match(view.root.innerHTML, /新开一局/);
    assert.equal(view.scheduled.size, 0);
    // A single playable ace in the last free cell prevents a false positive.
    const live = clone(stuck);
    [live.freecells[3], live.cascades[0][0]] = [live.cascades[0][0], live.freecells[3]];
    assert.equal(cardRank(live.freecells[3]), 1);
    assert.equal(isFreecellStuck(live), false);
    view.click('undo');
    assert.deepEqual(view.getStored().cascades, initial.cascades);
    assert.doesNotMatch(view.root.innerHTML, /spa-result/);
    assert.equal(view.scheduled.size, 1);
    assert.deepEqual(view.toasts, []);
    view.instance.unmount();
    for (const act of ['replay', 'overlay-new']) {
      const restored = mountFreecell(env, stuck);
      restored.click(act);
      assert.equal(restored.getStored().moves, 0);
      assert.equal(restored.getStored().dealSeed === stuck.dealSeed, act === 'replay');
      assert.doesNotMatch(restored.root.innerHTML, /spa-result/);
      restored.instance.unmount();
    }
  } finally {
    env.restore();
  }
});

test('FreeCell dealbreaker WASM solver hint returns real legal winning step and 4-lesson tutorial works', async () => {
  const { validateFreecellDestination } = await import('../games/freecell/engine.js');
  const { requestFreecellHintAsync, findFreecellHintSync, releaseFreecellSolver } = await import(
    '../games/freecell/solver.js'
  );
  const state = createInitialFreecellState({ seed: 42 });
  const hint = await requestFreecellHintAsync(state);
  assert.ok(hint, 'solver must return a hint on a fresh solvable deal');
  assert.equal(hint.kind, 'move');
  assert.equal(hint.solved, true, 'dealbreaker WASM must solve deal 42 cleanly');
  assert.ok(hint.remainingSteps > 0);
  const src = getMovableTail(state, hint.from);
  assert.ok(src, 'hint source must be a valid movable tail');
  assert.equal(validateFreecellDestination(state, src, hint.to).ok, true, 'hint destination must be legal');

  // Verify the UI highlights source and target and renders the 4-lesson tutorial cleanly
  const htmlHint = renderMarkup(state, { hint });
  assert.match(htmlHint, /is-hint-source/);
  assert.match(htmlHint, /is-hint-target/);

  const env = createFakeDomEnv();
  try {
    const view = mountFreecell(env, state);
    assert.match(view.root.innerHTML, /data-act="hint"/);
    assert.match(view.root.innerHTML, /data-act="tutorial"/);
    view.click('tutorial');
    assert.match(view.root.innerHTML, /空当接龙 · 新手教程/);
    assert.match(view.root.innerHTML, /左上暂存、右上收齐就赢/);
    view.click('tut-next');
    assert.match(view.root.innerHTML, /红黑相间、点数小 1 才能叠/);
    view.click('tut-next');
    assert.match(view.root.innerHTML, /空位越多，一次搬的顺子越长/);
    view.click('tut-next');
    assert.match(view.root.innerHTML, /保住空位/);
    view.click('tut-close');
    assert.doesNotMatch(view.root.innerHTML, /空当接龙 · 新手教程/);

    // Sync heuristic fallback also yields a legal move
    const syncHint = findFreecellHintSync(state);
    assert.ok(syncHint && syncHint.kind === 'move');
    view.instance.unmount();
  } finally {
    releaseFreecellSolver();
    env.restore();
  }
});
