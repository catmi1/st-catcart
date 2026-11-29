/**
 * Lightweight inline SVG renderer for all 34 Chinese Mahjong tiles + tile back.
 * Zero external assets; designed for crisp legibility on 360px portrait mobile screens.
 */

const query = new URL(import.meta.url).search;
const {
  isValidTileId,
  tileSuit,
  tileRank,
  tileName,
  SUIT_WAN,
  SUIT_TIAO,
  SUIT_TONG,
} = await import(new URL(`./tiles.js${query}`, import.meta.url).href);

const CN_NUM = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const HONOR_CHAR = ['东', '南', '西', '北', '中', '发', '白'];

// Bamboo stalk coordinates [x, y, height, color] inside a 44x60 viewBox
const C_GREEN = '#198754';
const C_RED = '#d6333f';
const C_BLUE = '#1d4ed8';
const C_INK = '#1e2433';

function bambooStick(x, y, h, color) {
  const w = 4.6;
  const rx = 2.1;
  const midY = y + h / 2;
  return (
    `<rect x="${(x - w / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${w}" height="${h.toFixed(1)}" rx="${rx}" fill="${color}"/>` +
    `<line x1="${(x - w / 2 + 0.6).toFixed(1)}" y1="${midY.toFixed(1)}" x2="${(x + w / 2 - 0.6).toFixed(1)}" y2="${midY.toFixed(1)}" stroke="#fdfbf4" stroke-width="1"/>`
  );
}

function renderTiaoArt(rank) {
  if (rank === 1) {
    // Stylized jade & crimson sparrow emblem for 1-Tiao (幺鸡)
    return (
      `<circle cx="22" cy="24" r="7.5" fill="${C_GREEN}" opacity="0.16"/>` +
      `<path d="M14 34 C15 23, 21 17, 29 19 C26 22, 26 26, 30 30 C26 35, 19 37, 14 34 Z" fill="${C_GREEN}"/>` +
      `<circle cx="25" cy="22" r="1.4" fill="#fff"/>` +
      `<path d="M29 19 L33 18 L29.5 22 Z" fill="${C_RED}"/>` +
      `<path d="M16 33 C12 37, 11 42, 16 44 C19 41, 21 38, 22 35 Z" fill="${C_RED}"/>` +
      `<path d="M21 36 L20 44 M24 35 L26 44" stroke="${C_INK}" stroke-width="1.5" stroke-linecap="round"/>`
    );
  }
  const layouts = {
    2: [
      [22, 13, 14, C_GREEN],
      [22, 31, 14, C_GREEN],
    ],
    3: [
      [22, 13, 13, C_GREEN],
      [15, 31, 13, C_GREEN],
      [29, 31, 13, C_GREEN],
    ],
    4: [
      [15, 13, 14, C_GREEN],
      [29, 13, 14, C_GREEN],
      [15, 31, 14, C_GREEN],
      [29, 31, 14, C_GREEN],
    ],
    5: [
      [14, 13, 13, C_GREEN],
      [30, 13, 13, C_GREEN],
      [22, 22.5, 13, C_RED],
      [14, 32, 13, C_GREEN],
      [30, 32, 13, C_GREEN],
    ],
    6: [
      [14, 13, 13.5, C_GREEN],
      [22, 13, 13.5, C_GREEN],
      [30, 13, 13.5, C_GREEN],
      [14, 31, 13.5, C_GREEN],
      [22, 31, 13.5, C_GREEN],
      [30, 31, 13.5, C_GREEN],
    ],
    7: [
      [22, 11, 10, C_RED],
      [14, 24, 10, C_GREEN],
      [22, 24, 10, C_GREEN],
      [30, 24, 10, C_GREEN],
      [14, 36.5, 10, C_GREEN],
      [22, 36.5, 10, C_GREEN],
      [30, 36.5, 10, C_GREEN],
    ],
    8: [
      [13, 12, 13, C_GREEN],
      [22, 12, 13, C_GREEN],
      [31, 12, 13, C_GREEN],
      [17.5, 22, 13, C_GREEN],
      [26.5, 22, 13, C_GREEN],
      [13, 33, 13, C_GREEN],
      [22, 33, 13, C_GREEN],
      [31, 33, 13, C_GREEN],
    ],
    9: [
      [14, 12, 10, C_GREEN],
      [22, 12, 10, C_RED],
      [30, 12, 10, C_GREEN],
      [14, 24.5, 10, C_GREEN],
      [22, 24.5, 10, C_RED],
      [30, 24.5, 10, C_GREEN],
      [14, 37, 10, C_GREEN],
      [22, 37, 10, C_RED],
      [30, 37, 10, C_GREEN],
    ],
  };
  return (layouts[rank] || []).map(([x, y, h, c]) => bambooStick(x, y, h, c)).join('');
}

