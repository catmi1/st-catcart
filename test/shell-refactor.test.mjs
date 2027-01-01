import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createLiteDom } from './dom-lite.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = ['shell', 'games', 'vendor'].flatMap((dir) =>
  fs.readdirSync(path.join(root, dir), { recursive: true })
    .filter((name) => /\.m?js$/.test(name)).map((name) => path.join(dir, name)));
const tracked = files.filter(
  (file) => /^(shell|games\/(?:catnest|monopoly)|vendor)\//.test(file)
    && file !== 'vendor/panzoom.mjs' // Retained on disk, replaced by d3-zoom on the game map.
    && file !== 'games/monopoly/ui/art.js' // Kept only for the no-<rect> regression test in monopoly.test.mjs.
    && file !== 'vendor/katago-engine.mjs'
    && file !== 'vendor/dealbreaker-engine.mjs'
    && file !== 'vendor/three-dice.mjs', // Lazy-loaded when Monopoly mounts so lobby startup stays light.
);

test('runtime modules have no static imports or re-exports, missing queries or cycles', () => {
  // Use the native ESM parser: module requests include side effects, namespace and named re-exports.
  execFileSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', `
    import { SourceTextModule } from 'node:vm';
    import { readFileSync } from 'node:fs';
    import assert from 'node:assert/strict';
    for (const file of process.argv.slice(1)) {
      const mod = new SourceTextModule(readFileSync(file, 'utf8'), { identifier: file });
      assert.deepEqual(mod.moduleRequests ?? mod.dependencySpecifiers, [], file);
    }
  `, ...files], { cwd: root });

  const graph = new Map();
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    const edges = [];
    const query = file.startsWith('shell/') ? 'shellQuery' : 'query';
    const relative = /\bimport\(\s*new URL\(`(\.{1,2}\/[^$`]+)\$\{(\w+)\}`, import\.meta\.url\)\.href\s*\)/g;
    for (const [, specifier, variable] of source.matchAll(relative)) {
      assert.equal(variable, query, file);
      assert.ok(source.includes(`const ${query} = new URL(import.meta.url).search;`), file);
      edges.push(path.join(path.dirname(file), specifier));
    }
    let imports = edges.length;
    if (file === 'shell/registry.js') {
      assert.ok(source.includes('import(new URL(`${relPath}${shellQuery}`, baseUrl).href)'));
      assert.ok(source.includes('loadGameCatalog(baseUrl, shellQuery = new URL(import.meta.url).search)'));
      imports++;
      const targets = [...source.matchAll(/safeLoadModule\(baseUrl, '(\.\/games\/[^']+)', '\w+', shellQuery\)/g)];
      assert.equal(targets.length, source.match(/\bsafeLoadModule\(/g).length - 1);
      edges.push(...targets.map(([, specifier]) => path.normalize(specifier)));
    }
    assert.equal(imports, source.match(/\bimport\s*\(/g)?.length || 0, file);
    graph.set(file, edges);
  }
  const seen = new Set();
  function visit(file, chain) {
    assert.ok(graph.has(file), 'missing ' + file);
    assert.ok(!chain.includes(file), [...chain, file].join(' -> '));
    if (seen.has(file)) return;
    for (const target of graph.get(file)) visit(target, [...chain, file]);
    seen.add(file);
  }
  for (const file of files) visit(file, []);
});

test('runtime avoids host toastr and shared result cards stay centered, scrollable and themed', () => {
  for (const file of ['index.js', ...files]) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /\btoastr\b/, file);
  }
  const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
  assert.match(css, /\.spa-result\s*\{[^}]*position: absolute;[^}]*align-items: center;[^}]*justify-content: center;/);
  assert.match(css, /\.spa-result-card\s*\{[^}]*max-height: 100%;[^}]*overflow-y: auto;[^}]*background: var\(--spa-surface\)/);
  assert.match(css, /\.spa-result\[data-overlay="won"\] .spa-result-card \{ border-color: var\(--spa-gold\)/);
  assert.match(css, /\.spa-toast\s*\{[^}]*left: 50%;[^}]*bottom:[^}]*pointer-events: none;[^}]*background: var\(--spa-surface\)/);
  assert.match(css, /\.spa-toast\[data-kind="warning"\].*var\(--spa-warn-border\)/);
  assert.match(css, /\.spa-toast\[data-kind="error"\].*var\(--spa-danger-border\)/);
});

