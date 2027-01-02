/**
 * Tetris controller: persistence, scheduler-driven gravity/lock delay,
 * DAS/ARR thumb controls, keyboard parity, flash callouts and lifecycle.
 *
 * The import.meta.url query string is propagated to engine/ui so hot reload
 * busts all three Tetris files together.
 */

const query = new URL(import.meta.url).search;
const {
  createInitialTetrisState,
  dispatchTetrisCommand,
  isValidTetrisState,
  getGravityMs,
  LOCK_DELAY_MS,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const ui = await import(new URL(`./ui.js${query}`, import.meta.url).href);

const { patchHtml } = await import(new URL(`../../shell/dom-patch.js${query}`, import.meta.url).href);

export const DAS_MS = 150;
export const ARR_MS = 45;
export const SOFT_REPEAT_MS = 55;
export const TICK_MS = 50;
export const FLASH_MS = 900;
export const TWO_TAP_CONFIRM_MS = 3000;

// Finish a tick exactly at each spawn grace, fall, or lock deadline.
function nextTickMs(state) {
  const grace = !state.grounded && (state.spawnGraceMs || 0) > 0 ? state.spawnGraceMs : 0;
  const remaining = Math.max(1, state.grounded
    ? LOCK_DELAY_MS - state.lockElapsedMs
    : (grace > 0 ? grace : getGravityMs(state.level) - state.gravityAccumMs));
  return Math.ceil(remaining / Math.ceil(remaining / TICK_MS));
}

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
    const found = target.closest('[data-tt-act]');
    if (found) return found;
  }
  if (target.dataset?.ttAct !== undefined) return target;
  return null;
}

const PAD_HIT_TOLERANCE_PX = 18;

/**
 * Resolves a button from an event, falling back to the nearest key inside the
 * same thumb pod when a fast mobile tap lands in the gap or inner padding.
 */
function pickActionFromEvent(ev) {
  const direct = pickAction(ev?.target);
  if (direct) return direct;
  const pad = typeof ev?.target?.closest === 'function' ? ev.target.closest('.spa-tt-pad') : null;
  if (!pad || typeof pad.querySelectorAll !== 'function') return null;
  const x = Number(ev.clientX);
  const y = Number(ev.clientY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  let best = null;
  let bestDist = PAD_HIT_TOLERANCE_PX;
  for (const btn of pad.querySelectorAll('[data-tt-act]')) {
    if (typeof btn.getBoundingClientRect !== 'function') continue;
    const rect = btn.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) continue;
    const dx = Math.max(rect.left - x, 0, x - rect.right);
    const dy = Math.max(rect.top - y, 0, y - rect.bottom);
    const dist = Math.hypot(dx, dy);
    if (dist <= bestDist) {
      bestDist = dist;
      best = btn;
    }
  }
  return best;
}

function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

// Commands that count as "the player actually touched the run". Gravity ticks
// and pause/resume are deliberately excluded.
const ACTED_COMMANDS = new Set([
  'MOVE',
  'SOFT_DROP',
  'ROTATE_CW',
  'ROTATE_CCW',
  'ROTATE_180',
  'HARD_DROP',
  'HOLD',
]);

