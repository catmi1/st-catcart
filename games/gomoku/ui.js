/**
 * Gomoku / Renju cartridge UI renderer.
 * Zero "More" menu: all controls sit directly on the sleek top/bottom docks.
 */

const query = new URL(import.meta.url).search;
const {
  BOARD_SIZE,
  EMPTY,
  BLACK,
  WHITE,
  GOMOKU_DIFFICULTIES,
  GOMOKU_RULES,
  formatCoord,
  listForbiddenPoints,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

const COLS = 'ABCDEFGHIJKLMNO';
const BOARD_VIEW = 320;
const BOARD_PAD = 21;
const BOARD_SPAN = BOARD_VIEW - BOARD_PAD * 2;
const BOARD_STEP = BOARD_SPAN / (BOARD_SIZE - 1);

function esc(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function diffMeta(id) {
  return GOMOKU_DIFFICULTIES.find((d) => d.id === id) || GOMOKU_DIFFICULTIES[1];
}

function ruleMeta(id) {
  return GOMOKU_RULES.find((r) => r.id === id) || GOMOKU_RULES[0];
}

/**
 * Convert client pointer coordinates on the SVG board to (row, col).
 */
export function clientPointToBoardCell(svgEl, clientX, clientY) {
  if (!svgEl || typeof svgEl.getBoundingClientRect !== 'function') return null;
  const rect = svgEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const x = ((clientX - rect.left) / rect.width) * BOARD_VIEW;
  const y = ((clientY - rect.top) / rect.height) * BOARD_VIEW;
  const col = Math.round((x - BOARD_PAD) / BOARD_STEP);
  const row = Math.round((y - BOARD_PAD) / BOARD_STEP);
  if (row < 0 || row >= BOARD_SIZE || col < 0 || col >= BOARD_SIZE) return null;
  return { row, col };
}

function renderBoardSvg(state, ui, advice) {
  const parts = [];
  parts.push(`<defs>
    <radialGradient id="gm-sb" cx="35%" cy="30%" r="68%">
      <stop offset="0%" stop-color="#5c606b"/>
      <stop offset="38%" stop-color="#212228"/>
      <stop offset="100%" stop-color="#09090d"/>
    </radialGradient>
    <radialGradient id="gm-sw" cx="33%" cy="28%" r="70%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="58%" stop-color="#f0e9d7"/>
      <stop offset="100%" stop-color="#c7bca3"/>
    </radialGradient>
  </defs>`);

  // Grid lines & coordinates
  for (let i = 0; i < BOARD_SIZE; i += 1) {
    const p = (BOARD_PAD + i * BOARD_STEP).toFixed(2);
    const sw = i === 0 || i === BOARD_SIZE - 1 ? 1.3 : 0.85;
    parts.push(`<line x1="${BOARD_PAD}" y1="${p}" x2="${BOARD_VIEW - BOARD_PAD}" y2="${p}" stroke="var(--gm-board-grid)" stroke-width="${sw}"/>`);
    parts.push(`<line x1="${p}" y1="${BOARD_PAD}" x2="${p}" y2="${BOARD_VIEW - BOARD_PAD}" stroke="var(--gm-board-grid)" stroke-width="${sw}"/>`);
    if (i % 2 === 0 || i === BOARD_SIZE - 1) {
      parts.push(`<text x="${p}" y="12" text-anchor="middle" font-size="7.2" font-weight="700" fill="var(--gm-board-coord)">${COLS[i]}</text>`);
      parts.push(`<text x="9" y="${(Number(p) + 2.5).toFixed(2)}" text-anchor="middle" font-size="7.2" font-weight="700" fill="var(--gm-board-coord)">${BOARD_SIZE - i}</text>`);
    }
  }

  // Star points (3,3), (11,3), (7,7), (3,11), (11,11)
  for (const [r, c] of [[3, 3], [3, 11], [7, 7], [11, 3], [11, 11]]) {
    const cx = (BOARD_PAD + c * BOARD_STEP).toFixed(2);
    const cy = (BOARD_PAD + r * BOARD_STEP).toFixed(2);
    parts.push(`<circle cx="${cx}" cy="${cy}" r="2.3" fill="var(--gm-board-grid)"/>`);
  }

  // Renju forbidden points (only when Black's turn & game playing)
  if (state.rule === 'renju' && state.status === 'playing' && state.turn === BLACK && state.playerColor === BLACK) {
    const forbiddens = listForbiddenPoints(state.board, 'renju');
    for (const fp of forbiddens) {
      const fx = BOARD_PAD + fp.col * BOARD_STEP;
      const fy = BOARD_PAD + fp.row * BOARD_STEP;
      parts.push(`<path d="M${(fx - 3.8).toFixed(1)} ${(fy - 3.8).toFixed(1)} L${(fx + 3.8).toFixed(1)} ${(fy + 3.8).toFixed(1)} M${(fx + 3.8).toFixed(1)} ${(fy - 3.8).toFixed(1)} L${(fx - 3.8).toFixed(1)} ${(fy + 3.8).toFixed(1)}" stroke="#b8293d" stroke-width="1.8" stroke-linecap="round" opacity="0.86"/>`);
    }
  }

  // Move index lookup for optional move numbers
  const moveNumMap = new Map();
  if (ui.showNumbers) {
    for (let i = 0; i < state.moves.length; i += 1) {
      const m = state.moves[i];
      moveNumMap.set(`${m.row},${m.col}`, i + 1);
    }
  }

  // Winning line highlight behind stones' top ring
  const winSet = new Set((state.winLine || []).map(([r, c]) => `${r},${c}`));
  if (state.winLine && state.winLine.length >= 2) {
    const a = state.winLine[0];
    const b = state.winLine[state.winLine.length - 1];
    parts.push(`<line x1="${(BOARD_PAD + a[1] * BOARD_STEP).toFixed(2)}" y1="${(BOARD_PAD + a[0] * BOARD_STEP).toFixed(2)}" x2="${(BOARD_PAD + b[1] * BOARD_STEP).toFixed(2)}" y2="${(BOARD_PAD + b[0] * BOARD_STEP).toFixed(2)}" stroke="#ebd08c" stroke-width="3.2" stroke-linecap="round" opacity="0.88"/>`);
  }

  // Stones
  const r = BOARD_STEP * 0.44;
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      const v = state.board[row][col];
      if (v === EMPTY) continue;
      const cx = BOARD_PAD + col * BOARD_STEP;
      const cy = BOARD_PAD + row * BOARD_STEP;
      const isBlack = v === BLACK;
      const isLast = state.lastMove && state.lastMove.row === row && state.lastMove.col === col;
      const isWin = winSet.has(`${row},${col}`);
      parts.push(`<circle cx="${(cx + r * 0.1).toFixed(2)}" cy="${(cy + r * 0.14).toFixed(2)}" r="${(r * 0.98).toFixed(2)}" fill="rgba(18,10,2,0.34)"/>`);
      parts.push(`<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${r.toFixed(2)}" fill="url(#${isBlack ? 'gm-sb' : 'gm-sw'})" stroke="${isWin ? '#ebd08c' : (isBlack ? 'rgba(255,255,255,0.12)' : 'rgba(92,72,44,0.38)')}" stroke-width="${isWin ? 1.8 : 0.7}"/>`);
      if (ui.showNumbers) {
        const num = moveNumMap.get(`${row},${col}`);
        if (num) {
          parts.push(`<text x="${cx.toFixed(2)}" y="${(cy + r * 0.34).toFixed(2)}" text-anchor="middle" font-size="${num >= 100 ? 6.4 : 7.4}" font-weight="800" fill="${isLast ? '#ebd08c' : (isBlack ? '#f4efe4' : '#221c14')}">${num}</text>`);
        }
      } else if (isLast) {
        parts.push(`<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${(r * 0.36).toFixed(2)}" fill="none" stroke="${isBlack ? '#ebd08c' : '#b8293d'}" stroke-width="1.6"/>`);
      }
    }
  }

  // Advisor recommendation marker (dashed gold ring + mini "荐" badge matching Mahjong)
  if (
    ui.advisorOn &&
    state.status === 'playing' &&
    state.turn === state.playerColor &&
    advice &&
    Number.isInteger(advice.row) &&
    Number.isInteger(advice.col) &&
    state.board[advice.row][advice.col] === EMPTY
  ) {
    const cx = BOARD_PAD + advice.col * BOARD_STEP;
    const cy = BOARD_PAD + advice.row * BOARD_STEP;
    parts.push(`<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${(r * 0.96).toFixed(2)}" fill="rgba(235,208,140,0.24)" stroke="#ebd08c" stroke-width="1.7" stroke-dasharray="3.2 2"/>`);
    const bx = Math.min(BOARD_VIEW - 16, cx + r * 0.18);
    const by = Math.max(2, cy - r * 1.18);
    parts.push(`<rect x="${bx.toFixed(2)}" y="${by.toFixed(2)}" width="13" height="11" rx="2.5" fill="#ebd08c" stroke="#3a2600" stroke-width="0.7"/>`);
    parts.push(`<text x="${(bx + 6.5).toFixed(2)}" y="${(by + 8.3).toFixed(2)}" text-anchor="middle" font-size="7.5" font-weight="900" fill="#1a1408">荐</text>`);
  }

  // Pending preview crosshair (for confirm-tap mode)
  if (ui.pendingMove && state.status === 'playing' && state.turn === state.playerColor) {
    const { row, col } = ui.pendingMove;
    if (state.board[row]?.[col] === EMPTY) {
      const cx = BOARD_PAD + col * BOARD_STEP;
      const cy = BOARD_PAD + row * BOARD_STEP;
      const ghostFill = state.playerColor === BLACK ? 'rgba(20,20,26,0.58)' : 'rgba(252,248,236,0.72)';
      parts.push(`<line x1="${BOARD_PAD}" y1="${cy.toFixed(2)}" x2="${BOARD_VIEW - BOARD_PAD}" y2="${cy.toFixed(2)}" stroke="rgba(184,41,61,0.45)" stroke-width="1" stroke-dasharray="3 3"/>`);
      parts.push(`<line x1="${cx.toFixed(2)}" y1="${BOARD_PAD}" x2="${cx.toFixed(2)}" y2="${BOARD_VIEW - BOARD_PAD}" stroke="rgba(184,41,61,0.45)" stroke-width="1" stroke-dasharray="3 3"/>`);
      parts.push(`<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${r.toFixed(2)}" fill="${ghostFill}" stroke="#b8293d" stroke-width="1.8"/>`);
    }
  }

  return `<svg class="spa-gm-board-svg" data-role="gm-board-svg" viewBox="0 0 ${BOARD_VIEW} ${BOARD_VIEW}" role="img" aria-label="15路五子棋棋盘">${parts.join('')}</svg>`;
}

