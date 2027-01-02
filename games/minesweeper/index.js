/**
 * 无猜扫雷 controller: persistence, no-guess first click, pointer/touch
 * inverse long-press shortcuts, chording, timer lifecycle and keyboard
 * shortcuts.
 *
 * The import.meta.url query string is propagated to engine/ui so hot reload
 * cache-busts all three files together.
 */

const query = new URL(import.meta.url).search;
const {
  createInitialMinesweeperState,
  dispatchMinesweeperCommand,
  isValidMinesweeperState,
  normalizeBestTimes,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const ui = await import(new URL(`./ui.js${query}`, import.meta.url).href);

export const LONG_PRESS_MS = 380;
export const LONG_PRESS_MOVE_TOLERANCE_PX = 8;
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

function pickDataIndex(target) {
  if (!target) return null;
  let cell = null;
  if (typeof target.closest === 'function') {
    cell = target.closest('.spa-ms-cell[data-index]') || target.closest('[data-index]');
  }
  if (!cell && target.dataset && target.dataset.index !== undefined) cell = target;
  if (!cell || !cell.dataset) return null;
  const index = Number(cell.dataset.index);
  return Number.isInteger(index) ? index : null;
}

function pickAction(target) {
  if (!target) return null;
  if (typeof target.closest === 'function') {
    return target.closest('[data-act]');
  }
  return target.dataset?.act ? target : null;
}

function pointFromEvent(ev, explicitList) {
  const list = explicitList || ev?.changedTouches || ev?.touches;
  const touch = list?.[0] || {};
  const x = Number.isFinite(touch.clientX)
    ? touch.clientX
    : Number.isFinite(ev?.clientX)
      ? ev.clientX
      : Number(ev?.pageX) || 0;
  const y = Number.isFinite(touch.clientY)
    ? touch.clientY
    : Number.isFinite(ev?.clientY)
      ? ev.clientY
      : Number(ev?.pageY) || 0;
  return { x, y };
}

export const minesweeperGame = {
  id: 'minesweeper',
  name: '扫雷',
  icon: '💣',
  subtitle: '无猜版 · 六难度 · 挖雷/插旗切换 · 长按反向快捷操作 · 点数字快开',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidMinesweeperState,

  mount(ctx) {
    let saved = null;
    try {
      saved = ctx.storage.getGameData('minesweeper');
    } catch (_) {
      saved = null;
    }

    let state;
    if (saved !== null && saved !== undefined) {
      // The retired 竖屏 difficulty is not a valid state anymore, but it is a
      // known legacy save shape: salvage its best records and open 初级 instead
      // of treating a returning player like a corrupt-save crash.
      const legacyPortrait =
        typeof saved === 'object' && saved?.difficulty === 'portrait';
      if (!legacyPortrait && isValidMinesweeperState(saved)) {
        // Older saves only know a subset of difficulties; upgrade in place so
        // the newer records start clean without backing the save up.
        const normalizedBestTimes = normalizeBestTimes(saved.bestTimes);
        const upgraded = Object.keys(normalizedBestTimes).some(
          (key) => saved.bestTimes?.[key] !== normalizedBestTimes[key],
        );
        state = upgraded ? { ...saved, bestTimes: normalizedBestTimes } : saved;
        if (upgraded) {
          try {
            ctx.storage.setGameData('minesweeper', state);
          } catch (_) {}
        }
      } else if (legacyPortrait) {
        const bestTimes = normalizeBestTimes(saved.bestTimes);
        state = createInitialMinesweeperState({
          seed: Date.now(),
          mode: saved.mode,
          bestTimes,
        });
        try {
          ctx.storage.setGameData('minesweeper', state, { immediate: true });
        } catch (_) {}
        ctx.toast?.('旧版「竖屏」难度已下线，已切换到初级并保留最佳记录', 'info');
      } else {
        let backedUp = false;
        try {
          backedUp = Boolean(ctx.storage.backupCrashSnapshot?.('minesweeper:invalid_save'));
        } catch (_) {
          backedUp = false;
        }
        ctx.toast?.(
          backedUp
            ? '检测到损坏的扫雷存档，已自动备份并开启新局'
            : '检测到损坏的扫雷存档，已开启新局（备份失败）',
          'warning',
        );
        state = createInitialMinesweeperState({ seed: Date.now() });
        ctx.storage.setGameData('minesweeper', state, { immediate: true });
      }
    } else {
      state = createInitialMinesweeperState();
      ctx.storage.setGameData('minesweeper', state);
    }

    let disposed = false;
    let paused = false;
    let timerId = null;
    let lastTickAt = 0;
    let lastTimerPersistAt = Date.now();
    let resultHidden = false;
    let resetArmed = false;
    let difficultyArmed = null;
    let armTimeout = null;
    let press = null;
    let pressTimer = null;
    let suppressClickUntil = 0;
    let suppressClickIndex = null;
    let suppressContextUntil = 0;
    let suppressContextIndex = null;

    const root = document.createElement('div');
    root.className = 'spa-ms-host';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('扫雷');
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
        ctx.storage.setGameData('minesweeper', state, { immediate });
      } catch (_) {}
    }

    function clearPressTimer() {
      if (pressTimer !== null) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    }

    function clearArmTimer() {
      if (armTimeout !== null) {
        clearTimeout(armTimeout);
        armTimeout = null;
      }
    }

    function clearArms() {
      resetArmed = false;
      difficultyArmed = null;
      clearArmTimer();
    }

    function armTwoTap(kind, value = null) {
      clearArmTimer();
      if (kind === 'reset') {
        resetArmed = true;
        difficultyArmed = null;
      } else {
        difficultyArmed = value;
        resetArmed = false;
      }
      armTimeout = setTimeout(() => {
        armTimeout = null;
        if (disposed) return;
        resetArmed = false;
        difficultyArmed = null;
        render();
      }, TWO_TAP_CONFIRM_MS);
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

    function flushElapsed({ preserveArms = true, renderNow = false } = {}) {
      if (disposed || paused || state.status !== 'playing' || !lastTickAt) return;
      const now = Date.now();
      const deltaMs = Math.max(0, now - lastTickAt);
      lastTickAt = now;
      if (deltaMs <= 0) return;
      const result = dispatchMinesweeperCommand(state, { type: 'TICK_ELAPSED', deltaMs });
      state = result.state;
      if (renderNow) syncElapsedDisplay();
      if (!preserveArms) clearArms();
    }

    function armTimer() {
      if (disposed || paused || state.status !== 'playing') {
        clearTimer();
        return;
      }
      // Never cancel/restart on a move: fast taps must not freeze the clock.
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
        'minesweeper-timer',
      );
    }

    function handleEvent(ev) {
      switch (ev.type) {
        case 'FIRST_CLICK':
          break;
        case 'REVEALED':
          if (ev.openedIndices?.length) playSound('ms_reveal');
          break;
        case 'FLAG_TOGGLED':
          playSound('ms_flag');
          break;
        case 'CHORDED':
          playSound('ms_chord');
          break;
        case 'EXPLODED':
          playSound('ms_boom');
          ctx.onGameEvent?.({
            type: 'game_result',
            gameId: 'minesweeper',
            subId: state.difficulty || 'beginner',
            won: false,
          });
          break;
        case 'WON':
          playSound('ms_win');
          ctx.onGameEvent?.({
            type: 'game_result',
            gameId: 'minesweeper',
            subId: state.difficulty || 'beginner',
            won: true,
            timeSec: Math.max(1, Math.floor((Number(state.elapsedMs) || 0) / 1000)),
          });
          break;
        case 'GAME_RESET':
        case 'DIFFICULTY_SET':
          playSound('tap');
          break;
        case 'GAME_ENDED':
        case 'CHORD_NOOP':
        case 'FLAG_NOOP':
        case 'FLAGGED_PROTECTED':
        case 'MODE_SET':
        case 'ELAPSED_TICK':
        case 'INVALID_INDEX':
        default:
          break;
      }
    }

    function render({ resetScroll = false } = {}) {
      let scrollLeft = 0;
      let scrollTop = 0;
      let viewport = null;
      if (!resetScroll && typeof root.querySelector === 'function') {
        viewport = root.querySelector('[data-role="viewport"]');
        if (viewport) {
          scrollLeft = viewport.scrollLeft || 0;
          scrollTop = viewport.scrollTop || 0;
        }
      }
      root.innerHTML = ui.renderMarkup(state, { resetArmed, difficultyArmed, resultHidden });
      if (typeof root.querySelector === 'function') {
        const nextViewport = root.querySelector('[data-role="viewport"]');
        if (nextViewport) {
          nextViewport.scrollLeft = resetScroll ? 0 : scrollLeft;
          nextViewport.scrollTop = resetScroll ? 0 : scrollTop;
        }
      }
    }

    function syncElapsedDisplay() {
      const elapsedEl = root.querySelector?.('[data-role="elapsed"]');
      if (elapsedEl) elapsedEl.textContent = ui.formatElapsed(state.elapsedMs);
    }

    function runCommand(command, options = {}) {
      if (disposed) return null;
      const isTimerTick = command?.type === 'TICK_ELAPSED';
      const isResetCommand =
        command?.type === 'NEW_GAME' || command?.type === 'SET_DIFFICULTY';
      if (!isTimerTick && !isResetCommand && state.status === 'playing') {
        flushElapsed({ preserveArms: true, renderNow: false });
      }
      if (isResetCommand) {
        clearTimer();
      }
      const result = dispatchMinesweeperCommand(state, command);
      state = result.state;
      if (state.status === 'playing' || state.status === 'ready') resultHidden = false;
      if (!options.preserveArms) clearArms();
      for (const ev of result.events) handleEvent(ev);
      if (isTimerTick) {
        // Rebuilding a 720-cell 地狱 board every second interrupts scrolling
        // and touch gestures. Only the clock text changes here.
        syncElapsedDisplay();
        const now = Date.now();
        if (now - lastTimerPersistAt >= 5000) {
          lastTimerPersistAt = now;
          persist(false);
        }
      } else {
        persist(false);
        lastTimerPersistAt = Date.now();
        render({ resetScroll: isResetCommand });
      }
      armTimer();
      return result;
    }

    function requestReset() {
      if (state.status === 'playing' && !resetArmed) {
        armTwoTap('reset');
        render();
        return;
      }
      clearArms();
      runCommand({ type: 'NEW_GAME', seed: Date.now() });
    }

    function requestDifficulty(id) {
      if (state.difficulty === id) return;
      if (state.status === 'playing' && difficultyArmed !== id) {
        armTwoTap('difficulty', id);
        render();
        return;
      }
      clearArms();
      runCommand({ type: 'SET_DIFFICULTY', difficulty: id, seed: Date.now() });
    }

    function requestMode(mode) {
      if (mode !== 'dig' && mode !== 'flag') return;
      if (state.mode === mode) return;
      clearArms();
      runCommand({ type: 'SET_MODE', mode });
    }

    function tapCell(index) {
      if (index === null || index === undefined) return;
      clearArms();
      runCommand({ type: 'TAP_CELL', index });
    }

    function toggleFlag(index) {
      if (index === null || index === undefined) return;
      clearArms();
      runCommand({ type: 'TOGGLE_FLAG', index });
    }

    /* -------------------------------------------------------------- clicks */
    function onClick(ev) {
      if (disposed || paused) return;
      const target = ev?.target;
      const action = pickAction(target);
      if (action && !action.disabled) {
        const act = action.dataset?.act;
        if (act === 'view-board') {
          resultHidden = true;
          render();
          return;
        }
        if (act === 'difficulty') requestDifficulty(action.dataset.difficulty);
        else if (act === 'mode') requestMode(action.dataset.mode);
        else if (act === 'reset' || act === 'overlay-new') requestReset();
        return;
      }
      const index = pickDataIndex(target);
      if (index === null) return;
      if (
        Date.now() < suppressClickUntil &&
        (suppressClickIndex === null || suppressClickIndex === index)
      ) {
        suppressClickUntil = 0;
        suppressClickIndex = null;
        return;
      }
      tapCell(index);
    }

    /* ------------------------------------------- inverse long-press actions */
    function clearPressVisual() {
      if (press?.el?.classList?.remove) {
        press.el.classList.remove('is-pressing');
      }
    }

    function triggerLongPress() {
      if (!press || disposed || paused || press.moved) return false;
      if (state.status === 'won' || state.status === 'lost') return false;
      const index = press.index;
      press.longFired = true;
      press.suppressTrailingTap = true;
      suppressClickIndex = index;
      suppressClickUntil = Date.now() + 2500;
      // Android WebView fires contextmenu ~100ms after a long press. Remember
      // the cell so that native menu cannot run the short-tap action again.
      suppressContextIndex = index;
      suppressContextUntil = Date.now() + 1500;
      if (state.mode === 'flag') {
        // A flagged cell stays untouched: an accidental hold must never dig
        // through a flag and detonate the mine underneath.
        if (state.cellState[index] === 2) return true;
        clearArms();
        runCommand({ type: 'REVEAL_CELL', index });
      } else {
        toggleFlag(index);
      }
      return true;
    }

    function beginPress(ev) {
      if (disposed || paused) return;
      if (ev?.pointerType === 'mouse' && ev.button !== undefined && ev.button !== 0) return;
      const target = ev?.target;
      if (pickAction(target)) return;
      const index = pickDataIndex(target);
      if (index === null) return;
      if (index !== suppressClickIndex) suppressClickUntil = 0;
      if (state.cellState[index] === 1) return; // revealed cells never long-press
      const cellEl =
        typeof target?.closest === 'function'
          ? target.closest('.spa-ms-cell[data-index]') || target.closest('[data-index]')
          : target;
      cellEl?.classList?.add?.('is-pressing');
      const point = pointFromEvent(ev);
      press = { index, el: cellEl, x: point.x, y: point.y, moved: false, longFired: false };
      clearPressTimer();
      pressTimer = setTimeout(() => {
        pressTimer = null;
        triggerLongPress();
      }, LONG_PRESS_MS);
    }

    function movePress(ev) {
      if (!press) return;
      const point = pointFromEvent(ev);
      const dx = point.x - press.x;
      const dy = point.y - press.y;
      if (Math.hypot(dx, dy) > LONG_PRESS_MOVE_TOLERANCE_PX) {
        press.moved = true;
        clearPressVisual();
        clearPressTimer();
      }
    }

    function endPress() {
      clearPressTimer();
      clearPressVisual();
      if (press && (press.moved || press.longFired)) {
        suppressClickUntil = Date.now() + 450;
        suppressClickIndex = press.index;
      }
      press = null;
    }

    function onPointerDown(ev) {
      beginPress(ev);
    }

    function onPointerMove(ev) {
      movePress(ev);
    }

    function onPointerUp() {
      endPress();
    }

    function onPointerCancel() {
      clearPressTimer();
      clearPressVisual();
      if (press && press.longFired) {
        suppressClickUntil = Date.now() + 450;
        suppressClickIndex = press.index;
      }
      press = null;
    }

    function onTouchStart(ev) {
      beginPress(ev);
    }

    function onTouchMove(ev) {
      movePress(ev);
    }

    function onTouchEnd(ev) {
      if (press && !press.moved) {
        const point = pointFromEvent(ev);
        const dx = point.x - press.x;
        const dy = point.y - press.y;
        if (Math.hypot(dx, dy) > LONG_PRESS_MOVE_TOLERANCE_PX) press.moved = true;
      }
      endPress();
    }

    function onContextMenu(ev) {
      if (disposed || paused) return;
      const target = ev?.target;
      const index = pickDataIndex(target);
      const onBoard =
        index !== null ||
        (typeof target?.closest === 'function' &&
          Boolean(target.closest('.spa-ms-board') || target.closest('[data-role="board"]')));
      if (!onBoard) return;
      ev?.preventDefault?.();
      // Android fires contextmenu right after our long-press shortcut; do not
      // apply the right-click flag action a second time.
      if (press?.longFired) {
        suppressContextUntil = 0;
        suppressContextIndex = null;
        return;
      }
      if (
        Date.now() < suppressContextUntil &&
        (suppressContextIndex === null || suppressContextIndex === index)
      ) {
        suppressContextUntil = 0;
        suppressContextIndex = null;
        return;
      }
      if (index === null) return;
      if (state.status === 'won' || state.status === 'lost') return;
      if (state.cellState[index] === 1) return;
      toggleFlag(index);
    }

    /* ------------------------------------------------------------- keyboard */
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
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

      const key = typeof ev.key === 'string' ? ev.key : '';
      const lower = key.toLowerCase();
      if (lower === 'f') {
        ev.preventDefault?.();
        requestMode(state.mode === 'dig' ? 'flag' : 'dig');
      } else if (lower === 'r') {
        if (ev.repeat) return;
        ev.preventDefault?.();
        requestReset();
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
    bind(root, 'pointerdown', onPointerDown);
    bind(root, 'pointermove', onPointerMove);
    bind(root, 'pointerup', onPointerUp);
    bind(root, 'pointercancel', onPointerCancel);
    bind(root, 'contextmenu', onContextMenu);
    if (typeof globalThis.PointerEvent === 'undefined') {
      bind(root, 'touchstart', onTouchStart, { passive: true });
      bind(root, 'touchmove', onTouchMove, { passive: true });
      bind(root, 'touchend', onTouchEnd);
      bind(root, 'touchcancel', onPointerCancel);
      // Older desktop browsers without PointerEvent still get mouse hold.
      bind(root, 'mousedown', onPointerDown);
      bind(root, 'mousemove', onPointerMove);
      bind(root, 'mouseup', onPointerUp);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      // A desktop mouse can be dragged out of the board and released over the
      // title bar; without these, the 380ms hold timer would still fire and
      // plant a flag under the cursor. Document-level release always cancels.
      bind(document, 'pointerup', onPointerUp);
      bind(document, 'pointercancel', onPointerCancel);
      if (typeof globalThis.PointerEvent === 'undefined') {
        bind(document, 'touchend', onTouchEnd);
        bind(document, 'touchcancel', onPointerCancel);
      }
      bind(document, 'keydown', onKeyDown, { capture: true });
    }

    render();
    armTimer();

    const instance = {
      flush() {
        flushElapsed({ preserveArms: true, renderNow: true });
        persist(true);
        lastTimerPersistAt = Date.now();
      },
      pause() {
        flushElapsed({ preserveArms: true, renderNow: false });
        paused = true;
        clearTimer();
        clearPressTimer();
        clearPressVisual();
        press = null;
        clearArms();
        render();
        persist(true);
        lastTimerPersistAt = Date.now();
      },
      resume() {
        paused = false;
        armTimer();
      },
      unmount(opts) {
        if (disposed) return;
        if (!opts?.skipPersist) {
          flushElapsed({ preserveArms: true, renderNow: false });
          persist(true);
        }
        disposed = true;
        lastTimerPersistAt = Date.now();
        paused = true;
        clearTimer();
        clearPressTimer();
        clearArmTimer();
        press = null;
        for (const [target, type, fn, listenerOpts] of bound) {
          try {
            target.removeEventListener(type, fn, listenerOpts);
          } catch (_) {}
        }
        bound.length = 0;
        root.remove();
      },
      __test: {
        getState: () => JSON.parse(JSON.stringify(state)),
        getHtml: () => root.innerHTML,
        dispatch: (command) => {
          runCommand(command);
          return JSON.parse(JSON.stringify(state));
        },
        tap: tapCell,
        toggleFlag,
        setMode: requestMode,
        reset: requestReset,
        setDifficulty: requestDifficulty,
        isResetArmed: () => resetArmed,
        isDifficultyArmed: () => difficultyArmed,
        isTimerArmed: () => timerId !== null,
        tickTimer: () => {
          if (timerId !== null) clearTimer();
          if (state.status === 'playing' && !paused && !disposed) {
            runCommand({ type: 'TICK_ELAPSED', deltaMs: 1000 }, { preserveArms: true });
          }
        },
        beginPress: (index, x = 0, y = 0) =>
          beginPress({
            target: {
              dataset: { index: String(index) },
              closest: (selector) =>
                selector === '.spa-ms-cell[data-index]' || selector === '[data-index]'
                  ? { dataset: { index: String(index) }, disabled: false }
                  : null,
            },
            clientX: x,
            clientY: y,
            pointerType: 'touch',
          }),
        movePress: (x, y) => movePress({ clientX: x, clientY: y }),
        endPress,
        advanceLongPress: () => {
          if (pressTimer !== null) {
            clearTimeout(pressTimer);
            pressTimer = null;
            triggerLongPress();
          }
        },
        handleKey: (key, opts = {}) =>
          onKeyDown({ key, target: opts.target, ...opts }),
        listenerCount: () => {
          if (typeof root.listenerCount !== 'function') return 0;
          return root.listenerCount();
        },
      },
    };
    instance.destroy = instance.unmount;
    return instance;
  },
};