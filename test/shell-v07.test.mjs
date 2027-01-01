import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateAndMigrateRoot,
  sanitizeGameOrder,
  createStorageManager,
  createMemoryStorage,
} from '../shell/storage.js';
import {
  deriveTavernPalette,
  parseCssColor,
  contrastRatio,
  rgbLuminance,
  THEME_CYCLE,
  THEME_MODES,
  getThemeModeMeta,
  nextThemePreference,
  themeButtonLabel,
} from '../shell/theme.js';
import { ICON_NAMES, GAME_BADGE_IDS, iconSvg, renderGameBadgeSvg } from '../shell/icons.js';
import { SOUND_PRESETS } from '../shell/sound.js';
import { loadGameCatalog } from '../shell/registry.js';
import { createDrawer } from '../shell/drawer.js';
import {
  formatCartCode,
  sortCatalogByOrder,
  mergeVisibleGameOrder,
  renderLobbyMarkup,
  badgeStyleAttr,
  createLobbyController,
  computeDropIndex,
  LONG_PRESS_MS,
  DRAG_THRESHOLD_PX,
  EDGE_SCROLL_INTERVAL_MS,
} from '../shell/lobby.js';

function parseRgb(value) {
  const match = String(value).match(/^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/);
  assert.ok(match, `expected an opaque rgb colour, got ${value}`);
  return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]) };
}

function channelSpread(color) {
  return Math.max(color.r, color.g, color.b) - Math.min(color.r, color.g, color.b);
}

function assertReadableTavernPalette(host, { light } = {}) {
  const palette = deriveTavernPalette(host);
  assert.ok(palette, 'Tavern host input must derive a palette');
  const bg = parseRgb(palette.vars['--spa-bg']);
  const surface = parseRgb(palette.vars['--spa-surface']);
  const surface2 = parseRgb(palette.vars['--spa-surface-2']);
  const border = parseRgb(palette.vars['--spa-border']);
  const borderMuted = parseRgb(palette.vars['--spa-border-muted']);
  const muted = parseRgb(palette.vars['--spa-muted']);

  const bgToSurface = rgbLuminance(surface) - rgbLuminance(bg);
  const surfaceToSurface2 = rgbLuminance(surface2) - rgbLuminance(surface);
  if (light) {
    assert.ok(-bgToSurface >= 0.05, `light bg→surface ladder too flat (${bgToSurface})`);
    assert.ok(-surfaceToSurface2 >= 0.05, `light surface→surface2 ladder too flat (${surfaceToSurface2})`);
    assert.ok(rgbLuminance(bg) > rgbLuminance(surface), 'light shell must remain the lightest layer');
    assert.ok(rgbLuminance(surface) > rgbLuminance(surface2), 'light card must stay above its inset layer');
  } else {
    assert.ok(bgToSurface >= 0.055, `dark bg→surface ladder too flat (${bgToSurface})`);
    assert.ok(surfaceToSurface2 >= 0.055, `dark surface→surface2 ladder too flat (${surfaceToSurface2})`);
    assert.ok(rgbLuminance(bg) < rgbLuminance(surface), 'dark shell must remain the deepest layer');
    assert.ok(rgbLuminance(surface) < rgbLuminance(surface2), 'dark inset layer must sit above the card');
  }

  for (const layer of [bg, surface, surface2]) {
    assert.ok(
      contrastRatio(border, layer) >= 2.4,
      `--spa-border must clear 2.4:1 against every shell layer (${contrastRatio(border, layer).toFixed(2)})`,
    );
    assert.ok(
      contrastRatio(borderMuted, layer) >= 2.4,
      `--spa-border-muted must clear 2.4:1 against every shell layer (${contrastRatio(borderMuted, layer).toFixed(2)})`,
    );
  }
  assert.match(palette.vars['--spa-border'], /^rgb\(\d+, \d+, \d+\)$/);
  assert.match(palette.vars['--spa-border-muted'], /^rgb\(\d+, \d+, \d+\)$/);
  assert.notEqual(channelSpread(border), 0, 'Tavern borders must carry a real hue, never neutral grey');
  assert.ok(contrastRatio(muted, surface2) >= 4.5, 'muted text stays readable on the inset layer');
  return { palette, bg, surface, surface2, border, borderMuted, muted };
}

test('v0.7 theme: Tavern ladder and host-hue borders stay crisp instead of collapsing into grey', () => {
  const darkPurple = assertReadableTavernPalette({
    bodyBg: 'rgb(19, 19, 22)',
    smartBg: 'rgba(38, 30, 62, 0.9)',
    chatBg: 'rgba(44, 35, 72, 0.84)',
    botMesBg: 'rgba(52, 42, 84, 0.88)',
    bodyText: 'rgb(236, 232, 246)',
    quoteColor: 'rgb(155, 110, 255)',
    smartBorder: 'rgba(126, 96, 196, 0.55)',
  });
  assert.ok(darkPurple.bg.b - darkPurple.bg.r >= 15, 'purple host backdrop keeps its violet cast');
  assert.ok(darkPurple.border.b - darkPurple.border.r >= 20, 'dark violet border is a bright violet stroke');
  assert.ok(channelSpread(darkPurple.borderMuted) >= 20, 'muted border stays in the violet family');

  const lightPurple = assertReadableTavernPalette(
    {
      bodyBg: 'rgb(246, 242, 252)',
      smartBg: 'rgb(246, 242, 252)',
      bodyText: 'rgb(45, 38, 60)',
      quoteColor: 'rgb(124, 58, 237)',
      smartBorder: 'rgba(124, 58, 237, 0.30)',
    },
    { light: true },
  );
  assert.ok(lightPurple.border.b - lightPurple.border.r >= 20, 'light violet border is a deep violet stroke');

  const lightAmber = assertReadableTavernPalette(
    {
      bodyBg: 'rgb(246, 240, 228)',
      smartBg: 'rgb(246, 240, 228)',
      bodyText: 'rgb(58, 41, 26)',
      quoteColor: 'rgb(180, 83, 9)',
      smartBorder: 'rgba(120, 82, 48, 0.22)',
    },
    { light: true },
  );
  assert.ok(lightAmber.border.r > lightAmber.border.b, 'light amber border is a deepened warm brown, not grey');
});

test('v0.7 theme: pure neutral grey Tavern skin stays slate, never pink, and keeps its contrast', () => {
  const { palette, bg, surface, surface2, border, borderMuted } = assertReadableTavernPalette({
    bodyBg: 'rgb(28, 28, 28)',
    smartBorder: 'rgba(160, 160, 160, 0.4)',
  });
  assert.equal(palette.mode, 'dark', 'neutral grey host resolves to the dark cartridge shell');
  for (const [label, color] of [
    ['surface', surface],
    ['surface2', surface2],
    ['border', border],
    ['borderMuted', borderMuted],
  ]) {
    assert.ok(
      color.r <= color.b + 2,
      `${label} must not lean pink/red (r=${color.r}, b=${color.b})`,
    );
  }
  assert.ok(border.b - border.r >= 8, `neutral border keeps a restrained slate hue (${palette.vars['--spa-border']})`);
  assert.ok(channelSpread(border) >= 8, 'neutral slate never collapses to a flat grey rim');
  const text = parseRgb(palette.vars['--spa-text']);
  for (const layer of [bg, surface, surface2]) {
    assert.ok(contrastRatio(text, layer) >= 4.5, 'neutral shell text clears 4.5:1 on every layer');
  }
});

test('v0.7 theme: mid-tone dark hosts keep 4.5:1 text on all three surfaces, not just the shell', () => {
  const cases = [
    { bodyBg: 'rgb(60, 48, 88)', smartBg: 'rgba(72, 58, 105, 0.9)' },
    {
      bodyBg: 'rgba(89, 78, 86, 0.57)',
      smartBg: 'rgba(79, 76, 81, 0.72)',
      smartBorder: 'rgba(100, 102, 243, 0.32)',
      quoteColor: 'rgb(61, 86, 149)',
    },
  ];
  for (const host of cases) {
    const { palette, bg, surface, surface2 } = assertReadableTavernPalette(host);
    assert.equal(palette.mode, 'dark');
    const text = parseRgb(palette.vars['--spa-text']);
    for (const layer of [bg, surface, surface2]) {
      assert.ok(
        contrastRatio(text, layer) >= 4.5,
        `--spa-text must clear 4.5:1 on every dark layer (${contrastRatio(text, layer).toFixed(2)})`,
      );
    }
  }
});

