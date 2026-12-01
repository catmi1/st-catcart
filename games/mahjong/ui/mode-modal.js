/**
 * Mode picker modal: preset (玩法), variant / red-five options and match format
 * (局制) as a DRAFT. Every pick only changes the highlighted draft and re-renders;
 * nothing is committed until the player taps 「完成」(apply-mode-modal). The
 * backdrop / close / 取消 / Escape discard the draft and close the sheet.
 */

const query = new URL(import.meta.url).search;
const { iconSvg } = await import(
  new URL(`../../../shell/icons.js${query}`, import.meta.url).href
);

export const MATCH_FORMAT_OPTIONS = [
  { id: 'endless', name: '无尽模式', desc: '无限对局 · 随便打', icon: '∞' },
  { id: 'east', name: '东风战', desc: '东1~东4 · 4 个轮庄位', icon: '东' },
  { id: 'south', name: '半庄战', desc: '东1~南4 · 8 个轮庄位', icon: '南' },
];

export const MATCH_FORMAT_LABELS = Object.fromEntries(
  MATCH_FORMAT_OPTIONS.map((f) => [f.id, f.name]),
);

export const SICHUAN_VARIANT_OPTIONS = [
  {
    id: 'xuezhan',
    name: '血战到底',
    desc: '一胡退出，打到剩1家',
    detail: '一家胡牌后立即退出，其余未胡家继续摸打，直到只剩 1 家或牌墙摸尽。',
    icon: '血',
  },
  {
    id: 'xuezhou',
    name: '血流成河',
    desc: '胡后继续摸打，可连胡',
    detail: '胡牌后不退出，继续摸牌/碰杠/再次胡牌，直到牌墙摸尽。',
    icon: '流',
  },
];
export const SICHUAN_VARIANT_LABELS = Object.fromEntries(
  SICHUAN_VARIANT_OPTIONS.map((v) => [v.id, v.name]),
);

export const RIICHI_RED_FIVE_OPTIONS = [
  {
    id: 'on',
    name: '赤五开',
    desc: '5W/5T/5B 各 1 枚 · 每枚 +1 番',
    detail: '牌面会带红宝石标记；赤五仍然算 5，只是额外加 1 番，不影响听牌与鸣牌。',
    icon: '赤',
  },
  {
    id: 'off',
    name: '赤五关',
    desc: '使用普通 5，无赤宝牌',
    detail: '关闭后 5W/5T/5B 全部按普通牌计算，不额外加番；适合纯标准规则练习。',
    icon: '白',
  },
];
export const RIICHI_RED_FIVE_LABELS = Object.fromEntries(
  RIICHI_RED_FIVE_OPTIONS.map((v) => [v.id, v.name]),
);

const PRESET_MARKS = {
  hometown: '众',
  guobiao: '国',
  sichuan: '川',
  riichi: '日',
};

function presetMark(preset) {
  return PRESET_MARKS[preset?.id] || String(preset?.name || '麻').slice(0, 1);
}

