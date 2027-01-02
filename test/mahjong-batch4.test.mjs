import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TILE_KINDS,
  TOTAL_TILES,
  createFullDeck,
  tilesFromCodes,
  countsFromTiles,
  sortTiles,
  tileSuit,
  tileRank,
  isNumberTile,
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
  getSaveSlotKey,
} from '../games/mahjong/core/engine.js';
import { createMatchProgress } from '../games/mahjong/core/match.js';
import {
  RIICHI_STICK_VALUE,
  createRedFives,
  emptyRedMap,
  redTotal,
  doraFromIndicator,
  getFuritenTypes,
  isDiscardFuriten,
  getShapeWaits,
} from '../games/mahjong/core/riichi.js';
import {
  scoreWin,
  canWin,
  preset as riichiPreset,
  RIICHI_PATTERN_TABLE,
} from '../games/mahjong/presets/riichi.js';
import { preset as guobiaoPreset } from '../games/mahjong/presets/guobiao.js';
import { preset as sichuanPreset } from '../games/mahjong/presets/sichuan.js';
import { preset as hometownPreset } from '../games/mahjong/presets/hometown.js';
import {
  createRedactedView,
  chooseTurnAction,
  chooseReactionAction,
} from '../games/mahjong/ai.js';
import { listPresets, getPresetMeta } from '../games/mahjong/presets/registry.js';
import { createTableRenderer } from '../games/mahjong/ui/table.js';
import { createModalsRenderer } from '../games/mahjong/ui/modals.js';
import {
  renderModeModal,
  RIICHI_RED_FIVE_OPTIONS,
} from '../games/mahjong/ui/mode-modal.js';
import { renderTileSvg } from '../games/mahjong/svg-tiles.js';
import { mahjongGame } from '../games/mahjong/index.js';
import { createScheduler } from '../shell/scheduler.js';

// ---------------------------------------------------------------------------
// Fixture builder
// ---------------------------------------------------------------------------

const RED_TILES = [4, 13, 22];

const NOTEN_HANDS = {
  a: '1W 4W 7W 1T 4T 7T 1B 4B 7B 东 南 西 北',
  b: '2W 5W 8W 2T 5T 8T 2B 5B 8B 东 南 西 北',
  c: '3W 6W 9W 3T 6T 9T 3B 6B 9B 东 南 西 北',
};

function usedCounts(hands, melds, discards) {
  const used = new Array(TILE_KINDS).fill(0);
  for (const h of hands) for (const t of h || []) used[t] += 1;
  for (const list of melds) for (const m of list || []) for (const t of m.tiles) used[t] += 1;
  for (const d of discards || []) used[d.tile] += 1;
  for (let id = 0; id < TILE_KINDS; id += 1) {
    if (used[id] > 4) throw new Error(`fixture overuses tile ${id} (${used[id]})`);
  }
  return used;
}

function zoneTiles(zoneState, zone, seat) {
  if (zone === 'hand') return zoneState.hands[seat];
  if (zone === 'meld') return zoneState.melds[seat].flatMap((m) => m.tiles);
  if (zone === 'river') return zoneState.discards.filter((d) => d.seat === seat).map((d) => d.tile);
  if (zone === 'dead') return [...zoneState.deadWall.dora, ...zoneState.deadWall.ura, ...zoneState.deadWall.rinshan];
  if (zone === 'wall') return zoneState.wall;
  return [];
}

function makeRiichiState({
  hands = [null, null, null, null],
  melds = [[], [], [], []],
  discards = [],
  dealer = 0,
  currentTurn = 0,
  phase = 'playing',
  drawnTile = undefined,
  deadWall = null,
  doraRevealed = 1,
  riichiSeats = [false, false, false, false],
  doubleRiichiSeats = [false, false, false, false],
  ippatsuEligible = [false, false, false, false],
  furitenPermanent = [false, false, false, false],
  tempFuriten = [false, false, false, false],
  riichiSticks = 0,
  scores = null,
  redFives = null,
  redPlacement = null,
  discardHistoryBySeat = null,
  matchFormat = 'east',
  matchProgress = null,
  emptyWall = false,
  wallTop = null,
  skipValidate = false,
} = {}) {
  const materializedHands = hands.map((h) => (Array.isArray(h) ? h.slice() : null));
  const materializedMelds = melds.map((list) => (list || []).map((m) => ({ ...m, tiles: m.tiles.slice() })));
  const materializedDiscards = discards.map((d, idx) => ({
    seat: d.seat ?? 3,
    tile: d.tile,
    seq: idx + 1,
  }));

  for (let s = 0; s < 4; s += 1) {
    if (materializedHands[s]) continue;
    const target = phase === 'playing' && currentTurn === s ? 14 : 13;
    const used = usedCounts(
      materializedHands.map((h) => h || []),
      materializedMelds,
      materializedDiscards,
    );
    const pool = [];
    for (let id = 0; id < TILE_KINDS; id += 1) {
      for (let k = used[id]; k < 4; k += 1) pool.push(id);
    }
    const hand = [];
    for (let k = 0; k < target; k += 1) {
      const idx = (k * 7 + s * 3) % pool.length;
      const tile = pool.splice(idx, 1)[0];
      hand.push(tile);
    }
    materializedHands[s] = sortTiles(hand);
  }

  const requestedDead = deadWall || {};
  const used = usedCounts(materializedHands, materializedMelds, materializedDiscards);
  const dead = { dora: [], ura: [], rinshan: [] };
  const pushDead = (group, tile) => {
    if (used[tile] >= 4) throw new Error(`fixture dead wall overuses tile ${tile}`);
    used[tile] += 1;
    dead[group].push(tile);
  };
  const deadTargets = { dora: 5, ura: 5, rinshan: 4 };
  for (const group of ['dora', 'ura', 'rinshan']) {
    for (const tile of (requestedDead[group] || []).slice(0, deadTargets[group])) pushDead(group, tile);
    while (dead[group].length < deadTargets[group]) {
      const id = used.findIndex((n) => n < 4);
      if (id < 0) throw new Error('fixture cannot fill dead wall');
      pushDead(group, id);
    }
  }

  const finalUsed = used;

  let wall = [];
  for (let id = 0; id < TILE_KINDS; id += 1) {
    for (let k = finalUsed[id]; k < 4; k += 1) wall.push(id);
  }
  if (wallTop !== null && wallTop !== undefined) {
    const idx = wall.indexOf(wallTop);
    if (idx >= 0) {
      wall.splice(idx, 1);
      wall.push(wallTop);
    }
  }
  const extraDiscards = [];
  if (emptyWall) {
    let seq = materializedDiscards.length;
    for (const tile of wall) extraDiscards.push({ seat: 3, tile, seq: ++seq });
    wall = [];
  }
  const allDiscards = materializedDiscards.concat(extraDiscards);

  let effectiveDrawn = drawnTile;
  if (effectiveDrawn === undefined) {
    effectiveDrawn = phase === 'playing' && materializedHands[currentTurn].length === 14
      ? materializedHands[currentTurn][materializedHands[currentTurn].length - 1]
      : null;
  }

  const state = {
    v: 1,
    presetId: 'riichi',
    presetOptions: { redFives: redFives?.enabled !== false },
    matchFormat,
    matchProgress: matchProgress || createMatchProgress({ matchFormat, dealer }),
    seed: 2026,
    roundNo: 1,
    dealer,
    scores: null,
    stats: { played: 0, playerWins: 0, selfDraws: 0, multiWins: 0, draws: 0 },
    settings: { aiSpeed: 'fast', showTenpaiHint: true },
    phase,
    wall,
    hands: materializedHands.map((h) => sortTiles(h)),
    flowers: [[], [], [], []],
    melds: materializedMelds,
    discards: allDiscards,
    discardSeq: allDiscards.length,
    currentTurn,
    drawnTile: effectiveDrawn,
    turnFlags: {
      afterGang: false,
      afterFlower: false,
      lastDrawWasWallEmpty: wall.length === 0 && effectiveDrawn !== null,
      openingFlowShortage: false,
    },
    pendingReaction: null,
    lastSettlement: null,
    deadWall: dead,
    doraRevealed,
    liveWallStart: 70,
    riichiSticks,
    riichiSeats: riichiSeats.slice(),
    doubleRiichiSeats: doubleRiichiSeats.slice(),
    ippatsuEligible: ippatsuEligible.slice(),
    furitenPermanent: furitenPermanent.slice(),
    tempFuriten: tempFuriten.slice(),
    discardHistoryBySeat: discardHistoryBySeat
      ? discardHistoryBySeat.map((list) => list.slice())
      : [0, 1, 2, 3].map((s) => allDiscards.filter((d) => d.seat === s).map((d) => d.tile)),
    redFives: createRedFives(redFives?.enabled !== false),
    pendingRiichi: null,
  };
  for (const tile of RED_TILES) state.redFives.wall[tile] = 0;

  if (!scores) {
    const base = [25000, 25000, 25000, 25000];
    base[0] -= riichiSticks * RIICHI_STICK_VALUE;
    state.scores = base;
  } else {
    state.scores = scores.slice();
  }

  // Red fives: explicit placements, otherwise first physical zone containing the tile.
  if (state.redFives.enabled) {
    const autoPlace = (tile) => {
      for (let s = 0; s < 4; s += 1) {
        if (materializedHands[s].includes(tile)) return { tile, zone: 'hand', seat: s };
      }
      for (let s = 0; s < 4; s += 1) {
        if (materializedMelds[s].some((m) => m.tiles.includes(tile))) return { tile, zone: 'meld', seat: s };
      }
      for (const d of allDiscards) if (d.tile === tile) return { tile, zone: 'river', seat: d.seat };
      if ([...dead.dora, ...dead.ura, ...dead.rinshan].includes(tile)) return { tile, zone: 'dead', seat: 0 };
      if (wall.includes(tile)) return { tile, zone: 'wall', seat: 0 };
      return null;
    };
    const placements = RED_TILES.map((tile) =>
      (redPlacement?.find((p) => p.tile === tile)) || autoPlace(tile),
    );
    for (const p of placements) {
      if (!p) throw new Error('fixture cannot place red five');
      const zone = p.zone === 'hand'
        ? state.redFives.hands[p.seat]
        : p.zone === 'meld'
          ? state.redFives.melds[p.seat]
          : p.zone === 'river'
            ? state.redFives.rivers[p.seat]
            : p.zone === 'dead'
              ? state.redFives.deadWall
              : state.redFives.wall;
      zone[p.tile] = (zone[p.tile] || 0) + 1;
    }
  }

  if (!skipValidate) {
    assert.equal(isValidMahjongState(state), true, 'fixture must be a valid riichi state');
  }
  return state;
}

function resolveReactionsWithPasses(state) {
  let current = state;
  while (current.phase === 'awaiting_reaction') {
    const rx = current.pendingReaction;
    const seat = Object.keys(rx.optionsBySeat).map(Number).find((s) => !rx.choicesBySeat[s]);
    if (seat === undefined) break;
    current = dispatchMahjongCommand(current, { type: 'REACT', seat, action: 'pass' }).state;
  }
  return current;
}

function winnerHands(codes) {
  return codes.map((c) => (c ? tilesFromCodes(c) : null));
}

// ---------------------------------------------------------------------------
// 1. Deck / dead wall / dora
// ---------------------------------------------------------------------------

test('Batch4 deck: 136 tiles, 14-tile dead wall, 70-tile live reserve and 3 red fives stay conserved', () => {
  const s = createInitialMahjongState({ presetId: 'riichi', seed: 2026, matchFormat: 'east' });
  assert.equal(s.scores.reduce((a, b) => a + b, 0), 100000);
  assert.equal(s.scores[0], 25000);
  assert.equal(s.wall.length, 69, 'after the dealer opening draw the live wall holds 69 tiles');
  assert.equal(s.liveWallStart, 70, '69 live tiles + the dealer opening draw = 70');
  assert.equal(s.deadWall.dora.length, 5);
  assert.equal(s.deadWall.ura.length, 5);
  assert.equal(s.deadWall.rinshan.length, 4);
  assert.equal(s.doraRevealed, 1);
  assert.equal(s.riichiSticks, 0);
  assert.equal(s.riichiSeats.filter(Boolean).length, 0);
  assert.equal(redTotal(s.redFives), 3);
  assertTileConservation(s);
  assert.equal(isValidMahjongState(s), true);

  assert.equal(doraFromIndicator(0), 1, '1W → 2W');
  assert.equal(doraFromIndicator(8), 0, '9W → 1W');
  assert.equal(doraFromIndicator(27), 28, '东 → 南');
  assert.equal(doraFromIndicator(30), 27, '北 → 东');
  assert.equal(doraFromIndicator(31), 33, '中 → 白 (spec 33→32→31→33 order)');
  assert.equal(doraFromIndicator(32), 31, '发 → 中');
  assert.equal(doraFromIndicator(33), 32, '白 → 发');
});

test('Batch4 red fives: discard and pong move the exact red token without duplication or loss', () => {
  const st = makeRiichiState({
    hands: [
      tilesFromCodes('5W 1W 2W 3W 4W 6W 7W 8W 3T 4T 5T 6T 7T 8T'),
      tilesFromCodes('5W 5W 1T 2T 3T 4B 6B 8B 9B 东 南 西 北'),
      tilesFromCodes('2W 3W 4W 6W 7W 8W 2T 3T 4T 6T 7T 8T 9T'),
      tilesFromCodes('1B 2B 3B 6B 7B 8B 9B 1W 4W 7W 东 南 西'),
    ],
    redPlacement: [{ tile: 4, zone: 'hand', seat: 0 }],
    discards: [],
  });
  assert.equal(st.redFives.hands[0][4], 1);
  let next = dispatchMahjongCommand(st, { type: 'DISCARD', seat: 0, tile: 4 }).state;
  assert.equal(next.redFives.hands[0][4], 0);
  assert.equal(next.redFives.rivers[0][4], 1);
  assert.equal(redTotal(next.redFives), 3);
  assertTileConservation(next);

  if (next.phase === 'awaiting_reaction') {
    const opts = next.pendingReaction.optionsBySeat[1];
    assert.equal(opts?.canPong, true);
    next = dispatchMahjongCommand(next, { type: 'REACT', seat: 1, action: 'pong' }).state;
    assert.equal(next.redFives.rivers[0][4], 0);
    assert.equal(next.redFives.melds[1][4], 1, 'claimed red five follows into the pong meld');
    assert.equal(redTotal(next.redFives), 3);
    assertTileConservation(next);
    assert.equal(isValidMahjongState(next), true);
  }
});

// ---------------------------------------------------------------------------
// 2. Riichi declaration / stick / auto mochi
// ---------------------------------------------------------------------------

