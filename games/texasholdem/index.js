/**
 * Texas Hold'em controller: save persistence, crash backup, sound mapping,
 * AI turn scheduling, modal/guide management, and lifecycle cleanup.
 *
 * Hot-reload: import.meta.url query string is propagated to all submodules.
 */

const query = new URL(import.meta.url).search;
const {
  createInitialTexasholdemState,
  dispatchTexasholdemCommand,
  isValidTexasholdemState,
  createRedactedView,
  nextSeedFrom,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const { chooseAiAction } = await import(new URL(`./ai.js${query}`, import.meta.url).href);
const uiMod = await import(new URL(`./ui.js${query}`, import.meta.url).href);

export const AI_SPEED_MS = Object.freeze({
  fast: 200,
  normal: 460,
  slow: 850,
});

export const ARM_TIMEOUT_MS = 3000;
const SAVE_KEY = 'texasholdem';

function pickActionEl(target) {
  if (!target) return null;
  if (typeof target.closest === 'function') {
    const found = target.closest('[data-act]');
    if (found) return found;
  }
  return target.dataset?.act ? target : null;
}

export const texasholdemGame = {
  id: 'texasholdem',
  name: '德州扑克',
  icon: '♠️',
  subtitle: '4人无限注牌桌 · 边池结算 · 实时胜率参谋',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidTexasholdemState,

  mount(ctx) {
    let saved = null;
    try {
      saved = ctx.storage?.getGameData?.(SAVE_KEY);
    } catch (_) {
      saved = null;
    }

    let state;
    if (saved !== null && saved !== undefined) {
      if (isValidTexasholdemState(saved)) {
        state = saved;
      } else {
        let backedUp = false;
        try {
          backedUp = Boolean(ctx.storage?.backupCrashSnapshot?.('texasholdem:invalid_save'));
        } catch (_) {
          backedUp = false;
        }
        ctx.toast?.(
          backedUp
            ? '检测到损坏的德州扑克存档，已自动备份并开启新局'
            : '检测到损坏的德州扑克存档，已开启新局（备份失败）',
          'warning',
        );
        state = createInitialTexasholdemState();
        try {
          ctx.storage?.setGameData?.(SAVE_KEY, state, { immediate: true });
        } catch (_) {}
      }
    } else {
      state = createInitialTexasholdemState();
      try {
        ctx.storage?.setGameData?.(SAVE_KEY, state);
      } catch (_) {}
    }

    let disposed = false;
    let paused = false;
    let aiTimer = null;
    let armTimer = null;
    let localGuideDismissed = Boolean(ctx.getPrefs?.()?.texasholdemGuideDismissed);

    const ui = {
      raisePreset: 'min',
      resultOpen: false,
      resultHidden: false,
      restartArmed: false,
      modeArmed: null,
      guideOpen: !localGuideDismissed,
      guideTab: 'tutorial',
      modeModalOpen: false,
    };

    const root = document.createElement('div');
    root.className = 'spa-th-host';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('德州扑克');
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

    function markGuideDismissed() {
      localGuideDismissed = true;
      try {
        ctx.storage?.updatePrefs?.({ texasholdemGuideDismissed: true });
      } catch (_) {}
    }

    function scheduleTask(fn, delay, tag) {
      if (ctx.scheduler && typeof ctx.scheduler.schedule === 'function') {
        const id = ctx.scheduler.schedule(fn, delay, tag);
        return { kind: 'scheduler', id };
      }
      const id = setTimeout(fn, delay);
      return { kind: 'timeout', id };
    }

    function cancelTask(handle) {
      if (!handle) return;
      if (handle.kind === 'scheduler') {
        try {
          ctx.scheduler?.cancel?.(handle.id);
        } catch (_) {}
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

    function armConfirmTimeout() {
      clearArmTimer();
      armTimer = scheduleTask(() => {
        armTimer = null;
        if (disposed) return;
        ui.modeArmed = null;
        ui.restartArmed = false;
        render();
      }, ARM_TIMEOUT_MS, 'th-restart-arm');
    }

    function emitSounds(events) {
      let playedHandEnd = false;
      for (const ev of events) {
        if (ev.type === 'HAND_DEALT' || ev.type === 'TABLE_RESET' || ev.type === 'MODE_SET') {
          playSound('th_deal');
        } else if (ev.type === 'STREET_CHANGED') {
          if (ev.to !== 'showdown') playSound('th_deal');
        } else if (ev.type === 'PLAYER_ACTED') {
          if (ev.action === 'fold') playSound('th_fold');
          else if (ev.action === 'check') playSound('th_check');
          else if (ev.action === 'call' || ev.action === 'raise' || ev.action === 'allin') {
            playSound('th_chip');
          }
        } else if (ev.type === 'PLAYER_REBOUGHT') {
          playSound('th_chip');
        } else if (ev.type === 'HAND_OVER' && !playedHandEnd) {
          playedHandEnd = true;
          const playerDelta = Number(state.showdown?.deltas?.[0] ?? 0);
          const playerWon = playerDelta > 0;
          const playerTied = playerDelta === 0 && Array.isArray(ev.winners) && ev.winners.includes(0);
          playSound(playerWon ? 'th_win' : (playerTied ? 'th_check' : 'th_lose'));
          const meChips = Number(state.players?.[0]?.chips) || 0;
          const myHandName = state.showdown?.evaluations?.[0]?.name || '';
          ctx.onGameEvent?.({
            type: 'game_result',
            gameId: 'texasholdem',
            subId: state.mode === 'headsup' ? 'headsup' : 'standard',
            won: playerWon,
            tied: playerTied,
            championship: Boolean(state.tableChampion),
            score: meChips,
            bestHand: playerWon && myHandName ? myHandName : '',
            bestLabel: playerWon && myHandName ? `成牌：${myHandName}` : '',
          });
        }
      }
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
      syncShellModalClass(!disposed && (ui.guideOpen || ui.modeModalOpen));
      const scroll = ui.guideOpen ? '.spa-th-guide-body' : ui.modeModalOpen ? '.spa-th-mode-list' : null;
      const top = scroll && root.querySelector?.(scroll)?.scrollTop;
      root.innerHTML = uiMod.renderMarkup(state, ui);
      const next = top && root.querySelector?.(scroll);
      if (next) next.scrollTop = top;
    }

    function scheduleAiTurn() {
      clearAiTimer();
      if (disposed || paused) return;
      if (ui.guideOpen || ui.modeModalOpen) return;
      if (state.phase === 'hand_over' || state.phase === 'showdown') return;
      if (state.currentTurn <= 0) return;

      const seat = state.currentTurn;
      const delay = AI_SPEED_MS[state.settings.aiSpeed] ?? AI_SPEED_MS.normal;
      aiTimer = scheduleTask(() => {
        aiTimer = null;
        if (disposed || paused || ui.guideOpen || ui.modeModalOpen) return;
        if (state.phase === 'hand_over' || state.currentTurn !== seat) return;
        const view = createRedactedView(state, seat);
        const cmd = chooseAiAction(view);
        runCommand(cmd);
      }, delay, `th-ai-${seat}`);
    }

    const RESULT_TAP_GUARD_MS = 350;
    let resultGuardUntil = 0;

    function runCommand(command) {
      if (disposed) return null;
      const result = dispatchTexasholdemCommand(state, command);
      state = result.state;
      if (result.events.some((event) => event.type === 'HAND_OVER')) {
        resultGuardUntil = Date.now() + RESULT_TAP_GUARD_MS;
        // Routine hands stay on the table; only full-table outcomes (champion / busted) auto-open the modal
        ui.resultOpen = Boolean(state.tableChampion || state.playerBusted);
        ui.resultHidden = false;
      } else if (state.phase !== 'hand_over') {
        resultGuardUntil = 0;
        ui.resultOpen = false;
        ui.resultHidden = false;
      }
      if (command?.type === 'NEXT_HAND' || command?.type === 'REBUY' || command?.type === 'NEW_TABLE' || command?.type === 'RESTART' || command?.type === 'SET_MODE') {
        ui.raisePreset = 'min';
        ui.resultOpen = false;
        ui.resultHidden = false;
        ui.restartArmed = false;
        clearArmTimer();
      } else if (command?.type === 'ACTION' && command.seat === 0) {
        ui.raisePreset = 'min';
      }
      emitSounds(result.events);
      persist(false);
      render();
      scheduleAiTurn();
      return result;
    }

    function clearConfirmation() {
      clearArmTimer();
      ui.modeArmed = null;
      ui.restartArmed = false;
    }

    function confirmSwitch(mode) {
      if (state.phase === 'hand_over' || ui.modeArmed === mode) {
        clearConfirmation();
        return true;
      }
      ui.restartArmed = false;
      ui.modeArmed = mode;
      armConfirmTimeout();
      playSound('tap');
      render();
      return false;
    }

    function closeGuide() {
      clearConfirmation();
      ui.guideOpen = false;
      markGuideDismissed();
      playSound('tap');
      render();
      scheduleAiTurn();
    }

    function closeModeModal() {
      clearConfirmation();
      ui.modeModalOpen = false;
      playSound('tap');
      render();
      scheduleAiTurn();
    }

    function handleAction(act, el) {
      if (disposed || paused) return;

      if (act === 'close-guide') {
        closeGuide();
        return;
      }
      if (act === 'switch-guide-tab') {
        const tab = el?.dataset?.tab === 'hands' ? 'hands' : 'tutorial';
        if (ui.guideTab !== tab) {
          clearConfirmation();
          ui.guideTab = tab;
          playSound('tap');
          render();
        }
        return;
      }
      if (act === 'enter-tutorial') {
        if (!ui.guideOpen || !confirmSwitch('tutorial')) return;
        ui.guideOpen = false;
        markGuideDismissed();
        runCommand({ type: 'SET_MODE', mode: 'tutorial', seed: nextSeedFrom(state.seed) });
        return;
      }
      if (act === 'open-tutorial') {
        clearAiTimer();
        clearConfirmation();
        ui.modeModalOpen = false;
        ui.guideOpen = true;
        ui.guideTab = 'tutorial';
        playSound('tap');
        render();
        return;
      }
      if (act === 'open-hands') {
        clearAiTimer();
        clearConfirmation();
        ui.modeModalOpen = false;
        ui.guideOpen = true;
        ui.guideTab = 'hands';
        playSound('tap');
        render();
        return;
      }
      if (act === 'open-mode-modal') {
        clearAiTimer();
        clearConfirmation();
        ui.guideOpen = false;
        ui.modeModalOpen = true;
        playSound('tap');
        render();
        return;
      }
      if (act === 'close-mode-modal') {
        closeModeModal();
        return;
      }
      if (act === 'select-mode') {
        const mode = el?.dataset?.mode;
        if (!ui.modeModalOpen) return;
        if (mode && mode !== state.mode && !confirmSwitch(mode)) return;
        clearConfirmation();
        ui.modeModalOpen = false;
        if (mode && mode !== state.mode) {
          runCommand({ type: 'SET_MODE', mode, seed: nextSeedFrom(state.seed) });
        } else {
          playSound('tap');
          render();
          scheduleAiTurn();
        }
        return;
      }
      if (act === 'restart') {
        if (!ui.restartArmed && state.phase !== 'hand_over') {
          ui.restartArmed = true;
          playSound('tap');
          armConfirmTimeout();
          render();
          return;
        }
        clearArmTimer();
        ui.restartArmed = false;
        runCommand({ type: 'RESTART', seed: nextSeedFrom(state.seed) });
        return;
      }
      if (act === 'cycle-speed') {
        playSound('tap');
        runCommand({ type: 'SET_AI_SPEED' });
        return;
      }
      if (act === 'toggle-advice') {
        if (state.mode === 'tutorial') {
          ctx.toast?.('新手引导局默认开启实时参谋', 'info');
          return;
        }
        playSound('tap');
        runCommand({ type: 'SET_SHOW_ADVICE' });
        return;
      }

      if (ui.guideOpen || ui.modeModalOpen) return;

      if (act === 'view-board') {
        ui.resultOpen = false;
        ui.resultHidden = true;
        render();
        return;
      }
      if (act === 'show-result') {
        ui.resultOpen = true;
        ui.resultHidden = false;
        render();
        return;
      }
      if (act === 'preset-raise') {
        const preset = el?.dataset?.preset || 'min';
        ui.raisePreset = preset;
        playSound('tap');
        render();
        return;
      }

      if (act === 'action-fold') {
        runCommand({ type: 'ACTION', seat: 0, action: 'fold' });
        return;
      }
      if (act === 'action-check') {
        runCommand({ type: 'ACTION', seat: 0, action: 'check' });
        return;
      }
      if (act === 'action-call') {
        runCommand({ type: 'ACTION', seat: 0, action: 'call' });
        return;
      }
      if (act === 'action-allin') {
        runCommand({ type: 'ACTION', seat: 0, action: 'allin' });
        return;
      }
      if (act === 'action-raise') {
        const presets = uiMod.computeRaisePresets(state);
        if (!presets) return;
        const amount =
          ui.raisePreset === 'half'
            ? presets.half
            : ui.raisePreset === 'pot'
              ? presets.pot
              : ui.raisePreset === 'allin'
                ? presets.allin
                : presets.min;
        if (amount >= state.players[0].streetBet + state.players[0].chips) {
          runCommand({ type: 'ACTION', seat: 0, action: 'allin' });
        } else {
          runCommand({ type: 'ACTION', seat: 0, action: 'raise', amount });
        }
        return;
      }

      if (act === 'next-hand') {
        runCommand({ type: 'NEXT_HAND' });
        return;
      }
      if (act === 'rebuy') {
        runCommand({ type: 'REBUY' });
        return;
      }
      if (act === 'new-table') {
        runCommand({ type: 'NEW_TABLE' });
      }
    }

    function onClick(ev) {
      if (disposed || paused) return;
      const target = ev?.target;
      if (ui.guideOpen && target?.dataset?.role === 'guide-modal') {
        closeGuide();
        return;
      }
      if (ui.modeModalOpen && target?.dataset?.role === 'mode-modal') {
        closeModeModal();
        return;
      }
      const actionEl = pickActionEl(target);
      if (!actionEl || actionEl.disabled) return;
      const act = actionEl.dataset?.act;
      if (!act) return;
      if (!ev?.__isTest && (act === 'next-hand' || act === 'rebuy' || act === 'new-table') && Date.now() < resultGuardUntil) {
        return;
      }
      handleAction(act, actionEl);
    }

    function onKeyDown(ev) {
      if (!ev || disposed || paused) return;
      if (ev.key !== 'Escape') return;
      if (typeof document !== 'undefined' && document.querySelector?.('.spa-drawer:not([hidden])')) {
        return;
      }
      if (typeof root.closest === 'function') {
        const backdrop = root.closest('.spa-backdrop');
        if (backdrop && backdrop.hidden) return;
      }
      if (ui.guideOpen) {
        ev.preventDefault?.();
        ev.stopPropagation?.();
        ev.stopImmediatePropagation?.();
        closeGuide();
      } else if (ui.modeModalOpen) {
        ev.preventDefault?.();
        ev.stopPropagation?.();
        ev.stopImmediatePropagation?.();
        closeModeModal();
      } else if (state.phase === 'hand_over' && !ui.resultHidden && (ui.resultOpen || state.tableChampion || state.playerBusted)) {
        ev.preventDefault?.();
        ev.stopPropagation?.();
        handleAction('view-board');
      }
    }

    const bound = [];
    function bind(target, type, fn, opts) {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, fn, opts);
      bound.push([target, type, fn, opts]);
    }

    bind(root, 'click', onClick);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      bind(document, 'keydown', onKeyDown, true);
    }

    render();
    scheduleAiTurn();

    const instance = {
      flush() {
        persist(true);
      },
      pause() {
        paused = true;
        clearAiTimer();
        clearArmTimer();
        if (ui.restartArmed || ui.modeArmed) {
          clearConfirmation();
          render();
        }
        persist(true);
      },
      resume() {
        paused = false;
        scheduleAiTurn();
      },
      unmount(opts) {
        if (disposed) return;
        if (!opts?.skipPersist) persist(true);
        disposed = true;
        paused = true;
        clearAiTimer();
        clearArmTimer();
        ui.guideOpen = false;
        ui.modeModalOpen = false;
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
        getUi: () => ({ ...ui }),
        getHtml: () => root.innerHTML,
        hasAiTimer: () => aiTimer !== null,
        hasArmTimer: () => armTimer !== null,
        dispatch: (cmd) => {
          runCommand(cmd);
          return JSON.parse(JSON.stringify(state));
        },
        click: (act, extraData = {}) => {
          const target = {
            dataset: { act, ...extraData },
            disabled: false,
            closest(selector) {
              return selector === '[data-act]' ? target : null;
            },
          };
          onClick({ target, __isTest: true });
        },
        domClick: (act, extraData = {}) => {
          const target = {
            dataset: { act, ...extraData },
            disabled: false,
            closest(selector) {
              return selector === '[data-act]' ? target : null;
            },
          };
          onClick({ target });
        },
        listenerCount: () => (typeof root.listenerCount === 'function' ? root.listenerCount() : 0),
      },
    };
    instance.destroy = instance.unmount;
    return instance;
  },
};
