const query = new URL(import.meta.url).search;
const { iconSvg } = await import(
  new URL(`../../shell/icons.js${query}`, import.meta.url).href
);

/**
 * 2048 presentation layer (pure string renderers, no DOM side effects).
 * Keeping markup here lets the controller stay focused on commands,
 * persistence, gestures and lifecycle, while tests can assert the markup.
 */

export const TILE_VALUES = [2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192];

export function tileClass(value) {
  if (!value) return 'spa-2048-tile spa-2048-tile-empty';
  const known = TILE_VALUES.includes(value);
  return `spa-2048-tile ${known ? `spa-2048-tile-${value}` : 'spa-2048-tile-super'} spa-2048-tile-filled`;
}

export function renderTile(value, index, options = {}) {
  const { spawnedIndex = null, mergedIndices = [] } = options;
  const classes = [tileClass(value)];
  if (index === spawnedIndex) classes.push('is-spawn');
  if (mergedIndices.includes(index)) classes.push('is-merged');
  const label = value ? String(value) : '空';
  return `<div class="${classes.join(' ')}" data-index="${index}" data-value="${value}" role="gridcell" aria-label="${label}">${value || ''}</div>`;
}

export function renderHud(state, options = {}) {
  const { lastGain = 0, resetArmed = false } = options;
  const canUndo = state.undoStack.length > 0;
  const delta =
    lastGain > 0
      ? `<span class="spa-2048-delta" aria-live="polite">+${lastGain}</span>`
      : '';

  return `
    <div class="spa-2048-hud">
      <div class="spa-2048-stat spa-2048-stat-score">
        <span class="spa-2048-stat-label">分数</span>
        <span class="spa-2048-stat-value" data-role="score">${state.score}${delta}</span>
      </div>
      <div class="spa-2048-stat">
        <span class="spa-2048-stat-label">最高分</span>
        <span class="spa-2048-stat-value" data-role="best">${state.bestScore}</span>
      </div>
      <div class="spa-2048-stat">
        <span class="spa-2048-stat-label">步数</span>
        <span class="spa-2048-stat-value" data-role="moves">${state.moves}</span>
      </div>
    </div>
    <div class="spa-2048-actions spa-dock" role="group" aria-label="2048 操作">
      <button type="button" class="spa-key spa-2048-reset ${resetArmed ? 'is-armed' : ''}" data-act="reset" aria-label="重新开始"><span>${resetArmed ? '再点确认' : '重开'}</span></button>
      <button type="button" class="spa-key spa-2048-undo" data-act="undo" ${canUndo ? '' : 'disabled'} aria-label="撤回一步"><span>撤回</span></button>
    </div>
  `;
}

export function renderBoard(state, options = {}) {
  const { spawnedIndex = null, mergedIndices = [] } = options;
  const cells = state.board
    .map((value, index) => renderTile(value, index, { spawnedIndex, mergedIndices }))
    .join('');
  return `<div class="spa-2048-board" data-role="board" role="grid" aria-label="2048 棋盘">${cells}</div>`;
}

export function renderOverlay(state) {
  const canUndo = state.undoStack.length > 0;

  // Lost always wins the overlay race: a move can create 2048 and still leave
  // no legal continuation. Showing the win card first would trap the player.
  if (state.status === 'lost') {
    const title = state.won ? '达成 2048 · 无路可走' : '游戏结束';
    return `
      <div class="spa-2048-overlay spa-2048-overlay-lost" data-overlay="lost" role="dialog" aria-modal="true" aria-label="游戏结束">
        <div class="spa-2048-overlay-card">
          <div class="spa-2048-overlay-emoji" aria-hidden="true">${iconSvg('replay', { size: 28, strokeWidth: 2 })}</div>
          <div class="spa-2048-overlay-title">${title}</div>
          <div class="spa-2048-overlay-sub">本局 ${state.score} 分 · 最高分 ${state.bestScore} · 最大 ${state.maxTile}</div>
          <div class="spa-2048-overlay-btns">
            ${
              canUndo
                ? `<button type="button" class="spa-btn" data-act="overlay-undo">${iconSvg('undo', { size: 15, strokeWidth: 2 })}<span>撤回救命</span></button>`
                : ''
            }
            <button type="button" class="spa-btn spa-btn-primary" data-act="overlay-new">${iconSvg('newGame', { size: 15, strokeWidth: 2 })}<span>再来一局</span></button>
          </div>
        </div>
      </div>
    `;
  }

  if (state.won && !state.wonAcknowledged) {
    return `
      <div class="spa-2048-overlay spa-2048-overlay-win" data-overlay="win" role="dialog" aria-modal="true" aria-label="合成 2048">
        <div class="spa-2048-overlay-card">
          <div class="spa-2048-overlay-emoji" aria-hidden="true">${iconSvg('trophy', { size: 32, strokeWidth: 1.9 })}</div>
          <div class="spa-2048-overlay-title">合成 2048！</div>
          <div class="spa-2048-overlay-sub">本局 ${state.score} 分 · ${state.moves} 步</div>
          <div class="spa-2048-overlay-btns">
            <button type="button" class="spa-btn spa-btn-primary" data-act="continue">继续挑战</button>
            <button type="button" class="spa-btn" data-act="overlay-undo" ${canUndo ? '' : 'disabled'}>${iconSvg('undo', { size: 15, strokeWidth: 2 })}<span>撤回一步</span></button>
            <button type="button" class="spa-btn" data-act="overlay-new">${iconSvg('newGame', { size: 15, strokeWidth: 2 })}<span>新开一局</span></button>
          </div>
        </div>
      </div>
    `;
  }

  return '';
}

export function renderMarkup(state, options = {}) {
  return `
    <div class="spa-2048-top">
      ${renderHud(state, options)}
      <div class="spa-2048-stage">
        ${renderBoard(state, options)}
        ${renderOverlay(state)}
      </div>
      <div class="spa-2048-tip">滑动或方向键 / WASD 移动 · Z 撤回 · R 重开</div>
    </div>
  `;
}
