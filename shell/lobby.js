/**
 * CatCart lobby: ordered cartridge gallery, CAT-XX position codes and
 * long-press pointer sorting.
 *
 * The controller owns only the lobby markup + drag state. app.js still owns
 * navigation, active-game mounting and storage lifecycle; it passes the
 * catalog and the AppStorage surface through this module.
 */

export const LONG_PRESS_MS = 320;
export const DRAG_THRESHOLD_PX = 8;
export const CART_DRAG_CLASS = 'is-dragging';
export const DROP_BEFORE_CLASS = 'spa-drop-before';
export const DROP_AFTER_CLASS = 'spa-drop-after';

// Edge auto-scroll keeps a long cartridge drag alive while the pointer rests
// near the top/bottom of the scroll container, so CAT-09 can reach CAT-01 in
// one gesture. The step grows with how deep the pointer sits inside the zone.
export const EDGE_SCROLL_ZONE_PX = 44;
export const EDGE_SCROLL_INTERVAL_MS = 16;
export const EDGE_SCROLL_MIN_STEP_PX = 4;
export const EDGE_SCROLL_MAX_STEP_PX = 18;

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

const DEFAULT_ESCAPE = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

/** Positional cartridge code: CAT-01 … CAT-09, CAT-10 (never CAT-010). */
export function formatCartCode(index) {
  return `CAT-${String(Math.max(0, Number(index) || 0) + 1).padStart(2, '0')}`;
}

/**
 * Sort ready games by the stored user order. Unknown/new games are appended in
 * catalog order; ids that no longer exist are ignored.
 */
export function sortCatalogByOrder(readyGames, gameOrder) {
  const games = Array.isArray(readyGames) ? readyGames : [];
  const byId = new Map();
  for (const game of games) {
    if (game && typeof game.id === 'string' && !byId.has(game.id)) byId.set(game.id, game);
  }
  const seen = new Set();
  const ordered = [];
  if (Array.isArray(gameOrder)) {
    for (const rawId of gameOrder) {
      if (typeof rawId !== 'string') continue;
      const id = rawId.trim();
      if (!id || seen.has(id) || !byId.has(id)) continue;
      seen.add(id);
      ordered.push(byId.get(id));
    }
  }
  for (const game of games) {
    if (!game || typeof game.id !== 'string' || seen.has(game.id)) continue;
    seen.add(game.id);
    ordered.push(game);
  }
  return ordered;
}

/** Move one id to an insertion slot among the remaining ids. */
export function reorderGameIds(gameIds, draggedId, targetIndex) {
  const ids = Array.isArray(gameIds) ? gameIds.filter((id) => typeof id === 'string') : [];
  if (!ids.includes(draggedId)) return ids.slice();
  const rest = ids.filter((id) => id !== draggedId);
  const index = Math.min(rest.length, Math.max(0, Math.floor(Number(targetIndex) || 0)));
  rest.splice(index, 0, draggedId);
  return rest;
}

/** Merge a reordered visible subset back into the stored full order without losing hidden ids. */
export function mergeVisibleGameOrder(prevOrder, nextVisibleOrder) {
  const visible = Array.isArray(nextVisibleOrder) ? nextVisibleOrder.filter((id) => typeof id === 'string') : [];
  const visibleSet = new Set(visible);
  const prev = Array.isArray(prevOrder) ? prevOrder.filter((id) => typeof id === 'string') : [];
  const merged = [];
  let vIdx = 0;
  for (const id of prev) {
    if (visibleSet.has(id)) {
      if (vIdx < visible.length) merged.push(visible[vIdx++]);
    } else if (!merged.includes(id)) {
      merged.push(id);
    }
  }
  while (vIdx < visible.length) {
    const id = visible[vIdx++];
    if (!merged.includes(id)) merged.push(id);
  }
  return merged;
}

/** Build the inline custom-property style for declarative badge colours. */
export function badgeStyleAttr(game, escapeHtml = DEFAULT_ESCAPE) {
  const parts = [];
  if (game && typeof game.badgeBg === 'string' && game.badgeBg.trim()) {
    parts.push(`--spa-badge-bg: ${game.badgeBg.trim()};`);
  }
  if (game && typeof game.badgeBorder === 'string' && game.badgeBorder.trim()) {
    parts.push(`--spa-badge-border: ${game.badgeBorder.trim()};`);
  }
  return parts.length ? ` style="${escapeHtml(parts.join(' '))}"` : '';
}

