import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

import { TILE_KINDS, tilesFromCodes, sortTiles } from '../games/mahjong/tiles.js';
import {
  createInitialMahjongState,
  dispatchMahjongCommand,
  isValidMahjongState,
  createMahjongSaveContainer,
  writeMahjongSaveSlot,
  getActiveMahjongState,
  normalizeMahjongSave,
  isValidMahjongSave,
  getSaveSlotKey,
} from '../games/mahjong/engine.js';
import {
  createMatchProgress,
  advanceMatchProgress,
  computeRankings,
  formatMatchBadge,
  getMatchRestartLabel,
  isValidMatchProgress,
} from '../games/mahjong/core/match.js';
import {
  PRESET_IDS,
  listPresets,
  getPresetMeta,
  loadPreset,
  PRESET_REQUIRED_KEYS,
} from '../games/mahjong/presets/registry.js';
import { mahjongGame } from '../games/mahjong/index.js';
import { createScheduler } from '../shell/scheduler.js';
import { createModalsRenderer } from '../games/mahjong/ui/modals.js';
import { renderModeModal } from '../games/mahjong/ui/mode-modal.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const WIN_WAN = '1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B 5B';
const SEAT_0_TEN = '1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B';
const SEAT_2_TEN = '1B 2B 3B 4B 6B 7B 8B 9B 东 东 东 南 南';
const SEAT_3_TEN = '4B 6B 7B 8B 9B 西 西 西 北 北 北 中 中';

function makeCustomState({
  hands,
  melds = [[], [], [], []],
  dealer = 0,
  currentTurn = 0,
  scores = [100, 100, 100, 100],
  roundNo = 1,
  matchFormat = 'endless',
  matchProgress = null,
  presetId = 'hometown',
}) {
  const used = new Array(TILE_KINDS).fill(0);
  for (let s = 0; s < 4; s += 1) {
    for (const t of hands[s]) used[t] += 1;
    for (const m of melds[s]) {
      for (const t of m.tiles) used[t] += 1;
    }
  }
  for (let id = 0; id < TILE_KINDS; id += 1) {
    assert.ok(used[id] <= 4, `fixture uses too many copies of tile ${id}`);
  }
  const wall = [];
  for (let id = 0; id < TILE_KINDS; id += 1) {
    for (let k = used[id]; k < 4; k += 1) wall.push(id);
  }
  const sortedHands = hands.map(sortTiles);
  const progress =
    matchProgress ||
    createMatchProgress({ matchFormat, dealer, dealerIndex: dealer });
  const state = {
    v: 1,
    presetId,
    matchFormat,
    matchProgress: progress,
    seed: 2026,
    roundNo,
    dealer,
    scores: scores.slice(),
    stats: { played: 0, playerWins: 0, selfDraws: 0, multiWins: 0, draws: 0 },
    settings: { aiSpeed: 'fast', showTenpaiHint: true },
    phase: 'playing',
    wall,
    hands: sortedHands,
    melds,
    discards: [],
    discardSeq: 0,
    currentTurn,
    drawnTile: sortedHands[currentTurn][sortedHands[currentTurn].length - 1],
    turnFlags: { afterGang: false, lastDrawWasWallEmpty: wall.length === 0 },
    pendingReaction: null,
    lastSettlement: null,
  };
  assert.equal(isValidMahjongState(state), true, 'fixture must be a valid round state');
  return state;
}

function makeSelfDrawState({ winnerSeat = 0, dealer = 0, matchFormat = 'endless', matchProgress = null, scores }) {
  const hands = [
    tilesFromCodes(SEAT_0_TEN),
    tilesFromCodes(SEAT_0_TEN),
    tilesFromCodes(SEAT_2_TEN),
    tilesFromCodes(SEAT_3_TEN),
  ];
  // Winner keeps 14 tiles; every other seat keeps 13.
  hands[winnerSeat] = tilesFromCodes(WIN_WAN);
  return makeCustomState({
    hands,
    dealer,
    currentTurn: winnerSeat,
    scores: scores || [100, 100, 100, 100],
    matchFormat,
    matchProgress,
  });
}

// ---------------------------------------------------------------------------
// 1. Landscape top-bar CSS fix + stylesheet split / loader wiring
// ---------------------------------------------------------------------------

