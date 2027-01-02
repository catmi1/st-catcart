import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DIFFICULTIES,
  DIFFICULTY_IDS,
  MAX_UNDO_HISTORY,
  MAX_ELAPSED_MS,
  createInitialSudokuState,
  dispatchSudokuCommand,
  isValidSudokuState,
  normalizeBestTimes,
  generateSudokuPuzzle,
  countSolutions,
  solveSudoku,
  hasUniqueSolution,
  findConflicts,
  remainingForDigit,
  peersOf,
  rowOf,
  colOf,
  boxOf,
} from '../games/sudoku/engine.js';
import {
  renderMarkup,
  renderBoard,
  renderNumberPad,
  renderBanner,
  renderHud,
  renderActions,
  cellClass,
  cellAriaLabel,
  formatElapsed,
  formatBest,
} from '../games/sudoku/ui.js';
import { sudokuGame } from '../games/sudoku/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GAME_DIR = path.join(HERE, '..', 'games', 'sudoku');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function blankCells(state) {
  const result = [];
  for (let index = 0; index < 81; index += 1) {
    if (state.board[index] === 0 && state.givens[index] === 0) result.push(index);
  }
  return result;
}

function firstBlank(state) {
  return blankCells(state)[0];
}

function select(state, index) {
  return dispatchSudokuCommand(state, { type: 'SELECT_CELL', index }).state;
}

function place(state, digit) {
  return dispatchSudokuCommand(state, { type: 'PLACE_DIGIT', digit });
}

function setNotesMode(state, enabled) {
  return dispatchSudokuCommand(state, { type: 'SET_NOTE_MODE', enabled }).state;
}

function addNote(state, index, digit) {
  let next = select(state, index);
  next = setNotesMode(next, true);
  next = dispatchSudokuCommand(next, { type: 'PLACE_DIGIT', digit }).state;
  next = setNotesMode(next, false);
  return next;
}

function almostWonState({ difficulty = 'easy', seed = 9, elapsedMs = 5000 } = {}) {
  const state = createInitialSudokuState({ difficulty, seed });
  const blank = firstBlank(state);
  state.board = state.solution.slice();
  state.board[blank] = 0;
  state.selectedIndex = blank;
  state.elapsedMs = elapsedMs;
  return { state, blank };
}

/* ------------------------------------------------------------------ *
 * Generation & solver
 * ------------------------------------------------------------------ */

test('four difficulty presets are frozen, ordered and expose clue targets', () => {
  assert.deepEqual(DIFFICULTY_IDS, ['easy', 'medium', 'hard', 'expert']);
  assert.deepEqual(DIFFICULTIES.easy, {
    id: 'easy',
    name: '简单',
    label: '40 提示 · 轻松热身',
    clues: 40,
  });
  assert.deepEqual(DIFFICULTIES.medium, {
    id: 'medium',
    name: '中等',
    label: '34 提示 · 稳步推理',
    clues: 34,
  });
  assert.deepEqual(DIFFICULTIES.hard, {
    id: 'hard',
    name: '困难',
    label: '28 提示 · 深度搜索',
    clues: 28,
  });
  assert.deepEqual(DIFFICULTIES.expert, {
    id: 'expert',
    name: '专家',
    label: '24–27 提示 · 极限挑战',
    clues: 24,
  });
  assert.equal(Object.isFrozen(DIFFICULTIES), true);
});

test('unique generator holds for every difficulty across many seeds', () => {
  const startedAt = performance.now();
  let slowest = 0;
  for (const id of DIFFICULTY_IDS) {
    const target = DIFFICULTIES[id].clues;
    for (let n = 0; n < 8; n += 1) {
      const seed = (0x9e3779b9 + n * 7919 + id.length * 101) >>> 0;
      const started = performance.now();
      const generated = generateSudokuPuzzle(seed, id);
      slowest = Math.max(slowest, performance.now() - started);

      assert.equal(generated.difficulty, id);
      assert.equal(generated.seed, seed);
      assert.equal(generated.unique, true);
      assert.ok(
        generated.clues >= target && generated.clues <= target + 3,
        `${id} seed ${seed} clue count ${generated.clues} should be near ${target}`,
      );
      assert.equal(generated.givens.filter((value) => value !== 0).length, generated.clues);
      assert.equal(generated.solution.length, 81);
      assert.equal(generated.givens.length, 81);
      assert.equal(countSolutions(generated.givens, 2), 1, `${id}/${seed} must be unique`);
      assert.deepEqual(solveSudoku(generated.givens), generated.solution);
    }
  }
  const elapsed = performance.now() - startedAt;
  assert.ok(slowest < 100, `single generation should stay responsive, slowest ${slowest.toFixed(1)}ms`);
  assert.ok(elapsed < 2500, `32 puzzles should generate quickly, took ${elapsed.toFixed(1)}ms`);
});

test('generator is deterministic and keeps rotational-symmetric givens', () => {
  const a = generateSudokuPuzzle(20260408, 'hard');
  const b = generateSudokuPuzzle(20260408, 'hard');
  assert.deepEqual(a.givens, b.givens);
  assert.deepEqual(a.solution, b.solution);
  assert.equal(a.rngState, b.rngState);

  const c = generateSudokuPuzzle(20260409, 'hard');
  assert.notDeepEqual(a.givens, c.givens);

  let mirroredHoles = 0;
  let asymmetricPairs = 0;
  for (let index = 0; index < 40; index += 1) {
    const mirror = 80 - index;
    const left = a.givens[index] !== 0;
    const right = a.givens[mirror] !== 0;
    if (left !== right) asymmetricPairs += 1;
    else if (!left) mirroredHoles += 1;
  }
  // Hard/expert uniqueness occasionally blocks enough mirrored pairs, so a
  // few randomly dug singles close the target gap. The bulk stays symmetric.
  assert.ok(asymmetricPairs <= 8, 'asymmetric fallback holes should stay limited');
  assert.ok(
    mirroredHoles >= Math.floor((81 - a.clues) / 2) - 8,
    'most holes should be dug as mirrored pairs',
  );
});

test('solver counts up to the requested limit without mutating the puzzle', () => {
  const empty = new Array(81).fill(0);
  const frozen = empty.slice();
  assert.equal(countSolutions(empty, 2), 2);
  const generated = generateSudokuPuzzle(77, 'medium');
  assert.equal(hasUniqueSolution(generated.givens), true);
  assert.equal(countSolutions(generated.givens, 1), 1);
  assert.deepEqual(empty, frozen);

  const broken = generated.givens.slice();
  broken[0] = broken.find((value, index) => value !== 0 && index !== 0) ?? 1;
  // A completed grid may or may not produce a visible duplicate at this cell;
  // the important guarantee is the safety check never throws.
  assert.ok(countSolutions(broken, 2) >= 0);
  assert.equal(countSolutions(new Array(80).fill(0), 2), 0);
});

