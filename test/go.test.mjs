import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  EMPTY,
  BLACK,
  WHITE,
  createInitialGoState,
  dispatchGoCommand,
  isValidGoState,
  findAtariStones,
  analyzeGoSituation,
  scoreGoGame,
  formatGoCoord,
  formatHalfPoints,
} from '../games/go/engine.js';
import {
  isOwnEye,
  chooseTacticalGoMove,
  describeGoMove,
  getQuickGoAdvice,
  getThinkingGoAdvice,
} from '../games/go/ai.js';
import { GO_TUTORIAL_LESSONS, renderTutorialMiniBoardSvg } from '../games/go/tutorial.js';
import { renderGoMarkup } from '../games/go/ui.js';
import { createDefaultRecords, recordGameResult, migrateLegacyGameStats } from '../shell/records.js';
import { LEADERBOARD_GAME_FILTERS, renderRecordsModalMarkup } from '../shell/records-ui.js';
import { createStorageManager, createMemoryStorage } from '../shell/storage.js';

test('Go rules: capture, suicide prevention, Ko prevention, and undo', () => {
  let s = createInitialGoState({ size: 9, difficulty: 'easy', playerColor: BLACK });
  assert.equal(isValidGoState(s), true);

  // Set up capture of a white stone at (2, 2)
  const seq = [
    { row: 1, col: 2, color: BLACK },
    { row: 2, col: 2, color: WHITE },
    { row: 2, col: 1, color: BLACK },
    { row: 7, col: 7, color: WHITE },
    { row: 2, col: 3, color: BLACK },
    { row: 7, col: 6, color: WHITE },
  ];
  for (const m of seq) {
    const r = dispatchGoCommand(s, { type: 'place', ...m });
    assert.equal(r.ok, true);
    s = r.state;
  }

  // White at (2,2) should be detected in Atari with liberty (3,2)
  const atari = findAtariStones(s.board);
  assert.equal(atari.some((a) => a.row === 2 && a.col === 2 && a.color === WHITE && a.liberty[0] === 3 && a.liberty[1] === 2), true);

  // Black captures at (3, 2)
  const cap = dispatchGoCommand(s, { type: 'place', row: 3, col: 2, color: BLACK });
  assert.equal(cap.ok, true);
  assert.equal(cap.event, 'capture');
  assert.equal(cap.capturedCount, 1);
  assert.equal(cap.state.board[2][2], EMPTY);
  assert.equal(cap.state.captures.black, 1);

  // White cannot commit suicide at (2, 2)
  const sui = dispatchGoCommand(cap.state, { type: 'place', row: 2, col: 2, color: WHITE });
  assert.equal(sui.ok, false);
  assert.equal(sui.error, 'suicide');

  // Undo restores captured stone and capture count
  const u = dispatchGoCommand(cap.state, { type: 'undo' });
  assert.equal(u.ok, true);
  assert.equal(u.state.board[2][2], WHITE);
  assert.equal(u.state.captures.black, 0);
});

test('Go Ko rule strictly blocks immediate recapture until another move is played', () => {
  let s = createInitialGoState({ size: 9, difficulty: 'easy', playerColor: BLACK });
  // Classic Ko shape:
  //   . B W .
  //   B W . W
  //   . B W .
  s.board[1][2] = BLACK;
  s.board[2][1] = BLACK;
  s.board[3][2] = BLACK;
  s.board[1][3] = WHITE;
  s.board[2][2] = WHITE;
  s.board[2][4] = WHITE;
  s.board[3][3] = WHITE;
  s.turn = BLACK;

  // Black captures white at (2,2) by playing (2,3)
  const r1 = dispatchGoCommand(s, { type: 'place', row: 2, col: 3, color: BLACK });
  assert.equal(r1.ok, true);
  assert.equal(r1.capturedCount, 1);
  assert.equal(r1.state.board[2][2], EMPTY);

  // White tries immediate recapture at (2,2) -> Ko forbidden!
  const r2 = dispatchGoCommand(r1.state, { type: 'place', row: 2, col: 2, color: WHITE });
  assert.equal(r2.ok, false);
  assert.equal(r2.error, 'ko');

  // After a Ko threat elsewhere & response, recapture becomes legal
  const r3 = dispatchGoCommand(r1.state, { type: 'place', row: 7, col: 7, color: WHITE });
  assert.equal(r3.ok, true);
  const r4 = dispatchGoCommand(r3.state, { type: 'place', row: 7, col: 6, color: BLACK });
  assert.equal(r4.ok, true);
  const r5 = dispatchGoCommand(r4.state, { type: 'place', row: 2, col: 2, color: WHITE });
  assert.equal(r5.ok, true);
  assert.equal(r5.capturedCount, 1);
});

