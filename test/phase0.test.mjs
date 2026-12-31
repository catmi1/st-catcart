import test from 'node:test';
import assert from 'node:assert/strict';

import { createScheduler } from '../shell/scheduler.js';
import {
  STORAGE_KEY,
  BACKUP_STORAGE_KEY,
  MAX_IMPORT_BYTES,
  assertPureJson,
  createMemoryStorage,
  createStorageManager,
} from '../shell/storage.js';
import { createSoundEngine } from '../shell/sound.js';
import { loadGameCatalog } from '../shell/registry.js';
import { mount as mountApp } from '../shell/app.js';
import { ICON_NAMES, GAME_BADGE_IDS, iconSvg, renderGameBadgeSvg } from '../shell/icons.js';
import {
  AI_THINK_MS,
  createInitialDiceState,
  dispatchDiceCommand,
  isValidDiceState,
} from '../games/dice-probe/engine.js';

function createFakeClock() {
  let current = 1000;
  let nextHandle = 1;
  const timers = new Map();

  function setTimeoutFn(fn, delay) {
    const id = nextHandle++;
    timers.set(id, { id, fn, runAt: current + Math.max(0, delay) });
    return id;
  }

  function clearTimeoutFn(id) {
    timers.delete(id);
  }

  function advance(ms) {
    const target = current + ms;
    while (true) {
      let nextTimer = null;
      for (const item of timers.values()) {
        if (item.runAt <= target && (!nextTimer || item.runAt < nextTimer.runAt)) {
          nextTimer = item;
        }
      }
      if (!nextTimer) break;
      current = nextTimer.runAt;
      timers.delete(nextTimer.id);
      nextTimer.fn();
    }
    current = target;
  }

  return { now: () => current, setTimeoutFn, clearTimeoutFn, advance };
}

test('Scheduler pauses cleanly, preserves remainingMs, and prevents double-fire on cancelAll', () => {
  const clock = createFakeClock();
  const sched = createScheduler(clock);
  let fired = 0;

  const id = sched.schedule(() => {
    fired += 1;
  }, 600, 'ai-turn');

  clock.advance(250);
  assert.equal(sched.getRemainingMs(id), 350);

  sched.pause();
  clock.advance(5000);
  assert.equal(fired, 0, 'Paused task must never fire while paused');
  assert.equal(sched.getRemainingMs(id), 350);

  sched.resume();
  clock.advance(349);
  assert.equal(fired, 0);
  clock.advance(1);
  assert.equal(fired, 1);

  let staleFired = 0;
  sched.schedule(() => {
    staleFired += 1;
  }, 200);
  sched.cancelAll();
  clock.advance(1000);
  assert.equal(staleFired, 0);

  sched.pause();
  sched.cancelAll();
  sched.resume();
  let nextGameFired = 0;
  sched.schedule(() => {
    nextGameFired += 1;
  }, 100);
  clock.advance(100);
  assert.equal(nextGameFired, 1);
});

test('assertPureJson allows shared acyclic objects and rejects true cycles and non-JSON types', () => {
  const shared = { tiles: [1, 2, 3] };
  assert.equal(assertPureJson({ a: shared, b: shared }), true);

  const cyclic = { name: 'loop' };
  cyclic.self = cyclic;
  assert.throws(() => assertPureJson(cyclic), /circular reference/);

  assert.throws(() => assertPureJson({ bad: undefined }), /disallowed type/);
  assert.throws(() => assertPureJson({ bad: new Map() }), /non-plain object/);
  assert.throws(() => assertPureJson({ bad: NaN }), /non-finite/);
});

