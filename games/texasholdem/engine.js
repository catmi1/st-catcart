/**
 * Texas Hold'em deterministic pure state engine.
 * - 52-card standard deck (integers 0..51, pure JSON serializable)
 * - Deterministic Mulberry32 PRNG
 * - Exact 7-choose-5 hand evaluator covering all 10 hand categories
 * - Multi-pot (main + side pots) exact settlement with clockwise odd-chip rule
 * - Beginner advisor for preflop & postflop plain-language guidance
 */

export const CARD_COUNT = 52;
export const SUITS = Object.freeze(['♠', '♥', '♣', '♦']);
export const SUIT_NAMES = Object.freeze(['黑桃', '红桃', '梅花', '方片']);
// Rank index 0..12 corresponds to 2..14 (2..10, J, Q, K, A)
export const RANK_LABELS = Object.freeze([
  '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A',
]);

export const SMALL_BLIND = 10;
export const BIG_BLIND = 20;
export const STARTING_CHIPS = 1000;
export const DEFAULT_SEED = 20261219;

export const MODES = Object.freeze({
  standard: Object.freeze({
    id: 'standard',
    name: '标准4人',
    shortName: '标准4人',
    seatCount: 4,
    smallBlind: SMALL_BLIND,
    bigBlind: BIG_BLIND,
    startingChips: STARTING_CHIPS,
    description: '你 + 左家/对家/右家，盲注 10/20，初始筹码 1000',
  }),
  headsup: Object.freeze({
    id: 'headsup',
    name: '单挑 1v1',
    shortName: '单挑',
    seatCount: 2,
    smallBlind: SMALL_BLIND,
    bigBlind: BIG_BLIND,
    startingChips: STARTING_CHIPS,
    description: '1v1 单挑对决，庄家兼小盲翻前先行动、翻后后行动',
  }),
  tutorial: Object.freeze({
    id: 'tutorial',
    name: '新手引导局',
    shortName: '教学局',
    seatCount: 4,
    smallBlind: SMALL_BLIND,
    bigBlind: BIG_BLIND,
    startingChips: STARTING_CHIPS,
    description: '标准4人桌 + 强制开启实时参谋 + 每条街附带通俗解说',
  }),
});

export const PHASES = Object.freeze([
  'preflop',
  'flop',
  'turn',
  'river',
  'showdown',
  'hand_over',
]);

export const AI_SPEEDS = Object.freeze(['fast', 'normal', 'slow']);

export const HAND_CATEGORIES = Object.freeze([
  { category: 9, id: 'royal_flush', name: '皇家同花顺', summary: '同花色的 10-J-Q-K-A，全牌型最大' },
  { category: 8, id: 'straight_flush', name: '同花顺', summary: '同花色且点数连续的 5 张牌' },
  { category: 7, id: 'four_of_a_kind', name: '四条', summary: '4 张同点数牌 + 1 张单牌' },
  { category: 6, id: 'full_house', name: '葫芦', summary: '3 张同点数 + 2 张同点数（三条带一对）' },
  { category: 5, id: 'flush', name: '同花', summary: '5 张花色相同但点数不连续' },
  { category: 4, id: 'straight', name: '顺子', summary: '5 张点数连续但花色不同（A-2-3-4-5 最小）' },
  { category: 3, id: 'three_of_a_kind', name: '三条', summary: '3 张同点数 + 2 张不同单牌' },
  { category: 2, id: 'two_pair', name: '两对', summary: '2 组对子 + 1 张单牌' },
  { category: 1, id: 'one_pair', name: '一对', summary: '1 组对子 + 3 张单牌' },
  { category: 0, id: 'high_card', name: '高牌', summary: '无以上任何组合，比最大单牌点数' },
]);

const SEAT_PROFILES_4 = Object.freeze([
  { seat: 0, name: '你', colorSlot: 0, style: 'human', styleLabel: '玩家' },
  { seat: 1, name: '左家', colorSlot: 1, style: 'tight', styleLabel: '偏稳健' },
  { seat: 2, name: '对家', colorSlot: 2, style: 'aggressive', styleLabel: '偏积极' },
  { seat: 3, name: '右家', colorSlot: 3, style: 'calling', styleLabel: '爱跟注' },
]);

const SEAT_PROFILES_2 = Object.freeze([
  { seat: 0, name: '你', colorSlot: 0, style: 'human', styleLabel: '玩家' },
  { seat: 1, name: '对家', colorSlot: 2, style: 'aggressive', styleLabel: '偏积极' },
]);

export function cardSuit(card) {
  return Math.floor(card / 13);
}

/** Returns rank 2..14 where 11=J, 12=Q, 13=K, 14=A. */
export function cardRank(card) {
  return (card % 13) + 2;
}

export function makeCard(suit, rank) {
  return suit * 13 + (rank - 2);
}

export function rankLabel(rank) {
  return RANK_LABELS[rank - 2] || String(rank);
}

export function formatCardText(card) {
  if (!Number.isInteger(card) || card < 0 || card >= CARD_COUNT) return '?';
  return `${SUITS[cardSuit(card)]}${rankLabel(cardRank(card))}`;
}

function normalizeInputCard(item) {
  if (Number.isInteger(item) && item >= 0 && item < CARD_COUNT) {
    return { raw: item, suit: cardSuit(item), rank: cardRank(item) };
  }
  if (item && typeof item === 'object' && Number.isInteger(item.suit) && Number.isInteger(item.rank)) {
    return { raw: item, suit: item.suit, rank: item.rank };
  }
  if (typeof item === 'string') {
    const trimmed = item.trim();
    const suitMap = { '♠': 0, S: 0, s: 0, '♥': 1, H: 1, h: 1, '♣': 2, C: 2, c: 2, '♦': 3, D: 3, d: 3 };
    const rankMap = {
      '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
      '10': 10, T: 10, t: 10, J: 11, j: 11, Q: 12, q: 12, K: 13, k: 13, A: 14, a: 14,
    };
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if (suitMap[first] !== undefined && rankMap[trimmed.slice(1)] !== undefined) {
      return { raw: item, suit: suitMap[first], rank: rankMap[trimmed.slice(1)] };
    }
    if (suitMap[last] !== undefined && rankMap[trimmed.slice(0, -1)] !== undefined) {
      return { raw: item, suit: suitMap[last], rank: rankMap[trimmed.slice(0, -1)] };
    }
  }
  throw new RangeError(`Invalid card: ${JSON.stringify(item)}`);
}

