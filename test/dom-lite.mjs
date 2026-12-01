/**
 * Tiny test-only DOM used by the Snake in-place patch regression. It parses
 * the small, well-formed markup the cartridge emits (including inline SVG and
 * `<br>`) and supports the exact query/attribute APIs the controller touches.
 * It is deliberately not a general-purpose DOM.
 */

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
  'meta', 'param', 'source', 'track', 'wbr',
]);

const ATTR_RE = /([^\s=/>]+)(?:\s*=\s*"([^"]*)")?/g;

function kebab(name) {
  return String(name).replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
}

function camel(name) {
  return String(name).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function parseAttrs(source) {
  const attrs = new Map();
  if (!source) return attrs;
  for (const match of source.matchAll(ATTR_RE)) {
    attrs.set(match[1], match[2] === undefined ? '' : match[2]);
  }
  return attrs;
}

function serialize(node) {
  if (node.nodeType === 3) return node.data;
  const attrs = [...node.attrs.entries()]
    .map(([name, value]) => ` ${name}="${value}"`)
    .join('');
  return `<${node.tagName}${attrs}>${node.children.map(serialize).join('')}</${node.tagName}>`;
}

class LiteElement {
  constructor(doc, tagName, attrs = new Map()) {
    this.nodeType = 1;
    this.ownerDocument = doc;
    this.tagName = String(tagName || 'div').toLowerCase();
    this.attrs = new Map(attrs);
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.style = {
      setProperty: (name, value) => {
        const current = this.attrs.get('style') || '';
        const next = current
          .split(';')
          .map((part) => part.trim())
          .filter(Boolean)
          .filter((part) => part.slice(0, part.indexOf(':')).trim() !== name);
        next.push(`${name}: ${value}`);
        this.attrs.set('style', `${next.join('; ')};`);
      },
      getPropertyValue: (name) => {
        const current = this.attrs.get('style') || '';
        for (const part of current.split(';')) {
          const index = part.indexOf(':');
          if (index < 0) continue;
          if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
        }
        return '';
      },
    };
    this.dataset = new Proxy(
      {},
      {
        get: (_target, key) => this.attrs.get(`data-${kebab(String(key))}`),
        set: (_target, key, value) => {
          this.attrs.set(`data-${kebab(String(key))}`, String(value));
          return true;
        },
      },
    );
    this.classList = {
      add: (...names) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        for (const name of names) set.add(name);
        this.className = [...set].join(' ');
      },
      remove: (...names) => {
        const drop = new Set(names);
        this.className = this.className
          .split(/\s+/)
          .filter((name) => name && !drop.has(name))
          .join(' ');
      },
      contains: (name) => this.className.split(/\s+/).includes(name),
      toggle: (name, force) => {
        const has = this.classList.contains(name);
        const on = force === undefined ? !has : Boolean(force);
        if (on) this.classList.add(name);
        else this.classList.remove(name);
        return on;
      },
    };
  }

  get className() {
    return this.attrs.get('class') || '';
  }

  set className(value) {
    this.attrs.set('class', String(value));
  }

  get innerHTML() {
    return this.children.map(serialize).join('');
  }

  set innerHTML(value) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    for (const node of parseFragment(String(value), this.ownerDocument)) {
      node.parentNode = this;
      this.children.push(node);
    }
  }

  get outerHTML() {
    return serialize(this);
  }

  set outerHTML(value) {
    if (!this.parentNode) throw new Error('outerHTML on a detached node');
    const replacement = parseFragment(String(value), this.ownerDocument);
    const index = this.parentNode.children.indexOf(this);
    for (const node of replacement) node.parentNode = this.parentNode;
    this.parentNode.children.splice(index, 1, ...replacement);
    this.parentNode = null;
  }

  getAttribute(name) {
    return this.attrs.has(name) ? this.attrs.get(name) : null;
  }

  setAttribute(name, value) {
    this.attrs.set(String(name), String(value));
  }

  removeAttribute(name) {
    this.attrs.delete(String(name));
  }

  appendChild(child) {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertAdjacentHTML(position, html) {
    if (position !== 'beforeend') throw new Error(`unsupported position ${position}`);
    for (const node of parseFragment(String(html), this.ownerDocument)) {
      node.parentNode = this;
      this.children.push(node);
    }
  }

  remove() {
    if (!this.parentNode) return;
    const index = this.parentNode.children.indexOf(this);
    if (index >= 0) this.parentNode.children.splice(index, 1);
    this.parentNode = null;
  }

  contains(other) {
    let node = other;
    while (node) {
      if (node === this) return true;
      node = node.parentNode;
    }
    return false;
  }

  querySelector(selector) {
    const match = (node) => {
      if (node.nodeType !== 1) return false;
      if (selector.startsWith('.')) return node.classList.contains(selector.slice(1));
      if (selector.startsWith('#')) return node.getAttribute('id') === selector.slice(1);
      return node.tagName === selector.toLowerCase();
    };
    const walk = (node) => {
      for (const child of node.children) {
        if (match(child)) return child;
        const found = walk(child);
        if (found) return found;
      }
      return null;
    };
    return walk(this);
  }

  closest(selector) {
    let node = this;
    while (node && node.nodeType === 1) {
      if (selector.startsWith('.') && node.classList.contains(selector.slice(1))) return node;
      if (selector.startsWith('#') && node.getAttribute('id') === selector.slice(1)) return node;
      if (!selector.startsWith('.') && !selector.startsWith('#') && node.tagName === selector.toLowerCase()) {
        return node;
      }
      node = node.parentNode;
    }
    return null;
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }

  listenerCount(type) {
    if (type) return this.listeners.get(type)?.size || 0;
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }

  dispatch(type, event = {}) {
    for (const fn of [...(this.listeners.get(type) || [])]) fn(event);
  }

  setPointerCapture() {}

  releasePointerCapture() {}
}

