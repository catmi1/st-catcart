/**
 * Spider Solitaire presentation layer. Pure string rendering only: the
 * controller owns taps, timers, persistence and lifecycle.
 *
 * Ten equal tableau columns fit a 360px portrait shell. Each column is a
 * relative stack of absolutely positioned cards, so long runs can compress
 * their overlap without ever widening the board.
 */

const query = new URL(import.meta.url).search;
const { iconSvg } = await import(
  new URL(`../../shell/icons.js${query}`, import.meta.url).href
);
const {
  COLUMN_COUNT,
  COMPLETE_RUN_LENGTH,
  STOCK_ROUNDS,
  cardColor,
  cardRank,
  cardSuit,
  formatCardLabel,
  isFaceUp,
  suitGlyph,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

const SUIT_GLYPHS = ['♠', '♥', '♣', '♦'];
const CARD_HEIGHT = 46;

export function formatElapsed(ms) {
  const totalSeconds = Math.max(0, Math.floor(Number(ms) / 1000) || 0);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function cardAriaLabel(card) {
  return `${formatCardLabel(card)}，${cardColor(card) === 'red' ? '红' : '黑'}色`;
}

function selectedAt(selection, column, cardPos) {
  if (!selection || selection.column !== column) return false;
  const start = Number.isInteger(selection.cardPos) ? selection.cardPos : Number.MAX_SAFE_INTEGER;
  return Number.isInteger(cardPos) && cardPos >= start;
}

function hintedSourceAt(hint, column, cardPos) {
  if (!hint || !hint.from || hint.from.column !== column) return false;
  return Number.isInteger(cardPos) && Number.isInteger(hint.from.cardPos)
    && cardPos >= hint.from.cardPos;
}

/** Tops for absolutely positioned cards; compresses deep columns in place. */
export function stackTops(length, faceUp) {
  if (length <= 0) return { tops: [], height: 54 };
  const visible = Math.max(0, Math.min(length, faceUp));
  const hidden = length - visible;
  let step = 18;
  if (length > 7) {
    step = Math.max(8, Math.min(18, Math.floor((300 - CARD_HEIGHT) / (length - 1))));
  }
  const downStep = Math.max(5, Math.min(9, step - 4));
  const tops = [];
  let y = 0;
  for (let cardPos = 0; cardPos < length; cardPos += 1) {
    tops.push(y);
    if (cardPos < length - 1) {
      y += cardPos < hidden ? downStep : step;
    }
  }
  return { tops, height: tops[tops.length - 1] + CARD_HEIGHT };
}

export function renderCard(state, column, cardPos, options = {}) {
  const { selection = null, hint = null } = options;
  const card = state.cascades[column][cardPos];
  const covered = cardPos < state.cascades[column].length - 1;
  const up = isFaceUp(state, column, cardPos);
  const color = cardColor(card);
  const layout = stackTops(state.cascades[column].length, state.faceUp[column]);
  const classes = ['spa-sp-card', up ? 'is-up' : 'is-down'];
  if (up) classes.push(`is-${color}`);
  if (covered) classes.push('is-covered');
  if (!covered) classes.push('is-top');
  if (selectedAt(selection, column, cardPos)) classes.push('is-selected');
  if (hintedSourceAt(hint, column, cardPos)) classes.push('is-hint-source');

  const top = layout.tops[cardPos] ?? 0;
  const style = ` style="top:${top}px;z-index:${cardPos + 2}"`;
  const common = `type="button" class="${classes.join(' ')}" data-sp-col="${column}" data-sp-pos="${cardPos}"${style}`;

  if (!up) {
    return `<button ${common} data-sp-card="covered" aria-label="第 ${column + 1} 列第 ${cardPos + 1} 张，暗牌"><span class="spa-sp-back-frame" aria-hidden="true"></span></button>`;
  }

  const rank = formatCardLabel(card).slice(0, -1);
  return `<button ${common} data-sp-card="${card}" aria-label="第 ${column + 1} 列第 ${cardPos + 1} 张，${cardAriaLabel(card)}">
    <span class="spa-sp-card-corner"><span class="spa-sp-card-rank">${rank}</span><span class="spa-sp-card-suit">${suitGlyph(cardSuit(card))}</span></span>
    <span class="spa-sp-card-center" aria-hidden="true">${suitGlyph(cardSuit(card))}</span>
  </button>`;
}

export function renderColumn(state, column, options = {}) {
  const { selection = null, hint = null } = options;
  const cascade = state.cascades[column];
  const up = state.faceUp[column];
  const layout = stackTops(cascade.length, up);
  const hintedTarget = Boolean(hint && hint.to && hint.to.column === column);
  const classes = ['spa-sp-column'];
  if (cascade.length === 0) classes.push('is-empty');
  if (selection && selection.column === column) classes.push('has-selection');
  if (hintedTarget) classes.push('is-hint-target');
  const cards = cascade
    .map((_, cardPos) => renderCard(state, column, cardPos, { selection, hint }))
    .join('');
  const empty = cascade.length === 0
    ? `<button type="button" class="spa-sp-empty" data-sp-col="${column}" aria-label="第 ${column + 1} 列，空列">＋</button>`
    : '';
  return `<div class="${classes.join(' ')}" data-sp-col="${column}" style="height:${layout.height}px" role="group" aria-label="第 ${column + 1} 列，共 ${cascade.length} 张，${up} 张明牌">${cards}${empty}</div>`;
}

export function renderBoard(state, options = {}) {
  const columns = Array.from({ length: COLUMN_COUNT }, (_, column) =>
    renderColumn(state, column, options),
  ).join('');
  return `<div class="spa-sp-board" role="group" aria-label="蜘蛛纸牌牌列">${columns}</div>`;
}

export function renderModeSwitch(state) {
  return `
    <div class="spa-sp-modes" role="group" aria-label="花色难度">
      ${[1, 2, 4]
        .map(
          (mode) =>
            `<button type="button" class="spa-sp-mode${state.mode === mode ? ' is-active' : ''}" data-act="mode" data-sp-mode="${mode}" aria-label="${mode} 花色难度${state.mode === mode ? '，当前' : ''}" aria-pressed="${state.mode === mode ? 'true' : 'false'}"><span class="spa-sp-mode-num">${mode}</span><span class="spa-sp-mode-unit">花</span></button>`,
        )
        .join('')}
    </div>
  `;
}

export function renderStock(state, options = {}) {
  const { hint = null } = options;
  const rounds = state.stock.length / 10;
  const activeRounds = Math.max(0, Math.min(STOCK_ROUNDS, Math.round(rounds)));
  const piles = Array.from({ length: STOCK_ROUNDS }, (_, index) => {
    const active = index < activeRounds;
    return `<span class="spa-sp-stock-pile${active ? ' is-active' : ''}"${active ? '' : ' aria-hidden="true"'}></span>`;
  }).join('');
  const hintClass = hint && hint.stock ? ' is-hint-stock' : '';
  return `
    <button type="button" class="spa-sp-stock${hintClass}" data-act="deal" aria-label="库存发牌，剩余 ${activeRounds} 叠，每叠 10 张"${activeRounds === 0 ? ' aria-disabled="true"' : ''}>
      <span class="spa-sp-stock-visual" aria-hidden="true">${piles}</span>
      <span class="spa-sp-stock-label">库存 <strong>${activeRounds}</strong> 叠</span>
    </button>
  `;
}

export function renderStatus(state) {
  const pips = Array.from({ length: 8 }, (_, index) =>
    `<span class="spa-sp-pip${index < state.completedRuns ? ' is-done' : ''}"></span>`,
  ).join('');
  return `
    <div class="spa-sp-status" aria-label="牌局状态">
      <div class="spa-sp-stat spa-sp-runs"><span class="spa-sp-stat-label">收组</span><span class="spa-sp-stat-value">${state.completedRuns}/8</span><span class="spa-sp-pips" aria-hidden="true">${pips}</span></div>
      <div class="spa-sp-stat"><span class="spa-sp-stat-label">步数</span><span class="spa-sp-stat-value" data-role="moves">${state.moves}</span></div>
      <div class="spa-sp-stat"><span class="spa-sp-stat-label">用时</span><span class="spa-sp-stat-value" data-role="elapsed">${formatElapsed(state.elapsedMs)}</span></div>
      <div class="spa-sp-stat"><span class="spa-sp-stat-label">胜局</span><span class="spa-sp-stat-value" data-role="wins">${state.wins}</span></div>
    </div>
  `;
}

export function renderActions(state, options = {}) {
  const { replayArmed = false, newArmed = false } = options;
  const canUndo = state.undoStack.length > 0;
  const modeIcon = iconSvg(state.interaction === 'smart' ? 'modeSmart' : 'modeTap', {
    size: 13,
    strokeWidth: 2,
  });
  return `
    <div class="spa-sp-actions">
      <button type="button" class="spa-btn spa-btn-sm spa-sp-btn" data-act="undo" ${canUndo ? '' : 'disabled'} aria-label="撤回上一步">${iconSvg('undo', { size: 13, strokeWidth: 2 })}<span>撤回 (${state.undoStack.length})</span></button>
      <button type="button" class="spa-btn spa-btn-sm spa-sp-btn" data-act="hint" aria-label="提示最佳可走步">${iconSvg('sparkle', { size: 13, strokeWidth: 2 })}<span>提示</span></button>
      <button type="button" class="spa-btn spa-btn-sm spa-sp-btn spa-sp-mode-btn" data-act="interaction" aria-label="切换智能或点选模式" aria-pressed="${state.interaction === 'smart' ? 'true' : 'false'}">${modeIcon}<span>${state.interaction === 'smart' ? '智能' : '点选'}</span></button>
      <button type="button" class="spa-btn spa-btn-sm spa-sp-btn${replayArmed ? ' is-armed' : ''}" data-act="replay" aria-label="重玩同一牌局">${replayArmed ? '确认?' : `${iconSvg('replay', { size: 13, strokeWidth: 2 })}<span>重玩</span>`}</button>
      <button type="button" class="spa-btn spa-btn-sm spa-sp-btn${newArmed ? ' is-armed' : ''}" data-act="new" aria-label="开始新牌局">${newArmed ? '确认?' : `${iconSvg('newGame', { size: 13, strokeWidth: 2 })}<span>新局</span>`}</button>
    </div>
  `;
}

export function renderSelectionHint(selection) {
  if (!selection) return '';
  return `<div class="spa-sp-select-hint" data-role="selection-hint">已选 ${selection.count} 张 · 点目标牌列放下</div>`;
}

export function renderVictory(state) {
  if (state.status !== 'won') return '';
  return `
    <div class="spa-sp-victory-backdrop" role="status" aria-label="胜利">
      <section class="spa-sp-victory">
        <div class="spa-sp-victory-icon">${iconSvg('trophy', { size: 28, strokeWidth: 2 })}</div>
        <h2 class="spa-sp-victory-title">八组收齐！</h2>
        <p class="spa-sp-victory-sub">${state.mode} 花色 · ${state.moves} 步 · ${formatElapsed(state.elapsedMs)} · 累计胜局 ${state.wins}</p>
        <div class="spa-sp-victory-actions">
          <button type="button" class="spa-btn spa-btn-primary spa-btn-sm" data-act="overlay-new">再来一局</button>
          <button type="button" class="spa-btn spa-btn-sm" data-act="replay">重玩本局</button>
        </div>
      </section>
    </div>
  `;
}

export function renderTip(state) {
  return `<div class="spa-sp-tip">${state.interaction === 'smart' ? '智能模式点牌自动择优落位' : '点选模式先点牌，再点目标列'} · H 提示 · Z 撤回 · M 模式 · D 发牌 · N 新局</div>`;
}

export function renderMarkup(state, options = {}) {
  const {
    selection = null,
    hint = null,
    replayArmed = false,
    newArmed = false,
  } = options;
  return `
    <div class="spa-sp">
      <div class="spa-sp-top">
        <div class="spa-sp-head">
          ${renderModeSwitch(state)}
          ${renderStock(state, { hint })}
        </div>
        ${renderStatus(state)}
        ${renderActions(state, { replayArmed, newArmed })}
        ${renderSelectionHint(selection)}
      </div>
      ${renderBoard(state, { selection, hint })}
      ${renderTip(state)}
      ${renderVictory(state)}
    </div>
  `;
}

export const SPIDER_COLUMN_COUNT = COLUMN_COUNT;
export const SPIDER_COMPLETE_RUN_LENGTH = COMPLETE_RUN_LENGTH;
export const SPIDER_SUIT_GLYPHS = SUIT_GLYPHS;
export { cardRank };
