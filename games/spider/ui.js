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
const { SPIDER_TUTORIAL_LESSONS } = await import(
  new URL(`./tutorial.js${query}`, import.meta.url).href
);

const SUIT_GLYPHS = ['♠', '♥', '♣', '♦'];
const CARD_HEIGHT = 46;
const LANDSCAPE_CARD_HEIGHT = 62;
/* Vertical budgets mirror the board's usable height: portrait tops out around
 * 420px so a long run still reads clearly, while landscape cards are small
 * enough (62px) that the usual 5-down/7-up deal fits one 224px column. */
const PORTRAIT_STACK_BUDGET = 420;
const LANDSCAPE_STACK_BUDGET = 480;
const LANDSCAPE_STACK_STEP = 22;
const LANDSCAPE_DOWN_STEP = 6;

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

/**
 * Tops for absolutely positioned cards; compresses deep columns in place.
 * Both the vertical budget and the physical card height are injectable so the
 * portrait board and the landscape big-table cards share one layout formula.
 */
export function stackTops(length, faceUp, options = {}) {
  const opts = typeof options === 'number' ? { budget: options } : (options || {});
  const cardHeight =
    Number.isFinite(Number(opts.cardHeight)) && Number(opts.cardHeight) > 0
      ? Number(opts.cardHeight)
      : CARD_HEIGHT;
  const budget =
    Number.isFinite(Number(opts.budget)) && Number(opts.budget) > cardHeight
      ? Number(opts.budget)
      : PORTRAIT_STACK_BUDGET;
  if (length <= 0) return { tops: [], height: cardHeight + 8 };
  const visible = Math.max(0, Math.min(length, faceUp));
  const hidden = length - visible;
  // Proportional 18px portrait / 32px landscape step; deep piles compress to
  // the budget so the illustrated frame still ends on the last card's edge.
  // Landscape can pin explicit steps so its initial 5-down/7-up deal fits one
  // un-scrolled column while portrait keeps its exact historical numbers.
  const explicitStep = Number(opts.step);
  const comfortableStep =
    Number.isFinite(explicitStep) && explicitStep > 0
      ? explicitStep
      : Math.max(12, Math.round(cardHeight * 0.4));
  let step = comfortableStep;
  if (!(Number.isFinite(explicitStep) && explicitStep > 0) && length > 7) {
    step = Math.max(8, Math.min(comfortableStep, Math.floor((budget - cardHeight) / (length - 1))));
  }
  const explicitDownStep = Number(opts.downStep);
  const downStep =
    Number.isFinite(explicitDownStep) && explicitDownStep > 0
      ? explicitDownStep
      : Math.max(5, Math.min(9, step - 4));
  const tops = [];
  let y = 0;
  for (let cardPos = 0; cardPos < length; cardPos += 1) {
    tops.push(y);
    if (cardPos < length - 1) {
      y += cardPos < hidden ? downStep : step;
    }
  }
  return { tops, height: tops[tops.length - 1] + cardHeight };
}

function layoutOptions(landscape) {
  return landscape
    ? {
        budget: LANDSCAPE_STACK_BUDGET,
        cardHeight: LANDSCAPE_CARD_HEIGHT,
        step: LANDSCAPE_STACK_STEP,
        downStep: LANDSCAPE_DOWN_STEP,
      }
    : { budget: PORTRAIT_STACK_BUDGET, cardHeight: CARD_HEIGHT };
}

export function renderCard(state, column, cardPos, options = {}) {
  const { selection = null, hint = null, landscape = false } = options;
  const card = state.cascades[column][cardPos];
  const covered = cardPos < state.cascades[column].length - 1;
  const up = isFaceUp(state, column, cardPos);
  const color = cardColor(card);
  const layout = stackTops(
    state.cascades[column].length,
    state.faceUp[column],
    layoutOptions(landscape),
  );
  const classes = ['spa-sp-card', up ? 'is-up' : 'is-down'];
  if (up) classes.push(`is-${color}`);
  if (covered) classes.push('is-covered');
  if (!covered) classes.push('is-top');
  // Only face-up cards may ever receive the crimson selection ring: hidden
  // backs above the run stay visually untouched.
  if (up && selectedAt(selection, column, cardPos)) classes.push('is-selected');
  if (up && hintedSourceAt(hint, column, cardPos)) classes.push('is-hint-source');
  if (up && !covered && hint && hint.to && hint.to.column === column) classes.push('is-hint-target');

  const top = layout.tops[cardPos] ?? 0;
  const style = ` style="top:${top}px;z-index:${cardPos + 2}"`;
  const common = `type="button" class="${classes.join(' ')}" data-sp-col="${column}" data-sp-pos="${cardPos}"${style}`;

  if (!up) {
    return `<button ${common} data-sp-card="covered" aria-label="第 ${column + 1} 列第 ${cardPos + 1} 张，暗牌"></button>`;
  }

  const rank = formatCardLabel(card).slice(0, -1);
  return `<button ${common} data-sp-card="${card}" aria-label="第 ${column + 1} 列第 ${cardPos + 1} 张，${cardAriaLabel(card)}">
    <span class="spa-sp-card-corner"><span class="spa-sp-card-rank">${rank}</span><span class="spa-sp-card-suit">${suitGlyph(cardSuit(card))}</span></span>
    <span class="spa-sp-card-center" aria-hidden="true">${suitGlyph(cardSuit(card))}</span>
  </button>`;
}

