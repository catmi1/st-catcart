/**
 * Zero-dependency SVG icon set for the Pocket Arcade shell.
 *
 * All chrome icons use a single 24x24 grid with currentColor strokes so they
 * inherit the cartridge theme. Game badges are self-contained 40x40 artwork
 * injected into the lobby; their square colour plate is owned by style.css.
 */

const SHELL_ICONS = {
  gamepad: `
    <path d="M8.1 7.4h7.8c2.25 0 4.06 1.72 4.3 3.96l.6 5.5c.18 1.64-1.06 3.1-2.7 3.1-.8 0-1.56-.35-2.06-.96l-1.35-1.62H9.3l-1.35 1.62c-.5.61-1.26.96-2.06.96-1.64 0-2.88-1.46-2.7-3.1l.6-5.5A4.31 4.31 0 0 1 8.1 7.4Z"/>
    <path d="M8.4 10.6v3.2M6.8 12.2h3.2"/>
    <circle cx="15.5" cy="10.9" r="1" fill="currentColor" stroke="none"/>
    <circle cx="17.7" cy="13.1" r="1" fill="currentColor" stroke="none"/>
  `,
  back: `
    <path d="M20 12H4.8"/>
    <path d="m11 18.2-6.2-6.2L11 5.8"/>
  `,
  soundOn: `
    <path d="M4 9.2h3.1L11.5 5v14L7.1 14.8H4z"/>
    <path d="M15 9.2a4 4 0 0 1 0 5.6"/>
    <path d="M17.8 6.4a8 8 0 0 1 0 11.2"/>
  `,
  soundOff: `
    <path d="M4 9.2h3.1L11.5 5v14L7.1 14.8H4z"/>
    <path d="m15.4 9.4 5.2 5.2M20.6 9.4l-5.2 5.2"/>
  `,
  settings: `
    <circle cx="12" cy="12" r="3.1"/>
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>
  `,
  close: `
    <path d="m6 6 12 12M18 6 6 18"/>
  `,
  sun: `
    <circle cx="12" cy="12" r="4"/>
    <path d="M12 2.4v2.2M12 19.4v2.2M4.6 12H2.4M21.6 12h-2.2M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/>
  `,
  moon: `
    <path d="M20.6 14.2A8.6 8.6 0 0 1 9.8 3.4a8.6 8.6 0 1 0 10.8 10.8Z"/>
  `,
  mine: `
    <circle cx="12" cy="12" r="5.2"/>
    <path d="M12 2.4v3.4M12 18.2v3.4M2.4 12h3.4M18.2 12h3.4M5.2 5.2l2.4 2.4M16.4 16.4l2.4 2.4M18.8 5.2l-2.4 2.4M7.6 16.4l-2.4 2.4"/>
    <circle cx="10.4" cy="10.2" r="1" fill="currentColor" stroke="none"/>
  `,
  boom: `
    <path d="M12 3.2v3.1M12 17.7v3.1M3.2 12h3.1M17.7 12h3.1M5.8 5.8l2.2 2.2M16 16l2.2 2.2M18.2 5.8 16 8M8 16l-2.2 2.2"/>
    <circle cx="12" cy="12" r="4.2"/>
    <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/>
  `,
  flag: `
    <path d="M6 21V3.8"/>
    <path d="M6 4.4h11.4l-2.2 4.2 2.2 4.2H6"/>
  `,
  pick: `
    <path d="m5.2 19.2 8.2-8.2"/>
    <path d="M4.1 5.4c4.1-2.1 9.3-1.4 12.7 2l1.7 1.7c-2.1 1.2-4.6 1.4-6.8.6"/>
    <path d="M13.2 3.7c2.9 1.2 5.2 3.5 6.4 6.4"/>
    <path d="m12.1 10.5 1.4 1.4"/>
  `,
  undo: `
    <path d="M8.8 7.1 4 12l4.8 4.9"/>
    <path d="M4 12h9.2a5.8 5.8 0 0 1 0 11.6"/>
  `,
  replay: `
    <path d="M20 12a8 8 0 1 1-2.34-5.66"/>
    <path d="M20 4.8v4.6h-4.6"/>
  `,
  newGame: `
    <path d="M13.8 3.6H6.2A2.2 2.2 0 0 0 4 5.8v12.4a2.2 2.2 0 0 0 2.2 2.2h12.4a2.2 2.2 0 0 0 2.2-2.2V10"/>
    <path d="M18.4 2.8v7.2M14.8 6.4H22"/>
  `,
  sparkle: `
    <path d="M12 2.8c.7 4.7 2.5 6.5 7.2 7.2-4.7.7-6.5 2.5-7.2 7.2-.7-4.7-2.5-6.5-7.2-7.2 4.7-.7 6.5-2.5 7.2-7.2Z"/>
    <path d="M18.8 15.7c.3 1.8 1 2.5 2.8 2.8-1.8.3-2.5 1-2.8 2.8-.3-1.8-1-2.5-2.8-2.8 1.8-.3 2.5-1 2.8-2.8Z"/>
  `,
  copy: `
    <rect x="8.4" y="8.4" width="11.2" height="11.2" rx="2"/>
    <path d="M15.6 8.4V6.2A2.2 2.2 0 0 0 13.4 4H6.2A2.2 2.2 0 0 0 4 6.2v7.2a2.2 2.2 0 0 0 2.2 2.2h2.2"/>
  `,
  modeSmart: `
    <path d="m4.2 19.8 9.5-9.5"/>
    <path d="m14 10 2.2-2.2 1.1 2.9 2.9 1.1L18 14l-.7 3-2.3-2.3-3 .7"/>
    <path d="M6.2 3.8v3M4.7 5.3h3M18.2 3.4v2.4M17 4.6h2.4"/>
  `,
  modeTap: `
    <path d="M9 11.2V6.4a1.8 1.8 0 0 1 3.6 0v4.4"/>
    <path d="M12.6 10.8V9.2a1.7 1.7 0 0 1 3.4 0v2.2"/>
    <path d="M16 11.4v-1a1.7 1.7 0 0 1 3.4 0v4.2a5.4 5.4 0 0 1-5.4 5.4h-1.2a5.4 5.4 0 0 1-4.6-2.6L5.4 13a1.8 1.8 0 0 1 3-2l1.1 1.7"/>
    <path d="M7.6 3.2a5.6 5.6 0 0 1 6.8.1"/>
  `,
  clock: `
    <circle cx="12" cy="12" r="8.6"/>
    <path d="M12 7.2V12l3.4 2"/>
  `,
  trophy: `
    <path d="M7.4 4.2h9.2v4.4a4.6 4.6 0 0 1-9.2 0Z"/>
    <path d="M7.4 5.6H4.6v1.6a3.2 3.2 0 0 0 3.2 3.2M16.6 5.6h2.8v1.6a3.2 3.2 0 0 1-3.2 3.2"/>
    <path d="M12 13.2v4.2M8.4 20.2h7.2"/>
  `,
};