test('StorageManager backs up corrupted raw JSON before resetting, survives QuotaExceeded, and guards imports', () => {
  const mem = createMemoryStorage();
  mem.setItem(STORAGE_KEY, '{corrupted_raw_save_payload');

  const mgr = createStorageManager({ backend: mem, debounceMs: 0, tabId: 'tab_a' });
  const backupRaw = mem.getItem(BACKUP_STORAGE_KEY);
  assert.ok(backupRaw, 'Corrupted storage must be backed up before reset');
  const backupParsed = JSON.parse(backupRaw);
  assert.equal(backupParsed.rawText, '{corrupted_raw_save_payload');

  mgr.setGameData('dice-probe', createInitialDiceState({ seed: 42 }), { immediate: true });
  assert.equal(mgr.hasGameSave('dice-probe'), true);

  // Import validation & size cap
  assert.throws(() => mgr.importJson('{bad json'), /不是合法的 JSON/);
  assert.throws(() => mgr.importJson(JSON.stringify({ version: 99, games: {} })), /不支持的存档版本/);
  assert.throws(() => mgr.importJson('x'.repeat(MAX_IMPORT_BYTES + 1)), /1MB 上限/);
  assert.equal(mgr.getGameData('dice-probe').seed, 42);

  // QuotaExceeded must not throw out of flush and must keep dirty=true
  let quotaErrorCount = 0;
  let failWrites = false;
  const flakyBackend = {
    getItem: (k) => mem.getItem(k),
    setItem: (k, v) => {
      if (failWrites && k === STORAGE_KEY) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      mem.setItem(k, v);
    },
    removeItem: (k) => mem.removeItem(k),
  };

  const quotaMgr = createStorageManager({
    backend: flakyBackend,
    debounceMs: 0,
    tabId: 'tab_q',
    onError: () => {
      quotaErrorCount += 1;
    },
  });
  failWrites = true;
  assert.doesNotThrow(() => quotaMgr.updatePrefs({ muted: true }));
  assert.equal(quotaMgr.isDirty(), true);
  assert.equal(quotaErrorCount, 1);
  assert.ok(quotaMgr.getLastError());

  // Once space is freed, flush succeeds and clears dirty
  failWrites = false;
  assert.equal(quotaMgr.flush(), true);
  assert.equal(quotaMgr.isDirty(), false);
});

test('StorageManager cross-tab conflict compares updatedAt and prevents accidental overwrite', () => {
  const mem = createMemoryStorage();
  let clock = 2000;
  let conflictSeen = null;
  const mgr = createStorageManager({
    backend: mem,
    debounceMs: 0,
    now: () => clock,
    tabId: 'tab_a',
    onConflict(payload) {
      conflictSeen = payload;
    },
  });

  mgr.setGameData('dice-probe', { ...createInitialDiceState({ seed: 1 }), playerScore: 1 }, { immediate: true });
  const localSnap = mgr.getSnapshot();

  // Older remote event when local is clean should be ignored
  const olderRemote = { ...localSnap, writerTabId: 'tab_b', updatedAt: localSnap.updatedAt - 500 };
  assert.equal(
    mgr.handleStorageEvent({ key: STORAGE_KEY, newValue: JSON.stringify(olderRemote) }),
    false,
  );
  assert.equal(conflictSeen, null);

  // Newer remote event triggers conflict
  const newerRemote = JSON.parse(JSON.stringify(localSnap));
  newerRemote.writerTabId = 'tab_b';
  newerRemote.updatedAt = localSnap.updatedAt + 500;
  newerRemote.games['dice-probe'].playerScore = 9;
  assert.equal(
    mgr.handleStorageEvent({ key: STORAGE_KEY, newValue: JSON.stringify(newerRemote) }),
    true,
  );
  assert.ok(conflictSeen);
  assert.equal(conflictSeen.incomingIsNewer, true);

  // Unforced keepCurrent refuses to silently clobber newer remote save
  assert.equal(conflictSeen.keepCurrent(), false);
  // Explicit force or acceptIncoming works as expected
  conflictSeen.acceptIncoming();
  assert.equal(mgr.getGameData('dice-probe').playerScore, 9);
});

test('Dice Probe engine rejects malformed saved states and preserves remainingMs across pause/resume', () => {
  let state = createInitialDiceState({ seed: 2026 });
  assert.equal(isValidDiceState(state), true);

  // Strict state validation
  assert.equal(isValidDiceState({ ...state, phase: 'unknown' }), false);
  assert.equal(isValidDiceState({ ...state, playerScore: -1 }), false);
  assert.equal(isValidDiceState({ ...state, phase: 'ai_thinking', pendingAction: null }), false);
  assert.equal(isValidDiceState({ ...state, history: [{ round: 1, playerRoll: 9, aiRoll: 1, winner: 'player' }] }), false);

  const step1 = dispatchDiceCommand(state, { type: 'PLAYER_ROLL' });
  state = step1.state;
  assert.equal(state.phase, 'ai_thinking');
  assert.equal(state.pendingAction.remainingMs, AI_THINK_MS);
  assert.deepEqual(state, JSON.parse(JSON.stringify(state)));

  const stepPause = dispatchDiceCommand(state, { type: 'UPDATE_PENDING_MS', remainingMs: 240 });
  const reloaded = JSON.parse(JSON.stringify(stepPause.state));
  assert.equal(reloaded.pendingAction.remainingMs, 240);

  const step2 = dispatchDiceCommand(reloaded, { type: 'AI_RESOLVE' });
  assert.equal(step2.state.phase, 'settled');
  assert.equal(step2.state.round, 2);
  assert.equal(step2.state.history.length, 1);
  assert.deepEqual(step2.state, JSON.parse(JSON.stringify(step2.state)));
});

