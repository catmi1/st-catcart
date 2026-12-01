/**
 * Tetris presentation layer. Pure string rendering only; no DOM globals are
 * touched at module scope, so the whole file imports cleanly under Node.
 */

const query = new URL(import.meta.url).search;
const {
  BOARD_COLS,
  BOARD_ROWS,
  HIDDEN_ROWS,
  VISIBLE_ROWS,
  SHAPES,
  actionLabel,
  getGhostCells,
  getPieceCells,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

export const PIECE_NAMES = Object.freeze({
  I: 'I 青',
  J: 'J 蓝',
  L: 'L 橙',
  O: 'O 黄',
  S: 'S 绿',
  T: 'T 紫',
  Z: 'Z 红',
});

export const PIECE_GLYPHS = Object.freeze({
  I: '▮▮▮▮',
  J: '▪··|▪▪▪',
  L: '··▪|▪▪▪',
  O: '▪▪|▪▪',
  S: '·▪▪|▪▪·',
  T: '·▪·|▪▪▪',
  Z: '▪▪·|·▪▪',
});

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function pieceClass(type) {
  return type ? `is-${String(type).toLowerCase()}` : '';
}

export function miniCells(type) {
  if (!type || !SHAPES[type]) return [];
  const cells = SHAPES[type][0];
  const maxX = Math.max(...cells.map((cell) => cell[0]));
  const maxY = Math.max(...cells.map((cell) => cell[1]));
  const width = maxX + 1;
  const height = maxY + 1;
  const offsetX = Math.floor((4 - width) / 2);
  const offsetY = Math.floor((4 - height) / 2);
  return cells.map(([x, y]) => [x + offsetX, y + offsetY]);
}

/**
 * Renders a 4x4 mini piece for HOLD / NEXT. Empty cells keep the grid stable
 * so three previews always line up and do not jump around between pieces.
 */
export function renderMiniPiece(type, { label = '', empty = false } = {}) {
  if (empty || !type) {
    return `<div class="spa-tt-mini is-empty" role="img" aria-label="${escapeHtml(label || '空')}"><span class="spa-tt-mini-dot" aria-hidden="true">·</span></div>`;
  }
  const filled = new Set(miniCells(type).map(([x, y]) => `${x},${y}`));
  let cells = '';
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      const on = filled.has(`${x},${y}`);
      cells += `<span class="spa-tt-mini-cell${on ? ` is-on ${pieceClass(type)}` : ''}"></span>`;
    }
  }
  return `<div class="spa-tt-mini ${pieceClass(type)}" role="img" aria-label="${escapeHtml(label || PIECE_NAMES[type] || type)}">${cells}</div>`;
}

export function renderHold(state) {
  return `
    <section class="spa-tt-panel spa-tt-hold" aria-label="暂存区">
      <div class="spa-tt-panel-title">HOLD</div>
      ${renderMiniPiece(state.hold, {
        empty: state.hold === null,
        label: state.hold ? `暂存 ${PIECE_NAMES[state.hold]}` : '暂存区为空',
      })}
      <div class="spa-tt-hold-state ${state.canHold ? 'is-ready' : 'is-used'}">
        ${state.canHold ? '可暂存' : '本块已用'}
      </div>
    </section>
  `;
}

export function renderNext(state) {
  return `
    <section class="spa-tt-panel spa-tt-next" aria-label="预览队列">
      <div class="spa-tt-panel-title">NEXT</div>
      ${state.next
        .map((type, index) =>
          `<div class="spa-tt-next-slot${index === 0 ? ' is-first' : ''}">${renderMiniPiece(type, {
            label: `第 ${index + 1} 个预览 ${PIECE_NAMES[type] || type}`,
          })}</div>`,
        )
        .join('')}
    </section>
  `;
}

export function renderStats(state) {
  return `
    <section class="spa-tt-panel spa-tt-stats" aria-label="得分数据">
      <div class="spa-tt-stat">
        <span class="spa-tt-stat-label">SCORE</span>
        <strong class="spa-tt-stat-value" data-role="score">${state.score}</strong>
      </div>
      <div class="spa-tt-stat">
        <span class="spa-tt-stat-label">LV</span>
        <strong class="spa-tt-stat-value" data-role="level">${state.level}</strong>
      </div>
      <div class="spa-tt-stat">
        <span class="spa-tt-stat-label">LINES</span>
        <strong class="spa-tt-stat-value" data-role="lines">${state.lines}</strong>
      </div>
    </section>
  `;
}

export function renderSideButtons(state) {
  const paused = state.status === 'paused';
  return `
    <div class="spa-tt-side-actions">
      <button type="button" class="spa-tt-side-btn" data-tt-act="pause" aria-label="${paused ? '继续游戏' : '暂停游戏'}">
        ${paused ? '▶' : 'Ⅱ'}
      </button>
      <button type="button" class="spa-tt-side-btn" data-tt-act="new" aria-label="重新开始">↻</button>
    </div>
  `;
}

