/**
 * Hot-reloadable entry bootstrapper for ✦ 口袋游乐厅 (Pocket Arcade).
 * Preloads shell AND game modules with cache-busting query strings,
 * tears down previous instance cleanly, and rolls back if mount throws.
 */

const baseUrl = new URL('./', import.meta.url);
const pathParts = baseUrl.pathname.split('/').filter(Boolean);
let folderName = 'st-pocket-arcade';
try {
  folderName = decodeURIComponent(pathParts[pathParts.length - 1] || folderName);
} catch (_) {
  folderName = pathParts[pathParts.length - 1] || folderName;
}

let activeCleanup = null;
let lastGoodMount = null;
let reloadBusy = false;

function reloadStylesheet(bust) {
  const links = document.querySelectorAll('link[rel="stylesheet"]');
  const encodedFolder = encodeURIComponent(folderName);
  for (const link of links) {
    const href = link.getAttribute('href') || '';
    if (
      href.includes(`${folderName}/style.css`) ||
      href.includes(`${encodedFolder}/style.css`) ||
      href.endsWith('/st-pocket-arcade/style.css')
    ) {
      const cleanHref = href.split('?')[0];
      link.setAttribute('href', `${cleanHref}?v=${bust}`);
    }
  }
}

function teardownCurrent() {
  if (typeof activeCleanup === 'function') {
    try {
      activeCleanup();
    } catch (err) {
      console.warn('[PocketArcade] cleanup error:', err);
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

  const { GAME_CATALOG, getGameEntry } = await registryMod.loadGameCatalog(baseUrl, suffix);

  let manifestVersion = appMod.APP_VERSION || '0.1.6';
  try {
    const resp = await fetch(new URL(`./manifest.json${suffix}`, baseUrl).href, { cache: 'no-store' });
    if (resp.ok) {
      const m = await resp.json();
      if (m?.version) manifestVersion = String(m.version);
    }
  } catch (_) {}

  // If index.js was re-evaluated by ST, clean up any previous global instance first
  if (!activeCleanup && typeof window.__stPocketArcade?.destroy === 'function') {
    try {
      window.__stPocketArcade.destroy();
    } catch (_) {}
  }

  teardownCurrent();

  if (bust) {
    reloadStylesheet(bust);
  }

  const mountArgs = {
    createScheduler: schedulerMod.createScheduler,
    createStorageManager: storageMod.createStorageManager,
    createSoundEngine: soundMod.createSoundEngine,
    GAME_CATALOG,
    getGameEntry,
    folderName,
    baseUrl: baseUrl.href,
    localVersion: manifestVersion,
    hotReload: async () => {
      if (reloadBusy) return false;
      reloadBusy = true;
      try {
        await mountVersion(Date.now());
        return true;
      } finally {
        reloadBusy = false;
      }
    },
  };

  try {
    activeCleanup = appMod.mount(mountArgs);
    lastGoodMount = { appMod, mountArgs };
  } catch (err) {
    console.error('[PocketArcade] 新版本挂载失败，尝试回滚旧版本:', err);
    if (lastGoodMount) {
      try {
        activeCleanup = lastGoodMount.appMod.mount(lastGoodMount.mountArgs);
      } catch (rollbackErr) {
        console.error('[PocketArcade] 回滚也失败:', rollbackErr);
      }
    }
    throw err;
  }

  window.__stPocketArcade = {
    version: manifestVersion,
    destroy: teardownCurrent,
    hotReload: async () => {
      if (reloadBusy) return false;
      reloadBusy = true;
      try {
        await mountVersion(Date.now());
        return true;
      } finally {
        reloadBusy = false;
      }
    },
  };
}

function boot() {
  mountVersion(0).catch((err) => {
    console.error('[PocketArcade] 初始加载失败:', err);
    window.toastr?.error?.(`加载失败：${err?.message || err}`, '口袋游乐厅');
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 200));
} else {
  setTimeout(boot, 200);
}
