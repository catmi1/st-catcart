/**
 * Pure JSON FreeCell (空当接龙) engine.
 *
 * The complete game lives in one plain JSON-serializable state object. Every
 * command returns `{ state, events }` and never mutates the input, so saves,
 * undo snapshots and headless stress tests all share one deterministic model.
 *
 * Cards are encoded as integers 0..51:
 *   suit = Math.floor(card / 13)  (0 ♠, 1 ♥, 2 ♣, 3 ♦)
 *   rank = (card % 13) + 1        (1 A .. 13 K)
 *
 * Deals are deterministic: a uint32 mulberry32 stream seeded by `dealSeed`
 * drives a Fisher-Yates shuffle of a fresh 52-card deck.
 */

export const STATE_VERSION = 1;
export const CARD_COUNT = 52;
export const CASCADE_COUNT = 8;
export const FREECELL_COUNT = 4;
export const FOUNDATION_COUNT = 4;
export const MAX_UNDO_HISTORY = 50;

const VALID_MODES = new Set(['smart', 'manual']);
const VALID_STATUS = new Set(['playing', 'won']);
const SUIT_GLYPHS = ['♠', '♥', '♣', '♦'];
const RANK_LABELS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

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

function isCard(value) {
  return Number.isInteger(value) && value >= 0 && value < CARD_COUNT;
}

function normalizeSeed(seed) {
  if (seed === undefined || seed === null || !Number.isFinite(Number(seed))) {
    return Date.now() >>> 0;
  }
  return Number(seed) >>> 0;
}

/* ------------------------------------------------------------------ *
 * Card helpers
 * ------------------------------------------------------------------ */

export function cardSuit(card) {
  return Math.floor(card / 13);
}

export function cardRank(card) {
  return (card % 13) + 1;
}

export function cardColor(card) {
  const suit = cardSuit(card);
  return suit === 0 || suit === 2 ? 'black' : 'red';
}

export function formatCardLabel(card) {
  if (!isCard(card)) return '?';
  return `${RANK_LABELS[cardRank(card) - 1]}${SUIT_GLYPHS[cardSuit(card)]}`;
}

/**
 * True when `topCard` may be placed onto `bottomCard` on a cascade:
 * one rank lower and the opposite color.
 */
export function canStackOnCascade(topCard, bottomCard) {
  if (!isCard(topCard) || !isCard(bottomCard)) return false;
  return (
    cardColor(topCard) !== cardColor(bottomCard) &&
    cardRank(topCard) + 1 === cardRank(bottomCard)
  );
}

/**
 * Supermove capacity.
 *
 * A non-empty destination may use every empty column as a helper. An empty
 * destination cascade itself is the place the run lands, so it must NOT be
 * counted as a helper: `(1 + freeCells) * 2 ** max(0, emptyCascades - 1)`.
 */
export function maxMovableCards(
  emptyFreeCells,
  emptyCascades,
  intoEmptyCascade = false,
) {
  const freeCells = Math.max(0, Math.floor(Number(emptyFreeCells) || 0));
  const cascades = Math.max(0, Math.floor(Number(emptyCascades) || 0));
  if (intoEmptyCascade) {
    return (1 + freeCells) * 2 ** Math.max(0, cascades - 1);
  }
  return (1 + freeCells) * 2 ** cascades;
}

/**
 * A position is trivially winnable when every cascade is strictly descending
 * in rank from its base to its top. No card is ever trapped behind a lower
 * rank, so repeated foundation moves always drain the board.
 */
export function isTriviallyWinnable(state) {
  if (!isPlainObject(state) || !Array.isArray(state.cascades)) return false;
  if (state.cascades.length !== CASCADE_COUNT) return false;
  for (const cascade of state.cascades) {
    if (!Array.isArray(cascade)) return false;
    for (let i = 1; i < cascade.length; i += 1) {
      if (!isCard(cascade[i - 1]) || !isCard(cascade[i])) return false;
      if (cardRank(cascade[i - 1]) <= cardRank(cascade[i])) return false;
    }
    if (cascade.length === 1 && !isCard(cascade[0])) return false;
  }
  return true;
}

