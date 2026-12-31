const query = new URL(import.meta.url).search;
const { default: Panzoom } = await import(
  new URL(`../../../vendor/panzoom.mjs${query}`, import.meta.url).href
);
const { art } = await import(new URL(`./art.js${query}`, import.meta.url).href);
const { labels } = await import(new URL(`../data/terrain.js${query}`, import.meta.url).href);
const { maps, place, sites, isProperty, here, routeGuide } = await import(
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
  const noticeY = t.plaza ? -17 : key === 'land0' ? -8 : key === 'land5' ? -49 : -36;
  const offset = -9;
  return `<g style="--mp-color:${color}">
    <path d="M-39 0 0 21V27L-39 6Z" fill="var(--mp-left)" stroke="var(--spa-border-muted)"/>
    <path d="M39 0 0 21V27L39 6Z" fill="var(--mp-right)" stroke="var(--spa-border-muted)"/>
    <path d="M0-21 39 0 0 21-39 0Z" fill="var(--mp-top)" stroke="${color}" stroke-width="${lot ? 2.6 : 1.5}"/>
    ${t.plaza ? `<g class="mp-gate">
      <rect x="-24" y="0" width="48" height="17" rx="5" fill="var(--spa-surface)" stroke="${color}"/>
      <text y="12" fill="var(--spa-text)">广场入口</text></g>` : `
    <g transform="translate(0 ${offset})">${mark && key === 'land0' ? '' : art[key]}</g>
    <text class="mp-street" y="7" fill="var(--spa-text)">${label}</text>
    <text class="mp-price" y="18" font-size="10" fill="var(--spa-gold)">${sub}</text>`}
    ${mark ? `<g transform="translate(0 ${noticeY})"><rect x="-18" y="-10" rx="4" width="36" height="15" fill="var(--spa-surface)" stroke="var(--spa-warn)"/><text y="1" fill="var(--spa-gold)">${mark}</text></g>` : ''}
  </g>`;
}
function plazaArt(s, t) {
  const lot = s.plots[t.id];
  const color = lot ? seat(lot.owner) : 'var(--spa-gold)';
  const title = lot ? sites[lot.type] + ' · Lv.' + lot.level : place(t) + ' · 4格大型空地';
  const sub = !lot ? '购地 ' + value(s, t) : lot.loan ? '已抵押' : lot.closed ? '查封 ' + lot.closed + ' 天' : '租金 ' + rent(s, t);
  const paving = t.plaza.cells.map((c, i) => {
    const x = (c.x - t.plaza.x) * 60, y = (c.y - t.plaza.y) * 31;
    return `<path class="mp-slab" transform="translate(${x} ${y})" d="M0-31 60 0 0 31-60 0Z" fill="${i % 2 ? 'var(--mp-top)' : 'var(--mp-paving)'}" stroke="var(--mp-copper)"/>`;
  }).join('');
  const posts = [[0,-54],[104,0],[0,54],[-104,0]].map(([x,y]) =>
    `<g transform="translate(${x} ${y})"><path d="M-3 0V-8H3V0L0 2Z" fill="var(--mp-copper)"/><path d="M-4-8 0-10 4-8 0-6Z" fill="#ffe3a0"/></g>`
  ).join('');
  return `<g style="--mp-color:${color}">
    <g transform="scale(.81)">
    <path d="M-120 0 0 62V71L-120 9Z" fill="var(--mp-left)"/>
    <path d="M120 0 0 62V71L120 9Z" fill="var(--mp-right)"/>
    ${paving}
    <path class="mp-rim" d="M0-62 120 0 0 62-120 0Z" fill="var(--mp-color)" fill-opacity=".1" stroke="var(--mp-color)" stroke-width="${lot ? 4 : 2}"/>
    ${lot ? '' : `<path d="M0-54 104 0 0 54-104 0Z M-52-27 52 27 M52-27-52 27" fill="none" stroke="var(--spa-gold)" stroke-width="2.5" stroke-dasharray="6 4"/>${posts}`}
    </g>
    ${lot ? `<g class="mp-tower" transform="translate(0 -6) scale(1.75)">${art[lot.type]}</g>` : ''}
    <g class="mp-plaque" transform="translate(0 ${lot ? 18 : -26})">
      <rect x="${lot ? -45 : -65}" y="-15" width="${lot ? 90 : 130}" height="33" rx="8" fill="var(--spa-surface)" stroke="var(--mp-color)"/>
      <text y="-2" fill="var(--spa-text)">${title}</text>
      <text y="12" fill="var(--spa-gold)">${sub}</text>
    </g>
  </g>`;
}
function walkway(t) {
  const d = `M${xy(t)}L${xy(t.plaza.gate)}`;
  return `<g class="mp-walk"><path d="${d}" stroke="var(--mp-copper)" stroke-width="17"/>
    <path d="${d}" stroke="var(--mp-paving)" stroke-width="14" stroke-dasharray="6 2"/></g>`;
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
export function landmass(map) {
  // The outer roads are closed loops. Stroke them in grid space before projecting
  // so every diamond, including its front wall, sits inside one continuous coast.
  const coasts = ISLAND_LOOPS[map.id]
    .map(([a, b]) => {
      const points = map.tiles.slice(a, b + 1).map((t) => [t.x, t.y]);
      return `<path d="M${points.join('L')}Z"/>`;
    })
    .join('');
  const extensions = map.tiles.filter((t) => t.plaza).map(({ id, plaza }) =>
    `<path class="mp-shore" data-estate="${id}" d="M${plaza.cells.map((c) => [c.x, c.y]).join('L')}Z"/>`
  ).join('');
  const coast = (y, fill) =>
    `<g transform="translate(0 ${y}) scale(${X} ${Y})" fill="${fill}" stroke="${fill}" stroke-width="1.9" stroke-linejoin="round">${coasts}${extensions}</g>`;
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
  const estates = map.tiles.filter((t) => t.plaza);
  const objects = [
    ...map.tiles.map((t) => ({ t, point: t, action: 'tile' })),
    ...estates.map((t) => ({ t, point: t.plaza, action: 'plaza' })),
  ].sort((a, b) => a.point.y - b.point.y);
  layer.style.width = w + 'px';
  layer.style.height = h + 'px';
  layer.innerHTML = `<svg class="mp-board-svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    ${landmass(map)}
    ${
      map.id === 'taiwan'
        ? `<g transform="translate(${17 * X + 88} ${5 * Y - 99})" opacity=".76" class="mp-boat">
      <path d="M-17 0h34l-6 7h-22Z" fill="var(--spa-gold)"/>
      <path d="M-1-27V-3h-14Z" fill="var(--mp-wall-l)"/><path d="M2-21V-3h12Z" fill="var(--spa-bar-clean)"/>
      <path d="M-26 11h38m-21 5h27" stroke="var(--spa-bar-clean)" stroke-linecap="round" opacity=".55"/>
      <path d="M30-33q5-2 8 3 3-5 8-3m9 10q4-2 7 2 2-4 6-2" stroke="var(--spa-muted)" stroke-width="1.6" stroke-linecap="round" fill="none"/>
    </g>`
        : ''
    }${roads(map)}
    ${estates.map(walkway).join('')}
    ${objects.map(({ t, point, action }) => `<g data-mp="${action}" data-value="${t.id}" transform="translate(${xy(point)})"></g>`).join('')}
    <g class="mp-labels" pointer-events="none">${overviewLabels(map, w, h)}</g></svg>
    <svg class="mp-actors-svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" pointer-events="none">
    <g class="mp-guide"></g>
    <g class="mp-trail"></g>
    <g class="mp-men">${s.players.map((p) => `<g>${pawn(p)}</g>`).join('')}</g>
    <g class="mp-fx"></g>
    <g class="mp-overdots"></g></svg>`;
  const tileNodes = [...layer.querySelectorAll('[data-mp]')],
    men = layer.querySelector('.mp-men'),
    seats = [...men.children],
    hints = layer.querySelector('.mp-guide'),
    trail = layer.querySelector('.mp-trail'),
    fxLayer = layer.querySelector('.mp-fx'),
    farDots = layer.querySelector('.mp-overdots');
  function playEffect(tileId, tag) {
    const t = map.tiles[tileId];
    if (!t || !fxLayer) return;
    const [tx, ty] = xy(t);
    const isBoom = ['飞弹', '地雷', '定时炸弹', '怪兽卡', '拆屋卡'].includes(tag);
    const isFrost = ['冬眠卡', '乌龟卡'].includes(tag);
    const isLock = ['陷害卡', '查封卡', '路障'].includes(tag);
    const color = isBoom ? '#f05a4f' : isFrost ? '#5db8e6' : isLock ? '#d96b75' : '#f2ca6b';
    const sub = isBoom ? '#ffbe55' : isFrost ? '#b8e8ff' : isLock ? '#f2d08c' : '#6ee7a8';
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('transform', `translate(${tx} ${ty - 6})`);
    const missile =
      tag === '飞弹'
        ? `<g class="mp-fx-missile"><path d="M-8 6 10-12q4-4 7-1t-1 7L-2 12Z" fill="#f5efe2" stroke="#9e2a34" stroke-width="1.5"/><path d="M6-8 14-16 16-6Z" fill="#d9424b"/><path d="M-8 6-18 16" stroke="#ffbe55" stroke-width="3.5" stroke-linecap="round"/></g>`
        : '';
    const sparks = Array.from({ length: 8 }, (_, i) => {
      const ang = (i * Math.PI) / 4;
      const x1 = (Math.cos(ang) * 14).toFixed(1),
        y1 = (Math.sin(ang) * 9).toFixed(1);
      const x2 = (Math.cos(ang) * 32).toFixed(1),
        y2 = (Math.sin(ang) * 20).toFixed(1);
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${i % 2 ? sub : color}" stroke-width="2.6" stroke-linecap="round"/>`;
    }).join('');
    g.innerHTML = `${missile}
      <ellipse class="mp-fx-core" rx="22" ry="13" fill="${color}" fill-opacity="0.45"/>
      <ellipse class="mp-fx-ring" rx="28" ry="16" stroke="${color}"/>
      <ellipse class="mp-fx-ring2" rx="24" ry="14" stroke="${sub}"/>
      <g class="mp-fx-sparks">${sparks}</g>`;
    fxLayer.append(g);
    setTimeout(() => g.remove(), 1100);
  }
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
  let camX = 0,
    camY = 0,
    camZ = 1;
  function attachCamera() {
    const current = previous || s;
    const target = selected == null ? here(current) : map.tiles[current.players[selected].pos];
    const init = center(target, 1);
    camX = init.startX;
    camY = init.startY;
    camZ = init.startScale;
    camera = Panzoom(layer, {
      ...init,
      origin: '50% 50%',
      canvas: true,
      minScale: fit(),
      maxScale: 2.5,
      duration: 220,
      step: 0.42,
      setTransform(elem, { x, y, scale }) {
        elem.style.transform = `scale(${scale}) translate3d(${x}px, ${y}px, 0)`;
      },
    });
  }
  let previous,
    frame,
    glideFrame = 0,
    glide = null,
    lastAux = 0,
    ready = false,
    selected,
    follow = true,
    overview = false,
    drag = false,
    last,
    velocity;
  const abort = new AbortController();
  function listen(el, type, fn, opts = {}) {
    el.addEventListener(type, fn, { signal: abort.signal, passive: false, ...opts });
  }
  const worldToPan = (wx, wy, z) => ({
    x: (view.clientWidth - w) / (2 * z) + w / 2 - wx,
    y: (view.clientHeight - h) / (2 * z) + h / 2 - wy,
    z,
  });
  const panToWorld = (x, y, z) => ({
    wx: (view.clientWidth - w) / (2 * z) + w / 2 - x,
    wy: (view.clientHeight - h) / (2 * z) + h / 2 - y,
    z,
  });
  function paintDirect(x, y, z) {
    camX = x;
    camY = y;
    camZ = z;
    layer.style.transition = 'none';
    layer.style.transform = `scale(${z}) translate3d(${x}px, ${y}px, 0)`;
    const isFar = z < 0.42;
    const wasFar = layer.classList.contains('mp-far');
    if (isFar !== wasFar) {
      layer.classList.toggle('mp-far', isFar);
      if (isFar && previous) farDots.innerHTML = dots(previous);
    }
  }
  function syncCamera(x, y, z) {
    camX = x;
    camY = y;
    camZ = z;
    if (!camera) return;
    const target = { startX: x, startY: y, startScale: z };
    camera.setOptions(target);
    camera.reset({ ...target, animate: false, force: true });
    paintDirect(x, y, z);
    viewport({ detail: { x, y, scale: z } });
  }
  function stopGlide(commit = false) {
    if (glideFrame) {
      cancelAnimationFrame(glideFrame);
      glideFrame = 0;
    }
    const had = !!glide;
    glide = null;
    if (commit && had) syncCamera(camX, camY, camZ);
  }
  function startLoop() {
    if (glideFrame) return;
    const tick = (now) => {
      glideFrame = 0;
      if (!glide || !camera || !view.isConnected) return;
      if (glide.mode === 'chase') {
        const dt = Math.min(40, Math.max(4, now - glide.last));
        glide.last = now;
        const alpha = 1 - Math.exp((-glide.rate * dt) / 1000);
        glide.wx += (glide.tx - glide.wx) * alpha;
        glide.wy += (glide.ty - glide.wy) * alpha;
        glide.z += (glide.tz - glide.z) * alpha;
        const done =
          Math.hypot(glide.tx - glide.wx, glide.ty - glide.wy) < 0.4 &&
          Math.abs(glide.tz - glide.z) < 0.002;
        if (done) {
          const p = worldToPan(glide.tx, glide.ty, glide.tz);
          glide = null;
          syncCamera(p.x, p.y, p.z);
          return;
        }
        const p = worldToPan(glide.wx, glide.wy, glide.z);
        paintDirect(p.x, p.y, p.z);
        if (now - lastAux > 75) {
          lastAux = now;
          viewport({ detail: { x: p.x, y: p.y, scale: p.z } });
        }
        glideFrame = requestAnimationFrame(tick);
        return;
      }
      const p = Math.min(1, (now - glide.start) / glide.duration);
      const e = 1 - Math.pow(1 - p, 3);
      const wx = glide.fx + (glide.tx - glide.fx) * e;
      const wy = glide.fy + (glide.ty - glide.fy) * e;
      const z = glide.fz + (glide.tz - glide.fz) * e;
      const pan = worldToPan(wx, wy, z);
      if (p >= 1) {
        glide = null;
        syncCamera(pan.x, pan.y, pan.z);
        return;
      }
      paintDirect(pan.x, pan.y, pan.z);
      if (now - lastAux > 75) {
        lastAux = now;
        viewport({ detail: { x: pan.x, y: pan.y, scale: pan.z } });
      }
      glideFrame = requestAnimationFrame(tick);
    };
    glideFrame = requestAnimationFrame(tick);
  }
  // Direct-GPU 60fps smooth camera: 'chase' glides continuously across multi-tile
  // hops with zero inter-step pause; 'ease' smoothly eases for landings, locates & overview.
  function focus(t, z = 1, animate = true, duration = 230, mode = 'ease') {
    if (!camera || !view.clientWidth || !view.clientHeight) return false;
    const tx = t.x * X,
      ty = t.y * Y;
    const target = worldToPan(tx, ty, z);
    if (!animate || !duration) {
      stopGlide(false);
      syncCamera(target.x, target.y, target.z);
      return true;
    }
    const cur = glide?.mode === 'chase' ? { wx: glide.wx, wy: glide.wy, z: glide.z } : panToWorld(camX, camY, camZ);
    if (Math.hypot(tx - cur.wx, ty - cur.wy) < 0.5 && Math.abs(z - cur.z) < 0.002) {
      stopGlide(false);
      return false;
    }
    if (mode === 'chase') {
      if (glide?.mode === 'chase') {
        glide.tx = tx;
        glide.ty = ty;
        glide.tz = z;
      } else {
        stopGlide(false);
        glide = { mode: 'chase', wx: cur.wx, wy: cur.wy, z: cur.z, tx, ty, tz: z, rate: 7.2, last: performance.now() };
      }
      startLoop();
      return true;
    }
    stopGlide(false);
    glide = { mode: 'ease', fx: cur.wx, fy: cur.wy, fz: cur.z, tx, ty, tz: z, start: performance.now(), duration };
    startLoop();
    return true;
  }
  function viewport({ detail: { x, y, scale } }) {
    if (!glide) {
      camX = x;
      camY = y;
      camZ = scale;
    }
    const width = view.clientWidth / scale,
      height = view.clientHeight / scale;
    const isFar = scale < 0.42;
    const wasFar = layer.classList.contains('mp-far');
    layer.classList.toggle('mp-far', isFar);
    if (isFar && !wasFar && previous) farDots.innerHTML = dots(previous);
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
  listen(view, 'pointerdown', () => stopGlide(true), { capture: true });
  listen(layer, 'panzoomchange', viewport);
  listen(layer, 'panzoomstart', (e) => {
    stopGlide(false);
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
    stopGlide(true);
    selected = null;
    follow = false;
    camera?.zoomWithWheel(e);
  });
  listen(mini, 'click', (e) => {
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(mini.getScreenCTM().inverse());
    selected = null;
    follow = false;
    overview = false;
    focus({ x: pt.x / X, y: pt.y / Y }, 1, true, 220, 'ease');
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
    playEffect,
    locate(id) {
      follow = false;
      overview = false;
      selected = id;
      focus(map.tiles[previous.players[id].pos], 1, true, 210, 'ease');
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
      focus(here(previous), 1, true, 220, 'ease');
    },
    toggle() {
      selected = null;
      overview = !overview;
      follow = !overview;
      if (overview) focus({ x: w / 2 / X, y: h / 2 / Y }, fit(), true, 190, 'ease');
      else focus(here(previous), 1, true, 190, 'ease');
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
        objects.forEach(({ t, action }, i) => {
          const node = tileNodes[i],
            markup = action === 'plaza' ? plazaArt(next, t) : tileArt(next, t);
          if (node._art !== markup) {
            node.innerHTML = markup;
            node._art = markup;
          }
        });
      const nextGuide = guide(next);
      if (hints._html !== nextGuide) {
        hints.innerHTML = nextGuide;
        hints._html = nextGuide;
      }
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
          mark.animate([{ opacity: 0.75 }, { opacity: 0 }], {
            duration: motion.duration * 2.2,
            fill: 'forwards',
          }).onfinish = () => mark.remove();
          node._hopAnim?.cancel();
          node._hopAnim = node.firstElementChild.animate(
            [
              { transform: `translate(${a - x}px,${b - y}px)` },
              { transform: `translate(${(a - x) / 2}px,${(b - y) / 2 - 17}px)` },
              { transform: 'translate(0,0)' },
            ],
            { duration: motion.duration, easing: 'ease-in-out', fill: 'backwards' }
          );
        }
      }
      const dotMarkup = dots(next);
      miniDots.innerHTML = dotMarkup;
      if (layer.classList.contains('mp-far')) farDots.innerHTML = dotMarkup;
      // Only re-engage auto-follow for the human player's actions or turn return,
      // never hijack the camera while the user is inspecting the map during AI turns.
      if ((!next.turn && motion) || (previous?.turn && !next.turn && !overview) || motion?.hostile) {
        selected = null;
        overview = false;
        follow = true;
      }
      let panned = false;
      if (ready && previous && follow && !overview && (motion || here(previous) !== here(next))) {
        const dest =
          motion?.focusTile != null ? map.tiles[motion.focusTile] : here(next);
        if (!fastAI || next.phase !== 'move' || motion?.hostile) {
          if (motion?.kind === 'hop') {
            if (motion.stop) {
              // Smooth ease-out landing right in sync with the final hop.
              panned = focus(dest, 1, !fastAI, Math.max(120, motion.duration - 25), 'ease');
            } else {
              // Continuous velocity-matched classic Monopoly smooth follow across every hop!
              panned = focus(dest, 1, !fastAI, motion.duration, 'chase');
            }
          } else {
            const turnSwitch = previous.turn !== next.turn;
            const dur = motion?.kind === 'arrival' ? 180 : turnSwitch ? 240 : 210;
            panned = focus(dest, motion ? 1 : camZ, !fastAI, dur, 'ease');
          }
        }
      }
      previous = next;
      if (ready && !panned && !glide) viewport({ detail: { x: camX, y: camY, scale: camZ } });
    },
    destroy() {
      cancelAnimationFrame(frame);
      stopGlide(false);
      observer.disconnect();
      abort.abort();
      camera?.destroy();
      camera?.resetStyle();
    },
  };
}