test('Go scoring, two-pass ending, and zero-decimal labels', () => {
  let s = createInitialGoState({ size: 9, difficulty: 'easy', playerColor: BLACK });
  // Build clear black wall on left half
  for (let r = 0; r < 9; r += 1) s.board[r][4] = BLACK;
  const sit = analyzeGoSituation(s);
  assert.ok(sit.blackWinPct >= 50 && Number.isInteger(sit.blackWinPct));
  assert.ok(!sit.leadLabel.includes('.'), 'Lead label must not contain decimal points');
  assert.equal(formatHalfPoints(5.5), '5目半');
  assert.equal(formatGoCoord(0, 0, 9), 'A9');

  const p1 = dispatchGoCommand(s, { type: 'pass', color: BLACK });
  assert.equal(p1.ok, true);
  assert.equal(p1.state.status, 'playing');
  const p2 = dispatchGoCommand(p1.state, { type: 'pass', color: WHITE });
  assert.equal(p2.ok, true);
  assert.equal(p2.state.status, 'ended');
  assert.equal(p2.state.winner, BLACK);
  assert.ok(!p2.state.scoreResult.summary.includes('.'));
  assert.equal(scoreGoGame(s).winner, BLACK);
});

test('Go tactical AI captures Atari, protects own eyes, and advisor explains in plain Chinese', () => {
  const s = createInitialGoState({ size: 9, difficulty: 'hard', playerColor: BLACK });
  // White stone in Atari at (4,4), last liberty at (5,4)
  s.board[4][4] = WHITE;
  s.board[3][4] = BLACK;
  s.board[4][3] = BLACK;
  s.board[4][5] = BLACK;
  s.turn = BLACK;

  const move = chooseTacticalGoMove(s, { difficulty: 'hard', color: BLACK });
  assert.equal(move.row, 5);
  assert.equal(move.col, 4);

  const adv = getQuickGoAdvice(s);
  assert.equal(adv.row, 5);
  assert.equal(adv.col, 4);
  assert.ok(adv.title.includes('提吃'));

  // Own eye check: corner (0,0) surrounded by Black at (0,1), (1,0), (1,1)
  const sEye = createInitialGoState({ size: 9 });
  sEye.board[0][1] = BLACK;
  sEye.board[1][0] = BLACK;
  sEye.board[1][1] = BLACK;
  assert.equal(isOwnEye(sEye.board, 0, 0, BLACK), true);
});

