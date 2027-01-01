const query = new URL(import.meta.url).search;
const { maps, board, sites, buildings, place, choices, isProperty, routeGuide } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { badGod, gods } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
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

// 22 perimeter slots on a crisp 6x7 grid (clockwise: top 6, right 5, bottom 6, left 5).
const RING_SLOTS = [
  { r: 1, c: 1, side: 'top' },
  { r: 1, c: 2, side: 'top' },
  { r: 1, c: 3, side: 'top' },
  { r: 1, c: 4, side: 'top' },
  { r: 1, c: 5, side: 'top' },
  { r: 1, c: 6, side: 'tr' },
  { r: 2, c: 6, side: 'right' },
  { r: 3, c: 6, side: 'right' },
  { r: 4, c: 6, side: 'right' },
  { r: 5, c: 6, side: 'right' },
  { r: 6, c: 6, side: 'right' },
  { r: 7, c: 6, side: 'br' },
  { r: 7, c: 5, side: 'bottom' },
  { r: 7, c: 4, side: 'bottom' },
  { r: 7, c: 3, side: 'bottom' },
  { r: 7, c: 2, side: 'bottom' },
  { r: 7, c: 1, side: 'bl' },
  { r: 6, c: 1, side: 'left' },
  { r: 5, c: 1, side: 'left' },
  { r: 4, c: 1, side: 'left' },
  { r: 3, c: 1, side: 'left' },
  { r: 2, c: 1, side: 'left' },
];

const fmtNum = (n) => Math.round(n).toLocaleString('en-US');
const fullName = (t) => (t.landmark || t.city || sites[t.kind] || '').replace(/·.*$/, '').trim();
const shortName = (t, max = 12) => {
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
    return {
      cls: bad ? 'evil' : 'god',
      ico: bad ? 'mask' : 'star',
      label: shortGod(spirit),
      full: spirit,
      desc: gods[spirit] || '神明驻留',
    };
  }
  if (roamer) {
    const isDog = roamer.kind === '野狗';
    return {
      cls: isDog ? 'dog' : 'thief',
      ico: isDog ? 'paw' : 'mask',
      label: roamer.kind,
      full: roamer.kind,
      desc: isDog ? '野狗游荡中：相遇可能被咬住院 2 天' : `${roamer.kind}游荡中：相遇会触发偷抢/破坏`,
    };
  }
  if (trap) {
    return {
      cls: 'trap',
      ico: 'cone',
      label: trap,
      full: trap,
      desc: trap === '路障' ? '路障：下一位路过的人强制停步' : '地雷：踩中住院 2 天',
    };
  }
  return null;
}

// Walk the actual road starting ~3 tiles behind centerTile to form a clean clockwise window.
function walkWindow(s, centerId, count) {
  const tiles = board(s);
  const startLen = tiles.length;
  const start = (centerId - 3 + startLen) % startLen;
  const out = [];
  const seen = new Set();
  for (let i = 0; i < count && i < startLen; i++) {
    const id = (start + i) % startLen;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(tiles[id]);
    }
  }
  // Also make sure any forward reachable tiles (choices) appear cleanly near the player
  const p = { pos: centerId, prev: s.players[s.turn]?.pos === centerId ? s.players[s.turn].prev : -1 };
  void choices;
  void p;
  return out;
}

// Assign perimeter slots, letting 2x2 plaza landmarks visually span 2 slots along the same side!
function layoutRing(windowTiles) {
  const placed = [];
  let slotIdx = 0;
  let tileIdx = 0;
  while (slotIdx < RING_SLOTS.length && tileIdx < windowTiles.length) {
    const cur = RING_SLOTS[slotIdx];
    const t = windowTiles[tileIdx++];
    const next = RING_SLOTS[slotIdx + 1];
    const canWide =
      t.plaza && next && ((cur.side === 'top' && next.side === 'top') || (cur.side === 'bottom' && next.side === 'bottom'));
    const canTall =
      t.plaza && next && ((cur.side === 'right' && next.side === 'right') || (cur.side === 'left' && next.side === 'left'));
    if (canWide) {
      const cMin = Math.min(cur.c, next.c);
      placed.push({ tile: t, r: `${cur.r}`, c: `${cMin} / ${cMin + 2}`, size: 'wide', big: true });
      slotIdx += 2;
    } else if (canTall) {
      const rMin = Math.min(cur.r, next.r);
      placed.push({ tile: t, r: `${rMin} / ${rMin + 2}`, c: `${cur.c}`, size: 'tall', big: true });
      slotIdx += 2;
    } else {
      placed.push({ tile: t, r: `${cur.r}`, c: `${cur.c}`, size: '', big: !!t.plaza });
      slotIdx += 1;
    }
  }
  return placed;
}