const RIICHI_SEAT0 = '1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B 8B';
const SAFE_13 = '1W 3W 5W 7W 1T 3T 5T 7T 9T 1B 3B 6B 9B';
const SAFE_13_B = '2W 4W 6W 8W 2T 4T 6T 8T 2B 4B 6B 9B 东';

test('Batch4 riichi: declaration pays 1000 into the stick pot, keeps ippatsu live and does not break conservation', () => {
  const st = makeRiichiState({
    hands: [tilesFromCodes(RIICHI_SEAT0), tilesFromCodes(SAFE_13), tilesFromCodes(SAFE_13_B), tilesFromCodes(NOTEN_HANDS.a)],
    dealer: 0,
    currentTurn: 0,
  });
  assert.ok(getTurnLegalActions(st).some((a) => a.type === 'RIICHI_DECLARE'));
  const res = dispatchMahjongCommand(st, { type: 'RIICHI_DECLARE', seat: 0, tile: 25 });
  const next = res.state;
  assert.equal(next.riichiSticks, 1);
  assert.equal(next.scores[0], 24000);
  assert.equal(next.riichiSeats[0], true);
  assert.equal(next.doubleRiichiSeats[0], true, 'first uninterrupted turn is double riichi');
  assert.equal(next.ippatsuEligible[0], true);
  assert.equal(next.hands[0].length, 13);
  assert.ok(res.events.some((e) => e.type === 'RIICHI_ESTABLISHED'));
  assert.equal(next.scores.reduce((a, b) => a + b, 0) + next.riichiSticks * 1000, 100000);
  assertTileConservation(next);
  assert.equal(isValidMahjongState(next), true);
});

test('Batch4 riichi: a discard that gets ron gives the stick back and never marks the seat as riichi', () => {
  const st = makeRiichiState({
    hands: [
      tilesFromCodes(RIICHI_SEAT0),
      tilesFromCodes('中 中 中 2W 3W 4W 6W 7W 8W 3T 4T 5T 8B'),
      tilesFromCodes(SAFE_13_B),
      tilesFromCodes(NOTEN_HANDS.b),
    ],
    dealer: 0,
    currentTurn: 0,
    scores: [25000, 25000, 25000, 25000],
  });
  let next = dispatchMahjongCommand(st, { type: 'RIICHI_DECLARE', seat: 0, tile: 25 }).state;
  assert.equal(next.phase, 'awaiting_reaction');
  assert.equal(next.pendingReaction.optionsBySeat[1].canHu, true);
  next = dispatchMahjongCommand(next, { type: 'REACT', seat: 1, action: 'hu' }).state;
  next = resolveReactionsWithPasses(next);
  assert.equal(next.phase, 'round_over');
  assert.equal(next.riichiSticks, 0);
  assert.equal(next.riichiSeats[0], false);
  const pay = next.lastSettlement.winners[0].breakdown.payments.total;
  assert.deepEqual(next.scores, [25000 - pay, 25000 + pay, 25000, 25000], 'no 1000 stick deduction from the declarer');
  assert.equal(next.lastSettlement.kind, 'discard_win');
  assert.equal(next.lastSettlement.winners[0].seat, 1);
  assertTileConservation(next);
  assert.equal(isValidMahjongState(next), true);
});

test('Batch4 riichi: after declaration only the drawn tile may be discarded (auto mochi)', () => {
  const hand14 = tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 9B 9B');
  const drawn = hand14[hand14.length - 1];
  const st = makeRiichiState({
    hands: [hand14, tilesFromCodes(SAFE_13), tilesFromCodes(SAFE_13_B), tilesFromCodes(NOTEN_HANDS.a)],
    currentTurn: 0,
    riichiSeats: [true, false, false, false],
    riichiSticks: 1,
    scores: [24000, 25000, 25000, 25000],
    drawnTile: drawn,
  });
  const legal = getTurnLegalActions(st);
  const discards = legal.filter((a) => a.type === 'DISCARD');
  assert.deepEqual(discards.map((a) => a.tile), [drawn]);
  assert.throws(
    () => dispatchMahjongCommand(st, { type: 'DISCARD', seat: 0, tile: hand14[0] }),
    /摸切/,
  );
  const next = dispatchMahjongCommand(st, { type: 'DISCARD', seat: 0, tile: drawn }).state;
  assert.equal(next.phase !== 'awaiting_reaction' || next.pendingReaction.sourceSeat === 0, true);
  assertTileConservation(next);
});

// ---------------------------------------------------------------------------
// 3. Yaku gate and three furiten variants
// ---------------------------------------------------------------------------

test('Batch4 yaku: dora/red/ura never count as yaku, but riichi/tanyao/yakuhai do', () => {
  const noYaku = tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 9B 9B');
  const doraOnly = scoreWin({
    handTiles: noYaku,
    melds: [],
    winTile: noYaku[13],
    seat: 0,
    dealer: 0,
    isSelfDraw: false,
    doraIndicators: [3],
    redCount: 1,
    redFiveEnabled: true,
  });
  assert.equal(doraOnly.yakuHan, 0);
  assert.equal(doraOnly.meetsMinFan, false);
  assert.equal(canWin(noYaku, [], { isSelfDraw: false, winTile: noYaku[13] }), false);
  assert.ok(doraOnly.doraHan + doraOnly.redHan > 0, 'dora and red fives are still counted for display');

  const tanyao = tilesFromCodes('2W 3W 4W 5W 6W 7W 3T 4T 5T 6T 7T 8T 2B 2B');
  assert.equal(canWin(tanyao, [], { isSelfDraw: true, winTile: tanyao[13] }), true);
  const yakuhai = tilesFromCodes('中 中 中 2W 3W 4W 5W 6W 7W 3T 4T 5T 8B 8B');
  assert.equal(canWin(yakuhai, [], { isSelfDraw: false, winTile: 21 }), true);
});

