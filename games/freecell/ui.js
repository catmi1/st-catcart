/**
 * FreeCell presentation layer. Pure string rendering only: the controller
 * owns event handling, timers, persistence and lifecycle.
 *
 * The 360px portrait layout uses eight equal cascade columns and a single
 * eight-slot top row: four free cells followed by four foundations.
 */

const query = new URL(import.meta.url).search;
const {
  CASCADE_COUNT,
  FREECELL_COUNT,
  FOUNDATION_COUNT,
  cardColor,
  cardRank,
  cardSuit,
  formatCardLabel,
  isTriviallyWinnable,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

const SUIT_GLYPHS = ['♠', '♥', '♣', '♦'];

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

export function formatDealNumber(dealSeed) {
  return `#${String((Number(dealSeed) >>> 0).toString(36).toUpperCase()).padStart(7, '0')}`;
}

export function cardAriaLabel(card) {
  return `${formatCardLabel(card)}，${cardColor(card) === 'red' ? '红' : '黑'}色`;
}

function isSelected(selection, zone, index, cardPos = null) {
  if (!selection || selection.zone !== zone || selection.index !== index) return false;
  if (zone === 'cascade') {
    const start = Number.isInteger(selection.cardPos)
      ? selection.cardPos
      : Number.MAX_SAFE_INTEGER;
    return Number.isInteger(cardPos) && cardPos >= start;
  }
  return true;
}

export function renderCard(card, columnIndex, cardPos, selection = null) {
  const color = cardColor(card);
  const classes = ['spa-fc-card', `is-${color}`];
  if (isSelected(selection, 'cascade', columnIndex, cardPos)) classes.push('is-selected');
  return `<button type="button" class="${classes.join(' ')}" data-fc-zone="cascade" data-fc-index="${columnIndex}" data-fc-pos="${cardPos}" data-card="${card}" aria-label="第 ${columnIndex + 1} 列第 ${cardPos + 1} 张，${cardAriaLabel(card)}">
    <span class="spa-fc-card-head"><span class="spa-fc-card-rank">${formatCardLabel(card).slice(0, -1)}</span><span class="spa-fc-card-suit">${SUIT_GLYPHS[cardSuit(card)]}</span></span>
    <span class="spa-fc-card-center" aria-hidden="true">${SUIT_GLYPHS[cardSuit(card)]}</span>
  </button>`;
}

export function renderFreecell(card, index, selection = null) {
  const selected = isSelected(selection, 'freecell', index);
  if (card === null) {
    return `<button type="button" class="spa-fc-slot spa-fc-freecell is-empty${selected ? ' is-selected' : ''}" data-fc-zone="freecell" data-fc-index="${index}" aria-label="空当 ${index + 1}，空"><span class="spa-fc-slot-mark">＋</span></button>`;
  }
  return `<button type="button" class="spa-fc-slot spa-fc-freecell is-filled ${cardColor(card) === 'red' ? 'is-red' : 'is-black'}${selected ? ' is-selected' : ''}" data-fc-zone="freecell" data-fc-index="${index}" data-card="${card}" aria-label="空当 ${index + 1}，${cardAriaLabel(card)}">
    <span class="spa-fc-slot-rank">${formatCardLabel(card).slice(0, -1)}</span>
    <span class="spa-fc-slot-suit">${SUIT_GLYPHS[cardSuit(card)]}</span>
  </button>`;
}

export function renderFoundation(height, index) {
  const suit = SUIT_GLYPHS[index] || '';
  if (height <= 0) {
    return `<button type="button" class="spa-fc-slot spa-fc-foundation is-empty" data-fc-zone="foundation" data-fc-index="${index}" aria-label="${suit} 收牌区，空"><span class="spa-fc-slot-watermark" aria-hidden="true">${suit}</span></button>`;
  }
  const topCard = index * 13 + (height - 1);
  return `<button type="button" class="spa-fc-slot spa-fc-foundation is-filled ${cardColor(topCard) === 'red' ? 'is-red' : 'is-black'}" data-fc-zone="foundation" data-fc-index="${index}" data-card="${topCard}" aria-label="${suit} 收牌区，已收 ${height} 张，最上面 ${cardAriaLabel(topCard)}">
    <span class="spa-fc-slot-rank">${formatCardLabel(topCard).slice(0, -1)}</span>
    <span class="spa-fc-slot-suit">${suit}</span>
  </button>`;
}

export function renderTopZone(state, selection = null) {
  const freecells = state.freecells
    .map((card, index) => renderFreecell(card, index, selection))
    .join('');
  const foundations = state.foundations
    .map((height, index) => renderFoundation(height, index))
    .join('');
  return `<div class="spa-fc-slots" role="group" aria-label="空当与收牌区">${freecells}${foundations}</div>`;
}

export function renderMeta(state) {
  return `
    <div class="spa-fc-meta" aria-label="牌局状态">
      <div class="spa-fc-stat spa-fc-stat-deal">
        <span class="spa-fc-stat-label">#牌局号</span>
        <span class="spa-fc-stat-value" data-role="deal-number">${formatDealNumber(state.dealSeed)}</span>
      </div>
      <div class="spa-fc-stat">
        <span class="spa-fc-stat-label">步数</span>
        <span class="spa-fc-stat-value" data-role="moves">${state.moves}</span>
      </div>
      <div class="spa-fc-stat">
        <span class="spa-fc-stat-label">用时</span>
        <span class="spa-fc-stat-value" data-role="elapsed">${formatElapsed(state.elapsedMs)}</span>
      </div>
      <div class="spa-fc-stat">
        <span class="spa-fc-stat-label">胜局</span>
        <span class="spa-fc-stat-value" data-role="wins">${state.wins}</span>
      </div>
    </div>
  `;
}

export function renderActions(state, options = {}) {
  const { resetArmed = false, newArmed = false } = options;
  const canUndo = state.status === 'playing' && state.undoStack.length > 0;
  const modeLabel = state.mode === 'smart' ? '⚡ 智能' : '👆 点选';
  return `
    <div class="spa-fc-actions">
      <button type="button" class="spa-btn spa-btn-sm spa-fc-btn" data-act="undo" ${canUndo ? '' : 'disabled'} aria-label="撤回">↩ 撤回 (${state.undoStack.length})</button>
      <button type="button" class="spa-btn spa-btn-sm spa-fc-btn spa-fc-mode-btn" data-act="mode" aria-label="切换智能或点选模式" aria-pressed="${state.mode === 'smart' ? 'true' : 'false'}">${modeLabel}</button>
      <button type="button" class="spa-btn spa-btn-sm spa-fc-btn ${resetArmed ? 'is-armed' : ''}" data-act="replay" aria-label="重玩同一牌局">${resetArmed ? '再点确认' : '🔁 重玩'}</button>
      <button type="button" class="spa-btn spa-btn-sm spa-fc-btn ${newArmed ? 'is-armed' : ''}" data-act="new" aria-label="开始新牌局">${newArmed ? '再点确认' : '🆕 新局'}</button>
    </div>
  `;
}

export function renderAutoBanner(state) {
  if (state.status !== 'playing' || !isTriviallyWinnable(state)) return '';
  return `
    <button type="button" class="spa-fc-autobar" data-act="auto" aria-label="一键自动收牌">
      <span class="spa-fc-autobar-main">✨ 一键自动收牌</span>
      <span class="spa-fc-autobar-sub">牌列已排好，直接清空牌桌</span>
    </button>
  `;
}

export function renderVictory(state) {
  if (state.status !== 'won') return '';
  return `
    <div class="spa-fc-victory" data-role="victory" role="status">
      <div class="spa-fc-victory-title">🎉 清空牌桌！</div>
      <div class="spa-fc-victory-sub">${state.moves} 步 · ${formatElapsed(state.elapsedMs)} · 累计胜局 ${state.wins}</div>
      <div class="spa-fc-victory-actions">
        <button type="button" class="spa-btn spa-btn-primary spa-btn-sm" data-act="overlay-new">🆕 再来一局</button>
        <button type="button" class="spa-btn spa-btn-sm" data-act="replay">🔁 重玩本局</button>
      </div>
    </div>
  `;
}

export function renderSelectionHint(selection) {
  if (!selection) return '';
  return `<div class="spa-fc-selection-hint" data-role="selection-hint">已选 ${selection.count} 张 · 点目标空当 / 收牌区 / 牌列放下</div>`;
}

export function renderCascades(state, selection = null) {
  const columns = state.cascades
    .map((cascade, index) => {
      const cards = cascade
        .map((card, cardPos) => renderCard(card, index, cardPos, selection))
        .join('');
      const selectedColumn = selection?.zone === 'cascade' && selection.index === index;
      const classes = [
        'spa-fc-cascade',
        cascade.length === 0 ? 'is-empty' : '',
        selectedColumn ? 'is-selected' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const empty = cascade.length === 0
        ? `<button type="button" class="spa-fc-empty-cascade" data-fc-zone="cascade" data-fc-index="${index}" aria-label="第 ${index + 1} 列，空">＋</button>`
        : '';
      return `<div class="${classes}" data-fc-zone="cascade" data-fc-index="${index}" role="group" aria-label="第 ${index + 1} 列，共 ${cascade.length} 张">${cards}${empty}</div>`;
    })
    .join('');
  return `<div class="spa-fc-cascades" role="group" aria-label="牌列">${columns}</div>`;
}

export function renderMarkup(state, options = {}) {
  const { selection = null, resetArmed = false, newArmed = false } = options;
  const selectionForRender =
    selection && selection.zone
      ? {
          zone: selection.zone,
          index: selection.index,
          cardPos: selection.cardPos,
          count: selection.count || 1,
        }
      : null;
  return `
    <div class="spa-fc">
      <div class="spa-fc-top">
        ${renderMeta(state)}
        ${renderActions(state, { resetArmed, newArmed })}
        ${renderAutoBanner(state)}
        ${renderVictory(state)}
        ${renderTopZone(state, selectionForRender)}
        ${renderSelectionHint(selectionForRender)}
      </div>
      ${renderCascades(state, selectionForRender)}
      <div class="spa-fc-tip">智能模式点牌自动找位置 · 点选模式先点牌再点目标 · Z 撤回 · M 模式 · A 收牌 · R 新局</div>
    </div>
  `;
}

export const FREECELL_CASCADE_COUNT = CASCADE_COUNT;
export const FREECELL_FREECELL_COUNT = FREECELL_COUNT;
export const FREECELL_FOUNDATION_COUNT = FOUNDATION_COUNT;
export const FREECELL_SUIT_GLYPHS = SUIT_GLYPHS;
export { cardRank };