/**
 * CatCart personal records museum & optional global leaderboard UI renderer.
 *
 * Pure markup generators (no direct DOM/network side effects). Strictly
 * omits all leaderboard controls, sharing buttons, and network copy when
 * `leaderboardEnabled` is false.
 */

const shellQuery = new URL(import.meta.url).search;
const { MAX_HIGHLIGHTS, formatDuration, formatSeconds, normalizeRecords } = await import(
  new URL(`./records.js${shellQuery}`, import.meta.url).href
);

export const LEADERBOARD_GAME_FILTERS = Object.freeze([
  Object.freeze({
    id: 'mahjong',
    label: '麻将',
    metric: 'fan',
    subs: Object.freeze([
      Object.freeze({ id: 'guobiao', label: '国标' }),
      Object.freeze({ id: 'riichi', label: '立直' }),
      Object.freeze({ id: 'sichuan', label: '四川' }),
      Object.freeze({ id: 'hometown', label: '大众' }),
    ]),
  }),
  Object.freeze({
    id: 'minesweeper',
    label: '扫雷',
    metric: 'time',
    subs: Object.freeze([
      Object.freeze({ id: 'beginner', label: '初级' }),
      Object.freeze({ id: 'intermediate', label: '中级' }),
      Object.freeze({ id: 'expert', label: '高级' }),
      Object.freeze({ id: 'master', label: '大师' }),
      Object.freeze({ id: 'hell', label: '地狱' }),
      Object.freeze({ id: 'nightmare', label: '噩梦' }),
    ]),
  }),
  Object.freeze({
    id: 'sudoku',
    label: '数独',
    metric: 'time',
    subs: Object.freeze([
      Object.freeze({ id: 'easy', label: '简单' }),
      Object.freeze({ id: 'medium', label: '中等' }),
      Object.freeze({ id: 'hard', label: '困难' }),
      Object.freeze({ id: 'expert', label: '专家' }),
    ]),
  }),
  Object.freeze({
    id: 'spider',
    label: '蜘蛛',
    metric: 'time',
    subs: Object.freeze([
      Object.freeze({ id: '1suit', label: '单花色' }),
      Object.freeze({ id: '2suit', label: '双花色' }),
      Object.freeze({ id: '4suit', label: '四花色' }),
    ]),
  }),
  Object.freeze({ id: 'freecell', label: '空当', metric: 'time' }),
  Object.freeze({
    id: 'texasholdem',
    label: '德州',
    metric: 'chips',
    subs: Object.freeze([
      Object.freeze({ id: 'standard', label: '标准4人' }),
      Object.freeze({ id: 'headsup', label: '单挑' }),
    ]),
  }),
  Object.freeze({ id: 'blackjack', label: '21点', metric: 'streak' }),
  Object.freeze({ id: '2048', label: '2048', metric: 'score' }),
  Object.freeze({ id: 'tetris', label: '方块', metric: 'score' }),
  Object.freeze({ id: 'watersort', label: '倒水瓶', metric: 'level' }),
  Object.freeze({
    id: 'snake',
    label: '贪吃蛇',
    metric: 'score',
    subs: Object.freeze([
      Object.freeze({ id: 'classic', label: '经典撞墙' }),
      Object.freeze({ id: 'wrap', label: '穿墙' }),
    ]),
  }),
  Object.freeze({
    id: 'catnest',
    label: '猫窝物语',
    metric: 'manor',
    subs: Object.freeze([
      Object.freeze({ id: 'level', label: '庄园等级' }),
      Object.freeze({ id: 'wealth', label: '财富经营' }),
      Object.freeze({ id: 'chef', label: '大厨' }),
      Object.freeze({ id: 'fishking', label: '鱼王' }),
    ]),
  }),
  Object.freeze({
    id: 'monopoly', label: '大富翁', metric: 'assets',
    subs: Object.freeze([
      Object.freeze({ id: 'taiwan', label: '宝岛环游' }),
      Object.freeze({ id: 'gba', label: '粤港澳琼' }),
      Object.freeze({ id: 'china', label: '华夏神州' }),
    ]),
  }),
  Object.freeze({
    id: 'go',
    label: '围棋',
    metric: 'streak',
    subs: Object.freeze([
      Object.freeze({ id: '9x9_easy', label: '9路·入门', diff: 'easy' }),
      Object.freeze({ id: '9x9_medium', label: '9路·进阶', diff: 'medium' }),
      Object.freeze({ id: '9x9_hard', label: '9路·高手', diff: 'hard' }),
      Object.freeze({ id: '13x13_easy', label: '13路·入门', diff: 'easy' }),
      Object.freeze({ id: '13x13_medium', label: '13路·进阶', diff: 'medium' }),
      Object.freeze({ id: '13x13_hard', label: '13路·高手', diff: 'hard' }),
      Object.freeze({ id: '19x19_easy', label: '19路·入门', diff: 'easy' }),
      Object.freeze({ id: '19x19_medium', label: '19路·进阶', diff: 'medium' }),
      Object.freeze({ id: '19x19_hard', label: '19路·高手', diff: 'hard' }),
    ]),
  }),
  Object.freeze({
    id: 'gomoku',
    label: '五子棋',
    metric: 'streak',
    subs: Object.freeze([
      Object.freeze({ id: 'standard_easy', label: '标准·入门', diff: 'easy' }),
      Object.freeze({ id: 'standard_medium', label: '标准·进阶', diff: 'medium' }),
      Object.freeze({ id: 'standard_hard', label: '标准·高手', diff: 'hard' }),
      Object.freeze({ id: 'renju_easy', label: '禁手·入门', diff: 'easy' }),
      Object.freeze({ id: 'renju_medium', label: '禁手·进阶', diff: 'medium' }),
      Object.freeze({ id: 'renju_hard', label: '禁手·高手', diff: 'hard' }),
    ]),
  }),
]);

export const FUN_BOARD_FILTERS = Object.freeze([
  Object.freeze({ id: 'wall', label: '全服大胡墙' }),
  Object.freeze({ id: 'playtime', label: '肝帝时长榜' }),
  Object.freeze({ id: 'slowest', label: '还有人比我慢吗' }),
]);

const DEFAULT_GAME_NAMES = Object.freeze({
  mahjong: '麻将全集',
  '2048': '2048',
  minesweeper: '扫雷',
  freecell: '空当接龙',
  sudoku: '数独',
  spider: '蜘蛛纸牌',
  tetris: '俄罗斯方块',
  watersort: '倒水瓶',
  snake: '贪吃蛇',
  texasholdem: '德州扑克',
  blackjack: '21点',
  catnest: '猫窝物语',
  monopoly: '大富翁',
  go: '围棋',
  gomoku: '五子棋',
});

const GAME_BADGE_PLATES = Object.freeze({
  mahjong: ['#2c5141', '#172e24'],
  '2048': ['#6e3f19', '#381e09'],
  minesweeper: ['#324554', '#1a2630'],
  freecell: ['#661b2a', '#380c15'],
  sudoku: ['#243c54', '#122130'],
  spider: ['#3f1b2e', '#220b17'],
  tetris: ['#342f54', '#1a172e'],
  watersort: ['#24474f', '#12272c'],
  snake: ['#344733', '#1a261a'],
  texasholdem: ['#1d4034', '#0e221b'],
  blackjack: ['#4c2128', '#280e13'],
  catnest: ['#2e4a38', '#16271c'],
  monopoly: ['#3c3449', '#241e31'],
  go: ['#4c3720', '#281b0d'],
  gomoku: ['#463222', '#24180e'],
});

function badgePlateStyle(gameId) {
  const pair = GAME_BADGE_PLATES[gameId];
  if (!pair) return '';
  return ` style="--spa-badge-bg:${pair[0]};--spa-badge-border:${pair[1]};background:${pair[0]};border-color:${pair[1]};"`;
}

function dedupeSubText(subText, metricText) {
  const s = String(subText || '').trim();
  const m = String(metricText || '').trim();
  if (!s || !m) return s;
  if (s === m) return '';
  if (s.endsWith(m)) {
    const trimmed = s.slice(0, -m.length).replace(/[\s·|,-]+$/, '').trim();
    return trimmed;
  }
  return s;
}
const DEFAULT_ESCAPE = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const DEFAULT_ICON = () => '';
const DEFAULT_BADGE = () => '';
const DEFAULT_TILE_SVG = (tileId) => `<span class="spa-rec-tile-fallback">${Number(tileId)}</span>`;

function resolveCatalogMap(catalog) {
  const map = new Map();
  const list = [];
  if (Array.isArray(catalog)) {
    for (const item of catalog) {
      if (!item || typeof item.id !== 'string' || item.status === 'planned' || item.hidden) continue;
      if (map.has(item.id)) continue;
      map.set(item.id, item);
      list.push(item);
    }
  }
  if (list.length === 0) {
    for (const [id, name] of Object.entries(DEFAULT_GAME_NAMES)) {
      const entry = { id, name, status: 'ready' };
      map.set(id, entry);
      list.push(entry);
    }
  }
  return { map, list };
}

function getGameDisplayName(gameId, catalogMap) {
  return catalogMap.get(gameId)?.name || DEFAULT_GAME_NAMES[gameId] || gameId;
}

function formatDateLabel(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  try {
    const d = new Date(n);
    const m = d.getMonth() + 1;
    const day = d.getDate();
    return `${m}月${day}日`;
  } catch (_) {
    return '';
  }
}

function hasNum(v) {
  return v !== null && v !== undefined && Number.isFinite(Number(v));
}

function resolveWatersortCleared(entry) {
  if (!entry) return 0;
  if (hasNum(entry.clearedLevels) && Number(entry.clearedLevels) > 0) {
    return Number(entry.clearedLevels);
  }
  if (hasNum(entry.wins) && Number(entry.wins) > 0) {
    return Number(entry.wins);
  }
  if (hasNum(entry.bestLevel) && Number(entry.bestLevel) > 1) {
    return Number(entry.bestLevel) - 1;
  }
  return 0;
}