export function createRng(seed) {
  let state = (Number(seed) >>> 0) || DEFAULT_SEED;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function nextSeedFrom(seed) {
  return (Math.imul(Number(seed) >>> 0, 1664525) + 1013904223) >>> 0 || 1;
}

export function createShuffledDeck(seed) {
  const deck = Array.from({ length: CARD_COUNT }, (_, idx) => idx);
  const rng = createRng(seed);
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

function encodeScore(category, tiebreakers) {
  let score = category;
  for (let i = 0; i < 5; i += 1) {
    score = score * 16 + (tiebreakers[i] || 0);
  }
  return score;
}

function evaluateFiveNormalized(five) {
  const sorted = five.slice().sort((a, b) => b.rank - a.rank);
  const ranks = sorted.map((c) => c.rank);
  const isFlush = sorted.every((c) => c.suit === sorted[0].suit);

  const counts = new Map();
  for (const r of ranks) {
    counts.set(r, (counts.get(r) || 0) + 1);
  }
  // Sort groups by count desc, then rank desc
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);

  let straightHigh = 0;
  if (groups.length === 5) {
    if (ranks[0] - ranks[4] === 4) {
      straightHigh = ranks[0];
    } else if (
      ranks[0] === 14 &&
      ranks[1] === 5 &&
      ranks[2] === 4 &&
      ranks[3] === 3 &&
      ranks[4] === 2
    ) {
      straightHigh = 5;
    }
  }

  let category = 0;
  let tiebreakers = [];
  let orderedCards = sorted;

  if (isFlush && straightHigh > 0) {
    if (straightHigh === 14) {
      category = 9;
      tiebreakers = [14, 13, 12, 11, 10];
    } else {
      category = 8;
      tiebreakers = [straightHigh];
      if (straightHigh === 5) {
        orderedCards = [...sorted.slice(1), sorted[0]];
      }
    }
  } else if (groups[0][1] === 4) {
    category = 7;
    tiebreakers = [groups[0][0], groups[1][0]];
    orderedCards = [
      ...sorted.filter((c) => c.rank === groups[0][0]),
      ...sorted.filter((c) => c.rank === groups[1][0]),
    ];
  } else if (groups[0][1] === 3 && groups[1][1] === 2) {
    category = 6;
    tiebreakers = [groups[0][0], groups[1][0]];
    orderedCards = [
      ...sorted.filter((c) => c.rank === groups[0][0]),
      ...sorted.filter((c) => c.rank === groups[1][0]),
    ];
  } else if (isFlush) {
    category = 5;
    tiebreakers = ranks.slice();
  } else if (straightHigh > 0) {
    category = 4;
    tiebreakers = [straightHigh];
    if (straightHigh === 5) {
      orderedCards = [...sorted.slice(1), sorted[0]];
    }
  } else if (groups[0][1] === 3) {
    category = 3;
    tiebreakers = [groups[0][0], groups[1][0], groups[2][0]];
    orderedCards = [
      ...sorted.filter((c) => c.rank === groups[0][0]),
      ...sorted.filter((c) => c.rank !== groups[0][0]),
    ];
  } else if (groups[0][1] === 2 && groups[1][1] === 2) {
    category = 2;
    tiebreakers = [groups[0][0], groups[1][0], groups[2][0]];
    orderedCards = [
      ...sorted.filter((c) => c.rank === groups[0][0]),
      ...sorted.filter((c) => c.rank === groups[1][0]),
      ...sorted.filter((c) => c.rank === groups[2][0]),
    ];
  } else if (groups[0][1] === 2) {
    category = 1;
    tiebreakers = [groups[0][0], groups[1][0], groups[2][0], groups[3][0]];
    orderedCards = [
      ...sorted.filter((c) => c.rank === groups[0][0]),
      ...sorted.filter((c) => c.rank !== groups[0][0]),
    ];
  } else {
    category = 0;
    tiebreakers = ranks.slice();
  }

  while (tiebreakers.length < 5) tiebreakers.push(0);

  const meta = HAND_CATEGORIES.find((h) => h.category === category);
  let name = meta.name;
  if (category === 8) name = `同花顺 (${rankLabel(tiebreakers[0])}高)`;
  else if (category === 7) name = `四条 (${rankLabel(tiebreakers[0])})`;
  else if (category === 6) name = `葫芦 (${rankLabel(tiebreakers[0])}带${rankLabel(tiebreakers[1])})`;
  else if (category === 5) name = `同花 (${rankLabel(tiebreakers[0])}高)`;
  else if (category === 4) name = `顺子 (${rankLabel(tiebreakers[0])}高)`;
  else if (category === 3) name = `三条 (${rankLabel(tiebreakers[0])})`;
  else if (category === 2) name = `两对 (${rankLabel(tiebreakers[0])}·${rankLabel(tiebreakers[1])})`;
  else if (category === 1) name = `一对 (${rankLabel(tiebreakers[0])})`;
  else if (category === 0) name = `高牌 (${rankLabel(tiebreakers[0])})`;

  return {
    category,
    categoryId: meta.id,
    categoryName: meta.name,
    name,
    tiebreakers,
    score: encodeScore(category, tiebreakers),
    bestCards: orderedCards.map((c) => c.raw),
  };
}

/**
 * Evaluates the best 5-card Texas Hold'em hand out of 5 to 7 cards.
 */
export function evaluateBestHand(cards) {
  if (!Array.isArray(cards) || cards.length < 5 || cards.length > 7) {
    throw new RangeError(`evaluateBestHand expects 5..7 cards, got ${cards?.length}`);
  }
  const normalized = cards.map(normalizeInputCard);
  if (normalized.length === 5) {
    return evaluateFiveNormalized(normalized);
  }
  let best = null;
  const n = normalized.length;
  for (let a = 0; a < n - 4; a += 1) {
    for (let b = a + 1; b < n - 3; b += 1) {
      for (let c = b + 1; c < n - 2; c += 1) {
        for (let d = c + 1; d < n - 1; d += 1) {
          for (let e = d + 1; e < n; e += 1) {
            const evalResult = evaluateFiveNormalized([
              normalized[a],
              normalized[b],
              normalized[c],
              normalized[d],
              normalized[e],
            ]);
            if (!best || evalResult.score > best.score) {
              best = evalResult;
            }
          }
        }
      }
    }
  }
  return best;
}

/**
 * Compares two evaluated hands (or two card arrays).
 * Returns > 0 if a beats b, < 0 if b beats a, 0 on exact tie.
 */
export function compareHands(a, b) {
  const handA = Array.isArray(a) ? evaluateBestHand(a) : a;
  const handB = Array.isArray(b) ? evaluateBestHand(b) : b;
  if (handA.score !== handB.score) {
    return handA.score > handB.score ? 1 : -1;
  }
  return 0;
}

function activeSeatsWithChips(players) {
  return players.filter((p) => !p.eliminated && p.chips > 0).map((p) => p.seat);
}

function nextActiveSeat(players, fromSeat, predicate) {
  const n = players.length;
  for (let step = 1; step <= n; step += 1) {
    const idx = (fromSeat + step) % n;
    if (predicate(players[idx])) return idx;
  }
  return -1;
}

function postBlind(player, amount) {
  const actual = Math.min(player.chips, amount);
  player.chips -= actual;
  player.streetBet += actual;
  player.handBet += actual;
  if (player.chips === 0) {
    player.allIn = true;
    player.lastAction = 'allin';
  }
  return actual;
}

function setupHand(state, { rotateDealer = true } = {}) {
  const players = state.players.map((p) => ({
    ...p,
    holeCards: [],
    streetBet: 0,
    handBet: 0,
    folded: p.chips <= 0,
    allIn: false,
    eliminated: p.chips <= 0,
    actedThisStreet: false,
    lastAction: p.chips <= 0 ? 'out' : '',
  }));

  const contenders = activeSeatsWithChips(players);
  if (contenders.length < 2) {
    return {
      ...state,
      players,
      phase: 'hand_over',
      currentTurn: -1,
      playerBusted: players[0].chips <= 0,
      tableChampion: players[0].chips > 0 && players.slice(1).every((p) => p.chips <= 0),
    };
  }

  let dealer = state.dealer;
  const prevBbSeat = state.bbSeat;
  if (rotateDealer || !contenders.includes(dealer)) {
    dealer = nextActiveSeat(players, dealer, (p) => !p.eliminated);
  }

  const isHeadsUp = contenders.length === 2;
  // When transitioning into heads-up (or rotating in heads-up), ensure the
  // previous big blind does not get forced to post BB two hands in a row.
  if (isHeadsUp && rotateDealer && Number.isInteger(prevBbSeat) && contenders.includes(prevBbSeat)) {
    const tentativeBb = nextActiveSeat(players, dealer, (p) => !p.eliminated);
    if (tentativeBb === prevBbSeat) {
      dealer = prevBbSeat;
    }
  }
  const sbSeat = isHeadsUp
    ? dealer
    : nextActiveSeat(players, dealer, (p) => !p.eliminated);
  const bbSeat = nextActiveSeat(players, sbSeat, (p) => !p.eliminated);

  const deck = createShuffledDeck(state.seed);
  let cursor = 0;
  for (let round = 0; round < 2; round += 1) {
    for (let step = 1; step <= players.length; step += 1) {
      const seat = (dealer + step) % players.length;
      if (!players[seat].eliminated) {
        players[seat].holeCards.push(deck[cursor]);
        cursor += 1;
      }
    }
  }

  const sbPosted = postBlind(players[sbSeat], state.smallBlind);
  const bbPosted = postBlind(players[bbSeat], state.bigBlind);
  players[sbSeat].lastAction = players[sbSeat].allIn ? 'allin' : `sb:${sbPosted}`;
  players[bbSeat].lastAction = players[bbSeat].allIn ? 'allin' : `bb:${bbPosted}`;

  // Nominal big blind always sets the preflop call/min-raise floor even when
  // a short-stacked big blind posts less than state.bigBlind.
  const currentBet = Math.max(state.bigBlind, sbPosted, bbPosted);
  const pot = sbPosted + bbPosted;
  const remainingDeck = deck.slice(cursor);

  const canActPlayers = players.filter((p) => !p.folded && !p.allIn && !p.eliminated);
  const canActCount = canActPlayers.length;
  let currentTurn = -1;
  if (canActCount > 0) {
    currentTurn = isHeadsUp
      ? sbSeat
      : nextActiveSeat(players, bbSeat, (p) => !p.folded && !p.allIn);
    if (players[currentTurn]?.allIn) {
      currentTurn = nextActiveSeat(players, currentTurn, (p) => !p.folded && !p.allIn);
    }
  }

  const nextState = {
    ...state,
    deck: remainingDeck,
    communityCards: [],
    players,
    dealer,
    sbSeat,
    bbSeat,
    phase: 'preflop',
    pot,
    currentBet,
    lastFullRaise: state.bigBlind,
    lastAggressorSeat: bbSeat,
    currentTurn,
    showdown: null,
    playerBusted: false,
    tableChampion: false,
  };

  if (canActCount === 0 || (canActCount === 1 && canActPlayers[0].streetBet >= currentBet)) {
    return advanceToShowdown(nextState);
  }
  return nextState;
}

export function createInitialTexasholdemState({
  seed = DEFAULT_SEED,
  mode = 'standard',
  aiSpeed = 'normal',
  showAdvice,
} = {}) {
  const modeMeta = MODES[mode] ? MODES[mode] : MODES.standard;
  const profiles = modeMeta.seatCount === 2 ? SEAT_PROFILES_2 : SEAT_PROFILES_4;
  const normalizedSeed = (Number(seed) >>> 0) || DEFAULT_SEED;
  const effectiveAdvice = modeMeta.id === 'tutorial' ? true : showAdvice !== false;

  const players = profiles.map((prof) => ({
    seat: prof.seat,
    name: prof.name,
    colorSlot: prof.colorSlot,
    style: prof.style,
    styleLabel: prof.styleLabel,
    chips: modeMeta.startingChips,
    holeCards: [],
    streetBet: 0,
    handBet: 0,
    folded: false,
    allIn: false,
    eliminated: false,
    actedThisStreet: false,
    facedBetAtLastAction: -1,
    lastAction: '',
  }));

  const base = {
    version: 1,
    mode: modeMeta.id,
    seed: normalizedSeed,
    handNo: 1,
    smallBlind: modeMeta.smallBlind,
    bigBlind: modeMeta.bigBlind,
    startingChips: modeMeta.startingChips,
    dealer: 0,
    sbSeat: 0,
    bbSeat: 1,
    phase: 'preflop',
    deck: [],
    communityCards: [],
    players,
    pot: 0,
    currentBet: 0,
    lastFullRaise: modeMeta.bigBlind,
    lastAggressorSeat: -1,
    currentTurn: 0,
    showdown: null,
    playerBusted: false,
    tableChampion: false,
    settings: {
      aiSpeed: AI_SPEEDS.includes(aiSpeed) ? aiSpeed : 'normal',
      showAdvice: effectiveAdvice,
    },
    stats: {
      handsPlayed: 0,
      handsWon: 0,
      championships: 0,
      rebuys: 0,
      biggestPot: 0,
    },
  };

  return setupHand(base, { rotateDealer: false });
}

export function getLegalActions(state, seat = state?.currentTurn) {
  if (!state || state.phase === 'hand_over' || state.phase === 'showdown') return [];
  if (!Number.isInteger(seat) || seat !== state.currentTurn) return [];
  const player = state.players?.[seat];
  if (!player || player.folded || player.allIn || player.eliminated) return [];

  const toCall = Math.max(0, state.currentBet - player.streetBet);
  const maxStreetBet = player.streetBet + player.chips;
  const actions = [{ action: 'fold' }];

  if (toCall === 0) {
    actions.push({ action: 'check' });
  } else {
    actions.push({ action: 'call', amount: Math.min(toCall, player.chips) });
  }

  // Can only raise if player has not already acted since the last full bet/raise,
  // has more chips than needed to call, and at least one other non-allIn opponent can act.
  const otherContenders = state.players.filter(
    (p) => p.seat !== seat && !p.folded && !p.eliminated && !p.allIn,
  );
  if (!player.actedThisStreet && player.chips > toCall && otherContenders.length > 0) {
    const minRaiseDelta = Math.max(state.bigBlind, state.lastFullRaise || state.bigBlind);
    const minRaiseTo = Math.min(maxStreetBet, state.currentBet + minRaiseDelta);
    actions.push({
      action: 'raise',
      minRaiseTo,
      maxRaiseTo: maxStreetBet,
    });
    actions.push({
      action: 'allin',
      amount: player.chips,
      totalStreetBet: maxStreetBet,
    });
  } else if (player.chips > 0 && toCall > 0 && player.chips <= toCall) {
    actions.push({
      action: 'allin',
      amount: player.chips,
      totalStreetBet: maxStreetBet,
    });
  }

  return actions;
}

/**
 * Builds main & side pots from player handBets.
 * Returns uncalled excess to the lone highest bettor first so side pots only
 * contain genuinely contested chips.
 */
function buildPotsAndReturnUncalled(players) {
  const cloned = players.map((p) => ({ ...p }));
  const activeContenders = cloned.filter((p) => !p.folded && !p.eliminated);

  // Return uncalled excess if single player has strictly higher handBet than all others
  const maxBet = Math.max(0, ...cloned.map((p) => p.handBet));
  if (maxBet > 0) {
    const secondMax = cloned
      .map((p) => p.handBet)
      .sort((a, b) => b - a)[1] || 0;
    const topBettors = cloned.filter((p) => p.handBet === maxBet);
    if (topBettors.length === 1 && maxBet > secondMax) {
      const excess = maxBet - secondMax;
      topBettors[0].handBet -= excess;
      topBettors[0].chips += excess;
    }
  }

  if (activeContenders.length === 1) {
    const total = cloned.reduce((sum, p) => sum + p.handBet, 0);
    return {
      players: cloned,
      pots: total > 0 ? [{ amount: total, eligibleSeats: [activeContenders[0].seat], isMain: true }] : [],
    };
  }

  const levels = [...new Set(
    activeContenders.map((p) => p.handBet).filter((v) => v > 0),
  )].sort((a, b) => a - b);

  const pots = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const p of cloned) {
      if (p.handBet > prev) {
        amount += Math.min(p.handBet, level) - prev;
      }
    }
    const eligibleSeats = activeContenders
      .filter((p) => p.handBet >= level)
      .map((p) => p.seat);
    if (amount > 0 && eligibleSeats.length > 0) {
      const prevPot = pots[pots.length - 1];
      if (
        prevPot &&
        prevPot.eligibleSeats.length === eligibleSeats.length &&
        prevPot.eligibleSeats.every((s, idx) => s === eligibleSeats[idx])
      ) {
        prevPot.amount += amount;
      } else {
        pots.push({
          amount,
          eligibleSeats,
          isMain: pots.length === 0,
        });
      }
    }
    prev = level;
  }

  return { players: cloned, pots };
}

