import fs from 'node:fs';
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
import { ICON_NAMES, GAME_BADGE_IDS, iconSvg, renderGameBadgeSvg } from '../shell/icons.js';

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

/** Route shell timers (boot check, debounce, toasts, fetch aborts) into the fake clock. */
function useFakeGlobalTimers(clock) {
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms = 0, ...args) => clock.setTimeoutFn(() => fn(...args), ms);
  globalThis.clearTimeout = (id) => clock.clearTimeoutFn(id);
  return () => {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  };
}

async function flushAsyncWork(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function makeCustomValidState({
  hands,
  melds = [[], [], [], []],
  dealer = 0,
  currentTurn = 0,
  drawnTile = undefined,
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
    drawnTile: drawnTile !== undefined ? drawnTile : sortedHands[currentTurn][0],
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
      scrollTop: 0,
      _html: '',
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      set innerHTML(v) { this._html = String(v); this.children.length = 0; this._roles?.clear(); },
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
  const docListeners = new Map();
  globalThis.document = {
    createElement: (tag) => makeEl(tag),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
  };
  return {
    container: makeEl('div'),
    pressKey(key, overrides = {}) {
      for (const fn of [...(docListeners.get('keydown') || [])]) {
        fn({ key, stopPropagation() {}, stopImmediatePropagation() {}, ...overrides });
      }
    },
    restore() { globalThis.document = origDoc; },
  };
}

function createFakeShellDom() {
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const byId = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const vvListeners = new Map();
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
          if (sel === '.spa-toast') {
            const add = sub.classList.add;
            sub.classList.add = (name) => {
              add(name);
              if (name === 'spa-toast-show') toasts.push({ kind: sub.dataset.kind, m: sub.textContent });
            };
          }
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
      contains(target) {
        if (target === el) return true;
        for (const sub of el._subEls.values()) {
          if (sub === target || sub.contains(target)) return true;
        }
        return false;
      },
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
  const hostToasts = [];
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

  const visualViewport = {
    width: 360,
    height: 780,
    offsetLeft: 0,
    offsetTop: 0,
    addEventListener(type, fn) {
      if (!vvListeners.has(type)) vvListeners.set(type, new Set());
      vvListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { vvListeners.get(type)?.delete(fn); },
  };

  globalThis.window = {
    innerWidth: 360,
    innerHeight: 740,
    visualViewport,
    SillyTavern: {
      getContext: () => ({
        getRequestHeaders: () => ({ 'X-CSRF-Token': 'test-token' }),
        eventSource,
        eventTypes,
      }),
    },
    toastr: {
      info: (m) => hostToasts.push({ kind: 'info', m }),
      success: (m) => hostToasts.push({ kind: 'success', m }),
      warning: (m) => hostToasts.push({ kind: 'warning', m }),
      error: (m) => hostToasts.push({ kind: 'error', m }),
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
  };

  return {
    toasts, hostToasts,
    extPanel,
    eventSource,
    eventTypes,
    dispatchWin(type, ev = {}) {
      for (const fn of [...(winListeners.get(type) || [])]) fn(ev);
    },
    dispatchVisualViewport(type, ev = {}) {
      for (const fn of [...(vvListeners.get(type) || [])]) fn(ev);
    },
    visualViewportListenerCount(type) {
      return vvListeners.get(type)?.size || 0;
    },
    pressKey(key, ev = {}) {
      for (const fn of [...(docListeners.get('keydown') || [])]) fn({ key, ...ev });
    },
    dispatchDoc(type, ev = {}) {
      for (const fn of [...(docListeners.get(type) || [])]) fn(ev);
    },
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

test('Mahjong portrait anti-jump rows (14/13/11/10 -> 2 rows top-7 anchored; 8/7/5/4/2/1 -> 1 row) & landscape 14-tile single-row mode', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  try {
    // 1. Portrait 14-tile hand -> 2 anchored rows (top 7 + bottom 7 with drawn tile last + gap), Landscape -> 1 single row of 14!
    const tile9B = tilesFromCodes('9B')[0];
    const state14 = makeCustomValidState({
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 2T 5B 5B 9B'),
        tilesFromCodes('1T 1T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 东'),
        tilesFromCodes('4B 6B 7B 8B 东 东 南 南 西 西 中 中 发'),
        tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 西 北 北 北 白 白'),
      ],
      drawnTile: tile9B,
    });
    let saved = JSON.parse(JSON.stringify(state14));
    let prefs = { mahjongLandscape: false };
    const landscapeCalls = [];
    const ctx = {
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
        updatePrefs: (patch) => { prefs = { ...prefs, ...patch }; },
      },
      toast() {},
      getPrefs: () => prefs,
      setLandscape: (val) => {
        prefs = { ...prefs, mahjongLandscape: Boolean(val) };
        landscapeCalls.push(Boolean(val));
        return Boolean(val);
      },
    };

    const getRowSizes = (html) =>
      [...html.matchAll(/<div class="spa-mj-hand-row[^"]*">([\s\S]*?)<\/div>/g)].map(
        (m) => (m[1].match(/data-act="tile-tap"/g) || []).length,
      );

    const inst14 = mahjongGame.mount(ctx);
    const root14 = env.container.children[0];
    assert.deepEqual(getRowSizes(root14.innerHTML), [7, 7], 'Portrait 14 tiles -> 7 + 7');
    assert.equal(root14.innerHTML.includes('spa-mj-hand-slot'), false, 'Portrait 14 tiles uses slot 14 directly');
    const btns14 = [...root14.innerHTML.matchAll(/data-tile-idx="(\d+)"\s+data-tile-id="(\d+)"/g)];
    assert.equal(Number(btns14[btns14.length - 1][2]), tile9B, 'Drawn tile sits at bottom-right');
    assert.ok(root14.innerHTML.includes('spa-mj-hand-drawn-gap'));
    assert.equal(root14.classList.contains('spa-mj-landscape'), false);

    // Discard 9B -> 13 tiles keeps row 1 at 7 tiles and reserves hidden 14th slot in row 2 (zero standing tile shift!)
    root14.clickButton({ act: 'tile-tap', tileIdx: String(state14.hands[0].lastIndexOf(tile9B)) });
    root14.clickButton({ act: 'tile-tap', tileIdx: String(state14.hands[0].lastIndexOf(tile9B)) });
    assert.deepEqual(getRowSizes(root14.innerHTML), [7, 6], 'Portrait 13 tiles -> 7 + 6 (+ reserved 14th slot)');
    assert.ok(root14.innerHTML.includes('spa-mj-hand-slot'), 'Portrait 13 tiles reserves hidden drawn slot');

    // Toggle landscape -> 13 tiles single row in 4-side table layout
    root14.clickButton({ act: 'toggle-landscape' });
    assert.deepEqual(landscapeCalls, [true]);
    assert.equal(root14.classList.contains('spa-mj-landscape'), true);
    assert.deepEqual(getRowSizes(root14.innerHTML), [13], 'Landscape stays 1 single row');
    assert.ok(root14.innerHTML.includes('spa-mj-ls-middle'));
    assert.ok(root14.innerHTML.includes('>竖屏</button>'));

    // Toggle back to portrait
    root14.clickButton({ act: 'toggle-landscape' });
    assert.deepEqual(landscapeCalls, [true, false]);
    assert.equal(root14.classList.contains('spa-mj-landscape'), false);
    assert.deepEqual(getRowSizes(root14.innerHTML), [7, 6]);
    inst14.unmount();

    // 1b. Portrait 11 & 10 tiles (1 meld) -> stable row 1 at 7 tiles + reserved drawn slot in row 2 (7+4 -> 7+3+slot)
    const tile6W = tilesFromCodes('6W')[0];
    const state11 = makeCustomValidState({
      melds: [[{ type: 'chi', tiles: tilesFromCodes('1W 2W 3W'), from: 3 }], [], [], []],
      hands: [
        tilesFromCodes('4W 5W 6W 7W 8W 9W 1T 2T 3T 4T 5T'),
        tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 东 东 南 南'),
        tilesFromCodes('1T 2T 3T 6T 7T 8T 9T 西 西 北 北 中 中'),
        tilesFromCodes('4W 5W 6W 7W 8W 9W 6T 7T 8T 9T 发 发 白'),
      ],
      drawnTile: tile6W,
    });
    saved = JSON.parse(JSON.stringify(state11));
    const inst11 = mahjongGame.mount(ctx);
    const root11 = env.container.children[0];
    assert.deepEqual(getRowSizes(root11.innerHTML), [7, 4], 'Portrait 11 tiles -> 7 + 4');
    const idx6W = state11.hands[0].lastIndexOf(tile6W);
    root11.clickButton({ act: 'tile-tap', tileIdx: String(idx6W) });
    root11.clickButton({ act: 'tile-tap', tileIdx: String(idx6W) });
    assert.deepEqual(getRowSizes(root11.innerHTML), [7, 3], 'Portrait 10 tiles -> 7 + 3 (+ reserved drawn slot)');
    assert.ok(root11.innerHTML.includes('spa-mj-hand-slot'));
    inst11.unmount();

    // 2. Portrait 8<->7 hand (2 melds) keeps spa-mj-hand-row-8 & reserved 8th slot so tiles never resize or jump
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

    saved = JSON.parse(JSON.stringify(state8));
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];

    assert.deepEqual(getRowSizes(root.innerHTML), [8], 'Portrait 8 tiles must stay 1 row');
    assert.ok(root.innerHTML.includes('spa-mj-hand-row-8'));
    const tileBtns = [...root.innerHTML.matchAll(/data-tile-idx="(\d+)"\s+data-tile-id="(\d+)"/g)];
    assert.equal(tileBtns.length, 8);
    // Drawn tile (last 8W at real index 4) must appear LAST in visual order with gap
    const lastBtn = tileBtns[tileBtns.length - 1];
    assert.equal(Number(lastBtn[2]), tile8W);
    assert.equal(Number(lastBtn[1]), 4);
    assert.ok(root.innerHTML.includes('spa-mj-hand-drawn-gap'));

    // Tapping twice on drawn tile's real index discards 8W, leaving 7 tiles in spa-mj-hand-row-8 + hidden 8th slot!
    root.clickButton({ act: 'tile-tap', tileIdx: '4' });
    root.clickButton({ act: 'tile-tap', tileIdx: '4' });
    assert.equal(saved.discards.length, 1);
    assert.equal(saved.discards[0].tile, tile8W);
    assert.equal(saved.hands[0].length, 7);
    assert.deepEqual(getRowSizes(root.innerHTML), [7], 'Portrait 7 tiles stays 1 row');
    assert.ok(root.innerHTML.includes('spa-mj-hand-row-8') && root.innerHTML.includes('spa-mj-hand-slot'), 'Portrait 7 tiles preserves 8-tile sizing & slot');
    inst.unmount();

    // 2b. Portrait 2-meld 8 tiles WITHOUT drawnTile (post-chi/pong) stays [8] row-8 with NO extra slot, then 7 + slot on discard
    const state8NoDraw = makeCustomValidState({
      melds: [
        [
          { type: 'chi', tiles: tilesFromCodes('3W 4W 5W'), from: 3 },
          { type: 'pong', tiles: tilesFromCodes('北 北 北'), from: 2 },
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
      drawnTile: null,
    });
    saved = JSON.parse(JSON.stringify(state8NoDraw));
    const inst8NoDraw = mahjongGame.mount(ctx);
    const root8NoDraw = env.container.children[0];
    assert.deepEqual(getRowSizes(root8NoDraw.innerHTML), [8], 'Post-chi/pong 8 tiles stays single row (not 7+1)');
    assert.ok(root8NoDraw.innerHTML.includes('spa-mj-hand-row-8'));
    assert.equal(root8NoDraw.innerHTML.includes('spa-mj-hand-slot'), false, 'Post-chi/pong 8 tiles must not append overflowing 9th slot');
    root8NoDraw.clickButton({ act: 'tile-tap', tileIdx: '0' });
    root8NoDraw.clickButton({ act: 'tile-tap', tileIdx: '0' });
    assert.deepEqual(getRowSizes(root8NoDraw.innerHTML), [7], 'After discard leaves 7 standing tiles in 1 row');
    assert.ok(root8NoDraw.innerHTML.includes('spa-mj-hand-row-8') && root8NoDraw.innerHTML.includes('spa-mj-hand-slot'));
    inst8NoDraw.unmount();

    // 3. 5->4 (3 melds) and 2->1 (4 melds) endgame hands keep 1 row + reserved drawn slot
    const tile5T = tilesFromCodes('5T')[0];
    const state5 = makeCustomValidState({
      melds: [
        [
          { type: 'chi', tiles: tilesFromCodes('1W 2W 3W'), from: 3 },
          { type: 'pong', tiles: tilesFromCodes('4W 4W 4W'), from: 2 },
          { type: 'pong', tiles: tilesFromCodes('5W 5W 5W'), from: 1 },
        ],
        [],
        [],
        [],
      ],
      hands: [
        tilesFromCodes('2T 3T 5T 中 发'),
        tilesFromCodes('6W 7W 8W 9W 1T 4T 6T 7T 8T 9T 东 东 南'),
        tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 西 西 北 北'),
        tilesFromCodes('6W 7W 8W 9W 1T 4T 6T 7T 8T 9T 白 白 白'),
      ],
      drawnTile: tile5T,
    });
    saved = JSON.parse(JSON.stringify(state5));
    const inst5 = mahjongGame.mount(ctx);
    const root5 = env.container.children[0];
    assert.deepEqual(getRowSizes(root5.innerHTML), [5], 'Portrait 5 tiles -> 1 row');
    root5.clickButton({ act: 'tile-tap', tileIdx: String(state5.hands[0].lastIndexOf(tile5T)) });
    root5.clickButton({ act: 'tile-tap', tileIdx: String(state5.hands[0].lastIndexOf(tile5T)) });
    assert.deepEqual(getRowSizes(root5.innerHTML), [4], 'Portrait 4 tiles -> 1 row');
    assert.ok(root5.innerHTML.includes('spa-mj-hand-slot'));
    inst5.unmount();

    const tileFa = tilesFromCodes('发')[0];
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
      drawnTile: tileFa,
    });
    saved = JSON.parse(JSON.stringify(state2));
    const inst2 = mahjongGame.mount(ctx);
    const root2 = env.container.children[0];
    assert.deepEqual(getRowSizes(root2.innerHTML), [2], 'Portrait 2 tiles -> 1 row');
    root2.clickButton({ act: 'tile-tap', tileIdx: String(state2.hands[0].lastIndexOf(tileFa)) });
    root2.clickButton({ act: 'tile-tap', tileIdx: String(state2.hands[0].lastIndexOf(tileFa)) });
    assert.deepEqual(getRowSizes(root2.innerHTML), [1], 'Portrait 1 tile -> 1 row');
    assert.ok(root2.innerHTML.includes('spa-mj-hand-slot'));
    inst2.unmount();

    // 4. round_over settlement hands (14 tiles & 2-meld 8 tiles, drawnTile=null) keep [7,7] and [8] row-8 with ZERO extra slot
    const win14 = dispatchMahjongCommand(
      makeCustomValidState({
        hands: [
          tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 2T 5B 5B 5B'),
          tilesFromCodes('1T 1T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 东'),
          tilesFromCodes('4B 6B 7B 8B 东 东 南 南 西 西 中 中 发'),
          tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 北 北 白 发 白 中'),
        ],
        drawnTile: tilesFromCodes('5B')[0],
      }),
      { type: 'SELF_HU', seat: 0 },
    ).state;
    assert.equal(win14.phase, 'round_over');
    saved = JSON.parse(JSON.stringify(win14));
    const instWin14 = mahjongGame.mount(ctx);
    const rootWin14 = env.container.children[0];
    assert.deepEqual(getRowSizes(rootWin14.innerHTML), [7, 7]);
    assert.equal(rootWin14.innerHTML.includes('spa-mj-hand-slot'), false, 'round_over 14 tiles must not overflow with 15th slot');
    instWin14.unmount();

    const win8 = dispatchMahjongCommand(
      makeCustomValidState({
        melds: [
          [
            { type: 'chi', tiles: tilesFromCodes('3W 4W 5W'), from: 3 },
            { type: 'pong', tiles: tilesFromCodes('北 北 北'), from: 2 },
          ],
          [],
          [],
          [],
        ],
        hands: [
          tilesFromCodes('2W 2W 2W 8W 8W 7T 8T 9T'),
          tilesFromCodes('1W 1W 1W 6W 7W 9W 1T 2T 3T 4T 5T 6T 东'),
          tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 南 南 西 西'),
          tilesFromCodes('2W 3W 4W 6W 7W 9W 1B 2B 3B 4B 中 中 发'),
        ],
        drawnTile: tilesFromCodes('8W')[0],
      }),
      { type: 'SELF_HU', seat: 0 },
    ).state;
    assert.equal(win8.phase, 'round_over');
    saved = JSON.parse(JSON.stringify(win8));
    const instWin8 = mahjongGame.mount(ctx);
    const rootWin8 = env.container.children[0];
    assert.deepEqual(getRowSizes(rootWin8.innerHTML), [8], 'round_over 2-meld 8 tiles stays single row [8]');
    assert.ok(rootWin8.innerHTML.includes('spa-mj-hand-row-8'));
    assert.equal(rootWin8.innerHTML.includes('spa-mj-hand-slot'), false, 'round_over 8 tiles must not append 9th slot');
    instWin8.unmount();
  } finally {
    env.restore();
  }
});

test('Mahjong RESTART_ROUND works in playing/awaiting_reaction (clearing stale timers), and is rejected on round_over', () => {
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
    // Unlimited reaction window has no countdown timer
    assert.equal(scheduler.pendingCount(), 0);
    assert.equal(root.innerHTML.includes('data-role="rx-sec"'), false);

    // 1st click only arms confirmation
    root.clickButton({ act: 'restart-round' });
    assert.ok(root.innerHTML.includes('确认重开?'));
    assert.equal(saved.phase, 'awaiting_reaction');

    // 2nd click restarts round: dealer 0 draws, roundNo/scores preserved
    root.clickButton({ act: 'restart-round' });
    assert.equal(saved.phase, 'playing');
    assert.equal(saved.currentTurn, 0);
    assert.equal(saved.roundNo, 4);
    assert.deepEqual(saved.scores, [120, 88, 96, 96]);
    assert.equal(saved.discards.length, 0);
    assert.equal(scheduler.pendingCount(), 0);
    assertTileConservation(saved);
    inst.unmount();

    // 1b. AI turn -> RESTART_ROUND cancels pending AI timer cleanly (no stale AI discard)
    const aiTurnState = makeCustomValidState({
      dealer: 0,
      currentTurn: 1,
      roundNo: 4,
      scores: [120, 88, 96, 96],
      hands: [
        tilesFromCodes('2W 3W 5W 6W 1T 2T 3T 7T 8T 9T 东 东 南'),
        tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 西 西 北 北 北'),
        tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 中 中 发 发'),
        tilesFromCodes('4W 1W 1W 7W 8W 9W 1B 2B 3B 7B 8B 9B 白'),
      ],
    });
    saved = JSON.parse(JSON.stringify(aiTurnState));
    const instAi = mahjongGame.mount(ctx);
    const rootAi = env.container.children[0];
    assert.equal(scheduler.pendingCount(), 1, 'AI turn timer must be scheduled');
    rootAi.clickButton({ act: 'restart-round' });
    rootAi.clickButton({ act: 'restart-round' });
    assert.equal(saved.currentTurn, 0);
    assert.equal(scheduler.pendingCount(), 0, 'Stale AI timer must be cleared when restarting to player turn');
    instAi.unmount();

    // 2. round_over: RESTART_ROUND is rejected by engine & hidden in UI to prevent double-scoring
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
    assert.throws(() => dispatchMahjongCommand(overState, { type: 'RESTART_ROUND' }), /Cannot restart a finished round/);
    saved = JSON.parse(JSON.stringify(overState));

    const instOver = mahjongGame.mount(ctx);
    const rootOver = env.container.children[0];
    assert.equal(rootOver.innerHTML.includes('data-act="restart-round"'), false, 'Restart button hidden on settlement');
    // Arm reset-match, then clicking toggle-guide disarms reset-match
    rootOver.clickButton({ act: 'reset-match' });
    assert.ok(rootOver.innerHTML.includes('再点确认重置'));
    rootOver.clickButton({ act: 'toggle-guide' });
    assert.equal(rootOver.innerHTML.includes('再点确认重置'), false, 'resetArmed must disarm on other button clicks');
    instOver.unmount();
  } finally {
    env.restore();
  }
});

test('Mahjong armed restart/reset auto-disarm after 3s and a hidden backdrop never eats Escape', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  const makeCtx = (getSaved, setSaved) => ({
    container: env.container,
    scheduler,
    sound: { play() {} },
    storage: {
      getGameData: () => JSON.parse(JSON.stringify(getSaved())),
      setGameData: (_id, data) => setSaved(JSON.parse(JSON.stringify(data))),
    },
    toast() {},
    getPrefs: () => ({}),
  });

  try {
    // 1. restart-round arm expires after exactly 3000ms.
    let saved = JSON.parse(JSON.stringify(makeCustomValidState({
      dealer: 0,
      currentTurn: 0,
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 1T 2T 3T 5B 5B'),
        tilesFromCodes('1T 1T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 东'),
        tilesFromCodes('4B 6B 7B 8B 东 东 南 南 西 西 中 中 发'),
        tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 西 北 北 北 白 白'),
      ],
    })));
    const inst = mahjongGame.mount(makeCtx(() => saved, (data) => { saved = data; }));
    const root = env.container.children[0];
    root.clickButton({ act: 'restart-round' });
    assert.match(root.innerHTML, /确认重开/);
    clock.advance(2999);
    assert.match(root.innerHTML, /确认重开/, 'the confirmation is still armed before 3s');
    clock.advance(1);
    assert.doesNotMatch(root.innerHTML, /确认重开/, 'restartArmed clears itself after 3s');

    // 2. Hidden shell backdrop: don't swallow the global Escape (e.g. after
    // closing the arcade the game stays mounted inside [hidden]).
    root.clickButton({ act: 'tile-tap', tileIdx: '0' });
    assert.match(root.innerHTML, /spa-mj-hand-selected/);
    root.closest = (selector) => (selector === '.spa-backdrop[hidden]' ? { hidden: true } : null);
    let stopped = false;
    env.pressKey('Escape', {
      stopPropagation() { stopped = true; },
      stopImmediatePropagation() { stopped = true; },
    });
    assert.equal(stopped, false, 'a hidden game must let Escape reach the shell');
    assert.match(root.innerHTML, /spa-mj-hand-selected/, 'hidden game must not consume the key either');

    root.closest = () => null;
    let visibleStopped = false;
    env.pressKey('Escape', {
      stopPropagation() { visibleStopped = true; },
      stopImmediatePropagation() { visibleStopped = true; },
    });
    assert.equal(visibleStopped, true, 'a visible game still owns Escape for its open selection');
    inst.unmount();

    // 3. reset-match arm on a finished round also expires after 3s.
    saved = JSON.parse(JSON.stringify(makeCustomValidState({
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
    })));
    saved = JSON.parse(JSON.stringify(dispatchMahjongCommand(saved, { type: 'SELF_HU', seat: 0 }).state));
    assert.equal(saved.phase, 'round_over');
    const over = mahjongGame.mount(makeCtx(() => saved, (data) => { saved = data; }));
    const overRoot = env.container.children[0];
    overRoot.clickButton({ act: 'reset-match' });
    assert.match(overRoot.innerHTML, /再点确认重置/);
    clock.advance(2999);
    assert.match(overRoot.innerHTML, /再点确认重置/);
    clock.advance(1);
    assert.doesNotMatch(overRoot.innerHTML, /再点确认重置/, 'resetArmed clears itself after 3s');
    over.unmount();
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

test('Storage migrates legacy st_pocket_arcade_v1 saves into st_catcart_v1, resetting the retired leftHanded pref', () => {
  const storageBackend = createMemoryStorage();
  const legacySave = {
    version: 1,
    updatedAt: 1234,
    writerTabId: 'legacy-tab',
    prefs: {
      fabVisible: false,
      fabPos: { x: 12, y: 34 },
      muted: true,
      lastGameId: 'mahjong',
      leftHanded: true,
      mahjongGuideDismissed: true,
      mahjongLandscape: true,
      theme: 'dark',
    },
    games: { mahjong: { roundNo: 3, scores: [88, 96, 100, 92] } },
  };
  storageBackend.setItem('st_pocket_arcade_v1', JSON.stringify(legacySave));

  const storage = createStorageManager({ backend: storageBackend, debounceMs: 0, now: () => 2000 });
  const snapshot = storage.getSnapshot();
  // leftHanded is a retired toggle: an old save that enabled it must be reset
  // instead of keeping players stuck in a reversed Mahjong action bar forever.
  const migratedPrefs = {
    ...legacySave.prefs,
    leftHanded: false,
    autoCheckUpdate: true,
    replyNoticeEnabled: true,
    replyScrollTopEnabled: true,
    texasholdemGuideDismissed: false,
    catnestPetGuideSeen: false,
    monopolyGuideSeen: false,
    goTutorialDismissed: false,
    goAdvisor: true,
    goShowTerritory: false,
    goShowAtari: true,
    goConfirmTap: null,
    gomokuAdvisor: true,
    gomokuShowNumbers: false,
    gomokuConfirmTap: false,
    leaderboardEnabled: true,
    leaderboardNoticeDismissed: false,
    spiderLandscape: false,
    catnestLandscape: false,
    gameOrder: [],
    hiddenGames: [],
  };

  assert.equal(snapshot.prefs.leftHanded, false, 'Retired leftHanded is forcibly reset to false');
  assert.deepEqual(
    snapshot.prefs,
    migratedPrefs,
    'Legacy prefs survive the key migration with leftHanded reset, auto update on, Spider landscape off and an empty cartridge order',
  );
  assert.deepEqual(snapshot.games, legacySave.games, 'Legacy game data survives the key migration');
  assert.equal(snapshot.updatedAt, 1234, 'Migrated save keeps its original timestamp');
  assert.equal(snapshot.writerTabId, 'legacy-tab', 'Migrated save keeps its original writer');
  assert.equal(storage.getGameData('mahjong').roundNo, 3, 'Migration exposes the legacy game save to the shell');

  const migratedRaw = storageBackend.getItem('st_catcart_v1');
  assert.ok(migratedRaw, 'Migrated save is written back to the new storage key');
  assert.deepEqual(
    JSON.parse(migratedRaw),
    { ...legacySave, prefs: migratedPrefs },
    'Write-back preserves legacy fields, resets leftHanded and adds auto update, Spider landscape + a clean gameOrder',
  );
  assert.equal(JSON.parse(migratedRaw).prefs.leftHanded, false, 'Write-back persists the retired pref as false');
  assert.equal(
    storageBackend.getItem('st_pocket_arcade_v1'),
    JSON.stringify(legacySave),
    'Legacy key is retained for rollback safety',
  );

  // Once the new key exists it wins over the legacy key, so migration runs once.
  const newerSave = { ...legacySave, updatedAt: 5000, games: { mahjong: { roundNo: 9 } } };
  storageBackend.setItem('st_catcart_v1', JSON.stringify(newerSave));
  const reloaded = createStorageManager({ backend: storageBackend, debounceMs: 0, now: () => 6000 });
  assert.equal(reloaded.getSnapshot().games.mahjong.roundNo, 9, 'New key takes precedence over the legacy key');
  assert.equal(reloaded.getSnapshot().updatedAt, 5000);
  assert.equal(reloaded.getSnapshot().prefs.leftHanded, false, 'Reloading a save that still holds leftHanded:true also resets it');
});

test('Auto update pref defaults on, toggles/persists in the drawer, and silences boot/openArcade checks when off', async () => {
  const clock = createFakeClock();
  const restoreTimers = useFakeGlobalTimers(clock);
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  const requests = [];
  let cleanup = null;
  try {
    const fetchImpl = async (url) => {
      requests.push(String(url));
      return {
        ok: false,
        status: 404,
        async json() { return null; },
        async text() { return ''; },
      };
    };
    cleanup = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: [],
      getGameEntry: () => null,
      folderName: 'st-catcart',
      localVersion: '0.1.1',
      fetchImpl,
      storageBackend,
    });

    const rootEl = globalThis.document.getElementById('spa-root');
    const backdropEl = rootEl.querySelector('.spa-backdrop');
    const drawerEl = rootEl.querySelector('.spa-drawer');
    const clickShellAct = (act) => {
      const btn = { dataset: { shellAct: act }, closest: (sel) => (sel === '[data-shell-act]' ? btn : null) };
      backdropEl.dispatch('click', { target: btn });
    };
    const changeDrawerPref = (pref, checked) => {
      const input = {
        dataset: { pref },
        checked: Boolean(checked),
        closest: (sel) => (sel === 'input[data-pref]' ? input : null),
      };
      drawerEl.dispatch('change', { target: input });
    };

    assert.equal(cleanup.__test.getPrefs().autoCheckUpdate, true, 'autoCheckUpdate defaults to true');

    cleanup.__test.openArcade();
    await flushAsyncWork();
    assert.ok(requests.length > 0, 'Auto update enabled: openArcade starts a silent check');
    clickShellAct('data');
    await flushAsyncWork();
    assert.match(drawerEl.innerHTML, /data-pref="autoCheckUpdate"\s+checked/);
    assert.ok(drawerEl.innerHTML.includes('已开启自动检测；支持一键拉取最新代码并热更新（免刷新）'));
    assert.equal(drawerEl.innerHTML.includes('data-pref="leftHanded"'), false);

    // Turning auto update off cancels the still-pending 3s boot check.
    changeDrawerPref('autoCheckUpdate', false);
    assert.equal(cleanup.__test.getPrefs().autoCheckUpdate, false);
    assert.equal(
      drawerEl.querySelector('[data-role="drawer-update-status"]').textContent,
      '已关闭自动检测，可随时手动检查或一键热更新',
    );
    const requestsAfterDisable = requests.length;
    clock.advance(3000);
    await flushAsyncWork();
    assert.equal(requests.length, requestsAfterDisable, 'Cancelled bootCheckTimer must not fire a network request');

    // Closed then reopened lobby must not auto-check while the preference is off.
    cleanup.__test.closeArcade();
    cleanup.__test.openArcade();
    await flushAsyncWork();
    assert.equal(requests.length, requestsAfterDisable, 'autoCheckUpdate=false gates openArcade background checks');

    clickShellAct('data');
    await flushAsyncWork();
    changeDrawerPref('autoCheckUpdate', true);
    assert.equal(cleanup.__test.getPrefs().autoCheckUpdate, true);
    assert.equal(
      drawerEl.querySelector('[data-role="drawer-update-status"]').textContent,
      '已开启自动检测；支持一键拉取最新代码并热更新（免刷新）',
    );
    await flushAsyncWork();
    assert.equal(requests.length, requestsAfterDisable, 'Re-enabling within 60s must respect the check throttle');

    clock.advance(1000);
    assert.equal(JSON.parse(storageBackend.getItem('st_catcart_v1')).prefs.autoCheckUpdate, true, 'Enabled state persists');
    changeDrawerPref('autoCheckUpdate', false);
    clock.advance(1000);
    assert.equal(JSON.parse(storageBackend.getItem('st_catcart_v1')).prefs.autoCheckUpdate, false, 'Disabled state persists');

    // A host that explicitly passes autoCheckUpdate:false must stay fully offline
    // even when the persisted switch is flipped back on inside the drawer.
    cleanup();
    cleanup = null;
    const forcedRequests = [];
    const forcedCleanup = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: [],
      getGameEntry: () => null,
      folderName: 'st-catcart',
      localVersion: '0.1.1',
      autoCheckUpdate: false,
      fetchImpl: async (url) => {
        forcedRequests.push(String(url));
        return { ok: false, status: 404, async json() { return null; }, async text() { return ''; } };
      },
      storageBackend,
    });
    try {
      const forcedRoot = globalThis.document.getElementById('spa-root');
      const forcedBackdrop = forcedRoot.querySelector('.spa-backdrop');
      const forcedDrawer = forcedRoot.querySelector('.spa-drawer');
      forcedCleanup.__test.openArcade();
      await flushAsyncWork();
      const forcedBtn = { dataset: { shellAct: 'data' }, closest: (sel) => (sel === '[data-shell-act]' ? forcedBtn : null) };
      forcedBackdrop.dispatch('click', { target: forcedBtn });
      await flushAsyncWork();
      const forcedInput = {
        dataset: { pref: 'autoCheckUpdate' },
        checked: true,
        closest: (sel) => (sel === 'input[data-pref]' ? forcedInput : null),
      };
      forcedDrawer.dispatch('change', { target: forcedInput });
      assert.equal(forcedCleanup.__test.getPrefs().autoCheckUpdate, true);
      await flushAsyncWork();
      assert.equal(forcedRequests.length, 0, 'Host autoCheckUpdate:false always disables automatic network checks');
    } finally {
      forcedCleanup();
    }
  } finally {
    try {
      cleanup?.();
    } finally {
      restoreTimers();
      env.restore();
    }
  }
});

