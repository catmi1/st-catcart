const query = new URL(import.meta.url).search;
const { zoom, zoomIdentity, select } = await import(
  new URL(`../../../vendor/d3-zoom.mjs${query}`, import.meta.url).href
);
const { maps, board, sites, tileLabel, isProperty, routeGuide, choices, gridPoint } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { ICONS } = await import(new URL(`./icons.js${query}`, import.meta.url).href);
const { badGod, arcadeGames } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { name } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);
const { value, rent, buildingAt } = await import(new URL(`../engine/economy.js${query}`, import.meta.url).href);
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

// Fixed 45° rotation maps every (±1, ±1) isometric road step onto a pure horizontal/vertical square grid!
const STEP = 90; // grid cell pitch (px) — leaves a crisp 20px/22px road channel for directional arrows
const CARD_W = 70;
const CARD_H = 68;
const PAD = 110;

const fmtNum = (n) => Math.round(n).toLocaleString('en-US');
const shortGod = (g) => g;
const tileKindGroup = (t) => {
  if (isProperty(t)) return 'land';
  if (['chance', 'fate', 'chest', 'gift', 'points', 'card', 'news'].includes(t.kind)) return 'evt';
  return 'spec';
};
const iconKey = (s, t) => {
  const lot = buildingAt(s, t.id);
  if (lot?.chain) return 'chain';
  if (lot?.type && ICONS[lot.type]) return lot.type;
  if (t.plaza) return 'estate';
  return ICONS[t.kind] ? t.kind : 'land';
};

export function badgeForTile(s, tileId) {
  const spirit = s.spirits[tileId], trap = s.traps[tileId];
  const labels = [trap, spirit, ...s.roamers.filter((r) => r.pos === tileId).map((r) => r.kind)].filter(Boolean);
  if (!labels.length) return null;
  const danger = labels.find((label) => label !== spirit || badGod(spirit));
  const first = danger || spirit;
  const [cls, ico] = trap
    ? trap === '地雷'
      ? ['mine', 'mine']
      : trap === '定时炸弹'
        ? ['bomb', 'bomb']
        : ['trap', 'cone']
    : first === spirit ? (danger ? ['evil', 'mask'] : ['god', 'star'])
    : first === '恶犬' ? ['dog', 'paw'] : ['thief', 'mask'];
  const short = first === spirit ? shortGod(first) : first === '定时炸弹' ? '炸弹' : first;
  const label = labels.length > 1 ? short + ' +' + (labels.length - 1) : short;
  return { cls, ico, label, title: labels.join('、') };
}

const FAC_KINDS = new Set(['hospital', 'jail', 'bank', 'shop', 'magic', 'airport', 'port', 'arcade', 'lottery']);
const DIR_ARROW_SVG = {
  R: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10h12M11 5l5 5-5 5"/></svg>',
  L: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 10H4M9 5l-5 5 5 5"/></svg>',
  D: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4v12M5 11l5 5 5-5"/></svg>',
  U: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 16V4M5 9l5-5 5 5"/></svg>',
};

