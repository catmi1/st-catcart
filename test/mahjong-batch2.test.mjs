import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TILE_KINDS,
  FLOWER_START,
  FLOWER_COUNT,
  ALL_TILE_KINDS,
  TOTAL_TILES,
  TOTAL_TILES_WITH_FLOWERS,
  FLOWER_TILES,
  isFlowerTile,
  tileMaxCopies,
  tileName,
  createDeck,
  createFullDeck,
  shuffleDeck,
  countsFromTiles,
  tilesFromCodes,
  sortTiles,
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
} from '../games/mahjong/engine.js';
import {
  FAN_TABLE,
  FAN_GROUP_COUNTS,
  scoreWin,
  canWin,
  settlement,
  preset,
} from '../games/mahjong/presets/guobiao.js';
import {
  isAllNotBy,
  isSevenStar,
  isCombinationDragon,
  isLianQiDui,
  calculateGuobiaoShanten,
} from '../games/mahjong/core/shanten.js';
import { createMatchProgress } from '../games/mahjong/core/match.js';
import {
  listPresets,
  getPresetMeta,
  getLoadedPreset,
  isPresetReady,
} from '../games/mahjong/presets/registry.js';
import { renderTileSvg } from '../games/mahjong/svg-tiles.js';
import { createTableRenderer, buildPublicVisibleCounts, buildPlayerVisibleCounts } from '../games/mahjong/ui/table.js';
import { createModalsRenderer } from '../games/mahjong/ui/modals.js';
import { mahjongGame } from '../games/mahjong/index.js';
import { createScheduler } from '../shell/scheduler.js';
import {
  createRedactedView,
  chooseTurnAction,
  chooseReactionAction,
  guobiaoPotential,
  computeFanBonus,
} from '../games/mahjong/ai.js';

// ---------------------------------------------------------------------------
// Fixtures / helpers
// ---------------------------------------------------------------------------

const EXPECTED_FAN_NAMES = [
  '大四喜', '大三元', '绿一色', '九莲宝灯', '四杠', '连七对', '十三幺',
  '清幺九', '小四喜', '小三元', '字一色', '四暗刻', '一色双龙会',
  '一色四同顺', '一色四节高',
  '一色四步高', '三杠', '混幺九',
  '七对', '七星不靠', '全双刻', '清一色', '一色三同顺', '一色三节高', '全大', '全中', '全小',
  '清龙', '三色双龙会', '一色三步高', '全带五', '三同刻', '三暗刻',
  '全不靠', '组合龙', '大于五', '小于五', '三风刻',
  '花龙', '推不倒', '三色三同顺', '三色三节高', '无番和', '妙手回春', '海底捞月', '杠上开花', '抢杠胡',
  '碰碰胡', '混一色', '三色三步高', '五门齐', '全求人', '双暗杠', '双箭刻',
  '全带幺', '不求人', '双明杠', '和绝张',
  '箭刻', '圈风刻', '门风刻', '门前清', '平和', '四归一', '双同刻', '双暗刻', '暗杠', '断幺',
  '一般高', '喜相逢', '连六', '老少副', '幺九刻', '明杠', '缺一门', '无字', '边张', '坎张', '单钓将', '自摸', '花牌',
];

function buildGuobiaoState({
  hands,
  melds = [[], [], [], []],
  flowers = [[], [], [], []],
  dealer = 0,
  currentTurn = 0,
  scores = [200, 200, 200, 200],
  phase = 'playing',
  drawnTile = undefined,
  turnFlags = { afterGang: false, afterFlower: false, lastDrawWasWallEmpty: false },
  roundNo = 1,
  matchFormat = 'endless',
} = {}) {
  const deck = createFullDeck({ withFlowers: true });
  const used = new Array(ALL_TILE_KINDS).fill(0);
  for (let s = 0; s < 4; s += 1) {
    for (const t of hands[s] || []) used[t] += 1;
    for (const m of melds[s] || []) for (const t of m.tiles) used[t] += 1;
    for (const t of flowers[s] || []) used[t] += 1;
  }
  for (let id = 0; id < ALL_TILE_KINDS; id += 1) {
    assert.ok(used[id] <= tileMaxCopies(id), `fixture uses too many copies of ${id}`);
  }
  const wall = [];
  for (let id = 0; id < ALL_TILE_KINDS; id += 1) {
    for (let k = used[id]; k < tileMaxCopies(id); k += 1) wall.push(id);
  }
  const sortedHands = hands.map(sortTiles);
  const state = {
    v: 1,
    presetId: 'guobiao',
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
    flowers: flowers.map((f) => sortTiles(f)),
    melds,
    discards: [],
    discardSeq: 0,
    currentTurn,
    drawnTile:
      drawnTile !== undefined
        ? drawnTile
        : sortedHands[currentTurn][sortedHands[currentTurn].length - 1],
    turnFlags,
    pendingReaction: null,
    lastSettlement: null,
  };
  assert.equal(isValidMahjongState(state), true, 'fixture must be a valid guobiao round');
  return state;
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
      appendChild(child) {
        child.parentNode = el;
        children.push(child);
        return child;
      },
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
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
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
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    keydown(key) {
      for (const fn of [...(docListeners.get('keydown') || [])]) {
        fn({ key, stopImmediatePropagation() {}, stopPropagation() {} });
      }
    },
  };

  return {
    container: makeEl('div'),
    restore() {
      globalThis.document = origDocument;
    },
  };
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
// 1. 81-fan table + preset registration
// ---------------------------------------------------------------------------

test('Batch2 fan table: exactly 81 official patterns with the required 7/6/2/3/9/6/5/9/7/4/10/13 distribution', () => {
  assert.equal(FAN_TABLE.length, 81);
  assert.deepEqual(FAN_GROUP_COUNTS, {
    88: 7, 64: 6, 48: 2, 32: 3, 24: 9, 16: 6,
    12: 5, 8: 9, 6: 7, 4: 4, 2: 10, 1: 13,
  });
  assert.deepEqual(
    FAN_TABLE.map((p) => p.name).sort(),
    [...EXPECTED_FAN_NAMES].sort(),
  );
  assert.equal(new Set(FAN_TABLE.map((p) => p.name)).size, 81);

  assert.equal(isPresetReady('guobiao'), true);
  assert.equal(getPresetMeta('guobiao').ready, true);
  assert.equal(listPresets().filter((p) => p.ready).length, 4);
  assert.equal(getLoadedPreset('guobiao'), preset);
  assert.equal(preset.initialScore, 200);
  assert.equal(preset.deck.withFlowers, true);
  assert.equal(preset.guide.patterns.length, 81);
});

// ---------------------------------------------------------------------------
// 2. 144-tile deck + flower SVG + opening/draw replacement
// ---------------------------------------------------------------------------

test('Batch2 tiles: 0..33 stay untouched while 34..41 add 8 single-copy flowers and a 144 deck', () => {
  assert.equal(TILE_KINDS, 34);
  assert.equal(TOTAL_TILES, 136);
  assert.equal(FLOWER_START, 34);
  assert.equal(FLOWER_COUNT, 8);
  assert.equal(ALL_TILE_KINDS, 42);
  assert.equal(TOTAL_TILES_WITH_FLOWERS, 144);
  assert.deepEqual(FLOWER_TILES, [34, 35, 36, 37, 38, 39, 40, 41]);
  for (let id = 0; id < 34; id += 1) {
    assert.equal(isFlowerTile(id), false);
    assert.equal(tileMaxCopies(id), 4);
  }
  for (const id of FLOWER_TILES) {
    assert.equal(isFlowerTile(id), true);
    assert.equal(tileMaxCopies(id), 1);
    assert.equal(tileName(id).length, 1);
  }
  assert.equal(createDeck().length, 136);
  assert.equal(createDeck({ withFlowers: true }).length, 144);
  assert.equal(createFullDeck({ withFlowers: true }).length, 144);

  const a = shuffleDeck(2026, { withFlowers: true });
  const b = shuffleDeck(2026, { withFlowers: true });
  assert.deepEqual(a, b);
  assert.equal(a.length, 144);
  assert.deepEqual(
    a.filter((id) => id >= 34).sort((x, y) => x - y),
    FLOWER_TILES,
  );

  const svgs = FLOWER_TILES.map((id) => renderTileSvg(id));
  assert.equal(new Set(svgs).size, 8);
  for (const svg of svgs) {
    assert.ok(svg.includes('spa-mj-tile-svg-flower'));
    assert.ok(svg.includes('<svg'));
  }
  assert.equal(renderTileSvg(0).includes('spa-mj-tile-svg-flower'), false);
});

test('Batch2 flowers: opening replacement keeps 144 conservation; a drawn flower auto-replaces and is public', () => {
  const st = createInitialMahjongState({ seed: 42, presetId: 'guobiao' });
  assert.equal(st.scores.reduce((a, b) => a + b, 0), 800);
  assert.equal(st.flowers.length, 4);
  assert.ok(st.flowers.reduce((sum, f) => sum + f.length, 0) > 0);
  for (const hand of st.hands) assert.equal(hand.some(isFlowerTile), false);
  assertTileConservation(st);
  assert.equal(isValidMahjongState(st), true);

  const hands = [
    tilesFromCodes('1W 1W 1W 2W 3W 4W 5T 6T 7T 8B 8B 9B 东 东'),
    tilesFromCodes('2W 5W 8W 2T 5T 8T 3B 6B 9B 南 西 北 中'),
    tilesFromCodes('3W 6W 9W 3T 6T 9T 4B 7B 1B 东 南 发 白'),
    tilesFromCodes('4W 7W 1T 4T 7T 2B 5B 8B 西 北 中 发 白'),
  ];
  const custom = buildGuobiaoState({ hands, flowers: [[], [], [], []] });
  // Force H1 to the top of the wall, with a non-flower immediately below it.
  const wall = custom.wall.slice();
  const h1 = wall.lastIndexOf(34);
  assert.ok(h1 >= 0);
  wall.splice(h1, 1);
  const nonFlowerIdx = wall.findLastIndex((id) => !isFlowerTile(id));
  const nonFlower = wall.splice(nonFlowerIdx, 1)[0];
  wall.push(nonFlower, 34);
  custom.wall = wall;
  assert.equal(isValidMahjongState(custom), true);

  let res = dispatchMahjongCommand(custom, {
    type: 'DISCARD',
    seat: 0,
    tile: tilesFromCodes('东')[0],
  });
  const seen = res.events.map((e) => e.type);
  assert.ok(seen.includes('FLOWER_DRAWN'));
  assert.ok(seen.includes('TILE_DRAWN'));
  assert.deepEqual(res.state.flowers[1], [34]);
  assert.equal(res.state.hands[1].length, 14);
  assert.equal(isFlowerTile(res.state.drawnTile), false);
  assert.equal(res.state.turnFlags.afterFlower, true);
  assertTileConservation(res.state);
  assert.equal(isValidMahjongState(res.state), true);

  const view = createRedactedView(res.state, 0);
  assert.deepEqual(view.flowers, res.state.flowers);
});