test('Auto update silent boot check while lobby is closed defers a single toast until openArcade and never repeats it', async () => {
  const clock = createFakeClock();
  const restoreTimers = useFakeGlobalTimers(clock);
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  let networkFail = false;
  let cleanup = null;
  try {
    const fetchImpl = async (url) => {
      if (networkFail) throw new Error('network down');
      const u = String(url);
      if (u === '/api/extensions/discover') {
        return { ok: true, async json() { return [{ name: 'third-party/st-catcart', type: 'global' }]; } };
      }
      if (u === '/api/extensions/version') {
        return { ok: true, async json() { return { isUpToDate: false }; } };
      }
      if (u.includes('api.github.com/repos/catmi1/st-catcart/contents/manifest.json')) {
        return { ok: true, async json() { return { version: '0.2.0', release_notes: ['修复测试问题', '新增更新说明弹窗'] }; } };
      }
      return { ok: false, status: 404, async text() { return ''; } };
    };
    cleanup = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: [],
      getGameEntry: () => null,
      folderName: 'st-catcart',
      localVersion: '0.1.1',
      fetchImpl,
      storageBackend,
    });

    const versionToasts = () => env.toasts.filter((t) => t.kind === 'info' && t.m.includes('发现新版本'));

    clock.advance(3000);
    await flushAsyncWork(8);
    assert.equal(cleanup.__test.getUpdateState().hasUpdate, true, 'Boot silent check finds the newer manifest');
    assert.equal(versionToasts().length, 0, 'Closed lobby must stay undisturbed by silent background checks');

    cleanup.__test.openArcade();
    await flushAsyncWork();
    assert.equal(versionToasts().length, 1, 'Opening the lobby surfaces the discovered update exactly once');
    assert.ok(versionToasts()[0].m.includes('v0.2.0'));
    assert.ok(versionToasts()[0].m.includes('点右上角设置即可热更新'));
    assert.equal(cleanup.__test.isUpdateModalOpen(), true, 'Auto-detected update opens release notes modal once on lobby open');
    assert.match(cleanup.__test.getUpdateModalHtml(), /发现新版本 v0\.2\.0/);
    assert.match(cleanup.__test.getUpdateModalHtml(), /修复测试问题[\s\S]*新增更新说明弹窗/);
    cleanup.__test.closeUpdateModal();
    assert.equal(cleanup.__test.isUpdateModalOpen(), false);
    assert.deepEqual(env.hostToasts, []);
    const notice = globalThis.document.getElementById('spa-root').querySelector('.spa-toast');
    assert.equal(notice.classList.contains('spa-toast-show'), true);
    assert.equal(notice.textContent, versionToasts()[0].m);
    clock.advance(1800);
    assert.equal(notice.classList.contains('spa-toast-show'), true);
    clock.advance(400);
    assert.equal(notice.classList.contains('spa-toast-show'), false);

    cleanup.__test.closeArcade();
    cleanup.__test.openArcade();
    await flushAsyncWork();
    assert.equal(versionToasts().length, 1, 'Same remote version must not toast again on reopen');

    const sameVersion = await cleanup.__test.checkExtensionUpdate({ silent: true });
    assert.equal(sameVersion.hasUpdate, true);
    assert.equal(versionToasts().length, 1, 'Repeated silent checks for the same version stay quiet');
    assert.equal(cleanup.__test.isUpdateModalOpen(), false, 'Repeated silent checks do not re-open dismissed modal');

    const manualCheck = await cleanup.__test.checkExtensionUpdate({ silent: false });
    assert.equal(manualCheck.hasUpdate, true);
    assert.equal(cleanup.__test.isUpdateModalOpen(), true, 'Manual check opens release notes modal immediately');
    cleanup.__test.closeUpdateModal();

    networkFail = true;
    const failed = await cleanup.__test.checkExtensionUpdate({ silent: true });
    assert.equal(failed.hasUpdate, false);
    assert.equal(versionToasts().length, 1, 'Failed silent network checks never nudge the player');
    assert.equal(env.toasts.some((t) => t.kind === 'warning' || t.kind === 'error'), false);
  } finally {
    try {
      cleanup?.();
    } finally {
      restoreTimers();
      env.restore();
    }
  }
});

test('Auto update check while the lobby is already open toasts immediately, then boot re-check stays quiet', async () => {
  const clock = createFakeClock();
  const restoreTimers = useFakeGlobalTimers(clock);
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  let cleanup = null;
  try {
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u === '/api/extensions/discover') {
        return { ok: true, async json() { return [{ name: 'third-party/st-catcart', type: 'global' }]; } };
      }
      if (u === '/api/extensions/version') {
        return { ok: true, async json() { return { isUpToDate: true }; } };
      }
      if (u.includes('api.github.com/repos/catmi1/st-catcart/contents/manifest.json')) {
        return { ok: true, async json() { return { version: '0.2.0', release_notes: ['修复测试问题', '新增更新说明弹窗'] }; } };
      }
      return { ok: false, status: 404, async text() { return ''; } };
    };
    cleanup = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: [],
      getGameEntry: () => null,
      folderName: 'st-catcart',
      localVersion: '0.1.1',
      fetchImpl,
      storageBackend,
    });

    const versionToasts = () => env.toasts.filter((t) => t.kind === 'info' && t.m.includes('发现新版本'));

    cleanup.__test.openArcade();
    await flushAsyncWork();
    assert.equal(versionToasts().length, 1, 'Open lobby shows the new-version toast as soon as the check returns');

    clock.advance(3000);
    await flushAsyncWork(8);
    assert.equal(versionToasts().length, 1, 'The later boot check must not duplicate the same version toast');
  } finally {
    try {
      cleanup?.();
    } finally {
      restoreTimers();
      env.restore();
    }
  }
});

test('Shell hot-update happy path, legacy pause snapshot discard, live snapshot, and silent up-to-date status reset', async () => {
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
          return [{ name: 'third-party/st-catcart', type: 'global' }];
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
    if (String(url).includes('api.github.com/repos/catmi1/st-catcart/contents/manifest.json')) {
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
      folderName: 'st-catcart',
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

    // window.blur must NOT pause or add external pause lock (Android rotation / popup safe)
    env.dispatchWin('blur');
    assert.equal(activeCleanup.__test.isPaused(), false);
    assert.deepEqual(activeCleanup.__test.getExternalLocks(), []);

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
    assert.deepEqual(JSON.parse(updateReq.body), { extensionName: 'st-catcart', global: true });
    assert.equal(activeCleanup.__test.isOpen(), true);
    assert.equal(activeCleanup.__test.getActiveGameId(), 'mahjong');
    assert.equal(mountedGameId, 'mahjong');
    assert.equal(activeCleanup.__test.isPaused(), false);
    assert.equal(globalThis.document.getElementById('spa-root').innerHTML.includes('spa-pause-banner'), false);
    assert.deepEqual(activeCleanup.__test.getExternalLocks(), []);
    assert.equal(globalThis.window.__stCatCartHotRestore, undefined);
    assert.ok(env.toasts.some((t) => t.kind === 'success' && t.m.includes('0.2.0')));
    assert.deepEqual(env.hostToasts, []);

    // Live snapshot check: user closes arcade while /api/extensions/update is in flight -> reload must NOT reopen it
    onUpdateRequest = async () => {
      activeCleanup.__test.closeArcade();
    };
    const ok2 = await activeCleanup.__test.performHotUpdate();
    assert.equal(ok2, true);
    assert.equal(activeCleanup.__test.isOpen(), false, 'Snapshot taken right before hotReload must reflect closed modal');

    // Legacy v0.1.2~v0.1.4 hot-restore migration (v0.1.5):
    // Any stale pauseReason/pauseOrigin/externalPauseLocks in old snapshots MUST be ignored with zero pause banner!
    activeCleanup();
    globalThis.window.__stCatCartHotRestore = {
      wasOpen: true,
      activeGameId: 'mahjong',
      isPaused: true,
      pauseReason: '已收起到后台',
      pauseOrigin: 'manual',
      externalPauseLocks: ['st_generating', 'window_blur'],
    };
    activeCleanup = mountWithVersion('0.1.5');
    assert.equal(activeCleanup.__test.isOpen(), true);
    assert.equal(activeCleanup.__test.getActiveGameId(), 'mahjong');
    assert.deepEqual(activeCleanup.__test.getExternalLocks(), [], 'Legacy pause locks must be completely discarded');
    assert.equal(activeCleanup.__test.isPaused(), false, 'Upgrading from paused v0.1.4 snapshot must resume directly');
    assert.equal(globalThis.document.getElementById('spa-root').innerHTML.includes('spa-pause-banner'), false);

    // Even a snapshot with only manual chat-switch pause must resume cleanly without a "继续" banner
    activeCleanup();
    globalThis.window.__stCatCartHotRestore = {
      wasOpen: true,
      activeGameId: 'mahjong',
      isPaused: true,
      pauseReason: '已切换聊天',
      pauseOrigin: 'manual',
      externalPauseLocks: ['st_generating'],
    };
    activeCleanup = mountWithVersion('0.1.5');
    assert.deepEqual(activeCleanup.__test.getExternalLocks(), []);
    assert.equal(activeCleanup.__test.isPaused(), false);
    assert.equal(globalThis.document.getElementById('spa-root').innerHTML.includes('spa-pause-banner'), false);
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
    folderName: 'st-catcart',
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
    storageBackend.setItem('st_catcart_v1', remoteSave);
    cleanup.__test.handleStorageEvent({ key: 'st_catcart_v1', newValue: remoteSave });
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
      folderName: 'st-catcart',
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
    assert.equal(globalThis.window.__stCatCartHotRestore, undefined, 'Restore flag must be cleaned up');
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
      folderName: 'st-catcart',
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
    assert.equal(globalThis.window.__stCatCartHotRestore, undefined);
  } finally {
    env.restore();
  }
});

test('Shell landscape mode binds only to open Mahjong session, migrates legacy saves, exits on lobby/close, and persists across relaunch', () => {
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  // Seed legacy v0.1.1 save missing mahjongLandscape pref to test migration
  storageBackend.setItem(
    'st_catcart_v1',
    JSON.stringify({
      version: 1,
      updatedAt: 1000,
      writerTabId: 'legacy-tab',
      prefs: {
        fabVisible: true,
        fabPos: null,
        muted: false,
        lastGameId: null,
        leftHanded: false,
        mahjongGuideDismissed: true,
      },
      games: {},
    }),
  );
  let capturedCtx = null;

  const dummyCatalog = [
    {
      id: 'mahjong',
      name: '大众麻将',
      icon: '🀄',
      status: 'ready',
      subtitle: 'test',
      module: {
        mount(ctx) {
          capturedCtx = ctx;
          return {
            flush() {},
            pause() {},
            resume() {},
            onPrefsChange() {},
            unmount() {},
          };
        },
      },
    },
  ];

  const cleanup = mountShell({
    createScheduler,
    createStorageManager,
    createSoundEngine,
    GAME_CATALOG: dummyCatalog,
    getGameEntry: (id) => dummyCatalog.find((g) => g.id === id) || null,
    folderName: 'st-catcart',
    localVersion: '0.1.2',
    autoCheckUpdate: false,
    storageBackend,
  });

  try {
    assert.equal(cleanup.__test.getPrefs().mahjongLandscape, false, 'Legacy save migrates missing mahjongLandscape to false');
    assert.equal(cleanup.__test.getPrefs().mahjongGuideDismissed, true, 'Legacy prefs remain intact');
    cleanup.__test.openArcade();
    assert.equal(cleanup.__test.isLandscapeMode(), false, 'Lobby must never activate landscape mode');

    cleanup.__test.launchGame('mahjong');
    assert.equal(cleanup.__test.isLandscapeMode(), false);

    // Enable landscape via game ctx
    assert.equal(capturedCtx.setLandscape(true), true);
    assert.equal(cleanup.__test.isLandscapeMode(), true);
    assert.equal(cleanup.__test.getPrefs().mahjongLandscape, true);

    // Returning to lobby disables landscape shell immediately
    cleanup.__test.renderLobby();
    assert.equal(cleanup.__test.isLandscapeMode(), false);

    // Relaunching Mahjong restores landscape shell from prefs
    cleanup.__test.launchGame('mahjong');
    assert.equal(cleanup.__test.isLandscapeMode(), true);

    // Closing modal exits landscape shell, reopening restores it
    cleanup.__test.closeArcade();
    assert.equal(cleanup.__test.isLandscapeMode(), false);
    cleanup.__test.openArcade();
    assert.equal(cleanup.__test.isLandscapeMode(), true);

    // Shared arcade settings drawer no longer exposes game-specific Mahjong landscape toggle (in-game pill controls it)
    const rootEl = globalThis.document.getElementById('spa-root');
    const drawerEl = rootEl.querySelector('.spa-drawer');
    assert.equal(drawerEl.innerHTML.includes('mahjongLandscape'), false, 'Arcade settings drawer omits Mahjong-only landscape toggle');
    assert.equal(drawerEl.innerHTML.includes('麻将横屏大牌桌'), false);
    assert.equal(capturedCtx.setLandscape(false), false);
    assert.equal(cleanup.__test.getPrefs().mahjongLandscape, false);
    assert.equal(cleanup.__test.isLandscapeMode(), false);
  } finally {
    cleanup();
    env.restore();
  }
});