function renderTileCard(s, item, aheadSet, focusId, fxTile) {
  const { tile: t, r, c, size, big } = item;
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
  const ownerStripe = lot ? `background:var(--spa-seat-${lot.owner})` : '';
  const lv = lot?.level || 0;
  const foot = isProperty(t)
    ? lot
      ? `<div class="mpc-pips">${Array.from(
          { length: 5 },
          (_, k) => `<i class="${k < lv ? 'on' : ''}"></i>`
        ).join('')}</div>`
      : `<span class="mpc-price">¥${fmtNum(value(s, t))}</span>`
    : `<span class="mpc-kind">${group === 'evt' ? '事件' : '设施'}</span>`;
  const ico = ICONS[iconKey(s, t)];
  const cls = [
    'mp-tile',
    'mpc-tile',
    'is-' + group,
    big ? 'is-big' : '',
    size ? 'is-' + size : '',
    badge ? 'has-' + badge.cls : '',
    t.id === focusId ? 'is-sel' : '',
    aheadSet.has(t.id) ? 'is-ahead' : '',
    t.id === fxTile ? 'is-fx' : '',
    lot?.loan ? 'is-loan' : '',
    lot?.sealed ? 'is-sealed' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const bigTag = big && (size === 'wide' || size === 'tall')
    ? '<span class="mpc-big-tag">2×2</span>'
    : big && !badge
      ? '<span class="mpc-big-tag is-top">2×2</span>'
      : '';
  const tileName = fullName(t);
  const body =
    big && size === 'wide'
      ? `<span class="mpc-ico">${ico}</span><div class="mpc-big-info"><span class="mpc-name">${tileName}</span>${foot}</div>${bigTag}`
      : `<span class="mpc-ico">${ico}</span><span class="mpc-name">${tileName}</span>${foot}${bigTag}`;
  return `<button type="button" class="${cls}" data-mp="tile" data-value="${t.id}" data-tile="${t.id}" style="grid-row:${r};grid-column:${c}" aria-label="${place(t)}">${
    ownerStripe ? `<i class="mpc-stripe" style="${ownerStripe}"></i>` : '<i class="mpc-stripe"></i>'
  }${ent}${toks}${body}</button>`;
}

function renderCenterCard(s, focusId) {
  const t = board(s)[focusId] || board(s)[0];
  const lot = s.plots[t.id];
  const owner = lot ? s.players[lot.owner] : null;
  const ownLabel = owner
    ? `${name(owner)}${lot.chain ? '·连锁' : ''}·Lv.${lot.level}${lot.loan ? '(抵)' : lot.sealed ? '(封)' : ''}`
    : isProperty(t)
      ? '无主空地'
      : tileKindGroup(t) === 'evt'
        ? '事件格'
        : '公共设施';
  const ownCls = owner ? `is-own-${owner.id}` : '';
  const badge = badgeForTile(s, t.id);
  const herePlayers = s.players.filter((p) => !p.out && p.pos === t.id);
  const rows = [];
  if (badge) {
    rows.push(
      `<div class="mpc-on-row is-${badge.cls}"><b class="mpc-on-tag">【${badge.label}】</b><span>${badge.desc}</span></div>`
    );
  }
  herePlayers.forEach((p) => {
    rows.push(
      `<div class="mpc-on-row"><span class="mpc-tok ${p.id === 0 ? 'is-me' : ''}" style="background:var(--spa-seat-${p.id})">${
        p.id === 0 ? '你' : p.id
      }</span><b class="mpc-on-tag">${name(p)}</b><span>${p.god ? p.god + '·' + p.days + '天' : '现金 ¥' + fmtNum(p.cash)}</span></div>`
    );
  });
  const stats = isProperty(t)
    ? `<div class="mpc-stats">
        <div class="mpc-stat"><span>估值</span><b>¥${fmtNum(value(s, t))}</b></div>
        <div class="mpc-stat"><span>租金</span><b>${owner ? '¥' + fmtNum(rent(s, t)) : '免租'}</b></div>
      </div>`
    : `<div class="mpc-stats">
        <div class="mpc-stat"><span>类型</span><b>${sites[t.kind] || '地标'}</b></div>
        <div class="mpc-stat"><span>过路费</span><b>免租</b></div>
      </div>`;
  const desc = owner
    ? lot.type === 'park'
      ? '大公园（固定1级），免收过路费。'
      : lot.type === 'gas'
        ? '加油站：路过或停留按骰数收油费。'
        : `${owner.id === 0 ? '自家地产' : name(owner) + '名下地产'}，点此查看详情或操作。`
    : isProperty(t)
      ? t.plaza
        ? '2×2 四格大型商业空地，可建旅馆/商场/研究所/公园/加油站。'
        : '普通 1 格空地，可建住宅或商业连锁店。'
      : `${place(t)}，停留触发对应功能或事件。`;
  return `<div class="mpc-center">
    <div class="mpc-det-hd">
      <div class="mpc-det-ti">${ICONS[iconKey(s, t)]}<span>${place(t)}</span>${t.plaza ? '<em class="mpc-big-pill">2×2</em>' : ''}</div>
      <span class="mpc-own ${ownCls}">${ownLabel}</span>
    </div>
    <div class="mpc-det-desc">${desc}</div>
    ${stats}
    ${rows.length ? `<div class="mpc-on"><div class="mpc-on-lbl">此格当前在场</div>${rows.join('')}</div>` : ''}
    <button type="button" class="mpc-det-btn" data-mp="tile" data-value="${t.id}">查看详情</button>
  </div>`;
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
  return `<div class="mpc-ahead"><div class="mpc-ahead-hd"><span>前方 1–6 步预警</span><span>点格直看详情</span></div><div class="mpc-ahead-row">${chips.join('')}</div></div>`;
}

function renderOverview(s, focusId) {
  const tiles = board(s);
  const items = tiles
    .map((t) => {
      const lot = s.plots[t.id];
      const badge = badgeForTile(s, t.id);
      const herePlayers = s.players.filter((p) => !p.out && p.pos === t.id);
      const stripe = lot ? `background:var(--spa-seat-${lot.owner})` : '';
      const flags =
        (badge ? `<span class="mpc-ov-b is-${badge.cls}">${badge.label}</span>` : '') +
        herePlayers
          .map(
            (p) =>
              `<span class="mpc-tok mpc-ov-t ${p.id === 0 ? 'is-me' : ''}" style="background:var(--spa-seat-${p.id})">${
                p.id === 0 ? '你' : p.id
              }</span>`
          )
          .join('');
      return `<button type="button" class="mpc-ov-item ${t.plaza ? 'is-big' : ''} ${t.id === focusId ? 'is-sel' : ''}" data-mp="tile" data-value="${t.id}">
        <i class="mpc-stripe" style="${stripe}"></i>
        <span class="mpc-ov-name">${shortName(t, 6)}${t.plaza ? '·2×2' : ''}</span>
        <span class="mpc-ov-sub">${lot ? name(s.players[lot.owner]) + ' Lv.' + lot.level : sites[t.kind] || '地标'}</span>
        ${flags ? `<span class="mpc-ov-flags">${flags}</span>` : ''}
      </button>`;
    })
    .join('');
  return `<div class="mpc-ov-wrap"><div class="mpc-ov-hd"><span>${maps[s.map].name} 全图总览（${tiles.length} 格）</span><span>点任意格选目标/看详情</span></div><div class="mpc-ov-grid">${items}</div></div>`;
}

export function createMap(stage, s) {
  const view = stage.querySelector('.mp-view');
  const mini = stage.querySelector('.mp-mini');
  const edges = stage.querySelector('.mp-edges');
  if (mini) mini.hidden = true;
  if (edges) edges.hidden = true;

  let overview = false;
  let followId = null; // null => follow s.turn
  let windowOffset = 0; // manual drag/pan offset along the road
  let lastTurnKey = `${s.turn}:${s.players[s.turn]?.pos ?? 0}`;
  let lastState = s;
  let fxTile = null;
  let fxTimer = 0;
  let popEl = null;
  let popTimer = 0;
  let didDrag = false;
  let dragStart = null;
  let dragLastOffset = 0;
  const abort = new AbortController();

  view.classList.add('mpc-view');
  view.innerHTML = `<div class="mpc-root"></div><div class="mpc-float" hidden></div>`;
  const root = view.querySelector('.mpc-root');
  popEl = view.querySelector('.mpc-float');

  function getFocusPlayer(st) {
    if (followId != null && st.players[followId] && !st.players[followId].out) return st.players[followId];
    return st.players[st.turn] || st.players[0];
  }

  function panBy(delta) {
    const len = board(lastState).length;
    if (!len) return;
    windowOffset = ((windowOffset + delta) % len + len) % len;
    render(lastState);
  }

  function render(st) {
    lastState = st;
    if (overview) {
      patchHtml(root, renderOverview(st, getFocusPlayer(st).pos));
      return;
    }
    const tiles = board(st);
    const len = tiles.length;
    const focusPlayer = getFocusPlayer(st);
    const centerId = ((focusPlayer.pos + windowOffset) % len + len) % len;
    const focusId = focusPlayer.pos;
    const winTiles = walkWindow(st, centerId, RING_SLOTS.length);
    const placed = layoutRing(winTiles);
    const guides = routeGuide(st, 6);
    const aheadSet = new Set(guides.map((g) => g.to));
    const panLabel = windowOffset ? `· 已浏览${windowOffset}格` : '';
    const html =
      `<div class="mpc-board">${placed.map((item) => renderTileCard(st, item, aheadSet, focusId, fxTile)).join('')}${renderCenterCard(st, focusId)}</div>` +
      `<div class="mpc-legend">` +
      `<button type="button" class="mpc-pan" data-mpc-pan="-6" aria-label="向前翻看">◀ 上段</button>` +
      `<span class="mpc-lg"><i style="background:var(--spa-gold)"></i>双格</span>` +
      `<span class="mpc-lg"><i style="background:#10b981"></i>神</span>` +
      `<span class="mpc-lg"><i style="background:#a855f7"></i>恶神</span>` +
      `<span class="mpc-lg"><i style="background:#e11d48"></i>恶人</span>` +
      `<span class="mpc-lg"><i style="background:#f59e0b"></i>狗</span>` +
      `<button type="button" class="mpc-pan" data-mpc-pan="6" aria-label="向后翻看">下段 ▶</button>` +
      `</div>` +
      (panLabel ? `<div class="mpc-pan-tip">拖动棋盘可继续浏览 ${panLabel}（点「跟人」回当前位置）</div>` : '') +
      renderAheadBar(st);
    patchHtml(root, html);
  }

  // Tap browse buttons + drag/swipe anywhere on the card board to scroll along the full map road.
  view.addEventListener(
    'click',
    (e) => {
      const btn = e.target.closest?.('[data-mpc-pan]');
      if (!btn) return;
      e.stopPropagation();
      panBy(Number(btn.dataset.mpcPan) || 0);
    },
    { signal: abort.signal, capture: true }
  );
  view.addEventListener(
    'pointerdown',
    (e) => {
      if (overview) return;
      if (e.target.closest?.('.mpc-center, .mpc-pan, .mpc-ahead')) return;
      didDrag = false;
      dragStart = { x: e.clientX, y: e.clientY };
      dragLastOffset = windowOffset;
    },
    { signal: abort.signal }
  );
  view.addEventListener(
    'pointermove',
    (e) => {
      if (!dragStart || overview) return;
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 16) return;
      didDrag = true;
      const primary = Math.abs(dx) >= Math.abs(dy) ? -dx : -dy;
      const step = Math.round(primary / 28);
      const len = board(lastState).length;
      const nextOffset = ((dragLastOffset + step) % len + len) % len;
      if (nextOffset !== windowOffset) {
        windowOffset = nextOffset;
        render(lastState);
      }
    },
    { signal: abort.signal }
  );
  const endDrag = () => {
    if (!dragStart) return;
    dragStart = null;
    if (didDrag) setTimeout(() => { didDrag = false; }, 60);
  };
  view.addEventListener('pointerup', endDrag, { signal: abort.signal });
  view.addEventListener('pointercancel', endDrag, { signal: abort.signal });
  view.addEventListener('pointerleave', endDrag, { signal: abort.signal });

  return {
    update(next) {
      const key = `${next.turn}:${next.players[next.turn]?.pos ?? 0}`;
      if (key !== lastTurnKey) {
        lastTurnKey = key;
        if (followId == null) windowOffset = 0;
      }
      render(next);
    },
    locate(id) {
      overview = false;
      followId = id;
      windowOffset = 0;
      render(lastState);
    },
    follow() {
      overview = false;
      followId = null;
      windowOffset = 0;
      render(lastState);
    },
    toggle() {
      overview = !overview;
      render(lastState);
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
      render(lastState);
      fxTimer = setTimeout(() => {
        fxTile = null;
        render(lastState);
      }, 550);
    },
    destroy() {
      abort.abort();
      clearTimeout(fxTimer);
      clearTimeout(popTimer);
      view.classList.remove('mpc-view');
      view.innerHTML = '';
      if (mini) mini.hidden = false;
      if (edges) edges.hidden = false;
    },
  };
}
