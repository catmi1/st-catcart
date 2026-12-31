const query = new URL(import.meta.url).search;
const { name } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);

// 现代都市潮玩手办风四角色（零古风）：温润手办质感 + 暖褐柔和轮廓 + 低饱和瓷釉阵营穿搭。
const outfits = [
  // 老周：白衬衫领 + 复古酒红小领结 + 金扣马甲
  '<path d="M-4.4-15.4 0-9.6 4.4-15.4" fill="#f7f2e8" stroke="var(--mp-wall-line)" stroke-width=".6"/><path d="M-2.8-12.3 0-11 2.8-12.3v2.4L0-11-2.8-9.9Z" fill="#9e3b45" stroke="#4a2026" stroke-width=".45"/><circle cx="0" cy="-7.6" r=".85" fill="#ebd08c"/>',
  // 林薇：利落白衬V领 + 金色小胸针
  '<path d="M-4.8-15.5 0-8.8 4.8-15.5" fill="#faf6ee" stroke="var(--mp-wall-line)" stroke-width=".6"/><path d="M-4.8-15.5-2.6-11.2 0-8.8 2.6-11.2 4.8-15.5" fill="none" stroke="#e8e0d0" stroke-width=".8"/><circle cx="4.5" cy="-11.5" r="1.15" fill="#ebd08c" stroke="#5e4620" stroke-width=".4"/>',
  // 小夏：现代连帽卫衣圆领 + 两条奶油白抽绳
  '<path d="M-5.2-15.4q5.2 2.4 10.4 0" fill="none" stroke="#f5ede0" stroke-width="1.6" stroke-linecap="round"/><path d="M-2.4-14.2v4.6M2.4-14.2v4.6" stroke="#f5ede0" stroke-width="1.05" stroke-linecap="round"/>',
  // 阿杰：运动夹克白拉链内搭 + 翻领饰边
  '<path d="M-3.4-15.4h6.8l-1 6.8h-4.8Z" fill="#f4eee4" stroke="var(--mp-wall-line)" stroke-width=".55"/><line x1="0" y1="-15.2" x2="0" y2="-8.8" stroke="#6c594c" stroke-width=".75"/>',
];

const heads = [
  // 老周：短发 + 圆框金丝眼镜 + 复古驼色报童帽
  '<path d="M-9.6-24.8q-0.6-6.2 4.4-8.4h10.4q5 2.2 4.4 8.4-2.2-3.4-9.6-3.4t-9.6 3.4Z" fill="#5e524b" stroke="#362c27" stroke-width=".8"/>' +
    '<circle cx="-3.6" cy="-23.4" r="2.75" fill="none" stroke="#c89e48" stroke-width=".95"/><circle cx="3.6" cy="-23.4" r="2.75" fill="none" stroke="#c89e48" stroke-width=".95"/><line x1="-0.85" y1="-23.4" x2="0.85" y2="-23.4" stroke="#c89e48" stroke-width=".85"/>' +
    '<path d="M-11.2-30.4q11.2-3.6 22.4 0 0 2.3-11.2 2.2t-11.2-2.2Z" fill="#b89365" stroke="#543c24" stroke-width=".9"/>' +
    '<path d="M-9.6-30.8q0-6.2 9.6-6.2t9.6 6.2q-9.6 2-19.2 0Z" fill="#d3b181" stroke="#543c24" stroke-width=".9"/>' +
    '<circle cx="0" cy="-37" r="1.2" fill="#8f6b40"/>',

  // 林薇：干练深栗齐肩波波头 + 侧分刘海 + 珍珠耳钉
  '<path d="M-11.2-19.2q-1.2-15.4 11.2-16.4 12.4 1 11.2 16.4-2-1.8-2.6-6.4-3-4-8.6-3.8-5.6-0.2-8.6 3.8-0.6 4.6-2.6 6.4Z" fill="#47332b" stroke="#291c17" stroke-width=".9"/>' +
    '<path d="M-8.8-27.8q5.8 2 12.6-1.8 3.2 1.2 5 3.6-2-6.8-8.8-7.4-7.2-0.4-8.8 5.6Z" fill="#594036"/>' +
    '<circle cx="-9.7" cy="-21.4" r="1.35" fill="#faf4e6" stroke="#857463" stroke-width=".5"/><circle cx="9.7" cy="-21.4" r="1.35" fill="#faf4e6" stroke="#857463" stroke-width=".5"/>',

  // 小夏：暖栗短发 + 现代俏皮双丸子 + 奶油金头戴无线耳机
  '<circle cx="-9.2" cy="-33.2" r="4.1" fill="#8b5539" stroke="#4d2c1b" stroke-width=".85"/><circle cx="9.2" cy="-33.2" r="4.1" fill="#8b5539" stroke="#4d2c1b" stroke-width=".85"/>' +
    '<path d="M-9.8-24.2q0-10.6 9.8-10.6t9.8 10.6q-4.6-4.2-9.8-2.2-5.2-2-9.8 2.2Z" fill="#9c6141" stroke="#4d2c1b" stroke-width=".85"/>' +
    '<path d="M-10.4-24.6a10.6 11.4 0 0 1 20.8 0" fill="none" stroke="#ebd08c" stroke-width="2" stroke-linecap="round"/>' +
    '<rect x="-12.2" y="-26.2" width="3.1" height="5.6" rx="1.4" fill="#f3e6cc" stroke="#5e4620" stroke-width=".75"/>' +
    '<rect x="9.1" y="-26.2" width="3.1" height="5.6" rx="1.4" fill="#f3e6cc" stroke="#5e4620" stroke-width=".75"/>',

  // 阿杰：利落深棕短发 + 反戴现代棒球帽（帽檐朝右侧露出）
  '<path d="M-9.4-24.6q0.5-6.6 9.4-6.8t9.4 6.8q-3.2-2.6-9.4-2.6t-9.4 2.6Z" fill="#463830" stroke="#261e1a" stroke-width=".8"/>' +
    '<path d="M6.4-30.2q5.6-1 8.4 0.8-1.4 2.6-6.8 2.6Z" fill="#9e3943" stroke="#4a1d22" stroke-width=".85"/>' +
    '<path d="M-9.8-29.4q0.6-7.6 9.8-7.6t9.8 7.6q-9.8 2.2-19.6 0Z" fill="#c44d58" stroke="#4a1d22" stroke-width=".9"/>' +
    '<path d="M-3.5-29.1q3.5 0.9 7 0v-2.1q-3.5-0.8-7 0Z" fill="#f5ede0" stroke="#4a1d22" stroke-width=".55"/>' +
    '<circle cx="0" cy="-37.1" r="1.15" fill="#ebd08c"/>',
];

