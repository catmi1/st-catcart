import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { renderHud: render2048Hud } = await import('../games/2048/ui.js');
const { renderActions: renderMinesweeperActions, renderMarkup: renderMinesweeperMarkup } =
  await import('../games/minesweeper/ui.js');
const { createInitialMinesweeperState } = await import('../games/minesweeper/engine.js');
const { renderActions: renderFreecellActions } = await import('../games/freecell/ui.js');
const { renderActions: renderSudokuActions } = await import('../games/sudoku/ui.js');
const { renderActions: renderSpiderActions } = await import('../games/spider/ui.js');
const { renderToolbar: renderWatersortToolbar } = await import('../games/watersort/ui.js');
const { renderSideButtons: renderTetrisSideButtons } = await import('../games/tetris/ui.js');
const { renderDock: renderSnakeDock } = await import('../games/snake/ui.js');

function actOrder(html) {
  return [...html.matchAll(/data-(?:tt-)?act="([^"]+)"/g)].map((match) => match[1]);
}

function ruleBodies(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...css.matchAll(new RegExp(`${escaped}[^{}]*\\{([^}]*)\\}`, 'g'))].map(
    (match) => match[1],
  );
}

test('style.css ships one transparent full-width dock and native cartridge keys', () => {
  const css = read('style.css');

  const dock = css.match(/\n\.spa-dock\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(dock, /display:\s*flex/);
  assert.match(dock, /align-items:\s*stretch/);
  assert.match(dock, /gap:\s*6px/);
  assert.match(dock, /padding:\s*0/);
  assert.match(dock, /border:\s*0/);
  assert.match(dock, /background:\s*transparent/);
  assert.match(dock, /box-shadow:\s*none/);
  assert.doesNotMatch(dock, /gradient/i);
  assert.doesNotMatch(css, /\.spa-dock-spacer/, 'the spacer hole is gone');

  const baseKey = css.match(/\.spa-root \.spa-dock \.spa-key\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(baseKey, /flex:\s*1 1 0/);
  assert.match(baseKey, /min-width:\s*0/);
  assert.match(baseKey, /height:\s*34px/);
  assert.match(baseKey, /border:\s*2px solid var\(--spa-border\)/);
  assert.match(baseKey, /border-radius:\s*8px/);
  assert.match(baseKey, /background:\s*var\(--spa-surface\)/);
  assert.match(baseKey, /color:\s*var\(--spa-text\)/);
  assert.match(baseKey, /box-shadow:\s*var\(--spa-shadow-card\)/);
  assert.match(baseKey, /font-size:\s*11\.5px/);
  assert.match(baseKey, /font-weight:\s*800/);
  assert.doesNotMatch(baseKey, /gradient/i);
  assert.doesNotMatch(baseKey, /all:\s*initial/);

  const active = css.match(
    /\.spa-root \.spa-dock \.spa-key\.is-on,\n\.spa-root \.spa-dock \.spa-key\.is-active\s*\{([^}]*)\}/,
  )?.[1] || '';
  assert.match(active, /background:\s*var\(--spa-accent\)/);
  assert.match(active, /border-color:\s*var\(--spa-accent-border\)/);
  assert.match(active, /color:\s*var\(--spa-accent-fg\)/);
  assert.match(active, /box-shadow:\s*var\(--spa-shadow-accent\)/);

  // Hover may brighten a resting key, but never repaint the crimson active face.
  const activeHover = css.match(
    /\.spa-root \.spa-dock \.spa-key\.is-on:hover:not\(:disabled\),\n\.spa-root \.spa-dock \.spa-key\.is-active:hover:not\(:disabled\)\s*\{([^}]*)\}/,
  )?.[1] || '';
  assert.match(activeHover, /background:\s*var\(--spa-accent\)/);
  assert.match(activeHover, /color:\s*var\(--spa-accent-fg\)/);

  const soft = ruleBodies(css, '.spa-root .spa-dock .spa-key.is-soft').join('\n');
  assert.match(soft, /background:\s*var\(--spa-key-soft-bg\)/);
  assert.match(soft, /border-color:\s*var\(--spa-key-soft-border\)/);
  assert.match(soft, /color:\s*var\(--spa-key-soft-fg\)/);

  const armed = css.match(
    /\.spa-root \.spa-dock \.spa-key\.is-warn,\n\.spa-root \.spa-dock \.spa-key\.is-armed\s*\{([^}]*)\}/,
  )?.[1] || '';
  assert.match(armed, /background:\s*var\(--spa-warn-bg\)/);
  assert.match(armed, /border-color:\s*var\(--spa-warn-border\)/);
  assert.match(armed, /color:\s*var\(--spa-warn\)/);

  // Four skins supply the native surfaces the keys consume.
  const light = css.match(/\.spa-root\[data-theme="light"\],[\s\S]*?\n\}/)?.[0] || '';
  assert.match(light, /--spa-surface:\s*#ece9df/);
  assert.match(light, /--spa-border:\s*#494b45/);
  assert.match(light, /--spa-text:\s*#20231c/);
  assert.ok(
    (css.match(/--spa-surface:\s*#1c1c20/g) || []).length >= 1,
    'dark G3 keeps the charcoal HUD surface',
  );
});

test('every game toolbar is one flush row with reset keys left and undo last', async () => {
  const h2048 = render2048Hud(
    { score: 0, bestScore: 0, moves: 0, undoStack: [] },
    { lastGain: 0, resetArmed: false },
  );
  assert.match(h2048, /class="spa-2048-actions spa-dock"/);
  assert.deepEqual(actOrder(h2048), ['reset', 'undo']);

  const ms = renderMinesweeperActions(
    { status: 'ready', mode: 'dig', difficulty: 'beginner' },
    { resetArmed: false, difficultyArmed: null },
  );
  assert.match(ms, /class="spa-ms-difficulties spa-dock"/);
  assert.match(ms, /class="spa-ms-actions spa-dock"/);
  const msActs = actOrder(ms);
  assert.deepEqual(msActs.slice(0, 6), [
    'difficulty', 'difficulty', 'difficulty', 'difficulty', 'difficulty', 'difficulty',
  ]);
  assert.deepEqual(msActs.slice(6), ['reset', 'mode', 'mode']);
  assert.ok(ms.indexOf('spa-ms-difficulties') < ms.indexOf('spa-ms-actions'));
  assert.ok(ms.indexOf('data-act="reset"') < ms.indexOf('data-act="mode"'));

  const fc = renderFreecellActions({ status: 'playing', undoStack: [], mode: 'smart' });
  assert.match(fc, /class="spa-fc-actions spa-dock"/);
  assert.deepEqual(actOrder(fc), ['new', 'replay', 'mode', 'undo']);

  const sd = renderSudokuActions(
    { status: 'playing', undoStack: [], noteMode: false },
    { resetArmed: false },
  );
  assert.match(sd, /class="spa-sd-actions spa-dock"/);
  assert.deepEqual(actOrder(sd), ['new', 'hint', 'note', 'erase', 'undo']);

  const sp = renderSpiderActions(
    { interaction: 'smart', undoStack: [] },
    { replayArmed: false, newArmed: false, landscape: false },
  );
  assert.match(sp, /class="spa-sp-actions spa-dock"/);
  assert.deepEqual(actOrder(sp), ['new', 'replay', 'landscape', 'interaction', 'hint', 'undo']);

  const ws = renderWatersortToolbar({ undoStack: [], assist: false, extraBottleUsed: false });
  assert.match(ws, /class="spa-ws-actions spa-dock"/);
  assert.deepEqual(actOrder(ws), ['restart', 'assist', 'add-bottle', 'undo']);

  const tt = renderTetrisSideButtons({ status: 'playing' });
  assert.match(tt, /class="spa-tt-sys-row spa-dock"/);
  assert.deepEqual(actOrder(tt), ['pause', 'new']);

  const sn = renderSnakeDock(
    { status: 'ready', mode: 'classic', queue: [], dpadCollapsed: false },
    {},
  );
  assert.match(sn, /class="spa-sn-dock spa-dock"/);
  assert.equal(
    (sn.match(/data-mode=/g) || []).length,
    1,
    'the boundary switch is ONE key, not a two-button mode bar',
  );
  assert.match(sn, /data-mode="wrap"/, 'the single key targets the other mode');
  assert.match(sn, /spa-sn-mode-key is-soft/);
  assert.deepEqual(actOrder(sn), ['restart', 'toggle-dpad', 'start']);

  const snPlaying = renderSnakeDock(
    { status: 'playing', mode: 'wrap', queue: [], dpadCollapsed: true },
    {},
  );
  assert.match(snPlaying, /class="spa-key spa-sn-dock-key spa-sn-mode-key is-on"/);
  assert.match(snPlaying, /data-act="toggle-dpad" aria-pressed="true"/);
  assert.match(snPlaying, /data-act="pause"/);
  assert.deepEqual(actOrder(snPlaying), ['restart', 'toggle-dpad', 'pause']);

  for (const html of [h2048, ms, fc, sd, sp, ws, tt, sn, snPlaying]) {
    assert.doesNotMatch(html, /spa-dock-spacer/, 'no toolbar may reintroduce a spacer hole');
  }
});

test('each game stylesheet owns an equal full-width row without a tray', () => {
  const cases = [
    ['games/2048/styles/2048.css', /\.spa-2048-actions\s*\{[^}]*display:\s*grid;[^}]*repeat\(2[^}]*gap:\s*8px/],
    ['games/minesweeper/styles/minesweeper.css', /\.spa-ms-actions\s*\{[^}]*display:\s*grid;[^}]*repeat\(3[^}]*gap:\s*6px/],
    ['games/minesweeper/styles/minesweeper.css', /\.spa-ms-difficulties\s*\{[^}]*display:\s*grid;[^}]*repeat\(6[^}]*gap:\s*4px/],
    ['games/freecell/styles/freecell.css', /\.spa-fc-actions\s*\{[^}]*display:\s*grid;[^}]*repeat\(4[^}]*gap:\s*6px/],
    ['games/sudoku/styles/sudoku.css', /\.spa-sd-actions\s*\{[^}]*display:\s*grid;[^}]*repeat\(5[^}]*gap:\s*5px/],
    ['games/spider/styles/spider.css', /\.spa-sp-actions\s*\{[^}]*display:\s*grid;[^}]*repeat\(6[^}]*gap:\s*4px/],
    ['games/watersort/styles/watersort.css', /\.spa-ws-actions\s*\{[^}]*display:\s*grid;[^}]*repeat\(4[^}]*gap:\s*6px/],
    ['games/snake/styles/snake.css', /\.spa-sn-dock\s*\{[^}]*display:\s*grid;[^}]*repeat\(4[^}]*gap:\s*6px/],
    ['games/tetris/styles/tetris.css', /\.spa-tt-sys-row\s*\{[^}]*display:\s*grid;[^}]*repeat\(2/],
  ];
  for (const [file, pattern] of cases) {
    assert.match(read(file), pattern, file);
  }
  // The one-off red 智能 label is gone so FreeCell and Spider share one face.
  assert.doesNotMatch(read('games/freecell/styles/freecell.css'), /\.spa-fc-mode-btn/);
  // No game re-declares the old 36px vertical icon frames for these keys.
  assert.doesNotMatch(read('games/spider/styles/spider.css'), /\.spa-sp-btn svg/);
  assert.doesNotMatch(read('games/2048/styles/2048.css'), /\.spa-2048-actions \.spa-btn/);
});

