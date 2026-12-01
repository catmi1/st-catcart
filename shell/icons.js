/**
 * Zero-dependency SVG icon set for the CatCart shell.
 *
 * All chrome icons use a single 24x24 grid with currentColor strokes so they
 * inherit the cartridge theme. Game badges are self-contained 40x40 artwork
 * injected into the lobby; their square colour plate is owned by style.css.
 */

const SHELL_ICONS = {
  gamepad: `
    <rect x="2.5" y="6.5" width="19" height="11" rx="5.5"/>
    <path d="M7.5 10v4M5.5 12h4"/>
    <circle cx="15.6" cy="11" r="1" fill="currentColor" stroke="none"/>
    <circle cx="17.8" cy="13" r="1" fill="currentColor" stroke="none"/>
  `,
  back: `
    <path d="M20 12H4.8"/>
    <path d="m11 18.2-6.2-6.2L11 5.8"/>
  `,
  soundOn: `
    <path d="M12.2 16.5V5.2l5.4 2.1"/>
    <circle cx="9.3" cy="16.5" r="2.9" fill="currentColor" stroke="none"/>
  `,
  soundOff: `
    <path d="M12.2 16.5V5.2l5.4 2.1"/>
    <circle cx="9.3" cy="16.5" r="2.9" fill="currentColor" stroke="none"/>
    <path d="M5 5l14 14"/>
  `,
  settings: `
    <path d="M4.5 7h15M4.5 12h15M4.5 17h15"/>
  `,
  close: `
    <path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>
  `,
  sun: `
    <circle cx="12" cy="12" r="4"/>
    <path d="M12 2.4v2.2M12 19.4v2.2M4.6 12H2.4M21.6 12h-2.2M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/>
  `,
  moon: `
    <path d="M20.6 14.2A8.6 8.6 0 0 1 9.8 3.4a8.6 8.6 0 1 0 10.8 10.8Z"/>
  `,
  tavern: `
    <path d="M6.1 3.8h11.8l-1.3 7.3a4.7 4.7 0 0 1-9.2 0L6.1 3.8Z"/>
    <path d="M7.2 8.1h9.6"/>
    <path d="M12 15.8v4.4M8.3 20.2h7.4"/>
    <path d="M17.8 6.5h1.7v4.2a2.5 2.5 0 0 1-5 0"/>
    <circle cx="11" cy="11" r=".7" fill="currentColor" stroke="none"/>
    <circle cx="13.6" cy="12.4" r=".7" fill="currentColor" stroke="none"/>
  `,
  system: `
    <circle cx="12" cy="12" r="8.4"/>
    <path d="M12 3.6a8.4 8.4 0 0 1 0 16.8Z" fill="currentColor" stroke="none"/>
  `,
  paw: `
    <circle cx="5.2" cy="11.2" r="2.1" fill="currentColor" stroke="none"/>
    <circle cx="9.3" cy="7.4" r="2.15" fill="currentColor" stroke="none"/>
    <circle cx="14.7" cy="7.4" r="2.15" fill="currentColor" stroke="none"/>
    <circle cx="18.8" cy="11.2" r="2.1" fill="currentColor" stroke="none"/>
    <path d="M12 11.8c-2.9 0-5.4 2.2-5.4 4.8 0 1.8 1.5 3.1 3.2 3.1 1 0 1.6-.4 2.2-.4s1.2.4 2.2.4c1.7 0 3.2-1.3 3.2-3.1 0-2.6-2.5-4.8-5.4-4.8Z" fill="currentColor" stroke="none"/>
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
  landscape: `
    <rect x="2.8" y="6.2" width="18.4" height="11.6" rx="2"/>
    <path d="M6.2 14.9h2.2M15.6 14.9h2.2"/>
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
  sudoku: `
    <rect x="5.6" y="4.4" width="28.8" height="31.2" rx="4" fill="#f7f2e2" stroke="#1d3140" stroke-width="2"/>
    <rect x="9.2" y="8" width="21.6" height="24" rx="1.6" fill="#fbf7ec" stroke="#b08a52" stroke-width="1.1"/>
    <rect x="16.6" y="16.2" width="6.8" height="6.8" rx="1" fill="#f2d89a" opacity=".8"/>
    <path d="M16.4 8v24M23.6 8v24M9.2 16h21.6M9.2 24h21.6" stroke="#b08a52" stroke-width="1.5"/>
    <path d="M12.8 8v24M20 8v24M27.2 8v24M9.2 12h21.6M9.2 20h21.6M9.2 28h21.6" stroke="#d8c79f" stroke-width=".55"/>
    <text x="12.8" y="14.6" text-anchor="middle" font-family="'Segoe UI',sans-serif" font-size="6.6" font-weight="800" fill="#22384a">5</text>
    <text x="20" y="14.6" text-anchor="middle" font-family="'Segoe UI',sans-serif" font-size="6.6" font-weight="800" fill="#22384a">3</text>
    <text x="27.2" y="14.6" text-anchor="middle" font-family="'Segoe UI',sans-serif" font-size="6.6" font-weight="800" fill="#22384a">7</text>
    <text x="12.8" y="22.4" text-anchor="middle" font-family="'Segoe UI',sans-serif" font-size="6.6" font-weight="800" fill="#22384a">1</text>
    <text x="20" y="22.4" text-anchor="middle" font-family="'Segoe UI',sans-serif" font-size="6.6" font-weight="800" fill="#8c1e31">9</text>
    <text x="27.2" y="22.4" text-anchor="middle" font-family="'Segoe UI',sans-serif" font-size="6.6" font-weight="800" fill="#22384a">4</text>
    <text x="12.8" y="30.2" text-anchor="middle" font-family="'Segoe UI',sans-serif" font-size="6.6" font-weight="800" fill="#22384a">8</text>
    <text x="20" y="30.2" text-anchor="middle" font-family="'Segoe UI',sans-serif" font-size="6.6" font-weight="800" fill="#22384a">2</text>
    <text x="27.2" y="30.2" text-anchor="middle" font-family="'Segoe UI',sans-serif" font-size="6.6" font-weight="800" fill="#22384a">6</text>
  `,
  spider: `
    <rect x="8.2" y="3.6" width="24.6" height="32.8" rx="3.2" fill="#f7f2e2" stroke="#2b0a12" stroke-width="1.9"/>
    <rect x="10.8" y="6.2" width="19.4" height="27.4" rx="1.5" fill="none" stroke="#c4a66d" stroke-width="1.1"/>
    <path d="M20 8.2c-3.1 4.2-8.4 6.5-8.4 11 0 2.7 2 4.6 4.6 4.6 1.3 0 2.5-.6 3.3-1.5-.3 2.6-1.1 4.6-2.2 6.3h5.4c-1.1-1.7-1.9-3.7-2.2-6.3.8.9 2 1.5 3.3 1.5 2.6 0 4.6-1.9 4.6-4.6 0-4.5-5.3-6.8-8.4-11Z" fill="#16161b"/>
    <path d="M20 24.8v3.2M17.1 28.8h5.8" stroke="#c4a66d" stroke-width="1.2" stroke-linecap="round"/>
    <path d="M13.1 8.8c-.8 1.1-2.2 1.7-2.2 2.9 0 .7.5 1.2 1.2 1.2.4 0 .7-.2.9-.4-.1.7-.3 1.2-.6 1.7h1.6c-.3-.5-.5-1-.6-1.7.2.2.5.4.9.4.7 0 1.2-.5 1.2-1.2 0-1.2-1.4-1.8-2.2-2.9Z" fill="#b22e46"/>
  `,
  tetris: `
    <rect x="13" y="4" width="5.5" height="5.5" rx="1" fill="#a05bd8" stroke="#552678" stroke-width="1.1"/>
    <rect x="18.5" y="4" width="5.5" height="5.5" rx="1" fill="#a05bd8" stroke="#552678" stroke-width="1.1"/>
    <rect x="24" y="4" width="5.5" height="5.5" rx="1" fill="#a05bd8" stroke="#552678" stroke-width="1.1"/>
    <rect x="18.5" y="9.5" width="5.5" height="5.5" rx="1" fill="#a05bd8" stroke="#552678" stroke-width="1.1"/>
    <rect x="5.5" y="16" width="5.5" height="5.5" rx="1" fill="#e79a3c" stroke="#8a4d12" stroke-width="1.1"/>
    <rect x="5.5" y="21.5" width="5.5" height="5.5" rx="1" fill="#e79a3c" stroke="#8a4d12" stroke-width="1.1"/>
    <rect x="11" y="21.5" width="5.5" height="5.5" rx="1" fill="#e79a3c" stroke="#8a4d12" stroke-width="1.1"/>
    <rect x="16.5" y="21.5" width="5.5" height="5.5" rx="1" fill="#e79a3c" stroke="#8a4d12" stroke-width="1.1"/>
    <rect x="24.5" y="22" width="5.5" height="5.5" rx="1" fill="#e8c84a" stroke="#8a6e12" stroke-width="1.1"/>
    <rect x="30" y="22" width="5.5" height="5.5" rx="1" fill="#e8c84a" stroke="#8a6e12" stroke-width="1.1"/>
    <rect x="24.5" y="27.5" width="5.5" height="5.5" rx="1" fill="#e8c84a" stroke="#8a6e12" stroke-width="1.1"/>
    <rect x="30" y="27.5" width="5.5" height="5.5" rx="1" fill="#e8c84a" stroke="#8a6e12" stroke-width="1.1"/>
    <path d="M14.2 5.2h2.4M19.7 5.2h2.4M25.2 5.2h2.4M19.7 10.7h2.4M6.7 17.2h2.4M6.7 22.7h2.4M12.2 22.7h2.4M17.7 22.7h2.4M25.7 23.2h2.4M31.2 23.2h2.4M25.7 28.7h2.4M31.2 28.7h2.4" stroke="#fff4d6" stroke-width=".9" opacity=".32"/>
  `,
  watersort: `
    <path d="M6.4 6h7v25.6a3.5 3.5 0 0 1-7 0Z" fill="#ffffff" fill-opacity=".055" stroke="#8f98a8" stroke-width="1.4"/>
    <path d="M16.4 8.5h7v23.1a3.5 3.5 0 0 1-7 0Z" fill="#ffffff" fill-opacity=".055" stroke="#8f98a8" stroke-width="1.4"/>
    <path d="M26.4 5.5h7v26.1a3.5 3.5 0 0 1-7 0Z" fill="#ffffff" fill-opacity=".055" stroke="#8f98a8" stroke-width="1.4"/>
    <path d="M7.1 25.5h5.6v6.5a2.8 2.8 0 0 1-5.6 0Z" fill="#e6b23c"/>
    <rect x="7.1" y="21.5" width="5.6" height="4.1" fill="#45c7bf"/>
    <rect x="7.1" y="17.5" width="5.6" height="4.1" fill="#e0608d"/>
    <path d="M17.1 12.5h5.6v19.5a2.8 2.8 0 0 1-5.6 0Z" fill="#5fbf6a"/>
    <path d="M27.1 29h5.6v3a2.8 2.8 0 0 1-5.6 0Z" fill="#7a8fe8"/>
    <rect x="27.1" y="24.5" width="5.6" height="4.6" fill="#e0608d"/>
    <rect x="27.1" y="20" width="5.6" height="4.6" fill="#e6b23c"/>
    <path d="M7.1 25.5h5.6M7.1 21.5h5.6M7.1 17.5h5.6M17.1 12.5h5.6M27.1 29h5.6M27.1 24.5h5.6M27.1 20h5.6" stroke="#0b232a" stroke-width=".7" opacity=".38"/>
    <path d="M6.4 6h7v25.6a3.5 3.5 0 0 1-7 0Z" fill="none" stroke="#b8c0cc" stroke-width="1.3"/>
    <path d="M16.4 8.5h7v23.1a3.5 3.5 0 0 1-7 0Z" fill="none" stroke="#b8c0cc" stroke-width="1.3"/>
    <path d="M26.4 5.5h7v26.1a3.5 3.5 0 0 1-7 0Z" fill="none" stroke="#b8c0cc" stroke-width="1.3"/>
    <rect x="5.9" y="5" width="8" height="2.3" rx="1.15" fill="#b7bfcc" stroke="#4f5968" stroke-width=".9"/>
    <rect x="15.9" y="7.5" width="8" height="2.3" rx="1.15" fill="#b7bfcc" stroke="#4f5968" stroke-width=".9"/>
    <rect x="25.9" y="4.5" width="8" height="2.3" rx="1.15" fill="#b7bfcc" stroke="#4f5968" stroke-width=".9"/>
    <path d="M7.7 9.4v17.2M17.7 12v15.8M27.7 9v17.2" stroke="#ffffff" stroke-width=".9" opacity=".45" stroke-linecap="round"/>
  `,
  snake: `
    <rect x="25" y="12" width="6" height="6" fill="#6edb83" stroke="#173b24" stroke-width=".9"/>
    <rect x="19" y="12" width="6" height="6" fill="#4ecb73" stroke="#173b24" stroke-width=".9"/>
    <rect x="13" y="12" width="6" height="6" fill="#6edb83" stroke="#173b24" stroke-width=".9"/>
    <rect x="13" y="18" width="6" height="6" fill="#4ecb73" stroke="#173b24" stroke-width=".9"/>
    <rect x="13" y="24" width="6" height="6" fill="#6edb83" stroke="#173b24" stroke-width=".9"/>
    <rect x="19" y="24" width="6" height="6" fill="#4ecb73" stroke="#173b24" stroke-width=".9"/>
    <rect x="25" y="24" width="6" height="6" fill="#6edb83" stroke="#173b24" stroke-width=".9"/>
    <rect x="31" y="24" width="6" height="6" fill="#4ecb73" stroke="#173b24" stroke-width=".9"/>
    <rect x="14.4" y="19.4" width="1.4" height="1.4" fill="#a8f5a8" opacity=".7"/>
    <rect x="26.4" y="25.4" width="1.4" height="1.4" fill="#a8f5a8" opacity=".7"/>
    <rect x="23.5" y="4.5" width="8.5" height="8" rx="1.8" fill="#9cf0a2" stroke="#173b24" stroke-width="1"/>
    <circle cx="29.4" cy="8" r="1.25" fill="#122016"/>
    <circle cx="29.8" cy="7.6" r=".4" fill="#ffffff"/>
    <path d="M32 8.3h2.5l.7-.9M34.5 8.3l.7.9" stroke="#ff7a8a" stroke-width=".9" stroke-linecap="round"/>
    <circle cx="7.7" cy="29.2" r="4.3" fill="#cf2f45" stroke="#7d1220" stroke-width="1.1"/>
    <circle cx="6.2" cy="27.6" r="1.2" fill="#ff9a8f"/>
    <path d="M7.9 24.9v-2.2" stroke="#7c4a21" stroke-width="1" stroke-linecap="round"/>
    <path d="M8.1 23.2c1.5-2.8 4.1-2.7 4.9-1.3-1.3 1.9-3.3 2.3-4.9 1.3Z" fill="#68d391" stroke="#2f7b4c" stroke-width=".6"/>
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