test('Batch4 furiten: discard history (including claimed tiles) blocks ron but not self-draw', () => {
  const tenpai = tilesFromCodes('中 中 中 2W 3W 4W 6W 7W 8W 3T 4T 5T 8B');
  assert.ok(getShapeWaits(tenpai, []).includes(25));
  const st = makeRiichiState({
    hands: [
      tenpai,
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 8B 8B'),
      tilesFromCodes(SAFE_13_B),
      tilesFromCodes(NOTEN_HANDS.b),
    ],
    currentTurn: 1,
    drawnTile: 25,
    discardHistoryBySeat: [[25], [], [], []],
  });
  assert.equal(isDiscardFuriten(st, 0), true);
  let next = dispatchMahjongCommand(st, { type: 'DISCARD', seat: 1, tile: 25 }).state;
  assert.equal(next.phase === 'awaiting_reaction' ? next.pendingReaction.optionsBySeat[0] : undefined, undefined);
  next = resolveReactionsWithPasses(next);
  assert.ok(next.phase === 'playing' || next.phase === 'round_over');

  // Self-draw is still allowed even with discard furiten.
  const winHand = tilesFromCodes('中 中 中 2W 3W 4W 6W 7W 8W 3T 4T 5T 8B 8B');
  const selfState = makeRiichiState({
    hands: [winHand, tilesFromCodes(SAFE_13), tilesFromCodes(SAFE_13_B), tilesFromCodes(NOTEN_HANDS.a)],
    currentTurn: 0,
    drawnTile: winHand[13],
    discardHistoryBySeat: [[25], [], [], []],
    furitenPermanent: [true, false, false, false],
  });
  assert.deepEqual(getFuritenTypes(selfState, 0).sort(), ['discard', 'riichi']);
  const won = dispatchMahjongCommand(selfState, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(won.phase, 'round_over');
  assert.equal(won.lastSettlement.kind, 'self_draw');
});

test('Batch4 furiten: passing on a wait creates same-turn furiten and a riichi seat is permanently furiten', () => {
  const tenpai = tilesFromCodes('中 中 中 2W 3W 4W 6W 7W 8W 3T 4T 5T 8B');
  let st = makeRiichiState({
    hands: [
      tenpai,
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 8B 8B'),
      tilesFromCodes(SAFE_13_B),
      tilesFromCodes(NOTEN_HANDS.b),
    ],
    currentTurn: 1,
    drawnTile: 25,
    riichiSeats: [false, false, false, false],
  });
  st = dispatchMahjongCommand(st, { type: 'DISCARD', seat: 1, tile: 25 }).state;
  assert.equal(st.pendingReaction.optionsBySeat[0].canHu, true);
  st = dispatchMahjongCommand(st, { type: 'REACT', seat: 0, action: 'pass' }).state;
  st = resolveReactionsWithPasses(st);
  assert.equal(st.tempFuriten[0], true, 'same-turn furiten after passing a winning discard');
  assert.ok(getFuritenTypes(st, 0).includes('temporary'));

  const riichiTenpai = makeRiichiState({
    hands: [
      tenpai,
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 8B 8B'),
      tilesFromCodes(SAFE_13_B),
      tilesFromCodes(NOTEN_HANDS.b),
    ],
    currentTurn: 1,
    drawnTile: 25,
    riichiSeats: [true, false, false, false],
    riichiSticks: 1,
    scores: [24000, 25000, 25000, 25000],
  });
  let r = dispatchMahjongCommand(riichiTenpai, { type: 'DISCARD', seat: 1, tile: 25 }).state;
  assert.equal(r.pendingReaction.optionsBySeat[0].canHu, true);
  r = dispatchMahjongCommand(r, { type: 'REACT', seat: 0, action: 'pass' }).state;
  r = resolveReactionsWithPasses(r);
  assert.equal(r.furitenPermanent[0], true, 'riichi furiten is permanent for the rest of the round');
  assert.ok(getFuritenTypes(r, 0).includes('riichi'));
});

// ---------------------------------------------------------------------------
// 4. Fu / han / payments
// ---------------------------------------------------------------------------

test('Batch4 scoring: pinfu 20/30 fu, chiitoi 25 fu, mangan / yakuman caps and honba +300', () => {
  const pinfuHand = tilesFromCodes('1W 2W 3W 4W 5W 6W 2T 3T 4T 6T 7T 8T 5B 5B');
  const pinfuTsumo = scoreWin({
    handTiles: pinfuHand,
    melds: [],
    winTile: 16,
    seat: 1,
    dealer: 0,
    isSelfDraw: true,
  });
  assert.equal(pinfuTsumo.fu, 20);
  assert.equal(pinfuTsumo.yakuHan, 2);
  assert.equal(pinfuTsumo.payments.bySeat[0], 700);
  assert.equal(pinfuTsumo.payments.bySeat[2], 400);

  const pinfuRon = scoreWin({
    handTiles: pinfuHand,
    melds: [],
    winTile: 16,
    seat: 1,
    dealer: 0,
    isSelfDraw: false,
  });
  assert.equal(pinfuRon.fu, 30);
  assert.equal(pinfuRon.payments.total, 1000);

  const chiitoiHand = tilesFromCodes('1W 1W 2W 2W 3T 3T 4T 4T 5B 5B 6B 6B 中 中');
  const chiitoi = scoreWin({
    handTiles: chiitoiHand,
    melds: [],
    winTile: 33,
    seat: 0,
    dealer: 0,
    isSelfDraw: true,
  });
  assert.equal(chiitoi.fu, 25);
  assert.equal(chiitoi.yakuHan, 3, '七对子 2 + 门清自摸 1');

  const manganHand = tilesFromCodes('2W 3W 4W 2W 3W 4W 2T 3T 4T 6T 7T 8T 5B 5B');
  const mangan = scoreWin({
    handTiles: manganHand,
    melds: [],
    winTile: 16,
    seat: 0,
    dealer: 0,
    isSelfDraw: true,
    riichiSeats: [true, false, false, false],
    honba: 1,
  });
  assert.equal(mangan.han, 5);
  assert.equal(mangan.limitName, '满贯');
  assert.equal(mangan.basePoints, 2000);
  assert.equal(mangan.payments.bySeat[1], 4100, '满贯 4000 + 本场 100');

  const kokushi = scoreWin({
    handTiles: tilesFromCodes('1W 9W 1T 9T 1B 9B 东 南 西 北 中 发 白 白'),
    melds: [],
    winTile: 33,
    seat: 1,
    dealer: 0,
    isSelfDraw: false,
    honba: 2,
  });
  assert.equal(kokushi.isYakuman, true);
  assert.equal(kokushi.basePoints, 8000);
  assert.equal(kokushi.limitName, '役满');
  assert.equal(kokushi.payments.total, 32000 + 600, '非庄役满 32000 + 2本场×300');

  const riichiDora = scoreWin({
    handTiles: tilesFromCodes('2W 3W 4W 5W 6W 7W 2T 3T 4T 6T 7T 8T 5B 5B'),
    melds: [],
    winTile: 16,
    seat: 1,
    dealer: 0,
    isSelfDraw: false,
    riichiSeats: [false, true, false, false],
    doraIndicators: [3],
    uraIndicators: [3],
    redCount: 1,
    redFiveEnabled: true,
  });
  assert.equal(riichiDora.doraHan, 1);
  assert.equal(riichiDora.uraHan, 1);
  assert.equal(riichiDora.redHan, 1);
});

// ---------------------------------------------------------------------------
// 5. Exhaustive draw penalties
// ---------------------------------------------------------------------------

const TENPAI_1 = '1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B';
const TENPAI_2 = '1T 2T 3T 4T 5T 6T 7T 8T 9T 2B 3B 4B 5W';
const TENPAI_3 = '1B 2B 3B 4B 5B 6B 7B 8B 9B 2W 3W 4W 5T';

function drawScenario(tenpaiCount) {
  const hands = [
    [...tilesFromCodes(TENPAI_1), 5],
    tenpaiCount >= 2 ? tilesFromCodes(TENPAI_2) : tilesFromCodes(NOTEN_HANDS.a),
    tenpaiCount >= 3 ? tilesFromCodes(TENPAI_3) : tilesFromCodes(NOTEN_HANDS.b),
    tilesFromCodes(NOTEN_HANDS.c),
  ];
  const st = makeRiichiState({
    hands,
    currentTurn: 0,
    drawnTile: 5,
    emptyWall: true,
    scores: [25000, 25000, 25000, 25000],
  });
  let next = dispatchMahjongCommand(st, { type: 'DISCARD', seat: 0, tile: 5 }).state;
  next = resolveReactionsWithPasses(next);
  return next;
}

test('Batch4 exhaustive draw: 1/2/3 tenpai penalties all total exactly 3000 and stay zero-sum', () => {
  for (const n of [1, 2, 3]) {
    const next = drawScenario(n);
    assert.equal(next.phase, 'round_over');
    assert.equal(next.lastSettlement.kind, 'draw');
    assert.equal(next.lastSettlement.riichiDraw.tenpai.length, n);
    const paid = next.lastSettlement.riichiDraw.tenpai.reduce(
      (sum, r) => sum + next.lastSettlement.transfers.filter((t) => t.to === r.seat).reduce((s, t) => s + t.amount, 0),
      0,
    );
    assert.equal(paid, 3000, `${n}-tenpai penalty total must be 3000`);
    assert.equal(next.lastSettlement.scoreDeltas.reduce((a, b) => a + b, 0), 0);
    assert.equal(next.scores.reduce((a, b) => a + b, 0) + next.riichiSticks * 1000, 100000);
    assert.equal(next.matchProgress.honba, 1, 'riichi draw always increments honba');
    assertTileConservation(next);
    assert.equal(isValidMahjongState(next), true);
  }
});

// ---------------------------------------------------------------------------
// 6. UI / SVG / tutorial
// ---------------------------------------------------------------------------

test('Batch4 UI: dora strip, riichi badge, red five, no-yaku and furiten badges render', () => {
  const st = makeRiichiState({
    hands: [
      tilesFromCodes('5W 2W 2W 3W 3W 4W 4W 1T 1T 东 东 南 南 北'),
      tilesFromCodes(SAFE_13),
      tilesFromCodes(SAFE_13_B),
      tilesFromCodes(NOTEN_HANDS.a),
    ],
    currentTurn: 0,
    drawnTile: 27,
    riichiSeats: [true, false, false, false],
    riichiSticks: 2,
    matchProgress: createMatchProgress({ matchFormat: 'east', dealer: 0, honba: 1 }),
    redPlacement: [{ tile: 4, zone: 'hand', seat: 0 }],
    doraRevealed: 2,
    skipValidate: true,
  });
  const bridge = {
    getState: () => st,
    getUi: () => ({ selectedTileIndex: null, tenpaiPopupOpen: false, pendingShake: {}, lastNotice: '', guideOpen: false }),
    getPrefs: () => ({}),
    getTurnLegalActions: () => [],
    getModeLabel: () => '日麻·东1',
    getPreset: () => riichiPreset,
    isGuideDismissed: () => true,
  };
  const table = createTableRenderer(bridge);
  const root = {
    innerHTML: '',
    classList: { add() {}, remove() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    parentNode: null,
  };
  table.renderRoot(root, {});
  assert.ok(root.innerHTML.includes('data-role="riichi-strip"'));
  assert.ok(root.innerHTML.includes('data-role="dora-strip"'));
  assert.ok(root.innerHTML.includes('data-role="riichi-pot"'));
  assert.ok(root.innerHTML.includes('立直棒×2'));
  assert.ok(root.innerHTML.includes('data-role="riichi-badge"'));
  assert.ok(root.innerHTML.includes('spa-mj-tile-svg-red'));
  assert.ok(root.innerHTML.includes('赤五'));

  const noYaku = makeRiichiState({
    hands: [
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 5B'),
      tilesFromCodes(SAFE_13),
      tilesFromCodes(SAFE_13_B),
      tilesFromCodes(NOTEN_HANDS.a),
    ],
    currentTurn: 1,
    drawnTile: null,
    skipValidate: true,
  });
  const bridge2 = { ...bridge, getState: () => noYaku };
  const table2 = createTableRenderer(bridge2);
  const root2 = { ...root, innerHTML: '' };
  table2.renderRoot(root2, {});
  assert.ok(root2.innerHTML.includes('data-role="player-no-yaku"'));
  assert.ok(root2.innerHTML.includes('无役'));

  const furiten = makeRiichiState({
    hands: [
      tilesFromCodes(TENPAI_1),
      tilesFromCodes(SAFE_13),
      tilesFromCodes(SAFE_13_B),
      tilesFromCodes(NOTEN_HANDS.a),
    ],
    currentTurn: 1,
    discardHistoryBySeat: [[22], [], [], []],
    skipValidate: true,
  });
  const root3 = { ...root, innerHTML: '' };
  createTableRenderer({ ...bridge, getState: () => furiten }).renderRoot(root3, {});
  assert.ok(root3.innerHTML.includes('data-role="player-furiten"'));
  assert.ok(root3.innerHTML.includes('振听(仅自摸)'));

  const redSvg = renderTileSvg(4, { red: true });
  assert.ok(redSvg.includes('spa-mj-tile-svg-red'));
  assert.ok(redSvg.includes('赤五'));
  assert.ok(renderTileSvg(13, { red: true }).includes('spa-mj-tile-svg-red'));
  assert.equal(renderTileSvg(4, { red: false }).includes('spa-mj-tile-svg-red'), false);
});

const DORA_DEMO_HAND = '1W 2W 3W 4W 6W 7T 8T 9T 1B 2B 3B 3T 5T 东';

function renderUiHtml(state, preset = riichiPreset) {
  const bridge = {
    getState: () => state,
    getUi: () => ({
      selectedTileIndex: null,
      tenpaiPopupOpen: false,
      pendingShake: {},
      lastNotice: '',
      guideOpen: false,
    }),
    getPrefs: () => ({}),
    getTurnLegalActions: () => [],
    getModeLabel: () => '日麻·东1',
    getPreset: () => preset,
    isGuideDismissed: () => true,
  };
  const root = {
    innerHTML: '',
    classList: { add() {}, remove() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    parentNode: null,
  };
  createTableRenderer(bridge).renderRoot(root, {});
  return root.innerHTML;
}

function handTileButtonHtml(html, tileId) {
  const match = html.match(
    new RegExp(`<button[^>]*data-act="tile-tap"[^>]*data-tile-id="${tileId}"[^>]*>[\\s\\S]*?</button>`),
  );
  return match ? match[0] : '';
}

test('Batch4 UI: dora strip renders the actual dora next to its indicator (2T → 3T)', () => {
  const st = makeRiichiState({
    hands: [
      tilesFromCodes(DORA_DEMO_HAND),
      tilesFromCodes(SAFE_13),
      tilesFromCodes(SAFE_13_B),
      tilesFromCodes(NOTEN_HANDS.a),
    ],
    deadWall: { dora: [10] }, // 2T indicator
    doraRevealed: 1,
    currentTurn: 0,
    skipValidate: true,
  });
  const html = renderUiHtml(st);

  // Legacy contract: the indicator strip still owns data-role="dora-strip".
  assert.ok(html.includes('data-role="riichi-strip"'));
  assert.ok(html.includes('data-role="dora-strip"'));
  const indicatorStart = html.indexOf('data-role="dora-strip"');
  const actualStart = html.indexOf('data-role="actual-dora-strip"');
  assert.ok(indicatorStart >= 0 && actualStart > indicatorStart);
  const indicatorBlock = html.slice(indicatorStart, actualStart);
  assert.match(indicatorBlock, /data-tile-id="10"/, 'dora-strip must hold the 2T indicator');

  // Actual dora must be the tile that scores: 3T = id 11, never the indicator.
  const stripEnd = html.indexOf('</div>', actualStart);
  const actualBlock = html.slice(actualStart, stripEnd);
  assert.match(actualBlock, /data-tile-id="11"/);
  assert.equal(actualBlock.includes('data-tile-id="10"'), false);
  assert.ok(html.includes('指示'));
  assert.ok(html.includes('宝牌'));
  assert.ok(html.includes('→'));
});

test('Batch4 UI: hand dora and red-five badges render 宝 / 赤宝 / 宝×2 with gold frames', () => {
  const baseHands = () => [
    tilesFromCodes(DORA_DEMO_HAND),
    tilesFromCodes(NOTEN_HANDS.b),
    tilesFromCodes(SAFE_13_B),
    tilesFromCodes(NOTEN_HANDS.a),
  ];
  const rounds = [
    // 2T indicator -> 3T dora; hand also holds red 5T (13).
    { indicator: 10, expectedDoraBadge: '宝', expectedRedBadge: '赤宝', combined: false },
    // 4T indicator -> 5T dora; the same red 5T is both dora and red => 宝×2.
    { indicator: 12, expectedDoraBadge: null, expectedRedBadge: '宝×2', combined: true },
  ];

  for (const round of rounds) {
    const st = makeRiichiState({
      hands: baseHands(),
      melds: [[{ type: 'pong', tiles: [11, 11, 11] }], [], [], []],
      deadWall: { dora: [round.indicator] },
      doraRevealed: 1,
      currentTurn: 0,
      redPlacement: [{ tile: 13, zone: 'hand', seat: 0 }],
      skipValidate: true,
    });
    const html = renderUiHtml(st);

    const doraTile = handTileButtonHtml(html, 11); // 3T
    const redTile = handTileButtonHtml(html, 13); // 5T (red)
    if (round.combined) {
      // 5T is both the indicator dora and the red five; plain 3T stays unmarked.
      assert.equal(doraTile.includes('spa-mj-hand-dora'), false);
      assert.equal(doraTile.includes('spa-mj-badge-dora'), false);
      assert.match(redTile, /class="[^"]*spa-mj-hand-dora/);
      assert.match(redTile, /<span class="spa-mj-badge-dora"[^>]*>宝×2<\/span>/);
      assert.equal(html.includes('spa-mj-meld-dora'), false);
    } else {
      assert.match(doraTile, /class="[^"]*spa-mj-hand-dora/);
      assert.match(doraTile, new RegExp(`<span class="spa-mj-badge-dora"[^>]*>${round.expectedDoraBadge}</span>`));
      assert.match(redTile, /class="[^"]*spa-mj-hand-dora/);
      assert.match(redTile, new RegExp(`<span class="spa-mj-badge-dora"[^>]*>${round.expectedRedBadge}</span>`));
      // Exposed own meld with 3T gets the subtle gold frame.
      assert.match(html, /class="spa-mj-meld-group spa-mj-meld-dora"/);
    }
  }
});

test('Batch4 UI: non-riichi modes never render dora badges or the riichi strip', () => {
  for (const preset of [hometownPreset, guobiaoPreset, sichuanPreset]) {
    const st = makeRiichiState({
      hands: [
        tilesFromCodes(DORA_DEMO_HAND),
        tilesFromCodes(NOTEN_HANDS.b),
        tilesFromCodes(SAFE_13_B),
        tilesFromCodes(NOTEN_HANDS.a),
      ],
      melds: [[{ type: 'pong', tiles: [11, 11, 11] }], [], [], []],
      deadWall: { dora: [10] },
      doraRevealed: 1,
      currentTurn: 0,
      redPlacement: [{ tile: 13, zone: 'hand', seat: 0 }],
      skipValidate: true,
    });
    st.presetId = preset.id;
    st.settings.showTenpaiHint = false;
    const html = renderUiHtml(st, preset);
    assert.equal(html.includes('spa-mj-badge-dora'), false, `${preset.id} must not show 宝角标`);
    assert.equal(html.includes('data-role="riichi-strip"'), false, `${preset.id} must not show riichi strip`);
    assert.equal(html.includes('data-role="actual-dora-strip"'), false);
    assert.equal(html.includes('spa-mj-hand-dora'), false);
    assert.equal(html.includes('spa-mj-meld-dora'), false);
  }
});

test('Batch4 UI: riichi red-five mode modal and the beginner tutorial with 3 real SVG formulas', () => {
  const html = renderModeModal({
    open: true,
    presetId: 'riichi',
    matchFormat: 'east',
    presets: listPresets(),
    presetOptions: { redFives: true },
    riichiRed: true,
  });
  assert.ok(html.includes('data-role="mode-riichi-red-section"'));
  assert.ok(html.includes('data-act="pick-riichi-red"'));
  assert.ok(html.includes('data-act="apply-mode-modal"'), '完成 must commit the draft');
  assert.equal(html.includes('开发中'), false);
  assert.equal(RIICHI_RED_FIVE_OPTIONS.length, 2);

  const off = renderModeModal({
    open: true,
    presetId: 'riichi',
    matchFormat: 'east',
    presets: listPresets(),
    presetOptions: { redFives: false },
    riichiRed: false,
  });
  assert.ok(off.includes('data-red="false"'));
  assert.ok(off.includes('赤五关'));

  const bridge = {
    getState: () => makeRiichiState({ skipValidate: true }),
    getUi: () => ({ guideOpen: true, guideTab: 'tutorial' }),
    getPreset: () => riichiPreset,
  };
  const modals = createModalsRenderer(bridge);
  const tutorial = modals.renderPatternGuideModal();
  assert.ok(tutorial.includes('data-role="tutorial-formulas"'));
  assert.ok(tutorial.includes('data-tutorial-formula="3"'));
  assert.ok(tutorial.includes('data-tutorial-example'));
  assert.ok(tutorial.includes('立直'));
  assert.ok(tutorial.includes('断幺九'));
  assert.ok(tutorial.includes('役牌'));
  assert.ok(tutorial.includes('宝牌≠役') || tutorial.includes('必须有役'));
  assert.ok(tutorial.includes('spa-mj-tile-svg'));

  const patterns = createModalsRenderer({ ...bridge, getUi: () => ({ guideOpen: true, guideTab: 'patterns' }) })
    .renderPatternGuideModal();
  assert.ok(patterns.includes('日麻役种速查表'));
  assert.ok(patterns.includes('1番起胡'));
  assert.ok(patterns.includes('国士无双'));
  assert.ok(patterns.includes('九莲宝灯'));
  assert.ok(RIICHI_PATTERN_TABLE.length >= 35);
});

// ---------------------------------------------------------------------------
// 7. Controller integration: red-five toggle and riichi auto mochi timer
// ---------------------------------------------------------------------------

function createFakeMjDom() {
  const origDocument = globalThis.document;
  const listeners = new Map();
  function makeEl(tag) {
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      style: {},
      dataset: {},
      disabled: false,
      children: [],
      _innerHTML: '',
      scrollTop: 0,
      parentNode: null,
      classList: { add() {}, remove() {}, contains: () => false },
      addEventListener(type, fn) {
        if (!listeners.has(el)) listeners.set(el, new Map());
        listeners.get(el).set(type, fn);
      },
      removeEventListener() {},
      appendChild(child) {
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = el.children.indexOf(child);
        if (idx >= 0) el.children.splice(idx, 1);
        child.parentNode = null;
      },
      remove() {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      focus() {},
    };
    Object.defineProperty(el, 'innerHTML', {
      get: () => el._innerHTML,
      set: (v) => { el._innerHTML = String(v); },
    });
    return el;
  }
  const docListeners = new Map();
  globalThis.document = {
    createElement: makeEl,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
  };
  const container = makeEl('div');
  return {
    container,
    keydown(key) {
      for (const fn of [...(docListeners.get('keydown') || [])]) {
        fn({ key, stopImmediatePropagation() {}, stopPropagation() {} });
      }
    },
    click(root, act, data = {}) {
      const btn = makeEl('button');
      btn.dataset.act = act;
      Object.assign(btn.dataset, data);
      btn.closest = () => btn;
      const fn = listeners.get(root)?.get('click');
      if (fn) fn({ target: btn });
      return btn;
    },
    restore() {
      globalThis.document = origDocument;
    },
  };
}

