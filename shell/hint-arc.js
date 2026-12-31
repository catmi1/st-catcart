/**
 * Shared golden Bezier hint-arc SVG overlay for card games (FreeCell & Spider).
 * Draws a non-blocking pointer-events:none curved arrow from the hinted source
 * card/slot directly to the hinted target card/slot inside the board container.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
let arcUid = 0;

function el(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

export function clearHintArc(hostEl) {
  if (!hostEl || typeof hostEl.querySelectorAll !== 'function') return;
  const old = hostEl.querySelectorAll('.spa-hint-arc');
  for (const node of old) {
    try { node.remove(); } catch (_) {}
  }
}

/**
 * Compute an element's layout box in `hostEl`'s unrotated local coordinate
 * space using the offsetParent chain (accounting for intermediate scroll
 * offsets such as Spider's landscape `.spa-sp-board`). Unlike
 * `getBoundingClientRect()`, this stays exact when `.spa-shell` is rotated
 * 90deg in landscape mode or transformed by a SillyTavern host container.
 */
function localBoxRelativeToHost(el, hostEl) {
  if (!el || !hostEl) return null;
  const hostW = Number(hostEl.clientWidth) || 0;
  const hostH = Number(hostEl.clientHeight) || 0;
  const elW = Number(el.offsetWidth) || 0;
  const elH = Number(el.offsetHeight) || 0;
  if (!(hostW > 0 && hostH > 0 && elW > 0 && elH > 0)) return null;

  let left = 0;
  let top = 0;
  let cur = el;
  let reached = false;
  let guard = 0;
  while (cur && guard < 32) {
    guard += 1;
    if (cur === hostEl) {
      reached = true;
      break;
    }
    left += Number(cur.offsetLeft) || 0;
    top += Number(cur.offsetTop) || 0;
    const parent = cur.offsetParent;
    if (!parent) break;
    if (parent !== hostEl) {
      left += Number(parent.clientLeft) || 0;
      top += Number(parent.clientTop) || 0;
    }
    cur = parent;
  }
  if (!reached) return null;

  // Subtract scroll offsets of scrollable ancestors strictly inside hostEl.
  let anc = el.parentElement;
  guard = 0;
  while (anc && anc !== hostEl && guard < 32) {
    guard += 1;
    left -= Number(anc.scrollLeft) || 0;
    top -= Number(anc.scrollTop) || 0;
    anc = anc.parentElement;
  }

  return { left, top, width: elW, height: elH, hostW, hostH };
}