test('Shell landscape mode is per cartridge: Spider persists spiderLandscape, exits for other tables and the lobby', () => {
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  storageBackend.setItem(
    'st_catcart_v1',
    JSON.stringify({
      version: 1,
      updatedAt: 1000,
      writerTabId: 'legacy-spider-tab',
      prefs: {
        fabVisible: true,
        fabPos: null,
        muted: false,
        lastGameId: null,
        leftHanded: false,
        mahjongGuideDismissed: true,
      },
      games: {},
    }),
  );
  const contexts = {};
  const makeEntry = (id, name) => ({
    id,
    name,
    icon: '🕷️',
    status: 'ready',
    subtitle: 'test',
    module: {
      mount(ctx) {
        contexts[id] = ctx;
        return {
          flush() {},
          pause() {},
          resume() {},
          onPrefsChange() {},
          unmount() {},
        };
      },
    },
  });
  const dummyCatalog = [
    makeEntry('mahjong', '大众麻将'),
    makeEntry('spider', '蜘蛛纸牌'),
    makeEntry('puzzle', '其他游戏'),
  ];
  const cleanup = mountShell({
    createScheduler,
    createStorageManager,
    createSoundEngine,
    GAME_CATALOG: dummyCatalog,
    getGameEntry: (id) => dummyCatalog.find((game) => game.id === id) || null,
    folderName: 'st-catcart',
    localVersion: '0.7.11',
    autoCheckUpdate: false,
    storageBackend,
  });

  try {
    assert.equal(
      cleanup.__test.getPrefs().spiderLandscape,
      false,
      'Legacy saves migrate a missing spiderLandscape pref to false',
    );
    cleanup.__test.openArcade();
    assert.equal(cleanup.__test.isLandscapeMode(), false, 'The lobby never rotates the shell');

    cleanup.__test.launchGame('spider');
    assert.equal(cleanup.__test.isLandscapeMode(), false);
    assert.equal(contexts.spider.setLandscape(true), true);
    assert.equal(cleanup.__test.isLandscapeMode(), true);
    assert.equal(cleanup.__test.getPrefs().spiderLandscape, true);
    assert.equal(
      cleanup.__test.getPrefs().mahjongLandscape,
      false,
      'Toggling Spider never writes the Mahjong preference',
    );

    // Leaving the table and coming back restores only Spider's own pref.
    cleanup.__test.renderLobby();
    assert.equal(cleanup.__test.isLandscapeMode(), false, 'Returning to the lobby exits landscape');
    cleanup.__test.launchGame('spider');
    assert.equal(cleanup.__test.isLandscapeMode(), true, 'Relaunching Spider restores its landscape pref');

    // A different cartridge without the pref must exit landscape immediately.
    cleanup.__test.launchGame('mahjong');
    assert.equal(cleanup.__test.isLandscapeMode(), false, 'Mahjong has its own landscape pref');
    assert.equal(contexts.mahjong.setLandscape(true), true);
    assert.equal(cleanup.__test.getPrefs().mahjongLandscape, true);
    assert.equal(cleanup.__test.getPrefs().spiderLandscape, true);

    cleanup.__test.launchGame('spider');
    assert.equal(cleanup.__test.isLandscapeMode(), true, 'Spider keeps its own setting while Mahjong keeps its own');
    cleanup.__test.launchGame('puzzle');
    assert.equal(cleanup.__test.isLandscapeMode(), false, 'A cartridge that does not support landscape exits the mode');
    assert.equal(contexts.puzzle.setLandscape(true), false, 'Unsupported cartridges cannot enable landscape');
    assert.equal(cleanup.__test.getPrefs().spiderLandscape, true);

    // The shared settings drawer still owns no game-specific landscape switch.
    const rootEl = globalThis.document.getElementById('spa-root');
    const drawerEl = rootEl.querySelector('.spa-drawer');
    assert.equal(drawerEl.innerHTML.includes('spiderLandscape'), false);
    assert.equal(drawerEl.innerHTML.includes('蜘蛛横屏'), false);
    assert.equal(drawerEl.innerHTML.includes('mahjongLandscape'), false);

    // Closing the modal exits; reopening restores Spider's saved preference.
    cleanup.__test.launchGame('spider');
    assert.equal(cleanup.__test.isLandscapeMode(), true);
    cleanup.__test.closeArcade();
    assert.equal(cleanup.__test.isLandscapeMode(), false);
    cleanup.__test.openArcade();
    assert.equal(cleanup.__test.isLandscapeMode(), true);
    assert.equal(contexts.spider.setLandscape(false), false);
    assert.equal(cleanup.__test.getPrefs().spiderLandscape, false);
    assert.equal(cleanup.__test.isLandscapeMode(), false);
    assert.equal(cleanup.__test.getPrefs().mahjongLandscape, true, 'Spider toggling off leaves Mahjong untouched');
  } finally {
    cleanup();
    env.restore();
  }
});

test('v0.1.3 UX: compact pill markup, single-row & right-aligned CSS rules, and no pause banner or "继续" button', () => {
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  const mjEnv = createFakeMjDom();

  // 0. Assert style.css rules enforce single-row pills & same-side thumb action alignment
  const css =
    fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8') +
    '\n' +
    fs.readFileSync(new URL('../games/mahjong/styles/mahjong.css', import.meta.url), 'utf8');
  assert.match(css, /\.spa-mj-status-pills\s*\{[^}]*flex-wrap:\s*nowrap/);
  assert.match(css, /\.spa-mj-status-bar\s*\{[^}]*padding:\s*3px 8px/, 'Status bar trims vertical padding to offset pill padding');
  assert.match(css, /\.spa-mj-status-pills\s*\{[^}]*padding:\s*1px 1px 3px/, 'Status pills reserve room for button shadows');
  assert.match(css, /\.spa-mj-action-wrap\s*\{[^}]*padding:\s*2px 6px 3px/, 'Action bar reserves bottom room for button shadows');
  assert.match(css, /\.spa-mj-dingque-bar\s*\{[^}]*padding:\s*2px 6px 3px/, 'Dingque bar reserves bottom room for button shadows');
  assert.match(css, /\.spa-mj-subpicker\s*\{[^}]*padding:\s*0 0 2px/, 'Chi/gang picker reserves room for its back button shadow');
  assert.match(css, /\.spa-mj-action-row\s*\{[^}]*justify-content:\s*flex-end/);
  assert.doesNotMatch(css, /\.spa-mj-action-row\s*\{[^}]*justify-content:\s*space-between/);

  // 1. Verify compact status pills in Mahjong UI
  const state = makeCustomValidState({
    roundNo: 12,
    hands: [
      tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 2T 5B 5B 9B'),
      tilesFromCodes('1T 1T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 东'),
      tilesFromCodes('4B 6B 7B 8B 东 东 南 南 西 西 中 中 发'),
      tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 西 北 北 北 白 白'),
    ],
  });
  const mjClock = createFakeClock();
  const mjInst = mahjongGame.mount({
    container: mjEnv.container,
    scheduler: createScheduler({ now: mjClock.now, setTimeoutFn: mjClock.setTimeoutFn, clearTimeoutFn: mjClock.clearTimeoutFn }),
    sound: { play() {} },
    storage: { getGameData: () => state, setGameData() {} },
    toast() {},
    getPrefs: () => ({}),
  });
  const mjRoot = mjEnv.container.children[0];
  assert.ok(mjRoot.innerHTML.includes('第12局·余<strong>'));
  assert.ok(mjRoot.innerHTML.includes('番型速查'));
  assert.ok(mjRoot.innerHTML.includes('出牌速度'));
  assert.ok(mjRoot.innerHTML.includes('听牌提示'));
  assert.equal(mjRoot.innerHTML.includes('余墙 '), false);
  mjInst.unmount();
  mjEnv.restore();

  // 2. Verify Shell removes GENERATION_STARTED pause lock and "仍要继续" button even during conflict/chat-change pause
  const dummyCatalog = [
    {
      id: 'mahjong',
      name: '大众麻将',
      icon: '🀄',
      status: 'ready',
      subtitle: 'test',
      module: {
        mount() {
          return { flush() {}, pause() {}, resume() {}, onPrefsChange() {}, unmount() {} };
        },
      },
    },
  ];
  const cleanup = mountShell({
    createScheduler,
    createStorageManager,
    createSoundEngine,
    GAME_CATALOG: dummyCatalog,
    getGameEntry: (id) => dummyCatalog.find((g) => g.id === id) || null,
    folderName: 'st-catcart',
    localVersion: '0.1.3',
    autoCheckUpdate: false,
    storageBackend,
  });

  try {
    cleanup.__test.openArcade();
    cleanup.__test.launchGame('mahjong');

    env.eventSource.emit(env.eventTypes.GENERATION_STARTED);
    assert.equal(cleanup.__test.isPaused(), false, 'ST generation must never pause local game');

    env.eventSource.emit(env.eventTypes.CHAT_CHANGED);
    assert.equal(cleanup.__test.isPaused(), false, 'CHAT_CHANGED must not pause local game');
    assert.equal(globalThis.document.getElementById('spa-root').innerHTML.includes('spa-pause-banner'), false);

    // Conflict lock still freezes scheduler & shows conflict resolution banner (no pause banner or 继续 button)
    const remoteSave = JSON.stringify({
      version: 1,
      updatedAt: Date.now() + 5000,
      writerTabId: 'other-tab',
      prefs: { muted: false, fabVisible: true, leftHanded: false, fabPos: null, lastGameId: 'mahjong', mahjongGuideDismissed: false, mahjongLandscape: false },
      games: { mahjong: { v: 'remote' } },
    });
    storageBackend.setItem('st_catcart_v1', remoteSave);
    cleanup.__test.handleStorageEvent({ key: 'st_catcart_v1', newValue: remoteSave });
    assert.equal(cleanup.__test.isConflictLocked(), true);
    assert.equal(cleanup.__test.isSchedulerPaused(), true);
    assert.equal(globalThis.document.getElementById('spa-root').innerHTML.includes('spa-pause-banner'), false);
    assert.equal(cleanup.__test.getConflictBannerHidden(), false);
  } finally {
    cleanup();
    env.restore();
  }
});

test('v0.1.4 UX: compact ST settings buttons, REACTION_OPENED bar shake, and 2nd-tap off-turn dual shake', () => {
  const shellEnv = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  let shellCleanup = null;
  try {
    shellCleanup = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: [],
      getGameEntry: () => null,
      folderName: 'st-catcart',
      localVersion: '0.1.4',
      autoCheckUpdate: false,
      storageBackend,
    });
    const settingsBlock = globalThis.document.getElementById('spa-st-settings-block');
    assert.ok(settingsBlock, 'ST settings panel block should mount');
    const html = settingsBlock.innerHTML;
    assert.ok(html.includes('id="spa-st-open-btn"'));
    assert.ok(html.includes('id="spa-st-do-update"'));
    assert.ok(html.includes('id="spa-st-check-update"'));
    assert.equal(/flex:\s*1\s+1\s+auto/.test(html), false, 'Check-update button must not stretch full row');
    assert.ok(
      /<div[^>]*style="[^"]*display:\s*flex[^"]*flex-wrap:\s*wrap[^"]*"[^>]*>[\s\S]*id="spa-st-open-btn"[\s\S]*id="spa-st-do-update"[\s\S]*id="spa-st-check-update"[\s\S]*<\/div>/.test(html),
      'All ST panel action buttons share one compact flex-wrap row',
    );
    const btnMatches = html.match(/<button\b[^>]*id="spa-st-(?:open-btn|do-update|check-update)"[^>]*>/g) || [];
    assert.equal(btnMatches.length, 3);
    assert.ok(
      btnMatches.every((tag) => /width:\s*auto/.test(tag) && /margin:\s*0/.test(tag)),
      'All 3 ST panel buttons should use width:auto and margin:0',
    );

    const css =
    fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8') +
    '\n' +
    fs.readFileSync(new URL('../games/mahjong/styles/mahjong.css', import.meta.url), 'utf8');
    assert.match(css, /\.spa-mj-mini-btn\s*\{[^}]*min-height:\s*28px;[^}]*padding:\s*3px 6px/);
    assert.match(css, /@keyframes\s+spa-mj-shake-anim[\s\S]*\.spa-mj-shake\s*\{[^}]*animation:\s*spa-mj-shake-anim/);
    assert.match(css, /@media\s*\(prefers-color-scheme:\s*light\)[\s\S]*\.spa-mj-action-rx\s*\{[^}]*border-color:\s*var\(--spa-rx-border\)/);
    assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.spa-mj-shake\s*\{[^}]*animation:\s*none\s*!important/);
  } finally {
    if (shellCleanup) shellCleanup();
    shellEnv.restore();
  }

  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  const sounds = [];
  const toasts = [];
  let inst = null;
  try {
    const stateWait = makeCustomValidState({
      dealer: 3,
      currentTurn: 3,
      drawnTile: tilesFromCodes('白')[0],
      hands: [
        tilesFromCodes('1W 2W 3W 7W 8W 4T 5T 6T 1B 2B 3B 白 白'),
        tilesFromCodes('1W 2W 3W 4T 5T 6T 1B 2B 3B 东 东 南 南'),
        tilesFromCodes('4W 5W 6W 7T 8T 9T 4B 5B 6B 9B 9B 西 西'),
        tilesFromCodes('4W 5W 6W 1T 2T 3T 4B 5B 6B 7B 8B 西 西 白'),
      ],
    });
    let saved = JSON.parse(JSON.stringify(stateWait));
    inst = mahjongGame.mount({
      container: env.container,
      scheduler,
      sound: { play: (name) => sounds.push(name) },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
        updatePrefs() {},
      },
      toast: (msg, kind) => toasts.push({ msg, kind }),
      getPrefs: () => ({ mahjongLandscape: false }),
      setLandscape: () => false,
    });
    const root = env.container.children[0];

    // 1. AI turn (playing, currentTurn=3): 1st tap selects without shake; 2nd tap shakes BOTH wait-bar & tile 0
    root.clickButton({ act: 'tile-tap', tileIdx: '0' });
    assert.equal(root.innerHTML.includes('spa-mj-shake'), false);
    root.clickButton({ act: 'tile-tap', tileIdx: '0' });
    assert.ok(
      /<button[^>]*spa-mj-shake[^>]*data-tile-idx="0"|<button[^>]*data-tile-idx="0"[^>]*spa-mj-shake/.test(root.innerHTML),
      '2nd tap off-turn should shake the tapped hand tile',
    );
    assert.ok(
      /<div[^>]*spa-mj-wait-pop[^>]*spa-mj-shake[^>]*data-role="wait-bar"/.test(root.innerHTML),
      '2nd tap during AI turn should pop & shake transient wait reminder',
    );
    assert.ok(root.innerHTML.includes('还没轮到你出牌'));

    // Next render consumes one-shot shake classes
    root.clickButton({ act: 'tile-tap', tileIdx: '1' });
    assert.equal(root.innerHTML.includes('spa-mj-shake'), false);

    // 2. Advance clock so seat 3 discards isolated 白 -> REACTION_OPENED for seat 0 shakes reaction-bar once
    sounds.length = 0;
    toasts.length = 0;
    clock.advance(3000);
    assert.equal(saved.phase, 'awaiting_reaction');
    assert.ok(sounds.includes('mj_alert'));
    assert.ok(
      /<div[^>]*spa-mj-action-rx[^>]*spa-mj-shake[^>]*data-role="reaction-bar"/.test(root.innerHTML),
      'REACTION_OPENED for player should highlight & shake reaction-bar',
    );

    // 1st tap selects tile without shaking; consumes initial REACTION_OPENED shake
    root.clickButton({ act: 'tile-tap', tileIdx: '0' });
    assert.equal(root.innerHTML.includes('spa-mj-shake'), false);

    // 2nd tap during awaiting_reaction deselects AND shakes BOTH tile 0 and reaction-bar + alert + notice/toast
    sounds.length = 0;
    toasts.length = 0;
    root.clickButton({ act: 'tile-tap', tileIdx: '0' });
    assert.equal(saved.phase, 'awaiting_reaction', '2nd tap during reaction must NOT discard');
    assert.ok(sounds.includes('mj_alert'));
    assert.ok(root.innerHTML.includes('请先选择 吃/碰/杠/胡 或点「过」'));
    assert.ok(toasts.some((t) => t.msg.includes('吃/碰/杠/胡')));
    assert.ok(
      /<button[^>]*spa-mj-shake[^>]*data-tile-idx="0"|<button[^>]*data-tile-idx="0"[^>]*spa-mj-shake/.test(root.innerHTML),
      '2nd tap during reaction should shake the tapped hand tile',
    );
    assert.ok(
      /<div[^>]*spa-mj-action-rx[^>]*spa-mj-shake[^>]*data-role="reaction-bar"/.test(root.innerHTML),
      '2nd tap during reaction should shake reaction-bar',
    );

    // Next unrelated tap consumes one-shot shake
    root.clickButton({ act: 'tile-tap', tileIdx: '1' });
    assert.equal(root.innerHTML.includes('spa-mj-shake'), false);
  } finally {
    if (inst) inst.unmount();
    scheduler.cancelAll();
    env.restore();
  }
});