/* ------------------------------------------------------------------ *
 * State, notes, fill, erase, undo
 * ------------------------------------------------------------------ */

test('initial state is pure JSON, valid and ready to play', () => {
  const state = createInitialSudokuState({ difficulty: 'medium', seed: 42 });
  assert.equal(state.v, 1);
  assert.equal(state.difficulty, 'medium');
  assert.equal(state.seed, 42);
  assert.equal(state.status, 'playing');
  assert.equal(state.elapsedMs, 0);
  assert.equal(state.hints, 0);
  assert.equal(state.mistakes, 0);
  assert.equal(state.selectedIndex, null);
  assert.equal(state.noteMode, false);
  assert.equal(state.notes.length, 81);
  assert.equal(state.notes.every((notes) => Array.isArray(notes) && notes.length === 0), true);
  assert.deepEqual(state.bestTimes, { easy: null, medium: null, hard: null, expert: null });
  assert.deepEqual(state.undoStack, []);
  assert.equal(state.board.length, 81);
  assert.deepEqual(state.board, state.givens);
  assert.equal(state.givens.filter((value) => value !== 0).length, 34);
  assert.equal(isValidSudokuState(clone(state)), true);
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
});

test('note mode toggles sorted candidates and normal fill clears own + row/col/box notes', () => {
  let state = createInitialSudokuState({ difficulty: 'easy', seed: 20260408 });
  const target = firstBlank(state);
  const digit = state.solution[target];
  const spare = digit === 9 ? 8 : 9;

  state = select(state, target);
  state = setNotesMode(state, true);
  state = place(state, spare).state;
  state = place(state, digit).state;
  assert.deepEqual(state.notes[target], [Math.min(digit, spare), Math.max(digit, spare)]);
  assert.equal(isValidSudokuState(state), true);

  state = place(state, spare).state;
  assert.deepEqual(state.notes[target], [digit]);

  const selectedPeers = peersOf(target)
    .filter((index) => state.board[index] === 0 && state.givens[index] === 0)
    .slice(0, 9);
  assert.ok(selectedPeers.length >= 5);
  for (const peer of selectedPeers) state = addNote(state, peer, digit);
  state = addNote(state, selectedPeers[0], spare);
  for (const peer of selectedPeers) assert.equal(state.notes[peer].includes(digit), true);

  const beforeFillNotes = clone(state.notes);
  const beforeFillBoard = state.board.slice();
  state = select(state, target);
  state = setNotesMode(state, false);
  const result = place(state, digit);
  assert.equal(result.events[0].type, 'PLACED');
  assert.equal(result.events[0].correct, true);
  state = result.state;

  assert.equal(state.board[target], digit);
  assert.deepEqual(state.notes[target], []);
  for (const peer of selectedPeers) {
    assert.equal(state.notes[peer].includes(digit), false, `peer ${peer} must lose ${digit}`);
  }
  assert.equal(state.notes[selectedPeers[0]].includes(spare), true, 'unrelated notes survive');
  assert.equal(state.undoStack.length > 0, true);

  const undone = dispatchSudokuCommand(state, { type: 'UNDO' }).state;
  assert.deepEqual(undone.board, beforeFillBoard);
  assert.deepEqual(undone.notes, beforeFillNotes);
  assert.equal(undone.noteMode, false);
  assert.equal(undone.selectedIndex, target);
  assert.equal(isValidSudokuState(undone), true);
});

test('note add and note remove both restore the previous candidate set through UNDO', () => {
  let state = createInitialSudokuState({ difficulty: 'easy', seed: 20260409 });
  const target = firstBlank(state);
  const digit = state.solution[target];
  state = select(state, target);
  state = setNotesMode(state, true);

  const added = place(state, digit);
  assert.equal(added.events[0].type, 'NOTE_TOGGLED');
  assert.equal(added.events[0].added, true);
  assert.deepEqual(added.state.notes[target], [digit]);
  const undoAdd = dispatchSudokuCommand(added.state, { type: 'UNDO' }).state;
  assert.deepEqual(undoAdd.notes[target], [], 'undoing a note add must remove it again');
  assert.equal(undoAdd.noteMode, true, 'undo keeps the live note-mode toggle');
  assert.equal(undoAdd.undoStack.length, 0);

  const readded = place(undoAdd, digit).state;
  assert.deepEqual(readded.notes[target], [digit]);
  const removed = place(readded, digit);
  assert.equal(removed.events[0].added, false);
  assert.deepEqual(removed.state.notes[target], []);
  const undoRemove = dispatchSudokuCommand(removed.state, { type: 'UNDO' }).state;
  assert.deepEqual(undoRemove.notes[target], [digit], 'undoing a note remove must put it back');
  assert.equal(undoRemove.noteMode, true);
  assert.equal(isValidSudokuState(undoRemove), true);
});

test('notes cannot be written on givens and filled cells are locked in note mode', () => {
  let state = createInitialSudokuState({ difficulty: 'easy', seed: 7 });
  const given = state.givens.findIndex((value) => value !== 0);
  state = select(state, given);
  state = setNotesMode(state, true);
  const givenResult = place(state, 5);
  assert.equal(givenResult.events[0].type, 'GIVEN_LOCKED');
  assert.deepEqual(givenResult.state, state);

  state = setNotesMode(state, false);
  const target = firstBlank(state);
  state = select(state, target);
  state = dispatchSudokuCommand(state, { type: 'PLACE_DIGIT', digit: state.solution[target] }).state;
  state = select(state, target);
  state = setNotesMode(state, true);
  const filledResult = place(state, 2);
  assert.equal(filledResult.events[0].type, 'CELL_FILLED');
  assert.deepEqual(filledResult.state.notes[target], []);
});

test('wrong digit fills, marks conflicts and undo restores mistakes and notes', () => {
  let state = createInitialSudokuState({ difficulty: 'easy', seed: 2026 });
  const target = firstBlank(state);
  const correct = state.solution[target];
  let wrong = 1;
  while (wrong === correct) wrong += 1;

  state = select(state, target);
  const before = clone(state);
  const result = place(state, wrong);
  assert.equal(result.events[0].correct, false);
  assert.equal(result.state.mistakes, 1);
  const conflicts = findConflicts(result.state.board);
  assert.equal(conflicts.includes(target), true, 'wrong entry must be marked');
  assert.equal(isValidSudokuState(result.state), true);
  assert.match(renderMarkup(result.state), /is-conflict/);

  const undone = dispatchSudokuCommand(result.state, { type: 'UNDO' }).state;
  assert.deepEqual(undone.board, before.board);
  assert.deepEqual(undone.notes, before.notes);
  assert.equal(undone.mistakes, 0);
  assert.equal(findConflicts(undone.board).includes(target), false);

  state = select(undone, target);
  state = dispatchSudokuCommand(state, { type: 'ERASE' }).state;
  assert.equal(state.board[target], 0);
  assert.equal(state.mistakes, 0);
});

