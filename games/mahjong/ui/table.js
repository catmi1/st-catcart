/**
 * Mahjong table renderer: status bar (with a compact mode capsule), three
 * opponent columns/rivers, player's river, hand, action bar, tenpai bubble.
 *
 * Rendering reads the current state through `bridge` so the controller stays a
 * thin glue layer. Hot-reload: propagate the importer's query string.
 */

const query = new URL(import.meta.url).search;
const { iconSvg } = await import(
  new URL(`../../../shell/icons.js${query}`, import.meta.url).href
);
const { tileName, countsFromTiles } = await import(
  new URL(`../tiles.js${query}`, import.meta.url).href
);
const { isMenQingMelds, getTenpaiWaits, getDiscardTenpaiHints } = await import(
  new URL(`../rules.js${query}`, import.meta.url).href
);
const { createRedactedView, chooseDingqueSuit } = await import(
  new URL(`../ai.js${query}`, import.meta.url).href
);
const { getMahjongAdvice } = await import(
  new URL(`../core/advisor.js${query}`, import.meta.url).href
);
const { renderTileSvg, renderTileBackSvg } = await import(
  new URL(`../svg-tiles.js${query}`, import.meta.url).href
);
const { doraTilesFromIndicators } = await import(
  new URL(`../core/riichi.js${query}`, import.meta.url).href
);

export const SEAT_NAMES = ['你', '右家', '对家', '左家'];
export const WIND_LABELS = ['东', '南', '西', '北'];
export const AI_SPEED_MS = { fast: 200, normal: 440, slow: 820 };
export const AI_SPEED_ORDER = ['fast', 'normal', 'slow'];
export const AI_SPEED_LABELS = { fast: '快', normal: '中', slow: '慢' };
export const DINGQUE_LABELS = ['缺万', '缺条', '缺筒'];
export const MELD_LABELS = {
  chi: '吃',
  pong: '碰',
  ming_gang: '明杠',
  bu_gang: '补杠',
  an_gang: '暗杠',
};

