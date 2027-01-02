const query = new URL(import.meta.url).search;
const { here, tileLabel } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { name } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);

const pips = ['', '4', '08', '048', '0268', '02468', '023568'];

function dieFlat(n, size = 24, extraCls = '') {
  const dots = [...(pips[n] || '')]
    .map(
      (i) =>
        `<circle cx="${10 + (i % 3) * 10}" cy="${10 + Math.floor(i / 3) * 10}" r="${n === 1 ? 4.4 : 3.1}"/>`
    )
    .join('');
  return `<svg class="mp-die ${extraCls}" data-face="${n}" width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
    <rect x="2" y="2" width="36" height="36" rx="8" class="mp-die-bg"/>
    <g class="${n === 1 || n === 4 ? 'mp-die-pip-red' : 'mp-die-pip'}">${dots}</g>
  </svg>`;
}

let rollTimers = [];

function clearRollTimers() {
  for (const id of rollTimers) clearTimeout(id);
  rollTimers = [];
}

export function preloadDice() {}

export function mountDice(feedbackEl, motion) {
  clearRollTimers();
  if (!feedbackEl || motion?.kind !== 'dice') return;
  const host = feedbackEl.querySelector('.mp-dice-stage');
  if (!host) return;
  const faces = motion.faces?.length ? motion.faces : [1];
  const size = faces.length > 2 ? 42 : 50;
  const draw = (vals, cls = '') => {
    host.innerHTML = `<div class="mp-dice-fallback">${vals.map((n) => dieFlat(n, size, cls)).join('')}</div>`;
  };
  // Snappy flat 2D tumble (3 quick intermediate faces -> crisp settle on rolled faces)
  const frames = 3;
  const stepMs = 65;
  for (let f = 0; f < frames; f++) {
    const sample = faces.map((n, i) => ((n + f * 2 + i * 3) % 6) + 1);
    if (f === 0) draw(sample, 'is-rolling');
    else {
      rollTimers.push(
        setTimeout(() => {
          if (host.isConnected) draw(sample, 'is-rolling');
        }, f * stepMs)
      );
    }
  }
  rollTimers.push(
    setTimeout(() => {
      if (host.isConnected) draw(faces, 'is-landed');
    }, frames * stepMs)
  );
}

export function destroyDice() {
  clearRollTimers();
}

export function cue(s, motion) {
  if (!motion) return '';
  const player = name(s.players[s.turn]);
  if (motion.kind === 'alert') {
    if (motion.wheel) {
      const { count, spin } = motion.wheel;
      const angle = 360 / count;
      const labels = Array.from({ length: count }, (_, i) =>
        `<b style="transform:rotate(${i * angle}deg) translateY(-34px)">${i + 1}</b>`).join('');
      return `<div class="mp-wheel" role="status"><strong>${motion.tag}转盘</strong>
        <div class="mp-dial" style="--step:${angle}deg;--stop:${720 - (spin - 1) * angle}deg">${labels}</div>
        <span>${motion.text}</span></div>`;
    }
    const isEvent = ['新闻头条', '机会奇遇', '命运事件'].includes(motion.tag);
    const spiritTone = /^善神/.test(motion.tag || '')
      ? ' mp-alert-god'
      : /^恶神/.test(motion.tag || '')
        ? ' mp-alert-evil'
        : '';
    return `<div class="mp-arrival ${motion.hostile ? 'mp-alert-danger' : 'mp-alert-card'}${spiritTone}${isEvent ? ' mp-event' : ''}" data-mp="skipCue"><i>${motion.tag || '提示'}</i><span>${motion.text}</span></div>`;
  }
  if (motion.kind === 'event') return `<div class="mp-arrival mp-event" data-mp="skipCue">${s.log[0]}</div>`;
  if (motion.kind === 'arrival')
    return `<div class="mp-arrival" data-mp="skipCue">${s.turn ? player : ''}到达 · ${tileLabel(here(s))}</div>`;
  const { faces, kind } = motion;
  if (kind === 'dice') {
    const rollMs = Math.max(260, Math.min((motion.duration || 560) - 80, 420));
    const label = player + '掷出 ' + s.left + ' 点';
    const meta = (faces || []).map((n) => `<span class="mp-die" data-face="${n}"></span>`).join('');
    return `<div class="mp-dice" style="--mp-roll-time:${rollMs}ms"><div class="mp-dice-stage"></div><div class="mp-dice-meta" aria-hidden="true">${meta}</div><b class="mp-dice-label">${label}</b></div>`;
  }
  const label = player + '还剩 ' + s.left + ' 步';
  return `<div class="mp-hop">${faces?.map((n) => dieFlat(n, 22)).join('') || ''}<b>${label}</b></div>`;
}
