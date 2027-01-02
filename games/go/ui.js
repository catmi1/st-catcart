/**
 * Go (Weiqi) cartridge UI renderer.
 * Zero "More" menu: all frequent controls live cleanly on top & bottom docks.
 */

const query = new URL(import.meta.url).search;
const {
  EMPTY,
  BLACK,
  WHITE,
  GO_SIZES,
  GO_DIFFICULTIES,
  getSizeMeta,
  getDiffMeta,
  getStarPoints,
  formatGoCoord,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const { GO_TUTORIAL_LESSONS, renderTutorialMiniBoardSvg } = await import(
  new URL(`./tutorial.js${query}`, import.meta.url).href
);

const COLS = 'ABCDEFGHJKLMNOPQRST';
const BOARD_VIEW = 320;

function esc(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getBoardGeometry(size) {
  const pad = size === 9 ? 25 : size === 13 ? 21 : 17;
  const span = BOARD_VIEW - pad * 2;
  const step = span / (size - 1);
  return { pad, span, step };
}

export function clientPointToGoCell(svgEl, size, clientX, clientY) {
  if (!svgEl || typeof svgEl.getBoundingClientRect !== 'function') return null;
  const rect = svgEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const { pad, step } = getBoardGeometry(size);
  const x = ((clientX - rect.left) / rect.width) * BOARD_VIEW;
  const y = ((clientY - rect.top) / rect.height) * BOARD_VIEW;
  const col = Math.round((x - pad) / step);
  const row = Math.round((y - pad) / step);
  if (row < 0 || row >= size || col < 0 || col >= size) return null;
  return { row, col };
}

function renderGoBoardSvg(state, ui, situation, advice) {
  const { size, board } = state;
  const { pad, step } = getBoardGeometry(size);
  const parts = [];

  parts.push(`<defs>
    <radialGradient id="go-sb" cx="35%" cy="30%" r="68%">
      <stop offset="0%" stop-color="#5c606b"/>
      <stop offset="38%" stop-color="#212228"/>
      <stop offset="100%" stop-color="#09090d"/>
    </radialGradient>
    <radialGradient id="go-sw" cx="33%" cy="28%" r="70%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="58%" stop-color="#f0e9d7"/>
      <stop offset="100%" stop-color="#c7bca3"/>
    </radialGradient>
  </defs>`);

  // Grid & coordinates
  const coordFont = size === 9 ? 8.5 : size === 13 ? 7.4 : 6.2;
  const coordStep = size === 19 ? 2 : 1;
  for (let i = 0; i < size; i += 1) {
    const p = (pad + i * step).toFixed(2);
    const sw = i === 0 || i === size - 1 ? 1.35 : size === 19 ? 0.72 : 0.95;
    parts.push(`<line x1="${pad}" y1="${p}" x2="${BOARD_VIEW - pad}" y2="${p}" stroke="var(--go-board-grid)" stroke-width="${sw}"/>`);
    parts.push(`<line x1="${p}" y1="${pad}" x2="${p}" y2="${BOARD_VIEW - pad}" stroke="var(--go-board-grid)" stroke-width="${sw}"/>`);
    if (i % coordStep === 0 || i === size - 1) {
      parts.push(`<text x="${p}" y="${size === 19 ? 10.5 : 13.5}" text-anchor="middle" font-size="${coordFont}" font-weight="700" fill="var(--go-board-coord)">${COLS[i]}</text>`);
      parts.push(`<text x="${size === 19 ? 7.5 : 10.5}" y="${(Number(p) + coordFont * 0.34).toFixed(2)}" text-anchor="middle" font-size="${coordFont}" font-weight="700" fill="var(--go-board-coord)">${size - i}</text>`);
    }
  }

  // Star points
  const starR = size === 9 ? 2.7 : size === 13 ? 2.3 : 1.9;
  for (const [r, c] of getStarPoints(size)) {
    parts.push(`<circle cx="${(pad + c * step).toFixed(2)}" cy="${(pad + r * step).toFixed(2)}" r="${starR}" fill="var(--go-board-grid)"/>`);
  }

  // Optional territory preview overlay
  if (ui.showTerritory && situation?.territoryMap) {
    const sq = Math.max(4.5, Math.min(9.5, step * 0.3));
    const half = sq / 2;
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (board[r][c] !== EMPTY) continue;
        const owner = situation.territoryMap[r][c];
        if (owner === 0) continue;
        const cx = pad + c * step;
        const cy = pad + r * step;
        const fill = owner > 0 ? 'rgba(18,18,22,0.52)' : 'rgba(255,250,238,0.74)';
        const stroke = owner > 0 ? 'rgba(235,208,140,0.48)' : 'rgba(70,52,24,0.42)';
        parts.push(`<rect x="${(cx - half).toFixed(2)}" y="${(cy - half).toFixed(2)}" width="${sq.toFixed(2)}" height="${sq.toFixed(2)}" rx="1.4" fill="${fill}" stroke="${stroke}" stroke-width="0.65"/>`);
      }
    }
  }

  // Atari lookup for warning rings
  const atariSet = new Set();
  if (ui.showAtari && state.status === 'playing' && situation?.atariStones) {
    for (const a of situation.atariStones) {
      atariSet.add(`${a.row},${a.col}`);
    }
  }

  // Stones
  const r = step * 0.455;
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const v = board[row][col];
      if (v === EMPTY) continue;
      const cx = pad + col * step;
      const cy = pad + row * step;
      const isB = v === BLACK;
      const isLast = state.lastMove && !state.lastMove.pass && state.lastMove.row === row && state.lastMove.col === col;
      const isAtari = atariSet.has(`${row},${col}`);
      parts.push(`<circle cx="${(cx + r * 0.1).toFixed(2)}" cy="${(cy + r * 0.14).toFixed(2)}" r="${(r * 0.98).toFixed(2)}" fill="rgba(18,10,2,0.34)"/>`);
      parts.push(`<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${r.toFixed(2)}" fill="url(#${isB ? 'go-sb' : 'go-sw'})" stroke="${isB ? 'rgba(255,255,255,0.12)' : 'rgba(92,72,44,0.38)'}" stroke-width="0.65"/>`);
      if (isLast) {
        parts.push(`<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${(r * 0.37).toFixed(2)}" fill="none" stroke="${isB ? '#ebd08c' : '#b8293d'}" stroke-width="${Math.max(1.2, r * 0.16).toFixed(2)}"/>`);
      }
      if (isAtari) {
        parts.push(`<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${(r * 1.1).toFixed(2)}" fill="none" stroke="#e55353" stroke-width="${size === 19 ? 1.2 : 1.6}" stroke-dasharray="3 2"/>`);
      }
    }
  }

  // Advisor recommendation marker (dashed gold ring + mini "荐" badge)
  if (
    ui.advisorOn &&
    state.status === 'playing' &&
    state.turn === state.playerColor &&
    advice &&
    !advice.pass &&
    Number.isInteger(advice.row) &&
    Number.isInteger(advice.col) &&
    board[advice.row]?.[advice.col] === EMPTY
  ) {
    const cx = pad + advice.col * step;
    const cy = pad + advice.row * step;
    parts.push(`<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${(r * 0.94).toFixed(2)}" fill="rgba(235,208,140,0.24)" stroke="#ebd08c" stroke-width="1.65" stroke-dasharray="3.2 2"/>`);
    const bx = Math.min(BOARD_VIEW - 15, cx + r * 0.16);
    const by = Math.max(2, cy - r * 1.18);
    parts.push(`<rect x="${bx.toFixed(2)}" y="${by.toFixed(2)}" width="13" height="11" rx="2.5" fill="#ebd08c" stroke="#3a2600" stroke-width="0.7"/>`);
    parts.push(`<text x="${(bx + 6.5).toFixed(2)}" y="${(by + 8.3).toFixed(2)}" text-anchor="middle" font-size="7.5" font-weight="900" fill="#1a1408">荐</text>`);
  }

  // Pending tap-confirm ghost crosshair
  if (ui.pendingMove && state.status === 'playing' && state.turn === state.playerColor) {
    const { row, col } = ui.pendingMove;
    if (board[row]?.[col] === EMPTY) {
      const cx = pad + col * step;
      const cy = pad + row * step;
      const ghostFill = state.playerColor === BLACK ? 'rgba(20,20,26,0.58)' : 'rgba(252,248,236,0.72)';
      parts.push(`<line x1="${pad}" y1="${cy.toFixed(2)}" x2="${BOARD_VIEW - pad}" y2="${cy.toFixed(2)}" stroke="rgba(184,41,61,0.45)" stroke-width="1" stroke-dasharray="3 3"/>`);
      parts.push(`<line x1="${cx.toFixed(2)}" y1="${pad}" x2="${cx.toFixed(2)}" y2="${BOARD_VIEW - pad}" stroke="rgba(184,41,61,0.45)" stroke-width="1" stroke-dasharray="3 3"/>`);
      parts.push(`<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${r.toFixed(2)}" fill="${ghostFill}" stroke="#b8293d" stroke-width="1.7"/>`);
    }
  }

  return `<svg class="spa-go-board-svg" data-role="go-board-svg" viewBox="0 0 ${BOARD_VIEW} ${BOARD_VIEW}" role="img" aria-label="${size}路围棋棋盘">${parts.join('')}</svg>`;
}