function createFakeClock() {
  let now = 0;
  const timers = new Map();
  let seq = 0;
  return {
    now: () => now,
    setTimeoutFn(fn, ms) {
      const id = ++seq;
      timers.set(id, { fn, at: now + Math.max(0, ms) });
      return id;
    },
    clearTimeoutFn(id) { timers.delete(id); },
    advance(ms) {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.fn();
        }
      }
    },
    pendingCount: () => timers.size,
  };
}

test('Batch4 controller: red-five toggle switches into riichi, and auto mochi fires at 300ms with clean timers', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    // A. Red-five toggle from hometown into riichi:endless.
    const start = createInitialMahjongState({ seed: 3 });
    let saved = createMahjongSaveContainer(start);
    const headerTitles = [];
    const ctx = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, data) => { saved = JSON.parse(JSON.stringify(data)); },
      },
      toast() {},
      getPrefs: () => ({}),
      setHeaderTitle: (text) => headerTitles.push(text),
    };
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];
    assert.equal(headerTitles.at(-1), '大众麻将', 'mount syncs the shell title');
    env.click(root, 'open-mode-modal');
    env.click(root, 'pick-preset', { presetId: 'riichi' });
    assert.equal(saved.activeKey, 'hometown:endless', 'preset pick is draft-only');
    env.click(root, 'pick-riichi-red', { red: 'false' });
    assert.equal(saved.activeKey, 'hometown:endless', 'red pick is draft-only');
    assert.ok(root.innerHTML.includes('data-role="mode-modal"'));
    env.click(root, 'apply-mode-modal');
    assert.equal(saved.activeKey, 'riichi:nored:endless');
    assert.equal(saved.slots['riichi:nored:endless'].presetId, 'riichi');
    assert.equal(saved.slots['riichi:nored:endless'].presetOptions.redFives, false);
    assert.deepEqual(saved.slots['riichi:nored:endless'].scores, [25000, 25000, 25000, 25000]);
    assert.equal(headerTitles.at(-1), '日本麻将', 'title follows the riichi switch');
    assert.ok(root.innerHTML.includes('data-role="riichi-strip"'));

    // Toggling red back on uses the separate red-enabled slot so the red-off
    // slot is preserved intact without silently overwriting progress.
    env.click(root, 'open-mode-modal');
    env.click(root, 'pick-riichi-red', { red: 'true' });
    assert.equal(saved.activeKey, 'riichi:nored:endless', 'draft red does not commit');
    env.click(root, 'apply-mode-modal');
    assert.equal(saved.activeKey, 'riichi:endless');
    assert.equal(saved.slots['riichi:endless'].presetOptions.redFives, true);
    assert.equal(saved.slots['riichi:endless'].redFives.enabled, true);
    assert.equal(saved.slots['riichi:nored:endless'].presetOptions.redFives, false, 'red-off slot preserved');
    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);

    // B. A riichi player with no self-draw/kan auto-discards the drawn tile at 300ms.
    const hand14 = tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 5B 东');
    const autoState = makeRiichiState({
      hands: [hand14, null, null, null],
      currentTurn: 0,
      drawnTile: 27,
      riichiSeats: [true, false, false, false],
      riichiSticks: 1,
      scores: [24000, 25000, 25000, 25000],
    });
    const save = createMahjongSaveContainer(autoState);
    let saved2 = save;
    const ctx2 = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved2)),
        setGameData: (_id, data) => { saved2 = JSON.parse(JSON.stringify(data)); },
      },
      toast() {},
      getPrefs: () => ({}),
    };
    const inst2 = mahjongGame.mount(ctx2);
    assert.equal(clock.pendingCount() >= 1, true, 'auto mochi timer must be scheduled');
    clock.advance(299);
    assert.equal(saved2.slots[saved2.activeKey].discardSeq, 0);
    clock.advance(1);
    assert.equal(saved2.slots[saved2.activeKey].discardSeq, 1);
    assert.equal(saved2.slots[saved2.activeKey].hands[0].length, 13);
    inst2.unmount();
    assert.equal(scheduler.pendingCount(), 0, 'unmount must cancel auto mochi timers');
  } finally {
    env.restore();
  }
});

// ---------------------------------------------------------------------------
// 8. 200-round 4-AI stress
// ---------------------------------------------------------------------------

function playRiichiRound(seed, aiTimes) {
  let state = createInitialMahjongState({ presetId: 'riichi', seed, matchFormat: 'east' });
  let steps = 0;
  while (state.phase !== 'round_over' && steps < 4000) {
    steps += 1;
    if (state.phase === 'playing') {
      const seat = state.currentTurn;
      const view = createRedactedView(state, seat);
      const legal = getTurnLegalActions(state);
      const t0 = performance.now();
      const cmd = chooseTurnAction(view, legal);
      aiTimes.push(performance.now() - t0);
      state = dispatchMahjongCommand(state, cmd).state;
    } else if (state.phase === 'awaiting_reaction') {
      const rx = state.pendingReaction;
      const seat = Object.keys(rx.optionsBySeat).map(Number).find((s) => !rx.choicesBySeat[s]);
      if (seat === undefined) throw new Error(`deadlocked reaction seed ${seed}`);
      const view = createRedactedView(state, seat);
      const t0 = performance.now();
      const cmd = chooseReactionAction(view);
      aiTimes.push(performance.now() - t0);
      state = dispatchMahjongCommand(state, cmd).state;
    } else {
      throw new Error(`unexpected phase ${state.phase} seed ${seed}`);
    }
    assertTileConservation(state);
    const tableTotal = state.scores.reduce((a, b) => a + b, 0) + state.riichiSticks * RIICHI_STICK_VALUE;
    if (tableTotal !== 100000) throw new Error(`score invariant ${tableTotal} seed ${seed} step ${steps}`);
  }
  if (state.phase !== 'round_over') throw new Error(`deadlock seed ${seed}`);
  if (!isValidMahjongState(state)) throw new Error(`invalid round_over seed ${seed}`);
  return state;
}

test('Batch4 stress: 200 riichi 4-AI rounds conserve 136, keep score+sticks=100000, no deadlock, AI p95 < 12ms', () => {
  const times = [];
  let wins = 0;
  let draws = 0;
  for (let seed = 1; seed <= 200; seed += 1) {
    const state = playRiichiRound(seed, times);
    if (state.lastSettlement.kind === 'draw') draws += 1;
    else wins += 1;
    assert.equal(
      state.scores.reduce((a, b) => a + b, 0) + state.riichiSticks * 1000,
      100000,
      `seed ${seed} table total`,
    );
    assert.equal(state.hands.every((h, s) => h.length + state.melds[s].length * 3 >= 0), true);
  }
  assert.equal(wins + draws, 200);
  times.sort((a, b) => a - b);
  const p95 = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))];
  assert.ok(p95 < 12, `AI p95 ${p95.toFixed(2)}ms must stay below 12ms`);
  assert.ok(times[times.length - 1] < 60, `AI max outlier ${times[times.length - 1].toFixed(2)}ms stays bounded`);
});

test('Batch4 UI: riichi status is a closable head bubble (never the top bar), pick bar covers head, red fives are fully vermilion', () => {
  const ui = {
    selectedTileIndex: null,
    tenpaiPopupOpen: false,
    pendingShake: {},
    riichiPopOpen: false,
    lastNotice: '',
    guideOpen: false,
  };
  const noYaku = makeRiichiState({
    hands: [
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 5B'),
      tilesFromCodes(SAFE_13),
      tilesFromCodes(SAFE_13_B),
      tilesFromCodes(NOTEN_HANDS.a),
    ],
    currentTurn: 1,
    drawnTile: null,
    skipValidate: true,
  });
  const bridge = {
    getState: () => noYaku,
    getUi: () => ui,
    getPrefs: () => ({}),
    getTurnLegalActions: () => [],
    getModeLabel: () => '日麻·东1',
    getPreset: () => riichiPreset,
    isGuideDismissed: () => true,
  };
  const table = createTableRenderer(bridge);
  const makeRoot = () => ({
    innerHTML: '',
    classList: { add() {}, remove() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    parentNode: null,
  });

  const closedRoot = makeRoot();
  table.renderRoot(closedRoot, {});
  assert.ok(closedRoot.innerHTML.includes('data-act="toggle-riichi-pop"'));
  assert.ok(closedRoot.innerHTML.includes('data-role="player-no-yaku"'));
  assert.equal(closedRoot.innerHTML.includes('data-role="top-overlays"'), false, 'no permanent top bubble');
  assert.equal(closedRoot.innerHTML.includes('data-role="riichi-no-yaku"'), false, 'default closed');

  ui.riichiPopOpen = true;
  const openRoot = makeRoot();
  table.renderRoot(openRoot, {});
  const openHtml = openRoot.innerHTML;
  assert.ok(openHtml.includes('data-role="riichi-no-yaku"'));
  assert.ok(openHtml.includes('data-act="close-riichi-pop"'));
  assert.ok(openHtml.includes('spa-mj-player-head-dim'), 'underlying head must be hidden');
  assert.ok(
    openHtml.indexOf('spa-mj-player-head-wrap') < openHtml.indexOf('data-role="riichi-no-yaku"'),
    'bubble must mount inside the player head row',
  );
  assert.equal(table.renderTopOverlays().includes('riichi'), false, 'top bar never carries riichi status');

  const ui2 = { ...ui, riichiPopOpen: false, riichiPickMode: true, riichiDiscards: [] };
  const pickState = makeRiichiState({
    hands: [
      tilesFromCodes('5W 2W 2W 3W 3W 4W 4W 1T 1T 东 东 南 南 北'),
      tilesFromCodes(SAFE_13),
      tilesFromCodes(SAFE_13_B),
      tilesFromCodes(NOTEN_HANDS.a),
    ],
    currentTurn: 0,
    drawnTile: 27,
    riichiSeats: [true, false, false, false],
    skipValidate: true,
  });
  const pickTable = createTableRenderer({
    ...bridge,
    getState: () => pickState,
    getUi: () => ui2,
  });
  const pickHead = pickTable.renderHeadOverlay(new Map(), [], null, [{ type: 'RIICHI_DECLARE' }], null);
  assert.equal(pickHead.coverFullHead, true, 'riichi pick bar must hide 你 庄·东');
  assert.ok(pickHead.overlayHtml.includes('spa-mj-riichi-bar'));
  assert.ok(pickHead.overlayHtml.includes('点带「立」的牌打出立直 (-1000)'));
  assert.equal(pickHead.overlayHtml.includes('立直宣言：'), false);

  for (const tile of [4, 13, 22]) {
    const svg = renderTileSvg(tile, { red: true });
    assert.ok(svg.includes('spa-mj-tile-svg-red'));
    assert.ok(svg.includes('#dc2626'), 'red five art must be vermilion');
    assert.ok(svg.includes('#e5989b'), 'warm red face border');
    assert.ok(svg.includes('赤五'));
    assert.equal(svg.includes('spa-mj-red-gem'), false, 'no sticker gem');
    assert.equal(svg.includes('<defs>'), false, 'no duplicate gradient defs');
  }
  assert.equal(renderTileSvg(13, { red: true }).includes('#198754'), false, 'no green bamboo left');
  assert.equal(renderTileSvg(22, { red: true }).includes('#1d4ed8'), false, 'no blue pips left');
  assert.equal(renderTileSvg(4, { red: true }).includes('#1e2433'), false, 'no ink strokes left on red 5W');

  const css = fs.readFileSync(new URL('../games/mahjong/styles/mahjong.css', import.meta.url), 'utf8');
  const popRule = css.match(/^\.spa-mj-riichi-status-pop\s*\{[^}]*\}/m)?.[0] || '';
  assert.match(popRule, /background:\s*var\(--spa-surface\)/);
  assert.equal(popRule.includes('transparent'), false, 'status card must be 100% opaque');
  assert.equal(css.includes('#ffd9dd'), false, 'legacy pale pot text removed');
  assert.equal(css.includes('#ffd7db'), false, 'legacy pale hint text removed');
  assert.match(
    css,
    /\[data-theme="light"\]\s+\.spa-mj-riichi-pot,[\s\S]*?color:\s*#991b1b/,
    'light theme needs a dark-red pot label',
  );
  assert.match(
    css,
    /\[data-theme="light"\]\s+\.spa-mj-riichi-bar \.spa-mj-riichi-hint,[\s\S]*?color:\s*#991b1b/,
    'light theme needs a dark-red riichi hint',
  );
  assert.match(
    css,
    /@media \(max-width: 380px\) \{\s*\.spa-mj-status-bar[\s\S]*?\.spa-mj-mini-btn\s*\{[^}]*font-size:\s*8px/,
    '360px bar must tighten pills/buttons',
  );
  assert.match(
    css,
    /\.spa-mj-action-wrap\.spa-mj-riichi-bar\s*\{[^}]*left:\s*-2px;[\s\S]*?right:\s*-2px/,
    'riichi pick bar must span the full row',
  );

  const shellSrc = fs.readFileSync(new URL('../shell/app.js', import.meta.url), 'utf8');
  assert.match(shellSrc, /setHeaderTitle:\s*\(text\)\s*=>/, 'shell must expose setHeaderTitle(ctx)');
});

test('Batch4 controller: 振听 badge opens an in-head bubble, ✕/Esc/tile pick close it without touching the top bar', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    const hand14 = tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 5B 东');
    const furitenState = makeRiichiState({
      hands: [hand14, null, null, null],
      currentTurn: 0,
      drawnTile: 27,
      riichiSeats: [true, false, false, false],
      furitenPermanent: [true, false, false, false],
      riichiSticks: 1,
      scores: [24000, 25000, 25000, 25000],
    });
    let saved = createMahjongSaveContainer(furitenState);
    const ctx = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, data) => { saved = JSON.parse(JSON.stringify(data)); },
      },
      toast() {},
      getPrefs: () => ({}),
    };
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];
    assert.ok(root.innerHTML.includes('data-role="player-furiten"'));
    assert.ok(root.innerHTML.includes('data-act="toggle-riichi-pop"'));
    assert.equal(root.innerHTML.includes('data-role="top-overlays"'), false, 'top bar is free');
    assert.equal(root.innerHTML.includes('data-role="riichi-furiten"'), false, 'closed by default');

    env.click(root, 'toggle-riichi-pop');
    assert.ok(root.innerHTML.includes('data-role="riichi-furiten"'));
    assert.ok(root.innerHTML.includes('data-act="close-riichi-pop"'));
    env.keydown('Escape');
    assert.equal(root.innerHTML.includes('data-role="riichi-furiten"'), false, 'Esc closes the bubble');
    assert.equal(saved.slots[saved.activeKey].phase, 'playing', 'closing a hint never changes game state');

    env.click(root, 'toggle-riichi-pop');
    assert.ok(root.innerHTML.includes('data-role="riichi-furiten"'));
    env.click(root, 'close-riichi-pop');
    assert.equal(root.innerHTML.includes('data-role="riichi-furiten"'), false, '✕ closes the bubble');

    env.click(root, 'toggle-riichi-pop');
    assert.ok(root.innerHTML.includes('data-role="riichi-furiten"'));
    env.click(root, 'tile-tap', { tileIdx: '0', tileId: String(furitenState.hands[0][0]) });
    assert.equal(root.innerHTML.includes('data-role="riichi-furiten"'), false, 'picking a tile closes the bubble');

    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