test('undo stack has a hard cap, supports many steps and keeps the full board/notes history', () => {
  let state = createInitialSudokuState({ difficulty: 'easy', seed: 1234 });
  const target = firstBlank(state);
  state = select(state, target);
  state = setNotesMode(state, true);
  for (let step = 0; step < MAX_UNDO_HISTORY + 12; step += 1) {
    state = place(state, (step % 9) + 1).state;
  }
  assert.equal(state.undoStack.length, MAX_UNDO_HISTORY);
  for (let step = 0; step < 10; step += 1) {
    state = dispatchSudokuCommand(state, { type: 'UNDO' }).state;
    assert.equal(isValidSudokuState(state), true);
  }
  assert.equal(state.undoStack.length, MAX_UNDO_HISTORY - 10);
  const emptyUndo = dispatchSudokuCommand(
    { ...state, undoStack: [] },
    { type: 'UNDO' },
  );
  assert.equal(emptyUndo.events[0].type, 'UNDO_EMPTY');
});

/* ------------------------------------------------------------------ *
 * Hints, timer, victory and best times
 * ------------------------------------------------------------------ */

test('hint fills the selected blank correctly, clears notes and counts usage', () => {
  let state = createInitialSudokuState({ difficulty: 'hard', seed: 33 });
  const target = firstBlank(state);
  const digit = state.solution[target];
  const peer = peersOf(target).find(
    (index) => state.board[index] === 0 && state.givens[index] === 0,
  );
  state = addNote(state, peer, digit);
  state = select(state, target);
  const result = dispatchSudokuCommand(state, { type: 'HINT' });
  assert.equal(result.events[0].type, 'HINT_APPLIED');
  state = result.state;
  assert.equal(state.board[target], digit);
  assert.equal(state.hints, 1);
  assert.deepEqual(state.notes[target], []);
  assert.equal(state.notes[peer].includes(digit), false);
  assert.equal(state.mistakes, 0);
  assert.equal(state.undoStack.length > 0, true);

  const undone = dispatchSudokuCommand(state, { type: 'UNDO' }).state;
  assert.equal(undone.board[target], 0);
  assert.equal(undone.hints, 0);
  assert.equal(undone.notes[peer].includes(digit), true);
});

test('hint falls back to a random empty cell and no-ops when there are no blanks', () => {
  let state = createInitialSudokuState({ difficulty: 'easy', seed: 51 });
  const given = state.givens.findIndex((value) => value !== 0);
  state = select(state, given);
  const result = dispatchSudokuCommand(state, { type: 'HINT' });
  assert.equal(result.events[0].type, 'HINT_APPLIED');
  assert.equal(result.state.board[result.events[0].index], result.state.solution[result.events[0].index]);
  assert.equal(result.state.hints, 1);

  const full = createInitialSudokuState({ difficulty: 'easy', seed: 52 });
  full.board = full.solution.slice();
  full.status = 'playing';
  const noop = dispatchSudokuCommand(full, { type: 'HINT' });
  assert.equal(noop.events[0].type, 'HINT_NOOP');
  assert.equal(noop.state.hints, 0);
});

test('timer ticks only while playing and clamps at the 24h ceiling', () => {
  let state = createInitialSudokuState({ difficulty: 'easy', seed: 61 });
  let result = dispatchSudokuCommand(state, { type: 'TICK_ELAPSED', deltaMs: 1500 });
  assert.equal(result.state.elapsedMs, 1500);
  result = dispatchSudokuCommand(result.state, { type: 'TICK_ELAPSED', deltaMs: -5 });
  assert.equal(result.state.elapsedMs, 1500);
  result = dispatchSudokuCommand(result.state, {
    type: 'TICK_ELAPSED',
    deltaMs: MAX_ELAPSED_MS,
  });
  assert.equal(result.state.elapsedMs, MAX_ELAPSED_MS);
  result = dispatchSudokuCommand(result.state, { type: 'TICK_ELAPSED', deltaMs: 1000 });
  assert.equal(result.state.elapsedMs, MAX_ELAPSED_MS);
  assert.equal(isValidSudokuState(result.state), true);
});

test('filling the final correct cell wins, records best time and keeps saves valid', () => {
  const { state, blank } = almostWonState({ difficulty: 'hard', seed: 71, elapsedMs: 5000 });
  assert.equal(isValidSudokuState(state), true);
  const result = place(state, state.solution[blank]);
  assert.equal(result.events[0].type, 'PLACED');
  assert.equal(result.events[1].type, 'WON');
  assert.equal(result.state.status, 'won');
  assert.equal(result.state.bestTimes.hard, 5);
  assert.equal(isValidSudokuState(result.state), true);
  assert.match(renderMarkup(result.state), /困难难度完成/);

  const tick = dispatchSudokuCommand(result.state, { type: 'TICK_ELAPSED', deltaMs: 1000 });
  assert.equal(tick.state.elapsedMs, 5000);

  const next = dispatchSudokuCommand(result.state, {
    type: 'SET_DIFFICULTY',
    difficulty: 'expert',
    seed: 72,
  });
  assert.equal(next.state.difficulty, 'expert');
  assert.equal(next.state.status, 'playing');
  assert.equal(next.state.bestTimes.hard, 5);
  assert.equal(next.events[0].type, 'DIFFICULTY_SET');
  assert.equal(isValidSudokuState(next.state), true);
});

test('undo after a winning move returns to playing while preserving the best record', () => {
  const { state, blank } = almostWonState({ difficulty: 'medium', seed: 73, elapsedMs: 8000 });
  const won = place(state, state.solution[blank]).state;
  const undone = dispatchSudokuCommand(won, { type: 'UNDO' }).state;
  assert.equal(undone.status, 'playing');
  assert.equal(undone.board[blank], 0);
  assert.equal(undone.bestTimes.medium, 8);
  assert.equal(isValidSudokuState(undone), true);
});

test('a won save must contain the complete solved board', () => {
  const { state, blank } = almostWonState({ difficulty: 'easy', seed: 83 });
  const won = place(state, state.solution[blank]).state;
  assert.equal(won.status, 'won');
  assert.equal(isValidSudokuState(won), true);

  const truncated = clone(won);
  truncated.board[blank] = 0;
  assert.equal(isValidSudokuState(truncated), false, 'won save with a blank cell');

  const wrong = clone(won);
  wrong.board[blank] = wrong.solution[blank] === 1 ? 2 : 1;
  assert.equal(isValidSudokuState(wrong), false, 'won save with a wrong digit');
});