function renderTutorialModal(ui) {
  if (!ui.tutorialOpen) return '';
  const idx = Math.max(0, Math.min(GO_TUTORIAL_LESSONS.length - 1, ui.tutorialIndex || 0));
  const lesson = GO_TUTORIAL_LESSONS[idx];
  const solved = Boolean(ui.tutorialSolved?.[lesson.id]);
  const wrongMsg = ui.tutorialWrongMsg || '';

  return `
    <div class="spa-go-modal-overlay" data-act="close-tut-backdrop">
      <div class="spa-go-modal-card" role="dialog" aria-label="围棋零基础入门教程">
        <div class="spa-go-modal-head">
          <span class="spa-go-modal-title">围棋 · 零基础入门（${idx + 1}/${GO_TUTORIAL_LESSONS.length}）</span>
          <button type="button" class="spa-go-modal-close" data-act="close-tut" aria-label="关闭">×</button>
        </div>

        <div class="spa-go-tut-tabs">
          ${GO_TUTORIAL_LESSONS.map((l, i) => `
            <button type="button" class="spa-go-tut-tab${i === idx ? ' is-active' : ''}" data-act="tut-tab" data-idx="${i}">${esc(l.tab)}</button>
          `).join('')}
        </div>

        <div class="spa-go-tut-lesson">
          <div class="spa-go-tut-row">
            <div class="spa-go-tut-board" data-role="go-tut-wrap">
              ${renderTutorialMiniBoardSvg(lesson, solved)}
            </div>
            <div class="spa-go-tut-copy">
              <h4>${esc(lesson.title)}</h4>
              <p>${lesson.desc}</p>
            </div>
          </div>

          ${solved ? `
            <div class="spa-go-tut-feedback">
              <strong>过关啦！</strong>${esc(lesson.successText)}
            </div>
          ` : wrongMsg ? `
            <div class="spa-go-tut-feedback is-warn">
              <strong>再试一下：</strong>${esc(wrongMsg)}
            </div>
          ` : `
            <div class="spa-go-tut-feedback">
              <strong>小贴士：</strong>${esc(lesson.tip)}
            </div>
          `}
        </div>

        <div class="spa-go-action-dock cols-3">
          <button type="button" class="spa-go-act-btn" data-act="tut-prev"${idx === 0 ? ' disabled' : ''}>上一课</button>
          ${idx < GO_TUTORIAL_LESSONS.length - 1
            ? `<button type="button" class="spa-go-act-btn is-on" data-act="tut-next">下一课</button>`
            : `<button type="button" class="spa-go-act-btn" data-act="tut-reset">重练本课</button>`}
          <button type="button" class="spa-go-act-btn is-primary" data-act="close-tut">开始实战</button>
        </div>
      </div>
    </div>
  `;
}

