import test from 'node:test';
import assert from 'node:assert/strict';

import { TILE_KINDS, tilesFromCodes, sortTiles } from '../games/mahjong/tiles.js';
import { renderTileSvg } from '../games/mahjong/svg-tiles.js';
import {
  assertTileConservation,
  dispatchMahjongCommand,
  isValidMahjongState,
} from '../games/mahjong/engine.js';
import { createScheduler } from '../shell/scheduler.js';
import { createStorageManager } from '../shell/storage.js';
import { createSoundEngine } from '../shell/sound.js';
import { mount as mountShell, compareSemver } from '../shell/app.js';
import { mahjongGame } from '../games/mahjong/index.js';

function createFakeClock() {
  let now = 1000;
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
  };
}

function createMemoryStorage({ failWrites = false } = {}) {
  const map = new Map();
  let shouldFail = failWrites;
  return {
    setFailWrites(v) { shouldFail = Boolean(v); },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      if (shouldFail) throw new Error('QuotaExceededError');
      map.set(k, String(v));
    },
    removeItem(k) { map.delete(k); },
  };
}

function makeCustomValidState({
  hands,
  melds = [[], [], [], []],
  dealer = 0,
  currentTurn = 0,
  drawnTile = null,
  roundNo = 2,
  scores = [112, 96, 100, 92],
  stats = { played: 3, playerWins: 2, selfDraws: 1, multiWins: 0, draws: 0 },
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
  const sortedHands = hands.map(sortTiles);
  const state = {
    v: 1,
    seed: 2026,
    roundNo,
    dealer,
    scores,
    stats,
    settings: { aiSpeed: 'fast', showTenpaiHint: true },
    phase: 'playing',
    wall,
    hands: sortedHands,
    melds,
    discards: [],
    discardSeq: 0,
    currentTurn,
    drawnTile: drawnTile !== null ? drawnTile : sortedHands[currentTurn][0],
    turnFlags: { afterGang: false, lastDrawWasWallEmpty: wall.length === 0 },
    pendingReaction: null,
    lastSettlement: null,
  };
  assertTileConservation(state);
  assert.equal(isValidMahjongState(state), true);
  return state;
}

function createFakeMjDom() {
  const origDoc = globalThis.document;
  function makeEl(tag) {
    const listeners = new Map();
    const classes = new Set();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      style: {},
      dataset: {},
      disabled: false,
      textContent: '',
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
      querySelector(sel) {
        if (!el._roles) el._roles = new Map();
        if (!el._roles.has(sel)) el._roles.set(sel, makeEl('div'));
        return el._roles.get(sel);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      clickButton(dataset, { disabled = false } = {}) {
        const fakeBtn = { dataset, disabled, closest: (sel) => (sel === 'button[data-act]' ? fakeBtn : null) };
        for (const fn of [...(listeners.get('click') || [])]) fn({ target: fakeBtn });
      },
    };
    return el;
  }
  globalThis.document = {
    createElement: (tag) => makeEl(tag),
    addEventListener() {},
    removeEventListener() {},
  };
  return {
    container: makeEl('div'),
    restore() { globalThis.document = origDoc; },
  };
}

function createFakeShellDom() {
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const byId = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const stEventListeners = new Map();

  function makeEl(tag) {
    const listeners = new Map();
    const classes = new Set();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      hidden: false,
      checked: false,
      disabled: false,
      value: '',
      textContent: '',
      style: {},
      dataset: {},
      children,
      parentNode: null,
      _html: '',
      _subEls: new Map(),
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
        if (child.id) byId.set(child.id, child);
        return child;
      },
      remove() {
        if (el.id && byId.get(el.id) === el) byId.delete(el.id);
        if (el.parentNode) {
          const i = el.parentNode.children.indexOf(el);
          if (i >= 0) el.parentNode.children.splice(i, 1);
          el.parentNode = null;
        }
      },
      querySelector(sel) {
        if (!el._subEls.has(sel)) {
          const sub = makeEl('div');
          if (['.spa-backdrop', '.spa-conflict-banner', '.spa-pause-banner', '.spa-drawer', '[data-shell-act="back"]', '.spa-update-dot'].includes(sel)) {
            sub.hidden = true;
          }
          el._subEls.set(sel, sub);
        }
        return el._subEls.get(sel);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      getBoundingClientRect() { return { left: 300, top: 200, width: 48, height: 48 }; },
      dispatch(type, ev) {
        for (const fn of [...(listeners.get(type) || [])]) fn(ev);
      },
    };
    return el;
  }

  const body = makeEl('body');
  const extPanel = makeEl('div');
  extPanel.id = 'extensions_settings2';
  byId.set('extensions_settings2', extPanel);

  globalThis.document = {
    hidden: false,
    body,
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => byId.get(id) || null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
  };

  const toasts = [];
  const eventSource = {
    on(name, fn) {
      if (!stEventListeners.has(name)) stEventListeners.set(name, new Set());
      stEventListeners.get(name).add(fn);
    },
    off(name, fn) { stEventListeners.get(name)?.delete(fn); },
    emit(name) {
      for (const fn of [...(stEventListeners.get(name) || [])]) fn();
    },
  };
  const eventTypes = {
    GENERATION_STARTED: 'GENERATION_STARTED',
    GENERATION_ENDED: 'GENERATION_ENDED',
    GENERATION_STOPPED: 'GENERATION_STOPPED',
    MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
    CHAT_CHANGED: 'CHAT_CHANGED',
  };

  globalThis.window = {
    innerWidth: 360,
    innerHeight: 740,
    SillyTavern: {
      getContext: () => ({
        getRequestHeaders: () => ({ 'X-CSRF-Token': 'test-token' }),
        eventSource,
        eventTypes,
      }),
    },
    toastr: {
      info: (m) => toasts.push({ kind: 'info', m }),
      success: (m) => toasts.push({ kind: 'success', m }),
      warning: (m) => toasts.push({ kind: 'warning', m }),
      error: (m) => toasts.push({ kind: 'error', m }),
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
  };

  return {
    toasts,
    extPanel,
    eventSource,
    eventTypes,
    restore() {
      globalThis.document = origDoc;
      globalThis.window = origWin;
    },
  };
}

test('White Dragon tile SVG (白板) renders clean double blue frame without text inside', () => {
  const svg = renderTileSvg(33, { size: 'hand' });
  assert.ok(svg.includes('aria-label="白板"'));
  assert.equal(svg.includes('<text'), false, 'White Dragon should not render text inside the blank frame');
});

test('Mahjong hand stays strictly single-row for 13/8/7/2 tiles and handles duplicate drawn tiles cleanly', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  try {
    // Duplicate tile test: player holds three 8W and just drew 8W (lastIndexOf = 4)
    const tile8W = tilesFromCodes('8W')[0];
    const state8 = makeCustomValidState({
      melds: [
        [
          { type: 'chi', tiles: tilesFromCodes('3W 4W 5W'), from: 3 },
          { type: 'ming_gang', tiles: tilesFromCodes('北 北 北 北'), from: 2 },
        ],
        [],
        [],
        [],
      ],
      hands: [
        tilesFromCodes('2W 5W 8W 8W 8W 7T 8T 9T'),
        tilesFromCodes('1W 1W 1W 6W 7W 9W 1T 2T 3T 4T 5T 6T 东'),
        tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 南 南 西 西'),
        tilesFromCodes('2W 3W 4W 6W 7W 9W 1B 2B 3B 4B 中 中 发'),
      ],
      drawnTile: tile8W,
    });

    let saved = JSON.parse(JSON.stringify(state8));
    const ctx = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
      },
      toast() {},
      getPrefs: () => ({}),
    };

    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];

    // Exactly 1 hand row for 8 tiles!
    assert.equal((root.innerHTML.match(/class="spa-mj-hand-row"/g) || []).length, 1);
    const tileBtns = [...root.innerHTML.matchAll(/data-tile-idx="(\d+)"\s+data-tile-id="(\d+)"/g)];
    assert.equal(tileBtns.length, 8);
    // Drawn tile (last 8W at real index 4) must appear LAST in visual order with gap
    const lastBtn = tileBtns[tileBtns.length - 1];
    assert.equal(Number(lastBtn[2]), tile8W);
    assert.equal(Number(lastBtn[1]), 4);
    assert.ok(root.innerHTML.includes('spa-mj-hand-drawn-gap'));

    // Tapping twice on drawn tile's real index discards 8W, leaving 7 tiles still in 1 row
    root.clickButton({ act: 'tile-tap', tileIdx: '4' });
    root.clickButton({ act: 'tile-tap', tileIdx: '4' });
    assert.equal(saved.discards.length, 1);
    assert.equal(saved.discards[0].tile, tile8W);
    assert.equal(saved.hands[0].length, 7);
    assert.equal((root.innerHTML.match(/class="spa-mj-hand-row"/g) || []).length, 1);
    inst.unmount();

    // 2-tile endgame hand (4 melds + 2 hand tiles) still single row
    const state2 = makeCustomValidState({
      melds: [
        [
          { type: 'chi', tiles: tilesFromCodes('1W 2W 3W'), from: 3 },
          { type: 'pong', tiles: tilesFromCodes('4W 4W 4W'), from: 2 },
          { type: 'pong', tiles: tilesFromCodes('5W 5W 5W'), from: 1 },
          { type: 'an_gang', tiles: tilesFromCodes('北 北 北 北'), from: 0 },
        ],
        [],
        [],
        [],
      ],
      hands: [
        tilesFromCodes('中 发'),
        tilesFromCodes('6W 7W 8W 9W 1T 2T 3T 4T 5T 6T 7T 8T 9T'),
        tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 东 东 南 南'),
        tilesFromCodes('6W 7W 8W 9W 1T 2T 3T 4T 5T 6T 西 西 白'),
      ],
      drawnTile: tilesFromCodes('发')[0],
    });
    saved = JSON.parse(JSON.stringify(state2));
    const inst2 = mahjongGame.mount(ctx);
    const root2 = env.container.children[0];
    assert.equal((root2.innerHTML.match(/class="spa-mj-hand-row"/g) || []).length, 1);
    assert.equal((root2.innerHTML.match(/data-act="tile-tap"/g) || []).length, 2);
    inst2.unmount();
  } finally {
    env.restore();
  }
});

