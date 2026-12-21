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
const tracked = files.filter((file) => /^(shell|games\/catnest|vendor)\//.test(file) && file !== 'vendor/gnugo.js');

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
