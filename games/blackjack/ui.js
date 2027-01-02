/**
 * Blackjack (21点) pure HTML presentation layer.
 * Zero external assets: ivory playing cards, burgundy card backs, flat
 * cartridge chips, shallow-bronze docks, and editorial tutorial modal.
 *
 * All classes are scoped with `.spa-bj-*`. Hot-reload propagates import.meta.url query.
 */

const query = new URL(import.meta.url).search;
const { renderResult } = await import(new URL(`../../shell/result.js${query}`, import.meta.url).href);
const { iconSvg } = await import(
  new URL(`../../shell/icons.js${query}`, import.meta.url).href
);
const {
  BLACKJACK_MODES,
  CHIP_VALUES,
  MIN_BET,
  RANK_LABELS,
  SUIT_GLYPHS,
  cardColor,
  cardRank,
  cardSuit,
  evaluateHand,
  formatCardLabel,
  getBeginnerAdvice,
  getLegalActions,
  getModeConfig,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function decomposeChips(amount) {
  let rem = Math.max(0, Math.round((Number(amount) || 0) * 2) / 2);
  const discs = [];
  const denoms = [1000, 500, 100, 50, 25, 10];
  for (const val of denoms) {
    while (rem >= val && discs.length < 6) {
      discs.push(val);
      rem = Math.round((rem - val) * 2) / 2;
    }
  }
  if (rem > 0) {
    discs.push(rem);
  }
  return discs;
}

function formatHandPointLabel(hand, ev) {
  if (hand?.isSplit && ev.isBlackjack) return '21 点';
  return ev.label;
}

export function renderPlayingCard(cardId, { hidden = false, mini = false } = {}) {
  const sizeClass = mini ? ' spa-bj-card-mini' : '';
  if (hidden) {
    return `<div class="spa-bj-card spa-bj-card-back${sizeClass}" aria-label="暗牌"><span class="spa-bj-card-back-inner" aria-hidden="true"></span></div>`;
  }
  if (!Number.isInteger(cardId) || cardId < 0 || cardId > 51) {
    return `<div class="spa-bj-card spa-bj-card-empty${sizeClass}" aria-hidden="true"></div>`;
  }
  const rank = RANK_LABELS[cardRank(cardId)];
  const suit = SUIT_GLYPHS[cardSuit(cardId)];
  const colorClass = cardColor(cardId) === 'red' ? 'is-red' : 'is-black';
  return `<div class="spa-bj-card ${colorClass}${sizeClass}" data-card="${cardId}" aria-label="${escapeHtml(formatCardLabel(cardId))}">
    <span class="spa-bj-card-corner"><span class="spa-bj-card-rank">${escapeHtml(rank)}</span><span class="spa-bj-card-suit">${escapeHtml(suit)}</span></span>
    <span class="spa-bj-card-pip" aria-hidden="true">${escapeHtml(suit)}</span>
  </div>`;
}

function renderPlaceholderCards(count = 2) {
  return Array.from({ length: count }, () => '<div class="spa-bj-card spa-bj-card-slot" aria-hidden="true"><span>21</span></div>').join('');
}

function renderStatusDock(state, ui) {
  const modeCfg = getModeConfig(state.mode);
  const canRestart = state.phase !== 'betting' || state.bet > 0 || state.stats.rounds > 0;
  const guideOpen = Boolean(ui.guideOpen);
  const guideTab = ui.guideTab === 'cheatsheet' ? 'cheatsheet' : 'tutorial';
  const advisorLocked = state.mode === 'tutorial';

  return `
    <div class="spa-bj-dock spa-dock" role="toolbar" aria-label="21点状态栏">
      <div class="spa-bj-dock-row">
        <button type="button" class="spa-bj-mode-pill" data-act="open-mode-modal" data-role="mode-pill" aria-haspopup="dialog" title="切换玩法模式">
          <span>${escapeHtml(modeCfg.shortName)}</span>
          <span class="spa-bj-mode-caret" aria-hidden="true">▾</span>
        </button>
        <span class="spa-bj-shoe-chip" data-role="shoe-count" title="牌靴剩余张数（切牌线 ${state.cutRemaining} 张）">余<strong>${state.shoe.length}</strong>张${state.justReshuffled ? '<em class="spa-bj-reshuffle-tag">新靴</em>' : ''}</span>
        <div class="spa-bj-dock-keys">
          <button type="button" class="spa-bj-key ${ui.restartArmed ? 'is-warn' : ''}" data-act="restart" ${canRestart ? '' : 'disabled'} title="重新开始本桌">${ui.restartArmed ? '确认?' : '重开'}</button>
          <button type="button" class="spa-bj-key is-gold ${guideOpen && guideTab === 'tutorial' ? 'is-on' : ''}" data-act="open-guide" data-tab="tutorial" title="3步上手图文教程">教程</button>
          <button type="button" class="spa-bj-key ${guideOpen && guideTab === 'cheatsheet' ? 'is-on' : ''}" data-act="open-guide" data-tab="cheatsheet" title="新手必背3句口诀">口诀</button>
          <button type="button" class="spa-bj-key ${state.advisorEnabled ? 'is-on' : ''}" data-act="toggle-advisor" aria-pressed="${state.advisorEnabled ? 'true' : 'false'}" title="${advisorLocked ? '教学局强制开启实时参谋' : '开关新手基本策略参谋'}">参谋:${state.advisorEnabled ? '开' : '关'}</button>
        </div>
      </div>
    </div>
  `;
}

function getDealerPointBadge(state) {
  if (state.dealerHand.length === 0) {
    return { text: '等待发牌', tone: 'muted' };
  }
  if (!state.dealerHoleRevealed) {
    const upEval = evaluateHand([state.dealerHand[0]]);
    return {
      text: `明面 ${upEval.total} 点`,
      tone: 'muted',
    };
  }
  const fullEval = evaluateHand(state.dealerHand);
  if (fullEval.isBlackjack) return { text: fullEval.label, tone: 'gold' };
  if (fullEval.isBust) return { text: fullEval.label, tone: 'bad' };
  return { text: fullEval.label, tone: 'neutral' };
}

function renderDealerSection(state) {
  const badge = getDealerPointBadge(state);
  const cardsHtml = state.dealerHand.length === 0
    ? renderPlaceholderCards(2)
    : state.dealerHand
        .map((cardId, idx) => renderPlayingCard(cardId, { hidden: idx === 1 && !state.dealerHoleRevealed }))
        .join('');

  return `
    <section class="spa-bj-panel spa-bj-dealer-card" aria-label="庄家区">
      <div class="spa-bj-panel-head">
        <div class="spa-bj-id">
          <span class="spa-bj-dot spa-bj-dot-dealer" aria-hidden="true"></span>
          <strong>庄家</strong>
          <span class="spa-bj-rule-tag">不到17必补</span>
        </div>
        <span class="spa-bj-pts-badge is-${badge.tone}" data-role="dealer-points">${escapeHtml(badge.text)}</span>
      </div>
      <div class="spa-bj-cards-row" data-role="dealer-cards">
        ${cardsHtml}
      </div>
    </section>
  `;
}

function getActiveWagerTotal(state) {
  if (state.phase === 'betting') return state.bet;
  let total = state.insuranceBet || 0;
  for (const h of state.hands) total += h.bet;
  return total;
}

function renderBetGroove(state) {
  const activeWager = getActiveWagerTotal(state);
  const mainBet = state.phase === 'betting'
    ? state.bet
    : state.hands.reduce((sum, h) => sum + h.bet, 0);
  const discs = decomposeChips(mainBet);
  const chipsHtml = discs.length > 0
    ? discs
        .map((val, idx) => `<span class="spa-bj-chip-disc is-v${val}" style="--chip-i:${idx}">${val}</span>`)
        .join('')
    : '<span class="spa-bj-chip-empty">请放筹码</span>';

  let subHint = '点击下方筹码下注后点「发牌」';
  if (state.phase === 'betting' && state.bet > 0) {
    const bjWin = (state.bet * 3) / 2;
    subHint = `普通赢 +${state.bet} · 黑杰克 +${bjWin}`;
  } else if (state.phase === 'insurance') {
    subHint = `可花 ${(state.hands[0]?.bet || 0) / 2} 买保险（防庄家黑杰克）`;
  } else if (state.phase === 'player_turn' || state.phase === 'dealer_turn') {
    subHint = state.insuranceBet > 0
      ? `主注 ${mainBet} · 已买保险 ${state.insuranceBet}`
      : `本局押注 ${mainBet} · 赢赔 1:1 / 黑杰克 3:2`;
  } else if (state.phase === 'round_over') {
    const totalNet = state.hands.reduce((sum, h) => sum + h.net, 0) + state.insuranceNet;
    if (totalNet > 0) subHint = `本局净赚 +${totalNet}`;
    else if (totalNet < 0) subHint = `本局净亏 ${totalNet}`;
    else subHint = '本局平局 · 本金全额退回';
  }

  return `
    <section class="spa-bj-bet-groove" aria-label="下注与筹码凹槽">
      <div class="spa-bj-champagne-bar">
        <span>黑杰克 3:2</span>
        <span class="spa-bj-bar-sep">·</span>
        <strong data-role="active-bet">本局下注 ${activeWager}</strong>
        <span class="spa-bj-bar-sep">·</span>
        <span>A = 1或11</span>
      </div>
      <div class="spa-bj-chip-stage">
        <div class="spa-bj-chip-stack" data-role="chip-stack">${chipsHtml}</div>
        <div class="spa-bj-bet-hint">${escapeHtml(subHint)}</div>
      </div>
    </section>
  `;
}

function renderTutorialCommentary(state) {
  if (state.mode !== 'tutorial') return '';
  let tip = '';
  if (state.phase === 'betting') {
    tip = '教学提示：先点 +25 或 +50 放筹码，再点「发牌」。21 点目标是比庄家更靠近 21 点但不超过 21。';
  } else if (state.phase === 'insurance') {
    tip = '教学提示：庄家明牌是 A，系统问你要不要买保险。保险其实是庄家优势玩法，新手记住「不买保险」就行！';
  } else if (state.phase === 'player_turn') {
    tip = '教学提示：轮到你操作！注意看牌面点数和下方参谋高亮的「荐」字按键，按提示点最稳。';
  } else if (state.phase === 'dealer_turn') {
    tip = '教学提示：你的牌已定，现在看庄家亮暗牌补牌——庄家只要不到 17 点就必须抽牌，很容易自己抽爆！';
  }
  if (!tip) return '';
  return `<div class="spa-bj-tutorial-note" data-role="tutorial-commentary">${escapeHtml(tip)}</div>`;
}

function renderAdvisorStrip(state) {
  if (!state.advisorEnabled) return '';
  // Suppress redundant "click next round to play next round" filler when a hand is settled with enough chips
  if (state.phase === 'round_over' && state.bankroll >= MIN_BET) return '';
  const advice = getBeginnerAdvice(state);
  if (!advice) return '';

  return `
    <div class="spa-bj-advisor" data-role="advisor-strip" aria-live="polite">
      <div class="spa-bj-advisor-head">
        <span class="spa-bj-advisor-pill">参谋</span>
        <strong class="spa-bj-advisor-tag">推荐 ${escapeHtml(advice.actionLabel)}</strong>
        <span class="spa-bj-advisor-badge is-${escapeHtml(advice.tone)}">${escapeHtml(advice.badge)}</span>
      </div>
      <div class="spa-bj-advisor-reason">${escapeHtml(advice.reason)}</div>
      ${renderTutorialCommentary(state)}
    </div>
  `;
}

function getHandPointTone(ev, hand) {
  if (hand?.isSurrendered) return 'muted';
  if (ev.isBust) return 'bad';
  if (!hand?.isSplit && ev.isBlackjack) return 'gold';
  if (ev.total >= 17) return 'good';
  if (ev.total <= 11 || ev.soft) return 'good';
  return 'warn';
}

function outcomeBadgeText(hand) {
  switch (hand.outcome) {
    case 'blackjack':
      return `黑杰克 +${hand.net}`;
    case 'win':
      return `赢 +${hand.net}`;
    case 'push':
      return '平局退回';
    case 'surrender':
      return `投降退 +${hand.payout}`;
    case 'bust':
      return `爆牌 ${hand.net}`;
    case 'lose':
      return `负 ${hand.net}`;
    default:
      return '';
  }
}

function renderPlayerSection(state) {
  const { stats } = state;
  const isSplit = state.hands.length > 1;
  const isTurn = state.phase === 'player_turn';

  let headBadgeHtml = '';
  if (state.hands.length === 1) {
    const h = state.hands[0];
    const ev = evaluateHand(h.cards);
    const tone = getHandPointTone(ev, h);
    const label = formatHandPointLabel(h, ev);
    headBadgeHtml = `<span class="spa-bj-pts-badge is-${tone}" data-role="player-points">${escapeHtml(label)}</span>`;
  } else if (state.hands.length > 1) {
    headBadgeHtml = `<span class="spa-bj-pts-badge is-neutral" data-role="player-points">分牌 ×${state.hands.length}</span>`;
  } else {
    headBadgeHtml = '<span class="spa-bj-pts-badge is-muted" data-role="player-points">等待发牌</span>';
  }

  let handsHtml;
  if (state.hands.length === 0) {
    handsHtml = `<div class="spa-bj-cards-row">${renderPlaceholderCards(2)}</div>`;
  } else {
    handsHtml = `<div class="spa-bj-hands ${isSplit ? 'spa-bj-hands-split' : ''}" data-role="player-hands">
      ${state.hands
        .map((hand, idx) => {
          const ev = evaluateHand(hand.cards);
          const active = isTurn && idx === state.activeHandIndex;
          const tone = getHandPointTone(ev, hand);
          const outcomeText = state.phase === 'round_over' ? outcomeBadgeText(hand) : '';
          const handLabel = formatHandPointLabel(hand, ev);
          return `
            <div class="spa-bj-hand-col ${active ? 'is-active-hand' : ''}" data-hand-index="${idx}">
              ${isSplit ? `
                <div class="spa-bj-hand-subhead">
                  <span>第${idx + 1}手 · 注${hand.bet}</span>
                  <span class="spa-bj-pts-mini is-${tone}">${escapeHtml(handLabel)}</span>
                </div>
              ` : ''}
              <div class="spa-bj-cards-row">
                ${hand.cards.map((cardId) => renderPlayingCard(cardId)).join('')}
              </div>
              ${outcomeText ? `<div class="spa-bj-hand-outcome is-${escapeHtml(hand.outcome)}">${escapeHtml(outcomeText)}</div>` : ''}
            </div>
          `;
        })
        .join('')}
    </div>`;
  }

  return `
    <section class="spa-bj-panel spa-bj-player-card ${isTurn ? 'is-player-turn' : ''}" aria-label="玩家区">
      <div class="spa-bj-panel-head">
        <div class="spa-bj-id">
          <span class="spa-bj-dot spa-bj-dot-player" aria-hidden="true"></span>
          <strong>你</strong>
          <span class="spa-bj-bankroll" data-role="bankroll">筹码 <strong>${state.bankroll}</strong></span>
          <span class="spa-bj-record">胜${stats.wins}/${stats.rounds}${stats.streak >= 2 ? ` · ${stats.streak}连胜` : ''}</span>
        </div>
        ${headBadgeHtml}
      </div>
      ${handsHtml}
    </section>
  `;
}

function recTag(advice, actionName, advisorEnabled) {
  if (!advisorEnabled || !advice || advice.action !== actionName) return '';
  return '<span class="spa-bj-rec-tag">荐</span>';
}

function renderActionDock(state, ui) {
  const legal = new Set(getLegalActions(state));
  const advice = state.advisorEnabled ? getBeginnerAdvice(state) : null;

  if (state.phase === 'betting') {
    if (state.bankroll < MIN_BET && state.bet === 0) {
      return renderRoundResult(state, { ...ui, resultOpen: true });
    }

    const chipBtns = CHIP_VALUES.map((val) => {
      const disabled = state.bankroll < val ? 'disabled' : '';
      return `<button type="button" class="spa-bj-key spa-bj-chip-key" data-act="add_chip" data-amount="${val}" ${disabled}>+${val}</button>`;
    }).join('');

    const canClear = state.bet > 0;
    const canRebet = legal.has('rebet');
    const canDeal = state.bet >= MIN_BET;

    return `
      <div class="spa-bj-action-dock spa-dock" data-role="action-dock">
        <div class="spa-bj-chip-row">
          ${chipBtns}
          <button type="button" class="spa-bj-key" data-act="clear_bet" ${canClear ? '' : 'disabled'}>清零</button>
        </div>
        <div class="spa-bj-main-row">
          <button type="button" class="spa-bj-key spa-bj-key-lg" data-act="rebet" ${canRebet ? '' : 'disabled'}>续押 (${Math.min(state.lastBet || 50, state.bankroll + state.bet)})</button>
          <button type="button" class="spa-bj-key spa-bj-key-lg is-on" data-act="deal" ${canDeal ? '' : 'disabled'}>发牌${recTag(advice, 'deal', state.advisorEnabled)}</button>
        </div>
      </div>
    `;
  }

  if (state.phase === 'insurance') {
    const cost = Math.floor((state.hands[0]?.bet || 0) / 2);
    return `
      <div class="spa-bj-action-dock spa-dock" data-role="action-dock">
        <div class="spa-bj-insurance-msg">庄家明牌为 A：是否花 <strong>${cost}</strong> 买保险？（防庄家直接黑杰克）</div>
        <div class="spa-bj-main-row">
          <button type="button" class="spa-bj-key spa-bj-key-lg" data-act="insurance_buy">买保险 (-${cost})</button>
          <button type="button" class="spa-bj-key spa-bj-key-lg is-on" data-act="insurance_skip">跳过保险${recTag(advice, 'insurance_skip', state.advisorEnabled)}</button>
        </div>
      </div>
    `;
  }

  if (state.phase === 'player_turn') {
    const canHit = legal.has('hit');
    const canStand = legal.has('stand');
    const canDouble = legal.has('double');
    const canSplit = legal.has('split');
    const canSurrender = legal.has('surrender');

    const isRec = (act) => state.advisorEnabled && advice?.action === act;

    return `
      <div class="spa-bj-action-dock spa-dock" data-role="action-dock">
        <div class="spa-bj-play-primary">
          <button type="button" class="spa-bj-key spa-bj-key-lg ${isRec('hit') ? 'is-on' : ''}" data-act="hit" ${canHit ? '' : 'disabled'}>要牌${recTag(advice, 'hit', state.advisorEnabled)}</button>
          <button type="button" class="spa-bj-key spa-bj-key-lg ${isRec('stand') ? 'is-on' : ''}" data-act="stand" ${canStand ? '' : 'disabled'}>停牌${recTag(advice, 'stand', state.advisorEnabled)}</button>
        </div>
        <div class="spa-bj-play-secondary">
          <button type="button" class="spa-bj-key spa-bj-key-md ${isRec('double') ? 'is-on' : ''}" data-act="double" ${canDouble ? '' : 'disabled'}>双倍 ×2${recTag(advice, 'double', state.advisorEnabled)}</button>
          <button type="button" class="spa-bj-key spa-bj-key-md ${isRec('split') ? 'is-on' : ''}" data-act="split" ${canSplit ? '' : 'disabled'}>分牌${recTag(advice, 'split', state.advisorEnabled)}</button>
          <button type="button" class="spa-bj-key spa-bj-key-md" data-act="surrender" ${canSurrender ? '' : 'disabled'} title="前两张未分牌时投降，退回一半下注">投降·退半</button>
        </div>
      </div>
    `;
  }

  if (state.phase === 'dealer_turn') {
    return `
      <div class="spa-bj-action-dock spa-dock" data-role="action-dock">
        <div class="spa-bj-dealer-wait">庄家翻开暗牌补牌中…（不到 17 必补，满 17 停牌）</div>
      </div>
    `;
  }

  if (state.phase === 'round_over' && !ui.resultOpen) {
    return renderRoundOverDock(state);
  }

  return renderRoundResult(state, ui);
}

function getRevealSummary(state) {
  const totalNet = state.hands.reduce((sum, h) => sum + h.net, 0) + state.insuranceNet;
  const dealerEval = evaluateHand(state.dealerHand);
  const playerHasBj = state.hands.some((h) => h.outcome === 'blackjack' || (!h.isSplit && evaluateHand(h.cards).isBlackjack));
  const dealerCardsText = (state.dealerHand || []).map((c) => formatCardLabel(c)).join(' + ');

  if (dealerEval.isBlackjack && playerHasBj) {
    return { tone: 'warn', text: `双方起手黑杰克（庄家 ${dealerCardsText}）· 平局退回` };
  }
  if (dealerEval.isBlackjack) {
    return { tone: 'bad', text: `庄家起手黑杰克（${dealerCardsText}）· 直接结算` };
  }
  if (playerHasBj) {
    return { tone: 'gold', text: `天生黑杰克 21 点！3:2 结算 +${totalNet}` };
  }
  if (state.hands.length === 1 && state.hands[0].outcome === 'surrender') {
    return { tone: 'warn', text: `已投降 · 退回一半下注 +${state.hands[0].payout}` };
  }
  if (state.hands.length === 1 && state.hands[0].outcome === 'bust') {
    const pEval = evaluateHand(state.hands[0].cards);
    return { tone: 'bad', text: `爆牌 ${pEval.total} 点 · 本局结束 (${totalNet})` };
  }
  if (totalNet > 0) {
    return { tone: 'good', text: `庄家 ${dealerEval.label} · 本局赢 +${totalNet}` };
  }
  if (totalNet < 0) {
    return { tone: 'bad', text: `庄家 ${dealerEval.label} · 本局负 ${totalNet}` };
  }
  return { tone: 'warn', text: `庄家 ${dealerEval.label} · 本局平局退回` };
}

function renderRoundOverDock(state) {
  const info = getRevealSummary(state);
  const relief = state.bankroll < MIN_BET;
  const nextBet = Math.min(state.lastBet || 50, state.bankroll);
  return `
    <div class="spa-bj-action-dock spa-dock spa-bj-reveal-dock" data-role="action-dock">
      <div class="spa-bj-reveal-banner is-${info.tone}" data-role="round-summary">${escapeHtml(info.text)}</div>
      ${relief ? `
        <div class="spa-bj-main-row">
          <button type="button" class="spa-bj-key spa-bj-key-lg" data-act="show-result">查看结算</button>
          <button type="button" class="spa-bj-key spa-bj-key-lg is-on" data-act="claim_relief">补足至 1,000</button>
        </div>
      ` : `
        <div class="spa-bj-roundover-grid">
          <button type="button" class="spa-bj-key spa-bj-key-lg" data-act="next_round_change">改注</button>
          <button type="button" class="spa-bj-key spa-bj-key-lg" data-act="show-result">查看结算</button>
          <button type="button" class="spa-bj-key spa-bj-key-lg is-on" data-act="next_round_rebet">下一局 (${nextBet})</button>
        </div>
      `}
    </div>
  `;
}

function renderSettleDetails(state) {
  if (!state.dealerHand?.length && !state.hands?.length) return '';
  const dealerEval = evaluateHand(state.dealerHand);
  const dealerCardsHtml = (state.dealerHand || [])
    .map((c) => renderPlayingCard(c, { mini: true }))
    .join('');

  const handRowsHtml = (state.hands || [])
    .map((hand, idx) => {
      const pEval = evaluateHand(hand.cards);
      const who = state.hands.length > 1 ? `第${idx + 1}手` : '你';
      const cardsHtml = hand.cards.map((c) => renderPlayingCard(c, { mini: true })).join('');
      const netText = hand.net > 0 ? `+${hand.net}` : hand.net < 0 ? String(hand.net) : '平局';
      const netCls = hand.net > 0 ? 'is-pos' : hand.net < 0 ? 'is-neg' : 'is-zero';
      return `
        <div class="spa-bj-settle-row">
          <span class="spa-bj-settle-who"><span class="spa-bj-dot spa-bj-dot-player" aria-hidden="true"></span>${escapeHtml(who)}</span>
          <span class="spa-bj-settle-cards">${cardsHtml}</span>
          <span class="spa-bj-settle-pts">${escapeHtml(formatHandPointLabel(hand, pEval))}</span>
          <strong class="spa-bj-settle-net ${netCls}">${escapeHtml(netText)}</strong>
        </div>
      `;
    })
    .join('');

  return `
    <div class="spa-bj-settle-list" data-role="settle-cards">
      ${state.dealerHand?.length ? `
        <div class="spa-bj-settle-row">
          <span class="spa-bj-settle-who"><span class="spa-bj-dot spa-bj-dot-dealer" aria-hidden="true"></span>庄家</span>
          <span class="spa-bj-settle-cards">${dealerCardsHtml}</span>
          <span class="spa-bj-settle-pts">${escapeHtml(dealerEval.label)}</span>
          <span class="spa-bj-settle-net is-muted">亮牌</span>
        </div>
      ` : ''}
      ${handRowsHtml}
    </div>
  `;
}

function renderRoundResult(state, ui) {
  const totalNet = state.hands.reduce((sum, h) => sum + h.net, 0) + state.insuranceNet;
  const dealerEval = evaluateHand(state.dealerHand);
  const playerHasBj = state.hands.some((h) => h.outcome === 'blackjack' || (!h.isSplit && evaluateHand(h.cards).isBlackjack));
  const dealerNaturalBj = dealerEval.isBlackjack && !playerHasBj;
  const dealerCardsText = (state.dealerHand || []).map((c) => formatCardLabel(c)).join(' + ');

  const resultParts = [];
  if (dealerNaturalBj) {
    resultParts.push(`庄家天牌 ${dealerCardsText}（直接结算，无法要牌）`);
  } else if (dealerEval.isBlackjack && playerHasBj) {
    resultParts.push(`双方起手黑杰克（庄家 ${dealerCardsText}）`);
  } else if (playerHasBj) {
    resultParts.push('你起手黑杰克 21 点（直接 3:2 结算）');
  }

  for (let i = 0; i < state.hands.length; i += 1) {
    const h = state.hands[i];
    const prefix = state.hands.length > 1 ? `第${i + 1}手 ` : '';
    resultParts.push(`${prefix}${outcomeBadgeText(h)}`);
  }
  if (state.insuranceBet > 0) {
    resultParts.push(state.insuranceNet > 0 ? `保险 +${state.insuranceNet}` : `保险 ${state.insuranceNet}`);
  }
  const relief = state.bankroll < MIN_BET;
  let title;
  if (relief) {
    title = state.bankroll ? '筹码不足' : '筹码已归零';
  } else if (dealerNaturalBj) {
    title = state.insuranceBet > 0
      ? (totalNet === 0 ? '庄家黑杰克 · 保险保本' : `庄家黑杰克 (${totalNet})`)
      : `庄家起手黑杰克 (${totalNet})`;
  } else {
    title = totalNet > 0 ? `本局赢了 +${totalNet}` : totalNet < 0 ? `本局输了 ${totalNet}` : '本局平局';
  }
  const actions = relief
    ? [['claim_relief', '免费补足至 1,000']]
    : [['next_round_rebet', `续押下一局 (${Math.min(state.lastBet || 50, state.bankroll)})`], ['next_round_change', '改注']];
  if (state.phase === 'round_over') actions.push(['view-board', '查看牌桌']);
  resultParts.push(`剩余筹码 ${state.bankroll}`);
  return renderResult({
    collapsed: false,
    role: 'action-dock',
    outcome: relief || totalNet < 0 ? 'lost' : totalNet > 0 ? 'won' : 'push',
    icon: relief || totalNet < 0 ? 'replay' : totalNet > 0 ? 'trophy' : 'gamepad',
    title,
    summary: escapeHtml(resultParts.filter(Boolean).join(' · ')),
    details: renderSettleDetails(state),
    actions,
  });
}

function renderTutorialContent(state, ui = {}) {
  // Visual card examples: A♠ + K♥, A♦ + 6♣, 10♠ + 7♥ + 8♦
  const bjPair = [0, 25];
  const softPair = [39, 31];
  const bustCards = [9, 19, 46];
  const switchArmed = Boolean(ui.tutorialSwitchArmed);

  return `
    <div class="spa-bj-guide-intro">目标很纯粹：凑出手牌点数尽量接近 <strong>21 点</strong> 并超过庄家，但<strong>超过 21 点会直接爆牌输掉</strong>。</div>

    <div class="spa-bj-guide-section">
      <div class="spa-bj-guide-sec-title">3 步零基础上手</div>
      <div class="spa-bj-steps">
        <div class="spa-bj-step-item">
          <span class="spa-bj-step-num" aria-hidden="true">1</span>
          <div class="spa-bj-step-body">
            <strong>放筹码发牌</strong>
            <p>点底部筹码（如 +25 / +50）放到桌心，再点「发牌」。你和庄家各拿 2 张牌，庄家只亮 1 张明牌。</p>
          </div>
        </div>
        <div class="spa-bj-step-item">
          <span class="spa-bj-step-num" aria-hidden="true">2</span>
          <div class="spa-bj-step-body">
            <strong>选择要牌或停牌</strong>
            <p>点数小就点「要牌」继续抽，够稳就点「停牌」。有把握还能「双倍 ×2」（加倍只抽 1 张）；两张同点可「分牌」。</p>
          </div>
        </div>
        <div class="spa-bj-step-item">
          <span class="spa-bj-step-num" aria-hidden="true">3</span>
          <div class="spa-bj-step-body">
            <strong>庄家亮暗牌比大小</strong>
            <p>庄家不到 17 点必须补牌，满 17 点立刻停牌。谁更靠近 21 点谁赢，黑杰克直接赔 3:2！</p>
          </div>
        </div>
      </div>
    </div>

    <div class="spa-bj-guide-section">
      <div class="spa-bj-guide-sec-title">必看牌例图解</div>
      <div class="spa-bj-example-list">
        <div class="spa-bj-example-row">
          <div class="spa-bj-example-cards">${bjPair.map((c) => renderPlayingCard(c, { mini: true })).join('')}</div>
          <div class="spa-bj-example-desc">
            <strong class="is-gold">黑杰克 A+K（赔 3:2）</strong>
            <span>起手两张凑满 21 点，押 50 直接赢 +75！</span>
          </div>
        </div>
        <div class="spa-bj-example-row">
          <div class="spa-bj-example-cards">${softPair.map((c) => renderPlayingCard(c, { mini: true })).join('')}</div>
          <div class="spa-bj-example-desc">
            <strong class="is-good">软牌 A+6 = 7 或 17</strong>
            <span>有 A 算 17 点；再要到大牌时 A 自动变 1，绝不会爆！</span>
          </div>
        </div>
        <div class="spa-bj-example-row">
          <div class="spa-bj-example-cards">${bustCards.map((c) => renderPlayingCard(c, { mini: true })).join('')}</div>
          <div class="spa-bj-example-desc">
            <strong class="is-bad">爆牌 25 点（直接输）</strong>
            <span>超过 21 点立刻判负，不用等庄家开牌。</span>
          </div>
        </div>
      </div>
    </div>

    ${state.mode !== 'tutorial' ? `
      <div class="spa-bj-guide-cta">
        <button type="button" class="spa-bj-key spa-bj-key-lg ${switchArmed ? 'is-warn' : 'is-soft'}" data-act="start-tutorial-mode">${switchArmed ? '再点确认：放弃本手切入「教学局」' : '一键切入「教学局」（实时参谋+解说）'}</button>
      </div>
    ` : '<div class="spa-bj-guide-note">你当前就在「教学局」，实时参谋与大白话解说已全程开启！</div>'}
  `;
}

function renderCheatsheetContent() {
  return `
    <div class="spa-bj-guide-section">
      <div class="spa-bj-guide-sec-title">21 点专属算点速查</div>
      <div class="spa-bj-point-grid">
        <div class="spa-bj-point-cell">
          <span class="spa-bj-point-k">2 ~ 10</span>
          <strong class="spa-bj-point-v">按面值算</strong>
        </div>
        <div class="spa-bj-point-cell">
          <span class="spa-bj-point-k">J / Q / K</span>
          <strong class="spa-bj-point-v">全算 10 点</strong>
        </div>
        <div class="spa-bj-point-cell">
          <span class="spa-bj-point-k">A（王牌）</span>
          <strong class="spa-bj-point-v">算 1 或 11</strong>
        </div>
      </div>
    </div>

    <div class="spa-bj-guide-section">
      <div class="spa-bj-guide-sec-title">新手 3 句保命口诀</div>
      <div class="spa-bj-steps">
        <div class="spa-bj-step-item">
          <span class="spa-bj-step-num" aria-hidden="true">1</span>
          <div class="spa-bj-step-body">
            <strong>11 点以下闭眼要，17 点以上稳稳停</strong>
            <p>11 点及以下无论来什么牌都不可能爆；17 点及以上再要牌极易爆，直接停牌最稳。</p>
          </div>
        </div>
        <div class="spa-bj-step-item">
          <span class="spa-bj-step-num" aria-hidden="true">2</span>
          <div class="spa-bj-step-body">
            <strong>13~16 点遇 2~6 停、7~A 要；硬 12 只对 4~6 停</strong>
            <p>庄家明牌 2~6 容易爆，13~16 点直接停牌；硬 12 爆牌率较低，只在庄家 4~6 时停牌，遇 2/3/7~A 要牌更划算。</p>
          </div>
        </div>
        <div class="spa-bj-step-item">
          <span class="spa-bj-step-num" aria-hidden="true">3</span>
          <div class="spa-bj-step-body">
            <strong>11 点大胆双倍，对 A 对 8 必分牌，保险别买</strong>
            <p>起手 11 点配庄家小牌双倍最赚；对 A / 对 8 拆成两手更好打；庄家明 A 时直接跳过保险。</p>
          </div>
        </div>
      </div>
    </div>

    <div class="spa-bj-guide-section">
      <div class="spa-bj-guide-sec-title">操作一眼速查</div>
      <div class="spa-bj-quick-table">
        <div class="spa-bj-quick-row">
          <span class="spa-bj-quick-k">要牌</span>
          <span class="spa-bj-quick-v">硬牌 ≤11；软牌 ≤17；硬 12~16 遇到庄家 7~A</span>
        </div>
        <div class="spa-bj-quick-row">
          <span class="spa-bj-quick-k">停牌</span>
          <span class="spa-bj-quick-v">硬牌 ≥17；软牌 ≥19；硬 13~16 遇到庄家 2~6</span>
        </div>
        <div class="spa-bj-quick-row">
          <span class="spa-bj-quick-k">双倍 ×2</span>
          <span class="spa-bj-quick-v">前两张 10 或 11 点遇庄家 2~9（加倍且只抽 1 张）</span>
        </div>
        <div class="spa-bj-quick-row">
          <span class="spa-bj-quick-k">分牌</span>
          <span class="spa-bj-quick-v">A+A、8+8 永远分牌；10+10（20点）千万别分</span>
        </div>
        <div class="spa-bj-quick-row">
          <span class="spa-bj-quick-k">投降</span>
          <span class="spa-bj-quick-v">前两张硬 16 遇庄家 9/10/A 时可投降退回一半注码</span>
        </div>
      </div>
    </div>
  `;
}

function renderGuideModal(state, ui) {
  if (!ui.guideOpen) return '';
  const tab = ui.guideTab === 'cheatsheet' ? 'cheatsheet' : 'tutorial';

  return `
    <div class="spa-bj-modal-overlay" data-role="guide-modal" role="dialog" aria-modal="true" aria-label="21点新手教程与口诀" tabindex="-1">
      <div class="spa-bj-modal-sheet">
        <div class="spa-bj-modal-head">
          <strong>21点新手说明书</strong>
          <button type="button" class="spa-icon-btn" data-act="close-guide" aria-label="关闭教程">${iconSvg('close', { size: 16, strokeWidth: 2 })}</button>
        </div>
        <div class="spa-bj-guide-tabs" role="tablist" aria-label="新手上手与口诀操作切换">
          <button type="button" role="tab" class="spa-bj-guide-tab ${tab === 'tutorial' ? 'spa-bj-guide-tab-on' : ''}" data-act="open-guide" data-tab="tutorial" aria-selected="${tab === 'tutorial' ? 'true' : 'false'}">新手上手</button>
          <button type="button" role="tab" class="spa-bj-guide-tab ${tab === 'cheatsheet' ? 'spa-bj-guide-tab-on' : ''}" data-act="open-guide" data-tab="cheatsheet" aria-selected="${tab === 'cheatsheet' ? 'true' : 'false'}">口诀与操作</button>
        </div>
        <div class="spa-bj-modal-body" data-guide-tab="${tab}">
          ${tab === 'cheatsheet' ? renderCheatsheetContent() : renderTutorialContent(state, ui)}
        </div>
        <div class="spa-bj-modal-foot">
          <button type="button" class="spa-bj-key spa-bj-key-lg is-on" data-act="close-guide">知道了 · 开始玩</button>
        </div>
      </div>
    </div>
  `;
}

function renderModeModal(state, ui) {
  if (!ui.modeModalOpen) return '';
  const modes = [BLACKJACK_MODES.classic, BLACKJACK_MODES.single, BLACKJACK_MODES.tutorial];
  const midHand =
    state.phase === 'insurance' ||
    state.phase === 'player_turn' ||
    state.phase === 'dealer_turn';
  const armedMode = ui.modeArmed || null;

  return `
    <div class="spa-bj-modal-overlay" data-role="mode-modal" role="dialog" aria-modal="true" aria-label="选择21点玩法模式" tabindex="-1">
      <div class="spa-bj-modal-sheet">
        <div class="spa-bj-modal-head">
          <strong>切换玩法模式</strong>
          <button type="button" class="spa-icon-btn" data-act="close-mode-modal" aria-label="关闭模式选择">${iconSvg('close', { size: 16, strokeWidth: 2 })}</button>
        </div>
        <div class="spa-bj-modal-body">
          ${midHand ? '<div class="spa-bj-mode-notice">当前手牌进行中：点击其他模式后再点一次确认，即可直接放弃本手并切换。</div>' : ''}
          <div class="spa-bj-mode-list">
            ${modes
              .map((m) => {
                const active = state.mode === m.id;
                const armed = !active && armedMode === m.id;
                return `
                  <button type="button" class="spa-bj-mode-card ${active ? 'is-active' : ''}${armed ? ' is-armed' : ''}" data-act="select-mode" data-mode="${m.id}">
                    <div class="spa-bj-mode-card-top">
                      <strong>${escapeHtml(m.name)}</strong>
                      <span class="spa-bj-mode-decks">${m.decks}副牌 (${m.decks * 52}张)</span>
                      ${active ? '<span class="spa-bj-mode-check">✓</span>' : ''}
                      ${armed ? '<span class="spa-bj-mode-confirm">再点确认</span>' : ''}
                    </div>
                    <div class="spa-bj-mode-desc">${armed ? '再点一次确认：放弃当前手牌并切换到此模式' : escapeHtml(m.description)}</div>
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

export function renderMarkup(state, ui = {}) {
  return `
    <div class="spa-bj" data-phase="${escapeHtml(state.phase)}" data-mode="${escapeHtml(state.mode)}">
      ${renderStatusDock(state, ui)}
      ${renderDealerSection(state)}
      ${renderBetGroove(state)}
      ${renderAdvisorStrip(state)}
      ${renderPlayerSection(state)}
      ${renderActionDock(state, ui)}
      ${renderGuideModal(state, ui)}
      ${renderModeModal(state, ui)}
    </div>
  `;
}
