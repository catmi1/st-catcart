const shellQuery = new URL(import.meta.url).search;
const { withRequestSignal } = await import(new URL(`./request.js${shellQuery}`, import.meta.url).href);

const REPO_SLUG = 'catmi1/st-catcart';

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

function normalizeReleaseNotes(raw) {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => String(item ?? '').trim())
      .filter(Boolean)
      .slice(0, 12)
      .map((line) => line.slice(0, 120));
  }
  if (typeof raw === 'string') {
    return raw
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*[-*•]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 12)
      .map((line) => line.slice(0, 120));
  }
  return [];
}

export function createUpdater({
  folderName, localVersion, updateChannel, hotReload, fetchImpl, autoCheckUpdate,
  storage, getStContext, getActiveInstance, isOpen, snapshot, syncUpdateUi, notifyUpdate, onShowUpdateModal, showToast,
}) {
  let disposed = false;
  let bootCheckTimer = null;
  const updateBranch = updateChannel === 'beta' ? 'beta' : 'main';
  const githubApiManifestUrl = `https://api.github.com/repos/${REPO_SLUG}/contents/manifest.json?ref=${updateBranch}`;
  const updateManifestUrls = [
    `https://raw.githubusercontent.com/${REPO_SLUG}/${updateBranch}/manifest.json`,
    `https://testingcf.jsdelivr.net/gh/${REPO_SLUG}@${updateBranch}/manifest.json`,
  ];
  let isUpdating = false;
  let isCheckingUpdate = false;
  let lastUpdateCheckAt = 0;
  let updateState = {
    hasUpdate: false,
    latestRemoteVersion: null,
    releaseNotes: [],
    statusText: '',
  };
  let notifiedUpdateVersion = null;
  const lifecycleAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;

  /** Host-callers (unit tests, embeds) can force-disable all auto network checks
   * by passing autoCheckUpdate: false, regardless of the persisted preference. */
  function isAutoUpdateEnabled() {
    return autoCheckUpdate !== false && storage.getPrefs().autoCheckUpdate !== false;
  }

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

  async function fetchWithTimeout(url, options, ms, { update = false } = {}) {
    const fn = getFetchFn();
    if (typeof fn !== 'function') throw new Error('fetch unavailable');
    if (disposed) throw new Error('disposed');
    return withRequestSignal(lifecycleAbort?.signal, ms, async (signal) => {
      const resp = await fn(url, { ...options, signal });
      if (disposed) throw new Error('disposed');
      if (!resp.ok) {
        const detail = update && resp.text ? await resp.text().catch(() => '') : '';
        throw new Error(detail || `HTTP ${resp.status}`);
      }
      return update ? undefined : resp.json();
    });
  }

  async function detectExtensionGlobalFlag() {
    const ctx = getStContext();
    try {
      const list = await fetchWithTimeout(
        '/api/extensions/discover',
        { headers: ctx?.getRequestHeaders?.() || {} },
        10000,
      );
      if (disposed) return false;
      return Array.isArray(list) && list.some((x) =>
        x?.type === 'global' && (x.name === `third-party/${folderName}` || x.name === folderName));
    } catch (_) {
      return false;
    }
  }

  async function fetchRemoteManifestNoCache() {
    let lastErr = '';
    for (const source of [githubApiManifestUrl, ...updateManifestUrls]) {
      if (disposed) throw new Error('disposed');
      const api = source === githubApiManifestUrl;
      const url = api ? source : `${source}?t=${Date.now()}`;
      const options = { cache: 'no-store' };
      if (api) options.headers = { Accept: 'application/vnd.github.raw+json' };
      try {
        const data = await fetchWithTimeout(url, options, 10000);
        if (data?.version) return data;
      } catch (err) {
        if (disposed) throw err;
        lastErr = err?.message || 'network error';
      }
    }
    throw new Error(lastErr || 'network error');
  }

  function flushAndVerifySafeForReload({ postGitPull = false } = {}) {
    if (storage.isReadOnly?.()) return { ok: false, msg: '存档处于只读保护，请先恢复存档再更新' };
    if (!storage.isConflictLocked()) {
      try { getActiveInstance()?.flush?.(); } catch (_) {
        return { ok: false, msg: '游戏存档写入失败，请先导出存档再更新' };
      }
      storage.flush();
    }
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
      await fetchWithTimeout(
        '/api/extensions/update',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ extensionName: folderName, global: isGlobal }),
        },
        30000,
        { update: true },
      );
      if (disposed) return false;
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
        const restoreSnapshot = snapshot();
        // Only the newly mounted shell can show the result after teardown.
        restoreSnapshot.toastText = toastText;
        restoreSnapshot.toastKind = 'success';
        if (globalThis.window) {
          globalThis.window.__stCatCartHotRestore = restoreSnapshot;
        }
        const res = await hotReload();
        if (res !== true) {
          throw new Error('热重载未执行（可能正在重载中）');
        }
        reloadedOk = true;
      } else {
        reloadedOk = true;
        updateState = {
          hasUpdate: false,
          latestRemoteVersion: null,
          releaseNotes: [],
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
    if (!updateState.hasUpdate || !isOpen()) return false;
    const versionKey = updateState.latestRemoteVersion || '__git__';
    if (notifiedUpdateVersion === versionKey) return false;
    notifiedUpdateVersion = versionKey;
    const versionLabel = updateState.latestRemoteVersion
      ? ` v${updateState.latestRemoteVersion}`
      : '';
    notifyUpdate(versionLabel);
    onShowUpdateModal?.({ manual: false });
    return true;
  }

  async function checkExtensionUpdate({ silent = false } = {}) {
    if (isUpdating || isCheckingUpdate || disposed) return null;
    // A check is actually starting: cancel the pending 3s boot timer so the
    // lobby-open trigger cannot run a redundant second pass right behind it.
    cancelBootCheck();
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
      const vData = await fetchWithTimeout(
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
      if (typeof vData?.isUpToDate === 'boolean') {
        gitChecked = true;
        gitOutdated = !vData.isUpToDate;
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
      const releaseNotes = normalizeReleaseNotes(remoteManifest?.release_notes);
      const label = latestVer ? `v${latestVer}` : '新提交';
      const msg = `发现更新（${label}，当前 v${localVersion}），点「立即更新」即可热更新`;
      updateState = {
        hasUpdate: true,
        latestRemoteVersion: latestVer || null,
        releaseNotes,
        statusText: msg,
      };
      syncUpdateUi();
      if (silent) {
        maybeToastAutoUpdate();
      } else {
        showToast(msg, 'info');
        if (isOpen()) onShowUpdateModal?.({ manual: true });
      }
      return { hasUpdate: true, latestRemoteVersion: latestVer || null };
    }

    const upToDateMsg = `已是最新版本（v${localVersion}）`;
    updateState = {
      hasUpdate: false,
      latestRemoteVersion: null,
      releaseNotes: [],
      statusText: !silent || updateState.hasUpdate ? upToDateMsg : updateState.statusText,
    };
    syncUpdateUi();
    if (!silent) {
      showToast(upToDateMsg, 'success');
    }
    return { hasUpdate: false, latestRemoteVersion: null };
  }

  function scheduleBootUpdateCheck() {
    if (bootCheckTimer || disposed || !isAutoUpdateEnabled()) return;
    if (typeof getFetchFn() !== 'function') return;
    bootCheckTimer = setTimeout(() => {
      bootCheckTimer = null;
      if (!disposed && isAutoUpdateEnabled()) {
        checkExtensionUpdate({ silent: true });
      }
    }, 3000);
  }

  function cancelBootCheck() {
    if (bootCheckTimer !== null) clearTimeout(bootCheckTimer);
    bootCheckTimer = null;
  }

  function checkIfDue({ lobby = false } = {}) {
    if (lobby) maybeToastAutoUpdate();
    if (!isAutoUpdateEnabled() || (!getStContext() && autoCheckUpdate !== true)) return;
    const interval = lobby ? 30 * 60 * 1000 : 60000;
    if (!lastUpdateCheckAt || Date.now() - lastUpdateCheckAt > interval) {
      checkExtensionUpdate({ silent: true });
    }
  }

  function destroy() {
    disposed = true;
    cancelBootCheck();
    lifecycleAbort?.abort();
  }

  return {
    checkExtensionUpdate, performHotUpdate, scheduleBootUpdateCheck, cancelBootCheck,
    checkIfDue, clearHotRestoreFlag, destroy,
    getState: () => ({ ...updateState, isUpdating, isCheckingUpdate }),
    setStatus(statusText) {
      updateState = { ...updateState, statusText };
      syncUpdateUi();
    },
  };
}