export function renderColumn(state, column, options = {}) {
  const { selection = null, hint = null, landscape = false } = options;
  const cascade = state.cascades[column];
  const up = state.faceUp[column];
  const layout = stackTops(cascade.length, up, layoutOptions(landscape));
  const hintedTarget = Boolean(hint && hint.to && hint.to.column === column);
  const classes = ['spa-sp-column'];
  if (cascade.length === 0) classes.push('is-empty');
  const cards = cascade
    .map((_, cardPos) => renderCard(state, column, cardPos, { selection, hint, landscape }))
    .join('');
  const empty = cascade.length === 0
    ? `<button type="button" class="spa-sp-empty${hintedTarget ? ' is-hint-target' : ''}" data-sp-col="${column}" aria-label="第 ${column + 1} 列，空列">＋</button>`
    : '';
  // The 1px top + bottom column border lives inside the border-box height, so
  // add 2px to keep the frame's bottom edge exactly on the last card's edge.
  return `<div class="${classes.join(' ')}" data-sp-col="${column}" style="height:${layout.height + 2}px" role="group" aria-label="第 ${column + 1} 列，共 ${cascade.length} 张，${up} 张明牌">${cards}${empty}</div>`;
}

export function renderBoard(state, options = {}) {
  const columns = Array.from({ length: COLUMN_COUNT }, (_, column) =>
    renderColumn(state, column, options),
  ).join('');
  return `<div class="spa-sp-board" role="group" aria-label="蜘蛛纸牌牌列">${columns}</div>`;
}

export function renderModeSwitch(state, options = {}) {
  const { modeArmed = null } = options;
  return `
    <div class="spa-sp-modes" role="group" aria-label="花色难度">
      ${[1, 2, 4]
        .map(
          (mode) =>
            `<button type="button" class="spa-sp-mode${state.mode === mode ? ' is-active' : ''}${Number(modeArmed) === mode ? ' is-armed' : ''}" data-act="mode" data-sp-mode="${mode}" aria-label="${mode} 花色难度${state.mode === mode ? '，当前' : ''}${Number(modeArmed) === mode ? '，再点一次确认并重开' : ''}" aria-pressed="${state.mode === mode ? 'true' : 'false'}">${mode}花</button>`,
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
    <button type="button" class="spa-sp-stock${hintClass}" data-act="deal" aria-label="库存发牌，剩余 ${activeRounds} 轮，每轮 10 张"${activeRounds === 0 ? ' disabled aria-disabled="true"' : ''}>
      <span class="spa-sp-stock-visual" aria-hidden="true">${piles}</span>
      <span class="spa-sp-stock-text">
        <span class="spa-sp-stock-title">发牌</span>
        <span class="spa-sp-stock-sub">余 <strong>${activeRounds}</strong> 轮</span>
      </span>
    </button>
  `;
}

export function renderStatus(state) {
  return `
    <div class="spa-sp-stats" aria-label="牌局状态">
      <div class="spa-sp-stat"><span class="spa-sp-stat-label">步数</span><span class="spa-sp-stat-value" data-role="moves">${state.moves}</span></div>
      <div class="spa-sp-stat"><span class="spa-sp-stat-label">用时</span><span class="spa-sp-stat-value" data-role="elapsed">${formatElapsed(state.elapsedMs)}</span></div>
      <div class="spa-sp-stat"><span class="spa-sp-stat-label">胜局</span><span class="spa-sp-stat-value" data-role="wins">${state.wins}</span></div>
    </div>
  `;
}

