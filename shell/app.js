/**
 * CatCart runtime shell for SillyTavern (and standalone preview).
 * Manages floating launcher, ST settings panel hook, lobby, module lifecycle,
 * silent scheduler suspension & conflict guards, save import/export,
 * and exception-safe cleanup & error boundaries.
 */

export const APP_VERSION = '0.13.18.79';
export const APP_CHANNEL = 'beta';

// Keep split runtime modules on the same hot-reload cache-busting cycle as app.js.
const shellQuery = new URL(import.meta.url).search;
const { iconSvg, renderGameBadgeSvg } = await import(new URL(`./icons.js${shellQuery}`, import.meta.url).href);
const { createLobbyController } = await import(new URL(`./lobby.js${shellQuery}`, import.meta.url).href);
const {
  MAX_HIGHLIGHTS,
  recordPlaytime,
  recordGameResult,
  saveMahjongHighlight,
  removeMahjongHighlight,
} = await import(new URL(`./records.js${shellQuery}`, import.meta.url).href);
const { renderLobbyRecordsFooter } = await import(new URL(`./records-ui.js${shellQuery}`, import.meta.url).href);
const { createRecordsController } = await import(new URL(`./records-controller.js${shellQuery}`, import.meta.url).href);
const { createFab } = await import(new URL(`./fab.js${shellQuery}`, import.meta.url).href);
const { createDrawer } = await import(new URL(`./drawer.js${shellQuery}`, import.meta.url).href);
const { createUpdater, compareSemver } = await import(new URL(`./updater.js${shellQuery}`, import.meta.url).href);

export { compareSemver };