/** Render the full `.spa-body` lobby markup. */
export function renderLobbyMarkup({
  readyGames = [],
  plannedGames = [],
  gameOrder = [],
  hiddenGames = [],
  hasSave = () => false,
  renderBadge = (id) => '',
  icon = () => '',
  escapeHtml = DEFAULT_ESCAPE,
  headerHtml = '',
  footerHtml = '',
} = {}) {
  const orderedReady = sortCatalogByOrder(readyGames, gameOrder);
  const hiddenSet = new Set(Array.isArray(hiddenGames) ? hiddenGames.filter((id) => typeof id === 'string') : []);
  const visibleReady = orderedReady.filter((game) => !hiddenSet.has(game.id));
  const hiddenCount = orderedReady.length - visibleReady.length;
  const cards = visibleReady.map((game, idx) => {
    const saved = Boolean(hasSave(game.id));
    const badgeStyle = badgeStyleAttr(game, escapeHtml);
    return `
        <button type="button" class="spa-game-card spa-game-ready" data-launch-game="${escapeHtml(game.id)}" data-game-badge="${escapeHtml(game.id)}">
          <span class="spa-cart-lip" aria-hidden="true">
            <span class="spa-cart-grips"><span></span><span></span><span></span></span>
            <span class="spa-cart-code">${formatCartCode(idx)}</span>
          </span>
          <span class="spa-cart-main">
            <span class="spa-game-icon" aria-hidden="true"${badgeStyle}>${renderBadge(game.id, { size: 42 })}</span>
            <span class="spa-game-meta">
              <span class="spa-game-name">
                <span>${escapeHtml(game.name)}</span>
                <span class="spa-pill spa-pill-ready">${saved ? '继续游玩' : '可玩'}</span>
              </span>
              <span class="spa-game-sub">${escapeHtml(game.subtitle)}</span>
            </span>
            <span class="spa-cart-paw-wm" aria-hidden="true">${icon('paw', { size: 18 })}</span>
          </span>
        </button>
      `;
  }).join('');

  const plannedCards = plannedGames.map((game) => `
      <button type="button" class="spa-plan-item" data-launch-game="${escapeHtml(game.id)}" disabled>
        <span class="spa-plan-name">${escapeHtml(game.name)}</span>
        <span class="spa-pill">${escapeHtml(game.phase)}</span>
      </button>
    `).join('');

  const countLabel = hiddenCount > 0
    ? `${visibleReady.length} 款显示 · 已收起 ${hiddenCount} 款`
    : `${visibleReady.length} 款可插卡`;

  return `
      <div class="spa-lobby">
        ${headerHtml ? headerHtml : ''}
        <div class="spa-lobby-section">
          <div class="spa-lobby-section-label">${icon('paw', { size: 13 })}<span>卡带库 · CATCART</span><span class="spa-lobby-count">${countLabel}</span></div>
          ${visibleReady.length > 0
            ? `<div class="spa-game-list">${cards}</div>`
            : `<div class="spa-lobby-empty">
                <div class="spa-muted">已收起全部 ${hiddenCount} 款卡带（存档均已保留）。</div>
                <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-shell-act="open-hidden-games">去菜单恢复卡带</button>
              </div>`}
          ${hiddenCount > 0 && visibleReady.length > 0
            ? `<button type="button" class="spa-shelf-footer-btn" data-shell-act="open-hidden-games">已收起 ${hiddenCount} 款卡带 · 点此在菜单恢复</button>`
            : ''}
        </div>
        ${plannedGames.length ? `
          <div class="spa-planned-section">
            <div class="spa-lobby-section-label"><span>待上架空卡槽</span><span class="spa-lobby-count">${plannedGames.length} 款规划中</span></div>
            <div class="spa-planned-list">${plannedCards}</div>
          </div>
        ` : ''}
        ${footerHtml
          ? footerHtml
          : (headerHtml
            ? ''
            : `
        <div class="spa-lobby-footer">
          ${icon('paw', { size: 12 })}
          <span>纯单机本地运行 · 随关随走，进度自动存盘</span>
          ${icon('paw', { size: 12 })}
        </div>`)}
      </div>
    `;
}