/* ------------------------------------------------------------------ *
 * Deterministic deal
 * ------------------------------------------------------------------ */

function nextRandom(rngState) {
  const nextState = (rngState + 0x6d2b79f5) >>> 0;
  let t = nextState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return {
    rngState: nextState,
    value: ((t ^ (t >>> 14)) >>> 0) / 4294967296,
  };
}

export function dealCascades(dealSeed) {
  const seed = normalizeSeed(dealSeed);
  const deck = Array.from({ length: CARD_COUNT }, (_, index) => index);
  let rngState = seed;
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const roll = nextRandom(rngState);
    rngState = roll.rngState;
    const j = Math.floor(roll.value * (i + 1));
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  const cascades = Array.from({ length: CASCADE_COUNT }, () => []);
  for (let i = 0; i < deck.length; i += 1) {
    cascades[i % CASCADE_COUNT].push(deck[i]);
  }
  return cascades;
}

/* ------------------------------------------------------------------ *
 * Creation
 * ------------------------------------------------------------------ */

export function createInitialFreecellState(options = {}) {
  const dealSeed = normalizeSeed(options.seed ?? options.dealSeed);
  const mode = VALID_MODES.has(options.mode) ? options.mode : 'smart';
  const autoSafe = typeof options.autoSafe === 'boolean' ? options.autoSafe : true;
  const wins = isNonNegativeInt(options.wins) ? options.wins : 0;
  const gamesPlayed = isNonNegativeInt(options.gamesPlayed) ? options.gamesPlayed : 0;

  return {
    v: STATE_VERSION,
    dealSeed,
    freecells: new Array(FREECELL_COUNT).fill(null),
    foundations: new Array(FOUNDATION_COUNT).fill(0),
    cascades: dealCascades(dealSeed),
    status: 'playing',
    mode,
    autoSafe,
    moves: 0,
    undoCount: 0,
    wins,
    gamesPlayed,
    elapsedMs: 0,
    undoStack: [],
  };
}

/* ------------------------------------------------------------------ *
 * Validation
 * ------------------------------------------------------------------ */

function cardsConserved(freecells, foundations, cascades) {
  if (!Array.isArray(freecells) || freecells.length !== FREECELL_COUNT) return false;
  if (!Array.isArray(foundations) || foundations.length !== FOUNDATION_COUNT) return false;
  if (!Array.isArray(cascades) || cascades.length !== CASCADE_COUNT) return false;

  const seen = new Uint8Array(CARD_COUNT);
  let count = 0;

  function add(card) {
    if (!isCard(card) || seen[card]) return false;
    seen[card] = 1;
    count += 1;
    return true;
  }

  for (let suit = 0; suit < FOUNDATION_COUNT; suit += 1) {
    const height = foundations[suit];
    if (!Number.isInteger(height) || height < 0 || height > 13) return false;
    for (let rankIndex = 0; rankIndex < height; rankIndex += 1) {
      if (!add(suit * 13 + rankIndex)) return false;
    }
  }
  for (const card of freecells) {
    if (card === null) continue;
    if (!add(card)) return false;
  }
  for (const cascade of cascades) {
    if (!Array.isArray(cascade)) return false;
    for (const card of cascade) {
      if (!add(card)) return false;
    }
  }
  return count === CARD_COUNT;
}

function isValidSnapshot(snapshot) {
  if (!isPlainObject(snapshot)) return false;
  if (!isNonNegativeInt(snapshot.moves)) return false;
  return cardsConserved(snapshot.freecells, snapshot.foundations, snapshot.cascades);
}

