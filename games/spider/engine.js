/**
 * Pure JSON Spider Solitaire (蜘蛛纸牌) engine.
 *
 * The whole game lives in one JSON-serializable object. Every command returns
 * `{ state, events }` and never mutates its input, so saves, undo snapshots
 * and headless tests all share one deterministic model.
 *
 * Cards are encoded as integers because a 1-suit deck contains four more
 * copies of every spade than a 4-suit deck. The encoding packs suit, rank and
 * copy number without changing between modes:
 *
 *   card = (suit * 13 + (rank - 1)) * 8 + copy
 *   suit = floor(card / 104)      0 ♠, 1 ♥, 2 ♣, 3 ♦
 *   rank = floor((card % 104) / 8) + 1
 *   copy = card % 8
 *
 * Therefore 1-suit uses spades copies 0-7, 2-suit uses spades/hearts copies
 * 0-3, and 4-suit uses every suit copies 0-1. In all modes the deck is exactly
 * the same 104 physical card identities.
 *
 * Tableau columns store card ids only. `faceUp` stores how many cards at the
 * top of each column are face up. Hidden cards always sit below visible cards,
 * which keeps saves compact while still modelling every flip exactly.
 */

export const STATE_VERSION = 1;
export const CARD_COUNT = 104;
export const COLUMN_COUNT = 10;
export const STOCK_ROUNDS = 5;
export const STOCK_ROUND_SIZE = 10;
export const COMPLETE_RUN_LENGTH = 13;
export const MAX_UNDO_HISTORY = 200;

export const VALID_MODES = Object.freeze([1, 2, 4]);
export const VALID_INTERACTIONS = Object.freeze(['smart', 'manual']);

const MODE_SUITS = Object.freeze({
  1: Object.freeze([0]),
  2: Object.freeze([0, 1]),
  4: Object.freeze([0, 1, 2, 3]),
});
const MODE_COPIES = Object.freeze({ 1: 8, 2: 4, 4: 2 });

const SUIT_GLYPHS = ['♠', '♥', '♣', '♦'];
const RANK_LABELS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const VALID_STATUS = new Set(['playing', 'won']);
const VALID_INTERACTION_SET = new Set(VALID_INTERACTIONS);
const MAX_CARD_ID = 4 * 13 * 8 - 1;

/* ------------------------------------------------------------------ *
 * Plain-object / integer guards
 * ------------------------------------------------------------------ */

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonNegativeInt(value) {
  return Number.isInteger(value) && value >= 0;
}

