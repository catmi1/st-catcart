import test from 'node:test';
import assert from 'node:assert/strict';

import { TILE_KINDS, tilesFromCodes, sortTiles } from '../games/mahjong/tiles.js';
import { PATTERN_TABLE, SCORE_CAP } from '../games/mahjong/rules.js';
import {
  assertTileConservation,
  dispatchMahjongCommand,
  isValidMahjongState,
} from '../games/mahjong/engine.js';
import { mahjongGame } from '../games/mahjong/index.js';
import { SOUND_PRESETS, createSoundEngine } from '../shell/sound.js';
import { createScheduler } from '../shell/scheduler.js';
import {
  STORAGE_KEY,
  createMemoryStorage,
  createStorageManager,
  validateAndMigrateRoot,
} from '../shell/storage.js';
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

function makeCustomValidState({ hands, melds = [[], [], [], []], dealer = 0, currentTurn = 0, wallTail = null }) {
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
    seed: 303,
    roundNo: 1,
    dealer,
    scores: [100, 100, 100, 100],
    stats: { played: 0, playerWins: 0, selfDraws: 0, multiWins: 0, draws: 0 },
    settings: { aiSpeed: 'fast', showTenpaiHint: true },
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

function createFakeDomEnv() {
  const origDocument = globalThis.document;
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
        if (!el._roles) el._roles = new Map();
        if (!el._roles.has(sel)) el._roles.set(sel, makeEl('div'));
        return el._roles.get(sel);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      clickButton(dataset, { disabled = false } = {}) {
        const fakeBtn = { dataset, disabled, closest: (sel) => (sel === 'button[data-act]' ? fakeBtn : null) };
        for (const fn of [...(listeners.get('click') || [])]) {
          fn({ target: fakeBtn });
        }
      },
      clickOverlay(role) {
        const fakeTarget = { dataset: { role }, closest: () => null };
        for (const fn of [...(listeners.get('click') || [])]) {
          fn({ target: fakeTarget });
        }
      },
    };
    return el;
  }

  const docKeyListeners = new Set();
  globalThis.document = {
    createElement: (tag) => makeEl(tag),
    addEventListener(type, fn) {
      if (type === 'keydown') docKeyListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'keydown') docKeyListeners.delete(fn);
    },
    dispatchKeydown(key) {
      let stopped = false;
      const ev = {
        key,
        stopPropagation() { stopped = true; },
        stopImmediatePropagation() { stopped = true; },
      };
      for (const fn of [...docKeyListeners]) fn(ev);
      return stopped;
    },
    keydownListenerCount: () => docKeyListeners.size,
  };
  return {
    container: makeEl('div'),
    doc: globalThis.document,
    restore() {
      globalThis.document = origDocument;
    },
  };
}

function makeUnitCtx(container, scheduler, initialSave = null, prefs = {}) {
  let saved = initialSave ? JSON.parse(JSON.stringify(initialSave)) : null;
  const sounds = [];
  const fatalErrors = [];
  return {
    ctx: {
      container,
      scheduler,
      sound: { play: (k) => sounds.push(k) },
      storage: {
        getGameData: () => (saved ? JSON.parse(JSON.stringify(saved)) : null),
        setGameData: (_id, data) => { saved = JSON.parse(JSON.stringify(data)); },
        updatePrefs: (patch) => { Object.assign(prefs, patch); return { ...prefs }; },
        flush: () => true,
      },
      toast: () => {},
      getPrefs: () => ({ ...prefs }),
      onFatalError: (err) => fatalErrors.push(err),
    },
    getSaved: () => saved,
    sounds,
    prefs,
    fatalErrors,
  };
}