test('beta order uses numeric fourth segments and preserves the app export', async () => {
  const { compareSemver } = await import('../shell/app.js?compat');
  assert.equal(compareSemver, (await import('../shell/updater.js?compat')).compareSemver);
  const versions = ['0.12.0', '0.12.0.5', '0.12.0.6', '0.12.0.10', '0.12.1', '0.13.0'];
  for (const [i, a] of versions.entries()) {
    for (const [j, b] of versions.entries()) assert.equal(compareSemver(a, b), Math.sign(i - j));
  }
  assert.equal(compareSemver('v0.12.1.0', '0.12.1'), 0);
});

function setupHost(t) {
  const env = createLiteDom();
  const { document: doc } = env;
  const prior = globalThis.window;
  const win = globalThis.window = doc.createElement('window');
  t.after(() => {
    win.__stCatCart?.destroy();
    globalThis.window = prior;
    env.restore();
  });
  doc.body = env.container;
  doc.head = doc.createElement('head');
  doc.getElementById = (id) => doc.body.children.find((node) => node.id === id);
  doc.querySelectorAll = () => doc.head.children;
  const create = doc.createElement;
  doc.createElement = (tag) => {
    const el = create(tag);
    if (tag === 'link') el.addEventListener = undefined;
    if (tag === 'div') {
      const query = el.querySelector.bind(el);
      el.querySelector = (selector) => {
        const action = selector.match(/^\[data-shell-act="(.+)"\]$/)?.[1];
        if (!action) return query(selector);
        return query('.spa-header')?.children.flatMap((row) => row.children)
          .find((btn) => btn.dataset?.shellAct === action);
      };
    }
    return el;
  };
  return win;
}

async function until(predicate) {
  const deadline = performance.now() + 5000;
  while (!predicate()) {
    assert.ok(performance.now() < deadline, 'timed out waiting for shell boot');
    await delay(10);
  }
}

test('real bootstrap, two hot reloads, import rejection, mount rollback and recovery', async (t) => {
  const win = setupHost(t);
  const resolved = [];
  let rejectDrawer = false;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const result = next(specifier, context);
      if (result.url.startsWith('file:')) {
        const file = path.relative(root, fileURLToPath(result.url));
        if (files.includes(file)) resolved.push([file, new URL(result.url).search]);
        if (rejectDrawer && file === 'shell/drawer.js') throw new Error('missing drawer');
      }
      return result;
    },
  });
  t.after(() => hooks.deregister());
  const stamp = 1777777777000;
  t.mock.method(Date, 'now', () => stamp);
  let version = '0.12.0.5';
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.match(url, /\/manifest\.json/);
    return { ok: true, json: async () => ({ version, channel: 'beta' }) };
  });
  const rootEl = () => document.getElementById('spa-root');
  function checkStyles(query) {
    assert.ok(document.head.children.length >= 13);
    for (const link of document.head.children) assert.equal(new URL(link.getAttribute('href')).search, query);
  }
  function checkVersion(query) {
    assert.equal(win.__stCatCart.version, version);
    assert.equal(document.body.children.length, 1);
    assert.match(rootEl().querySelector('.spa-ver').textContent || rootEl().querySelector('.spa-ver').innerHTML, /测试版/);
    const seen = new Set();
    for (const [file, search] of resolved.splice(0)) {
      assert.equal(search, query, file);
      seen.add(file);
    }
    assert.ok(!seen.has('vendor/panzoom.mjs'), 'the obsolete zoom engine must stay unloaded');
    assert.ok(!seen.has('games/monopoly/ui/art.js'), 'legacy Monopoly artwork must stay unloaded');
    for (const file of tracked) assert.ok(seen.has(file), 'not loaded: ' + file);
    checkStyles(query);
  }
  await import('../index.js?bootstrap-test');
  await until(() => win.__stCatCart);
  checkVersion('');
  rootEl().querySelector('.spa-fab').dispatch('click');
  const launch = { dataset: { launchGame: 'catnest' }, closest: () => launch };
  rootEl().querySelector('.spa-backdrop').dispatch('click', { target: launch });
  assert.ok(rootEl().querySelector('.spa-cn-host'));
  const listeners = win.listenerCount();
  for (let round = 0; round < 2; round++) {
    version = '0.12.0.' + (6 + round);
    const old = rootEl();
    const reload = win.__stCatCart.hotReload();
    assert.equal(await win.__stCatCart.hotReload(), false);
    assert.equal(await reload, true);
    assert.notEqual(rootEl(), old);
    assert.equal(old.querySelector('.spa-fab').listenerCount(), 0);
    assert.equal(win.listenerCount(), listeners);
    assert.ok(rootEl().querySelector('.spa-cn-host'));
    checkVersion('?v=' + (stamp + round));
  }

  const good = win.__stCatCart;
  const beforeFailure = rootEl();
  rejectDrawer = true;
  await assert.rejects(good.hotReload(), /missing drawer/);
  rejectDrawer = false;
  assert.equal(win.__stCatCart, good);
  assert.equal(rootEl(), beforeFailure);
  checkStyles('?v=' + (stamp + 1));

  let failOnce = true;
  win.SillyTavern = { getContext() {
    if (failOnce) {
      failOnce = false;
      throw new Error('mount rejected');
    }
    return null;
  } };
  version = '0.12.0.8';
  const log = t.mock.method(console, 'error', () => {});
  await assert.rejects(good.hotReload(), /mount rejected/);
  assert.equal(log.mock.callCount(), 1);
  assert.equal(win.__stCatCart.version, '0.12.0.7');
  assert.notEqual(rootEl(), beforeFailure);
  assert.equal(document.body.children.length, 1);
  assert.equal(win.listenerCount(), listeners);
  assert.ok(rootEl().querySelector('.spa-cn-host'));
  assert.equal(rootEl().querySelector('.spa-toast').dataset.kind, 'error');
  assert.equal(win.__stCatCartHotRestore, undefined);
  checkStyles('?v=' + (stamp + 1));
  resolved.length = 0;
  assert.equal(await good.hotReload(), true);
  checkVersion('?v=' + (stamp + 4));
  win.__stCatCart.destroy();
  assert.equal(win.listenerCount(), 0);
  assert.equal(document.listenerCount('keydown'), 0);
  assert.equal(document.body.children.length, 0);
});