function tongPip(cx, cy, r, color) {
  return (
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${(r * 0.56).toFixed(1)}" fill="none" stroke="#fdfbf4" stroke-width="1.2"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${(r * 0.22).toFixed(1)}" fill="#fdfbf4"/>`
  );
}

function renderTongArt(rank) {
  if (rank === 1) {
    // Classic multi-ring flower 1-Tong (大饼)
    return (
      `<circle cx="22" cy="30" r="13" fill="${C_BLUE}"/>` +
      `<circle cx="22" cy="30" r="9.5" fill="none" stroke="#fdfbf4" stroke-width="1.6" stroke-dasharray="3.2 2"/>` +
      `<circle cx="22" cy="30" r="6" fill="${C_RED}"/>` +
      `<circle cx="22" cy="30" r="2.2" fill="#fdfbf4"/>`
    );
  }
  const layouts = {
    2: [
      [22, 20, 6.2, C_GREEN],
      [22, 39, 6.2, C_BLUE],
    ],
    3: [
      [14, 17, 5.2, C_BLUE],
      [22, 29.5, 5.2, C_RED],
      [30, 42, 5.2, C_GREEN],
    ],
    4: [
      [15, 20, 5.5, C_BLUE],
      [29, 20, 5.5, C_GREEN],
      [15, 39, 5.5, C_GREEN],
      [29, 39, 5.5, C_BLUE],
    ],
    5: [
      [14, 18, 4.9, C_BLUE],
      [30, 18, 4.9, C_GREEN],
      [22, 29.5, 4.9, C_RED],
      [14, 41, 4.9, C_GREEN],
      [30, 41, 4.9, C_BLUE],
    ],
    6: [
      [15, 16, 4.7, C_GREEN],
      [29, 16, 4.7, C_GREEN],
      [15, 30, 4.7, C_RED],
      [29, 30, 4.7, C_RED],
      [15, 42, 4.7, C_RED],
      [29, 42, 4.7, C_RED],
    ],
    7: [
      [13, 14, 4.2, C_GREEN],
      [22, 18, 4.2, C_GREEN],
      [31, 22, 4.2, C_GREEN],
      [15, 32.5, 4.4, C_RED],
      [29, 32.5, 4.4, C_RED],
      [15, 43, 4.4, C_RED],
      [29, 43, 4.4, C_RED],
    ],
    8: [
      [15, 14.5, 4.2, C_BLUE],
      [29, 14.5, 4.2, C_BLUE],
      [15, 24.5, 4.2, C_BLUE],
      [29, 24.5, 4.2, C_BLUE],
      [15, 34.5, 4.2, C_BLUE],
      [29, 34.5, 4.2, C_BLUE],
      [15, 44.5, 4.2, C_BLUE],
      [29, 44.5, 4.2, C_BLUE],
    ],
    9: [
      [13, 16.5, 4.2, C_BLUE],
      [22, 16.5, 4.2, C_BLUE],
      [31, 16.5, 4.2, C_BLUE],
      [13, 29.5, 4.2, C_RED],
      [22, 29.5, 4.2, C_RED],
      [31, 29.5, 4.2, C_RED],
      [13, 42.5, 4.2, C_GREEN],
      [22, 42.5, 4.2, C_GREEN],
      [31, 42.5, 4.2, C_GREEN],
    ],
  };
  return (layouts[rank] || []).map(([x, y, r, c]) => tongPip(x, y, r, c)).join('');
}

