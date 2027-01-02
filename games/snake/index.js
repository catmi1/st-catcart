/**
 * Snake controller: persistence, direction queue input, continuous swipe
 * gestures, foldable thumb D-pad, auto-pause lifecycle and sound mapping.
 *
 * The import.meta.url query string is propagated to engine/ui so hot reload
 * busts all three Snake files together.
 */

const query = new URL(import.meta.url).search;
const {
  createInitialSnakeState,
  dispatchSnakeCommand,
  isValidSnakeState,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const ui = await import(new URL(`./ui.js${query}`, import.meta.url).href);

export const SWIPE_THRESHOLD_PX = 18;
export const MODE_CONFIRM_MS = 3000;
export const SCORE_FLASH_MS = 620;
export const DPAD_CLICK_DEDUPE_MS = 600;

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

function isButtonTarget(target) {
  if (!target) return false;
  const tag = String(target.tagName || '').toUpperCase();
  return tag === 'BUTTON' || tag === 'A' || tag === 'INPUT';
}

function closestFrom(target, selector) {
  if (!target) return null;
  if (typeof target.closest === 'function') {
    const found = target.closest(selector);
    if (found) return found;
  }
  if (target.dataset) {
    if (selector === '[data-act]' && target.dataset.act !== undefined) return target;
    if (selector === '[data-mode]' && target.dataset.mode !== undefined) return target;
    if (selector === '[data-dir]' && target.dataset.dir !== undefined) return target;
  }
  return null;
}

// The board also carries data-mode (so CSS can restyle the field per mode),
// but it is a swipe surface, not a mode switch. Resolve the real control and
// fall back to null for the board container so board swipes keep working.
function closestControlMode(target) {
  const el = closestFrom(target, '[data-mode]');
  if (!el) return null;
  if (el.classList?.contains?.('spa-sn-board') || el.dataset?.role === 'board') return null;
  // Real DOM mode switches are .spa-sn-mode-opt buttons. Use simple selectors
  // so the lightweight test mocks (which only understand 'button',
  // '[data-mode]', ...) resolve them the same way.
  if (typeof el.closest === 'function') {
    if (el.closest('button') || el.closest('.spa-sn-mode-opt')) return el;
    // A non-button [data-mode] host that is not a defined mode control must
    // not swallow board gestures.
    return null;
  }
  return el;
}

export function resolveSwipeDirection(dx, dy, threshold = SWIPE_THRESHOLD_PX) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  if (dx === 0 && dy === 0) return null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return null;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
}

function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