function pickHighestClearedSub(gameId, entry) {
  if (!entry || !entry.subs || typeof entry.subs !== 'object') return null;
  const meta = LEADERBOARD_GAME_FILTERS.find((g) => g.id === gameId);
  if (!meta?.subs || meta.subs.length === 0) return null;
  for (let i = meta.subs.length - 1; i >= 0; i -= 1) {
    const sm = meta.subs[i];
    const sub = entry.subs[sm.id];
    if (!sub) continue;
    const hasTime = hasNum(sub.bestTimeSec);
    const wins = Number(sub.wins) || 0;
    if (!hasTime && wins <= 0) continue;
    return {
      id: sm.id,
      label: sm.label,
      sec: hasTime ? Number(sub.bestTimeSec) : null,
      wins,
    };
  }
  return null;
}

function formatHighestClearedSubText(bestSub) {
  if (!bestSub) return '';
  if (bestSub.sec !== null) return `${bestSub.label} ${formatSeconds(bestSub.sec)}`;
  return `${bestSub.label} ${bestSub.wins}胜`;
}

function formatGameBestSummary(gameId, entry) {
  if (!entry) return '暂无纪录';
  if (gameId === 'monopoly' && entry.bestScore) return '最高资产 ' + formatNum(entry.bestScore);
  if (gameId === 'catnest') {
    const m = entry.manor;
    const lv = Number(m?.level ?? entry.bestLevel) || 0;
    const gold = Number(m?.peakGold ?? entry.bestScore) || 0;
    if (lv > 0 && gold > 0) return `Lv.${lv} · 最高 ${formatNum(gold)}金`;
    if (lv > 0) return `Lv.${lv}`;
    if (gold > 0) return `最高 ${formatNum(gold)}金`;
    if (entry.bestLabel) return entry.bestLabel;
    return '暂无纪录';
  }
  if (gameId === 'watersort') {
    const cleared = resolveWatersortCleared(entry);
    if (cleared > 0) return `已通 ${cleared} 关`;
    if ((hasNum(entry.played) && Number(entry.played) > 0) || (hasNum(entry.playMs) && Number(entry.playMs) > 0)) {
      return `已玩 ${Number(entry.played) || 1} 局`;
    }
    return '暂无纪录';
  }
  if (gameId === 'blackjack') {
    if (hasNum(entry.bestStreak) && Number(entry.bestStreak) > 0) return `最长 ${Number(entry.bestStreak)} 连胜`;
  }
  if (gameId === 'go' || gameId === 'gomoku') {
    const meta = LEADERBOARD_GAME_FILTERS.find((g) => g.id === gameId);
    const diffRank = { hard: 3, medium: 2, easy: 1 };
    if (meta?.subs && entry.subs && typeof entry.subs === 'object') {
      let bestPick = null;
      for (let i = 0; i < meta.subs.length; i += 1) {
        const sm = meta.subs[i];
        const sub = entry.subs[sm.id];
        if (!sub) continue;
        const w = Number(sub.wins) || 0;
        const st = hasNum(sub.bestStreak) && Number(sub.bestStreak) > 0 ? Number(sub.bestStreak) : 0;
        if (w <= 0 && st <= 0) continue;
        const dScore = diffRank[sm.diff] || 1;
        const rankTuple = [dScore, st || (w > 0 ? 1 : 0), i];
        if (
          !bestPick ||
          rankTuple[0] > bestPick.rankTuple[0] ||
          (rankTuple[0] === bestPick.rankTuple[0] && rankTuple[1] > bestPick.rankTuple[1]) ||
          (rankTuple[0] === bestPick.rankTuple[0] && rankTuple[1] === bestPick.rankTuple[1] && rankTuple[2] > bestPick.rankTuple[2])
        ) {
          bestPick = { sm, sub, w, st, rankTuple };
        }
      }
      if (bestPick) {
        return bestPick.st > 0
          ? `${bestPick.sm.label} ${bestPick.st}连胜`
          : `${bestPick.sm.label} ${bestPick.w}胜`;
      }
    }
    if (hasNum(entry.wins) && Number(entry.wins) > 0) {
      return `${Number(entry.wins)} 胜`;
    }
    if ((hasNum(entry.played) && Number(entry.played) > 0) || (hasNum(entry.playMs) && Number(entry.playMs) > 0)) {
      return `已玩 ${Number(entry.played) || 1} 局`;
    }
    return '暂无纪录';
  }
  if (gameId === 'texasholdem') {
    if (hasNum(entry.bestScore) && Number(entry.bestScore) > 0) return `最高 ${Number(entry.bestScore)} 筹码`;
  }
  if (gameId === 'freecell') {
    if (hasNum(entry.wins) && Number(entry.wins) > 0) {
      const t = hasNum(entry.bestTimeSec) ? ` · 最快 ${formatSeconds(entry.bestTimeSec)}` : '';
      return `${Number(entry.wins)} 胜${t}`;
    }
    if (hasNum(entry.bestTimeSec)) return `最快 ${formatSeconds(entry.bestTimeSec)}`;
  }
  if (gameId === 'minesweeper' || gameId === 'sudoku' || gameId === 'spider') {
    const bestSub = pickHighestClearedSub(gameId, entry);
    if (bestSub) return formatHighestClearedSubText(bestSub);
    if (gameId === 'spider') {
      if (hasNum(entry.wins) && Number(entry.wins) > 0) {
        const t = hasNum(entry.bestTimeSec) ? ` · 最快 ${formatSeconds(entry.bestTimeSec)}` : '';
        return `${Number(entry.wins)} 胜${t}`;
      }
    }
    if (hasNum(entry.bestTimeSec)) {
      return `最快 ${formatSeconds(entry.bestTimeSec)}`;
    }
  }
  if (hasNum(entry.bestScore) && Number(entry.bestScore) > 0) return `最高 ${Number(entry.bestScore)} 分`;
  if (hasNum(entry.bestTimeSec)) return `最快 ${formatSeconds(entry.bestTimeSec)}`;
  if (hasNum(entry.bestLevel) && Number(entry.bestLevel) > 0) return `最高第 ${Number(entry.bestLevel)} 关`;
  if (hasNum(entry.bestStreak) && Number(entry.bestStreak) > 0) return `最长 ${Number(entry.bestStreak)} 连胜`;
  if (entry.bestLabel) return entry.bestLabel;
  if (hasNum(entry.wins) && Number(entry.wins) > 0) return `${Number(entry.wins)} 胜`;
  if ((hasNum(entry.played) && Number(entry.played) > 0) || (hasNum(entry.playMs) && Number(entry.playMs) > 0)) {
    return `已玩 ${Number(entry.played) || 1} 局`;
  }
  return '暂无纪录';
}

function renderHighlightTilesHtml(highlight, renderTileSvg, escapeHtml) {
  const melds = Array.isArray(highlight.melds) ? highlight.melds : [];
  const rawHandTiles = Array.isArray(highlight.handTiles) ? highlight.handTiles : [];
  const winTile = highlight.winTile !== null && highlight.winTile !== undefined ? highlight.winTile : null;

  let handTiles = rawHandTiles;
  const logicalTotal = rawHandTiles.length + melds.length * 3;
  if (winTile !== null && (rawHandTiles.length >= 14 || logicalTotal >= 14)) {
    const idx = rawHandTiles.lastIndexOf(winTile);
    if (idx >= 0) {
      handTiles = rawHandTiles.slice();
      handTiles.splice(idx, 1);
    }
  }

  const meldsHtml = melds
    .map((m) => {
      const tiles = (m.tiles || [])
        .map((t) => renderTileSvg(t, { size: 'mini' }))
        .join('');
      return `<span class="spa-rec-mj-meld" title="${escapeHtml(m.type || '')}">${tiles}</span>`;
    })
    .join('');

  const handHtml = handTiles
    .map((t) => renderTileSvg(t, { size: 'mini' }))
    .join('');

  const winHtml = winTile !== null
    ? `<span class="spa-rec-mj-win" title="胡牌张"><span class="spa-rec-mj-win-tag">胡</span>${renderTileSvg(winTile, { size: 'mini' })}</span>`
    : '';

  if (!meldsHtml && !handHtml && !winHtml) return '';

  return `
    <div class="spa-rec-mj-tiles">
      ${meldsHtml ? `<span class="spa-rec-mj-melds">${meldsHtml}</span>` : ''}
      ${handHtml ? `<span class="spa-rec-mj-hand">${handHtml}</span>` : ''}
      ${winHtml}
    </div>
  `;
}

const STAR_FILLED_SVG =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';

const HL_RULE_FILTERS = Object.freeze([
  Object.freeze({ id: 'all', label: '全部' }),
  Object.freeze({ id: 'guobiao', label: '国标' }),
  Object.freeze({ id: 'riichi', label: '立直' }),
  Object.freeze({ id: 'sichuan', label: '四川' }),
  Object.freeze({ id: 'hometown', label: '大众' }),
]);

function inferHlPresetId(h) {
  if (h?.presetId) return h.presetId;
  const pn = String(h?.presetName || '');
  if (pn.includes('立直') || pn.includes('日麻')) return 'riichi';
  if (pn.includes('四川') || pn.includes('川麻') || pn.includes('血战')) return 'sichuan';
  if (pn.includes('大众') || pn.includes('家乡')) return 'hometown';
  return 'guobiao';
}

function renderMahjongHighlightCard(highlight, { showShareBtn, showRemoveBtn = false, renderTileSvg, iconSvg, escapeHtml }) {
  const fans = Array.isArray(highlight.fans) ? highlight.fans : [];
  const fanTags = fans
    .map((name) => `<span class="spa-rec-fan-pill">${escapeHtml(name)}</span>`)
    .join('');
  const scoreSign = highlight.scoreDelta >= 0 ? '+' : '';
  const winMode = highlight.isSelfDraw ? '自摸' : '点炮';
  const dateText = formatDateLabel(highlight.createdAt);

  const shareActionHtml = showShareBtn
    ? `<button type="button" class="spa-btn spa-btn-sm spa-rec-share-btn ${highlight.shared ? 'is-shared' : ''}" data-rec-act="toggle-share" data-highlight-id="${escapeHtml(highlight.id)}">${highlight.shared ? '已晒上墙 · 撤回' : '晒上全服墙'}</button>`
    : '';
  const removeBtnHtml = showRemoveBtn
    ? `<button type="button" class="spa-rec-hl-star" data-rec-act="remove-highlight" data-highlight-id="${escapeHtml(highlight.id)}" title="已收藏，点击取消收藏" aria-label="取消收藏">${STAR_FILLED_SVG}</button>`
    : '';

  return `
    <article class="spa-rec-hl-card ${highlight.shared ? 'is-shared-card' : ''}" data-highlight-id="${escapeHtml(highlight.id)}">
      <div class="spa-rec-hl-head">
        <div class="spa-rec-hl-title">
          <strong>${escapeHtml(highlight.presetName || '麻将')}</strong>
          <span class="spa-pill spa-rec-hl-fan">${Number(highlight.fanTotal) || 0}番</span>
          <span class="spa-rec-hl-mode">${winMode}</span>
          ${dateText ? `<span class="spa-muted">${escapeHtml(dateText)}</span>` : ''}
        </div>
        <div class="spa-rec-hl-head-r">
          <strong class="spa-rec-hl-score">${scoreSign}${Number(highlight.scoreDelta) || 0}分</strong>
          ${removeBtnHtml}
        </div>
      </div>
      ${renderHighlightTilesHtml(highlight, renderTileSvg, escapeHtml)}
      ${fanTags || shareActionHtml ? `
        <div class="spa-rec-hl-foot">
          <div class="spa-rec-fan-list">${fanTags}</div>
          ${shareActionHtml}
        </div>
      ` : ''}
    </article>
  `;
}