export function renderModeModal({
  open = false,
  presetId = 'hometown',
  matchFormat = 'endless',
  presets = [],
  presetOptions = null,
  variant = null,
  riichiRed = true,
} = {}) {
  if (!open) return '';

  const presetCards = presets
    .map((p) => {
      const active = p.id === presetId;
      const ready = p.ready !== false;
      return `
        <button
          type="button"
          class="spa-mj-mode-card ${active ? 'spa-mj-mode-card-active' : ''} ${ready ? '' : 'spa-mj-mode-card-soon'}"
          data-act="pick-preset"
          data-preset-id="${p.id}"
          data-ready="${ready ? 'true' : 'false'}"
          aria-pressed="${active ? 'true' : 'false'}"
        >
          <span class="spa-mj-mode-card-icon" aria-hidden="true">${presetMark(p)}</span>
          <span class="spa-mj-mode-card-main">
            <span class="spa-mj-mode-card-name">${p.name}${ready ? '' : '<span class="spa-mj-mode-soon">开发中</span>'}</span>
            <span class="spa-mj-mode-card-sub">${p.subtitle || ''}</span>
          </span>
          ${active ? '<span class="spa-mj-mode-check">✓</span>' : ''}
        </button>
      `;
    })
    .join('');

  const selectedVariant = variant || (typeof presetOptions === 'string' ? presetOptions : presetOptions?.variant) || 'xuezhan';
  const variantCards = SICHUAN_VARIANT_OPTIONS.map((v) => {
    const active = v.id === selectedVariant;
    return `
      <button
        type="button"
        class="spa-mj-format-card spa-mj-variant-card ${active ? 'spa-mj-format-card-active' : ''}"
        data-act="pick-sichuan-variant"
        data-variant="${v.id}"
        aria-pressed="${active ? 'true' : 'false'}"
      >
        <span class="spa-mj-format-icon">${v.icon}</span>
        <span class="spa-mj-format-name">${v.name}</span>
        <span class="spa-mj-format-desc">${v.desc}</span>
      </button>
    `;
  }).join('');
  const variantSection = presetId === 'sichuan'
    ? `
      <section class="spa-mj-mode-section" data-role="mode-variant-section" aria-label="四川玩法变体">
        <div class="spa-mj-mode-sec-title">变体选择</div>
        <div class="spa-mj-mode-grid spa-mj-mode-grid-format">${variantCards}</div>
        <div class="spa-mj-mode-hint">${SICHUAN_VARIANT_OPTIONS.find((v) => v.id === selectedVariant)?.detail || ''}</div>
      </section>
    `
    : '';

  const selectedRiichiRed = typeof presetOptions?.redFives === 'boolean'
    ? presetOptions.redFives
    : Boolean(riichiRed);
  const riichiRedCards = RIICHI_RED_FIVE_OPTIONS.map((v) => {
    const active = (v.id === 'on') === selectedRiichiRed;
    return `
      <button
        type="button"
        class="spa-mj-format-card spa-mj-riichi-red-card ${active ? 'spa-mj-format-card-active' : ''}"
        data-act="pick-riichi-red"
        data-red="${v.id === 'on' ? 'true' : 'false'}"
        aria-pressed="${active ? 'true' : 'false'}"
      >
        <span class="spa-mj-format-icon">${v.icon}</span>
        <span class="spa-mj-format-name">${v.name}</span>
        <span class="spa-mj-format-desc">${v.desc}</span>
      </button>
    `;
  }).join('');
  const riichiRedSection = presetId === 'riichi'
    ? `
      <section class="spa-mj-mode-section" data-role="mode-riichi-red-section" aria-label="日麻赤五选项">
        <div class="spa-mj-mode-sec-title">赤五选择</div>
        <div class="spa-mj-mode-grid spa-mj-mode-grid-format">${riichiRedCards}</div>
        <div class="spa-mj-mode-hint">${RIICHI_RED_FIVE_OPTIONS.find((v) => (v.id === 'on') === selectedRiichiRed)?.detail || ''}</div>
      </section>
    `
    : '';

  const formatCards = MATCH_FORMAT_OPTIONS.map((f) => {
    const active = f.id === matchFormat;
    return `
      <button
        type="button"
        class="spa-mj-format-card ${active ? 'spa-mj-format-card-active' : ''}"
        data-act="pick-format"
        data-format="${f.id}"
        aria-pressed="${active ? 'true' : 'false'}"
      >
        <span class="spa-mj-format-icon">${f.icon}</span>
        <span class="spa-mj-format-name">${f.name}</span>
        <span class="spa-mj-format-desc">${f.desc}</span>
      </button>
    `;
  }).join('');

  return `
    <div class="spa-mj-mode-overlay" data-role="mode-modal" role="dialog" aria-modal="true" aria-label="玩法与局制选择" tabindex="-1">
      <div class="spa-mj-mode-sheet">
        <div class="spa-mj-mode-head">
          <strong>玩法与局制</strong>
          <button type="button" class="spa-icon-btn" data-act="close-mode-modal" aria-label="关闭玩法与局制">${iconSvg('close', { size: 16, strokeWidth: 2 })}</button>
        </div>
        <div class="spa-mj-mode-body">
          <section class="spa-mj-mode-section" data-role="mode-preset-section" aria-label="玩法选择">
            <div class="spa-mj-mode-sec-title">玩法选择</div>
            <div class="spa-mj-mode-grid">${presetCards}</div>
          </section>
          ${variantSection}
          ${riichiRedSection}
          <section class="spa-mj-mode-section" data-role="mode-format-section" aria-label="局制选择">
            <div class="spa-mj-mode-sec-title">局制选择</div>
            <div class="spa-mj-mode-grid spa-mj-mode-grid-format">${formatCards}</div>
            <div class="spa-mj-mode-hint">先选好玩法/局制，点「完成」才生效并读取该组合的独立存档；首次进入从东1开赛。</div>
          </section>
        </div>
        <div class="spa-mj-mode-foot">
          <button type="button" class="spa-btn spa-btn-sm" data-act="close-mode-modal">取消</button>
          <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-act="apply-mode-modal">完成</button>
        </div>
      </div>
    </div>
  `;
}