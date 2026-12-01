/**
 * CatCart colour science and Tavern theme derivation.
 *
 * Kept separate from app.js so the shell runtime stays a layout/orchestration
 * module and the palette maths can be tested without a DOM. All colour
 * functions accept plain `{ r, g, b, a }` objects and return opaque RGB values
 * unless a caller explicitly asks for alpha.
 */

export const MIN_BORDER_CONTRAST = 2.4;
// RGB-weighted luminance steps used by the original cartridge derivation. The
// shell/card/inset ladder must remain unmistakable even when a Tavern skin
// hands us a low-contrast, low-saturation host tint.
export const DARK_LAYER_STEP = 0.075;
export const LIGHT_LAYER_STEP = 0.06;
export const BORDER_CONTRAST_TARGET = 2.55;
export const BORDER_MUTED_CONTRAST_TARGET = 2.45;
export const TEXT_MIN_CONTRAST = 4.5;
// A host with no usable chroma (pure neutral greys) must not be forced onto
// hue 0: at the old 0.22/0.30 saturation floors that produced a pink-red
// `rgb(197, 150, 150)` rim. Use a quiet slate identity instead.
export const NEUTRAL_CHROMA_THRESHOLD = 0.05;
export const NEUTRAL_HUE = 215;
export const NEUTRAL_TINT_SAT = 0.07;
export const NEUTRAL_INK_SAT = 0.08;
export const NEUTRAL_BORDER_SAT = 0.12;
export const NEUTRAL_BORDER_LIGHT_SAT = 0.10;
export const NEUTRAL_BORDER_DARK_SAT = 0.08;

export const ACCENT_WHITE = Object.freeze({ r: 255, g: 255, b: 255 });
export const ACCENT_INK = Object.freeze({ r: 19, g: 19, b: 22 });
export const ACCENT_BLACK = Object.freeze({ r: 0, g: 0, b: 0 });

export const HOST_THEME_VAR_KEYS = Object.freeze([
  '--spa-bg',
  '--spa-surface',
  '--spa-surface-2',
  '--spa-border',
  '--spa-border-muted',
  '--spa-divider',
  '--spa-river-bg',
  '--spa-river-border',
  '--spa-text',
  '--spa-muted',
  '--spa-accent',
  '--spa-accent-fg',
  '--spa-accent-border',
  '--spa-shadow-accent',
  '--spa-gold',
  '--spa-call-bg',
  '--spa-call-border',
  '--spa-fab-bg',
  '--spa-fab-border',
  '--spa-fab-fg',
]);

export const HOST_THEME_KEYS = HOST_THEME_VAR_KEYS;

export const THEME_MODES = Object.freeze([
  Object.freeze({ pref: 'tavern', label: '跟随酒馆', icon: 'tavern', toast: '外观已切换：跟随酒馆' }),
  Object.freeze({ pref: 'auto', label: '跟随系统', icon: 'system', toast: '外观已切换：跟随系统' }),
  Object.freeze({ pref: 'dark', label: '黑夜模式', icon: 'moon', toast: '外观已切换：黑夜模式' }),
  Object.freeze({ pref: 'light', label: '白天模式', icon: 'sun', toast: '外观已切换：白天模式' }),
]);

export const THEME_CYCLE = Object.freeze(THEME_MODES.map((mode) => mode.pref));

/** Return the complete display metadata for a stored theme preference. */
export function getThemeModeMeta(pref) {
  return THEME_MODES.find((mode) => mode.pref === pref) || THEME_MODES[0];
}

/** Cycle Tavern → system → dark → light → Tavern (unknown values restart at Tavern). */
export function nextThemePreference(pref) {
  const index = THEME_CYCLE.indexOf(pref);
  if (index < 0) return THEME_CYCLE[0];
  return THEME_CYCLE[(index + 1) % THEME_CYCLE.length];
}

/** Shared title/aria-label copy for the header quick-switch button. */
export function themeButtonLabel(pref) {
  const meta = getThemeModeMeta(pref);
  return `外观模式：${meta.label}（点击切换）`;
}

/** Resolve the live OS colour scheme, defaulting to dark when unavailable. */
export function resolveOsThemeMode(win = typeof window !== 'undefined' ? window : null) {
  try {
    if (win && typeof win.matchMedia === 'function') {
      return win.matchMedia('(prefers-color-scheme: light)')?.matches ? 'light' : 'dark';
    }
  } catch (_) {}
  return 'dark';
}