test('Batch1 CSS: landscape status pills span full width and keep the right-aligned button group', () => {
  const mjCss = fs.readFileSync(
    new URL('../games/mahjong/styles/mahjong.css', import.meta.url),
    'utf8',
  );
  assert.match(
    mjCss,
    /\.spa-mj-ls-top\s+\.spa-mj-status-pills\s*\{[^}]*flex:\s*1 1 100%;\s*width:\s*100%;\s*flex-wrap:\s*wrap;\s*gap:\s*3px;/,
    'landscape pills must flex-grow and wrap; the first mini button keeps margin-left:auto',
  );
  assert.match(mjCss, /\.spa-mj-mini-btn\s*\{[^}]*margin-left:\s*auto/);

  const shellCss = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  assert.doesNotMatch(shellCss, /\.spa-mj-ls-top/, 'mahjong table rules must be split out of style.css');
  assert.match(shellCss, /\.spa-root\s*\{[^}]*--spa-bg:/, 'theme tokens stay in style.css');
  assert.match(shellCss, /\.spa-root\[data-theme="light"\]/, 'explicit light theme stays in style.css');

  const indexSrc = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.ok(indexSrc.includes("ensureStylesheet('./style.css', bust)"));
  assert.ok(indexSrc.includes("ensureStylesheet('./games/mahjong/styles/mahjong.css', bust)"));
  assert.ok(indexSrc.includes('document.head.appendChild(link)'), 'missing <link> must be created');
  assert.ok(indexSrc.includes("matched.setAttribute('href'"), 'existing <link> must be cache-busted');

  const previewHtml = fs.readFileSync(new URL('../preview.html', import.meta.url), 'utf8');
  assert.match(
    previewHtml,
    /href="\.\/games\/mahjong\/styles\/mahjong\.css"/,
    'preview.html must load the split stylesheet',
  );
});

// ---------------------------------------------------------------------------
// 2. Match format progression
// ---------------------------------------------------------------------------

test('Batch1 match: endless stays open while scores >= 0, East 1-4 rotation, honba on dealer repeat', () => {
  const endlessStart = createInitialMahjongState({ seed: 7 });
  assert.equal(endlessStart.v, 1);
  assert.equal(endlessStart.presetId, 'hometown');
  assert.equal(endlessStart.matchFormat, 'endless');
  assert.deepEqual(endlessStart.matchProgress, {
    windRound: 0,
    dealerIndex: 0,
    honba: 0,
    finished: false,
    rankings: null,
  });

  let endless = createMatchProgress({ matchFormat: 'endless' });
  for (let i = 0; i < 400; i += 1) {
    endless = advanceMatchProgress(endless, {
      matchFormat: 'endless',
      dealerStays: i % 3 === 0,
      scores: [100, 100, 100, 100],
    });
    assert.equal(endless.finished, false);
    assert.equal(endless.windRound, 0);
  }

  let east = createMatchProgress({ matchFormat: 'east' });
  assert.equal(formatMatchBadge('大众', 'east', east), '大众·东1');

  east = advanceMatchProgress(east, { matchFormat: 'east', dealerStays: true, scores: [] });
  assert.equal(east.dealerIndex, 0);
  assert.equal(east.honba, 1);
  assert.equal(formatMatchBadge('大众', 'east', east), '大众·东1·1本');

  east = advanceMatchProgress(east, { matchFormat: 'east', dealerStays: true, scores: [] });
  assert.equal(east.honba, 2);

  east = advanceMatchProgress(east, { matchFormat: 'east', dealerStays: false, scores: [] });
  assert.equal(east.dealerIndex, 1);
  assert.equal(east.honba, 0);
  assert.equal(formatMatchBadge('大众', 'east', east), '大众·东2');

  east = advanceMatchProgress(east, { matchFormat: 'east', dealerStays: false, scores: [] });
  east = advanceMatchProgress(east, { matchFormat: 'east', dealerStays: false, scores: [] });
  assert.equal(formatMatchBadge('大众', 'east', east), '大众·东4');
  assert.equal(east.finished, false);

  east = advanceMatchProgress(east, {
    matchFormat: 'east',
    dealerStays: false,
    scores: [120, 88, 96, 96],
  });
  assert.equal(east.finished, true);
  assert.equal(east.windRound, 0);
  assert.equal(east.dealerIndex, 3);
  assert.deepEqual(
    east.rankings.map((r) => r.seat),
    [0, 2, 3, 1],
  );
});

test('Batch1 match: South 1-8 rotation finishes only after South 4 dealer rotation', () => {
  let south = createMatchProgress({ matchFormat: 'south' });
  for (let i = 0; i < 4; i += 1) {
    south = advanceMatchProgress(south, { matchFormat: 'south', dealerStays: false, scores: [] });
  }
  assert.equal(south.windRound, 1);
  assert.equal(south.dealerIndex, 0);
  assert.equal(formatMatchBadge('大众', 'south', south), '大众·南1');
  assert.equal(south.finished, false);

  for (let i = 0; i < 3; i += 1) {
    south = advanceMatchProgress(south, { matchFormat: 'south', dealerStays: false, scores: [] });
  }
  assert.equal(south.dealerIndex, 3);
  assert.equal(south.finished, false);

  south = advanceMatchProgress(south, {
    matchFormat: 'south',
    dealerStays: false,
    scores: [90, 110, 100, 100],
  });
  assert.equal(south.finished, true);
  assert.equal(south.windRound, 1);
  assert.equal(south.dealerIndex, 3);
  assert.equal(south.rankings[0].seat, 1);
});