async function mountShell(t, options = {}) {
  setupHost(t);
  const { mount } = await import('../shell/app.js?host');
  const { createScheduler } = await import('../shell/scheduler.js?host');
  const { createStorageManager } = await import('../shell/storage.js?host');
  const { createSoundEngine } = await import('../shell/sound.js?host');
  const cleanup = mount({
    createScheduler, createStorageManager, createSoundEngine, GAME_CATALOG: [],
    getGameEntry: () => null, autoCheckUpdate: false, ...options,
  });
  t.after(cleanup);
  return cleanup;
}

for (const channel of ['beta', 'main']) {
  test(`update sources stay on ${channel} through API and CDN failures`, async (t) => {
    const requests = [];
    const cleanup = await mountShell(t, {
      updateChannel: channel,
      localVersion: '0.12.0.9',
      fetchImpl: async (url, options) => {
        requests.push({ url, options });
        if (url.includes('jsdelivr.net')) return { ok: true, json: async () => ({ version: '0.12.0.10' }) };
        return { ok: false, status: 503 };
      },
    });
    const result = await cleanup.__test.checkExtensionUpdate();
    assert.deepEqual(result, { hasUpdate: true, latestRemoteVersion: '0.12.0.10' });
    const sources = requests.slice(2);
    assert.equal(sources.length, 3);
    const [api, raw, cdn] = sources.map(({ url }) => new URL(url));
    assert.equal(api.hostname, 'api.github.com');
    assert.equal(api.searchParams.get('ref'), channel);
    assert.equal(raw.hostname, 'raw.githubusercontent.com');
    assert.ok(raw.pathname.endsWith('/' + channel + '/manifest.json'));
    assert.ok(cdn.pathname.endsWith('@' + channel + '/manifest.json'));
    for (const { options } of sources) assert.equal(options.cache, 'no-store');
    assert.equal(document.body.querySelector('.spa-update-dot').hidden, false);
  });
}