function isUint32(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function normalizeSeed(seed) {
  if (seed === undefined || seed === null || !Number.isFinite(Number(seed))) {
    return Date.now() >>> 0;
  }
  return Number(seed) >>> 0;
}

export function normalizeMode(mode) {
  const value = Number(mode);
  return VALID_MODES.includes(value) ? value : 1;
}

function isCard(value) {
  return Number.isInteger(value) && value >= 0 && value <= MAX_CARD_ID;
}

function isCardForMode(card, mode) {
  if (!isCard(card)) return false;
  return MODE_SUITS[mode].includes(cardSuit(card)) && cardCopy(card) < MODE_COPIES[mode];
}

/* ------------------------------------------------------------------ *
 * Card helpers
 * ------------------------------------------------------------------ */

export function encodeCard(suit, rank, copy = 0) {
  const s = Number(suit);
  const r = Number(rank);
  const c = Number(copy);
  if (!Number.isInteger(s) || s < 0 || s > 3) throw new Error('Invalid card suit');
  if (!Number.isInteger(r) || r < 1 || r > 13) throw new Error('Invalid card rank');
  if (!Number.isInteger(c) || c < 0 || c > 7) throw new Error('Invalid card copy');
  return (s * 13 + (r - 1)) * 8 + c;
}

export function cardSuit(card) {
  if (!isCard(card)) return -1;
  return Math.floor(card / 104);
}

export function cardRank(card) {
  if (!isCard(card)) return 0;
  return Math.floor((card % 104) / 8) + 1;
}

export function cardCopy(card) {
  if (!isCard(card)) return -1;
  return card % 8;
}

export function cardColor(card) {
  const suit = cardSuit(card);
  return suit === 0 || suit === 2 ? 'black' : 'red';
}

export function suitGlyph(suit) {
  return SUIT_GLYPHS[suit] || '';
}

export function rankLabel(rank) {
  return RANK_LABELS[rank - 1] || '';
}

export function formatCardLabel(card) {
  if (!isCard(card)) return '?';
  return `${rankLabel(cardRank(card))}${suitGlyph(cardSuit(card))}`;
}

/** True when `upper` is exactly one rank below `lower` in the same suit. */
export function canRunOn(upper, lower) {
  return (
    isCard(upper) &&
    isCard(lower) &&
    cardSuit(upper) === cardSuit(lower) &&
    cardRank(upper) + 1 === cardRank(lower)
  );
}

/* ------------------------------------------------------------------ *
 * Deterministic PRNG & deck construction
 * ------------------------------------------------------------------ */

export function nextRandom(rngState) {
  const nextState = (Number(rngState) + 0x6d2b79f5) >>> 0;
  let t = nextState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return {
    rngState: nextState,
    value: ((t ^ (t >>> 14)) >>> 0) / 4294967296,
  };
}

/** Builds the unshuffled 104-card deck for one of the three difficulty modes. */
export function buildDeck(mode) {
  const normalizedMode = normalizeMode(mode);
  const deck = [];
  for (const suit of MODE_SUITS[normalizedMode]) {
    for (let copy = 0; copy < MODE_COPIES[normalizedMode]; copy += 1) {
      for (let rank = 1; rank <= 13; rank += 1) {
        deck.push(encodeCard(suit, rank, copy));
      }
    }
  }
  return deck;
}

/** Deterministic Fisher-Yates shuffle used by the deal. */
export function shuffleDeck(deck, seed) {
  if (!Array.isArray(deck)) throw new Error('shuffleDeck needs an array');
  const cards = deck.slice();
  let rngState = normalizeSeed(seed);
  for (let i = cards.length - 1; i > 0; i -= 1) {
    const roll = nextRandom(rngState);
    rngState = roll.rngState;
    const j = Math.floor(roll.value * (i + 1));
    const tmp = cards[i];
    cards[i] = cards[j];
    cards[j] = tmp;
  }
  return { deck: cards, rngState };
}

export function dealInitialLayout(mode, seed) {
  const normalizedMode = normalizeMode(mode);
  const shuffled = shuffleDeck(buildDeck(normalizedMode), seed);
  const cascades = Array.from({ length: COLUMN_COUNT }, () => []);
  let cursor = 0;
  for (let column = 0; column < COLUMN_COUNT; column += 1) {
    const count = column < 4 ? 6 : 5;
    for (let i = 0; i < count; i += 1) {
      cascades[column].push(shuffled.deck[cursor]);
      cursor += 1;
    }
  }
  return {
    cascades,
    faceUp: new Array(COLUMN_COUNT).fill(1),
    stock: shuffled.deck.slice(cursor),
    rngState: shuffled.rngState,
  };
}

/* ------------------------------------------------------------------ *
 * Creation
 * ------------------------------------------------------------------ */

export function createInitialSpiderState(options = {}) {
  const mode = normalizeMode(options.mode);
  const dealSeed = normalizeSeed(options.seed ?? options.dealSeed);
  const interaction = VALID_INTERACTION_SET.has(options.interaction)
    ? options.interaction
    : 'smart';
  const wins = isNonNegativeInt(options.wins) ? options.wins : 0;
  const gamesPlayed = isNonNegativeInt(options.gamesPlayed) ? options.gamesPlayed : 0;
  const layout = dealInitialLayout(mode, dealSeed);

  return {
    v: STATE_VERSION,
    mode,
    interaction,
    dealSeed,
    rngState: layout.rngState,
    cascades: layout.cascades,
    faceUp: layout.faceUp,
    stock: layout.stock,
    completedRuns: 0,
    collectedRuns: [],
    status: 'playing',
    moves: 0,
    deals: 0,
    undoCount: 0,
    wins,
    gamesPlayed,
    elapsedMs: 0,
    winReported: false,
    undoStack: [],
  };
}

/* ------------------------------------------------------------------ *
 * Visibility & validation
 * ------------------------------------------------------------------ */

export function isFaceUp(state, column, cardPos) {
  if (!isPlainObject(state) || !Number.isInteger(column) || !Number.isInteger(cardPos)) {
    return false;
  }
  const cascade = state.cascades?.[column];
  const up = state.faceUp?.[column];
  if (!Array.isArray(cascade) || !Number.isInteger(up)) return false;
  if (cardPos < 0 || cardPos >= cascade.length) return false;
  return cardPos >= cascade.length - up;
}

/** A collected run must be exactly K,Q,...,A of one suit in that order. */
export function isCompleteRun(cards) {
  if (!Array.isArray(cards) || cards.length !== COMPLETE_RUN_LENGTH) return false;
  if (!cards.every(isCard)) return false;
  const suit = cardSuit(cards[0]);
  for (let i = 0; i < COMPLETE_RUN_LENGTH; i += 1) {
    if (cardSuit(cards[i]) !== suit) return false;
    if (cardRank(cards[i]) !== COMPLETE_RUN_LENGTH - i) return false;
  }
  return true;
}

/**
 * Returns the start index of a complete K..A run ending at the top of a
 * column, or null. The tail must also be face up.
 */
export function findCompletedRun(state, column) {
  if (!isPlainObject(state)) return null;
  const cascade = state.cascades?.[column];
  const up = state.faceUp?.[column];
  if (!Array.isArray(cascade) || !Number.isInteger(up)) return null;
  if (cascade.length < COMPLETE_RUN_LENGTH || up < COMPLETE_RUN_LENGTH) return null;
  const start = cascade.length - COMPLETE_RUN_LENGTH;
  const tail = cascade.slice(start);
  return isCompleteRun(tail) ? start : null;
}

function validatePlayfield(raw, mode) {
  if (!isPlainObject(raw)) return false;
  if (!Array.isArray(raw.cascades) || raw.cascades.length !== COLUMN_COUNT) return false;
  if (!Array.isArray(raw.faceUp) || raw.faceUp.length !== COLUMN_COUNT) return false;
  if (!Array.isArray(raw.stock)) return false;
  if (raw.stock.length > STOCK_ROUNDS * STOCK_ROUND_SIZE) return false;
  if (raw.stock.length % STOCK_ROUND_SIZE !== 0) return false;
  if (!isNonNegativeInt(raw.completedRuns) || raw.completedRuns > 8) return false;
  if (!Array.isArray(raw.collectedRuns) || raw.collectedRuns.length !== raw.completedRuns) {
    return false;
  }

  const used = new Set();
  let count = 0;

  function add(card, where) {
    if (!isCardForMode(card, mode)) return false;
    if (used.has(card)) return false;
    used.add(card);
    count += 1;
    return true;
  }

  for (let column = 0; column < COLUMN_COUNT; column += 1) {
    const cascade = raw.cascades[column];
    const up = raw.faceUp[column];
    if (!Array.isArray(cascade)) return false;
    if (!Number.isInteger(up) || up < 0 || up > cascade.length) return false;
    if (cascade.length === 0 && up !== 0) return false;
    if (cascade.length > 0 && up < 1) return false;
    for (const card of cascade) {
      if (!add(card)) return false;
    }
  }

  for (const card of raw.stock) {
    if (!add(card)) return false;
  }

  for (const run of raw.collectedRuns) {
    if (!isCompleteRun(run)) return false;
    for (const card of run) {
      if (!add(card)) return false;
    }
  }

  // The allowed identity set is exactly 104 cards in every mode, so unique
  // ids plus an exact total is a complete conservation proof.
  return count === CARD_COUNT;
}

function isValidPlaySnapshot(snapshot, mode) {
  if (!isPlainObject(snapshot)) return false;
  if (!validatePlayfield(snapshot, mode)) return false;
  if (!VALID_STATUS.has(snapshot.status)) return false;
  if (!isNonNegativeInt(snapshot.moves)) return false;
  if (!isNonNegativeInt(snapshot.deals) || snapshot.deals > STOCK_ROUNDS) return false;
  if (snapshot.stock.length !== (STOCK_ROUNDS - snapshot.deals) * STOCK_ROUND_SIZE) return false;
  const complete = snapshot.completedRuns === 8;
  if (complete !== (snapshot.status === 'won')) return false;
  return true;
}

export function isValidSpiderState(raw) {
  if (!isPlainObject(raw)) return false;
  if (raw.v !== STATE_VERSION) return false;
  if (!VALID_MODES.includes(raw.mode)) return false;
  if (!VALID_INTERACTION_SET.has(raw.interaction)) return false;
  if (!isUint32(raw.dealSeed)) return false;
  if (!isUint32(raw.rngState)) return false;
  if (!isValidPlaySnapshot(raw, raw.mode)) return false;
  if (!isNonNegativeInt(raw.undoCount)) return false;
  if (!isNonNegativeInt(raw.wins)) return false;
  if (!isNonNegativeInt(raw.gamesPlayed)) return false;
  if (!isNonNegativeInt(raw.elapsedMs)) return false;
  if (raw.winReported !== undefined && typeof raw.winReported !== 'boolean') return false;
  if (!Array.isArray(raw.undoStack) || raw.undoStack.length > MAX_UNDO_HISTORY) return false;

  for (const snapshot of raw.undoStack) {
    if (!isValidPlaySnapshot(snapshot, raw.mode)) return false;
    if (snapshot.moves > raw.moves) return false;
    if (snapshot.deals > raw.deals) return false;
  }
  return true;
}

/** True when no cards remain in stock and zero legal cascade moves exist. */
export function isSpiderStuck(state) {
  if (!state || state.status !== 'playing') return false;
  if (state.stock.length > 0) return false;
  return generateSpiderCandidateMoves(state, true).length === 0;
}

/* ------------------------------------------------------------------ *
 * Movement helpers
 * ------------------------------------------------------------------ */

function cloneState(state) {
  // Undo snapshots are immutable once pushed, so copy the stack container but
  // share the snapshot objects. This keeps the 1s timer cheap even with a full
  // 200-step history.
  return {
    ...state,
    cascades: state.cascades.map((cascade) => cascade.slice()),
    faceUp: state.faceUp.slice(),
    stock: state.stock.slice(),
    collectedRuns: state.collectedRuns.map((run) => run.slice()),
    undoStack: state.undoStack.slice(),
  };
}

function snapshotOf(state) {
  return {
    cascades: state.cascades.map((cascade) => cascade.slice()),
    faceUp: state.faceUp.slice(),
    stock: state.stock.slice(),
    completedRuns: state.completedRuns,
    collectedRuns: state.collectedRuns.map((run) => run.slice()),
    status: state.status,
    moves: state.moves,
    deals: state.deals,
  };
}

function pushSnapshot(state, snapshot) {
  state.undoStack.push(snapshot);
  if (state.undoStack.length > MAX_UNDO_HISTORY) {
    state.undoStack.splice(0, state.undoStack.length - MAX_UNDO_HISTORY);
  }
}

/**
 * Returns the movable same-suit descending suffix starting at `cardPos`.
 * Both `(state, column, cardPos)` and `(state, { column, cardPos })` work.
 */
export function getMovableRun(state, columnOrLocation, cardPosArg) {
  if (!isPlainObject(state)) return null;
  let column = columnOrLocation;
  let cardPos = cardPosArg;
  if (isPlainObject(columnOrLocation)) {
    column = columnOrLocation.column ?? columnOrLocation.index;
    cardPos = columnOrLocation.cardPos;
  }
  if (!Number.isInteger(column) || column < 0 || column >= COLUMN_COUNT) return null;
  const cascade = state.cascades?.[column];
  const up = state.faceUp?.[column];
  if (!Array.isArray(cascade) || !Number.isInteger(up) || cascade.length === 0) return null;
  if (cardPos === undefined || cardPos === null) cardPos = cascade.length - 1;
  if (!Number.isInteger(cardPos) || cardPos < 0 || cardPos >= cascade.length) return null;
  if (cardPos < cascade.length - up) return null;

  const cards = cascade.slice(cardPos);
  for (let i = 0; i < cards.length - 1; i += 1) {
    if (!canRunOn(cards[i + 1], cards[i])) return null;
  }
  return {
    cards,
    from: { column, cardPos },
    suit: cardSuit(cards[0]),
    length: cards.length,
  };
}

export function validateMove(state, from, to) {
  if (!isPlainObject(state) || state.v !== STATE_VERSION) {
    return { ok: false, reason: '牌局状态无效' };
  }
  if (state.status === 'won') return { ok: false, reason: '本局已结束' };
  if (!isPlainObject(to) || !Number.isInteger(to.column)) {
    return { ok: false, reason: '目标牌列无效' };
  }
  if (to.column < 0 || to.column >= COLUMN_COUNT) {
    return { ok: false, reason: '目标牌列无效' };
  }
  const source = getMovableRun(state, from);
  if (!source) return { ok: false, reason: '只能移动同花色的连续降序牌段' };
  if (source.from.column === to.column) {
    return { ok: false, reason: '不能移回原来的牌列' };
  }

  const destination = state.cascades[to.column];
  if (!Array.isArray(destination)) return { ok: false, reason: '目标牌列无效' };
  if (destination.length === 0) return { ok: true, source };
  const top = destination[destination.length - 1];
  if (cardRank(top) !== cardRank(source.cards[0]) + 1) {
    return { ok: false, reason: '目标顶牌必须正好大 1 点' };
  }
  return { ok: true, source };
}

/**
 * Scores every legal destination for one movable run. Same-suit connections
 * are preferred, then useful off-suit stacks, then empty columns. A complete
 * column moved to an empty column is considered pointless (score 0).
 */
export function findBestDestination(state, source) {
  const run = isPlainObject(source) && Array.isArray(source.cards)
    ? source
    : getMovableRun(state, source);
  if (!run) return null;
  const sourceColumn = run.from.column;
  const sourcePos = run.from.cardPos;
  const sourceLength = state.cascades[sourceColumn].length;
  const firstVisible = sourceLength - state.faceUp[sourceColumn];
  // The hidden card is only uncovered when the whole visible suffix moves.
  const revealsHidden = sourcePos > 0 && sourcePos === firstVisible;
  const runRank = cardRank(run.cards[0]);
  const runSuit = cardSuit(run.cards[0]);

  let best = null;
  for (let column = 0; column < COLUMN_COUNT; column += 1) {
    if (column === sourceColumn) continue;
    const destination = state.cascades[column];
    if (!Array.isArray(destination)) continue;

    let score;
    let sameSuit = false;
    if (destination.length === 0) {
      if (sourcePos === 0) continue;
      score = 20;
    } else {
      const top = destination[destination.length - 1];
      if (cardRank(top) !== runRank + 1) continue;
      sameSuit = cardSuit(top) === runSuit;
      score = sameSuit ? 360 : 140;
      if (sourcePos === 0) score += 50;
    }
    if (revealsHidden) score += 160;
    score += Math.min(run.cards.length, COMPLETE_RUN_LENGTH) * 2;

    const candidate = {
      to: { column },
      column,
      score,
      sameSuit,
      revealsHidden,
    };
    if (
      !best ||
      candidate.score > best.score ||
      (candidate.score === best.score && candidate.column < best.column)
    ) {
      best = candidate;
    }
  }
  return best;
}

function evaluateSpiderBoard(state) {
  const mode = Number(state.mode) || 1;
  let score = (state.completedRuns || 0) * 5000;
  let emptyCols = 0;
  const unknownTop = state.unknownTop || null;

  for (let col = 0; col < COLUMN_COUNT; col += 1) {
    const cascade = state.cascades[col];
    const up = state.faceUp[col] || 0;
    if (cascade.length === 0) {
      emptyCols += 1;
      continue;
    }
    const hidden = Math.max(0, cascade.length - up);
    score -= hidden * 175;
    // 模拟翻开未知暗牌时绝不偷看真实牌面：只计入减少一张暗牌的收益，跳过该未知牌的牌面结构评估
    if (unknownTop && unknownTop[col]) {
      continue;
    }

    const firstUp = cascade.length - up;
    let runLen = 1;
    let suitSwitches = 0;
    for (let i = firstUp + 1; i < cascade.length; i += 1) {
      const prev = cascade[i - 1];
      const curr = cascade[i];
      if (cardRank(prev) === cardRank(curr) + 1) {
        if (cardSuit(prev) === cardSuit(curr)) {
          runLen += 1;
        } else {
          score += runLen > 1 ? runLen * runLen * 14 : 0;
          runLen = 1;
          suitSwitches += 1;
          score += 10;
        }
      } else {
        score += runLen > 1 ? runLen * runLen * 14 : 0;
        runLen = 1;
        score -= 22;
      }
    }
    score += runLen > 1 ? runLen * runLen * 14 : 0;
    score -= suitSwitches * (mode === 1 ? 0 : 28);
    // King sitting at the very bottom of a face-up column never traps lower cards
    if (firstUp === 0 && cardRank(cascade[0]) === 13) score += 45;
  }

  score += emptyCols * (mode === 1 ? 190 : 290);
  return score;
}

function simulateSpiderMoveLight(state, fromCol, cardPos, toCol) {
  const cascades = state.cascades.map((c) => c.slice());
  const faceUp = state.faceUp.slice();
  const unknownTop = state.unknownTop ? state.unknownTop.slice() : new Array(COLUMN_COUNT).fill(false);
  const src = cascades[fromCol];
  const moved = src.splice(cardPos);
  let nextUp = faceUp[fromCol] - moved.length;
  if (src.length > 0 && nextUp === 0) {
    nextUp = 1;
    // 仅记录翻开了一张未知暗牌，绝不暴露其真实点数和花色给 2-ply 搜索
    unknownTop[fromCol] = true;
  }
  faceUp[fromCol] = Math.max(0, Math.min(src.length, nextUp));

  const dst = cascades[toCol];
  dst.push(...moved);
  faceUp[toCol] += moved.length;
  unknownTop[toCol] = false;

  let completedRuns = state.completedRuns || 0;
  let completesRun = false;
  if (dst.length >= COMPLETE_RUN_LENGTH && faceUp[toCol] >= COMPLETE_RUN_LENGTH) {
    const start = dst.length - COMPLETE_RUN_LENGTH;
    if (isCompleteRun(dst.slice(start))) {
      dst.splice(start, COMPLETE_RUN_LENGTH);
      let dUp = faceUp[toCol] - COMPLETE_RUN_LENGTH;
      if (dst.length > 0 && dUp === 0) {
        dUp = 1;
        unknownTop[toCol] = true;
      }
      faceUp[toCol] = Math.max(0, Math.min(dst.length, dUp));
      completedRuns += 1;
      completesRun = true;
    }
  }
  return {
    mode: state.mode,
    cascades,
    faceUp,
    unknownTop,
    completedRuns,
    completesRun,
  };
}

function generateSpiderCandidateMoves(state, allowSplitSameSuit = false) {
  const moves = [];
  const unknownTop = state.unknownTop || null;
  let firstEmpty = -1;
  for (let col = 0; col < COLUMN_COUNT; col += 1) {
    if (state.cascades[col].length === 0) {
      firstEmpty = col;
      break;
    }
  }

  for (let col = 0; col < COLUMN_COUNT; col += 1) {
    if (unknownTop && unknownTop[col]) continue;
    const cascade = state.cascades[col];
    if (!Array.isArray(cascade) || cascade.length === 0) continue;
    const up = state.faceUp[col];
    const firstVisible = cascade.length - up;
    for (let cardPos = firstVisible; cardPos < cascade.length; cardPos += 1) {
      const aboveSameSuit = cardPos > firstVisible
        && cardSuit(cascade[cardPos - 1]) === cardSuit(cascade[cardPos])
        && cardRank(cascade[cardPos - 1]) === cardRank(cascade[cardPos]) + 1;
      if (aboveSameSuit && !allowSplitSameSuit) continue;

      const run = getMovableRun(state, col, cardPos);
      if (!run) continue;
      const runRank = cardRank(run.cards[0]);
      const runSuit = run.suit;
      const revealsHidden = cardPos > 0 && cardPos === firstVisible;
      const clearsColumn = cardPos === 0;

      for (let dstCol = 0; dstCol < COLUMN_COUNT; dstCol += 1) {
        if (dstCol === col) continue;
        if (unknownTop && unknownTop[dstCol]) continue;
        const dest = state.cascades[dstCol];
        if (dest.length === 0) {
          if (clearsColumn || dstCol !== firstEmpty) continue;
          // Splitting a same-suit run into an empty column rarely helps unless uncovering
          if (aboveSameSuit) continue;
          moves.push({
            from: run.from,
            to: { column: dstCol },
            cards: run.cards.slice(),
            length: run.cards.length,
            suit: runSuit,
            sameSuit: false,
            revealsHidden,
            clearsColumn: false,
            splitsRun: false,
          });
        } else {
          const top = dest[dest.length - 1];
          if (cardRank(top) !== runRank + 1) continue;
          const sameSuit = cardSuit(top) === runSuit;
          // Only allow splitting an existing same-suit run when connecting onto same-suit
          if (aboveSameSuit && !sameSuit) continue;
          // Reject pointless lateral hop between two identical-rank off-suit parents
          // when it neither reveals a hidden card, clears a column, nor matches suit.
          if (!sameSuit && !revealsHidden && !clearsColumn && cardPos > firstVisible) {
            const parent = cascade[cardPos - 1];
            if (cardRank(parent) === runRank + 1 && cardSuit(parent) !== runSuit) continue;
          }
          moves.push({
            from: run.from,
            to: { column: dstCol },
            cards: run.cards.slice(),
            length: run.cards.length,
            suit: runSuit,
            sameSuit,
            revealsHidden,
            clearsColumn,
            splitsRun: aboveSameSuit,
          });
        }
      }
    }
  }
  return moves;
}

/**
 * Multi-ply Beam Search hint ranker for Spider Solitaire.
 * Evaluates 1-ply board delta plus 2-ply tactical follow-up (e.g. moving a
 * blocking card out of the way to expose a same-suit join or hidden flip),
 * rejects futile lateral shuffles, and falls back to stock when no move
 * produces positive board progress.
 */
export function findHintsRanked(state, maxCount = 3) {
  if (!isPlainObject(state) || state.v !== STATE_VERSION || state.status !== 'playing') {
    return [];
  }
  const baseEval = evaluateSpiderBoard(state);
  const firstMoves = generateSpiderCandidateMoves(state, true);
  const scored = [];

  for (const m of firstMoves) {
    const next1 = simulateSpiderMoveLight(state, m.from.column, m.from.cardPos, m.to.column);
    const eval1 = evaluateSpiderBoard(next1);
    const immediateGain = eval1 - baseEval;

    // 2-ply lookahead: check best follow-up from next1 (beam width 6)
    let best2Gain = immediateGain;
    const secondMoves = generateSpiderCandidateMoves(next1, false);
    if (secondMoves.length > 0) {
      let checked = 0;
      for (const m2 of secondMoves) {
        // Avoid immediate undo back to original column
        if (m2.from.column === m.to.column && m2.to.column === m.from.column) continue;
        const next2 = simulateSpiderMoveLight(next1, m2.from.column, m2.from.cardPos, m2.to.column);
        const gain2 = evaluateSpiderBoard(next2) - baseEval;
        if (gain2 > best2Gain) best2Gain = gain2;
        checked += 1;
        if (checked >= 24) break;
      }
    }

    // Penalize splitting a same-suit run unless 2-ply gain is genuinely large (completes run / huge combo)
    let finalScore = Math.round(immediateGain * 0.55 + best2Gain * 0.45);
    if (m.splitsRun && !next1.completesRun && best2Gain < 260) {
      continue;
    }
    if (next1.completesRun) finalScore += 4000;
    if (m.sameSuit) finalScore += 60;
    if (m.revealsHidden) finalScore += 45;
    if (m.clearsColumn) finalScore += 55;

    scored.push({
      ...m,
      completesRun: next1.completesRun,
      netGain: best2Gain,
      score: finalScore,
    });
  }

  // Keep moves that genuinely improve the board (or allow a minimal rescue move when stock is empty)
  const positive = scored.filter((c) => c.netGain > 0 || c.completesRun || c.revealsHidden || c.sameSuit || c.clearsColumn);
  const hasEmptyColumn = state.cascades.some((cascade) => cascade.length === 0);

  if (positive.length > 0) {
    positive.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (Number(b.completesRun) !== Number(a.completesRun)) return Number(b.completesRun) - Number(a.completesRun);
      if (Number(b.sameSuit) !== Number(a.sameSuit)) return Number(b.sameSuit) - Number(a.sameSuit);
      if (Number(b.revealsHidden) !== Number(a.revealsHidden)) return Number(b.revealsHidden) - Number(a.revealsHidden);
      if (b.length !== a.length) return b.length - a.length;
      if (a.from.column !== b.from.column) return a.from.column - b.from.column;
      return a.to.column - b.to.column;
    });
    return positive.slice(0, maxCount);
  }

  // No positive move: if dealing is legal, recommend dealing a fresh row!
  if (state.stock.length > 0 && !hasEmptyColumn) {
    return [{
      stock: true,
      remainingRounds: state.stock.length / STOCK_ROUND_SIZE,
      reason: '当前暂无更优走法，建议点「发牌」发一轮新牌',
    }];
  }

  // Otherwise if stock exists but an empty column blocks dealing, suggest filling an empty column
  if (scored.length > 0) {
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, maxCount);
  }

  return [];
}