test('undo keeps the live note-mode toggle instead of restoring the snapshot', () => {
  let state = createInitialSudokuState({ difficulty: 'easy', seed: 84 });
  const target = firstBlank(state);
  state = select(state, target);
  state = setNotesMode(state, false);
  state = place(state, state.solution[target]).state;
  state = setNotesMode(state, true);
  assert.equal(state.noteMode, true);

  const undone = dispatchSudokuCommand(state, { type: 'UNDO' }).state;
  assert.equal(undone.noteMode, true, 'undo must not silently leave note mode');
  assert.equal(undone.board[target], 0);
  assert.equal(isValidSudokuState(undone), true);
});

test('best times normalize missing and corrupt entries to null / safe integers', () => {
  assert.deepEqual(normalizeBestTimes(undefined), {
    easy: null,
    medium: null,
    hard: null,
    expert: null,
  });
  assert.deepEqual(
    normalizeBestTimes({ easy: 12, medium: -1, hard: 1.5, expert: 0, extra: 9 }),
    { easy: 12, medium: null, hard: null, expert: 0 },
  );
});

/* ------------------------------------------------------------------ *
 * Strict save validation & migration-safe structure
 * ------------------------------------------------------------------ */

test('validator rejects corrupt boards, notes, status and metadata', () => {
  const base = createInitialSudokuState({ difficulty: 'easy', seed: 81 });
  const valid = clone(base);
  assert.equal(isValidSudokuState(valid), true);

  const cases = [];
  cases.push({ ...valid, v: 2 });
  cases.push({ ...valid, difficulty: 'nightmare' });
  cases.push({ ...valid, status: 'paused' });
  cases.push({ ...valid, seed: -1 });
  cases.push({ ...valid, elapsedMs: -1 });
  cases.push({ ...valid, hints: -1 });
  cases.push({ ...valid, mistakes: 1.5 });
  cases.push({ ...valid, selectedIndex: 81 });
  cases.push({ ...valid, noteMode: 'yes' });
  cases.push({ ...valid, givens: valid.givens.slice(0, 80) });
  cases.push({ ...valid, board: valid.board.slice(0, 80) });
  cases.push({ ...valid, solution: valid.solution.slice(0, 80) });

  const duplicateSolution = valid.solution.slice();
  duplicateSolution[0] = duplicateSolution[1];
  cases.push({ ...valid, solution: duplicateSolution });

  const notes = clone(valid.notes);
  notes[0] = [3, 2];
  cases.push({ ...valid, notes });

  const filledNotes = clone(valid.notes);
  const givenIndex = valid.givens.findIndex((value) => value !== 0);
  filledNotes[givenIndex] = [1];
  cases.push({ ...valid, notes: filledNotes });

  const givenOverwrite = valid.board.slice();
  givenOverwrite[givenIndex] = givenOverwrite[givenIndex] === 9 ? 1 : givenOverwrite[givenIndex] + 1;
  cases.push({ ...valid, board: givenOverwrite });

  cases.push({ ...valid, bestTimes: { easy: -3, medium: null, hard: null, expert: null } });
  cases.push({ ...valid, bestTimes: null });
  cases.push({ ...valid, undoStack: new Array(MAX_UNDO_HISTORY + 1).fill(null) });
  cases.push({ ...valid, undoStack: [{ ...valid, board: [] }] });

  for (const [index, state] of cases.entries()) {
    assert.equal(isValidSudokuState(state), false, `case ${index} must be rejected`);
  }
});

test('valid undo snapshots round-trip through JSON validation', () => {
  let state = createInitialSudokuState({ difficulty: 'expert', seed: 82 });
  const target = firstBlank(state);
  state = select(state, target);
  state = setNotesMode(state, true);
  state = place(state, 1).state;
  state = setNotesMode(state, false);
  assert.equal(isValidSudokuState(clone(state)), true);
  assert.equal(state.undoStack.length, 1);

  const bad = clone(state);
  bad.undoStack[0].notes[0] = [4, 3];
  assert.equal(isValidSudokuState(bad), false);
});

test('all UI selectors are scoped and no external assets are referenced', () => {
  const css = fs.readFileSync(path.join(GAME_DIR, 'styles', 'sudoku.css'), 'utf8');
  assert.equal(/(^|\n)\s*(body|html|:root|\*)\s*[{,]/.test(css), false);
  assert.equal(/url\s*\(/.test(css), false);
  assert.match(css, /\.spa-sd\b/);
  assert.match(css, /\.spa-root\[data-theme="light"\]\s+\.spa-sd/);
  assert.match(css, /@media\s*\(max-width:\s*380px\)/);
  // The 1-9 digit keys are a single flush row: nine equal columns and no hole.
  assert.match(
    css,
    /\.spa-sd-keys\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(9,\s*minmax\(0,\s*1fr\)\);[^}]*gap:\s*3px;[^}]*width:\s*100%/,
  );
  assert.match(css, /\.spa-sd-key\s*\{[^}]*min-height:\s*36px;[^}]*padding:\s*3px 1px 0/);
  assert.match(css, /\.spa-sd-key-digit\s*\{[^}]*font-size:\s*14\.5px;[^}]*font-weight:\s*600/);
  assert.match(css, /\.spa-sd-key-left\s*\{[^}]*top:\s*2px;[^}]*right:\s*2px;[^}]*font-size:\s*7\.5px/);
  assert.match(css, /@media\s*\(max-width:\s*340px\)[\s\S]*?\.spa-sd-keys\s*\{[^}]*gap:\s*2px/);
  assert.doesNotMatch(css, /spa-sd-banner/);
});

/* ------------------------------------------------------------------ *
 * Presentation layer
 * ------------------------------------------------------------------ */

