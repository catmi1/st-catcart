// Run separately with Playwright available to Node. Intercept local assets without starting a server.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  const modules = new Set();
  page.on('pageerror', (err) => errors.push(String(err)));
  await page.route('**/*', async (route) => {
    const { origin, pathname, search } = new URL(route.request().url());
    if (origin !== 'https://catnest.test') return route.abort();
    if (pathname === '/') {
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8">
        <link rel="stylesheet" href="/style.css">
        <link rel="stylesheet" href="/games/catnest/styles/catnest.css">
        <body class="spa-root" style="margin:0;height:100vh;background:var(--spa-bg)">
        <script type="module">import { catnestGame } from '/games/catnest/index.js?browser';
          window.game = catnestGame;</script></body>` });
    }
    if (!/^\/(?:games\/catnest\/[\w/-]+\.js|shell\/(?:scheduler|dom-patch)\.js|vendor\/[\w-]+\.mjs|style\.css|games\/catnest\/styles\/catnest\.css)$/.test(pathname)) {
      return route.abort();
    }
    if (pathname === '/vendor/immer.mjs' && search === '?broken') return route.abort();
    const css = pathname.endsWith('.css');
    if (!css) modules.add(pathname + search);
    await route.fulfill({
      contentType: css ? 'text/css' : 'text/javascript',
      body: await fs.readFile(new URL('..' + pathname, import.meta.url)),
    });
  });
  await page.clock.install();
  await page.goto('https://catnest.test/');
  assert.deepEqual(errors, []);
  await page.waitForFunction(() => window.game);
  await page.evaluate(async () => {
    const { createScheduler } = await import('/shell/scheduler.js');
    const engine = await import(game.engineModuleUrl);
    const nowMs = Date.now();
    let saved = engine.createInitialCatnestState({ nowMs, seed: 20260615 });
    saved.gold = 20000;
    saved.level = 10;
    saved.xp = engine.DATA.LEVEL_XP_THRESHOLDS[9];
    for (let i = 0; i < 4; i++) {
      saved = engine.dispatchCatnestCommand(saved, { type: 'expand_facility', target: 'plot' }, nowMs).state;
    }
    for (const speciesId of ['chicken', 'chicken', 'cow']) {
      saved = engine.dispatchCatnestCommand(saved, { type: 'buy_animal', speciesId }, nowMs).state;
    }
    if (!engine.isValidCatnestState(saved)) throw Error('invalid fixture');
    window.ctx = {
      scheduler: createScheduler(), container: document.body,
      storage: { getGameData: () => saved, setGameData: (_, value) => { saved = value; } },
    };
    window.inst = game.mount(ctx);
    window.host = document.querySelector('.spa-cn-host');
    window.numberSelections = 0;
    const select = HTMLInputElement.prototype.setSelectionRange;
    HTMLInputElement.prototype.setSelectionRange = function (...args) {
      if (this.type === 'number') numberSelections++;
      return select.apply(this, args);
    };
  });
  assert.equal(await page.evaluate(() => inst.__test.getPatchMode()), 'morphdom');
  assert.equal([...modules].filter((url) => url.startsWith('/vendor/')).length, 6);
  for (const url of modules) assert.ok(url === '/shell/scheduler.js' || url.endsWith('?browser'), url);
  const tick = async () => {
    const before = await page.evaluate(() => inst.__test.getState().lastSettledAt);
    await page.clock.fastForward(15000);
    assert.ok(await page.evaluate(() => inst.__test.getState().lastSettledAt) > before);
    assert.deepEqual(errors, []);
  };
  const tab = (name) => page.click(`.cn-nav [data-tab="${name}"]`);
  const assertInMain = async (locator) => {
    assert.ok(await locator.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const main = el.closest('.cn-main').getBoundingClientRect();
      return box.top >= main.top - 1 && box.bottom <= main.bottom + 1;
    }));
  };
  const checkLayout = async () => {
    assert.ok(await page.evaluate(() => {
      const [hud, main, nav] = host.querySelectorAll('.cn-hud, .cn-main, .cn-nav');
      const rect = (el) => el.getBoundingClientRect();
      return rect(hud).bottom <= rect(main).top && rect(main).bottom <= rect(nav).top && rect(nav).bottom <= innerHeight + 1
        && host.scrollWidth <= host.clientWidth + 1 && main.scrollWidth <= main.clientWidth + 1;
    }));
  };
  await checkLayout();
  if (process.env.CATNEST_SCREENSHOT) await page.screenshot({ path: process.env.CATNEST_SCREENSHOT });
  const checkMobile = async (label) => {
    await checkLayout();
    const overflow = await page.evaluate(() => [...host.querySelectorAll(
      '.cn-card, .cn-modal-body, .cn-sheet, .cn-row, .cn-subtabs, .cn-quick-strip, .cn-modal-foot, .cn-subtab, .cn-btn, .cn-chip, .cn-ranch-times, .cn-action-note, .cn-plot-tile, .cn-plot-sub, .cn-timer'
    )].filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
      .map((el) => [el.className, el.innerText.slice(0, 35), el.clientWidth, el.scrollWidth]));
    assert.deepEqual(overflow, [], label + JSON.stringify(overflow.slice(0, 8)));
    assert.doesNotMatch(await page.locator('.spa-cn-host').innerText(), /\d+\.\d+|约\s*\d+|⁺|24:00|\d:\d\d\s*→|\d+min\b|\d(?:天|小时|分(?!数)|秒)/, label);
    assert.deepEqual(errors, []);
  };
  await tab('pets');
  await checkMobile('孵化等待');
  assert.equal(await page.locator('.cn-col-right').count(), 0);
  assert.match(await page.locator('.cn-egg-card').innerText(), /(?:明天 )?\d{2}:\d{2}/);
  await tab('shop');
  assert.ok(await page.evaluate(() => {
    const tabs = [...host.querySelectorAll('.cn-shop-tabs .cn-subtab')];
    const t0 = tabs[0]?.getBoundingClientRect().top;
    return tabs.length === 8 && tabs.every((el) => Math.abs(el.getBoundingClientRect().top - t0) <= 1 && el.scrollWidth <= el.clientWidth + 1);
  }), 'shop 8 category tabs stay on one single row');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => { document.body.dataset.theme = theme; }, theme);
    for (const cat of ['seed', 'animal', 'fry', 'feed', 'pet', 'tool', 'expand', 'furniture']) {
      await page.click(`[data-act="set-shop-cat"][data-cat="${cat}"]`);
      await checkLayout();
      assert.ok(await page.evaluate(() => {
        const rows = [...document.querySelectorAll('.cn-shop-row')];
        return rows.length && rows.every((row) => row.scrollWidth <= row.clientWidth + 1 &&
          row.querySelector('.cn-shop-row-act').getBoundingClientRect().width === 88 &&
          [...row.querySelectorAll('.cn-row-meta .cn-num')].every((el) => el.scrollWidth <= el.clientWidth + 1 &&
            el.getBoundingClientRect().right <= row.querySelector('.cn-shop-row-price').getBoundingClientRect().left));
      }), theme + '/' + cat);
    }
  }
  await page.click('[data-act="set-shop-cat"][data-cat="pet"]');
  await page.click('[data-node-key="shop:egg_ginger_curl"] [data-act="cart-add"]');
  await page.click('[data-modal="cart"]');
  await page.click('[data-act="cart-checkout"]');
  await tab('pets');
  await checkMobile('两枚蛋分别倒计时');
  assert.equal((await page.locator('.cn-egg-card').innerText()).match(/(?:明天 )?\d{2}:\d{2}/g)?.length, 2);
  await tab('shop');
  await page.click('[data-act="set-shop-cat"][data-cat="seed"]');
  const seed = page.locator('[data-node-key="shop:seed_wheat"]');
  const geometry = () => seed.evaluate((row) => [...row.children].map((el) => {
    const { left, width } = el.getBoundingClientRect();
    return [left, width];
  }));
  const track = await geometry();
  await seed.locator('[data-act="cart-add"]').click();
  assert.deepEqual(await geometry(), track);
  await page.click('[data-modal="cart"]');
  await page.click('[data-act="cart-checkout"]');
  assert.equal(await page.locator('.cn-modal-backdrop').count(), 0);
  assert.deepEqual(await page.evaluate(() => {
    const mistakes = [];
    for (const cls of ['cn-modal-foot', 'cn-actions', 'cn-actions-wrap']) {
      const group = document.createElement('div');
      group.className = cls;
      host.appendChild(group);
      for (let count = 1; count <= 7; count++) {
        group.insertAdjacentHTML('beforeend', '<button class="cn-btn cn-btn-sm">确认操作</button>');
        const rects = Array.from(group.children, (el) => el.getBoundingClientRect());
        const rows = new Set(rects.map((r) => r.top));
        if (rows.size !== (count <= 3 ? 1 : Math.ceil(count / 2)) ||
            (count >= 5 && count % 2 && rects.at(-1).width < rects[0].width * 2)) mistakes.push([cls, count]);
      }
      group.remove();
    }
    return mistakes;
  }), []);
  await tab('warehouse');
  const search = page.locator('[data-input="wh-search"]');
  await search.fill('小麦');
  await search.evaluate((el) => {
    window.field = el;
    el.setSelectionRange(0, 1, 'backward');
  });
  await tick();
  assert.deepEqual(await search.evaluate((el) => [
    el === field, document.activeElement === el, el.value, el.selectionStart, el.selectionEnd, el.selectionDirection,
  ]), [true, true, '小麦', 0, 1, 'backward']);
  await search.dispatchEvent('compositionstart');
  await search.evaluate((el) => {
    window.beforeIME = host.innerHTML;
    el.value = '番';
    el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
  });
  await tick();
  assert.equal(await page.evaluate(() => host.innerHTML === beforeIME && inst.__test.isComposing()), true);
  await search.evaluate((el) => {
    el.value = '番茄';
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  });
  assert.equal(await page.evaluate(() => inst.__test.getUiState().whSearch), '番茄');
  await tab('ranch');
  await page.click('[data-key="ranch:chicken"]');
  const checkRanchBars = async (count) => {
    const rows = page.locator('.cn-entity-list .cn-pet-bars');
    assert.equal(await rows.count(), count);
    for (const row of await rows.all()) {
      assert.deepEqual(await row.locator('.cn-pet-bar-head span').allTextContents(), ['饱食', '清洁', '寿命']);
      assert.ok(await row.evaluate(el => {
        const tracks = [...el.querySelectorAll('.cn-pet-bar-track')].map(t => t.getBoundingClientRect());
        return tracks.length === 3 && tracks.every(r => r.y === tracks[0].y && r.width > 0 && r.height > 0)
          && [...el.querySelectorAll('.cn-pet-bar-head')].every(h => h.scrollWidth <= h.clientWidth + 1);
      }), '三条同一行，数字不挤出');
    }
  };
  await checkRanchBars(4);
  const manage = page.locator('[data-key^="manage:"]');
  await manage.first().click();
  await manage.nth(1).click();
  const names = page.locator('[data-input="animal-rename"]');
  assert.equal(await names.count(), 2);
  await names.first().fill('雪团');
  await tick();
  assert.equal(await names.first().inputValue(), '雪团');
  assert.notEqual(await names.nth(1).inputValue(), '雪团');
  await page.locator('[data-act="rename-animal"]').first().click();
  assert.equal(await page.evaluate(() => inst.__test.getState().animals[0].name), '雪团');
  await page.click('[data-act="set-ranch-subtab"][data-sub="facilities"]');
  await page.click('[data-act="upgrade-feed-trough"]');
  await page.click('[data-act="fill-feed-trough"][data-qty="1"]');
  await tick();
  await page.click('[data-act="empty-feed-trough"][data-qty="1"]');
  assert.deepEqual(await page.evaluate(() => inst.__test.getState().feedTroughStock), {});
  await tab('warehouse');
  await search.fill('');
  await page.click('[data-act="select-wh-item"][data-id="seed_wheat"]');
  await page.click('[data-act="set-wh-rule-mode"][data-mode="keep"]');
  const amount = page.locator('[data-input="wh-keep-amount"]');
  await amount.fill('375');
  await tick();
  assert.equal(await amount.inputValue(), '375');
  assert.equal(await page.evaluate(() => numberSelections), 0);
  await page.click('[data-act="select-wh-item"][data-id="seed_cabbage"]');
  await page.click('[data-act="set-wh-rule-mode"][data-mode="keep"]');
  assert.notEqual(await amount.inputValue(), '375');
  await page.click('[data-act="select-wh-item"][data-id="seed_wheat"]');
  assert.equal(await amount.inputValue(), '375');
  await page.click('[data-act="set-wh-rule-mode"][data-mode="normal"]');
  await tab('ranch');
  const scroll = async (selector, prop = 'scrollTop') => {
    const el = page.locator(selector).first();
    const value = await el.evaluate((node, key) => { node[key] = 75; return node[key]; }, prop);
    assert.ok(value > 0, selector);
    await tick();
    assert.equal(await el.evaluate((node, key) => node[key], prop), value);
  };
  await page.click('[data-act="set-ranch-subtab"][data-sub="ranch"]');
  await scroll('.cn-main');
  await page.click('.cn-hud [data-modal="codex"]');
  await page.click('[data-act="set-codex-tab"][data-tab="recipes"]');
  await scroll('.cn-modal-body');
  await page.click('.cn-modal-close');
  assert.equal(await page.locator('.cn-modal-backdrop').count(), 0);
  await tab('farm');
  await page.setViewportSize({ width: 740, height: 370 });
  await page.evaluate(() => inst.onPrefsChange({ catnestLandscape: true }));
  assert.ok(await page.evaluate(() => {
    const [left, right] = [...host.querySelectorAll('.cn-col-left, .cn-col-right')].map((el) => el.getBoundingClientRect());
    return left.width > 0 && right.width > 0 && left.right <= right.left && left.top === right.top;
  }));
  await scroll('.cn-col-left');
  await page.click('[data-act="toggle-farm-advanced"]');
  await scroll('.cn-col-right');
  await checkLayout();
  await tab('ranch');
  await page.setViewportSize({ width: 360, height: 740 });
  await page.evaluate(() => inst.onPrefsChange({ catnestLandscape: false }));
  await tab('restaurant');
  assert.ok(await page.evaluate(() => {
    const col = host.querySelector('.cn-col-left').getBoundingClientRect();
    const tiles = [...host.querySelectorAll('.cn-plot-grid.is-stove-grid .cn-plot-tile')].map((el) => el.getBoundingClientRect());
    const sheet = host.querySelector('.cn-col-right .cn-sheet').getBoundingClientRect();
    const topBtns = [...host.querySelectorAll('.cn-chip-grid-2 > button')].map((el) => el.getBoundingClientRect());
    const cuisineBtns = [...host.querySelectorAll('[data-act="set-rest-cuisine"]')].map((el) => el.getBoundingClientRect());
    const chipsOk = cuisineBtns.every((r) => r.left >= sheet.left - 1 && r.right <= sheet.right + 1);
    // 开局 3 口灶台：3 个统一等宽方块，绝不把 3 号灶拉成异形长条
    const threeStovesClean = tiles.length === 3
      && Math.abs(tiles[0].width - tiles[1].width) <= 2
      && Math.abs(tiles[0].width - tiles[2].width) <= 2
      && Math.abs(tiles[0].top - tiles[1].top) <= 2;
    // 只看可做 + 更多选项严格 2 列等宽对齐，6 个菜系严格 3x2 等宽对齐
    const topRowAligned = topBtns.length === 2
      && Math.abs(topBtns[0].width - topBtns[1].width) <= 2
      && Math.abs(topBtns[0].top - topBtns[1].top) <= 2;
    const cuisineGridAligned = cuisineBtns.length === 6
      && cuisineBtns.every((r) => Math.abs(r.width - cuisineBtns[0].width) <= 2)
      && Math.abs(cuisineBtns[0].top - cuisineBtns[2].top) <= 2
      && Math.abs(cuisineBtns[3].top - cuisineBtns[5].top) <= 2;
    return threeStovesClean && chipsOk && topRowAligned && cuisineGridAligned;
  }));
  await page.evaluate(() => {
    inst.unmount();
    if (ctx.scheduler.pendingCount() || host.isConnected) throw Error('leaked mount');
    window.inst = game.mount(ctx);
  });
  await tab('process');
  await tick();
  assert.equal(await page.evaluate(() => inst.__test.getUiState().tab), 'process');
  await page.clock.fastForward(3600000);
  await page.evaluate(() => { inst.onResume(); inst.__test.click('close-modal'); });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => { document.body.dataset.theme = theme; }, theme);
    for (const name of ['farm', 'ranch', 'process', 'restaurant', 'pets', 'warehouse', 'shop']) {
      await tab(name);
      await checkMobile(theme + '/' + name);
      const subs = { ranch: ['ranch', 'pond', 'facilities'], pets: ['list', 'academy', 'jobs', 'expedition', 'furniture'],
        process: ['standard', 'feedbait', 'craft'] }[name] || [];
      for (const sub of subs) {
        await page.click(`[data-act="set-${name === 'pets' ? 'pet' : name}-subtab"][data-sub="${sub}"]`);
        await checkMobile(theme + '/' + sub);
      }
    }
    for (const modal of ['chores', 'commissions', 'codex', 'more']) {
      await page.click(`.cn-hud [data-modal="${modal}"]`);
      await checkMobile(theme + '/' + modal);
      if (modal === 'more') {
        await page.click('[data-modal="brief"]');
        await checkMobile(theme + '/brief');
      }
      await page.click('.cn-modal-close');
    }
    await page.click('[data-act="open-guide"]');
    await checkMobile(theme + '/guide');
    await page.click('.cn-modal-close');
    await page.click('[data-act="set-shop-cat"][data-cat="seed"]');
    await seed.locator('[data-act="cart-add"]').click();
    await page.click('[data-modal="cart"]');
    await checkMobile(theme + '/cart');
    await page.click('[data-act="cart-checkout"]');
  }
  await tab('restaurant');
  assert.equal(await page.locator('[data-act="jump-recipe-tree"]').count(), 0);
  assert.equal(await page.locator('[data-act="cook-dish"][data-recipe-id="tomato_egg_rice"]').isDisabled(), true);
  assert.equal(await page.locator('[data-act="cook-dish"][data-recipe-id="corn_crepe"]').isDisabled(), true);
  await tab('pets');
  await page.click('[data-act="set-pet-subtab"][data-sub="list"]');
  const petRows = page.locator('[data-act="select-pet"]');
  assert.equal(await petRows.count(), 2);
  const rename = page.locator('[data-input="pet-rename"]');
  await petRows.first().click();
  await page.click('[data-key^="pet_manage:"]');
  await rename.fill('小橘草稿');
  await petRows.nth(1).click();
  await page.click('[data-key^="pet_manage:"]');
  assert.notEqual(await rename.inputValue(), '小橘草稿');
  await rename.fill('二号草稿');
  await petRows.first().click();
  assert.equal(await rename.inputValue(), '小橘草稿');
  await page.click('[data-key^="pet_manage:"]');
  const petPersBtn = page.locator('[data-act="toggle-expand"][data-key^="pet_pers:"]').first();
  await petPersBtn.click();
  await checkMobile('pet personality expand');
  assert.ok((await page.locator('.spa-cn-host').innerText()).includes('性格「'));
  const petTalentBtn = page.locator('[data-act="toggle-expand"][data-key^="pet_talent:"]').first();
  await petTalentBtn.click();
  await checkMobile('pet talent expand');
  assert.ok((await page.locator('.spa-cn-host').innerText()).includes('天赋「'));
  await page.click('[data-act="select-pet-care-tab"][data-care="feed"]');
  assert.equal(await page.locator('[data-act="care-pet"][data-care="feed"]').isDisabled(), true);
  assert.ok((await page.locator('.cn-row-expand').textContent()).includes('体力 +25 · 心情 +10'));
  await page.clock.fastForward(3600000);
  await page.evaluate(() => { inst.onResume(); inst.__test.click('close-modal'); });
  const beforeFeed = await page.evaluate(() => inst.__test.getState().gold);
  await page.click('[data-act="care-pet"][data-care="feed"]');
  assert.equal(await page.evaluate(() => inst.__test.getState().gold), beforeFeed - 8);
  await page.click('[data-shop-item="cream_tuna_bowl"]');
  const bowl = page.locator('[data-node-key="shop:cream_tuna_bowl"]');
  await assertInMain(bowl);
  await bowl.locator('[data-act="cart-add"]').click();
  await page.click('[data-modal="cart"]');
  await page.click('[data-act="cart-checkout"]');
  await page.click('.cn-cart-bar [data-tab="pets"]');
  const prop = page.locator('[data-node-key="pet-prop:cream_tuna_bowl"]');
  await assertInMain(prop);
  await prop.locator('[data-act="care-pet"]').click();
  assert.equal(await page.evaluate(() => inst.__test.getState().inventory.cream_tuna_bowl.normal), 0);
  await page.click('[data-act="set-pet-subtab"][data-sub="academy"]');
  await page.click('[data-key="academy_certs"]');
  await checkMobile('academy certs');
  assert.ok((await page.locator('.spa-cn-host').innerText()).includes('驻灶台防糊时间 +25%'));
  await page.click('[data-act="set-pet-subtab"][data-sub="list"]');
  await page.click('[data-act="assign-station"][data-area="farm"]');
  await checkMobile('pet stationed farm');
  assert.ok((await page.locator('.spa-cn-host').innerText()).includes('驻守+'));
  await tab('farm');
  await checkMobile('farm with stationed pet speed tag');
  assert.ok((await page.locator('.spa-cn-host').innerText()).includes('驻守+'));
  await tab('pets');
  await page.click('[data-act="assign-station"][data-area=""]');
  // 牧场：点击动物性格标签显示效果 + 商店购入幼崽促长剂并直接加速幼年奶牛成年
  await tab('shop');
  await page.click('[data-act="set-shop-cat"][data-cat="tool"]');
  const tonicRow = page.locator('[data-node-key="shop:animal_growth_tonic"]');
  await tonicRow.locator('[data-act="cart-add"]').click();
  await page.click('[data-modal="cart"]');
  await page.click('[data-act="cart-checkout"]');
  await tab('ranch');
  await page.click('[data-act="set-ranch-subtab"][data-sub="ranch"]');
  assert.equal(await page.locator('[data-key="ranch:cow"]').count(), 0);
  const cowUid = await page.evaluate(() => inst.__test.getState().animals.find((a) => a.speciesId === 'cow').uid);
  const cow = page.locator(`[data-node-key="animal:${cowUid}"]`);
  const aniPersBtn = cow.locator('[data-act="toggle-expand"][data-key^="ani_pers:"]');
  await aniPersBtn.click();
  await checkMobile('ranch animal personality & growth tonic');
  assert.ok((await page.locator('.spa-cn-host').innerText()).includes('性格「'));
  const boostBefore = await page.evaluate(() => inst.__test.getState().animals.find((a) => a.speciesId === 'cow').growthBoostMs || 0);
  await cow.locator('[data-act="boost-animal-growth"][data-item-id="animal_growth_tonic"]').click();
  const boostAfter = await page.evaluate(() => inst.__test.getState().animals.find((a) => a.speciesId === 'cow').growthBoostMs || 0);
  assert.ok(boostAfter > boostBefore, 'growth tonic must advance juvenile cow growthBoostMs');
  await checkMobile('ranch after growth tonic');
  await cow.locator('[data-key^="manage:"]').click();
  await cow.locator('[data-input="animal-rename"]').fill('奶球');
  await tick();
  await cow.locator('[data-act="rename-animal"]').click();
  assert.match(await cow.innerText(), /奶球/);
  await cow.locator('[data-act="retire-animal"]').click();
  await cow.locator('[data-act="cancel-retire"]').click();
  await cow.locator('[data-act="feed-animal"]').click();
  await cow.locator('[data-act="clean-animal"]').click();
  assert.ok(await page.evaluate(() => {
    const a = inst.__test.getState().animals.find((a) => a.speciesId === 'cow');
    return a.cleanliness === 100 && a.fedUntilMs > Date.now() + 24 * 3600000;
  }));
  await tab('process');
  await page.click('[data-act="set-process-subtab"][data-sub="feedbait"]');
  for (const id of ['wheat_bran', 'rice_bran']) {
    await page.locator(`[data-act="open-item-source"][data-item-id="${id}"]`).first().click();
    await checkMobile('source ' + id);
    await page.click('[data-act="jump-item-source"][data-shop-cat="feed"]');
    await assertInMain(page.locator(`[data-node-key="shop:${id}"]`));
    await tab('process');
  }
  // 从真实简报进入单只和多只牧场卡，核对领产物、买药返回和设施定位。
  const chickenUid = await page.evaluate(() => {
    inst.unmount();
    const s = structuredClone(ctx.storage.getGameData('catnest'));
    const cow = s.animals.find((a) => a.speciesId === 'cow');
    const chicken = s.animals.filter((a) => a.speciesId === 'chicken')[1];
    cow.sick = chicken.sick = true;
    cow.pendingProducts.fine = 3;
    for (const id of ['forage', 'hay_bundle', 'fine_hay_bundle']) delete s.inventory[id];
    delete s.inventory.pet_medicine;
    delete s.inventory.animal_growth_tonic;
    delete s.inventory.animal_growth_elixir;
    s.insectBox = { unlocked: true, level: 1, count: 8, lastProducedAt: Date.now() };
    ctx.storage.setGameData('catnest', s);
    window.inst = game.mount(ctx);
    window.host = document.querySelector('.spa-cn-host');
    return chicken.uid;
  });
  const jumpBrief = async (selector) => {
    await page.click('.cn-hud [data-modal="more"]');
    await page.click('[data-modal="brief"]');
    await page.locator('.cn-modal-body [data-act="jump-alert"]' + selector).click();
  };
  await jumpBrief('[data-kind="insect_box_full"]');
  await assertInMain(page.locator('[data-node-key="insect-box"]'));
  await page.click('[data-act="collect-insect-box"]');
  assert.equal(await page.evaluate(() => inst.__test.getState().insectBox.count), 0);
  await jumpBrief(`[data-kind="animal_sick"][data-animal-uid="${cowUid}"]`);
  await assertInMain(cow);
  await cow.locator('[data-act="collect-animal"]').click();
  assert.equal(await page.evaluate(() => inst.__test.getState().animals.find((a) => a.speciesId === 'cow').pendingProducts.fine), 0);
  for (const item of ['hay_bundle', 'animal_growth_tonic', 'pet_medicine']) {
    await cow.locator(`[data-shop-item="${item}"]`).click();
    const row = page.locator(`[data-node-key="shop:${item}"]`);
    await assertInMain(row);
    if (item === 'pet_medicine') {
      await row.locator('[data-act="cart-add"]').click();
      await page.click('[data-modal="cart"]');
      await page.click('[data-act="cart-checkout"]');
    }
    await page.click(`[data-act="switch-tab"][data-return-key="animal:${cowUid}"]`);
    await assertInMain(cow);
  }
  await cow.locator('[data-act="heal-animal"]').click();
  assert.equal(await page.evaluate(() => inst.__test.getState().animals.find((a) => a.speciesId === 'cow').sick), false);
  await jumpBrief(`[data-kind="animal_sick"][data-animal-uid="${chickenUid}"]`);
  await assertInMain(page.locator(`[data-node-key="animal:${chickenUid}"]`));
  await checkMobile('多只动物跳转');
  // 竖屏五只小宠，逐只切换时名单原位不动，下方详情同步更新。
  await page.evaluate(async () => {
    const engine = await import(game.engineModuleUrl);
    inst.unmount();
    let s = structuredClone(ctx.storage.getGameData('catnest'));
    s.level = 13;
    s.xp = engine.DATA.LEVEL_XP_THRESHOLDS[12];
    s.pets = ['团栗', '豆包', '糯米', '奶泡', '栗子'].map((name, i) => ({
      ...structuredClone(s.pets[0]), name, uid: 'pet_' + i, status: 'idle', sick: false, stamina: 100,
      task: null, stationRole: null, careAgeMs: 245 * 3600000, stage: 'full_bloom',
    }));
    s.inventory.ration = { normal: 5, fine: 0, prime: 0 };
    s.expeditions.maps.shallow_creek.runs = 1;
    s.expeditions.maps.red_orchard.runs = 1;
    const sent = engine.dispatchCatnestCommand(s, { type: 'start_expedition', mapId: 'red_orchard', petIds: ['pet_3'] }, Date.now());
    if (!sent.ok || !engine.isValidCatnestState(sent.state)) throw Error('invalid expedition fixture');
    ctx.storage.setGameData('catnest', sent.state);
    window.inst = game.mount(ctx);
    window.host = document.querySelector('.spa-cn-host');
    inst.__test.click('close-modal');
  });
  await tab('pets');
  await page.click('[data-act="set-pet-subtab"][data-sub="list"]');
  assert.equal(await petRows.count(), 5);
  const mainScroll = () => page.locator('.cn-main').evaluate((node) => node.scrollTop);
  await petRows.first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const listTop = await mainScroll();
  assert.ok(listTop > 0);
  for (const i of [1, 3, 4, 2, 0]) {
    const row = petRows.nth(i);
    await assertInMain(row);
    await row.click();
    assert.equal(await mainScroll(), listTop, 'selecting a pet must not scroll to care details');
    assert.equal(await page.locator('[data-act="select-pet"].is-selected').getAttribute('data-uid'), 'pet_' + i);
    assert.equal(await page.locator('.cn-col-right .cn-sheet-head > span').first().innerText(), ['团栗', '豆包', '糯米', '奶泡', '栗子'][i]);
  }
  await tick();
  assert.equal(await mainScroll(), listTop);
  await page.click('[data-act="set-pet-subtab"][data-sub="expedition"]');
  await page.click('[data-act="select-exp-map"][data-map-id="stone_bridge"]');
  await page.click('[data-act="toggle-exp-pet"][data-uid="pet_4"]');
  const depart = page.locator('[data-act="start-custom-expedition"]');
  await depart.scrollIntoViewIfNeeded();
  assert.equal(await depart.isDisabled(), true);
  const full = page.getByText('探险队已满', { exact: false });
  await assertInMain(full);
  assert.match(await full.innerText(), /Lv\.15 可同时派 2 队[\s\S]*最早归队/);
  await checkMobile('探险队满');
  // 同一屏幕坐标连续点击，不让自动定位掩盖控件位移。
  await page.evaluate(() => {
    inst.unmount();
    const s = structuredClone(ctx.storage.getGameData('catnest'));
    for (const [id, normal] of Object.entries({ cabbage: 6, seed_wheat: 4, fry_bass: 3, bug_meat_bait: 3 })) {
      s.inventory[id] = { normal, fine: 0, prime: 0 };
    }
    s.ponds.flowing.unlocked = true;
    ctx.storage.setGameData('catnest', s);
    window.inst = game.mount(ctx);
    window.host = document.querySelector('.spa-cn-host');
    inst.__test.click('close-modal');
  });
  const tapSamePoint = async (selector, times) => {
    const btn = page.locator(selector);
    await btn.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const start = await btn.boundingBox();
    const x = start.x + start.width / 2;
    const y = start.y + start.height / 2;
    for (let i = 0; i < times; i++) {
      const box = await btn.boundingBox();
      assert.ok(box && Math.abs(box.y + box.height / 2 - y) <= 1, selector + ' moved on tap ' + (i + 1));
      assert.ok(await btn.isEnabled());
      await page.mouse.click(x, y);
    }
  };
  await tab('farm');
  await page.click('[data-act="select-farm-crop"][data-crop-id="wheat"]');
  await tapSamePoint('[data-act="plant-selected"]', 4);
  assert.equal(await page.evaluate(() => inst.__test.getState().plots.filter(p => p.cropId === 'wheat').length), 4);
  assert.ok(await page.locator('[data-act="plant-selected"]').isDisabled());
  await tab('restaurant');
  await page.click('[data-key="rest_ready"]');
  await tapSamePoint('[data-act="cook-dish"][data-recipe-id="stir_cabbage"]', 3);
  assert.ok(await page.locator('[data-act="cook-dish"][data-recipe-id="stir_cabbage"]').isDisabled());
  assert.equal(await page.evaluate(() => inst.__test.getState().restaurant.stoves.filter(s => s.status === 'cooking').length), 3);
  await page.clock.fastForward(3650000);
  await page.evaluate(() => { inst.onResume(); inst.__test.click('close-modal'); });
  await page.click('[data-act="select-stove"][data-stove-id="0"]');
  await tapSamePoint('[data-act="serve-dish"]', 3);
  assert.equal(await page.evaluate(() => inst.__test.getState().restaurant.stoves.filter(s => s.status === 'idle').length), 3);
  await tab('ranch');
  await page.click('[data-act="set-ranch-subtab"][data-sub="pond"]');
  await page.click('[data-act="select-pond-pool"][data-pool-id="flowing"]');
  await tapSamePoint('[data-act="stock-pond"]', 2);
  await page.clock.fastForward(6 * 3600000);
  await page.evaluate(() => { inst.onResume(); inst.__test.click('close-modal'); });
  await checkMobile('整塘水质');
  assert.equal(await page.locator('[data-act="harvest-pond"][data-king="keep"]').count(), 2);
  for (let i = 0; i < 2; i++) await page.locator('[data-act="harvest-pond"][data-king="keep"]').first().click();
  assert.match(await page.locator('[data-node-key="pool:flowing"]').innerText(), /整塘水质 63%/);
  await page.click('[data-act="stock-pond"]');
  await page.click('[data-act="clean-pond"]:not([data-purifier])');
  assert.match(await page.locator('[data-node-key="pool:flowing"]').innerText(), /整塘水质 100%/);
  // 截图中的 70% 活水塘。普通换水一次扣整塘费用，连续点按不再付费。
  await page.clock.fastForward(144 * 60000);
  await page.evaluate(() => { inst.onResume(); inst.__test.click('close-modal'); });
  const pondCard = page.locator('[data-node-key="pool:flowing"]');
  const wash = pondCard.locator('[data-act="clean-pond"]:not([data-purifier])');
  const waterBar = pondCard.locator('.cn-pond-water-bar');
  const firstSlot = pondCard.locator('[data-node-key="pond-slot:flowing:0"]');
  assert.match(await pondCard.innerText(), /整塘水质 85%/);
  assert.match(await pondCard.innerText(), /预计可收/);
  assert.doesNotMatch(await pondCard.innerText(), /预计熟/);
  assert.equal(await wash.innerText(), '清塘 · 3 金');
  const beforeWashBox = await wash.boundingBox();
  const beforeSlotBox = await firstSlot.boundingBox();
  const beforeBarBox = await waterBar.boundingBox();
  assert.ok(beforeWashBox && beforeSlotBox && beforeBarBox);
  assert.ok(beforeWashBox.width < beforeSlotBox.width * 0.6, `清塘按钮应紧凑右置，不应占满整行: ${beforeWashBox.width} vs ${beforeSlotBox.width}`);
  assert.ok(beforeBarBox.y + beforeBarBox.height < beforeSlotBox.y, '整塘水质栏应位于养殖位列表上方且清晰隔开');
  const gold = () => page.evaluate(() => inst.__test.getState().gold);
  const beforeWash = await gold();
  await wash.dblclick();
  assert.equal(await gold(), beforeWash - 3);
  assert.match(await pondCard.innerText(), /整塘水质 100%/);
  assert.ok(await wash.isDisabled());
  const afterSlotBox = await firstSlot.boundingBox();
  assert.ok(afterSlotBox && Math.abs(afterSlotBox.y - beforeSlotBox.y) <= 1, `清塘前后养殖位不应跳动: ${beforeSlotBox.y} -> ${afterSlotBox?.y}`);
  await checkMobile('提前清塘');
  // 保持折叠，在同一位置连续收取。两种品质分别入仓，旁边的牛奶不动。
  await page.evaluate(() => {
    inst.unmount();
    const s = structuredClone(ctx.storage.getGameData('catnest'));
    s.furniture.tool_cabinet.built = false;
    const [first, second] = s.animals.filter(a => a.speciesId === 'chicken');
    first.pendingProducts = { normal: 0, fine: 2, prime: 0 };
    second.pendingProducts = { normal: 0, fine: 0, prime: 3 };
    s.animals.find(a => a.speciesId === 'cow').pendingProducts.normal = 4;
    ctx.storage.setGameData('catnest', s);
    window.inst = game.mount(ctx);
    window.host = document.querySelector('.spa-cn-host');
    inst.__test.click('close-modal');
  });
  await tab('ranch');
  await page.click('[data-act="set-ranch-subtab"][data-sub="ranch"]');
  const chickenCard = page.locator('[data-node-key="species:chicken"]');
  const pickup = '[data-node-key="species:chicken"] > .cn-actions-wrap > [data-act="collect-species-animals"], [data-node-key="species:chicken"] > .cn-actions-wrap > [data-act="collect-animal"]';
  const eggCounts = () => page.evaluate(() => {
    const s = inst.__test.getState();
    return [s.inventory.egg?.fine || 0, s.inventory.egg?.prime || 0, s.animals.find(a => a.speciesId === 'cow').pendingProducts.normal];
  });
  const [fine, prime] = await eggCounts();
  await checkRanchBars(2);
  assert.equal(await chickenCard.locator('.cn-row-expand').count(), 0);
  assert.equal(await page.locator(pickup).innerText(), '收鸡蛋 (5)');
  assert.equal(await page.locator(pickup).evaluate(el => getComputedStyle(el).backgroundColor),
    await cow.locator('[data-act="collect-animal"]').evaluate(el => getComputedStyle(el).backgroundColor));
  const checkCollectAlignment = async () => {
    const rows = await page.locator('.cn-actions-wrap:has(> [data-act="collect-animal"]), .cn-actions-wrap:has(> [data-act="collect-species-animals"])').evaluateAll(els =>
      els.map(row => {
        const last = row.lastElementChild;
        return last.dataset.act.startsWith('collect-') && Math.abs(last.getBoundingClientRect().right - row.getBoundingClientRect().right) < 1
          && last.getBoundingClientRect().top === row.firstElementChild.getBoundingClientRect().top;
      }));
    assert.ok(rows.length >= 2 && rows.every(Boolean), JSON.stringify(rows));
  };
  await checkCollectAlignment();
  await page.locator(pickup).first().click();
  assert.deepEqual(await eggCounts(), [fine + 2, prime + 3, 4]);
  assert.ok(await page.locator(pickup).isDisabled());
  assert.equal(await chickenCard.locator('.cn-row-expand').count(), 0);
  await checkMobile('折叠直接收产物');
  await page.evaluate(() => {
    inst.unmount();
    const s = structuredClone(ctx.storage.getGameData('catnest'));
    s.furniture.tool_cabinet.built = true;
    s.furniture.round_mat.built = true;
    for (const a of s.animals) if (a.speciesId === 'chicken') a.pendingProducts.fine = 2;
    ctx.storage.setGameData('catnest', s);
    window.inst = game.mount(ctx);
    window.host = document.querySelector('.spa-cn-host');
    inst.__test.click('close-modal');
  });
  await tab('ranch');
  await page.click('[data-act="set-ranch-subtab"][data-sub="ranch"]');
  const batch = chickenCard.locator('[data-act="collect-species-animals"]');
  assert.equal(await batch.innerText(), '收鸡蛋 (4)');
  await checkMobile('工具柜收同种');
  await batch.click();
  assert.deepEqual(await eggCounts(), [fine + 6, prime + 3, 4]);
  assert.ok(await batch.isDisabled());
  assert.equal(await chickenCard.locator('.cn-row-expand').count(), 0);
  await checkCollectAlignment();
  await chickenCard.locator('[data-key="ranch:chicken"]').click();
  await checkCollectAlignment();
  await checkMobile('逐只照料');
  // 展开收产物时，外框位置/宽高与个体行边距都不能跳动（含多位数产物与 4 键顶栏）。
  const snapChickenFrame = () => page.evaluate(() => {
    const card = document.querySelector('[data-node-key="species:chicken"]');
    const row = card.querySelector('.cn-row');
    const strip = document.querySelector('.cn-quick-strip');
    const rect = el => {
      const b = el.getBoundingClientRect();
      return [b.x, b.y, b.width, b.height].map(n => Math.round(n * 10) / 10);
    };
    return {
      card: rect(card),
      row: rect(row),
      rowPad: getComputedStyle(row).padding,
      strip: rect(strip),
    };
  });
  for (const [w, clickInner] of [[360, true], [390, false]]) {
    await page.setViewportSize({ width: w, height: 740 });
    await page.evaluate(() => {
      inst.unmount();
      const s = structuredClone(ctx.storage.getGameData('catnest'));
      s.furniture.tool_cabinet.built = true;
      s.furniture.round_mat.built = true;
      s.furniture.paw_basin.built = true;
      const chickens = s.animals.filter(a => a.speciesId === 'chicken');
      chickens[0].pendingProducts = { normal: 12, fine: 0, prime: 0 };
      chickens[1].pendingProducts = { normal: 0, fine: 0, prime: 0 };
      ctx.storage.setGameData('catnest', s);
      window.inst = game.mount(ctx);
      window.host = document.querySelector('.spa-cn-host');
      inst.__test.click('close-modal');
    });
    await tab('ranch');
    await page.click('[data-act="set-ranch-subtab"][data-sub="ranch"]');
    await chickenCard.locator('[data-key="ranch:chicken"]').click();
    const beforeFrame = await snapChickenFrame();
    const collectBtn = clickInner
      ? chickenCard.locator('.cn-row').first().locator('[data-act="collect-animal"]')
      : chickenCard.locator('[data-act="collect-species-animals"]');
    await collectBtn.click();
    const afterFrame = await snapChickenFrame();
    assert.deepEqual(afterFrame, beforeFrame, `收鸡蛋后芦花鸡外框/个体行不应移位 (${w}px)`);
  }
  await page.setViewportSize({ width: 360, height: 740 });
  await page.evaluate(() => {
    inst.unmount();
    const s = structuredClone(ctx.storage.getGameData('catnest'));
    const p = s.pets[0];
    Object.assign(p, { name: '糯米', status: 'station', stationRole: { area: 'ranch' }, task: null, sick: false,
      stamina: 100, careAgeMs: 125 * 3600000, stage: 'flower_tail', talents: [] });
    p.certs.husbandry = 1;
    s.insectBox.unlocked = true;
    s.inventory.live_bug = { normal: 10, fine: 0, prime: 0 };
    for (const a of s.animals) a.fedUntilMs = Date.now() + (41 * 60 + 57) * 60000;
    ctx.storage.setGameData('catnest', s);
    window.inst = game.mount(ctx);
    window.host = document.querySelector('.spa-cn-host');
    inst.__test.click('close-modal');
  });
  await tab('ranch');
  await page.click('[data-act="set-ranch-subtab"][data-sub="ranch"]');
  await checkMobile('牧渔1级效果');
  assert.equal(await page.locator('.cn-duty-pets').innerText(), '驻守小宠：糯米（牧渔1级）');
  assert.deepEqual(
    (await page.locator('.cn-duty-tags .cn-tag').allTextContents()).slice().sort(),
    ['驻守+18%', '口粮+15%', '自动喂养', '满箱收虫'].sort(),
  );
  assert.ok(await page.locator('.cn-quick-strip:has(> .cn-duty-title)').evaluate(el => {
    const help = el.querySelector('.cn-help-btn').getBoundingClientRect();
    const pets = el.querySelector('.cn-duty-pets').getBoundingClientRect();
    const tags = [...el.querySelectorAll('.cn-duty-tags .cn-tag')];
    return pets.top >= help.bottom - 1
      && tags.every(tag => tag.getBoundingClientRect().top >= pets.bottom - 1 && !tag.classList.contains('cn-tag-ok'));
  }));
  await chickenCard.locator('[data-key="ranch:chicken"]').click();
  await checkMobile('驻守时逐只照料');
  await checkCollectAlignment();
  const checkRanchTimes = async () => {
    assert.ok(await page.locator('[data-act="feed-animal"] .cn-action-note').evaluateAll(notes =>
      notes.length > 0 && notes.every(note => {
        const gain = getComputedStyle(note);
        const button = getComputedStyle(note.parentElement);
        return /^\+(?:\d+h(?:\d+m)?|\d+m)$/.test(note.innerText) && parseFloat(gain.fontSize) < parseFloat(button.fontSize)
          && Number(gain.opacity) < 1 && Number(gain.fontWeight) < Number(button.fontWeight)
          && note.offsetHeight < 15;
      })));
    assert.ok(await page.locator('.cn-ranch-times').evaluateAll(rows =>
      rows.some(row => row.children.length === 2) && rows.every(row =>
        [...row.children].every(cell => Math.abs(cell.offsetTop - row.firstElementChild.offsetTop) < 2
          && parseFloat(getComputedStyle(cell.querySelector('b')).fontSize) > parseFloat(getComputedStyle(cell.querySelector('small')).fontSize)))));
  };
  await checkRanchTimes();
  await chickenCard.locator('[data-key^="manage:"]').first().click();
  assert.match(await chickenCard.innerText(), /余粮 41h57m\/\d+h/);
  await page.setViewportSize({ width: 320, height: 690 });
  await checkMobile('窄屏展开动物详情');
  await checkRanchTimes();
  await checkCollectAlignment();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.locator('.cn-duty-title .cn-help-btn').click();
  await checkMobile('牧场帮助');
  await page.evaluate(() => inst.__test.click('close-modal'));
  await page.evaluate(() => {
    inst.unmount();
    const s = structuredClone(ctx.storage.getGameData('catnest'));
    const p = s.pets[0];
    p.stationRole.area = 'processing';
    p.certs.cooking = 2;
    s.processingAuto.enabled = true;
    s.processingAuto.targets.flour = { targetQty: 4, useQuality: 'normal' };
    for (const id of ['flour', 'wheat']) s.inventory[id] = { normal: 0, fine: 0, prime: 0 };
    ctx.storage.setGameData('catnest', s);
    window.inst = game.mount(ctx);
    window.host = document.querySelector('.spa-cn-host');
    inst.__test.click('close-modal');
  });
  await tab('process');
  await checkMobile('常备库存线折叠');
  const target = page.locator('[data-node-key="proc-target:flour"]');
  assert.equal(await target.count(), 0);
  await page.click('[data-key="proc_targets"]');
  await checkMobile('常备库存线展开');
  await target.locator('[data-delta="2"]').click();
  assert.equal(await page.evaluate(() => inst.__test.getState().processingAuto.targets.flour.targetQty), 6);
  await page.click('[data-key="proc_targets"]');
  assert.equal(await target.count(), 0);
  // Load two independent cartridge versions. A rejected dependency must leave the current one usable.
  for (const version of ['first', 'second']) {
    await page.evaluate(async (version) => {
      const next = await import('/games/catnest/index.js?' + version);
      if (next.catnestGame === game) throw Error('stale module');
      inst.unmount();
      window.game = next.catnestGame;
      window.inst = game.mount(ctx);
    }, version);
    for (const url of [...modules].filter((src) => src.endsWith('?browser'))) {
      assert.ok(modules.has(url.replace('?browser', '?' + version)), url);
    }
  }
  await assert.rejects(page.evaluate(async () => { await import('/games/catnest/index.js?broken'); }),
    /Failed to fetch dynamically imported module/);
  await tab('warehouse');
  await tick();
  assert.equal(await page.evaluate(() => inst.__test.getUiState().tab), 'warehouse');
  // 重现夜里查看 24h 甘蔗的情况，固定本地时间，避免受执行日期影响。
  await page.evaluate(() => inst.unmount());
  await page.clock.setFixedTime(await page.evaluate(() => new Date(2026, 11, 31, 20, 38).getTime()));
  await page.evaluate(async () => {
    const engine = await import(game.engineModuleUrl);
    const nowMs = Date.now();
    const started = nowMs - (8 * 60 + 21) * 60000;
    const state = engine.createInitialCatnestState({ nowMs: started, seed: 20260615 });
    state.level = 14;
    state.xp = engine.DATA.LEVEL_XP_THRESHOLDS[13];
    for (const id of ['seed_sugarcane', 'anti_bug_powder']) state.inventory[id] = { normal: 1, fine: 0, prime: 0 };
    const planted = engine.dispatchCatnestCommand(state, { type: 'plant_crop', plotId: 0, cropId: 'sugarcane', batchHours: 24, antiBug: true }, started);
    if (!planted.ok) throw Error(planted.reason);
    const watered = engine.dispatchCatnestCommand(planted.state, { type: 'water_plot', plotId: 0 }, started);
    if (!watered.ok) throw Error(watered.reason);
    const s = engine.advanceCatnestTime(watered.state, nowMs);
    if (!engine.isValidCatnestState(s)) throw Error('甘蔗存档无效');
    ctx.storage.setGameData('catnest', s);
    window.inst = game.mount(ctx);
    window.host = document.querySelector('.spa-cn-host');
    inst.__test.click('close-modal');
  });
  await tab('farm');
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 740 });
    await checkMobile('甘蔗周期与跨日成熟 ' + width);
    const cane = page.locator('[data-node-key="plot:0"]');
    assert.match(await cane.locator('.cn-plot-top').innerText(), /#1 地块\s+24h/);
    assert.equal(await cane.locator('.cn-plot-name').innerText(), '甘蔗');
    assert.match(await cane.locator('.cn-plot-sub').innerText(), /明天 12:17\s*熟\s+15h39m后/);
    assert.ok(await cane.locator('.cn-timer').evaluate(el => {
      const clock = el.querySelector('b'), duration = el.querySelector('small');
      return parseFloat(getComputedStyle(clock).fontSize) > parseFloat(getComputedStyle(duration).fontSize);
    }));
    const detail = page.locator('[data-node-key="plot-care:0"]');
    assert.ok(await detail.evaluate(el => el.getBoundingClientRect().height < 180), '紧凑地块详情卡高度不应臃肿');
  }

  // 实测 v0.14.1.1：360px 竖屏下自动饲料槽、仓库详情、仓库分类与饲料加工可喂动物+基础干粮
  await page.setViewportSize({ width: 360, height: 740 });
  await page.evaluate(async () => {
    const engine = await import(game.engineModuleUrl);
    inst.unmount();
    const nowMs = Date.now();
    const s = engine.createInitialCatnestState({ nowMs, seed: 20270102 });
    s.level = 16;
    s.xp = engine.DATA.LEVEL_XP_THRESHOLDS[15];
    s.feedTroughLevel = 1;
    s.feedTroughStock = { grain_poultry_feed: 15, nutri_poultry_feed: 20, hay_bundle: 5 };
    for (const [id, qty] of [
      ['forage', 12], ['live_bug', 10], ['grain_poultry_feed', 45], ['cabbage', 12],
      ['wheat', 10], ['corn', 6], ['seed_wheat', 5], ['fry_clam', 3], ['crucian', 2],
      ['flour', 4], ['herb_bait', 5], ['basic_compost', 4], ['pearl', 1],
    ]) {
      s.inventory[id] = { normal: qty, fine: 0, prime: 0 };
    }
    ctx.storage.setGameData('catnest', s);
    window.inst = game.mount(ctx);
    window.host = document.querySelector('.spa-cn-host');
    inst.__test.click('close-modal');
  });

  // 1) 自动饲料槽按钮全部在容器内换行铺开，无横向溢出截断
  await tab('ranch');
  await page.click('[data-act="set-ranch-subtab"][data-sub="facilities"]');
  await checkMobile('自动饲料槽按钮不裁切');
  const troughOverflow = await page.locator('[data-node-key="trough-sheet"]').evaluate((sheet) => {
    const sr = sheet.getBoundingClientRect();
    return [...sheet.querySelectorAll('[data-act="select-trough-feed"]')].map((btn) => {
      const br = btn.getBoundingClientRect();
      return { text: btn.innerText, rightOver: br.right - sr.right };
    }).filter((x) => x.rightOver > 1);
  });
  assert.deepEqual(troughOverflow, [], '自动饲料槽按钮不得溢出右侧边框');

  // 2) 仓库顶部直出 8 分类、分组正常，谷物禽料详情标签不竖排、文字零重叠零右溢出
  await tab('warehouse');
  await checkMobile('仓库分类与详情排版');
  assert.equal(await page.locator('[data-act="set-wh-cat"]').count(), 8);
  await page.click('[data-act="set-wh-cat"][data-cat="feed_bait"]');
  await page.click('[data-node-key="wh:grain_poultry_feed"]');
  await checkMobile('仓库粮饵详情不重叠');
  const kvCheck = await page.locator('.cn-col-right .cn-sheet').evaluate((sheet) => {
    const sr = sheet.getBoundingClientRect();
    const issues = [];
    for (const row of sheet.querySelectorAll('.cn-kv.is-detail')) {
      const k = row.querySelector('.cn-kv-k');
      const v = row.querySelector('.cn-kv-v');
      const kr = k.getBoundingClientRect();
      const vr = v.getBoundingClientRect();
      if (kr.height > 28) issues.push(`label wrapped vertically: ${k.innerText} (${kr.height}px)`);
      if (kr.right > vr.left + 1) issues.push(`label overlaps value: ${k.innerText}`);
      if (vr.right > sr.right + 1) issues.push(`value overflows sheet: ${v.innerText}`);
    }
    return issues;
  });
  assert.deepEqual(kvCheck, [], '仓库详情键值对不得竖排挤压、重叠或右溢出');

  // 3) 加工→饲料与饵展示可喂动物，并可直接制作基础干粮
  await tab('process');
  await page.click('[data-act="set-process-subtab"][data-sub="feedbait"]');
  await checkMobile('饲料加工可喂动物与基础干粮');
  const grainCardText = await page.locator('[data-node-key="craft:grain_poultry_feed"]').innerText();
  assert.match(grainCardText, /可喂：芦花鸡、青头鸭、花背鹌鹑、白羽鹅/);
  const rationCard = page.locator('[data-node-key="craft:ration_craft"]');
  assert.match(await rationCard.innerText(), /基础干粮 ×3/);
  await rationCard.locator('[data-act="craft-feed-bait"][data-qty="1"]').click();
  assert.equal(await page.evaluate(() => inst.__test.getState().inventory.ration?.normal || 0), 3);

  await page.evaluate(() => inst.unmount());
  assert.deepEqual(errors, []);
  console.log('Chromium passed: native ESM, query propagation, morphdom, 15s ticks, IME, focus, drafts, scroll, remount');
} finally {
  await browser.close();
}
