/**
 * Tetris presentation layer. No DOM globals are
 * touched at module scope, so the whole file imports cleanly under Node.
 *
 * The approved CAT-07 layout is a single CatCart cartridge face:
 *   4-cell HUD strip -> big 10x20 well + one unified right rail -> twin thumb
 *   pods -> shortcut tip. There is deliberately no second handheld bezel:
 *   the shell already owns the cartridge border and shadow.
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

/**
 * Normalised mini-piece coordinates. The preview grid is sized to the shape
 * itself (4x1 for I, 3x2 for J/L/S/T/Z, 2x2 for O) and CSS `place-content:
 * center` centres the track group, so every preview sits dead-centre in the
 * fixed-height preview window instead of drifting with the spawn rotation.
 */
export function miniCells(type) {
  if (!type || !SHAPES[type]) return [];
  const cells = SHAPES[type][0];
  const minX = Math.min(...cells.map((cell) => cell[0]));
  const minY = Math.min(...cells.map((cell) => cell[1]));
  return cells.map(([x, y]) => [x - minX, y - minY]);
}

/**
 * Renders a compact piece preview for NEXT / HOLD. Filled cells keep the
 * shared `.spa-tt-mini-cell.is-on` contract used by the tests, with four lit
 * cells per piece and no overflow outside the 38px / 32px preview window.
 */
export function renderMiniPiece(type, { label = '', empty = false, compact = false } = {}) {
  const compactClass = compact ? ' is-compact' : '';
  if (empty || !type) {
    return `<div class="spa-tt-mini is-empty${compactClass}" role="img" aria-label="${escapeHtml(label || '空')}"><span class="spa-tt-mini-dot" aria-hidden="true">·</span></div>`;
  }
  const cells = miniCells(type);
  const width = Math.max(...cells.map(([x]) => x)) + 1;
  const height = Math.max(...cells.map(([, y]) => y)) + 1;
  const filled = new Set(cells.map(([x, y]) => `${x},${y}`));
  let html = '';
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const on = filled.has(`${x},${y}`);
      html += `<span class="spa-tt-mini-cell${on ? ` is-on ${pieceClass(type)}` : ''}"></span>`;
    }
  }
  return `<div class="spa-tt-mini ${pieceClass(type)}${compactClass}" style="--tt-mini-w:${width};--tt-mini-h:${height}" role="img" aria-label="${escapeHtml(label || PIECE_NAMES[type] || type)}">${html}</div>`;
}

export function renderStats(state) {
  return `
    <section class="spa-tt-hud" aria-label="对局数据">
      <div class="spa-tt-stat is-score">
        <span class="spa-tt-stat-k">分数</span>
        <strong class="spa-tt-stat-v" data-role="score">${state.score}</strong>
      </div>
      <div class="spa-tt-stat is-best">
        <span class="spa-tt-stat-k">最高</span>
        <strong class="spa-tt-stat-v" data-role="best">${state.bestScore}</strong>
      </div>
      <div class="spa-tt-stat">
        <span class="spa-tt-stat-k">等级</span>
        <strong class="spa-tt-stat-v" data-role="level">${state.level}</strong>
      </div>
      <div class="spa-tt-stat">
        <span class="spa-tt-stat-k">消行</span>
        <strong class="spa-tt-stat-v" data-role="lines">${state.lines}</strong>
      </div>
    </section>
  `;
}

export function renderNext(state) {
  const next = Array.isArray(state.next) ? state.next : [];
  const slots = next
    .map(
      (type, index) => `
        <div class="spa-tt-next-slot${index === 0 ? ' is-first' : ' is-sub'}">
          ${renderMiniPiece(type, {
            compact: index > 0,
            label: `第 ${index + 1} 个预览 ${PIECE_NAMES[type] || type}`,
          })}
        </div>
      `,
    )
    .join('');
  return `
    <section class="spa-tt-panel spa-tt-next" aria-label="预览队列">
      <div class="spa-tt-box-head"><span class="spa-tt-box-title">下一个</span></div>
      <div class="spa-tt-next-list">${slots}</div>
    </section>
  `;
}

export function renderTac(state) {
  const combo = Number(state.combo) || 0;
  return `
    <div class="spa-tt-tac" role="group" aria-label="连击与背靠背状态">
      <div class="spa-tt-tac-cell">
        <span class="spa-tt-tac-k">COMBO</span>
        <strong class="spa-tt-tac-v" data-role="combo">${combo >= 2 ? `×${combo}` : '—'}</strong>
      </div>
      <div class="spa-tt-tac-b2b${state.b2b ? ' is-on' : ''}" title="Back-to-Back">
        <span class="spa-tt-b2b-dot" aria-hidden="true"></span>
        <span>B2B</span>
      </div>
    </div>
  `;
}