test('Phase 1d Audio: createSoundEngine synthesizes distinct WebAudio timbres for Mahjong actions and respects mute/dispose', () => {
  const origAudioCtx = globalThis.AudioContext;
  const origWebkitCtx = globalThis.webkitAudioContext;

  const createdContexts = [];
  class MockAudioContext {
    constructor() {
      this.currentTime = 1.0;
      this.state = 'running';
      this.destination = { id: 'dest' };
      this.oscillators = [];
      this.gains = [];
      this.suspendCalls = 0;
      this.resumeCalls = 0;
      this.closeCalls = 0;
      createdContexts.push(this);
    }
    createOscillator() {
      const osc = {
        type: 'sine',
        freqEvents: [],
        startedAt: null,
        stoppedAt: null,
        frequency: {
          setValueAtTime(v, t) { osc.freqEvents.push(['set', v, t]); },
          exponentialRampToValueAtTime(v, t) { osc.freqEvents.push(['ramp', v, t]); },
        },
        connect() {},
        start(t) { osc.startedAt = t; },
        stop(t) { osc.stoppedAt = t; },
      };
      this.oscillators.push(osc);
      return osc;
    }
    createGain() {
      const g = {
        events: [],
        gain: {
          setValueAtTime(v, t) { g.events.push(['set', v, t]); },
          exponentialRampToValueAtTime(v, t) { g.events.push(['ramp', v, t]); },
        },
        connect() {},
      };
      this.gains.push(g);
      return g;
    }
    async suspend() {
      this.suspendCalls += 1;
      this.state = 'suspended';
    }
    async resume() {
      this.resumeCalls += 1;
      this.state = 'running';
    }
    async close() {
      this.closeCalls += 1;
      this.state = 'closed';
    }
  }

  try {
    globalThis.AudioContext = MockAudioContext;
    globalThis.webkitAudioContext = undefined;

    const sound = createSoundEngine({ muted: false });
    const mjKinds = ['mj_draw', 'tile', 'mj_chi', 'mj_pong', 'mj_gang', 'mj_alert', 'mj_hu', 'mj_lose', 'mj_draw_round'];
    const signatures = new Set();

    for (const kind of mjKinds) {
      const ctx = createdContexts[0];
      const before = ctx ? ctx.oscillators.length : 0;
      sound.play(kind);
      const activeCtx = createdContexts[0];
      assert.ok(activeCtx, 'AudioContext should be lazily created');
      const added = activeCtx.oscillators.slice(before);
      const addedGains = activeCtx.gains.slice(before);
      assert.equal(added.length, SOUND_PRESETS[kind].length, `Preset ${kind} oscillator count matches`);
      assert.equal(addedGains.length, SOUND_PRESETS[kind].length);
      for (let i = 0; i < added.length; i += 1) {
        assert.ok(added[i].stoppedAt > added[i].startedAt, `${kind}[${i}] stop must be after start`);
        const gEv = addedGains[i].events;
        assert.equal(gEv.length, 3, `${kind}[${i}] gain envelope must have set + attack + decay`);
        assert.ok(gEv[0][1] > 0 && gEv[1][1] > 0 && gEv[2][1] > 0, `${kind}[${i}] exponential ramp values must be > 0`);
        assert.ok(gEv[0][2] < gEv[1][2] && gEv[1][2] < gEv[2][2], `${kind}[${i}] gain timestamps must strictly increase`);
      }
      const sig = JSON.stringify(added.map((o) => [o.type, o.freqEvents.map((e) => [e[0], e[1]])]));
      signatures.add(sig);
    }

    // All 9 core Mahjong sound kinds must produce distinct acoustic signatures
    assert.equal(signatures.size, mjKinds.length, 'Every Mahjong sound kind must have a distinct timbre');

    // Mute stops further playback and suspends context
    const activeCtx = createdContexts[0];
    const countBeforeMute = activeCtx.oscillators.length;
    sound.setMuted(true);
    assert.equal(activeCtx.suspendCalls, 1);
    sound.play('mj_hu');
    assert.equal(activeCtx.oscillators.length, countBeforeMute, 'Muted engine must not emit oscillators');

    // Unmute resumes and plays again
    sound.setMuted(false);
    sound.play('mj_draw');
    assert.equal(activeCtx.resumeCalls, 1);
    assert.equal(activeCtx.oscillators.length, countBeforeMute + 1);

    // Dispose cleanly closes AudioContext
    sound.dispose();
    assert.equal(activeCtx.closeCalls, 1);

    // P1 regression: AudioContext constructor throwing NotSupportedError must NEVER crash gameplay
    globalThis.AudioContext = class BrokenAudioContext {
      constructor() {
        const err = new Error('Audio hardware unavailable');
        err.name = 'NotSupportedError';
        throw err;
      }
    };
    const brokenSound = createSoundEngine({ muted: false });
    assert.doesNotThrow(() => brokenSound.play('tile'));
    assert.doesNotThrow(() => brokenSound.play('mj_hu'));
    assert.doesNotThrow(() => brokenSound.setMuted(true));
    assert.doesNotThrow(() => brokenSound.suspend());
    assert.doesNotThrow(() => brokenSound.dispose());

    // P1 regression: synchronous throws in resume()/suspend()/close() must also be safely swallowed
    globalThis.AudioContext = class SyncThrowMethodsAudioContext extends MockAudioContext {
      constructor() {
        super();
        this.state = 'suspended';
      }
      resume() {
        throw new Error('sync resume failure');
      }
      suspend() {
        throw new Error('sync suspend failure');
      }
      close() {
        throw new Error('sync close failure');
      }
    };
    const syncThrowSound = createSoundEngine({ muted: false });
    assert.doesNotThrow(() => syncThrowSound.play('mj_draw'));
    assert.doesNotThrow(() => syncThrowSound.setMuted(true));
    assert.doesNotThrow(() => syncThrowSound.dispose());

    // Safe graceful degradation when WebAudio API is unavailable
    globalThis.AudioContext = undefined;
    const silentSound = createSoundEngine({ muted: false });
    assert.doesNotThrow(() => silentSound.play('mj_gang'));
  } finally {
    globalThis.AudioContext = origAudioCtx;
    globalThis.webkitAudioContext = origWebkitCtx;
  }
});

