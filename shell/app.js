/**
 * CatCart runtime shell for SillyTavern (and standalone preview).
 * Manages floating launcher, ST settings panel hook, lobby, module lifecycle,
 * silent scheduler suspension & conflict guards, save import/export,
 * and exception-safe cleanup & error boundaries.
 */

export const APP_VERSION = '0.12.0.5';

// Keep split runtime modules on the same hot-reload cache-busting cycle as app.js.
const shellQuery = new URL(import.meta.url).search;
const { iconSvg, renderGameBadgeSvg } = await import(new URL(`./icons.js${shellQuery}`, import.meta.url).href);
const {
  HOST_THEME_VAR_KEYS,
  getThemeModeMeta,
  nextThemePreference,
  readHostTavernTheme,
  resolveOsThemeMode,
  themeButtonLabel,
} = await import(new URL(`./theme.js${shellQuery}`, import.meta.url).href);
const { createLobbyController } = await import(new URL(`./lobby.js${shellQuery}`, import.meta.url).href);
const {
  MAX_HIGHLIGHTS,
  normalizeRecords,
  migrateLegacyGameStats,
  recordPlaytime,
  recordGameResult,
  saveMahjongHighlight,
  removeMahjongHighlight,
  setHighlightShared,
  syncToLeaderboard,
  fetchLeaderboardBoards,
} = await import(new URL(`./records.js${shellQuery}`, import.meta.url).href);
const {
  renderRecordsModalMarkup,
  renderLobbyRecordsFooter,
} = await import(new URL(`./records-ui.js${shellQuery}`, import.meta.url).href);

const REPO_SLUG = 'catmi1/st-catcart';
const GITHUB_API_MANIFEST_URL = `https://api.github.com/repos/${REPO_SLUG}/contents/manifest.json?ref=main`;
const UPDATE_MANIFEST_URLS = [
  `https://raw.githubusercontent.com/${REPO_SLUG}/main/manifest.json`,
  `https://testingcf.jsdelivr.net/gh/${REPO_SLUG}@main/manifest.json`,
];
const ROOT_ID = 'spa-root';
const SETTINGS_BLOCK_ID = 'spa-st-settings-block';
const DRAG_THRESHOLD_PX = 8;
const FAB_SIZE = 48;
const FAB_EDGE_DOCK_PX = 14;
const FAB_IDLE_MS = 3000;
const KNOWN_VALIDATED_GAME_IDS = new Set([
  'mahjong',
  '2048',
  'minesweeper',
  'freecell',
  'sudoku',
  'spider',
  'tetris',
  'watersort',
  'snake',
  'texasholdem',
  'blackjack',
  'catnest',
  'dice-probe',
]);

