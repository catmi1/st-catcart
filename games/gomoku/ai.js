/**
 * Gomoku / Renju AI & Real-Time Advisor backed by vendored MIT `@algorithm.ts/gomoku`
 * (Alpha-Beta pruning + narrow/deep continuous threat search up to 16 plies).
 *
 * Hot-reload: propagate import.meta.url query string.
 */

const query = new URL(import.meta.url).search;
const {
  GomokuSolution,
  createGomokuSearcher,
  createDefaultGomokuSearcher,
  createScoreMap,
} = await import(new URL(`../../vendor/gomoku-ai.mjs${query}`, import.meta.url).href);

const {
  BOARD_SIZE,
  EMPTY,
  BLACK,
  WHITE,
  cloneBoard,
  inBounds,
  opponentOf,
  formatCoord,
  findWinLineAt,
  getRenjuForbiddenReason,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

const DIRS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

// Map CatCart color (1=BLACK, 2=WHITE) to @algorithm.ts/gomoku playerId (1=BLACK, 0=WHITE)
function toVendorPlayer(color) {
  return color === BLACK ? 1 : 0;
}

function buildPieces(board) {
  const pieces = [];
  for (let r = 0; r < BOARD_SIZE; r += 1) {
    for (let c = 0; c < BOARD_SIZE; c += 1) {
      const v = board[r][c];
      if (v === BLACK || v === WHITE) {
        pieces.push({ r, c, p: toVendorPlayer(v) });
      }
    }
  }
  return pieces;
}

function createDifficultySolution(difficulty) {
  const MAX_ADJACENT = 5;
  const CANDIDATE_GROWTH_FACTOR = 8;
  const scoreMap = createScoreMap(MAX_ADJACENT);

  const deeperSearcher = (mover) => {
    if (difficulty === 'easy') {
      // Shallow 1-2 ply search: plays sensibly & blocks obvious 4s, leaves tactical openings
      return createGomokuSearcher({
        narrowSearcherOptions: [
          {
            MAX_SEARCH_DEPTH: 1,
            MAX_CANDIDATE_COUNT: 6,
            MIN_PROMOTION_SCORE: scoreMap.con[3][1],
            CANDIDATE_GROWTH_FACTOR: 4,
          },
        ],
        deepSearcherOption: {
          MAX_SEARCH_DEPTH: 2,
          MIN_PROMOTION_SCORE: scoreMap.con[4][1],
        },
        searchContext: mover,
      });
    }
    if (difficulty === 'medium') {
      // Mid-depth search: solid defense against live-3 / double-3, moderate threat depth
      return createGomokuSearcher({
        narrowSearcherOptions: [
          {
            MAX_SEARCH_DEPTH: 2,
            MAX_CANDIDATE_COUNT: 7,
            MIN_PROMOTION_SCORE: scoreMap.con[2][2] * 4,
            CANDIDATE_GROWTH_FACTOR: 6,
          },
          {
            MAX_SEARCH_DEPTH: 4,
            MAX_CANDIDATE_COUNT: 3,
            MIN_PROMOTION_SCORE: scoreMap.con[3][1] * 2,
            CANDIDATE_GROWTH_FACTOR: 6,
          },
        ],
        deepSearcherOption: {
          MAX_SEARCH_DEPTH: 6,
          MIN_PROMOTION_SCORE: scoreMap.con[4][1],
        },
        searchContext: mover,
      });
    }
    // Hard: full default searcher with up to 16-ply continuous-four deep search
    return createDefaultGomokuSearcher(scoreMap, mover, {
      MAX_ADJACENT,
      CANDIDATE_GROWTH_FACTOR,
    });
  };

  return new GomokuSolution({
    MAX_ROW: BOARD_SIZE,
    MAX_COL: BOARD_SIZE,
    MAX_ADJACENT,
    MAX_DISTANCE_OF_NEIGHBOR: 2,
    CANDIDATE_GROWTH_FACTOR,
    scoreMap,
    deeperSearcher,
  });
}

function isLegalMove(board, r, c, color, rule) {
  if (!inBounds(r, c) || board[r][c] !== EMPTY) return false;
  if (color === BLACK && rule === 'renju') {
    if (getRenjuForbiddenReason(board, r, c)) return false;
  }
  return true;
}

/**
 * Inspect tactical patterns created by placing `color` at empty (r, c).
 * Used both for instant forced-win/forced-block guards and plain-Chinese advisor copy.
 */
export function inspectMovePatterns(board, r, c, color, rule = 'standard') {
  const work = cloneBoard(board);
  work[r][c] = color;

  if (findWinLineAt(work, r, c, color, rule)) {
    return { five: true, openFour: 0, rushFour: 0, openThree: 0, sleepThree: 0, openTwo: 0 };
  }

  let openFour = 0;
  let rushFour = 0;
  let openThree = 0;
  let sleepThree = 0;
  let openTwo = 0;

  for (const [dr, dc] of DIRS) {
    // Build a 9-cell pattern centered at (r, c): 1=self, 0=empty, 2=wall/opp
    let str = '';
    for (let k = -4; k <= 4; k += 1) {
      const nr = r + dr * k;
      const nc = c + dc * k;
      if (!inBounds(nr, nc)) str += '2';
      else if (work[nr][nc] === color) str += '1';
      else if (work[nr][nc] === EMPTY) str += '0';
      else str += '2';
    }

    if (str.includes('011110')) {
      // In Renju, Black's 011110 is only a true unstoppable open-four when BOTH
      // winning endpoints actually form an exact 5 (not blocked by a 6+ overline).
      let realWinSpots = 2;
      if (color === BLACK && rule === 'renju') {
        realWinSpots = 0;
        for (let k = -4; k <= 4; k += 1) {
          const nr = r + dr * k;
          const nc = c + dc * k;
          if (!inBounds(nr, nc) || work[nr][nc] !== EMPTY) continue;
          work[nr][nc] = color;
          const win = findWinLineAt(work, nr, nc, color, rule);
          work[nr][nc] = EMPTY;
          if (win && win.some(([rr, cc]) => rr === r && cc === c)) realWinSpots += 1;
        }
      }
      if (realWinSpots >= 2) openFour += 1;
      else if (realWinSpots === 1) rushFour += 1;
    } else if (
      str.includes('011112') || str.includes('211110') ||
      str.includes('10111') || str.includes('11011') || str.includes('11101')
    ) {
      rushFour += 1;
    } else if (
      str.includes('001110') || str.includes('011100') ||
      str.includes('010110') || str.includes('011010')
    ) {
      openThree += 1;
    } else if (
      str.includes('211100') || str.includes('001112') ||
      str.includes('210110') || str.includes('011012') ||
      str.includes('211010') || str.includes('010112')
    ) {
      sleepThree += 1;
    } else if (
      str.includes('001100') || str.includes('001010') || str.includes('010100')
    ) {
      openTwo += 1;
    }
  }

  return { five: false, openFour, rushFour, openThree, sleepThree, openTwo };
}

function collectNearEmpty(board, radius = 2) {
  const seen = new Uint8Array(BOARD_SIZE * BOARD_SIZE);
  const list = [];
  let hasAny = false;
  for (let r = 0; r < BOARD_SIZE; r += 1) {
    for (let c = 0; c < BOARD_SIZE; c += 1) {
      if (board[r][c] === EMPTY) continue;
      hasAny = true;
      for (let dr = -radius; dr <= radius; dr += 1) {
        for (let dc = -radius; dc <= radius; dc += 1) {
          const nr = r + dr;
          const nc = c + dc;
          if (!inBounds(nr, nc) || board[nr][nc] !== EMPTY) continue;
          const idx = nr * BOARD_SIZE + nc;
          if (!seen[idx]) {
            seen[idx] = 1;
            list.push([nr, nc]);
          }
        }
      }
    }
  }
  if (!hasAny) return [[7, 7]];
  return list;
}

/**
 * Find any immediate winning move (five in a row) for `color`.
 */
function findImmediateWin(board, color, rule) {
  const candidates = collectNearEmpty(board, 1);
  for (const [r, c] of candidates) {
    if (!isLegalMove(board, r, c, color, rule)) continue;
    const p = inspectMovePatterns(board, r, c, color, rule);
    if (p.five) return { row: r, col: c };
  }
  return null;
}

/**
 * Find an immediate forcing win in 1 step (open four or double-four / four-three)
 * when the opponent has no immediate five.
 */
function findImmediateKill(board, color, rule) {
  const candidates = collectNearEmpty(board, 2);
  let best = null;
  let bestWeight = 0;
  for (const [r, c] of candidates) {
    if (!isLegalMove(board, r, c, color, rule)) continue;
    const p = inspectMovePatterns(board, r, c, color, rule);
    let w = 0;
    if (p.openFour >= 1) w = 100;
    else if (p.rushFour >= 2) w = 90;
    else if (p.rushFour >= 1 && p.openThree >= 1) w = 85;
    if (w > bestWeight) {
      bestWeight = w;
      best = { row: r, col: c };
    }
  }
  return best;
}

/**
 * Choose a legal move for `color` at the requested difficulty ('easy' | 'medium' | 'hard').
 */
export function chooseGomokuMove(state, { difficulty = state.difficulty, color = state.turn } = {}) {
  const { board, rule, moves } = state;
  const opp = opponentOf(color);

  // Opening move: center (H8) only when genuinely empty and legal
  if (moves.length === 0 && isLegalMove(board, 7, 7, color, rule)) {
    return { row: 7, col: 7 };
  }
  // Second move: classic diagonal or adjacent to first stone
  if (moves.length === 1) {
    const first = moves[0];
    const offsets = difficulty === 'easy'
      ? [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, -1]]
      : [[1, 1], [-1, -1], [1, -1], [-1, 1], [0, 1], [1, 0]];
    const legal = offsets
      .map(([dr, dc]) => [first.row + dr, first.col + dc])
      .filter(([r, c]) => isLegalMove(board, r, c, color, rule));
    if (legal.length) {
      const pick = legal[(first.row * 7 + first.col * 13) % legal.length];
      return { row: pick[0], col: pick[1] };
    }
  }

  // 1. Always take an immediate five!
  const myWin = findImmediateWin(board, color, rule);
  if (myWin) return myWin;

  // 2. Always block opponent's immediate five!
  const oppWin = findImmediateWin(board, opp, rule);
  if (oppWin && isLegalMove(board, oppWin.row, oppWin.col, color, rule)) {
    return oppWin;
  }

  // 3. Medium/Hard: take immediate unstoppable open-four or four-three kill
  if (difficulty !== 'easy') {
    const myKill = findImmediateKill(board, color, rule);
    if (myKill) return myKill;
  }

  // 4. Query vendored MIT @algorithm.ts/gomoku engine
  const sol = createDifficultySolution(difficulty);
  const pieces = buildPieces(board);
  sol.init(pieces);
  const vp = toVendorPlayer(color);

  // Easy: intentionally pick from top 3 expanded candidates sometimes so beginners can beat it
  if (difficulty === 'easy') {
    const cands = [];
    const cnt = sol.mover.expand(vp, cands, 1.4, 8);
    const legalCands = [];
    for (let i = 0; i < cnt; i += 1) {
      const [r, c] = sol._moverContext.revIdx(cands[i].posId);
      if (isLegalMove(board, r, c, color, rule)) {
        legalCands.push({ row: r, col: c, score: cands[i].score });
      }
    }
    if (legalCands.length > 0) {
      // If top move is super urgent (opponent live-3 or own live-3), usually play #1; otherwise mix #1~#3
      const urgent = legalCands[0].score >= sol.scoreMap.con[3][2];
      const poolSize = urgent ? 1 : Math.min(3, legalCands.length);
      const idx = (moves.length * 5 + pieces.length) % poolSize;
      return { row: legalCands[idx].row, col: legalCands[idx].col };
    }
  }

  try {
    const [r, c] = sol.minimaxSearch(vp);
    if (isLegalMove(board, r, c, color, rule)) {
      return { row: r, col: c };
    }
  } catch (_) {}

  // Fallback for Renju forbidden-move collision: pick highest-scored legal expanded candidate
  const cands = [];
  const cnt = sol.mover.expand(vp, cands, 2, 24);
  for (let i = 0; i < cnt; i += 1) {
    const [r, c] = sol._moverContext.revIdx(cands[i].posId);
    if (isLegalMove(board, r, c, color, rule)) {
      return { row: r, col: c };
    }
  }

  // Final guaranteed legal fallback
  for (let r = 0; r < BOARD_SIZE; r += 1) {
    for (let c = 0; c < BOARD_SIZE; c += 1) {
      if (isLegalMove(board, r, c, color, rule)) return { row: r, col: c };
    }
  }
  return null;
}