test('Mahjong RESTART_ROUND works across playing, awaiting_reaction, and round_over, clearing stale timers & disarming resetArmed', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  try {
    // 1. awaiting_reaction -> RESTART_ROUND clears pending reaction timers cleanly
    const preDiscard = makeCustomValidState({
      dealer: 0,
      currentTurn: 3,
      roundNo: 4,
      scores: [120, 88, 96, 96],
      stats: { played: 3, playerWins: 2, selfDraws: 1, multiWins: 0, draws: 0 },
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

    let saved = JSON.parse(JSON.stringify(rxState));
    const ctx = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
      },
      toast() {},
      getPrefs: () => ({}),
    };

    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];
    assert.ok(scheduler.pendingCount() > 0, 'Reaction timer must be scheduled');

    // 1st click only arms confirmation
    root.clickButton({ act: 'restart-round' });
    assert.ok(root.innerHTML.includes('确认重开?'));
    assert.equal(saved.phase, 'awaiting_reaction');

    // 2nd click restarts round: dealer 0 draws, old reaction timers MUST be cleared!
    root.clickButton({ act: 'restart-round' });
    assert.equal(saved.phase, 'playing');
    assert.equal(saved.currentTurn, 0);
    assert.equal(saved.roundNo, 4);
    assert.deepEqual(saved.scores, [120, 88, 96, 96]);
    assert.equal(saved.discards.length, 0);
    assert.equal(scheduler.pendingCount(), 0, 'Stale reaction timers must be cleared on restart');
    assertTileConservation(saved);
    inst.unmount();

    // 2. round_over: reset-match & restart-round confirmation guards must be mutually exclusive
    const winHand = makeCustomValidState({
      dealer: 0,
      currentTurn: 0,
      roundNo: 5,
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 2T 2T 5B 5B'),
        tilesFromCodes('1T 1T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 东'),
        tilesFromCodes('4B 6B 7B 8B 东 东 南 南 西 西 中 中 发'),
        tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 西 北 北 北 白 白'),
      ],
      drawnTile: tilesFromCodes('5B')[0],
    });
    const overState = dispatchMahjongCommand(winHand, { type: 'SELF_HU', seat: 0 }).state;
    assert.equal(overState.phase, 'round_over');
    saved = JSON.parse(JSON.stringify(overState));

    const instOver = mahjongGame.mount(ctx);
    const rootOver = env.container.children[0];
    // Arm reset-match, then click restart-round -> reset-match MUST disarm!
    rootOver.clickButton({ act: 'reset-match' });
    assert.ok(rootOver.innerHTML.includes('再点确认重置'));
    rootOver.clickButton({ act: 'restart-round' });
    assert.ok(rootOver.innerHTML.includes('确认重开?'));
    assert.equal(rootOver.innerHTML.includes('再点确认重置'), false, 'resetArmed must disarm when clicking restart-round');

    // Confirm restart-round from round_over
    rootOver.clickButton({ act: 'restart-round' });
    assert.equal(saved.phase, 'playing');
    assert.equal(saved.roundNo, 5);
    assert.deepEqual(saved.scores, overState.scores);
    assertTileConservation(saved);
    instOver.unmount();
  } finally {
    env.restore();
  }
});