test('Batch1 engine: dealer win at East 4 keeps honba; non-dealer win ends East match and blocks next round', () => {
  const east4Dealer = makeSelfDrawState({
    winnerSeat: 0,
    dealer: 0,
    matchFormat: 'east',
    matchProgress: { windRound: 0, dealerIndex: 3, honba: 1, finished: false, rankings: null },
  });
  const dealerWin = dispatchMahjongCommand(east4Dealer, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(dealerWin.phase, 'round_over');
  assert.equal(dealerWin.matchProgress.finished, false);
  assert.equal(dealerWin.matchProgress.honba, 2);
  assert.equal(dealerWin.matchProgress.dealerIndex, 3);
  assert.equal(dealerWin.lastSettlement.nextDealer, 0);
  assert.equal(isValidMahjongState(dealerWin), true);

  const next = dispatchMahjongCommand(dealerWin, { type: 'START_NEXT_ROUND' }).state;
  assert.equal(next.roundNo, 2);
  assert.equal(next.dealer, 0);
  assert.equal(next.matchFormat, 'east');
  assert.equal(next.matchProgress.honba, 2);
  assert.equal(next.matchProgress.finished, false);

  const east4NonDealer = makeSelfDrawState({
    winnerSeat: 1,
    dealer: 0,
    matchFormat: 'east',
    matchProgress: { windRound: 0, dealerIndex: 3, honba: 0, finished: false, rankings: null },
  });
  const nonDealerWin = dispatchMahjongCommand(east4NonDealer, { type: 'SELF_HU', seat: 1 }).state;
  assert.equal(nonDealerWin.lastSettlement.nextDealer, 1);
  assert.equal(nonDealerWin.matchProgress.finished, true);
  assert.equal(nonDealerWin.matchProgress.rankings.length, 4);
  assert.equal(new Set(nonDealerWin.matchProgress.rankings.map((r) => r.seat)).size, 4);
  assert.equal(isValidMahjongState(nonDealerWin), true);
  assert.throws(
    () => dispatchMahjongCommand(nonDealerWin, { type: 'START_NEXT_ROUND' }),
    /finished/,
  );

  const reset = dispatchMahjongCommand(nonDealerWin, { type: 'RESET_MATCH' }).state;
  assert.equal(reset.matchFormat, 'east');
  assert.equal(reset.matchProgress.finished, false);
  assert.equal(reset.matchProgress.dealerIndex, 0);
  assert.equal(reset.roundNo, 1);
  assert.deepEqual(reset.scores, [100, 100, 100, 100]);

  const switched = dispatchMahjongCommand(reset, {
    type: 'SWITCH_MODE',
    presetId: 'hometown',
    matchFormat: 'south',
  }).state;
  assert.equal(switched.matchFormat, 'south');
  assert.equal(switched.matchProgress.windRound, 0);
  assert.equal(switched.matchProgress.dealerIndex, 0);
  assert.equal(switched.matchProgress.finished, false);
});

test('Batch1 engine: placeholder presets reject SWITCH_MODE with PRESET_NOT_READY instead of crashing', () => {
  const state = createInitialMahjongState({ seed: 1 });
  assert.throws(
    () => dispatchMahjongCommand(state, { type: 'SWITCH_MODE', presetId: 'unknown_preset', matchFormat: 'east' }),
    (err) => err.code === 'PRESET_NOT_READY' && /即将上线/.test(err.message),
  );
  assert.throws(
    () => dispatchMahjongCommand(state, { type: 'SWITCH_MODE', presetId: 'hometown', matchFormat: 'bogus' }),
    /Unknown match format/,
  );
});

// ---------------------------------------------------------------------------
// 3. Independent v2 slot saves
// ---------------------------------------------------------------------------

test('Batch1 saves: v2 slots switch without cross-contamination and v1 upgrades into hometown:endless', () => {
  const endless = createInitialMahjongState({ seed: 11, roundNo: 7, scores: [120, 88, 96, 96] });
  const east = dispatchMahjongCommand(endless, {
    type: 'SWITCH_MODE',
    presetId: 'hometown',
    matchFormat: 'east',
  }).state;

  const v1Migrated = normalizeMahjongSave(JSON.parse(JSON.stringify(endless)));
  assert.ok(v1Migrated);
  assert.equal(v1Migrated.upgraded, true);
  assert.equal(v1Migrated.container.v, 2);
  assert.equal(v1Migrated.container.activeKey, 'hometown:endless');
  assert.deepEqual(v1Migrated.container.slots['hometown:endless'], v1Migrated.state);

  const containerA = createMahjongSaveContainer(endless);
  const containerB = writeMahjongSaveSlot(containerA, east);
  assert.equal(containerA.v, 2);
  assert.equal(containerA.activeKey, 'hometown:endless');
  assert.equal(containerB.activeKey, getSaveSlotKey('hometown', 'east'));
  assert.deepEqual(Object.keys(containerB.slots).sort(), ['hometown:east', 'hometown:endless']);

  assert.equal(containerB.roundNo, east.roundNo, 'flat mirror stays in sync for v1 readers');
  assert.equal(containerB.matchFormat, 'east');

  const restoredEndless = getActiveMahjongState(containerA);
  const restoredEast = getActiveMahjongState(containerB);
  assert.equal(restoredEndless.roundNo, 7);
  assert.deepEqual(restoredEndless.scores, [120, 88, 96, 96]);
  assert.equal(restoredEndless.matchFormat, 'endless');
  assert.equal(restoredEast.matchFormat, 'east');
  assert.equal(restoredEast.matchProgress.windRound, 0);

  const normalizedB = normalizeMahjongSave(JSON.parse(JSON.stringify(containerB)));
  assert.ok(normalizedB);
  assert.equal(normalizedB.state.matchFormat, 'east');

  // Switch back to endless: the original endless slot is intact.
  const backToEndless = writeMahjongSaveSlot(containerB, endless);
  assert.equal(backToEndless.activeKey, 'hometown:endless');
  assert.deepEqual(backToEndless.slots['hometown:endless'].scores, [120, 88, 96, 96]);
  assert.equal(backToEndless.slots['hometown:east'].matchFormat, 'east');
});

test('Batch1 saves: validator rejects corrupt slots, bad active keys, forged mirrors, and bad v2 versions', () => {
  const endless = createInitialMahjongState({ seed: 2 });
  const east = dispatchMahjongCommand(endless, {
    type: 'SWITCH_MODE',
    presetId: 'hometown',
    matchFormat: 'east',
  }).state;
  const good = writeMahjongSaveSlot(createMahjongSaveContainer(endless), east);
  assert.equal(mahjongGame.validateState(good), true);
  assert.equal(isValidMahjongSave(good), true);
  assert.equal(isValidMahjongState(good), true);

  const reordered = JSON.parse(JSON.stringify(good));
  reordered.settings = {
    showTenpaiHint: reordered.settings.showTenpaiHint,
    aiSpeed: reordered.settings.aiSpeed,
  };
  assert.equal(isValidMahjongSave(reordered), true, 'mirror compare must ignore object key order');

  const badDealer = JSON.parse(JSON.stringify(good));
  badDealer.slots['hometown:endless'].dealer = 9;
  assert.equal(isValidMahjongSave(badDealer), false);

  const badKey = JSON.parse(JSON.stringify(good));
  badKey.activeKey = 'hometown:south';
  assert.equal(isValidMahjongSave(badKey), false);

  const badPair = JSON.parse(JSON.stringify(good));
  badPair.slots['hometown:endless'].matchFormat = 'south';
  assert.equal(isValidMahjongSave(badPair), false);

  const forgedMirror = JSON.parse(JSON.stringify(good));
  forgedMirror.roundNo = 999;
  assert.equal(isValidMahjongSave(forgedMirror), false);

  const badVersion = JSON.parse(JSON.stringify(good));
  badVersion.v = 3;
  assert.equal(isValidMahjongSave(badVersion), false);

  assert.equal(isValidMahjongSave({ v: 1, broken: true }), false);
});

// ---------------------------------------------------------------------------
// 4. Mode modal + final ranking UI
// ---------------------------------------------------------------------------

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
        const fakeBtn = { dataset, disabled: false, closest: (sel) => (sel === 'button[data-act]' ? fakeBtn : null) };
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

test('Batch1 UI: mode capsule opens a two-block modal; Escape closes, coming-soon toasts, format switch resets', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    const start = createInitialMahjongState({ seed: 3, roundNo: 4, scores: [110, 90, 100, 100] });
    let saved = JSON.parse(JSON.stringify(start));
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

    assert.equal(saved.v, 2, 'legacy v1 save is upgraded on mount');
    assert.equal(saved.activeKey, 'hometown:endless');
    assert.equal(saved.slots['hometown:endless'].roundNo, 4);

    assert.ok(root.innerHTML.includes('data-role="mode-pill"'));
    assert.ok(root.innerHTML.includes('大众·无尽'));

    root.clickButton({ act: 'open-mode-modal' });
    assert.ok(root.innerHTML.includes('data-role="mode-modal"'));
    assert.ok(root.innerHTML.includes('data-role="mode-preset-section"'));
    assert.ok(root.innerHTML.includes('data-role="mode-format-section"'));
    for (const id of PRESET_IDS) {
      assert.ok(root.innerHTML.includes(`data-preset-id="${id}"`), `preset ${id} must be listed`);
    }
    for (const fmt of ['endless', 'east', 'south']) {
      assert.ok(root.innerHTML.includes(`data-format="${fmt}"`), `format ${fmt} must be listed`);
    }

    // All four presets are ready; every pick is a DRAFT that only re-renders.
    root.clickButton({ act: 'pick-preset', presetId: 'riichi' });
    assert.equal(toasts.some((msg) => msg.includes('即将上线')), false);
    assert.equal(saved.activeKey, 'hometown:endless', 'preset pick must not switch immediately');
    assert.ok(root.innerHTML.includes('data-role="mode-modal"'), 'preset pick must not close the modal');
    assert.ok(root.innerHTML.includes('data-role="mode-riichi-red-section"'));
    assert.ok(root.innerHTML.includes('data-act="pick-riichi-red"'));
    assert.ok(root.innerHTML.includes('data-act="apply-mode-modal"'));

    // Red-five pick is also draft-only and highlights the chosen card.
    root.clickButton({ act: 'pick-riichi-red', red: 'false' });
    assert.equal(saved.activeKey, 'hometown:endless');
    assert.ok(root.innerHTML.includes('data-role="mode-modal"'));
    assert.match(
      root.innerHTML,
      /class="[^"]*spa-mj-format-card-active"[^>]*data-red="false"/,
      'draft red-five card must be highlighted without committing',
    );

    // Only 「完成」 commits the draft (red-off uses its own independent slot).
    root.clickButton({ act: 'apply-mode-modal' });
    assert.equal(root.innerHTML.includes('data-role="mode-modal"'), false);
    assert.equal(saved.activeKey, 'riichi:nored:endless');
    assert.equal(saved.slots['riichi:nored:endless'].presetOptions.redFives, false);
    assert.ok(root.innerHTML.includes('日麻·无尽'));

    // Escape discards an unsaved draft (hometown) and keeps riichi live.
    root.clickButton({ act: 'open-mode-modal' });
    root.clickButton({ act: 'pick-preset', presetId: 'hometown' });
    assert.equal(saved.activeKey, 'riichi:nored:endless');
    globalThis.document.keydown('Escape');
    assert.equal(root.innerHTML.includes('data-role="mode-modal"'), false);
    assert.equal(saved.activeKey, 'riichi:nored:endless', 'Escape must discard the draft');

    // Backdrop tap also closes (and discards) the draft.
    root.clickButton({ act: 'open-mode-modal' });
    assert.ok(root.innerHTML.includes('data-role="mode-modal"'));
    root.clickOverlay('mode-modal');
    assert.equal(root.innerHTML.includes('data-role="mode-modal"'), false);
    assert.equal(saved.activeKey, 'riichi:nored:endless');

    // Draft format + preset commit together to the independent 大众:east slot.
    root.clickButton({ act: 'open-mode-modal' });
    root.clickButton({ act: 'pick-preset', presetId: 'hometown' });
    root.clickButton({ act: 'pick-format', format: 'east' });
    assert.equal(root.innerHTML.includes('data-role="mode-modal"'), true, 'format pick is draft-only');
    assert.equal(saved.activeKey, 'riichi:nored:endless', 'format pick must not switch immediately');
    assert.match(
      root.innerHTML,
      /class="[^"]*spa-mj-format-card-active"[^>]*data-format="east"/,
      'draft format card must be highlighted',
    );
    root.clickButton({ act: 'apply-mode-modal' });
    assert.equal(saved.v, 2);
    assert.equal(saved.activeKey, 'hometown:east');
    assert.ok(saved.slots['hometown:east']);
    assert.equal(saved.slots['hometown:east'].matchFormat, 'east');
    assert.equal(saved.slots['hometown:endless'].roundNo, 4, 'endless slot is preserved');
    assert.ok(root.innerHTML.includes('大众·东1'));

    // Switch back to endless restores the prior endless slot rather than resetting it.
    root.clickButton({ act: 'open-mode-modal' });
    root.clickButton({ act: 'pick-format', format: 'endless' });
    assert.equal(saved.activeKey, 'hometown:east');
    root.clickButton({ act: 'apply-mode-modal' });
    assert.equal(saved.activeKey, 'hometown:endless');
    assert.equal(saved.slots['hometown:endless'].roundNo, 4);
    assert.ok(root.innerHTML.includes('大众·无尽'));

    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('Batch1 UI: final East/South settlement renders the ranking board and a replay-format button', () => {
  const south4 = makeSelfDrawState({
    winnerSeat: 1,
    dealer: 0,
    matchFormat: 'south',
    matchProgress: { windRound: 1, dealerIndex: 3, honba: 0, finished: false, rankings: null },
  });
  const finished = dispatchMahjongCommand(south4, { type: 'SELF_HU', seat: 1 }).state;
  assert.equal(finished.matchProgress.finished, true);

  const bridge = {
    getState: () => finished,
    getUi: () => ({ resetArmed: false }),
    getPrefs: () => ({}),
    getPreset: () => ({ name: '大众麻将', subtitle: '136张 · 端到端', guide: null }),
  };
  const modals = createModalsRenderer(bridge);
  const html = modals.renderSettlementCard();

  assert.ok(html.includes('data-role="settlement"'));
  assert.ok(html.includes('data-role="match-final"'), 'final ranking board must render');
  assert.ok(html.includes('终局总榜'));
  assert.ok(html.includes('再来一轮半庄'));
  assert.ok(html.includes('data-act="restart-match-format"'));
  assert.ok(html.includes('data-act="open-mode-modal"'));
  assert.equal(html.includes('data-act="next-round"'), false, 'finished match must not offer next round');

  const rankedSeats = [...finished.matchProgress.rankings].map((r) => r.seat).sort();
  assert.deepEqual(rankedSeats, [0, 1, 2, 3]);
  for (const seat of [0, 1, 2, 3]) {
    assert.ok(html.includes(`data-seat="${seat}"`), `ranking row for seat ${seat}`);
  }
});