function resolveHandWinByFold(state) {
  const { players, pots } = buildPotsAndReturnUncalled(state.players);
  const winner = players.find((p) => !p.folded && !p.eliminated);
  const totalWon = pots.reduce((sum, pot) => sum + pot.amount, 0);
  const deltas = players.map((p) => -p.handBet);

  if (winner) {
    winner.chips += totalWon;
    deltas[winner.seat] += totalWon;
  }

  return finalizeHandOver(state, players, {
    winByFold: true,
    pots: pots.map((pot, idx) => ({
      name: idx === 0 ? '主池' : `边池${idx}`,
      amount: pot.amount,
      eligibleSeats: pot.eligibleSeats,
      winners: winner ? [winner.seat] : [],
    })),
    winners: winner ? [winner.seat] : [],
    revealedSeats: [],
    evaluations: {},
    deltas,
    totalPot: totalWon,
  });
}

function resolveShowdown(state) {
  const { players, pots } = buildPotsAndReturnUncalled(state.players);
  const contenders = players.filter((p) => !p.folded && !p.eliminated);
  const evaluations = {};
  for (const p of contenders) {
    evaluations[p.seat] = evaluateBestHand([...p.holeCards, ...state.communityCards]);
  }

  const n = players.length;
  const payoutsBySeat = new Array(n).fill(0);
  const potResults = [];
  const allWinnerSeats = new Set();

  for (let i = 0; i < pots.length; i += 1) {
    const pot = pots[i];
    let bestScore = -1;
    let potWinners = [];
    for (const seat of pot.eligibleSeats) {
      const score = evaluations[seat].score;
      if (score > bestScore) {
        bestScore = score;
        potWinners = [seat];
      } else if (score === bestScore) {
        potWinners.push(seat);
      }
    }

    // Odd chips go clockwise starting from the seat immediately left of the dealer
    const orderedWinners = potWinners.slice().sort(
      (a, b) => ((a - state.dealer - 1 + n) % n) - ((b - state.dealer - 1 + n) % n),
    );

    const share = Math.floor(pot.amount / orderedWinners.length);
    const remainder = pot.amount % orderedWinners.length;
    orderedWinners.forEach((seat, idx) => {
      const payout = share + (idx < remainder ? 1 : 0);
      players[seat].chips += payout;
      payoutsBySeat[seat] += payout;
      allWinnerSeats.add(seat);
    });

    potResults.push({
      name: i === 0 ? '主池' : `边池${i}`,
      amount: pot.amount,
      eligibleSeats: pot.eligibleSeats,
      winners: orderedWinners,
    });
  }

  const totalPot = pots.reduce((sum, p) => sum + p.amount, 0);
  const deltas = players.map((p, idx) => payoutsBySeat[idx] - p.handBet);

  return finalizeHandOver(state, players, {
    winByFold: false,
    pots: potResults,
    winners: [...allWinnerSeats],
    revealedSeats: contenders.map((p) => p.seat),
    evaluations,
    deltas,
    totalPot,
  });
}