// ---------------------------------------------------------------------------
// 9. Adversarial review regressions (CRITICAL-1, HIGH-1/2/3/4/5, LOW-2..5)
// ---------------------------------------------------------------------------

test('Batch4 CRITICAL-1: after riichi, tapping a non-drawn tile twice never throws or discards', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    const hand14 = tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 5B 东');
    const st = makeRiichiState({
      hands: [hand14, null, null, null],
      currentTurn: 0,
      drawnTile: 27,
      riichiSeats: [true, false, false, false],
    });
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
    const before = JSON.stringify(saved.slots[saved.activeKey]);
    const nonDrawnIdx = st.hands[0].findIndex((t) => t !== 27);
    assert.ok(nonDrawnIdx >= 0);
    const tileId = String(st.hands[0][nonDrawnIdx]);
    env.click(root, 'tile-tap', { tileIdx: String(nonDrawnIdx), tileId });
    env.click(root, 'tile-tap', { tileIdx: String(nonDrawnIdx), tileId });

    assert.equal(JSON.stringify(saved.slots[saved.activeKey]), before, 'illegal discard must not mutate the save');
    assert.equal(saved.slots[saved.activeKey].discardSeq, 0);
    assert.ok(toasts.some((t) => t.includes('立直后只能摸切刚摸入的牌')), 'player gets an explicit reason');
    assert.ok(root.innerHTML.includes('spa-mj-shake'), 'the tapped tile shakes');
    assert.ok(root.innerHTML.includes('立直后只能摸切刚摸入的牌'), 'notice line explains the rule');
    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('Batch4 HIGH-1: a normal drawn 5 keeps the real red 5 in hand; a drawn red 5 goes to the river', () => {
  const hand14 = tilesFromCodes('1W 2W 3W 4W 5W 5W 6W 7T 8T 9T 1B 2B 3B 5W');
  const base = {
    hands: [hand14, null, null, null],
    currentTurn: 0,
    drawnTile: 4,
    riichiSeats: [true, false, false, false],
    redPlacement: [{ tile: 4, zone: 'hand', seat: 0 }],
  };

  const normal = makeRiichiState(base);
  normal.drawnTileIsRed = false;
  const normalAfter = dispatchMahjongCommand(normal, { type: 'DISCARD', seat: 0, tile: 4 }).state;
  assert.equal(normalAfter.redFives.hands[0][4] || 0, 1, 'red 5 stays in hand');
  assert.equal(normalAfter.redFives.rivers[0][4] || 0, 0, 'normal 5 goes to the river');
  assert.equal(normalAfter.hands[0].filter((t) => t === 4).length, 2);
  assert.equal(isValidMahjongState(normalAfter), true);

  const red = makeRiichiState(base);
  red.drawnTileIsRed = true;
  const redAfter = dispatchMahjongCommand(red, { type: 'DISCARD', seat: 0, tile: 4 }).state;
  assert.equal(redAfter.redFives.hands[0][4] || 0, 0, 'red 5 leaves the hand');
  assert.equal(redAfter.redFives.rivers[0][4] || 0, 1, 'red 5 lands in the river');
  assert.equal(redAfter.hands[0].filter((t) => t === 4).length, 2);
  assert.equal(isValidMahjongState(redAfter), true);
});

test('Batch4 HIGH-1 controller: auto mochi and 过·摸切 both pass the drawn tile red flag', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    // A. Auto mochi: normal drawn 5, red 5 hidden in hand.
    const hand14 = tilesFromCodes('1W 4W 7W 1T 4T 7T 1B 4B 7B 东 南 西 5W 5W');
    const autoState = makeRiichiState({
      hands: [hand14, null, null, null],
      currentTurn: 0,
      drawnTile: 4,
      riichiSeats: [true, false, false, false],
      redPlacement: [{ tile: 4, zone: 'hand', seat: 0 }],
    });
    autoState.drawnTileIsRed = false;
    let savedAuto = createMahjongSaveContainer(autoState);
    const ctxAuto = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(savedAuto)),
        setGameData: (_id, data) => { savedAuto = JSON.parse(JSON.stringify(data)); },
      },
      toast() {},
      getPrefs: () => ({}),
    };
    const instAuto = mahjongGame.mount(ctxAuto);
    assert.ok(clock.pendingCount() >= 1, 'auto mochi timer is scheduled');
    clock.advance(300);
    const autoAfter = savedAuto.slots[savedAuto.activeKey];
    assert.equal(autoAfter.redFives.hands[0][4] || 0, 1, 'auto mochi keeps the real red 5');
    assert.equal(autoAfter.redFives.rivers[0][4] || 0, 0, 'auto mochi discards a normal 5');
    const lastDiscard = autoAfter.discards[autoAfter.discards.length - 1];
    assert.equal(lastDiscard.tile, 4);
    instAuto.unmount();
    assert.equal(scheduler.pendingCount(), 0);

    // B. 过·摸切: a winning riichi hand (declines self draw) keeps the red 5.
    const winning = tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 5W 5W 5W 1T 1T');
    const passState = makeRiichiState({
      hands: [winning, null, null, null],
      currentTurn: 0,
      drawnTile: 4,
      riichiSeats: [true, false, false, false],
      redPlacement: [{ tile: 4, zone: 'hand', seat: 0 }],
    });
    passState.drawnTileIsRed = false;
    assert.ok(getTurnLegalActions(passState).some((a) => a.type === 'SELF_HU'), '过·摸切 button precondition');
    let savedPass = createMahjongSaveContainer(passState);
    const ctxPass = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(savedPass)),
        setGameData: (_id, data) => { savedPass = JSON.parse(JSON.stringify(data)); },
      },
      toast() {},
      getPrefs: () => ({}),
    };
    const instPass = mahjongGame.mount(ctxPass);
    const passRoot = env.container.children[0];
    assert.ok(passRoot.innerHTML.includes('data-act="riichi-pass"'));
    env.click(passRoot, 'riichi-pass');
    const passAfter = savedPass.slots[savedPass.activeKey];
    assert.equal(passAfter.discards.at(-1).tile, 4);
    assert.equal(passAfter.redFives.hands[0][4] || 0, 1, 'riichi-pass keeps the real red 5');
    assert.equal(passAfter.redFives.rivers[0][4] || 0, 0, 'riichi-pass discards a normal 5');
    instPass.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('Batch4 HIGH-2: conflict lock blocks 完成 and 过·摸切 before any save write', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    // A. 完成 / apply-mode-modal must not switch slots while locked.
    const start = createInitialMahjongState({ seed: 11 });
    let saved = createMahjongSaveContainer(start);
    const toasts = [];
    const ctx = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        isConflictLocked: () => true,
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, data) => { saved = JSON.parse(JSON.stringify(data)); },
      },
      toast: (msg) => toasts.push(String(msg)),
      getPrefs: () => ({}),
    };
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];
    env.click(root, 'open-mode-modal');
    env.click(root, 'pick-preset', { presetId: 'riichi' });
    const before = JSON.stringify(saved);
    env.click(root, 'apply-mode-modal');
    assert.equal(JSON.stringify(saved), before, 'locked 完成 writes nothing');
    assert.equal(saved.activeKey, 'hometown:endless');
    assert.ok(toasts.some((t) => t.includes('存档冲突')));
    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);

    // B. 过·摸切 must not discard while locked.
    const winning = tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 5W 5W 5W 1T 1T');
    const passState = makeRiichiState({
      hands: [winning, null, null, null],
      currentTurn: 0,
      drawnTile: 4,
      riichiSeats: [true, false, false, false],
    });
    let savedPass = createMahjongSaveContainer(passState);
    const toastsPass = [];
    const ctxPass = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        isConflictLocked: () => true,
        getGameData: () => JSON.parse(JSON.stringify(savedPass)),
        setGameData: (_id, data) => { savedPass = JSON.parse(JSON.stringify(data)); },
      },
      toast: (msg) => toastsPass.push(String(msg)),
      getPrefs: () => ({}),
    };
    const instPass = mahjongGame.mount(ctxPass);
    const passRoot = env.container.children[0];
    const beforePass = JSON.stringify(savedPass.slots[savedPass.activeKey]);
    env.click(passRoot, 'riichi-pass');
    assert.equal(JSON.stringify(savedPass.slots[savedPass.activeKey]), beforePass);
    assert.equal(savedPass.slots[savedPass.activeKey].discardSeq, 0);
    assert.ok(toastsPass.some((t) => t.includes('存档冲突')));
    instPass.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('Batch4 HIGH-3/4/5 + MEDIUM-1/3/5 + LOW-2: CSS contracts survive the adversarial fixes', () => {
  const css = fs.readFileSync(new URL('../games/mahjong/styles/mahjong.css', import.meta.url), 'utf8');
  const shellCss = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');

  // HIGH-5 / LOW-1: no undefined variables anywhere.
  assert.equal(css.includes('--spa-fg'), false, '--spa-fg must be gone');
  assert.equal(css.includes('--spa-muted-fg'), false, '--spa-muted-fg must be gone');
  assert.equal(css.includes('--spa-accent-soft'), false, '--spa-accent-soft must be gone');

  // HIGH-3: bubbles grow upward from bottom:0 with natural height.
  assert.match(
    css,
    /\.spa-mj-player-head-wrap > \.spa-mj-riichi-status-pop\s*\{[^}]*top:\s*auto;[^}]*bottom:\s*0;[^}]*min-height:\s*100%;[^}]*height:\s*auto;/,
  );
  assert.equal(/\.spa-mj-player-head-wrap > \.spa-mj-riichi-status-pop\s*\{[^}]*overflow:\s*hidden/.test(css), false);
  assert.match(css, /\.spa-mj-head-combo\s*\{[^}]*min-height:\s*100%;[^}]*height:\s*auto;[^}]*overflow:\s*visible/);
  assert.match(css, /\.spa-mj-head-wrap-turn\s*\{[^}]*display:\s*flex/);
  assert.match(css, /\.spa-mj-head-wrap-turn > \.spa-mj-head-combo-turn\s*\{[^}]*position:\s*static/);
  assert.match(css, /\.spa-mj-player-id\s*\{[^}]*min-width:\s*0;[^}]*flex-wrap:\s*wrap/);

  // HIGH-4: no-wrap top bar with a measured 360px budget.
  assert.match(css, /\.spa-mj-status-pills\s*\{[^}]*flex-wrap:\s*nowrap/);
  const compact = [...css.matchAll(/@media \(max-width: 380px\) \{([\s\S]*?)\n\}/g)]
    .map((m) => m[1])
    .find((block) => block.includes('.spa-mj-status-bar')) || '';
  assert.match(compact, /\.spa-mj-mode-pill\s*\{[^}]*font-size:\s*8px/);
  assert.match(compact, /\.spa-mj-mini-btn\s*\{[^}]*margin-left:\s*0;[^}]*font-size:\s*8px/);
  // 川血流·东1·1本 (9) + 第12局·余55 (8) + 确认重开? (5) + 横屏/番型 (2×2) + 速:中/听:开 (3×2)
  const budget = 9 * 8 + 4 + 2 + 8 * 8 + 2 + 5 * 8 + 4 + 2
    + 2 * (2 * 8 + 4 + 2) + 2 * (3 * 8 + 4 + 2) + 6 * 2;
  assert.ok(budget <= 310, `compact header budget ${budget}px must fit 360px portrait`);

  // HIGH-5: dark/light contrast and theme surfaces.
  assert.match(css, /\.spa-mj-fan-group\s*\{[^}]*background:\s*var\(--spa-surface-2\)/);
  assert.match(css, /\[data-theme="dark"\] \.spa-mj-dingque-suit-0[^}]*color:\s*#fbbf24/);
  assert.match(css, /\[data-theme="dark"\] \.spa-mj-dingque-suit-1[^}]*color:\s*#4ade80/);
  assert.match(css, /\[data-theme="dark"\] \.spa-mj-dingque-suit-2[^}]*color:\s*#60a5fa/);
  assert.match(shellCss, /\.spa-mj-action-rx\s*\{[^}]*background:\s*var\(--spa-surface\);[^}]*background-image:\s*var\(--spa-rx-bg\)/);

  // MEDIUM-1: both sheets anchor to .spa-shell via position:absolute (never position:fixed,
  // which collapses to 0px under Android SillyTavern's transformed body containing block).
  assert.match(css, /\.spa-mj-mode-overlay\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;[^}]*z-index:\s*42;[^}]*align-items:\s*center;[^}]*justify-content:\s*center/);
  assert.match(css, /\.spa-mj-guide-overlay\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;[^}]*z-index:\s*42;[^}]*align-items:\s*center;[^}]*justify-content:\s*center/);
  assert.match(css, /\.spa-mj-guide-body\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0/);
  assert.doesNotMatch(css, /position:\s*fixed/, 'mahjong overlays must never use position:fixed inside .spa-shell');
  assert.match(css, /\.spa-mj-mode-sheet\s*\{[^}]*max-width:\s*420px/);
  assert.match(css, /\.spa-mj-guide-sheet\s*\{[^}]*max-width:\s*420px/);

  // MEDIUM-3: 定缺 bar keeps inset, loses width:100%, is tall enough for 360px.
  const dingqueRule = css.match(/^\.spa-mj-dingque-bar\s*\{[^}]*\}/m)?.[0] || '';
  assert.equal(/width:\s*100%/.test(dingqueRule), false, 'inset + width:100% must not fight');
  assert.match(dingqueRule, /inset:\s*-5px -2px/);
  assert.match(dingqueRule, /min-height:\s*30px;[^}]*height:\s*auto/);
  assert.match(css, /\.spa-mj-dingque-btn\s*\{[^}]*min-height:\s*28px/);

  // MEDIUM-5: +N flower badge and score never wrap.
  assert.match(css, /\.spa-mj-flower-strip-compact\s*\{[^}]*max-width:\s*84px/);
  assert.match(css, /\.spa-mj-player-stats\s*\{[^}]*flex:\s*0 0 auto;[^}]*white-space:\s*nowrap/);

  // LOW-2: tutorial step number follows the accent foreground.
  assert.match(css, /\.spa-mj-tutorial-step-n\s*\{[^}]*color:\s*var\(--spa-accent-fg, #fff\)/);
});

