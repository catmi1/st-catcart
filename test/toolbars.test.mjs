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
  assert.match(baseKey, /height:\s*32px/);
  assert.match(baseKey, /min-height:\s*32px/);
  assert.match(baseKey, /border:\s*1px solid var\(--spa-key-border\)/);
  assert.match(baseKey, /border-radius:\s*6px/);
  assert.match(baseKey, /background:\s*var\(--spa-key-bg\)/);
  assert.match(baseKey, /color:\s*var\(--spa-key-fg\)/);
  assert.match(baseKey, /box-shadow:\s*0 1px 0 var\(--spa-key-border\)/);
  assert.match(baseKey, /font-size:\s*11\.5px/);
  assert.match(baseKey, /font-weight:\s*500/);
  assert.match(baseKey, /letter-spacing:\s*0\.015em/);
  assert.doesNotMatch(baseKey, /font-weight:\s*800/);
  assert.doesNotMatch(baseKey, /gradient/i);
  assert.doesNotMatch(baseKey, /all:\s*initial/);

  const active = css.match(
    /\.spa-root \.spa-dock \.spa-key\.is-on,\n\.spa-root \.spa-dock \.spa-key\.is-active\s*\{([^}]*)\}/,
  )?.[1] || '';
  assert.match(active, /background:\s*var\(--spa-accent\)/);
  assert.match(active, /border-color:\s*var\(--spa-accent-border\)/);
  assert.match(active, /color:\s*var\(--spa-accent-fg\)/);
  assert.match(active, /box-shadow:\s*var\(--spa-shadow-accent\)/);
  assert.match(active, /font-weight:\s*600/);

  // Hover may brighten a resting key, but never repaint the crimson active face.
  const activeHover = css.match(
    /\.spa-root \.spa-dock \.spa-key\.is-on:hover:not\(:disabled\),\n\.spa-root \.spa-dock \.spa-key\.is-active:hover:not\(:disabled\)\s*\{([^}]*)\}/,
  )?.[1] || '';
  assert.match(activeHover, /background:\s*var\(--spa-accent\)/);
  assert.match(activeHover, /color:\s*var\(--spa-accent-fg\)/);

  const soft = ruleBodies(css, '.spa-root .spa-dock .spa-key.is-soft').join('\n');
  assert.match(soft, /background:\s*var\(--spa-key-soft-bg\)/);
  assert.match(soft, /border:\s*1\.5px solid var\(--spa-key-soft-border\)/);
  assert.match(soft, /color:\s*var\(--spa-key-soft-fg\)/);
  assert.match(soft, /font-weight:\s*500/);

  const armed = css.match(
    /\.spa-root \.spa-dock \.spa-key\.is-warn,\n\.spa-root \.spa-dock \.spa-key\.is-armed\s*\{([^}]*)\}/,
  )?.[1] || '';
  assert.match(armed, /background:\s*var\(--spa-warn-bg\)/);
  assert.match(armed, /border-color:\s*var\(--spa-warn-border\)/);
  assert.match(armed, /color:\s*var\(--spa-warn\)/);
  assert.match(armed, /box-shadow:\s*0 1px 0 var\(--spa-warn-border\)/);
  assert.match(armed, /font-weight:\s*600/);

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
  assert.deepEqual(actOrder(fc), ['new', 'replay', 'mode', 'mode', 'hint', 'undo']);
  assert.match(fc, /class="spa-fc-mode" role="group" aria-label="智能或点选模式"/);
  assert.match(fc, /spa-fc-mode-btn is-active is-soft" data-act="mode" data-mode="smart"/);
  assert.match(fc, /class="spa-fc-mode-btn" data-act="mode" data-mode="manual"/);
  const fcManual = renderFreecellActions({ status: 'playing', undoStack: [], mode: 'manual' });
  assert.match(fcManual, /spa-fc-mode-btn is-active is-soft" data-act="mode" data-mode="manual"/);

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
  assert.match(sp, /spa-sp-mode-btn is-soft/, 'the Spider mode key uses the soft pink face');
  const spManual = renderSpiderActions(
    { interaction: 'manual', undoStack: [] },
    { replayArmed: false, newArmed: false, landscape: false },
  );
  assert.match(spManual, /spa-sp-mode-btn is-soft/, 'the soft face survives the 点选 state');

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
    2,
    'the boundary switch is one nested two-option well',
  );
  assert.match(sn, /class="spa-sn-mode-seg" role="group" aria-label="边界模式"/);
  assert.match(sn, /spa-sn-mode-opt is-active is-soft" data-mode="classic"/);
  assert.match(sn, /class="spa-sn-mode-opt" data-mode="wrap"/);
  assert.deepEqual(actOrder(sn), ['restart', 'toggle-dpad', 'start']);

  const snPlaying = renderSnakeDock(
    { status: 'playing', mode: 'wrap', queue: [], dpadCollapsed: true },
    {},
  );
  assert.match(snPlaying, /spa-sn-mode-opt is-active is-on" data-mode="wrap"/);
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
    ['games/minesweeper/styles/minesweeper.css', /\.spa-ms-actions\s*\{[^}]*display:\s*flex;[^}]*align-items:\s*stretch;[^}]*gap:\s*6px/],
    ['games/minesweeper/styles/minesweeper.css', /\.spa-ms-difficulties\s*\{[^}]*display:\s*grid;[^}]*repeat\(6[^}]*gap:\s*4px/],
    ['games/freecell/styles/freecell.css', /\.spa-fc-actions\s*\{[^}]*display:\s*flex;[^}]*align-items:\s*stretch;[^}]*gap:\s*5px/],
    ['games/sudoku/styles/sudoku.css', /\.spa-sd-actions\s*\{[^}]*display:\s*grid;[^}]*repeat\(5[^}]*gap:\s*5px/],
    ['games/spider/styles/spider.css', /\.spa-sp-actions\s*\{[^}]*display:\s*grid;[^}]*repeat\(6[^}]*gap:\s*4px/],
    ['games/watersort/styles/watersort.css', /\.spa-ws-actions\s*\{[^}]*display:\s*grid;[^}]*repeat\(4[^}]*gap:\s*6px/],
    ['games/snake/styles/snake.css', /\.spa-sn-dock\s*\{[^}]*display:\s*flex;[^}]*align-items:\s*stretch;[^}]*gap:\s*4px/],
    ['games/tetris/styles/tetris.css', /\.spa-tt-sys-row\s*\{[^}]*display:\s*grid;[^}]*repeat\(2/],
  ];
  for (const [file, pattern] of cases) {
    assert.match(read(file), pattern, file);
  }
  // Both card-mode controls moved into a nested segmented well: the wrapper
  // supplies the frame, and only the active option takes the soft/accent face.
  const freecellCss = read('games/freecell/styles/freecell.css');
  const spiderCss = read('games/spider/styles/spider.css');
  assert.match(freecellCss, /\.spa-fc-mode\s*\{[^}]*flex:\s*1 1 0;[^}]*height:\s*32px;[^}]*display:\s*grid;[^}]*grid-template-columns:\s*1fr 1fr/);
  assert.match(freecellCss, /\.spa-fc-mode-btn\.is-active[\s\S]*?var\(--spa-key-soft-bg\)/);
  assert.match(spiderCss, /\.spa-sp-modes\s*\{[^}]*display:\s*grid;[^}]*repeat\(3/);
  assert.match(spiderCss, /\.spa-sp-mode\.is-active\s*\{[^}]*var\(--spa-accent\)/);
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

