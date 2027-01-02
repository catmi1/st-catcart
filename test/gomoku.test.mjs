import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOARD_SIZE,
  EMPTY,
  BLACK,
  WHITE,
  createInitialGomokuState,
  dispatchGomokuCommand,
  isValidGomokuState,
  getRenjuForbiddenReason,
  listForbiddenPoints,
  formatCoord,
} from '../games/gomoku/engine.js';
import { chooseGomokuMove, getGomokuAdvice } from '../games/gomoku/ai.js';
import { renderGomokuMarkup } from '../games/gomoku/ui.js';

function placeSeq(state, seq) {
  let cur = state;
  for (const [row, col] of seq) {
    const res = dispatchGomokuCommand(cur, { type: 'place', row, col });
    assert.equal(res.ok, true, `Expected move (${row},${col}) to succeed, got ${res.error}`);
    cur = res.state;
  }
  return cur;
}

test('Gomoku standard win detection & undo', () => {
  let s = createInitialGomokuState({ rule: 'standard', difficulty: 'medium', playerColor: BLACK });
  assert.equal(isValidGomokuState(s), true);
  // Black builds 5 horizontally at row 7, cols 5..9
  s = placeSeq(s, [
    [7, 5], [6, 5],
    [7, 6], [6, 6],
    [7, 7], [6, 7],
    [7, 8], [6, 8],
    [7, 9],
  ]);
  assert.equal(s.status, 'won');
  assert.equal(s.winner, BLACK);
  assert.equal(s.winLine.length, 5);
  assert.equal(s.stats.wins, 1);

  // Undo from ended state returns to playing
  const u = dispatchGomokuCommand(s, { type: 'undo' });
  assert.equal(u.ok, true);
  assert.equal(u.state.status, 'playing');
  assert.equal(u.state.board[7][9], EMPTY);
});

test('Renju forbidden moves: overline, double-four, double-three, and exact-five override', () => {
  // 1. Overline (6 in a row): BB_BBB at row 7
  const s1 = createInitialGomokuState({ rule: 'renju', playerColor: BLACK });
  for (const c of [4, 5, 7, 8, 9]) s1.board[7][c] = BLACK;
  assert.equal(getRenjuForbiddenReason(s1.board, 7, 6), 'overline');
  const r1 = dispatchGomokuCommand(s1, { type: 'place', row: 7, col: 6 });
  assert.equal(r1.ok, false);
  assert.equal(r1.error, 'forbidden');
  assert.equal(r1.forbiddenReason, 'overline');

  // 2. Double-three: two intersecting open threes at (7, 7)
  const s2 = createInitialGomokuState({ rule: 'renju', playerColor: BLACK });
  s2.board[7][6] = BLACK;
  s2.board[7][8] = BLACK;
  s2.board[6][7] = BLACK;
  s2.board[8][7] = BLACK;
  assert.equal(getRenjuForbiddenReason(s2.board, 7, 7), 'double_three');
  const fps = listForbiddenPoints(s2.board, 'renju');
  assert.equal(fps.some((p) => p.row === 7 && p.col === 7 && p.reason === 'double_three'), true);

  // 3. Double-four: two intersecting fours at (7, 7)
  const s3 = createInitialGomokuState({ rule: 'renju', playerColor: BLACK });
  s3.board[7][4] = BLACK;
  s3.board[7][5] = BLACK;
  s3.board[7][6] = BLACK;
  s3.board[4][7] = BLACK;
  s3.board[5][7] = BLACK;
  s3.board[6][7] = BLACK;
  assert.equal(getRenjuForbiddenReason(s3.board, 7, 7), 'double_four');

  // 4. Exact five overrides double-three/double-four!
  const s4 = createInitialGomokuState({ rule: 'renju', playerColor: BLACK });
  s4.board[7][3] = BLACK;
  s4.board[7][4] = BLACK;
  s4.board[7][5] = BLACK;
  s4.board[7][6] = BLACK;
  s4.board[5][7] = BLACK;
  s4.board[6][7] = BLACK;
  assert.equal(getRenjuForbiddenReason(s4.board, 7, 7), null);
});