function finalizeHandOver(state, players, showdown) {
  const updatedPlayers = players.map((p) => ({
    ...p,
    eliminated: p.chips <= 0,
  }));
  const playerDelta = Array.isArray(showdown.deltas) ? (showdown.deltas[0] || 0) : 0;
  const playerWon = playerDelta > 0;
  const playerTied = playerDelta === 0 && showdown.winners.includes(0);
  const playerBusted = updatedPlayers[0].chips <= 0;
  const tableChampion =
    !playerBusted && updatedPlayers.slice(1).every((p) => p.chips <= 0);

  const stats = {
    ...state.stats,
    handsPlayed: state.stats.handsPlayed + 1,
    handsWon: state.stats.handsWon + (playerWon ? 1 : 0),
    championships: state.stats.championships + (tableChampion ? 1 : 0),
    biggestPot: Math.max(state.stats.biggestPot || 0, showdown.totalPot || 0),
  };

  return {
    ...state,
    players: updatedPlayers,
    phase: 'hand_over',
    pot: 0,
    currentBet: 0,
    currentTurn: -1,
    showdown: {
      ...showdown,
      playerDelta,
      playerOutcome: playerWon ? 'win' : (playerTied ? 'tie' : 'lose'),
    },
    playerBusted,
    tableChampion,
    stats,
  };
}

function advanceToShowdown(state) {
  let nextDeck = state.deck.slice();
  const communityCards = state.communityCards.slice();
  while (communityCards.length < 5 && nextDeck.length > 0) {
    communityCards.push(nextDeck.shift());
  }
  const showdownState = {
    ...state,
    deck: nextDeck,
    communityCards,
    phase: 'showdown',
    currentTurn: -1,
  };
  return resolveShowdown(showdownState);
}

function advanceStreet(state) {
  const players = state.players.map((p) => ({
    ...p,
    streetBet: 0,
    actedThisStreet: false,
    facedBetAtLastAction: -1,
    lastAction: p.folded ? 'fold' : p.allIn ? 'allin' : p.eliminated ? 'out' : '',
  }));

  const deck = state.deck.slice();
  const communityCards = state.communityCards.slice();
  let nextPhase = state.phase;

  if (state.phase === 'preflop') {
    communityCards.push(deck.shift(), deck.shift(), deck.shift());
    nextPhase = 'flop';
  } else if (state.phase === 'flop') {
    communityCards.push(deck.shift());
    nextPhase = 'turn';
  } else if (state.phase === 'turn') {
    communityCards.push(deck.shift());
    nextPhase = 'river';
  } else if (state.phase === 'river') {
    return resolveShowdown({ ...state, players, phase: 'showdown', currentTurn: -1 });
  }

  const canActPlayers = players.filter((p) => !p.folded && !p.allIn && !p.eliminated);
  if (canActPlayers.length <= 1) {
    return advanceToShowdown({
      ...state,
      deck,
      communityCards,
      players,
      phase: nextPhase,
      currentBet: 0,
      lastFullRaise: state.bigBlind,
    });
  }

  const firstActor = nextActiveSeat(
    players,
    state.dealer,
    (p) => !p.folded && !p.allIn && !p.eliminated,
  );

  return {
    ...state,
    deck,
    communityCards,
    players,
    phase: nextPhase,
    currentBet: 0,
    lastFullRaise: state.bigBlind,
    lastAggressorSeat: -1,
    currentTurn: firstActor,
  };
}

function isBettingRoundComplete(state) {
  const active = state.players.filter((p) => !p.folded && !p.eliminated);
  if (active.length <= 1) return true;
  const canAct = active.filter((p) => !p.allIn);
  if (canAct.length === 0) return true;
  if (canAct.length === 1 && canAct[0].streetBet >= state.currentBet) return true;
  return canAct.every((p) => p.actedThisStreet && p.streetBet === state.currentBet);
}