test('v0.1.5 UX: pause UI/locks removed, 8-Tiao W/M & traditional 發 tiles, SVG gear icon, and conflict safety', () => {
  const shellSrc = fs.readFileSync(new URL('../shell/app.js', import.meta.url), 'utf8');
  const mjSrc = fs.readFileSync(new URL('../games/mahjong/index.js', import.meta.url), 'utf8');
  for (const forbidden of ['spa-pause-banner', '已收起到后台', '已切换聊天', '对局已暂停', '点击上方「继续」', 'data-shell-act="resume"', '⚙']) {
    assert.equal(shellSrc.includes(forbidden), false, `shell/app.js must not contain "${forbidden}"`);
    assert.equal(mjSrc.includes(forbidden), false, `mahjong/index.js must not contain "${forbidden}"`);
  }
  assert.ok(shellSrc.includes('点右上角设置即可热更新'), 'Update toast points at the settings button in plain words, never the gear glyph');
  assert.ok(shellSrc.includes("className: 'spa-gear-icon'"), 'Settings header button must render inline SVG gear icon');
  assert.ok(shellSrc.includes("iconSvg('settings'"), 'Settings header must use the shared SVG icon set');

  const svg8T = renderTileSvg(tilesFromCodes('8T')[0], { size: 'hand' });
  assert.ok(svg8T.includes('aria-label="八条"'));
  assert.equal((svg8T.match(/<g transform="rotate\(/g) || []).length, 8, '8-Tiao must draw 8 bamboo stalks in vertical-side W / inverted-W layout');

  for (const code of ['3T', '5T', '7T', '9T']) {
    assert.ok(renderTileSvg(tilesFromCodes(code)[0], { size: 'hand' }).includes('#d6333f'), `${code} must include red bamboo stalk`);
  }

  for (let id = 0; id < 34; id += 1) {
    assert.equal(renderTileSvg(id, { size: 'hand' }).includes('<text'), false, `Tile ${id} must omit corner digits & system-font <text>`);
  }

  const svg5W = renderTileSvg(tilesFromCodes('5W')[0], { size: 'hand' });
  const svg6W = renderTileSvg(tilesFromCodes('6W')[0], { size: 'hand' });
  const svgEast = renderTileSvg(tilesFromCodes('东')[0], { size: 'hand' });
  const svgFa = renderTileSvg(tilesFromCodes('发')[0], { size: 'hand' });
  assert.equal((svg5W.match(/<path d="/g) || []).length, 2, 'Wan tiles render two KaiTi vector glyph paths');
  assert.notEqual(svg5W, svg6W);
  assert.ok(svgEast.includes('aria-label="东风"') && svgEast.includes('<path d="'));
  assert.ok(svgFa.includes('aria-label="发财"') && svgFa.includes('<path d="') && svgFa.includes('#198754'));

  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  const toasts = [];
  let conflictLocked = false;
  let inst = null;
  try {
    const startState = makeCustomValidState({
      dealer: 0,
      currentTurn: 0,
      drawnTile: tilesFromCodes('9B')[0],
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 2T 5B 5B 9B'),
        tilesFromCodes('1T 1T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 东'),
        tilesFromCodes('4B 6B 7B 8B 东 东 南 南 西 西 中 中 发'),
        tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 西 北 北 北 白 白'),
      ],
    });
    let saved = JSON.parse(JSON.stringify(startState));
    inst = mahjongGame.mount({
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
        isConflictLocked: () => conflictLocked,
      },
      toast: (msg, kind) => toasts.push({ msg, kind }),
      getPrefs: () => ({}),
    });
    const root = env.container.children[0];

    // Even if scheduler were suspended transiently without conflict, clicks never show a pause toast
    scheduler.pause();
    const idx9B = saved.hands[0].lastIndexOf(tilesFromCodes('9B')[0]);
    root.clickButton({ act: 'tile-tap', tileIdx: String(idx9B) });
    assert.equal(toasts.some((t) => t.msg.includes('暂停')), false);
    scheduler.resume();

    // Only unresolved storage conflict blocks interaction with explicit conflict warning
    conflictLocked = true;
    root.clickButton({ act: 'tile-tap', tileIdx: String(idx9B) });
    assert.equal(saved.discards.length, 0);
    assert.ok(toasts.some((t) => t.msg.includes('存档冲突')));
  } finally {
    if (inst) inst.unmount();
    scheduler.cancelAll();
    env.restore();
  }
});

test('v0.1.5 theme: auto/dark/light switching across whole plugin, legacy migration, and clean ST accordion title', () => {
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  const mqlListeners = new Set();
  let osLight = true;
  globalThis.window.matchMedia = (query) => ({
    media: query,
    get matches() { return osLight; },
    addEventListener(type, fn) { if (type === 'change') mqlListeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'change') mqlListeners.delete(fn); },
  });

  // Legacy v0.1.4 storage payload without prefs.theme must migrate cleanly to 'auto'
  storageBackend.setItem('st_catcart_v1', JSON.stringify({
    version: 1,
    updatedAt: Date.now() - 1000,
    writerTabId: 'legacy-tab',
    prefs: { muted: false, fabVisible: true, leftHanded: false, fabPos: null, lastGameId: 'mahjong', mahjongGuideDismissed: true },
    games: {},
  }));

  let mountCount = 0;
  let unmountCount = 0;
  const dummyCatalog = [
    {
      id: 'mahjong',
      name: '大众麻将',
      icon: '🀄',
      status: 'ready',
      subtitle: 'test',
      module: {
        mount() {
          mountCount += 1;
          return { flush() {}, pause() {}, resume() {}, unmount() { unmountCount += 1; } };
        },
      },
    },
  ];

  const cleanup = mountShell({
    createScheduler,
    createStorageManager,
    createSoundEngine,
    GAME_CATALOG: dummyCatalog,
    getGameEntry: (id) => dummyCatalog.find((g) => g.id === id) || null,
    folderName: 'st-catcart',
    localVersion: '0.1.5',
    autoCheckUpdate: false,
    storageBackend,
  });

  try {
    const rootEl = globalThis.document.getElementById('spa-root');
    const backdropEl = rootEl.querySelector('.spa-backdrop');
    const bodyEl = rootEl.querySelector('.spa-body');
    const drawerEl = rootEl.querySelector('.spa-drawer');
    const settingsBlock = globalThis.document.getElementById('spa-st-settings-block');
    const themeSel = settingsBlock.querySelector('#spa-st-theme-select');
    const headerThemeBtn = rootEl.querySelector('.spa-header-theme-btn');
    const clickShellAct = (act, dataset = {}) => {
      const btn = {
        dataset: { shellAct: act, ...dataset },
        closest: (sel) => (sel === '[data-shell-act]' ? btn : null),
      };
      backdropEl.dispatch('click', { target: btn });
    };
    const assertThemeToggle = (pref, modeLabel, iconRe) => {
      const headerRight = rootEl.innerHTML.match(/<div class="spa-header-right">([\s\S]*?)<\/div>/)?.[1] || '';
      const label = `外观模式：${modeLabel}（点击切换）`;
      assert.match(headerRight, /class="spa-icon-btn spa-header-theme-btn" data-shell-act="cycle-theme"/, 'Theme toggle lives in the header action cluster');
      assert.match(headerRight, /aria-label="切换外观模式"/, 'Header theme button has a static fallback label');
      assert.ok(headerThemeBtn.innerHTML.startsWith('<svg '));
      assert.match(headerThemeBtn.innerHTML, iconRe);
      assert.equal(headerThemeBtn.title, label, `Header theme title follows the ${pref} preference, not the resolved mode`);
      assert.equal(headerThemeBtn.ariaLabel, label, `Header theme aria-label follows the ${pref} preference`);
      assert.equal(headerThemeBtn.innerHTML.replace(/<[^>]*>/g, '').trim(), '', 'Header theme toggle is icon-only');
      assert.equal(cleanup.__test.getThemePref(), pref, 'Header theme metadata tracks the stored preference');
      assert.equal(bodyEl.innerHTML.includes('data-shell-act="cycle-theme"'), false, 'Lobby no longer owns a theme toggle');
      assert.equal(bodyEl.innerHTML.includes('spa-lobby-bar'), false, 'Legacy lobby top bar is removed');
      assert.ok(settingsBlock.innerHTML.includes('style="width:auto;min-width:112px;margin:0;padding:4px 28px 4px 10px;"'), 'ST theme select reserves 28px for its arrow');
    };

    // 1. Clean ST accordion title (no version suffix) & migrated 'tavern' -> fallback to OS light when unstyled
    assert.ok(settingsBlock.innerHTML.includes('<b>✦ 猫窝卡带</b>'));
    assert.equal(/猫窝卡带\s*v\d/.test(settingsBlock.innerHTML), false, 'ST accordion header must omit version');
    assert.equal(cleanup.__test.getPrefs().theme, 'tavern');
    assert.equal(cleanup.__test.getThemeMode(), 'light');
    assert.equal(rootEl.dataset.theme, 'light');
    assert.equal(rootEl.classList.contains('spa-theme-light'), true);
    assert.equal(mqlListeners.size, 1);

    // 1b. Host Tavern dark/light skin + SmartTheme quote/border sampling
    let mockHostStyle = {
      bg: 'rgba(27, 25, 38, 0.92)',
      smartBg: 'rgba(27, 25, 38, 0.88)',
      smartText: 'rgb(241, 239, 250)',
      smartAccent: 'rgb(139, 92, 246)',
      smartBorder: 'rgba(167, 139, 250, 0.25)',
    };
    globalThis.window.getComputedStyle = () => ({
      backgroundColor: mockHostStyle.bg,
      color: mockHostStyle.smartText,
      getPropertyValue(prop) {
        if (prop === '--SmartThemeBlurTintColor') return mockHostStyle.smartBg;
        if (prop === '--SmartThemeChatTintColor') return mockHostStyle.smartChatBg || '';
        if (prop === '--SmartThemeBotMesBlurTintColor') return mockHostStyle.smartMesBg || '';
        if (prop === '--SmartThemeUserMesBlurTintColor') return mockHostStyle.smartUserMesBg || '';
        if (prop === '--SmartThemeBodyColor') return mockHostStyle.smartText;
        if (prop === '--SmartThemeBorderColor') return mockHostStyle.smartBorder;
        if (prop === '--SmartThemeQuoteColor') return mockHostStyle.smartAccent;
        if (prop === '--SmartThemeEmColor') return mockHostStyle.smartEm || '';
        return '';
      },
    });
    const parseRgb = (s) => {
      const m = String(s).match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/);
      return m ? { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) } : null;
    };
    const wcagLum = (c) => {
      const ch = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
    };
    const cr = (a, b) => {
      const la = wcagLum(a);
      const lb = wcagLum(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };
    const assertAccentContrast = (label) => {
      const accentBg = parseRgb(rootEl.style['--spa-accent']);
      const accentFg = parseRgb(rootEl.style['--spa-accent-fg']);
      assert.ok(accentBg && accentFg, `${label} injects --spa-accent/--spa-accent-fg`);
      assert.ok(cr(accentBg, accentFg) >= 4.5, `${label} accent text meets 4.5:1 WCAG contrast`);
      return { accentBg, accentFg };
    };

    cleanup.__test.openArcade();
    assert.equal(cleanup.__test.getThemeMode(), 'dark', 'Dark host skin overrides OS light in tavern mode');
    assert.ok(rootEl.style['--spa-bg'] || rootEl.style.getPropertyValue?.('--spa-bg'), 'Tavern mode injects derived host CSS tokens');
    const darkAccent = assertAccentContrast('Dark purple Tavern');
    assert.ok(darkAccent.accentBg.b - darkAccent.accentBg.r >= 50, 'Dark Tavern accent comes from the violet SmartTheme quote colour');

    mockHostStyle = {
      bg: 'rgb(246, 240, 228)',
      smartBg: 'rgb(246, 240, 228)',
      smartText: 'rgb(58, 41, 26)',
      smartAccent: 'rgb(180, 83, 9)',
      smartBorder: 'rgba(120, 82, 48, 0.22)',
    };
    cleanup.__test.closeArcade();
    cleanup.__test.openArcade();
    assert.equal(cleanup.__test.getThemeMode(), 'light', 'Switching host skin updates resolved tavern theme on open');
    const lightMuted = parseRgb(rootEl.style['--spa-muted']);
    const lightSurface = parseRgb(rootEl.style['--spa-surface']);
    const lightSurface2 = parseRgb(rootEl.style['--spa-surface-2']);
    const lightBg = parseRgb(rootEl.style['--spa-bg']);
    assert.ok(lightMuted && lightSurface2 && cr(lightMuted, lightSurface2) >= 4.5, 'Tavern light --spa-muted must meet 4.5:1 WCAG contrast on surface2');
    assert.ok(lightSurface && lightBg && lightSurface.r !== lightBg.r, 'Tavern light surface stays distinct from the shell');
    assert.match(rootEl.style['--spa-border'], /^rgb\(\d+, \d+, \d+\)$/, 'Tavern border is a clean solid cartridge edge, not a translucent host tint');
    const lightAccent = assertAccentContrast('Light amber Tavern');
    assert.equal(lightAccent.accentFg.r, 255, 'Light amber accent uses white text when it wins on contrast');

    // Even a bright amber host quote colour must drive the cartridge buttons.
    mockHostStyle.smartAccent = 'rgb(245, 158, 11)';
    cleanup.__test.closeArcade();
    cleanup.__test.openArcade();
    const brightAccent = assertAccentContrast('Bright amber Tavern');
    assert.ok(brightAccent.accentFg.r < 80, 'Bright amber accent switches to the dark ink foreground');

    // A near-yellow accent keeps the ink foreground and stays readable.
    mockHostStyle.smartAccent = 'rgb(250, 204, 21)';
    cleanup.__test.closeArcade();
    cleanup.__test.openArcade();
    const yellowAccent = assertAccentContrast('Yellow Tavern');
    assert.ok(yellowAccent.accentFg.r < 80, 'Yellow accent is paired with dark ink, never white');

    // When a skin omits --SmartThemeQuoteColor, --SmartThemeEmColor is the fallback accent.
    mockHostStyle.smartAccent = '';
    mockHostStyle.smartEm = 'rgb(14, 165, 233)';
    cleanup.__test.closeArcade();
    cleanup.__test.openArcade();
    const emAccent = assertAccentContrast('Emphasis-colour Tavern');
    assert.ok(emAccent.accentBg.b - emAccent.accentBg.r >= 30, 'Emphasis colour drives the accent when quote colour is absent');

    // 1c. Purple Tavern skin: the host tint must survive in --spa-bg instead of
    // being washed back to the neutral cartridge black, while the quote colour
    // now drives the accent buttons and border tokens.
    mockHostStyle = {
      bg: 'rgb(19, 19, 22)',
      smartBg: 'rgba(38, 30, 62, 0.9)',
      smartChatBg: 'rgba(44, 35, 72, 0.84)',
      smartMesBg: 'rgba(52, 42, 84, 0.88)',
      smartText: 'rgb(236, 232, 246)',
      smartAccent: 'rgb(155, 110, 255)',
      smartBorder: 'rgba(126, 96, 196, 0.55)',
    };
    cleanup.__test.closeArcade();
    cleanup.__test.openArcade();
    assert.equal(cleanup.__test.getThemeMode(), 'dark', 'Dark purple host remains a dark cartridge shell');
    const purpleBg = parseRgb(rootEl.style['--spa-bg']);
    assert.ok(purpleBg, 'Purple Tavern injects a solid --spa-bg');
    assert.ok(purpleBg.b >= 48, `Purple Tavern --spa-bg keeps a visible blue channel (got ${rootEl.style['--spa-bg']})`);
    assert.ok(purpleBg.b - purpleBg.r >= 15, `Purple Tavern --spa-bg keeps its violet cast (got ${rootEl.style['--spa-bg']})`);
    assert.ok(
      Math.abs(purpleBg.r - 19) + Math.abs(purpleBg.g - 19) + Math.abs(purpleBg.b - 22) > 24,
      'Purple Tavern --spa-bg is not washed back to the neutral #131316 shell',
    );
    const purpleSurface = parseRgb(rootEl.style['--spa-surface']);
    const purpleSurface2 = parseRgb(rootEl.style['--spa-surface-2']);
    assert.ok(purpleSurface && purpleSurface2, 'Purple Tavern injects both surface layers');
    assert.ok(purpleSurface.r !== purpleBg.r || purpleSurface.g !== purpleBg.g || purpleSurface.b !== purpleBg.b, 'Purple surface stays distinct from the shell');
    assert.ok(purpleSurface2.r !== purpleBg.r || purpleSurface2.g !== purpleBg.g || purpleSurface2.b !== purpleBg.b, 'Purple surface-2 stays distinct from the shell');
    assert.ok(wcagLum(purpleSurface2) > wcagLum(purpleSurface) && wcagLum(purpleSurface) > wcagLum(purpleBg), 'Dark purple surface layers keep a clear brightness hierarchy');
    const purpleMuted = parseRgb(rootEl.style['--spa-muted']);
    assert.ok(purpleMuted && cr(purpleMuted, purpleSurface2) >= 4.5, 'Purple Tavern muted text keeps 4.5:1 WCAG contrast on surface-2');
    const purpleBorder = parseRgb(rootEl.style['--spa-border']);
    assert.ok(purpleBorder, 'Purple Tavern injects a solid --spa-border');
    assert.ok(purpleBorder.b - purpleBorder.r >= 20, `--spa-border carries the violet host border hue (got ${rootEl.style['--spa-border']})`);
    assert.ok(cr(purpleBorder, purpleBg) >= 2.4, 'Purple Tavern border clears the 2.4:1 readability floor against the shell');
    assert.ok(cr(purpleBorder, purpleSurface) >= 2.4, 'Purple Tavern border clears the 2.4:1 readability floor against the card');
    assert.match(rootEl.style['--spa-border'], /^rgb\(\d+, \d+, \d+\)$/, 'Tavern purple border stays opaque');
    const purpleAccent = assertAccentContrast('Purple Tavern');
    assert.ok(purpleAccent.accentBg.b > purpleAccent.accentBg.r, 'Purple host quote colour drives --spa-accent');
    assert.match(rootEl.style['--spa-accent-border'], /^rgb\(\d+, \d+, \d+\)$/, 'Tavern injects a solid accent border');
    assert.match(rootEl.style['--spa-shadow-accent'], /^0 2px 0 rgb\(\d+, \d+, \d+\)$/, 'Tavern injects an accent button shadow');
    assert.match(rootEl.style['--spa-call-bg'], /^rgba\(\d+, \d+, \d+, 0\.\d+\)$/, 'Tavern call background derives from the accent');
    assert.match(rootEl.style['--spa-call-border'], /^rgba\(\d+, \d+, \d+, 0\.\d+\)$/, 'Tavern call border derives from the accent');
    assert.ok(rootEl.style['--spa-border-muted'], 'Tavern injects --spa-border-muted');
    assert.ok(rootEl.style['--spa-divider'], 'Tavern injects --spa-divider');
    assert.ok(rootEl.style['--spa-river-bg'], 'Tavern injects --spa-river-bg');
    assert.ok(rootEl.style['--spa-river-border'], 'Tavern injects --spa-river-border');
    assert.ok(rootEl.style['--spa-gold'], 'Tavern injects an accent-derived --spa-gold');
    assert.ok(cr(parseRgb(rootEl.style['--spa-gold']), purpleSurface2) >= 4.5, 'Tavern gold title colour stays readable on surface-2');
    assert.ok(rootEl.style['--spa-fab-bg'], 'Tavern injects --spa-fab-bg');
    assert.ok(rootEl.style['--spa-fab-border'], 'Tavern injects --spa-fab-border');
    assert.ok(rootEl.style['--spa-fab-fg'], 'Tavern injects --spa-fab-fg');
    assert.ok(cr(parseRgb(rootEl.style['--spa-fab-fg']), parseRgb(rootEl.style['--spa-fab-bg'])) >= 3, 'Tavern FAB icon keeps 3:1 contrast on its face');

    // Low-saturation dark host pages still pick up the SmartTheme accent hue.
    mockHostStyle = {
      bg: 'rgb(40, 40, 44)',
      smartBg: 'rgba(40, 40, 44, 0.92)',
      smartText: 'rgb(236, 232, 246)',
      smartAccent: 'rgb(155, 110, 255)',
      smartBorder: 'rgba(126, 96, 196, 0.55)',
    };
    cleanup.__test.closeArcade();
    cleanup.__test.openArcade();
    const lowSatBg = parseRgb(rootEl.style['--spa-bg']);
    assert.ok(lowSatBg && lowSatBg.b - lowSatBg.r >= 8, 'Neutral dark host shell inherits a visible quote-colour cast');
    assertAccentContrast('Low-saturation dark Tavern');

    // Light violet host skins also retain the host hue in shell and border.
    mockHostStyle = {
      bg: 'rgb(246, 242, 252)',
      smartBg: 'rgb(246, 242, 252)',
      smartText: 'rgb(45, 38, 60)',
      smartAccent: 'rgb(124, 58, 237)',
      smartBorder: 'rgba(124, 58, 237, 0.30)',
    };
    cleanup.__test.closeArcade();
    cleanup.__test.openArcade();
    assert.equal(cleanup.__test.getThemeMode(), 'light', 'Light purple host remains a light cartridge shell');
    const lightPurpleBg = parseRgb(rootEl.style['--spa-bg']);
    const lightPurpleBorder = parseRgb(rootEl.style['--spa-border']);
    assert.ok(lightPurpleBg && lightPurpleBg.b - lightPurpleBg.r >= 8, 'Light purple --spa-bg keeps its host hue');
    assert.ok(lightPurpleBorder && lightPurpleBorder.b - lightPurpleBorder.r >= 20, 'Light purple --spa-border keeps its host hue');
    assertAccentContrast('Light purple Tavern');

    delete globalThis.window.getComputedStyle;
    const tavernThemeKeys = [
      '--spa-bg', '--spa-surface', '--spa-surface-2', '--spa-border', '--spa-border-muted',
      '--spa-divider', '--spa-river-bg', '--spa-river-border', '--spa-text', '--spa-muted',
      '--spa-accent', '--spa-accent-fg', '--spa-accent-border', '--spa-shadow-accent',
      '--spa-gold', '--spa-call-bg', '--spa-call-border', '--spa-fab-bg', '--spa-fab-border',
      '--spa-fab-fg',
    ];
    for (const themeVal of ['auto', 'dark', 'light']) {
      clickShellAct('set-theme', { themeVal });
      for (const key of tavernThemeKeys) {
        assert.equal(rootEl.style[key], undefined, `Leaving tavern mode for ${themeVal} clears ${key}`);
      }
    }
    clickShellAct('set-theme', { themeVal: 'auto' });

    // 2. OS theme change updates resolved mode live while in 'auto'
    osLight = false;
    for (const fn of [...mqlListeners]) fn({ matches: false });
    assert.equal(cleanup.__test.getThemeMode(), 'dark');
    assert.equal(rootEl.classList.contains('spa-theme-dark'), true);

    // 3. Header quick toggle cycles all four preferences and keeps the drawer open.
    cleanup.__test.openArcade();
    assertThemeToggle('auto', '跟随系统', /M12 3\.6a8\.4/);
    const systemMarkup = headerThemeBtn.innerHTML;
    let themeToastFloor = env.toasts.length;
    clickShellAct('cycle-theme');
    assert.equal(cleanup.__test.getPrefs().theme, 'dark');
    assert.equal(cleanup.__test.getThemeMode(), 'dark');
    assertThemeToggle('dark', '黑夜模式', /M20\.6 14\.2/);
    assert.equal(themeSel.value, 'dark');
    assert.equal(env.toasts.length, themeToastFloor, 'cycle-theme changes the icon silently');

    themeToastFloor = env.toasts.length;
    clickShellAct('cycle-theme');
    assert.equal(cleanup.__test.getPrefs().theme, 'light');
    assert.equal(cleanup.__test.getThemeMode(), 'light');
    assertThemeToggle('light', '白天模式', /M12 2\.4v2\.2/);
    assert.equal(themeSel.value, 'light');
    assert.equal(env.toasts.length, themeToastFloor, 'cycling to light stays silent');

    themeToastFloor = env.toasts.length;
    clickShellAct('cycle-theme');
    assert.equal(cleanup.__test.getPrefs().theme, 'tavern');
    assertThemeToggle('tavern', '跟随酒馆', /M6\.1 3\.8h11\.8/);
    assert.equal(themeSel.value, 'tavern');
    assert.equal(env.toasts.length, themeToastFloor, 'wrapping back to Tavern stays silent');

    themeToastFloor = env.toasts.length;
    clickShellAct('cycle-theme');
    assert.equal(cleanup.__test.getPrefs().theme, 'auto');
    assertThemeToggle('auto', '跟随系统', /M12 3\.6a8\.4/);
    assert.equal(themeSel.value, 'auto');
    assert.equal(env.toasts.length, themeToastFloor, 'advancing to system stays silent');
    assert.equal(headerThemeBtn.innerHTML, systemMarkup, 'Full four-state cycle returns to the system icon');

    clickShellAct('data');
    assert.equal(drawerEl.hidden, false);
    clickShellAct('set-theme', { themeVal: 'dark' });
    assert.equal(drawerEl.hidden, false, 'Switching theme from Lobby drawer must keep drawer open');
    assert.equal(cleanup.__test.getThemeMode(), 'dark');
    assertThemeToggle('dark', '黑夜模式', /M20\.6 14\.2/);
    assert.equal(drawerEl.innerHTML.includes('data-theme-val="dark"'), true, 'Drawer pills stay mounted while switching');
    clickShellAct('set-theme', { themeVal: 'auto' });
    osLight = true;
    for (const fn of [...mqlListeners]) fn({ matches: true });
    assert.equal(drawerEl.hidden, false, 'OS theme change in auto mode must keep Lobby drawer open');
    assert.equal(cleanup.__test.getThemeMode(), 'light');
    assertThemeToggle('auto', '跟随系统', /M12 3\.6a8\.4/);
    assert.equal(themeSel.value, 'auto');
    clickShellAct('close-drawer');

    // 4. Launch active game and switch theme via Drawer without unmounting game
    cleanup.__test.launchGame('mahjong');
    assert.equal(mountCount, 1);
    assert.equal(unmountCount, 0);
    osLight = true;
    clickShellAct('data');
    assert.equal(drawerEl.hidden, false);
    assert.ok(drawerEl.innerHTML.includes('外观模式'));
    clickShellAct('set-theme', { themeVal: 'dark' });
    assert.equal(cleanup.__test.getPrefs().theme, 'dark');
    assert.equal(cleanup.__test.getThemeMode(), 'dark');
    assert.equal(rootEl.dataset.theme, 'dark');
    assert.equal(unmountCount, 0, 'Theme switch must not unmount active game');
    assert.equal(themeSel.value, 'dark');

    // 5. ST Extensions dropdown syncs back to 'auto' (resolving to OS light)
    themeSel.value = 'auto';
    themeSel.dispatch('change', { target: themeSel });
    assert.equal(cleanup.__test.getPrefs().theme, 'auto');
    assert.equal(cleanup.__test.getThemeMode(), 'light');

    // 6. CSS rules support explicit data-theme="light" and scope prefers-color-scheme away from explicit dark
    const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
    assert.match(css, /\.spa-root\[data-theme="light"\],\s*\.spa-root\.spa-theme-light\s*\{[^}]*--spa-bg:\s*#dcd9ce/);
    assert.match(css, /\.spa-root\[data-theme="light"\],\s*\.spa-root\.spa-theme-light\s*\{[^}]*--spa-accent:\s*#b22e46/);
    assert.match(css, /@media\s*\(prefers-color-scheme:\s*light\)[\s\S]*\.spa-root:not\(\[data-theme="dark"\]\):not\(\.spa-theme-dark\)/);
  } finally {
    cleanup();
    assert.equal(mqlListeners.size, 0, 'cleanup must detach matchMedia listener');
    env.restore();
  }
});

test('v0.1.6 UX: status top + 3 stretched opponent columns w/ reserved meld band + your river, matching river highlights, and zero-jump hand slots', () => {
  const env = createFakeMjDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  try {
    const startState = makeCustomValidState({
      dealer: 1,
      currentTurn: 0,
      drawnTile: tilesFromCodes('9B')[0],
      melds: [
        [],
        [],
        [],
        [{ type: 'pong', tiles: tilesFromCodes('2W 2W 2W'), from: 2 }],
      ],
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 2T 5B 5B 9B'),
        tilesFromCodes('1T 1T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 东'),
        tilesFromCodes('4B 6B 7B 8B 东 东 南 南 西 西 中 中 发'),
        tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 北 北 白'),
      ],
    });
    // Populate distinct discards per seat and remove those tiles from wall so 136-tile conservation holds
    const seededDiscards = [
      { seq: 1, seat: 3, tile: tilesFromCodes('北')[0] },
      { seq: 2, seat: 3, tile: tilesFromCodes('3T')[0] },
      { seq: 3, seat: 2, tile: tilesFromCodes('西')[0] },
      { seq: 4, seat: 1, tile: tilesFromCodes('1W')[0] },
      { seq: 5, seat: 0, tile: tilesFromCodes('1W')[0] },
    ];
    for (const d of seededDiscards) {
      const wi = startState.wall.indexOf(d.tile);
      assert.ok(wi >= 0);
      startState.wall.splice(wi, 1);
    }
    startState.discards = seededDiscards;
    startState.discardSeq = 5;
    assert.equal(isValidMahjongState(startState), true);

    let saved = JSON.parse(JSON.stringify(startState));
    let prefs = { mahjongLandscape: false };
    const inst = mahjongGame.mount({
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
        updatePrefs: (p) => { prefs = { ...prefs, ...p }; },
      },
      toast() {},
      getPrefs: () => prefs,
      setLandscape: (val) => {
        prefs = { ...prefs, mahjongLandscape: Boolean(val) };
        return Boolean(val);
      },
    });

    const root = env.container.children[0];
    const html = root.innerHTML;

    // 1. Ordering: StatusBar -> 3 stretched columns -> Your horizontal river
    const idxStatus = html.indexOf('spa-mj-status-bar');
    const idxCols = html.indexOf('spa-mj-opponents-cols');
    const idxYourRiver = html.indexOf('spa-mj-your-river');
    assert.ok(idxStatus >= 0 && idxCols > idxStatus && idxYourRiver > idxCols, 'Portrait stacks StatusBar -> 3 Columns -> YourRiver');

    // 2. All 3 opponent columns reserve .spa-mj-opp-melds slot symmetrically without redundant AI hand count or inspect popover
    assert.equal((html.match(/class="spa-mj-opp-melds/g) || []).length, 3, 'All 3 opponent columns reserve meld band');
    assert.equal((html.match(/class="spa-mj-opp-melds spa-mj-opp-melds-empty"/g) || []).length, 2);
    assert.equal((html.match(/class="spa-mj-river spa-mj-col-river"/g) || []).length, 3, 'Each opponent column owns its river');
    assert.equal(html.includes('spa-mj-river-dot'), false, 'No ambiguous small river dots');
    assert.equal(html.includes('spa-mj-cnt'), false, 'AI hand counts (12/13张) removed as redundant');
    assert.equal(html.includes('data-act="inspect-seat"'), false, 'Opponent seat inspect-click removed as redundant');

    // 3. No cluttered permanent banners; selecting a hand tile highlights matching river tiles across all rivers without a count popup
    assert.equal(root.innerHTML.includes('点三列可看弃牌统计'), false, 'No permanent inspect-seat instruction text');
    assert.equal(root.innerHTML.includes('confirm-discard'), false, 'No permanent discard button bar');
    assert.equal(root.innerHTML.includes('data-role="tenpai-pop"'), false, 'Tenpai popover hidden until requested');
    assert.equal(root.innerHTML.includes('spa-mj-river-match'), false, 'No river tile highlighted before selecting a hand tile');

    // Selecting non-tenpai 1W highlights matching 1W in opponent + player rivers with zero popup
    root.clickButton({ act: 'tile-tap', tileIdx: '0' });
    assert.equal((root.innerHTML.match(/spa-mj-river-match/g) || []).length, 2, 'Selecting 1W highlights both discarded 1W tiles across rivers');
    assert.equal(root.innerHTML.includes('data-role="tenpai-pop"'), false, 'Non-tenpai tile selection never opens count/remaining popup');
    env.pressKey('Escape');
    assert.equal(root.innerHTML.includes('spa-mj-river-match'), false, 'Escape clears river match highlight');

    assert.ok(root.innerHTML.includes('data-act="toggle-tenpai-pop"'), 'Compact tenpai trigger button shown when tenpai-capable');
    root.clickButton({ act: 'toggle-tenpai-pop' });
    assert.ok(root.innerHTML.includes('spa-mj-tenpai-opt-strip'), 'Multi-option tenpai uses single-row horizontal strip');
    const headWrapStart = root.innerHTML.indexOf('<div class="spa-mj-player-head-wrap">');
    const handStart = root.innerHTML.indexOf('<div class="spa-mj-hand', headWrapStart);
    assert.ok(headWrapStart >= 0 && handStart > headWrapStart);
    const headWrapHtml = root.innerHTML.slice(headWrapStart, handStart);
    assert.ok(headWrapHtml.includes('data-role="tenpai-pop"'), 'Tenpai popover renders directly inside .spa-mj-player-head-wrap (same slot as 吃碰杠胡)');
    env.pressKey('Escape');
    assert.equal(root.innerHTML.includes('data-role="tenpai-pop"'), false, 'Escape closes tenpai popover');

    // Selecting a tenpai-capable tile opens auto-preview in player-head-wrap, closable via X and Escape
    const idx9BPreview = saved.hands[0].lastIndexOf(tilesFromCodes('9B')[0]);
    root.clickButton({ act: 'tile-tap', tileIdx: String(idx9BPreview) });
    assert.ok(root.innerHTML.includes('data-role="tenpai-pop"') && root.innerHTML.includes('data-act="close-tenpai-pop"'));
    root.clickButton({ act: 'close-tenpai-pop' });
    assert.equal(root.innerHTML.includes('data-role="tenpai-pop"'), false, 'X button closes auto tenpai preview');
    root.clickButton({ act: 'tile-tap', tileIdx: String(idx9BPreview) });
    assert.ok(root.innerHTML.includes('data-role="tenpai-pop"'));
    env.pressKey('Escape');
    assert.equal(root.innerHTML.includes('data-role="tenpai-pop"'), false, 'Escape clears selection and closes auto tenpai preview');

    // 4. Landscape reserves 14th slot on waiting 13-tile hand (0 horizontal jump), absent on 14-tile hand
    root.clickButton({ act: 'toggle-landscape' });
    assert.equal(root.innerHTML.includes('spa-mj-hand-slot'), false, '14 tiles fills slot 14 directly');
    const idx9B = saved.hands[0].lastIndexOf(tilesFromCodes('9B')[0]);
    root.clickButton({ act: 'tile-tap', tileIdx: String(idx9B) });
    root.clickButton({ act: 'tile-tap', tileIdx: String(idx9B) });
    assert.ok(root.innerHTML.includes('spa-mj-hand-slot'), '13 tiles reserves hidden slot 14 so 13 tiles never jump');
    assert.equal((root.innerHTML.match(/class="spa-mj-river spa-mj-col-river"/g) || []).length, 3, 'Landscape also splits rivers per opponent');
    const lsTopEnd = root.innerHTML.indexOf('<div class="spa-mj-ls-middle">');
    const lsTopHtml = root.innerHTML.slice(0, lsTopEnd);
    assert.ok(lsTopHtml.includes('spa-mj-status-bar') && !lsTopHtml.includes('spa-mj-opp'), 'Landscape top bar holds status/control buttons only without across opponent');
    const lsRiversHtml = root.innerHTML.slice(root.innerHTML.indexOf('spa-mj-ls-rivers'));
    assert.ok(lsRiversHtml.includes('spa-mj-opp-across') && lsRiversHtml.includes('spa-mj-your-river'), 'Landscape center splits rivers equally between across and player');

    // Off-turn 2nd tap opens wait reminder with X button and closes cleanly on X or Escape
    const aiTileIdx = 0;
    root.clickButton({ act: 'tile-tap', tileIdx: String(aiTileIdx) });
    root.clickButton({ act: 'tile-tap', tileIdx: String(aiTileIdx) });
    assert.ok(root.innerHTML.includes('data-role="wait-bar"') && root.innerHTML.includes('data-act="close-wait"'));
    root.clickButton({ act: 'close-wait' });
    assert.equal(root.innerHTML.includes('data-role="wait-bar"'), false, 'X button dismisses off-turn wait reminder');
    root.clickButton({ act: 'tile-tap', tileIdx: String(aiTileIdx) });
    root.clickButton({ act: 'tile-tap', tileIdx: String(aiTileIdx) });
    assert.ok(root.innerHTML.includes('data-role="wait-bar"'));
    env.pressKey('Escape');
    assert.equal(root.innerHTML.includes('data-role="wait-bar"'), false, 'Escape dismisses off-turn wait reminder');

    // 4b. Settlement 1st-tap reset-match preserves Landscape settlement scrollTop & Portrait body scrollTop
    const settleState = makeCustomValidState({
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 2T 5B 5B 5B'),
        tilesFromCodes('1T 1T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 东'),
        tilesFromCodes('4B 6B 7B 8B 东 东 南 南 西 西 中 中 发'),
        tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 北 北 白 发 白 中'),
      ],
      drawnTile: tilesFromCodes('5B')[0],
    });
    const afterWin = dispatchMahjongCommand(settleState, { type: 'SELF_HU', seat: 0 }).state;
    assert.equal(afterWin.phase, 'round_over');
    inst.unmount();

    // Landscape modal settlement scroll container preservation
    prefs = { mahjongLandscape: true };
    saved = JSON.parse(JSON.stringify(afterWin));
    const instSettleLs = mahjongGame.mount({
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
        updatePrefs: (p) => { prefs = { ...prefs, ...p }; },
      },
      toast() {},
      getPrefs: () => prefs,
      setLandscape: (val) => Boolean(val),
    });
    const rootSettleLs = env.container.children[0];
    rootSettleLs.querySelector('[data-role="settlement"]').scrollTop = 180;
    rootSettleLs.clickButton({ act: 'reset-match' });
    assert.ok(rootSettleLs.innerHTML.includes('再点确认重置'));
    assert.equal(rootSettleLs.querySelector('[data-role="settlement"]').scrollTop, 180, 'Landscape 1st tap reset-match must preserve settlement scrollTop');
    instSettleLs.unmount();

    // Portrait body (.spa-body / container) scroll container preservation
    prefs = { mahjongLandscape: false };
    saved = JSON.parse(JSON.stringify(afterWin));
    env.container.scrollTop = 320;
    const instSettlePort = mahjongGame.mount({
      container: env.container,
      scheduler,
      sound: { play() {} },
      storage: {
        getGameData: () => JSON.parse(JSON.stringify(saved)),
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
        updatePrefs: (p) => { prefs = { ...prefs, ...p }; },
      },
      toast() {},
      getPrefs: () => prefs,
      setLandscape: (val) => Boolean(val),
    });
    const rootSettlePort = env.container.children[0];
    env.container.scrollTop = 320;
    rootSettlePort.clickButton({ act: 'reset-match' });
    assert.ok(rootSettlePort.innerHTML.includes('再点确认重置'));
    assert.equal(env.container.scrollTop, 320, 'Portrait 1st tap reset-match must preserve .spa-body scrollTop');
    instSettlePort.unmount();

    // 5. CSS rules rigorously enforce bounded overlays, single-row subpicker, 50/50 landscape split, and leftHanded reversal
    const css =
    fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8') +
    '\n' +
    fs.readFileSync(new URL('../games/mahjong/styles/mahjong.css', import.meta.url), 'utf8');
    assert.match(css, /--spa-river-tile-w:\s*21px/);
    assert.match(css, /--spa-seat-1:\s*#22c55e/);
    assert.match(css, /--spa-seat-3:\s*#ef4444/);
    assert.match(css, /\.spa-mj-hand-row\s*\{[^}]*justify-content:\s*flex-start/);
    assert.match(css, /\.spa-mj-top-overlays\s*\{[^}]*inset:\s*0/);
    assert.match(css, /\.spa-mj-player-head-wrap\s*>\s*\.spa-mj-tenpai-pop,[\s\S]*?\.spa-mj-player-head-wrap\s*>\s*\.spa-mj-riichi-status-pop\s*\{[^}]*bottom:\s*0;[^}]*min-height:\s*100%;[^}]*height:\s*auto/);
    assert.match(css, /\.spa-mj-head-combo\s*\{[^}]*bottom:\s*0;[^}]*min-height:\s*100%;[^}]*height:\s*auto/);
    assert.match(css, /\.spa-mj-left-handed\s+\.spa-mj-head-combo\s*\{[^}]*flex-direction:\s*row-reverse/);
    assert.match(css, /\.spa-mj-action-wrap\s*\{[^}]*inset:\s*-3px -2px;[^}]*overflow:\s*hidden/);
    assert.match(css, /\.spa-mj-subpicker\s*\{[^}]*flex-wrap:\s*nowrap/);
    assert.match(css, /\.spa-mj-picker-list\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*overflow-x:\s*auto/);
    assert.match(css, /\.spa-mj-ls-middle\s*\{[^}]*grid-template-columns:\s*clamp\(146px,\s*24%,\s*184px\)\s*minmax\(0,\s*1fr\)\s*clamp\(146px,\s*24%,\s*184px\)/);
    assert.match(css, /\.spa-mj-ls-rivers\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\)\s*minmax\(0,\s*1fr\)/);
    assert.match(css, /\.spa-mj-left-handed\s+\.spa-mj-subpicker\s*\{[^}]*flex-direction:\s*row-reverse/);
    assert.match(css, /\.spa-mj-yr-tag\s*\{[^}]*flex:\s*0 0 38px;\s*width:\s*38px/);
    assert.match(css, /\.spa-mj-yr-tiles\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(auto-fill,\s*var\(--spa-river-tile-w\)\)/);
    assert.match(css, /\.spa-mj-river-tile\.spa-mj-river-match\s*\{[^}]*outline:\s*2px solid var\(--spa-accent\)/);
    const mjSrc = fs.readFileSync(new URL('../games/mahjong/index.js', import.meta.url), 'utf8');
    assert.equal(mjSrc.includes('或点「打出」'), false, 'Onboarding guide must not reference removed discard button');
  } finally {
    scheduler.cancelAll();
    env.restore();
  }
});