test('Shell app removes pause UI, flushes on blur/CHAT_CHANGED, silently suspends on close/hide, and cleans up on storage failure', () => {
  // Minimal DOM & SillyTavern mock for headless lifecycle verification
  function makeEl(tag = 'div', selector = '') {
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      hidden: false,
      style: {},
      dataset: {},
      checked: false,
      textContent: '',
      value: '',
      parentNode: null,
      children,
      classList: {
        add() {},
        remove() {},
      },
      _bySelector: new Map(),
      set innerHTML(v) {
        this._html = v;
      },
      get innerHTML() {
        return this._html || '';
      },
      appendChild(child) {
        child.parentNode = el;
        children.push(child);
        return child;
      },
      remove() {
        if (el.parentNode) {
          const idx = el.parentNode.children.indexOf(el);
          if (idx >= 0) el.parentNode.children.splice(idx, 1);
          el.parentNode = null;
        }
      },
      querySelector(sel) {
        if (!el._bySelector.has(sel)) {
          el._bySelector.set(sel, makeEl('div', sel));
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
      listenerCount() {
        let total = 0;
        for (const set of listeners.values()) total += set.size;
        return total;
      },
    };
    el._selector = selector;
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
      for (const fn of stHandlers.get(ev) || []) fn();
    },
    count() {
      let total = 0;
      for (const s of stHandlers.values()) total += s.size;
      return total;
    },
  };

  const docListeners = new Map();
  const winListeners = new Map();
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;

  globalThis.document = {
    hidden: false,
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
  };

  globalThis.window = {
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
  };

  try {
    let mountCount = 0;
    let lastLoadedN = null;
    const dummyGame = {
      id: 'dummy',
      name: 'Dummy',
      icon: '🧪',
      subtitle: 'test',
      mount(ctx) {
        mountCount += 1;
        const saved = ctx.storage.getGameData('dummy') || { n: 0 };
        let localN = saved.n;
        lastLoadedN = localN;
        return {
          pause() {},
          resume() {},
          unmount() {
            // Mimics dice-probe persisting its in-memory state on unmount
            ctx.storage.setGameData('dummy', { n: localN }, { immediate: true });
          },
        };
      },
    };
    const catalog = [{ ...dummyGame, status: 'ready', phase: 'P0', module: dummyGame }];

    const mem = createMemoryStorage();
    let throwOnWrite = false;
    const backend = {
      getItem: (k) => mem.getItem(k),
      setItem: (k, v) => {
        if (throwOnWrite) throw new Error('QuotaExceededError');
        mem.setItem(k, v);
      },
      removeItem: (k) => mem.removeItem(k),
    };

    const cleanup = mountApp({
      createScheduler,
      createStorageManager,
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
    try {

    assert.equal(body.children.length, 1);
    assert.equal(stSettingsHost.children.length, 1);

    cleanup.__test.openArcade();
    cleanup.__test.launchGame('dummy');
    assert.equal(mountCount, 1);
    assert.equal(lastLoadedN, 0);
    assert.equal(cleanup.__test.isPaused(), false);

    // Neither ST events nor window.blur show a pause banner or lock gameplay
    const rootEl = globalThis.document.getElementById('spa-root');
    assert.equal(rootEl.innerHTML.includes('spa-pause-banner'), false, 'Pause banner DOM must not exist');
    assert.equal(rootEl.innerHTML.includes('data-shell-act="resume"'), false);

    fakeEventSource.emit('GENERATION_STARTED');
    fakeEventSource.emit('CHAT_CHANGED');
    winListeners.get('blur').forEach((fn) => fn());
    assert.equal(cleanup.__test.isPaused(), false);
    assert.equal(cleanup.__test.isSchedulerPaused(), false);
    assert.deepEqual(cleanup.__test.getExternalLocks(), []);

    // Closing modal silently holds modal_closed; reopening resumes immediately without any banner
    cleanup.__test.closeArcade();
    assert.deepEqual(cleanup.__test.getExternalLocks(), ['modal_closed']);
    assert.equal(cleanup.__test.isSchedulerPaused(), true);
    assert.equal(rootEl.innerHTML.includes('spa-pause-banner'), false);

    cleanup.__test.openArcade();
    assert.deepEqual(cleanup.__test.getExternalLocks(), []);
    assert.equal(cleanup.__test.isSchedulerPaused(), false);
    assert.equal(rootEl.innerHTML.includes('spa-pause-banner'), false);

    // Tab hidden silently suspends scheduler without UI; returning visible resumes automatically
    globalThis.document.hidden = true;
    docListeners.get('visibilitychange').forEach((fn) => fn());
    assert.deepEqual(cleanup.__test.getExternalLocks(), ['page_hidden']);
    assert.equal(cleanup.__test.isSchedulerPaused(), true);
    assert.equal(rootEl.innerHTML.includes('spa-pause-banner'), false);

    globalThis.document.hidden = false;
    docListeners.get('visibilitychange').forEach((fn) => fn());
    assert.deepEqual(cleanup.__test.getExternalLocks(), []);
    assert.equal(cleanup.__test.isSchedulerPaused(), false);
    assert.equal(rootEl.innerHTML.includes('spa-pause-banner'), false);

    cleanup.__test.renderLobby();
    assert.equal(cleanup.__test.isPaused(), false);
    cleanup.__test.launchGame('dummy');
    assert.equal(mountCount, 2);

    // Import save while active game holds n=0 must NOT clobber imported n=88
    const importedRoot = {
      version: 1,
      updatedAt: Date.now() + 5000,
      writerTabId: 'import',
      prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'dummy', leftHanded: false },
      games: { dummy: { n: 88 } },
    };
    cleanup.__test.applyImportSaveText(JSON.stringify(importedRoot));
    assert.equal(cleanup.__test.getGameData('dummy').n, 88);
    assert.equal(lastLoadedN, 88);

    // Failed import keeps previous active game & state n=88 intact
    assert.throws(() => cleanup.__test.applyImportSaveText('{bad json'));
    assert.equal(cleanup.__test.getGameData('dummy').n, 88);
    assert.equal(cleanup.__test.getActiveGameId(), 'dummy');

    // Cross-tab acceptIncoming while active game holds n=88 must NOT clobber remote n=99
    const remoteRoot = {
      version: 1,
      updatedAt: Date.now() + 20000,
      writerTabId: 'other_tab',
      prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'dummy', leftHanded: false },
      games: { dummy: { n: 99 } },
    };
    assert.equal(
      cleanup.__test.handleStorageEvent({ key: STORAGE_KEY, newValue: JSON.stringify(remoteRoot) }),
      true,
    );
    assert.equal(cleanup.__test.acceptConflictIncoming(), true);
    assert.equal(cleanup.__test.getGameData('dummy').n, 99);
    assert.equal(lastLoadedN, 99);

    // Even if storage fails during cleanup, DOM and all listeners must be completely removed
    throwOnWrite = true;
    assert.doesNotThrow(() => cleanup());
    assert.equal(body.children.length, 0);
    assert.equal(stSettingsHost.children.length, 0);
    assert.equal(fakeEventSource.count(), 0);
    for (const set of docListeners.values()) assert.equal(set.size, 0);
    for (const set of winListeners.values()) assert.equal(set.size, 0);
    } finally {
      try { cleanup(); } catch (_) {}
    }
  } finally {
    globalThis.window = origWindow;
    globalThis.document = origDocument;
  }
});