export function renderRightPanel(state) {
  const combo = state.combo;
  return `
    ${renderNext(state)}
    <section class="spa-tt-panel spa-tt-meta" aria-label="最高分与连击">
      <div class="spa-tt-meta-row">
        <span class="spa-tt-meta-label">BEST</span>
        <strong class="spa-tt-meta-value" data-role="best">${state.bestScore}</strong>
      </div>
      <div class="spa-tt-meta-row ${combo >= 2 ? 'is-hot' : ''}">
        <span class="spa-tt-meta-label">COMBO</span>
        <strong class="spa-tt-meta-value" data-role="combo">${combo >= 2 ? `×${combo}` : '—'}</strong>
      </div>
      <div class="spa-tt-b2b ${state.b2b ? 'is-on' : ''}" title="Back-to-Back">
        <span class="spa-tt-b2b-led" aria-hidden="true"></span>
        <span>B2B</span>
      </div>
    </section>
  `;
}

function cellTypeAt(state, x, y) {
  if (y < HIDDEN_ROWS || y >= BOARD_ROWS) return null;
  return state.board[y]?.[x] ?? null;
}

export function renderBoard(state, options = {}) {
  const active = new Map();
  for (const cell of getPieceCells(state.current)) {
    active.set(`${cell.x},${cell.y}`, state.current.type);
  }
  const ghost = new Map();
  if (state.status !== 'gameover') {
    for (const cell of getGhostCells(state)) {
      // Do not paint a ghost underneath the live piece.
      if (!active.has(`${cell.x},${cell.y}`)) {
        ghost.set(`${cell.x},${cell.y}`, state.current.type);
      }
    }
  }

  let cells = '';
  for (let y = HIDDEN_ROWS; y < BOARD_ROWS; y += 1) {
    for (let x = 0; x < BOARD_COLS; x += 1) {
      const key = `${x},${y}`;
      const locked = cellTypeAt(state, x, y);
      const activeType = active.get(key);
      const ghostType = ghost.get(key);
      const shownType = activeType || locked;
      const classes = ['spa-tt-cell'];
      if (locked) classes.push('is-locked');
      if (shownType) classes.push('is-filled', pieceClass(shownType));
      if (activeType) classes.push('is-active');
      if (ghostType) classes.push('is-ghost', pieceClass(ghostType));
      if (options.clearingRows?.includes(y)) classes.push('is-clearing');
      const label = shownType
        ? `第 ${y - HIDDEN_ROWS + 1} 行第 ${x + 1} 列，${PIECE_NAMES[shownType] || shownType}`
        : `第 ${y - HIDDEN_ROWS + 1} 行第 ${x + 1} 列，空`;
      cells += `<div class="${classes.join(' ')}" data-x="${x}" data-y="${y}" role="gridcell" aria-label="${label}"></div>`;
    }
  }

  return `<div class="spa-tt-board" data-role="board" role="grid" aria-label="俄罗斯方块主屏幕，10 列 20 行">${cells}</div>`;
}

export function formatCombo(combo) {
  return Number(combo) >= 2 ? `COMBO ×${combo}` : '';
}

export function formatFlash(flash) {
  if (!flash) return '';
  const label = flash.label || actionLabel(flash.action) || '';
  if (!label) return '';
  const b2b = flash.b2b ? 'B2B ' : '';
  const combo = formatCombo(flash.combo);
  return `
    <div class="spa-tt-flash" data-role="flash" role="status" aria-live="polite">
      <strong class="spa-tt-flash-title">${escapeHtml(b2b)}${escapeHtml(label)}</strong>
      ${flash.points ? `<span class="spa-tt-flash-points">+${flash.points}</span>` : ''}
      ${combo ? `<span class="spa-tt-flash-combo">${escapeHtml(combo)}</span>` : ''}
    </div>
  `;
}

export function renderOverlay(state) {
  if (state.status === 'gameover') {
    return `
      <div class="spa-tt-overlay is-gameover" data-overlay="gameover" role="dialog" aria-modal="true" aria-label="游戏结束">
        <div class="spa-tt-overlay-card">
          <div class="spa-tt-overlay-kicker">GAME OVER</div>
          <div class="spa-tt-overlay-title">方块堆满了</div>
          <div class="spa-tt-overlay-sub">${state.score} 分 · ${state.lines} 行 · LV ${state.level}</div>
          <div class="spa-tt-overlay-actions">
            <button type="button" class="spa-tt-overlay-btn is-primary" data-tt-act="new">再来一局</button>
          </div>
        </div>
      </div>
    `;
  }
  if (state.status === 'paused') {
    return `
      <div class="spa-tt-overlay is-paused" data-overlay="paused" role="dialog" aria-modal="true" aria-label="游戏暂停">
        <div class="spa-tt-overlay-card">
          <div class="spa-tt-overlay-kicker">PAUSE</div>
          <div class="spa-tt-overlay-title">已暂停</div>
          <div class="spa-tt-overlay-sub">回来继续，方块不会偷跑</div>
          <div class="spa-tt-overlay-actions">
            <button type="button" class="spa-tt-overlay-btn is-primary" data-tt-act="pause">继续</button>
            <button type="button" class="spa-tt-overlay-btn" data-tt-act="new">重开</button>
          </div>
        </div>
      </div>
    `;
  }
  return '';
}

