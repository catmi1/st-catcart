/**
 * Modal overlays: round settlement, final match ranking board, and the
 * preset-specific pattern/score reference sheet (replaces the old global
 * PATTERN_TABLE hard-wiring).
 *
 * Hot-reload: propagate the app's query string to every import.
 */

const query = new URL(import.meta.url).search;
const { iconSvg } = await import(
  new URL(`../../../shell/icons.js${query}`, import.meta.url).href
);
const { tileName } = await import(new URL(`../tiles.js${query}`, import.meta.url).href);
const { SCORE_CAP, PATTERN_TABLE } = await import(
  new URL(`../rules.js${query}`, import.meta.url).href
);
const { renderTileSvg } = await import(
  new URL(`../svg-tiles.js${query}`, import.meta.url).href
);
const { SEAT_NAMES, escapeHtml, renderMeldGroupHtml, formatSettlementTitle } = await import(
  new URL(`./table.js${query}`, import.meta.url).href
);
const match = await import(new URL(`../core/match.js${query}`, import.meta.url).href);

function patternNameMap(patterns) {
  const map = new Map();
  for (const p of patterns || []) map.set(p.id, p.name);
  for (const p of PATTERN_TABLE) if (!map.has(p.id)) map.set(p.id, p.name);
  return map;
}

function formatSupersedesNote(pattern, patterns) {
  if (!Array.isArray(pattern.supersedes) || pattern.supersedes.length === 0) return '';
  const names = patternNameMap(patterns);
  if (pattern.supersedes.length >= names.size - 1) {
    return '吃掉其他全部基础牌型（不叠加）';
  }
  return `不叠加：${pattern.supersedes.map((id) => names.get(id) || id).join('、')}`;
}

function formatWinnerFormula(st, w, preset) {
  const bd = w.breakdown;
  if (preset?.id === 'riichi' || bd?.presetId === 'riichi') {
    const limit = bd.limitName ? ` · ${bd.limitName}` : '';
    const honba = bd.honba > 0 ? `（含本场${bd.honba}）` : '';
    if (st.kind === 'self_draw') {
      return `真役 ${bd.yakuHan} 番 + 宝牌 ${bd.doraTotal} 番 = ${bd.han} 番 ${bd.fu} 符${limit}；自摸共 ${bd.payments.total} 点${honba}`;
    }
    return `真役 ${bd.yakuHan} 番 + 宝牌 ${bd.doraTotal} 番 = ${bd.han} 番 ${bd.fu} 符${limit}；放炮者付 ${bd.payments.total} 点${honba}`;
  }
  if (preset?.id === 'guobiao' || bd?.presetId === 'guobiao') {
    const total = bd.totalFan ?? bd.subtotal;
    const main = bd.mainFan ?? total;
    const flowers = bd.flowerFan ?? 0;
    const breakdown = flowers > 0 ? `总番 ${total}（主番 ${main} + 花牌 ${flowers}）` : `总番 ${total}`;
    if (st.kind === 'self_draw') {
      return `${breakdown} + 底分8 = ${total + 8}分/家 × 3家（花牌不计入8番门槛）`;
    }
    return `${breakdown} + 底分8 = ${total + 8}分由点炮者付；另两家各付底分8分`;
  }
  const baseRaw = bd.subtotal * bd.multiplier;
  if (st.kind === 'self_draw') {
    if (w.seat === st.dealer) {
      const raw = baseRaw + 1;
      const pay = Math.min(SCORE_CAP, raw);
      const capText = raw > SCORE_CAP ? `（封顶${SCORE_CAP}）` : '';
      return `小计 ${bd.subtotal} × 倍率 ${bd.multiplier} + 庄1 = ${pay}分/家${capText} × 3家`;
    }
    const idlePay = Math.min(SCORE_CAP, baseRaw);
    const dealerPay = Math.min(SCORE_CAP, baseRaw + 1);
    const idleCap = baseRaw > SCORE_CAP ? '(封顶)' : '';
    const dealerCap = baseRaw + 1 > SCORE_CAP ? '(封顶)' : '';
    return `小计 ${bd.subtotal} × 倍率 ${bd.multiplier}：闲${idlePay}分${idleCap}×2 + 庄${dealerPay}分${dealerCap}(含庄+1)`;
  }
  const raw = baseRaw + (bd.dealerBonus ? 1 : 0);
  const pay = Math.min(SCORE_CAP, raw);
  const capText = raw > SCORE_CAP ? `（封顶${SCORE_CAP}）` : '';
  return `小计 ${bd.subtotal} × 倍率 ${bd.multiplier}${bd.dealerBonus ? ' + 庄1' : ''} = ${pay}分${capText}`;
}

export function renderMatchRankings(state) {
  const progress = state.matchProgress;
  if (!progress || !progress.finished) return '';
  const rankings = Array.isArray(progress.rankings) ? progress.rankings : [];
  const formatLabel = match.getMatchFormatLabel(state.matchFormat);
  const isBust = progress.finishReason === 'bust';
  const bustedSeats = Array.isArray(progress.bustedSeats) && progress.bustedSeats.length > 0
    ? progress.bustedSeats
    : [0, 1, 2, 3].filter((s) => (Number(state.scores?.[s]) || 0) < 0);
  const bustedNames = bustedSeats.map((s) => SEAT_NAMES[s] || `座位${s}`).join('、');
  const titleText = isBust ? '击飞终局总榜' : `${formatLabel}终局总榜`;
  const subText = isBust
    ? `${bustedNames || '有玩家'}分数归负，本大局提前结束 · 按累计筹码排名`
    : `${formatLabel}结束 · 按累计筹码排名`;
  const rows = rankings
    .map(
      (r) => `
        <div class="spa-mj-final-row" data-rank="${r.rank}" data-seat="${r.seat}">
          <span class="spa-mj-final-rank">${r.rank}</span>
          <span class="spa-mj-final-seat"><span class="spa-mj-dot spa-mj-seat-${r.seat}"></span> ${SEAT_NAMES[r.seat]}</span>
          <strong class="spa-mj-final-score">${r.score}分</strong>
        </div>
      `,
    )
    .join('');
  return `
    <div class="spa-mj-final" data-role="match-final">
      <div class="spa-mj-final-title">${iconSvg('trophy', { size: 16, strokeWidth: 2 })}<span>${escapeHtml(titleText)}</span></div>
      <div class="spa-mj-final-sub">${escapeHtml(subText)}</div>
      <div class="spa-mj-final-list">${rows}</div>
    </div>
  `;
}

