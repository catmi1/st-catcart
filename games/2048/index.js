/**
 * 2048 controller: persistence, command dispatch, event-to-sound mapping,
 * floating score feedback, and 360px touch/pointer/keyboard wiring.
 *
 * Like the Mahjong and Dice Probe controllers, the import.meta.url query
 * string is propagated to every submodule so hot reload busts engine/ui too.
 */

const query = new URL(import.meta.url).search;
const {
  createInitial2048State,
  dispatch2048Command,
  isValid2048State,
  migrate2048State,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const ui = await import(new URL(`./ui.js${query}`, import.meta.url).href);

export const SWIPE_THRESHOLD_PX = 24;

export function resolveSwipeDirection(dx, dy) {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD_PX) return null;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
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

export const game2048 = {
  id: '2048',
  name: '2048',
  icon: '🔢',
  subtitle: '滑块合成 · 支持多步撤回 · 无尽冲击高分',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValid2048State,

  mount(ctx) {
    let saved = ctx.storage.getGameData('2048');
    let state;

    if (saved !== null && saved !== undefined) {
      const migrated = migrate2048State(saved);
      if (migrated) {
        state = migrated;
        if (migrated !== saved) {
          try {
            ctx.storage.setGameData('2048', state, { immediate: true });
          } catch (_) {}
        }
      } else {
        let backedUp = false;
        try {
          backedUp = Boolean(ctx.storage.backupCrashSnapshot?.('2048:invalid_save'));
        } catch (_) {
          backedUp = false;
        }
        ctx.toast?.(
          backedUp
            ? '检测到损坏的 2048 存档，已自动备份并开启新局'
            : '检测到损坏的 2048 存档，已开启新局（备份失败）',
          'warning',
        );
        state = createInitial2048State({ seed: Date.now() });
        ctx.storage.setGameData('2048', state, { immediate: true });
      }
    } else {
      state = createInitial2048State();
      ctx.storage.setGameData('2048', state);
    }

    let disposed = false;
    let paused = false;
    let spawnedIndex = null;
    let mergedIndices = [];
    let floatGain = 0;
    let floatTimer = null;
    let resetTimer = null;
    let resetArmed = false;
    let gesture = null;
    let reportedWin = state.won || state.wonBeforeUndo === true;
    let reportedEnd = state.status === 'lost' || state.lostBeforeUndo === true;

    const root = document.createElement('div');
    root.className = 'spa-2048';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('2048');
    } catch (_) {
      /* optional shell capability */
    }

    function playSound(kind) {
      try {
        ctx.sound?.play?.(kind);
      } catch (_) {}
    }

    function clearFloatTimer() {
      if (floatTimer !== null) {
        clearTimeout(floatTimer);
        floatTimer = null;
      }
    }

    function clearResetTimer() {
      if (resetTimer !== null) {
        clearTimeout(resetTimer);
        resetTimer = null;
      }
    }

    function armFloat(gain) {
      clearFloatTimer();
      floatGain = gain > 0 ? gain : 0;
      if (floatGain > 0) {
        floatTimer = setTimeout(() => {
          floatTimer = null;
          if (disposed) return;
          floatGain = 0;
          render();
        }, 720);
      }
    }

    function persist(immediate = false) {
      try {
        ctx.storage.setGameData('2048', state, { immediate });
      } catch (_) {
        ctx.toast?.('存档保存失败，当前进度仅保留在内存中', 'warning');
      }
    }

    function render() {
      root.innerHTML = ui.renderMarkup(state, {
        spawnedIndex,
        mergedIndices,
        lastGain: floatGain,
        resetArmed,
      });
      // Animations run once per rendered command; later re-renders (e.g. the
      // floating delta expiring) must not replay the pop/pulse.
      spawnedIndex = null;
      mergedIndices = [];
    }

    function handleEvent(ev) {
      switch (ev.type) {
        case 'MOVED': {
          spawnedIndex = Number.isInteger(ev.spawnedIndex) ? ev.spawnedIndex : null;
          mergedIndices = Array.isArray(ev.mergedIndices) ? ev.mergedIndices.slice() : [];
          playSound('g2048_slide');
          if (ev.scoreGain > 0) {
            playSound('g2048_merge');
            armFloat(ev.scoreGain);
          }
          break;
        }
        case 'REACHED_2048': {
          playSound('g2048_win');
          if (!reportedWin) {
            reportedWin = true;
            ctx.onGameEvent?.({
              type: 'game_result',
              gameId: '2048',
              won: true,
              played: !reportedEnd,
              score: Number(state.score) || 0,
              maxTile: Number(state.maxTile) || 2048,
              bestLabel: `最大块 ${Number(state.maxTile) || 2048}`,
            });
          }
          break;
        }
        case 'GAME_OVER': {
          playSound('g2048_lose');
          if (!reportedEnd) {
            reportedEnd = true;
            ctx.onGameEvent?.({
              type: 'game_result',
              gameId: '2048',
              won: false,
              played: !reportedWin,
              score: Number(state.score) || 0,
              maxTile: Number(state.maxTile) || 0,
              bestLabel: Number(state.maxTile) >= 64 ? `最大块 ${Number(state.maxTile)}` : '',
            });
          }
          break;
        }
        case 'UNDONE':
          spawnedIndex = null;
          mergedIndices = [];
          playSound('g2048_undo');
          break;
        case 'GAME_RESET':
          reportedWin = false;
          reportedEnd = false;
          spawnedIndex = null;
          mergedIndices = [];
          playSound('tap');
          break;
        case 'WIN_CONTINUED':
          spawnedIndex = null;
          mergedIndices = [];
          break;
        case 'UNDO_EMPTY':
          break;
        case 'MOVE_BLOCKED':
        case 'MOVE_INVALID':
        default:
          break;
      }
    }

    function runCommand(command) {
      const result = dispatch2048Command(state, command);
      state = result.state;
      resetArmed = false;
      clearResetTimer();
      floatGain = 0;
      clearFloatTimer();
      for (const ev of result.events) handleEvent(ev);
      persist(false);
      render();
      return result;
    }

    function requestUndo() {
      if (state.undoStack.length === 0) return;
      runCommand({ type: 'UNDO' });
    }

    function requestReset() {
      if (state.moves > 0 && state.status === 'playing' && !resetArmed) {
        resetArmed = true;
        clearResetTimer();
        resetTimer = setTimeout(() => {
          resetTimer = null;
          if (disposed || !resetArmed) return;
          resetArmed = false;
          render();
        }, 3000);
        render();
        return;
      }
      clearResetTimer();
      runCommand({ type: 'NEW_GAME' });
    }

    function move(direction) {
      if (!direction) return;
      runCommand({ type: 'MOVE', direction });
    }

    function requestContinue() {
      runCommand({ type: 'CONTINUE_AFTER_WIN' });
    }

    /* ---------------------------------------------------------- clicks */
    function onClick(ev) {
      if (disposed || paused) return;
      const target = ev?.target;
      const btn =
        target?.closest?.('button[data-act]') ||
        target?.closest?.('[data-act]') ||
        (target?.dataset?.act ? target : null);
      if (!btn || btn.disabled) return;
      const act = btn.dataset?.act;

      if (act === 'undo' || act === 'overlay-undo') requestUndo();
      else if (act === 'reset') requestReset();
      else if (act === 'continue') requestContinue();
      else if (act === 'overlay-new' || act === 'new-game') {
        runCommand({ type: 'NEW_GAME' });
      }
    }

    /* ---------------------------------------------------- swipe helpers */
    function targetStartsBoardGesture(target) {
      if (!target || target === root) return true;
      if (target.classList?.contains?.('spa-2048-board')) return true;
      if (typeof target.closest === 'function') {
        if (target.closest('.spa-2048-board')) return true;
        // HUD and helper controls are not swipe surfaces.
        if (target.closest('button') || target.closest('[data-act]')) return false;
        return false;
      }
      // Lightweight headless DOM targets may not implement closest().
      return true;
    }

    function pointFromEvent(ev, touchList) {
      const touch = touchList?.[0] || ev?.changedTouches?.[0] || ev?.touches?.[0] || {};
      const pick = (axis) => {
        if (Number.isFinite(touch[`client${axis}`])) return touch[`client${axis}`];
        if (Number.isFinite(ev?.[`client${axis}`])) return ev[`client${axis}`];
        return Number(ev?.[`page${axis}`]) || 0;
      };
      return { x: pick('X'), y: pick('Y') };
    }

    function beginGesture(x, y, id = null, kind = 'pointer') {
      gesture = { x, y, id, kind };
    }

    function endGesture(x, y) {
      if (!gesture) return;
      const start = gesture;
      gesture = null;
      move(resolveSwipeDirection(x - start.x, y - start.y));
    }

    function onPointerDown(ev) {
      if (disposed || paused) return;
      if (gesture) return;
      if (ev?.pointerType === 'mouse' && ev.button !== undefined && ev.button !== 0) return;
      if (!targetStartsBoardGesture(ev?.target)) return;
      beginGesture(pointFromEvent(ev).x, pointFromEvent(ev).y, ev?.pointerId ?? null, 'pointer');
      try {
        if (typeof ev?.target?.setPointerCapture === 'function' && ev.pointerId !== undefined) {
          ev.target.setPointerCapture(ev.pointerId);
        }
      } catch (_) {}
      ev?.preventDefault?.();
    }

    function onPointerMove(ev) {
      if (!gesture || gesture.kind !== 'pointer') return;
      if (gesture.id !== null && ev?.pointerId !== undefined && ev.pointerId !== gesture.id) return;
      ev?.preventDefault?.();
    }

    function onPointerUp(ev) {
      if (!gesture || gesture.kind !== 'pointer') return;
      if (gesture.id !== null && ev?.pointerId !== undefined && ev.pointerId !== gesture.id) return;
      const point = pointFromEvent(ev);
      endGesture(point.x, point.y);
    }

    function onPointerCancel(ev) {
      if (!gesture || gesture.kind !== 'pointer') return;
      if (gesture.id !== null && ev?.pointerId !== undefined && ev.pointerId !== gesture.id) return;
      gesture = null;
    }

    function onTouchStart(ev) {
      if (disposed || paused) return;
      if (gesture) return;
      if (!targetStartsBoardGesture(ev?.target)) return;
      const t = ev?.changedTouches?.[0] || ev?.touches?.[0];
      const point = pointFromEvent(ev, t ? [t] : ev?.touches);
      beginGesture(point.x, point.y, t?.identifier ?? null, 'touch');
    }

    function onTouchMove(ev) {
      if (!gesture || gesture.kind !== 'touch') return;
      ev?.preventDefault?.();
    }

    function onTouchEnd(ev) {
      if (!gesture || gesture.kind !== 'touch') return;
      const list = ev?.changedTouches ? Array.from(ev.changedTouches) : [];
      const match = gesture.id !== null
        ? list.find((t) => t?.identifier === gesture.id)
        : list[0];
      if (gesture.id !== null && !match) return;
      const point = pointFromEvent(ev, match ? [match] : ev?.changedTouches);
      endGesture(point.x, point.y);
    }

    /* ------------------------------------------------------- keyboard */
    function onKeyDown(ev) {
      if (!ev || disposed || paused) return;
      if (globalThis.document?.querySelector?.('.spa-drawer:not([hidden])')) return;
      if (root.closest?.('.spa-backdrop[hidden]')) return;
      if (isEditableTarget(ev.target)) return;

      const key = typeof ev.key === 'string' ? ev.key : '';
      const lower = key.toLowerCase();
      const mod = Boolean(ev.ctrlKey || ev.metaKey);

      if (mod && !ev.altKey && lower === 'z') {
        ev.preventDefault?.();
        requestUndo();
        return;
      }
      if (mod || ev.altKey) return;

      switch (lower) {
        case 'arrowup':
        case 'w':
          ev.preventDefault?.();
          move('up');
          break;
        case 'arrowdown':
        case 's':
          ev.preventDefault?.();
          move('down');
          break;
        case 'arrowleft':
        case 'a':
          ev.preventDefault?.();
          move('left');
          break;
        case 'arrowright':
        case 'd':
          ev.preventDefault?.();
          move('right');
          break;
        case 'z':
        case 'u':
          ev.preventDefault?.();
          requestUndo();
          break;
        case 'r':
          if (ev.repeat) break;
          ev.preventDefault?.();
          requestReset();
          break;
        default:
          break;
      }
    }

    /* ----------------------------------------------------- wire & boot */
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
    if (typeof globalThis.PointerEvent === 'undefined') {
      bind(root, 'touchstart', onTouchStart, { passive: true });
      bind(root, 'touchmove', onTouchMove, { passive: false });
      bind(root, 'touchend', onTouchEnd);
      bind(root, 'touchcancel', onPointerCancel);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      bind(document, 'keydown', onKeyDown, { capture: true });
    }

    render();

    const instance = {
      flush() {
        persist(true);
      },
      pause() {
        paused = true;
        gesture = null;
        if (resetArmed) {
          resetArmed = false;
          clearResetTimer();
          render();
        }
        persist(true);
      },
      resume() {
        paused = false;
      },
      unmount(opts) {
        if (disposed) return;
        if (!opts?.skipPersist) {
          persist(true);
        }
        disposed = true;
        paused = true;
        gesture = null;
        clearFloatTimer();
        clearResetTimer();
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
        undo: requestUndo,
        reset: requestReset,
        continueAfterWin: requestContinue,
        isResetArmed: () => resetArmed,
        resolveSwipeDirection,
        listenerCount: () => {
          let total = 0;
          for (const [target] of bound) {
            if (target === root && typeof target.listenerCount === 'function') {
              total += target.listenerCount();
            }
          }
          return total;
        },
        handleKey: (key, opts = {}) =>
          onKeyDown({ key, target: opts.target, ...opts }),
      },
    };
    instance.destroy = instance.unmount;
    return instance;
  },
};