// ---------------------------------------------------------------------------
// 3. Preset-driven engine + MEDIUM-1 / LOW-1 / LOW-3 regressions
// ---------------------------------------------------------------------------

test('Batch2 preset engine: preset id drives initial score, 144-deck and settlement without hometown leakage', () => {
  const hometown = createInitialMahjongState({ seed: 1 });
  const guobiao = createInitialMahjongState({ seed: 1, presetId: 'guobiao' });
  assert.deepEqual(hometown.scores, [100, 100, 100, 100]);
  assert.deepEqual(guobiao.scores, [200, 200, 200, 200]);
  assert.equal(hometown.wall.length + 53, 136);
  assert.equal(
    guobiao.wall.length + 53 + guobiao.flowers.reduce((n, f) => n + f.length, 0),
    144,
  );

  const switched = dispatchMahjongCommand(hometown, {
    type: 'SWITCH_MODE',
    presetId: 'guobiao',
    matchFormat: 'east',
  }).state;
  assert.equal(switched.presetId, 'guobiao');
  assert.deepEqual(switched.scores, [200, 200, 200, 200]);
  assertTileConservation(switched);

  assert.throws(
    () => dispatchMahjongCommand(hometown, {
      type: 'SWITCH_MODE',
      presetId: 'unknown_preset',
      matchFormat: 'east',
    }),
    (err) => err.code === 'PRESET_NOT_READY',
  );
});

test('Batch2 MEDIUM-1: unready preset slots are rejected/isolated, never mounted as hometown', () => {
  const home = createInitialMahjongState({ seed: 9, roundNo: 3, scores: [120, 90, 95, 95] });
  const gb = createInitialMahjongState({ seed: 10, presetId: 'guobiao' });
  const base = writeMahjongSaveSlot(
    writeMahjongSaveSlot(createMahjongSaveContainer(home), gb),
    home,
  );
  assert.equal(base.activeKey, 'hometown:endless');

  // Active unready slot: normalize must refuse it.
  const activeBad = JSON.parse(JSON.stringify(base));
  activeBad.slots['unknown_preset:east'] = {
    ...JSON.parse(JSON.stringify(gb)),
    presetId: 'unknown_preset',
    matchFormat: 'east',
  };
  activeBad.activeKey = 'unknown_preset:east';
  assert.equal(normalizeMahjongSave(activeBad), null);
  assert.equal(isValidMahjongState(activeBad), false);
  assert.equal(isValidMahjongSave(activeBad), false);
  assert.equal(getActiveMahjongState(activeBad), null);

  // Inactive unready slot: isolate it and keep the ready active slot valid.
  const inactiveBad = JSON.parse(JSON.stringify(base));
  inactiveBad.activeKey = 'hometown:endless';
  inactiveBad.slots['unknown_preset:east'] = {
    ...JSON.parse(JSON.stringify(gb)),
    presetId: 'unknown_preset',
    matchFormat: 'east',
  };
  const normalized = normalizeMahjongSave(inactiveBad);
  assert.ok(normalized);
  assert.equal(normalized.container.slots['unknown_preset:east'], undefined);
  assert.ok(normalized.container.slots['hometown:endless']);
  assert.ok(normalized.container.slots['guobiao:endless']);

  // Saving never resurrects an unready slot.
  const rewritten = writeMahjongSaveSlot(normalized.container, normalized.state);
  assert.equal(rewritten.slots['unknown_preset:east'], undefined);

  // Constructing a save from an unready state is rejected early.
  assert.throws(
    () => createMahjongSaveContainer({ ...gb, presetId: 'unknown_preset' }),
    (err) => err.code === 'PRESET_NOT_READY',
  );
});

test('Batch2 slot isolation: one corrupt inactive slot never wipes the healthy modes or active round', () => {
  const home = createInitialMahjongState({ seed: 19, roundNo: 3, scores: [120, 90, 95, 95] });
  const gb = createInitialMahjongState({ seed: 20, presetId: 'guobiao' });
  const base = writeMahjongSaveSlot(
    writeMahjongSaveSlot(createMahjongSaveContainer(home), gb),
    home,
  );
  assert.equal(base.activeKey, 'hometown:endless');
  assert.ok(base.slots['guobiao:endless']);

  // Corrupt the inactive guobiao round state: only that slot may be dropped.
  const corrupted = JSON.parse(JSON.stringify(base));
  corrupted.slots['guobiao:endless'].wall = 'not-an-array';
  const normalized = normalizeMahjongSave(corrupted);
  assert.ok(normalized, 'the save survives one corrupt inactive slot');
  assert.equal(normalized.container.slots['guobiao:endless'], undefined, 'corrupt slot isolated');
  assert.ok(normalized.container.slots['hometown:endless'], 'healthy mode survives');
  assert.equal(normalized.container.activeKey, 'hometown:endless');
  assert.equal(normalized.state.roundNo, 3);
  assert.deepEqual(normalized.state.scores, [120, 90, 95, 95]);

  // A slot stored under the wrong key is isolated too, without touching peers.
  const misKeyed = JSON.parse(JSON.stringify(base));
  misKeyed.slots['guobiao:east'] = JSON.parse(JSON.stringify(misKeyed.slots['guobiao:endless']));
  const misKeyedNorm = normalizeMahjongSave(misKeyed);
  assert.ok(misKeyedNorm);
  assert.equal(misKeyedNorm.container.slots['guobiao:east'], undefined, 'mis-keyed slot dropped');
  assert.ok(misKeyedNorm.container.slots['guobiao:endless'], 'well-keyed peer kept');
  assert.ok(misKeyedNorm.container.slots['hometown:endless']);

  // When the active slot itself is the corrupted one, the whole normalize
  // still fails so mount can run its friendly fallback.
  const activeCorrupt = JSON.parse(JSON.stringify(base));
  activeCorrupt.activeKey = 'guobiao:endless';
  activeCorrupt.slots['guobiao:endless'].wall = 'not-an-array';
  assert.equal(normalizeMahjongSave(activeCorrupt), null);
  assert.equal(isValidMahjongSave(activeCorrupt), false, 'strict import validation stays whole-save');
});

test('Batch2 MEDIUM-1 UI: mount falls back from an unready activeKey to hometown:endless with a toast', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    const home = createInitialMahjongState({ seed: 5, roundNo: 7, scores: [130, 90, 90, 90] });
    const gb = createInitialMahjongState({ seed: 6, presetId: 'guobiao' });
    let saved = writeMahjongSaveSlot(createMahjongSaveContainer(home), gb);
    saved.slots['unknown_preset:east'] = {
      ...JSON.parse(JSON.stringify(gb)),
      presetId: 'unknown_preset',
      matchFormat: 'east',
    };
    saved.activeKey = 'unknown_preset:east';
    const toasts = [];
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
    };
    const inst = mahjongGame.mount(ctx);
    assert.ok(toasts.some((t) => t.includes('回退') && t.includes('大众麻将')));
    assert.equal(saved.activeKey, 'hometown:endless');
    assert.equal(saved.slots['unknown_preset:east'], undefined);
    assert.equal(saved.slots['hometown:endless'].roundNo, 7);
    assert.equal(saved.slots['guobiao:endless'].scores[0], 200);
    assert.ok(env.container.children[0].innerHTML.includes('大众·无尽'));
    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('Batch2 LOW-1: v1 round_over upgrade syncs dealerIndex from lastSettlement.nextDealer', () => {
  const home = createInitialMahjongState({ seed: 12, matchFormat: 'east' });
  // Use a fixture where seat 1 wins, so nextDealer advances to 1.
  const hands = [
    tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
    tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B 5B'),
    tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 9B 东 东 东 南 南'),
    tilesFromCodes('4B 6B 7B 8B 9B 西 西 西 北 北 北 中 中'),
  ];
  const deck = createFullDeck();
  const used = new Array(34).fill(0);
  for (const h of hands) for (const t of h) used[t] += 1;
  const wall = [];
  for (let id = 0; id < 34; id += 1) for (let k = used[id]; k < 4; k += 1) wall.push(id);
  const state = {
    ...home,
    phase: 'playing',
    wall,
    hands: hands.map(sortTiles),
    currentTurn: 1,
    drawnTile: tilesFromCodes('5B')[0],
    turnFlags: { afterGang: false, afterFlower: false, lastDrawWasWallEmpty: false },
    matchProgress: { windRound: 0, dealerIndex: 0, honba: 0, finished: false, rankings: null },
  };
  const settled = dispatchMahjongCommand(state, { type: 'SELF_HU', seat: 1 }).state;
  assert.equal(settled.phase, 'round_over');
  assert.equal(settled.lastSettlement.nextDealer, 1);
  const stale = JSON.parse(JSON.stringify(settled));
  stale.matchProgress.dealerIndex = 0;
  const normalized = normalizeMahjongSave(stale);
  assert.ok(normalized);
  assert.equal(normalized.state.matchProgress.dealerIndex, 1);
  assert.equal(normalized.container.slots['hometown:east'].matchProgress.dealerIndex, 1);
});