function formatPct(num, den) {
  const n = Number(num) || 0;
  const d = Number(den) || 0;
  if (d <= 0) return '--';
  const pct = Math.min(100, (n / d) * 100);
  return `${Math.round(pct)}%`;
}

function formatNum(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '--';
  return n.toLocaleString('en-US');
}

function buildSubTableData(gameId, stat, highlights = [], { showDefaultSubs = false } = {}) {
  const filterMeta = LEADERBOARD_GAME_FILTERS.find((g) => g.id === gameId);
  if (!filterMeta || !Array.isArray(filterMeta.subs) || filterMeta.subs.length === 0) return null;
  const subsObj = stat && typeof stat.subs === 'object' ? stat.subs : {};
  const hlList = Array.isArray(highlights) ? highlights : [];
  const rows = [];
  if (gameId === 'monopoly') {
    for (const { id, label } of filterMeta.subs) {
      const sub = subsObj[id];
      if (sub) rows.push([label, String(sub.played), String(sub.wins), formatNum(sub.bestScore)]);
    }
    return rows.length ? { headers: ['地图', '局数', '胜场', '最高资产'], rows, goldCol: 3 } : null;
  }

  if (gameId === 'mahjong') {
    for (const sm of filterMeta.subs) {
      const sub = subsObj[sm.id];
      const presetHls = hlList
        .filter((h) => inferHlPresetId(h) === sm.id)
        .sort((a, b) => (Number(b.fanTotal) || 0) - (Number(a.fanTotal) || 0) || (Number(b.scoreDelta) || 0) - (Number(a.scoreDelta) || 0));
      const bestHl = presetHls[0] || null;
      const w = Number(sub?.wins) || 0;
      const pl = Number(sub?.played) || 0;
      const subFan = Number(sub?.bestFan) || 0;
      const hlFan = Number(bestHl?.fanTotal) || 0;
      const hlSc = Number(bestHl?.scoreDelta) || 0;
      const subSc = Number(sub?.bestScore) || 0;
      if (w === 0 && pl === 0 && subFan === 0 && hlFan === 0 && subSc === 0 && hlSc === 0) continue;
      let peak = '--';
      if (bestHl && hlFan >= subFan && (hlFan > 0 || hlSc > 0)) {
        if (hlFan > 0 && hlSc > 0) peak = `${hlFan}番 +${hlSc}`;
        else if (hlFan > 0) peak = `${hlFan}番`;
        else peak = `+${hlSc}分`;
      } else if (subFan > 0) {
        const pairedSc = Number(sub?.bestFanScore) || 0;
        peak = pairedSc > 0 ? `${subFan}番 +${pairedSc}` : `${subFan}番`;
      } else if (subSc > 0) {
        peak = `+${subSc}分`;
      }
      rows.push([sm.label, `${w} / ${pl}`, formatPct(w, pl), peak]);
    }
    return rows.length ? { headers: ['玩法', '胡 / 局', '胡牌率', '最高单局'], rows, goldCol: 3 } : null;
  }

  if (gameId === 'minesweeper') {
    for (const sm of filterMeta.subs) {
      const sub = subsObj[sm.id];
      if (!sub) continue;
      const w = Number(sub.wins) || 0;
      const pl = Math.max(Number(sub.played) || 0, w);
      const hasT = hasNum(sub.bestTimeSec);
      if (w === 0 && pl === 0 && !hasT) continue;
      rows.push([
        sm.label,
        `${w} / ${pl}`,
        hasT ? formatSeconds(sub.bestTimeSec) : '--',
        hasNum(sub.slowestTimeSec) ? formatSeconds(sub.slowestTimeSec) : '--',
      ]);
    }
    return rows.length ? { headers: ['难度', '胜 / 局', '最快', '最慢'], rows, goldCol: 2 } : null;
  }

  if (gameId === 'sudoku') {
    for (const sm of filterMeta.subs) {
      const sub = subsObj[sm.id];
      if (!sub) continue;
      const w = Number(sub.wins) || 0;
      const hasT = hasNum(sub.bestTimeSec);
      if (w === 0 && !hasT) continue;
      rows.push([
        sm.label,
        `${w || 1} 局`,
        hasT ? formatSeconds(sub.bestTimeSec) : '--',
        hasNum(sub.slowestTimeSec) ? formatSeconds(sub.slowestTimeSec) : '--',
      ]);
    }
    return rows.length ? { headers: ['难度', '通关', '最快', '最慢'], rows, goldCol: 2 } : null;
  }

  if (gameId === 'spider') {
    for (const sm of filterMeta.subs) {
      const sub = subsObj[sm.id];
      if (!sub) continue;
      const w = Number(sub.wins) || 0;
      const pl = Math.max(Number(sub.played) || 0, w);
      const hasT = hasNum(sub.bestTimeSec);
      if (w === 0 && pl === 0 && !hasT) continue;
      rows.push([
        sm.label,
        `${w} / ${pl}`,
        hasT ? formatSeconds(sub.bestTimeSec) : '--',
        hasNum(sub.bestMoves) && Number(sub.bestMoves) > 0 ? `${Number(sub.bestMoves)} 步` : '--',
      ]);
    }
    return rows.length ? { headers: ['花色', '胜 / 局', '最快', '最少步数'], rows, goldCol: 2 } : null;
  }

  if (gameId === 'texasholdem') {
    for (const sm of filterMeta.subs) {
      const sub = subsObj[sm.id];
      if (!sub) continue;
      const w = Number(sub.wins) || 0;
      const pl = Math.max(Number(sub.played) || 0, w);
      const sc = hasNum(sub.bestScore) && Number(sub.bestScore) > 0 ? Number(sub.bestScore) : 0;
      if (w === 0 && pl === 0 && sc === 0) continue;
      rows.push([
        sm.label,
        `${w} / ${pl}`,
        sc > 0 ? formatNum(sc) : '--',
        sub.bestHand || '--',
      ]);
    }
    return rows.length ? { headers: ['桌型', '胜 / 手', '最高筹码', '最大牌型'], rows, goldCol: 2 } : null;
  }

  if (gameId === 'snake') {
    for (const sm of filterMeta.subs) {
      const sub = subsObj[sm.id];
      if (!sub) continue;
      const pl = Number(sub.played) || 0;
      const sc = hasNum(sub.bestScore) && Number(sub.bestScore) > 0 ? Number(sub.bestScore) : 0;
      const len = hasNum(sub.bestLength) && Number(sub.bestLength) > 0 ? Number(sub.bestLength) : 0;
      if (pl === 0 && sc === 0 && len === 0) continue;
      rows.push([
        sm.label,
        `${pl || (sc > 0 ? 1 : 0)} 局`,
        sc > 0 ? `${sc} 分` : '--',
        len > 0 ? `${len} 节` : '--',
      ]);
    }
    return rows.length ? { headers: ['模式', '局数', '最高分', '最长蛇身'], rows, goldCol: 2 } : null;
  }

  if (gameId === 'go' || gameId === 'gomoku') {
    const defaultIds = gameId === 'go'
      ? new Set(['9x9_easy', '9x9_medium', '9x9_hard'])
      : new Set(['standard_easy', 'standard_medium', 'standard_hard']);
    for (const sm of filterMeta.subs) {
      const sub = subsObj[sm.id];
      const w = Number(sub?.wins) || 0;
      const pl = Math.max(Number(sub?.played) || 0, w);
      const st = hasNum(sub?.bestStreak) && Number(sub.bestStreak) > 0 ? Number(sub.bestStreak) : 0;
      const mv = hasNum(sub?.bestMoves) && Number(sub.bestMoves) > 0 ? Number(sub.bestMoves) : 0;
      const hasAny = w > 0 || pl > 0 || st > 0 || mv > 0;
      if (!hasAny && !(showDefaultSubs && defaultIds.has(sm.id))) continue;
      rows.push([
        sm.label,
        `${w} / ${pl}`,
        st > 0 ? `${st} 连胜` : '--',
        mv > 0 ? `${mv} 手` : '--',
      ]);
    }
    return rows.length ? { headers: ['难度档位', '胜 / 局', '最长连胜', '最少胜手'], rows, goldCol: 2 } : null;
  }

  return null;
}

function renderSubTableHtml(tableData, escapeHtml, extraClass = '') {
  if (!tableData || !Array.isArray(tableData.rows) || tableData.rows.length === 0) return '';
  const cls = extraClass ? `spa-rec-sub-table ${extraClass}` : 'spa-rec-sub-table';
  const headHtml = `<div class="spa-rec-sub-tr is-th">${tableData.headers.map((h) => `<span>${escapeHtml(h)}</span>`).join('')}</div>`;
  const bodyHtml = tableData.rows
    .map((cells) => {
      const tds = cells
        .map((val, i) => {
          const c = i === 0 ? 'c-name' : (i === tableData.goldCol && val !== '--' ? 'c-gold' : (val === '--' ? 'c-muted' : ''));
          return `<span class="${c}">${escapeHtml(val)}</span>`;
        })
        .join('');
      return `<div class="spa-rec-sub-tr">${tds}</div>`;
    })
    .join('');
  return `<div class="spa-rec-sub-table-wrap"><div class="${cls}">${headHtml}${bodyHtml}</div></div>`;
}

