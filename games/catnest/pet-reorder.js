/**
 * 小宠名单长按拖动排序控制器（与卡带库大厅 shell/lobby.js 同款手感）
 * - 触屏：长按 320ms 提起卡片，上下拖动调整顺序；未满 320ms 滑动立即取消以保持正常滚动
 * - 桌面：左键按住拖动或长按 320ms 即可换序
 * - 支持边缘自动滚动、释放防误触点击、禁长按菜单，以及 15s 定时刷新后的视觉态恢复
 */

export const PET_LONG_PRESS_MS = 320;
export const PET_DRAG_THRESHOLD_PX = 12;
const EDGE_SCROLL_ZONE_PX = 56;
const EDGE_SCROLL_MIN_STEP_PX = 4;
const EDGE_SCROLL_MAX_STEP_PX = 16;
const EDGE_SCROLL_INTERVAL_MS = 16;

const DRAG_CLASS = 'is-dragging';
const HOST_DRAGGING_CLASS = 'cn-pet-dragging';
const DROP_BEFORE_CLASS = 'cn-drop-before';
const DROP_AFTER_CLASS = 'cn-drop-after';

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** 将某只小宠 uid 移动到剩余列表中的目标槽位 */
export function reorderPetUids(uids, draggedUid, targetIndex) {
  const list = Array.isArray(uids) ? uids.filter((id) => typeof id === 'string') : [];
  if (!list.includes(draggedUid)) return list.slice();
  const rest = list.filter((id) => id !== draggedUid);
  const idx = Math.min(rest.length, Math.max(0, Math.floor(Number(targetIndex) || 0)));
  rest.splice(idx, 0, draggedUid);
  return rest;
}

function cardCenterY(card) {
  const rect = card?.getBoundingClientRect?.();
  if (rect && Number.isFinite(rect.top) && Number.isFinite(rect.height)) {
    return rect.top + rect.height / 2;
  }
  const top = Number(card?.offsetTop) || 0;
  const height = Number(card?.offsetHeight) || 0;
  return top + height / 2;
}

/** 计算当前指针 Y 对应插入到第几个非拖动卡片之前 */
export function computePetDropIndex(cards, draggedUid, clientY) {
  const y = Number(clientY);
  let index = 0;
  for (const card of cards || []) {
    const uid = card?.dataset?.petDragUid ?? card?.dataset?.uid ?? card?.uid;
    if (!uid || uid === draggedUid) continue;
    if (y > cardCenterY(card)) index += 1;
  }
  return index;
}