export const snakeGame = {
  id: 'snake',
  name: '贪吃蛇',
  icon: '🐍',
  subtitle: '拐点缓冲防反杀 · 单键切换撞墙/穿墙 · 限时金果',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidSnakeState,

  mount(ctx) {
    let saved = null;
    try {
      saved = ctx.storage.getGameData('snake');
    } catch (_) {
      saved = null;
    }

    let state;
    let rewroteLoadedSave = false;
    if (saved !== null && saved !== undefined) {
      if (isValidSnakeState(saved)) {
        state = saved;
        // Leaving a run active across a tab/game switch must not resume behind
        // the player's back. Rehydrate as paused and let them continue.
        if (state.status === 'playing') {
          const paused = dispatchSnakeCommand(state, { type: 'PAUSE' });
          if (paused.state.status === 'paused') {
            state = paused.state;
            rewroteLoadedSave = true;
          }
        }
      } else {
        let backedUp = false;
        try {
          backedUp = Boolean(ctx.storage.backupCrashSnapshot?.('snake:invalid_save'));
        } catch (_) {
          backedUp = false;
        }
        ctx.toast?.(
          backedUp
            ? '检测到损坏的贪吃蛇存档，已自动备份并开启新局'
            : '检测到损坏的贪吃蛇存档，已开启新局（备份失败）',
          'warning',
        );
        state = createInitialSnakeState({ seed: Date.now() });
        try {
          ctx.storage.setGameData('snake', state, { immediate: true });
        } catch (_) {}
      }
    } else {
      state = createInitialSnakeState();
      try {
        ctx.storage.setGameData('snake', state);
      } catch (_) {}
    }

    let disposed = false;
    let tickTimer = null;
    let gesture = null;
    let modeArmed = null;
    let restartArmed = false;
    let scoreFlash = null;
    let scoreFlashSeq = 0;
    let lastDpadPointerAt = 0;
    let lastPointerDownAt = 0;
    const uiTimeouts = new Set();
    const bound = [];

    const root = document.createElement('div');
    root.className = 'spa-sn';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('贪吃蛇');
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
        ctx.storage.setGameData('snake', state, { immediate });
      } catch (_) {}
    }

    function later(fn, delay) {
      const id = setTimeout(() => {
        uiTimeouts.delete(id);
        if (!disposed) fn();
      }, delay);
      uiTimeouts.add(id);
      return id;
    }

    function clearLater(id) {
      if (id === null || id === undefined) return;
      clearTimeout(id);
      uiTimeouts.delete(id);
    }

    /* ---------------------------------------------------------- timers */
    function cancelScheduled(handle) {
      if (!handle) return;
      try {
        if (handle.kind === 'scheduler') {
          ctx.scheduler?.cancel?.(handle.id);
        } else {
          clearTimeout(handle.id);
        }
      } catch (_) {}
    }

    function clearTick() {
      if (tickTimer !== null) {
        cancelScheduled(tickTimer);
        tickTimer = null;
      }
    }

    function scheduleTick() {
      clearTick();
      if (disposed || state.status !== 'playing') return;
      const delay = Math.max(16, Math.round(Number(state.tickMs) || 185));
      const run = () => {
        tickTimer = null;
        if (disposed || state.status !== 'playing') return;
        const result = dispatchSnakeCommand(state, { type: 'TICK' });
        state = result.state;
        handleEvents(result.events);
        const terminal = state.status === 'lost' || state.status === 'won';
        const scored = result.events.some((event) => event.type === 'ATE_FOOD');
        // Lock in new high scores immediately; ordinary steps stay debounced.
        persist(terminal || scored);
        render();
        if (state.status === 'playing') scheduleTick();
      };
      if (ctx.scheduler && typeof ctx.scheduler.schedule === 'function') {
        tickTimer = {
          kind: 'scheduler',
          id: ctx.scheduler.schedule(run, delay, 'snake-tick'),
        };
      } else {
        tickTimer = { kind: 'timeout', id: setTimeout(run, delay) };
      }
    }

    /* ----------------------------------------------------------- flash */
    let scoreFlashTimer = null;

    function clearScoreFlashTimer() {
      if (scoreFlashTimer !== null) {
        clearLater(scoreFlashTimer);
        scoreFlashTimer = null;
      }
    }

    function flashScore(value, kind) {
      scoreFlashSeq += 1;
      scoreFlash = { id: scoreFlashSeq, value, kind };
      clearScoreFlashTimer();
      scoreFlashTimer = later(() => {
        scoreFlashTimer = null;
        scoreFlash = null;
        render();
      }, SCORE_FLASH_MS);
    }

    /* ------------------------------------------------------ mode confirm */
    let modeTimer = null;
    let restartTimer = null;
    function clearModeArm() {
      modeArmed = null;
      if (modeTimer !== null) {
        clearLater(modeTimer);
        modeTimer = null;
      }
    }

    function clearRestartArm() {
      restartArmed = false;
      if (restartTimer !== null) {
        clearLater(restartTimer);
        restartTimer = null;
      }
    }

    function armMode(mode) {
      clearModeArm();
      clearRestartArm();
      modeArmed = mode;
      modeTimer = later(() => {
        modeTimer = null;
        modeArmed = null;
        render();
      }, MODE_CONFIRM_MS);
    }

    function armRestart() {
      clearModeArm();
      clearRestartArm();
      restartArmed = true;
      restartTimer = later(() => {
        restartTimer = null;
        restartArmed = false;
        render();
      }, MODE_CONFIRM_MS);
    }

    /* ------------------------------------------------------------ events */
    function handleEvents(events) {
      let turnSoundPlayed = false;
      for (const event of events) {
        switch (event.type) {
          case 'TURN_QUEUED':
          case 'STARTED':
            if (!turnSoundPlayed) {
              playSound('sn_turn');
              turnSoundPlayed = true;
            }
            break;
          case 'ATE_FOOD':
            playSound(event.kind === 'bonus' ? 'sn_bonus' : 'sn_eat');
            flashScore(event.value, event.kind);
            break;
          case 'GAME_OVER':
            playSound('sn_gameover');
            ctx.onGameEvent?.({
              type: 'game_result',
              gameId: 'snake',
              subId: state.mode === 'wrap' ? 'wrap' : 'classic',
              won: false,
              score: Number(state.score) || 0,
              snakeLength: Array.isArray(state.snake) ? state.snake.length : 0,
            });
            break;
          case 'WON':
            playSound('sn_win');
            ctx.onGameEvent?.({
              type: 'game_result',
              gameId: 'snake',
              subId: state.mode === 'wrap' ? 'wrap' : 'classic',
              won: true,
              score: Number(state.score) || 0,
              snakeLength: Array.isArray(state.snake) ? state.snake.length : 0,
            });
            break;
          case 'NEW_GAME':
            clearModeArm();
            break;
          default:
            break;
        }
      }
    }

    /* ----------------------------------------------------------- render */
    /**
     * Tick rendering must never replace `.spa-sn-board` / `.spa-sn-field`
     * while a thumb is dragging across it: a fresh innerHTML aborts the
     * active touch gesture in mobile browsers. Real DOM roots therefore patch
     * the stable shell in place; lightweight test roots without querySelector
     * keep the old string fallback.
     */
    /**
     * Cache the last dock / D-pad markup. A normal movement tick only changes
     * the board; replacing these interactive rows would destroy the <button>
     * nodes under the player's finger and drop the tap. Only structurally
     * changed chrome is re-injected.
     */
    let lastHudKey = null;
    let lastDockHtml = null;
    let lastDpadHtml = null;

    function computeHudKey() {
      const flashKey = scoreFlash ? `${scoreFlash.id || 0}:${scoreFlash.value}:${scoreFlash.kind}` : '0';
      return `${state.score}|${state.bestScore}|${state.snake.length}|${state.tickMs}|${flashKey}`;
    }

    function patchRoot() {
      if (typeof root.querySelector !== 'function') return false;
      const top = root.querySelector('.spa-sn-top');
      const stage = top?.querySelector?.('.spa-sn-stage');
      const board = stage?.querySelector?.('.spa-sn-board');
      const field = board?.querySelector?.('.spa-sn-field');
      const hud = top?.querySelector?.('.spa-sn-hud');
      const dock = top?.querySelector?.('.spa-sn-dock');
      const ribbon = stage?.querySelector?.('.spa-sn-ribbon');
      const overlay = stage?.querySelector?.('.spa-sn-overlay');
      const dpad = root.querySelector('.spa-sn-dpad-wrap');
      const tip = root.querySelector('.spa-sn-tip');
      if (!top || !stage || !board || !field || !hud || !dock || !ribbon || !dpad || !tip) {
        return false;
      }
      const overlayHtml = ui.renderOverlay(state);
      const insertOverlay = !overlay && Boolean(overlayHtml);
      if (insertOverlay && typeof stage.insertAdjacentHTML !== 'function') return false;

      const nextHudKey = computeHudKey();
      if (nextHudKey !== lastHudKey) {
        hud.outerHTML = ui.renderHud(state, { scoreFlash });
        lastHudKey = nextHudKey;
      }
      const nextDockHtml = ui.renderDock(state, { modeArmed, restartArmed });
      if (nextDockHtml !== lastDockHtml) {
        dock.outerHTML = nextDockHtml;
        lastDockHtml = nextDockHtml;
      }

      const wrap = state.mode === 'wrap';
      board.classList?.toggle?.('is-wrap', wrap);
      if (board.dataset) board.dataset.mode = state.mode;
      board.setAttribute?.('aria-label', ui.boardAriaLabel(state));
      const nextSize = String(state.size);
      if (field.style?.getPropertyValue?.('--sn-size') !== nextSize) {
        field.style?.setProperty?.('--sn-size', nextSize);
      }
      field.innerHTML = ui.renderBoardContents(state);

      ribbon.outerHTML = ui.renderRibbon(state);
      if (insertOverlay) {
        stage.insertAdjacentHTML('beforeend', overlayHtml);
      } else if (overlay && overlayHtml) {
        overlay.outerHTML = overlayHtml;
      } else if (overlay) {
        overlay.remove?.();
      }
      const nextDpadHtml = ui.renderDpad(state);
      if (nextDpadHtml !== lastDpadHtml) {
        dpad.outerHTML = nextDpadHtml;
        lastDpadHtml = nextDpadHtml;
      }
      tip.outerHTML = ui.renderTip(state);
      return true;
    }

    function render() {
      root.classList?.toggle?.('is-dpad-collapsed', Boolean(state.dpadCollapsed));
      if (patchRoot()) return;
      root.innerHTML = ui.renderMarkup(state, { scoreFlash, modeArmed, restartArmed });
      // Keep the cache in sync with the freshly-built markup so the next tick
      // does not replace interactive nodes that were just created.
      lastHudKey = computeHudKey();
      lastDockHtml = ui.renderDock(state, { modeArmed, restartArmed });
      lastDpadHtml = ui.renderDpad(state);
    }

    function runCommand(command, { persistMode = 'debounced', renderNow = true } = {}) {
      const result = dispatchSnakeCommand(state, command);
      state = result.state;
      handleEvents(result.events);
      if (persistMode === 'immediate') persist(true);
      else if (persistMode === 'debounced') persist(false);
      if (renderNow) render();
      return result;
    }

    /* --------------------------------------------------------- controls */
    function clearModeForInput() {
      if (modeArmed !== null) {
        clearModeArm();
      }
      if (restartArmed) {
        clearRestartArm();
      }
    }

    function startGame() {
      if (disposed) return;
      if (state.status === 'paused') {
        resumeGame();
        return;
      }
      if (state.status !== 'ready') return;
      clearModeForInput();
      runCommand({ type: 'START' }, { persistMode: 'debounced' });
      scheduleTick();
    }

    function resumeGame() {
      if (disposed) return;
      if (state.status === 'ready') {
        startGame();
        return;
      }
      if (state.status !== 'paused') return;
      clearModeForInput();
      runCommand({ type: 'RESUME' }, { persistMode: 'debounced' });
      scheduleTick();
    }

    function pauseGame() {
      if (disposed) return;
      if (state.status !== 'playing') {
        persist(true);
        render();
        return;
      }
      clearTick();
      runCommand({ type: 'PAUSE' }, { persistMode: 'immediate' });
    }

    function togglePause() {
      if (disposed) return;
      if (state.status === 'ready') {
        startGame();
      } else if (state.status === 'playing') {
        pauseGame();
      } else if (state.status === 'paused') {
        resumeGame();
      } else {
        restartGame();
      }
    }

    function restartGame(mode = state.mode) {
      if (disposed) return;
      clearTick();
      clearModeArm();
      clearRestartArm();
      clearScoreFlashTimer();
      scoreFlash = null;
      runCommand(
        { type: 'NEW_GAME', mode },
        { persistMode: 'immediate' },
      );
    }

    function requestRestart({ force = false } = {}) {
      if (disposed) return;
      const inProgress =
        (state.status === 'playing' || state.status === 'paused') &&
        (Number(state.moves) || 0) > 0;
      if (!force && inProgress && !restartArmed) {
        armRestart();
        render();
        return;
      }
      restartGame();
    }

    function turn(direction) {
      if (disposed || !direction) return;
      if (state.status === 'lost' || state.status === 'won') return;
      clearModeForInput();

      let next = state;
      if (next.status === 'paused') {
        const resumed = dispatchSnakeCommand(next, { type: 'RESUME' });
        if (resumed.state.status === 'playing') {
          next = resumed.state;
          handleEvents(resumed.events);
        }
      }
      if (next.status === 'ready' || next.status === 'playing') {
        const result = dispatchSnakeCommand(next, { type: 'TURN', direction });
        next = result.state;
        handleEvents(result.events);
      }
      state = next;
      persist(false);
      render();
      if (state.status === 'playing' && tickTimer === null) scheduleTick();
    }

    function requestMode(mode) {
      if (disposed || !ui.MODE_LABELS[mode]) return;
      if (state.status === 'playing' || state.status === 'paused') {
        if (state.mode === mode) {
          clearModeArm();
          render();
          return;
        }
        if (modeArmed !== mode) {
          armMode(mode);
          render();
          return;
        }
        clearModeArm();
        restartGame(mode);
        return;
      }

      if (state.mode === mode && state.status === 'ready') return;
      clearModeArm();
      restartGame(mode);
    }

    function toggleDpad() {
      runCommand({ type: 'TOGGLE_DPAD' }, { persistMode: 'debounced' });
    }

    function tapStart() {
      if (state.status === 'ready') startGame();
      else if (state.status === 'paused') resumeGame();
    }

    function isFinePointerSession() {
      const win = globalThis.window;
      if (!win || typeof win.matchMedia !== 'function') return false;
      try {
        const query = win.matchMedia('(pointer: fine)');
        return Boolean(query && query.matches);
      } catch (_) {
        return false;
      }
    }

    function onWindowBlur() {
      if (disposed) return;
      // Same desktop-only guard as Tetris: Alt-Tab on a mouse session pauses,
      // while touch devices (rotation, system popups) keep playing.
      if (state.status === 'playing' && isFinePointerSession()) {
        pauseInternal();
      }
    }

    function pauseInternal() {
      if (disposed) return;
      clearTick();
      clearModeArm();
      clearRestartArm();
      if (gesture) {
        releaseCapture(gesture.pointerId);
        gesture = null;
      }
      if (state.status === 'playing') {
        const paused = dispatchSnakeCommand(state, { type: 'PAUSE' });
        state = paused.state;
        handleEvents(paused.events);
      }
      persist(true);
      render();
    }

    /* ------------------------------------------------------------ clicks */
    function onClick(ev) {
      if (disposed) return;
      const target = ev?.target;
      if (target?.disabled) return;

      const dirBtn = closestFrom(target, '[data-dir]');
      if (dirBtn) {
        // Pointer/touch already handled the press. Only keyboard-generated
        // clicks (detail === 0) use the click path.
        if (ev?.detail === 0) turn(dirBtn.dataset.dir);
        return;
      }

      const modeBtn = closestControlMode(target);
      if (modeBtn) {
        requestMode(modeBtn.dataset.mode);
        return;
      }

      const actBtn = closestFrom(target, '[data-act]');
      if (!actBtn) return;
      const act = actBtn.dataset.act;
      // D-pad presses act on pointerdown and the browser then dispatches a
      // synthetic click. A render in between can rewrite the button's
      // data-act (start -> pause), so dedupe by the D-pad + time window
      // instead of comparing act names. Keyboard clicks (detail === 0) and
      // clicks without a preceding pointerdown still run normally.
      if (
        ev?.detail !== 0 &&
        isDpadActionTarget(actBtn) &&
        Date.now() - lastDpadPointerAt < DPAD_CLICK_DEDUPE_MS
      ) {
        return;
      }
      performAction(act, actBtn);
    }

    function performAction(act, sourceEl = null) {
      switch (act) {
        case 'start':
          startGame();
          break;
        case 'resume':
          resumeGame();
          break;
        case 'pause':
          pauseGame();
          break;
        case 'restart': {
          const fromOverlay = Boolean(sourceEl && closestFrom(sourceEl, '.spa-sn-overlay'));
          requestRestart({ force: fromOverlay });
          break;
        }
        case 'toggle-dpad':
          toggleDpad();
          break;
        default:
          break;
      }
    }

    function isDpadActionTarget(element) {
      if (!element) return false;
      if (element.classList?.contains?.('is-center')) return true;
      if (element.closest?.('.spa-sn-dpad')) return true;
      return false;
    }

    /* ----------------------------------------------------------- pointer */
    const GESTURE_SURFACES = [
      '.spa-sn',
      '.spa-sn-board',
      '.spa-sn-stage',
      '.spa-sn-overlay',
      '.spa-sn-overlay-card',
      '.spa-sn-top',
      '.spa-sn-tip',
      '.spa-sn-dpad-wrap',
    ];

    function targetStartsBoardGesture(target) {
      if (!target) return true;
      if (target === root || target === ctx.container) return true;
      // Every real control keeps owning its own tap; everything else inside
      // the cartridge (or the empty container gutter) is a swipe surface.
      if (
        closestFrom(target, 'button') ||
        closestFrom(target, '[data-act]') ||
        closestControlMode(target) ||
        closestFrom(target, '[data-dir]')
      ) {
        return false;
      }
      if (typeof target.closest === 'function') {
        for (const selector of GESTURE_SURFACES) {
          if (target.closest(selector)) return true;
        }
      }
      for (const selector of GESTURE_SURFACES) {
        if (target.classList?.contains?.(selector.slice(1))) return true;
      }
      return false;
    }

    function isTargetInsideRoot(target) {
      if (!target) return false;
      if (target === root) return true;
      if (typeof root.contains === 'function' && root.contains(target)) return true;
      return false;
    }

    function findTrackedTouch(touchList, touchId) {
      if (!touchList || touchList.length === 0) return null;
      if (touchId === null || touchId === undefined) return touchList[0];
      for (let i = 0; i < touchList.length; i += 1) {
        if (touchList[i]?.identifier === touchId) return touchList[i];
      }
      return null;
    }

    function pointFromEvent(ev, touchList, touchId = null) {
      const touch =
        findTrackedTouch(touchList, touchId) ||
        findTrackedTouch(ev?.changedTouches, touchId) ||
        findTrackedTouch(ev?.touches, touchId) ||
        {};
      const pick = (axis) => {
        if (Number.isFinite(touch[`client${axis}`])) return touch[`client${axis}`];
        if (Number.isFinite(ev?.[`client${axis}`])) return ev[`client${axis}`];
        return Number(ev?.[`page${axis}`]) || 0;
      };
      return { x: pick('X'), y: pick('Y') };
    }

    function beginGesture(x, y, pointerId = null, touchId = null) {
      gesture = {
        pointerId,
        touchId,
        touch: pointerId === null,
        startX: x,
        startY: y,
        anchorX: x,
        anchorY: y,
        moved: false,
      };
    }

    function processGesturePoint(x, y) {
      if (!gesture) return false;
      const direction = resolveSwipeDirection(x - gesture.anchorX, y - gesture.anchorY);
      if (!direction) return false;
      gesture.anchorX = x;
      gesture.anchorY = y;
      gesture.moved = true;
      turn(direction);
      return true;
    }

    function releaseCapture(pointerId) {
      if (pointerId === null || pointerId === undefined) return;
      try {
        root.releasePointerCapture?.(pointerId);
      } catch (_) {}
    }

    function onPointerDown(ev) {
      if (disposed) return;
      lastPointerDownAt = Date.now();
      if (ev?.pointerType === 'mouse' && ev.button !== undefined && ev.button !== 0) return;
      const dirBtn = closestFrom(ev?.target, '[data-dir]');
      if (dirBtn) {
        ev?.preventDefault?.();
        turn(dirBtn.dataset.dir);
        return;
      }
      const dpadAct = closestFrom(ev?.target, '[data-act]');
      if (isDpadActionTarget(dpadAct)) {
        ev?.preventDefault?.();
        lastDpadPointerAt = Date.now();
        performAction(dpadAct.dataset.act, dpadAct);
        return;
      }
      if (!targetStartsBoardGesture(ev?.target)) return;
      // Only track one active finger on the board at a time; a second finger
      // landing elsewhere must never overwrite the origin or hijack the swipe.
      if (gesture) {
        ev?.preventDefault?.();
        return;
      }
      const point = pointFromEvent(ev);
      beginGesture(point.x, point.y, ev?.pointerId ?? null, null);
      try {
        if (ev?.pointerId !== undefined) root.setPointerCapture?.(ev.pointerId);
      } catch (_) {}
      ev?.preventDefault?.();
    }

    function onPointerMove(ev) {
      if (!gesture) return;
      if (
        gesture.pointerId !== null &&
        ev?.pointerId !== undefined &&
        ev.pointerId !== gesture.pointerId
      ) {
        return;
      }
      ev?.preventDefault?.();
      const point = pointFromEvent(ev);
      processGesturePoint(point.x, point.y);
    }

    function finishPointerGesture(ev) {
      if (!gesture) return;
      if (
        gesture.pointerId !== null &&
        ev?.pointerId !== undefined &&
        ev.pointerId !== gesture.pointerId
      ) {
        return;
      }
      const pointerId = gesture.pointerId;
      const wasMoved = gesture.moved;
      const point = pointFromEvent(ev);
      const movedAtEnd = processGesturePoint(point.x, point.y);
      const tapped = !wasMoved && !movedAtEnd;
      gesture = null;
      releaseCapture(pointerId);
      if (tapped) tapStart();
    }

    function onPointerUp(ev) {
      finishPointerGesture(ev);
    }

    function onPointerCancel(ev) {
      if (!gesture) return;
      if (
        gesture.pointerId !== null &&
        ev?.pointerId !== undefined &&
        ev.pointerId !== gesture.pointerId
      ) {
        return;
      }
      releaseCapture(gesture.pointerId);
      // A cancelled touch pointer is exactly the moment mobile browsers hand
      // control to their scroll/swipe recogniser. Keep the gesture alive as a
      // touch fallback so the passive:false touchmove guard can still steer;
      // touchend / touchcancel (or the next pointerdown) retire it.
      if (gesture.touch || ev?.pointerType === 'touch') {
        gesture.pointerId = null;
        gesture.touch = true;
        return;
      }
      gesture = null;
    }

    function onTouchStart(ev) {
      if (disposed) return;
      const target = ev?.target;
      const primaryTouch = ev?.changedTouches?.[0] || ev?.touches?.[0] || null;
      const incomingTouchId =
        primaryTouch && primaryTouch.identifier !== undefined ? primaryTouch.identifier : null;
      // On PointerEvent-capable browsers the same finger emits pointerdown
      // immediately before touchstart. The pointer path already acted; only
      // hand the live gesture over to touch so a later pointercancel cannot
      // kill it, otherwise the D-pad would fire twice.
      const pointerRecent = Date.now() - lastPointerDownAt < 700;
      if (pointerRecent) {
        if (gesture) {
          ev?.preventDefault?.();
          // Only bind touchId on the first finger's handoff; never let a 2nd
          // finger overwrite the primary finger's touchId.
          if (gesture.touchId === null && (!ev?.touches || ev.touches.length <= 1)) {
            gesture.pointerId = null;
            gesture.touchId = incomingTouchId;
            gesture.touch = true;
          }
          return;
        }
        // The pointer handler already fired a control tap; never double it.
        if (
          closestFrom(target, 'button') ||
          closestFrom(target, '[data-act]') ||
          closestControlMode(target) ||
          closestFrom(target, '[data-dir]')
        ) {
          return;
        }
      }
      const dirBtn = closestFrom(target, '[data-dir]');
      if (dirBtn) {
        ev?.preventDefault?.();
        turn(dirBtn.dataset.dir);
        return;
      }
      const dpadAct = closestFrom(target, '[data-act]');
      if (isDpadActionTarget(dpadAct)) {
        ev?.preventDefault?.();
        lastDpadPointerAt = Date.now();
        performAction(dpadAct.dataset.act, dpadAct);
        return;
      }
      if (!targetStartsBoardGesture(target)) return;
      ev?.preventDefault?.();
      if (gesture) {
        if (gesture.touchId === null && (!ev?.touches || ev.touches.length <= 1)) {
          gesture.pointerId = null;
          gesture.touchId = incomingTouchId;
          gesture.touch = true;
        }
        return;
      }
      const point = pointFromEvent(ev, ev?.touches, incomingTouchId);
      beginGesture(point.x, point.y, null, incomingTouchId);
    }

    function onTouchMove(ev) {
      if (!gesture) return;
      if (gesture.touchId !== null && !findTrackedTouch(ev?.touches, gesture.touchId)) {
        return;
      }
      // Never let the page or SillyTavern's chat swipe steal a live thumb:
      // both preventDefault and stopPropagation are required.
      ev?.preventDefault?.();
      ev?.stopPropagation?.();
      const point = pointFromEvent(ev, ev?.touches, gesture.touchId);
      processGesturePoint(point.x, point.y);
    }

    function onTouchEnd(ev) {
      if (!gesture) return;
      if (gesture.touchId !== null && !findTrackedTouch(ev?.changedTouches, gesture.touchId)) {
        return;
      }
      const wasMoved = gesture.moved;
      const point = pointFromEvent(ev, ev?.changedTouches, gesture.touchId);
      const movedAtEnd = processGesturePoint(point.x, point.y);
      releaseCapture(gesture.pointerId);
      gesture = null;
      if (!wasMoved && !movedAtEnd) tapStart();
    }

    function onTouchCancel(ev) {
      if (!gesture) return;
      if (gesture.touchId !== null && ev?.changedTouches && !findTrackedTouch(ev.changedTouches, gesture.touchId)) {
        return;
      }
      releaseCapture(gesture.pointerId);
      gesture = null;
    }

    function onContainerPointerDown(ev) {
      if (disposed) return;
      if (isTargetInsideRoot(ev?.target)) return;
      onPointerDown(ev);
    }

    function onContainerTouchStart(ev) {
      if (disposed) return;
      if (isTargetInsideRoot(ev?.target)) return;
      onTouchStart(ev);
    }

    /* ---------------------------------------------------------- keyboard */
    function onKeyDown(ev) {
      if (!ev || disposed) return;
      if (globalThis.document?.querySelector?.('.spa-drawer:not([hidden])')) return;
      if (root.closest?.('.spa-backdrop[hidden]')) return;
      if (isEditableTarget(ev.target)) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

      const key = typeof ev.key === 'string' ? ev.key : '';
      const lower = key.toLowerCase();
      const repeat = Boolean(ev.repeat);

      if (
        isButtonTarget(ev.target) &&
        (lower === ' ' || lower === 'space' || lower === 'spacebar' || lower === 'enter')
      ) {
        // Let the focused button activate itself.
        return;
      }

      switch (lower) {
        case 'arrowup':
        case 'w':
          ev.preventDefault?.();
          turn('up');
          break;
        case 'arrowdown':
        case 's':
          ev.preventDefault?.();
          turn('down');
          break;
        case 'arrowleft':
        case 'a':
          ev.preventDefault?.();
          turn('left');
          break;
        case 'arrowright':
        case 'd':
          ev.preventDefault?.();
          turn('right');
          break;
        case ' ':
        case 'space':
        case 'spacebar':
        case 'p':
          if (repeat) return;
          ev.preventDefault?.();
          togglePause();
          break;
        case 'r':
          if (repeat) return;
          ev.preventDefault?.();
          requestRestart();
          break;
        case 'escape':
          if (repeat) return;
          if (state.status === 'playing') {
            ev.preventDefault?.();
            pauseGame();
          }
          break;
        default:
          break;
      }
    }

    /* ------------------------------------------------------ wire & boot */
    function bind(target, type, fn, opts) {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, fn, opts);
      bound.push([target, type, fn, opts]);
    }

    // Pointer moves/ups also run on window (document in headless tests) so a
    // finger that leaves the board cannot orphan the gesture when capture is
    // unavailable. Root listeners stay for the existing controller API.
    const pointerScope =
      typeof globalThis.window?.addEventListener === 'function'
        ? globalThis.window
        : typeof document !== 'undefined' && typeof document.addEventListener === 'function'
          ? document
          : null;

    bind(root, 'click', onClick);
    bind(root, 'pointerdown', onPointerDown);
    bind(root, 'pointermove', onPointerMove);
    bind(root, 'pointerup', onPointerUp);
    bind(root, 'pointercancel', onPointerCancel);
    // Touch is always wired: touchmove is the passive:false scroll guard even
    // on PointerEvent browsers, and touchstart/end keep swiping usable when a
    // pointer is cancelled by the host WebView.
    bind(root, 'touchstart', onTouchStart, { passive: false });
    bind(root, 'touchmove', onTouchMove, { passive: false });
    bind(root, 'touchend', onTouchEnd);
    bind(root, 'touchcancel', onTouchCancel);
    bind(ctx.container, 'pointerdown', onContainerPointerDown);
    bind(ctx.container, 'touchstart', onContainerTouchStart, { passive: false });
    bind(ctx.container, 'touchmove', onTouchMove, { passive: false });
    // The gutter starts gestures too, so it must also finish them: without
    // these a swipe that starts outside root leaves `gesture` stuck live.
    bind(ctx.container, 'touchend', onTouchEnd);
    bind(ctx.container, 'touchcancel', onTouchCancel);
    if (pointerScope) {
      bind(pointerScope, 'pointermove', onPointerMove);
      bind(pointerScope, 'pointerup', onPointerUp);
      bind(pointerScope, 'pointercancel', onPointerCancel);
    }
    if (
      typeof globalThis.window !== 'undefined' &&
      typeof globalThis.window?.addEventListener === 'function'
    ) {
      bind(globalThis.window, 'blur', onWindowBlur);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      bind(document, 'keydown', onKeyDown, { capture: true });
    }

    if (rewroteLoadedSave) persist(true);
    render();
    if (state.status === 'playing') scheduleTick();

    function teardown(opts = {}) {
      if (disposed) return;
      if (!opts?.skipPersist) {
        if (state.status === 'playing') {
          state = dispatchSnakeCommand(state, { type: 'PAUSE' }).state;
        }
        persist(true);
      }
      disposed = true;
      clearTick();
      clearModeArm();
      clearRestartArm();
      clearScoreFlashTimer();
      scoreFlash = null;
      if (gesture) {
        releaseCapture(gesture.pointerId);
        gesture = null;
      }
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
        if (disposed) return;
        // Shell resume must not auto-run the game: keep the paused state and
        // let the player press continue / swipe / D-pad.
        render();
      },
      onResume() {
        if (disposed) return;
        render();
      },
      unmount(opts = {}) {
        teardown(opts);
      },
      destroy(opts = {}) {
        teardown(opts);
      },
      __test: {
        getState: () => cloneState(state),
        getHtml: () => root.innerHTML,
        getRoot: () => root,
        dispatch(command) {
          const result = runCommand(command, { persistMode: 'debounced' });
          if (state.status !== 'playing') clearTick();
          if (state.status === 'playing' && tickTimer === null) scheduleTick();
          return cloneState(result.state);
        },
        turn,
        startGame,
        resumeGame,
        pauseGame,
        togglePause,
        restartGame,
        requestMode,
        toggleDpad,
        resolveSwipeDirection,
        isModeArmed: () => modeArmed,
        isTickScheduled: () => tickTimer !== null,
        pendingUiTimers: () => uiTimeouts.size,
        listenerCount: () => {
          let total = 0;
          for (const [target] of bound) {
            if (typeof target.listenerCount === 'function') total += target.listenerCount();
          }
          return total;
        },
        handleKey: (key, opts = {}) =>
          onKeyDown({ key, target: opts.target, ...opts }),
        pointerDown: (x, y, opts = {}) =>
          onPointerDown({
            pointerId: 1,
            clientX: x,
            clientY: y,
            target: opts.target ?? null,
            preventDefault() {},
            ...opts,
          }),
        pointerMove: (x, y, opts = {}) =>
          onPointerMove({
            pointerId: 1,
            clientX: x,
            clientY: y,
            target: opts.target ?? null,
            preventDefault() {},
            ...opts,
          }),
        pointerUp: (x, y, opts = {}) =>
          onPointerUp({
            pointerId: 1,
            clientX: x,
            clientY: y,
            target: opts.target ?? null,
            ...opts,
          }),
        pointerCancel: () => onPointerCancel(),
      },
    };
  },
};