test('compareSemver handles versions cleanly', () => {
  assert.equal(compareSemver('0.1.2', '0.1.1'), 1);
  assert.equal(compareSemver('v1.0.0', '0.9.9'), 1);
  assert.equal(compareSemver('0.1.1', '0.1.1'), 0);
  assert.equal(compareSemver('0.1.0', '0.1.1'), -1);
});

test('Shell hot-update happy path, pause/lock restoration, live snapshot, and silent up-to-date status reset', async () => {
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  const requests = [];
  let reloadedCount = 0;

  let remoteVer = '0.2.0';
  let gitUpToDate = false;
  let onUpdateRequest = null;

  const fakeFetch = async (url, opts = {}) => {
    requests.push({ url: String(url), method: opts.method || 'GET', body: opts.body || null });
    if (String(url) === '/api/extensions/discover') {
      return {
        ok: true,
        async json() {
          return [{ name: 'third-party/st-pocket-arcade', type: 'global' }];
        },
      };
    }
    if (String(url) === '/api/extensions/version') {
      return {
        ok: true,
        async json() {
          return { isUpToDate: gitUpToDate };
        },
      };
    }
    if (String(url).includes('api.github.com/repos/catmi1/st-pocket-arcade/contents/manifest.json')) {
      return {
        ok: true,
        async json() {
          return { version: remoteVer };
        },
      };
    }
    if (String(url) === '/api/extensions/update') {
      if (onUpdateRequest) await onUpdateRequest();
      return { ok: true, async text() { return 'ok'; } };
    }
    return { ok: false, status: 404, async text() { return 'not found'; } };
  };

  let mountedGameId = null;
  const dummyCatalog = [
    {
      id: 'mahjong',
      name: '大众麻将',
      icon: '🀄',
      status: 'ready',
      subtitle: 'test',
      module: {
        mount() {
          mountedGameId = 'mahjong';
          return { flush() {}, pause() {}, resume() {}, unmount() {} };
        },
      },
    },
  ];

  let activeCleanup = null;
  const mountWithVersion = (ver) =>
    mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: dummyCatalog,
      getGameEntry: (id) => dummyCatalog.find((g) => g.id === id) || null,
      folderName: 'st-pocket-arcade',
      localVersion: ver,
      fetchImpl: fakeFetch,
      autoCheckUpdate: false,
      storageBackend,
      hotReload: async () => {
        reloadedCount += 1;
        if (activeCleanup) activeCleanup();
        activeCleanup = mountWithVersion('0.2.0');
        return true;
      },
    });

  try {
    activeCleanup = mountWithVersion('0.1.1');
    activeCleanup.__test.openArcade();
    activeCleanup.__test.launchGame('mahjong');

    // Trigger ST generation lock before hot update (Major 2 regression)
    env.eventSource.emit(env.eventTypes.GENERATION_STARTED);
    assert.equal(activeCleanup.__test.isPaused(), true);
    assert.deepEqual(activeCleanup.__test.getExternalLocks(), ['st_generating']);

    // Check update finds 0.2.0
    const checkRes = await activeCleanup.__test.checkExtensionUpdate({ silent: false });
    assert.equal(checkRes.hasUpdate, true);
    assert.equal(checkRes.latestRemoteVersion, '0.2.0');

    // Silent check when already up-to-date clears stale "发现更新" statusText
    remoteVer = '0.1.1';
    gitUpToDate = true;
    await activeCleanup.__test.checkExtensionUpdate({ silent: true });
    assert.equal(activeCleanup.__test.getUpdateState().hasUpdate, false);
    assert.ok(activeCleanup.__test.getUpdateState().statusText.includes('已是最新版本'));

    // Restore remote 0.2.0 and perform hot update
    remoteVer = '0.2.0';
    gitUpToDate = false;
    await activeCleanup.__test.checkExtensionUpdate({ silent: true });

    mountedGameId = null;
    const ok = await activeCleanup.__test.performHotUpdate();
    assert.equal(ok, true);
    assert.equal(reloadedCount, 1);

    const updateReq = requests.find((r) => r.url === '/api/extensions/update');
    assert.deepEqual(JSON.parse(updateReq.body), { extensionName: 'st-pocket-arcade', global: true });
    assert.equal(activeCleanup.__test.isOpen(), true);
    assert.equal(activeCleanup.__test.getActiveGameId(), 'mahjong');
    assert.equal(mountedGameId, 'mahjong');
    assert.equal(activeCleanup.__test.isPaused(), true, 'Hot reload must preserve pause state');
    assert.deepEqual(activeCleanup.__test.getExternalLocks(), ['st_generating'], 'Hot reload must preserve external locks');
    assert.equal(globalThis.window.__stPocketArcadeHotRestore, undefined);
    assert.ok(env.toasts.some((t) => t.kind === 'success' && t.m.includes('0.2.0')));

    // Live snapshot check: user closes arcade while /api/extensions/update is in flight -> reload must NOT reopen it
    onUpdateRequest = async () => {
      activeCleanup.__test.closeArcade();
    };
    const ok2 = await activeCleanup.__test.performHotUpdate();
    assert.equal(ok2, true);
    assert.equal(activeCleanup.__test.isOpen(), false, 'Snapshot taken right before hotReload must reflect closed modal');
  } finally {
    if (activeCleanup) activeCleanup();
    env.restore();
  }
});