export function isValidFreecellState(raw) {
  if (!isPlainObject(raw)) return false;
  if (raw.v !== STATE_VERSION) return false;
  if (!isUint32(raw.dealSeed)) return false;
  if (!isValidSnapshot(raw)) return false;
  if (!VALID_STATUS.has(raw.status)) return false;
  if (!VALID_MODES.has(raw.mode)) return false;
  if (typeof raw.autoSafe !== 'boolean') return false;
  if (!isNonNegativeInt(raw.moves)) return false;
  if (!isNonNegativeInt(raw.undoCount)) return false;
  if (!isNonNegativeInt(raw.wins)) return false;
  if (!isNonNegativeInt(raw.gamesPlayed)) return false;
  if (!isNonNegativeInt(raw.elapsedMs)) return false;
  if (!Array.isArray(raw.undoStack) || raw.undoStack.length > MAX_UNDO_HISTORY) return false;

  const foundationTotal = raw.foundations.reduce((sum, value) => sum + value, 0);
  if (raw.status === 'won' && foundationTotal !== CARD_COUNT) return false;
  if (raw.status === 'playing' && foundationTotal === CARD_COUNT) return false;

  let prevMoves = -1;
  for (const snapshot of raw.undoStack) {
    if (!isValidSnapshot(snapshot)) return false;
    const snapFoundTotal = snapshot.foundations.reduce((sum, value) => sum + value, 0);
    if (snapFoundTotal === CARD_COUNT) return false;
    if (snapshot.moves > raw.moves || snapshot.moves < prevMoves) return false;
    prevMoves = snapshot.moves;
  }
  return true;
}

/* ------------------------------------------------------------------ *
 * Movement helpers
 * ------------------------------------------------------------------ */

function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

function snapshotOf(state) {
  return {
    freecells: state.freecells.slice(),
    foundations: state.foundations.slice(),
    cascades: state.cascades.map((cascade) => cascade.slice()),
    moves: state.moves,
  };
}

function pushSnapshot(state, snapshot) {
  state.undoStack.push(snapshot);
  if (state.undoStack.length > MAX_UNDO_HISTORY) {
    state.undoStack.splice(0, state.undoStack.length - MAX_UNDO_HISTORY);
  }
}

function emptyFreeCellCount(state) {
  return state.freecells.reduce((count, card) => count + (card === null ? 1 : 0), 0);
}

function emptyCascadeCount(state) {
  return state.cascades.reduce((count, cascade) => count + (cascade.length === 0 ? 1 : 0), 0);
}

/**
 * Resolve a movable ordered alternating-color tail. `cardPos` defaults to the
 * top card. Returns `{ cards, from }` or null when the position is not a
 * legal tail (or the slot/column is empty).
 */
export function getMovableTail(state, location) {
  if (!isPlainObject(state) || !isPlainObject(location)) return null;
  const zone = location.zone;
  const index = location.index;
  if (!Number.isInteger(index)) return null;

  if (zone === 'freecell') {
    if (index < 0 || index >= FREECELL_COUNT) return null;
    if (!Array.isArray(state.freecells)) return null;
    const card = state.freecells[index];
    if (!isCard(card)) return null;
    return { cards: [card], from: { zone: 'freecell', index } };
  }

  if (zone === 'cascade') {
    if (index < 0 || index >= CASCADE_COUNT) return null;
    if (!Array.isArray(state.cascades) || !Array.isArray(state.cascades[index])) return null;
    const cascade = state.cascades[index];
    if (cascade.length === 0) return null;
    const cardPos =
      location.cardPos === undefined || location.cardPos === null
        ? cascade.length - 1
        : location.cardPos;
    if (!Number.isInteger(cardPos) || cardPos < 0 || cardPos >= cascade.length) return null;
    for (let i = cardPos; i < cascade.length - 1; i += 1) {
      if (!isCard(cascade[i]) || !isCard(cascade[i + 1])) return null;
      // cascade[i + 1] sits on top of cascade[i]; the upper card must be one
      // rank lower and the opposite color.
      if (!canStackOnCascade(cascade[i + 1], cascade[i])) return null;
    }
    return {
      cards: cascade.slice(cardPos),
      from: { zone: 'cascade', index, cardPos },
    };
  }

  return null;
}

function foundationMoveLegal(state, card, foundationIndex) {
  if (!isCard(card)) return false;
  if (foundationIndex !== cardSuit(card)) return false;
  return state.foundations[foundationIndex] === cardRank(card) - 1;
}