test('Gomoku AI (vendored @algorithm.ts/gomoku) wins immediately, blocks threats, and respects Renju', () => {
  // AI (White) must complete immediate 5
  const sWin = createInitialGomokuState({ rule: 'standard', difficulty: 'hard', playerColor: BLACK });
  sWin.turn = WHITE;
  for (const c of [5, 6, 7, 8]) sWin.board[6][c] = WHITE;
  sWin.board[7][7] = BLACK;
  sWin.moves = [{ row: 7, col: 7, color: BLACK }, { row: 6, col: 5, color: WHITE }, { row: 6, col: 6, color: WHITE }];
  const winMove = chooseGomokuMove(sWin, { difficulty: 'hard', color: WHITE });
  assert.ok((winMove.row === 6 && winMove.col === 4) || (winMove.row === 6 && winMove.col === 9));

  // AI (White) must block Black's open three across medium & hard
  const sBlock = createInitialGomokuState({ rule: 'standard', difficulty: 'hard', playerColor: BLACK });
  sBlock.turn = WHITE;
  sBlock.board[7][7] = BLACK;
  sBlock.board[7][8] = BLACK;
  sBlock.board[7][9] = BLACK;
  sBlock.board[6][7] = WHITE;
  sBlock.board[6][8] = WHITE;
  sBlock.moves = [
    { row: 7, col: 7, color: BLACK },
    { row: 6, col: 7, color: WHITE },
    { row: 7, col: 8, color: BLACK },
    { row: 6, col: 8, color: WHITE },
    { row: 7, col: 9, color: BLACK },
  ];
  for (const diff of ['medium', 'hard']) {
    const defMove = chooseGomokuMove(sBlock, { difficulty: diff, color: WHITE });
    assert.ok(
      defMove.row === 7 && (defMove.col === 6 || defMove.col === 10),
      `${diff} AI must block open-3 at (7,6) or (7,10), got (${defMove.row},${defMove.col})`,
    );
  }

  // AI playing Black under Renju never plays a forbidden double-three
  const sRenju = createInitialGomokuState({ rule: 'renju', difficulty: 'hard', playerColor: WHITE });
  sRenju.turn = BLACK;
  sRenju.board[7][6] = BLACK;
  sRenju.board[7][8] = BLACK;
  sRenju.board[6][7] = BLACK;
  sRenju.board[8][7] = BLACK;
  sRenju.board[5][5] = WHITE;
  sRenju.board[5][6] = WHITE;
  sRenju.moves = [{ row: 7, col: 6, color: BLACK }, { row: 5, col: 5, color: WHITE }, { row: 7, col: 8, color: BLACK }];
  const m = chooseGomokuMove(sRenju, { difficulty: 'hard', color: BLACK });
  assert.notDeepEqual([m.row, m.col], [7, 7]);
  assert.equal(getRenjuForbiddenReason(sRenju.board, m.row, m.col), null);
});

test('Gomoku advisor & UI markup have no "More" button and obey unified layout', () => {
  const s = createInitialGomokuState({ rule: 'renju', difficulty: 'hard', playerColor: BLACK });
  const adv0 = getGomokuAdvice(s);
  assert.equal(adv0.row, 7);
  assert.equal(adv0.col, 7);
  assert.equal(formatCoord(7, 7), 'H8');
  assert.ok(adv0.title.includes('H8'));

  const html = renderGomokuMarkup(
    s,
    { advisorOn: true, showNumbers: false, confirmTap: false, pendingMove: null, modeModalOpen: false, resultOpen: false },
    adv0,
  );
  assert.ok(html.includes('参谋:开'));
  assert.ok(html.includes('手数'));
  assert.ok(html.includes('重开'));
  assert.ok(!html.includes('>更多<'), 'Gomoku dock must not hide controls behind a "More" button');
  assert.equal(BOARD_SIZE, 15);
});

