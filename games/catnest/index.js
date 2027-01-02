/**
 * 《猫窝物语》卡带控制器 (Cartridge Controller)
 * - 动态透传 import.meta.url query 后缀，支持热更新防缓存
 * - 负责存档校验/坏档备份、15s 实时时钟调度、横屏切换、事件委托与 __test 钩子
 */

const query = new URL(import.meta.url).search;
const { SAVE_VERSION } = await import(new URL(`./data.js${query}`, import.meta.url).href);
const { advanceCatnestTime, createInitialCatnestState, isValidCatnestState, repairCatnestSave, upgradeLegacyRestaurantState } = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const { renderMarkup, createDefaultUiState } = await import(new URL(`./ui.js${query}`, import.meta.url).href);
const { createCatnestStore } = await import(new URL(`./store.js${query}`, import.meta.url).href);
const { getAction } = await import(new URL(`./actions/index.js${query}`, import.meta.url).href);
const { captureInputDraft, handleInput } = await import(new URL(`./actions/inputs.js${query}`, import.meta.url).href);
const { createPetReorderController } = await import(new URL(`./pet-reorder.js${query}`, import.meta.url).href);
const { patchHtml } = await import(new URL(`../../shell/dom-patch.js${query}`, import.meta.url).href);

export const TICK_INTERVAL_MS = 15000;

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

      const repaired = repairCatnestSave(saved);
      if (isValidCatnestState(saved)) {
        const migrated = upgradeLegacyRestaurantState(saved) || repaired;
        return {
          status: 'valid',
          readOnly: false,
          backedUp: false,
          migrated,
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

    const loadRes = attemptLoadSave();
    const initialUi = createDefaultUiState();
    initialUi.landscape = Boolean(ctx.getPrefs?.()?.catnestLandscape);
    initialUi.petGuideSeen = Boolean(ctx.getPrefs?.()?.catnestPetGuideSeen);
    const session = createCatnestStore({
      gameState: loadRes.state, uiState: initialUi, readOnlyProtected: loadRes.readOnly,
      now, ctx, attemptLoadSave,
    });
    const { store, bus, transact, updateUi, runCommand, persist } = session;
    const { getState } = store;
    bus.on('toast', ({ message, level }) => ctx.toast?.(message, level));

    if (loadRes.readOnly) {
      updateUi((ui) => {
        ui.readOnlyAlert = {
          reason: loadRes.status, backedUp: loadRes.backedUp, detail: loadRes.detail, exportHint: null,
        };
      });
      bus.emit('toast', { message: '存档读取受限，已进入只读保护模式（未覆盖原存档）', level: 'warning' });
    } else if (loadRes.backedUp) {
      const message = loadRes.reason === 'unsupported_version'
        ? '检测到不兼容版本的猫窝物语存档，已自动备份并开启新庄园'
        : '检测到损坏的猫窝物语存档，已自动备份并开启新庄园';
      bus.emit('toast', { message, level: 'warning' });
      persist(true);
    } else if (loadRes.migrated) {
      persist(true);
    }

    let disposed = false;
    let tickTimerId = null;
    let patchMode;
    let preserveDraft = true;
    const root = document.createElement('div');
    root.className = 'spa-cn-host';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('猫窝物语');
    } catch (_) {
      /* optional shell capability */
    }

    function settle(tx, reason) {
      if (reason === 'resume') tx.ui.landscape = Boolean(ctx.getPrefs?.()?.catnestLandscape);
      if (tx.readOnlyProtected) return;
      const previous = tx.gameState.pendingBrief;
      let autoNotices = [];
      tx.gameState = advanceCatnestTime(tx.gameState, now(), {
        onAutoNotices: (list) => { autoNotices = list; },
      });
      const hasMilestone = Boolean(tx.gameState.pendingBrief?.expeditionReports?.length || (tx.gameState.pendingBrief?.hatchedPetsCount || 0) > 0);
      if (tx.gameState.pendingBrief && (reason === 'test' || (!tx.ui.modal && (reason !== 'tick' || !previous || hasMilestone)))) {
        tx.ui.briefSnapshot = tx.gameState.pendingBrief;
        tx.ui.modal = 'brief';
        tx.runCommand({ type: 'dismiss_brief' }, { silent: true });
      } else if (autoNotices.length > 0 && reason !== 'test') {
        const msg = autoNotices.length <= 2
          ? `${autoNotices.join('、')}（已入仓）`
          : `${autoNotices[0]} 等 ${autoNotices.length} 项（已入仓）`;
        tx.toast(msg, 'info');
      }
      tx.persist();
    }

    transact(settle, 'mount');

    let petReorder = null;

    function render(snapshot) {
      if (!snapshot || disposed) return;
      const { gameState, uiState } = snapshot;
      root.classList?.toggle?.('is-landscape', Boolean(uiState.landscape));
      patchMode = patchHtml(root, renderMarkup(gameState, uiState, now()), { preserveDraft }).mode;
      petReorder?.reapplyVisual?.();
    }

    // 组合输入时暂停 DOM 补丁，结束后一次性绘制包括定时结算在内的最新状态。
    const unsubscribe = store.subscribe(
      (s) => s.isComposing ? null : s,
      render,
      {
        fireImmediately: true,
        equalityFn: (a, b) => a?.gameState === b?.gameState && a?.uiState === b?.uiState,
      },
    );

    function clearTickTimer() {
      if (tickTimerId !== null) {
        try {
          ctx.scheduler.cancel(tickTimerId);
        } catch (_) {}
        tickTimerId = null;
      }
    }

    function armTickTimer() {
      if (disposed || getState().paused || tickTimerId !== null) return;
      tickTimerId = ctx.scheduler.schedule(() => {
        tickTimerId = null;
        if (disposed || getState().paused) return;
        transact((tx) => {
          const active = document.activeElement;
          if (active && root.contains(active)) captureInputDraft(tx.ui, active);
          settle(tx, 'tick');
        });
        armTickTimer();
      }, TICK_INTERVAL_MS, 'catnest-tick');
    }

    // 主动切页才改变滚动位置。时钟刷新和输入仍由 patchHtml 原位保留。
    function revealSelection(ds) {
      const main = root.querySelector?.('.cn-main');
      if (!main?.getBoundingClientRect) return;
      const { act, kind = '' } = ds;
      if (act === 'set-codex-tab' || act === 'set-guide-tab') {
        const body = root.querySelector('.cn-modal-body');
        if (body) body.scrollTop = 0;
        return;
      }
      if (['switch-tab', 'jump-guide', 'set-shop-cat', 'set-pet-subtab', 'set-ranch-subtab',
        'jump-alert', 'jump-item-source', 'jump-pet-furniture', 'confirm-restart'].includes(act)) {
        main.scrollTop = 0;
        for (const col of main.querySelectorAll('.cn-col-left, .cn-col-right')) col.scrollTop = 0;
      }
      let key = ds.tab === 'shop' ? (ds.shopItem && `shop:${ds.shopItem}`) : ds.returnKey;
      let target;
      if (act === 'jump-item-source') key = ds.targetKey;
      if (act === 'jump-pet-furniture') key = `furniture:${ds.id}`;
      if (act === 'jump-alert') {
        if (kind.startsWith('animal_')) key = ds.animalUid ? `animal:${ds.animalUid}` : `species:${ds.speciesId}`;
        if (kind === 'pond_dirty') key = `pool:${ds.poolId}`;
        else if (kind.startsWith('pond_')) key = `pond-slot:${ds.poolId}:${ds.slotId}`;
        if (kind.startsWith('insect_')) key = 'insect-box';
        if (kind.startsWith('stove_')) target = main.querySelector('[data-act="serve-dish"], [data-act="clear-burned-stove"]');
      }
      if (key) target = Array.from(main.querySelectorAll('[data-node-key]')).find((el) => el.dataset.nodeKey === key);
      if (['select-wh-item', 'select-pond-slot', 'set-process-subtab'].includes(act)
          || ds.processSub || (act === 'jump-alert' && /^(pet|plot)_/.test(kind))) {
        const detail = main.querySelector('.cn-col-right');
        if (detail) {
          detail.scrollTop = 0;
          target = detail;
        }
      }
      if (!target) return;
      const col = target.closest('.cn-col-left, .cn-col-right');
      const pane = col && col.scrollHeight > col.clientHeight + 1 ? col : main;
      if (pane === target) return;
      const bounds = pane.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      if (rect.top < bounds.top || rect.top + Math.min(200, rect.height) > bounds.bottom) {
        pane.scrollTop += rect.top - bounds.top - 6;
      }
    }

    // 局部更新保留的是滚动值。上方提示条、筛选结果或材料换行时，还需保住手指下的按钮。
    function pinRepeatAction(action, params) {
      const pinnedActs = [
        'plant-selected', 'cook-dish', 'serve-dish', 'select-farm-plot', 'select-stove', 'stock-pond',
        'collect-animal', 'collect-species-animals', 'feed-animal', 'clean-animal', 'feed-species-animals',
      ];
      if (!action.getBoundingClientRect || !pinnedActs.includes(params.act)) return;
      const before = action.getBoundingClientRect();
      const key = action.dataset.nodeKey;
      const hostKey = action.closest?.('[data-node-key]')?.dataset?.nodeKey;
      const top = before.top + before.height / 2;
      return () => {
        const target = Array.from(root.querySelectorAll(`[data-act="${params.act}"]`)).find((el) =>
          (!key || el.dataset.nodeKey === key)
          && (!hostKey || el.closest?.('[data-node-key]')?.dataset?.nodeKey === hostKey)
          && (!params.recipeId || el.dataset.recipeId === params.recipeId));
        if (!target) return;
        const col = target.closest('.cn-col-left, .cn-col-right');
        const pane = col && col.scrollHeight > col.clientHeight + 1 ? col : target.closest('.cn-main');
        if (!pane) return;
        const after = target.getBoundingClientRect();
        const delta = after.top + after.height / 2 - top;
        if (Math.abs(delta) > 0.5) pane.scrollTop += delta;
      };
    }

    function onClick(ev) {
      if (disposed || getState().paused) return;
      const action = pickAction(ev?.target);
      if (!action || action.disabled) return;
      const ds = action.dataset || {};
      const backdrop = ds.act === 'close-modal-backdrop';
      if (backdrop && ev.target !== action) return;
      const handler = getAction(backdrop ? 'close-modal' : ds.act);
      if (handler) {
        // morphdom 可能在操作后复用按钮，先保存本次点击的参数。
        const params = { ...ds };
        if (params.act === 'cook-dish' && !getState().uiState.restCookOrder && root.querySelectorAll) {
          params.recipeOrder = Array.from(root.querySelectorAll('[data-act="cook-dish"]'), (el) => el.dataset.recipeId);
        }
        const restorePosition = pinRepeatAction(action, params);
        const result = transact(handler, params);
        restorePosition?.();
        revealSelection(params.act === 'view-brief-hazards' && result ? { ...result, act: 'jump-alert' } : params);
      }
    }

    function input(name, value, dataset, live = false) {
      if (disposed || getState().paused) return;
      preserveDraft = live;
      try {
        transact(handleInput, name, value, dataset, live);
      } finally {
        preserveDraft = true;
      }
    }

    function onDomInput(ev) {
      const target = ev?.target;
      const name = target?.dataset?.input || target?.getAttribute?.('data-input');
      if (!name) return;
      if (getState().isComposing || ev?.isComposing) {
        if (!getState().isComposing) onCompositionStart();
        updateUi((ui) => captureInputDraft(ui, target));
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
        input(name, target.value, target.dataset || {}, true);
      }
    }

    function onDomChange(ev) {
      const target = ev?.target;
      const name = target?.dataset?.input || target?.getAttribute?.('data-input');
      if (!name) return;
      const val = target.type === 'checkbox' ? Boolean(target.checked) : target.value;
      input(name, val, target.dataset || {}, false);
    }

    function onCompositionStart() {
      store.setState({ isComposing: true });
    }

    function onCompositionEnd(ev) {
      const target = ev?.target;
      const name = target?.dataset?.input || target?.getAttribute?.('data-input');
      if (name === 'pet-rename' || name === 'animal-rename' || name === 'wh-search') {
        input(name, target.value, target.dataset || {}, true);
      }
      store.setState({ isComposing: false });
    }

    function onKeyDown(ev) {
      if (disposed || getState().paused || !getState().uiState.modal || ev?.key !== 'Escape') return;
      if (document.querySelector?.('.spa-drawer:not([hidden])')) return;
      ev.preventDefault?.();
      ev.stopPropagation?.();
      transact(getAction('close-modal'));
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

    petReorder = createPetReorderController({
      root,
      isDisabled: () => disposed || getState().paused || Boolean(getState().uiState.modal),
      now,
      onReorder: (petUid, targetIndex) => {
        transact((tx) => {
          const res = tx.runCommand({
            type: 'reorder_pets',
            petUid,
            targetIndex: Number(targetIndex),
          }, { immediate: true });
          if (res?.ok) {
            tx.ui.selectedPetUid = petUid || tx.ui.selectedPetUid;
            tx.toast(res.message || '小宠顺序已保存', 'info');
          }
        });
      },
    });

    armTickTimer();

    function notifyManorSync() {
      if (getState().readOnlyProtected) return;
      try {
        ctx.onGameEvent?.({ type: 'catnest_sync' });
      } catch (_) {}
    }

    function pauseInternal() {
      if (disposed) return;
      petReorder?.cancelDrag?.();
      store.setState({ paused: true });
      clearTickTimer();
      persist(true);
      notifyManorSync();
      bus.emit('lifecycle', 'pause');
    }

    function resumeInternal() {
      if (disposed) return;
      store.setState({ paused: false });
      transact(settle, 'resume');
      armTickTimer();
      bus.emit('lifecycle', 'resume');
    }

    function teardown(opts) {
      if (disposed) return;
      if (!opts?.skipPersist) {
        persist(true);
        notifyManorSync();
      }
      disposed = true;
      petReorder?.dispose?.();
      petReorder = null;
      clearTickTimer();
      unsubscribe();
      session.dispose();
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
        const next = Boolean(hasFlag ? nextPrefs.catnestLandscape : ctx.getPrefs?.()?.catnestLandscape);
        if (next !== getState().uiState.landscape) updateUi((ui) => { ui.landscape = next; });
      },
      unmount: teardown,
      destroy: teardown,
      __test: {
        getState: () => JSON.parse(JSON.stringify(getState().gameState)),
        getHtml: () => root.innerHTML,
        getUiState: () => JSON.parse(JSON.stringify(getState().uiState)),
        isReadOnlyProtected: () => getState().readOnlyProtected,
        isComposing: () => getState().isComposing,
        getPatchMode: () => patchMode,
        dispatch: (command, customNowMs) => {
          runCommand(command, { nowMs: customNowMs, silent: true });
          return JSON.parse(JSON.stringify(getState().gameState));
        },
        advanceTo: (targetMs) => {
          virtualNowMs = Math.floor(Number(targetMs) || now());
          transact(settle, 'test');
          return JSON.parse(JSON.stringify(getState().gameState));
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
        input,
        listenerCount: () => (typeof root.listenerCount === 'function' ? root.listenerCount() : 0),
      },
    };
  },
};