const BADGE_ART = {
  mahjong: `
    <rect x="5.4" y="3.4" width="29.2" height="33.2" rx="5" fill="#f7f2e2" stroke="#6b1424" stroke-width="2"/>
    <rect x="9.4" y="8.2" width="21.2" height="24.2" rx="2.2" fill="none" stroke="#b22e46" stroke-width="1.7"/>
    <text x="20" y="27.1" text-anchor="middle" font-family="'Noto Serif SC','Songti SC',serif" font-size="17" font-weight="900" fill="#b22e46">中</text>
  `,
  '2048': `
    <rect x="4.6" y="4.6" width="14.4" height="14.4" rx="2.6" fill="#f2c46d" stroke="#8a5314" stroke-width="1.4"/>
    <rect x="21" y="4.6" width="14.4" height="14.4" rx="2.6" fill="#e8a63c" stroke="#8a5314" stroke-width="1.4"/>
    <rect x="4.6" y="21" width="14.4" height="14.4" rx="2.6" fill="#f7dfa8" stroke="#8a5314" stroke-width="1.4"/>
    <rect x="21" y="21" width="14.4" height="14.4" rx="2.6" fill="#d4852d" stroke="#8a5314" stroke-width="1.4"/>
    <text x="11.8" y="16" text-anchor="middle" font-family="'Segoe UI',sans-serif" font-size="11" font-weight="900" fill="#3a2614">2</text>
    <text x="28.2" y="16" text-anchor="middle" font-family="'Segoe UI',sans-serif" font-size="11" font-weight="900" fill="#3a2614">4</text>
    <text x="11.8" y="32.4" text-anchor="middle" font-family="'Segoe UI',sans-serif" font-size="11" font-weight="900" fill="#3a2614">8</text>
    <text x="28.2" y="32.4" text-anchor="middle" font-family="'Segoe UI',sans-serif" font-size="11" font-weight="900" fill="#3a2614">16</text>
  `,
  minesweeper: `
    <circle cx="20" cy="20" r="8.2" fill="#20231c"/>
    <path d="M20 5.2v4.2M20 30.6v4.2M5.2 20h4.2M30.6 20h4.2M9.6 9.6l2.9 2.9M27.5 27.5l2.9 2.9M30.4 9.6l-2.9 2.9M12.5 27.5l-2.9 2.9" stroke="#20231c" stroke-width="3.4" stroke-linecap="round"/>
    <circle cx="17" cy="17" r="2.6" fill="#ebd08c"/>
    <circle cx="24.2" cy="23" r="1.2" fill="#7a7c72"/>
  `,
  freecell: `
    <rect x="8.2" y="3.8" width="23.6" height="32.4" rx="3.4" fill="#f7f2e2" stroke="#20231c" stroke-width="1.9"/>
    <path d="M20 9.4c-2.1 2.9-5.4 4.7-5.4 8.1 0 2.1 1.6 3.6 3.6 3.6 1.1 0 2-.4 2.6-1.1-.2 1.9-.8 3.3-1.6 4.4h5.6c-.8-1.1-1.4-2.5-1.6-4.4.6.7 1.5 1.1 2.6 1.1 2 0 3.6-1.5 3.6-3.6 0-3.4-3.3-5.2-5.4-8.1-.8-1.1-1.5-1.6-2-1.6s-1.2.5-2 1.6Z" fill="#b22e46"/>
  `,
  monopoly: `
    <rect x="6.6" y="6.6" width="26.8" height="26.8" rx="5" fill="#f7f2e2" stroke="#20231c" stroke-width="2"/>
    <circle cx="13.4" cy="13.4" r="2.2" fill="#b22e46"/>
    <circle cx="20" cy="13.4" r="2.2" fill="#b22e46"/>
    <circle cx="26.6" cy="13.4" r="2.2" fill="#b22e46"/>
    <circle cx="13.4" cy="20" r="2.2" fill="#b22e46"/>
    <circle cx="20" cy="20" r="2.2" fill="#b22e46"/>
    <circle cx="26.6" cy="20" r="2.2" fill="#b22e46"/>
    <circle cx="13.4" cy="26.6" r="2.2" fill="#b22e46"/>
    <circle cx="20" cy="26.6" r="2.2" fill="#b22e46"/>
    <circle cx="26.6" cy="26.6" r="2.2" fill="#b22e46"/>
  `,
  bubble: `
    <circle cx="16" cy="17" r="9.4" fill="none" stroke="#f7f2e2" stroke-width="2.2"/>
    <circle cx="27" cy="25.4" r="6.2" fill="none" stroke="#ebd08c" stroke-width="2.2"/>
    <circle cx="25.2" cy="11.6" r="3.8" fill="none" stroke="#f7f2e2" stroke-width="2"/>
    <circle cx="12.8" cy="13.2" r="2.3" fill="#ffffff"/>
    <circle cx="24.6" cy="23" r="1.5" fill="#ebd08c"/>
  `,
  breakout: `
    <rect x="5.6" y="7" width="10" height="5.4" rx="1.2" fill="#b22e46"/>
    <rect x="17.2" y="7" width="8.4" height="5.4" rx="1.2" fill="#ebd08c"/>
    <rect x="27.2" y="7" width="7.2" height="5.4" rx="1.2" fill="#f7f2e2"/>
    <rect x="7.8" y="13.8" width="11.6" height="5.4" rx="1.2" fill="#f7f2e2"/>
    <rect x="21" y="13.8" width="11.8" height="5.4" rx="1.2" fill="#b22e46"/>
    <circle cx="20" cy="25.2" r="3.1" fill="#f7f2e2"/>
    <rect x="12.4" y="31.4" width="15.2" height="4.2" rx="2.1" fill="#ebd08c"/>
  `,
};