function targetCascadeLegal(state, cards, destinationIndex) {
  if (destinationIndex < 0 || destinationIndex >= CASCADE_COUNT) return false;
  const destination = state.cascades[destinationIndex];
  if (!Array.isArray(destination)) return false;
  const emptyFree = emptyFreeCellCount(state);
  const emptyCascades = emptyCascadeCount(state);
  if (destination.length === 0) {
    return cards.length <= maxMovableCards(emptyFree, emptyCascades, true);
  }
  const bottom = destination[destination.length - 1];
  if (!isCard(bottom) || !canStackOnCascade(cards[0], bottom)) return false;
  return cards.length <= maxMovableCards(emptyFree, emptyCascades, false);
}

/**
 * Validate an explicit destination. Returns `{ ok: true }` or
 * `{ ok: false, reason }`.
 */
export function validateFreecellDestination(state, source, destination) {
  const cards = source?.cards;
  if (!Array.isArray(cards) || cards.length === 0) {
    return { ok: false, reason: '没有可移动的牌' };
  }
  if (!isPlainObject(destination) || !Number.isInteger(destination.index)) {
    return { ok: false, reason: '目标位置无效' };
  }
  const zone = destination.zone;
  const index = destination.index;

  if (zone === 'freecell') {
    if (index < 0 || index >= FREECELL_COUNT) {
      return { ok: false, reason: '空当位置无效' };
    }
    if (cards.length !== 1) return { ok: false, reason: '空当只能放一张牌' };
    if (source.from.zone !== 'cascade') return { ok: false, reason: '空当之间不能移牌' };
    if (state.freecells[index] !== null) return { ok: false, reason: '该空当已被占用' };
    return { ok: true };
  }

  if (zone === 'foundation') {
    if (index < 0 || index >= FOUNDATION_COUNT) {
      return { ok: false, reason: '收牌区位置无效' };
    }
    if (cards.length !== 1) return { ok: false, reason: '收牌区只能收一张牌' };
    if (index !== cardSuit(cards[0])) return { ok: false, reason: '花色不匹配' };
    if (!foundationMoveLegal(state, cards[0], index)) {
      return { ok: false, reason: '收牌顺序不连续' };
    }
    return { ok: true };
  }

  if (zone === 'cascade') {
    if (index < 0 || index >= CASCADE_COUNT) {
      return { ok: false, reason: '牌列位置无效' };
    }
    if (source.from.zone === 'cascade' && source.from.index === index) {
      return { ok: false, reason: '不能移回原来的牌列' };
    }
    if (!targetCascadeLegal(state, cards, index)) {
      return { ok: false, reason: 'Supermove 长度或牌序不合法' };
    }
    return { ok: true };
  }

  return { ok: false, reason: '未知目标区域' };
}

/* ------------------------------------------------------------------ *
 * Automatic safe foundation moves
 * ------------------------------------------------------------------ */

function oppositeFoundationsMin(state, card) {
  if (cardColor(card) === 'black') {
    return Math.min(state.foundations[1], state.foundations[3]);
  }
  return Math.min(state.foundations[0], state.foundations[2]);
}

function isSafeForAutoFoundation(state, card) {
  const rank = cardRank(card);
  if (rank <= 2) return true;
  return oppositeFoundationsMin(state, card) >= rank - 1;
}

function safeFoundationCandidate(state, card) {
  if (!isCard(card)) return false;
  const suit = cardSuit(card);
  if (state.foundations[suit] !== cardRank(card) - 1) return false;
  return isSafeForAutoFoundation(state, card);
}

function moveCardToFoundationInPlace(state, card, source) {
  if (source.zone === 'freecell') {
    state.freecells[source.index] = null;
  } else {
    state.cascades[source.index].pop();
  }
  state.foundations[cardSuit(card)] += 1;
}

/**
 * Mutates a cloned state, moving safe accessible cards to foundations.
 * Returns the ordered list of `{ card, source }` moves for event emission.
 */