function renderModeModal(state, ui) {
  if (!ui.modeModalOpen) return '';
  const draft = ui.draftConfig || {
    size: state.size,
    difficulty: state.difficulty,
    playerColor: state.playerColor,
  };
  const inProgress = state.status === 'playing' && state.moves.length > 0;
  const changed =
    draft.size !== state.size ||
    draft.difficulty !== state.difficulty ||
    draft.playerColor !== state.playerColor;

  return `
    <div class="spa-go-modal-overlay" data-act="close-mode-backdrop">
      <div class="spa-go-modal-card" role="dialog" aria-label="围棋对局设置">
        <div class="spa-go-modal-head">
          <span class="spa-go-modal-title">围棋对局设置</span>
          <button type="button" class="spa-go-modal-close" data-act="close-mode" aria-label="关闭">×</button>
        </div>

        <div class="spa-go-opt-group">
          <div class="spa-go-opt-label">棋盘大小</div>
          <div class="spa-go-opt-grid cols-3">
            ${GO_SIZES.map((s) => `
              <button type="button" class="spa-go-opt-card${draft.size === s.size ? ' is-sel' : ''}" data-act="draft-size" data-val="${s.size}">
                <span class="spa-go-opt-name">${esc(s.label)}</span>
                <span class="spa-go-opt-desc">${esc(s.desc)}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <div class="spa-go-opt-group">
          <div class="spa-go-opt-label">AI 棋力三档</div>
          <div class="spa-go-opt-grid cols-3">
            ${GO_DIFFICULTIES.map((d) => `
              <button type="button" class="spa-go-opt-card${draft.difficulty === d.id ? ' is-sel' : ''}" data-act="draft-diff" data-val="${d.id}">
                <span class="spa-go-opt-name">${esc(d.label)}</span>
                <span class="spa-go-opt-desc">${esc(d.desc)}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <div class="spa-go-opt-group">
          <div class="spa-go-opt-label">我方执子</div>
          <div class="spa-go-opt-grid cols-2">
            <button type="button" class="spa-go-opt-card${draft.playerColor === BLACK ? ' is-sel' : ''}" data-act="draft-side" data-val="1">
              <span class="spa-go-opt-name">执黑先手</span>
              <span class="spa-go-opt-desc">先落第一子（贴目）</span>
            </button>
            <button type="button" class="spa-go-opt-card${draft.playerColor === WHITE ? ' is-sel' : ''}" data-act="draft-side" data-val="-1">
              <span class="spa-go-opt-name">执白后手</span>
              <span class="spa-go-opt-desc">AI 先手、享贴目补偿</span>
            </button>
          </div>
        </div>

        <div class="spa-go-toggle-row">
          <span>落子二次确认（大盘防点歪）</span>
          <button type="button" class="spa-go-mini-btn${ui.confirmTap ? ' is-on' : ''}" data-act="toggle-confirm">${ui.confirmTap ? '已开启' : '已关闭'}</button>
        </div>

        <div class="spa-go-toggle-row">
          <span>叫吃危险红圈提醒（剩 1 气预警）</span>
          <button type="button" class="spa-go-mini-btn${ui.showAtari ? ' is-on' : ''}" data-act="toggle-atari">${ui.showAtari ? '已开启' : '已关闭'}</button>
        </div>

        <div class="spa-go-action-dock cols-2">
          <button type="button" class="spa-go-act-btn" data-act="close-mode">取消</button>
          <button type="button" class="spa-go-act-btn is-primary" data-act="apply-mode">
            ${inProgress && changed && ui.modeArmed ? '确认放弃本局并切换' : (inProgress && changed ? '应用并开新局' : (changed ? '确认开局' : '完成'))}
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderResultModal(state, ui) {
  if (!ui.resultOpen || state.status !== 'ended') return '';
  const playerWon = state.winner === state.playerColor;
  const sr = state.scoreResult;
  const title = state.endReason === 'resign'
    ? '中盘认输 · 再战一局'
    : (playerWon ? `点目获胜 · ${sr?.summary || ''}` : `点目惜败 · ${sr?.summary || ''}`);

  const detail = state.endReason === 'resign'
    ? '你已主动认输，可返回棋盘查看刚才的形势或直接重开。'
    : `中国规则子空皆地：黑棋 ${sr?.blackPoints ?? 0} 子空，白棋 ${sr?.whitePoints ?? 0} 子空 + 贴 ${sr?.komiLabel || '5目半'}，最终 ${sr?.summary || ''}。`;

  return `
    <div class="spa-go-modal-overlay" data-act="close-result-backdrop">
      <div class="spa-go-modal-card" role="dialog" aria-label="围棋终局结算">
        <div class="spa-go-modal-head">
          <span class="spa-go-modal-title">${esc(title)}</span>
          <button type="button" class="spa-go-modal-close" data-act="close-result" aria-label="关闭">×</button>
        </div>
        <div class="spa-go-tut-feedback${playerWon ? '' : ' is-warn'}">${esc(detail)}</div>
        <div class="spa-go-result-grid">
          <div class="spa-go-result-cell">
            <div class="spa-go-result-k">黑棋提子</div>
            <div class="spa-go-result-v">${state.captures.black}</div>
          </div>
          <div class="spa-go-result-cell">
            <div class="spa-go-result-k">白棋提子</div>
            <div class="spa-go-result-v">${state.captures.white}</div>
          </div>
          <div class="spa-go-result-cell">
            <div class="spa-go-result-k">总手数</div>
            <div class="spa-go-result-v">${state.moves.length}</div>
          </div>
        </div>
        <div class="spa-go-action-dock cols-2">
          <button type="button" class="spa-go-act-btn" data-act="close-result">留盘复盘</button>
          <button type="button" class="spa-go-act-btn is-primary" data-act="new-game-now">再来一局</button>
        </div>
      </div>
    </div>
  `;
}

export function renderGoMarkup(state, ui, situation, advice) {
  const sMeta = getSizeMeta(state.size);
  const dMeta = getDiffMeta(state.difficulty);
  const playerIsBlack = state.playerColor === BLACK;
  const isPlaying = state.status === 'playing';
  const myTurn = isPlaying && state.turn === state.playerColor;
  const aiTurn = isPlaying && state.turn !== state.playerColor;

  const leftColor = playerIsBlack ? 'is-black' : 'is-white';
  const rightColor = playerIsBlack ? 'is-white' : 'is-black';
  const leftTurnClass = myTurn ? ' is-turn' : (state.winner === state.playerColor ? ' is-winner' : '');
  const rightTurnClass = aiTurn ? ' is-turn' : (state.winner && state.winner !== state.playerColor ? ' is-winner' : '');

  const leftCap = playerIsBlack ? state.captures.black : state.captures.white;
  const rightCap = playerIsBlack ? state.captures.white : state.captures.black;

  const leftTag = !isPlaying
    ? (state.winner === state.playerColor ? '<span class="spa-go-ptag">胜</span>' : '')
    : (myTurn ? '<span class="spa-go-ptag is-turn-tag">落子</span>' : '');
  const rightTag = !isPlaying
    ? (state.winner && state.winner !== state.playerColor ? '<span class="spa-go-ptag">胜</span>' : '')
    : (aiTurn ? '<span class="spa-go-ptag is-turn-tag">思考中</span>' : `<span class="spa-go-ptag">${esc(dMeta.label)}</span>`);

  // Advisor strip (hidden when ended to follow PLAYBOOK zero-junk-hint rule)
  let advisorHtml = '';
  if (ui.advisorOn && isPlaying && advice) {
    const toneClass = advice.badgeTone === 'warn' ? ' is-warn' : (advice.badgeTone === 'neutral' ? ' is-neutral' : '');
    advisorHtml = `
      <div class="spa-go-advisor" data-role="go-advisor">
        <div class="spa-go-advisor-head">
          <span class="spa-go-advisor-pill">参谋</span>
          <span class="spa-go-advisor-action">${esc(advice.title)}</span>
          <span class="spa-go-advisor-badge${toneClass}">${esc(advice.badge)}</span>
        </div>
        <div class="spa-go-advisor-reason">${esc(advice.reason)}</div>
      </div>
    `;
  }

  // Bottom dock: 4 symmetrical keys in play, 3 during pending tap confirmation, 2 on end
  let bottomHtml = '';
  if (!isPlaying) {
    bottomHtml = `
      <div class="spa-go-action-dock cols-2">
        <button type="button" class="spa-go-act-btn" data-act="open-result">查看结算</button>
        <button type="button" class="spa-go-act-btn is-primary" data-act="new-game-now">再来一局</button>
      </div>
    `;
  } else if (ui.pendingMove && myTurn) {
    const pCoord = formatGoCoord(ui.pendingMove.row, ui.pendingMove.col, state.size);
    bottomHtml = `
      <div class="spa-go-action-dock cols-3">
        <button type="button" class="spa-go-act-btn" data-act="cancel-pending">取消选点</button>
        <button type="button" class="spa-go-act-btn is-primary" data-act="confirm-pending">落子 ${esc(pCoord)}</button>
        <button type="button" class="spa-go-act-btn" data-act="undo"${state.history.length === 0 ? ' disabled' : ''}>悔棋</button>
      </div>
    `;
  } else {
    bottomHtml = `
      <div class="spa-go-action-dock cols-4">
        <button type="button" class="spa-go-act-btn" data-act="undo"${state.history.length === 0 ? ' disabled' : ''}>悔棋</button>
        <button type="button" class="spa-go-act-btn" data-act="pass"${myTurn ? '' : ' disabled'}>停一手</button>
        <button type="button" class="spa-go-act-btn${ui.showTerritory ? ' is-on' : ''}" data-act="toggle-territory">形势:${ui.showTerritory ? '开' : '关'}</button>
        <button type="button" class="spa-go-act-btn${ui.scoreArmed ? ' is-primary' : ''}" data-act="score-now"${myTurn ? '' : ' disabled'}>${ui.scoreArmed ? '确认点目' : '点目'}</button>
      </div>
    `;
  }

  return `
    <div class="spa-go" data-game-root="go">
      <div class="spa-go-dock">
        <div class="spa-go-pills">
          <button type="button" class="spa-go-mode-pill" data-act="open-mode" title="切换路数、AI档位与设置">${esc(sMeta.shortLabel)}·${esc(dMeta.label)} ▾</button>
          <span class="spa-go-chip">第<strong>${state.moves.length}</strong>手</span>
          <button type="button" class="spa-go-mini-btn${ui.advisorOn ? ' is-on' : ''}" data-act="toggle-advisor">参谋:${ui.advisorOn ? '开' : '关'}</button>
          <button type="button" class="spa-go-mini-btn" data-act="open-tut">教程</button>
          <button type="button" class="spa-go-mini-btn${ui.restartArmed ? ' is-warn' : ''}" data-act="restart">${ui.restartArmed ? '确认' : '重开'}</button>
        </div>
      </div>

      <div class="spa-go-players">
        <div class="spa-go-player${leftTurnClass}">
          <span class="spa-go-stone-dot ${leftColor}"></span>
          <div class="spa-go-pmeta">
            <div class="spa-go-pname">你 · ${playerIsBlack ? '黑棋' : '白棋'} ${leftTag}</div>
            <div class="spa-go-psub">提子 <strong>${leftCap}</strong> · 贴 ${esc(sMeta.komiLabel)}</div>
          </div>
        </div>
        <div class="spa-go-player${rightTurnClass}">
          <span class="spa-go-stone-dot ${rightColor}"></span>
          <div class="spa-go-pmeta">
            <div class="spa-go-pname">AI · ${playerIsBlack ? '白棋' : '黑棋'} ${rightTag}</div>
            <div class="spa-go-psub">提子 <strong>${rightCap}</strong> · KataGo</div>
          </div>
        </div>
      </div>

      <div class="spa-go-eval">
        <span>黑 ${situation.blackWinPct}%</span>
        <div class="spa-go-eval-track">
          <div class="spa-go-eval-fill" style="width:${situation.blackWinPct}%"></div>
        </div>
        <span class="spa-go-eval-lead">${esc(situation.leadLabel)}</span>
      </div>

      <div class="spa-go-board-card">
        <div class="spa-go-board-wood" data-role="go-board-wrap">
          ${renderGoBoardSvg(state, ui, situation, advice)}
        </div>
      </div>

      ${advisorHtml}
      ${bottomHtml}
      ${renderTutorialModal(ui)}
      ${renderModeModal(state, ui)}
      ${renderResultModal(state, ui)}
    </div>
  `;
}