test('loadGameCatalog propagates hot-reload cache-bust suffix down to game engine imports', async () => {
  const baseUrl = new URL('../', import.meta.url);
  const { getGameEntry } = await loadGameCatalog(baseUrl, '?v=777');
  const entry = getGameEntry('dice-probe');
  assert.ok(entry?.module);
  assert.match(entry.module.engineModuleUrl, /engine\.js\?v=777$/);
});

test('loadGameCatalog injects and hot-updates every catalog stylesheet including newly added games', async () => {
  const baseUrl = new URL('../', import.meta.url);
  const freecellUrl = new URL('./games/freecell/styles/freecell.css', baseUrl).href;
  const hostLink = {
    tagName: 'LINK',
    rel: 'stylesheet',
    href: 'http://127.0.0.1:8000/style.css',
    attrs: { href: 'style.css' },
    getAttribute(name) {
      return this.attrs[name] ?? null;
    },
    setAttribute(name, value) {
      this.attrs[name] = value;
    },
  };
  const head = {
    children: [
      hostLink,
      {
        tagName: 'LINK',
        rel: 'stylesheet',
        attrs: { href: `${freecellUrl}?v=old` },
        getAttribute(name) {
          return this.attrs[name] ?? null;
        },
        setAttribute(name, value) {
          this.attrs[name] = value;
        },
      },
    ],
    appendChild(link) {
      head.children.push(link);
    },
  };
  const origDocument = globalThis.document;
  globalThis.document = {
    baseURI: 'http://127.0.0.1:8000/',
    head,
    querySelectorAll(selector) {
      return selector === 'link[rel="stylesheet"]' ? head.children : [];
    },
    createElement(tag) {
      return {
        tagName: String(tag).toUpperCase(),
        rel: '',
        attrs: {},
        getAttribute(name) {
          return this.attrs[name] ?? null;
        },
        setAttribute(name, value) {
          this.attrs[name] = value;
        },
      };
    },
  };

  try {
    const { GAME_CATALOG, getGameEntry } = await loadGameCatalog(baseUrl, '?v=csshot');
    const expected = [
      './style.css',
      './games/mahjong/styles/mahjong.css',
      './games/2048/styles/2048.css',
      './games/minesweeper/styles/minesweeper.css',
      './games/freecell/styles/freecell.css',
      './games/sudoku/styles/sudoku.css',
      './games/spider/styles/spider.css',
      './games/tetris/styles/tetris.css',
      './games/watersort/styles/watersort.css',
      './games/snake/styles/snake.css',
      './games/texasholdem/styles/texasholdem.css',
      './games/blackjack/styles/blackjack.css',
      './games/catnest/styles/catnest.css',
      './games/go/styles/go.css',
      './games/gomoku/styles/gomoku.css',
      './games/monopoly/styles/monopoly.css',
    ];
    const hrefs = head.children.map((link) => link.getAttribute('href'));
    assert.equal(hostLink.getAttribute('href'), 'style.css', 'host SillyTavern style.css must NEVER be modified');
    assert.equal(hrefs.length, expected.length + 1, 'host link + one link per plugin stylesheet, no duplicates');
    for (const relPath of expected) {
      assert.ok(
        hrefs.includes(`${new URL(relPath, baseUrl).href}?v=csshot`),
        `${relPath} must be injected with the hot-reload suffix`,
      );
    }
    const freecellLinks = head.children.filter((link) =>
      (link.getAttribute('href') || '').startsWith(freecellUrl),
    );
    assert.equal(freecellLinks.length, 1, 'existing FreeCell link is updated, not duplicated');
    assert.equal(freecellLinks[0].getAttribute('href'), `${freecellUrl}?v=csshot`);

    const readyIds = GAME_CATALOG.filter((entry) => entry.status === 'ready' && !entry.hidden).map(
      (entry) => entry.id,
    );
    assert.deepEqual(
      readyIds,
      ['mahjong', '2048', 'minesweeper', 'freecell', 'sudoku', 'spider', 'tetris', 'watersort', 'snake', 'texasholdem', 'blackjack', 'catnest', 'go', 'gomoku', 'monopoly'],
      'v0.8 registers twelve ready cartridges in lobby order',
    );
    for (const id of readyIds) {
      assert.ok(getGameEntry(id)?.module, `${id} module must load independently`);
      assert.ok(getGameEntry(id)?.stylesheet, `${id} must own a stylesheet for hot reload`);
    }

    assert.equal(getGameEntry('dice-probe')?.hidden, true, 'dice-probe must be hidden from the lobby');
    assert.equal(getGameEntry('dice-probe')?.name, '骰子验机');
    assert.ok(GAME_CATALOG.find((entry) => entry.id === 'freecell')?.stylesheet);
  } finally {
    globalThis.document = origDocument;
  }
});

