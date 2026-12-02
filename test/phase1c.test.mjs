import test from 'node:test';
import assert from 'node:assert/strict';

import { TILE_KINDS, tilesFromCodes, sortTiles } from '../games/mahjong/tiles.js';
import {
  assertTileConservation,
  dispatchMahjongCommand,
  isValidMahjongState,
} from '../games/mahjong/engine.js';
import { mahjongGame } from '../games/mahjong/index.js';
import { createScheduler } from '../shell/scheduler.js';
import {
  STORAGE_KEY,
  BACKUP_STORAGE_KEY,
  createMemoryStorage,
  createStorageManager,
} from '../shell/storage.js';
import { createSoundEngine } from '../shell/sound.js';
import { mount as mountApp } from '../shell/app.js';

function createFakeClock(initialNow = 10_000) {
  let now = initialNow;
  let nextHandle = 1;
  const timers = new Map();

  return {
    now: () => now,
    setTimeoutFn(fn, delay) {
      const id = nextHandle++;
      timers.set(id, { id, at: now + Math.max(0, delay), fn });
      return id;
    },
    clearTimeoutFn(id) {
      timers.delete(id);
    },
    advance(ms) {
      const target = now + ms;
      while (true) {
        let next = null;
        for (const t of timers.values()) {
          if (t.at <= target && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) {
            next = t;
          }
        }
        if (!next) break;
        timers.delete(next.id);
        now = next.at;
        next.fn();
      }
      now = target;
    },
    pendingHandles: () => timers.size,
  };
}

function makeCustomValidState({
  hands,
  melds = [[], [], [], []],
  dealer = 0,
  currentTurn = 0,
  roundNo = 1,
  scores = [100, 100, 100, 100],
  wallTail = null,
  aiSpeed = 'fast',
  stats = { played: 0, playerWins: 0, selfDraws: 0, multiWins: 0, draws: 0 },
}) {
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
  const sortedHands = hands.map(sortTiles);
  const state = {
    v: 1,
    seed: 2026 + roundNo,
    roundNo,
    dealer,
    scores: scores.slice(),
    stats: { ...stats },
    settings: { aiSpeed, showTenpaiHint: true },
    phase: 'playing',
    wall,
    hands: sortedHands,
    melds,
    discards,
    discardSeq: discards.length,
    currentTurn,
    drawnTile: sortedHands[currentTurn][sortedHands[currentTurn].length - 1],
    turnFlags: { afterGang: false, lastDrawWasWallEmpty: wall.length === 0 },
    pendingReaction: null,
    lastSettlement: null,
  };
  assertTileConservation(state);
  assert.equal(isValidMahjongState(state), true);
  return state;
}

/**
 * Full-lifecycle fake DOM harness for real shell/app.js + mahjongGame integration tests.
 * Supports delegated clicks on backdropEl, real `change` events on drawerEl,
 * `visibilitychange` on document, `storage` on window, and SillyTavern eventSource hooks.
 */
