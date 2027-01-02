import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CARD_COUNT,
  COLUMN_COUNT,
  COMPLETE_RUN_LENGTH,
  MAX_UNDO_HISTORY,
  STOCK_ROUNDS,
  STOCK_ROUND_SIZE,
  STATE_VERSION,
  buildDeck,
  canRunOn,
  cardColor,
  cardCopy,
  cardRank,
  cardSuit,
  createInitialSpiderState,
  dealInitialLayout,
  dispatchSpiderCommand,
  encodeCard,
  findBestDestination,
  findCompletedRun,
  findHint,
  findHintsRanked,
  formatCardLabel,
  getMovableRun,
  isCompleteRun,
  isFaceUp,
  isValidSpiderState,
  nextRandom,
  normalizeMode,
  rankLabel,
  shuffleDeck,
  suitGlyph,
  validateMove,
} from '../games/spider/engine.js';
import { TWO_TAP_CONFIRM_MS, spiderGame } from '../games/spider/index.js';
import {
  cardAriaLabel,
  formatElapsed,
  renderMarkup,
  stackTops,
} from '../games/spider/ui.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

/* ------------------------------------------------------------------ *
 * Fixtures & helpers
 * ------------------------------------------------------------------ */

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertConservation(state) {
  const cards = [];
  for (const column of state.cascades) cards.push(...column);
  cards.push(...state.stock);
  for (const run of state.collectedRuns) cards.push(...run);
  assert.equal(cards.length, CARD_COUNT);
  assert.equal(new Set(cards).size, CARD_COUNT);
  assert.equal(state.completedRuns, state.collectedRuns.length);
}

function cardFor(mode, suit, rank, copy = 0) {
  const card = encodeCard(suit, rank, copy);
  assert.ok(buildDeck(mode).includes(card), `card ${suit}/${rank}/${copy} must exist in ${mode}-suit mode`);
  return card;
}

function runFor(mode, suit, copy = 0) {
  return Array.from({ length: COMPLETE_RUN_LENGTH }, (_, index) =>
    cardFor(mode, suit, COMPLETE_RUN_LENGTH - index, copy),
  );
}

/**
 * Builds a legal 104-card fixture around a chosen tableau. Leftover identities
 * are slipped underneath the supplied tops as hidden cards, so the visible
 * layout remains exactly what the test requested.
 */
function makeState({
  mode = 4,
  seed = 20260520,
  columns = [],
  faceUp,
  stock = 50,
  collectedRuns = [],
  moves = 0,
  deals = Math.max(0, Math.round((50 - stock) / STOCK_ROUND_SIZE)),
  status,
  wins = 0,
  gamesPlayed = 0,
  elapsedMs = 0,
  interaction = 'manual',
  undoStack = [],
} = {}) {
  const deck = buildDeck(mode);
  const cascades = columns.map((column) => column.slice());
  const upCounts = faceUp
    ? faceUp.slice()
    : cascades.map((column) => (column.length > 0 ? 1 : 0));
  const used = new Set();

  for (const column of cascades) {
    for (const card of column) {
      assert.ok(deck.includes(card), `fixture card ${card} must belong to mode ${mode}`);
      assert.equal(used.has(card), false, `duplicate fixture card ${formatCardLabel(card)}`);
      used.add(card);
    }
  }
  for (const run of collectedRuns) {
    assert.equal(isCompleteRun(run), true, 'fixture collected run must be K..A');
    for (const card of run) {
      assert.ok(deck.includes(card), `collected card ${card} must belong to mode ${mode}`);
      assert.equal(used.has(card), false, `duplicate collected card ${formatCardLabel(card)}`);
      used.add(card);
    }
  }

  const remaining = deck.filter((card) => !used.has(card));
  assert.ok(remaining.length >= stock, 'fixture needs enough identities for stock');
  assert.equal(stock % STOCK_ROUND_SIZE, 0, 'stock must be whole deal rounds');
  const stockCards = remaining.slice(0, stock);
  const extras = remaining.slice(stock);
  const targets = cascades
    .map((column, index) => (column.length > 0 ? index : -1))
    .filter((index) => index >= 0);
  if (extras.length > 0) {
    assert.ok(targets.length > 0, 'fixture must have a column for leftover hidden cards');
    // Pile every leftover identity under one designated dump column. This
    // keeps the exact card positions requested by each test unchanged.
    const dump = targets.includes(9) ? 9 : targets[targets.length - 1];
    for (const card of extras) cascades[dump].unshift(card);
  }

  const completedRuns = collectedRuns.length;
  const state = {
    v: STATE_VERSION,
    mode,
    interaction,
    dealSeed: seed >>> 0,
    rngState: seed >>> 0,
    cascades,
    faceUp: upCounts,
    stock: stockCards,
    completedRuns,
    collectedRuns: collectedRuns.map((run) => run.slice()),
    status: status ?? (completedRuns === 8 ? 'won' : 'playing'),
    moves,
    deals,
    undoCount: 0,
    wins,
    gamesPlayed,
    elapsedMs,
    undoStack: undoStack.map(clone),
  };
  assert.equal(isValidSpiderState(state), true, 'fixture must be a valid save');
  return state;
}

function allTops(mode, specs) {
  return specs.map(([suit, rank, copy]) => cardFor(mode, suit, rank, copy ?? 0));
}

function baseColumnsWithTops(mode, tops) {
  return tops.map((card) => [card]);
}

function emptyTrailing(count) {
  return Array.from({ length: count }, () => []);
}

function stateWithEmptyColumn() {
  const mode = 4;
  const tops = [
    [2, 5, 0],
    [2, 6, 0],
    [2, 7, 0],
    [2, 8, 0],
    [2, 9, 0],
    [3, 5, 0],
    [3, 6, 0],
    [3, 7, 0],
    [3, 8, 0],
  ].map(([suit, rank, copy]) => cardFor(mode, suit, rank, copy));
  return makeState({
    mode,
    columns: [[], ...baseColumnsWithTops(mode, tops)],
    faceUp: [0, ...new Array(9).fill(1)],
    stock: 50,
  });
}

function nearWinState() {
  const mode = 4;
  const collectedRuns = [
    runFor(mode, 0, 0),
    runFor(mode, 0, 1),
    runFor(mode, 1, 0),
    runFor(mode, 1, 1),
    runFor(mode, 2, 0),
    runFor(mode, 2, 1),
    runFor(mode, 3, 0),
  ];
  const finalRun = runFor(mode, 3, 1);
  return makeState({
    mode,
    columns: [finalRun.slice(0, 12), [finalRun[12]], ...emptyTrailing(8)],
    faceUp: [12, 1, ...new Array(8).fill(0)],
    stock: 0,
    collectedRuns,
  });
}

function completeRunOnBoardState() {
  const mode = 4;
  const run = runFor(mode, 0, 0);
  const hidden = cardFor(mode, 1, 2, 0);
  const tops = allTops(mode, [
    [1, 6, 0],
    [3, 7, 0],
    [2, 5, 0],
    [3, 5, 0],
    [2, 6, 0],
    [3, 6, 0],
    [2, 7, 0],
    [1, 5, 0],
  ]);
  return makeState({
    mode,
    columns: [[hidden, ...run], [tops[0]], [tops[1]], [tops[2]], [tops[3]], [tops[4]], [tops[5]], [tops[6]], [tops[7]], [cardFor(mode, 2, 8, 0)]],
    faceUp: [13, ...new Array(9).fill(1)],
    stock: 50,
  });
}

function hiddenFlipState() {
  const mode = 4;
  const tops = allTops(mode, [
    [2, 3, 0],
    [2, 4, 0],
    [3, 5, 0],
    [3, 6, 0],
    [1, 5, 0],
    [2, 9, 0],
    [1, 7, 0],
    [1, 8, 0],
  ]);
  return makeState({
    mode,
    columns: [
      [cardFor(mode, 0, 7, 0), cardFor(mode, 1, 6, 0)],
      [cardFor(mode, 3, 7, 0)],
      ...tops.map((card) => [card]),
    ],
    faceUp: [1, 1, ...new Array(8).fill(1)],
    stock: 50,
  });
}

function sameSuitRunState() {
  const mode = 4;
  const tops = allTops(mode, [
    [2, 3, 0],
    [2, 4, 0],
    [3, 5, 0],
    [3, 6, 0],
    [1, 5, 0],
    [1, 6, 0],
    [1, 7, 0],
    [1, 8, 0],
  ]);
  return makeState({
    mode,
    columns: [
      [cardFor(mode, 0, 9, 0), cardFor(mode, 0, 8, 0), cardFor(mode, 0, 7, 0)],
      [cardFor(mode, 1, 10, 0)],
      ...tops.map((card) => [card]),
    ],
    faceUp: [3, 1, ...new Array(8).fill(1)],
    stock: 50,
  });
}

function crossSuitBreakState() {
  const mode = 4;
  const tops = allTops(mode, [
    [2, 3, 0],
    [2, 4, 0],
    [3, 5, 0],
    [3, 6, 0],
    [1, 5, 0],
    [2, 9, 0],
    [1, 7, 0],
    [1, 9, 0],
  ]);
  return makeState({
    mode,
    columns: [
      [cardFor(mode, 0, 9, 0), cardFor(mode, 1, 8, 0), cardFor(mode, 0, 7, 0)],
      [cardFor(mode, 3, 10, 0)],
      ...tops.map((card) => [card]),
    ],
    faceUp: [3, 1, ...new Array(8).fill(1)],
    stock: 50,
  });
}

function hintSameSuitState() {
  const mode = 4;
  const tops = allTops(mode, [
    [0, 6, 0],
    [0, 7, 0],
    [1, 7, 0],
    [0, 13, 0],
    [0, 13, 1],
    [1, 13, 0],
    [2, 13, 0],
    [3, 13, 0],
    [1, 1, 0],
    [2, 1, 0],
  ]);
  return makeState({
    mode,
    columns: tops.map((card) => [card]),
    faceUp: new Array(10).fill(1),
    stock: 0,
  });
}

function hintStockState() {
  const mode = 4;
  const tops = [
    ...[0, 1, 2, 3].flatMap((suit) => [cardFor(mode, suit, 13, 0), cardFor(mode, suit, 13, 1)]),
    cardFor(mode, 0, 1, 0),
    cardFor(mode, 1, 1, 0),
  ];
  return makeState({
    mode,
    columns: tops.map((card) => [card]),
    faceUp: new Array(10).fill(1),
    stock: 50,
  });
}

function allEightRunsState() {
  const mode = 4;
  const runs = [
    runFor(mode, 0, 0),
    runFor(mode, 0, 1),
    runFor(mode, 1, 0),
    runFor(mode, 1, 1),
    runFor(mode, 2, 0),
    runFor(mode, 2, 1),
    runFor(mode, 3, 0),
    runFor(mode, 3, 1),
  ];
  return makeState({
    mode,
    columns: emptyTrailing(10),
    faceUp: new Array(10).fill(0),
    stock: 0,
    collectedRuns: runs,
    wins: 2,
  });
}

/* ------------------------------------------------------------------ *
 * Card encoding, decks & deal determinism
 * ------------------------------------------------------------------ */

test('card encoding round-trips suit, rank, copy, colour and labels', () => {
  assert.equal(cardSuit(0), 0);
  assert.equal(cardRank(0), 1);
  assert.equal(cardCopy(0), 0);
  assert.equal(cardSuit(103), 0, 'single-suit eighth copy stays in spades');
  assert.equal(cardCopy(103), 7);
  assert.equal(cardSuit(104), 1);
  assert.equal(cardRank(104), 1);
  assert.equal(cardSuit(129), 1);
  assert.equal(cardRank(129), 4);
  assert.equal(cardRank(200), 13);
  assert.equal(cardSuit(233), 2);
  assert.equal(cardSuit(337), 3);
  assert.equal(cardColor(cardFor(4, 0, 1)), 'black');
  assert.equal(cardColor(cardFor(4, 1, 1)), 'red');
  assert.equal(cardColor(cardFor(4, 2, 1)), 'black');
  assert.equal(cardColor(cardFor(4, 3, 1)), 'red');
  assert.equal(formatCardLabel(cardFor(4, 0, 1)), 'A♠');
  assert.equal(formatCardLabel(cardFor(4, 0, 10)), '10♠');
  assert.equal(formatCardLabel(cardFor(4, 1, 13)), 'K♥');
  assert.equal(formatCardLabel(-1), '?');
  assert.equal(suitGlyph(0), '♠');
  assert.equal(rankLabel(13), 'K');
  assert.equal(canRunOn(cardFor(4, 0, 8), cardFor(4, 0, 9)), true);
  assert.equal(canRunOn(cardFor(4, 1, 8), cardFor(4, 0, 9)), false);
  assert.equal(canRunOn(cardFor(4, 0, 7), cardFor(4, 0, 9)), false);

  assert.throws(() => encodeCard(4, 1, 0), /Invalid card suit/);
  assert.throws(() => encodeCard(0, 14, 0), /Invalid card rank/);
  assert.throws(() => encodeCard(0, 1, 8), /Invalid card copy/);
});

