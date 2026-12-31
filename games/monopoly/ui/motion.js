const query = new URL(import.meta.url).search;
const { here, place } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { name } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);

const pips = ['', '4', '08', '048', '0268', '02468', '023568'];
// Orient each rolled face cleanly onto the TOP face of the 3D cube (like a real die on a table).
// Base cube faces: 1=front, 6=back, 2=right, 5=left, 3=top, 4=bottom.
const faceTopRot = [
  [0, 0, 0],
  [90, 0, 0],   // 1: front -> top
  [0, 0, -90],  // 2: right -> top
  [0, 0, 0],    // 3: already top
  [180, 0, 0],  // 4: bottom -> top
  [0, 0, 90],   // 5: left -> top
  [-90, 0, 0],  // 6: back -> top
];
function facePips(n) {
  const red = n === 1 || n === 4;
  return [...pips[n]]
    .map((i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      return `<i class="mp-pip${red ? ' mp-pip-red' : ''}${n === 1 ? ' mp-pip-ace' : ''}" style="--c:${col};--r:${row}"></i>`;
    })
    .join('');
}
function die3d(n, idx) {
  const [rx, ry, rz] = faceTopRot[n] || [0, 0, 0];
  const faces = [1, 2, 3, 4, 5, 6]
    .map((f) => `<span class="mp-face mp-face-${f}${f === n ? ' mp-face-win' : ''}">${facePips(f)}</span>`)
    .join('');
  return `<span class="mp-die mp-die-3d" data-face="${n}" style="--rx:${rx}deg;--ry:${ry}deg;--rz:${rz}deg;--i:${idx}" aria-hidden="true">
    <span class="mp-die-shadow"></span>
    <span class="mp-die-ring"></span>
    <span class="mp-die-arc"><span class="mp-die-view"><span class="mp-die-cube">${faces}</span></span></span>
  </span>`;
}
function dieMini(n) {
  const dots = [...pips[n]]
    .map(
      (i) => `<circle cx="${10 + (i % 3) * 9}" cy="${10 + Math.floor(i / 3) * 9}" r="${n === 1 ? 5 : 3}"/>`
    )
    .join('');
  return `<svg class="mp-die" data-face="${n}" width="24" height="26" viewBox="0 0 42 45" aria-hidden="true">
    <rect x="4" y="6" width="37" height="38" rx="8" fill="#a16c42"/>
    <rect x="2" y="3" width="38" height="39" rx="8" fill="#e5bd81"/>
    <rect x="1" y="1" width="36" height="36" rx="8" fill="#fff5dc" stroke="#ffdc95" stroke-width="2"/>
    <g fill="${n === 1 || n === 4 ? '#c13d42' : '#493a32'}">${dots}</g></svg>`;
}
export function cue(s, motion) {
  if (!motion) return '';
  const player = name(s.players[s.turn]);
  if (motion.kind === 'alert')
    return `<div class="mp-arrival ${motion.hostile ? 'mp-alert-danger' : 'mp-alert-card'}"><i>${motion.tag || '提示'}</i><span>${motion.text}</span></div>`;
  if (motion.kind === 'event') return `<div class="mp-arrival mp-event">${s.log[0]}</div>`;
  if (motion.kind === 'arrival')
    return `<div class="mp-arrival">${s.turn ? player : ''}到达 · ${place(here(s))}</div>`;
  const { faces, kind } = motion;
  if (kind === 'dice') {
    const rollMs = Math.max(420, Math.min(motion.duration - 120, 680));
    const label = player + '掷出 ' + s.left + ' 点';
    return `<div class="mp-dice" style="--mp-roll-time:${rollMs}ms"><div class="mp-dice-tray">${faces?.map((n, i) => die3d(n, i)).join('') || ''}</div><b class="mp-dice-label">${label}</b></div>`;
  }
  const label = player + '还剩 ' + s.left + ' 步';
  return `<div class="mp-hop">${faces?.map(dieMini).join('') || ''}<b>${label}</b></div>`;
}