function createShellHarness({ clock = createFakeClock(), backend = createMemoryStorage() } = {}) {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;

  function makeEl(tag, selector = '') {
    const listeners = new Map();
    const classes = new Set();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      hidden: false,
      disabled: false,
      checked: false,
      value: '',
      textContent: '',
      dataset: {},
      style: {},
      parentNode: null,
      children,
      _html: '',
      _selector: selector,
      _bySelector: new Map(),
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      set innerHTML(v) {
        this._html = String(v);
        if (this._html === '') {
          for (const ch of [...children]) ch.remove();
        }
      },
      get innerHTML() {
        return this._html;
      },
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
      querySelector(sel) {
        if (!el._bySelector.has(sel)) {
          const child = makeEl('div', sel);
          if (
            sel === '.spa-backdrop' ||
            sel === '.spa-conflict-banner' ||
            sel === '.spa-pause-banner' ||
            sel === '.spa-drawer' ||
            sel === '[data-shell-act="back"]'
          ) {
            child.hidden = true;
          }
          el._bySelector.set(sel, child);
        }
        return el._bySelector.get(sel);
      },
      getBoundingClientRect: () => ({ left: 10, top: 10, width: 48, height: 48 }),
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatch(type, eventObj) {
        for (const fn of [...(listeners.get(type) || [])]) {
          fn(eventObj);
        }
      },
      clickButton(dataset, { disabled = false } = {}) {
        const fakeBtn = {
          dataset,
          disabled,
          closest: (sel) => (sel === 'button[data-act]' ? fakeBtn : null),
        };
        el.dispatch('click', { target: fakeBtn });
      },
    };
    return el;
  }

  const body = makeEl('body');
  const stSettingsHost = makeEl('div');
  stSettingsHost.id = 'extensions_settings2';

  const stHandlers = new Map();
  const fakeEventSource = {
    on(ev, fn) {
      if (!stHandlers.has(ev)) stHandlers.set(ev, new Set());
      stHandlers.get(ev).add(fn);
    },
    off(ev, fn) {
      stHandlers.get(ev)?.delete(fn);
    },
    emit(ev) {
      for (const fn of [...(stHandlers.get(ev) || [])]) fn();
    },
    count() {
      let total = 0;
      for (const s of stHandlers.values()) total += s.size;
      return total;
    },
  };

  const docListeners = new Map();
  const winListeners = new Map();

  const docObj = {
    hidden: false,
    _focused: true,
    hasFocus() {
      return docObj._focused;
    },
    body,
    activeElement: { blur() {} },
    createElement: (tag) => makeEl(tag),
    getElementById(id) {
      if (id === 'extensions_settings2') return stSettingsHost;
      if (id === 'spa-root') return body.children.find((c) => c.id === 'spa-root') || null;
      if (id === 'spa-st-settings-block') return stSettingsHost.children.find((c) => c.id === 'spa-st-settings-block') || null;
      return null;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatch(type, ev = {}) {
      for (const fn of [...(docListeners.get(type) || [])]) fn(ev);
    },
  };

  const winObj = {
    innerWidth: 360,
    innerHeight: 740,
    SillyTavern: {
      getContext: () => ({
        eventSource: fakeEventSource,
        eventTypes: {
          GENERATION_STARTED: 'GENERATION_STARTED',
          GENERATION_ENDED: 'GENERATION_ENDED',
          GENERATION_STOPPED: 'GENERATION_STOPPED',
          MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
          CHAT_CHANGED: 'CHAT_CHANGED',
        },
      }),
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatch(type, ev = {}) {
      for (const fn of [...(winListeners.get(type) || [])]) fn(ev);
    },
  };

  globalThis.document = docObj;
  globalThis.window = winObj;

  const catalog = [
    {
      id: mahjongGame.id,
      name: mahjongGame.name,
      icon: mahjongGame.icon,
      subtitle: mahjongGame.subtitle,
      status: 'ready',
      phase: 'Phase 1c',
      module: mahjongGame,
    },
  ];

  let activeScheduler = null;
  const cleanup = mountApp({
    createScheduler: () => {
      activeScheduler = createScheduler({
        now: clock.now,
        setTimeoutFn: clock.setTimeoutFn,
        clearTimeoutFn: clock.clearTimeoutFn,
      });
      return activeScheduler;
    },
    createStorageManager: (opts) => createStorageManager({ ...opts, now: clock.now }),
    createSoundEngine,
    GAME_CATALOG: catalog,
    getGameEntry: (id) => catalog.find((g) => g.id === id) || null,
    localVersion: '0.1.0',
    storageBackend: backend,
    fetchImpl: async () => ({
      ok: false,
      status: 404,
      async json() { return null; },
      async text() { return ''; },
    }),
  });

  const rootEl = docObj.getElementById('spa-root');
  const backdropEl = rootEl.querySelector('.spa-backdrop');
  const bodyEl = rootEl.querySelector('.spa-body');
  const drawerEl = rootEl.querySelector('.spa-drawer');

  function clickShellAct(act, extraDataset = {}) {
    const fakeBtn = {
      dataset: { shellAct: act, ...extraDataset },
      closest: (sel) => (sel === '[data-shell-act]' ? fakeBtn : null),
    };
    backdropEl.dispatch('click', { target: fakeBtn });
  }

  function clickLobbyLaunch(gameId) {
    const fakeBtn = {
      dataset: { launchGame: gameId },
      closest: (sel) => (sel === '[data-launch-game]' ? fakeBtn : null),
    };
    backdropEl.dispatch('click', { target: fakeBtn });
  }

  function triggerDrawerPrefChange(prefKey, checked) {
    const fakeInput = {
      dataset: { pref: prefKey },
      checked: Boolean(checked),
      closest: (sel) => (sel === 'input[data-pref]' ? fakeInput : null),
    };
    drawerEl.dispatch('change', { target: fakeInput });
  }

  function getMahjongRoot() {
    return bodyEl.children[0] || null;
  }

  function restore() {
    try {
      cleanup();
    } finally {
      globalThis.window = origWindow;
      globalThis.document = origDocument;
    }
  }

  return {
    clock,
    backend,
    cleanup,
    scheduler: () => activeScheduler,
    stEvents: fakeEventSource,
    doc: docObj,
    win: winObj,
    rootEl,
    backdropEl,
    bodyEl,
    drawerEl,
    clickShellAct,
    clickLobbyLaunch,
    triggerDrawerPrefChange,
    getMahjongRoot,
    restore,
    assertCleanTeardown() {
      cleanup();
      assert.equal(body.children.length, 0);
      assert.equal(stSettingsHost.children.length, 0);
      assert.equal(fakeEventSource.count(), 0);
      for (const set of docListeners.values()) assert.equal(set.size, 0);
      for (const set of winListeners.values()) assert.equal(set.size, 0);
      assert.equal(activeScheduler.pendingCount(), 0);
      assert.equal(clock.pendingHandles(), 0);
    },
  };
}

function makePlayerReactionState() {
  // Seat 3 discards 4W -> Seat 0 (next seat) holds 2W 3W 5W 6W (3 chi combos, only seat 0 responds)
  const preDiscard = makeCustomValidState({
    dealer: 3,
    currentTurn: 3,
    hands: [
      tilesFromCodes('2W 3W 5W 6W 1T 2T 3T 7T 8T 9T 东 东 南'),
      tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 西 西 北 北'),
      tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 中 中 发 发'),
      tilesFromCodes('4W 1W 1W 7W 8W 9W 1B 2B 3B 7B 8B 9B 白 白'),
    ],
  });
  const rxState = dispatchMahjongCommand(preDiscard, {
    type: 'DISCARD',
    seat: 3,
    tile: tilesFromCodes('4W')[0],
  }).state;
  assert.equal(rxState.phase, 'awaiting_reaction');
  assert.equal(rxState.pendingReaction.remainingMs, 8000);
  return rxState;
}

test('Phase 1c E2E: Lobby -> Mahjong unlimited reaction, silent background suspend, and uninterrupted CHAT_CHANGED/ST generation', () => {
  const clock = createFakeClock(20_000);
  const backend = createMemoryStorage();
  const rxState = makePlayerReactionState();
  // Seed backend with valid saved state before mounting Shell
  backend.setItem(
    STORAGE_KEY,
    JSON.stringify({
      version: 1,
      updatedAt: 1000,
      writerTabId: 'seed_tab',
      prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: null, leftHanded: false },
      games: { mahjong: rxState },
    }),
  );

  const h = createShellHarness({ clock, backend });
  try {
    h.cleanup.__test.openArcade();
    assert.ok(h.bodyEl.innerHTML.includes('data-launch-game="mahjong"'));
    assert.ok(h.bodyEl.innerHTML.includes('继续游玩'));

    // Launch Mahjong through real delegated lobby card click
    h.clickLobbyLaunch('mahjong');
    assert.equal(h.cleanup.__test.getActiveGameId(), 'mahjong');
    assert.ok(h.getMahjongRoot().innerHTML.includes('data-role="reaction-bar"'));

    // ST generation must NOT interrupt or show any pause banner
    h.stEvents.emit('GENERATION_STARTED');
    assert.equal(h.cleanup.__test.isPaused(), false);
    assert.equal(h.rootEl.innerHTML.includes('spa-pause-banner'), false);
    assert.deepEqual(h.cleanup.__test.getExternalLocks(), []);

    // Even after 60s, player reaction window must NEVER auto-pass
    clock.advance(60_000);
    assert.equal(h.cleanup.__test.getGameData('mahjong').phase, 'awaiting_reaction');

    // 1. Real browser background switch fires visibilitychange(hidden) + blur + pagehide together.
    //    Must suspend scheduler & flush state to backend, and auto-resume upon return without banner.
    h.doc.hidden = true;
    h.doc._focused = false;
    h.doc.dispatch('visibilitychange');
    h.win.dispatch('blur');
    h.win.dispatch('pagehide');
    assert.equal(h.cleanup.__test.isPaused(), true);
    assert.equal(h.cleanup.__test.isSchedulerPaused(), true);
    const persisted = JSON.parse(backend.getItem(STORAGE_KEY));
    assert.equal(persisted.games.mahjong.phase, 'awaiting_reaction');

    // Return to foreground (pageshow + visibilitychange(visible) + focus) -> must AUTO-RESUME cleanly
    h.win.dispatch('pageshow');
    h.doc.hidden = false;
    h.doc._focused = true;
    h.doc.dispatch('visibilitychange');
    h.win.dispatch('focus');
    assert.equal(h.cleanup.__test.isPaused(), false, 'Returning from hidden+blur+pagehide must auto-resume');
    assert.equal(h.rootEl.innerHTML.includes('spa-pause-banner'), false);

    // Player manually clicks Pass -> advances to seat 0 draw
    const mjRoot = h.getMahjongRoot();
    mjRoot.clickButton({ act: 'rx-pass' });
    const afterPass = h.cleanup.__test.getGameData('mahjong');
    assert.equal(afterPass.phase, 'playing');
    assert.equal(afterPass.currentTurn, 0);
    assert.equal(afterPass.hands[0].length, 14);
    assertTileConservation(afterPass);

    // 2. AI turn continues uninterrupted across CHAT_CHANGED, silently suspends on closeArcade, and auto-resumes on openArcade
    const southIdx = afterPass.hands[0].indexOf(tilesFromCodes('南')[0]);
    assert.ok(southIdx >= 0);
    mjRoot.clickButton({ act: 'tile-tap', tileIdx: String(southIdx) });
    mjRoot.clickButton({ act: 'tile-tap', tileIdx: String(southIdx) });
    const aiTurnState = h.cleanup.__test.getGameData('mahjong');
    assert.equal(aiTurnState.phase, 'playing');
    assert.equal(aiTurnState.currentTurn, 1);

    // Advance 120ms (of 200ms AI delay); CHAT_CHANGED must NOT pause or show banner
    clock.advance(120);
    h.stEvents.emit('CHAT_CHANGED');
    assert.equal(h.cleanup.__test.isPaused(), false);
    assert.equal(h.rootEl.innerHTML.includes('spa-pause-banner'), false);

    // Closing modal suspends remaining 80ms AI turn cleanly; reopening resumes without a "继续" button
    h.cleanup.__test.closeArcade();
    assert.equal(h.cleanup.__test.isSchedulerPaused(), true);
    clock.advance(5000);
    assert.equal(h.cleanup.__test.getGameData('mahjong').currentTurn, 1);

    h.cleanup.__test.openArcade();
    assert.equal(h.cleanup.__test.isSchedulerPaused(), false);
    assert.equal(h.rootEl.innerHTML.includes('spa-pause-banner'), false);
    clock.advance(79);
    assert.equal(h.cleanup.__test.getGameData('mahjong').currentTurn, 1);
    clock.advance(1);
    const afterAi = h.cleanup.__test.getGameData('mahjong');
    assert.ok(afterAi.discards.length > aiTurnState.discards.length, 'AI completed turn right after remaining 80ms');
    assertTileConservation(afterAi);

    h.assertCleanTeardown();
  } finally {
    h.restore();
  }
});