test('cleanup cancels leaderboard and update body reads, releases the FAB and revokes save downloads', async (t) => {
  const signals = [];
  const fetchPending = async (_, { signal }) => ({
    ok: true,
    json: () => new Promise((_, reject) => {
      signals.push(signal);
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  });
  t.mock.method(globalThis, 'fetch', fetchPending);
  const cleanup = await mountShell(t, { fetchImpl: fetchPending });
  const { body } = document;
  const fab = body.querySelector('.spa-fab');
  const release = t.mock.method(fab, 'releasePointerCapture');
  fab.dispatch('pointerdown', { pointerId: 7, clientX: 40, clientY: 40 });
  const revoke = t.mock.method(URL, 'revokeObjectURL');
  const create = document.createElement;
  document.createElement = (tag) => {
    const el = create(tag);
    if (tag === 'a') el.click = () => {};
    return el;
  };
  const target = {
    dataset: { shellAct: 'export-save' },
    closest: (selector) => selector === '[data-shell-act]' ? target : null,
  };
  body.querySelector('.spa-backdrop').dispatch('click', { target });
  assert.equal(revoke.mock.callCount(), 0);
  let finishRead;
  const input = body.querySelector('.spa-file-input');
  const save = JSON.parse(cleanup.__test.exportSaveText());
  save.prefs.theme = 'light';
  const before = cleanup.__test.getPrefs().theme;
  input.files = [{ text: () => new Promise((resolve) => { finishRead = resolve; }) }];
  input.dispatch('change');
  const updates = cleanup.__test.checkExtensionUpdate();
  const boards = cleanup.__test.refreshLeaderboardBoards();
  await until(() => signals.length === 2);
  cleanup();
  cleanup();
  assert.equal(revoke.mock.callCount(), 1);
  assert.deepEqual(release.mock.calls.map((call) => call.arguments), [[7]]);
  assert.equal(input.listenerCount(), 0);
  assert.equal(fab.listenerCount(), 0);
  assert.ok(signals.every((signal) => signal.aborted));
  finishRead(JSON.stringify(save));
  await Promise.all([updates, boards]);
  assert.equal(cleanup.__test.getPrefs().theme, before);
  assert.equal(cleanup.__test.getSyncEpoch(), 1);
});

test('a conflict that arrives during hot preload prevents teardown', async (t) => {
  const { STORAGE_KEY } = await import('../shell/storage.js');
  const cleanup = await mountShell(t);
  cleanup.__test.openArcade();
  cleanup.prepareReload();
  const incoming = { ...cleanup.__test.getStorageSnapshot(), writerTabId: 'other', updatedAt: Date.now() + 500 };
  assert.ok(cleanup.__test.handleStorageEvent({ key: STORAGE_KEY, newValue: JSON.stringify(incoming) }));
  assert.throws(() => cleanup.prepareReload(), /冲突/);
  assert.ok(cleanup.__test.isOpen());
  assert.ok(cleanup.__test.isConflictLocked());
});

test('generation fallback preserves pending replies over reload without replaying the cue', async (t) => {
  const events = new Map();
  const cues = [];
  const win = setupHost(t);
  win.SillyTavern = { getContext: () => ({
    eventTypes: { GENERATION_ENDED: 'end', CHAT_CHANGED: 'chat' },
    eventSource: {
      on: (key, fn) => events.set(key, fn),
      off: (key, fn) => { if (events.get(key) === fn) events.delete(key); },
    },
  }) };
  const { mount } = await import('../shell/app.js?notice');
  const { createScheduler } = await import('../shell/scheduler.js?notice');
  const { createStorageManager } = await import('../shell/storage.js?notice');
  const boot = () => mount({
    createScheduler, createStorageManager, GAME_CATALOG: [], getGameEntry: () => null, autoCheckUpdate: false,
    createSoundEngine: () => ({ play: (cue) => cues.push(cue), dispose() {}, setMuted() {}, getMuted: () => false, suspend() {} }),
  });
  const first = boot();
  t.after(first);
  first.__test.openArcade();
  events.get('end')(42);
  events.get('end')(42);
  win.__stCatCartHotRestore = first.snapshot();
  first();
  assert.equal(events.size, 0);
  const second = boot();
  t.after(second);
  assert.equal(second.snapshot().replyState, 'bar');
  assert.equal(cues.filter((cue) => cue === 'st_reply').length, 1);
  events.get('chat')();
  assert.equal(second.snapshot().replyState, 'none');
});

test('replacing a save during sync releases upload and board locks, ignores late replies and drains new changes', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', (url, { signal, method }) => new Promise((resolve) => {
    calls.push({ method, signal, finish: (syncedAt) => resolve({ ok: true, json: async () => ({ syncedAt }) }) });
  }));
  const api = (await mountShell(t)).__test;
  const save = JSON.parse(api.exportSaveText());
  save.records = api.getRecords();
  save.records.profile.nickname = 'first';
  api.applyImportSaveText(JSON.stringify(save));
  const oldAuto = api.maybeAutoSyncLeaderboard({ force: true });
  const oldBoards = api.refreshLeaderboardBoards();
  assert.deepEqual(calls.map((c) => c.method), ['POST', 'GET']);
  save.records.profile.nickname = 'second';
  api.applyImportSaveText(JSON.stringify(save));
  assert.ok(calls.every((c) => c.signal.aborted));
  const newAuto = api.maybeAutoSyncLeaderboard();
  const newBoards = api.refreshLeaderboardBoards();
  assert.equal(calls.length, 4);
  await api.maybeAutoSyncLeaderboard({ force: true });
  calls[0].finish(111);
  calls[1].finish(111);
  await Promise.all([oldAuto, oldBoards]);
  assert.equal(api.getRecords().lastSyncAt, 0);
  await api.refreshLeaderboardBoards({ force: true });
  assert.equal(calls.length, 4);
  calls[2].finish(222);
  calls[3].finish(222);
  await Promise.all([newAuto, newBoards]);
  assert.equal(calls.length, 5, 'the queued change belongs to the second save');
  calls[4].finish(333);
  await until(() => api.getRecords().lastSyncAt === 333);

  const manual = api.submitLeaderboardSync();
  api.applyImportSaveText(JSON.stringify(save));
  const nextManual = api.submitLeaderboardSync();
  assert.equal(calls.length, 7);
  calls[5].finish(444);
  await manual;
  await api.submitLeaderboardSync();
  assert.equal(calls.length, 7);
  calls[6].finish(555);
  await nextManual;
  assert.equal(api.getRecords().lastSyncAt, 555);
});