/**
 * Best legal move for the hint button / tests. Powered by 2-ply Beam Search
 * board evaluation, falling back to a stock hint when no improving move exists
 * and dealing is legal (no empty columns).
 */
export function findHint(state) {
  const ranked = findHintsRanked(state, 1);
  return ranked.length > 0 ? ranked[0] : null;
}

/* ------------------------------------------------------------------ *
 * In-place helpers (called on cloned states)
 * ------------------------------------------------------------------ */

function collectRunsInPlace(state, events) {
  const collected = [];
  let guard = 0;
  while (guard < 8) {
    guard += 1;
    let found = null;
    for (let column = 0; column < COLUMN_COUNT; column += 1) {
      const start = findCompletedRun(state, column);
      if (start !== null) {
        found = { column, start };
        break;
      }
    }
    if (!found) break;

    const cascade = state.cascades[found.column];
    const run = cascade.splice(found.start, COMPLETE_RUN_LENGTH);
    const before = state.faceUp[found.column];
    const remainingLength = cascade.length;
    let nextUp = before - COMPLETE_RUN_LENGTH;
    let revealed = false;
    // Removing the run only exposes a hidden card when every card that was
    // visible has been removed. If another face-up card remains above the
    // run, the newly exposed top card was already visible.
    if (remainingLength > 0 && nextUp === 0) {
      nextUp = 1;
      revealed = true;
    }
    state.faceUp[found.column] = Math.max(0, Math.min(remainingLength, nextUp));
    state.collectedRuns.push(run);
    state.completedRuns = state.collectedRuns.length;
    collected.push({ column: found.column, cards: run.slice(), revealed });
  }

  if (collected.length > 0) {
    events.push({
      type: 'RUN_COMPLETED',
      count: collected.length,
      runs: collected,
      completedRuns: state.completedRuns,
    });
  }
  return collected;
}