test('Minesweeper renders six equal difficulty keys over reset + segmented mode', () => {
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
    'one operation dock row exists',
  );
  assert.equal(
    (html.match(/class="spa-ms-mode"/g) || []).length,
    1,
    'dig/flag share ONE nested segmented frame',
  );
  const diff = html.indexOf('class="spa-ms-difficulties spa-dock"');
  const actions = html.indexOf('class="spa-ms-actions spa-dock"');
  const pill = html.indexOf('data-difficulty="beginner"');
  const reset = html.indexOf('data-act="reset"');
  const mode = html.indexOf('class="spa-ms-mode"');
  const dig = html.indexOf('data-act="mode" data-mode="dig"');
  const flag = html.indexOf('data-act="mode" data-mode="flag"');
  assert.ok(diff >= 0 && actions > diff, 'difficulty row sits above the operation row');
  assert.ok(pill > diff && pill < actions, 'all six difficulty keys stay on the upper row');
  assert.ok(
    reset > actions && mode > reset && dig > mode && flag > dig,
    'reset sits left of the nested dig | flag frame',
  );
  assert.ok(
    html.indexOf('aria-label="重新开始"') > actions && html.indexOf('aria-label="挖雷或插旗模式"') > mode,
    'reset and the segmented frame carry their own aria labels',
  );
  assert.match(
    html,
    /class="spa-ms-mode-btn is-active" data-act="mode" data-mode="dig" aria-pressed="true"/,
    'dig is the default active mode',
  );
  assert.match(
    html,
    /class="spa-ms-mode-btn " data-act="mode" data-mode="flag" aria-pressed="false"/,
    'flag starts inactive and unpressed',
  );

  const flagged = renderMinesweeperMarkup(
    createInitialMinesweeperState({ difficulty: 'beginner', mode: 'flag', seed: 1 }),
    { resetArmed: false, difficultyArmed: null },
  );
  assert.match(
    flagged,
    /class="spa-ms-mode-btn is-active" data-act="mode" data-mode="flag" aria-pressed="true"/,
    'the active face follows the flag mode',
  );
  assert.match(
    flagged,
    /class="spa-ms-mode-btn " data-act="mode" data-mode="dig" aria-pressed="false"/,
  );
  // Two-character difficulty titles only, never the long preset label.
  assert.match(html, /<span>初级<\/span>/, 'the beginner key is a pure two-character title');
  assert.doesNotMatch(html, /<span>初级难度/);
});

test('game keys outrank the shared base key without :where()', () => {
  const cases = [
    {
      file: 'games/freecell/styles/freecell.css',
      selector: '.spa-root .spa-dock .spa-fc-btn',
      bodies: [/height:\s*32px/, /min-height:\s*32px/, /padding:\s*0 4px/],
    },
    {
      file: 'games/snake/styles/snake.css',
      selector: '.spa-root .spa-dock .spa-sn-dock-key',
      bodies: [/height:\s*auto/, /min-height:\s*30px/, /padding:\s*0 4px/],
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