function applyPlayerAction(state, command) {
  const seat = command.seat;
  if (state.phase === 'hand_over' || state.phase === 'showdown') {
    return { state, events: [{ type: 'HAND_ALREADY_OVER' }] };
  }
  if (seat !== state.currentTurn) {
    return { state, events: [{ type: 'INVALID_TURN', seat }] };
  }
  const legal = getLegalActions(state, seat);
  const actionType = command.action;
  const match = legal.find((a) => a.action === actionType);
  if (!match) {
    return { state, events: [{ type: 'INVALID_ACTION', seat, action: actionType }] };
  }

  const players = state.players.map((p) => ({ ...p }));
  const actor = players[seat];
  let pot = state.pot;
  let currentBet = state.currentBet;
  let lastFullRaise = state.lastFullRaise;
  let lastAggressorSeat = state.lastAggressorSeat;
  const events = [];

  if (actionType === 'fold') {
    actor.folded = true;
    actor.actedThisStreet = true;
    actor.facedBetAtLastAction = currentBet;
    actor.lastAction = 'fold';
    events.push({ type: 'PLAYER_ACTED', seat, action: 'fold' });
  } else if (actionType === 'check') {
    actor.actedThisStreet = true;
    actor.facedBetAtLastAction = currentBet;
    actor.lastAction = 'check';
    events.push({ type: 'PLAYER_ACTED', seat, action: 'check' });
  } else if (actionType === 'call') {
    const pay = Math.min(actor.chips, Math.max(0, currentBet - actor.streetBet));
    actor.chips -= pay;
    actor.streetBet += pay;
    actor.handBet += pay;
    pot += pay;
    actor.actedThisStreet = true;
    actor.facedBetAtLastAction = currentBet;
    if (actor.chips === 0) {
      actor.allIn = true;
      actor.lastAction = 'allin';
    } else {
      actor.lastAction = `call:${actor.streetBet}`;
    }
    events.push({ type: 'PLAYER_ACTED', seat, action: 'call', amount: pay, allIn: actor.allIn });
  } else if (actionType === 'raise' || actionType === 'allin') {
    const maxStreetBet = actor.streetBet + actor.chips;
    let targetStreetBet =
      actionType === 'allin'
        ? maxStreetBet
        : Number(command.amount);
    if (!Number.isFinite(targetStreetBet)) {
      return { state, events: [{ type: 'INVALID_AMOUNT', seat }] };
    }
    targetStreetBet = Math.round(targetStreetBet);
    if (targetStreetBet > maxStreetBet) targetStreetBet = maxStreetBet;

    const minRaiseTo =
      actionType === 'allin'
        ? maxStreetBet
        : (legal.find((a) => a.action === 'raise')?.minRaiseTo ?? maxStreetBet);

    if (actionType === 'raise' && targetStreetBet < minRaiseTo) {
      return { state, events: [{ type: 'INVALID_AMOUNT', seat, minRaiseTo }] };
    }

    const added = targetStreetBet - actor.streetBet;
    if (added <= 0) {
      return { state, events: [{ type: 'INVALID_AMOUNT', seat }] };
    }
    actor.chips -= added;
    actor.streetBet = targetStreetBet;
    actor.handBet += added;
    pot += added;
    actor.actedThisStreet = true;
    if (actor.chips === 0) actor.allIn = true;

    const raiseDelta = targetStreetBet - currentBet;
    if (targetStreetBet > currentBet) {
      const isFullRaise = raiseDelta >= lastFullRaise;
      if (isFullRaise) {
        lastFullRaise = raiseDelta;
        for (const p of players) {
          if (p.seat !== seat && !p.folded && !p.allIn && !p.eliminated) {
            p.actedThisStreet = false;
            p.facedBetAtLastAction = -1;
          }
        }
      } else {
        // TDA Rule 49: cumulative short all-ins reaching >= lastFullRaise
        // reopen full raising rights for players who acted at an earlier bet.
        for (const p of players) {
          if (p.seat !== seat && !p.folded && !p.allIn && !p.eliminated) {
            const prevFaced = Number.isInteger(p.facedBetAtLastAction) ? p.facedBetAtLastAction : -1;
            if (p.actedThisStreet && prevFaced >= 0 && (targetStreetBet - prevFaced) >= lastFullRaise) {
              p.actedThisStreet = false;
            }
          }
        }
      }
      currentBet = targetStreetBet;
      lastAggressorSeat = seat;
    }
    actor.facedBetAtLastAction = currentBet;

    actor.lastAction = actor.allIn
      ? 'allin'
      : currentBet === targetStreetBet && raiseDelta > 0
        ? `raise:${targetStreetBet}`
        : `call:${targetStreetBet}`;
    events.push({
      type: 'PLAYER_ACTED',
      seat,
      action: actor.allIn ? 'allin' : 'raise',
      amount: added,
      streetBet: targetStreetBet,
    });
  }

  let nextState = {
    ...state,
    players,
    pot,
    currentBet,
    lastFullRaise,
    lastAggressorSeat,
  };

  const remaining = players.filter((p) => !p.folded && !p.eliminated);
  if (remaining.length === 1) {
    nextState = resolveHandWinByFold(nextState);
    events.push({ type: 'HAND_OVER', winByFold: true, winners: nextState.showdown.winners });
    return { state: nextState, events };
  }

  if (isBettingRoundComplete(nextState)) {
    const prevPhase = nextState.phase;
    nextState = advanceStreet(nextState);
    if (nextState.phase === 'hand_over') {
      events.push({ type: 'STREET_CHANGED', from: prevPhase, to: 'showdown' });
      events.push({ type: 'SHOWDOWN', winners: nextState.showdown.winners });
      events.push({ type: 'HAND_OVER', winByFold: false, winners: nextState.showdown.winners });
    } else {
      events.push({ type: 'STREET_CHANGED', from: prevPhase, to: nextState.phase });
    }
    return { state: nextState, events };
  }

  const nextTurn = nextActiveSeat(
    nextState.players,
    seat,
    (p) => !p.folded && !p.allIn && !p.eliminated,
  );
  nextState.currentTurn = nextTurn;
  return { state: nextState, events };
}

function appendBlindShowdownEvents(state, events) {
  if (state.phase === 'hand_over' && state.showdown) {
    events.push({ type: 'STREET_CHANGED', from: 'preflop', to: 'showdown' });
    events.push({ type: 'SHOWDOWN', winners: state.showdown.winners });
    events.push({ type: 'HAND_OVER', winByFold: false, winners: state.showdown.winners });
  }
}

export function dispatchTexasholdemCommand(state, command) {
  if (!command || typeof command !== 'object') {
    return { state, events: [] };
  }

  switch (command.type) {
    case 'ACTION':
      return applyPlayerAction(state, command);

    case 'NEXT_HAND': {
      if (state.phase !== 'hand_over') {
        return { state, events: [{ type: 'HAND_NOT_OVER' }] };
      }
      if (state.playerBusted || state.tableChampion) {
        return { state, events: [{ type: 'NEED_REBUY_OR_NEW_TABLE' }] };
      }
      const nextSeed = command.seed !== undefined
        ? ((Number(command.seed) >>> 0) || DEFAULT_SEED)
        : nextSeedFrom(state.seed);
      const nextState = setupHand(
        {
          ...state,
          seed: nextSeed,
          handNo: state.handNo + 1,
        },
        { rotateDealer: true },
      );
      const events = [{ type: 'HAND_DEALT', handNo: nextState.handNo }];
      appendBlindShowdownEvents(nextState, events);
      return { state: nextState, events };
    }

    case 'REBUY': {
      if (state.phase !== 'hand_over' || !state.playerBusted) {
        return { state, events: [{ type: 'REBUY_NOT_NEEDED' }] };
      }
      const players = state.players.map((p) =>
        p.seat === 0
          ? { ...p, chips: state.startingChips, eliminated: false, folded: false }
          : { ...p },
      );
      const nextSeed = nextSeedFrom(state.seed);
      const nextState = setupHand(
        {
          ...state,
          seed: nextSeed,
          handNo: state.handNo + 1,
          players,
          playerBusted: false,
          stats: {
            ...state.stats,
            rebuys: (state.stats.rebuys || 0) + 1,
          },
        },
        { rotateDealer: true },
      );
      const events = [{ type: 'PLAYER_REBOUGHT', chips: state.startingChips }, { type: 'HAND_DEALT', handNo: nextState.handNo }];
      appendBlindShowdownEvents(nextState, events);
      return {
        state: nextState,
        events,
      };
    }

    case 'NEW_TABLE':
    case 'RESTART': {
      const mode = MODES[command.mode] ? command.mode : state.mode;
      const seed = command.seed !== undefined
        ? ((Number(command.seed) >>> 0) || DEFAULT_SEED)
        : nextSeedFrom(state.seed);
      const fresh = createInitialTexasholdemState({
        seed,
        mode,
        aiSpeed: state.settings.aiSpeed,
        showAdvice: mode === 'tutorial' ? true : state.settings.showAdvice,
      });
      fresh.stats = { ...state.stats };
      return {
        state: fresh,
        events: [{ type: 'TABLE_RESET', mode: fresh.mode }],
      };
    }

    case 'SET_MODE': {
      const nextMode = MODES[command.mode] ? command.mode : state.mode;
      const seed = command.seed !== undefined
        ? ((Number(command.seed) >>> 0) || DEFAULT_SEED)
        : nextSeedFrom(state.seed);
      const fresh = createInitialTexasholdemState({
        seed,
        mode: nextMode,
        aiSpeed: state.settings.aiSpeed,
        showAdvice: nextMode === 'tutorial' ? true : state.settings.showAdvice,
      });
      fresh.stats = { ...state.stats };
      return {
        state: fresh,
        events: [{ type: 'MODE_SET', mode: fresh.mode }],
      };
    }

    case 'SET_AI_SPEED': {
      const speed = AI_SPEEDS.includes(command.speed)
        ? command.speed
        : AI_SPEEDS[(AI_SPEEDS.indexOf(state.settings.aiSpeed) + 1) % AI_SPEEDS.length];
      return {
        state: {
          ...state,
          settings: { ...state.settings, aiSpeed: speed },
        },
        events: [{ type: 'SPEED_SET', speed }],
      };
    }

    case 'SET_SHOW_ADVICE': {
      const showAdvice = state.mode === 'tutorial'
        ? true
        : typeof command.showAdvice === 'boolean'
          ? command.showAdvice
          : !state.settings.showAdvice;
      return {
        state: {
          ...state,
          settings: { ...state.settings, showAdvice },
        },
        events: [{ type: 'ADVICE_SET', showAdvice }],
      };
    }

    default:
      return { state, events: [] };
  }
}