/** Parse the CSS colour forms used by SillyTavern SmartTheme variables. */
export function parseCssColor(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s === 'transparent') return null;
  const rgbMatch = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
  if (rgbMatch) {
    const r = Math.min(255, Math.max(0, Math.round(Number(rgbMatch[1]))));
    const g = Math.min(255, Math.max(0, Math.round(Number(rgbMatch[2]))));
    const b = Math.min(255, Math.max(0, Math.round(Number(rgbMatch[3]))));
    let a = 1;
    if (rgbMatch[4] !== undefined) {
      a = rgbMatch[4].endsWith('%') ? parseFloat(rgbMatch[4]) / 100 : parseFloat(rgbMatch[4]);
    }
    if (!Number.isFinite(a) || a <= 0.02) return null;
    return { r, g, b, a: Math.min(1, Math.max(0, a)) };
  }
  const hexMatch = s.match(/^#([0-9a-f]{3,8})$/i);
  if (hexMatch) {
    const h = hexMatch[1];
    if (h.length === 3 || h.length === 4) {
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      if (a <= 0.02) return null;
      return {
        r: parseInt(h[0] + h[0], 16),
        g: parseInt(h[1] + h[1], 16),
        b: parseInt(h[2] + h[2], 16),
        a,
      };
    }
    if (h.length === 6 || h.length === 8) {
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      if (a <= 0.02) return null;
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a,
      };
    }
  }
  return null;
}

export function mixRgb(a, b, ratio) {
  const t = Math.min(1, Math.max(0, ratio));
  return {
    r: Math.round(a.r * (1 - t) + b.r * t),
    g: Math.round(a.g * (1 - t) + b.g * t),
    b: Math.round(a.b * (1 - t) + b.b * t),
  };
}

