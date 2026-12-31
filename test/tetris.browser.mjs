// Run separately with Playwright, using only intercepted local assets.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.route('**/*', async route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== 'https://blocks.test') return route.abort();
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/games/tetris/styles/tetris.css">
      <body class="spa-root" style="margin:0;height:100vh"><main style="height:100%"></main>` });
    if (!/^\/(games\/tetris\/[\w/.]+|shell\/[\w.-]+|vendor\/[\w.-]+|style.css)$/.test(pathname)) return route.abort();
    return route.fulfill({ contentType: pathname.endsWith('.css') ? 'text/css' : 'text/javascript',
      body: await fs.readFile(new URL('..' + pathname, import.meta.url)) });
  });
  await page.goto('https://blocks.test/');
  await page.evaluate(async () => {
    const { tetrisGame } = await import('/games/tetris/index.js?mobile');
    const engine = await import(tetrisGame.engineModuleUrl);
    const ui = await import('/games/tetris/ui.js?mobile');
    const { createScheduler } = await import('/shell/scheduler.js');
    window.mount = () => {
      const saved = engine.createInitialTetrisState({ seed: 123 });
      Object.assign(saved, { level: 18, lines: 170, status: 'paused', current: { type: 'T', x: 3, y: 6, rotation: 0 } });
      if (!engine.isValidTetrisState(saved)) throw Error('Invalid fixture');
      window.gravityMs = engine.getGravityMs(saved.level);
      window.scheduler = createScheduler();
      window.writes = 0;
      window.game = tetrisGame.mount({ container: document.querySelector('main'), scheduler,
        storage: { getGameData: () => saved, setGameData: () => { writes++; } } });
      game.__test.tap('pause');
    };
    window.button = act => document.querySelector('[data-tt-act="' + act + '"]');
    window.verify = () => {
      const ref = document.createElement('div');
      ref.innerHTML = ui.renderMarkup(game.__test.getState(), { flash: game.__test.getFlash(), newArmed: game.__test.isNewArmed() });
      if (!ref.firstElementChild.isEqualNode(document.querySelector('.spa-tt'))) throw Error('Display differs from state');
    };
  });
  const metrics = await page.evaluate(() => {
    mount();
    const key = button('left');
    const board = document.querySelector('.spa-tt-board');
    const watch = new MutationObserver(() => {});
    watch.observe(document.querySelector('main'), { childList: true, subtree: true });
    const start = performance.now();
    for (let i = 0; i < 120; i++) {
      const act = ['left', 'right', 'cw', 'ccw'][i % 4];
      for (const type of ['pointerdown', 'pointerup']) button(act).dispatchEvent(new PointerEvent(type,
        { pointerId: 5, pointerType: 'touch', bubbles: true, cancelable: true }));
      void button(act).offsetHeight;
    }
    const ms = Math.round(performance.now() - start);
    const replacements = watch.takeRecords().reduce((n, r) => n + r.removedNodes.length, 0);
    watch.disconnect();
    verify();
    const kept = key.isConnected && board.isConnected;
    game.unmount();
    return { ms, replacements, kept, writes };
  });
  console.log('120 inputs', metrics);
  assert.ok(metrics.kept);
  assert.equal(metrics.replacements, 0);
  assert.equal(metrics.writes, 2); // resume and exit, no per-key writes
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await page.evaluate(() => { mount(); window.held = button('left'); });
  const client = await page.context().newCDPSession(page);
  const point = async (act, id) => {
    const r = await page.locator('[data-tt-act="' + act + '"]').boundingBox();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, id };
  };
  const touch = (type, ...touchPoints) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
  const check = async (x, y, rotation) => {
    const actual = await page.evaluate(() => {
      verify();
      const piece = game.__test.getState().current;
      return [piece.x, piece.y, piece.rotation];
    });
    assert.deepEqual(actual, [x, y, rotation]);
  };
  const left = await point('left', 1);
  const cw = await point('cw', 2);
  const g = await page.evaluate(() => window.gravityMs);
  await touch('touchStart', left);
  await check(2, 6, 0);
  await page.clock.runFor(g);
  await touch('touchStart', left, cw);
  await check(2, 7, 1);
  await touch('touchEnd', cw);
  // Hold left across DAS + first ARR repeat while falling at top speed.
  await page.clock.runFor(150);
  const afterRepeat = await page.evaluate(() => {
    verify();
    const piece = game.__test.getState().current;
    return [piece.x, piece.y, piece.rotation];
  });
  assert.ok(afterRepeat[0] < 2, `held left should repeat smoothly, got x=${afterRepeat[0]}`);
  assert.equal(afterRepeat[2], 1);
  await touch('touchEnd', left);

  // Tapping slightly inside the gap between CCW and CW still hits the nearer rotate key.
  const ccwRect = await page.locator('[data-tt-act="ccw"]').boundingBox();
  const cwRect = await page.locator('[data-tt-act="cw"]').boundingBox();
  const gapPoint = {
    x: cwRect.x - Math.max(1, (cwRect.x - (ccwRect.x + ccwRect.width)) * 0.25),
    y: cwRect.y + cwRect.height / 2,
    id: 3,
  };
  const rotBeforeGap = await page.evaluate(() => game.__test.getState().current.rotation);
  await touch('touchStart', gapPoint);
  await touch('touchEnd', gapPoint);
  const rotAfterGap = await page.evaluate(() => {
    verify();
    return game.__test.getState().current.rotation;
  });
  assert.equal(rotAfterGap, (rotBeforeGap + 1) % 4, 'gap tap near CW should trigger CW rotation');

  await page.evaluate(() => {
    for (const act of ['right', 'soft', 'flip', 'hold', 'hard', 'pause', 'pause', 'left']) {
      game.__test.tap(act);
      verify();
    }
    if (button('left') !== held) throw Error('Button replaced during lock');
    window.beforeExit = writes;
    game.unmount({ skipPersist: true });
  });
  await page.clock.runFor(200);
  assert.ok(await page.evaluate(() => writes === beforeExit && scheduler.pendingCount() === 0));
  console.log('Mobile two-finger movement, gap-tolerant rotation, drop, hold, pause and cleanup passed');
  // A valid slide 1 ms before lock buys the full adjustment window.
  await page.evaluate(() => mount());
  await page.clock.runFor(16 * g + 499);
  await check(3, 22, 0);
  await touch('touchStart', left);
  await touch('touchEnd', left);
  await check(2, 22, 0);
  await page.clock.runFor(499);
  await check(2, 22, 0);
  await page.clock.runFor(1);
  assert.deepEqual(await page.evaluate(() => {
    verify();
    const state = game.__test.getState();
    const row = state.board.at(-1).slice(2, 5);
    game.unmount();
    return row;
  }), ['T', 'T', 'T']);
  console.log('Last-millisecond slide and 500 ms lock delay passed');

  // Verify blocked rotation nudge and 120ms spawn grace after hard drop at top speed.
  await page.evaluate(async () => {
    const { tetrisGame } = await import('/games/tetris/index.js?mobile');
    const engine = await import(tetrisGame.engineModuleUrl);
    const saved = engine.createInitialTetrisState({ seed: 321 });
    saved.board = engine.emptyBoard();
    saved.level = 18;
    saved.lines = 170;
    saved.status = 'paused';
    saved.current = { type: 'I', x: 3, y: 10, rotation: 0 };
    for (let y = 9; y <= 14; y += 1) {
      for (let x = 1; x <= 8; x += 1) {
        if (y === 11) continue;
        saved.board[y][x] = 'J';
      }
    }
    window.blockedSounds = [];
    window.game = tetrisGame.mount({
      container: document.querySelector('main'),
      scheduler: window.scheduler,
      sound: { play: (k) => window.blockedSounds.push(k) },
      storage: { getGameData: () => saved, setGameData: () => {} },
    });
    game.__test.tap('pause');
  });
  await touch('touchStart', cw);
  await touch('touchEnd', cw);
  const blockedCheck = await page.evaluate(() => {
    verify();
    const st = game.__test.getState();
    game.unmount({ skipPersist: true });
    return { rot: st.current.rotation, sounds: window.blockedSounds };
  });
  assert.equal(blockedCheck.rot, 0);
  assert.ok(blockedCheck.sounds.includes('tt_blocked'));

  await page.evaluate(() => {
    mount();
    game.__test.tap('hard');
  });
  const graceStart = await page.evaluate(() => {
    verify();
    const st = game.__test.getState();
    return { y: st.current.y, grace: st.spawnGraceMs };
  });
  assert.equal(graceStart.grace, 120);
  await page.clock.runFor(100);
  const graceMid = await page.evaluate(() => {
    verify();
    const st = game.__test.getState();
    game.unmount({ skipPersist: true });
    return { y: st.current.y, grace: st.spawnGraceMs };
  });
  assert.equal(graceMid.y, graceStart.y, 'piece stays cushioned during 120ms spawn grace');
  console.log('Blocked rotation feedback and 120ms spawn grace passed');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