export function isValidTexasholdemState(state) {
  if (!state || typeof state !== 'object') return false;
  if (!MODES[state.mode]) return false;
  if (!PHASES.includes(state.phase)) return false;
  if (!Number.isInteger(state.seed) || state.seed < 0) return false;
  if (!Number.isInteger(state.handNo) || state.handNo < 1) return false;
  if (!Array.isArray(state.players) || state.players.length !== MODES[state.mode].seatCount) {
    return false;
  }
  if (!Array.isArray(state.deck) || !Array.isArray(state.communityCards)) return false;
  if (state.communityCards.length > 5) return false;

  const seenCards = new Set();
  for (const c of state.deck) {
    if (!Number.isInteger(c) || c < 0 || c >= CARD_COUNT || seenCards.has(c)) return false;
    seenCards.add(c);
  }
  for (const c of state.communityCards) {
    if (!Number.isInteger(c) || c < 0 || c >= CARD_COUNT || seenCards.has(c)) return false;
    seenCards.add(c);
  }

  let totalChips = state.pot;
  if (!Number.isInteger(state.pot) || state.pot < 0) return false;
  if (!Number.isInteger(state.currentBet) || state.currentBet < 0) return false;

  let handBetSum = 0;
  let maxStreetBet = 0;
  for (let i = 0; i < state.players.length; i += 1) {
    const p = state.players[i];
    if (!p || typeof p !== 'object' || p.seat !== i) return false;
    if (!Number.isInteger(p.chips) || p.chips < 0) return false;
    if (!Number.isInteger(p.streetBet) || p.streetBet < 0) return false;
    if (!Number.isInteger(p.handBet) || p.handBet < 0) return false;
    if (!Array.isArray(p.holeCards)) return false;
    if (p.holeCards.length !== 0 && p.holeCards.length !== 2) return false;
    for (const c of p.holeCards) {
      if (!Number.isInteger(c) || c < 0 || c >= CARD_COUNT || seenCards.has(c)) return false;
      seenCards.add(c);
    }
    totalChips += p.chips;
    handBetSum += p.handBet;
    if (p.streetBet > maxStreetBet) maxStreetBet = p.streetBet;
  }

  if (totalChips <= 0 && !state.playerBusted) return false;
  if (state.phase !== 'hand_over') {
    if (seenCards.size !== CARD_COUNT) return false;
    const expectedCommunity = state.phase === 'preflop' ? 0 : state.phase === 'flop' ? 3 : state.phase === 'turn' ? 4 : 5;
    if (state.communityCards.length !== expectedCommunity) return false;
    if (handBetSum !== state.pot) return false;
    if (maxStreetBet > state.currentBet) return false;
    if (
      !Number.isInteger(state.currentTurn) ||
      state.currentTurn < 0 ||
      state.currentTurn >= state.players.length
    ) {
      return false;
    }
    if (state.phase !== 'showdown') {
      const actor = state.players[state.currentTurn];
      if (!actor || actor.folded || actor.allIn || actor.eliminated) return false;
    }
  }
  if (!state.settings || !AI_SPEEDS.includes(state.settings.aiSpeed)) return false;
  if (!state.stats || typeof state.stats.handsPlayed !== 'number') return false;
  return true;
}

/**
 * Strictly redacted snapshot for a single seat: strips undealt deck and
 * other seats' unrevealed hole cards so AI never peeks at hidden information.
 */
export function createRedactedView(state, seat) {
  const player = state.players[seat];
  const revealed = new Set(state.showdown?.revealedSeats || []);
  return {
    mode: state.mode,
    handNo: state.handNo,
    phase: state.phase,
    dealer: state.dealer,
    sbSeat: state.sbSeat,
    bbSeat: state.bbSeat,
    currentTurn: state.currentTurn,
    pot: state.pot,
    currentBet: state.currentBet,
    lastFullRaise: state.lastFullRaise,
    smallBlind: state.smallBlind,
    bigBlind: state.bigBlind,
    communityCards: state.communityCards.slice(),
    deckRemaining: state.deck.length,
    mySeat: seat,
    myHoleCards: player ? player.holeCards.slice() : [],
    players: state.players.map((p) => ({
      seat: p.seat,
      name: p.name,
      colorSlot: p.colorSlot,
      style: p.style,
      chips: p.chips,
      streetBet: p.streetBet,
      handBet: p.handBet,
      folded: p.folded,
      allIn: p.allIn,
      eliminated: p.eliminated,
      lastAction: p.lastAction,
      holeCards:
        p.seat === seat || (state.phase === 'hand_over' && revealed.has(p.seat))
          ? p.holeCards.slice()
          : null,
    })),
    legalActions: seat === state.currentTurn ? getLegalActions(state, seat) : [],
  };
}

function classifyPreflopHand(cards) {
  if (!Array.isArray(cards) || cards.length !== 2) {
    return { tier: 'weak', label: '等待发牌', desc: '' };
  }
  const r1 = cardRank(cards[0]);
  const r2 = cardRank(cards[1]);
  const hi = Math.max(r1, r2);
  const lo = Math.min(r1, r2);
  const suited = cardSuit(cards[0]) === cardSuit(cards[1]);
  const pair = hi === lo;
  const gap = hi - lo;
  const pairLabel = `${rankLabel(hi)}${rankLabel(lo)}`;
  const handTag = pair ? `口袋${rankLabel(hi)}` : `${rankLabel(hi)}${rankLabel(lo)}${suited ? '同花' : '杂色'}`;

  if ((pair && hi >= 11) || (hi === 14 && lo >= 13) || (hi === 14 && lo === 12 && suited)) {
    return { tier: 'premium', handTag, label: `顶级强牌 · ${handTag}` };
  }
  if (
    (pair && hi >= 8) ||
    (hi === 14 && lo >= 10 && suited) ||
    (hi === 14 && lo >= 11) ||
    (hi === 13 && lo >= 11 && suited) ||
    (hi === 13 && lo === 12) ||
    (hi === 12 && lo === 11 && suited) ||
    (hi === 11 && lo === 10 && suited)
  ) {
    return { tier: 'playable', handTag, label: `不错可玩 · ${handTag}` };
  }
  if (
    pair ||
    (hi === 14 && suited) ||
    (suited && gap <= 2 && lo >= 4) ||
    (hi >= 12 && lo >= 10) ||
    (hi === 13 && suited && lo >= 9)
  ) {
    return { tier: 'speculative', handTag, label: `投机牌 · ${handTag}` };
  }
  return { tier: 'weak', handTag, label: `弱牌 · ${handTag}`, pairLabel };
}