function buildGameKpiItems(gameId, stat, highlights = []) {
  const s = stat || {};
  const wins = Number(s.wins) || 0;
  const played = Number(s.played) || 0;
  if (gameId === 'monopoly') return [
    { k: '胜场', v: String(wins) }, { k: '局数', v: String(played) },
    { k: '最高资产', v: s.bestScore ? formatNum(s.bestScore) : '--', gold: !!s.bestScore },
  ];
  if (gameId === 'catnest') {
    const m = s.manor || {};
    const lv = Number(m.level ?? s.bestLevel) || 0;
    const gold = Number(m.peakGold ?? s.bestScore) || 0;
    const rev = Number(m.totalRevenue) || 0;
    const sold = Number(m.totalSold) || 0;
    const fiveStar = Number(m.fiveStarRecipes) || 0;
    const kingKg = Number(m.heaviestKingKg) || 0;
    const kingCnt = Number(m.fishKingCount) || 0;
    return [
      { k: '庄园等级', v: lv > 0 ? `Lv.${lv}` : '--', gold: lv >= 2 },
      { k: '最高金币', v: gold > 0 ? `${formatNum(gold)}金` : '--', gold: gold > 300 },
      { k: '餐厅营收', v: `${formatNum(rev)}金`, gold: rev > 0 },
      { k: '累计售菜', v: `${formatNum(sold)}份` },
      { k: '5★菜谱', v: `${fiveStar}道`, gold: fiveStar > 0 },
      { k: '咪芽 / 证书', v: `${m.petCount || 0}只 / ${m.certCount || 0}张` },
      { k: '家具建/精', v: `${m.furnitureBuilt || 0} / ${m.furnitureRefined || 0}` },
      { k: '探险次数', v: `${m.expeditionRuns || 0}次` },
      { k: '残页 / 花色', v: `${m.shardCount || 0}/9 · ${m.coatCount || 0}/11` },
      { k: '鱼王条数', v: `${kingCnt}条` },
      { k: '最重鱼王', v: kingKg > 0 ? `${kingKg}kg` : '--', gold: kingKg > 0 },
      { k: '开荒天数', v: `${m.daysPlayed || 1}天` },
    ];
  }
  if (gameId === 'mahjong') {
    const bestFan = Math.max(
      Number(s.bestFan) || 0,
      ...highlights.map((h) => Number(h?.fanTotal) || 0),
    );
    return [
      { k: '总局数', v: `${played}` },
      { k: '胡牌率', v: formatPct(wins, played), gold: wins > 0 },
      { k: '自摸次数', v: `${Number(s.selfDraws) || 0}` },
      { k: '收藏大胡', v: bestFan > 0 ? `${highlights.length}把/${bestFan}番` : `${highlights.length} 把`, gold: highlights.length > 0 },
    ];
  }
  if (gameId === 'minesweeper') {
    const bestSub = pickHighestClearedSub('minesweeper', s);
    return [
      { k: '总局数', v: `${played}` },
      { k: '通关数', v: `${wins}` },
      { k: '胜率', v: formatPct(wins, played) },
      bestSub
        ? { k: '最高通关', v: formatHighestClearedSubText(bestSub), gold: true }
        : { k: '最快通关', v: hasNum(s.bestTimeSec) ? formatSeconds(s.bestTimeSec) : '--', gold: hasNum(s.bestTimeSec) },
    ];
  }
  if (gameId === 'sudoku') {
    const bestSub = pickHighestClearedSub('sudoku', s);
    return [
      { k: '总局数', v: `${played}` },
      { k: '通关数', v: `${wins}` },
      { k: '0失误局', v: `${Number(s.perfectWins) || 0}` },
      bestSub
        ? { k: '最高通关', v: formatHighestClearedSubText(bestSub), gold: true }
        : { k: '最快通关', v: hasNum(s.bestTimeSec) ? formatSeconds(s.bestTimeSec) : '--', gold: hasNum(s.bestTimeSec) },
    ];
  }
  if (gameId === 'spider') {
    const bestSub = pickHighestClearedSub('spider', s);
    return [
      { k: '总局数', v: `${played}` },
      { k: '胜场', v: `${wins}` },
      { k: '胜率', v: formatPct(wins, played) },
      bestSub
        ? { k: '最高通关', v: formatHighestClearedSubText(bestSub), gold: true }
        : { k: '最快通关', v: hasNum(s.bestTimeSec) ? formatSeconds(s.bestTimeSec) : '--', gold: hasNum(s.bestTimeSec) },
    ];
  }
  if (gameId === 'freecell') {
    return [
      { k: '胜率', v: formatPct(wins, played) },
      { k: '最快通关', v: hasNum(s.bestTimeSec) ? formatSeconds(s.bestTimeSec) : '--', gold: hasNum(s.bestTimeSec) },
      { k: '最少步数', v: hasNum(s.bestMoves) && Number(s.bestMoves) > 0 ? `${Number(s.bestMoves)} 步` : '--' },
      { k: '最慢通关', v: hasNum(s.slowestTimeSec) ? formatSeconds(s.slowestTimeSec) : '--' },
    ];
  }
  if (gameId === 'texasholdem') {
    return [
      { k: '总手数', v: `${played}` },
      { k: '胜率', v: formatPct(wins, played) },
      { k: '夺冠次数', v: `${Number(s.championships) || 0}` },
      { k: '最高筹码', v: hasNum(s.bestScore) && Number(s.bestScore) > 0 ? formatNum(s.bestScore) : '--', gold: Number(s.bestScore) > 0 },
    ];
  }
  if (gameId === 'blackjack') {
    return [
      { k: '胜率', v: formatPct(wins, played) },
      { k: '最长连胜', v: hasNum(s.bestStreak) && Number(s.bestStreak) > 0 ? `${Number(s.bestStreak)} 连胜` : '--', gold: Number(s.bestStreak) > 0 },
      { k: '天然BJ', v: `${Number(s.blackjacks) || 0} 次` },
      { k: '最高筹码', v: hasNum(s.bestScore) && Number(s.bestScore) > 0 ? formatNum(s.bestScore) : '--', gold: Number(s.bestScore) > 0 },
    ];
  }
  if (gameId === '2048') {
    return [
      { k: '最高分', v: hasNum(s.bestScore) && Number(s.bestScore) > 0 ? formatNum(s.bestScore) : '--', gold: Number(s.bestScore) > 0 },
      { k: '最大方块', v: hasNum(s.maxTile) && Number(s.maxTile) > 0 ? `${Number(s.maxTile)}` : '--', gold: Number(s.maxTile) >= 2048 },
      { k: '达2048', v: `${wins} 次` },
      { k: '总局数', v: `${played}` },
    ];
  }
  if (gameId === 'tetris') {
    return [
      { k: '最高分', v: hasNum(s.bestScore) && Number(s.bestScore) > 0 ? formatNum(s.bestScore) : '--', gold: Number(s.bestScore) > 0 },
      { k: '单局消行', v: hasNum(s.bestLines) && Number(s.bestLines) > 0 ? `${Number(s.bestLines)} 行` : '--' },
      { k: '最高等级', v: hasNum(s.bestLevel) && Number(s.bestLevel) > 0 ? `Lv.${Number(s.bestLevel)}` : '--' },
      { k: '四连消', v: `${Number(s.tetrises) || 0} 次`, gold: Number(s.tetrises) > 0 },
    ];
  }
  if (gameId === 'watersort') {
    const cleared = resolveWatersortCleared(s);
    return [
      { k: '已通关卡', v: cleared > 0 ? `已通 ${cleared} 关` : '--', gold: cleared > 0 },
      { k: '累计过关', v: `${wins} 关` },
      { k: '0撤回过关', v: `${Number(s.perfectWins) || 0} 关` },
    ];
  }
  if (gameId === 'snake') {
    return [
      { k: '总局数', v: `${played}` },
      { k: '最高分', v: hasNum(s.bestScore) && Number(s.bestScore) > 0 ? `${Number(s.bestScore)} 分` : '--', gold: Number(s.bestScore) > 0 },
      { k: '最长蛇身', v: hasNum(s.bestLength) && Number(s.bestLength) > 0 ? `${Number(s.bestLength)} 节` : '--' },
    ];
  }
  if (gameId === 'go' || gameId === 'gomoku') {
    const subsObj = s.subs && typeof s.subs === 'object' ? s.subs : {};
    const agg = {
      easy: { w: 0, p: 0, st: 0 },
      medium: { w: 0, p: 0, st: 0 },
      hard: { w: 0, p: 0, st: 0 },
    };
    const meta = LEADERBOARD_GAME_FILTERS.find((g) => g.id === gameId);
    for (const sm of meta?.subs || []) {
      const sub = subsObj[sm.id];
      if (!sub || !agg[sm.diff]) continue;
      const w = Number(sub.wins) || 0;
      const pl = Math.max(Number(sub.played) || 0, w);
      const st = Number(sub.bestStreak) || 0;
      agg[sm.diff].w += w;
      agg[sm.diff].p += pl;
      if (st > agg[sm.diff].st) agg[sm.diff].st = st;
    }
    const fmt = (d) => {
      if (d.p === 0) return '0 局';
      return d.st > 0 ? `${d.w}/${d.p} · ${d.st}连` : `${d.w}/${d.p} (${formatPct(d.w, d.p)})`;
    };
    return [
      { k: '入门 AI', v: fmt(agg.easy), gold: agg.easy.w > 0 },
      { k: '进阶 AI', v: fmt(agg.medium), gold: agg.medium.w > 0 },
      { k: '高手 AI', v: fmt(agg.hard), gold: agg.hard.w > 0 },
    ];
  }
  return [];
}

function renderGameKpiGridHtml(items, escapeHtml) {
  if (!Array.isArray(items) || items.length === 0) return '';
  const cols = items.length === 3 ? ' is-3col' : '';
  return `
    <div class="spa-rec-kpi-grid${cols}">
      ${items
        .map(
          (it) => `
        <div class="spa-rec-kpi-box">
          <span class="spa-rec-kpi-k">${escapeHtml(it.k)}</span>
          <strong class="spa-rec-kpi-v ${it.gold ? 'is-gold' : ''}">${escapeHtml(it.v)}</strong>
        </div>
      `,
        )
        .join('')}
    </div>
  `;
}