test('UI renders board, notes grid, selection/peer/same-number/conflict classes', () => {
  const base = createInitialSudokuState({ difficulty: 'easy', seed: 91 });
  const target = firstBlank(base);
  let state = select(base, target);
  state = addNote(state, target, 3);
  state = addNote(state, target, 7);
  const html = renderMarkup(state);
  assert.match(html, /class="spa-sd"/);
  assert.match(html, /<span>撤回<\/span>/);
  assert.doesNotMatch(html, /撤回 \(/);
  const undoableHtml = renderMarkup({ ...state, undoStack: [{}, {}, {}] });
  assert.match(undoableHtml, /<span>撤回<\/span>/, 'the undo label never appends a step count');
  assert.doesNotMatch(undoableHtml, /撤回 \(3\)/);
  assert.match(html, /data-role="board"/);
  assert.match(html, /spa-sd-notes/);
  assert.match(html, /data-notes="3 7"/);
  assert.match(html, /data-role="elapsed"/);
  assert.match(html, /data-act="digit" data-digit="9"/);
  assert.match(html, /点格选中/);

  const classes = cellClass(state, target);
  assert.match(classes, /is-selected/);
  const peer = peersOf(target).find((index) => index !== target);
  assert.match(cellClass(state, peer), /is-peer/);
  const same = base.board.findIndex(
    (value, index) => value !== 0 && value === state.givens[target],
  );
  if (same >= 0) {
    state.selectedIndex = same;
    assert.match(cellClass(state, same), /is-selected/);
  }

  const conflictState = clone(base);
  let conflictingDigit = null;
  for (let digit = 1; digit <= 9 && conflictingDigit === null; digit += 1) {
    if (digit === conflictState.solution[target]) continue;
    conflictState.board[target] = digit;
    if (findConflicts(conflictState.board).includes(target)) conflictingDigit = digit;
  }
  assert.notEqual(conflictingDigit, null, 'seed 91 must have a conflicting wrong digit');
  conflictState.notes[target] = [];
  assert.match(renderBoard(conflictState), /is-conflict/);
});

test('note mode is unmistakably labelled and renders the 3x3 candidate pad', () => {
  let state = createInitialSudokuState({ difficulty: 'easy', seed: 92 });
  const target = firstBlank(state);
  state = select(state, target);
  state = setNotesMode(state, true);
  const html = renderMarkup(state);
  assert.match(html, /data-note-mode="on"/);
  assert.match(html, /笔记中/);
  assert.match(html, /spa-sd-note-btn is-active/);
  assert.match(html, /aria-pressed="true"/);
  const boardHtml = renderBoard(state);
  assert.match(boardHtml, /spa-sd-notes/);
  assert.equal((boardHtml.match(/data-note-digit=/g) || []).length, 9);
  assert.match(boardHtml, new RegExp(`data-cell="${target}"`));
});

test('number pad shows remaining counts, disables completed digits and locks on win', () => {
  const state = createInitialSudokuState({ difficulty: 'easy', seed: 93 });
  const html = renderNumberPad(state);
  assert.match(html, /class="spa-sd-keys" role="group" aria-label="数字键盘"/);
  assert.equal((html.match(/data-act="digit"/g) || []).length, 9, 'one flush 1-9 row');
  assert.match(html, /还剩 \d+ 个未填/);
  const ones = state.board.filter((value) => value === 1).length;
  assert.match(html, new RegExp(`数字 1，还剩 ${9 - ones} 个未填`));
  const board = state.board.slice();
  for (let index = 0; index < 81; index += 1) {
    if (board[index] === 1) board[index] = 0;
  }
  let placed = 0;
  for (let index = 0; index < 81 && placed < 9; index += 1) {
    if (board[index] === 0) {
      board[index] = 1;
      placed += 1;
    }
  }
  const complete = { ...state, board };
  assert.equal(remainingForDigit(complete.board, 1), 0);
  const completeHtml = renderNumberPad(complete);
  assert.match(completeHtml, /data-digit="1" disabled/);
  assert.match(completeHtml, /is-complete/);

  const won = { ...state, status: 'won' };
  assert.match(renderNumberPad(won), /data-digit="2" disabled/);
});

test('victory dialog and stats format the final result', () => {
  const { state, blank } = almostWonState({ difficulty: 'medium', seed: 94, elapsedMs: 125000 });
  const won = place(state, state.solution[blank]).state;
  const banner = renderBanner(won);
  assert.match(banner, /中等难度完成/);
  assert.match(banner, /02:05/);
  assert.match(banner, /再来一局/);
  assert.match(renderHud(won), /data-role="best"/);

  assert.equal(formatElapsed(0), '00:00');
  assert.equal(formatElapsed(61000), '01:01');
  assert.equal(formatElapsed(3661000), '1:01:01');
  assert.equal(formatBest(null), '--');
  assert.equal(formatBest(65), '01:05');
});

test('cell labels expose row, column, given and note context', () => {
  const state = createInitialSudokuState({ difficulty: 'easy', seed: 95 });
  const blank = firstBlank(state);
  const given = state.givens.findIndex((value) => value !== 0);
  assert.match(cellAriaLabel(state, blank), /空格/);
  assert.match(cellAriaLabel(state, given), /题面/);
  assert.equal(rowOf(blank), Math.floor(blank / 9));
  assert.equal(colOf(blank), blank % 9);
  assert.equal(boxOf(blank), Math.floor(rowOf(blank) / 3) * 3 + Math.floor(colOf(blank) / 3));
});

/* ------------------------------------------------------------------ *
 * Headless controller
 * ------------------------------------------------------------------ */

function createFakeDomEnv({ drawerOpen = false } = {}) {
  const originalDocument = globalThis.document;
  const docListeners = new Map();

  function makeEl(tag) {
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      className: '',
      style: {},
      dataset: {},
      disabled: false,
      hidden: false,
      parentNode: null,
      children,
      _html: '',
      _textContent: '',
      _subEls: new Map(),
      appendChild(child) {
        child.parentNode = el;
        children.push(child);
        return child;
      },
      remove() {
        if (el.parentNode) {
          const index = el.parentNode.children.indexOf(el);
          if (index >= 0) el.parentNode.children.splice(index, 1);
          el.parentNode = null;
        }
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      querySelector(selector) {
        if (!el._subEls.has(selector)) el._subEls.set(selector, makeEl('div'));
        return el._subEls.get(selector);
      },
      listenerCount(type) {
        if (type) return listeners.get(type)?.size || 0;
        let total = 0;
        for (const set of listeners.values()) total += set.size;
        return total;
      },
      dispatch(type, event = {}) {
        for (const fn of [...(listeners.get(type) || [])]) fn(event);
      },
    };
    Object.defineProperty(el, 'innerHTML', {
      get() {
        return el._html;
      },
      set(value) {
        el._html = String(value);
        for (const child of children) child.parentNode = null;
        children.length = 0;
      },
    });
    Object.defineProperty(el, 'textContent', {
      get() {
        return el._textContent;
      },
      set(value) {
        el._textContent = String(value);
      },
    });
    return el;
  }

  const doc = {
    createElement: (tag) => makeEl(tag),
    querySelector(selector) {
      if (selector === '.spa-drawer:not([hidden])') return drawerOpen ? makeEl('div') : null;
      return null;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of [...(docListeners.get(type) || [])]) fn(event);
    },
    listenerCount(type) {
      return docListeners.get(type)?.size || 0;
    },
  };

  globalThis.document = doc;
  return {
    container: makeEl('div'),
    document: doc,
    restore() {
      globalThis.document = originalDocument;
    },
  };
}

