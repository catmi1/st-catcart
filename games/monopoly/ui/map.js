const query = new URL(import.meta.url).search;
const { zoom, zoomIdentity, select } = await import(
  new URL(`../../../vendor/d3-zoom.mjs${query}`, import.meta.url).href
);
const { maps, board, sites, place, isProperty, routeGuide } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { badGod } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { name } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);
const { value, rent } = await import(new URL(`../engine/economy.js${query}`, import.meta.url).href);
const { patchHtml } = await import(new URL(`../../../shell/dom-patch.js${query}`, import.meta.url).href);

// Kept for existing unit tests / backward compatibility.
export const frameProgress = (now, start, duration) => Math.min(1, Math.max(0, (now - start) / duration));

const X = 70,
  Y = 36;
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

const ICONS = {
  land: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/></svg>',
  chain:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"><path d="M4 9l1.5-5h13L20 9"/><path d="M4 9a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 6 0"/><path d="M5 11v10h14V11"/></svg>',
  estate:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/></svg>',
  shop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"><path d="M4 9l1.5-5h13L20 9"/><path d="M4 9a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 6 0"/><path d="M5 11v10h14V11"/></svg>',
  bank: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"><path d="M3 10l9-6 9 6H3Z"/><path d="M6 10v8M10 10v8M14 10v8M18 10v8M3 19h18"/></svg>',
  hospital:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/></svg>',
  jail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 4v16M15 4v16M4 12h16"/></svg>',
  magic:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M12 3l1.6 4.8L18.5 9l-4.9 1.6L12 15.5l-1.6-4.9L5.5 9l4.9-1.2L12 3Z"/></svg>',
  airport:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"><path d="M12 3l2 7 7 3-7 2-2 6-2-6-7-2 7-3 2-7Z"/></svg>',
  port: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><circle cx="12" cy="5" r="2"/><path d="M12 7v14M6 13H4a8 8 0 0 0 16 0h-2"/></svg>',
  mall: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"><path d="M5 7h14l1 13H4L5 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/></svg>',
  hotel:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8.5 8h2M13.5 8h2M8.5 12h2M13.5 12h2M9.5 21v-4h5v4"/></svg>',
  lab: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/></svg>',
  park: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><circle cx="12" cy="9" r="5"/><path d="M12 14v7M8 21h8"/></svg>',
  gas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><rect x="4" y="4" width="11" height="16" rx="2"/><path d="M15 8h2l2 2v7a2 2 0 0 1-4 0"/><path d="M7 8h5"/></svg>',
  arcade:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><rect x="3" y="7" width="18" height="10" rx="4"/><path d="M7 12h4M9 10v4"/><circle cx="15.5" cy="11" r="1" fill="currentColor"/><circle cx="17.5" cy="13" r="1" fill="currentColor"/></svg>',
  chest:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><rect x="3" y="7" width="18" height="12" rx="2"/><path d="M3 11h18M10 11v3h4v-3"/></svg>',
  news: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 8h8M8 12h4M8 16h8"/></svg>',
  chance:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M9.5 9a2.5 2.5 0 1 1 3.7 2.2c-.8.4-1.2 1-1.2 1.8v.5"/><circle cx="12" cy="17.5" r="1" fill="currentColor"/></svg>',
  fate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M12 5v9"/><circle cx="12" cy="18" r="1.1" fill="currentColor"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.9 6.3L22 9.2l-5 4.8 1.2 6.8L12 17.5 5.8 20.8 7 14 2 9.2l7.1-.9L12 2Z"/></svg>',
  mask: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 8c3-2 6-2 9 0 3-2 6-2 9 0v5c0 4-3.5 7-9 7s-9-3-9-7V8Zm5 4a1.6 1.6 0 1 0 0 3.2A1.6 1.6 0 0 0 8 12Zm8 0a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Z"/></svg>',
  paw: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="7.5" cy="8.5" r="2.2"/><circle cx="12" cy="6" r="2.2"/><circle cx="16.5" cy="8.5" r="2.2"/><path d="M12 11c-3.5 0-6 3-6 5.5 0 1.8 1.5 3 3.2 3 1.2 0 2-.5 2.8-.5s1.6.5 2.8.5c1.7 0 3.2-1.2 3.2-3C18 14 15.5 11 12 11Z"/></svg>',
  cone: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3 4 20h16L12 3Zm-3.1 11h6.2l.9 2H8l.9-2Z"/></svg>',
};