export function renderControls(state) {
  const holdDisabled = !state.canHold || state.status !== 'playing';
  return `
    <div class="spa-tt-deck" aria-label="掌机按键区">
      <div class="spa-tt-pad is-left">
        <button type="button" class="spa-tt-key spa-tt-holdkey ${holdDisabled ? 'is-used' : ''}" data-tt-act="hold" aria-label="暂存当前方块" ${holdDisabled ? 'aria-disabled="true"' : ''}>
          <span class="spa-tt-key-glyph">⇄</span><span class="spa-tt-key-text">HOLD</span>
        </button>
        <div class="spa-tt-dpad" role="group" aria-label="移动方向键">
          <button type="button" class="spa-tt-key spa-tt-dir is-left" data-tt-act="left" aria-label="左移"><span>←</span></button>
          <button type="button" class="spa-tt-key spa-tt-dir is-down" data-tt-act="soft" aria-label="软降"><span>↓</span></button>
          <button type="button" class="spa-tt-key spa-tt-dir is-right" data-tt-act="right" aria-label="右移"><span>→</span></button>
        </div>
      </div>
      <div class="spa-tt-pad is-right" role="group" aria-label="旋转与硬降功能键">
        <button type="button" class="spa-tt-key spa-tt-fn is-ccw" data-tt-act="ccw" aria-label="逆时针旋转">
          <span class="spa-tt-key-glyph">↺</span><span class="spa-tt-key-text">左旋</span>
        </button>
        <button type="button" class="spa-tt-key spa-tt-fn is-cw" data-tt-act="cw" aria-label="顺时针旋转">
          <span class="spa-tt-key-glyph">↻</span><span class="spa-tt-key-text">右旋</span>
        </button>
        <button type="button" class="spa-tt-key spa-tt-fn is-flip" data-tt-act="flip" aria-label="一百八十度旋转">
          <span class="spa-tt-key-glyph">⟳</span><span class="spa-tt-key-text">180°</span>
        </button>
        <button type="button" class="spa-tt-key spa-tt-fn is-hard" data-tt-act="hard" aria-label="硬降">
          <span class="spa-tt-key-glyph">⤓</span><span class="spa-tt-key-text">硬降</span>
        </button>
      </div>
    </div>
  `;
}

export function renderMarkup(state, options = {}) {
  const { flash = null, clearingRows = [] } = options;
  const statusText =
    state.status === 'paused' ? 'PAUSED' : state.status === 'gameover' ? 'OVER' : 'PLAY';
  return `
    <div class="spa-tt is-${state.status}" data-status="${state.status}">
      <div class="spa-tt-bezel">
        <span class="spa-tt-screw is-tl" aria-hidden="true"></span>
        <span class="spa-tt-screw is-tr" aria-hidden="true"></span>
        <span class="spa-tt-screw is-bl" aria-hidden="true"></span>
        <span class="spa-tt-screw is-br" aria-hidden="true"></span>
        <div class="spa-tt-screen">
          <div class="spa-tt-brandbar">
            <span class="spa-tt-brand">TETRIS<span class="spa-tt-brand-dot">·</span>POCKET</span>
            <span class="spa-tt-power"><span class="spa-tt-power-led"></span>${statusText}</span>
          </div>
          <div class="spa-tt-layout">
            <aside class="spa-tt-col is-left">
              ${renderHold(state)}
              ${renderStats(state)}
              ${renderSideButtons(state)}
            </aside>
            <div class="spa-tt-stage">
              ${renderBoard(state, { clearingRows })}
              ${formatFlash(flash)}
              ${renderOverlay(state)}
              <div class="spa-tt-scanlines" aria-hidden="true"></div>
            </div>
            <aside class="spa-tt-col is-right">
              ${renderRightPanel(state)}
            </aside>
          </div>
        </div>
      </div>
      ${renderControls(state)}
      <div class="spa-tt-tip">← → 移动 · ↓ 软降 · Space 硬降 · Z/X 旋转 · A 180° · C 暂存 · P 暂停</div>
    </div>
  `;
}

export { VISIBLE_ROWS, BOARD_COLS, BOARD_ROWS };