test('Batch1 UI: replay button on a finished match resets into the same format', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    const south4 = makeSelfDrawState({
      winnerSeat: 1,
      dealer: 0,
      matchFormat: 'south',
      matchProgress: { windRound: 1, dealerIndex: 3, honba: 0, finished: false, rankings: null },
    });
    const finished = dispatchMahjongCommand(south4, { type: 'SELF_HU', seat: 1 }).state;
    let saved = createMahjongSaveContainer(finished);
    const ctx = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => (saved ? JSON.parse(JSON.stringify(saved)) : null),
        setGameData: (_id, data) => { saved = JSON.parse(JSON.stringify(data)); },
      },
      toast() {},
      getPrefs: () => ({}),
    };
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];
    assert.ok(root.innerHTML.includes('data-role="match-final"'));
    assert.ok(root.innerHTML.includes('再来一轮半庄'));

    root.clickButton({ act: 'restart-match-format' });
    assert.equal(saved.activeKey, 'hometown:south');
    const replayed = saved.slots['hometown:south'];
    assert.equal(replayed.phase, 'playing');
    assert.equal(replayed.matchFormat, 'south');
    assert.equal(replayed.matchProgress.finished, false);
    assert.equal(replayed.matchProgress.dealerIndex, 0);
    assert.deepEqual(replayed.scores, [100, 100, 100, 100]);
    assert.equal(isValidMahjongState(saved), true);
    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('Batch1 mode-modal renderer exposes both blocks with the four ordered presets and three formats', () => {
  const html = renderModeModal({
    open: true,
    presetId: 'hometown',
    matchFormat: 'endless',
    presets: listPresets(),
  });
  assert.ok(html.includes('data-role="mode-preset-section"'));
  assert.ok(html.includes('data-role="mode-format-section"'));
  assert.ok(html.indexOf('data-preset-id="hometown"') < html.indexOf('data-preset-id="guobiao"'));
  assert.ok(html.indexOf('data-preset-id="guobiao"') < html.indexOf('data-preset-id="sichuan"'));
  assert.ok(html.indexOf('data-preset-id="sichuan"') < html.indexOf('data-preset-id="riichi"'));
  assert.equal(html.includes('开发中'), false);
  assert.equal(html.includes('data-ready="false"'), false);
  assert.equal(renderModeModal({ open: false }).includes('mode-modal'), false);
});