test('Mahjong joins 方案 4 only in dark mode, leaving the day cartridge alone', () => {
  const css = read('games/mahjong/styles/mahjong.css');
  const darkBar = css.match(
    /\.spa-root\[data-theme="dark"\]:not\(\[data-theme-pref="tavern"\]\) \.spa-mj-status-bar,?[\s\S]*?\{([^}]*)\}/,
  )?.[1] || '';
  assert.match(darkBar, /background:\s*var\(--spa-dock-bg\)/);
  assert.match(darkBar, /border:\s*2px solid var\(--spa-border\)/);
  assert.match(darkBar, /box-shadow:\s*var\(--spa-shadow-card\)/);

  const darkMini = css.match(
    /\.spa-root\[data-theme="dark"\]:not\(\[data-theme-pref="tavern"\]\) \.spa-mj-mini-btn,?[\s\S]*?\{([^}]*)\}/,
  )?.[1] || '';
  assert.match(darkMini, /background:\s*var\(--spa-key-bg\)/);
  assert.match(darkMini, /box-shadow:\s*var\(--spa-key-shadow\)/);

  const darkOn = css.match(
    /\.spa-root\[data-theme="dark"\]:not\(\[data-theme-pref="tavern"\]\) \.spa-mj-mini-btn-on,?[\s\S]*?\{([^}]*)\}/,
  )?.[1] || '';
  assert.match(darkOn, /background:\s*var\(--spa-key-on-bg\)/);

  const darkWarn = css.match(
    /\.spa-root\[data-theme="dark"\]:not\(\[data-theme-pref="tavern"\]\) \.spa-mj-mini-btn-warn,?[\s\S]*?\{([^}]*)\}/,
  )?.[1] || '';
  assert.match(darkWarn, /background:\s*var\(--spa-key-warn-bg\)/);

  // The pre-existing day rule keeps the classic surface and hard shadow.
  assert.match(css, /\.spa-mj-status-bar\s*\{\s*background:\s*var\(--spa-surface\)/);
  assert.match(css, /\.spa-mj-mini-btn\s*\{[^}]*background:\s*var\(--spa-surface-2\)/);
});

