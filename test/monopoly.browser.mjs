// Run with PLAYWRIGHT_MODULE and CHROMIUM_PATH as for shell.browser.mjs.
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { deck, roles, stocks } from '../games/monopoly/data/catalog.js';
import { maps, place } from '../games/monopoly/data/maps.js';
import { newGame } from '../games/monopoly/engine/core.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const output = new URL('../.audit-tmp/', import.meta.url);
await fs.mkdir(output, { recursive: true });
try {
  const page = await browser.newPage({
    viewport: { width: 360, height: 740 },
    isMobile: true,
    hasTouch: true,
  });
  page.setDefaultTimeout(9000);
  const errors = [],
    modules = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.location().url + ' ' + m.text());
  });
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e);
  });
  // Open the actual cartridge list in a separate page so the game fixture remains a first run.
  const lobby = await browser.newPage({ viewport: page.viewportSize(), isMobile: true, hasTouch: true });
  lobby.setDefaultTimeout(8000);
  await lobby.route('**/*', async (route) => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== 'https://lobby.test') return route.abort();
    if (pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body><script type="module" src="/index.js"></script></body>',
      });
    if (pathname === '/api/extensions/discover') return route.fulfill({ json: [] });
    if (pathname === '/manifest.json')
      return route.fulfill({
        contentType: 'application/json',
        body: await fs.readFile(new URL('../manifest.json', import.meta.url)),
      });
    if (!/^\/(?:index\.js|style\.css|(?:games|shell|vendor)\/[\w/-]+\.(?:m?js|css))$/.test(pathname))
      return route.abort();
    return route.fulfill({
      contentType: pathname.endsWith('.css') ? 'text/css' : 'text/javascript',
      body: await fs.readFile(new URL('..' + pathname, import.meta.url)),
    });
  });
  await lobby.goto('https://lobby.test/');
  await lobby.locator('.spa-fab').click();
  const cartridge = lobby.locator('[data-launch-game="monopoly"]');
  await cartridge.locator('.spa-game-icon svg').waitFor();
  await cartridge.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await lobby.waitForTimeout(350);
  assert.ok(
    await cartridge.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return (
        r.top > 0 &&
        r.bottom < innerHeight &&
        innerWidth === 360 &&
        [...document.querySelectorAll('.spa-game-ready')].filter((e) => {
          const b = e.getBoundingClientRect();
          return b.top > 0 && b.bottom < innerHeight;
        }).length >= 3
      );
    })
  );
  await lobby.screenshot({ path: fileURLToPath(new URL('monopoly-lobby.png', output)) });
  await lobby.close();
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
      window.mount=(save,container=document.querySelector('.spa-body'))=>{
        window.inst?.destroy({skipPersist:true});
        if(save&&!monopolyGame.validateState(save))throw Error('Invalid fixture');
        if(save)storage.setGameData('monopoly',save,{immediate:true});
        window.inst=monopolyGame.mount({container,storage,getPrefs:()=>storage.getPrefs()});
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
        '.mp-scroll>*,.mp-sheet,.mp-plates>div,.mp-good,.mp-quote,.mp-dock,.mp-hud,.mp-head,.mp-players,.mp-pl,.mp-key'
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
    if (Object.hasOwn(maps, label)) {
      await page.locator('.mp-world.mp-far').waitFor();
      await page.locator('.mp-world').evaluate((el) =>
        Promise.all(el.getAnimations().map((animation) => animation.finished))
      );
    }
    await page.screenshot({ path: fileURLToPath(new URL('monopoly-' + label + '.png', output)) });
    await check(label);
    if (Object.hasOwn(maps, label)) {
      const clashes = await page.evaluate(() => {
        const root = document.querySelector('.mp-world');
        const tiles = [
          ...root.querySelectorAll('[data-mp="tile"] > g > path:nth-child(3),.mp-rim,.mp-overdots circle'),
        ].map((t) => t.getBoundingClientRect());
        const labels = [...root.querySelectorAll('.mp-labels text')];
        return labels
          .filter((el) => {
            const rect = el.getBoundingClientRect();
            return (
              !rect.width ||
              tiles.some(
                (r) =>
                  rect.right > r.left && rect.left < r.right && rect.bottom > r.top && rect.top < r.bottom
              )
            );
          })
          .map((el) => el.textContent);
      });
      assert.deepEqual(clashes, [], label + ' labels must clear the board');
    }
  }
  async function centered(id, opening = false) {
    const metrics = await page.evaluate(
      ({ id, opening }) => {
        const stage = document.querySelector('.mp-stage').getBoundingClientRect();
        const mid = (r) => [r.left + r.width / 2, r.top + r.height / 2];
        const [x, y] = mid(stage);
        const loc = document.querySelector(`[data-mp="tile"][data-value="${state().players[id].pos}"]`);
        const [a, b] = mid(loc.querySelector('path:nth-child(3)').getBoundingClientRect());
        const pawns = [...document.querySelectorAll('[data-pawn]')]
          .sort((a, b) => a.dataset.pawn - b.dataset.pawn)
          .map((p) => {
            const r = p.getBoundingClientRect();
            const [u, v] = mid(r);
            return {
              x: u - x,
              y: v - y,
              visible:
                r.width > 20 &&
                r.height > 41 &&
                r.left >= stage.left &&
                r.right <= stage.right &&
                r.top >= stage.top &&
                r.bottom <= stage.bottom &&
                getComputedStyle(p).visibility === 'visible',
            };
          });
        return { dx: a - x, dy: b - y, pawns };
      },
      { id, opening }
    );
    assert.ok(Math.abs(metrics.dx) < 1 && Math.abs(metrics.dy) < 1, JSON.stringify(metrics));
    const pawn = metrics.pawns[id];
    assert.ok(pawn.visible && Math.abs(pawn.x) < 60 && Math.abs(pawn.y) < 52, JSON.stringify(metrics));
    if (opening) {
      assert.equal(metrics.pawns.length, 4);
      assert.ok(Math.abs(pawn.x) < 20);
      const distinctStarts = await page.evaluate(() => new Set(state().players.map((p) => p.pos)).size);
      assert.equal(distinctStarts, 4);
    }
  }
  async function street(map) {
    const visual = await page.evaluate((tiles) => {
      const world = document.querySelector('.mp-world');
      const stage = document.querySelector('.mp-stage').getBoundingClientRect();
      const marks = [...world.querySelectorAll('.mp-step')]
        .filter((el) => {
          const rect = el.querySelector('circle').getBoundingClientRect();
          return (
            rect.width > 16 &&
            rect.left > stage.left &&
            rect.right < stage.right &&
            rect.top > stage.top &&
            rect.bottom < stage.bottom
          );
        })
        .map((el) => +el.dataset.step);
      const labels = {};
      for (const tile of world.querySelectorAll('[data-mp="tile"]'))
        labels[tile.dataset.value] = tile.querySelector('.mp-street,.mp-gate text').textContent;
      const coasts = [...world.querySelectorAll('.mp-landmass > g[stroke] > path')];
      const contains = (path, x, y) => {
        const pt = path.ownerSVGElement.createSVGPoint();
        pt.x = x;
        pt.y = y;
        return path.isPointInFill(pt) || path.isPointInStroke(pt);
      };
      const leaks = tiles
        .filter((t) => {
          if (t.city === '港珠澳桥') return coasts.some((p) => contains(p, t.x, t.y));
          return !coasts.some((path) =>
            [
              [0, -21],
              [39, 0],
              [39, 6],
              [0, 27],
              [-39, 6],
              [-39, 0],
              [0, 0],
            ].every(([x, y]) => contains(path, t.x + x / 70, t.y + y / 36))
          );
        })
        .map((t) => t.id);
      const estates = tiles.filter((t) => t.plaza);
      const missing = estates.filter((t) => {
        const path = coasts.find((p) => +p.dataset.estate === t.id);
        const node = world.querySelector(`[data-mp="plaza"][data-value="${t.id}"]`);
        if (!path || node?.querySelectorAll('.mp-slab').length !== 4 ||
          !node.textContent.includes(t.landmark + ' · 4格大型空地') || !node.textContent.includes('购地 ' + t.base))
          return true;
        return t.plaza.cells.some((c) =>
          [[0, 0], [39, 0], [-39, 0], [0, -21], [0, 27]].some(([x,y]) =>
            !contains(path, c.x + x / 70, c.y + y / 36)
          )
        );
      }).map((t) => t.id);
      const roads = [...world.querySelectorAll('.mp-road')];
      const shown = roads.some((r) => {
        const path = r.firstElementChild;
        const pt = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
        return document.elementFromPoint(pt.x, pt.y)?.closest('.mp-road') === r;
      });
      return {
        marks,
        labels,
        shown,
        roadCount: roads.length,
        leaks,
        missing,
        plazas: world.querySelectorAll('[data-mp="plaza"]').length,
        walks: world.querySelectorAll('.mp-walk').length,
        islands: coasts.filter((p) => !p.dataset.estate).length,
      };
    }, map.tiles);
    assert.equal(visual.islands, { taiwan: 3, gba: 2, china: 1 }[map.id]);
    assert.deepEqual(visual.leaks, [], map.id + ' land or bridge coverage');
    assert.deepEqual(visual.missing, [], map.id + ' plaza coverage');
    assert.equal(visual.plazas, map.tiles.filter((t) => t.plaza).length);
    assert.equal(visual.walks, visual.plazas);
    assert.ok(visual.shown, 'road visible through the gap between tiles');
    assert.equal(visual.roadCount, map.tiles.reduce((n, t) => n + t.links.length, 0) / 2);
    for (const t of map.tiles) {
      assert.equal(visual.labels[t.id], t.plaza ? '广场入口' : place(t));
      for (const i of t.links) assert.notEqual(visual.labels[t.id], visual.labels[i]);
    }
    if (map.id === 'taiwan') assert.deepEqual(visual.marks, [1, 2, 3, 4, 5, 6]);
  }
  await page.goto('https://trip.test/');
  await page.waitForSelector('.mp-sheet');
  assert.ok(modules.every((m) => m.endsWith('?beta')) && modules.some((m) => m.includes('panzoom.mjs')));
  await shot('rules-quick');
  assert.equal(
    await page
      .locator('.mp-steps')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length),
    1
  );
  assert.equal(await loc('guideTab').count(), 4);
  assert.equal(await page.locator('.mp-steps>div').count(), 3);
  assert.equal(await page.locator('.mp-cast svg').count(), 4);
  await tap('guideTab', 1);
  await shot('rules-bldg');
  await page.evaluate(() => (document.body.dataset.theme = 'light'));
  await shot('rules-bldg-light');
  await page.evaluate(() => (document.body.dataset.theme = 'dark'));
  assert.match(await page.locator('.mp-scroll').innerText(), /1 格小地块.*普通住宅/s);
  assert.match(await page.locator('.mp-scroll').innerText(), /4 格大地块.*买下四选一/s);
  assert.equal(
    await page
      .locator('.mp-houses')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length),
    3
  );
  assert.equal(await page.locator('.mp-plates .mp-model').count(), 17);
  assert.equal(await page.locator('.mp-estate-intro .mp-model').count(), 1);
  await page.locator('.mp-scroll').evaluate((el) => (el.scrollTop = el.scrollHeight));
  await shot('rules-sites');
  await tap('guideTab', 2);
  await shot('rules-gods');
  assert.equal(await page.locator('.mp-gods svg').count(), 10);
  assert.equal(await page.locator('.mp-scroll').evaluate((el) => el.scrollTop), 0);
  await tap('guideTab', 3);
  const illustrated = [];
  for (const i of [1, 2, 3, 4]) {
    await tap('guideShelf', i);
    await check('guide ' + i);
    illustrated.push(...(await page.locator('.mp-card-book .mp-good b').allTextContents()));
  }
  assert.deepEqual(illustrated.sort(), [...deck].sort());
  await shot('rules-cards');
  await tap('close');
  for (const i of [1, 2, 3, 0]) {
    await tap('config', 'role,' + i);
    assert.ok((await page.locator('.mp-note').innerText()).includes(roles[i][2]));
  }
  await shot('setup');
  await tap('start');
  await shot('dark');
  assert.ok(await loc('plaza', 0).evaluate((el) => {
    const stage = el.closest('.mp-stage').getBoundingClientRect();
    const slab = el.querySelector('.mp-rim').getBoundingClientRect();
    const plaque = el.querySelector('.mp-plaque').getBoundingClientRect();
    const tag = document.querySelector('[data-pawn="0"] .mp-tag').getBoundingClientRect();
    return slab.left > stage.left && slab.right < stage.right && plaque.bottom < tag.top;
  }));
  assert.equal(await page.locator('.mp-edge:visible').count(), 3);
  await centered(0, true);
  await street(maps.taiwan);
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
  assert.equal(await page.locator('.mp-quote svg').count(), 6);
  assert.equal(await page.locator('.mp-basis').count(), 1);
  await shot('stocks-dark');
  await tap('quote', 2);
  assert.equal(await page.locator('.mp-ticker strong').innerText(), stocks[2]);
  assert.equal(await page.locator('.mp-basis').count(), 0);
  await tap('quote', 0);
  await page.evaluate(() => (document.body.dataset.theme = 'light'));
  await shot('stocks-light');
  await tap('trade', '0,1');
  assert.equal(await page.locator('.mp-basis').count(), 0);
  await tap('close');
  await shot('light');
  await centered(0, true);
  // Opening/closing any panel or tapping speed must never shift stage, dock or map coordinates.
  const rectSnap = () =>
    page.evaluate(() => {
      const s = document.querySelector('.mp-stage').getBoundingClientRect();
      const b = document.querySelector('.mp-bottom').getBoundingClientRect();
      const t = document.querySelector('[data-mp="tile"][data-value="0"]').getBoundingClientRect();
      return { sTop: s.top, sH: s.height, bTop: b.top, tX: Math.round(t.x * 10), tY: Math.round(t.y * 10) };
    });
  const stableBase = await rectSnap();
  for (const panelName of ['rules', 'stocks', 'hand', 'more', 'log']) {
    await tap('open', panelName);
    await page.waitForTimeout(60);
    assert.deepEqual(await rectSnap(), stableBase, 'no shift when opening ' + panelName);
    await tap('close');
    await page.waitForTimeout(60);
    assert.deepEqual(await rectSnap(), stableBase, 'no shift after closing ' + panelName);
  }
  await tap('speed');
  await tap('speed');
  await tap('speed');
  await page.waitForTimeout(60);
  assert.deepEqual(await rectSnap(), stableBase, 'no shift when cycling speed');
  await tap('open', 'hand');
  await tap('pick', '遥控骰子');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => (document.body.dataset.theme = theme), theme);
    await shot(theme === 'light' ? 'hand-light' : 'hand');
    assert.equal(await loc('pick').count(), 4);
    assert.ok(await loc('pick').evaluateAll((cards) => cards.every((card) => {
      const bounds = card.getBoundingClientRect();
      const [icon, name, tag, text] = [...card.querySelectorAll('svg,b,.mp-cat-tag,small')].map((el) => el.getBoundingClientRect());
      return icon.width >= 22 && icon.width === icon.height && name.right < tag.left &&
        icon.left > bounds.left && tag.right < bounds.right && text.bottom < bounds.bottom &&
        Math.abs(icon.y + icon.height / 2 - tag.y - tag.height / 2) < 1;
    })));
  }
  await page.evaluate(() => (document.body.dataset.theme = 'light'));
  await tap('use');
  await tap('fire', 1);
  assert.equal((await save()).players[0].control, 1);
  await tap('roll');
  await loc('buy').first().waitFor();
  await shot('buy');
  assert.equal((await save()).players[0].pos, 1);
  assert.ok(await world.evaluate((el) => el === window.first));
  await tap('buy');
  assert.equal((await save()).plots[1].owner, 0);
  assert.equal((await save()).plots[1].level, 0);
  await page.evaluate(() => inst.unmount());
  await page.reload();
  await page.waitForFunction(() => window.state?.()?.plots[1]?.owner === 0);
  // Reject bad fixtures explicitly so they cannot silently open a new map.
  const load = async (s) => page.evaluate((s) => mount(s), s);
  const estate = newGame({}, 17);
  estate.spirits = {};
  Object.assign(estate.players[0], { pos: 63, prev: 62, control: 1 });
  await page.evaluate(() => (document.body.dataset.theme = 'dark'));
  await load(estate);
  await tap('roll');
  await loc('buy', 'hotel').waitFor();
  assert.equal((await save()).players[0].pos, 0);
  assert.equal((await save()).plots[0], undefined);
  assert.equal(await loc('buy').locator('svg').count(), 4);
  await shot('estate-buy');
  await tap('buy', 'hotel');
  const purchased = await save();
  assert.deepEqual(purchased.plots[0], { type: 'hotel', level: 1, owner: 0, loan: 0, closed: 0 });
  const short = structuredClone(estate);
  short.phase = 'offer';
  Object.assign(short.players[0], { pos: 0, prev: 63, cash: 1 });
  await load(short);
  assert.equal(await page.locator('.mp-business button:disabled').count(), 4);
  await check('unaffordable');
  await tap('done');
  assert.equal((await save()).plots[0], undefined);
  purchased.phase = 'offer';
  await load(purchased);
  assert.match(await loc('buy').innerText(), /Lv.2/);
  await tap('buy');
  const upgraded = await save();
  assert.equal(upgraded.plots[0].level, 2);
  upgraded.phase = 'ready';
  upgraded.players[0].hand.push('改建卡');
  await load(upgraded);
  await page.waitForSelector('.mp-world:visible');
  for (const action of ['tile', 'plaza']) {
    await loc(action, 0).locator(action === 'tile' ? '.mp-gate' : '.mp-plaque').tap();
    assert.match(await page.locator('.mp-sheet h3').innerText(), /西门町.*大旅馆.*Lv.2/);
    await tap('close');
  }
  await tap('open', 'hand');
  await tap('pick', '改建卡');
  await tap('use');
  await loc('plaza', 0).locator('.mp-tower').tap();
  assert.ok(await loc('rebuild', 'hotel').isDisabled());
  await tap('rebuild', 'lab');
  assert.equal((await save()).plots[0].type, 'lab');
  assert.equal((await save()).plots[0].level, 2);
  await page.evaluate(() => (document.body.dataset.theme = 'light'));
  const legacy = newGame({}, 17);
  for (const m of legacy.market) delete m.history;
  await load(legacy);
  await tap('open', 'stocks');
  await check('legacy prices');
  await tap('trade', '0,0');
  assert.deepEqual((await save()).market[0].history, [120]);
  for (const [card, trend] of [
    ['红卡', 3],
    ['黑卡', -3],
  ]) {
    const investor = newGame({ role: 1 }, 42);
    investor.players[0].hand.push('黑卡');
    await load(investor);
    await tap('open', 'stocks');
    await tap('qty', 50);
    await tap('trade', '3,0');
    assert.equal((await save()).players[0].shares[3], 50);
    assert.equal(await page.locator('.mp-ticker strong').innerText(), stocks[3]);
    if (trend > 0) await shot('stocks');
    assert.ok(
      await page.locator('.mp-market .mp-scroll').evaluate((el) => el.scrollHeight === el.clientHeight)
    );
    await tap('quote', 1);
    await tap('marketCard', card);
    assert.equal((await save()).market[1].trend, trend);
    assert.equal(await loc('marketCard', card).count(), 0);
    assert.equal(await loc('marketCard').count(), 1);
    assert.ok((await page.locator('.mp-wind').innerText()).includes(stocks[1] + ' · ' + card));
    if (trend > 0) await shot('stocks-card');
    await tap('qty', 0);
    await tap('trade', '3,1');
    assert.equal((await save()).players[0].shares[3], 0);
    assert.ok(await loc('trade', '3,1').isDisabled());
  }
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
  assert.equal((await save()).players[0].days, 7);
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
    await page.waitForSelector('.mp-world:visible');
    await centered(0, true);
    await street(maps[map]);
    await tap('overview');
    await shot(map);
    assert.equal(await loc('tile').count(), map === 'gba' ? 118 : 148);
  }
  // Reload at facility checkpoints to drive the same UI used after a suspended turn.
  const trip = newGame({ map: 'china' }, 101);
  trip.phase = 'travel';
  trip.spirits = {};
  await load(trip);
  await tap('travel', 122);
  assert.equal((await save()).players[0].pos, 122);
  // Fast-forward affects AI only. A player still sees all dice, the landing
  // and the event, and can safely resume a save interrupted during a hop.
  for (const dice of [2, 3]) {
    const ride = newGame({}, 103);
    Object.assign(ride.players[0], { dice, ride: 1 });
    await load(ride);
    await tap('speed');
    if (dice === 3) await tap('speed');
    await tap('roll');
    await page.locator('.mp-dice').waitFor();
    const faces = await page.locator('.mp-die').evaluateAll((els) => els.map((el) => +el.dataset.face));
    assert.equal(faces.length, dice);
    assert.equal(
      faces.reduce((a, b) => a + b),
      (await save()).left
    );
  }
  const detour = newGame({}, 99);
  detour.spirits = {};
  detour.traps[2] = '路障';
  detour.players[0].control = 5;
  await load(detour);
  await tap('speed');
  await tap('speed');
  await tap('roll');
  await page.locator('.mp-dice').waitFor();
  await page.locator('.mp-arrival').waitFor();
  await loc('buy').first().waitFor();
  assert.equal((await save()).players[0].pos, 2);
  assert.equal((await save()).left, 0);
  await centered(0);
  const event = newGame({}, 32);
  event.spirits = {};
  event.players[0].control = 4;
  await load(event);
  await tap('roll');
  await page.locator('.mp-hop').waitFor();
  const halfway = await save();
  assert.ok(halfway.left > 0 && halfway.left < 4);
  await load(halfway);
  await page.locator('.mp-event').waitFor();
  assert.equal((await save()).players[0].pos, 4);
  const through = newGame({}, 28);
  through.spirits = {};
  Object.assign(through.players[0], { pos: 65, prev: 64, control: 2 });
  await load(through);
  await tap('roll');
  await loc('bank', 1000).waitFor();
  assert.equal((await save()).left, 1);
  await tap('done');
  await tap('step', 67);
  await loc('buy').first().waitFor();
  assert.equal((await save()).players[0].pos, 67);
  const opponents = newGame({ count: 2 }, 5);
  opponents.spirits = {};
  opponents.turn = 1;
  opponents.players[1].control = 2;
  opponents.players[1].hand = [];
  opponents.used = true;
  await load(opponents);
  await page.locator('.mp-dice').waitFor();
  assert.match(await page.locator('.mp-dice').textContent(), /林薇掷出 2 点/);
  await page.locator('.mp-arrival').waitFor();
  await centered(1);
  await page.waitForFunction(() => state().turn === 0);
  await page.waitForTimeout(350);
  await centered(0);
  await load(opponents);
  await page.evaluate(() => {
    const speed = document.querySelector('[data-mp="speed"]');
    speed.click();
    speed.click();
  });
  await page.waitForFunction(() => state().turn === 0);
  assert.ok((await save()).log.some((entry) => entry.includes('林薇到达 · 知本温泉')));
  const shopping = newGame({}, 101);
  shopping.players[0].pos = 5;
  shopping.players[0].prev = 4;
  shopping.phase = 'shop';
  const journey = newGame({}, 101);
  journey.spirits = { 1: '小福神' };
  journey.players[0].control = 5;
  await page.evaluate(async (fixture) => {
    const shell = document.querySelector('.spa-shell');
    const container = shell.querySelector('.spa-body');
    shell.remove();
    mount(fixture, container);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    document.body.append(shell);
  }, journey);
  await page.waitForSelector('.mp-world:visible');
  await centered(0, true);
  await page.evaluate(() => (document.querySelector('.spa-body').style.display = 'none'));
  await load(journey);
  await page.waitForTimeout(80);
  await page.evaluate(() => (document.querySelector('.spa-body').style.display = ''));
  await page.waitForSelector('.mp-world:visible');
  await centered(0, true);
  assert.ok(
    await page.evaluate(() => {
      const notice = document.querySelector('[data-mp="tile"][data-value="1"] rect').getBoundingClientRect();
      return [...document.querySelectorAll('[data-pawn]')].every((el) => {
        const r = el.getBoundingClientRect();
        return (
          r.right <= notice.x || r.left >= notice.right || r.bottom <= notice.y || r.top >= notice.bottom
        );
      });
    })
  );
  await page.evaluate(() => {
    window.trace = [];
    window.walkPans = 0;
    const stage = document.querySelector('.mp-stage');
    stage.querySelector('.mp-world').addEventListener('panzoomchange', () => {
      window.walkPans++;
    });
    window.observer = new MutationObserver(() => {
      const pawn = stage.querySelector('[data-pawn="0"]');
      const cue = stage.querySelector('.mp-cue').firstElementChild;
      const record = {
        kind: cue?.className,
        pos: state().players[0].pos,
        modal: !!document.querySelector('.mp-mask'),
        label: cue?.textContent,
        animating: pawn.getAnimations().length > 0,
        at: performance.now(),
      };
      if (
        record.kind !== trace.at(-1)?.kind ||
        record.pos !== trace.at(-1)?.pos ||
        record.modal !== trace.at(-1)?.modal
      )
        trace.push(record);
    });
    observer.observe(document.querySelector('.spa-mp'), {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });
  await tap('roll');
  await page.locator('.mp-dice [data-face="5"]').waitFor();
  assert.equal(await page.locator('.mp-dice .mp-die-cube .mp-face').count(), 6);
  assert.equal((await save()).players[0].pos, 0);
  await page.locator('.mp-hop .mp-die').waitFor();
  await page.screenshot({ path: fileURLToPath(new URL('monopoly-dice-move.png', output)) });
  await loc('shelf', 0).waitFor();
  const { trace, walkPans } = await page.evaluate(() => {
    observer.disconnect();
    return { trace: window.trace, walkPans: window.walkPans };
  });
  // Safe-zone walking must avoid per-step camera pans (<= 2 pans across a 5-step walk).
  assert.ok(walkPans <= 2, 'too many camera pans during 5-step walk: ' + walkPans);
  const hops = trace.filter((e) => e.kind === 'mp-hop');
  assert.deepEqual(
    hops.map((e) => e.pos),
    [1, 2, 3, 4, 5],
    JSON.stringify(trace)
  );
  assert.ok(hops.every((e) => e.animating && !e.modal && e.label.includes('还剩 ' + (5 - e.pos) + ' 步')));
  const arrival = trace.find((e) => e.kind === 'mp-arrival');
  assert.ok(arrival.label.includes('到达 · 道具屋') && !arrival.modal);
  assert.ok(trace.find((e) => e.modal).at - arrival.at >= 285, JSON.stringify(trace));
  assert.equal(await loc('shop').count(), 6);
  await shot('shop');
  const stocked = [];
  for (const i of [1, 2, 3, 4]) {
    await tap('shelf', i);
    await check('shop ' + i);
    stocked.push(...(await loc('shop').evaluateAll((list) => list.map((el) => el.dataset.value))));
    assert.equal(await page.locator('.mp-good svg').count(), await loc('shop').count());
  }
  assert.deepEqual(stocked.sort(), [...deck].sort());
  await tap('shop', '红卡');
  assert.equal((await save()).players[0].points, 20);
  assert.match(await page.locator('.mp-shop-banner.mp-shop-ok').innerText(), /已获得「红卡」.*已有 ×1/s);
  assert.match(await loc('shop', '红卡').innerText(), /已有 ×1/);
  assert.ok(await loc('shop', '红卡').isDisabled());
  assert.match(await loc('shop', '红卡').innerText(), /点券不足/);
  await shot('shop-bought');
  shopping.players[0].hand = Array(8).fill('红卡');
  await load(shopping);
  assert.equal(await page.locator('.mp-stock button:enabled').count(), 0);
  assert.match(await page.locator('.mp-scroll').innerText(), /手牌已满/);
  shopping.phase = 'ready';
  shopping.players[0].hand = ['红卡'];
  await load(shopping);
  await tap('open', 'hand');
  await tap('pick', '红卡');
  await tap('use');
  await tap('fire', 2);
  assert.equal((await save()).market[2].trend, 3);
  await tap('open', 'more');
  await tap('open', 'setup');
  await tap('config', 'map,gba');
  await tap('config', 'mode,goal');
  await tap('config', 'target,300000');
  await tap('start');
  assert.equal((await save()).map, 'taiwan');
  await tap('new');
  assert.equal((await save()).target, 300000);
  assert.equal((await save()).map, 'gba');
  await page.evaluate(() => (document.body.dataset.theme = 'dark'));
  const city = newGame({}, 42);
  city.spirits = {};
  city.plots[0] = { owner: 1, level: 4, type: 'hotel', loan: 0, closed: 0 };
  for (const [i, id] of [62, 63, 1, 2, 3].entries())
    city.plots[id] = { owner: i % 4, level: [3, 2, 5, 4, 1][i], type: 'land', loan: 0, closed: 0 };
  await load(city);
  await shot('buildings');
  assert.match(await loc('plaza', 0).textContent(), /大旅馆 · Lv.4.*租金/s);
  const showcase = newGame({ map: 'china' }, 42);
  showcase.players[0].pos = 103;
  showcase.players[0].prev = 102;
  showcase.spirits = {};
  [98, 100, 101, 102, 110, 105, 106, 107, 130, 131, 132, 133].forEach((id, i) => {
    showcase.plots[id] = { owner: i % 4, level: i % 6, type: 'land', loan: 0, closed: 0 };
  });
  await load(showcase);
  await shot('residential');
  await centered(0);
  const chips = page.locator('.mp-edge:visible');
  assert.equal(await chips.count(), 3);
  assert.ok(
    await chips.evaluateAll((els) =>
      els.every((el) => {
        const r = el.getBoundingClientRect();
        return (
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === el &&
          els.every((other) => {
            const q = other.getBoundingClientRect();
            return (
              other === el || q.left >= r.right || q.right <= r.left || q.top >= r.bottom || q.bottom <= r.top
            );
          })
        );
      })
    )
  );
  await chips.first().tap();
  await page.waitForTimeout(340);
  await centered(1);
  for (const id of [0, 2, 3, 0]) {
    await tap('locate', id);
    await page.waitForTimeout(350);
    await centered(id);
    assert.equal(await page.locator('.mp-mask').count(), 0);
    assert.ok(await page.locator(`[data-pawn="${id}"] .mp-ping`).count());
  }
  await tap('player', 0);
  await page.locator('.mp-panel [data-mp="player"][data-value="3"]').tap();
  assert.match(await page.locator('.mp-sheet h3').innerText(), /阿杰/);
  await tap('close');
  await loc('tile', 105).locator('text').first().tap();
  await loc('block').waitFor();
  await tap('block');
  assert.equal((await save()).traps[105], '路障');
  await page.setViewportSize({ width: 360, height: 510 });
  await tap('open', 'rules');
  await check('short');
  await tap('guideTab', 3);
  await tap('guideShelf', 2);
  await check('short guide');
  await tap('close');
  await tap('open', 'stocks');
  await check('short market');
  await tap('close');
  await page.evaluate(() => {
    document.body.dataset.themePref = 'tavern';
    document.body.dataset.theme = 'light';
  });
  await check('tavern');
  // Verify hostile AI card alert, missile FX animation, and hospital skip alert are unmistakably displayed on screen.
  await page.setViewportSize({ width: 360, height: 740 });
  await page.evaluate(() => (document.body.dataset.theme = 'dark'));
  const raid = newGame({ map: 'taiwan', count: 4 }, 77);
  raid.spirits = {};
  raid.day = 3;
  raid.turn = 3;
  raid.players[0].cash += 5000;
  raid.players[3].role = 3;
  raid.players[3].hand = ['飞弹'];
  await load(raid);
  await page.locator('.mp-alert-danger').waitFor();
  assert.ok((await page.locator('.mp-fx .mp-fx-missile').count()) >= 1, 'missile card triggers map FX animation');
  assert.match(await page.locator('.mp-alert-danger').innerText(), /飞弹.*住院 2 天/);
  await shot('alert-missile');
  const hospitalSkip = newGame({ map: 'taiwan', count: 2 }, 78);
  hospitalSkip.spirits = {};
  hospitalSkip.players[0].hospital = 2;
  hospitalSkip.phase = 'skip';
  await load(hospitalSkip);
  await page.locator('.mp-alert-danger').waitFor();
  assert.match(await page.locator('.mp-alert-danger').innerText(), /住院休养中.*本回合跳过/);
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
