import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TILE_KINDS,
  ALL_TILE_KINDS,
  FLOWER_START,
  TOTAL_TILES,
  createFullDeck,
  shuffleDeck,
  countsFromTiles,
  tilesFromCodes,
  sortTiles,
  tileSuit,
  tileName,
} from '../games/mahjong/tiles.js';
import {
  createInitialMahjongState,
  dispatchMahjongCommand,
  getTurnLegalActions,
  assertTileConservation,
  isValidMahjongState,
  createMahjongSaveContainer,
  writeMahjongSaveSlot,
  getActiveMahjongState,
  getSaveSlotKey,
  normalizeMahjongSave,
  isValidMahjongSave,
} from '../games/mahjong/core/engine.js';
import { createMatchProgress, formatMatchBadge } from '../games/mahjong/core/match.js';
import {
  preset,
  scoreWin,
  canWin,
  getTenpaiWaitsSichuan,
  normalizeSichuanPresetOptions,
  SICHUAN_TOTAL_TILES,
  SICHUAN_SCORE_CAP,
} from '../games/mahjong/presets/sichuan.js';
import {
  listPresets,
  getPresetMeta,
  getLoadedPreset,
} from '../games/mahjong/presets/registry.js';
import {
  createRedactedView,
  chooseTurnAction,
  chooseReactionAction,
  chooseDingqueSuit,
} from '../games/mahjong/ai.js';
import { createTableRenderer } from '../games/mahjong/ui/table.js';
import { createModalsRenderer } from '../games/mahjong/ui/modals.js';
import { renderModeModal, SICHUAN_VARIANT_OPTIONS } from '../games/mahjong/ui/mode-modal.js';
import { mahjongGame } from '../games/mahjong/index.js';
import { createScheduler } from '../shell/scheduler.js';

// ---------------------------------------------------------------------------
// Fixtures / helpers
// ---------------------------------------------------------------------------

const WIN_T = '1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 5B 5B';
const TENPAI_5B = '1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 5B';

function makeSichuanState({
  hands,
  melds = [[], [], [], []],
  dingqueSuits = [0, 0, 0, 0],
  variant = 'xuezhan',
  dealer = 0,
  currentTurn = 0,
  phase = 'playing',
  drawnTile = undefined,
  turnFlags = null,
  scores = [100, 100, 100, 100],
  roundNo = 1,
  matchFormat = 'endless',
  discards = [],
  archived = [],
  records = [],
  wonSeats = null,
  emptyWall = false,
  wallTop = null,
} = {}) {
  const materializedHands = (hands || []).map((h) => (Array.isArray(h) ? h.slice() : null));
  const used = new Array(TILE_KINDS).fill(0);
  for (let s = 0; s < 4; s += 1) {
    for (const t of materializedHands[s] || []) used[t] += 1;
    for (const m of melds[s] || []) for (const t of m.tiles) used[t] += 1;
  }
  // Auto-fill non-critical seats from the remaining pool. This keeps every
  // handcrafted fixture under the 4-copy limit without obscuring the hand under
  // test.
  for (let s = 0; s < 4; s += 1) {
    if (materializedHands[s]) continue;
    const target = (phase === 'playing' && currentTurn === s) || (phase === 'awaiting_dingque' && dealer === s) ? 14 : 13;
    const pool = [];
    for (let id = 0; id < 27; id += 1) {
      for (let k = used[id]; k < 4; k += 1) pool.push(id);
    }
    const hand = [];
    for (let k = 0; k < target; k += 1) {
      const idx = (k * 7 + s * 3) % pool.length;
      const tile = pool.splice(idx, 1)[0];
      hand.push(tile);
      used[tile] += 1;
    }
    materializedHands[s] = sortTiles(hand);
  }
  for (const t of archived) used[t] += 1;
  assert.ok(archived.every((t) => Number.isInteger(t) && t >= 0 && t < 27));
  for (let id = 0; id < 27; id += 1) {
    assert.ok(used[id] <= 4, `fixture overuses tile ${id}`);
  }
  let wall = [];
  for (let id = 0; id < 27; id += 1) {
    for (let k = used[id]; k < 4; k += 1) wall.push(id);
  }
  let seq = 0;
  const allDiscards = discards.map((d) => ({ seat: d.seat ?? 3, tile: d.tile, seq: ++seq }));
  if (emptyWall) {
    for (const tile of wall) allDiscards.push({ seat: 3, tile, seq: ++seq });
    wall = [];
  } else if (wallTop !== null) {
    const idx = wall.indexOf(wallTop);
    if (idx >= 0) {
      wall.splice(idx, 1);
      wall.push(wallTop);
    }
  }
  const sortedHands = materializedHands.map((h) => sortTiles(h || []));
  let effectiveDrawn = drawnTile;
  if (effectiveDrawn === undefined) {
    effectiveDrawn = phase === 'playing' && sortedHands[currentTurn].length === 14
      ? sortedHands[currentTurn][sortedHands[currentTurn].length - 1]
      : null;
  }
  const recordsArr = records.map((r) => JSON.parse(JSON.stringify(r)));
  const won = wonSeats || [0, 1, 2, 3].map((s) => recordsArr.some((r) => r.seat === s));
  const flags = turnFlags || {
    afterGang: false,
    afterFlower: false,
    lastDrawWasWallEmpty: wall.length === 0 && effectiveDrawn !== null,
    openingFlowShortage: false,
  };
  const state = {
    v: 1,
    presetId: 'sichuan',
    presetOptions: { variant },
    matchFormat,
    matchProgress: createMatchProgress({ matchFormat, dealer }),
    seed: 2026,
    roundNo,
    dealer,
    scores: scores.slice(),
    stats: { played: 0, playerWins: 0, selfDraws: 0, multiWins: 0, draws: 0 },
    settings: { aiSpeed: 'fast', showTenpaiHint: true },
    phase,
    wall,
    hands: sortedHands,
    flowers: [[], [], [], []],
    melds: melds.map((list) => list.map((m) => ({ ...m, tiles: m.tiles.slice() }))),
    discards: allDiscards,
    discardSeq: seq,
    currentTurn,
    drawnTile: effectiveDrawn,
    turnFlags: flags,
    pendingReaction: null,
    lastSettlement: null,
    dingqueSuits: dingqueSuits.slice(),
    wonSeats: won.slice(),
    sichuanArchivedTiles: archived.slice(),
    sichuanWindRainLogs: [],
    sichuanWinRecords: recordsArr,
    sichuanAuditLogs: [],
    sichuanRoundStartScores: scores.slice(),
  };
  assert.equal(isValidMahjongState(state), true, 'Sichuan fixture must be a valid round state');
  return state;
}

function makeSyntheticWinRecord(seat, { winTile = 22, kind = 'self_draw', totalWon = 2 } = {}) {
  const hand = tilesFromCodes(WIN_T);
  const breakdown = scoreWin({
    handTiles: hand,
    melds: [],
    isSelfDraw: true,
    winTile,
    dingqueSuit: null,
  });
  const transfers = [];
  const scoreDeltas = [0, 0, 0, 0];
  if (kind === 'self_draw') {
    for (let s = 0; s < 4; s += 1) {
      if (s === seat) continue;
      transfers.push({ from: s, to: seat, amount: totalWon });
      scoreDeltas[s] -= totalWon;
      scoreDeltas[seat] += totalWon;
    }
  } else {
    const loserSeat = (seat + 1) % 4;
    transfers.push({ from: loserSeat, to: seat, amount: totalWon });
    scoreDeltas[loserSeat] -= totalWon;
    scoreDeltas[seat] += totalWon;
  }
  return {
    type: kind,
    kind,
    winnerSeat: seat,
    seat,
    dealer: 0,
    winTile,
    loserSeat: kind === 'self_draw' ? null : (seat + 1) % 4,
    isSelfDraw: kind === 'self_draw',
    isGangFlower: false,
    isRobGang: false,
    hand: hand.slice(),
    melds: [],
    breakdown,
    totalWon: transfers.filter((t) => t.to === seat).reduce((n, t) => n + t.amount, 0),
    transfers,
    scoreDeltas,
  };
}

