import test from 'node:test';
import assert from 'node:assert/strict';

import { assertPureJson } from '../shell/storage.js';
import { iconSvg, renderGameBadgeSvg } from '../shell/icons.js';
import { renderTileSvg } from '../games/mahjong/svg-tiles.js';
import {
  DEFAULT_LEADERBOARD_API,
  MAX_HIGHLIGHTS,
  MAX_PLAYTIME_DELTA_MS,
  createDefaultRecords,
  normalizeRecords,
  migrateLegacyGameStats,
  recordPlaytime,
  recordGameResult,
  recordMahjongHighlight,
  removeMahjongHighlight,
  getMahjongBigWinThreshold,
  isMahjongBigWin,
  setHighlightShared,
  formatDuration,
  formatSeconds,
  buildSyncPayload,
  syncToLeaderboard,
  fetchLeaderboardBoards,
} from '../shell/records.js';
import {
  LEADERBOARD_GAME_FILTERS,
  FUN_BOARD_FILTERS,
  renderRecordsModalMarkup,
  renderLobbyRecordsFooter,
} from '../shell/records-ui.js';

const TEST_CATALOG = [
  { id: 'mahjong', name: '麻将全集', status: 'ready' },
  { id: '2048', name: '2048', status: 'ready' },
  { id: 'minesweeper', name: '扫雷', status: 'ready' },
  { id: 'freecell', name: '空当接龙', status: 'ready' },
  { id: 'sudoku', name: '数独', status: 'ready' },
  { id: 'spider', name: '蜘蛛纸牌', status: 'ready' },
  { id: 'tetris', name: '俄罗斯方块', status: 'ready' },
  { id: 'watersort', name: '倒水瓶', status: 'ready' },
  { id: 'snake', name: '贪吃蛇', status: 'ready' },
  { id: 'texasholdem', name: '德州扑克', status: 'ready' },
  { id: 'blackjack', name: '21点', status: 'ready' },
];

test('records: createDefaultRecords & normalizeRecords produce pure JSON with stable identity', () => {
  const def = createDefaultRecords();
  assert.equal(def.v, 1);
  assert.equal(def.totalPlayMs, 0);
  assert.match(def.profile.playerId, /^cc_[a-z0-9]{12}$/);
  assert.ok(def.profile.token.length >= 16);
  assert.equal(assertPureJson(def, 'defaultRecords'), true);

  // Preserves existing playerId and token on normalization
  const renormalized = normalizeRecords(def);
  assert.equal(renormalized.profile.playerId, def.profile.playerId);
  assert.equal(renormalized.profile.token, def.profile.token);

  // Sanitizes corrupt/non-finite fields without mutating input
  const dirty = {
    v: 99,
    totalPlayMs: -50,
    games: {
      '2048': { playMs: 12000, wins: -2, played: 3.9, bestScore: 4096, bestTimeSec: NaN },
      '': { playMs: 999 },
    },
    highlights: [
      { id: 'h1', presetName: '国标81番', fanTotal: 12, scoreDelta: 20, handTiles: [0, 1, 99, -1], fans: ['清一色', '清一色'], createdAt: 100 },
      { id: 'h1', presetName: '国标81番', fanTotal: 12, scoreDelta: 20, handTiles: [0, 1], shared: true, createdAt: 200 },
    ],
    profile: { playerId: 'cc_keepme123456', token: 'tok_keepme', nickname: '  猫窝高手  ', bio: '  摸鱼第一  ' },
    lastSyncAt: Infinity,
  };
  const clean = normalizeRecords(dirty);
  assert.equal(assertPureJson(clean, 'cleanRecords'), true);
  assert.equal(clean.v, 1);
  assert.equal(clean.totalPlayMs, 12000);
  assert.equal(clean.games['2048'].wins, 0);
  assert.equal(clean.games['2048'].played, 3);
  assert.equal(clean.games['2048'].bestScore, 4096);
  assert.equal(clean.games['2048'].bestTimeSec, null);
  assert.equal(clean.games[''], undefined);
  assert.equal(clean.highlights.length, 1);
  assert.deepEqual(clean.highlights[0].handTiles, [0, 1]);
  assert.deepEqual(clean.highlights[0].fans, ['清一色']);
  assert.equal(clean.highlights[0].shared, true);
  assert.equal(clean.profile.playerId, 'cc_keepme123456');
  assert.equal(clean.profile.token, 'tok_keepme');
  assert.equal(clean.profile.nickname, '猫窝高手');
  assert.equal(clean.profile.bio, '摸鱼第一');
  assert.equal(clean.lastSyncAt, 0);
});