test('Batch2 LOW-3: stylesheet fallback only matches URLs inside the plugin folder', () => {
  const src = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.ok(src.includes("const pluginRootUrl = new URL('./', baseUrl).href"));
  assert.ok(src.includes('resolved.startsWith(pluginRootUrl)'));
  assert.equal(src.includes('href.includes(`${folderName}/`)'), false);
});

// ---------------------------------------------------------------------------
// 4. Special guobiao hands + scoring / gate / settlement
// ---------------------------------------------------------------------------

test('Batch2 special hands: 组合龙/全不靠/七星不靠/连七对 win, shanten and score', () => {
  const comboCodes = '1W 4W 7W 2T 5T 8T 3B 6B 9B 2W 3W 4W 5B 5B';
  const bukaoCodes = '1W 4W 7W 2T 5T 8T 3B 6B 9B 东 南 西 北 中';
  const sevenStarCodes = '东 南 西 北 中 发 白 1W 4W 7W 2T 5T 8T 3B';
  const lianCodes = '1W 1W 2W 2W 3W 3W 4W 4W 5W 5W 6W 6W 7W 7W';

  const combo = countsFromTiles(tilesFromCodes(comboCodes));
  const bukao = countsFromTiles(tilesFromCodes(bukaoCodes));
  const sevenStar = countsFromTiles(tilesFromCodes(sevenStarCodes));
  const lian = countsFromTiles(tilesFromCodes(lianCodes));
  assert.equal(isCombinationDragon(combo), true);
  assert.equal(isAllNotBy(bukao), true);
  assert.equal(isSevenStar(sevenStar), true);
  assert.equal(isLianQiDui(lian), true);
  assert.equal(calculateGuobiaoShanten(combo), -1);
  assert.equal(calculateGuobiaoShanten(bukao), -1);
  assert.equal(calculateGuobiaoShanten(sevenStar), -1);

  const comboBd = scoreWin({ handTiles: tilesFromCodes(comboCodes), melds: [], isSelfDraw: false });
  const bukaoBd = scoreWin({ handTiles: tilesFromCodes(bukaoCodes), melds: [], isSelfDraw: false });
  const sevenBd = scoreWin({ handTiles: tilesFromCodes(sevenStarCodes), melds: [], isSelfDraw: false });
  const lianBd = scoreWin({ handTiles: tilesFromCodes(lianCodes), melds: [], isSelfDraw: false });
  assert.ok(comboBd.patterns.some((p) => p.id === 'zuhelong'));
  assert.ok(bukaoBd.patterns.some((p) => p.id === 'bukaoo'));
  assert.ok(sevenBd.patterns.some((p) => p.id === 'qixingbukao'));
  assert.ok(lianBd.patterns.some((p) => p.id === 'lianqidui'));
  assert.ok(comboBd.meetsMinFan && bukaoBd.meetsMinFan && sevenBd.meetsMinFan && lianBd.meetsMinFan);

  // A 13-tile all-not-by / seven-star hand is tenpai for the missing slot.
  const nearBukao = countsFromTiles(tilesFromCodes('1W 4W 7W 2T 5T 8T 3B 6B 9B 东 南 西 北'));
  const nearSeven = countsFromTiles(tilesFromCodes('东 南 西 北 中 发 白 1W 4W 7W 2T 5T 8T'));
  assert.ok(calculateGuobiaoShanten(nearBukao) <= 0);
  assert.ok(calculateGuobiaoShanten(nearSeven) <= 0);
});

test('Batch2 scoring: 八番起胡 excludes flowers; 无番和/和绝张/圈风门风/高番消重 all behave', () => {
  // 无番和: open pong + three sequences + pair, winning on a two-sided wait.
  const wufanHand = tilesFromCodes('1W 2W 3W 5T 6T 7T 7B 8B 9B 南 南');
  const wufanMelds = [{ type: 'pong', tiles: tilesFromCodes('4W 4W 4W'), from: 1 }];
  const wufan = scoreWin({
    handTiles: wufanHand,
    melds: wufanMelds,
    winTile: tilesFromCodes('1W')[0],
    isSelfDraw: false,
    seat: 0,
    dealer: 0,
    flowers: [34, 35, 36, 37],
  });
  assert.equal(wufan.mainFan, 8);
  assert.equal(wufan.totalFan, 12);
  assert.equal(wufan.meetsMinFan, true);
  assert.deepEqual(wufan.patterns.map((p) => p.id), ['wufanhe']);
  assert.equal(canWin(wufanHand, wufanMelds, {
    winTile: tilesFromCodes('1W')[0],
    isSelfDraw: false,
    seat: 0,
    dealer: 0,
  }), true);

  // Low main fan + 8 flowers: total payment fan is high, gate still fails.
  const lowHand = tilesFromCodes('1W 2W 3W 5W 6W 7W 2T 3T 4T 6T 7T 8T 9T 9T');
  const low = scoreWin({
    handTiles: lowHand,
    melds: [],
    winTile: tilesFromCodes('9T')[0],
    isSelfDraw: false,
    flowers: FLOWER_TILES.slice(),
  });
  assert.ok(low.mainFan < 8);
  assert.ok(low.totalFan >= 8);
  assert.equal(low.meetsMinFan, false);
  assert.equal(canWin(lowHand, [], {
    winTile: tilesFromCodes('9T')[0],
    isSelfDraw: false,
    flowers: FLOWER_TILES.slice(),
  }), false);

  // 和绝张: three copies already public.
  const hejueHand = tilesFromCodes('2W 3W 4W 1T 2T 3T 5B 6B 7B 中 中 中 9W 9W');
  const visible = new Array(ALL_TILE_KINDS).fill(0);
  visible[1] = 3;
  const hejue = scoreWin({
    handTiles: hejueHand,
    melds: [],
    winTile: 1,
    visibleCounts: visible,
    isSelfDraw: false,
  });
  assert.ok(hejue.patterns.some((p) => p.id === 'hejuezhang'));

  // 圈风刻 + 门风刻 for dealer East in East round.
  const windHand = tilesFromCodes('东 东 东 中 中 中 发 发 发 5W 5W 5W 9B 9B');
  const wind = scoreWin({
    handTiles: windHand,
    melds: [],
    winTile: tilesFromCodes('9B')[0],
    isSelfDraw: false,
    seat: 0,
    dealer: 0,
    windRound: 0,
  });
  assert.ok(wind.patterns.some((p) => p.id === 'quanfengke'));
  assert.ok(wind.patterns.some((p) => p.id === 'menfengke'));

  // 大四喜 suppresses 小四喜 / 三风刻 / 圈风刻 / 门风刻.
  const bigFour = scoreWin({
    handTiles: tilesFromCodes('东 东 东 南 南 南 西 西 西 北 北 北 中 中'),
    melds: [],
    isSelfDraw: false,
    seat: 0,
    dealer: 0,
    windRound: 0,
  });
  assert.ok(bigFour.patterns.some((p) => p.id === 'dasixi'));
  for (const lower of ['xiaosixi', 'sanfengke', 'quanfengke', 'menfengke']) {
    assert.equal(bigFour.patterns.some((p) => p.id === lower), false, `${lower} must be superseded`);
  }

  // 清一色 + 七对 = 48 main fan.
  const purePairs = scoreWin({
    handTiles: tilesFromCodes('1W 1W 2W 2W 3W 3W 5W 5W 6W 6W 7W 7W 9W 9W'),
    melds: [],
    isSelfDraw: false,
  });
  assert.equal(purePairs.patterns.find((p) => p.id === 'qingyise')?.base, 24);
  assert.equal(purePairs.patterns.find((p) => p.id === 'qidui')?.base, 24);
  assert.ok(purePairs.mainFan >= 48);
});