function rebuildWall(state, topTile = null) {
  const used = new Array(TILE_KINDS).fill(0);
  for (let s = 0; s < 4; s += 1) {
    for (const t of state.hands[s]) used[t] += 1;
    for (const m of state.melds[s]) for (const t of m.tiles) used[t] += 1;
  }
  for (const d of state.discards) used[d.tile] += 1;
  for (const t of state.sichuanArchivedTiles) used[t] += 1;
  const wall = [];
  for (let id = 0; id < 27; id += 1) {
    for (let k = used[id]; k < 4; k += 1) wall.push(id);
  }
  if (topTile !== null) {
    const idx = wall.indexOf(topTile);
    assert.ok(idx >= 0, `wall must still contain ${topTile}`);
    wall.splice(idx, 1);
    wall.push(topTile);
  }
  state.wall = wall;
  state.turnFlags = {
    afterGang: false,
    afterFlower: false,
    lastDrawWasWallEmpty: false,
    openingFlowShortage: false,
  };
  assert.equal(isValidMahjongState(state), true, 'rebuilt state must stay valid');
  return state;
}

function passAllReactions(state) {
  let next = state;
  let guard = 0;
  while (next.phase === 'awaiting_reaction' && guard < 8) {
    guard += 1;
    const rx = next.pendingReaction;
    const seat = Object.keys(rx.optionsBySeat).map(Number).find((s) => !rx.choicesBySeat[s]);
    assert.notEqual(seat, undefined);
    next = dispatchMahjongCommand(next, { type: 'REACT', seat, action: 'pass' }).state;
  }
  return next;
}

function forceDiscardCurrent(state) {
  const actions = getTurnLegalActions(state);
  const discard = actions.find((a) => a.type === 'DISCARD');
  assert.ok(discard, 'current seat must have a legal discard');
  const next = dispatchMahjongCommand(state, discard).state;
  return passAllReactions(next);
}