const EXTRA_FAN_DESCRIPTIONS = Object.freeze({
  flower: '每摸到 1 张花牌（春夏秋冬 / 梅兰竹菊）并补花，胡牌时额外 +1 番（不计入 8 番起胡门槛）。',
  gen: '手牌与副露中每凑齐 4 张相同的牌（含明暗杠或手牌暗抱 4 张）算 1 根，每根额外 +1 番。',
  zimo: '自己从牌墙摸进和牌张胡牌，额外加番或加倍。',
  gangshangkaihua: '杠牌后从杠尾补牌直接自摸胡牌。',
  gang_flower: '杠牌后从杠尾补牌直接自摸胡牌。',
  qiangganghu: '别家补杠时，恰好抢胡那张补杠牌。',
  rob_gang: '别家补杠时，恰好抢胡那张补杠牌。',
  gangshangpao: '别家杠后打出的牌恰好点炮胡牌。',
  haidilaoyue: '牌墙摸到最后一张牌时自摸或胡该轮点炮牌。',
  sea_bottom: '牌墙摸到最后一张牌时自摸或胡该轮点炮牌。',
  an_gang: '手牌中自己凑齐 4 张相同牌扣下开暗杠，胡牌时额外加分。',
  ming_gang: '碰出后补杠或接别家打出的第 4 张开明杠，胡牌时额外加分。',
  missing_1: '整副手牌缺少万、条、筒中的 1 门花色。',
  missing_2: '整副手牌缺少 2 门花色（仅余 1 门序数牌或全字牌）。',
  dora: '宝牌指示牌的下一张即为宝牌，每持有 1 张额外 +1 番（不作为起胡役种）。',
  aka_dora: '红五万 / 红五筒 / 红五条，每持有 1 张额外 +1 番（不作为起胡役种）。',
  ura_dora: '立直和牌时翻开里宝牌指示牌对应的宝牌，每持有 1 张额外 +1 番。',
  mult_menqing_zimo: '未吃、未碰、未明杠（门前清）且自己摸到胡牌张，结算倍率 ×4。',
  mult_menqing: '整局未吃、未碰、未明杠（暗杠不破门清），结算倍率 ×2。',
  mult_zimo: '自己摸到胡牌张自摸和牌，结算倍率 ×2。',
});

function resolveFanExplain(preset, fanInfo) {
  if (!fanInfo || (!fanInfo.id && !fanInfo.name)) return null;
  const id = String(fanInfo.id || '');
  const rawName = String(fanInfo.name || '');
  const cleanName = rawName.replace(/×\d+$/, '').trim();
  const pts = String(fanInfo.pts || '');
  const guide = preset?.guide || {};
  const patterns = Array.isArray(guide.patterns) ? guide.patterns : PATTERN_TABLE;
  const hit = patterns.find((p) => (id && p.id === id) || p.name === rawName || p.name === cleanName)
    || PATTERN_TABLE.find((p) => (id && p.id === id) || p.name === rawName || p.name === cleanName);

  if (hit) {
    const supNote = formatSupersedesNote(hit, patterns);
    return {
      name: rawName || hit.name,
      pts: pts || `${hit.base}番`,
      description: hit.description || '符合该番型牌型条件即可计入结算。',
      supersedesNote: supNote || '',
    };
  }

  let desc = EXTRA_FAN_DESCRIPTIONS[id] || '';
  if (!desc) {
    if (rawName.includes('花牌')) desc = EXTRA_FAN_DESCRIPTIONS.flower;
    else if (rawName.startsWith('根')) desc = EXTRA_FAN_DESCRIPTIONS.gen;
    else if (rawName.includes('里宝')) desc = EXTRA_FAN_DESCRIPTIONS.ura_dora;
    else if (rawName.includes('红宝') || rawName.includes('赤宝')) desc = EXTRA_FAN_DESCRIPTIONS.aka_dora;
    else if (rawName.includes('宝牌')) desc = EXTRA_FAN_DESCRIPTIONS.dora;
    else if (rawName.includes('缺1门') || rawName.includes('缺一门')) desc = EXTRA_FAN_DESCRIPTIONS.missing_1;
    else if (rawName.includes('缺2门') || rawName.includes('缺两门') || rawName.includes('全字')) desc = EXTRA_FAN_DESCRIPTIONS.missing_2;
    else if (rawName.includes('暗杠')) desc = EXTRA_FAN_DESCRIPTIONS.an_gang;
    else if (rawName.includes('明杠')) desc = EXTRA_FAN_DESCRIPTIONS.ming_gang;
    else if (rawName.includes('门清自摸')) desc = EXTRA_FAN_DESCRIPTIONS.mult_menqing_zimo;
    else if (rawName.includes('门清')) desc = EXTRA_FAN_DESCRIPTIONS.mult_menqing;
    else if (rawName.includes('自摸')) desc = EXTRA_FAN_DESCRIPTIONS.mult_zimo;
    else desc = '该加分项已计入本局结算总番/总分。';
  }
  return {
    name: rawName || id,
    pts,
    description: desc,
    supersedesNote: '',
  };
}

function renderFanPillBtn({ id = '', name = '', label = '', pts = '', cls = '' }) {
  const extraCls = cls ? ` ${cls}` : '';
  return `<button type="button" class="spa-mj-fan-pill spa-mj-fan-pill-btn${extraCls}" data-act="inspect-fan" data-fan-id="${escapeHtml(id)}" data-fan-name="${escapeHtml(name)}" data-fan-pts="${escapeHtml(pts)}" title="点按查看番种说明">${escapeHtml(label)}</button>`;
}