// Compute permanent fixed world coordinates: every road tile is uniform 70x68, and every plaza & facility is uniform 2x2!
export function buildLayout(map) {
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
  const occ = new Set();
  const tileCoords = new Map();
  for (const t of map.tiles) {
    const [c, r] = gridPoint(t);
    tileCoords.set(t.id, [c, r]);
    occ.add(`${c},${r}`);
    expand(c, r);
    if (t.plaza) {
      for (const cell of t.plaza.cells) {
        const [pc, pr] = gridPoint(cell);
        occ.add(`${pc},${pr}`);
        expand(pc, pr);
      }
    }
  }
  const midC = (minC + maxC) / 2;
  const midR = (minR + maxR) / 2;

  // MRV placement: give ALL public facilities a uniform 2x2 square on free adjacent cells (with orthogonal quadrant fallback for 4-way crossroads).
  const facilityPlans = new Map();
  const getOptions = (t) => {
    const [c, r] = tileCoords.get(t.id);
    const opts = [];
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (dc !== 0) {
        for (const sr of [0, -1]) {
          const cells = [[c + dc, r + sr], [c + dc * 2, r + sr], [c + dc, r + sr + 1], [c + dc * 2, r + sr + 1]];
          if (cells.every(([x, y]) => !occ.has(`${x},${y}`))) {
            opts.push({ dc, dr, cells, diag: false, score: Math.hypot(c + dc * 1.5 - midC, r + sr + 0.5 - midR) });
          }
        }
      } else {
        for (const sc of [0, -1]) {
          const cells = [[c + sc, r + dr], [c + sc, r + dr * 2], [c + sc + 1, r + dr], [c + sc + 1, r + dr * 2]];
          if (cells.every(([x, y]) => !occ.has(`${x},${y}`))) {
            opts.push({ dc, dr, cells, diag: false, score: Math.hypot(c + sc + 0.5 - midC, r + dr * 1.5 - midR) });
          }
        }
      }
    }
    if (!opts.length) {
      for (const [dc, dr] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const cells = [[c + dc, r + dr], [c + dc * 2, r + dr], [c + dc, r + dr * 2], [c + dc * 2, r + dr * 2]];
        if (cells.every(([x, y]) => !occ.has(`${x},${y}`))) {
          opts.push({ dc, dr, cells, diag: true, score: Math.hypot(c + dc * 1.5 - midC, r + dr * 1.5 - midR) });
        }
      }
    }
    return opts;
  };
  const remaining = new Set(map.tiles.filter((t) => FAC_KINDS.has(t.kind)));
  while (remaining.size) {
    let bestT = null,
      bestOpts = null;
    for (const t of remaining) {
      const opts = getOptions(t);
      if (!bestT || opts.length < bestOpts.length) {
        bestT = t;
        bestOpts = opts;
      }
    }
    remaining.delete(bestT);
    if (bestOpts.length) {
      bestOpts.sort((a, b) => b.score - a.score);
      const pick = bestOpts[0];
      for (const [x, y] of pick.cells) {
        occ.add(`${x},${y}`);
        expand(x, y);
      }
      facilityPlans.set(bestT.id, pick);
    }
  }

  const width = (maxC - minC + 1) * STEP + PAD * 2;
  const height = (maxR - minR + 1) * STEP + PAD * 2;
  const pos = (c, r) => [PAD + (c - minC) * STEP + STEP / 2, PAD + (r - minR) * STEP + STEP / 2];

  const nodes = map.tiles.map((t) => {
    const [c, r] = tileCoords.get(t.id);
    const [x, y] = pos(c, r);
    let plazaRect = null;
    if (t.plaza) {
      const pcs = t.plaza.cells.map((cell) => gridPoint(cell));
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
    let facilityRect = null;
    const plan = facilityPlans.get(t.id);
    if (plan) {
      const c0 = Math.min(...plan.cells.map((p) => p[0]));
      const r0 = Math.min(...plan.cells.map((p) => p[1]));
      const [px0, py0] = pos(c0, r0);
      const pad = 12; // 156x156 crisp uniform 2x2 square inside 180x180 cell block
      const dir = plan.diag ? (plan.dc > 0 ? 'R' : 'L') : plan.dc > 0 ? 'R' : plan.dc < 0 ? 'L' : plan.dr > 0 ? 'D' : 'U';
      facilityRect = {
        x: px0 - STEP / 2 + pad,
        y: py0 - STEP / 2 + pad,
        w: STEP * 2 - pad * 2,
        h: STEP * 2 - pad * 2,
        dc: plan.dc,
        dr: plan.dr,
        diag: plan.diag,
        dir,
      };
    }
    return {
      tile: t,
      c,
      r,
      x,
      y,
      left: x - CARD_W / 2,
      top: y - CARD_H / 2,
      w: CARD_W,
      h: CARD_H,
      fx: x,
      fy: y,
      plazaRect,
      facilityRect,
    };
  });

  // Road links SVG (solid for road, dashed for sea/air crossings where grid distance > 1.5).
  const linkPaths = [];
  const facLinkPaths = [];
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
    if (node.facilityRect) {
      const fr = node.facilityRect;
      if (!fr.diag) {
        if (fr.dc !== 0) {
          const edgeX = fr.dc > 0 ? fr.x : fr.x + fr.w;
          facLinkPaths.push(
            `<line class="mpw-fac-link is-fac-${t.kind}" x1="${node.x}" y1="${node.y}" x2="${edgeX}" y2="${node.y}"/>`
          );
        } else {
          const edgeY = fr.dr > 0 ? fr.y : fr.y + fr.h;
          facLinkPaths.push(
            `<line class="mpw-fac-link is-fac-${t.kind}" x1="${node.x}" y1="${node.y}" x2="${node.x}" y2="${edgeY}"/>`
          );
        }
      } else {
        // Strict 90° orthogonal corridor through the open gap at a 4-way crossroads (zero diagonals!).
        const gapX = node.x + fr.dc * (STEP / 2);
        const edgeX = fr.dc > 0 ? fr.x : fr.x + fr.w;
        const edgeY = fr.dr > 0 ? fr.y + 18 : fr.y + fr.h - 18;
        facLinkPaths.push(
          `<polyline class="mpw-fac-link is-fac-${t.kind}" fill="none" points="${node.x},${node.y} ${gapX},${node.y} ${gapX},${edgeY} ${edgeX},${edgeY}"/>`
        );
      }
    }
  }
  return {
    width,
    height,
    nodes,
    linksSvg: `<svg class="mpw-links" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">${linkPaths.join('')}</svg>`,
    facilityLinksSvg: `<svg class="mpw-fac-links" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">${facLinkPaths.join('')}</svg>`,
  };
}