function clampSize(raw, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(12, Math.min(96, Math.round(n)));
}

function svgAttrs(size, viewBox, className) {
  const cls = className ? ` class="${String(className).replaceAll('"', '&quot;')}"` : '';
  return `xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${size}" height="${size}"${cls} aria-hidden="true" focusable="false"`;
}

/** Render a shell/game-UI icon as an inline SVG string. */
export function iconSvg(name, opts = {}) {
  const body = SHELL_ICONS[name];
  if (!body) return iconSvg('gamepad', opts);
  const size = clampSize(opts.size, 20);
  const strokeWidth = Number.isFinite(Number(opts.strokeWidth)) ? Number(opts.strokeWidth) : 1.8;
  const className = opts.className || '';
  return `<svg ${svgAttrs(size, '0 0 24 24', className)} fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" shape-rendering="geometricPrecision">${body.trim()}</svg>`;
}

/** Render the bespoke lobby emblem for a game id. Unknown ids fall back to a gamepad. */
export function renderGameBadgeSvg(gameId, opts = {}) {
  const art = BADGE_ART[String(gameId || '')];
  if (!art) {
    return iconSvg('gamepad', { ...opts, size: opts.size || 30, className: 'spa-game-badge-svg' });
  }
  const size = clampSize(opts.size, 30);
  const className = opts.className || 'spa-game-badge-svg';
  return `<svg ${svgAttrs(size, '0 0 40 40', className)} shape-rendering="geometricPrecision">${art.trim()}</svg>`;
}

export const ICON_NAMES = Object.freeze(Object.keys(SHELL_ICONS));
export const GAME_BADGE_IDS = Object.freeze(Object.keys(BADGE_ART));
