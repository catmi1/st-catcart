/**
 * Device-local JSON storage with schema validation, migration, debounced writes,
 * raw corruption backup, quota-safe flush, import/export, and cross-tab conflict detection.
 */

export const STORAGE_KEY = 'st_catcart_v1';
export const BACKUP_STORAGE_KEY = 'st_catcart_crash_backup_v1';
// Pre-CatCart key. Read-only fallback: existing saves are migrated to
// STORAGE_KEY on first load and the old key is deliberately left untouched.
export const LEGACY_STORAGE_KEY = 'st_pocket_arcade_v1';
export const SAVE_VERSION = 1;
export const MAX_IMPORT_BYTES = 1024 * 1024; // 1 MiB safety limit

export function createDefaultRoot() {
  return {
    version: SAVE_VERSION,
    updatedAt: 0,
    writerTabId: '',
    prefs: {
      fabVisible: true,
      fabPos: null,
      muted: false,
      lastGameId: null,
      leftHanded: false,
      autoCheckUpdate: true,
      replyNoticeEnabled: true,
      replyScrollTopEnabled: true,
      mahjongGuideDismissed: false,
      texasholdemGuideDismissed: false,
      catnestPetGuideSeen: false,
      monopolyGuideSeen: false,
      goTutorialDismissed: false,
      goAdvisor: true,
      goShowTerritory: false,
      goShowAtari: true,
      goConfirmTap: null,
      gomokuAdvisor: true,
      gomokuShowNumbers: false,
      gomokuConfirmTap: false,
      leaderboardEnabled: true,
      leaderboardNoticeDismissed: false,
      mahjongLandscape: false,
      spiderLandscape: false,
      catnestLandscape: false,
      theme: 'tavern',
      gameOrder: [],
      hiddenGames: [],
    },
    games: {},
  };
}

/**
 * Verifies value is pure JSON without functions/undefined/non-finite/non-plain objects
 * or circular references (shared DAG references are allowed).
 */
export function assertPureJson(value, label = 'state') {
  const stack = new Set();
  function walk(node, path) {
    if (node === null) return;
    const t = typeof node;
    if (t === 'boolean' || t === 'string') return;
    if (t === 'number') {
      if (!Number.isFinite(node)) {
        throw new Error(`${label} contains non-finite number at ${path}`);
      }
      return;
    }
    if (t === 'undefined' || t === 'function' || t === 'symbol' || t === 'bigint') {
      throw new Error(`${label} contains disallowed type "${t}" at ${path}`);
    }
    if (t === 'object') {
      if (stack.has(node)) {
        throw new Error(`${label} contains circular reference at ${path}`);
      }
      stack.add(node);
      try {
        if (Array.isArray(node)) {
          for (let i = 0; i < node.length; i += 1) {
            walk(node[i], `${path}[${i}]`);
          }
          return;
        }
        const proto = Object.getPrototypeOf(node);
        if (proto !== Object.prototype && proto !== null) {
          throw new Error(`${label} contains non-plain object (${proto?.constructor?.name || 'unknown'}) at ${path}`);
        }
        for (const [k, v] of Object.entries(node)) {
          walk(v, `${path}.${k}`);
        }
      } finally {
        stack.delete(node);
      }
    }
  }
  walk(value, '$');
  return true;
}

/** Keep only non-empty string ids, trim them and drop duplicates in stable order. */
export function sanitizeGameOrder(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const order = [];
  for (const value of raw) {
    if (typeof value !== 'string') continue;
    const id = value.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    order.push(id);
  }
  return order;
}

