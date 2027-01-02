/**
 * Snake presentation layer. Pure string rendering only: the controller owns
 * gestures, timers, persistence, sounds and lifecycle.
 *
 * Final retro-handheld redesign (CAT-09):
 *   - a single-row 4-cell HUD: score / best / length / pace;
 *   - ONE shared Mahjong micro-key dock: restart, one boundary-mode toggle,
 *     collapse-D-pad and the run key, with an elastic spacer between the
 *     low-frequency left group and the high-frequency right group;
 *   - a 17x17 dot-matrix LCD board rendered with CSS Grid + crisp pixel CSS.
 *     The snake head carries two square pixels eyes and a protruding crimson
 *     forked tongue that rotates with the travel direction; food is an 8-bit
 *     four-petal crimson diamond (or a dashed golden starburst with a TTL).
 *   - a centered wide-spaced anti-mistap plus D-pad.
 *
 * All selectors in styles/snake.css live under `.spa-sn`.
 */

const query = new URL(import.meta.url).search;
const { iconSvg } = await import(
  new URL(`../../shell/icons.js${query}`, import.meta.url).href
);
const {
  MAX_DIRECTION_QUEUE,
  getFacingDirection,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

export const MODE_LABELS = Object.freeze({
  classic: '经典撞墙',
  wrap: '穿墙无尽',
});

/** Short labels for the single boundary-mode key. */
export const MODE_KEY_LABELS = Object.freeze({
  classic: '撞墙',
  wrap: '穿墙',
});

export const MODE_HINTS = Object.freeze({
  classic: '撞到边界就结束，稳中求快',
  wrap: '从另一侧穿出，休闲解压',
});

const STATUS_LABELS = Object.freeze({
  ready: '待出发',
  playing: '进行中',
  paused: '已暂停',
  lost: '本局结束',
  won: '完美通关',
});

const DIRECTION_ARROWS = Object.freeze({
  up: '▲',
  down: '▼',
  left: '◀',
  right: '▶',
});

const DIRECTION_LABELS = Object.freeze({
  up: '上',
  down: '下',
  left: '左',
  right: '右',
});

export function modeLabel(mode) {
  return MODE_LABELS[mode] || MODE_LABELS.classic;
}

export function modeKeyLabel(mode) {
  return MODE_KEY_LABELS[mode] || MODE_KEY_LABELS.classic;
}

export function modeHint(mode) {
  return MODE_HINTS[mode] || MODE_HINTS.classic;
}

/** The single boundary key always points at the *other* mode. */
export function nextMode(mode) {
  return mode === 'wrap' ? 'classic' : 'wrap';
}

export function statusLabel(status) {
  return STATUS_LABELS[status] || STATUS_LABELS.ready;
}

export function speedLabel(tickMs) {
  const value = Math.max(0, Math.round(Number(tickMs) || 0));
  return `${value}ms`;
}

/* --------------------------------------------------------------- HUD row */

export function renderHud(state, options = {}) {
  const flash = options.scoreFlash;
  const flashHtml =
    flash && Number(flash.value) > 0
      ? `<span class="spa-sn-gain is-${flash.kind === 'bonus' ? 'bonus' : 'normal'}" aria-live="polite">+${Number(flash.value)}</span>`
      : '';
  return `
    <div class="spa-sn-hud" role="group" aria-label="本局数据">
      <div class="spa-sn-stat is-score" data-role="score-stat">
        <span class="spa-sn-stat-label">分数</span>
        <span class="spa-sn-stat-value" data-role="score">${state.score}${flashHtml}</span>
      </div>
      <div class="spa-sn-stat is-best" data-role="best-stat">
        <span class="spa-sn-stat-label">最高</span>
        <span class="spa-sn-stat-value" data-role="best">${state.bestScore}</span>
      </div>
      <div class="spa-sn-stat" data-role="length-stat">
        <span class="spa-sn-stat-label">蛇长</span>
        <span class="spa-sn-stat-value" data-role="length">${state.snake.length}</span>
      </div>
      <div class="spa-sn-stat is-speed" data-role="speed-stat">
        <span class="spa-sn-stat-label">节奏</span>
        <span class="spa-sn-stat-value" data-role="speed">${speedLabel(state.tickMs)}</span>
      </div>
    </div>
  `;
}

/* ---------------------------------------------------------- shared dock */

function queuePips(count) {
  let html = '';
  for (let i = 0; i < MAX_DIRECTION_QUEUE; i += 1) {
    html += `<i class="spa-sn-queue-pip${i < count ? ' is-on' : ''}"></i>`;
  }
  return `<span class="spa-sn-queue" data-role="queue" data-count="${count}" aria-label="转向缓冲 ${count}/${MAX_DIRECTION_QUEUE}">${html}</span>`;
}

/**
 * ONE unified 4-key dock: reset + a single boundary-mode toggle on the left,
 * an elastic spacer, then collapse-D-pad + run key on the right. The old
 * second-row `renderControls` rail is gone.
 */
export function renderDock(state, options = {}) {
  const armed = options.modeArmed;
  const restartArmed = Boolean(options.restartArmed);
  const collapsed = Boolean(state.dpadCollapsed);

  let primaryAct = 'start';
  let primaryLabel = '开始';
  if (state.status === 'playing') {
    primaryAct = 'pause';
    primaryLabel = '暂停';
  } else if (state.status === 'paused') {
    primaryAct = 'resume';
    primaryLabel = '继续';
  } else if (state.status === 'lost' || state.status === 'won') {
    primaryAct = 'restart';
    primaryLabel = '再来';
  }

  return `
    <div class="spa-sn-dock spa-dock" role="group" aria-label="贪吃蛇工具栏">
      <button type="button" class="spa-key spa-sn-dock-key${restartArmed ? ' is-armed' : ''}" data-act="restart" aria-label="${restartArmed ? '再次点击确认重新开始' : '重新开始'}"><span>${restartArmed ? '确认?' : '重开'}</span></button>
      <div class="spa-sn-mode-seg" role="group" aria-label="边界模式">
        <button type="button" class="spa-sn-mode-opt${state.mode === 'classic' ? ' is-active is-soft' : ''}${armed === 'classic' ? ' is-armed' : ''}" data-mode="classic" aria-pressed="${state.mode === 'classic' ? 'true' : 'false'}" aria-label="撞墙模式">${armed === 'classic' ? '确认?' : '撞墙'}</button>
        <button type="button" class="spa-sn-mode-opt${state.mode === 'wrap' ? ' is-active is-on' : ''}${armed === 'wrap' ? ' is-armed' : ''}" data-mode="wrap" aria-pressed="${state.mode === 'wrap' ? 'true' : 'false'}" aria-label="穿墙模式">${armed === 'wrap' ? '确认?' : '穿墙'}</button>
      </div>
      <button type="button" class="spa-key spa-sn-dock-key${collapsed ? ' is-on' : ''}" data-act="toggle-dpad" aria-pressed="${collapsed ? 'true' : 'false'}" aria-label="${collapsed ? '展开十字方向键' : '收起十字方向键'}"><span>${collapsed ? '展开键' : '收起键'}</span></button>
      <button type="button" class="spa-key spa-sn-dock-key spa-sn-run-key" data-act="${primaryAct}" aria-label="${primaryLabel}"><span>${primaryLabel}</span></button>
    </div>
  `;
}

/* ------------------------------------------------------------ LCD board */

export function renderSegment(position, index, state, facing = null) {
  const total = state.snake.length;
  const isHead = index === 0;
  const isTail = index === total - 1 && total > 1;
  const direction = facing || getFacingDirection(state);
  const classes = ['spa-sn-seg'];
  if (isHead) {
    classes.push('is-head', 'is-dir-' + direction);
  } else if (isTail) {
    classes.push('is-tail');
  } else {
    classes.push('is-body');
    if (index === total - 2) classes.push('is-near-tail');
    if (index % 2 === 1) classes.push('is-alt');
  }
  const t = total <= 1 ? 0 : index / (total - 1);
  const face = isHead
    ? '<span class="spa-sn-face" aria-hidden="true"><span class="spa-sn-eye"></span><span class="spa-sn-eye"></span><span class="spa-sn-tongue"></span></span>'
    : '';
  return `<div class="${classes.join(' ')}" style="grid-area:${position.y + 1}/${position.x + 1};--sn-t:${t.toFixed(3)}" data-x="${position.x}" data-y="${position.y}" data-idx="${index}"${isHead ? ' data-role="head"' : ''} aria-hidden="true">${face}</div>`;
}

/**
 * 8-bit pixel food. Normal -> four-petal crimson diamond with a highlight
 * pip. Bonus -> the same cross silhouette in gold plus a dashed frame and a
 * clear TTL chip in the bottom-right corner.
 */
export function renderFood(food) {
  if (!food) return '';
  const bonus = food.kind === 'bonus';
  const expiring = bonus && food.ttl <= 3;
  const label = bonus
    ? `限时金果，还剩 ${food.ttl} 步，价值 ${food.value} 分`
    : `果子，价值 ${food.value} 分`;
  return `
    <div class="spa-sn-food is-${bonus ? 'bonus' : 'normal'}${expiring ? ' is-expiring' : ''}" style="grid-area:${food.y + 1}/${food.x + 1}" data-kind="${food.kind}" data-ttl="${food.ttl}" role="img" aria-label="${label}">
      <span class="spa-sn-food-core" aria-hidden="true">
        <span class="spa-sn-petal is-top"></span>
        <span class="spa-sn-petal is-bottom"></span>
        <span class="spa-sn-petal is-left"></span>
        <span class="spa-sn-petal is-right"></span>
        <span class="spa-sn-food-pip"></span>
      </span>
      ${bonus ? `<span class="spa-sn-ttl" aria-hidden="true">${food.ttl}</span>` : ''}
    </div>
  `;
}

export function renderBoardContents(state) {
  const facing = getFacingDirection(state);
  const segments = state.snake
    .map((position, index) => renderSegment(position, index, state, facing))
    .join('');
  const food = renderFood(state.food);
  return `
        ${segments}
        ${food}
      `;
}

export function boardAriaLabel(state) {
  const wrap = state.mode === 'wrap';
  return `贪吃蛇棋盘 ${state.size}×${state.size}，蛇长 ${state.snake.length}${wrap ? '，穿墙模式' : ''}`;
}

export function renderBoard(state) {
  const wrap = state.mode === 'wrap';
  return `
    <div class="spa-sn-board${wrap ? ' is-wrap' : ''}" data-role="board" data-mode="${state.mode}" role="group" aria-label="${boardAriaLabel(state)}">
      <div class="spa-sn-field" style="--sn-size:${state.size}">${renderBoardContents(state)}</div>
    </div>
  `;
}

/** Tiny status/queue chip pinned to the board corner: zero extra height. */
export function renderRibbon(state) {
  const live = state.status === 'playing' || state.status === 'paused';
  return `
    <div class="spa-sn-ribbon is-${state.status}" data-role="status">
      <span class="spa-sn-ribbon-text">${statusLabel(state.status)}</span>
      ${live ? queuePips(state.queue.length) : ''}
    </div>
  `;
}

/* --------------------------------------------------------------- overlay */

export function renderOverlay(state) {
  if (state.status === 'playing') return '';
  let icon = '';
  let title = '';
  let subtitle = '';
  let buttons = '';

  if (state.status === 'ready') {
    icon = iconSvg('gamepad', { size: 30, strokeWidth: 1.8 });
    title = '准备出发';
    subtitle = `滑动棋盘或按方向键开始<br>${modeHint(state.mode)}`;
    buttons = `<button type="button" class="spa-btn spa-btn-primary" data-act="start">开始游戏</button>`;
  } else if (state.status === 'paused') {
    icon = iconSvg('clock', { size: 28, strokeWidth: 1.9 });
    title = '已暂停';
    subtitle = '回来啦，按空格 / P 或点继续<br>也可以直接划动棋盘继续';
    buttons = `
      <button type="button" class="spa-btn spa-btn-primary" data-act="resume">继续</button>
      <button type="button" class="spa-btn" data-act="restart">${iconSvg('replay', { size: 14, strokeWidth: 2 })}<span>重开一局</span></button>
    `;
  } else if (state.status === 'lost') {
    icon = iconSvg('boom', { size: 30, strokeWidth: 1.8 });
    title = '撞到啦';
    subtitle = `本局 ${state.score} 分 · 蛇长 ${state.snake.length}<br>最高分 ${state.bestScore}`;
    buttons = `
      <button type="button" class="spa-btn spa-btn-primary" data-act="restart">${iconSvg('newGame', { size: 15, strokeWidth: 2 })}<span>再来一局</span></button>
      <button type="button" class="spa-btn" data-act="toggle-dpad">${state.dpadCollapsed ? '展开十字键' : '收起十字键'}</button>
    `;
  } else if (state.status === 'won') {
    icon = iconSvg('trophy', { size: 32, strokeWidth: 1.9 });
    title = '完美通关！';
    subtitle = `吃满 ${state.size}×${state.size} 全部格子<br>${state.score} 分 · 最高分 ${state.bestScore}`;
    buttons = `<button type="button" class="spa-btn spa-btn-primary" data-act="restart">${iconSvg('newGame', { size: 15, strokeWidth: 2 })}<span>再来一局</span></button>`;
  }

  return `
    <div class="spa-sn-overlay is-${state.status}" data-overlay="${state.status}" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="spa-sn-overlay-card">
        <div class="spa-sn-overlay-icon" aria-hidden="true">${icon}</div>
        <div class="spa-sn-overlay-title">${title}</div>
        <div class="spa-sn-overlay-sub">${subtitle}</div>
        <div class="spa-sn-overlay-btns">${buttons}</div>
      </div>
    </div>
  `;
}

/* ------------------------------------------------------- centered D-pad */

function dpadKey(direction) {
  return `<button type="button" class="spa-sn-dkey is-${direction}" data-dir="${direction}" aria-label="向${DIRECTION_LABELS[direction]}"><span aria-hidden="true">${DIRECTION_ARROWS[direction]}</span></button>`;
}

export function renderDpad(state) {
  if (state.dpadCollapsed) {
    return '<div class="spa-sn-dpad-wrap is-collapsed" aria-hidden="true"></div>';
  }
  let centerAct = 'start';
  let centerLabel = '开始';
  let centerGlyph = '▶';
  if (state.status === 'playing') {
    centerAct = 'pause';
    centerLabel = '暂停';
    centerGlyph = 'Ⅱ';
  } else if (state.status === 'paused') {
    centerAct = 'resume';
    centerLabel = '继续';
    centerGlyph = '▶';
  } else if (state.status === 'lost' || state.status === 'won') {
    centerAct = 'restart';
    centerLabel = '再来一局';
    centerGlyph = '↻';
  }
  return `
    <div class="spa-sn-dpad-wrap">
      <div class="spa-sn-dpad" role="group" aria-label="十字方向键">
        ${dpadKey('up')}
        ${dpadKey('left')}
        <button type="button" class="spa-sn-dkey is-center" data-act="${centerAct}" aria-label="${centerLabel}"><span aria-hidden="true">${centerGlyph}</span></button>
        ${dpadKey('right')}
        ${dpadKey('down')}
      </div>
    </div>
  `;
}

export function renderTip(state) {
  return `
    <div class="spa-sn-tip">
      <span>棋盘内滑动 18px 转向 · 可连续折线</span>
      <span class="spa-sn-tip-sep" aria-hidden="true">·</span>
      <span>空格暂停 · R 重开</span>
      ${state.mode === 'wrap' ? '<span class="spa-sn-tip-sep" aria-hidden="true">·</span><span>穿墙模式</span>' : ''}
    </div>
  `;
}

export function renderMarkup(state, options = {}) {
  return `
    <div class="spa-sn-top">
      ${renderHud(state, options)}
      ${renderDock(state, options)}
      <div class="spa-sn-stage">
        ${renderBoard(state)}
        ${renderRibbon(state)}
        ${renderOverlay(state)}
      </div>
    </div>
    ${renderDpad(state)}
    ${renderTip(state)}
  `;
}