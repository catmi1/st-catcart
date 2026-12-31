const query = new URL(import.meta.url).search;
const { zoom, zoomIdentity, select } = await import(
  new URL(`../../../vendor/d3-zoom.mjs${query}`, import.meta.url).href
);
const { art, artFor } = await import(new URL(`./art.js${query}`, import.meta.url).href);
const { labels } = await import(new URL(`../data/terrain.js${query}`, import.meta.url).href);
const { maps, place, sites, isProperty, here, routeGuide } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { pawn, edgeButtons, positionEdges } = await import(
  new URL(`./pawns.js${query}`, import.meta.url).href
);
const { value, rent, index } = await import(new URL(`../engine/economy.js${query}`, import.meta.url).href);
const { badGod } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);

// A busy frame can be timestamped before an effect created during that frame.
export const frameProgress = (now, start, duration) => Math.min(1, Math.max(0, (now - start) / duration));

const X = 70,
  Y = 36;
const seat = (i) => `var(--spa-seat-${i})`;
const xy = (t) => [t.x * X, t.y * Y];

const THEME_VARS = [
  '--spa-seat-0',
  '--spa-seat-1',
  '--spa-seat-2',
  '--spa-seat-3',
  '--spa-surface',
  '--spa-surface-2',
  '--spa-dock-bg',
  '--spa-bg',
  '--spa-text',
  '--spa-muted',
  '--spa-gold',
  '--spa-border',
  '--spa-border-muted',
  '--spa-bad',
  '--spa-warn',
  '--spa-bar-clean',
  '--mp-land',
  '--mp-copper',
  '--mp-paving',
  '--mp-land-edge',
  '--mp-river',
  '--mp-sea',
  '--mp-sea-shallow',
  '--mp-sea-foam',
  '--mp-top',
  '--mp-left',
  '--mp-right',
  '--mp-plaza-a',
  '--mp-plaza-b',
  '--mp-lantern',
  '--mp-wall-l',
  '--mp-wall-r',
  '--mp-wall-line',
  '--mp-win',
  '--mp-win-frame',
  '--mp-glass-l',
  '--mp-glass-r',
  '--mp-meadow',
  '--mp-hill-l',
  '--mp-hill-r',
  '--mp-hill-cap',
  '--mp-tree-l',
  '--mp-tree-d',
  '--mp-pond',
  '--mp-pond-deep',
  '--mp-pond-rim',
  '--mp-roof-muted',
];

function tileAccent(s, t) {
  const lot = s.plots[t.id],
    kind = lot?.type || t.kind;
  return lot
    ? seat(lot.owner)
    : kind === 'land'
      ? 'var(--spa-border)'
      : {
          arcade: 'var(--spa-gold)',
          shop: 'var(--spa-seat-2)',
          hospital: 'var(--spa-bad)',
          jail: 'var(--spa-bad)',
          port: 'var(--spa-bar-clean)',
          chance: 'var(--spa-bar-clean)',
        }[kind] || 'var(--spa-gold)';
}

function tileArt(s, t) {
  const lot = s.plots[t.id],
    kind = lot?.type || t.kind;
  const color = tileAccent(s, t);
  const key = kind === 'land' ? 'land' + (lot?.level || 0) : kind;
  const mark = s.traps[t.id] || s.spirits[t.id];
  const offset = -10;
  // Exact 39:20 diamond ratio (~70:36 grid slope) with grounded 3D plinth & deed-pin inlay
  const emptyDeed =
    !lot && !t.plaza && key === 'land0' && !mark
      ? `<path d="M0-13 25 0 0 13-25 0Z" fill="var(--spa-gold)" fill-opacity=".09" stroke="var(--mp-copper)" stroke-width=".9"/>
         <circle cy="-13" r="1.4" fill="var(--spa-gold)"/><circle cx="25" r="1.4" fill="var(--spa-gold)"/>
         <circle cy="13" r="1.4" fill="var(--spa-gold)"/><circle cx="-25" r="1.4" fill="var(--spa-gold)"/>`
      : '';
  const ownedRim = lot
    ? `<path d="M0-16.2 31.6 0 0 16.2-31.6 0Z" fill="${color}" fill-opacity=".16" stroke="${color}" stroke-width=".75" stroke-opacity=".52"/>`
    : t.plaza
      ? `<path d="M0-14 27 0 0 14-27 0Z" fill="none" stroke="var(--spa-gold)" stroke-width="1" stroke-opacity=".35"/>`
      : '';
  return `<g style="--mp-color:${color}">
    <path d="M0-20 40 0 0 20-40 0Z" transform="translate(0 7.5)" fill="#000" fill-opacity=".22"/>
    <path d="M-39 0 0 20V27L-39 7Z" fill="var(--mp-left)" stroke="var(--mp-wall-line)" stroke-width=".6"/>
    <path d="M39 0 0 20V27L39 7Z" fill="var(--mp-right)" stroke="var(--mp-wall-line)" stroke-width=".6"/>
    <path d="M0-20 39 0 0 20-39 0Z" fill="var(--mp-top)" stroke="${color}" stroke-width="${lot ? 2.3 : 1.4}"/>
    ${ownedRim}${emptyDeed}
    ${
      t.plaza || (!lot && key === 'land0')
        ? ''
        : `<g transform="translate(0 ${offset})">${mark && key === 'land0' ? '' : art[key]}${lot?.chain ? art.chainMark : ''}</g>`
    }
  </g>`;
}

function plazaArt(s, t) {
  const lot = s.plots[t.id];
  const color = lot ? seat(lot.owner) : 'var(--spa-gold)';
  // Exact 70:36 grid-aligned 4-cell travertine courtyard (RX=112, RY=57.6 => 56 x 28.8 per sub-cell)
  const paving = t.plaza.cells
    .map((c, i) => {
      const x = (c.x - t.plaza.x) * 56,
        y = (c.y - t.plaza.y) * 28.8;
      return `<path class="mp-slab" transform="translate(${x} ${y})" d="M0-28.8 56 0 0 28.8-56 0Z" fill="${i % 2 ? 'var(--mp-plaza-a)' : 'var(--mp-plaza-b)'}" stroke="var(--mp-copper)" stroke-width=".8"/>`;
    })
    .join('');
  const lanterns = [
    [0, -50],
    [97.2, 0],
    [0, 50],
    [-97.2, 0],
  ]
    .map(
      ([x, y]) =>
        `<g transform="translate(${x} ${y})"><path d="M-2.2 0V-6.5H2.2V0L0 1.4Z" fill="var(--mp-copper)"/><circle cy="-7.2" r="4.2" fill="var(--mp-lantern)" opacity=".22"/><circle cy="-7.2" r="2.2" fill="var(--mp-lantern)"/></g>`
    )
    .join('');
  return `<g style="--mp-color:${color}">
    <path d="M0-58 114 0 0 58-114 0Z" transform="translate(0 10.5)" fill="#000" fill-opacity=".24"/>
    <path d="M-112 0 0 57.6V66.6L-112 9Z" fill="var(--mp-left)" stroke="var(--mp-wall-line)" stroke-width=".7"/>
    <path d="M112 0 0 57.6V66.6L112 9Z" fill="var(--mp-right)" stroke="var(--mp-wall-line)" stroke-width=".7"/>
    ${paving}
    <path class="mp-rim" d="M0-57.6 112 0 0 57.6-112 0Z" fill="var(--mp-color)" fill-opacity=".11" stroke="var(--mp-color)" stroke-width="${lot ? 3.2 : 2}"/>
    ${lot ? '' : `<path d="M0-49.6 96.4 0 0 49.6-96.4 0Z" fill="none" stroke="var(--spa-gold)" stroke-width="1.3" stroke-dasharray="6 4" opacity=".68"/>${lanterns}`}
    ${lot ? `<g class="mp-tower" transform="translate(0 -6) scale(1.68)">${artFor(lot.type, lot.level)}</g>` : ''}
  </g>`;
}

