import test from 'node:test';
import assert from 'node:assert/strict';

import { TILE_KINDS, tileName, tilesFromCodes, sortTiles } from '../games/mahjong/tiles.js';
import { renderTileSvg, renderTileBackSvg } from '../games/mahjong/svg-tiles.js';
import {
  assertTileConservation,
  dispatchMahjongCommand,
  isValidMahjongState,
} from '../games/mahjong/engine.js';
import { createScheduler } from '../shell/scheduler.js';
import { loadGameCatalog } from '../shell/registry.js';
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
    pendingHandles: () => timers.size,
  };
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
        // Lightweight query support for rx-bar / rx-sec in-place updates
        if (!el._roles) el._roles = new Map();
        if (!el._roles.has(sel)) {
          el._roles.set(sel, makeEl('div'));
        }
        return el._roles.get(sel);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      listenerCount() {
        let n = 0;
        for (const s of listeners.values()) n += s.size;
        return n;
      },
      clickButton(dataset, { disabled = false } = {}) {
        const fakeBtn = { dataset, disabled, closest: (sel) => (sel === 'button[data-act]' ? fakeBtn : null) };
        for (const fn of [...(listeners.get('click') || [])]) {
          fn({ target: fakeBtn });
        }
      },
    };
    return el;
  }

  globalThis.document = {
    createElement: (tag) => makeEl(tag),
  };

  return {
    container: makeEl('div'),
    restore() {
      globalThis.document = origDocument;
    },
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
    seed: 101,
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

function makeCtx(container, scheduler, initialSave = null, prefs = {}) {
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
      },
      toast: () => {},
      getPrefs: () => prefs,
      onFatalError: (err) => fatalErrors.push(err),
    },
    getSaved: () => saved,
    sounds,
    fatalErrors,
  };
}

test('SVG tile renderer renders all 34 tiles and tile back cleanly', () => {
  for (let id = 0; id < TILE_KINDS; id += 1) {
    const svg = renderTileSvg(id, { size: 'hand' });
    assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>'), `tile ${id} valid svg`);
    assert.ok(!svg.includes('undefined') && !svg.includes('NaN'), `tile ${id} no NaN/undefined`);
    assert.ok(svg.includes(`aria-label="${tileName(id)}"`), `tile ${id} aria label`);
  }
  const back = renderTileBackSvg({ size: 'meld' });
  assert.ok(back.startsWith('<svg ') && back.endsWith('</svg>'));
  assert.ok(back.includes('aria-label="暗牌"'));
});

test('loadGameCatalog loads mahjong as ready and propagates hot-reload cache-bust suffix', async () => {
  const baseUrl = new URL('../index.js', import.meta.url).href;
  const cat = await loadGameCatalog(baseUrl, '?v=phase1b-test');
  const mj = cat.getGameEntry('mahjong');
  assert.ok(mj);
  assert.equal(mj.status, 'ready');
  assert.ok(mj.module && typeof mj.module.mount === 'function');
  assert.ok(mj.module.engineModuleUrl.includes('?v=phase1b-test'));
});

test('Mahjong UI enforces 2-tap anti-misclick discard, anchored portrait hand rows, tenpai hint, and concealed gang privacy', () => {
  const env = createFakeDomEnv();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  try {
    // Player 0 has 14 tiles (discarding 9B reaches tenpai waiting 2T & 5B).
    // Opponent 2 has a concealed gang of 白 (tile 33) which must NOT leak in DOM!
    const state = makeCustomValidState({
      dealer: 0,
      currentTurn: 0,
      melds: [[], [], [{ type: 'an_gang', tiles: tilesFromCodes('白 白 白 白'), from: 2 }], []],
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 2T 5B 5B 9B'),
        tilesFromCodes('1T 1T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B 东'),
        tilesFromCodes('4B 6B 7B 8B 东 东 南 南 西 西'), // 10 + 1 an_gang = 13
        tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 西 北 北 中 中 发'),
      ],
    });
    const { ctx, getSaved, sounds, fatalErrors } = makeCtx(env.container, scheduler, state, { leftHanded: true });
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];

    // Left-handed class applied
    assert.equal(root.classList.contains('spa-mj-left-handed'), true);
    // Portrait 14-tile anchored 2-row layout (7+7) with drawn tile placed last + gap
    assert.equal((root.innerHTML.match(/class="spa-mj-hand-row[^"]*"/g) || []).length, 2);
    assert.equal((root.innerHTML.match(/data-act="tile-tap"/g) || []).length, 14);
    assert.ok(root.innerHTML.includes('spa-mj-hand-drawn-gap'));
    // Opponent concealed gang renders 4 tile backs and NEVER leaks 白板
    assert.equal((root.innerHTML.match(/aria-label="暗牌"/g) || []).length, 4);
    assert.equal(root.innerHTML.includes('白板'), false, 'Opponent concealed gang must never leak tile name');

    // Find 9B index in sorted player hand
    const idx9B = state.hands[0].indexOf(tilesFromCodes('9B')[0]);
    assert.ok(idx9B >= 0);

    // 1st tap selects tile, does NOT discard yet, shows tenpai waits (二条 & 五筒)
    root.clickButton({ act: 'tile-tap', tileIdx: String(idx9B) });
    assert.equal(getSaved().discards.length, 0, 'First tap should not discard');
    assert.equal(getSaved().hands[0].length, 14, 'Hand still has 14 tiles after 1st tap');
    assert.ok(root.innerHTML.includes('打九筒听'));
    assert.ok(root.innerHTML.includes('spa-mj-hand-selected'));

    // 2nd tap on same tile actually discards 9B
    root.clickButton({ act: 'tile-tap', tileIdx: String(idx9B) });
    const afterDiscard = getSaved();
    assert.ok(afterDiscard);
    assert.equal(afterDiscard.discards.length, 1);
    assert.equal(afterDiscard.discards[0].tile, tilesFromCodes('9B')[0]);
    assert.ok(sounds.includes('tile'));
    assert.equal(fatalErrors.length, 0);

    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
    assert.equal(root.listenerCount(), 0);
  } finally {
    env.restore();
  }
});

