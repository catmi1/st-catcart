const query = new URL(import.meta.url).search;
const { here, place } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { name } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);

const pips = ['', '4', '08', '048', '0268', '02468', '023568'];
function die(n) {
  const dots = [...pips[n]]
    .map(
      (i) => `<circle cx="${10 + (i % 3) * 9}" cy="${10 + Math.floor(i / 3) * 9}" r="${n === 1 ? 5 : 3}"/>`
    )
    .join('');
  return `<svg class="mp-die" data-face="${n}" width="43" height="46" viewBox="0 0 42 45" aria-hidden="true">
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
  const label = kind === 'dice' ? player + '掷出 ' + s.left + ' 点' : player + '还剩 ' + s.left + ' 步';
  return `<div class="mp-${kind}" style="--mp-roll-time:${Math.min(motion.duration * 0.72, 420)}ms">${faces?.map(die).join('') || ''}<b>${label}</b></div>`;
}