test('v0.7 theme stress: 1000 random dark/light Tavern skins keep ladder, 4.5 text and 2.4 borders', () => {
  let seed = 0x5eed1234;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const channel = () => Math.floor(next() * 256);
  const alpha = () => Number((0.05 + next() * 0.95).toFixed(2));
  const colour = () => `rgb(${channel()}, ${channel()}, ${channel()})`;
  const rgba = () => `rgba(${channel()}, ${channel()}, ${channel()}, ${alpha()})`;

  for (let i = 0; i < 1000; i += 1) {
    const dark = i % 2 === 0;
    const base = dark ? Math.floor(next() * 100) : Math.floor(165 + next() * 91);
    const around = (span) => Math.max(0, Math.min(255, base + Math.floor((next() - 0.5) * span)));
    const host = {
      bodyBg: `rgba(${around(28)}, ${around(28)}, ${around(28)}, ${alpha()})`,
      smartBg: `rgba(${around(36)}, ${around(36)}, ${around(36)}, ${alpha()})`,
      smartBorder: rgba(),
      quoteColor: next() < 0.6 ? colour() : undefined,
    };
    const palette = deriveTavernPalette(host);
    assert.ok(palette, `skin #${i} derives a palette`);
    const bg = parseRgb(palette.vars['--spa-bg']);
    const surface = parseRgb(palette.vars['--spa-surface']);
    const surface2 = parseRgb(palette.vars['--spa-surface-2']);
    const border = parseRgb(palette.vars['--spa-border']);
    const borderMuted = parseRgb(palette.vars['--spa-border-muted']);
    const text = parseRgb(palette.vars['--spa-text']);
    const light = palette.mode === 'light';
    const bgToSurface = rgbLuminance(surface) - rgbLuminance(bg);
    const surfaceToSurface2 = rgbLuminance(surface2) - rgbLuminance(surface);
    if (light) {
      assert.ok(-bgToSurface >= 0.05, `skin #${i} light bg→surface ladder too flat (${bgToSurface})`);
      assert.ok(-surfaceToSurface2 >= 0.05, `skin #${i} light surface→surface2 ladder too flat (${surfaceToSurface2})`);
    } else {
      assert.ok(bgToSurface >= 0.055, `skin #${i} dark bg→surface ladder too flat (${bgToSurface})`);
      assert.ok(surfaceToSurface2 >= 0.055, `skin #${i} dark surface→surface2 ladder too flat (${surfaceToSurface2})`);
    }
    for (const layer of [bg, surface, surface2]) {
      assert.ok(contrastRatio(text, layer) >= 4.5, `skin #${i} text contrast ${contrastRatio(text, layer).toFixed(2)}`);
      assert.ok(contrastRatio(border, layer) >= 2.4, `skin #${i} border contrast ${contrastRatio(border, layer).toFixed(2)}`);
      assert.ok(contrastRatio(borderMuted, layer) >= 2.4, `skin #${i} muted border contrast ${contrastRatio(borderMuted, layer).toFixed(2)}`);
    }
  }
});

test('v0.7 theme metadata + Tavern/system icons complete the four-state cycle', () => {
  assert.deepEqual(THEME_CYCLE, ['tavern', 'auto', 'dark', 'light']);
  const expectedIcons = { tavern: 'tavern', auto: 'system', dark: 'moon', light: 'sun' };
  let pref = 'tavern';
  for (const expected of THEME_CYCLE) {
    assert.equal(pref, expected);
    const meta = getThemeModeMeta(pref);
    assert.equal(meta.icon, expectedIcons[pref]);
    assert.ok(meta.toast.startsWith('外观已切换：'));
    assert.equal(themeButtonLabel(pref), `外观模式：${meta.label}（点击切换）`);
    pref = nextThemePreference(pref);
  }
  assert.deepEqual(
    THEME_MODES.map((mode) => mode.pref),
    ['tavern', 'auto', 'dark', 'light'],
    'Four explicit top-bar states are exported in cycle order',
  );
  assert.equal(nextThemePreference('light'), 'tavern', 'light wraps back to tavern');
  assert.equal(nextThemePreference('unknown'), 'tavern', 'unknown legacy values restart at tavern');

  for (const name of ['tavern', 'system']) {
    assert.ok(ICON_NAMES.includes(name), `${name} must be a zero-dependency shell icon`);
    const svg = iconSvg(name, { size: 18 });
    assert.match(svg, /^<svg /);
    assert.match(svg, /viewBox="0 0 24 24"/);
    assert.equal(/\p{Extended_Pictographic}/u.test(svg), false, `${name} must not use emoji`);
  }
  assert.match(iconSvg('tavern', { size: 24 }), /M6\.1 3\.8h11\.8/, 'tavern icon is a goblet/goblet body');
  assert.match(iconSvg('tavern', { size: 24 }), /M12 15\.8v4\.4/, 'tavern icon has a stem and foot');
  assert.match(iconSvg('system', { size: 24 }), /<circle cx="12" cy="12" r="8\.4"\/>/);
  assert.match(iconSvg('system', { size: 24 }), /fill="currentColor"/, 'system icon is a half-filled contrast circle');
  assert.ok(ICON_NAMES.includes('sun') && ICON_NAMES.includes('moon'), 'legacy sun/moon icons stay intact');
});

test('v0.7 CAT-XX codes follow position, support two digits, and sort new games last', () => {
  assert.equal(formatCartCode(0), 'CAT-01');
  assert.equal(formatCartCode(8), 'CAT-09');
  assert.equal(formatCartCode(9), 'CAT-10');
  assert.equal(formatCartCode(10), 'CAT-11');

  const catalog = [
    { id: 'a', name: 'A', subtitle: 'first', status: 'ready', module: {} },
    { id: 'b', name: 'B', subtitle: 'second', status: 'ready', module: {} },
    { id: 'c', name: 'C', subtitle: 'third', status: 'ready', module: {} },
    { id: 'd', name: 'D', subtitle: 'new game', status: 'ready', module: {} },
  ];
  assert.deepEqual(
    sortCatalogByOrder(catalog, ['c', 'a', 'unknown', 'c', 42, '']).map((game) => game.id),
    ['c', 'a', 'b', 'd'],
    'known user order wins; unknown ids ignored; unseen games append in catalog order',
  );

  const tenGames = Array.from({ length: 10 }, (_, index) => ({
    id: `g${index}`,
    name: `Game ${index}`,
    subtitle: 'test',
    status: 'ready',
    module: {},
  }));
  const html = renderLobbyMarkup({
    readyGames: tenGames,
    gameOrder: tenGames.map((game) => game.id),
    hasSave: () => false,
    renderBadge: () => '<svg class="spa-game-badge-svg"></svg>',
    icon: (name) => iconSvg(name, { size: 12 }),
  });
  assert.match(html, /class="spa-cart-code">CAT-10<\/span>/, 'tenth cartridge uses CAT-10');
  assert.equal(html.includes('CAT-010'), false, 'codes never grow a third digit');
  assert.equal((html.match(/class="spa-cart-code">CAT-\d{2}<\/span>/g) || []).length, 10);
});

