/**
 * Blackjack (21点) controller: persistence, command dispatch, event-to-sound
 * mapping, dealer step timer lifecycle, guide/mode modals, and event delegation.
 *
 * Propagates import.meta.url query string to engine/ui for hot-reload safety.
 */

const query = new URL(import.meta.url).search;
const {
  createInitialBlackjackState,
  dispatchBlackjackCommand,
  isValidBlackjackState,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const ui = await import(new URL(`./ui.js${query}`, import.meta.url).href);

export const DEALER_STEP_DELAY_MS = 420;
export const TWO_TAP_CONFIRM_MS = 3000;
export const NATURAL_REVEAL_DELAY_MS = 1400;
export const SETTLE_REVEAL_DELAY_MS = 900;

function isMidHandPhase(phase) {
  return phase === 'insurance' || phase === 'player_turn' || phase === 'dealer_turn';
}

function pickAction(target) {
  if (!target) return null;
  if (typeof target.closest === 'function') {
    const found = target.closest('[data-act]');
    if (found) return found;
  }
  return target.dataset?.act ? target : null;
}

export const blackjackGame = {
  id: 'blackjack',
  name: '21点',
  icon: '🂡',
  subtitle: '经典3:2赔付 · 分牌加倍投降 · 实时策略参谋',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidBlackjackState,

  mount(ctx) {
    let saved = null;
    try {
      saved = ctx.storage.getGameData('blackjack');
    } catch (_) {
      saved = null;
    }

    let state;
    if (saved !== null && saved !== undefined) {
      if (isValidBlackjackState(saved)) {
        state = saved;
      } else {
        let backedUp = false;
        try {
          backedUp = Boolean(ctx.storage.backupCrashSnapshot?.('blackjack:invalid_save'));
        } catch (_) {
          backedUp = false;
        }
        ctx.toast?.(
          backedUp
            ? '检测到损坏的21点存档，已自动备份并开启新桌'
            : '检测到损坏的21点存档，已开启新桌（备份失败）',
          'warning',
        );
        state = createInitialBlackjackState({ seed: Date.now() });
        try {
          ctx.storage.setGameData('blackjack', state, { immediate: true });
        } catch (_) {}
      }
    } else {
      state = createInitialBlackjackState();
      try {
        ctx.storage.setGameData('blackjack', state);
      } catch (_) {}
    }

    let disposed = false;
    let paused = false;
    let dealerTimerId = null;
    let resultTimerId = null;
    let resultRevealing = false;
    let resultRevealDelayMs = SETTLE_REVEAL_DELAY_MS;
    let armTimeout = null;
    let restartArmed = false;
    let modeArmed = null;
    let tutorialSwitchArmed = false;
    let guideOpen = !state.guideSeen;
    let guideTab = 'tutorial';
    let modeModalOpen = false;
    let resultHidden = false;

    const root = document.createElement('div');
    root.className = 'spa-bj-host';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    try {
      ctx.setHeaderTitle?.('21点');
    } catch (_) {
      /* optional shell capability */
    }

    function playSound(cue) {
      try {
        ctx.sound?.play?.(cue);
      } catch (_) {}
    }

    function persist(immediate = false) {
      try {
        ctx.storage.setGameData('blackjack', state, { immediate });
      } catch (_) {}
    }

    function clearDealerTimer() {
      if (dealerTimerId !== null) {
        try {
          ctx.scheduler.cancel(dealerTimerId);
        } catch (_) {}
        dealerTimerId = null;
      }
    }

    function clearResultTimer() {
      if (resultTimerId !== null) {
        try {
          ctx.scheduler.cancel(resultTimerId);
        } catch (_) {}
        resultTimerId = null;
      }
    }

    function clearArmTimer() {
      if (armTimeout !== null) {
        clearTimeout(armTimeout);
        armTimeout = null;
      }
    }

    function clearArms() {
      restartArmed = false;
      modeArmed = null;
      tutorialSwitchArmed = false;
      clearArmTimer();
    }

    function scheduleArmReset() {
      clearArmTimer();
      armTimeout = setTimeout(() => {
        armTimeout = null;
        if (disposed) return;
        restartArmed = false;
        modeArmed = null;
        tutorialSwitchArmed = false;
        render();
      }, TWO_TAP_CONFIRM_MS);
    }

    function armRestart() {
      modeArmed = null;
      tutorialSwitchArmed = false;
      restartArmed = true;
      scheduleArmReset();
    }

    function armModeSwitch(modeId) {
      restartArmed = false;
      tutorialSwitchArmed = false;
      modeArmed = modeId;
      scheduleArmReset();
    }

    function armTutorialSwitch() {
      restartArmed = false;
      modeArmed = null;
      tutorialSwitchArmed = true;
      scheduleArmReset();
    }

    function armResultRevealTimer(delayMs = resultRevealDelayMs) {
      if (disposed || paused || state.phase !== 'round_over' || !resultRevealing || resultHidden) {
        clearResultTimer();
        return;
      }
      if (resultTimerId !== null) return;
      const waitMs = Math.max(200, Number(delayMs) || SETTLE_REVEAL_DELAY_MS);
      resultTimerId = ctx.scheduler.schedule(
        () => {
          resultTimerId = null;
          if (disposed || paused || state.phase !== 'round_over') return;
          resultRevealing = false;
          resultGuardUntil = Date.now() + RESULT_TAP_GUARD_MS;
          render();
        },
        waitMs,
        'blackjack-result-reveal',
      );
    }

    function armDealerTimer() {
      if (disposed || paused || state.phase !== 'dealer_turn') {
        clearDealerTimer();
        return;
      }
      if (dealerTimerId !== null) return;
      dealerTimerId = ctx.scheduler.schedule(
        () => {
          dealerTimerId = null;
          if (disposed || paused || state.phase !== 'dealer_turn') return;
          runCommand({ type: 'dealer_step' }, { preserveArms: true });
        },
        DEALER_STEP_DELAY_MS,
        'blackjack-dealer-step',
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
      syncShellModalClass(!disposed && (guideOpen || modeModalOpen));
      root.innerHTML = ui.renderMarkup(state, {
        restartArmed,
        modeArmed,
        tutorialSwitchArmed,
        resultHidden,
        resultRevealing,
        guideOpen,
        guideTab,
        modeModalOpen,
      });
    }

    function handleEvent(ev) {
      switch (ev.type) {
        case 'CHIP_ADDED':
        case 'BET_CLEARED':
        case 'REBET_PLACED':
        case 'RELIEF_CLAIMED':
          playSound('bj_chip');
          break;
        case 'ROUND_DEALT':
          playSound('bj_deal');
          break;
        case 'INSURANCE_RESOLVED':
          if (ev.bought) playSound('bj_chip');
          break;
        case 'PLAYER_HIT':
          playSound(ev.isBust ? 'bj_bust' : 'bj_hit');
          break;
        case 'PLAYER_DOUBLED':
          playSound(ev.isBust ? 'bj_bust' : 'bj_hit');
          break;
        case 'PLAYER_SPLIT':
        case 'DEALER_DREW':
          playSound('bj_hit');
          break;
        case 'PLAYER_STOOD':
        case 'PLAYER_SURRENDERED':
        case 'MODE_CHANGED':
        case 'ADVISOR_TOGGLED':
        case 'GAME_RESTARTED':
          playSound('tap');
          break;
        case 'ADVISOR_LOCKED_ON':
          playSound('tap');
          ctx.toast?.('教学局中实时参谋始终保持开启', 'info');
          break;
        case 'SHOE_RESHUFFLED':
          ctx.toast?.('切牌线已过，已自动洗入新牌靴', 'info');
          break;
        case 'ROUND_SETTLED':
          if (ev.hasBlackjackWin) {
            playSound('bj_blackjack');
          } else if (ev.totalNet > 0) {
            playSound('bj_win');
          } else if (ev.totalNet < 0 || ev.allBust) {
            playSound('bj_bust');
          } else {
            playSound('tap');
          }
          ctx.onGameEvent?.({
            type: 'game_result',
            gameId: 'blackjack',
            won: ev.totalNet > 0,
            draw: ev.totalNet === 0 && !ev.allBust,
            blackjack: Boolean(ev.playerBlackjack || ev.hasBlackjackWin),
            score: Number(state.bankroll) || 0,
            streak: Number(state.stats?.bestStreak) || 0,
            bestLabel: `筹码 ${Number(state.bankroll) || 0}${Number(state.stats?.blackjacks) ? ` · ${state.stats.blackjacks}次黑杰克` : ''}`,
          });
          break;
        case 'INVALID_ACTION':
          if (ev.reason) ctx.toast?.(ev.reason, 'warning');
          break;
        default:
          break;
      }
    }

    const RESULT_TAP_GUARD_MS = 350;
    const INSURANCE_TAP_GUARD_MS = 300;
    let resultGuardUntil = 0;
    let insuranceGuardUntil = 0;

    function runCommand(command, options = {}) {
      if (disposed) return null;
      const prevPhase = state.phase;
      const result = dispatchBlackjackCommand(state, command);
      state = result.state;
      const settledEv = result.events.find((ev) => ev.type === 'ROUND_SETTLED');
      if (state.phase === 'round_over' && settledEv) {
        clearResultTimer();
        resultHidden = false;
        const isImmediateNatural =
          command.type === 'deal' ||
          command.type === 'next_round' ||
          command.type === 'rebet' ||
          command.type === 'insurance_buy' ||
          command.type === 'insurance_skip';
        resultRevealDelayMs = isImmediateNatural ? NATURAL_REVEAL_DELAY_MS : SETTLE_REVEAL_DELAY_MS;
        resultRevealing = true;
        resultGuardUntil = Date.now() + RESULT_TAP_GUARD_MS;
      } else if (state.phase !== 'round_over') {
        clearResultTimer();
        resultRevealing = false;
        resultHidden = false;
        resultGuardUntil = 0;
      }
      if (state.phase === 'insurance' && prevPhase !== 'insurance') {
        insuranceGuardUntil = Date.now() + INSURANCE_TAP_GUARD_MS;
      } else if (state.phase !== 'insurance') {
        insuranceGuardUntil = 0;
      }
      if (!options.preserveArms) clearArms();
      for (const ev of result.events) handleEvent(ev);
      persist(Boolean(options.immediate));
      render();
      armDealerTimer();
      armResultRevealTimer(resultRevealDelayMs);
      return result;
    }

    function closeGuide() {
      guideOpen = false;
      if (tutorialSwitchArmed) clearArms();
      if (!state.guideSeen) {
        runCommand({ type: 'dismiss_onboarding' }, { immediate: true, preserveArms: true });
      } else {
        render();
      }
    }

    function openGuide(tab = 'tutorial') {
      guideOpen = true;
      guideTab = tab === 'cheatsheet' ? 'cheatsheet' : 'tutorial';
      modeModalOpen = false;
      clearArms();
      playSound('tap');
      render();
    }

    function closeModeModal() {
      modeModalOpen = false;
      if (modeArmed !== null) clearArms();
      render();
    }

    function openModeModal() {
      modeModalOpen = true;
      guideOpen = false;
      clearArms();
      playSound('tap');
      render();
    }

    function handleRestart() {
      if (isMidHandPhase(state.phase) && !restartArmed) {
        armRestart();
        playSound('tap');
        render();
        return;
      }
      clearDealerTimer();
      clearResultTimer();
      clearArms();
      runCommand({ type: 'restart' }, { immediate: true });
    }

    function onClick(ev) {
      if (disposed || paused) return;
      const target = ev?.target;

      if (guideOpen) {
        if (target?.dataset?.role === 'guide-modal') {
          closeGuide();
          return;
        }
        const action = pickAction(target);
        if (!action || action.disabled) return;
        const act = action.dataset?.act;
        if (act === 'close-guide') {
          closeGuide();
        } else if (act === 'open-guide') {
          openGuide(action.dataset?.tab || 'tutorial');
        } else if (act === 'start-tutorial-mode') {
          if (isMidHandPhase(state.phase) && !tutorialSwitchArmed) {
            armTutorialSwitch();
            playSound('tap');
            render();
            return;
          }
          guideOpen = false;
          clearDealerTimer();
          clearResultTimer();
          clearArms();
          runCommand({ type: 'dismiss_onboarding' }, { preserveArms: true });
          runCommand({ type: 'set_mode', mode: 'tutorial', force: true }, { immediate: true });
        }
        return;
      }

      if (modeModalOpen) {
        if (target?.dataset?.role === 'mode-modal') {
          closeModeModal();
          return;
        }
        const action = pickAction(target);
        if (!action || action.disabled) return;
        const act = action.dataset?.act;
        if (act === 'close-mode-modal') {
          closeModeModal();
        } else if (act === 'select-mode') {
          const nextMode = action.dataset?.mode;
          if (!nextMode || nextMode === state.mode) {
            closeModeModal();
            playSound('tap');
            return;
          }
          if (isMidHandPhase(state.phase) && modeArmed !== nextMode) {
            armModeSwitch(nextMode);
            playSound('tap');
            render();
            return;
          }
          modeModalOpen = false;
          clearDealerTimer();
          clearResultTimer();
          clearArms();
          runCommand({ type: 'set_mode', mode: nextMode, force: true }, { immediate: true });
        }
        return;
      }

      const action = pickAction(target);
      if (!action || action.disabled) return;
      const act = action.dataset?.act;
      const isSyntheticTest = Boolean(ev?.__isTest);
      if (!isSyntheticTest) {
        const nowTs = Date.now();
        if (
          (act === 'next_round_rebet' || act === 'next_round_change' || act === 'claim_relief') &&
          (resultRevealing || nowTs < resultGuardUntil)
        ) {
          return;
        }
        if ((act === 'insurance_buy' || act === 'insurance_skip') && nowTs < insuranceGuardUntil) {
          return;
        }
      }

      switch (act) {
        case 'view-board':
          clearResultTimer();
          resultRevealing = false;
          resultHidden = true;
          render();
          break;
        case 'show-result':
          clearResultTimer();
          resultRevealing = false;
          resultHidden = false;
          resultGuardUntil = Date.now() + RESULT_TAP_GUARD_MS;
          render();
          break;
        case 'open-mode-modal':
          openModeModal();
          break;
        case 'open-guide':
          openGuide(action.dataset?.tab || 'tutorial');
          break;
        case 'toggle-advisor':
          runCommand({ type: 'toggle_advisor' }, { preserveArms: true });
          break;
        case 'restart':
          handleRestart();
          break;
        case 'add_chip':
          runCommand({ type: 'add_chip', amount: Number(action.dataset?.amount) });
          break;
        case 'clear_bet':
          runCommand({ type: 'clear_bet' });
          break;
        case 'rebet':
          runCommand({ type: 'rebet', autoDeal: false });
          break;
        case 'deal':
          runCommand({ type: 'deal' });
          break;
        case 'insurance_buy':
          runCommand({ type: 'insurance_buy' });
          break;
        case 'insurance_skip':
          runCommand({ type: 'insurance_skip' });
          break;
        case 'hit':
          runCommand({ type: 'hit' });
          break;
        case 'stand':
          runCommand({ type: 'stand' });
          break;
        case 'double':
          runCommand({ type: 'double' });
          break;
        case 'split':
          runCommand({ type: 'split' });
          break;
        case 'surrender':
          runCommand({ type: 'surrender' });
          break;
        case 'claim_relief':
          runCommand({ type: 'claim_relief' }, { immediate: true });
          break;
        case 'next_round_rebet':
          runCommand({ type: 'next_round', rebet: true, autoDeal: true });
          break;
        case 'next_round_change':
          runCommand({ type: 'next_round', rebet: false, autoDeal: false });
          break;
        default:
          break;
      }
    }

    function onKeyDown(ev) {
      if (!ev || disposed || paused) return;
      if (ev.key === 'Escape') {
        if (guideOpen) {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          closeGuide();
          return;
        }
        if (modeModalOpen) {
          ev.preventDefault?.();
          ev.stopPropagation?.();
          closeModeModal();
        }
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
      bind(document, 'keydown', onKeyDown, { capture: true });
    }

    render();
    armDealerTimer();

    return {
      flush() {
        persist(true);
      },
      pause() {
        paused = true;
        clearDealerTimer();
        clearResultTimer();
        clearArms();
        render();
        persist(true);
      },
      resume() {
        paused = false;
        armDealerTimer();
        armResultRevealTimer(resultRevealDelayMs);
      },
      unmount(opts) {
        if (!opts?.skipPersist) persist(true);
        disposed = true;
        paused = true;
        clearDealerTimer();
        clearResultTimer();
        clearArms();
        resultRevealing = false;
        guideOpen = false;
        modeModalOpen = false;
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
        isGuideOpen: () => guideOpen,
        getGuideTab: () => guideTab,
        isModeModalOpen: () => modeModalOpen,
        isRestartArmed: () => restartArmed,
        getModeArmed: () => modeArmed,
        isTutorialSwitchArmed: () => tutorialSwitchArmed,
        isDealerTimerArmed: () => dealerTimerId !== null,
        isResultRevealing: () => resultRevealing,
        isResultTimerArmed: () => resultTimerId !== null,
        dispatch: (command) => {
          runCommand(command);
          return JSON.parse(JSON.stringify(state));
        },
        click: (act, extraDataset = {}) => {
          const target = {
            dataset: { act, ...extraDataset },
            disabled: false,
            closest(selector) {
              return selector === '[data-act]' ? target : null;
            },
          };
          onClick({ target, __isTest: true });
        },
        domClick: (act, extraDataset = {}) => {
          const target = {
            dataset: { act, ...extraDataset },
            disabled: false,
            closest(selector) {
              return selector === '[data-act]' ? target : null;
            },
          };
          onClick({ target });
        },
        handleKey: (key, opts = {}) => onKeyDown({ key, ...opts }),
        listenerCount: () => (typeof root.listenerCount === 'function' ? root.listenerCount() : 0),
      },
    };
  },
};