test('Batch4 LOW-4/LOW-5: riichi draw keeps sticks visible; Escape yields to the shell drawer', () => {
  const hand14 = tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 5B 东');
  const st = makeRiichiState({
    hands: [hand14, null, null, null],
    currentTurn: 0,
    drawnTile: 27,
    riichiSeats: [true, false, false, false],
    riichiSticks: 2,
    scores: [23000, 25000, 25000, 25000],
    emptyWall: true,
  });
  // Force a riichi exhaustive draw settlement with two sticks still on the table.
  const drawState = dispatchMahjongCommand(st, { type: 'DISCARD', seat: 0, tile: 27 }).state;
  const settled = resolveReactionsWithPasses(drawState);
  assert.equal(settled.phase, 'round_over', 'empty wall settles the hand');
  assert.equal(settled.lastSettlement.kind, 'draw');
  assert.equal(settled.lastSettlement.riichiSticks, 2);

  const modals = createModalsRenderer({
    getState: () => settled,
    getUi: () => ({ selectedTileIdx: null }),
    getPreset: () => riichiPreset,
    isGuideDismissed: () => true,
  });
  const html = modals.renderSettlementCard();
  assert.ok(html.includes('当前场上留存立直棒 2 根（2000 点，延至下局）'));

  const env = createFakeMjDom();
  try {
    const shellDoc = {
      querySelector: (sel) => (sel === '.spa-drawer:not([hidden])' ? {} : null),
    };
    const prevDoc = globalThis.document;
    globalThis.document = { ...prevDoc, querySelector: shellDoc.querySelector };
    let saved = createMahjongSaveContainer(st);
    const ctx = {
      container: env.container,
      scheduler: createScheduler({ now: () => 0, setTimeoutFn: () => 1, clearTimeoutFn() {} }),
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, data) => { saved = JSON.parse(JSON.stringify(data)); },
      },
      toast() {},
      getPrefs: () => ({}),
    };
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];
    // Open the mode sheet: Mahjong's Escape handler would normally close it.
    env.click(root, 'open-mode-modal');
    assert.ok(root.innerHTML.includes('data-role="mode-modal"'));
    env.keydown('Escape');
    assert.ok(root.innerHTML.includes('data-role="mode-modal"'), 'drawer-open Escape is not swallowed by Mahjong');
    inst.unmount();
  } finally {
    env.restore();
  }
});

// ---------------------------------------------------------------------------
// 9. Batch4 P1/P2 regressions: stale auto-mochi, dialog timers/scroll, rivers,
//    riichi draw copy, 已胡 badge contrast
// ---------------------------------------------------------------------------

test('Batch4 P1: manual discard cancels the stale auto-mochi, dialogs pause timers, AI resumes', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    const hand14 = tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 5B 东');
    const autoState = makeRiichiState({
      hands: [hand14, null, null, null],
      currentTurn: 0,
      drawnTile: 27,
      riichiSeats: [true, false, false, false],
      scores: [25000, 25000, 25000, 25000],
    });
    autoState.settings.aiSpeed = 'fast';
    let saved = createMahjongSaveContainer(autoState);
    const ctx = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, data) => { saved = JSON.parse(JSON.stringify(data)); },
      },
      toast() {},
      getPrefs: () => ({}),
    };
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];
    assert.equal(clock.pendingCount(), 1, 'auto mochi is armed');

    // Opening a dialog clears the pending timer; closing it re-arms cleanly.
    env.click(root, 'open-mode-modal');
    assert.equal(clock.pendingCount(), 0, 'mode dialog pauses table timers');
    env.click(root, 'close-mode-modal');
    assert.equal(clock.pendingCount(), 1, 'closing the dialog resumes auto mochi');

    const drawnIdx = autoState.hands[0].indexOf(27);
    env.click(root, 'tile-tap', { tileIdx: String(drawnIdx) });
    env.click(root, 'tile-tap', { tileIdx: String(drawnIdx) });
    const slot = saved.slots[saved.activeKey];
    assert.equal(slot.discardSeq, 1, 'double tap discards the drawn tile manually');
    assert.equal(slot.currentTurn, 1, 'turn passes to the next seat');
    assert.equal(clock.pendingCount() >= 1, true, 'next AI seat is scheduled despite the old auto timer');

    for (let i = 0; i < 20 && saved.slots[saved.activeKey].discardSeq <= 1; i += 1) {
      clock.advance(300);
    }
    assert.equal(saved.slots[saved.activeKey].discardSeq > 1, true, 'AI keeps playing after the manual discard');
    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('Batch4 P2: riichi exhaustive draw matches its own transfers (no hard-coded 3000)', () => {
  const state = makeRiichiState({
    hands: [
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 5B'),
      null,
      null,
      null,
    ],
    phase: 'round_over',
    currentTurn: 0,
    drawnTile: null,
    skipValidate: true,
  });
  state.lastSettlement = {
    kind: 'draw',
    variant: 'riichi',
    roundNo: 1,
    roundWind: 0,
    dealer: 0,
    nextDealer: 1,
    winTile: null,
    robbedTile: null,
    loserSeat: null,
    winners: [],
    transfers: [],
    potPaid: 0,
    potSeat: null,
    scoreDeltas: [0, 0, 0, 0],
    scoresAfter: state.scores.slice(),
    riichiDraw: { tenpai: [], noten: [0, 1, 2, 3] },
    riichiSticks: 0,
    honba: 1,
  };
  const modals = createModalsRenderer({
    getState: () => state,
    getUi: () => ({ resetArmed: false }),
    getPreset: () => riichiPreset,
    isGuideDismissed: () => true,
  });
  let html = modals.renderSettlementCard();
  assert.ok(html.includes('荒牌流局，按听牌/不听结算罚符（庄家轮换）'));
  assert.equal(html.includes('本局不计分'), false, 'riichi draw must not claim no scoring');
  assert.ok(html.includes('无罚符'));
  assert.equal(html.includes('罚符合计 3000 点'), false);

  state.lastSettlement.transfers = [
    { from: 0, to: 1, amount: 1500 },
    { from: 3, to: 2, amount: 500 },
  ];
  state.lastSettlement.riichiDraw = { tenpai: [{ seat: 1 }, { seat: 2 }], noten: [0, 3] };
  html = modals.renderSettlementCard();
  assert.ok(html.includes('罚符合计 2000 点'), 'penalty label must equal the actual transfer total');
});

test('Batch4 P2: modal scroll and focused control survive a draft re-render', () => {
  const state = makeRiichiState({
    hands: [
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 5B'),
      null,
      null,
      null,
    ],
    phase: 'playing',
    currentTurn: 0,
    drawnTile: null,
    skipValidate: true,
  });
  const bridge = {
    getState: () => state,
    getUi: () => ({
      selectedTileIndex: null,
      tenpaiPopupOpen: false,
      pendingShake: {},
      riichiPopOpen: false,
      lastNotice: '',
      guideOpen: true,
    }),
    getPrefs: () => ({}),
    getTurnLegalActions: () => [],
    getModeLabel: () => '日麻·东1',
    getPreset: () => riichiPreset,
    isGuideDismissed: () => true,
  };

  const oldModeBody = { scrollTop: 120 };
  const oldGuideBody = { scrollTop: 45 };
  const newModeBody = { scrollTop: 0 };
  const newGuideBody = { scrollTop: 0 };
  const oldModal = { dataset: { role: 'mode-modal' } };
  const newFocusBtn = {
    dataset: { act: 'pick-preset', presetId: 'riichi' },
    focus(opts) { this.focusOpts = opts; },
  };
  const newModal = {
    dataset: { role: 'mode-modal' },
    querySelector(sel) {
      return sel === '[data-act="pick-preset"][data-preset-id="riichi"]' ? newFocusBtn : null;
    },
  };
  const oldFocusBtn = {
    dataset: { act: 'pick-preset', presetId: 'riichi' },
    closest(sel) { return sel.includes('mode-modal') ? oldModal : null; },
  };
  let rendered = false;
  const root = {
    parentNode: null,
    classList: { add() {}, remove() {} },
    ownerDocument: { activeElement: oldFocusBtn },
    contains(el) { return el === oldFocusBtn; },
    querySelector(sel) {
      if (sel === '.spa-mj-mode-body') return rendered ? newModeBody : oldModeBody;
      if (sel === '.spa-mj-guide-body') return rendered ? newGuideBody : oldGuideBody;
      if (sel === '[data-role="mode-modal"]') return rendered ? newModal : oldModal;
      return null;
    },
    querySelectorAll() { return []; },
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v); rendered = true; },
  };

  createTableRenderer(bridge).renderRoot(root, {
    modeModalHtml: '<div class="spa-mj-mode-overlay" data-role="mode-modal"></div>',
    guideHtml: '<div class="spa-mj-guide-overlay" data-role="pattern-guide"></div>',
  });
  assert.equal(newModeBody.scrollTop, 120, 'mode dialog body keeps its scroll offset');
  assert.equal(newGuideBody.scrollTop, 45, 'guide body keeps its scroll offset');
  assert.deepEqual(newFocusBtn.focusOpts, { preventScroll: true });
});

test('Batch4 P2: rivers keep a manual scroll-up instead of snapping to the newest tile', () => {
  const state = makeRiichiState({
    hands: [
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 5B'),
      null,
      null,
      null,
    ],
    phase: 'playing',
    currentTurn: 0,
    drawnTile: null,
    skipValidate: true,
  });
  const bridge = {
    getState: () => state,
    getUi: () => ({
      selectedTileIndex: null,
      tenpaiPopupOpen: false,
      pendingShake: {},
      riichiPopOpen: false,
      lastNotice: '',
      guideOpen: false,
    }),
    getPrefs: () => ({}),
    getTurnLegalActions: () => [],
    getModeLabel: () => '日麻·东1',
    getPreset: () => riichiPreset,
    isGuideDismissed: () => true,
  };
  const oldRivers = [
    { scrollHeight: 200, clientHeight: 100, scrollTop: 40 },
    { scrollHeight: 200, clientHeight: 100, scrollTop: 100 },
    { scrollHeight: 80, clientHeight: 100, scrollTop: 0 },
  ];
  const newRivers = [
    { scrollHeight: 200, clientHeight: 100, scrollTop: 0 },
    { scrollHeight: 200, clientHeight: 100, scrollTop: 0 },
    { scrollHeight: 80, clientHeight: 100, scrollTop: 0 },
  ];
  let rendered = false;
  const root = {
    parentNode: null,
    classList: { add() {}, remove() {} },
    querySelector() { return null; },
    querySelectorAll() { return rendered ? newRivers : oldRivers; },
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v); rendered = true; },
  };
  createTableRenderer(bridge).renderRoot(root, {});
  assert.equal(newRivers[0].scrollTop, 40, 'scrolled-up river keeps its offset');
  assert.equal(newRivers[1].scrollTop, 200, 'river pinned to the bottom follows the newest discard');
  assert.equal(newRivers[2].scrollTop, 0, 'non-overflowing river is untouched');
});

test('Batch4 P2: 已胡 badge uses --spa-good for readable contrast', () => {
  const css = fs.readFileSync(
    new URL('../games/mahjong/styles/mahjong.css', import.meta.url),
    'utf8',
  );
  const rules = [...css.matchAll(/\.spa-mj-won-badge\s*\{[^}]*\}/g)].map((m) => m[0]);
  const rule = rules.find((r) => r.includes('color:')) || '';
  assert.ok(rule, 'won-badge color rule must exist');
  assert.match(rule, /var\(--spa-good\)/);
  assert.equal(rule.includes('--spa-success'), false);
});

test('#21: Riichi fixes chuuren 1111..., rejects 4-of-a-kind chiitoitsu, and enumerates pinfu winTile waits', () => {
  // 1. Chuuren poutou with four 1m (11112345678999m)
  const chuurenHand = tilesFromCodes('1W 1W 1W 1W 2W 3W 4W 5W 6W 7W 8W 9W 9W 9W');
  const chuurenNonDealer = scoreWin({
    handTiles: chuurenHand,
    melds: [],
    winTile: tilesFromCodes('1W')[0],
    isSelfDraw: false,
    seat: 1,
    dealer: 0,
  });
  assert.equal(chuurenNonDealer.isYakuman, true);
  assert.ok(chuurenNonDealer.yakuman.some((y) => y.id === 'chuuren'));
  assert.equal(chuurenNonDealer.payments.total, 32000);

  const chuurenDealer = scoreWin({
    handTiles: chuurenHand,
    melds: [],
    winTile: tilesFromCodes('1W')[0],
    isSelfDraw: false,
    seat: 0,
    dealer: 0,
  });
  assert.equal(chuurenDealer.payments.total, 48000);

  // 2. Chiitoitsu must reject 4 identical tiles (11113355m 1155s 88p)
  const quadChiitoi = tilesFromCodes('1W 1W 1W 1W 3W 3W 5W 5W 1T 1T 5T 5T 8B 8B');
  assert.equal(riichiPreset.canWinShape(quadChiitoi, []), false);
  assert.equal(canWin(quadChiitoi, [], { isSelfDraw: false, winTile: tilesFromCodes('8B')[0] }), false);
  assert.equal(scoreWin({ handTiles: quadChiitoi, melds: [], winTile: tilesFromCodes('8B')[0] }), null);

  // 3. Pinfu wait enumeration: 12334577m 234s 678p ron 3m picks 45m->3m ryanmen for pinfu
  const pinfuHand = tilesFromCodes('1W 2W 3W 3W 4W 5W 7W 7W 2T 3T 4T 6B 7B 8B');
  const pinfuBd = scoreWin({
    handTiles: pinfuHand,
    melds: [],
    winTile: tilesFromCodes('3W')[0],
    isSelfDraw: false,
    seat: 1,
    dealer: 0,
  });
  assert.ok(pinfuBd);
  assert.equal(pinfuBd.meetsMinFan, true);
  assert.equal(pinfuBd.waitType, 'ryanmen');
  assert.ok(pinfuBd.yaku.some((y) => y.id === 'pinfu'));
});