export function validateAndMigrateRoot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('存档格式无效：根节点必须是对象');
  }
  const version = Number(raw.version);
  if (!Number.isInteger(version) || version < 1 || version > SAVE_VERSION) {
    throw new Error(`不支持的存档版本：${String(raw.version)}`);
  }

  const base = createDefaultRoot();
  const prefs = raw.prefs && typeof raw.prefs === 'object' && !Array.isArray(raw.prefs) ? raw.prefs : {};
  base.updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0;
  base.writerTabId = typeof raw.writerTabId === 'string' ? raw.writerTabId : '';
  base.prefs = {
    fabVisible: typeof prefs.fabVisible === 'boolean' ? prefs.fabVisible : true,
    fabPos:
      prefs.fabPos &&
      typeof prefs.fabPos === 'object' &&
      Number.isFinite(Number(prefs.fabPos.x)) &&
      Number.isFinite(Number(prefs.fabPos.y))
        ? {
            x: Number(prefs.fabPos.x),
            y: Number(prefs.fabPos.y),
            ...(prefs.fabPos.side === 'left' || prefs.fabPos.side === 'right'
              ? { side: prefs.fabPos.side }
              : {}),
          }
        : null,
    muted: typeof prefs.muted === 'boolean' ? prefs.muted : false,
    lastGameId: typeof prefs.lastGameId === 'string' ? prefs.lastGameId : null,
    // The left-handed layout toggle was retired in v0.7.9. Old saves and
    // imported/remote snapshots may still carry leftHanded:true, which would
    // permanently reverse Mahjong's 碰/过 bar with no way to turn it off.
    // Force it off for every player instead of preserving the stale value.
    leftHanded: false,
    autoCheckUpdate: typeof prefs.autoCheckUpdate === 'boolean' ? prefs.autoCheckUpdate : true,
    replyNoticeEnabled: typeof prefs.replyNoticeEnabled === 'boolean' ? prefs.replyNoticeEnabled : true,
    replyScrollTopEnabled: typeof prefs.replyScrollTopEnabled === 'boolean' ? prefs.replyScrollTopEnabled : true,
    mahjongGuideDismissed: typeof prefs.mahjongGuideDismissed === 'boolean' ? prefs.mahjongGuideDismissed : false,
    texasholdemGuideDismissed: typeof prefs.texasholdemGuideDismissed === 'boolean' ? prefs.texasholdemGuideDismissed : false,
    catnestPetGuideSeen: typeof prefs.catnestPetGuideSeen === 'boolean' ? prefs.catnestPetGuideSeen : false,
    monopolyGuideSeen: prefs.monopolyGuideSeen === true,
    goTutorialDismissed: typeof prefs.goTutorialDismissed === 'boolean' ? prefs.goTutorialDismissed : false,
    goAdvisor: typeof prefs.goAdvisor === 'boolean' ? prefs.goAdvisor : true,
    goShowTerritory: typeof prefs.goShowTerritory === 'boolean' ? prefs.goShowTerritory : false,
    goShowAtari: typeof prefs.goShowAtari === 'boolean' ? prefs.goShowAtari : true,
    goConfirmTap: typeof prefs.goConfirmTap === 'boolean' ? prefs.goConfirmTap : null,
    gomokuAdvisor: typeof prefs.gomokuAdvisor === 'boolean' ? prefs.gomokuAdvisor : true,
    gomokuShowNumbers: typeof prefs.gomokuShowNumbers === 'boolean' ? prefs.gomokuShowNumbers : false,
    gomokuConfirmTap: typeof prefs.gomokuConfirmTap === 'boolean' ? prefs.gomokuConfirmTap : false,
    leaderboardEnabled: typeof prefs.leaderboardEnabled === 'boolean' ? prefs.leaderboardEnabled : true,
    leaderboardNoticeDismissed: typeof prefs.leaderboardNoticeDismissed === 'boolean' ? prefs.leaderboardNoticeDismissed : false,
    mahjongLandscape: typeof prefs.mahjongLandscape === 'boolean' ? prefs.mahjongLandscape : false,
    spiderLandscape: typeof prefs.spiderLandscape === 'boolean' ? prefs.spiderLandscape : false,
    catnestLandscape: typeof prefs.catnestLandscape === 'boolean' ? prefs.catnestLandscape : false,
    theme:
      prefs.theme === 'tavern' || prefs.theme === 'dark' || prefs.theme === 'light' || prefs.theme === 'auto'
        ? prefs.theme
        : 'tavern',
    gameOrder: sanitizeGameOrder(prefs.gameOrder),
    hiddenGames: sanitizeGameOrder(prefs.hiddenGames),
  };

  if (raw.games !== undefined) {
    if (!raw.games || typeof raw.games !== 'object' || Array.isArray(raw.games)) {
      throw new Error('存档格式无效：games 字段必须是对象');
    }
    const cleanGames = {};
    for (const [gameId, entry] of Object.entries(raw.games)) {
      if (typeof gameId !== 'string' || !gameId) continue;
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new Error(`存档格式无效：游戏 ${gameId} 数据损坏`);
      }
      assertPureJson(entry, `games.${gameId}`);
      cleanGames[gameId] = JSON.parse(JSON.stringify(entry));
    }
    base.games = cleanGames;
  }

  if (raw.records !== undefined) {
    if (!raw.records || typeof raw.records !== 'object' || Array.isArray(raw.records)) {
      throw new Error('存档格式无效：records 字段必须是对象');
    }
    assertPureJson(raw.records, 'records');
    base.records = JSON.parse(JSON.stringify(raw.records));
  }

  assertPureJson(base, 'root');
  return base;
}

export function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

