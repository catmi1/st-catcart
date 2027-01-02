const shellQuery = new URL(import.meta.url).search;
const {
  HOST_THEME_VAR_KEYS,
  getThemeModeMeta,
  nextThemePreference,
  readHostTavernTheme,
  resolveOsThemeMode,
  themeButtonLabel,
} = await import(new URL(`./theme.js${shellQuery}`, import.meta.url).href);
const { sortCatalogByOrder } = await import(new URL(`./lobby.js${shellQuery}`, import.meta.url).href);
const SETTINGS_BLOCK_ID = 'spa-st-settings-block';

export function createDrawer({
  rootEl, drawerEl, fileInputEl, themeBtn, muteBtn, versionDisplayText, sound, storage,
  catalog = [], onDom, iconSvg, escapeHtml, showToast, fab, updater, openArcade, setDrawerOpen,
  isLobbyOpen, renderLobby, refreshLobby, getGamePrefs, getActiveInstance, getActiveGameId,
  unmountActiveGame, launchGame, invalidateSyncEpoch, onLeaderboardChange, onReplyNoticeChange, onReplyScrollTopChange, onImported,
}) {
  let disposed = false;
  let shelfOpen = false;
  const extraSections = [];
  const customPrefHandlers = new Map();
  const { applyFabVisibility } = fab;
  const { checkExtensionUpdate, performHotUpdate } = updater;
  const downloads = new Map();
  let hostThemeObserver = null;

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
    if (isLobbyOpen()) {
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

  function updateButtonLabel({ isUpdating, latestRemoteVersion }) {
    if (isUpdating) return '更新中...';
    return latestRemoteVersion ? `立即更新 v${latestRemoteVersion}` : '立即更新';
  }

  function updateStatus(statusText, enabled) {
    return statusText || (enabled
      ? '已开启自动检测；支持一键拉取最新代码并热更新（免刷新）'
      : '已关闭自动检测，可随时手动检查或一键热更新');
  }

  /**
   * Extensible settings section API: future shell modules or cartridges can
   * register declarative setting groups ({ id, title, order, items }) without
   * hand-editing drawer HTML. Supported item types: 'pills' | 'toggle' | 'action' | 'custom'.
   */
  function registerSettingSection(section) {
    if (!section || !section.id) return false;
    const idx = extraSections.findIndex((s) => s.id === section.id);
    if (idx >= 0) extraSections[idx] = section;
    else extraSections.push(section);
    if (Array.isArray(section.items)) {
      for (const item of section.items) {
        if (item?.pref && typeof item.onChange === 'function') {
          customPrefHandlers.set(item.pref, item.onChange);
        }
      }
    }
    if (!drawerEl.hidden) renderDataDrawer();
    return true;
  }

  function unregisterSettingSection(id) {
    const idx = extraSections.findIndex((s) => s.id === id);
    if (idx < 0) return false;
    const [removed] = extraSections.splice(idx, 1);
    if (Array.isArray(removed?.items)) {
      for (const item of removed.items) {
        if (item?.pref) customPrefHandlers.delete(item.pref);
      }
    }
    if (!drawerEl.hidden) renderDataDrawer();
    return true;
  }

  function renderSettingItem(item, prefs) {
    if (!item || item.hidden) return '';
    if (item.type === 'custom') return String(item.html || '');
    if (item.type === 'pills') {
      const val = item.value ?? '';
      return `
        <div class="spa-set-row spa-theme-row">
          <div class="spa-set-info">
            <span class="spa-set-label">${escapeHtml(item.label)}</span>
            ${item.desc ? `<small class="spa-set-desc">${escapeHtml(item.desc)}</small>` : ''}
          </div>
          <div class="spa-theme-pills" role="group" aria-label="${escapeHtml(item.label)}">
            ${(item.options || []).map((opt) => `<button type="button" class="spa-theme-pill ${val === opt.value ? 'is-active' : ''}" data-shell-act="${escapeHtml(item.action)}" data-theme-val="${escapeHtml(opt.value)}">${escapeHtml(opt.label)}</button>`).join('')}
          </div>
        </div>`;
    }
    if (item.type === 'toggle') {
      const checked = item.defaultOn ? prefs[item.pref] !== false : Boolean(prefs[item.pref]);
      const extraBtn = item.extraAct
        ? `<button type="button" class="spa-set-link" data-shell-act="${escapeHtml(item.extraAct)}">${escapeHtml(item.extraLabel || '')}</button>`
        : '';
      return `
        <div class="spa-set-row spa-toggle-row">
          <div class="spa-set-info">
            <span class="spa-set-label">${escapeHtml(item.label)}</span>
            ${item.desc ? `<small class="spa-set-desc">${escapeHtml(item.desc)}</small>` : ''}
          </div>
          <div class="spa-set-ctrl">
            ${extraBtn}
            <label class="spa-switch" aria-label="${escapeHtml(item.label)}">
              <input type="checkbox" data-pref="${escapeHtml(item.pref)}" ${checked ? 'checked' : ''} />
              <span class="spa-switch-seg" aria-hidden="true"><span class="spa-sw-off">关</span><span class="spa-sw-on">开</span></span>
            </label>
          </div>
        </div>`;
    }
    if (item.type === 'action') {
      return `
        <div class="spa-set-row">
          <div class="spa-set-info">
            <span class="spa-set-label">${escapeHtml(item.label)}</span>
            ${item.desc ? `<small class="spa-set-desc">${escapeHtml(item.desc)}</small>` : ''}
          </div>
          <button type="button" class="spa-btn spa-btn-sm ${item.primary ? 'spa-btn-primary' : ''}" data-shell-act="${escapeHtml(item.action)}" ${item.disabled ? 'disabled' : ''}>${escapeHtml(item.buttonLabel || '')}</button>
        </div>`;
    }
    return '';
  }

  function renderDataDrawer() {
    const updateState = updater.getState();
    const { isUpdating, isCheckingUpdate } = updateState;
    const prefs = storage.getPrefs();
    const themePref = prefs.theme || 'tavern';
    const readyGames = sortCatalogByOrder(
      (Array.isArray(catalog) ? catalog : []).filter((g) => g && !g.hidden && g.status === 'ready' && g.module),
      prefs.gameOrder || [],
    );
    const hiddenSet = new Set(Array.isArray(prefs.hiddenGames) ? prefs.hiddenGames : []);
    const hiddenCount = readyGames.filter((g) => hiddenSet.has(g.id)).length;
    const prevScrollTop = drawerEl.scrollTop || 0;
    setDrawerOpen(true);

    const shelfHtml = readyGames.length > 0 ? `
      <div class="spa-set-block spa-shelf-box" data-role="shelf-box">
        <div class="spa-shelf-head">
          <div class="spa-set-info">
            <span class="spa-set-label">卡带收纳${hiddenCount > 0 ? ` <small class="spa-set-badge">已收起 ${hiddenCount} 款</small>` : ''}</span>
            <small class="spa-set-desc">在大厅隐藏暂不想玩的卡带，不删存档</small>
          </div>
          <div class="spa-update-btns">
            ${hiddenCount > 0 && shelfOpen ? '<button type="button" class="spa-btn spa-btn-sm spa-btn-ghost" data-shell-act="show-all-games">全部显示</button>' : ''}
            <button type="button" class="spa-btn spa-btn-sm${shelfOpen ? ' spa-btn-soft is-open' : ''}" data-shell-act="toggle-hidden-games">${shelfOpen ? '收起' : '管理'}<svg class="spa-btn-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></button>
          </div>
        </div>
        ${shelfOpen ? `
          <div class="spa-shelf-grid">
            ${readyGames.map((g) => {
              const isHidden = hiddenSet.has(g.id);
              return `<button type="button" class="spa-shelf-chip${isHidden ? ' is-hidden' : ''}" data-shell-act="toggle-hide-game" data-game-id="${escapeHtml(g.id)}" aria-pressed="${isHidden ? 'true' : 'false'}"><span>${escapeHtml(g.name)}</span><small><i class="spa-shelf-dot" aria-hidden="true"></i>${isHidden ? '已收起' : '显示'}</small></button>`;
            }).join('')}
          </div>
        ` : ''}
      </div>` : '';

    const updateHtml = `
      <div class="spa-set-block spa-update-box" data-role="update-box">
        <div class="spa-update-head">
          <div class="spa-set-info">
            <span class="spa-set-label">检查扩展更新</span>
            <div class="spa-set-desc spa-update-status" data-role="drawer-update-status">${escapeHtml(updateStatus(updateState.statusText, prefs.autoCheckUpdate !== false))}</div>
          </div>
          <button type="button" class="spa-btn spa-btn-sm" data-shell-act="check-update" ${isUpdating || isCheckingUpdate ? 'disabled' : ''}><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.7"/><path d="M13.5 2.8v2.7h-2.7"/></svg>${isCheckingUpdate ? '检查中...' : '检查更新'}</button>
        </div>
        <div class="spa-update-actions" ${updateState.hasUpdate ? '' : 'hidden'}>
          <button type="button" class="spa-btn spa-btn-sm" data-shell-act="open-update-modal" ${updateState.hasUpdate ? '' : 'hidden'} ${isUpdating ? 'disabled' : ''}>更新说明</button>
          <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-shell-act="do-update" ${updateState.hasUpdate ? '' : 'hidden'} ${isUpdating ? 'disabled' : ''}>${escapeHtml(updateButtonLabel(updateState))}</button>
        </div>
      </div>`;

    const saveHtml = `
      <div class="spa-set-block spa-drawer-actions">
        <div class="spa-save-grid">
          <button type="button" class="spa-btn spa-btn-soft" data-shell-act="export-save"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5v7.5"/><path d="m5 7.5 3 3 3-3"/><path d="M2.5 11.5v1.3A1.2 1.2 0 0 0 3.7 14h8.6a1.2 1.2 0 0 0 1.2-1.2v-1.3"/></svg><span>导出存档</span></button>
          <button type="button" class="spa-btn" data-shell-act="import-save"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 10.5V3"/><path d="m5 5.5 3-3 3 3"/><path d="M2.5 11.5v1.3A1.2 1.2 0 0 0 3.7 14h8.6a1.2 1.2 0 0 0 1.2-1.2v-1.3"/></svg><span>导入存档</span></button>
        </div>
        ${storage.isCorruptReadOnly?.() ? '<button type="button" class="spa-btn" data-shell-act="export-corrupt-save">导出原始坏档</button>' : ''}
        <p class="spa-muted spa-drawer-note">${storage.isCorruptReadOnly?.() ? '当前处于坏档只读保护模式（原本地存档未被覆盖），请先导出原始坏档。' : '存档以 JSON 保存在当前浏览器本地，换角色卡不丢失；导入失败不会覆盖现有存档。'}</p>
      </div>`;

    const builtinSections = [
      {
        id: 'appearance',
        title: '外观与桌面',
        order: 10,
        items: [
          {
            type: 'pills',
            label: '外观模式',
            action: 'set-theme',
            value: themePref,
            options: [
              { value: 'tavern', label: '酒馆' },
              { value: 'auto', label: '系统' },
              { value: 'dark', label: '黑夜' },
              { value: 'light', label: '白天' },
            ],
          },
          {
            type: 'toggle',
            pref: 'fabVisible',
            label: '显示悬浮入口球',
            desc: '常驻边缘随时展开卡带大厅',
            extraAct: 'reset-fab',
            extraLabel: '重置位置',
            defaultOn: false,
          },
          ...(shelfHtml ? [{ type: 'custom', html: shelfHtml }] : []),
        ],
      },
      {
        id: 'integration',
        title: '酒馆联动与在线',
        order: 20,
        items: [
          { type: 'toggle', pref: 'replyNoticeEnabled', label: '酒馆回复提醒', desc: '收到新消息时在顶栏轻提示', defaultOn: true },
          { type: 'toggle', pref: 'replyScrollTopEnabled', label: '回复后自动回到消息顶部', desc: '切回酒馆时定位到新回复开头', defaultOn: true },
          { type: 'toggle', pref: 'leaderboardEnabled', label: '启用全服排行榜', desc: '自动同步各卡带历史最好成绩', defaultOn: true },
        ],
      },
      {
        id: 'system',
        title: '更新与本地存档',
        order: 90,
        items: [
          { type: 'toggle', pref: 'autoCheckUpdate', label: '自动检查更新', defaultOn: true },
          { type: 'custom', html: updateHtml },
          { type: 'custom', html: saveHtml },
        ],
      },
    ];

    const resolvedExtras = extraSections.map((sec) => (typeof sec === 'function' ? sec({ prefs, storage }) : sec)).filter(Boolean);
    const sections = [...builtinSections, ...resolvedExtras].sort((a, b) => (a.order ?? 50) - (b.order ?? 50));
    const sectionsHtml = sections
      .map((sec) => {
        const inner = (sec.items || []).map((item) => renderSettingItem(item, prefs)).filter(Boolean).join('');
        if (!inner) return '';
        return `<section class="spa-set-sec" data-setting-section="${escapeHtml(sec.id)}">
          ${sec.title ? `<h4 class="spa-set-title">${escapeHtml(sec.title)}</h4>` : ''}
          <div class="spa-set-group">${inner}</div>
        </section>`;
      })
      .join('');

    drawerEl.innerHTML = `
      <div class="spa-drawer-card">
        <div class="spa-drawer-head">
          <div class="spa-drawer-title">
            <strong>设置与本地存档</strong>
            <span class="spa-drawer-ver">${escapeHtml(versionDisplayText)}</span>
          </div>
          <button type="button" class="spa-icon-btn" data-shell-act="close-drawer" aria-label="关闭设置">${iconSvg('close', { size: 17 })}</button>
        </div>
        <div class="spa-drawer-body">${sectionsHtml}</div>
      </div>
    `;
    drawerEl.scrollTop = prevScrollTop;
  }

  function exportSaveText() {
    const activeInstance = getActiveInstance();
    if (activeInstance && typeof activeInstance.flush === 'function') {
      try {
        activeInstance.flush();
      } catch (err) {
        console.warn('[CatCart] flush before export error:', err);
      }
    }
    return storage.exportJson();
  }

  function downloadSave(corrupt = false) {
    try {
      const text = corrupt ? storage.exportCorruptedRawSave?.() : exportSaveText();
      if (!text) {
        showToast('当前没有待导出的原始坏档', 'info');
        return;
      }
      const type = corrupt ? 'text/plain' : 'application/json';
      const url = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' }));
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      try {
        a.href = url;
        a.download = corrupt ? `catcart-corrupt-raw-${stamp}.txt` : `catcart-save-${stamp}.json`;
        document.body.appendChild(a);
        a.click();
      } finally {
        a.remove();
        downloads.set(url, setTimeout(() => {
          downloads.delete(url);
          URL.revokeObjectURL(url);
        }, 1000));
      }
      showToast(corrupt ? '已导出原始坏档内容' : '存档已导出', 'success');
    } catch (err) {
      showToast(`导出失败：${err?.message || err}`, 'error');
    }
  }

  function applyImportSaveText(text) {
    const prevGameId = getActiveGameId();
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
    onImported();
    if (prevGameId) {
      launchGame(prevGameId);
    } else {
      renderLobby();
    }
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
      if (disposed) return;
      applyImportSaveText(text);
      showToast('存档导入成功', 'success');
    } catch (err) {
      if (disposed) return;
      showToast(err?.message || '导入失败', 'error');
    }
  });

  function handleAction(act, actBtn) {
    if (act === 'mute') {
      const nextMuted = !sound.getMuted();
      sound.setMuted(nextMuted);
      storage.updatePrefs({ muted: nextMuted });
      updateMuteIcon();
      if (!nextMuted) sound.play('tap');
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
    } else if (act === 'export-save' || act === 'export-corrupt-save') {
      downloadSave(act === 'export-corrupt-save');
    } else if (act === 'import-save') {
      fileInputEl.click();
    } else if (act === 'reset-fab') {
      fab.resetPosition();
      showToast('悬浮球位置已重置', 'info');
    } else if (act === 'toggle-hidden-games') {
      sound.play('tap');
      shelfOpen = !shelfOpen;
      renderDataDrawer();
    } else if (act === 'open-hidden-games') {
      sound.play('tap');
      shelfOpen = true;
      renderDataDrawer();
    } else if (act === 'toggle-hide-game') {
      const gid = String(actBtn?.dataset?.gameId || '').trim();
      if (!gid) return;
      sound.play('tap');
      const cur = Array.isArray(storage.getPrefs().hiddenGames) ? storage.getPrefs().hiddenGames : [];
      const next = cur.includes(gid) ? cur.filter((id) => id !== gid) : [...cur, gid];
      storage.updatePrefs({ hiddenGames: next });
      if (isLobbyOpen()) {
        if (typeof refreshLobby === 'function') refreshLobby();
        else renderLobby();
      }
      renderDataDrawer();
    } else if (act === 'show-all-games') {
      sound.play('tap');
      storage.updatePrefs({ hiddenGames: [] });
      if (isLobbyOpen()) {
        if (typeof refreshLobby === 'function') refreshLobby();
        else renderLobby();
      }
      renderDataDrawer();
      showToast('已恢复显示全部卡带', 'info');
    }
  }

  onDom(drawerEl, 'change', (ev) => {
    const input = ev.target.closest('input[data-pref]');
    if (!input) return;
    const key = input.dataset.pref;
    storage.updatePrefs({ [key]: Boolean(input.checked) });
    if (key === 'fabVisible') {
      applyFabVisibility();
      syncStSettingsPanel();
    }
    if (key === 'replyNoticeEnabled') {
      onReplyNoticeChange?.(Boolean(input.checked));
    }
    if (key === 'replyScrollTopEnabled') {
      onReplyScrollTopChange?.(Boolean(input.checked));
    }
    if (key === 'autoCheckUpdate') {
      const autoEnabled = Boolean(input.checked);
      if (autoEnabled) updater.checkIfDue();
      else updater.cancelBootCheck();
      const statusEl = drawerEl.querySelector('[data-role="drawer-update-status"]');
      if (statusEl) statusEl.textContent = updateStatus(updater.getState().statusText, autoEnabled);
    }
    if (key === 'leaderboardEnabled') {
      const enabled = Boolean(input.checked);
      onLeaderboardChange(enabled);
      showToast(
        enabled
          ? '已开启全服排行榜'
          : '已关闭全服排行榜（已停止联网同步；此前上传的云端记录仍保留在榜）',
        'info',
      );
    }
    if (customPrefHandlers.has(key)) {
      customPrefHandlers.get(key)(Boolean(input.checked), { storage, renderDataDrawer });
    }
    const activeInstance = getActiveInstance();
    if (activeInstance && typeof activeInstance.onPrefsChange === 'function') {
      try {
        activeInstance.onPrefsChange(getGamePrefs());
      } catch (err) {
        console.warn('[CatCart] onPrefsChange hook error:', err);
      }
    }
  });

  function syncStSettingsPanel() {
    const updateState = updater.getState();
    const { isUpdating, isCheckingUpdate } = updateState;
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
      doBtn.textContent = updateButtonLabel(updateState);
    }
    const statusEl = block.querySelector('#spa-st-update-status');
    if (statusEl) {
      statusEl.textContent = updateState.statusText || '';
    }
  }

  function mountSettingsPanel() {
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
              <button id="spa-st-check-update" type="button" class="menu_button" style="width:auto;min-width:84px;text-align:center;margin:0;">检查更新</button>
            </div>
            <div id="spa-st-update-status" style="font-size:12px;line-height:1.5;min-height:18px;opacity:0.8;"></div>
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
  }

  function destroy() {
    disposed = true;
    hostThemeObserver?.disconnect();
    for (const [url, timer] of downloads) {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
    }
    downloads.clear();
    document.getElementById(SETTINGS_BLOCK_ID)?.remove();
  }

  function start() {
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
        if (isLobbyOpen() && (pref === 'auto' || pref === 'tavern')) {
          const drawerWasOpen = !drawerEl.hidden;
          renderLobby();
          if (drawerWasOpen) renderDataDrawer();
        }
      });
    }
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
        hostThemeObserver?.disconnect();
        hostThemeObserver = null;
      }
    }
  }

  return {
    start, updateMuteIcon, applyThemeMode, setThemePreference, cycleThemePreference, renderDataDrawer,
    registerSettingSection, unregisterSettingSection,
    exportSaveText, applyImportSaveText, handleAction, syncStSettingsPanel, mountSettingsPanel, destroy,
  };
}