// ---------------------------------------------------------------------------
// 5. Preset interface
// ---------------------------------------------------------------------------

// Batch 2 promoted guobiao, Batch 3 promoted sichuan and Batch 4 promoted
// riichi: all four presets are ready. Historical hometown assertions stay intact.
test('Batch1 presets: four ordered entries are all ready; unknown ids stay load-safe', async () => {
  assert.deepEqual(PRESET_IDS, ['hometown', 'guobiao', 'sichuan', 'riichi']);
  const metas = listPresets();
  assert.deepEqual(metas.map((p) => p.id), PRESET_IDS);
  assert.equal(metas[0].ready, true);
  assert.equal(metas.filter((p) => p.ready).length, 4);
  assert.equal(getPresetMeta('guobiao').ready, true);

  const hometown = await loadPreset('hometown');
  for (const key of PRESET_REQUIRED_KEYS) {
    assert.ok(key in hometown, `hometown preset must expose ${key}`);
  }
  assert.equal(hometown.id, 'hometown');
  assert.equal(hometown.shortName, '大众');
  assert.equal(hometown.initialScore, 100);
  assert.equal(hometown.deck.totalTiles, 136);
  assert.equal(hometown.scoring.scoreCap, 64);
  assert.ok(hometown.guide.patterns.length >= 10);
  assert.equal(typeof hometown.scoring.scoreWin, 'function');
  assert.equal(typeof hometown.guide.describeSupersedes, 'function');

  const guobiao = await loadPreset('guobiao');
  assert.equal(guobiao.id, 'guobiao');
  assert.equal(guobiao.initialScore, 200);
  assert.equal(guobiao.deck.withFlowers, true);
  assert.equal(guobiao.guide.patterns.length, 81);

  assert.equal(getPresetMeta('sichuan').ready, true);
  const sch = await loadPreset('sichuan');
  assert.equal(sch.deck.totalTiles, 108);

  assert.equal(getPresetMeta('riichi').ready, true);
  const riichi = await loadPreset('riichi');
  assert.equal(riichi.initialScore, 25000);
  assert.equal(riichi.deck.totalTiles, 136);
  assert.equal(riichi.guide.tutorial.formulas.length, 3);
  await assert.rejects(() => loadPreset('unknown'), /未知麻将玩法/);
  const state = createInitialMahjongState({ seed: 7 });
  assert.throws(
    () => dispatchMahjongCommand(state, { type: 'SWITCH_MODE', presetId: 'unknown_preset', matchFormat: 'east' }),
    (err) => err.code === 'PRESET_NOT_READY' && /即将上线/.test(err.message),
  );
});

