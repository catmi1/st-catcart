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
    <rect x="9.5" y="4.5" width="23.5" height="31" rx="4.2" fill="#18382a"/>
    <rect x="7" y="3" width="23.5" height="30.5" rx="4" fill="#4f9473" stroke="#152b21" stroke-width="1.6"/>
    <rect x="7" y="3" width="21" height="27.5" rx="3.4" fill="#f7f1e1" stroke="#242922" stroke-width="1.5"/>
    <rect x="10.2" y="6.2" width="14.6" height="21" rx="1.8" fill="none" stroke="#c9a55c" stroke-width="1"/>
    <path d="M17.5 9.2v15M12.4 12.6h10.2v5.4H12.4Z" fill="none" stroke="#b8293d" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round"/>
  `,
  '2048': `
    <rect x="3.5" y="3.5" width="33" height="33" rx="5" fill="#3a200c" stroke="#241206" stroke-width="1.4"/>
    <rect x="6" y="6" width="12.8" height="12.8" rx="2.4" fill="#f5ecd6" stroke="#2a1709" stroke-width="1.1"/>
    <rect x="21.2" y="6" width="12.8" height="12.8" rx="2.4" fill="#ebd08c" stroke="#2a1709" stroke-width="1.1"/>
    <rect x="6" y="21.2" width="12.8" height="12.8" rx="2.4" fill="#d98c38" stroke="#2a1709" stroke-width="1.1"/>
    <rect x="21.2" y="21.2" width="12.8" height="12.8" rx="2.4" fill="#c93247" stroke="#2a1709" stroke-width="1.1"/>
    <path d="M7.6 7.8h3M22.8 7.8h3M7.6 23h3M22.8 23h3" stroke="#fff9eb" stroke-width="1.2" stroke-linecap="round" opacity=".65"/>
    <text x="12.4" y="15.8" text-anchor="middle" font-size="9.5" font-weight="900" fill="#362210">2</text>
    <text x="27.6" y="15.8" text-anchor="middle" font-size="9.5" font-weight="900" fill="#362210">4</text>
    <text x="12.4" y="31" text-anchor="middle" font-size="9.5" font-weight="900" fill="#fff7e8">8</text>
    <text x="27.6" y="30.6" text-anchor="middle" font-size="7.2" font-weight="900" fill="#ffefc4">64</text>
  `,
  minesweeper: `
    <rect x="3.5" y="3.5" width="33" height="33" rx="4.8" fill="#1d2830" stroke="#121a20" stroke-width="1.3"/>
    <rect x="5.8" y="5.8" width="13.2" height="13.2" rx="2" fill="#e6e1d3" stroke="#182026" stroke-width="1.1"/>
    <path d="M6.8 18h11.2V6.8" fill="none" stroke="#9e9b8f" stroke-width="1.4"/>
    <path d="M11 8.4v8.2" stroke="#222520" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M11.6 8.4l5.4 2.5-5.4 2.5Z" fill="#c93247"/>
    <rect x="21" y="5.8" width="13.2" height="13.2" rx="2" fill="#c7c3b5" stroke="#182026" stroke-width="1.1"/>
    <text x="27.6" y="16" text-anchor="middle" font-size="10.5" font-weight="900" fill="#25549c">1</text>
    <rect x="5.8" y="21" width="13.2" height="13.2" rx="2" fill="#c7c3b5" stroke="#182026" stroke-width="1.1"/>
    <text x="12.4" y="31.2" text-anchor="middle" font-size="10.5" font-weight="900" fill="#b8293d">3</text>
    <rect x="21" y="21" width="13.2" height="13.2" rx="2" fill="#d94154" stroke="#182026" stroke-width="1.1"/>
    <path d="M27.6 22.8v9.6M22.8 27.6h9.6M24.2 24.2l6.8 6.8M31 24.2l-6.8 6.8" stroke="#1b1c20" stroke-width="1.7" stroke-linecap="round"/>
    <circle cx="27.6" cy="27.6" r="3.4" fill="#1b1c20"/>
    <circle cx="26.4" cy="26.4" r="1.2" fill="#ebd08c"/>
  `,
  freecell: `
    <g transform="rotate(-11 16 22)">
    <rect x="6.5" y="6.5" width="18.5" height="26.5" rx="3" fill="#e6decb" stroke="#261015" stroke-width="1.6"/>
    <path d="M12.5 11.2l-2.2 3 2.2 3 2.2-3Z" fill="#202328"/>
    </g>
    <g transform="rotate(7 24 21)">
    <rect x="14.5" y="5.5" width="19.5" height="27.5" rx="3.2" fill="#faf4e6" stroke="#261015" stroke-width="1.7"/>
    <rect x="17" y="8" width="14.5" height="22.5" rx="1.4" fill="none" stroke="#d4b87a" stroke-width=".9"/>
    <text x="19.6" y="13.4" text-anchor="middle" font-size="6.4" font-weight="900" fill="#b8293d">A</text>
    <path d="M24.2 25.2c-3.4-2.5-5.6-4.5-5.6-6.9 0-1.7 1.3-3 2.9-3 1.1 0 2.1.6 2.7 1.6.6-1 1.6-1.6 2.7-1.6 1.6 0 2.9 1.3 2.9 3 0 2.4-2.2 4.4-5.6 6.9Z" fill="#b8293d"/>
    </g>
  `,
  sudoku: `
    <rect x="4" y="4" width="32" height="32" rx="4.5" fill="#f7f1e1" stroke="#152330" stroke-width="1.8"/>
    <rect x="14.7" y="14.7" width="10.6" height="10.6" fill="#ebd08c"/>
    <path d="M14.7 4.8v30.4M25.3 4.8v30.4M4.8 14.7h30.4M4.8 25.3h30.4" stroke="#7d8ea1" stroke-width="1.3"/>
    <rect x="14.7" y="14.7" width="10.6" height="10.6" fill="none" stroke="#b8293d" stroke-width="1.4"/>
    <text x="9.6" y="12.7" text-anchor="middle" font-size="8.6" font-weight="900" fill="#213547">5</text>
    <text x="30.4" y="12.7" text-anchor="middle" font-size="8.6" font-weight="900" fill="#213547">3</text>
    <text x="20" y="23.2" text-anchor="middle" font-size="9.4" font-weight="900" fill="#b8293d">9</text>
    <text x="9.6" y="33.4" text-anchor="middle" font-size="8.6" font-weight="900" fill="#213547">8</text>
    <text x="30.4" y="33.4" text-anchor="middle" font-size="8.6" font-weight="900" fill="#213547">2</text>
  `,
  spider: `
    <g stroke="#ebd08c" stroke-linecap="round" fill="none" opacity=".62">
      <path d="M36.8 3.2 21.8 3.2M36.8 3.2 24.4 10.2M36.8 3.2 30.2 15.8M36.8 3.2 36.8 18.2" stroke-width=".95"/>
      <path d="M29.6 3.2Q31.4 6 30.8 6.6Q33 8 33.6 9.3Q34.5 10.6 36.8 10.5" stroke-width=".85"/>
      <path d="M24 3.2Q26.8 7 26.2 9.2Q29 11.4 31.2 13.8Q33.4 15.2 36.8 15.6" stroke-width=".85"/>
    </g>
    <rect x="4.4" y="5.2" width="18.2" height="23.2" rx="2.8" fill="#e8dec9" stroke="#1b0a18" stroke-width="1.55"/>
    <text x="8.8" y="11.8" text-anchor="middle" font-family="Georgia,serif" font-size="6.2" font-weight="900" fill="#181820">K</text>
    <path d="M18.8 7.4c-.9 1.2-2.2 1.9-2.2 3 0 .8.6 1.3 1.3 1.3.4 0 .7-.2.9-.4-.1.7-.3 1.1-.6 1.6h1.2c-.3-.5-.5-.9-.6-1.6.2.2.5.4.9.4.7 0 1.3-.5 1.3-1.3 0-1.1-1.3-1.8-2.2-3Z" fill="#181820"/>
    <rect x="7.4" y="13.4" width="19.2" height="22.4" rx="2.9" fill="#faf4e6" stroke="#1b0a18" stroke-width="1.65"/>
    <rect x="9.6" y="15.6" width="14.8" height="18" rx="1.4" fill="none" stroke="#d4b87a" stroke-width=".85"/>
    <path d="M17 18.6c-2.2 2.9-5.3 4.5-5.3 7.3 0 1.8 1.3 3.1 3.1 3.1.9 0 1.7-.4 2.2-1-.2 1.6-.7 2.8-1.4 3.8h2.8c-.7-1-1.2-2.2-1.4-3.8.5.6 1.3 1 2.2 1 1.8 0 3.1-1.3 3.1-3.1 0-2.8-3.1-4.4-5.3-7.3Z" fill="#181820"/>
    <path d="M29.2 3.6v16.4" stroke="#f5dc93" stroke-width="1.15" stroke-linecap="round"/>
    <g fill="none" stroke-linecap="round" stroke-linejoin="round">
      <path d="M27.1 25.4 23.9 21.8l-1.3 2M26.7 26.6 23.1 25.8l-1.2 2.3M26.9 28 23.5 29.5l-.5 2.4M27.7 29.2 25.4 32.4l.6 2M31.3 25.4 34.5 21.8l1.3 2M31.7 26.6 35.3 25.8l1.2 2.3M31.5 28 34.9 29.5l.5 2.4M30.7 29.2 33 32.4l-.6 2" stroke="#180b15" stroke-width="2.4"/>
      <path d="M27.1 25.4 23.9 21.8l-1.3 2M26.7 26.6 23.1 25.8l-1.2 2.3M26.9 28 23.5 29.5l-.5 2.4M27.7 29.2 25.4 32.4l.6 2M31.3 25.4 34.5 21.8l1.3 2M31.7 26.6 35.3 25.8l1.2 2.3M31.5 28 34.9 29.5l.5 2.4M30.7 29.2 33 32.4l-.6 2" stroke="#f2d68a" stroke-width="1.15"/>
    </g>
    <ellipse cx="29.2" cy="23.4" rx="4.1" ry="4.7" fill="#17161e" stroke="#f2d68a" stroke-width="1.2"/>
    <path d="M29.2 20.9 31 23.4 29.2 25.9 27.4 23.4Z" fill="#d9384e"/>
    <circle cx="29.2" cy="29.3" r="2.45" fill="#17161e" stroke="#f2d68a" stroke-width="1.15"/>
    <circle cx="28.3" cy="30.1" r=".58" fill="#f7e09e"/>
    <circle cx="30.1" cy="30.1" r=".58" fill="#f7e09e"/>
  `,
  tetris: `
    <rect x="4" y="4" width="32" height="32" rx="4.5" fill="#f5eedc" stroke="#1b182b" stroke-width="1.8"/>
    <g shape-rendering="crispEdges">
    <path d="M13 5.5v29M20 5.5v29M27 5.5v29M5.5 13h29M5.5 20h29M5.5 27h29" stroke="#d8d0bc" stroke-width=".7"/>
    <rect x="13" y="6" width="7" height="7" fill="#c93247" stroke="#24151a" stroke-width="1.3"/>
    <rect x="20" y="6" width="7" height="7" fill="#c93247" stroke="#24151a" stroke-width="1.3"/>
    <rect x="27" y="6" width="7" height="7" fill="#c93247" stroke="#24151a" stroke-width="1.3"/>
    <rect x="20" y="13" width="7" height="7" fill="#c93247" stroke="#24151a" stroke-width="1.3"/>
    <rect x="14.5" y="7.5" width="2" height="2" fill="#fff5e6"/>
    <rect x="21.5" y="7.5" width="2" height="2" fill="#fff5e6"/>
    <rect x="28.5" y="7.5" width="2" height="2" fill="#fff5e6"/>
    <rect x="21.5" y="14.5" width="2" height="2" fill="#fff5e6"/>
    <rect x="6" y="13" width="7" height="7" fill="#324e6e" stroke="#182230" stroke-width="1.3"/>
    <rect x="6" y="20" width="7" height="7" fill="#324e6e" stroke="#182230" stroke-width="1.3"/>
    <rect x="6" y="27" width="7" height="7" fill="#324e6e" stroke="#182230" stroke-width="1.3"/>
    <rect x="13" y="27" width="7" height="7" fill="#324e6e" stroke="#182230" stroke-width="1.3"/>
    <rect x="7.5" y="14.5" width="2" height="2" fill="#d9e8f5"/>
    <rect x="7.5" y="21.5" width="2" height="2" fill="#d9e8f5"/>
    <rect x="7.5" y="28.5" width="2" height="2" fill="#d9e8f5"/>
    <rect x="14.5" y="28.5" width="2" height="2" fill="#d9e8f5"/>
    <rect x="20" y="20" width="7" height="7" fill="#d99f32" stroke="#2b1e08" stroke-width="1.3"/>
    <rect x="27" y="20" width="7" height="7" fill="#d99f32" stroke="#2b1e08" stroke-width="1.3"/>
    <rect x="20" y="27" width="7" height="7" fill="#d99f32" stroke="#2b1e08" stroke-width="1.3"/>
    <rect x="27" y="27" width="7" height="7" fill="#d99f32" stroke="#2b1e08" stroke-width="1.3"/>
    <rect x="21.5" y="21.5" width="2" height="2" fill="#fff6d9"/>
    <rect x="28.5" y="21.5" width="2" height="2" fill="#fff6d9"/>
    <rect x="21.5" y="28.5" width="2" height="2" fill="#fff6d9"/>
    <rect x="28.5" y="28.5" width="2" height="2" fill="#fff6d9"/>
    </g>
  `,
  watersort: `
    <rect x="4" y="4" width="32" height="32" rx="4.5" fill="#f5eedc" stroke="#16262b" stroke-width="1.8"/>
    <rect x="6.5" y="31.2" width="27" height="2.4" rx="1" fill="#8f6c47"/>
    <path d="M8.6 11.8h6.2v15.4a3.1 3.1 0 0 1-6.2 0Z" fill="#e8e1ce"/>
    <path d="M9.2 22.8h5v4.4a2.5 2.5 0 0 1-5 0Z" fill="#2e6f78"/>
    <rect x="9.2" y="17.2" width="5" height="5.7" fill="#d99f32"/>
    <path d="M8.6 11.8h6.2v15.4a3.1 3.1 0 0 1-6.2 0Z" fill="none" stroke="#222a2e" stroke-width="1.5"/>
    <rect x="7.6" y="10.2" width="8.2" height="2.2" rx="1.1" fill="#dcd5c2" stroke="#222a2e" stroke-width="1.1"/>
    <rect x="18.2" y="6.2" width="3.6" height="4" rx=".9" fill="#a8743e" stroke="#24180c" stroke-width="1"/>
    <rect x="17.8" y="9" width="4.4" height="1.3" fill="#ebd08c"/>
    <path d="M16.9 11.8h6.2v15.4a3.1 3.1 0 0 1-6.2 0Z" fill="#c93247"/>
    <path d="M16.9 11.8h6.2v15.4a3.1 3.1 0 0 1-6.2 0Z" fill="none" stroke="#222a2e" stroke-width="1.5"/>
    <rect x="15.9" y="10.2" width="8.2" height="2.2" rx="1.1" fill="#ebd08c" stroke="#222a2e" stroke-width="1.1"/>
    <path d="M18.6 14.4v11.5" stroke="#fff7eb" stroke-width="1.1" opacity=".65" stroke-linecap="round"/>
    <path d="M25.2 11.8h6.2v15.4a3.1 3.1 0 0 1-6.2 0Z" fill="#e8e1ce"/>
    <path d="M25.8 22.8h5v4.4a2.5 2.5 0 0 1-5 0Z" fill="#d99f32"/>
    <rect x="25.8" y="17.2" width="5" height="5.7" fill="#2e6f78"/>
    <path d="M25.2 11.8h6.2v15.4a3.1 3.1 0 0 1-6.2 0Z" fill="none" stroke="#222a2e" stroke-width="1.5"/>
    <rect x="24.2" y="10.2" width="8.2" height="2.2" rx="1.1" fill="#dcd5c2" stroke="#222a2e" stroke-width="1.1"/>
  `,
  snake: `
    <rect x="4" y="4" width="32" height="32" rx="4.5" fill="#d2d7bc" stroke="#1c2419" stroke-width="1.8"/>
    <g shape-rendering="crispEdges">
    <rect x="6" y="6" width="14" height="14" fill="#c8ceb0" opacity=".55"/>
    <rect x="20" y="20" width="14" height="14" fill="#c8ceb0" opacity=".55"/>
    <rect x="8.5" y="26.5" width="4.5" height="4.5" fill="none" stroke="#3b4530" stroke-width="1.2"/>
    <rect x="10.1" y="28.1" width="1.4" height="1.4" fill="#3b4530"/>
    <rect x="7.5" y="18.5" width="6.5" height="6.5" fill="none" stroke="#242c1d" stroke-width="1.3"/>
    <rect x="9.5" y="20.5" width="2.5" height="2.5" fill="#242c1d"/>
    <rect x="15" y="18.5" width="6.5" height="6.5" fill="none" stroke="#242c1d" stroke-width="1.3"/>
    <rect x="17" y="20.5" width="2.5" height="2.5" fill="#3b4530"/>
    <rect x="15" y="10.5" width="6.5" height="6.5" fill="none" stroke="#242c1d" stroke-width="1.3"/>
    <rect x="17" y="12.5" width="2.5" height="2.5" fill="#242c1d"/>
    <rect x="22.5" y="10.2" width="7" height="7" fill="#1e2618"/>
    <rect x="26.6" y="11.5" width="1.5" height="1.5" fill="#d2d7bc"/>
    <rect x="26.6" y="14.4" width="1.5" height="1.5" fill="#d2d7bc"/>
    <rect x="29.5" y="12.8" width="2.6" height="1.8" fill="#c93247"/>
    <rect x="27" y="22.5" width="3" height="2.6" fill="#c93247"/>
    <rect x="27" y="28.1" width="3" height="2.6" fill="#c93247"/>
    <rect x="24.4" y="25.1" width="2.6" height="3" fill="#c93247"/>
    <rect x="30" y="25.1" width="2.6" height="3" fill="#c93247"/>
    <rect x="27.3" y="25.4" width="2.4" height="2.4" fill="#f7b7c0"/>
    </g>
  `,
  texasholdem: `
    <g transform="rotate(-10 15 20)">
      <rect x="6.5" y="7.5" width="16" height="22" rx="2.6" fill="#f8f4ea" stroke="#18221c" stroke-width="1.6"/>
      <text x="10.2" y="15.2" font-family="Georgia,serif" font-size="7.2" font-weight="800" fill="#151d2b">A</text>
      <path d="M14.5 16.2c-2 2.4-3.6 3.7-3.6 5.2a2.1 2.1 0 0 0 3.2 1.7l-.5 2.1h1.8l-.5-2.1a2.1 2.1 0 0 0 3.2-1.7c0-1.5-1.6-2.8-3.6-5.2Z" fill="#151d2b"/>
    </g>
    <g transform="rotate(8 24 20)">
      <rect x="17" y="6.8" width="16" height="22" rx="2.6" fill="#f8f4ea" stroke="#18221c" stroke-width="1.6"/>
      <text x="20.6" y="14.6" font-family="Georgia,serif" font-size="7.2" font-weight="800" fill="#b8293d">A</text>
      <path d="M25 23.6c-2.8-1.9-4.1-3.3-4.1-4.8a2.1 2.1 0 0 1 3.7-1.3l.4.5.4-.5a2.1 2.1 0 0 1 3.7 1.3c0 1.5-1.3 2.9-4.1 4.8Z" fill="#b8293d"/>
    </g>
    <circle cx="27.5" cy="29" r="7.2" fill="#b8293d" stroke="#18221c" stroke-width="1.5"/>
    <circle cx="27.5" cy="29" r="5" fill="none" stroke="#ebd08c" stroke-width="1.4" stroke-dasharray="2.4 2"/>
    <circle cx="27.5" cy="29" r="2.2" fill="#ebd08c"/>
  `,
  blackjack: `
    <circle cx="20" cy="21.6" r="15.2" fill="#361219" stroke="#997740" stroke-width="1" opacity=".82"/>
    <path d="M14.4 10.6 13.4 5.4l3.7 2.8L20 4.2l2.9 4 3.7-2.8-1 5.2Z" fill="#f2d68a" stroke="#1c0a0e" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M20 11.4c-5.4 6.2-12.2 9.4-12.2 15.2 0 3.7 2.9 6.3 6.5 6.3 2 0 3.6-.8 4.7-2.1-.4 2.4-1.4 4.2-2.8 5.6h7.6c-1.4-1.4-2.4-3.2-2.8-5.6 1.1 1.3 2.7 2.1 4.7 2.1 3.6 0 6.5-2.6 6.5-6.3 0-5.8-6.8-9-12.2-15.2Z" fill="#17171d" stroke="#f2d68a" stroke-width="1.75" stroke-linejoin="round"/>
    <text x="20" y="28.6" text-anchor="middle" font-family="Georgia,serif" font-size="11.2" font-weight="900" fill="#f7e09e" letter-spacing="-0.3">21</text>
    <circle cx="7.4" cy="14" r="1.1" fill="#ebd08c"/>
    <circle cx="32.6" cy="14" r="1.1" fill="#ebd08c"/>
  `,
  catnest: `
    <circle cx="20" cy="19.5" r="14.6" fill="#1c3426" opacity=".58"/>
    <path d="M20 13.4V7.8" stroke="#17281c" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M20 9.6c-2.6-2.8-5.5-2.9-6.6-1.3-.9 1.3.8 3.6 4.5 3.3Z" fill="#63c778" stroke="#17281c" stroke-width="1.35" stroke-linejoin="round"/>
    <path d="M20 8.9c2.6-2.9 5.6-3 6.7-1.3.9 1.3-.8 3.6-4.5 3.3Z" fill="#85e08d" stroke="#17281c" stroke-width="1.35" stroke-linejoin="round"/>
    <path d="M11.2 17.6 9.8 10.2l5.8 3.2c1.4-.4 2.9-.6 4.4-.6s3 .2 4.4.6l5.8-3.2-1.4 7.4c.7 1.3 1.1 2.7 1.1 4.2 0 4.8-4.4 7.5-9.9 7.5s-9.9-2.7-9.9-7.5c0-1.5.4-2.9 1.1-4.2Z" fill="#faf4e6" stroke="#18221b" stroke-width="1.65" stroke-linejoin="round"/>
    <path d="M18.2 13.2v2.4M20 12.9v2.8M21.8 13.2v2.4" stroke="#d99341" stroke-width="1.3" stroke-linecap="round"/>
    <path d="M12 12.6l2.5 1.4-1.8 2.2Z" fill="#e59a92"/>
    <path d="M28 12.6l-2.5 1.4 1.8 2.2Z" fill="#e59a92"/>
    <path d="M14.1 19.2c.8-1.2 2.2-1.2 3 0M22.9 19.2c.8-1.2 2.2-1.2 3 0" fill="none" stroke="#221e1b" stroke-width="1.55" stroke-linecap="round"/>
    <ellipse cx="13.2" cy="21.2" rx="1.65" ry="1" fill="#ec9a94" opacity=".8"/>
    <ellipse cx="26.8" cy="21.2" rx="1.65" ry="1" fill="#ec9a94" opacity=".8"/>
    <path d="M18.7 20.8c.5.7 1 .8 1.3.2.3.6.8.5 1.3-.2" fill="none" stroke="#221e1b" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M5.4 25.8c0-1.4 1.2-2.4 2.8-2.4h23.6c1.6 0 2.8 1 2.8 2.4 0 1.2-.7 2.1-1.6 2.4l-1.5 5.1c-.5 1.7-2 2.8-3.8 2.8H12.3c-1.8 0-3.3-1.1-3.8-2.8L7 28.2c-.9-.3-1.6-1.2-1.6-2.4Z" fill="#d9a552" stroke="#1b150e" stroke-width="1.6" stroke-linejoin="round"/>
    <rect x="5.4" y="23.4" width="29.2" height="4.4" rx="2.2" fill="#ebd08c" stroke="#1b150e" stroke-width="1.5"/>
    <path d="M10.4 23.8l-1.1 3.6M16.5 23.8l-1.1 3.6M23.5 23.8l-1.1 3.6M29.6 23.8l-1.1 3.6" stroke="#9e6d29" stroke-width="1.15" stroke-linecap="round"/>
    <path d="M10.6 31.8h18.8" stroke="#9e6d29" stroke-width="1.2" stroke-linecap="round" opacity=".75"/>
    <ellipse cx="13.4" cy="24.8" rx="2.4" ry="1.8" fill="#faf4e6" stroke="#1b150e" stroke-width="1.35"/>
    <ellipse cx="26.6" cy="24.8" rx="2.4" ry="1.8" fill="#faf4e6" stroke="#1b150e" stroke-width="1.35"/>
    <path d="M20 30.2l-3.4-1.8v3.6Zm0 0 3.4-1.8v3.6Z" fill="#c93247" stroke="#1b150e" stroke-width="1.15" stroke-linejoin="round"/>
    <circle cx="20" cy="30.2" r="1.45" fill="#e84a5f" stroke="#1b150e" stroke-width="1.1"/>
  `,
  go: `
    <rect x="3.5" y="3.5" width="33" height="33" rx="5" fill="#c79a58" stroke="#472f14" stroke-width="1.5"/>
    <path d="M10 10h20M10 20h20M10 30h20M10 10v20M20 10v20M30 10v20" stroke="#4f3314" stroke-width="1.2"/>
    <circle cx="20" cy="20" r="1.4" fill="#4f3314"/>
    <circle cx="14.5" cy="14.5" r="5" fill="#18191e" stroke="#444" stroke-width="0.8"/>
    <circle cx="13" cy="13" r="1.4" fill="#6d717d" opacity="0.65"/>
    <circle cx="25.5" cy="14.5" r="5" fill="#f7f1e1" stroke="#6c5838" stroke-width="0.8"/>
    <circle cx="24" cy="13" r="1.3" fill="#ffffff"/>
    <circle cx="25.5" cy="25.5" r="5" fill="#18191e" stroke="#444" stroke-width="0.8"/>
    <circle cx="25.5" cy="25.5" r="1.6" fill="none" stroke="#ebd08c" stroke-width="1.2"/>
    <circle cx="14.5" cy="25.5" r="5" fill="#f7f1e1" stroke="#6c5838" stroke-width="0.8"/>
  `,
  gomoku: `
    <rect x="3.5" y="3.5" width="33" height="33" rx="5" fill="#c79a58" stroke="#472f14" stroke-width="1.5"/>
    <path d="M9 11h22M9 20h22M9 29h22M11 9v22M20 9v22M29 9v22" stroke="#4f3314" stroke-width="1.15"/>
    <line x1="10.5" y1="29.5" x2="29.5" y2="10.5" stroke="#b8293d" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="11" cy="29" r="3.6" fill="#18191e"/>
    <circle cx="15.5" cy="24.5" r="3.6" fill="#18191e"/>
    <circle cx="20" cy="20" r="3.6" fill="#18191e"/>
    <circle cx="24.5" cy="15.5" r="3.6" fill="#18191e"/>
    <circle cx="29" cy="11" r="3.6" fill="#18191e" stroke="#ebd08c" stroke-width="1.1"/>
    <circle cx="11" cy="11" r="3.4" fill="#f7f1e1" stroke="#6c5838" stroke-width="0.8"/>
    <circle cx="29" cy="29" r="3.4" fill="#f7f1e1" stroke="#6c5838" stroke-width="0.8"/>
  `,
  monopoly: `
    <g transform="rotate(-7 17 19)">
      <rect x="6.5" y="4.5" width="21.5" height="28" rx="3.2" fill="#faf4e6" stroke="#141e27" stroke-width="1.6"/>
      <path d="M7.3 7.5a2.3 2.3 0 0 1 2.3-2.3h15.3a2.3 2.3 0 0 1 2.3 2.3v4.3H7.3Z" fill="#c93247"/>
      <path d="M7.3 11.8h19.9" stroke="#141e27" stroke-width="1.2"/>
      <path d="M11 8.5h12.5" stroke="#ffefc4" stroke-width="1.4" stroke-linecap="round"/>
      <path d="M12.2 21.5 17.2 16.5l5 5v5.5h-10Z" fill="#ebd08c" stroke="#141e27" stroke-width="1.3" stroke-linejoin="round"/>
      <path d="M10.8 21.5 17.2 15.2l6.4 6.3" fill="none" stroke="#c93247" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      <rect x="15.7" y="23.2" width="3" height="3.8" rx=".6" fill="#233b4e"/>
    </g>
    <circle cx="28.5" cy="14" r="6.2" fill="#ebd08c" stroke="#141e27" stroke-width="1.5"/>
    <circle cx="28.5" cy="14" r="4.1" fill="none" stroke="#a87928" stroke-width=".9"/>
    <path d="M26.8 11.6 28.5 14l1.7-2.4M26.4 14.3h4.2M26.4 15.8h4.2M28.5 14v3" fill="none" stroke="#613f0d" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/>
    <g transform="rotate(8 28.5 29)">
      <rect x="22" y="22.5" width="13" height="13" rx="2.8" fill="#faf4e6" stroke="#141e27" stroke-width="1.6"/>
      <circle cx="25.5" cy="26" r="1.3" fill="#18191e"/>
      <circle cx="28.5" cy="29" r="1.5" fill="#c93247"/>
      <circle cx="31.5" cy="32" r="1.3" fill="#18191e"/>
    </g>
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