// F1 regression: 1998 supersedes table + exact mainFan for the 7 classic shapes.
test('Batch2 F1: 1998 supersedes alignment and exact mainFan for 7 classic shapes', () => {
  const supersedesOf = (id) => FAN_TABLE.find((p) => p.id === id).supersedes;

  // Additions required by the 1998 rule book.
  for (const [id, lower] of [
    ['shisanyao', 'wumenqi'],
    ['shisanyao', 'buqiuren'],
    ['sianke', 'pengpenghu'],
    ['sianke', 'buqiuren'],
    ['qixingbukao', 'wumenqi'],
    ['qixingbukao', 'buqiuren'],
    ['bukaoo', 'wumenqi'],
    ['bukaoo', 'buqiuren'],
    ['qingyaojiu', 'santongke'],
    ['qingyaojiu', 'shuangtongke'],
    ['qingyaojiu', 'wuzi'],
    ['qidui', 'buqiuren'],
    ['lianqidui', 'buqiuren'],
    ['jiulianbaodeng', 'buqiuren'],
  ]) {
    assert.ok(supersedesOf(id).includes(lower), `${id}.supersedes must include ${lower}`);
  }
  // Removals required by the 1998 rule book.
  for (const [id, lower] of [
    ['lvyise', 'qingyise'],
    ['ziyise', 'quanfengke'],
    ['ziyise', 'menfengke'],
    ['ziyise', 'yaojiuke'],
    ['xiaosixi', 'quanfengke'],
    ['xiaosixi', 'menfengke'],
    ['yisesijiegao', 'qingyise'],
  ]) {
    assert.equal(supersedesOf(id).includes(lower), false, `${id}.supersedes must not include ${lower}`);
  }
  assert.deepEqual(supersedesOf('xiaosixi'), ['sanfengke', 'yaojiuke']);
  assert.deepEqual(supersedesOf('ziyise'), ['hunyaojiu', 'pengpenghu']);

  const pids = (bd) => bd.patterns.map((p) => p.id).sort();
  const scored = [];

  // 十三幺自摸 = 88 + 自摸1; 五门齐/不求人 are superseded.
  const orphans = scoreWin({
    handTiles: tilesFromCodes('1W 9W 1T 9T 1B 9B 东 南 西 北 中 发 白 东'),
    melds: [],
    isSelfDraw: true,
    winTile: tilesFromCodes('东')[0],
  });
  assert.equal(orphans.mainFan, 89);
  assert.deepEqual(pids(orphans), ['shisanyao', 'zimo']);
  scored.push(orphans);

  // 四暗刻自摸 = 64 + 断幺2 + 单钓将1 + 自摸1 = 68（断幺不计无字）。
  // 四副暗刻为 222W/333W/555T/888B，8T 作将且为和牌张；刻子序数各异，
  // 因此没有双同刻；碰碰胡与不求人均被四暗刻 supersede，自摸必须保留。
  const fourConcealed = scoreWin({
    handTiles: tilesFromCodes('2W 2W 2W 3W 3W 3W 5T 5T 5T 8B 8B 8B 8T 8T'),
    melds: [],
    isSelfDraw: true,
    winTile: tilesFromCodes('8T')[0],
  });
  assert.equal(fourConcealed.mainFan, 68);
  assert.deepEqual(pids(fourConcealed), ['danqidiao', 'duanyao', 'sianke', 'zimo']);
  assert.equal(fourConcealed.patterns.some((p) => p.id === 'pengpenghu'), false);
  assert.equal(fourConcealed.patterns.some((p) => p.id === 'buqiuren'), false);
  scored.push(fourConcealed);

  // 七星不靠点炮 = 24；五门齐/门前清被 supersede。
  const sevenStar = scoreWin({
    handTiles: tilesFromCodes('东 南 西 北 中 发 白 1W 4W 7W 2T 5T 8T 3B'),
    melds: [],
    isSelfDraw: false,
    winTile: tilesFromCodes('3B')[0],
  });
  assert.equal(sevenStar.mainFan, 24);
  assert.deepEqual(pids(sevenStar), ['qixingbukao']);
  assert.equal(sevenStar.patterns.some((p) => p.id === 'wumenqi'), false);
  scored.push(sevenStar);

  // 全不靠点炮 = 12；五门齐/门前清被 supersede。
  const allNotBy = scoreWin({
    handTiles: tilesFromCodes('1W 4W 7W 2T 5T 8T 3B 6B 9B 东 南 西 北 中'),
    melds: [],
    isSelfDraw: false,
    winTile: tilesFromCodes('中')[0],
  });
  assert.equal(allNotBy.mainFan, 12);
  assert.deepEqual(pids(allNotBy), ['bukaoo']);
  assert.equal(allNotBy.patterns.some((p) => p.id === 'wumenqi'), false);
  scored.push(allNotBy);

  // 清幺九 + 四暗刻自摸 = 64 + 64 + 全带幺4 + 单钓将1 + 自摸1 = 134.
  // 三同刻/双同刻/无字虽然结构性命中，但必须被清幺九 supersede。
  // （本实现按 98 规则表不消全带幺，故 134 而非 130。）
  const pureTerminals = scoreWin({
    handTiles: tilesFromCodes('1W 1W 1W 1T 1T 1T 1B 1B 1B 9W 9W 9W 9T 9T'),
    melds: [],
    isSelfDraw: true,
    winTile: tilesFromCodes('9T')[0],
  });
  assert.equal(pureTerminals.mainFan, 134);
  assert.deepEqual(pids(pureTerminals), ['danqidiao', 'qingyaojiu', 'quandaiyao', 'sianke', 'zimo']);
  for (const id of ['santongke', 'shuangtongke', 'wuzi']) {
    assert.equal(pureTerminals.patterns.some((p) => p.id === id), false, `${id} must be superseded by 清幺九`);
  }
  scored.push(pureTerminals);

  // 绿一色（无发）必须加计清一色：88 + 清一色24 + 一色三同顺24 + 断幺2 = 138.
  // 三副 234T + 暗刻 666T + 8T 将；全绿且没有发，清一色不再被绿一色消掉；
  // 听牌 666T+8T 同时听 7T 与 8T（非唯一听口），按 98 国标不计单钓将。
  const green = scoreWin({
    handTiles: tilesFromCodes('6T 6T 6T 8T 8T'),
    melds: [0, 0, 0].map(() => ({ type: 'chi', tiles: tilesFromCodes('2T 3T 4T'), from: 1 })),
    isSelfDraw: false,
    winTile: tilesFromCodes('8T')[0],
  });
  assert.equal(green.mainFan, 138);
  assert.deepEqual(pids(green), ['duanyao', 'lvyise', 'qingyise', 'yisesantongshun']);
  assert.equal(green.patterns.find((p) => p.id === 'qingyise')?.base, 24);
  scored.push(green);

  // 七对自摸 = 24 + 无字1 + 自摸1 = 26；不求人4 被七对 supersede。
  const sevenPairsCodes = '1W 1W 2W 2W 3T 3T 4T 4T 5B 5B 6B 6B 9B 9B';
  const sevenPairsSelf = scoreWin({
    handTiles: tilesFromCodes(sevenPairsCodes),
    melds: [],
    isSelfDraw: true,
    winTile: tilesFromCodes('9B')[0],
  });
  assert.equal(sevenPairsSelf.mainFan, 26);
  assert.deepEqual(pids(sevenPairsSelf), ['qidui', 'wuzi', 'zimo']);
  assert.equal(sevenPairsSelf.patterns.some((p) => p.id === 'buqiuren'), false);
  scored.push(sevenPairsSelf);

  // Same shape discarded: 24 + 无字1 = 25 (门前清 superseded by 七对).
  const sevenPairsDiscard = scoreWin({
    handTiles: tilesFromCodes(sevenPairsCodes),
    melds: [],
    isSelfDraw: false,
    winTile: tilesFromCodes('9B')[0],
  });
  assert.equal(sevenPairsDiscard.mainFan, 25);
  assert.deepEqual(pids(sevenPairsDiscard), ['qidui', 'wuzi']);
  scored.push(sevenPairsDiscard);

  // F6: 无番和 is a post-dedup fallback only; no scored shape above may carry it.
  for (const bd of scored) {
    assert.equal(bd.patterns.some((p) => p.id === 'wufanhe'), false, 'scored hands must not include 无番和');
  }
  const nineGates = scoreWin({
    handTiles: tilesFromCodes('1W 1W 1W 2W 3W 4W 5W 6W 7W 8W 9W 9W 9W 5W'),
    melds: [],
    isSelfDraw: false,
    winTile: tilesFromCodes('5W')[0],
  });
  assert.ok(nineGates.patterns.some((p) => p.id === 'jiulianbaodeng'));
  assert.equal(nineGates.patterns.some((p) => p.id === 'wufanhe'), false);
});

// F2 regression: last 1998 alignment gaps flagged by the Batch 2 review.
test('Batch2 F2: 1998 last-mile supersedes, 四归一 group counting and tutorial formula #4', () => {
  const supersedesOf = (id) => FAN_TABLE.find((p) => p.id === id).supersedes;

  // 抢杠胡 must not stack 和绝张.
  assert.ok(supersedesOf('qiangganghu').includes('hejuezhang'));
  // 平和/大于五/小于五/三色双龙会/断幺 must not stack 无字.
  for (const id of ['pinghu', 'dayuwu', 'xiaoyuwu', 'sanseshuanglonghui', 'duanyao']) {
    assert.ok(supersedesOf(id).includes('wuzi'), `${id}.supersedes must include wuzi`);
  }
  // 三风刻 keeps 圈风刻/门风刻/幺九刻; 小四喜 drops 三风刻 + 幺九刻.
  assert.deepEqual(supersedesOf('sanfengke'), []);
  assert.deepEqual(supersedesOf('xiaosixi'), ['sanfengke', 'yaojiuke']);
  // 四杠 also drops 单钓将; 一色双龙会 uses the exact 98 list; 清龙 keeps 一般高.
  assert.ok(supersedesOf('sigang').includes('danqidiao'));
  assert.deepEqual(supersedesOf('yiseshuanglonghui'), ['qingyise', 'pinghu', 'yibangao', 'laoshaofu', 'queyimen']);
  assert.deepEqual(supersedesOf('qinglong'), ['lianliu', 'laoshaofu']);

  // 抢杠胡 is worth 30, not 34: the 3 public copies also flag 和绝张, but
  // 抢杠胡 must supersede those 4 fan.
  const visible = new Array(ALL_TILE_KINDS).fill(0);
  visible[tilesFromCodes('4W')[0]] = 3;
  const qianggang = scoreWin({
    handTiles: tilesFromCodes('3W 4W 5W 3T 3T 3T 9T 9T 9T 北 北 北 2W 2W'),
    melds: [],
    winTile: tilesFromCodes('4W')[0],
    visibleCounts: visible,
    isRobGang: true,
    isSelfDraw: false,
  });
  assert.equal(qianggang.mainFan, 30);
  assert.ok(qianggang.patterns.some((p) => p.id === 'qiangganghu'));
  assert.equal(qianggang.patterns.some((p) => p.id === 'hejuezhang'), false, '抢杠胡 must not stack 和绝张');

  // 平和不计无字.
  const pinghu = scoreWin({
    handTiles: tilesFromCodes('1W 2W 3W 4W 5W 6W 2T 3T 4T 7B 8B 9B 5B 5B'),
    melds: [],
    winTile: tilesFromCodes('2T')[0],
    isSelfDraw: false,
  });
  assert.ok(pinghu.patterns.some((p) => p.id === 'pinghu'));
  assert.equal(pinghu.patterns.some((p) => p.id === 'wuzi'), false, '平和 must not stack 无字');

  // 三风刻 still stacks 圈风刻 + 门风刻 + 客风幺九刻 (南、西各 1 番，东已计圈/门风不重复计幺九刻).
  const sanfeng = scoreWin({
    handTiles: tilesFromCodes('东 东 东 南 南 南 西 西 西 5W 5W 5W 9B 9B'),
    melds: [],
    winTile: tilesFromCodes('9B')[0],
    isSelfDraw: false,
    seat: 0,
    dealer: 0,
    windRound: 0,
  });
  assert.ok(sanfeng.patterns.some((p) => p.id === 'sanfengke'));
  assert.ok(sanfeng.patterns.some((p) => p.id === 'quanfengke'));
  assert.ok(sanfeng.patterns.some((p) => p.id === 'menfengke'));
  assert.equal(sanfeng.patterns.find((p) => p.id === 'yaojiuke')?.count, 2);

  // 四归一 counts per 4-of-a-kind group: two kinds => ×2 (4 fan).
  const sigui = scoreWin({
    handTiles: tilesFromCodes('1W 1W 1W 1W 2W 3W 7T 8T 9T 9T 9T 9T 5B 5B'),
    melds: [],
    winTile: tilesFromCodes('5B')[0],
    isSelfDraw: false,
  });
  const siguiPattern = sigui.patterns.find((p) => p.id === 'siguiyi');
  assert.ok(siguiPattern, 'two split four-of-a-kind groups must score 四归一');
  assert.equal(siguiPattern.count, 2);
  assert.equal(siguiPattern.points, 4);

  // All 4 tutorial example hands must actually clear the advertised 8 fan.
  const formulas = preset.guide.tutorial.formulas;
  assert.equal(formulas.length, 4);
  assert.ok(formulas[3].formula.includes('断幺 2 + 一般高 1 + 喜相逢 1 + 缺门 1 + 单钓将 1 + 门清 2 = 8 番'));
  assert.equal(formulas[3].formula.includes('无字'), false, 'tutorial #4 must not count 无字 after 断幺 supersedes it');
  const tutorialWins = formulas.map((f) =>
    scoreWin({
      handTiles: f.tiles,
      melds: [],
      winTile: f.tiles[f.tiles.length - 1],
      isSelfDraw: false,
    }),
  );
  for (const [i, bd] of tutorialWins.entries()) {
    assert.ok(bd, `tutorial formula #${i + 1} must be a legal win`);
    assert.ok(bd.mainFan >= 8, `tutorial formula #${i + 1} scores ${bd.mainFan}, below advertised 8`);
    assert.equal(bd.meetsMinFan, true);
  }
  assert.equal(tutorialWins[3].mainFan, 8); // #4 is the exact small-fan jigsaw
  assert.deepEqual(
    tutorialWins[3].patterns.map((p) => p.id).sort(),
    ['danqidiao', 'duanyao', 'menqing', 'queyimen', 'xixiangfeng', 'yibangao'],
  );
  assert.equal(tutorialWins[3].patterns.reduce((sum, p) => sum + p.points, 0), 8);
});