export function rgbStr(c, alpha = 1) {
  return alpha >= 0.999 ? `rgb(${c.r}, ${c.g}, ${c.b})` : `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;
}

/** Cheap perceptual luminance used by the cartridge layer ladder. */
export function rgbLuminance(c) {
  return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
}

function srgbChannelToLinear(v) {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function wcagLuminance(c) {
  return (
    0.2126 * srgbChannelToLinear(c.r) +
    0.7152 * srgbChannelToLinear(c.g) +
    0.0722 * srgbChannelToLinear(c.b)
  );
}

export function contrastRatio(a, b) {
  const la = wcagLuminance(a);
  const lb = wcagLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/** Pick the WCAG-safest text colour for a host-derived accent background. */
export function pickReadableAccent(base) {
  const whiteContrast = contrastRatio(ACCENT_WHITE, base);
  const inkContrast = contrastRatio(ACCENT_INK, base);
  const useWhite = whiteContrast >= inkContrast;
  const fg = useWhite ? ACCENT_WHITE : ACCENT_INK;
  const shiftToward = useWhite ? ACCENT_BLACK : ACCENT_WHITE;
  let bg = base;
  if (contrastRatio(fg, bg) < 4.5) {
    for (let t = 0.03; t <= 0.93; t += 0.03) {
      bg = mixRgb(base, shiftToward, t);
      if (contrastRatio(fg, bg) >= 4.5) break;
    }
  }
  return { bg, fg };
}

/** Nudge a tint toward white (dark shells) or ink (light shells) until readable. */
export function shiftColorUntilContrast(color, bg, direction, minRatio) {
  let candidate = color;
  if (contrastRatio(candidate, bg) >= minRatio) return candidate;
  for (let t = 0.06; t <= 0.94; t += 0.06) {
    candidate = mixRgb(color, direction, t);
    if (contrastRatio(candidate, bg) >= minRatio) return candidate;
  }
  return candidate;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function rgbToHsl(c) {
  const r = c.r / 255;
  const g = c.g / 255;
  const b = c.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h * 60, s, l };
}

function hslToRgb(h, s, l) {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const light = clamp(l, 0, 1);
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
  };
}

/** Raise a dark-shell layer toward the next visible step while retaining hue. */
function liftLayerToLuminance(from, direction, target) {
  let candidate = from;
  if (rgbLuminance(candidate) >= target) return candidate;
  for (let i = 1; i <= 32; i += 1) {
    candidate = mixRgb(from, direction, i * 0.04);
    if (rgbLuminance(candidate) >= target) break;
  }
  return candidate;
}

/** Lower a light-shell layer toward the next step while retaining hue. */
function lowerLayerToLuminance(from, direction, target) {
  let candidate = from;
  if (rgbLuminance(candidate) <= target) return candidate;
  for (let i = 1; i <= 32; i += 1) {
    candidate = mixRgb(from, direction, i * 0.04);
    if (rgbLuminance(candidate) <= target) break;
  }
  return candidate;
}

function minContrast(color, backgrounds) {
  return Math.min(...backgrounds.map((bg) => contrastRatio(color, bg)));
}

/** Build the three-layer shell ladder from a single anchor colour. */
function buildShellLayers(anchor, isLight, liftTint, darkInk) {
  if (isLight) {
    const surface = lowerLayerToLuminance(anchor, darkInk, rgbLuminance(anchor) - LIGHT_LAYER_STEP);
    const surface2 = lowerLayerToLuminance(surface, darkInk, rgbLuminance(surface) - LIGHT_LAYER_STEP);
    return { surface, surface2 };
  }
  const surface = liftLayerToLuminance(anchor, liftTint, rgbLuminance(anchor) + DARK_LAYER_STEP);
  const surface2 = liftLayerToLuminance(surface, liftTint, rgbLuminance(surface) + DARK_LAYER_STEP);
  return { surface, surface2 };
}

/** Ensure an opaque token reads clearly against every supplied shell layer. */
function ensureOpaqueBorder(base, backgrounds, minRatio, preferredDirection, alternateDirection) {
  if (minContrast(base, backgrounds) >= minRatio) return base;
  const directions = [preferredDirection, alternateDirection].filter(Boolean);
  let best = base;
  let bestScore = minContrast(base, backgrounds);
  for (const direction of directions) {
    for (let t = 0.04; t <= 0.96; t += 0.04) {
      const candidate = mixRgb(base, direction, t);
      const score = minContrast(candidate, backgrounds);
      if (score >= minRatio) return candidate;
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
  }
  // Extreme fallback: a heavily tinted host can otherwise leave no mix inside
  // the preferred hue family that clears the floor against all three layers.
  for (const extreme of [ACCENT_WHITE, ACCENT_BLACK]) {
    const score = minContrast(extreme, backgrounds);
    if (score >= minRatio) return extreme;
    if (score > bestScore) {
      best = extreme;
      bestScore = score;
    }
  }
  return best;
}

/** Shift a tint toward whichever extreme reads best on the background. */
function shiftColorForReadability(color, backgrounds, minRatio, preferredDirection, alternateDirection) {
  if (minContrast(color, backgrounds) >= minRatio) return color;
  const directions = [preferredDirection, alternateDirection].filter(Boolean);
  let best = color;
  let bestScore = minContrast(color, backgrounds);
  for (const direction of directions) {
    for (let t = 0.03; t <= 0.96; t += 0.03) {
      const candidate = mixRgb(color, direction, t);
      const score = minContrast(candidate, backgrounds);
      if (score >= minRatio) return candidate;
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
  }
  return best;
}

function strongestChroma(colors) {
  let best = null;
  let bestScore = 0;
  for (const color of colors) {
    if (!color) continue;
    const { s } = rgbToHsl(color);
    const score = s;
    if (score > bestScore) {
      best = color;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Derive the complete Tavern-follow token set.
 *
 * `input` accepts parsed host colours (or raw CSS strings for convenience):
 * `bodyBg`, `smartBg`, `chatBg`, `mesBg`, `smartBorder`, `hostTint`/`quoteColor`,
 * `emColor`, and `bodyText`.
 *
 * The three shell layers are separated by a deliberate RGB-luminance ladder;
 * borders are opaque, host-hue strokes that clear 2.4:1 against the shell and
 * card layers instead of collapsing into a translucent grey smart-border.
 */
export function deriveTavernPalette(input = {}) {
  const asColor = (value) => (typeof value === 'string' ? parseCssColor(value) : value && Number.isFinite(value.r) ? value : null);
  const bodyBg = asColor(input.bodyBg);
  const smartBg = asColor(input.smartBg);
  const chatBg = asColor(input.chatBg);
  const botMesBg = asColor(input.botMesBg ?? input.mesBg);
  const userMesBg = asColor(input.userMesBg);
  const mesBg = botMesBg || userMesBg;
  const smartBorder = asColor(input.smartBorder);
  const quoteColor = asColor(input.quoteColor ?? input.hostTint);
  const emColor = asColor(input.emColor);
  const bodyText = asColor(input.bodyText);

  if (!bodyBg && !smartBg && !chatBg && !bodyText && !(quoteColor || emColor || smartBorder)) {
    return null;
  }

  const white = { r: 255, g: 255, b: 255 };
  const baseDark = { r: 19, g: 19, b: 22 };
  const baseLight = { r: 220, g: 217, b: 206 };
  const inkLight = { r: 32, g: 35, b: 28 };
  const inkDark = { r: 244, g: 239, b: 228 };
  const gold = { r: 229, g: 185, b: 92 };
  const hostTint = quoteColor || emColor || smartBorder;

  let isLight = false;
  if (bodyBg) {
    isLight = rgbLuminance(bodyBg) > 0.52;
  } else if (smartBg && smartBg.a >= 0.5) {
    isLight = rgbLuminance(smartBg) > 0.52;
  } else if (chatBg && chatBg.a >= 0.5) {
    isLight = rgbLuminance(chatBg) > 0.52;
  } else if (bodyText) {
    isLight = rgbLuminance(bodyText) < 0.45;
  }

  // Resolve the actual painted backdrop first, then keep a high visual weight
  // of the Tavern tint so a purple/warm host does not wash back to neutral.
  const opaqueBodyBg = bodyBg
    ? (bodyBg.a >= 0.999
      ? bodyBg
      : mixRgb(isLight ? baseLight : baseDark, bodyBg, Math.min(1, Math.max(0.8, bodyBg.a))))
    : null;

  const rawBg = smartBg || chatBg;
  let solidBg;
  if (rawBg) {
    solidBg = mixRgb(opaqueBodyBg || (isLight ? baseLight : baseDark), rawBg, Math.min(1, Math.max(0.84, rawBg.a ?? 1)));
  } else if (opaqueBodyBg) {
    solidBg = opaqueBodyBg;
  } else {
    solidBg = isLight ? baseLight : baseDark;
  }

  isLight = rgbLuminance(solidBg) > 0.52;

  // Pull a modest host-identity cast into the shell before building its ladder.
  if (hostTint) {
    solidBg = mixRgb(solidBg, hostTint, isLight ? 0.07 : 0.10);
    isLight = rgbLuminance(solidBg) > 0.52;
  }

  const chroma = strongestChroma([hostTint, smartBorder, mesBg, chatBg, rawBg, solidBg]) || solidBg;
  const chromaHsl = rgbToHsl(chroma);
  const neutralChroma = chromaHsl.s < NEUTRAL_CHROMA_THRESHOLD;
  const hue = neutralChroma ? NEUTRAL_HUE : chromaHsl.h;
  const chromaSat = chromaHsl.s;
  const tintSat = neutralChroma
    ? NEUTRAL_TINT_SAT
    : clamp(Math.max(0.22, chromaSat * 0.62), 0.22, 0.55);
  const liftTint = hslToRgb(hue, tintSat, 0.82);
  const darkInkSat = neutralChroma
    ? NEUTRAL_INK_SAT
    : clamp(Math.max(0.18, chromaSat * 0.5), 0.18, 0.42);
  const darkInk = hslToRgb(hue, darkInkSat, 0.15);

  const paletteText = isLight ? inkLight : inkDark;
  const textCandidates = [paletteText, isLight ? inkDark : inkLight, ACCENT_WHITE, ACCENT_BLACK];

  /**
   * Evaluate one ladder anchor, preferring a readable host body colour over
   * the palette default. The worst-case contrast decides whether the anchor
   * is usable, because one overly bright `surface2` is what squeezes text out
   * of the 4.5:1 band.
   */
  function evaluateAnchor(anchor) {
    const layers = buildShellLayers(anchor, isLight, liftTint, darkInk);
    const layersBg = [anchor, layers.surface, layers.surface2];
    let text = null;
    if (bodyText && minContrast(bodyText, layersBg) >= TEXT_MIN_CONTRAST) {
      text = bodyText;
    } else {
      let bestScore = -1;
      for (const candidate of textCandidates) {
        const score = minContrast(candidate, layersBg);
        if (score > bestScore) {
          text = candidate;
          bestScore = score;
        }
      }
    }
    return {
      anchor,
      surface: layers.surface,
      surface2: layers.surface2,
      backgrounds: layersBg,
      text,
      score: minContrast(text, layersBg),
    };
  }

  // A mid-tone dark host (or an unusually bright light host) can push the two
  // ladder steps into a grey band where neither ink clears 4.5:1. Compress the
  // anchor toward black/white just enough that the worst layer (surface2) does.
  let resolved = evaluateAnchor(solidBg);
  if (resolved.score < TEXT_MIN_CONTRAST) {
    let best = resolved;
    const directions = isLight ? [ACCENT_WHITE, ACCENT_BLACK] : [ACCENT_BLACK, ACCENT_WHITE];
    for (const direction of directions) {
      let lo = 0;
      let hi = 0.94;
      let feasible = null;
      for (let i = 0; i < 22; i += 1) {
        const mid = (lo + hi) / 2;
        const candidate = evaluateAnchor(mixRgb(solidBg, direction, mid));
        if (candidate.score >= TEXT_MIN_CONTRAST) {
          feasible = candidate;
          hi = mid;
        } else {
          lo = mid;
          if (candidate.score > best.score) best = candidate;
        }
      }
      if (feasible) {
        resolved = feasible;
        break;
      }
    }
    if (resolved.score < TEXT_MIN_CONTRAST && best.score > resolved.score) resolved = best;
  }

  solidBg = resolved.anchor;
  const surface = resolved.surface;
  const surface2 = resolved.surface2;
  const backgrounds = resolved.backgrounds;
  const textColor = resolved.text;

  let mutedColor = textColor;
  for (let t = isLight ? 0.32 : 0.38; t >= 0; t -= 0.03) {
    const candidate = mixRgb(textColor, solidBg, t);
    if (minContrast(candidate, backgrounds) >= 4.5) {
      mutedColor = candidate;
      break;
    }
  }

  // Borders are solid, same-hue strokes. Dark shells get a luminous edge in the
  // host family (violet for violet Tavern, warm bronze for amber); light shells
  // get a deepened version of the same hue. Both border tokens must clear the
  // 2.4:1 floor against the shell and the card so the UI never grows a grey rim.
  const borderSat = neutralChroma
    ? NEUTRAL_BORDER_SAT
    : clamp(Math.max(0.3, chromaSat * 0.78), 0.3, 0.72);
  const borderBase = isLight
    ? hslToRgb(hue, neutralChroma ? NEUTRAL_BORDER_DARK_SAT : clamp(borderSat * 0.72, 0.22, 0.52), 0.28)
    : hslToRgb(hue, borderSat, 0.58);
  const borderLightDirection = hslToRgb(
    hue,
    neutralChroma ? NEUTRAL_BORDER_LIGHT_SAT : clamp(borderSat * 0.7, 0.24, 0.55),
    0.86,
  );
  const borderDarkDirection = hslToRgb(
    hue,
    neutralChroma ? NEUTRAL_BORDER_DARK_SAT : clamp(borderSat * 0.55, 0.18, 0.4),
    0.12,
  );
  const preferredBorderDirection = isLight ? borderDarkDirection : borderLightDirection;
  const alternateBorderDirection = isLight ? borderLightDirection : borderDarkDirection;
  const borderColor = ensureOpaqueBorder(
    borderBase,
    backgrounds,
    BORDER_CONTRAST_TARGET,
    preferredBorderDirection,
    alternateBorderDirection,
  );
  const borderMutedBase = mixRgb(borderColor, solidBg, isLight ? 0.18 : 0.24);
  const borderMuted = ensureOpaqueBorder(
    borderMutedBase,
    backgrounds,
    BORDER_MUTED_CONTRAST_TARGET,
    preferredBorderDirection,
    alternateBorderDirection,
  );

  let accentPalette = null;
  if (hostTint) {
    const accentBase = hostTint.a >= 0.999
      ? hostTint
      : mixRgb(solidBg, hostTint, Math.min(1, Math.max(0.85, hostTint.a)));
    accentPalette = pickReadableAccent(accentBase);
  }

  const dividerBase = accentPalette
    ? mixRgb(borderColor, accentPalette.bg, isLight ? 0.36 : 0.48)
    : mixRgb(borderColor, solidBg, isLight ? 0.18 : 0.22);
  const riverBg = mixRgb(solidBg, surface, 0.35);
  const riverBorder = borderMuted;

  let goldColor = gold;
  let fabBorder = isLight ? surface : mixRgb(gold, borderColor, 0.35);
  let fabFg = isLight ? borderColor : goldColor;
  if (hostTint) {
    const solidTint = hostTint.a < 1 ? mixRgb(solidBg, hostTint, hostTint.a) : hostTint;
    const whiteOnSurface2 = contrastRatio(ACCENT_WHITE, surface2);
    const inkOnSurface2 = contrastRatio(ACCENT_INK, surface2);
    const goldPreferred = whiteOnSurface2 >= inkOnSurface2 ? ACCENT_WHITE : ACCENT_INK;
    const goldAlternate = goldPreferred === ACCENT_WHITE ? ACCENT_INK : ACCENT_WHITE;
    goldColor = shiftColorForReadability(
      solidTint,
      [surface2],
      4.5,
      goldPreferred,
      goldAlternate,
    );
    fabBorder = isLight ? mixRgb(hostTint, ACCENT_BLACK, 0.22) : hostTint;
    const fabFgBase = accentPalette?.bg || solidTint;
    const whiteOnSurface = contrastRatio(ACCENT_WHITE, surface);
    const inkOnSurface = contrastRatio(ACCENT_INK, surface);
    const fabPreferred = whiteOnSurface >= inkOnSurface ? ACCENT_WHITE : ACCENT_INK;
    const fabAlternate = fabPreferred === ACCENT_WHITE ? ACCENT_INK : ACCENT_WHITE;
    fabFg = shiftColorForReadability(
      fabFgBase,
      [surface],
      3,
      fabPreferred,
      fabAlternate,
    );
  }

  const vars = {
    '--spa-bg': rgbStr(solidBg, 1),
    '--spa-surface': rgbStr(surface, 1),
    '--spa-surface-2': rgbStr(surface2, 1),
    '--spa-border': rgbStr(borderColor, 1),
    '--spa-border-muted': rgbStr(borderMuted, 1),
    '--spa-divider': rgbStr(dividerBase, 1),
    '--spa-river-bg': rgbStr(riverBg, 1),
    '--spa-river-border': rgbStr(riverBorder, 1),
    '--spa-text': rgbStr(textColor, 1),
    '--spa-muted': rgbStr(mutedColor, 1),
    '--spa-gold': rgbStr(goldColor, 1),
    '--spa-fab-bg': rgbStr(surface, 1),
    '--spa-fab-border': rgbStr(fabBorder, 1),
    '--spa-fab-fg': rgbStr(fabFg, 1),
  };
  if (accentPalette) {
    const accentBorder = mixRgb(accentPalette.bg, ACCENT_BLACK, 0.46);
    vars['--spa-accent'] = rgbStr(accentPalette.bg, 1);
    vars['--spa-accent-fg'] = rgbStr(accentPalette.fg, 1);
    vars['--spa-accent-border'] = rgbStr(accentBorder, 1);
    vars['--spa-shadow-accent'] = `0 2px 0 ${rgbStr(mixRgb(accentPalette.bg, ACCENT_BLACK, 0.55), 1)}`;
    vars['--spa-call-bg'] = rgbStr(accentPalette.bg, isLight ? 0.12 : 0.22);
    vars['--spa-call-border'] = rgbStr(accentPalette.bg, isLight ? 0.50 : 0.62);
  }

  return { mode: isLight ? 'light' : 'dark', vars };
}

/** Read the live SillyTavern skin and return its derived shell palette. */
export function readHostTavernTheme() {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function' || typeof document === 'undefined') {
    return null;
  }
  try {
    const docStyle = document.documentElement ? window.getComputedStyle(document.documentElement) : null;
    const bodyStyle = document.body ? window.getComputedStyle(document.body) : null;
    const readVar = (name) =>
      (bodyStyle?.getPropertyValue?.(name) || docStyle?.getPropertyValue?.(name) || '').trim();

    const host = {
      bodyBg: parseCssColor(bodyStyle?.backgroundColor) || parseCssColor(docStyle?.backgroundColor),
      smartBg: parseCssColor(readVar('--SmartThemeBlurTintColor')),
      chatBg: parseCssColor(readVar('--SmartThemeChatTintColor')),
      botMesBg: parseCssColor(readVar('--SmartThemeBotMesBlurTintColor')),
      userMesBg: parseCssColor(readVar('--SmartThemeUserMesBlurTintColor')),
      smartBorder: parseCssColor(readVar('--SmartThemeBorderColor')),
      // Quote/accent is the strongest identity cue; emphasis and smart-border
      // remain ordered fallbacks for skins that omit it.
      quoteColor: parseCssColor(readVar('--SmartThemeQuoteColor')),
      emColor: parseCssColor(readVar('--SmartThemeEmColor')),
      bodyText: parseCssColor(readVar('--SmartThemeBodyColor')) || parseCssColor(bodyStyle?.color),
    };
    return deriveTavernPalette(host);
  } catch (_) {
    return null;
  }
}
