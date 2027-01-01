/**
 * ✦ 猫窝卡带 (CatCart)
 * Hot-reloadable entry bootstrapper. Preloads shell AND game modules with
 * cache-busting query strings, tears down previous instance cleanly, and
 * rolls back if mount throws.
 */

const baseUrl = new URL('./', import.meta.url);
const pathParts = baseUrl.pathname.split('/').filter(Boolean);
let folderName = 'st-catcart';
try {
  folderName = decodeURIComponent(pathParts[pathParts.length - 1] || folderName);
} catch (_) {
  folderName = pathParts[pathParts.length - 1] || folderName;
}

let activeCleanup = null;
let lastGoodMount = null;
let reloadBusy = false;
let lastBust = 0;

async function hotReload() {
  if (reloadBusy) return false;
  reloadBusy = true;
  try {
    // Even back-to-back reloads within one clock tick need distinct ESM URLs.
    lastBust = Math.max(Date.now(), lastBust + 1);
    await mountVersion(lastBust);
    return true;
  } finally {
    reloadBusy = false;
  }
}

function ensureStylesheet(relPath, bust) {
  const links = document.querySelectorAll('link[rel="stylesheet"]');
  const cleanTarget = relPath.replace(/^\.\//, '');
  const targetUrl = new URL(relPath, baseUrl).href;
  const pluginRootUrl = new URL('./', baseUrl).href;
  const docBase =
    (typeof document !== 'undefined' && document.baseURI) ||
    globalThis.location?.href ||
    baseUrl;
  let matched = null;
  for (const link of links) {
    const href = link.getAttribute('href') || '';
    const cleanHref = href.split('?')[0];
    let resolved = '';
    try {
      if (typeof link.href === 'string' && link.href.includes('://')) {
        resolved = link.href.split('?')[0];
      } else {
        resolved = new URL(cleanHref, docBase).href;
      }
    } catch (_) {}
    // Only accept matches that resolve inside this plugin's folder against
    // document.baseURI; a host page <link href="style.css"> must never match.
    const inPluginFolder = resolved.startsWith(pluginRootUrl);
    if (
      resolved === targetUrl ||
      (inPluginFolder && (cleanHref === relPath || cleanHref.endsWith(`/${cleanTarget}`)))
    ) {
      matched = link;
      break;
    }
  }
  const suffix = bust ? `?v=${bust}` : '';
  if (matched) {
    matched.setAttribute('href', `${matched.getAttribute('href').split('?')[0]}${suffix}`);
    return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  // Resolve against the extension root, not the host page (relative ./ would
  // otherwise point at SillyTavern's own folder when the link is first created).
  link.setAttribute('href', `${new URL(relPath, baseUrl).href}${suffix}`);
  document.head.appendChild(link);
}

/**
 * Ensures the shell stylesheet plus every per-game stylesheet are present and
 * cache-busted together. Keeping game rules in their own files lets hot reload
 * refresh table/board CSS without re-parsing the whole shell.
 */
function reloadStylesheet(bust) {
  ensureStylesheet('./style.css', bust);
  ensureStylesheet('./games/mahjong/styles/mahjong.css', bust);
  ensureStylesheet('./games/2048/styles/2048.css', bust);
  ensureStylesheet('./games/minesweeper/styles/minesweeper.css', bust);
  ensureStylesheet('./games/freecell/styles/freecell.css', bust);
  ensureStylesheet('./games/sudoku/styles/sudoku.css', bust);
  ensureStylesheet('./games/spider/styles/spider.css', bust);
  ensureStylesheet('./games/tetris/styles/tetris.css', bust);
  ensureStylesheet('./games/watersort/styles/watersort.css', bust);
  ensureStylesheet('./games/snake/styles/snake.css', bust);
  ensureStylesheet('./games/go/styles/go.css', bust);
  ensureStylesheet('./games/gomoku/styles/gomoku.css', bust);
}

function teardownCurrent() {
  if (typeof activeCleanup === 'function') {
    try {
      activeCleanup();
    } catch (err) {
      console.warn('[CatCart] cleanup error:', err);
    }
    activeCleanup = null;
  }
}

async function mountVersion(bust) {
  const suffix = bust ? `?v=${bust}` : '';

  const [schedulerMod, storageMod, soundMod, registryMod, appMod] = await Promise.all([
    import(new URL(`./shell/scheduler.js${suffix}`, baseUrl).href),
    import(new URL(`./shell/storage.js${suffix}`, baseUrl).href),
    import(new URL(`./shell/sound.js${suffix}`, baseUrl).href),
    import(new URL(`./shell/registry.js${suffix}`, baseUrl).href),
    import(new URL(`./shell/app.js${suffix}`, baseUrl).href),
  ]);

  const { GAME_CATALOG, degradedGames = [], getGameEntry } = await registryMod.loadGameCatalog(baseUrl, suffix);

  let manifestVersion = appMod.APP_VERSION || '0.13.18.27';
  const inferredChannel =
    appMod.APP_CHANNEL === 'beta' || appMod.APP_CHANNEL === 'main'
      ? appMod.APP_CHANNEL
      : (String(manifestVersion).split('.').length >= 4 ? 'beta' : 'main');
  let manifestChannel = lastGoodMount?.mountArgs?.updateChannel || inferredChannel;
  try {
    const resp = await fetch(new URL(`./manifest.json${suffix}`, baseUrl).href, { cache: 'no-store' });
    if (resp.ok) {
      const m = await resp.json();
      if (m?.version) manifestVersion = String(m.version);
      if (m?.channel === 'beta' || m?.channel === 'main') {
        manifestChannel = m.channel;
      }
    }
  } catch (_) {}

  // If index.js was re-evaluated by ST, clean up any previous global instance first.
  // Keep the legacy __stPocketArcade hook so an instance mounted by an older
  // build is still torn down cleanly after the CatCart rename.
  if (!activeCleanup) {
    try {
      window.__stCatCart?.destroy?.();
    } catch (_) {}
    try {
      window.__stPocketArcade?.destroy?.();
    } catch (_) {}
  }

  // 模块、样式和清单加载期间仍可操作游戏，卸载前再次核对存档并取最新界面状态。
  try {
    activeCleanup?.prepareReload?.();
  } catch (err) {
    if (lastGoodMount) {
      const previous = lastGoodMount;
      await previous.registryMod.ensureCatalogStylesheets(baseUrl, previous.mountArgs.GAME_CATALOG, previous.suffix);
    }
    throw err;
  }
  const restore = activeCleanup
    ? { ...window.__stCatCartHotRestore, ...activeCleanup.snapshot() }
    : window.__stCatCartHotRestore;
  teardownCurrent();

  const mountArgs = {
    createScheduler: schedulerMod.createScheduler,
    createStorageManager: storageMod.createStorageManager,
    createSoundEngine: soundMod.createSoundEngine,
    GAME_CATALOG,
    degradedGames,
    getGameEntry,
    folderName,
    baseUrl: baseUrl.href,
    localVersion: manifestVersion,
    updateChannel: manifestChannel,
    hotReload,
  };

  try {
    reloadStylesheet(bust);
    if (restore) window.__stCatCartHotRestore = { ...restore };
    activeCleanup = appMod.mount(mountArgs);
    lastGoodMount = { appMod, mountArgs, registryMod, suffix };
  } catch (err) {
    console.error('[CatCart] 新版本挂载失败，尝试回滚旧版本:', err);
    if (lastGoodMount) {
      try {
        const previous = lastGoodMount;
        await previous.registryMod.ensureCatalogStylesheets(baseUrl, previous.mountArgs.GAME_CATALOG, previous.suffix);
        if (restore) {
          window.__stCatCartHotRestore = {
            ...restore, toastKind: 'error', toastText: '热更新失败，已恢复上个版本',
          };
        }
        activeCleanup = previous.appMod.mount(previous.mountArgs);
      } catch (rollbackErr) {
        console.error('[CatCart] 回滚也失败:', rollbackErr);
      }
    }
    throw err;
  }

  window.__stCatCart = {
    version: manifestVersion,
    destroy: teardownCurrent,
    hotReload,
  };
}

function boot() {
  mountVersion(0).catch((err) => {
    console.error('[CatCart] 初始加载失败:', err);
    // The shell failed before mount. Use its local notification style only.
    const host = document.createElement('div');
    host.className = 'spa-root spa-boot-error';
    const notice = document.createElement('div');
    notice.className = 'spa-toast spa-toast-show';
    notice.dataset.kind = 'error';
    notice.setAttribute('role', 'alert');
    notice.textContent = '猫窝卡带加载失败，请刷新重试';
    host.appendChild(notice);
    document.body.appendChild(host);
    setTimeout(() => notice.classList.remove('spa-toast-show'), 2000);
    setTimeout(() => host.remove(), 2200);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 200));
} else {
  setTimeout(boot, 200);
}