function cardMetrics(card) {
  const rect = card?.getBoundingClientRect?.();
  if (rect && Number.isFinite(rect.top) && Number.isFinite(rect.height)) {
    const left = Number.isFinite(rect.left) ? rect.left : Number(card?.offsetLeft);
    const width = Number.isFinite(rect.width) ? rect.width : Number(card?.offsetWidth);
    return {
      top: rect.top,
      height: rect.height,
      left: Number.isFinite(left) ? left : 0,
      width: Number.isFinite(width) ? width : 0,
    };
  }
  const top = Number(card?.offsetTop);
  const height = Number(card?.offsetHeight);
  const left = Number(card?.offsetLeft);
  const width = Number(card?.offsetWidth);
  return {
    top: Number.isFinite(top) ? top : 0,
    height: Number.isFinite(height) ? height : 0,
    left: Number.isFinite(left) ? left : 0,
    width: Number.isFinite(width) ? width : 0,
  };
}

function cardCenterY(metrics) {
  return metrics.top + metrics.height / 2;
}

function cardCenterX(metrics) {
  return metrics.left + metrics.width / 2;
}

/** Vertical overlap as a fraction of the shorter card (0 when side by side). */
function verticalOverlapRatio(a, b) {
  const top = Math.max(a.top, b.top);
  const bottom = Math.min(a.top + a.height, b.top + b.height);
  const overlap = Math.max(0, bottom - top);
  const shorter = Math.min(a.height, b.height);
  return shorter > 0 ? overlap / shorter : 0;
}

/**
 * True when the cartridge grid flows in visual rows (desktop two-column
 * lobby): some card shares more than half its height with the next card while
 * sitting at a different X position. A single column never matches.
 */
function hasHorizontalRows(entries) {
  for (let i = 1; i < entries.length; i += 1) {
    const a = entries[i - 1].metrics;
    const b = entries[i].metrics;
    if (Math.abs(cardCenterX(a) - cardCenterX(b)) < 0.5) continue;
    if (verticalOverlapRatio(a, b) > 0.5) return true;
  }
  return false;
}

/** Group cartridges into visual rows, preserving DOM (reading) order. */
function groupCardRows(entries) {
  const rows = [];
  for (const entry of entries) {
    const row = rows[rows.length - 1];
    const sameRow =
      row && row.some((member) => verticalOverlapRatio(member.metrics, entry.metrics) > 0.5);
    if (sameRow) row.push(entry);
    else rows.push([entry]);
  }
  return rows;
}

/**
 * Count how many non-dragged cartridges sit before the pointer.
 *
 * Single column (and legacy stubs without `clientX`, or cards sharing one X)
 * keeps the original "centre above clientY" rule. A two-column desktop lobby
 * instead walks visual rows first, then compares X centres inside the row that
 * the pointer overlaps, so dropping onto the right-hand cartridge of a row
 * does not fall back to a Y-only position.
 */
export function computeDropIndex(cards, draggedId, clientY, clientX) {
  const entries = [];
  for (const card of cards || []) {
    const id = card?.dataset?.launchGame ?? card?.id ?? card?.gameId;
    const metrics = cardMetrics(card);
    entries.push({ id, metrics });
  }

  const y = Number(clientY);
  const x = Number(clientX);
  const active = entries.filter((entry) => entry.id !== draggedId);
  if (Number.isFinite(x) && hasHorizontalRows(entries)) {
    const rows = groupCardRows(active);
    let index = 0;
    for (const row of rows) {
      const rowTop = Math.min(...row.map((entry) => entry.metrics.top));
      const rowBottom = Math.max(...row.map((entry) => entry.metrics.top + entry.metrics.height));
      const rowCenter = (rowTop + rowBottom) / 2;
      const rowHeight = Math.max(...row.map((entry) => entry.metrics.height));
      if (y > rowCenter + rowHeight / 2) {
        index += row.length;
        continue;
      }
      if (y < rowCenter - rowHeight / 2) break;
      for (const entry of row) {
        if (x > cardCenterX(entry.metrics)) index += 1;
      }
      break;
    }
    return index;
  }

  let index = 0;
  for (const entry of active) {
    if (y > cardCenterY(entry.metrics)) index += 1;
  }
  return index;
}

/**
 * Wire sorting interactions onto one stable `.spa-body` element.
 * Listeners survive innerHTML redraws, so render() can be called freely.
 */