test('Vendored KataGo engine runs cleanly on 9x9 and produces real winrate, score lead, ownership and PV advice', async () => {
  const { initKataGo, analyzeGoPosition, disposeKataGo } = await import('../vendor/katago-engine.mjs');
  const modelBytes = new Uint8Array(fs.readFileSync(new URL('../vendor/katago-b6c96.bin.gz', import.meta.url)));
  const info = await initKataGo({ modelBytes });
  assert.ok(info.modelName && info.modelName.includes('b6c96'));

  let s = createInitialGoState({ size: 9, difficulty: 'hard', playerColor: BLACK });
  s = dispatchGoCommand(s, { type: 'place', row: 4, col: 4, color: BLACK }).state;
  const res = await analyzeGoPosition({
    size: 9,
    board: s.board,
    turn: WHITE,
    komi: 5.5,
    moves: s.moves,
    visits: 4,
    maxTimeMs: 3000,
    topK: 3,
    pvLen: 3,
    includeOwnership: true,
  });
  assert.ok(res.moves.length >= 1);
  const top = res.moves[0];
  assert.equal(top.pass, false);
  assert.ok(top.row >= 0 && top.row < 9 && top.col >= 0 && top.col < 9);
  assert.notDeepEqual([top.row, top.col], [4, 4]);
  assert.ok(res.rootWinRate > 0 && res.rootWinRate < 1);
  assert.equal(res.ownership?.length, 81);

  // Verify KataGo advice formatting has real winrate, PV continuation, and zero decimals
  const sPlayer = createInitialGoState({ size: 9, difficulty: 'hard', playerColor: WHITE });
  const sAfterBlack = dispatchGoCommand(sPlayer, { type: 'place', row: 4, col: 4, color: BLACK }).state;
  const adv = describeGoMove(
    sAfterBlack,
    { row: top.row, col: top.col, pass: false },
    null,
    { source: 'katago', analysis: res },
  );
  assert.ok(adv.badge.startsWith('KataGo 胜率'));
  assert.ok(!adv.badge.includes('.') && !adv.reason.includes('.'), 'KataGo advice must contain zero decimals');
  assert.equal(adv.ownership?.length, 81);
  disposeKataGo();
});

test('Go zero-base interactive tutorial & UI markup (zero "More" button)', () => {
  assert.equal(GO_TUTORIAL_LESSONS.length, 4);
  for (const lesson of GO_TUTORIAL_LESSONS) {
    const svg0 = renderTutorialMiniBoardSvg(lesson, false);
    const svg1 = renderTutorialMiniBoardSvg(lesson, true);
    assert.ok(svg0.includes('<svg') && svg1.includes('<svg'));
  }

  const s = createInitialGoState({ size: 9, difficulty: 'easy', playerColor: BLACK });
  const sit = analyzeGoSituation(s);
  const adv = getQuickGoAdvice(s, sit);
  const html = renderGoMarkup(
    s,
    { advisorOn: true, showTerritory: false, showAtari: true, confirmTap: false, pendingMove: null, tutorialOpen: false, modeModalOpen: false, resultOpen: false },
    sit,
    adv,
  );
  assert.ok(html.includes('参谋:开'));
  assert.ok(html.includes('教程'));
  assert.ok(html.includes('重开'));
  assert.ok(!html.includes('>更多<'), 'Go dock must not hide controls behind a "More" button');

  // Thinking advice must NOT paint a premature temporary gold "荐" badge on the board
  const thinkingAdv = getThinkingGoAdvice(s, sit);
  assert.equal(thinkingAdv.thinking, true);
  assert.equal(thinkingAdv.row, -1);
  const thinkingHtml = renderGoMarkup(
    s,
    { advisorOn: true, showTerritory: false, showAtari: true, confirmTap: false, pendingMove: null, tutorialOpen: false, modeModalOpen: false, resultOpen: false },
    sit,
    thinkingAdv,
  );
  assert.ok(thinkingHtml.includes('参谋正在推演本手好棋'));
  assert.ok(!html.includes('GNU Go'), 'Go UI must no longer display retired GNU Go labels');
  assert.ok(html.includes('KataGo'), 'Go UI should show KataGo engine label');
  assert.equal(thinkingHtml.includes('>荐</text>'), false, 'Thinking state must not flash a temporary gold badge before KataGo resolves');
});