test('Shell hot-update blocks on storage conflict & quota dirty failure, handles hotReload=false, and aborts on cleanup', async () => {
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  const dummyCatalog = [
    {
      id: 'mahjong',
      name: '大众麻将',
      icon: '🀄',
      status: 'ready',
      subtitle: 'test',
      module: {
        mount(ctx) {
          return {
            flush() {
              ctx.storage.setGameData('mahjong', { v: 'local-unsaved' }, { immediate: false });
            },
            unmount() {},
          };
        },
      },
    },
  ];

  // 1. Blocker 1A: cross-tab conflict blocks hot-update before network call or reload
  let updateCalls = 0;
  let reloadCalls = 0;
  let cleanup = mountShell({
    createScheduler,
    createStorageManager,
    createSoundEngine,
    GAME_CATALOG: dummyCatalog,
    getGameEntry: (id) => dummyCatalog.find((g) => g.id === id) || null,
    folderName: 'st-pocket-arcade',
    localVersion: '0.1.1',
    autoCheckUpdate: false,
    storageBackend,
    fetchImpl: async (url) => {
      if (String(url) === '/api/extensions/update') updateCalls += 1;
      return { ok: true, async json() { return []; }, async text() { return 'ok'; } };
    },
    hotReload: async () => {
      reloadCalls += 1;
      return true;
    },
  });

  try {
    cleanup.__test.openArcade();
    cleanup.__test.launchGame('mahjong');
    // Trigger cross-tab storage conflict
    const remoteSave = JSON.stringify({
      version: 1,
      updatedAt: Date.now() + 5000,
      writerTabId: 'other-tab',
      prefs: { muted: false, fabVisible: true, leftHanded: false, fabPos: null, lastGameId: 'mahjong', mahjongGuideDismissed: false },
      games: { mahjong: { v: 'remote-save' } },
    });
    storageBackend.setItem('st_pocket_arcade_v1', remoteSave);
    cleanup.__test.handleStorageEvent({ key: 'st_pocket_arcade_v1', newValue: remoteSave });
    assert.equal(cleanup.__test.isConflictLocked(), true);

    const blockedConflict = await cleanup.__test.performHotUpdate();
    assert.equal(blockedConflict, false, 'Conflict lock must block hot-update');
    assert.equal(updateCalls, 0);
    assert.equal(reloadCalls, 0);
    assert.equal(cleanup.__test.isConflictLocked(), true, 'Conflict lock must remain intact');

    // Resolve conflict, then simulate QuotaExceeded dirty state (Blocker 1B)
    cleanup.__test.keepConflictCurrent();
    assert.equal(cleanup.__test.isConflictLocked(), false);
    storageBackend.setFailWrites(true);
    const blockedDirty = await cleanup.__test.performHotUpdate();
    assert.equal(blockedDirty, false, 'Unflushed dirty storage must block hot-update');
    assert.equal(updateCalls, 0);
    assert.equal(reloadCalls, 0);
    storageBackend.setFailWrites(false);
    cleanup();

    // 2. Major 3A: hotReload() returning false must fail, clean restore flag, and update statusText
    let cleanup2 = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: dummyCatalog,
      getGameEntry: (id) => dummyCatalog.find((g) => g.id === id) || null,
      folderName: 'st-pocket-arcade',
      localVersion: '0.1.1',
      autoCheckUpdate: false,
      storageBackend,
      fetchImpl: async (url) => {
        if (String(url) === '/api/extensions/discover') return { ok: true, async json() { return []; } };
        if (String(url) === '/api/extensions/update') return { ok: true, async text() { return 'ok'; } };
        return { ok: false, status: 404, async text() { return ''; } };
      },
      hotReload: async () => false,
    });
    cleanup2.__test.openArcade();
    const resFalse = await cleanup2.__test.performHotUpdate();
    assert.equal(resFalse, false, 'hotReload()===false must not be treated as success');
    assert.equal(globalThis.window.__stPocketArcadeHotRestore, undefined, 'Restore flag must be cleaned up');
    assert.ok(cleanup2.__test.getUpdateState().statusText.includes('热重载失败'));
    cleanup2();

    // 3. Major 3B: cleanup() mid-flight aborts fetch and prevents hotReload() from firing
    let abortObserved = false;
    let midFlightReloadCalled = false;
    let resolveUpdateFetch;
    const cleanup3 = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: dummyCatalog,
      getGameEntry: (id) => dummyCatalog.find((g) => g.id === id) || null,
      folderName: 'st-pocket-arcade',
      localVersion: '0.1.1',
      autoCheckUpdate: false,
      storageBackend,
      fetchImpl: async (url, opts = {}) => {
        if (String(url) === '/api/extensions/discover') return { ok: true, async json() { return []; } };
        if (String(url) === '/api/extensions/update') {
          opts.signal?.addEventListener?.('abort', () => { abortObserved = true; });
          await new Promise((r) => { resolveUpdateFetch = r; });
          return { ok: true, async text() { return 'ok'; } };
        }
        return { ok: false, status: 404, async text() { return ''; } };
      },
      hotReload: async () => {
        midFlightReloadCalled = true;
        return true;
      },
    });

    const pendingPromise = cleanup3.__test.performHotUpdate();
    // Wait until /api/extensions/update is in flight
    for (let i = 0; i < 20 && !resolveUpdateFetch; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.ok(resolveUpdateFetch, '/api/extensions/update should be in flight');
    cleanup3();
    resolveUpdateFetch();
    const resAborted = await pendingPromise;
    assert.equal(abortObserved, true, 'cleanup() must abort in-flight update request');
    assert.equal(resAborted, false);
    assert.equal(midFlightReloadCalled, false, 'disposed instance must never call hotReload()');
    assert.equal(globalThis.window.__stPocketArcadeHotRestore, undefined);
  } finally {
    env.restore();
  }
});