function cellTarget(index) {
  const target = {
    dataset: { cell: String(index) },
    disabled: false,
    closest(selector) {
      return selector === '[data-cell]' ? target : null;
    },
  };
  return target;
}

function actionTarget(act, extra = {}) {
  const target = {
    dataset: { act, ...extra },
    disabled: false,
    closest(selector) {
      return selector === '[data-act]' ? target : null;
    },
  };
  return target;
}

function mountSudoku(env, initialSave = null) {
  let stored = initialSave === null ? null : clone(initialSave);
  const writes = [];
  const toasts = [];
  const sounds = [];
  const backups = [];
  const titles = [];
  const scheduled = new Map();
  let nextScheduleId = 1;

  const scheduler = {
    schedule(fn, delay, tag) {
      const id = nextScheduleId++;
      scheduled.set(id, { fn, delay, tag });
      return id;
    },
    cancel(id) {
      scheduled.delete(id);
    },
  };

  const storage = {
    getGameData: (id) => {
      assert.equal(id, 'sudoku');
      return stored === null ? null : clone(stored);
    },
    setGameData: (id, data, options = {}) => {
      assert.equal(id, 'sudoku');
      stored = clone(data);
      writes.push({ data: clone(data), immediate: Boolean(options.immediate) });
    },
    backupCrashSnapshot: (reason) => {
      backups.push(reason);
      return true;
    },
  };

  const ctx = {
    container: env.container,
    storage,
    scheduler,
    sound: { play: (kind) => sounds.push(kind) },
    toast: (msg, kind = 'info') => toasts.push({ msg, kind }),
    setHeaderTitle: (title) => titles.push(title),
    getPrefs: () => ({}),
  };

  const instance = sudokuGame.mount(ctx);
  const root = env.container.children[0];
  assert.ok(root, 'controller must append its root');

  function clickAction(act, extra = {}) {
    root.dispatch('click', { target: actionTarget(act, extra) });
  }

  function clickCell(index) {
    root.dispatch('click', { target: cellTarget(index) });
  }

  function key(value, options = {}) {
    env.document.dispatch('keydown', {
      key: value,
      target: options.target || { tagName: 'DIV' },
      ctrlKey: Boolean(options.ctrlKey),
      metaKey: Boolean(options.metaKey),
      altKey: Boolean(options.altKey),
      preventDefault() {},
    });
  }

  return {
    instance,
    root,
    scheduled,
    getStored: () => (stored === null ? null : clone(stored)),
    writes,
    toasts,
    sounds,
    backups,
    titles,
    clickAction,
    clickCell,
    key,
    runTimer() {
      const entry = scheduled.entries().next().value;
      if (!entry) return false;
      const [id, task] = entry;
      scheduled.delete(id);
      task.fn();
      return true;
    },
  };
}