export function createPetReorderController({
  root,
  onReorder,
  isDisabled = () => false,
  now = () => Date.now(),
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (handle) => clearTimeout(handle),
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
} = {}) {
  let pending = null;
  let dragState = null;
  let suppressClickUntil = 0;
  let scrollTimer = null;
  let scrollDir = 0;
  let scrollSpeed = 0;

  const listenerSpecs = [];
  function bind(target, type, fn, opts) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn, opts);
    listenerSpecs.push([target, type, fn, opts]);
  }

  function getCards() {
    const nodes = root?.querySelectorAll?.('.cn-pet-sortable[data-pet-drag-uid]');
    return Array.from(nodes || []).filter((el) => el?.dataset?.petDragUid);
  }

  function getScrollContainer(card) {
    const col = card?.closest?.('.cn-col-left');
    if (col && (Number(col.scrollHeight) || 0) > (Number(col.clientHeight) || 0) + 1) return col;
    return card?.closest?.('.cn-main') || root?.querySelector?.('.cn-main') || null;
  }

  function clearTimer(state) {
    if (!state?.timer && state?.timer !== 0) return;
    try { clearTimeoutFn(state.timer); } catch (_) {}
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
    const cards = getCards().filter((card) => card.dataset.petDragUid !== state.petUid);
    const nextOrder = reorderPetUids(state.uids, state.petUid, state.dropIndex);
    if (nextOrder.join('|') === state.uids.join('|')) return;
    if (state.dropIndex >= cards.length) {
      cards[cards.length - 1]?.classList?.add?.(DROP_AFTER_CLASS);
    } else {
      cards[state.dropIndex]?.classList?.add?.(DROP_BEFORE_CLASS);
    }
  }

  function clearDragVisual(state = dragState) {
    for (const card of getCards()) card.classList?.remove?.(DRAG_CLASS);
    state?.card?.classList?.remove?.(DRAG_CLASS);
    root?.classList?.remove?.(HOST_DRAGGING_CLASS);
    clearDropMarks();
  }

  function clearScrollTimer() {
    if (scrollTimer === null || scrollTimer === undefined) return;
    try { clearTimeoutFn(scrollTimer); } catch (_) {}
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
      if (suppress) suppressClickUntil = now() + 700;
      return;
    }
    clearTimer(pending);
    if (pending.dragging) {
      clearDragVisual(pending);
      try { pending.card?.releasePointerCapture?.(pending.pointerId); } catch (_) {}
    }
    if (suppress) suppressClickUntil = now() + 700;
    pending = null;
    dragState = null;
  }

  function updateDropTarget(clientY) {
    if (!dragState?.dragging) return;
    const cards = getCards();
    dragState.dropIndex = computePetDropIndex(cards, dragState.petUid, clientY);
    paintDropTarget(dragState);
  }

  function edgeScrollVector(scrollEl, clientY) {
    const rect = typeof scrollEl?.getBoundingClientRect === 'function' ? scrollEl.getBoundingClientRect() : null;
    const top = rect && Number.isFinite(rect.top) ? rect.top : 0;
    const measuredHeight = rect && Number.isFinite(rect.height) && rect.height > 0
      ? rect.height
      : Number(scrollEl?.clientHeight) || 0;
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
    const el = pending.scrollEl || getScrollContainer(pending.card);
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
    updateDropTarget(pending.lastY);
    scrollTimer = setTimeoutFn(autoScrollStep, EDGE_SCROLL_INTERVAL_MS);
  }

  function syncAutoScroll(clientY) {
    if (!pending?.dragging) {
      stopAutoScroll();
      return;
    }
    const scrollEl = pending.scrollEl || getScrollContainer(pending.card);
    pending.scrollEl = scrollEl;
    if (!scrollEl) {
      stopAutoScroll();
      return;
    }
    const { dir, depth } = edgeScrollVector(scrollEl, clientY);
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
    if (pending !== state || state.moved || isDisabled()) {
      cancelPending();
      return;
    }
    const cards = getCards();
    if (cards.length < 2) {
      cancelPending();
      return;
    }
    state.timer = null;
    state.dragging = true;
    dragState = state;
    state.uids = cards.map((card) => card.dataset.petDragUid);
    state.dropIndex = Math.max(0, state.uids.indexOf(state.petUid));
    state.scrollEl = getScrollContainer(state.card);
    state.card?.classList?.add?.(DRAG_CLASS);
    root?.classList?.add?.(HOST_DRAGGING_CLASS);
    try { state.card?.setPointerCapture?.(state.pointerId); } catch (_) {}
    try { win?.navigator?.vibrate?.(12); } catch (_) {}
    suppressClickUntil = now() + 450;
    updateDropTarget(state.lastY);
    syncAutoScroll(state.lastY);
  }

  function findPetCard(target) {
    if (!target || typeof target.closest !== 'function') return null;
    const card = target.closest('.cn-pet-sortable[data-pet-drag-uid]');
    if (!card) return null;
    return card;
  }

  function onPointerDown(ev) {
    // 任何新的一次按压开始，立即清除上一次拖动遗留的点击拦截，绝不跨手势吞掉新点击
    suppressClickUntil = 0;
    if (isDisabled()) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    const card = findPetCard(ev.target);
    if (!card) return;
    if (getCards().length < 2) return;
    cancelPending();
    const state = {
      card,
      petUid: card.dataset.petDragUid,
      pointerId: ev.pointerId,
      pointerType: ev.pointerType || 'mouse',
      startX: Number(ev.clientX) || 0,
      startY: Number(ev.clientY) || 0,
      lastY: Number(ev.clientY) || 0,
      moved: false,
      dragging: false,
      timer: null,
      uids: [],
      dropIndex: 0,
      scrollEl: null,
    };
    pending = state;
    state.timer = setTimeoutFn(() => startDrag(state), PET_LONG_PRESS_MS);
  }

  function onPointerMove(ev) {
    if (!pending || ev.pointerId !== pending.pointerId) return;
    const x = Number(ev.clientX) || 0;
    const y = Number(ev.clientY) || 0;
    const dx = x - pending.startX;
    const dy = y - pending.startY;
    pending.lastY = y;
    if (!pending.dragging) {
      if (Math.hypot(dx, dy) >= PET_DRAG_THRESHOLD_PX) {
        if (pending.pointerType === 'mouse') {
          clearTimer(pending);
          startDrag(pending);
        } else {
          // 触屏滑动属于页面滚动或指肚微移，只需安静取消长按计时，绝不封锁后续点击
          pending.moved = true;
          cancelPending({ suppress: false });
        }
      }
      return;
    }
    ev.preventDefault?.();
    updateDropTarget(y);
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
    updateDropTarget(Number.isFinite(Number(ev.clientY)) ? Number(ev.clientY) : state.lastY);
    pending = null;
    dragState = null;
    clearDragVisual(state);
    try { state.card?.releasePointerCapture?.(state.pointerId); } catch (_) {}
    const nextOrder = reorderPetUids(state.uids, state.petUid, state.dropIndex);
    suppressClickUntil = now() + 450;
    if (nextOrder.join('|') !== state.uids.join('|') && typeof onReorder === 'function') {
      onReorder(state.petUid, state.dropIndex);
    }
  }

  function onPointerCancel(ev) {
    if (!pending || ev.pointerId !== pending.pointerId) return;
    cancelPending({ suppress: Boolean(pending.dragging) });
  }

  function onTouchMove(ev) {
    if (!pending) return;
    if (!pending.dragging) {
      const touch = ev.touches?.[0] || ev.changedTouches?.[0];
      if (!touch) return;
      const dx = Number(touch.clientX) - pending.startX;
      const dy = Number(touch.clientY) - pending.startY;
      if (Math.hypot(dx, dy) >= PET_DRAG_THRESHOLD_PX) {
        pending.moved = true;
        cancelPending({ suppress: false });
      }
      return;
    }
    ev.preventDefault?.();
  }

  function onScroll() {
    if (pending && !pending.dragging) cancelPending();
  }

  function onContextMenu(ev) {
    if (pending || now() < suppressClickUntil) ev.preventDefault?.();
  }

  function onClickCapture(ev) {
    if (now() >= suppressClickUntil) return;
    suppressClickUntil = 0;
    ev.preventDefault?.();
    ev.stopPropagation?.();
    ev.stopImmediatePropagation?.();
  }

  function onWindowBlur() {
    cancelPending({ suppress: Boolean(pending?.dragging) });
  }

  bind(root, 'pointerdown', onPointerDown);
  bind(root, 'pointermove', onPointerMove);
  bind(root, 'pointerup', finishPointer);
  bind(root, 'pointercancel', onPointerCancel);
  bind(root, 'touchmove', onTouchMove, { passive: false });
  bind(root, 'scroll', onScroll, true);
  bind(root, 'contextmenu', onContextMenu);
  bind(root, 'click', onClickCapture, true);
  bind(doc, 'pointerup', finishPointer);
  bind(doc, 'pointercancel', onPointerCancel);
  bind(win, 'blur', onWindowBlur);

  return {
    isDragging() {
      return Boolean(dragState?.dragging);
    },
    reapplyVisual() {
      if (!dragState?.dragging) return;
      const liveCard = getCards().find((c) => c.dataset.petDragUid === dragState.petUid);
      if (!liveCard) {
        cancelPending({ suppress: false });
        return;
      }
      dragState.card = liveCard;
      liveCard.classList?.add?.(DRAG_CLASS);
      root?.classList?.add?.(HOST_DRAGGING_CLASS);
      paintDropTarget(dragState);
    },
    cancelDrag() {
      cancelPending({ suppress: Boolean(pending?.dragging) });
    },
    dispose() {
      cancelPending({ suppress: false });
      for (const [target, type, fn, opts] of listenerSpecs) {
        try { target.removeEventListener(type, fn, opts); } catch (_) {}
      }
      listenerSpecs.length = 0;
    },
  };
}