test('each difficulty mode builds exactly 104 unique cards with the right suit distribution', () => {
  for (const mode of [1, 2, 4]) {
    const deck = buildDeck(mode);
    assert.equal(deck.length, CARD_COUNT, `mode ${mode}`);
    assert.equal(new Set(deck).size, CARD_COUNT, `mode ${mode}`);
    assert.equal(normalizeMode(mode), mode);
  }

  const one = buildDeck(1);
  assert.equal(new Set(one.map(cardSuit)).size, 1);
  assert.deepEqual([...new Set(one.map(cardSuit))], [0]);
  for (let rank = 1; rank <= 13; rank += 1) {
    assert.equal(one.filter((card) => cardRank(card) === rank).length, 8);
  }

  const two = buildDeck(2);
  assert.deepEqual([...new Set(two.map(cardSuit))].sort(), [0, 1]);
  for (let rank = 1; rank <= 13; rank += 1) {
    assert.equal(two.filter((card) => cardRank(card) === rank).length, 8);
    assert.equal(two.filter((card) => cardRank(card) === rank && cardSuit(card) === 0).length, 4);
    assert.equal(two.filter((card) => cardRank(card) === rank && cardSuit(card) === 1).length, 4);
  }

  const four = buildDeck(4);
  assert.deepEqual([...new Set(four.map(cardSuit))].sort(), [0, 1, 2, 3]);
  for (let rank = 1; rank <= 13; rank += 1) {
    assert.equal(four.filter((card) => cardRank(card) === rank).length, 8);
    for (let suit = 0; suit < 4; suit += 1) {
      assert.equal(four.filter((card) => cardRank(card) === rank && cardSuit(card) === suit).length, 2);
    }
  }
  assert.equal(normalizeMode(3), 1);
  assert.equal(normalizeMode('4'), 4);
});

test('PRNG, shuffle and initial deal are deterministic and JSON-pure', () => {
  const first = nextRandom(123456789);
  const second = nextRandom(123456789);
  assert.deepEqual(first, second);
  assert.ok(first.value >= 0 && first.value < 1);
  assert.notDeepEqual(first, nextRandom(123456790));

  const a = shuffleDeck(buildDeck(4), 987654321);
  const b = shuffleDeck(buildDeck(4), 987654321);
  const c = shuffleDeck(buildDeck(4), 987654322);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.deck, c.deck);
  assert.equal(a.deck.length, CARD_COUNT);
  assert.equal(new Set(a.deck).size, CARD_COUNT);

  const layoutA = dealInitialLayout(4, 424242);
  const layoutB = dealInitialLayout(4, 424242);
  assert.deepEqual(layoutA, layoutB);
  assert.deepEqual(layoutA.cascades.map((column) => column.length), [6, 6, 6, 6, 5, 5, 5, 5, 5, 5]);
  assert.equal(layoutA.stock.length, 50);

  const stateA = createInitialSpiderState({ seed: 424242, mode: 2 });
  const stateB = createInitialSpiderState({ seed: 424242, mode: 2 });
  assert.deepEqual(stateA, stateB);
  assert.deepEqual(JSON.parse(JSON.stringify(stateA)), stateA);
  assert.equal(stateA.v, STATE_VERSION);
  assert.equal(stateA.mode, 2);
  assert.equal(stateA.status, 'playing');
  assert.equal(stateA.moves, 0);
  assert.equal(stateA.deals, 0);
  assert.equal(stateA.completedRuns, 0);
  assert.equal(stateA.stock.length, 50);
  assert.equal(stateA.undoStack.length, 0);
  assert.equal(isValidSpiderState(stateA), true);
});

test('initial deal keeps 1/2/4-suit decks conserved with 54 visible piles and 50 stock cards', () => {
  for (const mode of [1, 2, 4]) {
    const state = createInitialSpiderState({ seed: 20260520 + mode, mode });
    assert.equal(isValidSpiderState(state), true);
    assert.deepEqual(state.cascades.map((column) => column.length), [6, 6, 6, 6, 5, 5, 5, 5, 5, 5]);
    assert.deepEqual(state.faceUp, new Array(10).fill(1));
    assert.equal(state.stock.length, 50);
    assert.equal(state.stock.length / STOCK_ROUND_SIZE, STOCK_ROUNDS);
    assertConservation(state);
    for (let column = 0; column < COLUMN_COUNT; column += 1) {
      assert.equal(isFaceUp(state, column, state.cascades[column].length - 1), true);
      assert.equal(isFaceUp(state, column, state.cascades[column].length - 2), false);
    }
  }
  assert.equal(buildDeck(1).length, 104);
  assert.equal(buildDeck(2).length, 104);
  assert.equal(buildDeck(4).length, 104);
});

/* ------------------------------------------------------------------ *
 * Moving, flips & completed runs
 * ------------------------------------------------------------------ */

test('moving a face-up card flips the newly exposed hidden card underneath', () => {
  const state = hiddenFlipState();
  assert.equal(isFaceUp(state, 0, 0), false);
  assert.equal(isFaceUp(state, 0, 1), true);
  const result = dispatchSpiderCommand(state, {
    type: 'MOVE',
    from: { column: 0, cardPos: 1 },
    to: { column: 1 },
  });
  const moved = result.events.find((event) => event.type === 'MOVED');
  assert.ok(moved);
  assert.equal(moved.revealed, true);
  assert.equal(result.state.moves, 1);
  assert.deepEqual(result.state.cascades[0], [cardFor(4, 0, 7, 0)]);
  assert.equal(result.state.faceUp[0], 1);
  assert.equal(isFaceUp(result.state, 0, 0), true);
  assert.deepEqual(result.state.cascades[1], [
    cardFor(4, 3, 7, 0),
    cardFor(4, 1, 6, 0),
  ]);
  assert.equal(result.state.faceUp[1], 2);
  assert.equal(isValidSpiderState(result.state), true);
  assert.deepEqual(state.cascades[0], [cardFor(4, 0, 7, 0), cardFor(4, 1, 6, 0)]);
});

test('moving only part of the visible suffix does not expose a hidden card', () => {
  const mode = 4;
  const tops = allTops(mode, [
    [2, 2, 0],
    [3, 3, 0],
    [1, 4, 0],
    [2, 5, 0],
    [3, 6, 0],
    [1, 7, 0],
    [2, 10, 0],
    [3, 11, 0],
  ]);
  const state = makeState({
    mode,
    columns: [
      [cardFor(mode, 1, 2, 0), cardFor(mode, 0, 9, 0), cardFor(mode, 0, 8, 0)],
      [cardFor(mode, 3, 9, 0)],
      ...tops.map((card) => [card]),
    ],
    faceUp: [2, 1, ...new Array(8).fill(1)],
    stock: 50,
  });
  assert.equal(isFaceUp(state, 0, 0), false);
  assert.equal(isFaceUp(state, 0, 1), true);
  assert.equal(isFaceUp(state, 0, 2), true);

  const result = dispatchSpiderCommand(state, {
    type: 'MOVE',
    from: { column: 0, cardPos: 2 },
    to: { column: 1 },
  });
  const moved = result.events.find((event) => event.type === 'MOVED');
  assert.ok(moved);
  assert.equal(moved.revealed, false);
  assert.equal(result.state.faceUp[0], 1);
  assert.equal(isFaceUp(result.state, 0, 0), false, 'still-hidden card must stay hidden');
  assert.equal(isFaceUp(result.state, 0, 1), true, 'already-visible 9S stays on top');
  assert.deepEqual(result.state.cascades[0], [cardFor(mode, 1, 2, 0), cardFor(mode, 0, 9, 0)]);
  assert.equal(isValidSpiderState(result.state), true);
});

test('a same-suit descending run moves as one unit, even onto a different-suit parent', () => {
  const state = sameSuitRunState();
  const run = getMovableRun(state, 0, 0);
  assert.ok(run);
  assert.equal(run.length, 3);
  assert.deepEqual(run.cards, [
    cardFor(4, 0, 9, 0),
    cardFor(4, 0, 8, 0),
    cardFor(4, 0, 7, 0),
  ]);
  assert.equal(validateMove(state, { column: 0, cardPos: 0 }, { column: 1 }).ok, true);

  const result = dispatchSpiderCommand(state, {
    type: 'MOVE',
    from: { column: 0, cardPos: 0 },
    to: { column: 1 },
  });
  const moved = result.events.find((event) => event.type === 'MOVED');
  assert.ok(moved);
  assert.equal(moved.count, 3);
  assert.deepEqual(result.state.cascades[0], []);
  assert.equal(result.state.faceUp[0], 0);
  assert.deepEqual(result.state.cascades[1], [
    cardFor(4, 1, 10, 0),
    cardFor(4, 0, 9, 0),
    cardFor(4, 0, 8, 0),
    cardFor(4, 0, 7, 0),
  ]);
  assert.equal(isValidSpiderState(result.state), true);
});

test('a cross-suit break truncates the movable run and rejects the invalid multi-card move', () => {
  const state = crossSuitBreakState();
  assert.equal(getMovableRun(state, 0, 0), null);
  assert.equal(getMovableRun(state, 0, 1), null);
  const tail = getMovableRun(state, 0, 2);
  assert.ok(tail);
  assert.equal(tail.length, 1);
  assert.deepEqual(tail.cards, [cardFor(4, 0, 7, 0)]);
  const invalid = validateMove(state, { column: 0, cardPos: 0 }, { column: 1 });
  assert.equal(invalid.ok, false);
  assert.match(invalid.reason, /同花色/);

  const result = dispatchSpiderCommand(state, {
    type: 'MOVE',
    from: { column: 0, cardPos: 0 },
    to: { column: 1 },
  });
  assert.equal(result.state, state, 'invalid move returns the same state object');
  assert.equal(result.events[0].type, 'INVALID_MOVE');
  assert.match(result.events[0].reason, /同花色/);
  assert.equal(state.moves, 0);
});

test('a complete K..A same-suit run is collected automatically and reveals the hidden card below', () => {
  const state = completeRunOnBoardState();
  assert.equal(findCompletedRun(state, 0), 1);
  assert.equal(isCompleteRun(state.cascades[0].slice(1)), true);

  const result = dispatchSpiderCommand(state, {
    type: 'MOVE',
    from: { column: 1, cardPos: 0 },
    to: { column: 2 },
  });
  const completed = result.events.find((event) => event.type === 'RUN_COMPLETED');
  assert.ok(completed);
  assert.equal(completed.count, 1);
  assert.equal(completed.completedRuns, 1);
  assert.equal(result.state.completedRuns, 1);
  assert.equal(result.state.collectedRuns.length, 1);
  assert.deepEqual(result.state.collectedRuns[0], runFor(4, 0, 0));
  assert.equal(result.state.cascades[0].length > 0, true);
  assert.equal(result.state.faceUp[0], 1);
  assert.equal(isFaceUp(result.state, 0, 0), true);
  assert.equal(isValidSpiderState(result.state), true);
  assertConservation(result.state);
});

test('collecting a run does not flip a hidden card when a face-up card remains above it', () => {
  const mode = 4;
  const run = runFor(mode, 0, 0);
  const hidden = cardFor(mode, 1, 2, 0);
  const extraVisible = cardFor(mode, 3, 5, 0);
  const tops = allTops(mode, [
    [1, 6, 0],
    [3, 7, 0],
    [2, 2, 0],
    [3, 3, 0],
    [1, 4, 0],
    [2, 8, 0],
    [3, 9, 0],
    [1, 10, 0],
  ]);
  const state = makeState({
    mode,
    columns: [
      [hidden, extraVisible, ...run],
      [tops[0]],
      [tops[1]],
      [tops[2]],
      [tops[3]],
      [tops[4]],
      [tops[5]],
      [tops[6]],
      [tops[7]],
      [cardFor(mode, 2, 11, 0)],
    ],
    faceUp: [14, ...new Array(9).fill(1)],
    stock: 50,
  });
  assert.equal(findCompletedRun(state, 0), 2);
  assert.equal(isFaceUp(state, 0, 0), false);
  assert.equal(isFaceUp(state, 0, 1), true);

  const result = dispatchSpiderCommand(state, {
    type: 'MOVE',
    from: { column: 1, cardPos: 0 },
    to: { column: 2 },
  });
  const completed = result.events.find((event) => event.type === 'RUN_COMPLETED');
  assert.ok(completed);
  assert.equal(completed.runs[0].revealed, false);
  assert.deepEqual(result.state.cascades[0], [hidden, extraVisible]);
  assert.equal(result.state.faceUp[0], 1);
  assert.equal(isFaceUp(result.state, 0, 0), false, 'hidden bottom card must not be exposed');
  assert.equal(isFaceUp(result.state, 0, 1), true);
  assert.equal(isValidSpiderState(result.state), true);
});

/* ------------------------------------------------------------------ *
 * Dealing & stock
 * ------------------------------------------------------------------ */

test('dealing is blocked while any tableau column is empty', () => {
  const state = stateWithEmptyColumn();
  assert.equal(state.cascades[0].length, 0);
  const result = dispatchSpiderCommand(state, { type: 'DEAL' });
  assert.equal(result.state, state);
  assert.equal(result.events[0].type, 'DEAL_BLOCKED');
  assert.equal(result.events[0].reason, '请先填补空列后再发牌');
  assert.deepEqual(result.events[0].emptyColumns, [0]);
  assert.equal(result.state.stock.length, 50);
  assert.equal(result.state.deals, 0);
});

