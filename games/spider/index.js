/**
 * Spider Solitaire controller: persistence, command dispatch, smart-tap /
 * manual two-tap input, hint highlighting, 1s timer lifecycle and keyboard
 * shortcuts. All rules live in the engine.
 *
 * The import.meta.url query string is propagated to engine/ui so a hot reload
 * busts the whole cartridge together.
 */

const query = new URL(import.meta.url).search;
const {
  createInitialSpiderState,
  dispatchSpiderCommand,
  getMovableRun,
  isValidSpiderState,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const ui = await import(new URL(`./ui.js${query}`, import.meta.url).href);

export const TWO_TAP_CONFIRM_MS = 3000;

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

function pickColumnTap(target) {
  if (!target) return null;
  let columnElement = null;
  if (typeof target.closest === 'function') {
    columnElement = target.closest('[data-sp-col]');
  }
  if (!columnElement && target.dataset?.spCol !== undefined) columnElement = target;
  if (!columnElement || !columnElement.dataset) return null;
  if (columnElement.dataset.spCol === undefined || columnElement.dataset.spCol === '') {
    return null;
  }
  const column = Number(columnElement.dataset.spCol);
  if (!Number.isInteger(column) || column < 0) return null;

  let cardElement = null;
  if (typeof target.closest === 'function') {
    cardElement = target.closest('[data-sp-card]');
  }
  if (!cardElement && target.dataset?.spCard !== undefined) cardElement = target;
  if (!cardElement) return { column };

  const cardPos = Number(cardElement.dataset?.spPos);
  if (!Number.isInteger(cardPos) || cardPos < 0) return { column };
  return { column, cardPos };
}

export const spiderGame = {
  id: 'spider',
  name: '蜘蛛纸牌',
  icon: '🕷️',
  subtitle: '10 列经典蜘蛛 · 智能落位 · 一键提示 · 多步撤回',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidSpiderState,

  mount(ctx) {
    let saved = null;
    try {
      saved = ctx.storage.getGameData('spider');
    } catch (_) {
      saved = null;
    }

    let state;
    if (saved !== null && saved !== undefined) {
      if (isValidSpiderState(saved)) {
        state = saved;
      } else {
        let backedUp = false;
        try {
          backedUp = Boolean(ctx.storage.backupCrashSnapshot?.('spider:invalid_save'));
        } catch (_) {
          backedUp = false;
        }
        ctx.toast?.(
          backedUp
            ? '检测到损坏的蜘蛛纸牌存档，已自动备份并开启新局'
            : '检测到损坏的蜘蛛纸牌存档，已开启新局（备份失败）',
          'warning',
        );
        state = createInitialSpiderState({ seed: Date.now() });
        try {
          ctx.storage.setGameData('spider', state, { immediate: true });
        } catch (_) {}
      }
    } else {
      state = createInitialSpiderState();
      try {
        ctx.storage.setGameData('spider', state);
      } catch (_) {}
    }

    let disposed = false;
    let paused = false;
    let timerId = null;
    let lastTickAt = 0;
    let lastTimerPersistAt = Date.now();
    let selection = null;
    let hint = null;
    let replayArmed = false;
    let newArmed = false;
    let modeArmed = null;
    let armTimeout = null;
    let landscape = Boolean(ctx.getPrefs?.()?.spiderLandscape);

    const root = document.createElement('div');
    root.className = 'spa-sp-host';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('蜘蛛纸牌');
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
        ctx.storage.setGameData('spider', state, { immediate });
      } catch (_) {}
    }

    function isLandscapeMode() {
      if (typeof ctx.setLandscape === 'function') {
        return Boolean(ctx.getPrefs?.()?.spiderLandscape);
      }
      return landscape;
    }

    function clearTimer() {
      if (timerId !== null) {
        try {
          ctx.scheduler.cancel(timerId);
        } catch (_) {}
        timerId = null;
      }
      lastTickAt = 0;
    }

    function clearArmTimer() {
      if (armTimeout !== null) {
        clearTimeout(armTimeout);
        armTimeout = null;
      }
    }

    function clearArms() {
      replayArmed = false;
      newArmed = false;
      modeArmed = null;
      clearArmTimer();
    }

    function armTwoTap(kind, mode = null) {
      clearArmTimer();
      replayArmed = kind === 'replay';
      newArmed = kind === 'new';
      modeArmed = kind === 'mode' ? mode : null;
      armTimeout = setTimeout(() => {
        armTimeout = null;
        if (disposed) return;
        replayArmed = false;
        newArmed = false;
        modeArmed = null;
        render();
      }, TWO_TAP_CONFIRM_MS);
    }

    function armTimer() {
      if (disposed || paused || state.status !== 'playing') {
        clearTimer();
        return;
      }
      if (timerId !== null) return;
      lastTickAt = Date.now();
      timerId = ctx.scheduler.schedule(
        () => {
          timerId = null;
          if (disposed || paused || state.status !== 'playing') return;
          const now = Date.now();
          const deltaMs = Math.max(0, now - lastTickAt);
          lastTickAt = now;
          runCommand(
            { type: 'TICK_ELAPSED', deltaMs },
            { preserveArms: true, timerTick: true },
          );
        },
        1000,
        'spider-timer',
      );
    }

    function render() {
      root.innerHTML = ui.renderMarkup(state, {
        selection,
        hint,
        replayArmed,
        newArmed,
        landscape,
      });
    }

    function syncElapsedDisplay() {
      const elapsed = root.querySelector?.('[data-role="elapsed"]');
      if (elapsed) elapsed.textContent = ui.formatElapsed(state.elapsedMs);
    }

    function handleEvent(ev) {
      switch (ev.type) {
        case 'MOVED':
          playSound('sp_move');
          break;
        case 'DEALT':
          playSound('sp_deal');
          break;
        case 'RUN_COMPLETED':
          playSound('sp_complete');
          ctx.toast?.(`收下一组！已完成 ${ev.completedRuns}/8`, 'info');
          break;
        case 'UNDONE':
          playSound('sp_undo');
          break;
        case 'WON':
          playSound('sp_win');
          ctx.toast?.('八组收齐，蜘蛛纸牌通关！', 'info');
          break;
        case 'HINT_SHOWN':
          hint = ev.hint;
          playSound('tap');
          break;
        case 'HINT_STOCK':
          hint = ev.hint;
          playSound('tap');
          ctx.toast?.(ev.hint.reason || '没有可走步，点库存发牌', 'info');
          break;
        case 'HINT_NONE':
          hint = null;
          ctx.toast?.('没有找到可走的牌，试试撤回或开新局', 'info');
          break;
        case 'DEAL_BLOCKED':
          playSound('sp_invalid');
          ctx.toast?.('请先填补空列后再发牌', 'warning');
          break;
        case 'NO_STOCK':
          playSound('sp_invalid');
          ctx.toast?.('库存已经发完', 'info');
          break;
        case 'INVALID_TAP':
        case 'INVALID_MOVE':
          playSound('sp_invalid');
          ctx.toast?.(ev.reason || '这里不能放牌', 'info');
          break;
        case 'NO_LEGAL_MOVE':
          playSound('sp_invalid');
          ctx.toast?.('这叠牌没有可放的位置', 'info');
          break;
        case 'UNDO_EMPTY':
          ctx.toast?.('没有可撤回的步骤', 'info');
          break;
        case 'GAME_ENDED':
          ctx.toast?.('本局已结束，点「新局」再来一局', 'info');
          break;
        case 'GAME_RESET':
        case 'DEAL_REPLAYED':
        case 'MODE_SET':
        case 'INTERACTION_SET':
          playSound('tap');
          break;
        case 'ELAPSED_TICK':
        default:
          break;
      }
    }

    function runCommand(command, options = {}) {
      if (disposed) return null;
      const isTimerTick = command?.type === 'TICK_ELAPSED';
      const result = dispatchSpiderCommand(state, command);
      state = result.state;
      if (!options.preserveArms) clearArms();

      if (command.type === 'HINT') {
        hint = null;
        selection = null;
      } else if (!isTimerTick) {
        hint = null;
      }

      for (const ev of result.events) handleEvent(ev);

      if (!isTimerTick) {
        const succeeded = result.events.some(
          (ev) =>
            ev.type === 'MOVED' ||
            ev.type === 'DEALT' ||
            ev.type === 'UNDONE' ||
            ev.type === 'GAME_RESET' ||
            ev.type === 'DEAL_REPLAYED' ||
            ev.type === 'MODE_SET' ||
            ev.type === 'INTERACTION_SET',
        );
        if (succeeded) selection = null;
        persist(false);
        lastTimerPersistAt = Date.now();
        render();
      } else {
        syncElapsedDisplay();
        const now = Date.now();
        if (now - lastTimerPersistAt >= 5000) {
          lastTimerPersistAt = now;
          persist(false);
        }
      }
      armTimer();
      return result;
    }

    function requestUndo() {
      runCommand({ type: 'UNDO' });
    }

    function requestHint() {
      runCommand({ type: 'HINT' });
    }

    function requestDeal() {
      runCommand({ type: 'DEAL' });
    }

    function requestReplay() {
      const progress = state.moves > 0 || state.deals > 0 || state.completedRuns > 0;
      if (state.status === 'playing' && progress && !replayArmed) {
        armTwoTap('replay');
        render();
        return;
      }
      clearArms();
      runCommand({ type: 'REPLAY_DEAL' });
      ctx.toast?.('已重玩本局', 'info');
    }

    function requestNewGame() {
      const progress = state.moves > 0 || state.deals > 0 || state.completedRuns > 0;
      if (state.status === 'playing' && progress && !newArmed) {
        armTwoTap('new');
        render();
        return;
      }
      clearArms();
      const nextSeed = (Date.now() ^ ((state.dealSeed + 0x9e3779b9) >>> 0)) >>> 0;
      runCommand({ type: 'NEW_GAME', seed: nextSeed });
      ctx.toast?.('已开始新牌局', 'info');
    }

    function requestMode(mode) {
      const nextMode = Number(mode);
      if (![1, 2, 4].includes(nextMode) || state.mode === nextMode) return;
      const progress = state.moves > 0 || state.deals > 0 || state.completedRuns > 0;
      if (state.status === 'playing' && progress && modeArmed !== nextMode) {
        // Changing suits abandons the current deal, so a progressed game needs
        // a second deliberate tap instead of losing the board to a stray touch.
        armTwoTap('mode', nextMode);
        render();
        ctx.toast?.(`再点一次切换为 ${nextMode} 花色并重开`, 'warning');
        return;
      }
      clearArms();
      selection = null;
      hint = null;
      runCommand({ type: 'SET_MODE', mode: nextMode });
      ctx.toast?.(`已切换到 ${nextMode} 花色模式`, 'info');
    }

    function requestInteraction() {
      runCommand({
        type: 'SET_INTERACTION',
        interaction: state.interaction === 'smart' ? 'manual' : 'smart',
      });
      ctx.toast?.(
        state.interaction === 'smart' ? '已切换到智能单点移牌' : '已切换到点选移牌',
        'info',
      );
    }

    function requestLandscape() {
      const next = !isLandscapeMode();
      landscape = next;
      if (typeof ctx.setLandscape === 'function') {
        ctx.setLandscape(next);
      } else {
        try {
          ctx.storage.updatePrefs?.({ spiderLandscape: next });
        } catch (_) {}
      }
      render();
      playSound('tap');
      ctx.toast?.(next ? '已进入横屏大桌模式' : '已切回竖屏布局', 'info');
    }

    function handleColumnTap(column, cardPos) {
      if (disposed || paused) return;
      if (state.status === 'won') {
        ctx.toast?.('本局已结束，点「新局」再来一局', 'info');
        return;
      }
      if (state.interaction === 'smart') {
        if (cardPos === undefined) return;
        runCommand({ type: 'SMART_TAP', column, cardPos });
        return;
      }

      if (selection) {
        if (selection.column === column) {
          selection = null;
          render();
          return;
        }
        runCommand({
          type: 'MOVE',
          from: { column: selection.column, cardPos: selection.cardPos },
          to: { column },
        });
        return;
      }

      if (cardPos === undefined) {
        if (state.cascades[column]?.length === 0) {
          ctx.toast?.('空列不能作为牌源', 'info');
        }
        return;
      }
      const run = getMovableRun(state, column, cardPos);
      if (!run) {
        playSound('sp_invalid');
        ctx.toast?.('只能选择同花色的连续降序牌段', 'info');
        return;
      }
      hint = null;
      selection = { column, cardPos, count: run.cards.length };
      render();
    }

    /* -------------------------------------------------------------- clicks */
    function onClick(ev) {
      if (disposed || paused) return;
      const target = ev?.target;
      const action = pickAction(target);
      if (action && !action.disabled) {
        const act = action.dataset?.act;
        if (act === 'undo') requestUndo();
        else if (act === 'hint') requestHint();
        else if (act === 'deal') requestDeal();
        else if (act === 'interaction') requestInteraction();
        else if (act === 'landscape') requestLandscape();
        else if (act === 'replay') requestReplay();
        else if (act === 'new' || act === 'overlay-new') requestNewGame();
        else if (act === 'mode') requestMode(Number(action.dataset?.spMode));
        return;
      }
      const location = pickColumnTap(target);
      if (!location) return;
      handleColumnTap(location.column, location.cardPos);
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
        case 'h':
          ev.preventDefault?.();
          requestHint();
          break;
        case 'm':
          ev.preventDefault?.();
          requestInteraction();
          break;
        case 'd':
          ev.preventDefault?.();
          requestDeal();
          break;
        case 'r':
          ev.preventDefault?.();
          requestReplay();
          break;
        case 'n':
          ev.preventDefault?.();
          requestNewGame();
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
    armTimer();

    function pauseInternal() {
      if (disposed) return;
      paused = true;
      clearTimer();
      clearArmTimer();
      selection = null;
      hint = null;
      replayArmed = false;
      newArmed = false;
      modeArmed = null;
      render();
      persist(true);
      lastTimerPersistAt = Date.now();
    }

    function teardown(options = {}) {
      if (disposed) return;
      if (!options.skipPersist) persist(true);
      disposed = true;
      paused = true;
      clearTimer();
      clearArmTimer();
      selection = null;
      hint = null;
      replayArmed = false;
      newArmed = false;
      modeArmed = null;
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
        lastTimerPersistAt = Date.now();
      },
      pause() {
        pauseInternal();
      },
      onPause() {
        pauseInternal();
      },
      resume() {
        if (disposed) return;
        paused = false;
        const nextLandscape = Boolean(ctx.getPrefs?.()?.spiderLandscape);
        if (nextLandscape !== landscape) {
          landscape = nextLandscape;
          render();
        }
        armTimer();
      },
      onResume() {
        if (disposed) return;
        paused = false;
        const nextLandscape = Boolean(ctx.getPrefs?.()?.spiderLandscape);
        if (nextLandscape !== landscape) {
          landscape = nextLandscape;
          render();
        }
        armTimer();
      },
      onPrefsChange(nextPrefs) {
        if (disposed) return;
        const hasFlag =
          nextPrefs && typeof nextPrefs === 'object' && 'spiderLandscape' in nextPrefs;
        const nextLandscape = Boolean(
          hasFlag ? nextPrefs.spiderLandscape : ctx.getPrefs?.()?.spiderLandscape,
        );
        if (nextLandscape !== landscape) {
          landscape = nextLandscape;
          render();
        }
      },
      unmount(options) {
        teardown(options);
      },
      destroy(options) {
        teardown(options);
      },
      __test: {
        getState: () => JSON.parse(JSON.stringify(state)),
        getHtml: () => root.innerHTML,
        getSelection: () => (selection ? { ...selection } : null),
        getHint: () => (hint ? JSON.parse(JSON.stringify(hint)) : null),
        dispatch: (command) => {
          runCommand(command);
          return JSON.parse(JSON.stringify(state));
        },
        tap: handleColumnTap,
        click: (act, options = {}) => {
          const target = {
            dataset: { act, ...(options.dataset || {}) },
            disabled: Boolean(options.disabled),
            closest(selector) {
              return selector === '[data-act]' ? target : null;
            },
          };
          onClick({ target });
        },
        undo: requestUndo,
        hint: requestHint,
        deal: requestDeal,
        replay: requestReplay,
        newGame: requestNewGame,
        toggleInteraction: requestInteraction,
        toggleLandscape: requestLandscape,
        isLandscape: isLandscapeMode,
        setMode: requestMode,
        isReplayArmed: () => replayArmed,
        isNewArmed: () => newArmed,
        isModeArmed: () => modeArmed,
        isTimerArmed: () => timerId !== null,
        tickTimer: () => {
          if (timerId !== null) clearTimer();
          if (state.status === 'playing' && !paused && !disposed) {
            runCommand(
              { type: 'TICK_ELAPSED', deltaMs: 1000 },
              { preserveArms: true, timerTick: true },
            );
          }
        },
        handleKey: (key, options = {}) => onKeyDown({ key, target: options.target, ...options }),
        listenerCount: () => {
          if (typeof root.listenerCount !== 'function') return 0;
          return root.listenerCount();
        },
      },
    };
  },
};