function applySafeAutoFoundations(state) {
  const moves = [];
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (let i = 0; i < FREECELL_COUNT; i += 1) {
      const card = state.freecells[i];
      if (card !== null && safeFoundationCandidate(state, card)) {
        moveCardToFoundationInPlace(state, card, { zone: 'freecell', index: i });
        moves.push({ card, source: { zone: 'freecell', index: i } });
        progressed = true;
        break;
      }
    }
    if (progressed) continue;
    for (let i = 0; i < CASCADE_COUNT; i += 1) {
      const cascade = state.cascades[i];
      if (cascade.length === 0) continue;
      const card = cascade[cascade.length - 1];
      if (safeFoundationCandidate(state, card)) {
        moveCardToFoundationInPlace(state, card, { zone: 'cascade', index: i });
        moves.push({ card, source: { zone: 'cascade', index: i } });
        progressed = true;
        break;
      }
    }
  }
  return moves;
}

/* ------------------------------------------------------------------ *
 * Command execution
 * ------------------------------------------------------------------ */

function isWonState(state) {
  return state.foundations.every((height) => height === 13);
}

function winEvent(state) {
  return {
    type: 'WON',
    moves: state.moves,
    elapsedMs: state.elapsedMs,
    wins: state.wins,
  };
}

function executeMove(state, source, destination) {
  const next = cloneState(state);
  pushSnapshot(next, snapshotOf(state));

  if (source.from.zone === 'freecell') {
    next.freecells[source.from.index] = null;
  } else {
    next.cascades[source.from.index].splice(
      next.cascades[source.from.index].length - source.cards.length,
      source.cards.length,
    );
  }

  if (destination.zone === 'freecell') {
    next.freecells[destination.index] = source.cards[0];
  } else if (destination.zone === 'foundation') {
    next.foundations[destination.index] += 1;
  } else {
    next.cascades[destination.index].push(...source.cards);
  }

  next.moves = state.moves + 1;

  const events = [
    {
      type: 'MOVED',
      from: source.from,
      to: { zone: destination.zone, index: destination.index },
      cards: source.cards.slice(),
      moves: next.moves,
    },
  ];

  const autoMoves = next.autoSafe ? applySafeAutoFoundations(next) : [];
  if (autoMoves.length > 0) {
    events.push({ type: 'AUTO_FOUNDATION', moves: autoMoves });
  }

  if (isWonState(next)) {
    next.status = 'won';
    next.wins = state.wins + 1;
    events.push(winEvent(next));
  }

  return { state: next, events };
}

function invalidLocationEvent(state, location) {
  if (!isPlainObject(location) || !Number.isInteger(location.index)) {
    return { type: 'INVALID_TAP', reason: '位置无效' };
  }
  if (location.zone === 'freecell') {
    if (location.index < 0 || location.index >= FREECELL_COUNT) {
      return { type: 'INVALID_TAP', reason: '空当位置无效' };
    }
    if (state.freecells[location.index] === null) {
      return { type: 'INVALID_TAP', reason: '空当没有牌' };
    }
  } else if (location.zone === 'cascade') {
    if (location.index < 0 || location.index >= CASCADE_COUNT) {
      return { type: 'INVALID_TAP', reason: '牌列位置无效' };
    }
    if (!Array.isArray(state.cascades[location.index]) || state.cascades[location.index].length === 0) {
      return { type: 'INVALID_TAP', reason: '牌列没有牌' };
    }
  } else {
    return { type: 'INVALID_TAP', reason: '未知区域' };
  }
  return { type: 'INVALID_TAP', reason: '这叠牌不是连续尾段' };
}

