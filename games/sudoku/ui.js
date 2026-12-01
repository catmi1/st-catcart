/**
 * Sudoku presentation layer. Pure string rendering only: the controller owns
 * selection, timers, persistence, sounds and lifecycle.
 *
 * Designed in CatCart's G3 black-gold-crimson & DMG classic-grey cartridge
 * language: uniform base cells (zero visual clutter), crisp 3x3 dividers,
 * unmistakable row/col/box crosshair, gold same-number lock and 5x2 thumb pad.
 * All selectors in styles/sudoku.css live under .spa-sd.
 */

const query = new URL(import.meta.url).search;
const { iconSvg } = await import(
  new URL(`../../shell/icons.js${query}`, import.meta.url).href
);
const {
  DIFFICULTIES,
  DIFFICULTY_IDS,
  MAX_ELAPSED_MS,
  findConflicts,
  remainingForDigit,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);

const NOTE_DIGITS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9]);

const PENCIL_ICON = `
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <path d="m4.2 19.8 4.9-1.1L19.5 8.3a2.6 2.6 0 0 0-3.7-3.7L5.4 15l-1.2 4.8Z"/>
    <path d="m13.9 6.5 3.6 3.6M4.2 19.8l4.9-1.1"/>
  </svg>
`;

const ERASER_ICON = `
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <path d="m5.2 14.4 7.6-9.1a2 2 0 0 1 2.8-.2l3.5 3a2 2 0 0 1 .2 2.8l-6 7.2"/>
    <path d="M5.2 14.4 9.7 20H20M8.2 11.8l6.7 5.7"/>
  </svg>
`;