function renderMineTab({ rec, uiState = {}, showGlobal, catalogMap, catalogList, renderBadge, renderTileSvg, iconSvg, escapeHtml }) {
  const gameEntries = Object.entries(rec.games || {});
  let totalWins = 0;
  let playedGamesCount = 0;
  for (const [gid, g] of gameEntries) {
    if (gid === 'dice-probe') continue;
    totalWins += g.wins || 0;
    if (g.playMs > 0 || g.played > 0 || g.wins > 0 || g.bestScore !== null || g.bestTimeSec !== null || g.bestLevel !== null || g.bestStreak !== null || Boolean(g.manor)) {
      playedGamesCount += 1;
    }
  }
  const totalCarts = Math.max(catalogList.length, playedGamesCount);

  const activeHlRule = HL_RULE_FILTERS.some((f) => f.id === uiState.hlRuleFilter)
    ? uiState.hlRuleFilter
    : 'all';
  const hlCounts = { all: rec.highlights.length, guobiao: 0, riichi: 0, sichuan: 0, hometown: 0 };
  for (const h of rec.highlights) {
    const pid = inferHlPresetId(h);
    if (pid in hlCounts) hlCounts[pid] += 1;
  }
  const visibleHighlights = activeHlRule === 'all'
    ? rec.highlights
    : rec.highlights.filter((h) => inferHlPresetId(h) === activeHlRule);

  const hlFilterBarHtml = rec.highlights.length > 0
    ? `
      <div class="spa-rec-dock-panel spa-rec-hl-dock">
        <div class="spa-rec-hl-filters">
          ${HL_RULE_FILTERS.map(
            (f) => `<button type="button" class="spa-rec-subchip ${f.id === activeHlRule ? 'is-active' : ''}" data-rec-act="filter-hl" data-rule="${escapeHtml(f.id)}">${escapeHtml(f.label)} ${hlCounts[f.id] || 0}</button>`,
          ).join('')}
        </div>
      </div>
    `
    : '';

  const albumHtml = visibleHighlights.length > 0
    ? visibleHighlights
        .map((h) =>
          renderMahjongHighlightCard(h, {
            showShareBtn: showGlobal,
            showRemoveBtn: true,
            renderTileSvg,
            iconSvg,
            escapeHtml,
          }),
        )
        .join('')
    : (rec.highlights.length > 0
      ? '<div class="spa-rec-empty spa-muted">该玩法下还没有收藏的大胡。</div>'
      : '<div class="spa-rec-empty spa-muted">暂无收藏大胡，麻将胡牌结算时点右上角星星就能收进来！</div>');

  const seenIds = new Set();
  const gameRows = [];
  for (const game of catalogList) {
    seenIds.add(game.id);
    gameRows.push({ id: game.id, name: game.name, stat: rec.games[game.id] || null });
  }
  for (const [id, stat] of gameEntries) {
    if (seenIds.has(id) || id === 'dice-probe') continue;
    gameRows.push({ id, name: getGameDisplayName(id, catalogMap), stat });
  }

  const expandedList = Array.isArray(uiState.expandedGameIds)
    ? uiState.expandedGameIds
    : ['mahjong', 'minesweeper'];
  const expandedSet = new Set(expandedList);

  const gamesHtml = gameRows
    .map(({ id, name, stat }) => {
      const playText = stat && stat.playMs > 0 ? formatDuration(stat.playMs) : '0分';
      const winsText = id !== 'catnest' && stat && stat.wins > 0 ? `${stat.wins}胜` : '';
      const playedText = id !== 'catnest' && stat && stat.played > 0 ? `${stat.played}局` : '';
      const manorDaysText = id === 'catnest' && stat?.manor?.daysPlayed > 0 ? `开荒 ${stat.manor.daysPlayed}天` : '';
      const rateText = stat && stat.played > 0 && ['mahjong', 'minesweeper', 'spider', 'freecell', 'texasholdem', 'blackjack', 'go', 'gomoku', 'monopoly'].includes(id)
        ? `${id === 'mahjong' ? '胡率' : '胜率'} ${formatPct(stat.wins, stat.played)}`
        : '';
      const countParts = [playText, manorDaysText, winsText, playedText, rateText].filter(Boolean).join(' · ');
      const bestText = formatGameBestSummary(id, stat);
      const isOpen = expandedSet.has(id);
      const kpiHtml = renderGameKpiGridHtml(
        buildGameKpiItems(id, stat, id === 'mahjong' ? rec.highlights : []),
        escapeHtml,
      );
      const subTable = buildSubTableData(
        id,
        stat,
        id === 'mahjong' ? rec.highlights : [],
        { showDefaultSubs: id === 'go' || id === 'gomoku' },
      );
      const subTableHtml = renderSubTableHtml(subTable, escapeHtml);

      return `
        <div class="spa-rec-detail-card ${isOpen ? 'is-open' : ''}" data-game-id="${escapeHtml(id)}">
          <button type="button" class="spa-rec-detail-head" data-rec-act="toggle-game" data-game-id="${escapeHtml(id)}" aria-expanded="${isOpen ? 'true' : 'false'}">
            <span class="spa-rec-plate spa-rec-game-badge" aria-hidden="true"${badgePlateStyle(id)}>${renderBadge(id, { size: 28 })}</span>
            <div class="spa-rec-game-info">
              <div class="spa-rec-game-name">${escapeHtml(name)}</div>
              <div class="spa-rec-game-meta spa-muted">${escapeHtml(countParts)}</div>
            </div>
            <div class="spa-rec-game-best">${escapeHtml(bestText)}</div>
            <span class="spa-rec-detail-chev" aria-hidden="true">▾</span>
          </button>
          ${isOpen ? `
            <div class="spa-rec-detail-body" data-role="game-archive-detail">
              ${kpiHtml}
              ${subTableHtml}
            </div>
          ` : ''}
        </div>
      `;
    })
    .join('');

  return `
    <div class="spa-rec-panel" data-rec-panel="mine">
      <div class="spa-rec-overview">
        <div class="spa-rec-stat-box">
          <span class="spa-rec-stat-label">累计时长</span>
          <strong class="spa-rec-stat-val">${escapeHtml(formatDuration(rec.totalPlayMs))}</strong>
        </div>
        <div class="spa-rec-stat-box">
          <span class="spa-rec-stat-label">累计胜场</span>
          <strong class="spa-rec-stat-val">${totalWins}</strong>
        </div>
        <div class="spa-rec-stat-box">
          <span class="spa-rec-stat-label">已玩卡带</span>
          <strong class="spa-rec-stat-val">${playedGamesCount}/${totalCarts}</strong>
        </div>
      </div>

      <section class="spa-rec-section">
        <div class="spa-rec-sec-head">
          <span class="spa-rec-sec-title">${iconSvg('sparkle', { size: 14 })}<span>麻将大胡高光纪念册</span></span>
          <span class="spa-muted">已收藏 ${rec.highlights.length}/${MAX_HIGHLIGHTS}</span>
        </div>
        ${hlFilterBarHtml}
        <div class="spa-rec-album">${albumHtml}</div>
      </section>

      <section class="spa-rec-section">
        <div class="spa-rec-sec-head">
          <span class="spa-rec-sec-title">${iconSvg('gamepad', { size: 14 })}<span>各游戏精细档案（点卡片展开）</span></span>
        </div>
        <div class="spa-rec-games-list">${gamesHtml}</div>
      </section>
    </div>
  `;
}

function renderPlayerAvatarHtml(player, { size = 30, boardsData = null, renderBadge, escapeHtml }) {
  const rawCustom = player?.customAvatar || boardsData?.avatars?.[player?.playerId] || '';
  const custom =
    typeof rawCustom === 'string' && rawCustom.startsWith('data:image/')
      ? rawCustom
      : '';
  if (custom) {
    return `<span class="spa-rec-custom-av" style="width:${size}px;height:${size}px;"><img src="${escapeHtml(custom)}" alt="" /></span>`;
  }
  const avId = player?.avatarGameId || 'mahjong';
  const svgSize = Math.max(20, size - 6);
  return `<span class="spa-rec-plate" style="width:${size}px;height:${size}px;flex:0 0 ${size}px;${GAME_BADGE_PLATES[avId] ? `background:${GAME_BADGE_PLATES[avId][0]};border-color:${GAME_BADGE_PLATES[avId][1]};` : ''}" aria-hidden="true">${renderBadge(avId, { size: svgSize })}</span>`;
}