test('Phase 1c E2E: Export/Import JSON preserves awaiting_reaction, rejects corrupted saves with rollback, and recovers from bad local save', () => {
  const clock = createFakeClock(30_000);
  const backend = createMemoryStorage();
  const rxState = makePlayerReactionState();
  backend.setItem(
    STORAGE_KEY,
    JSON.stringify({
      version: 1,
      updatedAt: 1000,
      writerTabId: 'seed_tab',
      prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: false },
      games: { mahjong: rxState },
    }),
  );

  const h = createShellHarness({ clock, backend });
  try {
    h.cleanup.__test.openArcade();
    h.clickLobbyLaunch('mahjong');

    // Advance 3200ms -> reaction window stays open, exportSaveText captures full awaiting_reaction state
    clock.advance(3200);
    const exportedText = h.cleanup.__test.exportSaveText();
    const exportedObj = JSON.parse(exportedText);
    assert.equal(exportedObj.games.mahjong.phase, 'awaiting_reaction');

    // Player clicks Pass so live state diverges from export snapshot
    h.getMahjongRoot().clickButton({ act: 'rx-pass' });
    const diverged = h.cleanup.__test.getGameData('mahjong');
    assert.equal(diverged.phase, 'playing');
    assert.equal(diverged.currentTurn, 0);

    // Flush diverged state first so we can assert exact byte-for-byte preservation on failed imports
    h.cleanup.__test.exportSaveText();
    const rawBeforeFailedImports = backend.getItem(STORAGE_KEY);

    // 1. Malformed JSON import must fail AND roll back without harming diverged playing state
    assert.throws(() => h.cleanup.__test.applyImportSaveText('{not-json'), /合法的 JSON/);
    assert.equal(h.cleanup.__test.getActiveGameId(), 'mahjong');
    assert.equal(h.cleanup.__test.getGameData('mahjong').phase, 'playing');
    assert.equal(JSON.parse(backend.getItem(STORAGE_KEY)).games.mahjong.phase, 'playing');
    assert.equal(
      JSON.stringify(JSON.parse(backend.getItem(STORAGE_KEY)).games),
      JSON.stringify(JSON.parse(rawBeforeFailedImports).games),
    );

    // 2. Unsupported version import must fail AND preserve current state
    assert.throws(() => h.cleanup.__test.applyImportSaveText(JSON.stringify({ version: 99, games: {} })), /不支持的存档版本/);
    assert.equal(h.cleanup.__test.getGameData('mahjong').phase, 'playing');
    assert.equal(
      JSON.stringify(JSON.parse(backend.getItem(STORAGE_KEY)).games),
      JSON.stringify(JSON.parse(rawBeforeFailedImports).games),
    );

    // 3. Valid outer JSON with tampered games.mahjong (non-zero-sum scores / forged options) must be rejected cleanly!
    const tampered = JSON.parse(exportedText);
    tampered.games.mahjong.scores = [999, 100, 100, 100];
    assert.throws(() => h.cleanup.__test.applyImportSaveText(JSON.stringify(tampered)), /校验未通过/);
    assert.equal(h.cleanup.__test.getActiveGameId(), 'mahjong');
    assert.equal(h.cleanup.__test.getGameData('mahjong').phase, 'playing');
    assert.deepEqual(h.cleanup.__test.getGameData('mahjong').scores, [100, 100, 100, 100]);
    assert.equal(
      JSON.stringify(JSON.parse(backend.getItem(STORAGE_KEY)).games),
      JSON.stringify(JSON.parse(rawBeforeFailedImports).games),
    );

    // 4. Valid exported JSON restores exact awaiting_reaction state and never auto-times out
    h.cleanup.__test.applyImportSaveText(exportedText);
    const restored = h.cleanup.__test.getGameData('mahjong');
    assert.equal(restored.phase, 'awaiting_reaction');
    clock.advance(20_000);
    assert.equal(h.cleanup.__test.getGameData('mahjong').phase, 'awaiting_reaction');
    h.getMahjongRoot().clickButton({ act: 'rx-pass' });
    assert.equal(h.cleanup.__test.getGameData('mahjong').phase, 'playing');

    h.assertCleanTeardown();
  } finally {
    h.restore();
  }

  // 5. Cold start with corrupted games.mahjong already sitting in localStorage -> backs up & recovers safely
  const badBackend = createMemoryStorage();
  badBackend.setItem(
    STORAGE_KEY,
    JSON.stringify({
      version: 1,
      updatedAt: 5000,
      writerTabId: 'external',
      prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: false },
      games: { mahjong: { v: 1, broken: true } },
    }),
  );
  const h2 = createShellHarness({ clock: createFakeClock(50_000), backend: badBackend });
  try {
    h2.cleanup.__test.openArcade();
    h2.clickLobbyLaunch('mahjong');
    const recovered = h2.cleanup.__test.getGameData('mahjong');
    assert.equal(isValidMahjongState(recovered), true);
    assert.ok(badBackend.getItem(BACKUP_STORAGE_KEY), 'Corrupted mahjong save must be backed up before reset');
    assert.ok(badBackend.getItem(BACKUP_STORAGE_KEY).includes('mahjong:invalid_save'));
    h2.assertCleanTeardown();
  } finally {
    h2.restore();
  }
});