test('Go and Gomoku integrate with records museum (AI-tier KPI + 9/6 scoped sub-tables + player card) and global leaderboards', () => {
  const goFilter = LEADERBOARD_GAME_FILTERS.find((g) => g.id === 'go');
  const gmFilter = LEADERBOARD_GAME_FILTERS.find((g) => g.id === 'gomoku');
  assert.deepEqual(goFilter?.subs?.map((s) => s.id), [
    '9x9_easy', '9x9_medium', '9x9_hard',
    '13x13_easy', '13x13_medium', '13x13_hard',
    '19x19_easy', '19x19_medium', '19x19_hard',
  ]);
  assert.deepEqual(gmFilter?.subs?.map((s) => s.id), [
    'standard_easy', 'standard_medium', 'standard_hard',
    'renju_easy', 'renju_medium', 'renju_hard',
  ]);

  const rec = createDefaultRecords();
  // Verify legacy bare easy/medium/hard keys migrate seamlessly into 9x9_* / standard_*
  recordGameResult(rec, { gameId: 'go', subId: 'hard', won: true, moves: 48, streak: 2 });
  recordGameResult(rec, { gameId: 'gomoku', subId: 'medium', won: true, moves: 19, streak: 3 });
  migrateLegacyGameStats(rec, {});
  assert.equal(rec.games.go.subs['9x9_hard'].bestStreak, 2);
  assert.equal(rec.games.go.subs.hard, undefined);
  assert.equal(rec.games.gomoku.subs['standard_medium'].bestStreak, 3);
  assert.equal(rec.games.gomoku.subs.medium, undefined);

  // Add distinct higher-tier records
  recordGameResult(rec, { gameId: 'gomoku', subId: 'renju_hard', won: true, moves: 23, streak: 4, bestLabel: '23手胜' });

  const mineHtml = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    uiState: { tab: 'mine', expandedGameIds: ['go', 'gomoku'] },
  });
  assert.ok(mineHtml.includes('入门 AI') && mineHtml.includes('进阶 AI') && mineHtml.includes('高手 AI'));
  assert.ok(mineHtml.includes('9路·高手 2连胜'));
  assert.ok(mineHtml.includes('禁手·高手 4连胜'));
  assert.ok(mineHtml.includes('48 手') && mineHtml.includes('23 手'));

  // Player roster self-card immediately merges local Go & Gomoku even before cloud sync
  const playersHtml = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    uiState: { tab: 'players', expandedPlayerId: rec.profile.playerId },
    boardsData: {
      players: [{ playerId: rec.profile.playerId, nickname: '测测猫', totalPlayMs: 120000, games: {} }],
    },
  });
  assert.ok(playersHtml.includes('围棋') && playersHtml.includes('五子棋'));
  assert.ok(playersHtml.includes('9路·高手') && playersHtml.includes('禁手·高手'));

  const ranksHtml = renderRecordsModalMarkup({
    records: rec,
    leaderboardEnabled: true,
    uiState: { tab: 'ranks', rankGameId: 'go', rankSubId: '9x9_hard' },
    boardsData: {
      games: {
        go: { subs: { '9x9_hard': [{ playerId: 'p1', nickname: '棋圣猫', displayValue: '3 连胜', valSub: '最长连胜', subLabel: '黑胜 6目半' }] } },
      },
    },
  });
  assert.ok(ranksHtml.includes('data-game-id="go"') && ranksHtml.includes('data-game-id="gomoku"'));
  assert.ok(ranksHtml.includes('9路·高手') && ranksHtml.includes('19路·高手'));
  assert.ok(ranksHtml.includes('棋圣猫') && ranksHtml.includes('3 连胜'));
});