test('records: migrateLegacyGameStats imports legacy saves without overwriting higher records', () => {
  const rec = createDefaultRecords();
  // Pre-seed higher 2048 score and faster minesweeper best time to verify no downgrade
  rec.games['2048'] = {
    playMs: 60000,
    wins: 2,
    played: 5,
    bestScore: 8192,
    bestTimeSec: null,
    slowestTimeSec: null,
    bestLevel: null,
    bestStreak: null,
    bestLabel: '8192分',
  };
  rec.games.minesweeper = {
    playMs: 0,
    wins: 1,
    played: 1,
    bestScore: null,
    bestTimeSec: 12,
    slowestTimeSec: 12,
    bestLevel: null,
    bestStreak: null,
    bestLabel: '初级 00:12',
  };

  migrateLegacyGameStats(rec, {
    '2048': { score: 1024, bestScore: 4096, moves: 80, won: true },
    minesweeper: { bestTimes: { beginner: 18, expert: 95 }, status: 'won', elapsedMs: 95000 },
    sudoku: { bestTimes: { easy: 140, hard: 620 }, status: 'playing', elapsedMs: 5000 },
    freecell: { wins: 7, gamesPlayed: 11, status: 'won', elapsedMs: 185000 },
    spider: { wins: 3, gamesPlayed: 8, status: 'playing', elapsedMs: 40000 },
    tetris: { score: 1200, bestScore: 15800, lines: 42, level: 6 },
    watersort: { level: 18, bestLevel: 21, clearedLevels: 20, moves: 5 },
    snake: { score: 120, bestScore: 680, moves: 55 },
    mahjong: {
      v: 2,
      activeKey: 'guobiao:single',
      slots: {
        'guobiao:single': { stats: { played: 9, playerWins: 4 } },
        'sichuan:xuezhan': { stats: { played: 6, playerWins: 3 } },
      },
    },
    texasholdem: {
      handNo: 4,
      startingChips: 1000,
      players: [{ seat: 0, chips: 3450 }],
      stats: { handsPlayed: 12, handsWon: 5, championships: 1 },
    },
    blackjack: {
      bankroll: 1850,
      stats: { rounds: 20, wins: 11, streak: 2, bestStreak: 6 },
    },
  });

  assert.equal(rec.games['2048'].bestScore, 8192, 'existing higher 2048 score must not be overwritten');
  assert.equal(rec.games.minesweeper.bestTimeSec, 12, 'existing faster minesweeper time must not be overwritten');
  assert.equal(rec.games.minesweeper.slowestTimeSec, 95);
  assert.equal(rec.games.minesweeper.wins, 2);
  assert.equal(rec.games.minesweeper.subs.beginner.bestTimeSec, 18);
  assert.equal(rec.games.minesweeper.subs.expert.bestTimeSec, 95);

  assert.equal(rec.games.sudoku.bestTimeSec, 140);
  assert.equal(rec.games.sudoku.slowestTimeSec, 620);
  assert.equal(rec.games.sudoku.wins, 2);
  assert.equal(rec.games.sudoku.subs.easy.bestTimeSec, 140);
  assert.equal(rec.games.sudoku.subs.hard.bestTimeSec, 620);

  assert.equal(rec.games.freecell.wins, 7);
  assert.equal(rec.games.freecell.played, 11);
  assert.equal(rec.games.freecell.bestTimeSec, 185);

  assert.equal(rec.games.spider.wins, 3);
  assert.equal(rec.games.spider.played, 8);

  assert.equal(rec.games.tetris.bestScore, 15800);
  assert.equal(rec.games.tetris.bestLevel, 6);

  assert.equal(rec.games.watersort.bestLevel, 21);
  assert.equal(rec.games.watersort.wins, 20);

  assert.equal(rec.games.snake.bestScore, 680);
  assert.equal(rec.games.snake.subs.classic.bestScore, 680);

  assert.equal(rec.games.mahjong.wins, 7);
  assert.equal(rec.games.mahjong.played, 15);
  assert.equal(rec.games.mahjong.subs.guobiao.wins, 4);
  assert.equal(rec.games.mahjong.subs.guobiao.played, 9);
  assert.equal(rec.games.mahjong.subs.sichuan.wins, 3);
  assert.equal(rec.games.mahjong.subs.sichuan.played, 6);

  assert.equal(rec.games.texasholdem.bestScore, 3450);
  assert.equal(rec.games.texasholdem.subs.standard.bestScore, 3450);
  assert.equal(rec.games.texasholdem.wins, 6);
  assert.equal(rec.games.texasholdem.played, 12);

  assert.equal(rec.games.blackjack.bestStreak, 6);
  assert.equal(rec.games.blackjack.wins, 11);
  assert.equal(rec.games.blackjack.played, 20);
  assert.equal(assertPureJson(rec, 'migratedRecords'), true);
});