test('Minesweeper renders six equal difficulty keys over three equal action keys', () => {
  const html = renderMinesweeperMarkup(
    createInitialMinesweeperState({ difficulty: 'beginner', seed: 1 }),
    { resetArmed: false, difficultyArmed: null },
  );
  assert.equal(
    (html.match(/data-difficulty="beginner"/g) || []).length,
    1,
    'only one beginner difficulty key exists in the whole panel',
  );
  assert.equal(
    (html.match(/class="spa-ms-difficulties spa-dock"/g) || []).length,
    1,
    'one six-key difficulty dock row exists',
  );
  assert.equal(
    (html.match(/class="spa-ms-actions spa-dock"/g) || []).length,
    1,
    'one three-key operation dock row exists',
  );
  const diff = html.indexOf('class="spa-ms-difficulties spa-dock"');
  const actions = html.indexOf('class="spa-ms-actions spa-dock"');
  const pill = html.indexOf('data-difficulty="beginner"');
  const reset = html.indexOf('data-act="reset"');
  const dig = html.indexOf('data-act="mode" data-mode="dig"');
  const flag = html.indexOf('data-act="mode" data-mode="flag"');
  assert.ok(diff >= 0 && actions > diff, 'difficulty row sits above the operation row');
  assert.ok(pill > diff && pill < actions, 'all six difficulty keys stay on the upper row');
  assert.ok(reset > actions && dig > reset && flag > dig, 'reset | dig | flag fill the lower row');
});