export function syncHintArc(hostEl, { active = false } = {}) {
  clearHintArc(hostEl);
  if (!active || !hostEl || typeof document === 'undefined' || typeof document.createElementNS !== 'function') {
    return false;
  }
  if (typeof hostEl.querySelector !== 'function') {
    return false;
  }
  const srcEl = hostEl.querySelector('.is-hint-source');
  const dstEl = hostEl.querySelector('.is-hint-target');
  if (!srcEl || !dstEl) {
    return false;
  }

  let hostW = 0;
  let hostH = 0;
  let x1 = 0;
  let y1 = 0;
  let rawX2 = 0;
  let rawY2 = 0;

  const srcLocal = localBoxRelativeToHost(srcEl, hostEl);
  const dstLocal = localBoxRelativeToHost(dstEl, hostEl);
  if (srcLocal && dstLocal) {
    hostW = srcLocal.hostW;
    hostH = srcLocal.hostH;
    x1 = srcLocal.left + srcLocal.width / 2;
    y1 = srcLocal.top + Math.min(srcLocal.height / 2, 22);
    rawX2 = dstLocal.left + dstLocal.width / 2;
    rawY2 = dstLocal.top + Math.min(dstLocal.height / 2, 22);
  } else {
    if (
      typeof hostEl.getBoundingClientRect !== 'function' ||
      typeof srcEl.getBoundingClientRect !== 'function' ||
      typeof dstEl.getBoundingClientRect !== 'function'
    ) {
      return false;
    }
    const hr = hostEl.getBoundingClientRect();
    const sr = srcEl.getBoundingClientRect();
    const dr = dstEl.getBoundingClientRect();
    if (!(hr.width > 0 && hr.height > 0 && sr.width > 0 && sr.height > 0 && dr.width > 0 && dr.height > 0)) {
      return false;
    }
    hostW = hr.width;
    hostH = hr.height;
    x1 = sr.left - hr.left + sr.width / 2;
    y1 = sr.top - hr.top + Math.min(sr.height / 2, 22);
    rawX2 = dr.left - hr.left + dr.width / 2;
    rawY2 = dr.top - hr.top + Math.min(dr.height / 2, 22);
  }

  const dx = rawX2 - x1;
  const dy = rawY2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) return false;

  const pull = Math.min(10, dist * 0.14);
  const x2 = rawX2 - (dx / dist) * pull;
  const y2 = rawY2 - (dy / dist) * pull;
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;

  let cx = mx;
  let cy = my;
  if (Math.abs(dx) >= Math.abs(dy) * 0.55) {
    const lift = Math.min(56, Math.max(24, dist * 0.24));
    cy = Math.max(10, my - lift);
  } else {
    const bow = Math.min(44, Math.max(20, dist * 0.24));
    cx = mx + (mx < hostW / 2 ? bow : -bow);
  }

  const uid = ++arcUid;
  const glowId = `spa-ha-glow-${uid}`;
  const gradId = `spa-ha-grad-${uid}`;
  const arrId = `spa-ha-arr-${uid}`;

  const svg = el('svg', {
    class: 'spa-hint-arc',
    'aria-hidden': 'true',
    viewBox: `0 0 ${Math.round(hostW)} ${Math.round(hostH)}`,
  });
  svg.style.position = 'absolute';
  svg.style.inset = '0';
  svg.style.width = '100%';
  svg.style.height = '100%';
  svg.style.pointerEvents = 'none';
  svg.style.zIndex = '14';
  svg.style.overflow = 'visible';
  svg.style.opacity = '0.62';

  const defs = el('defs');
  const filter = el('filter', { id: glowId, x: '-25%', y: '-25%', width: '150%', height: '150%' });
  filter.appendChild(el('feGaussianBlur', { stdDeviation: '2.2', result: 'blur' }));
  const merge = el('feMerge');
  merge.appendChild(el('feMergeNode', { in: 'blur' }));
  merge.appendChild(el('feMergeNode', { in: 'SourceGraphic' }));
  filter.appendChild(merge);
  defs.appendChild(filter);

  const grad = el('linearGradient', {
    id: gradId,
    gradientUnits: 'userSpaceOnUse',
    x1: x1.toFixed(1),
    y1: y1.toFixed(1),
    x2: x2.toFixed(1),
    y2: y2.toFixed(1),
  });
  const stop1 = el('stop', { offset: '0%' });
  stop1.style.stopColor = 'var(--spa-hint-arc-start, #ffe082)';
  const stop2 = el('stop', { offset: '100%' });
  stop2.style.stopColor = 'var(--spa-hint-arc-end, #f09c3e)';
  grad.appendChild(stop1);
  grad.appendChild(stop2);
  defs.appendChild(grad);

  const marker = el('marker', {
    id: arrId,
    viewBox: '0 0 10 10',
    refX: '7.2',
    refY: '5',
    markerWidth: '6.5',
    markerHeight: '6.5',
    orient: 'auto-start-reverse',
  });
  const arrowPath = el('path', { d: 'M 1 1.4 L 8.8 5 L 1 8.6 z' });
  arrowPath.style.fill = 'var(--spa-hint-arc-end, #f09c3e)';
  marker.appendChild(arrowPath);
  defs.appendChild(marker);
  svg.appendChild(defs);

  const path = el('path', {
    d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`,
    fill: 'none',
    stroke: `url(#${gradId})`,
    'stroke-width': '2.8',
    'stroke-linecap': 'round',
    filter: `url(#${glowId})`,
    'marker-end': `url(#${arrId})`,
  });
  const startDot = el('circle', {
    cx: x1.toFixed(1),
    cy: y1.toFixed(1),
    r: '3.8',
    filter: `url(#${glowId})`,
  });
  startDot.style.fill = 'var(--spa-hint-arc-start, #ffe082)';

  svg.appendChild(path);
  svg.appendChild(startDot);
  hostEl.appendChild(svg);
  return true;
}