/** Marks the first N occurrences of 5W/5T/5B as red fives for rendering. */
export function makeRedFiveMarker(zone) {
  const remaining = {};
  for (const tile of [4, 13, 22]) remaining[tile] = zone?.[tile] || 0;
  return (tile) => {
    if (!Object.prototype.hasOwnProperty.call(remaining, tile)) return false;
    if (remaining[tile] <= 0) return false;
    remaining[tile] -= 1;
    return true;
  };
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function seatWind(seat, dealer) {
  return WIND_LABELS[(seat - dealer + 4) % 4];
}

export function renderFlowerBadgesHtml(state, seat, preset = null, { compact = false } = {}) {
  const enabled = Boolean(preset?.deck?.withFlowers || preset?.deck?.hasFlowers);
  if (!enabled) return '';
  const flowers = state.flowers?.[seat] || [];
  if (flowers.length === 0) return '';
  const visible = compact ? flowers.slice(0, 2) : flowers;
  const items = visible
    .map(
      (id) =>
        `<span class="spa-mj-flower-badge" title="花牌：${escapeHtml(tileName(id))}"><span class="spa-mj-flower-mark" aria-hidden="true">花</span>${escapeHtml(tileName(id))}</span>`,
    )
    .join('');
  const more = compact && flowers.length > visible.length
    ? `<span class="spa-mj-flower-badge spa-mj-flower-more">+${flowers.length - visible.length}</span>`
    : '';
  const allNames = flowers.map((id) => tileName(id)).join('、');
  return `<span class="spa-mj-flower-strip ${compact ? 'spa-mj-flower-strip-compact' : ''}" data-role="flower-strip" data-seat="${seat}" title="花牌：${escapeHtml(allNames)}" aria-label="${SEAT_NAMES[seat]}花牌">${items}${more}</span>`;
}

export function renderDingqueBadgeHtml(state, seat) {
  const suit = state?.dingqueSuits?.[seat];
  if (!Number.isInteger(suit) || suit < 0 || suit > 2) return '';
  return `<span class="spa-mj-dingque-badge spa-mj-dingque-suit-${suit}" data-role="dingque-badge" data-seat="${seat}" title="${SEAT_NAMES[seat]}定缺：${DINGQUE_LABELS[suit]}">${DINGQUE_LABELS[suit]}</span>`;
}

export function renderWonBadgeHtml(state, seat) {
  if (!state?.wonSeats?.[seat]) return '';
  return `<span class="spa-mj-won-badge" data-role="won-badge" data-seat="${seat}" title="${SEAT_NAMES[seat]}已胡牌">已胡</span>`;
}

function recommendedDingque(state, seat) {
  const rawView = createRedactedView(state, seat);
  return chooseDingqueSuit(rawView);
}

export function getAiDelayMs(speed) {
  return AI_SPEED_MS[speed] ?? AI_SPEED_MS.normal;
}

/**
 * Remaining-wait counter for the player: includes the player's own hand so
 * `余N` reflects what is still unseen to the player.
 */
export function buildPlayerVisibleCounts(state) {
  const view = createRedactedView(state, 0);
  const visible = countsFromTiles(view.hand);
  for (const d of view.discards) {
    visible[d.tile] += 1;
  }
  for (let s = 0; s < 4; s += 1) {
    for (const m of view.melds[s]) {
      if (m.concealed) continue;
      for (const t of m.tiles) visible[t] += 1;
    }
  }
  if (state?.presetId === 'riichi' && Array.isArray(state?.deadWall?.dora)) {
    const revealed = Math.max(0, Math.min(5, state.doraRevealed || 0));
    for (const ind of state.deadWall.dora.slice(0, revealed)) {
      if (Number.isInteger(ind) && ind >= 0 && ind < visible.length) visible[ind] += 1;
    }
  }
  return visible;
}

/**
 * Publicly visible tiles only: all discards + every exposed meld. The player's
 * concealed hand is deliberately excluded so 国标「和绝张」 never counts the
 * player's own three copies as table-visible when scoring a win on the 4th.
 */
export function buildPublicVisibleCounts(state) {
  const visible = countsFromTiles((state.discards || []).map((d) => d.tile));
  for (let s = 0; s < 4; s += 1) {
    for (const m of state.melds?.[s] || []) {
      if (m.type === 'an_gang' || m.concealed) continue;
      for (const t of m.tiles) visible[t] += 1;
    }
  }
  return visible;
}

export function renderMeldGroupHtml(
  meld,
  { hideConcealed = false, redMarker = null, doraSet = null } = {},
) {
  let hasDora = false;
  const tilesHtml = meld.tiles
    .map((tileId, idx) => {
      const isRed = redMarker ? redMarker(tileId) : false;
      const isBack = meld.type === 'an_gang' && (hideConcealed || idx === 0 || idx === 3);
      if (!isBack && doraSet && (doraSet.has(tileId) || isRed)) hasDora = true;
      if (isBack) {
        return renderTileBackSvg({ size: 'meld' });
      }
      return renderTileSvg(tileId, { size: 'meld', red: isRed });
    })
    .join('');
  return `<span class="spa-mj-meld-group${hasDora ? ' spa-mj-meld-dora' : ''}" title="${MELD_LABELS[meld.type] || ''}">${tilesHtml}</span>`;
}

export function formatSettlementTitle(kind, settlement = null) {
  switch (kind) {
    case 'self_draw':
      return '自摸胡牌';
    case 'multi_win':
      return '一炮多响';
    case 'rob_gang':
      return '抢杠胡';
    case 'discard_win':
      return '点炮胡牌';
    case 'draw':
      return '牌墙摸尽 · 荒庄流局';
    case 'sichuan_win':
      return settlement?.variant === 'xuezhou' ? '血流成河收官' : '四川血战收官';
    case 'sichuan_draw':
      return '牌墙摸尽 · 查花猪/查叫';
    default:
      return '本局结算';
  }
}

/**
 * @param {{
 *   getState: () => object,
 *   getUi: () => object,
 *   getPrefs: () => object,
 *   getTurnLegalActions: (state: object) => object[],
 *   getModeLabel: () => string,
 *   isGuideDismissed: () => boolean,
 * }} bridge
 */
export function createTableRenderer(bridge) {
  function currentPreset() {
    return bridge.getPreset ? bridge.getPreset() : null;
  }

  function isRiichiMode() {
    return currentPreset()?.id === 'riichi';
  }

  /** Revealed dora indicators, keeping the strip's legacy "at least one" rule. */
  function riichiDoraIndicators(state) {
    if (!isRiichiMode()) return [];
    const revealed = Math.max(1, Math.min(5, state.doraRevealed || 1));
    return (state.deadWall?.dora || []).slice(0, revealed);
  }

  /**
   * tileId -> number of revealed indicators turning it into dora. Duplicates are
   * preserved so two identical indicators correctly mean 宝×2.
   */
  function riichiDoraCounts(state) {
    const counts = new Map();
    for (const tile of doraTilesFromIndicators(riichiDoraIndicators(state))) {
      counts.set(tile, (counts.get(tile) || 0) + 1);
    }
    return counts;
  }

  function riichiStatusFor(seat = 0) {
    const preset = currentPreset();
    const state = bridge.getState();
    if (!isRiichiMode() || !preset?.scoring?.getRiichiStatus) return null;
    if (state.phase === 'round_over') return null;
    return preset.scoring.getRiichiStatus(state, seat);
  }

  function renderRiichiBadge(state, seat) {
    if (!state.riichiSeats?.[seat]) return '';
    const double = state.doubleRiichiSeats?.[seat] ? '双立直' : '立直';
    return `<span class="spa-mj-riichi-badge" data-role="riichi-badge" data-seat="${seat}" title="${SEAT_NAMES[seat]}已立直">${double}</span>`;
  }

  function renderRiichiDoraStrip(state) {
    if (!isRiichiMode()) return '';
    const indicators = riichiDoraIndicators(state);
    const actualDora = doraTilesFromIndicators(indicators);
    const indicatorsHtml = indicators
      .map((tile) => `<span class="spa-mj-dora-tile" data-tile-id="${tile}" title="宝牌指示牌：${tileName(tile)}">${renderTileSvg(tile, { size: 'mini' })}</span>`)
      .join('');
    const actualNames = actualDora.map((tile) => tileName(tile)).join('、');
    const actualHtml = actualDora
      .map((tile) => `<span class="spa-mj-dora-tile spa-mj-dora-actual-tile" data-tile-id="${tile}" title="真正宝牌：${tileName(tile)}">${renderTileSvg(tile, { size: 'mini' })}</span>`)
      .join('');
    const sticks = state.riichiSticks || 0;
    const honba = state.matchProgress?.honba || 0;
    return `
      <div class="spa-mj-riichi-strip" data-role="riichi-strip" aria-label="宝牌指示牌、真正宝牌与供托">
        <span class="spa-mj-riichi-strip-label spa-mj-dora-indicator-label">指示</span>
        <span class="spa-mj-dora-strip" data-role="dora-strip">${indicatorsHtml}</span>
        <span class="spa-mj-dora-arrow" aria-hidden="true">→</span>
        <span class="spa-mj-riichi-strip-label spa-mj-dora-actual-label">宝牌</span>
        <span class="spa-mj-dora-actual" data-role="actual-dora-strip" title="真正宝牌：${escapeHtml(actualNames)}">${actualHtml}</span>
        ${state.redFives?.enabled ? '<span class="spa-mj-red-indicator" title="赤五开启">赤</span>' : ''}
        <span class="spa-mj-riichi-pot" data-role="riichi-pot" title="立直供托 ${sticks} 根">立直棒×${sticks}</span>
        <span class="spa-mj-riichi-honba" data-role="honba">${honba}本场</span>
      </div>
    `;
  }

  /**
   * Riichi status bubble. It is NOT part of the top bar: the caller mounts it
   * inside `.spa-mj-player-head-wrap`, always with a solid surface and a ✕ so
   * the status never blocks 重开/横屏/番型/速/听 again.
   */
  function renderRiichiPopover() {
    const status = riichiStatusFor(0);
    if (!status) return '';
    const closeBtn =
      `<button type="button" class="spa-mj-pop-close" data-act="close-riichi-pop" aria-label="关闭日麻状态提示">${iconSvg('close', { size: 13, strokeWidth: 2.2 })}</button>`;
    if (status.furiten) {
      const types = status.furitenTypes || [];
      const labels = types
        .map((t) => (t === 'discard' ? '舍牌振听' : t === 'temporary' ? '同巡振听' : t === 'riichi' ? '立直振听' : t))
        .join('、');
      return `
        <div class="spa-mj-pop spa-mj-riichi-status-pop spa-mj-furiten-pop" data-role="riichi-furiten">
          <span class="spa-mj-furiten-badge">振听(仅自摸)</span>
          <span class="spa-mj-riichi-status-text">${escapeHtml(labels || '振听')}：不能点炮胡/抢杠胡，只能自摸；宝牌不算役。</span>
          ${closeBtn}
        </div>
      `;
    }
    if (status.canSelfHuNow) {
      return `
        <div class="spa-mj-pop spa-mj-riichi-status-pop spa-mj-noyaku-pop" data-role="riichi-no-yaku">
          <span class="spa-mj-no-yaku-badge">当前可自摸胡</span>
          <span class="spa-mj-riichi-status-text">门清自摸已成役（门前清自摸和 1 番），可直接点「自摸」胡牌；点炮仍需其他真役。</span>
          ${closeBtn}
        </div>
      `;
    }
    if (status.tsumoOnly && status.tenpai) {
      return `
        <div class="spa-mj-pop spa-mj-riichi-status-pop spa-mj-noyaku-pop" data-role="riichi-no-yaku">
          <span class="spa-mj-no-yaku-badge">无役(仅自摸)</span>
          <span class="spa-mj-riichi-status-text">当前听牌不能点炮荣和，但门清自摸有「门前清自摸和」1 番可胡；也可宣言立直或改做断幺九/役牌。</span>
          ${closeBtn}
        </div>
      `;
    }
    if (status.noYaku && status.tenpai) {
      return `
        <div class="spa-mj-pop spa-mj-riichi-status-pop spa-mj-noyaku-pop" data-role="riichi-no-yaku">
          <span class="spa-mj-no-yaku-badge">无役</span>
          <span class="spa-mj-riichi-status-text">这副听牌没有真役，胡牌按钮不会亮！宝牌只加分不算役；改做断幺九/役牌等有役牌型。</span>
          ${closeBtn}
        </div>
      `;
    }
    return '';
  }

  // F2: lightweight memoization. renderRoot() re-runs on every hand selection /
  // popover toggle while the round state is unchanged; the full tenpai scan and
  // the 81-fan diffan probe (20-30ms each) should not repeat for the same state.
  const HINT_CACHE_LIMIT = 8;
  const discardHintCache = new Map();
  const diffanHintCache = new Map();
  const advisorCache = new Map();

  function memoizeHint(cache, key, compute) {
    if (cache.has(key)) return cache.get(key);
    const value = compute();
    cache.set(key, value);
    while (cache.size > HINT_CACHE_LIMIT) cache.delete(cache.keys().next().value);
    return value;
  }

  function hintSignature(preset, state, visibleCounts, extra) {
    const progress = state.matchProgress || {};
    const melds = state.melds?.[0] || [];
    const meldKey = melds.map((m) => `${m.type}:${(m.tiles || []).join(',')}`).join('|');
    return [
      preset?.id || '',
      state.phase,
      state.currentTurn,
      state.dealer,
      progress.windRound ?? 0,
      progress.dealerIndex ?? 0,
      progress.honba ?? 0,
      progress.finished ? 1 : 0,
      state.settings?.showTenpaiHint ? 1 : 0,
      (state.hands?.[0] || []).join(','),
      meldKey,
      (state.flowers?.[0] || []).join(','),
      visibleCounts ? visibleCounts.join(',') : '-',
      extra,
    ].join('~');
  }

  function cachedDiscardTenpaiHints(preset, state, visibleCounts, options, tag) {
    const key = hintSignature(preset, state, visibleCounts, `tenpai:${tag}`);
    return memoizeHint(discardHintCache, key, () =>
      getDiscardTenpaiHints(state.hands[0], state.melds[0], visibleCounts, options),
    );
  }

  function guobiaoWaitMaxFan(preset, state, handTiles, melds, winTile, visibleCounts) {
    const scoreWin = preset?.scoring?.scoreWin;
    if (typeof scoreWin !== 'function') return 0;
    const base = {
      handTiles,
      melds,
      winTile,
      seat: 0,
      dealer: state.dealer,
      matchProgress: state.matchProgress,
      flowers: state.flowers?.[0] || [],
      visibleCounts,
    };
    const selfDraw = scoreWin({ ...base, isSelfDraw: true });
    const discardWin = scoreWin({ ...base, isSelfDraw: false });
    return Math.max(selfDraw?.mainFan || 0, discardWin?.mainFan || 0);
  }

  /**
   * 国标专用「差番」探测：物理结构已听牌，但所有听口主番都 < 8。
   * 只读计算，不改变既有 qualified waits / hints 结果。
   */
  function computeGuobiaoDiffanHint(preset, state, isMyTurn, qualifiedWaitCount, qualifiedDiscardCount, visibleCounts) {
    if (preset?.id !== 'guobiao' || !state.settings.showTenpaiHint || state.phase === 'round_over') {
      return null;
    }
    const key = hintSignature(
      preset,
      state,
      visibleCounts,
      `diffan:${isMyTurn ? 1 : 0}:${qualifiedWaitCount}:${qualifiedDiscardCount}`,
    );
    return memoizeHint(diffanHintCache, key, () =>
      computeGuobiaoDiffanHintUncached(
        preset,
        state,
        isMyTurn,
        qualifiedWaitCount,
        qualifiedDiscardCount,
        visibleCounts,
      ),
    );
  }

  function computeGuobiaoDiffanHintUncached(preset, state, isMyTurn, qualifiedWaitCount, qualifiedDiscardCount, visibleCounts) {
    const hand = state.hands[0];
    const melds = state.melds[0];
    const totalHeld = hand.length + melds.length * 3;

    if (isMyTurn && totalHeld === 14 && qualifiedDiscardCount === 0) {
      const physicalHints = cachedDiscardTenpaiHints(preset, state, visibleCounts, undefined, 'raw');
      if (physicalHints.length === 0) return null;
      const byDiscard = new Map();
      let maxFan = 0;
      for (const hint of physicalHints) {
        const discardIdx = hand.indexOf(hint.discardTile);
        if (discardIdx < 0) continue;
        const nextHand = hand.slice();
        nextHand.splice(discardIdx, 1);
        let fan = 0;
        for (const wait of hint.waits) {
          const trial = [...nextHand, wait.tile];
          fan = Math.max(fan, guobiaoWaitMaxFan(preset, state, trial, melds, wait.tile, visibleCounts));
        }
        byDiscard.set(hint.discardTile, fan);
        maxFan = Math.max(maxFan, fan);
      }
      if (maxFan >= 8) return null;
      return byDiscard.size > 0 ? { kind: 'discard', maxFan, byDiscard } : null;
    }

    if (totalHeld === 13 && qualifiedWaitCount === 0) {
      const physicalWaits = getTenpaiWaits(hand, melds);
      if (physicalWaits.length === 0) return null;
      let maxFan = 0;
      for (const tile of physicalWaits) {
        const trial = [...hand, tile];
        maxFan = Math.max(maxFan, guobiaoWaitMaxFan(preset, state, trial, melds, tile, visibleCounts));
      }
      if (maxFan >= 8) return null;
      return { kind: 'ready', maxFan, waits: physicalWaits };
    }

    return null;
  }

  function getSeatDiscardInfo(seat) {
    return { list: bridge.getState().discards.filter((d) => d.seat === seat) };
  }

  function renderSeatRiverTilesHtml(list, latestSeq, seat, selectedTileId = null, redMarker = null) {
    if (!list.length) {
      return '<span class="spa-mj-col-river-empty">未出</span>';
    }
    return list
      .map((d) => {
        const isLatest = d.seq === latestSeq;
        const isMatch = selectedTileId !== null && d.tile === selectedTileId;
        const isRed = typeof d.red === 'boolean' ? d.red : (redMarker ? redMarker(d.tile) : false);
        return `
            <span class="spa-mj-river-tile ${isLatest ? 'spa-mj-river-latest' : ''} ${isMatch ? 'spa-mj-river-match' : ''}" data-tile-id="${d.tile}" title="${SEAT_NAMES[seat]}：${tileName(d.tile)}${isRed ? '（赤五）' : ''}">
              ${renderTileSvg(d.tile, { size: 'mini', red: isRed })}
            </span>
          `;
      })
      .join('');
  }

  function renderOpponentCard(
    seat,
    {
      showRiver = false,
      reserveMeldSlot = false,
      isPortraitCol = false,
      isLandscapeAcross = false,
      selectedTileId = null,
    } = {},
  ) {
    const state = bridge.getState();
    const isTurn = state.phase === 'playing' && state.currentTurn === seat;
    const isDealer = state.dealer === seat;
    const meldMarker = makeRedFiveMarker(state.redFives?.melds?.[seat]);
    const doraSet = isRiichiMode() ? new Set(riichiDoraCounts(state).keys()) : null;
    const meldsHtml = state.melds[seat]
      .map((m) => renderMeldGroupHtml(m, { hideConcealed: true, redMarker: meldMarker, doraSet }))
      .join('');
    const latestSeq = state.discards.length > 0 ? state.discards[state.discards.length - 1].seq : -1;
    const { list: seatDiscards } = showRiver ? getSeatDiscardInfo(seat) : { list: [] };
    const riverRedMarker = makeRedFiveMarker(state.redFives?.rivers?.[seat]);

    const meldsBlock = reserveMeldSlot
      ? `<div class="spa-mj-opp-melds ${meldsHtml ? '' : 'spa-mj-opp-melds-empty'}">${meldsHtml || '<span class="spa-mj-meld-placeholder">吃碰杠区</span>'}</div>`
      : meldsHtml
        ? `<div class="spa-mj-opp-melds">${meldsHtml}</div>`
        : '';

    if (isLandscapeAcross) {
      return `
          <div class="spa-mj-opp spa-mj-opp-across ${isTurn ? 'spa-mj-opp-active' : ''}">
            <div class="spa-mj-across-bar">
              <div class="spa-mj-opp-head">
                <span class="spa-mj-dot spa-mj-seat-${seat}"></span>
                <span class="spa-mj-opp-name">${SEAT_NAMES[seat]}</span>
                <span class="spa-mj-wind ${isDealer ? 'spa-mj-dealer' : ''}">${isDealer ? '庄·' : ''}${seatWind(seat, state.dealer)}</span>
                ${renderDingqueBadgeHtml(state, seat)}
                ${renderRiichiBadge(state, seat)}
                ${renderWonBadgeHtml(state, seat)}
              </div>
              <div class="spa-mj-opp-meta">
                <span class="spa-mj-score">${state.scores[seat]}分</span>
                ${renderFlowerBadgesHtml(state, seat, currentPreset(), { compact: true })}
              </div>
              ${meldsBlock}
              <span class="spa-mj-across-cnt">${seatDiscards.length}张</span>
            </div>
            <div class="spa-mj-river spa-mj-col-river" aria-label="${SEAT_NAMES[seat]}牌河">
              ${renderSeatRiverTilesHtml(seatDiscards, latestSeq, seat, selectedTileId, riverRedMarker)}
            </div>
          </div>
        `;
    }

    const riverBlock = showRiver
      ? `
          <div class="spa-mj-col-river-head">
            <span>出牌</span>
            <span>${seatDiscards.length}张</span>
          </div>
          <div class="spa-mj-river spa-mj-col-river" aria-label="${SEAT_NAMES[seat]}牌河">
            ${renderSeatRiverTilesHtml(seatDiscards, latestSeq, seat, selectedTileId, riverRedMarker)}
          </div>
        `
      : '';

    return `
        <div class="spa-mj-opp ${isPortraitCol ? 'spa-mj-opp-col' : ''} ${isTurn ? 'spa-mj-opp-active' : ''}">
          <div class="spa-mj-opp-head">
            <span class="spa-mj-dot spa-mj-seat-${seat}"></span>
            <span class="spa-mj-opp-name">${SEAT_NAMES[seat]}</span>
            <span class="spa-mj-wind ${isDealer ? 'spa-mj-dealer' : ''}">${isDealer ? '庄·' : ''}${seatWind(seat, state.dealer)}</span>
            ${renderDingqueBadgeHtml(state, seat)}
            ${renderRiichiBadge(state, seat)}
            ${renderWonBadgeHtml(state, seat)}
          </div>
          <div class="spa-mj-opp-meta">
            <span class="spa-mj-score">${state.scores[seat]}分</span>
            ${renderFlowerBadgesHtml(state, seat, currentPreset(), { compact: true })}
          </div>
          ${meldsBlock}
          ${riverBlock}
        </div>
      `;
  }

  function renderOpponentsColumns(selectedTileId = null) {
    // Visual layout: Left (3) | Across (2) | Right (1)
    return `
        <div class="spa-mj-opponents spa-mj-opponents-cols">
          ${[3, 2, 1]
            .map((seat) =>
              renderOpponentCard(seat, {
                showRiver: true,
                reserveMeldSlot: true,
                isPortraitCol: true,
                selectedTileId,
              }),
            )
            .join('')}
        </div>
      `;
  }

  function renderStatusBarHtml(landscape) {
    const state = bridge.getState();
    const ui = bridge.getUi();
    const canRestart = state.phase !== 'round_over';
    const modeLabel = bridge.getModeLabel();
    const advisorOn = state.settings.showAdvisor !== false;
    const toolBtnsHtml = `
            <button type="button" class="spa-mj-mini-btn ${ui.guideOpen && ui.guideTab === 'tutorial' ? 'spa-mj-mini-btn-on' : ''}" data-act="open-tutorial" data-guide-tab="tutorial" data-tab="tutorial" aria-expanded="${ui.guideOpen && ui.guideTab === 'tutorial' ? 'true' : 'false'}" title="零基础图文新手教程">教程</button>
            <button type="button" class="spa-mj-mini-btn ${ui.guideOpen && ui.guideTab !== 'tutorial' ? 'spa-mj-mini-btn-on' : ''}" data-act="toggle-guide" aria-expanded="${ui.guideOpen && ui.guideTab !== 'tutorial' ? 'true' : 'false'}" title="查看番型与算分规则">番型</button>
            <button type="button" class="spa-mj-mini-btn ${advisorOn ? 'spa-mj-mini-btn-on' : ''}" data-act="toggle-advisor" aria-pressed="${advisorOn ? 'true' : 'false'}" title="开关实时新手打牌参谋">参谋:${advisorOn ? '开' : '关'}</button>
            <button type="button" class="spa-mj-mini-btn ${state.settings.showTenpaiHint ? 'spa-mj-mini-btn-on' : ''}" data-act="toggle-hint" title="开关听牌提示">听:${state.settings.showTenpaiHint ? '开' : '关'}</button>
            <button type="button" class="spa-mj-mini-btn" data-act="cycle-speed" title="切换电脑出牌速度">速:${AI_SPEED_LABELS[state.settings.aiSpeed] || '中'}</button>
    `;
    if (landscape) {
      return `
        <div class="spa-mj-status-bar">
          <div class="spa-mj-status-pills">
            <button type="button" class="spa-mj-mode-pill" data-act="open-mode-modal" data-role="mode-pill" aria-haspopup="dialog" title="切换玩法与局制">${escapeHtml(modeLabel)}</button>
            <span class="spa-mj-chip">第${state.roundNo}局·余<strong>${state.wall.length}</strong></span>
            ${canRestart ? `<button type="button" class="spa-mj-mini-btn ${ui.restartArmed ? 'spa-mj-mini-btn-warn' : ''}" data-act="restart-round" title="重新发本局牌（保留累计积分与战绩）">${ui.restartArmed ? '确认重开?' : '重开'}</button>` : ''}
            ${toolBtnsHtml}
            <button type="button" class="spa-mj-mini-btn spa-mj-mini-btn-on" data-act="toggle-landscape" aria-pressed="true" title="切回竖屏布局">竖屏</button>
          </div>
          <span class="spa-sr-only" data-role="notice" aria-live="polite">${escapeHtml(ui.lastNotice)}</span>
        </div>
      `;
    }
    const moreOpen = Boolean(ui.moreMenuOpen);
    return `
        <div class="spa-mj-status-bar">
          <div class="spa-mj-status-pills">
            <button type="button" class="spa-mj-mode-pill" data-act="open-mode-modal" data-role="mode-pill" aria-haspopup="dialog" title="切换玩法与局制">${escapeHtml(modeLabel)}</button>
            <span class="spa-mj-chip">第${state.roundNo}局·余<strong>${state.wall.length}</strong></span>
            <button type="button" class="spa-mj-mini-btn ${advisorOn ? 'spa-mj-mini-btn-on' : ''}" data-act="toggle-advisor" aria-pressed="${advisorOn ? 'true' : 'false'}" title="开关实时新手打牌参谋">参谋:${advisorOn ? '开' : '关'}</button>
            ${canRestart ? `<button type="button" class="spa-mj-mini-btn ${ui.restartArmed ? 'spa-mj-mini-btn-warn' : ''}" data-act="restart-round" title="重新发本局牌（保留累计积分与战绩）">${ui.restartArmed ? '确认重开?' : '重开'}</button>` : ''}
            <button type="button" class="spa-mj-mini-btn ${moreOpen ? 'spa-mj-mini-btn-on' : ''}" data-act="toggle-more-menu" aria-haspopup="menu" aria-expanded="${moreOpen ? 'true' : 'false'}" title="番型速查、新手教程、听牌提示、出牌速度与横屏">更多</button>
          </div>
          <div class="spa-mj-more-menu ${moreOpen ? 'is-open' : ''}" data-role="more-menu" role="menu"${moreOpen ? '' : ' hidden'}>
            <button type="button" class="spa-mj-more-item ${ui.guideOpen && ui.guideTab !== 'tutorial' ? 'is-on' : ''}" data-act="toggle-guide" aria-expanded="${ui.guideOpen && ui.guideTab !== 'tutorial' ? 'true' : 'false'}" role="menuitem"><span>番型速查</span><span class="spa-mj-more-val">算分</span></button>
            <button type="button" class="spa-mj-more-item ${ui.guideOpen && ui.guideTab === 'tutorial' ? 'is-on' : ''}" data-act="open-tutorial" data-guide-tab="tutorial" data-tab="tutorial" role="menuitem"><span>新手教程</span><span class="spa-mj-more-val">图文</span></button>
            <button type="button" class="spa-mj-more-item ${state.settings.showTenpaiHint ? 'is-on' : ''}" data-act="toggle-hint" role="menuitem"><span>听牌提示</span><span class="spa-mj-more-val">${state.settings.showTenpaiHint ? '开' : '关'}</span></button>
            <button type="button" class="spa-mj-more-item" data-act="cycle-speed" role="menuitem"><span>出牌速度</span><span class="spa-mj-more-val">${AI_SPEED_LABELS[state.settings.aiSpeed] || '中'}</span></button>
            <button type="button" class="spa-mj-more-item" data-act="toggle-landscape" aria-pressed="false" role="menuitem"><span>牌桌方向</span><span class="spa-mj-more-val">切横屏</span></button>
          </div>
          <span class="spa-sr-only" data-role="notice" aria-live="polite">${escapeHtml(ui.lastNotice)}</span>
        </div>
      `;
  }

  function renderAdvisorStrip(advice) {
    if (!advice) return '';
    return `
      <div class="spa-mj-advisor" data-role="advisor-strip" aria-live="polite">
        <div class="spa-mj-advisor-head">
          <span class="spa-mj-advisor-pill">参谋</span>
          <strong class="spa-mj-advisor-action">${escapeHtml(advice.actionLabel)}</strong>
          <span class="spa-mj-advisor-badge is-${escapeHtml(advice.tone || 'neutral')}">${escapeHtml(advice.badge)}</span>
        </div>
        <div class="spa-mj-advisor-reason">${escapeHtml(advice.reason)}</div>
      </div>
    `;
  }

  function renderYourRiverRowHtml(selectedTileId = null) {
    const state = bridge.getState();
    const latestSeq = state.discards.length > 0 ? state.discards[state.discards.length - 1].seq : -1;
    const { list: myDiscards } = getSeatDiscardInfo(0);
    const redMarker = makeRedFiveMarker(state.redFives?.rivers?.[0]);
    const tilesHtml = myDiscards.length
      ? myDiscards
          .map((d) => {
            const isLatest = d.seq === latestSeq;
            const isMatch = selectedTileId !== null && d.tile === selectedTileId;
            const isRed = redMarker(d.tile);
            return `
                <span class="spa-mj-river-tile ${isLatest ? 'spa-mj-river-latest' : ''} ${isMatch ? 'spa-mj-river-match' : ''}" data-tile-id="${d.tile}" title="你：${tileName(d.tile)}${isRed ? '（赤五）' : ''}">
                  ${renderTileSvg(d.tile, { size: 'mini', red: isRed })}
                </span>
              `;
          })
          .join('')
      : '<span class="spa-mj-river-empty-inline">牌河空空，点击手牌选中后再点一次打出</span>';

    return `
        <div class="spa-mj-river spa-mj-your-river" aria-label="你的牌河">
          <div class="spa-mj-yr-tag">
            <span class="spa-mj-yr-who"><span class="spa-mj-dot spa-mj-seat-0"></span>你</span>
            <span class="spa-mj-yr-cnt">${myDiscards.length}张</span>
          </div>
          <div class="spa-mj-yr-tiles">
            ${tilesHtml}
          </div>
        </div>
      `;
  }

  function renderOnboardingBanner(landscape) {
    const state = bridge.getState();
    if (bridge.isGuideDismissed() || state.phase === 'round_over') return '';
    const preset = currentPreset();
    const isGuobiao = preset?.id === 'guobiao';
    const isSichuan = preset?.id === 'sichuan';
    const isRiichi = preset?.id === 'riichi';
    const tips = isRiichi
      ? [
          '① 必须有役才让胡：宝牌/赤五/里宝只加分，永远不算役',
          '② 三招保命：立直交1000点 / 全打2~8做断幺 / 碰中发白或门风场风',
          '③ 振听时只能自摸，点「看图文教程」了解三种振听',
        ]
      : isGuobiao
      ? [
          '① 8番起胡：主番 ≥ 8 才让胡，花牌自动补且 +1 分/张，但不算进 8 番',
          '② 最稳两招：做一门混一色(6)+门清(2)，或碰碰胡(6)+中发白(2)',
          '③ 点「看图文教程」对照牌例，学会凑够 8 番',
        ]
      : isSichuan
        ? [
            '① 开局定缺：选张数最少的一门；缺门没打完前只能打缺门，不能胡/碰/杠',
            '② 血战到底胡牌即退出，打到剩1家；血流成河胡后继续摸打，可再次胡牌',
            '③ 5番封顶32分；杠分即时结算，流局还要查花猪(赔16)与查叫',
          ]
        : [
            '① 连续点击同一张手牌两次打出，点选带「听」角的牌可在手牌上方预览听口',
            '② 缺1门+1 / 缺2门+2 · 暗杠+2不破门清 · 门清自摸×4 · 庄家外+1',
            `③ 点「${landscape ? '番型' : '更多 → 番型速查'}」查看牌型与算分公式`,
          ];
    return `
        <div class="spa-mj-onboarding ${isGuobiao ? 'spa-mj-onboarding-guobiao' : ''} ${isSichuan ? 'spa-mj-onboarding-sichuan' : ''} ${isRiichi ? 'spa-mj-onboarding-riichi' : ''}" data-role="onboarding-guide" data-preset-id="${escapeHtml(preset?.id || 'hometown')}" role="region" aria-label="新手操作引导">
          <div class="spa-mj-onboarding-head">
            <strong>${isRiichi ? '日麻新手速览' : isGuobiao ? '国标新手速览' : isSichuan ? '四川新手速览' : '大众新手速览'}</strong>
            <span class="spa-mj-onboarding-actions">
              <button type="button" class="spa-btn spa-btn-sm spa-mj-onboarding-tutorial" data-act="switch-guide-tab" data-guide-tab="tutorial" data-tab="tutorial" aria-label="看上手教程：打开带牌图解的图文教程">看图文教程</button>
              <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-act="dismiss-onboarding">知道了</button>
            </span>
          </div>
          <div class="spa-mj-onboarding-tips">
            ${tips.map((tip) => `<span>${escapeHtml(tip)}</span>`).join('')}
          </div>
        </div>
      `;
  }

  function renderTenpaiPopover(discardHintsMap, readyWaits, visibleCounts, diffanHint = null) {
    const state = bridge.getState();
    const ui = bridge.getUi();
    if (!state.settings.showTenpaiHint || state.phase === 'round_over') return '';

    const diffanPopHtml = (prefix, maxFan) => `
        <div class="spa-mj-pop spa-mj-tenpai-pop spa-mj-diffan-pop" data-role="tenpai-pop">
          <span class="spa-mj-diffan-badge">差番</span>
          <span class="spa-mj-diffan-text">${escapeHtml(prefix)}牌型已听但不足8番（最高${maxFan}/8番），建议做混一色/碰碰胡/清龙或留门清</span>
          <button type="button" class="spa-mj-pop-close" data-act="close-tenpai-pop" aria-label="关闭差番提示">${iconSvg('close', { size: 13, strokeWidth: 2.2 })}</button>
        </div>
      `;

    const isMyTurn = state.phase === 'playing' && state.currentTurn === 0;
    const selectedTile =
      isMyTurn &&
      ui.selectedTileIndex !== null &&
      ui.selectedTileIndex >= 0 &&
      ui.selectedTileIndex < state.hands[0].length
        ? state.hands[0][ui.selectedTileIndex]
        : null;
    const selectedWaits = selectedTile !== null ? discardHintsMap.get(selectedTile) : null;

    // 1. Selecting a tenpai-capable tile on your turn immediately pops a compact single-row preview bubble
    if (!ui.tenpaiPopupOpen && selectedWaits && selectedWaits.length > 0) {
      const items = selectedWaits
        .map((w) => `<span class="spa-mj-wait-item">${renderTileSvg(w.tile, { size: 'mini' })}<span>余${w.remaining}</span></span>`)
        .join('');
      return `
          <div class="spa-mj-pop spa-mj-tenpai-pop" data-role="tenpai-pop">
            <span class="spa-mj-tenpai-label">打${tileName(selectedTile)}听</span>
            <div class="spa-mj-wait-list">${items}</div>
            <button type="button" class="spa-mj-pop-close" data-act="close-tenpai-pop" aria-label="关闭听牌提示">${iconSvg('close', { size: 13, strokeWidth: 2.2 })}</button>
          </div>
        `;
    }

    // 2. Selecting a tile whose physical tenpai is still below the 8-fan gate.
    const selectedDiffanFan =
      selectedTile !== null && diffanHint?.byDiscard ? diffanHint.byDiscard.get(selectedTile) : undefined;
    if (!ui.tenpaiPopupOpen && selectedDiffanFan !== undefined) {
      return diffanPopHtml(`打${tileName(selectedTile)}后`, selectedDiffanFan);
    }

    if (!ui.tenpaiPopupOpen) return '';

    // 4. Clicked the 差番 badge: the hand is physically tenpai, but every wait fails 8 fan.
    if (diffanHint && readyWaits.length === 0 && discardHintsMap.size === 0) {
      return diffanPopHtml(diffanHint.kind === 'discard' ? '当前' : '', diffanHint.maxFan);
    }

    // 5. Clicked the compact tenpai button while already tenpai (13 tiles)
    if (readyWaits.length > 0) {
      const items = readyWaits
        .map((tile) => {
          const rem = Math.max(0, 4 - (visibleCounts?.[tile] || 0));
          return `<span class="spa-mj-wait-item">${renderTileSvg(tile, { size: 'mini' })}<span>余${rem}</span></span>`;
        })
        .join('');
      return `
          <div class="spa-mj-pop spa-mj-tenpai-pop" data-role="tenpai-pop">
            <span class="spa-mj-tenpai-label">已听牌</span>
            <div class="spa-mj-wait-list">${items}</div>
            <button type="button" class="spa-mj-pop-close" data-act="close-tenpai-pop" aria-label="关闭听牌提示">${iconSvg('close', { size: 13, strokeWidth: 2.2 })}</button>
          </div>
        `;
    }

    // 6. Clicked the compact tenpai button on a 14-tile tenpai-capable turn (single-row horizontal scroll, zero vertical overflow)
    if (isMyTurn && discardHintsMap.size > 0) {
      const optsHtml = [...discardHintsMap.entries()]
        .map(([dTile, waits]) => {
          const items = waits
            .map((w) => `<span class="spa-mj-wait-item">${renderTileSvg(w.tile, { size: 'mini' })}<span>余${w.remaining}</span></span>`)
            .join('');
          return `
              <span class="spa-mj-tenpai-opt">
                <span class="spa-mj-tenpai-opt-cut">打${tileName(dTile)}听</span>
                <span class="spa-mj-wait-list">${items}</span>
              </span>
            `;
        })
        .join('');
      return `
          <div class="spa-mj-pop spa-mj-tenpai-pop spa-mj-tenpai-pop-strip" data-role="tenpai-pop">
            <div class="spa-mj-tenpai-opt-strip">${optsHtml}</div>
            <button type="button" class="spa-mj-pop-close" data-act="close-tenpai-pop" aria-label="关闭听牌提示">${iconSvg('close', { size: 13, strokeWidth: 2.2 })}</button>
          </div>
        `;
    }

    return '';
  }

  function renderActionBar(legalTurnActions, advice = null) {
    const state = bridge.getState();
    const ui = bridge.getUi();
    if (state.phase === 'round_over') return '';
    const recAct = advice?.recommendAct || null;
    const recBadge = (key) => (recAct === key ? '<span class="spa-mj-btn-rec">荐</span>' : '');

    if (state.phase === 'awaiting_dingque') {
      const chosen = state.dingqueSuits?.[0];
      if (Number.isInteger(chosen)) {
        return `
          <div class="spa-mj-action-wrap spa-mj-dingque-wait" data-role="dingque-bar">
            <span class="spa-mj-dingque-wait-text">已定缺 <strong>${DINGQUE_LABELS[chosen]}</strong>，等待其他家…</span>
          </div>
        `;
      }
      const recommended = recommendedDingque(state, 0);
      return `
        <div class="spa-mj-action-wrap spa-mj-dingque-bar" data-role="dingque-bar" aria-label="开局定缺三选一">
          <span class="spa-mj-dingque-title">定缺</span>
          <div class="spa-mj-dingque-choices">
            ${DINGQUE_LABELS.map((label, suit) => `
              <button
                type="button"
                class="spa-btn spa-mj-dingque-btn ${suit === recommended ? 'spa-mj-dingque-recommended' : ''}"
                data-act="pick-dingque"
                data-suit="${suit}"
                aria-label="${label}${suit === recommended ? '（推荐）' : ''}"
                title="${suit === recommended ? '推荐：这门张数最少' : label}"
              >
                <span>${label}</span>${suit === recommended ? '<span class="spa-mj-dingque-rec" aria-hidden="true">★</span>' : ''}
              </button>
            `).join('')}
          </div>
        </div>
      `;
    }

    // Reaction window for seat 0 (no timeout limit, strictly single-row in-place over player-head)
    if (state.phase === 'awaiting_reaction' && state.pendingReaction) {
      const rx = state.pendingReaction;
      const myOpts = rx.optionsBySeat[0];
      if (myOpts && !rx.choicesBySeat[0]) {
        if (ui.chiPickerOpen && myOpts.canChi && myOpts.chiCombos.length > 1) {
          return `
              <div class="spa-mj-action-wrap spa-mj-action-rx ${ui.pendingShake.rx ? 'spa-mj-shake' : ''}" data-role="reaction-bar">
                <div class="spa-mj-subpicker" data-role="chi-picker">
                  <button type="button" class="spa-mj-picker-back" data-act="close-picker" aria-label="返回吃碰杠胡">${iconSvg('back', { size: 14, strokeWidth: 2.2 })}</button>
                  <span class="spa-mj-picker-lbl">选吃</span>
                  <div class="spa-mj-picker-list">
                    ${myOpts.chiCombos
                      .map(
                        (combo, idx) =>
                          `<button type="button" class="spa-mj-combo-btn" data-act="rx-chi-combo" data-combo-idx="${idx}">${renderTileSvg(combo[0], { size: 'mini' })}${renderTileSvg(combo[1], { size: 'mini' })}</button>`,
                      )
                      .join('')}
                  </div>
                </div>
              </div>
            `;
        }

        const lastDisc = state.discards?.[state.discards.length - 1];
        const rxIsRed = isRiichiMode() && (rx.kind === 'rob_gang'
          ? (state.redFives?.archived?.[rx.tile] || 0) > 0
          : Boolean(lastDisc && lastDisc.seat === rx.sourceSeat && lastDisc.tile === rx.tile && lastDisc.red));
        return `
            <div class="spa-mj-action-wrap spa-mj-action-rx ${ui.pendingShake.rx ? 'spa-mj-shake' : ''}" data-role="reaction-bar">
              <div class="spa-mj-action-row">
                <span class="spa-mj-rx-preview">
                  ${renderTileSvg(rx.tile, { size: 'mini', red: rxIsRed })}
                  <span class="spa-mj-rx-src">${SEAT_NAMES[rx.sourceSeat]}${rx.kind === 'rob_gang' ? '补杠' : ''}</span>
                </span>
                <button type="button" class="spa-btn spa-mj-btn-pass${recAct === 'rx-pass' ? ' spa-mj-btn-is-rec' : ''}" data-act="rx-pass">过${recBadge('rx-pass')}</button>
                <div class="spa-mj-action-right">
                  ${myOpts.canChi ? `<button type="button" class="spa-btn spa-mj-btn-call${recAct === 'rx-chi' ? ' spa-mj-btn-is-rec' : ''}" data-act="rx-chi">吃${recBadge('rx-chi')}</button>` : ''}
                  ${myOpts.canPong ? `<button type="button" class="spa-btn spa-mj-btn-call${recAct === 'rx-pong' ? ' spa-mj-btn-is-rec' : ''}" data-act="rx-pong">碰${recBadge('rx-pong')}</button>` : ''}
                  ${myOpts.canMingGang ? `<button type="button" class="spa-btn spa-mj-btn-gang${recAct === 'rx-ming-gang' ? ' spa-mj-btn-is-rec' : ''}" data-act="rx-ming-gang">杠${recBadge('rx-ming-gang')}</button>` : ''}
                  ${myOpts.canHu ? `<button type="button" class="spa-btn spa-mj-btn-hu${recAct === 'rx-hu' ? ' spa-mj-btn-is-rec' : ''}" data-act="rx-hu">${rx.kind === 'rob_gang' ? '抢杠胡' : '胡'}${recBadge('rx-hu')}</button>` : ''}
                </div>
              </div>
            </div>
          `;
      }
    }

    // Player's turn: single-row action buttons for 立直 / 杠 / 自摸 / 立直后过。
    if (state.phase === 'playing' && state.currentTurn === 0) {
      const canSelfHu = legalTurnActions.some((a) => a.type === 'SELF_HU');
      const gangActions = legalTurnActions.filter((a) => a.type === 'AN_GANG' || a.type === 'BU_GANG');
      const riichiAction = legalTurnActions.find((a) => a.type === 'RIICHI_DECLARE');
      const riichiPlayer = Boolean(state.riichiSeats?.[0]);

      if (ui.riichiPickMode && riichiAction) {
        return `
            <div class="spa-mj-action-wrap spa-mj-action-turn spa-mj-riichi-bar" data-role="turn-bar">
              <div class="spa-mj-action-row">
                <span class="spa-mj-riichi-hint">点带「立」的牌打出立直 (-1000)</span>
                <button type="button" class="spa-btn spa-mj-btn-pass" data-act="cancel-riichi">取消</button>
              </div>
            </div>
          `;
      }

      if (!canSelfHu && gangActions.length === 0 && !riichiAction) return '';

      if (ui.gangPickerOpen && gangActions.length > 1) {
        return `
            <div class="spa-mj-action-wrap spa-mj-action-turn spa-mj-action-picker" data-role="turn-bar">
              <div class="spa-mj-subpicker" data-role="gang-picker">
                <button type="button" class="spa-mj-picker-back" data-act="close-picker" aria-label="返回杠胡按钮">${iconSvg('back', { size: 14, strokeWidth: 2.2 })}</button>
                <span class="spa-mj-picker-lbl">选杠</span>
                <div class="spa-mj-picker-list">
                  ${gangActions
                    .map(
                      (g, idx) =>
                        `<button type="button" class="spa-mj-combo-btn" data-act="turn-gang-pick" data-gang-idx="${idx}">${renderTileSvg(g.tile, { size: 'mini' })}<span>${g.type === 'AN_GANG' ? '暗' : '补'}</span></button>`,
                    )
                    .join('')}
                </div>
              </div>
            </div>
          `;
      }

      return `
          <div class="spa-mj-action-wrap spa-mj-action-turn" data-role="turn-bar">
            <div class="spa-mj-action-row">
              <div class="spa-mj-action-right">
                ${riichiAction ? `<button type="button" class="spa-btn spa-mj-btn-riichi${recAct === 'declare-riichi' ? ' spa-mj-btn-is-rec' : ''}" data-act="declare-riichi">立直${recBadge('declare-riichi')}</button>` : ''}
                ${gangActions.length > 0 ? `<button type="button" class="spa-btn spa-mj-btn-gang${recAct === 'turn-gang' ? ' spa-mj-btn-is-rec' : ''}" data-act="turn-gang">${gangActions.length === 1 ? (gangActions[0].type === 'AN_GANG' ? '暗杠' : '补杠') : '杠'}${recBadge('turn-gang')}</button>` : ''}
                ${canSelfHu ? `<button type="button" class="spa-btn spa-mj-btn-hu${recAct === 'self-hu' ? ' spa-mj-btn-is-rec' : ''}" data-act="self-hu">自摸胡${recBadge('self-hu')}</button>` : ''}
                ${riichiPlayer && canSelfHu ? `<button type="button" class="spa-btn spa-mj-btn-pass" data-act="riichi-pass" title="放弃自摸并摸切（会从此永久振听）">过·摸切</button>` : ''}
              </div>
            </div>
          </div>
        `;
    }

    return '';
  }

  function renderWaitPopover() {
    const state = bridge.getState();
    const ui = bridge.getUi();
    if (!ui.offTurnHintText || state.phase === 'round_over') return '';
    return `
        <div class="spa-mj-pop spa-mj-wait-pop ${ui.pendingShake.wait ? 'spa-mj-shake' : ''}" data-role="wait-bar">
          <span class="spa-mj-wait-pop-text">${escapeHtml(ui.offTurnHintText)}</span>
          <button type="button" class="spa-mj-pop-close" data-act="close-wait" aria-label="关闭提醒">${iconSvg('close', { size: 13, strokeWidth: 2.2 })}</button>
        </div>
      `;
  }

  function renderTopOverlays() {
    // The top bar is reserved for the transient off-turn reminder only.
    // Riichi 无役/振听 status never lives here (it used to cover the whole bar).
    const activePop = renderWaitPopover();
    if (!activePop) return '';
    return `
        <div class="spa-mj-top-overlays" data-role="top-overlays">
          ${activePop}
        </div>
      `;
  }

  function renderHeadOverlay(discardHintsMap, readyWaits, visibleCounts, legalTurnActions, diffanHint = null, advice = null) {
    const state = bridge.getState();
    const ui = bridge.getUi();
    // 定缺条 is a full-width solid bar: always hide the underlying player head so
    // 定缺/推荐/缺万条筒 can never overlap 你 庄·东 (the old transparent-cropped bar).
    if (state.phase === 'awaiting_dingque') {
      return { overlayHtml: renderActionBar(legalTurnActions, advice), coverFullHead: true };
    }
    const reactionHtml =
      state.phase === 'awaiting_reaction' && state.pendingReaction
        ? renderActionBar(legalTurnActions, advice)
        : '';
    if (reactionHtml) {
      return { overlayHtml: reactionHtml, coverFullHead: true };
    }

    const turnHtml =
      state.phase === 'playing' && state.currentTurn === 0
        ? renderActionBar(legalTurnActions, advice)
        : '';
    const tenpaiHtml = renderTenpaiPopover(discardHintsMap, readyWaits, visibleCounts, diffanHint);
    const riichiPopHtml =
      ui.riichiPopOpen && state.presetId === 'riichi' ? renderRiichiPopover() : '';

    if (ui.gangPickerOpen && turnHtml) {
      return { overlayHtml: turnHtml, coverFullHead: true };
    }

    // 立直选牌条 spans the whole row: never overlay the dimmed 你 庄·东 text.
    if (ui.riichiPickMode && turnHtml) {
      return { overlayHtml: turnHtml, coverFullHead: true };
    }

    if (riichiPopHtml) {
      return {
        overlayHtml: turnHtml
          ? `<div class="spa-mj-head-combo" data-role="head-combo">${riichiPopHtml}${turnHtml}</div>`
          : riichiPopHtml,
        coverFullHead: true,
      };
    }

    if (tenpaiHtml && turnHtml) {
      return {
        overlayHtml: `<div class="spa-mj-head-combo" data-role="head-combo">${tenpaiHtml}${turnHtml}</div>`,
        coverFullHead: true,
      };
    }

    if (tenpaiHtml) {
      return { overlayHtml: tenpaiHtml, coverFullHead: true };
    }

    if (turnHtml) {
      // Keep 你 庄·东 + status badges in the flow beside the turn bar instead of
      // letting the absolutely-positioned bar cover them.
      return {
        overlayHtml: `<div class="spa-mj-head-combo spa-mj-head-combo-turn" data-role="head-combo">${turnHtml}</div>`,
        coverFullHead: false,
        turnOnly: true,
      };
    }

    return { overlayHtml: '', coverFullHead: false };
  }

  function renderPlayerSection(discardHintsMap, readyWaits, landscape, headOverlay, diffanHint = null, advice = null) {
    const state = bridge.getState();
    const ui = bridge.getUi();
    const hand = state.hands[0];
    const isMyTurn = state.phase === 'playing' && state.currentTurn === 0;
    const isDealer = state.dealer === 0;
    const menQing = isMenQingMelds(state.melds[0]);
    const status = riichiStatusFor(0);
    const dingqueSuit = state.dingqueSuits?.[0];
    const hasDingqueInHand = Number.isInteger(dingqueSuit)
      && hand.some((id) => id < 27 && id >= 0 && Math.floor(id / 9) === dingqueSuit);
    const drawnIdx = isMyTurn && state.drawnTile !== null ? hand.lastIndexOf(state.drawnTile) : -1;

    // Always place newly drawn tile at the very end (far right / bottom-right corner).
    const displayIndices = [];
    for (let i = 0; i < hand.length; i += 1) {
      if (i !== drawnIdx) displayIndices.push(i);
    }
    if (drawnIdx >= 0) {
      displayIndices.push(drawnIdx);
    }

    // 血战已胡退出：手牌只展示，winTile 已归档到 sichuanWinRecords，UI 需补回
    // 第 14 张胡牌，且不能再空出等待摸牌的槽位。
    const sichuanWonOut = state.presetId === 'sichuan'
      && state.presetOptions?.variant !== 'xuezhou'
      && Boolean(state.wonSeats?.[0]);
    const myWinRecord = sichuanWonOut
      ? (state.sichuanWinRecords || []).find((r) => r.seat === 0) || null
      : null;

    // Reserve a trailing drawn-tile slot ONLY when waiting for a draw ((hand+melds)%3 === 1),
    // while keeping 8-tile hands (drawn, post-chi/pong, or settlement) single-row .spa-mj-hand-row-8.
    const totalHeldCount = hand.length + state.melds[0].length * 3;
    const waitingForDraw = !sichuanWonOut
      && state.phase !== 'round_over'
      && drawnIdx < 0
      && totalHeldCount % 3 === 1;
    const isPortraitRow8 =
      !landscape && (displayIndices.length === 8 || (displayIndices.length === 7 && drawnIdx < 0));
    const rows =
      landscape || displayIndices.length <= 8
        ? [displayIndices]
        : [displayIndices.slice(0, 7), displayIndices.slice(7)];

    const handRedZone = state.redFives?.hands?.[0];
    const redRemaining = {
      4: handRedZone?.[4] || 0,
      13: handRedZone?.[13] || 0,
      22: handRedZone?.[22] || 0,
    };
    const handRedFlags = [];
    if (drawnIdx >= 0 && state.drawnTileIsRed && Object.prototype.hasOwnProperty.call(redRemaining, hand[drawnIdx])) {
      handRedFlags[drawnIdx] = true;
      if (redRemaining[hand[drawnIdx]] > 0) redRemaining[hand[drawnIdx]] -= 1;
    }
    for (const idx of displayIndices) {
      const tileId = hand[idx];
      if (!Object.prototype.hasOwnProperty.call(redRemaining, tileId)) continue;
      if (idx === drawnIdx) continue;
      if (redRemaining[tileId] > 0) {
        handRedFlags[idx] = true;
        redRemaining[tileId] -= 1;
      }
    }
    const riichiPickSet = ui.riichiPickMode && Array.isArray(ui.riichiDiscards)
      ? new Set(ui.riichiDiscards)
      : null;
    // In riichi only: revealed indicators -> actual dora set, used by both the
    // hand highlight/角标 and exposed meld frames.
    const riichiMode = isRiichiMode();
    const doraCounts = riichiMode ? riichiDoraCounts(state) : new Map();
    const doraSet = riichiMode ? new Set(doraCounts.keys()) : null;
    // Highlight at most one tile matching the advisor's recommended discard
    let recDiscardIdx = -1;
    if (
      isMyTurn &&
      advice &&
      Number.isInteger(advice.recommendTile) &&
      !ui.riichiPickMode
    ) {
      if (drawnIdx >= 0 && hand[drawnIdx] === advice.recommendTile) {
        recDiscardIdx = drawnIdx;
      } else {
        recDiscardIdx = hand.indexOf(advice.recommendTile);
      }
    }
    const handRowsHtml = rows
      .map((row, rowIdx) => {
        const isLastRow = rowIdx === rows.length - 1;
        const isRow8 = isLastRow && isPortraitRow8;
        const btns = row
          .map((idx, posInRow) => {
            const tileId = hand[idx];
            const isSelected = ui.selectedTileIndex === idx;
            const isShaking = ui.pendingShake.tileIdx === idx;
            const isDrawn = idx === drawnIdx;
            const hasDrawnGap = isDrawn && posInRow > 0;
            const isTenpaiDiscard = isMyTurn && state.settings.showTenpaiHint && discardHintsMap.has(tileId);
            const isDingqueTile = Number.isInteger(dingqueSuit) && tileId < 27 && Math.floor(tileId / 9) === dingqueSuit;
            const dingqueLocked = hasDingqueInHand && !isDingqueTile;
            const isRecDiscard = idx === recDiscardIdx && !dingqueLocked;
            const isRed = Boolean(handRedFlags[idx]);
            const doraCount = doraCounts.get(tileId) || 0;
            const doraHits = riichiMode ? doraCount + (isRed ? 1 : 0) : 0;
            const isDora = riichiMode && doraHits > 0;
            const doraBadge = !isDora
              ? ''
              : doraHits >= 2
                ? `宝×${doraHits}`
                : doraCount > 0
                  ? '宝'
                  : '赤宝';
            const isRiichiPickable = Boolean(riichiPickSet && riichiPickSet.has(tileId));
            const isRiichiDim = Boolean(riichiPickSet && !isRiichiPickable);
            return `
                <button
                  type="button"
                  class="spa-mj-hand-tile ${isSelected ? 'spa-mj-hand-selected' : ''} ${isDrawn ? 'spa-mj-hand-drawn' : ''} ${hasDrawnGap ? 'spa-mj-hand-drawn-gap' : ''} ${isShaking ? 'spa-mj-shake' : ''} ${dingqueLocked ? 'spa-mj-hand-dingque-locked' : ''} ${isRiichiPickable ? 'spa-mj-hand-riichi-pick' : ''} ${isRiichiDim ? 'spa-mj-hand-riichi-dim' : ''} ${isRed ? 'spa-mj-hand-red' : ''} ${isDora ? 'spa-mj-hand-dora' : ''} ${isRecDiscard ? 'spa-mj-hand-rec' : ''}"
                  data-act="tile-tap"
                  data-tile-idx="${idx}"
                  data-tile-id="${tileId}"
                  data-red="${isRed ? 'true' : 'false'}"
                  aria-pressed="${isSelected ? 'true' : 'false'}"
                  aria-label="${tileName(tileId)}${isDrawn ? '（刚摸入）' : ''}${isSelected ? '（已选中，再点打出）' : ''}${dingqueLocked ? '（缺门未清，请先打缺门）' : ''}${isRecDiscard ? '（参谋推荐打出）' : ''}${isDora ? `（宝牌，加${doraHits}番）` : ''}"
                >
                  ${isDrawn ? '<span class="spa-mj-badge-drawn">摸</span>' : ''}
                  ${isTenpaiDiscard ? '<span class="spa-mj-badge-tenpai">听</span>' : ''}
                  ${isRecDiscard && !isTenpaiDiscard ? '<span class="spa-mj-badge-rec">荐</span>' : ''}
                  ${isRiichiPickable ? '<span class="spa-mj-badge-riichi">立</span>' : ''}
                  ${renderTileSvg(tileId, { size: 'hand', red: isRed })}
                  ${doraBadge ? `<span class="spa-mj-badge-dora" data-role="dora-badge" data-dora="${doraHits}" title="宝牌：${tileName(tileId)}（加${doraHits}番）">${doraBadge}</span>` : ''}
                </button>
              `;
          })
          .join('');
        const wonTileHtml =
          isLastRow && sichuanWonOut && myWinRecord && Number.isInteger(myWinRecord.winTile)
            ? `<button
                  type="button"
                  class="spa-mj-hand-tile spa-mj-hand-won-tile${row.length > 0 ? ' spa-mj-hand-drawn-gap' : ''}"
                  data-act="tile-tap"
                  data-won-tile="true"
                  data-tile-id="${myWinRecord.winTile}"
                  aria-label="${tileName(myWinRecord.winTile)}（${myWinRecord.isSelfDraw ? '自摸胡牌' : '胡牌'}，等待其余家）"
                >
                  <span class="spa-mj-badge-win">胡</span>
                  ${renderTileSvg(myWinRecord.winTile, { size: 'hand', red: false })}
                </button>`
            : '';
        const slotHtml =
          isLastRow && waitingForDraw
            ? `<span class="spa-mj-hand-tile spa-mj-hand-slot${row.length > 0 ? ' spa-mj-hand-drawn-gap' : ''}" aria-hidden="true"></span>`
            : '';
        return `<div class="spa-mj-hand-row${isRow8 ? ' spa-mj-hand-row-8' : ''}">${btns}${wonTileHtml}${slotHtml}</div>`;
      })
      .join('');

    const myMeldMarker = makeRedFiveMarker(state.redFives?.melds?.[0]);
    const myMeldsHtml = state.melds[0]
      .map((m) => renderMeldGroupHtml(m, { hideConcealed: false, redMarker: myMeldMarker, doraSet }))
      .join('');

    let tenpaiBtnHtml = '';
    if (!sichuanWonOut && state.settings.showTenpaiHint && state.phase !== 'round_over') {
      if (readyWaits.length > 0) {
        tenpaiBtnHtml = `<button type="button" class="spa-mj-tenpai-btn ${ui.tenpaiPopupOpen ? 'spa-mj-tenpai-btn-on' : ''}" data-act="toggle-tenpai-pop" aria-expanded="${ui.tenpaiPopupOpen ? 'true' : 'false'}" title="查看听口">听·${readyWaits.length}口</button>`;
      } else if (isMyTurn && discardHintsMap.size > 0) {
        tenpaiBtnHtml = `<button type="button" class="spa-mj-tenpai-btn ${ui.tenpaiPopupOpen ? 'spa-mj-tenpai-btn-on' : ''}" data-act="toggle-tenpai-pop" aria-expanded="${ui.tenpaiPopupOpen ? 'true' : 'false'}" title="查看可听打法">听牌</button>`;
      } else if (diffanHint) {
        tenpaiBtnHtml = `<button type="button" class="spa-mj-tenpai-btn spa-mj-diffan-btn ${ui.tenpaiPopupOpen ? 'spa-mj-tenpai-btn-on' : ''}" data-act="toggle-tenpai-pop" aria-expanded="${ui.tenpaiPopupOpen ? 'true' : 'false'}" title="牌型已听但不足8番（最高${diffanHint.maxFan}/8番），点击查看">差番</button>`;
      }
    }

    return `
        <div class="spa-mj-player-area ${isMyTurn ? 'spa-mj-player-turn' : ''}">
          <div class="spa-mj-player-head-wrap${headOverlay.turnOnly ? ' spa-mj-head-wrap-turn' : ''}">
            <div class="spa-mj-player-head ${headOverlay.coverFullHead ? 'spa-mj-player-head-dim' : ''}">
              <div class="spa-mj-player-id">
                <span class="spa-mj-dot spa-mj-seat-0"></span>
                <strong>你</strong>
                <span class="spa-mj-wind ${isDealer ? 'spa-mj-dealer' : ''}">${isDealer ? '庄·' : ''}${seatWind(0, state.dealer)}</span>
                ${menQing ? '<span class="spa-mj-menqing">门清</span>' : ''}
                ${renderDingqueBadgeHtml(state, 0)}
                ${renderRiichiBadge(state, 0)}
                ${status?.furiten ? `<button type="button" class="spa-mj-furiten-badge spa-mj-riichi-badge-btn" data-act="toggle-riichi-pop" data-role="player-furiten" aria-expanded="${ui.riichiPopOpen ? 'true' : 'false'}" title="振听：只能自摸，点开查看详情">振听(仅自摸)</button>` : ''}
                ${!status?.furiten && status?.canSelfHuNow ? `<button type="button" class="spa-mj-no-yaku-badge spa-mj-riichi-badge-btn" data-act="toggle-riichi-pop" data-role="player-no-yaku" aria-expanded="${ui.riichiPopOpen ? 'true' : 'false'}" title="当前可自摸胡（门清自摸和），点开查看详情">可自摸胡</button>` : !status?.furiten && status?.tsumoOnly && status?.tenpai ? `<button type="button" class="spa-mj-no-yaku-badge spa-mj-riichi-badge-btn" data-act="toggle-riichi-pop" data-role="player-no-yaku" aria-expanded="${ui.riichiPopOpen ? 'true' : 'false'}" title="无荣和役：仅限门清自摸，点开查看详情">无役(仅自摸)</button>` : !status?.furiten && status?.noYaku && status?.tenpai ? `<button type="button" class="spa-mj-no-yaku-badge spa-mj-riichi-badge-btn" data-act="toggle-riichi-pop" data-role="player-no-yaku" aria-expanded="${ui.riichiPopOpen ? 'true' : 'false'}" title="无役：宝牌只加分不算役，点开查看详情">无役</button>` : ''}
                ${renderWonBadgeHtml(state, 0)}
                ${renderFlowerBadgesHtml(state, 0, currentPreset(), { compact: true })}
                ${tenpaiBtnHtml}
              </div>
              ${landscape && myMeldsHtml ? `<div class="spa-mj-my-melds spa-mj-my-melds-inline">${myMeldsHtml}</div>` : ''}
              <div class="spa-mj-player-stats">
                <strong>${state.scores[0]}分</strong>
                <span class="spa-muted">胜${state.stats.playerWins}/${state.stats.played}</span>
              </div>
            </div>
            ${headOverlay.overlayHtml}
          </div>
          ${!landscape && myMeldsHtml ? `<div class="spa-mj-my-melds">${myMeldsHtml}</div>` : ''}
          <div class="spa-mj-hand ${rows.length === 2 ? 'spa-mj-hand-two-row' : 'spa-mj-hand-one-row'}" data-role="player-hand">
            ${handRowsHtml}
          </div>
        </div>
      `;
  }

  /**
   * Renders the complete table into `root`, preserving scroll positions and
   * consuming one-shot shake cues. `extras` carries overlay markup from the
   * modal modules so this file owns only the table itself.
   */
  function renderRoot(root, { settlementHtml = '', guideHtml = '', modeModalHtml = '' } = {}) {
    const state = bridge.getState();
    const ui = bridge.getUi();
    const prefs = bridge.getPrefs() || {};
    const landscape = Boolean(prefs.mahjongLandscape);
    const leftHanded = Boolean(prefs.leftHanded);

    if (leftHanded) root.classList?.add?.('spa-mj-left-handed');
    else root.classList?.remove?.('spa-mj-left-handed');
    if (landscape) root.classList?.add?.('spa-mj-landscape');
    else root.classList?.remove?.('spa-mj-landscape');

    // Guard selectedTileIndex against out-of-range after state changes
    if (ui.selectedTileIndex !== null && (ui.selectedTileIndex < 0 || ui.selectedTileIndex >= state.hands[0].length)) {
      ui.selectedTileIndex = null;
    }
    const selectedTileId =
      state.phase !== 'round_over' && ui.selectedTileIndex !== null
        ? state.hands[0][ui.selectedTileIndex]
        : null;

    const isMyTurn = state.phase === 'playing' && state.currentTurn === 0;
    const legalTurnActions = isMyTurn ? bridge.getTurnLegalActions(state) : [];
    const hintsEnabled = Boolean(state.settings.showTenpaiHint);
    const playerVisibleCounts = hintsEnabled ? buildPlayerVisibleCounts(state) : null;
    const publicVisibleCounts = hintsEnabled ? buildPublicVisibleCounts(state) : null;
    const discardHintsMap = new Map();
    let readyWaits = [];
    const preset = currentPreset();
    const sichuanWonOut = preset?.id === 'sichuan'
      && state.presetOptions?.variant !== 'xuezhou'
      && Boolean(state.wonSeats?.[0]);
    const tenpaiOptions = {};
    if (preset?.id === 'guobiao' && preset.canWin) {
      tenpaiOptions.winFilter = (trial, meldList, tile) => {
        const base = {
          handTiles: trial,
          melds: meldList,
          winTile: tile,
          seat: 0,
          dealer: state.dealer,
          matchProgress: state.matchProgress,
          flowers: state.flowers?.[0] || [],
          visibleCounts: publicVisibleCounts,
        };
        if (preset.canWin(trial, meldList, { ...base, isSelfDraw: true })) return true;
        return preset.canWin(trial, meldList, { ...base, isSelfDraw: false });
      };
    } else if (preset?.id === 'riichi' && typeof preset?.canWinShape === 'function') {
      tenpaiOptions.winFilter = (trial, meldList) => preset.canWinShape(trial, meldList);
    }
    if (hintsEnabled && !sichuanWonOut && state.phase !== 'round_over') {
      if (isMyTurn) {
        const hints = cachedDiscardTenpaiHints(
          preset,
          state,
          playerVisibleCounts,
          tenpaiOptions,
          tenpaiOptions.winFilter ? 'filtered' : 'plain',
        );
        for (const h of hints) {
          discardHintsMap.set(h.discardTile, h.waits);
        }
      } else if (state.hands[0].length + state.melds[0].length * 3 === 13) {
        readyWaits = getTenpaiWaits(state.hands[0], state.melds[0], tenpaiOptions);
      }
    }
    if (sichuanWonOut) {
      discardHintsMap.clear();
      readyWaits = [];
    }

    const myDingqueSuit = state.dingqueSuits?.[0];
    const myDingqueLocked = Number.isInteger(myDingqueSuit)
      && state.hands[0].some((id) => id < 27 && id >= 0 && Math.floor(id / 9) === myDingqueSuit);
    if (myDingqueLocked) {
      discardHintsMap.clear();
      readyWaits = [];
    }

    const guobiaoDiffanHint = computeGuobiaoDiffanHint(
      preset,
      state,
      isMyTurn,
      readyWaits.length,
      discardHintsMap.size,
      publicVisibleCounts,
    );

    const bodyEl = root.parentNode;
    const prevSettleEl =
      state.phase === 'round_over' &&
      typeof root.querySelector === 'function' &&
      root.innerHTML?.includes?.('data-role="settlement"')
        ? root.querySelector('[data-role="settlement"]')
        : null;
    const savedBodyScrollTop =
      prevSettleEl && bodyEl && typeof bodyEl.scrollTop === 'number' ? bodyEl.scrollTop : null;
    const savedSettleScrollTop =
      prevSettleEl && typeof prevSettleEl.scrollTop === 'number' ? prevSettleEl.scrollTop : null;

    // Dialog bodies scroll independently; keep their position across the
    // full innerHTML rebuild (picking a draft option re-renders the sheet).
    const savedModeBodyScrollTop =
      typeof root.querySelector === 'function'
        ? (root.querySelector('.spa-mj-mode-body')?.scrollTop ?? null)
        : null;
    const savedGuideBodyScrollTop =
      typeof root.querySelector === 'function'
        ? (root.querySelector('.spa-mj-guide-body')?.scrollTop ?? null)
        : null;

    // Remember which dialog button held focus so keyboard/AT users do not get
    // dropped back to the document body after every draft re-render.
    let savedModalFocus = null;
    const activeDoc = root.ownerDocument || globalThis.document;
    const activeEl = activeDoc?.activeElement;
    const activeModal =
      activeEl && typeof activeEl.closest === 'function'
        ? activeEl.closest('[data-role="mode-modal"], [data-role="pattern-guide"]')
        : null;
    if (
      activeModal &&
      (typeof root.contains !== 'function' || root.contains(activeEl))
    ) {
      const role = activeModal.dataset?.role;
      if (role === 'mode-modal' || role === 'pattern-guide') {
        let selector = null;
        const act = activeEl.dataset?.act;
        if (act) {
          const identity = [
            ['presetId', 'data-preset-id'],
            ['format', 'data-format'],
            ['variant', 'data-variant'],
            ['red', 'data-red'],
            ['guideTab', 'data-guide-tab'],
            ['tab', 'data-tab'],
          ]
            .map(([prop, attr]) => {
              const value = activeEl.dataset?.[prop];
              return value === undefined ? '' : `[${attr}="${String(value).replace(/"/g, '\\"')}"]`;
            })
            .join('');
          selector = `[data-act="${String(act).replace(/"/g, '\\"')}"]${identity}`;
        }
        savedModalFocus = { role, selector };
      }
    }

    // Rivers are scrollable. Snapshot whether each was pinned to the newest
    // discard before the DOM is rebuilt, so a manual scroll-up is not stolen.
    const savedRiverEls =
      typeof root.querySelectorAll === 'function'
        ? [...root.querySelectorAll('.spa-mj-river, .spa-mj-yr-tiles')]
        : [root.querySelector?.('.spa-mj-yr-tiles') || root.querySelector?.('.spa-mj-river')].filter(Boolean);
    const savedRiverScrolls = savedRiverEls.map((el) => ({
      scrollTop: el.scrollTop || 0,
      atBottom:
        typeof el.scrollHeight !== 'number' ||
        el.scrollHeight - (el.scrollTop || 0) - (el.clientHeight || 0) <= 6,
    }));

    const advisorEnabled = state.settings.showAdvisor !== false;
    const advisorVisibleCounts = advisorEnabled
      ? (playerVisibleCounts || buildPlayerVisibleCounts(state))
      : null;
    const advisorRiichiStatus = advisorEnabled && isRiichiMode() ? riichiStatusFor(0) : null;
    const advice = advisorEnabled && state.phase !== 'round_over'
      ? memoizeHint(
          advisorCache,
          hintSignature(
            preset,
            state,
            advisorVisibleCounts,
            `adv:${state.discardSeq}:${state.pendingReaction ? `${state.pendingReaction.kind}:${state.pendingReaction.tile}:${state.pendingReaction.choicesBySeat?.[0] ? 1 : 0}` : '0'}:${(state.dingqueSuits || []).join(',')}:${(state.wonSeats || []).join(',')}:${(state.riichiSeats || []).join(',')}:${guobiaoDiffanHint?.maxFan ?? '-'}`,
          ),
          () => getMahjongAdvice(state, preset, {
            legalTurnActions,
            discardHintsMap,
            readyWaits,
            diffanHint: guobiaoDiffanHint,
            riichiStatus: advisorRiichiStatus,
            visibleCounts: advisorVisibleCounts,
          }),
        )
      : null;

    const topOverlaysHtml = renderTopOverlays();
    const headOverlay = renderHeadOverlay(discardHintsMap, readyWaits, playerVisibleCounts, legalTurnActions, guobiaoDiffanHint, advice);
    const onboardingHtml = renderOnboardingBanner(landscape);
    const advisorHtml = renderAdvisorStrip(advice);
    const result = !settlementHtml ? '' : ui.resultHidden
      ? '<button type="button" class="spa-btn spa-btn-primary spa-mj-show-result" data-act="show-result">查看结算</button>'
      : `<div class="spa-result${landscape ? ' spa-mj-ls-modal' : ''}" role="dialog" aria-modal="true" aria-label="麻将结算">${settlementHtml}</div>`;

    if (landscape) {
      root.innerHTML = `
          <div class="spa-mj-ls-top spa-mj-status-wrap">
            ${renderStatusBarHtml(true)}
            ${topOverlaysHtml}
          </div>
          <div class="spa-mj-ls-middle">
            <div class="spa-mj-ls-side">${renderOpponentCard(3, { showRiver: true, reserveMeldSlot: true, selectedTileId })}</div>
            <div class="spa-mj-ls-center">
              ${renderRiichiDoraStrip(state)}
              <div class="spa-mj-ls-rivers">
                ${renderOpponentCard(2, { showRiver: true, reserveMeldSlot: false, isLandscapeAcross: true, selectedTileId })}
                ${renderYourRiverRowHtml(selectedTileId)}
              </div>
              ${advisorHtml}
              ${onboardingHtml}
            </div>
            <div class="spa-mj-ls-side">${renderOpponentCard(1, { showRiver: true, reserveMeldSlot: true, selectedTileId })}</div>
          </div>
          ${renderPlayerSection(discardHintsMap, readyWaits, true, headOverlay, guobiaoDiffanHint, advice)}
          ${result}
          ${guideHtml}
          ${modeModalHtml}
        `;
    } else {
      root.innerHTML = `
          <div class="spa-mj-status-wrap">
            ${renderStatusBarHtml(false)}
            ${topOverlaysHtml}
          </div>
          ${renderRiichiDoraStrip(state)}
          ${onboardingHtml}
          ${renderOpponentsColumns(selectedTileId)}
          ${renderYourRiverRowHtml(selectedTileId)}
          ${advisorHtml}
          ${result}
          ${renderPlayerSection(discardHintsMap, readyWaits, false, headOverlay, guobiaoDiffanHint, advice)}
          ${guideHtml}
          ${modeModalHtml}
        `;
    }

    if (savedBodyScrollTop !== null && bodyEl) {
      bodyEl.scrollTop = savedBodyScrollTop;
    }
    if (savedSettleScrollTop !== null && typeof root.querySelector === 'function') {
      const nextSettleEl = root.querySelector('[data-role="settlement"]');
      if (nextSettleEl && typeof nextSettleEl.scrollTop === 'number') {
        nextSettleEl.scrollTop = savedSettleScrollTop;
      }
    }
    if (savedModeBodyScrollTop !== null && typeof root.querySelector === 'function') {
      const nextModeBody = root.querySelector('.spa-mj-mode-body');
      if (nextModeBody && typeof nextModeBody.scrollTop === 'number') {
        nextModeBody.scrollTop = savedModeBodyScrollTop;
      }
    }
    if (savedGuideBodyScrollTop !== null && typeof root.querySelector === 'function') {
      const nextGuideBody = root.querySelector('.spa-mj-guide-body');
      if (nextGuideBody && typeof nextGuideBody.scrollTop === 'number') {
        nextGuideBody.scrollTop = savedGuideBodyScrollTop;
      }
    }
    if (savedModalFocus && typeof root.querySelector === 'function') {
      const modalEl = root.querySelector(`[data-role="${savedModalFocus.role}"]`);
      let focusTarget = null;
      if (modalEl && savedModalFocus.selector) {
        focusTarget =
          modalEl.querySelector?.(savedModalFocus.selector) ||
          root.querySelector(`[data-role="${savedModalFocus.role}"] ${savedModalFocus.selector}`);
      } else if (modalEl) {
        focusTarget = modalEl;
      }
      focusTarget?.focus?.({ preventScroll: true });
    }

    // Rivers only follow the newest discard when they overflow; otherwise keep
    // the player's manual scroll offset.
    const riverEls =
      typeof root.querySelectorAll === 'function'
        ? [...root.querySelectorAll('.spa-mj-river, .spa-mj-yr-tiles')]
        : [root.querySelector('.spa-mj-yr-tiles') || root.querySelector('.spa-mj-river')].filter(Boolean);
    riverEls.forEach((riverEl, idx) => {
      if (
        !riverEl ||
        typeof riverEl.scrollHeight !== 'number' ||
        riverEl.scrollHeight <= (riverEl.clientHeight || 0) + 2
      ) {
        return;
      }
      const prev = savedRiverScrolls[idx];
      if (!prev || prev.atBottom) {
        riverEl.scrollTop = riverEl.scrollHeight;
      } else {
        riverEl.scrollTop = Math.min(
          prev.scrollTop || 0,
          Math.max(0, riverEl.scrollHeight - (riverEl.clientHeight || 0)),
        );
      }
    });

    // Consume one-shot shake cues after mounting fresh DOM
    ui.pendingShake = { rx: false, wait: false, tileIdx: null };
  }

  return {
    renderRoot,
    renderStatusBarHtml,
    renderOpponentCard,
    renderOpponentsColumns,
    renderYourRiverRowHtml,
    renderOnboardingBanner,
    renderTenpaiPopover,
    renderActionBar,
    renderWaitPopover,
    renderTopOverlays,
    renderHeadOverlay,
    renderRiichiPopover,
    renderPlayerSection,
  };
}