test('v0.7 storage: gameOrder migrates, cleans non-strings, dedupes, and stays backward compatible', () => {
  assert.deepEqual(sanitizeGameOrder(['b', 7, 'a', 'b', '', null, ' a ', 'c']), ['b', 'a', 'c']);

  const oldSave = {
    version: 1,
    updatedAt: 10,
    writerTabId: 'old',
    prefs: { theme: 'dark', muted: true },
    games: {},
  };
  const migratedOld = validateAndMigrateRoot(oldSave);
  assert.deepEqual(migratedOld.prefs.gameOrder, [], 'old saves without gameOrder get an empty array');

  const ordered = validateAndMigrateRoot({
    ...oldSave,
    prefs: { ...oldSave.prefs, gameOrder: ['freecell', 12, 'mahjong', 'freecell', '', '2048'] },
  });
  assert.deepEqual(ordered.prefs.gameOrder, ['freecell', 'mahjong', '2048']);

  const storage = createStorageManager({ backend: createMemoryStorage(), debounceMs: 0 });
  storage.updatePrefs({ gameOrder: ['minesweeper', 'minesweeper', 5, 'freecell'] });
  assert.deepEqual(storage.getPrefs().gameOrder, ['minesweeper', 'freecell']);

  // FAB position keeps its legacy {x,y} shape, but a valid dock side survives.
  const legacyFab = validateAndMigrateRoot({
    ...oldSave,
    prefs: { ...oldSave.prefs, fabPos: { x: 12, y: 34 } },
  });
  assert.deepEqual(legacyFab.prefs.fabPos, { x: 12, y: 34 });
  const dockedFab = validateAndMigrateRoot({
    ...oldSave,
    prefs: { ...oldSave.prefs, fabPos: { x: 312, y: 34, side: 'right' } },
  });
  assert.deepEqual(dockedFab.prefs.fabPos, { x: 312, y: 34, side: 'right' });
  const invalidSide = validateAndMigrateRoot({
    ...oldSave,
    prefs: { ...oldSave.prefs, fabPos: { x: 312, y: 34, side: 'middle' } },
  });
  assert.deepEqual(invalidSide.prefs.fabPos, { x: 312, y: 34 }, 'unknown sides are dropped');
});

test('v0.7 badge colours are declarative CSS variables while legacy badge palettes stay intact', () => {
  const entry = {
    id: 'new-game',
    name: 'New Game',
    subtitle: 'test',
    status: 'ready',
    module: {},
    badgeBg: '#123456',
    badgeBorder: '#654321',
  };
  assert.equal(
    badgeStyleAttr(entry),
    ' style="--spa-badge-bg: #123456; --spa-badge-border: #654321;"',
    'catalog badge colours become scoped custom properties',
  );
  const html = renderLobbyMarkup({
    readyGames: [entry],
    renderBadge: () => '<svg class="spa-game-badge-svg"></svg>',
    icon: (name) => iconSvg(name, { size: 12 }),
  });
  assert.match(
    html,
    /class="spa-game-icon" aria-hidden="true" style="--spa-badge-bg: #123456; --spa-badge-border: #654321;"/,
    'inline variables land on .spa-game-icon',
  );

  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  assert.match(css, /\.spa-game-icon\s*\{[^}]*background:\s*var\(--spa-badge-bg, var\(--spa-surface-2\)\)/);
  assert.match(css, /\.spa-game-icon\s*\{[^}]*border:\s*2px solid var\(--spa-badge-border, var\(--spa-border\)\)/);
  assert.match(
    css,
    /\.spa-game-card\[data-game-badge="mahjong"\] \.spa-game-icon\s*\{[^}]*background:\s*#2c5141;/,
    'existing mahjong palette remains as the fallback',
  );
});

function makeFakeCard(id, top, height = 50) {
  const classes = new Set();
  let cardTop = top;
  const card = {
    dataset: { launchGame: id },
    disabled: false,
    setTop(nextTop) { cardTop = nextTop; },
    classList: {
      add(...names) { names.forEach((name) => classes.add(name)); },
      remove(...names) { names.forEach((name) => classes.delete(name)); },
      contains(name) { return classes.has(name); },
    },
    getBoundingClientRect: () => ({ left: 0, top: cardTop, width: 300, height }),
    closest(selector) {
      return selector === '.spa-game-card[data-launch-game]' ? card : null;
    },
    setPointerCapture() {},
    releasePointerCapture() {},
  };
  return card;
}

function makeGridCard(id, top, left, height = 50, width = 150) {
  const card = makeFakeCard(id, top, height);
  card.getBoundingClientRect = () => ({ left, top, width, height });
  return card;
}

function makeFakeBody(cards, { scrollTop = 0, clientHeight = 0, scrollHeight = 0, viewportTop = 0 } = {}) {
  const listeners = new Map();
  const classes = new Set();
  const body = {
    _html: '',
    scrollTop,
    clientHeight,
    scrollHeight,
    getBoundingClientRect: () => ({ left: 0, top: viewportTop, width: 300, height: clientHeight }),
    classList: {
      add(...names) { names.forEach((name) => classes.add(name)); },
      remove(...names) { names.forEach((name) => classes.delete(name)); },
      contains(name) { return classes.has(name); },
    },
    set innerHTML(value) { body._html = String(value); },
    get innerHTML() { return body._html; },
    querySelectorAll(selector) {
      return selector === '.spa-game-card[data-launch-game]' ? cards : [];
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
    dispatch(type, ev = {}) {
      let prevented = false;
      let propagationStopped = false;
      const event = {
        ...ev,
        preventDefault() { prevented = true; },
        stopPropagation() { propagationStopped = true; },
        stopImmediatePropagation() { propagationStopped = true; },
      };
      for (const fn of [...(listeners.get(type) || [])]) fn(event);
      return { prevented, propagationStopped };
    },
    listenerCount(type) { return (listeners.get(type) || []).length; },
  };
  return body;
}

function makeFakeWindow() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
    dispatch(type, ev = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn(ev);
    },
    listenerCount(type) { return (listeners.get(type) || []).length; },
  };
}

function makeFakeDoc() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
    dispatch(type, ev = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn(ev);
    },
    listenerCount(type) { return (listeners.get(type) || []).length; },
  };
}

function makeFakeTimers() {
  let current = 1000;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => current,
    setTimeoutFn(fn, delay) {
      const id = nextId++;
      timers.set(id, { id, fn, at: current + Math.max(0, delay) });
      return id;
    },
    clearTimeoutFn(id) { timers.delete(id); },
    tick(ms) {
      current += ms;
      while (true) {
        let next = null;
        for (const timer of timers.values()) {
          if (timer.at <= current && (!next || timer.at < next.at)) next = timer;
        }
        if (!next) break;
        timers.delete(next.id);
        next.fn();
      }
    },
  };
}