// F4 regression: reaction claims must obey preset.claimActions, so Batch 3
// 四川 can disable chi/rob-gang without touching hometown/guobiao behavior.
test('Batch2 F4: claim reactions are gated by preset.claimActions', () => {
  const fiveB = tilesFromCodes('5B')[0];
  const originalClaims = preset.claimActions;
  try {
    assert.deepEqual(originalClaims, { chi: true, pong: true, ming_gang: true, rob_gang: true });

    // Seat 0 discards 5B: seat 1 (next) can chi 3B/4B, seat 2 holds 5B×3
    // so it can pong/ming_gang in the default (all-claims) ruleset.
    const discardState = buildGuobiaoState({
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 1T 2T 3T 4T 5B'),
        tilesFromCodes('3B 4B 6B 7B 8B 9B 1W 2W 3W 4W 5W 6W 7W'),
        tilesFromCodes('5B 5B 5B 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B'),
        tilesFromCodes('6B 7B 8B 9B 东 南 西 北 中 发 白 2B 2B'),
      ],
      dealer: 0,
      currentTurn: 0,
      drawnTile: fiveB,
    });
    const defaultReaction = dispatchMahjongCommand(discardState, { type: 'DISCARD', seat: 0, tile: fiveB });
    const defaultOpts = defaultReaction.state.pendingReaction.optionsBySeat;
    assert.equal(defaultOpts[1].canChi, true, 'guobiao keeps chi by default');
    assert.equal(defaultOpts[2].canPong, true, 'guobiao keeps pong by default');
    assert.equal(defaultOpts[2].canMingGang, true, 'guobiao keeps ming_gang by default');

    preset.claimActions = { chi: false, pong: false, ming_gang: true, rob_gang: true };
    const gatedReaction = dispatchMahjongCommand(discardState, { type: 'DISCARD', seat: 0, tile: fiveB });
    const gatedOpts = gatedReaction.state.pendingReaction.optionsBySeat;
    assert.equal(Boolean(gatedOpts[1]?.canChi), false, 'claimActions.chi=false must disable chi (seat may drop out entirely)');
    assert.equal(gatedOpts[2].canPong, false, 'claimActions.pong=false must disable pong');
    assert.equal(gatedOpts[2].canMingGang, true, 'ming_gang stays enabled when only chi/pong are off');

    // Rob-gang: seat 0 has pong 5B×3 + the 4th 5B; seat 1 waits on 5B.
    const buGangState = buildGuobiaoState({
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 1T 5B'),
        tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 9B 1W 2W 3W 9W 9W'),
        tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 4B'),
        tilesFromCodes('东 南 西 北 中 发 白 5T 6T 7T 8T 9T 1B'),
      ],
      melds: [[{ type: 'pong', tiles: tilesFromCodes('5B 5B 5B'), from: 1 }], [], [], []],
      dealer: 0,
      currentTurn: 0,
      drawnTile: fiveB,
    });
    preset.claimActions = { chi: true, pong: true, ming_gang: true, rob_gang: true };
    const robbable = dispatchMahjongCommand(buGangState, { type: 'BU_GANG', seat: 0, tile: fiveB });
    assert.equal(robbable.state.pendingReaction?.kind, 'rob_gang');
    assert.equal(robbable.state.pendingReaction.optionsBySeat[1].canHu, true);

    preset.claimActions = { chi: true, pong: true, ming_gang: true, rob_gang: false };
    const notRobbable = dispatchMahjongCommand(buGangState, { type: 'BU_GANG', seat: 0, tile: fiveB });
    assert.equal(notRobbable.state.pendingReaction, null, 'claimActions.rob_gang=false must skip the rob window');
    assert.equal(notRobbable.state.melds[0][0].type, 'bu_gang');
  } finally {
    preset.claimActions = originalClaims;
  }
});

test('Batch2 settlement: guobiao self-draw and discard are zero-sum with base 8; flowers paid', () => {
  const self = settlement.selfDraw({
    winnerSeat: 0,
    dealer: 0,
    breakdown: { totalFan: 20 },
  });
  assert.deepEqual(self.scoreDeltas, [84, -28, -28, -28]);
  assert.equal(self.scoreDeltas.reduce((a, b) => a + b, 0), 0);
  assert.equal(self.transfers.length, 3);

  const discard = settlement.discardWin({
    loserSeat: 1,
    dealer: 0,
    winners: [{ seat: 0, breakdown: { totalFan: 20 } }],
  });
  assert.deepEqual(discard.scoreDeltas, [44, -28, -8, -8]);
  assert.equal(discard.scoreDeltas.reduce((a, b) => a + b, 0), 0);
  assert.deepEqual(
    discard.transfers.map((t) => `${t.from}>${t.to}:${t.amount}`),
    ['1>0:28', '2>0:8', '3>0:8'],
  );

  const multi = settlement.discardWin({
    loserSeat: 1,
    dealer: 0,
    winners: [
      { seat: 0, breakdown: { totalFan: 20 } },
      { seat: 2, breakdown: { totalFan: 10 } },
    ],
  });
  assert.equal(multi.scoreDeltas.reduce((a, b) => a + b, 0), 0);
});

// ---------------------------------------------------------------------------
// 5. UI integration + 200-round headless stress
// ---------------------------------------------------------------------------