function detectPostflopDraws(allCards) {
  const suitCounts = [0, 0, 0, 0];
  const rankSet = new Set();
  for (const c of allCards) {
    suitCounts[cardSuit(c)] += 1;
    rankSet.add(cardRank(c));
  }
  const flushDraw = suitCounts.some((cnt) => cnt === 4);
  if (rankSet.has(14)) rankSet.add(1); // Ace acts as 1 for low straight draws

  let oesd = false;
  let gutshot = false;
  for (let low = 1; low <= 10; low += 1) {
    let hits = 0;
    for (let r = low; r < low + 5; r += 1) {
      if (rankSet.has(r)) hits += 1;
    }
    if (hits === 4) {
      // Check if both ends are open (4 consecutive ranks in 2..13, including 10-J-Q-K).
      const missingLeft = !rankSet.has(low);
      const missingRight = !rankSet.has(low + 4);
      if (missingLeft || missingRight) {
        const isOpenEndedRun =
          (low >= 2 &&
            low <= 10 &&
            rankSet.has(low) &&
            rankSet.has(low + 1) &&
            rankSet.has(low + 2) &&
            rankSet.has(low + 3)) ||
          (low + 1 >= 2 &&
            low + 1 <= 10 &&
            rankSet.has(low + 1) &&
            rankSet.has(low + 2) &&
            rankSet.has(low + 3) &&
            rankSet.has(low + 4));
        if (isOpenEndedRun) {
          oesd = true;
        } else {
          gutshot = true;
        }
      } else {
        gutshot = true;
      }
    }
  }
  return { flushDraw, oesd, gutshot };
}

const STREET_TUTORIAL_TIPS = Object.freeze({
  preflop: '翻牌前：先看手里 2 张底牌，好牌才加注/跟注，烂牌直接弃牌不亏。',
  flop: '翻牌圈：亮出前 3 张公共牌，把底牌和公共牌凑成最大 5 张牌型。',
  turn: '转牌圈：第 4 张公共牌到位，听同花/听顺子只剩最后 1 次发牌机会。',
  river: '河牌圈：5 张公共牌全部亮出，牌型已定，评估自己能不能赢再决定下注。',
  hand_over: '本局结束：赢家通吃主池；若有人全下且筹码不同，会按投入拆分边池。',
});

/**
 * Bill Chen's authoritative Texas Hold'em starting hand strength formula (0..20).
 */
function chenPreflopScore(holeCards) {
  if (!Array.isArray(holeCards) || holeCards.length < 2) return 0;
  const r1 = cardRank(holeCards[0]);
  const r2 = cardRank(holeCards[1]);
  const hi = Math.max(r1, r2);
  const lo = Math.min(r1, r2);
  const suited = cardSuit(holeCards[0]) === cardSuit(holeCards[1]);
  const pair = hi === lo;

  const baseMap = { 14: 10, 13: 8, 12: 7, 11: 6 };
  let score = baseMap[hi] ?? (hi / 2);
  if (pair) {
    score = Math.max(5, score * 2);
    if (hi === 5) score += 1;
  } else {
    if (suited) score += 2;
    const gap = hi - lo - 1;
    if (gap === 1) score -= 1;
    else if (gap === 2) score -= 2;
    else if (gap === 3) score -= 4;
    else if (gap >= 4) score -= 5;
    if (gap <= 1 && hi < 12) score += 1;
  }
  return Math.ceil(score);
}

/**
 * Deterministic fast Monte Carlo equity estimator (~1ms for 96 rollouts).
 * Strictly redacted: uses only seat 0's hole cards + public community cards.
 */
function estimatePostflopEquityPct(holeCards, communityCards, activeOpponents) {
  const oppCount = Math.max(1, Math.min(3, activeOpponents));
  const used = new Set([...holeCards, ...communityCards]);
  const pool = [];
  for (let c = 0; c < 52; c += 1) {
    if (!used.has(c)) pool.push(c);
  }
  const needBoard = Math.max(0, 5 - communityCards.length);
  const needTotal = needBoard + oppCount * 2;
  if (pool.length < needTotal) return 50;

  let seed = 2166136261;
  for (const c of holeCards) seed = Math.imul(seed ^ (c + 11), 16777619) >>> 0;
  for (const c of communityCards) seed = Math.imul(seed ^ (c + 37), 16777619) >>> 0;
  seed = Math.imul(seed ^ oppCount, 16777619) >>> 0;
  const rng = createRng(seed || 1);

  const TRIALS = 96;
  let winScore = 0;
  const work = pool.slice();
  const len = work.length;

  for (let t = 0; t < TRIALS; t += 1) {
    for (let i = 0; i < needTotal; i += 1) {
      const j = i + Math.floor(rng() * (len - i));
      const tmp = work[i];
      work[i] = work[j];
      work[j] = tmp;
    }
    const board = communityCards.slice();
    for (let b = 0; b < needBoard; b += 1) board.push(work[b]);
    const myBest = evaluateBestHand([...holeCards, ...board]);
    let beaten = false;
    let ties = 0;
    for (let o = 0; o < oppCount; o += 1) {
      const idx = needBoard + o * 2;
      const oppBest = evaluateBestHand([work[idx], work[idx + 1], ...board]);
      const cmp = compareHands(myBest, oppBest);
      if (cmp < 0) {
        beaten = true;
        break;
      }
      if (cmp === 0) ties += 1;
    }
    if (!beaten) {
      winScore += ties === 0 ? 1 : 1 / (ties + 1);
    }
  }
  return Math.round((winScore / TRIALS) * 100);
}

/**
 * Classifies one-pair strength relative to the community board (overpair/top/mid/low/board).
 */
function classifyOnePairContext(holeCards, communityCards, best) {
  if (best.category !== 1) return null;
  const boardRanks = communityCards.map(cardRank).sort((a, b) => b - a);
  const pairRank = best.tiebreakers[0];
  const r0 = cardRank(holeCards[0]);
  const r1 = cardRank(holeCards[1]);
  const pocketPair = r0 === r1 && r0 === pairRank;
  const boardPairHits = boardRanks.filter((r) => r === pairRank).length;
  if (boardPairHits >= 2 && r0 !== pairRank && r1 !== pairRank) return 'board_pair';
  if (pocketPair && pairRank > boardRanks[0]) return 'overpair';
  if (pairRank >= boardRanks[0]) return 'top_pair';
  if (boardRanks.length >= 2 && pairRank >= boardRanks[1]) return 'mid_pair';
  return 'low_pair';
}

/**
 * Plain-language beginner advisor for seat 0 (Chen preflop + equity vs pot-odds postflop).
 */