test('Batch1 match rankings are deterministic and zero-sum', () => {
  const rankings = computeRankings([100, 100, 120, 80]);
  assert.equal(rankings[0].seat, 2);
  assert.deepEqual(rankings.map((r) => r.rank), [1, 2, 3, 4]);
  // Equal scores break by seat so the board is deterministic.
  assert.equal(rankings[1].seat, 0);
  assert.equal(rankings[2].seat, 1);
  assert.equal(rankings[3].seat, 3);
  assert.equal(rankings.reduce((sum, r) => sum + r.score, 0), 400);
});

test('Batch1 bust: negative score triggers bust终局 in endless/east/south, renders bust rankings, and blocks next round', () => {
  assert.equal(getMatchRestartLabel('endless'), '开启新一大局');

  for (const fmt of ['endless', 'east', 'south']) {
    let prog = createMatchProgress({ matchFormat: fmt });
    prog = advanceMatchProgress(prog, {
      matchFormat: fmt,
      dealerStays: false,
      scores: [140, 120, -10, 150],
    });
    assert.equal(prog.finished, true, `${fmt} must finish on bust`);
    assert.equal(prog.finishReason, 'bust');
    assert.deepEqual(prog.bustedSeats, [2]);
    assert.equal(prog.rankings[0].seat, 3);
    assert.equal(prog.rankings[3].seat, 2);
    assert.equal(isValidMatchProgress(prog, { matchFormat: fmt }), true);
  }

  // Real engine settlement causing seat 2 to go negative in endless mode
  const bustState = makeSelfDrawState({
    winnerSeat: 0,
    dealer: 0,
    matchFormat: 'endless',
    scores: [150, 148, 2, 100],
  });
  const afterWin = dispatchMahjongCommand(bustState, { type: 'SELF_HU', seat: 0 }).state;
  assert.equal(afterWin.phase, 'round_over');
  assert.ok(afterWin.scores[2] < 0);
  assert.equal(afterWin.matchProgress.finished, true);
  assert.equal(afterWin.matchProgress.finishReason, 'bust');
  assert.deepEqual(afterWin.matchProgress.bustedSeats, [2]);
  assert.equal(isValidMahjongState(afterWin), true);
  assert.throws(
    () => dispatchMahjongCommand(afterWin, { type: 'START_NEXT_ROUND' }),
    /finished/,
  );

  const modals = createModalsRenderer({
    getState: () => afterWin,
    getUi: () => ({ resetArmed: false }),
    getPrefs: () => ({}),
    getPreset: () => ({ id: 'hometown', name: '大众麻将', subtitle: '136张', guide: null }),
  });
  const html = modals.renderSettlementCard();
  assert.ok(html.includes('击飞终局总榜'));
  assert.ok(html.includes('对家分数归负，本大局提前结束'));
  assert.ok(html.includes('开启新一大局'));
  assert.equal(html.includes('data-act="next-round"'), false);
});