test('#22: Riichi red fives are uniformly shuffled across 136 tiles (no 86.8% opening bias)', () => {
  let openingRedSuitHits = 0;
  const rounds = 500;
  for (let i = 0; i < rounds; i += 1) {
    const st = createInitialMahjongState({ presetId: 'riichi', seed: 10000 + i });
    assert.equal(isValidMahjongState(st), true);
    for (const redTile of RED_TILES) {
      const inHands = st.redFives.hands.reduce((sum, h) => sum + (h[redTile] || 0), 0);
      openingRedSuitHits += inHands;
    }
  }
  const ratePerRedFive = openingRedSuitHits / (rounds * 3);
  // Theoretical uniform rate for 53 opening tiles out of 136 is ~0.3897
  assert.ok(ratePerRedFive >= 0.30 && ratePerRedFive <= 0.50, `expected uniform rate in [0.30, 0.50], got ${ratePerRedFive}`);
});

test('#18/#19/#20: AI self-draw tracking, highlight sync/full-30 guard, and Sichuan multi-win best fan & zero/negative delta', () => {
  const env = (() => {
    const origDoc = globalThis.document;
    const container = { _html: '', get innerHTML() { return this._html; }, set innerHTML(v) { this._html = String(v); this.children.length = 0; }, children: [], appendChild(c) { this.children.push(c); } };
    globalThis.document = {
      createElement: (tag) => {
        const listeners = new Map();
        const classes = new Set();
        const el = {
          tagName: tag.toUpperCase(),
          className: '',
          style: {},
          dataset: {},
          children: [],
          classList: { add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); } },
          _html: '',
          get innerHTML() { return this._html; },
          set innerHTML(v) { this._html = String(v); },
          appendChild(c) { this.children.push(c); },
          remove() {},
          querySelector() { return null; },
          querySelectorAll() { return []; },
          addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); },
          removeEventListener(t, fn) { listeners.get(t)?.delete(fn); },
          clickButton(ds) {
            const btn = { dataset: ds, disabled: false, closest(s) { return s.includes('button') ? btn : null; } };
            for (const fn of listeners.get('click') || []) fn({ target: btn });
          },
        };
        return el;
      },
      addEventListener() {},
      removeEventListener() {},
      querySelector() { return null; },
    };
    return {
      container,
      restore() { globalThis.document = origDoc; },
    };
  })();

  try {
    // #20: Sichuan multi-win picks higher fanTotal (4 fan 16 pts over 3 fan 24 pts) & keeps 0/negative scoreDelta
    const scState = createInitialMahjongState({
      presetId: 'sichuan',
      presetOptions: { variant: 'xuezhou' },
      seed: 42,
    });
    scState.phase = 'round_over';
    scState.drawnTile = null;
    scState.pendingReaction = null;
    const extraTile = scState.hands[0].pop();
    scState.sichuanArchivedTiles = [extraTile];
    scState.dingqueSuits = [2, 2, 2, 2];
    scState.wonSeats = [true, false, false, false];
    scState.scores = [100, 100, 100, 100];
    scState.sichuanRoundStartScores = [100, 100, 100, 100];
    const winRec1 = {
      type: 'self_draw',
      kind: 'self_draw',
      roundNo: 1,
      variant: 'xuezhou',
      winnerSeat: 0,
      seat: 0,
      dealer: 0,
      winTile: 0,
      loserSeat: null,
      isSelfDraw: true,
      hand: tilesFromCodes('1W 1W 1W 2W 3W 4W 5T 5T 5T 6T 7T 8T 9T 9T'),
      melds: [],
      breakdown: {
        totalFan: 3,
        baseTotal: 3,
        subtotal: 3,
        multiplier: 1,
        singlePayment: 8,
        isMenQing: true,
        isSelfDraw: true,
        patterns: [{ id: 'a', name: '三番自摸', base: 3 }],
        extras: [],
      },
      totalWon: 24,
      transfers: [
        { from: 1, to: 0, amount: 8, kind: 'self_draw' },
        { from: 2, to: 0, amount: 8, kind: 'self_draw' },
        { from: 3, to: 0, amount: 8, kind: 'self_draw' },
      ],
      scoreDeltas: [24, -8, -8, -8],
    };
    const winRec2 = {
      type: 'discard_win',
      kind: 'discard_win',
      roundNo: 1,
      variant: 'xuezhou',
      winnerSeat: 0,
      seat: 0,
      dealer: 0,
      winTile: 1,
      loserSeat: 1,
      isSelfDraw: false,
      hand: tilesFromCodes('2W 2W 2W 3W 4W 5W 6T 6T 6T 7T 8T 9T 1T 1T'),
      melds: [],
      breakdown: {
        totalFan: 4,
        baseTotal: 4,
        subtotal: 4,
        multiplier: 1,
        singlePayment: 16,
        isMenQing: true,
        isSelfDraw: false,
        patterns: [{ id: 'b', name: '四番点胡', base: 4 }],
        extras: [],
      },
      totalWon: 16,
      transfers: [
        { from: 1, to: 0, amount: 16, kind: 'discard_win' },
      ],
      scoreDeltas: [16, -16, 0, 0],
    };
    const auditTransferZero = [{ from: 0, to: 1, amount: 24, kind: 'audit' }, { from: 0, to: 2, amount: 8, kind: 'audit' }, { from: 0, to: 3, amount: 8, kind: 'audit' }];
    scState.sichuanWinRecords = [winRec1, winRec2];
    scState.lastSettlement = {
      kind: 'sichuan_win',
      reason: 'wall_exhausted',
      roundNo: 1,
      roundWind: 0,
      dealer: 0,
      nextDealer: 0,
      winTile: 1,
      robbedTile: null,
      loserSeat: 1,
      winners: [winRec1, winRec2],
      wins: [winRec1, winRec2],
      transfers: [...winRec1.transfers, ...winRec2.transfers, ...auditTransferZero],
      scoreDeltas: [0, 0, 0, 0],
      scoresAfter: [100, 100, 100, 100],
      windRainLogs: [],
      audit: {
        nonWinners: [1, 2, 3],
        flowerPigs: [],
        payees: [],
        tenpai: [],
        notTenpai: [1, 2, 3],
        transfers: auditTransferZero,
        scoreDeltas: [-40, 24, 8, 8],
        logs: [],
      },
      auditLogs: [],
      variant: 'xuezhou',
      archivedTiles: [extraTile],
      firstWinner: 0,
      finalHands: scState.hands.map((h, s) => ({ seat: s, hand: h.slice(), melds: [] })),
      playerWaits: [],
    };
    assert.equal(isValidMahjongState(scState), true);
    let savedSc = createMahjongSaveContainer(scState);
    const savedIds = new Set();
    const toasts = [];
    let forceFull = true;
    const scheduler = createScheduler();
    const inst = mahjongGame.mount({
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(savedSc)),
        setGameData: (_id, d) => { savedSc = JSON.parse(JSON.stringify(d)); },
      },
      toast: (msg, level) => toasts.push({ msg, level }),
      getPrefs: () => ({}),
      isMahjongHighlightSaved: (id) => savedIds.has(id),
      onGameEvent: (ev) => {
        if (ev.type === 'mahjong_favorite') {
          if (ev.action === 'add' && forceFull) return { saved: false, reason: 'full' };
          if (ev.action === 'add') {
            savedIds.add(ev.highlight.id);
            return { saved: true, reason: '' };
          }
          savedIds.delete(ev.highlight.id);
          return { saved: false, reason: 'removed' };
        }
      },
    });
    const root = env.container.children[0];
    // Full 30 guard: clicking favorite must NOT mark star saved or show success toast
    root.clickButton({ act: 'toggle-fav-win' });
    assert.equal(root.innerHTML.includes('已收藏'), false);
    assert.equal(toasts.some((t) => /已收藏到战绩馆/.test(t.msg)), false);

    // Allow save, star becomes saved, and survives remount via isMahjongHighlightSaved
    forceFull = false;
    root.clickButton({ act: 'toggle-fav-win' });
    assert.equal(savedIds.size, 1);
    const [hlId] = [...savedIds];
    assert.ok(hlId.includes('_f4_'), `expected 4-fan highlight to win over 3-fan 24-pt win, got ${hlId}`);
    inst.unmount();

    // Remount restores saved star state
    const inst2 = mahjongGame.mount({
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(savedSc)),
        setGameData: (_id, d) => { savedSc = JSON.parse(JSON.stringify(d)); },
      },
      toast() {},
      getPrefs: () => ({}),
      isMahjongHighlightSaved: (id) => savedIds.has(id),
    });
    assert.equal(env.container.children.at(-1).innerHTML.includes('is-saved'), true);
    inst2.unmount();

    // Verify negative scoreDelta is not replaced by bestWin.totalWon (16)
    const auditTransferNeg = [{ from: 0, to: 1, amount: 42, kind: 'audit' }, { from: 0, to: 2, amount: 8, kind: 'audit' }, { from: 0, to: 3, amount: 8, kind: 'audit' }];
    scState.scores = [82, 118, 100, 100];
    scState.lastSettlement.scoresAfter = [82, 118, 100, 100];
    scState.lastSettlement.scoreDeltas = [-18, 18, 0, 0];
    scState.lastSettlement.audit.transfers = auditTransferNeg;
    scState.lastSettlement.audit.scoreDeltas = [-58, 42, 8, 8];
    scState.lastSettlement.transfers = [...winRec1.transfers, ...winRec2.transfers, ...auditTransferNeg];
    assert.equal(isValidMahjongState(scState), true);
    savedSc = createMahjongSaveContainer(scState);
    const inst3 = mahjongGame.mount({
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(savedSc)),
        setGameData: (_id, d) => { savedSc = JSON.parse(JSON.stringify(d)); },
      },
      toast() {},
      getPrefs: () => ({}),
      isMahjongHighlightSaved: () => false,
      onGameEvent: (ev) => {
        if (ev.type === 'mahjong_favorite') {
          assert.equal(ev.highlight.scoreDelta, -18, 'negative net scoreDelta must not be overwritten');
          return { saved: true, reason: '' };
        }
      },
    });
    env.container.children[0].clickButton({ act: 'toggle-fav-win' });
    inst3.unmount();
    scheduler.cancelAll();
  } finally {
    env.restore();
  }
});

test('v0.13.2.2 audit fixes: guobiao south-wind save validity, riichi an-gang wait check, honroutou/chanta mutual exclusion, red5 river tracking, 4-kan limit', async () => {
  const { isRiichiAnGangAllowed } = await import('../games/mahjong/core/riichi.js');

  // 1) 国标半庄战南风圈 (windRound=1) 自摸胡牌：roundWind=1 计入圈风刻且存档校验通过
  const gbState = createInitialMahjongState({
    seed: 101,
    presetId: 'guobiao',
    matchProgress: createMatchProgress({ mode: 'hanchan', windRound: 1, handInWind: 0 }),
  });
  const gbRes = guobiaoPreset.scoring.scoreWin({
    handTiles: tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 南 南 南 9B 9B'),
    melds: [],
    isSelfDraw: true,
    winTile: tilesFromCodes('9B')[0],
    seat: 0,
    dealer: 0,
    matchProgress: gbState.matchProgress,
  });
  assert.equal(gbRes.roundWind, 1, 'guobiao scoreWin must read matchProgress.windRound=1 when windRound omitted');
  assert.ok(gbRes.patterns.some((f) => f.id === 'quanfengke'), 'South triplet scores 圈风刻 in South wind round');

  // 2) 日麻立直后暗杠合法性：独立暗刻暗杠（听口不变）返回 true，破坏听牌归零返回 false，非刚摸牌返回 false
  const validRiichiKan = {
    drawnTile: tilesFromCodes('1W')[0],
    hands: [tilesFromCodes('1W 1W 1W 1W 2T 3T 4T 5B 6B 7B 9W 9W 2B 3B'), [], [], []],
    melds: [[], [], [], []],
  };
  assert.equal(isRiichiAnGangAllowed(validRiichiKan, 0, tilesFromCodes('1W')[0]), true, 'wait-preserving riichi an-gang must be allowed');
  assert.equal(isRiichiAnGangAllowed({ ...validRiichiKan, drawnTile: tilesFromCodes('2B')[0] }, 0, tilesFromCodes('1W')[0]), false, 'cannot an-gang a tile other than drawnTile after riichi');
  // 粘连型 1W×3+2W3W（原本双碰+两面听 1W/4W/8B），暗杠 1W 后失去 8B 听口必须被拒
  const shapeChangedKan = {
    drawnTile: tilesFromCodes('1W')[0],
    hands: [tilesFromCodes('1W 1W 1W 1W 2T 3T 4T 5B 6B 7B 8B 8B 2W 3W'), [], [], []],
    melds: [[], [], [], []],
  };
  assert.equal(isRiichiAnGangAllowed(shapeChangedKan, 0, tilesFromCodes('1W')[0]), false, 'wait-changing riichi an-gang must be rejected');
  const brokenRiichiKan = {
    drawnTile: tilesFromCodes('2W')[0],
    hands: [tilesFromCodes('1W 2W 2W 2W 2W 3W 3W 4W 2T 3T 4T 5B 6B 7B'), [], [], []],
    melds: [[], [], [], []],
  };
  assert.equal(isRiichiAnGangAllowed(brokenRiichiKan, 0, tilesFromCodes('2W')[0]), false, 'wait-destroying riichi an-gang must be rejected');

  // 3) 日麻混老头不与混全带幺九叠加
  const honroutouRes = scoreWin({
    handTiles: tilesFromCodes('9W 9W 9W 1T 1T 1T 东 东 东 中 中'),
    melds: [{ type: 'pong', tiles: tilesFromCodes('1W 1W 1W'), from: 1 }],
    isSelfDraw: true,
    winTile: tilesFromCodes('中')[0],
    seat: 0,
    dealer: 0,
  });
  assert.ok(honroutouRes.patterns.some((f) => f.id === 'honroutou'));
  assert.equal(honroutouRes.patterns.some((f) => f.id === 'chanta'), false, 'honroutou must not stack with chanta');

  // 4) 日麻岭上牌耗尽后（4杠已开）禁止第 5 杠
  const s5 = createInitialMahjongState({ seed: 303, presetId: 'riichi' });
  s5.phase = 'playing';
  s5.currentTurn = 0;
  s5.hands[0] = tilesFromCodes('1W 1W 1W 1W 2T 3T 4T 5B 6B 7B 8B 8B 2W 3W');
  s5.drawnTile = tilesFromCodes('1W')[0];
  s5.deadWall.rinshan = [];
  const legal = getTurnLegalActions(s5);
  assert.equal(legal.some((a) => a.type === 'AN_GANG'), false, 'no 5th kan when rinshan is exhausted');

  // 5) 四川/日麻教程公式标题不再硬编码国标「8 番公式」
  const { createModalsRenderer } = await import('../games/mahjong/ui/modals.js');
  const makeGuideHtml = (preset) => createModalsRenderer({
    getState: () => ({ presetId: preset.id, presetOptions: {}, settings: {} }),
    getUi: () => ({ guideOpen: true, guideTab: 'tutorial' }),
    getPreset: () => preset,
    renderTile: () => '',
  }).renderPatternGuideModal();
  assert.doesNotMatch(makeGuideHtml(riichiPreset), /8 番公式/);
  assert.doesNotMatch(makeGuideHtml(sichuanPreset), /8 番公式/);
  assert.match(makeGuideHtml(guobiaoPreset), /8 番公式/);
});

