/**
 * 《猫窝物语》卡带控制器 (Cartridge Controller)
 * - 动态透传 import.meta.url query 后缀，支持热更新防缓存
 * - 负责存档校验/坏档备份、15s 实时时钟调度、横屏切换、事件委托与 __test 钩子
 */

const query = new URL(import.meta.url).search;
const engineMod = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const uiMod = await import(new URL(`./ui.js${query}`, import.meta.url).href);

const {
  DATA,
  EXPEDITION,
  createInitialCatnestState,
  isValidCatnestState,
  advanceCatnestTime,
  dispatchCatnestCommand,
  getAvailableInventory,
  MAX_GOLD_INPUT = 1_000_000_000,
  MAX_RESERVE_KEEP = 1_000_000,
} = engineMod;

const {
  CROPS,
  AQUATICS,
  ANIMALS,
  RECIPES,
  PET_TALENTS,
  SAVE_VERSION,
} = DATA;

const { recommendExpeditionTeam } = EXPEDITION;

const {
  createDefaultUiState,
  renderMarkup,
} = uiMod;

export const TICK_INTERVAL_MS = 15000;

function findByAttr(rootNode, attr, val) {
  if (!rootNode || !val) return null;
  if (typeof rootNode.querySelector === 'function') {
    try {
      const escaped = String(val).replace(/["\\]/g, '\\$&');
      const hit = rootNode.querySelector(`[${attr}="${escaped}"]`);
      if (hit) return hit;
    } catch (_) {}
  }
  const stack = [...(rootNode.children || [])];
  while (stack.length > 0) {
    const node = stack.shift();
    if (node?.nodeType === 1) {
      if (node.getAttribute?.(attr) === val) return node;
      if (Array.isArray(node.children) && node.children.length > 0) {
        stack.push(...node.children);
      }
    }
  }
  return null;
}

function pickAction(target) {
  let node = target;
  while (node && node.nodeType === 1) {
    if (node.dataset?.act !== undefined) return node;
    if (typeof node.getAttribute === 'function' && node.getAttribute('data-act') !== null) return node;
    node = node.parentNode;
  }
  if (typeof target?.closest === 'function') {
    try {
      const found = target.closest('[data-act]');
      if (found) return found;
    } catch (_) {}
  }
  return target?.dataset?.act !== undefined ? target : null;
}

export const catnestGame = {
  id: 'catnest',
  name: '猫窝物语',
  icon: '🌾',
  subtitle: '纯文字慢节奏庄园 · 种养烹探 · 咪芽养成',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidCatnestState,

  mount(ctx) {
    let virtualNowMs = null;
    const now = () => (virtualNowMs !== null ? virtualNowMs : Date.now());

    function classifyInvalidSave(raw) {
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'v' in raw && raw.v !== SAVE_VERSION) {
        return 'unsupported_version';
      }
      return 'invalid_save';
    }

    function attemptLoadSave({ retry = false } = {}) {
      if (retry && typeof ctx.storage.load === 'function') {
        try {
          ctx.storage.load();
        } catch (_) {}
      }

      if (ctx.storage.isReadOnly?.() || ctx.storage.isCorruptReadOnly?.()) {
        const roErr = ctx.storage.getReadOnlyError?.() ?? ctx.storage.getLastError?.();
        const detail = roErr
          ? `底层读取存档异常（${roErr?.message || roErr}），已进入只读保护模式防止覆盖原存档。`
          : '检测到底层存储处于只读保护模式，已冻结写入以防止覆盖原存档。';
        return {
          status: 'storage_read_error',
          readOnly: true,
          backedUp: false,
          detail,
          state: createInitialCatnestState({ seed: Date.now(), nowMs: now() }),
        };
      }

      let saved = null;
      let readFailed = false;
      let readError = null;
      try {
        saved = ctx.storage.getGameData('catnest');
      } catch (err) {
        readFailed = true;
        readError = err;
      }

      if (readFailed) {
        let backedUp = false;
        try {
          backedUp = Boolean(ctx.storage.backupCrashSnapshot?.('catnest:storage_read_error'));
        } catch (_) {
          backedUp = false;
        }
        const errMsg = readError && typeof readError === 'object' && 'message' in readError
          ? readError.message
          : String(readError);
        return {
          status: 'storage_read_error',
          readOnly: true,
          backedUp,
          detail: `读取存档发生异常（${errMsg}），已进入只读保护模式防止覆盖原存档。`,
          state: createInitialCatnestState({ seed: Date.now(), nowMs: now() }),
        };
      }

      if (saved === null || saved === undefined) {
        return {
          status: 'empty',
          readOnly: false,
          backedUp: false,
          state: createInitialCatnestState({ nowMs: now() }),
        };
      }

      if (isValidCatnestState(saved)) {
        return {
          status: 'valid',
          readOnly: false,
          backedUp: false,
          state: saved,
        };
      }

      const reason = classifyInvalidSave(saved);
      let backedUp = false;
      try {
        backedUp = Boolean(ctx.storage.backupCrashSnapshot?.(`catnest:${reason}`));
      } catch (_) {
        backedUp = false;
      }

      if (!backedUp) {
        return {
          status: reason,
          readOnly: true,
          backedUp: false,
          detail: reason === 'unsupported_version'
            ? `存档版本（v=${saved?.v}）不受支持且备份失败，已进入只读保护模式，未覆盖原存档。`
            : '检测到损坏的猫窝物语存档且备份失败，已进入只读保护模式，未覆盖原存档。',
          state: createInitialCatnestState({ seed: Date.now(), nowMs: now() }),
        };
      }

      return {
        status: `${reason}_backed_up`,
        readOnly: false,
        backedUp: true,
        reason,
        state: createInitialCatnestState({ seed: Date.now(), nowMs: now() }),
      };
    }

    const uiState = createDefaultUiState();
    uiState.landscape = Boolean(ctx.getPrefs?.()?.catnestLandscape);

    const loadRes = attemptLoadSave();
    let readOnlyProtected = loadRes.readOnly;
    let state = loadRes.state;

    if (loadRes.status === 'storage_read_error' || loadRes.readOnly) {
      uiState.readOnlyAlert = {
        reason: loadRes.status,
        backedUp: loadRes.backedUp,
        detail: loadRes.detail,
        exportHint: null,
      };
      ctx.toast?.('存档读取受限，已进入只读保护模式（未覆盖原存档）', 'warning');
    } else if (loadRes.backedUp) {
      ctx.toast?.(
        loadRes.reason === 'unsupported_version'
          ? '检测到不兼容版本的猫窝物语存档，已自动备份并开启新庄园'
          : '检测到损坏的猫窝物语存档，已自动备份并开启新庄园',
        'warning',
      );
      try {
        ctx.storage.setGameData('catnest', state, { immediate: true });
      } catch (_) {}
    } else if (loadRes.status === 'empty') {
      try {
        ctx.storage.setGameData('catnest', state);
      } catch (_) {}
    }

    // 非只读保护时，挂载立即执行离线时间推进，若有未读简报则自动弹出
    if (!readOnlyProtected) {
      state = advanceCatnestTime(state, now());
      if (state.pendingBrief) {
        uiState.modal = 'brief';
      }
    }

    let disposed = false;
    let paused = false;
    let tickTimerId = null;
    let isComposing = false;
    let pendingTickRender = false;

    const root = document.createElement('div');
    root.className = 'spa-cn-host';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('猫窝物语');
    } catch (_) {
      /* optional shell capability */
    }

    function persist(immediate = false) {
      if (readOnlyProtected) return;
      try {
        ctx.storage.setGameData('catnest', state, { immediate });
      } catch (_) {}
    }

    persist(false);

    function clearTickTimer() {
      if (tickTimerId !== null) {
        try {
          ctx.scheduler.cancel(tickTimerId);
        } catch (_) {}
        tickTimerId = null;
      }
    }

    function armTickTimer() {
      if (disposed || paused) {
        clearTickTimer();
        return;
      }
      if (tickTimerId !== null) return;
      tickTimerId = ctx.scheduler.schedule(
        () => {
          tickTimerId = null;
          if (disposed || paused) return;
          if (!readOnlyProtected) {
            const prevBrief = state.pendingBrief;
            state = advanceCatnestTime(state, now());
            if (!prevBrief && state.pendingBrief && !uiState.modal) {
              uiState.modal = 'brief';
            }
            persist(false);
          }
          if (isComposing) {
            pendingTickRender = true;
          } else {
            render(true);
          }
          armTickTimer();
        },
        TICK_INTERVAL_MS,
        'catnest-tick',
      );
    }

    function syncRootFlags() {
      root.classList?.toggle?.('is-landscape', Boolean(uiState.landscape));
    }

    function captureInputDraft(el) {
      if (!el) return;
      const inputName = el.dataset?.input || el.getAttribute?.('data-input');
      if (!inputName || !('value' in el)) return;
      const val = String(el.value ?? '');
      if (inputName === 'wh-search') uiState.whSearch = val;
      else if (inputName === 'pet-rename') uiState.petRenameText = val;
      else if (inputName === 'animal-rename') {
        const uid = el.dataset?.uid || el.getAttribute?.('data-uid');
        if (uid) uiState.animalRenameMap[uid] = val;
      } else if (inputName === 'wh-keep-amount') {
        const itemId = el.dataset?.id || el.getAttribute?.('data-id') || uiState.whSelectedItemId;
        if (itemId) uiState.reserveDraftByItem[itemId] = val;
      } else if (inputName === 'ranch-daily-spend') {
        const spId = el.dataset?.speciesId || el.getAttribute?.('data-species-id') || uiState.ranchRuleSpecies || 'chicken';
        uiState.ranchDailySpendDraftBySpecies[spId] = val;
      } else if (inputName === 'ranch-min-reserve') {
        const spId = el.dataset?.speciesId || el.getAttribute?.('data-species-id') || uiState.ranchRuleSpecies || 'chicken';
        uiState.ranchMinReserveDraftBySpecies[spId] = val;
      }
    }

    function render(preserveFocus = false) {
      if (disposed) return;
      syncRootFlags();

      const scrollSelectors = ['.cn-main', '.cn-col-left', '.cn-col-right', '.cn-modal-body'];
      const savedScrolls = {};
      if (typeof root.querySelector === 'function') {
        for (const sel of scrollSelectors) {
          try {
            const node = root.querySelector(sel);
            if (node && typeof node.scrollTop === 'number') {
              savedScrolls[sel] = node.scrollTop;
            }
          } catch (_) {}
        }
      }

      let activeFieldKey = null;
      let activeInputName = null;
      let selStart = null;
      let selEnd = null;
      let draftVal;
      if (typeof document !== 'undefined' && document.activeElement) {
        const active = document.activeElement;
        const inRoot = typeof root.contains === 'function'
          ? root.contains(active)
          : Boolean(active?.dataset?.fieldKey || active?.dataset?.input || active?.getAttribute?.('data-field-key') || active?.getAttribute?.('data-input'));
        if (inRoot) {
          activeFieldKey = active.getAttribute?.('data-field-key') || active.dataset?.fieldKey || null;
          activeInputName = active.getAttribute?.('data-input') || active.dataset?.input || null;
          if (preserveFocus) {
            captureInputDraft(active);
            selStart = typeof active.selectionStart === 'number' ? active.selectionStart : null;
            selEnd = typeof active.selectionEnd === 'number' ? active.selectionEnd : null;
            if ('value' in active && active.type !== 'checkbox') {
              draftVal = active.value;
            }
          }
        }
      }

      root.innerHTML = renderMarkup(state, uiState, now());

      if (typeof root.querySelector === 'function') {
        for (const [sel, top] of Object.entries(savedScrolls)) {
          try {
            const node = root.querySelector(sel);
            if (node && typeof node.scrollTop === 'number') {
              node.scrollTop = top;
            }
          } catch (_) {}
        }
      }

      if (preserveFocus && (activeFieldKey || activeInputName)) {
        try {
          const el = (activeFieldKey && findByAttr(root, 'data-field-key', activeFieldKey))
            || (activeInputName && findByAttr(root, 'data-input', activeInputName));
          if (el) {
            if (draftVal !== undefined && 'value' in el && el.type !== 'checkbox') {
              el.value = draftVal;
            }
            if (typeof el.focus === 'function') el.focus();
            if (selStart !== null && typeof el.setSelectionRange === 'function') {
              el.setSelectionRange(selStart, selEnd ?? selStart);
            }
          }
        } catch (_) {}
      }
    }

    function runCommand(command, options = {}) {
      if (disposed) return { ok: false, reason: 'disposed' };
      if (readOnlyProtected) {
        const msg = '只读保护模式下禁止写入，请先重试读取或确认清空重开';
        if (!options.silent) ctx.toast?.(msg, 'warning');
        render();
        return { ok: false, reason: msg };
      }
      const cmdNow = Number.isFinite(options.nowMs) ? options.nowMs : now();
      const result = dispatchCatnestCommand(state, command, cmdNow);
      state = result.state;
      if (result.ok) {
        if (result.message && !options.silent) {
          ctx.toast?.(result.message, 'info');
        }
        persist(Boolean(options.immediate));
      } else if (result.reason && !options.silent) {
        ctx.toast?.(result.reason, 'warning');
      }
      render();
      return result;
    }

    function sanitizeExpeditionSelection() {
      const idleSet = new Set(
        (state.pets || [])
          .filter((p) => p.status === 'idle' && !p.sick && (p.stamina ?? 0) >= 25)
          .map((p) => p.uid),
      );
      uiState.expPetIds = [...new Set(uiState.expPetIds || [])]
        .filter((id) => idleSet.has(id))
        .slice(0, 3);

      const busyEqUids = new Set();
      for (const actExp of state.expeditions?.active || []) {
        for (const u of actExp.equipmentUids || []) busyEqUids.add(u);
      }
      const freeUsedSet = new Set(
        (state.usedEquipment || [])
          .filter((e) => !e.inUse && !busyEqUids.has(e.uid) && e.durability > 0)
          .map((e) => e.uid),
      );
      const nextEq = [];
      const invCounts = {};
      for (const ref of [...new Set(uiState.expEquipmentUids || [])]) {
        if (nextEq.length >= 2) break;
        const sRef = String(ref);
        if (sRef.startsWith('inv:')) {
          const itemId = sRef.slice(4);
          const avail = getAvailableInventory(state, itemId);
          if ((invCounts[itemId] || 0) < avail) {
            invCounts[itemId] = (invCounts[itemId] || 0) + 1;
            nextEq.push(sRef);
          }
        } else if (freeUsedSet.has(sRef)) {
          nextEq.push(sRef);
        }
      }
      uiState.expEquipmentUids = nextEq;

      uiState.expSupplies = [...new Set(uiState.expSupplies || [])]
        .filter((id) => getAvailableInventory(state, id) > 0)
        .slice(0, 2);
    }

    function syncSecondTalentDefault(petUid) {
      const pet = (state.pets || []).find((p) => p.uid === petUid);
      if (!pet) return;
      const available = Object.values(PET_TALENTS).filter((t) => !(pet.talents || []).includes(t.id));
      if (!available.some((t) => t.id === uiState.petSecondTalentId)) {
        uiState.petSecondTalentId = available[0]?.id || '';
      }
    }

    function toggleLandscape() {
      const next = !uiState.landscape;
      uiState.landscape = next;
      if (typeof ctx.setLandscape === 'function') {
        ctx.setLandscape(next);
      } else {
        try {
          ctx.storage.updatePrefs?.({ catnestLandscape: next });
        } catch (_) {}
      }
      render();
      return next;
    }

    function jumpToAlert(kind) {
      uiState.modal = null;
      if (kind.startsWith('plot_')) {
        uiState.tab = 'farm';
      } else if (kind.startsWith('animal_')) {
        uiState.tab = 'ranch';
        uiState.ranchSubtab = 'ranch';
      } else if (kind.startsWith('pond_')) {
        uiState.tab = 'ranch';
        uiState.ranchSubtab = 'pond';
      } else if (kind.startsWith('stove_')) {
        uiState.tab = 'restaurant';
      } else if (kind.startsWith('pet_')) {
        uiState.tab = 'pets';
        uiState.petSubtab = 'list';
      }
      render();
    }

    function runExpansionById(expandId) {
      if (expandId === 'plot' || expandId === 'stove' || expandId === 'showcase' || expandId === 'ranch') {
        return runCommand({ type: 'expand_facility', target: expandId }, { immediate: true });
      }
      if (expandId === 'trough') return runCommand({ type: 'upgrade_feed_trough' }, { immediate: true });
      if (expandId === 'inbox') return runCommand({ type: 'upgrade_insect_box' }, { immediate: true });
      if (expandId.startsWith('pond_u_')) {
        return runCommand({ type: 'unlock_pond_pool', poolId: expandId.slice(7) }, { immediate: true });
      }
      if (expandId.startsWith('pond_s_')) {
        return runCommand({ type: 'expand_pond_slot', poolId: expandId.slice(7) }, { immediate: true });
      }
      if (expandId.startsWith('proc_')) {
        return runCommand({ type: 'expand_facility', target: expandId }, { immediate: true });
      }
      return null;
    }

    function handleRenamePet(petUid) {
      if (readOnlyProtected) {
        ctx.toast?.('只读保护模式下禁止修改', 'warning');
        return;
      }
      const nextName = String(uiState.petRenameText || '').trim().slice(0, 14);
      if (!nextName) {
        ctx.toast?.('请输入有效名字', 'warning');
        return;
      }
      state = advanceCatnestTime(state, now());
      const pet = state.pets.find((p) => p.uid === petUid);
      if (!pet) return;
      pet.name = nextName;
      uiState.petRenameText = '';
      persist(true);
      ctx.toast?.(`已改名为「${nextName}」`, 'info');
      render();
    }

    function handleRenameAnimal(animalUid) {
      if (readOnlyProtected) {
        ctx.toast?.('只读保护模式下禁止修改', 'warning');
        return;
      }
      const nextName = String(uiState.animalRenameMap?.[animalUid] || '').trim().slice(0, 14);
      if (!nextName) {
        ctx.toast?.('请输入有效名称', 'warning');
        return;
      }
      state = advanceCatnestTime(state, now());
      const animal = state.animals.find((a) => a.uid === animalUid);
      if (!animal) return;
      animal.name = nextName;
      persist(true);
      ctx.toast?.(`已改名为「${nextName}」`, 'info');
      render();
    }

    function onClick(ev) {
      if (disposed || paused) return;
      const target = ev?.target;
      const action = pickAction(target);
      if (!action || action.disabled) return;
      const ds = action.dataset || {};
      const act = ds.act;

      if (act === 'close-modal-backdrop') {
        if (target === action) {
          uiState.modal = null;
          uiState.restartArmed = false;
          render();
        }
        return;
      }

      switch (act) {
        // 顶部 HUD 与弹窗
        case 'open-modal':
          uiState.modal = uiState.modal === ds.modal ? null : (ds.modal || null);
          uiState.restartArmed = false;
          render();
          break;
        case 'close-modal':
          uiState.modal = null;
          uiState.restartArmed = false;
          render();
          break;
        case 'jump-alert':
          jumpToAlert(ds.kind || '');
          break;
        case 'apply-safe-brief':
          uiState.modal = null;
          runCommand({ type: 'apply_safe_brief' }, { immediate: true });
          break;
        case 'dismiss-brief':
          uiState.modal = null;
          runCommand({ type: 'dismiss_brief' }, { immediate: true, silent: true });
          break;
        case 'view-brief-hazards': {
          const alerts = engineMod.getPendingAlerts(state, now());
          if (alerts.length > 0) jumpToAlert(alerts[0].kind);
          else {
            uiState.modal = null;
            render();
          }
          break;
        }
        case 'toggle-brief-full':
          uiState.briefExpanded = !uiState.briefExpanded;
          render();
          break;
        case 'set-codex-tab':
          uiState.codexTab = ds.tab || 'crops';
          render();
          break;
        case 'toggle-landscape':
          toggleLandscape();
          break;
        case 'do-chore':
          runCommand({ type: 'do_chore', choreId: ds.id }, { immediate: true });
          break;
        case 'claim-emergency-seeds':
          runCommand({ type: 'claim_emergency_seeds' }, { immediate: true });
          break;
        case 'arm-restart':
          uiState.restartArmed = true;
          render();
          break;
        case 'cancel-restart':
          uiState.restartArmed = false;
          render();
          break;
        case 'confirm-restart':
          if (ctx.storage.isReadOnly?.() || ctx.storage.isCorruptReadOnly?.()) {
            uiState.restartArmed = false;
            readOnlyProtected = true;
            if (!uiState.readOnlyAlert) {
              uiState.readOnlyAlert = { reason: 'storage_read_error', backedUp: false, detail: '底层存储仍处于只读保护模式，无法写入新存档。', exportHint: null };
            }
            uiState.readOnlyAlert.exportHint = '底层存储仍处于只读保护，无法写入新庄园；请先通过顶部壳层「设置 → 导出/重置存档」或在存储恢复后再点「重试读取」。';
            ctx.toast?.('底层存储仍为只读保护，无法覆盖重开', 'warning');
            render();
            break;
          }
          uiState.restartArmed = false;
          uiState.readOnlyAlert = null;
          uiState.readOnlyResetArmed = false;
          readOnlyProtected = false;
          uiState.modal = null;
          state = createInitialCatnestState({ seed: Date.now(), nowMs: now() });
          persist(true);
          ctx.toast?.('已重新开启新庄园', 'info');
          render();
          break;

        // 只读保护恢复操作
        case 'retry-load-save': {
          const retryRes = attemptLoadSave({ retry: true });
          const canUnlock = !retryRes.readOnly
            && retryRes.status !== 'storage_read_error'
            && (retryRes.status === 'valid' || retryRes.status === 'empty' || retryRes.backedUp);
          if (canUnlock) {
            readOnlyProtected = false;
            uiState.readOnlyAlert = null;
            uiState.readOnlyResetArmed = false;
            state = retryRes.status === 'valid' ? advanceCatnestTime(retryRes.state, now()) : retryRes.state;
            if (state.pendingBrief) uiState.modal = 'brief';
            persist(retryRes.backedUp || retryRes.status === 'empty');
            ctx.toast?.(
              retryRes.status === 'valid'
                ? '已重新读取并恢复庄园存档'
                : (retryRes.backedUp ? '已自动备份损坏存档并开启新庄园' : '已开启新庄园'),
              'info',
            );
          } else {
            readOnlyProtected = true;
            uiState.readOnlyAlert = {
              reason: retryRes.status,
              backedUp: retryRes.backedUp,
              detail: retryRes.detail,
              exportHint: uiState.readOnlyAlert?.exportHint || null,
            };
            ctx.toast?.('存档仍异常，继续保持只读保护模式', 'warning');
          }
          render();
          break;
        }
        case 'export-corrupt-hint': {
          let rawLen = 0;
          try {
            const raw = ctx.storage.exportCorruptedRawSave?.() ?? ctx.storage.getCorruptedRawSave?.();
            if (typeof raw === 'string') rawLen = raw.length;
          } catch (_) {}
          if (!uiState.readOnlyAlert) {
            uiState.readOnlyAlert = { reason: 'invalid_save', backedUp: false, detail: '', exportHint: '' };
          }
          uiState.readOnlyAlert.exportHint = rawLen > 0
            ? `已检测到原始损坏存档文本（约 ${rawLen} 字符），请点击顶部壳层「设置 → 导出存档」保存备份后再清空重开。`
            : '请打开顶部壳层「设置 → 导出存档」或检查浏览器本地存储，确认备份后再清空重开。';
          render();
          break;
        }
        case 'arm-readonly-reset':
          uiState.readOnlyResetArmed = true;
          render();
          break;
        case 'cancel-readonly-reset':
          uiState.readOnlyResetArmed = false;
          render();
          break;
        case 'confirm-readonly-reset':
          if (ctx.storage.isReadOnly?.() || ctx.storage.isCorruptReadOnly?.()) {
            uiState.readOnlyResetArmed = false;
            readOnlyProtected = true;
            if (!uiState.readOnlyAlert) {
              uiState.readOnlyAlert = { reason: 'storage_read_error', backedUp: false, detail: '底层存储仍处于只读保护模式，无法写入新存档。', exportHint: null };
            }
            uiState.readOnlyAlert.exportHint = '底层存储仍处于只读保护，无法写入新庄园；请先通过顶部壳层「设置 → 导出/重置存档」或在存储恢复后再点「重试读取」。';
            ctx.toast?.('底层存储仍为只读保护，无法清空重开', 'warning');
            render();
            break;
          }
          readOnlyProtected = false;
          uiState.readOnlyAlert = null;
          uiState.readOnlyResetArmed = false;
          state = createInitialCatnestState({ seed: Date.now(), nowMs: now() });
          persist(true);
          ctx.toast?.('已确认清空并开启新庄园', 'info');
          render();
          break;

        // 委托
        case 'deliver-commission': {
          const res = runCommand({ type: 'deliver_commission', commissionId: ds.id }, { immediate: true });
          if (res?.ok) {
            uiState.guideStep5Done = true;
            render();
          }
          break;
        }
        case 'reroll-commission':
          runCommand({ type: 'reroll_commission', commissionId: ds.id }, { immediate: true });
          break;

        // 新手引导条与底部导航
        case 'dismiss-guide':
          uiState.guideDismissed = true;
          render();
          break;
        case 'jump-guide':
          uiState.tab = ds.tab || 'farm';
          if (uiState.tab === 'pets') uiState.visitedPets = true;
          if (ds.shopCat) {
            uiState.shopCat = ds.shopCat;
            uiState.shopSelectedId = null;
          }
          render();
          break;
        case 'switch-tab':
          uiState.tab = ds.tab || 'farm';
          if (uiState.tab === 'pets') uiState.visitedPets = true;
          if (ds.shopCat) {
            uiState.shopCat = ds.shopCat;
            uiState.shopSelectedId = null;
          }
          render();
          break;
        case 'toggle-expand':
          if (ds.key) {
            uiState.expanded[ds.key] = !uiState.expanded[ds.key];
            render();
          }
          break;

        // 菜园
        case 'set-farm-filter':
          uiState.farmFilter = ds.filter || 'all';
          render();
          break;
        case 'select-farm-plot':
          uiState.farmPlotId = Number(ds.plotId);
          render();
          break;
        case 'select-farm-crop': {
          const cropId = String(ds.cropId || 'wheat');
          uiState.farmCropId = cropId;
          const crop = CROPS[cropId];
          if (crop) uiState.farmBatchHours = crop.batches[0] || crop.baseHours;
          render();
          break;
        }
        case 'toggle-farm-all-crops':
          uiState.farmAllCropsOpen = !uiState.farmAllCropsOpen;
          render();
          break;
        case 'toggle-farm-advanced':
          uiState.farmAdvancedOpen = !uiState.farmAdvancedOpen;
          render();
          break;
        case 'select-farm-fert':
          uiState.farmFertId = String(ds.fertId || '');
          render();
          break;
        case 'set-farm-batch':
          uiState.farmBatchHours = Number(ds.hours) || 1;
          render();
          break;
        case 'plant-selected': {
          const empty = state.plots.find((p) => p.status === 'empty' && p.id === uiState.farmPlotId)
            || state.plots.find((p) => p.status === 'empty');
          if (!empty) {
            ctx.toast?.('暂无空闲土地', 'warning');
            break;
          }
          runCommand({
            type: 'plant_crop',
            plotId: empty.id,
            cropId: uiState.farmCropId,
            batchHours: uiState.farmBatchHours,
            fertilizerId: uiState.farmFertId || null,
            antiBug: uiState.farmAntiBug,
            autoRepeat: uiState.farmAutoRepeat,
          });
          break;
        }
        case 'plant-all-empty': {
          if (readOnlyProtected) {
            ctx.toast?.('只读保护模式下禁止写入，请先重试读取或确认清空重开', 'warning');
            break;
          }
          const empties = state.plots.filter((p) => p.status === 'empty');
          let planted = 0;
          for (const p of empties) {
            const res = dispatchCatnestCommand(state, {
              type: 'plant_crop',
              plotId: p.id,
              cropId: uiState.farmCropId,
              batchHours: uiState.farmBatchHours,
              fertilizerId: uiState.farmFertId || null,
              antiBug: uiState.farmAntiBug,
              autoRepeat: uiState.farmAutoRepeat,
            }, now());
            if (!res.ok) break;
            state = res.state;
            planted += 1;
          }
          if (planted > 0) {
            persist(false);
            ctx.toast?.(`已批量播种 ${planted} 块土地`, 'info');
          } else {
            ctx.toast?.('种子不足或无空闲土地', 'warning');
          }
          render();
          break;
        }
        case 'harvest-all-plots':
          runCommand({ type: 'harvest_all_plots', replant: false });
          break;
        case 'harvest-all-replant':
          runCommand({ type: 'harvest_all_plots', replant: true });
          break;
        case 'care-all-plots': {
          if (readOnlyProtected) {
            ctx.toast?.('只读保护模式下禁止写入，请先重试读取或确认清空重开', 'warning');
            break;
          }
          const r1 = dispatchCatnestCommand(state, { type: 'water_all_plots' }, now());
          state = r1.state;
          const r2 = dispatchCatnestCommand(state, { type: 'debug_all_plots' }, now());
          state = r2.state;
          persist(false);
          ctx.toast?.('已完成全部浇水与除虫', 'info');
          render();
          break;
        }
        case 'water-plot':
          runCommand({ type: 'water_plot', plotId: Number(ds.plotId) });
          break;
        case 'debug-plot':
          runCommand({ type: 'debug_plot', plotId: Number(ds.plotId) });
          break;
        case 'harvest-plot':
          runCommand({ type: 'harvest_plot', plotId: Number(ds.plotId), replant: ds.replant === '1' });
          break;
        case 'clear-withered-plot':
          runCommand({ type: 'clear_withered_plot', plotId: Number(ds.plotId) });
          break;
        case 'toggle-plot-repeat':
          runCommand({ type: 'set_plot_auto_repeat', plotId: Number(ds.plotId), autoRepeat: ds.val === '1' });
          break;

        // 牧场 & 鱼塘
        case 'set-ranch-subtab':
          uiState.ranchSubtab = ds.sub === 'pond' ? 'pond' : 'ranch';
          render();
          break;
        case 'toggle-ranch-trough':
          uiState.ranchTroughOpen = !uiState.ranchTroughOpen;
          render();
          break;
        case 'select-ranch-rule-species':
          uiState.ranchRuleSpecies = ds.speciesId || 'chicken';
          render();
          break;
        case 'collect-species-animals': {
          if (readOnlyProtected) {
            ctx.toast?.('只读保护模式下禁止写入，请先重试读取或确认清空重开', 'warning');
            break;
          }
          const spId = ds.speciesId;
          const targets = (state.animals || []).filter((a) => a.speciesId === spId);
          let collectedCount = 0;
          for (const a of targets) {
            const pend = (a.pendingProducts?.normal || 0) + (a.pendingProducts?.fine || 0) + (a.pendingProducts?.prime || 0);
            if (pend <= 0) continue;
            const res = dispatchCatnestCommand(state, { type: 'collect_animal', animalUid: a.uid }, now());
            if (res.ok) {
              state = res.state;
              collectedCount += 1;
            }
          }
          if (collectedCount > 0) {
            persist(false);
            ctx.toast?.('已收取该物种产物', 'info');
          } else {
            ctx.toast?.('当前暂无待收产物', 'warning');
          }
          render();
          break;
        }
        case 'feed-species-animals': {
          if (readOnlyProtected) {
            ctx.toast?.('只读保护模式下禁止写入，请先重试读取或确认清空重开', 'warning');
            break;
          }
          const spId = ds.speciesId;
          const targets = (state.animals || []).filter((a) => a.speciesId === spId);
          let fedCount = 0;
          let lastReason = '';
          for (const a of targets) {
            const res = dispatchCatnestCommand(state, { type: 'feed_animal', animalUid: a.uid }, now());
            if (res.ok) {
              state = res.state;
              fedCount += 1;
            } else if (res.reason) {
              lastReason = res.reason;
            }
          }
          if (fedCount > 0) {
            persist(false);
            ctx.toast?.(`已喂食 ${fedCount} 只动物`, 'info');
          } else if (lastReason) {
            ctx.toast?.(lastReason, 'warning');
          }
          render();
          break;
        }
        case 'collect-all-animals':
          runCommand({ type: 'collect_all_animals' });
          break;
        case 'feed-all-animals':
          runCommand({ type: 'feed_all_animals' });
          break;
        case 'clean-all-animals':
          runCommand({ type: 'clean_all_animals' });
          break;
        case 'collect-insect-box':
          runCommand({ type: 'collect_insect_box' });
          break;
        case 'upgrade-insect-box':
          runCommand({ type: 'upgrade_insect_box' }, { immediate: true });
          break;
        case 'upgrade-feed-trough':
          runCommand({ type: 'upgrade_feed_trough' }, { immediate: true });
          break;
        case 'feed-animal':
          runCommand({ type: 'feed_animal', animalUid: ds.uid });
          break;
        case 'clean-animal':
          runCommand({ type: 'clean_animal', animalUid: ds.uid });
          break;
        case 'collect-animal':
          runCommand({ type: 'collect_animal', animalUid: ds.uid });
          break;
        case 'heal-animal':
          runCommand({ type: 'heal_animal', animalUid: ds.uid });
          break;
        case 'retire-animal':
          runCommand({ type: 'retire_animal', animalUid: ds.uid }, { immediate: true });
          break;
        case 'rename-animal':
          handleRenameAnimal(ds.uid);
          break;
        case 'unlock-pond':
          runCommand({ type: 'unlock_pond_pool', poolId: ds.poolId }, { immediate: true });
          break;
        case 'expand-pond-slot':
          runCommand({ type: 'expand_pond_slot', poolId: ds.poolId }, { immediate: true });
          break;
        case 'select-pond-pool': {
          const pId = ds.poolId || 'shallow';
          uiState.pondPoolId = pId;
          const firstFish = Object.values(AQUATICS).find((a) => a.pool === pId);
          if (firstFish) {
            uiState.pondFishId = firstFish.id;
            uiState.pondBaitId = firstFish.acceptBaits[0] || 'herb_bait';
          }
          uiState.pondSlotId = null;
          render();
          break;
        }
        case 'select-pond-slot':
          uiState.pondPoolId = ds.poolId || uiState.pondPoolId;
          uiState.pondSlotId = Number(ds.slotId);
          const matchFish = Object.values(AQUATICS).find((a) => a.pool === uiState.pondPoolId);
          if (matchFish && AQUATICS[uiState.pondFishId]?.pool !== uiState.pondPoolId) {
            uiState.pondFishId = matchFish.id;
            uiState.pondBaitId = matchFish.acceptBaits[0] || 'herb_bait';
          }
          render();
          break;
        case 'select-pond-fish': {
          const fId = String(ds.fishId || 'crucian');
          uiState.pondFishId = fId;
          const aq = AQUATICS[fId];
          if (aq && !aq.acceptBaits.includes(uiState.pondBaitId)) {
            uiState.pondBaitId = aq.acceptBaits[0] || 'herb_bait';
          }
          render();
          break;
        }
        case 'select-pond-bait':
          uiState.pondBaitId = String(ds.baitId || 'herb_bait');
          render();
          break;
        case 'stock-pond': {
          const pool = state.ponds[uiState.pondPoolId];
          const slot = pool?.slots.find((s) => s.status === 'empty' && s.id === uiState.pondSlotId)
            || pool?.slots.find((s) => s.status === 'empty');
          if (!slot) {
            ctx.toast?.('当前鱼塘无空闲养殖位', 'warning');
            break;
          }
          runCommand({
            type: 'stock_pond',
            poolId: uiState.pondPoolId,
            slotId: slot.id,
            fishId: uiState.pondFishId,
            baitId: uiState.pondBaitId,
            autoRepeat: uiState.pondAutoRepeat,
          });
          break;
        }
        case 'clean-pond':
          runCommand({ type: 'clean_pond', poolId: ds.poolId, slotId: Number(ds.slotId), usePurifier: ds.purifier === '1' });
          break;
        case 'harvest-pond':
          runCommand({ type: 'harvest_pond', poolId: ds.poolId, slotId: Number(ds.slotId), claimKingMode: ds.king || 'keep' });
          break;
        case 'harvest-all-ponds':
          runCommand({ type: 'harvest_all_ponds' });
          break;
        case 'clear-spoiled-pond':
          runCommand({ type: 'clear_spoiled_pond', poolId: ds.poolId, slotId: Number(ds.slotId) });
          break;

        // 加工
        case 'set-process-subtab':
          uiState.processSubtab = ds.sub || 'standard';
          render();
          break;
        case 'set-proc-filter':
          uiState.processTierFilter = ds.filter || 'all';
          render();
          break;
        case 'set-proc-quality':
          uiState.processQuality = ds.quality || 'normal';
          render();
          break;
        case 'start-processing':
          runCommand({ type: 'start_processing', recipeId: ds.id, qty: Number(ds.qty) || 1, useQuality: uiState.processQuality });
          break;
        case 'craft-feed-bait':
          runCommand({ type: 'craft_feed_or_bait', recipeId: ds.id, qty: Number(ds.qty) || 1 });
          break;
        case 'craft-equipment':
          runCommand({ type: 'craft_equipment', equipmentId: ds.id });
          break;
        case 'craft-cloth-care':
          runCommand({ type: 'craft_cloth_care', itemId: ds.id });
          break;
        case 'use-cloth-care':
          runCommand({ type: 'use_cloth_care', itemId: ds.id });
          break;
        case 'collect-processing':
          runCommand({ type: 'collect_processing', line: ds.line || undefined, taskUid: ds.uid || undefined });
          break;
        case 'cancel-processing':
          runCommand({ type: 'cancel_processing', taskUid: ds.uid });
          break;
        case 'select-tree-recipe':
          if (RECIPES[ds.recipeId]) uiState.treeRecipeId = String(ds.recipeId);
          render();
          break;
        case 'toggle-tree-all-recipes':
          uiState.treeAllRecipesOpen = !uiState.treeAllRecipesOpen;
          render();
          break;
        case 'set-tree-batches':
          uiState.treeBatches = Number(ds.batches) || 1;
          render();
          break;
        case 'queue-material-tree':
          runCommand({ type: 'queue_material_tree', recipeId: uiState.treeRecipeId, batches: uiState.treeBatches });
          break;

        // 餐厅
        case 'select-stove':
          uiState.restStoveId = Number(ds.stoveId);
          render();
          break;
        case 'set-rest-cuisine':
          uiState.restCuisine = ds.cuisine || 'all';
          render();
          break;
        case 'set-rest-dur':
          uiState.restDuration = ds.dur || 'all';
          render();
          break;
        case 'set-rest-quality':
          uiState.restQuality = ds.quality || 'normal';
          render();
          break;
        case 'set-rest-batches':
          uiState.restBatches = Number(ds.batches) || 1;
          render();
          break;
        case 'cook-dish': {
          const idleStove = state.restaurant.stoves.find((s) => s.status === 'idle' && s.id === uiState.restStoveId)
            || state.restaurant.stoves.find((s) => s.status === 'idle');
          if (!idleStove) {
            ctx.toast?.('暂无空闲灶台', 'warning');
            break;
          }
          runCommand({
            type: 'cook_dish',
            stoveId: idleStove.id,
            recipeId: ds.recipeId,
            batches: uiState.restBatches,
            quality: uiState.restQuality,
            reserveShowcase: uiState.restReserveShowcase,
          });
          break;
        }
        case 'serve-dish':
          runCommand({ type: 'serve_dish', stoveId: Number(ds.stoveId) });
          break;
        case 'clear-burned-stove':
          runCommand({ type: 'clear_burned_stove', stoveId: Number(ds.stoveId) });
          break;
        case 'withdraw-showcase':
          runCommand({ type: 'withdraw_showcase', slotIndex: Number(ds.index) });
          break;
        case 'relist-prep':
          runCommand({ type: 'relist_prep', index: Number(ds.index) });
          break;
        case 'discard-prep':
          runCommand({ type: 'discard_prep', index: Number(ds.index) });
          break;
        case 'buy-nameplate':
          runCommand({ type: 'buy_recipe_nameplate', recipeId: ds.recipeId }, { immediate: true });
          break;

        // 小宠
        case 'set-pet-subtab':
          uiState.petSubtab = ds.sub || 'list';
          if (uiState.petSubtab === 'list') {
            const activeUid = uiState.selectedPetUid || state.pets?.[0]?.uid;
            if (activeUid) syncSecondTalentDefault(activeUid);
          }
          render();
          break;
        case 'set-pet-filter':
          uiState.petFilter = ds.filter || 'all';
          render();
          break;
        case 'select-pet':
          uiState.selectedPetUid = ds.uid || null;
          uiState.petRenameText = '';
          if (uiState.selectedPetUid) syncSecondTalentDefault(uiState.selectedPetUid);
          render();
          break;
        case 'buy-pet-egg':
          runCommand({ type: 'buy_pet_egg', coatId: ds.coatId }, { immediate: true });
          break;
        case 'hatch-egg':
          runCommand({ type: 'hatch_egg', eggUid: ds.uid }, { immediate: true });
          break;
        case 'care-pet':
          runCommand({ type: 'care_pet', petUid: ds.uid, action: ds.care });
          break;
        case 'care-all-pets':
          runCommand({ type: 'care_all_pets' });
          break;
        case 'restore-last-assignments':
          runCommand({ type: 'restore_last_assignments' });
          break;
        case 'rename-pet':
          handleRenamePet(ds.uid);
          break;
        case 'assign-station':
          runCommand({ type: 'assign_pet_station', petUid: ds.uid, area: ds.area || null });
          break;
        case 'toggle-pet-rest':
          runCommand({ type: 'toggle_pet_resting', petUid: ds.uid, resting: ds.resting === '1' });
          break;
        case 'buy-pet-memorial':
          runCommand({ type: 'buy_pet_memorial', petUid: ds.uid }, { immediate: true });
          break;
        case 'select-pet-second-talent':
          uiState.petSecondTalentId = String(ds.talentId || '');
          render();
          break;
        case 'train-second-talent': {
          syncSecondTalentDefault(ds.uid);
          runCommand({ type: 'train_second_talent', petUid: ds.uid, talentId: uiState.petSecondTalentId }, { immediate: true });
          break;
        }
        case 'start-academy':
          runCommand({ type: 'start_academy_course', petUid: ds.uid, branch: ds.branch, tier: Number(ds.tier) }, { immediate: true });
          break;
        case 'set-job-hours':
          uiState.jobHours = Number(ds.hours) || 6;
          render();
          break;
        case 'start-pet-job':
          runCommand({ type: 'start_pet_job', petUid: ds.uid, jobId: ds.jobId, hours: uiState.jobHours });
          break;

        // 探险与家具
        case 'select-exp-map':
          uiState.expMapId = ds.mapId || 'shallow_creek';
          render();
          break;
        case 'set-exp-goal':
          uiState.expGoal = ds.goal || 'balanced';
          render();
          break;
        case 'set-exp-strategy':
          uiState.expStrategy = ds.strategy || 'safe';
          render();
          break;
        case 'toggle-exp-advanced':
          uiState.expAdvancedOpen = !uiState.expAdvancedOpen;
          render();
          break;
        case 'toggle-exp-logs-all':
          uiState.expLogsShowAll = !uiState.expLogsShowAll;
          render();
          break;
        case 'toggle-exp-pet': {
          sanitizeExpeditionSelection();
          const id = ds.uid;
          const idx = uiState.expPetIds.indexOf(id);
          if (idx >= 0) uiState.expPetIds.splice(idx, 1);
          else if (uiState.expPetIds.length < 3) uiState.expPetIds.push(id);
          render();
          break;
        }
        case 'toggle-exp-supply': {
          sanitizeExpeditionSelection();
          const id = ds.id;
          const idx = uiState.expSupplies.indexOf(id);
          if (idx >= 0) uiState.expSupplies.splice(idx, 1);
          else if (uiState.expSupplies.length < 2) uiState.expSupplies.push(id);
          render();
          break;
        }
        case 'toggle-exp-eq': {
          sanitizeExpeditionSelection();
          const ref = ds.ref;
          const idx = uiState.expEquipmentUids.indexOf(ref);
          if (idx >= 0) uiState.expEquipmentUids.splice(idx, 1);
          else if (uiState.expEquipmentUids.length < 2) uiState.expEquipmentUids.push(ref);
          render();
          break;
        }
        case 'quick-expedition': {
          const rec = recommendExpeditionTeam(state, uiState.expMapId, uiState.expGoal);
          const res = runCommand({
            type: 'start_expedition',
            mapId: uiState.expMapId,
            petIds: rec.petIds,
            goal: uiState.expGoal,
            strategy: uiState.expStrategy,
            supplies: rec.supplies,
            equipmentUids: rec.equipmentUids,
          });
          if (res.ok) {
            uiState.expPetIds = [];
            uiState.expEquipmentUids = [];
            uiState.expSupplies = [];
            render();
          }
          break;
        }
        case 'start-custom-expedition': {
          sanitizeExpeditionSelection();
          const res = runCommand({
            type: 'start_expedition',
            mapId: uiState.expMapId,
            petIds: uiState.expPetIds,
            goal: uiState.expGoal,
            strategy: uiState.expStrategy,
            supplies: uiState.expSupplies,
            equipmentUids: uiState.expEquipmentUids,
          });
          if (res.ok) {
            uiState.expPetIds = [];
            uiState.expEquipmentUids = [];
            uiState.expSupplies = [];
            render();
          }
          break;
        }
        case 'buy-map-memorial':
          runCommand({ type: 'buy_map_memorial', mapId: ds.mapId }, { immediate: true });
          break;
        case 'build-furniture':
          runCommand({ type: 'build_furniture', furnitureId: ds.id, useMaterials: true }, { immediate: true });
          break;
        case 'refine-furniture':
          runCommand({ type: 'refine_furniture', furnitureId: ds.id }, { immediate: true });
          break;

        // 仓库
        case 'set-wh-cat':
          uiState.whCat = ds.cat || 'all';
          render();
          break;
        case 'set-wh-quick':
          uiState.whQuick = ds.quick || 'all';
          render();
          break;
        case 'select-wh-item':
          uiState.whSelectedItemId = ds.id || null;
          render();
          break;
        case 'apply-recommended-reserves':
          runCommand({ type: 'apply_recommended_reserves' });
          break;
        case 'set-wh-rule-mode': {
          const draft = uiState.reserveDraftByItem?.[ds.id];
          const ruleKeep = state.inventoryRules?.[ds.id]?.keepAmount;
          const parsedDraft = draft !== undefined && draft !== '' ? Number(draft) : NaN;
          const keepAmt = Number.isFinite(parsedDraft)
            ? Math.min(MAX_RESERVE_KEEP, Math.max(0, Math.floor(parsedDraft)))
            : (Number.isFinite(Number(ruleKeep)) ? Math.min(MAX_RESERVE_KEEP, Math.max(0, Math.floor(Number(ruleKeep)))) : 5);
          runCommand({ type: 'set_inventory_rule', itemId: ds.id, mode: ds.mode, keepAmount: keepAmt });
          break;
        }
        case 'save-wh-keep': {
          const draft = uiState.reserveDraftByItem?.[ds.id];
          const ruleKeep = state.inventoryRules?.[ds.id]?.keepAmount;
          const parsedDraft = draft !== undefined ? Number(draft) : NaN;
          const keepAmt = draft !== undefined
            ? (Number.isFinite(parsedDraft) ? Math.min(MAX_RESERVE_KEEP, Math.max(0, Math.floor(parsedDraft))) : 0)
            : (Number.isFinite(Number(ruleKeep)) ? Math.min(MAX_RESERVE_KEEP, Math.max(0, Math.floor(Number(ruleKeep)))) : 5);
          uiState.reserveDraftByItem[ds.id] = String(keepAmt);
          runCommand({ type: 'set_inventory_rule', itemId: ds.id, mode: 'keep', keepAmount: keepAmt });
          break;
        }
        case 'set-wh-sell-q':
          uiState.whSellQuality = ds.quality || 'normal';
          render();
          break;
        case 'sell-item':
          runCommand({ type: 'sell_item', itemId: ds.id, quality: uiState.whSellQuality, qty: Number(ds.qty) || 1 });
          break;

        // 商店
        case 'set-shop-cat':
          uiState.shopCat = ds.cat || 'seed';
          uiState.shopSelectedId = null;
          uiState.shopQty = 1;
          render();
          break;
        case 'select-shop-item':
          uiState.shopSelectedId = ds.id || null;
          render();
          break;
        case 'set-shop-qty':
          uiState.shopQty = Number(ds.qty) || 1;
          render();
          break;
        case 'buy-item':
          runCommand({ type: 'buy_item', itemId: ds.id, qty: Number(ds.qty) || 1 });
          break;
        case 'buy-animal':
          runCommand({ type: 'buy_animal', speciesId: ds.id }, { immediate: true });
          break;
        case 'run-expand':
          runExpansionById(ds.expandId || '');
          break;
        case 'buy-furniture-gold':
          runCommand({ type: 'build_furniture', furnitureId: ds.id, useMaterials: false }, { immediate: true });
          break;
        case 'jump-pet-furniture':
          uiState.tab = 'pets';
          uiState.petSubtab = 'furniture';
          render();
          break;

        default:
          break;
      }
    }

    function handleInput(name, value, extraDataset = {}, isLiveTyping = false) {
      if (disposed || paused) return;
      switch (name) {
        case 'farm-crop': {
          uiState.farmCropId = String(value);
          const crop = CROPS[uiState.farmCropId];
          if (crop) uiState.farmBatchHours = crop.batches[0] || crop.baseHours;
          render();
          break;
        }
        case 'farm-fert':
          uiState.farmFertId = String(value || '');
          render();
          break;
        case 'farm-antibug':
          uiState.farmAntiBug = Boolean(value);
          render();
          break;
        case 'farm-autorepeat':
          uiState.farmAutoRepeat = Boolean(value);
          render();
          break;
        case 'ranch-rule-species':
          uiState.ranchRuleSpecies = String(value);
          render();
          break;
        case 'ranch-autobuy':
        case 'ranch-allowsub':
        case 'ranch-daily-spend':
        case 'ranch-min-reserve': {
          const spId = extraDataset.speciesId || uiState.ranchRuleSpecies || 'chicken';
          const prev = state.animalFeedRules?.[spId] || {
            preferInventory: true,
            allowSubstitute: true,
            autoBuy: false,
            maxDailySpend: 200,
            minReserveGold: 100,
          };
          const next = { ...prev };
          if (name === 'ranch-autobuy') next.autoBuy = Boolean(value);
          if (name === 'ranch-allowsub') next.allowSubstitute = Boolean(value);
          if (name === 'ranch-daily-spend') {
            const valStr = String(value ?? '');
            if (isLiveTyping) {
              uiState.ranchDailySpendDraftBySpecies[spId] = valStr;
              break;
            }
            const parsed = Number(valStr);
            const clean = Number.isFinite(parsed) ? Math.min(MAX_GOLD_INPUT, Math.max(0, Math.floor(parsed))) : 0;
            uiState.ranchDailySpendDraftBySpecies[spId] = String(clean);
            next.maxDailySpend = clean;
          }
          if (name === 'ranch-min-reserve') {
            const valStr = String(value ?? '');
            if (isLiveTyping) {
              uiState.ranchMinReserveDraftBySpecies[spId] = valStr;
              break;
            }
            const parsed = Number(valStr);
            const clean = Number.isFinite(parsed) ? Math.min(MAX_GOLD_INPUT, Math.max(0, Math.floor(parsed))) : 0;
            uiState.ranchMinReserveDraftBySpecies[spId] = String(clean);
            next.minReserveGold = clean;
          }
          runCommand({ type: 'set_animal_feed_rule', speciesId: spId, rule: next });
          break;
        }
        case 'animal-rename':
          if (extraDataset.uid) {
            uiState.animalRenameMap[extraDataset.uid] = String(value ?? '');
          }
          break;
        case 'pond-fish': {
          uiState.pondFishId = String(value);
          const aq = AQUATICS[uiState.pondFishId];
          if (aq && !aq.acceptBaits.includes(uiState.pondBaitId)) {
            uiState.pondBaitId = aq.acceptBaits[0] || 'herb_bait';
          }
          render();
          break;
        }
        case 'pond-bait':
          uiState.pondBaitId = String(value);
          render();
          break;
        case 'pond-autorepeat':
          uiState.pondAutoRepeat = Boolean(value);
          render();
          break;
        case 'tree-recipe':
          if (RECIPES[value]) uiState.treeRecipeId = String(value);
          render();
          break;
        case 'rest-reserve':
          uiState.restReserveShowcase = Boolean(value);
          render();
          break;
        case 'pet-rename':
          uiState.petRenameText = String(value ?? '');
          break;
        case 'pet-second-talent':
          uiState.petSecondTalentId = String(value);
          render();
          break;
        case 'wh-search':
          uiState.whSearch = String(value ?? '');
          if (!isComposing) render(Boolean(isLiveTyping));
          break;
        case 'wh-keep-amount': {
          const itemId = extraDataset.id || uiState.whSelectedItemId;
          const valStr = String(value ?? '');
          const parsed = Number(valStr);
          const cleanNum = Number.isFinite(parsed) ? Math.min(MAX_RESERVE_KEEP, Math.max(0, Math.floor(parsed))) : 0;
          const clean = valStr === '' ? '' : String(cleanNum);
          if (itemId) uiState.reserveDraftByItem[itemId] = clean;
          uiState.whKeepAmount = cleanNum;
          break;
        }
        default:
          break;
      }
    }

    function onDomInput(ev) {
      const target = ev?.target;
      const name = target?.dataset?.input || target?.getAttribute?.('data-input');
      if (!name) return;
      if (isComposing || ev?.isComposing) {
        captureInputDraft(target);
        return;
      }
      if (
        name === 'wh-search'
        || name === 'pet-rename'
        || name === 'animal-rename'
        || name === 'wh-keep-amount'
        || name === 'ranch-daily-spend'
        || name === 'ranch-min-reserve'
      ) {
        handleInput(name, target.value, target.dataset || {}, true);
      }
    }

    function onDomChange(ev) {
      const target = ev?.target;
      const name = target?.dataset?.input || target?.getAttribute?.('data-input');
      if (!name) return;
      const val = target.type === 'checkbox' ? Boolean(target.checked) : target.value;
      handleInput(name, val, target.dataset || {}, false);
    }

    function onCompositionStart() {
      isComposing = true;
    }

    function onCompositionEnd(ev) {
      isComposing = false;
      const target = ev?.target;
      const name = target?.dataset?.input || target?.getAttribute?.('data-input');
      if (name === 'pet-rename' || name === 'animal-rename' || name === 'wh-search') {
        handleInput(name, target.value, target.dataset || {}, name === 'wh-search');
        if (name === 'wh-search') pendingTickRender = false;
      }
      if (pendingTickRender) {
        pendingTickRender = false;
        render(true);
      }
    }

    function onKeyDown(ev) {
      if (!ev || disposed || paused) return;
      if (ev.key === 'Escape' && uiState.modal) {
        ev.preventDefault?.();
        ev.stopPropagation?.();
        uiState.modal = null;
        uiState.restartArmed = false;
        render();
      }
    }

    const bound = [];
    function bind(target, type, fn, opts) {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, fn, opts);
      bound.push([target, type, fn, opts]);
    }

    bind(root, 'click', onClick);
    bind(root, 'input', onDomInput);
    bind(root, 'change', onDomChange);
    bind(root, 'compositionstart', onCompositionStart);
    bind(root, 'compositionend', onCompositionEnd);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      bind(document, 'keydown', onKeyDown, { capture: true });
    }

    render();
    armTickTimer();

    function pauseInternal() {
      paused = true;
      clearTickTimer();
      persist(true);
    }

    function resumeInternal() {
      if (disposed) return;
      paused = false;
      const nextLandscape = Boolean(ctx.getPrefs?.()?.catnestLandscape);
      if (nextLandscape !== uiState.landscape) {
        uiState.landscape = nextLandscape;
      }
      if (!readOnlyProtected) {
        state = advanceCatnestTime(state, now());
        if (state.pendingBrief && !uiState.modal) {
          uiState.modal = 'brief';
        }
        persist(false);
      }
      render(true);
      armTickTimer();
    }

    function teardown(opts) {
      if (!opts?.skipPersist) persist(true);
      disposed = true;
      paused = true;
      clearTickTimer();
      for (const [target, type, fn, listenerOpts] of bound) {
        try {
          target.removeEventListener(type, fn, listenerOpts);
        } catch (_) {}
      }
      bound.length = 0;
      root.remove();
    }

    return {
      flush() {
        persist(true);
      },
      pause: pauseInternal,
      onPause: pauseInternal,
      resume: resumeInternal,
      onResume: resumeInternal,
      onPrefsChange(nextPrefs) {
        if (disposed) return;
        const hasFlag = nextPrefs && typeof nextPrefs === 'object' && 'catnestLandscape' in nextPrefs;
        const nextLandscape = Boolean(hasFlag ? nextPrefs.catnestLandscape : ctx.getPrefs?.()?.catnestLandscape);
        if (nextLandscape !== uiState.landscape) {
          uiState.landscape = nextLandscape;
          render();
        }
      },
      unmount: teardown,
      destroy: teardown,
      __test: {
        getState: () => JSON.parse(JSON.stringify(state)),
        getHtml: () => root.innerHTML,
        getUiState: () => JSON.parse(JSON.stringify(uiState)),
        isReadOnlyProtected: () => readOnlyProtected,
        isComposing: () => isComposing,
        dispatch: (command, customNowMs) => {
          runCommand(command, { nowMs: customNowMs, silent: true });
          return JSON.parse(JSON.stringify(state));
        },
        advanceTo: (targetMs) => {
          virtualNowMs = Math.floor(Number(targetMs) || now());
          state = advanceCatnestTime(state, virtualNowMs);
          if (state.pendingBrief) uiState.modal = 'brief';
          persist(false);
          render();
          return JSON.parse(JSON.stringify(state));
        },
        click: (act, extraDataset = {}) => {
          const target = {
            nodeType: 1,
            dataset: { act, ...extraDataset },
            disabled: false,
            closest(selector) {
              return selector === '[data-act]' ? target : null;
            },
          };
          onClick({ target });
        },
        input: (name, value, extraDataset = {}) => {
          handleInput(name, value, extraDataset, false);
        },
        listenerCount: () => (typeof root.listenerCount === 'function' ? root.listenerCount() : 0),
      },
    };
  },
};