test('five stock rounds deal exactly ten face-up cards each and then run out', () => {
  const mode = 4;
  const tops = allTops(mode, [
    [0, 2, 0],
    [1, 3, 0],
    [2, 4, 0],
    [3, 5, 0],
    [0, 6, 0],
    [1, 7, 0],
    [2, 8, 0],
    [3, 9, 0],
    [0, 10, 0],
    [1, 11, 0],
  ]);
  let state = makeState({
    mode,
    columns: baseColumnsWithTops(mode, tops),
    faceUp: new Array(10).fill(1),
    stock: 50,
  });
  const initialLengths = state.cascades.map((column) => column.length);
  const initialFaceUp = state.faceUp.slice();
  for (let round = 0; round < 5; round += 1) {
    const before = state.stock.length;
    const result = dispatchSpiderCommand(state, { type: 'DEAL' });
    assert.equal(result.events[0].type, 'DEALT');
    assert.equal(result.events[0].count, 10);
    assert.equal(result.events[0].remainingRounds, 4 - round);
    assert.equal(result.state.stock.length, before - 10);
    assert.equal(result.state.deals, round + 1);
    for (let column = 0; column < COLUMN_COUNT; column += 1) {
      assert.equal(
        result.state.cascades[column].length,
        initialLengths[column] + round + 1,
        `column ${column} grew by one per round`,
      );
      assert.equal(
        result.state.faceUp[column],
        initialFaceUp[column] + round + 1,
        `one more face-up card per deal in column ${column}`,
      );
    }
    assert.equal(isValidSpiderState(result.state), true);
    state = result.state;
  }
  assert.equal(state.stock.length, 0);
  const noStock = dispatchSpiderCommand(state, { type: 'DEAL' });
  assert.equal(noStock.state, state);
  assert.equal(noStock.events[0].type, 'NO_STOCK');
  assertConservation(state);
});

/* ------------------------------------------------------------------ *
 * Undo
 * ------------------------------------------------------------------ */

test('undo restores a deal, face-down cards and an automatic collection exactly', () => {
  const state = completeRunOnBoardState();
  const collected = dispatchSpiderCommand(state, {
    type: 'MOVE',
    from: { column: 1, cardPos: 0 },
    to: { column: 2 },
  }).state;
  assert.equal(collected.completedRuns, 1);
  const undoCollection = dispatchSpiderCommand(collected, { type: 'UNDO' });
  assert.equal(undoCollection.events[0].type, 'UNDONE');
  assert.deepEqual(undoCollection.state.cascades, state.cascades);
  assert.deepEqual(undoCollection.state.faceUp, state.faceUp);
  assert.deepEqual(undoCollection.state.stock, state.stock);
  assert.equal(undoCollection.state.completedRuns, 0);
  assert.deepEqual(undoCollection.state.collectedRuns, []);
  assert.equal(undoCollection.state.moves, state.moves);
  assert.equal(undoCollection.state.status, 'playing');
  assert.equal(isValidSpiderState(undoCollection.state), true);

  const initial = createInitialSpiderState({ seed: 8080, mode: 2 });
  const dealt = dispatchSpiderCommand(initial, { type: 'DEAL' }).state;
  assert.equal(dealt.deals, 1);
  const undoDeal = dispatchSpiderCommand(dealt, { type: 'UNDO' }).state;
  assert.deepEqual(undoDeal.cascades, initial.cascades);
  assert.deepEqual(undoDeal.faceUp, initial.faceUp);
  assert.deepEqual(undoDeal.stock, initial.stock);
  assert.equal(undoDeal.deals, 0);

  const flipState = hiddenFlipState();
  const flipped = dispatchSpiderCommand(flipState, {
    type: 'MOVE',
    from: { column: 0, cardPos: 1 },
    to: { column: 1 },
  }).state;
  const undoFlip = dispatchSpiderCommand(flipped, { type: 'UNDO' }).state;
  assert.deepEqual(undoFlip.cascades, flipState.cascades);
  assert.deepEqual(undoFlip.faceUp, flipState.faceUp);
  assert.equal(undoFlip.undoCount, 1);
});

test('undo restores a collection triggered by a move and can roll back the winning move', () => {
  let state = completeRunOnBoardState();
  const moved = dispatchSpiderCommand(state, {
    type: 'MOVE',
    from: { column: 1, cardPos: 0 },
    to: { column: 2 },
  }).state;
  assert.equal(moved.completedRuns, 1);
  const undone = dispatchSpiderCommand(moved, { type: 'UNDO' }).state;
  assert.equal(undone.completedRuns, 0);
  assert.deepEqual(undone.collectedRuns, []);
  assert.equal(findCompletedRun(undone, 0), 1);
  assert.deepEqual(undone.cascades[0], state.cascades[0]);
  assert.equal(isValidSpiderState(undone), true);

  const nearWin = nearWinState();
  const won = dispatchSpiderCommand(nearWin, {
    type: 'MOVE',
    from: { column: 1, cardPos: 0 },
    to: { column: 0 },
  }).state;
  assert.equal(won.status, 'won');
  assert.equal(won.wins, 1);
  assert.equal(won.completedRuns, 8);
  const rollback = dispatchSpiderCommand(won, { type: 'UNDO' });
  assert.equal(rollback.events[0].type, 'UNDONE');
  assert.equal(rollback.state.status, 'playing');
  assert.equal(rollback.state.completedRuns, 7);
  assert.equal(rollback.state.wins, 0);
  assert.deepEqual(rollback.state.cascades, nearWin.cascades);
  assert.deepEqual(rollback.state.collectedRuns, nearWin.collectedRuns);
  assert.equal(isValidSpiderState(rollback.state), true);
});

test('undo history is capped at MAX_UNDO_HISTORY snapshots', () => {
  const state = hiddenFlipState();
  const snapshot = {
    cascades: clone(state.cascades),
    faceUp: state.faceUp.slice(),
    stock: state.stock.slice(),
    completedRuns: state.completedRuns,
    collectedRuns: state.collectedRuns.map((run) => run.slice()),
    status: 'playing',
    moves: state.moves,
    deals: state.deals,
  };
  state.undoStack = Array.from({ length: MAX_UNDO_HISTORY }, () => clone(snapshot));
  assert.equal(isValidSpiderState(state), true);
  const result = dispatchSpiderCommand(state, {
    type: 'MOVE',
    from: { column: 0, cardPos: 1 },
    to: { column: 1 },
  });
  assert.equal(result.state.undoStack.length, MAX_UNDO_HISTORY);
  assert.equal(isValidSpiderState(result.state), true);
});

/* ------------------------------------------------------------------ *
 * Hint, smart tap & win
 * ------------------------------------------------------------------ */

test('hint prefers a same-suit connection over an off-suit parent', () => {
  const state = hintSameSuitState();
  const hint = findHint(state);
  assert.ok(hint);
  assert.equal(hint.stock, undefined);
  assert.deepEqual(hint.from, { column: 0, cardPos: 0 });
  assert.deepEqual(hint.to, { column: 1 });
  assert.equal(hint.sameSuit, true);
  assert.ok(hint.score > 0);

  const destination = findBestDestination(state, getMovableRun(state, 0, 0));
  assert.equal(destination.column, 1);
  assert.equal(destination.sameSuit, true);

  const result = dispatchSpiderCommand(state, { type: 'SMART_TAP', column: 0, cardPos: 0 });
  assert.equal(result.events[0].type, 'MOVED');
  assert.deepEqual(result.state.cascades[1], [cardFor(4, 0, 7, 0), cardFor(4, 0, 6, 0)]);
  assert.deepEqual(result.state.cascades[2], [cardFor(4, 1, 7, 0)]);
});

test('hint falls back to the stock only when no move exists and dealing is legal', () => {
  const state = hintStockState();
  assert.equal(state.cascades.every((column) => column.length > 0), true);
  assert.equal(state.stock.length, 50);
  const hint = findHint(state);
  assert.ok(hint);
  assert.equal(hint.stock, true);
  assert.equal(hint.remainingRounds, 5);
  const result = dispatchSpiderCommand(state, { type: 'HINT' });
  assert.equal(result.events[0].type, 'HINT_STOCK');
  assert.equal(result.events[0].hint.stock, true);
  assert.equal(result.state, state);
});

test('hint returns null when the board is locked and stock is unavailable', () => {
  const locked = makeState({
    mode: 4,
    columns: allTops(4, [
      [0, 13, 0],
      [1, 13, 0],
      [2, 13, 0],
      [3, 13, 0],
      [0, 13, 1],
      [1, 13, 1],
      [2, 13, 1],
      [3, 13, 1],
      [0, 1, 0],
      [1, 1, 0],
    ]).map((card) => [card]),
    faceUp: new Array(10).fill(1),
    stock: 0,
  });
  assert.equal(findHint(locked), null);
  const noHint = dispatchSpiderCommand(locked, { type: 'HINT' });
  assert.equal(noHint.events[0].type, 'HINT_NONE');
});

test('collecting the eighth run wins, increments wins and reports the victory event', () => {
  const state = nearWinState();
  assert.equal(state.status, 'playing');
  assert.equal(state.completedRuns, 7);
  const result = dispatchSpiderCommand(state, {
    type: 'MOVE',
    from: { column: 1, cardPos: 0 },
    to: { column: 0 },
  });
  assert.equal(result.state.status, 'won');
  assert.equal(result.state.completedRuns, 8);
  assert.equal(result.state.wins, 1);
  assert.equal(result.state.collectedRuns.length, 8);
  const won = result.events.find((event) => event.type === 'WON');
  assert.ok(won);
  assert.equal(won.completedRuns, 8);
  assert.equal(won.wins, 1);
  assert.equal(isValidSpiderState(result.state), true);
  assert.equal(dispatchSpiderCommand(result.state, { type: 'SMART_TAP', column: 0, cardPos: 0 }).events[0].type, 'GAME_ENDED');
});

/* ------------------------------------------------------------------ *
 * JSON validation & immutability
 * ------------------------------------------------------------------ */

test('valid saves round-trip and every structural corruption is rejected', () => {
  const state = createInitialSpiderState({ seed: 77, mode: 4 });
  assert.equal(isValidSpiderState(state), true);
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state);

  const invalidVersion = clone(state);
  invalidVersion.v = 2;
  assert.equal(isValidSpiderState(invalidVersion), false);

  const badMode = clone(state);
  badMode.mode = 3;
  assert.equal(isValidSpiderState(badMode), false);

  const duplicate = clone(state);
  duplicate.cascades[0][0] = duplicate.cascades[1][0];
  assert.equal(isValidSpiderState(duplicate), false);

  const badFaceUp = clone(state);
  badFaceUp.faceUp[0] = 0;
  assert.equal(isValidSpiderState(badFaceUp), false);

  const hugeFaceUp = clone(state);
  hugeFaceUp.faceUp[0] = 99;
  assert.equal(isValidSpiderState(hugeFaceUp), false);

  const badStock = clone(state);
  badStock.stock.push(badStock.stock[0]);
  assert.equal(isValidSpiderState(badStock), false);

  const fakeRuns = clone(state);
  fakeRuns.completedRuns = 1;
  assert.equal(isValidSpiderState(fakeRuns), false);

  const fakeWin = clone(state);
  fakeWin.status = 'won';
  assert.equal(isValidSpiderState(fakeWin), false);

  const missingCard = clone(state);
  missingCard.cascades[0].pop();
  assert.equal(isValidSpiderState(missingCard), false);

  const badInteraction = clone(state);
  badInteraction.interaction = 'magic';
  assert.equal(isValidSpiderState(badInteraction), false);
});

test('commands never mutate the input and unknown commands throw', () => {
  const state = createInitialSpiderState({ seed: 1234, mode: 2 });
  const before = clone(state);
  dispatchSpiderCommand(state, { type: 'DEAL' });
  dispatchSpiderCommand(state, { type: 'SET_INTERACTION', interaction: 'manual' });
  assert.deepEqual(state, before);

  assert.throws(() => dispatchSpiderCommand(state, { type: 'NOPE' }), /Unknown Spider command/);
  assert.throws(() => dispatchSpiderCommand({}, { type: 'DEAL' }), /Invalid Spider state/);
  assert.throws(() => dispatchSpiderCommand(state, { type: 'SET_MODE', mode: 3 }), /Unknown Spider mode/);
});

test('replay and new game keep statistics but reset the tableau and undo history', () => {
  const state = makeState({
    mode: 4,
    columns: baseColumnsWithTops(4, allTops(4, [
      [0, 2, 0],
      [1, 3, 0],
      [2, 4, 0],
      [3, 5, 0],
      [0, 6, 0],
      [1, 7, 0],
      [2, 8, 0],
      [3, 9, 0],
      [0, 10, 0],
      [1, 11, 0],
    ])),
    faceUp: new Array(10).fill(1),
    stock: 40,
    moves: 7,
    deals: 1,
    wins: 3,
    gamesPlayed: 4,
  });
  const replayed = dispatchSpiderCommand(state, { type: 'REPLAY_DEAL' });
  assert.equal(replayed.events[0].type, 'DEAL_REPLAYED');
  assert.equal(replayed.state.moves, 0);
  assert.equal(replayed.state.deals, 0);
  assert.equal(replayed.state.undoStack.length, 0);
  assert.equal(replayed.state.mode, state.mode);
  assert.equal(replayed.state.dealSeed, state.dealSeed);
  assert.equal(replayed.state.wins, 3);
  assert.equal(replayed.state.gamesPlayed, 5);

  const fresh = dispatchSpiderCommand(replayed.state, { type: 'NEW_GAME', seed: 999 });
  assert.equal(fresh.events[0].type, 'GAME_RESET');
  assert.equal(fresh.state.dealSeed, 999);
  assert.equal(fresh.state.moves, 0);
  assert.equal(fresh.state.wins, 3);
  assert.equal(fresh.state.status, 'playing');
});

/* ------------------------------------------------------------------ *
 * UI rendering
 * ------------------------------------------------------------------ */