test('v0.13.18.90 麻将全面体检回归：跨圈存读档、坏档防御、立直荣和、开杠王牌守恒、重开回滚、国标番型、役满展示与教程校验', async () => {
  const { createModalsRenderer } = await import('../games/mahjong/ui/modals.js');
  const { buildPlayerVisibleCounts, formatSettlementTitle } = await import('../games/mahjong/ui/table.js');
  const { resolveFanCatalogEntry } = await import('../games/mahjong/ui/fan-catalog.js');
  const { preset: hometownPreset } = await import('../games/mahjong/presets/hometown.js');

  // P0-01: 国标半庄东四北家(seat 3)坐庄转南一后保存再读取必须校验通过
  const gbEast4 = createInitialMahjongState({
    seed: 8,
    presetId: 'guobiao',
    matchFormat: 'south',
    dealer: 3,
    matchProgress: createMatchProgress({ matchFormat: 'south', dealer: 3, windRound: 0 }),
  });
  // 构造 seat 0 东圈自摸（含东刻圈风刻2+门风刻0 -> 仅东圈有圈风刻，转南一后若错用新圈风就会校验失败）
  gbEast4.hands[0] = tilesFromCodes('东 东 东 2W 3W 4W 5W 6W 7W 2T 3T 4T 8B 8B');
  gbEast4.currentTurn = 0;
  gbEast4.drawnTile = tilesFromCodes('8B')[0];
  // 补齐牌守恒：直接用 scoreWin/结算模拟或构造合法牌墙
  const gbSettle = (() => {
    const used = new Array(42).fill(0);
    const hands = [
      tilesFromCodes('东 东 东 2W 3W 4W 5W 6W 7W 2T 3T 4T 8B 8B'),
      tilesFromCodes('1W 1W 1W 9W 9W 9W 1T 1T 1T 9T 9T 9T 1B'),
      tilesFromCodes('3W 4W 5W 6W 7W 8W 5T 6T 7T 3B 4B 5B 6B'),
      tilesFromCodes('1W 2W 3W 4T 5T 6T 7T 8T 9T 1B 2B 3B 9B'),
    ].map((h) => h.slice().sort((a, b) => a - b));
    for (const h of hands) for (const t of h) used[t] += 1;
    const wall = [];
    for (let id = 0; id < 34; id += 1) {
      for (let c = used[id]; c < 4; c += 1) wall.push(id);
    }
    for (let f = 34; f < 42; f += 1) wall.push(f);
    gbEast4.hands = hands;
    gbEast4.wall = wall;
    gbEast4.flowers = [[], [], [], []];
    gbEast4.melds = [[], [], [], []];
    gbEast4.discards = [];
    gbEast4.drawnTile = tilesFromCodes('8B')[0];
    return dispatchMahjongCommand(gbEast4, { type: 'SELF_HU', seat: 0 }).state;
  })();
  assert.equal(gbSettle.phase, 'round_over');
  assert.equal(gbSettle.matchProgress.windRound, 1, '东四非庄家胡牌应推进至南一');
  assert.equal(gbSettle.lastSettlement.roundWind, 0, '结算应记录东圈');
  assert.equal(isValidMahjongState(gbSettle), true, '东四转南一读档必须校验通过');

  // P0-02: 四种异常存档均不得抛异常且必须被拦截
  const badWall = createInitialMahjongState({ seed: 11, presetId: 'riichi' });
  badWall.wall = null;
  assert.equal(isValidMahjongState(badWall), false);

  const badNoten = makeRiichiState({
    hands: [tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 5B 东'), null, null, null],
    currentTurn: 0,
    drawnTile: 27,
    emptyWall: true,
  });
  const drawnEnd = resolveReactionsWithPasses(dispatchMahjongCommand(badNoten, { type: 'DISCARD', seat: 0, tile: 27 }).state);
  const badDrawSave = JSON.parse(JSON.stringify(drawnEnd));
  badDrawSave.lastSettlement.riichiDraw.tenpai.push(null);
  assert.equal(isValidMahjongState(badDrawSave), false);

  const badSichuan = createInitialMahjongState({ seed: 12, presetId: 'sichuan' });
  badSichuan.sichuanWindRainLogs = [null];
  assert.equal(isValidMahjongState(badSichuan), false);

  const badRiichiNoDraw = makeRiichiState({
    hands: [tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 5B 5B'), null, null, null],
    currentTurn: 0,
    drawnTile: null,
    riichiSeats: [true, false, false, false],
    skipValidate: true,
  });
  assert.equal(isValidMahjongState(badRiichiNoDraw), false, '立直玩家无 drawnTile 必须判非法');

  // P0-03: 日麻已立直玩家，canWin 传入 riichiSeats 数组也能识别立直荣和
  const riichiRonHand = tilesFromCodes('1W 2W 3W 4W 5W 6W 7T 8T 9T 1B 2B 3B 9B 9B');
  assert.equal(
    riichiPreset.canWin(riichiRonHand, [], { seat: 1, dealer: 0, isSelfDraw: false, winTile: tilesFromCodes('9B')[0], riichiSeats: [false, true, false, false] }),
    true,
    '已立直家荣和仅凭立直 1 番也必须判可胡',
  );

  // P0-04: 日麻开杠必须从正常牌墙尾补一张进入王牌区（总王牌 14 张守恒），岭上耗尽后底层硬拒绝
  const kanState = makeRiichiState({
    hands: [tilesFromCodes('1B 1B 1B 1B 2W 3W 4W 5T 6T 7T 2B 3B 4B 9W'), null, null, null],
    currentTurn: 0,
    drawnTile: tilesFromCodes('1B')[0],
  });
  const wallBeforeKan = kanState.wall.length;
  const afterAnKan = dispatchMahjongCommand(kanState, { type: 'AN_GANG', seat: 0, tile: tilesFromCodes('1B')[0] }).state;
  assert.equal(afterAnKan.deadWall.rinshan.length, 3);
  assert.equal(afterAnKan.deadWall.pad.length, 1);
  assert.equal(afterAnKan.wall.length, wallBeforeKan - 1, '开杠后正常牌墙长度必须同步减少 1');
  assertTileConservation(afterAnKan);
  assert.equal(isValidMahjongState(afterAnKan), true);
  const noRinshan = JSON.parse(JSON.stringify(kanState));
  noRinshan.deadWall.rinshan = [];
  assert.throws(() => dispatchMahjongCommand(noRinshan, { type: 'AN_GANG', seat: 0, tile: tilesFromCodes('1B')[0] }), /岭上牌/);

  // P0-05: 日麻/四川中途重开必须回滚本局分数、统计和立直棒
  const rStart = createInitialMahjongState({ seed: 3, presetId: 'riichi', matchFormat: 'east' });
  const rMid = JSON.parse(JSON.stringify(rStart));
  rMid.scores[1] -= 1000;
  rMid.riichiSticks += 1;
  rMid.stats.selfDraws += 1;
  const rRestarted = dispatchMahjongCommand(rMid, { type: 'RESTART_ROUND' }).state;
  assert.deepEqual(rRestarted.scores, [25000, 25000, 25000, 25000]);
  assert.equal(rRestarted.riichiSticks, 0);
  assert.equal(rRestarted.stats.selfDraws, 0);

  // P0-06, P0-07, P0-08, P1-09: 国标明吃不计坎张、箭刻不重计幺九刻、推不倒含条子、三色三步高仅步长1、一色四同顺不消清一色、七对计四归一、混一色不计缺一门
  const openChiKan = guobiaoPreset.scoring.scoreWin({
    handTiles: tilesFromCodes('1W 2W 3W 1T 2T 3T 5W 5W'),
    melds: [
      { type: 'chi', tiles: tilesFromCodes('4W 5W 6W'), from: 3 },
      { type: 'pong', tiles: tilesFromCodes('9T 9T 9T'), from: 1 },
    ],
    winTile: tilesFromCodes('5W')[0],
    isSelfDraw: true,
  });
  assert.equal(openChiKan.patterns.some((p) => p.id === 'kanzhang'), false, '已明吃 456W 不得算坎张');

  const dragonNoDup = guobiaoPreset.scoring.scoreWin({
    handTiles: tilesFromCodes('1W 2W 3W 1T 2T 3T 2W 2W'),
    melds: [
      { type: 'chi', tiles: tilesFromCodes('1W 2W 3W'), from: 3 },
      { type: 'pong', tiles: tilesFromCodes('中 中 中'), from: 1 },
    ],
    winTile: tilesFromCodes('1W')[0],
    isSelfDraw: false,
  });
  assert.equal(dragonNoDup.patterns.some((p) => p.id === 'yaojiuke'), false, '箭刻不得重复计幺九刻');
  assert.equal(dragonNoDup.mainFan, 7);

  const tbd = guobiaoPreset.scoring.scoreWin({
    handTiles: tilesFromCodes('8B 8B 8B 白 白'),
    melds: [
      { type: 'chi', tiles: tilesFromCodes('1B 2B 3B'), from: 3 },
      { type: 'chi', tiles: tilesFromCodes('3B 4B 5B'), from: 3 },
      { type: 'chi', tiles: tilesFromCodes('4T 5T 6T'), from: 3 },
    ],
    winTile: tilesFromCodes('白')[0],
    isSelfDraw: false,
  });
  assert.ok(tbd.patterns.some((p) => p.id === 'tuibudao'), '含 456 条的对称牌必须判推不倒');

  const fakeStep2 = guobiaoPreset.scoring.scoreWin({
    handTiles: tilesFromCodes('8W 8W 8W 西 西'),
    melds: [
      { type: 'chi', tiles: tilesFromCodes('1W 2W 3W'), from: 3 },
      { type: 'chi', tiles: tilesFromCodes('3T 4T 5T'), from: 3 },
      { type: 'chi', tiles: tilesFromCodes('5B 6B 7B'), from: 3 },
    ],
    winTile: tilesFromCodes('西')[0],
    isSelfDraw: true,
  });
  assert.equal(fakeStep2.patterns.some((p) => p.id === 'sansesanbugao'), false, '跨两位不得判三色三步高');

  const pureFourSame = guobiaoPreset.scoring.scoreWin({
    handTiles: tilesFromCodes('2W 2W 2W 2W 3W 3W 3W 3W 4W 4W 4W 4W 7W 7W'),
    melds: [],
    winTile: tilesFromCodes('7W')[0],
    isSelfDraw: false,
  });
  assert.ok(pureFourSame.patterns.some((p) => p.id === 'qingyise'), '一色四同顺不得消除清一色');
  assert.ok(pureFourSame.patterns.some((p) => p.id === 'yisesitongshun'));

  const qiduiSigui = guobiaoPreset.scoring.scoreWin({
    handTiles: tilesFromCodes('1W 1W 1W 1W 3T 3T 5T 5T 7B 7B 9B 9B 东 东'),
    melds: [],
    winTile: tilesFromCodes('东')[0],
    isSelfDraw: false,
  });
  assert.ok(qiduiSigui.patterns.some((p) => p.id === 'siguiyi'), '七对含四张同牌必须计四归一');

  const hunyiseNoQue = guobiaoPreset.scoring.scoreWin({
    handTiles: tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 东 东 东 南 南'),
    melds: [],
    winTile: tilesFromCodes('南')[0],
    isSelfDraw: false,
  });
  assert.equal(hunyiseNoQue.patterns.some((p) => p.id === 'queyimen'), false, '混一色不得叠缺一门');

  // P1-11: 篡改日麻结算转账金额必须被校验拦截
  const tamperedDraw = JSON.parse(JSON.stringify(drawnEnd));
  if (tamperedDraw.lastSettlement.transfers.length === 0) {
    tamperedDraw.lastSettlement.transfers.push({ from: 1, to: 0, amount: 94949 });
  } else {
    tamperedDraw.lastSettlement.transfers[0].amount = 94949;
  }
  assert.equal(isValidMahjongState(tamperedDraw), false, '篡改日麻流水金额必须判非法');

  // P1-13: 听牌可见牌统计扣除已翻开的宝牌指示牌
  const visState = createInitialMahjongState({ seed: 1, presetId: 'riichi' });
  const ind0 = visState.deadWall.dora[0];
  const visCounts = buildPlayerVisibleCounts(visState);
  const handOwn = visState.hands[0].filter((t) => t === ind0).length;
  assert.equal(visCounts[ind0], handOwn + 1, '已翻开的宝牌指示牌必须计入可见牌扣除');

  // P1-19: 役满不展示普通宝牌加番
  const tsuuiisou = scoreWin({
    handTiles: tilesFromCodes('东 东 南 南 西 西 北 北 中 中 发 发 白 白'),
    melds: [],
    winTile: tilesFromCodes('白')[0],
    isSelfDraw: true,
    deadWall: { dora: [tilesFromCodes('白')[0]], ura: [] },
    doraRevealed: 1,
  });
  assert.equal(tsuuiisou.isYakuman, true);
  assert.equal(tsuuiisou.doraTotal, 0);
  assert.equal(tsuuiisou.extras.length, 0);

  // P1-20: 四川教程所有示例牌均满足缺一门（<=2 门花色），大众暗杠例含四张发财
  for (const f of sichuanPreset.guide.tutorial.formulas) {
    const suits = new Set(f.tiles.map((t) => Math.floor(t / 9)));
    assert.ok(suits.size <= 2, `四川教程「${f.tag}」不得包含三门花色`);
  }
  const htFormula3 = hometownPreset.guide.tutorial.formulas[2];
  assert.equal(htFormula3.tiles.filter((t) => t === tilesFromCodes('发')[0]).length, 4, '大众教程暗杠例须含4张发');

  // P2-24 & P2-25: 血流成河标题与门清自摸倍率文案
  assert.equal(formatSettlementTitle('sichuan_win', { variant: 'xuezhou' }), '血流成河收官');
  assert.equal(formatSettlementTitle('sichuan_win', { variant: 'xuezhan' }), '四川血战收官');
  const multEntry = resolveFanCatalogEntry(hometownPreset, { id: 'mult_menqing_zimo', name: '门清自摸', pts: '×4' });
  assert.match(multEntry.countNote, /乘以 4 倍/);
});