test('renderLobby renders only visible catalog entries while hidden dice-probe stays launchable by id', async () => {
  const baseUrl = new URL('../', import.meta.url);

  function makeEl(tag = 'div') {
    const listeners = new Map();
    const classSet = new Set();
    const children = [];
    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      className: '',
      hidden: false,
      style: {},
      dataset: {},
      checked: false,
      textContent: '',
      value: '',
      parentNode: null,
      children,
      _bySelector: new Map(),
      classList: {
        add(...names) {
          for (const name of names) classSet.add(name);
        },
        remove(...names) {
          for (const name of names) classSet.delete(name);
        },
        contains(name) {
          return classSet.has(name);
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
        const index = el.parentNode?.children?.indexOf(el) ?? -1;
        if (index >= 0) el.parentNode.children.splice(index, 1);
        el.parentNode = null;
      },
      querySelector(selector) {
        if (!el._bySelector.has(selector)) el._bySelector.set(selector, makeEl());
        return el._bySelector.get(selector);
      },
      getBoundingClientRect: () => ({ left: 10, top: 10, width: 48, height: 48 }),
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      listenerCount() {
        let total = 0;
        for (const set of listeners.values()) total += set.size;
        return total;
      },
    };
    return el;
  }

  const body = makeEl('body');
  const origDocument = globalThis.document;
  const origWindow = globalThis.window;
  globalThis.document = {
    hidden: false,
    body,
    activeElement: { blur() {} },
    createElement: (tag) => makeEl(tag),
    getElementById(id) {
      if (id === 'spa-root') return body.children.find((child) => child.id === 'spa-root') || null;
      return null;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.window = {
    innerWidth: 360,
    innerHeight: 740,
    addEventListener() {},
    removeEventListener() {},
  };

  let cleanup = null;
  try {
    const { GAME_CATALOG, getGameEntry } = await loadGameCatalog(baseUrl, '?v=lobby');
    cleanup = mountApp({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG,
      getGameEntry,
      localVersion: '0.5.1',
      storageBackend: createMemoryStorage(),
    });
    cleanup.__test.openArcade();
    const rootEl = globalThis.document.getElementById('spa-root');
    const html = rootEl.querySelector('.spa-body').innerHTML;
    assert.doesNotMatch(html, /骰子验机/, 'hidden dice-probe must never appear in the lobby');
    assert.doesNotMatch(html, /data-launch-game="dice-probe"/);
    assert.match(html, /data-launch-game="minesweeper"/);
    assert.match(html, /data-launch-game="freecell"/);
    assert.equal(getGameEntry('dice-probe').status, 'ready');
  } finally {
    try {
      cleanup?.();
    } catch (_) {}
    globalThis.document = origDocument;
    globalThis.window = origWindow;
  }
});

test('v0.6.0 shell icon contract: zero-dependency SVG chrome and game badges', () => {
  const emojiRe = /\p{Extended_Pictographic}/u;
  const requiredChrome = ['gamepad', 'back', 'soundOn', 'soundOff', 'settings', 'close', 'sun', 'moon', 'tavern', 'system'];
  const requiredActions = ['mine', 'boom', 'flag', 'pick', 'undo', 'replay', 'newGame', 'sparkle', 'copy', 'modeSmart', 'modeTap', 'clock', 'trophy'];
  const requiredBadges = [
    'mahjong', '2048', 'minesweeper', 'freecell',
    'sudoku', 'spider', 'tetris', 'watersort', 'snake',
    'monopoly', 'bubble', 'breakout',
  ];

  for (const name of requiredChrome) {
    assert.ok(ICON_NAMES.includes(name));
    assert.match(iconSvg(name, { size: 24 }), /^<svg [^>]*viewBox="0 0 24 24"/);
  }
  for (const name of requiredActions) assert.ok(ICON_NAMES.includes(name), `${name} action icon missing`);
  for (const id of requiredBadges) {
    assert.ok(GAME_BADGE_IDS.includes(id));
    assert.equal(emojiRe.test(renderGameBadgeSvg(id)), false);
  }
  assert.match(renderGameBadgeSvg('minesweeper'), /<circle /);
  assert.equal(renderGameBadgeSvg('minesweeper').includes('polygon'), false, 'Mine is circular, never a star');
});

test('same-millisecond tab writes lock storage and stale decisions cannot replace newer conflicts', () => {
  let decision;
  const mgr = createStorageManager({
    backend: createMemoryStorage(), now: () => 2000, tabId: 'a',
    onConflict(payload) { decision = payload; },
  });
  mgr.setGameData('example', { score: 10 }, { immediate: true });
  const remote = (score) => mgr.handleStorageEvent({ key: STORAGE_KEY, newValue: JSON.stringify({
    ...mgr.getSnapshot(), writerTabId: 'b', updatedAt: 2000 + score - 11, games: { example: { score } },
  }) });
  assert.ok(remote(11));
  assert.equal(mgr.isConflictLocked(), true);
  const old = decision;
  assert.ok(remote(12));
  assert.equal(old.acceptIncoming(), false);
  assert.equal(old.keepCurrent({ force: true }), false);
  assert.equal(decision.acceptIncoming(), true);
  assert.equal(mgr.getGameData('example').score, 12);
  assert.equal(decision.keepCurrent({ force: true }), false);
  assert.equal(remote(12), false);
  mgr.dispose();
});

test('blocked localStorage property enters read-only mode and retries without overwriting the save', (t) => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else delete globalThis.localStorage;
  });
  const mem = createMemoryStorage();
  const raw = JSON.stringify({ version: 1, games: { legacy: { score: 123 } } });
  mem.setItem(STORAGE_KEY, raw);
  let denied = true;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() {
    if (denied) throw new Error('access blocked');
    return mem;
  } });
  t.mock.method(console, 'warn', () => {});
  const mgr = createStorageManager();
  assert.ok(mgr.isReadOnly());
  assert.equal(mgr.setGameData('legacy', {}, { immediate: true }), false);
  denied = false;
  mgr.load();
  assert.equal(mgr.getGameData('legacy').score, 123);
  assert.equal(mem.getItem(STORAGE_KEY), raw);
  mgr.dispose();
});