export function createStorageManager({
  backend,
  debounceMs = 800,
  now = () => Date.now(),
  tabId = `tab_${Math.random().toString(36).slice(2, 10)}`,
  onConflict = null,
  onError = null,
  validateGameData = null,
} = {}) {
  // 部分隐私模式在访问 localStorage 属性时就抛错。让 load() 捕获并支持后续重试。
  const memory = createMemoryStorage();
  const getBackend = () => backend ?? globalThis.localStorage ?? memory;
  let root = createDefaultRoot();
  let dirty = false;
  let conflictLocked = false;
  let conflictRevision = 0;
  let corruptReadOnly = false;
  let readOnlyError = null;
  let corruptedRawText = null;
  let timer = null;
  let lastError = null;

  function assertValidGames(games, prefix = '导入失败') {
    if (typeof validateGameData !== 'function' || !games || typeof games !== 'object') return;
    for (const [gameId, entry] of Object.entries(games)) {
      let valid = false;
      try {
        valid = Boolean(validateGameData(gameId, entry));
      } catch (_) {
        valid = false;
      }
      if (!valid) {
        throw new Error(`${prefix}：游戏 ${gameId} 存档数据校验未通过`);
      }
    }
  }

  function safeWriteBackup(payload) {
    try {
      getBackend().setItem(BACKUP_STORAGE_KEY, JSON.stringify(payload));
      return true;
    } catch (_) {
      return false;
    }
  }

  function load() {
    let rawText = null;
    let sourceKey = STORAGE_KEY;
    let readThrew = false;
    try {
      try {
        rawText = getBackend().getItem(STORAGE_KEY);
        if (!rawText) {
          // One-time rename migration: read the pre-CatCart key, validate it, then
          // copy it to STORAGE_KEY. The legacy key is intentionally kept so a
          // rollback to the old build can still recover the same save.
          sourceKey = LEGACY_STORAGE_KEY;
          rawText = getBackend().getItem(LEGACY_STORAGE_KEY);
        }
      } catch (readErr) {
        readThrew = true;
        throw readErr;
      }
      if (!rawText) {
        corruptedRawText = null;
        corruptReadOnly = false;
        readOnlyError = null;
        root = createDefaultRoot();
        return root;
      }
      const parsed = JSON.parse(rawText);
      root = validateAndMigrateRoot(parsed);
      corruptedRawText = null;
      corruptReadOnly = false;
      readOnlyError = null;
      if (sourceKey === LEGACY_STORAGE_KEY) {
        try {
          getBackend().setItem(STORAGE_KEY, JSON.stringify(root));
        } catch (err) {
          // Migration still succeeded in memory; the next flush retries the write.
          dirty = true;
          console.warn('[CatCart] 旧存档迁移写入新键失败（将在下次落盘时重试）:', err);
        }
      }
      return root;
    } catch (err) {
      lastError = err;
      console.warn('[CatCart] 读取存档失败，尝试备份原始数据并重置默认存档:', err);
      if (readThrew) {
        corruptedRawText = null;
        corruptReadOnly = true;
        readOnlyError = err;
        console.warn('[CatCart] 底层读取存档抛异常，已进入只读保护模式防止覆盖原存档');
      } else if (typeof rawText === 'string' && rawText.length > 0) {
        const backedUp = safeWriteBackup({
          backedUpAt: now(),
          reason: `corrupted_load:${err?.message || err}`,
          rawText,
        });
        if (!backedUp) {
          corruptedRawText = rawText;
          corruptReadOnly = true;
          readOnlyError = err;
          console.warn('[CatCart] 坏档备份失败，已进入只读保护模式防止覆盖原存档');
        } else {
          corruptedRawText = null;
          corruptReadOnly = false;
          readOnlyError = null;
        }
      }
      root = createDefaultRoot();
      return root;
    }
  }

  function flush({ bypassConflictLock = false } = {}) {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (corruptReadOnly) {
      return false;
    }
    if (conflictLocked && !bypassConflictLock) {
      return false;
    }
    if (!dirty) return false;
    try {
      const nextUpdatedAt = Math.max(now(), (root.updatedAt || 0) + 1);
      const candidate = {
        ...root,
        updatedAt: nextUpdatedAt,
        writerTabId: tabId,
      };
      getBackend().setItem(STORAGE_KEY, JSON.stringify(candidate));
      root = candidate;
      dirty = false;
      lastError = null;
      return true;
    } catch (err) {
      // Keep dirty=true and never throw out of flush so pause/cleanup cannot be broken
      lastError = err;
      console.warn('[CatCart] 写入存档失败（保留未落盘状态）:', err);
      if (typeof onError === 'function') {
        try {
          onError(err);
        } catch (_) {}
      }
      return false;
    }
  }

  function scheduleWrite() {
    if (corruptReadOnly) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      return;
    }
    dirty = true;
    if (conflictLocked) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      return;
    }
    // Keep the first deadline. Continuous play can update faster than debounceMs.
    if (timer !== null) return;
    if (debounceMs <= 0) {
      flush();
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, debounceMs);
  }

  function getPrefs() {
    return { ...root.prefs };
  }

  function updatePrefs(patch) {
    const next = { ...(patch || {}) };
    if (Object.prototype.hasOwnProperty.call(next, 'gameOrder')) {
      next.gameOrder = sanitizeGameOrder(next.gameOrder);
    }
    const merged = { ...root.prefs, ...next };
    assertPureJson(merged, 'prefs');
    root.prefs = merged;
    scheduleWrite();
    return getPrefs();
  }

  function getGameData(gameId) {
    const data = root.games[gameId];
    return data ? JSON.parse(JSON.stringify(data)) : null;
  }

  function setGameData(gameId, data, { immediate = false } = {}) {
    if (corruptReadOnly) {
      return false;
    }
    if (data === null || data === undefined) {
      delete root.games[gameId];
    } else {
      assertPureJson(data, `games.${gameId}`);
      root.games[gameId] = JSON.parse(JSON.stringify(data));
    }
    if (immediate) {
      dirty = true;
      return flush();
    } else {
      scheduleWrite();
      return true;
    }
  }

  function hasGameSave(gameId) {
    const data = root.games[gameId];
    return Boolean(data && typeof data === 'object' && Object.keys(data).length > 0);
  }

  function getRecords() {
    return root.records ? JSON.parse(JSON.stringify(root.records)) : null;
  }

  function setRecords(data, { immediate = false } = {}) {
    if (corruptReadOnly) {
      return false;
    }
    if (data === null || data === undefined) {
      delete root.records;
    } else {
      assertPureJson(data, 'records');
      root.records = JSON.parse(JSON.stringify(data));
    }
    if (immediate) {
      dirty = true;
      return flush();
    } else {
      scheduleWrite();
      return true;
    }
  }

  function backupCrashSnapshot(reason = 'error') {
    const reasonText = String(reason || 'error');
    const slotKey = reasonText.split(':')[0] || 'default';
    const snapshotEntry = {
      backedUpAt: now(),
      reason: reasonText,
      root: JSON.parse(JSON.stringify(root)),
    };
    let bySlot = {};
    try {
      const prevRaw = getBackend().getItem(BACKUP_STORAGE_KEY);
      if (prevRaw) {
        const prevParsed = JSON.parse(prevRaw);
        if (prevParsed && typeof prevParsed === 'object' && !Array.isArray(prevParsed)) {
          if (prevParsed.bySlot && typeof prevParsed.bySlot === 'object' && !Array.isArray(prevParsed.bySlot)) {
            bySlot = { ...prevParsed.bySlot };
          } else if (prevParsed.reason && prevParsed.root) {
            const prevKey = String(prevParsed.reason).split(':')[0] || 'default';
            bySlot[prevKey] = {
              backedUpAt: prevParsed.backedUpAt || 0,
              reason: String(prevParsed.reason),
              root: prevParsed.root,
            };
          }
        }
      }
    } catch (_) {
      bySlot = {};
    }
    bySlot[slotKey] = snapshotEntry;
    const entries = Object.entries(bySlot)
      .sort((a, b) => (Number(b[1]?.backedUpAt) || 0) - (Number(a[1]?.backedUpAt) || 0))
      .slice(0, 4);
    const trimmedBySlot = Object.fromEntries(entries);
    if (safeWriteBackup({ ...snapshotEntry, bySlot: trimmedBySlot })) {
      return true;
    }
    // Quota fallback: write only the latest single snapshot if multi-slot backup exceeds quota
    return safeWriteBackup(snapshotEntry);
  }

  function exportJson() {
    flush();
    const copy = JSON.parse(JSON.stringify(root));
    copy.exportedAt = now();
    return JSON.stringify(copy);
  }

  function importJson(jsonText) {
    if (typeof jsonText !== 'string') {
      throw new Error('导入失败：内容不是文本');
    }
    const byteLen =
      typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(jsonText).length
        : jsonText.length;
    if (byteLen > MAX_IMPORT_BYTES) {
      throw new Error('导入失败：文件超过 1MB 上限');
    }
    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch (_) {
      throw new Error('导入失败：不是合法的 JSON 文件');
    }
    const validated = validateAndMigrateRoot(parsed);
    assertValidGames(validated.games, '导入失败');
    const prevRoot = root;
    const prevDirty = dirty;
    const prevLocked = conflictLocked;
    const prevCorruptReadOnly = corruptReadOnly;
    const prevReadOnlyError = readOnlyError;
    const prevCorruptedRawText = corruptedRawText;
    root = validated;
    dirty = true;
    conflictLocked = false;
    corruptReadOnly = false;
    readOnlyError = null;
    const ok = flush({ bypassConflictLock: true });
    if (!ok) {
      root = prevRoot;
      dirty = prevDirty;
      conflictLocked = prevLocked;
      corruptReadOnly = prevCorruptReadOnly;
      readOnlyError = prevReadOnlyError;
      corruptedRawText = prevCorruptedRawText;
      if (prevDirty && !prevLocked && !prevCorruptReadOnly && debounceMs > 0) {
        scheduleWrite();
      }
      throw new Error(`导入写入存储失败：${lastError?.message || '空间不足'}`);
    }
    corruptedRawText = null;
    return getSnapshot();
  }

  function getSnapshot() {
    return JSON.parse(JSON.stringify(root));
  }

  function handleStorageEvent(event) {
    if (!event || event.key !== STORAGE_KEY || typeof event.newValue !== 'string') return false;
    try {
      const incoming = validateAndMigrateRoot(JSON.parse(event.newValue));
      if (!incoming.writerTabId || incoming.writerTabId === tabId) return false;

      // 两个标签可能在同一毫秒写出不同存档。只忽略已接收过的同一写入。
      const simultaneous = incoming.updatedAt === root.updatedAt && incoming.writerTabId !== root.writerTabId;
      const incomingIsNewer = incoming.updatedAt > (root.updatedAt || 0) || simultaneous;
      // Ignore stale remote writes unless local has unsaved edits to reconcile
      if (!incomingIsNewer && !dirty) return false;

      // Freeze local backend writes while conflict is unresolved so newer remote save cannot be clobbered
      conflictLocked = true;
      const revision = ++conflictRevision;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }

      if (typeof onConflict === 'function') {
        onConflict({
          incoming,
          current: getSnapshot(),
          incomingIsNewer,
          localDirty: dirty,
          acceptIncoming: () => {
            if (!conflictLocked || revision !== conflictRevision) return false;
            assertValidGames(incoming.games, '同步存档失败');
            if (timer) {
              clearTimeout(timer);
              timer = null;
            }
            root = JSON.parse(JSON.stringify(incoming));
            dirty = false;
            conflictLocked = false;
            corruptReadOnly = false;
            readOnlyError = null;
            corruptedRawText = null;
            lastError = null;
            return true;
          },
          keepCurrent: ({ force = false } = {}) => {
            if (!conflictLocked || revision !== conflictRevision) return false;
            // Only overwrite a newer remote save when explicitly confirmed by caller
            if (incomingIsNewer && !force) return false;
            const prevUpdatedAt = root.updatedAt;
            const prevDirty = dirty;
            const prevLocked = conflictLocked;
            root.updatedAt = Math.max(now(), (incoming.updatedAt || 0) + 1, (prevUpdatedAt || 0) + 1);
            dirty = true;
            conflictLocked = false;
            const ok = flush({ bypassConflictLock: true });
            if (!ok) {
              root.updatedAt = prevUpdatedAt;
              dirty = prevDirty;
              conflictLocked = prevLocked;
              return false;
            }
            return true;
          },
        });
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function isDirty() {
    return dirty;
  }

  function isConflictLocked() {
    return conflictLocked;
  }

  function isCorruptReadOnly() {
    return corruptReadOnly;
  }

  function isReadOnly() {
    return corruptReadOnly;
  }

  function getReadOnlyError() {
    return readOnlyError;
  }

  function getCorruptedRawSave() {
    return corruptedRawText;
  }

  function exportCorruptedRawSave() {
    return corruptedRawText;
  }

  function getLastError() {
    return lastError;
  }

  function dispose() {
    flush();
  }

  load();

  return {
    tabId,
    load,
    flush,
    dispose,
    isDirty,
    isConflictLocked,
    isCorruptReadOnly,
    isReadOnly,
    getReadOnlyError,
    getCorruptedRawSave,
    exportCorruptedRawSave,
    getLastError,
    getPrefs,
    updatePrefs,
    getGameData,
    setGameData,
    hasGameSave,
    getRecords,
    setRecords,
    backupCrashSnapshot,
    exportJson,
    importJson,
    getSnapshot,
    handleStorageEvent,
  };
}