// Fixed 45° rotation maps every (±1, ±1) isometric road step onto a pure horizontal/vertical square grid!
const STEP = 80; // grid cell pitch (px)
const CARD_W = 70;
const CARD_H = 68;
const PAD = 110;

const fmtNum = (n) => Math.round(n).toLocaleString('en-US');
const fullName = (t) => (t.landmark || t.city || sites[t.kind] || '').replace(/·.*$/, '').trim();
const shortName = (t, max = 3) => {
  const full = fullName(t);
  return full.length > max ? full.slice(0, max) : full;
};
const shortGod = (g) => g.replace(/^[大小]/, '');
const tileKindGroup = (t) => {
  if (isProperty(t)) return 'land';
  if (['chance', 'fate', 'chest', 'news'].includes(t.kind)) return 'evt';
  return 'spec';
};
const iconKey = (s, t) => {
  const lot = s.plots[t.id];
  if (lot?.chain) return 'chain';
  if (lot?.type && ICONS[lot.type]) return lot.type;
  if (t.plaza) return 'estate';
  return ICONS[t.kind] ? t.kind : 'land';
};

function badgeForTile(s, tileId) {
  const spirit = s.spirits[tileId];
  const roamer = s.roamers.find((r) => r.pos === tileId);
  const trap = s.traps[tileId];
  if (spirit) {
    const bad = badGod(spirit);
    return { cls: bad ? 'evil' : 'god', ico: bad ? 'mask' : 'star', label: shortGod(spirit) };
  }
  if (roamer) {
    const isDog = roamer.kind === '野狗';
    return { cls: isDog ? 'dog' : 'thief', ico: isDog ? 'paw' : 'mask', label: roamer.kind };
  }
  if (trap) return { cls: 'trap', ico: 'cone', label: trap };
  return null;
}