/**
 * Plain-Chinese Real-Time Advisor for the player's turn.
 */
export function getGomokuAdvice(state) {
  if (!state || state.status !== 'playing') return null;
  if (state.turn !== state.playerColor) {
    return {
      waiting: true,
      title: '等待对手思考落子…',
      badge: '对手回合',
      badgeTone: 'neutral',
      reason: '轮到你落子时，参谋会立刻算出攻防最佳点并在棋盘标出金圈「荐」。',
    };
  }

  const color = state.playerColor;
  const opp = opponentOf(color);
  const move = chooseGomokuMove(state, { difficulty: 'hard', color });
  if (!move) return null;

  const coord = formatCoord(move.row, move.col);
  if (state.moves.length === 0) {
    return {
      row: move.row,
      col: move.col,
      coord,
      title: `推荐落子 ${coord}（天元开局）`,
      badge: '先手控盘',
      badgeTone: 'good',
      reason: '开局先占棋盘正中天元，四面八方都能快速连子展开攻势。',
    };
  }

  const myPat = inspectMovePatterns(state.board, move.row, move.col, color, state.rule);
  const oppPat = inspectMovePatterns(state.board, move.row, move.col, opp, state.rule);

  let tag = '抢占要点';
  let badge = '攻守兼备';
  let badgeTone = 'good';
  let reason = `落在 ${coord} 能增强己方连子势头并压缩对手发展空间。`;

  if (myPat.five) {
    tag = '五连绝杀';
    badge = '一步致胜';
    badgeTone = 'warn';
    reason = `直接落子 ${coord} 即可连成五子拿下本局！`;
  } else if (oppPat.five) {
    tag = '必防五连';
    badge = '紧急封堵';
    badgeTone = 'warn';
    reason = `对手在 ${coord} 已经听五连了，必须立刻封住这口，否则下步直接落败。`;
  } else if (myPat.openFour >= 1) {
    tag = '活四必胜';
    badge = '锁定胜局';
    badgeTone = 'warn';
    reason = `落在 ${coord} 形成两端无挡的活四，对手怎么堵都防不住下一步连五。`;
  } else if (myPat.rushFour >= 1 && myPat.openThree >= 1) {
    tag = '冲四活三';
    badge = '双杀绝招';
    badgeTone = 'warn';
    reason = `${coord} 一手同时走出冲四与活三，对手只能先防冲四，随即稳拿胜势。`;
  } else if (myPat.rushFour >= 2) {
    tag = '双冲四杀';
    badge = '必杀手筋';
    badgeTone = 'warn';
    reason = `${coord} 同时拉出两条冲四线，对手顾此失彼，下一手即可五连。`;
  } else if (oppPat.openFour >= 1 || (oppPat.rushFour >= 1 && oppPat.openThree >= 1)) {
    tag = '阻断绝杀';
    badge = '关键防守';
    badgeTone = 'warn';
    reason = `对手正瞄准 ${coord} 准备造活四或四三双杀，抢先占住就能化解危机。`;
  } else if (myPat.openThree >= 2) {
    tag = '双活三攻势';
    badge = '强力进攻';
    badgeTone = 'warn';
    reason = `占住 ${coord} 同步成双活三，逼迫对手疲于防守，牢牢掌握主动权。`;
  } else if (oppPat.openThree >= 1 && myPat.openThree >= 1) {
    tag = '攻守兼得';
    badge = '必争要点';
    badgeTone = 'warn';
    reason = `抢在 ${coord} 既切断了对手活三苗头，又顺手给己方连出活三反客为主。`;
  } else if (oppPat.openThree >= 1) {
    tag = '先防活三';
    badge = '防守要点';
    badgeTone = 'warn';
    reason = `对手若占到 ${coord} 就会形成活三威胁，提前压住不让对方连起势。`;
  } else if (myPat.openThree >= 1) {
    tag = '先手活三';
    badge = '主动进攻';
    badgeTone = 'good';
    reason = `落在 ${coord} 形成活三迫使对手回防，顺势抢占棋盘外围好位。`;
  } else if (myPat.rushFour >= 1) {
    tag = '先手冲四';
    badge = '强攻试探';
    badgeTone = 'good';
    reason = `在 ${coord} 发起冲四逼对手应手，借力把周围孤子连成一片。`;
  } else if (myPat.openTwo >= 2) {
    tag = '双活二布局';
    badge = '稳步扩张';
    badgeTone = 'good';
    reason = `在 ${coord} 同时撑开两条活二通道，为后续冲四活三埋下伏笔。`;
  }

  if (state.rule === 'renju' && color === BLACK) {
    // Check if an adjacent square is forbidden so we can reassure the player
    let nearForbidden = null;
    for (let dr = -1; dr <= 1 && !nearForbidden; dr += 1) {
      for (let dc = -1; dc <= 1 && !nearForbidden; dc += 1) {
        if (dr === 0 && dc === 0) continue;
        const nr = move.row + dr;
        const nc = move.col + dc;
        if (inBounds(nr, nc) && state.board[nr][nc] === EMPTY) {
          const fr = getRenjuForbiddenReason(cloneBoard(state.board), nr, nc);
          if (fr) nearForbidden = formatCoord(nr, nc);
        }
      }
    }
    if (nearForbidden && !myPat.five && !oppPat.five) {
      reason = `${reason.replace(/。$/, '')}，同时避开 ${nearForbidden} 禁手点。`;
    }
  }

  return {
    row: move.row,
    col: move.col,
    coord,
    title: `推荐落子 ${coord}（${tag}）`,
    badge,
    badgeTone,
    reason,
  };
}