export function figurine(p) {
  const me = !p.id;
  return `
    ${me ? '<ellipse class="mp-aura" rx="13.5" ry="5.5" cy="1.5" stroke="#ebd08c" stroke-width="1.8" fill="#ebd08c22"/>' : ''}
    <ellipse rx="10" ry="4" cy="2.2" fill="#1a1410" fill-opacity=".48"/>
    <ellipse rx="9.5" ry="3.8" fill="var(--mp-color)" fill-opacity=".86" stroke="${me ? '#ebd08c' : '#e7dec8'}" stroke-width="1.15"/>
    <g transform="scale(.88)">
    <path d="M-9-6q-1.5-11 9-11t9 11q-9 4.5-18 0Z" fill="var(--mp-color)" stroke="var(--mp-wall-line)" stroke-width="1"/>
    <path d="M-9-6q9 4 18 0v-2.6q-9 4-18 0Z" fill="var(--mp-dark)" opacity=".55"/>
    ${outfits[p.role]}
    <circle cy="-24" r="9.5" fill="#f5d9bf" stroke="#6d4f3d" stroke-width="1"/>
    <circle cx="-5.5" cy="-21.4" r="1.65" fill="#df9b8b" opacity=".5"/>
    <circle cx="5.5" cy="-21.4" r="1.65" fill="#df9b8b" opacity=".5"/>
    <circle cx="-3.5" cy="-23.5" r="1.2" fill="#36261d"/>
    <circle cx="3.5" cy="-23.5" r="1.2" fill="#36261d"/>
    <path d="M-1.9-19.6q1.9 1.4 3.8 0" fill="none" stroke="#855a45" stroke-width=".85" stroke-linecap="round"/>
    ${heads[p.role]}
    </g>`;
}

export function pawn(p) {
  const me = !p.id;
  return `<g class="mp-pawn" data-pawn="${p.id}" style="--mp-color:var(--spa-seat-${p.id})">
    ${figurine(p)}
    <g class="mp-god-slot"></g>
    <g class="mp-tag" transform="translate(0 -48)">
      <rect x="-15" y="-7.5" width="30" height="15" rx="7" fill="${me ? '#ffda7b' : 'var(--spa-surface)'}" stroke="${me ? '#fff3ba' : 'var(--mp-color)'}"/>
      <text y="3.8" font-size="10.5" fill="${me ? '#52360e' : 'var(--spa-text)'}">${me ? '▼ 你' : name(p)}</text>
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
// and top-left god/tools controls, and slide colliding markers along the same edge.
export function positionEdges(nodes, s, project, width, height, topLeftInset = 89) {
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
    const baseInset = Math.min(89, height / 3);
    const leftInset = Math.min(Math.max(baseInset, topLeftInset), height * 0.42);
    let left = cx + x / slope;
    const inset = left < width * 0.56 ? leftInset : baseInset;
    let top = Math.max(inset, cy + y / slope);
    // Clamp before packing, so stacked players never fall back to the same spot
    // even where the corner controls leave less than one button of free space.
    for (const step of [0, -1, 1, -2, 2, -3, 3]) {
      const a = clamp(left + (vertical ? 0 : 62 * step), 33, width - 33);
      const stepInset = a < width * 0.56 ? leftInset : baseInset;
      const b = clamp(top + (vertical ? 32 * step : 0), stepInset, height - 17);
      if (placed.some(([u, v]) => Math.abs(a - u) < 60 && Math.abs(b - v) < 30)) continue;
      left = a;
      top = b;
      break;
    }
    placed.push([left, top]);
    el.style.transform = `translate3d(${Math.round(left)}px,${Math.round(top)}px,0) translate(-50%,-50%)`;
    el.firstElementChild.style.transform = `rotate(${Math.atan2(y, x)}rad)`;
  }
}
