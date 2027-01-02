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
  isSpiderStuck,
  isValidSpiderState,
  validateMove,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const {
  warmupSpiderSolver,
  releaseSpiderSolver,
  hasSpiderHintCache,
  getSpiderHintSync,
  requestSpiderHintAsync,
} = await import(new URL(`./solver.js${query}`, import.meta.url).href);
const { SPIDER_TUTORIAL_LESSONS } = await import(
  new URL(`./tutorial.js${query}`, import.meta.url).href
);
const { syncHintArc } = await import(new URL(`../../shell/hint-arc.js${query}`, import.meta.url).href);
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
    let hintBusy = false;
    let hintToken = 0;
    let tutorialOpen = false;
    let tutorialIndex = 0;
    let replayArmed = false;
    let newArmed = false;
    let modeArmed = null;
    let armTimeout = null;
    let landscape = Boolean(ctx.getPrefs?.()?.spiderLandscape);
    let scrollDrag = null;
    let suppressClickUntil = 0;
    let runSeq = 0;
    const reportedWinKeys = new Set();
    const currentWinKey = () => `${state.dealSeed}:${state.mode || 1}:${runSeq}`;
    if (state.status === 'won') reportedWinKeys.add(currentWinKey());

    const root = document.createElement('div');
    root.className = 'spa-sp-host';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    warmupSpiderSolver(state.mode).catch(() => {});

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

    /* ------------------------------------------------- board drag-scroll */
    // Touch points and mouse positions share clientX/clientY; touch events
    // carry their coordinates on touches[0] instead.
    function pointFromEvent(ev, source) {
      // TouchEvent.touches is a TouchList (array-like, not an Array) in
      // real WebViews, so rely on length rather than Array.isArray.
      const point =
        source && typeof source.length === 'number' && source.length > 0
          ? source[0]
          : ev;
      const x = Number(point?.clientX);
      const y = Number(point?.clientY);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { x, y };
    }

    function boardAt(target) {
      if (!target || typeof target.closest !== 'function') return null;
      return target.closest('.spa-sp-board') || null;
    }

    function boardCanScroll(board) {
      if (!board) return false;
      return isLandscapeMode() || board.scrollHeight > board.clientHeight;
    }

    function clampBoardScroll(board, value) {
      const max = Math.max(0, (board.scrollHeight || 0) - (board.clientHeight || 0));
      return Math.max(0, Math.min(max, value));
    }

    // The shell is rotated 90deg in landscape. A CSS matrix(a,b,c,d,e,f) maps
    // local +Y to the screen vector (c,d), so project the finger delta onto it.
    function localVerticalDelta(dx, dy) {
      let c = 0;
      let d = 1;
      try {
        const shell =
          (typeof root.closest === 'function' && root.closest('.spa-shell')) || root;
        const style =
          typeof getComputedStyle === 'function' ? getComputedStyle(shell) : null;
        const transform = style?.transform;
        if (transform && transform !== 'none') {
          const match = /matrix\(([^)]+)\)/.exec(transform);
          const values = match ? match[1].split(',').map(Number) : [];
          if (values.length === 6 && Number.isFinite(values[2]) && Number.isFinite(values[3])) {
            c = values[2];
            d = values[3];
          }
        }
      } catch (_) {
        /* fall back to the unrotated axis */
      }
      return dx * c + dy * d;
    }

    function startScrollDrag(ev) {
      if (disposed) return;
      const board = boardAt(ev?.target);
      if (!boardCanScroll(board)) return;
      const point = pointFromEvent(ev, ev?.touches);
      if (!point) return;
      scrollDrag = {
        board,
        startX: point.x,
        startY: point.y,
        startTop: Number(board.scrollTop) || 0,
        active: false,
        pointerId: ev?.pointerId,
      };
    }

    function moveScrollDrag(ev) {
      if (disposed || !scrollDrag) return;
      if (
        scrollDrag.pointerId !== undefined &&
        ev?.pointerId !== undefined &&
        ev.pointerId !== scrollDrag.pointerId
      ) {
        return;
      }
      const point = pointFromEvent(ev, ev?.touches);
      if (!point) return;
      const dyLocal = localVerticalDelta(
        point.x - scrollDrag.startX,
        point.y - scrollDrag.startY,
      );
      if (!scrollDrag.active) {
        if (Math.abs(dyLocal) < 8) return;
        scrollDrag.active = true;
      }
      ev?.preventDefault?.();
      scrollDrag.board.scrollTop = clampBoardScroll(
        scrollDrag.board,
        scrollDrag.startTop - dyLocal,
      );
      suppressClickUntil = Date.now() + 150;
    }

    function endScrollDrag() {
      scrollDrag = null;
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
      if (disposed || paused || state.status !== 'playing' || isSpiderStuck(state)) {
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
      // innerHTML replaces the board; keep the player at the same scroll offset
      // so selecting or moving a card never jumps a landscape table to the top.
      const previousBoard = root.querySelector?.('.spa-sp-board');
      const previousScrollTop = previousBoard ? Number(previousBoard.scrollTop) || 0 : 0;
      root.innerHTML = ui.renderMarkup(state, {
        selection,
        hint,
        hintBusy,
        replayArmed,
        newArmed,
        landscape,
        modeArmed,
        tutorialOpen,
        tutorialIndex,
        stuck: isSpiderStuck(state),
      });
      if (previousBoard) {
        const nextBoard = root.querySelector?.('.spa-sp-board');
        if (nextBoard) nextBoard.scrollTop = previousScrollTop;
      }
      const spHost = root.querySelector?.('.spa-sp');
      const hasMoveHint = Boolean(hint && hint.from && hint.to);
      syncHintArc(spHost, { active: hasMoveHint });
      if (hasMoveHint && landscape) {
        const boardEl = root.querySelector?.('.spa-sp-board');
        if (boardEl) {
          boardEl.onscroll = () => {
            if (!disposed && hint && hint.from && hint.to) {
              syncHintArc(root.querySelector?.('.spa-sp'), { active: true });
            }
          };
        }
      }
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
          break;
        case 'UNDONE':
          playSound('sp_undo');
          break;
        case 'WON': {
          playSound('sp_win');
          const key = currentWinKey();
          if (ev.firstWin !== false && !reportedWinKeys.has(key)) {
            reportedWinKeys.add(key);
            ctx.onGameEvent?.({
              type: 'game_result',
              gameId: 'spider',
              subId: `${state.mode === 4 ? 4 : state.mode === 2 ? 2 : 1}suit`,
              won: true,
              timeSec: Math.max(1, Math.floor((Number(state.elapsedMs) || 0) / 1000)),
              moves: Number(state.moves) || 0,
              bestLabel: `${Number(state.moves) || 0} 步收完`,
            });
          }
          break;
        }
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
        case 'INVALID_TAP':
        case 'INVALID_MOVE':
        case 'NO_LEGAL_MOVE':
          playSound('sp_invalid');
          break;
        case 'UNDO_EMPTY':
        case 'GAME_ENDED':
          break;
        case 'GAME_RESET':
        case 'DEAL_REPLAYED':
        case 'MODE_SET':
          runSeq += 1;
          playSound('tap');
          break;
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
        hintBusy = false;
        hintToken += 1;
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

    function openTutorial() {
      tutorialOpen = true;
      tutorialIndex = 0;
      render();
    }

    function closeTutorial() {
      tutorialOpen = false;
      render();
    }

    function requestHint() {
      if (disposed || paused || state.status !== 'playing' || hintBusy) return;
      const myToken = ++hintToken;
      selection = null;

      // Cached position (repeat taps cycle smoothly through top-3) or runtimes
      // without Web Workers (Node tests / legacy WebViews): respond immediately.
      if (hasSpiderHintCache(state) || typeof Worker !== 'function') {
        const { hint: quick } = getSpiderHintSync(state);
        if (!quick) {
          hint = null;
          ctx.toast?.('没有找到可走的牌，试试撤回或开新局', 'info');
          render();
          return;
        }
        hint = quick;
        if (quick.stock) {
          ctx.toast?.(quick.reason || '当前暂无更优走法，建议点「发牌」发一轮新牌', 'info');
        }
        playSound('tap');
        render();
        return;
      }

      // Fresh position with Web Worker: resolve the merged Dealbreaker + Beam
      // Search ranking ONCE before drawing the highlight & arc so the arrow
      // never flashes one move and jumps to another 150ms later.
      hintBusy = true;
      render();
      requestSpiderHintAsync(state)
        .then((resolved) => {
          if (disposed || paused || myToken !== hintToken) return;
          hintBusy = false;
          if (!resolved) {
            hint = null;
            ctx.toast?.('没有找到可走的牌，试试撤回或开新局', 'info');
            render();
            return;
          }
          hint = resolved;
          if (resolved.stock) {
            ctx.toast?.(resolved.reason || '当前暂无更优走法，建议点「发牌」发一轮新牌', 'info');
          }
          playSound('tap');
          render();
        })
        .catch(() => {
          if (disposed || paused || myToken !== hintToken) return;
          hintBusy = false;
          const { hint: fallback } = getSpiderHintSync(state);
          hint = fallback || null;
          if (!hint) {
            ctx.toast?.('没有找到可走的牌，试试撤回或开新局', 'info');
          } else if (hint.stock) {
            ctx.toast?.(hint.reason || '当前暂无更优走法，建议点「发牌」发一轮新牌', 'info');
            playSound('tap');
          } else {
            playSound('tap');
          }
          render();
        });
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
        return;
      }
      clearArms();
      selection = null;
      hint = null;
      runCommand({ type: 'SET_MODE', mode: nextMode });
    }

    function requestInteraction() {
      runCommand({
        type: 'SET_INTERACTION',
        interaction: state.interaction === 'smart' ? 'manual' : 'smart',
      });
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
    }

    function handleColumnTap(column, cardPos) {
      if (disposed || paused) return;
      if (state.status === 'won') return;
      if (state.interaction === 'smart') {
        if (cardPos === undefined) return;
        if (hint && hint.from && hint.to && hint.from.column === column && hint.from.cardPos === cardPos) {
          const check = validateMove(state, hint.from, hint.to);
          if (check.ok) {
            runCommand({ type: 'MOVE', from: hint.from, to: hint.to });
            return;
          }
        }
        runCommand({ type: 'SMART_TAP', column, cardPos });
        return;
      }

      if (selection) {
        if (selection.column === column) {
          selection = null;
          render();
          return;
        }
        const check = validateMove(
          state,
          { column: selection.column, cardPos: selection.cardPos },
          { column },
        );
        if (check.ok) {
          runCommand({
            type: 'MOVE',
            from: { column: selection.column, cardPos: selection.cardPos },
            to: { column },
          });
          return;
        }
        // The drop was illegal. A different movable face-up run under the finger
        // becomes the new selection in one tap, instead of forcing the player to
        // first clear the old ring. Hidden cards, broken runs and empty columns
        // simply clear the selection with no interrupting toast.
        const run = cardPos !== undefined ? getMovableRun(state, column, cardPos) : null;
        if (run) {
          hint = null;
          selection = { column, cardPos, count: run.cards.length };
          playSound('tap');
          render();
          return;
        }
        selection = null;
        render();
        return;
      }

      if (cardPos === undefined) return;
      const run = getMovableRun(state, column, cardPos);
      if (!run) {
        playSound('sp_invalid');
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
      // A drag that scrolled the board must never fire the tap it ended on.
      if (suppressClickUntil && Date.now() < suppressClickUntil && boardAt(target)) {
        suppressClickUntil = 0;
        return;
      }
      if (tutorialOpen) {
        if (target?.dataset?.role === 'tut-backdrop') {
          closeTutorial();
          return;
        }
        const backdrop = root.querySelector?.('.spa-sp-modal-backdrop');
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
          tutorialIndex = Math.min(SPIDER_TUTORIAL_LESSONS.length - 1, tutorialIndex + 1);
          render();
        } else if (act === 'tut-step') {
          const step = Number(modalAction?.dataset?.step);
          if (Number.isInteger(step)) {
            tutorialIndex = Math.max(0, Math.min(SPIDER_TUTORIAL_LESSONS.length - 1, step));
            render();
          }
        }
        return;
      }

      const action = pickAction(target);
      if (action && !action.disabled) {
        const act = action.dataset?.act;
        if (act === 'undo') requestUndo();
        else if (act === 'hint') requestHint();
        else if (act === 'tutorial') openTutorial();
        else if (act === 'deal') requestDeal();
        else if (act === 'interaction') requestInteraction();
        else if (act === 'landscape') requestLandscape();
        else if (act === 'replay') requestReplay();
        else if (act === 'new' || act === 'overlay-new') requestNewGame();
        else if (act === 'mode') requestMode(Number(action.dataset?.spMode));
        return;
      }
      const location = pickColumnTap(target);
      if (!location) {
        if (selection) {
          selection = null;
          render();
        }
        return;
      }
      handleColumnTap(location.column, location.cardPos);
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
    bind(root, 'pointerdown', startScrollDrag, { passive: true });
    bind(root, 'pointermove', moveScrollDrag, { passive: false });
    bind(root, 'pointerup', endScrollDrag);
    bind(root, 'pointercancel', endScrollDrag);
    if (typeof globalThis.PointerEvent === 'undefined') {
      // Old WebViews without PointerEvent still get the same drag-to-scroll.
      bind(root, 'touchstart', startScrollDrag, { passive: true });
      bind(root, 'touchmove', moveScrollDrag, { passive: false });
      bind(root, 'touchend', endScrollDrag);
      bind(root, 'touchcancel', endScrollDrag);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      bind(document, 'keydown', onKeyDown, { capture: true });
      // A finger can slide off the board/root before lifting; ending the drag
      // on document keeps scrollDrag from sticking. bind() makes teardown clean.
      bind(document, 'pointerup', endScrollDrag);
      bind(document, 'pointercancel', endScrollDrag);
      if (typeof globalThis.PointerEvent === 'undefined') {
        bind(document, 'touchend', endScrollDrag);
        bind(document, 'touchcancel', endScrollDrag);
      }
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      bind(window, 'resize', () => {
        if (!disposed && hint && hint.from && hint.to) {
          syncHintArc(root.querySelector?.('.spa-sp'), { active: true });
        }
      });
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
      hintBusy = false;
      hintToken += 1;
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
      hintBusy = false;
      hintToken += 1;
      tutorialOpen = false;
      replayArmed = false;
      newArmed = false;
      modeArmed = null;
      scrollDrag = null;
      suppressClickUntil = 0;
      releaseSpiderSolver();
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
        openTutorial,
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
