/**
 * Go (Weiqi) cartridge controller:
 * - Lazy-warms KataGo Web Worker on mount (zero overhead for other games)
 * - Real-time master advisor powered by KataGo neural-net + MCTS
 * - Interactive zero-base 4-lesson tutorial
 * - Persistence, crash backup, sound cues, and clean teardown
 *
 * Hot-reload: import.meta.url query string is propagated to all submodules.
 */

const query = new URL(import.meta.url).search;
const {
  EMPTY,
  BLACK,
  WHITE,
  createInitialGoState,
  dispatchGoCommand,
  isValidGoState,
  serializeBoard,
  analyzeGoSituation,
  canScoreGoNow,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const {
  isGnugoWorkerAvailable,
  warmupGnugoWorker,
  releaseGnugoWorker,
  chooseGoMoveAsync,
  getQuickGoAdvice,
  getThinkingGoAdvice,
  getDeepGoAdviceAsync,
} = await import(new URL(`./ai.js${query}`, import.meta.url).href);
const { GO_TUTORIAL_LESSONS, clientPointToTutCell } = await import(
  new URL(`./tutorial.js${query}`, import.meta.url).href
);
const { renderGoMarkup, clientPointToGoCell } = await import(
  new URL(`./ui.js${query}`, import.meta.url).href
);

const SAVE_KEY = 'go';
const ARM_TIMEOUT_MS = 3000;
const AI_THINK_DELAY_MS = 220;

export const goGame = {
  id: 'go',
  name: '围棋',
  icon: '⚪',
  subtitle: '9/13/19路 · KataGo 三档AI · 零基础教程与参谋',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidGoState,

  mount(ctx) {
    let saved = null;
    try {
      saved = ctx.storage?.getGameData?.(SAVE_KEY);
    } catch (_) {
      saved = null;
    }

    let state;
    if (saved !== null && saved !== undefined) {
      if (isValidGoState(saved)) {
        state = saved;
      } else {
        let backedUp = false;
        try {
          backedUp = Boolean(ctx.storage?.backupCrashSnapshot?.('go:invalid_save'));
        } catch (_) {}
        ctx.toast?.(
          backedUp
            ? '检测到损坏的围棋存档，已自动备份并开启新局'
            : '检测到损坏的围棋存档，已开启新局',
          'warning',
        );
        state = createInitialGoState();
        try {
          ctx.storage?.setGameData?.(SAVE_KEY, state, { immediate: true });
        } catch (_) {}
      }
    } else {
      state = createInitialGoState();
    }

    const prefs = ctx.getPrefs?.() || {};
    const tutorialDismissed = Boolean(prefs.goTutorialDismissed);
    const ui = {
      advisorOn: prefs.goAdvisor !== undefined ? Boolean(prefs.goAdvisor) : true,
      showTerritory: prefs.goShowTerritory !== undefined ? Boolean(prefs.goShowTerritory) : false,
      showAtari: prefs.goShowAtari !== undefined ? Boolean(prefs.goShowAtari) : true,
      confirmTap: typeof prefs.goConfirmTap === 'boolean' ? prefs.goConfirmTap : state.size >= 13,
      pendingMove: null,
      tutorialOpen: !tutorialDismissed,
      tutorialIndex: 0,
      tutorialSolved: {},
      tutorialWrongMsg: '',
      modeModalOpen: false,
      draftConfig: null,
      modeArmed: false,
      restartArmed: false,
      scoreArmed: false,
      resultOpen: false,
    };

    let disposed = false;
    let paused = false;
    let aiTimer = null;
    let armTimer = null;
    let aiRequestToken = 0;
    let adviceToken = 0;
    let cachedAdviceKey = '';
    let currentAdvice = null;
    let cachedOwnershipKey = '';
    let cachedOwnership = null;
    const resolvedAdviceCache = new Map();

    const root = document.createElement('div');
    root.className = 'spa-go-host';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('围棋');
    } catch (_) {}

    // Lazy warmup KataGo worker in background so AI & Advisor feel snappy
    warmupGnugoWorker().catch(() => {});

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

    // 首次进入围棋展示新手教程即记为已看过，防止关闭/直接返回后再次自动弹出
    if (!tutorialDismissed) {
      updatePref({ goTutorialDismissed: true });
      try { ctx.storage?.flush?.(); } catch (_) {}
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
      aiRequestToken += 1;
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
      ui.scoreArmed = false;
      ui.modeArmed = false;
    }

    function armResetTimer() {
      clearArmTimer();
      armTimer = scheduleTask(() => {
        armTimer = null;
        if (disposed) return;
        ui.restartArmed = false;
        ui.scoreArmed = false;
        ui.modeArmed = false;
        render();
      }, ARM_TIMEOUT_MS, 'go:arm');
    }

    function syncShellModalClass() {
      const shell = ctx.container?.closest?.('.spa-shell');
      if (!shell) return;
      const open = ui.modeModalOpen || ui.tutorialOpen || ui.resultOpen;
      shell.classList.toggle('spa-shell-modal-open', open);
    }

    function reportRecord(win) {
      try {
        const won = Boolean(win);
        const subId = `${state.size}x${state.size}_${state.difficulty}`;
        const subStats = state.stats?.bySub?.[subId];
        const streak = subStats?.bestStreak ?? (won ? 1 : 0);
        const sum = state.scoreResult?.summary || '中盘胜';
        ctx.onGameEvent?.({
          type: 'game_result',
          gameId: 'go',
          subId,
          won,
          ...(won ? { moves: state.moves.length, streak, bestLabel: sum } : {}),
        });
      } catch (_) {}
    }

    function refreshAdvice(situation) {
      if (!ui.advisorOn || state.status !== 'playing') {
        cachedAdviceKey = '';
        currentAdvice = null;
        return null;
      }
      const key = `${state.size}:${state.moves.length}:${state.turn}:${state.playerColor}:${state.consecutivePasses}:${serializeBoard(state.board)}:${state.prevBoardKey}`;
      if (key === cachedAdviceKey) return currentAdvice;
      cachedAdviceKey = key;

      if (resolvedAdviceCache.has(key)) {
        currentAdvice = resolvedAdviceCache.get(key);
        return currentAdvice;
      }

      if (state.turn !== state.playerColor) {
        currentAdvice = getQuickGoAdvice(state, situation);
        return currentAdvice;
      }

      // When KataGo is available, wait for the single authoritative
      // recommendation instead of flashing a temporary heuristic gold ring first.
      if (isGnugoWorkerAvailable()) {
        currentAdvice = getThinkingGoAdvice(state, situation);
        const myToken = ++adviceToken;
        const snapState = state;
        getDeepGoAdviceAsync(snapState, situation)
          .then((deep) => {
            if (disposed || myToken !== adviceToken) return;
            const finalAdvice = deep || getQuickGoAdvice(snapState, situation);
            if (finalAdvice) {
              if (resolvedAdviceCache.size > 24) {
                const firstKey = resolvedAdviceCache.keys().next().value;
                resolvedAdviceCache.delete(firstKey);
              }
              resolvedAdviceCache.set(key, finalAdvice);
            }
            if (finalAdvice?.ownership && finalAdvice.ownership.length === snapState.size * snapState.size) {
              cachedOwnershipKey = `${snapState.size}:${serializeBoard(snapState.board)}`;
              cachedOwnership = finalAdvice.ownership;
            }
            if (key !== cachedAdviceKey || !ui.advisorOn || state.status !== 'playing') return;
            if (finalAdvice) {
              currentAdvice = finalAdvice;
              render({ skipAdviceRefresh: true });
            }
          })
          .catch(() => {
            if (disposed || myToken !== adviceToken) return;
            if (key !== cachedAdviceKey || !ui.advisorOn || state.status !== 'playing') return;
            currentAdvice = getQuickGoAdvice(snapState, situation);
            render({ skipAdviceRefresh: true });
          });
        return currentAdvice;
      }

      currentAdvice = getQuickGoAdvice(state, situation);
      return currentAdvice;
    }

    function applyKataOwnership(situation) {
      if (state.status === 'ended') return situation;
      const boardKey = `${state.size}:${serializeBoard(state.board)}`;
      const own = (currentAdvice?.ownership && currentAdvice.ownership.length === state.size * state.size)
        ? currentAdvice.ownership
        : (cachedOwnershipKey === boardKey ? cachedOwnership : null);
      const next = { ...situation };
      if (own) {
        const size = state.size;
        next.territoryMap = Array.from({ length: size }, (_, r) =>
          Array.from({ length: size }, (_, c) => {
            if (state.board[r][c] !== 0) return state.board[r][c];
            const v = own[r * size + c] || 0;
            return v > 0.35 ? 1 : (v < -0.35 ? -1 : 0);
          }),
        );
      }
      if (Number.isFinite(currentAdvice?.blackWinPct)) {
        next.blackWinPct = currentAdvice.blackWinPct;
      }
      if (Number.isFinite(currentAdvice?.blackLead)) {
        const abs = Math.abs(currentAdvice.blackLead);
        if (abs < 0.8) {
          next.leadLabel = '局面细微';
        } else {
          const rounded = Math.round(abs * 2) / 2;
          const ptsText = Number.isInteger(rounded) ? `${rounded} 目` : `${Math.floor(rounded)} 目半`;
          next.leadLabel = `${currentAdvice.blackLead >= 0 ? '黑' : '白'}领先 ${ptsText}`;
        }
        next.isOpening = false;
      }
      return next;
    }

    function render({ skipAdviceRefresh = false } = {}) {
      if (disposed) return;
      const baseSit = analyzeGoSituation(state);
      const advice = skipAdviceRefresh ? currentAdvice : refreshAdvice(baseSit);
      const situation = applyKataOwnership(baseSit);
      root.innerHTML = renderGoMarkup(state, ui, situation, advice);
      syncShellModalClass();
    }

    function scheduleAiIfNeeded() {
      clearAiTimer();
      if (disposed || paused || state.status !== 'playing') return;
      if (state.turn === state.playerColor) return;
      const reqId = ++aiRequestToken;
      aiTimer = scheduleTask(async () => {
        aiTimer = null;
        if (disposed || paused || reqId !== aiRequestToken || state.status !== 'playing') return;
        if (state.turn === state.playerColor) return;

        const move = await chooseGoMoveAsync(state, {
          difficulty: state.difficulty,
          color: state.turn,
        });
        if (disposed || paused || reqId !== aiRequestToken || state.status !== 'playing') return;
        if (!move) return;

        const res = move.pass
          ? dispatchGoCommand(state, { type: 'pass', color: state.turn })
          : dispatchGoCommand(state, { type: 'place', row: move.row, col: move.col, color: state.turn });
        if (!res.ok) return;

        state = res.state;
        persist(state.status !== 'playing');

        if (res.event === 'score_end') {
          const won = state.winner === state.playerColor;
          playSound(won ? 'win' : 'lose');
          reportRecord(won);
          ui.showTerritory = true;
          ui.resultOpen = true;
          ctx.toast?.(`双方停一手，终局点目：${state.scoreResult?.summary || ''}`, 'info');
        } else if (res.event === 'pass') {
          playSound('click');
          ctx.toast?.('AI 选择「停一手」，若你认为收官完毕也可点「停一手」或「点目」', 'info');
        } else if (res.event === 'capture') {
          playSound('tile');
          ctx.toast?.(`AI 提走了你 ${res.capturedCount} 颗棋子`, 'warning');
        } else {
          playSound('tile');
        }
        render();
      }, AI_THINK_DELAY_MS, 'go:ai');
    }

    function executePlayerMove(row, col) {
      if (state.status !== 'playing' || state.turn !== state.playerColor) return;
      const res = dispatchGoCommand(state, {
        type: 'place',
        row,
        col,
        color: state.playerColor,
      });
      if (!res.ok) {
        if (res.error === 'suicide') {
          playSound('error');
          ctx.toast?.('此处没有气且无法提子，不能「自杀」落子', 'warning');
        } else if (res.error === 'ko') {
          playSound('error');
          ctx.toast?.('打劫规则：不能立刻提回刚才被吃的那颗子，请先走别处一招', 'warning');
        }
        return;
      }
      ui.pendingMove = null;
      disarmAll();
      state = res.state;
      persist();
      if (res.event === 'capture') {
        playSound('win');
        ctx.toast?.(`漂亮！提吃了对方 ${res.capturedCount} 颗棋子`, 'success');
      } else {
        playSound('tile');
      }
      render();
      scheduleAiIfNeeded();
    }

    function handleBoardClick(e) {
      if (state.status !== 'playing' || state.turn !== state.playerColor) return;
      const svg = root.querySelector('[data-role="go-board-svg"]');
      const cell = clientPointToGoCell(svg, state.size, e.clientX, e.clientY);
      if (!cell) return;
      if (state.board[cell.row][cell.col] !== EMPTY) return;

      if (ui.confirmTap) {
        if (ui.pendingMove && ui.pendingMove.row === cell.row && ui.pendingMove.col === cell.col) {
          executePlayerMove(cell.row, cell.col);
        } else {
          ui.pendingMove = cell;
          playSound('click');
          render({ skipAdviceRefresh: true });
        }
      } else {
        executePlayerMove(cell.row, cell.col);
      }
    }

    function handleTutorialBoardClick(e) {
      const lesson = GO_TUTORIAL_LESSONS[ui.tutorialIndex];
      if (!lesson || !lesson.interactive || ui.tutorialSolved[lesson.id]) return;
      const svg = root.querySelector('[data-role="go-tut-svg"]');
      const cell = clientPointToTutCell(svg, e.clientX, e.clientY);
      if (!cell) return;
      if (cell.row === lesson.target.row && cell.col === lesson.target.col) {
        ui.tutorialSolved[lesson.id] = true;
        ui.tutorialWrongMsg = '';
        playSound('win');
      } else {
        ui.tutorialWrongMsg = lesson.wrongText;
        playSound('error');
      }
      render({ skipAdviceRefresh: true });
    }

    function closeTutorial() {
      ui.tutorialOpen = false;
      ui.tutorialWrongMsg = '';
      updatePref({ goTutorialDismissed: true });
      render();
    }

    function handleClick(e) {
      if (disposed) return;
      const target = e.target;

      if (target?.closest?.('[data-role="go-tut-wrap"]')) {
        handleTutorialBoardClick(e);
        return;
      }
      if (target?.closest?.('[data-role="go-board-wrap"]')) {
        handleBoardClick(e);
        return;
      }

      const btn = target?.closest?.('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;

      if (act === 'close-mode-backdrop' && target !== btn) return;
      if (act === 'close-tut-backdrop' && target !== btn) return;
      if (act === 'close-result-backdrop' && target !== btn) return;

      switch (act) {
        case 'toggle-advisor': {
          ui.advisorOn = !ui.advisorOn;
          updatePref({ goAdvisor: ui.advisorOn });
          cachedAdviceKey = '';
          playSound('click');
          render();
          break;
        }
        case 'toggle-territory': {
          ui.showTerritory = !ui.showTerritory;
          updatePref({ goShowTerritory: ui.showTerritory });
          playSound('click');
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'toggle-confirm': {
          ui.confirmTap = !ui.confirmTap;
          ui.pendingMove = null;
          updatePref({ goConfirmTap: ui.confirmTap });
          playSound('click');
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'toggle-atari': {
          ui.showAtari = !ui.showAtari;
          updatePref({ goShowAtari: ui.showAtari });
          playSound('click');
          render({ skipAdviceRefresh: true });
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
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'pass': {
          if (state.status !== 'playing' || state.turn !== state.playerColor) return;
          disarmAll();
          ui.pendingMove = null;
          const res = dispatchGoCommand(state, { type: 'pass', color: state.playerColor });
          if (!res.ok) return;
          state = res.state;
          persist(state.status !== 'playing');
          if (res.event === 'score_end') {
            const won = state.winner === state.playerColor;
            playSound(won ? 'win' : 'lose');
            reportRecord(won);
            ui.showTerritory = true;
            ui.resultOpen = true;
          } else {
            playSound('click');
            ctx.toast?.('你选择了「停一手」，轮到 AI 应手', 'info');
          }
          render();
          scheduleAiIfNeeded();
          break;
        }
        case 'score-now': {
          if (state.status !== 'playing') return;
          if (!canScoreGoNow(state)) {
            ui.showTerritory = true;
            playSound('click');
            ctx.toast?.(
              state.turn !== state.playerColor
                ? '等待电脑落子完成后再点目，当前已开启形势预估'
                : '棋局尚早，已开启「形势」预估；收官或双方停一手后即可正式点目',
              'info',
            );
            render({ skipAdviceRefresh: true });
            return;
          }
          if (!ui.scoreArmed) {
            ui.scoreArmed = true;
            ui.restartArmed = false;
            armResetTimer();
            playSound('click');
            render({ skipAdviceRefresh: true });
            return;
          }
          clearAiTimer();
          disarmAll();
          const res = dispatchGoCommand(state, { type: 'score_now' });
          if (!res.ok) return;
          state = res.state;
          ui.pendingMove = null;
          ui.showTerritory = true;
          ui.resultOpen = true;
          persist(true);
          const won = state.winner === state.playerColor;
          playSound(won ? 'win' : 'lose');
          reportRecord(won);
          render();
          break;
        }
        case 'undo': {
          clearAiTimer();
          disarmAll();
          const res = dispatchGoCommand(state, { type: 'undo' });
          if (!res.ok) return;
          state = res.state;
          ui.pendingMove = null;
          ui.resultOpen = false;
          persist();
          playSound('click');
          render();
          scheduleAiIfNeeded();
          break;
        }
        case 'restart': {
          if (state.status === 'playing' && state.moves.length > 0 && !ui.restartArmed) {
            ui.restartArmed = true;
            ui.scoreArmed = false;
            armResetTimer();
            playSound('click');
            render({ skipAdviceRefresh: true });
            return;
          }
          clearAiTimer();
          disarmAll();
          const res = dispatchGoCommand(state, { type: 'new_game' });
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
          const res = dispatchGoCommand(state, { type: 'new_game' });
          state = res.state;
          ui.pendingMove = null;
          ui.resultOpen = false;
          persist(true);
          playSound('click');
          render();
          scheduleAiIfNeeded();
          break;
        }
        case 'open-tut': {
          disarmAll();
          ui.tutorialOpen = true;
          ui.tutorialWrongMsg = '';
          playSound('click');
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'close-tut':
        case 'close-tut-backdrop': {
          playSound('click');
          closeTutorial();
          break;
        }
        case 'tut-tab': {
          ui.tutorialIndex = Number(btn.dataset.idx) || 0;
          ui.tutorialWrongMsg = '';
          playSound('click');
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'tut-prev': {
          ui.tutorialIndex = Math.max(0, ui.tutorialIndex - 1);
          ui.tutorialWrongMsg = '';
          playSound('click');
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'tut-next': {
          ui.tutorialIndex = Math.min(GO_TUTORIAL_LESSONS.length - 1, ui.tutorialIndex + 1);
          ui.tutorialWrongMsg = '';
          playSound('click');
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'tut-reset': {
          const lesson = GO_TUTORIAL_LESSONS[ui.tutorialIndex];
          if (lesson) delete ui.tutorialSolved[lesson.id];
          ui.tutorialWrongMsg = '';
          playSound('click');
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'open-mode': {
          disarmAll();
          ui.draftConfig = {
            size: state.size,
            difficulty: state.difficulty,
            playerColor: state.playerColor,
          };
          ui.modeModalOpen = true;
          playSound('click');
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'close-mode':
        case 'close-mode-backdrop': {
          ui.modeModalOpen = false;
          ui.modeArmed = false;
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'draft-size': {
          if (!ui.draftConfig) ui.draftConfig = { size: state.size, difficulty: state.difficulty, playerColor: state.playerColor };
          ui.draftConfig.size = Number(btn.dataset.val) || 9;
          ui.modeArmed = false;
          playSound('click');
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'draft-diff': {
          if (!ui.draftConfig) ui.draftConfig = { size: state.size, difficulty: state.difficulty, playerColor: state.playerColor };
          ui.draftConfig.difficulty = btn.dataset.val;
          ui.modeArmed = false;
          playSound('click');
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'draft-side': {
          if (!ui.draftConfig) ui.draftConfig = { size: state.size, difficulty: state.difficulty, playerColor: state.playerColor };
          ui.draftConfig.playerColor = Number(btn.dataset.val) === WHITE ? WHITE : BLACK;
          ui.modeArmed = false;
          playSound('click');
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'apply-mode': {
          const draft = ui.draftConfig || { size: state.size, difficulty: state.difficulty, playerColor: state.playerColor };
          const changed =
            draft.size !== state.size ||
            draft.difficulty !== state.difficulty ||
            draft.playerColor !== state.playerColor;
          if (!changed) {
            ui.modeModalOpen = false;
            ui.modeArmed = false;
            playSound('click');
            render({ skipAdviceRefresh: true });
            break;
          }
          const inProgress = state.status === 'playing' && state.moves.length > 0;
          if (inProgress && !ui.modeArmed) {
            ui.modeArmed = true;
            armResetTimer();
            playSound('click');
            render({ skipAdviceRefresh: true });
            return;
          }
          clearAiTimer();
          disarmAll();
          const res = dispatchGoCommand(state, {
            type: 'set_config',
            size: draft.size,
            difficulty: draft.difficulty,
            playerColor: draft.playerColor,
          });
          state = res.state;
          // Auto-enable confirm-tap on 13/19 boards if user hasn't explicitly forced off
          if (typeof prefs.goConfirmTap !== 'boolean') {
            ui.confirmTap = state.size >= 13;
          }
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
          render({ skipAdviceRefresh: true });
          break;
        }
        case 'close-result':
        case 'close-result-backdrop': {
          ui.resultOpen = false;
          render({ skipAdviceRefresh: true });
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
      releaseGnugoWorker();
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
