/**
 * Interactive Zero-Base Go Tutorial (4 concise lessons with playable 5x5 mini-boards).
 * Designed specifically for players who have never played Go before.
 */

export const GO_TUTORIAL_LESSONS = Object.freeze([
  {
    id: 'capture',
    tab: '1.气与吃子',
    title: '棋子的呼吸孔叫「气」',
    desc: '棋子上下左右紧挨的空交叉点叫<strong>「气」</strong>。白棋现在只剩下方 1 口气（绿点），试着点一下<strong>金圈位置</strong>堵死它，把它吃掉！',
    tip: '实战中只剩 1 口气的棋会自动闪红圈提醒（叫吃），记得赶紧救自己的子，或顺手吃掉对方！',
    interactive: true,
    target: { row: 3, col: 2 },
    successText: '漂亮！白棋最后一口气被堵死，整颗白子立刻被提走吃掉了！',
    wrongText: '点在中间带虚线金圈的交叉点上试试，就能堵死白棋最后一口气哦。',
    stones: [
      { row: 2, col: 2, color: -1, atari: true },
      { row: 1, col: 2, color: 1 },
      { row: 2, col: 1, color: 1 },
      { row: 2, col: 3, color: 1 },
    ],
    solvedStones: [
      { row: 1, col: 2, color: 1 },
      { row: 2, col: 1, color: 1 },
      { row: 2, col: 3, color: 1 },
      { row: 3, col: 2, color: 1, last: true },
    ],
    liberties: [{ row: 3, col: 2 }],
  },
  {
    id: 'two-eyes',
    tab: '2.两眼做活',
    title: '做出「两只真眼」就死不了',
    desc: '棋子连成一片后，只要内部隔出<strong>两个独立的空眼</strong>，对手永远没法同时填满两只眼（不能自杀），这块棋就彻底活了！点<strong>金圈位置</strong>把大空隔成两只眼试试。',
    tip: '新手最容易犯的错就是把自己的眼填死！留出两个分开的小空点，这块棋就稳如泰山。',
    interactive: true,
    target: { row: 2, col: 2 },
    successText: '太棒了！现在左右各有一只独立真眼（绿点），白棋永远吃不掉这块黑棋！',
    wrongText: '点在正中央的虚线金圈上，把长条空地一分为二变成两只眼！',
    stones: [
      { row: 1, col: 0, color: 1 }, { row: 1, col: 1, color: 1 }, { row: 1, col: 2, color: 1 }, { row: 1, col: 3, color: 1 }, { row: 1, col: 4, color: 1 },
      { row: 2, col: 0, color: 1 }, { row: 2, col: 4, color: 1 },
      { row: 3, col: 0, color: 1 }, { row: 3, col: 1, color: 1 }, { row: 3, col: 2, color: 1 }, { row: 3, col: 3, color: 1 }, { row: 3, col: 4, color: 1 },
    ],
    solvedStones: [
      { row: 1, col: 0, color: 1 }, { row: 1, col: 1, color: 1 }, { row: 1, col: 2, color: 1 }, { row: 1, col: 3, color: 1 }, { row: 1, col: 4, color: 1 },
      { row: 2, col: 0, color: 1 }, { row: 2, col: 2, color: 1, last: true }, { row: 2, col: 4, color: 1 },
      { row: 3, col: 0, color: 1 }, { row: 3, col: 1, color: 1 }, { row: 3, col: 2, color: 1 }, { row: 3, col: 3, color: 1 }, { row: 3, col: 4, color: 1 },
    ],
    solvedEyes: [{ row: 2, col: 1 }, { row: 2, col: 3 }],
  },
  {
    id: 'territory',
    tab: '3.围地算赢',
    title: '围棋比的是谁「地盘」更大',
    desc: '不用把对方吃光！终局时<strong>你的棋子 + 围住的空点</strong>比对手多就赢。实战点底栏<strong>「形势」</strong>，黑白小方块会直接标出谁的地盘大。',
    tip: '黑棋先走占一点优势，所以终局要给白棋贴目（9路贴 5 目半），系统会自动算好不用自己背。',
    interactive: false,
    stones: [
      { row: 0, col: 2, color: 1 }, { row: 1, col: 2, color: 1 }, { row: 2, col: 2, color: 1 }, { row: 3, col: 2, color: 1 }, { row: 4, col: 2, color: 1 },
      { row: 2, col: 3, color: -1 }, { row: 3, col: 3, color: -1 }, { row: 4, col: 3, color: -1 },
    ],
    territory: [
      { row: 0, col: 0, color: 1 }, { row: 0, col: 1, color: 1 }, { row: 1, col: 0, color: 1 }, { row: 1, col: 1, color: 1 },
      { row: 2, col: 0, color: 1 }, { row: 2, col: 1, color: 1 }, { row: 3, col: 0, color: 1 }, { row: 3, col: 1, color: 1 },
      { row: 4, col: 0, color: 1 }, { row: 4, col: 1, color: 1 },
      { row: 0, col: 3, color: -1 }, { row: 0, col: 4, color: -1 }, { row: 1, col: 3, color: -1 }, { row: 1, col: 4, color: -1 },
      { row: 2, col: 4, color: -1 }, { row: 3, col: 4, color: -1 }, { row: 4, col: 4, color: -1 },
    ],
  },
  {
    id: 'opening',
    tab: '4.开局口诀',
    title: '金角、银边、草肚皮',
    desc: '角落两面靠墙，<strong>用最少棋子就能围出大片地盘</strong>！开局优先占角落星位（点一下右上角的金圈试试），其次守边，最后再往中间发展。',
    tip: '新手起步秘诀：先玩 9 路盘 + 入门 AI，打开顶栏「参谋:开」，跟着金圈走两盘马上就开窍！',
    interactive: true,
    target: { row: 1, col: 3 },
    successText: '完美占角！另外牢记两不走：不能「自杀」（落下去没气且吃不到子），也不能「打劫」立刻提回同一颗子。',
    wrongText: '点在右上角带金圈的星位交叉点上试试！',
    stones: [
      { row: 1, col: 1, color: 1 },
      { row: 3, col: 3, color: -1 },
    ],
    solvedStones: [
      { row: 1, col: 1, color: 1 },
      { row: 3, col: 3, color: -1 },
      { row: 1, col: 3, color: 1, last: true },
    ],
  },
]);

