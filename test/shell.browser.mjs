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
  await page.evaluate(() => window.__stCatCart.destroy());
  assert.equal(await page.locator('#spa-root').count(), 0);
  assert.deepEqual(errors, []);
  console.log(`Chromium passed: ${cold.size} modules per boot, two drawer updates, failed import, working lobby and teardown`);
} finally {
  await browser.close();
}