test('records: playtime clamping, fastest/slowest clear tracking, and top-12 mahjong highlights', () => {
  const rec = createDefaultRecords();

  recordPlaytime(rec, '2048', 45000);
  assert.equal(rec.totalPlayMs, 45000);
  assert.equal(rec.games['2048'].playMs, 45000);

  // Simulate 10-hour OS sleep jump -> clamped to MAX_PLAYTIME_DELTA_MS
  recordPlaytime(rec, '2048', 10 * 3600 * 1000);
  assert.equal(rec.totalPlayMs, 45000 + MAX_PLAYTIME_DELTA_MS);
  assert.equal(rec.games['2048'].playMs, 45000 + MAX_PLAYTIME_DELTA_MS);

  // Invalid deltas ignored
  recordPlaytime(rec, '2048', -1000);
  recordPlaytime(rec, '2048', NaN);
  assert.equal(rec.totalPlayMs, 45000 + MAX_PLAYTIME_DELTA_MS);

  // Fastest + slowest clear tracking + subId + moves
  recordGameResult(rec, { gameId: 'sudoku', subId: 'hard', won: true, timeSec: 268 });
  recordGameResult(rec, { gameId: 'sudoku', subId: 'expert', won: true, timeSec: 2899 });
  recordGameResult(rec, { gameId: 'sudoku', subId: 'hard', won: true, timeSec: 410 });
  recordGameResult(rec, { gameId: 'sudoku', subId: 'hard', won: false, timeSec: 5 }); // lost run must not set bestTimeSec
  assert.equal(rec.games.sudoku.bestTimeSec, 268);
  assert.equal(rec.games.sudoku.slowestTimeSec, 2899);
  assert.equal(rec.games.sudoku.subs.hard.bestTimeSec, 268);
  assert.equal(rec.games.sudoku.subs.hard.slowestTimeSec, 410);
  assert.equal(rec.games.sudoku.subs.expert.bestTimeSec, 2899);
  assert.equal(rec.games.sudoku.wins, 3);
  assert.equal(rec.games.sudoku.played, 4);

  recordGameResult(rec, { gameId: 'spider', subId: '2suit', won: true, timeSec: 320, moves: 145 });
  assert.equal(rec.games.spider.subs['2suit'].bestTimeSec, 320);
  assert.equal(rec.games.spider.subs['2suit'].bestMoves, 145);

  // Mahjong highlights: insert 35 hands, keep top 30 sorted by fanTotal desc, scoreDelta desc
  for (let i = 1; i <= 35; i += 1) {
    recordMahjongHighlight(rec, {
      id: `mj_${i}`,
      presetId: 'guobiao',
      presetName: '国标81番',
      fanTotal: i * 4,
      scoreDelta: i * 10,
      fans: [`番种${i}`],
      handTiles: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 31],
      winTile: 31,
      isSelfDraw: i % 2 === 0,
      createdAt: 1000 + i,
    });
  }
  assert.equal(MAX_HIGHLIGHTS, 30);
  assert.equal(rec.highlights.length, MAX_HIGHLIGHTS);
  assert.equal(rec.highlights[0].fanTotal, 140);
  assert.equal(rec.highlights[29].fanTotal, 24);

  setHighlightShared(rec, 'mj_35', true);
  assert.equal(rec.highlights[0].shared, true);

  // Manual unfavorite removes by id
  removeMahjongHighlight(rec, 'mj_35');
  assert.equal(rec.highlights.length, 29);
  assert.equal(rec.highlights.some((h) => h.id === 'mj_35'), false);

  // Big-win thresholds per Mahjong ruleset
  assert.equal(getMahjongBigWinThreshold('guobiao'), 12);
  assert.equal(getMahjongBigWinThreshold('riichi'), 5);
  assert.equal(getMahjongBigWinThreshold('sichuan'), 4);
  assert.equal(getMahjongBigWinThreshold('hometown'), 4);
  assert.equal(isMahjongBigWin({ presetId: 'guobiao', fanTotal: 11 }), false);
  assert.equal(isMahjongBigWin({ presetId: 'guobiao', fanTotal: 12 }), true);
  assert.equal(isMahjongBigWin({ presetId: 'riichi', fanTotal: 5 }), true);
  assert.equal(isMahjongBigWin({ presetId: 'sichuan', fanTotal: 4 }), true);

  // Formatters
  assert.equal(formatDuration(0), '0分');
  assert.equal(formatDuration(45000), '45秒');
  assert.equal(formatDuration((6 * 60 + 24) * 60 * 1000), '6小时24分');
  assert.equal(formatSeconds(268), '04:28');
  assert.equal(formatSeconds(2899, { style: 'zh' }), '48分19秒');
  assert.equal(formatSeconds(null), '--');
});

