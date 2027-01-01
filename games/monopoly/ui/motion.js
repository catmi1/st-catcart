const query = new URL(import.meta.url).search;
const { here, tileLabel } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { name } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);

const pips = ['', '4', '08', '048', '0268', '02468', '023568'];

function dieMini(n, size = 24) {
  const dots = [...(pips[n] || '')]
    .map(
      (i) => `<circle cx="${10 + (i % 3) * 9}" cy="${10 + Math.floor(i / 3) * 9}" r="${n === 1 ? 5 : 3}"/>`
    )
    .join('');
  return `<svg class="mp-die" data-face="${n}" width="${size}" height="${Math.round(size * 1.08)}" viewBox="0 0 42 45" aria-hidden="true">
    <rect x="4" y="6" width="37" height="38" rx="8" fill="#a16c42"/>
    <rect x="2" y="3" width="38" height="39" rx="8" fill="#e5bd81"/>
    <rect x="1" y="1" width="36" height="36" rx="8" fill="#fff5dc" stroke="#ffdc95" stroke-width="2"/>
    <g fill="${n === 1 || n === 4 ? '#c13d42' : '#493a32'}">${dots}</g></svg>`;
}

let diceTray = null;
let diceModPromise = null;
let mountSeq = 0;
let warmTimer = 0;

function loadDiceMod() {
  if (!diceModPromise) {
    diceModPromise = import(new URL(`../../../vendor/three-dice.mjs${query}`, import.meta.url).href).catch(
      () => null
    );
  }
  return diceModPromise;
}

export function preloadDice() {
  clearTimeout(warmTimer);
  const seq = mountSeq;
  loadDiceMod().then((mod) => {
    if (seq !== mountSeq || diceTray || !mod?.createDiceTray) return;
    warmTimer = setTimeout(() => {
      warmTimer = 0;
      if (seq === mountSeq && !diceTray) diceTray = mod.createDiceTray();
    }, 120);
  });
}

export function mountDice(feedbackEl, motion) {
  if (!feedbackEl || motion?.kind !== 'dice') return;
  const host = feedbackEl.querySelector('.mp-dice-stage');
  if (!host) return;
  const faces = motion.faces?.length ? motion.faces : [1];
  const rollMs = Math.max(420, Math.min((motion.duration || 800) - 120, 680));
  const seq = ++mountSeq;
  clearTimeout(warmTimer);
  warmTimer = 0;
  loadDiceMod().then((mod) => {
    if (seq !== mountSeq || !host.isConnected) return;
    if (!diceTray && mod?.createDiceTray) diceTray = mod.createDiceTray();
    if (diceTray) {
      diceTray.roll(host, faces, rollMs);
    } else {
      host.innerHTML = `<div class="mp-dice-fallback">${faces.map((n) => dieMini(n, 48)).join('')}</div>`;
    }
  });
}

export function destroyDice() {
  mountSeq++;
  clearTimeout(warmTimer);
  warmTimer = 0;
  if (diceTray) {
    diceTray.destroy();
    diceTray = null;
  }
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
    return `<div class="mp-arrival ${motion.hostile ? 'mp-alert-danger' : 'mp-alert-card'}${isEvent ? ' mp-event' : ''}"><i>${motion.tag || '提示'}</i><span>${motion.text}</span></div>`;
  }
  if (motion.kind === 'event') return `<div class="mp-arrival mp-event">${s.log[0]}</div>`;
  if (motion.kind === 'arrival')
    return `<div class="mp-arrival">${s.turn ? player : ''}到达 · ${tileLabel(here(s))}</div>`;
  const { faces, kind } = motion;
  if (kind === 'dice') {
    const rollMs = Math.max(420, Math.min(motion.duration - 120, 680));
    const label = player + '掷出 ' + s.left + ' 点';
    const meta = (faces || []).map((n) => `<span class="mp-die" data-face="${n}"></span>`).join('');
    return `<div class="mp-dice" style="--mp-roll-time:${rollMs}ms"><div class="mp-dice-stage"></div><div class="mp-dice-meta" aria-hidden="true">${meta}</div><b class="mp-dice-label">${label}</b></div>`;
  }
  const label = player + '还剩 ' + s.left + ' 步';
  return `<div class="mp-hop">${faces?.map((n) => dieMini(n)).join('') || ''}<b>${label}</b></div>`;
}