export function renderSideButtons(state, options = {}) {
  const paused = state.status === 'paused';
  const newArmed = Boolean(options.newArmed);
  return `
    <div class="spa-tt-sys-row spa-dock" role="group" aria-label="系统按键">
      <button type="button" class="spa-key spa-tt-sys-btn" data-tt-act="pause" aria-label="${paused ? '继续游戏' : '暂停游戏'}"><span>${paused ? '继续' : '暂停'}</span></button>
      <button type="button" class="spa-key spa-tt-sys-btn${newArmed ? ' is-armed' : ''}" data-tt-act="new" aria-label="${newArmed ? '再次点击确认重新开始' : '重新开始'}"><span>${newArmed ? '确认?' : '重开'}</span></button>
    </div>
  `;
}

export function renderHold(state) {
  const used = !state.canHold || state.status !== 'playing';
  const preview = state.hold
    ? renderMiniPiece(state.hold, { label: `暂存 ${PIECE_NAMES[state.hold] || state.hold}` })
    : renderMiniPiece(null, { empty: true, label: '暂存区为空' });
  return `
    <button type="button" class="spa-tt-holdkey${used ? ' is-used' : ''}" data-tt-act="hold" aria-label="暂存当前方块"${used ? ' aria-disabled="true"' : ''}>
      <span class="spa-tt-hold-head">
        <span class="spa-tt-hold-title">暂存</span>
        <span class="spa-tt-hold-led${used ? ' is-off' : ''}" aria-hidden="true"></span>
      </span>
      ${preview}
      <span class="spa-tt-hold-cta">${state.canHold ? '⇄ 切换暂存' : '本块已用'}</span>
    </button>
  `;
}

export function renderRightPanel(state, options = {}) {
  return `
    <aside class="spa-tt-rail" aria-label="预览、连击与暂存栏">
      ${renderNext(state)}
      ${renderTac(state)}
      ${renderSideButtons(state, options)}
      ${renderHold(state)}
    </aside>
  `;
}

// Visible cells are indexed in the same row-major order as the grid.
function movingCells(state) {
  const moving = new Map();
  const mark = ({ x, y }, role) => {
    if (x < 0 || x >= BOARD_COLS || y < HIDDEN_ROWS || y >= BOARD_ROWS) return;
    moving.set((y - HIDDEN_ROWS) * BOARD_COLS + x, role);
  };
  if (state.status !== 'gameover') {
    for (const cell of getGhostCells(state)) mark(cell, 'ghost');
  }
  for (const cell of getPieceCells(state.current)) mark(cell, 'active');
  return moving;
}

function cellView(state, index, role, clearingRows) {
  const x = index % BOARD_COLS;
  const y = HIDDEN_ROWS + Math.floor(index / BOARD_COLS);
  const locked = state.board[y][x];
  const type = role === 'active' ? state.current.type : locked;
  const classes = ['spa-tt-cell'];
  if (locked) classes.push('is-locked');
  if (type) classes.push('is-filled', pieceClass(type));
  if (role === 'active') classes.push('is-active');
  if (role === 'ghost') classes.push('is-ghost', pieceClass(state.current.type));
  if (clearingRows?.includes(y)) classes.push('is-clearing');
  const label = `第 ${y - HIDDEN_ROWS + 1} 行第 ${x + 1} 列，${type ? PIECE_NAMES[type] || type : '空'}`;
  return { x, y, className: classes.join(' '), label };
}

// Between locks only the falling piece, its shadow and soft-drop points can change.
export function bindFallingPiece(root, state) {
  const cells = root.querySelectorAll?.('.spa-tt-cell');
  if (cells?.length !== VISIBLE_ROWS * BOARD_COLS) return null;
  const score = root.querySelector('[data-role="score"]');
  const best = root.querySelector('[data-role="best"]');
  let previous = movingCells(state);
  return (next) => {
    const moving = movingCells(next);
    for (const i of new Set([...previous.keys(), ...moving.keys()])) {
      const role = moving.get(i);
      if (previous.get(i) === role) continue;
      const { className, label } = cellView(next, i, role);
      cells[i].className = className;
      cells[i].setAttribute('aria-label', label);
    }
    previous = moving;
    if (score.textContent !== String(next.score)) score.textContent = String(next.score);
    if (best.textContent !== String(next.bestScore)) best.textContent = String(next.bestScore);
  };
}