function renderUploadDrawer({ rec, uiState, catalogList, renderBadge, escapeHtml }) {
  const draftNickname = uiState.draftNickname !== undefined ? uiState.draftNickname : rec.profile.nickname;
  const draftBio = uiState.draftBio !== undefined ? uiState.draftBio : rec.profile.bio;
  const draftAvatar = uiState.draftAvatarGameId || rec.profile.avatarGameId || 'mahjong';
  const draftCustomAvatar = uiState.draftCustomAvatar !== undefined ? uiState.draftCustomAvatar : (rec.profile.customAvatar || '');
  const draftFav = uiState.draftFavoriteGameId !== undefined ? uiState.draftFavoriteGameId : (rec.profile.favoriteGameId || '');
  const draftAutoSync = uiState.draftAutoSync !== undefined ? Boolean(uiState.draftAutoSync) : rec.autoSync !== false;
  const syncing = Boolean(uiState.syncing);
  const sharedCount = rec.highlights.filter((h) => h.shared).length;

  const avatarButtons = catalogList
    .map((g) => {
      const selected = !draftCustomAvatar && g.id === draftAvatar;
      return `
        <button type="button" class="spa-rec-avatar-opt ${selected ? 'is-selected' : ''}" data-rec-act="pick-avatar" data-game-id="${escapeHtml(g.id)}" title="${escapeHtml(g.name)}" aria-pressed="${selected ? 'true' : 'false'}"${badgePlateStyle(g.id)}>
          ${renderBadge(g.id, { size: 22 })}
        </button>
      `;
    })
    .join('');

  const customAvatarHtml = draftCustomAvatar
    ? `<button type="button" class="spa-rec-avatar-opt spa-rec-avatar-custom is-selected" data-rec-act="pick-custom-avatar" title="点击更换自定义头像"><img src="${escapeHtml(draftCustomAvatar)}" alt="自定义头像" /></button>`
    : '';

  const favOptions = catalogList
    .map((g) => `<option value="${escapeHtml(g.id)}" ${draftFav === g.id ? 'selected' : ''}>${escapeHtml(g.name)}</option>`)
    .join('');

  const syncStatusHtml = uiState.syncError
    ? `<div class="spa-rec-sync-msg is-error">${escapeHtml(uiState.syncError)}</div>`
    : (uiState.syncMessage
      ? `<div class="spa-rec-sync-msg is-ok">${escapeHtml(uiState.syncMessage)}</div>`
      : (rec.lastSyncAt > 0
        ? `<div class="spa-rec-sync-msg spa-muted">上次同步：${escapeHtml(formatDateLabel(rec.lastSyncAt) || '刚刚')}</div>`
        : ''));

  return `
    <div class="spa-rec-upload-box" data-role="upload-drawer">
      <div class="spa-rec-upload-head">
        <strong>名片设置与战绩上传</strong>
        <button type="button" class="spa-rec-head-key" data-rec-act="close-upload">收起</button>
      </div>
      <div class="spa-rec-field-row">
        <label class="spa-rec-field" style="flex:1.2;">
          <span class="spa-rec-field-label">玩家昵称</span>
          <input type="text" class="spa-rec-input" data-rec-field="nickname" name="nickname" maxlength="24" placeholder="起个响亮的名字" value="${escapeHtml(draftNickname)}" />
        </label>
        <label class="spa-rec-field" style="flex:1;">
          <span class="spa-rec-field-label">最爱游戏（自选）</span>
          <select class="spa-rec-input" data-rec-field="favoriteGameId" name="favoriteGameId">
            <option value="" ${!draftFav ? 'selected' : ''}>按时长自动</option>
            ${favOptions}
          </select>
        </label>
      </div>
      <div class="spa-rec-field">
        <span class="spa-rec-field-label">头像（卡带徽章或自定义上传）</span>
        <div class="spa-rec-avatar-grid">
          ${avatarButtons}
          ${customAvatarHtml}
          <button type="button" class="spa-rec-avatar-opt spa-rec-avatar-add" data-rec-act="upload-avatar" title="从相册/本地上传自定义头像">+ 传头像</button>
          ${draftCustomAvatar ? '<button type="button" class="spa-rec-avatar-clear" data-rec-act="clear-custom-avatar">删自定</button>' : ''}
        </div>
      </div>
      <label class="spa-rec-field">
        <span class="spa-rec-field-label">个性签名</span>
        <input type="text" class="spa-rec-input" data-rec-field="bio" name="bio" maxlength="60" placeholder="写一句猫窝签名..." value="${escapeHtml(draftBio)}" />
      </label>
      <label class="spa-rec-autosync-row">
        <span>对局结束后自动同步最新战绩与时长</span>
        <input type="checkbox" data-rec-field="autoSync" ${draftAutoSync ? 'checked' : ''} />
      </label>
      <div class="spa-rec-upload-foot">
        <span class="spa-muted">同步各游戏最佳与 ${sharedCount} 条已晒大胡</span>
        <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-rec-act="submit-sync" ${syncing ? 'disabled' : ''}>${syncing ? '同步中...' : '立即上传'}</button>
      </div>
      ${syncStatusHtml}
    </div>
  `;
}

function extractGameBoardEntries(boardsData, gameId, subId = '') {
  if (!boardsData || typeof boardsData !== 'object') return [];
  const raw =
    boardsData.games?.[gameId] ??
    boardsData.power?.[gameId] ??
    boardsData.boards?.[gameId] ??
    boardsData[gameId];
  if (raw && !Array.isArray(raw) && raw.subs && typeof raw.subs === 'object') {
    const arr = raw.subs[subId];
    return Array.isArray(arr) ? arr : [];
  }
  return Array.isArray(raw) ? raw : [];
}

function formatBoardMetricValue(filterMeta, entry) {
  if (!entry) return '--';
  if (entry.displayValue) return String(entry.displayValue);
  const val = entry.value ?? entry.score ?? entry.fanTotal ?? entry.timeSec ?? entry.level ?? entry.streak;
  if (filterMeta.metric === 'assets') return '资产 ' + formatNum(val);
  if (filterMeta.metric === 'fan') {
    const fan = Number(entry.fanTotal ?? val) || 0;
    const delta = Number(entry.scoreDelta);
    return Number.isFinite(delta) ? `${fan}番 (${delta >= 0 ? '+' : ''}${delta}分)` : `${fan}番`;
  }
  if (filterMeta.metric === 'time') {
    return formatSeconds(val);
  }
  if (filterMeta.metric === 'level') {
    return `已通 ${Number(val) || 0} 关`;
  }
  if (filterMeta.metric === 'chips') {
    return `${Number(val) || 0} 筹码`;
  }
  if (filterMeta.metric === 'streak') {
    return `${Number(val) || 0} 连胜`;
  }
  return `${Number(val) || 0} 分`;
}

function renderRanksTab({ rec, uiState, boardsData, renderBadge, renderTileSvg, iconSvg, escapeHtml }) {
  const activeGame = LEADERBOARD_GAME_FILTERS.some((g) => g.id === uiState.rankGameId)
    ? uiState.rankGameId
    : 'mahjong';
  const filterMeta = LEADERBOARD_GAME_FILTERS.find((g) => g.id === activeGame) || LEADERBOARD_GAME_FILTERS[0];
  const subs = Array.isArray(filterMeta.subs) ? filterMeta.subs : [];
  const activeSub = subs.length > 0
    ? (subs.some((s) => s.id === uiState.rankSubId) ? uiState.rankSubId : subs[0].id)
    : '';

  const pillsHtml = LEADERBOARD_GAME_FILTERS
    .map((g) => `
      <button type="button" class="spa-rec-chip ${g.id === activeGame ? 'is-active' : ''}" data-rec-act="filter-game" data-game-id="${escapeHtml(g.id)}">${escapeHtml(g.label)}</button>
    `)
    .join('');

  const subBarHtml = subs.length > 0
    ? `
      <div class="spa-rec-subchips" data-role="sub-filters">
        <span class="spa-rec-sub-label">子榜</span>
        ${subs
          .map(
            (s) => `
          <button type="button" class="spa-rec-subchip ${s.id === activeSub ? 'is-active' : ''}" data-rec-act="filter-sub" data-sub="${escapeHtml(s.id)}">${escapeHtml(s.label)}</button>
        `,
          )
          .join('')}
      </div>
    `
    : '';

  let bodyHtml = '';
  if (uiState.boardsLoading) {
    bodyHtml = '<div class="spa-rec-empty spa-muted">正在拉取全服实力榜...</div>';
  } else if (uiState.boardsError) {
    bodyHtml = `<div class="spa-rec-empty spa-muted">全服榜暂不可用：${escapeHtml(uiState.boardsError)}</div>`;
  } else {
    const entries = extractGameBoardEntries(boardsData, activeGame, activeSub);
    if (entries.length === 0) {
      const emptyMsg = activeGame === 'mahjong'
        ? '该玩法暂无晒出的大胡，去「我的战绩」把大胡晒上墙吧！'
        : '该榜暂无上榜记录，通关并同步即可占领榜首！';
      bodyHtml = `<div class="spa-rec-empty spa-muted">${emptyMsg}</div>`;
    } else {
      bodyHtml = entries
        .map((entry, idx) => {
          const rank = Number(entry.rank) || idx + 1;
          const rankTier = rank <= 3 ? ` is-r${rank}` : '';
          const isMe = entry.playerId && entry.playerId === rec.profile.playerId;
          const metricText = formatBoardMetricValue(filterMeta, entry);
          const valSub = entry.valSub ? String(entry.valSub) : '';
          const rawSub = entry.subLabel || entry.label || entry.presetName || entry.bio || '';
          const subText = dedupeSubText(rawSub, metricText);
          const hl = activeGame === 'mahjong' && entry.highlight ? entry.highlight : null;
          return `
            <div class="spa-rec-rank-card-wrap ${isMe ? 'is-me' : ''}" data-player-id="${escapeHtml(entry.playerId || '')}">
              <div class="spa-rec-rank-top">
                <span class="spa-rec-rank-num${rankTier}">${rank}</span>
                ${renderPlayerAvatarHtml(entry, { size: 30, boardsData, renderBadge, escapeHtml })}
                <div class="spa-rec-rank-info">
                  <div class="spa-rec-rank-name">
                    <span class="spa-rec-rank-nick">${escapeHtml(entry.nickname || '匿名猫友')}</span>
                    ${isMe ? '<span class="spa-rec-me-tag">我</span>' : ''}
                  </div>
                  ${subText ? `<div class="spa-rec-rank-sub spa-muted">${escapeHtml(subText)}</div>` : ''}
                </div>
                <div class="spa-rec-rank-col-r">
                  <strong class="spa-rec-rank-val">${escapeHtml(metricText)}</strong>
                  ${valSub ? `<span class="spa-rec-rank-vsub">${escapeHtml(valSub)}</span>` : ''}
                </div>
              </div>
              ${hl ? renderHighlightTilesHtml(hl, renderTileSvg, escapeHtml) : ''}
            </div>
          `;
        })
        .join('');
    }
  }

  return `
    <div class="spa-rec-panel" data-rec-panel="ranks">
      <div class="spa-rec-dock-panel">
        <div class="spa-rec-filter-bar">
          <div class="spa-rec-chips">${pillsHtml}</div>
          <button type="button" class="spa-icon-btn spa-rec-refresh-btn" data-rec-act="refresh-boards" title="刷新榜单" aria-label="刷新榜单">${iconSvg('replay', { size: 13 })}</button>
        </div>
        ${subBarHtml}
      </div>
      <div class="spa-rec-rank-list">${bodyHtml}</div>
    </div>
  `;
}

function extractFunEntries(boardsData, funKey) {
  if (!boardsData || typeof boardsData !== 'object') return [];
  if (funKey === 'wall') {
    const rawWall = boardsData.fun?.wall ?? boardsData.wall ?? boardsData.highlights;
    return Array.isArray(rawWall) ? rawWall : [];
  }
  const raw =
    boardsData.fun?.[funKey] ??
    boardsData.boards?.[funKey] ??
    boardsData[funKey];
  return Array.isArray(raw) ? raw : [];
}