export function formatElapsed(ms) {
  const totalSeconds = Math.max(0, Math.floor(Number(ms) / 1000) || 0);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

export function formatBest(seconds) {
  if (!Number.isInteger(seconds) || seconds < 0) return '--';
  return formatElapsed(Math.min(seconds * 1000, MAX_ELAPSED_MS));
}

function conflictSetFor(state, options) {
  if (Array.isArray(options.conflicts)) return new Set(options.conflicts);
  return new Set(findConflicts(state.board));
}

function isPeerOf(selectedIndex, index) {
  if (selectedIndex === null || selectedIndex === index) return false;
  const selectedRow = Math.floor(selectedIndex / 9);
  const selectedCol = selectedIndex % 9;
  const row = Math.floor(index / 9);
  const col = index % 9;
  return (
    selectedRow === row ||
    selectedCol === col ||
    (Math.floor(selectedRow / 3) === Math.floor(row / 3) &&
      Math.floor(selectedCol / 3) === Math.floor(col / 3))
  );
}

export function cellClass(state, index, options = {}) {
  const selectedIndex = Number.isInteger(options.selectedIndex)
    ? options.selectedIndex
    : state.selectedIndex;
  const conflicts = conflictSetFor(state, options);
  const value = state.board[index] || 0;
  const selectedValue = Number.isInteger(selectedIndex) ? state.board[selectedIndex] || 0 : 0;
  const classes = ['spa-sd-cell'];

  if (state.givens[index] !== 0) classes.push('is-given');
  else if (value !== 0) classes.push('is-user');
  else classes.push('is-empty');
  if (index === selectedIndex) classes.push('is-selected');
  else if (isPeerOf(selectedIndex, index)) classes.push('is-peer');
  if (selectedValue !== 0 && value === selectedValue && index !== selectedIndex) {
    classes.push('is-same-number');
  }
  if (conflicts.has(index)) classes.push('is-conflict');
  return classes.join(' ');
}

export function cellAriaLabel(state, index) {
  const row = Math.floor(index / 9) + 1;
  const col = (index % 9) + 1;
  const value = state.board[index];
  const givens = state.givens[index] !== 0;
  if (value !== 0) return `第 ${row} 行第 ${col} 列，${givens ? '题面' : '已填'} ${value}${givens ? '' : '，可修改'}`;
  const notes = state.notes[index] || [];
  if (notes.length > 0) return `第 ${row} 行第 ${col} 列，空格，笔记 ${notes.join(' ')}`;
  return `第 ${row} 行第 ${col} 列，空格`;
}

function renderNotes(notes, matchDigits = []) {
  const matchSet = Array.isArray(matchDigits)
    ? new Set(matchDigits)
    : matchDigits
      ? new Set([matchDigits])
      : new Set();
  return `<span class="spa-sd-notes" aria-hidden="true">${NOTE_DIGITS.map((digit) => {
    const on = notes.includes(digit);
    const match = on && matchSet.has(digit);
    return `<span class="spa-sd-note${on ? ' is-on' : ''}${match ? ' is-match' : ''}" data-note-digit="${digit}">${on ? digit : ''}</span>`;
  }).join('')}</span>`;
}

export function renderCell(state, index, options = {}) {
  const value = state.board[index] || 0;
  const selectedIndex = Number.isInteger(options.selectedIndex)
    ? options.selectedIndex
    : state.selectedIndex;
  const selectedValue = Number.isInteger(selectedIndex) ? state.board[selectedIndex] || 0 : 0;
  const selectedNotes = Number.isInteger(selectedIndex) ? state.notes[selectedIndex] || [] : [];
  const matchDigits = selectedValue !== 0 ? [selectedValue] : selectedNotes;
  const showEmptyNotesGrid =
    value === 0 &&
    state.noteMode &&
    selectedIndex === index &&
    (state.notes[index] || []).length === 0;
  const notes = state.notes[index] || [];
  let content = '';
  if (value !== 0) {
    content = `<span class="spa-sd-value">${value}</span>`;
  } else if (notes.length > 0 || showEmptyNotesGrid) {
    content = renderNotes(notes, index === selectedIndex ? [] : matchDigits);
  }
  return `<button type="button" class="${cellClass(state, index, options)}" data-cell="${index}" data-value="${value}" data-given="${state.givens[index] !== 0 ? '1' : '0'}" data-notes="${notes.join(' ')}" role="gridcell" aria-label="${cellAriaLabel(state, index)}">${content}</button>`;
}

export function renderBoard(state, options = {}) {
  const conflicts = findConflicts(state.board);
  const cells = state.board
    .map((_, index) => renderCell(state, index, { ...options, conflicts }))
    .join('');
  return `<div class="spa-sd-board" data-role="board" role="grid" aria-label="数独棋盘">${cells}</div>`;
}

export function renderDifficultyPills(state, options = {}) {
  const armedDifficulty = options.difficultyArmed || null;
  return `
    <div class="spa-sd-difficulties" role="group" aria-label="难度">
      ${DIFFICULTY_IDS.map((id) => {
        const preset = DIFFICULTIES[id];
        const active = state.difficulty === id;
        const armed = armedDifficulty === id;
        return `<button type="button" class="spa-sd-diff${active ? ' is-active' : ''}${armed ? ' is-armed' : ''}" data-act="difficulty" data-difficulty="${id}" aria-pressed="${active ? 'true' : 'false'}" aria-label="${preset.name}难度，${preset.label}">${armed ? '再点确认' : preset.name}</button>`;
      }).join('')}
    </div>
  `;
}

export function renderHud(state) {
  const best = state.bestTimes?.[state.difficulty];
  return `
    <div class="spa-sd-stats" aria-label="数独状态">
      <div class="spa-sd-stat">
        <span class="spa-sd-stat-label">用时</span>
        <span class="spa-sd-stat-value" data-role="elapsed">${formatElapsed(state.elapsedMs)}</span>
      </div>
      <div class="spa-sd-stat">
        <span class="spa-sd-stat-label">最佳</span>
        <span class="spa-sd-stat-value" data-role="best">${formatBest(best)}</span>
      </div>
      <div class="spa-sd-stat">
        <span class="spa-sd-stat-label">提示</span>
        <span class="spa-sd-stat-value" data-role="hints">${state.hints}</span>
      </div>
      <div class="spa-sd-stat">
        <span class="spa-sd-stat-label">失误</span>
        <span class="spa-sd-stat-value" data-role="mistakes">${state.mistakes}</span>
      </div>
    </div>
  `;
}

export function renderActions(state, options = {}) {
  const resetArmed = Boolean(options.resetArmed);
  const canUndo = state.undoStack.length > 0;
  const canEdit = state.status === 'playing';
  return `
    <div class="spa-sd-actions" role="group" aria-label="数独操作">
      <button type="button" class="spa-btn spa-btn-sm spa-sd-action" data-act="undo" ${canUndo ? '' : 'disabled'} aria-label="撤回一步">${iconSvg('undo', { size: 13, strokeWidth: 2.1 })}<span>撤回${canUndo ? ` (${state.undoStack.length})` : ''}</span></button>
      <button type="button" class="spa-btn spa-btn-sm spa-sd-action spa-sd-note-btn${state.noteMode ? ' is-active' : ''}" data-act="note" aria-pressed="${state.noteMode ? 'true' : 'false'}" aria-label="${state.noteMode ? '笔记中，点击回到正常填写' : '开启笔记模式'}" ${canEdit ? '' : 'disabled'}>${PENCIL_ICON}<span>${state.noteMode ? '笔记中' : '笔记'}</span></button>
      <button type="button" class="spa-btn spa-btn-sm spa-sd-action" data-act="hint" ${canEdit ? '' : 'disabled'} aria-label="智能提示">${iconSvg('sparkle', { size: 13, strokeWidth: 2.1 })}<span>提示</span></button>
      <button type="button" class="spa-btn spa-btn-sm spa-sd-action${resetArmed ? ' is-armed' : ''}" data-act="new" aria-label="开始新局">${resetArmed ? '<span>再点确认</span>' : `${iconSvg('newGame', { size: 13, strokeWidth: 2.1 })}<span>新局</span>`}</button>
    </div>
  `;
}

export function renderNumberPad(state) {
  const canPlay = state.status === 'playing';
  const selectedDigit = Number.isInteger(state.selectedIndex)
    ? state.board[state.selectedIndex] || 0
    : 0;
  const digitKeys = NOTE_DIGITS.map((digit) => {
    const remaining = remainingForDigit(state.board, digit);
    const complete = remaining <= 0;
    const disabled = !canPlay || complete;
    const isCurrent = selectedDigit === digit && !complete;
    return `<button type="button" class="spa-sd-key${complete ? ' is-complete' : ''}${isCurrent ? ' is-current' : ''}" data-act="digit" data-digit="${digit}" ${disabled ? 'disabled' : ''} aria-label="数字 ${digit}，还剩 ${remaining} 个未填" aria-disabled="${disabled ? 'true' : 'false'}"><span class="spa-sd-key-digit">${digit}</span><span class="spa-sd-key-left">${remaining}</span></button>`;
  }).join('');
  const eraseKey = `<button type="button" class="spa-sd-key spa-sd-key-erase" data-act="erase" ${canPlay ? '' : 'disabled'} aria-label="擦除当前格">${ERASER_ICON}<span>擦除</span></button>`;
  return `
    <div class="spa-sd-keys" role="group" aria-label="数字键盘">
      ${digitKeys}
      ${eraseKey}
    </div>
  `;
}

export function renderBanner(state) {
  if (state.status !== 'won') return '';
  const preset = DIFFICULTIES[state.difficulty] || DIFFICULTIES.easy;
  const best = state.bestTimes?.[state.difficulty];
  return `
    <div class="spa-sd-banner" data-role="banner" role="status" aria-live="polite">
      <div class="spa-sd-banner-main">${iconSvg('trophy', { size: 17, strokeWidth: 2 })}<strong>${preset.name}难度完成！</strong></div>
      <div class="spa-sd-banner-sub">用时 ${formatElapsed(state.elapsedMs)} · 提示 ${state.hints} 次${Number.isInteger(best) ? ` · 最佳 ${formatBest(best)}` : ''}</div>
      <button type="button" class="spa-btn spa-btn-primary spa-btn-sm spa-sd-banner-btn" data-act="overlay-new">${iconSvg('newGame', { size: 14, strokeWidth: 2 })}<span>再来一局</span></button>
    </div>
  `;
}

export function renderMarkup(state, options = {}) {
  const { resetArmed = false, difficultyArmed = null } = options;
  return `
    <div class="spa-sd" data-note-mode="${state.noteMode ? 'on' : 'off'}" data-status="${state.status}">
      <div class="spa-sd-top">
        ${renderDifficultyPills(state, { difficultyArmed })}
        ${renderHud(state)}
        ${renderBanner(state)}
      </div>
      <div class="spa-sd-stage">
        ${renderBoard(state)}
      </div>
      <div class="spa-sd-controls">
        ${renderActions(state, { resetArmed })}
        ${renderNumberPad(state)}
      </div>
      <div class="spa-sd-tip">点格选中高亮十字与九宫 · 同数亮金提示 · N 笔记 · Z 撤回 · 方向键移动</div>
    </div>
  `;
}

export const SUDOKU_NOTE_DIGITS = NOTE_DIGITS;
export const SUDOKU_PENCIL_ICON = PENCIL_ICON;