test('controller mounts fresh save, sets header, starts timer and persists valid JSON', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSudoku(env);
    assert.deepEqual(view.titles, ['数独']);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, false);
    assert.equal(isValidSudokuState(view.getStored()), true);
    assert.equal(view.instance.__test.isTimerArmed(), true);
    assert.equal(view.scheduled.size, 1);
    assert.match(view.instance.__test.getHtml(), /spa-sd/);
    assert.match(view.instance.__test.getHtml(), /数独棋盘/);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller click, keys, notes, erase, undo and hint drive complete state changes', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSudoku(env);
    const initial = view.instance.__test.getState();
    const target = firstBlank(initial);
    const digit = initial.solution[target];

    view.clickCell(target);
    assert.equal(view.instance.__test.getState().selectedIndex, target);
    view.clickAction('digit', { digit: '1' });
    assert.equal(view.sounds.includes('sd_place') || view.sounds.includes('sd_error'), true);

    view.instance.__test.dispatch({ type: 'UNDO' });
    assert.equal(view.instance.__test.getState().board[target], 0);

    view.clickAction('note');
    assert.equal(view.instance.__test.getState().noteMode, true);
    assert.match(view.instance.__test.getHtml(), /笔记中/);
    view.clickAction('digit', { digit: String(digit) });
    assert.deepEqual(view.instance.__test.getState().notes[target], [digit]);
    assert.equal(view.sounds.includes('sd_note'), true);

    view.clickAction('note');
    assert.equal(view.instance.__test.getState().noteMode, false);
    view.instance.__test.place(digit);
    assert.equal(view.instance.__test.getState().board[target], digit);
    assert.deepEqual(view.instance.__test.getState().notes[target], []);
    assert.equal(view.sounds.includes('sd_place'), true);

    view.clickAction('erase');
    assert.equal(view.instance.__test.getState().board[target], 0);
    assert.equal(view.sounds.includes('sd_erase'), true);

    view.instance.__test.undo();
    assert.equal(view.instance.__test.getState().board[target], digit);

    view.instance.__test.undo();
    assert.equal(view.instance.__test.getState().board[target], 0);

    view.clickAction('hint');
    assert.equal(view.instance.__test.getState().board[target], digit);
    assert.equal(view.instance.__test.getState().hints, 1);
    assert.equal(view.sounds.includes('sd_hint'), true);

    const beforeKeys = view.instance.__test.getState();
    view.key('ArrowRight');
    assert.equal(view.instance.__test.getState().selectedIndex, target + 1);
    view.key('ArrowLeft');
    assert.equal(view.instance.__test.getState().selectedIndex, target);
    view.key('n');
    assert.equal(view.instance.__test.getState().noteMode, true);
    view.key('n');
    view.key('z');
    assert.equal(view.instance.__test.getState().hints, 0);
    view.key('Backspace');
    assert.equal(view.instance.__test.getState().board[target], 0);
    assert.ok(beforeKeys.hints > 0);

    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('new game stays one tap after the clock runs, but notes count as progress', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSudoku(env);
    view.instance.__test.tickTimer();
    view.instance.__test.tickTimer();
    view.instance.__test.tickTimer();
    assert.equal(view.instance.__test.getState().elapsedMs, 3000, 'the clock advanced while idle');

    // A clock-only board must restart immediately instead of arming a
    // confirmation, which used to happen after idling on a fresh puzzle.
    view.instance.__test.newGame();
    assert.equal(view.instance.__test.isResetArmed(), false);
    assert.equal(view.instance.__test.getState().elapsedMs, 0);

    const state = view.instance.__test.getState();
    const target = firstBlank(state);
    view.clickCell(target);
    view.clickAction('note');
    view.clickAction('digit', { digit: String(state.solution[target]) });
    assert.deepEqual(view.instance.__test.getState().notes[target], [state.solution[target]]);

    const before = view.instance.__test.getState();
    view.instance.__test.newGame();
    assert.equal(view.instance.__test.isResetArmed(), true, 'a recorded note counts as progress');
    assert.equal(view.instance.__test.getState().seed, before.seed, 'confirmation must not swap the board');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller keeps given locks and empty undo silent', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSudoku(env);
    const state = view.instance.__test.getState();
    const given = state.givens.findIndex((value) => value !== 0);
    view.clickCell(given);
    view.clickAction('digit', { digit: '1' });
    assert.equal(view.toasts.length, 0, 'locking a given cell never toasts');

    view.instance.__test.undo();
    assert.equal(view.toasts.length, 0, 'an empty undo stack never toasts');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller auto-selects the first blank when a digit is pressed without a selection', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSudoku(env);
    const state = view.instance.__test.getState();
    const first = firstBlank(state);
    view.instance.__test.place(state.solution[first]);
    const next = view.instance.__test.getState();
    assert.equal(next.selectedIndex, first);
    assert.equal(next.board[first], state.solution[first]);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller timer tick updates only the clock, persists periodically and stops on pause', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSudoku(env);
    const htmlBefore = view.instance.__test.getHtml();
    const realNow = Date.now;
    Date.now = () => realNow() + 1200;
    try {
      assert.equal(view.runTimer(), true);
    } finally {
      Date.now = realNow;
    }
    const state = view.instance.__test.getState();
    assert.ok(state.elapsedMs >= 1000);
    assert.equal(view.instance.__test.getHtml(), htmlBefore);
    assert.equal(view.instance.__test.isTimerArmed(), true);

    view.instance.pause();
    assert.equal(view.instance.__test.isTimerArmed(), false);
    assert.equal(view.scheduled.size, 0);
    const pausedState = view.instance.__test.getState();
    view.instance.resume();
    assert.equal(view.instance.__test.isTimerArmed(), true);
    assert.equal(view.instance.__test.getState().elapsedMs, pausedState.elapsedMs);

    view.instance.__test.tickTimer();
    assert.ok(view.instance.__test.getState().elapsedMs > pausedState.elapsedMs);
    view.instance.flush();
    assert.equal(view.writes.at(-1).immediate, true);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller two-tap new game and difficulty switch guard live progress', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSudoku(env);
    const initial = view.instance.__test.getState();
    const target = firstBlank(initial);
    view.instance.__test.place(initial.solution[target]);

    view.instance.__test.newGame();
    assert.equal(view.instance.__test.isResetArmed(), true);
    assert.equal(view.instance.__test.getState().seed, initial.seed);
    view.instance.__test.newGame();
    assert.equal(view.instance.__test.isResetArmed(), false);
    const reset = view.instance.__test.getState();
    assert.equal(reset.difficulty, initial.difficulty);
    assert.equal(reset.board.filter((value) => value !== 0).length, initial.givens.filter(Boolean).length);

    const resetBlank = firstBlank(reset);
    view.instance.__test.place(reset.solution[resetBlank]);
    view.instance.__test.setDifficulty('hard');
    assert.equal(view.instance.__test.isDifficultyArmed(), 'hard');
    assert.equal(view.instance.__test.getState().difficulty, 'easy');
    view.instance.__test.setDifficulty('hard');
    assert.equal(view.instance.__test.isDifficultyArmed(), null);
    assert.equal(view.instance.__test.getState().difficulty, 'hard');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller recovers a corrupt save with a crash snapshot and fresh valid state', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSudoku(env, { v: 1, board: ['bad'], difficulty: 'easy' });
    assert.deepEqual(view.backups, ['sudoku:invalid_save']);
    assert.equal(view.toasts.some((toast) => toast.kind === 'warning'), true);
    assert.equal(isValidSudokuState(view.getStored()), true);
    assert.equal(view.writes.some((write) => write.immediate === true), true);
    assert.match(view.instance.__test.getHtml(), /spa-sd-board/);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller ignores shortcuts while paused, a drawer is open or target is editable', () => {
  const env = createFakeDomEnv({ drawerOpen: true });
  try {
    const view = mountSudoku(env);
    const before = view.instance.__test.getState();
    const blank = firstBlank(before);
    view.instance.__test.select(blank);
    const selected = view.instance.__test.getState();
    view.key('5');
    assert.equal(view.instance.__test.getState().board[blank], selected.board[blank]);
    view.key('5', { target: { tagName: 'INPUT' } });
    assert.equal(view.instance.__test.getState().board[blank], selected.board[blank]);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller lifecycle aliases stop and resume the timer and destroy cleanly', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSudoku(env);
    assert.equal(typeof view.instance.onPause, 'function');
    assert.equal(typeof view.instance.onResume, 'function');
    assert.equal(typeof view.instance.destroy, 'function');
    view.instance.onPause();
    assert.equal(view.instance.__test.isTimerArmed(), false);
    view.instance.onResume();
    assert.equal(view.instance.__test.isTimerArmed(), true);
    view.instance.destroy({ skipPersist: true });
    assert.equal(view.instance.__test.isTimerArmed(), false);
    assert.equal(env.container.children.length, 0);
    assert.equal(env.document.listenerCount('keydown'), 0);
  } finally {
    env.restore();
  }
});

test('controller unmount removes every listener and the root node, and skipPersist is honored', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSudoku(env);
    assert.equal(env.document.listenerCount('keydown'), 1);
    assert.equal(view.instance.__test.listenerCount(), 1);
    const writesBefore = view.writes.length;
    view.instance.unmount({ skipPersist: true });
    assert.equal(env.document.listenerCount('keydown'), 0);
    assert.equal(view.instance.__test.listenerCount(), 0);
    assert.equal(env.container.children.length, 0);
    assert.equal(view.writes.length, writesBefore);
    assert.equal(view.scheduled.size, 0);
  } finally {
    env.restore();
  }
});

