/**
 * Water Sort controller: persistence, two-tap selection, command dispatch,
 * event-to-sound mapping and lifecycle. The engine owns all rules; this file
 * only translates taps/keys into commands and keeps the selected bottle lifted.
 *
 * The import.meta.url query string is propagated to engine/ui so hot reload
 * busts all three Water Sort files together.
 */

const query = new URL(import.meta.url).search;
const {
  createInitialWatersortState,
  dispatchWatersortCommand,
  getPourInfo,
  isBottleComplete,
  isValidWatersortState,
  isWatersortStuck,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const ui = await import(new URL(`./ui.js${query}`, import.meta.url).href);

function isEditableTarget(target) {
  if (!target) return false;
  const tag = String(target.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable === true) return true;
  if (typeof target.getAttribute === 'function') {
    const attr = target.getAttribute('contenteditable');
    if (attr === '' || attr === 'true' || attr === 'plaintext-only') return true;
  }
  return false;
}

function pickAction(target) {
  if (!target) return null;
  if (typeof target.closest === 'function') {
    const found = target.closest('[data-act]');
    if (found) return found;
  }
  return target.dataset?.act ? target : null;
}

function pickBottle(target) {
  if (!target) return null;
  let element = null;
  if (typeof target.closest === 'function') {
    element = target.closest('[data-ws-bottle]');
  }
  if (!element && target.dataset?.wsBottle !== undefined) element = target;
  if (!element || !element.dataset) return null;
  if (element.dataset.wsBottle === undefined || element.dataset.wsBottle === '') {
    return null;
  }
  const index = Number(element.dataset.wsBottle);
  return Number.isInteger(index) && index >= 0 ? index : null;
}

export const watersortGame = {
  id: 'watersort',
  name: '倒水瓶',
  icon: '🧪',
  subtitle: '无尽闯关 · 色标辅助 · 满瓶归色 · 多步撤回',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidWatersortState,

  mount(ctx) {
    let saved = null;
    try {
      saved = ctx.storage.getGameData('watersort');
    } catch (_) {
      saved = null;
    }

    let state;
    if (saved !== null && saved !== undefined) {
      if (isValidWatersortState(saved)) {
        state = saved;
      } else {
        let backedUp = false;
        try {
          backedUp = Boolean(ctx.storage.backupCrashSnapshot?.('watersort:invalid_save'));
        } catch (_) {
          backedUp = false;
        }
        ctx.toast?.(
          backedUp
            ? '检测到损坏的倒水瓶存档，已自动备份并开启新局'
            : '检测到损坏的倒水瓶存档，已开启新局（备份失败）',
          'warning',
        );
        state = createInitialWatersortState({ seed: Date.now() });
        try {
          ctx.storage.setGameData('watersort', state, { immediate: true });
        } catch (_) {}
      }
    } else {
      state = createInitialWatersortState();
      try {
        ctx.storage.setGameData('watersort', state);
      } catch (_) {}
    }

    let disposed = false;
    let paused = false;
    let selection = null;
    let invalidIndex = null;
    let invalidTimer = null;
    let confirmReset = false;
    let usedUndoThisLevel = Boolean(state.usedUndo);
    let runSeq = 0;
    const reportedWinKeys = new Set();
    const currentWinKey = () => `${state.seed}:${state.level}:${runSeq}`;
    if (state.status === 'won') reportedWinKeys.add(currentWinKey());

    const root = document.createElement('div');
    root.className = 'spa-ws';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('倒水瓶');
    } catch (_) {
      /* optional shell capability */
    }

    function playSound(kind) {
      try {
        ctx.sound?.play?.(kind);
      } catch (_) {}
    }

    function persist(immediate = false) {
      try {
        ctx.storage.setGameData('watersort', state, { immediate });
      } catch (_) {}
    }

    function clearInvalidTimer() {
      if (invalidTimer !== null) {
        clearTimeout(invalidTimer);
        invalidTimer = null;
      }
    }

    function armInvalidTimer() {
      clearInvalidTimer();
      if (invalidIndex === null) return;
      invalidTimer = setTimeout(() => {
        invalidTimer = null;
        if (disposed) return;
        invalidIndex = null;
        render();
      }, 420);
      invalidTimer.unref?.();
    }

    function render() {
      root.innerHTML = ui.renderMarkup(state, { selection, invalidIndex, confirmReset });
    }

    function toast(message, kind = 'info') {
      try {
        ctx.toast?.(message, kind);
      } catch (_) {}
    }

    function handleEvent(ev, meta = {}) {
      switch (ev.type) {
        case 'POURED':
          playSound('ws_pour');
          break;
        case 'BOTTLE_COMPLETE':
          playSound('ws_complete');
          break;
        case 'WON': {
          playSound('ws_win');
          const key = currentWinKey();
          if (!meta.wasWinReported && !reportedWinKeys.has(key)) {
            reportedWinKeys.add(key);
            ctx.onGameEvent?.({
              type: 'game_result',
              gameId: 'watersort',
              won: true,
              level: Number(state.level) || 1,
              clearedLevels: Number(state.clearedLevels) || Number(state.level) || 1,
              perfect: !state.usedUndo && !usedUndoThisLevel,
            });
          }
          usedUndoThisLevel = false;
          break;
        }
        case 'INVALID_POUR':
          playSound('ws_invalid');
          break;
        case 'UNDONE':
          usedUndoThisLevel = true;
          playSound('ws_undo');
          break;
        case 'UNDO_EMPTY':
          break;
        case 'EXTRA_BOTTLE_ADDED':
          playSound('ws_select');
          break;
        case 'EXTRA_BOTTLE_ALREADY_USED':
          playSound('ws_invalid');
          break;
        case 'ADD_BOTTLE_BLOCKED':
          playSound('ws_invalid');
          break;
        case 'LEVEL_RESTARTED':
          usedUndoThisLevel = false;
          runSeq += 1;
          playSound('tap');
          break;
        case 'PROGRESS_RESET':
          usedUndoThisLevel = false;
          runSeq += 1;
          playSound('tap');
          break;
        case 'LEVEL_STARTED':
          usedUndoThisLevel = false;
          runSeq += 1;
          playSound('tap');
          break;
        case 'NEXT_BLOCKED':
          toast(
            ev.reason === 'max-level' ? '已经到达最高关卡' : '先完成本关才能进入下一关',
            'info',
          );
          break;
        case 'ASSIST_TOGGLED':
          playSound('tap');
          break;
        default:
          break;
      }
    }

    function runCommand(command) {
      if (disposed) return null;
      const wasWinReported = Boolean(state.winReported);
      const result = dispatchWatersortCommand(state, command);
      state = result.state;

      let nextInvalid = null;
      let poured = false;
      for (const ev of result.events) {
        if (ev.type === 'POURED') poured = true;
        if (
          ev.type === 'POURED' ||
          ev.type === 'UNDONE' ||
          ev.type === 'LEVEL_RESTARTED' ||
          ev.type === 'PROGRESS_RESET' ||
          ev.type === 'LEVEL_STARTED' ||
          ev.type === 'EXTRA_BOTTLE_ADDED'
        ) {
          selection = null;
        }
        if (ev.type === 'INVALID_POUR') {
          const retryable = ev.reason === 'color-mismatch' || ev.reason === 'target-full';
          if (!retryable) selection = null;
          if (Number.isInteger(ev.to) && ev.to >= 0 && ev.to < state.bottles.length) {
            nextInvalid = ev.to;
          }
        }
        handleEvent(ev, { wasWinReported });
      }

      if (poured && isWatersortStuck(state)) {
        toast(
          state.extraBottleUsed
            ? '当前已无路可倒，可点「撤回」或「重开」'
            : '当前已无路可倒，可点「撤回」、「加瓶」或「重开」',
          'warning',
        );
      }

      invalidIndex = nextInvalid;
      if (invalidIndex !== null) armInvalidTimer();
      else clearInvalidTimer();

      persist(false);
      render();
      return result;
    }

    function rejectTap(index) {
      playSound('ws_invalid');
      invalidIndex = index;
      armInvalidTimer();
      render();
    }

    function handleBottleTap(index) {
      if (disposed || paused) return;
      if (!Number.isInteger(index) || index < 0 || index >= state.bottles.length) {
        return;
      }
      if (state.status !== 'playing') return;

      if (selection === null) {
        if (
          state.bottles[index].length === 0 ||
          isBottleComplete(state.bottles[index], state.capacity)
        ) {
          rejectTap(index);
          return;
        }
        selection = index;
        invalidIndex = null;
        clearInvalidTimer();
        playSound('ws_select');
        render();
        return;
      }

      if (selection === index) {
        selection = null;
        invalidIndex = null;
        clearInvalidTimer();
        playSound('ws_select');
        render();
        return;
      }

      // Spider-style target switching: tapping another bottle never strands
      // the old source selection. A legal pour runs; a non-pourable open
      // bottle becomes the new selection in one tap; a sealed bottle drops
      // the selection instead of forcing a second tap to escape.
      if (!getPourInfo(state, selection, index).ok) {
        const targetBottle = state.bottles[index];
        if (isBottleComplete(targetBottle, state.capacity)) {
          selection = null;
          invalidIndex = null;
          clearInvalidTimer();
          playSound('tap');
          render();
        } else {
          selection = index;
          invalidIndex = null;
          clearInvalidTimer();
          playSound('ws_select');
          render();
        }
        return;
      }

      runCommand({ type: 'POUR', from: selection, to: index });
    }

    function requestUndo() {
      if (disposed || paused) return;
      if (!Array.isArray(state.undoStack) || state.undoStack.length === 0) return;
      runCommand({ type: 'UNDO' });
    }

    function requestRestart() {
      if (disposed || paused) return;
      runCommand({ type: 'RESTART_LEVEL' });
    }

    function requestResetProgress() {
      if (disposed || paused) return;
      confirmReset = true;
      selection = null;
      invalidIndex = null;
      clearInvalidTimer();
      playSound('tap');
      render();
    }

    function cancelResetProgress() {
      if (disposed || paused || !confirmReset) return;
      confirmReset = false;
      playSound('tap');
      render();
    }

    function confirmResetProgress() {
      if (disposed || paused || !confirmReset) return;
      confirmReset = false;
      const nextSeed = (Date.now() ^ Math.imul((state.seed >>> 0) + 1, 0x9e3779b1)) >>> 0;
      runCommand({ type: 'RESET_PROGRESS', seed: nextSeed });
      persist(true);
    }

    function requestAddBottle() {
      if (disposed || paused) return;
      runCommand({ type: 'ADD_BOTTLE' });
    }

    function requestAssist() {
      if (disposed || paused) return;
      runCommand({ type: 'TOGGLE_ASSIST' });
    }

    function requestNextLevel() {
      if (disposed || paused) return;
      runCommand({ type: 'NEXT_LEVEL' });
    }

    function cancelSelection() {
      if (selection === null) return;
      selection = null;
      invalidIndex = null;
      clearInvalidTimer();
      render();
    }

    /* -------------------------------------------------------------- clicks */
    function onClick(ev) {
      if (disposed || paused) return;
      const target = ev?.target;

      if (confirmReset) {
        const action = pickAction(target);
        const act = action && !action.disabled ? action.dataset?.act : null;
        if (act === 'confirm-reset') {
          confirmResetProgress();
        } else if (act === 'cancel-reset' || target?.dataset?.overlay === 'confirm-reset') {
          cancelResetProgress();
        }
        return;
      }

      const action = pickAction(target);
      if (action) {
        if (action.disabled) return;
        const act = action.dataset?.act;
        if (act === 'undo') requestUndo();
        else if (act === 'reset-progress') requestResetProgress();
        else if (act === 'restart') requestRestart();
        else if (act === 'add-bottle' || act === 'add') requestAddBottle();
        else if (act === 'assist') requestAssist();
        else if (act === 'next-level' || act === 'next' || act === 'overlay-next') {
          requestNextLevel();
        }
        return;
      }

      const bottle = pickBottle(target);
      if (bottle !== null) {
        handleBottleTap(bottle);
        return;
      }

      // Tapping the stage / shelf / any blank chrome puts the vial back down.
      if (selection !== null) {
        cancelSelection();
        playSound('tap');
      }
    }

    /* ------------------------------------------------------------ keyboard */
    function onKeyDown(ev) {
      if (!ev || disposed || paused) return;
      if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
        if (document.querySelector('.spa-drawer:not([hidden])')) return;
      }
      if (typeof root.closest === 'function') {
        const backdrop = root.closest('.spa-backdrop');
        if (backdrop && backdrop.hidden) return;
      }
      if (isEditableTarget(ev.target)) return;

      const key = typeof ev.key === 'string' ? ev.key : '';
      const lower = key.toLowerCase();
      if (confirmReset) {
        if (lower === 'escape') {
          ev.preventDefault?.();
          cancelResetProgress();
        }
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && lower === 'z') {
        ev.preventDefault?.();
        requestUndo();
        return;
      }
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

      switch (lower) {
        case 'z':
        case 'u':
          ev.preventDefault?.();
          requestUndo();
          break;
        case 'r':
          ev.preventDefault?.();
          requestRestart();
          break;
        case 'a':
          ev.preventDefault?.();
          requestAddBottle();
          break;
        case 'l':
          ev.preventDefault?.();
          requestAssist();
          break;
        case 'n':
          ev.preventDefault?.();
          if (state.status === 'won') requestNextLevel();
          break;
        case 'enter':
          if (state.status === 'won') {
            ev.preventDefault?.();
            requestNextLevel();
          }
          break;
        case 'escape':
          if (selection !== null) {
            ev.preventDefault?.();
            cancelSelection();
          }
          break;
        default:
          break;
      }
    }

    /* ------------------------------------------------------- wire & boot */
    const bound = [];
    function bind(target, type, fn, opts) {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, fn, opts);
      bound.push([target, type, fn, opts]);
    }

    bind(root, 'click', onClick);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      bind(document, 'keydown', onKeyDown, { capture: true });
    }

    render();

    function pauseInternal() {
      paused = true;
      confirmReset = false;
      selection = null;
      invalidIndex = null;
      clearInvalidTimer();
      render();
      persist(true);
    }

    function teardown(opts = {}) {
      if (disposed) return;
      if (!opts?.skipPersist) persist(true);
      disposed = true;
      paused = true;
      confirmReset = false;
      selection = null;
      invalidIndex = null;
      clearInvalidTimer();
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
      pause() {
        pauseInternal();
      },
      onPause() {
        pauseInternal();
      },
      resume() {
        paused = false;
      },
      onResume() {
        paused = false;
      },
      unmount(opts) {
        teardown(opts);
      },
      destroy(opts) {
        teardown(opts);
      },
      __test: {
        getState: () => JSON.parse(JSON.stringify(state)),
        getHtml: () => root.innerHTML,
        getSelection: () => selection,
        getInvalidIndex: () => invalidIndex,
        getRootClass: () => root.className,
        dispatch: (command) => {
          runCommand(command);
          return JSON.parse(JSON.stringify(state));
        },
        tap: handleBottleTap,
        click: (act) => {
          const target = {
            dataset: { act },
            disabled: false,
            closest(selector) {
              if (selector === '[data-act]') return target;
              if (selector === '[data-ws-bottle]') return null;
              return null;
            },
          };
          onClick({ target });
        },
        undo: requestUndo,
        restart: requestRestart,
        requestResetProgress,
        confirmResetProgress,
        cancelResetProgress,
        isConfirmResetOpen: () => confirmReset,
        addBottle: requestAddBottle,
        toggleAssist: requestAssist,
        nextLevel: requestNextLevel,
        cancelSelection,
        isInvalid: () => invalidIndex !== null,
        handleKey: (key, opts = {}) => onKeyDown({ key, target: opts.target, ...opts }),
        listenerCount: () => {
          if (typeof root.listenerCount !== 'function') return 0;
          return root.listenerCount();
        },
      },
    };
  },
};