test('game keys outrank the shared base key without :where()', () => {
  const cases = [
    {
      file: 'games/spider/styles/spider.css',
      selector: '.spa-root .spa-dock .spa-sp-mode',
      bodies: [/padding:\s*0 4px/, /padding:\s*0 2px/, /font-size:\s*9\.5px/],
    },
    {
      file: 'games/spider/styles/spider.css',
      selector: '.spa-root .spa-dock .spa-sp-btn',
      bodies: [/height:\s*32px/, /padding:\s*0 3px/, /font-size:\s*10\.5px/],
    },
    {
      file: 'games/tetris/styles/tetris.css',
      selector: '.spa-root .spa-dock .spa-tt-sys-btn',
      bodies: [/height:\s*30px/, /padding:\s*0 3px/, /font-size:\s*9\.5px/],
    },
    {
      file: 'games/sudoku/styles/sudoku.css',
      selector: '.spa-root .spa-dock .spa-sd-action',
      bodies: [/padding:\s*0 5px/],
    },
    {
      file: 'games/minesweeper/styles/minesweeper.css',
      selector: '.spa-root .spa-dock .spa-ms-diff',
      bodies: [/height:\s*30px/, /padding:\s*0 2px/, /font-size:\s*10\.5px/],
    },
  ];

  for (const { file, selector, bodies } of cases) {
    const css = read(file);
    assert.doesNotMatch(css, /:where\(/, `${file} keeps old-WebView compatibility`);
    const rules = ruleBodies(css, selector);
    assert.ok(rules.length >= 1, `${file} declares ${selector}`);
    const joined = rules.join('\n');
    for (const body of bodies) assert.match(joined, body, `${file} ${selector}`);
  }

  // The shared base rule stays at (0,3,0); game sheets load after style.css,
  // so their equally-specific overrides win in every WebView.
  const style = read('style.css');
  assert.match(style, /\.spa-root \.spa-dock \.spa-key\s*\{/);
  const index = read('index.js');
  const baseAt = index.indexOf("ensureStylesheet('./style.css'");
  for (const { file } of cases) {
    const rel = `./${file}`;
    assert.ok(index.indexOf(rel) > baseAt, `${file} loads after style.css`);
  }
});

test('Mahjong dark G3 keeps active/warn hover colours and native compact sizes', () => {
  const css = read('games/mahjong/styles/mahjong.css');

  // Hover repaint must never hit the red 听/开 key, the amber restart key or
  // any disabled key, so their active faces survive pointer hover.
  assert.match(
    css,
    /\.spa-mj-mini-btn:hover:not\(:disabled\):not\(\.spa-mj-mini-btn-on\):not\(\.spa-mj-mini-btn-warn\)/,
    'generic dark hover excludes on/warn/disabled keys',
  );
  const darkOn = ruleBodies(
    css,
    '.spa-root[data-theme="dark"]:not([data-theme-pref="tavern"]) .spa-mj-mini-btn-on',
  ).join('\n');
  const darkWarn = ruleBodies(
    css,
    '.spa-root[data-theme="dark"]:not([data-theme-pref="tavern"]) .spa-mj-mini-btn-warn',
  ).join('\n');
  assert.match(darkOn, /background:\s*var\(--spa-key-on-bg\)/);
  assert.match(darkWarn, /background:\s*var\(--spa-key-warn-bg\)/);

  // The dark patch only recolours chrome: no baked-in 28px frame may flatten
  // the 380px portrait and landscape rail measurements.
  const darkMini = ruleBodies(
    css,
    '.spa-root[data-theme="dark"]:not([data-theme-pref="tavern"]) .spa-mj-mini-btn',
  ).join('\n');
  assert.doesNotMatch(darkMini, /(?:min-)?height\s*:/, 'no hard dark height');
  assert.doesNotMatch(darkMini, /padding\s*:/, 'no hard dark padding');

  const narrow = css.match(
    /@media \(max-width: 380px\)\s*\{[\s\S]*?\.spa-mj-mini-btn\s*\{([^}]*)\}/,
  )?.[1] || '';
  assert.match(narrow, /min-height:\s*24px/);
  assert.match(narrow, /padding:\s*1px 2px/);
  assert.match(narrow, /font-size:\s*8px/);

  const landscape = ruleBodies(css, '.spa-mj-ls-top .spa-mj-mini-btn').join('\n');
  assert.match(landscape, /min-height:\s*21px/);
  assert.match(landscape, /font-size:\s*10px/);
});
