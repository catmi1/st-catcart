const query = new URL(import.meta.url).search;
const { default: Panzoom } = await import(new URL(`../../../vendor/panzoom.mjs${query}`, import.meta.url).href);
const { art } = await import(new URL(`./art.js${query}`, import.meta.url).href);
const { terrain, labels } = await import(new URL(`../data/terrain.js${query}`, import.meta.url).href);
const { maps, sites, isProperty, here } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { name } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);
const { value, rent, index } = await import(new URL(`../engine/economy.js${query}`, import.meta.url).href);
const X = 54,
  Y = 30;
const seat = (i) => `var(--spa-seat-${i})`;
const xy = (t) => [t.x * X, t.y * Y];
function tileArt(s, t) {
  const lot = s.plots[t.id],
    kind = lot?.type || t.kind;
  const color = lot
    ? seat(lot.owner)
    : kind === 'land'
      ? 'var(--spa-border)'
      : {
          shop: 'var(--spa-seat-2)',
          hospital: 'var(--spa-bad)',
          jail: 'var(--spa-bad)',
          port: 'var(--spa-bar-clean)',
          chance: 'var(--spa-bar-clean)',
        }[kind] || 'var(--spa-gold)';
  const key = kind === 'land' ? 'land' + (lot?.level || 0) : kind;
  const label = kind === 'land' ? t.city : sites[kind];
  const sub = lot
    ? lot.loan
      ? '抵押'
      : lot.closed
        ? '封' + lot.closed
        : '租' + rent(s, t)
    : isProperty(t)
      ? value(s, t)
      : t.city;
  const mark = s.traps[t.id] || s.spirits[t.id];
  const offset = ['bank', 'airport', 'hotel', 'shop'].includes(kind) ? 0 : -10;
  return `<g style="--mp-color:${color}">
    <path d="M-46 0 0 25V33L-46 8Z" fill="var(--mp-left)" stroke="var(--spa-border-muted)"/>
    <path d="M46 0 0 25V33L46 8Z" fill="var(--mp-right)" stroke="var(--spa-border-muted)"/>
    <path d="M0-25 46 0 0 25-46 0Z" fill="var(--mp-top)" stroke="${color}" stroke-width="${lot ? 2.6 : 1.5}"/>
    <g transform="translate(0 ${offset})">${art[key]}</g>
    <text y="8" fill="var(--spa-text)">${label}</text>
    <text y="19" font-size="9" fill="var(--spa-gold)">${sub}</text>
    ${mark ? `<g transform="translate(0 -32)"><rect x="-18" y="-10" rx="4" width="36" height="15" fill="var(--spa-surface)" stroke="var(--spa-warn)"/><text y="1" fill="var(--spa-gold)">${mark}</text></g>` : ''}
  </g>`;
}
function overviewLabels(map, w, h) {
  const [width, height] = map.id === 'china' ? [680, 328] : [330, 274];
  return labels[map.id]
    .map(
      ([x, y, text]) => `<text x="${(x * w) / width}" y="${(y * h) / height}" font-size="${w / 34}">${text}</text>`
    )
    .join('');
}
function roads(map) {
  return map.tiles
    .map((t) =>
      [...t.links, ...t.travel]
        .filter((i) => i > t.id)
        .map((i) => {
          const [x, y] = xy(t),
            [a, b] = xy(map.tiles[i]),
            via = t.travel.includes(i);
          const color = via
            ? t.kind === 'port'
              ? 'var(--spa-bar-clean)'
              : 'var(--spa-seat-2)'
            : t.city === '港珠澳桥'
              ? 'var(--spa-gold)'
              : 'var(--spa-border-muted)';
          return `<path d="M${x} ${y}${via ? ' Q' + ((x + a) / 2 + 65) + ' ' + ((y + b) / 2 - 75) : ' L'} ${a} ${b}" fill="none" stroke="${color}" stroke-width="${via ? 3 : 8}" ${via ? 'stroke-dasharray="9 6"' : ''}/>`;
        })
        .join('')
    )
    .join('');
}
function tokens(s, mini) {
  return s.players
    .filter((p) => !p.out)
    .map((p) => {
      const [x, y] = xy(maps[s.map].tiles[p.pos]);
      const group = s.players.filter((q) => q.pos === p.pos && !q.out);
      const dx = (group.indexOf(p) - (group.length - 1) / 2) * 20;
      return `<g transform="translate(${x + dx} ${y - (mini ? 0 : group.length > 1 ? 37 : 24)})"><circle r="${mini ? 35 : 10}" fill="${seat(p.id)}" stroke="${s.turn === p.id ? 'var(--spa-gold)' : 'var(--spa-key-on-fg)'}" stroke-width="${mini ? 7 : 2}"/>${mini ? '' : `<text y="3" fill="var(--spa-key-on-fg)">${name(p)[0]}</text>`}</g>`;
    })
    .join('');
}
export function createMap(stage, s) {
  const map = maps[s.map],
    w = Math.ceil(map.width * X),
    h = Math.ceil(map.height * Y);
  const layer = stage.querySelector('.mp-world'),
    view = layer.parentElement,
    mini = stage.querySelector('.mp-mini');
  const tiles = [...map.tiles].sort((a, b) => a.y - b.y);
  layer.style.width = w + 'px';
  layer.style.height = h + 'px';
  layer.innerHTML = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    ${terrain[s.map]}<defs><pattern id="mp-grid" width="108" height="60" patternUnits="userSpaceOnUse"><path d="M0 0 108 60M0 60 108 0" stroke="var(--spa-muted)" opacity=".12"/></pattern></defs>
    <rect width="100%" height="100%" fill="url(#mp-grid)"/>${roads(map)}
    ${tiles.map((t) => `<g data-mp="tile" data-value="${t.id}" transform="translate(${xy(t)})"></g>`).join('')}
    <g class="mp-men" pointer-events="none"></g><g class="mp-labels" pointer-events="none">${overviewLabels(map, w, h)}</g></svg>`;
  const tileNodes = [...layer.querySelectorAll('[data-mp]')],
    men = layer.querySelector('.mp-men');
  mini.setAttribute('viewBox', `0 0 ${w} ${h}`);
  mini.innerHTML = `${terrain[s.map]}${roads(map)}${map.tiles.map((t) => `<circle cx="${t.x * X}" cy="${t.y * Y}" r="15" fill="var(--spa-muted)"/>`).join('')}<g></g><rect stroke="var(--spa-gold)" stroke-width="9" fill="none"/>`;
  const dots = mini.querySelector(':scope > g'),
    box = mini.lastElementChild;
  // Keep coastal starting squares near their side of the screen, leaving room for the roads ahead.
  const center = (t, z) => ({
    startScale: z,
    startX: view.clientWidth / (2 * z) - w / (2 * z) + w / 2 - t.x * X,
    startY:
      (view.clientHeight * ((t.y * Y) / h < 0.22 ? 0.28 : (t.y * Y) / h > 0.78 ? 0.68 : 0.5) - h / 2) / z +
      h / 2 -
      t.y * Y,
  });
  const fit = () => Math.min(view.clientWidth / w, view.clientHeight / h);
  const camera = Panzoom(layer, {
    ...center(here(s), 1),
    canvas: true,
    minScale: fit(),
    maxScale: 2.5,
    duration: 220,
    step: 0.42,
  });
  let previous,
    follow = true,
    overview = false,
    drag = false,
    last,
    velocity;
  const abort = new AbortController();
  function listen(el, type, fn) {
    el.addEventListener(type, fn, { signal: abort.signal, passive: false });
  }
  function focus(t, z = 1, animate = true) {
    camera.reset({ ...center(t, z), animate });
  }
  function viewport({ detail: { x, y, scale } }) {
    const width = view.clientWidth / scale,
      height = view.clientHeight / scale;
    layer.classList.toggle('mp-far', scale < 0.42);
    box.setAttribute('x', (w / 2) * (1 - 1 / scale) - x);
    box.setAttribute('y', (h / 2) * (1 - 1 / scale) - y);
    box.setAttribute('width', width);
    box.setAttribute('height', height);
  }
  listen(layer, 'panzoomchange', viewport);
  listen(layer, 'panzoomstart', (e) => {
    drag = false;
    velocity = null;
    last = { ...e.detail, time: performance.now() };
  });
  listen(layer, 'panzoompan', ({ detail: d }) => {
    if (!d.originalEvent || !last) return;
    const time = performance.now(),
      dt = Math.max(12, time - last.time);
    const dx = d.x - last.x,
      dy = d.y - last.y;
    if (Math.hypot(dx, dy) * d.scale > 3 || drag) {
      drag = true;
      follow = false;
      velocity = { x: dx / dt, y: dy / dt };
      last = { ...d, time };
    }
  });
  listen(layer, 'panzoomend', () => {
    if (velocity && performance.now() - last.time < 80) {
      const inertia = (n) => Math.max(-90, Math.min(90, n * 55));
      camera.pan(inertia(velocity.x), inertia(velocity.y), { relative: true, animate: true });
    }
    last = null;
  });
  listen(layer, 'panzoomzoom', (e) => {
    if (e.detail.originalEvent) {
      drag = true;
      follow = false;
    }
  });
  listen(view, 'wheel', (e) => {
    follow = false;
    camera.zoomWithWheel(e);
  });
  listen(mini, 'click', (e) => {
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(mini.getScreenCTM().inverse());
    follow = false;
    overview = false;
    focus({ x: pt.x / X, y: pt.y / Y });
  });
  const observer = new ResizeObserver(() => {
    camera.setOptions({ minScale: fit() });
    if (overview) focus({ x: w / 2 / X, y: h / 2 / Y }, fit(), false);
    else if (follow) focus(here(previous || s), camera.getScale(), false);
  });
  observer.observe(view);
  return {
    dragged: () => drag,
    follow() {
      follow = true;
      overview = false;
      focus(here(previous));
    },
    toggle() {
      overview = !overview;
      follow = !overview;
      if (overview) focus({ x: w / 2 / X, y: h / 2 / Y }, fit());
      else focus(here(previous));
      return overview;
    },
    update(next) {
      if (next === previous) return;
      const unchanged =
        previous &&
        previous.plots === next.plots &&
        previous.spirits === next.spirits &&
        previous.traps === next.traps &&
        index(next) === index(previous) &&
        next.players.every((p, i) => ['god', 'hospital', 'jail'].every((k) => p[k] === previous.players[i][k]));
      if (!unchanged)
        tiles.forEach((t, i) => {
          const node = tileNodes[i],
            markup = tileArt(next, t);
          if (node._art !== markup) {
            node.innerHTML = markup;
            node._art = markup;
          }
        });
      men.innerHTML = tokens(next, false);
      dots.innerHTML = tokens(next, true);
      if (previous && follow && here(previous) !== here(next)) focus(here(next), camera.getScale());
      previous = next;
    },
    destroy() {
      observer.disconnect();
      abort.abort();
      camera.destroy();
      camera.resetStyle();
    },
  };
}
