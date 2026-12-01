/**
 * CatCart runtime shell for SillyTavern (and standalone preview).
 * Manages floating launcher, ST settings panel hook, lobby, module lifecycle,
 * silent scheduler suspension & conflict guards, save import/export,
 * and exception-safe cleanup & error boundaries.
 */

export const APP_VERSION = '0.6.2';

// Keep the icon module on the same hot-reload cache-busting cycle as app.js.
const shellQuery = new URL(import.meta.url).search;
const { iconSvg, renderGameBadgeSvg } = await import(new URL(`./icons.js${shellQuery}`, import.meta.url).href);

const REPO_SLUG = 'catmi1/st-catcart';
const GITHUB_API_MANIFEST_URL = `https://api.github.com/repos/${REPO_SLUG}/contents/manifest.json?ref=main`;
const UPDATE_MANIFEST_URLS = [
  `https://raw.githubusercontent.com/${REPO_SLUG}/main/manifest.json`,
  `https://testingcf.jsdelivr.net/gh/${REPO_SLUG}@main/manifest.json`,
];
const ROOT_ID = 'spa-root';
const SETTINGS_BLOCK_ID = 'spa-st-settings-block';
const DRAG_THRESHOLD_PX = 8;
const FAB_SIZE = 48;
const FAB_EDGE_DOCK_PX = 14;
const FAB_IDLE_MS = 3000;