export function getBeginnerAdvice(state) {
  const seat0 = state?.players?.[0];
  if (!state || !seat0) return null;

  const streetTip = STREET_TUTORIAL_TIPS[state.phase] || '';
  if (state.phase === 'hand_over' || state.phase === 'showdown') {
    const evalHand =
      seat0.holeCards.length === 2 && state.communityCards.length >= 3
        ? evaluateBestHand([...seat0.holeCards, ...state.communityCards])
        : null;
    return {
      street: state.phase,
      handLabel: evalHand ? evalHand.name : '本局已结算',
      drawText: '',
      strength: 'settled',
      recommendedAction: null,
      reason: state.playerBusted
        ? '筹码已见底，点击「免费补充 1000 筹码」即可继续'
        : state.tableChampion
          ? '你已清空所有对手，拿下整桌冠军！'
          : '',
      streetTip,
    };
  }

  if (seat0.folded || seat0.eliminated) {
    return {
      street: state.phase,
      handLabel: '本局已弃牌',
      drawText: '',
      strength: 'folded',
      recommendedAction: null,
      reason: '已弃牌，正在等待其他玩家完成本手。',
      streetTip,
    };
  }

  const toCall = Math.max(0, state.currentBet - seat0.streetBet);
  const canCheck = toCall === 0;
  const legal = state.currentTurn === 0 ? getLegalActions(state, 0) : [];
  const hasRaise = legal.some((a) => a.action === 'raise');
  const activeOpponents = Math.max(
    1,
    (state.players || []).filter((p) => p.seat !== 0 && !p.folded && !p.eliminated).length,
  );
  const isHeadsUp = activeOpponents === 1;
  const potOddsPct = toCall > 0 ? Math.round((toCall / Math.max(1, state.pot + toCall)) * 100) : 0;

  if (state.phase === 'preflop') {
    const info = classifyPreflopHand(seat0.holeCards);
    const chen = chenPreflopScore(seat0.holeCards);
    // Short-handed (4-max / heads-up) plays meaningfully wider than 9-max
    const effectiveChen = chen + (isHeadsUp ? 2 : activeOpponents <= 2 ? 1 : 0);
    const callBBs = toCall / Math.max(1, state.bigBlind);

    let recommendedAction = canCheck ? 'check' : 'call';
    let reason = '';
    if (info.tier === 'premium' || effectiveChen >= 11) {
      recommendedAction = hasRaise && state.currentBet <= state.bigBlind * 5 ? 'raise' : canCheck ? 'check' : 'call';
      reason = '顶级起手牌，主动加注抢底池建立优势。';
    } else if (info.tier === 'playable' || effectiveChen >= 8) {
      if (canCheck) {
        recommendedAction = hasRaise ? 'raise' : 'check';
        reason = '中上起手牌，可以加注施压或拿先手看翻牌。';
      } else if (callBBs <= 5 || potOddsPct <= 36) {
        recommendedAction = state.currentBet <= state.bigBlind && hasRaise ? 'raise' : 'call';
        reason = `起手不错且补注不大（赔率 ${potOddsPct}%），放心跟注看翻牌。`;
      } else {
        recommendedAction = 'fold';
        reason = `对手重注压迫（需补 ${toCall}），这手牌硬拼风险偏高。`;
      }
    } else if (info.tier === 'speculative' || effectiveChen >= 6) {
      if (canCheck) {
        recommendedAction = 'check';
        reason = '免费过牌看翻牌，中两对/顺子/同花收益高。';
      } else if (callBBs <= 3 || potOddsPct <= 30) {
        recommendedAction = 'call';
        reason = `有连张/同花/对子潜力且赔率划算（${potOddsPct}%），跟注搏翻牌。`;
      } else {
        recommendedAction = 'fold';
        reason = `对手加注较重（赔率 ${potOddsPct}%），投机牌先弃不吃亏。`;
      }
    } else {
      if (canCheck) {
        recommendedAction = 'check';
        reason = '起手偏弱但不用掏筹码，免费过牌看翻牌碰运气。';
      } else if (callBBs <= 1 && potOddsPct <= 24) {
        recommendedAction = 'call';
        reason = `仅需补少量盲注（赔率 ${potOddsPct}%），小代价跟注看翻牌。`;
      } else {
        recommendedAction = 'fold';
        reason = `起手牌偏弱且需补 ${toCall}（赔率 ${potOddsPct}%），果断弃牌等好牌。`;
      }
    }

    return {
      street: 'preflop',
      handLabel: info.label,
      drawText: toCall > 0 ? `赔率${potOddsPct}%` : '免费看牌',
      strength: info.tier,
      recommendedAction,
      reason,
      streetTip,
    };
  }

  const allCards = [...seat0.holeCards, ...state.communityCards];
  const best = evaluateBestHand(allCards);
  const canStillDraw = state.phase === 'flop' || state.phase === 'turn';
  const rawDraws = canStillDraw ? detectPostflopDraws(allCards) : { flushDraw: false, oesd: false, gutshot: false };
  const draws = {
    flushDraw: best.category < 5 && rawDraws.flushDraw,
    oesd: best.category < 4 && rawDraws.oesd,
    gutshot: best.category < 4 && rawDraws.gutshot,
  };

  const equityPct = estimatePostflopEquityPct(seat0.holeCards, state.communityCards, activeOpponents);
  const pairCtx = classifyOnePairContext(seat0.holeCards, state.communityCards, best);

  const drawParts = [];
  if (draws.flushDraw) drawParts.push('听同花');
  if (draws.oesd) drawParts.push('听两头顺');
  else if (draws.gutshot) drawParts.push('卡顺听牌');
  const drawText = [drawParts.join('·'), `胜率${equityPct}%`].filter(Boolean).join(' · ');

  let strength = 'weak';
  if (best.category >= 2) strength = 'strong';
  else if (pairCtx === 'overpair' || pairCtx === 'top_pair') strength = 'strong';
  else if (pairCtx === 'mid_pair' || draws.flushDraw || draws.oesd) strength = 'medium';
  else if (pairCtx === 'low_pair' || draws.gutshot) strength = 'marginal';

  const pairTag =
    pairCtx === 'overpair'
      ? '超对'
      : pairCtx === 'top_pair'
        ? '顶对'
        : pairCtx === 'mid_pair'
          ? '中对'
          : pairCtx === 'low_pair'
            ? '底对'
            : '';
  const handNameText = pairTag ? `${best.name}(${pairTag})` : best.name;

  let recommendedAction = canCheck ? 'check' : 'fold';
  let reason = '';

  const valueRaiseThreshold = isHeadsUp ? 64 : 52;
  const strongDraw = draws.flushDraw || draws.oesd;

  if (best.category >= 2 || equityPct >= valueRaiseThreshold) {
    if (hasRaise && (canCheck || toCall <= state.pot)) {
      recommendedAction = 'raise';
      reason = `已成「${handNameText}」（估算胜率 ${equityPct}%），可以主动加注。`;
    } else {
      recommendedAction = canCheck ? 'check' : 'call';
      reason = `已成「${handNameText}」，估算胜率 ${equityPct}%，建议${canCheck ? '过牌' : '跟注'}。`;
    }
  } else if (canCheck) {
    if (strongDraw && hasRaise && state.phase === 'flop' && equityPct >= 42) {
      recommendedAction = 'raise';
      reason = `${drawParts.join('、')}补牌极多（胜率 ${equityPct}%），可以小额加注。`;
    } else if (strength === 'strong' || strength === 'medium') {
      recommendedAction = 'check';
      reason = `「${handNameText}」估算胜率 ${equityPct}%，可以过牌。`;
    } else {
      recommendedAction = 'check';
      reason = `当前估算胜率 ${equityPct}%，过牌无需再投入筹码。`;
    }
  } else if (equityPct + (strongDraw ? 6 : 0) >= potOddsPct) {
    recommendedAction = 'call';
    reason = `${drawParts.join('、')}估算胜率 ${equityPct}%，跟注赔率 ${potOddsPct}%。`
      + (equityPct < potOddsPct ? '有多种补牌机会，可考虑跟注。' : '可以跟注。');
  } else if (toCall <= state.bigBlind && equityPct >= 22) {
    recommendedAction = 'call';
    reason = `只需补极少筹码（${toCall}），跟注看牌性价比不错。`;
  } else {
    recommendedAction = 'fold';
    reason = `估算胜率 ${equityPct}%，明显低于跟注赔率 ${potOddsPct}%，果断弃牌止损。`;
  }

  return {
    street: state.phase,
    handLabel: `成牌：${handNameText}`,
    drawText,
    strength,
    recommendedAction,
    reason,
    streetTip,
  };
}
