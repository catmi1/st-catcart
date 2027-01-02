/**
 * Texas Hold'em presentation layer (pure HTML string rendering, zero external assets).
 * Styled to match the CatCart / Mahjong cartridge aesthetic across all 3 themes.
 */

const query = new URL(import.meta.url).search;
const { renderResult } = await import(new URL(`../../shell/result.js${query}`, import.meta.url).href);
const { iconSvg } = await import(
  new URL(`../../shell/icons.js${query}`, import.meta.url).href
);
const {
  SUITS,
  MODES,
  HAND_CATEGORIES,
  cardSuit,
  cardRank,
  rankLabel,
  makeCard,
  evaluateBestHand,
  getLegalActions,
  getBeginnerAdvice,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

export const AI_SPEED_LABELS = Object.freeze({
  fast: '快',
  normal: '中',
  slow: '慢',
});

const PHASE_LABELS = Object.freeze({
  preflop: '翻牌前',
  flop: '翻牌',
  turn: '转牌',
  river: '河牌',
  showdown: '摊牌',
  hand_over: '结算',
});

const SUIT_SVG_PATHS = Object.freeze([
  // 0: Spade ♠
  '<path d="M12 2.5C9.5 6.8 4 10.2 4 14.3a4.3 4.3 0 0 0 7.1 3.2c-.3 1.7-1.1 3.2-2.4 4h6.6c-1.3-.8-2.1-2.3-2.4-4A4.3 4.3 0 0 0 20 14.3c0-4.1-5.5-7.5-8-11.8Z" fill="currentColor"/>',
  // 1: Heart ♥
  '<path d="M12 20.6S3.6 15.1 3.6 9.1A4.6 4.6 0 0 1 12 6.4a4.6 4.6 0 0 1 8.4 2.7c0 6-8.4 11.5-8.4 11.5Z" fill="currentColor"/>',
  // 2: Club ♣
  '<path d="M12 3a3.7 3.7 0 0 0-3.2 5.6 3.7 3.7 0 1 0 1.4 6.5c-.2 2-1 3.8-2.2 4.9h8c-1.2-1.1-2-2.9-2.2-4.9a3.7 3.7 0 1 0 1.4-6.5A3.7 3.7 0 0 0 12 3Z" fill="currentColor"/>',
  // 3: Diamond ♦
  '<path d="M12 2.6 19.6 12 12 21.4 4.4 12 12 2.6Z" fill="currentColor"/>',
]);

// 10 visual 5-card examples for the hand-rankings guide tab
const HAND_EXAMPLES = Object.freeze({
  royal_flush: [makeCard(0, 14), makeCard(0, 13), makeCard(0, 12), makeCard(0, 11), makeCard(0, 10)],
  straight_flush: [makeCard(1, 9), makeCard(1, 8), makeCard(1, 7), makeCard(1, 6), makeCard(1, 5)],
  four_of_a_kind: [makeCard(0, 14), makeCard(1, 14), makeCard(2, 14), makeCard(3, 14), makeCard(0, 13)],
  full_house: [makeCard(0, 13), makeCard(1, 13), makeCard(2, 13), makeCard(1, 9), makeCard(3, 9)],
  flush: [makeCard(2, 14), makeCard(2, 11), makeCard(2, 9), makeCard(2, 6), makeCard(2, 3)],
  straight: [makeCard(0, 9), makeCard(1, 8), makeCard(2, 7), makeCard(3, 6), makeCard(0, 5)],
  three_of_a_kind: [makeCard(0, 12), makeCard(1, 12), makeCard(3, 12), makeCard(0, 14), makeCard(2, 7)],
  two_pair: [makeCard(0, 13), makeCard(1, 13), makeCard(2, 9), makeCard(3, 9), makeCard(0, 14)],
  one_pair: [makeCard(0, 11), makeCard(1, 11), makeCard(2, 14), makeCard(3, 8), makeCard(0, 4)],
  high_card: [makeCard(0, 14), makeCard(1, 12), makeCard(2, 9), makeCard(3, 6), makeCard(0, 2)],
});

export function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function suitSvg(suit, className = 'spa-th-suit-svg') {
  return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true">${SUIT_SVG_PATHS[suit] || ''}</svg>`;
}

export function renderCardHtml(card, { size = 'board', isBest = false } = {}) {
  const suit = cardSuit(card);
  const rank = rankLabel(cardRank(card));
  const isRed = suit === 1 || suit === 3;
  const colorClass = isRed ? 'spa-th-card-red' : 'spa-th-card-black';
  const bestClass = isBest ? 'spa-th-card-best' : '';
  return `
    <div class="spa-th-card spa-th-card-${size} ${colorClass} ${bestClass}" data-card="${card}" aria-label="${SUITS[suit]}${rank}${isBest ? '（成牌）' : ''}">
      <div class="spa-th-card-corner">
        <span class="spa-th-card-rank">${rank}</span>
        ${suitSvg(suit, 'spa-th-card-suit-sm')}
      </div>
      <div class="spa-th-card-center">${suitSvg(suit, 'spa-th-card-suit-lg')}</div>
      ${isBest ? '<span class="spa-th-best-badge">成牌</span>' : ''}
    </div>
  `;
}

function renderCardBackHtml(size = 'opp') {
  return `<div class="spa-th-card-back spa-th-card-back-${size}" aria-hidden="true"><span class="spa-th-card-back-inner"></span></div>`;
}

function formatLastAction(lastAction) {
  if (!lastAction) return '等待中';
  if (lastAction === 'fold') return '弃牌';
  if (lastAction === 'check') return '过牌';
  if (lastAction === 'allin') return '全下';
  if (lastAction === 'out') return '已出局';
  if (lastAction.startsWith('sb:')) return `小盲 ${lastAction.slice(3)}`;
  if (lastAction.startsWith('bb:')) return `大盲 ${lastAction.slice(3)}`;
  if (lastAction.startsWith('call:')) return `跟注 ${lastAction.slice(5)}`;
  if (lastAction.startsWith('raise:')) return `加注 ${lastAction.slice(6)}`;
  return lastAction;
}

export function computeRaisePresets(state) {
  const legal = getLegalActions(state, 0);
  const raiseAct = legal.find((a) => a.action === 'raise');
  const allinAct = legal.find((a) => a.action === 'allin');
  const player = state.players?.[0];
  if (!player) return null;

  if (!raiseAct && !allinAct) return null;

  const maxBet = player.streetBet + player.chips;
  if (!raiseAct && allinAct) {
    return {
      canRaise: false,
      canAllinOnly: true,
      min: maxBet,
      half: maxBet,
      pot: maxBet,
      allin: maxBet,
    };
  }

  const min = raiseAct.minRaiseTo;
  const max = raiseAct.maxRaiseTo;
  const clamp = (val) => Math.max(min, Math.min(max, Math.round(val)));
  const toCall = Math.max(0, state.currentBet - player.streetBet);
  const potAfterCall = state.pot + toCall;
  const half = clamp(state.currentBet + Math.max(state.bigBlind, Math.floor(potAfterCall * 0.5)));
  const pot = clamp(state.currentBet + Math.max(state.bigBlind, potAfterCall));

  return {
    canRaise: true,
    canAllinOnly: false,
    min,
    half,
    pot,
    allin: max,
  };
}

function resolveSelectedRaiseAmount(presets, selectedPreset) {
  if (!presets) return 0;
  if (selectedPreset === 'half') return presets.half;
  if (selectedPreset === 'pot') return presets.pot;
  if (selectedPreset === 'allin') return presets.allin;
  return presets.min;
}

function renderStatusDock(state, ui) {
  const modeMeta = MODES[state.mode] || MODES.standard;
  const adviceOn = Boolean(state.settings.showAdvice);
  const speedLabel = AI_SPEED_LABELS[state.settings.aiSpeed] || '中';

  return `
    <div class="spa-th-dock">
      <div class="spa-th-status-pills">
        <button type="button" class="spa-th-mode-pill" data-act="open-mode-modal" data-role="mode-pill" aria-haspopup="dialog" title="切换玩法模式">
          ${escapeHtml(modeMeta.shortName)}
        </button>
        <span class="spa-th-chip" data-role="blinds-chip" title="盲注 ${state.smallBlind}/${state.bigBlind} · 第${state.handNo}局"><strong>${state.smallBlind}/${state.bigBlind}</strong><span class="spa-th-hand-no">·第${state.handNo}局</span></span>
        <button type="button" class="spa-th-mini-btn ${ui.restartArmed ? 'spa-th-mini-btn-warn' : ''}" data-act="restart" title="重新开始本桌牌局">
          ${ui.restartArmed ? '确认?' : '重开'}
        </button>
        <button type="button" class="spa-th-mini-btn ${ui.guideOpen ? 'spa-th-mini-btn-on' : ''}" data-act="open-tutorial" aria-expanded="${ui.guideOpen ? 'true' : 'false'}" title="新手教程与牌型大小表">
          教程
        </button>
        <button type="button" class="spa-th-mini-btn" data-act="cycle-speed" title="切换电脑行动速度">
          速:${speedLabel}
        </button>
        <button type="button" class="spa-th-mini-btn ${adviceOn ? 'spa-th-mini-btn-on' : ''}" data-act="toggle-advice" aria-pressed="${adviceOn ? 'true' : 'false'}" title="开关实时新手参谋提示">
          参谋:${adviceOn ? '开' : '关'}
        </button>
      </div>
    </div>
  `;
}

function renderSeatRoleBadges(state, seat) {
  const badges = [];
  if (state.dealer === seat) {
    badges.push('<span class="spa-th-role-badge spa-th-role-dealer" title="庄位 (Dealer)">D</span>');
  }
  if (state.sbSeat === seat) {
    badges.push('<span class="spa-th-role-badge spa-th-role-sb" title="小盲注">SB</span>');
  }
  if (state.bbSeat === seat) {
    badges.push('<span class="spa-th-role-badge spa-th-role-bb" title="大盲注">BB</span>');
  }
  return badges.join('');
}

function renderOpponentCard(state, p, bestSet) {
  const isTurn = state.phase !== 'hand_over' && state.currentTurn === p.seat;
  const revealed = state.phase === 'hand_over' && (state.showdown?.revealedSeats || []).includes(p.seat);
  const isWinner = state.phase === 'hand_over' && (state.showdown?.winners || []).includes(p.seat);
  const actionText = formatLastAction(p.lastAction);
  const stateClass = [
    'spa-th-opp',
    isTurn ? 'spa-th-opp-active' : '',
    p.folded ? 'spa-th-opp-folded' : '',
    p.eliminated ? 'spa-th-opp-out' : '',
    isWinner ? 'spa-th-opp-winner' : '',
  ]
    .filter(Boolean)
    .join(' ');

  let cardsHtml = '';
  if (p.eliminated) {
    cardsHtml = '<span class="spa-th-opp-out-tag">筹码耗尽</span>';
  } else if (revealed && p.holeCards.length === 2) {
    cardsHtml = p.holeCards
      .map((c) => renderCardHtml(c, { size: 'opp', isBest: isWinner && bestSet.has(c) }))
      .join('');
  } else if (p.holeCards.length === 2 && !p.folded) {
    cardsHtml = `${renderCardBackHtml('opp')}${renderCardBackHtml('opp')}`;
  } else {
    cardsHtml = '<span class="spa-th-opp-folded-tag">已弃牌</span>';
  }

  return `
    <div class="${stateClass}" data-seat="${p.seat}">
      <div class="spa-th-opp-head">
        <span class="spa-th-dot spa-th-seat-${p.colorSlot}"></span>
        <span class="spa-th-opp-name">${escapeHtml(p.name)}</span>
        <span class="spa-th-opp-badges">${renderSeatRoleBadges(state, p.seat)}</span>
      </div>
      <div class="spa-th-opp-meta">
        <span class="spa-th-opp-chips">${p.chips}</span>
        <span class="spa-th-opp-act ${p.allIn ? 'spa-th-act-allin' : ''}">${escapeHtml(actionText)}</span>
      </div>
      <div class="spa-th-opp-cards">${cardsHtml}</div>
    </div>
  `;
}

function renderOpponentsZone(state, winnerBestSet) {
  const opps = state.players.slice(1);
  const gridClass = opps.length === 1 ? 'spa-th-opponents-1' : 'spa-th-opponents-3';
  return `
    <div class="spa-th-opponents ${gridClass}" data-role="opponents">
      ${opps.map((p) => renderOpponentCard(state, p, winnerBestSet)).join('')}
    </div>
  `;
}

function renderBoardWell(state, myBestSet, advice) {
  const phaseLabel = PHASE_LABELS[state.phase] || state.phase;
  const displayPot =
    state.phase === 'hand_over'
      ? (state.showdown?.totalPot ?? 0)
      : state.pot;
  const sidePotsHtml =
    state.phase === 'hand_over' && (state.showdown?.pots?.length || 0) > 1
      ? `<span class="spa-th-side-pots">${state.showdown.pots.map((pt) => `${escapeHtml(pt.name)} ${pt.amount}`).join(' · ')}</span>`
      : '';

  const slotLabels = ['翻牌', '翻牌', '翻牌', '转牌', '河牌'];
  const boardHtml = slotLabels
    .map((label, idx) => {
      const card = state.communityCards[idx];
      if (Number.isInteger(card)) {
        return renderCardHtml(card, { size: 'board', isBest: myBestSet.has(card) });
      }
      return `<div class="spa-th-board-slot" aria-label="未翻开${label}"><span>${label}</span></div>`;
    })
    .join('');

  const tutorialTipHtml =
    state.mode === 'tutorial' && advice?.streetTip
      ? `<div class="spa-th-tutorial-street" data-role="tutorial-street">${escapeHtml(advice.streetTip)}</div>`
      : '';

  return `
    <div class="spa-th-table" data-role="table-well">
      <div class="spa-th-pot-bar">
        <span class="spa-th-phase-badge">${escapeHtml(phaseLabel)}</span>
        <span class="spa-th-pot-val" data-role="pot-value">底池 <strong>${displayPot}</strong></span>
        ${state.currentBet > 0 && state.phase !== 'hand_over' ? `<span class="spa-th-cur-bet">当前注 ${state.currentBet}</span>` : ''}
        ${sidePotsHtml}
      </div>
      ${tutorialTipHtml}
      <div class="spa-th-board" data-role="community-cards">
        ${boardHtml}
      </div>
    </div>
  `;
}

function renderAdvisorStrip(state, advice) {
  if (!state.settings.showAdvice || !advice) return '';
  // Suppress redundant "click next hand to deal" filler after routine hands settle
  if ((state.phase === 'hand_over' || state.phase === 'showdown') && !state.playerBusted && !state.tableChampion) {
    return '';
  }
  return `
    <div class="spa-th-advisor" data-role="beginner-advisor">
      <div class="spa-th-advisor-top">
        <span class="spa-th-advisor-tag">参谋</span>
        <strong class="spa-th-advisor-hand">${escapeHtml(advice.handLabel)}</strong>
        ${advice.drawText ? `<span class="spa-th-advisor-draw">${escapeHtml(advice.drawText)}</span>` : ''}
      </div>
      <div class="spa-th-advisor-reason">${escapeHtml(advice.reason)}</div>
    </div>
  `;
}

function renderPlayerArea(state, myBestSet) {
  const me = state.players[0];
  const isMyTurn = state.phase !== 'hand_over' && state.currentTurn === 0;
  const toCall = Math.max(0, state.currentBet - me.streetBet);

  const cardsHtml =
    me.holeCards.length === 2
      ? me.holeCards.map((c) => renderCardHtml(c, { size: 'hole', isBest: myBestSet.has(c) })).join('')
      : '<div class="spa-th-empty-hand">等待发牌</div>';

  return `
    <div class="spa-th-player ${isMyTurn ? 'spa-th-player-turn' : ''} ${me.folded ? 'spa-th-player-folded' : ''}" data-role="player-area">
      <div class="spa-th-player-head">
        <div class="spa-th-player-id">
          <span class="spa-th-dot spa-th-seat-0"></span>
          <strong>你</strong>
          ${renderSeatRoleBadges(state, 0)}
          ${me.folded ? '<span class="spa-th-status-chip spa-th-chip-fold">已弃牌</span>' : ''}
          ${me.allIn ? '<span class="spa-th-status-chip spa-th-chip-allin">全下</span>' : ''}
        </div>
        <div class="spa-th-player-stats">
          <span class="spa-th-my-chips" data-role="my-chips">筹码 <strong>${me.chips}</strong></span>
          ${me.streetBet > 0 ? `<span class="spa-th-my-bet">已投 ${me.streetBet}</span>` : ''}
          ${toCall > 0 && isMyTurn ? `<span class="spa-th-to-call">需补 ${Math.min(toCall, me.chips)}</span>` : ''}
        </div>
      </div>
      <div class="spa-th-hole-cards" data-role="my-cards">
        ${cardsHtml}
      </div>
    </div>
  `;
}

function renderActionDock(state, ui, advice) {
  if (state.phase === 'hand_over') {
    return renderSettlementCard(state, ui);
  }

  if (state.currentTurn !== 0) {
    const actor = state.players[state.currentTurn];
    return `
      <div class="spa-th-action-dock spa-th-wait-dock" data-role="action-dock">
        <span class="spa-th-wait-text">等待 <strong>${escapeHtml(actor?.name || '对手')}</strong> 思考行动…</span>
      </div>
    `;
  }

  const legal = getLegalActions(state, 0);
  const checkAct = legal.find((a) => a.action === 'check');
  const callAct = legal.find((a) => a.action === 'call');
  const raiseAct = legal.find((a) => a.action === 'raise');
  const allinAct = legal.find((a) => a.action === 'allin');
  const presets = computeRaisePresets(state);
  const rec = state.settings.showAdvice ? advice?.recommendedAction : null;
  const recBadge = (kind) => (rec === kind ? '<span class="spa-th-rec-badge">荐</span>' : '');

  let raiseBarHtml = '';
  if (presets && presets.canRaise) {
    const chips = [
      { id: 'min', label: '最小加注', val: presets.min },
      { id: 'half', label: '半池', val: presets.half },
      { id: 'pot', label: '满池', val: presets.pot },
      { id: 'allin', label: '全下', val: presets.allin },
    ];
    raiseBarHtml = `
      <div class="spa-th-preset-row" data-role="raise-presets">
        ${chips
          .map(
            (c) => `
              <button type="button" class="spa-th-preset-btn ${ui.raisePreset === c.id ? 'spa-th-preset-on' : ''}" data-act="preset-raise" data-preset="${c.id}">
                ${escapeHtml(c.label)} <span>${c.val}</span>
              </button>
            `,
          )
          .join('')}
      </div>
    `;
  }

  const isCallAllinOnly = Boolean(callAct && !raiseAct && allinAct && callAct.amount >= state.players[0].chips);
  const middleBtn = checkAct
    ? `<button type="button" class="spa-th-act-btn spa-th-act-check ${rec === 'check' ? 'spa-th-act-rec' : ''}" data-act="action-check">过牌${recBadge('check')}</button>`
    : callAct && !isCallAllinOnly
      ? `<button type="button" class="spa-th-act-btn spa-th-act-call ${rec === 'call' ? 'spa-th-act-rec' : ''}" data-act="action-call">跟注 ${callAct.amount}${recBadge('call')}</button>`
      : '';

  let rightBtn = '';
  if (raiseAct) {
    const targetAmt = resolveSelectedRaiseAmount(presets, ui.raisePreset);
    const isAllinTarget = targetAmt >= state.players[0].streetBet + state.players[0].chips;
    const label = isAllinTarget ? `全下 ${state.players[0].chips}` : `加注到 ${targetAmt}`;
    rightBtn = `<button type="button" class="spa-th-act-btn spa-th-act-raise ${rec === 'raise' ? 'spa-th-act-rec' : ''}" data-act="action-raise">${label}${recBadge('raise')}</button>`;
  } else if (isCallAllinOnly) {
    rightBtn = `<button type="button" class="spa-th-act-btn spa-th-act-raise ${rec === 'call' || rec === 'raise' ? 'spa-th-act-rec' : ''}" data-act="action-call">全下跟注 ${callAct.amount}${recBadge(rec === 'call' ? 'call' : 'raise')}</button>`;
  } else if (allinAct) {
    rightBtn = `<button type="button" class="spa-th-act-btn spa-th-act-raise ${rec === 'raise' ? 'spa-th-act-rec' : ''}" data-act="action-allin">全下 ${allinAct.amount}${recBadge('raise')}</button>`;
  }

  return `
    <div class="spa-th-action-dock" data-role="action-dock">
      ${raiseBarHtml}
      <div class="spa-th-act-row${isCallAllinOnly ? ' spa-th-act-row-2' : ''}">
        <button type="button" class="spa-th-act-btn spa-th-act-fold ${rec === 'fold' ? 'spa-th-act-rec' : ''}" data-act="action-fold">弃牌${recBadge('fold')}</button>
        ${middleBtn}
        ${rightBtn}
      </div>
    </div>
  `;
}

function renderSettlementCard(state, ui) {
  const sd = state.showdown;
  if (!sd) return '';

  const winnerNames = sd.winners.map((s) => state.players[s]?.name || `座${s}`).join('、');
  const mainWinnerSeat = sd.winners[0];
  const winEval = mainWinnerSeat !== undefined ? sd.evaluations?.[mainWinnerSeat] : null;

  let title = '';
  if (state.tableChampion) {
    title = '整桌夺冠 · 你赢光了所有对手！';
  } else if (state.playerBusted) {
    title = `${escapeHtml(winnerNames)} 赢下底池 · 你的筹码已归零`;
  } else if (sd.winByFold) {
    title = `${escapeHtml(winnerNames)} 收下底池（其余弃牌）`;
  } else {
    title = `${escapeHtml(winnerNames)} 获胜 · ${escapeHtml(winEval?.name || '摊牌胜出')}`;
  }

  const potsHtml =
    sd.pots && sd.pots.length > 1
      ? `<div class="spa-th-settle-pots">${sd.pots
          .map((pt) => {
            const wNames = pt.winners.map((s) => state.players[s]?.name).join('/');
            return `<span>${escapeHtml(pt.name)} ${pt.amount} → ${escapeHtml(wNames)}</span>`;
          })
          .join('')}</div>`
      : '';

  const rowsHtml = state.players
    .filter((p) => !p.eliminated || sd.deltas[p.seat] !== 0 || p.handBet > 0)
    .map((p) => {
      const delta = sd.deltas[p.seat] || 0;
      const deltaText = delta > 0 ? `+${delta}` : String(delta);
      const deltaCls = delta > 0 ? 'spa-th-delta-pos' : delta < 0 ? 'spa-th-delta-neg' : 'spa-th-delta-zero';
      const evalInfo = sd.evaluations?.[p.seat];
      const revealed = sd.revealedSeats?.includes(p.seat);
      const miniCards = revealed && p.holeCards.length === 2
        ? `<span class="spa-th-settle-cards">${p.holeCards.map((c) => renderCardHtml(c, { size: 'mini' })).join('')}</span>`
        : '<span class="spa-th-settle-cards is-empty" aria-hidden="true">—</span>';
      return `
        <div class="spa-th-settle-row ${sd.winners.includes(p.seat) ? 'spa-th-settle-row-win' : ''}">
          <span class="spa-th-settle-who"><span class="spa-th-dot spa-th-seat-${p.colorSlot}"></span>${escapeHtml(p.name)}</span>
          ${miniCards}
          <span class="spa-th-settle-hand">${escapeHtml(evalInfo ? evalInfo.name : p.folded ? '已弃牌' : '')}</span>
          <strong class="spa-th-settle-delta ${deltaCls}">${deltaText}</strong>
        </div>
      `;
    })
    .join('');

  const primary = state.playerBusted
    ? ['rebuy', '免费补充 1000 筹码']
    : state.tableChampion ? ['new-table', '开启新赛桌'] : ['next-hand', '下一局'];
  const net = sd.deltas[0] || 0;
  const outcome = state.playerBusted ? 'lost' : state.tableChampion || net > 0 ? 'won' : net < 0 ? 'lost' : 'push';
  const isTerminal = Boolean(state.playerBusted || state.tableChampion);
  const showModal = isTerminal ? !ui.resultHidden : Boolean(ui.resultOpen);

  if (!showModal) {
    const netText = net > 0 ? `+${net}` : net < 0 ? String(net) : '0';
    const toneClass = outcome === 'won' ? 'is-won' : outcome === 'lost' ? 'is-lost' : 'is-push';
    return `
      <div class="spa-th-action-dock spa-th-handover-dock" data-role="settlement-card">
        <div class="spa-th-handover-summary ${toneClass}">
          <span class="spa-th-handover-title">${title}</span>
          <strong class="spa-th-handover-net">${netText}</strong>
        </div>
        <div class="spa-th-handover-row">
          <button type="button" class="spa-th-act-btn spa-th-act-fold" data-act="show-result">查看结算</button>
          <button type="button" class="spa-th-act-btn spa-th-act-raise" data-act="${primary[0]}">${primary[1]}</button>
        </div>
      </div>
    `;
  }

  return renderResult({
    collapsed: false,
    role: 'settlement-card',
    outcome,
    icon: outcome === 'won' ? 'trophy' : 'replay',
    title,
    summary: `总底池 ${sd.totalPot} · 本局净额 ${net > 0 ? '+' : ''}${net}`,
    details: `${potsHtml}<div class="spa-th-settle-list">${rowsHtml}</div>`,
    actions: [primary, ['view-board', '查看牌桌']],
  });
}

function renderTutorialTabHtml(state, ui) {
  const steps = [
    {
      n: '1',
      title: '看 2 张底牌决定玩不玩',
      text: '开局每人发 2 张只有自己看得见的底牌。大对子（AA/KK）或同花大牌可以加注；太小的杂色牌直接弃牌不亏。',
    },
    {
      n: '2',
      title: '搭配 5 张公共牌凑最大 5 张',
      text: '牌桌中间会分 3 轮翻出 5 张公共牌（翻牌 3 张 → 转牌 1 张 → 河牌 1 张）。从手牌 2 张 + 公共 5 张中任意挑 5 张拼最大牌型。',
    },
    {
      n: '3',
      title: '逼退对手或摊牌比大小赢底池',
      text: '每轮下注中让别人全弃牌就能直接收走底池；走到最后则亮牌比大小，牌型最大者赢走筹码。',
    },
  ];

  const actions = [
    { name: '过牌 (Check)', desc: '当前没人加注时，不掏筹码免费看下一张牌。' },
    { name: '跟注 (Call)', desc: '补齐和当前最高注一样的筹码，继续留在牌局里。' },
    { name: '加注 (Raise)', desc: '觉得自己牌很强（或想施压）时提高下注额。' },
    { name: '弃牌 (Fold)', desc: '觉得赢面太小，放弃已投筹码直接退出这一局。' },
  ];

  const pitfalls = [
    '不要每手牌都跟注：烂牌早点弃牌，把筹码留给好牌。',
    '看到同花/顺子差 1 张（听牌）时，若别人下重注别盲目硬追。',
    '有人全下（All-in）而筹码不同时会自动拆出「边池」，只比各自有份参与的池。',
  ];

  return `
    <div class="spa-th-tutorial-lead">
      零基础也能一分钟上手：德州扑克比的是「手牌 2 张 + 公共 5 张」能凑出的最大 5 张牌型。
    </div>
    <section class="spa-th-guide-box" data-role="tutorial-steps">
      <div class="spa-th-guide-sec-title">3 步上手</div>
      <div class="spa-th-tutorial-steps">
        ${steps
          .map(
            (s) => `
              <div class="spa-th-tutorial-step" data-tutorial-step="${s.n}">
                <span class="spa-th-tutorial-step-n">${s.n}</span>
                <div class="spa-th-tutorial-step-main">
                  <strong>${escapeHtml(s.title)}</strong>
                  <span>${escapeHtml(s.text)}</span>
                </div>
              </div>
            `,
          )
          .join('')}
      </div>
    </section>
    <section class="spa-th-guide-box" data-role="tutorial-actions">
      <div class="spa-th-guide-sec-title">4 个动作人话速懂</div>
      <div class="spa-th-tutorial-actions">
        ${actions
          .map(
            (a) => `
              <div class="spa-th-tutorial-act-row">
                <strong>${escapeHtml(a.name)}</strong>
                <span>${escapeHtml(a.desc)}</span>
              </div>
            `,
          )
          .join('')}
      </div>
    </section>
    <section class="spa-th-guide-box" data-role="tutorial-pitfalls">
      <div class="spa-th-guide-sec-title">新手避坑</div>
      <div class="spa-th-tutorial-pitfalls">
        ${pitfalls
          .map(
            (tip, idx) => `
              <div class="spa-th-tutorial-pitfall">
                <span class="spa-th-tutorial-pitfall-n">${idx + 1}</span>
                <span>${escapeHtml(tip)}</span>
              </div>
            `,
          )
          .join('')}
      </div>
    </section>
    ${state.mode !== 'tutorial'
      ? `
        <div class="spa-th-tutorial-entry">
          <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-act="enter-tutorial">${ui.modeArmed === 'tutorial' ? '确认放弃本手，切入引导局？' : '切入新手引导局（带全程解说）'}</button>
        </div>
      `
      : ''}
  `;
}

function renderHandsTabHtml() {
  return `
    <section class="spa-th-guide-box" data-role="hands-table">
      <div class="spa-th-guide-sec-title">牌型大小表（从大到小 · 1 最大，10 最小）</div>
      <div class="spa-th-hands-list">
        ${HAND_CATEGORIES.map((item, idx) => {
          const cards = HAND_EXAMPLES[item.id] || [];
          return `
            <div class="spa-th-hand-rank-row" data-hand-id="${item.id}">
              <div class="spa-th-hand-rank-head">
                <span class="spa-th-tutorial-step-n">${idx + 1}</span>
                <strong>${escapeHtml(item.name)}</strong>
                <span class="spa-th-hand-rank-desc">${escapeHtml(item.summary)}</span>
              </div>
              <div class="spa-th-hand-rank-cards" role="img" aria-label="${escapeHtml(item.name)}牌例">
                ${cards.map((c) => renderCardHtml(c, { size: 'mini' })).join('')}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </section>
  `;
}

function renderGuideModal(state, ui) {
  if (!ui.guideOpen) return '';
  const activeTab = ui.guideTab === 'hands' ? 'hands' : 'tutorial';
  const title = activeTab === 'hands' ? '德州扑克 · 牌型大小表' : '德州扑克 · 新手教程';

  return `
    <div class="spa-th-guide-overlay" data-role="guide-modal" role="dialog" aria-modal="true" aria-label="${title}" tabindex="-1">
      <div class="spa-th-guide-sheet">
        <div class="spa-th-guide-head">
          <strong>${title}</strong>
          <button type="button" class="spa-icon-btn" data-act="close-guide" aria-label="关闭弹窗">${iconSvg('close', { size: 16, strokeWidth: 2 })}</button>
        </div>
        <div class="spa-th-guide-tabs" role="tablist" aria-label="新手教程与牌型大小表">
          <button type="button" role="tab" class="spa-th-guide-tab ${activeTab === 'tutorial' ? 'spa-th-guide-tab-on' : ''}" data-act="switch-guide-tab" data-tab="tutorial" aria-selected="${activeTab === 'tutorial' ? 'true' : 'false'}">3步上手</button>
          <button type="button" role="tab" class="spa-th-guide-tab ${activeTab === 'hands' ? 'spa-th-guide-tab-on' : ''}" data-act="switch-guide-tab" data-tab="hands" aria-selected="${activeTab === 'hands' ? 'true' : 'false'}">牌型大小表</button>
        </div>
        <div class="spa-th-guide-body" data-guide-tab-body="${activeTab}">
          ${activeTab === 'hands' ? renderHandsTabHtml() : renderTutorialTabHtml(state, ui)}
        </div>
        <div class="spa-th-guide-foot">
          <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-act="close-guide">知道了，开始打牌</button>
        </div>
      </div>
    </div>
  `;
}

function renderModeModal(state, ui) {
  if (!ui.modeModalOpen) return '';
  const list = [MODES.standard, MODES.headsup, MODES.tutorial];
  return `
    <div class="spa-th-mode-overlay" data-role="mode-modal" role="dialog" aria-modal="true" aria-label="选择牌桌模式" tabindex="-1">
      <div class="spa-th-mode-sheet">
        <div class="spa-th-guide-head">
          <strong>选择牌桌模式</strong>
          <button type="button" class="spa-icon-btn" data-act="close-mode-modal" aria-label="关闭模式选择">${iconSvg('close', { size: 16, strokeWidth: 2 })}</button>
        </div>
        <div class="spa-th-mode-list">
          ${list
            .map((m) => {
              const active = state.mode === m.id;
              return `
                <button type="button" class="spa-th-mode-card ${active ? 'spa-th-mode-card-active' : ''}" data-act="select-mode" data-mode="${m.id}">
                  <div class="spa-th-mode-card-top">
                    <strong>${ui.modeArmed === m.id ? '确认放弃本手并切换？' : escapeHtml(m.name)}</strong>
                    ${active ? '<span class="spa-th-mode-check">当前</span>' : ''}
                  </div>
                  <div class="spa-th-mode-card-desc">${escapeHtml(m.description)}</div>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    </div>
  `;
}

export function renderMarkup(state, ui) {
  const me = state.players[0];
  const advice = state.settings.showAdvice || state.mode === 'tutorial'
    ? getBeginnerAdvice(state)
    : null;

  const myBestSet = new Set();
  if (
    me &&
    !me.folded &&
    !me.eliminated &&
    me.holeCards.length === 2 &&
    state.communityCards.length >= 3 &&
    (state.settings.showAdvice || state.phase === 'hand_over')
  ) {
    const evalMine = evaluateBestHand([...me.holeCards, ...state.communityCards]);
    for (const c of evalMine.bestCards) myBestSet.add(c);
  }

  const winnerBestSet = new Set();
  if (state.phase === 'hand_over' && state.showdown?.winners?.length) {
    for (const seat of state.showdown.winners) {
      const ev = state.showdown.evaluations?.[seat];
      if (ev?.bestCards) {
        for (const c of ev.bestCards) winnerBestSet.add(c);
      }
    }
  }

  const boardHighlightSet =
    state.phase === 'hand_over' && winnerBestSet.size > 0 ? winnerBestSet : myBestSet;

  return `
    <div class="spa-th">
      ${renderStatusDock(state, ui)}
      ${renderOpponentsZone(state, winnerBestSet)}
      ${renderBoardWell(state, boardHighlightSet, advice)}
      ${renderAdvisorStrip(state, advice)}
      ${renderPlayerArea(state, myBestSet)}
      ${renderActionDock(state, ui, advice)}
      ${renderGuideModal(state, ui)}
      ${renderModeModal(state, ui)}
    </div>
  `;
}