export function compareSemver(a, b) {
  const pa = String(a || '0').trim().replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0').trim().replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function parseCssColor(raw) {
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

function mixRgb(a, b, ratio) {
  const t = Math.min(1, Math.max(0, ratio));
  return {
    r: Math.round(a.r * (1 - t) + b.r * t),
    g: Math.round(a.g * (1 - t) + b.g * t),
    b: Math.round(a.b * (1 - t) + b.b * t),
  };
}

function rgbStr(c, alpha = 1) {
  return alpha >= 0.999 ? `rgb(${c.r}, ${c.g}, ${c.b})` : `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;
}

function rgbLuminance(c) {
  return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
}

function srgbChannelToLinear(v) {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function wcagLuminance(c) {
  return (
    0.2126 * srgbChannelToLinear(c.r) +
    0.7152 * srgbChannelToLinear(c.g) +
    0.0722 * srgbChannelToLinear(c.b)
  );
}

function contrastRatio(a, b) {
  const la = wcagLuminance(a);
  const lb = wcagLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

const ACCENT_WHITE = { r: 255, g: 255, b: 255 };
const ACCENT_INK = { r: 19, g: 19, b: 22 };
const ACCENT_BLACK = { r: 0, g: 0, b: 0 };

/** Pick the WCAG-safest text colour for a host-derived accent background. */
function pickReadableAccent(base) {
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
function shiftColorUntilContrast(color, bg, direction, minRatio) {
  let candidate = color;
  if (contrastRatio(candidate, bg) >= minRatio) return candidate;
  for (let t = 0.06; t <= 0.94; t += 0.06) {
    candidate = mixRgb(color, direction, t);
    if (contrastRatio(candidate, bg) >= minRatio) return candidate;
  }
  return candidate;
}

const HOST_THEME_VAR_KEYS = [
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
];

/**
 * Derive a clean, solid cartridge palette from the host Tavern skin.
 * Background/message tints and the SmartTheme quote/emphasis/border colours
 * are sampled together so Tavern-follow mode carries the host's real palette
 * into the shell, its buttons and the floating launcher.
 */
function readHostTavernTheme() {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function' || typeof document === 'undefined') {
    return null;
  }
  try {
    const docStyle = document.documentElement ? window.getComputedStyle(document.documentElement) : null;
    const bodyStyle = document.body ? window.getComputedStyle(document.body) : null;
    const readVar = (name) =>
      (bodyStyle?.getPropertyValue?.(name) || docStyle?.getPropertyValue?.(name) || '').trim();

    const bodyBg = parseCssColor(bodyStyle?.backgroundColor) || parseCssColor(docStyle?.backgroundColor);
    const smartBg = parseCssColor(readVar('--SmartThemeBlurTintColor'));
    const chatBg = parseCssColor(readVar('--SmartThemeChatTintColor'));
    const botMesBg = parseCssColor(readVar('--SmartThemeBotMesBlurTintColor'));
    const userMesBg = parseCssColor(readVar('--SmartThemeUserMesBlurTintColor'));
    const mesBg = botMesBg || userMesBg;
    const smartBorder = parseCssColor(readVar('--SmartThemeBorderColor'));
    const quoteColor = parseCssColor(readVar('--SmartThemeQuoteColor'));
    const emColor = parseCssColor(readVar('--SmartThemeEmColor'));
    // The quote/accent colour is the strongest host identity cue. Fall back to
    // emphasis, then to the SmartTheme border when the skin omits quote colour.
    const hostTint = quoteColor || emColor || smartBorder;
    const bodyText = parseCssColor(readVar('--SmartThemeBodyColor')) || parseCssColor(bodyStyle?.color);

    if (!bodyBg && !smartBg && !chatBg && !bodyText && !hostTint) return null;

    const baseDark = { r: 19, g: 19, b: 22 };
    const baseLight = { r: 220, g: 217, b: 206 };
    const white = { r: 255, g: 255, b: 255 };
    const inkLight = { r: 32, g: 35, b: 28 };
    const inkDark = { r: 244, g: 239, b: 228 };
    const gold = { r: 229, g: 185, b: 92 };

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

    // Resolve the real page backdrop first: a translucent body colour is
    // composited onto the neutral cartridge base but keeps its own hue.
    const opaqueBodyBg = bodyBg
      ? (bodyBg.a >= 0.999
        ? bodyBg
        : mixRgb(isLight ? baseLight : baseDark, bodyBg, Math.min(1, Math.max(0.8, bodyBg.a))))
      : null;

    // Keep the Tavern tint instead of diluting it toward black/grey: composite
    // the tint onto the real body backdrop with a high visual weight, so the
    // host's purple/blue/warm cast survives in --spa-bg.
    const rawBg = smartBg || chatBg;
    let solidBg;
    if (rawBg) {
      solidBg = mixRgb(opaqueBodyBg || (isLight ? baseLight : baseDark), rawBg, Math.min(1, Math.max(0.84, rawBg.a ?? 1)));
    } else if (opaqueBodyBg) {
      solidBg = opaqueBodyBg;
    } else {
      solidBg = isLight ? baseLight : baseDark;
    }

    // A strong host tint can flip the effective mode even when the page body
    // colour is still the neutral default.
    isLight = rgbLuminance(solidBg) > 0.52;

    const midTint = mesBg || chatBg;
    let surface;
    if (midTint) {
      surface = mixRgb(solidBg, midTint, Math.min(0.85, Math.max(0.3, midTint.a ?? 1)));
    } else {
      surface = isLight ? mixRgb(solidBg, white, 0.40) : mixRgb(solidBg, white, 0.075);
    }
    if (surface.r === solidBg.r && surface.g === solidBg.g && surface.b === solidBg.b) {
      surface = isLight ? mixRgb(solidBg, white, 0.40) : mixRgb(solidBg, white, 0.10);
    }

    // Light: surface is brighter, surface-2 is darker. Dark: both surfaces are
    // marginally lighter than the shell so hard 2px borders and drop shadows
    // retain a readable edge.
    let surface2 = isLight
      ? mixRgb(surface, { r: 73, g: 75, b: 69 }, 0.14)
      : mixRgb(surface, white, 0.115);

    // Even a low-saturation host backdrop (e.g. #28282c) should pick up the
    // Tavern identity from the quote/border tint. Keep the shell calm and let
    // cards/buttons carry progressively more of the accent.
    if (hostTint) {
      solidBg = mixRgb(solidBg, hostTint, 0.10);
      surface = mixRgb(surface, hostTint, 0.18);
      surface2 = mixRgb(surface2, hostTint, 0.24);
    }
    isLight = rgbLuminance(solidBg) > 0.52;

    // Guarantee three visually separable layers after tinting: the shell stays
    // darkest (dark) / lightest (light), cards step up, nested cards step up
    // once more in dark mode and down once in light mode.
    const liftTo = (color, target, direction) => {
      let candidate = color;
      if (rgbLuminance(candidate) >= target) return candidate;
      for (let i = 0; i < 24; i += 1) {
        candidate = mixRgb(candidate, direction, 0.08);
        if (rgbLuminance(candidate) >= target) break;
      }
      return candidate;
    };
    const lowerTo = (color, target, direction) => {
      let candidate = color;
      if (rgbLuminance(candidate) <= target) return candidate;
      for (let i = 0; i < 24; i += 1) {
        candidate = mixRgb(candidate, direction, 0.08);
        if (rgbLuminance(candidate) <= target) break;
      }
      return candidate;
    };
    if (isLight) {
      surface = liftTo(surface, rgbLuminance(solidBg) + 0.035, white);
      surface2 = lowerTo(surface2, rgbLuminance(surface) - 0.035, { r: 73, g: 75, b: 69 });
    } else {
      surface = liftTo(surface, rgbLuminance(solidBg) + 0.028, white);
      surface2 = liftTo(surface2, rgbLuminance(surface) + 0.028, white);
    }

    const paletteText = isLight ? inkLight : inkDark;
    let textColor = paletteText;
    if (bodyText && contrastRatio(bodyText, solidBg) >= 4.5 && contrastRatio(bodyText, surface2) >= 4.5) {
      textColor = bodyText;
    }

    const mutedBgs = [solidBg, surface, surface2];
    let mutedColor = textColor;
    for (let t = isLight ? 0.32 : 0.38; t >= 0; t -= 0.03) {
      const candidate = mixRgb(textColor, solidBg, t);
      if (mutedBgs.every((bg) => contrastRatio(candidate, bg) >= 4.5)) {
        mutedColor = candidate;
        break;
      }
    }

    // The host border colour is the real Tavern edge: composite it at high
    // weight into an opaque cartridge border, then only nudge it toward the
    // text colour when it is nearly invisible against the shell.
    let borderColor;
    if (smartBorder) {
      borderColor = mixRgb(solidBg, smartBorder, Math.min(1, Math.max(0.8, smartBorder.a ?? 1)));
      if (contrastRatio(borderColor, solidBg) < 1.45) {
        for (let t = 0.12; t <= 1; t += 0.04) {
          const candidate = mixRgb(borderColor, textColor, t);
          if (contrastRatio(candidate, solidBg) >= 1.45) {
            borderColor = candidate;
            break;
          }
        }
      }
    } else {
      borderColor = mixRgb(textColor, solidBg, isLight ? 0.28 : 0.70);
    }

    // Host quote/emphasis/border drives the cartridge button colour itself.
    // Choose the text side with the better WCAG contrast, then gently adjust
    // the accent background if it still misses the 4.5:1 target.
    let accentPalette = null;
    if (hostTint) {
      const accentBase = hostTint.a >= 0.999
        ? hostTint
        : mixRgb(solidBg, hostTint, Math.min(1, Math.max(0.85, hostTint.a)));
      accentPalette = pickReadableAccent(accentBase);
    }

    const borderMuted = mixRgb(borderColor, solidBg, 0.42);
    const dividerBase = accentPalette
      ? mixRgb(borderColor, accentPalette.bg, isLight ? 0.36 : 0.48)
      : mixRgb(borderColor, solidBg, isLight ? 0.18 : 0.22);
    const riverBg = mixRgb(solidBg, surface, 0.35);
    const riverBorder = mixRgb(borderColor, solidBg, 0.35);

    let goldColor = gold;
    let fabBorder = isLight ? surface : mixRgb(gold, borderColor, 0.35);
    let fabFg = isLight ? borderColor : goldColor;
    if (hostTint) {
      // Contrast must be measured against the actually painted tint; a
      // translucent host colour would otherwise overstate its readability.
      const solidTint = hostTint.a < 1 ? mixRgb(solidBg, hostTint, hostTint.a) : hostTint;
      const readableGold = shiftColorUntilContrast(
        solidTint,
        surface2,
        isLight ? ACCENT_INK : ACCENT_WHITE,
        4.5,
      );
      goldColor = readableGold;
      fabBorder = isLight ? mixRgb(hostTint, ACCENT_BLACK, 0.22) : hostTint;
      fabFg = shiftColorUntilContrast(
        accentPalette?.bg || solidTint,
        surface,
        isLight ? ACCENT_INK : ACCENT_WHITE,
        3,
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
  } catch (_) {
    return null;
  }
}

export function mount(host) {
  const {
    createScheduler,
    createStorageManager,
    createSoundEngine,
    GAME_CATALOG,
    getGameEntry,
    folderName = 'st-catcart',
    localVersion = APP_VERSION,
    hotReload,
    fetchImpl,
    autoCheckUpdate,
    storageBackend,
  } = host;

  let disposed = false;
  let isOpen = false;
  let activeGameId = null;
  let activeInstance = null;
  let conflictPayload = null;
  let settingsMountTimer = null;
  let bootCheckTimer = null;
  let toastTimer = null;
  let fabIdleTimer = null;
  let settingsRetries = 0;

  let isUpdating = false;
  let isCheckingUpdate = false;
  let lastUpdateCheckAt = 0;
  let updateState = {
    hasUpdate: false,
    latestRemoteVersion: null,
    statusText: '',
  };
  const lifecycleAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;

  /** Internal silent background holds (modal_closed, page_hidden, page_hide, storage_conflict); never shows pause UI */
  const suspendLocks = new Set();

  const scheduler = createScheduler();
  const storage = createStorageManager({
    backend: storageBackend,
    debounceMs: 800,
    validateGameData(gameId, data) {
      const entry = getGameEntry(gameId);
      if (entry?.module && typeof entry.module.validateState === 'function') {
        return Boolean(entry.module.validateState(data));
      }
      return true;
    },
    onConflict(payload) {
      conflictPayload = payload;
      addSuspendLock('storage_conflict');
      renderConflictBanner();
    },
    onError() {
      showToast('本地存储空间不足，暂未能写入存档', 'warning');
    },
  });
  const prefs0 = storage.getPrefs();
  const sound = createSoundEngine({ muted: prefs0.muted });

  const boundDom = [];
  const boundStEvents = [];

  function onDom(target, type, fn, opts) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn, opts);
    boundDom.push([target, type, fn, opts]);
  }

  function getStContext() {
    return globalThis.window?.SillyTavern?.getContext?.() || null;
  }

  function showToast(msg, kind = 'info') {
    if (globalThis.window?.toastr?.[kind]) {
      globalThis.window.toastr[kind](msg, '猫窝卡带');
      return;
    }
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.dataset.kind = kind;
    toastEl.classList.add('spa-toast-show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = null;
      if (!disposed && toastEl) toastEl.classList.remove('spa-toast-show');
    }, 2200);
  }

  // --- Mount root directly on document.body (never inside #chat) ---
  const oldRoot = document.getElementById(ROOT_ID);
  if (oldRoot) oldRoot.remove();

  const rootEl = document.createElement('div');
  rootEl.id = ROOT_ID;
  rootEl.className = 'spa-root';
  rootEl.innerHTML = `
    <button type="button" class="spa-fab" aria-label="打开猫窝卡带" title="猫窝卡带">${iconSvg('gamepad', { size: 26, strokeWidth: 2.1 })}</button>
    <div class="spa-backdrop" hidden>
      <div class="spa-shell" role="dialog" aria-modal="true" aria-label="猫窝卡带">
        <header class="spa-header">
          <div class="spa-header-left">
            <button type="button" class="spa-icon-btn" data-shell-act="back" hidden aria-label="返回大厅">${iconSvg('back', { size: 15, strokeWidth: 2.1 })}</button>
            <span class="spa-title-wrap"><span class="spa-title-led" aria-hidden="true"></span><span class="spa-title">猫窝卡带</span></span>
            <span class="spa-ver">v${localVersion}</span>
          </div>
          <div class="spa-header-right">
            <button type="button" class="spa-icon-btn spa-header-theme-btn" data-shell-act="cycle-theme" aria-label="切换白天黑夜模式"></button>
            <button type="button" class="spa-icon-btn" data-shell-act="mute" aria-label="音效开关"></button>
            <button type="button" class="spa-icon-btn spa-settings-btn" data-shell-act="data" aria-label="存档与设置">${iconSvg('settings', { size: 15, strokeWidth: 2.2, className: 'spa-gear-icon' })}<span class="spa-update-dot" hidden aria-hidden="true"></span></button>
            <button type="button" class="spa-icon-btn" data-shell-act="close" aria-label="收起返回聊天">${iconSvg('close', { size: 15, strokeWidth: 2.2 })}</button>
          </div>
        </header>
        <div class="spa-banner spa-conflict-banner" hidden></div>
        <main class="spa-body"></main>
        <div class="spa-drawer" hidden></div>
        <div class="spa-toast" aria-live="polite"></div>
      </div>
    </div>
    <input type="file" class="spa-file-input" accept="application/json,.json" hidden />
  `;
  document.body.appendChild(rootEl);

  const fabEl = rootEl.querySelector('.spa-fab');
  const backdropEl = rootEl.querySelector('.spa-backdrop');
  const shellEl = rootEl.querySelector('.spa-shell');
  const backBtn = rootEl.querySelector('[data-shell-act="back"]');
  const themeBtn = rootEl.querySelector('.spa-header-theme-btn');
  const muteBtn = rootEl.querySelector('[data-shell-act="mute"]');
  const updateDotEl = rootEl.querySelector('.spa-update-dot');
  const titleEl = rootEl.querySelector('.spa-title');
  const conflictEl = rootEl.querySelector('.spa-conflict-banner');
  const bodyEl = rootEl.querySelector('.spa-body');
  const drawerEl = rootEl.querySelector('.spa-drawer');
  const toastEl = rootEl.querySelector('.spa-toast');
  const fileInputEl = rootEl.querySelector('.spa-file-input');

  function updateMuteIcon() {
    const muted = sound.getMuted();
    muteBtn.innerHTML = iconSvg(muted ? 'soundOff' : 'soundOn', { size: 15, strokeWidth: 2.1 });
    muteBtn.title = muted ? '已静音（点击开启）' : '音效已开（点击静音）';
  }

  function updateThemeIcon() {
    if (!themeBtn) return;
    const isLight = resolveThemeMode() === 'light';
    const label = isLight ? '切换黑夜模式' : '切换白天模式';
    themeBtn.innerHTML = iconSvg(isLight ? 'moon' : 'sun', { size: 15, strokeWidth: 2.1 });
    themeBtn.title = label;
    themeBtn.ariaLabel = label;
    themeBtn.setAttribute?.('aria-label', label);
    themeBtn.setAttribute?.('title', label);
  }

  function resolveOsThemeMode() {
    try {
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        return window.matchMedia('(prefers-color-scheme: light)')?.matches ? 'light' : 'dark';
      }
    } catch (_) {}
    return 'dark';
  }

  function removeHostThemeVar(key) {
    if (!rootEl.style) return;
    if (typeof rootEl.style.removeProperty === 'function') {
      rootEl.style.removeProperty(key);
    } else {
      delete rootEl.style[key];
    }
  }

  function clearHostThemeVars() {
    if (!rootEl.style) return;
    for (const key of HOST_THEME_VAR_KEYS) {
      removeHostThemeVar(key);
    }
  }

  function resolveThemeMode(themePref = storage.getPrefs().theme) {
    if (themePref === 'dark' || themePref === 'light') return themePref;
    if (themePref === 'tavern') {
      const hostTheme = readHostTavernTheme();
      if (hostTheme) return hostTheme.mode;
    }
    return resolveOsThemeMode();
  }

  function applyThemeMode() {
    const pref = storage.getPrefs().theme || 'tavern';
    let resolved;
    if (pref === 'tavern') {
      const hostTheme = readHostTavernTheme();
      if (hostTheme) {
        resolved = hostTheme.mode;
        if (rootEl.style) {
          for (const key of HOST_THEME_VAR_KEYS) {
            if (!(key in hostTheme.vars)) {
              removeHostThemeVar(key);
            }
          }
          for (const [k, v] of Object.entries(hostTheme.vars)) {
            if (typeof rootEl.style.setProperty === 'function') {
              rootEl.style.setProperty(k, v);
            } else {
              rootEl.style[k] = v;
            }
          }
        }
      } else {
        clearHostThemeVars();
        resolved = resolveOsThemeMode();
      }
    } else {
      clearHostThemeVars();
      resolved = resolveThemeMode(pref);
    }

    if (rootEl.dataset) {
      rootEl.dataset.theme = resolved;
      rootEl.dataset.themePref = pref;
    }
    rootEl.setAttribute?.('data-theme', resolved);
    if (resolved === 'light') {
      rootEl.classList?.add?.('spa-theme-light');
      rootEl.classList?.remove?.('spa-theme-dark');
    } else {
      rootEl.classList?.add?.('spa-theme-dark');
      rootEl.classList?.remove?.('spa-theme-light');
    }
    updateThemeIcon();
    return resolved;
  }

  function setThemePreference(nextTheme) {
    const theme =
      nextTheme === 'tavern' || nextTheme === 'dark' || nextTheme === 'light' || nextTheme === 'auto'
        ? nextTheme
        : 'tavern';
    const drawerWasOpen = !drawerEl.hidden;
    storage.updatePrefs({ theme });
    applyThemeMode();
    if (!activeGameId && isOpen) {
      renderLobby();
    }
    if (drawerWasOpen) {
      renderDataDrawer();
    }
    syncStSettingsPanel();
  }

  function applyFabVisibility() {
    const prefs = storage.getPrefs();
    fabEl.hidden = !prefs.fabVisible || isOpen;
  }

  function applyLandscapeMode() {
    const want =
      Boolean(isOpen) &&
      activeGameId === 'mahjong' &&
      Boolean(storage.getPrefs().mahjongLandscape);
    if (want) {
      backdropEl?.classList?.add?.('spa-landscape-mode');
      shellEl?.classList?.add?.('spa-shell-landscape');
    } else {
      backdropEl?.classList?.remove?.('spa-landscape-mode');
      shellEl?.classList?.remove?.('spa-shell-landscape');
    }
    return want;
  }

  function clearFabIdleTimer() {
    if (fabIdleTimer !== null) {
      clearTimeout(fabIdleTimer);
      fabIdleTimer = null;
    }
  }

  function resetFabIdleTimer() {
    clearFabIdleTimer();
    if (disposed) return;
    fabEl.classList?.remove?.('is-idle');
    fabIdleTimer = setTimeout(() => {
      fabIdleTimer = null;
      if (!disposed) fabEl.classList?.add?.('is-idle');
    }, FAB_IDLE_MS);
  }

  function setFabEdgeDock(side) {
    fabEl.classList?.remove?.('spa-fab-edge-left');
    fabEl.classList?.remove?.('spa-fab-edge-right');
    if (side === 'left') fabEl.classList?.add?.('spa-fab-edge-left');
    else if (side === 'right') fabEl.classList?.add?.('spa-fab-edge-right');
  }

  function clampFabPosition(x, y) {
    const pad = 8;
    const vw = window.innerWidth || 360;
    const vh = window.innerHeight || 640;
    const cx = Math.min(Math.max(pad, x), Math.max(pad, vw - FAB_SIZE - pad));
    // Keep the launcher at least 16px above the bottom edge; the initial
    // fallback also clears the mobile chat input bar.
    const cy = Math.min(Math.max(pad, y), Math.max(pad, vh - FAB_SIZE - 16));
    return { x: Math.round(cx), y: Math.round(cy) };
  }

  function applyFabPosition() {
    const prefs = storage.getPrefs();
    const vw = window.innerWidth || 360;
    const vh = window.innerHeight || 640;
    const fallback = { x: vw - 58, y: Math.round(vh * 0.34) };
    const rawY = prefs.fabPos?.y ?? fallback.y;
    const storedX = prefs.fabPos?.x;
    // Preserve soft edge docking across reloads/resizes even though the class
    // itself is not part of the persisted prefs payload.
    const dockLeft =
      fabEl.classList?.contains?.('spa-fab-edge-left') ||
      (storedX !== undefined && storedX <= FAB_EDGE_DOCK_PX);
    const dockRight =
      fabEl.classList?.contains?.('spa-fab-edge-right') ||
      (storedX !== undefined && storedX >= vw - FAB_SIZE - FAB_EDGE_DOCK_PX);
    let pos;
    if (dockLeft) {
      setFabEdgeDock('left');
      pos = { x: 0, y: clampFabPosition(0, rawY).y };
    } else if (dockRight) {
      setFabEdgeDock('right');
      pos = { x: vw - FAB_SIZE, y: clampFabPosition(0, rawY).y };
    } else {
      setFabEdgeDock(null);
      pos = clampFabPosition(storedX ?? fallback.x, rawY);
    }
    fabEl.style.left = `${pos.x}px`;
    fabEl.style.top = `${pos.y}px`;
    resetFabIdleTimer();
  }

  function syncUiFromPrefs() {
    const prefs = storage.getPrefs();
    sound.setMuted(prefs.muted);
    updateMuteIcon();
    applyThemeMode();
    updateThemeIcon();
    applyFabPosition();
    applyFabVisibility();
    applyLandscapeMode();
    syncStSettingsPanel();
    if (!drawerEl.hidden) {
      renderDataDrawer();
    }
  }

  // --- Draggable floating button with 8px threshold & soft edge docking ---
  let dragState = null;

  function readFabPosition() {
    const left = Number.parseFloat(fabEl.style.left);
    const top = Number.parseFloat(fabEl.style.top);
    if (Number.isFinite(left) && Number.isFinite(top)) return { left, top };
    const rect = fabEl.getBoundingClientRect?.() || { left: 0, top: 0 };
    return { left: rect.left, top: rect.top };
  }

  onDom(fabEl, 'pointerdown', (ev) => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    const current = readFabPosition();
    dragState = {
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      origLeft: current.left,
      origTop: current.top,
      moved: false,
    };
    resetFabIdleTimer();
    fabEl.setPointerCapture?.(ev.pointerId);
  });

  onDom(fabEl, 'pointermove', (ev) => {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const dx = ev.clientX - dragState.startX;
    const dy = ev.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      dragState.moved = true;
      setFabEdgeDock(null);
      fabEl.classList.add('spa-fab-dragging');
    }
    if (dragState.moved) {
      const pos = clampFabPosition(dragState.origLeft + dx, dragState.origTop + dy);
      fabEl.style.left = `${pos.x}px`;
      fabEl.style.top = `${pos.y}px`;
      resetFabIdleTimer();
    }
  });

  function finishDrag(ev) {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const wasMoved = dragState.moved;
    const current = readFabPosition();
    dragState = null;
    fabEl.classList.remove('spa-fab-dragging');
    fabEl.releasePointerCapture?.(ev.pointerId);

    if (wasMoved) {
      const vw = window.innerWidth || 360;
      let pos = clampFabPosition(current.left, current.top);
      if (pos.x <= FAB_EDGE_DOCK_PX) {
        pos = { x: 0, y: pos.y };
        setFabEdgeDock('left');
      } else if (pos.x >= vw - FAB_SIZE - FAB_EDGE_DOCK_PX) {
        pos = { x: vw - FAB_SIZE, y: pos.y };
        setFabEdgeDock('right');
      } else {
        setFabEdgeDock(null);
      }
      fabEl.style.left = `${pos.x}px`;
      fabEl.style.top = `${pos.y}px`;
      storage.updatePrefs({ fabPos: pos });
      resetFabIdleTimer();
    } else {
      openArcade();
    }
  }

  function cancelFabDrag(ev) {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const wasMoved = dragState.moved;
    const current = readFabPosition();
    dragState = null;
    fabEl.classList.remove('spa-fab-dragging');
    fabEl.releasePointerCapture?.(ev.pointerId);
    if (wasMoved) {
      const pos = clampFabPosition(current.left, current.top);
      setFabEdgeDock(null);
      fabEl.style.left = `${pos.x}px`;
      fabEl.style.top = `${pos.y}px`;
      storage.updatePrefs({ fabPos: pos });
    }
    resetFabIdleTimer();
  }

  onDom(fabEl, 'pointerup', finishDrag);
  onDom(fabEl, 'pointercancel', cancelFabDrag);

  onDom(window, 'resize', () => {
    if (!disposed) applyFabPosition();
  });

  // --- Silent background suspension & storage conflict holds (no pause banner) ---
  function suspendRuntime() {
    const wasSuspended = scheduler.isPaused();
    scheduler.pause();
    sound.suspend();
    if (!wasSuspended && activeInstance && typeof activeInstance.pause === 'function') {
      try {
        activeInstance.pause();
      } catch (err) {
        console.warn('[CatCart] suspend hook error:', err);
      }
    } else if (activeInstance && typeof activeInstance.flush === 'function') {
      try {
        activeInstance.flush();
      } catch (err) {
        console.warn('[CatCart] flush hook error:', err);
      }
    }
    storage.flush();
  }

  function resumeRuntimeIfClear() {
    if (suspendLocks.size > 0 || !scheduler.isPaused()) return;
    scheduler.resume();
    if (activeInstance && typeof activeInstance.resume === 'function') {
      try {
        activeInstance.resume();
      } catch (err) {
        console.warn('[CatCart] resume hook error:', err);
      }
    }
  }

  function addSuspendLock(lockKey) {
    suspendLocks.add(lockKey);
    suspendRuntime();
  }

  function removeSuspendLock(lockKey) {
    suspendLocks.delete(lockKey);
    resumeRuntimeIfClear();
  }

  function renderConflictBanner() {
    if (!conflictPayload) {
      conflictEl.hidden = true;
      conflictEl.innerHTML = '';
      return;
    }
    conflictEl.hidden = false;
    const isNewer = Boolean(conflictPayload.incomingIsNewer);
    const msg = isNewer
      ? '检测到其他标签页有更新的存档'
      : '检测到其他标签页写入了较旧存档（当前有未保存进度）';
    const incomingBtnCls = isNewer ? 'spa-btn spa-btn-sm spa-btn-primary' : 'spa-btn spa-btn-sm';
    const currentBtnCls = isNewer ? 'spa-btn spa-btn-sm' : 'spa-btn spa-btn-sm spa-btn-primary';
    conflictEl.innerHTML = `
      <span>${msg}</span>
      <div class="spa-banner-btns">
        <button type="button" class="${incomingBtnCls}" data-shell-act="conflict-incoming">${isNewer ? '读取较新存档' : '改用较旧存档'}</button>
        <button type="button" class="${currentBtnCls}" data-shell-act="conflict-current">${isNewer ? '保留当前' : '保留当前（推荐）'}</button>
      </div>
    `;
  }

  // --- Error boundary for active games ---
  function renderErrorFallback(gameId, err) {
    storage.backupCrashSnapshot(`game:${gameId}:${err?.message || err}`);
    bodyEl.innerHTML = `
      <div class="spa-card spa-error-box">
        <div class="spa-section-title">这局遇到了一点小异常</div>
        <p class="spa-muted">旧存档已经自动备份，你可以直接重开这局或退回大厅。</p>
        <pre class="spa-error-detail">${escapeHtml(err?.message || err)}</pre>
        <div class="spa-banner-btns">
          <button type="button" class="spa-btn spa-btn-primary" data-shell-act="reset-crashed" data-game-id="${escapeHtml(gameId)}">清空本游戏存档并重开</button>
          <button type="button" class="spa-btn" data-shell-act="back">返回大厅</button>
        </div>
      </div>
    `;
  }

  function unmountActiveGame({ skipPersist = false } = {}) {
    if (activeInstance) {
      try {
        activeInstance.unmount?.({ skipPersist });
      } catch (err) {
        console.warn('[CatCart] unmount error:', err);
      }
      activeInstance = null;
    }
    activeGameId = null;
    applyLandscapeMode();
    scheduler.cancelAll();
    if (suspendLocks.size === 0) {
      scheduler.resume();
    } else {
      scheduler.pause();
    }
  }

  function renderLobby() {
    unmountActiveGame();
    titleEl.textContent = '猫窝卡带';
    backBtn.hidden = true;
    drawerEl.hidden = true;

    const visibleGames = GAME_CATALOG.filter((item) => !item.hidden);
    const readyGames = visibleGames.filter((item) => item.status === 'ready' && item.module);
    const plannedGames = visibleGames.filter((item) => !(item.status === 'ready' && item.module));

    const cards = readyGames.map((item, idx) => {
      const hasSave = storage.hasGameSave(item.id);
      return `
        <button type="button" class="spa-game-card spa-game-ready" data-launch-game="${escapeHtml(item.id)}" data-game-badge="${escapeHtml(item.id)}">
          <span class="spa-cart-lip" aria-hidden="true">
            <span class="spa-cart-grips"><span></span><span></span><span></span></span>
            <span class="spa-cart-code">CAT-0${idx + 1}</span>
          </span>
          <span class="spa-cart-main">
            <span class="spa-game-icon" aria-hidden="true">${renderGameBadgeSvg(item.id, { size: 30 })}</span>
            <span class="spa-game-meta">
              <span class="spa-game-name">
                <span>${escapeHtml(item.name)}</span>
                <span class="spa-pill spa-pill-ready">${hasSave ? '继续游玩' : '可玩'}</span>
              </span>
              <span class="spa-game-sub">${escapeHtml(item.subtitle)}</span>
            </span>
            <span class="spa-cart-paw-wm" aria-hidden="true">${iconSvg('paw', { size: 18 })}</span>
          </span>
        </button>
      `;
    }).join('');

    const plannedCards = plannedGames.map((item) => `
      <button type="button" class="spa-plan-item" data-launch-game="${escapeHtml(item.id)}" disabled>
        <span class="spa-plan-name">${escapeHtml(item.name)}</span>
        <span class="spa-pill">${escapeHtml(item.phase)}</span>
      </button>
    `).join('');

    bodyEl.innerHTML = `
      <div class="spa-lobby">
        <div class="spa-lobby-section">
          <div class="spa-lobby-section-label">${iconSvg('paw', { size: 13 })}<span>卡带库 · CATCART</span><span class="spa-lobby-count">${readyGames.length} 款可插卡</span></div>
          <div class="spa-game-list">${cards}</div>
        </div>
        ${plannedGames.length ? `
          <div class="spa-planned-section">
            <div class="spa-lobby-section-label"><span>待上架空卡槽</span><span class="spa-lobby-count">${plannedGames.length} 款规划中</span></div>
            <div class="spa-planned-list">${plannedCards}</div>
          </div>
        ` : ''}
        <div class="spa-lobby-footer">
          ${iconSvg('paw', { size: 12 })}
          <span>纯单机本地运行 · 随关随走，进度自动存盘</span>
          ${iconSvg('paw', { size: 12 })}
        </div>
      </div>
    `;
  }

  function launchGame(gameId) {
    const entry = getGameEntry(gameId);
    if (!entry || !entry.module) {
      showToast('该游戏将在后续阶段接入', 'info');
      return;
    }
    unmountActiveGame();
    activeGameId = gameId;
    titleEl.textContent = entry.name;
    backBtn.hidden = false;
    drawerEl.hidden = true;
    storage.updatePrefs({ lastGameId: gameId });
    applyLandscapeMode();

    try {
      activeInstance = entry.module.mount({
        container: bodyEl,
        storage,
        scheduler,
        sound,
        toast: showToast,
        getPrefs: () => storage.getPrefs(),
        setHeaderTitle: (text) => {
          if (activeGameId === gameId && typeof text === 'string' && text.trim()) {
            titleEl.textContent = text;
          }
        },
        setLandscape: (enabled) => {
          storage.updatePrefs({ mahjongLandscape: Boolean(enabled) });
          return applyLandscapeMode();
        },
        onFatalError: (err) => {
          unmountActiveGame();
          renderErrorFallback(gameId, err);
        },
      });
      if (suspendLocks.size > 0) {
        suspendRuntime();
      }
    } catch (err) {
      console.error('[CatCart] mount game failed:', err);
      unmountActiveGame();
      renderErrorFallback(gameId, err);
    }
  }

  function renderDataDrawer() {
    const prefs = storage.getPrefs();
    const themePref = prefs.theme || 'tavern';
    drawerEl.hidden = false;
    const updateBtnLabel = isUpdating
      ? '更新中...'
      : updateState.latestRemoteVersion
        ? `立即更新 v${updateState.latestRemoteVersion}`
        : '立即更新';
    drawerEl.innerHTML = `
      <div class="spa-drawer-card">
        <div class="spa-drawer-head">
          <strong>设置与本地存档</strong>
          <button type="button" class="spa-icon-btn" data-shell-act="close-drawer" aria-label="关闭设置">${iconSvg('close', { size: 17 })}</button>
        </div>
        <div class="spa-toggle-row spa-theme-row">
          <span>外观模式</span>
          <div class="spa-theme-pills" role="group" aria-label="外观模式">
            <button type="button" class="spa-theme-pill ${themePref === 'tavern' ? 'is-active' : ''}" data-shell-act="set-theme" data-theme-val="tavern">酒馆</button>
            <button type="button" class="spa-theme-pill ${themePref === 'auto' ? 'is-active' : ''}" data-shell-act="set-theme" data-theme-val="auto">系统</button>
            <button type="button" class="spa-theme-pill ${themePref === 'dark' ? 'is-active' : ''}" data-shell-act="set-theme" data-theme-val="dark">黑夜</button>
            <button type="button" class="spa-theme-pill ${themePref === 'light' ? 'is-active' : ''}" data-shell-act="set-theme" data-theme-val="light">白天</button>
          </div>
        </div>
        <label class="spa-toggle-row">
          <span>显示悬浮入口球</span>
          <input type="checkbox" data-pref="fabVisible" ${prefs.fabVisible ? 'checked' : ''} />
        </label>
        <label class="spa-toggle-row">
          <span>左手习惯布局</span>
          <input type="checkbox" data-pref="leftHanded" ${prefs.leftHanded ? 'checked' : ''} />
        </label>
        <div class="spa-update-box" data-role="update-box">
          <div class="spa-update-head">
            <span>扩展版本 <strong>v${escapeHtml(localVersion)}</strong></span>
            <div class="spa-update-btns">
              <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-shell-act="do-update" ${updateState.hasUpdate ? '' : 'hidden'} ${isUpdating ? 'disabled' : ''}>${escapeHtml(updateBtnLabel)}</button>
              <button type="button" class="spa-btn spa-btn-sm" data-shell-act="check-update" ${isUpdating || isCheckingUpdate ? 'disabled' : ''}>${isCheckingUpdate ? '检查中...' : '检查更新'}</button>
            </div>
          </div>
          <div class="spa-muted spa-update-status" data-role="drawer-update-status">${escapeHtml(updateState.statusText || '支持一键拉取最新代码并热更新（免刷新）')}</div>
        </div>
        <div class="spa-drawer-actions">
          <button type="button" class="spa-btn spa-btn-primary" data-shell-act="export-save">导出存档 JSON</button>
          <button type="button" class="spa-btn" data-shell-act="import-save">导入存档 JSON</button>
          <button type="button" class="spa-btn" data-shell-act="reset-fab">重置悬浮球位置</button>
        </div>
        <p class="spa-muted spa-drawer-note">存档保存在当前浏览器的本地存储中，换角色卡不会丢失；导入失败不会破坏现有存档。</p>
      </div>
    `;
  }

  function openArcade() {
    if (isOpen) return;
    // Prevent mobile soft keyboard from staying open and crushing viewport height
    try {
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
    } catch (_) {}

    isOpen = true;
    applyThemeMode();
    backdropEl.hidden = false;
    applyFabVisibility();
    applyLandscapeMode();
    updateMuteIcon();
    removeSuspendLock('modal_closed');
    resetFabIdleTimer();

    if (!activeGameId) {
      renderLobby();
    }
  }

  function closeArcade() {
    if (!isOpen) return;
    if (activeGameId) {
      addSuspendLock('modal_closed');
    } else {
      storage.flush();
    }
    drawerEl.hidden = true;
    isOpen = false;
    backdropEl.hidden = true;
    applyFabVisibility();
    applyLandscapeMode();
    resetFabIdleTimer();
  }

  function exportSaveText() {
    if (activeInstance && typeof activeInstance.flush === 'function') {
      try {
        activeInstance.flush();
      } catch (err) {
        console.warn('[CatCart] flush before export error:', err);
      }
    }
    return storage.exportJson();
  }

  function exportSaveFile() {
    try {
      const jsonText = exportSaveText();
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `catcart-save-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('存档已导出', 'success');
    } catch (err) {
      showToast(`导出失败：${err?.message || err}`, 'error');
    }
  }

  function applyImportSaveText(text) {
    const prevGameId = activeGameId;
    // Unmount active game FIRST so its unmount persist writes to the old root,
    // never clobbering the newly imported root.
    if (prevGameId) {
      unmountActiveGame();
    }
    try {
      storage.importJson(text);
    } catch (err) {
      if (prevGameId) {
        try {
          launchGame(prevGameId);
        } catch (_) {}
      }
      throw err;
    }
    if (conflictPayload) {
      conflictPayload = null;
      suspendLocks.delete('storage_conflict');
      renderConflictBanner();
      resumeRuntimeIfClear();
    }
    syncUiFromPrefs();
    if (prevGameId) {
      launchGame(prevGameId);
    } else {
      renderLobby();
    }
  }

  function acceptConflictIncoming() {
    if (!conflictPayload) return false;
    const payload = conflictPayload;
    const prevGameId = activeGameId;
    // Unmount FIRST with skipPersist so old game's unmount() never overwrites the
    // remote save already written in localStorage by the other tab.
    if (prevGameId) {
      unmountActiveGame({ skipPersist: true });
    }
    let ok = false;
    try {
      ok = Boolean(payload.acceptIncoming());
    } catch (err) {
      if (prevGameId) {
        try {
          launchGame(prevGameId);
        } catch (_) {}
      }
      throw err;
    }
    if (!ok) {
      if (prevGameId) {
        try {
          launchGame(prevGameId);
        } catch (_) {}
      }
      return false;
    }
    conflictPayload = null;
    renderConflictBanner();
    removeSuspendLock('storage_conflict');
    syncUiFromPrefs();
    if (prevGameId) {
      launchGame(prevGameId);
    } else {
      renderLobby();
    }
    return true;
  }

  function keepConflictCurrent() {
    if (!conflictPayload) return false;
    const ok = Boolean(conflictPayload.keepCurrent({ force: true }));
    if (!ok) {
      showToast('保留当前存档写入失败（空间不足）', 'error');
      return false;
    }
    conflictPayload = null;
    renderConflictBanner();
    removeSuspendLock('storage_conflict');
    return true;
  }

  onDom(fileInputEl, 'change', async () => {
    const file = fileInputEl.files?.[0];
    fileInputEl.value = '';
    if (!file) return;
    if (Number.isFinite(file.size) && file.size > 1024 * 1024) {
      showToast('导入失败：文件超过 1MB 上限', 'error');
      return;
    }
    try {
      const text = await file.text();
      applyImportSaveText(text);
      showToast('存档导入成功', 'success');
    } catch (err) {
      showToast(err?.message || '导入失败', 'error');
    }
  });

  // --- Extension update check & zero-reload hot-update (aligned with ST/TauriTavern) ---
  function getFetchFn() {
    return typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
  }

  function clearHotRestoreFlag() {
    if (globalThis.window && globalThis.window.__stCatCartHotRestore !== undefined) {
      try {
        delete globalThis.window.__stCatCartHotRestore;
      } catch (_) {
        globalThis.window.__stCatCartHotRestore = undefined;
      }
    }
  }

  function fetchWithTimeout(url, options = {}, ms = 12000) {
    const fn = getFetchFn();
    if (typeof fn !== 'function') {
      return Promise.reject(new Error('fetch unavailable'));
    }
    if (disposed || lifecycleAbort?.signal?.aborted) {
      return Promise.reject(new Error('disposed'));
    }
    if (typeof AbortController !== 'undefined') {
      const reqCtrl = new AbortController();
      const onParentAbort = () => reqCtrl.abort();
      lifecycleAbort?.signal?.addEventListener?.('abort', onParentAbort, { once: true });
      const timer = setTimeout(() => reqCtrl.abort(), ms);
      return Promise.resolve()
        .then(() => fn(url, { ...options, signal: reqCtrl.signal }))
        .finally(() => {
          clearTimeout(timer);
          lifecycleAbort?.signal?.removeEventListener?.('abort', onParentAbort);
        });
    }
    return fn(url, options);
  }

  async function detectExtensionGlobalFlag() {
    const ctx = getStContext();
    try {
      const discResp = await fetchWithTimeout(
        '/api/extensions/discover',
        { headers: ctx?.getRequestHeaders?.() || {} },
        10000,
      );
      if (disposed) return false;
      if (discResp.ok) {
        const list = await discResp.json();
        const match = Array.isArray(list)
          ? list.find((x) => x && (x.name === `third-party/${folderName}` || x.name === folderName))
          : null;
        if (match && match.type === 'global') return true;
      }
    } catch (_) {}
    return false;
  }

  async function fetchRemoteManifestNoCache() {
    // 1. GitHub Contents API has zero CDN lag (unlike raw.githubusercontent.com's 5-min Fastly cache)
    try {
      const resp = await fetchWithTimeout(
        GITHUB_API_MANIFEST_URL,
        {
          cache: 'no-store',
          headers: { Accept: 'application/vnd.github.raw+json' },
        },
        10000,
      );
      if (disposed) throw new Error('disposed');
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.version) return data;
      }
    } catch (err) {
      if (disposed) throw err;
    }

    // 2. Fallback to raw / jsDelivr
    let lastErr = '';
    for (const url of UPDATE_MANIFEST_URLS) {
      if (disposed) throw new Error('disposed');
      try {
        const resp = await fetchWithTimeout(`${url}?t=${Date.now()}`, { cache: 'no-store' }, 10000);
        if (disposed) throw new Error('disposed');
        if (!resp.ok) {
          lastErr = `HTTP ${resp.status}`;
          continue;
        }
        const data = await resp.json();
        if (data && data.version) return data;
      } catch (err) {
        if (disposed) throw err;
        lastErr = err?.message || 'network error';
      }
    }
    throw new Error(lastErr || 'network error');
  }

  function syncUpdateUi() {
    if (disposed) return;
    if (updateDotEl) {
      updateDotEl.hidden = !updateState.hasUpdate;
    }
    if (!drawerEl.hidden) {
      renderDataDrawer();
    }
    syncStSettingsPanel();
  }

  function flushAndVerifySafeForReload({ postGitPull = false } = {}) {
    if (storage.isConflictLocked()) {
      const msg = postGitPull
        ? '代码已拉取成功，但检测到跨标签页存档冲突，请先解决冲突后再手动刷新页面'
        : '检测到跨标签页存档冲突，请先在上方横幅处理冲突后再更新';
      return { ok: false, msg };
    }
    if (activeInstance && typeof activeInstance.flush === 'function') {
      try {
        activeInstance.flush();
      } catch (_) {}
    }
    storage.flush();
    if (storage.isConflictLocked()) {
      const msg = postGitPull
        ? '代码已拉取成功，但检测到跨标签页存档冲突，请先解决冲突后再手动刷新页面'
        : '检测到跨标签页存档冲突，请先在上方横幅处理冲突后再更新';
      return { ok: false, msg };
    }
    if (storage.isDirty()) {
      const msg = postGitPull
        ? '代码已拉取成功，但本地存档未能落盘（可能存储空间不足），请先导出存档再刷新页面'
        : '本地存档未能落盘（可能存储空间不足），已取消热更新以防进度丢失';
      return { ok: false, msg };
    }
    return { ok: true, msg: '' };
  }

  async function performHotUpdate() {
    if (isUpdating || disposed) return false;

    // Pre-flight guard: never discard unsaved local progress or unresolved cross-tab conflict
    const preCheck = flushAndVerifySafeForReload({ postGitPull: false });
    if (!preCheck.ok) {
      updateState = { ...updateState, statusText: preCheck.msg };
      syncUpdateUi();
      showToast(preCheck.msg, 'warning');
      return false;
    }

    isUpdating = true;
    updateState = {
      ...updateState,
      statusText: '正在拉取最新版本并热更新...',
    };
    syncUpdateUi();

    const ctx = getStContext();
    let gitUpdated = false;
    let reloadedOk = false;

    try {
      const isGlobal = await detectExtensionGlobalFlag();
      if (disposed) return false;

      const headers = {
        ...(ctx?.getRequestHeaders?.() || {}),
        'Content-Type': 'application/json',
      };
      const resp = await fetchWithTimeout(
        '/api/extensions/update',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ extensionName: folderName, global: isGlobal }),
        },
        30000,
      );
      if (disposed) return false;

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        if (disposed) return false;
        throw new Error(errText || `HTTP ${resp.status}`);
      }
      gitUpdated = true;

      // Re-verify storage safety right before hot-reload (user or another tab may have acted during network wait)
      const postCheck = flushAndVerifySafeForReload({ postGitPull: true });
      if (!postCheck.ok) {
        updateState = { ...updateState, statusText: postCheck.msg };
        showToast(postCheck.msg, 'warning');
        return false;
      }

      const targetVer = updateState.latestRemoteVersion;
      if (typeof hotReload === 'function') {
        const toastText = targetVer
          ? `已热更新到 v${targetVer}（如界面异常请刷新）`
          : '热更新完成（如界面异常请刷新）';
        // Capture live UI snapshot right before hotReload()
        const restoreSnapshot = {
          wasOpen: isOpen,
          activeGameId,
        };
        // Without ST toastr the old toastEl is destroyed by the reload, so the
        // newly mounted app.js must show the toast on its own live toastEl.
        if (!globalThis.window?.toastr) {
          restoreSnapshot.toastText = toastText;
          restoreSnapshot.toastKind = 'success';
        }
        if (globalThis.window) {
          globalThis.window.__stCatCartHotRestore = restoreSnapshot;
        }
        const res = await hotReload();
        if (res !== true) {
          throw new Error('热重载未执行（可能正在重载中）');
        }
        reloadedOk = true;
        if (globalThis.window?.toastr) {
          showToast(toastText, 'success');
        }
      } else {
        reloadedOk = true;
        updateState = {
          hasUpdate: false,
          latestRemoteVersion: null,
          statusText: '更新完成，请刷新页面生效',
        };
        showToast('更新完成，请刷新页面生效', 'success');
      }
      return true;
    } catch (err) {
      if (disposed && !gitUpdated) return false;
      const msg = gitUpdated
        ? `代码已拉取成功，但热重载失败（${err?.message || '未知错误'}），请直接刷新页面生效`
        : `一键更新失败（${err?.message || '未知错误'}），可前往「管理扩展」手动点更新`;
      if (!disposed) {
        updateState = {
          ...updateState,
          statusText: msg,
        };
      }
      showToast(msg, 'error');
      return false;
    } finally {
      if (!reloadedOk) {
        clearHotRestoreFlag();
      }
      isUpdating = false;
      if (!disposed) syncUpdateUi();
    }
  }

  async function checkExtensionUpdate({ silent = false } = {}) {
    if (isUpdating || isCheckingUpdate || disposed) return null;
    isCheckingUpdate = true;
    lastUpdateCheckAt = Date.now();
    if (!silent) {
      updateState = {
        ...updateState,
        statusText: '正在检查更新...',
      };
      syncUpdateUi();
    }

    const ctx = getStContext();
    let gitOutdated = false;
    let gitChecked = false;
    try {
      const isGlobal = await detectExtensionGlobalFlag();
      if (disposed) {
        isCheckingUpdate = false;
        return null;
      }
      const vResp = await fetchWithTimeout(
        '/api/extensions/version',
        {
          method: 'POST',
          headers: {
            ...(ctx?.getRequestHeaders?.() || {}),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ extensionName: folderName, global: isGlobal }),
        },
        15000,
      );
      if (disposed) {
        isCheckingUpdate = false;
        return null;
      }
      if (vResp.ok) {
        const vData = await vResp.json();
        if (typeof vData?.isUpToDate === 'boolean') {
          gitChecked = true;
          gitOutdated = !vData.isUpToDate;
        }
      }
    } catch (_) {}

    if (disposed) {
      isCheckingUpdate = false;
      return null;
    }

    let remoteManifest = null;
    let lastErr = '';
    try {
      remoteManifest = await fetchRemoteManifestNoCache();
    } catch (err) {
      lastErr = err?.message || 'network error';
    }

    isCheckingUpdate = false;
    if (disposed || isUpdating) return null;

    if (!gitChecked && !remoteManifest) {
      if (!silent) {
        const msg = `检查更新失败（${lastErr || '网络异常'}）`;
        updateState = { ...updateState, statusText: msg };
        syncUpdateUi();
        showToast(msg, 'warning');
      }
      return { hasUpdate: false, error: lastErr || 'network error' };
    }

    const remoteVer = remoteManifest?.version ? String(remoteManifest.version).trim() : '';
    const hasNewerSemver = Boolean(remoteVer && compareSemver(remoteVer, localVersion) > 0);
    const hasUpdate = gitOutdated || hasNewerSemver;

    if (hasUpdate) {
      const latestVer = hasNewerSemver ? remoteVer : '';
      const label = latestVer ? `v${latestVer}` : '新提交';
      const msg = `发现更新（${label}，当前 v${localVersion}），点「立即更新」即可热更新`;
      updateState = {
        hasUpdate: true,
        latestRemoteVersion: latestVer || null,
        statusText: msg,
      };
      syncUpdateUi();
      if (!silent) {
        showToast(msg, 'info');
      }
      return { hasUpdate: true, latestRemoteVersion: latestVer || null };
    }

    const upToDateMsg = `已是最新版本（v${localVersion}）`;
    updateState = {
      hasUpdate: false,
      latestRemoteVersion: null,
      statusText: !silent || updateState.hasUpdate ? upToDateMsg : updateState.statusText,
    };
    syncUpdateUi();
    if (!silent) {
      showToast(upToDateMsg, 'success');
    }
    return { hasUpdate: false, latestRemoteVersion: null };
  }

  // --- Shell delegated click, change & keyboard handlers ---
  onDom(backdropEl, 'click', (ev) => {
    if (ev.target === backdropEl) {
      closeArcade();
      return;
    }

    const launchBtn = ev.target.closest('[data-launch-game]');
    if (launchBtn) {
      sound.play('tap');
      launchGame(launchBtn.dataset.launchGame);
      return;
    }

    const actBtn = ev.target.closest('[data-shell-act]');
    if (!actBtn) return;
    const act = actBtn.dataset.shellAct;
    if (act === 'close') {
      closeArcade();
    } else if (act === 'back') {
      sound.play('tap');
      renderLobby();
    } else if (act === 'mute') {
      const nextMuted = !sound.getMuted();
      sound.setMuted(nextMuted);
      storage.updatePrefs({ muted: nextMuted });
      updateMuteIcon();
      if (!nextMuted) sound.play('tap');
    } else if (act === 'data') {
      sound.play('tap');
      if (drawerEl.hidden) {
        renderDataDrawer();
        if (
          autoCheckUpdate !== false &&
          (getStContext() || autoCheckUpdate === true) &&
          Date.now() - lastUpdateCheckAt > 60000
        ) {
          checkExtensionUpdate({ silent: true });
        }
      } else {
        drawerEl.hidden = true;
      }
    } else if (act === 'close-drawer') {
      drawerEl.hidden = true;
    } else if (act === 'set-theme') {
      sound.play('tap');
      setThemePreference(actBtn.dataset.themeVal);
    } else if (act === 'cycle-theme') {
      sound.play('tap');
      setThemePreference(resolveThemeMode() === 'light' ? 'dark' : 'light');
    } else if (act === 'check-update') {
      sound.play('tap');
      checkExtensionUpdate({ silent: false });
    } else if (act === 'do-update') {
      sound.play('tap');
      performHotUpdate();
    } else if (act === 'export-save') {
      exportSaveFile();
    } else if (act === 'import-save') {
      fileInputEl.click();
    } else if (act === 'reset-fab') {
      storage.updatePrefs({ fabPos: null });
      setFabEdgeDock(null);
      applyFabPosition();
      showToast('悬浮球位置已重置', 'info');
    } else if (act === 'conflict-incoming' && conflictPayload) {
      try {
        const ok = acceptConflictIncoming();
        if (ok) showToast('已同步其他标签页存档', 'info');
        else showToast('同步存档写入失败（空间不足）', 'error');
      } catch (err) {
        showToast(err?.message || '同步存档失败', 'error');
      }
    } else if (act === 'conflict-current' && conflictPayload) {
      if (keepConflictCurrent()) {
        showToast('已保留当前存档', 'info');
      }
    } else if (act === 'reset-crashed') {
      const gid = actBtn.dataset.gameId;
      if (gid) {
        storage.setGameData(gid, null, { immediate: true });
        launchGame(gid);
      }
    }
  });

  onDom(drawerEl, 'change', (ev) => {
    const input = ev.target.closest('input[data-pref]');
    if (!input) return;
    const key = input.dataset.pref;
    storage.updatePrefs({ [key]: Boolean(input.checked) });
    if (key === 'fabVisible') {
      applyFabVisibility();
      syncStSettingsPanel();
    }
    if (activeInstance && typeof activeInstance.onPrefsChange === 'function') {
      try {
        activeInstance.onPrefsChange(storage.getPrefs());
      } catch (err) {
        console.warn('[CatCart] onPrefsChange hook error:', err);
      }
    }
  });

  onDom(document, 'keydown', (ev) => {
    if (ev.key !== 'Escape' || !isOpen) return;
    if (ev.defaultPrevented) return;
    if (!drawerEl.hidden) {
      drawerEl.hidden = true;
    } else {
      closeArcade();
    }
  });

  // --- Browser lifecycle & cross-tab sync (silent flush/background hold, no pause UI) ---
  onDom(document, 'visibilitychange', () => {
    if (document.hidden) {
      addSuspendLock('page_hidden');
    } else {
      suspendLocks.delete('page_hide');
      removeSuspendLock('page_hidden');
    }
  });

  onDom(window, 'pagehide', () => {
    if (activeGameId) addSuspendLock('page_hide');
    else storage.flush();
  });

  onDom(window, 'pageshow', () => {
    removeSuspendLock('page_hide');
  });

  onDom(window, 'blur', () => {
    if (activeInstance && typeof activeInstance.flush === 'function') {
      try {
        activeInstance.flush();
      } catch (_) {}
    }
    storage.flush();
    sound.suspend();
  });

  onDom(window, 'focus', () => {
    if (!document.hidden) {
      suspendLocks.delete('page_hidden');
      removeSuspendLock('page_hide');
    }
  });

  onDom(window, 'storage', (ev) => {
    storage.handleStorageEvent(ev);
  });

  // --- SillyTavern events & extension settings integration ---
  function bindStEvent(es, name, fn) {
    if (!es || !name) return;
    if (typeof es.on === 'function') {
      es.on(name, fn);
      boundStEvents.push([es, name, fn]);
    }
  }

  function syncStSettingsPanel() {
    const block = document.getElementById(SETTINGS_BLOCK_ID);
    if (!block) return;
    const cb = block.querySelector('#spa-st-fab-toggle');
    if (cb) cb.checked = storage.getPrefs().fabVisible;
    const themeSel = block.querySelector('#spa-st-theme-select');
    if (themeSel) themeSel.value = storage.getPrefs().theme || 'tavern';
    const checkBtn = block.querySelector('#spa-st-check-update');
    if (checkBtn) {
      checkBtn.disabled = isUpdating || isCheckingUpdate;
      checkBtn.textContent = isCheckingUpdate ? '检查中...' : '检查更新';
    }
    const doBtn = block.querySelector('#spa-st-do-update');
    if (doBtn) {
      doBtn.style.display = updateState.hasUpdate ? 'inline-block' : 'none';
      doBtn.disabled = isUpdating;
      doBtn.textContent = isUpdating
        ? '更新中...'
        : updateState.latestRemoteVersion
          ? `立即更新 v${updateState.latestRemoteVersion}`
          : '立即更新';
    }
    const statusEl = block.querySelector('#spa-st-update-status');
    if (statusEl) {
      statusEl.textContent = updateState.statusText || '';
    }
  }

  function scheduleBootUpdateCheck() {
    if (bootCheckTimer || disposed || autoCheckUpdate === false) return;
    if (typeof getFetchFn() !== 'function') return;
    bootCheckTimer = setTimeout(() => {
      bootCheckTimer = null;
      if (!disposed) {
        checkExtensionUpdate({ silent: true });
      }
    }, 3000);
  }

  function mountStIntegration() {
    const ctx = getStContext();
    if (!ctx) {
      if (settingsRetries < 15 && !disposed) {
        settingsRetries += 1;
        settingsMountTimer = setTimeout(mountStIntegration, 400);
      }
      return;
    }

    const { eventSource, eventTypes } = ctx;
    if (eventSource && eventTypes) {
      bindStEvent(eventSource, eventTypes.CHAT_CHANGED, () => {
        if (activeInstance && typeof activeInstance.flush === 'function') {
          try {
            activeInstance.flush();
          } catch (_) {}
        }
        storage.flush();
      });
    }

    const panelHost =
      document.getElementById('extensions_settings2') ||
      document.getElementById('extensions_settings');
    if (panelHost && !document.getElementById(SETTINGS_BLOCK_ID)) {
      const block = document.createElement('div');
      block.id = SETTINGS_BLOCK_ID;
      block.className = 'inline-drawer';
      block.innerHTML = `
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>✦ 猫窝卡带</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <div class="spa-st-panel-body" style="padding:8px 4px;display:flex;flex-direction:column;gap:8px;">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
              <input id="spa-st-fab-toggle" type="checkbox" ${storage.getPrefs().fabVisible ? 'checked' : ''} />
              <span>显示悬浮入口球</span>
            </label>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span style="font-size:13px;">外观模式</span>
              <select id="spa-st-theme-select" class="text_pole" style="width:auto;min-width:112px;margin:0;padding:4px 28px 4px 10px;">
                <option value="tavern" ${(storage.getPrefs().theme || 'tavern') === 'tavern' ? 'selected' : ''}>跟随酒馆</option>
                <option value="auto" ${storage.getPrefs().theme === 'auto' ? 'selected' : ''}>跟随系统</option>
                <option value="dark" ${storage.getPrefs().theme === 'dark' ? 'selected' : ''}>黑夜模式</option>
                <option value="light" ${storage.getPrefs().theme === 'light' ? 'selected' : ''}>白天模式</option>
              </select>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <button id="spa-st-open-btn" type="button" class="menu_button" style="width:auto;margin:0;">打开猫窝卡带</button>
              <button id="spa-st-do-update" type="button" class="menu_button" style="display:none;width:auto;margin:0;">立即更新</button>
              <button id="spa-st-check-update" type="button" class="menu_button" style="width:auto;margin:0;">检查更新</button>
            </div>
            <div id="spa-st-update-status" style="font-size:12px;opacity:0.8;"></div>
          </div>
        </div>
      `;
      panelHost.appendChild(block);

      const fabToggle = block.querySelector('#spa-st-fab-toggle');
      const themeSelect = block.querySelector('#spa-st-theme-select');
      const openBtn = block.querySelector('#spa-st-open-btn');
      const checkBtn = block.querySelector('#spa-st-check-update');
      const doBtn = block.querySelector('#spa-st-do-update');
      if (fabToggle) {
        onDom(fabToggle, 'change', () => {
          storage.updatePrefs({ fabVisible: Boolean(fabToggle.checked) });
          applyFabVisibility();
        });
      }
      if (themeSelect) {
        onDom(themeSelect, 'change', () => {
          setThemePreference(themeSelect.value);
        });
      }
      if (openBtn) {
        onDom(openBtn, 'click', () => openArcade());
      }
      if (checkBtn) {
        onDom(checkBtn, 'click', () => checkExtensionUpdate({ silent: false }));
      }
      if (doBtn) {
        onDom(doBtn, 'click', () => performHotUpdate());
      }
      syncStSettingsPanel();
    }

    // Silent background update check 3s after ST integration boots
    scheduleBootUpdateCheck();
  }

  updateMuteIcon();
  applyThemeMode();
  updateThemeIcon();
  const colorSchemeMql =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: light)')
      : null;
  if (colorSchemeMql && typeof colorSchemeMql.addEventListener === 'function') {
    onDom(colorSchemeMql, 'change', () => {
      if (disposed) return;
      applyThemeMode();
      const pref = storage.getPrefs().theme || 'tavern';
      if (!activeGameId && isOpen && (pref === 'auto' || pref === 'tavern')) {
        const drawerWasOpen = !drawerEl.hidden;
        renderLobby();
        if (drawerWasOpen) renderDataDrawer();
      }
    });
  }
  let hostThemeObserver = null;
  if (typeof MutationObserver === 'function' && typeof document !== 'undefined') {
    try {
      hostThemeObserver = new MutationObserver(() => {
        if (disposed || (storage.getPrefs().theme || 'tavern') !== 'tavern') return;
        applyThemeMode();
      });
      if (document.documentElement && typeof document.documentElement.setAttribute === 'function') {
        hostThemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
      }
      if (document.body && typeof document.body.setAttribute === 'function') {
        hostThemeObserver.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
      }
    } catch (_) {
      hostThemeObserver = null;
    }
  }
  applyFabPosition();
  applyFabVisibility();
  mountStIntegration();
  if (autoCheckUpdate === true) {
    scheduleBootUpdateCheck();
  }

  // Restore open modal & active game cleanly after hotReload() (intentionally ignore legacy pause fields)
  if (globalThis.window && globalThis.window.__stCatCartHotRestore) {
    const restore = globalThis.window.__stCatCartHotRestore;
    clearHotRestoreFlag();
    if (restore?.wasOpen) {
      openArcade();
      if (restore.activeGameId && getGameEntry(restore.activeGameId)?.status === 'ready') {
        launchGame(restore.activeGameId);
      }
    }
    if (restore?.toastText && !globalThis.window?.toastr) {
      showToast(restore.toastText, restore.toastKind || 'success');
    }
  }

  // Exception-safe complete cleanup for hot-reload
  function cleanup() {
    disposed = true;
    try {
      hostThemeObserver?.disconnect?.();
      hostThemeObserver = null;
    } catch (_) {}
    try {
      lifecycleAbort?.abort?.();
    } catch (_) {}
    try {
      if (settingsMountTimer) {
        clearTimeout(settingsMountTimer);
        settingsMountTimer = null;
      }
      if (bootCheckTimer) {
        clearTimeout(bootCheckTimer);
        bootCheckTimer = null;
      }
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      clearFabIdleTimer();
      try {
        unmountActiveGame();
      } catch (_) {}
      try {
        scheduler.cancelAll();
      } catch (_) {}
      try {
        storage.dispose();
      } catch (_) {}
      try {
        sound.dispose();
      } catch (_) {}
    } finally {
      for (const [target, type, fn, opts] of boundDom) {
        try {
          target.removeEventListener(type, fn, opts);
        } catch (_) {}
      }
      boundDom.length = 0;

      for (const [es, evName, fn] of boundStEvents) {
        try {
          if (typeof es.removeListener === 'function') es.removeListener(evName, fn);
          else if (typeof es.off === 'function') es.off(evName, fn);
        } catch (_) {}
      }
      boundStEvents.length = 0;

      try {
        rootEl.remove();
      } catch (_) {}
      try {
        const stBlock = document.getElementById(SETTINGS_BLOCK_ID);
        if (stBlock) stBlock.remove();
      } catch (_) {}
    }
  }

  // Expose minimal inspection hooks for automated lifecycle tests
  cleanup.__test = {
    openArcade,
    closeArcade,
    launchGame,
    renderLobby,
    exportSaveText,
    applyImportSaveText,
    acceptConflictIncoming,
    keepConflictCurrent,
    handleStorageEvent: (ev) => storage.handleStorageEvent(ev),
    getGameData: (id) => storage.getGameData(id),
    getPrefs: () => storage.getPrefs(),
    getStorageSnapshot: () => storage.getSnapshot(),
    isConflictLocked: () => storage.isConflictLocked(),
    isPaused: () => scheduler.isPaused(),
    isSchedulerPaused: () => scheduler.isPaused(),
    getConflictBannerHidden: () => conflictEl.hidden,
    getConflictBannerHtml: () => conflictEl.innerHTML,
    getActiveGameId: () => activeGameId,
    getExternalLocks: () => [...suspendLocks],
    getThemeMode: () => rootEl.dataset?.theme || 'dark',
    checkExtensionUpdate,
    performHotUpdate,
    getUpdateState: () => ({ ...updateState }),
    isOpen: () => isOpen,
    isLandscapeMode: () => Boolean(shellEl?.classList?.contains?.('spa-shell-landscape')),
  };

  return cleanup;
}