export function renderBoard(state, options = {}) {
  const moving = movingCells(state);
  let cells = '';
  for (let i = 0; i < VISIBLE_ROWS * BOARD_COLS; i++) {
    const { x, y, className, label } = cellView(state, i, moving.get(i), options.clearingRows);
    cells += `<div class="${className}" data-x="${x}" data-y="${y}" role="gridcell" aria-label="${label}"></div>`;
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

export function renderOverlay(state, options = {}) {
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
    const newArmed = Boolean(options.newArmed);
    return `
      <div class="spa-tt-overlay is-paused" data-overlay="paused" role="dialog" aria-modal="true" aria-label="游戏暂停">
        <div class="spa-tt-overlay-card">
          <div class="spa-tt-overlay-kicker">PAUSE</div>
          <div class="spa-tt-overlay-title">已暂停</div>
          <div class="spa-tt-overlay-sub">回来继续，方块不会偷跑</div>
          <div class="spa-tt-overlay-actions">
            <button type="button" class="spa-tt-overlay-btn is-primary" data-tt-act="pause">继续</button>
            <button type="button" class="spa-tt-overlay-btn${newArmed ? ' is-armed' : ''}" data-tt-act="new">${newArmed ? '再点确认' : '重开'}</button>
          </div>
        </div>
      </div>
    `;
  }
  return '';
}

export function renderControls() {
  return `
    <div class="spa-tt-deck" aria-label="掌机按键区">
      <div class="spa-tt-pad is-left" role="group" aria-label="移动方向键">
        <div class="spa-tt-key-row">
          <button type="button" class="spa-tt-key is-main is-dir" data-tt-act="left" aria-label="左移">
            <span class="spa-tt-dir-glyph">←</span>
          </button>
          <button type="button" class="spa-tt-key is-main is-dir" data-tt-act="right" aria-label="右移">
            <span class="spa-tt-dir-glyph">→</span>
          </button>
        </div>
        <button type="button" class="spa-tt-key is-wide is-soft" data-tt-act="soft" aria-label="软降">
          <span class="spa-tt-key-glyph">↓</span><span class="spa-tt-key-text">软降</span>
        </button>
      </div>
      <div class="spa-tt-pad is-right" role="group" aria-label="旋转与硬降功能键">
        <div class="spa-tt-key-row">
          <button type="button" class="spa-tt-key is-main is-fn is-col" data-tt-act="ccw" aria-label="逆时针旋转">
            <span class="spa-tt-key-glyph">↺</span><span class="spa-tt-key-text">左旋</span>
          </button>
          <button type="button" class="spa-tt-key is-main is-fn is-col" data-tt-act="cw" aria-label="顺时针旋转">
            <span class="spa-tt-key-glyph">↻</span><span class="spa-tt-key-text">右旋</span>
          </button>
        </div>
        <div class="spa-tt-key-row is-right-bot">
          <button type="button" class="spa-tt-key is-sub is-fn is-col" data-tt-act="flip" aria-label="一百八十度旋转">
            <span class="spa-tt-key-glyph">⟳</span><span class="spa-tt-key-text">180°</span>
          </button>
          <button type="button" class="spa-tt-key is-sub is-hard" data-tt-act="hard" aria-label="硬降">
            <span class="spa-tt-key-glyph">⤓</span><span class="spa-tt-key-text">硬降</span>
          </button>
        </div>
      </div>
    </div>
  `;
}

export function renderMarkup(state, options = {}) {
  const { flash = null, clearingRows = [], newArmed = false } = options;
  return `
    <div class="spa-tt is-${state.status}" data-status="${state.status}">
      ${renderStats(state)}
      <div class="spa-tt-stage-row">
        <div class="spa-tt-stage">
          ${renderBoard(state, { clearingRows })}
          ${formatFlash(flash)}
          ${renderOverlay(state, { newArmed })}
        </div>
        ${renderRightPanel(state, { newArmed })}
      </div>
      ${renderControls(state)}
      <div class="spa-tt-tip">← → 移动 · ↓ 软降 · Space 硬降 · Z/X 旋转 · A 180° · C 暂存 · P 暂停</div>
    </div>
  `;
}

export { VISIBLE_ROWS, BOARD_COLS, BOARD_ROWS };