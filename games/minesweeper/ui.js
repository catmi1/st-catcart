/**
 * Minesweeper presentation layer. Pure string rendering only: the controller
 * owns events, timers, persistence and lifecycle.
 */

const query = new URL(import.meta.url).search;
const { iconSvg } = await import(
  new URL(`../../shell/icons.js${query}`, import.meta.url).href
);
const {
  CELL_FLAGGED,
  CELL_REVEALED,
  DIFFICULTIES,
  DIFFICULTY_IDS,
  MAX_ELAPSED_MS,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);


export function formatElapsed(ms) {
  const totalSeconds = Math.max(0, Math.floor(Number(ms) / 1000) || 0);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

export function formatBest(seconds) {
  if (!Number.isInteger(seconds) || seconds < 0) return '--';
  return formatElapsed(Math.min(seconds * 1000, MAX_ELAPSED_MS));
}

export function cellClass(state, index) {
  const classes = ['spa-ms-cell'];
  const cell = state.cellState[index];
  if (cell === CELL_REVEALED) classes.push('is-revealed');
  else if (cell === CELL_FLAGGED) classes.push('is-flagged');
  else classes.push('is-hidden');

  if (cell === CELL_REVEALED && state.mineMask[index] === 1) {
    classes.push('is-mine');
    if (index === state.explodedIndex) classes.push('is-exploded');
  }
  if (
    state.status === 'lost' &&
    cell === CELL_FLAGGED &&
    state.mineMask[index] !== 1
  ) {
    classes.push('is-wrong-flag');
  }
  if (cell === CELL_REVEALED && state.adj[index] > 0 && state.mineMask[index] !== 1) {
    classes.push(`is-num-${state.adj[index]}`);
  }
  return classes.join(' ');
}

export function cellContent(state, index) {
  const cell = state.cellState[index];
  if (state.status === 'lost' && cell === CELL_FLAGGED && state.mineMask[index] !== 1) {
    return iconSvg('close', { size: 15, strokeWidth: 2.2, className: 'spa-ms-cell-svg' });
  }
  if (cell === CELL_FLAGGED) {
    return iconSvg('flag', { size: 16, strokeWidth: 2, className: 'spa-ms-cell-svg' });
  }
  if (cell === CELL_REVEALED) {
    if (state.mineMask[index] === 1) {
      return iconSvg(index === state.explodedIndex ? 'boom' : 'mine', {
        size: 17,
        strokeWidth: 2,
        className: 'spa-ms-cell-svg',
      });
    }
    return state.adj[index] > 0 ? String(state.adj[index]) : '';
  }
  return '';
}

export function cellAriaLabel(state, index) {
  if (state.cellState[index] === CELL_FLAGGED) return `第 ${index + 1} 格，已插旗`;
  if (state.cellState[index] === CELL_REVEALED) {
    if (state.mineMask[index] === 1) {
      return index === state.explodedIndex ? `第 ${index + 1} 格，爆炸的地雷` : `第 ${index + 1} 格，地雷`;
    }
    return state.adj[index] > 0
      ? `第 ${index + 1} 格，已挖开，周围 ${state.adj[index]} 雷`
      : `第 ${index + 1} 格，已挖开，周围无雷`;
  }
  return `第 ${index + 1} 格，未挖开`;
}

export function renderBoard(state) {
  const cells = state.cellState
    .map((_, index) => {
      const content = cellContent(state, index);
      // Never leak the board through the DOM: adjacency/mine flags are only
      // safe to publish for an already revealed cell. Hidden and flagged
      // cells expose nothing beyond their index and accessible label.
      const revealed = state.cellState[index] === CELL_REVEALED;
      const dataAttrs = revealed
        ? ` data-adj="${state.adj[index]}" data-mine="${state.mineMask[index]}"`
        : '';
      return `<button type="button" class="${cellClass(state, index)}" data-index="${index}"${dataAttrs} aria-label="${cellAriaLabel(state, index)}">${content}</button>`;
    })
    .join('');
  const colsClass = state.cols <= 9 ? 'is-cols-9' : `is-cols-${state.cols}`;
  const scrollClass = state.cols > 9 ? ' is-scroll' : '';
  return `
    <div class="spa-ms-viewport${scrollClass}" data-role="viewport">
      <div class="spa-ms-board ${colsClass}" data-role="board" role="grid" aria-label="扫雷棋盘" style="--ms-cols:${state.cols};--ms-rows:${state.rows}">
        ${cells}
      </div>
    </div>
  `;
}

export function renderDifficultyPills(state, options = {}) {
  const { difficultyArmed = null } = options;
  return `
    <div class="spa-ms-difficulties spa-dock" role="group" aria-label="难度">
      ${DIFFICULTY_IDS.map((id) => {
        const preset = DIFFICULTIES[id];
        const active = state.difficulty === id;
        const armed = difficultyArmed === id;
        return `<button type="button" class="spa-key spa-ms-diff${active ? ' is-active' : ''}${armed ? ' is-armed' : ''}" data-act="difficulty" data-difficulty="${id}" aria-pressed="${active ? 'true' : 'false'}" aria-label="${preset.name}难度，${preset.label}"><span>${armed ? '再点确认' : preset.name}</span></button>`;
      }).join('')}
    </div>
  `;
}

export function renderHud(state) {
  const remaining =
    state.status === 'lost' || state.status === 'won'
      ? 0
      : state.mines - state.flagCount;
  const best = state.bestTimes?.[state.difficulty];
  return `
    <div class="spa-ms-stats" aria-label="扫雷状态">
      <div class="spa-ms-stat spa-ms-stat-mines">
        <span class="spa-ms-stat-label">${iconSvg('mine', { size: 13, strokeWidth: 2 })}<span>剩余</span></span>
        <span class="spa-ms-stat-value" data-role="remaining">${remaining}</span>
      </div>
      <div class="spa-ms-stat spa-ms-stat-time">
        <span class="spa-ms-stat-label">${iconSvg('clock', { size: 13, strokeWidth: 2 })}<span>用时</span></span>
        <span class="spa-ms-stat-value" data-role="elapsed">${formatElapsed(state.elapsedMs)}</span>
      </div>
      <div class="spa-ms-stat spa-ms-stat-best">
        <span class="spa-ms-stat-label">${iconSvg('trophy', { size: 13, strokeWidth: 2 })}<span>最佳</span></span>
        <span class="spa-ms-stat-value" data-role="best">${formatBest(best)}</span>
      </div>
    </div>
  `;
}

export function renderActions(state, options = {}) {
  const { resetArmed = false } = options;
  const canAct = state.status === 'ready' || state.status === 'playing';
  return `
    <div class="spa-ms-toolbars">
      ${renderDifficultyPills(state, options)}
      <div class="spa-ms-actions spa-dock" role="group" aria-label="扫雷工具栏">
        <button type="button" class="spa-key spa-ms-reset ${resetArmed ? 'is-armed' : ''}" data-act="reset" aria-label="重新开始">${iconSvg('replay', { size: 13, strokeWidth: 2 })}<span>${resetArmed ? '再点确认' : '重开'}</span></button>
        <div class="spa-ms-mode" role="group" aria-label="挖雷或插旗模式">
          <button type="button" class="spa-ms-mode-btn ${state.mode === 'dig' ? 'is-active' : ''}" data-act="mode" data-mode="dig" aria-pressed="${state.mode === 'dig' ? 'true' : 'false'}" ${canAct ? '' : 'disabled'}>${iconSvg('pick', { size: 13, strokeWidth: 2 })}<span>挖雷</span></button>
          <button type="button" class="spa-ms-mode-btn ${state.mode === 'flag' ? 'is-active' : ''}" data-act="mode" data-mode="flag" aria-pressed="${state.mode === 'flag' ? 'true' : 'false'}" ${canAct ? '' : 'disabled'}>${iconSvg('flag', { size: 13, strokeWidth: 2 })}<span>插旗</span></button>
        </div>
      </div>
    </div>
  `;
}

export function renderBanner(state) {
  if (state.status === 'won') {
    const best = state.bestTimes?.[state.difficulty];
    return `
      <div class="spa-ms-banner is-win" data-role="banner" role="status">
        <strong>${iconSvg('trophy', { size: 16, strokeWidth: 2 })}<span>无猜通关！</span></strong>
        <span>用时 ${formatElapsed(state.elapsedMs)}${Number.isInteger(best) ? ` · 最佳 ${formatBest(best)}` : ''}</span>
      </div>
    `;
  }
  if (state.status === 'lost') {
    const wrongFlags = state.cellState.reduce(
      (count, cell, index) =>
        count + (cell === CELL_FLAGGED && state.mineMask[index] !== 1 ? 1 : 0),
      0,
    );
    return `
      <div class="spa-ms-banner is-lose" data-role="banner" role="status">
        <strong>${iconSvg('boom', { size: 16, strokeWidth: 2 })}<span>踩雷了</span></strong>
        <span>${wrongFlags > 0 ? `${wrongFlags} 面旗插错 · ` : ''}点「重开」再来一局</span>
      </div>
    `;
  }
  return '';
}

export function renderMarkup(state, options = {}) {
  const tip =
    state.mode === 'flag'
      ? '短按插旗 · 长按挖雷 · 右键插旗 · 点数字快开'
      : '短按挖雷 · 长按插旗 · 右键插旗 · 点数字快开';
  return `
    <div class="spa-ms" data-mode="${state.mode}">
      <div class="spa-ms-top">
        ${renderHud(state)}
        ${renderActions(state, options)}
        ${renderBanner(state)}
      </div>
      ${renderBoard(state)}
      <div class="spa-ms-tip">${tip}</div>
    </div>
  `;
}