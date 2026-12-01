/**
 * FreeCell controller: persistence, command dispatch, event-to-sound mapping,
 * smart-tap / manual tap-select, 1s timer lifecycle and keyboard shortcuts.
 *
 * The import.meta.url query string is propagated to engine/ui so hot reload
 * busts all three FreeCell files together.
 */

const query = new URL(import.meta.url).search;
const {
  createInitialFreecellState,
  dispatchFreecellCommand,
  isValidFreecellState,
  getMovableTail,
  isTriviallyWinnable,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const ui = await import(new URL(`./ui.js${query}`, import.meta.url).href);

export const TWO_TAP_CONFIRM_MS = 3000;
export const DOUBLE_TAP_MS = 360;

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

function pickLocation(target) {
  if (!target) return null;
  let slot = null;
  if (typeof target.closest === 'function') {
    slot = target.closest('[data-fc-zone]');
  }
  if (!slot && target.dataset?.fcZone !== undefined) slot = target;
  if (!slot || !slot.dataset) return null;
  const zone = slot.dataset.fcZone;
  if (zone !== 'freecell' && zone !== 'foundation' && zone !== 'cascade') return null;
  const index = Number(slot.dataset.fcIndex);
  if (!Number.isInteger(index)) return null;
  const rawPos = slot.dataset.fcPos;
  const cardPos = rawPos === undefined || rawPos === '' ? undefined : Number(rawPos);
  if (cardPos !== undefined && !Number.isInteger(cardPos)) return null;
  return cardPos === undefined ? { zone, index } : { zone, index, cardPos };
}

function sameLocation(a, b) {
  if (!a || !b || a.zone !== b.zone || a.index !== b.index) return false;
  if (a.zone !== 'cascade') return true;
  return a.cardPos === b.cardPos;
}

export const freecellGame = {
  id: 'freecell',
  name: '空当接龙',
  icon: '🃏',
  subtitle: '单点智能移牌 · 一键自动收牌 · 支持撤回与重玩',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidFreecellState,

  mount(ctx) {
    let saved = null;
    try {
      saved = ctx.storage.getGameData('freecell');
    } catch (_) {
      saved = null;
    }

    let state;
    if (saved !== null && saved !== undefined) {
      if (isValidFreecellState(saved)) {
        state = saved;
      } else {
        let backedUp = false;
        try {
          backedUp = Boolean(ctx.storage.backupCrashSnapshot?.('freecell:invalid_save'));
        } catch (_) {
          backedUp = false;
        }
        ctx.toast?.(
          backedUp
            ? '检测到损坏的空当接龙存档，已自动备份并开启新局'
            : '检测到损坏的空当接龙存档，已开启新局（备份失败）',
          'warning',
        );
        state = createInitialFreecellState({ seed: Date.now() });
        try {
          ctx.storage.setGameData('freecell', state, { immediate: true });
        } catch (_) {}
      }
    } else {
      state = createInitialFreecellState();
      try {
        ctx.storage.setGameData('freecell', state);
      } catch (_) {}
    }

    let disposed = false;
    let paused = false;
    let timerId = null;
    let selection = null;
    let lastTapAt = 0;
    let resetArmed = false;
    let newArmed = false;
    let armTimeout = null;

    const root = document.createElement('div');
    root.className = 'spa-fc-host';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('🃏 空当接龙');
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
        ctx.storage.setGameData('freecell', state, { immediate });
      } catch (_) {}
    }

    function clearTimer() {
      if (timerId !== null) {
        try {
          ctx.scheduler.cancel(timerId);
        } catch (_) {}
        timerId = null;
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
      newArmed = false;
      clearArmTimer();
    }

    function armTwoTap(kind) {
      clearArmTimer();
      resetArmed = kind === 'replay';
      newArmed = kind === 'new';
      armTimeout = setTimeout(() => {
        armTimeout = null;
        if (disposed) return;
        resetArmed = false;
        newArmed = false;
        render();
      }, TWO_TAP_CONFIRM_MS);
    }

    function armTimer() {
      clearTimer();
      if (disposed || paused || state.status !== 'playing') return;
      timerId = ctx.scheduler.schedule(
        () => {
          timerId = null;
          if (disposed || paused || state.status !== 'playing') return;
          runCommand(
            { type: 'TICK_ELAPSED', deltaMs: 1000 },
            { preserveArms: true, preserveSelection: true },
          );
        },
        1000,
        'freecell-timer',
      );
    }

    function render() {
      root.innerHTML = ui.renderMarkup(state, {
        selection,
        resetArmed,
        newArmed,
      });
    }

    function handleEvent(ev) {
      switch (ev.type) {
        case 'MOVED':
          playSound('fc_move');
          break;
        case 'AUTO_FOUNDATION':
          playSound('fc_foundation');
          break;
        case 'UNDONE':
          playSound('fc_undo');
          break;
        case 'WON':
          playSound('fc_win');
          break;
        case 'GAME_RESET':
        case 'DEAL_REPLAYED':
        case 'MODE_SET':
        case 'AUTO_SAFE_SET':
          playSound('tap');
          break;
        case 'AUTO_COMPLETED':
          playSound('fc_foundation');
          break;
        case 'UNDO_EMPTY':
          ctx.toast?.('没有可撤回的步骤', 'info');
          break;
        case 'GAME_ENDED':
          ctx.toast?.('本局已结束，点「新局」再来一局', 'info');
          break;
        case 'INVALID_TAP':
        case 'INVALID_MOVE':
        case 'NO_LEGAL_MOVE':
        case 'AUTO_COMPLETE_UNAVAILABLE':
          playSound('fc_invalid');
          if (ev.type !== 'NO_LEGAL_MOVE') ctx.toast?.(ev.reason || '这里不能放牌', 'info');
          else ctx.toast?.('没有可放的位置，试试点选模式', 'info');
          break;
        case 'ELAPSED_TICK':
        default:
          break;
      }
    }

    function runCommand(command, options = {}) {
      if (disposed) return null;
      const result = dispatchFreecellCommand(state, command);
      state = result.state;
      if (!options.preserveArms) clearArms();
      if (!options.preserveSelection) selection = null;
      for (const ev of result.events) handleEvent(ev);
      persist(false);
      render();
      armTimer();
      return result;
    }

    function requestUndo() {
      if (state.status === 'won') {
        ctx.toast?.('本局已结束，点「新局」再来一局', 'info');
        return;
      }
      runCommand({ type: 'UNDO' });
    }

    function requestMode() {
      runCommand({ type: 'SET_MODE', mode: state.mode === 'smart' ? 'manual' : 'smart' });
    }

    function requestAutoComplete() {
      if (state.status !== 'playing') return;
      if (!isTriviallyWinnable(state)) {
        ctx.toast?.('牌列还没排好，暂时不能一键收牌', 'info');
        return;
      }
      runCommand({ type: 'AUTO_COMPLETE' });
    }

    function requestReplay() {
      if (state.status === 'playing' && state.moves > 0 && !resetArmed) {
        armTwoTap('replay');
        render();
        return;
      }
      clearArms();
      runCommand({ type: 'REPLAY_DEAL' });
    }

    function requestNewGame() {
      if (state.status === 'playing' && state.moves > 0 && !newArmed) {
        armTwoTap('new');
        render();
        return;
      }
      clearArms();
      const nextSeed = (Date.now() ^ ((state.dealSeed + 0x9e3779b9) >>> 0)) >>> 0;
      runCommand({ type: 'NEW_GAME', seed: nextSeed });
    }

    function doSmartTap(location) {
      runCommand({ type: 'SMART_TAP', location });
    }

    function handleLocationTap(location) {
      if (disposed || paused || !location) return;
      if (state.status === 'won') {
        ctx.toast?.('本局已结束，点「新局」再来一局', 'info');
        return;
      }

      if (state.mode === 'manual' || selection) {
        if (selection) {
          if (sameLocation(selection, location)) {
            if (Date.now() - lastTapAt <= DOUBLE_TAP_MS) {
              lastTapAt = 0;
              const source = { zone: selection.zone, index: selection.index };
              if (selection.cardPos !== undefined) source.cardPos = selection.cardPos;
              selection = null;
              doSmartTap(source);
            } else {
              selection = null;
              render();
            }
            return;
          }
          const from = { zone: selection.zone, index: selection.index };
          if (selection.cardPos !== undefined) from.cardPos = selection.cardPos;
          lastTapAt = 0;
          runCommand({
            type: 'MOVE',
            from,
            to: { zone: location.zone, index: location.index },
          });
          return;
        }

        const source = getMovableTail(state, location);
        if (!source) {
          ctx.toast?.('这叠牌不是可移动的连续尾段', 'info');
          return;
        }
        selection = {
          zone: location.zone,
          index: location.index,
          cardPos: source.from.cardPos,
          count: source.cards.length,
        };
        lastTapAt = Date.now();
        render();
        return;
      }

      lastTapAt = 0;
      doSmartTap(location);
    }

    /* -------------------------------------------------------------- clicks */
    function onClick(ev) {
      if (disposed || paused) return;
      const target = ev?.target;
      const action = pickAction(target);
      if (action && !action.disabled) {
        const act = action.dataset?.act;
        if (act === 'undo') requestUndo();
        else if (act === 'mode') requestMode();
        else if (act === 'auto') requestAutoComplete();
        else if (act === 'replay') requestReplay();
        else if (act === 'new' || act === 'overlay-new') requestNewGame();
        return;
      }
      const location = pickLocation(target);
      if (!location) return;
      handleLocationTap(location);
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
        case 'm':
          ev.preventDefault?.();
          requestMode();
          break;
        case 'a':
          ev.preventDefault?.();
          requestAutoComplete();
          break;
        case 'r':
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

    return {
      flush() {
        persist(true);
      },
      pause() {
        paused = true;
        clearTimer();
        clearArmTimer();
        resetArmed = false;
        newArmed = false;
        selection = null;
        render();
        persist(true);
      },
      resume() {
        paused = false;
        armTimer();
      },
      unmount(opts) {
        if (!opts?.skipPersist) persist(true);
        disposed = true;
        paused = true;
        clearTimer();
        clearArmTimer();
        selection = null;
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
        getSelection: () => (selection ? { ...selection } : null),
        dispatch: (command) => {
          runCommand(command);
          return JSON.parse(JSON.stringify(state));
        },
        tap: handleLocationTap,
        click: (act) => {
          const target = {
            dataset: { act },
            disabled: false,
            closest(selector) {
              return selector === '[data-act]' ? target : null;
            },
          };
          onClick({ target });
        },
        undo: requestUndo,
        replay: requestReplay,
        newGame: requestNewGame,
        toggleMode: requestMode,
        autoComplete: requestAutoComplete,
        isResetArmed: () => resetArmed,
        isNewArmed: () => newArmed,
        isTimerArmed: () => timerId !== null,
        tickTimer: () => {
          if (timerId !== null) clearTimer();
          if (state.status === 'playing' && !paused && !disposed) {
            runCommand(
              { type: 'TICK_ELAPSED', deltaMs: 1000 },
              { preserveArms: true, preserveSelection: true },
            );
          }
        },
        handleKey: (key, opts = {}) => onKeyDown({ key, target: opts.target, ...opts }),
        listenerCount: () => {
          if (typeof root.listenerCount !== 'function') return 0;
          return root.listenerCount();
        },
      },
    };
  },
};