const shellQuery = new URL(import.meta.url).search;
const { default: morphdom } = await import(new URL(`../vendor/morphdom.mjs${shellQuery}`, import.meta.url).href);

const scrollContainers = '.cn-main, .cn-col-left, .cn-col-right, .cn-modal-body, .cn-subtabs, .cn-seg-tabs, .cn-nav';

function getNodeKey(node) {
  if (node.nodeType !== 1) return;
  const { fieldKey, nodeKey } = node.dataset || {};
  if (fieldKey) return 'field:' + fieldKey;
  if (nodeKey) return 'node:' + nodeKey;
  if (node.id) return 'id:' + node.id;
}

function captureFocus(host, active, preserveDraft) {
  if (!active || !host.contains(active) || active === host) return null;
  const key = getNodeKey(active);
  const text = active.tagName === 'TEXTAREA'
    || (active.tagName === 'INPUT' && /^(text|search|url|tel|password)$/.test(active.type));
  return {
    active,
    key,
    value: preserveDraft && (text || active.type === 'number') ? active.value : undefined,
    selection: text && active.selectionStart !== null
      ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : null,
  };
}

function restoreFocus(host, focus) {
  if (!focus) return;
  let field = focus.active;
  if (!host.contains(field)) {
    if (!focus.key) return;
    field = Array.from(host.querySelectorAll('[data-field-key],[data-node-key],[id]'))
      .find((el) => getNodeKey(el) === focus.key);
  }
  if (!field || field.disabled) return;
  if (focus.value !== undefined && field.value !== focus.value) field.value = focus.value;
  if (field !== host.ownerDocument.activeElement) field.focus({ preventScroll: true });
  if (focus.selection && field.type !== 'number' && typeof field.setSelectionRange === 'function') {
    field.setSelectionRange(...focus.selection);
  }
}

/** 仅更新宿主内容。组合输入结束后由调用方用最新状态合并刷新。 */
export function patchHtml(hostEl, html, opts = {}) {
  if (opts.isComposing) return { mode: 'deferred' };
  const doc = hostEl.ownerDocument;
  if (hostEl.nodeType !== 1 || !doc?.createElement || !hostEl.cloneNode
      || !hostEl.querySelectorAll || !('firstChild' in hostEl)) {
    hostEl.innerHTML = html;
    return { mode: 'innerHTML' };
  }

  const focus = opts.preserveFocus === false ? null
    : captureFocus(hostEl, doc.activeElement, opts.preserveDraft !== false);
  const selectors = opts.scrollSelectors || scrollContainers;
  const scrolls = Array.from(hostEl.querySelectorAll(selectors), (el) => ({
    el, top: el.scrollTop, left: el.scrollLeft,
  }));
  const detached = doc.createElement(hostEl.localName);
  detached.innerHTML = html;
  morphdom(hostEl, detached, {
    childrenOnly: true,
    getNodeKey,
    onBeforeElUpdated(from, to) {
      // 不写回编辑中的值，避免破坏数字输入框的中间态和撤销历史。
      if (from === focus?.active && focus.value !== undefined) return false;
      return !from.isEqualNode(to);
    },
  });
  restoreFocus(hostEl, focus);
  for (const { el, top, left } of scrolls) {
    if (!hostEl.contains(el)) continue;
    if (el.scrollTop !== top) el.scrollTop = top;
    if (el.scrollLeft !== left) el.scrollLeft = left;
  }
  return { mode: 'morphdom' };
}