/** Physical eight-slot collection rack plus the three-dimensional deal deck. */
export function renderShelf(state, options = {}) {
  const { hint = null, landscape = false } = options;
  const runs = Array.isArray(state.collectedRuns) ? state.collectedRuns : [];
  const slots = Array.from({ length: 8 }, (_, index) => {
    const run = runs[index];
    if (!Array.isArray(run) || run.length === 0) {
      return '<span class="spa-sp-slot" aria-hidden="true"></span>';
    }
    const suit = cardSuit(run[0]);
    const suitColor = cardColor(run[0]);
    return `<span class="spa-sp-slot is-done" aria-label="第 ${index + 1} 组已收 ${suitGlyph(suit)}"><span class="spa-sp-slot-suit is-${suitColor}">${suitGlyph(suit)}</span></span>`;
  }).join('');
  return `
    <div class="spa-sp-shelf">
      <div class="spa-sp-shelf-runs">
        <div class="spa-sp-shelf-head">
          <span class="spa-sp-shelf-title">${landscape ? '已收' : '已收花色组 (K→A)'}</span>
          <div class="spa-sp-shelf-right">
            <button type="button" class="spa-sp-tut-pill" data-act="tutorial" aria-label="查看蜘蛛纸牌玩法教程">${landscape ? '教程' : '玩法教程'}</button>
            <span class="spa-sp-shelf-count" aria-label="已收组数 ${state.completedRuns} / 8"><strong>${state.completedRuns}</strong>/8<span class="spa-sp-shelf-unit">收组</span></span>
          </div>
        </div>
        <div class="spa-sp-shelf-slots" role="group" aria-label="已完成花色组卡槽，${state.completedRuns} / 8">${slots}</div>
      </div>
      ${renderStock(state, { hint })}
    </div>
  `;
}

export function renderActions(state, options = {}) {
  const { replayArmed = false, newArmed = false, landscape = false, hintBusy = false } = options;
  const canUndo = state.undoStack.length > 0;
  return `
    <div class="spa-sp-actions spa-dock" role="group" aria-label="蜘蛛纸牌操作">
      <button type="button" class="spa-key spa-sp-btn${newArmed ? ' is-armed' : ''}" data-act="new" aria-label="开始新牌局"><span>${newArmed ? '确认?' : '新局'}</span></button>
      <button type="button" class="spa-key spa-sp-btn${replayArmed ? ' is-armed' : ''}" data-act="replay" aria-label="重玩同一牌局"><span>${replayArmed ? '确认?' : '重玩'}</span></button>
      <button type="button" class="spa-key spa-sp-btn spa-sp-landscape-btn${landscape ? ' is-on' : ''}" data-act="landscape" aria-label="${landscape ? '切回竖屏布局' : '切换横屏大牌桌'}" aria-pressed="${landscape ? 'true' : 'false'}" title="${landscape ? '切回竖屏布局' : '切换横屏大牌桌'}"><span>${landscape ? '竖屏' : '横屏'}</span></button>
      <button type="button" class="spa-key spa-sp-btn spa-sp-mode-btn is-soft" data-act="interaction" aria-label="切换智能或点选模式" aria-pressed="${state.interaction === 'smart' ? 'true' : 'false'}"><span>${state.interaction === 'smart' ? '智能' : '点选'}</span></button>
      <button type="button" class="spa-key spa-sp-btn" data-act="hint" ${hintBusy ? 'disabled' : ''} aria-label="提示最佳可走步"><span>${hintBusy ? '算步' : '提示'}</span></button>
      <button type="button" class="spa-key spa-sp-btn" data-act="undo" ${canUndo ? '' : 'disabled'} aria-label="撤回上一步"><span>撤回</span></button>
    </div>
  `;
}