export function createModalsRenderer(bridge) {
  function renderPatternGuideModal() {
    const ui = bridge.getUi();
    if (!ui.guideOpen) return '';
    const preset = bridge.getPreset();
    const guide = preset?.guide || {};
    const patterns = Array.isArray(guide.patterns) ? guide.patterns : PATTERN_TABLE;
    const multipliers = Array.isArray(guide.multipliers)
      ? guide.multipliers
      : ['门清 ×2', '自摸 ×2', '门清自摸 ×4', '庄赢/庄付 +1（倍率外）'];
    const extras = Array.isArray(guide.extras)
      ? guide.extras
      : ['缺1门 +1 / 缺2门或全字 +2'];
    const isGuobiao = preset?.id === 'guobiao' || patterns.length === 81;
    const isSichuan = preset?.id === 'sichuan';
    const isRiichi = preset?.id === 'riichi';
    const scoreCap = preset?.scoring?.scoreCap ?? SCORE_CAP;
    const formula = guide.formula || `单家应付 = min(${scoreCap}, 小计 × 倍率 + 庄家附加)`;

    const patternRowHtml = (p) => {
      const supNote = formatSupersedesNote(p, patterns);
      return `
          <div class="spa-mj-guide-row" data-pattern-id="${escapeHtml(p.id)}">
            <div class="spa-mj-guide-row-main">
              <strong>${escapeHtml(p.name)}</strong>
              <span class="spa-mj-guide-pts">${p.base}${isSichuan || isRiichi ? '番' : '分'}</span>
            </div>
            <div class="spa-muted">${escapeHtml(p.description || '')}${supNote ? ` · ${escapeHtml(supNote)}` : ''}</div>
          </div>
        `;
    };

    let patternRows;
    if (isGuobiao) {
      const groups = Array.isArray(guide.groups) && guide.groups.length
        ? guide.groups
        : [...new Set(patterns.map((p) => p.group ?? p.base))].sort((a, b) => b - a);
      patternRows = groups
        .map((g) => {
          const groupPatterns = patterns.filter((p) => (p.group ?? p.base) === g);
          if (groupPatterns.length === 0) return '';
          return `
            <details class="spa-mj-fan-group" data-fan-group="${g}" open>
              <summary><span>${g}番</span><span class="spa-mj-fan-group-count">${groupPatterns.length}种</span></summary>
              <div class="spa-mj-guide-list">${groupPatterns.map(patternRowHtml).join('')}</div>
            </details>
          `;
        })
        .join('');
    } else {
      patternRows = patterns.map(patternRowHtml).join('');
    }

    const tutorial = guide.tutorial && typeof guide.tutorial === 'object' ? guide.tutorial : null;
    const activeTab = ui.guideTab === 'tutorial' ? 'tutorial' : 'patterns';
    const headTitle = activeTab === 'tutorial'
      ? tutorial?.title || '新手教程'
      : guide.title || '番型与算分速查';

    const tutorialTilesHtml = (tiles, label) => {
      if (!Array.isArray(tiles) || tiles.length === 0) return '';
      return `
        <div class="spa-mj-tutorial-tiles" data-tutorial-example role="img" aria-label="${escapeHtml(label)}">
          ${tiles.map((tile) => `<span class="spa-mj-tutorial-tile" data-tile-id="${tile}" title="${escapeHtml(tileName(tile))}">${renderTileSvg(tile, { size: 'mini' })}</span>`).join('')}
        </div>
      `;
    };

    const tutorialCoreHtml = (core) => {
      if (!core || typeof core !== 'object') return '';
      const compare = Array.isArray(core.compare)
        ? core.compare.map((c) => `
            <span class="spa-mj-tutorial-compare ${c.tone ? `spa-mj-tutorial-compare-${escapeHtml(c.tone)}` : ''}">
              <span class="spa-mj-tutorial-compare-label">${escapeHtml(c.label || '')}</span>
              <span class="spa-mj-tutorial-compare-value">${escapeHtml(c.value || '')}</span>
            </span>
          `).join('')
        : '';
      return `
        <section class="spa-mj-guide-box spa-mj-tutorial-core" data-role="tutorial-core">
          <div class="spa-mj-guide-sec-title">${escapeHtml(core.title || '一图流核心差异')}</div>
          <div class="spa-mj-tutorial-gate">${escapeHtml(core.text || '')}</div>
          ${compare ? `<div class="spa-mj-tutorial-compares">${compare}</div>` : ''}
          ${tutorialTilesHtml(core.tiles, core.title || '牌例')}
        </section>
      `;
    };

    const tutorialStepsHtml = (steps) => {
      if (!Array.isArray(steps) || steps.length === 0) return '';
      return `
        <section class="spa-mj-guide-box" data-role="tutorial-steps">
          <div class="spa-mj-guide-sec-title">${steps.length} 步上手</div>
          <div class="spa-mj-tutorial-steps">
            ${steps.map((step) => `
              <div class="spa-mj-tutorial-step" data-tutorial-step>
                <span class="spa-mj-tutorial-step-n">${escapeHtml(step.n || '·')}</span>
                <div class="spa-mj-tutorial-step-main">
                  <strong>${escapeHtml(step.title || '')}</strong>
                  <span>${escapeHtml(step.text || '')}</span>
                  ${step.note ? `<span class="spa-muted">${escapeHtml(step.note)}</span>` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        </section>
      `;
    };

    const tutorialFormulasHtml = (formulas) => {
      if (!Array.isArray(formulas) || formulas.length === 0) return '';
      const formulasTitle = tutorial?.formulasTitle || (
        isGuobiao
          ? `${formulas.length} 套最无脑的 8 番公式`
          : isSichuan
            ? `${formulas.length} 套川麻常用高番套路`
            : isRiichi
              ? `${formulas.length} 套日麻新手速成役种`
              : `${formulas.length} 套实用胡牌套路`
      );
      return `
        <section class="spa-mj-guide-box" data-role="tutorial-formulas">
          <div class="spa-mj-guide-sec-title">${escapeHtml(formulasTitle)}</div>
          <div class="spa-mj-tutorial-formulas">
            ${formulas.map((f, idx) => `
              <article class="spa-mj-tutorial-formula" data-tutorial-formula="${idx + 1}">
                <div class="spa-mj-tutorial-formula-head">
                  <span class="spa-mj-tutorial-tag">${escapeHtml(f.tag || '')}</span>
                  <strong>${escapeHtml(f.title || '')}</strong>
                </div>
                <div class="spa-mj-tutorial-formula-line">${escapeHtml(f.formula || '')}</div>
                <div class="spa-mj-tutorial-body">${escapeHtml(f.body || '')}</div>
                ${tutorialTilesHtml(f.tiles, f.title || '牌例')}
                ${f.note ? `<div class="spa-mj-tutorial-note">${escapeHtml(f.note)}</div>` : ''}
              </article>
            `).join('')}
          </div>
        </section>
      `;
    };

    const tutorialPitfallsHtml = (pitfalls) => {
      if (!Array.isArray(pitfalls) || pitfalls.length === 0) return '';
      return `
        <section class="spa-mj-guide-box spa-mj-tutorial-pitfalls" data-role="tutorial-pitfalls">
          <div class="spa-mj-guide-sec-title">避坑 ${pitfalls.length} 条</div>
          <div class="spa-mj-tutorial-pitfall-list">
            ${pitfalls.map((p) => `
              <div class="spa-mj-tutorial-pitfall" data-tutorial-pitfall>
                <span class="spa-mj-tutorial-pitfall-n">${escapeHtml(p.n || '!')}</span>
                <span>${escapeHtml(p.text || '')}</span>
              </div>
            `).join('')}
          </div>
        </section>
      `;
    };

    const patternsTabHtml = `
      <div class="spa-mj-guide-box">
        <div class="spa-mj-guide-sec-title">${isGuobiao ? '国标算分公式（底分 8）' : isSichuan ? '川麻算分公式（5番封顶 32 分）' : isRiichi ? '日麻番符算分（1番起胡）' : `算分公式（单家封顶 ${scoreCap} 分）`}</div>
        <div class="spa-mj-guide-formula">${escapeHtml(formula)}</div>
        <div class="spa-mj-guide-pills">
          ${multipliers.map((m) => `<span class="spa-mj-fan-pill spa-mj-fan-mult">${escapeHtml(m)}</span>`).join('')}
        </div>
      </div>
      <div class="spa-mj-guide-box">
        <div class="spa-mj-guide-sec-title">独立加分项（计入小计）</div>
        <div class="spa-mj-guide-extras">
          ${extras.map((e) => `<span>${escapeHtml(e)}</span>`).join('')}
        </div>
      </div>
      <div class="spa-mj-guide-box">
        <div class="spa-mj-guide-sec-title">${isGuobiao
          ? `国标番种表（共 ${patterns.length} 种 · 8番起胡 · 花牌仅计支付）`
          : isRiichi
            ? `日麻役种速查表（共 ${patterns.length} 种 · 1番起胡 · 宝牌只加番不算役）`
            : `基础牌型（共 ${patterns.length} 种 · 同类消重后求和，不同维大牌可叠加）`}</div>
        <div class="spa-mj-guide-list ${isGuobiao ? 'spa-mj-guide-list-grouped' : ''}">${patternRows}</div>
      </div>
      <div class="spa-mj-guide-box spa-mj-guide-box-preset">
        <div class="spa-mj-guide-sec-title">当前玩法</div>
        <div class="spa-mj-guide-extras">
          <span>${escapeHtml(preset?.name || '大众麻将')} · ${escapeHtml(preset?.subtitle || '')}</span>
        </div>
      </div>
    `;

    const tutorialTabHtml = tutorial
      ? `
        <div class="spa-mj-tutorial-lead">${escapeHtml(tutorial.lead || '')}</div>
        ${tutorialCoreHtml(tutorial.core)}
        ${tutorialStepsHtml(tutorial.steps)}
        ${tutorialFormulasHtml(tutorial.formulas)}
        ${tutorialPitfallsHtml(tutorial.pitfalls)}
      `
      : `
        <div class="spa-mj-guide-box">
          <div class="spa-mj-guide-sec-title">教程准备中</div>
          <div class="spa-muted">该玩法的新手教程还未配置，先看「番型速查」。</div>
        </div>
      `;

    return `
      <div class="spa-mj-guide-overlay" data-role="pattern-guide" role="dialog" aria-modal="true" aria-label="${activeTab === 'tutorial' ? '麻将新手教程' : '麻将番型速查表'}" tabindex="-1">
        <div class="spa-mj-guide-sheet">
          <div class="spa-mj-guide-head">
            <strong>${escapeHtml(headTitle)}</strong>
            <button type="button" class="spa-icon-btn" data-act="close-guide" aria-label="关闭番型表">${iconSvg('close', { size: 16, strokeWidth: 2 })}</button>
          </div>
          <div class="spa-mj-guide-tabs" role="tablist" aria-label="番型速查与新手教程">
            <button type="button" role="tab" class="spa-mj-guide-tab ${activeTab === 'patterns' ? 'spa-mj-guide-tab-on' : ''}" data-act="switch-guide-tab" data-guide-tab="patterns" data-tab="patterns" aria-selected="${activeTab === 'patterns' ? 'true' : 'false'}">番型速查</button>
            <button type="button" role="tab" class="spa-mj-guide-tab ${activeTab === 'tutorial' ? 'spa-mj-guide-tab-on' : ''}" data-act="switch-guide-tab" data-guide-tab="tutorial" data-tab="tutorial" aria-selected="${activeTab === 'tutorial' ? 'true' : 'false'}">新手教程</button>
          </div>
          <div class="spa-mj-guide-body" data-guide-tab-body="${activeTab}">
            ${activeTab === 'tutorial' ? tutorialTabHtml : patternsTabHtml}
          </div>
          <div class="spa-mj-guide-foot">
            <button type="button" class="spa-btn spa-btn-sm" data-act="reopen-onboarding">重新显示新手引导</button>
            <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-act="close-guide">关闭</button>
          </div>
        </div>
      </div>
    `;
  }

  function sichuanEventLabel(kind) {
    if (kind === 'self_draw') return '自摸';
    if (kind === 'rob_gang') return '抢杠胡';
    if (kind === 'multi_win') return '一炮多响';
    return '点炮胡';
  }

  function renderSichuanWinsHtml(st) {
    const wins = Array.isArray(st.wins) ? st.wins : [];
    if (wins.length === 0) {
      return '<div class="spa-muted spa-mj-settle-empty">本局无人胡牌，血战/血流直接进入流局查花猪与查叫。</div>';
    }
    return `
      <div class="spa-mj-sichuan-wins" data-role="sichuan-wins">
        <div class="spa-mj-sichuan-block-title">胡牌事件（${wins.length} 次）</div>
        ${wins.map((w) => {
          const bd = w.breakdown;
          const handHtml = (w.hand || []).map((t) => renderTileSvg(t, { size: 'mini' })).join('');
          const meldsHtml = (w.melds || []).map((m) => renderMeldGroupHtml(m, { hideConcealed: false })).join('');
          const tags = [
            ...(bd.patterns || []).map((p) => {
              const pts = `${p.base}番${p.count > 1 ? `×${p.count}` : ''}`;
              return renderFanPillBtn({ id: p.id || '', name: p.name, label: `${p.name} ${pts}`, pts, cls: 'spa-mj-fan-base' });
            }),
            ...(bd.extras || []).map((e) => {
              const pts = `+${e.points}番`;
              return renderFanPillBtn({ id: e.id || '', name: e.name, label: `${e.name} +${e.points}`, pts });
            }),
          ];
          return `
            <div class="spa-mj-settle-winner spa-mj-sichuan-win" data-sichuan-win-seat="${w.seat}" data-sichuan-win-kind="${w.kind}">
              <div class="spa-mj-settle-whead">
                <strong><span class="spa-mj-dot spa-mj-seat-${w.seat}"></span> ${SEAT_NAMES[w.seat]} ${sichuanEventLabel(w.kind)}</strong>
                <span class="spa-mj-delta-pos">+${w.totalWon}分</span>
              </div>
              <div class="spa-mj-sichuan-win-meta">${w.loserSeat !== null ? `放炮/被抢：${SEAT_NAMES[w.loserSeat]} · ` : ''}和牌 ${tileName(w.winTile)} · ${bd.fan}番（封顶5）</div>
              <div class="spa-mj-settle-tiles">
                ${meldsHtml ? `<span class="spa-mj-settle-melds">${meldsHtml}</span>` : ''}
                <span class="spa-mj-settle-hand">${handHtml}</span>
              </div>
              <div class="spa-mj-fan-list">${tags.join('')}</div>
              <div class="spa-muted spa-mj-settle-formula">总番 ${bd.fan} → ${bd.singlePayment} 分${w.type === 'self_draw' ? '（自摸，其余未退家各付）' : '（点炮者付）'}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderSichuanWindRainHtml(st) {
    const logs = Array.isArray(st.windRainLogs) ? st.windRainLogs : [];
    const label = { ming_gang: '直杠', bu_gang: '补杠', an_gang: '暗杠（下雨）' };
    if (logs.length === 0) {
      return `
        <div class="spa-mj-sichuan-wind-rain" data-role="sichuan-wind-rain">
          <div class="spa-mj-sichuan-block-title">刮风下雨（0 笔）</div>
          <div class="spa-muted">本局无杠分。</div>
        </div>
      `;
    }
    return `
      <div class="spa-mj-sichuan-wind-rain" data-role="sichuan-wind-rain">
        <div class="spa-mj-sichuan-block-title">刮风下雨（${logs.length} 笔）</div>
        ${logs.map((log) => `
          <div class="spa-mj-sichuan-log">
            <div class="spa-mj-sichuan-log-head">
              <span><span class="spa-mj-dot spa-mj-seat-${log.seat}"></span>${SEAT_NAMES[log.seat]} ${label[log.type] || log.type} ${tileName(log.tile)}</span>
              <strong>${log.transfers.reduce((n, t) => n + t.amount, 0)}分</strong>
            </div>
            <div class="spa-mj-sichuan-log-flows">
              ${log.transfers.map((t) => `<span>${SEAT_NAMES[t.from]} → ${SEAT_NAMES[t.to]} ${t.amount}分</span>`).join('')}
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderSichuanAuditHtml(st) {
    const audit = st.audit;
    if (!audit || (st.reason && st.reason !== 'wall_exhausted')) return '';
    const flowerPigs = Array.isArray(audit.flowerPigs) ? audit.flowerPigs : [];
    const tenpai = Array.isArray(audit.tenpai) ? audit.tenpai : [];
    const notTenpai = Array.isArray(audit.notTenpai) ? audit.notTenpai : [];
    const huazhuTransfers = (audit.transfers || []).filter((t) => t.kind === 'huazhu');
    const chajiaoTransfers = (audit.transfers || []).filter((t) => t.kind === 'chajiao');
    return `
      <div class="spa-mj-sichuan-audit" data-role="sichuan-audit">
        <div class="spa-mj-sichuan-block-title">流局查花猪 &amp; 查叫</div>
        <div class="spa-mj-sichuan-audit-row" data-role="sichuan-huazhu">
          <span class="spa-mj-sichuan-audit-tag">查花猪</span>
          <span>${flowerPigs.length ? flowerPigs.map((s) => `${SEAT_NAMES[s]}（缺门未清）`).join('、') : '无花猪'}</span>
        </div>
        ${huazhuTransfers.length ? `<div class="spa-mj-sichuan-log-flows">${huazhuTransfers.map((t) => `<span>${SEAT_NAMES[t.from]} → ${SEAT_NAMES[t.to]} 16分</span>`).join('')}</div>` : ''}
        <div class="spa-mj-sichuan-audit-row" data-role="sichuan-chajiao">
          <span class="spa-mj-sichuan-audit-tag">查叫</span>
          <span>${tenpai.length ? tenpai.map((r) => `${SEAT_NAMES[r.seat]} 听${r.waits.length}口·最大${r.maxFan}番/${r.maxPayment}分`).join('；') : '无人听牌'}</span>
        </div>
        ${notTenpai.length ? `<div class="spa-mj-sichuan-audit-row"><span class="spa-mj-sichuan-audit-tag">未听</span><span>${notTenpai.map((s) => SEAT_NAMES[s]).join('、')}</span></div>` : ''}
        ${chajiaoTransfers.length ? `<div class="spa-mj-sichuan-log-flows">${chajiaoTransfers.map((t) => `<span>${SEAT_NAMES[t.from]} → ${SEAT_NAMES[t.to]} ${t.amount}分</span>`).join('')}</div>` : ''}
      </div>
    `;
  }

  function renderSichuanTransfersHtml(st) {
    const transfers = Array.isArray(st.transfers) ? st.transfers : [];
    if (transfers.length === 0) return '';
    return `
      <div class="spa-mj-settle-transfers" data-role="settlement-transfers">
        <div class="spa-mj-transfer-head">本局全部流水（${transfers.length} 笔 · 严格零和）</div>
        ${transfers.map((tr) => `
          <div class="spa-mj-transfer-row">
            <span class="spa-mj-transfer-parties">
              <span class="spa-mj-dot spa-mj-seat-${tr.from}"></span>${SEAT_NAMES[tr.from]}
              <span class="spa-muted">→</span>
              <span class="spa-mj-dot spa-mj-seat-${tr.to}"></span>${SEAT_NAMES[tr.to]}
            </span>
            <span class="spa-mj-transfer-tags"><span class="spa-mj-transfer-tag">${tr.kind === 'wind_rain' ? '刮风下雨' : tr.kind === 'huazhu' ? '花猪' : tr.kind === 'chajiao' ? '查叫' : '胡牌'}</span></span>
            <strong class="spa-mj-transfer-amt">${tr.amount}分</strong>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderRiichiSettlementHtml(st) {
    if (!st || st.variant !== 'riichi') return '';
    const winners = Array.isArray(st.winners) ? st.winners : [];
    const doraWinners = winners.filter((w) => w.breakdown?.doraIndicators?.length);
    const draws = st.riichiDraw;
    const pot = st.potPaid || 0;
    const notenPenalty = Array.isArray(st.transfers)
      ? st.transfers.reduce((sum, tr) => sum + (Number(tr?.amount) || 0), 0)
      : 0;
    const penaltyLabel = notenPenalty > 0 ? `罚符合计 ${notenPenalty} 点` : '无罚符';
    return `
      <div class="spa-mj-riichi-audit" data-role="riichi-audit">
        <div class="spa-mj-sichuan-block-title">日麻番符 / 供托</div>
        <div class="spa-mj-riichi-audit-row">
          <span class="spa-mj-sichuan-audit-tag">供托</span>
          <span>${pot > 0 ? `${SEAT_NAMES[st.potSeat ?? st.winners?.[0]?.seat ?? 0]} 收走 ${pot} 点立直棒` : '本局无立直供托'}</span>
        </div>
        ${doraWinners.map((w) => `
          <div class="spa-mj-riichi-audit-row" data-role="riichi-dora-audit">
            <span class="spa-mj-sichuan-audit-tag">宝牌</span>
            <span class="spa-mj-riichi-dora-list">
              ${(w.breakdown.doraIndicators || []).map((t) => `<span class="spa-mj-riichi-dora-item" title="表宝牌指示牌 ${tileName(t)}">${renderTileSvg(t, { size: 'mini' })}</span>`).join('')}
              ${(w.breakdown.uraIndicators || []).length ? `<span class="spa-muted">里宝 ${(w.breakdown.uraIndicators || []).map((t) => tileName(t)).join('、')}</span>` : ''}
            </span>
          </div>
        `).join('')}
        ${draws ? `
          <div class="spa-mj-riichi-audit-row">
            <span class="spa-mj-sichuan-audit-tag">荒牌</span>
            <span>听牌 ${draws.tenpai.map((r) => SEAT_NAMES[r.seat]).join('、') || '无'}；不听 ${draws.noten.map((s) => SEAT_NAMES[s]).join('、') || '无'} · ${penaltyLabel}</span>
          </div>
          ${st.riichiSticks > 0 ? `
          <div class="spa-mj-riichi-audit-row" data-role="riichi-draw-sticks">
            <span class="spa-mj-sichuan-audit-tag">立直棒</span>
            <span>当前场上留存立直棒 ${st.riichiSticks} 根（${st.riichiSticks * 1000} 点，延至下局）</span>
          </div>
          ` : ''}
        ` : ''}
        <div class="spa-mj-riichi-audit-row">
          <span class="spa-mj-sichuan-audit-tag">本场</span>
          <span>${st.honba || 0} 本场（流局也 +1）</span>
        </div>
      </div>
    `;
  }

  function renderRevealHandsHtml(state, st) {
    const finalHands = Array.isArray(st.finalHands) ? st.finalHands : null;
    const waitSet = new Set(Array.isArray(st.playerWaits) ? st.playerWaits : []);
    const bySeat = new Map();
    if (finalHands) {
      for (const entry of finalHands) {
        if (entry && Number.isInteger(entry.seat)) bySeat.set(entry.seat, entry);
      }
    }
    const rowsHtml = [3, 2, 1]
      .map((seat) => {
        const entry = bySeat.get(seat) || {
          seat,
          hand: state.hands?.[seat] || [],
          melds: state.melds?.[seat] || [],
        };
        const hand = Array.isArray(entry.hand) ? entry.hand : [];
        const melds = Array.isArray(entry.melds) ? entry.melds : [];
        const meldsHtml = melds
          .map((m) => renderMeldGroupHtml(m, { hideConcealed: false }))
          .join('');
        const handHtml = hand
          .map((t) => {
            const isBlocked = waitSet.has(t);
            return `<span class="spa-mj-reveal-tile${isBlocked ? ' spa-mj-tile-blocked' : ''}" data-tile-id="${t}">${renderTileSvg(t, { size: 'mini' })}${isBlocked ? '<span class="spa-mj-tile-blocked-badge">听</span>' : ''}</span>`;
          })
          .join('');
        return `
          <div class="spa-mj-reveal-row" data-reveal-seat="${seat}">
            <div class="spa-mj-reveal-head">
              <span class="spa-mj-reveal-seat"><span class="spa-mj-dot spa-mj-seat-${seat}"></span> ${SEAT_NAMES[seat]}</span>
            </div>
            <div class="spa-mj-reveal-tiles">
              ${meldsHtml ? `<span class="spa-mj-settle-melds">${meldsHtml}</span>` : ''}
              <span class="spa-mj-reveal-hand">${handHtml}</span>
            </div>
          </div>
        `;
      })
      .join('');
    return `
      <div class="spa-mj-reveal-hands" data-role="reveal-hands">
        <div class="spa-mj-reveal-title">全场最终手牌揭秘</div>
        ${rowsHtml}
      </div>
    `;
  }

  function renderSettlementCard() {
    const state = bridge.getState();
    const ui = bridge.getUi();
    const st = state.lastSettlement;
    if (!st) return '';

    const finished = Boolean(state.matchProgress?.finished);
    const winnerBySeat = new Map(st.winners.map((w) => [w.seat, w]));
    const dealerRel = st.nextDealer === st.dealer ? '连庄' : '轮庄';
    const isSichuan = bridge.getPreset()?.id === 'sichuan'
      || st.kind === 'sichuan_win'
      || st.kind === 'sichuan_draw'
      || Array.isArray(st.wins);
    const isRiichi = bridge.getPreset()?.id === 'riichi' || st.variant === 'riichi';
    const lastSichuanWin = Array.isArray(st.wins) && st.wins.length ? st.wins[st.wins.length - 1] : null;
    const isRobGang = st.kind === 'rob_gang' || Boolean(lastSichuanWin?.isRobGang);

    const winnersHtml = isSichuan
      ? renderSichuanWinsHtml(st)
      : st.winners.length
        ? st.winners
            .map((w) => {
              const bd = w.breakdown;
              const handHtml = w.hand.map((t) => renderTileSvg(t, { size: 'mini' })).join('');
              const meldsHtml = w.melds
                .map((m) => renderMeldGroupHtml(m, { hideConcealed: false }))
                .join('');
              const isGb = bridge.getPreset()?.id === 'guobiao' || bd.presetId === 'guobiao';
              const unit = isGb || isRiichi ? '番' : '分';
              const tags = [
                ...bd.patterns.map((p) => {
                  const ptsText = `${p.base}${p.count > 1 ? `×${p.count}` : ''}`;
                  return renderFanPillBtn({ id: p.id || '', name: p.name, label: `${p.name} ${ptsText}`, pts: `${ptsText}${unit}`, cls: 'spa-mj-fan-base' });
                }),
                ...bd.extras.map((e) => renderFanPillBtn({ id: e.id || '', name: e.name, label: `${e.name} +${e.points}`, pts: `+${e.points}${unit}` })),
              ];
              if (!isGb && !isRiichi) {
                if (bd.isMenQing && bd.isSelfDraw) {
                  tags.push(renderFanPillBtn({ id: 'mult_menqing_zimo', name: '门清自摸', label: '门清自摸 ×4', pts: '×4', cls: 'spa-mj-fan-mult' }));
                } else if (bd.isMenQing) {
                  tags.push(renderFanPillBtn({ id: 'mult_menqing', name: '门清', label: '门清 ×2', pts: '×2', cls: 'spa-mj-fan-mult' }));
                } else if (bd.isSelfDraw) {
                  tags.push(renderFanPillBtn({ id: 'mult_zimo', name: '自摸', label: '自摸 ×2', pts: '×2', cls: 'spa-mj-fan-mult' }));
                }
              }
              const dealerTag = w.seat === st.dealer ? '<span class="spa-mj-wind spa-mj-dealer">庄</span>' : '';
              return `
                <div class="spa-mj-settle-winner">
                  <div class="spa-mj-settle-whead">
                    <strong><span class="spa-mj-dot spa-mj-seat-${w.seat}"></span> ${SEAT_NAMES[w.seat]} 胡牌 ${dealerTag}</strong>
                    <span class="spa-mj-delta-pos">+${w.totalWon}分</span>
                  </div>
                  <div class="spa-mj-settle-tiles">
                    ${meldsHtml ? `<span class="spa-mj-settle-melds">${meldsHtml}</span>` : ''}
                    <span class="spa-mj-settle-hand">${handHtml}</span>
                  </div>
                  <div class="spa-mj-fan-list">${tags.join('')}</div>
                  <div class="spa-muted spa-mj-settle-formula">${formatWinnerFormula(st, w, bridge.getPreset())}</div>
                </div>
              `;
            })
            .join('')
        : isRiichi
          ? '<div class="spa-muted" style="text-align:center;padding:6px 0;">荒牌流局，按听牌/不听结算罚符（' + (st.nextDealer === st.dealer ? '原庄家连庄' : '庄家轮换') + '）。</div>'
          : '<div class="spa-muted" style="text-align:center;padding:6px 0;">无人胡牌，本局不计分，原庄家连庄。</div>';

    const transfersHtml = isSichuan
      ? renderSichuanTransfersHtml(st)
      : st.transfers.length
        ? `
          <div class="spa-mj-settle-transfers" data-role="settlement-transfers">
            <div class="spa-mj-transfer-head">转账流水（${st.transfers.length} 笔）</div>
            ${st.transfers
              .map((tr) => {
                const involvesDealer = tr.from === st.dealer || tr.to === st.dealer;
                const w = winnerBySeat.get(tr.to);
                const isGb = bridge.getPreset()?.id === 'guobiao' || w?.breakdown?.presetId === 'guobiao';
                const rawAmount = w
                  ? w.breakdown.subtotal * w.breakdown.multiplier + (involvesDealer ? 1 : 0)
                  : tr.amount;
                const isCapped = rawAmount > SCORE_CAP;
                const fromDealer = tr.from === st.dealer ? '(庄)' : '';
                const toDealer = tr.to === st.dealer ? '(庄)' : '';
                const tags = isGb
                  ? [
                      tr.from === st.loserSeat
                        ? '<span class="spa-mj-transfer-tag">点炮：番+底</span>'
                        : '<span class="spa-mj-transfer-tag">底分8</span>',
                    ].join('')
                  : isRiichi
                    ? '<span class="spa-mj-transfer-tag">番符支付</span>'
                    : [
                        involvesDealer ? '<span class="spa-mj-transfer-tag">含庄+1</span>' : '',
                        isCapped ? `<span class="spa-mj-transfer-tag spa-mj-transfer-tag-cap">封顶${SCORE_CAP}</span>` : '',
                      ]
                        .filter(Boolean)
                        .join('');
                return `
                  <div class="spa-mj-transfer-row">
                    <span class="spa-mj-transfer-parties">
                      <span class="spa-mj-dot spa-mj-seat-${tr.from}"></span>${SEAT_NAMES[tr.from]}${fromDealer}
                      <span class="spa-muted">→</span>
                      <span class="spa-mj-dot spa-mj-seat-${tr.to}"></span>${SEAT_NAMES[tr.to]}${toDealer}
                    </span>
                    <span class="spa-mj-transfer-tags">${tags}</span>
                    <strong class="spa-mj-transfer-amt">${tr.amount}分</strong>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
        : '';

    const scoresHtml = [0, 1, 2, 3]
      .map((s) => {
        const d = st.scoreDeltas[s];
        const cls = d > 0 ? 'spa-mj-delta-pos' : d < 0 ? 'spa-mj-delta-neg' : 'spa-muted';
        const deltaStr = d > 0 ? `+${d}` : String(d);
        const nextTag =
          !finished && st.nextDealer === s ? '<span class="spa-mj-wind spa-mj-dealer">下局庄</span>' : '';
        return `
          <div class="spa-mj-settle-row">
            <span><span class="spa-mj-dot spa-mj-seat-${s}"></span> ${SEAT_NAMES[s]} ${nextTag}</span>
            <span class="${cls}">${deltaStr}</span>
            <strong>${st.scoresAfter[s]}分</strong>
          </div>
        `;
      })
      .join('');

    const totalMelds = state.melds.reduce((sum, list) => sum + list.length, 0);
    const riverStat =
      st.robbedTile !== null
        ? `牌河 ${state.discards.length}张（+抢杠1张）`
        : `牌河 ${state.discards.length}张`;
    const statsHtml = `
      <div class="spa-mj-settle-stats" data-role="settlement-stats">
        <div class="spa-mj-settle-stat-row">
          <span>本局</span>
          <span>余墙 ${state.wall.length}张 · ${riverStat} · 副露 ${totalMelds}组</span>
        </div>
        <div class="spa-mj-settle-stat-row">
          <span>累计</span>
          <span>已打 ${state.stats.played}局 · 你胜 ${state.stats.playerWins} · 自摸 ${state.stats.selfDraws} · 多响 ${state.stats.multiWins} · 流局 ${state.stats.draws}</span>
        </div>
      </div>
    `;

    const formatLabel = match.getMatchFormatLabel(state.matchFormat);
    const restartLabel = match.getMatchRestartLabel(state.matchFormat);
    const isBust = finished && state.matchProgress?.finishReason === 'bust';
    const settleTitle = finished
      ? `${iconSvg('trophy', { size: 16, strokeWidth: 2 })} ${isBust ? '击飞终局' : `${formatLabel}终局`}`
      : formatSettlementTitle(st.kind);
    const subline = finished
      ? `${isBust ? `${formatLabel}触发负分击飞` : `${formatLabel}已结束`} · 按累计筹码结算终局总榜`
      : isSichuan
        ? `第 ${st.roundNo} 局 · ${st.variant === 'xuezhou' ? '血流成河' : '血战到底'} · 原庄：${SEAT_NAMES[st.dealer]} → 下局庄：${SEAT_NAMES[st.nextDealer]}（${st.firstWinner !== null && st.firstWinner !== undefined ? '首胡者坐庄' : '无人胡牌·原庄连庄'}）`
        : isRiichi
          ? `第 ${st.roundNo} 局 · 日麻 · 原庄：${SEAT_NAMES[st.dealer]} → 下局庄：${SEAT_NAMES[st.nextDealer]}（${st.kind === 'draw' ? (st.riichiDraw?.tenpai?.some((r) => r.seat === st.dealer) ? '庄家听牌连庄' : '庄家不听轮庄') : dealerRel}）`
          : `第 ${st.roundNo} 局 · 原庄：${SEAT_NAMES[st.dealer]} → 下局庄：${SEAT_NAMES[st.nextDealer]}（${dealerRel}）`;
    const actions = finished
      ? `
        <button type="button" class="spa-btn spa-btn-primary" data-act="restart-match-format">${restartLabel}</button>
        <button type="button" class="spa-btn" data-act="open-mode-modal">切换玩法/局制</button>
      `
      : `
        <button type="button" class="spa-btn spa-btn-primary" data-act="next-round">下一局</button>
        <button type="button" class="spa-btn" data-act="reset-match">${ui.resetArmed ? '再点确认重置' : '重置战绩'}</button>
      `;

    const favPayload = ui.favHighlightPayload || null;
    const favSaved = Boolean(ui.favHighlightSaved);
    const starSvg = favSaved
      ? '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>'
      : '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
    const favStarBtnHtml = favPayload
      ? `<button type="button" class="spa-mj-star-btn ${favSaved ? 'is-saved' : ''}" data-act="toggle-fav-win" aria-pressed="${favSaved ? 'true' : 'false'}" title="${favSaved ? '已收藏，点此取消' : '手动收藏这把到战绩馆'}">${starSvg}<span>${favSaved ? '已收藏' : '收藏这把'}</span></button>`
      : '';
    const favPromptHtml = favPayload && favPayload.isBigWin && !favSaved && !ui.favPromptDismissed
      ? `
        <div class="spa-mj-fav-prompt" data-role="bigwin-fav-prompt">
          <span class="spa-mj-fav-prompt-txt">达成 <strong>大胡门槛（≥${Number(favPayload.threshold) || 12}番）</strong>，要不要收藏进纪念册？</span>
          <div class="spa-mj-fav-prompt-acts">
            <button type="button" class="spa-mj-fav-prompt-btn is-primary" data-act="toggle-fav-win" data-force-save="1">★ 收藏</button>
            <button type="button" class="spa-mj-fav-prompt-btn" data-act="dismiss-fav-prompt">暂不</button>
          </div>
        </div>
      `
      : '';

    const fanExplainInfo = ui.fanExplain ? resolveFanExplain(bridge.getPreset(), ui.fanExplain) : null;
    const fanExplainHtml = fanExplainInfo
      ? `
        <div class="spa-mj-fan-explain-mask" data-role="fan-explain-mask">
          <div class="spa-mj-fan-explain-card" role="dialog" aria-label="${escapeHtml(fanExplainInfo.name)}番种说明" data-role="fan-explain-card">
            <div class="spa-mj-fan-explain-head">
              <strong class="spa-mj-fan-explain-name">${escapeHtml(fanExplainInfo.name)}</strong>
              ${fanExplainInfo.pts ? `<span class="spa-mj-fan-pill spa-mj-fan-base">${escapeHtml(fanExplainInfo.pts)}</span>` : ''}
            </div>
            <div class="spa-mj-fan-explain-desc">${escapeHtml(fanExplainInfo.description)}</div>
            ${fanExplainInfo.supersedesNote ? `<div class="spa-muted spa-mj-fan-explain-sup">${escapeHtml(fanExplainInfo.supersedesNote)}</div>` : ''}
            <button type="button" class="spa-btn spa-btn-primary spa-mj-fan-explain-close" data-act="close-fan-explain">知道了</button>
          </div>
        </div>
      `
      : '';

    return `
      <div class="spa-card spa-mj-settlement" data-role="settlement">
        <div class="spa-mj-settle-head-bar">
          <div class="spa-mj-settle-title">${settleTitle}</div>
          ${favStarBtnHtml}
        </div>
        <div class="spa-mj-settle-sub">${subline}</div>
        ${favPromptHtml}
        ${st.winTile !== null ? `<div class="spa-mj-settle-wintile">和牌：${renderTileSvg(st.winTile, { size: 'mini' })} <span>${tileName(st.winTile)}</span>${st.loserSeat !== null ? `（${SEAT_NAMES[st.loserSeat]}${isRobGang ? '被抢杠' : '点炮'}）` : ''}</div>` : ''}
        ${finished ? renderMatchRankings(state) : ''}
        ${winnersHtml}
        ${isRiichi ? renderRiichiSettlementHtml(st) : ''}
        ${isSichuan ? renderSichuanWindRainHtml(st) : ''}
        ${isSichuan ? renderSichuanAuditHtml(st) : ''}
        ${transfersHtml}
        <div class="spa-mj-settle-scores">${scoresHtml}</div>
        ${statsHtml}
        ${renderRevealHandsHtml(state, st)}
        <div class="spa-mj-settle-actions">
          ${actions}
          <button type="button" class="spa-btn" data-act="view-board">查看牌桌</button>
        </div>
        ${fanExplainHtml}
      </div>
    `;
  }

  return { renderPatternGuideModal, renderSettlementCard, renderMatchRankings };
}