test('records: buildSyncPayload, syncToLeaderboard & fetchLeaderboardBoards handle success and errors safely', async () => {
  const rec = createDefaultRecords();
  rec.profile.nickname = '麻将猫';
  rec.profile.avatarGameId = 'mahjong';
  rec.profile.bio = '只胡大牌';
  recordPlaytime(rec, 'mahjong', 120000);
  recordGameResult(rec, { gameId: '2048', won: false, score: 2048 });
  recordMahjongHighlight(rec, {
    id: 'mj_private',
    presetName: '大众麻将',
    fanTotal: 8,
    scoreDelta: 16,
    fans: ['混一色'],
    handTiles: [0, 1, 2],
    winTile: 31,
    isSelfDraw: true,
    shared: false,
  });
  recordMahjongHighlight(rec, {
    id: 'mj_shared',
    presetName: '国标81番',
    fanTotal: 88,
    scoreDelta: 96,
    fans: ['大三元'],
    handTiles: [31, 31, 31, 32, 32, 32, 33, 33, 33, 0, 1, 2, 5],
    winTile: 5,
    isSelfDraw: true,
    shared: true,
  });

  const payload = buildSyncPayload(rec);
  assert.equal(payload.profile.nickname, '麻将猫');
  assert.equal(payload.summary.sharedHighlightsCount, 1);
  assert.equal(payload.highlights.length, 1);
  assert.equal(payload.highlights[0].id, 'mj_shared');
  assert.equal(payload.highlights[0].presetId, 'guobiao');
  assert.equal(assertPureJson(payload, 'syncPayload'), true);

  // 1) syncToLeaderboard success
  let capturedUrl = '';
  let capturedInit = null;
  const syncOk = await syncToLeaderboard(rec, {
    apiBase: `${DEFAULT_LEADERBOARD_API}/`,
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, syncedAt: 1700000000000 }),
      };
    },
  });
  assert.equal(capturedUrl, 'https://rank.catm1.xyz/api/sync');
  assert.equal(capturedInit.method, 'POST');
  assert.equal(syncOk.ok, true);
  assert.equal(syncOk.syncedAt, 1700000000000);

  // 2) 500 error fallback
  const sync500 = await syncToLeaderboard(rec, {
    fetchImpl: async () => ({
      ok: false,
      status: 503,
      json: async () => ({ error: '服务维护中' }),
    }),
  });
  assert.equal(sync500.ok, false);
  assert.equal(sync500.status, 503);
  assert.equal(sync500.error, '服务维护中');

  // 3) Network rejection fallback (must not throw)
  const syncErr = await syncToLeaderboard(rec, {
    fetchImpl: async () => {
      throw new Error('network down');
    },
  });
  assert.equal(syncErr.ok, false);
  assert.match(syncErr.error, /network down/);

  // 4) fetchLeaderboardBoards success & 404 & timeout abort
  const boardsOk = await fetchLeaderboardBoards({
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://rank.catm1.xyz/api/boards');
      assert.equal(init.method, 'GET');
      return {
        ok: true,
        status: 200,
        json: async () => ({ games: { '2048': [] }, players: [] }),
      };
    },
  });
  assert.equal(boardsOk.ok, true);
  assert.ok(boardsOk.data.games);

  const boards404 = await fetchLeaderboardBoards({
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }),
  });
  assert.equal(boards404.ok, false);
  assert.equal(boards404.status, 404);

  const boardsTimeout = await fetchLeaderboardBoards({
    timeoutMs: 15,
    fetchImpl: (_url, init) =>
      new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
  });
  assert.equal(boardsTimeout.ok, false);
  assert.match(boardsTimeout.error, /超时/);
});