test('Reaction window supports multi-combo Chi picker, has no timeout limit, and pauses cleanly', () => {
  const env = createFakeDomEnv();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  try {
    // Seat 3 discards 4W -> Seat 0 (next seat) holds 2W 3W 5W 6W (3 chi combos!)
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
    assert.equal(rxState.phase, 'awaiting_reaction');
    assert.equal(rxState.pendingReaction.optionsBySeat[0].chiCombos.length, 3);

    // Subtest A: multi-combo chi picker & no countdown timer DOM
    const harnessA = makeCtx(env.container, scheduler, rxState);
    const instA = mahjongGame.mount(harnessA.ctx);
    const rootA = env.container.children[0];
    assert.ok(rootA.innerHTML.includes('data-role="reaction-bar"'));
    assert.ok(rootA.innerHTML.includes('data-act="rx-chi"'));
    assert.equal(rootA.innerHTML.includes('data-role="rx-sec"'), false, 'Reaction bar must not show countdown timer');
    assert.equal(rootA.innerHTML.includes('data-role="rx-bar"'), false, 'Reaction bar must not show countdown progress bar');
    assert.equal(rootA.innerHTML.includes('data-role="chi-picker"'), false);

    // Click 吃 -> opens combo picker; back button returns to reaction bar without acting
    rootA.clickButton({ act: 'rx-chi' });
    assert.ok(rootA.innerHTML.includes('data-role="chi-picker"'));
    rootA.clickButton({ act: 'close-picker' });
    assert.equal(rootA.innerHTML.includes('data-role="chi-picker"'), false);
    assert.ok(rootA.innerHTML.includes('data-act="rx-chi"'));
    rootA.clickButton({ act: 'rx-chi' });
    assert.ok(rootA.innerHTML.includes('data-role="chi-picker"'));

    // Pick combo index 1 ([3W, 5W])
    rootA.clickButton({ act: 'rx-chi-combo', comboIdx: '1' });
    const afterChi = harnessA.getSaved();
    assert.equal(afterChi.phase, 'playing');
    assert.equal(afterChi.currentTurn, 0);
    assert.equal(afterChi.melds[0].length, 1);
    assert.equal(afterChi.melds[0][0].type, 'chi');
    assert.deepEqual(afterChi.melds[0][0].tiles, tilesFromCodes('3W 4W 5W'));
    instA.unmount();
    assert.equal(scheduler.pendingCount(), 0);

    // Subtest B: reaction window has NO auto-timeout even after 60s and resolves only when player acts
    const harnessB = makeCtx(env.container, scheduler, rxState);
    const instB = mahjongGame.mount(harnessB.ctx);
    const rootB = env.container.children[0];

    clock.advance(60000);
    assert.equal(harnessB.getSaved().phase, 'awaiting_reaction', 'Reaction window must stay open indefinitely');
    assert.equal(scheduler.pendingCount(), 0, 'No countdown scheduler should be registered for player reaction');

    scheduler.pause();
    instB.pause();
    clock.advance(10000);
    assert.equal(harnessB.getSaved().phase, 'awaiting_reaction');

    scheduler.resume();
    instB.resume();
    rootB.clickButton({ act: 'rx-pass' });

    const afterPass = harnessB.getSaved();
    assert.equal(afterPass.phase, 'playing', 'Player manually clicking Pass advances to seat 0 draw');
    assert.equal(afterPass.currentTurn, 0);
    assert.equal(afterPass.hands[0].length, 14);
    assertTileConservation(afterPass);

    instB.unmount();
    assert.equal(scheduler.pendingCount(), 0);
    assert.equal(clock.pendingHandles(), 0);
  } finally {
    env.restore();
  }
});