function parseFragment(html, doc) {
  const container = new LiteElement(doc, 'fragment');
  const stack = [container];
  const tokens = String(html).match(/<[^>]*>|[^<]+/g) || [];
  for (const token of tokens) {
    if (token.startsWith('<!--')) continue;
    if (token.startsWith('</')) {
      const tag = token.slice(2, -1).trim().toLowerCase();
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tagName === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (token.startsWith('<')) {
      const selfClosing = /\/>$/.test(token);
      const body = token.slice(1, selfClosing ? -2 : -1).trim();
      const space = body.search(/\s/);
      const tag = (space < 0 ? body : body.slice(0, space)).toLowerCase();
      const attrs = parseAttrs(space < 0 ? '' : body.slice(space + 1));
      const element = new LiteElement(doc, tag, attrs);
      const parent = stack[stack.length - 1];
      element.parentNode = parent;
      parent.children.push(element);
      if (!selfClosing && !VOID_TAGS.has(tag)) stack.push(element);
      continue;
    }
    const parent = stack[stack.length - 1];
    const text = { nodeType: 3, data: token, parentNode: parent, children: [] };
    parent.children.push(text);
  }
  return container.children;
}

export function createLiteDom({ drawerOpen = false } = {}) {
  const originalDocument = globalThis.document;
  const docListeners = new Map();
  const documentMock = {
    createElement: (tag) => new LiteElement(documentMock, tag),
    querySelector(selector) {
      if (selector === '.spa-drawer:not([hidden])') {
        return drawerOpen ? documentMock.createElement('div') : null;
      }
      return null;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of [...(docListeners.get(type) || [])]) fn(event);
    },
    listenerCount(type) {
      return docListeners.get(type)?.size || 0;
    },
  };
  globalThis.document = documentMock;
  return {
    container: new LiteElement(documentMock, 'div'),
    document: documentMock,
    parse: (html) => parseFragment(String(html), documentMock),
    serialize: (nodes) => nodes.map(serialize).join(''),
    restore() {
      globalThis.document = originalDocument;
    },
  };
}

export function canonicalHtml(html, env) {
  const spare = new LiteElement(env.document, 'div');
  spare.innerHTML = String(html);
  return spare.innerHTML.replace(/>\s+</g, '><').trim();
}

export function liteQuery(node, selector) {
  return node.querySelector(selector);
}
