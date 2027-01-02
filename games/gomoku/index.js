/**
 * Gomoku / Renju cartridge controller: persistence, AI turn scheduling,
 * real-time advisor, sound feedback, and clean lifecycle teardown.
 *
 * Hot-reload: import.meta.url query string is propagated to all submodules.
 */

const query = new URL(import.meta.url).search;
const {
  EMPTY,
  BLACK,
  WHITE,
  createInitialGomokuState,
  dispatchGomokuCommand,
  isValidGomokuState,
  forbiddenReasonLabel,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const { chooseGomokuMove, getGomokuAdvice } = await import(
  new URL(`./ai.js${query}`, import.meta.url).href
);
const { renderGomokuMarkup, clientPointToBoardCell } = await import(
  new URL(`./ui.js${query}`, import.meta.url).href
);

const SAVE_KEY = 'gomoku';
const ARM_TIMEOUT_MS = 3000;
const AI_DELAY_MS = 240;

export const gomokuGame = {
  id: 'gomoku',
  name: '五子棋',
  icon: '⚫',
  subtitle: '标准/连珠禁手 · 三档算杀AI · 实时参谋',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidGomokuState,

  mount(ctx) {
    let saved = null;
    try {
      saved = ctx.storage?.getGameData?.(SAVE_KEY);
    } catch (_) {
      saved = null;
    }

    let state;
    if (saved !== null && saved !== undefined) {
      if (isValidGomokuState(saved)) {
        state = saved;
      } else {
        let backedUp = false;
        try {
          backedUp = Boolean(ctx.storage?.backupCrashSnapshot?.('gomoku:invalid_save'));
        } catch (_) {}
        ctx.toast?.(
          backedUp
            ? '检测到损坏的五子棋存档，已自动备份并开启新局'
            : '检测到损坏的五子棋存档，已开启新局',
          'warning',
        );
        state = createInitialGomokuState();
        try {
          ctx.storage?.setGameData?.(SAVE_KEY, state, { immediate: true });
        } catch (_) {}
      }
    } else {
      state = createInitialGomokuState();
    }

    const prefs = ctx.getPrefs?.() || {};
    const ui = {
      advisorOn: prefs.gomokuAdvisor !== undefined ? Boolean(prefs.gomokuAdvisor) : true,
      showNumbers: Boolean(prefs.gomokuShowNumbers),
      confirmTap: prefs.gomokuConfirmTap !== undefined ? Boolean(prefs.gomokuConfirmTap) : false,
      pendingMove: null,
      modeModalOpen: false,
      draftConfig: null,
      modeArmed: false,
      restartArmed: false,
      resignArmed: false,
      resultOpen: false,
    };

    let disposed = false;
    let paused = false;
    let aiTimer = null;
    let armTimer = null;
    let cachedAdviceKey = '';
    let cachedAdvice = null;

    const root = document.createElement('div');
    root.className = 'spa-gm-host';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('五子棋');
    } catch (_) {}

    function playSound(cue) {
      try {
        ctx.sound?.play?.(cue);
      } catch (_) {}
    }

    function persist(immediate = false) {
      try {
        ctx.storage?.setGameData?.(SAVE_KEY, state, { immediate });
      } catch (_) {}
    }

    function updatePref(patch) {
      try {
        ctx.storage?.updatePrefs?.(patch);
      } catch (_) {}
    }

    function scheduleTask(fn, delay, tag) {
      if (ctx.scheduler && typeof ctx.scheduler.schedule === 'function') {
        return { kind: 'scheduler', id: ctx.scheduler.schedule(fn, delay, tag) };
      }
      return { kind: 'timeout', id: setTimeout(fn, delay) };
    }

    function cancelTask(handle) {
      if (!handle) return;
      if (handle.kind === 'scheduler') {
        try { ctx.scheduler?.cancel?.(handle.id); } catch (_) {}
      } else {
        clearTimeout(handle.id);
      }
    }

    function clearAiTimer() {
      if (aiTimer) {
        cancelTask(aiTimer);
        aiTimer = null;
      }
    }

    function clearArmTimer() {
      if (armTimer) {
        cancelTask(armTimer);
        armTimer = null;
      }
    }

    function disarmAll() {
      clearArmTimer();
      ui.restartArmed = false;
      ui.resignArmed = false;
      ui.modeArmed = false;
    }

    function armResetTimer() {
      clearArmTimer();
      armTimer = scheduleTask(() => {
        armTimer = null;
        if (disposed) return;
        ui.restartArmed = false;
        ui.resignArmed = false;
        ui.modeArmed = false;
        render();
      }, ARM_TIMEOUT_MS, 'gomoku:arm');
    }

    function computeAdvice() {
      if (!ui.advisorOn || state.status !== 'playing') {
        cachedAdviceKey = '';
        cachedAdvice = null;
        return null;
      }
      const key = `${state.moves.length}:${state.turn}:${state.rule}:${state.playerColor}:${state.lastMove?.row ?? -1},${state.lastMove?.col ?? -1}`;
      if (key === cachedAdviceKey) return cachedAdvice;
      cachedAdviceKey = key;
      cachedAdvice = getGomokuAdvice(state);
      return cachedAdvice;
    }

    function syncShellModalClass() {
      const shell = ctx.container?.closest?.('.spa-shell');
      if (!shell) return;
      const open = ui.modeModalOpen || ui.resultOpen;
      shell.classList.toggle('spa-shell-modal-open', open);
    }

    function reportRecord(resultKind) {
      try {
        const won = resultKind === 'win';
        const subId = `${state.rule}_${state.difficulty}`;
        const subStats = state.stats?.bySub?.[subId];
        const streak = subStats?.bestStreak ?? (won ? 1 : 0);
        ctx.onGameEvent?.({
          type: 'game_result',
          gameId: 'gomoku',
          subId,
          won,
          draw: resultKind === 'draw',
          ...(won ? { moves: state.moves.length, streak, bestLabel: `${state.moves.length}手胜` } : {}),
        });
      } catch (_) {}
    }

    function render() {
      if (disposed) return;
      const advice = computeAdvice();
      root.innerHTML = renderGomokuMarkup(state, ui, advice);
      syncShellModalClass();
    }

    function scheduleAiIfNeeded() {
      clearAiTimer();
      if (disposed || paused || state.status !== 'playing') return;
      if (state.turn === state.playerColor) return;
      aiTimer = scheduleTask(() => {
        aiTimer = null;
        if (disposed || paused || state.status !== 'playing') return;
        if (state.turn === state.playerColor) return;
        const wasSettled = Boolean(state.settled);
        let move = chooseGomokuMove(state, { difficulty: state.difficulty, color: state.turn });
        if (!move) return;
        let res = dispatchGomokuCommand(state, {
          type: 'place',
          row: move.row,
          col: move.col,
          color: state.turn,
        });
        if (!res.ok) {
          // Defensive fallback: scan for any legal empty intersection so AI can never stall
          outer: for (let r = 0; r < state.size; r += 1) {
            for (let c = 0; c < state.size; c += 1) {
              if (state.board[r][c] !== EMPTY) continue;
              const trial = dispatchGomokuCommand(state, { type: 'place', row: r, col: c, color: state.turn });
              if (trial.ok) {
                res = trial;
                break outer;
              }
            }
          }
          if (!res.ok) return;
        }
        state = res.state;
        persist(state.status !== 'playing');
        if (res.event === 'win') {
          playSound('lose');
          if (!wasSettled) reportRecord('loss');
          ctx.toast?.('AI 连成五子，可点击「查看结算」或「再来一局」', 'info');
        } else if (res.event === 'draw') {
          playSound('click');
          if (!wasSettled) reportRecord('draw');
          ctx.toast?.('平局收官', 'info');
        } else {
          playSound('tile');
        }
        render();
      }, AI_DELAY_MS, 'gomoku:ai');
    }

    function executePlayerMove(row, col) {
      if (state.status !== 'playing' || state.turn !== state.playerColor) return;
      const wasSettled = Boolean(state.settled);
      const res = dispatchGomokuCommand(state, {
        type: 'place',
        row,
        col,
        color: state.playerColor,
      });
      if (!res.ok) {
        if (res.error === 'forbidden') {
          playSound('error');
          ctx.toast?.(`此处为黑棋${forbiddenReasonLabel(res.forbiddenReason)}，不可落子`, 'warning');
        }
        return;
      }
      ui.pendingMove = null;
      disarmAll();
      state = res.state;
      persist(state.status !== 'playing');
      if (res.event === 'win') {
        playSound('win');
        if (!wasSettled) reportRecord('win');
        ctx.toast?.('五连得胜！', 'success');
      } else if (res.event === 'draw') {
        playSound('click');
        if (!wasSettled) reportRecord('draw');
        ctx.toast?.('平局收官', 'info');
      } else {
        playSound('tile');
      }
      render();
      scheduleAiIfNeeded();
    }

    function handleBoardClick(e) {
      if (state.status !== 'playing' || state.turn !== state.playerColor) return;
      const svg = root.querySelector('[data-role="gm-board-svg"]');
      const cell = clientPointToBoardCell(svg, e.clientX, e.clientY);
      if (!cell) return;
      if (state.board[cell.row][cell.col] !== EMPTY) return;

      if (ui.confirmTap) {
        if (ui.pendingMove && ui.pendingMove.row === cell.row && ui.pendingMove.col === cell.col) {
          executePlayerMove(cell.row, cell.col);
        } else {
          ui.pendingMove = cell;
          playSound('click');
          render();
        }
      } else {
        executePlayerMove(cell.row, cell.col);
      }
    }

    function handleClick(e) {
      if (disposed) return;
      const target = e.target;

      // Board tap
      const boardWrap = target?.closest?.('[data-role="gm-board-wrap"]');
      if (boardWrap) {
        handleBoardClick(e);
        return;
      }

      const btn = target?.closest?.('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;

      if (act === 'close-mode-backdrop' && target !== btn) return;
      if (act === 'close-result-backdrop' && target !== btn) return;

      switch (act) {
        case 'toggle-advisor': {
          ui.advisorOn = !ui.advisorOn;
          updatePref({ gomokuAdvisor: ui.advisorOn });
          playSound('click');
          render();
          break;
        }
        case 'toggle-numbers': {
          ui.showNumbers = !ui.showNumbers;
          updatePref({ gomokuShowNumbers: ui.showNumbers });
          playSound('click');
          render();
          break;
        }
        case 'toggle-confirm': {
          ui.confirmTap = !ui.confirmTap;
          ui.pendingMove = null;
          updatePref({ gomokuConfirmTap: ui.confirmTap });
          playSound('click');
          render();
          break;
        }
        case 'confirm-pending': {
          if (ui.pendingMove) {
            executePlayerMove(ui.pendingMove.row, ui.pendingMove.col);
          }
          break;
        }
        case 'cancel-pending': {
          ui.pendingMove = null;
          playSound('click');
          render();
          break;
        }
        case 'undo': {
          clearAiTimer();
          const res = dispatchGomokuCommand(state, { type: 'undo' });
          if (!res.ok) return;
          state = res.state;
          ui.pendingMove = null;
          ui.resultOpen = false;
          disarmAll();
          persist();
          playSound('click');
          render();
          scheduleAiIfNeeded();
          break;
        }
        case 'resign': {
          if (state.status !== 'playing') return;
          if (!ui.resignArmed) {
            ui.resignArmed = true;
            ui.restartArmed = false;
            armResetTimer();
            playSound('click');
            render();
            return;
          }
          clearAiTimer();
          disarmAll();
          const res = dispatchGomokuCommand(state, { type: 'resign' });
          if (res.ok) {
            state = res.state;
            ui.pendingMove = null;
            persist(true);
            reportRecord('loss');
            playSound('lose');
            render();
          }
          break;
        }
        case 'restart': {
          if (state.status === 'playing' && state.moves.length > 0 && !ui.restartArmed) {
            ui.restartArmed = true;
            ui.resignArmed = false;
            armResetTimer();
            playSound('click');
            render();
            return;
          }
          clearAiTimer();
          disarmAll();
          const res = dispatchGomokuCommand(state, { type: 'new_game' });
          state = res.state;
          ui.pendingMove = null;
          ui.resultOpen = false;
          persist(true);
          playSound('click');
          render();
          scheduleAiIfNeeded();
          break;
        }
        case 'new-game-now': {
          clearAiTimer();
          disarmAll();
          const res = dispatchGomokuCommand(state, { type: 'new_game' });
          state = res.state;
          ui.pendingMove = null;
          ui.resultOpen = false;
          persist(true);
          playSound('click');
          render();
          scheduleAiIfNeeded();
          break;
        }
        case 'open-mode': {
          disarmAll();
          ui.draftConfig = {
            rule: state.rule,
            difficulty: state.difficulty,
            playerColor: state.playerColor,
          };
          ui.modeModalOpen = true;
          playSound('click');
          render();
          break;
        }
        case 'close-mode':
        case 'close-mode-backdrop': {
          ui.modeModalOpen = false;
          ui.modeArmed = false;
          render();
          break;
        }
        case 'draft-rule': {
          if (!ui.draftConfig) ui.draftConfig = { rule: state.rule, difficulty: state.difficulty, playerColor: state.playerColor };
          ui.draftConfig.rule = btn.dataset.val;
          ui.modeArmed = false;
          playSound('click');
          render();
          break;
        }
        case 'draft-diff': {
          if (!ui.draftConfig) ui.draftConfig = { rule: state.rule, difficulty: state.difficulty, playerColor: state.playerColor };
          ui.draftConfig.difficulty = btn.dataset.val;
          ui.modeArmed = false;
          playSound('click');
          render();
          break;
        }
        case 'draft-side': {
          if (!ui.draftConfig) ui.draftConfig = { rule: state.rule, difficulty: state.difficulty, playerColor: state.playerColor };
          ui.draftConfig.playerColor = Number(btn.dataset.val) === WHITE ? WHITE : BLACK;
          ui.modeArmed = false;
          playSound('click');
          render();
          break;
        }
        case 'apply-mode': {
          const draft = ui.draftConfig || { rule: state.rule, difficulty: state.difficulty, playerColor: state.playerColor };
          const changed =
            draft.rule !== state.rule ||
            draft.difficulty !== state.difficulty ||
            draft.playerColor !== state.playerColor;
          if (!changed) {
            ui.modeModalOpen = false;
            ui.modeArmed = false;
            playSound('click');
            render();
            break;
          }
          const inProgress = state.status === 'playing' && state.moves.length > 0;
          if (inProgress && !ui.modeArmed) {
            ui.modeArmed = true;
            armResetTimer();
            playSound('click');
            render();
            return;
          }
          clearAiTimer();
          disarmAll();
          const res = dispatchGomokuCommand(state, {
            type: 'set_config',
            rule: draft.rule,
            difficulty: draft.difficulty,
            playerColor: draft.playerColor,
          });
          state = res.state;
          ui.modeModalOpen = false;
          ui.pendingMove = null;
          ui.resultOpen = false;
          persist(true);
          playSound('click');
          render();
          scheduleAiIfNeeded();
          break;
        }
        case 'open-result': {
          ui.resultOpen = true;
          playSound('click');
          render();
          break;
        }
        case 'close-result':
        case 'close-result-backdrop': {
          ui.resultOpen = false;
          render();
          break;
        }
        default:
          break;
      }
    }

    root.addEventListener('click', handleClick);
    render();
    scheduleAiIfNeeded();

    function unmount({ skipPersist = false } = {}) {
      if (disposed) return;
      disposed = true;
      clearAiTimer();
      clearArmTimer();
      root.removeEventListener('click', handleClick);
      const shell = ctx.container?.closest?.('.spa-shell');
      shell?.classList?.remove?.('spa-shell-modal-open');
      root.remove();
      if (!skipPersist) persist(true);
    }

    return {
      pause() {
        paused = true;
        clearAiTimer();
      },
      resume() {
        paused = false;
        scheduleAiIfNeeded();
      },
      unmount,
      destroy: unmount,
    };
  },
};