test('Full playable round through settlement card to START_NEXT_ROUND with clean unmount', () => {
  const env = createFakeDomEnv();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  try {
    const { ctx, getSaved, fatalErrors } = makeCtx(env.container, scheduler, null);
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];

    // Drive a complete round: player always takes Hu if offered, else passes reactions and discards index 0 via confirm button
    let guard = 0;
    while (guard < 400) {
      guard += 1;
      const cur = getSaved();
      if (cur && cur.phase === 'round_over') break;

      if (root.innerHTML.includes('data-act="self-hu"')) {
        root.clickButton({ act: 'self-hu' });
      } else if (root.innerHTML.includes('data-act="rx-hu"')) {
        root.clickButton({ act: 'rx-hu' });
      } else if (root.innerHTML.includes('data-act="rx-pass"')) {
        root.clickButton({ act: 'rx-pass' });
      } else if (root.innerHTML.includes('spa-mj-player-turn')) {
        root.clickButton({ act: 'tile-tap', tileIdx: '0' });
        root.clickButton({ act: 'tile-tap', tileIdx: '0' });
      } else {
        clock.advance(500);
      }
    }

    const finished = getSaved();
    assert.ok(finished, 'State persisted');
    assert.equal(finished.phase, 'round_over', 'Round completed without deadlock');
    assert.equal(isValidMahjongState(finished), true);
    assert.ok(root.innerHTML.includes('data-role="settlement"'), 'Settlement card rendered');
    assert.equal(scheduler.pendingCount(), 0, 'All timers cleared on round_over');

    // Click next round
    root.clickButton({ act: 'next-round' });
    const round2 = getSaved();
    assert.equal(round2.roundNo, 2);
    assert.equal(round2.phase, 'playing');
    assert.equal(round2.dealer, finished.lastSettlement.nextDealer);
    assert.equal(isValidMahjongState(round2), true);
    assert.equal(fatalErrors.length, 0);

    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
    assert.equal(clock.pendingHandles(), 0);
    assert.equal(root.listenerCount(), 0);
  } finally {
    env.restore();
  }
});

