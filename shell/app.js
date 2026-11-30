/**
 * Pocket Arcade runtime shell for SillyTavern (and standalone preview).
 * Manages floating launcher, ST settings panel hook, lobby, module lifecycle,
 * pause/resume scheduler integration (with external pause locks), save import/export,
 * and exception-safe cleanup & error boundaries.
 */

export const APP_VERSION = '0.1.4';

const REPO_SLUG = 'catmi1/st-pocket-arcade';
const GITHUB_API_MANIFEST_URL = `https://api.github.com/repos/${REPO_SLUG}/contents/manifest.json?ref=main`;
const UPDATE_MANIFEST_URLS = [
  `https://raw.githubusercontent.com/${REPO_SLUG}/main/manifest.json`,
  `https://testingcf.jsdelivr.net/gh/${REPO_SLUG}@main/manifest.json`,
];
const ROOT_ID = 'spa-root';
const SETTINGS_BLOCK_ID = 'spa-st-settings-block';
const DRAG_THRESHOLD_PX = 8;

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

const LOCK_LABELS = {
  page_hidden: '页面在后台',
  window_blur: '窗口失焦',
  page_hide: '页面在后台',
  storage_conflict: '检测到跨标签页存档冲突',
};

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
    getGameEntry,
    folderName = 'st-pocket-arcade',
    localVersion = APP_VERSION,
    hotReload,
    fetchImpl,
    autoCheckUpdate,
    storageBackend,
  } = host;

  let disposed = false;
  let isOpen = false;
  let activeGameId = null;
  let activeInstance = null;
  let isPaused = false;
  let pauseReason = '';
  let manualPauseReason = '';
  let pauseOrigin = null; // 'lock' | 'manual' | null
  let conflictPayload = null;
  let settingsMountTimer = null;
  let bootCheckTimer = null;
  let toastTimer = null;
  let settingsRetries = 0;

  let isUpdating = false;
  let isCheckingUpdate = false;
  let lastUpdateCheckAt = 0;
  let updateState = {
    hasUpdate: false,
    latestRemoteVersion: null,
    statusText: '',
  };
  const lifecycleAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;

  /** External locks that survive game switches until explicitly cleared */
  const externalPauseLocks = new Set();

  const scheduler = createScheduler();
  const storage = createStorageManager({
    backend: storageBackend,
    debounceMs: 800,
    validateGameData(gameId, data) {
      const entry = getGameEntry(gameId);
      if (entry?.module && typeof entry.module.validateState === 'function') {
        return Boolean(entry.module.validateState(data));
      }
      return true;
    },
    onConflict(payload) {
      conflictPayload = payload;
      addExternalLock('storage_conflict');
      renderConflictBanner();
    },
    onError() {
      showToast('本地存储空间不足，暂未能写入存档', 'warning');
    },
  });
  const prefs0 = storage.getPrefs();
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

  function showToast(msg, kind = 'info') {
    if (globalThis.window?.toastr?.[kind]) {
      globalThis.window.toastr[kind](msg, '口袋游乐厅');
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
    <button type="button" class="spa-fab" aria-label="打开口袋游乐厅" title="口袋游乐厅">🎮</button>
    <div class="spa-backdrop" hidden>
      <div class="spa-shell" role="dialog" aria-modal="true" aria-label="口袋游乐厅">
        <header class="spa-header">
          <div class="spa-header-left">
            <button type="button" class="spa-icon-btn" data-shell-act="back" hidden aria-label="返回大厅">←</button>
            <span class="spa-title">口袋游乐厅</span>
            <span class="spa-ver">v${localVersion}</span>
          </div>
          <div class="spa-header-right">
            <button type="button" class="spa-icon-btn" data-shell-act="mute" aria-label="音效开关"></button>
            <button type="button" class="spa-icon-btn spa-settings-btn" data-shell-act="data" aria-label="存档与设置">⚙<span class="spa-update-dot" hidden aria-hidden="true"></span></button>
            <button type="button" class="spa-icon-btn" data-shell-act="close" aria-label="收起返回聊天">✕</button>
          </div>
        </header>
        <div class="spa-banner spa-conflict-banner" hidden></div>
        <div class="spa-banner spa-pause-banner" hidden></div>
        <main class="spa-body"></main>
        <div class="spa-drawer" hidden></div>
        <div class="spa-toast" aria-live="polite"></div>
      </div>
    </div>
    <input type="file" class="spa-file-input" accept="application/json,.json" hidden />
  `;
  document.body.appendChild(rootEl);

  const fabEl = rootEl.querySelector('.spa-fab');
  const backdropEl = rootEl.querySelector('.spa-backdrop');
  const shellEl = rootEl.querySelector('.spa-shell');
  const backBtn = rootEl.querySelector('[data-shell-act="back"]');
  const muteBtn = rootEl.querySelector('[data-shell-act="mute"]');
  const updateDotEl = rootEl.querySelector('.spa-update-dot');
  const titleEl = rootEl.querySelector('.spa-title');
  const conflictEl = rootEl.querySelector('.spa-conflict-banner');
  const pauseBannerEl = rootEl.querySelector('.spa-pause-banner');
  const bodyEl = rootEl.querySelector('.spa-body');
  const drawerEl = rootEl.querySelector('.spa-drawer');
  const toastEl = rootEl.querySelector('.spa-toast');
  const fileInputEl = rootEl.querySelector('.spa-file-input');

  function updateMuteIcon() {
    const muted = sound.getMuted();
    muteBtn.textContent = muted ? '🔇' : '🔊';
    muteBtn.title = muted ? '已静音（点击开启）' : '音效已开（点击静音）';
  }

  function applyFabVisibility() {
    const prefs = storage.getPrefs();
    fabEl.hidden = !prefs.fabVisible || isOpen;
  }

  function applyLandscapeMode() {
    const want =
      Boolean(isOpen) &&
      activeGameId === 'mahjong' &&
      Boolean(storage.getPrefs().mahjongLandscape);
    if (want) {
      backdropEl?.classList?.add?.('spa-landscape-mode');
      shellEl?.classList?.add?.('spa-shell-landscape');
    } else {
      backdropEl?.classList?.remove?.('spa-landscape-mode');
      shellEl?.classList?.remove?.('spa-shell-landscape');
    }
    return want;
  }

  function clampFabPosition(x, y) {
    const size = 48;
    const pad = 10;
    const vw = window.innerWidth || 360;
    const vh = window.innerHeight || 640;
    const cx = Math.min(Math.max(pad, x), Math.max(pad, vw - size - pad));
    // Avoid bottom chat input bar on mobile by keeping default bottom margin >= 88px
    const cy = Math.min(Math.max(pad, y), Math.max(pad, vh - size - 88));
    return { x: Math.round(cx), y: Math.round(cy) };
  }

  function applyFabPosition() {
    const prefs = storage.getPrefs();
    const vw = window.innerWidth || 360;
    const vh = window.innerHeight || 640;
    const fallback = { x: vw - 58, y: Math.round(vh * 0.34) };
    const pos = clampFabPosition(prefs.fabPos?.x ?? fallback.x, prefs.fabPos?.y ?? fallback.y);
    fabEl.style.left = `${pos.x}px`;
    fabEl.style.top = `${pos.y}px`;
  }

  function syncUiFromPrefs() {
    const prefs = storage.getPrefs();
    sound.setMuted(prefs.muted);
    updateMuteIcon();
    applyFabPosition();
    applyFabVisibility();
    applyLandscapeMode();
    syncStSettingsPanel();
    if (!drawerEl.hidden) {
      renderDataDrawer();
    }
  }

  // --- Draggable floating button with 8px drag threshold & edge snap ---
  let dragState = null;

  onDom(fabEl, 'pointerdown', (ev) => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    const rect = fabEl.getBoundingClientRect();
    dragState = {
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      origLeft: rect.left,
      origTop: rect.top,
      moved: false,
    };
    fabEl.setPointerCapture?.(ev.pointerId);
  });

  onDom(fabEl, 'pointermove', (ev) => {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const dx = ev.clientX - dragState.startX;
    const dy = ev.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      dragState.moved = true;
      fabEl.classList.add('spa-fab-dragging');
    }
    if (dragState.moved) {
      const pos = clampFabPosition(dragState.origLeft + dx, dragState.origTop + dy);
      fabEl.style.left = `${pos.x}px`;
      fabEl.style.top = `${pos.y}px`;
    }
  });

  function finishDrag(ev) {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const wasMoved = dragState.moved;
    const rect = fabEl.getBoundingClientRect();
    dragState = null;
    fabEl.classList.remove('spa-fab-dragging');
    fabEl.releasePointerCapture?.(ev.pointerId);

    if (wasMoved) {
      const vw = window.innerWidth || 360;
      const snapX = rect.left + rect.width / 2 < vw / 2 ? 10 : vw - 58;
      const pos = clampFabPosition(snapX, rect.top);
      fabEl.style.left = `${pos.x}px`;
      fabEl.style.top = `${pos.y}px`;
      storage.updatePrefs({ fabPos: pos });
    } else {
      openArcade();
    }
  }

  onDom(fabEl, 'pointerup', finishDrag);
  onDom(fabEl, 'pointercancel', finishDrag);

  onDom(window, 'resize', () => {
    if (!disposed) applyFabPosition();
  });

  // --- Pause & resume orchestration with external lock support ---
  function getActiveLockReason() {
    for (const key of externalPauseLocks) {
      if (LOCK_LABELS[key]) return LOCK_LABELS[key];
    }
    return '';
  }

  function pauseRuntime(reason, origin = 'manual') {
    if (origin === 'manual') {
      pauseOrigin = 'manual';
      manualPauseReason = reason || '已自动暂停';
      pauseReason = manualPauseReason;
    } else {
      if (!isPaused) {
        pauseOrigin = 'lock';
      }
      if (pauseOrigin !== 'manual') {
        pauseReason = reason || getActiveLockReason() || '已自动暂停';
      }
    }
    isPaused = true;
    scheduler.pause();
    sound.suspend();
    if (activeInstance && typeof activeInstance.pause === 'function') {
      try {
        activeInstance.pause();
      } catch (err) {
        console.warn('[PocketArcade] pause hook error:', err);
      }
    }
    storage.flush();
    renderPauseBanner();
  }

  function addExternalLock(lockKey) {
    externalPauseLocks.add(lockKey);
    pauseRuntime(LOCK_LABELS[lockKey] || '已自动暂停', 'lock');
  }

  function removeExternalLock(lockKey) {
    externalPauseLocks.delete(lockKey);
    if (externalPauseLocks.size === 0) {
      if (isPaused && isOpen && pauseOrigin === 'lock') {
        resumeRuntime();
        return;
      }
      if (isPaused && pauseOrigin === 'manual') {
        pauseReason = manualPauseReason || '已自动暂停';
        renderPauseBanner();
      } else if (isPaused) {
        pauseReason = '已暂停（点击继续）';
        renderPauseBanner();
      }
      return;
    }
    if (isPaused) {
      if (pauseOrigin !== 'manual') {
        pauseReason = getActiveLockReason() || pauseReason;
      }
      renderPauseBanner();
    }
  }

  function resumeRuntime({ force = false } = {}) {
    if (!isPaused) return;
    if (!force && externalPauseLocks.size > 0) {
      if (pauseOrigin !== 'manual') {
        pauseReason = getActiveLockReason() || pauseReason;
      }
      renderPauseBanner();
      return;
    }
    isPaused = false;
    pauseReason = '';
    manualPauseReason = '';
    pauseOrigin = null;
    scheduler.resume();
    if (activeInstance && typeof activeInstance.resume === 'function') {
      try {
        activeInstance.resume();
      } catch (err) {
        console.warn('[PocketArcade] resume hook error:', err);
      }
    }
    renderPauseBanner();
  }

  function renderPauseBanner() {
    if (!isPaused || !activeGameId) {
      pauseBannerEl.hidden = true;
      pauseBannerEl.innerHTML = '';
      return;
    }
    const lockedReason = getActiveLockReason();
    const label = lockedReason || (pauseOrigin === 'manual' ? manualPauseReason : '') || pauseReason || '已自动暂停';
    const hasConflictLock = externalPauseLocks.has('storage_conflict');
    pauseBannerEl.hidden = false;
    pauseBannerEl.innerHTML = hasConflictLock
      ? `<span>⏸ ${label}，请先在上方处理</span>`
      : lockedReason
        ? `<span>⏸ ${label}（进度已存盘）</span>`
        : `
      <span>⏸ ${label}（进度已存盘）</span>
      <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-shell-act="resume">继续</button>
    `;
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

  function unmountActiveGame({ skipPersist = false } = {}) {
    if (activeInstance) {
      try {
        activeInstance.unmount?.({ skipPersist });
      } catch (err) {
        console.warn('[PocketArcade] unmount error:', err);
      }
      activeInstance = null;
    }
    activeGameId = null;
    applyLandscapeMode();
    scheduler.cancelAll();
    // Respect external pause locks so switching games cannot bypass active locks
    manualPauseReason = '';
    if (externalPauseLocks.size === 0) {
      scheduler.resume();
      isPaused = false;
      pauseReason = '';
      pauseOrigin = null;
    } else {
      scheduler.pause();
      isPaused = true;
      pauseReason = getActiveLockReason();
      pauseOrigin = 'lock';
    }
    renderPauseBanner();
  }

  function renderLobby() {
    unmountActiveGame();
    titleEl.textContent = '口袋游乐厅';
    backBtn.hidden = true;
    drawerEl.hidden = true;

    const cards = GAME_CATALOG.map((item) => {
      const hasSave = storage.hasGameSave(item.id);
      const isReady = item.status === 'ready' && item.module;
      return `
        <button type="button" class="spa-game-card ${isReady ? 'spa-game-ready' : 'spa-game-planned'}" data-launch-game="${escapeHtml(item.id)}" ${isReady ? '' : 'disabled'}>
          <div class="spa-game-icon">${escapeHtml(item.icon)}</div>
          <div class="spa-game-meta">
            <div class="spa-game-name">
              <span>${escapeHtml(item.name)}</span>
              <span class="spa-pill ${isReady ? 'spa-pill-ready' : ''}">${isReady ? (hasSave ? '继续游玩' : '可玩') : escapeHtml(item.phase)}</span>
            </div>
            <div class="spa-game-sub">${escapeHtml(item.subtitle)}</div>
          </div>
        </button>
      `;
    }).join('');

    bodyEl.innerHTML = `
      <div class="spa-lobby">
        <div class="spa-lobby-tip">纯单机本地运行 · 切回聊天自动暂停并存盘</div>
        <div class="spa-game-list">${cards}</div>
      </div>
    `;
  }

  function launchGame(gameId) {
    const entry = getGameEntry(gameId);
    if (!entry || !entry.module) {
      showToast('该游戏将在后续阶段接入', 'info');
      return;
    }
    unmountActiveGame();
    activeGameId = gameId;
    titleEl.textContent = `${entry.icon} ${entry.name}`;
    backBtn.hidden = false;
    drawerEl.hidden = true;
    storage.updatePrefs({ lastGameId: gameId });
    applyLandscapeMode();

    try {
      activeInstance = entry.module.mount({
        container: bodyEl,
        storage,
        scheduler,
        sound,
        toast: showToast,
        getPrefs: () => storage.getPrefs(),
        setLandscape: (enabled) => {
          storage.updatePrefs({ mahjongLandscape: Boolean(enabled) });
          return applyLandscapeMode();
        },
        onFatalError: (err) => {
          unmountActiveGame();
          renderErrorFallback(gameId, err);
        },
      });
      if (externalPauseLocks.size > 0) {
        pauseRuntime(getActiveLockReason(), 'lock');
      }
    } catch (err) {
      console.error('[PocketArcade] mount game failed:', err);
      unmountActiveGame();
      renderErrorFallback(gameId, err);
    }
  }

  function renderDataDrawer() {
    const prefs = storage.getPrefs();
    drawerEl.hidden = false;
    const updateBtnLabel = isUpdating
      ? '更新中...'
      : updateState.latestRemoteVersion
        ? `立即更新 v${updateState.latestRemoteVersion}`
        : '立即更新';
    drawerEl.innerHTML = `
      <div class="spa-drawer-card">
        <div class="spa-drawer-head">
          <strong>设置与本地存档</strong>
          <button type="button" class="spa-icon-btn" data-shell-act="close-drawer" aria-label="关闭设置">✕</button>
        </div>
        <label class="spa-toggle-row">
          <span>显示悬浮入口球</span>
          <input type="checkbox" data-pref="fabVisible" ${prefs.fabVisible ? 'checked' : ''} />
        </label>
        <label class="spa-toggle-row">
          <span>左手习惯布局</span>
          <input type="checkbox" data-pref="leftHanded" ${prefs.leftHanded ? 'checked' : ''} />
        </label>
        <label class="spa-toggle-row">
          <span>麻将横屏大牌桌</span>
          <input type="checkbox" data-pref="mahjongLandscape" ${prefs.mahjongLandscape ? 'checked' : ''} />
        </label>
        <div class="spa-update-box" data-role="update-box">
          <div class="spa-update-head">
            <span>扩展版本 <strong>v${escapeHtml(localVersion)}</strong></span>
            <div class="spa-update-btns">
              <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-shell-act="do-update" ${updateState.hasUpdate ? '' : 'hidden'} ${isUpdating ? 'disabled' : ''}>${escapeHtml(updateBtnLabel)}</button>
              <button type="button" class="spa-btn spa-btn-sm" data-shell-act="check-update" ${isUpdating || isCheckingUpdate ? 'disabled' : ''}>${isCheckingUpdate ? '检查中...' : '检查更新'}</button>
            </div>
          </div>
          <div class="spa-muted spa-update-status" data-role="drawer-update-status">${escapeHtml(updateState.statusText || '支持一键拉取最新代码并热更新（免刷新）')}</div>
        </div>
        <div class="spa-drawer-actions">
          <button type="button" class="spa-btn spa-btn-primary" data-shell-act="export-save">导出存档 JSON</button>
          <button type="button" class="spa-btn" data-shell-act="import-save">导入存档 JSON</button>
          <button type="button" class="spa-btn" data-shell-act="reset-fab">重置悬浮球位置</button>
        </div>
        <p class="spa-muted spa-drawer-note">存档保存在当前浏览器的本地存储中，换角色卡不会丢失；导入失败不会破坏现有存档。</p>
      </div>
    `;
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
    backdropEl.hidden = false;
    applyFabVisibility();
    applyLandscapeMode();
    updateMuteIcon();

    if (!activeGameId) {
      renderLobby();
    } else if (isPaused) {
      renderPauseBanner();
    }
  }

  function closeArcade() {
    if (!isOpen) return;
    if (activeGameId) {
      pauseRuntime('已收起到后台');
    } else {
      storage.flush();
    }
    drawerEl.hidden = true;
    isOpen = false;
    backdropEl.hidden = true;
    applyFabVisibility();
    applyLandscapeMode();
  }

  function exportSaveText() {
    if (activeInstance && typeof activeInstance.flush === 'function') {
      try {
        activeInstance.flush();
      } catch (err) {
        console.warn('[PocketArcade] flush before export error:', err);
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
      a.download = `pocket-arcade-save-${stamp}.json`;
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
    // Unmount active game FIRST so its unmount persist writes to the old root,
    // never clobbering the newly imported root.
    if (prevGameId) {
      unmountActiveGame();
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
    if (conflictPayload) {
      conflictPayload = null;
      externalPauseLocks.delete('storage_conflict');
      renderConflictBanner();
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
    // Unmount FIRST with skipPersist so old game's unmount() never overwrites the
    // remote save already written in localStorage by the other tab.
    if (prevGameId) {
      unmountActiveGame({ skipPersist: true });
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
    conflictPayload = null;
    renderConflictBanner();
    removeExternalLock('storage_conflict');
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
    removeExternalLock('storage_conflict');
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
    if (globalThis.window && globalThis.window.__stPocketArcadeHotRestore !== undefined) {
      try {
        delete globalThis.window.__stPocketArcadeHotRestore;
      } catch (_) {
        globalThis.window.__stPocketArcadeHotRestore = undefined;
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
        GITHUB_API_MANIFEST_URL,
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
    for (const url of UPDATE_MANIFEST_URLS) {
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
        // Capture live UI & pause/lock snapshot right before hotReload()
        const restoreSnapshot = {
          wasOpen: isOpen,
          activeGameId,
          isPaused,
          pauseReason,
          pauseOrigin,
          externalPauseLocks: [...externalPauseLocks],
        };
        if (globalThis.window) {
          globalThis.window.__stPocketArcadeHotRestore = restoreSnapshot;
        }
        const res = await hotReload();
        if (res !== true) {
          throw new Error('热重载未执行（可能正在重载中）');
        }
        reloadedOk = true;
        showToast(
          targetVer
            ? `已热更新到 v${targetVer}（如界面异常请刷新）`
            : '热更新完成（如界面异常请刷新）',
          'success',
        );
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

  async function checkExtensionUpdate({ silent = false } = {}) {
    if (isUpdating || isCheckingUpdate || disposed) return null;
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
      if (!silent) {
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
      sound.play('tap');
      if (drawerEl.hidden) {
        renderDataDrawer();
        if (
          autoCheckUpdate !== false &&
          (getStContext() || autoCheckUpdate === true) &&
          Date.now() - lastUpdateCheckAt > 60000
        ) {
          checkExtensionUpdate({ silent: true });
        }
      } else {
        drawerEl.hidden = true;
      }
    } else if (act === 'close-drawer') {
      drawerEl.hidden = true;
    } else if (act === 'check-update') {
      sound.play('tap');
      checkExtensionUpdate({ silent: false });
    } else if (act === 'do-update') {
      sound.play('tap');
      performHotUpdate();
    } else if (act === 'resume') {
      sound.play('tap');
      resumeRuntime();
    } else if (act === 'export-save') {
      exportSaveFile();
    } else if (act === 'import-save') {
      fileInputEl.click();
    } else if (act === 'reset-fab') {
      storage.updatePrefs({ fabPos: null });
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
    if (key === 'mahjongLandscape') {
      applyLandscapeMode();
    }
    if (activeInstance && typeof activeInstance.onPrefsChange === 'function') {
      try {
        activeInstance.onPrefsChange(storage.getPrefs());
      } catch (err) {
        console.warn('[PocketArcade] onPrefsChange hook error:', err);
      }
    }
  });

  onDom(document, 'keydown', (ev) => {
    if (ev.key !== 'Escape' || !isOpen) return;
    if (!drawerEl.hidden) {
      drawerEl.hidden = true;
    } else {
      closeArcade();
    }
  });

  // --- Browser lifecycle & cross-tab sync ---
  onDom(document, 'visibilitychange', () => {
    if (document.hidden) {
      addExternalLock('page_hidden');
    } else {
      if (typeof document.hasFocus === 'function' && document.hasFocus()) {
        externalPauseLocks.delete('window_blur');
      }
      externalPauseLocks.delete('page_hide');
      removeExternalLock('page_hidden');
    }
  });

  onDom(window, 'pagehide', () => {
    if (activeGameId) addExternalLock('page_hide');
    else storage.flush();
  });

  onDom(window, 'pageshow', () => {
    removeExternalLock('page_hide');
  });

  onDom(window, 'blur', () => {
    if (isOpen && activeGameId) {
      addExternalLock('window_blur');
    }
  });

  onDom(window, 'focus', () => {
    removeExternalLock('window_blur');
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
    if (bootCheckTimer || disposed || autoCheckUpdate === false) return;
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
        if (activeGameId) pauseRuntime('已切换聊天');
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
          <b>✦ 口袋游乐厅 v${escapeHtml(localVersion)}</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content" style="padding:8px 4px;display:flex;flex-direction:column;gap:8px;">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input id="spa-st-fab-toggle" type="checkbox" ${storage.getPrefs().fabVisible ? 'checked' : ''} />
            <span>显示悬浮入口球</span>
          </label>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <button id="spa-st-open-btn" type="button" class="menu_button" style="width:auto;margin:0;">打开口袋游乐厅</button>
            <button id="spa-st-do-update" type="button" class="menu_button" style="display:none;width:auto;margin:0;">立即更新</button>
            <button id="spa-st-check-update" type="button" class="menu_button" style="width:auto;margin:0;">检查更新</button>
          </div>
          <div id="spa-st-update-status" style="font-size:12px;opacity:0.8;"></div>
        </div>
      `;
      panelHost.appendChild(block);

      const fabToggle = block.querySelector('#spa-st-fab-toggle');
      const openBtn = block.querySelector('#spa-st-open-btn');
      const checkBtn = block.querySelector('#spa-st-check-update');
      const doBtn = block.querySelector('#spa-st-do-update');
      if (fabToggle) {
        onDom(fabToggle, 'change', () => {
          storage.updatePrefs({ fabVisible: Boolean(fabToggle.checked) });
          applyFabVisibility();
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
  applyFabPosition();
  applyFabVisibility();
  mountStIntegration();
  if (autoCheckUpdate === true) {
    scheduleBootUpdateCheck();
  }

  // Restore open modal, active game, pause state & known external locks seamlessly after in-place hotReload()
  if (globalThis.window && globalThis.window.__stPocketArcadeHotRestore) {
    const restore = globalThis.window.__stPocketArcadeHotRestore;
    clearHotRestoreFlag();
    if (Array.isArray(restore?.externalPauseLocks)) {
      for (const lockKey of restore.externalPauseLocks) {
        if (
          typeof lockKey === 'string' &&
          lockKey !== 'storage_conflict' &&
          Object.prototype.hasOwnProperty.call(LOCK_LABELS, lockKey)
        ) {
          externalPauseLocks.add(lockKey);
        }
      }
    }
    if (restore?.wasOpen) {
      openArcade();
      if (restore.activeGameId && getGameEntry(restore.activeGameId)?.status === 'ready') {
        launchGame(restore.activeGameId);
      }
    }
    const hasManualPause = Boolean(restore?.isPaused) && restore?.pauseOrigin === 'manual';
    if (hasManualPause || externalPauseLocks.size > 0) {
      const origin = hasManualPause ? 'manual' : 'lock';
      const rawReason = restore?.pauseReason;
      const reason =
        hasManualPause && rawReason && rawReason !== '酒馆正在生成回复'
          ? rawReason
          : getActiveLockReason() || '已自动暂停';
      pauseRuntime(reason, origin);
    }
  }

  // Exception-safe complete cleanup for hot-reload
  function cleanup() {
    disposed = true;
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
    isPaused: () => isPaused,
    isSchedulerPaused: () => scheduler.isPaused(),
    getPauseBannerHidden: () => pauseBannerEl.hidden,
    getConflictBannerHidden: () => conflictEl.hidden,
    getConflictBannerHtml: () => conflictEl.innerHTML,
    getActiveGameId: () => activeGameId,
    getExternalLocks: () => [...externalPauseLocks],
    checkExtensionUpdate,
    performHotUpdate,
    getUpdateState: () => ({ ...updateState }),
    isOpen: () => isOpen,
    isLandscapeMode: () => Boolean(shellEl?.classList?.contains?.('spa-shell-landscape')),
  };

  return cleanup;
}