export function renderCardHtml(s, node, aheadSet, focusId, fxTile) {
  const t = node.tile;
  const lot = buildingAt(s, t.id);
  const group = tileKindGroup(t);
  const badge = badgeForTile(s, t.id);
  const herePlayers = s.players.filter((p) => p.pos === t.id);
  const hasFacBlock = !!node.facilityRect;
  const renderToks = (list) =>
    list.length
      ? `<div class="mpc-toks">${list
          .map(
            (p) =>
              `<span class="mpc-tok ${p.id === 0 ? 'is-me' : ''}" style="background:var(--spa-seat-${p.id})">${
                p.out ? '乞' : ['你', '橘', '茶', '芋'][p.id] || p.id
              }</span>`
          )
          .join('')}</div>`
      : '';
  // Hospitalized / jailed players sit right ON the big 2x2 Hospital/Jail block; active walkers glide smoothly along the street!
  const insidePlayers =
    hasFacBlock && (t.kind === 'hospital' || t.kind === 'jail')
      ? herePlayers.filter((p) => !p.out && p[t.kind] > 0)
      : [];
  const roadPlayers = insidePlayers.length
    ? herePlayers.filter((p) => !insidePlayers.includes(p))
    : herePlayers;
  const roadToks = renderToks(roadPlayers);
  const facToks = renderToks(insidePlayers);
  const ent = badge
    ? `<span class="mpc-ent is-${badge.cls}" title="${badge.title}">${ICONS[badge.ico]}<b>${badge.label}</b></span>`
    : '';
  const stripe = lot?.owner != null ? `style="background:var(--spa-seat-${lot.owner})"` : '';
  const lv = lot?.level || 0;
  const status = lot?.loan ? '已抵押' : lot?.closed ? '查封中' : s.cleared?.[t.id] ? '已清空' : s.districts?.[t.district] > 0 && !t.plaza ? '租金翻倍' : '';
  const foot = status ? `<span class="mpc-price">${status}</span>` : isProperty(t)
    ? lot
      ? `<div class="mpc-pips">${Array.from(
          { length: 5 },
          (_, k) => `<i class="${k < lv ? 'on' : ''}"></i>`
        ).join('')}</div>`
      : `<span class="mpc-price">¥${fmtNum(value(s, t))}</span>`
    : '';
  const ico = ICONS[iconKey(s, t)];
  const cls = [
    'mp-tile',
    'mpw-card',
    'mpc-tile',
    'is-' + group,
    group === 'spec' ? 'is-fac-' + t.kind : '',
    hasFacBlock ? 'is-fac-gate' : '',
    badge ? 'has-' + badge.cls : '',
    t.id === focusId ? 'is-sel' : '',
    aheadSet.has(t.id) ? 'is-ahead' : '',
    t.id === fxTile ? 'is-fx' : '',
    lot?.loan ? 'is-loan' : '',
    lot?.closed ? 'is-sealed' : '',
    t.plaza ? 'is-plaza-entry' : '',
    roadPlayers.length >= 3 ? 'is-crowded' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const ownerAttr = lot?.owner != null ? ` data-owner="${lot.owner}"` : '';
  const roadIco = hasFacBlock ? DIR_ARROW_SVG[node.facilityRect.dir] : ico;
  const mainCard = `<button type="button" class="${cls}"${ownerAttr} data-mp="tile" data-value="${t.id}" data-tile="${t.id}" style="left:${node.left}px;top:${node.top}px;width:${node.w}px;height:${node.h}px" aria-label="${tileLabel(t)}${badge ? '，' + badge.title : ''}"><i class="mpc-stripe" ${stripe}></i>${ent}${roadToks}<span class="mpc-ico">${roadIco}</span><span class="mpc-name">${tileLabel(t)}</span>${foot}</button>`;

  let extraCard = '';
  if (node.plazaRect) {
    // Render the true fixed 2×2 giant commercial landmark block right on its real 4 grid squares!
    const pr = node.plazaRect;
    const pOwner = lot?.owner != null ? name(s.players[lot.owner]) : '无主';
    const pRent = status || (lot?.owner == null ? '地价 ¥' + fmtNum(value(s, t))
      : lot.project ? lot.project.card + ' · 余' + lot.project.remaining + '回合'
      : ({ plot: '再到可建设', gas: '落点收油费', mall: '消费转盘', hotel: '住宿转盘', park: '免费', lab: '可研发' })[lot.type]);
    const pTitle = sites[lot?.type || 'estate'];
    const pCls = [
      'mp-tile',
      'mpw-plaza',
      'mpc-tile',
      'is-big',
      lot?.loan ? 'is-loan' : '',
      t.id === focusId ? 'is-sel' : '',
      aheadSet.has(t.id) ? 'is-ahead' : '',
    ]
      .filter(Boolean)
      .join(' ');
    extraCard = `<button type="button" class="${pCls}"${ownerAttr} data-mp="tile" data-value="${t.id}" style="left:${pr.x}px;top:${pr.y}px;width:${pr.w}px;height:${pr.h}px" aria-label="${tileLabel(t)}"><i class="mpc-stripe" ${stripe}></i><span class="mpw-plaza-ico">${ico}</span><span class="mpw-plaza-name">${tileLabel(t)}</span><span class="mpw-plaza-sub">${pTitle}${lv ? ' Lv.' + lv : ''} · ${pOwner}</span><span class="mpw-plaza-val">${pRent}</span></button>`;
  } else if (node.facilityRect) {
    const fr = node.facilityRect;
    const title = tileLabel(t);
    const sub =
      t.kind === 'hospital'
        ? '住院疗伤 · 雇佣人手'
        : t.kind === 'jail'
          ? '服刑禁足 · 保释恶人'
          : t.kind === 'bank'
            ? '存取款 · 免息贷款'
            : t.kind === 'shop'
              ? '点券买卡 · 九折回收'
              : t.kind === 'magic'
                ? '免费 · 12 种魔法'
                : t.kind === 'airport'
                  ? '跨区直飞航线'
                  : t.kind === 'port'
                    ? '跨海轮渡航线'
                    : t.kind === 'lottery'
                      ? '每月 15 日开奖'
                      : '三款小游戏赢点券';
    let valHtml = '';
    if (t.kind === 'hospital' || t.kind === 'jail') {
      const inside = s.players.filter((p) => !p.out && p[t.kind] > 0).map((p) => name(p));
      const val = inside.length
        ? (t.kind === 'hospital' ? '住院：' : '服刑：') + inside.join('、')
        : t.kind === 'hospital'
          ? '当前无人住院'
          : '当前无人服刑';
      valHtml = `<span class="mpw-fac-val ${inside.length ? 'is-busy' : ''}">${val}</span>`;
    } else if (t.kind === 'lottery') {
      valHtml = `<span class="mpw-fac-val is-busy">奖池 ¥${fmtNum(s.lottery?.pool || 0)}</span>`;
    } else if (t.kind === 'arcade' && t.game) {
      valHtml = `<span class="mpw-fac-val">${arcadeGames[t.game]}</span>`;
    }
    const fCls = [
      'mp-tile',
      'mpw-facility',
      'mpc-tile',
      'is-fac-' + t.kind,
      t.id === focusId ? 'is-sel' : '',
      aheadSet.has(t.id) ? 'is-ahead' : '',
    ]
      .filter(Boolean)
      .join(' ');
    extraCard = `<button type="button" class="${fCls}" data-mp="tile" data-value="${t.id}" style="left:${fr.x}px;top:${fr.y}px;width:${fr.w}px;height:${fr.h}px" aria-label="${title}"><i class="mpc-stripe"></i>${facToks}<span class="mpw-fac-ico">${ico}</span><span class="mpw-fac-name">${title}</span><span class="mpw-fac-sub">${sub}</span>${valHtml}</button>`;
  }
  return extraCard + mainCard;
}

export function renderAheadBar(s, guides = routeGuide(s)) {
  const chips = [];
  for (const { step, to: id } of guides) {
    const t = board(s)[id];
    const lot = s.plots[id];
    const badge = badgeForTile(s, id);
    const status = lot?.loan ? '抵押' : lot?.closed ? '查封'
      : s.vacant?.[id] ? '待售' : lot?.type === 'plot' ? '未建' : lot ? (lot.owner ? '敌地' : '自家') : t.plaza ? '商业地' : isProperty(t) ? '空地' : '';
    const cls = badge ? (badge.cls === 'god' ? 'is-perk' : 'is-risk')
      : status === '敌地' ? 'is-risk' : status === '自家' ? 'is-perk' : '';
    const sub = badge?.label || (s.cleared[id] ? '已空' : status);
    chips.push(
      `<button type="button" class="mpc-chip ${cls}" data-mp="tile" data-value="${id}"><span class="mpc-chip-top"><i class="mpc-step-dot">${step}</i>${sub ? `<em>${sub}</em>` : ''}</span><b>${tileLabel(t)}</b></button>`
    );
  }
  return `<div class="mpc-ahead"><div class="mpc-ahead-row">${chips.join('')}</div></div>`;
}

export function renderGuides(layout, st, guides = routeGuide(st)) {
  const activePlayer = st.players[st.turn] || st.players[0];
  const limit = st.left > 0 ? Math.min(6, st.left) : 6;
  const primarySteps = guides.filter((g) => g.step <= limit);
  const bg = [];
  const fg = [];
  const drawnEdges = new Set();
  const badgedTiles = new Set();
  const aheadIds = new Set();
  const arrowPoly = (a, b, cls) => {
    const dist = Math.hypot(b.c - a.c, b.r - a.r);
    if (dist > 1.5) return '';
    let mx = (a.x + b.x) / 2;
    let my = (a.y + b.y) / 2;
    if (a.y === b.y) {
      mx = a.x < b.x ? (a.left + a.w + b.left) / 2 : (b.left + b.w + a.left) / 2;
    } else if (a.x === b.x) {
      // Leave room for the bottom-center step pill on the upper tile in vertical corridors.
      my = a.y < b.y ? b.top - 7 : a.top - 7;
    }
    const deg = Math.round((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
    return `<g class="${cls}" transform="translate(${mx} ${my}) rotate(${deg})"><path d="M-5.5 -6.8 L7 0 L-5.5 6.8 L-2.4 0 Z"/></g>`;
  };
  const badgeAt = (node, step, cls) => {
    const bx = node.left + node.w / 2;
    const by = node.top + node.h + 2;
    return `<g class="mpw-step-badge ${cls}" transform="translate(${bx} ${by})"><rect x="-14" y="-7" width="28" height="14" rx="7"/><text y="3.3" text-anchor="middle">${step}步</text></g>`;
  };
  for (const { from, to, step } of primarySteps) {
    const a = layout.nodes[from];
    const b = layout.nodes[to];
    if (!a || !b) continue;
    aheadIds.add(to);
    const ek = `${from}->${to}`;
    if (!drawnEdges.has(ek)) {
      drawnEdges.add(ek);
      const dist = Math.hypot(b.c - a.c, b.r - a.r);
      if (dist <= 1.5) {
        bg.push(`<line class="mpw-guide-road" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`);
        fg.push(arrowPoly(a, b, 'mpw-guide-arrow'));
      }
    }
    if (!badgedTiles.has(to)) {
      badgedTiles.add(to);
      fg.push(badgeAt(b, step, st.left > 0 && step === limit ? 'is-land' : ''));
    }
  }
  // Trace EVERY other legal branch (including secondary exits at any fork!) up to `limit` steps!
  const queue = [{ pos: activePlayer.pos, prev: activePlayer.prev, reverse: activePlayer.reverse, step: 0 }];
  const visitedState = new Set([`${activePlayer.pos}:${activePlayer.prev}:0`]);
  while (queue.length) {
    const cur = queue.shift();
    if (cur.step >= limit) continue;
    const exits = choices(st, cur);
    for (const to of exits) {
      const nextStep = cur.step + 1;
      const a = layout.nodes[cur.pos];
      const b = layout.nodes[to];
      if (!a || !b) continue;
      aheadIds.add(to);
      const ek = `${cur.pos}->${to}`;
      if (!drawnEdges.has(ek)) {
        drawnEdges.add(ek);
        const dist = Math.hypot(b.c - a.c, b.r - a.r);
        if (dist <= 1.5) {
          bg.push(`<line class="mpw-guide-alt-road" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`);
          fg.push(arrowPoly(a, b, 'mpw-guide-alt-arrow'));
        }
      }
      if (!badgedTiles.has(to)) {
        badgedTiles.add(to);
        fg.push(badgeAt(b, nextStep, st.left > 0 && nextStep === limit ? 'is-alt is-land' : 'is-alt'));
      }
      if (st.traps[to] === '路障') continue;
      const sk = `${to}:${cur.pos}:${nextStep}`;
      if (!visitedState.has(sk)) {
        visitedState.add(sk);
        queue.push({ pos: to, prev: cur.pos, reverse: false, step: nextStep });
      }
    }
  }
  return { bg: bg.join(''), fg: fg.join(''), aheadIds };
}

export function createMap(stage, s, { onOverviewChange } = {}) {
  const view = stage.querySelector('.mp-view');
  const map = maps[s.map];
  const layout = buildLayout(map);

  view.classList.add('mpw-view');
  view.innerHTML =
    `<div class="mpw-canvas-wrap"><div class="mpw-world" style="width:${layout.width}px;height:${layout.height}px">${layout.linksSvg}${layout.facilityLinksSvg}<svg class="mpw-guides-bg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" aria-hidden="true"></svg><div class="mpw-cards"></div><svg class="mpw-guides-fg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" aria-hidden="true"></svg><div class="mpw-fx-layer" aria-hidden="true"></div></div><div class="mpc-float" hidden></div></div>`;

  const wrapEl = view.querySelector('.mpw-canvas-wrap');
  const worldEl = view.querySelector('.mpw-world');
  const guidesBgEl = view.querySelector('.mpw-guides-bg');
  const cardsEl = view.querySelector('.mpw-cards');
  const guidesFgEl = view.querySelector('.mpw-guides-fg');
  const fxLayerEl = view.querySelector('.mpw-fx-layer');
  const popEl = view.querySelector('.mpc-float');

  let overview = false;
  let follow = true;
  let destroyed = false;
  let dragging = false;
  let didDrag = false;
  let dragTimer = 0;
  let dragStart = zoomIdentity;
  let fxTile = null;
  let fxTimer = 0;
  let fxTimers = [];
  let popTimer = 0;
  let lastState = s;
  let userScale = 0.88;
  let lastTurnKey = `${s.turn}:${s.players[s.turn]?.pos ?? 0}`;
  let lastMotionRef = null;
  let lastRouteKey = '';
  let lastVisualOverview = false;
  let curT = { x: 0, y: 0, k: 1 };
  let goalT = null;
  let glideTau = 115;
  let glideRaf = 0;
  let glideLast = 0;
  let cachedW = 0;
  let cachedH = 0;

  function clearFxTimers() {
    clearTimeout(fxTimer);
    fxTimer = 0;
    for (const id of fxTimers) clearTimeout(id);
    fxTimers = [];
  }

  const FX_SVG = {
    mine: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="5" fill="currentColor" fill-opacity=".28"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M18.4 5.6l-2.2 2.2M7.8 16.2l-2.2 2.2"/></svg>',
    cone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M12 4L5 20h14L12 4Z" fill="currentColor" fill-opacity=".24"/><path d="M8.5 12h7M7 16h10"/></svg>',
    bomb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="14" r="6" fill="currentColor" fill-opacity=".25"/><path d="M15 9l2.5-2.5M18 4v2M20 7h-2"/></svg>',
    robot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v3M6 8h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z" fill="currentColor" fill-opacity=".22"/><circle cx="9.5" cy="12.5" r="1.3" fill="currentColor" stroke="none"/><circle cx="14.5" cy="12.5" r="1.3" fill="currentColor" stroke="none"/><path d="M9 16h6"/></svg>',
    blast: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"><path d="M12 2l2.4 5.2L20 5l-2.2 5.6L23 13l-5.2 2.2L20 21l-5.6-2.2L12 23l-2.4-4.2L4 21l2.2-5.8L1 13l5.2-2.4L4 5l5.6 2.2Z" fill="currentColor" fill-opacity=".3"/></svg>',
    build: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
    wreck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L4 14h7l-1 8 10-12h-7l0-8Z" fill="currentColor" fill-opacity=".28"/></svg>',
    portal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="8" stroke-dasharray="4 3"/><circle cx="12" cy="12" r="3.5" fill="currentColor" fill-opacity=".3"/></svg>',
    skull: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a7.5 7.5 0 0 0-7.5 7.5c0 2.7 1.4 5 3.5 6.2V19a1.5 1.5 0 0 0 1.5 1.5h5A1.5 1.5 0 0 0 16 19v-2.3c2.1-1.2 3.5-3.5 3.5-6.2A7.5 7.5 0 0 0 12 3Z" fill="currentColor" fill-opacity=".22"/><circle cx="9.2" cy="11" r="1.4" fill="currentColor" stroke="none"/><circle cx="14.8" cy="11" r="1.4" fill="currentColor" stroke="none"/><path d="M10 17.5v3M14 17.5v3"/></svg>',
    cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 15h10.5a3.5 3.5 0 0 0 .4-7A5 5 0 0 0 8.2 6.8 3.8 3.8 0 0 0 7 15Z" fill="currentColor" fill-opacity=".24"/><path d="M12.5 15l-2 3.8h3l-1.5 3.2"/></svg>',
    hospital: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor" fill-opacity=".2"/><path d="M12 8v8M8 12h8"/></svg>',
    jail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><rect x="4" y="4" width="16" height="16" rx="2" fill="currentColor" fill-opacity=".18"/><path d="M9 4v16M15 4v16M4 12h16"/></svg>',
    paw: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="7.5" cy="8.5" r="2"/><circle cx="12" cy="6.2" r="2"/><circle cx="16.5" cy="8.5" r="2"/><path d="M12 11.2c-3.3 0-5.6 2.8-5.6 5.1 0 1.7 1.4 2.8 3 2.8 1.1 0 1.9-.5 2.6-.5s1.5.5 2.6.5c1.6 0 3-1.1 3-2.8 0-2.3-2.3-5.1-5.6-5.1Z"/></svg>',
    spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M12 3l2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3Z" fill="currentColor" fill-opacity=".28"/></svg>',
  };

  function classifyFx(tag = '', meta = {}) {
    if (tag === '机器娃娃' && meta.fxPath?.length) return { kind: 'robot', icon: 'robot', tone: 'cyan', label: '机器娃娃清扫' };
    if (tag === '核子飞弹') return { kind: 'nuke', icon: 'blast', tone: 'danger', label: '核弹轰炸', shake: true };
    if (tag === '飞弹' || meta.fxKind === 'blast') {
      const label = tag === '飞弹' ? '飞弹命中' : tag === '定时炸弹' ? '炸弹爆炸' : '地雷引爆';
      return { kind: 'blast', icon: 'blast', tone: 'danger', label, shake: true };
    }
    if (tag === '地雷') return { kind: 'trap', icon: 'mine', tone: 'amber', label: '埋下地雷' };
    if (tag === '路障') return { kind: 'trap', icon: 'cone', tone: 'amber', label: meta.fxKind === 'trap' ? '路障拦停' : '设下路障' };
    if (tag === '定时炸弹') return { kind: 'trap', icon: 'bomb', tone: 'amber', label: meta.fxKind === 'trap' ? '背上炸弹' : '放置炸弹' };
    if (tag.includes('死神')) return { kind: 'action', icon: 'skull', tone: 'evil', label: tag };
    if (/恶神|衰神|穷神|恶魔/.test(tag) && tag !== '恶魔卡') return { kind: 'action', icon: 'cloud', tone: 'evil', label: tag };
    if (/善神|财神|福神|天使|土地公/.test(tag) && tag !== '天使卡') return { kind: 'action', icon: 'spark', tone: 'god', label: tag };
    if (tag.includes('恶犬')) return { kind: 'action', icon: 'paw', tone: 'danger', label: tag };
    if (tag === '住院') return { kind: 'action', icon: 'hospital', tone: 'danger', label: tag };
    if (tag === '入狱' || tag === '坐牢') return { kind: 'action', icon: 'jail', tone: 'danger', label: tag };
    if (tag === '工程车') return { kind: 'wreck', icon: 'wreck', tone: meta.hostile ? 'danger' : 'good', label: '工程车拆楼', shake: true };
    if (['机器工人', '天使卡', '涨价卡', '购地卡', '改建卡'].includes(tag)) {
      const labels = { 机器工人: '加盖 +1 级', 天使卡: '全街加盖', 涨价卡: '全街涨价', 购地卡: '买下地产', 改建卡: '改建完成' };
      return { kind: 'build', icon: 'build', tone: 'good', label: labels[tag] || tag };
    }
    if (['拆屋卡', '怪兽卡', '恶魔卡', '查封卡'].includes(tag)) {
      const labels = { 拆屋卡: '拆屋受损', 怪兽卡: '怪兽夷平', 恶魔卡: '恶魔拆街', 查封卡: '查封 5 天' };
      return { kind: 'wreck', icon: 'wreck', tone: 'danger', label: labels[tag] || tag, shake: tag !== '查封卡' };
    }
    if (['传送机', '换地卡', '换屋卡', '请神卡'].includes(tag)) {
      const labels = { 传送机: '传送抵达', 换地卡: '交换产权', 换屋卡: '交换建筑', 请神卡: '请神附身' };
      return { kind: 'portal', icon: 'portal', tone: 'gold', label: labels[tag] || tag };
    }
    return { kind: 'action', icon: 'spark', tone: meta.hostile ? 'danger' : 'gold', label: tag || '生效' };
  }

  function renderBoardFx(tile, tag, meta = {}) {
    if (!fxLayerEl || destroyed) return;
    clearFxTimers();
    cardsEl.classList.remove('is-shaking');
    fxLayerEl.innerHTML = '';

    const spec = classifyFx(tag, meta);
    const centerNode = tile != null ? layout.nodes[tile] : null;

    if (spec.kind === 'robot') {
      const pathNodes = meta.fxPath.map((id) => layout.nodes[id]).filter(Boolean);
      if (!pathNodes.length) return;
      const clearedByTile = new Map((meta.fxCleared || []).map((c) => [c.tile, c.label]));
      const stepMs = 115;
      const trailHtml = pathNodes
        .map((n, i) => {
          const hitLabel = clearedByTile.get(n.tile.id);
          return `<div class="mpw-fx-sweep" style="left:${n.x}px;top:${n.y}px;animation-delay:${i * stepMs}ms"></div>` +
            (hitLabel
              ? `<div class="mpw-fx-cleared" style="left:${n.x}px;top:${n.y - 34}px;animation-delay:${i * stepMs + 50}ms">清除 ${hitLabel}</div>`
              : '');
        })
        .join('');
      const start = pathNodes[0];
      fxLayerEl.innerHTML =
        trailHtml +
        `<div class="mpw-fx-robot" style="transform:translate3d(${start.x}px,${start.y}px,0)">${FX_SVG.robot}</div>`;
      const botEl = fxLayerEl.querySelector('.mpw-fx-robot');
      pathNodes.forEach((n, i) => {
        if (i === 0) return;
        fxTimers.push(
          setTimeout(() => {
            if (destroyed || !botEl?.isConnected) return;
            botEl.style.transform = `translate3d(${n.x}px,${n.y}px,0)`;
            if (follow && !overview && (i === 3 || i === 6 || i === pathNodes.length - 1)) {
              const walkK = curT.k >= 0.62 && curT.k <= 1.2 ? curT.k : Math.max(0.75, userScale);
              focusNode(n, walkK, true, { fitPlaza: false, tau: 110 });
            }
          }, i * stepMs)
        );
      });
      fxTimer = setTimeout(() => {
        if (fxLayerEl && !destroyed) fxLayerEl.innerHTML = '';
      }, pathNodes.length * stepMs + 680);
      return;
    }

    const parts = [];
    const tileIds = [...new Set((meta.fxTiles?.length ? meta.fxTiles : tile != null ? [tile] : []).filter((id) => layout.nodes[id]))];

    if (meta.fxFrom != null && meta.fxFrom !== tile && layout.nodes[meta.fxFrom]) {
      const fn = layout.nodes[meta.fxFrom];
      parts.push(`<div class="mpw-fx-origin is-${spec.tone}" style="left:${fn.x}px;top:${fn.y}px"></div>`);
    }

    for (const id of tileIds) {
      const n = layout.nodes[id];
      if (!n) continue;
      parts.push(`<div class="mpw-fx-tile is-${spec.tone}" style="left:${n.x}px;top:${n.y}px"></div>`);
    }

    if (centerNode) {
      const rings =
        spec.kind === 'nuke'
          ? '<i class="r1"></i><i class="r2"></i><i class="r3"></i>'
          : spec.kind === 'blast' || spec.kind === 'trap'
            ? '<i class="r1"></i><i class="r2"></i>'
            : '<i class="r1"></i>';
      parts.push(
        `<div class="mpw-fx-burst is-${spec.kind} is-${spec.tone}" style="left:${centerNode.x}px;top:${centerNode.y}px">` +
          `<div class="mpw-fx-rings">${rings}</div>` +
          `<div class="mpw-fx-badge">${FX_SVG[spec.icon]}</div>` +
          `<div class="mpw-fx-callout">${spec.label}</div>` +
        `</div>`
      );
    }

    fxLayerEl.innerHTML = parts.join('');
    if (spec.shake) {
      void cardsEl.offsetWidth;
      cardsEl.classList.add('is-shaking');
      fxTimers.push(setTimeout(() => cardsEl.classList.remove('is-shaking'), 340));
    }
    fxTimer = setTimeout(() => {
      if (fxLayerEl && !destroyed) fxLayerEl.innerHTML = '';
    }, Math.min(1800, Math.max(1050, (meta.duration || 1350) - 80)));
  }

  function stopGlide() {
    goalT = null;
    if (glideRaf) {
      cancelAnimationFrame(glideRaf);
      glideRaf = 0;
    }
  }

  function applyTransform(t) {
    curT = { x: t.x, y: t.y, k: t.k };
    sel.call(zoomBehavior.transform, t);
  }

  function glideStep(now) {
    glideRaf = 0;
    if (destroyed || !goalT) return;
    const dt = Math.min(48, Math.max(4, now - glideLast));
    glideLast = now;
    const a = 1 - Math.exp(-dt / glideTau);
    const nx = curT.x + (goalT.x - curT.x) * a;
    const ny = curT.y + (goalT.y - curT.y) * a;
    const nk = curT.k + (goalT.k - curT.k) * a;
    if (Math.hypot(goalT.x - nx, goalT.y - ny) < 0.35 && Math.abs(goalT.k - nk) < 0.001) {
      const fin = goalT;
      goalT = null;
      applyTransform(zoomIdentity.translate(fin.x, fin.y).scale(fin.k));
      return;
    }
    applyTransform(zoomIdentity.translate(nx, ny).scale(nk));
    glideRaf = requestAnimationFrame(glideStep);
  }

  function glideTo(t, tauMs = 115) {
    if (destroyed || !wrapEl.isConnected) {
      stopGlide();
      applyTransform(t);
      return;
    }
    goalT = { x: t.x, y: t.y, k: t.k };
    glideTau = tauMs;
    if (!glideRaf) {
      glideLast = performance.now();
      glideRaf = requestAnimationFrame(glideStep);
    }
  }

  // Keep transient dice and movement messages inside the board, clear of both docks.
  const cue = stage.querySelector('.mp-cue');
  wrapEl.append(cue);
  const sel = select(wrapEl);
  const zoomBehavior = zoom()
    .scaleExtent([0.05, 1.35])
    .filter((event) => !event.button)
    .on('start', (event) => {
      if (event.sourceEvent) {
        dragging = true;
        stopGlide();
        clearTimeout(dragTimer);
        didDrag = false;
        dragStart = event.transform;
      }
    })
    .on('zoom', (event) => {
      if (event.sourceEvent) {
        stopGlide();
        const move =
          Math.abs(event.transform.x - dragStart.x) +
          Math.abs(event.transform.y - dragStart.y) +
          Math.abs(event.transform.k - dragStart.k) * 40;
        if (move > 6) {
          didDrag = true;
          follow = false;
        }
        userScale = event.transform.k;
      }
      curT = { x: event.transform.x, y: event.transform.y, k: event.transform.k };
      // Use 2D translate+scale (no 3D GPU layer lock) so Android WebViews never clip oversized map tiles when zoomed out.
      worldEl.style.transform = `translate(${event.transform.x}px, ${event.transform.y}px) scale(${event.transform.k})`;
      const nextVisual = event.sourceEvent ? event.transform.k < 0.34 : overview || event.transform.k < 0.34;
      worldEl.classList.toggle('is-overview', nextVisual);
      if (event.sourceEvent && nextVisual !== lastVisualOverview) {
        overview = nextVisual;
        lastVisualOverview = nextVisual;
        onOverviewChange?.(nextVisual);
      } else {
        lastVisualOverview = nextVisual;
      }
    })
    .on('end', () => {
      dragging = false;
      if (didDrag) dragTimer = setTimeout(() => { didDrag = false; }, 80);
    });

  sel.call(zoomBehavior);

  function viewSize(fresh = false) {
    if (fresh || !cachedW || !cachedH) {
      const r = wrapEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        cachedW = r.width;
        cachedH = r.height;
      }
    }
    return { w: cachedW || 340, h: cachedH || 360 };
  }

  function focusNode(node, k = 0.88, smooth = true, { fitPlaza = true, tau = 90, yRatio = 0.5 } = {}) {
    if (!node || destroyed) return;
    const { w, h } = viewSize(!smooth);
    // Only apply 2x2 plaza zoom/offset framing on static focus (mount/follow/locate/turn switch).
    // Never zoom in/out or jerk off-center mid-walk while hopping tile by tile!
    const nearby = fitPlaza
      ? node.plazaRect || node.tile.links.map((id) => layout.nodes[id].plazaRect).find(Boolean)
      : null;
    if (nearby && k <= 0.92) {
      const extent = (coord, start, span) => Math.max(coord - start, start + span - coord);
      const fitX = (w * 0.78 - 6) / extent(node.x, nearby.x, nearby.w);
      const fitY = (h * 0.78 - 6) / extent(node.y, nearby.y, nearby.h);
      k = Math.min(k, Math.max(0.55, Math.min(fitX, fitY)));
    }
    function anchor(size, coord, start, span, ratio = 0.5) {
      const center = size * ratio;
      if (start == null) return center;
      const min = 6 + (coord - start) * k;
      const max = size - 6 + (coord - start - span) * k;
      const target = Math.min(max, Math.max(min, center));
      if (min > max || Math.abs(target - center) > size * 0.28 + 0.01) return center;
      return target;
    }
    const x = anchor(w, node.fx, nearby?.x, nearby?.w, 0.5);
    const y = anchor(h, node.fy, nearby?.y, nearby?.h, yRatio);
    const t = zoomIdentity.translate(x - node.fx * k, y - node.fy * k).scale(k);
    if (smooth && wrapEl.isConnected) {
      glideTo(t, tau);
    } else {
      stopGlide();
      applyTransform(t);
    }
  }

  function fitAll(smooth = true) {
    stopGlide();
    const { w, h } = viewSize(true);
    const k = Math.max(0.05, Math.min(0.65, Math.min((w - 16) / layout.width, (h - 16) / layout.height)));
    const t = zoomIdentity
      .translate(w / 2 - (layout.width / 2) * k, h / 2 - (layout.height / 2) * k)
      .scale(k);
    if (smooth && wrapEl.isConnected) {
      sel.transition().duration(220).call(zoomBehavior.transform, t);
    } else {
      applyTransform(t);
    }
  }

  function renderCards(st) {
    lastState = st;
    const activePlayer = st.players[st.turn] || st.players[0];
    const focusId = activePlayer.pos;
    const guides = routeGuide(st);
    const { bg, fg, aheadIds } = renderGuides(layout, st, guides);
    const cardsHtml = layout.nodes.map((n) => renderCardHtml(st, n, aheadIds, focusId, fxTile)).join('');
    guidesBgEl.innerHTML = bg;
    patchHtml(cardsEl, cardsHtml);
    guidesFgEl.innerHTML = fg;
  }

  const resizeObs = new ResizeObserver(() => {
    if (destroyed) return;
    viewSize(true);
    if (overview) fitAll(false);
    else if (follow) focusNode(layout.nodes[lastState.players[lastState.turn]?.pos ?? 0], 0.88, false);
  });
  resizeObs.observe(wrapEl);

  renderCards(s);
  requestAnimationFrame(() => {
    if (!destroyed) focusNode(layout.nodes[s.players[s.turn]?.pos ?? 0], 0.88, false);
  });

  return {
    update(next, motion, speed = 0, wantOverview) {
      const turnKey = `${next.turn}:${next.players[next.turn]?.pos ?? 0}`;
      const turnChanged = next.turn !== lastState.turn;
      if (next !== lastState) renderCards(next);
      const isHop = motion?.kind === 'hop';
      const isArrival = motion?.kind === 'arrival';
      const isNewDice = motion?.kind === 'dice' && motion !== lastMotionRef;
      const isNewAlert = motion?.kind === 'alert' && motion !== lastMotionRef;
      const isRoute = next.turn === 0 && next.phase === 'move' && choices(next).length > 1;
      const routeKey = isRoute ? `${next.day}:${next.turn}:${next.players[0]?.pos ?? 0}:${next.left}` : '';
      const needRouteFrame = isRoute && !motion && routeKey !== lastRouteKey;
      const syncedExitOverview = wantOverview === false && overview;
      if (syncedExitOverview) {
        overview = false;
        follow = true;
      }
      const alertFocus = isNewAlert ? (motion.focusTile ?? motion.fxTile) : null;
      const forceBoardFxFocus =
        alertFocus != null &&
        !overview &&
        !dragging &&
        ['地雷', '路障', '定时炸弹', '飞弹', '核子飞弹', '机器娃娃', '怪兽卡', '拆屋卡', '天使卡', '恶魔卡', '机器工人'].includes(
          motion.tag
        );
      // Auto re-engage camera follow when player rolls dice, starts their turn, or reaches a fork!
      if (!dragging && ((next.turn === 0 && (isNewDice || needRouteFrame || turnChanged)) || forceBoardFxFocus)) {
        if (next.turn === 0 && (isNewDice || needRouteFrame)) overview = false;
        if (!overview) follow = true;
      }
      const wasAlert = lastMotionRef?.kind === 'alert';
      const alertEnded = wasAlert && !motion;
      if (alertEnded) clearFxTimers();
      if (
        follow &&
        !overview &&
        !dragging &&
        (syncedExitOverview || turnKey !== lastTurnKey || isHop || isArrival || isNewDice || needRouteFrame || alertFocus != null || alertEnded)
      ) {
        const destId =
          alertFocus != null ? alertFocus : motion?.focusTile != null ? motion.focusTile : next.players[next.turn]?.pos ?? 0;
        const panTau = [200, 120, 80][speed] || 165;
        if (isHop) {
          // Gentle velvety constant-zoom glide along the road — zero whip-pan or zoom bounce!
          const walkK = curT.k >= 0.62 && curT.k <= 1.2 ? curT.k : Math.max(0.75, userScale);
          const hopTau = next.turn === 0 ? [230, 125, 80][speed] || 185 : [215, 115, 75][speed] || 170;
          focusNode(layout.nodes[destId], walkK, true, { fitPlaza: false, tau: hopTau });
        } else if (needRouteFrame) {
          // Frame the fork cleanly in the upper visible half above the non-blocking bottom fork sheet!
          focusNode(layout.nodes[destId], Math.max(0.82, Math.min(0.95, userScale)), true, {
            fitPlaza: false,
            tau: panTau,
            yRatio: 0.36,
          });
          lastRouteKey = routeKey;
        } else if (alertFocus != null) {
          // Pan gently straight to where an item, landmine, missile or robot actually acted!
          const alertK = curT.k >= 0.62 && curT.k <= 1.2 ? curT.k : Math.max(0.78, userScale);
          focusNode(layout.nodes[destId], alertK, true, { fitPlaza: false, tau: panTau });
        } else {
          focusNode(layout.nodes[destId], Math.max(0.75, userScale), true, {
            fitPlaza: turnChanged || isArrival || alertEnded || !next.left,
            tau: panTau,
          });
        }
      }
      if (!isRoute) lastRouteKey = '';
      lastTurnKey = turnKey;
      lastMotionRef = motion || null;
    },
    locate(id) {
      overview = false;
      follow = true;
      userScale = 0.92;
      const p = lastState.players[id];
      if (p) focusNode(layout.nodes[p.pos], 0.92, true, { fitPlaza: true, tau: 85 });
    },
    focusTile(tileId) {
      overview = false;
      follow = false;
      userScale = 0.92;
      const node = layout.nodes[tileId];
      if (node) focusNode(node, 0.92, true, { fitPlaza: true, tau: 85 });
    },
    follow() {
      overview = false;
      follow = true;
      userScale = 0.88;
      focusNode(layout.nodes[lastState.players[lastState.turn]?.pos ?? 0], 0.88, true, { fitPlaza: true, tau: 85 });
    },
    toggle() {
      overview = !overview;
      if (overview) fitAll(true);
      else {
        follow = true;
        userScale = 0.88;
        focusNode(layout.nodes[lastState.players[lastState.turn]?.pos ?? 0], 0.88, true, { fitPlaza: true, tau: 85 });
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
      }, 3200);
    },
    playEffect(tile, tag = '', meta = {}) {
      fxTile = tile;
      renderCards(lastState);
      renderBoardFx(tile, tag, meta);
      fxTimers.push(
        setTimeout(() => {
          fxTile = null;
          if (!destroyed) renderCards(lastState);
        }, 560)
      );
    },
    destroy() {
      destroyed = true;
      stopGlide();
      resizeObs.disconnect();
      clearFxTimers();
      clearTimeout(popTimer);
      clearTimeout(dragTimer);
      sel.interrupt().on('.zoom', null);
      stage.append(cue);
      view.classList.remove('mpw-view');
      view.innerHTML = '';
    },
  };
}