test('Batch1 reveal: settlement exposes finalHands + playerWaits and highlights AI tiles blocking player waits', () => {
  // Seat 0 is tenpai waiting on 5W (id=4) and 8W (id=7): 111W 234T 567T 22B 67W
  const waiting0 = tilesFromCodes('1W 1W 1W 2T 3T 4T 5T 6T 7T 2B 2B 6W 7W');
  const hand1 = tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 9B 东 东 东 南 南');
  // Seat 2 holds 5W (id=4) which blocks seat 0's wait!
  const hand2 = tilesFromCodes('5W 4B 6B 7B 8B 9B 西 西 西 北 北 北 中');
  const hand3 = tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B 5B');
  const st = makeCustomState({
    hands: [waiting0, hand1, hand2, hand3],
    dealer: 3,
    currentTurn: 3,
  });
  st.drawnTile = tilesFromCodes('5B')[0];
  const settled = dispatchMahjongCommand(st, { type: 'SELF_HU', seat: 3 }).state;

  assert.equal(isValidMahjongState(settled), true);
  assert.equal(settled.lastSettlement.finalHands.length, 4);
  assert.deepEqual(settled.lastSettlement.playerWaits, [4, 7]); // 5W=4, 8W=7

  const modals = createModalsRenderer({
    getState: () => settled,
    getUi: () => ({ resetArmed: false }),
    getPrefs: () => ({}),
    getPreset: () => ({ id: 'hometown', name: '大众麻将', subtitle: '136张', guide: null }),
  });
  const html = modals.renderSettlementCard();
  assert.ok(html.includes('全场最终手牌揭秘'));
  assert.ok(html.includes('spa-mj-reveal-hands'));
  assert.ok(html.includes('data-reveal-seat="3"'));
  assert.ok(html.includes('data-reveal-seat="2"'));
  assert.ok(html.includes('data-reveal-seat="1"'));
  assert.ok(html.includes('spa-mj-tile-blocked'));
  assert.ok(html.includes('spa-mj-tile-blocked-badge">听</span>'));
  assert.equal(html.includes('抓着你的'), false);

  // Clicking fan pills opens fan-explain popover with description
  const playerWinBase = makeSelfDrawState({ winnerSeat: 0, dealer: 0 });
  const playerWonSample = dispatchMahjongCommand(playerWinBase, { type: 'SELF_HU', seat: 0 }).state;
  const fanBtnHtml = createModalsRenderer({
    getState: () => playerWonSample,
    getUi: () => ({ resetArmed: false, fanExplain: { id: 'qinglong', name: '清龙', pts: '16番' } }),
    getPrefs: () => ({}),
    getPreset: () => ({
      id: 'guobiao',
      name: '国标麻将',
      subtitle: '144张',
      guide: {
        patterns: [
          { id: 'qinglong', name: '清龙', base: 16, description: '同一花色 123、456、789 三副顺子', supersedes: ['lianliu'] },
          { id: 'lianliu', name: '连六', base: 1, description: '同花色六张相连顺子', supersedes: [] },
        ],
      },
    }),
  }).renderSettlementCard();
  assert.ok(fanBtnHtml.includes('data-act="inspect-fan"'));
  assert.ok(fanBtnHtml.includes('data-role="fan-explain-card"'));
  assert.ok(fanBtnHtml.includes('同一花色 123、456、789 三副顺子'));
  assert.ok(fanBtnHtml.includes('连六'));

  // When seat 0 wins, playerWaits is [] and no tile is marked blocked
  const playerWinState = makeSelfDrawState({ winnerSeat: 0, dealer: 0 });
  const playerWon = dispatchMahjongCommand(playerWinState, { type: 'SELF_HU', seat: 0 }).state;
  assert.deepEqual(playerWon.lastSettlement.playerWaits, []);
  const wonHtml = createModalsRenderer({
    getState: () => playerWon,
    getUi: () => ({ resetArmed: false }),
    getPrefs: () => ({}),
    getPreset: () => ({ id: 'hometown', name: '大众麻将', subtitle: '136张', guide: null }),
  }).renderSettlementCard();
  assert.ok(wonHtml.includes('全场最终手牌揭秘'));
  assert.equal(wonHtml.includes('spa-mj-tile-blocked'), false);
});