export function compareSemver(a, b) {
  const pa = String(a || '0').trim().replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0').trim().replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function mount(host) {
  const {
    createScheduler,
    createStorageManager,
    createSoundEngine,
    GAME_CATALOG,
    degradedGames = [],
    getGameEntry,
    folderName = 'st-catcart',
    localVersion = APP_VERSION,
    updateChannel = 'main',
    hotReload,
    fetchImpl,
    autoCheckUpdate,
    storageBackend,
  } = host;

  const updateBranch = updateChannel === 'beta' ? 'beta' : 'main';
  const isBetaChannel = updateBranch === 'beta';
  const githubApiManifestUrl = `https://api.github.com/repos/${REPO_SLUG}/contents/manifest.json?ref=${updateBranch}`;
  const updateManifestUrls = [
    `https://raw.githubusercontent.com/${REPO_SLUG}/${updateBranch}/manifest.json`,
    `https://testingcf.jsdelivr.net/gh/${REPO_SLUG}@${updateBranch}/manifest.json`,
  ];
  const versionDisplayText = isBetaChannel ? `v${localVersion} · 测试版` : `v${localVersion}`;

  let disposed = false;
  let isOpen = false;
  let bodyOverflowLocked = false;
  let savedBodyOverflow = '';
  let activeGameId = null;
  let activeInstance = null;
  let conflictPayload = null;
  let settingsMountTimer = null;
  let bootCheckTimer = null;
  let toastTimer = null;
  let fabIdleTimer = null;
  let settingsRetries = 0;
  let backdropViewportPatched = false;

  let isUpdating = false;
  let isCheckingUpdate = false;
  let lastUpdateCheckAt = 0;
  let updateState = {
    hasUpdate: false,
    latestRemoteVersion: null,
    statusText: '',
  };
  let notifiedUpdateVersion = null;
  const lifecycleAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;

  /** Internal silent background holds (modal_closed, page_hidden, page_hide, storage_conflict); never shows pause UI */
  const suspendLocks = new Set();

  const scheduler = createScheduler();
  const storage = createStorageManager({
    backend: storageBackend,
    debounceMs: 800,
    validateGameData(gameId, data) {
      const entry = getGameEntry(gameId);
      if (entry) {
        if (entry.module && typeof entry.module.validateState === 'function') {
          return Boolean(entry.module.validateState(data));
        }
        if (!entry.module || entry.degraded || KNOWN_VALIDATED_GAME_IDS.has(gameId)) {
          return false;
        }
        return true;
      }
      if (KNOWN_VALIDATED_GAME_IDS.has(gameId)) {
        return false;
      }
      return true;
    },
    onConflict(payload) {
      conflictPayload = payload;
      addSuspendLock('storage_conflict');
      syncPlaytimeTicker();
      renderConflictBanner();
    },
    onError() {
      showToast('本地存储空间不足，暂未能写入存档', 'warning');
    },
  });

  /** v0.7.11 double-insurance: `leftHanded` is a retired preference (the
   * settings switch is gone), yet a stale save/import/hot-reload snapshot could
   * still expose `true` and reverse Mahjong's 碰/过 bar for good. Every read
   * handed to a game therefore forces it off and persists the correction once,
   * backing up validateAndMigrateRoot() rather than trusting it alone. */
  function getGamePrefs() {
    const prefs = storage.getPrefs();
    if (prefs.leftHanded !== false) {
      prefs.leftHanded = false;
      storage.updatePrefs({ leftHanded: false });
    }
    return prefs;
  }

  const prefs0 = getGamePrefs();
  const sound = createSoundEngine({ muted: prefs0.muted });

  const boundDom = [];
  const boundStEvents = [];

  function onDom(target, type, fn, opts) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn, opts);
    boundDom.push([target, type, fn, opts]);
  }

  function getStContext() {
    return globalThis.window?.SillyTavern?.getContext?.() || null;
  }

  /** Host-callers (unit tests, embeds) can force-disable all auto network checks
   * by passing autoCheckUpdate: false, regardless of the persisted preference. */
  function isAutoUpdateEnabled() {
    return autoCheckUpdate !== false && storage.getPrefs().autoCheckUpdate !== false;
  }

  function showToast(msg, kind = 'info') {
    if (globalThis.window?.toastr?.[kind]) {
      globalThis.window.toastr[kind](msg, '猫窝卡带');
      return;
    }
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.dataset.kind = kind;
    toastEl.classList.add('spa-toast-show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = null;
      if (!disposed && toastEl) toastEl.classList.remove('spa-toast-show');
    }, 2200);
  }

  // --- Mount root directly on document.body (never inside #chat) ---
  const oldRoot = document.getElementById(ROOT_ID);
  if (oldRoot) oldRoot.remove();

  const rootEl = document.createElement('div');
  rootEl.id = ROOT_ID;
  rootEl.className = 'spa-root';
  rootEl.innerHTML = `
    <button type="button" class="spa-fab" aria-label="打开猫窝卡带" title="猫窝卡带">${iconSvg('gamepad', { size: 26, strokeWidth: 2.1 })}</button>
    <div class="spa-backdrop" hidden>
      <div class="spa-shell" role="dialog" aria-modal="true" aria-label="猫窝卡带">
        <header class="spa-header">
          <div class="spa-header-left">
            <button type="button" class="spa-icon-btn" data-shell-act="back" hidden aria-label="返回大厅">${iconSvg('back', { size: 15, strokeWidth: 2.1 })}</button>
            <span class="spa-title-wrap"><span class="spa-title-led" aria-hidden="true"></span><span class="spa-title">猫窝卡带</span></span>
            <span class="spa-ver">${escapeHtml(versionDisplayText)}</span>
          </div>
          <div class="spa-header-right">
            <button type="button" class="spa-icon-btn spa-header-theme-btn" data-shell-act="cycle-theme" aria-label="切换外观模式" title="切换外观模式"></button>
            <button type="button" class="spa-icon-btn" data-shell-act="mute" aria-label="音效开关"></button>
            <button type="button" class="spa-icon-btn spa-settings-btn" data-shell-act="data" aria-label="存档与设置">${iconSvg('settings', { size: 15, strokeWidth: 2.2, className: 'spa-gear-icon' })}<span class="spa-update-dot" hidden aria-hidden="true"></span></button>
            <button type="button" class="spa-icon-btn" data-shell-act="close" aria-label="收起返回聊天">${iconSvg('close', { size: 15, strokeWidth: 2.2 })}</button>
          </div>
        </header>
        <div class="spa-banner spa-conflict-banner" hidden></div>
        <main class="spa-body"></main>
        <div class="spa-drawer" hidden></div>
        <div class="spa-records-host" hidden></div>
        <div class="spa-toast" aria-live="polite"></div>
      </div>
    </div>
    <input type="file" class="spa-file-input" accept="application/json,.json" hidden />
    <input type="file" class="spa-avatar-file-input" accept="image/*" hidden />
  `;
  document.body.appendChild(rootEl);

  const fabEl = rootEl.querySelector('.spa-fab');
  const backdropEl = rootEl.querySelector('.spa-backdrop');
  const shellEl = rootEl.querySelector('.spa-shell');
  const backBtn = rootEl.querySelector('[data-shell-act="back"]');
  const themeBtn = rootEl.querySelector('.spa-header-theme-btn');
  const muteBtn = rootEl.querySelector('[data-shell-act="mute"]');
  const updateDotEl = rootEl.querySelector('.spa-update-dot');
  const titleEl = rootEl.querySelector('.spa-title');
  const conflictEl = rootEl.querySelector('.spa-conflict-banner');
  const bodyEl = rootEl.querySelector('.spa-body');
  const drawerEl = rootEl.querySelector('.spa-drawer');
  const recordsHostEl = rootEl.querySelector('.spa-records-host');
  const toastEl = rootEl.querySelector('.spa-toast');
  const fileInputEl = rootEl.querySelector('.spa-file-input');
  const avatarFileInputEl = rootEl.querySelector('.spa-avatar-file-input');

  /** SillyTavern applies transform/filter/contain to html/body, which turns
   * them into the containing block for position:fixed children. On narrow
   * mobile layouts that containing block can collapse to 0px, shrinking the
   * backdrop to just its padding. Clear only our own overrides so a stale
   * viewport patch can never leak into the next open. */
  function clearBackdropViewportPatch() {
    if (!backdropViewportPatched) return;
    const style = backdropEl?.style;
    if (style) {
      style.top = '';
      style.left = '';
      style.right = '';
      style.bottom = '';
      style.width = '';
      style.height = '';
      style.minHeight = '';
    }
    backdropViewportPatched = false;
  }

  /** Keep the fixed backdrop pinned to the visual viewport even when the host
   * page's transformed containing block has zero height or is mid-scroll. */
  function syncBackdropViewport() {
    if (!isOpen || !backdropEl || backdropEl.hidden) return;
    clearBackdropViewportPatch();
    if (typeof backdropEl.getBoundingClientRect !== 'function') return;

    const win = globalThis.window;
    const viewport = win?.visualViewport;
    const positive = (value) => {
      const n = Number(value);
      return Number.isFinite(n) && n > 0 ? n : 0;
    };
    const offset = (value) => {
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    };
    const vw = Math.round(
      positive(viewport?.width) ||
        positive(document.documentElement?.clientWidth) ||
        positive(win?.innerWidth),
    );
    const vh = Math.round(
      positive(viewport?.height) ||
        positive(document.documentElement?.clientHeight) ||
        positive(win?.innerHeight),
    );
    if (vw <= 0 || vh <= 0) return;

    const targetLeft = offset(viewport?.offsetLeft);
    const targetTop = offset(viewport?.offsetTop);
    const rect = backdropEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;

    const needTop = Math.abs(rect.top - targetTop) > 2;
    const needLeft = Math.abs(rect.left - targetLeft) > 2;
    const needWidth = rect.width < vw - 2;
    const needHeight = rect.height < vh - 2 || rect.height > vh + 4;
    if (!needTop && !needLeft && !needWidth && !needHeight) return;

    const style = backdropEl.style;
    if (!style) return;
    // Since inline top/left were cleared above, rect reflects CSS top:0/left:0
    // inside the containing block; shift by (target - rect) to reach viewport.
    if (needTop) {
      style.top = `${Math.round(targetTop - rect.top)}px`;
      style.bottom = 'auto';
    }
    if (needLeft) {
      style.left = `${Math.round(targetLeft - rect.left)}px`;
      style.right = 'auto';
    }
    if (needWidth) {
      style.width = `${vw}px`;
      style.right = 'auto';
    }
    if (needHeight) {
      style.height = `${vh}px`;
      style.minHeight = `${vh}px`;
      style.bottom = 'auto';
    }
    backdropViewportPatched = true;
  }

  /** Open/close the settings drawer and mirror the state onto the shell.
   * The class keeps old WebViews (no :has()) working: the 2048 cartridge
   * shrink-wraps its board, so an open drawer needs the full-height shell or
   * its card top is clipped above the cartridge face. */
  function setDrawerOpen(open) {
    drawerEl.hidden = !open;
    // An open settings drawer must pause the cartridge underneath; closing it
    // releases only this lock (window blur deliberately never adds one).
    if (open) addSuspendLock('drawer_open');
    else removeSuspendLock('drawer_open');
    syncPlaytimeTicker();
    if (!shellEl?.classList) return;
    if (open) {
      shellEl.classList.add('spa-shell-drawer-open');
    } else {
      shellEl.classList.remove('spa-shell-drawer-open');
    }
  }

  function updateMuteIcon() {
    const muted = sound.getMuted();
    muteBtn.innerHTML = iconSvg(muted ? 'soundOff' : 'soundOn', { size: 15, strokeWidth: 2.1 });
    muteBtn.title = muted ? '已静音（点击开启）' : '音效已开（点击静音）';
  }

  function updateThemeIcon() {
    if (!themeBtn) return;
    const pref = storage.getPrefs().theme || 'tavern';
    const meta = getThemeModeMeta(pref);
    const label = themeButtonLabel(pref);
    themeBtn.innerHTML = iconSvg(meta.icon, { size: 15, strokeWidth: 2.1 });
    themeBtn.title = label;
    themeBtn.ariaLabel = label;
    themeBtn.setAttribute?.('aria-label', label);
    themeBtn.setAttribute?.('title', label);
  }

  function removeHostThemeVar(key) {
    if (!rootEl.style) return;
    if (typeof rootEl.style.removeProperty === 'function') {
      rootEl.style.removeProperty(key);
    } else {
      delete rootEl.style[key];
    }
  }

  function clearHostThemeVars() {
    if (!rootEl.style) return;
    for (const key of HOST_THEME_VAR_KEYS) {
      removeHostThemeVar(key);
    }
  }

  function resolveThemeMode(themePref = storage.getPrefs().theme) {
    if (themePref === 'dark' || themePref === 'light') return themePref;
    if (themePref === 'tavern') {
      const hostTheme = readHostTavernTheme();
      if (hostTheme) return hostTheme.mode;
    }
    return resolveOsThemeMode();
  }

  function applyThemeMode() {
    const pref = storage.getPrefs().theme || 'tavern';
    let resolved;
    if (pref === 'tavern') {
      const hostTheme = readHostTavernTheme();
      if (hostTheme) {
        resolved = hostTheme.mode;
        if (rootEl.style) {
          for (const key of HOST_THEME_VAR_KEYS) {
            if (!(key in hostTheme.vars)) {
              removeHostThemeVar(key);
            }
          }
          for (const [k, v] of Object.entries(hostTheme.vars)) {
            if (typeof rootEl.style.setProperty === 'function') {
              rootEl.style.setProperty(k, v);
            } else {
              rootEl.style[k] = v;
            }
          }
        }
      } else {
        clearHostThemeVars();
        resolved = resolveOsThemeMode();
      }
    } else {
      clearHostThemeVars();
      resolved = resolveThemeMode(pref);
    }

    if (rootEl.dataset) {
      rootEl.dataset.theme = resolved;
      rootEl.dataset.themePref = pref;
    }
    rootEl.setAttribute?.('data-theme', resolved);
    if (resolved === 'light') {
      rootEl.classList?.add?.('spa-theme-light');
      rootEl.classList?.remove?.('spa-theme-dark');
    } else {
      rootEl.classList?.add?.('spa-theme-dark');
      rootEl.classList?.remove?.('spa-theme-light');
    }
    updateThemeIcon();
    return resolved;
  }

  function setThemePreference(nextTheme) {
    const theme =
      nextTheme === 'tavern' || nextTheme === 'dark' || nextTheme === 'light' || nextTheme === 'auto'
        ? nextTheme
        : 'tavern';
    const drawerWasOpen = !drawerEl.hidden;
    storage.updatePrefs({ theme });
    applyThemeMode();
    if (!activeGameId && isOpen) {
      renderLobby();
    }
    if (drawerWasOpen) {
      renderDataDrawer();
    }
    syncStSettingsPanel();
    return theme;
  }

  /** Header quick-switch: Tavern → system → dark → light → Tavern. */
  function cycleThemePreference() {
    const current = storage.getPrefs().theme || 'tavern';
    const next = nextThemePreference(current);
    setThemePreference(next);
    return next;
  }

  function applyFabVisibility() {
    const prefs = storage.getPrefs();
    fabEl.hidden = !prefs.fabVisible || isOpen;
  }

  /** Each cartridge owns its own landscape preference, so leaving one game
   * for another never leaks a rotated shell into an unrelated table. */
  function landscapePrefKey(gameId = activeGameId) {
    if (gameId === 'mahjong') return 'mahjongLandscape';
    if (gameId === 'spider') return 'spiderLandscape';
    if (gameId === 'catnest') return 'catnestLandscape';
    return null;
  }

  function applyLandscapeMode() {
    const key = landscapePrefKey();
    const want = Boolean(isOpen) && Boolean(key) && Boolean(storage.getPrefs()[key]);
    if (want) {
      backdropEl?.classList?.add?.('spa-landscape-mode');
      shellEl?.classList?.add?.('spa-shell-landscape');
    } else {
      backdropEl?.classList?.remove?.('spa-landscape-mode');
      shellEl?.classList?.remove?.('spa-shell-landscape');
    }
    return want;
  }

  function clearFabIdleTimer() {
    if (fabIdleTimer !== null) {
      clearTimeout(fabIdleTimer);
      fabIdleTimer = null;
    }
  }

  function resetFabIdleTimer() {
    clearFabIdleTimer();
    if (disposed) return;
    fabEl.classList?.remove?.('is-idle');
    fabIdleTimer = setTimeout(() => {
      fabIdleTimer = null;
      if (!disposed) fabEl.classList?.add?.('is-idle');
    }, FAB_IDLE_MS);
  }

  function setFabEdgeDock(side) {
    fabEl.classList?.remove?.('spa-fab-edge-left');
    fabEl.classList?.remove?.('spa-fab-edge-right');
    if (side === 'left') fabEl.classList?.add?.('spa-fab-edge-left');
    else if (side === 'right') fabEl.classList?.add?.('spa-fab-edge-right');
  }

  function clampFabPosition(x, y) {
    const pad = 8;
    const vw = window.innerWidth || 360;
    const vh = window.innerHeight || 640;
    const cx = Math.min(Math.max(pad, x), Math.max(pad, vw - FAB_SIZE - pad));
    // Keep the launcher at least 16px above the bottom edge; the initial
    // fallback also clears the mobile chat input bar.
    const cy = Math.min(Math.max(pad, y), Math.max(pad, vh - FAB_SIZE - 16));
    return { x: Math.round(cx), y: Math.round(cy) };
  }

  function applyFabPosition() {
    const prefs = storage.getPrefs();
    const vw = window.innerWidth || 360;
    const vh = window.innerHeight || 640;
    const fallback = { x: vw - 58, y: Math.round(vh * 0.34) };
    const rawY = prefs.fabPos?.y ?? fallback.y;
    const storedX = prefs.fabPos?.x;
    const storedSide = prefs.fabPos?.side;
    // A persisted edge side outranks stale coordinates: a phone right-dock
    // must stay right-docked when the same save opens on a wide desktop.
    const dockLeft =
      storedSide === 'left' ||
      (storedSide !== 'right' &&
        (fabEl.classList?.contains?.('spa-fab-edge-left') ||
          (storedSide === undefined && storedX !== undefined && storedX <= FAB_EDGE_DOCK_PX)));
    const dockRight =
      storedSide === 'right' ||
      (storedSide !== 'left' &&
        (fabEl.classList?.contains?.('spa-fab-edge-right') ||
          (storedSide === undefined && storedX !== undefined && storedX >= vw - FAB_SIZE - FAB_EDGE_DOCK_PX)));
    let pos;
    if (dockLeft) {
      setFabEdgeDock('left');
      pos = { x: 0, y: clampFabPosition(0, rawY).y };
    } else if (dockRight) {
      setFabEdgeDock('right');
      pos = { x: vw - FAB_SIZE, y: clampFabPosition(0, rawY).y };
    } else {
      setFabEdgeDock(null);
      pos = clampFabPosition(storedX ?? fallback.x, rawY);
    }
    fabEl.style.left = `${pos.x}px`;
    fabEl.style.top = `${pos.y}px`;
    resetFabIdleTimer();
  }

  function syncUiFromPrefs() {
    const prefs = storage.getPrefs();
    sound.setMuted(prefs.muted);
    updateMuteIcon();
    applyThemeMode();
    applyFabPosition();
    applyFabVisibility();
    applyLandscapeMode();
    syncStSettingsPanel();
    if (!drawerEl.hidden) {
      renderDataDrawer();
    }
  }

  // --- Draggable floating button with 8px threshold & soft edge docking ---
  let dragState = null;
  let suppressFabClickUntil = 0;

  function readFabPosition() {
    const left = Number.parseFloat(fabEl.style.left);
    const top = Number.parseFloat(fabEl.style.top);
    if (Number.isFinite(left) && Number.isFinite(top)) return { left, top };
    const rect = fabEl.getBoundingClientRect?.() || { left: 0, top: 0 };
    return { left: rect.left, top: rect.top };
  }

  onDom(fabEl, 'pointerdown', (ev) => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    const current = readFabPosition();
    dragState = {
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      origLeft: current.left,
      origTop: current.top,
      moved: false,
    };
    resetFabIdleTimer();
    fabEl.setPointerCapture?.(ev.pointerId);
  });

  onDom(fabEl, 'pointermove', (ev) => {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const dx = ev.clientX - dragState.startX;
    const dy = ev.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      dragState.moved = true;
      setFabEdgeDock(null);
      fabEl.classList.add('spa-fab-dragging');
    }
    if (dragState.moved) {
      const pos = clampFabPosition(dragState.origLeft + dx, dragState.origTop + dy);
      fabEl.style.left = `${pos.x}px`;
      fabEl.style.top = `${pos.y}px`;
      resetFabIdleTimer();
    }
  });

  function finishDrag(ev) {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    // A pointer gesture is followed by a synthetic click; never let it run the
    // launcher twice (or reopen the arcade right after a drag).
    suppressFabClickUntil = Date.now() + 500;
    const wasMoved = dragState.moved;
    const current = readFabPosition();
    dragState = null;
    fabEl.classList.remove('spa-fab-dragging');
    fabEl.releasePointerCapture?.(ev.pointerId);

    if (wasMoved) {
      const vw = window.innerWidth || 360;
      let pos = clampFabPosition(current.left, current.top);
      let side;
      if (pos.x <= FAB_EDGE_DOCK_PX) {
        pos = { x: 0, y: pos.y };
        side = 'left';
        setFabEdgeDock('left');
      } else if (pos.x >= vw - FAB_SIZE - FAB_EDGE_DOCK_PX) {
        pos = { x: vw - FAB_SIZE, y: pos.y };
        side = 'right';
        setFabEdgeDock('right');
      } else {
        setFabEdgeDock(null);
      }
      fabEl.style.left = `${pos.x}px`;
      fabEl.style.top = `${pos.y}px`;
      // Persist the dock side only when actually docked, so a middle-screen
      // position keeps the legacy { x, y } shape.
      storage.updatePrefs({ fabPos: side ? { x: pos.x, y: pos.y, side } : { x: pos.x, y: pos.y } });
      resetFabIdleTimer();
    } else {
      openArcade();
    }
  }

  function cancelFabDrag(ev) {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const wasMoved = dragState.moved;
    const current = readFabPosition();
    dragState = null;
    fabEl.classList.remove('spa-fab-dragging');
    fabEl.releasePointerCapture?.(ev.pointerId);
    if (wasMoved) {
      const pos = clampFabPosition(current.left, current.top);
      setFabEdgeDock(null);
      fabEl.style.left = `${pos.x}px`;
      fabEl.style.top = `${pos.y}px`;
      storage.updatePrefs({ fabPos: pos });
    }
    resetFabIdleTimer();
  }

  onDom(fabEl, 'pointerup', finishDrag);
  onDom(fabEl, 'pointercancel', cancelFabDrag);

  // Native keyboard activation (Tab + Enter/Space) emits click without a
  // preceding pointerup, so it still opens the lobby. Pointer-driven clicks
  // are swallowed so the pointerup path never double-opens.
  onDom(fabEl, 'click', (ev) => {
    if (disposed) return;
    if (Date.now() < suppressFabClickUntil) {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      return;
    }
    openArcade();
  });

  onDom(window, 'resize', () => {
    if (disposed) return;
    applyFabPosition();
    syncBackdropViewport();
  });

  onDom(window, 'scroll', () => {
    if (!disposed) syncBackdropViewport();
  }, { passive: true });

  const viewport = globalThis.window?.visualViewport;
  if (viewport) {
    onDom(viewport, 'resize', () => {
      if (!disposed) syncBackdropViewport();
    });
    onDom(viewport, 'scroll', () => {
      if (!disposed) syncBackdropViewport();
    }, { passive: true });
  }

  // --- Silent background suspension & storage conflict holds (no pause banner) ---
  function suspendRuntime() {
    const wasSuspended = scheduler.isPaused();
    scheduler.pause();
    sound.suspend();
    if (!wasSuspended && activeInstance && typeof activeInstance.pause === 'function') {
      try {
        activeInstance.pause();
      } catch (err) {
        console.warn('[CatCart] suspend hook error:', err);
      }
    } else if (activeInstance && typeof activeInstance.flush === 'function') {
      try {
        activeInstance.flush();
      } catch (err) {
        console.warn('[CatCart] flush hook error:', err);
      }
    }
    storage.flush();
  }

  function resumeRuntimeIfClear() {
    if (suspendLocks.size > 0 || !scheduler.isPaused()) return;
    scheduler.resume();
    if (activeInstance && typeof activeInstance.resume === 'function') {
      try {
        activeInstance.resume();
      } catch (err) {
        console.warn('[CatCart] resume hook error:', err);
      }
    }
  }

  function addSuspendLock(lockKey) {
    suspendLocks.add(lockKey);
    suspendRuntime();
  }

  function removeSuspendLock(lockKey) {
    suspendLocks.delete(lockKey);
    resumeRuntimeIfClear();
  }

  function renderConflictBanner() {
    if (!conflictPayload) {
      conflictEl.hidden = true;
      conflictEl.innerHTML = '';
      return;
    }
    conflictEl.hidden = false;
    const isNewer = Boolean(conflictPayload.incomingIsNewer);
    const msg = isNewer
      ? '检测到其他标签页有更新的存档'
      : '检测到其他标签页写入了较旧存档（当前有未保存进度）';
    const incomingBtnCls = isNewer ? 'spa-btn spa-btn-sm spa-btn-primary' : 'spa-btn spa-btn-sm';
    const currentBtnCls = isNewer ? 'spa-btn spa-btn-sm' : 'spa-btn spa-btn-sm spa-btn-primary';
    conflictEl.innerHTML = `
      <span>${msg}</span>
      <div class="spa-banner-btns">
        <button type="button" class="${incomingBtnCls}" data-shell-act="conflict-incoming">${isNewer ? '读取较新存档' : '改用较旧存档'}</button>
        <button type="button" class="${currentBtnCls}" data-shell-act="conflict-current">${isNewer ? '保留当前' : '保留当前（推荐）'}</button>
      </div>
    `;
  }

  // --- Error boundary for active games ---
  function renderErrorFallback(gameId, err) {
    storage.backupCrashSnapshot(`game:${gameId}:${err?.message || err}`);
    bodyEl.innerHTML = `
      <div class="spa-card spa-error-box">
        <div class="spa-section-title">这局遇到了一点小异常</div>
        <p class="spa-muted">旧存档已经自动备份，你可以直接重开这局或退回大厅。</p>
        <pre class="spa-error-detail">${escapeHtml(err?.message || err)}</pre>
        <div class="spa-banner-btns">
          <button type="button" class="spa-btn spa-btn-primary" data-shell-act="reset-crashed" data-game-id="${escapeHtml(gameId)}">清空本游戏存档并重开</button>
          <button type="button" class="spa-btn" data-shell-act="back">返回大厅</button>
        </div>
      </div>
    `;
  }

  function unmountActiveGame({ skipPersist = false, skipAutoSync = false } = {}) {
    flushActivePlaytime();
    stopPlaytimeTicker();
    if (activeInstance) {
      try {
        activeInstance.unmount?.({ skipPersist });
      } catch (err) {
        console.warn('[CatCart] unmount error:', err);
      }
      activeInstance = null;
    }
    if (!skipPersist && activeGameId) {
      syncLocalRecordsFromSaves();
      if (!skipAutoSync) maybeAutoSyncLeaderboard();
    }
    activeGameId = null;
    if (shellEl?.dataset) delete shellEl.dataset.game;
    shellEl?.classList?.remove?.('spa-shell-modal-open');
    applyLandscapeMode();
    scheduler.cancelAll();
    if (suspendLocks.size === 0) {
      scheduler.resume();
    } else {
      scheduler.pause();
    }
  }

  // --- Personal records museum, playtime tracking & optional global leaderboard ---
  let playTimerId = null;
  let playMarkAt = 0;
  let cachedRenderTileSvg = null;
  let boardsCache = null;
  let recordsOpen = false;
  let lastAutoSyncAt = 0;
  let autoSyncInFlight = false;
  let syncEpoch = 0;
  let pendingAutoSync = false;
  let pendingAutoSyncForce = false;
  let pendingAutoSyncIgnoreAuto = false;
  let pendingAutoSyncNotifyOnFail = false;
  const recordsUi = {
    tab: 'mine',
    rankGameId: 'mahjong',
    rankSubId: '',
    funKey: 'wall',
    hlRuleFilter: 'all',
    expandedGameIds: ['mahjong', 'minesweeper'],
    expandedPlayerId: '',
    playersVisibleCount: 20,
    uploadOpen: false,
    draftNickname: undefined,
    draftBio: undefined,
    draftAvatarGameId: '',
    draftCustomAvatar: undefined,
    draftFavoriteGameId: undefined,
    draftAutoSync: undefined,
    syncing: false,
    syncMessage: '',
    syncError: '',
    boardsLoading: false,
    boardsError: '',
  };

  function invalidateSyncEpoch() {
    syncEpoch += 1;
    pendingAutoSync = false;
    pendingAutoSyncForce = false;
    pendingAutoSyncIgnoreAuto = false;
    pendingAutoSyncNotifyOnFail = false;
  }

  function isLeaderboardEnabled() {
    return storage.getPrefs().leaderboardEnabled !== false;
  }

  function getMergedRecords() {
    const raw = typeof storage.getRecords === 'function' ? storage.getRecords() : null;
    const rec = normalizeRecords(raw);
    const snapGames = storage.getSnapshot?.()?.games;
    if (snapGames) migrateLegacyGameStats(rec, snapGames);
    return rec;
  }

  function saveRecords(rec, immediate = false) {
    if (typeof storage.setRecords === 'function') {
      storage.setRecords(rec, { immediate });
    }
  }

  function syncLocalRecordsFromSaves() {
    try {
      const rec = getMergedRecords();
      saveRecords(rec, false);
      return rec;
    } catch (_) {
      return normalizeRecords(null);
    }
  }

  function stopPlaytimeTicker() {
    if (playTimerId) {
      clearInterval(playTimerId);
      playTimerId = null;
    }
    playMarkAt = 0;
  }

  function flushActivePlaytime() {
    if (!activeGameId || !playMarkAt) return;
    const nowTs = Date.now();
    const delta = nowTs - playMarkAt;
    playMarkAt = nowTs;
    if (delta < 1000) return;
    try {
      const rec = getMergedRecords();
      recordPlaytime(rec, activeGameId, delta);
      saveRecords(rec, false);
    } catch (_) {}
  }

  function canTickPlaytime() {
    return (
      !disposed &&
      isOpen &&
      Boolean(activeGameId) &&
      Boolean(drawerEl?.hidden) &&
      !recordsOpen &&
      !document.hidden &&
      !suspendLocks.has('page_hide') &&
      !suspendLocks.has('storage_conflict')
    );
  }

  function syncPlaytimeTicker() {
    if (canTickPlaytime()) {
      if (!playTimerId) {
        playMarkAt = Date.now();
        playTimerId = setInterval(() => {
          if (!canTickPlaytime()) {
            flushActivePlaytime();
            stopPlaytimeTicker();
            return;
          }
          flushActivePlaytime();
        }, 30000);
      }
    } else {
      flushActivePlaytime();
      stopPlaytimeTicker();
    }
  }

  function handleGameEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    try {
      const rec = getMergedRecords();
      if (ev.type === 'mahjong_win') {
        recordGameResult(rec, {
          gameId: 'mahjong',
          subId: ev.presetId || undefined,
          won: true,
          isSelfDraw: Boolean(ev.isSelfDraw),
          fanTotal: Number(ev.fanTotal) || 0,
          score: Number(ev.scoreDelta) > 0 ? Number(ev.scoreDelta) : undefined,
          bestLabel: Number(ev.fanTotal) > 0 ? `${ev.presetName || '麻将'} ${ev.fanTotal}番` : undefined,
        });
        saveRecords(rec, true);
        maybeAutoSyncLeaderboard({ force: true });
      } else if (ev.type === 'mahjong_favorite' && ev.highlight) {
        if (ev.action === 'remove') {
          removeMahjongHighlight(rec, ev.highlight.id);
          saveRecords(rec, true);
          maybeAutoSyncLeaderboard({ force: true });
          return { saved: false, reason: 'removed' };
        } else {
          const favRes = saveMahjongHighlight(rec, ev.highlight);
          if (!favRes.saved && favRes.reason === 'full') {
            showToast(`大胡纪念册已满 ${MAX_HIGHLIGHTS} 条，本局番数未超过现有收藏，请先取消几条再收藏`, 'warning');
            return { saved: false, reason: 'full' };
          }
          saveRecords(rec, true);
          maybeAutoSyncLeaderboard({ force: true });
          return { saved: true, replaced: favRes.replaced, duplicate: favRes.duplicate, reason: '' };
        }
      } else if (ev.type === 'game_result' && ev.gameId) {
        recordGameResult(rec, ev);
        saveRecords(rec, false);
        maybeAutoSyncLeaderboard();
      }
    } catch (_) {}
  }

  async function ensureMahjongTileRenderer() {
    if (cachedRenderTileSvg) return cachedRenderTileSvg;
    try {
      const mod = await import(new URL(`../games/mahjong/svg-tiles.js${shellQuery}`, import.meta.url).href);
      if (typeof mod?.renderTileSvg === 'function') {
        cachedRenderTileSvg = mod.renderTileSvg;
      }
    } catch (_) {}
    return cachedRenderTileSvg;
  }

  function isEditingRecField() {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (!activeEl || !recordsHostEl) return false;
    const inside = typeof recordsHostEl.contains === 'function' ? recordsHostEl.contains(activeEl) : false;
    return Boolean(inside && activeEl.dataset?.recField);
  }

  function drainPendingAutoSync(originEpoch) {
    if (!pendingAutoSync || disposed || originEpoch !== syncEpoch || !isLeaderboardEnabled()) {
      pendingAutoSync = false;
      pendingAutoSyncForce = false;
      pendingAutoSyncIgnoreAuto = false;
      pendingAutoSyncNotifyOnFail = false;
      return;
    }
    const nextForce = pendingAutoSyncForce || true;
    const nextIgnore = pendingAutoSyncIgnoreAuto;
    const nextNotify = pendingAutoSyncNotifyOnFail;
    pendingAutoSync = false;
    pendingAutoSyncForce = false;
    pendingAutoSyncIgnoreAuto = false;
    pendingAutoSyncNotifyOnFail = false;
    maybeAutoSyncLeaderboard({
      force: nextForce,
      ignoreAutoSync: nextIgnore,
      notifyOnFail: nextNotify,
    });
  }

  async function maybeAutoSyncLeaderboard({ force = false, ignoreAutoSync = false, notifyOnFail = false } = {}) {
    if (disposed || !isLeaderboardEnabled()) return;
    if (recordsUi.syncing || autoSyncInFlight) {
      pendingAutoSync = true;
      if (force) pendingAutoSyncForce = true;
      if (ignoreAutoSync) pendingAutoSyncIgnoreAuto = true;
      if (notifyOnFail) pendingAutoSyncNotifyOnFail = true;
      return;
    }
    const nowTs = Date.now();
    if (!force && nowTs - lastAutoSyncAt < 90_000) return;
    let rec;
    try {
      rec = getMergedRecords();
    } catch (_) {
      return;
    }
    if (!ignoreAutoSync && rec.autoSync === false) return;
    if (!rec.profile?.nickname || !rec.profile.nickname.trim()) {
      if (notifyOnFail) {
        showToast('本地已改，请先在「上传战绩」填写昵称并上传', 'info');
      }
      return;
    }
    const epoch = syncEpoch;
    const sentPlayerId = rec.profile.playerId || '';
    autoSyncInFlight = true;
    lastAutoSyncAt = nowTs;
    try {
      const res = await syncToLeaderboard(rec, { fetchImpl: globalThis.fetch });
      if (disposed || epoch !== syncEpoch) return;
      const latestRec = getMergedRecords();
      if ((latestRec.profile?.playerId || '') !== sentPlayerId) return;
      if (res.ok) {
        latestRec.lastSyncAt = res.syncedAt || Date.now();
        saveRecords(latestRec, false);
        if (res.data?.boards) boardsCache = res.data.boards;
        if (recordsOpen && !isEditingRecField()) {
          renderRecordsModal();
        }
      } else if (notifyOnFail) {
        showToast('本地已改，云端同步失败，请稍后手动上传', 'warning');
      }
    } catch (_) {
      if (notifyOnFail && !disposed && epoch === syncEpoch) {
        showToast('本地已改，云端同步失败，请稍后手动上传', 'warning');
      }
    } finally {
      autoSyncInFlight = false;
      drainPendingAutoSync(epoch);
    }
  }

  function compressAvatarImageFile(file) {
    return new Promise((resolve, reject) => {
      if (!file || typeof FileReader === 'undefined') {
        reject(new Error('当前环境不支持读取图片'));
        return;
      }
      if (file.size > 8 * 1024 * 1024) {
        reject(new Error('图片太大（请选 8MB 以内的图片）'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('图片读取失败'));
      reader.onload = () => {
        const src = String(reader.result || '');
        if (!src.startsWith('data:image/')) {
          reject(new Error('请选择有效的图片文件'));
          return;
        }
        if (typeof Image === 'undefined' || typeof document === 'undefined') {
          reject(new Error('当前环境不支持裁剪图片'));
          return;
        }
        const img = new Image();
        img.onerror = () => reject(new Error('无法解析该图片格式'));
        img.onload = () => {
          try {
            const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
            if (!side || side <= 0) {
              reject(new Error('图片尺寸无效'));
              return;
            }
            const sx = Math.floor(((img.naturalWidth || img.width) - side) / 2);
            const sy = Math.floor(((img.naturalHeight || img.height) - side) / 2);
            const canvas = document.createElement('canvas');
            canvas.width = 96;
            canvas.height = 96;
            const ctx2d = canvas.getContext('2d');
            if (!ctx2d) {
              reject(new Error('浏览器不支持画布裁剪'));
              return;
            }
            ctx2d.drawImage(img, sx, sy, side, side, 0, 0, 96, 96);
            let out = '';
            for (const [mime, q] of [
              ['image/webp', 0.82],
              ['image/jpeg', 0.82],
              ['image/jpeg', 0.65],
              ['image/jpeg', 0.48],
            ]) {
              const candidate = canvas.toDataURL(mime, q);
              if (candidate.startsWith('data:image/') && candidate.length <= 28000) {
                out = candidate;
                break;
              }
            }
            if (!out) {
              reject(new Error('压缩后图片仍过大，请换一张简洁图片'));
              return;
            }
            resolve(out);
          } catch (_) {
            reject(new Error('裁剪头像失败'));
          }
        };
        img.src = src;
      };
      reader.readAsDataURL(file);
    });
  }

  function renderRecordsModal({ preserveScroll = true } = {}) {
    if (!recordsHostEl || !recordsOpen) return;
    const prevChipsEl = preserveScroll ? recordsHostEl.querySelector?.('.spa-rec-chips') : null;
    const prevChipsLeft = prevChipsEl ? Number(prevChipsEl.scrollLeft) || 0 : 0;
    const prevSubChipsEl = preserveScroll ? recordsHostEl.querySelector?.('.spa-rec-subchips') : null;
    const prevSubChipsLeft = prevSubChipsEl ? Number(prevSubChipsEl.scrollLeft) || 0 : 0;
    const prevHlFiltersEl = preserveScroll ? recordsHostEl.querySelector?.('.spa-rec-hl-filters') : null;
    const prevHlFiltersLeft = prevHlFiltersEl ? Number(prevHlFiltersEl.scrollLeft) || 0 : 0;
    const prevBodyEl = preserveScroll ? recordsHostEl.querySelector?.('.spa-rec-body') : null;
    const prevBodyTop = prevBodyEl ? Number(prevBodyEl.scrollTop) || 0 : 0;

    const prefs = storage.getPrefs();
    const rec = getMergedRecords();
    recordsHostEl.innerHTML = renderRecordsModalMarkup({
      records: rec,
      leaderboardEnabled: prefs.leaderboardEnabled !== false,
      noticeDismissed: Boolean(prefs.leaderboardNoticeDismissed),
      uiState: recordsUi,
      boardsData: boardsCache,
      catalog: GAME_CATALOG,
      renderBadge: renderGameBadgeSvg,
      renderTileSvg: cachedRenderTileSvg || undefined,
      iconSvg,
      escapeHtml,
    });

    if (preserveScroll) {
      const nextChipsEl = recordsHostEl.querySelector?.('.spa-rec-chips');
      if (nextChipsEl && prevChipsLeft > 0) nextChipsEl.scrollLeft = prevChipsLeft;
      const nextSubChipsEl = recordsHostEl.querySelector?.('.spa-rec-subchips');
      if (nextSubChipsEl && prevSubChipsLeft > 0) nextSubChipsEl.scrollLeft = prevSubChipsLeft;
      const nextHlFiltersEl = recordsHostEl.querySelector?.('.spa-rec-hl-filters');
      if (nextHlFiltersEl && prevHlFiltersLeft > 0) nextHlFiltersEl.scrollLeft = prevHlFiltersLeft;
      const nextBodyEl = recordsHostEl.querySelector?.('.spa-rec-body');
      if (nextBodyEl && prevBodyTop > 0) nextBodyEl.scrollTop = prevBodyTop;
    }
  }

  async function refreshLeaderboardBoards({ force = false, rosterLimit = null } = {}) {
    if (!isLeaderboardEnabled()) return;
    if (recordsUi.boardsLoading) return;
    if (boardsCache && !force && !rosterLimit) return;
    const epoch = syncEpoch;
    recordsUi.boardsLoading = true;
    recordsUi.boardsError = '';
    if (!isEditingRecField()) renderRecordsModal();
    const res = await fetchLeaderboardBoards({ fetchImpl: globalThis.fetch, rosterLimit, compact: true });
    recordsUi.boardsLoading = false;
    if (disposed || !recordsOpen || epoch !== syncEpoch || !isLeaderboardEnabled()) return;
    if (res.ok) {
      boardsCache = res.data;
      recordsUi.boardsError = '';
    } else {
      recordsUi.boardsError = res.error || '拉取榜单失败';
    }
    if (!isEditingRecField()) renderRecordsModal();
  }

  async function submitLeaderboardSync() {
    if (!isLeaderboardEnabled() || recordsUi.syncing) return;
    const rec = getMergedRecords();
    const nick = (recordsUi.draftNickname !== undefined ? recordsUi.draftNickname : rec.profile.nickname).trim();
    const bio = (recordsUi.draftBio !== undefined ? recordsUi.draftBio : rec.profile.bio).trim();
    const avatar = recordsUi.draftAvatarGameId || rec.profile.avatarGameId || 'mahjong';
    const customAvatar = recordsUi.draftCustomAvatar !== undefined ? recordsUi.draftCustomAvatar : (rec.profile.customAvatar || '');
    const favGame = recordsUi.draftFavoriteGameId !== undefined ? recordsUi.draftFavoriteGameId : (rec.profile.favoriteGameId || '');
    const autoSync = recordsUi.draftAutoSync !== undefined ? Boolean(recordsUi.draftAutoSync) : rec.autoSync !== false;
    if (!nick) {
      recordsUi.syncError = '请先填一个昵称再上传哦';
      recordsUi.syncMessage = '';
      renderRecordsModal();
      return;
    }
    rec.profile.nickname = nick.slice(0, 24);
    rec.profile.bio = bio.slice(0, 60);
    rec.profile.avatarGameId = avatar;
    rec.profile.customAvatar = customAvatar;
    rec.profile.favoriteGameId = favGame;
    rec.autoSync = autoSync;
    saveRecords(rec, true);

    const epoch = syncEpoch;
    const sentPlayerId = rec.profile.playerId || '';
    recordsUi.syncing = true;
    recordsUi.syncError = '';
    recordsUi.syncMessage = '';
    renderRecordsModal();

    const res = await syncToLeaderboard(rec, { fetchImpl: globalThis.fetch });
    recordsUi.syncing = false;
    if (disposed) return;
    if (epoch !== syncEpoch) {
      if (recordsOpen && !isEditingRecField()) renderRecordsModal();
      return;
    }
    const latestRec = getMergedRecords();
    if ((latestRec.profile?.playerId || '') !== sentPlayerId) {
      if (recordsOpen && !isEditingRecField()) renderRecordsModal();
      return;
    }
    if (res.ok) {
      latestRec.lastSyncAt = res.syncedAt || Date.now();
      saveRecords(latestRec, true);
      if (res.data?.boards) boardsCache = res.data.boards;
      recordsUi.syncMessage = '战绩已同步到全服榜！';
      recordsUi.syncError = '';
      showToast('已同步到全服排行榜', 'success');
    } else {
      recordsUi.syncError = res.error || '上传失败，请稍后重试';
      recordsUi.syncMessage = '';
    }
    if (!isEditingRecField()) renderRecordsModal();
    drainPendingAutoSync(epoch);
  }

  function closeRecordsModal() {
    if (!recordsOpen) return;
    recordsOpen = false;
    if (recordsHostEl) {
      recordsHostEl.hidden = true;
      recordsHostEl.innerHTML = '';
    }
    if (drawerEl.hidden) shellEl.classList.remove('spa-shell-drawer-open');
    if (activeGameId) syncPlaytimeTicker();
    else lobbyController.render();
  }

  function openRecordsModal() {
    if (!recordsHostEl) return;
    if (activeGameId) {
      syncLocalRecordsFromSaves();
      maybeAutoSyncLeaderboard();
    }
    syncLocalRecordsFromSaves();
    setDrawerOpen(false);
    recordsUi.syncMessage = '';
    recordsUi.syncError = '';
    if (!isLeaderboardEnabled()) {
      recordsUi.tab = 'mine';
      recordsUi.uploadOpen = false;
    }
    recordsOpen = true;
    syncPlaytimeTicker();
    recordsHostEl.hidden = false;
    shellEl.classList.add('spa-shell-drawer-open');
    renderRecordsModal();
    ensureMahjongTileRenderer().then((fn) => {
      if (fn && !disposed && recordsOpen && !isEditingRecField()) renderRecordsModal();
    });
  }

  const lobbyController = createLobbyController({
    bodyEl,
    catalog: GAME_CATALOG,
    storage,
    renderBadgeSvg: renderGameBadgeSvg,
    iconSvg,
    escapeHtml,
    showToast,
    renderHeader: () =>
      renderLobbyRecordsFooter({
        records: getMergedRecords(),
        leaderboardEnabled: isLeaderboardEnabled(),
        iconSvg,
        escapeHtml,
      }),
  });

  function renderLobby() {
    unmountActiveGame();
    titleEl.textContent = '猫窝卡带';
    backBtn.hidden = true;
    setDrawerOpen(false);
    lobbyController.render();
  }

  function launchGame(gameId) {
    lobbyController.cancelDrag();
    const entry = getGameEntry(gameId);
    if (!entry || !entry.module) {
      showToast('该游戏将在后续阶段接入', 'info');
      return;
    }
    unmountActiveGame();
    try {
      const rawRec = typeof storage.getRecords === 'function' ? storage.getRecords() : null;
      if (!rawRec || !rawRec.migratedLegacy?.[gameId]) {
        const rec = getMergedRecords();
        rec.migratedLegacy[gameId] = true;
        saveRecords(rec, false);
      }
    } catch (_) {}
    activeGameId = gameId;
    if (shellEl?.dataset) shellEl.dataset.game = gameId;
    titleEl.textContent = entry.name;
    backBtn.hidden = false;
    setDrawerOpen(false);
    storage.updatePrefs({ lastGameId: gameId });
    applyLandscapeMode();

    try {
      activeInstance = entry.module.mount({
        container: bodyEl,
        storage,
        scheduler,
        sound,
        toast: showToast,
        getPrefs: () => getGamePrefs(),
        setHeaderTitle: (text) => {
          if (activeGameId === gameId && typeof text === 'string' && text.trim()) {
            titleEl.textContent = text;
          }
        },
        setLandscape: (enabled) => {
          const prefKey = landscapePrefKey();
          if (!prefKey) return false;
          storage.updatePrefs({ [prefKey]: Boolean(enabled) });
          const next = applyLandscapeMode();
          syncBackdropViewport();
          return next;
        },
        onGameEvent: handleGameEvent,
        isMahjongHighlightSaved: (highlightId) => {
          const id = typeof highlightId === 'string' ? highlightId.trim() : '';
          if (!id) return false;
          try {
            const rec = getMergedRecords();
            return rec.highlights.some((h) => h.id === id);
          } catch (_) {
            return false;
          }
        },
        onMahjongRoundSettled: (ev) => {
          if (!ev || typeof ev !== 'object') return;
          try {
            const rec = getMergedRecords();
            recordGameResult(rec, {
              gameId: 'mahjong',
              subId: ev.presetId || undefined,
              won: Boolean(ev.won),
            });
            saveRecords(rec, false);
            maybeAutoSyncLeaderboard();
          } catch (_) {}
        },
        onFatalError: (err) => {
          unmountActiveGame();
          renderErrorFallback(gameId, err);
        },
      });
      syncPlaytimeTicker();
      if (suspendLocks.size > 0) {
        suspendRuntime();
      }
    } catch (err) {
      console.error('[CatCart] mount game failed:', err);
      unmountActiveGame();
      renderErrorFallback(gameId, err);
    }
  }

  function renderDataDrawer() {
    const prefs = storage.getPrefs();
    const themePref = prefs.theme || 'tavern';
    setDrawerOpen(true);
    const updateBtnLabel = isUpdating
      ? '更新中...'
      : updateState.latestRemoteVersion
        ? `立即更新 v${updateState.latestRemoteVersion}`
        : '立即更新';
    const autoUpdateEnabled = prefs.autoCheckUpdate !== false;
    const defaultUpdateStatus = autoUpdateEnabled
      ? '已开启自动检测；支持一键拉取最新代码并热更新（免刷新）'
      : '已关闭自动检测，可随时手动检查或一键热更新';
    drawerEl.innerHTML = `
      <div class="spa-drawer-card">
        <div class="spa-drawer-head">
          <strong>设置与本地存档</strong>
          <button type="button" class="spa-icon-btn" data-shell-act="close-drawer" aria-label="关闭设置">${iconSvg('close', { size: 17 })}</button>
        </div>
        <div class="spa-toggle-row spa-theme-row">
          <span>外观模式</span>
          <div class="spa-theme-pills" role="group" aria-label="外观模式">
            <button type="button" class="spa-theme-pill ${themePref === 'tavern' ? 'is-active' : ''}" data-shell-act="set-theme" data-theme-val="tavern">酒馆</button>
            <button type="button" class="spa-theme-pill ${themePref === 'auto' ? 'is-active' : ''}" data-shell-act="set-theme" data-theme-val="auto">系统</button>
            <button type="button" class="spa-theme-pill ${themePref === 'dark' ? 'is-active' : ''}" data-shell-act="set-theme" data-theme-val="dark">黑夜</button>
            <button type="button" class="spa-theme-pill ${themePref === 'light' ? 'is-active' : ''}" data-shell-act="set-theme" data-theme-val="light">白天</button>
          </div>
        </div>
        <label class="spa-toggle-row">
          <span>显示悬浮入口球</span>
          <input type="checkbox" data-pref="fabVisible" ${prefs.fabVisible ? 'checked' : ''} />
        </label>
        <label class="spa-toggle-row">
          <span>自动检查更新</span>
          <input type="checkbox" data-pref="autoCheckUpdate" ${prefs.autoCheckUpdate !== false ? 'checked' : ''} />
        </label>
        <label class="spa-toggle-row">
          <span>启用全服排行榜</span>
          <input type="checkbox" data-pref="leaderboardEnabled" ${prefs.leaderboardEnabled !== false ? 'checked' : ''} />
        </label>
        <div class="spa-update-box" data-role="update-box">
          <div class="spa-update-head">
            <span>扩展版本 <strong>${escapeHtml(versionDisplayText)}</strong></span>
            <div class="spa-update-btns">
              <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-shell-act="do-update" ${updateState.hasUpdate ? '' : 'hidden'} ${isUpdating ? 'disabled' : ''}>${escapeHtml(updateBtnLabel)}</button>
              <button type="button" class="spa-btn spa-btn-sm" data-shell-act="check-update" ${isUpdating || isCheckingUpdate ? 'disabled' : ''}>${isCheckingUpdate ? '检查中...' : '检查更新'}</button>
            </div>
          </div>
          <div class="spa-muted spa-update-status" data-role="drawer-update-status">${escapeHtml(updateState.statusText || defaultUpdateStatus)}</div>
        </div>
        <div class="spa-drawer-actions">
          <button type="button" class="spa-btn spa-btn-primary" data-shell-act="export-save">导出存档 JSON</button>
          <button type="button" class="spa-btn" data-shell-act="import-save">导入存档 JSON</button>
          <button type="button" class="spa-btn" data-shell-act="reset-fab">重置悬浮球位置</button>
          ${storage.isCorruptReadOnly?.() ? '<button type="button" class="spa-btn" data-shell-act="export-corrupt-save">导出原始坏档</button>' : ''}
        </div>
        <p class="spa-muted spa-drawer-note">${storage.isCorruptReadOnly?.() ? '当前处于坏档只读保护模式（原本地存档未被覆盖），请先导出原始坏档。' : '存档保存在当前浏览器的本地存储中，换角色卡不会丢失；导入失败不会破坏现有存档。'}</p>
      </div>
    `;
  }

  function lockBodyScroll() {
    if (bodyOverflowLocked) return;
    const body = typeof document !== 'undefined' ? document.body : null;
    if (!body?.style) return;
    savedBodyOverflow = body.style.overflow || '';
    bodyOverflowLocked = true;
    body.style.overflow = 'hidden';
  }

  function restoreBodyScroll() {
    if (!bodyOverflowLocked) return;
    const body = typeof document !== 'undefined' ? document.body : null;
    if (body?.style) body.style.overflow = savedBodyOverflow;
    bodyOverflowLocked = false;
    savedBodyOverflow = '';
  }

  function openArcade() {
    if (isOpen) return;
    // Prevent mobile soft keyboard from staying open and crushing viewport height
    try {
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
    } catch (_) {}

    isOpen = true;
    lockBodyScroll();
    applyThemeMode();
    backdropEl.hidden = false;
    applyFabVisibility();
    applyLandscapeMode();
    syncBackdropViewport();
    updateMuteIcon();
    removeSuspendLock('modal_closed');
    resetFabIdleTimer();

    if (!activeGameId) {
      renderLobby();
    } else {
      syncPlaytimeTicker();
    }

    if (updateState.hasUpdate) {
      maybeToastAutoUpdate();
    }
    if (
      isAutoUpdateEnabled() &&
      (getStContext() || autoCheckUpdate === true) &&
      (lastUpdateCheckAt === 0 || Date.now() - lastUpdateCheckAt > 30 * 60 * 1000)
    ) {
      checkExtensionUpdate({ silent: true });
    }
  }

  function closeArcade() {
    if (!isOpen) return;
    lobbyController.cancelDrag();
    flushActivePlaytime();
    stopPlaytimeTicker();
    if (activeGameId) {
      syncLocalRecordsFromSaves();
      maybeAutoSyncLeaderboard();
    }
    if (recordsOpen) {
      recordsOpen = false;
      if (recordsHostEl) {
        recordsHostEl.hidden = true;
        recordsHostEl.innerHTML = '';
      }
    }
    if (activeGameId) {
      addSuspendLock('modal_closed');
    } else {
      storage.flush();
    }
    isOpen = false;
    setDrawerOpen(false);
    restoreBodyScroll();
    clearBackdropViewportPatch();
    backdropEl.hidden = true;
    applyFabVisibility();
    applyLandscapeMode();
    resetFabIdleTimer();
  }

  function exportSaveText() {
    if (activeInstance && typeof activeInstance.flush === 'function') {
      try {
        activeInstance.flush();
      } catch (err) {
        console.warn('[CatCart] flush before export error:', err);
      }
    }
    return storage.exportJson();
  }

  function exportSaveFile() {
    try {
      const jsonText = exportSaveText();
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `catcart-save-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('存档已导出', 'success');
    } catch (err) {
      showToast(`导出失败：${err?.message || err}`, 'error');
    }
  }

  function applyImportSaveText(text) {
    const prevGameId = activeGameId;
    invalidateSyncEpoch();
    // Unmount active game FIRST with skipAutoSync so old account never triggers auto-sync.
    if (prevGameId) {
      unmountActiveGame({ skipAutoSync: true });
    }
    try {
      storage.importJson(text);
    } catch (err) {
      if (prevGameId) {
        try {
          launchGame(prevGameId);
        } catch (_) {}
      }
      throw err;
    }
    invalidateSyncEpoch();
    if (conflictPayload) {
      conflictPayload = null;
      suspendLocks.delete('storage_conflict');
      renderConflictBanner();
      resumeRuntimeIfClear();
    }
    syncUiFromPrefs();
    if (prevGameId) {
      launchGame(prevGameId);
    } else {
      renderLobby();
    }
  }

  function acceptConflictIncoming() {
    if (!conflictPayload) return false;
    const payload = conflictPayload;
    const prevGameId = activeGameId;
    invalidateSyncEpoch();
    // Unmount FIRST with skipPersist so old game's unmount() never overwrites the
    // remote save already written in localStorage by the other tab.
    if (prevGameId) {
      unmountActiveGame({ skipPersist: true, skipAutoSync: true });
    }
    let ok = false;
    try {
      ok = Boolean(payload.acceptIncoming());
    } catch (err) {
      if (prevGameId) {
        try {
          launchGame(prevGameId);
        } catch (_) {}
      }
      throw err;
    }
    if (!ok) {
      if (prevGameId) {
        try {
          launchGame(prevGameId);
        } catch (_) {}
      }
      return false;
    }
    invalidateSyncEpoch();
    conflictPayload = null;
    renderConflictBanner();
    removeSuspendLock('storage_conflict');
    syncPlaytimeTicker();
    syncUiFromPrefs();
    if (prevGameId) {
      launchGame(prevGameId);
    } else {
      renderLobby();
    }
    return true;
  }

  function keepConflictCurrent() {
    if (!conflictPayload) return false;
    const ok = Boolean(conflictPayload.keepCurrent({ force: true }));
    if (!ok) {
      showToast('保留当前存档写入失败（空间不足）', 'error');
      return false;
    }
    conflictPayload = null;
    renderConflictBanner();
    removeSuspendLock('storage_conflict');
    syncPlaytimeTicker();
    return true;
  }

  onDom(fileInputEl, 'change', async () => {
    const file = fileInputEl.files?.[0];
    fileInputEl.value = '';
    if (!file) return;
    if (Number.isFinite(file.size) && file.size > 1024 * 1024) {
      showToast('导入失败：文件超过 1MB 上限', 'error');
      return;
    }
    try {
      const text = await file.text();
      applyImportSaveText(text);
      showToast('存档导入成功', 'success');
    } catch (err) {
      showToast(err?.message || '导入失败', 'error');
    }
  });

  // --- Extension update check & zero-reload hot-update (aligned with ST/TauriTavern) ---
  function getFetchFn() {
    return typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
  }

  function clearHotRestoreFlag() {
    if (globalThis.window && globalThis.window.__stCatCartHotRestore !== undefined) {
      try {
        delete globalThis.window.__stCatCartHotRestore;
      } catch (_) {
        globalThis.window.__stCatCartHotRestore = undefined;
      }
    }
  }

  function fetchWithTimeout(url, options = {}, ms = 12000) {
    const fn = getFetchFn();
    if (typeof fn !== 'function') {
      return Promise.reject(new Error('fetch unavailable'));
    }
    if (disposed || lifecycleAbort?.signal?.aborted) {
      return Promise.reject(new Error('disposed'));
    }
    if (typeof AbortController !== 'undefined') {
      const reqCtrl = new AbortController();
      const onParentAbort = () => reqCtrl.abort();
      lifecycleAbort?.signal?.addEventListener?.('abort', onParentAbort, { once: true });
      const timer = setTimeout(() => reqCtrl.abort(), ms);
      return Promise.resolve()
        .then(() => fn(url, { ...options, signal: reqCtrl.signal }))
        .finally(() => {
          clearTimeout(timer);
          lifecycleAbort?.signal?.removeEventListener?.('abort', onParentAbort);
        });
    }
    return fn(url, options);
  }

  async function detectExtensionGlobalFlag() {
    const ctx = getStContext();
    try {
      const discResp = await fetchWithTimeout(
        '/api/extensions/discover',
        { headers: ctx?.getRequestHeaders?.() || {} },
        10000,
      );
      if (disposed) return false;
      if (discResp.ok) {
        const list = await discResp.json();
        const match = Array.isArray(list)
          ? list.find((x) => x && (x.name === `third-party/${folderName}` || x.name === folderName))
          : null;
        if (match && match.type === 'global') return true;
      }
    } catch (_) {}
    return false;
  }

  async function fetchRemoteManifestNoCache() {
    // 1. GitHub Contents API has zero CDN lag (unlike raw.githubusercontent.com's 5-min Fastly cache)
    try {
      const resp = await fetchWithTimeout(
        githubApiManifestUrl,
        {
          cache: 'no-store',
          headers: { Accept: 'application/vnd.github.raw+json' },
        },
        10000,
      );
      if (disposed) throw new Error('disposed');
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.version) return data;
      }
    } catch (err) {
      if (disposed) throw err;
    }

    // 2. Fallback to raw / jsDelivr
    let lastErr = '';
    for (const url of updateManifestUrls) {
      if (disposed) throw new Error('disposed');
      try {
        const resp = await fetchWithTimeout(`${url}?t=${Date.now()}`, { cache: 'no-store' }, 10000);
        if (disposed) throw new Error('disposed');
        if (!resp.ok) {
          lastErr = `HTTP ${resp.status}`;
          continue;
        }
        const data = await resp.json();
        if (data && data.version) return data;
      } catch (err) {
        if (disposed) throw err;
        lastErr = err?.message || 'network error';
      }
    }
    throw new Error(lastErr || 'network error');
  }

  function syncUpdateUi() {
    if (disposed) return;
    if (updateDotEl) {
      updateDotEl.hidden = !updateState.hasUpdate;
    }
    if (!drawerEl.hidden) {
      renderDataDrawer();
    }
    syncStSettingsPanel();
  }

  function flushAndVerifySafeForReload({ postGitPull = false } = {}) {
    if (storage.isConflictLocked()) {
      const msg = postGitPull
        ? '代码已拉取成功，但检测到跨标签页存档冲突，请先解决冲突后再手动刷新页面'
        : '检测到跨标签页存档冲突，请先在上方横幅处理冲突后再更新';
      return { ok: false, msg };
    }
    if (activeInstance && typeof activeInstance.flush === 'function') {
      try {
        activeInstance.flush();
      } catch (_) {}
    }
    storage.flush();
    if (storage.isConflictLocked()) {
      const msg = postGitPull
        ? '代码已拉取成功，但检测到跨标签页存档冲突，请先解决冲突后再手动刷新页面'
        : '检测到跨标签页存档冲突，请先在上方横幅处理冲突后再更新';
      return { ok: false, msg };
    }
    if (storage.isDirty()) {
      const msg = postGitPull
        ? '代码已拉取成功，但本地存档未能落盘（可能存储空间不足），请先导出存档再刷新页面'
        : '本地存档未能落盘（可能存储空间不足），已取消热更新以防进度丢失';
      return { ok: false, msg };
    }
    return { ok: true, msg: '' };
  }

  async function performHotUpdate() {
    if (isUpdating || disposed) return false;

    // Pre-flight guard: never discard unsaved local progress or unresolved cross-tab conflict
    const preCheck = flushAndVerifySafeForReload({ postGitPull: false });
    if (!preCheck.ok) {
      updateState = { ...updateState, statusText: preCheck.msg };
      syncUpdateUi();
      showToast(preCheck.msg, 'warning');
      return false;
    }

    isUpdating = true;
    updateState = {
      ...updateState,
      statusText: '正在拉取最新版本并热更新...',
    };
    syncUpdateUi();

    const ctx = getStContext();
    let gitUpdated = false;
    let reloadedOk = false;

    try {
      const isGlobal = await detectExtensionGlobalFlag();
      if (disposed) return false;

      const headers = {
        ...(ctx?.getRequestHeaders?.() || {}),
        'Content-Type': 'application/json',
      };
      const resp = await fetchWithTimeout(
        '/api/extensions/update',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ extensionName: folderName, global: isGlobal }),
        },
        30000,
      );
      if (disposed) return false;

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        if (disposed) return false;
        throw new Error(errText || `HTTP ${resp.status}`);
      }
      gitUpdated = true;

      // Re-verify storage safety right before hot-reload (user or another tab may have acted during network wait)
      const postCheck = flushAndVerifySafeForReload({ postGitPull: true });
      if (!postCheck.ok) {
        updateState = { ...updateState, statusText: postCheck.msg };
        showToast(postCheck.msg, 'warning');
        return false;
      }

      const targetVer = updateState.latestRemoteVersion;
      if (typeof hotReload === 'function') {
        const toastText = targetVer
          ? `已热更新到 v${targetVer}（如界面异常请刷新）`
          : '热更新完成（如界面异常请刷新）';
        // Capture live UI snapshot right before hotReload()
        const restoreSnapshot = {
          wasOpen: isOpen,
          activeGameId,
          prevReadyCount: GAME_CATALOG.filter((g) => g && g.status === 'ready' && !g.hidden).length,
        };
        // Without ST toastr the old toastEl is destroyed by the reload, so the
        // newly mounted app.js must show the toast on its own live toastEl.
        if (!globalThis.window?.toastr) {
          restoreSnapshot.toastText = toastText;
          restoreSnapshot.toastKind = 'success';
        }
        if (globalThis.window) {
          delete globalThis.window.__stCatCartHotLoadWarning;
          globalThis.window.__stCatCartHotRestore = restoreSnapshot;
        }
        const res = await hotReload();
        if (res !== true) {
          throw new Error('热重载未执行（可能正在重载中）');
        }
        reloadedOk = true;
        const hotLoadWarning = globalThis.window?.__stCatCartHotLoadWarning;
        if (hotLoadWarning) {
          try {
            delete globalThis.window.__stCatCartHotLoadWarning;
          } catch (_) {
            globalThis.window.__stCatCartHotLoadWarning = undefined;
          }
          if (globalThis.window?.toastr) {
            showToast(hotLoadWarning, 'warning');
          }
        } else if (globalThis.window?.toastr) {
          showToast(toastText, 'success');
        }
      } else {
        reloadedOk = true;
        updateState = {
          hasUpdate: false,
          latestRemoteVersion: null,
          statusText: '更新完成，请刷新页面生效',
        };
        showToast('更新完成，请刷新页面生效', 'success');
      }
      return true;
    } catch (err) {
      if (disposed && !gitUpdated) return false;
      const msg = gitUpdated
        ? `代码已拉取成功，但热重载失败（${err?.message || '未知错误'}），请直接刷新页面生效`
        : `一键更新失败（${err?.message || '未知错误'}），可前往「管理扩展」手动点更新`;
      if (!disposed) {
        updateState = {
          ...updateState,
          statusText: msg,
        };
      }
      showToast(msg, 'error');
      return false;
    } finally {
      if (!reloadedOk) {
        clearHotRestoreFlag();
      }
      isUpdating = false;
      if (!disposed) syncUpdateUi();
    }
  }

  /** Silent checks only nudge the player once per discovered remote version,
   * and only while the arcade lobby is actually open on screen. */
  function maybeToastAutoUpdate() {
    if (!updateState.hasUpdate || !isOpen) return false;
    const versionKey = updateState.latestRemoteVersion || '__git__';
    if (notifiedUpdateVersion === versionKey) return false;
    notifiedUpdateVersion = versionKey;
    const versionLabel = updateState.latestRemoteVersion
      ? ` v${updateState.latestRemoteVersion}`
      : '';
    showToast(`发现新版本${versionLabel}，点右上角设置即可热更新`, 'info');
    return true;
  }

  async function checkExtensionUpdate({ silent = false } = {}) {
    if (isUpdating || isCheckingUpdate || disposed) return null;
    // A check is actually starting: cancel the pending 3s boot timer so the
    // lobby-open trigger cannot run a redundant second pass right behind it.
    if (bootCheckTimer) {
      clearTimeout(bootCheckTimer);
      bootCheckTimer = null;
    }
    isCheckingUpdate = true;
    lastUpdateCheckAt = Date.now();
    if (!silent) {
      updateState = {
        ...updateState,
        statusText: '正在检查更新...',
      };
      syncUpdateUi();
    }

    const ctx = getStContext();
    let gitOutdated = false;
    let gitChecked = false;
    try {
      const isGlobal = await detectExtensionGlobalFlag();
      if (disposed) {
        isCheckingUpdate = false;
        return null;
      }
      const vResp = await fetchWithTimeout(
        '/api/extensions/version',
        {
          method: 'POST',
          headers: {
            ...(ctx?.getRequestHeaders?.() || {}),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ extensionName: folderName, global: isGlobal }),
        },
        15000,
      );
      if (disposed) {
        isCheckingUpdate = false;
        return null;
      }
      if (vResp.ok) {
        const vData = await vResp.json();
        if (typeof vData?.isUpToDate === 'boolean') {
          gitChecked = true;
          gitOutdated = !vData.isUpToDate;
        }
      }
    } catch (_) {}

    if (disposed) {
      isCheckingUpdate = false;
      return null;
    }

    let remoteManifest = null;
    let lastErr = '';
    try {
      remoteManifest = await fetchRemoteManifestNoCache();
    } catch (err) {
      lastErr = err?.message || 'network error';
    }

    isCheckingUpdate = false;
    if (disposed || isUpdating) return null;

    if (!gitChecked && !remoteManifest) {
      if (!silent) {
        const msg = `检查更新失败（${lastErr || '网络异常'}）`;
        updateState = { ...updateState, statusText: msg };
        syncUpdateUi();
        showToast(msg, 'warning');
      }
      return { hasUpdate: false, error: lastErr || 'network error' };
    }

    const remoteVer = remoteManifest?.version ? String(remoteManifest.version).trim() : '';
    const hasNewerSemver = Boolean(remoteVer && compareSemver(remoteVer, localVersion) > 0);
    const hasUpdate = gitOutdated || hasNewerSemver;

    if (hasUpdate) {
      const latestVer = hasNewerSemver ? remoteVer : '';
      const label = latestVer ? `v${latestVer}` : '新提交';
      const msg = `发现更新（${label}，当前 v${localVersion}），点「立即更新」即可热更新`;
      updateState = {
        hasUpdate: true,
        latestRemoteVersion: latestVer || null,
        statusText: msg,
      };
      syncUpdateUi();
      if (silent) {
        maybeToastAutoUpdate();
      } else {
        showToast(msg, 'info');
      }
      return { hasUpdate: true, latestRemoteVersion: latestVer || null };
    }

    const upToDateMsg = `已是最新版本（v${localVersion}）`;
    updateState = {
      hasUpdate: false,
      latestRemoteVersion: null,
      statusText: !silent || updateState.hasUpdate ? upToDateMsg : updateState.statusText,
    };
    syncUpdateUi();
    if (!silent) {
      showToast(upToDateMsg, 'success');
    }
    return { hasUpdate: false, latestRemoteVersion: null };
  }

  // --- Shell delegated click, change & keyboard handlers ---
  onDom(backdropEl, 'click', (ev) => {
    if (ev.target === backdropEl) {
      closeArcade();
      return;
    }

    const launchBtn = ev.target.closest('[data-launch-game]');
    if (launchBtn) {
      sound.play('tap');
      launchGame(launchBtn.dataset.launchGame);
      return;
    }

    const actBtn = ev.target.closest('[data-shell-act]');
    if (!actBtn) return;
    const act = actBtn.dataset.shellAct;
    if (act === 'close') {
      closeArcade();
    } else if (act === 'back') {
      sound.play('tap');
      renderLobby();
    } else if (act === 'mute') {
      const nextMuted = !sound.getMuted();
      sound.setMuted(nextMuted);
      storage.updatePrefs({ muted: nextMuted });
      updateMuteIcon();
      if (!nextMuted) sound.play('tap');
    } else if (act === 'data') {
      lobbyController.cancelDrag();
      sound.play('tap');
      if (drawerEl.hidden) {
        renderDataDrawer();
        if (
          isAutoUpdateEnabled() &&
          (getStContext() || autoCheckUpdate === true) &&
          Date.now() - lastUpdateCheckAt > 60000
        ) {
          checkExtensionUpdate({ silent: true });
        }
      } else {
        setDrawerOpen(false);
      }
    } else if (act === 'open-records') {
      lobbyController.cancelDrag();
      sound.play('tap');
      openRecordsModal();
    } else if (act === 'close-drawer') {
      setDrawerOpen(false);
    } else if (act === 'set-theme') {
      sound.play('tap');
      setThemePreference(actBtn.dataset.themeVal);
    } else if (act === 'cycle-theme') {
      sound.play('tap');
      cycleThemePreference();
    } else if (act === 'check-update') {
      sound.play('tap');
      checkExtensionUpdate({ silent: false });
    } else if (act === 'do-update') {
      sound.play('tap');
      performHotUpdate();
    } else if (act === 'export-save') {
      exportSaveFile();
    } else if (act === 'export-corrupt-save') {
      const raw = storage.exportCorruptedRawSave?.();
      if (!raw) {
        showToast('当前没有待导出的原始坏档', 'info');
      } else {
        try {
          const blob = new Blob([raw], { type: 'text/plain;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `catcart-corrupt-raw-${new Date().toISOString().slice(0, 10)}.txt`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          showToast('已导出原始坏档内容', 'success');
        } catch (err) {
          showToast(`导出失败：${err?.message || err}`, 'error');
        }
      }
    } else if (act === 'import-save') {
      fileInputEl.click();
    } else if (act === 'reset-fab') {
      storage.updatePrefs({ fabPos: null });
      setFabEdgeDock(null);
      applyFabPosition();
      showToast('悬浮球位置已重置', 'info');
    } else if (act === 'conflict-incoming' && conflictPayload) {
      try {
        const ok = acceptConflictIncoming();
        if (ok) showToast('已同步其他标签页存档', 'info');
        else showToast('同步存档写入失败（空间不足）', 'error');
      } catch (err) {
        showToast(err?.message || '同步存档失败', 'error');
      }
    } else if (act === 'conflict-current' && conflictPayload) {
      if (keepConflictCurrent()) {
        showToast('已保留当前存档', 'info');
      }
    } else if (act === 'reset-crashed') {
      const gid = actBtn.dataset.gameId;
      if (gid) {
        storage.setGameData(gid, null, { immediate: true });
        launchGame(gid);
      }
    }
  });

  onDom(drawerEl, 'change', (ev) => {
    const input = ev.target.closest('input[data-pref]');
    if (!input) return;
    const key = input.dataset.pref;
    storage.updatePrefs({ [key]: Boolean(input.checked) });
    if (key === 'fabVisible') {
      applyFabVisibility();
      syncStSettingsPanel();
    }
    if (key === 'autoCheckUpdate') {
      const autoEnabled = Boolean(input.checked);
      if (!autoEnabled) {
        if (bootCheckTimer) {
          clearTimeout(bootCheckTimer);
          bootCheckTimer = null;
        }
      } else if (
        isAutoUpdateEnabled() &&
        (getStContext() || autoCheckUpdate === true) &&
        Date.now() - lastUpdateCheckAt > 60000
      ) {
        checkExtensionUpdate({ silent: true });
      }
      const statusEl = drawerEl.querySelector('[data-role="drawer-update-status"]');
      if (statusEl) {
        statusEl.textContent =
          updateState.statusText ||
          (autoEnabled
            ? '已开启自动检测；支持一键拉取最新代码并热更新（免刷新）'
            : '已关闭自动检测，可随时手动检查或一键热更新');
      }
    }
    if (key === 'leaderboardEnabled') {
      const enabled = Boolean(input.checked);
      if (!enabled) {
        invalidateSyncEpoch();
        recordsUi.tab = 'mine';
        recordsUi.uploadOpen = false;
      }
      if (!activeGameId) lobbyController.render();
      if (recordsOpen) renderRecordsModal();
      showToast(
        enabled
          ? '已开启全服排行榜'
          : '已关闭全服排行榜（已停止联网同步；此前上传的云端记录仍保留在榜）',
        'info',
      );
    }
    if (activeInstance && typeof activeInstance.onPrefsChange === 'function') {
      try {
        activeInstance.onPrefsChange(getGamePrefs());
      } catch (err) {
        console.warn('[CatCart] onPrefsChange hook error:', err);
      }
    }
  });

  onDom(recordsHostEl, 'click', (ev) => {
    if (ev.target === recordsHostEl || ev.target.classList?.contains('spa-rec-modal')) {
      closeRecordsModal();
      return;
    }
    const btn = ev.target.closest?.('[data-rec-act]');
    if (!btn) return;
    const act = btn.dataset.recAct;
    if (act === 'close') {
      sound.play('tap');
      closeRecordsModal();
    } else if (act === 'dismiss-notice') {
      sound.play('tap');
      storage.updatePrefs({ leaderboardNoticeDismissed: true });
      renderRecordsModal();
    } else if (act === 'switch-tab') {
      const nextTab = btn.dataset.tab || 'mine';
      if (nextTab !== 'mine' && !isLeaderboardEnabled()) return;
      sound.play('tap');
      recordsUi.tab = nextTab;
      renderRecordsModal({ preserveScroll: false });
      if (nextTab !== 'mine') refreshLeaderboardBoards();
    } else if (act === 'open-upload') {
      if (!isLeaderboardEnabled()) return;
      sound.play('tap');
      const rec = getMergedRecords();
      recordsUi.uploadOpen = !recordsUi.uploadOpen;
      recordsUi.draftNickname = rec.profile.nickname;
      recordsUi.draftBio = rec.profile.bio;
      recordsUi.draftAvatarGameId = rec.profile.avatarGameId || 'mahjong';
      recordsUi.draftCustomAvatar = rec.profile.customAvatar || '';
      recordsUi.draftFavoriteGameId = rec.profile.favoriteGameId || '';
      recordsUi.draftAutoSync = rec.autoSync !== false;
      recordsUi.syncError = '';
      recordsUi.syncMessage = '';
      renderRecordsModal();
    } else if (act === 'close-upload') {
      sound.play('tap');
      recordsUi.uploadOpen = false;
      renderRecordsModal();
    } else if (act === 'pick-avatar') {
      sound.play('tap');
      recordsUi.draftAvatarGameId = btn.dataset.gameId || 'mahjong';
      recordsUi.draftCustomAvatar = '';
      renderRecordsModal();
    } else if (act === 'upload-avatar' || act === 'pick-custom-avatar') {
      sound.play('tap');
      if (avatarFileInputEl) {
        avatarFileInputEl.value = '';
        avatarFileInputEl.click();
      }
    } else if (act === 'clear-custom-avatar') {
      sound.play('tap');
      recordsUi.draftCustomAvatar = '';
      renderRecordsModal();
    } else if (act === 'submit-sync') {
      sound.play('tap');
      submitLeaderboardSync();
    } else if (act === 'toggle-share') {
      if (!isLeaderboardEnabled()) return;
      const hlId = btn.dataset.highlightId;
      if (!hlId) return;
      sound.play('tap');
      const rec = getMergedRecords();
      setHighlightShared(rec, hlId);
      saveRecords(rec, true);
      renderRecordsModal();
      maybeAutoSyncLeaderboard({ force: true, ignoreAutoSync: true, notifyOnFail: true });
    } else if (act === 'remove-highlight') {
      const hlId = btn.dataset.highlightId;
      if (!hlId) return;
      sound.play('tap');
      const rec = getMergedRecords();
      const targetHl = rec.highlights.find((h) => h.id === hlId);
      const wasShared = Boolean(targetHl?.shared);
      removeMahjongHighlight(rec, hlId);
      saveRecords(rec, true);
      showToast('已从大胡纪念册取消收藏', 'info');
      renderRecordsModal();
      maybeAutoSyncLeaderboard({ force: true, ignoreAutoSync: wasShared, notifyOnFail: true });
    } else if (act === 'filter-hl') {
      sound.play('tap');
      recordsUi.hlRuleFilter = btn.dataset.rule || 'all';
      renderRecordsModal();
    } else if (act === 'toggle-game') {
      const gid = btn.dataset.gameId;
      if (!gid) return;
      sound.play('tap');
      const idx = recordsUi.expandedGameIds.indexOf(gid);
      if (idx >= 0) recordsUi.expandedGameIds.splice(idx, 1);
      else recordsUi.expandedGameIds.push(gid);
      renderRecordsModal();
    } else if (act === 'filter-game') {
      sound.play('tap');
      recordsUi.rankGameId = btn.dataset.gameId || 'mahjong';
      recordsUi.rankSubId = '';
      renderRecordsModal();
    } else if (act === 'filter-sub') {
      sound.play('tap');
      recordsUi.rankSubId = btn.dataset.sub || '';
      renderRecordsModal();
    } else if (act === 'filter-fun') {
      sound.play('tap');
      recordsUi.funKey = btn.dataset.fun || 'wall';
      renderRecordsModal();
    } else if (act === 'refresh-boards') {
      sound.play('tap');
      refreshLeaderboardBoards({ force: true });
    } else if (act === 'load-more-players') {
      sound.play('tap');
      recordsUi.playersVisibleCount = Math.max(20, Number(recordsUi.playersVisibleCount) || 20) + 20;
      const loadedCount = Array.isArray(boardsCache?.players) ? boardsCache.players.length : 0;
      const totalCount = Number(boardsCache?.playerCount) || 0;
      if (recordsUi.playersVisibleCount > loadedCount && totalCount > loadedCount) {
        refreshLeaderboardBoards({ force: true, rosterLimit: Math.min(500, recordsUi.playersVisibleCount) });
      } else {
        renderRecordsModal();
      }
    } else if (act === 'toggle-player') {
      sound.play('tap');
      const pid = btn.dataset.playerId || '';
      recordsUi.expandedPlayerId = recordsUi.expandedPlayerId === pid ? '' : pid;
      renderRecordsModal();
    }
  });

  onDom(recordsHostEl, 'input', (ev) => {
    const field = ev.target?.dataset?.recField;
    if (field === 'nickname') recordsUi.draftNickname = ev.target.value;
    else if (field === 'bio') recordsUi.draftBio = ev.target.value;
  });

  onDom(recordsHostEl, 'change', (ev) => {
    const field = ev.target?.dataset?.recField;
    if (field === 'favoriteGameId') {
      recordsUi.draftFavoriteGameId = ev.target.value || '';
    } else if (field === 'autoSync') {
      const nextAuto = Boolean(ev.target.checked);
      recordsUi.draftAutoSync = nextAuto;
      const rec = getMergedRecords();
      rec.autoSync = nextAuto;
      saveRecords(rec, true);
    }
  });

  onDom(avatarFileInputEl, 'change', async () => {
    const file = avatarFileInputEl?.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressAvatarImageFile(file);
      recordsUi.draftCustomAvatar = dataUrl;
      recordsUi.syncError = '';
      recordsUi.syncMessage = '自定义头像已裁好，点「立即上传」即可同步';
      renderRecordsModal();
      showToast('自定义头像已就绪', 'success');
    } catch (err) {
      recordsUi.syncError = err?.message || '上传头像失败';
      renderRecordsModal();
      showToast(recordsUi.syncError, 'error');
    } finally {
      if (avatarFileInputEl) avatarFileInputEl.value = '';
    }
  });

  onDom(document, 'keydown', (ev) => {
    if (ev.key !== 'Escape' || !isOpen) return;
    if (ev.defaultPrevented) return;
    if (recordsOpen) {
      closeRecordsModal();
    } else if (!drawerEl.hidden) {
      setDrawerOpen(false);
    } else {
      closeArcade();
    }
  });

  // --- Browser lifecycle & cross-tab sync (silent flush/background hold, no pause UI) ---
  onDom(document, 'visibilitychange', () => {
    if (document.hidden) {
      addSuspendLock('page_hidden');
    } else {
      suspendLocks.delete('page_hide');
      removeSuspendLock('page_hidden');
    }
    syncPlaytimeTicker();
  });

  onDom(window, 'pagehide', () => {
    if (activeGameId) addSuspendLock('page_hide');
    else storage.flush();
    syncPlaytimeTicker();
  });

  onDom(window, 'pageshow', () => {
    removeSuspendLock('page_hide');
    syncPlaytimeTicker();
  });

  onDom(window, 'blur', () => {
    lobbyController.cancelDrag();
    if (activeInstance && typeof activeInstance.flush === 'function') {
      try {
        activeInstance.flush();
      } catch (_) {}
    }
    storage.flush();
    sound.suspend();
  });

  onDom(window, 'focus', () => {
    if (!document.hidden) {
      suspendLocks.delete('page_hidden');
      removeSuspendLock('page_hide');
      syncPlaytimeTicker();
    }
  });

  onDom(window, 'storage', (ev) => {
    storage.handleStorageEvent(ev);
  });

  // --- SillyTavern events & extension settings integration ---
  function bindStEvent(es, name, fn) {
    if (!es || !name) return;
    if (typeof es.on === 'function') {
      es.on(name, fn);
      boundStEvents.push([es, name, fn]);
    }
  }

  function syncStSettingsPanel() {
    const block = document.getElementById(SETTINGS_BLOCK_ID);
    if (!block) return;
    const cb = block.querySelector('#spa-st-fab-toggle');
    if (cb) cb.checked = storage.getPrefs().fabVisible;
    const themeSel = block.querySelector('#spa-st-theme-select');
    if (themeSel) themeSel.value = storage.getPrefs().theme || 'tavern';
    const checkBtn = block.querySelector('#spa-st-check-update');
    if (checkBtn) {
      checkBtn.disabled = isUpdating || isCheckingUpdate;
      checkBtn.textContent = isCheckingUpdate ? '检查中...' : '检查更新';
    }
    const doBtn = block.querySelector('#spa-st-do-update');
    if (doBtn) {
      doBtn.style.display = updateState.hasUpdate ? 'inline-block' : 'none';
      doBtn.disabled = isUpdating;
      doBtn.textContent = isUpdating
        ? '更新中...'
        : updateState.latestRemoteVersion
          ? `立即更新 v${updateState.latestRemoteVersion}`
          : '立即更新';
    }
    const statusEl = block.querySelector('#spa-st-update-status');
    if (statusEl) {
      statusEl.textContent = updateState.statusText || '';
    }
  }

  function scheduleBootUpdateCheck() {
    if (bootCheckTimer || disposed || !isAutoUpdateEnabled()) return;
    if (typeof getFetchFn() !== 'function') return;
    bootCheckTimer = setTimeout(() => {
      bootCheckTimer = null;
      if (!disposed) {
        checkExtensionUpdate({ silent: true });
      }
    }, 3000);
  }

  function mountStIntegration() {
    const ctx = getStContext();
    if (!ctx) {
      if (settingsRetries < 15 && !disposed) {
        settingsRetries += 1;
        settingsMountTimer = setTimeout(mountStIntegration, 400);
      }
      return;
    }

    const { eventSource, eventTypes } = ctx;
    if (eventSource && eventTypes) {
      bindStEvent(eventSource, eventTypes.CHAT_CHANGED, () => {
        if (activeInstance && typeof activeInstance.flush === 'function') {
          try {
            activeInstance.flush();
          } catch (_) {}
        }
        storage.flush();
      });
    }

    const panelHost =
      document.getElementById('extensions_settings2') ||
      document.getElementById('extensions_settings');
    if (panelHost && !document.getElementById(SETTINGS_BLOCK_ID)) {
      const block = document.createElement('div');
      block.id = SETTINGS_BLOCK_ID;
      block.className = 'inline-drawer';
      block.innerHTML = `
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>✦ 猫窝卡带</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <div class="spa-st-panel-body" style="padding:8px 4px;display:flex;flex-direction:column;gap:8px;">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
              <input id="spa-st-fab-toggle" type="checkbox" ${storage.getPrefs().fabVisible ? 'checked' : ''} />
              <span>显示悬浮入口球</span>
            </label>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span style="font-size:13px;">外观模式</span>
              <select id="spa-st-theme-select" class="text_pole" style="width:auto;min-width:112px;margin:0;padding:4px 28px 4px 10px;">
                <option value="tavern" ${(storage.getPrefs().theme || 'tavern') === 'tavern' ? 'selected' : ''}>跟随酒馆</option>
                <option value="auto" ${storage.getPrefs().theme === 'auto' ? 'selected' : ''}>跟随系统</option>
                <option value="dark" ${storage.getPrefs().theme === 'dark' ? 'selected' : ''}>黑夜模式</option>
                <option value="light" ${storage.getPrefs().theme === 'light' ? 'selected' : ''}>白天模式</option>
              </select>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <button id="spa-st-open-btn" type="button" class="menu_button" style="width:auto;margin:0;">打开猫窝卡带</button>
              <button id="spa-st-do-update" type="button" class="menu_button" style="display:none;width:auto;margin:0;">立即更新</button>
              <button id="spa-st-check-update" type="button" class="menu_button" style="width:auto;margin:0;">检查更新</button>
            </div>
            <div id="spa-st-update-status" style="font-size:12px;opacity:0.8;"></div>
          </div>
        </div>
      `;
      panelHost.appendChild(block);

      const fabToggle = block.querySelector('#spa-st-fab-toggle');
      const themeSelect = block.querySelector('#spa-st-theme-select');
      const openBtn = block.querySelector('#spa-st-open-btn');
      const checkBtn = block.querySelector('#spa-st-check-update');
      const doBtn = block.querySelector('#spa-st-do-update');
      if (fabToggle) {
        onDom(fabToggle, 'change', () => {
          storage.updatePrefs({ fabVisible: Boolean(fabToggle.checked) });
          applyFabVisibility();
        });
      }
      if (themeSelect) {
        onDom(themeSelect, 'change', () => {
          setThemePreference(themeSelect.value);
        });
      }
      if (openBtn) {
        onDom(openBtn, 'click', () => openArcade());
      }
      if (checkBtn) {
        onDom(checkBtn, 'click', () => checkExtensionUpdate({ silent: false }));
      }
      if (doBtn) {
        onDom(doBtn, 'click', () => performHotUpdate());
      }
      syncStSettingsPanel();
    }

    // Silent background update check 3s after ST integration boots
    scheduleBootUpdateCheck();
  }

  updateMuteIcon();
  applyThemeMode();
  const colorSchemeMql =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: light)')
      : null;
  if (colorSchemeMql && typeof colorSchemeMql.addEventListener === 'function') {
    onDom(colorSchemeMql, 'change', () => {
      if (disposed) return;
      applyThemeMode();
      const pref = storage.getPrefs().theme || 'tavern';
      if (!activeGameId && isOpen && (pref === 'auto' || pref === 'tavern')) {
        const drawerWasOpen = !drawerEl.hidden;
        renderLobby();
        if (drawerWasOpen) renderDataDrawer();
      }
    });
  }
  let hostThemeObserver = null;
  if (typeof MutationObserver === 'function' && typeof document !== 'undefined') {
    try {
      hostThemeObserver = new MutationObserver(() => {
        if (disposed || (storage.getPrefs().theme || 'tavern') !== 'tavern') return;
        applyThemeMode();
      });
      if (document.documentElement && typeof document.documentElement.setAttribute === 'function') {
        hostThemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
      }
      if (document.body && typeof document.body.setAttribute === 'function') {
        hostThemeObserver.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
      }
    } catch (_) {
      hostThemeObserver = null;
    }
  }
  applyFabPosition();
  applyFabVisibility();
  mountStIntegration();
  if (autoCheckUpdate === true) {
    scheduleBootUpdateCheck();
  }

  const degradedList = Array.isArray(degradedGames) && degradedGames.length > 0
    ? degradedGames
    : GAME_CATALOG.filter((g) => g?.degraded).map((g) => ({ id: g.id, name: g.name }));
  const currentReadyCount = GAME_CATALOG.filter((g) => g && g.status === 'ready' && !g.hidden).length;

  // Restore open modal & active game cleanly after hotReload() (intentionally ignore legacy pause fields)
  if (globalThis.window && globalThis.window.__stCatCartHotRestore) {
    const restore = globalThis.window.__stCatCartHotRestore;
    clearHotRestoreFlag();
    const countDropped = Number.isInteger(restore?.prevReadyCount) && currentReadyCount < restore.prevReadyCount;
    if (degradedList.length > 0 || countDropped) {
      const names = degradedList.map((g) => g.name || g.id).join('、');
      const warnMsg = names
        ? `热更新后部分卡带加载降级（${names}），请刷新页面重试`
        : `热更新后可用卡带减少（${currentReadyCount}/${restore.prevReadyCount}），请刷新页面重试`;
      updateState = { ...updateState, statusText: warnMsg };
      if (globalThis.window) {
        globalThis.window.__stCatCartHotLoadWarning = warnMsg;
      }
      if (restore) {
        restore.toastText = warnMsg;
        restore.toastKind = 'warning';
      }
    }
    if (restore?.wasOpen) {
      openArcade();
      if (restore.activeGameId && getGameEntry(restore.activeGameId)?.status === 'ready') {
        launchGame(restore.activeGameId);
      }
    }
    if (restore?.toastText && !globalThis.window?.toastr) {
      showToast(restore.toastText, restore.toastKind || 'success');
    }
  } else if (degradedList.length > 0) {
    const names = degradedList.map((g) => g.name || g.id).join('、');
    updateState = {
      ...updateState,
      statusText: `部分卡带加载降级（${names}），请检查扩展文件或刷新重试`,
    };
  }

  if (storage.isCorruptReadOnly?.()) {
    showToast('本地存档异常且备份失败，已进入只读保护模式防止覆盖原档', 'warning');
  }

  // Exception-safe complete cleanup for hot-reload
  function cleanup() {
    disposed = true;
    try {
      hostThemeObserver?.disconnect?.();
      hostThemeObserver = null;
    } catch (_) {}
    try {
      lifecycleAbort?.abort?.();
    } catch (_) {}
    try {
      if (settingsMountTimer) {
        clearTimeout(settingsMountTimer);
        settingsMountTimer = null;
      }
      if (bootCheckTimer) {
        clearTimeout(bootCheckTimer);
        bootCheckTimer = null;
      }
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      clearFabIdleTimer();
      stopPlaytimeTicker();
      try {
        lobbyController.destroy();
      } catch (_) {}
      try {
        unmountActiveGame();
      } catch (_) {}
      try {
        scheduler.cancelAll();
      } catch (_) {}
      try {
        storage.dispose();
      } catch (_) {}
      try {
        sound.dispose();
      } catch (_) {}
    } finally {
      try {
        restoreBodyScroll();
      } catch (_) {}
      for (const [target, type, fn, opts] of boundDom) {
        try {
          target.removeEventListener(type, fn, opts);
        } catch (_) {}
      }
      boundDom.length = 0;

      for (const [es, evName, fn] of boundStEvents) {
        try {
          if (typeof es.removeListener === 'function') es.removeListener(evName, fn);
          else if (typeof es.off === 'function') es.off(evName, fn);
        } catch (_) {}
      }
      boundStEvents.length = 0;

      try {
        rootEl.remove();
      } catch (_) {}
      try {
        const stBlock = document.getElementById(SETTINGS_BLOCK_ID);
        if (stBlock) stBlock.remove();
      } catch (_) {}
    }
  }

  // Expose minimal inspection hooks for automated lifecycle tests
  cleanup.__test = {
    openArcade,
    closeArcade,
    launchGame,
    renderLobby,
    exportSaveText,
    applyImportSaveText,
    acceptConflictIncoming,
    keepConflictCurrent,
    handleStorageEvent: (ev) => storage.handleStorageEvent(ev),
    getGameData: (id) => storage.getGameData(id),
    getPrefs: () => storage.getPrefs(),
    getStorageSnapshot: () => storage.getSnapshot(),
    isConflictLocked: () => storage.isConflictLocked(),
    isCorruptReadOnly: () => Boolean(storage.isCorruptReadOnly?.()),
    exportCorruptedRawSave: () => storage.exportCorruptedRawSave?.() ?? null,
    isPlaytimeTickerRunning: () => Boolean(playTimerId),
    getPlayMarkAt: () => playMarkAt,
    getRecords: () => getMergedRecords(),
    openRecordsModal,
    closeRecordsModal,
    submitLeaderboardSync,
    maybeAutoSyncLeaderboard,
    refreshLeaderboardBoards,
    renderRecordsModal,
    handleGameEvent,
    getSyncEpoch: () => syncEpoch,
    isPaused: () => scheduler.isPaused(),
    isSchedulerPaused: () => scheduler.isPaused(),
    getConflictBannerHidden: () => conflictEl.hidden,
    getConflictBannerHtml: () => conflictEl.innerHTML,
    getActiveGameId: () => activeGameId,
    getExternalLocks: () => [...suspendLocks],
    getThemeMode: () => rootEl.dataset?.theme || 'dark',
    getThemePref: () => storage.getPrefs().theme || 'tavern',
    setThemePreference,
    cycleThemePreference,
    getLobbyDragState: () => lobbyController.getDragState(),
    checkExtensionUpdate,
    performHotUpdate,
    getUpdateState: () => ({ ...updateState }),
    isOpen: () => isOpen,
    isLandscapeMode: () => Boolean(shellEl?.classList?.contains?.('spa-shell-landscape')),
    syncBackdropViewport,
    clearBackdropViewportPatch,
  };

  return cleanup;
}