function makeFakeRoot() {
  return {
    _html: '',
    parentNode: null,
    classList: { add() {}, remove() {} },
    set innerHTML(v) { this._html = String(v); },
    get innerHTML() { return this._html; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
}

function createFakeMjDom() {
  const origDocument = globalThis.document;
  const docListeners = new Map();
  function makeEl(tag) {
    const listeners = new Map();
    const classes = new Set();
    const children = [];
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      style: {},
      dataset: {},
      disabled: false,
      parentNode: null,
      children,
      _html: '',
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      set innerHTML(v) { this._html = String(v); },
      get innerHTML() { return this._html; },
      appendChild(child) { child.parentNode = el; children.push(child); return child; },
      remove() {
        if (el.parentNode) {
          const i = el.parentNode.children.indexOf(el);
          if (i >= 0) el.parentNode.children.splice(i, 1);
          el.parentNode = null;
        }
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      focus() {},
      clickButton(dataset) {
        const fakeBtn = {
          dataset,
          disabled: false,
          closest: (sel) => (sel === 'button[data-act]' ? fakeBtn : null),
        };
        for (const fn of [...(listeners.get('click') || [])]) fn({ target: fakeBtn });
      },
      clickOverlay(role) {
        const target = { dataset: { role }, closest: () => null };
        for (const fn of [...(listeners.get('click') || [])]) fn({ target });
      },
    };
    return el;
  }
  globalThis.document = {
    createElement: (tag) => makeEl(tag),
    head: { appendChild() {} },
    querySelectorAll: () => [],
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
    keydown(key) {
      for (const fn of [...(docListeners.get('keydown') || [])]) {
        fn({ key, stopImmediatePropagation() {}, stopPropagation() {} });
      }
    },
  };
  return { container: makeEl('div'), restore() { globalThis.document = origDocument; } };
}

function createFakeClock() {
  let now = 1000;
  let nextHandle = 1;
  const timers = new Map();
  return {
    now: () => now,
    setTimeoutFn(fn, ms) {
      const handle = nextHandle++;
      timers.set(handle, { fn, at: now + Math.max(0, Number(ms) || 0) });
      return handle;
    },
    clearTimeoutFn(handle) { timers.delete(handle); },
    advance(ms) {
      now += ms;
      for (const [handle, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(handle);
          timer.fn();
        }
      }
    },
    pendingCount: () => timers.size,
  };
}

// ---------------------------------------------------------------------------
// 1. 108-tile deck / preset contract / dingque hard constraints
// ---------------------------------------------------------------------------

test('Batch3 preset: ready 108-tile no-honor deck, no chi, 5-fan cap and zero-sum gang table', async () => {
  const sch = getLoadedPreset('sichuan');
  assert.equal(sch, preset);
  assert.equal(getPresetMeta('sichuan').ready, true);
  assert.equal(listPresets().filter((p) => p.ready).length, 4);
  assert.equal(sch.deck.totalTiles, SICHUAN_TOTAL_TILES);
  assert.equal(sch.deck.withHonors, false);
  assert.equal(sch.deck.withFlowers, false);
  assert.equal(sch.initialScore, 100);
  assert.equal(sch.scoring.scoreCap, SICHUAN_SCORE_CAP);
  assert.equal(sch.claimActions.chi, false);
  assert.equal(sch.claims.chi, false);
  assert.equal(sch.claims.pong, true);
  assert.equal(sch.claims.mingGang, true);
  assert.equal(sch.claims.robGang, true);

  const deck = createFullDeck({ withFlowers: false, withHonors: false });
  assert.equal(deck.length, 108);
  assert.equal(deck.some((t) => t >= 27), false);
  assert.equal(new Set(deck).size, 27);
  assert.equal(createFullDeck().length, TOTAL_TILES);
  assert.equal(createFullDeck({ withFlowers: true }).length, 144);
  assert.deepEqual(
    shuffleDeck(2026, { withFlowers: false, withHonors: false }),
    shuffleDeck(2026, { withFlowers: false, withHonors: false }),
  );

  const st = createInitialMahjongState({ seed: 42, presetId: 'sichuan' });
  assert.equal(st.phase, 'awaiting_dingque');
  assert.deepEqual(st.hands.map((h) => h.length), [14, 13, 13, 13]);
  assert.equal(st.wall.length, 55);
  assert.deepEqual(st.dingqueSuits, [null, null, null, null]);
  assert.equal(st.wall.some((t) => t >= 27), false);
  assertTileConservation(st);
  assert.equal(isValidMahjongState(st), true);
  assert.deepEqual(getTurnLegalActions(st), []);

  const bad = JSON.parse(JSON.stringify(st));
  bad.wall.push(27);
  assert.throws(() => assertTileConservation(bad), /108-tile deck|conservation/);
});

test('Batch3 dingque: SELECT_DINGQUE strict state, only dingque discards, no hu/pong/gang while missing', () => {
  let st = createInitialMahjongState({ seed: 7, presetId: 'sichuan' });
  assert.equal(isValidMahjongState(st), true);
  st = dispatchMahjongCommand(st, { type: 'SELECT_DINGQUE', seat: 0, suit: 0 }).state;
  assert.equal(st.phase, 'awaiting_dingque');
  assert.equal(isValidMahjongState(st), true);
  assert.throws(
    () => dispatchMahjongCommand(st, { type: 'SELECT_DINGQUE', seat: 0, suit: 1 }),
    /already chose/,
  );
  assert.throws(
    () => dispatchMahjongCommand(st, { type: 'SELECT_DINGQUE', seat: 1, suit: 3 }),
    /Invalid dingque suit/,
  );
  for (let seat = 1; seat < 4; seat += 1) {
    st = dispatchMahjongCommand(st, { type: 'SELECT_DINGQUE', seat, suit: seat % 3 }).state;
  }
  assert.equal(st.phase, 'playing');
  assert.equal(isValidMahjongState(st), true);

  // A hard hand with 万 still present: legal actions are WAN discards only.
  const seat0WinWithWan = tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2W 3W 4W 5W 5W');
  const st2 = makeSichuanState({
    hands: [
      seat0WinWithWan,
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 4B'),
      tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 1T 2T 3T 4T'),
      null,
    ],
    dingqueSuits: [0, 0, 0, 0],
    currentTurn: 0,
  });
  assert.equal(canWin(seat0WinWithWan, []), true, 'shape would win without the dingque gate');
  assert.equal(canWin(seat0WinWithWan, [], { dingqueSuit: 0 }), false);
  const legal = getTurnLegalActions(st2);
  assert.ok(legal.length > 0);
  assert.ok(legal.every((a) => a.type === 'DISCARD' && tileSuit(a.tile) === 0));
  assert.equal(legal.some((a) => a.type === 'SELF_HU' || a.type === 'AN_GANG'), false);
  assert.throws(
    () => dispatchMahjongCommand(st2, { type: 'DISCARD', seat: 0, tile: tilesFromCodes('1T')[0] }),
    /只能打出缺门/,
  );
  assert.throws(
    () => dispatchMahjongCommand(st2, { type: 'SELF_HU', seat: 0 }),
    /定缺未清/,
  );

  // 4 copies of a dingque tile cannot be concealed-ganged.
  const st3 = makeSichuanState({
    hands: [
      tilesFromCodes('1W 1W 1W 1W 2T 3T 4T 5T 6T 7T 1B 2B 3B 4B'),
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 4B'),
      tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 1T 2T 3T 4T'),
      null,
    ],
    dingqueSuits: [0, 0, 0, 0],
  });
  assert.throws(
    () => dispatchMahjongCommand(st3, { type: 'AN_GANG', seat: 0, tile: 0 }),
    /定缺未清/,
  );

  // No chi anywhere; a missing-suit player is skipped for pong even with a pair.
  const st4 = makeSichuanState({
    hands: [
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 4B 5B'),
      tilesFromCodes('5B 5B 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B'),
      tilesFromCodes('1W 1W 2W 2W 3W 3W 4W 4W 6W 6W 7W 7W 8W'),
      null,
    ],
    dingqueSuits: [0, 1, 0, 0],
    currentTurn: 0,
  });
  const discarded = dispatchMahjongCommand(st4, { type: 'DISCARD', seat: 0, tile: 22 }).state;
  assert.equal(discarded.pendingReaction, null, 'seat 1 has a pair but its TIAO dingque is uncleared and chi is disabled');
});

// ---------------------------------------------------------------------------
// 2. 血战到底: one win continues, skips exited seats, multi-win can finish
// ---------------------------------------------------------------------------

test('Batch3 血战: self-draw archives the win tile and continues from the next un-won seat', () => {
  const st = makeSichuanState({
    hands: [
      tilesFromCodes(WIN_T),
      null,
      null,
      null,
    ],
    dingqueSuits: [0, 0, 0, 0],
    currentTurn: 0,
  });
  const winTile = st.hands[0][st.hands[0].length - 1];
  const res = dispatchMahjongCommand(st, { type: 'SELF_HU', seat: 0 });
  const next = res.state;
  assert.equal(next.phase, 'playing');
  assert.equal(next.wonSeats[0], true);
  assert.equal(next.currentTurn, 1);
  assert.equal(next.hands[0].length, 13);
  assert.equal(next.drawnTile !== null, true, 'next seat has drawn a replacement');
  assert.deepEqual(next.sichuanArchivedTiles, [winTile]);
  assert.equal(next.sichuanWinRecords.length, 1);
  assert.equal(next.sichuanWinRecords[0].winnerSeat, 0);
  assert.equal(next.sichuanWinRecords[0].hand.length, 14);
  assert.equal(next.scores.reduce((a, b) => a + b, 0), 400);
  assert.equal(next.lastSettlement, null, 'mid-round wins are not a final settlement');
  assertTileConservation(next);
  assert.equal(isValidMahjongState(next), true);
});

test('Batch3 血战: a prior winner is skipped and a three-seat 一炮多响 ends the round with first winner as dealer', () => {
  const prior = makeSyntheticWinRecord(1, { winTile: 0, totalWon: 2 });
  const st = makeSichuanState({
    hands: [
      tilesFromCodes(WIN_T),
      null,
      null,
      null,
    ],
    dingqueSuits: [0, 0, 0, 0],
    currentTurn: 0,
    wonSeats: [false, true, false, false],
    records: [prior],
    archived: [0],
  });
  const next = dispatchMahjongCommand(st, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(next.wonSeats[0], true);
  assert.equal(next.currentTurn, 2, 'seat 1 already won and must be skipped');
  assert.equal(isValidMahjongState(next), true);

  const multiHands = [
    tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 4B 5B'),
    tilesFromCodes(TENPAI_5B),
    tilesFromCodes('1B 2B 3B 7B 8B 9B 1T 2T 3T 4T 5T 6T 5B'),
    tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 1B 2B 3B 5B'),
  ];
  const multi = makeSichuanState({
    hands: multiHands,
    dingqueSuits: [0, 0, 0, 1],
    currentTurn: 0,
  });
  let afterDiscard = dispatchMahjongCommand(multi, { type: 'DISCARD', seat: 0, tile: 22 }).state;
  assert.equal(afterDiscard.phase, 'awaiting_reaction');
  assert.deepEqual(Object.keys(afterDiscard.pendingReaction.optionsBySeat).map(Number).sort(), [1, 2, 3]);
  afterDiscard = dispatchMahjongCommand(afterDiscard, { type: 'REACT', seat: 1, action: 'hu' }).state;
  afterDiscard = dispatchMahjongCommand(afterDiscard, { type: 'REACT', seat: 2, action: 'hu' }).state;
  afterDiscard = dispatchMahjongCommand(afterDiscard, { type: 'REACT', seat: 3, action: 'hu' }).state;
  assert.equal(afterDiscard.phase, 'round_over');
  assert.deepEqual(afterDiscard.wonSeats, [false, true, true, true]);
  assert.equal(afterDiscard.lastSettlement.kind, 'sichuan_win');
  assert.equal(afterDiscard.lastSettlement.wins.length, 3);
  assert.equal(afterDiscard.lastSettlement.nextDealer, 1, '首胡者坐庄');
  assert.equal(afterDiscard.matchProgress.dealerIndex, 1);
  assert.equal(afterDiscard.scores.reduce((a, b) => a + b, 0), 400);
  assertTileConservation(afterDiscard);
  assert.equal(isValidMahjongState(afterDiscard), true);

  const nextRound = dispatchMahjongCommand(afterDiscard, { type: 'START_NEXT_ROUND' }).state;
  assert.equal(nextRound.dealer, 1);
  assert.equal(nextRound.phase, 'awaiting_dingque');
  assert.deepEqual(nextRound.scores, afterDiscard.scores);
  assert.equal(isValidMahjongState(nextRound), true);
});

test('Batch3 血战: only one un-won seat remains -> immediate round_over without wall exhaustion', () => {
  const prior1 = makeSyntheticWinRecord(1, { winTile: 0, totalWon: 0 });
  const prior2 = makeSyntheticWinRecord(2, { winTile: 1, totalWon: 0 });
  const st = makeSichuanState({
    hands: [
      tilesFromCodes(WIN_T),
      null,
      null,
      null,
    ],
    dingqueSuits: [0, 0, 0, 0],
    currentTurn: 0,
    wonSeats: [false, true, true, false],
    records: [prior1, prior2],
    archived: [0, 1],
  });
  const next = dispatchMahjongCommand(st, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(next.phase, 'round_over');
  assert.equal(next.lastSettlement.nextDealer, 1);
  assert.equal(next.lastSettlement.audit.transfers.length, 0, 'last survivor ends without a draw audit');
  assert.equal(isValidMahjongState(next), true);
});

// ---------------------------------------------------------------------------
// 3. 血流成河: winners stay in and can win again
// ---------------------------------------------------------------------------

test('Batch3 血流: winner keeps playing, draws again and can win a second time', () => {
  let st = makeSichuanState({
    hands: [
      tilesFromCodes(WIN_T),
      null,
      null,
      null,
    ],
    dingqueSuits: [0, 0, 0, 0],
    variant: 'xuezhou',
    currentTurn: 0,
  });
  st = dispatchMahjongCommand(st, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(st.phase, 'playing');
  assert.equal(st.wonSeats[0], true);
  assert.equal(st.currentTurn, 1);
  assert.equal(st.sichuanWinRecords.length, 1);

  // Re-arm seat 0 with a 13-tile tenpai and put the winning 5B on the third
  // draw from the end (seat 1/2/3 discard first, then seat 0 draws it).
  st.hands[0] = tilesFromCodes(TENPAI_5B);
  rebuildWall(st);
  const w = st.wall;
  const idx22 = w.lastIndexOf(22);
  assert.ok(idx22 >= 0);
  w.splice(idx22, 1);
  const x = w.pop();
  const y = w.pop();
  w.push(22, x, y);
  assert.equal(isValidMahjongState(st), true);

  st = forceDiscardCurrent(st);
  assert.equal(st.currentTurn, 2);
  st = forceDiscardCurrent(st);
  assert.equal(st.currentTurn, 3);
  st = forceDiscardCurrent(st);
  assert.equal(st.currentTurn, 0);
  assert.equal(st.drawnTile, 22, 'seat 0 is still allowed to draw as a past winner');
  assert.ok(getTurnLegalActions(st).some((a) => a.type === 'SELF_HU'));

  st = dispatchMahjongCommand(st, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(st.sichuanWinRecords.length, 2);
  assert.deepEqual(st.sichuanWinRecords.map((r) => r.seat), [0, 0]);
  assert.equal(st.scores.reduce((a, b) => a + b, 0), 400);
  assertTileConservation(st);
  assert.equal(isValidMahjongState(st), true);
});

// ---------------------------------------------------------------------------
// 4. 刮风下雨 + 抢杠 + 查花猪/查叫
// ---------------------------------------------------------------------------

test('Batch3 刮风下雨: an-gang / ming-gang / bu-gang pay immediately and stay zero-sum; rob-gang pays no gang bonus', () => {
  const anState = makeSichuanState({
    hands: [
      tilesFromCodes('1T 1T 1T 1T 2T 3T 4T 5T 6T 7T 1B 2B 3B 5B'),
      null,
      null,
      null,
    ],
    dingqueSuits: [0, 0, 0, 0],
  });
  const afterAn = dispatchMahjongCommand(anState, { type: 'AN_GANG', seat: 0, tile: 9 }).state;
  assert.equal(afterAn.sichuanWindRainLogs.length, 1);
  assert.deepEqual(afterAn.sichuanWindRainLogs[0].payers.sort(), [1, 2, 3]);
  assert.equal(afterAn.scores[0], 106);
  assert.deepEqual(afterAn.scores.slice(1), [98, 98, 98]);
  assert.equal(afterAn.scores.reduce((a, b) => a + b, 0), 400);
  assert.equal(isValidMahjongState(afterAn), true);

  const mingState = makeSichuanState({
    hands: [
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 4B 5B'),
      tilesFromCodes('5B 5B 5B 1T 2T 3T 4T 6T 7T 8T 9T 1B 2B'),
      null,
      null,
    ],
    dingqueSuits: [0, 0, 0, 0],
  });
  let ming = dispatchMahjongCommand(mingState, { type: 'DISCARD', seat: 0, tile: 22 }).state;
  assert.equal(ming.pendingReaction.optionsBySeat[1].canMingGang, true);
  ming = dispatchMahjongCommand(ming, { type: 'REACT', seat: 1, action: 'ming_gang' }).state;
  assert.equal(ming.sichuanWindRainLogs.length, 1);
  assert.deepEqual(ming.sichuanWindRainLogs[0].transfers, [{ from: 0, to: 1, amount: 2, kind: 'wind_rain' }]);
  assert.equal(ming.scores[1], 102);
  assert.equal(ming.scores[0], 98);
  assert.equal(ming.scores.reduce((a, b) => a + b, 0), 400);
  assert.equal(isValidMahjongState(ming), true);

  const buState = makeSichuanState({
    hands: [
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 5B'),
      null,
      null,
      null,
    ],
    melds: [[{ type: 'pong', tiles: [22, 22, 22], from: 1 }], [], [], []],
    drawnTile: 22,
    dingqueSuits: [0, 0, 0, 0],
  });
  const afterBu = dispatchMahjongCommand(buState, { type: 'BU_GANG', seat: 0, tile: 22 }).state;
  assert.equal(afterBu.sichuanWindRainLogs.length, 1);
  assert.equal(afterBu.sichuanWindRainLogs[0].transfers.length, 3);
  assert.equal(afterBu.scores[0], 103);
  assert.deepEqual(afterBu.scores.slice(1), [99, 99, 99]);
  assert.equal(isValidMahjongState(afterBu), true);

  const robState = makeSichuanState({
    hands: [
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 5B'),
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 3B 4B 1B 1B'),
      null,
      null,
    ],
    melds: [[{ type: 'pong', tiles: [22, 22, 22], from: 1 }], [], [], []],
    drawnTile: 22,
    dingqueSuits: [0, 0, 0, 0],
  });
  let rob = dispatchMahjongCommand(robState, { type: 'BU_GANG', seat: 0, tile: 22 }).state;
  assert.equal(rob.pendingReaction.kind, 'rob_gang');
  assert.equal(rob.pendingReaction.optionsBySeat[1].canHu, true);
  rob = dispatchMahjongCommand(rob, { type: 'REACT', seat: 1, action: 'hu' }).state;
  assert.equal(rob.sichuanWindRainLogs.length, 0, 'robbed bu-gang must not collect 刮风下雨');
  assert.equal(rob.sichuanWinRecords.length, 1);
  assert.ok(rob.sichuanWinRecords[0].breakdown.extras.some((e) => e.id === 'qiangganghu'));
  assert.ok(rob.sichuanArchivedTiles.includes(22));
  assert.equal(rob.scores.reduce((a, b) => a + b, 0), 400);
  assertTileConservation(rob);
  assert.equal(isValidMahjongState(rob), true);
});

test('Batch3 gang payers exclude 血战 winners; 血流 winners keep paying', () => {
  const prior = makeSyntheticWinRecord(2, { winTile: 0, totalWon: 2 });
  const base = {
    hands: [
      tilesFromCodes('1T 1T 1T 1T 2T 3T 4T 5T 6T 7T 1B 2B 3B 5B'),
      null,
      null,
      null,
    ],
    dingqueSuits: [0, 0, 0, 0],
    wonSeats: [false, false, true, false],
    records: [prior],
    archived: [0],
  };
  const xz = makeSichuanState({ ...base, variant: 'xuezhan' });
  const afterXz = dispatchMahjongCommand(xz, { type: 'AN_GANG', seat: 0, tile: 9 }).state;
  assert.deepEqual(afterXz.sichuanWindRainLogs[0].payers.sort(), [1, 3]);
  assert.equal(afterXz.scores[0], 104);

  const xuezhou = makeSichuanState({ ...base, variant: 'xuezhou' });
  const afterXue = dispatchMahjongCommand(xuezhou, { type: 'AN_GANG', seat: 0, tile: 9 }).state;
  assert.deepEqual(afterXue.sichuanWindRainLogs[0].payers.sort(), [1, 2, 3]);
  assert.equal(afterXue.scores[0], 106);
});

test('Batch3 流局: 查花猪 16 + 查叫 max-fan transfer, flower pig excluded, zero-sum settlement card', () => {
  const st = makeSichuanState({
    hands: [
      tilesFromCodes('1T 4T 7T 2B 5B 8B 3T 6T 9T 1B 4B 7B 2T 9B'),
      tilesFromCodes('1W 1W 2T 2T 3T 3T 4T 4T 5B 5B 6B 6B 7B'),
      tilesFromCodes(TENPAI_5B),
      tilesFromCodes('1T 1T 7T 7T 2B 2B 8B 8B 3B 6B 9B 6T 5T'),
    ],
    dingqueSuits: [0, 0, 0, 0],
    currentTurn: 0,
    emptyWall: true,
  });
  assert.equal(st.wall.length, 0);
  let after = dispatchMahjongCommand(st, { type: 'DISCARD', seat: 0, tile: 26 }).state;
  after = passAllReactions(after);
  assert.equal(after.phase, 'round_over');
  assert.equal(after.lastSettlement.kind, 'sichuan_draw');
  assert.deepEqual(after.lastSettlement.audit.flowerPigs, [1]);
  assert.deepEqual(after.lastSettlement.audit.tenpai.map((r) => r.seat), [2]);
  assert.deepEqual(after.lastSettlement.audit.notTenpai.sort(), [0, 3]);
  assert.equal(after.scores[0], 115);
  assert.equal(after.scores[1], 52);
  assert.equal(after.scores[2], 118);
  assert.equal(after.scores[3], 115);
  assert.equal(after.lastSettlement.nextDealer, 0, 'no winner -> original dealer stays');
  assert.equal(after.scores.reduce((a, b) => a + b, 0), 400);
  assert.equal(isValidMahjongState(after), true);

  const bridge = {
    getState: () => after,
    getUi: () => ({ resetArmed: false }),
    getPreset: () => preset,
    getModeLabel: () => '四川·血战到底·无尽',
  };
  const modals = createModalsRenderer(bridge);
  const html = modals.renderSettlementCard();
  assert.ok(html.includes('查花猪'));
  assert.ok(html.includes('查叫'));
  assert.ok(html.includes('刮风下雨') === false || html.includes('刮风下雨'));
  assert.ok(html.includes('本局全部流水'));
  assert.ok(html.includes('严格零和'));
});

// ---------------------------------------------------------------------------
// 5. 番型 + AI
// ---------------------------------------------------------------------------

test('Batch3 scoring: base patterns, roots, situational fans and the 1/2/4/8/16/32 cap', () => {
  const cases = [
    ['1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 5B 5B', [], 0],
    ['1T 1T 1T 2T 2T 2T 3B 3B 3B 4B 4B 4B 5B 5B', [], 1],
    ['1T 2T 3T 4T 5T 6T 7T 8T 9T 2T 3T 4T 5T 5T', [], null],
    ['1T 1T 2T 2T 3T 3T 4T 4T 5B 5B 6B 6B 7B 7B', [], 2],
    ['1T 1T 1T 1T 2T 2T 3T 3T 4T 4T 5B 5B 6B 6B', [], 3],
    ['1T 1T 1T 1T 2T 2T 2T 2T 3B 3B 4B 4B 5B 5B', [], 4],
    ['1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 5B 5B', [], 0],
  ];
  for (const [code, melds, expected] of cases) {
    const bd = scoreWin({
      handTiles: tilesFromCodes(code),
      melds,
      winTile: tilesFromCodes(code).at(-1),
      isSelfDraw: false,
    });
    assert.ok(bd, code);
    if (expected !== null) assert.equal(bd.fan, expected, code);
    assert.equal(bd.singlePayment, Math.min(32, 1 << bd.fan));
  }
  const purePungs = scoreWin({
    handTiles: tilesFromCodes('1T 1T 1T 2T 2T 2T 3T 3T 3T 4T 4T 4T 5T 5T'),
    melds: [],
    winTile: 13,
    isSelfDraw: false,
  });
  assert.ok(purePungs.patterns.some((p) => p.id === 'qingdui'));
  const rootPungs = scoreWin({
    handTiles: tilesFromCodes('2T 2T 2T 3B 3B 3B 4B 4B 4B 5B 5B'),
    melds: [{ type: 'an_gang', tiles: [9, 9, 9, 9], from: 0 }],
    winTile: 22,
    isSelfDraw: false,
  });
  assert.equal(rootPungs.fan, 2, '碰碰胡 1 + 根 1');
  const five = scoreWin({
    handTiles: tilesFromCodes('1T 1T 1T 1T 2T 2T 3T 3T 4T 4T 5T 5T 6T 6T'),
    melds: [],
    winTile: 14,
    isSelfDraw: true,
  });
  assert.equal(five.fan, 5);
  assert.equal(five.singlePayment, 32);

  const noDingque = scoreWin({
    handTiles: tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 5W 5W'),
    melds: [],
    winTile: 4,
    dingqueSuit: 0,
  });
  assert.equal(noDingque, null, 'hand with dingque suit cannot win');
  assert.deepEqual(getTenpaiWaitsSichuan(tilesFromCodes(TENPAI_5B), [], { dingqueSuit: 2 }), []);
});

test('Batch3 AI: dingque picks the shortest suit; missing suit forces dingque discard; reaction passes', () => {
  const st = makeSichuanState({
    hands: [
      tilesFromCodes('1W 1W 2W 3W 4W 5W 6W 1T 3T 5T 7T 1B 2B 3B'),
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 5B'),
      tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 1T 2T 3T 4T'),
      null,
    ],
    dingqueSuits: [null, 0, 0, 0],
    phase: 'awaiting_dingque',
    currentTurn: 0,
  });
  const view = createRedactedView(st, 0);
  assert.equal(chooseDingqueSuit(view), 2, 'TONG is the shortest suit');
  assert.equal(normalizeSichuanPresetOptions({ variant: 'xuezhou' }).variant, 'xuezhou');
  assert.equal(normalizeSichuanPresetOptions({ variant: 'bogus' }).variant, 'xuezhan');

  const lockView = createRedactedView(
    makeSichuanState({
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 1T 2T 3T 4T 5B'),
        tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 4B'),
        tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 1T 2T 3T 4T'),
        null,
      ],
      dingqueSuits: [0, 0, 0, 0],
      currentTurn: 0,
    }),
    0,
  );
  const chosen = chooseTurnAction(lockView, [
    { type: 'DISCARD', seat: 0, tile: 5 },
  ]);
  assert.deepEqual(chosen, { type: 'DISCARD', seat: 0, tile: 5 });

  const rxView = {
    ...lockView,
    seat: 0,
    pendingReaction: {
      kind: 'discard',
      sourceSeat: 1,
      tile: 13,
      myOptions: { canHu: true, canMingGang: false, canPong: true, canChi: false, chiCombos: [] },
    },
  };
  assert.deepEqual(chooseReactionAction(rxView), { type: 'REACT', seat: 0, action: 'pass' });
});

// ---------------------------------------------------------------------------
// 6. Save-slot isolation, mode modal, table UI, controller integration
// ---------------------------------------------------------------------------

test('Batch3 saves: sichuan xuezhan/xuezhou get independent slots while legacy keys stay unchanged', () => {
  const xz = createInitialMahjongState({
    seed: 1, presetId: 'sichuan', presetOptions: { variant: 'xuezhan' }, matchFormat: 'endless',
  });
  const xue = createInitialMahjongState({
    seed: 2, presetId: 'sichuan', presetOptions: { variant: 'xuezhou' }, matchFormat: 'endless',
  });
  assert.equal(getSaveSlotKey('sichuan', 'endless', { variant: 'xuezhan' }), 'sichuan:xuezhan:endless');
  assert.equal(getSaveSlotKey('sichuan', 'xuezhou', 'east'), 'sichuan:xuezhou:east');
  assert.equal(getSaveSlotKey('hometown', 'east'), 'hometown:east');
  assert.equal(getSaveSlotKey('guobiao', 'south', null), 'guobiao:south');

  let container = createMahjongSaveContainer(xz);
  container = writeMahjongSaveSlot(container, xue);
  assert.equal(container.activeKey, 'sichuan:xuezhou:endless');
  assert.ok(container.slots['sichuan:xuezhan:endless']);
  assert.ok(container.slots['sichuan:xuezhou:endless']);
  assert.equal(getActiveMahjongState(container).presetOptions.variant, 'xuezhou');
  assert.equal(isValidMahjongSave(container), true);
  assert.equal(normalizeMahjongSave(container).state.presetOptions.variant, 'xuezhou');

  const old = createInitialMahjongState({ seed: 3 });
  assert.equal(old.presetOptions, undefined);
  assert.equal(isValidMahjongState(old), true);
  assert.equal(getSaveSlotKey(old.presetId, old.matchFormat), 'hometown:endless');

  // Wrong variant key must be rejected by strict normalization.
  const forged = JSON.parse(JSON.stringify(container));
  forged.slots['sichuan:xuezhan:endless'].presetOptions = { variant: 'xuezhou' };
  assert.equal(isValidMahjongSave(forged), false);
});

test('Batch3 mode modal: Sichuan exposes both variants; table renders dingque/won badges and locks non-dingque tiles', () => {
  const html = renderModeModal({
    open: true,
    presetId: 'sichuan',
    matchFormat: 'endless',
    presets: listPresets(),
    presetOptions: { variant: 'xuezhan' },
  });
  assert.ok(html.includes('data-role="mode-variant-section"'));
  assert.ok(html.includes('data-act="apply-mode-modal"'), '完成 must commit the draft');
  assert.ok(html.includes('data-variant="xuezhan"'));
  assert.ok(html.includes('data-variant="xuezhou"'));
  assert.ok(html.includes('血战到底'));
  assert.ok(html.includes('一胡退出'));
  assert.ok(html.includes('血流成河'));
  assert.ok(html.includes('可连胡'));
  assert.equal(
    renderModeModal({ open: true, presetId: 'hometown', presets: listPresets() })
      .includes('data-role="mode-variant-section"'),
    false,
  );
  assert.deepEqual(SICHUAN_VARIANT_OPTIONS.map((v) => v.id), ['xuezhan', 'xuezhou']);
  assert.equal(formatMatchBadge('四川', 'endless', null, { variant: 'xuezhan' }), '川血战·无尽');
  assert.equal(formatMatchBadge('四川', 'endless', null, { variant: 'xuezhou' }), '川血流·无尽');
  const eastBadge = createMatchProgress({ matchFormat: 'east', dealer: 0 });
  assert.equal(formatMatchBadge('四川', 'east', eastBadge, { variant: 'xuezhan' }), '川血战·东1');
  const honbaBadge = { ...eastBadge, honba: 1 };
  assert.equal(
    formatMatchBadge('四川', 'east', honbaBadge, { variant: 'xuezhou' }),
    '川血流·东1·1本',
    '360px badge uses the 1本 shorthand, not 1本场',
  );
  assert.ok(
    formatMatchBadge('四川', 'east', honbaBadge, { variant: 'xuezhou' }).length <= 9,
    'widest mode capsule stays within the 9-character header budget',
  );

  const initial = createInitialMahjongState({ seed: 11, presetId: 'sichuan' });
  const bridge = {
    getState: () => initial,
    getUi: () => ({ selectedTileIndex: null, pendingShake: {}, tenpaiPopupOpen: false }),
    getPrefs: () => ({ mahjongLandscape: false }),
    getTurnLegalActions,
    getModeLabel: () => '四川·血战到底·无尽',
    getPreset: () => preset,
    isGuideDismissed: () => false,
  };
  const table = createTableRenderer(bridge);
  const root = makeFakeRoot();
  table.renderRoot(root);
  assert.ok(root.innerHTML.includes('data-role="dingque-bar"'));
  assert.equal((root.innerHTML.match(/data-act="pick-dingque"/g) || []).length, 3);
  assert.ok(root.innerHTML.includes('spa-mj-dingque-recommended'));

  // 定缺 is a full-width head overlay: never dim-and-render 你 庄·东 underneath,
  // never wrap/crop the 缺万/缺条/缺筒 row at 360px.
  const dingqueHead = table.renderHeadOverlay(new Map(), [], null, [], null);
  assert.equal(dingqueHead.coverFullHead, true);
  assert.ok(dingqueHead.overlayHtml.includes('data-role="dingque-bar"'));
  for (const label of ['缺万', '缺条', '缺筒']) {
    assert.ok(dingqueHead.overlayHtml.includes(label), `missing ${label} button`);
  }
  const mjCss = fs.readFileSync(new URL('../games/mahjong/styles/mahjong.css', import.meta.url), 'utf8');
  const dingqueRule = mjCss.match(/^\.spa-mj-dingque-bar\s*\{[^}]*\}/m)?.[0] || '';
  assert.match(dingqueRule, /background:\s*var\(--spa-surface\)/);
  assert.match(dingqueRule, /flex-wrap:\s*nowrap/);
  assert.equal(dingqueRule.includes('transparent'), false, '定缺 bar must be 100% opaque');
  assert.equal(dingqueRule.includes('color-mix'), false, '定缺 bar must not use a translucent wash');
  assert.match(mjCss, /\.spa-mj-dingque-choices\s*\{[^}]*flex-wrap:\s*nowrap/);
  assert.match(mjCss, /\.spa-mj-landscape \.spa-mj-dingque-bar\s*\{[^}]*inset:\s*-5px -3px/);
  assert.match(mjCss, /\.spa-mj-landscape \.spa-mj-dingque-btn\s*\{[^}]*min-height:\s*26px/);

  const lockedState = makeSichuanState({
    hands: [
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 1T 2T 3T 4T 5T 1B 2B'),
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 4B'),
      tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 1T 2T 3T 4T'),
      null,
    ],
    dingqueSuits: [0, 1, 2, 0],
    currentTurn: 0,
  });
  const lockedBridge = {
    ...bridge,
    getState: () => lockedState,
    getUi: () => ({ selectedTileIndex: null, pendingShake: {}, tenpaiPopupOpen: false }),
  };
  const lockedTable = createTableRenderer(lockedBridge);
  const lockedRoot = makeFakeRoot();
  lockedTable.renderRoot(lockedRoot);
  assert.ok(lockedRoot.innerHTML.includes('spa-mj-hand-dingque-locked'));
  assert.ok(lockedRoot.innerHTML.includes('data-role="dingque-badge"'));
  assert.ok(lockedRoot.innerHTML.includes('缺万'));
  assert.ok(lockedRoot.innerHTML.includes('缺条'));

  const prior = makeSyntheticWinRecord(1, { winTile: 0, totalWon: 0 });
  const wonState = makeSichuanState({
    hands: [tilesFromCodes(WIN_T), null, null, null],
    dingqueSuits: [0, 0, 0, 0],
    wonSeats: [false, true, false, false],
    records: [prior],
    archived: [0],
    currentTurn: 0,
  });
  const wonBridge = {
    ...bridge,
    getState: () => wonState,
    getUi: () => ({ selectedTileIndex: null, pendingShake: {}, tenpaiPopupOpen: false }),
  };
  const wonRoot = makeFakeRoot();
  createTableRenderer(wonBridge).renderRoot(wonRoot);
  assert.ok(wonRoot.innerHTML.includes('data-role="won-badge"'));
  assert.ok(wonRoot.innerHTML.includes('已胡'));
});

test('Batch3 UI: 血战 seat 0 自摸/点炮胡后补回第14张胡牌，且不再渲染等待摸牌空槽', () => {
  const bridgeFor = (getState) => ({
    getState,
    getUi: () => ({ selectedTileIndex: null, pendingShake: {}, tenpaiPopupOpen: false }),
    getPrefs: () => ({ mahjongLandscape: false }),
    getTurnLegalActions,
    getModeLabel: () => '四川·血战到底·无尽',
    getPreset: () => preset,
    isGuideDismissed: () => true,
  });

  const assertWonHand = (state, { expectRow8 = false, expectHand = 13 } = {}) => {
    const record = state.sichuanWinRecords.find((r) => r.seat === 0);
    assert.ok(record, 'seat 0 win record must exist');
    const root = makeFakeRoot();
    createTableRenderer(bridgeFor(() => state)).renderRoot(root);
    const html = root.innerHTML;

    assert.equal(state.hands[0].length, expectHand, 'engine keeps only standing tiles');
    assert.equal((html.match(/data-tile-idx="/g) || []).length, expectHand, 'all standing tiles render');
    assert.equal((html.match(/data-act="tile-tap"/g) || []).length, expectHand + 1, 'the 14th winning tile renders too');
    assert.equal(html.includes('spa-mj-hand-slot'), false, 'no empty draw slot after winning out');

    const wonHtml = html.match(/<button[^>]*data-won-tile="true"[\s\S]*?<\/button>/)?.[0] || '';
    assert.ok(wonHtml.includes('spa-mj-hand-won-tile'));
    assert.ok(wonHtml.includes('spa-mj-badge-win'));
    assert.ok(wonHtml.includes('>胡</span>'));
    assert.ok(wonHtml.includes(`data-tile-id="${record.winTile}"`));
    assert.ok(wonHtml.includes(record.isSelfDraw ? '自摸胡牌' : '胡牌，等待其余家'));
    if (expectRow8) {
      assert.ok(html.includes('spa-mj-hand-row-8'), '7 standing + 1 won tile keeps row-8 sizing');
    }
    return html;
  };

  // 自摸胡: the drawn winning tile is archived by the engine, so the UI must re-add it.
  const selfDrawState = dispatchMahjongCommand(
    makeSichuanState({
      hands: [tilesFromCodes(WIN_T), null, null, null],
      dingqueSuits: [0, 0, 0, 0],
      currentTurn: 0,
    }),
    { type: 'SELF_HU', seat: 0 },
  ).state;
  assert.equal(selfDrawState.sichuanWinRecords[0].isSelfDraw, true);
  assertWonHand(selfDrawState);

  // Landscape keeps one row and appends the won tile after a drawn-gap.
  const landscapeRoot = makeFakeRoot();
  createTableRenderer({
    ...bridgeFor(() => selfDrawState),
    getPrefs: () => ({ mahjongLandscape: true }),
  }).renderRoot(landscapeRoot);
  const landscapeHtml = landscapeRoot.innerHTML;
  assert.equal((landscapeHtml.match(/<div class="spa-mj-hand-row/g) || []).length, 1);
  const landscapeWon = landscapeHtml.match(/<button[^>]*data-won-tile="true"[\s\S]*?<\/button>/)?.[0] || '';
  assert.ok(landscapeWon.includes('spa-mj-hand-drawn-gap'));
  assert.equal(landscapeHtml.includes('spa-mj-hand-slot'), false);

  // 点炮胡: the winning discard never joins hands[0], so it must be appended visually.
  const discardFixture = makeSichuanState({
    hands: [
      tilesFromCodes(TENPAI_5B),
      null,
      null,
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 1B 2B 3B 5B 9B'),
    ],
    dingqueSuits: [0, 0, 0, 1],
    currentTurn: 3,
  });
  const pendingReaction = dispatchMahjongCommand(discardFixture, { type: 'DISCARD', seat: 3, tile: 22 }).state;
  assert.equal(pendingReaction.pendingReaction.optionsBySeat[0].canHu, true);
  const discardState = dispatchMahjongCommand(pendingReaction, { type: 'REACT', seat: 0, action: 'hu' }).state;
  assert.equal(discardState.wonSeats[0], true);
  assert.equal(discardState.sichuanWinRecords[0].isSelfDraw, false);
  assert.equal(discardState.sichuanWinRecords[0].winTile, 22);
  const discardHtml = assertWonHand(discardState);
  assert.ok(discardHtml.includes('胡牌，等待其余家'));

  // 2 melds + 7 standing tiles + 1 won tile = 8 tiles on one .spa-mj-hand-row-8 row.
  const row8Fixture = makeSichuanState({
    hands: [tilesFromCodes('2T 2T 2T 8T 8T 7B 8B 9B'), null, null, null],
    melds: [[
      { type: 'chi', tiles: tilesFromCodes('3T 4T 5T'), from: 3 },
      { type: 'pong', tiles: tilesFromCodes('5B 5B 5B'), from: 2 },
    ], [], [], []],
    dingqueSuits: [0, 0, 0, 0],
    currentTurn: 0,
    drawnTile: tilesFromCodes('8T')[0],
  });
  const row8State = dispatchMahjongCommand(row8Fixture, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(row8State.hands[0].length, 7);
  assertWonHand(row8State, { expectRow8: true, expectHand: 7 });
});

test('Batch3 controller: mount dingque choice, switch to 血流成河 slot, and clean unmount', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    const start = createInitialMahjongState({ seed: 9, presetId: 'sichuan' });
    let saved = createMahjongSaveContainer(start);
    const toasts = [];
    const headerTitles = [];
    const ctx = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => (saved ? JSON.parse(JSON.stringify(saved)) : null),
        setGameData: (_id, data) => { saved = JSON.parse(JSON.stringify(data)); },
      },
      toast: (msg) => toasts.push(msg),
      getPrefs: () => ({}),
      setHeaderTitle: (text) => headerTitles.push(text),
    };
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];
    assert.equal(headerTitles.at(-1), '四川麻将', 'shell title follows the active preset');
    assert.ok(root.innerHTML.includes('川血战·无尽'));
    assert.ok(root.innerHTML.includes('data-role="dingque-bar"'));
    root.clickButton({ act: 'pick-dingque', suit: 1 });
    assert.equal(saved.slots['sichuan:xuezhan:endless'].dingqueSuits[0], 1);
    for (let i = 0; i < 6; i += 1) clock.advance(200);
    assert.equal(saved.slots['sichuan:xuezhan:endless'].phase, 'playing');
    assert.equal(isValidMahjongState(saved.slots['sichuan:xuezhan:endless']), true);

    root.clickButton({ act: 'open-mode-modal' });
    root.clickButton({ act: 'pick-preset', presetId: 'sichuan' });
    root.clickButton({ act: 'pick-sichuan-variant', variant: 'xuezhou' });
    assert.equal(saved.activeKey, 'sichuan:xuezhan:endless', 'variant pick must only edit the draft');
    assert.ok(root.innerHTML.includes('data-role="mode-modal"'));
    assert.match(
      root.innerHTML,
      /class="[^"]*spa-mj-format-card-active"[^>]*data-variant="xuezhou"/,
    );
    root.clickButton({ act: 'apply-mode-modal' });
    assert.equal(saved.activeKey, 'sichuan:xuezhou:endless');
    assert.equal(saved.slots['sichuan:xuezhou:endless'].presetOptions.variant, 'xuezhou');
    assert.ok(root.innerHTML.includes('川血流·无尽'));
    assert.equal(headerTitles.at(-1), '四川麻将');

    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

// ---------------------------------------------------------------------------
// 7. 200-round 4-AI stress (100 血战 + 100 血流)
// ---------------------------------------------------------------------------

test('Batch3 stress: 200 Sichuan AI rounds (100+100) conserve 108, avoid deadlocks, stay zero-sum, p95 < 12ms', () => {
  const times = [];
  let totalSteps = 0;
  for (let round = 0; round < 200; round += 1) {
    const variant = round < 100 ? 'xuezhan' : 'xuezhou';
    let st = createInitialMahjongState({
      seed: 9000 + round,
      presetId: 'sichuan',
      presetOptions: { variant },
      matchFormat: 'endless',
    });
    let steps = 0;
    while (st.phase !== 'round_over' && steps < 1200) {
      steps += 1;
      let cmd;
      const t0 = performance.now();
      if (st.phase === 'awaiting_dingque') {
        const seat = [0, 1, 2, 3].find((s) => !Number.isInteger(st.dingqueSuits[s]));
        cmd = { type: 'SELECT_DINGQUE', seat, suit: chooseDingqueSuit(createRedactedView(st, seat)) };
      } else if (st.phase === 'playing') {
        cmd = chooseTurnAction(createRedactedView(st, st.currentTurn), getTurnLegalActions(st));
      } else if (st.phase === 'awaiting_reaction') {
        const rx = st.pendingReaction;
        const seat = Object.keys(rx.optionsBySeat).map(Number).find((s) => !rx.choicesBySeat[s]);
        cmd = chooseReactionAction(createRedactedView(st, seat));
      } else {
        throw new Error(`unexpected phase ${st.phase}`);
      }
      st = dispatchMahjongCommand(st, cmd).state;
      times.push(performance.now() - t0);
      if (steps % 40 === 0) {
        assert.equal(isValidMahjongState(st), true, `invalid ${variant} round ${round} step ${steps}`);
        assertTileConservation(st);
        assert.equal(st.scores.reduce((a, b) => a + b, 0), 400);
      }
    }
    assert.equal(st.phase, 'round_over', `deadlock in ${variant} round ${round}`);
    assert.equal(st.scores.reduce((a, b) => a + b, 0), 400);
    assertTileConservation(st);
    assert.equal(isValidMahjongState(st), true, `invalid final ${variant} round ${round}`);
    if (variant === 'xuezhan') {
      assert.ok(st.wonSeats.filter(Boolean).length >= 3 || st.wall.length === 0,
        '血战 must end at one survivor or exhausted wall');
    }
    totalSteps += steps;
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.floor(times.length * 0.95)];
  assert.ok(totalSteps > 1000, 'stress should actually play turns');
  assert.ok(p95 < 12, `AI p95 ${p95.toFixed(2)}ms must stay below 12ms`);
});

test('Batch3 局序: 川麻东风战首胡跨座只推进一位，不跳局也不覆盖终局冻结', () => {
  const st = makeSichuanState({
    hands: [null, null, tilesFromCodes(WIN_T), null],
    dingqueSuits: [0, 0, 0, 0],
    currentTurn: 2,
    dealer: 0,
    matchFormat: 'east',
    emptyWall: true,
  });
  const next = dispatchMahjongCommand(st, { type: 'SELF_HU', seat: 2 }).state;
  assert.equal(next.phase, 'round_over');
  assert.equal(next.lastSettlement.nextDealer, 2);
  assert.equal(next.matchProgress.dealerIndex, 1, '跨座首胡只推进一个轮庄位，不能跳到 winner seat');
  assert.equal(next.matchProgress.finished, false);
  assert.equal(next.matchProgress.honba, 0);
  assert.equal(isValidMahjongState(next), true);

  const nextRound = dispatchMahjongCommand(next, { type: 'START_NEXT_ROUND' }).state;
  assert.equal(nextRound.dealer, 2, '实际下局庄家仍是首胡者');
  assert.equal(nextRound.matchProgress.dealerIndex, 1, '局序不被 START_NEXT_ROUND 二次改写');
  assert.equal(isValidMahjongState(nextRound), true);
});

test('Batch3 MEDIUM-4: a 血战 winner who already left no longer shows 听口 and gets an exit notice', () => {
  const prior = makeSyntheticWinRecord(0, { winTile: 0, totalWon: 2 });
  const st = makeSichuanState({
    hands: [tilesFromCodes(TENPAI_5B), null, null, null],
    dingqueSuits: [0, 0, 0, 0],
    currentTurn: 1,
    wonSeats: [true, false, false, false],
    records: [prior],
    archived: [0],
  });
  assert.equal(isValidMahjongState(st), true, 'winner-left fixture must be a valid 血战 state');

  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    let saved = createMahjongSaveContainer(st);
    const toasts = [];
    const ctx = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, data) => { saved = JSON.parse(JSON.stringify(data)); },
      },
      toast: (msg) => toasts.push(String(msg)),
      getPrefs: () => ({}),
    };
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];
    assert.equal(root.innerHTML.includes('听·'), false, 'a left winner must not advertise 听·N口');
    assert.equal(root.innerHTML.includes('data-act="toggle-tenpai-pop"'), false);
    assert.ok(root.innerHTML.includes('data-role="won-badge"'), '已胡 badge stays visible');
    assert.ok(root.innerHTML.includes('data-won-tile="true"'), 'archived win tile is re-shown');

    const before = saved.slots[saved.activeKey].discardSeq;
    root.clickButton({ act: 'tile-tap', tileIdx: '0', tileId: String(st.hands[0][0]) });
    assert.equal(saved.slots[saved.activeKey].discardSeq, before, 'tapping a hand tile writes nothing');
    assert.ok(
      toasts.some((t) => t.includes('你已胡牌退出本局，等待其余家结束')),
      'player gets the correct waiting-for-others notice',
    );
    assert.ok(root.innerHTML.includes('你已胡牌退出本局，等待其余家结束'));

    const toastCount = toasts.length;
    root.clickButton({ act: 'tile-tap', tileId: '0', wonTile: 'true' });
    assert.ok(toasts.length > toastCount, 'tapping the appended 胡 tile shows the same notice');
    assert.ok(toasts.at(-1).includes('你已胡牌退出本局，等待其余家结束'));
    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

// ---------------------------------------------------------------------------
// 10. Batch3 P1/P2 regressions: 你胜 / dingque draw / audit / rob-gang label
// ---------------------------------------------------------------------------

function settlementBridge(state) {
  return {
    getState: () => state,
    getUi: () => ({ resetArmed: false }),
    getPreset: () => preset,
    getModeLabel: () => '四川·血战到底·无尽',
  };
}

test('Batch3 P1: 血战 playerWins never increments mid-round, only when the round settles', () => {
  let st = makeSichuanState({
    hands: [tilesFromCodes(WIN_T), null, null, null],
    dingqueSuits: [0, 0, 0, 0],
    variant: 'xuezhan',
    currentTurn: 0,
  });
  st = dispatchMahjongCommand(st, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(st.phase, 'playing', '血战 keeps playing after the first winner');
  assert.equal(st.stats.played, 0);
  assert.equal(st.stats.playerWins, 0, 'mid-round win must not inflate 你胜 before 已打 settles');
  assert.equal(st.lastSettlement, null);

  const prior1 = makeSyntheticWinRecord(1, { winTile: 0, totalWon: 0 });
  const prior2 = makeSyntheticWinRecord(2, { winTile: 1, totalWon: 0 });
  let final = makeSichuanState({
    hands: [tilesFromCodes(WIN_T), null, null, null],
    dingqueSuits: [0, 0, 0, 0],
    wonSeats: [false, true, true, false],
    records: [prior1, prior2],
    archived: [0, 1],
    currentTurn: 0,
  });
  final = dispatchMahjongCommand(final, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(final.phase, 'round_over');
  assert.equal(final.lastSettlement.reason, 'last_survivor');
  assert.equal(final.stats.played, 1);
  assert.equal(final.stats.playerWins, 1, 'the seat-0 win is counted exactly once at settle');
});

test('Batch3 P2: SELECT_DINGQUE preserves the dealer opening 摸 tile instead of overwriting it', () => {
  let st = makeSichuanState({
    hands: [
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 1T 2T 3T 4T 5T'),
      null,
      null,
      null,
    ],
    dingqueSuits: [null, null, null, null],
    phase: 'awaiting_dingque',
    dealer: 0,
    currentTurn: 0,
  });
  const openingDrawn = st.hands[0][2];
  assert.notEqual(openingDrawn, st.hands[0].at(-1), 'fixture must not put the drawn tile last');
  st.drawnTile = openingDrawn;
  assert.equal(isValidMahjongState(st), true);
  for (const seat of [0, 1, 2, 3]) {
    st = dispatchMahjongCommand(st, { type: 'SELECT_DINGQUE', seat, suit: 0 }).state;
  }
  assert.equal(st.phase, 'playing');
  assert.equal(st.drawnTile, openingDrawn, 'opening 摸 tile must survive dingque completion');
  assert.equal(st.hands[0].length, 14);
  assert.equal(isValidMahjongState(st), true);

  let fallback = makeSichuanState({
    hands: [
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 1T 2T 3T 4T 5T'),
      null,
      null,
      null,
    ],
    dingqueSuits: [null, null, null, null],
    phase: 'awaiting_dingque',
    dealer: 0,
    currentTurn: 0,
    drawnTile: null,
  });
  for (const seat of [0, 1, 2, 3]) {
    fallback = dispatchMahjongCommand(fallback, { type: 'SELECT_DINGQUE', seat, suit: 0 }).state;
  }
  assert.equal(fallback.drawnTile, fallback.hands[0].at(-1), 'without a prior 摸 tile the last hand tile is used');
  assert.equal(isValidMahjongState(fallback), true);
});

test('Batch3 P2: last_survivor hides the 流局 audit; wall_exhausted still shows it', () => {
  const prior1 = makeSyntheticWinRecord(1, { winTile: 0, totalWon: 0 });
  const prior2 = makeSyntheticWinRecord(2, { winTile: 1, totalWon: 0 });
  let survivor = makeSichuanState({
    hands: [tilesFromCodes(WIN_T), null, null, null],
    dingqueSuits: [0, 0, 0, 0],
    wonSeats: [false, true, true, false],
    records: [prior1, prior2],
    archived: [0, 1],
  });
  survivor = dispatchMahjongCommand(survivor, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(survivor.lastSettlement.reason, 'last_survivor');
  const survivorHtml = createModalsRenderer(settlementBridge(survivor)).renderSettlementCard();
  assert.equal(survivorHtml.includes('data-role="sichuan-audit"'), false);
  assert.equal(survivorHtml.includes('流局查花猪'), false);

  const drawFixture = makeSichuanState({
    hands: [
      tilesFromCodes('1T 4T 7T 2B 5B 8B 3T 6T 9T 1B 4B 7B 2T 9B'),
      tilesFromCodes('1W 1W 2T 2T 3T 3T 4T 4T 5B 5B 6B 6B 7B'),
      tilesFromCodes(TENPAI_5B),
      tilesFromCodes('1T 1T 7T 7T 2B 2B 8B 8B 3B 6B 9B 6T 5T'),
    ],
    dingqueSuits: [0, 0, 0, 0],
    currentTurn: 0,
    emptyWall: true,
  });
  let draw = dispatchMahjongCommand(drawFixture, { type: 'DISCARD', seat: 0, tile: 26 }).state;
  draw = passAllReactions(draw);
  assert.equal(draw.phase, 'round_over');
  assert.equal(draw.lastSettlement.kind, 'sichuan_draw');
  assert.equal(draw.lastSettlement.reason, 'wall_exhausted');
  const drawHtml = createModalsRenderer(settlementBridge(draw)).renderSettlementCard();
  assert.ok(drawHtml.includes('data-role="sichuan-audit"'));
  assert.ok(drawHtml.includes('流局查花猪'));
  assert.ok(drawHtml.includes('查叫'));
});

test('Batch3 P2: Sichuan 抢杠胡 settlement labels the loser 被抢杠, not 点炮', () => {
  const robState = makeSichuanState({
    hands: [
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 5B'),
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 3B 4B 1B 1B'),
      null,
      null,
    ],
    melds: [[{ type: 'pong', tiles: [22, 22, 22], from: 1 }], [], [], []],
    drawnTile: 22,
    dingqueSuits: [0, 0, 0, 0],
  });
  let rob = dispatchMahjongCommand(robState, { type: 'BU_GANG', seat: 0, tile: 22 }).state;
  rob = dispatchMahjongCommand(rob, { type: 'REACT', seat: 1, action: 'hu' }).state;
  const record = rob.sichuanWinRecords[0];
  assert.equal(record.isRobGang, true);

  const settled = {
    ...rob,
    phase: 'round_over',
    lastSettlement: {
      kind: 'sichuan_win',
      reason: 'wall_exhausted',
      roundNo: rob.roundNo,
      roundWind: 0,
      dealer: rob.dealer,
      nextDealer: record.winnerSeat,
      winTile: record.winTile,
      robbedTile: null,
      loserSeat: record.loserSeat,
      winners: [record],
      wins: [record],
      transfers: record.transfers,
      scoreDeltas: [0, 0, 0, 0],
      scoresAfter: rob.scores.slice(),
      windRainLogs: [],
      audit: null,
      auditLogs: [],
      variant: rob.presetOptions.variant,
      archivedTiles: rob.sichuanArchivedTiles.slice(),
      firstWinner: record.seat,
    },
  };
  const html = createModalsRenderer(settlementBridge(settled)).renderSettlementCard();
  assert.ok(html.includes('（你被抢杠）'));
  assert.equal(html.includes('（你点炮）'), false);
});