test('Phase 1c E2E: Cross-tab storage conflict locks writes, pauses game, distinguishes older/newer, validates incoming, and handles quota failure', () => {
  const clock = createFakeClock(60_000);
  const mem = createMemoryStorage();
  let failWrites = false;
  const backend = {
    getItem: (k) => mem.getItem(k),
    setItem: (k, v) => {
      if (failWrites) throw new Error('QuotaExceededError');
      mem.setItem(k, v);
    },
    removeItem: (k) => mem.removeItem(k),
  };
  const h = createShellHarness({ clock, backend });

  try {
    h.cleanup.__test.openArcade();
    h.clickLobbyLaunch('mahjong');
    assert.equal(h.cleanup.__test.getActiveGameId(), 'mahjong');
    assert.equal(h.cleanup.__test.getConflictBannerHidden(), true);

    // Simulate Tab B writing Round 3 with different scores directly to shared backend
    const remoteState = makeCustomValidState({
      roundNo: 3,
      dealer: 2,
      currentTurn: 2,
      scores: [128, 92, 90, 90],
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B'),
        tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
        tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 9B 东 东 东 南 南 白'),
        tilesFromCodes('4B 6B 7B 8B 9B 西 西 西 北 北 北 中 中'),
      ],
    });
    const remoteRoot = {
      version: 1,
      updatedAt: clock.now() + 20_000,
      writerTabId: 'tab_remote_B',
      prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: true, mahjongLandscape: true },
      games: { mahjong: remoteState },
    };
    const remoteJson = JSON.stringify(remoteRoot);
    mem.setItem(STORAGE_KEY, remoteJson);

    // Fire real window `storage` event -> must lock writes AND pause runtime immediately (P1 #2 regression)
    h.win.dispatch('storage', { key: STORAGE_KEY, newValue: remoteJson });
    assert.equal(h.cleanup.__test.getConflictBannerHidden(), false, 'Conflict banner must appear');
    assert.ok(h.cleanup.__test.getConflictBannerHtml().includes('读取较新存档'));
    assert.equal(h.cleanup.__test.isPaused(), true, 'Game must pause during unresolved conflict');
    assert.equal(h.cleanup.__test.isConflictLocked(), true, 'Storage writes must be locked during conflict');

    // Attempt local mutations / debounce ticks / pref toggles while conflict is pending -> MUST NOT clobber backend!
    h.clickShellAct('mute');
    h.getMahjongRoot().clickButton({ act: 'cycle-speed' });
    clock.advance(5000);
    assert.equal(mem.getItem(STORAGE_KEY), remoteJson, 'Local activity during conflict must NEVER overwrite newer remote save');

    // Click real "读取较新存档" button -> accepts incoming, unlocks, resumes, AND flushes immediately to backend
    h.clickShellAct('conflict-incoming');
    assert.equal(h.cleanup.__test.getConflictBannerHidden(), true);
    assert.equal(h.cleanup.__test.isConflictLocked(), false);
    assert.equal(h.cleanup.__test.isPaused(), false);

    const synced = h.cleanup.__test.getGameData('mahjong');
    assert.equal(synced.roundNo, 3);
    assert.deepEqual(synced.scores, [128, 92, 90, 90]);
    // A live switch (landscape) syncs from the newer tab, but the retired
    // leftHanded flag is neutralised so it can never reverse 碰/过 again.
    assert.equal(h.cleanup.__test.getPrefs().mahjongLandscape, true, 'Existing preference syncs from the newer save');
    assert.equal(h.cleanup.__test.getPrefs().leftHanded, false, 'Retired leftHanded cannot be re-enabled by a cross-tab sync');
    assert.equal(h.getMahjongRoot().classList.contains('spa-mj-left-handed'), false, '.spa-mj-left-handed must stay off after sync');
    assert.equal(h.getMahjongRoot().classList.contains('spa-mj-landscape'), true, 'Synced landscape pref still applies');
    assert.ok(h.getMahjongRoot().innerHTML.includes('第3局'));

    // Backend immediately holds Round 3 without waiting for 800ms debounce
    const storedAfterAccept = JSON.parse(mem.getItem(STORAGE_KEY));
    assert.equal(storedAfterAccept.games.mahjong.roundNo, 3);
    assert.deepEqual(storedAfterAccept.games.mahjong.scores, [128, 92, 90, 90]);
    assert.equal(storedAfterAccept.prefs.mahjongLandscape, true);
    assert.equal(storedAfterAccept.prefs.leftHanded, false, 'Persisted sync also writes leftHanded back as false');

    // Corrupted remote games.mahjong incoming must be rejected on acceptIncoming without losing current Round 3
    const badRemoteRoot = {
      version: 1,
      updatedAt: storedAfterAccept.updatedAt + 10_000,
      writerTabId: 'tab_bad_remote',
      prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: false },
      games: { mahjong: { v: 1, corrupted: true } },
    };
    const badRemoteJson = JSON.stringify(badRemoteRoot);
    mem.setItem(STORAGE_KEY, badRemoteJson);
    h.win.dispatch('storage', { key: STORAGE_KEY, newValue: badRemoteJson });
    assert.equal(h.cleanup.__test.getConflictBannerHidden(), false);
    assert.throws(() => h.cleanup.__test.acceptConflictIncoming(), /校验未通过/);
    assert.equal(h.cleanup.__test.getConflictBannerHidden(), false, 'Conflict stays pending when incoming validation fails');
    assert.equal(h.cleanup.__test.getGameData('mahjong').roundNo, 3);

    // Quota failure on keepCurrent MUST keep conflict banner & lock intact; succeeds once quota recovers
    failWrites = true;
    h.clickShellAct('conflict-current');
    assert.equal(h.cleanup.__test.getConflictBannerHidden(), false, 'Conflict banner stays visible when keepCurrent fails');
    assert.equal(h.cleanup.__test.isConflictLocked(), true);

    failWrites = false;
    h.clickShellAct('conflict-current');
    assert.equal(h.cleanup.__test.getConflictBannerHidden(), true);
    assert.equal(h.cleanup.__test.isConflictLocked(), false);
    assert.equal(h.cleanup.__test.isPaused(), false);
    const storedAfterKeep = JSON.parse(mem.getItem(STORAGE_KEY));
    assert.equal(storedAfterKeep.games.mahjong.roundNo, 3);
    assert.ok(storedAfterKeep.updatedAt > badRemoteRoot.updatedAt);

    // Stale remote write while local has unsaved dirty edit -> banner distinguishes OLDER remote and recommends keeping current
    h.clickShellAct('mute'); // marks local dirty without immediate flush (800ms debounce)
    const olderRemoteRoot = {
      version: 1,
      updatedAt: storedAfterKeep.updatedAt - 5000,
      writerTabId: 'tab_stale',
      prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: false },
      games: { mahjong: remoteState },
    };
    h.win.dispatch('storage', { key: STORAGE_KEY, newValue: JSON.stringify(olderRemoteRoot) });
    assert.equal(h.cleanup.__test.getConflictBannerHidden(), false);
    assert.ok(h.cleanup.__test.getConflictBannerHtml().includes('较旧存档'));
    assert.ok(h.cleanup.__test.getConflictBannerHtml().includes('保留当前（推荐）'));
    h.clickShellAct('conflict-current');
    assert.equal(h.cleanup.__test.getConflictBannerHidden(), true);

    h.assertCleanTeardown();
  } finally {
    failWrites = false;
    h.restore();
  }
});

