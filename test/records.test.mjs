import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';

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
  saveMahjongHighlight,
  recordMahjongHighlight,
  removeMahjongHighlight,
  getMahjongBigWinThreshold,
  isMahjongBigWin,
  setHighlightShared,
  getPokerHandRank,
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
  assert.equal(rec.games.snake.subs.classic.bestScore, 120);

  assert.equal(rec.games.mahjong.wins, 7);
  assert.equal(rec.games.mahjong.played, 15);
  assert.equal(rec.games.mahjong.subs.guobiao.wins, 4);
  assert.equal(rec.games.mahjong.subs.guobiao.played, 9);
  assert.equal(rec.games.mahjong.subs.sichuan.wins, 3);
  assert.equal(rec.games.mahjong.subs.sichuan.played, 6);

  assert.equal(rec.games.texasholdem.bestScore, 3450);
  assert.equal(rec.games.texasholdem.subs.standard.bestScore, 3450);
  assert.equal(rec.games.texasholdem.wins, 5);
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
  assert.equal(LEADERBOARD_GAME_FILTERS.length, 15);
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
  assert.match(htmlDisabled, /<strong class="spa-rec-title">战绩馆<\/strong>/);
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

  // Lobby top records strip: enabled vs disabled
  const footerOn = renderLobbyRecordsFooter({ records: rec, leaderboardEnabled: true, iconSvg });
  assert.match(footerOn, /data-shell-act="open-records"/);
  assert.match(footerOn, /<span class="spa-lobby-records-title">战绩馆<\/span>/);
  assert.ok(!footerOn.includes('我的战绩馆'));
  assert.match(footerOn, /class="spa-pill spa-pill-ready">含全服榜<\/span>/);
  assert.match(footerOn, /6小时24分/);
  assert.ok(!footerOn.includes('大胡'));

  const footerOff = renderLobbyRecordsFooter({ records: rec, leaderboardEnabled: false, iconSvg });
  assert.match(footerOff, /data-shell-act="open-records"/);
  assert.match(footerOff, /<span class="spa-lobby-records-title">战绩馆<\/span>/);
  assert.ok(!footerOff.includes('含全服榜'));
  assert.ok(!footerOff.includes('全服'));
});

test('records: #08/#12/#13/#15/#27/#29 one-time migration, mode isolation, watersort clearedLevels, ranked min time, full highlights & poker hand rank', () => {
  // #08: Repeated migration never double-counts or turns first run into 2 runs
  const recOnce = createDefaultRecords();
  const legacySnap = {
    '2048': { score: 128, bestScore: 512, moves: 14 },
    watersort: { level: 1, bestLevel: 1, clearedLevels: 0, moves: 3 },
  };
  migrateLegacyGameStats(recOnce, legacySnap);
  assert.equal(recOnce.migratedLegacy['2048'], true);
  assert.equal(recOnce.games['2048'].played, 1);
  // #13: Level 1 with 0 cleared levels must NOT set clearedLevels or wins > 0
  assert.equal(recOnce.games.watersort.clearedLevels, null);
  assert.equal(recOnce.games.watersort.wins, 0);

  // Refresh a live high score without importing the historical round and win counts again
  recOnce.games['2048'].played = 1;
  migrateLegacyGameStats(recOnce, { '2048': { score: 9999, bestScore: 9999, won: true } });
  assert.equal(recOnce.games['2048'].bestScore, 9999);
  assert.equal(recOnce.games['2048'].played, 1);
  assert.equal(recOnce.games['2048'].wins, 0);

  // #12: Snake mode switch (wrap with score=0, bestScore=680) must NOT pollute subs.wrap
  // #12: Texas Hold'em mode switch (headsup with handNo=1, startingChips=1000) must NOT pollute subs.headsup
  const recModes = createDefaultRecords();
  migrateLegacyGameStats(recModes, {
    snake: { mode: 'wrap', score: 0, bestScore: 680, moves: 20 },
    texasholdem: {
      mode: 'headsup',
      handNo: 1,
      startingChips: 1000,
      players: [{ seat: 0, chips: 1000 }],
      stats: { handsPlayed: 12, handsWon: 5, championships: 0 },
    },
  });
  assert.equal(recModes.games.snake.bestScore, 680);
  assert.equal(recModes.games.snake.subs.wrap, undefined, 'unplayed/zero-score wrap mode must not inherit classic bestScore');
  assert.equal(recModes.games.texasholdem.subs.headsup, undefined, 'fresh unplayed headsup table must not record startingChips into sub');

  // #13: Watersort recordGameResult records clearedLevels cleanly
  const recWs = createDefaultRecords();
  recordGameResult(recWs, { gameId: 'watersort', won: true, level: 2, clearedLevels: 1 });
  assert.equal(recWs.games.watersort.clearedLevels, 1);
  assert.equal(recWs.games.watersort.bestLabel, '已通 1 关');

  // #15: <3s anomaly on minesweeper/sudoku/freecell/spider does not block a legitimate 12s bestRankedTimeSec
  const recFast = createDefaultRecords();
  recordGameResult(recFast, { gameId: 'minesweeper', subId: 'beginner', won: true, timeSec: 1 });
  assert.equal(recFast.games.minesweeper.subs.beginner.bestTimeSec, 1);
  assert.equal(recFast.games.minesweeper.subs.beginner.bestRankedTimeSec, null);
  recordGameResult(recFast, { gameId: 'minesweeper', subId: 'beginner', won: true, timeSec: 12 });
  assert.equal(recFast.games.minesweeper.subs.beginner.bestTimeSec, 1);
  assert.equal(recFast.games.minesweeper.subs.beginner.bestRankedTimeSec, 12);

  // #27: Full 30 highlights reports saved=false, reason='full' when new hand is lower than all 30
  const recHl = createDefaultRecords();
  for (let i = 1; i <= 30; i += 1) {
    const res = saveMahjongHighlight(recHl, {
      presetId: 'guobiao',
      presetName: '国标81番',
      fanTotal: 20 + i,
      scoreDelta: 40 + i,
      handTiles: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 31],
      winTile: 31,
      createdAt: 1000 + i,
    });
    assert.equal(res.saved, true);
  }
  const rejected = saveMahjongHighlight(recHl, {
    presetId: 'guobiao',
    presetName: '国标81番',
    fanTotal: 12,
    scoreDelta: 12,
    handTiles: [0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 31],
    winTile: 31,
    createdAt: 9999,
  });
  assert.equal(rejected.saved, false);
  assert.equal(rejected.reason, 'full');
  assert.equal(recHl.highlights.length, 30);

  const replaced = saveMahjongHighlight(recHl, {
    presetId: 'guobiao',
    presetName: '国标81番',
    fanTotal: 120,
    scoreDelta: 200,
    handTiles: [31, 31, 31, 32, 32, 32, 33, 33, 33, 0, 1, 2, 5],
    winTile: 5,
    createdAt: 10000,
  });
  assert.equal(replaced.saved, true);
  assert.equal(replaced.replaced, true);
  assert.ok(replaced.dropped);

  // #29: Texas Hold'em bestHand obeys 10-tier poker hand rank
  assert.ok(getPokerHandRank('皇家同花顺') > getPokerHandRank('同花顺'));
  assert.ok(getPokerHandRank('四条') > getPokerHandRank('葫芦'));
  assert.ok(getPokerHandRank('两对') > getPokerHandRank('一对'));
  const recPoker = createDefaultRecords();
  recordGameResult(recPoker, { gameId: 'texasholdem', subId: 'standard', won: true, bestHand: '四条', score: 2000 });
  recordGameResult(recPoker, { gameId: 'texasholdem', subId: 'standard', won: true, bestHand: '一对', score: 2500 });
  assert.equal(recPoker.games.texasholdem.subs.standard.bestHand, '四条', 'weaker hand must not overwrite 四条');
  recordGameResult(recPoker, { gameId: 'texasholdem', subId: 'standard', won: true, bestHand: '同花顺', score: 3000 });
  assert.equal(recPoker.games.texasholdem.subs.standard.bestHand, '同花顺', 'stronger hand upgrades bestHand');
});

