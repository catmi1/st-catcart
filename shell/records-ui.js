/**
 * CatCart personal records museum & optional global leaderboard UI renderer.
 *
 * Pure markup generators (no direct DOM/network side effects). Strictly
 * omits all leaderboard controls, sharing buttons, and network copy when
 * `leaderboardEnabled` is false.
 */

import { formatDuration, formatSeconds, normalizeRecords } from './records.js';

export const LEADERBOARD_GAME_FILTERS = Object.freeze([
  Object.freeze({ id: 'mahjong', label: '麻将大胡', metric: 'fan' }),
  Object.freeze({ id: '2048', label: '2048最高分', metric: 'score' }),
  Object.freeze({ id: 'minesweeper', label: '扫雷最快', metric: 'time' }),
  Object.freeze({ id: 'sudoku', label: '数独最快', metric: 'time' }),
  Object.freeze({ id: 'freecell', label: '空当最快', metric: 'time' }),
  Object.freeze({ id: 'spider', label: '蜘蛛最快', metric: 'time' }),
  Object.freeze({ id: 'tetris', label: '俄罗斯方块最高分', metric: 'score' }),
  Object.freeze({ id: 'watersort', label: '倒水瓶最高关', metric: 'level' }),
  Object.freeze({ id: 'snake', label: '贪吃蛇最高分', metric: 'score' }),
  Object.freeze({ id: 'texasholdem', label: '德州最高筹码', metric: 'chips' }),
  Object.freeze({ id: 'blackjack', label: '21点最长连胜', metric: 'streak' }),
]);

export const FUN_BOARD_FILTERS = Object.freeze([
  Object.freeze({ id: 'playtime', label: '肝帝时长榜' }),
  Object.freeze({ id: 'slowest', label: '还有人比我慢吗' }),
  Object.freeze({ id: 'collector', label: '全能收集王' }),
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
});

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
      if (!item || typeof item.id !== 'string' || item.status === 'planned') continue;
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

function formatGameBestSummary(gameId, entry) {
  if (!entry) return '暂无纪录';
  if (gameId === 'watersort') {
    if (entry.bestLevel !== null) return `最高第 ${entry.bestLevel} 关`;
  }
  if (gameId === 'blackjack') {
    if (entry.bestStreak !== null) return `最长 ${entry.bestStreak} 连胜`;
  }
  if (gameId === 'texasholdem') {
    if (entry.bestScore !== null) return `最高 ${entry.bestScore} 筹码`;
  }
  if (gameId === 'minesweeper' || gameId === 'sudoku' || gameId === 'freecell' || gameId === 'spider') {
    if (entry.bestTimeSec !== null) {
      const slowPart = entry.slowestTimeSec !== null && entry.slowestTimeSec > entry.bestTimeSec
        ? ` · 最慢 ${formatSeconds(entry.slowestTimeSec)}`
        : '';
      return `最快 ${formatSeconds(entry.bestTimeSec)}${slowPart}`;
    }
  }
  if (entry.bestScore !== null) return `最高 ${entry.bestScore} 分`;
  if (entry.bestTimeSec !== null) return `最快 ${formatSeconds(entry.bestTimeSec)}`;
  if (entry.bestLevel !== null) return `最高第 ${entry.bestLevel} 关`;
  if (entry.bestStreak !== null) return `最长 ${entry.bestStreak} 连胜`;
  if (entry.bestLabel) return entry.bestLabel;
  if (entry.wins > 0) return `${entry.wins} 胜`;
  if (entry.played > 0 || entry.playMs > 0) return `已玩 ${entry.played || 1} 局`;
  return '暂无纪录';
}