export function renderTutorialMiniBoardSvg(lesson, solved = false) {
  const pad = 16;
  const step = 22;
  const parts = [];

  parts.push(`<defs>
    <radialGradient id="tut-sb" cx="35%" cy="30%" r="68%">
      <stop offset="0%" stop-color="#5c606b"/>
      <stop offset="40%" stop-color="#212228"/>
      <stop offset="100%" stop-color="#09090d"/>
    </radialGradient>
    <radialGradient id="tut-sw" cx="33%" cy="28%" r="70%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="58%" stop-color="#f0e9d7"/>
      <stop offset="100%" stop-color="#c7bca3"/>
    </radialGradient>
  </defs>`);

  // 5x5 grid
  for (let i = 0; i < 5; i += 1) {
    const p = pad + i * step;
    parts.push(`<line x1="${pad}" y1="${p}" x2="${pad + 4 * step}" y2="${p}" stroke="var(--go-board-grid)" stroke-width="1"/>`);
    parts.push(`<line x1="${p}" y1="${pad}" x2="${p}" y2="${pad + 4 * step}" stroke="var(--go-board-grid)" stroke-width="1"/>`);
  }

  // Optional territory squares (lesson 3)
  if (lesson.territory) {
    for (const t of lesson.territory) {
      const cx = pad + t.col * step;
      const cy = pad + t.row * step;
      const fill = t.color === 1 ? 'rgba(18,18,22,0.52)' : 'rgba(255,250,238,0.78)';
      const stroke = t.color === 1 ? 'rgba(235,208,140,0.5)' : 'rgba(70,52,24,0.4)';
      parts.push(`<rect x="${cx - 4.5}" y="${cy - 4.5}" width="9" height="9" rx="1.6" fill="${fill}" stroke="${stroke}" stroke-width="0.7"/>`);
    }
  }

  // Stones
  const stones = solved && lesson.solvedStones ? lesson.solvedStones : lesson.stones;
  for (const s of stones) {
    const cx = pad + s.col * step;
    const cy = pad + s.row * step;
    const isB = s.color === 1;
    parts.push(`<circle cx="${cx + 1}" cy="${cy + 1.3}" r="8.4" fill="rgba(18,10,2,0.34)"/>`);
    parts.push(`<circle cx="${cx}" cy="${cy}" r="8.4" fill="url(#${isB ? 'tut-sb' : 'tut-sw'})" stroke="${isB ? 'rgba(255,255,255,0.14)' : 'rgba(92,72,44,0.38)'}" stroke-width="0.7"/>`);
    if (s.atari && !solved) {
      parts.push(`<circle cx="${cx}" cy="${cy}" r="9.8" fill="none" stroke="#e55353" stroke-width="1.8" stroke-dasharray="3 2"/>`);
    }
    if (s.last) {
      parts.push(`<circle cx="${cx}" cy="${cy}" r="3.2" fill="none" stroke="#ebd08c" stroke-width="1.6"/>`);
    }
  }

  // Liberties / Eyes / Interactive target ring
  if (!solved && lesson.liberties) {
    for (const lb of lesson.liberties) {
      parts.push(`<circle cx="${pad + lb.col * step}" cy="${pad + lb.row * step}" r="4" fill="#4ade80" opacity="0.92"/>`);
    }
  }
  if (solved && lesson.solvedEyes) {
    for (const eye of lesson.solvedEyes) {
      parts.push(`<circle cx="${pad + eye.col * step}" cy="${pad + eye.row * step}" r="4.5" fill="#4ade80"/>`);
    }
  }
  if (!solved && lesson.interactive && lesson.target) {
    const tx = pad + lesson.target.col * step;
    const ty = pad + lesson.target.row * step;
    parts.push(`<circle cx="${tx}" cy="${ty}" r="8.6" fill="rgba(235,208,140,0.28)" stroke="#ebd08c" stroke-width="1.9" stroke-dasharray="3.2 2"/>`);
  }

  return `<svg class="spa-go-tut-svg" data-role="go-tut-svg" viewBox="0 0 120 120" width="116" height="116">${parts.join('')}</svg>`;
}

export function clientPointToTutCell(svgEl, clientX, clientY) {
  if (!svgEl || typeof svgEl.getBoundingClientRect !== 'function') return null;
  const rect = svgEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const x = ((clientX - rect.left) / rect.width) * 120;
  const y = ((clientY - rect.top) / rect.height) * 120;
  const col = Math.round((x - 16) / 22);
  const row = Math.round((y - 16) / 22);
  if (row < 0 || row >= 5 || col < 0 || col >= 5) return null;
  return { row, col };
}