function finishIfWon(state, events) {
  if (state.completedRuns === 8 && state.status !== 'won') {
    const firstWin = !state.winReported;
    state.status = 'won';
    state.winReported = true;
    state.wins += 1;
    events.push({
      type: 'WON',
      firstWin,
      moves: state.moves,
      elapsedMs: state.elapsedMs,
      wins: state.wins,
      completedRuns: state.completedRuns,
    });
  }
}

function executeMove(state, source, destination) {
  const next = cloneState(state);
  pushSnapshot(next, snapshotOf(state));

  const fromColumn = source.from.column;
  const sourceCascade = next.cascades[fromColumn];
  sourceCascade.splice(sourceCascade.length - source.cards.length, source.cards.length);
  const remainingLength = sourceCascade.length;
  let nextUp = next.faceUp[fromColumn] - source.cards.length;
  let revealed = false;
  // A partial run leaves an already face-up card on top; only removing the
  // entire visible suffix uncovers a hidden card.
  if (remainingLength > 0 && nextUp === 0) {
    nextUp = 1;
    revealed = true;
  }
  next.faceUp[fromColumn] = Math.max(0, Math.min(remainingLength, nextUp));

  const toColumn = destination.column;
  next.cascades[toColumn].push(...source.cards);
  next.faceUp[toColumn] += source.cards.length;
  next.moves += 1;

  const events = [
    {
      type: 'MOVED',
      from: source.from,
      to: { column: toColumn },
      cards: source.cards.slice(),
      count: source.cards.length,
      revealed,
      moves: next.moves,
    },
  ];

  collectRunsInPlace(next, events);
  finishIfWon(next, events);
  return { state: next, events };
}