test('Batch2 UI: mode switch to 国标·东风战, flower badges, 81-fan grouped guide and guobiao formula', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    let saved = null;
    const toasts = [];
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
    };
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];
    assert.ok(root.innerHTML.includes('大众·无尽'));

    root.clickButton({ act: 'open-mode-modal' });
    root.clickButton({ act: 'pick-preset', presetId: 'guobiao' });
    root.clickButton({ act: 'pick-format', format: 'east' });
    root.clickButton({ act: 'apply-mode-modal' });

    assert.equal(saved.activeKey, 'guobiao:east');
    assert.deepEqual(saved.slots['guobiao:east'].scores, [200, 200, 200, 200]);
    assert.ok(root.innerHTML.includes('国标·东1'));
    assert.ok(root.innerHTML.includes('data-role="mode-modal"') === false);

    root.clickButton({ act: 'toggle-guide' });
    assert.ok(root.innerHTML.includes('data-role="pattern-guide"'));
    assert.equal((root.innerHTML.match(/data-pattern-id=/g) || []).length, 81);
    assert.equal((root.innerHTML.match(/data-fan-group=/g) || []).length, 12);
    assert.ok(root.innerHTML.includes('8番起胡'));
    assert.ok(root.innerHTML.includes('底分 8'));
    root.clickButton({ act: 'close-guide' });

    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }

  // Table renderer: known seed has exposed flowers -> compact badges, no hand flowers.
  const gbState = createInitialMahjongState({ seed: 42, presetId: 'guobiao' });
  const tableRoot = env.container.children[0] || { parentNode: null };
  const fakeRoot = {
    _html: '',
    parentNode: null,
    classList: { add() {}, remove() {} },
    set innerHTML(v) { this._html = String(v); },
    get innerHTML() { return this._html; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  const table = createTableRenderer({
    getState: () => gbState,
    getUi: () => ({
      selectedTileIndex: null,
      chiPickerOpen: false,
      gangPickerOpen: false,
      guideOpen: false,
      tenpaiPopupOpen: false,
      offTurnHintText: '',
      restartArmed: false,
      resetArmed: false,
      pendingShake: { rx: false, wait: false, tileIdx: null },
      lastNotice: '',
    }),
    getPrefs: () => ({}),
    getTurnLegalActions: () => [],
    getModeLabel: () => '国标·无尽',
    getPreset: () => preset,
    isGuideDismissed: () => true,
  });
  table.renderRoot(fakeRoot, {});
  assert.ok(fakeRoot.innerHTML.includes('data-role="flower-strip"'));
  assert.ok(fakeRoot.innerHTML.includes('spa-mj-flower-badge'));
  if (tableRoot) tableRoot.remove?.();

  // Grouped guide + guobiao settlement formula from a real self-draw settlement.
  const winState = buildGuobiaoState({
    hands: [
      tilesFromCodes('1W 1W 2W 2W 3W 3W 4W 4W 5W 5W 6W 6W 7W 7W'),
      tilesFromCodes('2T 3T 4T 5T 6T 7T 1B 2B 3B 东 南 西 北'),
      tilesFromCodes('5T 8T 9T 1B 4B 5B 6B 7B 8B 东 东 南 西'),
      tilesFromCodes('2T 5T 6T 2B 3B 4B 5B 6B 7B 北 北 中 发'),
    ],
    flowers: [[34, 35], [36], [37], [38, 39, 40, 41]],
    dealer: 0,
    currentTurn: 0,
  });
  const settled = dispatchMahjongCommand(winState, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(settled.phase, 'round_over');
  assert.equal(settled.scores.reduce((a, b) => a + b, 0), 800);
  assert.equal(settled.lastSettlement.winners[0].breakdown.meetsMinFan, true);
  assert.equal(settled.lastSettlement.winners[0].breakdown.flowerFan, 2);

  const modals = createModalsRenderer({
    getState: () => settled,
    getUi: () => ({ resetArmed: false, guideOpen: true }),
    getPrefs: () => ({}),
    getPreset: () => preset,
  });
  const settleHtml = modals.renderSettlementCard();
  assert.ok(settleHtml.includes('总番'));
  assert.ok(settleHtml.includes('底分8'));
  assert.ok(settleHtml.includes('花牌'));
  const guideHtml = modals.renderPatternGuideModal();
  assert.equal((guideHtml.match(/data-pattern-id=/g) || []).length, 81);
});

test('Batch2 guide tutorial: dual 番型速查/新手教程 tabs, guobiao SVG examples and 4 universal 8-fan formulas', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    let saved = null;
    const ctx = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => (saved ? JSON.parse(JSON.stringify(saved)) : null),
        setGameData: (_id, data) => { saved = JSON.parse(JSON.stringify(data)); },
      },
      toast() {},
      getPrefs: () => ({ mahjongGuideDismissed: true }),
    };
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];

    root.clickButton({ act: 'open-mode-modal' });
    root.clickButton({ act: 'pick-preset', presetId: 'guobiao' });
    root.clickButton({ act: 'pick-format', format: 'east' });
    root.clickButton({ act: 'apply-mode-modal' });
    root.clickButton({ act: 'toggle-guide' });

    assert.ok(root.innerHTML.includes('data-role="pattern-guide"'));
    assert.equal((root.innerHTML.match(/data-act="switch-guide-tab"/g) || []).length, 2);
    assert.ok(root.innerHTML.includes('>番型速查</button>'));
    assert.ok(root.innerHTML.includes('>新手教程</button>'));
    assert.ok(root.innerHTML.includes('data-guide-tab-body="patterns"'));
    assert.equal((root.innerHTML.match(/data-pattern-id=/g) || []).length, 81);

    root.clickButton({ act: 'switch-guide-tab', guideTab: 'tutorial' });
    assert.ok(root.innerHTML.includes('data-role="pattern-guide"'));
    assert.ok(root.innerHTML.includes('data-guide-tab-body="tutorial"'));
    assert.equal((root.innerHTML.match(/data-pattern-id=/g) || []).length, 0);
    assert.equal((root.innerHTML.match(/data-tutorial-formula=/g) || []).length, 4);
    assert.equal((root.innerHTML.match(/data-tutorial-example/g) || []).length, 4);
    assert.ok((root.innerHTML.match(/<svg class="spa-mj-tile-svg spa-mj-tile-svg-mini/g) || []).length >= 56);
    assert.ok(root.innerHTML.includes('4 套最无脑的 8 番公式'));
    assert.ok(root.innerHTML.includes('主番 ≥ 8 番才让胡'));
    assert.ok(root.innerHTML.includes('花牌(+1)只加钱，不计入 8 番门槛'));
    assert.ok(root.innerHTML.includes('混一色 6 + 门清 2 = 8 番'));
    assert.ok(root.innerHTML.includes('碰碰胡 6 + 箭刻 2 = 8 番'));
    assert.ok(root.innerHTML.includes('清龙 16 番'));
    assert.ok(root.innerHTML.includes('断幺 2 + 一般高 1 + 喜相逢 1 + 缺门 1 + 单钓将 1 + 门清 2 = 8 番'));

    root.clickButton({ act: 'switch-guide-tab', guideTab: 'patterns' });
    assert.ok(root.innerHTML.includes('data-guide-tab-body="patterns"'));
    assert.equal((root.innerHTML.match(/data-pattern-id=/g) || []).length, 81);

    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('Batch2 diffan: physically tenpai below 8 main fan shows 差番 + highest X/8 instead of fake 听·N口', () => {
  const env = createFakeMjDom();
  try {
    const st = createInitialMahjongState({ seed: 42, presetId: 'guobiao' });
    st.hands[0] = tilesFromCodes('1W 2W 3W 5W 6W 7W 3T 4T 5T 8T');
    st.melds[0] = [{ type: 'pong', tiles: tilesFromCodes('9B 9B 9B'), from: 1 }];
    st.currentTurn = 1;
    st.drawnTile = st.hands[1][st.hands[1].length - 1];

    const ui = {
      selectedTileIndex: null,
      chiPickerOpen: false,
      gangPickerOpen: false,
      guideOpen: false,
      tenpaiPopupOpen: false,
      offTurnHintText: '',
      restartArmed: false,
      resetArmed: false,
      pendingShake: { rx: false, wait: false, tileIdx: null },
      lastNotice: '',
    };
    const root = {
      _html: '',
      parentNode: null,
      classList: { add() {}, remove() {} },
      set innerHTML(v) { this._html = String(v); },
      get innerHTML() { return this._html; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
    };
    const table = createTableRenderer({
      getState: () => st,
      getUi: () => ui,
      getPrefs: () => ({}),
      getTurnLegalActions: () => [],
      getModeLabel: () => '国标·无尽',
      getPreset: () => preset,
      isGuideDismissed: () => true,
    });

    // This 13-tile + open-pong hand is physically waiting only on 8T; its best
    // legal win is 4 main fan (even self-draw), so every wait fails the gate.
    table.renderRoot(root, {});
    assert.ok(root.innerHTML.includes('>差番</button>'), '差番 badge must replace the fake tenpai count');
    assert.equal(root.innerHTML.includes('听·'), false, 'must not claim qualified 听·N口');
    assert.ok(root.innerHTML.includes('title="牌型已听但不足8番（最高4/8番），点击查看"'));

    ui.tenpaiPopupOpen = true;
    table.renderRoot(root, {});
    assert.ok(root.innerHTML.includes('data-role="tenpai-pop"'));
    assert.ok(root.innerHTML.includes('spa-mj-diffan-badge'));
    assert.ok(root.innerHTML.includes('牌型已听但不足8番（最高4/8番）'));
    assert.ok(root.innerHTML.includes('建议做混一色/碰碰胡/清龙或留门清'));
  } finally {
    env.restore();
  }
});

test('Batch2 onboarding: switching to guobiao shows its own 8-fan quick tips and opens the tutorial', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    let saved = null;
    const prefs = { mahjongGuideDismissed: false };
    const ctx = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => (saved ? JSON.parse(JSON.stringify(saved)) : null),
        setGameData: (_id, data) => { saved = JSON.parse(JSON.stringify(data)); },
        updatePrefs: (p) => { Object.assign(prefs, p); },
      },
      toast() {},
      getPrefs: () => ({ ...prefs }),
    };
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];
    assert.ok(root.innerHTML.includes('data-preset-id="hometown"'));
    assert.ok(root.innerHTML.includes('缺1门+1'));

    root.clickButton({ act: 'open-mode-modal' });
    root.clickButton({ act: 'pick-preset', presetId: 'guobiao' });
    root.clickButton({ act: 'pick-format', format: 'east' });
    root.clickButton({ act: 'apply-mode-modal' });

    assert.ok(root.innerHTML.includes('data-role="onboarding-guide"'));
    assert.ok(root.innerHTML.includes('data-preset-id="guobiao"'));
    assert.ok(root.innerHTML.includes('国标新手速览'));
    assert.ok(root.innerHTML.includes('8番起胡'));
    assert.ok(root.innerHTML.includes('花牌自动补且 +1 分/张，但不算进 8 番'));
    assert.ok(root.innerHTML.includes('混一色(6)+门清(2)'));
    assert.ok(root.innerHTML.includes('碰碰胡(6)+中发白(2)'));
    assert.ok(root.innerHTML.includes('看图文教程'));
    assert.equal(root.innerHTML.includes('缺1门+1'), false, 'guobiao banner must not show hometown missing-suit formula');

    root.clickButton({ act: 'switch-guide-tab', guideTab: 'tutorial' });
    assert.ok(root.innerHTML.includes('data-role="pattern-guide"'));
    assert.ok(root.innerHTML.includes('data-guide-tab-body="tutorial"'));
    assert.ok(root.innerHTML.includes('国标新手教程：从小屁胡到 8 番'));
    assert.ok(root.innerHTML.includes('data-tutorial-formula="4"'));

    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('Batch2 stress: 200 headless guobiao 4-AI rounds are deadlock-free, valid, zero-sum, >=8 fan, AI p95 < 12ms', () => {
  let rounds = 0;
  let wins = 0;
  const aiTimes = [];

  for (let g = 0; g < 200; g += 1) {
    let st = createInitialMahjongState({
      seed: 7000 + g,
      presetId: 'guobiao',
      dealer: g % 4,
    });
    let steps = 0;
    while (st.phase !== 'round_over') {
      steps += 1;
      assert.ok(steps < 900, `round ${g} deadlocked in phase ${st.phase}`);
      if (steps % 25 === 0) assert.equal(isValidMahjongState(st), true);

      if (st.phase === 'playing') {
        const legal = getTurnLegalActions(st);
        assert.ok(legal.length > 0, `no legal action for seat ${st.currentTurn}`);
        const t0 = performance.now();
        const cmd = chooseTurnAction(createRedactedView(st, st.currentTurn), legal);
        aiTimes.push(performance.now() - t0);
        st = dispatchMahjongCommand(st, cmd).state;
      } else if (st.phase === 'awaiting_reaction') {
        const rx = st.pendingReaction;
        const seat = Object.keys(rx.optionsBySeat)
          .map(Number)
          .find((s) => !rx.choicesBySeat[s]);
        assert.notEqual(seat, undefined, 'reaction window must not be stuck');
        const t0 = performance.now();
        const cmd = chooseReactionAction(createRedactedView(st, seat));
        aiTimes.push(performance.now() - t0);
        st = dispatchMahjongCommand(st, cmd).state;
      }
    }

    assert.equal(st.phase, 'round_over');
    assert.equal(isValidMahjongState(st), true, `invalid final state for round ${g}`);
    assertTileConservation(st);
    assert.equal(st.scores.reduce((a, b) => a + b, 0), 800, `scores not zero-sum in round ${g}`);

    if (st.lastSettlement.kind !== 'draw') {
      wins += 1;
      for (const w of st.lastSettlement.winners) {
        assert.ok(w.breakdown.mainFan >= 8, `illegal low-fan win ${w.breakdown.mainFan}`);
        assert.ok(w.breakdown.totalFan >= w.breakdown.mainFan);
      }
    }
    rounds += 1;
  }

  assert.equal(rounds, 200);
  assert.ok(wins > 0, 'stress run should exercise the winning/settlement path');
  aiTimes.sort((a, b) => a - b);
  const p95 = aiTimes[Math.floor(aiTimes.length * 0.95)];
  assert.ok(p95 < 12, `AI p95 ${p95.toFixed(2)}ms must be < 12ms`);
});

// ---------------------------------------------------------------------------
// 6. Batch 2 final-review regressions: A (concealed ladder), B (四归一 kongs),
//    C (supersedes cascades + 全求人 open-meld boundary)
// ---------------------------------------------------------------------------

test('Batch2 A: open melds and discard-completed triplets never upgrade the concealed ladder', () => {
  const pids = (bd) => bd.patterns.map((p) => p.id).sort();

  // Open pong + three concealed pongs: only 三暗刻(16), never 四暗刻(64).
  const openPong = scoreWin({
    handTiles: tilesFromCodes('4T 4T 4T 6B 6B 6B 8W 8W 8W 8B 8B'),
    melds: [{ type: 'pong', tiles: tilesFromCodes('1W 1W 1W'), from: 1 }],
    winTile: tilesFromCodes('8B')[0],
    isSelfDraw: false,
  });
  assert.ok(openPong);
  assert.ok(pids(openPong).includes('sananke'));
  assert.equal(pids(openPong).includes('sianke'), false, 'an open pong must never count as a concealed triplet');
  assert.equal(openPong.patterns.find((p) => p.id === 'sananke').points, 16);

  // Discard completes the fourth triplet: that triplet is 明刻 => 三暗刻, not 四暗刻.
  const discardCompleted = scoreWin({
    handTiles: tilesFromCodes('1W 1W 1W 4T 4T 4T 6B 6B 6B 8W 8W 8W 9B 9B'),
    winTile: tilesFromCodes('8W')[0],
    isSelfDraw: false,
  });
  assert.ok(pids(discardCompleted).includes('sananke'));
  assert.equal(pids(discardCompleted).includes('sianke'), false, 'discard-completed triplet counts as open');
  assert.equal(pids(discardCompleted).includes('shuanganke'), false, 'sananke supersedes shuanganke');

  // The same shape self-drawn really is 四暗刻.
  const selfDrawn = scoreWin({
    handTiles: tilesFromCodes('1W 1W 1W 4T 4T 4T 6B 6B 6B 8W 8W 8W 9B 9B'),
    winTile: tilesFromCodes('8W')[0],
    isSelfDraw: true,
  });
  assert.ok(pids(selfDrawn).includes('sianke'));

  // Winning tile in the pair leaves all four triplets concealed even on discard.
  const pairWin = scoreWin({
    handTiles: tilesFromCodes('1W 1W 1W 4T 4T 4T 6B 6B 6B 8W 8W 8W 9B 9B'),
    winTile: tilesFromCodes('9B')[0],
    isSelfDraw: false,
  });
  assert.ok(pids(pairWin).includes('sianke'), 'win tile used as the pair must not open any triplet');

  // Four copies already in hand: the extra copy is used by the chi, the pong stays concealed.
  const fourthCopy = scoreWin({
    handTiles: tilesFromCodes('1W 1W 1W 1W 2W 3W 4T 4T 4T 6B 6B 6B 9B 9B'),
    winTile: tilesFromCodes('1W')[0],
    isSelfDraw: false,
  });
  assert.ok(pids(fourthCopy).includes('sananke'), 'a pre-existing 3-copy pong stays concealed when the discard goes into a chi');

  // Real e2e: seat 0 claims a ming_gang from a discard, draws the pair tile, then wins.
  const hands = [
    tilesFromCodes('1W 1W 1W 4T 4T 4T 7B 7B 7B 2T 2T 2T 5B'),
    tilesFromCodes('2T 3W 5W 8W 3T 5T 8T 3B 6B 9B 南 西 北 中'),
    tilesFromCodes('5T 6T 7T 8T 9T 1B 3B 5B 7B 9B 东 南 西'),
    tilesFromCodes('2W 4W 6W 8W 2B 4B 6B 8B 东 东 南 南 西'),
  ];
  const e2e = buildGuobiaoState({ hands, dealer: 0, currentTurn: 1 });
  const wall = e2e.wall.slice();
  const fiveBIdx = wall.lastIndexOf(tilesFromCodes('5B')[0]);
  assert.ok(fiveBIdx >= 0, 'wall must still hold a 5B for the replacement draw');
  wall.push(wall.splice(fiveBIdx, 1)[0]);
  e2e.wall = wall;

  const discarded = dispatchMahjongCommand(e2e, {
    type: 'DISCARD',
    seat: 1,
    tile: tilesFromCodes('2T')[0],
  }).state;
  assert.equal(discarded.phase, 'awaiting_reaction');
  assert.equal(discarded.pendingReaction.optionsBySeat[0]?.canMingGang, true);

  let afterGang = dispatchMahjongCommand(discarded, {
    type: 'REACT',
    seat: 0,
    action: 'ming_gang',
  }).state;
  // Other seats may hold lower-priority options; pass them so the gang resolves.
  while (afterGang.phase === 'awaiting_reaction') {
    const seat = Object.keys(afterGang.pendingReaction.optionsBySeat)
      .map(Number)
      .find((s) => !afterGang.pendingReaction.choicesBySeat[s]);
    assert.notEqual(seat, undefined, 'reaction window must not stall');
    afterGang = dispatchMahjongCommand(afterGang, { type: 'REACT', seat, action: 'pass' }).state;
  }
  assert.equal(afterGang.phase, 'playing');
  assert.equal(afterGang.melds[0].length, 1);
  assert.equal(afterGang.melds[0][0].type, 'ming_gang');
  assert.equal(afterGang.hands[0].length, 11);
  assert.equal(afterGang.drawnTile, tilesFromCodes('5B')[0]);
  assert.equal(afterGang.turnFlags.afterGang, true);

  const settled = dispatchMahjongCommand(afterGang, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(settled.phase, 'round_over');
  const e2eBd = settled.lastSettlement.winners[0].breakdown;
  const e2ePids = e2eBd.patterns.map((p) => p.id);
  assert.ok(e2ePids.includes('sananke'), 'ming_gang + three concealed pongs is exactly 三暗刻');
  assert.equal(e2ePids.includes('sianke'), false);
  assert.ok(e2ePids.includes('gangshangkaihua'));
  assert.equal(e2ePids.includes('zimo'), false, '杠上开花 supersedes 自摸');
  // 7B×3 + 5B 同时听 5B 与 6B，非唯一听口不计单钓将
  assert.equal(e2eBd.mainFan, 33); // 16 sananke + 8 gangshangkaihua + 6 pengpenghu + 1 minggang + 1 wuzi + 1 yaojiuke
  assert.equal(e2eBd.meetsMinFan, true);
});

test('Batch2 B: 明杠/暗杠/补杠 tiles are always excluded from 四归一', () => {
  const kongTile = tilesFromCodes('5W')[0];
  const hand = tilesFromCodes('1W 2W 3W 4T 5T 6T 7B 8B 9B 东 东');
  for (const type of ['an_gang', 'ming_gang', 'bu_gang']) {
    const allTiles = [...hand, ...tilesFromCodes('5W 5W 5W 5W')];
    assert.equal(countsFromTiles(allTiles)[kongTile], 4, 'fixture must have four copies to tempt 四归一');
    const bd = scoreWin({
      handTiles: hand,
      melds: [{ type, tiles: tilesFromCodes('5W 5W 5W 5W'), from: type === 'an_gang' ? 0 : 1 }],
      winTile: tilesFromCodes('东')[0],
      isSelfDraw: type === 'an_gang',
    });
    assert.ok(bd, `${type} fixture must be a legal win`);
    assert.equal(
      bd.patterns.some((p) => p.id === 'siguiyi'),
      false,
      `${type} tiles must never count toward 四归一`,
    );
  }

  // A genuine split four-of-a-kind (no kong) still counts, so the fix is not over-broad.
  const split = scoreWin({
    handTiles: tilesFromCodes('1W 1W 1W 1W 2W 3W 7T 8T 9T 9T 9T 9T 5B 5B'),
    winTile: tilesFromCodes('5B')[0],
    isSelfDraw: false,
  });
  assert.equal(split.patterns.find((p) => p.id === 'siguiyi')?.count, 2);
});

test('Batch2 C: supersedes cascades suppress 断幺/无字/大于五/小于五/缺一门/自摸 without resurrection', () => {
  const sup = (id) => FAN_TABLE.find((p) => p.id === id).supersedes;

  // Explicit cascade list: a suppressed pattern never runs its own supersedes.
  for (const [id, lowers] of [
    ['quanshuangke', ['pengpenghu', 'duanyao', 'wuzi']],
    ['quandaiwu', ['duanyao', 'wuzi']],
    ['quanzhong', ['duanyao', 'wuzi']],
    ['quand', ['dayuwu', 'wuzi']],
    ['quanxiao', ['xiaoyuwu', 'wuzi']],
    ['tuibudao', ['queyimen']],
    ['miaoshouhuichun', ['zimo']],
    ['gangshangkaihua', ['zimo']],
  ]) {
    for (const lower of lowers) {
      assert.ok(sup(id).includes(lower), `${id}.supersedes must include ${lower}`);
    }
  }

  const ids = (bd) => bd.patterns.map((p) => p.id);
  const win = (handTiles, opts = {}) => {
    const tiles = tilesFromCodes(handTiles);
    return scoreWin({ handTiles: tiles, winTile: tiles[tiles.length - 1], isSelfDraw: false, ...opts });
  };

  // 全双刻: 二四六八 pongs + pair, no 断幺/无字 resurrection.
  const qsk = win('2W 2W 2W 4T 4T 4T 6B 6B 6B 8W 8W 8W 8B 8B', {
    winTile: tilesFromCodes('8B')[0],
  });
  assert.ok(ids(qsk).includes('quanshuangke'));
  assert.equal(ids(qsk).includes('duanyao'), false);
  assert.equal(ids(qsk).includes('wuzi'), false);

  // 全带五: every set/pair contains a five; 断幺 and 无字 must stay dead.
  const qdw = win('4W 5W 6W 4T 5T 6T 3B 4B 5B 5B 5B 5B 5W 5W', {
    winTile: tilesFromCodes('5W')[0],
  });
  assert.ok(ids(qdw).includes('quandaiwu'));
  assert.equal(ids(qdw).includes('duanyao'), false);
  assert.equal(ids(qdw).includes('wuzi'), false);
  assert.ok(ids(qdw).includes('siguiyi'), 'the 5B×4 split is a real 四归一 and must stay');

  // 全中: all ranks 4-6; its suppression of 断幺 must also kill 无字.
  const qz = win('4W 4W 4W 5T 5T 5T 6B 6B 6B 4T 5T 6T 5W 5W', {
    winTile: tilesFromCodes('5W')[0],
  });
  assert.ok(ids(qz).includes('quanzhong'));
  assert.equal(ids(qz).includes('duanyao'), false);
  assert.equal(ids(qz).includes('wuzi'), false);

  // 全大: 大于五 is suppressed, and 无字 must not resurrect through it.
  const qd = win('7W 8W 9W 7T 8T 9T 7B 7B 7B 9W 9W 9W 9B 9B', {
    winTile: tilesFromCodes('9B')[0],
  });
  assert.ok(ids(qd).includes('quand'));
  assert.equal(ids(qd).includes('dayuwu'), false);
  assert.equal(ids(qd).includes('wuzi'), false);

  // 全小: 小于五 is suppressed, and 无字 must not resurrect through it.
  const qx = win('1W 2W 3W 1T 2T 3T 1B 1B 1B 2B 2B 2B 3B 3B', {
    winTile: tilesFromCodes('3B')[0],
  });
  assert.ok(ids(qx).includes('quanxiao'));
  assert.equal(ids(qx).includes('xiaoyuwu'), false);
  assert.equal(ids(qx).includes('wuzi'), false);

  // 推不倒: only one numbered suit + 白, so 缺一门 is suppressed.
  const tbd = win('1B 1B 1B 2B 3B 4B 5B 5B 5B 8B 8B 8B 白 白', {
    winTile: tilesFromCodes('白')[0],
  });
  assert.ok(ids(tbd).includes('tuibudao'));
  assert.equal(ids(tbd).includes('queyimen'), false);

  // 妙手回春 / 杠上开花 both supersede 自摸.
  const mshc = win('1W 2W 3W 4T 5T 6T 7B 8B 9B 东 东', {
    melds: [{ type: 'pong', tiles: tilesFromCodes('5W 5W 5W'), from: 1 }],
    winTile: tilesFromCodes('东')[0],
    isSelfDraw: true,
    isLastDraw: true,
  });
  assert.ok(ids(mshc).includes('miaoshouhuichun'));
  assert.equal(ids(mshc).includes('zimo'), false);

  const gskh = win('1W 2W 3W 4T 5T 6T 7B 8B 9B 东 东', {
    melds: [{ type: 'pong', tiles: tilesFromCodes('5W 5W 5W'), from: 1 }],
    winTile: tilesFromCodes('东')[0],
    isSelfDraw: true,
    isGangFlower: true,
  });
  assert.ok(ids(gskh).includes('gangshangkaihua'));
  assert.equal(ids(gskh).includes('zimo'), false);

  // 全求人: an 暗杠 is still concealed, so 3 open melds + 1 暗杠 is not 全求人.
  const concealedGang = scoreWin({
    handTiles: tilesFromCodes('5B 5B'),
    melds: [
      { type: 'an_gang', tiles: tilesFromCodes('1W 1W 1W 1W'), from: 0 },
      { type: 'pong', tiles: tilesFromCodes('4T 4T 4T'), from: 1 },
      { type: 'pong', tiles: tilesFromCodes('7B 7B 7B'), from: 2 },
      { type: 'pong', tiles: tilesFromCodes('东 东 东'), from: 3 },
    ],
    winTile: tilesFromCodes('5B')[0],
    isSelfDraw: false,
  });
  assert.ok(concealedGang);
  assert.ok(ids(concealedGang).includes('pengpenghu'));
  assert.equal(ids(concealedGang).includes('quanqiuren'), false, '暗杠 must not count as an open meld');

  // Four real open melds still score 全求人.
  const openAll = scoreWin({
    handTiles: tilesFromCodes('5B 5B'),
    melds: [
      { type: 'pong', tiles: tilesFromCodes('1W 1W 1W'), from: 0 },
      { type: 'pong', tiles: tilesFromCodes('4T 4T 4T'), from: 1 },
      { type: 'pong', tiles: tilesFromCodes('7B 7B 7B'), from: 2 },
      { type: 'pong', tiles: tilesFromCodes('东 东 东'), from: 3 },
    ],
    winTile: tilesFromCodes('5B')[0],
    isSelfDraw: false,
  });
  assert.ok(openAll);
  assert.ok(ids(openAll).includes('quanqiuren'));
});

test('Batch2 MEDIUM-2/LOW-3: 和绝张 sees only public tiles, and guobiao fanBonus keeps remaining potential', () => {
  const st = createInitialMahjongState({ seed: 42, presetId: 'guobiao' });
  // 13-tile tenpai on 5B, holding THREE concealed 5W. Those three copies must
  // never be treated as visible table tiles when scoring 和绝张.
  st.hands[0] = tilesFromCodes('1W 2W 3W 5W 5W 5W 7W 8W 9W 1T 2T 3T 5B');
  st.currentTurn = 1;
  st.drawnTile = null;
  st.discards = [];
  st.melds = [[], [], [], []];
  st.flowers = [[], [], [], []];

  const publicCounts = buildPublicVisibleCounts(st);
  const playerCounts = buildPlayerVisibleCounts(st);
  assert.equal(publicCounts[4] || 0, 0, 'own three 5W are not publicly visible');
  assert.equal(playerCounts[4], 3, '余N still counts the player hand from their own view');

  const seen = [];
  const spyPreset = {
    ...preset,
    canWin(hand, melds, ctx) {
      seen.push(ctx?.visibleCounts);
      return preset.canWin(hand, melds, ctx);
    },
  };
  const ui = {
    selectedTileIndex: null,
    chiPickerOpen: false,
    gangPickerOpen: false,
    guideOpen: false,
    tenpaiPopupOpen: false,
    offTurnHintText: '',
    restartArmed: false,
    resetArmed: false,
    pendingShake: { rx: false, wait: false, tileIdx: null },
    lastNotice: '',
  };
  const root = {
    _html: '',
    parentNode: null,
    classList: { add() {}, remove() {} },
    set innerHTML(v) { this._html = String(v); },
    get innerHTML() { return this._html; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  createTableRenderer({
    getState: () => st,
    getUi: () => ui,
    getPrefs: () => ({}),
    getTurnLegalActions: () => [],
    getModeLabel: () => '国标·无尽',
    getPreset: () => spyPreset,
    isGuideDismissed: () => true,
  }).renderRoot(root, {});
  assert.ok(seen.length > 0, 'guobiao canWin must be probed for waits');
  assert.ok(
    seen.every((counts) => (counts?.[4] || 0) === 0),
    'canWin must receive public visible counts, never hands[0]',
  );

  const baseCounts = countsFromTiles(tilesFromCodes('2W 3W 4W 5W 6W 7W 8W 东'));
  const afterCounts = countsFromTiles(tilesFromCodes('2W 3W 4W 5W 6W 7W 8W'));
  const basePotential = guobiaoPotential(baseCounts, []);
  const delta = computeFanBonus('guobiao', afterCounts, [], basePotential);
  assert.equal(basePotential, 0);
  assert.equal(delta, 2, 'discarding the lone honor unlocks 无字/断幺 potential');
  assert.ok(delta > 0, 'fanBonus is remaining potential minus base (positive is better)');
});