test('records-ui: #13/#17/#28/#30 dedupes winTile, avoids fake mahjong peak splice, uses avatars map, paginates players & wraps sub-table', () => {
  const rec = createDefaultRecords();
  // #28: 14-tile hand containing winTile (33) must strip 1 copy so total rendered tiles is 14 (13 + 1 winTile)
  recordMahjongHighlight(rec, {
    id: 'hl_14',
    presetId: 'guobiao',
    presetName: '国标81番',
    fanTotal: 24,
    scoreDelta: 48,
    fans: ['清一色'],
    handTiles: [0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 33],
    melds: [],
    winTile: 33,
    isSelfDraw: true,
    createdAt: 1000,
  });
  // #28: Hand A had 24番 +48, another unrelated game had bestScore=999 -> must NOT splice "24番 +999"
  rec.games.mahjong = {
    playMs: 60000,
    wins: 2,
    played: 4,
    subs: {
      guobiao: { wins: 2, played: 4, bestFan: 24, bestFanScore: 48, bestScore: 999 },
    },
  };
  rec.games.watersort = {
    playMs: 30000,
    wins: 5,
    played: 6,
    bestLevel: 6,
    clearedLevels: 5,
  };

  // #17: 25 players + top-level avatars map
  const manyPlayers = Array.from({ length: 25 }, (_, i) => ({
    playerId: `cc_p${i}`,
    nickname: `玩家${i}`,
    avatarGameId: 'mahjong',
    totalPlayMs: 10000 + i * 1000,
    favoriteGameId: '2048',
    sharedHighlightsCount: 0,
  }));
  const boardsData = {
    playerCount: 25,
    avatars: {
      cc_p0: 'data:image/png;base64,AAAA',
    },
    games: {
      watersort: [{ rank: 1, playerId: 'cc_p0', nickname: '玩家0', avatarGameId: 'watersort', displayValue: '已通 5 关', valSub: '通关数' }],
    },
    fun: { wall: [], playtime: [], slowest: [] },
    players: manyPlayers,
  };

  const htmlMine = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    noticeDismissed: true,
    uiState: { tab: 'mine', uploadOpen: true, expandedGameIds: ['mahjong', 'watersort'] },
    boardsData,
    catalog: TEST_CATALOG,
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });

  // 14 tiles rendered total (13 in .spa-rec-mj-hand + 1 in .spa-rec-mj-win)
  const handBlock = htmlMine.split('<span class="spa-rec-mj-hand">')[1]?.split('<span class="spa-rec-mj-win"')[0] || '';
  assert.equal((handBlock.match(/<svg /g) || []).length, 13, 'hand must strip 1 winTile when 14 tiles are stored');
  // Peak must be "24番 +48", never "24番 +999"
  assert.ok(htmlMine.includes('24番 +48'));
  assert.ok(!htmlMine.includes('24番 +999'));
  // Watersort shows 已通 5 关
  assert.ok(htmlMine.includes('已通 5 关'));
  // #30: Upload drawer is inside .spa-rec-body and sub-table wrapped in .spa-rec-sub-table-wrap
  const bodyIdx = htmlMine.indexOf('<div class="spa-rec-body">');
  const uploadIdx = htmlMine.indexOf('data-role="upload-drawer"');
  assert.ok(bodyIdx >= 0 && uploadIdx > bodyIdx, 'upload drawer must be inside .spa-rec-body');
  assert.ok(htmlMine.includes('class="spa-rec-sub-table-wrap"'));

  const htmlPlayers = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    noticeDismissed: true,
    uiState: { tab: 'players', playersVisibleCount: 20 },
    boardsData,
    catalog: TEST_CATALOG,
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });
  assert.ok(htmlPlayers.includes('data:image/png;base64,AAAA'), 'renders custom avatar from boardsData.avatars dictionary');
  assert.ok(htmlPlayers.includes('玩家19'));
  assert.ok(!htmlPlayers.includes('玩家20'), 'paginates players at 20 initially');
  assert.ok(htmlPlayers.includes('data-rec-act="load-more-players"'));
});

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on('error', reject);
  });
}