test('Phase 1c E2E: Drawer omits leftHanded, a stale leftHanded save is reset on launch, and a real DOM change on fabVisible updates live prefs without resetting the Mahjong reaction timer', () => {
  const clock = createFakeClock(80_000);
  const backend = createMemoryStorage();
  const rxState = makePlayerReactionState();
  // Reproduces the v0.7.10 user report: an old save still carries the retired
  // leftHanded:true flag that used to keep the Mahjong 碰/过 bar reversed.
  backend.setItem(
    STORAGE_KEY,
    JSON.stringify({
      version: 1,
      updatedAt: 1000,
      writerTabId: 'seed_tab',
      prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: true },
      games: { mahjong: rxState },
    }),
  );

  const h = createShellHarness({ clock, backend });
  try {
    h.cleanup.__test.openArcade();
    h.clickLobbyLaunch('mahjong');
    assert.equal(h.cleanup.__test.getPrefs().leftHanded, false, 'Stale leftHanded:true is reset before the game mounts');
    assert.equal(h.getMahjongRoot().classList.contains('spa-mj-left-handed'), false, 'A stale leftHanded save must not reverse the 碰/过 bar');

    // Advance 3000ms into reaction window, then toggle a drawer switch via a real change event.
    clock.advance(3000);
    h.clickShellAct('data');
    assert.equal(h.drawerEl.hidden, false);
    assert.equal(h.drawerEl.innerHTML.includes('data-pref="leftHanded"'), false, 'Left-handed layout toggle must be gone from the settings drawer');
    assert.equal(h.drawerEl.innerHTML.includes('左手习惯布局'), false);
    assert.ok(h.drawerEl.innerHTML.includes('data-pref="autoCheckUpdate"'), 'Auto update switch replaces the old left-handed row');
    assert.ok(h.drawerEl.innerHTML.includes('data-pref="fabVisible"'));

    h.triggerDrawerPrefChange('fabVisible', false);
    assert.equal(h.cleanup.__test.getPrefs().fabVisible, false);
    assert.equal(h.getMahjongRoot().classList.contains('spa-mj-left-handed'), false, 'Left-handed layout stays off after unrelated pref changes');
    clock.advance(1000);
    assert.equal(JSON.parse(backend.getItem(STORAGE_KEY)).prefs.leftHanded, false, 'The next real save write also persists leftHanded as false');

    // Toggle back on via real change event
    h.triggerDrawerPrefChange('fabVisible', true);
    assert.equal(h.cleanup.__test.getPrefs().fabVisible, true);
    assert.equal(h.cleanup.__test.getPrefs().leftHanded, false, 'Retired leftHanded is forced off and stays off after unrelated pref changes');

    // Reaction window stays open without timeout; player clicking Pass resolves cleanly
    clock.advance(12000);
    assert.equal(h.cleanup.__test.getGameData('mahjong').phase, 'awaiting_reaction');
    h.getMahjongRoot().clickButton({ act: 'rx-pass' });
    assert.equal(h.cleanup.__test.getGameData('mahjong').phase, 'playing');

    h.assertCleanTeardown();
  } finally {
    h.restore();
  }
});

