// Run with PLAYWRIGHT_MODULE and CHROMIUM_PATH as for shell.browser.mjs.
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { newGame } from '../games/monopoly/engine/core.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const output = new URL('../.audit-tmp/', import.meta.url);
await fs.mkdir(output, { recursive: true });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(5000);
  const errors = [],
    modules = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.location().url + ' ' + m.text());
  });
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e);
  });
  await page.route('**/*', async (route) => {
    const { origin, pathname, search } = new URL(route.request().url());
    assert.equal(origin, 'https://trip.test');
    if (pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
      <link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/games/monopoly/styles/monopoly.css">
      <body class="spa-root" data-theme="dark" style="margin:0;height:100dvh;transform:translateZ(0);background:var(--spa-bg)">
      <div class="spa-shell" data-game="monopoly"><div class="spa-header">大富翁</div><div class="spa-body"></div></div>
      <script type="module">
      import {monopolyGame} from '/games/monopoly/index.js?beta';
      import {createStorageManager} from '/shell/storage.js?beta';
      const storage=createStorageManager({backend:localStorage});
      window.state=()=>storage.getGameData('monopoly');
      window.mount=(save)=>{
        window.inst?.destroy({skipPersist:true});
        if(save&&!monopolyGame.validateState(save))throw Error('Invalid fixture');
        if(save)storage.setGameData('monopoly',save,{immediate:true});
        window.inst=monopolyGame.mount({container:document.querySelector('.spa-body'),storage,getPrefs:()=>storage.getPrefs()});
      };window.mount();</script>`,
      });
    if (pathname === '/favicon.ico') return route.fulfill({ status: 204 });
    assert.match(pathname, /^\/(?:style\.css|(?:games\/monopoly|shell|vendor)\/[\w/-]+\.(?:m?js|css))$/);
    const css = pathname.endsWith('.css');
    if (!css) modules.push(pathname + search);
    await route.fulfill({
      contentType: css ? 'text/css' : 'text/javascript',
      body: await fs.readFile(new URL('..' + pathname, import.meta.url)),
    });
  });
  const loc = (a, v) => page.locator(`[data-mp="${a}"]` + (v === undefined ? '' : `[data-value="${v}"]`));
  const tap = (a, v) => loc(a, v).first().tap();
  const save = () => page.evaluate(() => state());
  async function check(label) {
    assert.deepEqual(errors, [], label);
    const issues = await page.evaluate(() => {
      const shell = document.querySelector('.spa-shell'),
        mask = shell.querySelector('.mp-mask');
      const result = [];
      if (!!mask !== shell.classList.contains('spa-shell-modal-open')) result.push('modal-class');
      if (mask && (mask.clientHeight < shell.clientHeight - 2 || mask.clientWidth < shell.clientWidth - 2))
        result.push('mask-size');
      for (const el of shell.querySelectorAll(
        '.mp-scroll>*,.mp-sheet,.mp-dock,.mp-hud,.mp-head,.mp-players,.mp-pl,.mp-key'
      )) {
        if (el.scrollWidth > el.clientWidth + 2) result.push('width ' + el.className + ' ' + el.innerText);
        if (el.matches('.mp-scroll>*') && getComputedStyle(el).flexShrink !== '0') result.push('shrink');
        if (el.matches('button') && el.clientHeight < 20) result.push('short ' + el.innerText);
      }
      if (/\d+\.\d+|NaN|undefined|\p{Extended_Pictographic}/u.test(shell.innerText)) result.push('format');
      return result;
    });
    assert.deepEqual(issues, [], label);
  }
  async function shot(label) {
    await page.waitForTimeout(270);
    await page.screenshot({ path: fileURLToPath(new URL('monopoly-' + label + '.png', output)) });
    await check(label);
  }
  await page.goto('https://trip.test/');
  await page.waitForSelector('.mp-sheet');
  assert.ok(modules.every((m) => m.endsWith('?beta')) && modules.some((m) => m.includes('panzoom.mjs')));
  await shot('rules');
  await tap('close');
  await shot('setup');
  await tap('start');
  await shot('dark');
  const world = page.locator('.mp-world');
  const transform = () => world.evaluate((el) => el.style.transform);
  const scale = () => world.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  await world.evaluate((el) => (window.first = el));
  const initial = await transform();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await touch('touchStart', [[155, 390]]);
  await touch('touchMove', [[185, 410]]);
  await touch('touchMove', [[221, 440]]);
  await touch('touchEnd', []);
  await page.waitForTimeout(320);
  assert.notEqual(await transform(), initial);
  const before = await scale();
  await touch('touchStart', [
    [120, 370],
    [220, 370],
  ]);
  await touch('touchMove', [
    [65, 370],
    [275, 370],
  ]);
  await touch('touchEnd', []);
  await page.waitForTimeout(120);
  assert.ok((await scale()) > before);
  const enlarged = await scale();
  await page.mouse.move(180, 395);
  await page.mouse.wheel(0, 90);
  await page.waitForTimeout(120);
  assert.ok((await scale()) < enlarged);
  const zoomed = await transform();
  await page.locator('.mp-mini').tap();
  await page.waitForTimeout(300);
  assert.notEqual(await transform(), zoomed);
  await tap('overview');
  await shot('taiwan');
  assert.ok((await scale()) < 0.4);
  await tap('follow');
  await page.waitForTimeout(310);
  await tap('open', 'stocks');
  await tap('trade', '0,0');
  assert.equal((await save()).players[0].shares[0], 10);
  await page.evaluate(() => (document.body.dataset.theme = 'light'));
  await shot('stocks');
  await tap('trade', '0,1');
  await tap('close');
  await shot('light');
  await tap('open', 'hand');
  await tap('pick', '遥控骰子');
  await shot('hand');
  await tap('use');
  await tap('fire', 1);
  assert.equal((await save()).players[0].control, 1);
  await tap('roll');
  await loc('buy').waitFor();
  await shot('buy');
  assert.equal((await save()).players[0].pos, 1);
  assert.ok(await world.evaluate((el) => el === window.first));
  await tap('buy');
  assert.equal((await save()).plots[1].owner, 0);
  await page.evaluate(() => inst.unmount());
  await page.reload();
  await page.waitForFunction(() => window.state?.()?.plots[1]?.owner === 0);
  // Reject bad fixtures explicitly so they cannot silently open a new map.
  const load = async (s) => page.evaluate((s) => mount(s), s);
  const game = newGame({}, 1);
  game.spirits = {};
  game.players[0].pos = 1;
  game.players[0].prev = 0;
  game.plots[1] = { owner: 0, level: 0, type: 'land', closed: 0, loan: 0 };
  game.phase = 'offer';
  await load(game);
  await tap('buy');
  assert.equal((await save()).plots[1].level, 1);
  game.phase = 'ready';
  game.players[0].pos = 14;
  game.players[0].prev = 13;
  await load(game);
  await tap('open', 'hand');
  await tap('pick', '请神卡');
  await tap('use');
  assert.equal((await save()).players[0].days, 5);
  await tap('roll');
  await loc('step').first().waitFor();
  await shot('fork');
  assert.equal(await loc('step').count(), 2);
  const steps = (await save()).left;
  await page.evaluate(() => inst.unmount());
  await page.reload();
  await loc('step', 15).waitFor();
  assert.equal((await save()).left, steps);
  await tap('step', 15);
  await page.waitForFunction(() => state().players[0].pos === 15);
  game.players[0].pos = 66;
  game.players[0].prev = 65;
  game.phase = 'bank';
  game.left = 2;
  await load(game);
  await tap('bank', 1000);
  await shot('bank');
  assert.equal((await save()).players[0].bank, 11000);
  await tap('bank', -1000);
  assert.equal((await save()).players[0].bank, 10000);
  for (const map of ['gba', 'china']) {
    const g = newGame({ map }, 45);
    await load(g);
    await tap('overview');
    await shot(map);
    assert.equal(await loc('tile').count(), map === 'gba' ? 118 : 148);
  }
  // Reload at facility checkpoints to drive the same UI used after a suspended turn.
  const trip = newGame({map:'china'}, 101);
  trip.phase = 'travel';
  trip.spirits = {};
  await load(trip);
  await tap('travel', 122);
  assert.equal((await save()).players[0].pos,122);
  const shopping = newGame({}, 101);
  shopping.players[0].pos = 5;
  shopping.players[0].prev = 4;
  shopping.phase = 'shop';
  await load(shopping);
  await tap('shop', '红卡');
  assert.equal((await save()).players[0].points,20);
  assert.ok(await loc('shop', '红卡').isDisabled());
  shopping.phase='ready';
  shopping.players[0].hand=['红卡'];
  await load(shopping);
  await tap('open','hand');
  await tap('pick','红卡');
  await tap('use');
  await tap('fire',2);
  assert.equal((await save()).market[2].trend,3);
  await tap('open','more');
  await tap('open','setup');
  await tap('config','map,gba');
  await tap('config','mode,goal');
  await tap('config','target,300000');
  await tap('start');
  assert.equal((await save()).map,'taiwan');
  await tap('new');
  assert.equal((await save()).target,300000);
  assert.equal((await save()).map,'gba');
  await page.evaluate(() => (document.body.dataset.theme = 'dark'));
  const showcase = newGame({ map: 'china' }, 42);
  showcase.players[0].pos = 103;
  showcase.players[0].prev = 102;
  showcase.spirits = {};
  [98, 100, 101, 102, 110, 105, 106, 107, 130, 131, 132, 133].forEach((id, i) => {
    showcase.plots[id] = { owner: i % 4, level: i % 6, type: 'land', loan: 0, closed: 0 };
  });
  await load(showcase);
  await shot('buildings');
  await loc('tile', 105).locator('text').first().tap();
  await loc('block').waitFor();
  await tap('block');
  assert.equal((await save()).traps[105], '路障');
  await page.setViewportSize({ width: 360, height: 510 });
  await tap('open', 'rules');
  await check('short');
  await tap('close');
  await page.evaluate(()=>{document.body.dataset.themePref='tavern';document.body.dataset.theme='light';});
  await check('tavern');
  await page.evaluate(() => {
    inst.destroy({ skipPersist: true });
    inst.unmount();
  });
  assert.equal(await page.locator('.spa-mp,.spa-shell-modal-open').count(), 0);
  assert.deepEqual(errors, []);
  console.log('Monopoly Chromium regression passed');
} finally {
  await browser.close();
}
