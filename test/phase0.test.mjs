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

test('Shell app preserves manual/blur pause across game switches, ignores ST generation, and cleans up on storage failure', () => {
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
    });
    try {

    assert.equal(body.children.length, 1);
    assert.equal(stSettingsHost.children.length, 1);

    cleanup.__test.openArcade();
    cleanup.__test.launchGame('dummy');
    assert.equal(mountCount, 1);
    assert.equal(lastLoadedN, 0);
    assert.equal(cleanup.__test.isPaused(), false);

    // ST generation no longer interrupts or locks local single-player games
    fakeEventSource.emit('GENERATION_STARTED');
    assert.equal(cleanup.__test.isPaused(), false);
    assert.equal(cleanup.__test.isSchedulerPaused(), false);
    assert.deepEqual(cleanup.__test.getExternalLocks(), []);

    // CHAT_CHANGED pauses cleanly without any "仍要继续" override; blur stacks lock and restores "已切换聊天" on focus
    fakeEventSource.emit('CHAT_CHANGED');
    assert.equal(cleanup.__test.isPaused(), true);
    assert.equal(cleanup.__test.isSchedulerPaused(), true);
    const pauseBannerEl = globalThis.document.getElementById('spa-root').querySelector('.spa-pause-banner');
    assert.ok(pauseBannerEl.innerHTML.includes('已切换聊天'));
    assert.ok(pauseBannerEl.innerHTML.includes('data-shell-act="resume"'));

    winListeners.get('blur').forEach((fn) => fn());
    assert.deepEqual(cleanup.__test.getExternalLocks(), ['window_blur']);
    assert.ok(pauseBannerEl.innerHTML.includes('窗口失焦'));
    assert.equal(pauseBannerEl.innerHTML.includes('data-shell-act="resume"'), false, 'Hide clickable resume while external lock is active');

    winListeners.get('focus').forEach((fn) => fn());
    assert.deepEqual(cleanup.__test.getExternalLocks(), []);
    assert.equal(cleanup.__test.isPaused(), true, 'Manual CHAT_CHANGED pause remains after blur clears');
    assert.ok(pauseBannerEl.innerHTML.includes('已切换聊天'), 'Manual pause reason must not be overwritten by transient lock');
    assert.ok(pauseBannerEl.innerHTML.includes('data-shell-act="resume"'));
    cleanup.__test.renderLobby();
    assert.equal(cleanup.__test.isPaused(), false);
    cleanup.__test.launchGame('dummy');
    assert.equal(mountCount, 2);

    // Pure lock blur->focus auto-resumes when not manually paused
    winListeners.get('blur').forEach((fn) => fn());
    assert.deepEqual(cleanup.__test.getExternalLocks(), ['window_blur']);
    assert.equal(cleanup.__test.isPaused(), true);
    assert.equal(cleanup.__test.isSchedulerPaused(), true);

    winListeners.get('focus').forEach((fn) => fn());
    assert.deepEqual(cleanup.__test.getExternalLocks(), []);
    assert.equal(cleanup.__test.isPaused(), false);
    assert.equal(cleanup.__test.isSchedulerPaused(), false);
    assert.equal(cleanup.__test.getPauseBannerHidden(), true);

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
