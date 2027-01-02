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
  validateFreecellDestination,
  isTriviallyWinnable,
  isFreecellStuck,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const {
  warmupFreecellSolver,
  releaseFreecellSolver,
  requestFreecellHintAsync,
} = await import(new URL(`./solver.js${query}`, import.meta.url).href);
const { FREECELL_TUTORIAL_LESSONS } = await import(
  new URL(`./tutorial.js${query}`, import.meta.url).href
);
const { syncHintArc } = await import(new URL(`../../shell/hint-arc.js${query}`, import.meta.url).href);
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
    let lastTickAt = 0;
    let lastTimerPersistAt = Date.now();
    let selection = null;
    let hint = null;
    let hintBusy = false;
    let hintToken = 0;
    let lastTapAt = 0;
    let resultHidden = false;
    let resetArmed = false;
    let newArmed = false;
    let armTimeout = null;
    let dealModalOpen = false;
    let dealInput = '';
    let dealError = '';
    let tutorialOpen = false;
    let tutorialIndex = 0;

    const root = document.createElement('div');
    root.className = 'spa-fc-host';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    warmupFreecellSolver().catch(() => {});

    try {
      ctx.setHeaderTitle?.('空当接龙');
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
      lastTickAt = 0;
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
      if (disposed || paused || state.status !== 'playing' || isFreecellStuck(state)) {
        clearTimer();
        return;
      }
      // Moves must not cancel/restart an active clock; otherwise every tap
      // throws away the current second and the displayed timer freezes.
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
            { preserveArms: true, preserveSelection: true, timerTick: true },
          );
        },
        1000,
        'freecell-timer',
      );
    }

    function syncShellModalClass(open) {
      const shellEl =
        (typeof root.closest === 'function' && root.closest('.spa-shell')) ||
        (typeof ctx.container?.closest === 'function' && ctx.container.closest('.spa-shell')) ||
        null;
      if (!shellEl?.classList) return;
      if (open) shellEl.classList.add('spa-shell-modal-open');
      else shellEl.classList.remove('spa-shell-modal-open');
    }

    function render() {
      syncShellModalClass(!disposed && (dealModalOpen || tutorialOpen));
      root.innerHTML = ui.renderMarkup(state, {
        resultHidden,
        selection,
        hint,
        hintBusy,
        resetArmed,
        newArmed,
        dealModalOpen,
        dealInput,
        dealError,
        tutorialOpen,
        tutorialIndex,
      });
      syncHintArc(root.querySelector?.('.spa-fc'), { active: Boolean(hint && hint.kind === 'move') });
    }

    function syncElapsedDisplay() {
      const elapsedEl = root.querySelector?.('[data-role="elapsed"]');
      if (elapsedEl) elapsedEl.textContent = ui.formatElapsed(state.elapsedMs);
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
          ctx.onGameEvent?.({
            type: 'game_result',
            gameId: 'freecell',
            won: true,
            timeSec: Math.max(1, Math.floor((Number(state.elapsedMs) || 0) / 1000)),
            moves: Number(state.moves) || 0,
            bestLabel: `${Number(state.moves) || 0} 步通关`,
          });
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
        case 'GAME_ENDED':
          break;
        case 'INVALID_TAP':
        case 'INVALID_MOVE':
        case 'NO_LEGAL_MOVE':
        case 'AUTO_COMPLETE_UNAVAILABLE':
          playSound('fc_invalid');
          break;
        case 'ELAPSED_TICK':
        default:
          break;
      }
    }

    function runCommand(command, options = {}) {
      if (disposed) return null;
      if (command?.type === 'NEW_GAME' || command?.type === 'REPLAY_DEAL') {
        dealModalOpen = false;
        dealInput = '';
        dealError = '';
      }
      const isTimerTick = command?.type === 'TICK_ELAPSED';
      const result = dispatchFreecellCommand(state, command);
      state = result.state;
      if (state.status !== 'won') resultHidden = false;
      if (!options.preserveArms) clearArms();
      if (!options.preserveSelection && !isTimerTick) {
        selection = null;
      }
      if (!isTimerTick) {
        hint = null;
        hintBusy = false;
        hintToken += 1;
      }
      for (const ev of result.events) handleEvent(ev);
      if (isTimerTick) {
        syncElapsedDisplay();
        const now = Date.now();
        if (now - lastTimerPersistAt >= 5000) {
          lastTimerPersistAt = now;
          persist(false);
        }
      } else {
        persist(false);
        lastTimerPersistAt = Date.now();
        render();
      }
      armTimer();
      return result;
    }

    function closeDealModal() {
      dealModalOpen = false;
      dealInput = '';
      dealError = '';
      render();
    }

    function openDealModal() {
      dealModalOpen = true;
      dealInput = '';
      dealError = '';
      render();
      root.querySelector?.('[data-role="deal-input"]')?.focus?.();
    }

    function requestDealCopy() {
      const label = ui.formatDealNumber(state.dealSeed);
      try {
        const clipboard = globalThis.navigator?.clipboard;
        if (!clipboard || typeof clipboard.writeText !== 'function') {
          throw new Error('clipboard unavailable');
        }
        Promise.resolve(clipboard.writeText(label)).then(
          () => ctx.toast?.(`已复制牌局号 ${label}`, 'info'),
          () => ctx.toast?.('复制失败，请手动记录牌局号', 'warning'),
        );
      } catch (_) {
        ctx.toast?.('复制失败，请手动记录牌局号', 'warning');
      }
    }

    function submitDeal() {
      const seed = ui.parseDealNumber(dealInput);
      if (seed === null) {
        dealError = `牌局号无效，请输入 0 ~ 1Z141Z3（如 ${ui.formatDealNumber(state.dealSeed)}）`;
        render();
        root.querySelector?.('[data-role="deal-input"]')?.focus?.();
        return;
      }
      dealModalOpen = false;
      dealInput = '';
      dealError = '';
      clearArms();
      runCommand({ type: 'NEW_GAME', seed });
      ctx.toast?.(`已跳至牌局 ${ui.formatDealNumber(seed)}`, 'info');
    }

    function openTutorial() {
      dealModalOpen = false;
      tutorialOpen = true;
      tutorialIndex = 0;
      render();
    }

    function closeTutorial() {
      tutorialOpen = false;
      render();
    }

    async function requestHint() {
      if (disposed || paused || state.status !== 'playing' || hintBusy) return;
      const myToken = ++hintToken;
      selection = null;
      hint = null;
      hintBusy = true;
      render();
      try {
        const res = await requestFreecellHintAsync(state);
        if (disposed || paused || myToken !== hintToken) return;
        hintBusy = false;
        if (!res) {
          hint = null;
          ctx.toast?.('暂时没有找到可走的牌，试试撤回或开新局', 'info');
        } else if (res.kind === 'unsolvable') {
          hint = null;
          ctx.toast?.(res.reason, 'warning');
        } else if (res.kind === 'autocomplete') {
          hint = null;
          ctx.toast?.(res.reason, 'info');
        } else {
          hint = res;
          playSound('tap');
        }
        render();
      } catch (_) {
        if (disposed || myToken !== hintToken) return;
        hintBusy = false;
        hint = null;
        render();
      }
    }

    function requestUndo() {
      if (state.status === 'won') return;
      runCommand({ type: 'UNDO' });
    }

    function requestMode(mode) {
      const next =
        mode === 'smart' || mode === 'manual'
          ? mode
          : state.mode === 'smart'
            ? 'manual'
            : 'smart';
      if (next === state.mode) return;
      runCommand({ type: 'SET_MODE', mode: next });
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
      if (state.status === 'playing' && state.moves > 0 && !isFreecellStuck(state) && !resetArmed) {
        armTwoTap('replay');
        render();
        return;
      }
      clearArms();
      runCommand({ type: 'REPLAY_DEAL' });
    }

    function requestNewGame() {
      if (state.status === 'playing' && state.moves > 0 && !isFreecellStuck(state) && !newArmed) {
        armTwoTap('new');
        render();
        return;
      }
      clearArms();
      const nextSeed = (Date.now() ^ ((state.dealSeed + 0x9e3779b9) >>> 0)) >>> 0;
      runCommand({ type: 'NEW_GAME', seed: nextSeed });
    }

    function doSmartTap(location) {
      if (hint && hint.from && hint.to && location) {
        const sameZone = hint.from.zone === location.zone && hint.from.index === location.index;
        const samePos =
          location.zone !== 'cascade'
          || location.cardPos === undefined
          || hint.from.cardPos === undefined
          || location.cardPos === hint.from.cardPos;
        if (sameZone && samePos) {
          const check = validateFreecellDestination(state, getMovableTail(state, hint.from), hint.to);
          if (check?.ok) {
            runCommand({ type: 'MOVE', from: hint.from, to: hint.to });
            return;
          }
        }
      }
      runCommand({ type: 'SMART_TAP', location });
    }

    function handleLocationTap(location) {
      if (disposed || paused || !location) return;
      if (state.status === 'won') return;

      if (state.mode === 'smart' && !selection) {
        // Smart taps on an empty foundation/freecell/cascade have no legal
        // destination; ignore them instead of buzzing and showing an error.
        if (location.zone === 'foundation') return;
        if (location.zone === 'freecell' && state.freecells[location.index] == null) return;
        if (location.zone === 'cascade' && !state.cascades[location.index]?.length) return;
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
          const currentSource = getMovableTail(state, from);
          const check = currentSource
            ? validateFreecellDestination(state, currentSource, { zone: location.zone, index: location.index })
            : { ok: false };
          if (check.ok) {
            lastTapAt = 0;
            runCommand({
              type: 'MOVE',
              from,
              to: { zone: location.zone, index: location.index },
            });
            return;
          }
          // Illegal drop: switch directly to another movable card/run in one tap,
          // or cancel selection cleanly without trapping the player on the old card.
          const nextSource = getMovableTail(state, location);
          if (nextSource) {
            selection = {
              zone: location.zone,
              index: location.index,
              cardPos: nextSource.from.cardPos,
              count: nextSource.cards.length,
            };
            lastTapAt = Date.now();
            playSound('tap');
            render();
            return;
          }
          lastTapAt = 0;
          selection = null;
          render();
          return;
        }

        const source = getMovableTail(state, location);
        if (!source) return;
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

      if (tutorialOpen) {
        if (target?.dataset?.role === 'tut-backdrop') {
          closeTutorial();
          return;
        }
        const backdrop = root.querySelector?.('.spa-fc-modal-backdrop');
        if (backdrop && target === backdrop) {
          closeTutorial();
          return;
        }
        const modalAction = pickAction(target);
        const act = modalAction?.dataset?.act;
        if (act === 'tut-close') closeTutorial();
        else if (act === 'tut-prev') {
          tutorialIndex = Math.max(0, tutorialIndex - 1);
          render();
        } else if (act === 'tut-next') {
          tutorialIndex = Math.min(FREECELL_TUTORIAL_LESSONS.length - 1, tutorialIndex + 1);
          render();
        } else if (act === 'tut-step') {
          const step = Number(modalAction?.dataset?.step);
          if (Number.isInteger(step)) {
            tutorialIndex = Math.max(0, Math.min(FREECELL_TUTORIAL_LESSONS.length - 1, step));
            render();
          }
        }
        return;
      }

      if (dealModalOpen) {
        if (target?.dataset?.role === 'deal-backdrop') {
          closeDealModal();
          return;
        }
        const backdrop = root.querySelector?.('.spa-fc-modal-backdrop');
        if (backdrop && target === backdrop) {
          closeDealModal();
          return;
        }
        const modalAction = pickAction(target);
        const act = modalAction?.dataset?.act;
        if (act === 'deal-copy') requestDealCopy();
        else if (act === 'deal-cancel') closeDealModal();
        return;
      }

      const action = pickAction(target);
      if (action && !action.disabled) {
        const act = action.dataset?.act;
        if (act === 'view-board') {
          resultHidden = true;
          render();
          return;
        }
        if (act === 'undo') requestUndo();
        else if (act === 'hint') requestHint();
        else if (act === 'tutorial') openTutorial();
        else if (act === 'mode') requestMode(action.dataset?.mode);
        else if (act === 'auto') requestAutoComplete();
        else if (act === 'replay') requestReplay();
        else if (act === 'new' || act === 'overlay-new') requestNewGame();
        else if (act === 'deal-modal') openDealModal();
        return;
      }
      const location = pickLocation(target);
      if (!location) {
        if (selection) {
          lastTapAt = 0;
          selection = null;
          render();
        }
        return;
      }
      handleLocationTap(location);
    }

    /* ------------------------------------------------------------ keyboard */
    function onKeyDown(ev) {
      if (!ev || disposed || paused) return;
      if (tutorialOpen) {
        if (ev.key === 'Escape') {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          ev.stopImmediatePropagation?.();
          closeTutorial();
        }
        return;
      }
      if (dealModalOpen) {
        if (ev.key === 'Escape') {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          ev.stopImmediatePropagation?.();
          closeDealModal();
        }
        return;
      }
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
        case 'h':
          ev.preventDefault?.();
          requestHint();
          break;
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

    function onSubmit(ev) {
      if (disposed || paused) return;
      const form = ev?.target;
      const isDealForm = form?.dataset?.role === 'deal-form'
        || (typeof form?.matches === 'function' && form.matches('form[data-role="deal-form"]'));
      if (!isDealForm) return;
      ev.preventDefault?.();
      const input = form.querySelector?.('[data-role="deal-input"]');
      if (input && typeof input.value === 'string') dealInput = input.value;
      submitDeal();
    }

    function onInput(ev) {
      if (disposed || paused || !dealModalOpen) return;
      const target = ev?.target;
      if (target?.dataset?.role !== 'deal-input') return;
      dealInput = String(target.value ?? '');
    }

    /* ------------------------------------------------------- wire & boot */
    const bound = [];
    function bind(target, type, fn, opts) {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, fn, opts);
      bound.push([target, type, fn, opts]);
    }

    bind(root, 'click', onClick);
    bind(root, 'submit', onSubmit);
    bind(root, 'input', onInput);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      bind(document, 'keydown', onKeyDown, { capture: true });
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      bind(window, 'resize', () => {
        if (!disposed && hint && hint.kind === 'move') {
          syncHintArc(root.querySelector?.('.spa-fc'), { active: true });
        }
      });
    }

    render();
    armTimer();

    const instance = {
      flush() {
        persist(true);
        lastTimerPersistAt = Date.now();
      },
      pause() {
        paused = true;
        clearTimer();
        clearArmTimer();
        resetArmed = false;
        newArmed = false;
        selection = null;
        hint = null;
        hintBusy = false;
        hintToken += 1;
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
        if (!opts?.skipPersist) persist(true);
        disposed = true;
        lastTimerPersistAt = Date.now();
        paused = true;
        clearTimer();
        clearArmTimer();
        selection = null;
        hint = null;
        hintBusy = false;
        hintToken += 1;
        dealModalOpen = false;
        dealInput = '';
        dealError = '';
        tutorialOpen = false;
        releaseFreecellSolver();
        syncShellModalClass(false);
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
        getHint: () => (hint ? JSON.parse(JSON.stringify(hint)) : null),
        dispatch: (command) => {
          runCommand(command);
          return JSON.parse(JSON.stringify(state));
        },
        tap: handleLocationTap,
        click: (act, dataset = {}) => {
          const target = {
            dataset: { act, ...dataset },
            disabled: false,
            closest(selector) {
              return selector === '[data-act]' ? target : null;
            },
          };
          onClick({ target });
        },
        undo: requestUndo,
        hint: requestHint,
        openTutorial,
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
    instance.destroy = instance.unmount;
    return instance;
  },
};