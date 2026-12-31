const query = new URL(import.meta.url).search;
const { default: Panzoom } = await import(
  new URL(`../../../vendor/panzoom.mjs${query}`, import.meta.url).href
);
const { art } = await import(new URL(`./art.js${query}`, import.meta.url).href);
const { labels } = await import(new URL(`../data/terrain.js${query}`, import.meta.url).href);
const { maps, place, isProperty, here, routeGuide } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { pawn, edgeButtons, positionEdges } = await import(
  new URL(`./pawns.js${query}`, import.meta.url).href
);
const { value, rent, index } = await import(new URL(`../engine/economy.js${query}`, import.meta.url).href);
const X = 70,
  Y = 36;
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
  const label = place(t);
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
  // Empty lots have room for the notice on the tile itself. A floating
  // notice there would sit behind a pawn on the preceding diagonal.
  const noticeY = key === 'land0' ? -8 : key === 'land5' ? -49 : -36;
  const offset = ['bank', 'airport', 'hotel', 'shop'].includes(kind) ? 0 : -10;
  return `<g style="--mp-color:${color}">
    <path d="M-39 0 0 21V27L-39 6Z" fill="var(--mp-left)" stroke="var(--spa-border-muted)"/>
    <path d="M39 0 0 21V27L39 6Z" fill="var(--mp-right)" stroke="var(--spa-border-muted)"/>
    <path d="M0-21 39 0 0 21-39 0Z" fill="var(--mp-top)" stroke="${color}" stroke-width="${lot ? 2.6 : 1.5}"/>
    <g transform="translate(0 ${offset})">${mark && key === 'land0' ? '' : art[key]}</g>
    <text class="mp-street" y="7" fill="var(--spa-text)">${label}</text>
    <text class="mp-price" y="18" font-size="10" fill="var(--spa-gold)">${sub}</text>
    ${mark ? `<g transform="translate(0 ${noticeY})"><rect x="-18" y="-10" rx="4" width="36" height="15" fill="var(--spa-surface)" stroke="var(--spa-warn)"/><text y="1" fill="var(--spa-gold)">${mark}</text></g>` : ''}
  </g>`;
}
const ISLAND_LOOPS = {
  taiwan: [
    [0, 63],
    [78, 87],
    [88, 95],
  ],
  gba: [
    [0, 69],
    [81, 110],
  ],
  china: [[0, 93]],
};
function landmass(map) {
  // The outer roads are closed loops. Stroke them in grid space before projecting
  // so every diamond, including its front wall, sits inside one continuous coast.
  const coasts = ISLAND_LOOPS[map.id]
    .map(([a, b]) => {
      const points = map.tiles.slice(a, b + 1).map((t) => [t.x, t.y]);
      return `<path d="M${points.join('L')}Z"/>`;
    })
    .join('');
  const coast = (y, fill) =>
    `<g transform="translate(0 ${y}) scale(${X} ${Y})" fill="${fill}" stroke="${fill}" stroke-width="1.9" stroke-linejoin="round">${coasts}</g>`;
  const rivers =
    map.id === 'china'
      ? `<svg viewBox="0 0 680 328" width="100%" height="100%" preserveAspectRatio="none"><path d="M226 146 Q290 132 346 112 Q392 108 424 140 Q472 146 526 130M218 196 Q288 214 358 202 Q434 196 554 176" fill="none" stroke="var(--mp-river)" stroke-width="1.3" stroke-linecap="round"/></svg>`
      : '';
  return `<g class="mp-landmass"><g opacity=".7">${coast(10, 'var(--mp-land-edge)')}</g>${coast(0, 'var(--mp-land)')}${rivers}</g>`;
}
function overviewLabels(map, w, h) {
  const [width, height] = map.id === 'china' ? [680, 328] : [330, 274];
  return labels[map.id]
    .map(
      ([x, y, text]) =>
        `<text x="${(x * w) / width}" y="${(y * h) / height}" font-size="${w / 34}">${text}</text>`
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
          if (via)
            return `<path d="M${x} ${y} Q${(x + a) / 2 + 65} ${(y + b) / 2 - 75} ${a} ${b}" fill="none" stroke="${t.kind === 'port' ? 'var(--spa-bar-clean)' : 'var(--spa-seat-2)'}" stroke-width="2" stroke-dasharray="6 6" opacity=".7"/>`;
          const d = `M${x} ${y}L${a} ${b}`;
          return `<g class="mp-road" data-link="${t.id}-${i}">
            <path d="${d}" stroke="var(--mp-copper)" stroke-width="10"/>
            <path d="${d}" stroke="var(--mp-paving)" stroke-width="7"/>
            <path d="${d}" stroke="var(--mp-copper)" stroke-width="1.5" stroke-dasharray="5 4"/>
          </g>`;
        })
        .join('')
    )
    .join('');
}
function guide(s) {
  if (s.turn || s.phase !== 'ready') return '';
  const tiles = maps[s.map].tiles;
  const paths = routeGuide(s);
  const directions = new Set(paths.map(({ from, to }) => from + ':' + to));
  return paths
    .map(({ from, to, step }) => {
      const [x, y] = xy(tiles[from]),
        [a, b] = xy(tiles[to]);
      // Small islands can be circled in either direction after a ferry crossing.
      const paired = directions.has(to + ':' + from);
      const offset = paired ? 11 : 0;
      const angle = Math.atan2(b - y, a - x);
      const cx = (x + a) / 2 - offset * Math.sin(angle),
        cy = (y + b) / 2 + offset * Math.cos(angle);
      return `<g class="mp-step" data-step="${step}" data-to="${to}" transform="translate(${cx} ${cy})">
      <g transform="rotate(${(angle * 180) / Math.PI})" fill="#ffda79" stroke="#80542b" stroke-width="1">
        <path d="M-17-4H13V-8L24 0 13 8V4H-17Z"/>
      </g>
      <circle r="10" fill="#ffe4a0" stroke="#9c6c30" stroke-width="1.5"/>
      <text y="4" font-size="12" fill="#55351a">${step}</text>
    </g>`;
    })
    .join('');
}
function position(s, p) {
  const group = s.players.filter((q) => !q.out && q.pos === p.pos);
  const [x, y] = xy(maps[s.map].tiles[p.pos]);
  // Keep the lead avatar near the middle, with a whole name tag per seat.
  const slots = [[], [0], [-18, 18], [0, -36, 36], [-18, 18, -54, 54]];
  const dx = slots[group.length][group.indexOf(p)] || 0;
  return [x + dx, y - 9 - Math.abs(dx) * 0.09];
}
function dots(s) {
  return s.players
    .filter((p) => !p.out)
    .map((p) => {
      const [x, y] = position(s, p);
      return `<circle cx="${x}" cy="${y}" r="33" fill="${seat(p.id)}" stroke="var(--spa-gold)" stroke-width="6"/>`;
    })
    .join('');
}
export function createMap(stage, s) {
  const map = maps[s.map],
    w = Math.ceil(map.width * X),
    h = Math.ceil(map.height * Y);
  // Panzoom schedules initial writes. A previous instance must never touch a new board.
  const view = stage.querySelector('.mp-view'),
    layer = document.createElement('div'),
    mini = stage.querySelector('.mp-mini');
  layer.className = 'mp-world';
  layer.style.visibility = 'hidden';
  view.replaceChildren(layer);
  const edges = stage.querySelector('.mp-edges');
  edges.innerHTML = edgeButtons(s);
  const tiles = [...map.tiles].sort((a, b) => a.y - b.y);
  layer.style.width = w + 'px';
  layer.style.height = h + 'px';
  layer.innerHTML = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs><pattern id="mp-waves" width="118" height="74" patternUnits="userSpaceOnUse">
      <path d="M5 19q6 4 12 0t12 0m32 33q5 4 10 0t10 0m-13 5h6" fill="none" stroke="var(--spa-bar-clean)" stroke-width="1.6" stroke-linecap="round" opacity=".2"/>
    </pattern></defs><rect width="100%" height="100%" fill="url(#mp-waves)"/>
    ${landmass(map)}<defs><pattern id="mp-grid" width="140" height="72" patternUnits="userSpaceOnUse"><path d="M0 0 140 72M0 72 140 0" stroke="var(--spa-muted)" opacity=".06"/></pattern></defs>
    <rect width="100%" height="100%" fill="url(#mp-grid)"/>
    ${
      map.id === 'taiwan'
        ? `<g transform="translate(${17 * X - 80} ${5 * Y - 94})" opacity=".76" class="mp-boat">
      <path d="M-17 0h34l-6 7h-22Z" fill="var(--spa-gold)"/>
      <path d="M-1-27V-3h-14Z" fill="var(--mp-wall-l)"/><path d="M2-21V-3h12Z" fill="var(--spa-bar-clean)"/>
      <path d="M-26 11h38m-21 5h27" stroke="var(--spa-bar-clean)" stroke-linecap="round" opacity=".55"/>
      <path d="M30-33q5-2 8 3 3-5 8-3m9 10q4-2 7 2 2-4 6-2" stroke="var(--spa-muted)" stroke-width="1.6" stroke-linecap="round" fill="none"/>
    </g>`
        : ''
    }${roads(map)}
    ${tiles.map((t) => `<g data-mp="tile" data-value="${t.id}" transform="translate(${xy(t)})"></g>`).join('')}
    <g class="mp-guide" pointer-events="none"></g>
    <g class="mp-trail" pointer-events="none"></g>
    <g class="mp-men" pointer-events="none">${s.players.map((p) => `<g>${pawn(p)}</g>`).join('')}</g>
    <g class="mp-overdots" pointer-events="none"></g><g class="mp-labels" pointer-events="none">${overviewLabels(map, w, h)}</g></svg>`;
  const tileNodes = [...layer.querySelectorAll('[data-mp]')],
    men = layer.querySelector('.mp-men'),
    seats = [...men.children],
    hints = layer.querySelector('.mp-guide'),
    trail = layer.querySelector('.mp-trail'),
    farDots = layer.querySelector('.mp-overdots');
  mini.setAttribute('viewBox', `0 0 ${w} ${h}`);
  mini.innerHTML = `${landmass(map)}${roads(map)}${map.tiles.map((t) => `<circle cx="${t.x * X}" cy="${t.y * Y}" r="15" fill="var(--spa-muted)"/>`).join('')}<g></g><rect stroke="var(--spa-gold)" stroke-width="9" fill="none"/>`;
  const miniDots = mini.lastElementChild.previousElementSibling,
    box = mini.lastElementChild;
  // Panzoom's HTML focal zoom uses 50% 50% and scale(z) translate(x,y).
  // Invert that transform at the visual centre of the actual viewport.
  const center = (t, z) => ({
    startScale: z,
    startX: (view.clientWidth - w) / (2 * z) + w / 2 - t.x * X,
    startY: (view.clientHeight - h) / (2 * z) + h / 2 - t.y * Y,
  });
  // The mainland drawing includes a wider offshore margin on both sides.
  const fit = () => Math.min(view.clientWidth / (map.id === 'china' ? w * 0.92 : w), view.clientHeight / h);
  let camera;
  function attachCamera() {
    const current = previous || s;
    const target = selected == null ? here(current) : map.tiles[current.players[selected].pos];
    camera = Panzoom(layer, {
      ...center(target, 1),
      origin: '50% 50%',
      canvas: true,
      minScale: fit(),
      maxScale: 2.5,
      duration: 220,
      step: 0.42,
    });
  }
  let previous,
    frame,
    ready = false,
    selected,
    follow = true,
    overview = false,
    drag = false,
    last,
    velocity;
  const abort = new AbortController();
  function listen(el, type, fn) {
    el.addEventListener(type, fn, { signal: abort.signal, passive: false });
  }
  function focus(t, z = 1, animate = true, duration = 240) {
    if (!camera || !view.clientWidth || !view.clientHeight) return;
    const target = center(t, z);
    camera.setOptions(target);
    camera.reset({ ...target, animate, duration, easing: 'ease-in-out' });
  }
  function viewport({ detail: { x, y, scale } }) {
    const width = view.clientWidth / scale,
      height = view.clientHeight / scale;
    layer.classList.toggle('mp-far', scale < 0.42);
    box.setAttribute('x', (w / 2) * (1 - 1 / scale) - x);
    box.setAttribute('y', (h / 2) * (1 - 1 / scale) - y);
    box.setAttribute('width', width);
    box.setAttribute('height', height);
    if (ready && layer.style.visibility && x === camera.getPan().x && y === camera.getPan().y)
      layer.style.visibility = '';
    positionEdges(
      edges.children,
      previous || s,
      (p) => {
        const [a, b] = position(previous || s, p);
        return [
          (a + x - w / 2) * scale + (w - view.clientWidth) / 2,
          (b + y - 25 - h / 2) * scale + (h - view.clientHeight) / 2,
        ];
      },
      view.clientWidth,
      view.clientHeight
    );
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
      selected = null;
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
      selected = null;
      drag = true;
      follow = false;
    }
  });
  listen(view, 'wheel', (e) => {
    selected = null;
    follow = false;
    camera?.zoomWithWheel(e);
  });
  listen(mini, 'click', (e) => {
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(mini.getScreenCTM().inverse());
    selected = null;
    follow = false;
    overview = false;
    focus({ x: pt.x / X, y: pt.y / Y });
  });
  function layout() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!view.isConnected || !view.clientWidth || !view.clientHeight) return;
      if (!camera) attachCamera();
      camera.setOptions({ minScale: fit() });
      if (overview) focus({ x: w / 2 / X, y: h / 2 / Y }, fit(), false);
      else if (selected != null) focus(map.tiles[previous.players[selected].pos], 1, false);
      else if (!ready || follow) focus(here(previous || s), ready ? camera.getScale() : 1, false);
      else viewport({ detail: { ...camera.getPan(), scale: camera.getScale() } });
      ready = true;
    });
  }
  const observer = new ResizeObserver(layout);
  observer.observe(view);
  layout();
  return {
    dragged: () => drag,
    locate(id) {
      follow = false;
      overview = false;
      selected = id;
      focus(map.tiles[previous.players[id].pos]);
      const token = seats[id].firstElementChild;
      token.animate([{ filter: 'none' }, { filter: 'drop-shadow(0 0 7px #ffcc48)' }, { filter: 'none' }], {
        duration: 520,
        iterations: 2,
      });
      const ring = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
      ring.setAttribute('class', 'mp-ping');
      ring.setAttribute('rx', 20);
      ring.setAttribute('ry', 10);
      token.prepend(ring);
      ring.animate(
        [
          { opacity: 1, transform: 'scale(.7)' },
          { opacity: 0, transform: 'scale(1.8)' },
        ],
        { duration: 550, iterations: 2 }
      ).onfinish = () => ring.remove();
    },
    follow() {
      selected = null;
      follow = true;
      overview = false;
      focus(here(previous));
    },
    toggle() {
      selected = null;
      overview = !overview;
      follow = !overview;
      if (overview) focus({ x: w / 2 / X, y: h / 2 / Y }, fit());
      else focus(here(previous));
      return overview;
    },
    update(next, motion, speed) {
      if (next === previous) return;
      const unchanged =
        previous &&
        previous.plots === next.plots &&
        previous.spirits === next.spirits &&
        previous.traps === next.traps &&
        index(next) === index(previous) &&
        next.players.every((p, i) =>
          ['god', 'hospital', 'jail'].every((k) => p[k] === previous.players[i][k])
        );
      if (!unchanged)
        tiles.forEach((t, i) => {
          const node = tileNodes[i],
            markup = tileArt(next, t);
          if (node._art !== markup) {
            node.innerHTML = markup;
            node._art = markup;
          }
        });
      hints.innerHTML = guide(next);
      const fastAI = next.turn && speed === 2;
      if (previous?.turn !== next.turn) men.append(seats[next.turn]);
      for (const p of next.players) {
        const node = seats[p.id];
        node.style.display = p.out ? 'none' : '';
        if (p.out) continue;
        const [x, y] = position(next, p);
        node.setAttribute('transform', `translate(${x} ${y})`);
        if (previous && motion?.kind === 'hop' && p.id === next.turn) {
          const [a, b] = position(previous, previous.players[p.id]);
          const mark = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
          mark.setAttribute('cx', a);
          mark.setAttribute('cy', b);
          mark.setAttribute('rx', 12);
          mark.setAttribute('ry', 5);
          mark.setAttribute('fill', '#ffce69');
          trail.append(mark);
          mark.animate([{ opacity: 0.8 }, { opacity: 0 }], motion.duration * 2.4).onfinish = () =>
            mark.remove();
          node.firstElementChild.animate(
            [
              { transform: `translate(${a - x}px,${b - y}px)` },
              { transform: `translate(${(a - x) / 2}px,${(b - y) / 2 - 17}px)` },
              { transform: 'translate(0,0)' },
            ],
            { duration: motion.duration, easing: 'ease-in-out' }
          );
        }
      }
      miniDots.innerHTML = farDots.innerHTML = dots(next);
      if (motion || (previous?.turn && !next.turn)) {
        selected = null;
        overview = false;
        follow = true;
      }
      if (ready && previous && follow && (motion || here(previous) !== here(next))) {
        if (!fastAI || next.phase !== 'move')
          focus(here(next), motion ? 1 : camera.getScale(), !fastAI, motion?.duration || 220);
      }
      previous = next;
      if (ready) viewport({ detail: { ...camera.getPan(), scale: camera.getScale() } });
    },
    destroy() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      abort.abort();
      camera?.destroy();
      camera?.resetStyle();
    },
  };
}
