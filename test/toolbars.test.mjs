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
const { renderModeBar: renderSnakeModeBar } = await import('../games/snake/ui.js');

function actOrder(html) {
  return [...html.matchAll(/data-(?:tt-)?act="([^"]+)"/g)].map((match) => match[1]);
}

function ruleBodies(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...css.matchAll(new RegExp(`${escaped}[^{}]*\\{([^}]*)\\}`, 'g'))].map(
    (match) => match[1],
  );
}

test('style.css ships the 方案 4 dark dock tokens and untouched flat day keys', () => {
  const css = read('style.css');
  assert.match(css, /--spa-dock-bg:\s*#322f2c/);
  assert.match(css, /--spa-key-bg:\s*#1e1d22/);
  assert.match(css, /--spa-key-border:\s*#59524a/);
  assert.match(css, /--spa-key-border-top:\s*#756c61/);
  assert.match(css, /--spa-key-fg:\s*#f4efe4/);
  assert.match(css, /--spa-key-shadow:\s*0 2\.5px 0 #0c0b0e/);
  assert.match(css, /--spa-key-on-bg:\s*#b8293d/);
  assert.match(css, /--spa-key-on-shadow:\s*0 2\.5px 0 #1f0509/);
  assert.match(css, /--spa-key-soft-bg:\s*#452028/);
  assert.match(css, /--spa-key-warn-bg:\s*#42341a/);

  const baseKey = css.match(/\.spa-root \.spa-dock \.spa-key\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(baseKey, /height:\s*28px/);
  assert.match(baseKey, /border-radius:\s*5px/);
  assert.match(baseKey, /background:\s*var\(--spa-key-bg\)/);
  assert.match(baseKey, /box-shadow:\s*var\(--spa-key-shadow\)/);
  assert.match(baseKey, /font-size:\s*10px/);

  const dock = css.match(/\n\.spa-dock\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(dock, /border:\s*2px solid var\(--spa-border\)/);
  assert.match(dock, /border-radius:\s*8px/);
  assert.match(dock, /padding:\s*4px 5px 5px/);
  assert.match(dock, /background:\s*var\(--spa-dock-bg\)/);
  assert.match(dock, /box-shadow:\s*var\(--spa-shadow-card\)/);

  const light = css.match(/\.spa-root\[data-theme="light"\],[\s\S]*?\n\}/)?.[0] || '';
  assert.match(light, /--spa-dock-bg:\s*var\(--spa-surface\)/);
  assert.match(light, /--spa-key-bg:\s*var\(--spa-surface-2\)/);
  assert.match(light, /--spa-key-border:\s*var\(--spa-border-muted\)/);
  assert.match(light, /--spa-key-fg:\s*var\(--spa-text\)/);
  assert.match(light, /--spa-key-shadow:\s*0 1px 0 var\(--spa-border-muted\)/);
  assert.match(light, /--spa-key-on-bg:\s*var\(--spa-accent\)/);
  assert.match(light, /--spa-key-warn-bg:\s*var\(--spa-warn-bg\)/);
  assert.ok(
    (css.match(/--spa-dock-bg:\s*var\(--spa-surface\)/g) || []).length >= 3,
    'explicit light, auto light and tavern light all keep the day dock mapping',
  );

  // Flat cartridge hardware: no gradients anywhere in the dock/key system.
  const keyRules = [
    ...css.matchAll(/\.spa-root \.spa-dock \.spa-key[^{]*\{([^}]*)\}/g),
  ].map((match) => match[1]).join('\n');
  assert.doesNotMatch(dock + keyRules, /gradient/i);
  assert.doesNotMatch(dock + keyRules, /all:\s*initial/);

  // Tavern keeps consuming the live host palette via color-mix, not fixed hex.
  const tavern = css.match(/\.spa-root\[data-theme-pref="tavern"\]\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(tavern, /--spa-dock-bg:\s*color-mix\(/);
  assert.match(tavern, /--spa-key-bg:\s*var\(--spa-bg\)/);
  assert.match(tavern, /--spa-key-shadow:\s*0 2\.5px 0 color-mix\(/);
});

test('every game toolbar is a shared dock with reset keys left and undo last', async () => {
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
  assert.match(ms, /class="spa-ms-actions spa-dock"/);
  const msActs = actOrder(ms);
  assert.equal(msActs[0], 'reset');
  assert.deepEqual(msActs.slice(1), [
    'difficulty', 'difficulty', 'difficulty', 'difficulty', 'difficulty', 'difficulty',
    'mode', 'mode',
  ]);
  assert.ok(ms.indexOf('data-act="reset"') < ms.indexOf('data-act="difficulty"'));
  assert.ok(ms.indexOf('data-act="difficulty"') < ms.indexOf('data-act="mode"'));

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

  const sn = renderSnakeModeBar({ status: 'ready', mode: 'classic', queue: [] }, {});
  assert.match(sn, /class="spa-sn-modes spa-dock"/);
  assert.ok(sn.indexOf('data-mode="classic"') < sn.indexOf('data-mode="wrap"'));
});

test('each game stylesheet hands button chrome to the shared micro keys', () => {
  const cases = [
    ['games/2048/styles/2048.css', /\.spa-2048-actions\s*\{[^}]*display:\s*flex/],
    ['games/minesweeper/styles/minesweeper.css', /\.spa-ms-actions\s*\{[^}]*display:\s*flex/],
    ['games/freecell/styles/freecell.css', /\.spa-fc-actions\s*\{[^}]*display:\s*flex/],
    ['games/sudoku/styles/sudoku.css', /\.spa-sd-actions\s*\{[^}]*display:\s*flex/],
    ['games/spider/styles/spider.css', /\.spa-sp-actions\s*\{[^}]*display:\s*flex/],
    ['games/watersort/styles/watersort.css', /\.spa-ws-actions\s*\{[^}]*display:\s*grid/],
    ['games/snake/styles/snake.css', /\.spa-sn-modes\s*\{[^}]*display:\s*inline-flex/],
  ];
  for (const [file, pattern] of cases) {
    assert.match(read(file), pattern, file);
  }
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

test('Minesweeper renders one difficulty key row, inside the dock', () => {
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
    (html.match(/class="spa-ms-difficulties"/g) || []).length,
    1,
    'only one difficulty group exists',
  );
  const dock = html.indexOf('class="spa-ms-actions spa-dock"');
  const pill = html.indexOf('data-difficulty="beginner"');
  const mode = html.indexOf('class="spa-ms-mode"');
  assert.ok(dock >= 0, 'shared dock exists');
  assert.ok(pill > dock, 'difficulty key lives inside the dock, not above the HUD');
  assert.ok(pill < mode, 'difficulty row stays between reset and mode keys');
});

test('narrow game dock keys outrank the shared base key without :where()', () => {
  const cases = [
    {
      file: 'games/spider/styles/spider.css',
      selector: '.spa-root .spa-dock .spa-sp-mode',
      bodies: [/padding:\s*0 4px/, /padding:\s*0 2px/, /font-size:\s*9\.5px/],
    },
    {
      file: 'games/tetris/styles/tetris.css',
      selector: '.spa-root .spa-dock .spa-tt-sys-btn',
      bodies: [/padding:\s*0 4px/, /font-size:\s*9\.5px/],
    },
    {
      file: 'games/sudoku/styles/sudoku.css',
      selector: '.spa-root .spa-dock .spa-sd-action',
      bodies: [/padding:\s*0 7px/, /min-height:\s*31px/, /font-size:\s*10\.5px/],
    },
    {
      file: 'games/minesweeper/styles/minesweeper.css',
      selector: '.spa-root .spa-dock .spa-ms-diff',
      bodies: [/padding:\s*0 4px/, /font-size:\s*9\.5px/],
    },
    {
      file: 'games/freecell/styles/freecell.css',
      selector: '.spa-root .spa-dock .spa-fc-mode-btn',
      bodies: [/color:\s*var\(--spa-accent\)/],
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
