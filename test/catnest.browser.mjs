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
      '.cn-card, .cn-modal-body, .cn-sheet, .cn-row, .cn-subtabs, .cn-quick-strip, .cn-modal-foot, .cn-subtab, .cn-btn, .cn-chip'
    )].filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
      .map((el) => [el.className, el.innerText.slice(0, 35), el.clientWidth, el.scrollWidth]));
    assert.deepEqual(overflow, [], label + JSON.stringify(overflow.slice(0, 8)));
    assert.doesNotMatch(await page.locator('.spa-cn-host').innerText(), /\d+\.\d+|约\s*\d+/, label);
    assert.deepEqual(errors, []);
  };
  await tab('pets');
  await checkMobile('孵化等待');
  assert.equal(await page.locator('.cn-col-right').count(), 0);
  assert.match(await page.locator('.cn-egg-card').innerText(), /后\s*\((?:明日)?\d+:\d+\)/);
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
  await page.click('[data-act="set-shop-cat"][data-cat="animal"]');
  await page.click('[data-node-key="shop:egg_ginger_curl"] [data-act="cart-add"]');
  await page.click('[data-modal="cart"]');
  await page.click('[data-act="cart-checkout"]');
  await tab('pets');
  await checkMobile('两枚蛋分别倒计时');
  assert.equal((await page.locator('.cn-egg-card').innerText()).match(/\d+(?:天|h|分钟|分)[^()]*?后\s*\((?:明日)?\d+:\d+\)/g)?.length, 2);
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
  assert.ok((await page.locator('.spa-cn-host').innerText()).includes('为菜园提速 +'));
  await tab('farm');
  await checkMobile('farm with stationed pet speed tag');
  assert.ok((await page.locator('.spa-cn-host').innerText()).includes('驻守 +'));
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
  await page.evaluate(() => inst.unmount());
  assert.deepEqual(errors, []);
  console.log('Chromium passed: native ESM, query propagation, morphdom, 15s ticks, IME, focus, drafts, scroll, remount');
} finally {
  await browser.close();
}