function renderTileFaceContent(tileId) {
  const suit = tileSuit(tileId);
  const rank = tileRank(tileId);

  if (suit === SUIT_WAN) {
    return (
      `<text x="22" y="25" text-anchor="middle" font-size="18" font-weight="800" fill="${C_INK}" font-family="serif, 'PingFang SC', 'Noto Sans SC'">${CN_NUM[rank]}</text>` +
      `<text x="22" y="45" text-anchor="middle" font-size="18" font-weight="800" fill="${C_RED}" font-family="serif, 'PingFang SC', 'Noto Sans SC'">万</text>` +
      `<text x="7.5" y="13" font-size="8" font-weight="700" fill="#8b93a7" font-family="sans-serif">${rank}</text>`
    );
  }

  if (suit === SUIT_TIAO) {
    return (
      `<text x="6.5" y="12.5" font-size="8.5" font-weight="800" fill="${C_GREEN}" font-family="sans-serif">${rank}</text>` +
      renderTiaoArt(rank)
    );
  }

  if (suit === SUIT_TONG) {
    return (
      `<text x="6.5" y="12.5" font-size="8.5" font-weight="800" fill="${C_BLUE}" font-family="sans-serif">${rank}</text>` +
      renderTongArt(rank)
    );
  }

  // Honor tiles: 27..30 winds, 31 中, 32 发, 33 白
  const idx = tileId - 27;
  if (tileId === 33) {
    // Classic blue double-bordered White Dragon (白板)
    return (
      `<rect x="10" y="11" width="24" height="36" rx="3" fill="none" stroke="${C_BLUE}" stroke-width="2.2"/>` +
      `<rect x="13.5" y="14.5" width="17" height="29" rx="1.5" fill="none" stroke="${C_BLUE}" stroke-width="1" stroke-dasharray="3 2"/>` +
      `<text x="22" y="34" text-anchor="middle" font-size="11" font-weight="700" fill="${C_BLUE}" opacity="0.45" font-family="serif">白</text>`
    );
  }

  const char = HONOR_CHAR[idx] || '?';
  const color = tileId === 31 ? C_RED : tileId === 32 ? C_GREEN : C_INK;
  return `<text x="22" y="37" text-anchor="middle" font-size="24" font-weight="800" fill="${color}" font-family="serif, 'PingFang SC', 'Noto Sans SC'">${char}</text>`;
}

export function renderTileSvg(tileId, { size = 'hand', ariaLabel } = {}) {
  const safeId = isValidTileId(tileId) ? tileId : 0;
  const label = ariaLabel || tileName(safeId);
  const cls = `spa-mj-tile-svg spa-mj-tile-svg-${size}`;
  return (
    `<svg class="${cls}" viewBox="0 0 44 60" role="img" aria-label="${label}" focusable="false">` +
    `<rect x="1" y="1" width="42" height="58" rx="6" fill="#d9cfb8"/>` +
    `<rect x="1.5" y="1.5" width="41" height="53.5" rx="5.5" fill="#fdfbf4" stroke="#cfc4ac" stroke-width="1"/>` +
    renderTileFaceContent(safeId) +
    `</svg>`
  );
}

export function renderTileBackSvg({ size = 'mini', ariaLabel = '暗牌' } = {}) {
  const cls = `spa-mj-tile-svg spa-mj-tile-svg-${size}`;
  return (
    `<svg class="${cls}" viewBox="0 0 44 60" role="img" aria-label="${ariaLabel}" focusable="false">` +
    `<rect x="1" y="1" width="42" height="58" rx="6" fill="#14533c"/>` +
    `<rect x="2" y="2" width="40" height="53" rx="5" fill="#1f7a58" stroke="#34a177" stroke-width="1.2"/>` +
    `<rect x="7" y="7" width="30" height="43" rx="3" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="1.2"/>` +
    `<circle cx="22" cy="28.5" r="6" fill="none" stroke="rgba(255,255,255,0.4)" stroke-width="1.4"/>` +
    `</svg>`
  );
}