function formatFunMetric(funKey, entry) {
  if (entry.displayValue) return String(entry.displayValue);
  if (funKey === 'wall') {
    const fan = Number(entry.fanTotal) || 0;
    const delta = Number(entry.scoreDelta) || 0;
    return fan > 0 ? `${fan}番` : `+${delta}分`;
  }
  if (funKey === 'playtime') {
    return formatDuration(entry.totalPlayMs ?? entry.playMs ?? entry.value ?? 0);
  }
  if (funKey === 'slowest') {
    const sec = entry.slowestTimeSec ?? entry.timeSec ?? entry.value;
    return formatSeconds(sec, { style: 'zh' });
  }
  return '--';
}

function renderFunTab({ rec, uiState, boardsData, catalogMap, renderBadge, renderTileSvg, escapeHtml }) {
  const activeFun = FUN_BOARD_FILTERS.some((f) => f.id === uiState.funKey)
    ? uiState.funKey
    : 'wall';

  const pillsHtml = FUN_BOARD_FILTERS
    .map((f) => `
      <button type="button" class="spa-rec-chip ${f.id === activeFun ? 'is-active' : ''}" data-rec-act="filter-fun" data-fun="${escapeHtml(f.id)}">${escapeHtml(f.label)}</button>
    `)
    .join('');

  let bodyHtml = '';
  if (uiState.boardsLoading) {
    bodyHtml = '<div class="spa-rec-empty spa-muted">正在加载趣味榜单...</div>';
  } else if (uiState.boardsError) {
    bodyHtml = `<div class="spa-rec-empty spa-muted">榜单拉取失败：${escapeHtml(uiState.boardsError)}</div>`;
  } else {
    const entries = extractFunEntries(boardsData, activeFun);
    if (entries.length === 0) {
      const emptyMsg = activeFun === 'wall'
        ? '全服大胡墙还空着，去「我的战绩」把得意大胡晒出来吧！'
        : '暂无趣味榜数据，上传战绩即可参与！';
      bodyHtml = `<div class="spa-rec-empty spa-muted">${emptyMsg}</div>`;
    } else {
      bodyHtml = entries
        .map((entry, idx) => {
          const rank = Number(entry.rank) || idx + 1;
          const rankTier = rank <= 3 ? ` is-r${rank}` : '';
          const isMe = entry.playerId && entry.playerId === rec.profile.playerId;
          const metricText = formatFunMetric(activeFun, entry);
          let valSub = entry.valSub ? String(entry.valSub) : '';
          let subText = entry.subLabel || entry.bio || '';
          let hl = null;

          if (activeFun === 'wall') {
            hl = entry.highlight || (Array.isArray(entry.handTiles) ? entry : null);
            if (!subText) {
              const fansPart = Array.isArray(entry.fans) && entry.fans.length > 0 ? entry.fans.slice(0, 3).join('+') : '大胡';
              subText = `${entry.presetName || '麻将'} · ${fansPart}`;
            }
            if (!valSub && Number(entry.scoreDelta) > 0) {
              valSub = `+${Number(entry.scoreDelta)}分`;
            }
          } else if (activeFun === 'slowest') {
            if (!subText && entry.gameId) {
              const gameLabel = getGameDisplayName(entry.gameId, catalogMap);
              subText = `${gameLabel}${entry.label ? ` · ${entry.label}` : ''}`;
            }
            if (!valSub) valSub = '最慢通关';
          } else if (activeFun === 'playtime') {
            if (entry.favoriteGameId || entry.favoriteGame) {
              subText = `最爱 ${getGameDisplayName(entry.favoriteGameId || entry.favoriteGame, catalogMap)}${entry.totalWins ? ` · ${entry.totalWins}胜` : ''}`;
            }
            if (!valSub) valSub = '累计时长';
          }

          return `
            <div class="spa-rec-rank-card-wrap ${isMe ? 'is-me' : ''}" data-player-id="${escapeHtml(entry.playerId || '')}">
              <div class="spa-rec-rank-top">
                <span class="spa-rec-rank-num${rankTier}">${rank}</span>
                ${renderPlayerAvatarHtml(entry, { size: 30, boardsData, renderBadge, escapeHtml })}
                <div class="spa-rec-rank-info">
                  <div class="spa-rec-rank-name">
                    <span class="spa-rec-rank-nick">${escapeHtml(entry.nickname || '匿名猫友')}</span>
                    ${isMe ? '<span class="spa-rec-me-tag">我</span>' : ''}
                  </div>
                  ${subText ? `<div class="spa-rec-rank-sub spa-muted">${escapeHtml(subText)}</div>` : ''}
                </div>
                <div class="spa-rec-rank-col-r">
                  <strong class="spa-rec-rank-val">${escapeHtml(metricText)}</strong>
                  ${valSub ? `<span class="spa-rec-rank-vsub">${escapeHtml(valSub)}</span>` : ''}
                </div>
              </div>
              ${hl ? renderHighlightTilesHtml(hl, renderTileSvg, escapeHtml) : ''}
            </div>
          `;
        })
        .join('');
    }
  }

  return `
    <div class="spa-rec-panel" data-rec-panel="fun">
      <div class="spa-rec-dock-panel">
        <div class="spa-rec-chips">${pillsHtml}</div>
      </div>
      <div class="spa-rec-rank-list">${bodyHtml}</div>
    </div>
  `;
}

const PLAYER_DETAIL_ORDER = Object.freeze([
  'mahjong', '2048', 'minesweeper', 'freecell', 'sudoku',
  'spider', 'tetris', 'watersort', 'snake', 'texasholdem', 'blackjack', 'catnest', 'go', 'gomoku', 'monopoly',
]);

function mergeLocalGamesForSelfCard(player, rec) {
  if (!player || !rec?.games) return player;
  const merged = { ...(player.games && typeof player.games === 'object' ? player.games : {}) };
  for (const [gid, localStat] of Object.entries(rec.games)) {
    if (gid === 'dice-probe' || !localStat) continue;
    const hasLocal =
      (Number(localStat.playMs) || 0) > 0 ||
      (Number(localStat.played) || 0) > 0 ||
      (Number(localStat.wins) || 0) > 0 ||
      (localStat.subs && Object.keys(localStat.subs).length > 0);
    if (!hasLocal) continue;
    if (!merged[gid]) {
      merged[gid] = localStat;
    } else if (gid === 'go' || gid === 'gomoku' || gid === 'monopoly') {
      // Ensure freshly played local Go/Gomoku AI-tier stats appear immediately on self card
      const prev = merged[gid];
      const prevSubs = prev.subs && typeof prev.subs === 'object' ? prev.subs : {};
      const localSubs = localStat.subs && typeof localStat.subs === 'object' ? localStat.subs : {};
      merged[gid] = {
        ...prev,
        ...(gid === 'monopoly' ? { bestScore: Math.max(prev.bestScore || 0, localStat.bestScore || 0) } : {}),
        playMs: Math.max(Number(prev.playMs) || 0, Number(localStat.playMs) || 0),
        wins: Math.max(Number(prev.wins) || 0, Number(localStat.wins) || 0),
        played: Math.max(Number(prev.played) || 0, Number(localStat.played) || 0),
        subs: { ...prevSubs, ...localSubs },
      };
    }
  }
  return { ...player, games: merged };
}