function renderTutorialModal({ tutorialOpen = false, tutorialIndex = 0 } = {}) {
  if (!tutorialOpen) return '';
  const idx = Math.max(0, Math.min(SPIDER_TUTORIAL_LESSONS.length - 1, Number(tutorialIndex) || 0));
  const lesson = SPIDER_TUTORIAL_LESSONS[idx];
  const isLast = idx === SPIDER_TUTORIAL_LESSONS.length - 1;
  return `
    <div class="spa-sp-modal-backdrop" data-role="tut-backdrop">
      <section class="spa-sp-modal spa-sp-tut-modal" role="dialog" aria-modal="true" aria-labelledby="spa-sp-tut-title">
        <div class="spa-sp-modal-head">
          <h2 class="spa-sp-modal-title" id="spa-sp-tut-title">蜘蛛纸牌 · 玩法教程</h2>
          <button type="button" class="spa-sp-modal-x" data-act="tut-close" aria-label="关闭玩法教程">${iconSvg('close', { size: 16, strokeWidth: 2 })}</button>
        </div>
        <div class="spa-sp-tut-tabs" role="tablist">
          ${SPIDER_TUTORIAL_LESSONS.map((item, i) => `
            <button type="button" role="tab" aria-selected="${i === idx ? 'true' : 'false'}" class="spa-sp-tut-tab${i === idx ? ' is-active' : ''}" data-act="tut-step" data-step="${i}">${escapeHtml(item.tab)}</button>
          `).join('')}
        </div>
        <div class="spa-sp-tut-body">
          <h3 class="spa-sp-tut-heading">${escapeHtml(lesson.title)}</h3>
          <p class="spa-sp-tut-desc">${lesson.desc}</p>
          ${lesson.visual}
          <div class="spa-sp-tut-tip">小贴士：${escapeHtml(lesson.tip)}</div>
        </div>
        <div class="spa-sp-tut-foot">
          <button type="button" class="spa-btn spa-btn-sm" data-act="tut-prev" ${idx === 0 ? 'disabled' : ''}>上一页</button>
          <button type="button" class="spa-btn spa-btn-primary spa-btn-sm" data-act="${isLast ? 'tut-close' : 'tut-next'}">${isLast ? '懂了，开玩！' : '下一页'}</button>
        </div>
      </section>
    </div>
  `;
}

export function renderVictory(state, options = {}) {
  if (state.status === 'won') {
    return `
      <div class="spa-sp-victory-backdrop" role="dialog" aria-modal="true" aria-label="胜利">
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
  if (options.stuck) {
    return `
      <div class="spa-sp-victory-backdrop" role="dialog" aria-modal="true" aria-label="死局">
        <section class="spa-sp-victory">
          <div class="spa-sp-victory-icon">${iconSvg('replay', { size: 26, strokeWidth: 2 })}</div>
          <h2 class="spa-sp-victory-title">已无合法走法</h2>
          <p class="spa-sp-victory-sub">库存已发完且当前无牌可移，可撤回几步换思路，或重玩/开新局。</p>
          <div class="spa-sp-victory-actions">
            ${state.undoStack.length > 0 ? '<button type="button" class="spa-btn spa-btn-primary spa-btn-sm" data-act="undo">撤回一步</button>' : '<button type="button" class="spa-btn spa-btn-primary spa-btn-sm" data-act="overlay-new">开新局</button>'}
            <button type="button" class="spa-btn spa-btn-sm" data-act="replay">重玩本局</button>
          </div>
        </section>
      </div>
    `;
  }
  return '';
}

/**
 * The single fixed hint bar below the board. It keeps the same calm shortcut
 * copy in every state: the crimson card ring already marks the selection, so
 * the rail never swaps text or changes colour while the player is tapping.
 */
export function renderTip(state) {
  const modeText = state.interaction === 'smart' ? '智能模式点牌自动择优落位' : '点选模式先点牌，再点目标列';
  return `<div class="spa-sp-tip" data-role="tip" role="status" aria-live="polite">${modeText}<span class="spa-sp-tip-keys"> · H 提示 · Z 撤回 · M 模式 · D 发牌 · N 新局</span></div>`;
}

export function renderMarkup(state, options = {}) {
  const {
    selection = null,
    hint = null,
    hintBusy = false,
    replayArmed = false,
    newArmed = false,
    landscape = false,
    modeArmed = null,
    tutorialOpen = false,
    tutorialIndex = 0,
    stuck = false,
  } = options;
  const hasHint = Boolean(hint && (hint.from || hint.stock));
  return `
    <div class="spa-sp${hasHint ? ' has-hint' : ''}">
      <div class="spa-sp-top">
        <div class="spa-sp-hud" role="group" aria-label="花色难度与牌局状态">
          ${renderModeSwitch(state, { modeArmed })}
          ${renderStatus(state)}
        </div>
        ${renderShelf(state, { hint, landscape })}
        ${renderActions(state, { replayArmed, newArmed, landscape, hintBusy })}
      </div>
      ${renderBoard(state, { selection, hint, landscape })}
      ${renderTip(state)}
      ${renderVictory(state, { stuck })}
      ${renderTutorialModal({ tutorialOpen, tutorialIndex })}
    </div>
  `;
}

export const SPIDER_COLUMN_COUNT = COLUMN_COUNT;
export const SPIDER_COMPLETE_RUN_LENGTH = COMPLETE_RUN_LENGTH;
export const SPIDER_SUIT_GLYPHS = SUIT_GLYPHS;
export { cardRank };
