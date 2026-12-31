// Standalone Chromium regression. Serve every request from the checkout or an in-memory response.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 370, height: 740 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  const modules = new Map();
  const pulls = [];
  let version = 5;
  let failImport = false;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const req = route.request();
    const { origin, pathname, search } = new URL(req.url());
    if (origin === 'https://api.github.com' && search === '?ref=beta') {
      return route.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*' }, json: { version: '0.12.0.' + (version + 1) },
      });
    }
    if (origin !== 'https://shell.test') return route.abort();
    if (pathname === '/') {
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <meta charset="utf-8"><meta name="viewport" content="width=device-width">
        <body><script type="module" src="/index.js"></script></body>` });
    }
    if (pathname === '/api/extensions/discover') return route.fulfill({ json: [] });
    if (pathname === '/api/extensions/version') return route.fulfill({ json: { isUpToDate: true } });
    if (pathname === '/api/extensions/update') {
      pulls.push(req.postDataJSON());
      version++;
      return route.fulfill({ json: {} });
    }
    if (pathname === '/manifest.json') return route.fulfill({ json: { channel: 'beta', version: '0.12.0.' + version } });
    if (!/^\/(?:index\.js|style\.css|(?:shell|games|vendor)\/[\w/-]+\.(?:m?js|css))$/.test(pathname)) return route.abort();
    if (failImport && pathname === '/shell/drawer.js') return route.abort();
    const css = pathname.endsWith('.css');
    if (!css && pathname !== '/index.js') {
      if (!modules.has(search)) modules.set(search, new Set());
      modules.get(search).add(pathname);
    }
    return route.fulfill({
      contentType: css ? 'text/css' : 'text/javascript',
      body: await fs.readFile(new URL('..' + pathname, import.meta.url)),
    });
  });

  await page.goto('https://shell.test/');
  await page.click('.spa-fab');
  await page.click('[data-launch-game="catnest"]');
  await page.waitForSelector('.spa-cn-host');
  const cold = new Set(modules.get(''));
  assert.ok(cold.has('/vendor/immer.mjs') && cold.has('/shell/drawer.js'));
  async function update() {
    await page.click('.spa-settings-btn');
    await page.click('[data-shell-act="check-update"]');
    await page.click('.spa-update-modal-host [data-shell-act="do-update"]');
  }
  for (const next of [6, 7]) {
    await update();
    await page.waitForFunction((v) => window.__stCatCart.version === v, '0.12.0.' + next);
    await page.waitForSelector('.spa-cn-host');
    assert.equal(await page.locator('#spa-root').count(), 1);
    assert.equal(modules.size, next - 4);
    const query = [...modules.keys()].at(-1);
    assert.match(query, /^\?v=\d+$/);
    assert.deepEqual(modules.get(query), cold);
    assert.deepEqual(await page.evaluate(() => [...new Set([...document.styleSheets].map((s) => new URL(s.href).search))]), [query]);
  }
  failImport = true;
  await update();
  await page.waitForFunction(() => document.querySelector('.spa-upd-status')?.textContent.includes('热重载失败'));
  assert.equal(await page.evaluate(() => window.__stCatCart.version), '0.12.0.7');
  assert.equal(pulls.length, 3);
  await page.click('[data-shell-act="close-update-modal"]');
  await page.click('[data-shell-act="close-drawer"]');
  await page.click('[data-shell-act="back"]');
  await page.waitForSelector('[data-launch-game="catnest"]');
  // Exercise the real launcher at phone width, including first-run overlays.
  await page.setViewportSize({ width: 360, height: 740 });
  const ready = await page.locator('.spa-game-ready[data-launch-game]').evaluateAll(
    (nodes) => nodes.map((el) => el.dataset.launchGame));
  const games = ['2048', 'blackjack', 'catnest', 'freecell', 'go', 'gomoku', 'mahjong', 'minesweeper', 'monopoly',
    'snake', 'spider', 'sudoku', 'tetris', 'texasholdem', 'watersort'];
  for (const id of games) assert.ok(ready.includes(id), id);
  const act = (name) => page.locator(`.spa-body [data-act="${name}"]`).first().click();
  const checkPhone = async (id) => {
    const body = page.locator('.spa-body');
    assert.equal(await page.locator('.spa-error-box').count(), 0, id);
    assert.ok(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.innerText.trim()), id);
    assert.doesNotMatch(await body.innerText(), /\d+\.\d+|约\s*\d+|NaN|undefined/, id);
    assert.deepEqual(errors, [], id);
  };
  for (const id of games) {
    await page.click(`[data-launch-game="${id}"]`);
    await page.waitForSelector(`.spa-shell[data-game="${id}"] .spa-body > *`);
    await checkPhone(id);
    if (id === '2048') {
      const board = page.locator('.spa-2048-board');
      const before = await board.innerText();
      await page.keyboard.press('ArrowLeft');
      if (await page.locator('.spa-2048-undo').isDisabled()) await page.keyboard.press('ArrowRight');
      await act('undo');
      assert.equal(await board.innerText(), before);
    } else if (id === 'minesweeper') {
      await page.click('.spa-ms-mode-btn[data-mode="flag"]');
      const corner = page.locator('.spa-ms-cell[data-index="0"]');
      await corner.click();
      assert.equal(await page.locator('.spa-ms-cell.is-flagged').count(), 1);
      await corner.click();
      assert.equal(await page.locator('.spa-ms-cell.is-flagged').count(), 0);
    } else if (id === 'freecell') {
      await page.click('.spa-fc-mode-btn[data-mode="manual"]');
      await page.locator('.spa-fc-card:not(.is-covered)').first().click();
      await page.locator('.spa-fc-freecell.is-empty').first().click();
      await act('undo');
      assert.equal(await page.locator('.spa-fc-freecell.is-empty').count(), 4);
    } else if (id === 'spider') {
      await act('deal');
      await act('undo');
    } else if (id === 'sudoku') {
      await act('hint');
      assert.equal(await page.locator('[data-role="hints"]').innerText(), '1');
      await act('undo');
    } else if (id === 'watersort') {
      await page.locator('.spa-ws-bottle:not(.is-empty):not(.is-complete)').first().click();
      await page.locator('.spa-ws-bottle.is-empty').first().click();
      await act('undo');
    } else if (id === 'snake') {
      await page.click('.spa-sn-overlay-btns [data-act="start"]');
      await page.click('.spa-sn-run-key[data-act="pause"]');
      await page.waitForSelector('.spa-sn-overlay-btns [data-act="resume"]');
    } else if (id === 'tetris') {
      await page.click('.spa-tt-holdkey:not(.is-used)');
      await page.waitForSelector('.spa-tt-holdkey.is-used');
      await page.click('.spa-tt-sys-btn[data-tt-act="pause"]');
    } else if (id === 'mahjong') {
      assert.match(await page.locator('.spa-mj-onboarding').innerText(), /更多 → 番型速查/);
      for (const preset of ['hometown', 'guobiao', 'sichuan', 'riichi']) {
        if (preset !== 'hometown') {
          await act('open-mode-modal');
          await page.click(`[data-act="pick-preset"][data-preset-id="${preset}"]`);
          await act('apply-mode-modal');
        }
        await page.waitForSelector(`[data-role="onboarding-guide"][data-preset-id="${preset}"]`);
        assert.ok(await page.locator('.spa-mj-status-bar').evaluate((bar) => {
          const tops = [...bar.querySelectorAll('button')].filter((b) => b.offsetWidth).map((b) => b.getBoundingClientRect().top);
          return bar.scrollWidth <= bar.clientWidth + 1 && Math.max(...tops) - Math.min(...tops) <= 2;
        }), preset);
        await act('toggle-more-menu');
        await act('toggle-guide');
        const formula = await page.locator('.spa-mj-guide-formula').innerText();
        assert.doesNotMatch(formula, /\d+\.\d+/);
        if (preset === 'riichi') assert.match(formula, /庄家加半/);
        await act('close-guide');
        await checkPhone(preset);
      }
    } else if (id === 'monopoly') {
      await page.click('[data-mp="close"]');
      await page.click('[data-mp="start"]');
      await page.waitForSelector('.mp-world [data-mp="tile"]');
    } else if (id === 'go' || id === 'gomoku') {
      if (id === 'go') await act('close-tut');
      await act('toggle-advisor');
      const board = page.locator(`[data-role="${id === 'go' ? 'go' : 'gm'}-board-svg"]`);
      await board.click();
      await page.waitForFunction(() => !document.querySelector('.spa-body [data-act="undo"]').disabled);
      await act('undo');
    } else if (id === 'texasholdem' || id === 'blackjack') {
      if (await page.locator('.spa-body [data-act="close-guide"]').count()) await act('close-guide');
      if (id === 'blackjack') {
        await act('rebet');
        await act('deal');
        assert.equal(await page.locator('[data-act="deal"]').count(), 0);
      } else {
        await act('toggle-advice');
        await act('toggle-advice');
        await act('action-call');
      }
    }
    await checkPhone(id);
    await page.click('[data-shell-act="back"]');
    await page.waitForSelector('[data-launch-game="catnest"]');
  }
  for (const id of ['go', 'gomoku']) {
    await page.click(`[data-launch-game="${id}"]`);
    assert.equal(await page.locator('[data-act="close-tut"]').count(), 0);
    assert.match(await page.locator('.spa-body [data-act="toggle-advisor"]').innerText(), /关/);
    await page.click('[data-shell-act="back"]');
  }
  console.log(`360px passed: ${games.length} cartridges, including Monopoly, four Mahjong guides and both boards`);
  await page.evaluate(() => window.__stCatCart.destroy());
  assert.equal(await page.locator('#spa-root').count(), 0);
  assert.deepEqual(errors, []);
  console.log(`Chromium passed: ${cold.size} modules per boot, two drawer updates, failed import, working lobby and teardown`);
} finally {
  await browser.close();
}
