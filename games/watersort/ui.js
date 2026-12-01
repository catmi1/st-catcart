/**
 * Water Sort presentation layer. Pure string rendering only: the controller
 * owns selection, event handling, persistence and lifecycle.
 *
 * Every bottle is a real <button> so a 360px portrait tap target is generous
 * even with 16 bottles on screen. Liquid layers are rendered bottom -> top and
 * flipped by CSS, which keeps the markup readable while the glass fills from
 * the bottom.
 */

const query = new URL(import.meta.url).search;
const { iconSvg } = await import(
  new URL(`../../shell/icons.js${query}`, import.meta.url).href
);
const {
  PALETTE,
  CAPACITY,
  colorInfo,
  countCompletedBottles,
  getLevelConfig,
  isBottleComplete,
  isLevelSolved,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function colorClass(colorId) {
  return `spa-ws-c${colorId}`;
}

/**
 * Column count for the bottle grid. 5-6 bottles sit on one row; mid levels use
 * five columns; 11+ bottles switch to six so 16 bottles fit three tidy rows at
 * 360px without shrinking the tap target below ~48px.
 */
export function columnsForBottleCount(count) {
  const safe = Math.max(1, Math.floor(Number(count) || 0));
  if (safe <= 6) return safe;
  if (safe <= 10) return 5;
  return 6;
}

function describeLayers(bottle) {
  const parts = [];
  let start = 0;
  while (start < bottle.length) {
    const color = bottle[start];
    let end = start + 1;
    while (end < bottle.length && bottle[end] === color) end += 1;
    const info = colorInfo(color);
    const name = info ? `${info.name}${info.symbol}` : `颜色${color}`;
    const count = end - start;
    parts.push(count > 1 ? `${name}×${count}` : name);
    start = end;
  }
  return parts.join('、');
}

export function bottleAriaLabel(bottle, index) {
  if (!Array.isArray(bottle) || bottle.length === 0) {
    return `第 ${index + 1} 瓶，空瓶`;
  }
  const complete = isBottleComplete(bottle);
  return `第 ${index + 1} 瓶，${bottle.length} 层，从底到顶：${describeLayers(bottle)}${
    complete ? '，已完成' : ''
  }`;
}

export function renderLayer(colorId, depth) {
  const info = colorInfo(colorId);
  const symbol = info ? info.symbol : '?';
  const name = info ? info.name : `颜色${colorId}`;
  return `<span class="spa-ws-layer ${colorClass(colorId)}" data-ws-layer="${depth}" data-ws-color="${colorId}" title="${escapeHtml(`${name} ${symbol}`)}">` +
    '<span class="spa-ws-layer-gloss" aria-hidden="true"></span>' +
    `<span class="spa-ws-layer-label" aria-hidden="true">${symbol}</span>` +
    '</span>';
}

export function renderBottle(bottle, index, options = {}) {
  const capacity = Number.isInteger(options.capacity) ? options.capacity : CAPACITY;
  const selected = options.selection === index;
  const invalid = options.invalidIndex === index;
  const complete = isBottleComplete(bottle, capacity);
  const classes = ['spa-ws-bottle'];
  if (selected) classes.push('is-selected');
  if (complete) classes.push('is-complete');
  if (invalid) classes.push('is-invalid');
  if (!Array.isArray(bottle) || bottle.length === 0) classes.push('is-empty');

  const layers = (Array.isArray(bottle) ? bottle : [])
    .map((colorId, depth) => renderLayer(colorId, depth))
    .join('');

  return `<button type="button" class="${classes.join(' ')}" data-ws-bottle="${index}" data-ws-role="bottle" data-ws-height="${Array.isArray(bottle) ? bottle.length : 0}" data-ws-complete="${complete ? 'true' : 'false'}" aria-pressed="${selected ? 'true' : 'false'}" aria-label="${escapeHtml(bottleAriaLabel(bottle, index))}">
    <span class="spa-ws-bottle-star" aria-hidden="true">★</span>
    <span class="spa-ws-bottle-neck" aria-hidden="true"></span>
    <span class="spa-ws-bottle-glass" aria-hidden="true">
      <span class="spa-ws-liquid">${layers}</span>
      <span class="spa-ws-glass-shine"></span>
    </span>
    <span class="spa-ws-bottle-num" aria-hidden="true">${index + 1}</span>
  </button>`;
}

export function renderHud(state) {
  return `<div class="spa-ws-hud" role="group" aria-label="关卡信息">
    <div class="spa-ws-stat"><span class="spa-ws-stat-label">关卡</span><span class="spa-ws-stat-value" data-role="level">${state.level}</span></div>
    <div class="spa-ws-stat"><span class="spa-ws-stat-label">最高</span><span class="spa-ws-stat-value" data-role="best">${state.bestLevel}</span></div>
    <div class="spa-ws-stat"><span class="spa-ws-stat-label">已通关</span><span class="spa-ws-stat-value" data-role="cleared">${state.clearedLevels}</span></div>
    <div class="spa-ws-stat"><span class="spa-ws-stat-label">步数</span><span class="spa-ws-stat-value" data-role="moves">${state.moves}</span></div>
  </div>`;
}

export function renderMeta(state) {
  const config = getLevelConfig(state.level);
  const completed = countCompletedBottles(state.bottles, state.capacity);
  const extra = state.extraBottleUsed
    ? '<span class="spa-ws-extra-badge">救场瓶已用</span>'
    : `<span class="spa-ws-extra-badge is-ready">救场瓶 ×1</span>`;
  return `<div class="spa-ws-meta">
    <span class="spa-ws-meta-main">第 ${state.level} 关 · ${config.colors} 色 · ${state.bottles.length} 瓶 × ${state.capacity} 格</span>
    <span class="spa-ws-meta-sub">完成 ${completed}/${config.colors}${extra}</span>
  </div>`;
}

export function renderToolbar(state) {
  const canUndo = Array.isArray(state.undoStack) && state.undoStack.length > 0;
  return `<div class="spa-ws-actions" role="group" aria-label="倒水瓶工具栏">
    <button type="button" class="spa-btn spa-btn-sm spa-ws-btn" data-act="undo" ${canUndo ? '' : 'disabled'} aria-label="撤回一步">${iconSvg('undo', { size: 14, strokeWidth: 2 })}<span>撤回${canUndo ? ` (${state.undoStack.length})` : ''}</span></button>
    <button type="button" class="spa-btn spa-btn-sm spa-ws-btn" data-act="restart" aria-label="重开本关">${iconSvg('replay', { size: 14, strokeWidth: 2 })}<span>重开</span></button>
    <button type="button" class="spa-btn spa-btn-sm spa-ws-btn ${state.extraBottleUsed ? 'is-spent' : ''}" data-act="add-bottle" ${state.extraBottleUsed ? 'disabled' : ''} aria-label="加一个空瓶救场，本关限一次">${iconSvg('sparkle', { size: 14, strokeWidth: 2 })}<span>${state.extraBottleUsed ? '加瓶已用' : '加瓶 ×1'}</span></button>
    <button type="button" class="spa-btn spa-btn-sm spa-ws-btn spa-ws-assist-btn ${state.assist ? 'is-on' : ''}" data-act="assist" aria-pressed="${state.assist ? 'true' : 'false'}" aria-label="切换色标辅助">${iconSvg('sparkle', { size: 13, strokeWidth: 2 })}<span>色标 ${state.assist ? '开' : '关'}</span></button>
  </div>`;
}

export function renderOverlay(state) {
  if (state.status !== 'won') return '';
  const next = getLevelConfig(state.level + 1);
  const solved = isLevelSolved(state.bottles, state.capacity);
  return `<div class="spa-ws-overlay spa-ws-overlay-win" data-overlay="win" role="dialog" aria-modal="true" aria-label="本关通关">
    <div class="spa-ws-win-card">
      <div class="spa-ws-win-emoji" aria-hidden="true">${iconSvg('trophy', { size: 34, strokeWidth: 1.8 })}</div>
      <div class="spa-ws-win-title">第 ${state.level} 关 · 通关！</div>
      <div class="spa-ws-win-sub">${state.moves} 步${solved ? ' · 全部水瓶已归色' : ''}</div>
      <div class="spa-ws-win-stats">累计通关 <b>${state.clearedLevels}</b> 关 · 最高 <b>Lv ${state.bestLevel}</b></div>
      <button type="button" class="spa-btn spa-btn-primary spa-ws-next" data-act="next-level">下一关 · ${next.colors} 色 ${next.bottles} 瓶</button>
    </div>
  </div>`;
}

export function renderMarkup(state, options = {}) {
  if (!state || !Array.isArray(state.bottles)) return '';
  const selection = Number.isInteger(options.selection) ? options.selection : null;
  const invalidIndex = Number.isInteger(options.invalidIndex)
    ? options.invalidIndex
    : null;
  const columns = columnsForBottleCount(state.bottles.length);
  const bottles = state.bottles
    .map((bottle, index) =>
      renderBottle(bottle, index, {
        capacity: state.capacity,
        selection,
        invalidIndex,
      }),
    )
    .join('');

  return `<div class="spa-ws-panel${state.assist ? ' is-assist' : ''}" data-ws-level="${state.level}" data-ws-status="${state.status}">
    <div class="spa-ws-head">
      ${renderHud(state)}
      ${renderMeta(state)}
      ${renderToolbar(state)}
    </div>
    <div class="spa-ws-stage">
      <div class="spa-ws-grid" style="--ws-cols:${columns}" data-ws-bottles="${state.bottles.length}" data-ws-columns="${columns}">
        ${bottles}
      </div>
      ${renderOverlay(state)}
    </div>
    <div class="spa-ws-tip">先点一瓶，再点目标瓶 · 同色可叠 · 满 4 格同色即完成 · 色标辅助杜绝看串色</div>
  </div>`;
}

export const COLOR_SYMBOL_HINTS = PALETTE.map((color) => color.symbol).join('');