test('Turn action bar supports multi-gang picker, settings toggles, and 2-tap reset guard', () => {
  const env = createFakeDomEnv();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  try {
    // Player 0 has 1 pong of 9W + 4th 9W (BU_GANG) AND 4x 1W (AN_GANG) -> 2 gang choices!
    const multiGangState = makeCustomValidState({
      dealer: 0,
      currentTurn: 0,
      melds: [[{ type: 'pong', tiles: tilesFromCodes('9W 9W 9W'), from: 1 }], [], [], []],
      hands: [
        tilesFromCodes('1W 1W 1W 1W 2T 3T 4T 5B 6B 东 9W'),
        tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
        tilesFromCodes('1B 2B 3B 4B 5B 6B 7B 8B 9B 南 南 西 西'),
        tilesFromCodes('4B 6B 7B 8B 9B 西 北 北 北 中 中 发 发'),
      ],
    });
    const { ctx, getSaved, fatalErrors } = makeCtx(env.container, scheduler, multiGangState);
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];

    // Toggle speed (fast -> normal) & hint (true -> false)
    root.clickButton({ act: 'cycle-speed' });
    assert.equal(getSaved().settings.aiSpeed, 'normal');
    root.clickButton({ act: 'toggle-hint' });
    assert.equal(getSaved().settings.showTenpaiHint, false);

    // Click gang -> opens multi-gang picker
    assert.ok(root.innerHTML.includes('data-act="turn-gang"'));
    assert.equal(root.innerHTML.includes('data-role="gang-picker"'), false);
    root.clickButton({ act: 'turn-gang' });
    assert.ok(root.innerHTML.includes('data-role="gang-picker"'));

    // Pick index 0 (AN_GANG 1W) -> creates an_gang meld and draws replacement tile
    root.clickButton({ act: 'turn-gang-pick', gangIdx: '0' });
    const afterGang = getSaved();
    assert.equal(afterGang.melds[0].some((m) => m.type === 'an_gang'), true);
    assert.equal(afterGang.turnFlags.afterGang, true);
    assert.equal(isValidMahjongState(afterGang), true);

    // Stale reaction/self-hu clicks must be safely ignored (never trigger onFatalError)
    root.clickButton({ act: 'rx-hu' });
    root.clickButton({ act: 'rx-pass' });
    root.clickButton({ act: 'self-hu' });
    assert.equal(fatalErrors.length, 0);

    // While cross-tab storage conflict is locked, game actions are blocked without mutating state
    ctx.storage.isConflictLocked = () => true;
    const beforeConflictTap = getSaved();
    root.clickButton({ act: 'tile-tap', tileIdx: '0' });
    root.clickButton({ act: 'tile-tap', tileIdx: '0' });
    assert.equal(getSaved().discards.length, beforeConflictTap.discards.length);
    delete ctx.storage.isConflictLocked;

    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);

    // 2-tap reset-match guard on settlement card
    const winStart = makeCustomValidState({
      dealer: 0,
      currentTurn: 0,
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B 5B'),
        tilesFromCodes('1T 1T 2T 3T 4T 5T 6T 7T 8T 9T 1B 2B 3B'),
        tilesFromCodes('1B 2B 3B 4B 6B 7B 8B 9B 东 东 东 南 南'),
        tilesFromCodes('4B 6B 7B 8B 9B 西 西 西 北 北 北 中 中'),
      ],
    });
    const hReset = makeCtx(env.container, scheduler, winStart);
    const instR = mahjongGame.mount(hReset.ctx);
    const rootR = env.container.children[0];
    rootR.clickButton({ act: 'self-hu' });
    assert.equal(hReset.getSaved().phase, 'round_over');
    assert.notEqual(hReset.getSaved().scores[0], 100);

    // 1st click on reset-match only arms confirmation
    rootR.clickButton({ act: 'reset-match' });
    assert.equal(hReset.getSaved().phase, 'round_over');
    assert.ok(rootR.innerHTML.includes('再点确认重置'));

    // Pausing clears resetArmed so resuming never resets on a single stray tap
    scheduler.pause();
    instR.pause();
    assert.equal(rootR.innerHTML.includes('再点确认重置'), false);
    scheduler.resume();
    instR.resume();

    // Re-arm and confirm reset
    rootR.clickButton({ act: 'reset-match' });
    assert.ok(rootR.innerHTML.includes('再点确认重置'));
    rootR.clickButton({ act: 'reset-match' });
    assert.equal(hReset.getSaved().phase, 'playing');
    assert.equal(hReset.getSaved().roundNo, 1);
    assert.deepEqual(hReset.getSaved().scores, [100, 100, 100, 100]);
    assert.equal(hReset.fatalErrors.length, 0);

    instR.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('AI concealed gang (an_gang) never leaks tile name into DOM notice or melds (B1 regression)', () => {
  const env = createFakeDomEnv();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  try {
    // Seat 1 (AI) holds 4x 东 and will immediately choose AN_GANG
    const aiGangState = makeCustomValidState({
      dealer: 0,
      currentTurn: 1,
      hands: [
        tilesFromCodes('1W 2W 3W 4W 5W 6W 7W 8W 9W 2T 3T 4T 5B'),
        tilesFromCodes('6W 7W 2T 3T 4T 1B 3B 东 东 东 东 西 中 白'),
        tilesFromCodes('1T 1T 5T 6T 7T 8T 9T 2B 4B 6B 7B 8B 南'),
        tilesFromCodes('1W 2W 3W 4W 5W 5T 6T 7T 8T 9T 9B 北 发'),
      ],
    });
    const prefs = { leftHanded: false };
    const { ctx, getSaved, fatalErrors } = makeCtx(env.container, scheduler, aiGangState, prefs);
    const inst = mahjongGame.mount(ctx);
    const root = env.container.children[0];

    // Live leftHanded toggle via onPrefsChange
    assert.equal(root.classList.contains('spa-mj-left-handed'), false);
    prefs.leftHanded = true;
    inst.onPrefsChange(prefs);
    assert.equal(root.classList.contains('spa-mj-left-handed'), true);

    // Advance 200ms -> seat 1 executes AN_GANG on 东风
    clock.advance(200);
    const afterAiGang = getSaved();
    assert.ok(afterAiGang.melds[1].some((m) => m.type === 'an_gang'), 'AI seat 1 performed an_gang');
    assert.ok(root.innerHTML.includes('右家 暗杠'), 'Notice shows masked opponent an_gang');
    assert.equal(root.innerHTML.includes('东风'), false, 'Notice and DOM must NOT leak opponent an_gang tile name');
    assert.equal((root.innerHTML.match(/aria-label="暗牌"/g) || []).length, 4);
    assert.equal(fatalErrors.length, 0);

    inst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});