test('Batch1 hook: ctx.onGameEvent receives mahjong_win payload only when seat 0 wins', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  try {
    const winState = makeSelfDrawState({ winnerSeat: 0, dealer: 0 });
    let saved = createMahjongSaveContainer(winState);
    const gameEvents = [];
    const ctx = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => (saved ? JSON.parse(JSON.stringify(saved)) : null),
        setGameData: (_id, data) => { saved = JSON.parse(JSON.stringify(data)); },
      },
      toast() {},
      getPrefs: () => ({}),
      onGameEvent: (ev) => gameEvents.push(ev),
    };
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];
    root.clickButton({ act: 'self-hu' });

    assert.equal(gameEvents.length, 1);
    const ev = gameEvents[0];
    assert.equal(ev.type, 'mahjong_win');
    assert.equal(ev.presetId, 'hometown');
    assert.equal(ev.presetName, '大众麻将');
    assert.ok(ev.fanTotal > 0);
    assert.ok(ev.scoreDelta > 0);
    assert.ok(Array.isArray(ev.fans) && ev.fans.length > 0);
    assert.equal(ev.handTiles.length, 14);
    assert.deepEqual(ev.melds, []);
    assert.equal(ev.isSelfDraw, true);
    assert.equal(ev.roundNo, 1);
    assert.ok(Number.isInteger(ev.winTile));

    // Manual star favorite toggle & prompt dismissal stay available on settlement
    assert.ok(root.innerHTML.includes('data-act="toggle-fav-win"'));
    if (root.innerHTML.includes('data-act="dismiss-fav-prompt"')) {
      root.clickButton({ act: 'dismiss-fav-prompt' });
      assert.ok(!root.innerHTML.includes('data-role="bigwin-fav-prompt"'));
      assert.ok(root.innerHTML.includes('data-act="toggle-fav-win"'), 'star button stays clickable after dismissing prompt');
    }
    root.clickButton({ act: 'toggle-fav-win' });
    assert.equal(gameEvents.at(-1)?.type, 'mahjong_favorite');
    assert.equal(gameEvents.at(-1)?.action, 'add');
    root.clickButton({ act: 'toggle-fav-win' });
    assert.equal(gameEvents.at(-1)?.action, 'remove');

    inst.unmount();

    // AI win must NOT emit mahjong_win for player
    let saved2 = createMahjongSaveContainer(makeSelfDrawState({ winnerSeat: 1, dealer: 0 }));
    // Drive seat 1 AI turn
    const aiEvents = [];
    const ctx2 = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => (saved2 ? JSON.parse(JSON.stringify(saved2)) : null),
        setGameData: (_id, data) => { saved2 = JSON.parse(JSON.stringify(data)); },
      },
      toast() {},
      getPrefs: () => ({}),
      onGameEvent: (ev2) => aiEvents.push(ev2),
    };
    const inst2 = mahjongGame.mount(ctx2);
    clock.advance(1000);
    assert.equal(saved2.slots[saved2.activeKey].phase, 'round_over');
    assert.equal(aiEvents.length, 0);
    inst2.unmount();
  } finally {
    env.restore();
  }
});