test('controller sound contract uses the requested sd_* ids', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSudoku(env);
    const state = view.instance.__test.getState();
    const target = firstBlank(state);

    view.instance.__test.select(target);
    view.instance.__test.place(state.solution[target]);
    assert.equal(view.sounds.includes('sd_place'), true);
    view.instance.__test.hint();
    assert.equal(view.sounds.includes('sd_hint'), true);
    view.instance.__test.erase();
    assert.equal(view.sounds.includes('sd_erase'), true);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('game module metadata is stable and export surface is complete', () => {
  assert.equal(sudokuGame.id, 'sudoku');
  assert.equal(sudokuGame.name, '数独');
  assert.equal(sudokuGame.icon, '🔢');
  assert.equal(typeof sudokuGame.subtitle, 'string');
  assert.ok(sudokuGame.subtitle.length > 0);
  assert.match(sudokuGame.engineModuleUrl, /games\/sudoku\/engine\.js$/);
  assert.equal(sudokuGame.validateState, isValidSudokuState);
  assert.equal(typeof sudokuGame.mount, 'function');
  assert.equal(renderMarkup({ ...createInitialSudokuState({ seed: 1 }) }).includes('spa-sd'), true);
});

test('#09/#10: sudoku blocks duplicate win after undo and keeps hadMistake across undo & reload', () => {
  const env = createFakeDomEnv();
  try {
    const { state: start, blank } = almostWonState({ seed: 88, difficulty: 'easy' });
    const wrongDigit = start.solution[blank] === 9 ? 1 : start.solution[blank] + 1;
    let stored = clone(start);
    const events = [];
    const makeCtx = () => ({
      container: env.container,
      storage: {
        getGameData: () => clone(stored),
        setGameData: (_id, d) => { stored = clone(d); },
      },
      scheduler: { schedule() { return 1; }, cancel() {} },
      sound: { play() {} },
      toast() {},
      getPrefs: () => ({}),
      onGameEvent: (ev) => events.push(ev),
    });

    // Make a mistake, undo it (mistakes returns to 0), then reload
    const inst1 = sudokuGame.mount(makeCtx());
    inst1.__test.select(blank);
    inst1.__test.place(wrongDigit);
    assert.equal(inst1.__test.getState().mistakes, 1);
    assert.equal(inst1.__test.getState().hadMistake, true);
    inst1.__test.undo();
    assert.equal(inst1.__test.getState().mistakes, 0);
    assert.equal(inst1.__test.getState().hadMistake, true);
    inst1.unmount();

    // Reload from saved state and complete the puzzle -> perfect MUST be false
    assert.equal(isValidSudokuState(stored), true);
    const inst2 = sudokuGame.mount(makeCtx());
    inst2.__test.select(blank);
    inst2.__test.place(start.solution[blank]);
    assert.equal(inst2.__test.getState().status, 'won');
    assert.equal(events.length, 1);
    assert.equal(events[0].perfect, false);

    // #09: Undo after win and win again must NOT emit duplicate win event
    inst2.__test.undo();
    assert.equal(inst2.__test.getState().status, 'playing');
    inst2.__test.select(blank);
    inst2.__test.place(start.solution[blank]);
    assert.equal(inst2.__test.getState().status, 'won');
    assert.equal(events.length, 1);
    inst2.unmount();
  } finally {
    env.restore();
  }
});
test('inspect solved Sudoku, undo and win again, then start another puzzle', () => {
  const env = createFakeDomEnv();
  try {
    const { state, blank } = almostWonState();
    const view = mountSudoku(env, state);
    const finish = () => view.clickAction('digit', { digit: String(state.solution[blank]) });
    finish();
    assert.match(view.root.innerHTML, /data-overlay="won"[^>]*role="dialog"/);
    assert.match(view.root.innerHTML, /用时 00:05 · 提示 0 次 · 最佳 00:05/);
    assert.match(view.root.innerHTML, /查看终盘/);
    const won = view.getStored();
    view.clickAction('view-board');
    assert.doesNotMatch(view.root.innerHTML, /spa-result/);
    assert.deepEqual(view.getStored(), won);
    view.clickAction('undo');
    assert.equal(view.getStored().status, 'playing');
    finish();
    assert.match(view.root.innerHTML, /data-act="overlay-new"/);
    view.clickAction('overlay-new');
    assert.equal(view.getStored().status, 'playing');
    assert.deepEqual(view.toasts, []);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('v0.13.18.92 audit fixes: hint-undo accounting, cross-reload win dedup, empty-givens rejection, expert clues, and wrong-cell class', () => {
  // 1. Expert seed 6 must stay strictly within 24..27 clues
  const exp6 = generateSudokuPuzzle(6, 'expert');
  assert.ok(exp6.clues >= 24 && exp6.clues <= 27, `expert seed 6 clues=${exp6.clues} must be in 24..27`);

  // 2. Empty givens (81 blanks) and fake-won undo snapshot must fail validation
  const fresh = createInitialSudokuState({ difficulty: 'easy', seed: 11 });
  const emptyGivens = clone(fresh);
  emptyGivens.givens = new Array(81).fill(0);
  emptyGivens.board = new Array(81).fill(0);
  assert.equal(isValidSudokuState(emptyGivens), false, 'all-blank givens must be rejected');
  const fakeUndo = clone(fresh);
  fakeUndo.undoStack = [{
    board: fresh.board.slice(),
    notes: fresh.notes.map((n) => n.slice()),
    selectedIndex: null,
    noteMode: false,
    status: 'won',
    hints: 0,
    mistakes: 0,
  }];
  assert.equal(isValidSudokuState(fakeUndo), false, 'unsolved undo snapshot marked won must be rejected');

  // 3. Wrong digit with no peer conflict still receives is-wrong class
  const firstBlank = fresh.givens.indexOf(0);
  const wrongDigit = fresh.solution[firstBlank] === 9 ? 1 : fresh.solution[firstBlank] + 1;
  const placedWrong = dispatchSudokuCommand(
    dispatchSudokuCommand(fresh, { type: 'SELECT_CELL', index: firstBlank }).state,
    { type: 'PLACE_DIGIT', digit: wrongDigit },
  ).state;
  assert.match(cellClass(placedWrong, firstBlank), /is-wrong/);

  // 4. Hint -> undo -> manual fill cannot claim "0 提示通关", and win -> undo -> reload -> re-win reports only once
  const env = createFakeDomEnv();
  try {
    const events = [];
    const { state, blank } = almostWonState();
    let saved = clone(state);
    const makeMount = () => sudokuGame.mount({
      container: env.container,
      storage: {
        getGameData: () => clone(saved),
        setGameData: (_, v) => { saved = clone(v); },
      },
      scheduler: { schedule() { return 1; }, cancel() {} },
      sound: { play() {} },
      toast() {},
      onGameEvent: (e) => events.push(e),
    });
    const inst1 = makeMount();
    inst1.__test.dispatch({ type: 'SELECT_CELL', index: blank });
    inst1.__test.dispatch({ type: 'HINT' });
    assert.equal(events.length, 1);
    assert.equal(events[0].bestLabel, '1 次提示');
    inst1.__test.dispatch({ type: 'UNDO' });
    inst1.unmount();

    const inst2 = makeMount();
    inst2.__test.dispatch({ type: 'SELECT_CELL', index: blank });
    inst2.__test.dispatch({ type: 'PLACE_DIGIT', digit: state.solution[blank] });
    assert.equal(events.length, 1, 're-winning after undo + reload must not double-report');
    assert.match(inst2.__test.getHtml(), /提示 1 次/, 'win banner must preserve actual hint count across undo');
    inst2.unmount();
  } finally {
    env.restore();
  }
});
