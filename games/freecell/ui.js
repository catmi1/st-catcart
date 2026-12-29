/**
 * FreeCell presentation layer. Pure string rendering only: the controller
 * owns event handling, timers, persistence and lifecycle.
 *
 * The 360px portrait layout uses eight equal cascade columns and a single
 * eight-slot top row: four free cells followed by four foundations.
 */

const query = new URL(import.meta.url).search;
const { renderResult } = await import(new URL(`../../shell/result.js${query}`, import.meta.url).href);
const { iconSvg } = await import(
  new URL(`../../shell/icons.js${query}`, import.meta.url).href
);
const {
  CASCADE_COUNT,
  FREECELL_COUNT,
  FOUNDATION_COUNT,
  cardColor,
  cardRank,
  cardSuit,
  formatCardLabel,
  isTriviallyWinnable,
  isFreecellStuck,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const { FREECELL_TUTORIAL_LESSONS } = await import(
  new URL(`./tutorial.js${query}`, import.meta.url).href
);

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

/**
 * Parses a user-entered deal number into a uint32 seed. Accepts optional '#',
 * surrounding whitespace, mixed case and 1-7 base-36 digits. Returns null for
 * anything that cannot round-trip through formatDealNumber().
 */
export function parseDealNumber(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  if (typeof raw === 'number' && !Number.isFinite(raw)) return null;
  const clean = String(raw).trim().replace(/^#/, '');
  if (!/^[0-9A-Za-z]{1,7}$/.test(clean)) return null;
  const seed = parseInt(clean, 36);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return null;
  return seed;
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

function isHintSource(hint, zone, index, cardPos = null) {
  if (!hint || hint.kind !== 'move' || !hint.from) return false;
  if (hint.from.zone !== zone || hint.from.index !== index) return false;
  if (zone === 'cascade') {
    const start = Number.isInteger(hint.from.cardPos) ? hint.from.cardPos : Number.MAX_SAFE_INTEGER;
    return Number.isInteger(cardPos) && cardPos >= start;
  }
  return true;
}

function isHintTarget(hint, zone, index) {
  return Boolean(hint && hint.kind === 'move' && hint.to && hint.to.zone === zone && hint.to.index === index);
}

export function renderCard(card, columnIndex, cardPos, selection = null, { isCovered = false, hint = null } = {}) {
  const color = cardColor(card);
  const classes = ['spa-fc-card', `is-${color}`];
  if (isCovered) classes.push('is-covered');
  if (isSelected(selection, 'cascade', columnIndex, cardPos)) classes.push('is-selected');
  if (isHintSource(hint, 'cascade', columnIndex, cardPos)) classes.push('is-hint-source');
  if (!isCovered && isHintTarget(hint, 'cascade', columnIndex)) classes.push('is-hint-target');
  const center = isCovered
    ? ''
    : `<span class="spa-fc-card-center" aria-hidden="true">${SUIT_GLYPHS[cardSuit(card)]}</span>`;
  return `<button type="button" class="${classes.join(' ')}" data-fc-zone="cascade" data-fc-index="${columnIndex}" data-fc-pos="${cardPos}" data-card="${card}" aria-label="第 ${columnIndex + 1} 列第 ${cardPos + 1} 张，${cardAriaLabel(card)}">
    <span class="spa-fc-card-head"><span class="spa-fc-card-rank">${formatCardLabel(card).slice(0, -1)}</span><span class="spa-fc-card-suit">${SUIT_GLYPHS[cardSuit(card)]}</span></span>
    ${center}
  </button>`;
}

export function renderFreecell(card, index, selection = null, hint = null) {
  const selected = isSelected(selection, 'freecell', index);
  const hintSrc = isHintSource(hint, 'freecell', index);
  const hintDst = isHintTarget(hint, 'freecell', index);
  const extra = `${selected ? ' is-selected' : ''}${hintSrc ? ' is-hint-source' : ''}${hintDst ? ' is-hint-target' : ''}`;
  if (card === null) {
    return `<button type="button" class="spa-fc-slot spa-fc-freecell is-empty${extra}" data-fc-zone="freecell" data-fc-index="${index}" aria-label="空当 ${index + 1}，空"><span class="spa-fc-slot-mark">＋</span></button>`;
  }
  return `<button type="button" class="spa-fc-slot spa-fc-freecell is-filled ${cardColor(card) === 'red' ? 'is-red' : 'is-black'}${extra}" data-fc-zone="freecell" data-fc-index="${index}" data-card="${card}" aria-label="空当 ${index + 1}，${cardAriaLabel(card)}">
    <span class="spa-fc-slot-rank">${formatCardLabel(card).slice(0, -1)}</span>
    <span class="spa-fc-slot-suit">${SUIT_GLYPHS[cardSuit(card)]}</span>
  </button>`;
}

export function renderFoundation(height, index, hint = null) {
  const suit = SUIT_GLYPHS[index] || '';
  const hintDst = isHintTarget(hint, 'foundation', index) ? ' is-hint-target' : '';
  if (height <= 0) {
    return `<button type="button" class="spa-fc-slot spa-fc-foundation is-empty${hintDst}" data-fc-zone="foundation" data-fc-index="${index}" aria-label="${suit} 收牌区，空"><span class="spa-fc-slot-watermark" aria-hidden="true">${suit}</span></button>`;
  }
  const topCard = index * 13 + (height - 1);
  return `<button type="button" class="spa-fc-slot spa-fc-foundation is-filled ${cardColor(topCard) === 'red' ? 'is-red' : 'is-black'}${hintDst}" data-fc-zone="foundation" data-fc-index="${index}" data-card="${topCard}" aria-label="${suit} 收牌区，已收 ${height} 张，最上面 ${cardAriaLabel(topCard)}">
    <span class="spa-fc-slot-rank">${formatCardLabel(topCard).slice(0, -1)}</span>
    <span class="spa-fc-slot-suit">${suit}</span>
  </button>`;
}

export function renderTopZone(state, selection = null, hint = null) {
  const freecells = state.freecells
    .map((card, index) => renderFreecell(card, index, selection, hint))
    .join('');
  const foundations = state.foundations
    .map((height, index) => renderFoundation(height, index, hint))
    .join('');
  return `<div class="spa-fc-slots" role="group" aria-label="空当与收牌区">${freecells}${foundations}</div>`;
}

export function renderMeta(state) {
  const dealNumber = formatDealNumber(state.dealSeed);
  return `
    <div class="spa-fc-meta" aria-label="牌局状态">
      <button type="button" class="spa-fc-stat spa-fc-stat-deal spa-fc-deal-btn" data-act="deal-modal" aria-label="牌局号 ${dealNumber}，点击复制或跳局">
        <span class="spa-fc-stat-label">#牌局号 ↗</span>
        <span class="spa-fc-stat-value" data-role="deal-number">${dealNumber}</span>
      </button>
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
      <button type="button" class="spa-fc-stat spa-fc-tut-btn" data-act="tutorial" aria-label="查看空当接龙新手教程">
        <span class="spa-fc-stat-label">玩法</span>
        <span class="spa-fc-stat-value">教程</span>
      </button>
    </div>
  `;
}

export function renderActions(state, options = {}) {
  const { resetArmed = false, newArmed = false, hintBusy = false } = options;
  const canUndo = state.status === 'playing' && state.undoStack.length > 0;
  const canHint = state.status === 'playing' && !hintBusy;
  return `
    <div class="spa-fc-actions spa-dock" role="group" aria-label="空当接龙操作">
      <div class="spa-fc-mode" role="group" aria-label="智能或点选模式">
        <button type="button" class="spa-fc-mode-btn${state.mode === 'smart' ? ' is-active is-soft' : ''}" data-act="mode" data-mode="smart" aria-pressed="${state.mode === 'smart' ? 'true' : 'false'}"><span>智能</span></button>
        <button type="button" class="spa-fc-mode-btn${state.mode === 'manual' ? ' is-active is-soft' : ''}" data-act="mode" data-mode="manual" aria-pressed="${state.mode === 'manual' ? 'true' : 'false'}"><span>点选</span></button>
      </div>
      <button type="button" class="spa-key spa-fc-btn${newArmed ? ' is-armed' : ''}" data-act="new" aria-label="开始新牌局"><span>${newArmed ? '再点确认' : '新局'}</span></button>
      <button type="button" class="spa-key spa-fc-btn${resetArmed ? ' is-armed' : ''}" data-act="replay" aria-label="重玩同一牌局"><span>${resetArmed ? '再点确认' : '重玩'}</span></button>
      <button type="button" class="spa-key spa-fc-btn" data-act="hint" ${canHint ? '' : 'disabled'} aria-label="提示最佳走法"><span>${hintBusy ? '算步' : '提示'}</span></button>
      <button type="button" class="spa-key spa-fc-btn" data-act="undo" ${canUndo ? '' : 'disabled'} aria-label="撤回"><span>撤回</span></button>
    </div>
  `;
}

export function renderAutoBanner(state) {
  if (state.status !== 'playing' || !isTriviallyWinnable(state)) return '';
  return `
    <button type="button" class="spa-fc-autobar" data-act="auto" aria-label="一键自动收牌">
      <span class="spa-fc-autobar-main">${iconSvg('sparkle', { size: 16, strokeWidth: 2 })}<span>一键自动收牌</span></span>
      <span class="spa-fc-autobar-sub">牌列已排好，直接清空牌桌</span>
    </button>
  `;
}

export function renderVictory(state) {
  const won = state.status === 'won';
  if (!won && !isFreecellStuck(state)) return '';
  const replay = ['replay', '重玩本局', 'replay'];
  const undo = state.undoStack.length ? [['undo', '撤回一步', 'undo']] : [];
  return renderResult({
    outcome: won ? 'won' : 'stuck',
    role: won ? 'victory' : 'stuck',
    icon: won ? 'trophy' : 'undo',
    title: won ? '清空牌桌！' : '没有可走的牌了',
    summary: `${state.moves} 步 · 用时 ${formatElapsed(state.elapsedMs)} · 累计胜局 ${state.wins}`,
    actions: won
      ? [['overlay-new', '再来一局', 'newGame'], replay, ['view-board', '查看牌桌']]
      : [...undo, replay, ['overlay-new', '新开一局', 'newGame']],
  });
}

export function renderSelectionHint() {
  return '';
}

export function renderCascades(state, selection = null, hint = null) {
  const columns = state.cascades
    .map((cascade, index) => {
      const cards = cascade
        .map((card, cardPos) => renderCard(card, index, cardPos, selection, {
          isCovered: cardPos < cascade.length - 1,
          hint,
        }))
        .join('');
      const hintedTarget = isHintTarget(hint, 'cascade', index);
      const classes = [
        'spa-fc-cascade',
        cascade.length === 0 ? 'is-empty' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const empty = cascade.length === 0
        ? `<button type="button" class="spa-fc-empty-cascade${hintedTarget ? ' is-hint-target' : ''}" data-fc-zone="cascade" data-fc-index="${index}" aria-label="第 ${index + 1} 列，空">＋</button>`
        : '';
      return `<div class="${classes}" data-fc-zone="cascade" data-fc-index="${index}" role="group" aria-label="第 ${index + 1} 列，共 ${cascade.length} 张">${cards}${empty}</div>`;
    })
    .join('');
  return `<div class="spa-fc-cascades" role="group" aria-label="牌列">${columns}</div>`;
}

function renderTutorialModal({ tutorialOpen = false, tutorialIndex = 0 } = {}) {
  if (!tutorialOpen) return '';
  const idx = Math.max(0, Math.min(FREECELL_TUTORIAL_LESSONS.length - 1, Number(tutorialIndex) || 0));
  const lesson = FREECELL_TUTORIAL_LESSONS[idx];
  const isLast = idx === FREECELL_TUTORIAL_LESSONS.length - 1;
  return `
    <div class="spa-fc-modal-backdrop" data-role="tut-backdrop">
      <section class="spa-fc-modal spa-fc-tut-modal" role="dialog" aria-modal="true" aria-labelledby="spa-fc-tut-title">
        <div class="spa-fc-modal-head">
          <h2 class="spa-fc-modal-title" id="spa-fc-tut-title">空当接龙 · 新手教程</h2>
          <button type="button" class="spa-fc-modal-x" data-act="tut-close" aria-label="关闭新手教程">${iconSvg('close', { size: 16, strokeWidth: 2 })}</button>
        </div>
        <div class="spa-fc-tut-tabs" role="tablist">
          ${FREECELL_TUTORIAL_LESSONS.map((item, i) => `
            <button type="button" role="tab" aria-selected="${i === idx ? 'true' : 'false'}" class="spa-fc-tut-tab${i === idx ? ' is-active' : ''}" data-act="tut-step" data-step="${i}">${escapeHtml(item.tab)}</button>
          `).join('')}
        </div>
        <div class="spa-fc-tut-body">
          <h3 class="spa-fc-tut-heading">${escapeHtml(lesson.title)}</h3>
          <p class="spa-fc-tut-desc">${lesson.desc}</p>
          ${lesson.visual}
          <div class="spa-fc-tut-tip">小贴士：${escapeHtml(lesson.tip)}</div>
        </div>
        <div class="spa-fc-tut-foot">
          <button type="button" class="spa-btn spa-btn-sm" data-act="tut-prev" ${idx === 0 ? 'disabled' : ''}>上一页</button>
          <button type="button" class="spa-btn spa-btn-primary spa-btn-sm" data-act="${isLast ? 'tut-close' : 'tut-next'}">${isLast ? '懂了，开玩！' : '下一页'}</button>
        </div>
      </section>
    </div>
  `;
}

function renderDealModal(state, { dealModalOpen = false, dealInput = '', dealError = '' } = {}) {
  if (!dealModalOpen) return '';
  const current = formatDealNumber(state.dealSeed);
  const canWarn = state.status === 'playing' && state.moves > 0;
  const errorHtml = dealError
    ? `<div class="spa-fc-deal-error" data-role="deal-error" role="alert">${escapeHtml(dealError)}</div>`
    : '';
  return `
    <div class="spa-fc-modal-backdrop" data-role="deal-backdrop">
      <section class="spa-fc-modal" role="dialog" aria-modal="true" aria-labelledby="spa-fc-deal-title">
        <div class="spa-fc-modal-head">
          <h2 class="spa-fc-modal-title" id="spa-fc-deal-title">指定牌局 / 跳局</h2>
          <button type="button" class="spa-fc-modal-x" data-act="deal-cancel" aria-label="关闭跳局窗口">${iconSvg('close', { size: 16, strokeWidth: 2 })}</button>
        </div>
        <div class="spa-fc-modal-current">
          <span>当前：<strong data-role="current-deal">${current}</strong></span>
          <button type="button" class="spa-btn spa-btn-sm spa-fc-copy-btn" data-act="deal-copy">${iconSvg('copy', { size: 14, strokeWidth: 2 })}<span>复制</span></button>
        </div>
        <form class="spa-fc-deal-form" data-role="deal-form">
          <label class="spa-fc-deal-label" for="spa-fc-deal-input">牌局号</label>
          <input
            id="spa-fc-deal-input"
            type="text"
            class="spa-fc-deal-input"
            data-role="deal-input"
            value="${escapeHtml(dealInput)}"
            placeholder="输入牌局号，如 ${current} 或 1"
            autocomplete="off"
            spellcheck="false"
            ${dealError ? 'aria-invalid="true"' : ''}
          />
          ${errorHtml}
          <div class="spa-fc-deal-hint">
            支持 0 ~ 1Z141Z3（不区分大小写）
            ${canWarn ? '<span class="spa-fc-deal-warn">跳转将开启新局，清空当前进度</span>' : ''}
          </div>
          <div class="spa-fc-deal-actions">
            <button type="button" class="spa-btn spa-btn-sm spa-fc-deal-cancel" data-act="deal-cancel">取消</button>
            <button type="submit" class="spa-btn spa-btn-primary spa-btn-sm spa-fc-deal-submit">确认跳局</button>
          </div>
        </form>
      </section>
    </div>
  `;
}

export function renderMarkup(state, options = {}) {
  const {
    selection = null,
    hint = null,
    hintBusy = false,
    resetArmed = false,
    newArmed = false,
    dealModalOpen = false,
    dealInput = '',
    dealError = '',
    tutorialOpen = false,
    tutorialIndex = 0,
  } = options;
  const selectionForRender =
    selection && selection.zone
      ? {
          zone: selection.zone,
          index: selection.index,
          cardPos: selection.cardPos,
          count: selection.count || 1,
        }
      : null;
  const hasMoveHint = Boolean(hint && hint.kind === 'move');
  const result = options.resultHidden || options.dealModalOpen || options.tutorialOpen ? '' : renderVictory(state);
  return `
    <div class="spa-fc${hasMoveHint ? ' has-hint' : ''}"${result ? ' inert' : ''}>
      <div class="spa-fc-top">
        ${renderMeta(state)}
        ${renderActions(state, { resetArmed, newArmed, hintBusy })}
        ${renderAutoBanner(state)}
        ${renderTopZone(state, selectionForRender, hint)}
      </div>
      ${renderCascades(state, selectionForRender, hint)}
      <div class="spa-fc-tip">智能模式点牌自动找位置 · 点选模式先点牌再点目标 · H 提示 · Z 撤回 · M 模式 · A 收牌</div>
      ${renderDealModal(state, { dealModalOpen, dealInput, dealError })}
      ${renderTutorialModal({ tutorialOpen, tutorialIndex })}
    </div>
    ${result}
  `;
}

export const FREECELL_CASCADE_COUNT = CASCADE_COUNT;
export const FREECELL_FREECELL_COUNT = FREECELL_COUNT;
export const FREECELL_FOUNDATION_COUNT = FOUNDATION_COUNT;
export const FREECELL_SUIT_GLYPHS = SUIT_GLYPHS;
export { cardRank };