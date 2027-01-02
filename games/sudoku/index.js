/**
 * Sudoku controller: persistence, selection/keyboard wiring, notes mode,
 * full-history undo, hints, 1s timer lifecycle and two-tap new-game guards.
 *
 * The import.meta.url query string is propagated to engine/ui so hot reload
 * cache-busts all three Sudoku files together.
 */

const query = new URL(import.meta.url).search;
const {
  DIFFICULTIES,
  createInitialSudokuState,
  dispatchSudokuCommand,
  isValidSudokuState,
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
    const action = target.closest('[data-act]');
    if (action) return action;
  }
  return target.dataset?.act ? target : null;
}

function pickCell(target) {
  if (!target) return null;
  let cell = null;
  if (typeof target.closest === 'function') {
    cell = target.closest('[data-cell]');
  }
  if (!cell && target.dataset?.cell !== undefined) cell = target;
  if (!cell || !cell.dataset) return null;
  const index = Number(cell.dataset.cell);
  return Number.isInteger(index) && index >= 0 && index < 81 ? index : null;
}

export const sudokuGame = {
  id: 'sudoku',
  name: '数独',
  icon: '🔢',
  subtitle: '唯一解生成 · 四档难度 · 铅笔笔记 · 多步撤回 · 智能提示',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidSudokuState,

  mount(ctx) {
    let saved = null;
    try {
      saved = ctx.storage.getGameData('sudoku');
    } catch (_) {
      saved = null;
    }

    let state;
    if (saved !== null && saved !== undefined) {
      if (isValidSudokuState(saved)) {
        state = saved;
      } else {
        let backedUp = false;
        try {
          backedUp = Boolean(ctx.storage.backupCrashSnapshot?.('sudoku:invalid_save'));
        } catch (_) {
          backedUp = false;
        }
        ctx.toast?.(
          backedUp
            ? '检测到损坏的数独存档，已自动备份并开启新局'
            : '检测到损坏的数独存档，已开启新局（备份失败）',
          'warning',
        );
        state = createInitialSudokuState({ seed: Date.now() });
        try {
          ctx.storage.setGameData('sudoku', state, { immediate: true });
        } catch (_) {}
      }
    } else {
      state = createInitialSudokuState();
      try {
        ctx.storage.setGameData('sudoku', state);
      } catch (_) {}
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
    let runSeq = 0;
    const reportedWinKeys = new Set();
    const currentWinKey = () => `${state.seed}:${state.difficulty || 'medium'}:${runSeq}`;
    if (state.status === 'won') reportedWinKeys.add(currentWinKey());

    const root = document.createElement('div');
    root.className = 'spa-sd-host';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('数独');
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
        ctx.storage.setGameData('sudoku', state, { immediate });
      } catch (_) {}
    }

    function clearTimer() {
      if (timerId !== null) {
        try {
          ctx.scheduler?.cancel?.(timerId);
        } catch (_) {}
        timerId = null;
      }
      lastTickAt = 0;
    }

    function flushElapsed({ renderNow = false } = {}) {
      if (disposed || paused || state.status !== 'playing' || !lastTickAt) return;
      const now = Date.now();
      const deltaMs = Math.max(0, now - lastTickAt);
      lastTickAt = now;
      if (deltaMs <= 0) return;
      const result = dispatchSudokuCommand(state, { type: 'TICK_ELAPSED', deltaMs });
      state = result.state;
      if (renderNow) syncElapsedDisplay();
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

    function armTwoTap(kind, difficulty = null) {
      clearArmTimer();
      if (kind === 'reset') {
        resetArmed = true;
        difficultyArmed = null;
      } else {
        difficultyArmed = difficulty;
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

    function hasProgress() {
      if (state.status !== 'playing') return false;
      // A running clock alone is not progress: idling on a fresh board must
      // not turn the New Game button into a two-tap confirmation.
      if (state.hints > 0 || state.mistakes > 0) return true;
      if (state.undoStack.length > 0) return true;
      if (state.notes.some((cellNotes) => Array.isArray(cellNotes) && cellNotes.length > 0)) {
        return true;
      }
      for (let index = 0; index < state.board.length; index += 1) {
        if (state.board[index] !== state.givens[index]) return true;
      }
      return false;
    }

    function armTimer() {
      if (disposed || paused || state.status !== 'playing') {
        clearTimer();
        return;
      }
      if (timerId !== null) return;
      lastTickAt = Date.now();
      if (typeof ctx.scheduler?.schedule !== 'function') return;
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
        'sudoku-timer',
      );
    }

    function render() {
      root.innerHTML = ui.renderMarkup(state, { resetArmed, difficultyArmed, resultHidden });
    }

    function syncElapsedDisplay() {
      const elapsedEl = root.querySelector?.('[data-role="elapsed"]');
      if (elapsedEl) elapsedEl.textContent = ui.formatElapsed(state.elapsedMs);
    }

    function handleEvent(ev) {
      switch (ev.type) {
        case 'PLACED':
          playSound(ev.correct ? 'sd_place' : 'sd_error');
          break;
        case 'NOTE_TOGGLED':
          playSound('sd_note');
          break;
        case 'ERASED':
          playSound('sd_erase');
          break;
        case 'HINT_APPLIED':
          playSound('sd_hint');
          break;
        case 'WON': {
          playSound('sd_win');
          const key = currentWinKey();
          if (ev.firstWin !== false && !reportedWinKeys.has(key)) {
            reportedWinKeys.add(key);
            const usedHints = Math.max(
              Number(state.hintsUsedTotal) || 0,
              Number(state.hints) || 0,
            );
            ctx.onGameEvent?.({
              type: 'game_result',
              gameId: 'sudoku',
              subId: state.difficulty || 'medium',
              won: true,
              perfect: !state.hadMistake && (Number(state.mistakes) || 0) === 0,
              timeSec: Math.max(1, Math.floor((Number(state.elapsedMs) || 0) / 1000)),
              bestLabel: usedHints === 0 ? '0 提示通关' : `${usedHints} 次提示`,
            });
          }
          break;
        }
        case 'GAME_RESET':
        case 'DIFFICULTY_SET':
          runSeq += 1;
          playSound('tap');
          break;
        case 'UNDONE':
          playSound('tap');
          break;
        case 'NOTE_MODE_SET':
          playSound('tap');
          break;
        case 'GIVEN_LOCKED':
          playSound('sd_error');
          break;
        case 'NO_SELECTION':
        case 'UNDO_EMPTY':
          break;
        case 'HINT_NOOP':
          ctx.toast?.('没有可提示的空格了', 'info');
          break;
        case 'INVALID_DIGIT':
        case 'INVALID_INDEX':
        case 'INVALID_DIFFICULTY':
        case 'PLACE_NOOP':
        case 'ERASE_NOOP':
        case 'CELL_FILLED':
        case 'GAME_ENDED':
        case 'CELL_SELECTED':
        case 'ELAPSED_TICK':
        default:
          break;
      }
    }

    function runCommand(command, options = {}) {
      if (disposed) return null;
      const isTimerTick = command?.type === 'TICK_ELAPSED';
      const isResetCommand =
        command?.type === 'NEW_GAME' || command?.type === 'SET_DIFFICULTY';
      if (!isTimerTick && !isResetCommand && state.status === 'playing') {
        flushElapsed({ renderNow: false });
      }
      if (isResetCommand) {
        clearTimer();
      }
      const result = dispatchSudokuCommand(state, command);
      state = result.state;
      if (state.status === 'playing' || state.status === 'ready') resultHidden = false;
      if (!options.preserveArms) clearArms();
      for (const ev of result.events) handleEvent(ev);
      if (isTimerTick) {
        // Rebuilding the board every second interrupts taps and text selection;
        // only the clock readout changes during a tick.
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

    function firstEmptyCell() {
      for (let index = 0; index < state.board.length; index += 1) {
        if (state.board[index] === 0 && state.givens[index] === 0) return index;
      }
      return null;
    }

    function requestDigit(digit) {
      if (disposed || paused) return;
      if (state.status !== 'playing') return;
      if (state.selectedIndex === null) {
        const index = firstEmptyCell();
        if (index === null) return;
        runCommand({ type: 'SELECT_CELL', index });
      }
      runCommand({ type: 'PLACE_DIGIT', digit: Number(digit) });
    }

    function requestErase() {
      if (disposed || paused) return;
      runCommand({ type: 'ERASE' });
    }

    function requestUndo() {
      if (disposed || paused) return;
      runCommand({ type: 'UNDO' });
    }

    function requestHint() {
      if (disposed || paused) return;
      runCommand({ type: 'HINT' });
    }

    function requestNoteMode() {
      if (disposed || paused) return;
      if (state.status !== 'playing') return;
      runCommand({ type: 'TOGGLE_NOTE_MODE' });
    }

    function requestNew() {
      if (disposed || paused) return;
      if (hasProgress() && !resetArmed) {
        armTwoTap('reset');
        render();
        return;
      }
      const difficulty = state.difficulty;
      clearArms();
      runCommand({ type: 'NEW_GAME', difficulty, seed: Date.now() });
    }

    function requestDifficulty(id) {
      if (disposed || paused) return;
      if (!Object.prototype.hasOwnProperty.call(DIFFICULTIES, id)) return;
      if (id === state.difficulty) return;
      if (hasProgress() && difficultyArmed !== id) {
        armTwoTap('difficulty', id);
        render();
        return;
      }
      clearArms();
      runCommand({ type: 'NEW_GAME', difficulty: id, seed: Date.now() });
    }

    function selectCell(index) {
      if (disposed || paused) return;
      if (index === null || index === undefined) return;
      runCommand({ type: 'SELECT_CELL', index });
    }

    function moveSelection(dr, dc) {
      const current = Number.isInteger(state.selectedIndex) ? state.selectedIndex : 40;
      const row = Math.max(0, Math.min(8, Math.floor(current / 9) + dr));
      const col = Math.max(0, Math.min(8, (current % 9) + dc));
      selectCell(row * 9 + col);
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
        if (act === 'difficulty') {
          requestDifficulty(action.dataset.difficulty);
          return;
        }
        if (act === 'new' || act === 'overlay-new') {
          requestNew();
          return;
        }
        clearArms();
        if (act === 'undo') requestUndo();
        else if (act === 'erase') requestErase();
        else if (act === 'note') requestNoteMode();
        else if (act === 'hint') requestHint();
        else if (act === 'digit') requestDigit(action.dataset.digit);
        return;
      }
      const index = pickCell(target);
      if (index === null) return;
      clearArms();
      selectCell(index);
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

      const key = typeof ev.key === 'string' ? ev.key : '';
      const lower = key.toLowerCase();
      const mod = Boolean(ev.ctrlKey || ev.metaKey);

      if (mod && !ev.altKey && lower === 'z') {
        ev.preventDefault?.();
        requestUndo();
        return;
      }
      if (mod || ev.altKey) return;

      if (/^[1-9]$/.test(key)) {
        ev.preventDefault?.();
        requestDigit(Number(key));
        return;
      }

      switch (lower) {
        case 'arrowup':
          ev.preventDefault?.();
          moveSelection(-1, 0);
          break;
        case 'arrowdown':
          ev.preventDefault?.();
          moveSelection(1, 0);
          break;
        case 'arrowleft':
          ev.preventDefault?.();
          moveSelection(0, -1);
          break;
        case 'arrowright':
          ev.preventDefault?.();
          moveSelection(0, 1);
          break;
        case 'n':
          ev.preventDefault?.();
          requestNoteMode();
          break;
        case 'backspace':
        case 'delete':
          ev.preventDefault?.();
          requestErase();
          break;
        case 'z':
        case 'u':
          ev.preventDefault?.();
          requestUndo();
          break;
        case 'r':
          if (ev.repeat) return;
          ev.preventDefault?.();
          requestNew();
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

    const instance = {
      flush() {
        flushElapsed({ renderNow: true });
        persist(true);
        lastTimerPersistAt = Date.now();
      },
      pause() {
        flushElapsed({ renderNow: false });
        paused = true;
        clearTimer();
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
          flushElapsed({ renderNow: false });
          persist(true);
        }
        disposed = true;
        paused = true;
        clearTimer();
        clearArms();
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
        select: selectCell,
        place: requestDigit,
        erase: requestErase,
        undo: requestUndo,
        hint: requestHint,
        toggleNoteMode: requestNoteMode,
        newGame: requestNew,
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
        handleKey: (key, opts = {}) =>
          onKeyDown({ key, target: opts.target, ...opts }),
        listenerCount: () => {
          if (typeof root.listenerCount !== 'function') return 0;
          return root.listenerCount();
        },
      },
    };

    // Shell lifecycle aliases: app.js calls pause/resume/unmount, while older
    // cartridge specs and hot-reload hosts may look for these names.
    instance.onPause = () => instance.pause();
    instance.onResume = () => instance.resume();
    instance.destroy = (opts) => instance.unmount(opts);
    return instance;
  },
};