// Compute permanent fixed world coordinates for every tile & 2x2 plaza extension on a map!
function buildLayout(map) {
  const toGR = (x, y) => [(x + y) / 2, (y - x) / 2];
  let minC = Infinity,
    maxC = -Infinity,
    minR = Infinity,
    maxR = -Infinity;
  const expand = (c, r) => {
    if (c < minC) minC = c;
    if (c > maxC) maxC = c;
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
  };
  for (const t of map.tiles) {
    const [c, r] = toGR(t.x, t.y);
    expand(c, r);
    if (t.plaza) {
      for (const cell of t.plaza.cells) {
        const [pc, pr] = toGR(cell.x, cell.y);
        expand(pc, pr);
      }
    }
  }
  const width = (maxC - minC + 1) * STEP + PAD * 2;
  const height = (maxR - minR + 1) * STEP + PAD * 2;
  const pos = (c, r) => [PAD + (c - minC) * STEP + STEP / 2, PAD + (r - minR) * STEP + STEP / 2];

  const nodes = map.tiles.map((t) => {
    const [c, r] = toGR(t.x, t.y);
    const [x, y] = pos(c, r);
    let plazaRect = null;
    if (t.plaza) {
      const pcs = t.plaza.cells.map((cell) => toGR(cell.x, cell.y));
      const c0 = Math.min(...pcs.map((p) => p[0]));
      const r0 = Math.min(...pcs.map((p) => p[1]));
      const [px0, py0] = pos(c0, r0);
      plazaRect = {
        x: px0 - STEP / 2 + 4,
        y: py0 - STEP / 2 + 4,
        w: STEP * 2 - 8,
        h: STEP * 2 - 8,
        cx: px0 + STEP / 2,
        cy: py0 + STEP / 2,
      };
    }
    return { tile: t, c, r, x, y, plazaRect };
  });

  // Road links SVG (solid for road, dashed for sea/air crossings where grid distance > 1.5).
  const linkPaths = [];
  const seen = new Set();
  for (const node of nodes) {
    const t = node.tile;
    for (const lid of t.links) {
      const a = Math.min(t.id, lid),
        b = Math.max(t.id, lid);
      const key = `${a}-${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const other = nodes[lid];
      const dist = Math.hypot(other.c - node.c, other.r - node.r);
      if (dist <= 1.5) {
        if (node.x === other.x || node.y === other.y) {
          linkPaths.push(
            `<line class="mpw-road" x1="${node.x}" y1="${node.y}" x2="${other.x}" y2="${other.y}"/>`
          );
        } else {
          linkPaths.push(
            `<polyline class="mpw-road" fill="none" points="${node.x},${node.y} ${other.x},${node.y} ${other.x},${other.y}"/>`
          );
        }
      } else {
        // Sea/air crossings use strict 90° horizontal/vertical dashed lines (zero diagonals!).
        linkPaths.push(
          `<polyline class="mpw-ferry" fill="none" points="${node.x},${node.y} ${other.x},${node.y} ${other.x},${other.y}"/>`
        );
      }
    }
    if (node.plazaRect) {
      const pr = node.plazaRect;
      const dx = pr.cx - node.x;
      const dy = pr.cy - node.y;
      // Connect entrance to the facing edge of the 2x2 block in a single straight horizontal or vertical line!
      if (Math.abs(dx) > Math.abs(dy)) {
        const edgeX = dx < 0 ? pr.x + pr.w : pr.x;
        linkPaths.push(
          `<line class="mpw-plaza-link" x1="${node.x}" y1="${node.y}" x2="${edgeX}" y2="${node.y}"/>`
        );
      } else {
        const edgeY = dy < 0 ? pr.y + pr.h : pr.y;
        linkPaths.push(
          `<line class="mpw-plaza-link" x1="${node.x}" y1="${node.y}" x2="${node.x}" y2="${edgeY}"/>`
        );
      }
    }
  }
  return { width, height, nodes, linksSvg: `<svg class="mpw-links" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">${linkPaths.join('')}</svg>` };
}

function renderCardHtml(s, node, aheadSet, focusId, fxTile) {
  const t = node.tile;
  const lot = s.plots[t.id];
  const group = tileKindGroup(t);
  const badge = badgeForTile(s, t.id);
  const herePlayers = s.players.filter((p) => !p.out && p.pos === t.id);
  const toks = herePlayers.length
    ? `<div class="mpc-toks">${herePlayers
        .map(
          (p) =>
            `<span class="mpc-tok ${p.id === 0 ? 'is-me' : ''}" style="background:var(--spa-seat-${p.id})">${
              p.id === 0 ? '你' : p.id
            }</span>`
        )
        .join('')}</div>`
    : '';
  const ent = badge
    ? `<span class="mpc-ent is-${badge.cls}">${ICONS[badge.ico]}<b>${badge.label}</b></span>`
    : '';
  const stripe = lot ? `style="background:var(--spa-seat-${lot.owner})"` : '';
  const lv = lot?.level || 0;
  const foot = isProperty(t)
    ? lot
      ? `<div class="mpc-pips">${Array.from(
          { length: 5 },
          (_, k) => `<i class="${k < lv ? 'on' : ''}"></i>`
        ).join('')}</div>`
      : `<span class="mpc-price">¥${fmtNum(value(s, t))}</span>`
    : `<span class="mpc-kind">${sites[t.kind] || '设施'}</span>`;
  const ico = ICONS[iconKey(s, t)];
  const cls = [
    'mp-tile',
    'mpw-card',
    'mpc-tile',
    'is-' + group,
    badge ? 'has-' + badge.cls : '',
    t.id === focusId ? 'is-sel' : '',
    aheadSet.has(t.id) ? 'is-ahead' : '',
    t.id === fxTile ? 'is-fx' : '',
    lot?.loan ? 'is-loan' : '',
    lot?.sealed ? 'is-sealed' : '',
    t.plaza ? 'is-plaza-entry' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const left = node.x - CARD_W / 2;
  const top = node.y - CARD_H / 2;
  const mainCard = `<button type="button" class="${cls}" data-mp="tile" data-value="${t.id}" data-tile="${t.id}" style="left:${left}px;top:${top}px;width:${CARD_W}px;height:${CARD_H}px" aria-label="${place(t)}"><i class="mpc-stripe" ${stripe}></i>${ent}${toks}<span class="mpc-ico">${ico}</span><span class="mpc-name">${fullName(t)}</span>${foot}</button>`;

  if (!node.plazaRect) return mainCard;

  // Render the true fixed 2×2 giant commercial landmark block right on its real 4 grid squares!
  const pr = node.plazaRect;
  const pOwner = lot ? name(s.players[lot.owner]) : '无主';
  const pRent = lot ? '租 ¥' + fmtNum(rent(s, t)) : '估 ¥' + fmtNum(value(s, t));
  const pTitle = lot?.type ? sites[lot.type] : '4格商业地';
  const pCls = [
    'mp-tile',
    'mpw-plaza',
    'mpc-tile',
    'is-big',
    t.id === focusId ? 'is-sel' : '',
    aheadSet.has(t.id) ? 'is-ahead' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const plazaCard = `<button type="button" class="${pCls}" data-mp="tile" data-value="${t.id}" style="left:${pr.x}px;top:${pr.y}px;width:${pr.w}px;height:${pr.h}px" aria-label="${place(t)}"><i class="mpc-stripe" ${stripe}></i><span class="mpw-plaza-ico">${ico}</span><span class="mpw-plaza-name">${fullName(t)}</span><span class="mpw-plaza-sub">${pTitle} · ${pOwner}${lot ? ' Lv.' + lv : ''}</span><span class="mpw-plaza-val">${pRent}</span><span class="mpc-big-tag">2×2 地标</span></button>`;
  return plazaCard + mainCard;
}

function renderAheadBar(s) {
  const guides = routeGuide(s, 6);
  const byStep = new Map();
  for (const g of guides) {
    if (!byStep.has(g.step)) byStep.set(g.step, g.to);
  }
  const chips = [];
  for (let step = 1; step <= 6; step++) {
    const id = byStep.get(step);
    if (id == null) continue;
    const t = board(s)[id];
    const lot = s.plots[id];
    const badge = badgeForTile(s, id);
    let cls = '',
      sub = t.plaza ? '大格' : tileKindGroup(t) === 'evt' ? '事件' : tileKindGroup(t) === 'spec' ? '设施' : '空地';
    if (lot) {
      if (lot.owner === 0) {
        cls = 'is-perk';
        sub = '自家';
      } else {
        cls = 'is-risk';
        sub = `¥${fmtNum(rent(s, t))}`;
      }
    }
    if (badge) {
      cls = badge.cls === 'god' ? 'is-perk' : 'is-risk';
      sub = badge.label;
    }
    chips.push(
      `<button type="button" class="mpc-chip ${cls}" data-mp="tile" data-value="${id}"><b>+${step}${shortName(t, 2)}</b><span>${sub}</span></button>`
    );
  }
  return `<div class="mpc-ahead"><div class="mpc-ahead-hd"><span>前方 1–6 步预警</span><span>拖动地图可自由查看</span></div><div class="mpc-ahead-row">${chips.join('')}</div></div>`;
}

export function createMap(stage, s) {
  const view = stage.querySelector('.mp-view');
  const mini = stage.querySelector('.mp-mini');
  const edges = stage.querySelector('.mp-edges');
  if (mini) mini.hidden = true;
  if (edges) edges.hidden = true;

  const map = maps[s.map];
  const layout = buildLayout(map);

  view.classList.add('mpw-view');
  view.innerHTML =
    `<div class="mpw-canvas-wrap"><div class="mpw-world" style="width:${layout.width}px;height:${layout.height}px">${layout.linksSvg}<div class="mpw-cards"></div></div><div class="mpc-float" hidden></div></div>` +
    `<div class="mpw-legend-bar"><span class="mpc-lg"><i style="background:var(--spa-gold)"></i>2×2</span><span class="mpc-lg"><i style="background:#10b981"></i>神</span><span class="mpc-lg"><i style="background:#a855f7"></i>恶神</span><span class="mpc-lg"><i style="background:#e11d48"></i>恶人</span><span class="mpc-lg"><i style="background:#f59e0b"></i>狗</span><span class="mpc-lg"><i style="background:#facc15"></i>路障</span></div>` +
    `<div class="mpw-ahead-slot"></div>`;

  const wrapEl = view.querySelector('.mpw-canvas-wrap');
  const worldEl = view.querySelector('.mpw-world');
  const cardsEl = view.querySelector('.mpw-cards');
  const aheadSlot = view.querySelector('.mpw-ahead-slot');
  const popEl = view.querySelector('.mpc-float');

  let overview = false;
  let follow = true;
  let destroyed = false;
  let didDrag = false;
  let fxTile = null;
  let fxTimer = 0;
  let popTimer = 0;
  let lastState = s;
  let lastTransform = zoomIdentity;
  let lastTurnKey = `${s.turn}:${s.players[s.turn]?.pos ?? 0}`;

  const sel = select(wrapEl);
  const zoomBehavior = zoom()
    .scaleExtent([0.16, 1.35])
    .filter((event) => !event.button)
    .on('start', (event) => {
      if (event.sourceEvent) {
        didDrag = false;
        follow = false;
      }
    })
    .on('zoom', (event) => {
      if (event.sourceEvent) {
        const move =
          Math.abs(event.transform.x - lastTransform.x) +
          Math.abs(event.transform.y - lastTransform.y) +
          Math.abs(event.transform.k - lastTransform.k) * 40;
        if (move > 6) didDrag = true;
      }
      lastTransform = event.transform;
      worldEl.style.transform = `translate3d(${event.transform.x}px, ${event.transform.y}px, 0) scale(${event.transform.k})`;
    })
    .on('end', () => {
      if (didDrag) setTimeout(() => { didDrag = false; }, 80);
    });

  sel.call(zoomBehavior);

  function viewSize() {
    const r = wrapEl.getBoundingClientRect();
    return { w: r.width || 340, h: r.height || 360 };
  }

  function focusNode(node, k = 0.88, smooth = true) {
    if (!node || destroyed) return;
    const { w, h } = viewSize();
    const t = zoomIdentity.translate(w / 2 - node.x * k, h / 2 - node.y * k).scale(k);
    if (smooth && wrapEl.isConnected) {
      sel.transition().duration(240).call(zoomBehavior.transform, t);
    } else {
      sel.call(zoomBehavior.transform, t);
    }
  }

  function fitAll(smooth = true) {
    const { w, h } = viewSize();
    const k = Math.max(0.16, Math.min(0.65, Math.min((w - 16) / layout.width, (h - 16) / layout.height)));
    const t = zoomIdentity
      .translate(w / 2 - (layout.width / 2) * k, h / 2 - (layout.height / 2) * k)
      .scale(k);
    if (smooth && wrapEl.isConnected) {
      sel.transition().duration(260).call(zoomBehavior.transform, t);
    } else {
      sel.call(zoomBehavior.transform, t);
    }
  }

  function renderCards(st) {
    lastState = st;
    const activePlayer = st.players[st.turn] || st.players[0];
    const focusId = activePlayer.pos;
    const aheadSet = new Set(routeGuide(st, 6).map((g) => g.to));
    const cardsHtml = layout.nodes.map((n) => renderCardHtml(st, n, aheadSet, focusId, fxTile)).join('');
    patchHtml(cardsEl, cardsHtml);
    patchHtml(aheadSlot, renderAheadBar(st));
  }

  const resizeObs = new ResizeObserver(() => {
    if (destroyed) return;
    if (overview) fitAll(false);
    else if (follow) focusNode(layout.nodes[lastState.players[lastState.turn]?.pos ?? 0], 0.88, false);
  });
  resizeObs.observe(view);

  renderCards(s);
  requestAnimationFrame(() => {
    if (!destroyed) focusNode(layout.nodes[s.players[s.turn]?.pos ?? 0], 0.88, false);
  });

  return {
    update(next, motion) {
      const turnKey = `${next.turn}:${next.players[next.turn]?.pos ?? 0}`;
      renderCards(next);
      if (follow && !overview && (turnKey !== lastTurnKey || motion?.kind === 'hop')) {
        const destId = motion?.focusTile != null ? motion.focusTile : next.players[next.turn]?.pos ?? 0;
        focusNode(layout.nodes[destId], Math.max(0.75, lastTransform.k), true);
      }
      lastTurnKey = turnKey;
    },
    locate(id) {
      overview = false;
      follow = true;
      const p = lastState.players[id];
      if (p) focusNode(layout.nodes[p.pos], 0.92, true);
    },
    follow() {
      overview = false;
      follow = true;
      focusNode(layout.nodes[lastState.players[lastState.turn]?.pos ?? 0], 0.88, true);
    },
    toggle() {
      overview = !overview;
      if (overview) fitAll(true);
      else {
        follow = true;
        focusNode(layout.nodes[lastState.players[lastState.turn]?.pos ?? 0], 0.88, true);
      }
      return overview;
    },
    dragged() {
      return didDrag;
    },
    popFloat(_tile, text, tone = 'info') {
      if (!popEl || !text) return;
      clearTimeout(popTimer);
      popEl.textContent = text;
      popEl.className = `mpc-float is-${tone}`;
      popEl.hidden = false;
      popTimer = setTimeout(() => {
        if (popEl) popEl.hidden = true;
      }, 1500);
    },
    playEffect(tile) {
      clearTimeout(fxTimer);
      fxTile = tile;
      renderCards(lastState);
      fxTimer = setTimeout(() => {
        fxTile = null;
        renderCards(lastState);
      }, 550);
    },
    destroy() {
      destroyed = true;
      resizeObs.disconnect();
      clearTimeout(fxTimer);
      clearTimeout(popTimer);
      sel.on('.zoom', null);
      view.classList.remove('mpw-view');
      view.innerHTML = '';
      if (mini) mini.hidden = false;
      if (edges) edges.hidden = false;
    },
  };
}
