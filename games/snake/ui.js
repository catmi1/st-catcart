/**
 * Snake presentation layer. Pure string rendering only: the controller owns
 * gestures, timers, persistence, sounds and lifecycle.
 *
 * The 360px portrait layout is a stat strip, a mode switch, a square 17x17
 * board, a compact thumb D-pad and a three-button action rail. All selectors
 * in styles/snake.css live under `.spa-sn`.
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

export function modeLabel(mode) {
  return MODE_LABELS[mode] || MODE_LABELS.classic;
}

export function modeHint(mode) {
  return MODE_HINTS[mode] || MODE_HINTS.classic;
}

export function statusLabel(status) {
  return STATUS_LABELS[status] || STATUS_LABELS.ready;
}

export function speedLabel(tickMs) {
  const value = Math.max(0, Math.round(Number(tickMs) || 0));
  return `${value}ms`;
}

export function renderHud(state, options = {}) {
  const flash = options.scoreFlash;
  const flashHtml =
    flash && Number(flash.value) > 0
      ? `<span class="spa-sn-gain is-${flash.kind === 'bonus' ? 'bonus' : 'normal'}" aria-live="polite">+${Number(flash.value)}</span>`
      : '';
  return `
    <div class="spa-sn-hud" aria-label="本局数据">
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

function queuePips(count) {
  let html = '';
  for (let i = 0; i < MAX_DIRECTION_QUEUE; i += 1) {
    html += `<i class="spa-sn-queue-pip${i < count ? ' is-on' : ''}"></i>`;
  }
  return `<span class="spa-sn-queue" data-role="queue" data-count="${count}" aria-label="转向缓冲 ${count}/${MAX_DIRECTION_QUEUE}">${html}</span>`;
}

export function renderModeBar(state, options = {}) {
  const armed = options.modeArmed;
  const statusClass = `is-${state.status}`;
  return `
    <div class="spa-sn-modebar" aria-label="边界模式">
      <div class="spa-sn-modes spa-dock" role="group" aria-label="边界模式切换">
        <button type="button" class="spa-key spa-sn-mode${state.mode === 'classic' ? ' is-active' : ''}" data-mode="classic" aria-pressed="${state.mode === 'classic'}">${MODE_LABELS.classic}</button>
        <button type="button" class="spa-key spa-sn-mode${state.mode === 'wrap' ? ' is-active' : ''}" data-mode="wrap" aria-pressed="${state.mode === 'wrap'}">${MODE_LABELS.wrap}</button>
      </div>
      <div class="spa-sn-runstate ${statusClass}" data-role="status">
        <span>${statusLabel(state.status)}</span>
        ${state.status === 'playing' || state.status === 'paused' ? queuePips(state.queue.length) : ''}
      </div>
    </div>
    ${
      armed
        ? `<div class="spa-sn-armed" role="status">再点一次「${modeLabel(armed)}」确认切换并新开一局</div>`
        : ''
    }
  `;
}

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
  }
  const t = total <= 1 ? 0 : index / (total - 1);
  const face = isHead
    ? '<span class="spa-sn-face" aria-hidden="true"><span class="spa-sn-eye"></span><span class="spa-sn-eye"></span></span>'
    : '';
  return `<div class="${classes.join(' ')}" style="grid-area:${position.y + 1}/${position.x + 1};--sn-t:${t.toFixed(3)}" data-x="${position.x}" data-y="${position.y}"${isHead ? ' data-role="head"' : ''} aria-hidden="true">${face}</div>`;
}

export function renderFood(food) {
  if (!food) return '';
  const bonus = food.kind === 'bonus';
  const expiring = bonus && food.ttl <= 3;
  const label = bonus
    ? `限时金果，还剩 ${food.ttl} 步，价值 ${food.value} 分`
    : `果子，价值 ${food.value} 分`;
  return `
    <div class="spa-sn-food is-${bonus ? 'bonus' : 'normal'}${expiring ? ' is-expiring' : ''}" style="grid-area:${food.y + 1}/${food.x + 1}" data-kind="${food.kind}" data-ttl="${food.ttl}" role="img" aria-label="${label}">
      <span class="spa-sn-fruit" aria-hidden="true"></span>
      <span class="spa-sn-leaf" aria-hidden="true"></span>
      ${bonus ? `<span class="spa-sn-ttl" aria-hidden="true">${food.ttl}</span>` : ''}
    </div>
  `;
}

export function renderBoard(state) {
  const facing = getFacingDirection(state);
  const segments = state.snake
    .map((position, index) => renderSegment(position, index, state, facing))
    .join('');
  const food = renderFood(state.food);
  return `
    <div class="spa-sn-board" data-role="board" role="group" aria-label="贪吃蛇棋盘 ${state.size}×${state.size}，蛇长 ${state.snake.length}">
      <div class="spa-sn-field" style="--sn-size:${state.size}">
        ${segments}
        ${food}
      </div>
    </div>
  `;
}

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

function dpadKey(direction, extraClass = '') {
  return `<button type="button" class="spa-sn-key ${extraClass}" data-dir="${direction}" aria-label="向${direction === 'up' ? '上' : direction === 'down' ? '下' : direction === 'left' ? '左' : '右'}"><span aria-hidden="true">${DIRECTION_ARROWS[direction]}</span></button>`;
}

export function renderDpad(state) {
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
  } else if (state.status === 'lost' || state.status === 'won') {
    centerAct = 'restart';
    centerLabel = '再来一局';
    centerGlyph = '↻';
  }
  if (state.dpadCollapsed) {
    return '<div class="spa-sn-dpad is-collapsed" aria-hidden="true"></div>';
  }
  return `
    <div class="spa-sn-dpad" role="group" aria-label="十字方向键">
      ${dpadKey('up', 'is-up')}
      ${dpadKey('left', 'is-left')}
      <button type="button" class="spa-sn-key is-center" data-act="${centerAct}" aria-label="${centerLabel}"><span aria-hidden="true">${centerGlyph}</span></button>
      ${dpadKey('right', 'is-right')}
      ${dpadKey('down', 'is-down')}
    </div>
  `;
}

export function renderControls(state) {
  let primaryLabel = '开始';
  let primaryAct = 'start';
  let primaryGlyph = '▶';
  if (state.status === 'playing') {
    primaryLabel = '暂停';
    primaryAct = 'pause';
    primaryGlyph = 'Ⅱ';
  } else if (state.status === 'paused') {
    primaryLabel = '继续';
    primaryAct = 'resume';
    primaryGlyph = '▶';
  } else if (state.status === 'lost' || state.status === 'won') {
    primaryLabel = '再来';
    primaryAct = 'restart';
    primaryGlyph = '↻';
  }
  return `
    <div class="spa-sn-side">
      <button type="button" class="spa-sn-side-btn is-primary" data-act="${primaryAct}" aria-label="${primaryLabel}">
        <span class="spa-sn-side-glyph" aria-hidden="true">${primaryGlyph}</span>
        <span>${primaryLabel}</span>
      </button>
      ${
        primaryAct === 'restart'
          ? ''
          : `<button type="button" class="spa-sn-side-btn" data-act="restart" aria-label="重新开始">
        ${iconSvg('replay', { size: 15, strokeWidth: 2 })}
        <span>重开</span>
      </button>`
      }
      <button type="button" class="spa-sn-side-btn" data-act="toggle-dpad" aria-label="${state.dpadCollapsed ? '展开十字键' : '收起十字键'}">
        <span class="spa-sn-side-glyph" aria-hidden="true">${state.dpadCollapsed ? '＋' : '－'}</span>
        <span>${state.dpadCollapsed ? '展开键' : '收起键'}</span>
      </button>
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
      ${renderModeBar(state, options)}
      <div class="spa-sn-stage">
        ${renderBoard(state)}
        ${renderOverlay(state)}
      </div>
    </div>
    <div class="spa-sn-deck${state.dpadCollapsed ? ' is-collapsed' : ''}">
      ${renderDpad(state)}
      ${renderControls(state)}
    </div>
    ${renderTip(state)}
  `;
}