const ROOT_ID = 'spa-root';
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
  'go',
  'gomoku',
  'monopoly',
  'dice-probe',
]);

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

  const versionDisplayText = updateChannel === 'beta' ? `v${localVersion} · 测试版` : `v${localVersion}`;

  let disposed = false;
  let isOpen = false;
  let bodyOverflowLocked = false;
  let savedBodyOverflow = '';
  let activeGameId = null;
  let activeInstance = null;
  let conflictPayload = null;
  let settingsMountTimer = null;
  let toastTimer = null;
  let settingsRetries = 0;
  let backdropViewportPatched = false;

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

  function showToast(msg, kind = 'info') {
    if (disposed || !toastEl) return;
    toastEl.textContent = msg;
    toastEl.dataset.kind = kind;
    toastEl.classList.add('spa-toast-show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = null;
      if (!disposed && toastEl) toastEl.classList.remove('spa-toast-show');
    }, 2000);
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
            <button type="button" class="spa-reply-mini" data-shell-act="reply-go" hidden aria-label="查看酒馆新回复"><span class="spa-reply-mini-dot" aria-hidden="true"></span>新回复</button>
          </div>
          <div class="spa-header-right">
            <button type="button" class="spa-icon-btn spa-header-theme-btn" data-shell-act="cycle-theme" aria-label="切换外观模式" title="切换外观模式"></button>
            <button type="button" class="spa-icon-btn" data-shell-act="mute" aria-label="音效开关"></button>
            <button type="button" class="spa-icon-btn spa-settings-btn" data-shell-act="data" aria-label="存档与设置">${iconSvg('settings', { size: 15, strokeWidth: 2.2, className: 'spa-gear-icon' })}<span class="spa-update-dot" hidden aria-hidden="true"></span></button>
            <button type="button" class="spa-icon-btn" data-shell-act="close" aria-label="收起返回聊天">${iconSvg('close', { size: 15, strokeWidth: 2.2 })}</button>
          </div>
          <div class="spa-reply-bar" hidden role="status" aria-live="polite">
            <div class="spa-reply-left">
              <span class="spa-reply-pulse" aria-hidden="true"></span>
              <span class="spa-reply-txt">酒馆已回复</span>
            </div>
            <div class="spa-reply-acts">
              <button type="button" class="spa-reply-go" data-shell-act="reply-go">看回复</button>
              <button type="button" class="spa-reply-later" data-shell-act="reply-later">稍后</button>
            </div>
          </div>
        </header>
        <div class="spa-banner spa-conflict-banner" hidden></div>
        <main class="spa-body"></main>
        <div class="spa-drawer" hidden></div>
        <div class="spa-records-host" hidden></div>
        <div class="spa-update-modal-host" hidden></div>
        <div class="spa-toast" role="status" aria-live="polite" aria-atomic="true"></div>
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
  const verEl = rootEl.querySelector('.spa-ver');
  const replyBarEl = rootEl.querySelector('.spa-reply-bar');
  const replyMiniEl = rootEl.querySelector('.spa-reply-mini');
  const conflictEl = rootEl.querySelector('.spa-conflict-banner');
  const bodyEl = rootEl.querySelector('.spa-body');
  const drawerEl = rootEl.querySelector('.spa-drawer');
  const recordsHostEl = rootEl.querySelector('.spa-records-host');
  const updateModalEl = rootEl.querySelector('.spa-update-modal-host');
  if (updateModalEl) updateModalEl.hidden = true;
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

  const fab = createFab({ fabEl, storage, isOpen: () => isOpen, openArcade, onDom });
  const { applyFabVisibility, applyFabPosition, resetFabIdleTimer } = fab;

  function renderUpdateModal() {
    if (!updateModalEl || updateModalEl.hidden) return;
    const st = updater.getState();
    const hasVer = Boolean(st.latestRemoteVersion);
    const verLabel = hasVer ? `v${st.latestRemoteVersion}` : '';
    const sections = Array.isArray(st.releaseSections) && st.releaseSections.length > 0
      ? st.releaseSections
      : (Array.isArray(st.releaseNotes) && st.releaseNotes.length > 0
        ? [{ version: st.latestRemoteVersion || '', notes: st.releaseNotes }]
        : []);
    const channelTag = updateChannel === 'beta' ? '<span class="spa-upd-pill">测试版</span>' : '';
    const bodyHtml = sections.length > 1
      ? `<div class="spa-upd-groups">${sections.map((sec) => `
          <div class="spa-upd-group">
            <div class="spa-upd-group-ver">v${escapeHtml(sec.version)}</div>
            <ul class="spa-upd-list">
              ${sec.notes.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}
            </ul>
          </div>
        `).join('')}</div>`
      : `<ul class="spa-upd-list">
          ${(sections[0]?.notes || ['本次更新日志暂未拉取到，可直接点下方按钮更新到最新版本。']).map((line) => `<li>${escapeHtml(line)}</li>`).join('')}
        </ul>`;
    const titleText = hasVer ? `发现新版本 ${verLabel}` : '发现新版本';
    const verRowText = hasVer
      ? `当前版本 v${localVersion} → 最新 ${verLabel}`
      : `当前版本 v${localVersion} → 已有最新更新`;
    const actionText = st.isUpdating ? '更新中...' : (hasVer ? `立即更新 ${verLabel}` : '立即更新');
    updateModalEl.innerHTML = `
      <div class="spa-upd-card" role="dialog" aria-modal="true" aria-label="发现新版本">
        <div class="spa-upd-head">
          <div class="spa-upd-title">
            ${iconSvg('sparkle', { size: 15 })}
            <strong>${escapeHtml(titleText)}</strong>
            ${channelTag}
          </div>
          <button type="button" class="spa-icon-btn" data-shell-act="close-update-modal" aria-label="关闭更新说明">${iconSvg('close', { size: 15 })}</button>
        </div>
        <div class="spa-upd-ver-row spa-muted">${escapeHtml(verRowText)}</div>
        <div class="spa-upd-body">
          ${bodyHtml}
        </div>
        ${(st.isUpdating || (st.statusText && /失败|冲突|无法|未落盘|取消|刷新|只读/.test(st.statusText))) ? `<div class="spa-muted spa-upd-status">${escapeHtml(st.statusText || '正在热更新...')}</div>` : ''}
        <div class="spa-upd-foot">
          <button type="button" class="spa-btn" data-shell-act="close-update-modal" ${st.isUpdating ? 'disabled' : ''}>稍后再说</button>
          <button type="button" class="spa-btn spa-btn-primary" data-shell-act="do-update" ${st.isUpdating ? 'disabled' : ''}>${escapeHtml(actionText)}</button>
        </div>
      </div>
    `;
  }

  function openUpdateModal() {
    if (!updateModalEl || disposed || !isOpen) return;
    if (!updater.getState().hasUpdate) return;
    updateModalEl.hidden = false;
    addSuspendLock('update_modal');
    syncPlaytimeTicker();
    shellEl?.classList?.add?.('spa-shell-update-open');
    renderUpdateModal();
  }

  function closeUpdateModal() {
    if (!updateModalEl || updateModalEl.hidden) return;
    updateModalEl.hidden = true;
    updateModalEl.innerHTML = '';
    removeSuspendLock('update_modal');
    syncPlaytimeTicker();
    shellEl?.classList?.remove?.('spa-shell-update-open');
  }

  const updater = createUpdater({
    folderName, localVersion, updateChannel, hotReload, fetchImpl, autoCheckUpdate,
    storage, getStContext, getActiveInstance: () => activeInstance, isOpen: () => isOpen,
    showToast, syncUpdateUi,
    notifyUpdate: (versionLabel) => showToast(`发现新版本${versionLabel}，点右上角设置即可热更新`, 'info'),
    onShowUpdateModal: () => openUpdateModal(),
    snapshot,
  });
  const { scheduleBootUpdateCheck, checkExtensionUpdate, performHotUpdate, clearHotRestoreFlag } = updater;

  const records = createRecordsController({
    storage, sound, recordsHostEl, avatarFileInputEl, drawerEl, shellEl, GAME_CATALOG,
    iconSvg, renderGameBadgeSvg, escapeHtml, showToast, onDom, isDisposed: () => disposed,
    hasActiveGame: () => Boolean(activeGameId), syncPlaytimeTicker, setDrawerOpen,
    refreshLobby: () => lobbyController.render(),
  });
  const {
    getMergedRecords, saveRecords, syncLocalRecordsFromSaves, invalidateSyncEpoch, isLeaderboardEnabled,
    openRecordsModal, closeRecordsModal, submitLeaderboardSync, maybeAutoSyncLeaderboard,
    refreshLeaderboardBoards, renderRecordsModal,
  } = records;

  const REPLY_GUARD_MS = 350;
  const REPLY_VIBRATE_PATTERN = [55, 65, 85];
  const REPLY_SCROLL_SETTLE_DELAYS = [60, 280];
  let replyState = 'none';
  let replyGuardUntil = 0;
  let replyAlertTimer = null;
  let lastReplyId = null;
  let replyScrollTimers = [];
  let pendingReplyScroll = null;
  let suppressCharRenderUntil = 0;

  function normalizeMessageId(id) {
    if (Number.isInteger(id) && id >= 0) return String(id);
    if (typeof id === 'string' && /^\d+$/.test(id.trim())) return id.trim();
    return null;
  }

  function cancelReplyScrollTimers() {
    for (const tid of replyScrollTimers) {
      clearTimeout(tid);
    }
    replyScrollTimers = [];
  }

  function findTargetReplyElement(chatEl, messageId) {
    if (!chatEl) return null;
    const normalizedId = normalizeMessageId(messageId);
    if (normalizedId !== null && typeof chatEl.querySelector === 'function') {
      const exact = chatEl.querySelector(`.mes[mesid="${normalizedId}"]`);
      if (exact) return exact;
    }
    if (typeof chatEl.querySelector === 'function') {
      const lastTagged = chatEl.querySelector('.mes.last_mes');
      if (lastTagged) return lastTagged;
    }
    if (typeof chatEl.querySelectorAll === 'function') {
      const aiNodes = chatEl.querySelectorAll('.mes[is_user="false"]');
      if (aiNodes && aiNodes.length > 0) return aiNodes[aiNodes.length - 1];
      const allNodes = chatEl.querySelectorAll('.mes');
      if (allNodes && allNodes.length > 0) return allNodes[allNodes.length - 1];
    }
    return null;
  }

  function findChatScrollContainer(chatEl) {
    if (!chatEl) return null;
    const win = globalThis.window;
    const isScrollable = (el) => {
      if (!el) return false;
      const sh = Number(el.scrollHeight) || 0;
      const ch = Number(el.clientHeight) || 0;
      if (sh <= ch + 1) return false;
      if (typeof win?.getComputedStyle === 'function') {
        try {
          const oy = win.getComputedStyle(el)?.overflowY;
          if (oy === 'hidden' || oy === 'clip') return false;
        } catch (_) {}
      }
      return true;
    };
    if (isScrollable(chatEl)) return chatEl;
    let cur = chatEl.parentElement;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (isScrollable(cur)) return cur;
      cur = cur.parentElement;
    }
    return chatEl;
  }

  function scrollLatestReplyToTop(messageId) {
    if (disposed || !isOpen) return false;
    if (storage.getPrefs().replyScrollTopEnabled === false) return false;
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return false;
    const chatEl = document.getElementById('chat');
    if (!chatEl) return false;
    const mesEl = findTargetReplyElement(chatEl, messageId);
    if (!mesEl) return false;
    const scrollEl = findChatScrollContainer(chatEl);
    if (!scrollEl) return false;

    const applyScrollTop = (targetTop) => {
      if (typeof scrollEl.scrollTo === 'function') {
        try {
          scrollEl.scrollTo({ top: targetTop, behavior: 'instant' });
          return;
        } catch (_) {}
      }
      scrollEl.scrollTop = targetTop;
    };

    try {
      const hasRects =
        typeof scrollEl.getBoundingClientRect === 'function' &&
        typeof mesEl.getBoundingClientRect === 'function';
      if (hasRects) {
        const cRect = scrollEl.getBoundingClientRect();
        const mRect = mesEl.getBoundingClientRect();
        const validRects =
          (Number.isFinite(cRect?.height) && cRect.height > 0) ||
          (Number.isFinite(mRect?.height) && mRect.height > 0);
        if (validRects) {
          let padTop = 0;
          try {
            const cs = globalThis.window?.getComputedStyle?.(scrollEl);
            const parsed = parseFloat(cs?.paddingTop || '0');
            if (Number.isFinite(parsed) && parsed > 0) padTop = Math.min(parsed, 24);
          } catch (_) {}
          const desiredTopEdge = cRect.top + padTop;
          // Short message already completely visible inside #chat viewport: no scroll needed.
          if (mRect.top >= desiredTopEdge - 2 && mRect.bottom <= cRect.bottom + 2) {
            return false;
          }
          if (Math.abs(mRect.top - desiredTopEdge) <= 2) {
            return true;
          }
          const curScrollTop = Number(scrollEl.scrollTop) || 0;
          const targetTop = Math.max(0, Math.round(curScrollTop + (mRect.top - desiredTopEdge)));
          applyScrollTop(targetTop);
          return true;
        }
      }
      if (Number.isFinite(mesEl.offsetTop)) {
        applyScrollTop(Math.max(0, Math.round(mesEl.offsetTop)));
        return true;
      }
      if (typeof mesEl.scrollIntoView === 'function') {
        mesEl.scrollIntoView({ block: 'start', behavior: 'auto' });
        return true;
      }
    } catch (_) {}
    return false;
  }

  function scheduleReplyScrollToTop(messageId) {
    if (disposed || !isOpen) return;
    if (storage.getPrefs().replyScrollTopEnabled === false) return;
    cancelReplyScrollTimers();
    for (const delayMs of REPLY_SCROLL_SETTLE_DELAYS) {
      const tid = setTimeout(() => {
        replyScrollTimers = replyScrollTimers.filter((item) => item !== tid);
        if (disposed || !isOpen) return;
        scrollLatestReplyToTop(messageId);
      }, delayMs);
      replyScrollTimers.push(tid);
    }
  }

  function clearReplyAlertAnim() {
    if (replyAlertTimer !== null) {
      clearTimeout(replyAlertTimer);
      replyAlertTimer = null;
    }
    replyBarEl?.classList?.remove?.('is-alerting');
  }

  function triggerReplyCue() {
    try { sound.play('st_reply'); } catch (_) {}
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(REPLY_VIBRATE_PATTERN);
      }
    } catch (_) {}
    if (replyBarEl?.classList) {
      clearReplyAlertAnim();
      try {
        // Force reflow so consecutive replies replay the shake animation cleanly
        void replyBarEl.offsetWidth;
      } catch (_) {}
      replyBarEl.classList.add('is-alerting');
      replyAlertTimer = setTimeout(() => {
        replyAlertTimer = null;
        replyBarEl?.classList?.remove?.('is-alerting');
      }, 520);
    }
  }

  function syncReplyNoticeDom() {
    if (replyBarEl) replyBarEl.hidden = replyState !== 'bar';
    if (replyMiniEl) replyMiniEl.hidden = replyState !== 'mini';
    if (verEl) verEl.hidden = replyState === 'mini';
  }
  syncReplyNoticeDom();

  function clearReplyNotice() {
    clearReplyAlertAnim();
    lastReplyId = null;
    if (replyState === 'none') return;
    replyState = 'none';
    replyGuardUntil = 0;
    syncReplyNoticeDom();
  }

  function tuckReplyNotice() {
    clearReplyAlertAnim();
    if (disposed || !isOpen) {
      clearReplyNotice();
      return;
    }
    replyState = 'mini';
    replyGuardUntil = 0;
    syncReplyNoticeDom();
  }

  function showReplyNotice(id) {
    if (disposed || !isOpen) return;
    if (storage.getPrefs().replyNoticeEnabled === false) return;
    // 同一条消息短时重复派发时，保持原防误触截止时间，也不重复播放提示。
    const messageId = typeof id === 'string' || Number.isInteger(id) ? id : null;
    if (replyState === 'bar' && messageId === lastReplyId && Date.now() < replyGuardUntil) return;
    lastReplyId = messageId;
    replyState = 'bar';
    replyGuardUntil = Date.now() + REPLY_GUARD_MS;
    syncReplyNoticeDom();
    triggerReplyCue();
  }

  const drawer = createDrawer({
    rootEl, drawerEl, fileInputEl, themeBtn, muteBtn, versionDisplayText, sound, storage,
    catalog: GAME_CATALOG, onDom, iconSvg, escapeHtml, showToast, fab, updater, openArcade, setDrawerOpen,
    isLobbyOpen: () => !activeGameId && isOpen, renderLobby,
    refreshLobby: () => { if (!activeGameId && isOpen) lobbyController.render(); },
    getGamePrefs,
    getActiveInstance: () => activeInstance, getActiveGameId: () => activeGameId,
    unmountActiveGame, launchGame, invalidateSyncEpoch, onLeaderboardChange: records.onLeaderboardChange,
    onReplyNoticeChange(enabled) {
      if (!enabled) clearReplyNotice();
    },
    onReplyScrollTopChange(enabled) {
      if (!enabled) {
        cancelReplyScrollTimers();
        pendingReplyScroll = null;
      }
    },
    onImported() {
      if (conflictPayload) {
        conflictPayload = null;
        suspendLocks.delete('storage_conflict');
        renderConflictBanner();
        resumeRuntimeIfClear();
      }
      syncUiFromPrefs();
    },
  });
  const {
    updateMuteIcon, applyThemeMode, setThemePreference, cycleThemePreference, renderDataDrawer,
    exportSaveText, applyImportSaveText, syncStSettingsPanel,
  } = drawer;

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

  function syncUiFromPrefs() {
    const prefs = storage.getPrefs();
    if (prefs.replyNoticeEnabled === false) clearReplyNotice();
    if (prefs.replyScrollTopEnabled === false) {
      cancelReplyScrollTimers();
      pendingReplyScroll = null;
    }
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
    const backedUp = storage.backupCrashSnapshot(`game:${gameId}:${err?.message || err}`);
    bodyEl.innerHTML = `
      <div class="spa-card spa-error-box">
        <div class="spa-section-title">这局遇到了一点小异常</div>
        <p class="spa-muted">${backedUp ? '旧存档已经自动备份，你可以重开这局或退回大厅。' : '自动备份失败，清空会丢失进度。建议先返回大厅导出存档。'}</p>
        <pre class="spa-error-detail">${escapeHtml(err?.message || err)}</pre>
        <div class="spa-banner-btns">
          <button type="button" class="spa-btn spa-btn-primary" data-shell-act="reset-crashed" data-game-id="${escapeHtml(gameId)}" data-unprotected="${!backedUp}">清空本游戏存档并重开</button>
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
      Boolean(!updateModalEl || updateModalEl.hidden) &&
      !records.isOpen() &&
      !document.hidden &&
      !suspendLocks.has('page_hide') &&
      !suspendLocks.has('storage_conflict') &&
      !suspendLocks.has('update_modal')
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
      const boardResult = ev.type === 'game_result' && (ev.gameId === 'go' || ev.gameId === 'gomoku');
      const rec = getMergedRecords(boardResult ? ev : null);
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
        if (!boardResult) recordGameResult(rec, ev);
        saveRecords(rec, false);
        maybeAutoSyncLeaderboard({ force: boardResult });
      } else if (ev.type === 'catnest_sync') {
        saveRecords(rec, false);
        maybeAutoSyncLeaderboard();
      }
    } catch (_) {}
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
      if (!rawRec?.migratedLegacy?.[gameId] || gameId === 'go' || gameId === 'gomoku') {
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
      let mountError;
      let instance;
      instance = entry.module.mount({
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
          if (!instance) {
            mountError = err || new Error('卡带启动失败');
            return;
          }
          if (disposed || activeInstance !== instance) return;
          // 错误现场可能包含未完成的操作，保留上次成功保存的进度。
          unmountActiveGame({ skipPersist: true, skipAutoSync: true });
          renderErrorFallback(gameId, err);
        },
      });
      activeInstance = instance;
      if (mountError) throw mountError;
      syncPlaytimeTicker();
      if (suspendLocks.size > 0) {
        suspendRuntime();
      }
    } catch (err) {
      console.error('[CatCart] mount game failed:', err);
      unmountActiveGame({ skipPersist: true, skipAutoSync: true });
      renderErrorFallback(gameId, err);
    }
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

    updater.checkIfDue({ lobby: true });
  }

  function closeArcade() {
    if (!isOpen) return;
    lobbyController.cancelDrag();
    cancelReplyScrollTimers();
    pendingReplyScroll = null;
    clearReplyNotice();
    flushActivePlaytime();
    stopPlaytimeTicker();
    if (activeGameId) {
      syncLocalRecordsFromSaves();
      maybeAutoSyncLeaderboard();
    }
    closeRecordsModal({ refresh: false });
    closeUpdateModal();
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

  function syncUpdateUi() {
    if (disposed) return;
    if (updateDotEl) {
      updateDotEl.hidden = !updater.getState().hasUpdate;
    }
    if (!drawerEl.hidden) {
      renderDataDrawer();
    }
    if (updateModalEl && !updateModalEl.hidden) {
      if (!updater.getState().hasUpdate) closeUpdateModal();
      else renderUpdateModal();
    }
    syncStSettingsPanel();
  }

  // --- Shell delegated click, change & keyboard handlers ---
  onDom(backdropEl, 'click', (ev) => {
    if (ev.target === backdropEl) {
      closeArcade();
      return;
    }
    if (updateModalEl && ev.target === updateModalEl && !updater.getState().isUpdating) {
      closeUpdateModal();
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
    } else if (act === 'reply-go') {
      if (replyState === 'none' || Date.now() < replyGuardUntil) return;
      sound.play('tap');
      clearReplyNotice();
      closeArcade();
    } else if (act === 'reply-later') {
      if (replyState !== 'bar' || Date.now() < replyGuardUntil) return;
      sound.play('tap');
      tuckReplyNotice();
    } else if (act === 'back') {
      sound.play('tap');
      renderLobby();
    } else if (act === 'data') {
      lobbyController.cancelDrag();
      sound.play('tap');
      if (drawerEl.hidden) {
        renderDataDrawer();
        updater.checkIfDue();
      } else {
        setDrawerOpen(false);
      }
    } else if (act === 'open-update-modal') {
      sound.play('tap');
      openUpdateModal();
    } else if (act === 'close-update-modal') {
      if (!updater.getState().isUpdating) {
        sound.play('tap');
        closeUpdateModal();
      }
    } else if (act === 'open-records') {
      lobbyController.cancelDrag();
      sound.play('tap');
      openRecordsModal();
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
      if (actBtn.dataset.unprotected === 'true') {
        actBtn.dataset.unprotected = 'false';
        actBtn.textContent = '没有备份，确认清空并重开';
        return;
      }
      if (gid) {
        storage.setGameData(gid, null, { immediate: true });
        launchGame(gid);
      }
    } else {
      drawer.handleAction(act, actBtn);
    }
  });

  onDom(document, 'keydown', (ev) => {
    if (ev.key !== 'Escape' || !isOpen) return;
    if (ev.defaultPrevented) return;
    if (updateModalEl && !updateModalEl.hidden) {
      if (!updater.getState().isUpdating) closeUpdateModal();
    } else if (records.isOpen()) {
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
        cancelReplyScrollTimers();
        pendingReplyScroll = null;
        suppressCharRenderUntil = Date.now() + 1000;
        clearReplyNotice();
        if (activeInstance && typeof activeInstance.flush === 'function') {
          try {
            activeInstance.flush();
          } catch (_) {}
        }
        storage.flush();
      });
      const handleReplyReceived = (id) => {
        showReplyNotice(id);
        if (disposed || !isOpen) return;
        if (storage.getPrefs().replyScrollTopEnabled === false) return;
        const messageId = normalizeMessageId(id);
        pendingReplyScroll = { messageId, at: Date.now() };
        scheduleReplyScrollToTop(messageId);
      };
      // Do NOT clear on GENERATION_STARTED while arcade is open: background ST extensions
      // (summary/affection/memory) often fire quiet generations right after MESSAGE_RECEIVED
      // and would flash-dismiss the notice before the user acts on it.
      const replyEvent = eventTypes.MESSAGE_RECEIVED || eventTypes.GENERATION_ENDED;
      if (replyEvent) {
        bindStEvent(eventSource, replyEvent, handleReplyReceived);
      }
      if (eventTypes.CHARACTER_MESSAGE_RENDERED && eventTypes.CHARACTER_MESSAGE_RENDERED !== replyEvent) {
        bindStEvent(eventSource, eventTypes.CHARACTER_MESSAGE_RENDERED, (id) => {
          if (disposed || !isOpen) return;
          if (Date.now() < suppressCharRenderUntil) return;
          if (storage.getPrefs().replyScrollTopEnabled === false) return;
          const messageId = normalizeMessageId(id);
          pendingReplyScroll = { messageId, at: Date.now() };
          scheduleReplyScrollToTop(messageId);
        });
      }
      if (eventTypes.GENERATION_ENDED && eventTypes.GENERATION_ENDED !== replyEvent) {
        bindStEvent(eventSource, eventTypes.GENERATION_ENDED, () => {
          if (disposed || !isOpen || !pendingReplyScroll) return;
          if (Date.now() - pendingReplyScroll.at > 5000) {
            pendingReplyScroll = null;
            return;
          }
          if (storage.getPrefs().replyScrollTopEnabled === false) return;
          scheduleReplyScrollToTop(pendingReplyScroll.messageId);
        });
      }
    }

    drawer.mountSettingsPanel();
    // Silent background update check 3s after ST integration boots
    scheduleBootUpdateCheck();
  }

  function start() {
    drawer.start();
    applyFabPosition();
    applyFabVisibility();
    mountStIntegration();
    if (autoCheckUpdate === true) {
      scheduleBootUpdateCheck();
    }

    const degradedList = Array.isArray(degradedGames) && degradedGames.length > 0
      ? degradedGames
      : GAME_CATALOG.filter((g) => g?.degraded).map((g) => ({ id: g.id, name: g.name }));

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
        updater.setStatus(warnMsg);
        if (restore) {
          restore.toastText = warnMsg;
          restore.toastKind = 'warning';
        }
      }
      if (restore?.wasOpen) {
        openArcade();
        if (['bar', 'mini'].includes(restore.replyState) && storage.getPrefs().replyNoticeEnabled !== false) {
          replyState = restore.replyState;
          replyGuardUntil = replyState === 'bar' ? Date.now() + REPLY_GUARD_MS : 0;
          syncReplyNoticeDom();
        }
        if (restore.activeGameId && getGameEntry(restore.activeGameId)?.status === 'ready') {
          launchGame(restore.activeGameId);
        }
      }
      if (restore?.toastText) {
        showToast(restore.toastText, restore.toastKind || 'success');
      }
    } else if (degradedList.length > 0) {
      const names = degradedList.map((g) => g.name || g.id).join('、');
      updater.setStatus(`部分卡带加载降级（${names}），请检查扩展文件或刷新重试`);
    }

    if (storage.isCorruptReadOnly?.()) {
      showToast('本地存档异常且备份失败，已进入只读保护模式防止覆盖原档', 'warning');
    }
  }

  // Exception-safe complete cleanup for hot-reload
  function cleanup() {
    if (disposed) return;
    disposed = true;
    for (const controller of [updater, records, fab, drawer, lobbyController]) {
      try { controller.destroy(); } catch (_) {}
    }
    try {
      if (settingsMountTimer) {
        clearTimeout(settingsMountTimer);
        settingsMountTimer = null;
      }
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      cancelReplyScrollTimers();
      pendingReplyScroll = null;
      clearReplyNotice();
      stopPlaytimeTicker();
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
    }
  }

  const currentReadyCount = GAME_CATALOG.filter((g) => g && g.status === 'ready' && !g.hidden).length;
  try {
    start();
  } catch (err) {
    cleanup();
    throw err;
  }

  function snapshot() {
    return { wasOpen: isOpen, activeGameId, prevReadyCount: currentReadyCount, replyState };
  }
  cleanup.snapshot = snapshot;
  cleanup.prepareReload = () => {
    if (!storage.isConflictLocked() && !storage.isReadOnly?.()) {
      flushActivePlaytime();
      activeInstance?.flush?.();
      storage.flush();
    }
    if (storage.isConflictLocked() || storage.isReadOnly?.() || storage.isDirty()) {
      throw new Error('存档只读、冲突或未能写入，已保留当前游戏，请先处理存档');
    }
  };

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
    getSyncEpoch: records.getSyncEpoch,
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
    getUpdateState: updater.getState,
    openUpdateModal,
    closeUpdateModal,
    isUpdateModalOpen: () => Boolean(updateModalEl && !updateModalEl.hidden),
    getUpdateModalHtml: () => updateModalEl?.innerHTML || '',
    isOpen: () => isOpen,
    isLandscapeMode: () => Boolean(shellEl?.classList?.contains?.('spa-shell-landscape')),
    syncBackdropViewport,
    clearBackdropViewportPatch,
    scrollLatestReplyToTop,
    registerSettingSection: (section) => drawer.registerSettingSection(section),
    unregisterSettingSection: (id) => drawer.unregisterSettingSection(id),
  };

  cleanup.registerSettingSection = (section) => drawer.registerSettingSection(section);
  cleanup.unregisterSettingSection = (id) => drawer.unregisterSettingSection(id);

  return cleanup;
}