test('Go tutorial only auto-opens once and all Go/Gomoku prefs survive storage reload', () => {
  const backend = createMemoryStorage();
  const s1 = createStorageManager({ backend });
  assert.equal(s1.getPrefs().goTutorialDismissed, false);
  assert.equal(s1.getPrefs().goConfirmTap, null);

  s1.updatePrefs({
    goTutorialDismissed: true,
    goAdvisor: false,
    goShowTerritory: true,
    goShowAtari: false,
    goConfirmTap: true,
    gomokuAdvisor: false,
    gomokuShowNumbers: true,
    gomokuConfirmTap: true,
  });
  s1.flush();

  // Reload from persisted backend to verify normalizeRoot preserves every Go/Gomoku pref
  const s2 = createStorageManager({ backend });
  const p = s2.getPrefs();
  assert.equal(p.goTutorialDismissed, true);
  assert.equal(p.goAdvisor, false);
  assert.equal(p.goShowTerritory, true);
  assert.equal(p.goShowAtari, false);
  assert.equal(p.goConfirmTap, true);
  assert.equal(p.gomokuAdvisor, false);
  assert.equal(p.gomokuShowNumbers, true);
  assert.equal(p.gomokuConfirmTap, true);
});

test('Go rejects invalid positions and incomplete undo history while preserving pass and undo saves', () => {
  const state = createInitialGoState();
  for (const row of [0.5, null, NaN, '2', undefined]) {
    assert.equal(dispatchGoCommand(state, { type: 'place', row, col: 0 }).error, 'out_of_bounds');
  }
  const played = dispatchGoCommand(state, { type: 'place', row: 1, col: 1 }).state;
  const passed = dispatchGoCommand(played, { type: 'pass' }).state;
  assert.equal(isValidGoState(passed), true);
  assert.equal(isValidGoState(dispatchGoCommand(passed, { type: 'undo' }).state), true);
  for (const patch of [{ history: undefined }, { history: [null] }, { moves: [null] },
    { history: [{ ...played.history[0], board: [] }] }, { moves: [{ row: 1.2, col: 0, color: BLACK }] }]) {
    assert.equal(isValidGoState({ ...played, ...patch }), false);
  }
});


test('v0.13.18.91 围棋体检回归：禁止早盘点目刷胜、公共空地不判领地、打劫/终局坏档校验、禁止终局悔棋', () => {
  let s = createInitialGoState({ size: 9, difficulty: 'easy', playerColor: BLACK });
  // 黑下 C7 (row=2, col=2)，白下 A9 (row=0, col=0)
  s = dispatchGoCommand(s, { type: 'place', row: 2, col: 2, color: BLACK }).state;
  // 早盘且非己方回合不可直接 score_now
  assert.equal(dispatchGoCommand(s, { type: 'score_now' }).ok, false, '刚下一手且电脑未落子不得点目刷胜');
  s = dispatchGoCommand(s, { type: 'place', row: 0, col: 0, color: WHITE }).state;
  assert.equal(dispatchGoCommand(s, { type: 'score_now' }).ok, false, '两手开局不得直接点目');
  // 双方停一手正式结算：两颗孤子间全是公共空地，应各计 1 子，白凭贴目胜 5 目半
  s = dispatchGoCommand(s, { type: 'pass', color: BLACK }).state;
  const endRes = dispatchGoCommand(s, { type: 'pass', color: WHITE });
  assert.equal(endRes.ok, true);
  assert.equal(endRes.state.status, 'ended');
  assert.equal(endRes.state.scoreResult.blackPoints, 1, '孤子不围封闭空地只计 1 子');
  assert.equal(endRes.state.scoreResult.whitePoints, 1);
  assert.equal(endRes.state.winner, WHITE, '各 1 子白棋凭贴目胜');
  // 终局后不允许 undo 保留胜局
  assert.equal(dispatchGoCommand(endRes.state, { type: 'undo' }).ok, false, '终局后禁止悔棋');
  // 坏档校验：清空 prevBoardKey 或无胜者终局必须判非法
  assert.equal(isValidGoState({ ...endRes.state, winner: null }), false);
  const placed1 = dispatchGoCommand(createInitialGoState({ size: 9 }), { type: 'place', row: 4, col: 4, color: BLACK }).state;
  assert.equal(isValidGoState({ ...placed1, prevBoardKey: '' }), false, '篡改清空 prevBoardKey 绕过打劫必须拦截');
});