test('Phase 1c UI: Settlement ledger shows itemized transfers, dealer +1 / 64 cap formulas, multi-win, draw, and round/cumulative stats', () => {
  // 1. Idle player self-draw (dealer=1, winner=0): 2 idle payers pay base, dealer pays base+1
  {
    const clock = createFakeClock(90_000);
    const backend = createMemoryStorage();
    const idleSelfWin = makeCustomValidState({
      dealer: 1,
      currentTurn: 0,
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5T 5T'), // pure straight(4) + missing 1 suit(1) = 5; x4 = 20 (idle 20, dealer 21)
        tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
        tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 东 东 南 南'),
        tilesFromCodes('4B 6B 7B 8B 9B 西 西 西 北 北 北 中 中'),
      ],
    });
    const settled = dispatchMahjongCommand(idleSelfWin, { type: 'SELF_HU', seat: 0 }).state;
    backend.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        updatedAt: 1000,
        writerTabId: 'seed',
        prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: false },
        games: { mahjong: settled },
      }),
    );

    const h = createShellHarness({ clock, backend });
    try {
      h.cleanup.__test.openArcade();
      h.clickLobbyLaunch('mahjong');
      const html = h.getMahjongRoot().innerHTML;
      assert.ok(html.includes('data-role="settlement-transfers"'));
      assert.ok(html.includes('转账流水（3 笔）'));
      assert.ok(html.includes('含庄+1'));
      assert.ok(html.includes('闲20分×2 + 庄21分(含庄+1)'));
      assert.ok(html.includes('原庄：右家 → 下局庄：对家（轮庄）'));
      assert.ok(html.includes('data-role="settlement-stats"'));
      assert.ok(html.includes('已打 1局 · 你胜 1 · 自摸 1 · 多响 0 · 流局 0'));
      h.assertCleanTeardown();
    } finally {
      h.restore();
    }
  }

  // 2. Score cap (64) on high-fan dealer self-draw (Thirteen Orphans: 16 + missing 0 -> 16 * 4 + 1 = 65 -> capped at 64!)
  {
    const clock = createFakeClock(95_000);
    const backend = createMemoryStorage();
    const orphanWin = makeCustomValidState({
      dealer: 0,
      currentTurn: 0,
      hands: [
        tilesFromCodes('1W 9W 1T 9T 1B 9B 东 南 西 北 中 发 白 白'),
        tilesFromCodes('2W 3W 4W 5W 6W 7W 8W 2T 3T 4T 5T 6T 7T'),
        tilesFromCodes('2W 3W 4W 5W 6W 7W 8W 2B 3B 4B 5B 6B 7B'),
        tilesFromCodes('2T 3T 4T 5T 6T 7T 8T 2B 3B 4B 5B 6B 8B'),
      ],
    });
    const settledCap = dispatchMahjongCommand(orphanWin, { type: 'SELF_HU', seat: 0 }).state;
    backend.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        updatedAt: 1000,
        writerTabId: 'seed',
        prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: false },
        games: { mahjong: settledCap },
      }),
    );

    const h = createShellHarness({ clock, backend });
    try {
      h.cleanup.__test.openArcade();
      h.clickLobbyLaunch('mahjong');
      const html = h.getMahjongRoot().innerHTML;
      assert.ok(html.includes('封顶64'), '64-point cap badge and formula must appear');
      assert.ok(html.includes('原庄：你 → 下局庄：你（连庄）'));
      assert.ok(html.includes('+192分'));
      h.assertCleanTeardown();
    } finally {
      h.restore();
    }
  }

  // 3. Multi-win (一炮多响) renders 2 winners, 2 transfer rows, and multiWins stat
  {
    const clock = createFakeClock(100_000);
    const backend = createMemoryStorage();
    const multiBase = makeCustomValidState({
      dealer: 0,
      currentTurn: 0,
      hands: [
        tilesFromCodes('1W 1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B'),
        tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 2B 3B 4B 5B'),
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 6B 7B 8B 5B'),
        tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 9B 东 东 南 南 西'),
      ],
    });
    let rx = dispatchMahjongCommand(multiBase, { type: 'DISCARD', seat: 0, tile: tilesFromCodes('5B')[0] }).state;
    rx = dispatchMahjongCommand(rx, { type: 'REACT', seat: 1, action: 'hu' }).state;
    const settledMulti = dispatchMahjongCommand(rx, { type: 'REACT', seat: 2, action: 'hu' }).state;
    backend.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        updatedAt: 1000,
        writerTabId: 'seed',
        prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: false },
        games: { mahjong: settledMulti },
      }),
    );

    const h = createShellHarness({ clock, backend });
    try {
      h.cleanup.__test.openArcade();
      h.clickLobbyLaunch('mahjong');
      const html = h.getMahjongRoot().innerHTML;
      assert.ok(html.includes('一炮多响'));
      assert.ok(html.includes('转账流水（2 笔）'));
      assert.equal((html.match(/class="spa-mj-transfer-row"/g) || []).length, 2);
      assert.ok(html.includes('多响 1'));
      h.assertCleanTeardown();
    } finally {
      h.restore();
    }
  }

  // 4. Exhaustive draw omits empty transfer block and renders draw stats + dealer stay
  {
    const clock = createFakeClock(105_000);
    const backend = createMemoryStorage();
    const preDraw = makeCustomValidState({
      dealer: 2,
      currentTurn: 2,
      wallTail: 0,
      hands: [
        tilesFromCodes('1W 4W 7W 2T 5T 8T 3B 6B 9B 东 南 西 北'),
        tilesFromCodes('1W 4W 7W 2T 5T 8T 3B 6B 9B 东 南 西 北'),
        tilesFromCodes('1W 4W 7W 2T 5T 8T 3B 6B 9B 中 发 白 1T 9W'),
        tilesFromCodes('2W 5W 8W 3T 6T 9T 1B 4B 7B 中 发 白 2B'),
      ],
    });
    const settledDraw = dispatchMahjongCommand(preDraw, { type: 'DISCARD', seat: 2, tile: tilesFromCodes('9W')[0] }).state;
    backend.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        updatedAt: 1000,
        writerTabId: 'seed',
        prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: false },
        games: { mahjong: settledDraw },
      }),
    );

    const h = createShellHarness({ clock, backend });
    try {
      h.cleanup.__test.openArcade();
      h.clickLobbyLaunch('mahjong');
      const html = h.getMahjongRoot().innerHTML;
      assert.ok(html.includes('荒庄流局'));
      assert.equal(html.includes('data-role="settlement-transfers"'), false);
      assert.ok(html.includes('原庄：对家 → 下局庄：对家（连庄）'));
      assert.ok(html.includes('流局 1'));
      h.assertCleanTeardown();
    } finally {
      h.restore();
    }
  }

  // 5. Dealer discard win (dealer=0 deals into seat 1) + Idle discard win (dealer=3, seat 0 deals into seat 1) + Rob-gang win (robbedTile stat)
  {
    const clock = createFakeClock(110_000);
    const backend = createMemoryStorage();
    const dealerDiscardBase = makeCustomValidState({
      dealer: 0,
      currentTurn: 0,
      hands: [
        tilesFromCodes('1W 1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B'),
        tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 2B 3B 4B 5B'),
        tilesFromCodes('1B 2B 3B 6B 7B 8B 东 东 东 南 南 西 西'),
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 北 北 中 中'),
      ],
    });
    const rxDealerDiscard = dispatchMahjongCommand(dealerDiscardBase, { type: 'DISCARD', seat: 0, tile: tilesFromCodes('5B')[0] }).state;
    const settledDealerDiscard = dispatchMahjongCommand(rxDealerDiscard, { type: 'REACT', seat: 1, action: 'hu' }).state;
    backend.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        updatedAt: 1000,
        writerTabId: 'seed',
        prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: false },
        games: { mahjong: settledDealerDiscard },
      }),
    );

    const h = createShellHarness({ clock, backend });
    try {
      h.cleanup.__test.openArcade();
      h.clickLobbyLaunch('mahjong');
      const html = h.getMahjongRoot().innerHTML;
      assert.ok(html.includes('点炮胡牌'));
      assert.ok(html.includes('你点炮'));
      assert.ok(html.includes('转账流水（1 笔）'));
      assert.ok(html.includes('含庄+1'));
      assert.ok(html.includes('+ 庄1'));
      assert.ok(html.includes('原庄：你 → 下局庄：右家（轮庄）'));
      h.assertCleanTeardown();
    } finally {
      h.restore();
    }
  }

  {
    const clock = createFakeClock(115_000);
    const backend = createMemoryStorage();
    const idleDiscardBase = makeCustomValidState({
      dealer: 3,
      currentTurn: 0,
      hands: [
        tilesFromCodes('1W 1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B'),
        tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 2B 3B 4B 5B'),
        tilesFromCodes('1B 2B 3B 6B 7B 8B 东 东 东 南 南 西 西'),
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 北 北 中 中'),
      ],
    });
    const rxIdleDiscard = dispatchMahjongCommand(idleDiscardBase, { type: 'DISCARD', seat: 0, tile: tilesFromCodes('5B')[0] }).state;
    const settledIdleDiscard = dispatchMahjongCommand(rxIdleDiscard, { type: 'REACT', seat: 1, action: 'hu' }).state;
    backend.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        updatedAt: 1000,
        writerTabId: 'seed',
        prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: false },
        games: { mahjong: settledIdleDiscard },
      }),
    );

    const h = createShellHarness({ clock, backend });
    try {
      h.cleanup.__test.openArcade();
      h.clickLobbyLaunch('mahjong');
      const html = h.getMahjongRoot().innerHTML;
      assert.equal(html.includes('含庄+1'), false, 'Idle-to-idle discard must not show dealer +1');
      assert.ok(html.includes('原庄：左家 → 下局庄：你（轮庄）'));
      h.assertCleanTeardown();
    } finally {
      h.restore();
    }
  }

  {
    const clock = createFakeClock(120_000);
    const backend = createMemoryStorage();
    const robBase = makeCustomValidState({
      dealer: 0,
      currentTurn: 0,
      melds: [[{ type: 'pong', tiles: tilesFromCodes('9W 9W 9W'), from: 1 }], [], [], []],
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 2T 3T 4T 东 9W'),
        tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
        tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 南 南 7W 8W'),
        tilesFromCodes('2B 3B 4B 5B 6B 7B 8B 9B 西 西 北 北 中'),
      ],
    });
    const rxRob = dispatchMahjongCommand(robBase, { type: 'BU_GANG', seat: 0, tile: tilesFromCodes('9W')[0] }).state;
    const settledRob = dispatchMahjongCommand(rxRob, { type: 'REACT', seat: 2, action: 'hu' }).state;
    backend.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        updatedAt: 1000,
        writerTabId: 'seed',
        prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: false },
        games: { mahjong: settledRob },
      }),
    );

    const h = createShellHarness({ clock, backend });
    try {
      h.cleanup.__test.openArcade();
      h.clickLobbyLaunch('mahjong');
      const html = h.getMahjongRoot().innerHTML;
      assert.ok(html.includes('抢杠胡'));
      assert.ok(html.includes('你被抢杠'));
      assert.ok(html.includes('（+抢杠1张）'), 'Rob-gang ledger stats must account for robbed 4th tile');
      h.assertCleanTeardown();
    } finally {
      h.restore();
    }
  }
});