function walkway(t) {
  const [tx, ty] = xy(t);
  const g = t.plaza.gate;
  const sx = Math.sign(g.x - t.x) || 1,
    sy = Math.sign(g.y - t.y) || 1;
  // Strictly isometric travel axis u=(±70, ±36) & conjugate diamond-edge axis v=(±70, ∓36)
  const ux0 = sx * X,
    uy0 = sy * Y;
  const vLen = Math.hypot(X, Y);
  const vx = (sx * X) / vLen,
    vy = (-sy * Y) / vLen;

  // Tucked cleanly under tileArt at s=0 and under plazaArt at s=0.84 (visible span s=0.50..0.72)
  const ax = tx,
    ay = ty;
  const bx = tx + ux0 * 0.84,
    by = ty + uy0 * 0.84;
  const hw = 10.6,
    iw = 7.6;
  const pt = (x, y, off) => `${(x + vx * off).toFixed(1)},${(y + vy * off).toFixed(1)}`;
  const outer = `M${pt(ax, ay, -hw)}L${pt(bx, by, -hw)}L${pt(bx, by, hw)}L${pt(ax, ay, hw)}Z`;
  const inner = `M${pt(ax, ay, -iw)}L${pt(bx, by, -iw)}L${pt(bx, by, iw)}L${pt(ax, ay, iw)}Z`;
  // 3D vertical stone side skirt drops straight down (+6px) from the lower-facing long rail
  const sgn = vy >= 0 ? 1 : -1;
  const sideFill = vx * sgn >= 0 ? 'var(--mp-right)' : 'var(--mp-left)';
  const skirt = `M${pt(ax, ay, hw * sgn)}L${pt(bx, by, hw * sgn)}L${(bx + vx * hw * sgn).toFixed(1)},${(by + vy * hw * sgn + 6).toFixed(1)}L${(ax + vx * hw * sgn).toFixed(1)},${(ay + vy * hw * sgn + 6).toFixed(1)}Z`;
  let joints = '';
  for (const s of [0.51, 0.58, 0.65, 0.72]) {
    const mx = tx + ux0 * s,
      my = ty + uy0 * s;
    joints += `M${pt(mx, my, -iw + 0.5)}L${pt(mx, my, iw - 0.5)}`;
  }
  const cx1 = (tx + ux0 * 0.45).toFixed(1),
    cy1 = (ty + uy0 * 0.45).toFixed(1);
  const cx2 = (tx + ux0 * 0.74).toFixed(1),
    cy2 = (ty + uy0 * 0.74).toFixed(1);
  const gx = tx + ux0 * 0.69,
    gy = ty + uy0 * 0.69;
  const bollards = [-hw + 1, hw - 1]
    .map((off) => {
      const px = (gx + vx * off).toFixed(1),
        py = (gy + vy * off).toFixed(1);
      return `<g transform="translate(${px} ${py})"><path d="M-2 0V-5.8H2V0L0 1.2Z" fill="var(--mp-copper)"/><circle cy="-6.3" r="3.4" fill="var(--mp-lantern)" opacity=".22"/><circle cy="-6.3" r="1.8" fill="var(--mp-lantern)"/></g>`;
    })
    .join('');
  return `<g class="mp-walk">
    <path d="${skirt}" fill="${sideFill}" stroke="var(--mp-wall-line)" stroke-width=".6"/>
    <path d="${outer}" fill="var(--mp-copper)" stroke="var(--mp-wall-line)" stroke-width=".7"/>
    <path d="${inner}" fill="var(--mp-paving)"/>
    <path d="M${cx1},${cy1}L${cx2},${cy2}" stroke="var(--spa-gold)" stroke-width="1.3" opacity=".32"/>
    <path d="${joints}" stroke="var(--mp-copper)" stroke-width="1" opacity=".74"/>
    ${bollards}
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

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i],
      [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function ptSegDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax,
    dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (!len2) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function scenery(map) {
  const polys = ISLAND_LOOPS[map.id].map(([a, b]) =>
    map.tiles.slice(a, b + 1).map((t) => [t.x * X, t.y * Y])
  );
  const tilePts = map.tiles.map((t) => [t.x * X, t.y * Y - 4]);
  const plazaCenters = map.tiles
    .filter((t) => t.plaza)
    .map((t) => [t.plaza.x * X, t.plaza.y * Y]);
  const plazaCells = map.tiles.flatMap((t) =>
    t.plaza ? t.plaza.cells.map((c) => [c.x * X, c.y * Y]) : []
  );
  const segs = [];
  for (const t of map.tiles) {
    const [ax, ay] = xy(t);
    for (const i of t.links) {
      if (i > t.id) {
        const [bx, by] = xy(map.tiles[i]);
        segs.push([ax, ay, bx, by]);
      }
    }
    if (t.plaza) {
      const [bx, by] = xy(t.plaza.gate);
      segs.push([ax, ay, bx, by]);
    }
  }
  const onIsland = (sx, sy) => polys.some((poly) => pointInPoly(sx, sy, poly));
  const clearOfBoard = (sx, sy, txR, tyR, segR) => {
    for (const [px, py] of plazaCenters) {
      if (Math.hypot((sx - px) / (txR + 62), (sy - py) / (tyR + 32)) < 1) return false;
    }
    for (const [cx, cy] of plazaCells) {
      if (Math.hypot((sx - cx) / txR, (sy - cy) / tyR) < 1) return false;
    }
    for (const [tx, ty] of tilePts) {
      if (Math.hypot((sx - tx) / txR, (sy - ty) / tyR) < 1) return false;
    }
    for (const [ax, ay, bx, by] of segs) {
      if (ptSegDist(sx, sy, ax, ay, bx, by) < segR) return false;
    }
    return true;
  };
  const placed = [];
  const clearOfProps = (sx, sy, rx, ry) =>
    placed.every((p) => Math.hypot((sx - p.x) / (rx + p.rx), (sy - p.y) / (ry + p.ry)) >= 1);
  const w = map.width * X,
    h = map.height * Y;
  const hash = (a, b, s = 0) => (((a * 73856093) ^ (b * 19349663) ^ (s * 83492791)) >>> 0);
  const addProp = (x, y, rx, ry, svg) => placed.push({ x, y, rx, ry, svg });

  for (let row = 0, sy = 90; sy < h - 70; row++, sy += 66) {
    for (let col = 0, sx = 90 + (row % 2) * 48; sx < w - 70; col++, sx += 96) {
      const k = hash(col, row, 1);
      const px = Math.round(sx + ((k % 15) - 7) * 2.2);
      const py = Math.round(sy + (((k >>> 4) % 13) - 6) * 1.8);
      if (!onIsland(px, py)) continue;
      if (!clearOfBoard(px, py, 74, 46, 36) || !clearOfProps(px, py, 48, 30)) continue;
      const kind = k % 4;
      if (kind === 0 || kind === 1) {
        addProp(
          px,
          py,
          48,
          30,
          `<g transform="translate(${px} ${py})">
            <ellipse cx="2" cy="14" rx="48" ry="18" fill="var(--mp-meadow)" opacity=".82"/>
            <path d="M-42 13Q-22-18 -14-24Q-4-10 14 13Z" fill="var(--mp-hill-l)"/>
            <path d="M-14-24Q-4-10 14 13L-2 13Q-9-2 -14-24Z" fill="var(--mp-hill-r)"/>
            <path d="M-14-24Q-20-15 -26-8L-15-12L-8-7Q-11-16 -14-24Z" fill="var(--mp-hill-cap)" opacity=".58"/>
            <path d="M-10 16Q12-13 21-19Q33-4 46 16Z" fill="var(--mp-hill-l)"/>
            <path d="M21-19Q33-4 46 16L27 16Q23 0 21-19Z" fill="var(--mp-hill-r)"/>
            <path d="M21-19Q14-10 10-4L20-9L27-5Q23-13 21-19Z" fill="var(--mp-hill-cap)" opacity=".6"/>
            <g transform="translate(-25 14)"><path d="M-5 2 0-9 5 2Z" fill="var(--mp-tree-d)"/><path d="M-3.5-3 0-12 3.5-3Z" fill="var(--mp-tree-l)"/></g>
            <g transform="translate(3 17)"><circle cx="-3.5" cy="-2" r="4.8" fill="var(--mp-tree-d)"/><circle cx="3" cy="-1.5" r="4.2" fill="var(--mp-tree-d)"/><circle cy="-5.2" r="4.8" fill="var(--mp-tree-l)"/></g>
            <g transform="translate(32 16)"><path d="M-4.5 2 0-8 4.5 2Z" fill="var(--mp-tree-d)"/><path d="M-3-2.5 0-10.5 3-2.5Z" fill="var(--mp-tree-l)"/></g>
          </g>`
        );
      } else if (kind === 2) {
        addProp(
          px,
          py,
          46,
          28,
          `<g transform="translate(${px} ${py})">
            <ellipse cx="0" cy="4" rx="46" ry="20" fill="var(--mp-pond-rim)" opacity=".78"/>
            <path d="M-36 3C-38-10 -14-15 10-12C28-9 39-1 33 9C26 17 -6 18 -25 13C-33 10 -35 7 -36 3Z" fill="var(--mp-pond-deep)"/>
            <path d="M-31 2C-32-6 -12-10 8-8C22-6 31 0 26 7C20 13 -5 14 -21 10Z" fill="var(--mp-pond)"/>
            <path d="M-18 1q7-2.5 14 0t13 0M-8 6q6-2 12 0" fill="none" stroke="#d8f0fb" stroke-width="1.1" stroke-linecap="round" opacity=".55"/>
            <path d="M-4 7Q4 0 12 7" fill="none" stroke="var(--mp-wall-l)" stroke-width="2.2" stroke-linecap="round"/>
            <path d="M-4 8Q4 2 12 8" fill="none" stroke="var(--mp-copper)" stroke-width=".8"/>
            <g transform="translate(22 -7)">
              <path d="M-4.5 2H4.5V7.5H-4.5Z" fill="var(--mp-wall-r)"/>
              <path d="M-8 2 0-5.5 8 2Z" fill="var(--mp-roof-muted)" stroke="var(--mp-wall-line)" stroke-width=".6"/>
              <circle cy="-6" r="1.2" fill="var(--spa-gold)"/>
            </g>
            <circle cx="-27" cy="-6" r="6.5" fill="var(--mp-tree-d)"/>
            <circle cx="-29" cy="-8" r="4.8" fill="var(--mp-tree-l)"/>
            <circle cx="-17" cy="-10" r="5" fill="var(--mp-tree-l)"/>
            <circle cx="28" cy="7" r="5" fill="var(--mp-tree-d)"/>
            <circle cx="26" cy="5" r="3.6" fill="var(--mp-tree-l)"/>
          </g>`
        );
      } else {
        addProp(
          px,
          py,
          44,
          28,
          `<g transform="translate(${px} ${py})">
            <ellipse cx="0" cy="6" rx="44" ry="18" fill="var(--mp-meadow)" opacity=".82"/>
            <g transform="translate(-14 -2)">
              <path d="M-10 0 0 5V12L-10 7Z" fill="var(--mp-wall-l)" stroke="var(--mp-wall-line)" stroke-width=".5"/>
              <path d="M10 0 0 5V12L10 7Z" fill="var(--mp-wall-r)" stroke="var(--mp-wall-line)" stroke-width=".5"/>
              <path d="M-12 0 0-7.5 12 0 0 5.5Z" fill="var(--mp-roof-muted)" stroke="var(--mp-wall-line)" stroke-width=".5"/>
              <path d="M-6.5 4.5 -3.5 6V8.6L-6.5 7.1Z" fill="var(--mp-win)"/>
            </g>
            <g transform="translate(13 3)">
              <path d="M-9 0 0 4.5V10.5L-9 6Z" fill="var(--mp-wall-l)" stroke="var(--mp-wall-line)" stroke-width=".5"/>
              <path d="M9 0 0 4.5V10.5L9 6Z" fill="var(--mp-wall-r)" stroke="var(--mp-wall-line)" stroke-width=".5"/>
              <path d="M-11 0 0-6.5 11 0 0 4.8Z" fill="var(--mp-hill-l)" stroke="var(--mp-wall-line)" stroke-width=".5"/>
              <path d="M3 5 6 3.5V6L3 7.5Z" fill="var(--mp-win)"/>
            </g>
            <g transform="translate(3 -11)">
              <path d="M-7 0 0 3.5V8.5L-7 5Z" fill="var(--mp-wall-l)" stroke="var(--mp-wall-line)" stroke-width=".45"/>
              <path d="M7 0 0 3.5V8.5L7 5Z" fill="var(--mp-wall-r)" stroke="var(--mp-wall-line)" stroke-width=".45"/>
              <path d="M-8.5 0 0-5.2 8.5 0 0 3.8Z" fill="var(--mp-roof-muted)" stroke="var(--mp-wall-line)" stroke-width=".45"/>
            </g>
            <circle cx="-27" cy="5" r="5.8" fill="var(--mp-tree-d)"/>
            <circle cx="-28" cy="3" r="4.3" fill="var(--mp-tree-l)"/>
            <circle cx="27" cy="-3" r="5.8" fill="var(--mp-tree-d)"/>
            <circle cx="26" cy="-5" r="4.3" fill="var(--mp-tree-l)"/>
            <circle cx="-4" cy="13" r="4.2" fill="var(--mp-tree-l)"/>
          </g>`
        );
      }
    }
  }

  for (let row = 0, sy = 64; sy < h - 54; row++, sy += 46) {
    for (let col = 0, sx = 64 + (row % 2) * 34; sx < w - 54; col++, sx += 68) {
      const k = hash(col, row, 2);
      const px = Math.round(sx + ((k % 11) - 5) * 2.2);
      const py = Math.round(sy + (((k >>> 4) % 9) - 4) * 1.8);
      if (!onIsland(px, py)) continue;
      if (!clearOfBoard(px, py, 56, 35, 26) || !clearOfProps(px, py, 30, 20)) continue;
      const kind = k % 5;
      if (kind === 0) {
        addProp(
          px,
          py,
          28,
          19,
          `<g transform="translate(${px} ${py})">
            <ellipse cx="0" cy="8" rx="30" ry="13" fill="var(--mp-meadow)" opacity=".78"/>
            <path d="M-26 8 -8-14 10 8Z" fill="var(--mp-hill-l)"/>
            <path d="M-8-14 10 8 0 8Z" fill="var(--mp-hill-r)"/>
            <path d="M-2 10 13-9 29 10Z" fill="var(--mp-hill-l)"/>
            <path d="M13-9 29 10 19 10Z" fill="var(--mp-hill-r)"/>
            <path d="M-19 10 -14 0 -9 10Z" fill="var(--mp-tree-l)"/>
          </g>`
        );
      } else if (kind === 1 || kind === 2) {
        addProp(
          px,
          py,
          26,
          18,
          `<g transform="translate(${px} ${py})">
            <ellipse cx="0" cy="7" rx="26" ry="11" fill="var(--mp-meadow)" opacity=".82"/>
            <g transform="translate(-12 3)"><path d="M0-13 7.5 0H-7.5Z" fill="var(--mp-tree-d)"/><path d="M0-18 5.5-7H-5.5Z" fill="var(--mp-tree-l)"/></g>
            <g transform="translate(11 4)"><path d="M0-11 6.5 1H-6.5Z" fill="var(--mp-tree-d)"/><path d="M0-16 5-6H-5Z" fill="var(--mp-tree-l)"/></g>
            <g transform="translate(0 -2)"><path d="M0-15 8.5 0H-8.5Z" fill="var(--mp-tree-d)"/><path d="M0-21 6.5-8H-6.5Z" fill="var(--mp-tree-l)"/></g>
            <circle cx="17" cy="7" r="4" fill="var(--mp-tree-d)"/>
          </g>`
        );
      } else if (kind === 3) {
        addProp(
          px,
          py,
          26,
          17,
          `<g transform="translate(${px} ${py})">
            <ellipse cx="0" cy="2" rx="27" ry="12" fill="var(--mp-meadow)" opacity=".75"/>
            <ellipse rx="21" ry="9.5" fill="var(--mp-pond)" stroke="var(--mp-hill-r)" stroke-width="1.3"/>
            <path d="M-9-1q4.5-2.5 9 0t9 0" fill="none" stroke="#d8f0fb" stroke-width="1.1" stroke-linecap="round" opacity=".5"/>
            <circle cx="-17" cy="-6" r="5" fill="var(--mp-tree-l)"/>
            <circle cx="16" cy="-5" r="4.5" fill="var(--mp-tree-d)"/>
          </g>`
        );
      } else {
        addProp(
          px,
          py,
          25,
          17,
          `<g transform="translate(${px} ${py})">
            <ellipse cx="0" cy="6" rx="26" ry="11" fill="var(--mp-meadow)" opacity=".8"/>
            <path d="M-11 0 -2 4.5V10L-11 5.5Z" fill="var(--mp-wall-l)"/>
            <path d="M7 0 -2 4.5V10L7 5.5Z" fill="var(--mp-wall-r)"/>
            <path d="M-13 0 -2-6.5 9 0 -2 5Z" fill="var(--mp-roof-muted)"/>
            <circle cx="14" cy="2" r="5.5" fill="var(--mp-tree-d)"/>
            <circle cx="13" cy="0" r="4" fill="var(--mp-tree-l)"/>
            <circle cx="-17" cy="5" r="4.5" fill="var(--mp-tree-l)"/>
          </g>`
        );
      }
    }
  }

  for (let row = 0, sy = 50; sy < h - 42; row++, sy += 34) {
    for (let col = 0, sx = 50 + (row % 2) * 26; sx < w - 42; col++, sx += 52) {
      const k = hash(col, row, 3);
      const px = Math.round(sx + ((k % 9) - 4) * 1.8);
      const py = Math.round(sy + (((k >>> 4) % 7) - 3) * 1.6);
      if (!onIsland(px, py)) continue;
      if (!clearOfBoard(px, py, 48, 29, 20) || !clearOfProps(px, py, 18, 12)) continue;
      const kind = k % 3;
      if (kind === 0) {
        addProp(
          px,
          py,
          17,
          11,
          `<g transform="translate(${px} ${py})">
            <ellipse cx="0" cy="4" rx="16" ry="7" fill="var(--mp-meadow)" opacity=".85"/>
            <path d="M-5 3 0-9 5 3Z" fill="var(--mp-tree-d)"/>
            <path d="M-4-2 0-12 4-2Z" fill="var(--mp-tree-l)"/>
            <circle cx="8" cy="2" r="4" fill="var(--mp-tree-l)"/>
            <circle cx="-8" cy="4" r="3.5" fill="var(--mp-tree-d)"/>
          </g>`
        );
      } else if (kind === 1) {
        addProp(
          px,
          py,
          16,
          11,
          `<g transform="translate(${px} ${py})">
            <ellipse cx="0" cy="3" rx="17" ry="7.5" fill="var(--mp-meadow)" opacity=".8"/>
            <circle cx="-4" cy="-1" r="5.5" fill="var(--mp-tree-d)"/>
            <circle cx="-5" cy="-3" r="4" fill="var(--mp-tree-l)"/>
            <circle cx="6" cy="1" r="4.5" fill="var(--mp-tree-l)"/>
          </g>`
        );
      } else {
        addProp(
          px,
          py,
          16,
          11,
          `<g transform="translate(${px} ${py})">
            <ellipse cx="0" cy="4" rx="17" ry="7" fill="var(--mp-meadow)" opacity=".78"/>
            <path d="M-13 4 -2-6 9 4Z" fill="var(--mp-hill-l)"/>
            <path d="M-2-6 9 4 3 4Z" fill="var(--mp-hill-r)"/>
            <circle cx="10" cy="2" r="3.5" fill="var(--mp-tree-l)"/>
          </g>`
        );
      }
    }
  }

  for (let row = 0, sy = 90; sy < h - 70; row++, sy += 110) {
    for (let col = 0, sx = 90 + (row % 2) * 80; sx < w - 70; col++, sx += 160) {
      const k = hash(col, row, 4);
      if (k % 3 !== 0) continue;
      const px = Math.round(sx + ((k % 13) - 6) * 4);
      const py = Math.round(sy + (((k >>> 4) % 11) - 5) * 3);
      if (onIsland(px, py)) continue;
      if (!clearOfBoard(px, py, 108, 66, 60)) continue;
      if (k % 9 === 0) {
        addProp(
          px,
          py,
          30,
          18,
          `<g transform="translate(${px} ${py}) scale(.72)" opacity=".58"><path d="M-14 0h28l-5 6h-18Z" fill="var(--spa-gold)"/><path d="M-1-20V-2h-11Z" fill="var(--mp-wall-l)"/><path d="M2-16V-2h10Z" fill="var(--spa-bar-clean)"/><path d="M-18 9h28" stroke="var(--spa-bar-clean)" stroke-width="1.4" stroke-linecap="round" opacity=".5"/></g>`
        );
      } else {
        addProp(
          px,
          py,
          26,
          14,
          `<g transform="translate(${px} ${py})" opacity=".35"><path d="M-18 0q6-3 12 0t12 0t12 0M-10 7q5-2.5 10 0t10 0" fill="none" stroke="var(--spa-bar-clean)" stroke-width="1.5" stroke-linecap="round"/></g>`
        );
      }
    }
  }

  placed.sort((a, b) => a.y - b.y);
  return `<g class="mp-scenery" pointer-events="none">${placed.map((p) => p.svg).join('')}</g>`;
}

export function landmass(map) {
  const coasts = ISLAND_LOOPS[map.id]
    .map(([a, b]) => {
      const points = map.tiles.slice(a, b + 1).map((t) => [t.x, t.y]);
      return `<path d="M${points.join('L')}Z"/>`;
    })
    .join('');
  const extensions = map.tiles
    .filter((t) => t.plaza)
    .map(
      ({ id, plaza }) =>
        `<path class="mp-shore" data-estate="${id}" d="M${plaza.cells.map((c) => [c.x, c.y]).join('L')}Z"/>`
    )
    .join('');
  const extensionsPlain = map.tiles
    .filter((t) => t.plaza)
    .map(({ plaza }) => `<path class="mp-shore" d="M${plaza.cells.map((c) => [c.x, c.y]).join('L')}Z"/>`)
    .join('');
  const coast = (y, fill, sw = 1.9, extra = '', tagged = true) =>
    `<g transform="translate(0 ${y}) scale(${X} ${Y})" fill="${fill}" stroke="${fill}" stroke-width="${sw}" stroke-linejoin="round"${extra}>${coasts}${tagged ? extensions : extensionsPlain}</g>`;
  const foamRing = `<g transform="translate(0 5) scale(${X} ${Y})" fill="none" stroke="var(--mp-sea-foam)" stroke-width="3.4" stroke-linejoin="round" stroke-dasharray=".48 .36">${coasts}${extensionsPlain}</g>`;
  const rivers =
    map.id === 'china'
      ? `<svg viewBox="0 0 680 328" width="100%" height="100%" preserveAspectRatio="none"><path d="M226 146 Q290 132 346 112 Q392 108 424 140 Q472 146 526 130M218 196 Q288 214 358 202 Q434 196 554 176" fill="none" stroke="var(--mp-river)" stroke-width="1.3" stroke-linecap="round"/></svg>`
      : '';
  return `<g class="mp-landmass">${coast(6, 'var(--mp-sea-shallow)', 4.2, ' opacity=".58"', false)}${foamRing}${coast(10, 'var(--mp-land-edge)', 2.1, ' opacity=".92"', true)}${coast(0, 'var(--mp-land)', 1.9, '', true)}${rivers}</g>`;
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
            return `<path d="M${x} ${y} Q${(x + a) / 2 + 65} ${(y + b) / 2 - 75} ${a} ${b}" fill="none" stroke="${t.kind === 'port' ? 'var(--spa-bar-clean)' : 'var(--spa-gold)'}" stroke-width="1.6" stroke-dasharray="5 7" opacity=".34"/>`;
          const d = `M${x} ${y}L${a} ${b}`;
          return `<g class="mp-road" data-link="${t.id}-${i}">
            <path d="${d}" transform="translate(0 3)" stroke="#000" stroke-width="11.5" opacity=".24"/>
            <path d="${d}" stroke="var(--mp-copper)" stroke-width="11"/>
            <path d="${d}" stroke="var(--mp-paving)" stroke-width="7.8"/>
            <path d="${d}" stroke="var(--spa-gold)" stroke-width="1.4" stroke-dasharray="5 5" opacity=".36"/>
          </g>`;
        })
        .join('')
    )
    .join('');
}

function hasBuilding(s, t) {
  if (t.plaza) return false;
  if (t.kind === 'land') return (s.plots[t.id]?.level || 0) > 0;
  return ['shop', 'bank', 'hospital', 'jail', 'airport', 'port', 'magic'].includes(t.kind);
}

function position(s, p) {
  const group = s.players.filter((q) => !q.out && q.pos === p.pos);
  const t = maps[s.map].tiles[p.pos];
  const [x, y] = xy(t);
  if (group.length === 1 && hasBuilding(s, t)) return [x - 16, y + 6];
  const slots = [[], [0], [-18, 18], [0, -34, 34], [-16, 16, -46, 46]];
  const dx = slots[group.length][group.indexOf(p)] || 0;
  return [x + dx, y - 5 - Math.abs(dx) * 0.08];
}

function dots(s) {
  return s.players
    .filter((p) => !p.out)
    .map((p) => {
      const [x, y] = xy(maps[s.map].tiles[p.pos]);
      return `<circle cx="${x}" cy="${y - 5}" r="33" fill="${seat(p.id)}" stroke="var(--spa-gold)" stroke-width="6"/>`;
    })
    .join('');
}

function readPalette(stage) {
  const root = stage.closest('.spa-mp') || stage;
  const cs = getComputedStyle(root);
  const map = {};
  for (const k of THEME_VARS) map[k] = cs.getPropertyValue(k).trim();
  const cssVars = THEME_VARS.map((k) => `${k}:${map[k]};`).join('');
  return {
    map,
    sig: THEME_VARS.map((k) => map[k]).join('|'),
    style: `<style>svg{font-family:system-ui,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:11px;font-weight:800;text-anchor:middle;${cssVars}}[style*="--mp-color"]{--mp-bright:color-mix(in srgb,var(--mp-color,${map['--spa-seat-0'] || '#4c7ba3'}) 86%,#f8f2e6);--mp-dark:color-mix(in srgb,var(--mp-color,${map['--spa-seat-0'] || '#4c7ba3'}) 64%,#1b1613)}.mp-street{paint-order:stroke;stroke:var(--mp-top);stroke-width:2.5px;stroke-linejoin:round}.mp-gate text{font-size:10px;font-weight:800}.mp-plaque text{font-size:12px;font-weight:800}.mp-aura{opacity:.85}</style>`,
  };
}

function bakeSvg(markup, viewBox, cw, ch, style) {
  return new Promise((resolve) => {
    const raw = `<svg xmlns="http://www.w3.org/2000/svg" width="${cw}" height="${ch}" viewBox="${viewBox}">${style}${markup}</svg>`;
    const blob = new Blob([raw], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const off = document.createElement('canvas');
      off.width = cw;
      off.height = ch;
      const octx = off.getContext('2d');
      octx.drawImage(img, 0, 0, cw, ch);
      URL.revokeObjectURL(url);
      resolve(off);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

export function createMap(stage, s, opts = {}) {
  const map = maps[s.map],
    w = Math.ceil(map.width * X),
    h = Math.ceil(map.height * Y);
  const view = stage.querySelector('.mp-view'),
    mini = stage.querySelector('.mp-mini'),
    edges = stage.querySelector('.mp-edges'),
    toolsEl = stage.querySelector('.mp-tools');
  const canvas = document.createElement('canvas');
  canvas.className = 'mp-canvas';
  canvas.setAttribute('aria-label', map.name + '棋盘');
  view.replaceChildren(canvas);
  edges.innerHTML = edgeButtons(s);
  const ctx = canvas.getContext('2d');

  const estates = map.tiles.filter((t) => t.plaza);
  const objects = [
    ...map.tiles.map((t) => ({ t, point: t, action: 'tile' })),
    ...estates.map((t) => ({ t, point: t.plaza, action: 'plaza' })),
  ].sort((a, b) => a.point.y - b.point.y);
  const hitObjects = objects.slice().reverse();

  // High-resolution 2-chunk horizontal split (2.2x crispness across all 3 maps, every
  // chunk strictly <= 3550x3400px < 4096px GPU limit, fast bake + 1-2 GPU blits/frame).
  const cols = 2,
    rows = 1;
  const chunkW = w / cols,
    chunkH = h;
  const bakeScale = 2.2;
  const cw = Math.round(chunkW * bakeScale),
    ch = Math.round(chunkH * bakeScale);
  const chunks = [
    { x: 0, y: 0, w: chunkW, h: chunkH },
    { x: chunkW, y: 0, w: chunkW, h: chunkH },
  ];

  const terrainMarkup = `${landmass(map)}${scenery(map)}${
    map.id === 'taiwan'
      ? `<g transform="translate(${17 * X + 88} ${5 * Y - 99})" opacity=".76">
      <path d="M-17 0h34l-6 7h-22Z" fill="var(--spa-gold)"/>
      <path d="M-1-27V-3h-14Z" fill="var(--mp-wall-l)"/><path d="M2-21V-3h12Z" fill="var(--spa-bar-clean)"/>
      <path d="M-26 11h38m-21 5h27" stroke="var(--spa-bar-clean)" stroke-linecap="round" opacity=".55"/>
      <path d="M30-33q5-2 8 3 3-5 8-3m9 10q4-2 7 2 2-4 6-2" stroke="var(--spa-muted)" stroke-width="1.6" stroke-linecap="round" fill="none"/>
    </g>`
      : ''
  }${roads(map)}${estates.map(walkway).join('')}`;

  mini.setAttribute('viewBox', `0 0 ${w} ${h}`);
  mini.innerHTML = `${landmass(map)}${roads(map)}${map.tiles.map((t) => `<circle cx="${t.x * X}" cy="${t.y * Y}" r="15" fill="var(--spa-muted)"/>`).join('')}<g></g><rect stroke="var(--spa-gold)" stroke-width="9" fill="none"/>`;
  const miniDots = mini.lastElementChild.previousElementSibling,
    box = mini.lastElementChild;

  let palette = readPalette(stage);
  let terrainChunks = null,
    tileChunks = null,
    pawnSprites = [];
  let bakeGen = 0,
    tilesGen = 0,
    destroyed = false;

  let viewW = 0,
    viewH = 0,
    dpr = 1;
  let transform = zoomIdentity;
  let current = s,
    previous = null,
    ready = false,
    selected = null,
    follow = true,
    overview = false,
    drag = false,
    dragOrigin = null;

  let hop = null;
  let glide = null;
  let pings = [];
  let effects = [];
  let floats = [];
  let rafId = 0,
    layoutFrame = 0,
    lastAuxSync = 0;

  const fit = () => {
    if (!viewW || !viewH) return 0.25;
    return Math.min(viewW / (map.id === 'china' ? w * 0.92 : w), viewH / h);
  };
  const centerTransform = (wx, wy, k) =>
    zoomIdentity.translate(viewW / 2 - wx * k, viewH / 2 - wy * k).scale(k);
  const worldCenter = () => [(viewW / 2 - transform.x) / transform.k, (viewH / 2 - transform.y) / transform.k];

  const sel = select(canvas);
  const zoomBehavior = zoom()
    .scaleExtent([0.15, 2.2])
    .on('start', (ev) => {
      if (!ev.sourceEvent) return;
      glide = null;
      drag = false;
      const se = ev.sourceEvent.touches?.[0] || ev.sourceEvent;
      dragOrigin = se ? [se.clientX, se.clientY] : null;
    })
    .on('zoom', (ev) => {
      if (!ev.sourceEvent) return;
      const se = ev.sourceEvent.touches?.[0] || ev.sourceEvent;
      if (dragOrigin && se && Math.hypot(se.clientX - dragOrigin[0], se.clientY - dragOrigin[1]) > 5) {
        drag = true;
      }
      if (ev.sourceEvent.type === 'wheel' || ev.sourceEvent.touches?.length >= 2) drag = true;
      if (drag) {
        selected = null;
        follow = false;
        overview = false;
      }
      transform = ev.transform;
      syncAux(true);
      scheduleDraw();
    })
    .on('end', () => {
      dragOrigin = null;
      syncAux(true);
    });

  sel.call(zoomBehavior).on('dblclick.zoom', null);

  function syncD3() {
    canvas.__zoom = transform;
  }

  function syncAux(force = false) {
    if (!viewW || !viewH) return;
    const now = performance.now();
    if (!force && now - lastAuxSync < 80) return;
    lastAuxSync = now;
    const { x, y, k } = transform;
    box.setAttribute('x', -x / k);
    box.setAttribute('y', -y / k);
    box.setAttribute('width', viewW / k);
    box.setAttribute('height', viewH / k);
    if (k < 0.42) {
      for (const btn of edges.children) btn.hidden = true;
      return;
    }
    // Zero DOM layout reads during animation: derive top-left god pill height purely from game state!
    const hasGodPill = current.players.some((p) => !p.out && p.god);
    const topLeftInset = hasGodPill ? 124 : 89;
    positionEdges(
      edges.children,
      current,
      (p) => {
        const [a, b] = position(current, p);
        return [a * k + x - viewW / 2, (b - 22) * k + y - viewH / 2];
      },
      viewW,
      viewH,
      topLeftInset
    );
  }

  function bakeChunks(markup, pal) {
    return Promise.all(
      chunks.map((c) => bakeSvg(markup, `${c.x} ${c.y} ${c.w} ${c.h}`, cw, ch, pal.style))
    );
  }

  function bakeStatic(forceAll = false) {
    const pal = readPalette(stage);
    if (!forceAll && pal.sig === palette.sig && terrainChunks && pawnSprites.length === s.players.length)
      return;
    palette = pal;
    const gen = ++bakeGen;
    bakeChunks(terrainMarkup, pal).then((list) => {
      if (destroyed || gen !== bakeGen || !list.every(Boolean)) return;
      terrainChunks = list;
      scheduleDraw();
    });
    // Generous viewBox (-34 -68 68 88) baked at 3x (204x264) prevents any top-edge name clipping and stays crisp on zoom.
    Promise.all(
      s.players.map((p) => bakeSvg(pawn(p), '-34 -68 68 88', 204, 264, pal.style))
    ).then((sprites) => {
      if (destroyed || gen !== bakeGen) return;
      pawnSprites = sprites;
      scheduleDraw();
    });
    bakeTiles(current, pal);
  }

  function bakeTiles(state, pal = palette) {
    const gen = ++tilesGen;
    Promise.all(
      chunks.map((c) => {
        const minX = c.x - 150,
          maxX = c.x + c.w + 150;
        const markup = objects
          .filter(({ point }) => {
            const px = point.x * X;
            return px >= minX && px <= maxX;
          })
          .map(
            ({ t, point, action }) =>
              `<g transform="translate(${xy(point)})">${action === 'plaza' ? plazaArt(state, t) : tileArt(state, t)}</g>`
          )
          .join('');
        return bakeSvg(markup, `${c.x} ${c.y} ${c.w} ${c.h}`, cw, ch, pal.style);
      })
    ).then((list) => {
      if (destroyed || gen !== tilesGen || !list.every(Boolean)) return;
      tileChunks = list;
      scheduleDraw();
    });
  }

  function resolveVar(pal, token) {
    if (!token) return '#d4af6a';
    if (token.startsWith('var(')) return pal[token.slice(4, -1)] || '#d4af6a';
    return token;
  }

  function isLightTheme(pal) {
    const bg = (pal['--spa-surface'] || '').trim().toLowerCase();
    return bg.startsWith('#f') || bg.startsWith('#e') || bg.startsWith('rgb(2');
  }

  function drawLabels(minWX, minWY, maxWX, maxWY) {
    const pal = palette.map;
    const light = isLightTheme(pal);
    const pillBg = light ? 'rgba(255, 251, 243, 0.94)' : 'rgba(22, 19, 17, 0.90)';
    const textCol = pal['--spa-text'] || (light ? '#2d241c' : '#f3eadb');
    const goldCol = pal['--spa-gold'] || (light ? '#9c6a1f' : '#e6c373');
    const warnCol = pal['--spa-warn'] || '#e6a84c';
    const fontFamily = "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // 1. Regular tiles & gate tiles (clean visual subtraction: single-line default, toll only on rival/abnormal lots)
    for (const t of map.tiles) {
      const [tx, ty] = xy(t);
      if (tx < minWX - 90 || tx > maxWX + 90 || ty < minWY - 70 || ty > maxWY + 70) continue;
      const lot = current.plots[t.id];
      const accent = resolveVar(pal, tileAccent(current, t));
      const spirit = current.spirits[t.id];
      const trap = current.traps[t.id];
      const key = (lot?.type || t.kind) === 'land' ? 'land' + (lot?.level || 0) : lot?.type || t.kind;

      if (t.plaza) {
        const wBox = 36,
          hBox = 14.5;
        ctx.fillStyle = pillBg;
        ctx.strokeStyle = light ? 'rgba(154, 112, 46, 0.45)' : 'rgba(226, 190, 118, 0.42)';
        ctx.lineWidth = 0.95;
        ctx.beginPath();
        ctx.roundRect(tx - wBox / 2, ty + 3, wBox, hBox, 4.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = goldCol;
        ctx.font = `800 8.5px ${fontFamily}`;
        ctx.fillText('入口', tx, ty + 10.4);
      } else {
        const title = lot?.chain ? '连锁店' : place(t);
        const toll = lot ? rent(current, t) : 0;
        const sub = lot
          ? lot.loan
            ? '已抵押'
            : lot.closed
              ? '查封' + lot.closed + '天'
              : lot.owner !== 0 && toll > 0
                ? '路费 ' + toll
                : ''
          : '';
        ctx.font = `800 9px ${fontFamily}`;
        const w1 = ctx.measureText(title).width;
        ctx.font = `700 8px ${fontFamily}`;
        const w2 = sub ? ctx.measureText(sub).width : 0;
        const wBox = Math.max(38, Math.ceil(Math.max(w1, w2)) + 10);
        const hBox = sub ? 20.5 : 14.5;
        const bx = tx - wBox / 2,
          by = ty + (sub ? 3.5 : 5);
        ctx.fillStyle = pillBg;
        ctx.strokeStyle = light ? 'rgba(154, 112, 46, 0.34)' : 'rgba(226, 190, 118, 0.24)';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.roundRect(bx, by, wBox, hBox, 4.5);
        ctx.fill();
        ctx.stroke();
        if (lot) {
          ctx.beginPath();
          ctx.moveTo(bx + 7, by + 0.6);
          ctx.lineTo(bx + wBox - 7, by + 0.6);
          ctx.strokeStyle = accent;
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          ctx.stroke();
        }
        ctx.fillStyle = textCol;
        ctx.font = `800 9px ${fontFamily}`;
        ctx.fillText(title, tx, sub ? by + 6.8 : by + 7.5);
        if (sub) {
          ctx.fillStyle = lot.loan || lot.closed ? warnCol : goldCol;
          ctx.font = `700 8px ${fontFamily}`;
          ctx.fillText(sub, tx, by + 15.6);
        }
      }

      if (spirit) {
        const evil = badGod(spirit);
        const short = spirit.replace(/^[大小]/, '').slice(0, 1);
        const oy = ty + (t.plaza ? -22 : key === 'land0' ? -18 : key === 'land5' ? -56 : -42);
        // Unmistakable glowing god/demon emblem medallion so players spot spirits at a glance
        ctx.save();
        ctx.beginPath();
        ctx.arc(tx, oy, 15.5, 0, Math.PI * 2);
        ctx.fillStyle = evil ? 'rgba(235, 78, 96, 0.24)' : 'rgba(246, 206, 102, 0.28)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(tx, oy, 11, 0, Math.PI * 2);
        ctx.fillStyle = evil ? '#5a1e28' : '#4a3612';
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = evil ? '#ff7c8d' : '#ffe082';
        ctx.stroke();
        ctx.fillStyle = evil ? '#ffd6db' : '#fff0b8';
        ctx.font = `900 11px ${fontFamily}`;
        ctx.fillText(short, tx, oy + 0.5);
        // Crisp compact name tag directly below the glowing orb
        ctx.font = `800 8.2px ${fontFamily}`;
        const nw = Math.max(30, Math.ceil(ctx.measureText(spirit).width) + 8);
        ctx.fillStyle = evil ? 'rgba(84, 24, 34, 0.94)' : 'rgba(56, 41, 14, 0.94)';
        ctx.strokeStyle = evil ? '#ff7c8d' : '#f2ca6b';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(tx - nw / 2, oy + 9.5, nw, 12.5, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = evil ? '#ffdce0' : '#ffedb5';
        ctx.fillText(spirit, tx, oy + 15.8);
        ctx.restore();
      } else if (trap) {
        const isMine = trap === '地雷';
        const oy = ty + (t.plaza ? -17 : key === 'land0' ? -11 : -38);
        ctx.font = `800 8.5px ${fontFamily}`;
        const mw = Math.max(32, Math.ceil(ctx.measureText(trap).width) + 10);
        ctx.fillStyle = isMine ? 'rgba(92, 24, 32, 0.94)' : 'rgba(72, 48, 16, 0.94)';
        ctx.strokeStyle = isMine ? '#ff7582' : '#f4be5e';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.roundRect(tx - mw / 2, oy - 7, mw, 14.5, 4.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isMine ? '#ffd8dc' : '#ffe8a8';
        ctx.fillText(trap, tx, oy + 0.4);
      }
    }

    // 2. 4-grid commercial plaza plaques (compact beveled architectural crest)
    for (const t of estates) {
      const [px, py] = xy(t.plaza);
      if (px < minWX - 150 || px > maxWX + 150 || py < minWY - 110 || py > maxWY + 110) continue;
      const lot = current.plots[t.id];
      const accent = lot ? resolveVar(pal, seat(lot.owner)) : goldCol;
      const title = lot ? sites[lot.type] + ' · Lv.' + lot.level : place(t) + ' · 大空地';
      const sub = !lot
        ? '地价 ' + value(current, t)
        : lot.loan
          ? '已抵押'
          : lot.closed
            ? '查封 ' + lot.closed + ' 天'
            : lot.type === 'park' || lot.type === 'lab'
              ? '免收费'
              : lot.type === 'gas'
                ? '油费 600/步'
                : '路费 ' + rent(current, t);
      ctx.font = `800 9.8px ${fontFamily}`;
      const w1 = ctx.measureText(title).width;
      ctx.font = `700 8.8px ${fontFamily}`;
      const w2 = ctx.measureText(sub).width;
      const wBox = Math.max(lot ? 78 : 98, Math.ceil(Math.max(w1, w2)) + 16);
      const hBox = 26;
      const by = py + (lot ? 20 : -36);
      ctx.fillStyle = pillBg;
      ctx.strokeStyle = light ? 'rgba(154, 112, 46, 0.38)' : 'rgba(226, 190, 118, 0.32)';
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.roundRect(px - wBox / 2, by, wBox, hBox, 6.5);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(px - wBox / 2 + 12, by + 0.8);
      ctx.lineTo(px + wBox / 2 - 12, by + 0.8);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.fillStyle = textCol;
      ctx.font = `800 9.8px ${fontFamily}`;
      ctx.fillText(title, px, by + 8.8);
      ctx.fillStyle = lot?.loan || lot?.closed ? warnCol : goldCol;
      ctx.font = `700 8.8px ${fontFamily}`;
      ctx.fillText(sub, px, by + 19.2);
    }

    ctx.restore();
  }

  function drawGuide() {
    if (current.turn || current.phase !== 'ready') return;
    const pal = palette.map;
    const light = isLightTheme(pal);
    const tiles = map.tiles;
    const paths = routeGuide(current);
    const dirs = new Set(paths.map(({ from, to }) => from + ':' + to));
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = "800 10px system-ui, -apple-system, 'PingFang SC', sans-serif";
    for (const { from, to, step } of paths) {
      const [x, y] = xy(tiles[from]),
        [a, b] = xy(tiles[to]);
      const paired = dirs.has(to + ':' + from);
      const offset = paired ? 11 : 0;
      const angle = Math.atan2(b - y, a - x);
      const cx = (x + a) / 2 - offset * Math.sin(angle),
        cy = (y + b) / 2 + offset * Math.cos(angle);
      ctx.save();
      ctx.translate(cx, cy);

      // Sleek open champagne-gold directional chevron (1:1 mockup style, zero clunky stem)
      ctx.save();
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(11.2, -4.8);
      ctx.lineTo(17.2, 0);
      ctx.lineTo(11.2, 4.8);
      ctx.strokeStyle = light ? '#b57b24' : '#ebd08c';
      ctx.lineWidth = 2.1;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();

      // Dark-enamel & champagne-gold double-ring step medallion
      ctx.beginPath();
      ctx.arc(0, 1.2, 9.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, 9.0, 0, Math.PI * 2);
      ctx.fillStyle = light ? '#fffaf0' : '#201a15';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = light ? '#b57b24' : '#e4bf6f';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, 6.7, 0, Math.PI * 2);
      ctx.lineWidth = 0.65;
      ctx.strokeStyle = light ? 'rgba(181, 123, 36, 0.36)' : 'rgba(228, 191, 111, 0.38)';
      ctx.stroke();

      ctx.fillStyle = light ? '#6b4512' : '#f7dc98';
      ctx.fillText(String(step), 0, 0.4);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawOverview() {
    const pal = palette.map;
    // Colored player dots
    for (const p of current.players) {
      if (p.out) continue;
      const [px, py] = xy(map.tiles[p.pos]);
      ctx.beginPath();
      ctx.arc(px, py - 5, 33, 0, Math.PI * 2);
      ctx.fillStyle = pal[`--spa-seat-${p.id}`] || '#4c7ba3';
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle = pal['--spa-gold'] || '#e2bd73';
      ctx.stroke();
    }
    // Crisp meme region overview labels (refined vintage atlas gold styling)
    const [lw, lh] = map.id === 'china' ? [680, 328] : [330, 274];
    const fontSize = Math.round(w / 42);
    ctx.save();
    ctx.font = `800 ${fontSize}px system-ui, -apple-system, 'PingFang SC', sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(7, fontSize * 0.34);
    ctx.strokeStyle = isLightTheme(pal) ? 'rgba(255, 250, 240, 0.92)' : 'rgba(16, 18, 20, 0.92)';
    ctx.fillStyle = pal['--spa-gold'] || '#e2bd73';
    for (const [lx, ly, text] of labels[map.id]) {
      const px = (lx * w) / lw,
        py = (ly * h) / lh;
      ctx.strokeText(text, px, py);
      ctx.fillText(text, px, py);
    }
    ctx.restore();
  }

  function drawRoamers() {
    if (!current.roamers.length) return;
    const font = "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    const glyph = { 小偷: '偷', 强盗: '盗', 流氓: '氓', 间谍: '谍', 野狗: '犬' };
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const r of current.roamers) {
      const dog = r.kind === '野狗';
      const tile = map.tiles[r.pos], [tx, ty] = xy(tile);
      const nearby = current.roamers.filter((other) => other.pos === r.pos);
      const offset = current.spirits[r.pos] || current.traps[r.pos] ||
        current.players.some((p) => !p.out && p.pos === r.pos);
      const x = tx + (nearby.indexOf(r) * 2 - nearby.length + 1) * 16 + (offset ? 32 : 0);
      const y = ty - (tile.plaza ? 22 : tile.kind !== 'land' ? 42 : [18, 42, 42, 42, 42, 56][current.plots[r.pos]?.level || 0]);
      const fill = dog ? '#4d3216' : '#461f32', ring = dog ? '#f4a84d' : '#e87a98';
      const ink = dog ? '#ffedb5' : '#ffdce0';
      ctx.beginPath();
      ctx.arc(x, y, 16, 0, Math.PI * 2);
      ctx.fillStyle = ring + '44';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, 11, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = ring;
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.font = `900 11px ${font}`;
      ctx.fillText(glyph[r.kind], x, y);
      ctx.beginPath();
      ctx.roundRect(x - 15, y + 10, 30, 13, 4);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = `800 8px ${font}`;
      ctx.fillStyle = ink;
      ctx.fillText(r.kind, x, y + 16);
    }
    ctx.restore();
  }

  function drawPawns(now) {
    const order = current.players
      .filter((p) => !p.out)
      .sort((a, b) => (a.id === current.turn ? 1 : b.id === current.turn ? -1 : a.id - b.id));
    for (const p of order) {
      let [px, py] = position(current, p);
      if (hop && hop.id === p.id) {
        const hp = frameProgress(now, hop.start, hop.duration);
        const he = hop.stop ? 1 - (1 - hp) * (1 - hp) : hp;
        px = hop.fromX + (hop.toX - hop.fromX) * he;
        py = hop.fromY + (hop.toY - hop.fromY) * he - Math.sin(hp * Math.PI) * 14;
      }
      // Locate ping ring under target pawn
      for (const ring of pings) {
        if (ring.id !== p.id) continue;
        const elapsed = Math.max(0, now - ring.start) % 550;
        const rp = elapsed / 550;
        const sc = 0.7 + rp * 1.1;
        ctx.save();
        ctx.globalAlpha = 1 - rp;
        ctx.strokeStyle = '#ffda79';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(px, py, 20 * sc, 10 * sc, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      const sprite = pawnSprites[p.id];
      if (sprite) ctx.drawImage(sprite, px - 34, py - 68, 68, 88);
      if (p.god) {
        const short = p.god.replace(/^[大小]/, '').slice(0, 1);
        const evil = badGod(p.god);
        ctx.save();
        ctx.beginPath();
        ctx.arc(px + 15, py - 34, 7.5, 0, Math.PI * 2);
        ctx.fillStyle = evil ? '#5a222b' : '#4a3a18';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = evil ? '#ff7a8a' : '#ffda79';
        ctx.stroke();
        ctx.fillStyle = evil ? '#ffd2d7' : '#ffe9a8';
        ctx.font = '800 9px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(short, px + 15, py - 33.5);
        ctx.restore();
      }
    }
  }

  function drawEffects(now) {
    for (const fx of effects) {
      const p = frameProgress(now, fx.start, 900);
      const [tx, ty] = fx.pos;
      ctx.save();
      ctx.translate(tx, ty - 6);
      if (fx.tag === '飞弹' && p < 0.42) {
        const mp = p / 0.42;
        const mx = 64 * (1 - mp),
          my = -110 * (1 - mp);
        ctx.strokeStyle = '#ffbe55';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(mx - 8, my + 6);
        ctx.lineTo(mx + 14, my - 16);
        ctx.stroke();
        ctx.fillStyle = '#d9424b';
        ctx.beginPath();
        ctx.arc(mx, my, 5, 0, Math.PI * 2);
        ctx.fill();
      }
      const r1 = 0.25 + p * 1.85;
      ctx.globalAlpha = Math.max(0, 1 - p);
      ctx.strokeStyle = fx.color;
      ctx.lineWidth = Math.max(1, 5 * (1 - p));
      ctx.beginPath();
      ctx.ellipse(0, 0, 28 * r1, 16 * r1, 0, 0, Math.PI * 2);
      ctx.stroke();
      if (p > 0.14) {
        const p2 = (p - 0.14) / 0.86;
        const r2 = 0.25 + p2 * 1.7;
        ctx.globalAlpha = Math.max(0, 1 - p2);
        ctx.strokeStyle = fx.sub;
        ctx.lineWidth = Math.max(1, 4 * (1 - p2));
        ctx.beginPath();
        ctx.ellipse(0, 0, 24 * r2, 14 * r2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
    const pal = palette.map;
    for (const fl of floats) {
      const p = frameProgress(now, fl.start, 1200);
      const [tx, ty] = fl.pos;
      const rise = p * 34;
      const alpha = p < 0.72 ? 1 : (1 - p) / 0.28;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = '800 11px system-ui, -apple-system, sans-serif';
      const boxW = Math.max(54, ctx.measureText(fl.text).width + 18);
      const x = tx - boxW / 2,
        y = ty - 60 - rise;
      ctx.fillStyle = pal['--spa-surface'] || '#201e1c';
      ctx.strokeStyle = fl.fill;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(x, y, boxW, 21, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = fl.fill;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fl.text, tx, y + 10.5);
      ctx.restore();
    }
  }

  function renderFrame(now) {
    rafId = 0;
    if (destroyed || !viewW || !viewH) return;
    let keepGoing = false;

    // 1. Advance live pawn hop (track tile-center camera rail so passing buildings never jerks camera!)
    let camLive = null;
    if (hop) {
      const hp = frameProgress(now, hop.start, hop.duration);
      const he = hop.stop ? 1 - (1 - hp) * (1 - hp) : hp;
      camLive = [hop.camFromX + (hop.camToX - hop.camFromX) * he, hop.camFromY + (hop.camToY - hop.camFromY) * he];
      if (hp >= 1) hop = null;
      else keepGoing = true;
    }

    // 2. Advance camera glide
    if (glide) {
      if (glide.mode === 'track') {
        const dt = Math.min(40, Math.max(4, now - glide.last));
        glide.last = now;
        const tx = camLive ? camLive[0] : glide.tx;
        const ty = camLive ? camLive[1] : glide.ty;
        const alpha = 1 - Math.exp((-10 * dt) / 1000);
        glide.wx += (tx - glide.wx) * alpha;
        glide.wy += (ty - glide.wy) * alpha;
        glide.k += (glide.tk - glide.k) * alpha;
        transform = centerTransform(glide.wx, glide.wy, glide.k);
        syncD3();
        const settled =
          !hop &&
          Math.hypot(tx - glide.wx, ty - glide.wy) < 0.4 &&
          Math.abs(glide.tk - glide.k) < 0.002;
        if (settled) {
          transform = centerTransform(tx, ty, glide.tk);
          syncD3();
          glide = null;
          syncAux(true);
        } else {
          keepGoing = true;
          syncAux(false);
        }
      } else {
        const p = frameProgress(now, glide.start, glide.duration);
        const e = 1 - Math.pow(1 - p, 3);
        const wx = glide.fx + (glide.tx - glide.fx) * e;
        const wy = glide.fy + (glide.ty - glide.fy) * e;
        const k = glide.fk + (glide.tk - glide.fk) * e;
        transform = centerTransform(wx, wy, k);
        syncD3();
        if (p >= 1) {
          glide = null;
          syncAux(true);
        } else {
          keepGoing = true;
          syncAux(false);
        }
      }
    }

    // 3. Prune completed overlays
    pings = pings.filter((r) => now - r.start < 1100);
    effects = effects.filter((fx) => now - fx.start < 1150);
    floats = floats.filter((fl) => now - fl.start < 1200);
    if (pings.length || effects.length || floats.length) keepGoing = true;

    // 4. Paint viewport canvas (blit ONLY visible chunks intersecting viewport = <0.5ms!)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewW, viewH);
    const { x, y, k } = transform;
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y);
    const minWX = -x / k,
      minWY = -y / k,
      maxWX = (viewW - x) / k,
      maxWY = (viewH - y) / k;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      if (c.x + c.w < minWX || c.x > maxWX || c.y + c.h < minWY || c.y > maxWY) continue;
      if (terrainChunks?.[i]) ctx.drawImage(terrainChunks[i], c.x, c.y, c.w, c.h);
      if (tileChunks?.[i]) ctx.drawImage(tileChunks[i], c.x, c.y, c.w, c.h);
    }
    if (k < 0.42) {
      drawOverview();
    } else {
      drawLabels(minWX, minWY, maxWX, maxWY);
      drawRoamers();
      drawGuide();
      drawPawns(now);
      if (effects.length || floats.length) drawEffects(now);
    }

    if (keepGoing) rafId = requestAnimationFrame(renderFrame);
  }

  function scheduleDraw() {
    if (!rafId && !destroyed) rafId = requestAnimationFrame(renderFrame);
  }

  function focus(t, k = 1, animate = true, duration = 220, mode = 'ease') {
    if (!viewW || !viewH) return false;
    const tx = t.x * X,
      ty = t.y * Y;
    if (!animate || !duration) {
      glide = null;
      transform = centerTransform(tx, ty, k);
      syncD3();
      syncAux(true);
      scheduleDraw();
      return true;
    }
    const [cx, cy] = glide?.mode === 'track' ? [glide.wx, glide.wy] : worldCenter();
    const ck = glide?.mode === 'track' ? glide.k : transform.k;
    if (mode === 'track') {
      if (glide?.mode === 'track') {
        glide.tx = tx;
        glide.ty = ty;
        glide.tk = k;
      } else {
        glide = { mode: 'track', wx: cx, wy: cy, k: ck, tx, ty, tk: k, last: performance.now() };
      }
      scheduleDraw();
      return true;
    }
    if (Math.hypot(tx - cx, ty - cy) < 0.5 && Math.abs(k - ck) < 0.002) {
      glide = null;
      return false;
    }
    glide = { mode: 'ease', fx: cx, fy: cy, fk: ck, tx, ty, tk: k, start: performance.now(), duration };
    scheduleDraw();
    return true;
  }

  function hitTest(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const [wx, wy] = transform.invert([clientX - rect.left, clientY - rect.top]);
    for (const { t, action } of hitObjects) {
      if (action === 'plaza') {
        const [px, py] = xy(t.plaza);
        const inSlab = Math.abs(wx - px) / 112 + Math.abs(wy - py) / 58 <= 1;
        const inPlaque = Math.abs(wx - px) <= 66 && wy >= py - 44 && wy <= py + 46;
        if (inSlab || inPlaque) return t.id;
      } else {
        const [tx, ty] = xy(t);
        if (Math.abs(wx - tx) / 42 + Math.abs(wy - ty) / 24 <= 1) return t.id;
      }
    }
    return null;
  }

  const abort = new AbortController();
  canvas.addEventListener(
    'click',
    (e) => {
      if (drag) {
        drag = false;
        return;
      }
      const id = hitTest(e.clientX, e.clientY);
      if (id != null) opts.onTile?.(id);
    },
    { signal: abort.signal }
  );

  mini.addEventListener(
    'click',
    (e) => {
      const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(mini.getScreenCTM().inverse());
      selected = null;
      follow = false;
      overview = false;
      focus({ x: pt.x / X, y: pt.y / Y }, 1, true, 220, 'ease');
    },
    { signal: abort.signal }
  );

  function layout() {
    cancelAnimationFrame(layoutFrame);
    layoutFrame = requestAnimationFrame(() => {
      if (destroyed || !view.isConnected || !view.clientWidth || !view.clientHeight) return;
      viewW = view.clientWidth;
      viewH = view.clientHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 3);
      canvas.width = Math.round(viewW * dpr);
      canvas.height = Math.round(viewH * dpr);
      zoomBehavior.scaleExtent([fit(), 2.2]).extent([
        [0, 0],
        [viewW, viewH],
      ]);
      if (!terrainChunks) bakeStatic(true);
      if (overview) focus({ x: w / 2 / X, y: h / 2 / Y }, fit(), false);
      else if (selected != null) focus(map.tiles[current.players[selected].pos], 1, false);
      else if (!ready || follow) focus(here(current), ready ? transform.k : 1, false);
      else {
        syncAux(true);
        scheduleDraw();
      }
      ready = true;
    });
  }

  const resizeObs = new ResizeObserver(layout);
  resizeObs.observe(view);

  const themeObs = new MutationObserver(() => bakeStatic(false));
  const spaRoot = stage.closest('.spa-root');
  themeObs.observe(document.body, { attributes: true, attributeFilter: ['data-theme', 'class'] });
  if (spaRoot) themeObs.observe(spaRoot, { attributes: true, attributeFilter: ['data-theme', 'class'] });

  // Clean read-only debug/test inspection interface on the canvas element
  canvas._mpDebug = {
    getTransform: () => ({ x: transform.x, y: transform.y, k: transform.k }),
    worldSize: () => ({ w, h }),
    isReady: () => ready && !!terrainChunks && !!tileChunks && pawnSprites.length === s.players.length,
    isOverview: () => transform.k < 0.42,
    isHopping: () => !!hop,
    isPinging: (id) => pings.some((r) => r.id === id),
    hasEffect: (tag) => effects.some((fx) => !tag || fx.tag === tag),
    tileScreenPos: (id) => {
      const [tx, ty] = xy(map.tiles[id]);
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left + tx * transform.k + transform.x, y: rect.top + ty * transform.k + transform.y };
    },
    plazaScreenPos: (id) => {
      const [px, py] = xy(map.tiles[id].plaza);
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left + px * transform.k + transform.x, y: rect.top + py * transform.k + transform.y };
    },
    labels: () => labels[map.id],
    mapId: () => map.id,
  };

  function playEffect(tileId, tag) {
    const t = map.tiles[tileId];
    if (!t) return;
    const isBoom = ['飞弹', '核子飞弹', '地雷', '定时炸弹', '怪兽卡', '拆屋卡'].includes(tag);
    const isFrost = ['冬眠卡', '乌龟卡'].includes(tag);
    const isLock = ['陷害卡', '查封卡', '路障'].includes(tag);
    effects.push({
      pos: xy(t),
      tag,
      color: isBoom ? '#f05a4f' : isFrost ? '#5db8e6' : isLock ? '#d96b75' : '#f2ca6b',
      sub: isBoom ? '#ffbe55' : isFrost ? '#b8e8ff' : isLock ? '#f2d08c' : '#6ee7a8',
      start: performance.now(),
    });
    scheduleDraw();
  }

  function popFloat(tileId, text, tone = 'gold') {
    const t = map.tiles[tileId];
    if (!t || !text) return;
    floats.push({
      pos: xy(t),
      text,
      fill: tone === 'bad' ? '#ff7a8a' : tone === 'good' ? '#6ee7a8' : '#ffe08a',
      start: performance.now(),
    });
    scheduleDraw();
  }

  miniDots.innerHTML = dots(s);
  layout();

  return {
    dragged: () => drag,
    playEffect,
    popFloat,
    locate(id) {
      follow = false;
      overview = false;
      selected = id;
      focus(map.tiles[current.players[id].pos], 1, true, 220, 'ease');
      pings.push({ id, start: performance.now() });
      scheduleDraw();
    },
    follow() {
      selected = null;
      follow = true;
      overview = false;
      focus(here(current), 1, true, 220, 'ease');
    },
    toggle() {
      selected = null;
      overview = !overview;
      follow = !overview;
      if (overview) focus({ x: w / 2 / X, y: h / 2 / Y }, fit(), true, 200, 'ease');
      else focus(here(current), 1, true, 200, 'ease');
      return overview;
    },
    update(next, motion, speed) {
      if (next === current && previous) return;
      const prev = previous;
      current = next;
      const boardUnchanged =
        prev &&
        prev.plots === next.plots &&
        prev.spirits === next.spirits &&
        prev.traps === next.traps &&
        index(next) === index(prev) &&
        next.players.every((p, i) =>
          ['god', 'hospital', 'jail', 'sleep'].every((k) => p[k] === prev.players[i][k])
        );
      if (prev && !boardUnchanged) bakeTiles(next);

      const fastAI = next.turn && speed === 2;
      if (prev && motion?.kind === 'hop' && !fastAI) {
        const [a, b] = position(prev, prev.players[next.turn]);
        const [x, y] = position(next, next.players[next.turn]);
        const [cx0, cy0] = xy(map.tiles[prev.players[next.turn].pos]);
        const [cx1, cy1] = xy(map.tiles[next.players[next.turn].pos]);
        hop = {
          id: next.turn,
          fromX: a,
          fromY: b,
          toX: x,
          toY: y,
          camFromX: cx0,
          camFromY: cy0,
          camToX: cx1,
          camToY: cy1,
          start: performance.now(),
          duration: motion.duration,
          stop: !!motion.stop,
        };
      } else {
        hop = null;
      }

      const midHop = motion?.kind === 'hop' && !motion.stop;
      if (!midHop) miniDots.innerHTML = dots(next);

      if ((!next.turn && motion) || (prev?.turn && !next.turn && !overview) || motion?.hostile) {
        selected = null;
        overview = false;
        follow = true;
      }

      let panned = false;
      if (ready && prev && follow && !overview && (motion || here(prev) !== here(next))) {
        const dest = motion?.focusTile != null ? map.tiles[motion.focusTile] : here(next);
        if (!fastAI || next.phase !== 'move' || motion?.hostile) {
          if (motion?.kind === 'hop') {
            panned = focus(dest, 1, !fastAI, motion.duration, 'track');
          } else {
            const turnSwitch = prev.turn !== next.turn;
            const dur = motion?.kind === 'arrival' ? 180 : turnSwitch ? 230 : 200;
            panned = focus(dest, motion ? 1 : transform.k, !fastAI, dur, 'ease');
          }
        }
      }
      previous = next;
      if (ready && !panned && !glide) syncAux(true);
      scheduleDraw();
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(layoutFrame);
      resizeObs.disconnect();
      themeObs.disconnect();
      abort.abort();
      sel.on('.zoom', null);
      terrainChunks = null;
      tileChunks = null;
      pawnSprites = [];
    },
  };
}