function renderHighlightTilesHtml(highlight, renderTileSvg, escapeHtml) {
  const melds = Array.isArray(highlight.melds) ? highlight.melds : [];
  const handTiles = Array.isArray(highlight.handTiles) ? highlight.handTiles : [];
  const winTile = highlight.winTile !== null && highlight.winTile !== undefined ? highlight.winTile : null;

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

function renderMahjongHighlightCard(highlight, { showShareBtn, renderTileSvg, iconSvg, escapeHtml }) {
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

  return `
    <article class="spa-rec-hl-card" data-highlight-id="${escapeHtml(highlight.id)}">
      <div class="spa-rec-hl-head">
        <div class="spa-rec-hl-title">
          <strong>${escapeHtml(highlight.presetName || '麻将')}</strong>
          <span class="spa-pill spa-rec-hl-fan">${Number(highlight.fanTotal) || 0}番</span>
          <span class="spa-rec-hl-mode">${winMode}</span>
          ${dateText ? `<span class="spa-muted">${escapeHtml(dateText)}</span>` : ''}
        </div>
        <strong class="spa-rec-hl-score">${scoreSign}${Number(highlight.scoreDelta) || 0}分</strong>
      </div>
      ${renderHighlightTilesHtml(highlight, renderTileSvg, escapeHtml)}
      ${fanTags ? `<div class="spa-rec-fan-list">${fanTags}</div>` : ''}
      ${shareActionHtml ? `<div class="spa-rec-hl-actions">${shareActionHtml}</div>` : ''}
    </article>
  `;
}

function renderMineTab({ rec, showGlobal, catalogMap, catalogList, renderBadge, renderTileSvg, iconSvg, escapeHtml }) {
  const gameEntries = Object.entries(rec.games || {});
  let totalWins = 0;
  let playedGamesCount = 0;
  for (const [, g] of gameEntries) {
    totalWins += g.wins || 0;
    if (g.playMs > 0 || g.played > 0 || g.wins > 0 || g.bestScore !== null || g.bestTimeSec !== null || g.bestLevel !== null || g.bestStreak !== null) {
      playedGamesCount += 1;
    }
  }
  const totalCarts = Math.max(catalogList.length, playedGamesCount);

  const albumHtml = rec.highlights.length > 0
    ? rec.highlights
        .map((h) =>
          renderMahjongHighlightCard(h, {
            showShareBtn: showGlobal,
            renderTileSvg,
            iconSvg,
            escapeHtml,
          }),
        )
        .join('')
    : '<div class="spa-rec-empty spa-muted">暂无麻将大胡高光，去打几局麻将胡把大的吧！</div>';

  const seenIds = new Set();
  const gameRows = [];
  for (const game of catalogList) {
    seenIds.add(game.id);
    gameRows.push({ id: game.id, name: game.name, stat: rec.games[game.id] || null });
  }
  for (const [id, stat] of gameEntries) {
    if (seenIds.has(id)) continue;
    gameRows.push({ id, name: getGameDisplayName(id, catalogMap), stat });
  }

  const gamesHtml = gameRows
    .map(({ id, name, stat }) => {
      const playText = stat && stat.playMs > 0 ? formatDuration(stat.playMs) : '0分';
      const winsText = stat && stat.wins > 0 ? `${stat.wins}胜` : '';
      const playedText = stat && stat.played > 0 ? `${stat.played}局` : '';
      const countParts = [playText, winsText, playedText].filter(Boolean).join(' · ');
      const bestText = formatGameBestSummary(id, stat);
      return `
        <div class="spa-rec-game-row" data-game-id="${escapeHtml(id)}">
          <span class="spa-rec-game-badge" aria-hidden="true">${renderBadge(id, { size: 32 })}</span>
          <div class="spa-rec-game-info">
            <div class="spa-rec-game-name">${escapeHtml(name)}</div>
            <div class="spa-rec-game-meta spa-muted">${escapeHtml(countParts)}</div>
          </div>
          <div class="spa-rec-game-best">${escapeHtml(bestText)}</div>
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
          <span class="spa-muted">${rec.highlights.length}/12</span>
        </div>
        <div class="spa-rec-album">${albumHtml}</div>
      </section>

      <section class="spa-rec-section">
        <div class="spa-rec-sec-head">
          <span class="spa-rec-sec-title">${iconSvg('gamepad', { size: 14 })}<span>各游戏个人最佳</span></span>
        </div>
        <div class="spa-rec-games-list">${gamesHtml}</div>
      </section>
    </div>
  `;
}

function renderUploadDrawer({ rec, uiState, catalogList, renderBadge, escapeHtml }) {
  const draftNickname = uiState.draftNickname !== undefined ? uiState.draftNickname : rec.profile.nickname;
  const draftBio = uiState.draftBio !== undefined ? uiState.draftBio : rec.profile.bio;
  const draftAvatar = uiState.draftAvatarGameId || rec.profile.avatarGameId || 'mahjong';
  const syncing = Boolean(uiState.syncing);
  const sharedCount = rec.highlights.filter((h) => h.shared).length;

  const avatarButtons = catalogList
    .map((g) => {
      const selected = g.id === draftAvatar;
      return `
        <button type="button" class="spa-rec-avatar-opt ${selected ? 'is-selected' : ''}" data-rec-act="pick-avatar" data-game-id="${escapeHtml(g.id)}" title="${escapeHtml(g.name)}" aria-pressed="${selected ? 'true' : 'false'}">
          ${renderBadge(g.id, { size: 28 })}
        </button>
      `;
    })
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
        <button type="button" class="spa-btn spa-btn-sm" data-rec-act="close-upload">收起</button>
      </div>
      <label class="spa-rec-field">
        <span class="spa-rec-field-label">玩家昵称</span>
        <input type="text" class="spa-rec-input" data-rec-field="nickname" name="nickname" maxlength="24" placeholder="起个响亮的名字（默认匿名猫友）" value="${escapeHtml(draftNickname)}" />
      </label>
      <div class="spa-rec-field">
        <span class="spa-rec-field-label">卡带徽章头像</span>
        <div class="spa-rec-avatar-grid">${avatarButtons}</div>
      </div>
      <label class="spa-rec-field">
        <span class="spa-rec-field-label">个性签名</span>
        <input type="text" class="spa-rec-input" data-rec-field="bio" name="bio" maxlength="60" placeholder="写一句猫窝签名..." value="${escapeHtml(draftBio)}" />
      </label>
      <div class="spa-rec-upload-foot">
        <span class="spa-muted">将同步各游戏最佳成绩与 ${sharedCount} 条已晒大胡</span>
        <button type="button" class="spa-btn spa-btn-sm spa-btn-primary" data-rec-act="submit-sync" ${syncing ? 'disabled' : ''}>${syncing ? '同步中...' : '一键同步到云端'}</button>
      </div>
      ${syncStatusHtml}
    </div>
  `;
}

function extractGameBoardEntries(boardsData, gameId) {
  if (!boardsData || typeof boardsData !== 'object') return [];
  const raw =
    boardsData.games?.[gameId] ??
    boardsData.power?.[gameId] ??
    boardsData.boards?.[gameId] ??
    boardsData[gameId];
  return Array.isArray(raw) ? raw : [];
}

function formatBoardMetricValue(filterMeta, entry) {
  if (!entry) return '--';
  if (entry.displayValue) return String(entry.displayValue);
  const val = entry.value ?? entry.score ?? entry.fanTotal ?? entry.timeSec ?? entry.level ?? entry.streak;
  if (filterMeta.metric === 'fan') {
    const fan = Number(entry.fanTotal ?? val) || 0;
    const delta = Number(entry.scoreDelta);
    return Number.isFinite(delta) ? `${fan}番 (${delta >= 0 ? '+' : ''}${delta}分)` : `${fan}番`;
  }
  if (filterMeta.metric === 'time') {
    return formatSeconds(val);
  }
  if (filterMeta.metric === 'level') {
    return `第 ${Number(val) || 1} 关`;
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

  const pillsHtml = LEADERBOARD_GAME_FILTERS
    .map((g) => `
      <button type="button" class="spa-rec-chip ${g.id === activeGame ? 'is-active' : ''}" data-rec-act="filter-game" data-game-id="${escapeHtml(g.id)}">${escapeHtml(g.label)}</button>
    `)
    .join('');

  let bodyHtml = '';
  if (uiState.boardsLoading) {
    bodyHtml = '<div class="spa-rec-empty spa-muted">正在拉取全服实力榜...</div>';
  } else if (uiState.boardsError) {
    bodyHtml = `<div class="spa-rec-empty spa-muted">全服榜暂不可用：${escapeHtml(uiState.boardsError)}</div>`;
  } else {
    const entries = extractGameBoardEntries(boardsData, activeGame);
    if (entries.length === 0) {
      bodyHtml = '<div class="spa-rec-empty spa-muted">该榜暂无上榜记录，快来做第一个吃螃蟹的人！</div>';
    } else {
      bodyHtml = entries
        .map((entry, idx) => {
          const rank = Number(entry.rank) || idx + 1;
          const isMe = entry.playerId && entry.playerId === rec.profile.playerId;
          const avatarId = entry.avatarGameId || activeGame;
          const metricText = formatBoardMetricValue(filterMeta, entry);
          const subText = entry.label || entry.presetName || entry.bio || '';
          const hl = activeGame === 'mahjong' && entry.highlight ? entry.highlight : null;
          return `
            <div class="spa-rec-rank-row ${isMe ? 'is-me' : ''}" data-player-id="${escapeHtml(entry.playerId || '')}">
              <span class="spa-rec-rank-num">${rank}</span>
              <span class="spa-rec-rank-avatar" aria-hidden="true">${renderBadge(avatarId, { size: 28 })}</span>
              <div class="spa-rec-rank-info">
                <div class="spa-rec-rank-name">${escapeHtml(entry.nickname || '匿名猫友')}${isMe ? '<span class="spa-pill spa-rec-me-pill">我</span>' : ''}</div>
                ${subText ? `<div class="spa-rec-rank-sub spa-muted">${escapeHtml(subText)}</div>` : ''}
                ${hl ? renderHighlightTilesHtml(hl, renderTileSvg, escapeHtml) : ''}
              </div>
              <strong class="spa-rec-rank-val">${escapeHtml(metricText)}</strong>
            </div>
          `;
        })
        .join('');
    }
  }

  return `
    <div class="spa-rec-panel" data-rec-panel="ranks">
      <div class="spa-rec-filter-bar">
        <div class="spa-rec-chips">${pillsHtml}</div>
        <button type="button" class="spa-btn spa-btn-sm spa-rec-refresh-btn" data-rec-act="refresh-boards" title="刷新榜单">${iconSvg('replay', { size: 13 })}</button>
      </div>
      <div class="spa-rec-rank-list">${bodyHtml}</div>
    </div>
  `;
}

function extractFunEntries(boardsData, funKey) {
  if (!boardsData || typeof boardsData !== 'object') return [];
  const raw =
    boardsData.fun?.[funKey] ??
    boardsData.boards?.[funKey] ??
    boardsData[funKey];
  return Array.isArray(raw) ? raw : [];
}

function formatFunMetric(funKey, entry, catalogMap) {
  if (entry.displayValue) return String(entry.displayValue);
  if (funKey === 'playtime') {
    return formatDuration(entry.totalPlayMs ?? entry.playMs ?? entry.value ?? 0);
  }
  if (funKey === 'slowest') {
    const sec = entry.slowestTimeSec ?? entry.timeSec ?? entry.value;
    return formatSeconds(sec, { style: 'zh' });
  }
  const count = Number(entry.playedGamesCount ?? entry.clearedGamesCount ?? entry.value) || 0;
  return `${count} 款`;
}

function renderFunTab({ rec, uiState, boardsData, catalogMap, renderBadge, escapeHtml }) {
  const activeFun = FUN_BOARD_FILTERS.some((f) => f.id === uiState.funKey)
    ? uiState.funKey
    : 'playtime';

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
      bodyHtml = '<div class="spa-rec-empty spa-muted">暂无趣味榜数据，上传战绩即可参与！</div>';
    } else {
      bodyHtml = entries
        .map((entry, idx) => {
          const rank = Number(entry.rank) || idx + 1;
          const isMe = entry.playerId && entry.playerId === rec.profile.playerId;
          const avatarId = entry.avatarGameId || entry.gameId || 'mahjong';
          const metricText = formatFunMetric(activeFun, entry, catalogMap);
          let subText = entry.bio || '';
          if (activeFun === 'slowest' && entry.gameId) {
            const gameLabel = getGameDisplayName(entry.gameId, catalogMap);
            subText = `${gameLabel}${entry.label ? ` · ${entry.label}` : ''}`;
          }
          return `
            <div class="spa-rec-rank-row ${isMe ? 'is-me' : ''}" data-player-id="${escapeHtml(entry.playerId || '')}">
              <span class="spa-rec-rank-num">${rank}</span>
              <span class="spa-rec-rank-avatar" aria-hidden="true">${renderBadge(avatarId, { size: 28 })}</span>
              <div class="spa-rec-rank-info">
                <div class="spa-rec-rank-name">${escapeHtml(entry.nickname || '匿名猫友')}${isMe ? '<span class="spa-pill spa-rec-me-pill">我</span>' : ''}</div>
                ${subText ? `<div class="spa-rec-rank-sub spa-muted">${escapeHtml(subText)}</div>` : ''}
              </div>
              <strong class="spa-rec-rank-val">${escapeHtml(metricText)}</strong>
            </div>
          `;
        })
        .join('');
    }
  }

  return `
    <div class="spa-rec-panel" data-rec-panel="fun">
      <div class="spa-rec-chips">${pillsHtml}</div>
      <div class="spa-rec-rank-list">${bodyHtml}</div>
    </div>
  `;
}

function renderPlayerDetail(player, { catalogMap, renderTileSvg, escapeHtml }) {
  const games = player.games && typeof player.games === 'object' ? Object.entries(player.games) : [];
  const gamesHtml = games.length > 0
    ? games
        .map(([gameId, stat]) => `
          <div class="spa-rec-player-g-row">
            <span>${escapeHtml(getGameDisplayName(gameId, catalogMap))}</span>
            <span class="spa-muted">${escapeHtml(formatDuration(stat?.playMs || 0))}</span>
            <strong>${escapeHtml(formatGameBestSummary(gameId, stat))}</strong>
          </div>
        `)
        .join('')
    : '<div class="spa-muted">暂无分游戏纪录</div>';

  const highlights = Array.isArray(player.highlights) ? player.highlights : [];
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
  const cardsHtml = players
    .map((p) => {
      const pid = String(p.playerId || '');
      const isExpanded = Boolean(pid && pid === expandedId);
      const isMe = Boolean(pid && pid === rec.profile.playerId);
      const favId = p.favoriteGameId || p.summary?.favoriteGameId || p.avatarGameId || 'mahjong';
      const favName = getGameDisplayName(favId, catalogMap);
      const totalMs = p.totalPlayMs ?? p.summary?.totalPlayMs ?? 0;
      const sharedCount = p.sharedHighlightsCount ?? p.summary?.sharedHighlightsCount ?? (Array.isArray(p.highlights) ? p.highlights.length : 0);

      return `
        <div class="spa-rec-player-card ${isExpanded ? 'is-expanded' : ''}" data-player-id="${escapeHtml(pid)}">
          <button type="button" class="spa-rec-player-summary" data-rec-act="toggle-player" data-player-id="${escapeHtml(pid)}" aria-expanded="${isExpanded ? 'true' : 'false'}">
            <span class="spa-rec-player-avatar" aria-hidden="true">${renderBadge(p.avatarGameId || 'mahjong', { size: 36 })}</span>
            <div class="spa-rec-player-meta">
              <div class="spa-rec-player-name">
                <strong>${escapeHtml(p.nickname || '匿名猫友')}</strong>
                ${isMe ? '<span class="spa-pill spa-rec-me-pill">我</span>' : ''}
              </div>
              ${p.bio ? `<div class="spa-rec-player-bio spa-muted">${escapeHtml(p.bio)}</div>` : ''}
              <div class="spa-rec-player-stats spa-muted">
                <span>时长 ${escapeHtml(formatDuration(totalMs))}</span>
                <span>·</span>
                <span>最爱 ${escapeHtml(favName)}</span>
                <span>·</span>
                <span>大胡 ${Number(sharedCount) || 0}</span>
              </div>
            </div>
          </button>
          ${isExpanded ? renderPlayerDetail(p, { catalogMap, renderTileSvg, escapeHtml }) : ''}
        </div>
      `;
    })
    .join('');

  return `<div class="spa-rec-panel" data-rec-panel="players"><div class="spa-rec-players-list">${cardsHtml}</div></div>`;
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
    ? `<button type="button" class="spa-btn spa-btn-sm spa-btn-primary spa-rec-upload-btn" data-rec-act="open-upload">上传我的战绩</button>`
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
    <div class="spa-rec-modal" role="dialog" aria-modal="true" aria-label="我的战绩馆">
      <div class="spa-rec-card">
        <div class="spa-rec-head">
          <div class="spa-rec-title-wrap">
            <span class="spa-rec-title-ico" aria-hidden="true">${icon('trophy', { size: 17 })}</span>
            <strong class="spa-rec-title">我的战绩馆</strong>
          </div>
          <div class="spa-rec-head-actions">
            ${uploadTriggerHtml}
            <button type="button" class="spa-icon-btn" data-rec-act="close" aria-label="关闭战绩馆">${icon('close', { size: 15, strokeWidth: 2.2 })}</button>
          </div>
        </div>
        ${noticeHtml}
        ${uploadDrawerHtml}
        ${tabsHtml}
        <div class="spa-rec-body">${contentHtml}</div>
      </div>
    </div>
  `;
}

/**
 * Render the compact bottom lobby bar that opens the personal records museum.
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
  const highlightsCount = rec.highlights.length;
  const showGlobal = Boolean(leaderboardEnabled);

  return `
    <button type="button" class="spa-lobby-records-bar" data-shell-act="open-records">
      <span class="spa-lobby-records-left">
        <span class="spa-lobby-records-ico" aria-hidden="true">${icon('trophy', { size: 15 })}</span>
        <span class="spa-lobby-records-title">我的战绩馆</span>
        ${showGlobal ? '<span class="spa-pill spa-rec-tag-live">含全服榜</span>' : ''}
      </span>
      <span class="spa-lobby-records-meta">
        <span>${esc(durationText)}</span>
        <span aria-hidden="true">·</span>
        <span>${highlightsCount} 大胡</span>
      </span>
    </button>
  `;
}