test('all declared preferences survive a save round trip and all cartridge preference writers are registered', async () => {
  const { createDefaultRoot, validateAndMigrateRoot } = await import('../shell/storage.js');
  const save = createDefaultRoot();
  const keys = new Set(Object.keys(save.prefs));
  for (const file of files.filter((file) => !file.startsWith('vendor/'))) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    for (const [, key, toggle] of source.matchAll(/\bupdatePrefs?(?:\?\.)?\(\{\s*(\w+)|data-pref="(\w+)"/g)) {
      assert.ok(keys.has(key || toggle), file + ' ' + (key || toggle));
    }
  }
  for (const [key, value] of Object.entries(save.prefs)) {
    if (typeof value === 'boolean' && key !== 'leftHanded') save.prefs[key] = !value;
  }
  Object.assign(save.prefs, {
    theme: 'light', fabPos: { x: 18, y: 20, side: 'left' }, gameOrder: ['go', 'snake'],
    goConfirmTap: true, lastGameId: 'gomoku',
  });
  assert.deepEqual(validateAndMigrateRoot(save).prefs, save.prefs);
});

test('Go and Gomoku release listeners, pending AI and worker on unmount without overwriting a replacement save', async (t) => {
  const { createScheduler } = await import('../shell/scheduler.js');
  const { goGame } = await import('../games/go/index.js');
  const { gomokuGame } = await import('../games/gomoku/index.js');
  const env = createLiteDom();
  const original = globalThis.Worker;
  t.after(() => {
    env.restore();
    if (original === undefined) delete globalThis.Worker;
    else globalThis.Worker = original;
  });
  let workers = 0;
  globalThis.Worker = class {
    constructor() { workers++; }
    postMessage() {}
    terminate() { workers--; }
  };
  for (const game of [goGame, gomokuGame]) {
    const scheduler = createScheduler();
    let writes = 0;
    const ctx = {
      scheduler, container: env.container, getPrefs: () => ({ goTutorialDismissed: true }),
      storage: { getGameData: () => null, setGameData: () => writes++ },
    };
    const inst = game.mount(ctx);
    const host = env.container.children[0];
    assert.equal(host.listenerCount('click'), 1);
    assert.equal(workers, game === goGame ? 1 : 0);
    let pending;
    if (game === goGame) {
      const { createInitialGoState } = await import('../games/go/engine.js');
      const { getDeepGoAdviceAsync, chooseGoMoveAsync } = await import('../games/go/ai.js');
      const state = createInitialGoState();
      pending = Promise.all([getDeepGoAdviceAsync(state), chooseGoMoveAsync(state, { difficulty: 'hard' })]);
    }
    inst.unmount({ skipPersist: true });
    if (pending) assert.deepEqual(await pending, [null, null]);
    inst.destroy();
    assert.equal(writes, 0);
    assert.equal(host.listenerCount('click'), 0);
    assert.equal(workers, 0);
    game.mount(ctx).unmount();
    assert.equal(writes, 1);
    assert.equal(workers, 0);
  }
});

test('Go asks for fresh advice after undo when the AI replies on the same point to a different opening', async (t) => {
  const { goGame } = await import('../games/go/index.js');
  const { createInitialGoState, dispatchGoCommand } = await import('../games/go/engine.js');
  const env = createLiteDom();
  const original = globalThis.Worker;
  const positions = [];
  let saved = createInitialGoState({ difficulty: 'hard' });
  for (const i of [2, 0]) saved = dispatchGoCommand(saved, { type: 'place', row: i, col: i }).state;
  globalThis.Worker = class {
    postMessage({ id, payload }) {
      if (payload?.moves.length === 2) positions.push(payload.moves);
      const i = payload?.moves.length === 1 ? 0 : 4;
      queueMicrotask(() => this.onmessage?.({ data: { id, ok: true, result: { row: i, col: i } } }));
    }
    terminate() {}
  };
  let inst;
  t.after(() => {
    inst?.unmount({ skipPersist: true });
    env.restore();
    if (original === undefined) delete globalThis.Worker;
    else globalThis.Worker = original;
  });
  inst = goGame.mount({
    container: env.container, getPrefs: () => ({ goTutorialDismissed: true }),
    storage: { getGameData: () => saved, setGameData: (_, state) => { saved = state; } },
  });
  const host = env.container.children[0];
  const click = (act) => {
    const button = host.querySelector('.spa-go-action-dock').children.find((child) => child.dataset?.act === act);
    assert.ok(button && button.getAttribute('disabled') == null, act);
    // LiteElement only supports tag, ID and class selectors.
    button.closest = (selector) => selector === '[data-act]' ? button : null;
    host.dispatch('click', { target: button });
  };
  await delay(0);
  assert.equal(positions.length, 1);
  click('undo');
  assert.equal(saved.moves.length, 0);
  click('pass');
  await until(() => saved.moves.length === 2);
  assert.equal(positions.length, 2);
  assert.deepEqual(positions[0][1], positions[1][1]);
  assert.notDeepEqual(positions[0][0], positions[1][0]);
});

test('a stale fatal callback cannot evict a new session and backup failure never claims success', async (t) => {
  const errors = [];
  const cleanup = await mountShell(t, {
    storageBackend: {
      getItem() { return null; },
      setItem(key) { if (key.includes('backup')) throw Error('no space'); },
    },
    getGameEntry: () => ({
      name: '测试卡带',
      module: {
        mount({ onFatalError, storage }) {
          errors.push(onFatalError);
          if (errors.length === 3) onFatalError(Error('boot failure'));
          storage.setGameData('fixture', { valid: true });
          return { unmount({ skipPersist }) {
            if (!skipPersist) storage.setGameData('fixture', { valid: false });
          } };
        },
      },
    }),
  });
  const shell = cleanup.__test;
  shell.openArcade();
  shell.launchGame('fixture');
  shell.launchGame('fixture');
  errors[0](Error('stale'));
  assert.equal(shell.getActiveGameId(), 'fixture');
  errors[1](Error('failed'));
  assert.equal(shell.getActiveGameId(), null);
  assert.deepEqual(shell.getGameData('fixture'), { valid: true });
  const fallback = document.body.querySelector('.spa-error-box');
  assert.match(fallback.innerHTML, /自动备份失败/);
  assert.doesNotMatch(fallback.innerHTML, /已经自动备份/);
  const target = fallback.querySelector('.spa-btn-primary');
  target.closest = (selector) => selector === '[data-shell-act]' ? target : null;
  document.body.querySelector('.spa-backdrop').dispatch('click', { target });
  assert.equal(shell.getActiveGameId(), null);
  assert.deepEqual(shell.getGameData('fixture'), { valid: true });
  assert.match(target.textContent, /确认清空/);
  shell.launchGame('fixture');
  assert.equal(shell.getActiveGameId(), null);
  assert.deepEqual(shell.getGameData('fixture'), { valid: true });
  assert.match(document.body.querySelector('.spa-error-box').innerHTML, /boot failure/);
});

test('finished reply auto-scrolls latest message to top only while arcade is open, including virtualized layouts', async (t) => {
  const events = new Map();
  const win = setupHost(t);
  win.SillyTavern = { getContext: () => ({
    eventTypes: {
      MESSAGE_RECEIVED: 'message_received',
      CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
      GENERATION_ENDED: 'generation_ended',
      CHAT_CHANGED: 'chat_changed',
    },
    eventSource: {
      on: (key, fn) => {
        if (!events.has(key)) events.set(key, []);
        events.get(key).push(fn);
      },
      off: (key, fn) => {
        const list = events.get(key);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
    },
  }) };
  const emit = (key, ...args) => {
    for (const fn of [...(events.get(key) || [])]) fn(...args);
  };

  // Simulate a virtualized #chat where mesEl.offsetTop === 0 (inside transform row)
  // while getBoundingClientRect reflects real viewport-relative positions.
  const scrollCalls = [];
  let chatScrollTop = 24600;
  const mesTopInContent = 23400;
  let mesHeight = 1800;
  const chatTop = 48;
  const chatHeight = 600;
  const mesEl = {
    offsetTop: 0,
    getBoundingClientRect: () => ({
      top: chatTop + (mesTopInContent - chatScrollTop),
      bottom: chatTop + (mesTopInContent - chatScrollTop) + mesHeight,
      height: mesHeight,
    }),
  };
  const chatEl = {
    id: 'chat',
    scrollHeight: 25200,
    clientHeight: chatHeight,
    get scrollTop() { return chatScrollTop; },
    set scrollTop(v) { chatScrollTop = v; },
    getBoundingClientRect: () => ({ top: chatTop, bottom: chatTop + chatHeight, height: chatHeight }),
    scrollTo({ top, behavior }) {
      scrollCalls.push({ top, behavior });
      chatScrollTop = top;
    },
    querySelector(sel) {
      if (sel === '.mes[mesid="42"]' || sel === '.mes.last_mes') return mesEl;
      return null;
    },
    querySelectorAll() { return [mesEl]; },
  };
  const origGetById = document.getElementById;
  document.getElementById = (id) => (id === 'chat' ? chatEl : origGetById(id));

  const { mount } = await import('../shell/app.js?reply-scroll');
  const { createScheduler } = await import('../shell/scheduler.js?reply-scroll');
  const { createStorageManager } = await import('../shell/storage.js?reply-scroll');
  const cleanup = mount({
    createScheduler,
    createStorageManager,
    GAME_CATALOG: [],
    getGameEntry: () => null,
    autoCheckUpdate: false,
    createSoundEngine: () => ({ play() {}, dispose() {}, setMuted() {}, getMuted: () => false, suspend() {} }),
  });
  t.after(cleanup);

  // 1) Arcade CLOSED: finished streaming must NOT scroll chat
  emit('message_received', 42);
  emit('character_message_rendered', 42);
  emit('generation_ended');
  await delay(100);
  assert.equal(chatScrollTop, 24600, 'closed arcade leaves live reader scroll untouched');
  assert.equal(scrollCalls.length, 0);

  // 2) Arcade OPEN: streaming finishes -> auto-scrolls latest reply to top BEFORE user clicks 看回复
  cleanup.__test.openArcade();
  emit('message_received', 42);
  await delay(90);
  assert.equal(chatScrollTop, 23400, 'scrolls directly to top of mesid=42 using rect delta (not offsetTop=0)');
  assert.equal(scrollCalls[0].behavior, 'instant');

  // 3) If ST pushes back to bottom on GENERATION_ENDED, settle pass restores message top while still open
  chatScrollTop = 24600;
  emit('generation_ended');
  await delay(90);
  assert.equal(chatScrollTop, 23400, 're-aligns to message top after GENERATION_ENDED push-to-bottom');

  // 4) Closing arcade before timer fires cancels pending scroll so user scroll is never hijacked
  chatScrollTop = 24000;
  emit('message_received', 42);
  cleanup.__test.closeArcade();
  await delay(100);
  assert.equal(chatScrollTop, 24000, 'closing arcade cancels pending reply auto-scroll');

  // 5) Quiet background GENERATION_ENDED without a recent reply does NOT scroll
  cleanup.__test.openArcade();
  chatScrollTop = 24500;
  emit('generation_ended');
  await delay(100);
  assert.equal(chatScrollTop, 24500, 'unrelated quiet GENERATION_ENDED does not scroll');

  // 6) Short message already fully visible inside viewport does NOT unnecessarily scroll
  mesHeight = 120;
  chatScrollTop = 23300; // mesTopInContent(23400) - 23300 = +100 inside 600px viewport, bottom=220
  const callsBeforeShort = scrollCalls.length;
  emit('character_message_rendered', 42);
  await delay(100);
  assert.equal(scrollCalls.length, callsBeforeShort, 'short message already in view skips redundant scroll');
  mesHeight = 1800;

  // 7) CHAT_CHANGED suppresses bulk historical CHARACTER_MESSAGE_RENDERED
  chatScrollTop = 24600;
  emit('chat_changed');
  emit('character_message_rendered', 42);
  await delay(100);
  assert.equal(chatScrollTop, 24600, 'chat switch suppresses bulk render scroll');

  // 8) Disabling replyScrollTopEnabled in settings turns off auto-scroll
  const drawerEl = document.body.querySelector('.spa-drawer');
  const openDrawerTarget = { dataset: { shellAct: 'data' }, closest: (s) => (s === '[data-shell-act]' ? openDrawerTarget : null) };
  document.body.querySelector('.spa-backdrop').dispatch('click', { target: openDrawerTarget });
  assert.match(drawerEl.innerHTML, /data-pref="replyScrollTopEnabled"\s+checked/);
  const toggle = {
    dataset: { pref: 'replyScrollTopEnabled' },
    checked: false,
    closest: (s) => (s === 'input[data-pref]' ? toggle : null),
  };
  drawerEl.dispatch('change', { target: toggle });
  chatScrollTop = 24600;
  emit('message_received', 42);
  await delay(100);
  assert.equal(chatScrollTop, 24600, 'disabling replyScrollTopEnabled suppresses auto-scroll');
});

test('新的庄园最高金币不被短时间同步限制吞掉，余额下降不重复上传', async (t) => {
  const peaks = [];
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    peaks.push(JSON.parse(body).games.catnest?.manor?.peakGold || 0);
    return { ok: true, json: async () => ({ syncedAt: Date.now() }) };
  });
  let storage;
  const api = (await mountShell(t, { getGameEntry: () => ({
    name: '猫窝物语', module: { mount(ctx) { storage = ctx.storage; return { unmount() {} }; } },
  }) })).__test;
  const save = JSON.parse(api.exportSaveText());
  save.records = api.getRecords();
  save.records.profile.nickname = '测试庄园';
  api.applyImportSaveText(JSON.stringify(save));
  api.openArcade();
  api.launchGame('catnest');
  storage.setGameData('catnest', { level: 2, gold: 260, peakGold: 300 });
  await api.maybeAutoSyncLeaderboard();
  storage.setGameData('catnest', { level: 2, gold: 196, peakGold: 316 });
  await api.maybeAutoSyncLeaderboard();
  storage.setGameData('catnest', { level: 2, gold: 160, peakGold: 316 });
  await api.maybeAutoSyncLeaderboard();
  assert.deepEqual(peaks, [300, 316]);
});