function chooseSmartDestination(state, source) {
  const cards = source.cards;
  const len = cards.length;
  const emptyFree = emptyFreeCellCount(state);
  const emptyCascades = emptyCascadeCount(state);

  if (len === 1) {
    const card = cards[0];
    if (foundationMoveLegal(state, card, cardSuit(card))) {
      return { zone: 'foundation', index: cardSuit(card) };
    }
    for (let i = 0; i < CASCADE_COUNT; i += 1) {
      const destination = state.cascades[i];
      if (destination.length === 0) continue;
      if (canStackOnCascade(card, destination[destination.length - 1])) {
        return { zone: 'cascade', index: i };
      }
    }
    const sourceColumnLength =
      source.from.zone === 'cascade' ? state.cascades[source.from.index].length : 0;
    if (source.from.zone === 'freecell' || sourceColumnLength > 1) {
      for (let i = 0; i < CASCADE_COUNT; i += 1) {
        if (state.cascades[i].length === 0) return { zone: 'cascade', index: i };
      }
    }
    if (source.from.zone === 'cascade') {
      for (let i = 0; i < FREECELL_COUNT; i += 1) {
        if (state.freecells[i] === null) return { zone: 'freecell', index: i };
      }
    }
    return null;
  }

  if (len <= maxMovableCards(emptyFree, emptyCascades, false)) {
    for (let i = 0; i < CASCADE_COUNT; i += 1) {
      const destination = state.cascades[i];
      if (destination.length === 0) continue;
      if (canStackOnCascade(cards[0], destination[destination.length - 1])) {
        return { zone: 'cascade', index: i };
      }
    }
  }
  // A run already sitting at the base of a column gains nothing from hopping
  // to another empty column; only a run that uncovers cards may do so.
  const sourceAtBase = source.from.zone === 'cascade' && source.from.cardPos === 0;
  if (!sourceAtBase && len <= maxMovableCards(emptyFree, emptyCascades, true)) {
    for (let i = 0; i < CASCADE_COUNT; i += 1) {
      if (state.cascades[i].length === 0) return { zone: 'cascade', index: i };
    }
  }
  return null;
}

// With a free slot or an empty column there is always a legal single-card
// move. Once both are full, supermove capacity is exactly one. Check every
// exposed card with the same destination rules used by smart taps.
export function isFreecellStuck(state) {
  if (state.status !== 'playing' || emptyFreeCellCount(state) || emptyCascadeCount(state)) return false;
  for (const [zone, slots] of [['cascade', state.cascades], ['freecell', state.freecells]]) {
    for (let index = 0; index < slots.length; index++) {
      const source = getMovableTail(state, { zone, index });
      if (chooseSmartDestination(state, source)) return false;
    }
  }
  return true;
}

function dispatchSmartTap(state, command) {
  if (state.status === 'won') return { state, events: [] };

  const location = command.location;
  const source = getMovableTail(state, location);
  if (!source) {
    return { state, events: [invalidLocationEvent(state, location)] };
  }
  const destination = chooseSmartDestination(state, source);
  if (!destination) {
    return { state, events: [{ type: 'NO_LEGAL_MOVE', from: source.from, cards: source.cards.slice() }] };
  }
  const check = validateFreecellDestination(state, source, destination);
  if (!check.ok) {
    return { state, events: [{ type: 'NO_LEGAL_MOVE', from: source.from, cards: source.cards.slice() }] };
  }
  return executeMove(state, source, destination);
}

function dispatchExplicitMove(state, command) {
  if (state.status === 'won') return { state, events: [{ type: 'GAME_ENDED' }] };

  const source = getMovableTail(state, command.from);
  if (!source) {
    return {
      state,
      events: [{ type: 'INVALID_MOVE', reason: '来源不是可移动的连续尾段' }],
    };
  }
  const check = validateFreecellDestination(state, source, command.to);
  if (!check.ok) {
    return { state, events: [{ type: 'INVALID_MOVE', reason: check.reason }] };
  }
  return executeMove(state, source, command.to);
}

function findNextFoundationCard(state) {
  let best = null;
  const consider = (card, source) => {
    if (!isCard(card)) return;
    const suit = cardSuit(card);
    if (state.foundations[suit] !== cardRank(card) - 1) return;
    if (!best || cardRank(card) < cardRank(best.card)) {
      best = { card, source };
    }
  };
  for (let i = 0; i < FREECELL_COUNT; i += 1) {
    consider(state.freecells[i], { zone: 'freecell', index: i });
  }
  for (let i = 0; i < CASCADE_COUNT; i += 1) {
    const cascade = state.cascades[i];
    if (cascade.length > 0) consider(cascade[cascade.length - 1], { zone: 'cascade', index: i });
  }
  return best;
}