export function createLobbyController({
  bodyEl,
  catalog = [],
  storage,
  renderBadgeSvg,
  iconSvg,
  escapeHtml = DEFAULT_ESCAPE,
  renderHeader = null,
  renderFooter = null,
  now = () => Date.now(),
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (handle) => clearTimeout(handle),
  showToast = null,
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  let pending = null;
  let dragState = null;
  let suppressLaunchUntil = 0;
  let scrollTimer = null;
  let scrollDir = 0;
  let scrollSpeed = 0;

  const listenerSpecs = [];

  function bind(target, type, fn, options) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn, options);
    listenerSpecs.push([target, type, fn, options]);
  }

  function visibleGames() {
    const all = Array.isArray(catalog) ? catalog : [];
    return all.filter((game) => game && !game.hidden);
  }

  function readyGames() {
    return visibleGames().filter((game) => game.status === 'ready' && game.module);
  }

  function plannedGames() {
    return visibleGames().filter((game) => !(game.status === 'ready' && game.module));
  }

  function getCards() {
    const nodes = bodyEl?.querySelectorAll?.('.spa-game-card[data-launch-game]');
    return Array.from(nodes || []).filter((card) => card?.dataset?.launchGame);
  }

  function clearTimer(state) {
    if (!state?.timer && state?.timer !== 0) return;
    try {
      clearTimeoutFn(state.timer);
    } catch (_) {}
    state.timer = null;
  }

  function clearDropMarks() {
    for (const card of getCards()) {
      card.classList?.remove?.(DROP_BEFORE_CLASS);
      card.classList?.remove?.(DROP_AFTER_CLASS);
    }
  }

  function paintDropTarget(state) {
    clearDropMarks();
    if (!state?.dragging) return;
    const cards = getCards().filter((card) => card.dataset.launchGame !== state.gameId);
    const nextOrder = reorderGameIds(state.ids, state.gameId, state.dropIndex);
    if (nextOrder.join('|') === state.ids.join('|')) return;
    if (state.dropIndex >= cards.length) {
      cards[cards.length - 1]?.classList?.add?.(DROP_AFTER_CLASS);
    } else {
      cards[state.dropIndex]?.classList?.add?.(DROP_BEFORE_CLASS);
    }
  }

  function clearDragVisual(state = dragState) {
    state?.card?.classList?.remove?.(CART_DRAG_CLASS);
    bodyEl?.classList?.remove?.('spa-lobby-dragging');
    clearDropMarks();
  }

  function clearScrollTimer() {
    if (scrollTimer === null || scrollTimer === undefined) return;
    try {
      clearTimeoutFn(scrollTimer);
    } catch (_) {}
    scrollTimer = null;
  }

  function stopAutoScroll() {
    clearScrollTimer();
    scrollDir = 0;
    scrollSpeed = 0;
  }

  function cancelPending({ suppress = false } = {}) {
    stopAutoScroll();
    if (!pending) {
      dragState = null;
      if (suppress) suppressLaunchUntil = now() + 700;
      return;
    }
    clearTimer(pending);
    if (pending.dragging) {
      clearDragVisual(pending);
      try {
        pending.card?.releasePointerCapture?.(pending.pointerId);
      } catch (_) {}
    }
    // A quick scroll can cancel a hold before it lifts; that must still eat
    // the trailing click instead of launching whichever card was pressed.
    if (suppress) suppressLaunchUntil = now() + 700;
    pending = null;
    dragState = null;
  }

  /** Public escape hatch for app-level window blur / close / launch / drawer. */
  function cancelDrag() {
    cancelPending({ suppress: Boolean(pending?.dragging) });
    stopAutoScroll();
  }

  function updateDropTarget(clientY, clientX) {
    if (!dragState?.dragging) return;
    const cards = getCards();
    dragState.dropIndex = computeDropIndex(cards, dragState.gameId, clientY, clientX);
    paintDropTarget(dragState);
  }

  function edgeScrollVector(clientY) {
    const rect = typeof bodyEl?.getBoundingClientRect === 'function' ? bodyEl.getBoundingClientRect() : null;
    const top = rect && Number.isFinite(rect.top) ? rect.top : 0;
    const measuredHeight = rect && Number.isFinite(rect.height) && rect.height > 0
      ? rect.height
      : Number(bodyEl?.clientHeight) || 0;
    if (!(measuredHeight > 0)) return { dir: 0, depth: 0 };
    const bottom = top + measuredHeight;
    if (clientY <= top + EDGE_SCROLL_ZONE_PX) {
      return {
        dir: -1,
        depth: clampNumber((top + EDGE_SCROLL_ZONE_PX - clientY) / EDGE_SCROLL_ZONE_PX, 0, 1),
      };
    }
    if (clientY >= bottom - EDGE_SCROLL_ZONE_PX) {
      return {
        dir: 1,
        depth: clampNumber((clientY - (bottom - EDGE_SCROLL_ZONE_PX)) / EDGE_SCROLL_ZONE_PX, 0, 1),
      };
    }
    return { dir: 0, depth: 0 };
  }

  function autoScrollStep() {
    scrollTimer = null;
    if (!pending?.dragging || scrollDir === 0) return;
    const el = bodyEl;
    const maxScroll = Math.max(0, (Number(el?.scrollHeight) || 0) - (Number(el?.clientHeight) || 0));
    if (!(maxScroll > 0)) {
      stopAutoScroll();
      return;
    }
    const before = Number(el.scrollTop) || 0;
    const next = clampNumber(before + scrollDir * scrollSpeed, 0, maxScroll);
    if (next === before) {
      stopAutoScroll();
      return;
    }
    el.scrollTop = next;
    updateDropTarget(pending.lastY, pending.lastX);
    scrollTimer = setTimeoutFn(autoScrollStep, EDGE_SCROLL_INTERVAL_MS);
  }

  function syncAutoScroll(clientY) {
    if (!pending?.dragging) {
      stopAutoScroll();
      return;
    }
    const { dir, depth } = edgeScrollVector(clientY);
    if (!dir) {
      stopAutoScroll();
      return;
    }
    scrollDir = dir;
    scrollSpeed = EDGE_SCROLL_MIN_STEP_PX + depth * (EDGE_SCROLL_MAX_STEP_PX - EDGE_SCROLL_MIN_STEP_PX);
    if (scrollTimer === null || scrollTimer === undefined) {
      scrollTimer = setTimeoutFn(autoScrollStep, EDGE_SCROLL_INTERVAL_MS);
    }
  }

  function startDrag(state) {
    if (pending !== state || state.moved) {
      cancelPending();
      return;
    }
    state.timer = null;
    state.dragging = true;
    dragState = state;
    state.ids = getCards().map((card) => card.dataset.launchGame);
    state.dropIndex = Math.max(0, state.ids.indexOf(state.gameId));
    state.card?.classList?.add?.(CART_DRAG_CLASS);
    bodyEl?.classList?.add?.('spa-lobby-dragging');
    try {
      state.card?.setPointerCapture?.(state.pointerId);
    } catch (_) {}
    suppressLaunchUntil = now() + 700;
    updateDropTarget(state.lastY, state.lastX);
    syncAutoScroll(state.lastY);
  }

  function findLaunchCard(target) {
    if (!target || typeof target.closest !== 'function') return null;
    const card = target.closest('.spa-game-card[data-launch-game]');
    if (!card || card.disabled) return null;
    return card;
  }

  function onPointerDown(ev) {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    const card = findLaunchCard(ev.target);
    if (!card) return;
    cancelPending();
    const state = {
      card,
      gameId: card.dataset.launchGame,
      pointerId: ev.pointerId,
      pointerType: ev.pointerType || 'mouse',
      startX: Number(ev.clientX) || 0,
      startY: Number(ev.clientY) || 0,
      lastX: Number(ev.clientX) || 0,
      lastY: Number(ev.clientY) || 0,
      moved: false,
      dragging: false,
      timer: null,
      ids: [],
      dropIndex: 0,
    };
    pending = state;
    state.timer = setTimeoutFn(() => startDrag(state), LONG_PRESS_MS);
  }

  function onPointerMove(ev) {
    if (!pending || ev.pointerId !== pending.pointerId) return;
    const x = Number(ev.clientX) || 0;
    const y = Number(ev.clientY) || 0;
    const dx = x - pending.startX;
    const dy = y - pending.startY;
    pending.lastX = x;
    pending.lastY = y;
    if (!pending.dragging) {
      if (Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
        if (pending.pointerType === 'mouse') {
          // Desktops drag with the left button directly: no 320ms hold.
          clearTimer(pending);
          startDrag(pending);
        } else {
          // Touch swipes belong to scrolling: cancel the hold and eat the
          // release click so the lobby does not launch the pressed game.
          pending.moved = true;
          cancelPending({ suppress: true });
        }
      }
      return;
    }
    ev.preventDefault?.();
    updateDropTarget(y, x);
    syncAutoScroll(y);
  }

  function finishPointer(ev) {
    if (!pending || ev.pointerId !== pending.pointerId) return;
    stopAutoScroll();
    const state = pending;
    if (!state.dragging) {
      clearTimer(state);
      pending = null;
      return;
    }
    // Let the last move settle the insertion marker before committing.
    updateDropTarget(
      Number.isFinite(Number(ev.clientY)) ? Number(ev.clientY) : state.lastY,
      Number.isFinite(Number(ev.clientX)) ? Number(ev.clientX) : state.lastX,
    );
    pending = null;
    dragState = null;
    clearDragVisual(state);
    try {
      state.card?.releasePointerCapture?.(state.pointerId);
    } catch (_) {}
    const nextVisibleOrder = reorderGameIds(state.ids, state.gameId, state.dropIndex);
    const prevOrder = storage?.getPrefs?.().gameOrder || [];
    const nextOrder = mergeVisibleGameOrder(prevOrder, nextVisibleOrder);
    storage?.updatePrefs?.({ gameOrder: nextOrder });
    suppressLaunchUntil = now() + 700;
    render();
    if (typeof showToast === 'function') showToast('卡带顺序已保存', 'success');
  }

  function onPointerCancel(ev) {
    if (!pending || ev.pointerId !== pending.pointerId) return;
    cancelPending({ suppress: true });
  }

  function onScroll() {
    if (pending && !pending.dragging) cancelPending();
  }

  function onTouchMove(ev) {
    if (!pending) return;
    if (!pending.dragging) {
      const touch = ev.touches?.[0] || ev.changedTouches?.[0];
      if (!touch) return;
      const dx = Number(touch.clientX) - pending.startX;
      const dy = Number(touch.clientY) - pending.startY;
      if (Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
        pending.moved = true;
        cancelPending({ suppress: true });
      }
      return;
    }
    ev.preventDefault?.();
  }

  function onContextMenu(ev) {
    if (pending || now() < suppressLaunchUntil) ev.preventDefault?.();
  }

  function onClickCapture(ev) {
    if (now() >= suppressLaunchUntil) return;
    ev.preventDefault?.();
    ev.stopPropagation?.();
    ev.stopImmediatePropagation?.();
  }

  bind(bodyEl, 'pointerdown', onPointerDown);
  bind(bodyEl, 'pointermove', onPointerMove);
  bind(bodyEl, 'pointerup', finishPointer);
  bind(bodyEl, 'pointercancel', onPointerCancel);
  // Releasing outside .spa-body (title bar, page gutter) must still finish a
  // desktop drag and must never leave a stale pointer capture behind.
  bind(doc, 'pointerup', finishPointer);
  bind(doc, 'pointercancel', onPointerCancel);
  bind(bodyEl, 'scroll', onScroll, { passive: true });
  bind(bodyEl, 'touchmove', onTouchMove, { passive: false });
  bind(bodyEl, 'contextmenu', onContextMenu);
  bind(bodyEl, 'click', onClickCapture, true);

  function onWindowBlur() {
    cancelDrag();
  }
  bind(win, 'blur', onWindowBlur);

  function render() {
    cancelPending();
    if (!bodyEl) return;
    bodyEl.innerHTML = renderLobbyMarkup({
      readyGames: readyGames(),
      plannedGames: plannedGames(),
      gameOrder: storage?.getPrefs?.().gameOrder || [],
      hiddenGames: storage?.getPrefs?.().hiddenGames || [],
      hasSave: (gameId) => Boolean(storage?.hasGameSave?.(gameId)),
      renderBadge: renderBadgeSvg,
      icon: iconSvg,
      escapeHtml,
      headerHtml: typeof renderHeader === 'function' ? renderHeader() : '',
      footerHtml: typeof renderFooter === 'function' ? renderFooter() : '',
    });
  }

  function destroy() {
    cancelPending();
    for (const [target, type, fn, options] of listenerSpecs) {
      try {
        target.removeEventListener(type, fn, options);
      } catch (_) {}
    }
    listenerSpecs.length = 0;
    pending = null;
    dragState = null;
    stopAutoScroll();
  }

  return {
    render,
    destroy,
    cancelDrag,
    /** Test/diagnostic surface for the drag lifecycle. */
    isDragging: () => Boolean(dragState?.dragging),
    isAutoScrollActive: () => scrollTimer !== null && scrollTimer !== undefined,
    getDragState: () =>
      dragState
        ? {
            gameId: dragState.gameId,
            ids: [...dragState.ids],
            dropIndex: dragState.dropIndex,
          }
        : null,
    shouldSuppressLaunch: () => now() < suppressLaunchUntil,
  };
}
