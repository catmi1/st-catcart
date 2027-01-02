// Run with PLAYWRIGHT_MODULE and CHROMIUM_PATH as for shell.browser.mjs.
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { deck, equipment, tools, resale, stocks } from '../games/monopoly/data/catalog.js';
import { maps, place } from '../games/monopoly/data/maps.js';
import { course, balloonY } from '../games/monopoly/engine/arcade.js';
import { newGame, dispatch } from '../games/monopoly/engine/core.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const output = new URL('../.audit-tmp/monopoly-cards/', import.meta.url);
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
      <style id="st-host-dark-trap">input,select,textarea,body select,body input{background:#2b2b2b !important;background-color:#2b2b2b !important;color:#eaeaea !important;border-color:#111 !important;}</style>
      <body id="spa-root" class="spa-root" data-theme="dark" style="margin:0;height:100dvh;transform:translateZ(0);background:var(--spa-bg)">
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
      if (shell.querySelector('.mp-model')) result.push('legacy artwork');
      if (/\d+\.\d+|NaN|undefined|\p{Extended_Pictographic}/u.test(shell.innerText)) result.push('format');
      return result;
    });
    assert.deepEqual(issues, [], label);
  }
  async function waitBoard() {
    await page.waitForFunction(() => document.querySelector('.mpw-world')?.style.transform);
  }
  async function tapBoardTile(id, plaza = false) {
    await waitBoard();
    const target = page.locator(`.${plaza ? 'mpw-plaza' : 'mpw-card'}[data-value="${id}"]`);
    await target.tap();
  }
  async function shot(label) {
    await waitBoard();
    await page.waitForTimeout(300);
    if (Object.hasOwn(maps, label)) {
      assert.ok(await page.locator('.mpw-world').evaluate((el) => {
        const world = el.getBoundingClientRect(), view = el.parentElement.getBoundingClientRect();
        return world.left >= view.left && world.top >= view.top && world.right <= view.right && world.bottom <= view.bottom;
      }));
    }
    await page.screenshot({ path: fileURLToPath(new URL('monopoly-' + label + '.png', output)) });
    await check(label);
  }
  async function framed(id, opening = false) {
    await waitBoard();
    const game = await save();
    const t = maps[game.map].tiles[game.players[id].pos];
    const gate = t.plaza ? t.id : t.links.find((i) => maps[game.map].tiles[i].plaza);
    await page.waitForFunction(({ id, gate }) => {
      const view = document.querySelector('.mpw-canvas-wrap').getBoundingClientRect();
      const tile = document.querySelector(`[data-tile="${state().players[id].pos}"]`).getBoundingClientRect();
      const dx = Math.abs(tile.left + tile.right - view.left - view.right) / 2;
      const dy = Math.abs(tile.top + tile.bottom - view.top - view.bottom) / 2;
      if (gate == null) return dx < 2 && dy < 2;
      const block = document.querySelector(`.mpw-plaza[data-value="${gate}"]`).getBoundingClientRect();
      return dx <= view.width * .28 + .1 && dy <= view.height * .28 + .1 &&
        block.left >= view.left && block.top >= view.top && block.right <= view.right && block.bottom <= view.bottom;
    }, { id, gate }, { timeout: 1800 });
    if (opening) {
      const distinctStarts = await page.evaluate(() => new Set(state().players.map((p) => p.pos)).size);
      assert.equal(distinctStarts, 4);
    }
  }
  async function street(map) {
    await waitBoard();
    assert.equal(await page.locator('.mpw-card').count(), map.tiles.length);
    assert.equal(await page.locator('.mpw-plaza').count(), map.tiles.filter((t) => t.plaza).length);
    assert.deepEqual(await page.locator('.mpc-name').allTextContents(),
      map.tiles.map((t) => t.points ? t.points + '点券' : t.station ? t.station + '号' + place(t) : place(t)));
  }
  await page.goto('https://trip.test/');
  await page.waitForSelector('.mp-sheet');
  assert.ok(modules.every((m) => m.endsWith('?beta')) && modules.some((m) => m.includes('d3-zoom.mjs')));
  await shot('rules-quick');
  assert.equal(
    await page
      .locator('.mp-steps')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length),
    1
  );
  assert.equal(await loc('guideTab').count(), 4);
  assert.equal(await page.locator('.mp-steps>div').count(), 3);
  assert.equal(await page.locator('.mp-cast .mp-pawn-dot').count(), 4);
  await tap('guideTab', 1);
  await shot('rules-bldg');
  await page.evaluate(() => (document.body.dataset.theme = 'light'));
  await shot('rules-bldg-light');
  await page.evaluate(() => (document.body.dataset.theme = 'dark'));
  assert.match(await page.locator('.mp-scroll').innerText(), /1 格小地块.*普通住宅/s);
  assert.match(await page.locator('.mp-scroll').innerText(), /4 格大地块.*购地后再来五选一/s);
  assert.equal(
    await page
      .locator('.mp-houses')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length),
    3
  );
  assert.equal(await page.locator('.mp-plates .mp-glyph svg').count(), 27);
  assert.equal(await page.locator('.mp-estate-intro .mp-glyph svg').count(), 2);
  await page.locator('.mp-scroll').evaluate((el) => (el.scrollTop = el.scrollHeight));
  await shot('rules-sites');
  await tap('guideTab', 2);
  await shot('rules-gods');
  assert.equal(await page.locator('.mp-gods svg').count(), 12);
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
  assert.equal(await page.locator('[data-mp="config"][data-value^="role,"]').count(), 0);
  assert.doesNotMatch(await page.locator('.mp-scroll').innerText(), /属性完全公平/);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => (document.body.dataset.theme = theme), theme);
    for (const amount of [10000, 30000, 50000, 100000, 300000, 200000]) {
      await tap('config', 'capital,' + amount);
      assert.ok(await loc('config', 'capital,' + amount).evaluate((el) => el.classList.contains('mp-gold')));
    }
    await shot('setup-' + theme);
  }
  await tap('start');
  await shot('dark');
  assert.equal(await page.locator('.mp-pl:visible').count(), 4);
  await framed(0, true);
  await street(maps.taiwan);
  const world = page.locator('.mpw-canvas-wrap');
  const transform = () => world.evaluate((el) => JSON.stringify(el.__zoom));
  const scale = () => world.evaluate((el) => el.__zoom.k);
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
  await tap('follow');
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
  assert.equal(await page.locator('.mp-quote svg').count(), 12);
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
  await framed(0, true);
  // Opening/closing any panel or tapping speed must never shift stage, dock or map coordinates.
  const rectSnap = () =>
    page.evaluate(() => {
      const s = document.querySelector('.mp-stage').getBoundingClientRect();
      const b = document.querySelector('.mp-bottom').getBoundingClientRect();
      const t = document.querySelector('[data-tile="0"]').getBoundingClientRect();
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
    assert.equal(await loc('pick').count(), 6);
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
  assert.ok(['move', 'offer'].includes((await save()).phase));
  assert.equal((await save()).players[0].control, 0);
  assert.ok(await loc('roll').isDisabled());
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
  const boxes = (selector) => page.locator(selector).evaluateAll((nodes) => nodes.map((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return [x, y, width, height];
  }));
  const play = async (card) => {
    await tap('open', 'hand');
    if (equipment.includes(card)) await tap('bag', 1);
    await tap('pick', card);
    await tap('use');
  };
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => (document.body.dataset.theme = theme), theme);
    const game = newGame({ count: 4 }, 891);
    game.day = 3;
    game.players[1].hand = [];
    game.players[1].shares[0] = 15;
    game.players[1].basis[0] = 1350;
    game.plots[1] = { owner: 0, type: 'land', level: 2, closed: 0, loan: 0 };
    game.plots[2] = { owner: 1, type: 'land', level: 2, closed: 0, loan: 0 };
    await load(game);
    await tap('open', 'exchange');
    await shot('exchange-bid-' + theme);
    // Verify switching exchange peers NEVER shifts the modal top edge or segment tabs!
    const sheetTop0 = await page.locator('.mp-sheet').evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const segTop0 = await page.locator('.mp-sheet .mp-seg').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [Math.round(r.top), Math.round(r.width)];
    });
    await tap('partner', 2);
    assert.equal(await page.locator('.mp-sheet').evaluate((el) => Math.round(el.getBoundingClientRect().top)), sheetTop0, 'exchange sheet top must not jump');
    assert.deepEqual(
      await page.locator('.mp-sheet .mp-seg').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return [Math.round(r.top), Math.round(r.width)];
      }),
      segTop0,
      'exchange tabs must not shift horizontally or vertically'
    );
    await tap('partner', 1);
    // Verify SillyTavern/TauriTavern dark-host CSS trap NEVER turns inputs/selects pitch-black in light theme!
    const fieldColors = await page.locator('.mp-deal select:visible, .mp-deal input:visible').evaluateAll((els) =>
      els.map((el) => {
        const cs = getComputedStyle(el);
        const lum = (rgb) => {
          const m = rgb.match(/\d+/g)?.map(Number) || [0, 0, 0];
          return 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2];
        };
        return { tag: el.tagName, bg: cs.backgroundColor, fg: cs.color, bgLum: Math.round(lum(cs.backgroundColor)), fgLum: Math.round(lum(cs.color)) };
      })
    );
    assert.ok(fieldColors.length >= 4, 'exchange form fields visible');
    for (const fc of fieldColors) {
      if (theme === 'light') {
        assert.ok(fc.bgLum >= 180, `light theme ${fc.tag} must never be dark (${fc.bg}, lum=${fc.bgLum})`);
        assert.ok(fc.fgLum <= 90, `light theme ${fc.tag} text must be dark ink (${fc.fg}, lum=${fc.fgLum})`);
      } else {
        assert.ok(fc.bgLum <= 80, `dark theme ${fc.tag} bg should stay dark (${fc.bg}, lum=${fc.bgLum})`);
        assert.ok(fc.fgLum >= 180, `dark theme ${fc.tag} text should be bright (${fc.fg}, lum=${fc.fgLum})`);
      }
    }
    assert.match(await page.locator('.mp-bid').innerText(), /橘宝出.*现金/);
    await tap('decline');
    assert.equal((await save()).offerDay, 3);
    assert.equal(await loc('acceptOffer').count(), 0);
    await tap('partner', 2);
    assert.equal(await page.locator('.mp-deal').getAttribute('data-peer'), '2');
    await tap('partner', 1);
    const field = (name) => page.locator('.mp-deal [name="' + name + '"]');
    await field('take').selectOption('stock:0');
    assert.equal(await page.locator('.mp-deal-item small:visible').innerText(), '每股 120 · 持有 15 股');
    await field('takeQty').fill('4');
    await field('cash').fill('5');
    await tap('exchange');
    assert.match(await page.locator('.mp-deal output').innerText(), /拒绝/);
    assert.equal((await save()).players[1].shares[0], 15);
    await field('cash').fill('500');
    await shot('exchange-stock-' + theme);
    await tap('exchange');
    const bought = await save();
    assert.equal(bought.players[0].shares[0], 4);
    assert.equal(bought.players[0].cash, 99500);
    assert.equal(bought.players[0].basis[0], 500);
    assert.equal(bought.players[1].basis[0], 990);
    await page.evaluate(() => inst.unmount());
    await page.reload();
    await waitBoard();
    assert.equal((await save()).players[0].basis[0], 500);
    await page.evaluate((theme) => (document.body.dataset.theme = theme), theme);
    await tap('player', 0);
    await tap('partner', 0);
    await field('give').selectOption('card:路障');
    assert.match(await page.locator('.mp-deal-item small:visible').innerText(), /参考价 1,?200/);
    await field('payer').selectOption('peer');
    await field('cash').fill('1200');
    await tap('exchange');
    assert.equal((await save()).players[1].tools.路障, 2);
    await load(game);
    await tap('player', 0);
    await tap('partner', 0);
    await tap('acceptOffer');
    assert.equal((await save()).plots[1].owner, 1);
    assert.equal((await save()).players[0].cash, 108820);
    assert.equal(await page.locator('.mp-mask').count(), 0);
  }
  // Check actual border boxes inside every card, including hidden parts of the scrollable world.
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => (document.body.dataset.theme = theme), theme);
    for (const map of Object.values(maps)) {
      const fixture = newGame({ map: map.id }, 317);
      fixture.spirits = {};
      const plazas = map.tiles.filter((t) => t.plaza);
      for (const level of [0, 'plot', 1, 2, 3, 4, 5, 'loan', 'closed']) {
        for (const [i, t] of plazas.entries()) {
          if (level) fixture.plots[t.id] = level === 'plot'
            ? { owner: 3, level: 0, type: 'plot', loan: 0, closed: 0 } : {
            type: ['mall', 'lab', 'hotel'][i % 3], owner: 3,
            level: typeof level === 'number' ? level : 5,
            loan: level === 'loan' ? 1000 : 0, closed: level === 'closed' ? 3 : 0,
          };
          if (!i) fixture.spirits[t.id] = '小衰神';
        }
        const shared = plazas[0].id;
        fixture.traps[shared] = '路障';
        fixture.roamers = [{ id: 1, kind: '恶犬', pos: shared, prev: -1, ttl: 5, owner: -1 }];
        for (const p of fixture.players) Object.assign(p, { pos: shared, prev: -1 });
        Object.assign(fixture.players[0], { god: '大财神', days: 7 });
        await load(fixture);
        await waitBoard();
        const stacked = page.locator(`[data-tile="${shared}"] .mpc-ent`);
        assert.equal(await stacked.innerText(), '路障 +2');
        assert.equal(await stacked.getAttribute('title'), '路障、小衰神、恶犬');
        const failures = await page.evaluate(() => {
          const errors = [];
          const bounds = (e) => e.getBoundingClientRect();
          const rect = (selector) => bounds(document.querySelector(selector));
          for (const tile of document.querySelectorAll('.mpc-tile')) {
            const card = bounds(tile);
            const parts = [...tile.children].filter((el) => !el.matches('.mpc-stripe') && bounds(el).width);
            for (const [i, part] of parts.entries()) {
              const r = bounds(part);
              const label = tile.dataset.value + ' ' + part.className;
              if (!part.matches('.mpc-toks,.mpc-ent') &&
                  (r.left < card.left || r.right > card.right || r.top < card.top || r.bottom > card.bottom))
                errors.push('outside ' + label);
              if (part.scrollWidth > part.clientWidth + 1 || part.scrollHeight > part.clientHeight + 1)
                errors.push('clipped ' + label);
              for (const prev of parts.slice(0, i)) {
                const b = bounds(prev);
                if (r.left < b.right - .1 && r.right > b.left + .1 && r.top < b.bottom - .1 && r.bottom > b.top + .1)
                  errors.push('overlap ' + label + ' ' + prev.className);
              }
            }
          }
          const view = rect('.mpw-canvas-wrap');
          if (rect('.mp-tools').bottom > view.top)
            errors.push('map controls overlap');
          for (const el of document.querySelectorAll('.mp-tools,.mp-tools > span'))
            if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
              errors.push('bar ' + el.className);
          return errors;
        });
        assert.deepEqual(failures, [], theme + ' ' + map.id + ' ' + level);
      }
    }
  }
  for (const height of [640, 740]) {
    await page.setViewportSize({ width: 360, height });
    const opening = newGame({ map: 'china' }, 228);
    opening.spirits = {};
    await load(opening);
    await framed(0);
    await tapBoardTile(12);
    assert.match(await page.locator('.mp-sheet h3').innerText(), new RegExp(maps.china.tiles[12].landmark));
    await tap('close');
    await tapBoardTile(10, true);
    assert.match(await page.locator('.mp-sheet h3').innerText(), new RegExp(maps.china.tiles[10].landmark));
    await tap('close');
    if (height === 740) {
      // Showcase uniform 2x2 Hospital with hospitalized players' tokens ON the 2x2 Hospital + neutral road doorway!
      const hospDemo = newGame({ map: 'china' }, 228);
      hospDemo.spirits = {};
      Object.assign(hospDemo.players[0], { pos: 64, prev: -1 });
      Object.assign(hospDemo.players[1], { pos: 64, prev: -1, hospital: 2 });
      Object.assign(hospDemo.players[2], { pos: 64, prev: -1, hospital: 2 });
      await load(hospDemo);
      await waitBoard();
      assert.equal(await page.locator('.mpw-facility.is-fac-hospital').count(), 1);
      assert.match(await page.locator('.mpw-facility.is-fac-hospital').innerText(), /住院：橘宝、抹茶/);
      assert.equal(await page.locator('.mpw-facility.is-fac-hospital .mpc-tok').count(), 2);
      assert.equal(await page.locator('[data-tile="64"] .mpc-tok').count(), 1);
      await shot('hospital-landmark-dark');
      await page.evaluate(() => (document.body.dataset.theme = 'light'));
      await shot('hospital-landmark-light');
      await tap('overview');
      await shot('china-overview-light');
      await page.evaluate(() => (document.body.dataset.theme = 'dark'));
      await shot('china-overview-dark');
      await tap('follow');
    }
  }
  for (const theme of ['dark', 'light']) {
    await page.evaluate((theme) => (document.body.dataset.theme = theme), theme);
    const badges = newGame({}, 215);
    badges.spirits = { 14: '小衰神' };
    badges.roamers = [];
    badges.cleared = {14: true, 39: true};
    Object.assign(badges.players[0], { god: '死神', days: 13, bombs: [38], slow: 3, engineer: 6 });
    badges.players[1].hotel = 4;
    badges.players[2].sleep = 5;
    badges.players[3].jail = 3;
    await load(badges);
    await waitBoard();
    await check('badges ' + theme);
    for (const label of ['死神13', '炸弹38', '乌龟3', '工程6', '住宿4', '冬眠5', '坐牢3'])
      assert.ok((await page.locator('.mp-players').innerText()).includes(label));
    // Tapping a player's status pills opens the plain-Chinese status explanation sheet
    await page.locator('.mp-pl[data-value="0"] .mp-pl-tags').tap();
    const statusTxt = await page.locator('.mp-sheet').innerText();
    assert.match(statusTxt, /死神[\s\S]*定时炸弹[\s\S]*乌龟卡/);
    await tap('close');
    for (const t of maps.taiwan.tiles.filter((t) => ['chest','gift','card','points'].includes(t.kind))) {
      const text = await page.locator(`[data-tile="${t.id}"]`).innerText();
      assert.ok(text.includes(t.points ? t.points + '点券' : place(t)));
      if (badges.cleared[t.id]) assert.match(text, /已清空/);
    }
    assert.equal(await page.locator('[data-tile="14"] .mpc-ent').innerText(), '小衰神');
    assert.deepEqual(await page.evaluate(() => {
      const errors = [];
      for (const parent of document.querySelectorAll('.mp-pl b, [data-tile="14"], [data-tile="39"]')) {
        const rect = parent.getBoundingClientRect();
        const prev = [];
        for (const el of parent.children) {
          const r = el.getBoundingClientRect();
          if (!r.width || el.matches('.mpc-stripe')) continue;
          if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 ||
              (!el.matches('.mpc-ent') && (r.left < rect.left - 1 || r.right > rect.right + 1 || r.bottom > rect.bottom + 1)) ||
              prev.some((b) => b.right > r.left + 1 && b.left < r.right - 1 && b.bottom > r.top + 1 && b.top < r.bottom - 1))
            errors.push(el.outerHTML.slice(0, 80));
          prev.push(r);
        }
      }
      return errors;
    }), []);
    await shot('new-status-' + theme);
    const visit = newGame({ map: 'china' }, 123);
    visit.spirits = {};
    for (const kind of ['bank', 'magic', 'hospital', 'jail', 'shop', 'port', 'airport']) {
      const stop = maps.china.tiles.find((t) => t.kind === kind && (kind !== 'port' || t.travel.length > 1));
      Object.assign(visit.players[0], { pos: stop.id, prev: -1, points: 100 });
      visit.phase = stop.travel.length ? 'travel' : kind;
      if (kind === 'magic') visit.magic = '步行的人';
      else delete visit.magic;
      await load(visit);
      await check(theme + ' ' + kind);
      const heading = await page.locator('.mp-sheet h3').innerText();
      assert.ok(heading.includes(place(stop)) && !heading.includes(stop.city));
      if (kind === 'bank') {
        const field = page.getByLabel('自定金额');
        for (const invalid of ['-10', '1.5', '1e3', '0', '100001']) {
          await field.fill(invalid);
          await tap('transfer', 'deposit');
          assert.equal((await save()).players[0].cash, 100000);
        }
        await field.fill('1234');
        await tap('transfer', 'deposit');
        assert.equal(await field.inputValue(), '');
        assert.equal((await save()).players[0].bank, 101234);
        await field.fill('234');
        await tap('transfer', 'withdraw');
        assert.equal((await save()).players[0].bank, 101000);
        await tap('borrow', 10000);
        await field.fill('751');
        await tap('transfer', 'borrow');
        assert.equal((await save()).players[0].loanDebt, 10751);
        await check(theme + ' partial repayment');
        await field.fill('2751');
        await tap('transfer', 'repay');
        const me = (await save()).players[0];
        assert.deepEqual([me.bank, me.loanDebt, me.loanDue], [109000, 8000, 92]);
        await page.evaluate(() => inst.unmount());
        await page.reload();
        await loc('repay').waitFor();
        await tap('repay');
        assert.equal((await save()).players[0].loanDebt, 0);
      }
      if (kind === 'magic') {
        assert.equal(await loc('spell').count(), 12);
        const boxes = await loc('spell').evaluateAll((buttons) => buttons.map((b) => {
          const { x, y, width, height } = b.getBoundingClientRect();
          return { x, y, width, height, clipped: b.scrollHeight > b.clientHeight + 1 };
        }));
        for (const [i, b] of boxes.entries()) {
          assert.ok(!b.clipped && b.x >= 0 && b.x + b.width <= 360);
          assert.ok(boxes.slice(0,i).every((a) => a.x + a.width <= b.x || a.y + a.height <= b.y));
        }
        await shot('magic-12-' + theme);
        await tap('spell', 'draw');
        const player = (await save()).players[0];
        assert.equal(player.points, 100);
        assert.equal(player.hand.length, visit.players[0].hand.length + 1);
        // Magic House spells now display a clear centered result summary card before closing!
        assert.match(await page.locator('.mp-sheet h3').innerText(), /魔法屋/);
        assert.ok((await page.locator('.mp-magic-result .mp-news-item').count()) >= 1);
        if (theme === 'light') await shot('magic-result-light');
        await tap('close');
      }
      if (stop.travel.length) {
        const id = stop.travel.at(-1);
        await tap('destination', id);
        assert.equal(await page.locator('.mp-itinerary [data-stop]').getAttribute('data-stop'), String(id));
        await tap('travel', id);
        const player = (await save()).players[0];
        assert.equal(player.pos, id);
        assert.equal(player.cash, visit.players[0].cash - (kind === 'airport' ? 800 : 300));
      }
    }
    visit.phase = 'over';
    visit.winner = 1;
    visit.log = [
      '恶犬踩中地雷，被炸离场',
      '橘宝埋下地雷',
      '抹茶背上定时炸弹，余 38 步',
      '芋泥买下水车沿岸地产，花费 3400',
      '芋泥到达 · 水车沿岸',
      '芋泥掷出 5，出发',
      '抹茶住院中，余 3 天，本回合跳过',
      '你购入「复仇卡」，花费 20 点券',
      '你购入「陷害卡」，花费 20 点券',
      '你购入「机器娃娃」，花费 15 点券',
      '你获得大财神附身，7 天内免收过路费',
    ];
    await load(visit);
    await check(theme + ' result');
    assert.match(await page.locator('.mp-sheet h3').innerText(), /橘宝夺冠/);
    await page.locator('.mp-sheet [data-mp="open"][data-value="log"]').tap();
    assert.match(await page.locator('.mp-sheet h3').innerText(), /新闻/);
    assert.ok((await page.locator('.mp-news-item').count()) >= 1);
    if (theme === 'dark') await shot('news-feed-dark');
    else await shot('news-feed-light');
    await tap('logTab', 1);
    if (theme === 'light') await shot('news-feed-all-light');
    await check(theme + ' result log all');
    await tap('close');
    await tap('open', 'setup');
    await tap('start');
    assert.equal((await save()).phase, 'ready');
  }
  const fresh = newGame({}, 42);
  fresh.spirits = {};
  // Batch 2. Use the real hand, board hit-testing, target panels and saved session.
  const batch = structuredClone(fresh);
  batch.players[0].hand = ['免罪卡', '复仇卡', '同盟卡', '梦游卡'];
  batch.players[0].tools.核子飞弹 = 1;
  batch.plots[1] = { owner: 0, level: 1, type: 'land', loan: 0, closed: 0 };
  batch.traps[9] = '地雷';
  batch.spirits[6] = '恶魔';
  await load(batch);
  await tap('open', 'hand');
  assert.equal(await loc('pick').count(),4);
  assert.ok(await loc('pick','免罪卡').isDisabled());
  await tap('bag',1);
  await shot('batch2-hand');
  assert.equal(await loc('pick').locator('svg').count(), 7);
  await tap('close');
  await play('机器工人');
  await tapBoardTile(1);
  assert.equal((await save()).plots[1].level, 2);
  await play('机器娃娃');
  assert.equal(await page.locator('.mpw-fx-robot').count(), 1);
  assert.equal(await page.locator('.mpw-fx-sweep').count(), 9);
  assert.equal(await page.locator('.mpw-fx-cleared').count(), 2);
  await shot('fx-robot');
  assert.deepEqual((await save()).traps, {});
  assert.deepEqual((await save()).spirits, {});
  await play('地雷');
  await page.waitForTimeout(320);
  await tapBoardTile(2);
  assert.equal(await page.locator('.mpw-fx-burst.is-trap').count(), 1);
  await shot('fx-mine');
  assert.equal((await save()).traps[2], '地雷');
  await play('同盟卡');
  await tap('fire', 1);
  const protectedPlayer = (await save()).players[0];
  assert.ok(protectedPlayer.hand.includes('免罪卡') && protectedPlayer.hand.includes('复仇卡') && protectedPlayer.ally === 1);
  await tap('player', 0);
  await shot('batch2-alliance');
  assert.match(await page.locator('.mp-sheet').innerText(), /盟友.*橘宝/s);
  await tap('close');
  await play('梦游卡');
  assert.ok(await loc('fire', 1).isEnabled());
  await tap('fire', 2);
  assert.match(await page.locator('.mp-pl[data-value="2"]').innerText(), /梦游5/);
  await play('核子飞弹');
  await tapBoardTile(1);
  await page.waitForFunction(() => document.querySelector('[data-tile="1"].is-fx'));
  await shot('batch2-nuclear');
  assert.equal((await save()).players[0].hospital, 3);
  assert.equal((await save()).plots[1], undefined);
  for (const theme of ['dark','light']) {
    await page.evaluate((theme) => (document.body.dataset.theme = theme), theme);
    const inspect = async (label) => {
      await check(label);
      const issues = await page.locator('.mp-sheet').evaluate((el) => {
        const rect = el.getBoundingClientRect(), issues = [];
        if (rect.left < 0 || rect.right > innerWidth || rect.top < 0 || rect.bottom > innerHeight) issues.push('sheet');
        const scroll = el.querySelector('.mp-scroll');
        const sRect = scroll ? scroll.getBoundingClientRect() : null;
        const footer = el.querySelector(':scope > .mp-actions:last-child');
        const fRect = footer ? footer.getBoundingClientRect() : null;
        if (sRect && fRect && fRect.height > 0 && sRect.bottom > fRect.top + 1) issues.push('scroll overlaps footer');
        const visibleRect = (b) => {
          const r = b.getBoundingClientRect();
          if (!sRect || !scroll.contains(b)) return r;
          const top = Math.max(r.top, sRect.top), bottom = Math.min(r.bottom, sRect.bottom);
          const left = Math.max(r.left, sRect.left), right = Math.min(r.right, sRect.right);
          return bottom > top + 1 && right > left + 1 ? { top, bottom, left, right } : null;
        };
        const buttons = [...el.querySelectorAll('button')];
        for (const [i, b] of buttons.entries()) {
          const raw = b.getBoundingClientRect();
          if (b.scrollHeight > b.clientHeight + 2 || raw.left < rect.left || raw.right > rect.right) issues.push(b.innerText);
          const r = visibleRect(b);
          for (const other of buttons.slice(i+1)) {
            const sameScroll = Boolean(scroll && scroll.contains(b) && scroll.contains(other));
            const a = sameScroll ? other.getBoundingClientRect() : visibleRect(other);
            const cur = sameScroll ? raw : r;
            if (!cur || !a) continue;
            if (Math.min(cur.bottom,a.bottom)>Math.max(cur.top,a.top)+1 && Math.min(cur.right,a.right)>Math.max(cur.left,a.left)+1)
              issues.push(b.innerText + ' overlaps ' + other.innerText);
          }
        }
        return issues;
      });
      assert.deepEqual(issues, [], label);
    };
    const full = newGame({vehicle:'car'},33);
    full.players[0].hand = Array(15).fill('免费卡');
    full.players[0].tools = Object.fromEntries(equipment.map((c) => [c, 8]));
    await load(full);
    await tap('open','hand');
    assert.equal(await loc('pick').count(),15);
    await inspect(theme + ' cards');
    await tap('bag',1);
    assert.equal(await loc('pick').count(),13);
    await inspect(theme + ' tools');
    await tap('close');
    await tap('roll');
    assert.equal(await loc('dice').count(),3);
    assert.equal(await loc('close').count(),1);
    await inspect(theme + ' dice');
    if (theme === 'dark') await shot('dice-exit-dark');
    // Cancelling dice picker must cleanly return to board without forcing a roll!
    await tap('close');
    assert.equal(await page.locator('.mp-mask').count(), 0);
    assert.equal((await save()).phase, 'ready');
    await tap('roll');
    await tap('dice',1);
    assert.equal((await save()).players[0].dice,3);
    const store = structuredClone(full);
    Object.assign(store.players[0], {pos:5,prev:4,points:1000});
    store.phase = 'shop';
    await load(store);
    await inspect(theme + ' buy cards');
    const sku = await loc('shop').first().getAttribute('data-value');
    await tap('shop',sku);
    assert.equal(await loc('discard').count(),16);
    await inspect(theme + ' discard');
    await tap('discard',0);
    assert.ok(await loc('shop',sku).isDisabled());
    await tap('shelf',1);
    assert.deepEqual((await loc('shop').evaluateAll(list=>list.map(b=>b.dataset.value))).sort(),[...tools].sort());
    await inspect(theme + ' buy tools');
    await tap('shop','机车');
    assert.equal((await save()).players[0].tools.机车,9);
    assert.ok(await loc('shop','机车').isDisabled());
    await tap('shelf',2);
    await inspect(theme + ' recycle');
    for (const card of ['核子飞弹','机车','免费卡']) {
      const before = (await save()).players[0].points;
      await tap('sell',card);
      assert.equal((await save()).players[0].points,before+resale(card));
    }
    for (const [card, shield] of [['陷害卡','免罪卡'],['梦游卡','复仇卡'],['梦游卡','嫁祸卡'],['查税卡','免费卡'],['梦游卡','']]) {
      const attack = structuredClone(fresh);
      attack.day = 3;
      attack.turn = 3;
      attack.players[3].hand = [card];
      attack.players[3].tools = {};
      attack.players[0].cash += 5000;
      attack.players[0].hand = ['免费卡','免罪卡','复仇卡','嫁祸卡'];
      await load(attack);
      await loc('respond').first().waitFor();
      await inspect(theme + ' counter ' + shield);
      if (shield === '免罪卡') await shot('counter-' + theme);
      const pending = await save();
      assert.ok(pending.pending);
      await load(pending);
      await tap('respond',shield === '嫁祸卡' ? '嫁祸卡,2' : shield);
      const result = await save();
      assert.equal(result.pending,undefined);
      if (shield) assert.ok(!result.players[0].hand.includes(shield));
      assert.equal(result.players[0].jail,0);
      if (card==='查税卡') assert.equal(result.players[0].cash,105000);
      if (card==='梦游卡') {
        assert.equal(result.players[shield==='嫁祸卡'?2:0].sleepwalk,5);
        if (shield==='复仇卡') assert.equal(result.players[3].sleepwalk,5);
      }
    }
  }
  const dream = structuredClone(fresh);
  Object.assign(dream.players[0], { sleepwalk: 3, control: 1 });
  await load(dream);
  assert.ok(await loc('roll').isDisabled());
  await page.waitForFunction(() => state().players[0].pos === 1 && state().phase === 'end');
  assert.equal((await save()).plots[1],undefined);
  assert.equal(await page.locator('.mp-sheet').count(), 0);
  const visit = structuredClone(fresh);
  Object.assign(visit.players[0], { pos: 23, prev: 22, control: 1 });
  await load(visit);
  await shot('batch2-kiosk');
  await tap('roll');
  await loc('arcadeSkip').waitFor();
  assert.equal((await save()).phase, 'arcade');
  await tap('arcadeSkip');
  assert.equal(await page.locator('.mp-arcade').count(), 0);
  assert.equal((await save()).players[0].points, 0);
  await page.waitForFunction(() => state().turn === 1);
  async function noOverlap(selector) {
    const rects = await page.locator(selector).evaluateAll((nodes) => nodes.map((el) => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return { left, top, right, bottom, clipped: el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2 };
    }));
    assert.ok(rects.length);
    for (const [i, r] of rects.entries()) {
      assert.ok(!r.clipped && r.left >= 0 && r.right <= 360, selector + JSON.stringify(r));
      for (const t of rects.slice(i + 1)) assert.ok(r.right <= t.left || r.left >= t.right ||
        r.bottom <= t.top || r.top >= t.bottom, selector);
    }
  }
  function landing(pos, phase) {
    const game = structuredClone(fresh);
    Object.assign(game.players[0], { pos, prev: -1 });
    game.phase = phase;
    if (phase === 'arcade') game.arcade = { game: maps.taiwan.tiles[pos].game, seed: 0 };
    return game;
  }
  for (const theme of ['dark', 'light']) {
    await page.evaluate((t) => (document.body.dataset.theme = t), theme);
    await load(fresh);
    await tap('open', 'more');
    assert.equal(await loc('open','lottery').count(), 0);
    await tap('close');
    await tap('open', 'stocks');
    await page.locator('[data-field-key="order"]').fill('17');
    await tap('trade','11,0');
    assert.equal((await save()).players[0].shares[11],17);
    assert.match(await loc('quote',11).innerText(), /董事长 · 你/);
    assert.equal(await loc('quote').count(),12);
    await noOverlap('.mp-quote button');
    await shot('market-12-' + theme);
    await load(landing(40,'bank'));
    await tap('open','subscription');
    await page.locator('[data-field-key="subscribe-6"]').fill('37');
    await tap('subscribe',6);
    assert.equal((await save()).players[0].shares[6],37);
    await tap('insure');
    assert.ok((await save()).players[0].insured);
    await noOverlap('.mp-enterprise input,.mp-enterprise .mp-scroll button');
    await shot('subscription-' + theme);
    await tap('close');
    assert.match(await page.locator('.mp-scroll').innerText(), /银行董事长/);
    const lottery = landing(44,'lottery');
    lottery.lottery = { pool: 6000, tickets: { 1: 3 } };
    await load(lottery);
    assert.equal(await loc('ticket').count(),36);
    assert.ok(await loc('ticket',1).isDisabled());
    await noOverlap('[data-mp="ticket"]');
    await shot('lottery-' + theme);
    await tap('ticket',36);
    assert.equal((await save()).lottery.pool,7000);
    assert.equal(await loc('ticket').count(),0);
    for (const id of [24,59,74]) {
      const fixture = landing(id,'arcade'), { game } = fixture.arcade;
      const items = course(fixture.arcade);
      await load(fixture);
      await tap('arcadeStart');
      assert.equal(await loc('arcadeGame').count(),0);
      const r = await page.locator('.mp-playfield').boundingBox();
      const touch = (x,y) => page.touchscreen.tap(r.x + r.width*x/300,r.y + r.height*y/240);
      await shot(game + '-' + theme);
      await noOverlap('.mp-playfield,.mp-play-buttons,.mp-play-tip,.mp-arcade .mp-row');
      if (game === 'dig') {
        await page.waitForFunction(() => !document.querySelector('[data-mp="cashOut"]').disabled);
        const slot = items.findIndex(Boolean);
        await touch(45 + 70*(slot%4),58 + 68*Math.floor(slot/4));
        const mid = await save();
        assert.equal(mid.arcade.score,items[slot]);
        await load(mid);
        await tap('cashOut');
        assert.equal((await save()).players[0].points,items[slot]);
      } else if (game === 'catch') {
        await tap('arcadeMove',60);
        await tap('arcadeMove',-60);
        await touch(items[0].x,180);
        await page.waitForFunction(() => state().arcade.score > 0);
        assert.equal((await save()).arcade.score, items[0].value * 5);
        await tap('arcadeSkip');
        assert.equal((await save()).players[0].points,0);
      } else {
        await page.evaluate(() => inst.pause());
        const row = await page.locator('.mp-arcade .mp-row').innerText();
        await page.waitForTimeout(1100);
        assert.equal(await page.locator('.mp-arcade .mp-row').innerText(),row);
        const elapsed = await page.evaluate(() => Date.now() - state().arcade.started - 1100);
        await page.evaluate(() => inst.resume());
        await touch(items[0].x,balloonY(items[0], elapsed));
        assert.equal((await save()).arcade.score,items[0].value);
        if (theme === 'dark') {
          await page.waitForFunction(() => state().phase !== 'arcade', null, { timeout: 14000 });
          assert.equal((await save()).players[0].points, Math.floor(items[0].value/2));
        } else {
          await page.evaluate(() => inst.destroy({ skipPersist: true }));
          assert.equal(await page.locator('.mp-arcade,.spa-shell-modal-open').count(), 0);
        }
      }
    }
  }
  await load(fresh);
  await tap('player', 0);
  await shot('profile');
  await tap('close');
  const draw = { ...structuredClone(fresh), phase: 'end', turn: 3, day: 14 };
  const dryRun = dispatch(structuredClone(draw), { type: 'next' });
  const lucky = Number(dryRun.log.find((line) => line.includes('乐透开出')).match(/\d+/)[0]);
  draw.lottery = { pool: 6000, tickets: { [lucky]: 0 } };
  draw.players[0].cash -= 1000;
  await load(draw);
  await page.locator('.mp-lottery-draw').waitFor();
  assert.match(await page.locator('.mp-lottery-draw').innerText(), /每月 15 日 · 乐透开奖.*恭喜你中头奖.*6,000/s);
  assert.equal((await save()).players[0].cash, 105000);
  await shot('jackpot');
  await tap('close');
  const rival = structuredClone(fresh);
  rival.players[0].hand = ['抢夺卡', '乌龟卡', '转向卡'];
  rival.players[1].hand = ['请神卡', '冬眠卡'];
  rival.players[1].tools = { 飞弹:1, 汽车:1 };
  await load(rival);
  await play('乌龟卡');
  assert.equal(await loc('fire').count(), 4);
  await shot('actors');
  await tap('fire', 0);
  assert.equal((await save()).players[0].slow, 3);
  await play('抢夺卡');
  await tap('fire', 1);
  assert.equal(await loc('steal').locator('svg').count(), 4);
  await shot('steal');
  await tap('steal', 2);
  assert.equal((await save()).players[0].tools.汽车, 1);
  const sunday = structuredClone(fresh);
  sunday.day = 7;
  sunday.players[1].shares[0] = 40;
  await load(sunday);
  await tap('open', 'stocks');
  assert.match(await page.locator('.mp-sheet h3').innerText(), /今日周日休市/);
  assert.match(await loc('quote', 0).innerText(), /董事长 · 橘宝/);
  assert.equal(await page.locator('[data-mp="trade"]:enabled').count(), 0);
  await shot('sunday');
  sunday.day = 8;
  sunday.players[0].bank = 0;
  await load(sunday);
  await tap('open', 'stocks');
  assert.match(await page.locator('.mp-sheet h3').innerText(), /去银行存钱/);
  const estate = newGame({}, 17);
  estate.spirits = {};
  Object.assign(estate.players[0], { pos: 63, prev: 62, control: 1 });
  await page.evaluate(() => (document.body.dataset.theme = 'dark'));
  await load(estate);
  await tap('roll');
  await loc('buy', '').waitFor();
  assert.equal((await save()).players[0].pos, 0);
  assert.equal((await save()).plots[0], undefined);
  assert.equal(await loc('buy', 'hotel').count(), 0);
  await tap('buy', '');
  const plot = await save();
  assert.equal(plot.plots[0].type, 'plot');
  plot.phase = 'offer';
  await load(plot);
  assert.equal(await loc('buy').locator('svg').count(), 5);
  const shopBoxes = await boxes('.mp-business button');
  assert.equal(shopBoxes[4][2], shopBoxes[1][0] + shopBoxes[1][2] - shopBoxes[0][0]);
  await shot('estate-buy');
  await tap('buy', 'hotel');
  const purchased = await save();
  assert.deepEqual(purchased.plots[0], { type: 'hotel', level: 1, owner: 0, loan: 0, closed: 0 });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => (document.body.dataset.theme = theme), theme);
    await load({ ...plot, phase: 'ready' });
    assert.match(await page.locator('.mpw-plaza[data-value="0"]').innerText(), /已购未建/);
    await tapBoardTile(0, true);
    assert.match(await page.locator('.mp-sheet h3').innerText(), /已购未建/);
    await check('plot ' + theme);
    const lab = structuredClone(plot);
    Object.assign(lab.plots[0], { type: 'lab', level: 5 });
    await load(lab);
    assert.equal(await loc('research').count(), 5);
    await check('lab ' + theme);
    await tap('research', '核子飞弹');
    const started = await save();
    assert.equal(started.plots[0].project.remaining, 5);
    await load({ ...started, phase: 'ready' });
    await tapBoardTile(0, true);
    assert.match(await page.locator('.mp-sheet').innerText(), /核子飞弹.*5 个自身回合/s);
    await check('progress ' + theme);
    for (const type of ['hotel', 'mall']) {
      const spin = structuredClone(estate);
      spin.plots[0] = { ...purchased.plots[0], type, owner: 1 };
      await load(spin);
      await tap('roll');
      await page.locator('.mp-wheel').waitFor();
      assert.equal(await page.locator('.mp-dial b').count(), type === 'hotel' ? 4 : 6);
      assert.ok(await page.locator('.mp-wheel').evaluate((el) => {
        const r = el.getBoundingClientRect(), view = el.parentElement.getBoundingClientRect();
        const [title, dial, result] = Array.from(el.children, (n) => n.getBoundingClientRect());
        return r.left >= view.left && r.right <= view.right && r.top >= view.top && r.bottom <= view.bottom &&
          title.bottom <= dial.y + dial.height / 2 - 48 && result.top >= dial.y + dial.height / 2 + 48;
      }));
      await check(type + ' wheel ' + theme);
    }
  }
  const short = structuredClone(plot);
  short.phase = 'offer';
  Object.assign(short.players[0], { pos: 0, prev: 63, cash: 1 });
  await load(short);
  assert.equal(await page.locator('.mp-business button:disabled').count(), 5);
  await check('unaffordable');
  await tap('done');
  assert.equal((await save()).plots[0].type, 'plot');
  purchased.phase = 'offer';
  await load(purchased);
  assert.match(await loc('buy').innerText(), /Lv.2/);
  await tap('buy');
  const upgraded = await save();
  assert.equal(upgraded.plots[0].level, 2);
  upgraded.phase = 'ready';
  upgraded.players[0].hand.push('改建卡');
  await load(upgraded);
  await waitBoard();
  for (const isPlaza of [false, true]) {
    await tapBoardTile(0, isPlaza);
    assert.match(await page.locator('.mp-sheet h3').innerText(), new RegExp(place(maps.taiwan.tiles[0]) + '.*大旅馆.*Lv\\.2'));
    await tap('close');
  }
  await tap('open', 'hand');
  await tap('pick', '改建卡');
  await tap('use');
  assert.ok(await loc('rebuild', 'hotel').isDisabled());
  await shot('estate-rebuild');
  await tap('rebuild', 'lab');
  assert.equal((await save()).plots[0].type, 'lab');
  assert.equal((await save()).plots[0].level, 2);
  await page.evaluate(() => (document.body.dataset.theme = 'light'));
  const gas = structuredClone(upgraded);
  gas.players[0].hand.push('改建卡');
  gas.plots[1] = { owner: 0, level: 2, type: 'land', closed: 0, loan: 0, chain: true };
  await load(gas);
  await play('改建卡');
  await tap('rebuild', 'gas');
  assert.equal((await save()).plots[0].level, 1);
  assert.equal((await save()).plots[0].type, 'gas');
  await shot('gas-chain');
  await tapBoardTile(0, true);
  await shot('gas-detail');
  await tap('close');
  await tapBoardTile(1);
  assert.match(await page.locator('.mp-sheet h3').innerText(), /连锁店/);
  await shot('chain-detail');
  await tap('close');
  const chainSave = await save();
  Object.assign(chainSave.players[0],{pos:1,prev:0});
  await load(chainSave);
  await play('改建卡');
  await shot('chain-rebuild');
  await tap('rebuild', 'land');
  assert.ok(!(await save()).plots[1].chain);
  assert.equal((await save()).plots[1].level, 2);
  const legacy = newGame({}, 17);
  delete legacy.auction;
  delete legacy.drive;
  delete legacy.lottery;
  legacy.players.forEach((p) => {
    delete p.loanDebt;
    delete p.loanDue;
    delete p.stay;
    p.hand.push('购地卡');
  });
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
    investor.players[0].hand.push('红卡', '黑卡');
    await load(investor);
    await tap('open', 'stocks');
    await tap('qty', 50);
    const stockRows = await boxes('.mp-quote, [data-mp="trade"]');
    await tap('trade', '3,0');
    assert.deepEqual(await boxes('.mp-quote, [data-mp="trade"]'), stockRows, 'share purchase positions');
    assert.equal((await save()).players[0].shares[3], 50);
    assert.equal(await page.locator('.mp-ticker strong').innerText(), stocks[3]);
    if (trend > 0) await shot('stocks');
    assert.ok(
      await page.locator('.mp-market .mp-scroll').evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth)
    );
    await tap('quote', 1);
    await tap('marketCard', card);
    assert.equal((await save()).market[1].trend, trend);
    assert.ok(await loc('marketCard', card).isDisabled());
    assert.equal(await page.locator('[data-mp="marketCard"]:enabled').count(), 1);
    assert.ok((await page.locator('.mp-wind').innerText()).includes(stocks[1] + ' · ' + card));
    const locked = loc('trade', trend > 0 ? '1,0' : '1,1');
    assert.ok(await locked.isDisabled());
    assert.equal(await locked.textContent(), trend > 0 ? '涨停禁买' : '跌停禁卖');
    assert.deepEqual(await boxes('.mp-quote, [data-mp="trade"]'), stockRows, 'price limit positions');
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
  await shot('housing');
  assert.equal(await loc('buy', 'chain').count(), 0);
  await tap('buy', '');
  assert.equal((await save()).plots[1].level, 1);
  assert.ok(!(await save()).plots[1].chain);
  game.phase = 'ready';
  game.players[0].hand.push('请神卡');
  game.spirits[15] = '天使';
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
  assert.equal((await save()).players[0].bank, 101000);
  await tap('bank', -1000);
  assert.equal((await save()).players[0].bank, 100000);
  assert.equal(await loc('borrow').count(), 0);
  game.left = 0;
  await load(game);
  const bankButtons = await boxes('[data-mp="bank"]');
  assert.ok(await loc('transfer', 'borrow').isEnabled());
  await tap('borrow', 10000);
  assert.equal((await save()).players[0].loanDebt, 10000);
  assert.deepEqual(await boxes('[data-mp="bank"]'), bankButtons, 'bank after borrowing');
  await shot('loan');
  await tap('repay');
  assert.deepEqual(await boxes('[data-mp="bank"]'), bankButtons, 'bank after repayment');
  assert.equal((await save()).players[0].cash, 100000);
  assert.equal((await save()).players[0].bank, 100000);
  const due = newGame({ count: 3 }, 32);
  Object.assign(due, { day: 30, phase: 'end', turn: 2 });
  Object.assign(due.players[1], { cash: 10500, bank: 0, loanDebt: 11000, loanDue: 31 });
  due.plots[1] = { owner: 1, type: 'land', level: 3, loan: 0, closed: 0, chain: true };
  for (const id of [2, 3, 6]) due.plots[id] = { ...due.plots[1] };
  const auction = dispatch(due, { type: 'next' });
  await load(auction);
  const bids = await boxes('[data-mp="bid"]');
  assert.equal(bids.length, 5);
  await shot('auction');
  await tap('bid', 0);
  await page.waitForFunction(() => state().auction?.bidder === 2);
  await page.reload();
  await loc('bid', -1).waitFor();
  assert.deepEqual(await boxes('[data-mp="bid"]'), bids, 'auction after AI raise and reload');
  assert.ok(await loc('bid', 0).isDisabled());
  await tap('bid', -1);
  assert.equal((await save()).plots[auction.auction.tile].owner, 2);
  assert.equal((await save()).auction.rest.length, 1);
  for (const map of ['gba', 'china']) {
    const g = newGame({ map }, 45);
    await load(g);
    await waitBoard();
    await framed(0, true);
    await street(maps[map]);
    await tap('overview');
    await shot(map);
  }
  // Reload at facility checkpoints to drive the same UI used after a suspended turn.
  const trip = newGame({ map: 'china' }, 101);
  trip.phase = 'travel';
  trip.spirits = {};
  await load(trip);
  await tap('destination', 122);
  assert.equal(await page.locator('.mp-itinerary [data-stop]').getAttribute('data-stop'), '122');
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
    assert.equal(await loc('dice').count(),dice);
    // Sample the player's first dice frame before a slow WebGL frame can advance to another seat.
    await page.evaluate(() => {
      window.rollFrame = null;
      const observer = new MutationObserver(() => {
        const box = document.querySelector('.mp-dice');
        if (!box) return;
        window.rollFrame = {
          faces: [...box.querySelectorAll('.mp-dice-meta .mp-die')].map((el) => +el.dataset.face),
          left: state().left, seat: state().turn,
        };
        observer.disconnect();
      });
      observer.observe(document.querySelector('.mp-cue'), { subtree: true, childList: true });
    });
    await tap('dice', dice);
    await page.waitForFunction(() => window.rollFrame);
    const { faces, left, seat } = await page.evaluate(() => window.rollFrame);
    assert.equal(seat, 0);
    assert.equal(faces.length, dice);
    assert.equal(
      faces.reduce((a, b) => a + b),
      left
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
  await page.locator('.mp-dice, .mp-hop, .mp-arrival').first().waitFor();
  await page.locator('.mp-arrival').waitFor();
  await loc('buy').first().waitFor();
  assert.equal((await save()).players[0].pos, 2);
  assert.equal((await save()).left, 0);
  await framed(0);
  const event = newGame({}, 32);
  event.spirits = {};
  event.players[0].control = 4;
  await load(event);
  await tap('roll');
  await page.locator('.mp-hop').waitFor();
  const halfway = await save();
  assert.ok(halfway.left > 0 && halfway.left < 4);
  await load(halfway);
  await page.locator('.mp-event-card').waitFor();
  assert.equal((await save()).players[0].pos, 4);
  await tap('close');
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
  const diceHandle = await page.waitForFunction(() => document.querySelector('.mp-dice')?.textContent || null);
  assert.match(await diceHandle.jsonValue(), /橘宝掷出 2 点/);
  await diceHandle.dispose();
  await page.locator('.mp-arrival').waitFor();
  await framed(1);
  await page.waitForFunction(() => state().turn === 0);
  await page.waitForTimeout(350);
  await framed(0);
  await load(opponents);
  await page.evaluate(() => {
    const speed = document.querySelector('[data-mp="speed"]');
    speed.click();
    speed.click();
  });
  await page.waitForFunction(() => state().turn === 0);
  assert.ok((await save()).log.some((entry) => entry.includes('橘宝到达 · ' + place(maps.taiwan.tiles[18]))));
  const shopping = newGame({}, 101);
  shopping.players[0].points = 60;
  shopping.players[0].pos = 5;
  shopping.players[0].prev = 4;
  shopping.phase = 'shop';
  const journey = newGame({}, 101);
  journey.players[0].points = 60;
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
  await waitBoard();
  await framed(0, true);
  await page.evaluate(() => (document.querySelector('.spa-body').style.display = 'none'));
  await load(journey);
  await page.waitForTimeout(80);
  await page.evaluate(() => (document.querySelector('.spa-body').style.display = ''));
  await waitBoard();
  await framed(0, true);
  await page.evaluate(() => {
    window.trace = [];
    window.observer = new MutationObserver(() => {
      const stage = document.querySelector('.mp-stage');
      const cue = stage.querySelector('.mp-cue').firstElementChild;
      const record = {
        kind: cue?.className,
        pos: state().players[0].pos,
        modal: !!document.querySelector('.mp-mask'),
        label: cue?.textContent,
        animating: !!stage.querySelector(`[data-tile="${state().players[0].pos}"].is-sel .is-me`),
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
  await page.waitForFunction(() => {
    if (!document.querySelector('.mp-dice [data-face="5"]')) return false;
    if (!document.querySelector('.mp-dice .mp-dice-canvas, .mp-dice .mp-dice-fallback')) return false;
    inst.pause();
    return true;
  });
  const dieBox = await page.locator('.mp-dice .mp-dice-stage').boundingBox();
  assert.ok(dieBox && dieBox.width >= 90 && dieBox.height >= 48, 'flat dice stage missing');
  assert.equal((await save()).players[0].pos, 0);
  await page.waitForTimeout(320);
  await page.screenshot({ path: fileURLToPath(new URL('monopoly-dice-3d.png', output)) });
  await page.evaluate(() => inst.resume());
  await page.locator('.mp-hop .mp-die').waitFor();
  await page.screenshot({ path: fileURLToPath(new URL('monopoly-dice-move.png', output)) });
  await loc('shelf', 0).waitFor({ timeout: 16000 });
  const { trace } = await page.evaluate(() => {
    observer.disconnect();
    return { trace: window.trace };
  });
  // Mid-walk god possession at tile 1 must trigger an immediate god explanation alert!
  assert.ok(
    trace.some((e) => e.kind?.includes('mp-alert-card') && e.label?.includes('小福神')),
    'mid-walk god possession alert missing: ' + JSON.stringify(trace)
  );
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
  assert.ok(await loc('shop').count() >= 6 && await loc('shop').count() <= 15);
  await shot('shop');
  await tap('shelf',1);
  await tap('shop', '路障');
  assert.equal((await save()).players[0].points, 30);
  assert.match(await page.locator('.mp-shop-banner').innerText(), /购入「路障」/);
  assert.ok(await loc('shop','路障').isDisabled());
  await shot('shop-bought');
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
  await tap('config', 'capital,100000');
  await tap('config', 'multiplier,3');
  for (const option of ['lease,60', 'vehicle,bike', 'lease,30', 'vehicle,car']) {
    await tap('config', option);
    assert.ok(await loc('config', option).evaluate((el) => el.classList.contains('mp-gold')));
  }
  await shot('batch3-setup');
  await tap('start');
  assert.equal((await save()).map, 'taiwan');
  await tap('new');
  assert.equal((await save()).target, 300000);
  assert.equal((await save()).map, 'gba');
  const configured = await save();
  assert.equal(configured.lease, 30);
  assert.equal(configured.vehicle, 'car');
  assert.ok(configured.players.every((p) => p.dice === 3 && p.ride === 1));
  assert.match(await loc('roll').innerText(), /选骰子/);
  await page.evaluate(() => (document.body.dataset.theme = 'dark'));
  const city = newGame({}, 42);
  city.spirits = {};
  city.plots[0] = { owner: 1, level: 4, type: 'hotel', loan: 0, closed: 0 };
  for (const [i, id] of [62, 63, 1, 2, 3].entries())
    city.plots[id] = { owner: i % 4, level: [3, 2, 5, 4, 1][i], type: 'land', loan: 0, closed: 0 };
  await load(city);
  await shot('buildings');
  // Check a commercial entrance next to both helpful and hostile spirits.
  const yalong = newGame({ map: 'gba' }, 42);
  yalong.players[0].pos = 94;
  yalong.players[0].prev = 93;
  yalong.spirits = { 93: '小福神', 96: '大衰神' };
  yalong.plots[95] = { owner: 1, level: 2, type: 'land', loan: 0, closed: 0 };
  await load(yalong);
  await shot('plaza-dark');
  await page.evaluate(() => (document.body.dataset.theme = 'light'));
  await shot('plaza-light');
  await page.evaluate(() => (document.body.dataset.theme = 'dark'));
  const showcase = newGame({ map: 'china' }, 42);
  showcase.players[0].pos = 103;
  showcase.players[0].prev = 102;
  showcase.spirits = {};
  [98, 100, 101, 102, 110, 105, 106, 107, 130, 131, 132, 133].forEach((id, i) => {
    showcase.plots[id] = { owner: i % 4, level: i % 6, type: 'land', loan: 0, closed: 0 };
  });
  await load(showcase);
  await shot('residential');
  await framed(0);
  const chips = page.locator('.mp-pl:visible:not([data-value="0"])');
  assert.equal(await chips.count(), 3);
  assert.ok(
    await chips.evaluateAll((els) =>
      els.every((el) => {
        const r = el.getBoundingClientRect();
        return (
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.mp-pl') === el &&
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
  await framed(1);
  for (const id of [0, 2, 3, 0]) {
    await tap('locate', id);
    await page.waitForTimeout(350);
    await framed(id);
    assert.equal(await page.locator('.mp-mask').count(), 0);
    assert.equal(await page.locator(`[data-tile="${(await save()).players[id].pos}"] .mpc-tok`).count(), 1);
  }
  await tap('player', 0);
  await page.locator('.mp-panel [data-mp="player"][data-value="3"]').tap();
  assert.match(await page.locator('.mp-sheet h3').innerText(), /芋泥/);
  await tap('close');
  await tapBoardTile(105, false);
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
  await loc('quote',11).scrollIntoViewIfNeeded();
  assert.ok(await loc('quote',11).isVisible());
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
  raid.players[3].tools = { 飞弹: 1 };
  // Capture the effect and its alert in the same rendered frame, before the shorter animation expires.
  await page.evaluate((fixture) => {
    mount(fixture);
    window.raidFrame = null;
    const observe = () => {
      const banner = document.querySelector('.mp-alert-danger');
      if (banner && document.querySelector('.mpw-card.is-fx')) {
        window.raidFrame = banner.innerText;
        inst.pause();
      } else requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
  }, raid);
  await page.waitForFunction(() => window.raidFrame);
  assert.match(await page.evaluate(() => window.raidFrame), /飞弹.*住院 3 天/s);
  await shot('alert-missile');
  // Verify voluntary Jail visit opens thief/robber hire panel and works cleanly.
  const jailVisit = newGame({ map: 'taiwan', count: 2 }, 79);
  const jailTile = maps.taiwan.tiles.find((t) => t.kind === 'jail');
  jailVisit.spirits = {};
  jailVisit.players[0].pos = jailTile.id;
  jailVisit.players[0].prev = -1;
  jailVisit.players[0].points = 340;
  jailVisit.phase = 'jail';
  await load(jailVisit);
  await loc('facility', 'thief').waitFor();
  await shot('jail-visit');
  for (const key of ['thief', 'robber']) {
    const text = await loc('facility', key).innerText();
    assert.match(text, /保释(小偷|强盗)\s*· 300券/);
    assert.ok(await loc('facility', key).locator('span > span').evaluate((el) => el.getClientRects().length === 1));
  }
  await tap('facility', 'thief');
  const released = await save();
  assert.equal(released.players[0].points, 40);
  assert.equal(released.players[1].points, 0);
  assert.equal(released.roamers[0].kind, '小偷');
  assert.ok(jailTile.links.includes(released.roamers[0].pos));
  await shot('batch3-thief');

  const hospitalTile = maps.taiwan.tiles.find((t) => t.kind === 'hospital');
  for (const [command, kind, fee] of [['spy', '间谍', 300], ['thug', '流氓', 300]]) {
    const visit = newGame({}, 88);
    visit.spirits = {};
    Object.assign(visit.players[0], { pos: hospitalTile.id, prev: -1, points: 300 });
    visit.phase = 'hospital';
    await load(visit);
    await loc('facility', command).waitFor();
    const keys = await boxes('.mp-sheet > .mp-actions > button');
    assert.equal(keys.length, 3);
    assert.ok(keys[0][1] === keys[1][1] && keys[0][0] < keys[1][0]);
    assert.equal(await loc('facility', 'cure').count(), 0);
    if (command === 'spy') await shot('batch3-hospital');
    await tap('facility', command);
    const hired = await save();
    assert.equal(hired.players[0].points, 300 - fee);
    assert.deepEqual(hired.players.slice(1), visit.players.slice(1));
    assert.equal(hired.roamers.length, 1);
    assert.equal(hired.roamers[0].kind, kind);
    assert.ok(hospitalTile.links.includes(hired.roamers[0].pos));
    await shot('batch3-' + command);
  }

  const roaming = newGame({ lease: 60 }, 99);
  roaming.spirits = {};
  roaming.plots[1] = { owner: 1, level: 0, type: 'land', loan: 0, closed: 0, expires: 41 };
  for (const theme of ['dark', 'light']) {
    await page.evaluate((theme) => (document.body.dataset.theme = theme), theme);
    roaming.roamers = ['恶犬', '间谍', '强盗', theme === 'dark' ? '小偷' : '流氓'].map((kind, i) => ({
      id: i + 1, kind, pos: [63, 1, 62, 2][i], prev: -1, owner: i ? 1 : -1, ttl: i ? 8 : 10,
    }));
    await load(roaming);
    await framed(0);
    await shot('batch3-roamers-' + theme);
    const visible = await world.evaluate((view) => state().roamers.map((r) => {
      const badge = view.querySelector(`[data-tile="${r.pos}"] .mpc-ent`);
      return badge?.querySelector('svg') && badge.getBoundingClientRect().height > 0 && badge.textContent === r.kind;
    }));
    assert.ok(visible.every(Boolean), 'missing roamer badge ' + theme + ' ' + visible);
    assert.match(await page.locator('.mp-roamer-chip').innerText(), /恶犬等4个/);
    await tapBoardTile(1);
    await page.locator('.mp-sheet').waitFor();
    assert.match(await page.locator('.mp-sheet').innerText(), /土地期限.*还剩 40 天.*间谍.*8 天后离开/s);
    if (theme === 'light') await shot('batch3-detail');
    await tap('close');
  }
  await page.evaluate(() => (document.body.dataset.theme = 'dark'));
  // Verify upgraded site detail card (Magic House has full plain-language rules, no #id) & News Headline banner
  const magicTile = maps.taiwan.tiles.find((t) => t.kind === 'magic');
  const inspectSite = newGame({}, 55);
  inspectSite.spirits = {};
  inspectSite.players[0].pos = magicTile.id;
  inspectSite.players[0].prev = -1;
  await load(inspectSite);
  await framed(0);
  await tapBoardTile(magicTile.id);
  await page.locator('.mp-sheet').waitFor();
  assert.match(await page.locator('.mp-sheet').innerText(), /魔法屋.*免费.*符合条件/s);
  assert.doesNotMatch(await page.locator('.mp-sheet h3').innerText(), /#\d+/);
  await shot('detail-magic');
  await tap('close');
  const newsTile = maps.taiwan.tiles.find((t) => t.kind === 'news');
  const newsGame = newGame({}, 55);
  newsGame.spirits = {};
  newsGame.players[0].pos = newsTile.id - 1;
  newsGame.players[0].prev = newsTile.id - 2;
  newsGame.players[0].control = 1;
  await load(newsGame);
  await tap('roll');
  await page.locator('.mp-event-card').waitFor();
  assert.match(await page.locator('.mp-event-card h3').innerText(), /新闻头条/);
  await shot('news-headline');
  await tap('close');

  // Verify ceremonial Month-End Financial Report modal
  const monthGame = newGame({ map: 'taiwan' }, 19);
  monthGame.spirits = {};
  monthGame.day = 31;
  monthGame.turn = 3;
  monthGame.phase = 'end';
  await load(monthGame);
  await page.locator('.mp-month-end').waitFor();
  assert.match(await page.locator('.mp-month-end').innerText(), /1 月结息 · 月度简报.*存款利息 \+10,000/s);
  await shot('month-end-dark');
  await tap('close');
  const hospitalSkip = newGame({ map: 'taiwan', count: 2 }, 78);
  hospitalSkip.spirits = {};
  hospitalSkip.players[0].hospital = 2;
  hospitalSkip.phase = 'skip';
  await load(hospitalSkip);
  await page.locator('.mp-alert-danger').waitFor();
  assert.match(await page.locator('.mp-alert-danger').innerText(), /住院中.*本回合跳过/);

  // Verify interactive 3-card Fate Reveal Ceremony in 魔法屋 · 连抽 3 张命运 (zero vertical header jitter!)
  await page.evaluate(() => (document.body.dataset.theme = 'light'));
  const fateGame = newGame({ map: 'taiwan' }, 19);
  fateGame.spirits = {};
  fateGame.players[0].pos = magicTile.id;
  fateGame.players[0].prev = -1;
  fateGame.phase = 'magic';
  fateGame.magic = '现金最多的人';
  fateGame.players[0].cash = 200000;
  fateGame.players[0].hand = [];
  await load(fateGame);
  await loc('spell', 'fate').waitFor();
  await tap('spell', 'fate');
  await page.locator('.mp-fate-result').waitFor();
  assert.match(await page.locator('.mp-fate-result h3').innerText(), /连抽 3 张命运/);
  assert.equal(await page.locator('.mp-fate-card.is-open').count(), 1);
  assert.equal(await page.locator('.mp-fate-card.is-closed').count(), 2);
  const fateTop1 = await page.locator('.mp-fate-result .mp-sheet').evaluate((el) => Math.round(el.getBoundingClientRect().top));
  await shot('magic-fate-step1');
  await tap('revealFate', 2);
  assert.equal(await page.locator('.mp-fate-card.is-open').count(), 2);
  assert.equal(await page.locator('.mp-fate-card.is-closed').count(), 1);
  const fateTop2 = await page.locator('.mp-fate-result .mp-sheet').evaluate((el) => Math.round(el.getBoundingClientRect().top));
  assert.ok(Math.abs(fateTop2 - fateTop1) <= 1, `fate sheet jumped vertically: ${fateTop1} -> ${fateTop2}`);
  await tap('revealFate', 3);
  assert.equal(await page.locator('.mp-fate-card.is-open').count(), 3);
  assert.equal(await page.locator('.mp-fate-card.is-closed').count(), 0);
  await shot('magic-fate-all');
  await page.evaluate(() => (document.body.dataset.theme = 'dark'));
  await shot('magic-fate-all-dark');
  await tap('close');
  assert.equal(await page.locator('.mp-fate-result').count(), 0);
  await page.evaluate(() => {
    inst.destroy({ skipPersist: true });
    inst.unmount();
  });
  assert.equal(await page.locator('.spa-mp,.spa-shell-modal-open').count(), 0);
  assert.ok(modules.every((m) => m.endsWith('?beta')) && !modules.some((m) => m.includes('three-dice.mjs')));
  assert.deepEqual(errors, []);
  console.log('Monopoly Chromium regression passed');
} finally {
  await browser.close();
}