test('v0.5.3 shell UX: ST drawer stays closed, FAB floats/cancels/fades, Escape guard and danger tokens', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  let cleanup = null;
  try {
    cleanup = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: [],
      getGameEntry: () => null,
      folderName: 'st-catcart',
      localVersion: '0.5.3',
      autoCheckUpdate: false,
      storageBackend,
    });

    // SillyTavern's inline drawer must own its collapsed state; the flex body
    // now sits inside a neutral .inline-drawer-content.
    const settingsBlock = globalThis.document.getElementById('spa-st-settings-block');
    const settingsHtml = settingsBlock.innerHTML;
    assert.equal((settingsHtml.match(/class="inline-drawer-content"/g) || []).length, 1);
    assert.doesNotMatch(settingsHtml, /class="inline-drawer-content"[^>]*style=/);
    assert.match(
      settingsHtml,
      /<div class="inline-drawer-content">\s*<div class="spa-st-panel-body" style="padding:8px 4px;display:flex;flex-direction:column;gap:8px;">/,
    );

    // Escape propagation guard: an inner game/modal that consumed Escape must
    // not let the shell close its drawer or the arcade.
    cleanup.__test.openArcade();
    env.pressKey('Escape', { defaultPrevented: true });
    assert.equal(cleanup.__test.isOpen(), true, 'prevented Escape must not close the shell');
    env.pressKey('Escape');
    assert.equal(cleanup.__test.isOpen(), false);

    const rootEl = globalThis.document.getElementById('spa-root');
    const fab = rootEl.querySelector('.spa-fab');
    assert.equal(parseFloat(fab.style.left), 302, 'initial fallback remains above the chat bar');
    assert.equal(parseFloat(fab.style.top), 252);
    assert.equal(fab.classList.contains('is-idle'), false);

    // pointercancel clears drag state without opening; the current free
    // position is kept (and never auto-snapped to either edge).
    fab.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 302, clientY: 252 });
    fab.dispatch('pointermove', { pointerId: 1, clientX: 150, clientY: 180 });
    fab.dispatch('pointercancel', { pointerId: 1 });
    assert.equal(cleanup.__test.isOpen(), false, 'pointercancel must never call openArcade()');
    assert.equal(fab.classList.contains('spa-fab-dragging'), false);
    assert.equal(parseFloat(fab.style.left), 150);
    assert.equal(parseFloat(fab.style.top), 180);
    assert.deepEqual(cleanup.__test.getPrefs().fabPos, { x: 150, y: 180 });

    // 3s idle fade, reset by pointer interaction.
    t.mock.timers.tick(2999);
    assert.equal(fab.classList.contains('is-idle'), false);
    t.mock.timers.tick(1);
    assert.equal(fab.classList.contains('is-idle'), true);
    fab.dispatch('pointerdown', { pointerId: 2, pointerType: 'touch', button: 0, clientX: 150, clientY: 180 });
    assert.equal(fab.classList.contains('is-idle'), false, 'pointerdown resets idle fade');
    fab.dispatch('pointercancel', { pointerId: 2 });
    t.mock.timers.tick(3000);
    assert.equal(fab.classList.contains('is-idle'), true);

    // A no-move pointerup still opens, and the shell resets its idle timer.
    fab.dispatch('pointerdown', { pointerId: 3, pointerType: 'touch', button: 0, clientX: 150, clientY: 180 });
    fab.dispatch('pointerup', { pointerId: 3 });
    assert.equal(cleanup.__test.isOpen(), true);
    cleanup.__test.closeArcade();

    // Free placement in the middle of the screen; no left/right snap.
    fab.dispatch('pointerdown', { pointerId: 4, pointerType: 'touch', button: 0, clientX: 150, clientY: 180 });
    fab.dispatch('pointermove', { pointerId: 4, clientX: 100, clientY: 100 });
    fab.dispatch('pointerup', { pointerId: 4 });
    assert.equal(parseFloat(fab.style.left), 100, 'free drop is not snapped to 10 or right edge');
    assert.equal(fab.classList.contains('spa-fab-edge-left'), false);
    assert.equal(fab.classList.contains('spa-fab-edge-right'), false);
    assert.deepEqual(cleanup.__test.getPrefs().fabPos, { x: 100, y: 100 });

    // Release within 14px of an edge docks as a half-ear.
    fab.dispatch('pointerdown', { pointerId: 5, pointerType: 'touch', button: 0, clientX: 100, clientY: 100 });
    fab.dispatch('pointermove', { pointerId: 5, clientX: 5, clientY: 100 });
    fab.dispatch('pointerup', { pointerId: 5 });
    assert.equal(parseFloat(fab.style.left), 0);
    assert.equal(fab.classList.contains('spa-fab-edge-left'), true);

    fab.dispatch('pointerdown', { pointerId: 6, pointerType: 'touch', button: 0, clientX: 0, clientY: 100 });
    fab.dispatch('pointermove', { pointerId: 6, clientX: 360, clientY: 100 });
    fab.dispatch('pointerup', { pointerId: 6 });
    assert.equal(parseFloat(fab.style.left), 312);
    assert.equal(fab.classList.contains('spa-fab-edge-right'), true);
    assert.equal(fab.classList.contains('spa-fab-edge-left'), false);

    // A second pointercancel after a real drag remains quiet.
    fab.dispatch('pointerdown', { pointerId: 7, pointerType: 'touch', button: 0, clientX: 312, clientY: 100 });
    fab.dispatch('pointermove', { pointerId: 7, clientX: 160, clientY: 150 });
    fab.dispatch('pointercancel', { pointerId: 7 });
    assert.equal(cleanup.__test.isOpen(), false);
    assert.equal(parseFloat(fab.style.left), 160);
    assert.equal(fab.classList.contains('spa-fab-dragging'), false);

    // Cleanup must clear the idle timer, not merely hide the launcher.
    fab.dispatch('pointerdown', { pointerId: 8, pointerType: 'touch', button: 0, clientX: 160, clientY: 150 });
    fab.dispatch('pointercancel', { pointerId: 8 });
    cleanup();
    cleanup = null;
    t.mock.timers.tick(3000);
    assert.equal(fab.classList.contains('is-idle'), false, 'cleanup clears the idle timer');

    const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
    assert.match(css, /\.spa-theme-pill\s*\{[^}]*min-height:\s*36px/);
    assert.match(css, /\.spa-btn-sm\s*\{[^}]*min-height:\s*36px/);
    assert.match(
      css,
      /\.spa-conflict-banner \.spa-banner-btns \.spa-btn\s*\{[^}]*min-height:\s*44px/,
    );
    assert.match(css, /\.spa-fab\.is-idle\s*\{[^}]*opacity:\s*0\.5/);
    assert.match(css, /\.spa-fab\.spa-fab-edge-left\s*\{[^}]*translateX\(-32%\)/);
    assert.match(css, /\.spa-fab\.spa-fab-edge-right\s*\{[^}]*translateX\(32%\)/);
    assert.match(css, /\.spa-fab-dragging[^}]*opacity:\s*0\.96/);
    assert.equal((css.match(/--spa-danger:\s*#ff7a8a/g) || []).length, 1);
    assert.equal((css.match(/--spa-danger:\s*#b22e46/g) || []).length, 2);
    assert.match(css, /--spa-danger-bg:\s*rgba\(255,\s*122,\s*138,\s*0\.14\)/);
    assert.match(css, /--spa-danger-border:\s*rgba\(255,\s*122,\s*138,\s*0\.55\)/);
  } finally {
    if (cleanup) cleanup();
    t.mock.timers.reset();
    env.restore();
  }
});

test('v0.7.11 shell polish: drawer pause, body scroll lock, FAB keyboard/right dock and escaped version', () => {
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  let cleanup = null;
  try {
    cleanup = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: [],
      getGameEntry: () => null,
      folderName: 'st-catcart',
      localVersion: '0.7.11<b>x</b>',
      autoCheckUpdate: false,
      storageBackend,
    });

    const rootEl = globalThis.document.getElementById('spa-root');
    const backdropEl = rootEl.querySelector('.spa-backdrop');
    const fab = rootEl.querySelector('.spa-fab');
    const clickShellAct = (act) => {
      const btn = { dataset: { shellAct: act }, closest: (sel) => (sel === '[data-shell-act]' ? btn : null) };
      backdropEl.dispatch('click', { target: btn });
    };

    // Version text is escaped before it enters the header HTML.
    assert.match(rootEl.innerHTML, /class="spa-ver">v0\.7\.11&lt;b&gt;x&lt;\/b&gt;</);
    assert.equal(rootEl.innerHTML.includes('v0.7.11<b>x</b>'), false, 'localVersion must never inject markup');

    // Opening the arcade locks the host body scroll; closing restores it.
    cleanup.__test.openArcade();
    assert.equal(globalThis.document.body.style.overflow, 'hidden');
    assert.equal(cleanup.__test.isOpen(), true);

    // Opening settings pauses the scheduler through a named drawer lock.
    assert.equal(cleanup.__test.isPaused(), false);
    clickShellAct('data');
    assert.equal(cleanup.__test.getExternalLocks().includes('drawer_open'), true);
    assert.equal(cleanup.__test.isPaused(), true, 'an open settings drawer pauses gameplay');
    clickShellAct('data');
    assert.equal(cleanup.__test.getExternalLocks().includes('drawer_open'), false);
    assert.equal(cleanup.__test.isPaused(), false, 'closing the drawer releases only its lock');

    cleanup.__test.closeArcade();
    assert.notEqual(globalThis.document.body.style.overflow, 'hidden');
    assert.equal(cleanup.__test.isOpen(), false);

    // Keyboard activation (native click without pointerup) opens the lobby.
    fab.dispatch('click', {});
    assert.equal(cleanup.__test.isOpen(), true, 'Tab + Enter/Space click opens the arcade');
    cleanup.__test.closeArcade();

    // Dragging to the right edge persists the side, and a wider viewport keeps
    // the launcher right-attached instead of replaying the phone x coordinate.
    fab.dispatch('pointerdown', { pointerId: 41, pointerType: 'touch', button: 0, clientX: 100, clientY: 100 });
    fab.dispatch('pointermove', { pointerId: 41, clientX: 350, clientY: 100 });
    fab.dispatch('pointerup', { pointerId: 41 });
    let fabPos = cleanup.__test.getPrefs().fabPos;
    assert.equal(fabPos.side, 'right');
    assert.equal(fabPos.x, 312);
    assert.equal(fab.classList.contains('spa-fab-edge-right'), true);
    // The synthetic click after pointerup must not reopen the arcade.
    fab.dispatch('click', {});
    assert.equal(cleanup.__test.isOpen(), false, 'the post-drag click is suppressed');

    globalThis.window.innerWidth = 900;
    env.dispatchWin('resize');
    assert.equal(parseFloat(fab.style.left), 900 - 48, 'right dock follows a desktop resize');
    assert.equal(fab.classList.contains('spa-fab-edge-right'), true);
    globalThis.window.innerWidth = 360;

    // Cleanup also restores a body left locked by an open arcade.
    cleanup.__test.openArcade();
    assert.equal(globalThis.document.body.style.overflow, 'hidden');
    cleanup();
    cleanup = null;
    assert.notEqual(globalThis.document.body.style.overflow, 'hidden');
  } finally {
    if (cleanup) cleanup();
    env.restore();
  }
});

test('v0.6.0 Batch 1: cartridge icon set, A1 gamepad FAB, and zero-emoji shell chrome/lobby', () => {
  const emojiRe = /\p{Extended_Pictographic}/u;
  const chromeIcons = ['gamepad', 'back', 'soundOn', 'soundOff', 'settings', 'close', 'sun', 'moon', 'tavern', 'system'];
  const actionIcons = [
    'mine', 'boom', 'flag', 'pick', 'undo', 'replay', 'newGame',
    'sparkle', 'copy', 'modeSmart', 'modeTap', 'clock', 'trophy',
  ];
  const badgeIds = [
    'mahjong', '2048', 'minesweeper', 'freecell',
    'sudoku', 'spider', 'tetris', 'watersort', 'snake',
    'monopoly', 'bubble', 'breakout',
  ];

  for (const name of [...chromeIcons, ...actionIcons]) {
    assert.ok(ICON_NAMES.includes(name), `${name} must be exported by icons.js`);
    const svg = iconSvg(name, { size: 18 });
    assert.match(svg, /^<svg /);
    assert.match(svg, /viewBox="0 0 24 24"/);
    assert.match(svg, /aria-hidden="true"/);
    assert.equal(emojiRe.test(svg), false, `${name} icon must not use emoji glyphs`);
  }

  for (const id of badgeIds) {
    assert.ok(GAME_BADGE_IDS.includes(id), `${id} must expose a bespoke lobby badge`);
    const svg = renderGameBadgeSvg(id, { size: 30 });
    assert.match(svg, /viewBox="0 0 40 40"/);
    assert.equal(emojiRe.test(svg), false, `${id} badge must not use emoji glyphs`);
  }
  const mineBadge = renderGameBadgeSvg('minesweeper');
  assert.match(mineBadge, /<circle /, 'Minesweeper badge is anchored by a circular mine body');
  assert.equal(mineBadge.includes('<polygon'), false, 'Minesweeper badge must never be a star polygon');
  assert.equal(mineBadge.includes('★'), false, 'Minesweeper badge must never be a star glyph');
  assert.match(renderGameBadgeSvg('not-a-game'), /spa-game-badge-svg/);

  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  const moduleStub = { mount: () => ({ unmount() {}, flush() {}, pause() {}, resume() {} }) };
  const catalog = [
    { id: 'mahjong', name: '麻将全集', icon: '🀄', status: 'ready', subtitle: '国标 · 四川 · 日本', module: moduleStub },
    { id: '2048', name: '2048', icon: '🔢', status: 'ready', subtitle: '滑块合成', module: moduleStub },
    { id: 'minesweeper', name: '扫雷', icon: '💣', status: 'ready', subtitle: '无猜版', module: moduleStub },
    { id: 'freecell', name: '空当接龙', icon: '🃏', status: 'ready', subtitle: '智能移牌', module: moduleStub },
    { id: 'sudoku', name: '数独', icon: '🔢', status: 'ready', subtitle: '铅笔笔记', module: moduleStub },
    { id: 'spider', name: '蜘蛛纸牌', icon: '🕷️', status: 'ready', subtitle: '十列经典', module: moduleStub },
    { id: 'tetris', name: '俄罗斯方块', icon: '🧱', status: 'ready', subtitle: 'SRS 踢墙', module: moduleStub },
    { id: 'watersort', name: '倒水瓶', icon: '🧪', status: 'ready', subtitle: '满瓶归色', module: moduleStub },
    { id: 'snake', name: '贪吃蛇', icon: '🐍', status: 'ready', subtitle: '限时金果', module: moduleStub },
    { id: 'monopoly', name: '大富翁', icon: '🎲', status: 'planned', phase: '规划中', subtitle: '买地盖楼', module: null },
    { id: 'bubble', name: '泡泡龙', icon: '🫧', status: 'planned', phase: '规划中', subtitle: '反弹消除', module: null },
    { id: 'breakout', name: '打砖块', icon: '🧱', status: 'planned', phase: '规划中', subtitle: '道具加强', module: null },
  ];
  let cleanup = null;
  try {
    cleanup = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: catalog,
      getGameEntry: (id) => catalog.find((g) => g.id === id) || null,
      folderName: 'st-catcart',
      localVersion: '0.6.0',
      autoCheckUpdate: false,
      storageBackend,
    });

    const rootEl = globalThis.document.getElementById('spa-root');
    const headerThemeBtn = rootEl.querySelector('.spa-header-theme-btn');
    const muteBtn = rootEl.querySelector('[data-shell-act="mute"]');
    const titleEl = rootEl.querySelector('.spa-title');
    const paw24 = iconSvg('paw', { size: 24 });
    assert.match(paw24, /^<svg [^>]*viewBox="0 0 24 24"/);
    assert.equal((paw24.match(/<circle /g) || []).length, 4, 'Paw icon uses four round toe pads');
    assert.match(paw24, /<path d="M12 11\.8c-2\.9 0-5\.4 2\.2-5\.4 4\.8[^"]*" fill="currentColor" stroke="none"\/>/, 'Paw keeps one broad three-lobed palm pad');
    assert.equal(paw24.includes('<ellipse '), false, 'Paw pads are round, never elongated ellipses');
    assert.match(rootEl.innerHTML, /class="spa-fab"[^>]*><svg [^>]*width="26" height="26"[^>]*stroke-width="2\.1"/, 'A1 FAB renders the gamepad SVG at 26px');
    assert.match(rootEl.innerHTML, /data-shell-act="back"[^>]*><svg [^>]*width="15" height="15"[^>]*stroke-width="2\.1"/, 'Header back icon is a compact 15px glyph');
    assert.match(rootEl.innerHTML, /data-shell-act="close"[^>]*><svg [^>]*width="15" height="15"[^>]*stroke-width="2\.2"/, 'Header close icon is a compact 15px glyph');
    assert.match(rootEl.innerHTML, /spa-title-led/);
    assert.equal(emojiRe.test(rootEl.innerHTML), false, 'Shell chrome markup is entirely emoji-free');
    assert.equal(rootEl.innerHTML.includes('⚙'), false);
    assert.equal(rootEl.innerHTML.includes('✕'), false);
    assert.equal(rootEl.innerHTML.includes('←'), false);
    assert.match(rootEl.innerHTML, /data-shell-act="data"/);
    assert.match(rootEl.innerHTML, /spa-gear-icon/);
    assert.match(rootEl.innerHTML, /data-shell-act="data"[^>]*><svg [^>]*width="15" height="15"[^>]*stroke-width="2\.2"/, 'Settings is a 15px triple-line glyph');
    assert.match(rootEl.innerHTML, /data-shell-act="close"[^>]*><svg /);
    assert.match(rootEl.innerHTML, /class="spa-icon-btn spa-header-theme-btn" data-shell-act="cycle-theme" aria-label="切换外观模式"/);
    assert.match(rootEl.innerHTML, /<div class="spa-header-right">\s*<button[^>]*data-shell-act="cycle-theme"[\s\S]*?data-shell-act="mute"[\s\S]*?data-shell-act="data"[\s\S]*?data-shell-act="close"/, 'Theme toggle sits leftmost in the header action cluster');

    cleanup.__test.openArcade();
    assert.match(muteBtn.innerHTML, /<svg /, 'Mute button is an SVG icon');
    assert.equal(muteBtn.innerHTML.includes('🔊'), false);
    assert.match(headerThemeBtn.innerHTML, /M6\.1 3\.8h11\.8/, 'Header theme button shows the Tavern goblet for the default Tavern preference');
    assert.equal(headerThemeBtn.title, '外观模式：跟随酒馆（点击切换）');
    assert.equal(headerThemeBtn.ariaLabel, '外观模式：跟随酒馆（点击切换）');

    const bodyEl = rootEl.querySelector('.spa-body');
    const backdropEl = rootEl.querySelector('.spa-backdrop');
    const drawerEl = rootEl.querySelector('.spa-drawer');
    const clickShellAct = (act, dataset = {}) => {
      const btn = {
        dataset: { shellAct: act, ...dataset },
        closest: (sel) => (sel === '[data-shell-act]' ? btn : null),
      };
      backdropEl.dispatch('click', { target: btn });
    };
    for (const id of ['mahjong', '2048', 'minesweeper', 'freecell', 'sudoku', 'spider', 'tetris', 'watersort', 'snake']) {
      assert.ok(bodyEl.innerHTML.includes(`data-game-badge="${id}"`), `${id} renders a cartridge badge card`);
    }
    for (const emoji of ['🀄', '🔢', '💣', '🃏', '🕷️', '🧱', '🧪', '🐍']) {
      assert.equal(bodyEl.innerHTML.includes(emoji), false, `Lobby must not render ${emoji}`);
    }
    assert.match(bodyEl.innerHTML, /class="spa-game-badge-svg"/);
    assert.equal(bodyEl.innerHTML.includes('data-shell-act="cycle-theme"'), false, 'Lobby no longer owns a theme toggle');
    assert.match(bodyEl.innerHTML, /class="spa-lobby-section-label"><svg [^>]*viewBox="0 0 24 24"[\s\S]*?<span>卡带库 · CATCART<\/span><span class="spa-lobby-count">9 款可插卡<\/span>/, 'Lobby title uses the paw icon and CATCART wordmark');
    assert.ok(bodyEl.innerHTML.includes('data-launch-game="mahjong"'), 'Cartridge cards keep their launch data attributes');
    assert.match(bodyEl.innerHTML, /data-launch-game="mahjong" data-game-badge="mahjong">\s*<span class="spa-cart-lip" aria-hidden="true">\s*<span class="spa-cart-grips"><span><\/span><span><\/span><span><\/span><\/span>\s*<span class="spa-cart-code">CAT-01<\/span>/, 'First cartridge card renders the lip, grips and catalogue code');
    assert.match(bodyEl.innerHTML, /<span class="spa-cart-main">[\s\S]*?<span class="spa-cart-paw-wm" aria-hidden="true"><svg /, 'Cartridge body carries the embossed paw watermark');
    assert.equal((bodyEl.innerHTML.match(/class="spa-cart-lip"/g) || []).length, 9, 'Every ready cartridge has a lip');
    assert.equal((bodyEl.innerHTML.match(/class="spa-cart-code">CAT-0[1-9]<\/span>/g) || []).length, 9, 'Each ready cartridge is numbered CAT-01..09');
    assert.equal(bodyEl.innerHTML.includes(iconSvg('paw', { size: 13 })), true, 'Lobby section title uses the 13px paw icon');
    assert.equal(bodyEl.innerHTML.includes(iconSvg('paw', { size: 18 })), true, 'Cartridge watermark uses the 18px paw icon');
    assert.match(bodyEl.innerHTML, /class="spa-lobby-records-bar" data-shell-act="open-records"/, 'Lobby top strip opens the personal records museum');
    assert.ok(bodyEl.innerHTML.includes('<span class="spa-lobby-records-title">战绩馆</span>'), 'Lobby top strip shows 战绩馆');
    assert.ok(
      bodyEl.innerHTML.indexOf('spa-lobby-records-bar') < bodyEl.innerHTML.indexOf('卡带库 · CATCART'),
      'Lobby records strip sits above the ready cartridges library',
    );
    assert.match(bodyEl.innerHTML, /<span>待上架空卡槽<\/span>/, 'Planned section is titled as empty cartridge slots');
    assert.match(bodyEl.innerHTML, /data-launch-game="monopoly" disabled/);
    assert.match(bodyEl.innerHTML, /class="spa-pill">规划中<\/span>/);
    assert.equal(bodyEl.innerHTML.includes('🎲'), false);

    cleanup.__test.launchGame('mahjong');
    assert.equal(titleEl.textContent, '麻将全集', 'Launch title drops the emoji and uses the cartridge name');
    assert.equal(emojiRe.test(titleEl.textContent), false);

    const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');

    // 2048 is the only fixed-content cartridge: mark the shell so CSS can
    // let it shrink-wrap and let the backdrop centre it, then clear on exit.
    const shellEl = rootEl.querySelector('.spa-shell');
    assert.equal(shellEl.dataset.game, 'mahjong', 'launchGame stamps the active cartridge id on the shell');
    cleanup.__test.launchGame('2048');
    assert.equal(shellEl.dataset.game, '2048', '2048 marks the shell for its shrink-wrap rule');
    cleanup.__test.renderLobby();
    assert.equal(shellEl.dataset.game, undefined, 'returning to the lobby removes the shell game marker');
    assert.match(css, /\.spa-shell\[data-game="2048"\]\s*\{\s*height:\s*auto;/, '2048 shell grows from content while max-height still caps short screens');

    // Drawer open state is mirrored as a shell class, so old WebViews without
    // :has() still regain the full cartridge height and never clip the card.
    cleanup.__test.launchGame('2048');
    assert.equal(shellEl.classList.contains('spa-shell-drawer-open'), false, 'launching a game closes the drawer and clears the fallback class');
    clickShellAct('data');
    assert.equal(drawerEl.hidden, false);
    assert.equal(shellEl.classList.contains('spa-shell-drawer-open'), true, 'opening the drawer marks the 2048 shell for its full-height fallback');
    clickShellAct('close-drawer');
    assert.equal(drawerEl.hidden, true);
    assert.equal(shellEl.classList.contains('spa-shell-drawer-open'), false, 'the close keycap clears the shell fallback class');
    clickShellAct('data');
    assert.equal(shellEl.classList.contains('spa-shell-drawer-open'), true);
    clickShellAct('data');
    assert.equal(drawerEl.hidden, true, 'the settings keycap closes the drawer again');
    assert.equal(shellEl.classList.contains('spa-shell-drawer-open'), false, 'the settings keycap clears the shell fallback class');
    clickShellAct('data');
    cleanup.__test.renderLobby();
    assert.equal(shellEl.classList.contains('spa-shell-drawer-open'), false, 'renderLobby resets the drawer fallback class');
    assert.equal(drawerEl.hidden, true);

    assert.match(css, /\.spa-shell\[data-game="2048"\]\.spa-shell-drawer-open\s*\{\s*height:\s*100%;/, '2048 regains full height through the class fallback for WebViews without :has()');
    assert.match(css, /\.spa-shell\[data-game="2048"\]:has\(\.spa-drawer:not\(\[hidden\]\)\)\s*\{\s*height:\s*100%;/, '2048 also regains full height from the :has() rule');

    // The remaining fixed-content portrait cartridges (FreeCell, Minesweeper,
    // Sudoku, Water Sort, Snake) share the same shrink-wrap, so an empty
    // cartridge panel never hides the tavern underneath it.
    const shrinkWrappedPortraitGames = ['freecell', 'minesweeper', 'sudoku', 'watersort', 'snake'];
    const ruleCss = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const id of shrinkWrappedPortraitGames) {
      assert.match(
        ruleCss,
        new RegExp(`\\.spa-shell\\[data-game="${id}"\\][^{}]*\\{[^}]*height:\\s*auto;`),
        `${id} shell hugs its board instead of stretching an empty panel to the bottom`,
      );
    }

    // Both drawer fallbacks must stay in their own rules: a browser without
    // :has() drops an entire selector list that contains it, so the class
    // fallback must never be merged with the :has() one.
    const classFallbackRules = [...ruleCss.matchAll(/([^{}]*\.spa-shell-drawer-open[^{}]*)\{([^{}]*)\}/g)];
    const hasFallbackRules = [...ruleCss.matchAll(/([^{}]*:has\([^{}]*)\{([^{}]*)\}/g)];
    for (const id of shrinkWrappedPortraitGames) {
      const marker = `[data-game="${id}"]`;
      const classRule = classFallbackRules.find((rule) => rule[1].includes(marker) && /height:\s*100%/.test(rule[2]));
      assert.ok(classRule, `${id} regains full height through the standalone class fallback`);
      assert.equal(classRule[1].includes(':has('), false, `${id} class fallback never relies on :has()`);
      const hasRule = hasFallbackRules.find((rule) => rule[1].includes(marker) && /height:\s*100%/.test(rule[2]));
      assert.ok(hasRule, `${id} regains full height through the standalone :has() fallback`);
      assert.equal(hasRule[1].includes('.spa-shell-drawer-open'), false, `${id} :has() fallback stands on its own`);
    }

    const baseShellRule = ruleCss.match(/\.spa-shell\s*\{([^}]*)\}/)?.[1] || '';
    assert.match(baseShellRule, /height:\s*100%;/, 'Lobby shell keeps the full cartridge height');
    assert.equal(
      /\.spa-shell\[data-game="mahjong"\][^{}]*\{[^}]*height:\s*auto;/.test(ruleCss),
      false,
      'Mahjong stays full height instead of being shrink-wrapped',
    );

    assert.match(css, /\.spa-drawer\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior:\s*contain;/, 'drawer scrolls vertically instead of clipping a tall card');
    assert.equal(/\.spa-drawer\s*\{[^}]*align-items:\s*flex-end/.test(css), false, 'drawer no longer pins the card to the bottom with align-items:flex-end');
    assert.match(css, /\.spa-drawer-card\s*\{[^}]*margin-top:\s*auto;[^}]*flex-shrink:\s*0;/, 'drawer card hugs the bottom only when there is spare room');
    const mjCss = fs.readFileSync(new URL('../games/mahjong/styles/mahjong.css', import.meta.url), 'utf8');
    assert.match(mjCss, /\.spa-shell-landscape \.spa-drawer\s*\{[^}]*align-items:\s*center;[^}]*justify-content:\s*flex-start;/, 'landscape drawer grows from the top so its first row is never clipped');
    assert.match(mjCss, /\.spa-shell-landscape \.spa-drawer-card\s*\{[^}]*margin-top:\s*auto;[^}]*margin-bottom:\s*auto;/, 'landscape card centres through auto margins');

    assert.match(css, /\.spa-fab\s*\{[^}]*border:\s*2px solid var\(--spa-fab-border\);[^}]*background:\s*var\(--spa-fab-bg\);[^}]*color:\s*var\(--spa-fab-fg\);[^}]*box-shadow:\s*var\(--spa-fab-shadow\)/);
    assert.match(css, /\.spa-header\s*\{[^}]*margin:\s*0 10px;[^}]*padding:\s*9px 0 7px;[^}]*background:\s*var\(--spa-bg\);[^}]*border-bottom:\s*2px solid var\(--spa-divider\)/, 'Header melts into the cartridge body with a full-width divider');
    assert.match(css, /\.spa-header-right\s*\{\s*gap:\s*5px;/, 'Header action cluster is tightly spaced');
    assert.match(css, /\.spa-icon-btn\s*\{[^}]*min-width:\s*28px;[^}]*height:\s*26px;[^}]*padding:\s*0 5px;[^}]*border-radius:\s*7px;[^}]*border:\s*1\.5px solid var\(--spa-border\);[^}]*background:\s*var\(--spa-surface-2\);[^}]*color:\s*var\(--spa-gold\);[^}]*box-shadow:\s*var\(--spa-shadow-card\)/, 'Header buttons are compact flat keycaps');
    assert.equal(css.includes('.spa-header-theme-btn'), false, 'Theme keycap no longer needs a separate colour override');
    assert.match(css, /\.spa-title-led\s*\{[^}]*box-shadow:\s*0 0 6px var\(--spa-gold\)/, 'Power LED glows softly in the dark shell');
    assert.match(css, /\.spa-update-dot\s*\{[^}]*top:\s*3px;[^}]*right:\s*3px;[^}]*width:\s*7px;[^}]*height:\s*7px;/, 'Update dot hugs the keycap corner');
    assert.match(css, /\.spa-root\[data-theme="light"\] \.spa-icon-btn,\s*\.spa-root\.spa-theme-light \.spa-icon-btn\s*\{[^}]*background:\s*var\(--spa-surface\);[^}]*color:\s*var\(--spa-text\);/, 'Light keycaps use the pale cartridge face with ink glyphs');
    assert.match(css, /\.spa-root:not\(\[data-theme="dark"\]\):not\(\.spa-theme-dark\) \.spa-icon-btn\s*\{[^}]*background:\s*var\(--spa-surface\);[^}]*color:\s*var\(--spa-text\);/, 'OS light fallback keycaps match the explicit light keys');
    assert.match(css, /\.spa-root\[data-theme="light"\] \.spa-lobby-section-label > svg,[\s\S]{0,420}?color:\s*var\(--spa-accent\)/, 'Light paw mark uses the cartridge theme red');
    assert.match(css, /\.spa-root\[data-theme="light"\] \.spa-cart-code,[\s\S]{0,420}?color:\s*var\(--spa-accent\)/, 'Light CAT-01 catalogue code uses the cartridge theme red');
    assert.match(css, /\.spa-root\[data-theme="light"\] \.spa-lobby-footer svg,[\s\S]{0,420}?color:\s*var\(--spa-accent\)/, 'Light footer paw mark uses the cartridge theme red');
    assert.match(css, /\.spa-root:not\(\[data-theme="dark"\]\):not\(\.spa-theme-dark\) \.spa-cart-code,[\s\S]{0,420}?color:\s*var\(--spa-accent\)/, 'OS light fallback catalogue code is theme red');
    assert.match(css, /\.spa-game-card\s*\{[^}]*flex-direction:\s*column;[^}]*align-items:\s*stretch;[^}]*padding:\s*0;[^}]*overflow:\s*hidden;/, 'Cartridge cards stack a lip over the cartridge body');
    assert.match(css, /\.spa-cart-lip\s*\{[^}]*display:\s*flex;[^}]*justify-content:\s*space-between;/, 'Cartridge lip lays out grips and code');
    assert.match(css, /\.spa-cart-grips\s*\{[^}]*display:\s*inline-flex;/, 'Cartridge lip includes grip ridges');
    assert.match(css, /\.spa-cart-code\s*\{[^}]*color:\s*var\(--spa-gold\);/, 'Catalogue code is a gold detail');
    assert.match(css, /\.spa-cart-main\s*\{[^}]*position:\s*relative;[^}]*display:\s*flex;/, 'Cartridge body anchors the embossed paw');
    assert.match(css, /\.spa-cart-paw-wm\s*\{[^}]*position:\s*absolute;[^}]*opacity:\s*0\.24;/, 'Paw watermark is a subtle embossed stamp');
    assert.match(css, /\.spa-plan-item\s*\{[^}]*border:\s*2px dashed var\(--spa-border-muted\);/, 'Planned slots use dashed empty-cartridge borders');
    assert.match(css, /\.spa-lobby-footer\s*\{[^}]*display:\s*flex;[^}]*border:\s*1px solid var\(--spa-border-muted\);/, 'Lobby footer renders as a bordered retro plaque');
    assert.equal(css.includes('.spa-lobby-bar'), false, 'Legacy lobby bar CSS is removed');
    assert.equal(css.includes('.spa-lobby-tip'), false, 'Legacy lobby tip CSS is removed');
    assert.equal(css.includes('.spa-lobby-theme'), false, 'Legacy lobby theme toggle CSS is removed');
    assert.match(css, /\.spa-shell\s*\{[^}]*background:\s*var\(--spa-bg\);[^}]*border:\s*2\.5px solid var\(--spa-border\);[^}]*border-radius:\s*14px;[^}]*box-shadow:\s*var\(--spa-shadow-shell\)/);
    assert.match(css, /\.spa-header\s*\{[^}]*border-bottom:\s*2px solid var\(--spa-divider\)/);
    assert.match(css, /\.spa-btn-primary\s*\{[^}]*background:\s*var\(--spa-accent\);[^}]*border:\s*2px solid var\(--spa-accent-border\);[^}]*box-shadow:\s*var\(--spa-shadow-accent\)/);
    assert.match(css, /\.spa-theme-pill\.is-active\s*\{[^}]*background:\s*var\(--spa-accent\);[^}]*border:\s*2px solid var\(--spa-accent-border\)/);
    assert.match(css, /\.spa-game-card\[data-game-badge="mahjong"\] \.spa-game-icon\s*\{[^}]*background:\s*#2c5141/);
    assert.ok((css.match(/--spa-bg:\s*#dcd9ce/g) || []).length >= 2, 'Light cartridge palette is shared by explicit + OS fallback');
    assert.match(css, /--spa-bg:\s*#131316/);
    assert.equal(css.includes('#f4f6fb'), false, 'Old cool-blue light palette is fully removed');
    assert.equal(css.includes('#2558d9'), false, 'Old blue accent is fully removed');
    assert.equal(css.includes('linear-gradient'), false, 'Shell styling uses flat solid fills, never glossy gradients');
  } finally {
    if (cleanup) cleanup();
    env.restore();
  }
});

test('v0.6.2 A1 FAB: single-ring chrome and a diagonally offset retro gamepad', () => {
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');

  assert.equal(css.includes('.spa-fab::after'), false, 'A1 FAB drops the redundant inner ring pseudo-element');
  assert.equal(css.includes('--spa-fab-ring'), false, 'A1 FAB no longer exposes a second ring token');
  assert.match(css, /\.spa-fab svg\s*\{[^}]*display:\s*block;[^}]*flex:\s*0 0 auto;[^}]*margin:\s*0/, 'FAB SVG opts out of flex shrinking and baseline margins');
  assert.match(css, /--spa-fab-bg:\s*#1c1c20;[\s\S]*?--spa-fab-border:\s*#e5b95c;[\s\S]*?--spa-fab-fg:\s*#ebd08c;[\s\S]*?--spa-fab-shadow:\s*0 4px 12px rgba\(0, 0, 0, 0\.45\), 0 0 8px rgba\(229, 185, 92, 0\.22\)/, 'Dark FAB keeps the black-gold face with a soft gold halo');
  assert.match(css, /--spa-fab-bg:\s*#ece9df;[\s\S]*?--spa-fab-border:\s*#494b45;[\s\S]*?--spa-fab-fg:\s*#b22e46;[\s\S]*?--spa-fab-shadow:\s*0 3px 10px rgba\(0, 0, 0, 0\.28\)/, 'Light FAB uses the pale DMG face with a red gamepad');
  assert.ok((css.match(/--spa-fab-bg:\s*#ece9df/g) || []).length >= 2, 'Light FAB face is shared by explicit + OS fallback');
  assert.ok((css.match(/--spa-fab-border:\s*#494b45/g) || []).length >= 2, 'Light FAB charcoal border is shared by explicit + OS fallback');
  assert.ok((css.match(/--spa-fab-fg:\s*#b22e46/g) || []).length >= 2, 'Light FAB red gamepad is shared by explicit + OS fallback');
  assert.ok((css.match(/--spa-fab-shadow:\s*0 3px 10px rgba\(0, 0, 0, 0\.28\)/g) || []).length >= 2, 'Light FAB shadow is shared by explicit + OS fallback');

  const gamepad = iconSvg('gamepad', { size: 26, strokeWidth: 2.1 });
  assert.match(gamepad, /viewBox="0 0 24 24"/);
  assert.match(gamepad, /width="26" height="26"/, 'A1 FAB renders the gamepad at 26px');
  assert.match(gamepad, /stroke-width="2\.1"/, 'A1 stroke weight is a confident 2.1px');
  const capsuleMatch = gamepad.match(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="([\d.]+)"\/>/);
  assert.ok(capsuleMatch, 'Gamepad body is a horizontal capsule rect');
  const [, x, y, width, height, rx] = capsuleMatch.map(Number);
  assert.equal(x + width / 2, 12, 'Capsule is horizontally centered on the 24 grid');
  assert.equal(y + height / 2, 12, 'Capsule is vertically centered on the 24 grid');
  assert.equal(rx, 5.5, 'Capsule ends stay fully rounded');
  assert.match(gamepad, /<path d="M7\.5 10v4M5\.5 12h4"\/>/, 'D-pad sits on the capsule centerline');
  assert.match(gamepad, /<circle cx="15\.6" cy="11" r="1" fill="currentColor" stroke="none"\/>/);
  assert.match(gamepad, /<circle cx="17\.8" cy="13" r="1" fill="currentColor" stroke="none"\/>/);
  const buttonYs = [...gamepad.matchAll(/<circle cx="[\d.]+" cy="([\d.]+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(buttonYs, [11, 13], 'Both action buttons step diagonally across the capsule');
});

test('v0.6.2 Mahjong settlement: Sichuan win events sit flush under the title without a nested frame', () => {
  const mjCss = fs.readFileSync(new URL('../games/mahjong/styles/mahjong.css', import.meta.url), 'utf8');
  const boxRule = mjCss.match(/\.spa-mj-settle-winner,[\s\S]*?\{[^}]*\}/)?.[0] || '';
  assert.ok(boxRule, 'Settlement box rule still exists');
  assert.equal(boxRule.includes('.spa-mj-sichuan-wins'), false, 'Sichuan win list is no longer wrapped in the settlement card frame');
  assert.match(boxRule, /\.spa-mj-sichuan-wind-rain,[\s\S]*?\.spa-mj-sichuan-audit,[\s\S]*?\.spa-mj-riichi-audit\s*\{/, 'Wind-rain, audit and riichi blocks keep their framed cards');
  assert.match(boxRule, /padding:\s*8px;/, 'Framed audit cards breathe away from their borders');
  assert.match(mjCss, /\.spa-mj-sichuan-wins\s*\{\s*border:\s*none;\s*background:\s*transparent;\s*padding:\s*0;\s*\}/, 'Sichuan win events are borderless, transparent rows');
});

test('v0.7.12 mobile viewport guards: backdrop fills the visual viewport and portrait landscape shells use the backdrop as containing block', () => {
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const backdropRule = css.match(/^\.spa-backdrop\s*\{[^}]*\}/m)?.[0] || '';
  assert.ok(backdropRule, 'Backdrop base rule still exists');
  assert.match(backdropRule, /top:\s*0;\s*right:\s*0;\s*bottom:\s*0;\s*left:\s*0;/);
  assert.match(backdropRule, /width:\s*100%;/);
  assert.match(backdropRule, /height:\s*100vh;/);
  assert.match(backdropRule, /height:\s*100dvh;/);
  assert.match(backdropRule, /min-height:\s*100vh;/);
  assert.match(backdropRule, /min-height:\s*100dvh;/);

  const portraitRule =
    css.match(
      /@media \(orientation: portrait\) and \(pointer: coarse\),\s*\(orientation: portrait\) and \(max-width: 600px\)\s*\{[\s\S]*?\.spa-shell\.spa-shell-landscape\s*\{[\s\S]*?rotate\(90deg\)/,
    )?.[0] || '';
  assert.ok(portraitRule, 'Portrait landscape shell media rule still rotates 90deg');
  assert.match(portraitRule, /\.spa-shell\.spa-shell-landscape\s*\{[^}]*position:\s*absolute;/);

  const desktopRule =
    css.match(/@media \(min-width: 960px\)\s*\{[\s\S]*?\.spa-shell\s*\{[^}]*\}/)?.[0] || '';
  assert.match(
    desktopRule,
    /max-height:\s*calc\(100vh - 32px\);\s*max-height:\s*calc\(100dvh - 32px\);/,
    'Desktop keeps a 100vh max-height fallback before 100dvh',
  );
});

test('v0.7.12 backdrop viewport patch repairs a collapsed fixed containing block and clears cleanly', () => {
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  let cleanup = null;
  try {
    cleanup = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: [],
      getGameEntry: () => null,
      folderName: 'st-catcart',
      localVersion: '0.7.12',
      autoCheckUpdate: false,
      storageBackend,
    });

    const rootEl = globalThis.document.getElementById('spa-root');
    const backdropEl = rootEl.querySelector('.spa-backdrop');
    const rect = { top: -120, left: 0, width: 360, height: 16 };
    backdropEl.getBoundingClientRect = () => ({ ...rect });

    cleanup.__test.openArcade();
    assert.equal(backdropEl.style.top, '120px', 'Collapsed backdrop compensates for transformed containing block scroll offset');
    assert.equal(backdropEl.style.bottom, 'auto');
    assert.equal(backdropEl.style.height, '780px', 'Collapsed backdrop grows to the visual viewport height');
    assert.equal(backdropEl.style.minHeight, '780px');
    assert.equal(backdropEl.style.width || '', '', 'Matching width needs no inline override');

    globalThis.window.visualViewport.width = 400;
    globalThis.window.visualViewport.height = 900;
    globalThis.window.visualViewport.offsetLeft = 3;
    globalThis.window.visualViewport.offsetTop = 12;
    rect.top = -150;
    rect.left = -12;
    rect.width = 300;
    rect.height = 400;
    env.dispatchWin('resize');
    assert.equal(backdropEl.style.top, '162px');
    assert.equal(backdropEl.style.left, '15px');
    assert.equal(backdropEl.style.right, 'auto');
    assert.equal(backdropEl.style.width, '400px');
    assert.equal(backdropEl.style.height, '900px');
    assert.equal(backdropEl.style.minHeight, '900px');

    globalThis.window.visualViewport.width = 390;
    globalThis.window.visualViewport.height = 850;
    globalThis.window.visualViewport.offsetLeft = 0;
    globalThis.window.visualViewport.offsetTop = 0;
    rect.top = -300;
    rect.left = -1;
    rect.width = 390;
    rect.height = 200;
    env.dispatchVisualViewport('resize');
    assert.equal(backdropEl.style.top, '300px');
    assert.equal(backdropEl.style.height, '850px');
    assert.equal(backdropEl.style.minHeight, '850px');

    cleanup.__test.closeArcade();
    for (const prop of ['top', 'left', 'right', 'bottom', 'width', 'height', 'minHeight']) {
      assert.equal(backdropEl.style[prop], '', `closeArcade clears the ${prop} viewport patch`);
    }

    rect.top = 0;
    rect.left = 0;
    rect.width = 0;
    rect.height = 0;
    cleanup.__test.openArcade();
    assert.deepEqual(
      {
        top: backdropEl.style.top,
        left: backdropEl.style.left,
        width: backdropEl.style.width,
        height: backdropEl.style.height,
        minHeight: backdropEl.style.minHeight,
      },
      { top: '', left: '', width: '', height: '', minHeight: '' },
      'A layout-less mock DOM with a 0x0 rect must not receive inline viewport styles',
    );

    assert.equal(env.visualViewportListenerCount('resize'), 1);
    assert.equal(env.visualViewportListenerCount('scroll'), 1);
    cleanup();
    cleanup = null;
    assert.equal(env.visualViewportListenerCount('resize'), 0, 'cleanup removes visualViewport resize listeners');
    assert.equal(env.visualViewportListenerCount('scroll'), 0, 'cleanup removes visualViewport scroll listeners');
  } finally {
    if (cleanup) cleanup();
    env.restore();
  }
});

test('v0.12.0 version sync: manifest, package, shell and loader agree', () => {
  const root = new URL('..', import.meta.url);
  const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', root), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'));
  const shellSrc = fs.readFileSync(new URL('shell/app.js', root), 'utf8');
  const loaderSrc = fs.readFileSync(new URL('index.js', root), 'utf8');
  const progress = fs.readFileSync(new URL('PROGRESS.md', root), 'utf8');
  assert.equal(manifest.version, '0.14.1.2');
  assert.equal(pkg.version, '0.14.1.2');
  assert.match(shellSrc, /APP_VERSION = '0\.14\.1\.2'/);
  assert.match(loaderSrc, /APP_VERSION \|\| '0\.14\.1\.2'/);
  const cnCss = fs.readFileSync(new URL('games/catnest/styles/catnest.css', root), 'utf8');
  assert.match(
    cnCss,
    /\.spa-cn-host \.cn-modal-backdrop\s*\{[^}]*justify-content:\s*center;/s,
    'catnest modals must remain vertically centered rather than pinned to the top',
  );
  const mpCss = fs.readFileSync(new URL('games/monopoly/styles/monopoly.css', root), 'utf8');
  assert.match(
    mpCss,
    /\.spa-mp\s*\{[^}]*position:\s*relative;/s,
    'monopoly root must establish a positioning context so modals never cover the shell header',
  );
  assert.doesNotMatch(
    mpCss,
    /\.mp-mask[^{]*\{[^}]*align-items:\s*flex-start/s,
    'monopoly modal masks must remain vertically centered rather than pinned to the top',
  );
  assert.ok(Array.isArray(manifest.release_notes) && manifest.release_notes.length > 0, 'manifest includes release_notes');
  assert.ok(Array.isArray(manifest.changelog) && manifest.changelog[0]?.version === manifest.version, 'manifest changelog starts with current version');
  assert.ok(progress.trim().split('\n').length <= 35, 'PROGRESS.md stays within the 35-line cap');
});

test('Update modal filters changelog strictly to delta (> localVersion), bypasses branch CDN lag via commit SHA, and never shows 新提交', async () => {
  const sampleChangelog = [
    { version: '0.13.1.13', notes: ['十三版新增增量过滤'] },
    { version: '0.13.1.12', notes: ['十二版精简饲料槽文案'] },
    { version: '0.13.1.11', notes: ['十一版新增更新弹窗'] },
    { version: '0.13.1.10', notes: ['十版商店单行分类（已装旧版）'] },
  ];

  // Case 1: Multi-version upgrade (0.13.1.10 -> 0.13.1.13) renders grouped 13/12/11 only, never 10
  {
    const env = createFakeShellDom();
    let cleanup = null;
    try {
      const fetchImpl = async (url) => {
        const u = String(url);
        if (u === '/api/extensions/discover') return { ok: true, async json() { return []; } };
        if (u === '/api/extensions/version') return { ok: true, async json() { return { isUpToDate: false }; } };
        if (u.includes('contents/manifest.json')) {
          return {
            ok: true,
            async json() {
              return { version: '0.13.1.13', release_notes: ['十三版新增增量过滤'], changelog: sampleChangelog };
            },
          };
        }
        return { ok: false, status: 404, async text() { return ''; } };
      };
      cleanup = mountShell({
        createScheduler, createStorageManager, createSoundEngine,
        GAME_CATALOG: [], getGameEntry: () => null,
        folderName: 'st-catcart', localVersion: '0.13.1.10', updateChannel: 'beta',
        autoCheckUpdate: false, fetchImpl, storageBackend: createMemoryStorage(),
      });
      cleanup.__test.openArcade();
      const res = await cleanup.__test.checkExtensionUpdate({ silent: false });
      assert.equal(res.latestRemoteVersion, '0.13.1.13');
      const html = cleanup.__test.getUpdateModalHtml();
      assert.match(html, /发现新版本 v0\.13\.1\.13/);
      assert.match(html, /当前版本 v0\.13\.1\.10 → 最新 v0\.13\.1\.13/);
      assert.match(html, /十三版新增增量过滤/);
      assert.match(html, /十二版精简饲料槽文案/);
      assert.match(html, /十一版新增更新弹窗/);
      assert.match(html, /spa-upd-group-ver">v0\.13\.1\.13/);
      assert.match(html, /spa-upd-group-ver">v0\.13\.1\.12/);
      assert.doesNotMatch(html, /十版商店单行分类/);
      assert.doesNotMatch(html, /新提交/);
    } finally {
      cleanup?.();
      env.restore();
    }
  }

  // Case 2: CDN lag right after push (gitOutdated=true, branch mirrors return stale 0.13.1.12 -> commit SHA fetch gets true 0.13.1.13)
  {
    const env = createFakeShellDom();
    let cleanup = null;
    try {
      const staleManifest = {
        version: '0.13.1.12',
        release_notes: ['十二版精简饲料槽文案'],
        changelog: sampleChangelog.slice(1),
      };
      const freshManifest = {
        version: '0.13.1.13',
        release_notes: ['十三版新增增量过滤'],
        changelog: sampleChangelog,
      };
      const fakeSha = 'abcdef1234567890abcdef1234567890abcdef12';
      const fetchImpl = async (url) => {
        const u = String(url);
        if (u === '/api/extensions/discover') return { ok: true, async json() { return []; } };
        if (u === '/api/extensions/version') return { ok: true, async json() { return { isUpToDate: false }; } };
        if (u.includes('/commits/beta')) return { ok: true, async json() { return { sha: fakeSha }; } };
        if (u.includes(`/${fakeSha}/manifest.json`)) return { ok: true, async json() { return freshManifest; } };
        if (u.includes('manifest.json')) return { ok: true, async json() { return staleManifest; } };
        return { ok: false, status: 404, async text() { return ''; } };
      };
      cleanup = mountShell({
        createScheduler, createStorageManager, createSoundEngine,
        GAME_CATALOG: [], getGameEntry: () => null,
        folderName: 'st-catcart', localVersion: '0.13.1.12', updateChannel: 'beta',
        autoCheckUpdate: false, fetchImpl, storageBackend: createMemoryStorage(),
      });
      cleanup.__test.openArcade();
      const res = await cleanup.__test.checkExtensionUpdate({ silent: false });
      assert.equal(res.latestRemoteVersion, '0.13.1.13');
      const html = cleanup.__test.getUpdateModalHtml();
      assert.match(html, /发现新版本 v0\.13\.1\.13/);
      assert.match(html, /当前版本 v0\.13\.1\.12 → 最新 v0\.13\.1\.13/);
      assert.match(html, /立即更新 v0\.13\.1\.13/);
      assert.match(html, /十三版新增增量过滤/);
      assert.doesNotMatch(html, /十二版精简饲料槽文案/, 'Single-version upgrade must exclude already-installed version notes');
      assert.doesNotMatch(html, /spa-upd-group-ver/, 'Single-version upgrade keeps flat bullet list without redundant group header');
      assert.doesNotMatch(html, /新提交/);
    } finally {
      cleanup?.();
      env.restore();
    }
  }

  // Case 3: Total mirror staleness fallback (gitOutdated=true, even commit API fails -> never leaks stale notes, never prints 新提交)
  {
    const env = createFakeShellDom();
    let cleanup = null;
    try {
      const fetchImpl = async (url) => {
        const u = String(url);
        if (u === '/api/extensions/discover') return { ok: true, async json() { return []; } };
        if (u === '/api/extensions/version') return { ok: true, async json() { return { isUpToDate: false }; } };
        if (u.includes('/commits/beta')) return { ok: false, status: 403, async text() { return ''; } };
        if (u.includes('manifest.json')) {
          return {
            ok: true,
            async json() {
              return { version: '0.13.1.12', release_notes: ['十二版旧日志不该泄露'] };
            },
          };
        }
        return { ok: false, status: 404, async text() { return ''; } };
      };
      cleanup = mountShell({
        createScheduler, createStorageManager, createSoundEngine,
        GAME_CATALOG: [], getGameEntry: () => null,
        folderName: 'st-catcart', localVersion: '0.13.1.12', updateChannel: 'beta',
        autoCheckUpdate: false, fetchImpl, storageBackend: createMemoryStorage(),
      });
      cleanup.__test.openArcade();
      const res = await cleanup.__test.checkExtensionUpdate({ silent: false });
      assert.equal(res.hasUpdate, true);
      assert.equal(res.latestRemoteVersion, null);
      const html = cleanup.__test.getUpdateModalHtml();
      assert.doesNotMatch(html, /新提交/);
      assert.doesNotMatch(html, /十二版旧日志不该泄露/);
      assert.match(html, /已有最新更新/);
      assert.match(html, /本次更新日志暂未拉取到/);
    } finally {
      cleanup?.();
      env.restore();
    }
  }
});

test('Phase1E P0/P1/P2: #01 syncEpoch & pendingAutoSync, #03 corruptReadOnly, #04 compact export, #05 no ping-pong acceptIncoming', async () => {
  // #03 + #04 + #05 unit storage checks
  const failStorage = createMemoryStorage();
  failStorage.setItem('st_catcart_v1', '{CORRUPTED_SAVE_KEEP_ME');
  failStorage.setFailWrites(true);
  const corruptMgr = createStorageManager({ backend: failStorage, debounceMs: 0 });
  assert.equal(corruptMgr.isCorruptReadOnly(), true, 'enters corruptReadOnly when load and backup both fail');
  assert.equal(corruptMgr.exportCorruptedRawSave(), '{CORRUPTED_SAVE_KEEP_ME');
  assert.equal(corruptMgr.setGameData('2048', { score: 2 }, { immediate: true }), false);
  assert.equal(corruptMgr.flush(), false);
  assert.equal(failStorage.getItem('st_catcart_v1'), '{CORRUPTED_SAVE_KEEP_ME', 'original key must remain untouched');

  // #04: exportJson produces compact JSON without pretty indentation
  const normalBackend = createMemoryStorage();
  const mgr = createStorageManager({ backend: normalBackend, debounceMs: 0, tabId: 'tab_1' });
  mgr.setGameData('2048', { board: [[2, 4], [8, 16]], score: 30 }, { immediate: true });
  const exported = mgr.exportJson();
  assert.equal(exported.includes('\n  '), false, 'exportJson must be compact JSON');
  assert.equal(JSON.parse(exported).games['2048'].score, 30);

  // #05: acceptIncoming does NOT rewrite back to backend with local tabId/new updatedAt
  const writes = [];
  const spyBackend = {
    getItem: (k) => normalBackend.getItem(k),
    setItem: (k, v) => {
      writes.push({ k, v });
      normalBackend.setItem(k, v);
    },
    removeItem: (k) => normalBackend.removeItem(k),
  };
  const tabBMgr = createStorageManager({
    backend: spyBackend,
    debounceMs: 0,
    tabId: 'tab_B',
    onConflict(payload) {
      assert.equal(payload.acceptIncoming(), true);
    },
  });
  writes.length = 0;
  const remoteUpdatedAt = Date.now() + 50000;
  const remoteSave = {
    version: 1,
    updatedAt: remoteUpdatedAt,
    writerTabId: 'tab_A',
    prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: null, leftHanded: false },
    games: { '2048': { score: 2048 } },
  };
  normalBackend.setItem('st_catcart_v1', JSON.stringify(remoteSave));
  tabBMgr.handleStorageEvent({ key: 'st_catcart_v1', newValue: JSON.stringify(remoteSave) });
  assert.equal(writes.length, 0, 'acceptIncoming must not rewrite back to localStorage');
  assert.equal(tabBMgr.getGameData('2048').score, 2048);
  assert.equal(tabBMgr.getSnapshot().writerTabId, 'tab_A');
  assert.equal(tabBMgr.getSnapshot().updatedAt, remoteUpdatedAt);

  // #01: syncEpoch, stale response discard on import, lastSyncAt-only patch, and pendingAutoSync drain
  const env = createFakeShellDom();
  const origFetch = globalThis.fetch;
  const syncCalls = [];
  let resolveFirstSync;
  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    syncCalls.push({ url: String(url), body });
    if (syncCalls.length === 1) {
      await new Promise((r) => { resolveFirstSync = r; });
      return { ok: true, status: 200, json: async () => ({ ok: true, syncedAt: 111111 }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, syncedAt: 222222 }) };
  };
  const shellBackend = createMemoryStorage();
  const dummyCatalog = [
    {
      id: '2048',
      name: '2048',
      status: 'ready',
      module: {
        validateState: () => true,
        mount() { return { unmount() {} }; },
      },
    },
  ];
  let cleanup;
  try {
    cleanup = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: dummyCatalog,
      getGameEntry: (id) => dummyCatalog.find((g) => g.id === id) || null,
      folderName: 'st-catcart',
      localVersion: '0.11.0',
      autoCheckUpdate: false,
      storageBackend: shellBackend,
    });
    const rec0 = cleanup.__test.getRecords();
    rec0.profile.nickname = '原号猫';
    rec0.profile.playerId = 'cc_oldplayer01';
    rec0.profile.token = 'tok_oldplayer_123456';
    const rootSnap = cleanup.__test.getStorageSnapshot();
    rootSnap.records = rec0;
    cleanup.__test.applyImportSaveText(JSON.stringify(rootSnap));

    cleanup.__test.openArcade();
    cleanup.__test.launchGame('2048');
    // Trigger 1st sync (in flight)
    const pFirst = cleanup.__test.maybeAutoSyncLeaderboard({ force: true });
    for (let i = 0; i < 20 && !resolveFirstSync; i += 1) await new Promise((r) => setTimeout(r, 2));
    assert.ok(resolveFirstSync, 'first sync should be in-flight');

    // While 1st sync is in-flight, record a new 2048 win -> triggers pendingAutoSync
    cleanup.__test.handleGameEvent({ type: 'game_result', gameId: '2048', won: true, score: 4096 });
    resolveFirstSync();
    await pFirst;
    await flushAsyncWork(6);
    assert.equal(syncCalls.length, 2, 'pendingAutoSync must drain with a second upload');
    assert.equal(cleanup.__test.getRecords().games['2048'].bestScore, 4096, 'latest score preserved');
    assert.equal(cleanup.__test.getRecords().lastSyncAt, 222222, 'only lastSyncAt updated on latest records');

    // Now simulate stale sync invalidated by importing a new account save (and unmount must not sync old account!)
    syncCalls.length = 0;
    let resolveSlow;
    globalThis.fetch = async (url, init) => {
      syncCalls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
      if (syncCalls.length === 1) {
        await new Promise((r) => { resolveSlow = r; });
        return { ok: true, status: 200, json: async () => ({ ok: true, syncedAt: 333333 }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, syncedAt: 444444 }) };
    };
    const pSlow = cleanup.__test.maybeAutoSyncLeaderboard({ force: true });
    for (let i = 0; i < 20 && !resolveSlow; i += 1) await new Promise((r) => setTimeout(r, 2));
    const importCountBefore = syncCalls.length;
    cleanup.__test.applyImportSaveText(JSON.stringify({
      version: 1,
      updatedAt: Date.now() + 5000,
      writerTabId: 'import',
      prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: null, leftHanded: false },
      games: {},
      records: {
        v: 1,
        totalPlayMs: 0,
        games: {},
        highlights: [],
        migratedLegacy: {},
        profile: { playerId: 'cc_newplayer02', token: 'tok_newplayer_123456', nickname: '新号猫', avatarGameId: '2048', customAvatar: '', favoriteGameId: '', bio: '' },
        autoSync: true,
        lastSyncAt: 0,
      },
    }));
    assert.equal(syncCalls.length, importCountBefore, 'importing save must not trigger auto-sync for old account');
    resolveSlow();
    await pSlow;
    await flushAsyncWork();
    assert.equal(cleanup.__test.getRecords().profile.playerId, 'cc_newplayer02');
    assert.equal(cleanup.__test.getRecords().lastSyncAt, 0, 'stale sync response must not overwrite new account lastSyncAt');
  } finally {
    globalThis.fetch = origFetch;
    if (cleanup) cleanup();
    env.restore();
  }
});

test('Phase1E P1/P2: #06 syncPlaytimeTicker, #07 degraded import/hotReload, #14 immediate share sync, #31 scroll/focus', async () => {
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  const origFetch = globalThis.fetch;
  const syncUrls = [];
  let failNextSync = false;
  globalThis.fetch = async (url) => {
    syncUrls.push(String(url));
    if (failNextSync) return { ok: false, status: 500, json: async () => ({ error: 'boom' }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, syncedAt: 555555 }) };
  };

  // Catalog with degraded mahjong (module: null) and working 2048
  const degradedCatalog = [
    { id: 'mahjong', name: '麻将全集', status: 'planned', degraded: true, module: null },
    {
      id: '2048',
      name: '2048',
      status: 'ready',
      module: {
        validateState: () => true,
        mount() { return { unmount() {} }; },
      },
    },
  ];
  let cleanup;
  try {
    cleanup = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: degradedCatalog,
      degradedGames: [{ id: 'mahjong', name: '麻将全集' }],
      getGameEntry: (id) => degradedCatalog.find((g) => g.id === id) || null,
      folderName: 'st-catcart',
      localVersion: '0.11.0',
      autoCheckUpdate: false,
      storageBackend,
    });

    // #07: Importing save for degraded mahjong must throw & not overwrite
    assert.throws(
      () => cleanup.__test.applyImportSaveText(JSON.stringify({
        version: 1,
        updatedAt: Date.now() + 1000,
        writerTabId: 'x',
        prefs: {},
        games: { mahjong: { v: 1 } },
      })),
      /校验未通过/,
    );

    cleanup.__test.openArcade();
    cleanup.__test.launchGame('2048');
    assert.equal(cleanup.__test.isPlaytimeTickerRunning(), true, 'ticker runs after launching game');

    const rootEl = globalThis.document.getElementById('spa-root');
    const backdropEl = rootEl.querySelector('.spa-backdrop');
    const clickAct = (act) => {
      const btn = { dataset: { shellAct: act }, closest: (s) => (s === '[data-shell-act]' ? btn : null) };
      backdropEl.dispatch('click', { target: btn });
    };
    clickAct('data'); // open drawer
    assert.equal(cleanup.__test.isPlaytimeTickerRunning(), false, 'ticker stops when drawer opens');
    clickAct('close-drawer');
    assert.equal(cleanup.__test.isPlaytimeTickerRunning(), true, 'ticker resumes when drawer closes');

    cleanup.__test.openRecordsModal();
    assert.equal(cleanup.__test.isPlaytimeTickerRunning(), false, 'ticker stops when records modal opens');
    cleanup.__test.closeRecordsModal();
    assert.equal(cleanup.__test.isPlaytimeTickerRunning(), true, 'ticker resumes when records modal closes');

    globalThis.document.hidden = true;
    env.dispatchDoc('visibilitychange');
    assert.equal(cleanup.__test.isPlaytimeTickerRunning(), false, 'ticker stops on visibilitychange hidden');
    globalThis.document.hidden = false;
    env.dispatchDoc('visibilitychange');
    assert.equal(cleanup.__test.isPlaytimeTickerRunning(), true, 'ticker resumes on visibilitychange visible');

    cleanup.__test.closeArcade();
    assert.equal(cleanup.__test.isPlaytimeTickerRunning(), false, 'ticker stops when arcade closes');
    cleanup.__test.openArcade();
    assert.equal(cleanup.__test.isPlaytimeTickerRunning(), true, 'ticker resumes when arcade reopens with active game');

    // #14: toggle-share and remove-highlight trigger immediate sync bypassing 90s cooldown
    const rec = cleanup.__test.getRecords();
    rec.profile.nickname = '晒牌猫';
    rec.highlights.push({
      id: 'hl_share_1',
      gameId: 'mahjong',
      presetId: 'guobiao',
      presetName: '国标',
      fanTotal: 16,
      scoreDelta: 32,
      fans: ['清一色'],
      handTiles: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 31],
      melds: [],
      winTile: 31,
      isSelfDraw: true,
      createdAt: 1000,
      shared: false,
    });
    const snapWithHl = cleanup.__test.getStorageSnapshot();
    snapWithHl.records = rec;
    cleanup.__test.applyImportSaveText(JSON.stringify(snapWithHl));

    cleanup.__test.openRecordsModal();
    const recHost = rootEl.querySelector('.spa-records-host');
    const hlFilters = recHost.querySelector('.spa-rec-hl-filters');
    hlFilters.scrollLeft = 42;
    cleanup.__test.renderRecordsModal();
    assert.equal(recHost.querySelector('.spa-rec-hl-filters').scrollLeft, 42, '#31 preserves .spa-rec-hl-filters scrollLeft');

    // Click toggle-share twice rapidly -> both hit /api/sync immediately (bypassing 90s cooldown)
    syncUrls.length = 0;
    const shareBtn = { dataset: { recAct: 'toggle-share', highlightId: 'hl_share_1' }, closest: (s) => (s === '[data-rec-act]' ? shareBtn : null) };
    recHost.dispatch('click', { target: shareBtn });
    await flushAsyncWork();
    assert.equal(syncUrls.length, 1, 'toggle-share triggers immediate cloud sync');

    // Failure on remove-highlight sync shows warning toast
    failNextSync = true;
    const removeBtn = { dataset: { recAct: 'remove-highlight', highlightId: 'hl_share_1' }, closest: (s) => (s === '[data-rec-act]' ? removeBtn : null) };
    recHost.dispatch('click', { target: removeBtn });
    await flushAsyncWork();
    assert.equal(syncUrls.length, 2, 'remove-highlight bypasses 90s cooldown');
    assert.ok(env.toasts.some((t) => t.kind === 'warning' && t.m.includes('云端同步失败')));

    // #31: Background refreshLeaderboardBoards does not clobber DOM while user is focused on [data-rec-field]
    failNextSync = false;
    const inputEl = recHost.querySelector('.spa-rec-input');
    inputEl.dataset.recField = 'nickname';
    globalThis.document.activeElement = inputEl;
    const sentinel = 'KEEP_MY_TYPING_DOM';
    recHost.innerHTML = sentinel;
    await cleanup.__test.refreshLeaderboardBoards({ force: true });
    assert.equal(recHost.innerHTML, sentinel, 'must not re-render DOM while input is focused');
    globalThis.document.activeElement = null;
    cleanup();
    cleanup = null;

    // #07: Hot reload from 2 ready cartridges -> degraded 1 cartridge emits warning instead of silent success
    const healthyCatalog = [
      { id: 'mahjong', name: '麻将全集', status: 'ready', module: { validateState: () => true, mount() { return { unmount() {} }; } } },
      { id: '2048', name: '2048', status: 'ready', module: { validateState: () => true, mount() { return { unmount() {} }; } } },
    ];
    let cleanupDegradedAfterReload = null;
    const cleanupHealthy = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine,
      GAME_CATALOG: healthyCatalog,
      getGameEntry: (id) => healthyCatalog.find((g) => g.id === id) || null,
      folderName: 'st-catcart',
      localVersion: '0.11.0',
      autoCheckUpdate: false,
      storageBackend,
      fetchImpl: async (url) => {
        if (String(url) === '/api/extensions/discover') return { ok: true, async json() { return []; } };
        if (String(url) === '/api/extensions/update') return { ok: true, async text() { return 'ok'; } };
        return { ok: false, status: 404, async text() { return ''; } };
      },
      hotReload: async () => {
        cleanupDegradedAfterReload = mountShell({
          createScheduler,
          createStorageManager,
          createSoundEngine,
          GAME_CATALOG: degradedCatalog,
          degradedGames: [{ id: 'mahjong', name: '麻将全集' }],
          getGameEntry: (id) => degradedCatalog.find((g) => g.id === id) || null,
          folderName: 'st-catcart',
          localVersion: '0.11.0',
          autoCheckUpdate: false,
          storageBackend,
        });
        return true;
      },
    });
    env.toasts.length = 0;
    const hotRes = await cleanupHealthy.__test.performHotUpdate();
    assert.equal(hotRes, true);
    assert.ok(cleanupDegradedAfterReload.__test.getUpdateState().statusText.includes('降级'));
    assert.ok(env.toasts.some((t) => t.kind === 'warning' && t.m.includes('降级')));
    assert.deepEqual(env.hostToasts, []);
    assert.equal(env.toasts.some((t) => t.kind === 'success'), false, 'degraded hot reload must not toast success');
    cleanupHealthy();
    cleanupDegradedAfterReload();
  } finally {
    globalThis.fetch = origFetch;
    if (cleanup) cleanup();
    env.restore();
  }
});

test('v0.12.0.12 zero-shift in-header ST reply notice: 350ms guard, later->mini pill (no close dot), go->close, pref toggle & CSS', async () => {
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  assert.match(css, /\.spa-header\s*\{[^}]*position:\s*relative;/);
  assert.match(css, /\.spa-reply-bar\s*\{[^}]*position:\s*absolute;/);
  assert.match(css, /@keyframes\s+spa-reply-shake/);
  assert.match(css, /@keyframes\s+spa-reply-pulse/);
  assert.doesNotMatch(css, /\.spa-reply-bar\s*\{[^}]*border-top-color:\s*#fff/i);

  const { SOUND_PRESETS } = await import(new URL('../shell/sound.js', import.meta.url));
  assert.ok(Array.isArray(SOUND_PRESETS.st_reply) && SOUND_PRESETS.st_reply.length >= 2, 'st_reply chime preset exists');

  const env = createFakeShellDom();
  const listeners = new Map();
  const origST = globalThis.window.SillyTavern;
  const vibrated = [];
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origVibrate = globalThis.navigator?.vibrate;
  if (globalThis.navigator) {
    Object.defineProperty(globalThis.navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: (pattern) => { vibrated.push(pattern); return true; },
    });
  }
  const playedCues = [];
  globalThis.window.SillyTavern = {
    getContext: () => ({
      eventTypes: {
        CHAT_CHANGED: 'chat_changed',
        GENERATION_STARTED: 'generation_started',
        MESSAGE_RECEIVED: 'message_received',
      },
      eventSource: {
        on: (name, fn) => {
          if (!listeners.has(name)) listeners.set(name, []);
          listeners.get(name).push(fn);
        },
        off: (name, fn) => {
          const arr = listeners.get(name) || [];
          const i = arr.indexOf(fn);
          if (i >= 0) arr.splice(i, 1);
        },
      },
    }),
  };
  const emit = (name, ...args) => {
    for (const fn of [...(listeners.get(name) || [])]) fn(...args);
  };

  let cleanup;
  try {
    const backend = createMemoryStorage();
    const dummyCatalog = [
      { id: '2048', name: '2048', status: 'ready', module: { validateState: () => true, mount: () => ({ unmount() {} }) } },
    ];
    cleanup = mountShell({
      createScheduler,
      createStorageManager,
      createSoundEngine: () => ({
        play: (cue) => playedCues.push(cue),
        setMuted() {},
        getMuted: () => false,
        suspend() {},
        dispose() {},
      }),
      GAME_CATALOG: dummyCatalog,
      getGameEntry: (id) => dummyCatalog.find((g) => g.id === id) || null,
      folderName: 'st-catcart',
      localVersion: '0.12.0.17',
      autoCheckUpdate: false,
      storageBackend: backend,
    });
    const rootEl = globalThis.document.getElementById('spa-root');
    const replyBar = rootEl.querySelector('.spa-reply-bar');
    const replyMini = rootEl.querySelector('.spa-reply-mini');
    const closeBtn = rootEl.querySelector('[data-shell-act="close"]');
    const backdrop = rootEl.querySelector('.spa-backdrop');
    const drawerEl = rootEl.querySelector('.spa-drawer');
    const clickShellAct = (act) => {
      const btn = { dataset: { shellAct: act }, closest: (sel) => (sel === '[data-shell-act]' ? btn : null) };
      backdrop.dispatch('click', { target: btn });
    };
    const changeDrawerPref = (pref, checked) => {
      const input = {
        dataset: { pref },
        checked: Boolean(checked),
        closest: (sel) => (sel === 'input[data-pref]' ? input : null),
      };
      drawerEl.dispatch('change', { target: input });
    };

    // Closed arcade does NOT show reply bar or chime/vibrate
    emit('message_received');
    assert.equal(replyBar.hidden, true);
    assert.equal(replyMini.hidden, true);
    assert.deepEqual(playedCues, []);
    assert.deepEqual(vibrated, []);

    // Open arcade -> MESSAGE_RECEIVED shows in-header reply bar persistently with chime + vibrate + shake
    cleanup.__test.openArcade();
    clickShellAct('reply-later');
    clickShellAct('reply-go');
    assert.equal(backdrop.hidden, false);
    assert.equal(replyMini.hidden, true);
    emit('message_received', 0);
    emit('message_received', 0);
    assert.equal(vibrated.length, 1);
    assert.equal(playedCues.filter((cue) => cue === 'st_reply').length, 1);
    emit('message_received', 1);
    assert.equal(vibrated.length, 2);
    assert.equal(replyBar.hidden, false);
    assert.equal(replyMini.hidden, true);
    assert.equal(replyBar.classList.contains('is-alerting'), true, 'reply bar plays attention shake cue');
    assert.ok(playedCues.includes('st_reply'), 'reply notice plays st_reply chime');
    assert.deepEqual(vibrated[0], [55, 65, 85], 'reply notice triggers short double vibration');
    assert.doesNotMatch(closeBtn.innerHTML, /reply-dot|green/, 'close button must never carry a green dot');

    // Background extension GENERATION_STARTED must NOT flash-clear the reply bar
    emit('generation_started');
    assert.equal(replyBar.hidden, false, 'background GENERATION_STARTED must not dismiss reply bar');
    assert.equal(replyMini.hidden, true);

    // No auto-hide timer exists in shell/app.js
    const appSrc = fs.readFileSync(new URL('../shell/app.js', import.meta.url), 'utf8');
    assert.doesNotMatch(appSrc, /REPLY_AUTO_TUCK_MS|replyTuckTimer/, 'reply bar stays visible until manually dismissed');

    // Immediate accidental click within 350ms guard must be ignored
    clickShellAct('reply-later');
    assert.equal(replyBar.hidden, false, '350ms guard blocks immediate misclick on 稍后');

    // After 370ms, clicking 稍后 tucks into mini pill with zero close-button indicator
    await new Promise((r) => setTimeout(r, 370));
    clickShellAct('reply-later');
    assert.equal(replyBar.hidden, true);
    assert.equal(replyMini.hidden, false);
    assert.equal(backdrop.hidden, false);

    // Clicking mini pill closes arcade and clears reply notice
    clickShellAct('reply-go');
    assert.equal(backdrop.hidden, true);
    assert.equal(replyMini.hidden, true);

    // Disabling replyNoticeEnabled in settings drawer suppresses notifications
    cleanup.__test.openArcade();
    clickShellAct('data');
    assert.match(drawerEl.innerHTML, /data-pref="replyNoticeEnabled"\s+checked/);
    changeDrawerPref('replyNoticeEnabled', false);
    emit('message_received');
    assert.equal(replyBar.hidden, true);
    assert.equal(replyMini.hidden, true);
  } finally {
    if (cleanup) cleanup();
    if (globalThis.navigator) {
      if (origVibrate === undefined) {
        try { delete globalThis.navigator.vibrate; } catch (_) {}
      } else {
        Object.defineProperty(globalThis.navigator, 'vibrate', { configurable: true, writable: true, value: origVibrate });
      }
    }
    if (origNavDesc && !globalThis.navigator) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    globalThis.window.SillyTavern = origST;
    env.restore();
  }
});

test('v0.13.2.2 audit fixes: update modal pauses playtime, uses isolated class, resolves true latest SHA when 2+ versions behind, multi-slot crash backup', async () => {
  // 1) Multi-slot crash backup preserves catnest backup after another cartridge crashes
  const mem = createMemoryStorage();
  const mgr = createStorageManager({ backend: mem, debounceMs: 0 });
  mgr.setGameData('catnest', { gold: 999 }, { immediate: true });
  assert.equal(mgr.backupCrashSnapshot('catnest:unsupported_version'), true);
  mgr.setGameData('2048', { score: 128 }, { immediate: true });
  assert.equal(mgr.backupCrashSnapshot('game:2048:boom'), true);
  const backupObj = JSON.parse(mem.getItem('st_catcart_crash_backup_v1'));
  assert.ok(backupObj.bySlot.catnest, 'catnest backup slot must survive another game crash backup');
  assert.equal(backupObj.bySlot.catnest.root.games.catnest.gold, 999);
  assert.ok(backupObj.bySlot.game, 'latest game crash backup slot must also be saved');

  // 2) Update modal pauses playtime ticker, uses .spa-shell-update-open (not .spa-shell-modal-open),
  //    and fetches latest commit SHA when local is 2+ versions behind and CDN lags by 1 release.
  const env = createFakeShellDom();
  let cleanup = null;
  try {
    const fakeSha = '1122334455667788990011223344556677889900';
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u === '/api/extensions/discover') return { ok: true, async json() { return []; } };
      if (u === '/api/extensions/version') return { ok: true, async json() { return { isUpToDate: false }; } };
      if (u.includes('contents/manifest.json')) return { ok: false, status: 403, async text() { return ''; } };
      if (u.includes('/commits/beta')) return { ok: true, async json() { return { sha: fakeSha }; } };
      if (u.includes(`/${fakeSha}/manifest.json`)) {
        return {
          ok: true,
          async json() {
            return {
              version: '0.13.2.2',
              changelog: [
                { version: '0.13.2.2', notes: ['最新修复'] },
                { version: '0.13.2.1', notes: ['上一版'] },
              ],
            };
          },
        };
      }
      if (u.includes('manifest.json')) {
        // Branch CDN mirror lags behind at 0.13.2.1 (newer than local 0.13.2.0, but not latest!)
        return {
          ok: true,
          async json() {
            return {
              version: '0.13.2.1',
              changelog: [{ version: '0.13.2.1', notes: ['上一版'] }],
            };
          },
        };
      }
      return { ok: false, status: 404, async text() { return ''; } };
    };
    const dummyCatalog = [{
      id: 'blackjack',
      name: '21点',
      status: 'ready',
      module: {
        validateState: () => true,
        mount() { return { unmount() {} }; },
      },
    }];
    cleanup = mountShell({
      createScheduler, createStorageManager, createSoundEngine,
      GAME_CATALOG: dummyCatalog, getGameEntry: (id) => dummyCatalog.find((g) => g.id === id) || null,
      folderName: 'st-catcart', localVersion: '0.13.2.0', updateChannel: 'beta',
      autoCheckUpdate: false, fetchImpl, storageBackend: createMemoryStorage(),
    });
    cleanup.__test.openArcade();
    cleanup.__test.launchGame('blackjack');
    assert.equal(cleanup.__test.isPlaytimeTickerRunning(), true);
    const rootEl = document.getElementById('spa-root');
    const shellEl = rootEl?.querySelector?.('.spa-shell');
    assert.ok(shellEl, 'shell element must exist');
    shellEl.classList.add('spa-shell-modal-open');

    const res = await cleanup.__test.checkExtensionUpdate({ silent: false });
    assert.equal(res.latestRemoteVersion, '0.13.2.2', 'must resolve true latest version via commit SHA even when CDN is newer than local');
    assert.equal(cleanup.__test.isUpdateModalOpen(), true);
    assert.equal(cleanup.__test.isPlaytimeTickerRunning(), false, 'update modal must stop playtime ticker');
    assert.equal(shellEl?.classList?.contains?.('spa-shell-update-open'), true);

    cleanup.__test.closeUpdateModal();
    assert.equal(shellEl?.classList?.contains?.('spa-shell-update-open'), false);
    assert.equal(shellEl?.classList?.contains?.('spa-shell-modal-open'), true, 'closing update modal must not strip cartridge modal class');
    assert.equal(cleanup.__test.isPlaytimeTickerRunning(), true);
  } finally {
    cleanup?.();
    env.restore();
  }
});

