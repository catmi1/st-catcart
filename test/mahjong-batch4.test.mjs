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
  globalThis.document = {
    createElement: makeEl,
    addEventListener() {},
    removeEventListener() {},
  };
  const container = makeEl('div');
  return {
    container,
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
    env.click(root, 'open-mode-modal');
    env.click(root, 'pick-preset', { presetId: 'riichi' });
    env.click(root, 'pick-riichi-red', { red: 'false' });
    assert.equal(saved.activeKey, 'riichi:endless');
    assert.equal(saved.slots['riichi:endless'].presetId, 'riichi');
    assert.equal(saved.slots['riichi:endless'].presetOptions.redFives, false);
    assert.deepEqual(saved.slots['riichi:endless'].scores, [25000, 25000, 25000, 25000]);
    assert.ok(root.innerHTML.includes('data-role="riichi-strip"'));

    // Toggling red back on while already in the same riichi slot must start a
    // fresh red-enabled match instead of restoring the old red-off slot.
    env.click(root, 'open-mode-modal');
    env.click(root, 'pick-riichi-red', { red: 'true' });
    assert.equal(saved.slots['riichi:endless'].presetOptions.redFives, true);
    assert.equal(saved.slots['riichi:endless'].redFives.enabled, true);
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