/**
 * Phase 1b Mahjong UI & Controller (360px portrait-first, zero external assets).
 * Propagates import.meta.url query string so hot-reload cache-busts all submodules.
 */

const query = new URL(import.meta.url).search;
const {
  tileName,
  countsFromTiles,
} = await import(new URL(`./tiles.js${query}`, import.meta.url).href);
const {
  SCORE_CAP,
  PATTERN_TABLE,
  getTenpaiWaits,
  getDiscardTenpaiHints,
  isMenQingMelds,
} = await import(new URL(`./rules.js${query}`, import.meta.url).href);
const {
  createInitialMahjongState,
  getTurnLegalActions,
  dispatchMahjongCommand,
  isValidMahjongState,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const {
  createRedactedView,
  chooseTurnAction,
  chooseReactionAction,
} = await import(new URL(`./ai.js${query}`, import.meta.url).href);
const {
  renderTileSvg,
  renderTileBackSvg,
} = await import(new URL(`./svg-tiles.js${query}`, import.meta.url).href);

const SEAT_NAMES = ['你', '右家', '对家', '左家'];
const WIND_LABELS = ['东', '南', '西', '北'];
const AI_SPEED_MS = {
  fast: 200,
  normal: 440,
  slow: 820,
};
const AI_SPEED_ORDER = ['fast', 'normal', 'slow'];
const AI_SPEED_LABELS = { fast: '快', normal: '中', slow: '慢' };
const MELD_LABELS = {
  chi: '吃',
  pong: '碰',
  ming_gang: '明杠',
  bu_gang: '补杠',
  an_gang: '暗杠',
};
const PATTERN_DESCRIPTIONS = {
  thirteen_orphans: '门清 13 种幺九字牌各 1 张 + 任意 1 种成对',
  big_three_dragons: '中、发、白三组刻子或杠',
  pure_one_suit: '全部为单一数牌花色（无字牌）',
  luxury_seven_pairs: '门清七对，且含至少 1 组 4 张同牌（无杠）',
  small_three_dragons: '中发白两组刻/杠 + 第三种作将牌',
  all_pungs: '4 组全刻子或杠 + 1 对将牌',
  seven_pairs: '门清 7 个对子',
  mixed_one_suit: '单一数牌花色 + 字牌（须同时含数牌与字牌）',
  pure_straight: '同花色 123 + 456 + 789 三组顺子',
  all_melded: '4 组全明副露（不含暗杠），单钓点炮胡',
  ping_hu: '普通兜底胡牌型（命中大牌时自动吃掉）',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function seatWind(seat, dealer) {
  return WIND_LABELS[(seat - dealer + 4) % 4];
}

function getAiDelayMs(speed) {
  return AI_SPEED_MS[speed] ?? AI_SPEED_MS.normal;
}

function buildPlayerVisibleCounts(state) {
  const view = createRedactedView(state, 0);
  const visible = countsFromTiles(view.hand);
  for (const d of view.discards) {
    visible[d.tile] += 1;
  }
  for (let s = 0; s < 4; s += 1) {
    for (const m of view.melds[s]) {
      if (m.concealed) continue;
      for (const t of m.tiles) visible[t] += 1;
    }
  }
  return visible;
}

function renderMeldGroupHtml(meld, { hideConcealed = false } = {}) {
  const tilesHtml = meld.tiles
    .map((tileId, idx) => {
      if (meld.type === 'an_gang') {
        if (hideConcealed || idx === 0 || idx === 3) {
          return renderTileBackSvg({ size: 'meld' });
        }
      }
      return renderTileSvg(tileId, { size: 'meld' });
    })
    .join('');
  return `<span class="spa-mj-meld-group" title="${MELD_LABELS[meld.type] || ''}">${tilesHtml}</span>`;
}

function formatSettlementTitle(kind) {
  switch (kind) {
    case 'self_draw':
      return '🎉 自摸胡牌';
    case 'multi_win':
      return '⚡ 一炮多响';
    case 'rob_gang':
      return '🔥 抢杠胡';
    case 'discard_win':
      return '🎉 点炮胡牌';
    case 'draw':
      return '🌊 牌墙摸尽 · 荒庄流局';
    default:
      return '本局结算';
  }
}

export const mahjongGame = {
  id: 'mahjong',
  name: '大众麻将',
  icon: '🀄',
  subtitle: '136张 · 缺门/暗杠/门清自摸4倍/一炮多响',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidMahjongState,

  mount(ctx) {
    const saved = ctx.storage.getGameData('mahjong');
    let state;
    if (saved !== null && !isValidMahjongState(saved)) {
      const backedUp = Boolean(ctx.storage.backupCrashSnapshot?.('mahjong:invalid_save'));
      ctx.toast?.(
        backedUp
          ? '检测到损坏的麻将存档，已自动备份并开启新局'
          : '检测到损坏的麻将存档，已开启新局（备份失败）',
        'warning',
      );
      state = createInitialMahjongState();
      ctx.storage.setGameData('mahjong', state, { immediate: true });
    } else {
      state = saved || createInitialMahjongState();
    }

    // Transient UI-only state (never persisted)
    let selectedTileIndex = null;
    let chiPickerOpen = false;
    let gangPickerOpen = false;
    let guideOpen = false;
    let tenpaiPopupOpen = false;
    let offTurnHintText = '';
    let localGuideDismissed = Boolean(ctx.getPrefs?.()?.mahjongGuideDismissed);
    let localLandscape = Boolean(ctx.getPrefs?.()?.mahjongLandscape);
    let restartArmed = false;
    let resetArmed = false;
    let inspectedSeat = null;
    let pendingShake = { rx: false, wait: false, tileIdx: null };
    let lastNotice = `第 ${state.roundNo} 局 · ${SEAT_NAMES[state.dealer]}坐庄`;

    function isGuideDismissed() {
      if (typeof ctx.storage?.updatePrefs === 'function') {
        return Boolean(ctx.getPrefs?.()?.mahjongGuideDismissed);
      }
      return localGuideDismissed || Boolean(ctx.getPrefs?.()?.mahjongGuideDismissed);
    }

    function isLandscapeMode() {
      if (typeof ctx.storage?.updatePrefs === 'function') {
        return Boolean(ctx.getPrefs?.()?.mahjongLandscape);
      }
      return localLandscape;
    }

    let aiTimerId = null;
    let disposed = false;

    const root = document.createElement('div');
    root.className = 'spa-mj';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    function persist(immediate = false) {
      ctx.storage.setGameData('mahjong', state, { immediate });
    }

    function clearAiTimer() {
      if (aiTimerId !== null) {
        ctx.scheduler.cancel(aiTimerId);
        aiTimerId = null;
      }
    }

    function clearAllTimers() {
      clearAiTimer();
    }

    function driveLoop() {
      if (disposed) return;

      if (state.phase === 'round_over') {
        clearAllTimers();
        return;
      }

      if (state.phase === 'playing') {
        if (state.currentTurn === 0) {
          clearAiTimer();
          return;
        }
        if (aiTimerId === null) {
          const seat = state.currentTurn;
          const delay = getAiDelayMs(state.settings.aiSpeed);
          aiTimerId = ctx.scheduler.schedule(() => {
            aiTimerId = null;
            if (disposed || state.phase !== 'playing' || state.currentTurn !== seat) return;
            const view = createRedactedView(state, seat);
            const legal = getTurnLegalActions(state);
            const cmd = chooseTurnAction(view, legal);
            runCommand(cmd);
          }, delay, `mj-ai-turn-${seat}`);
        }
        return;
      }

      if (state.phase === 'awaiting_reaction' && state.pendingReaction) {
        const rx = state.pendingReaction;
        const playerPending = Boolean(rx.optionsBySeat[0]) && !rx.choicesBySeat[0];

        if (playerPending) {
          // Player reaction window has NO time limit: wait indefinitely until player chooses Pass/Chi/Pong/Gang/Hu
          clearAiTimer();
          return;
        }

        // Player not involved or already reacted -> let undecided AI seats respond
        const pendingAiSeat = Object.keys(rx.optionsBySeat)
          .map(Number)
          .find((s) => s !== 0 && !rx.choicesBySeat[s]);

        if (pendingAiSeat !== undefined && aiTimerId === null) {
          const delay = rx.choicesBySeat[0]
            ? Math.min(180, getAiDelayMs(state.settings.aiSpeed))
            : getAiDelayMs(state.settings.aiSpeed);
          aiTimerId = ctx.scheduler.schedule(() => {
            aiTimerId = null;
            if (disposed || state.phase !== 'awaiting_reaction' || !state.pendingReaction) return;
            if (state.pendingReaction.choicesBySeat[pendingAiSeat]) return;
            const view = createRedactedView(state, pendingAiSeat);
            const cmd = chooseReactionAction(view);
            runCommand(cmd);
          }, delay, `mj-ai-rx-${pendingAiSeat}`);
        }
      }
    }

    function applyEventEffects(events) {
      const hasMeldOrTerminal = events.some(
        (ev) => ev.type === 'MELD_CREATED' || ev.type === 'ROUND_WIN' || ev.type === 'ROUND_DRAW',
      );
      for (const ev of events) {
        switch (ev.type) {
          case 'TILE_DRAWN':
            if (ev.seat === 0 && !hasMeldOrTerminal) {
              ctx.sound.play('mj_draw');
            }
            break;
          case 'TILE_DISCARDED':
            ctx.sound.play('tile');
            lastNotice = `${SEAT_NAMES[ev.seat]} 打出 ${tileName(ev.tile)}`;
            break;
          case 'MELD_CREATED': {
            const soundKind =
              ev.meldType === 'chi'
                ? 'mj_chi'
                : ev.meldType === 'pong'
                  ? 'mj_pong'
                  : 'mj_gang';
            ctx.sound.play(soundKind);
            lastNotice =
              ev.meldType === 'an_gang' && ev.seat !== 0
                ? `${SEAT_NAMES[ev.seat]} 暗杠`
                : `${SEAT_NAMES[ev.seat]} ${MELD_LABELS[ev.meldType] || '鸣牌'} ${tileName(ev.tile)}`;
            break;
          }
          case 'REACTION_OPENED':
            if (ev.seats.includes(0)) {
              ctx.sound.play('mj_alert');
              pendingShake.rx = true;
              lastNotice = ev.kind === 'rob_gang'
                ? `可抢杠胡 ${tileName(ev.tile)}！`
                : `可对 ${tileName(ev.tile)} 进行操作`;
            }
            break;
          case 'REACTION_TIMEOUT_PASS':
            if (ev.seat === 0) {
              lastNotice = '操作超时，已自动过牌';
            }
            break;
          case 'ROUND_WIN': {
            const playerWon = Array.isArray(ev.winners) && ev.winners.includes(0);
            ctx.sound.play(playerWon ? 'mj_hu' : 'mj_lose');
            const names = ev.winners.map((s) => SEAT_NAMES[s]).join('、');
            lastNotice = ev.kind === 'self_draw' ? `${names} 自摸胡牌！` : `${names} 胡牌！`;
            break;
          }
          case 'ROUND_DRAW':
            ctx.sound.play('mj_draw_round');
            lastNotice = '牌墙摸尽，本局流局';
            break;
          case 'ROUND_STARTED':
            ctx.sound.play('tap');
            lastNotice = `第 ${ev.roundNo} 局 · ${SEAT_NAMES[ev.dealer]}坐庄`;
            break;
          case 'ROUND_RESTARTED':
            ctx.sound.play('tap');
            lastNotice = `已重开第 ${ev.roundNo} 局 · ${SEAT_NAMES[ev.dealer]}坐庄`;
            break;
          case 'MATCH_RESET':
            ctx.sound.play('tap');
            lastNotice = '战绩已重置，新局开始';
            break;
          default:
            break;
        }
      }
    }

    function runCommand(cmd) {
      try {
        const { state: nextState, events } = dispatchMahjongCommand(state, cmd);
        state = nextState;
        // Cancel stale turn/reaction timers before driving a newly dealt round
        if (
          cmd.type === 'RESTART_ROUND' ||
          cmd.type === 'RESET_MATCH' ||
          cmd.type === 'START_NEXT_ROUND'
        ) {
          clearAllTimers();
        }
        // Clear stale transient selections whenever hand/phase advances
        if (cmd.type !== 'UPDATE_SETTINGS' && cmd.type !== 'UPDATE_REACTION_MS') {
          selectedTileIndex = null;
          chiPickerOpen = false;
          gangPickerOpen = false;
          tenpaiPopupOpen = false;
          offTurnHintText = '';
          restartArmed = false;
          resetArmed = false;
        }
        if (
          cmd.type === 'RESTART_ROUND' ||
          cmd.type === 'RESET_MATCH' ||
          cmd.type === 'START_NEXT_ROUND'
        ) {
          inspectedSeat = null;
        }
        applyEventEffects(events);
        render();
        driveLoop();
        persist(false);
      } catch (err) {
        clearAllTimers();
        if (typeof ctx.onFatalError === 'function') {
          ctx.onFatalError(err);
        } else {
          throw err;
        }
      }
    }

    function getSeatDiscardInfo(seat) {
      const list = state.discards.filter((d) => d.seat === seat);
      let w = 0;
      let t = 0;
      let b = 0;
      let z = 0;
      for (const d of list) {
        if (d.tile <= 8) w += 1;
        else if (d.tile <= 17) t += 1;
        else if (d.tile <= 26) b += 1;
        else z += 1;
      }
      const summary = list.length ? `万${w} 条${t} 筒${b} 字${z}` : '尚未出牌';
      return { list, summary };
    }

    function renderSeatRiverTilesHtml(list, latestSeq, seat) {
      if (!list.length) {
        return '<span class="spa-mj-col-river-empty">未出</span>';
      }
      return list
        .map((d) => {
          const isLatest = d.seq === latestSeq;
          return `
            <span class="spa-mj-river-tile ${isLatest ? 'spa-mj-river-latest' : ''}" title="${SEAT_NAMES[seat]}：${tileName(d.tile)}">
              ${renderTileSvg(d.tile, { size: 'mini' })}
            </span>
          `;
        })
        .join('');
    }

    function renderOpponentCard(seat, { showRiver = false, reserveMeldSlot = false, isPortraitCol = false, isLandscapeAcross = false } = {}) {
      const isTurn = state.phase === 'playing' && state.currentTurn === seat;
      const isDealer = state.dealer === seat;
      const isInspected = inspectedSeat === seat;
      const meldsHtml = state.melds[seat]
        .map((m) => renderMeldGroupHtml(m, { hideConcealed: true }))
        .join('');
      const latestSeq = state.discards.length > 0 ? state.discards[state.discards.length - 1].seq : -1;
      const { list: seatDiscards } = showRiver ? getSeatDiscardInfo(seat) : { list: [] };

      const meldsBlock = reserveMeldSlot
        ? `<div class="spa-mj-opp-melds ${meldsHtml ? '' : 'spa-mj-opp-melds-empty'}">${meldsHtml || '<span class="spa-mj-meld-placeholder">吃碰杠区</span>'}</div>`
        : meldsHtml
          ? `<div class="spa-mj-opp-melds">${meldsHtml}</div>`
          : '';

      if (isLandscapeAcross) {
        return `
          <div
            class="spa-mj-opp spa-mj-opp-across ${isTurn ? 'spa-mj-opp-active' : ''} ${isInspected ? 'spa-mj-opp-inspected' : ''}"
            data-act="inspect-seat"
            data-seat="${seat}"
            role="button"
            tabindex="0"
            aria-pressed="${isInspected ? 'true' : 'false'}"
          >
            <div class="spa-mj-across-bar">
              <div class="spa-mj-opp-head">
                <span class="spa-mj-dot spa-mj-seat-${seat}"></span>
                <span class="spa-mj-opp-name">${SEAT_NAMES[seat]}</span>
                <span class="spa-mj-wind ${isDealer ? 'spa-mj-dealer' : ''}">${isDealer ? '庄·' : ''}${seatWind(seat, state.dealer)}</span>
              </div>
              <div class="spa-mj-opp-meta">
                <span class="spa-mj-score">${state.scores[seat]}分</span>
                <span class="spa-mj-cnt">${state.hands[seat].length}张</span>
              </div>
              ${meldsBlock}
              <span class="spa-mj-across-cnt">${seatDiscards.length}张</span>
            </div>
            <div class="spa-mj-river spa-mj-col-river" aria-label="${SEAT_NAMES[seat]}牌河">
              ${renderSeatRiverTilesHtml(seatDiscards, latestSeq, seat)}
            </div>
          </div>
        `;
      }

      const riverBlock = showRiver
        ? `
          <div class="spa-mj-col-river-head">
            <span>出牌</span>
            <span>${seatDiscards.length}张</span>
          </div>
          <div class="spa-mj-river spa-mj-col-river" aria-label="${SEAT_NAMES[seat]}牌河">
            ${renderSeatRiverTilesHtml(seatDiscards, latestSeq, seat)}
          </div>
        `
        : '';

      return `
        <div
          class="spa-mj-opp ${isPortraitCol ? 'spa-mj-opp-col' : ''} ${isTurn ? 'spa-mj-opp-active' : ''} ${isInspected ? 'spa-mj-opp-inspected' : ''}"
          data-act="inspect-seat"
          data-seat="${seat}"
          role="button"
          tabindex="0"
          aria-pressed="${isInspected ? 'true' : 'false'}"
        >
          <div class="spa-mj-opp-head">
            <span class="spa-mj-dot spa-mj-seat-${seat}"></span>
            <span class="spa-mj-opp-name">${SEAT_NAMES[seat]}</span>
            <span class="spa-mj-wind ${isDealer ? 'spa-mj-dealer' : ''}">${isDealer ? '庄·' : ''}${seatWind(seat, state.dealer)}</span>
          </div>
          <div class="spa-mj-opp-meta">
            <span class="spa-mj-score">${state.scores[seat]}分</span>
            <span class="spa-mj-cnt">${state.hands[seat].length}张</span>
          </div>
          ${meldsBlock}
          ${riverBlock}
        </div>
      `;
    }

    function renderOpponentsColumns() {
      // Visual layout: Left (3) | Across (2) | Right (1)
      return `
        <div class="spa-mj-opponents spa-mj-opponents-cols">
          ${[3, 2, 1].map((seat) => renderOpponentCard(seat, { showRiver: true, reserveMeldSlot: true, isPortraitCol: true })).join('')}
        </div>
      `;
    }

    function renderStatusBarHtml(landscape) {
      const canRestart = state.phase !== 'round_over';
      return `
        <div class="spa-mj-status-bar">
          <div class="spa-mj-status-pills">
            <span class="spa-mj-chip">第${state.roundNo}局·余<strong>${state.wall.length}</strong></span>
            ${canRestart ? `<button type="button" class="spa-mj-mini-btn ${restartArmed ? 'spa-mj-mini-btn-warn' : ''}" data-act="restart-round" title="重新发本局牌（保留累计积分与战绩）">${restartArmed ? '确认重开?' : '重开'}</button>` : ''}
            <button type="button" class="spa-mj-mini-btn ${landscape ? 'spa-mj-mini-btn-on' : ''}" data-act="toggle-landscape" aria-pressed="${landscape ? 'true' : 'false'}" title="${landscape ? '切回竖屏布局' : '切换横屏大牌桌（单排14张大牌）'}">${landscape ? '竖屏' : '横屏'}</button>
            <button type="button" class="spa-mj-mini-btn ${guideOpen ? 'spa-mj-mini-btn-on' : ''}" data-act="toggle-guide" aria-expanded="${guideOpen ? 'true' : 'false'}" title="查看番型与算分规则">番型</button>
            <button type="button" class="spa-mj-mini-btn" data-act="cycle-speed" title="切换电脑出牌速度">速:${AI_SPEED_LABELS[state.settings.aiSpeed] || '中'}</button>
            <button type="button" class="spa-mj-mini-btn ${state.settings.showTenpaiHint ? 'spa-mj-mini-btn-on' : ''}" data-act="toggle-hint" title="开关听牌提示">听:${state.settings.showTenpaiHint ? '开' : '关'}</button>
          </div>
          <span class="spa-sr-only" data-role="notice" aria-live="polite">${escapeHtml(lastNotice)}</span>
        </div>
      `;
    }

    function renderYourRiverRowHtml() {
      const latestSeq = state.discards.length > 0 ? state.discards[state.discards.length - 1].seq : -1;
      const { list: myDiscards } = getSeatDiscardInfo(0);
      const tilesHtml = myDiscards.length
        ? myDiscards
            .map((d) => {
              const isLatest = d.seq === latestSeq;
              return `
                <span class="spa-mj-river-tile ${isLatest ? 'spa-mj-river-latest' : ''}" title="你：${tileName(d.tile)}">
                  ${renderTileSvg(d.tile, { size: 'mini' })}
                </span>
              `;
            })
            .join('')
        : '<span class="spa-mj-river-empty-inline">牌河空空，点击手牌选中后再点一次打出</span>';

      return `
        <div class="spa-mj-river spa-mj-your-river" aria-label="你的牌河">
          <div class="spa-mj-yr-tag">
            <span class="spa-mj-yr-who"><span class="spa-mj-dot spa-mj-seat-0"></span>你</span>
            <span class="spa-mj-yr-cnt">${myDiscards.length}张</span>
          </div>
          <div class="spa-mj-yr-tiles">
            ${tilesHtml}
          </div>
        </div>
      `;
    }

    function renderOnboardingBanner() {
      if (isGuideDismissed() || state.phase === 'round_over') return '';
      return `
        <div class="spa-mj-onboarding" data-role="onboarding-guide" role="region" aria-label="新手操作引导">
          <div class="spa-mj-onboarding-head">
            <strong>新手速览</strong>
            <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-act="dismiss-onboarding">知道了</button>
          </div>
          <div class="spa-mj-onboarding-tips">
            <span>① 连续点击同一张手牌两次打出，点选带「听」角的牌可在手牌上方预览听口</span>
            <span>② 缺1门+1 / 缺2门+2 · 暗杠+2不破门清 · 门清自摸×4 · 庄家外+1</span>
            <span>③ 随时点上方「番型表」查看全部牌型与算分公式</span>
          </div>
        </div>
      `;
    }

    function formatSupersedesNote(pattern) {
      if (!Array.isArray(pattern.supersedes) || pattern.supersedes.length === 0) return '';
      if (pattern.supersedes.length >= PATTERN_TABLE.length - 1) {
        return '吃掉其他全部基础牌型（不叠加）';
      }
      const names = pattern.supersedes
        .map((id) => PATTERN_TABLE.find((x) => x.id === id)?.name || id)
        .join('、');
      return `不叠加：${names}`;
    }

    function renderPatternGuideModal() {
      if (!guideOpen) return '';
      const patternRows = PATTERN_TABLE.map((p) => {
        const supNote = formatSupersedesNote(p);
        return `
          <div class="spa-mj-guide-row" data-pattern-id="${escapeHtml(p.id)}">
            <div class="spa-mj-guide-row-main">
              <strong>${escapeHtml(p.name)}</strong>
              <span class="spa-mj-guide-pts">${p.base}分</span>
            </div>
            <div class="spa-muted">${escapeHtml(PATTERN_DESCRIPTIONS[p.id] || '')}${supNote ? ` · ${escapeHtml(supNote)}` : ''}</div>
          </div>
        `;
      }).join('');

      return `
        <div class="spa-mj-guide-overlay" data-role="pattern-guide" role="dialog" aria-modal="true" aria-label="麻将番型速查表" tabindex="-1">
          <div class="spa-mj-guide-sheet">
            <div class="spa-mj-guide-head">
              <strong>🀄 番型与算分速查</strong>
              <button type="button" class="spa-icon-btn" data-act="close-guide" aria-label="关闭番型表">✕</button>
            </div>
            <div class="spa-mj-guide-body">
              <div class="spa-mj-guide-box">
                <div class="spa-mj-guide-sec-title">算分公式（单家封顶 ${SCORE_CAP} 分）</div>
                <div class="spa-mj-guide-formula">单家应付 = min(${SCORE_CAP}, 小计 × 倍率 + 庄家附加)</div>
                <div class="spa-mj-guide-pills">
                  <span class="spa-mj-fan-pill spa-mj-fan-mult">门清 ×2</span>
                  <span class="spa-mj-fan-pill spa-mj-fan-mult">自摸 ×2</span>
                  <span class="spa-mj-fan-pill spa-mj-fan-mult">门清自摸 ×4</span>
                  <span class="spa-mj-fan-pill">庄赢/庄付 +1（倍率外）</span>
                </div>
              </div>
              <div class="spa-mj-guide-box">
                <div class="spa-mj-guide-sec-title">独立加分项（计入小计）</div>
                <div class="spa-mj-guide-extras">
                  <span>缺1门 +1 / 缺2门或全字 +2</span>
                  <span>暗杠 +2（不破门清）· 明杠/补杠 +1（破门清）</span>
                  <span>杠上开花 +2 · 抢杠胡 +2 · 海底捞月 +2（与杠开互斥）</span>
                </div>
              </div>
              <div class="spa-mj-guide-box">
                <div class="spa-mj-guide-sec-title">基础牌型（共 ${PATTERN_TABLE.length} 种 · 同类消重后求和，不同维大牌可叠加）</div>
                <div class="spa-mj-guide-list">${patternRows}</div>
              </div>
            </div>
            <div class="spa-mj-guide-foot">
              <button type="button" class="spa-btn spa-btn-sm" data-act="reopen-onboarding">重新显示新手引导</button>
              <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-act="close-guide">关闭</button>
            </div>
          </div>
        </div>
      `;
    }

    function formatWinnerFormula(st, w) {
      const bd = w.breakdown;
      const baseRaw = bd.subtotal * bd.multiplier;
      if (st.kind === 'self_draw') {
        if (w.seat === st.dealer) {
          const raw = baseRaw + 1;
          const pay = Math.min(SCORE_CAP, raw);
          const capText = raw > SCORE_CAP ? `（封顶${SCORE_CAP}）` : '';
          return `小计 ${bd.subtotal} × 倍率 ${bd.multiplier} + 庄1 = ${pay}分/家${capText} × 3家`;
        }
        const idlePay = Math.min(SCORE_CAP, baseRaw);
        const dealerPay = Math.min(SCORE_CAP, baseRaw + 1);
        const idleCap = baseRaw > SCORE_CAP ? '(封顶)' : '';
        const dealerCap = baseRaw + 1 > SCORE_CAP ? '(封顶)' : '';
        return `小计 ${bd.subtotal} × 倍率 ${bd.multiplier}：闲${idlePay}分${idleCap}×2 + 庄${dealerPay}分${dealerCap}(含庄+1)`;
      }
      const raw = baseRaw + (bd.dealerBonus ? 1 : 0);
      const pay = Math.min(SCORE_CAP, raw);
      const capText = raw > SCORE_CAP ? `（封顶${SCORE_CAP}）` : '';
      return `小计 ${bd.subtotal} × 倍率 ${bd.multiplier}${bd.dealerBonus ? ' + 庄1' : ''} = ${pay}分${capText}`;
    }

    function renderSettlementCard() {
      const st = state.lastSettlement;
      if (!st) return '';

      const winnerBySeat = new Map(st.winners.map((w) => [w.seat, w]));
      const dealerRel = st.nextDealer === st.dealer ? '连庄' : '轮庄';

      const winnersHtml = st.winners.length
        ? st.winners
            .map((w) => {
              const bd = w.breakdown;
              const handHtml = w.hand.map((t) => renderTileSvg(t, { size: 'mini' })).join('');
              const meldsHtml = w.melds
                .map((m) => renderMeldGroupHtml(m, { hideConcealed: false }))
                .join('');
              const tags = [
                ...bd.patterns.map((p) => `<span class="spa-mj-fan-pill spa-mj-fan-base">${escapeHtml(p.name)} ${p.base}</span>`),
                ...bd.extras.map((e) => `<span class="spa-mj-fan-pill">${escapeHtml(e.name)} +${e.points}</span>`),
              ];
              if (bd.isMenQing && bd.isSelfDraw) {
                tags.push('<span class="spa-mj-fan-pill spa-mj-fan-mult">门清自摸 ×4</span>');
              } else if (bd.isMenQing) {
                tags.push('<span class="spa-mj-fan-pill spa-mj-fan-mult">门清 ×2</span>');
              } else if (bd.isSelfDraw) {
                tags.push('<span class="spa-mj-fan-pill spa-mj-fan-mult">自摸 ×2</span>');
              }
              const dealerTag = w.seat === st.dealer ? '<span class="spa-mj-wind spa-mj-dealer">庄</span>' : '';
              return `
                <div class="spa-mj-settle-winner">
                  <div class="spa-mj-settle-whead">
                    <strong><span class="spa-mj-dot spa-mj-seat-${w.seat}"></span> ${SEAT_NAMES[w.seat]} 胡牌 ${dealerTag}</strong>
                    <span class="spa-mj-delta-pos">+${w.totalWon}分</span>
                  </div>
                  <div class="spa-mj-settle-tiles">
                    ${meldsHtml ? `<span class="spa-mj-settle-melds">${meldsHtml}</span>` : ''}
                    <span class="spa-mj-settle-hand">${handHtml}</span>
                  </div>
                  <div class="spa-mj-fan-list">${tags.join('')}</div>
                  <div class="spa-muted spa-mj-settle-formula">${formatWinnerFormula(st, w)}</div>
                </div>
              `;
            })
            .join('')
        : '<div class="spa-muted" style="text-align:center;padding:6px 0;">无人胡牌，本局不计分，原庄家连庄。</div>';

      const transfersHtml = st.transfers.length
        ? `
          <div class="spa-mj-settle-transfers" data-role="settlement-transfers">
            <div class="spa-mj-transfer-head">转账流水（${st.transfers.length} 笔）</div>
            ${st.transfers
              .map((tr) => {
                const involvesDealer = tr.from === st.dealer || tr.to === st.dealer;
                const w = winnerBySeat.get(tr.to);
                const rawAmount = w
                  ? w.breakdown.subtotal * w.breakdown.multiplier + (involvesDealer ? 1 : 0)
                  : tr.amount;
                const isCapped = rawAmount > SCORE_CAP;
                const fromDealer = tr.from === st.dealer ? '(庄)' : '';
                const toDealer = tr.to === st.dealer ? '(庄)' : '';
                const tags = [
                  involvesDealer ? '<span class="spa-mj-transfer-tag">含庄+1</span>' : '',
                  isCapped ? `<span class="spa-mj-transfer-tag spa-mj-transfer-tag-cap">封顶${SCORE_CAP}</span>` : '',
                ]
                  .filter(Boolean)
                  .join('');
                return `
                  <div class="spa-mj-transfer-row">
                    <span class="spa-mj-transfer-parties">
                      <span class="spa-mj-dot spa-mj-seat-${tr.from}"></span>${SEAT_NAMES[tr.from]}${fromDealer}
                      <span class="spa-muted">→</span>
                      <span class="spa-mj-dot spa-mj-seat-${tr.to}"></span>${SEAT_NAMES[tr.to]}${toDealer}
                    </span>
                    <span class="spa-mj-transfer-tags">${tags}</span>
                    <strong class="spa-mj-transfer-amt">${tr.amount}分</strong>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
        : '';

      const scoresHtml = [0, 1, 2, 3]
        .map((s) => {
          const d = st.scoreDeltas[s];
          const cls = d > 0 ? 'spa-mj-delta-pos' : d < 0 ? 'spa-mj-delta-neg' : 'spa-muted';
          const deltaStr = d > 0 ? `+${d}` : String(d);
          const nextTag = st.nextDealer === s ? '<span class="spa-mj-wind spa-mj-dealer">下局庄</span>' : '';
          return `
            <div class="spa-mj-settle-row">
              <span><span class="spa-mj-dot spa-mj-seat-${s}"></span> ${SEAT_NAMES[s]} ${nextTag}</span>
              <span class="${cls}">${deltaStr}</span>
              <strong>${st.scoresAfter[s]}分</strong>
            </div>
          `;
        })
        .join('');

      const totalMelds = state.melds.reduce((sum, list) => sum + list.length, 0);
      const riverStat =
        st.robbedTile !== null
          ? `牌河 ${state.discards.length}张（+抢杠1张）`
          : `牌河 ${state.discards.length}张`;
      const statsHtml = `
        <div class="spa-mj-settle-stats" data-role="settlement-stats">
          <div class="spa-mj-settle-stat-row">
            <span>本局</span>
            <span>余墙 ${state.wall.length}张 · ${riverStat} · 副露 ${totalMelds}组</span>
          </div>
          <div class="spa-mj-settle-stat-row">
            <span>累计</span>
            <span>已打 ${state.stats.played}局 · 你胜 ${state.stats.playerWins} · 自摸 ${state.stats.selfDraws} · 多响 ${state.stats.multiWins} · 流局 ${state.stats.draws}</span>
          </div>
        </div>
      `;

      return `
        <div class="spa-card spa-mj-settlement" data-role="settlement">
          <div class="spa-mj-settle-title">${formatSettlementTitle(st.kind)}</div>
          <div class="spa-mj-settle-sub">第 ${st.roundNo} 局 · 原庄：${SEAT_NAMES[st.dealer]} → 下局庄：${SEAT_NAMES[st.nextDealer]}（${dealerRel}）</div>
          ${st.winTile !== null ? `<div class="spa-mj-settle-wintile">和牌：${renderTileSvg(st.winTile, { size: 'mini' })} <span>${tileName(st.winTile)}</span>${st.loserSeat !== null ? `（${SEAT_NAMES[st.loserSeat]}${st.kind === 'rob_gang' ? '被抢杠' : '点炮'}）` : ''}</div>` : ''}
          ${winnersHtml}
          ${transfersHtml}
          <div class="spa-mj-settle-scores">${scoresHtml}</div>
          ${statsHtml}
          <div class="spa-mj-settle-actions">
            <button type="button" class="spa-btn spa-btn-primary" data-act="next-round">下一局</button>
            <button type="button" class="spa-btn" data-act="reset-match">${resetArmed ? '再点确认重置' : '重置战绩'}</button>
          </div>
        </div>
      `;
    }

    function renderTenpaiPopover(discardHintsMap, readyWaits, visibleCounts) {
      if (!state.settings.showTenpaiHint || state.phase === 'round_over') return '';

      const isMyTurn = state.phase === 'playing' && state.currentTurn === 0;
      const selectedTile =
        isMyTurn && selectedTileIndex !== null && selectedTileIndex >= 0 && selectedTileIndex < state.hands[0].length
          ? state.hands[0][selectedTileIndex]
          : null;
      const selectedWaits = selectedTile !== null ? discardHintsMap.get(selectedTile) : null;

      // 1. Selecting a tenpai-capable tile on your turn immediately pops a compact single-row preview bubble
      if (!tenpaiPopupOpen && selectedWaits && selectedWaits.length > 0) {
        const items = selectedWaits
          .map((w) => `<span class="spa-mj-wait-item">${renderTileSvg(w.tile, { size: 'mini' })}<span>余${w.remaining}</span></span>`)
          .join('');
        return `
          <div class="spa-mj-pop spa-mj-tenpai-pop" data-role="tenpai-pop">
            <span class="spa-mj-tenpai-label">打${tileName(selectedTile)}听</span>
            <div class="spa-mj-wait-list">${items}</div>
            <button type="button" class="spa-mj-pop-close" data-act="close-tenpai-pop" aria-label="关闭听牌提示">✕</button>
          </div>
        `;
      }

      if (!tenpaiPopupOpen) return '';

      // 2. Clicked the compact tenpai button while already tenpai (13 tiles)
      if (readyWaits.length > 0) {
        const items = readyWaits
          .map((tile) => {
            const rem = Math.max(0, 4 - (visibleCounts?.[tile] || 0));
            return `<span class="spa-mj-wait-item">${renderTileSvg(tile, { size: 'mini' })}<span>余${rem}</span></span>`;
          })
          .join('');
        return `
          <div class="spa-mj-pop spa-mj-tenpai-pop" data-role="tenpai-pop">
            <span class="spa-mj-tenpai-label">已听牌</span>
            <div class="spa-mj-wait-list">${items}</div>
            <button type="button" class="spa-mj-pop-close" data-act="close-tenpai-pop" aria-label="关闭听牌提示">✕</button>
          </div>
        `;
      }

      // 3. Clicked the compact tenpai button on a 14-tile tenpai-capable turn (single-row horizontal scroll, zero vertical overflow)
      if (isMyTurn && discardHintsMap.size > 0) {
        const optsHtml = [...discardHintsMap.entries()]
          .map(([dTile, waits]) => {
            const items = waits
              .map((w) => `<span class="spa-mj-wait-item">${renderTileSvg(w.tile, { size: 'mini' })}<span>余${w.remaining}</span></span>`)
              .join('');
            return `
              <span class="spa-mj-tenpai-opt">
                <span class="spa-mj-tenpai-opt-cut">打${tileName(dTile)}听</span>
                <span class="spa-mj-wait-list">${items}</span>
              </span>
            `;
          })
          .join('');
        return `
          <div class="spa-mj-pop spa-mj-tenpai-pop spa-mj-tenpai-pop-strip" data-role="tenpai-pop">
            <div class="spa-mj-tenpai-opt-strip">${optsHtml}</div>
            <button type="button" class="spa-mj-pop-close" data-act="close-tenpai-pop" aria-label="关闭听牌提示">✕</button>
          </div>
        `;
      }

      return '';
    }

    function renderInspectPopover() {
      if (inspectedSeat === null || state.phase === 'round_over') return '';
      const info = getSeatDiscardInfo(inspectedSeat);
      return `
        <div class="spa-mj-pop spa-mj-inspect-pop spa-mj-inspect-seat-${inspectedSeat}" data-role="inspect-pop">
          <span class="spa-mj-dot spa-mj-seat-${inspectedSeat}"></span>
          <span class="spa-mj-inspect-pop-text">${SEAT_NAMES[inspectedSeat]}：${info.summary}（共${info.list.length}张）</span>
          <button type="button" class="spa-mj-pop-close" data-act="close-inspect" aria-label="关闭弃牌统计">✕</button>
        </div>
      `;
    }

    function renderActionBar(legalTurnActions) {
      if (state.phase === 'round_over') return '';

      // Reaction window for seat 0 (no timeout limit, strictly single-row in-place over player-head)
      if (state.phase === 'awaiting_reaction' && state.pendingReaction) {
        const rx = state.pendingReaction;
        const myOpts = rx.optionsBySeat[0];
        if (myOpts && !rx.choicesBySeat[0]) {
          if (chiPickerOpen && myOpts.canChi && myOpts.chiCombos.length > 1) {
            return `
              <div class="spa-mj-action-wrap spa-mj-action-rx ${pendingShake.rx ? 'spa-mj-shake' : ''}" data-role="reaction-bar">
                <div class="spa-mj-subpicker" data-role="chi-picker">
                  <button type="button" class="spa-mj-picker-back" data-act="close-picker" aria-label="返回吃碰杠胡">←</button>
                  <span class="spa-mj-picker-lbl">选吃</span>
                  <div class="spa-mj-picker-list">
                    ${myOpts.chiCombos
                      .map(
                        (combo, idx) =>
                          `<button type="button" class="spa-mj-combo-btn" data-act="rx-chi-combo" data-combo-idx="${idx}">${renderTileSvg(combo[0], { size: 'mini' })}${renderTileSvg(combo[1], { size: 'mini' })}</button>`,
                      )
                      .join('')}
                  </div>
                </div>
              </div>
            `;
          }

          return `
            <div class="spa-mj-action-wrap spa-mj-action-rx ${pendingShake.rx ? 'spa-mj-shake' : ''}" data-role="reaction-bar">
              <div class="spa-mj-action-row">
                <span class="spa-mj-rx-preview">
                  ${renderTileSvg(rx.tile, { size: 'mini' })}
                  <span class="spa-mj-rx-src">${SEAT_NAMES[rx.sourceSeat]}${rx.kind === 'rob_gang' ? '补杠' : ''}</span>
                </span>
                <button type="button" class="spa-btn spa-mj-btn-pass" data-act="rx-pass">过</button>
                <div class="spa-mj-action-right">
                  ${myOpts.canChi ? `<button type="button" class="spa-btn spa-mj-btn-call" data-act="rx-chi">吃</button>` : ''}
                  ${myOpts.canPong ? `<button type="button" class="spa-btn spa-mj-btn-call" data-act="rx-pong">碰</button>` : ''}
                  ${myOpts.canMingGang ? `<button type="button" class="spa-btn spa-mj-btn-gang" data-act="rx-ming-gang">杠</button>` : ''}
                  ${myOpts.canHu ? `<button type="button" class="spa-btn spa-mj-btn-hu" data-act="rx-hu">${rx.kind === 'rob_gang' ? '抢杠胡' : '胡'}</button>` : ''}
                </div>
              </div>
            </div>
          `;
        }
      }

      // Player's turn: only pop single-row action buttons when Gang or Self-Hu is actually available
      if (state.phase === 'playing' && state.currentTurn === 0) {
        const canSelfHu = legalTurnActions.some((a) => a.type === 'SELF_HU');
        const gangActions = legalTurnActions.filter((a) => a.type === 'AN_GANG' || a.type === 'BU_GANG');
        if (!canSelfHu && gangActions.length === 0) return '';

        if (gangPickerOpen && gangActions.length > 1) {
          return `
            <div class="spa-mj-action-wrap spa-mj-action-turn spa-mj-action-picker" data-role="turn-bar">
              <div class="spa-mj-subpicker" data-role="gang-picker">
                <button type="button" class="spa-mj-picker-back" data-act="close-picker" aria-label="返回杠胡按钮">←</button>
                <span class="spa-mj-picker-lbl">选杠</span>
                <div class="spa-mj-picker-list">
                  ${gangActions
                    .map(
                      (g, idx) =>
                        `<button type="button" class="spa-mj-combo-btn" data-act="turn-gang-pick" data-gang-idx="${idx}">${renderTileSvg(g.tile, { size: 'mini' })}<span>${g.type === 'AN_GANG' ? '暗' : '补'}</span></button>`,
                    )
                    .join('')}
                </div>
              </div>
            </div>
          `;
        }

        return `
          <div class="spa-mj-action-wrap spa-mj-action-turn" data-role="turn-bar">
            <div class="spa-mj-action-row">
              <div class="spa-mj-action-right">
                ${gangActions.length > 0 ? `<button type="button" class="spa-btn spa-mj-btn-gang" data-act="turn-gang">${gangActions.length === 1 ? (gangActions[0].type === 'AN_GANG' ? '暗杠' : '补杠') : '杠'}</button>` : ''}
                ${canSelfHu ? `<button type="button" class="spa-btn spa-mj-btn-hu" data-act="self-hu">自摸胡</button>` : ''}
              </div>
            </div>
          </div>
        `;
      }

      return '';
    }

    function renderWaitPopover() {
      if (!offTurnHintText || state.phase === 'round_over') return '';
      return `
        <div class="spa-mj-pop spa-mj-wait-pop ${pendingShake.wait ? 'spa-mj-shake' : ''}" data-role="wait-bar">
          <span class="spa-mj-wait-pop-text">${escapeHtml(offTurnHintText)}</span>
          <button type="button" class="spa-mj-pop-close" data-act="close-wait" aria-label="关闭提醒">✕</button>
        </div>
      `;
    }

    function renderTopOverlays() {
      // Single-slot top-bar overlay for off-turn reminder or opponent discard stats (zero river overlap)
      const activePop = renderWaitPopover() || renderInspectPopover();
      if (!activePop) return '';
      return `
        <div class="spa-mj-top-overlays" data-role="top-overlays">
          ${activePop}
        </div>
      `;
    }

    function renderHeadOverlay(discardHintsMap, readyWaits, visibleCounts, legalTurnActions) {
      const reactionHtml =
        state.phase === 'awaiting_reaction' && state.pendingReaction
          ? renderActionBar(legalTurnActions)
          : '';
      if (reactionHtml) {
        return { overlayHtml: reactionHtml, coverFullHead: true };
      }

      const turnHtml =
        state.phase === 'playing' && state.currentTurn === 0
          ? renderActionBar(legalTurnActions)
          : '';
      const tenpaiHtml = renderTenpaiPopover(discardHintsMap, readyWaits, visibleCounts);

      if (gangPickerOpen && turnHtml) {
        return { overlayHtml: turnHtml, coverFullHead: true };
      }

      if (tenpaiHtml && turnHtml) {
        return {
          overlayHtml: `<div class="spa-mj-head-combo" data-role="head-combo">${tenpaiHtml}${turnHtml}</div>`,
          coverFullHead: true,
        };
      }

      if (tenpaiHtml) {
        return { overlayHtml: tenpaiHtml, coverFullHead: true };
      }

      if (turnHtml) {
        return { overlayHtml: turnHtml, coverFullHead: false };
      }

      return { overlayHtml: '', coverFullHead: false };
    }

    function renderPlayerSection(discardHintsMap, readyWaits, landscape, headOverlay) {
      const hand = state.hands[0];
      const isMyTurn = state.phase === 'playing' && state.currentTurn === 0;
      const isDealer = state.dealer === 0;
      const menQing = isMenQingMelds(state.melds[0]);
      const drawnIdx =
        isMyTurn && state.drawnTile !== null ? hand.lastIndexOf(state.drawnTile) : -1;

      // Always place newly drawn tile at the very end (far right / bottom-right corner).
      const displayIndices = [];
      for (let i = 0; i < hand.length; i += 1) {
        if (i !== drawnIdx) displayIndices.push(i);
      }
      if (drawnIdx >= 0) {
        displayIndices.push(drawnIdx);
      }

      // Reserve a trailing drawn-tile slot ONLY when waiting for a draw ((hand+melds)%3 === 1),
      // while keeping 8-tile hands (drawn, post-chi/pong, or settlement) single-row .spa-mj-hand-row-8.
      const totalHeldCount = hand.length + state.melds[0].length * 3;
      const waitingForDraw = state.phase !== 'round_over' && drawnIdx < 0 && totalHeldCount % 3 === 1;
      const isPortraitRow8 =
        !landscape && (displayIndices.length === 8 || (displayIndices.length === 7 && drawnIdx < 0));
      const rows =
        landscape || displayIndices.length <= 8
          ? [displayIndices]
          : [displayIndices.slice(0, 7), displayIndices.slice(7)];

      const handRowsHtml = rows
        .map((row, rowIdx) => {
          const isLastRow = rowIdx === rows.length - 1;
          const isRow8 = isLastRow && isPortraitRow8;
          const btns = row
            .map((idx, posInRow) => {
              const tileId = hand[idx];
              const isSelected = selectedTileIndex === idx;
              const isShaking = pendingShake.tileIdx === idx;
              const isDrawn = idx === drawnIdx;
              const hasDrawnGap = isDrawn && posInRow > 0;
              const isTenpaiDiscard = isMyTurn && state.settings.showTenpaiHint && discardHintsMap.has(tileId);
              return `
                <button
                  type="button"
                  class="spa-mj-hand-tile ${isSelected ? 'spa-mj-hand-selected' : ''} ${isDrawn ? 'spa-mj-hand-drawn' : ''} ${hasDrawnGap ? 'spa-mj-hand-drawn-gap' : ''} ${isShaking ? 'spa-mj-shake' : ''}"
                  data-act="tile-tap"
                  data-tile-idx="${idx}"
                  data-tile-id="${tileId}"
                  aria-pressed="${isSelected ? 'true' : 'false'}"
                  aria-label="${tileName(tileId)}${isDrawn ? '（刚摸入）' : ''}${isSelected ? '（已选中，再点打出）' : ''}"
                >
                  ${isDrawn ? '<span class="spa-mj-badge-drawn">摸</span>' : ''}
                  ${isTenpaiDiscard ? '<span class="spa-mj-badge-tenpai">听</span>' : ''}
                  ${renderTileSvg(tileId, { size: 'hand' })}
                </button>
              `;
            })
            .join('');
          const slotHtml =
            isLastRow && waitingForDraw
              ? `<span class="spa-mj-hand-tile spa-mj-hand-slot${row.length > 0 ? ' spa-mj-hand-drawn-gap' : ''}" aria-hidden="true"></span>`
              : '';
          return `<div class="spa-mj-hand-row${isRow8 ? ' spa-mj-hand-row-8' : ''}">${btns}${slotHtml}</div>`;
        })
        .join('');

      const myMeldsHtml = state.melds[0]
        .map((m) => renderMeldGroupHtml(m, { hideConcealed: false }))
        .join('');

      let tenpaiBtnHtml = '';
      if (state.settings.showTenpaiHint && state.phase !== 'round_over') {
        if (readyWaits.length > 0) {
          tenpaiBtnHtml = `<button type="button" class="spa-mj-tenpai-btn ${tenpaiPopupOpen ? 'spa-mj-tenpai-btn-on' : ''}" data-act="toggle-tenpai-pop" aria-expanded="${tenpaiPopupOpen ? 'true' : 'false'}" title="查看听口">听·${readyWaits.length}口</button>`;
        } else if (isMyTurn && discardHintsMap.size > 0) {
          tenpaiBtnHtml = `<button type="button" class="spa-mj-tenpai-btn ${tenpaiPopupOpen ? 'spa-mj-tenpai-btn-on' : ''}" data-act="toggle-tenpai-pop" aria-expanded="${tenpaiPopupOpen ? 'true' : 'false'}" title="查看可听打法">听牌</button>`;
        }
      }

      return `
        <div class="spa-mj-player-area ${isMyTurn ? 'spa-mj-player-turn' : ''}">
          <div class="spa-mj-player-head-wrap">
            <div class="spa-mj-player-head ${headOverlay.coverFullHead ? 'spa-mj-player-head-dim' : ''}">
              <div class="spa-mj-player-id">
                <span class="spa-mj-dot spa-mj-seat-0"></span>
                <strong>你</strong>
                <span class="spa-mj-wind ${isDealer ? 'spa-mj-dealer' : ''}">${isDealer ? '庄·' : ''}${seatWind(0, state.dealer)}</span>
                ${menQing ? '<span class="spa-mj-menqing">门清</span>' : ''}
                ${tenpaiBtnHtml}
              </div>
              ${landscape && myMeldsHtml ? `<div class="spa-mj-my-melds spa-mj-my-melds-inline">${myMeldsHtml}</div>` : ''}
              <div class="spa-mj-player-stats">
                <strong>${state.scores[0]}分</strong>
                <span class="spa-muted">胜${state.stats.playerWins}/${state.stats.played}</span>
              </div>
            </div>
            ${headOverlay.overlayHtml}
          </div>
          ${!landscape && myMeldsHtml ? `<div class="spa-mj-my-melds">${myMeldsHtml}</div>` : ''}
          <div class="spa-mj-hand ${rows.length === 2 ? 'spa-mj-hand-two-row' : 'spa-mj-hand-one-row'}" data-role="player-hand">
            ${handRowsHtml}
          </div>
        </div>
      `;
    }

    function render() {
      if (disposed) return;

      // Preserve settlement & container scroll positions across in-place re-renders (e.g. 2-tap reset-match)
      const bodyEl = root.parentNode;
      const prevSettleEl =
        state.phase === 'round_over' &&
        root.innerHTML?.includes?.('data-role="settlement"') &&
        typeof root.querySelector === 'function'
          ? root.querySelector('[data-role="settlement"]')
          : null;
      const savedBodyScrollTop =
        prevSettleEl && bodyEl && typeof bodyEl.scrollTop === 'number' ? bodyEl.scrollTop : null;
      const savedSettleScrollTop =
        prevSettleEl && typeof prevSettleEl.scrollTop === 'number' ? prevSettleEl.scrollTop : null;

      const isMyTurn = state.phase === 'playing' && state.currentTurn === 0;
      const legalTurnActions = isMyTurn ? getTurnLegalActions(state) : [];
      const visibleCounts = state.settings.showTenpaiHint ? buildPlayerVisibleCounts(state) : null;
      const discardHintsMap = new Map();
      let readyWaits = [];
      if (state.settings.showTenpaiHint && state.phase !== 'round_over') {
        if (isMyTurn) {
          const hints = getDiscardTenpaiHints(state.hands[0], state.melds[0], visibleCounts);
          for (const h of hints) {
            discardHintsMap.set(h.discardTile, h.waits);
          }
        } else if (state.hands[0].length + state.melds[0].length * 3 === 13) {
          readyWaits = getTenpaiWaits(state.hands[0], state.melds[0]);
        }
      }

      // Guard selectedTileIndex against out-of-range after state changes
      if (selectedTileIndex !== null && (selectedTileIndex < 0 || selectedTileIndex >= state.hands[0].length)) {
        selectedTileIndex = null;
      }

      const leftHanded = Boolean(ctx.getPrefs?.()?.leftHanded);
      const landscape = isLandscapeMode();
      if (leftHanded) root.classList?.add?.('spa-mj-left-handed');
      else root.classList?.remove?.('spa-mj-left-handed');
      if (landscape) root.classList?.add?.('spa-mj-landscape');
      else root.classList?.remove?.('spa-mj-landscape');

      const topOverlaysHtml = renderTopOverlays();
      const headOverlay = renderHeadOverlay(discardHintsMap, readyWaits, visibleCounts, legalTurnActions);

      if (landscape) {
        root.innerHTML = `
          <div class="spa-mj-ls-top spa-mj-status-wrap">
            ${renderStatusBarHtml(true)}
            ${topOverlaysHtml}
          </div>
          <div class="spa-mj-ls-middle">
            <div class="spa-mj-ls-side">${renderOpponentCard(3, { showRiver: true, reserveMeldSlot: true })}</div>
            <div class="spa-mj-ls-center">
              <div class="spa-mj-ls-rivers">
                ${renderOpponentCard(2, { showRiver: true, reserveMeldSlot: false, isLandscapeAcross: true })}
                ${renderYourRiverRowHtml()}
              </div>
              ${renderOnboardingBanner()}
            </div>
            <div class="spa-mj-ls-side">${renderOpponentCard(1, { showRiver: true, reserveMeldSlot: true })}</div>
          </div>
          ${renderPlayerSection(discardHintsMap, readyWaits, true, headOverlay)}
          ${state.phase === 'round_over' ? `<div class="spa-mj-ls-modal">${renderSettlementCard()}</div>` : ''}
          ${renderPatternGuideModal()}
        `;
      } else {
        root.innerHTML = `
          <div class="spa-mj-status-wrap">
            ${renderStatusBarHtml(false)}
            ${topOverlaysHtml}
          </div>
          ${renderOnboardingBanner()}
          ${renderOpponentsColumns()}
          ${renderYourRiverRowHtml()}
          ${state.phase === 'round_over' ? renderSettlementCard() : ''}
          ${renderPlayerSection(discardHintsMap, readyWaits, false, headOverlay)}
          ${renderPatternGuideModal()}
        `;
      }

      if (savedBodyScrollTop !== null && bodyEl) {
        bodyEl.scrollTop = savedBodyScrollTop;
      }
      if (savedSettleScrollTop !== null && typeof root.querySelector === 'function') {
        const nextSettleEl = root.querySelector('[data-role="settlement"]');
        if (nextSettleEl && typeof nextSettleEl.scrollTop === 'number') {
          nextSettleEl.scrollTop = savedSettleScrollTop;
        }
      }

      // Keep latest discard visible inside per-player scrollable rivers
      const riverEls = typeof root.querySelectorAll === 'function'
        ? [...root.querySelectorAll('.spa-mj-river')]
        : [root.querySelector('.spa-mj-river')].filter(Boolean);
      for (const riverEl of riverEls) {
        if (riverEl && typeof riverEl.scrollHeight === 'number') {
          riverEl.scrollTop = riverEl.scrollHeight;
        }
      }

      // Consume one-shot shake cues after mounting fresh DOM
      pendingShake = { rx: false, wait: false, tileIdx: null };
    }

    function onClick(ev) {
      if (guideOpen && ev.target?.dataset?.role === 'pattern-guide') {
        guideOpen = false;
        ctx.sound.play('tap');
        render();
        return;
      }
      const btn =
        ev.target.closest('button[data-act]') ||
        ev.target.closest('[data-act="inspect-seat"]');
      if (!btn || btn.disabled) return;
      const act = btn.dataset.act;
      if (act === 'inspect-seat') {
        const seat = Number(btn.dataset.seat);
        if (Number.isInteger(seat) && seat >= 1 && seat <= 3) {
          inspectedSeat = inspectedSeat === seat ? null : seat;
          offTurnHintText = '';
          ctx.sound.play('tap');
          render();
        }
        return;
      }
      if (act === 'close-inspect') {
        inspectedSeat = null;
        ctx.sound.play('tap');
        render();
        return;
      }
      if (act === 'toggle-tenpai-pop') {
        tenpaiPopupOpen = !tenpaiPopupOpen;
        if (tenpaiPopupOpen) {
          offTurnHintText = '';
        }
        ctx.sound.play('tap');
        render();
        return;
      }
      if (act === 'close-tenpai-pop') {
        tenpaiPopupOpen = false;
        selectedTileIndex = null;
        ctx.sound.play('tap');
        render();
        return;
      }
      if (act === 'close-wait') {
        offTurnHintText = '';
        ctx.sound.play('tap');
        render();
        return;
      }
      if (act === 'close-picker') {
        chiPickerOpen = false;
        gangPickerOpen = false;
        ctx.sound.play('tap');
        render();
        return;
      }
      if (act !== 'restart-round' && restartArmed) {
        restartArmed = false;
      }
      if (act !== 'reset-match' && resetArmed) {
        resetArmed = false;
      }

      if (act === 'toggle-landscape') {
        const nextVal = !isLandscapeMode();
        localLandscape = nextVal;
        if (typeof ctx.setLandscape === 'function') {
          ctx.setLandscape(nextVal);
        } else {
          ctx.storage.updatePrefs?.({ mahjongLandscape: nextVal });
        }
        persist(true);
        if (ctx.storage.isConflictLocked?.()) {
          ctx.toast?.('跨标签页冲突未解决，横屏偏好将在解决冲突后保存', 'warning');
        }
        ctx.sound.play('tap');
        render();
        return;
      }

      if (act === 'toggle-guide') {
        guideOpen = !guideOpen;
        ctx.sound.play('tap');
        render();
        if (guideOpen) {
          root.querySelector('[data-role="pattern-guide"]')?.focus?.();
        }
        return;
      }

      if (act === 'close-guide') {
        if (guideOpen) {
          guideOpen = false;
          ctx.sound.play('tap');
          render();
        }
        return;
      }

      if (act === 'dismiss-onboarding') {
        localGuideDismissed = true;
        ctx.storage.updatePrefs?.({ mahjongGuideDismissed: true });
        persist(true);
        if (ctx.storage.isConflictLocked?.()) {
          ctx.toast?.('跨标签页冲突未解决，引导偏好将在解决冲突后保存', 'warning');
        }
        ctx.sound.play('tap');
        render();
        return;
      }

      if (act === 'reopen-onboarding') {
        localGuideDismissed = false;
        ctx.storage.updatePrefs?.({ mahjongGuideDismissed: false });
        persist(true);
        guideOpen = false;
        if (ctx.storage.isConflictLocked?.()) {
          ctx.toast?.('跨标签页冲突未解决，引导偏好将在解决冲突后保存', 'warning');
        } else if (state.phase === 'round_over') {
          ctx.toast?.('已开启新手引导，下一局自动显示', 'info');
        }
        ctx.sound.play('tap');
        render();
        return;
      }

      if (act === 'cycle-speed') {
        const curIdx = AI_SPEED_ORDER.indexOf(state.settings.aiSpeed);
        const nextSpeed = AI_SPEED_ORDER[(curIdx + 1) % AI_SPEED_ORDER.length];
        ctx.sound.play('tap');
        runCommand({ type: 'UPDATE_SETTINGS', settings: { aiSpeed: nextSpeed } });
        return;
      }

      if (act === 'toggle-hint') {
        tenpaiPopupOpen = false;
        ctx.sound.play('tap');
        runCommand({ type: 'UPDATE_SETTINGS', settings: { showTenpaiHint: !state.settings.showTenpaiHint } });
        return;
      }

      if (ctx.storage?.isConflictLocked?.()) {
        ctx.toast?.('请先在上方处理多标签页存档冲突', 'warning');
        return;
      }

      if (act === 'tile-tap') {
        if (state.phase === 'round_over') return;
        const idx = Number(btn.dataset.tileIdx);
        if (!Number.isInteger(idx) || idx < 0 || idx >= state.hands[0].length) return;
        const isMyTurn = state.phase === 'playing' && state.currentTurn === 0;
        if (selectedTileIndex === idx) {
          if (isMyTurn) {
            runCommand({ type: 'DISCARD', seat: 0, tile: state.hands[0][idx] });
          } else {
            selectedTileIndex = null;
            tenpaiPopupOpen = false;
            pendingShake.tileIdx = idx;
            const hasPlayerRx =
              state.phase === 'awaiting_reaction' &&
              Boolean(state.pendingReaction?.optionsBySeat?.[0]) &&
              !state.pendingReaction?.choicesBySeat?.[0];
            if (hasPlayerRx) {
              pendingShake.rx = true;
              offTurnHintText = '';
              lastNotice = '请先选择 吃/碰/杠/胡 或点「过」';
              ctx.sound.play('mj_alert');
              ctx.toast?.('请先选择吃/碰/杠/胡，或点「过」', 'info');
            } else {
              pendingShake.wait = true;
              offTurnHintText =
                state.phase === 'awaiting_reaction'
                  ? '等待他家响应…'
                  : `还没轮到你出牌（${SEAT_NAMES[state.currentTurn]}思考中）`;
              lastNotice = offTurnHintText;
              ctx.sound.play('tap');
            }
            render();
          }
        } else {
          selectedTileIndex = idx;
          gangPickerOpen = false;
          tenpaiPopupOpen = false;
          offTurnHintText = '';
          ctx.sound.play('tap');
          render();
        }
        return;
      }

      if (act === 'confirm-discard') {
        if (state.phase !== 'playing' || state.currentTurn !== 0 || selectedTileIndex === null) return;
        const tile = state.hands[0][selectedTileIndex];
        if (tile !== undefined) {
          runCommand({ type: 'DISCARD', seat: 0, tile });
        }
        return;
      }

      if (act === 'self-hu') {
        if (state.phase !== 'playing' || state.currentTurn !== 0) return;
        if (!getTurnLegalActions(state).some((a) => a.type === 'SELF_HU')) return;
        runCommand({ type: 'SELF_HU', seat: 0 });
        return;
      }

      if (act === 'turn-gang') {
        if (state.phase !== 'playing' || state.currentTurn !== 0) return;
        const gangs = getTurnLegalActions(state).filter((a) => a.type === 'AN_GANG' || a.type === 'BU_GANG');
        if (gangs.length === 1) {
          runCommand(gangs[0]);
        } else if (gangs.length > 1) {
          gangPickerOpen = !gangPickerOpen;
          ctx.sound.play('tap');
          render();
        }
        return;
      }

      if (act === 'turn-gang-pick') {
        if (state.phase !== 'playing' || state.currentTurn !== 0) return;
        const gIdx = Number(btn.dataset.gangIdx);
        const gangs = getTurnLegalActions(state).filter((a) => a.type === 'AN_GANG' || a.type === 'BU_GANG');
        if (gangs[gIdx]) {
          runCommand(gangs[gIdx]);
        }
        return;
      }

      if (act.startsWith('rx-')) {
        if (state.phase !== 'awaiting_reaction' || !state.pendingReaction) return;
        const myOpts = state.pendingReaction.optionsBySeat?.[0];
        if (!myOpts || state.pendingReaction.choicesBySeat?.[0]) return;

        if (act === 'rx-pass') {
          runCommand({ type: 'REACT', seat: 0, action: 'pass' });
        } else if (act === 'rx-hu' && myOpts.canHu) {
          runCommand({ type: 'REACT', seat: 0, action: 'hu' });
        } else if (act === 'rx-pong' && myOpts.canPong) {
          runCommand({ type: 'REACT', seat: 0, action: 'pong' });
        } else if (act === 'rx-ming-gang' && myOpts.canMingGang) {
          runCommand({ type: 'REACT', seat: 0, action: 'ming_gang' });
        } else if (act === 'rx-chi' && myOpts.canChi && myOpts.chiCombos?.length) {
          if (myOpts.chiCombos.length === 1) {
            runCommand({ type: 'REACT', seat: 0, action: 'chi', combo: myOpts.chiCombos[0] });
          } else {
            chiPickerOpen = !chiPickerOpen;
            ctx.sound.play('tap');
            render();
          }
        } else if (act === 'rx-chi-combo' && myOpts.canChi) {
          const cIdx = Number(btn.dataset.comboIdx);
          if (myOpts.chiCombos?.[cIdx]) {
            runCommand({ type: 'REACT', seat: 0, action: 'chi', combo: myOpts.chiCombos[cIdx] });
          }
        }
        return;
      }

      if (act === 'restart-round') {
        if (state.phase === 'round_over') return;
        if (!restartArmed) {
          restartArmed = true;
          ctx.sound.play('tap');
          render();
          return;
        }
        runCommand({ type: 'RESTART_ROUND' });
        return;
      }

      if (act === 'next-round') {
        if (state.phase === 'round_over') {
          runCommand({ type: 'START_NEXT_ROUND' });
        }
        return;
      }

      if (act === 'reset-match') {
        if (state.phase !== 'round_over') return;
        if (!resetArmed) {
          resetArmed = true;
          ctx.sound.play('tap');
          render();
          return;
        }
        runCommand({ type: 'RESET_MATCH' });
      }
    }

    function onKeyDown(ev) {
      if (ev?.key !== 'Escape') return;
      if (guideOpen) {
        ev.stopImmediatePropagation?.();
        ev.stopPropagation?.();
        guideOpen = false;
        ctx.sound.play('tap');
        render();
      } else if (
        tenpaiPopupOpen ||
        inspectedSeat !== null ||
        offTurnHintText ||
        chiPickerOpen ||
        gangPickerOpen ||
        selectedTileIndex !== null
      ) {
        ev.stopImmediatePropagation?.();
        ev.stopPropagation?.();
        tenpaiPopupOpen = false;
        inspectedSeat = null;
        offTurnHintText = '';
        chiPickerOpen = false;
        gangPickerOpen = false;
        selectedTileIndex = null;
        ctx.sound.play('tap');
        render();
      }
    }

    root.addEventListener('click', onClick);
    globalThis.document?.addEventListener?.('keydown', onKeyDown, true);
    render();
    driveLoop();

    return {
      flush() {
        persist(true);
      },
      pause() {
        if (resetArmed || restartArmed) {
          resetArmed = false;
          restartArmed = false;
          render();
        }
        persist(true);
      },
      resume() {
        driveLoop();
      },
      onPrefsChange() {
        restartArmed = false;
        resetArmed = false;
        persist(true);
        render();
      },
      unmount(opts) {
        disposed = true;
        if (!opts?.skipPersist) {
          persist(true);
        }
        clearAllTimers();
        root.removeEventListener('click', onClick);
        globalThis.document?.removeEventListener?.('keydown', onKeyDown, true);
        root.remove();
      },
    };
  },
};