function renderModeModal(state, ui) {
  if (!ui.modeModalOpen) return '';
  const draft = ui.draftConfig || {
    rule: state.rule,
    difficulty: state.difficulty,
    playerColor: state.playerColor,
  };
  const inProgress = state.status === 'playing' && state.moves.length > 0;
  const changed =
    draft.rule !== state.rule ||
    draft.difficulty !== state.difficulty ||
    draft.playerColor !== state.playerColor;

  return `
    <div class="spa-gm-modal-overlay" data-act="close-mode-backdrop">
      <div class="spa-gm-modal-card" role="dialog" aria-label="五子棋对局设置">
        <div class="spa-gm-modal-head">
          <span class="spa-gm-modal-title">对局设置</span>
          <button type="button" class="spa-gm-modal-close" data-act="close-mode" aria-label="关闭">×</button>
        </div>

        <div class="spa-gm-opt-group">
          <div class="spa-gm-opt-label">规则选择</div>
          <div class="spa-gm-opt-grid cols-2">
            ${GOMOKU_RULES.map((r) => `
              <button type="button" class="spa-gm-opt-card${draft.rule === r.id ? ' is-sel' : ''}" data-act="draft-rule" data-val="${r.id}">
                <span class="spa-gm-opt-name">${esc(r.label)}</span>
                <span class="spa-gm-opt-desc">${esc(r.desc)}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <div class="spa-gm-opt-group">
          <div class="spa-gm-opt-label">AI 棋力三档</div>
          <div class="spa-gm-opt-grid cols-3">
            ${GOMOKU_DIFFICULTIES.map((d) => `
              <button type="button" class="spa-gm-opt-card${draft.difficulty === d.id ? ' is-sel' : ''}" data-act="draft-diff" data-val="${d.id}">
                <span class="spa-gm-opt-name">${esc(d.label)}</span>
                <span class="spa-gm-opt-desc">${esc(d.desc)}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <div class="spa-gm-opt-group">
          <div class="spa-gm-opt-label">我方执子</div>
          <div class="spa-gm-opt-grid cols-2">
            <button type="button" class="spa-gm-opt-card${draft.playerColor === BLACK ? ' is-sel' : ''}" data-act="draft-side" data-val="1">
              <span class="spa-gm-opt-name">执黑先手</span>
              <span class="spa-gm-opt-desc">先落第一子</span>
            </button>
            <button type="button" class="spa-gm-opt-card${draft.playerColor === WHITE ? ' is-sel' : ''}" data-act="draft-side" data-val="2">
              <span class="spa-gm-opt-name">执白后手</span>
              <span class="spa-gm-opt-desc">AI 先手、白棋无禁手</span>
            </button>
          </div>
        </div>

        ${draft.rule === 'renju' ? `
          <div class="spa-gm-note">
            <strong>连珠禁手速查：</strong>仅限制黑棋，不能走出<strong>三三</strong>（同时成两个活三）、<strong>四四</strong>（同时成两个四）或<strong>长连</strong>（6 子及以上）；但恰好连成 5 子时直接获胜。盘面会自动标红 × 提醒。
          </div>
        ` : ''}

        <div class="spa-gm-action-dock cols-2">
          <button type="button" class="spa-gm-act-btn" data-act="close-mode">取消</button>
          <button type="button" class="spa-gm-act-btn is-primary" data-act="apply-mode">
            ${inProgress && changed && ui.modeArmed ? '确认放弃本局并切换' : (inProgress && changed ? '应用并开新局' : (inProgress ? '完成' : '确认开局'))}
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderResultModal(state, ui) {
  if (!ui.resultOpen || state.status === 'playing') return '';
  const playerWon = state.status === 'won' && state.winner === state.playerColor;
  const isDraw = state.status === 'draw';
  const title = isDraw ? '棋逢对手 · 平局收官' : (playerWon ? '五连得胜 · 恭喜赢棋！' : '惜败一局 · 再战一场');
  const subtitle = isDraw
    ? '棋盘 225 个交叉点全部落满，握手言和。'
    : state.winReason === 'resign'
      ? '你已主动认输，可返回棋盘复盘或直接重开。'
      : playerWon
        ? `你在第 ${state.moves.length} 手连成五子，漂亮拿下胜利！`
        : `AI 在第 ${state.moves.length} 手连成五子，可留盘复盘或直接再来一局。`;

  return `
    <div class="spa-gm-modal-overlay" data-act="close-result-backdrop">
      <div class="spa-gm-modal-card" role="dialog" aria-label="五子棋结算">
        <div class="spa-gm-modal-head">
          <span class="spa-gm-modal-title">${esc(title)}</span>
          <button type="button" class="spa-gm-modal-close" data-act="close-result" aria-label="关闭">×</button>
        </div>
        <div class="spa-gm-note">${esc(subtitle)}</div>
        <div class="spa-gm-result-stats">
          <div class="spa-gm-result-cell">
            <div class="spa-gm-result-k">本局总手数</div>
            <div class="spa-gm-result-v">${state.moves.length}</div>
          </div>
          <div class="spa-gm-result-cell">
            <div class="spa-gm-result-k">累计胜局</div>
            <div class="spa-gm-result-v">${state.stats.wins}</div>
          </div>
          <div class="spa-gm-result-cell">
            <div class="spa-gm-result-k">当前档位</div>
            <div class="spa-gm-result-v">${esc(diffMeta(state.difficulty).label)}</div>
          </div>
        </div>
        <div class="spa-gm-action-dock cols-2">
          <button type="button" class="spa-gm-act-btn" data-act="close-result">留盘复盘</button>
          <button type="button" class="spa-gm-act-btn is-primary" data-act="new-game-now">再来一局</button>
        </div>
      </div>
    </div>
  `;
}

export function renderGomokuMarkup(state, ui, advice) {
  const rMeta = ruleMeta(state.rule);
  const dMeta = diffMeta(state.difficulty);
  const playerIsBlack = state.playerColor === BLACK;
  const isPlaying = state.status === 'playing';
  const myTurn = isPlaying && state.turn === state.playerColor;
  const aiTurn = isPlaying && state.turn !== state.playerColor;

  const leftColor = playerIsBlack ? 'is-black' : 'is-white';
  const rightColor = playerIsBlack ? 'is-white' : 'is-black';
  const leftTurnClass = myTurn ? ' is-turn' : (state.winner === state.playerColor ? ' is-winner' : '');
  const rightTurnClass = aiTurn ? ' is-turn' : (state.winner && state.winner !== state.playerColor ? ' is-winner' : '');

  const leftTag = !isPlaying
    ? (state.winner === state.playerColor ? '<span class="spa-gm-ptag">胜</span>' : '')
    : (myTurn ? '<span class="spa-gm-ptag is-turn-tag">落子</span>' : '');
  const rightTag = !isPlaying
    ? (state.winner && state.winner !== state.playerColor ? '<span class="spa-gm-ptag">胜</span>' : '')
    : (aiTurn ? '<span class="spa-gm-ptag is-turn-tag">思考中</span>' : `<span class="spa-gm-ptag">${esc(dMeta.label)}</span>`);

  const leftSub = playerIsBlack
    ? (state.rule === 'renju' ? '先手 · 含<strong>三三/四四禁手</strong>' : '先手 · 无禁手')
    : '后手 · 无禁手';
  const rightSub = !playerIsBlack
    ? (state.rule === 'renju' ? `先手 · ${esc(dMeta.label)}算杀` : `先手 · ${esc(dMeta.label)}棋力`)
    : `后手 · ${esc(dMeta.label)}算杀`;

  // Advisor strip (hidden on game over to follow PLAYBOOK zero-junk-hint rule)
  let advisorHtml = '';
  if (ui.advisorOn && isPlaying && advice) {
    const toneClass = advice.badgeTone === 'warn' ? ' is-warn' : (advice.badgeTone === 'neutral' ? ' is-neutral' : '');
    advisorHtml = `
      <div class="spa-gm-advisor" data-role="gm-advisor">
        <div class="spa-gm-advisor-head">
          <span class="spa-gm-advisor-pill">参谋</span>
          <span class="spa-gm-advisor-action">${esc(advice.title)}</span>
          <span class="spa-gm-advisor-badge${toneClass}">${esc(advice.badge)}</span>
        </div>
        <div class="spa-gm-advisor-reason">${esc(advice.reason)}</div>
      </div>
    `;
  }

  // Bottom dock: symmetrical, zero orphan buttons
  let bottomHtml = '';
  if (!isPlaying) {
    bottomHtml = `
      <div class="spa-gm-action-dock cols-2">
        <button type="button" class="spa-gm-act-btn" data-act="open-result">查看结算</button>
        <button type="button" class="spa-gm-act-btn is-primary" data-act="new-game-now">再来一局</button>
      </div>
    `;
  } else if (ui.pendingMove && myTurn) {
    const pCoord = formatCoord(ui.pendingMove.row, ui.pendingMove.col);
    bottomHtml = `
      <div class="spa-gm-action-dock cols-3">
        <button type="button" class="spa-gm-act-btn" data-act="cancel-pending">取消选点</button>
        <button type="button" class="spa-gm-act-btn is-primary" data-act="confirm-pending">落子 ${esc(pCoord)}</button>
        <button type="button" class="spa-gm-act-btn" data-act="undo"${state.moves.length === 0 ? ' disabled' : ''}>悔棋</button>
      </div>
    `;
  } else {
    const canUndo = state.moves.length > 0 && !(state.moves.length === 1 && state.playerColor === WHITE);
    bottomHtml = `
      <div class="spa-gm-action-dock cols-3">
        <button type="button" class="spa-gm-act-btn" data-act="undo"${canUndo ? '' : ' disabled'}>悔棋</button>
        <button type="button" class="spa-gm-act-btn${ui.confirmTap ? ' is-on' : ''}" data-act="toggle-confirm">确认:${ui.confirmTap ? '开' : '关'}</button>
        <button type="button" class="spa-gm-act-btn${ui.resignArmed ? ' is-primary' : ''}" data-act="resign">${ui.resignArmed ? '再点认输' : '认输'}</button>
      </div>
    `;
  }

  return `
    <div class="spa-gm" data-game-root="gomoku">
      <div class="spa-gm-dock">
        <div class="spa-gm-pills">
          <button type="button" class="spa-gm-mode-pill" data-act="open-mode" title="切换规则、AI档位与先后手">${esc(rMeta.shortLabel)}·${esc(dMeta.label)} ▾</button>
          <span class="spa-gm-chip">第<strong>${state.moves.length}</strong>手</span>
          <button type="button" class="spa-gm-mini-btn${ui.advisorOn ? ' is-on' : ''}" data-act="toggle-advisor">参谋:${ui.advisorOn ? '开' : '关'}</button>
          <button type="button" class="spa-gm-mini-btn${ui.showNumbers ? ' is-warn' : ''}" data-act="toggle-numbers">手数</button>
          <button type="button" class="spa-gm-mini-btn${ui.restartArmed ? ' is-warn' : ''}" data-act="restart">${ui.restartArmed ? '确认重开' : '重开'}</button>
        </div>
      </div>

      <div class="spa-gm-players">
        <div class="spa-gm-player${leftTurnClass}">
          <span class="spa-gm-stone-dot ${leftColor}"></span>
          <div class="spa-gm-pmeta">
            <div class="spa-gm-pname">你 · ${playerIsBlack ? '黑棋' : '白棋'} ${leftTag}</div>
            <div class="spa-gm-psub">${leftSub}</div>
          </div>
        </div>
        <div class="spa-gm-player${rightTurnClass}">
          <span class="spa-gm-stone-dot ${rightColor}"></span>
          <div class="spa-gm-pmeta">
            <div class="spa-gm-pname">AI · ${playerIsBlack ? '白棋' : '黑棋'} ${rightTag}</div>
            <div class="spa-gm-psub">${rightSub}</div>
          </div>
        </div>
      </div>

      <div class="spa-gm-board-card">
        <div class="spa-gm-board-wood" data-role="gm-board-wrap">
          ${renderBoardSvg(state, ui, advice)}
        </div>
      </div>

      ${advisorHtml}
      ${bottomHtml}
      ${renderModeModal(state, ui)}
      ${renderResultModal(state, ui)}
    </div>
  `;
}