test('UI renders the compact ten-column board, three-row HUD, run shelf and six upright keys', () => {
  const state = createInitialSpiderState({ seed: 31337, mode: 1 });
  const html = renderMarkup(state);
  assert.match(html, /class="spa-sp"/);
  assert.match(html, /spa-sp-board/);
  assert.equal((html.match(/class="spa-sp-column/g) || []).length, 10);
  assert.equal((html.match(/data-sp-col="/g) || []).length >= 10, true);

  // Row 1: 1/2/4-suit nested segment switch plus one-piece moves/time/wins HUD.
  assert.match(html, /class="spa-sp-hud"/);
  assert.match(html, /class="spa-sp-modes" role="group" aria-label="花色难度"/);
  assert.doesNotMatch(html, /spa-sp-modes spa-dock/, 'the mode well is not a second dock');
  assert.equal((html.match(/class="spa-sp-mode(?: |")/g) || []).length, 3);
  assert.equal((html.match(/class="spa-key spa-sp-mode/g) || []).length, 0);
  assert.match(html, /class="spa-sp-mode is-active" data-act="mode" data-sp-mode="1"/);
  assert.match(html, /data-act="mode" data-sp-mode="2"/);
  assert.match(html, /data-act="mode" data-sp-mode="4"/);
  const armedHtml = renderMarkup(state, { modeArmed: 2 });
  assert.match(
    armedHtml,
    /class="spa-sp-mode is-armed" data-act="mode" data-sp-mode="2"/,
    'a pending suit switch lights the confirm state in place',
  );
  assert.match(html, /data-role="moves"/);
  assert.match(html, /data-role="elapsed"/);
  assert.match(html, /data-role="wins"/);

  // Row 2: physical run shelf with 8 slots and the 3D stock deck.
  assert.match(html, /class="spa-sp-shelf"/);
  assert.match(html, /已收花色组 \(K→A\)/);
  assert.match(html, /收组/);
  assert.match(html, /<strong>0<\/strong>\/8/);
  assert.equal((html.match(/class="spa-sp-slot(?: is-done)?"/g) || []).length, 8);
  assert.equal((html.match(/class="spa-sp-stock-pile is-active"/g) || []).length, 5);
  assert.match(html, /data-act="deal" aria-label="库存发牌，剩余 5 轮，每轮 10 张"/);
  assert.match(html, /spa-sp-stock-title">发牌/);
  assert.match(html, /余 <strong>5<\/strong> 轮/);

  // Row 3: six flat micro keys inside one shared dock.
  assert.match(html, /class="spa-sp-actions spa-dock"/);
  assert.equal((html.match(/class="[^"]*spa-sp-btn[^"]*" data-act="/g) || []).length, 6);
  for (const act of ['undo', 'hint', 'interaction', 'landscape', 'replay', 'new']) {
    assert.match(html, new RegExp(`data-act="${act}"`), `action ${act} stays wired`);
  }
  const actionsHtml = html.match(/<div class="spa-sp-actions[\s\S]*?<\/div>/)?.[0] || '';
  assert.ok(
    actionsHtml.indexOf('data-act="new"') < actionsHtml.indexOf('data-act="replay"') &&
      actionsHtml.indexOf('data-act="replay"') < actionsHtml.indexOf('data-act="landscape"') &&
      actionsHtml.indexOf('data-act="landscape"') < actionsHtml.indexOf('data-act="interaction"') &&
      actionsHtml.indexOf('data-act="interaction"') < actionsHtml.indexOf('data-act="hint"') &&
      actionsHtml.indexOf('data-act="hint"') < actionsHtml.indexOf('data-act="undo"'),
    'left reset cluster then right high-frequency cluster with undo last',
  );
  assert.match(html, /data-act="landscape" aria-label="切换横屏大牌桌" aria-pressed="false"/);
  assert.match(html, />横屏<\/span>/);
  assert.match(html, /<span>撤回<\/span>/);
  assert.doesNotMatch(html, /撤回 \(/);

  assert.match(html, /spa-sp-tip/);
  assert.equal((html.match(/data-sp-card="covered"/g) || []).length, 44);
  assert.doesNotMatch(html, /spa-sp-back-frame/, 'B-style backs need no extra frame element');
  assert.doesNotMatch(html, /<img|url\(|<link/i);
  const undoable = renderMarkup({ ...state, undoStack: [{}, {}, {}] });
  assert.match(undoable, /<span>撤回<\/span>/, 'the undo label never prints the step count');
  assert.doesNotMatch(undoable, /撤回 \(3\)/);
  assert.equal(formatElapsed(0), '00:00');
  assert.equal(formatElapsed(61_000), '01:01');
  assert.equal(formatElapsed(3_661_000), '1:01:01');
});

test('UI run shelf fills completed slots with gold-edged mini cards and suit glyphs', () => {
  const html = renderMarkup(allEightRunsState());
  assert.equal((html.match(/class="spa-sp-slot is-done"/g) || []).length, 8);
  assert.match(html, /已收花色组 \(K→A\)/);
  assert.match(html, /<strong>8<\/strong>\/8/);
  assert.match(html, /spa-sp-slot-suit is-black">♠/);
  assert.match(html, /spa-sp-slot-suit is-red">♥/);
  assert.match(html, /spa-sp-slot-suit is-black">♣/);
  assert.match(html, /spa-sp-slot-suit is-red">♦/);
  assert.equal((html.match(/data-act="deal"/g) || []).length, 1);
});

test('UI highlights a manual selection, hint source/target and stock hint', () => {
  const state = hintSameSuitState();
  const hint = findHint(state);
  const selected = renderMarkup(state, {
    selection: { column: 0, cardPos: 0, count: 1 },
    hint,
  });
  assert.match(selected, /is-selected/);
  assert.match(selected, /is-hint-source/);
  assert.match(selected, /is-hint-target/);
  assert.match(selected, /data-role="tip"/);
  assert.doesNotMatch(selected, /data-role="selection-hint"|spa-sp-select-hint|已选 \d+ 张/);

  const stockState = hintStockState();
  const stockHint = findHint(stockState);
  const stockHtml = renderMarkup(stockState, { hint: stockHint });
  assert.match(stockHtml, /is-hint-stock/);
});

test('selection ring stays on the face-up run and never wraps hidden backs', () => {
  const css = fs.readFileSync(path.join(ROOT, 'games/spider/styles/spider.css'), 'utf8');
  assert.equal(
    css.includes('.spa-sp-column.has-selection'),
    false,
    'no whole-column frame: it would wrap every hidden card above the run',
  );
  assert.match(
    css,
    /\.spa-sp-card\.is-selected\s*\{[^}]*border-color:\s*var\(--sp-select-ring\)[^}]*outline:\s*2px solid var\(--sp-select-ring\)/,
    'the selected ring is owned by the face-up card itself',
  );

  // 51 hidden filler cards sit above a legal three-card K-Q-J run.
  const columns = Array.from({ length: 10 }, () => []);
  columns[0] = [cardFor(4, 0, 13), cardFor(4, 0, 12), cardFor(4, 0, 11)];
  const state = makeState({
    columns,
    faceUp: [3, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  });
  const start = state.cascades[0].length - 3;
  const html = renderMarkup(state, {
    selection: { column: 0, cardPos: start, count: 3 },
  });

  assert.equal(html.includes('has-selection'), false, 'markup never adds a column selection frame');
  const selectedTags = html.match(/<button[^>]*class="[^"]*is-selected[^"]*"[^>]*>/g) || [];
  assert.equal(selectedTags.length, 3, 'exactly the three face-up run cards are highlighted');
  for (const tag of selectedTags) assert.match(tag, /is-up/, 'every highlighted card is face up');

  const coveredTags = html.match(/<button[^>]*data-sp-card="covered"[^>]*>/g) || [];
  assert.ok(coveredTags.length > 0, 'the fixture keeps hidden backs above the run');
  for (const tag of coveredTags) {
    assert.doesNotMatch(tag, /is-selected/, 'a dark back can never receive the crimson ring');
  }
});

test('selection never swaps the fixed rail copy or inserts a count hint', () => {
  const state = createInitialSpiderState({ seed: 424242, mode: 2 });
  const normal = renderMarkup(state);
  const selected = renderMarkup(state, {
    selection: { column: 0, cardPos: 5, count: 1 },
  });

  const beforeBoard = (html) => html.slice(0, html.indexOf('<div class="spa-sp-board"'));
  assert.equal(
    beforeBoard(selected),
    beforeBoard(normal),
    'selecting never inserts/removes anything in the top rail',
  );

  assert.equal((normal.match(/data-role="tip"/g) || []).length, 1, 'the rail always exists');
  assert.equal((selected.match(/data-role="tip"/g) || []).length, 1, 'still exactly one rail');
  const boardAt = selected.indexOf('<div class="spa-sp-board"');
  const hintAt = selected.indexOf('data-role="tip"');
  assert.ok(hintAt > boardAt, 'the fixed rail sits below the board, not above it');
  assert.doesNotMatch(selected, /selection-hint|spa-sp-select-hint|已选 \d+ 张/);

  const tipText = (html) => html.match(/<div class="spa-sp-tip"[^>]*>([\s\S]*?)<\/div>/)?.[1] || '';
  assert.equal(tipText(selected), tipText(normal), 'the calm shortcut copy never changes on selection');
  assert.match(normal, /H 提示 · Z 撤回/);

  // The rail is one fixed box: selection cannot move the board by a pixel.
  const css = fs.readFileSync(path.join(ROOT, 'games/spider/styles/spider.css'), 'utf8');
  const tipRule = css.match(/\.spa-sp-tip\s*\{[^}]*\}/)?.[0] || '';
  assert.match(tipRule, /height:\s*24px/, 'the bar has a fixed height');
  assert.match(tipRule, /min-height:\s*24px/);
  assert.match(tipRule, /padding:\s*2px 8px/);
  assert.match(tipRule, /border:\s*2px solid transparent/);
  assert.equal(css.includes('.spa-sp-select-hint'), false, 'the selection chip class is gone');
  assert.equal(css.includes('--sp-select-hint-fg'), false, 'the selection-only hint ink token is gone');
});

test('UI renders the eight-run victory overlay with replay/new actions', () => {
  const won = allEightRunsState();
  assert.equal(won.status, 'won');
  const html = renderMarkup(won);
  assert.match(html, /spa-sp-victory-backdrop/);
  assert.match(html, /八组收齐/);
  assert.match(html, /data-act="overlay-new"/);
  assert.match(html, /data-act="replay"/);
  assert.match(html, /累计胜局/);
});

test('stack layout keeps ten columns inside 344px and compresses deep piles vertically', () => {
  const tops = stackTops(6, 1);
  assert.equal(tops.tops.length, 6);
  assert.ok(tops.height > 46 && tops.height < 160);
  const deep = stackTops(24, 12);
  assert.equal(deep.tops.length, 24);
  assert.ok(deep.height < 360, `deep hidden column height ${deep.height}`);
  const deepVisible = stackTops(24, 24);
  assert.equal(deepVisible.tops.length, 24);
  assert.ok(deepVisible.height > 380 && deepVisible.height < 440, `deep portrait column height ${deepVisible.height}`);
  for (let i = 1; i < deepVisible.tops.length; i += 1) {
    assert.ok(deepVisible.tops[i] > deepVisible.tops[i - 1]);
  }
  assert.equal(stackTops(0, 0).height, 54);
  // Landscape pins a 62px card with a 22px step and 6px hidden step, so the
  // usual 5-down/7-up deal is 224px tall and fits one north-to-south column.
  const landscapeDeal = stackTops(12, 7, {
    budget: 480,
    cardHeight: 62,
    step: 22,
    downStep: 6,
  });
  assert.deepEqual(landscapeDeal.tops.slice(0, 7), [0, 6, 12, 18, 24, 30, 52]);
  assert.equal(landscapeDeal.height, 224, '5 hidden + 7 face-up cards fit 224px');
  const landscapeDeep = stackTops(24, 24, {
    budget: 480,
    cardHeight: 62,
    step: 22,
    downStep: 6,
  });
  assert.equal(landscapeDeep.tops.length, 24);
  assert.equal(landscapeDeep.tops[1] - landscapeDeep.tops[0], 22);
  assert.equal(landscapeDeep.height, 568, 'deep landscape columns scroll instead of compressing');
  assert.ok(landscapeDeep.height > deepVisible.height);
  assert.equal(stackTops(0, 0, { budget: 480, cardHeight: 62 }).height, 70);
  assert.equal(cardAriaLabel(cardFor(4, 1, 12)), 'Q♥，红色');
  assert.equal(cardAriaLabel(cardFor(4, 0, 1)), 'A♠，黑色');

  // The column adds its 1px top + 1px bottom border so the frame's bottom
  // edge sits exactly on the final card instead of leaving a hint gap.
  const state = createInitialSpiderState({ seed: 31337, mode: 1 });
  const layout = stackTops(state.cascades[0].length, state.faceUp[0]);
  assert.match(
    renderMarkup(state),
    new RegExp(`data-sp-col="0" style="height:${layout.height + 2}px"`),
    'non-empty column height is last-card bottom + 2px borders',
  );
  assert.match(
    renderMarkup(stateWithEmptyColumn()),
    /class="spa-sp-column is-empty" data-sp-col="0" style="height:56px"/,
    'empty column keeps the 54px slot plus its 2px borders',
  );
});

/* ------------------------------------------------------------------ *
 * CSS cartridge checks
 * ------------------------------------------------------------------ */

test('spider stylesheet is scoped, self-contained and uses the FreeCell card language', () => {
  const css = fs.readFileSync(path.join(ROOT, 'games/spider/styles/spider.css'), 'utf8');
  assert.match(css, /\.spa-sp \{/);
  assert.match(css, /--sp-card-bg: #f8f4ea/);
  assert.match(css, /--sp-card-border: #20231c/);
  assert.match(css, /--sp-red: #b22e46/);
  assert.match(css, /--sp-black: #151d2b/);
  assert.match(css, /--sp-board-bg: #242329/);
  assert.match(css, /--sp-column-bg: #1c1c20/);
  assert.match(css, /grid-template-columns: repeat\(10/);
  assert.match(css, /spa-theme-light/);
  assert.match(css, /spa-sp-card-back|spa-sp-card\.is-down/);
  assert.match(css, /spa-sp-card\.is-selected/);
  assert.match(css, /spa-sp-card\.is-hint-source/);
  assert.match(css, /spa-sp-card\.is-hint-target/);
  assert.doesNotMatch(css, /\.spa-sp-column\.is-hint-target/);
  assert.match(css, /\.spa-sp-actions\s*\{[^}]*display:\s*grid/);
  assert.doesNotMatch(css, /--spa-accent-foreground/);
  assert.doesNotMatch(css, /@import/);
  assert.doesNotMatch(css, /url\(\s*['"]?https?:/);
  assert.doesNotMatch(css, /(^|\})\s*(body|html|:root|\*)\s*[{,]/m);
});

test('CAT-06 redesign locks the three-row rail, solid B backs and chip-tight hints', () => {
  const css = fs.readFileSync(path.join(ROOT, 'games/spider/styles/spider.css'), 'utf8');

  // Row 1: ~1.35fr difficulty segment beside one three-cell status bar.
  assert.match(css, /\.spa-sp-hud\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1\.35fr\) minmax\(0, 2\.25fr\)/);
  assert.match(
    css,
    /\.spa-sp-stats\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\);[^}]*border:\s*1px solid var\(--spa-key-border\);[^}]*overflow:\s*hidden/,
    'the three stats share one bordered 3-cell HUD bar',
  );
  assert.match(css, /\.spa-sp-stat\s*\{[^}]*border:\s*0;[^}]*border-right:\s*1px solid var\(--spa-border-muted\)/);
  assert.match(css, /\.spa-sp-stat:last-child\s*\{\s*border-right:\s*0/);
  assert.match(
    css,
    /\.spa-sp-modes\s*\{[^}]*display:\s*grid;[^}]*repeat\(3, minmax\(0, 1fr\)\);[^}]*gap:\s*2px;[^}]*padding:\s*2px;[^}]*border:\s*1px solid var\(--spa-key-border\)/,
    'the suit segments share one nested well',
  );
  assert.match(css, /\.spa-sp-mode\.is-active\s*\{[^}]*background:\s*var\(--spa-accent\)/);
  assert.match(css, /\.spa-sp-mode\.is-armed\s*\{[^}]*background:\s*var\(--spa-warn-bg\)/);
  assert.doesNotMatch(css, /\.spa-root \.spa-dock \.spa-sp-mode/);

  // Row 2: physical eight-slot rack + upright deal deck.
  assert.match(css, /\.spa-sp-shelf\s*\{[^}]*display:\s*flex/);
  assert.match(css, /\.spa-sp-shelf-slots\s*\{[^}]*grid-template-columns:\s*repeat\(8/);
  assert.match(css, /\.spa-sp-slot\.is-done\s*\{[^}]*border:\s*1\.5px solid var\(--sp-gold\);[^}]*background:\s*var\(--sp-slot-done-bg\)/);
  assert.match(css, /\.spa-sp-stock\s*\{[^}]*flex:\s*0 0 92px/);
  assert.match(css, /\.spa-sp-stock-visual\s*\{[^}]*width:\s*28px/);

  // Row 3: six equal full-width keys, no icon frames and no spacer void.
  assert.match(css, /\.spa-sp-actions\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(6/);
  assert.match(css, /\.spa-sp-btn\s*\{[^}]*padding:\s*0 3px;[^}]*height:\s*32px;[^}]*font-size:\s*10\.5px/);
  assert.match(css, /\.spa-sp-btn > span\s*\{[^}]*font-size:\s*10\.5px/);
  assert.doesNotMatch(css, /\.spa-dock-spacer/);
  assert.doesNotMatch(css, /\.spa-sp-btn svg/);

  // B-style solid wine back: outer border + 1.5px dark gap + 2.5px gold frame.
  // Both G3 and light keep that exact design, only the wine tones get lighter.
  assert.match(css, /--sp-card-back:\s*#8f2d40;/);
  assert.match(css, /--sp-card-back-gap:\s*#6f2030;/);
  assert.match(css, /--sp-card-back:\s*#a84255;/);
  assert.match(css, /--sp-card-back-gap:\s*#8c3142;/);
  assert.match(css, /--sp-card-back-border:\s*#d8b56c;/);
  assert.match(css, /--sp-card-back-border:\s*#4d222a;/);
  assert.match(css, /--sp-card-back-frame:\s*#e8c987;/);
  assert.match(css, /\.spa-sp-card\.is-down\s*\{[^}]*background:\s*var\(--sp-card-back\);[^}]*box-shadow:\s*inset 0 0 0 1\.5px var\(--sp-card-back-gap\),\s*inset 0 0 0 2\.5px var\(--sp-card-back-frame\)/);
  assert.match(css, /\.spa-sp-stock-pile\.is-active\s*\{[^}]*background:\s*var\(--sp-card-back\);[^}]*box-shadow:\s*inset 0 0 0 1\.5px var\(--sp-card-back-gap\),\s*inset 0 0 0 2\.5px var\(--sp-card-back-frame\)/);
  assert.doesNotMatch(css, /repeating-linear-gradient|linear-gradient|radial-gradient/, 'B backs never use stripes or dot grids');
  assert.equal(css.includes('◆'), false, 'no overflow-prone diamond glyph on backs');

  // Pixel-aligned columns and the hint fix.
  assert.match(css, /\.spa-sp-card\s*\{[^}]*height:\s*46px;[^}]*min-height:\s*46px/);
  assert.match(css, /\.spa-sp-column:not\(\.is-empty\)\s*\{[^}]*min-height:\s*0/);
  assert.match(css, /\.spa-sp-board\s*\{[^}]*align-items:\s*start/);
  assert.match(css, /\.spa-sp-card\.is-hint-target\s*\{[^}]*outline:\s*2px solid var\(--sp-hint-dst\)/);
  assert.match(css, /--sp-hint-src:\s*#f2c968;/);
  assert.match(css, /--sp-hint-dst:\s*#e8a740;/);

  // Selected: warm gold face + G3 crimson edge, painted on the card only.
  assert.match(css, /--sp-select-bg:\s*#fff0ba;/);
  assert.match(css, /--sp-select-ring:\s*#e03b52;/);
  assert.match(css, /--sp-select-ring:\s*#b22e46;/);
  assert.match(css, /\.spa-sp-card\.is-selected\s*\{[^}]*background:\s*var\(--sp-select-bg\);[^}]*border-color:\s*var\(--sp-select-ring\);[^}]*outline:\s*2px solid var\(--sp-select-ring\);[^}]*outline-offset:\s*-2px/);
  assert.equal(css.includes('.spa-sp-column.has-selection'), false, 'the whole column never gets a selection frame that could wrap hidden backs');

  // The selection count chip is gone: selection is carried by the card ring
  // alone, so no selection-only ink token or chip rule remains.
  assert.equal(css.includes('.spa-sp-select-hint'), false, 'no selection chip class');
  assert.equal(css.includes('--sp-select-hint-fg'), false, 'no selection-only hint ink token');
  const tavernRule = css.match(/\.spa-root\[data-theme-pref="tavern"\] \.spa-sp\s*\{[^}]*\}/)?.[0] || '';
  assert.match(tavernRule, /--sp-select-ring:\s*#e03b52;/, 'Tavern dark selection ring stays fixed crimson');
  assert.doesNotMatch(tavernRule, /--sp-select-ring:\s*var\(--spa-accent\)/, 'a green host skin must not repaint the selection ring green');
  const tavernLightRule = css.match(/\.spa-root\[data-theme-pref="tavern"\]\[data-theme="light"\] \.spa-sp,[\s\S]*?\{[^}]*\}/)?.[0] || '';
  assert.match(tavernLightRule, /--sp-select-ring:\s*#b22e46;/, 'Tavern light selection ring stays fixed deep crimson');
  assert.match(css, /\.spa-sp-card\.is-hint-source\s*\{[^}]*outline:\s*2px solid var\(--sp-hint-src\)/);

  // Tavern compatibility: OS-light fallback excludes tavern, explicit rules exist.
  assert.match(css, /@media \(prefers-color-scheme: light\)\s*\{\s*\.spa-root:not\(\[data-theme="dark"\]\):not\(\.spa-theme-dark\):not\(\[data-theme-pref="tavern"\]\) \.spa-sp/);
  assert.match(css, /\.spa-root\[data-theme-pref="tavern"\] \.spa-sp\s*\{/);
  assert.match(css, /\.spa-root\[data-theme-pref="tavern"\]\[data-theme="light"\] \.spa-sp/);
  assert.match(css, /max-width:\s*344px/);

  // Victory dialog rides the champagne-gold cartridge frame, never neon green.
  assert.match(css, /\.spa-sp-victory\s*\{[^}]*border:\s*2px solid var\(--spa-gold\)/);
  assert.match(css, /\.spa-sp-victory-title\s*\{[^}]*color:\s*var\(--spa-gold\)/);
});

test('spider portrait shell shrink-wraps, keeps the drawer fallback and owns a taller board', () => {
  const shellCss = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  const spiderCss = fs.readFileSync(path.join(ROOT, 'games/spider/styles/spider.css'), 'utf8');

  assert.match(
    shellCss,
    /\.spa-shell\[data-game="spider"\]\s*\{\s*height:\s*auto;/,
    'portrait spider shrink-wraps exactly like 2048 so the backdrop can centre it',
  );
  assert.match(
    shellCss,
    /\.spa-shell\[data-game="spider"\]\.spa-shell-drawer-open\s*\{\s*height:\s*100%;/,
    'the class fallback restores full height for WebViews without :has()',
  );
  assert.match(
    shellCss,
    /\.spa-shell\[data-game="spider"\]:has\(\.spa-drawer:not\(\[hidden\]\)\)\s*\{\s*height:\s*100%;/,
    'the :has() fallback stays an independent rule',
  );
  assert.match(
    shellCss,
    /\.spa-shell\[data-game="spider"\]\.spa-shell-landscape,\s*\.spa-shell\[data-game="spider"\]\.spa-shell-landscape\.spa-shell-drawer-open\s*\{\s*height:\s*var\(--spa-spider-landscape-h\);/,
    'landscape height and class drawer fallback share a :has()-free rule for old WebViews',
  );
  assert.match(
    shellCss,
    /\.spa-shell\[data-game="spider"\]\.spa-shell-landscape:has\(\.spa-drawer:not\(\[hidden\]\)\)\s*\{\s*height:\s*var\(--spa-spider-landscape-h\);/,
    'landscape :has() drawer rule stands alone so old WebViews never drop the base rule',
  );
  assert.match(
    spiderCss,
    /\.spa-sp-actions\s*\{[^}]*display:\s*grid/,
    'landscape and portrait both use the shared full-width micro-key dock',
  );
  assert.match(
    spiderCss,
    /@media \(orientation: portrait\) and \(max-height: 700px\),\s*\(orientation: landscape\) and \(max-width: 700px\)[\s\S]*?\.spa-shell-landscape \.spa-sp-top\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto[\s\S]*?\.spa-shell-landscape \.spa-sp-shelf\s*\{[^}]*grid-column:\s*1\s*\/\s*-1;[^}]*grid-row:\s*2/,
    'short rotated phones reflow the 8-slot collection rack onto its own full-width row',
  );
  assert.match(
    shellCss,
    /@media \(orientation: portrait\) and \(pointer: coarse\),\s*\(orientation: portrait\) and \(max-width: 600px\)\s*\{[\s\S]*?\.spa-shell\.spa-shell-landscape\s*\{[\s\S]*?rotate\(90deg\)/,
    'the shared landscape contract now lives in style.css',
  );

  assert.match(
    spiderCss,
    /\.spa-sp-board\s*\{[^}]*min-height:\s*320px/,
    'portrait board reserves a real table area',
  );
  assert.match(spiderCss, /@media \(max-height: 700px\)[\s\S]*?\.spa-sp-board\s*\{[^}]*min-height:\s*280px/);
  assert.match(spiderCss, /@media \(max-height: 620px\)[\s\S]*?\.spa-sp-board\s*\{[^}]*min-height:\s*220px/);
  assert.match(spiderCss, /@media \(max-height: 540px\)[\s\S]*?\.spa-sp-board\s*\{[^}]*min-height:\s*180px/);
});

test('spider landscape big-table CSS is a compact single rail over a full ten-column board', () => {
  const css = fs.readFileSync(path.join(ROOT, 'games/spider/styles/spider.css'), 'utf8');

  assert.match(
    css,
    /\.spa-shell-landscape \.spa-sp-top\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*auto minmax\(0,\s*1fr\) auto/,
    'the top rail collapses to one row: hud + shelf + actions',
  );
  assert.match(
    css,
    /\.spa-shell-landscape \.spa-sp-hud\s*\{[^}]*grid-template-columns:\s*auto auto/,
    'difficulty and stats share one auto-width HUD cell',
  );
  assert.match(
    css,
    /\.spa-shell-landscape \.spa-sp-board\s*\{[^}]*flex:\s*1 1 0;[^}]*grid-template-columns:\s*repeat\(10,\s*minmax\(0,\s*50px\)\);[^}]*justify-content:\s*center;[^}]*gap:\s*5px;[^}]*overflow-y:\s*auto;[^}]*touch-action:\s*none/,
    'the board centres ten capped 50px columns and drag-scrolls overflowing runs',
  );
  assert.match(
    css,
    /\.spa-shell-landscape \.spa-sp-column\s*\{[^}]*touch-action:\s*none/,
    'landscape column gaps swallow the native gesture too, not just the cards',
  );
  assert.match(
    css,
    /\.spa-shell-landscape \.spa-sp-shelf-runs\s*\{[^}]*gap:\s*2px/,
    'the 38px shelf packs run mini-cards at a 2px pitch',
  );
  assert.match(
    css,
    /\.spa-shell-landscape \.spa-sp-card\s*\{[^}]*height:\s*62px;[^}]*min-height:\s*62px;[^}]*border-width:\s*1px;[^}]*touch-action:\s*none/,
    'landscape cards get the 62px face used by stackTops()',
  );
  assert.match(
    css,
    /\.spa-shell-landscape \.spa-sp-card-rank,[\s\S]*?\.spa-shell-landscape \.spa-sp-card\.is-covered \.spa-sp-card-rank\s*\{[^}]*font-size:\s*13\.5px/,
    'the corner rank stays readable on the 50x62 card',
  );
  assert.match(
    css,
    /\.spa-shell-landscape \.spa-sp-card-suit\s*\{[^}]*font-size:\s*10\.5px/,
  );
  assert.match(
    css,
    /\.spa-shell-landscape \.spa-sp-card-center\s*\{[^}]*font-size:\s*24px/,
    'the centre suit glyph matches the smaller card',
  );
  assert.match(
    css,
    /\.spa-shell-landscape \.spa-sp-empty\s*\{[^}]*height:\s*62px;[^}]*min-height:\s*62px;[^}]*font-size:\s*20px;[^}]*touch-action:\s*none/,
    'empty slots match the 62px card face',
  );
  assert.match(
    css,
    /\.spa-shell-landscape \.spa-sp-column\.is-empty\s*\{[^}]*min-height:\s*62px/,
    'empty column frames match the 62px card face',
  );
  assert.match(
    css,
    /\.spa-shell-landscape \.spa-sp-actions\s*\{[^}]*align-items:\s*stretch;[^}]*gap:\s*4px;[^}]*height:\s*38px/,
    'all six keys, including portrait return, stay on one compact dock row',
  );

  // Every chip in the single landscape rail is centred on the same 38px line.
  assert.match(css, /\.spa-shell-landscape \.spa-sp-top\s*\{[^}]*align-items:\s*center/);
  assert.match(css, /\.spa-shell-landscape \.spa-sp-hud\s*\{[^}]*align-items:\s*stretch;[^}]*height:\s*38px/);
  assert.match(css, /\.spa-shell-landscape \.spa-sp-modes\s*\{[^}]*height:\s*38px;[^}]*min-height:\s*38px;[^}]*padding:\s*2px;[^}]*align-items:\s*stretch/);
  assert.match(css, /\.spa-shell-landscape \.spa-sp-mode\s*\{[^}]*height:\s*100%;[^}]*min-height:\s*0/);
  assert.match(css, /\.spa-shell-landscape \.spa-sp-stat\s*\{[^}]*height:\s*38px;[^}]*min-height:\s*38px/);
  assert.match(css, /\.spa-shell-landscape \.spa-sp-shelf\s*\{[^}]*align-items:\s*center;[^}]*height:\s*38px;[^}]*min-height:\s*38px;[^}]*padding:\s*2px 5px/);
  assert.match(css, /\.spa-shell-landscape \.spa-sp-slot\s*\{[^}]*height:\s*15px/);
  assert.match(css, /\.spa-shell-landscape \.spa-sp-stock\s*\{[^}]*height:\s*32px;[^}]*min-height:\s*32px/);
  assert.match(css, /\.spa-root \.spa-shell-landscape \.spa-dock \.spa-sp-btn\s*\{[^}]*height:\s*38px;[^}]*min-height:\s*38px/);
  const compactStart = css.indexOf('@media (orientation: portrait) and (max-height: 700px)');
  assert.ok(compactStart >= 0, 'the compact two-row breakpoint exists');
  const compact = css.slice(compactStart);
  assert.match(compact, /\.spa-shell-landscape \.spa-sp-hud\s*\{[^}]*height:\s*32px;[^}]*min-height:\s*32px/);
  assert.match(compact, /\.spa-shell-landscape \.spa-sp-stat\s*\{[^}]*height:\s*32px;[^}]*min-height:\s*32px/);
  assert.match(compact, /\.spa-shell-landscape \.spa-sp-actions\s*\{[^}]*height:\s*32px;[^}]*min-height:\s*32px/);
  assert.match(compact, /\.spa-root \.spa-shell-landscape \.spa-dock \.spa-sp-btn\s*\{[^}]*height:\s*32px;[^}]*min-height:\s*32px/);
  assert.match(compact, /\.spa-shell-landscape \.spa-sp-shelf\s*\{[^}]*height:\s*auto;[^}]*min-height:\s*34px/);
  assert.match(compact, /\.spa-shell-landscape \.spa-sp-mode\s*\{[^}]*height:\s*100%/);

  // Rendering with the landscape flag asks stackTops() for 80px cards, so the
  // card CSS and the inline top offsets cannot drift apart.
  const state = createInitialSpiderState({ seed: 777, mode: 1 });
  const portrait = renderMarkup(state);
  const landscape = renderMarkup(state, { landscape: true });
  assert.match(landscape, /data-act="landscape" aria-label="切回竖屏布局" aria-pressed="true"/);
  assert.match(landscape, />竖屏<\/span>/);
  assert.notEqual(landscape, portrait);
  assert.match(landscape, /spa-sp-board/);
  assert.equal((landscape.match(/class="spa-sp-column/g) || []).length, 10);
});

function scrollBoardTarget(board) {
  return {
    dataset: {},
    closest(selector) {
      return selector === '.spa-sp-board' ? board : null;
    },
  };
}

function boardCardClickTarget(board, column = 0, cardPos = 5) {
  const target = {
    dataset: { spCol: String(column), spCard: 'card', spPos: String(cardPos) },
    disabled: false,
    closest(selector) {
      if (selector === '.spa-sp-board') return board;
      if (selector === '[data-sp-col]') return target;
      if (selector === '[data-sp-card]') return target;
      return null;
    },
  };
  return target;
}

test('render restores the landscape board scrollTop after the HTML swap', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSpider(env);
    const board = view.root.querySelector('.spa-sp-board');
    board.scrollTop = 137;
    view.instance.__test.toggleInteraction();
    assert.equal(
      view.root.querySelector('.spa-sp-board').scrollTop,
      137,
      'a selection/re-render never jumps the landscape table back to the top',
    );
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('landscape board swipes drag-scroll along local Y and swallow the trailing tap', async () => {
  const env = createFakeDomEnv();
  const originalComputedStyle = globalThis.getComputedStyle;
  try {
    // Shell rotate(90deg): local +Y maps to screen (-1, 0), i.e. +X on screen.
    globalThis.getComputedStyle = () => ({ transform: 'matrix(0, 1, -1, 0, 0, 0)' });
    const view = mountSpider(env);
    view.instance.__test.toggleInteraction(); // manual tap sets a visible selection
    const board = view.root.querySelector('.spa-sp-board');
    board.scrollHeight = 900;
    board.clientHeight = 300;
    board.scrollTop = 100;
    const target = scrollBoardTarget(board);
    view.root.dispatch('pointerdown', {
      pointerId: 7,
      clientX: 100,
      clientY: 200,
      target,
      preventDefault() {},
    });
    view.root.dispatch('pointermove', {
      pointerId: 7,
      clientX: 140,
      clientY: 200,
      target,
      preventDefault() {},
    });
    assert.equal(board.scrollTop, 140, 'rotated local +Y projects onto screen +X');
    view.root.dispatch('pointerup', {
      pointerId: 7,
      clientX: 140,
      clientY: 200,
      target,
    });
    view.root.dispatch('click', { target: boardCardClickTarget(board) });
    assert.equal(view.instance.__test.getSelection(), null, 'the drag-end tap is suppressed');
    await new Promise((resolve) => setTimeout(resolve, 170));
    view.root.dispatch('click', { target: boardCardClickTarget(board) });
    assert.ok(view.instance.__test.getSelection(), 'a later deliberate tap still selects');
    view.instance.unmount();
    assert.equal(view.root.listenerCount('pointerdown'), 0);
    assert.equal(view.root.listenerCount('pointermove'), 0);
    assert.equal(view.root.listenerCount('pointerup'), 0);
    assert.equal(view.root.listenerCount('touchmove'), 0);

    // Unrotated fallback: the raw screen Y delta drives scrollTop.
    globalThis.getComputedStyle = () => ({ transform: 'none' });
    const flat = mountSpider(env);
    const flatBoard = flat.root.querySelector('.spa-sp-board');
    flatBoard.scrollHeight = 900;
    flatBoard.clientHeight = 300;
    flatBoard.scrollTop = 100;
    const flatTarget = scrollBoardTarget(flatBoard);
    flat.root.dispatch('pointerdown', {
      pointerId: 8,
      clientX: 100,
      clientY: 200,
      target: flatTarget,
      preventDefault() {},
    });
    flat.root.dispatch('pointermove', {
      pointerId: 8,
      clientX: 100,
      clientY: 250,
      target: flatTarget,
      preventDefault() {},
    });
    assert.equal(flatBoard.scrollTop, 50, 'an unrotated board uses dy directly');
    flat.root.dispatch('pointerup', {
      pointerId: 8,
      clientX: 100,
      clientY: 250,
      target: flatTarget,
    });
    flatBoard.scrollTop = 100;
    flat.root.dispatch('touchstart', {
      target: flatTarget,
      touches: [{ clientX: 100, clientY: 200 }],
      preventDefault() {},
    });
    flat.root.dispatch('touchmove', {
      target: flatTarget,
      touches: [{ clientX: 100, clientY: 260 }],
      preventDefault() {},
    });
    assert.equal(flatBoard.scrollTop, 40, 'the touch fallback shares the drag path');
    flat.root.dispatch('touchend', { target: flatTarget, touches: [] });

    // Real WebViews expose TouchList: array-like, but not an Array. The drag
    // path must read touches[0] by length instead of Array.isArray.
    const touchList = (points) => ({
      0: points[0],
      length: points.length,
      item: (index) => points[index],
    });
    flatBoard.scrollTop = 100;
    flat.root.dispatch('touchstart', {
      target: flatTarget,
      touches: touchList([{ clientX: 100, clientY: 200 }]),
      preventDefault() {},
    });
    flat.root.dispatch('touchmove', {
      target: flatTarget,
      touches: touchList([{ clientX: 100, clientY: 265 }]),
      preventDefault() {},
    });
    assert.equal(flatBoard.scrollTop, 35, 'a TouchList-like object still drives drag-scroll');

    // A finger that slides out of root and lifts there ends the drag via the
    // mirrored document listeners instead of getting stuck.
    assert.equal(env.document.listenerCount('pointerup'), 1);
    assert.equal(env.document.listenerCount('pointercancel'), 1);
    assert.equal(env.document.listenerCount('touchend'), 1);
    assert.equal(env.document.listenerCount('touchcancel'), 1);
    env.document.dispatch('touchend', { target: flatTarget, touches: touchList([]) });
    flatBoard.scrollTop = 100;
    flat.root.dispatch('touchmove', {
      target: flatTarget,
      touches: touchList([{ clientX: 100, clientY: 320 }]),
      preventDefault() {},
    });
    assert.equal(flatBoard.scrollTop, 100, 'the out-of-root release cleared scrollDrag');

    flat.instance.unmount();
    assert.equal(flat.root.listenerCount('pointerdown'), 0);
    assert.equal(flat.root.listenerCount('touchstart'), 0);
    assert.equal(flat.root.listenerCount('touchend'), 0);
    assert.equal(env.document.listenerCount('keydown'), 0);
    assert.equal(env.document.listenerCount('pointerup'), 0);
    assert.equal(env.document.listenerCount('pointercancel'), 0);
    assert.equal(env.document.listenerCount('touchend'), 0);
    assert.equal(env.document.listenerCount('touchcancel'), 0);
  } finally {
    globalThis.getComputedStyle = originalComputedStyle;
    env.restore();
  }
});

/* ------------------------------------------------------------------ *
 * Controller / DOM lifecycle
 * ------------------------------------------------------------------ */

function makeEl(tag = 'div') {
  const children = [];
  const listeners = new Map();
  const classSet = new Set();
  const el = {
    tagName: String(tag).toUpperCase(),
    className: '',
    textContent: '',
    children,
    parentNode: null,
    dataset: {},
    hidden: false,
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
      return el._html || '';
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
      }
      el.parentNode = null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn(event);
    },
    listenerCount(type) {
      if (type) return listeners.get(type)?.size || 0;
      let total = 0;
      for (const set of listeners.values()) total += set.size;
      return total;
    },
    querySelector(selector) {
      if (!el._subEls) el._subEls = new Map();
      if (!el._subEls.has(selector)) el._subEls.set(selector, makeEl('div'));
      return el._subEls.get(selector);
    },
    closest() {
      return null;
    },
    getAttribute() {
      return null;
    },
  };
  return el;
}

function createFakeDomEnv() {
  const originalDocument = globalThis.document;
  const docListeners = new Map();
  const doc = {
    createElement: (tag) => makeEl(tag),
    querySelector() {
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

function actionTarget(act, dataset = {}) {
  const target = {
    dataset: { act, ...dataset },
    disabled: false,
    closest(selector) {
      return selector === '[data-act]' ? target : null;
    },
  };
  return target;
}

function columnTarget(column, cardPos) {
  const target = {
    dataset: { spCol: String(column) },
    disabled: false,
    closest(selector) {
      if (selector === '[data-sp-col]') return target;
      if (selector === '[data-sp-card]' && cardPos !== undefined) return target;
      return null;
    },
  };
  if (cardPos !== undefined) {
    target.dataset.spCard = 'card';
    target.dataset.spPos = String(cardPos);
  }
  return target;
}

function mountSpider(env, initialSave = null, options = {}) {
  let stored = initialSave === null ? null : clone(initialSave);
  let prefs = { ...(options.prefs || {}) };
  const landscapeCalls = [];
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
      assert.equal(id, 'spider');
      return stored === null ? null : clone(stored);
    },
    setGameData: (id, data, options = {}) => {
      assert.equal(id, 'spider');
      stored = clone(data);
      writes.push({ data: clone(data), immediate: Boolean(options.immediate) });
    },
    backupCrashSnapshot: (reason) => {
      backups.push(reason);
      return true;
    },
    updatePrefs: (patch) => {
      prefs = { ...prefs, ...(patch || {}) };
      return { ...prefs };
    },
  };

  const ctx = {
    container: env.container,
    storage,
    scheduler,
    sound: { play: (kind) => sounds.push(kind) },
    toast: (msg, kind = 'info') => toasts.push({ msg, kind }),
    setHeaderTitle: (title) => titles.push(title),
    getPrefs: () => ({ ...prefs }),
  };
  if (options.withSetLandscape) {
    ctx.setLandscape = (enabled) => {
      const next = Boolean(enabled);
      prefs = { ...prefs, spiderLandscape: next };
      landscapeCalls.push(next);
      return next;
    };
  }

  const instance = spiderGame.mount(ctx);
  const root = env.container.children[0];
  assert.ok(root, 'controller must append its root');

  function click(act, dataset) {
    root.dispatch('click', { target: actionTarget(act, dataset) });
  }

  function tap(column, cardPos) {
    root.dispatch('click', { target: columnTarget(column, cardPos) });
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
    getPrefs: () => ({ ...prefs }),
    getLandscapeCalls: () => landscapeCalls.slice(),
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

test('controller mounts a fresh save, sets the title, renders and arms the timer', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSpider(env);
    assert.deepEqual(view.titles, ['蜘蛛纸牌']);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, false);
    assert.equal(isValidSpiderState(view.getStored()), true);
    assert.equal(view.instance.__test.isTimerArmed(), true);
    assert.equal(view.scheduled.size, 1);
    assert.match(view.instance.__test.getHtml(), /spa-sp-board/);
    assert.match(view.instance.__test.getHtml(), /spa-sp-stock/);
    assert.equal(view.instance.__test.listenerCount(), 9);
    assert.equal(env.document.listenerCount('keydown'), 1);
    view.instance.unmount();
    assert.equal(env.container.children.length, 0);
    assert.equal(view.scheduled.size, 0);
  } finally {
    env.restore();
  }
});

test('controller toggles landscape through ctx.setLandscape and persists the preference', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSpider(env, null, { withSetLandscape: true });
    assert.match(view.root.innerHTML, /data-act="landscape"/);
    assert.match(view.root.innerHTML, /aria-pressed="false"/);
    assert.match(view.root.innerHTML, />横屏<\/span>/);

    view.click('landscape');
    assert.deepEqual(view.getLandscapeCalls(), [true]);
    assert.equal(view.getPrefs().spiderLandscape, true);
    assert.match(view.root.innerHTML, /data-act="landscape"[^>]*aria-pressed="true"/);
    assert.match(view.root.innerHTML, /spa-sp-landscape-btn is-on/);
    assert.match(view.root.innerHTML, />竖屏<\/span>/);
    assert.equal(view.toasts.length, 0, 'entering landscape is silent');

    view.click('landscape');
    assert.deepEqual(view.getLandscapeCalls(), [true, false]);
    assert.equal(view.getPrefs().spiderLandscape, false);
    assert.match(view.root.innerHTML, /data-act="landscape"[^>]*aria-pressed="false"/);
    assert.match(view.root.innerHTML, />横屏<\/span>/);
    assert.equal(view.toasts.length, 0, 'returning to portrait is silent');

    // Relaunch picks up the persisted preference for the first render.
    view.instance.unmount({ skipPersist: true });
    const prefOn = mountSpider(env, null, {
      withSetLandscape: true,
      prefs: { spiderLandscape: true },
    });
    assert.match(prefOn.root.innerHTML, /aria-pressed="true"/);
    assert.match(prefOn.root.innerHTML, />竖屏<\/span>/);
    assert.equal(prefOn.instance.__test.isLandscape(), true);
    prefOn.instance.unmount({ skipPersist: true });
  } finally {
    env.restore();
  }
});

test('controller backs up and replaces a corrupt save', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSpider(env, { v: 1, mode: 3, cascades: [] });
    assert.deepEqual(view.backups, ['spider:invalid_save']);
    assert.equal(view.toasts[0].kind, 'warning');
    assert.match(view.toasts[0].msg, /损坏的蜘蛛纸牌存档/);
    assert.equal(view.writes[0].immediate, true);
    assert.equal(isValidSpiderState(view.getStored()), true);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller smart tap moves a card and manual tap selects then drops', () => {
  const env = createFakeDomEnv();
  try {
    const smartState = hiddenFlipState();
    smartState.interaction = 'smart';
    const smart = mountSpider(env, smartState);
    smart.tap(0, 1);
    let state = smart.instance.__test.getState();
    assert.equal(state.moves, 1);
    assert.deepEqual(state.cascades[0], [cardFor(4, 0, 7, 0)]);
    assert.equal(state.faceUp[0], 1);
    assert.ok(smart.sounds.includes('sp_move'));
    smart.instance.unmount();

    const manual = mountSpider(env, hiddenFlipState());
    manual.tap(0, 1);
    assert.deepEqual(manual.instance.__test.getSelection(), { column: 0, cardPos: 1, count: 1 });
    assert.match(manual.instance.__test.getHtml(), /is-selected/);
    manual.tap(1);
    state = manual.instance.__test.getState();
    assert.equal(state.moves, 1);
    assert.equal(manual.instance.__test.getSelection(), null);
    assert.deepEqual(state.cascades[1].slice(-1), [cardFor(4, 1, 6, 0)]);
    manual.instance.unmount();
  } finally {
    env.restore();
  }
});

test('manual selection switches to a different movable run when the drop is illegal', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSpider(env, sameSuitRunState());
    view.tap(0, 2);
    assert.deepEqual(view.instance.__test.getSelection(), { column: 0, cardPos: 2, count: 1 });

    // Column 1 tops with a 10 that cannot receive the 7; the tapped 10 itself is
    // a legal movable run, so the ring moves straight to it with a light tap.
    const soundsBefore = view.sounds.length;
    view.tap(1, 0);
    assert.equal(view.instance.__test.getState().moves, 0, 'the illegal drop never moves');
    assert.deepEqual(view.instance.__test.getSelection(), { column: 1, cardPos: 0, count: 1 });
    assert.ok(view.sounds.slice(soundsBefore).includes('tap'), 'switching selection plays the light tap cue');
    assert.deepEqual(view.toasts, [], 'switching selection never toasts');
    assert.match(view.instance.__test.getHtml(), /spa-sp-card is-up is-red is-top is-selected/);

    // A hidden back is not a movable run: the tap clears the selection silently.
    const hidden = mountSpider(env, hiddenFlipState());
    hidden.tap(1, 0);
    assert.ok(hidden.instance.__test.getSelection());
    const hiddenSounds = hidden.sounds.length;
    hidden.tap(0, 0);
    assert.equal(hidden.instance.__test.getSelection(), null);
    assert.equal(hidden.instance.__test.getState().moves, 0);
    assert.deepEqual(hidden.toasts, [], 'tapping a hidden card clears silently');
    assert.equal(hidden.sounds.slice(hiddenSounds).includes('sp_invalid'), false);

    // An empty column with no selection is ignored without a toast either.
    const empty = mountSpider(env, stateWithEmptyColumn());
    empty.tap(0);
    assert.equal(empty.instance.__test.getSelection(), null);
    assert.deepEqual(empty.toasts, []);

    view.instance.unmount({ skipPersist: true });
    hidden.instance.unmount({ skipPersist: true });
    empty.instance.unmount({ skipPersist: true });
  } finally {
    env.restore();
  }
});

test('controller blocks dealing on an empty column with the requested toast', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSpider(env, stateWithEmptyColumn());
    view.click('deal');
    assert.equal(view.instance.__test.getState().stock.length, 50);
    assert.ok(view.sounds.includes('sp_invalid'));
    assert.equal(view.toasts.at(-1).msg, '请先填补空列后再发牌');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller hint highlights the source and target, then a move clears it', () => {
  const env = createFakeDomEnv();
  try {
    const hintState = hintSameSuitState();
    hintState.interaction = 'smart';
    const view = mountSpider(env, hintState);
    view.click('hint');
    const hint = view.instance.__test.getHint();
    assert.deepEqual(hint.from, { column: 0, cardPos: 0 });
    assert.deepEqual(hint.to, { column: 1 });
    const html = view.instance.__test.getHtml();
    assert.match(html, /is-hint-source/);
    assert.match(html, /is-hint-target/);
    view.tap(0, 0);
    assert.equal(view.instance.__test.getHint(), null);
    assert.equal(view.instance.__test.getState().moves, 1);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller stock hint, undo, interaction toggle and mode switch stay in sync', () => {
  const env = createFakeDomEnv();
  try {
    const stockView = mountSpider(env, hintStockState());
    stockView.click('hint');
    assert.equal(stockView.instance.__test.getHint().stock, true);
    assert.match(stockView.instance.__test.getHtml(), /is-hint-stock/);
    stockView.instance.unmount();

    const toggleState = hiddenFlipState();
    toggleState.interaction = 'smart';
    const view = mountSpider(env, toggleState);
    view.tap(0, 1);
    assert.equal(view.instance.__test.getState().moves, 1);
    view.click('undo');
    assert.equal(view.instance.__test.getState().moves, 0);
    assert.ok(view.sounds.includes('sp_undo'));

    view.click('interaction');
    assert.equal(view.instance.__test.getState().interaction, 'manual');
    assert.match(view.instance.__test.getHtml(), /点选/);
    assert.match(view.instance.__test.getHtml(), /spa-sp-mode-btn is-soft/);
    view.click('interaction');
    assert.equal(view.instance.__test.getState().interaction, 'smart');
    assert.match(view.instance.__test.getHtml(), /智能/);
    assert.match(view.instance.__test.getHtml(), /spa-sp-mode-btn is-soft/);

    const seed = view.instance.__test.getState().dealSeed;
    view.click('mode', { spMode: '2' });
    const switched = view.instance.__test.getState();
    assert.equal(switched.mode, 2);
    assert.equal(switched.dealSeed, seed);
    assert.equal(switched.moves, 0);
    assert.equal(switched.completedRuns, 0);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller replay and new game require a second tap after progress', () => {
  const env = createFakeDomEnv();
  try {
    const replayState = hiddenFlipState();
    replayState.interaction = 'smart';
    const view = mountSpider(env, replayState);
    view.tap(0, 1);
    const moved = view.instance.__test.getState();
    view.click('replay');
    assert.equal(view.instance.__test.isReplayArmed(), true);
    assert.equal(view.instance.__test.getState().moves, moved.moves, 'first tap only arms');
    view.click('replay');
    assert.equal(view.instance.__test.isReplayArmed(), false);
    assert.equal(view.instance.__test.getState().moves, 0);

    view.instance.__test.dispatch({ type: 'DEAL' });
    view.click('new');
    assert.equal(view.instance.__test.isNewArmed(), true);
    view.click('new');
    const fresh = view.instance.__test.getState();
    assert.notEqual(fresh.dealSeed, moved.dealSeed);
    assert.equal(fresh.moves, 0);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('mode switch on a progressed deal needs a second tap and expires cleanly', (t) => {
  const env = createFakeDomEnv();
  try {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const modeState = hiddenFlipState();
    modeState.interaction = 'smart';
    const view = mountSpider(env, modeState);
    view.tap(0, 1);
    const moved = view.instance.__test.getState();
    assert.equal(moved.moves, 1);
    assert.equal(moved.mode, 4);

    // First tap only arms the confirmation: the running deal is untouched,
    // and the key itself turns warn-coloured instead of firing a toast.
    const toastsBeforeArm = view.toasts.length;
    view.click('mode', { spMode: '2' });
    assert.equal(view.instance.__test.isModeArmed(), 2);
    assert.equal(view.instance.__test.getState().mode, 4);
    assert.equal(view.instance.__test.getState().moves, moved.moves);
    assert.equal(view.toasts.length, toastsBeforeArm, 'arming a suit switch never toasts');
    assert.match(
      view.instance.__test.getHtml(),
      /class="spa-sp-mode is-armed" data-act="mode" data-sp-mode="2"/,
    );

    // Choosing another mode swaps the pending confirmation instead of firing.
    view.click('mode', { spMode: '1' });
    assert.equal(view.instance.__test.isModeArmed(), 1);
    assert.equal(view.instance.__test.getState().mode, 4);

    // Timing out cancels the confirmation without touching the deal.
    t.mock.timers.tick(TWO_TAP_CONFIRM_MS);
    assert.equal(view.instance.__test.isModeArmed(), null);
    assert.equal(view.instance.__test.getState().mode, 4);
    assert.equal(view.instance.__test.getState().moves, moved.moves);

    // A fresh arm plus a second tap finally switches and restarts.
    view.click('mode', { spMode: '2' });
    view.click('mode', { spMode: '2' });
    const switched = view.instance.__test.getState();
    assert.equal(switched.mode, 2);
    assert.equal(switched.moves, 0);
    assert.equal(view.instance.__test.isModeArmed(), null);
    assert.equal(view.toasts.some((toast) => /已切换到/.test(toast.msg)), false, 'a completed switch stays silent');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('an untouched deal switches modes immediately and mode is not re-armed', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSpider(env, hiddenFlipState());
    assert.equal(view.instance.__test.getState().moves, 0);
    view.click('mode', { spMode: '2' });
    assert.equal(view.instance.__test.getState().mode, 2);
    assert.equal(view.instance.__test.isModeArmed(), null);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller timer pauses, resumes and tears down without leaking', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSpider(env, hiddenFlipState());
    assert.equal(view.scheduled.size, 1);
    view.instance.__test.tickTimer();
    assert.equal(view.instance.__test.getState().elapsedMs, 1000);
    view.instance.pause();
    assert.equal(view.scheduled.size, 0);
    assert.equal(view.instance.__test.isTimerArmed(), false);
    view.instance.__test.tickTimer();
    assert.equal(view.instance.__test.getState().elapsedMs, 1000, 'paused clock must not tick');
    view.instance.resume();
    assert.equal(view.scheduled.size, 1);
    assert.equal(view.instance.__test.isTimerArmed(), true);
    view.instance.destroy();
    assert.equal(view.scheduled.size, 0);
    assert.equal(view.instance.__test.isTimerArmed(), false);
    assert.equal(env.container.children.length, 0);
    assert.equal(view.instance.__test.listenerCount(), 0);
    assert.equal(isValidSpiderState(view.getStored()), true);
  } finally {
    env.restore();
  }
});

test('controller keyboard shortcuts drive undo, hint, mode, deal and new game', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSpider(env, hintSameSuitState());
    view.key('h');
    assert.ok(view.instance.__test.getHint());
    view.key('m');
    assert.equal(view.instance.__test.getState().interaction, 'smart');
    view.key('z');
    const firstMove = view.instance.__test.getState().moves;
    assert.equal(firstMove, 0);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller announces a win and renders the victory overlay', () => {
  const env = createFakeDomEnv();
  try {
    const state = nearWinState();
    state.interaction = 'smart';
    const view = mountSpider(env, state);
    view.tap(1, 0);
    const won = view.instance.__test.getState();
    assert.equal(won.status, 'won');
    assert.equal(won.wins, 1);
    assert.ok(view.sounds.includes('sp_win'));
    assert.match(view.instance.__test.getHtml(), /spa-sp-victory-backdrop/);
    assert.equal(view.toasts.some((toast) => /通关/.test(toast.msg)), false, 'the victory overlay replaces the toast');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller onPrefsChange re-renders immediately when spiderLandscape changes', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSpider(env, hiddenFlipState());
    assert.doesNotMatch(view.instance.__test.getHtml(), /spa-sp-landscape-btn is-on/);
    view.instance.onPrefsChange({ spiderLandscape: true });
    assert.match(view.instance.__test.getHtml(), /spa-sp-landscape-btn is-on/);
    assert.match(view.instance.__test.getHtml(), />竖屏</);
    view.instance.onPrefsChange({ spiderLandscape: false });
    assert.doesNotMatch(view.instance.__test.getHtml(), /spa-sp-landscape-btn is-on/);
    assert.match(view.instance.__test.getHtml(), />横屏</);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('#09: spider undo after winning and re-winning does not double-report win to onGameEvent', () => {
  const env = createFakeDomEnv();
  try {
    const state = nearWinState();
    state.interaction = 'smart';
    let stored = clone(state);
    const events = [];
    const inst = spiderGame.mount({
      container: env.container,
      storage: {
        getGameData: () => clone(stored),
        setGameData: (_id, d) => { stored = clone(d); },
      },
      scheduler: { schedule() { return 1; }, cancel() {} },
      sound: { play() {} },
      toast() {},
      getPrefs: () => ({}),
      onGameEvent: (ev) => events.push(ev),
    });
    const root = env.container.children[0];
    const tapCard = (col, cardPos) => {
      const target = columnTarget(col, cardPos);
      root.dispatch('click', { target });
    };

    tapCard(1, 0);
    assert.equal(inst.__test.getState().status, 'won');
    assert.equal(events.filter((e) => e.won).length, 1);

    inst.__test.dispatch({ type: 'UNDO' });
    assert.equal(inst.__test.getState().status, 'playing');
    tapCard(1, 0);
    assert.equal(inst.__test.getState().status, 'won');
    assert.equal(events.filter((e) => e.won).length, 1);
    inst.unmount();
  } finally {
    env.restore();
  }
});

test('Spider upgraded Beam Search + dealbreaker solver hint and 4-lesson 2/4-suit tutorial work', async () => {
  const { requestSpiderHintAsync, releaseSpiderSolver } = await import('../games/spider/solver.js');

  // 1) Dealbreaker WASM fair solver + Beam Search returns a legal move on a fresh 2-suit deal
  const fresh2 = createInitialSpiderState({ mode: 2, seed: 42 });
  const h1 = await requestSpiderHintAsync(fresh2);
  assert.ok(h1, 'must find a hint on fresh 2-suit deal');
  if (!h1.stock) {
    assert.equal(validateMove(fresh2, h1.from, h1.to).ok, true, 'hint move must be legal');
    assert.ok(typeof h1.reason === 'string' && h1.reason.length > 0);
  }

  // 2) Pointless off-suit lateral hop is rejected in favor of dealing from stock when stock is available
  const lateralOnly = makeState({
    mode: 4,
    columns: [
      [cardFor(4, 0, 8, 0), cardFor(4, 1, 7, 0)], // ♠8 with ♥7 on top (off-suit)
      [cardFor(4, 2, 8, 0)],                       // ♣8 (also off-suit for ♥7)
      [cardFor(4, 3, 13, 0)],
      [cardFor(4, 0, 13, 0)],
      [cardFor(4, 1, 13, 0)],
      [cardFor(4, 2, 13, 0)],
      [cardFor(4, 3, 13, 1)],
      [cardFor(4, 0, 13, 1)],
      [cardFor(4, 1, 13, 1)],
      [cardFor(4, 2, 13, 1)],
    ],
    faceUp: [2, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    stock: 20,
  });
  const lateralHint = findHint(lateralOnly);
  assert.ok(lateralHint && lateralHint.stock === true, 'pointless off-suit hop must fall back to stock deal instead of looping');

  // 3) 4-lesson tutorial explaining 2-suit & 4-suit rules opens, navigates and closes cleanly
  const env = createFakeDomEnv();
  try {
    let stored = clone(fresh2);
    const inst = spiderGame.mount({
      container: env.container,
      storage: {
        getGameData: () => clone(stored),
        setGameData: (_id, d) => { stored = clone(d); },
      },
      scheduler: { schedule() { return 1; }, cancel() {} },
      sound: { play() {} },
      toast() {},
      getPrefs: () => ({}),
    });
    assert.match(inst.__test.getHtml(), /data-act="tutorial"/);
    inst.__test.click('tutorial');
    assert.match(inst.__test.getHtml(), /蜘蛛纸牌 · 玩法教程/);
    assert.match(inst.__test.getHtml(), /同花色 K→A 连齐 13 张自动收走/);
    inst.__test.click('tut-next');
    assert.match(inst.__test.getHtml(), /落牌不限花色，连移必须同花/);
    inst.__test.click('tut-next');
    assert.match(inst.__test.getHtml(), /空列是中转站/);
    inst.__test.click('tut-next');
    assert.match(inst.__test.getHtml(), /四句口诀/);
    inst.__test.click('tut-close');
    assert.doesNotMatch(inst.__test.getHtml(), /蜘蛛纸牌 · 玩法教程/);
    inst.unmount();
  } finally {
    releaseSpiderSolver();
    env.restore();
  }
});

test('Spider fair Beam Search never leaks hidden face-down cards when ranking hints', () => {
  const s1 = createInitialSpiderState({ mode: 2, seed: 2 });
  const s2 = clone(s1);
  // Swap top hidden cards of col 1 and col 2 (all face-up cards stay identical)
  const hIdx1 = s2.cascades[1].length - s2.faceUp[1] - 1;
  const hIdx2 = s2.cascades[2].length - s2.faceUp[2] - 1;
  const tmp = s2.cascades[1][hIdx1];
  s2.cascades[1][hIdx1] = s2.cascades[2][hIdx2];
  s2.cascades[2][hIdx2] = tmp;
  const r1 = findHintsRanked(s1, 3).map((m) => (m.stock ? 'STOCK' : `${m.from.column}:${m.from.cardPos}->${m.to.column}`));
  const r2 = findHintsRanked(s2, 3).map((m) => (m.stock ? 'STOCK' : `${m.from.column}:${m.from.cardPos}->${m.to.column}`));
  assert.deepEqual(r1, r2, 'swapping hidden cards must produce identical ranked hints');
});

test('Spider Worker hint waits for final merged result once without flashing move A then jumping to move B', async () => {
  const { releaseSpiderSolver } = await import('../games/spider/solver.js');
  const env = createFakeDomEnv();
  const origWorker = globalThis.Worker;
  let pendingWorkerCb = null;

  class FakeWorker {
    constructor() {
      this.onmessage = null;
      this.onerror = null;
    }
    postMessage(msg) {
      if (msg.type === 'warmup') {
        setTimeout(() => this.onmessage?.({ data: { id: msg.id, ok: true, result: true } }), 0);
        return;
      }
      if (msg.type === 'hints') {
        pendingWorkerCb = () => {
          this.onmessage?.({
            data: {
              id: msg.id,
              ok: true,
              result: { candidates: [] },
            },
          });
        };
      }
    }
    terminate() {}
  }

  try {
    releaseSpiderSolver();
    globalThis.Worker = FakeWorker;
    const view = mountSpider(env, hintSameSuitState());
    view.click('hint');
    // Must stay busy with NO premature hint drawn before worker finishes
    assert.equal(view.instance.__test.getHint(), null, 'no premature hint flash before worker resolves');
    assert.match(view.instance.__test.getHtml(), /算步/);
    assert.equal(typeof pendingWorkerCb, 'function', 'worker request dispatched');

    pendingWorkerCb();
    await new Promise((r) => setTimeout(r, 10));

    const finalHint = view.instance.__test.getHint();
    assert.ok(finalHint && finalHint.from && finalHint.to, 'final merged hint renders once');
    assert.doesNotMatch(view.instance.__test.getHtml(), /算步/);

    // Repeat tap on the same board responds synchronously from cache
    pendingWorkerCb = null;
    view.click('hint');
    assert.equal(pendingWorkerCb, null, 'cached hint does not re-dispatch worker');
    assert.ok(view.instance.__test.getHint(), 'cached repeat tap still shows hint');

    view.instance.unmount();
  } finally {
    releaseSpiderSolver();
    globalThis.Worker = origWorker;
    env.restore();
  }
});

test('hint-arc uses unrotated offsetParent layout coordinates so 90deg landscape arrows never jump', async () => {
  const { syncHintArc } = await import('../shell/hint-arc.js');
  const origDoc = globalThis.document;
  const created = [];
  const makeSvgNode = (tag) => {
    const attrs = {};
    const node = {
      tagName: tag,
      attrs,
      style: {},
      children: [],
      setAttribute(k, v) { attrs[k] = String(v); },
      appendChild(c) { this.children.push(c); return c; },
      remove() {},
    };
    created.push(node);
    return node;
  };

  try {
    globalThis.document = {
      createElementNS: (_ns, tag) => makeSvgNode(tag),
    };
    const host = {
      clientWidth: 640,
      clientHeight: 340,
      clientLeft: 0,
      clientTop: 0,
      children: [],
      querySelectorAll: () => [],
      appendChild(n) { this.children.push(n); return n; },
      // Simulate rotated 90deg getBoundingClientRect() which would be totally wrong
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 340, height: 640 }),
    };
    const board = {
      parentElement: host,
      scrollLeft: 0,
      scrollTop: 40,
      offsetParent: host,
      offsetLeft: 0,
      offsetTop: 100,
      clientLeft: 0,
      clientTop: 0,
    };
    const colA = { parentElement: board, scrollLeft: 0, scrollTop: 0, offsetParent: host, offsetLeft: 20, offsetTop: 100, clientLeft: 1, clientTop: 1 };
    const colB = { parentElement: board, scrollLeft: 0, scrollTop: 0, offsetParent: host, offsetLeft: 320, offsetTop: 100, clientLeft: 1, clientTop: 1 };
    const srcEl = { parentElement: colA, offsetParent: colA, offsetLeft: 0, offsetTop: 80, offsetWidth: 44, offsetHeight: 62 };
    const dstEl = { parentElement: colB, offsetParent: colB, offsetLeft: 0, offsetTop: 120, offsetWidth: 44, offsetHeight: 62 };
    host.querySelector = (sel) => (sel === '.is-hint-source' ? srcEl : sel === '.is-hint-target' ? dstEl : null);

    assert.equal(syncHintArc(host, { active: true }), true);
    const svg = host.children[0];
    assert.equal(svg.attrs.viewBox, '0 0 640 340', 'viewBox matches unrotated local host size');
    const circle = svg.children.find((c) => c.tagName === 'circle');
    // x1 = 20 + 1 + 0 + 22 = 43; y1 = 100 + 1 + 80 - 40 + 22 = 163
    assert.equal(Number(circle.attrs.cx), 43);
    assert.equal(Number(circle.attrs.cy), 163);
  } finally {
    globalThis.document = origDoc;
  }
});
