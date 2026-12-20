const DRAG_THRESHOLD_PX = 8;
const FAB_SIZE = 48;
const FAB_EDGE_DOCK_PX = 14;
const FAB_IDLE_MS = 3000;

/** The shell owns all onDom registrations and removes them together on teardown. */
export function createFab({ fabEl, storage, isOpen, openArcade, onDom }) {
  let disposed = false;
  let fabIdleTimer = null;

  function applyFabVisibility() {
    const prefs = storage.getPrefs();
    fabEl.hidden = !prefs.fabVisible || isOpen();
  }

  function clearFabIdleTimer() {
    if (fabIdleTimer !== null) {
      clearTimeout(fabIdleTimer);
      fabIdleTimer = null;
    }
  }

  function resetFabIdleTimer() {
    clearFabIdleTimer();
    if (disposed) return;
    fabEl.classList?.remove?.('is-idle');
    fabIdleTimer = setTimeout(() => {
      fabIdleTimer = null;
      if (!disposed) fabEl.classList?.add?.('is-idle');
    }, FAB_IDLE_MS);
  }

  function setFabEdgeDock(side) {
    fabEl.classList?.remove?.('spa-fab-edge-left');
    fabEl.classList?.remove?.('spa-fab-edge-right');
    if (side === 'left') fabEl.classList?.add?.('spa-fab-edge-left');
    else if (side === 'right') fabEl.classList?.add?.('spa-fab-edge-right');
  }

  function clampFabPosition(x, y) {
    const pad = 8;
    const vw = window.innerWidth || 360;
    const vh = window.innerHeight || 640;
    const cx = Math.min(Math.max(pad, x), Math.max(pad, vw - FAB_SIZE - pad));
    // Keep the launcher at least 16px above the bottom edge; the initial
    // fallback also clears the mobile chat input bar.
    const cy = Math.min(Math.max(pad, y), Math.max(pad, vh - FAB_SIZE - 16));
    return { x: Math.round(cx), y: Math.round(cy) };
  }

  function applyFabPosition() {
    const prefs = storage.getPrefs();
    const vw = window.innerWidth || 360;
    const vh = window.innerHeight || 640;
    const fallback = { x: vw - 58, y: Math.round(vh * 0.34) };
    const rawY = prefs.fabPos?.y ?? fallback.y;
    const storedX = prefs.fabPos?.x;
    const storedSide = prefs.fabPos?.side;
    // A persisted edge side outranks stale coordinates: a phone right-dock
    // must stay right-docked when the same save opens on a wide desktop.
    const dockLeft =
      storedSide === 'left' ||
      (storedSide !== 'right' &&
        (fabEl.classList?.contains?.('spa-fab-edge-left') ||
          (storedSide === undefined && storedX !== undefined && storedX <= FAB_EDGE_DOCK_PX)));
    const dockRight =
      storedSide === 'right' ||
      (storedSide !== 'left' &&
        (fabEl.classList?.contains?.('spa-fab-edge-right') ||
          (storedSide === undefined && storedX !== undefined && storedX >= vw - FAB_SIZE - FAB_EDGE_DOCK_PX)));
    let pos;
    if (dockLeft) {
      setFabEdgeDock('left');
      pos = { x: 0, y: clampFabPosition(0, rawY).y };
    } else if (dockRight) {
      setFabEdgeDock('right');
      pos = { x: vw - FAB_SIZE, y: clampFabPosition(0, rawY).y };
    } else {
      setFabEdgeDock(null);
      pos = clampFabPosition(storedX ?? fallback.x, rawY);
    }
    fabEl.style.left = `${pos.x}px`;
    fabEl.style.top = `${pos.y}px`;
    resetFabIdleTimer();
  }

  // --- Draggable floating button with 8px threshold & soft edge docking ---
  let dragState = null;
  let suppressFabClickUntil = 0;

  function readFabPosition() {
    const left = Number.parseFloat(fabEl.style.left);
    const top = Number.parseFloat(fabEl.style.top);
    if (Number.isFinite(left) && Number.isFinite(top)) return { left, top };
    const rect = fabEl.getBoundingClientRect?.() || { left: 0, top: 0 };
    return { left: rect.left, top: rect.top };
  }

  onDom(fabEl, 'pointerdown', (ev) => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    if (dragState) return;
    const current = readFabPosition();
    dragState = {
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      origLeft: current.left,
      origTop: current.top,
      moved: false,
    };
    resetFabIdleTimer();
    fabEl.setPointerCapture?.(ev.pointerId);
  });

  onDom(fabEl, 'pointermove', (ev) => {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const dx = ev.clientX - dragState.startX;
    const dy = ev.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      dragState.moved = true;
      setFabEdgeDock(null);
      fabEl.classList.add('spa-fab-dragging');
    }
    if (dragState.moved) {
      const pos = clampFabPosition(dragState.origLeft + dx, dragState.origTop + dy);
      fabEl.style.left = `${pos.x}px`;
      fabEl.style.top = `${pos.y}px`;
      resetFabIdleTimer();
    }
  });

  function finishDrag(ev) {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    // A pointer gesture is followed by a synthetic click; never let it run the
    // launcher twice (or reopen the arcade right after a drag).
    suppressFabClickUntil = Date.now() + 500;
    const wasMoved = dragState.moved;
    const current = readFabPosition();
    dragState = null;
    fabEl.classList.remove('spa-fab-dragging');
    fabEl.releasePointerCapture?.(ev.pointerId);

    if (wasMoved) {
      const vw = window.innerWidth || 360;
      let pos = clampFabPosition(current.left, current.top);
      let side;
      if (pos.x <= FAB_EDGE_DOCK_PX) {
        pos = { x: 0, y: pos.y };
        side = 'left';
        setFabEdgeDock('left');
      } else if (pos.x >= vw - FAB_SIZE - FAB_EDGE_DOCK_PX) {
        pos = { x: vw - FAB_SIZE, y: pos.y };
        side = 'right';
        setFabEdgeDock('right');
      } else {
        setFabEdgeDock(null);
      }
      fabEl.style.left = `${pos.x}px`;
      fabEl.style.top = `${pos.y}px`;
      // Persist the dock side only when actually docked, so a middle-screen
      // position keeps the legacy { x, y } shape.
      storage.updatePrefs({ fabPos: side ? { x: pos.x, y: pos.y, side } : { x: pos.x, y: pos.y } });
      resetFabIdleTimer();
    } else {
      openArcade();
    }
  }

  function cancelFabDrag(ev) {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const wasMoved = dragState.moved;
    const current = readFabPosition();
    dragState = null;
    fabEl.classList.remove('spa-fab-dragging');
    fabEl.releasePointerCapture?.(ev.pointerId);
    if (wasMoved) {
      const pos = clampFabPosition(current.left, current.top);
      setFabEdgeDock(null);
      fabEl.style.left = `${pos.x}px`;
      fabEl.style.top = `${pos.y}px`;
      storage.updatePrefs({ fabPos: pos });
    }
    resetFabIdleTimer();
  }

  onDom(fabEl, 'pointerup', finishDrag);
  onDom(fabEl, 'pointercancel', cancelFabDrag);

  // Native keyboard activation (Tab + Enter/Space) emits click without a
  // preceding pointerup, so it still opens the lobby. Pointer-driven clicks
  // are swallowed so the pointerup path never double-opens.
  onDom(fabEl, 'click', (ev) => {
    if (disposed) return;
    if (Date.now() < suppressFabClickUntil) {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      return;
    }
    openArcade();
  });

  function resetPosition() {
    storage.updatePrefs({ fabPos: null });
    setFabEdgeDock(null);
    applyFabPosition();
  }

  function destroy() {
    disposed = true;
    clearFabIdleTimer();
    if (dragState) {
      const { pointerId } = dragState;
      dragState = null;
      try { fabEl.releasePointerCapture?.(pointerId); } catch (_) {}
    }
  }

  return { applyFabVisibility, applyFabPosition, resetFabIdleTimer, resetPosition, destroy };
}