/* ------------------------------------------------------------------ *
 * Command execution
 * ------------------------------------------------------------------ */

function dispatchSmartTap(state, command) {
  if (state.status === 'won') return { state, events: [{ type: 'GAME_ENDED' }] };
  const location = isPlainObject(command.location) ? command.location : command;
  const run = getMovableRun(state, location);
  if (!run) {
    return {
      state,
      events: [{ type: 'INVALID_TAP', reason: '只能移动同花色的连续降序牌段' }],
    };
  }
  const destination = findBestDestination(state, run);
  if (!destination || destination.score <= 0) {
    return {
      state,
      events: [{ type: 'NO_LEGAL_MOVE', from: run.from, cards: run.cards.slice() }],
    };
  }
  return executeMove(state, run, destination.to);
}

function dispatchExplicitMove(state, command) {
  if (state.status === 'won') return { state, events: [{ type: 'GAME_ENDED' }] };
  const check = validateMove(state, command.from, command.to);
  if (!check.ok) {
    return { state, events: [{ type: 'INVALID_MOVE', reason: check.reason }] };
  }
  return executeMove(state, check.source, command.to);
}

function dispatchDeal(state) {
  if (state.status === 'won') return { state, events: [{ type: 'GAME_ENDED' }] };
  if (state.stock.length === 0) {
    return { state, events: [{ type: 'NO_STOCK', reason: '库存已经发完' }] };
  }
  const emptyColumns = [];
  for (let column = 0; column < COLUMN_COUNT; column += 1) {
    if (state.cascades[column].length === 0) emptyColumns.push(column);
  }
  if (emptyColumns.length > 0) {
    return {
      state,
      events: [
        {
          type: 'DEAL_BLOCKED',
          reason: '请先填补空列后再发牌',
          emptyColumns,
        },
      ],
    };
  }

  const next = cloneState(state);
  pushSnapshot(next, snapshotOf(state));
  const round = next.stock.splice(0, STOCK_ROUND_SIZE);
  for (let column = 0; column < COLUMN_COUNT; column += 1) {
    next.cascades[column].push(round[column]);
    next.faceUp[column] += 1;
  }
  next.deals += 1;

  const events = [
    {
      type: 'DEALT',
      count: STOCK_ROUND_SIZE,
      cards: round.slice(),
      remainingRounds: next.stock.length / STOCK_ROUND_SIZE,
      remainingCards: next.stock.length,
      deals: next.deals,
    },
  ];
  collectRunsInPlace(next, events);
  finishIfWon(next, events);
  return { state: next, events };
}