function renderPlayerDetail(player, { catalogMap, renderTileSvg, escapeHtml }) {
  const rawGames = player.games && typeof player.games === 'object' ? player.games : {};
  const games = Object.entries(rawGames)
    .filter(([gid]) => gid !== 'dice-probe')
    .sort(([a], [b]) => {
      const ia = PLAYER_DETAIL_ORDER.indexOf(a);
      const ib = PLAYER_DETAIL_ORDER.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  const highlights = Array.isArray(player.highlights) ? player.highlights : [];
  const gamesHtml = games.length > 0
    ? games
        .map(([gameId, stat]) => {
          const playText = Number(stat?.playMs) > 0 ? formatDuration(stat.playMs) : '—';
          const subTable = buildSubTableData(gameId, stat, gameId === 'mahjong' ? highlights : []);
          const subTableHtml = renderSubTableHtml(subTable, escapeHtml, 'is-compact');
          const manorKpiHtml = gameId === 'catnest' && stat?.manor
            ? `<div class="spa-rec-pg-manor">${renderGameKpiGridHtml(buildGameKpiItems('catnest', stat), escapeHtml)}</div>`
            : '';
          const detailContent = subTableHtml || manorKpiHtml;
          const rowInner = `
            <span class="spa-rec-pg-name">${escapeHtml(getGameDisplayName(gameId, catalogMap))}</span>
            <span class="spa-rec-pg-time spa-muted">${escapeHtml(playText)}</span>
            <span class="spa-rec-pg-right">
              <strong class="spa-rec-pg-best">${escapeHtml(formatGameBestSummary(gameId, stat))}</strong>
              <span class="spa-rec-pg-chev${detailContent ? '' : ' is-empty'}" aria-hidden="true">${detailContent ? '▾' : ''}</span>
            </span>
          `;
          if (detailContent) {
            return `
              <details class="spa-rec-player-g-block spa-rec-pg-details">
                <summary class="spa-rec-player-g-row is-expandable">${rowInner}</summary>
                <div class="spa-rec-pg-body">${detailContent}</div>
              </details>
            `;
          }
          return `
            <div class="spa-rec-player-g-block">
              <div class="spa-rec-player-g-row">${rowInner}</div>
            </div>
          `;
        })
        .join('')
    : '<div class="spa-muted">暂无分游戏纪录</div>';

  const hlHtml = highlights.length > 0
    ? highlights
        .map((h) =>
          renderMahjongHighlightCard(h, {
            showShareBtn: false,
            renderTileSvg,
            iconSvg: DEFAULT_ICON,
            escapeHtml,
          }),
        )
        .join('')
    : '';

  return `
    <div class="spa-rec-player-detail" data-role="player-detail">
      <div class="spa-rec-player-games">${gamesHtml}</div>
      ${hlHtml ? `<div class="spa-rec-player-hls">${hlHtml}</div>` : ''}
    </div>
  `;
}

function renderPlayersTab({ rec, uiState, boardsData, catalogMap, renderBadge, renderTileSvg, escapeHtml }) {
  if (uiState.boardsLoading) {
    return '<div class="spa-rec-panel" data-rec-panel="players"><div class="spa-rec-empty spa-muted">正在加载玩家名片...</div></div>';
  }
  if (uiState.boardsError) {
    return `<div class="spa-rec-panel" data-rec-panel="players"><div class="spa-rec-empty spa-muted">玩家名单暂不可用：${escapeHtml(uiState.boardsError)}</div></div>`;
  }
  const players = Array.isArray(boardsData?.players) ? boardsData.players : [];
  if (players.length === 0) {
    return '<div class="spa-rec-panel" data-rec-panel="players"><div class="spa-rec-empty spa-muted">还没有玩家上传战绩，点击上方「上传我的战绩」抢占沙发吧！</div></div>';
  }

  const expandedId = uiState.expandedPlayerId || '';
  const totalCount = Math.max(players.length, Number(boardsData?.playerCount) || 0);
  const visibleLimit = Math.max(1, Number(uiState.playersVisibleCount) || 20);
  const visiblePlayers = players.slice(0, visibleLimit);
  const hasMore = players.length > visibleLimit || Boolean(boardsData?.hasMorePlayers) || totalCount > visiblePlayers.length;

  const cardsHtml = visiblePlayers
    .map((p) => {
      const pid = String(p.playerId || '');
      const isExpanded = Boolean(pid && pid === expandedId);
      const isMe = Boolean(pid && pid === rec.profile.playerId);
      const favId = p.favoriteGameId || p.summary?.favoriteGameId || p.avatarGameId || 'mahjong';
      const favName = getGameDisplayName(favId, catalogMap);
      const totalMs = p.totalPlayMs ?? p.summary?.totalPlayMs ?? 0;

      return `
        <div class="spa-rec-player-card ${isExpanded ? 'is-expanded' : ''}" data-player-id="${escapeHtml(pid)}">
          <button type="button" class="spa-rec-player-summary" data-rec-act="toggle-player" data-player-id="${escapeHtml(pid)}" aria-expanded="${isExpanded ? 'true' : 'false'}">
            ${renderPlayerAvatarHtml(p, { size: 36, boardsData, renderBadge, escapeHtml })}
            <div class="spa-rec-player-meta">
              <div class="spa-rec-player-name">
                <strong>${escapeHtml(p.nickname || '匿名猫友')}</strong>
                ${isMe ? '<span class="spa-rec-me-tag">我</span>' : ''}
              </div>
              ${p.bio ? `<div class="spa-rec-player-bio spa-muted">${escapeHtml(p.bio)}</div>` : ''}
              <div class="spa-rec-player-stats spa-muted">
                <span class="spa-rec-player-stat">时长 ${escapeHtml(formatDuration(totalMs))}</span>
                <span class="spa-rec-player-stat">最爱 ${escapeHtml(favName)}</span>
              </div>
            </div>
          </button>
          ${isExpanded ? renderPlayerDetail(
            isMe ? mergeLocalGamesForSelfCard(p, rec) : p,
            { catalogMap, renderTileSvg, escapeHtml },
          ) : ''}
        </div>
      `;
    })
    .join('');

  const loadMoreHtml = hasMore
    ? `<button type="button" class="spa-btn spa-btn-sm spa-rec-load-more" data-rec-act="load-more-players">加载更多（已显示 ${visiblePlayers.length} / ${totalCount} 人）</button>`
    : '';

  return `<div class="spa-rec-panel" data-rec-panel="players"><div class="spa-rec-players-list">${cardsHtml}${loadMoreHtml}</div></div>`;
}

/**
 * Render the complete Personal Records Museum + (optional) Global Leaderboard modal.
 */
export function renderRecordsModalMarkup({
  records,
  leaderboardEnabled = true,
  noticeDismissed = false,
  uiState = {},
  boardsData = null,
  catalog = [],
  renderBadge = DEFAULT_BADGE,
  renderTileSvg = DEFAULT_TILE_SVG,
  iconSvg = DEFAULT_ICON,
  escapeHtml = DEFAULT_ESCAPE,
} = {}) {
  const rec = normalizeRecords(records);
  const esc = typeof escapeHtml === 'function' ? escapeHtml : DEFAULT_ESCAPE;
  const icon = typeof iconSvg === 'function' ? iconSvg : DEFAULT_ICON;
  const badge = typeof renderBadge === 'function' ? renderBadge : DEFAULT_BADGE;
  const tileSvg = typeof renderTileSvg === 'function' ? renderTileSvg : DEFAULT_TILE_SVG;
  const { map: catalogMap, list: catalogList } = resolveCatalogMap(catalog);

  const showGlobal = Boolean(leaderboardEnabled);
  const requestedTab = uiState?.tab || 'mine';
  const activeTab = showGlobal && ['mine', 'ranks', 'fun', 'players'].includes(requestedTab)
    ? requestedTab
    : 'mine';

  const noticeHtml = showGlobal && !noticeDismissed
    ? `
      <div class="spa-rec-notice" data-role="leaderboard-notice">
        <span>已开启全服排行榜，不想比拼可随时在右上角设置中关闭</span>
        <button type="button" class="spa-btn spa-btn-sm spa-rec-notice-btn" data-rec-act="dismiss-notice">知道了</button>
      </div>
    `
    : '';

  const uploadTriggerHtml = showGlobal
    ? `<button type="button" class="spa-rec-head-key" data-rec-act="open-upload" aria-label="上传我的战绩">上传战绩</button>`
    : '';

  const uploadDrawerHtml = showGlobal && uiState?.uploadOpen
    ? renderUploadDrawer({
        rec,
        uiState,
        catalogList,
        renderBadge: badge,
        escapeHtml: esc,
      })
    : '';

  const tabsHtml = showGlobal
    ? `
      <div class="spa-rec-tabs" role="tablist" aria-label="战绩馆视图">
        <button type="button" role="tab" aria-selected="${activeTab === 'mine' ? 'true' : 'false'}" class="spa-rec-tab ${activeTab === 'mine' ? 'spa-rec-tab-on' : ''}" data-rec-act="switch-tab" data-tab="mine">我的战绩</button>
        <button type="button" role="tab" aria-selected="${activeTab === 'ranks' ? 'true' : 'false'}" class="spa-rec-tab ${activeTab === 'ranks' ? 'spa-rec-tab-on' : ''}" data-rec-act="switch-tab" data-tab="ranks">全服榜</button>
        <button type="button" role="tab" aria-selected="${activeTab === 'fun' ? 'true' : 'false'}" class="spa-rec-tab ${activeTab === 'fun' ? 'spa-rec-tab-on' : ''}" data-rec-act="switch-tab" data-tab="fun">时长/趣味</button>
        <button type="button" role="tab" aria-selected="${activeTab === 'players' ? 'true' : 'false'}" class="spa-rec-tab ${activeTab === 'players' ? 'spa-rec-tab-on' : ''}" data-rec-act="switch-tab" data-tab="players">玩家名单</button>
      </div>
    `
    : '';

  let contentHtml = '';
  if (activeTab === 'ranks') {
    contentHtml = renderRanksTab({
      rec,
      uiState: uiState || {},
      boardsData,
      renderBadge: badge,
      renderTileSvg: tileSvg,
      iconSvg: icon,
      escapeHtml: esc,
    });
  } else if (activeTab === 'fun') {
    contentHtml = renderFunTab({
      rec,
      uiState: uiState || {},
      boardsData,
      catalogMap,
      renderBadge: badge,
      renderTileSvg: tileSvg,
      escapeHtml: esc,
    });
  } else if (activeTab === 'players') {
    contentHtml = renderPlayersTab({
      rec,
      uiState: uiState || {},
      boardsData,
      catalogMap,
      renderBadge: badge,
      renderTileSvg: tileSvg,
      escapeHtml: esc,
    });
  } else {
    contentHtml = renderMineTab({
      rec,
      uiState: uiState || {},
      showGlobal,
      catalogMap,
      catalogList,
      renderBadge: badge,
      renderTileSvg: tileSvg,
      iconSvg: icon,
      escapeHtml: esc,
    });
  }

  return `
    <div class="spa-rec-modal" role="dialog" aria-modal="true" aria-label="战绩馆">
      <div class="spa-rec-card">
        <div class="spa-rec-head">
          <div class="spa-rec-title-wrap">
            <span class="spa-rec-title-ico" aria-hidden="true">${icon('trophy', { size: 17 })}</span>
            <strong class="spa-rec-title">战绩馆</strong>
          </div>
          <div class="spa-rec-head-actions">
            ${uploadTriggerHtml}
            <button type="button" class="spa-icon-btn" data-rec-act="close" aria-label="关闭战绩馆">${icon('close', { size: 15, strokeWidth: 2.2 })}</button>
          </div>
        </div>
        ${noticeHtml}
        ${tabsHtml}
        <div class="spa-rec-body">${uploadDrawerHtml}${contentHtml}</div>
      </div>
    </div>
  `;
}

const CHEVRON_RIGHT_SVG =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>';

/**
 * Render the compact top lobby strip that opens the personal records museum.
 */
export function renderLobbyRecordsFooter({
  records,
  leaderboardEnabled = true,
  iconSvg = DEFAULT_ICON,
  escapeHtml = DEFAULT_ESCAPE,
} = {}) {
  const rec = normalizeRecords(records);
  const esc = typeof escapeHtml === 'function' ? escapeHtml : DEFAULT_ESCAPE;
  const icon = typeof iconSvg === 'function' ? iconSvg : DEFAULT_ICON;
  const durationText = formatDuration(rec.totalPlayMs);
  const showGlobal = Boolean(leaderboardEnabled);

  return `
    <button type="button" class="spa-lobby-records-bar" data-shell-act="open-records">
      <span class="spa-lobby-records-left">
        <span class="spa-lobby-records-ico" aria-hidden="true">${icon('trophy', { size: 15 })}</span>
        <span class="spa-lobby-records-title">战绩馆</span>
        ${showGlobal ? '<span class="spa-pill spa-pill-ready">含全服榜</span>' : ''}
      </span>
      <span class="spa-lobby-records-meta">
        <span>${esc(durationText)}</span>
        <span class="spa-lobby-records-chev" aria-hidden="true">${CHEVRON_RIGHT_SVG}</span>
      </span>
    </button>
  `;
}
