const query = new URL(import.meta.url).search;
const { name } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);

// Distinct silhouettes even when the player changes roles.
const hats = [
  '<path d="M-9-31v-6q9-5 18 0v6M-13-30q13-4 26 0v2h-26" fill="#82543a"/><path d="M-9-33h18" stroke="#f5c76f" stroke-width="3"/><path d="M-6-18q4-6 6-2 2-4 6 2l-6 1Z" fill="#925e40"/>',
  '<path d="M-10-21Q-16-40 0-38T10-19L7-30Q1-26-7-29Z" fill="#623f35"/><circle cy="-39" r="5" fill="#784534"/><path d="M-5-35h10" stroke="#f6bf53" stroke-width="3"/>',
  '<path d="M-11-25Q-12-38 0-38T11-25L3-31Q-4-25-11-25" fill="#cb6537"/><path d="M0-36q0-8-8-6 2 6 8 6M0-36q2-7 8-5-2 6-8 5" fill="#85be64"/>',
  '<path d="M-10-23l-3-12 7 2-2-7 8 5 6-6 1 5 7-1-5 13-2-5-9 2 1-4-7 3Z" fill="#414153"/><path d="M-10-30l18-2" stroke="var(--mp-color)" stroke-width="3"/>',
];

export function figurine(p) {
  const me = !p.id;
  return `
    ${me ? '<ellipse class="mp-aura" rx="18" ry="8" stroke="#ffd16b" stroke-width="3" fill="#ffbf4544"/>' : ''}
    <ellipse rx="14" ry="6" cy="2" fill="#513b33"/>
    <ellipse rx="14" ry="6" fill="var(--mp-color)" stroke="${me ? '#ffdc79' : '#fff4db'}" stroke-width="1.7"/>
    <path d="M-6-3v-4M6-3v-4" stroke="#503d38" stroke-width="5" stroke-linecap="round"/>
    <path d="M-9-7Q-11-18 0-18T9-7Q0-2-9-7" fill="var(--mp-color)" stroke="var(--mp-bright)" stroke-width="1.7"/>
    <path d="M-4-15L0-9 4-15" fill="#fff2cd"/>
    <circle cy="-25" r="10.7" fill="#ffdfae" stroke="#8a5638"/>
    <path d="M-4-24v1M4-24v1" stroke="#3d2c2b" stroke-linecap="round" stroke-width="2.8"/>
    ${hats[p.role]}`;
}

export function pawn(p) {
  const me = !p.id;
  return `<g class="mp-pawn" data-pawn="${p.id}" style="--mp-color:var(--spa-seat-${p.id})">
    ${figurine(p)}
    <g class="mp-tag" transform="translate(0 -55)">
      <rect x="-16" y="-8" width="32" height="16" rx="7" fill="${me ? '#ffda7b' : 'var(--spa-surface)'}" stroke="${me ? '#fff3ba' : 'var(--mp-color)'}"/>
      <text y="4" font-size="11" fill="${me ? '#52360e' : 'var(--spa-text)'}">${me ? '▼ 你' : name(p)}</text>
    </g>
  </g>`;
}

export function edgeButtons(s) {
  return s.players
    .slice(1)
    .map(
      (p) =>
        `<button type="button" class="mp-edge" hidden data-mp="locate" data-value="${p.id}" style="--mp-color:var(--spa-seat-${p.id})"><i>➤</i>${name(p)}</button>`
    )
    .join('');
}

// Intersect the player bearing with an inset rectangle. Reserve the mini map
// and slide colliding markers along the same edge.
export function positionEdges(nodes, s, project, width, height) {
  const placed = [];
  const cx = width / 2,
    cy = height / 2;
  const marginX = Math.max(1, cx - 34),
    marginY = Math.max(1, cy - 21);
  for (const el of nodes) {
    const p = s.players[el.dataset.value];
    const [x, y] = project(p);
    el.hidden = p.out || (Math.abs(x) < cx - 10 && Math.abs(y) < cy - 12);
    if (el.hidden) continue;
    const slope = Math.max(Math.abs(x) / marginX, Math.abs(y) / marginY);
    const vertical = Math.abs(x) / marginX >= Math.abs(y) / marginY;
    const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
    const inset = Math.min(89, height / 3);
    let left = cx + x / slope,
      top = Math.max(inset, cy + y / slope);
    // Clamp before packing, so stacked players never fall back to the same spot
    // even where the corner controls leave less than one button of free space.
    for (const step of [0, -1, 1, -2, 2, -3, 3]) {
      const a = clamp(left + (vertical ? 0 : 62 * step), 33, width - 33);
      const b = clamp(top + (vertical ? 32 * step : 0), inset, height - 17);
      if (placed.some(([u, v]) => Math.abs(a - u) < 60 && Math.abs(b - v) < 30)) continue;
      left = a;
      top = b;
      break;
    }
    placed.push([left, top]);
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    el.firstElementChild.style.transform = `rotate(${Math.atan2(y, x)}rad)`;
  }
}
