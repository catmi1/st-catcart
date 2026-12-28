/**
 * Vertical-slice Dice Probe UI module.
 * Propagates import.meta.url query string so hot-reload cache-busts engine.js too.
 */

const query = new URL(import.meta.url).search;
const {
  createInitialDiceState,
  dispatchDiceCommand,
  isValidDiceState,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

const DIE_FACES = ['—', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

export const diceProbeGame = {
  id: 'dice-probe',
  name: '骰子验机',
  icon: '🎯',
  subtitle: 'Phase 0 底座验证 · 暂停/存盘/热重载切片',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidDiceState,

  mount(ctx) {
    const saved = ctx.storage.getGameData('dice-probe');
    let state = isValidDiceState(saved) ? saved : createInitialDiceState();
    let aiTimerId = null;
    let disposed = false;

    const root = document.createElement('div');
    root.className = 'spa-dice';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    function persist(immediate = false) {
      if (aiTimerId !== null && state.pendingAction) {
        const rem = ctx.scheduler.getRemainingMs(aiTimerId);
        const res = dispatchDiceCommand(state, { type: 'UPDATE_PENDING_MS', remainingMs: rem });
        state = res.state;
      }
      ctx.storage.setGameData('dice-probe', state, { immediate });
    }

    function clearPendingTimer() {
      if (aiTimerId !== null) {
        ctx.scheduler.cancel(aiTimerId);
        aiTimerId = null;
      }
    }

    function armPendingIfNeeded() {
      clearPendingTimer();
      if (state.phase === 'ai_thinking' && state.pendingAction) {
        const wait = Math.max(50, state.pendingAction.remainingMs);
        aiTimerId = ctx.scheduler.schedule(() => {
          aiTimerId = null;
          if (disposed) return;
          runCommand({ type: 'AI_RESOLVE' });
        }, wait, 'dice-ai-roll');
      }
    }

    function runCommand(cmd) {
      const { state: nextState, events } = dispatchDiceCommand(state, cmd);
      state = nextState;
      for (const ev of events) {
        if (ev.type === 'PLAYER_ROLLED') {
          ctx.sound.play('dice');
        } else if (ev.type === 'SCHEDULE_AI') {
          armPendingIfNeeded();
        } else if (ev.type === 'ROUND_SETTLED') {
          if (ev.winner === 'player') ctx.sound.play('win');
          else if (ev.winner === 'ai') ctx.sound.play('lose');
          else ctx.sound.play('tap');
        } else if (ev.type === 'GAME_RESET') {
          clearPendingTimer();
          ctx.sound.play('tap');
        }
      }
      persist(false);
      render();
    }

    function render() {
      const statusText =
        state.phase === 'ai_thinking'
          ? '电脑摇骰中…（此时切走再回来不会卡死）'
          : state.lastWinner === 'player'
            ? '你赢了这轮！'
            : state.lastWinner === 'ai'
              ? '电脑赢了这轮'
              : state.lastWinner === 'draw'
                ? '平手！再来'
                : '点下面按钮开始验证底座';

      const historyHtml = state.history.length
        ? state.history
            .slice(0, 5)
            .map(
              (h) =>
                `<div class="spa-dice-hist-row"><span>第 ${h.round} 轮</span><span>你 ${h.playerRoll} : ${h.aiRoll} 电脑</span><span class="spa-tag spa-tag-${h.winner}">${h.winner === 'player' ? '胜' : h.winner === 'ai' ? '负' : '平'}</span></div>`,
            )
            .join('')
        : '<div class="spa-muted">暂无战绩</div>';

      root.innerHTML = `
        <div class="spa-card spa-dice-score">
          <div><span class="spa-muted">你</span><strong>${state.playerScore}</strong></div>
          <div><span class="spa-muted">连胜</span><strong>${state.streak}</strong></div>
          <div><span class="spa-muted">电脑</span><strong>${state.aiScore}</strong></div>
        </div>
        <div class="spa-card spa-dice-stage">
          <div class="spa-dice-duel">
            <div class="spa-dice-box">
              <div class="spa-muted">你的点数</div>
              <div class="spa-dice-face">${DIE_FACES[state.playerRoll || 0]}</div>
            </div>
            <div class="spa-dice-vs">VS</div>
            <div class="spa-dice-box">
              <div class="spa-muted">电脑点数</div>
              <div class="spa-dice-face">${state.phase === 'ai_thinking' ? '…' : DIE_FACES[state.aiRoll || 0]}</div>
            </div>
          </div>
          <div class="spa-dice-status">${statusText}</div>
        </div>
        <div class="spa-dice-actions">
          <button type="button" class="spa-btn spa-btn-primary" data-act="roll" ${state.phase === 'ai_thinking' ? 'disabled' : ''}>
            ${state.phase === 'ai_thinking' ? '等待电脑…' : '摇骰子'}
          </button>
          <button type="button" class="spa-btn" data-act="reset">重开</button>
        </div>
        <div class="spa-card spa-dice-hist">
          <div class="spa-section-title">最近记录（验证自动存盘）</div>
          ${historyHtml}
        </div>
      `;
    }

    function onClick(ev) {
      const btn = ev.target.closest('button[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'roll') runCommand({ type: 'PLAYER_ROLL' });
      else if (act === 'reset') runCommand({ type: 'RESET' });
    }

    root.addEventListener('click', onClick);
    render();
    armPendingIfNeeded();

    const instance = {
      flush() {
        persist(true);
      },
      pause() {
        persist(true);
      },
      resume() {
        if (state.phase === 'ai_thinking' && aiTimerId === null) {
          armPendingIfNeeded();
        }
      },
      unmount(opts) {
        if (disposed) return;
        disposed = true;
        if (!opts?.skipPersist) {
          persist(true);
        }
        clearPendingTimer();
        root.removeEventListener('click', onClick);
        root.remove();
      },
    };
    instance.destroy = instance.unmount;
    return instance;
  },
};