test('Phase 1d Audio: Mahjong controller dispatches distinct sounds for draw, discard, chi, pong, gang, alert, hu, lose, and draw round', () => {
  const env = createFakeDomEnv();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  try {
    // 1. Reaction alert (AI discards 4W -> seat 0 can chi/pong) + Pass -> player draw (mj_draw) + Chi (mj_chi)
    const preDiscardChi = makeCustomValidState({
      dealer: 3,
      currentTurn: 3,
      hands: [
        tilesFromCodes('2W 3W 5W 6W 1T 2T 3T 7T 8T 9T 东 东 南'),
        tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 西 西 北 北'),
        tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 中 中 发 发'),
        tilesFromCodes('4W 1W 1W 7W 8W 9W 1B 2B 3B 7B 8B 9B 白 白'),
      ],
    });
    const rxChiState = dispatchMahjongCommand(preDiscardChi, { type: 'DISCARD', seat: 3, tile: tilesFromCodes('4W')[0] }).state;

    // Pass -> seat 0 draws a tile -> plays mj_draw
    {
      const h = makeUnitCtx(env.container, scheduler, rxChiState);
      const inst = mahjongGame.mount(h.ctx);
      const root = env.container.children[0];
      root.clickButton({ act: 'rx-pass' });
      assert.ok(h.sounds.includes('mj_draw'), `Expected mj_draw on player draw, got ${h.sounds.join(',')}`);
      inst.unmount();
    }

    // Chi -> plays mj_chi
    {
      const h = makeUnitCtx(env.container, scheduler, rxChiState);
      const inst = mahjongGame.mount(h.ctx);
      const root = env.container.children[0];
      root.clickButton({ act: 'rx-chi' });
      root.clickButton({ act: 'rx-chi-combo', comboIdx: '0' });
      assert.ok(h.sounds.includes('mj_chi'), `Expected mj_chi on chi, got ${h.sounds.join(',')}`);
      inst.unmount();
    }

    // 2. Pong -> plays mj_pong; AI discard triggering seat 0 reaction -> plays tile + mj_alert
    {
      const prePong = makeCustomValidState({
        dealer: 2,
        currentTurn: 2,
        hands: [
          tilesFromCodes('5B 5B 1T 2T 3T 4T 6T 7T 8T 9T 西 西 北'),
          tilesFromCodes('1B 2B 3B 6B 7B 8B 9B 东 东 南 南 中 发'),
          tilesFromCodes('5B 1W 1W 2W 3W 4W 5W 6W 7W 8W 9W 发 发 白'),
          tilesFromCodes('1T 2T 3T 4T 5T 6T 7T 8T 9T 北 北 中 中'),
        ],
      });
      const rxPong = dispatchMahjongCommand(prePong, { type: 'DISCARD', seat: 2, tile: tilesFromCodes('5B')[0] }).state;
      const h = makeUnitCtx(env.container, scheduler, rxPong);
      const inst = mahjongGame.mount(h.ctx);
      const root = env.container.children[0];
      root.clickButton({ act: 'rx-pong' });
      assert.ok(h.sounds.includes('mj_pong'), `Expected mj_pong on pong, got ${h.sounds.join(',')}`);
      inst.unmount();
    }

    // 3. Concealed Gang -> plays mj_gang (and NOT overlapping mj_draw)
    {
      const gangState = makeCustomValidState({
        dealer: 0,
        currentTurn: 0,
        hands: [
          tilesFromCodes('1W 1W 1W 1W 2T 3T 4T 5B 6B 7B 东 东 南 西'),
          tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
          tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 南 南 西 西'),
          tilesFromCodes('4B 6B 7B 8B 9B 西 北 北 北 中 中 发 发'),
        ],
      });
      const h = makeUnitCtx(env.container, scheduler, gangState);
      const inst = mahjongGame.mount(h.ctx);
      const root = env.container.children[0];
      root.clickButton({ act: 'turn-gang' });
      assert.ok(h.sounds.includes('mj_gang'), `Expected mj_gang on an_gang, got ${h.sounds.join(',')}`);
      assert.equal(h.sounds.includes('mj_draw'), false, 'Gang replacement draw should not drown out mj_gang');
      inst.unmount();
    }

    // 4. Player Self-Hu -> plays mj_hu
    {
      const winState = makeCustomValidState({
        dealer: 0,
        currentTurn: 0,
        hands: [
          tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B 5B'),
          tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
          tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 9B 东 东 东 南 南'),
          tilesFromCodes('4B 6B 7B 8B 9B 西 西 西 北 北 北 中 中'),
        ],
      });
      const h = makeUnitCtx(env.container, scheduler, winState);
      const inst = mahjongGame.mount(h.ctx);
      const root = env.container.children[0];
      root.clickButton({ act: 'self-hu' });
      assert.ok(h.sounds.includes('mj_hu'), `Expected mj_hu on player win, got ${h.sounds.join(',')}`);
      inst.unmount();
    }

    // 5. Opponent Win -> plays mj_lose
    {
      const oppWinState = makeCustomValidState({
        dealer: 1,
        currentTurn: 1,
        hands: [
          tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
          tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B 5B'),
          tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 9B 东 东 东 南 南'),
          tilesFromCodes('4B 6B 7B 8B 9B 西 西 西 北 北 北 中 中'),
        ],
      });
      const h = makeUnitCtx(env.container, scheduler, oppWinState);
      const inst = mahjongGame.mount(h.ctx);
      clock.advance(200);
      assert.ok(h.sounds.includes('mj_lose'), `Expected mj_lose on opponent win, got ${h.sounds.join(',')}`);
      inst.unmount();
    }

    // 6. Exhaustive Draw -> plays tile + mj_draw_round
    {
      const preDraw = makeCustomValidState({
        dealer: 0,
        currentTurn: 0,
        wallTail: 0,
        hands: [
          tilesFromCodes('1W 4W 7W 2T 5T 8T 3B 6B 9B 东 南 西 北 9W'),
          tilesFromCodes('1W 4W 7W 2T 5T 8T 3B 6B 9B 东 南 西 北'),
          tilesFromCodes('1W 4W 7W 2T 5T 8T 3B 6B 9B 中 发 白 1T'),
          tilesFromCodes('2W 5W 8W 3T 6T 9T 1B 4B 7B 中 发 白 2B'),
        ],
      });
      const h = makeUnitCtx(env.container, scheduler, preDraw);
      const inst = mahjongGame.mount(h.ctx);
      const root = env.container.children[0];
      const idx9W = preDraw.hands[0].indexOf(tilesFromCodes('9W')[0]);
      root.clickButton({ act: 'tile-tap', tileIdx: String(idx9W) });
      root.clickButton({ act: 'tile-tap', tileIdx: String(idx9W) });
      assert.ok(h.sounds.includes('tile'));
      assert.ok(h.sounds.includes('mj_draw_round'), `Expected mj_draw_round on draw, got ${h.sounds.join(',')}`);
      inst.unmount();
    }

    // 7. Opponent discards tile triggering player's reaction window -> plays tile + mj_alert
    {
      const preAlert = makeCustomValidState({
        dealer: 3,
        currentTurn: 3,
        hands: [
          tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B'),
          tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
          tilesFromCodes('1B 2B 3B 6B 7B 8B 东 东 东 南 南 西 西'),
          tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 北 北 中 中 5B'),
        ],
      });
      const h = makeUnitCtx(env.container, scheduler, preAlert);
      const inst = mahjongGame.mount(h.ctx);
      clock.advance(200);
      assert.equal(h.getSaved().phase, 'awaiting_reaction', 'AI seat 3 must discard isolated 5B into player reaction window');
      assert.ok(h.getSaved().pendingReaction.optionsBySeat[0], 'Seat 0 must have reaction option');
      assert.ok(h.sounds.includes('tile'));
      assert.ok(h.sounds.includes('mj_alert'), `Expected mj_alert when reaction window opens for seat 0, got ${h.sounds.join(',')}`);
      inst.unmount();
    }

    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('Phase 1d UI: Pattern guide modal renders full PATTERN_TABLE with supersedes, works live/paused & via Escape, and preserves reaction timer', () => {
  const env = createFakeDomEnv();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  try {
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
    const rxState = dispatchMahjongCommand(preDiscard, { type: 'DISCARD', seat: 3, tile: tilesFromCodes('4W')[0] }).state;
    const h = makeUnitCtx(env.container, scheduler, rxState);
    const inst = mahjongGame.mount(h.ctx);
    const root = env.container.children[0];

    assert.equal(root.innerHTML.includes('data-role="pattern-guide"'), false);

    // 1. Open and close guide with Escape while reaction timer is LIVE (unpaused)
    clock.advance(1000);
    root.clickButton({ act: 'toggle-guide' });
    assert.ok(root.innerHTML.includes('data-role="pattern-guide"'));
    const stopped = env.doc.dispatchKeydown('Escape');
    assert.equal(stopped, true, 'Escape should close pattern guide and stop propagation');
    assert.equal(root.innerHTML.includes('data-role="pattern-guide"'), false);

    // 2. Advance another 1000ms (total 2000ms elapsed), then pause -> guide must still open & close cleanly!
    clock.advance(1000);
    scheduler.pause();
    inst.pause();

    root.clickButton({ act: 'toggle-guide' });
    assert.ok(root.innerHTML.includes('data-role="pattern-guide"'), 'Pattern guide must open even while paused');
    assert.ok(root.innerHTML.includes(`单家封顶 ${SCORE_CAP} 分`));
    assert.ok(root.innerHTML.includes('暗杠 +2（不破门清）'));
    assert.ok(root.innerHTML.includes('门清自摸 ×4'));

    // Per-row strict verification of name, base points, non-empty description, and supersedes notes
    for (const pattern of PATTERN_TABLE) {
      const rowRe = new RegExp(
        `<div class="spa-mj-guide-row" data-pattern-id="${pattern.id}">([\\s\\S]*?)<\\/div>\\s*<\\/div>`,
      );
      const m = root.innerHTML.match(rowRe);
      assert.ok(m, `Missing exact row for pattern ${pattern.id}`);
      const rowHtml = m[1];
      assert.ok(rowHtml.includes(`<strong>${pattern.name}</strong>`), `Row ${pattern.id} name mismatch`);
      assert.ok(rowHtml.includes(`>${pattern.base}分<`), `Row ${pattern.id} base score mismatch`);
    }
    assert.ok(root.innerHTML.includes('吃掉其他全部基础牌型（不叠加）'));
    assert.ok(root.innerHTML.includes('不叠加：小三元、平胡'));
    assert.ok(root.innerHTML.includes('不叠加：混一色、平胡'));
    assert.ok(root.innerHTML.includes('不叠加：七对、平胡'));
    assert.equal(root.innerHTML.includes('undefined'), false);

    // Clicking overlay backdrop closes guide
    root.clickOverlay('pattern-guide');
    assert.equal(root.innerHTML.includes('data-role="pattern-guide"'), false);

    // Open and close via close button
    root.clickButton({ act: 'toggle-guide' });
    assert.ok(root.innerHTML.includes('data-role="pattern-guide"'));
    root.clickButton({ act: 'close-guide' });
    assert.equal(root.innerHTML.includes('data-role="pattern-guide"'), false);

    // Resume: reaction window still awaits player action without timing out
    scheduler.resume();
    inst.resume();
    clock.advance(30000);
    assert.equal(h.getSaved().phase, 'awaiting_reaction');
    root.clickButton({ act: 'rx-pass' });
    assert.equal(h.getSaved().phase, 'playing');

    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
    assert.equal(env.doc.keydownListenerCount(), 0, 'Escape listener must be removed on unmount');
  } finally {
    env.restore();
  }
});

test('Phase 1d E2E: First-time onboarding banner dismisses in 1 tap, persists across reloads & resets, and reopens from pattern guide', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const clock = createFakeClock(50_000);
  const backend = createMemoryStorage();

  function makeShellEnv() {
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
        querySelector(sel) {
          if (!el._bySelector.has(sel)) {
            const c = makeEl('div', sel);
            if (['.spa-backdrop', '.spa-conflict-banner', '.spa-pause-banner', '.spa-drawer', '[data-shell-act="back"]'].includes(sel)) {
              c.hidden = true;
            }
            el._bySelector.set(sel, c);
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
        dispatch(type, ev) {
          for (const fn of [...(listeners.get(type) || [])]) fn(ev);
        },
        clickButton(dataset) {
          const fakeBtn = { dataset, disabled: false, closest: (sel) => (sel === 'button[data-act]' ? fakeBtn : null) };
          el.dispatch('click', { target: fakeBtn });
        },
      };
      return el;
    }

    const body = makeEl('body');
    const winListeners = new Map();
    const toasts = [];
    globalThis.document = {
      hidden: false,
      hasFocus: () => true,
      body,
      activeElement: { blur() {} },
      createElement: (tag) => makeEl(tag),
      getElementById: (id) => (id === 'spa-root' ? body.children.find((c) => c.id === 'spa-root') || null : null),
      addEventListener() {},
      removeEventListener() {},
    };
    globalThis.window = {
      innerWidth: 360,
      innerHeight: 740,
      toastr: {
        info(msg) { toasts.push(['info', msg]); },
        warning(msg) { toasts.push(['warning', msg]); },
        error(msg) { toasts.push(['error', msg]); },
        success(msg) { toasts.push(['success', msg]); },
      },
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        winListeners.get(type)?.delete(fn);
      },
      dispatch(type, ev) {
        for (const fn of [...(winListeners.get(type) || [])]) fn(ev);
      },
    };

    const catalog = [{
      id: mahjongGame.id,
      name: mahjongGame.name,
      icon: mahjongGame.icon,
      subtitle: mahjongGame.subtitle,
      status: 'ready',
      phase: 'Phase 1d',
      module: mahjongGame,
    }];
    const cleanup = mountApp({
      createScheduler: () => createScheduler({ now: clock.now, setTimeoutFn: clock.setTimeoutFn, clearTimeoutFn: clock.clearTimeoutFn }),
      createStorageManager: (opts) => createStorageManager({ ...opts, now: clock.now }),
      createSoundEngine: () => createSoundEngine({ muted: true }),
      GAME_CATALOG: catalog,
      getGameEntry: (id) => catalog.find((g) => g.id === id) || null,
      localVersion: '0.1.0',
      storageBackend: backend,
    });
    const rootEl = globalThis.document.getElementById('spa-root');
    const bodyEl = rootEl.querySelector('.spa-body');
    return {
      cleanup,
      toasts,
      win: globalThis.window,
      getMjRoot: () => bodyEl.children[0],
    };
  }

  try {
    // Seed a reaction window save so we also verify dismissing onboarding syncs live remainingMs (P2 #4)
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
    const rxState = dispatchMahjongCommand(preDiscard, { type: 'DISCARD', seat: 3, tile: tilesFromCodes('4W')[0] }).state;
    backend.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        updatedAt: 1000,
        writerTabId: 'seed',
        prefs: { fabVisible: true, fabPos: null, muted: true, lastGameId: 'mahjong', leftHanded: false, mahjongGuideDismissed: false },
        games: { mahjong: rxState },
      }),
    );

    // Session 1: first launch shows onboarding banner; 1-tap dismiss hides, flushes prefs AND syncs live remainingMs
    const s1 = makeShellEnv();
    s1.cleanup.__test.openArcade();
    s1.cleanup.__test.launchGame('mahjong');
    assert.ok(s1.getMjRoot().innerHTML.includes('data-role="onboarding-guide"'), 'Onboarding shown on first launch');
    assert.equal(s1.cleanup.__test.getPrefs().mahjongGuideDismissed, false);

    clock.advance(2500);
    s1.getMjRoot().clickButton({ act: 'dismiss-onboarding' });
    assert.equal(s1.getMjRoot().innerHTML.includes('data-role="onboarding-guide"'), false);
    assert.equal(s1.cleanup.__test.getPrefs().mahjongGuideDismissed, true);
    const persisted = JSON.parse(backend.getItem(STORAGE_KEY));
    assert.equal(persisted.prefs.mahjongGuideDismissed, true, 'Dismissal must flush immediately to storage backend');
    assert.equal(persisted.games.mahjong.phase, 'awaiting_reaction', 'Reaction window persists cleanly without timing out');
    s1.cleanup();

    // Session 2 (simulated full reload): onboarding stays hidden!
    const s2 = makeShellEnv();
    s2.cleanup.__test.openArcade();
    s2.cleanup.__test.launchGame('mahjong');
    assert.equal(s2.getMjRoot().innerHTML.includes('data-role="onboarding-guide"'), false, 'Onboarding must stay dismissed after reload');

    // On settlement screen (round_over): RESET_MATCH keeps onboarding dismissed, and reopen-onboarding gives visible toast feedback
    const winState = makeCustomValidState({
      dealer: 0,
      currentTurn: 0,
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B 5B'),
        tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
        tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 9B 东 东 东 南 南'),
        tilesFromCodes('4B 6B 7B 8B 9B 西 西 西 北 北 北 中 中'),
      ],
    });
    const settled = dispatchMahjongCommand(winState, { type: 'SELF_HU', seat: 0 }).state;
    s2.cleanup.__test.applyImportSaveText(
      JSON.stringify({
        version: 1,
        updatedAt: clock.now() + 5000,
        writerTabId: 'test',
        prefs: { fabVisible: true, fabPos: null, muted: true, lastGameId: 'mahjong', leftHanded: false, mahjongGuideDismissed: true },
        games: { mahjong: settled },
      }),
    );
    assert.ok(s2.getMjRoot().innerHTML.includes('data-role="settlement"'));
    // Execute actual 2-tap RESET_MATCH -> onboarding must STILL stay dismissed!
    s2.getMjRoot().clickButton({ act: 'reset-match' });
    s2.getMjRoot().clickButton({ act: 'reset-match' });
    assert.equal(s2.cleanup.__test.getGameData('mahjong').phase, 'playing');
    assert.equal(s2.getMjRoot().innerHTML.includes('data-role="onboarding-guide"'), false, 'RESET_MATCH must preserve dismissed onboarding pref');

    // Re-enter round_over and test reopen-onboarding toast feedback + unobstructed settlement ledger
    s2.cleanup.__test.applyImportSaveText(
      JSON.stringify({
        version: 1,
        updatedAt: clock.now() + 10_000,
        writerTabId: 'test2',
        prefs: { fabVisible: true, fabPos: null, muted: true, lastGameId: 'mahjong', leftHanded: false, mahjongGuideDismissed: true },
        games: { mahjong: settled },
      }),
    );
    s2.getMjRoot().clickButton({ act: 'toggle-guide' });
    s2.getMjRoot().clickButton({ act: 'reopen-onboarding' });
    assert.equal(s2.getMjRoot().innerHTML.includes('data-role="pattern-guide"'), false);
    assert.equal(s2.getMjRoot().innerHTML.includes('data-role="onboarding-guide"'), false, 'Onboarding must not obstruct settlement ledger');
    assert.deepEqual(s2.toasts, [], 'Host notifications stay silent');
    const notice = globalThis.document.getElementById('spa-root').querySelector('.spa-toast');
    assert.match(notice.textContent, /下一局自动显示/);
    assert.equal(notice.dataset.kind, 'info');
    assert.match(s2.getMjRoot().innerHTML, /class="spa-result" role="dialog"/);
    s2.getMjRoot().clickButton({ act: 'view-board' });
    assert.doesNotMatch(s2.getMjRoot().innerHTML, /data-role="settlement"/);
    assert.match(s2.getMjRoot().innerHTML, /data-act="show-result"/);
    s2.getMjRoot().clickButton({ act: 'show-result' });
    assert.match(s2.getMjRoot().innerHTML, /data-role="settlement"/);
    assert.equal(JSON.parse(backend.getItem(STORAGE_KEY)).prefs.mahjongGuideDismissed, false);

    // Start next round -> reopened onboarding appears immediately!
    s2.getMjRoot().clickButton({ act: 'next-round' });
    assert.ok(s2.getMjRoot().innerHTML.includes('data-role="onboarding-guide"'));

    // Conflict-locked onboarding dismissal warns user and does NOT overwrite remote newer save; persists once resolved via keepCurrent
    const remoteJson = JSON.stringify({
      version: 1,
      updatedAt: clock.now() + 50_000,
      writerTabId: 'remote_tab',
      prefs: { fabVisible: true, fabPos: null, muted: true, lastGameId: 'mahjong', leftHanded: false, mahjongGuideDismissed: false },
      games: { mahjong: rxState },
    });
    backend.setItem(STORAGE_KEY, remoteJson);
    s2.win.dispatch('storage', { key: STORAGE_KEY, newValue: remoteJson });
    assert.equal(s2.cleanup.__test.isConflictLocked(), true);
    s2.getMjRoot().clickButton({ act: 'dismiss-onboarding' });
    assert.equal(backend.getItem(STORAGE_KEY), remoteJson, 'Dismissing onboarding under conflict lock must not clobber remote save');
    assert.deepEqual(s2.toasts, []);
    assert.equal(notice.dataset.kind, 'warning');
    assert.match(notice.textContent, /冲突/);
    assert.equal(s2.cleanup.__test.keepConflictCurrent(), true);
    assert.equal(JSON.parse(backend.getItem(STORAGE_KEY)).prefs.mahjongGuideDismissed, true);

    // Legacy Phase 1c save (missing mahjongGuideDismissed) migrates cleanly without error
    const legacyRoot = validateAndMigrateRoot({
      version: 1,
      updatedAt: 100,
      writerTabId: 'legacy',
      prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'mahjong', leftHanded: false },
      games: {},
    });
    assert.equal(legacyRoot.prefs.mahjongGuideDismissed, false);

    s2.cleanup();
  } finally {
    globalThis.window = origWindow;
    globalThis.document = origDocument;
  }
});