export const tetrisGame = {
  id: 'tetris',
  name: '俄罗斯方块',
  icon: '🧱',
  subtitle: '完整 SRS 踢墙 · T-Spin 旋到底 · 7-Bag 公平随机',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidTetrisState,

  mount(ctx) {
    let saved = null;
    try {
      saved = ctx.storage.getGameData('tetris');
    } catch (_) {
      saved = null;
    }

    let state;
    let loadedPaused = false;
    if (saved !== null && saved !== undefined) {
      if (isValidTetrisState(saved)) {
        state = saved;
        // A save left mid-run must never resume behind the player's back.
        if (state.status === 'playing') {
          state = dispatchTetrisCommand(state, { type: 'PAUSE' }).state;
          loadedPaused = true;
          try {
            ctx.storage.setGameData('tetris', state, { immediate: true });
          } catch (_) {}
        }
      } else {
        let backedUp = false;
        try {
          backedUp = Boolean(ctx.storage.backupCrashSnapshot?.('tetris:invalid_save'));
        } catch (_) {
          backedUp = false;
        }
        ctx.toast?.(
          backedUp
            ? '检测到损坏的俄罗斯方块存档，已自动备份并开启新局'
            : '检测到损坏的俄罗斯方块存档，已开启新局（备份失败）',
          'warning',
        );
        state = createInitialTetrisState({ seed: Date.now() });
        try {
          ctx.storage.setGameData('tetris', state, { immediate: true });
        } catch (_) {}
      }
    } else {
      state = createInitialTetrisState();
      try {
        ctx.storage.setGameData('tetris', state);
      } catch (_) {}
    }

    let disposed = false;
    let paused = state.status !== 'playing';
    let tickHandle = null;
    let tickScheduledAt = 0;
    let tickLastDelay = 0;
    let tickOverrunMs = 0;
    let view = null;
    let lastMoveSoundAt = 0;
    let lastBlockedSoundAt = 0;
    let lastPointerWasTouch = false;
    let saveTimer = null;
    let flash = null;
    let flashTimer = null;
    let dasTimer = null;
    let repeatTimer = null;
    let suppressClickUntil = 0;
    // A mid-run restart needs two taps; the first tap only arms this flag,
    // never a toast or a layout shift.
    let newArmed = false;
    let newArmTimer = null;
    let actedSinceNewGame = false;
    // The pointer that currently owns DAS/ARR. A second thumb tapping a
    // non-repeating button must not cancel the first thumb's repeat.
    let repeatPointerId = null;
    const bound = [];

    const root = document.createElement('div');
    root.className = 'spa-tt-host';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('俄罗斯方块');
    } catch (_) {
      /* optional shell capability */
    }

    function playSound(kind) {
      if (kind === 'tt_move') {
        const now = Date.now();
        if (now - lastMoveSoundAt < 45) return;
        lastMoveSoundAt = now;
      } else if (kind === 'tt_blocked') {
        const now = Date.now();
        if (now - lastBlockedSoundAt < 90) return;
        lastBlockedSoundAt = now;
      }
      try {
        ctx.sound?.play?.(kind);
      } catch (_) {}
    }

    function nudgeBlockedRotation() {
      // Compositor-only Web Animations nudge on active cells: never mutates
      // DOM classes or triggers layout reflow, so fast taps stay crisp.
      try {
        const activeCells = root.querySelectorAll?.('.spa-tt-cell.is-active');
        if (activeCells?.length) {
          for (const cell of activeCells) {
            if (typeof cell.animate === 'function') {
              cell.animate(
                [
                  { transform: 'translateX(0)' },
                  { transform: 'translateX(-2px)' },
                  { transform: 'translateX(2px)' },
                  { transform: 'translateX(0)' },
                ],
                { duration: 120, easing: 'ease-out' },
              );
            }
          }
        }
      } catch (_) {}
      if (lastPointerWasTouch) {
        try {
          globalThis.navigator?.vibrate?.(10);
        } catch (_) {}
      }
    }

    function cancelPendingSave() {
      if (saveTimer !== null) clearTimeout(saveTimer);
      saveTimer = null;
    }

    // Repeated inputs share the first save deadline. Locks and lifecycle
    // transitions always supersede it with the latest state.
    function queueMoveSave() {
      if (saveTimer !== null) return;
      saveTimer = setTimeout(() => persist(), 1200);
    }

    function persist(immediate = false) {
      cancelPendingSave();
      try {
        ctx.storage.setGameData('tetris', state, { immediate });
      } catch (_) {}
    }

    function clearScheduled(handle) {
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
      if (tickHandle !== null) {
        clearScheduled(tickHandle);
        tickHandle = null;
      }
      tickScheduledAt = 0;
      tickLastDelay = 0;
      tickOverrunMs = 0;
    }

    function clearDas() {
      if (dasTimer !== null) {
        clearTimeout(dasTimer);
        dasTimer = null;
      }
    }

    function clearRepeat() {
      if (repeatTimer !== null) {
        clearTimeout(repeatTimer);
        repeatTimer = null;
      }
    }

    function stopRepeat() {
      clearDas();
      clearRepeat();
      repeatPointerId = null;
    }

    function clearNewArm() {
      if (newArmTimer !== null) {
        clearTimeout(newArmTimer);
        newArmTimer = null;
      }
      newArmed = false;
    }

    function armNew() {
      clearNewArm();
      newArmed = true;
      newArmTimer = setTimeout(() => {
        newArmTimer = null;
        if (disposed) return;
        newArmed = false;
        render();
      }, TWO_TAP_CONFIRM_MS);
    }

    function hasProgress() {
      return (
        state.status !== 'gameover' &&
        (actedSinceNewGame ||
          state.score > 0 ||
          state.lines > 0 ||
          state.hold !== null ||
          state.board.some((row) => row.some(Boolean)))
      );
    }

    function isRepeatAction(action) {
      return action === 'left' || action === 'right' || action === 'soft';
    }

    function clearFlashTimer() {
      if (flashTimer !== null) {
        clearTimeout(flashTimer);
        flashTimer = null;
      }
    }

    function clearAllTimers() {
      cancelPendingSave();
      clearTick();
      stopRepeat();
      clearFlashTimer();
      clearNewArm();
    }

    function render() {
      if (disposed) return;
      if (view) {
        view.sync(state, { flash, newArmed });
        return;
      }
      patchHtml(root, ui.renderMarkup(state, { flash, newArmed }));
      view = ui.bindTetrisView(root, state, { flash, newArmed });
    }

    function renderMotion() {
      if (view) view.updateMotion(state);
      else render();
    }

    function advance(deltaMs) {
      const result = dispatchTetrisCommand(state, { type: 'TICK', deltaMs });
      state = result.state;
      paused = state.status !== 'playing';
      if (paused) stopRepeat();
      // Arm the next timer before painting, so drawing doesn't extend each step.
      syncTick();
      handleEvents(result.events);
      const [event] = result.events;
      if (event?.type === 'TICK') {
        if (event.changed) renderMotion();
        return;
      }
      // Paint before persisting so mid-game locks/clears never stutter on mobile storage writes.
      render();
      persist(paused);
    }

    function scheduleTick() {
      const prevOverrun = tickOverrunMs;
      clearTick();
      if (disposed || state.status !== 'playing') return;
      const delay = nextTickMs(state);
      // Gently compensate mobile WebView setTimeout wake-up jitter without
      // compressing consecutive drops into bursty double-steps.
      const wait = prevOverrun > 0 && delay >= 20
        ? Math.max(1, delay - Math.min(prevOverrun, Math.floor(delay * 0.25)))
        : delay;
      tickScheduledAt = Date.now();
      tickLastDelay = wait;
      const run = () => {
        const now = Date.now();
        const elapsed = tickScheduledAt > 0 ? now - tickScheduledAt : 0;
        tickOverrunMs = elapsed > tickLastDelay && elapsed < tickLastDelay * 3
          ? elapsed - tickLastDelay
          : 0;
        tickHandle = null;
        if (!disposed && state.status === 'playing') advance(delay);
      };
      if (ctx.scheduler && typeof ctx.scheduler.schedule === 'function') {
        tickHandle = {
          kind: 'scheduler',
          id: ctx.scheduler.schedule(run, wait, 'tetris-tick'),
        };
      } else {
        tickHandle = { kind: 'timeout', id: setTimeout(run, wait) };
      }
    }

    function syncTick() {
      if (disposed || state.status !== 'playing' || paused) {
        clearTick();
        return;
      }
      if (tickHandle === null) scheduleTick();
    }

    function startFlash(payload) {
      if (!payload || !payload.label) return;
      flash = payload;
      clearFlashTimer();
      flashTimer = setTimeout(() => {
        flashTimer = null;
        if (disposed) return;
        flash = null;
        render();
      }, FLASH_MS);
    }

    function handleEvents(events) {
      for (const ev of events) {
        switch (ev.type) {
          case 'MOVE':
            playSound('tt_move');
            break;
          case 'ROTATE':
            playSound('tt_rotate');
            break;
          case 'ROTATE_BLOCKED':
            playSound('tt_blocked');
            nudgeBlockedRotation();
            break;
          case 'SOFT_DROP':
          case 'HARD_DROP':
            playSound('tt_drop');
            break;
          case 'LOCK':
            playSound('tt_lock');
            break;
          case 'CLEAR':
            playSound('tt_clear');
            if (ev.action === 'tetris') {
              playSound('tt_tetris');
              ctx.onGameEvent?.({
                type: 'game_result',
                gameId: 'tetris',
                won: false,
                played: false,
                tetrises: 1,
              });
            }
            if (String(ev.action).startsWith('tspin')) playSound('tt_tspin');
            startFlash({
              action: ev.action,
              label: ev.label,
              points: ev.points,
              b2b: ev.b2b,
              combo: ev.combo,
            });
            break;
          case 'TSPIN':
            if (ev.lines === 0) {
              playSound('tt_tspin');
              const snapshot = state.lastClear;
              startFlash({
                action: snapshot?.action || (ev.tspin === 'mini' ? 'tspin_mini' : 'tspin_zero'),
                label: snapshot?.label || (ev.tspin === 'mini' ? 'T-SPIN MINI!' : 'T-SPIN!'),
                points: snapshot?.points ?? (ev.tspin === 'mini' ? 100 : 400),
                combo: state.combo,
              });
            }
            break;
          case 'GAMEOVER':
            playSound('tt_gameover');
            ctx.onGameEvent?.({
              type: 'game_result',
              gameId: 'tetris',
              won: false,
              score: Number(state.score) || 0,
              level: Number(state.level) || 1,
              lines: Number(state.lines) || 0,
              bestLabel: Number(state.lines) > 0 ? `消行 ${Number(state.lines)} 行` : '',
            });
            break;
          case 'HOLD':
            playSound('tt_hold');
            break;
          case 'HOLD_BLOCKED':
            break;
          case 'PAUSED':
          case 'RESUMED':
            playSound('tap');
            break;
          case 'NEW_GAME':
            break;
          default:
            break;
        }
      }
    }

    function runCommand(command) {
      if (disposed) return null;
      const wasArmed = newArmed;
      const previous = state;
      if (command.type === 'NEW_GAME') {
        stopRepeat();
        actedSinceNewGame = false;
        clearNewArm();
      } else if (command.type === 'PAUSE' || command.type === 'RESUME') {
        clearNewArm();
      } else if (ACTED_COMMANDS.has(command.type)) {
        actedSinceNewGame = true;
        clearNewArm();
      }
      const wasPlaying = state.status === 'playing';
      const result = dispatchTetrisCommand(state, command);
      state = result.state;
      handleEvents(result.events);
      paused = state.status !== 'playing';
      if (state.status === 'gameover') {
        stopRepeat();
      }
      if (!wasPlaying && state.status === 'playing') {
        stopRepeat();
      }
      const event = result.events[0]?.type;
      const moved = event === 'MOVE' || event === 'ROTATE' || event === 'SOFT_DROP';
      const blocked = event?.endsWith('_BLOCKED') || event?.endsWith('_IGNORED');
      if (
        previous.grounded !== state.grounded ||
        previous.lockResets !== state.lockResets ||
        (previous.spawnGraceMs || 0) !== (state.spawnGraceMs || 0) ||
        event === 'HOLD' ||
        event === 'HARD_DROP' ||
        command.type === 'NEW_GAME'
      ) {
        clearTick();
      }
      syncTick();
      if (wasArmed !== newArmed || (!moved && !blocked)) render();
      else if (moved) renderMotion();
      if (moved) queueMoveSave();
      else if (!blocked) persist(paused || command.type === 'NEW_GAME');
      return result;
    }

    function doAction(action) {
      if (disposed) return;
      switch (action) {
        case 'left':
          runCommand({ type: 'MOVE', direction: 'left' });
          break;
        case 'right':
          runCommand({ type: 'MOVE', direction: 'right' });
          break;
        case 'soft':
          runCommand({ type: 'SOFT_DROP' });
          break;
        case 'cw':
          runCommand({ type: 'ROTATE_CW' });
          break;
        case 'ccw':
          runCommand({ type: 'ROTATE_CCW' });
          break;
        case 'flip':
          runCommand({ type: 'ROTATE_180' });
          break;
        case 'hard':
          runCommand({ type: 'HARD_DROP' });
          break;
        case 'hold':
          runCommand({ type: 'HOLD' });
          break;
        case 'pause':
          if (state.status === 'playing') {
            runCommand({ type: 'PAUSE' });
          } else if (state.status === 'paused') {
            runCommand({ type: 'RESUME' });
          }
          break;
        case 'new': {
          const quickRestart = state.status === 'gameover' || !hasProgress();
          if (quickRestart || newArmed) {
            clearNewArm();
            actedSinceNewGame = false;
            flash = null;
            clearFlashTimer();
            runCommand({ type: 'NEW_GAME', seed: Date.now() });
            break;
          }
          // First tap with a live run only arms the confirmation in place.
          armNew();
          render();
          break;
        }
        default:
          break;
      }
    }

    function startRepeat(action) {
      if (disposed || state.status !== 'playing') return;
      if (action !== 'left' && action !== 'right' && action !== 'soft') return;
      // At high speed the first repeat should still arrive within a few rows,
      // and lateral gliding stays nimble enough to reach the walls cleanly.
      const gravity = getGravityMs(state.level);
      const repeatDelay = action === 'soft' ? 115 : Math.min(DAS_MS, Math.max(110, gravity * 2));
      const interval = action === 'soft' ? SOFT_REPEAT_MS : Math.min(ARR_MS, Math.max(28, Math.round(gravity * 0.35)));
      dasTimer = setTimeout(() => {
        dasTimer = null;
        if (disposed || state.status !== 'playing') return;
        const step = () => {
          repeatTimer = null;
          if (disposed || state.status !== 'playing') return;
          doAction(action);
          if (disposed || state.status !== 'playing') return;
          repeatTimer = setTimeout(step, interval);
        };
        step();
      }, repeatDelay);
    }

    function onPointerDown(ev) {
      if (disposed) return;
      if (ev?.pointerType === 'mouse' && ev.button !== undefined && ev.button !== 0) return;
      const actionEl = pickActionFromEvent(ev);
      if (!actionEl) return;
      const act = actionEl.dataset?.ttAct;
      if (!act) return;
      lastPointerWasTouch = ev?.pointerType === 'touch';
      ev.preventDefault?.();
      if (isRepeatAction(act)) {
        try {
          if (typeof actionEl.setPointerCapture === 'function' && ev.pointerId !== undefined) {
            actionEl.setPointerCapture(ev.pointerId);
          }
        } catch (_) {}
      }
      suppressClickUntil = Date.now() + 700;
      doAction(act);
      if (!isRepeatAction(act)) return;
      stopRepeat();
      repeatPointerId = ev?.pointerId === undefined ? null : ev.pointerId;
      startRepeat(act);
    }

    function onPointerEnd(ev) {
      // A long press can synthesise a click much later than pointerdown, so
      // refresh the guard on release as well.
      suppressClickUntil = Date.now() + 700;
      const pointerId = ev?.pointerId;
      if (pointerId !== undefined && pointerId !== repeatPointerId) return;
      stopRepeat();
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
      stopRepeat();
      // Desktop Alt-Tab / window switch: freeze the falling piece instead of
      // letting gravity run behind the user's back. Touch devices keep the
      // old behaviour (Android rotation and system dialogs also fire blur, so
      // a coarse pointer must never auto-pause).
      if (state.status === 'playing' && isFinePointerSession()) {
        instance.pause();
      }
    }

    function onVisibilityChange() {
      if (globalThis.document?.hidden) stopRepeat();
    }

    function onContextMenu() {
      stopRepeat();
    }

    function onClick(ev) {
      if (disposed) return;
      if (Date.now() < suppressClickUntil) return;
      const actionEl = pickAction(ev?.target);
      if (!actionEl) return;
      const act = actionEl.dataset?.ttAct;
      if (!act) return;
      ev.preventDefault?.();
      doAction(act);
    }

    /* ------------------------------------------------------- keyboard */
    function onKeyDown(ev) {
      if (!ev || disposed) return;
      if (globalThis.document?.querySelector?.('.spa-drawer:not([hidden])')) return;
      if (root.closest?.('.spa-backdrop[hidden]')) return;
      if (isEditableTarget(ev.target)) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

      const key = typeof ev.key === 'string' ? ev.key : '';
      const lower = key.toLowerCase();
      // A focused button (keyboard Tab navigation) owns Space/Enter. Never
      // hijack them into a hard drop, otherwise the launcher cannot be used.
      if (
        (lower === ' ' || lower === 'spacebar' || lower === 'enter') &&
        String(ev.target?.tagName || '').toUpperCase() === 'BUTTON'
      ) {
        return;
      }
      if (lower === 'p') {
        ev.preventDefault?.();
        doAction('pause');
        return;
      }
      if (state.status !== 'playing') return;

      switch (lower) {
        case 'arrowleft':
          ev.preventDefault?.();
          doAction('left');
          break;
        case 'arrowright':
          ev.preventDefault?.();
          doAction('right');
          break;
        case 'arrowdown':
          ev.preventDefault?.();
          doAction('soft');
          break;
        case 'z':
          ev.preventDefault?.();
          if (!ev.repeat) doAction('ccw');
          break;
        case 'x':
          ev.preventDefault?.();
          if (!ev.repeat) doAction('cw');
          break;
        case 'arrowup':
          ev.preventDefault?.();
          if (!ev.repeat) doAction('cw');
          break;
        case 'a':
          ev.preventDefault?.();
          if (!ev.repeat) doAction('flip');
          break;
        case 'c':
          ev.preventDefault?.();
          if (!ev.repeat) doAction('hold');
          break;
        case 'shift':
          ev.preventDefault?.();
          if (!ev.repeat) doAction('hold');
          break;
        case ' ':
        case 'spacebar':
          ev.preventDefault?.();
          if (!ev.repeat) doAction('hard');
          break;
        default:
          break;
      }
    }

    /* ----------------------------------------------------- wire & boot */
    function bind(target, type, fn, opts) {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, fn, opts);
      bound.push([target, type, fn, opts]);
    }

    bind(root, 'pointerdown', onPointerDown);
    bind(root, 'pointerup', onPointerEnd);
    bind(root, 'pointercancel', onPointerEnd);
    bind(root, 'click', onClick);
    bind(root, 'contextmenu', onContextMenu);
    // App switching, tab hiding and long-press menus must all release DAS/ARR;
    // otherwise the last held direction keeps sliding after the player leaves.
    const windowTarget =
      typeof globalThis.window !== 'undefined' &&
      typeof globalThis.window?.addEventListener === 'function'
        ? globalThis.window
        : globalThis;
    bind(windowTarget, 'blur', onWindowBlur);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      bind(document, 'visibilitychange', onVisibilityChange);
      bind(document, 'keydown', onKeyDown, { capture: true });
      // Catch releases outside the deck even when pointer capture is unavailable.
      bind(document, 'pointerup', onPointerEnd);
      bind(document, 'pointercancel', onPointerEnd);
    }

    if (loadedPaused) {
      paused = true;
    }
    render();
    if (state.status === 'playing') {
      paused = false;
      scheduleTick();
    }

    const instance = {
      flush() {
        stopRepeat();
        persist(true);
      },
      pause() {
        if (disposed) return;
        if (state.status === 'playing') {
          state = dispatchTetrisCommand(state, { type: 'PAUSE' }).state;
        }
        paused = true;
        stopRepeat();
        clearTick();
        clearFlashTimer();
        clearNewArm();
        flash = null;
        persist(true);
        render();
      },
      resume() {
        // Deliberately stays paused: returning from background must never
        // restart gravity or the lock timer behind the player's back.
        if (disposed) return;
        paused = state.status !== 'playing';
        stopRepeat();
        clearTick();
        render();
      },
      unmount(opts) {
        if (disposed) return;
        if (!opts?.skipPersist) {
          if (state.status === 'playing') {
            state = dispatchTetrisCommand(state, { type: 'PAUSE' }).state;
          }
          persist(true);
        }
        disposed = true;
        paused = true;
        clearAllTimers();
        for (const [target, type, fn, listenerOpts] of bound) {
          try {
            target.removeEventListener(type, fn, listenerOpts);
          } catch (_) {}
        }
        bound.length = 0;
        root.remove();
      },
      __test: {
        getState: () => cloneState(state),
        getHtml: () => root.innerHTML,
        getFlash: () => (flash ? { ...flash } : null),
        dispatch: (command) => {
          runCommand(command);
          return cloneState(state);
        },
        tap: (act) => {
          doAction(act);
          return cloneState(state);
        },
        pointerDown: (act, opts = {}) => {
          onPointerDown({
            target: {
              dataset: { ttAct: act },
              setPointerCapture() {},
            },
            pointerId: 1,
            button: 0,
            pointerType: 'touch',
            preventDefault() {},
            ...opts,
          });
          return cloneState(state);
        },
        pointerUp: () => {
          onPointerEnd();
          return cloneState(state);
        },
        tick: (deltaMs = TICK_MS) => {
          clearTick();
          advance(deltaMs);
          return cloneState(state);
        },
        handleKey: (key, opts = {}) =>
          onKeyDown({ key, target: opts.target, repeat: Boolean(opts.repeat), ...opts }),
        isTickArmed: () => tickHandle !== null,
        isRepeatArmed: () => dasTimer !== null || repeatTimer !== null,
        isNewArmed: () => newArmed,
        gravityMs: () => getGravityMs(state.level),
        listenerCount: () => {
          if (typeof root.listenerCount !== 'function') return 0;
          return root.listenerCount();
        },
      },
    };

    // The shell uses pause/resume/unmount; aliases keep older hosts and
    // headless callers that still speak onPause/onResume/destroy happy.
    instance.destroy = (opts) => instance.unmount(opts);
    instance.onPause = () => instance.pause();
    instance.onResume = () => instance.resume();
    return instance;
  },
};

export const TETRIS_TICK_MS = TICK_MS;