test('v0.7 long-press drag reorders cartridges, persists gameOrder, and suppresses launch click', () => {
  const cards = [
    makeFakeCard('alpha', 0),
    makeFakeCard('bravo', 60),
    makeFakeCard('charlie', 120),
    makeFakeCard('delta', 180),
  ];
  const body = makeFakeBody(cards);
  const clock = makeFakeTimers();
  const backend = createMemoryStorage();
  const storage = createStorageManager({ backend, debounceMs: 0, now: clock.now });
  const catalog = cards.map((card, index) => ({
    id: card.dataset.launchGame,
    name: `Game ${index}`,
    subtitle: 'drag',
    status: 'ready',
    module: {},
  }));
  const toasts = [];
  const controller = createLobbyController({
    bodyEl: body,
    catalog,
    storage,
    renderBadgeSvg: () => '<svg class="spa-game-badge-svg"></svg>',
    iconSvg: (name) => iconSvg(name, { size: 12 }),
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    showToast: (msg) => toasts.push(msg),
  });

  try {
    controller.render();
    assert.match(body.innerHTML, /CAT-01[\s\S]*CAT-02[\s\S]*CAT-03[\s\S]*CAT-04/, 'initial position codes render');

    // A short tap must never enter drag mode and must leave storage untouched.
    body.dispatch('pointerdown', { pointerId: 11, pointerType: 'touch', button: 0, target: cards[1], clientX: 100, clientY: 70 });
    body.dispatch('pointerup', { pointerId: 11, target: cards[1], clientX: 100, clientY: 70 });
    clock.tick(500);
    assert.equal(storage.getPrefs().gameOrder.length, 0, 'short tap does not mutate gameOrder');
    assert.equal(controller.isDragging(), false);

    // A vertical swipe before 320ms cancels the pending long press.
    body.dispatch('pointerdown', { pointerId: 12, pointerType: 'touch', button: 0, target: cards[0], clientX: 100, clientY: 20 });
    clock.tick(100);
    body.dispatch('pointermove', { pointerId: 12, clientX: 100, clientY: 20 + DRAG_THRESHOLD_PX + 4 });
    clock.tick(500);
    assert.equal(controller.isDragging(), false, 'quick vertical scroll cancels long-press');
    assert.equal(controller.shouldSuppressLaunch(), true, 'a cancelled swipe still eats the trailing click');

    // Hold 320ms, slide down one slot, release.
    body.dispatch('pointerdown', { pointerId: 13, pointerType: 'touch', button: 0, target: cards[0], clientX: 100, clientY: 20 });
    clock.tick(LONG_PRESS_MS);
    assert.equal(controller.isDragging(), true);
    assert.equal(cards[0].classList.contains('is-dragging'), true, 'held cartridge lifts visually');
    assert.equal(cards[0].classList.contains('spa-drop-after'), false);
    body.dispatch('pointermove', { pointerId: 13, clientX: 100, clientY: 100 });
    assert.equal(cards[2].classList.contains('spa-drop-before'), true, 'insertion target gets a clear highlight');
    assert.deepEqual(controller.getDragState().ids, ['alpha', 'bravo', 'charlie', 'delta']);

    body.dispatch('pointerup', { pointerId: 13, clientX: 100, clientY: 100 });
    assert.deepEqual(storage.getPrefs().gameOrder, ['bravo', 'alpha', 'charlie', 'delta'], 'drop persists the new order');
    assert.equal(controller.isDragging(), false);
    assert.equal(body.classList.contains('spa-lobby-dragging'), false);
    assert.match(body.innerHTML, /data-launch-game="bravo" data-game-badge="bravo">[\s\S]*?CAT-01/, 'redraw puts bravo first with CAT-01');
    assert.match(body.innerHTML, /data-launch-game="alpha" data-game-badge="alpha">[\s\S]*?CAT-02/, 'dragged cartridge moves to CAT-02');
    assert.equal(toasts.includes('卡带顺序已保存'), true);
    assert.equal(controller.shouldSuppressLaunch(), true);

    const click = body.dispatch('click', { target: cards[0] });
    assert.equal(click.prevented, true, 'synthetic click after drag is prevented');
    assert.equal(click.propagationStopped, true, 'synthetic click never reaches the launch handler');

    clock.tick(800);
    assert.equal(controller.shouldSuppressLaunch(), false);
    const laterClick = body.dispatch('click', { target: cards[1] });
    assert.equal(laterClick.prevented, false, 'normal taps work again after the guard window');
  } finally {
    controller.destroy();
    assert.equal(body.listenerCount('pointerdown'), 0);
    assert.equal(body.listenerCount('click'), 0);
  }
});

