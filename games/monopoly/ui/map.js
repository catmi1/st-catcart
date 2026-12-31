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
const { badGod } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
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

  // Pass 1: Grand landmarks in spacious interior island basins (mountains, lakes, mini towns)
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
          `<g transform="translate(${px} ${py})" class="mp-prop-range">
            <ellipse cx="2" cy="12" rx="48" ry="20" fill="var(--mp-meadow)" opacity=".8"/>
            <path d="M-42 12 -14-24 14 12Z" fill="var(--mp-hill-l)"/>
            <path d="M-14-24 14 12 0 12Z" fill="var(--mp-hill-r)"/>
            <path d="M-21-15 -14-24 -7-15 -14-18Z" fill="var(--mp-wall-l)" opacity=".55"/>
            <path d="M-6 15 18-17 44 15Z" fill="var(--mp-hill-l)"/>
            <path d="M18-17 44 15 30 15Z" fill="var(--mp-hill-r)"/>
            <path d="M12-9 18-17 24-9 18-12Z" fill="var(--mp-wall-l)" opacity=".5"/>
            <path d="M-24 16 -8-4 8 16Z" fill="var(--mp-tree-d)" opacity=".85"/>
            <path d="M-32 14 -26 2 -20 14Z M28 16 33 5 38 16Z M4 17 9 6 14 17Z" fill="var(--mp-tree-l)"/>
          </g>`
        );
      } else if (kind === 2) {
        addProp(
          px,
          py,
          46,
          28,
          `<g transform="translate(${px} ${py})" class="mp-prop-lake">
            <ellipse cx="0" cy="4" rx="46" ry="21" fill="var(--mp-meadow)" opacity=".85"/>
            <path d="M-34 2C-36-10 -12-16 8-13C26-10 38-2 32 9C25 18 -4 19 -22 14C-31 11 -33 7 -34 2Z" fill="var(--mp-pond)" stroke="var(--mp-hill-r)" stroke-width="1.6"/>
            <path d="M-16 1q7-3.5 14 0t14 0M-8 7q6-2.5 12 0t10 0" fill="none" stroke="#d8f0fb" stroke-width="1.2" stroke-linecap="round" opacity=".5"/>
            <g transform="translate(22 -8)">
              <path d="M-8 3 0-4 8 3Z" fill="var(--mp-roof-muted)"/>
              <path d="M-5 3H5V8H-5Z" fill="var(--mp-wall-r)"/>
            </g>
            <circle cx="-26" cy="-8" r="7" fill="var(--mp-tree-d)"/>
            <circle cx="-28" cy="-10" r="5" fill="var(--mp-tree-l)"/>
            <circle cx="-17" cy="-12" r="5.5" fill="var(--mp-tree-l)"/>
            <circle cx="28" cy="7" r="5.5" fill="var(--mp-tree-d)"/>
            <circle cx="26" cy="5" r="4" fill="var(--mp-tree-l)"/>
          </g>`
        );
      } else {
        addProp(
          px,
          py,
          44,
          28,
          `<g transform="translate(${px} ${py})" class="mp-prop-town">
            <ellipse cx="0" cy="6" rx="44" ry="19" fill="var(--mp-meadow)" opacity=".82"/>
            <g transform="translate(-14 -2)">
              <path d="M-10 0 0 5V12L-10 7Z" fill="var(--mp-wall-l)"/>
              <path d="M10 0 0 5V12L10 7Z" fill="var(--mp-wall-r)"/>
              <path d="M-12 0 0-8 12 0 0 6Z" fill="var(--mp-roof-muted)"/>
            </g>
            <g transform="translate(13 3)">
              <path d="M-9 0 0 4.5V10.5L-9 6Z" fill="var(--mp-wall-l)"/>
              <path d="M9 0 0 4.5V10.5L9 6Z" fill="var(--mp-wall-r)"/>
              <path d="M-11 0 0-7 11 0 0 5Z" fill="var(--mp-hill-l)"/>
            </g>
            <g transform="translate(3 -11)">
              <path d="M-7 0 0 3.5V8.5L-7 5Z" fill="var(--mp-wall-l)"/>
              <path d="M7 0 0 3.5V8.5L7 5Z" fill="var(--mp-wall-r)"/>
              <path d="M-8.5 0 0-5.5 8.5 0 0 4Z" fill="var(--mp-roof-muted)"/>
            </g>
            <circle cx="-27" cy="5" r="6" fill="var(--mp-tree-d)"/>
            <circle cx="-28" cy="3" r="4.5" fill="var(--mp-tree-l)"/>
            <circle cx="27" cy="-3" r="6" fill="var(--mp-tree-d)"/>
            <circle cx="26" cy="-5" r="4.5" fill="var(--mp-tree-l)"/>
            <circle cx="-4" cy="13" r="4.5" fill="var(--mp-tree-l)"/>
          </g>`
        );
      }
    }
  }

  // Pass 2: Medium scenic props filling mid-sized pockets inside the island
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
          `<g transform="translate(${px} ${py})" class="mp-prop-hill">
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
          `<g transform="translate(${px} ${py})" class="mp-prop-tree">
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
          `<g transform="translate(${px} ${py})" class="mp-prop-pond">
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
          `<g transform="translate(${px} ${py})" class="mp-prop-hamlet">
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

  // Pass 3: Street-side miniature groves & grassy knolls in smaller interior gaps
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
          `<g transform="translate(${px} ${py})" class="mp-prop-shrub">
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
          `<g transform="translate(${px} ${py})" class="mp-prop-grove">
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
          `<g transform="translate(${px} ${py})" class="mp-prop-knoll">
            <ellipse cx="0" cy="4" rx="17" ry="7" fill="var(--mp-meadow)" opacity=".78"/>
            <path d="M-13 4 -2-6 9 4Z" fill="var(--mp-hill-l)"/>
            <path d="M-2-6 9 4 3 4Z" fill="var(--mp-hill-r)"/>
            <circle cx="10" cy="2" r="3.5" fill="var(--mp-tree-l)"/>
          </g>`
        );
      }
    }
  }

  // Pass 4: Restrained open-sea waves and occasional distant sailboats well off the coast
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
function hasBuilding(s, t) {
  if (t.plaza) return false;
  if (t.kind === 'land') return (s.plots[t.id]?.level || 0) > 0;
  return ['shop', 'bank', 'hospital', 'jail', 'airport', 'port', 'magic'].includes(t.kind);
}
function position(s, p) {
  const group = s.players.filter((q) => !q.out && q.pos === p.pos);
  const t = maps[s.map].tiles[p.pos];
  const [x, y] = xy(t);
  // Stand neatly in the front-left foreground when visiting a building so the building is never hidden!
  if (group.length === 1 && hasBuilding(s, t)) return [x - 16, y + 6];
  // Keep the lead avatar near the middle, with a whole name tag per seat.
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
    ${scenery(map)}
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
  function popFloat(tileId, text, tone = 'gold') {
    const t = map.tiles[tileId];
    if (!t || !fxLayer || !text) return;
    const [tx, ty] = xy(t);
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('transform', `translate(${tx} ${ty - 24})`);
    const fill = tone === 'bad' ? '#ff7a8a' : tone === 'good' ? '#6ee7a8' : '#ffe08a';
    const boxW = Math.max(52, text.length * 11 + 14);
    g.innerHTML = `<g class="mp-float-pop"><rect x="${-boxW / 2}" y="-11" width="${boxW}" height="21" rx="10" fill="var(--spa-surface)" stroke="${fill}" stroke-width="1.3"/><text y="3" fill="${fill}" font-size="11">${text}</text></g>`;
    fxLayer.append(g);
    setTimeout(() => g.remove(), 1250);
  }
  mini.setAttribute('viewBox', `0 0 ${w} ${h}`);
  mini.innerHTML = `${landmass(map)}${roads(map)}${map.tiles.map((t) => `<circle cx="${t.x * X}" cy="${t.y * Y}" r="15" fill="var(--spa-muted)"/>`).join('')}<g></g><rect stroke="var(--spa-gold)" stroke-width="9" fill="none"/>`;
  const miniDots = mini.lastElementChild.previousElementSibling,
    box = mini.lastElementChild;
  // Cache viewport dimensions strictly inside ResizeObserver to guarantee ZERO forced reflows.
  let viewW = 0,
    viewH = 0;
  // Panzoom's HTML focal zoom uses 50% 50% and scale(z) translate(x,y).
  // Invert that transform at the visual centre of the actual viewport.
  const center = (t, z) => ({
    startScale: z,
    startX: (viewW - w) / (2 * z) + w / 2 - t.x * X,
    startY: (viewH - h) / (2 * z) + h / 2 - t.y * Y,
  });
  // The mainland drawing includes a wider offshore margin on both sides.
  const fit = () => Math.min(viewW / (map.id === 'china' ? w * 0.92 : w), viewH / h);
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
  // Pure math using ONLY cached viewW/viewH (NEVER reads DOM layout inside rAF -> 0 forced reflows!).
  const worldToPan = (wx, wy, z) => ({
    x: (viewW - w) / (2 * z) + w / 2 - wx,
    y: (viewH - h) / (2 * z) + h / 2 - wy,
    z,
  });
  const panToWorld = (x, y, z) => ({
    wx: (viewW - w) / (2 * z) + w / 2 - x,
    wy: (viewH - h) / (2 * z) + h / 2 - y,
    z,
  });
  function paintOnly(x, y, z) {
    camX = x;
    camY = y;
    camZ = z;
    layer.style.transform = `scale(${z}) translate3d(${x}px, ${y}px, 0)`;
  }
  function syncPanzoom(x, y, z) {
    camX = x;
    camY = y;
    camZ = z;
    if (!camera) return;
    const target = { startX: x, startY: y, startScale: z };
    camera.setOptions(target);
    camera.reset({ ...target, animate: false, force: true });
    layer.style.transition = 'none';
    paintOnly(x, y, z);
  }
  function stopGlide(syncPan = false) {
    if (glideFrame) {
      cancelAnimationFrame(glideFrame);
      glideFrame = 0;
    }
    glide = null;
    if (syncPan && camera) {
      const cur = camera.getPan();
      if (
        Math.abs(cur.x - camX) > 0.2 ||
        Math.abs(cur.y - camY) > 0.2 ||
        Math.abs(camera.getScale() - camZ) > 0.001
      ) {
        syncPanzoom(camX, camY, camZ);
      }
    }
  }
  function startLoop() {
    if (glideFrame) return;
    layer.style.transition = 'none';
    const tick = (now) => {
      glideFrame = 0;
      if (!glide || !camera || !viewW || !viewH) return;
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
          paintOnly(p.x, p.y, p.z);
          viewport({ detail: { x: p.x, y: p.y, scale: p.z } });
          return;
        }
        const p = worldToPan(glide.wx, glide.wy, glide.z);
        paintOnly(p.x, p.y, p.z);
        glideFrame = requestAnimationFrame(tick);
        return;
      }
      const p = Math.min(1, (now - glide.start) / glide.duration);
      const e = 1 - Math.pow(1 - p, 3);
      const wx = glide.fx + (glide.tx - glide.fx) * e;
      const wy = glide.fy + (glide.ty - glide.fy) * e;
      const z = glide.fz + (glide.tz - glide.fz) * e;
      const pan = worldToPan(wx, wy, z);
      paintOnly(pan.x, pan.y, pan.z);
      if (p >= 1) {
        glide = null;
        viewport({ detail: { x: pan.x, y: pan.y, scale: pan.z } });
        return;
      }
      glideFrame = requestAnimationFrame(tick);
    };
    glideFrame = requestAnimationFrame(tick);
  }
  // Zero-reflow, zero-flash 60fps smooth camera: transition stays 'none' ALWAYS (no Android
  // CSS transition blink!), and rAF executes ONLY one translate3d write with cached viewW/viewH!
  function focus(t, z = 1, animate = true, duration = 230, mode = 'ease') {
    if (!camera || !viewW || !viewH) return false;
    const tx = t.x * X,
      ty = t.y * Y;
    const target = worldToPan(tx, ty, z);
    if (!animate || !duration) {
      stopGlide(false);
      syncPanzoom(target.x, target.y, target.z);
      viewport({ detail: { x: target.x, y: target.y, scale: target.z } });
      return true;
    }
    const cur =
      glide?.mode === 'chase'
        ? { wx: glide.wx, wy: glide.wy, z: glide.z }
        : panToWorld(camX, camY, camZ);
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
        glide = {
          mode: 'chase',
          wx: cur.wx,
          wy: cur.wy,
          z: cur.z,
          tx,
          ty,
          tz: z,
          rate: 8.2,
          last: performance.now(),
        };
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
    if (!viewW || !viewH) return;
    if (!glide) {
      camX = x;
      camY = y;
      camZ = scale;
    }
    const width = viewW / scale,
      height = viewH / scale;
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
          (a + x - w / 2) * scale + (w - viewW) / 2,
          (b + y - 22 - h / 2) * scale + (h - viewH) / 2,
        ];
      },
      viewW,
      viewH
    );
  }
  listen(view, 'pointerdown', () => stopGlide(true), { capture: true });
  listen(layer, 'panzoomchange', viewport);
  listen(layer, 'panzoomstart', (e) => {
    stopGlide(false);
    layer.style.transition = 'none';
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
      viewW = view.clientWidth;
      viewH = view.clientHeight;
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
    popFloat,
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
        const godSlot = node.querySelector('.mp-god-slot');
        if (godSlot && godSlot._god !== p.god) {
          godSlot._god = p.god;
          const short = p.god ? p.god.replace(/^[大小]/, '').slice(0, 1) : '';
          const evil = badGod(p.god);
          godSlot.innerHTML = short
            ? `<g transform="translate(15 -34)"><circle r="7.5" fill="${evil ? '#5a222b' : '#4a3a18'}" stroke="${evil ? '#ff7a8a' : '#ffda79'}" stroke-width="1.2"/><text y="3.2" font-size="9" fill="${evil ? '#ffd2d7' : '#ffe9a8'}">${short}</text></g>`
            : '';
        }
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
              panned = focus(dest, 1, !fastAI, Math.max(120, motion.duration - 25), 'ease');
            } else {
              panned = focus(dest, 1, !fastAI, motion.duration, 'chase');
            }
          } else {
            const turnSwitch = previous.turn !== next.turn;
            const dur = motion?.kind === 'arrival' ? 180 : turnSwitch ? 230 : 200;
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