function dispatchUndo(state) {
  if (state.undoStack.length === 0) {
    return { state, events: [{ type: 'UNDO_EMPTY', reason: '没有可撤回的步骤' }] };
  }
  const next = cloneState(state);
  const previous = next.undoStack.pop();
  next.cascades = previous.cascades.map((cascade) => cascade.slice());
  next.faceUp = previous.faceUp.slice();
  next.stock = previous.stock.slice();
  next.completedRuns = previous.completedRuns;
  next.collectedRuns = previous.collectedRuns.map((run) => run.slice());
  next.status = 'playing';
  next.moves = previous.moves;
  next.deals = previous.deals;
  next.undoCount += 1;
  if (state.status === 'won') {
    next.wins = Math.max(0, state.wins - 1);
  }

  return {
    state: next,
    events: [
      {
        type: 'UNDONE',
        remainingUndos: next.undoStack.length,
        completedRuns: next.completedRuns,
        moves: next.moves,
        deals: next.deals,
      },
    ],
  };
}

function hasProgress(state) {
  return state.moves > 0 || state.deals > 0 || state.completedRuns > 0;
}

function resetWithState(state, options = {}) {
  const mode = options.mode === undefined ? state.mode : normalizeMode(options.mode);
  const seed = options.seed === undefined ? state.dealSeed : normalizeSeed(options.seed);
  const gamesPlayed = state.gamesPlayed + (hasProgress(state) ? 1 : 0);
  return createInitialSpiderState({
    seed,
    mode,
    interaction: state.interaction,
    wins: state.wins,
    gamesPlayed,
  });
}