function dispatchAutoComplete(state) {
  if (state.status === 'won') return { state, events: [{ type: 'GAME_ENDED' }] };
  if (!isTriviallyWinnable(state)) {
    return { state, events: [{ type: 'AUTO_COMPLETE_UNAVAILABLE' }] };
  }

  const next = cloneState(state);
  pushSnapshot(next, snapshotOf(state));
  const movedCards = [];
  for (let guard = 0; guard < CARD_COUNT + 1; guard += 1) {
    if (isWonState(next)) break;
    const candidate = findNextFoundationCard(next);
    if (!candidate) break;
    moveCardToFoundationInPlace(next, candidate.card, candidate.source);
    movedCards.push(candidate.card);
  }

  if (!isWonState(next)) {
    return { state, events: [{ type: 'AUTO_COMPLETE_UNAVAILABLE' }] };
  }

  next.moves = state.moves + 1;
  next.status = 'won';
  next.wins = state.wins + 1;
  return {
    state: next,
    events: [
      { type: 'AUTO_COMPLETED', movedCards: movedCards.slice(), count: movedCards.length },
      winEvent(next),
    ],
  };
}

function dispatchUndo(state) {
  if (state.status === 'won') return { state, events: [{ type: 'GAME_ENDED' }] };
  if (state.undoStack.length === 0) return { state, events: [{ type: 'UNDO_EMPTY' }] };

  const next = cloneState(state);
  const previous = next.undoStack.pop();
  next.freecells = previous.freecells.slice();
  next.foundations = previous.foundations.slice();
  next.cascades = previous.cascades.map((cascade) => cascade.slice());
  next.moves = previous.moves;
  next.status = 'playing';
  next.undoCount += 1;

  return {
    state: next,
    events: [{ type: 'UNDONE', remainingUndos: next.undoStack.length }],
  };
}

function resetWithSeed(state, seed, options = {}) {
  const gamesPlayed =
    state.gamesPlayed + (options.incrementGamesPlayed && (state.moves > 0 || state.status === 'won') ? 1 : 0);
  return createInitialFreecellState({
    seed,
    mode: state.mode,
    autoSafe: state.autoSafe,
    wins: state.wins,
    gamesPlayed,
  });
}

/* ------------------------------------------------------------------ *
 * Public dispatcher
 * ------------------------------------------------------------------ */

export function dispatchFreecellCommand(state, command) {
  if (!isPlainObject(state) || state.v !== STATE_VERSION) {
    throw new Error('Invalid FreeCell state');
  }
  if (!isPlainObject(command) || typeof command.type !== 'string') {
    throw new Error('Invalid FreeCell command');
  }

  switch (command.type) {
    case 'SMART_TAP':
      return dispatchSmartTap(state, command);

    case 'MOVE':
      return dispatchExplicitMove(state, command);

    case 'AUTO_COMPLETE':
      return dispatchAutoComplete(state);

    case 'UNDO':
      return dispatchUndo(state);

    case 'SET_MODE': {
      if (!VALID_MODES.has(command.mode)) throw new Error(`Unknown FreeCell mode: ${command.mode}`);
      if (state.mode === command.mode) return { state, events: [] };
      const next = cloneState(state);
      next.mode = command.mode;
      return { state: next, events: [{ type: 'MODE_SET', mode: next.mode }] };
    }

    case 'SET_AUTO_SAFE': {
      if (typeof command.autoSafe !== 'boolean') {
        throw new Error('SET_AUTO_SAFE requires a boolean autoSafe');
      }
      if (state.autoSafe === command.autoSafe) return { state, events: [] };
      const next = cloneState(state);
      next.autoSafe = command.autoSafe;
      return {
        state: next,
        events: [{ type: 'AUTO_SAFE_SET', autoSafe: next.autoSafe }],
      };
    }

    case 'REPLAY_DEAL': {
      const next = resetWithSeed(state, state.dealSeed);
      return { state: next, events: [{ type: 'DEAL_REPLAYED', dealSeed: next.dealSeed }] };
    }

    case 'NEW_GAME': {
      const next = resetWithSeed(state, normalizeSeed(command.seed), {
        incrementGamesPlayed: true,
      });
      return { state: next, events: [{ type: 'GAME_RESET', dealSeed: next.dealSeed }] };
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
      throw new Error(`Unknown FreeCell command: ${command.type}`);
  }
}