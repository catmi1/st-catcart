const shellQuery = new URL(import.meta.url).search;
const {
  normalizeRecords, migrateLegacyGameStats, recordGameResult, removeMahjongHighlight, setHighlightShared,
  syncToLeaderboard, fetchLeaderboardBoards,
} = await import(new URL(`./records.js${shellQuery}`, import.meta.url).href);
const { renderRecordsModalMarkup } = await import(new URL(`./records-ui.js${shellQuery}`, import.meta.url).href);

// Time spent and the current wallet can change on every save. Only a
// changed record (including a mode/difficulty record) bypasses the cooldown.
function rankingKey(records) {
  const bests = row => [row.bestScore, row.bestLevel, row.bestLines, row.maxTile,
    row.bestLength, row.bestStreak, row.bestMoves, row.bestRankedTimeSec, row.slowestTimeSec,
    row.clearedLevels, row.bestFan, row.bestFanScore, row.bestHand];
  return JSON.stringify(Object.entries(records.games).map(([id, row]) => [
    id, bests(row), row.manor?.peakGold, row.manor?.totalRevenue,
    Object.entries(row.subs).map(([mode, sub]) => [mode, bests(sub)]),
  ]));
}

export function createRecordsController({
  storage, sound, recordsHostEl, avatarFileInputEl, drawerEl, shellEl, GAME_CATALOG,
  iconSvg, renderGameBadgeSvg, escapeHtml, showToast, onDom, isDisposed,
  hasActiveGame, syncPlaytimeTicker, setDrawerOpen, refreshLobby,
}) {
  let requests = typeof AbortController === 'function' ? new AbortController() : null;
  let autoSyncAbort = null;
  let lastClientSyncAt = 0;
  let cachedRenderTileSvg = null;
  let boardsCache = null;
  let recordsOpen = false;
  let lastAutoSyncAt = 0;
  let lastRankingKey = '';
  let autoSyncInFlight = false;
  let syncEpoch = 0;
  let pendingAutoSync = false;
  let pendingAutoSyncIgnoreAuto = false;
  let pendingAutoSyncNotifyOnFail = false;
  const createRecordsUi = () => ({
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
  });
  const recordsUi = createRecordsUi();

  function nextClientSyncAt() {
    lastClientSyncAt = Math.max(Date.now(), lastClientSyncAt + 1);
    return lastClientSyncAt;
  }

  function abortInFlightAutoSync() {
    if (autoSyncAbort) {
      try { autoSyncAbort.abort(); } catch (_) {}
      autoSyncAbort = null;
    }
  }

  function invalidateSyncEpoch() {
    syncEpoch += 1;
    abortInFlightAutoSync();
    // An aborted request may settle after the next save has already started syncing.
    autoSyncInFlight = false;
    lastAutoSyncAt = 0;
    lastRankingKey = '';
    boardsCache = null;
    Object.assign(recordsUi, createRecordsUi());
    requests?.abort();
    if (requests && !isDisposed()) requests = new AbortController();
    pendingAutoSync = false;
    pendingAutoSyncIgnoreAuto = false;
    pendingAutoSyncNotifyOnFail = false;
  }

  function isLeaderboardEnabled() {
    return storage.getPrefs().leaderboardEnabled !== false;
  }

  function getMergedRecords(boardResult = null) {
    const raw = typeof storage.getRecords === 'function' ? storage.getRecords() : null;
    const rec = normalizeRecords(raw);
    // Go and Gomoku persist the settled counts before emitting the result.
    // Count it against the previous records, then take maxima with the save.
    if (boardResult) recordGameResult(rec, boardResult);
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
    if (originEpoch !== syncEpoch) return;
    if (!pendingAutoSync || isDisposed() || !isLeaderboardEnabled()) {
      pendingAutoSync = false;
      pendingAutoSyncIgnoreAuto = false;
      pendingAutoSyncNotifyOnFail = false;
      return;
    }
    const nextIgnore = pendingAutoSyncIgnoreAuto;
    const nextNotify = pendingAutoSyncNotifyOnFail;
    pendingAutoSync = false;
    pendingAutoSyncIgnoreAuto = false;
    pendingAutoSyncNotifyOnFail = false;
    maybeAutoSyncLeaderboard({
      force: true, // Drain the queued change even inside the throttle window.
      ignoreAutoSync: nextIgnore,
      notifyOnFail: nextNotify,
    });
  }

  async function maybeAutoSyncLeaderboard({ force = false, ignoreAutoSync = false, notifyOnFail = false } = {}) {
    if (isDisposed() || !isLeaderboardEnabled()) return;
    if (recordsUi.syncing || autoSyncInFlight) {
      pendingAutoSync = true;
      if (ignoreAutoSync) pendingAutoSyncIgnoreAuto = true;
      if (notifyOnFail) pendingAutoSyncNotifyOnFail = true;
      return;
    }
    const nowTs = Date.now();
    let rec;
    try {
      rec = getMergedRecords();
    } catch (_) {
      return;
    }
    if (!ignoreAutoSync && rec.autoSync === false) return;
    const key = rankingKey(rec);
    if (!force && nowTs - lastAutoSyncAt < 90_000 && key === lastRankingKey) return;
    if (!rec.profile?.nickname || !rec.profile.nickname.trim()) {
      if (notifyOnFail) {
        showToast('本地已改，请先在「上传战绩」填写昵称并上传', 'info');
      }
      return;
    }
    const epoch = syncEpoch;
    const sentPlayerId = rec.profile.playerId || '';
    const clientSyncAt = nextClientSyncAt();
    const myAbort = typeof AbortController === 'function' ? new AbortController() : null;
    autoSyncAbort = myAbort;
    const onParentAbort = () => { try { myAbort?.abort(); } catch (_) {} };
    const parentSignal = requests?.signal;
    parentSignal?.addEventListener?.('abort', onParentAbort, { once: true });
    autoSyncInFlight = true;
    lastAutoSyncAt = nowTs;
    try {
      const res = await syncToLeaderboard(rec, { signal: myAbort?.signal || requests?.signal, clientSyncAt });
      if (isDisposed() || epoch !== syncEpoch || myAbort?.signal?.aborted) return;
      const latestRec = getMergedRecords();
      if ((latestRec.profile?.playerId || '') !== sentPlayerId) return;
      if (res.ok) {
        lastRankingKey = key;
        latestRec.lastSyncAt = res.syncedAt || Date.now();
        saveRecords(latestRec, false);
        if (res.data?.boards) boardsCache = res.data.boards;
        if (recordsOpen && !isEditingRecField()) {
          renderRecordsModal();
        }
      } else if (notifyOnFail && res.status !== 409) {
        showToast('本地已改，云端同步失败，请稍后手动上传', 'warning');
      }
    } catch (_) {
      if (notifyOnFail && !isDisposed() && epoch === syncEpoch && !myAbort?.signal?.aborted) {
        showToast('本地已改，云端同步失败，请稍后手动上传', 'warning');
      }
    } finally {
      parentSignal?.removeEventListener?.('abort', onParentAbort);
      if (epoch === syncEpoch && autoSyncAbort === myAbort) {
        autoSyncAbort = null;
        autoSyncInFlight = false;
        if (!recordsUi.syncing) drainPendingAutoSync(epoch);
      }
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
    const res = await fetchLeaderboardBoards({ signal: requests?.signal, rosterLimit, compact: true });
    if (isDisposed() || epoch !== syncEpoch) return;
    recordsUi.boardsLoading = false;
    if (!recordsOpen || !isLeaderboardEnabled()) return;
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

    // Abort any older in-flight auto-sync so a slow stale upload cannot race past this manual submit.
    abortInFlightAutoSync();
    autoSyncInFlight = false;
    const epoch = syncEpoch;
    const sentPlayerId = rec.profile.playerId || '';
    const clientSyncAt = nextClientSyncAt();
    recordsUi.syncing = true;
    recordsUi.syncError = '';
    recordsUi.syncMessage = '';
    renderRecordsModal();

    const res = await syncToLeaderboard(rec, { signal: requests?.signal, clientSyncAt });
    if (isDisposed() || epoch !== syncEpoch) return;
    recordsUi.syncing = false;
    const latestRec = getMergedRecords();
    if ((latestRec.profile?.playerId || '') !== sentPlayerId) {
      if (recordsOpen && !isEditingRecField()) renderRecordsModal();
      return;
    }
    if (res.ok) {
      lastRankingKey = rankingKey(rec);
      lastAutoSyncAt = Date.now();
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

  function closeRecordsModal({ refresh = true } = {}) {
    if (!recordsOpen) return;
    recordsOpen = false;
    if (recordsHostEl) {
      recordsHostEl.hidden = true;
      recordsHostEl.innerHTML = '';
    }
    if (drawerEl.hidden) shellEl.classList.remove('spa-shell-drawer-open');
    if (!refresh) return;
    if (hasActiveGame()) syncPlaytimeTicker();
    else refreshLobby();
  }

  function openRecordsModal() {
    if (!recordsHostEl) return;
    syncLocalRecordsFromSaves();
    if (hasActiveGame()) maybeAutoSyncLeaderboard();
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
      if (fn && !isDisposed() && recordsOpen && !isEditingRecField()) renderRecordsModal();
    });
  }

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
    const epoch = syncEpoch;
    try {
      const dataUrl = await compressAvatarImageFile(file);
      if (isDisposed() || epoch !== syncEpoch) return;
      recordsUi.draftCustomAvatar = dataUrl;
      recordsUi.syncError = '';
      recordsUi.syncMessage = '自定义头像已裁好，点「立即上传」即可同步';
      renderRecordsModal();
      showToast('自定义头像已就绪', 'success');
    } catch (err) {
      if (isDisposed() || epoch !== syncEpoch) return;
      recordsUi.syncError = err?.message || '上传头像失败';
      renderRecordsModal();
      showToast(recordsUi.syncError, 'error');
    } finally {
      if (avatarFileInputEl) avatarFileInputEl.value = '';
    }
  });

  function onLeaderboardChange(enabled) {
    if (!enabled) {
      invalidateSyncEpoch();
      recordsUi.tab = 'mine';
      recordsUi.uploadOpen = false;
    }
    if (!hasActiveGame()) refreshLobby();
    if (recordsOpen) renderRecordsModal();
  }

  return {
    getMergedRecords, saveRecords, syncLocalRecordsFromSaves, invalidateSyncEpoch, isLeaderboardEnabled,
    openRecordsModal, closeRecordsModal, submitLeaderboardSync, maybeAutoSyncLeaderboard,
    refreshLeaderboardBoards, renderRecordsModal, onLeaderboardChange,
    isOpen: () => recordsOpen,
    getSyncEpoch: () => syncEpoch,
    destroy: invalidateSyncEpoch,
  };
}