test('v0.7 long-press ignores a non-primary mouse press and clears its timer on cleanup', () => {
  const cards = [makeFakeCard('a', 0), makeFakeCard('b', 60)];
  const body = makeFakeBody(cards);
  const clock = makeFakeTimers();
  const storage = createStorageManager({ backend: createMemoryStorage(), debounceMs: 0 });
  const controller = createLobbyController({
    bodyEl: body,
    catalog: [
      { id: 'a', name: 'A', subtitle: '', status: 'ready', module: {} },
      { id: 'b', name: 'B', subtitle: '', status: 'ready', module: {} },
    ],
    storage,
    renderBadgeSvg: () => '',
    iconSvg: () => '',
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  body.dispatch('pointerdown', { pointerId: 21, pointerType: 'mouse', button: 2, target: cards[0], clientX: 100, clientY: 20 });
  clock.tick(400);
  assert.equal(controller.isDragging(), false, 'right-click never starts a cartridge drag');

  body.dispatch('pointerdown', { pointerId: 22, pointerType: 'touch', button: 0, target: cards[0], clientX: 100, clientY: 20 });
  controller.destroy();
  clock.tick(500);
  assert.equal(controller.isDragging(), false, 'destroy clears the pending long-press timer');
  assert.equal(body.listenerCount('pointermove'), 0);
});

test('v0.7 desktop mouse drag starts at the threshold and document release finishes it', () => {
  const cards = [
    makeFakeCard('alpha', 0),
    makeFakeCard('bravo', 60),
    makeFakeCard('charlie', 120),
    makeFakeCard('delta', 180),
  ];
  const body = makeFakeBody(cards);
  const doc = makeFakeDoc();
  const clock = makeFakeTimers();
  const storage = createStorageManager({ backend: createMemoryStorage(), debounceMs: 0, now: clock.now });
  const controller = createLobbyController({
    bodyEl: body,
    catalog: cards.map((card, index) => ({
      id: card.dataset.launchGame,
      name: `Game ${index}`,
      subtitle: 'drag',
      status: 'ready',
      module: {},
    })),
    storage,
    renderBadgeSvg: () => '',
    iconSvg: () => '',
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    doc,
  });

  try {
    controller.render();
    body.dispatch('pointerdown', {
      pointerId: 31,
      pointerType: 'mouse',
      button: 0,
      target: cards[0],
      clientX: 100,
      clientY: 20,
    });
    body.dispatch('pointermove', { pointerId: 31, clientX: 100, clientY: 20 + DRAG_THRESHOLD_PX + 2 });
    assert.equal(controller.isDragging(), true, 'desktop mouse drag starts without waiting for the long press');
    assert.equal(cards[0].classList.contains('is-dragging'), true);
    clock.tick(LONG_PRESS_MS + 50);
    assert.equal(controller.isDragging(), true, 'the original hold timer cannot fire a second drag');

    body.dispatch('pointermove', { pointerId: 31, clientX: 100, clientY: 150 });
    assert.equal(cards[3].classList.contains('spa-drop-before'), true);
    // Release over the title bar: only the document listener sees it.
    doc.dispatch('pointerup', { pointerId: 31, clientX: 100, clientY: 150 });
    assert.equal(controller.isDragging(), false, 'document pointerup ends the drag');
    assert.deepEqual(storage.getPrefs().gameOrder, ['bravo', 'charlie', 'alpha', 'delta']);
    assert.equal(body.classList.contains('spa-lobby-dragging'), false);
  } finally {
    controller.destroy();
    assert.equal(doc.listenerCount('pointerup'), 0, 'document pointerup is unbound on destroy');
    assert.equal(doc.listenerCount('pointercancel'), 0, 'document pointercancel is unbound on destroy');
  }
});

test('v0.7.11 desktop two-column lobby reads rows then X when computing the drop slot', () => {
  // 2 columns x 3 rows: DOM order is already visual reading order.
  const cards = [
    makeGridCard('alpha', 0, 0),
    makeGridCard('bravo', 0, 160),
    makeGridCard('charlie', 60, 0),
    makeGridCard('delta', 60, 160),
    makeGridCard('echo', 120, 0),
    makeGridCard('foxtrot', 120, 160),
  ];

  assert.equal(computeDropIndex(cards, 'zulu', -20, 80), 0, 'above the first row inserts at the top');
  assert.equal(computeDropIndex(cards, 'zulu', 20, 10), 0, 'left half of row one');
  assert.equal(computeDropIndex(cards, 'zulu', 20, 100), 1, 'between the two cards of row one');
  assert.equal(computeDropIndex(cards, 'zulu', 20, 250), 2, 'right half of row one lands after bravo');
  assert.equal(computeDropIndex(cards, 'zulu', 55, 100), 2, 'gap between rows starts the next row');
  assert.equal(computeDropIndex(cards, 'zulu', 70, 250), 4, 'right half of row two lands after delta');
  assert.equal(computeDropIndex(cards, 'zulu', 500, 10), 6, 'below everything appends');
  assert.equal(computeDropIndex(cards, 'alpha', 20, 250), 1, 'the dragged card never counts itself');
  assert.equal(
    computeDropIndex(cards, 'zulu', 100),
    4,
    'without clientX the legacy Y-only rule still decides (two centres above 100)',
  );
});

test('v0.7.11 desktop two-column drag drops on the right-hand cartridge with X-aware ordering', () => {
  const cards = [
    makeGridCard('alpha', 0, 0),
    makeGridCard('bravo', 0, 160),
    makeGridCard('charlie', 60, 0),
    makeGridCard('delta', 60, 160),
  ];
  const body = makeFakeBody(cards);
  const clock = makeFakeTimers();
  const storage = createStorageManager({
    backend: createMemoryStorage(),
    debounceMs: 0,
    now: clock.now,
  });
  const controller = createLobbyController({
    bodyEl: body,
    catalog: cards.map((card) => ({
      id: card.dataset.launchGame,
      name: card.dataset.launchGame,
      subtitle: 'grid drag',
      status: 'ready',
      module: {},
    })),
    storage,
    renderBadgeSvg: () => '',
    iconSvg: () => '',
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  try {
    controller.render();
    body.dispatch('pointerdown', {
      pointerId: 41,
      pointerType: 'mouse',
      button: 0,
      target: cards[0],
      clientX: 20,
      clientY: 10,
    });
    body.dispatch('pointermove', {
      pointerId: 41,
      clientX: 250,
      clientY: 10 + DRAG_THRESHOLD_PX + 2,
    });
    assert.equal(controller.isDragging(), true);
    // Y-only would keep alpha before bravo; X-aware places it after bravo.
    assert.equal(cards[2].classList.contains('spa-drop-before'), true, 'insertion marker sits on charlie, after bravo');
    body.dispatch('pointerup', { pointerId: 41, clientX: 250, clientY: 10 + DRAG_THRESHOLD_PX + 2 });
    assert.deepEqual(
      storage.getPrefs().gameOrder,
      ['bravo', 'alpha', 'charlie', 'delta'],
      'dropping on the right-hand cartridge inserts after it',
    );
  } finally {
    controller.destroy();
  }
});

test('v0.7 drag lifecycle: blur and app-level close/drawer/launch cancel a pending hold completely', () => {
  const cards = [
    makeFakeCard('alpha', 0),
    makeFakeCard('bravo', 60),
    makeFakeCard('charlie', 120),
  ];
  const body = makeFakeBody(cards);
  const win = makeFakeWindow();
  const clock = makeFakeTimers();
  const storage = createStorageManager({ backend: createMemoryStorage(), debounceMs: 0 });
  const controller = createLobbyController({
    bodyEl: body,
    catalog: cards.map((card) => ({
      id: card.dataset.launchGame,
      name: card.dataset.launchGame,
      subtitle: 'cancel',
      status: 'ready',
      module: {},
    })),
    storage,
    renderBadgeSvg: () => '',
    iconSvg: () => '',
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    win,
  });

  const hold = (pointerId) =>
    body.dispatch('pointerdown', {
      pointerId,
      pointerType: 'touch',
      button: 0,
      target: cards[0],
      clientX: 100,
      clientY: 20,
    });
  const assertCancelledCleanly = () => {
    assert.equal(controller.isDragging(), false, 'cancelled hold never enters drag mode');
    assert.equal(cards[0].classList.contains('is-dragging'), false, 'dragged cartridge class is removed');
    assert.equal(body.classList.contains('spa-lobby-dragging'), false, 'lobby drag class is removed');
    for (const card of cards) {
      assert.equal(card.classList.contains('spa-drop-before'), false, 'no drop-before marker survives');
      assert.equal(card.classList.contains('spa-drop-after'), false, 'no drop-after marker survives');
    }
    assert.deepEqual(storage.getPrefs().gameOrder, [], 'an interrupted hold never reorders cartridges');
    assert.equal(controller.isAutoScrollActive(), false, 'interrupted holds never leave an edge-scroll timer');
  };

  try {
    assert.equal(win.listenerCount('blur'), 1, 'lobby controller binds one window blur guard');

    // Window blur while the 320ms hold is still counting down.
    hold(31);
    clock.tick(100);
    win.dispatch('blur');
    clock.tick(LONG_PRESS_MS + 200);
    assertCancelledCleanly();

    // closeArcade(), the settings drawer and launchGame() all call the same hatch.
    for (const [label, pointerId] of [['closeArcade', 32], ['data drawer', 33], ['launchGame', 34]]) {
      hold(pointerId);
      clock.tick(100);
      controller.cancelDrag();
      clock.tick(LONG_PRESS_MS + 200);
      assertCancelledCleanly();
      assert.ok(label, 'each app lifecycle hook routes through cancelDrag()');
    }

    const appSrc = fs.readFileSync(new URL('../shell/app.js', import.meta.url), 'utf8');
    assert.match(appSrc, /function launchGame\(gameId\) \{\s*lobbyController\.cancelDrag\(\);/, 'launchGame cancels an in-flight lobby drag');
    assert.match(appSrc, /function closeArcade\(\) \{\s*if \(!isOpen\) return;\s*lobbyController\.cancelDrag\(\);/, 'closeArcade cancels an in-flight lobby drag');
    assert.match(appSrc, /act === 'data'\) \{\s*lobbyController\.cancelDrag\(\);/, 'opening the settings drawer cancels an in-flight lobby drag');
    assert.match(appSrc, /onDom\(window, 'blur', \(\) => \{\s*lobbyController\.cancelDrag\(\);/, 'window blur cancels an in-flight lobby drag');
  } finally {
    controller.destroy();
    assert.equal(win.listenerCount('blur'), 0, 'destroy unbinds the window blur guard');
  }
});

test('v0.7 drag edge auto-scroll: CAT-09 reaches CAT-01 and every scroll timer is cleared', () => {
  const startScroll = 250;
  const cards = Array.from({ length: 9 }, (_, index) =>
    makeFakeCard(`g${index}`, index * 60 - startScroll),
  );
  const body = makeFakeBody(cards, { scrollTop: startScroll, clientHeight: 300, scrollHeight: 900 });
  const clock = makeFakeTimers();
  const storage = createStorageManager({ backend: createMemoryStorage(), debounceMs: 0 });
  const controller = createLobbyController({
    bodyEl: body,
    catalog: cards.map((card) => ({
      id: card.dataset.launchGame,
      name: card.dataset.launchGame,
      subtitle: 'autoscroll',
      status: 'ready',
      module: {},
    })),
    storage,
    renderBadgeSvg: () => '',
    iconSvg: () => '',
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  try {
    controller.render();
    body.dispatch('pointerdown', {
      pointerId: 41,
      pointerType: 'touch',
      button: 0,
      target: cards[8],
      clientX: 100,
      clientY: 250,
    });
    clock.tick(LONG_PRESS_MS);
    assert.equal(controller.isDragging(), true, 'CAT-09 lifts after the long press');
    body.dispatch('pointermove', { pointerId: 41, clientX: 100, clientY: 20 });
    assert.equal(controller.isAutoScrollActive(), true, 'pointer near the top edge keeps scrolling');

    let guard = 0;
    while (body.scrollTop > 0 && guard < 80) {
      clock.tick(EDGE_SCROLL_INTERVAL_MS);
      for (const [index, card] of cards.entries()) card.setTop(index * 60 - body.scrollTop);
      guard += 1;
    }
    assert.equal(body.scrollTop, 0, 'edge scroll reaches the very top of the list');
    body.dispatch('pointermove', { pointerId: 41, clientX: 100, clientY: 20 });
    assert.equal(controller.getDragState().dropIndex, 0, 'CAT-09 now targets the first slot');
    body.dispatch('pointerup', { pointerId: 41, clientX: 100, clientY: 20 });
    assert.deepEqual(
      storage.getPrefs().gameOrder,
      ['g8', 'g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7'],
      'one gesture moves the ninth cartridge to the front',
    );
    assert.equal(controller.isDragging(), false);
    assert.equal(controller.isAutoScrollActive(), false, 'pointerup stops the edge-scroll timer');
    assert.equal(body.classList.contains('spa-lobby-dragging'), false);
    assert.equal(cards[8].classList.contains('is-dragging'), false);

    // A destroyed controller must never leave a scroll timer running.
    body.dispatch('pointerdown', {
      pointerId: 42,
      pointerType: 'touch',
      button: 0,
      target: cards[0],
      clientX: 100,
      clientY: 250,
    });
    clock.tick(LONG_PRESS_MS);
    body.dispatch('pointermove', { pointerId: 42, clientX: 100, clientY: 20 });
    assert.equal(controller.isAutoScrollActive(), true);
    controller.destroy();
    assert.equal(controller.isAutoScrollActive(), false, 'destroy clears the edge-scroll timer');
    clock.tick(500);
    assert.equal(controller.isAutoScrollActive(), false, 'no timer resurrects after destroy');
    assert.equal(body.listenerCount('pointermove'), 0, 'destroy removes every body listener');
  } finally {
    controller.destroy();
  }
});

const READY_IDS_V08 = [
  'mahjong',
  '2048',
  'minesweeper',
  'freecell',
  'sudoku',
  'spider',
  'tetris',
  'watersort',
  'snake',
  'texasholdem',
  'blackjack',
  'catnest',
  'go',
  'gomoku',
  'monopoly',
];

test('v0.8 catalog: eleven ready cartridges load in order with stylesheets and declarative badge colours', async () => {
  const baseUrl = new URL('../', import.meta.url);
  const { GAME_CATALOG, getGameEntry } = await loadGameCatalog(baseUrl, '?v=080');

  const ready = GAME_CATALOG.filter((entry) => entry.status === 'ready' && !entry.hidden);
  assert.deepEqual(ready.map((entry) => entry.id), READY_IDS_V08, 'all eleven ready cartridges load in lobby order');
  assert.deepEqual(
    GAME_CATALOG.filter((entry) => entry.status === 'planned').map((entry) => entry.id),
    ['bubble', 'breakout'],
    'planned slots stay after the real cartridges',
  );
  assert.equal(getGameEntry('dice-probe')?.hidden, true, 'dice-probe stays hidden');

  const stylesheets = [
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
  assert.deepEqual(ready.map((entry) => entry.stylesheet), stylesheets);

  const badgePalettes = {
    sudoku: ['#243c54', '#122130'],
    spider: ['#3f1b2e', '#220b17'],
    tetris: ['#342f54', '#1a172e'],
    watersort: ['#24474f', '#12272c'],
    snake: ['#344733', '#1a261a'],
    texasholdem: ['#1d4034', '#0e221b'],
    blackjack: ['#4c2128', '#280e13'],
    catnest: ['#2e4a38', '#16271c'],
    go: ['#4c3720', '#281b0d'],
    gomoku: ['#463222', '#24180e'],
  };
  for (const id of READY_IDS_V08) {
    const entry = getGameEntry(id);
    assert.ok(entry?.module, `${id} module must load independently`);
    assert.equal(typeof entry.name, 'string');
    assert.equal(typeof entry.subtitle, 'string');
    if (badgePalettes[id]) {
      assert.equal(entry.badgeBg, badgePalettes[id][0], `${id} declares an inline badge background`);
      assert.equal(entry.badgeBorder, badgePalettes[id][1], `${id} declares an inline badge border`);
    }
  }

  const renderBadge = (id, opts) => renderGameBadgeSvg(id, opts);
  const icon = (name, opts) => iconSvg(name, opts);
  const html = renderLobbyMarkup({
    readyGames: ready,
    gameOrder: [],
    hasSave: () => false,
    renderBadge,
    icon,
  });
  assert.equal((html.match(/class="spa-cart-code">CAT-\d{2}<\/span>/g) || []).length, 15, 'CAT-01..CAT-15 cover all ready cartridges');
  assert.match(html, /class="spa-cart-code">CAT-10<\/span>/, 'the tenth cartridge uses CAT-10');
  assert.match(html, /class="spa-cart-code">CAT-11<\/span>/, 'the eleventh cartridge uses CAT-11');
  assert.match(html, /class="spa-cart-code">CAT-12<\/span>/, 'the twelfth cartridge uses CAT-12');
  assert.match(html, /class="spa-cart-code">CAT-13<\/span>/, 'the thirteenth cartridge uses CAT-13');
  assert.match(html, /class="spa-cart-code">CAT-14<\/span>/, 'the fourteenth cartridge uses CAT-14');
  assert.equal(html.includes('CAT-010'), false, 'two-digit codes never grow a third digit');
  for (const [id, [bg, border]] of Object.entries(badgePalettes)) {
    assert.ok(html.includes(`data-game-badge="${id}"`), `${id} renders through the lobby`);
    assert.ok(html.includes(`--spa-badge-bg: ${bg};`), `${id} badge background is declarative`);
    assert.ok(html.includes(`--spa-badge-border: ${border};`), `${id} badge border is declarative`);
  }
});

test('v0.8 badges: eleven unified enamel cartridges keep bespoke zero-emoji 40x40 artwork', () => {
  const emojiRe = /\p{Extended_Pictographic}/u;

  for (const id of READY_IDS_V08) {
    assert.ok(GAME_BADGE_IDS.includes(id), `${id} must expose a bespoke lobby badge`);
    const svg = renderGameBadgeSvg(id, { size: 42 });
    assert.match(svg, /^<svg /);
    assert.match(svg, /viewBox="0 0 40 40"/);
    assert.match(svg, /width="42" height="42"/);
    assert.match(svg, /class="spa-game-badge-svg"/);
    assert.equal(emojiRe.test(svg), false, `${id} badge must be pure SVG, never emoji`);
    assert.equal(svg.includes('<image'), false, `${id} badge must never embed a bitmap`);
  }

  const expected = {
    mahjong: ['#4f9473', '#18382a', '#b8293d', '#c9a55c'],
    '2048': ['#3a200c', '#ebd08c', '>64</text>', '#c93247'],
    minesweeper: ['#d94154', '#25549c', '#b8293d', '<circle '],
    freecell: ['rotate(-11 16 22)', 'rotate(7 24 21)', '>A</text>', '#b8293d'],
    sudoku: ['#ebd08c', '>9</text>', 'M14.7 4.8v30.4', '>5</text>'],
    spider: ['#7d2135', '>K</text>', '>Q</text>', '#ebd08c'],
    tetris: ['#f5eedc', '#c93247', '#324e6e', '#d99f32'],
    watersort: ['#f5eedc', '#a8743e', '#ebd08c', '#c93247'],
    snake: ['#d2d7bc', '#1e2618', '#c93247', '#f7b7c0'],
    texasholdem: ['#f8f4ea', '#b8293d', '#ebd08c', '>A</text>'],
    blackjack: ['#f8f4ea', '#ebd08c', '>21</text>', '>K</text>'],
    catnest: ['#f6efe0', '#3a6b4e', '#ebd08c', '#b8293d'],
  };
  for (const [id, fragments] of Object.entries(expected)) {
    const svg = renderGameBadgeSvg(id);
    for (const fragment of fragments) {
      assert.ok(svg.includes(fragment), `${id} badge must keep its final-design fragment ${fragment}`);
    }
  }

  // FreeCell and Spider must never blur into one another: the former fans two
  // playing cards (black diamond back + red Ace of Hearts front), the latter
  // steps a three-card Spade run with a burgundy gold-filigree card back.
  assert.ok(renderGameBadgeSvg('freecell').includes('>A</text>'));
  assert.equal(renderGameBadgeSvg('freecell').includes('>K</text>'), false);
  assert.equal(renderGameBadgeSvg('spider').includes('>K</text>'), true);
  assert.equal(renderGameBadgeSvg('spider').includes('>A</text>'), false);
});

test('v0.7 lobby chrome: nine enamel badge plates and a champagne-gold resume pill', () => {
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');

  const palettes = {
    mahjong: ['#2c5141', '#172e24'],
    '2048': ['#6e3f19', '#381e09'],
    minesweeper: ['#324554', '#1a2630'],
    freecell: ['#661b2a', '#380c15'],
    sudoku: ['#243c54', '#122130'],
    spider: ['#3f1b2e', '#220b17'],
    tetris: ['#342f54', '#1a172e'],
    watersort: ['#24474f', '#12272c'],
    snake: ['#344733', '#1a261a'],
    texasholdem: ['#1d4034', '#0e221b'],
    blackjack: ['#4c2128', '#280e13'],
    catnest: ['#2e4a38', '#16271c'],
    go: ['#4c3720', '#281b0d'],
    gomoku: ['#463222', '#24180e'],
  };
  for (const [id, [bg, border]] of Object.entries(palettes)) {
    const blockRe = new RegExp(
      `\\.spa-game-card\\[data-game-badge="${id}"\\] \\.spa-game-icon\\s*\\{[^}]*background:\\s*${bg};[^}]*border-color:\\s*${border};`,
    );
    assert.match(css, blockRe, `${id} plate uses the final design background and border`);
  }

  const iconStart = css.indexOf('.spa-game-icon {');
  const iconBlock = css.slice(iconStart, css.indexOf('\n}', iconStart));
  assert.match(iconBlock, /border-radius:\s*9px;/);
  assert.match(iconBlock, /width:\s*52px;[\s\S]*height:\s*52px;/);
  for (const layer of [
    'inset 0 1px 0 rgba(255, 250, 235, 0.22)',
    'inset 0 -2px 0 rgba(0, 0, 0, 0.28)',
    '0 2.5px 0 rgba(0, 0, 0, 0.34)',
  ]) {
    assert.ok(iconBlock.includes(layer), `Enamel plate keeps the ${layer} relief layer`);
  }
  assert.match(css, /\.spa-game-icon svg\s*\{[^}]*width:\s*42px;[^}]*height:\s*42px;/, 'Badge art is 42x42 on the 52x52 plate');
  assert.match(css, /\.spa-root\[data-theme="light"\] \.spa-game-icon[\s\S]*?inset 0 -2px 0 rgba\(0, 0, 0, 0\.24\)[\s\S]*?0 2px 0 rgba\(32, 35, 28, 0\.26\)/, 'Light skin softens the plate foot');

  const pillStart = css.indexOf('.spa-pill-ready {');
  const pillBlock = css.slice(pillStart, css.indexOf('\n}', pillStart));
  assert.match(pillBlock, /background:\s*var\(--spa-resume-bg\);/);
  assert.match(pillBlock, /border-color:\s*var\(--spa-resume-border\);/);
  assert.match(pillBlock, /color:\s*var\(--spa-resume-fg\);/);
  assert.equal(/#22c55e|#4ade80|rgb\(34,\s*197,\s*94\)/.test(pillBlock), false, 'Resume pill never uses neon green');

  const resumeTokenCount = (css.match(/--spa-resume-fg:/g) || []).length;
  assert.ok(resumeTokenCount >= 6, 'All four skins (dark/light/tavern dark/tavern light) define the gold resume tokens');
  assert.match(css, /--spa-resume-fg:\s*var\(--spa-gold\)/, 'Resume text tracks the champagne gold token');
  assert.match(css, /--spa-resume-border:\s*rgba\(154, 91, 0, 0\.45\)/, 'Light skin uses a translucent amber border');
  assert.match(css, /--spa-resume-bg:\s*rgba\(154, 91, 0, 0\.08\)/, 'Light skin uses a barely-there gold wash');
  assert.match(css, /--spa-resume-border:\s*color-mix\(in srgb, var\(--spa-gold\) 50%, transparent\)/, 'Tavern skins derive the gold border from the live host palette');
});

test('v0.7 lobby names: mahjong keeps its catalogue name and all nine titles stay untouched', async () => {
  const baseUrl = new URL('../', import.meta.url);
  const { getGameEntry } = await loadGameCatalog(baseUrl, '?v=072');
  const names = {
    mahjong: '麻将全集',
    '2048': '2048',
    minesweeper: '扫雷',
    freecell: '空当接龙',
    sudoku: '数独',
    spider: '蜘蛛纸牌',
    tetris: '俄罗斯方块',
    watersort: '倒水瓶',
    snake: '贪吃蛇',
    texasholdem: '德州扑克',
    blackjack: '21点',
    catnest: '猫窝物语',
  };
  for (const [id, name] of Object.entries(names)) {
    assert.equal(getGameEntry(id).name, name, `${id} keeps its catalogue title`);
  }
});

test('v0.7 sound: every Sudoku/Spider/Tetris/Water Sort/Snake cue has a preset', () => {
  const requiredCues = [
    'sd_place', 'sd_error', 'sd_note', 'sd_erase', 'sd_hint', 'sd_win',
    'sp_move', 'sp_deal', 'sp_complete', 'sp_undo', 'sp_win', 'sp_invalid',
    'tt_move', 'tt_rotate', 'tt_blocked', 'tt_drop', 'tt_lock', 'tt_clear', 'tt_tetris',
    'tt_tspin', 'tt_gameover', 'tt_hold',
    'ws_pour', 'ws_complete', 'ws_win', 'ws_invalid', 'ws_undo', 'ws_select',
    'sn_turn', 'sn_eat', 'sn_bonus', 'sn_gameover', 'sn_win',
    'th_deal', 'th_chip', 'th_check', 'th_fold', 'th_win', 'th_lose',
    'bj_deal', 'bj_chip', 'bj_hit', 'bj_bust', 'bj_win', 'bj_blackjack',
  ];

  const cues = new Set();
  for (const game of ['sudoku', 'spider', 'tetris', 'watersort', 'snake', 'texasholdem', 'blackjack']) {
    const src = fs.readFileSync(new URL(`../games/${game}/index.js`, import.meta.url), 'utf8');
    for (const match of src.matchAll(/'(sd|sp|tt|ws|sn|th|bj)_[a-z0-9_]+'/g)) {
      cues.add(match[0].slice(1, -1));
    }
  }
  assert.equal(cues.size, requiredCues.length, 'game sources use exactly the expected cue families');
  for (const cue of requiredCues) {
    assert.ok(cues.has(cue), `${cue} must be referenced by its cartridge`);
    const steps = SOUND_PRESETS[cue];
    assert.ok(Array.isArray(steps) && steps.length > 0, `${cue} must never fall back to the default beep`);
    for (const step of steps) {
      assert.ok(Number(step.freq) >= 20, `${cue} step needs an audible frequency`);
      assert.ok(Number(step.duration) > 0 && Number(step.duration) <= 0.5, `${cue} step stays short`);
      assert.ok(Number(step.gain) > 0 && Number(step.gain) <= 0.2, `${cue} step stays restrained`);
    }
  }

  // Signature actions called out by the v0.7 brief.
  assert.ok(SOUND_PRESETS.tt_tetris.length >= 4, 'Tetris clear has its own fanfare, not tt_clear');
  assert.ok(SOUND_PRESETS.tt_tspin.some((step) => step.freq >= 1500), 'T-Spin sparkles above the normal clear');
  assert.ok(SOUND_PRESETS.tt_hold.length >= 2, 'Hold has a distinct muted click');
  assert.ok(SOUND_PRESETS.tt_rotate[0].endFreq > SOUND_PRESETS.tt_rotate[0].freq, 'Rotation is a rising chirp');
  assert.ok(SOUND_PRESETS.ws_pour[0].duration >= 0.15, 'Pouring is a smooth glissando');
  assert.ok(SOUND_PRESETS.ws_complete.length >= 2, 'Filled bottles get a two-note chime');
  assert.ok(SOUND_PRESETS.sd_place.length >= 2, 'Sudoku placement has a warm two-layer click');
  assert.ok(SOUND_PRESETS.sd_note.length >= 2, 'Sudoku notes have a pencil tick');
  assert.ok(SOUND_PRESETS.sp_move.length >= 2, 'Spider move keeps the card flick');
  assert.ok(SOUND_PRESETS.sp_complete.length >= 2, 'Spider completion has a rising run chime');
  assert.ok(SOUND_PRESETS.sn_eat.length >= 2, 'Snake apple bite stays juicy');
  assert.ok(SOUND_PRESETS.sn_bonus.some((step) => step.freq >= 1500), 'Golden fruit has a high sparkle');
});

test('v0.7 scrollbars: plugin scrolling never inherits the host purple', () => {
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');

  assert.match(
    css,
    /\.spa-root,\s*\n\.spa-root \*\s*\{[^}]*scrollbar-width:\s*thin;[^}]*scrollbar-color:\s*var\(--spa-border\) var\(--spa-bg\);/,
    'every CatCart scroller declares a thin themed scrollbar',
  );
  for (const gameId of ['texasholdem', 'blackjack']) {
    assert.match(css, new RegExp(`\\.spa-shell\\[data-game="${gameId}"\\][^{]*\\{\\s*height:\\s*auto;`), `${gameId} shrink-wraps tightly around its content`);
    assert.match(css, new RegExp(`\\.spa-shell\\[data-game="${gameId}"\\]\\.spa-shell-drawer-open[^{]*\\{\\s*height:\\s*100%;`), `${gameId} expands for settings drawer`);
  }
  assert.match(
    css,
    /\.spa-root::-webkit-scrollbar,\s*\n\.spa-root \*::-webkit-scrollbar\s*\{[^}]*width:\s*8px;[^}]*height:\s*8px;/,
    'WebKit scrollbar size is scoped under .spa-root',
  );
  assert.match(
    css,
    /\.spa-root::-webkit-scrollbar-track,\s*\n\.spa-root \*::-webkit-scrollbar-track\s*\{[^}]*background:\s*var\(--spa-bg\);/,
    'scrollbar track follows the cartridge backdrop',
  );
  assert.match(
    css,
    /\.spa-root::-webkit-scrollbar-thumb,\s*\n\.spa-root \*::-webkit-scrollbar-thumb\s*\{[^}]*background:\s*var\(--spa-border\);[^}]*border:\s*2px solid var\(--spa-bg\);/,
    'scrollbar thumb follows the cartridge border, never the host hue',
  );
  assert.match(
    css,
    /\.spa-root::-webkit-scrollbar-corner,\s*\n\.spa-root \*::-webkit-scrollbar-corner\s*\{[^}]*background:\s*var\(--spa-surface\);/,
    'scrollbar corner follows the cartridge surface',
  );
  const scrollbarRules = [...css.matchAll(/\.spa-root(?:\s+\*)?::-webkit-scrollbar[^{]*\{([^}]*)\}/g)];
  assert.ok(scrollbarRules.length >= 5, 'all WebKit scrollbar parts are declared');
  for (const [, body] of scrollbarRules) {
    assert.equal(/#[0-9a-f]{3,8}/i.test(body), false, 'scrollbar colours come from theme tokens, never raw hex');
  }
});

test('v0.13.18 cartridge shelving: hiddenGames migrates cleanly, filters lobby, preserves order on drag, and toggles from drawer', () => {
  // 1) Storage migration & sanitization
  const migrated = validateAndMigrateRoot({
    version: 1,
    prefs: { hiddenGames: [' 2048 ', '', 123, 'snake', '2048', null] },
    games: { '2048': { score: 512 } },
  });
  assert.deepEqual(migrated.prefs.hiddenGames, ['2048', 'snake']);
  assert.deepEqual(migrated.games['2048'], { score: 512 }, 'shelving never deletes saved game data');
  const legacy = validateAndMigrateRoot({ version: 1, prefs: {} });
  assert.deepEqual(legacy.prefs.hiddenGames, []);

  // 2) Lobby rendering filters hidden cartridges, re-numbers CAT-XX, and exposes restore bar
  const ready = [
    { id: 'catnest', name: '猫窝物语', subtitle: '庄园', status: 'ready', module: {} },
    { id: '2048', name: '2048', subtitle: '合成', status: 'ready', module: {} },
    { id: 'snake', name: '贪吃蛇', subtitle: '街机', status: 'ready', module: {} },
  ];
  const html = renderLobbyMarkup({ readyGames: ready, hiddenGames: ['2048'] });
  assert.match(html, /data-launch-game="catnest"/);
  assert.match(html, /data-launch-game="snake"/);
  assert.doesNotMatch(html, /data-launch-game="2048"/);
  assert.match(html, /2 款显示 · 已收起 1 款/);
  assert.match(html, /data-shell-act="open-hidden-games"/);

  // Empty state when all hidden still gives a 1-tap restore button
  const allHiddenHtml = renderLobbyMarkup({ readyGames: ready, hiddenGames: ['catnest', '2048', 'snake'] });
  assert.match(allHiddenHtml, /已收起全部 3 款卡带/);
  assert.match(allHiddenHtml, /data-shell-act="open-hidden-games">去菜单恢复卡带/);

  // 3) Dragging visible cartridges preserves hidden cartridges in stored order
  assert.deepEqual(
    mergeVisibleGameOrder(['catnest', '2048', 'snake', 'mahjong'], ['mahjong', 'catnest']),
    ['mahjong', '2048', 'snake', 'catnest'],
  );

  // 4) Drawer shelf UI lists ready cartridges, toggles hiddenGames & refreshes live lobby without closing drawer
  const storage = createStorageManager({ backend: createMemoryStorage(), debounceMs: 0 });
  const drawerEl = { innerHTML: '', hidden: true, querySelector: () => null };
  let lobbyRefreshCount = 0;
  let drawerOpenState = false;
  const drawer = createDrawer({
    rootEl: { style: {}, dataset: {}, classList: { add() {}, remove() {} } },
    drawerEl,
    fileInputEl: { addEventListener() {} },
    themeBtn: null,
    muteBtn: { innerHTML: '' },
    versionDisplayText: 'v0.13.18',
    sound: { getMuted: () => false, setMuted() {}, play() {} },
    storage,
    catalog: [...ready, { id: 'dice-probe', name: 'probe', status: 'ready', hidden: true, module: {} }],
    onDom: () => {},
    iconSvg: () => '',
    escapeHtml: (v) => String(v),
    showToast: () => {},
    fab: { applyFabVisibility() {}, resetPosition() {} },
    updater: { getState: () => ({ hasUpdate: false, isUpdating: false, isCheckingUpdate: false, statusText: '' }), checkExtensionUpdate() {}, performHotUpdate() {} },
    openArcade: () => {},
    setDrawerOpen: (v) => { drawerOpenState = v; drawerEl.hidden = !v; },
    isLobbyOpen: () => true,
    renderLobby: () => { throw new Error('must use refreshLobby so drawer stays open'); },
    refreshLobby: () => { lobbyRefreshCount += 1; },
    getGamePrefs: () => storage.getPrefs(),
    getActiveInstance: () => null,
    getActiveGameId: () => null,
    unmountActiveGame: () => {},
    launchGame: () => {},
    invalidateSyncEpoch: () => {},
    onLeaderboardChange: () => {},
    onImported: () => {},
  });
  drawer.renderDataDrawer();
  assert.match(drawerEl.innerHTML, /卡带收纳/);
  assert.doesNotMatch(drawerEl.innerHTML, /data-shell-act="toggle-hide-game"/, 'shelf starts collapsed');
  drawer.handleAction('toggle-hidden-games');
  assert.match(drawerEl.innerHTML, /data-shell-act="toggle-hide-game" data-game-id="catnest"/);
  assert.doesNotMatch(drawerEl.innerHTML, /dice-probe/, 'internal hidden probes stay invisible');
  drawer.handleAction('toggle-hide-game', { dataset: { gameId: '2048' } });
  assert.deepEqual(storage.getPrefs().hiddenGames, ['2048']);
  assert.equal(lobbyRefreshCount, 1);
  assert.equal(drawerOpenState, true, 'drawer remains open for multi-toggle');
  assert.match(drawerEl.innerHTML, /已收起 1 款/);
  drawer.handleAction('show-all-games');
  assert.deepEqual(storage.getPrefs().hiddenGames, []);
  assert.equal(lobbyRefreshCount, 2);
});