test('Android SillyTavern guard: no cartridge stylesheet uses position:fixed (prevents 0px modal collapse under transformed body)', () => {
  const gamesDir = new URL('../games/', import.meta.url);
  const dirs = fs.readdirSync(gamesDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  for (const d of dirs) {
    const stylesDir = new URL(`${d.name}/styles/`, gamesDir);
    if (!fs.existsSync(stylesDir)) continue;
    for (const f of fs.readdirSync(stylesDir)) {
      if (!f.endsWith('.css')) continue;
      const css = fs.readFileSync(new URL(f, stylesDir), 'utf8');
      assert.doesNotMatch(
        css,
        /position\s*:\s*fixed\b/,
        `games/${d.name}/styles/${f} must anchor overlays to .spa-shell with position:absolute, never position:fixed`,
      );
    }
  }
});

test('SillyTavern / TauriTavern dark-host guard: style.css shields all .spa-root inputs, selects and textareas with !important tokens', () => {
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  assert.match(css, /#spa-root\.spa-root\s+\.spa-shell\s+select/, 'shell must shield selects at #spa-root.spa-root .spa-shell specificity');
  assert.match(css, /#spa-root\.spa-root\s+\.spa-shell\s+textarea/, 'shell must shield textareas at #spa-root.spa-root .spa-shell specificity');
  assert.match(css, /background:\s*var\(--spa-input-bg,\s*var\(--spa-surface\)\)\s*!important/, 'shell must lock input background with !important');
  assert.match(css, /background-color:\s*var\(--spa-input-bg,\s*var\(--spa-surface\)\)\s*!important/, 'shell must lock input background-color with !important');
  assert.match(css, /color:\s*var\(--spa-input-fg,\s*var\(--spa-text\)\)\s*!important/, 'shell must lock input text color with !important');
  assert.match(css, /-webkit-text-fill-color:\s*var\(--spa-input-fg,\s*var\(--spa-text\)\)\s*!important/, 'shell must lock webkit text fill color with !important');
  assert.match(css, /border-style:\s*var\(--spa-input-border-style,\s*solid\)\s*!important/, 'shell must lock input border-style against host border:none !important');
  assert.match(css, /border-width:\s*var\(--spa-input-border-width,\s*1\.5px\)\s*!important/, 'shell must lock input border-width against host border:none !important');
  assert.match(css, /color-scheme:\s*inherit\s*!important/, 'shell must force native controls to follow cartridge light/dark color-scheme');
  assert.match(css, /select\s+option[\s\S]*?background-color:\s*var\(--spa-surface\)\s*!important/, 'shell must theme select options cleanly');
});

test('Settings drawer extensible API: registerSettingSection and unregisterSettingSection mount and remove custom groups', () => {
  const env = createFakeShellDom();
  const storageBackend = createMemoryStorage();
  let cleanup;
  try {
    const dummyCatalog = [{
      id: 'blackjack', name: '二十一点', status: 'ready', subtitle: 'test',
      module: { defaultState: () => ({}), validateState: () => true, mount() { return { unmount() {} }; } },
    }];
    cleanup = mountShell({
      createScheduler, createStorageManager, createSoundEngine,
      GAME_CATALOG: dummyCatalog, getGameEntry: (id) => dummyCatalog.find((g) => g.id === id) || null,
      folderName: 'st-catcart', localVersion: '0.13.18.67', updateChannel: 'beta',
      autoCheckUpdate: false, storageBackend,
    });
    const rootEl = document.getElementById('spa-root');
    const backdropEl = rootEl.querySelector('.spa-backdrop');
    const drawerEl = rootEl.querySelector('.spa-drawer');
    cleanup.__test.openArcade();
    const drawerBtn = { dataset: { shellAct: 'data' }, closest: (sel) => (sel === '[data-shell-act]' ? drawerBtn : null) };
    backdropEl.dispatch('click', { target: drawerBtn });
    const changed = [];
    cleanup.registerSettingSection({
      id: 'future-demo',
      title: '扩展实验室',
      order: 25,
      items: [
        {
          type: 'toggle',
          pref: 'demoFlag',
          label: '测试新开关',
          desc: '验证后续新增设置能直接挂入分组',
          checked: false,
          onChange: (checked) => changed.push(checked),
        },
      ],
    });
    assert.match(drawerEl.innerHTML, /扩展实验室/);
    assert.match(drawerEl.innerHTML, /data-pref="demoFlag"/);
    assert.match(drawerEl.innerHTML, /spa-switch/);

    cleanup.unregisterSettingSection('future-demo');
    assert.doesNotMatch(drawerEl.innerHTML, /扩展实验室/);
    assert.doesNotMatch(drawerEl.innerHTML, /data-pref="demoFlag"/);
    assert.equal(changed.length, 0);
  } finally {
    cleanup?.();
    env.restore();
  }
});