test('records-ui: renders global leaderboard tabs, notice, upload drawer, mahjong tiles, and hides all online UI when disabled', () => {
  const rec = createDefaultRecords();
  rec.profile.nickname = '测试<猫>';
  rec.profile.bio = '测试"签名"';
  recordPlaytime(rec, 'mahjong', (6 * 60 + 24) * 60 * 1000, { maxDeltaMs: 24 * 3600 * 1000 });
  recordGameResult(rec, { gameId: '2048', won: true, score: 4096 });
  recordGameResult(rec, { gameId: 'sudoku', subId: 'expert', won: true, timeSec: 2899 });
  recordGameResult(rec, { gameId: 'minesweeper', subId: 'beginner', won: true, timeSec: 11 });
  recordGameResult(rec, { gameId: 'minesweeper', subId: 'expert', won: true, timeSec: 95 });
  recordMahjongHighlight(rec, {
    id: 'hl_big',
    presetId: 'riichi',
    presetName: '立直麻将',
    fanTotal: 13,
    scoreDelta: 32000,
    fans: ['国士无双'],
    handTiles: [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33],
    melds: [{ type: 'peng', tiles: [31, 31, 31] }],
    winTile: 33,
    isSelfDraw: true,
    shared: false,
  });

  const boardsData = {
    games: {
      mahjong: {
        subs: {
          guobiao: [],
          riichi: [
            {
              rank: 1,
              playerId: rec.profile.playerId,
              nickname: '测试<猫>',
              avatarGameId: 'mahjong',
              fanTotal: 13,
              scoreDelta: 32000,
              presetName: '立直麻将',
              valSub: '+32000分',
              highlight: rec.highlights[0],
            },
          ],
          sichuan: [],
          hometown: [],
        },
      },
      minesweeper: {
        subs: {
          beginner: [{ rank: 1, playerId: rec.profile.playerId, nickname: '扫雷快手', displayValue: '00:11', valSub: '最快' }],
          expert: [],
        },
      },
      '2048': [{ rank: 1, playerId: 'cc_other', nickname: '滑块王', avatarGameId: '2048', value: 16384 }],
    },
    fun: {
      wall: [
        {
          rank: 1,
          playerId: rec.profile.playerId,
          nickname: '测试<猫>',
          avatarGameId: 'mahjong',
          presetName: '立直麻将',
          fanTotal: 13,
          scoreDelta: 32000,
          fans: ['国士无双'],
          highlight: rec.highlights[0],
        },
      ],
      playtime: [{ rank: 1, playerId: rec.profile.playerId, nickname: '肝帝猫', totalPlayMs: 36000000 }],
      slowest: [{ rank: 1, playerId: 'cc_turtle', nickname: '慢吞吞', gameId: 'sudoku', subLabel: '数独 · 专家', slowestTimeSec: 2899 }],
    },
    players: [
      {
        playerId: 'cc_other',
        nickname: '大胡收藏家',
        avatarGameId: 'mahjong',
        bio: '只胡役满',
        totalPlayMs: 7200000,
        favoriteGameId: 'mahjong',
        sharedHighlightsCount: 1,
        games: {
          '2048': { playMs: 120000, bestScore: 2048 },
          minesweeper: { playMs: 60000, bestTimeSec: 11, subs: { beginner: { bestTimeSec: 11 }, expert: { bestTimeSec: 95 } } },
        },
        highlights: [rec.highlights[0]],
      },
    ],
  };

  // Enabled + notice not dismissed + upload drawer open + personal sub breakdown
  const htmlMine = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    noticeDismissed: false,
    uiState: { tab: 'mine', uploadOpen: true },
    boardsData,
    catalog: TEST_CATALOG,
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });
  assert.match(htmlMine, /data-rec-act="dismiss-notice"/);
  assert.match(htmlMine, /已开启全服排行榜，不想比拼可随时在右上角设置中关闭/);
  assert.match(htmlMine, /data-rec-act="open-upload"/);
  assert.match(htmlMine, /data-rec-act="submit-sync"/);
  assert.match(htmlMine, /data-rec-act="switch-tab"/);
  assert.match(htmlMine, /data-rec-act="toggle-share"/);
  assert.match(htmlMine, /晒上全服墙/);
  assert.match(htmlMine, /spa-mj-tile-svg/, 'must render real SVG mahjong tiles');
  assert.match(htmlMine, /spa-rec-detail-card/, 'mine tab must show detailed accordion archive cards');
  assert.match(htmlMine, /spa-rec-kpi-grid/, 'expanded archive card shows KPI grid');
  assert.match(htmlMine, /spa-rec-sub-table/, 'expanded archive card shows aligned sub-mode table');
  assert.match(htmlMine, /data-rec-act="remove-highlight"/, 'highlight card has manual unfavorite star button');
  assert.match(htmlMine, /data-rec-act="filter-hl"/, 'highlight album has rule filter chips');
  assert.match(htmlMine, /初级/);
  assert.match(htmlMine, /高级/);
  assert.match(htmlMine, /立直/);
  assert.match(htmlMine, /6小时24分/);
  assert.ok(!htmlMine.includes('测试<猫>'), 'must escape HTML in user nickname');
  assert.match(htmlMine, /测试&lt;猫&gt;/);

  // Ranks tab: 11 game filters + 2-level sub-category bar for Mahjong (riichi)
  const htmlRanks = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    noticeDismissed: true,
    uiState: { tab: 'ranks', rankGameId: 'mahjong', rankSubId: 'riichi' },
    boardsData,
    catalog: TEST_CATALOG,
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });
  assert.ok(!htmlRanks.includes('data-rec-act="dismiss-notice"'));
  assert.equal(LEADERBOARD_GAME_FILTERS.length, 11);
  for (const g of LEADERBOARD_GAME_FILTERS) {
    assert.ok(htmlRanks.includes(g.label), `missing filter label ${g.label}`);
  }
  assert.match(htmlRanks, /spa-rec-dock-panel/);
  assert.match(htmlRanks, /data-rec-act="filter-sub"/);
  assert.match(htmlRanks, /国标/);
  assert.match(htmlRanks, /立直/);
  assert.match(htmlRanks, /四川/);
  assert.match(htmlRanks, /大众/);
  assert.match(htmlRanks, /spa-mj-tile-svg/);

  // Single-tier game (2048) must NOT render sub-filter bar
  const htmlRanks2048 = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    noticeDismissed: true,
    uiState: { tab: 'ranks', rankGameId: '2048' },
    boardsData,
    catalog: TEST_CATALOG,
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });
  assert.ok(!htmlRanks2048.includes('data-rec-act="filter-sub"'));
  assert.match(htmlRanks2048, /滑块王/);

  // Fun tab: wall shows mahjong tiles; slowest shows 48分19秒 + 数独 · 专家
  const htmlFunWall = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    noticeDismissed: true,
    uiState: { tab: 'fun', funKey: 'wall' },
    boardsData,
    catalog: TEST_CATALOG,
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });
  assert.match(htmlFunWall, /全服大胡墙/);
  assert.match(htmlFunWall, /spa-mj-tile-svg/);

  const htmlFun = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    noticeDismissed: true,
    uiState: { tab: 'fun', funKey: 'slowest' },
    boardsData,
    catalog: TEST_CATALOG,
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });
  for (const f of FUN_BOARD_FILTERS) {
    assert.ok(htmlFun.includes(f.label));
  }
  assert.match(htmlFun, /48分19秒/);
  assert.match(htmlFun, /数独 · 专家/);

  // Players tab: expanded player card shows games, per-difficulty sub breakdown & mahjong tiles
  const htmlPlayers = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    noticeDismissed: true,
    uiState: { tab: 'players', expandedPlayerId: 'cc_other' },
    boardsData,
    catalog: TEST_CATALOG,
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });
  assert.match(htmlPlayers, /data-rec-act="toggle-player"/);
  assert.match(htmlPlayers, /data-role="player-detail"/);
  assert.match(htmlPlayers, /spa-rec-sub-table is-compact/);
  assert.match(htmlPlayers, /spa-mj-tile-svg/);

  // Disabled mode: NEVER renders any global leaderboard UI, upload button, share button, or notice
  const htmlDisabled = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: false,
    noticeDismissed: false,
    uiState: { tab: 'ranks', uploadOpen: true },
    boardsData,
    catalog: TEST_CATALOG,
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });
  for (const forbidden of [
    'dismiss-notice',
    'open-upload',
    'submit-sync',
    'switch-tab',
    'toggle-share',
    'filter-game',
    'filter-sub',
    'filter-fun',
    'toggle-player',
    '上传我的战绩',
    '上传战绩',
    '晒上全服墙',
    '全服大胡墙',
    '全服榜',
    '玩家名单',
    '已开启全服排行榜',
  ]) {
    assert.ok(!htmlDisabled.includes(forbidden), `disabled mode leaked "${forbidden}"`);
  }
  assert.match(htmlDisabled, /我的战绩馆/);
  assert.match(htmlDisabled, /spa-mj-tile-svg/);
  assert.match(htmlDisabled, /6小时24分/);

  const htmlWithHidden = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    noticeDismissed: true,
    uiState: { tab: 'mine', uploadOpen: true },
    catalog: [...TEST_CATALOG, { id: 'dice-probe', name: '骰子验机', status: 'ready', hidden: true }],
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });
  assert.ok(!htmlWithHidden.includes('dice-probe') && !htmlWithHidden.includes('骰子验机'), 'hidden games like dice-probe never appear in records hall');

  // Expanded player detail handles sparse server game entries (undefined bestTimeSec/bestScore) cleanly
  const htmlSparsePlayer = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    noticeDismissed: true,
    uiState: { tab: 'players', expandedPlayerId: 'cc_sparse' },
    boardsData: {
      players: [{
        playerId: 'cc_sparse',
        nickname: '测试猫',
        avatarGameId: 'mahjong',
        games: {
          freecell: { playMs: 0, wins: 11, played: 40 },
          mahjong: { playMs: 0, wins: 43, played: 106 },
          texasholdem: { playMs: 50000, wins: 0, played: 1 },
        },
      }],
    },
    catalog: TEST_CATALOG,
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });
  assert.ok(htmlSparsePlayer.includes('11 胜'), 'freecell shows wins instead of 最快 --');
  assert.ok(htmlSparsePlayer.includes('43 胜'), 'mahjong shows wins instead of 最高 0 分');
  assert.ok(!htmlSparsePlayer.includes('最快 --') && !htmlSparsePlayer.includes('最高 0 筹码'), 'no broken undefined fallbacks');

  // Lobby footer: enabled vs disabled
  const footerOn = renderLobbyRecordsFooter({ records: rec, leaderboardEnabled: true, iconSvg });
  assert.match(footerOn, /data-shell-act="open-records"/);
  assert.match(footerOn, /我的战绩馆/);
  assert.match(footerOn, /含全服榜/);
  assert.match(footerOn, /6小时24分/);
  assert.match(footerOn, /1 大胡/);

  const footerOff = renderLobbyRecordsFooter({ records: rec, leaderboardEnabled: false, iconSvg });
  assert.match(footerOff, /data-shell-act="open-records"/);
  assert.match(footerOff, /我的战绩馆/);
  assert.ok(!footerOff.includes('含全服榜'));
  assert.ok(!footerOff.includes('全服'));
});