/* ------------------------------------------------------------------ *
 * Public dispatcher
 * ------------------------------------------------------------------ */

export function dispatchSpiderCommand(state, command) {
  if (!isPlainObject(state) || state.v !== STATE_VERSION) {
    throw new Error('Invalid Spider state');
  }
  if (!isPlainObject(command) || typeof command.type !== 'string') {
    throw new Error('Invalid Spider command');
  }

  switch (command.type) {
    case 'SMART_TAP':
      return dispatchSmartTap(state, command);

    case 'MOVE':
      return dispatchExplicitMove(state, command);

    case 'DEAL':
      return dispatchDeal(state);

    case 'HINT': {
      if (state.status === 'won') return { state, events: [{ type: 'GAME_ENDED' }] };
      const hint = findHint(state);
      if (!hint) return { state, events: [{ type: 'HINT_NONE' }] };
      if (hint.stock) {
        return { state, events: [{ type: 'HINT_STOCK', hint }] };
      }
      return { state, events: [{ type: 'HINT_SHOWN', hint }] };
    }

    case 'UNDO':
      return dispatchUndo(state);

    case 'SET_MODE': {
      const mode = Number(command.mode);
      if (!VALID_MODES.includes(mode)) throw new Error(`Unknown Spider mode: ${command.mode}`);
      if (state.mode === mode) return { state, events: [] };
      const next = resetWithState(state, { mode });
      return {
        state: next,
        events: [{ type: 'MODE_SET', mode: next.mode, dealSeed: next.dealSeed }],
      };
    }

    case 'SET_INTERACTION': {
      if (!VALID_INTERACTION_SET.has(command.interaction)) {
        throw new Error(`Unknown Spider interaction: ${command.interaction}`);
      }
      if (state.interaction === command.interaction) return { state, events: [] };
      const next = cloneState(state);
      next.interaction = command.interaction;
      return {
        state: next,
        events: [{ type: 'INTERACTION_SET', interaction: next.interaction }],
      };
    }

    case 'REPLAY_DEAL': {
      const next = resetWithState(state);
      return {
        state: next,
        events: [{ type: 'DEAL_REPLAYED', dealSeed: next.dealSeed, mode: next.mode }],
      };
    }

    case 'NEW_GAME': {
      const seed = command.seed === undefined
        ? (state.dealSeed + 0x9e3779b9) >>> 0
        : normalizeSeed(command.seed);
      const next = resetWithState(state, { seed });
      return {
        state: next,
        events: [{ type: 'GAME_RESET', dealSeed: next.dealSeed, mode: next.mode }],
      };
    }

    case 'TICK_ELAPSED': {
      const delta = Number(command.deltaMs);
      if (state.status !== 'playing' || !Number.isFinite(delta) || delta <= 0) {
        return { state, events: [] };
      }
      const next = cloneState(state);
      next.elapsedMs = Math.min(
        Number.MAX_SAFE_INTEGER,
        state.elapsedMs + Math.max(0, Math.floor(delta)),
      );
      return { state: next, events: [{ type: 'ELAPSED_TICK', elapsedMs: next.elapsedMs }] };
    }

    default:
      throw new Error(`Unknown Spider command: ${command.type}`);
  }
}