async function startRankServer(dataDir) {
  const port = await getFreePort();
  const child = spawn(process.execPath, ['/opt/catcart-rank/server.mjs'], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server start timeout')), 4000);
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('listening')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (chunk) => {
      // ignore non-fatal warnings unless exit
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early with ${code}`));
    });
  });
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    stop: async () => {
      child.kill('SIGTERM');
      await new Promise((r) => child.on('exit', r));
    },
  };
}

test('server: #02 backup/readOnly safety, #13 watersort clearedLevels, #15 slowest max & ranked time, #16 tuple sort, #17 lean boards', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcart-rank-test-'));
  try {
    // 1. Fresh dir -> sync two players -> verify backup creation, tuple sorting, watersort, slowest, lean boards
    const srv1 = await startRankServer(tmpDir);
    try {
      const p1 = {
        playerId: 'cc_player000001',
        token: 'tok_secret_111111111111',
        profile: { nickname: '大胡王', avatarGameId: 'mahjong', customAvatar: 'data:image/png;base64,AAAA' },
        summary: { totalPlayMs: 120000 },
        games: {
          blackjack: { playMs: 60000, wins: 5, played: 8, bestStreak: 3, bestScore: 1000 },
          minesweeper: {
            playMs: 60000,
            wins: 2,
            played: 2,
            bestTimeSec: 1,
            bestRankedTimeSec: 15,
            slowestTimeSec: 500,
            subs: {
              beginner: { wins: 1, played: 1, bestTimeSec: 1, bestRankedTimeSec: 15, slowestTimeSec: 40 },
            },
          },
          watersort: { playMs: 10000, wins: 0, played: 1, bestLevel: 1, clearedLevels: 0 },
        },
        highlights: [
          {
            id: 'hl_1',
            gameId: 'mahjong',
            presetId: 'guobiao',
            presetName: '国标',
            fanTotal: 16,
            scoreDelta: 100,
            fans: ['清一色'],
            handTiles: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 31],
            winTile: 31,
            isSelfDraw: true,
          },
        ],
      };
      const p2 = {
        playerId: 'cc_player000002',
        token: 'tok_secret_222222222222',
        profile: { nickname: '土豪哥', avatarGameId: 'blackjack' },
        summary: { totalPlayMs: 90000 },
        games: {
          blackjack: { playMs: 90000, wins: 5, played: 8, bestStreak: 2, bestScore: 150000 },
          watersort: { playMs: 30000, wins: 4, played: 5, bestLevel: 5, clearedLevels: 4 },
        },
        highlights: [
          {
            id: 'hl_2',
            gameId: 'mahjong',
            presetId: 'guobiao',
            presetName: '国标',
            fanTotal: 8,
            scoreDelta: 150000,
            fans: ['碰碰和'],
            handTiles: [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4],
            winTile: 4,
            isSelfDraw: false,
          },
        ],
      };

      const r1 = await fetch(`${srv1.baseUrl}/api/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p1),
      });
      assert.equal(r1.status, 200);
      const r2 = await fetch(`${srv1.baseUrl}/api/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p2),
      });
      assert.equal(r2.status, 200);

      // data.json.bak should exist after second write
      assert.equal(fs.existsSync(path.join(tmpDir, 'data.json.bak')), true);

      const boardsRes = await fetch(`${srv1.baseUrl}/api/boards?rosterLimit=1`);
      const boards = await boardsRes.json();

      // #17: lean schema (avatars dict, no redundant aliases, rosterLimit=1)
      assert.equal(boards.byGame, undefined);
      assert.equal(boards.roster, undefined);
      assert.equal(boards.wall, undefined);
      assert.equal(boards.avatars.cc_player000001, 'data:image/png;base64,AAAA');
      assert.equal(boards.players.length, 1);
      assert.equal(boards.hasMorePlayers, true);
      assert.equal(boards.players[0].customAvatar, undefined);

      // #16: Tuple sorting prevents 2 streak + 150k chips from beating 3 streak + 1k chips
      assert.equal(boards.games.blackjack[0].playerId, 'cc_player000001');
      assert.equal(boards.games.mahjong.subs.guobiao[0].playerId, 'cc_player000001');

      // #15: Slowest board keeps 500s total even though beginner sub had 40s; fastest uses 15s ranked time
      assert.equal(boards.fun.slowest[0].slowestTimeSec, 500);
      assert.equal(boards.games.minesweeper.subs.beginner[0].metric, 15);

      // #13: Watersort omits p1 (clearedLevels=0) and displays p2 as 已通 4 关
      assert.equal(boards.games.watersort.length, 1);
      assert.equal(boards.games.watersort[0].playerId, 'cc_player000002');
      assert.equal(boards.games.watersort[0].displayValue, '已通 4 关');
    } finally {
      await srv1.stop();
    }

    // 2. #02: Corrupt data.json -> auto-recovers from data.json.bak without wiping
    const dataPath = path.join(tmpDir, 'data.json');
    fs.writeFileSync(dataPath, '{corrupted json!!!', 'utf8');
    const srv2 = await startRankServer(tmpDir);
    try {
      const h = await (await fetch(`${srv2.baseUrl}/api/health`)).json();
      assert.equal(h.players >= 1, true, 'must recover from data.json.bak');
      assert.equal(h.readOnly, false);
    } finally {
      await srv2.stop();
    }

    // 3. #02: Corrupt BOTH data.json AND data.json.bak -> readOnly=true, POST /api/sync returns 503, original corrupt file untouched
    fs.writeFileSync(dataPath, 'CORRUPT_ORIGINAL_KEEP_ME', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'data.json.bak'), 'CORRUPT_BAK', 'utf8');
    const srv3 = await startRankServer(tmpDir);
    try {
      const h = await (await fetch(`${srv3.baseUrl}/api/health`)).json();
      assert.equal(h.readOnly, true);
      const syncRes = await fetch(`${srv3.baseUrl}/api/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId: 'cc_new000001', token: 'tok_123456789012', profile: { nickname: 'A' } }),
      });
      assert.equal(syncRes.status, 503);
      assert.equal(fs.readFileSync(dataPath, 'utf8'), 'CORRUPT_ORIGINAL_KEEP_ME', 'must never overwrite original data.json in read-only mode');
    } finally {
      await srv3.stop();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('#18/#20/#23: records migration excludes AI mahjong selfDraws, avoids holdem championship double-win, and server accepts negative scoreDelta', async () => {
  // #18 + #23 migration assertions
  const rec = createDefaultRecords();
  migrateLegacyGameStats(rec, {
    mahjong: {
      v: 2,
      activeKey: 'riichi:endless',
      slots: {
        'riichi:endless': { stats: { played: 5, playerWins: 0, selfDraws: 3, playerSelfDraws: 0 } },
        'guobiao:east': { stats: { played: 4, playerWins: 2, selfDraws: 3, playerSelfDraws: 1 } },
      },
    },
    texasholdem: {
      handNo: 2,
      startingChips: 1000,
      players: [{ seat: 0, chips: 4000 }],
      stats: { handsPlayed: 1, handsWon: 1, championships: 1 },
    },
  });
  assert.equal(rec.games.mahjong.selfDraws, 1, 'AI self-draws must not inflate player selfDraws');
  assert.equal(rec.games.mahjong.played, 9);
  assert.equal(rec.games.mahjong.wins, 2);
  assert.equal(rec.games.texasholdem.wins, 1, '1-hand championship must count as 1 win, not 2');
  assert.equal(rec.games.texasholdem.played, 1);
  assert.equal(rec.games.texasholdem.championships, 1);

  // #20 server preserves 0 and negative scoreDelta for Sichuan highlights
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcart-rank-neg-'));
  try {
    const srv = await startRankServer(tmpDir);
    try {
      const payload = {
        playerId: 'cc_negplayer1',
        token: 'tok_secret_neg_123456',
        profile: { nickname: '血流大胡', avatarGameId: 'mahjong' },
        summary: { totalPlayMs: 10000 },
        games: { mahjong: { playMs: 10000, wins: 1, played: 1 } },
        highlights: [
          {
            id: 'hl_neg_1',
            gameId: 'mahjong',
            presetId: 'sichuan',
            presetName: '四川麻将',
            fanTotal: 4,
            scoreDelta: -24,
            fans: ['清一色'],
            handTiles: [0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 8, 8, 8],
            winTile: 8,
            isSelfDraw: false,
          },
        ],
      };
      const syncRes = await fetch(`${srv.baseUrl}/api/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(syncRes.status, 200);
      const boards = await (await fetch(`${srv.baseUrl}/api/boards`)).json();
      const sichuanEntry = boards.games.mahjong.subs.sichuan[0];
      assert.equal(sichuanEntry.scoreDelta, -24);
      assert.equal(sichuanEntry.valSub, '-24分');
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('catnest: personal manor archive, monotonic peak sync, 4 leaderboard sub-boards & server E2E', async () => {
  const rec = createDefaultRecords();
  rec.profile.nickname = '庄园主阿橘';
  rec.profile.avatarGameId = 'catnest';
  rec.profile.favoriteGameId = 'catnest';

  // 1) Untouched brand-new save should NOT pollute records
  const nowMs = Date.now();
  migrateLegacyGameStats(rec, {
    catnest: {
      level: 1,
      xp: 0,
      gold: 300,
      createdAt: nowMs,
      lastSettledAt: nowMs,
      plots: [{ status: 'empty' }],
      animals: [],
      pets: [],
      restaurant: { salesHistory: { totalRevenue: 0, totalSold: 0 }, recipeMastery: {} },
      expeditions: { tripSeq: 0, maps: {}, permanentDiscoveries: { shards: [], coats: [], fishKings: [] } },
    },
  });
  assert.equal(rec.games.catnest, undefined);

  // 2) Active manor save populates manor archive & all 4 sub-boards
  const richSave = {
    level: 6,
    xp: 2850,
    gold: 18600,
    createdAt: nowMs - 4 * 86_400_000,
    lastSettledAt: nowMs,
    plots: [{ status: 'growing' }],
    animals: [{ uid: 'a1' }],
    pets: [
      { uid: 'p1', certs: { farm: 2, kitchen: 1 } },
      { uid: 'p2', certs: { ranch: 1 } },
    ],
    furniture: {
      f1: { built: true, refined: true },
      f2: { built: true, refined: false },
    },
    restaurant: {
      salesHistory: { totalRevenue: 24500, totalSold: 420 },
      recipeMastery: {
        r1: { xp: 120 },
        r2: { xp: 150 },
        r3: { xp: 60 },
      },
    },
    expeditions: {
      tripSeq: 12,
      maps: { m1: { runs: 12 } },
      permanentDiscoveries: {
        shards: ['s1', 's2', 's3'],
        coats: ['c1', 'c2', 'c3', 'c4'],
        fishKingTotalCount: 3,
        fishKings: [
          { uid: 'fk1', fishId: 'carp', title: '金鳞锦鲤王', weightKg: 9.4 },
          { uid: 'fk2', fishId: 'tuna', title: '深海蓝鳍王', weightKg: 28.6 },
        ],
      },
    },
  };
  migrateLegacyGameStats(rec, { catnest: richSave });
  assert.equal(rec.games.catnest.manor.level, 6);
  assert.equal(rec.games.catnest.manor.peakGold, 18600);
  assert.equal(rec.games.catnest.manor.totalRevenue, 24500);
  assert.equal(rec.games.catnest.manor.totalSold, 420);
  assert.equal(rec.games.catnest.manor.fiveStarRecipes, 2);
  assert.equal(rec.games.catnest.manor.petCount, 2);
  assert.equal(rec.games.catnest.manor.certCount, 4);
  assert.equal(rec.games.catnest.manor.furnitureBuilt, 2);
  assert.equal(rec.games.catnest.manor.furnitureRefined, 1);
  assert.equal(rec.games.catnest.manor.expeditionRuns, 12);
  assert.equal(rec.games.catnest.manor.shardCount, 3);
  assert.equal(rec.games.catnest.manor.coatCount, 4);
  assert.equal(rec.games.catnest.manor.fishKingCount, 3);
  assert.equal(rec.games.catnest.manor.heaviestKingKg, 29);
  assert.equal(rec.games.catnest.manor.heaviestKingTitle, '深海蓝鳍王');
  assert.equal(rec.games.catnest.manor.daysPlayed, 5);
  assert.equal(rec.games.catnest.wins, 0);

  // 3) Spending gold never reduces historical peakGold
  migrateLegacyGameStats(rec, { catnest: { ...richSave, gold: 420 } });
  assert.equal(rec.games.catnest.manor.peakGold, 18600);
  assert.equal(rec.games.catnest.subs.wealth.bestScore, 18600);

  // 4) E2E sync & boards on isolated rank server + UI render check
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcart-rank-catnest-'));
  try {
    const srv = await startRankServer(tmpDir);
    try {
      const payload = buildSyncPayload(rec);
      assert.equal(payload.games.catnest.manor.peakGold, 18600);
      const syncRes = await fetch(`${srv.baseUrl}/api/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(syncRes.status, 200);
      const boards = await (await fetch(`${srv.baseUrl}/api/boards`)).json();
      assert.equal(boards.games.catnest.subs.level[0].displayValue, 'Lv.6');
      assert.equal(boards.games.catnest.subs.wealth[0].displayValue, '18,600 金');
      assert.equal(boards.games.catnest.subs.chef[0].displayValue, '5★ ×2');
      assert.equal(boards.games.catnest.subs.fishking[0].displayValue, '29 kg');
      assert.match(boards.games.catnest.subs.fishking[0].subLabel, /深海蓝鳍王/);

      const mineHtml = renderRecordsModalMarkup({
        records: rec,
        leaderboardEnabled: true,
        noticeDismissed: true,
        uiState: { tab: 'mine', expandedGameIds: ['catnest'] },
        boardsData: boards,
        catalog: [...TEST_CATALOG, { id: 'catnest', name: '猫窝物语', status: 'ready' }],
        renderBadge: renderGameBadgeSvg,
        renderTileSvg,
        iconSvg,
      });
      assert.match(mineHtml, /最高金币[\s\S]*18,600金/);
      assert.match(mineHtml, /餐厅营收[\s\S]*24,500金/);
      assert.match(mineHtml, /5★菜谱[\s\S]*2道/);
      assert.match(mineHtml, /最重鱼王[\s\S]*29kg/);

      const ranksHtml = renderRecordsModalMarkup({
        records: rec,
        leaderboardEnabled: true,
        noticeDismissed: true,
        uiState: { tab: 'ranks', rankGameId: 'catnest', rankSubId: 'fishking' },
        boardsData: boards,
        catalog: [...TEST_CATALOG, { id: 'catnest', name: '猫窝物语', status: 'ready' }],
        renderBadge: renderGameBadgeSvg,
        renderTileSvg,
        iconSvg,
      });
      assert.match(ranksHtml, /庄园等级/);
      assert.match(ranksHtml, /财富经营/);
      assert.match(ranksHtml, /大厨/);
      assert.match(ranksHtml, /鱼王/);
      assert.match(ranksHtml, /29 kg/);
      assert.match(ranksHtml, /深海蓝鳍王/);

      // CatNest / Go / Gomoku sit after snake, never jumping above Mahjong
      assert.equal(LEADERBOARD_GAME_FILTERS[0].id, 'mahjong');
      assert.ok(LEADERBOARD_GAME_FILTERS.findIndex((g) => g.id === 'catnest') > LEADERBOARD_GAME_FILTERS.findIndex((g) => g.id === 'snake'));
      assert.equal(LEADERBOARD_GAME_FILTERS[LEADERBOARD_GAME_FILTERS.length - 2].id, 'go');
      assert.equal(LEADERBOARD_GAME_FILTERS[LEADERBOARD_GAME_FILTERS.length - 1].id, 'gomoku');

      // Uniform 2-anchor player detail layout: no floating middle column, expandable sub-details default folded via <details>
      const playersHtml = renderRecordsModalMarkup({
        records: rec,
        leaderboardEnabled: true,
        noticeDismissed: true,
        uiState: { tab: 'players', expandedPlayerId: rec.profile.playerId },
        boardsData: boards,
        catalog: [...TEST_CATALOG, { id: 'catnest', name: '猫窝物语', status: 'ready' }],
        renderBadge: renderGameBadgeSvg,
        renderTileSvg,
        iconSvg,
      });
      assert.match(playersHtml, /<details class="spa-rec-player-g-block spa-rec-pg-details">/);
      assert.doesNotMatch(playersHtml, /<details[^>]*\sopen\b/, 'player sub-details start folded so every game row stays uniform');
      assert.match(playersHtml, /spa-rec-pg-chev/);
      const statsRowMatch = playersHtml.match(/<div class="spa-rec-player-stats spa-muted">[\s\S]*?<\/div>/);
      assert.ok(statsRowMatch, 'player card renders aligned stats row');
      assert.match(statsRowMatch[0], /<span class="spa-rec-player-stat">时长 /);
      assert.match(statsRowMatch[0], /<span class="spa-rec-player-stat">最爱 /);
      assert.doesNotMatch(statsRowMatch[0], /大胡/, 'player roster summary omits always-on mahjong highlight count');

      const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
      assert.match(css, /\.spa-rec-player-bio\s*\{[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*anywhere;/);
      assert.match(css, /\.spa-rec-player-stats\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*min\(48%,\s*132px\)\s+minmax\(0,\s*1fr\);/);
      assert.match(css, /\.spa-rec-sub-tr\s*\{[^}]*grid-template-columns:\s*64px repeat\(3,\s*minmax\(0,\s*1fr\)\);/);
      assert.match(css, /\.spa-rec-player-g-row\s*\{[^}]*grid-template-columns:\s*64px repeat\(3,\s*minmax\(0,\s*1fr\)\);/);
      assert.match(css, /\.spa-rec-pg-time\s*\{[^}]*text-align:\s*center;/);
      assert.match(css, /\.spa-rec-pg-chev\s*\{[^}]*width:\s*12px;/);
      assert.match(css, /\.spa-rec-pg-chev\.is-empty::after\s*\{[^}]*border-radius:\s*50%/);
      assert.doesNotMatch(css, /\.spa-rec-pg-chev\.is-empty\s*\{[^}]*visibility:\s*hidden/);
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v0.13.2.2 audit fixes: integer win-rate percentage, server clientSyncAt anti-stale-overwrite with legacy compatibility', async () => {
  // 1) 胜率严格整数展示（3局1胜显示 33% 而非 33.3%）
  const rec = createDefaultRecords();
  recordGameResult(rec, { gameId: 'minesweeper', subId: 'beginner', won: true, timeSec: 15 });
  recordGameResult(rec, { gameId: 'minesweeper', subId: 'beginner', won: false });
  recordGameResult(rec, { gameId: 'minesweeper', subId: 'beginner', won: false });
  const html = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: false,
    uiState: { tab: 'mine', expandedGameIds: ['minesweeper'] },
    iconSvg,
    renderBadge: renderGameBadgeSvg,
  });
  assert.match(html, /33%/);
  assert.doesNotMatch(html, /33\.3%/);

  // 2) 后端 clientSyncAt 拒绝晚到的旧同步 (409)，且老客户端无 clientSyncAt 仍可正常同步
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-rank-seq-'));
  try {
    const srv = await startRankServer(tmpDir);
    try {
      const apiBase = srv.baseUrl;
      const pRec = createDefaultRecords();
      pRec.profile.nickname = '新版昵称';
      const rNew = await syncToLeaderboard(pRec, { apiBase, clientSyncAt: 2000 });
      assert.equal(rNew.ok, true);

      // Simulate stale older request arriving late
      pRec.profile.nickname = '旧版回退昵称';
      const rStale = await syncToLeaderboard(pRec, { apiBase, clientSyncAt: 1000 });
      assert.equal(rStale.ok, false);
      assert.equal(rStale.status, 409);

      const boards = await fetchLeaderboardBoards({ apiBase, compact: true });
      assert.equal(boards.ok, true);
      assert.equal(boards.data.players[0].nickname, '新版昵称', 'stale sync must not overwrite newer profile');

      // Legacy client without clientSyncAt remains backward-compatible
      pRec.profile.nickname = '老版本兼容昵称';
      const rLegacy = await syncToLeaderboard(pRec, { apiBase });
      assert.equal(rLegacy.ok, true);
    } finally {
      await srv.stop();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('猫窝物语在两次同步之间赚钱再消费，重登和隔离排行榜都保留真正的最高余额', async () => {
  const { createInitialCatnestState, dispatchCatnestCommand, isValidCatnestState } = await import('../games/catnest/engine.js');
  const t = Date.now();
  const initial = createInitialCatnestState({ nowMs: t, seed: 101 });
  const earned = dispatchCatnestCommand(initial, { type: 'do_chore', choreId: 'shore_pick' }, t + 1000);
  const spent = dispatchCatnestCommand(earned.state, { type: 'buy_animal', speciesId: 'chicken' }, t + 2000);
  assert.deepEqual([initial.gold, earned.state.gold, spent.state.gold], [300, 316, 196]);
  const saved = JSON.parse(JSON.stringify(spent.state));
  assert.ok(isValidCatnestState(saved));
  assert.equal(saved.peakGold, 316);
  const rec = createDefaultRecords();
  rec.profile.nickname = '测试庄园';
  migrateLegacyGameStats(rec, { catnest: saved });
  const payload = buildSyncPayload(normalizeRecords(rec));
  const game = payload.games.catnest;
  assert.deepEqual([game.manor.peakGold, game.bestScore, game.subs.wealth.bestScore], [316, 316, 316]);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcart-peak-'));
  try {
    const srv = await startRankServer(tmpDir);
    try {
      const res = await fetch(srv.baseUrl + '/api/sync', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      assert.ok(res.ok);
      const boards = await (await fetch(srv.baseUrl + '/api/boards')).json();
      assert.equal(boards.games.catnest.subs.wealth[0].displayValue, '316 金');
      assert.equal(boards.players[0].games.catnest.manor.peakGold, 316);
    } finally { await srv.stop(); }
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
});

test('旧庄园按开局、简报和既有财富纪录补齐，不能把累计营收算成最高余额', () => {
  const rec = createDefaultRecords();
  const old = { level: 4, gold: 260, restaurant: { salesHistory: { totalRevenue: 9200 } } };
  const check = (save, expected) => {
    migrateLegacyGameStats(rec, { catnest: save });
    const e = rec.games.catnest;
    assert.deepEqual([e.manor.peakGold, e.bestScore, e.subs.wealth.bestScore], Array(3).fill(expected));
  };
  check(old, 300);
  check({ ...old, pendingBrief: { goldBefore: 1150, goldAfter: 890 } }, 1150);
  check({ ...old, pendingBrief: { goldBefore: 630, goldAfter: 1470 } }, 1470);
  rec.games.catnest.subs.wealth.bestScore = 1600;
  check(old, 1600);
  rec.games.catnest.bestScore = 1800;
  check(old, 1800);
  check({ ...old, peakGold: 1650 }, 1800);
});

test('2048、俄罗斯方块与贪吃蛇在结局前重开，分数和分模式纪录保留且不增加局数', async () => {
  const { createInitial2048State, dispatch2048Command } = await import('../games/2048/engine.js');
  const { createInitialSnakeState, dispatchSnakeCommand, isValidSnakeState } = await import('../games/snake/engine.js');
  const { createInitialTetrisState, dispatchTetrisCommand } = await import('../games/tetris/engine.js');
  const rec = createDefaultRecords();
  rec.profile.nickname = '重开测试';
  const start = { '2048': createInitial2048State(), tetris: createInitialTetrisState(), snake: createInitialSnakeState() };
  migrateLegacyGameStats(rec, start);
  const merge = { ...start['2048'], board: [32, 32, 2, ...Array(13).fill(0)], maxTile: 32 };
  const merged = dispatch2048Command(merge, { type: 'MOVE', direction: 'left' }).state;
  assert.equal(merged.maxTile, 64);
  const undone = dispatch2048Command(merged, { type: 'UNDO' }).state;
  const fresh = { type: 'NEW_GAME', seed: 6 };
  const tiles = dispatch2048Command(undone, fresh).state;
  const blocks = dispatchTetrisCommand({ ...start.tetris, score: 1400, bestScore: 1400, level: 3, lines: 21 }, fresh).state;
  const classic = { ...start.snake, score: 70, bestScore: 910, moves: 30, status: 'paused' };
  const wrap = dispatchSnakeCommand(classic, { ...fresh, mode: 'wrap' }).state;
  const snake = dispatchSnakeCommand({ ...wrap, score: 110, moves: 100, status: 'paused' }, fresh).state;
  assert.equal(isValidSnakeState(snake), true);
  assert.equal(snake.score, 0);
  const reload = JSON.parse(JSON.stringify({ '2048': tiles, tetris: blocks, snake }));
  for (const snapshot of [reload, reload, start]) migrateLegacyGameStats(rec, snapshot);
  const payload = buildSyncPayload(rec);
  const g = payload.games;
  assert.deepEqual([g['2048'].bestScore, g['2048'].maxTile], [64, 64]);
  assert.deepEqual([g.tetris.bestScore, g.tetris.bestLevel, g.tetris.bestLines], [1400, 3, 21]);
  assert.deepEqual([g.snake.bestScore, g.snake.subs.classic.bestScore, g.snake.subs.wrap.bestScore], [910, 70, 110]);
  for (const id of Object.keys(start)) assert.deepEqual([g[id].played, g[id].wins], [0, 0]);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'catcart-bests-'));
  try {
    const srv = await startRankServer(tmpDir);
    try {
      const res = await fetch(srv.baseUrl + '/api/sync', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      assert.ok(res.ok);
      const boards = (await (await fetch(srv.baseUrl + '/api/boards')).json()).games;
      assert.equal(boards['2048'][0].metric, 64);
      assert.equal(boards.tetris[0].metric, 1400);
      assert.equal(boards.snake.subs.classic[0].metric, 70);
      assert.equal(boards.snake.subs.wrap[0].metric, 110);
    } finally { await srv.stop(); }
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
});

test('隔离榜逐项核对全部游戏和分榜，重复结算较差成绩不降低纪录', async () => {
  const groups = {
    monopoly: ['taiwan', 'gba', 'china'],
    minesweeper: ['beginner', 'intermediate', 'expert', 'master', 'hell', 'nightmare'],
    sudoku: ['easy', 'medium', 'hard', 'expert'], spider: ['1suit', '2suit', '4suit'],
    snake: ['classic', 'wrap'], texasholdem: ['standard', 'headsup'],
    go: ['9x9', '13x13', '19x19'].flatMap(size => ['easy', 'medium', 'hard'].map(d => `${size}_${d}`)),
    gomoku: ['standard', 'renju'].flatMap(rule => ['easy', 'medium', 'hard'].map(d => `${rule}_${d}`)),
    mahjong: ['guobiao', 'riichi', 'sichuan', 'hometown'], catnest: ['level', 'wealth', 'chef', 'fishking'],
  };
  const singles = ['2048', 'tetris', 'blackjack', 'watersort', 'freecell'];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catcart-all-boards-'));
  try {
    const srv = await startRankServer(tmp);
    try {
      const ids = [];
      for (const n of [2, 1]) {
        const rec = createDefaultRecords();
        rec.profile.nickname = `测试${n}`;
        ids.push(rec.profile.playerId);
        for (const [gameId, modes] of Object.entries(groups)) {
          if (gameId === 'catnest') continue;
          for (const [i, subId] of modes.entries()) {
            const result = data => recordGameResult(rec, { gameId, subId, won: true, ...data });
            if (gameId === 'mahjong') {
              rec.highlights.push({ id: subId, presetId: subId, presetName: subId, fanTotal: n + i + 20,
                scoreDelta: 100 - n, shared: true, handTiles: [i, i, i], createdAt: Date.now() });
            } else if (gameId === 'snake' || gameId === 'texasholdem' || gameId === 'monopoly') {
              result({ score: n * 1000 + i });
              result({ score: 10 });
            } else if (gameId === 'go' || gameId === 'gomoku') {
              result({ streak: n + i, moves: 20 + n });
              result({ streak: 1, moves: 100 });
            } else {
              result({ timeSec: 100 - n + i });
              result({ timeSec: 200 });
            }
          }
        }
        for (const gameId of ['2048', 'tetris']) {
          recordGameResult(rec, { gameId, score: n * 200 });
          recordGameResult(rec, { gameId, score: 1 });
        }
        for (const k of [n, 0]) {
          recordGameResult(rec, { gameId: 'blackjack', streak: k, score: 2000 - k });
          recordGameResult(rec, { gameId: 'watersort', won: true, clearedLevels: 3 + k });
          recordGameResult(rec, { gameId: 'freecell', won: true, timeSec: 30 - k });
          migrateLegacyGameStats(rec, { catnest: { level: k + 1, xp: 100 - k, gold: 400 + k,
            restaurant: { recipeMastery: { soup: { xp: k * 60 } }, salesHistory: { totalSold: 90 - k } },
            expeditions: { permanentDiscoveries: { fishKings: [{ weightKg: 10 + k, title: '鱼王' }] } } } });
        }
        const res = await fetch(srv.baseUrl + '/api/sync', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildSyncPayload(rec)),
        });
        assert.ok(res.ok);
      }
      const { games } = await (await fetch(srv.baseUrl + '/api/boards')).json();
      // Older deployed ranking services only return the original games. Keep checking every original board.
      if (!Object.hasOwn(games, 'monopoly')) delete groups.monopoly;
      else for (const [i, map] of groups.monopoly.entries()) {
        const best = games.monopoly.subs[map][0];
        assert.equal(best.metric, 2000 + i);
        assert.equal(best.valSub, '最高资产');
      }
      assert.deepEqual(Object.keys(games).sort(), [...singles, ...Object.keys(groups)].sort());
      for (const id of singles) assert.deepEqual(games[id].map(r => r.playerId), ids, id);
      for (const [id, modes] of Object.entries(groups)) {
        assert.deepEqual(Object.keys(games[id].subs).sort(), [...modes].sort());
        for (const mode of modes) assert.deepEqual(games[id].subs[mode].map(r => r.playerId), ids, `${id}/${mode}`);
      }
    } finally { await srv.stop(); }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('records-ui: minesweeper, sudoku & spider summaries always display highest cleared difficulty instead of lowest-difficulty shortest time', () => {
  const rec = createDefaultRecords();
  rec.profile.nickname = '阿八八八';

  // Minesweeper: beginner 00:11 .. hell 08:02 cleared, nightmare 0/39 unwon
  recordGameResult(rec, { gameId: 'minesweeper', subId: 'beginner', won: true, timeSec: 11 });
  recordGameResult(rec, { gameId: 'minesweeper', subId: 'intermediate', won: true, timeSec: 78 });
  recordGameResult(rec, { gameId: 'minesweeper', subId: 'expert', won: true, timeSec: 170 });
  recordGameResult(rec, { gameId: 'minesweeper', subId: 'master', won: true, timeSec: 244 });
  recordGameResult(rec, { gameId: 'minesweeper', subId: 'hell', won: true, timeSec: 482 });
  recordGameResult(rec, { gameId: 'minesweeper', subId: 'nightmare', won: false });

  // Sudoku: easy 02:27 + medium 03:33
  recordGameResult(rec, { gameId: 'sudoku', subId: 'easy', won: true, timeSec: 147 });
  recordGameResult(rec, { gameId: 'sudoku', subId: 'medium', won: true, timeSec: 213 });

  // Spider: 1suit 04:00 + 2suit 10:40 + 4suit unwon
  recordGameResult(rec, { gameId: 'spider', subId: '1suit', won: true, timeSec: 240, moves: 90 });
  recordGameResult(rec, { gameId: 'spider', subId: '2suit', won: true, timeSec: 640, moves: 130 });
  recordGameResult(rec, { gameId: 'spider', subId: '4suit', won: false });

  const mineHtml = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    noticeDismissed: true,
    uiState: { tab: 'mine', expandedGameIds: ['minesweeper', 'sudoku', 'spider'] },
    catalog: TEST_CATALOG,
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });

  // Mine tab header summaries & KPI cards must show highest cleared tier
  assert.match(mineHtml, /data-game-id="minesweeper"[\s\S]*?<div class="spa-rec-game-best">地狱 08:02<\/div>/);
  assert.match(mineHtml, /data-game-id="sudoku"[\s\S]*?<div class="spa-rec-game-best">中等 03:33<\/div>/);
  assert.match(mineHtml, /data-game-id="spider"[\s\S]*?<div class="spa-rec-game-best">双花色 10:40<\/div>/);
  assert.doesNotMatch(mineHtml, /<div class="spa-rec-game-best">初级 00:11<\/div>/);
  assert.doesNotMatch(mineHtml, /<div class="spa-rec-game-best">简单 02:27<\/div>/);
  assert.match(mineHtml, /最高通关<\/span>\s*<strong[^>]*>地狱 08:02<\/strong>/);
  assert.match(mineHtml, /最高通关<\/span>\s*<strong[^>]*>中等 03:33<\/strong>/);
  assert.match(mineHtml, /最高通关<\/span>\s*<strong[^>]*>双花色 10:40<\/strong>/);

  // Players tab expanded card must show highest cleared tier, including win-only sub without time & legacy spider fallback
  const playersHtml = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    noticeDismissed: true,
    uiState: { tab: 'players', expandedPlayerId: 'cc_p_diff' },
    boardsData: {
      players: [
        {
          playerId: 'cc_p_diff',
          nickname: '阿八八八',
          avatarGameId: 'minesweeper',
          totalPlayMs: 3600000,
          games: {
            minesweeper: rec.games.minesweeper,
            sudoku: rec.games.sudoku,
            spider: {
              playMs: 120000,
              wins: 5,
              played: 9,
              bestTimeSec: 240,
              subs: {
                '1suit': { wins: 3, played: 4, bestTimeSec: 240 },
                '4suit': { wins: 1, played: 3, bestTimeSec: 1100 },
              },
            },
          },
        },
      ],
    },
    catalog: TEST_CATALOG,
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });

  assert.match(playersHtml, /<strong class="spa-rec-pg-best">地狱 08:02<\/strong>/);
  assert.match(playersHtml, /<strong class="spa-rec-pg-best">中等 03:33<\/strong>/);
  assert.match(playersHtml, /<strong class="spa-rec-pg-best">四花色 18:20<\/strong>/);
  assert.doesNotMatch(playersHtml, /<strong class="spa-rec-pg-best">初级 00:11<\/strong>/);
  assert.doesNotMatch(playersHtml, /<strong class="spa-rec-pg-best">简单 02:27<\/strong>/);

  // Edge cases: highest cleared sub without bestTimeSec (win-only) & legacy spider without subs
  const edgeHtml = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    noticeDismissed: true,
    uiState: { tab: 'players', expandedPlayerId: 'cc_p_edge' },
    boardsData: {
      players: [
        {
          playerId: 'cc_p_edge',
          nickname: '老玩家',
          avatarGameId: 'spider',
          games: {
            minesweeper: {
              playMs: 60000,
              wins: 2,
              played: 2,
              bestTimeSec: 11,
              subs: {
                beginner: { wins: 1, played: 1, bestTimeSec: 11 },
                hell: { wins: 1, played: 1 },
              },
            },
            spider: { playMs: 60000, wins: 3, played: 5, bestTimeSec: 300 },
          },
        },
      ],
    },
    catalog: TEST_CATALOG,
    renderBadge: renderGameBadgeSvg,
    renderTileSvg,
    iconSvg,
  });
  assert.match(edgeHtml, /<strong class="spa-rec-pg-best">地狱 1胜<\/strong>/);
  assert.match(edgeHtml, /<strong class="spa-rec-pg-best">3 胜 · 最快 05:00<\/strong>/);
});