test('棋局先存档后上报，首次胜负和分档战绩均只计一次', async (t) => {
  let game;
  const api = (await mountShell(t, { getGameEntry: () => ({
    name: '棋局', module: { mount(ctx) { game = ctx; return { unmount() {} }; } },
  }) })).__test;
  api.openArcade();
  for (const [gameId, subId] of [['go', '9x9_easy'], ['gomoku', 'standard_easy']]) {
    api.launchGame(gameId);
    for (const losses of [0, 1]) {
      const stats = { wins: 1, losses, bestStreak: 1, bestMoves: 13 };
      game.storage.setGameData(gameId, { stats: { wins: 1, losses, bySub: { [subId]: stats } } });
      game.onGameEvent({ type: 'game_result', gameId, subId, won: !losses, ...(!losses ? { streak: 1, moves: 13 } : {}) });
      const entry = api.getRecords().games[gameId];
      for (const row of [entry, entry.subs[subId]]) {
        assert.deepEqual([row.wins, row.played, row.bestStreak, row.bestMoves], [1, 1 + losses, 1, 13]);
      }
    }
  }
});

test('不同难度的新纪录在连续同步时不会漏传，同模式低分不连发', async (t) => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    sent.push(JSON.parse(body).games.sudoku.subs);
    return { ok: true, json: async () => ({ syncedAt: Date.now() }) };
  });
  const api = (await mountShell(t)).__test;
  const save = JSON.parse(api.exportSaveText());
  save.records = api.getRecords();
  save.records.profile.nickname = '计时测试';
  api.applyImportSaveText(JSON.stringify(save));
  for (const [subId, timeSec] of [['easy', 30], ['hard', 90], ['hard', 80], ['hard', 85]]) {
    api.handleGameEvent({ type: 'game_result', gameId: 'sudoku', subId, timeSec, won: true });
    await delay(5);
  }
  assert.deepEqual(sent.map(row => row.hard?.bestRankedTimeSec), [undefined, 90, 80]);
});
