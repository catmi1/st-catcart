/**
 * Water Sort presentation layer. Pure string rendering only: the controller
 * owns selection, event handling, persistence and lifecycle.
 *
 * The cartridge follows the apothecary-cabinet language of the final design:
 * a slim four-cell HUD, four retro keys, and tiers of slender rolled-lip glass
 * vials standing on physical shelf ledges. Every bottle is a real <button>, so
 * tap targets stay generous even with 17 vials on a 340px phone.
 *
 * Liquid layers are rendered bottom -> top and flipped by CSS, which keeps the
 * markup readable while the glass fills from the bottom. Adjacent identical
 * colours merge into one continuous body: a hairline seam is only emitted when
 * the colour actually changes, and the topmost layer owns the meniscus sheen.
 */

const query = new URL(import.meta.url).search;
const { iconSvg } = await import(
  new URL(`../../shell/icons.js${query}`, import.meta.url).href
);
const {
  MAX_LEVEL,
  PALETTE,
  CAPACITY,
  colorInfo,
  countCompletedBottles,
  getLevelConfig,
  isBottleComplete,
  isWatersortStuck,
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
 * Balanced shelf tiers, capped at six vials per row so a 340px phone never
 * squeezes a bottle. 7-12 bottles use two even tiers; 13-17 (the 14-colour
 * ceiling plus the rescue bottle) use three.
 */
const SHELF_LAYOUTS = Object.freeze({
  7: [4, 3],
  8: [4, 4],
  9: [5, 4],
  10: [5, 5],
  11: [6, 5],
  12: [6, 6],
  13: [5, 4, 4],
  14: [5, 5, 4],
  15: [6, 5, 4],
  16: [6, 6, 4],
  17: [6, 6, 5],
});

export function shelfLayoutForBottleCount(count) {
  const safe = Math.max(1, Math.floor(Number(count) || 0));
  if (safe <= 6) return [safe];
  if (safe <= 12) {
    const top = Math.ceil(safe / 2);
    return [top, safe - top];
  }
  if (SHELF_LAYOUTS[safe]) return SHELF_LAYOUTS[safe].slice();
  // Defensive fallback for counts above the engine's 17-bottle ceiling.
  const rows = [];
  let left = safe;
  while (left > 0) {
    const size = Math.min(6, Math.ceil(left / Math.ceil(left / 6)));
    rows.push(size);
    left -= size;
  }
  return rows;
}

/**
 * Column count for the grid contract. With shelf tiers it is the widest tier,
 * which keeps every vial in a level at one identical width.
 */
export function columnsForBottleCount(count) {
  return Math.max(...shelfLayoutForBottleCount(count));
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

export function renderLayer(colorId, depth, options = {}) {
  const info = colorInfo(colorId);
  const symbol = info ? info.symbol : '?';
  const name = info ? info.name : `颜色${colorId}`;
  const classes = ['spa-ws-layer', colorClass(colorId)];
  if (options.isSurface) classes.push('is-surface');
  if (options.hasSeam) classes.push('has-seam');
  return `<span class="${classes.join(' ')}" data-ws-layer="${depth}" data-ws-color="${colorId}" data-ws-symbol="${symbol}" title="${escapeHtml(`${name} ${symbol}`)}">
        <span class="spa-ws-layer-label" aria-hidden="true">${symbol}</span>
      </span>`;
}

export function renderBottle(bottle, index, options = {}) {
  const capacity = Number.isInteger(options.capacity) ? options.capacity : CAPACITY;
  const selected = options.selection === index;
  const invalid = options.invalidIndex === index;
  const complete = isBottleComplete(bottle, capacity);
  const empty = !Array.isArray(bottle) || bottle.length === 0;
  const classes = ['spa-ws-bottle'];
  if (selected) classes.push('is-selected');
  if (complete) classes.push('is-complete');
  if (empty) classes.push('is-empty');
  if (invalid) classes.push('is-invalid');

  const source = Array.isArray(bottle) ? bottle : [];
  const layers = source
    .map((colorId, depth) =>
      renderLayer(colorId, depth, {
        isSurface: depth === source.length - 1,
        hasSeam: depth > 0 && source[depth - 1] !== colorId,
      }),
    )
    .join('');

  return `<button type="button" class="${classes.join(' ')}" data-ws-bottle="${index}" data-ws-role="bottle" data-ws-height="${source.length}" data-ws-complete="${complete ? 'true' : 'false'}" aria-pressed="${selected ? 'true' : 'false'}" aria-label="${escapeHtml(bottleAriaLabel(source, index))}">
      <span class="spa-ws-bottle-caret" aria-hidden="true"></span>
      ${complete ? '<span class="spa-ws-bottle-cork" aria-hidden="true"></span>' : ''}
      <span class="spa-ws-bottle-neck" aria-hidden="true"></span>
      <span class="spa-ws-bottle-glass" aria-hidden="true">
        <span class="spa-ws-liquid">${layers}</span>
        <span class="spa-ws-glass-shine" aria-hidden="true"></span>
      </span>
    </button>`;
}

export function renderHud(state) {
  const config = getLevelConfig(state.level);
  const completed = countCompletedBottles(state.bottles, state.capacity);
  return `<div class="spa-ws-hud" role="group" aria-label="关卡信息">
      <div class="spa-ws-stat is-level"><span class="spa-ws-stat-label">关卡</span><span class="spa-ws-stat-value" data-role="level">Lv ${state.level}</span></div>
      <div class="spa-ws-stat is-progress"><span class="spa-ws-stat-label">归色</span><span class="spa-ws-stat-value" data-role="cleared">${completed}/${config.colors}</span></div>
      <div class="spa-ws-stat"><span class="spa-ws-stat-label">步数</span><span class="spa-ws-stat-value" data-role="moves">${state.moves}</span></div>
      <div class="spa-ws-stat"><span class="spa-ws-stat-label">最高</span><span class="spa-ws-stat-value" data-role="best">Lv ${state.bestLevel}</span></div>
    </div>`;
}

export function renderToolbar(state) {
  const canUndo = Array.isArray(state.undoStack) && state.undoStack.length > 0;
  return `<div class="spa-ws-actions spa-dock" role="group" aria-label="倒水瓶工具栏">
      <button type="button" class="spa-key spa-ws-btn" data-act="reset-progress" aria-label="重置进度，从第 1 关重新开始"><span>重置</span></button>
      <button type="button" class="spa-key spa-ws-btn" data-act="restart" aria-label="重开本关"><span>重开</span></button>
      <button type="button" class="spa-key spa-ws-btn spa-ws-assist-btn ${state.assist ? 'is-on' : ''}" data-act="assist" aria-pressed="${state.assist ? 'true' : 'false'}" aria-label="切换色标辅助"><span>色标 ${state.assist ? '开' : '关'}</span></button>
      <button type="button" class="spa-key spa-ws-btn spa-ws-add-btn is-soft${state.extraBottleUsed ? ' is-spent' : ''}" data-act="add-bottle" ${state.extraBottleUsed ? 'disabled' : ''} aria-label="加一个空瓶救场，本关限一次"><span>${state.extraBottleUsed ? '加瓶已用' : '加瓶 ×1'}</span></button>
      <button type="button" class="spa-key spa-ws-btn" data-act="undo" ${canUndo ? '' : 'disabled'} aria-label="撤回一步"><span>撤回</span></button>
    </div>`;
}

/**
 * Fixed shelf capacity for a level so tapping "加瓶" never shifts, resizes, or
 * reflows any existing bottle: before the rescue bottle is used, its future
 * slot is already accounted for at the end of the final shelf row.
 */
export function reservedBottleCapacity(state) {
  const actual = Array.isArray(state?.bottles) ? state.bottles.length : 0;
  if (actual <= 0) return 1;
  return state.extraBottleUsed ? actual : actual + 1;
}

export function renderShelves(state, selection, invalidIndex) {
  const layout = shelfLayoutForBottleCount(reservedBottleCapacity(state));
  let cursor = 0;
  return layout
    .map((size, rowIndex) => {
      const slice = state.bottles.slice(cursor, cursor + size);
      const bottles = slice
        .map((bottle, offset) =>
          renderBottle(bottle, cursor + offset, {
            capacity: state.capacity,
            selection,
            invalidIndex,
          }),
        );
      const emptySlots = Math.max(0, size - slice.length);
      for (let i = 0; i < emptySlots; i += 1) {
        bottles.push('<span class="spa-ws-bottle-spacer" data-ws-role="spacer" aria-hidden="true"></span>');
      }
      cursor += slice.length;
      return `<div class="spa-ws-shelf-row" data-ws-row="${rowIndex}" data-ws-row-size="${size}">
        <div class="spa-ws-bottle-row">${bottles.join('\n        ')}</div>
        <div class="spa-ws-shelf-ledge" aria-hidden="true"></div>
      </div>`;
    })
    .join('\n      ');
}

export function renderOverlay(state, options = {}) {
  if (options.confirmReset === true) {
    return `<div class="spa-ws-overlay spa-ws-overlay-confirm" data-overlay="confirm-reset" role="dialog" aria-modal="true" aria-label="确认重置进度">
      <div class="spa-ws-win-card spa-ws-confirm-card">
        <div class="spa-ws-win-title">从第 1 关重新开始？</div>
        <div class="spa-ws-win-sub">当前第 ${state.level} 关进度将清零（保留最高纪录 Lv ${state.bestLevel}）</div>
        <div class="spa-ws-confirm-actions">
          <button type="button" class="spa-btn spa-ws-confirm-cancel" data-act="cancel-reset">取消</button>
          <button type="button" class="spa-btn spa-btn-primary spa-ws-confirm-ok" data-act="confirm-reset">确认重置</button>
        </div>
      </div>
    </div>`;
  }
  if (state.status !== 'won') return '';
  const config = getLevelConfig(state.level);
  const next = getLevelConfig(state.level + 1);
  return `<div class="spa-ws-overlay spa-ws-overlay-win" data-overlay="win" role="dialog" aria-modal="true" aria-label="本关通关">
      <div class="spa-ws-win-card">
        <div class="spa-ws-win-icon" aria-hidden="true">${iconSvg('trophy', { size: 30, strokeWidth: 1.9 })}</div>
        <div class="spa-ws-win-title">第 ${state.level} 关 · 归色完成！</div>
        <div class="spa-ws-win-sub">${state.moves} 步 · ${config.colors} 色全部封口</div>
        ${state.level === MAX_LEVEL
          ? '<button type="button" class="spa-btn spa-btn-primary spa-ws-next" data-act="restart">重玩本关</button>'
          : `<button type="button" class="spa-btn spa-btn-primary spa-ws-next" data-act="next-level" aria-label="进入下一关">下一关 · ${next.colors} 色 ${next.bottles} 瓶</button>`}
      </div>
    </div>`;
}

export function renderMarkup(state, options = {}) {
  if (!state || !Array.isArray(state.bottles)) return '';
  const selection = Number.isInteger(options.selection) ? options.selection : null;
  const invalidIndex = Number.isInteger(options.invalidIndex)
    ? options.invalidIndex
    : null;
  const confirmReset = options.confirmReset === true;
  const slotCapacity = reservedBottleCapacity(state);
  const columns = columnsForBottleCount(slotCapacity);
  const layout = shelfLayoutForBottleCount(slotCapacity);

  const stuck = isWatersortStuck(state);
  const stuckBanner = stuck
    ? `<div class="spa-ws-stuck-banner" data-role="stuck-banner" role="status" aria-live="polite">当前已无路可倒：可点「撤回」${state.extraBottleUsed ? '或「重开」' : '、「加瓶 ×1」或「重开」'}</div>`
    : '';

  return `<div class="spa-ws-panel${state.assist ? ' is-assist' : ''}" data-ws-level="${state.level}" data-ws-status="${state.status}"${stuck ? ' data-ws-stuck="true"' : ''}>
    <div class="spa-ws-head">
      ${renderHud(state)}
      ${renderToolbar(state)}
    </div>
    <div class="spa-ws-stage">
      <div class="spa-ws-grid" style="--ws-cols:${columns}" data-ws-bottles="${state.bottles.length}" data-ws-capacity="${slotCapacity}" data-ws-columns="${columns}" data-ws-rows="${layout.length}" data-ws-row-sizes="${layout.join(',')}">
      ${renderShelves(state, selection, invalidIndex)}
      </div>
      ${renderOverlay(state, { confirmReset })}
    </div>
    ${stuckBanner}
    <div class="spa-ws-tip">点瓶选起，再点同色顶层或空瓶倒入 · 满 4 格自动封口 · 色标开启可看 A–N</div>
  </div>`;
}

export const COLOR_SYMBOL_HINTS = PALETTE.map((color) => color.symbol).join('');