test('Gomoku rejects fractional or coerced points and malformed result metadata', () => {
  const state = createInitialGomokuState();
  for (const row of [0.5, null, NaN, '2', undefined]) {
    assert.equal(dispatchGomokuCommand(state, { type: 'place', row, col: 0 }).error, 'out_of_bounds');
    assert.equal(isValidGomokuState({ ...state, moves: [{ row, col: 0, color: BLACK }] }), false);
  }
  assert.equal(isValidGomokuState({ ...state, winLine: [null] }), false);
  assert.equal(isValidGomokuState({ ...state, stats: null }), false);
});

test('v0.13.18.92 audit fixes: Renju false-positive forbidden, overline openFour, corrupt board, and repeat-win stats guard', () => {
  // 1. Unrelated existing four/three on the same line must NOT trigger false double-four / double-three at I8 (row 7, col 8)
  const s44 = createInitialGomokuState({ rule: 'renju', playerColor: BLACK });
  // Black at C8(7,2), D8(7,3), E8(7,4), F8(7,5), I11(4,8), I10(5,8), I9(6,8); White at B8(7,1)
  for (const [r, c] of [[7, 2], [7, 3], [7, 4], [7, 5], [4, 8], [5, 8], [6, 8]]) s44.board[r][c] = BLACK;
  s44.board[7][1] = WHITE;
  assert.equal(getRenjuForbiddenReason(s44.board, 7, 8), null, 'I8 only forms one vertical four; unrelated horizontal four must not cause false 4-4');

  const s33 = createInitialGomokuState({ rule: 'renju', playerColor: BLACK });
  // Black at C8(7,2), D8(7,3), E8(7,4), I10(5,8), I9(6,8); White at H8(7,7)
  for (const [r, c] of [[7, 2], [7, 3], [7, 4], [5, 8], [6, 8]]) s33.board[r][c] = BLACK;
  s33.board[7][7] = WHITE;
  assert.equal(getRenjuForbiddenReason(s33.board, 7, 8), null, 'I8 only forms one vertical three; blocked horizontal three must not cause false 3-3');

  // 2. Advisor must NOT claim E8(7,4) is an unstoppable open-four win when H8(7,7) would be a Renju overline
  let advState = createInitialGomokuState({ rule: 'renju', difficulty: 'hard', playerColor: BLACK });
  advState = placeSeq(advState, [
    [7, 3], [14, 0],
    [7, 5], [12, 2],
    [7, 6], [11, 9],
    [7, 8], [3, 1],
  ]);
  const adv = getGomokuAdvice(advState);
  if (adv && adv.row === 7 && adv.col === 4) {
    assert.ok(!adv.badge.includes('必胜') && !adv.reason.includes('活四必胜'), 'E8 is not an unstoppable win under Renju because H8 is overline');
  }

  // 3. Board/moves mismatch corrupt save must be rejected
  const corrupt = createInitialGomokuState({ rule: 'standard', playerColor: BLACK });
  corrupt.board[7][7] = BLACK;
  assert.equal(isValidGomokuState(corrupt), false, 'occupied board with empty moves must fail validation');

  // 4. Undoing a finished game and re-winning must NOT double-increment wins/streak
  let fin = createInitialGomokuState({ rule: 'standard', difficulty: 'medium', playerColor: BLACK });
  fin = placeSeq(fin, [
    [7, 5], [6, 5],
    [7, 6], [6, 6],
    [7, 7], [6, 7],
    [7, 8], [6, 8],
    [7, 9],
  ]);
  assert.equal(fin.stats.wins, 1);
  const undone = dispatchGomokuCommand(fin, { type: 'undo' }).state;
  const rewon = dispatchGomokuCommand(undone, { type: 'place', row: 7, col: 9 }).state;
  assert.equal(rewon.status, 'won');
  assert.equal(rewon.stats.wins, 1, 're-winning after review undo must not double-count wins');
});