test('continuous gameplay saves the newest progress by the first deadline even without a pause', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const backend = createMemoryStorage();
  const manager = createStorageManager({ backend, debounceMs: 800 });
  for (let step = 1; step <= 16; step++) {
    manager.setGameData('snake', { step });
    t.mock.timers.tick(100);
    if (step < 8) assert.equal(backend.getItem(STORAGE_KEY), null);
    if (step % 8 === 0) assert.equal(JSON.parse(backend.getItem(STORAGE_KEY)).games.snake.step, step);
  }
  manager.dispose();
});

test('shell overlays (.spa-drawer / .spa-records-host / .spa-update-modal-host / .spa-toast) stack strictly above every cartridge modal', async () => {
  const fs = await import('node:fs');
  const styleCss = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const zOf = (sel) => {
    const m = styleCss.match(new RegExp(`\\${sel}\\s*\\{[^}]*z-index:\\s*(\\d+)`, 's'));
    assert.ok(m, `missing z-index for ${sel}`);
    return Number(m[1]);
  };
  const zDrawer = zOf('.spa-drawer');
  const zRecords = zOf('.spa-records-host');
  const zUpdate = zOf('.spa-update-modal-host');
  const zToast = zOf('.spa-toast');
  assert.ok(zDrawer > 48, `drawer z-index ${zDrawer} must exceed max cartridge modal z-index (48)`);
  assert.ok(zRecords > zDrawer, `records z-index ${zRecords} must sit above drawer ${zDrawer}`);
  assert.ok(zUpdate > zRecords, `update modal z-index ${zUpdate} must sit above records ${zRecords} and every cartridge modal`);
  assert.ok(zToast > zUpdate, `toast z-index ${zToast} must sit above update modal ${zUpdate}`);

  const cnCss = fs.readFileSync(new URL('../games/catnest/styles/catnest.css', import.meta.url), 'utf8');
  const cnZ = Number(cnCss.match(/\.cn-modal-backdrop\s*\{[^}]*z-index:\s*(\d+)/s)?.[1] || 0);
  assert.ok(cnZ > 0 && cnZ < zDrawer && cnZ < zUpdate, `catnest modal z-index ${cnZ} must stay below shell overlays`);
});
