/**
 * Pluggable Mahjong preset registry.
 *
 * A preset is a plain, data-first descriptor so the engine and UI never need to
 * know a specific ruleset. The playable preset must provide every key in
 * PRESET_REQUIRED_KEYS; unreleased presets are declared as metadata placeholders
 * and can be shown in the mode picker without breaking the app.
 *
 * Hot-reload: registry itself and every preset loader propagate the importer's
 * cache-busting query string.
 */

const query = new URL(import.meta.url).search;

export const DEFAULT_PRESET_ID = 'hometown';

export const PRESET_IDS = ['hometown', 'guobiao', 'sichuan', 'riichi'];
export const PRESET_ORDER = PRESET_IDS;

/**
 * Optional `preset.guide.tutorial` shape (data-first, no HTML):
 *   { title, lead, core?: { title, text, compare?: [{label,value,tone}], tiles? },
 *     steps?: [{ n, title, text, note? }],
 *     formulas?: [{ tag, title, formula, body, tiles?, note? }],
 *     pitfalls?: [{ n, text }] }
 * `tiles` are regular 0..33 tile ids; the modal renders them with renderTileSvg.
 * Future presets (Sichuan/Riichi) can reuse the same fields without UI changes.
 */
export const GUIDE_TUTORIAL_SCHEMA = Object.freeze({
  title: '教程标题',
  lead: '一句话目标',
  core: '{ title, text, compare[], tiles[] }',
  steps: '[{ n, title, text, note? }]',
  formulas: '[{ tag, title, formula, body, tiles[], note? }]',
  pitfalls: '[{ n, text }]',
});

export const PRESET_REQUIRED_KEYS = [
  'id',
  'name',
  'shortName',
  'icon',
  'subtitle',
  'initialScore',
  'deck',
  'actions',
  'canWin',
  'scoring',
  'settlement',
  'aiPolicy',
  'guide',
];

/**
 * Ordered public metadata (safe to render before a preset module is loaded).
 */
export const PRESET_METADATA = [
  {
    id: 'hometown',
    name: '大众麻将',
    shortName: '大众',
    icon: '🀄',
    subtitle: '136张 · 缺门/暗杠/门清自摸4倍/一炮多响',
    ready: true,
  },
  {
    id: 'guobiao',
    name: '国标麻将',
    shortName: '国标',
    icon: '🏆',
    subtitle: '144张含花 · 81番种 · 8番起胡 · 国标算分',
    ready: true,
  },
  {
    id: 'sichuan',
    name: '四川麻将',
    shortName: '四川',
    icon: '🌶️',
    subtitle: '108张无字 · 定缺 · 血战到底/血流成河 · 5番封顶',
    ready: true,
  },
  {
    id: 'riichi',
    name: '日本麻将',
    shortName: '日麻',
    icon: '🌸',
    subtitle: '136张 · 立直/振听 · 宝牌/赤五 · 番符算分',
    ready: true,
  },
];

const PRESET_LOADERS = {
  hometown: () => import(new URL(`./hometown.js${query}`, import.meta.url).href),
  guobiao: () => import(new URL(`./guobiao.js${query}`, import.meta.url).href),
  sichuan: () => import(new URL(`./sichuan.js${query}`, import.meta.url).href),
  riichi: () => import(new URL(`./riichi.js${query}`, import.meta.url).href),
};

const presetCache = new Map();

export function listPresets() {
  return PRESET_METADATA.map((p) => ({ ...p }));
}

export function getPresetMeta(id) {
  const meta = PRESET_METADATA.find((p) => p.id === id);
  return meta ? { ...meta } : null;
}

export function isPresetReady(id) {
  return Boolean(PRESET_LOADERS[id]);
}

/**
 * Synchronous access used by pure state functions (engine/AI/validators).
 * Every ready preset is preloaded immediately below so this never races mount.
 */
export function getLoadedPreset(id = DEFAULT_PRESET_ID) {
  const preset = presetCache.get(id);
  if (!preset) {
    const err = new Error(`Preset "${id}" is not loaded`);
    err.code = 'PRESET_NOT_LOADED';
    err.presetId = id;
    throw err;
  }
  return preset;
}

export function assertPresetShape(preset, id = preset?.id) {
  if (!preset || typeof preset !== 'object' || Array.isArray(preset)) {
    throw new Error(`Preset "${id}" is not a plain object`);
  }
  for (const key of PRESET_REQUIRED_KEYS) {
    if (!(key in preset)) {
      throw new Error(`Preset "${id}" is missing required field "${key}"`);
    }
  }
  if (preset.id !== id) {
    throw new Error(`Preset id mismatch: expected "${id}", got "${preset.id}"`);
  }
  if (typeof preset.name !== 'string' || typeof preset.shortName !== 'string') {
    throw new Error(`Preset "${id}" must declare name and shortName`);
  }
  if (!Number.isFinite(preset.initialScore) || preset.initialScore <= 0) {
    throw new Error(`Preset "${id}" must declare a positive initialScore`);
  }
  if (!Array.isArray(preset.actions) || preset.actions.length === 0) {
    throw new Error(`Preset "${id}" must declare supported actions`);
  }
  if (!preset.scoring || typeof preset.scoring.scoreWin !== 'function') {
    throw new Error(`Preset "${id}" must expose scoring.scoreWin`);
  }
  if (typeof preset.canWin !== 'function') {
    throw new Error(`Preset "${id}" must expose canWin`);
  }
  if (!preset.settlement || typeof preset.settlement.selfDraw !== 'function' || typeof preset.settlement.discardWin !== 'function') {
    throw new Error(`Preset "${id}" must expose settlement.selfDraw/discardWin`);
  }
  return true;
}

/**
 * Lazily imports and validates a preset. Rejects clearly (instead of crashing)
 * for placeholder presets so the mode picker can show "即将上线".
 */
export async function loadPreset(id = DEFAULT_PRESET_ID) {
  const meta = getPresetMeta(id);
  if (!meta) {
    throw new Error(`未知麻将玩法：${id}`);
  }
  const loader = PRESET_LOADERS[id];
  if (!loader) {
    const err = new Error(`${meta.name}即将上线`);
    err.code = 'PRESET_NOT_READY';
    err.presetId = id;
    throw err;
  }
  if (presetCache.has(id)) return presetCache.get(id);
  const mod = await loader();
  const preset = mod?.preset || mod?.defaultPreset || mod?.[`${id}Preset`];
  assertPresetShape(preset, id);
  presetCache.set(id, preset);
  return preset;
}

/** Test/utility helper: clears the lazy preset cache. */
export function clearPresetCache() {
  presetCache.clear();
}

// Preload every ready preset once at module initialization. This is the key
// invariant that lets synchronous engine/AI/validator code resolve a preset by
// state.presetId without ever falling back to hometown.
await Promise.all(Object.keys(PRESET_LOADERS).map((id) => loadPreset(id)));