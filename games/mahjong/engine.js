/**
 * Pure JSON-serializable Mahjong state machine strictly implementing RULES.md.
 * Command -> { state, events } protocol; never mutates input state.
 */

const query = new URL(import.meta.url).search;
const {
  TILE_KINDS,
  TOTAL_TILES,
  tileSuit,
  tileRank,
  isNumberTile,
  sortTiles,
  shuffleDeck,
} = await import(new URL(`./tiles.js${query}`, import.meta.url).href);
const {
  canWin,
  scoreWin,
  computeSinglePayment,
} = await import(new URL(`./rules.js${query}`, import.meta.url).href);

export const MAHJONG_STATE_VERSION = 1;
export const INITIAL_SCORE = 100;
export const REACTION_TIMEOUT_MS = 8000;

export function nextSeat(seat) {
  return (seat + 1) % 4;
}

export function getChiCombos(hand, tile) {
  if (!isNumberTile(tile)) return [];
  const rank = tileRank(tile);
  const suit = tileSuit(tile);
  const has = (id) => tileSuit(id) === suit && hand.includes(id);
  const combos = [];

  if (rank >= 3 && has(tile - 2) && has(tile - 1)) {
    combos.push([tile - 2, tile - 1]);
  }
  if (rank >= 2 && rank <= 8 && has(tile - 1) && has(tile + 1)) {
    combos.push([tile - 1, tile + 1]);
  }
  if (rank <= 7 && has(tile + 1) && has(tile + 2)) {
    combos.push([tile + 1, tile + 2]);
  }
  return combos;
}

function removeTilesOnce(hand, toRemove) {
  const next = hand.slice();
  for (const tile of toRemove) {
    const idx = next.indexOf(tile);
    if (idx < 0) {
      throw new Error(`Hand does not contain required tile ${tile}`);
    }
    next.splice(idx, 1);
  }
  return sortTiles(next);
}

function countInHand(hand, tile) {
  let n = 0;
  for (let i = 0; i < hand.length; i += 1) {
    if (hand[i] === tile) n += 1;
  }
  return n;
}

function dealRound({
  seed,
  roundNo,
  dealer,
  scores,
  stats,
  settings,
}) {
  const roundSeed = ((Number(seed) >>> 0) + Math.imul(roundNo, 2654435761)) >>> 0;
  const wall = shuffleDeck(roundSeed);
  const hands = [[], [], [], []];

  // Deal 13 tiles to each seat
  for (let r = 0; r < 13; r += 1) {
    for (let s = 0; s < 4; s += 1) {
      hands[s].push(wall.pop());
    }
  }
  // Dealer draws the 14th starting tile (wall left: 136 - 53 = 83)
  const firstDraw = wall.pop();
  hands[dealer].push(firstDraw);
  for (let s = 0; s < 4; s += 1) {
    hands[s] = sortTiles(hands[s]);
  }

  return {
    v: MAHJONG_STATE_VERSION,
    seed: Number(seed) >>> 0,
    roundNo,
    dealer,
    scores: scores.slice(),
    stats: { ...stats },
    settings: { ...settings },
    phase: 'playing', // 'playing' | 'awaiting_reaction' | 'round_over'
    wall,
    hands,
    melds: [[], [], [], []],
    discards: [],
    discardSeq: 0,
    currentTurn: dealer,
    drawnTile: firstDraw,
    turnFlags: {
      afterGang: false,
      lastDrawWasWallEmpty: false,
    },
    pendingReaction: null,
    lastSettlement: null,
  };
}

export function createInitialMahjongState({
  seed = Date.now() & 0x7fffffff,
  dealer = 0,
  scores = [INITIAL_SCORE, INITIAL_SCORE, INITIAL_SCORE, INITIAL_SCORE],
  roundNo = 1,
  stats = { played: 0, playerWins: 0, selfDraws: 0, multiWins: 0, draws: 0 },
  settings = { aiSpeed: 'normal', showTenpaiHint: true },
} = {}) {
  return dealRound({ seed, roundNo, dealer, scores, stats, settings });
}

/**
 * Returns all legal actions for the active seat during phase === 'playing'.
 */
export function getTurnLegalActions(state) {
  if (state.phase !== 'playing') return [];
  const seat = state.currentTurn;
  const hand = state.hands[seat];
  const melds = state.melds[seat];
  const actions = [];

  // 1. Self-draw win (only possible right after a draw, i.e., drawnTile !== null)
  if (state.drawnTile !== null && canWin(hand, melds)) {
    actions.push({ type: 'SELF_HU', seat });
  }

  // 2. Concealed gang (an_gang) & Add gang (bu_gang) — forbidden when wall is empty (RULES.md §2)
  if (state.drawnTile !== null && state.wall.length > 0) {
    const seenAnGang = new Set();
    for (const tile of hand) {
      if (!seenAnGang.has(tile) && countInHand(hand, tile) === 4) {
        seenAnGang.add(tile);
        actions.push({ type: 'AN_GANG', seat, tile });
      }
    }
    const seenBuGang = new Set();
    for (const meld of melds) {
      if (meld.type === 'pong') {
        const t = meld.tiles[0];
        if (!seenBuGang.has(t) && countInHand(hand, t) >= 1) {
          seenBuGang.add(t);
          actions.push({ type: 'BU_GANG', seat, tile: t });
        }
      }
    }
  }

  // 3. Discard any unique tile currently in hand
  const seenDiscard = new Set();
  for (const tile of hand) {
    if (!seenDiscard.has(tile)) {
      seenDiscard.add(tile);
      actions.push({ type: 'DISCARD', seat, tile });
    }
  }

  return actions;
}

function computeDiscardReactionOptions(state, discarder, tile) {
  const optionsBySeat = {};
  const wallHasTiles = state.wall.length > 0;
  const next = nextSeat(discarder);

  for (let s = 0; s < 4; s += 1) {
    if (s === discarder) continue;
    const hand = state.hands[s];
    const melds = state.melds[s];

    const canHu = canWin([...hand, tile], melds);
    const sameCount = countInHand(hand, tile);
    // Wall empty forbids chi/pong/ming_gang (RULES.md §2)
    const canMingGang = wallHasTiles && sameCount === 3;
    const canPong = wallHasTiles && sameCount >= 2;
    const chiCombos = wallHasTiles && s === next ? getChiCombos(hand, tile) : [];
    const canChi = chiCombos.length > 0;

    if (canHu || canMingGang || canPong || canChi) {
      optionsBySeat[s] = {
        canHu,
        canMingGang,
        canPong,
        canChi,
        chiCombos,
      };
    }
  }
  return optionsBySeat;
}

function computeRobGangReactionOptions(state, ganger, tile) {
  const optionsBySeat = {};
  for (let s = 0; s < 4; s += 1) {
    if (s === ganger) continue;
    if (canWin([...state.hands[s], tile], state.melds[s])) {
      optionsBySeat[s] = {
        canHu: true,
        canMingGang: false,
        canPong: false,
        canChi: false,
        chiCombos: [],
      };
    }
  }
  return optionsBySeat;
}

function enterDraw(state, seat, events, { afterGang = false } = {}) {
  if (state.wall.length === 0) {
    settleDrawRound(state, events);
    return;
  }
  const tile = state.wall.pop();
  state.hands[seat] = sortTiles([...state.hands[seat], tile]);
  state.currentTurn = seat;
  state.drawnTile = tile;
  state.phase = 'playing';
  state.pendingReaction = null;
  state.turnFlags = {
    afterGang,
    lastDrawWasWallEmpty: state.wall.length === 0,
  };
  events.push({ type: 'TILE_DRAWN', seat, tile, afterGang, wallRemaining: state.wall.length });
}

function settleDrawRound(state, events) {
  state.phase = 'round_over';
  state.drawnTile = null;
  state.pendingReaction = null;
  state.stats.played += 1;
  state.stats.draws += 1;
  state.lastSettlement = {
    kind: 'draw',
    roundNo: state.roundNo,
    dealer: state.dealer,
    nextDealer: state.dealer, // Dealer stays on draw (RULES.md §4.4)
    winTile: null,
    robbedTile: null,
    loserSeat: null,
    winners: [],
    transfers: [],
    scoreDeltas: [0, 0, 0, 0],
    scoresAfter: state.scores.slice(),
  };
  events.push({ type: 'ROUND_DRAW', roundNo: state.roundNo });
}

function settleSelfDrawWin(state, winnerSeat, events) {
  const isGangFlower = Boolean(state.turnFlags.afterGang);
  const isSeaBottom = Boolean(state.turnFlags.lastDrawWasWallEmpty) && !isGangFlower;
  const isWinnerDealer = winnerSeat === state.dealer;

  const baseBreakdown = scoreWin({
    handTiles: state.hands[winnerSeat],
    melds: state.melds[winnerSeat],
    isSelfDraw: true,
    isGangFlower,
    isRobGang: false,
    isSeaBottom,
    isWinnerDealer,
    isPayerDealer: false,
  });
  if (!baseBreakdown) {
    throw new Error(`Invalid self-draw win for seat ${winnerSeat}`);
  }

  const deltas = [0, 0, 0, 0];
  const transfers = [];
  for (let payer = 0; payer < 4; payer += 1) {
    if (payer === winnerSeat) continue;
    const isPayerDealer = payer === state.dealer;
    const amount = computeSinglePayment(
      baseBreakdown.subtotal,
      baseBreakdown.multiplier,
      isWinnerDealer,
      isPayerDealer,
    );
    deltas[payer] -= amount;
    deltas[winnerSeat] += amount;
    transfers.push({ from: payer, to: winnerSeat, amount });
  }

  for (let s = 0; s < 4; s += 1) {
    state.scores[s] += deltas[s];
  }

  const nextDealer = isWinnerDealer ? state.dealer : nextSeat(state.dealer);
  const winTile = state.drawnTile;
  state.phase = 'round_over';
  state.drawnTile = null;
  state.pendingReaction = null;
  state.stats.played += 1;
  state.stats.selfDraws += 1;
  if (winnerSeat === 0) state.stats.playerWins += 1;

  state.lastSettlement = {
    kind: 'self_draw',
    roundNo: state.roundNo,
    dealer: state.dealer,
    nextDealer,
    winTile,
    robbedTile: null,
    loserSeat: null,
    winners: [
      {
        seat: winnerSeat,
        hand: state.hands[winnerSeat].slice(),
        melds: JSON.parse(JSON.stringify(state.melds[winnerSeat])),
        breakdown: baseBreakdown,
        totalWon: deltas[winnerSeat],
      },
    ],
    transfers,
    scoreDeltas: deltas,
    scoresAfter: state.scores.slice(),
  };

  events.push({ type: 'ROUND_WIN', kind: 'self_draw', winners: [winnerSeat], deltas });
}

function settleDiscardOrRobWin(state, loserSeat, tile, winnerSeats, { isRobGang = false } = {}, events) {
  // Deterministic order: counter-clockwise starting from loser's next seat
  const orderedWinners = [...winnerSeats].sort(
    (a, b) => ((a - loserSeat + 4) % 4) - ((b - loserSeat + 4) % 4),
  );
  const deltas = [0, 0, 0, 0];
  const transfers = [];
  const winnersReport = [];
  const isPayerDealer = loserSeat === state.dealer;

  for (const wSeat of orderedWinners) {
    const isWinnerDealer = wSeat === state.dealer;
    const fullHand = sortTiles([...state.hands[wSeat], tile]);
    const breakdown = scoreWin({
      handTiles: fullHand,
      melds: state.melds[wSeat],
      isSelfDraw: false,
      isGangFlower: false,
      isRobGang,
      isSeaBottom: false,
      isWinnerDealer,
      isPayerDealer,
    });
    if (!breakdown) {
      throw new Error(`Invalid discard/rob win for seat ${wSeat}`);
    }
    const amount = breakdown.singlePayment;
    deltas[loserSeat] -= amount;
    deltas[wSeat] += amount;
    transfers.push({ from: loserSeat, to: wSeat, amount });
    winnersReport.push({
      seat: wSeat,
      hand: fullHand,
      melds: JSON.parse(JSON.stringify(state.melds[wSeat])),
      breakdown,
      totalWon: amount,
    });
  }

  for (let s = 0; s < 4; s += 1) {
    state.scores[s] += deltas[s];
  }

  // Next dealer: dealer stays if dealer is among winners; otherwise dealer's next seat (RULES.md §4.4)
  const dealerWon = orderedWinners.includes(state.dealer);
  const nextDealer = dealerWon ? state.dealer : nextSeat(state.dealer);

  state.phase = 'round_over';
  state.drawnTile = null;
  state.pendingReaction = null;
  state.stats.played += 1;
  if (orderedWinners.length > 1) state.stats.multiWins += 1;
  if (orderedWinners.includes(0)) state.stats.playerWins += 1;

  state.lastSettlement = {
    kind: isRobGang ? 'rob_gang' : orderedWinners.length > 1 ? 'multi_win' : 'discard_win',
    roundNo: state.roundNo,
    dealer: state.dealer,
    nextDealer,
    winTile: tile,
    robbedTile: isRobGang ? tile : null,
    loserSeat,
    winners: winnersReport,
    transfers,
    scoreDeltas: deltas,
    scoresAfter: state.scores.slice(),
  };

  events.push({
    type: 'ROUND_WIN',
    kind: state.lastSettlement.kind,
    winners: orderedWinners,
    loserSeat,
    deltas,
  });
}

function finalizeReactionWindow(state, events) {
  const rx = state.pendingReaction;
  if (!rx) return;

  const seats = Object.keys(rx.optionsBySeat).map(Number);
  for (const s of seats) {
    if (!rx.choicesBySeat[s]) return; // Still waiting on another seat
  }

  const huSeats = seats.filter((s) => rx.choicesBySeat[s].action === 'hu');

  if (rx.kind === 'rob_gang') {
    if (huSeats.length > 0) {
      // Rob-gang win: bu_gang fails, original pong stays intact, tile is robbed (RULES.md §2)
      settleDiscardOrRobWin(state, rx.sourceSeat, rx.tile, huSeats, { isRobGang: true }, events);
      return;
    }
    // All passed -> bu_gang succeeds! Upgrade pong meld and draw replacement tile
    const ganger = rx.sourceSeat;
    const pongMeld = state.melds[ganger].find((m) => m.type === 'pong' && m.tiles[0] === rx.tile);
    if (!pongMeld) {
      throw new Error(`Missing pong meld for bu_gang tile ${rx.tile}`);
    }
    pongMeld.type = 'bu_gang';
    pongMeld.tiles = [rx.tile, rx.tile, rx.tile, rx.tile];
    events.push({ type: 'MELD_CREATED', seat: ganger, meldType: 'bu_gang', tile: rx.tile });
    enterDraw(state, ganger, events, { afterGang: true });
    return;
  }

  // Normal discard reaction resolution: Hu (multi-win) > MingGang / Pong > Chi > Pass
  if (huSeats.length > 0) {
    settleDiscardOrRobWin(state, rx.sourceSeat, rx.tile, huSeats, { isRobGang: false }, events);
    return;
  }

  const mingGangSeat = seats.find((s) => rx.choicesBySeat[s].action === 'ming_gang');
  if (mingGangSeat !== undefined) {
    const claimed = state.discards.pop();
    if (!claimed || claimed.tile !== rx.tile) {
      throw new Error('Discard claim mismatch for ming_gang');
    }
    state.hands[mingGangSeat] = removeTilesOnce(state.hands[mingGangSeat], [rx.tile, rx.tile, rx.tile]);
    state.melds[mingGangSeat].push({
      type: 'ming_gang',
      tiles: [rx.tile, rx.tile, rx.tile, rx.tile],
      from: rx.sourceSeat,
    });
    events.push({ type: 'MELD_CREATED', seat: mingGangSeat, meldType: 'ming_gang', tile: rx.tile });
    enterDraw(state, mingGangSeat, events, { afterGang: true });
    return;
  }

  const pongSeat = seats.find((s) => rx.choicesBySeat[s].action === 'pong');
  if (pongSeat !== undefined) {
    const claimed = state.discards.pop();
    if (!claimed || claimed.tile !== rx.tile) {
      throw new Error('Discard claim mismatch for pong');
    }
    state.hands[pongSeat] = removeTilesOnce(state.hands[pongSeat], [rx.tile, rx.tile]);
    state.melds[pongSeat].push({
      type: 'pong',
      tiles: [rx.tile, rx.tile, rx.tile],
      from: rx.sourceSeat,
    });
    state.currentTurn = pongSeat;
    state.drawnTile = null;
    state.phase = 'playing';
    state.pendingReaction = null;
    state.turnFlags = { afterGang: false, lastDrawWasWallEmpty: false };
    events.push({ type: 'MELD_CREATED', seat: pongSeat, meldType: 'pong', tile: rx.tile });
    return;
  }

  const chiSeat = seats.find((s) => rx.choicesBySeat[s].action === 'chi');
  if (chiSeat !== undefined) {
    const combo = rx.choicesBySeat[chiSeat].combo;
    const claimed = state.discards.pop();
    if (!claimed || claimed.tile !== rx.tile) {
      throw new Error('Discard claim mismatch for chi');
    }
    state.hands[chiSeat] = removeTilesOnce(state.hands[chiSeat], combo);
    state.melds[chiSeat].push({
      type: 'chi',
      tiles: sortTiles([...combo, rx.tile]),
      from: rx.sourceSeat,
    });
    state.currentTurn = chiSeat;
    state.drawnTile = null;
    state.phase = 'playing';
    state.pendingReaction = null;
    state.turnFlags = { afterGang: false, lastDrawWasWallEmpty: false };
    events.push({ type: 'MELD_CREATED', seat: chiSeat, meldType: 'chi', tile: rx.tile, combo });
    return;
  }

  // Everyone passed -> draw for next seat (or draw round if wall empty)
  enterDraw(state, nextSeat(rx.sourceSeat), events, { afterGang: false });
}

export function dispatchMahjongCommand(state, command) {
  if (!state || typeof state !== 'object') {
    throw new Error('Invalid mahjong state');
  }
  if (!command || typeof command !== 'object' || typeof command.type !== 'string') {
    throw new Error('Invalid mahjong command');
  }

  const next = JSON.parse(JSON.stringify(state));
  const events = [];

  switch (command.type) {
    case 'DISCARD': {
      if (next.phase !== 'playing') {
        throw new Error(`Cannot DISCARD during phase ${next.phase}`);
      }
      if (command.seat !== next.currentTurn) {
        throw new Error(`Not seat ${command.seat}'s turn (current: ${next.currentTurn})`);
      }
      const tile = command.tile;
      next.hands[command.seat] = removeTilesOnce(next.hands[command.seat], [tile]);
      next.discardSeq += 1;
      next.discards.push({ seat: command.seat, tile, seq: next.discardSeq });
      next.drawnTile = null;
      next.turnFlags = { afterGang: false, lastDrawWasWallEmpty: false };
      events.push({ type: 'TILE_DISCARDED', seat: command.seat, tile });

      const optionsBySeat = computeDiscardReactionOptions(next, command.seat, tile);
      const respondingSeats = Object.keys(optionsBySeat);
      if (respondingSeats.length === 0) {
        enterDraw(next, nextSeat(command.seat), events, { afterGang: false });
      } else {
        next.phase = 'awaiting_reaction';
        next.pendingReaction = {
          kind: 'discard',
          sourceSeat: command.seat,
          tile,
          optionsBySeat,
          choicesBySeat: {},
          remainingMs: REACTION_TIMEOUT_MS,
        };
        events.push({ type: 'REACTION_OPENED', kind: 'discard', tile, seats: respondingSeats.map(Number) });
      }
      return { state: next, events };
    }

    case 'SELF_HU': {
      if (next.phase !== 'playing' || command.seat !== next.currentTurn || next.drawnTile === null) {
        throw new Error('SELF_HU not allowed in current state');
      }
      if (!canWin(next.hands[command.seat], next.melds[command.seat])) {
        throw new Error('Hand is not a winning hand');
      }
      settleSelfDrawWin(next, command.seat, events);
      return { state: next, events };
    }

    case 'AN_GANG': {
      if (next.phase !== 'playing' || command.seat !== next.currentTurn || next.drawnTile === null) {
        throw new Error('AN_GANG not allowed in current state');
      }
      if (next.wall.length === 0) {
        throw new Error('AN_GANG forbidden when wall is empty');
      }
      const tile = command.tile;
      if (countInHand(next.hands[command.seat], tile) !== 4) {
        throw new Error(`AN_GANG requires 4 copies of tile ${tile}`);
      }
      next.hands[command.seat] = removeTilesOnce(next.hands[command.seat], [tile, tile, tile, tile]);
      next.melds[command.seat].push({
        type: 'an_gang',
        tiles: [tile, tile, tile, tile],
        from: command.seat,
      });
      events.push({ type: 'MELD_CREATED', seat: command.seat, meldType: 'an_gang', tile });
      enterDraw(next, command.seat, events, { afterGang: true });
      return { state: next, events };
    }

    case 'BU_GANG': {
      if (next.phase !== 'playing' || command.seat !== next.currentTurn || next.drawnTile === null) {
        throw new Error('BU_GANG not allowed in current state');
      }
      if (next.wall.length === 0) {
        throw new Error('BU_GANG forbidden when wall is empty');
      }
      const tile = command.tile;
      const pongMeld = next.melds[command.seat].find((m) => m.type === 'pong' && m.tiles[0] === tile);
      if (!pongMeld || countInHand(next.hands[command.seat], tile) < 1) {
        throw new Error(`BU_GANG requires existing pong meld and 4th copy of tile ${tile}`);
      }
      // Remove 4th tile from hand; held either in pendingReaction (if robbable) or upgraded immediately
      next.hands[command.seat] = removeTilesOnce(next.hands[command.seat], [tile]);
      next.drawnTile = null;

      const robOpts = computeRobGangReactionOptions(next, command.seat, tile);
      const robSeats = Object.keys(robOpts);
      if (robSeats.length === 0) {
        pongMeld.type = 'bu_gang';
        pongMeld.tiles = [tile, tile, tile, tile];
        events.push({ type: 'MELD_CREATED', seat: command.seat, meldType: 'bu_gang', tile });
        enterDraw(next, command.seat, events, { afterGang: true });
      } else {
        next.phase = 'awaiting_reaction';
        next.pendingReaction = {
          kind: 'rob_gang',
          sourceSeat: command.seat,
          tile,
          optionsBySeat: robOpts,
          choicesBySeat: {},
          remainingMs: REACTION_TIMEOUT_MS,
        };
        events.push({ type: 'REACTION_OPENED', kind: 'rob_gang', tile, seats: robSeats.map(Number) });
      }
      return { state: next, events };
    }

    case 'REACT': {
      if (next.phase !== 'awaiting_reaction' || !next.pendingReaction) {
        throw new Error('No pending reaction window');
      }
      const seat = command.seat;
      const opts = next.pendingReaction.optionsBySeat[seat];
      if (!opts) {
        throw new Error(`Seat ${seat} has no pending reaction`);
      }
      if (next.pendingReaction.choicesBySeat[seat]) {
        return { state: next, events: [{ type: 'IGNORED', reason: 'already_reacted' }] };
      }

      const action = command.action;
      if (action === 'hu') {
        if (!opts.canHu) throw new Error(`Seat ${seat} cannot HU`);
        next.pendingReaction.choicesBySeat[seat] = { action: 'hu' };
      } else if (action === 'ming_gang') {
        if (!opts.canMingGang) throw new Error(`Seat ${seat} cannot MING_GANG`);
        next.pendingReaction.choicesBySeat[seat] = { action: 'ming_gang' };
      } else if (action === 'pong') {
        if (!opts.canPong) throw new Error(`Seat ${seat} cannot PONG`);
        next.pendingReaction.choicesBySeat[seat] = { action: 'pong' };
      } else if (action === 'chi') {
        if (!opts.canChi) throw new Error(`Seat ${seat} cannot CHI`);
        const combo = Array.isArray(command.combo) ? sortTiles(command.combo) : opts.chiCombos[0];
        const valid = opts.chiCombos.some((c) => c[0] === combo[0] && c[1] === combo[1]);
        if (!valid) throw new Error(`Invalid CHI combo for seat ${seat}`);
        next.pendingReaction.choicesBySeat[seat] = { action: 'chi', combo };
      } else if (action === 'pass') {
        next.pendingReaction.choicesBySeat[seat] = { action: 'pass' };
      } else {
        throw new Error(`Unknown reaction action: ${action}`);
      }

      events.push({ type: 'REACTION_RECORDED', seat, action });
      finalizeReactionWindow(next, events);
      return { state: next, events };
    }

    case 'UPDATE_REACTION_MS': {
      if (next.pendingReaction) {
        next.pendingReaction.remainingMs = Math.max(0, Math.round(Number(command.remainingMs) || 0));
      }
      return { state: next, events };
    }

    case 'REACTION_TIMEOUT': {
      if (next.phase !== 'awaiting_reaction' || !next.pendingReaction) {
        return { state: next, events };
      }
      const rx = next.pendingReaction;
      const optionSeats = Object.keys(rx.optionsBySeat).map(Number);
      const hasSeatArg = command.seat !== undefined && command.seat !== null && command.seat !== '';
      const parsedSeat = hasSeatArg ? Number(command.seat) : NaN;
      const isRespondingSeat = Number.isInteger(parsedSeat) && Boolean(rx.optionsBySeat[parsedSeat]);

      if (isRespondingSeat) {
        if (rx.choicesBySeat[parsedSeat]) {
          // Seat already reacted -> no-op (consistent with REACT already_reacted), never close window early
          return { state: next, events: [{ type: 'IGNORED', reason: 'already_reacted' }] };
        }
        rx.choicesBySeat[parsedSeat] = { action: 'pass' };
        events.push({ type: 'REACTION_TIMEOUT_PASS', seat: parsedSeat });
      } else {
        // Whole-window timeout (no seat arg, or non-responding seat fallback): pass all undecided seats
        for (const s of optionSeats) {
          if (!rx.choicesBySeat[s]) {
            rx.choicesBySeat[s] = { action: 'pass' };
            events.push({ type: 'REACTION_TIMEOUT_PASS', seat: s });
          }
        }
      }
      finalizeReactionWindow(next, events);
      return { state: next, events };
    }

    case 'START_NEXT_ROUND': {
      if (next.phase !== 'round_over' || !next.lastSettlement) {
        throw new Error('Cannot start next round before current round ends');
      }
      const fresh = dealRound({
        seed: next.seed,
        roundNo: next.roundNo + 1,
        dealer: next.lastSettlement.nextDealer,
        scores: next.scores,
        stats: next.stats,
        settings: next.settings,
      });
      events.push({ type: 'ROUND_STARTED', roundNo: fresh.roundNo, dealer: fresh.dealer });
      return { state: fresh, events };
    }

    case 'UPDATE_SETTINGS': {
      const patch = command.settings || {};
      if (['fast', 'normal', 'slow'].includes(patch.aiSpeed)) {
        next.settings.aiSpeed = patch.aiSpeed;
      }
      if (typeof patch.showTenpaiHint === 'boolean') {
        next.settings.showTenpaiHint = patch.showTenpaiHint;
      }
      return { state: next, events };
    }

    case 'RESTART_ROUND': {
      if (next.phase === 'round_over') {
        throw new Error('Cannot restart a finished round; use START_NEXT_ROUND or RESET_MATCH');
      }
      const freshSeed = Number.isFinite(Number(command.seed))
        ? Number(command.seed) >>> 0
        : (next.seed + 7919) >>> 0;
      const fresh = dealRound({
        seed: freshSeed,
        roundNo: next.roundNo,
        dealer: next.dealer,
        scores: next.scores,
        stats: next.stats,
        settings: next.settings,
      });
      events.push({ type: 'ROUND_RESTARTED', roundNo: fresh.roundNo, dealer: fresh.dealer });
      return { state: fresh, events };
    }

    case 'RESET_MATCH': {
      const fresh = createInitialMahjongState({
        seed: Number.isFinite(Number(command.seed)) ? Number(command.seed) : (next.seed + 131) >>> 0,
        settings: next.settings,
      });
      events.push({ type: 'MATCH_RESET' });
      return { state: fresh, events };
    }

    default:
      throw new Error(`Unknown mahjong command: ${command.type}`);
  }
}

/**
 * Invariant check: verifies exact 136-tile conservation (4 copies of every tile 0..33).
 */
export function assertTileConservation(state) {
  const counts = new Array(TILE_KINDS).fill(0);
  let total = 0;

  const add = (id) => {
    if (!Number.isInteger(id) || id < 0 || id >= TILE_KINDS) {
      throw new Error(`Invalid tile id in state: ${id}`);
    }
    counts[id] += 1;
    total += 1;
  };

  for (const t of state.wall) add(t);
  for (let s = 0; s < 4; s += 1) {
    for (const t of state.hands[s]) add(t);
    for (const m of state.melds[s]) {
      for (const t of m.tiles) add(t);
    }
  }
  for (const d of state.discards) add(d.tile);

  // During rob_gang window or after rob_gang settlement, the 4th tile is held in pendingReaction / lastSettlement
  if (state.pendingReaction && state.pendingReaction.kind === 'rob_gang') {
    add(state.pendingReaction.tile);
  }
  if (state.lastSettlement && state.lastSettlement.robbedTile !== null) {
    add(state.lastSettlement.robbedTile);
  }

  if (total !== TOTAL_TILES) {
    throw new Error(`Tile conservation failed: expected ${TOTAL_TILES}, got ${total}`);
  }
  for (let id = 0; id < TILE_KINDS; id += 1) {
    if (counts[id] !== 4) {
      throw new Error(`Tile conservation failed for tile ${id}: expected 4, got ${counts[id]}`);
    }
  }
  return true;
}

function isValidMeld(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
  if (!['chi', 'pong', 'ming_gang', 'bu_gang', 'an_gang'].includes(m.type)) return false;
  if (!Number.isInteger(m.from) || m.from < 0 || m.from > 3) return false;
  if (!Array.isArray(m.tiles)) return false;
  for (const t of m.tiles) {
    if (!Number.isInteger(t) || t < 0 || t >= TILE_KINDS) return false;
  }
  if (m.type === 'pong') {
    return m.tiles.length === 3 && m.tiles[0] === m.tiles[1] && m.tiles[1] === m.tiles[2];
  }
  if (m.type === 'chi') {
    if (m.tiles.length !== 3) return false;
    const s = sortTiles(m.tiles);
    return (
      isNumberTile(s[0]) &&
      isNumberTile(s[1]) &&
      isNumberTile(s[2]) &&
      tileSuit(s[0]) === tileSuit(s[1]) &&
      tileSuit(s[1]) === tileSuit(s[2]) &&
      s[1] === s[0] + 1 &&
      s[2] === s[1] + 1
    );
  }
  // ming_gang / bu_gang / an_gang
  return (
    m.tiles.length === 4 &&
    m.tiles[0] === m.tiles[1] &&
    m.tiles[1] === m.tiles[2] &&
    m.tiles[2] === m.tiles[3]
  );
}

function isPlainObj(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function isValidTileIdInt(t) {
  return Number.isInteger(t) && t >= 0 && t < TILE_KINDS;
}

function isSameChiCombos(actual, expected) {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i += 1) {
    const a = actual[i];
    const e = expected[i];
    if (!Array.isArray(a) || a.length !== 2 || a[0] !== e[0] || a[1] !== e[1]) {
      return false;
    }
  }
  return true;
}

function isValidSettlementWinner(w) {
  if (!isPlainObj(w)) return false;
  if (!Number.isInteger(w.seat) || w.seat < 0 || w.seat > 3) return false;
  if (typeof w.totalWon !== 'number' || !Number.isFinite(w.totalWon) || w.totalWon < 0) return false;
  if (!Array.isArray(w.melds) || w.melds.length > 4) return false;
  for (const m of w.melds) {
    if (!isValidMeld(m)) return false;
  }
  if (!Array.isArray(w.hand) || !w.hand.every(isValidTileIdInt)) return false;
  if (w.hand.length + w.melds.length * 3 !== 14) return false;

  const bd = w.breakdown;
  if (!isPlainObj(bd)) return false;
  if (!Array.isArray(bd.patterns) || !Array.isArray(bd.extras)) return false;
  for (const p of bd.patterns) {
    if (!isPlainObj(p) || typeof p.id !== 'string' || typeof p.name !== 'string' || typeof p.base !== 'number' || !Number.isFinite(p.base)) {
      return false;
    }
  }
  for (const e of bd.extras) {
    if (!isPlainObj(e) || typeof e.id !== 'string' || typeof e.name !== 'string' || typeof e.points !== 'number' || !Number.isFinite(e.points)) {
      return false;
    }
  }
  for (const numField of ['baseTotal', 'subtotal', 'multiplier', 'singlePayment']) {
    if (typeof bd[numField] !== 'number' || !Number.isFinite(bd[numField])) return false;
  }
  if (typeof bd.isMenQing !== 'boolean' || typeof bd.isSelfDraw !== 'boolean') return false;
  return true;
}

function sameIntArray(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameMelds(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].type !== b[i].type || a[i].from !== b[i].from || !sameIntArray(a[i].tiles, b[i].tiles)) {
      return false;
    }
  }
  return true;
}

function sameTransfers(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].from !== b[i].from || a[i].to !== b[i].to || a[i].amount !== b[i].amount) {
      return false;
    }
  }
  return true;
}

function hasAnyGangMeld(melds) {
  return melds.some((m) => m.type === 'an_gang' || m.type === 'ming_gang' || m.type === 'bu_gang');
}

export function isValidMahjongState(raw) {
  if (!isPlainObj(raw)) return false;
  if (raw.v !== MAHJONG_STATE_VERSION) return false;
  if (!Number.isInteger(raw.seed) || raw.seed < 0) return false;
  if (!Number.isInteger(raw.roundNo) || raw.roundNo < 1) return false;
  if (!['playing', 'awaiting_reaction', 'round_over'].includes(raw.phase)) return false;
  if (!Number.isInteger(raw.dealer) || raw.dealer < 0 || raw.dealer > 3) return false;
  if (!Number.isInteger(raw.currentTurn) || raw.currentTurn < 0 || raw.currentTurn > 3) return false;
  if (!Number.isInteger(raw.discardSeq) || raw.discardSeq < 0) return false;

  // Scores (zero-sum integers totaling INITIAL_SCORE * 4), stats, settings, turnFlags
  if (
    !Array.isArray(raw.scores) ||
    raw.scores.length !== 4 ||
    !raw.scores.every((n) => Number.isInteger(n)) ||
    raw.scores.reduce((a, b) => a + b, 0) !== INITIAL_SCORE * 4
  ) {
    return false;
  }
  if (!isPlainObj(raw.stats)) return false;
  for (const k of ['played', 'playerWins', 'selfDraws', 'multiWins', 'draws']) {
    if (!Number.isInteger(raw.stats[k]) || raw.stats[k] < 0) return false;
  }
  if (!isPlainObj(raw.settings)) return false;
  if (!['fast', 'normal', 'slow'].includes(raw.settings.aiSpeed)) return false;
  if (typeof raw.settings.showTenpaiHint !== 'boolean') return false;
  if (!isPlainObj(raw.turnFlags)) return false;
  if (typeof raw.turnFlags.afterGang !== 'boolean' || typeof raw.turnFlags.lastDrawWasWallEmpty !== 'boolean') {
    return false;
  }

  // Wall, hands, melds, discards structure
  if (!Array.isArray(raw.wall) || !Array.isArray(raw.hands) || raw.hands.length !== 4) return false;
  if (!Array.isArray(raw.melds) || raw.melds.length !== 4) return false;
  if (!Array.isArray(raw.discards)) return false;
  if (raw.discardSeq < raw.discards.length) return false;
  let prevSeq = 0;
  for (const d of raw.discards) {
    if (
      !isPlainObj(d) ||
      !Number.isInteger(d.seat) ||
      d.seat < 0 ||
      d.seat > 3 ||
      !isValidTileIdInt(d.tile) ||
      !Number.isInteger(d.seq) ||
      d.seq <= prevSeq ||
      d.seq > raw.discardSeq
    ) {
      return false;
    }
    prevSeq = d.seq;
  }

  for (let s = 0; s < 4; s += 1) {
    if (!Array.isArray(raw.hands[s]) || !Array.isArray(raw.melds[s])) return false;
    if (!raw.hands[s].every(isValidTileIdInt)) return false;
    if (raw.melds[s].length > 4) return false;
    for (const m of raw.melds[s]) {
      if (!isValidMeld(m)) return false;
    }
  }

  // Phase-specific hand size, drawnTile, turnFlags, pendingReaction & lastSettlement invariants
  if (raw.phase === 'playing') {
    if (raw.pendingReaction !== null) return false;
    if (raw.lastSettlement !== null) return false;
    for (let s = 0; s < 4; s += 1) {
      const effective = raw.hands[s].length + raw.melds[s].length * 3;
      const expected = s === raw.currentTurn ? 14 : 13;
      if (effective !== expected) return false;
    }
    if (raw.drawnTile !== null) {
      if (!isValidTileIdInt(raw.drawnTile) || !raw.hands[raw.currentTurn].includes(raw.drawnTile)) {
        return false;
      }
      if (raw.turnFlags.lastDrawWasWallEmpty !== (raw.wall.length === 0)) return false;
      if (raw.turnFlags.afterGang && !hasAnyGangMeld(raw.melds[raw.currentTurn])) return false;
    } else {
      // After pong/chi (no draw): turnFlags must both be false
      if (raw.turnFlags.afterGang || raw.turnFlags.lastDrawWasWallEmpty) return false;
    }
  } else if (raw.phase === 'awaiting_reaction') {
    if (raw.drawnTile !== null) return false;
    if (raw.lastSettlement !== null) return false;
    if (!isPlainObj(raw.pendingReaction)) return false;
    const rx = raw.pendingReaction;
    if (!['discard', 'rob_gang'].includes(rx.kind)) return false;
    if (!Number.isInteger(rx.sourceSeat) || rx.sourceSeat < 0 || rx.sourceSeat > 3) return false;
    if (!isValidTileIdInt(rx.tile)) return false;
    if (!isPlainObj(rx.optionsBySeat) || Object.keys(rx.optionsBySeat).length === 0) return false;
    if (!isPlainObj(rx.choicesBySeat)) return false;
    if (typeof rx.remainingMs !== 'number' || !Number.isFinite(rx.remainingMs) || rx.remainingMs < 0) {
      return false;
    }
    for (let s = 0; s < 4; s += 1) {
      const effective = raw.hands[s].length + raw.melds[s].length * 3;
      if (effective !== 13) return false;
    }

    // Verify source context and turnFlags match reaction kind
    if (rx.kind === 'discard') {
      if (raw.turnFlags.afterGang || raw.turnFlags.lastDrawWasWallEmpty) return false;
      if (raw.discards.length === 0) return false;
      const lastDiscard = raw.discards[raw.discards.length - 1];
      if (lastDiscard.seat !== rx.sourceSeat || lastDiscard.tile !== rx.tile) return false;
    } else {
      // rob_gang: sourceSeat must have an existing pong meld for rx.tile and wall must not be empty
      if (raw.wall.length === 0) return false;
      if (raw.turnFlags.lastDrawWasWallEmpty) return false;
      if (raw.turnFlags.afterGang && !hasAnyGangMeld(raw.melds[rx.sourceSeat])) return false;
      const hasPong = raw.melds[rx.sourceSeat].some((m) => m.type === 'pong' && m.tiles[0] === rx.tile);
      if (!hasPong) return false;
    }

    // Recompute optionsBySeat from actual hands/melds/wall so forged options cannot slip through
    const expectedOpts =
      rx.kind === 'discard'
        ? computeDiscardReactionOptions(raw, rx.sourceSeat, rx.tile)
        : computeRobGangReactionOptions(raw, rx.sourceSeat, rx.tile);
    const expectedKeys = Object.keys(expectedOpts).sort();
    const actualKeys = Object.keys(rx.optionsBySeat).sort();
    if (expectedKeys.length === 0 || expectedKeys.length !== actualKeys.length) return false;
    for (let i = 0; i < expectedKeys.length; i += 1) {
      if (actualKeys[i] !== expectedKeys[i]) return false;
      const k = expectedKeys[i];
      const opt = rx.optionsBySeat[k];
      const exp = expectedOpts[k];
      if (!isPlainObj(opt)) return false;
      if (
        opt.canHu !== exp.canHu ||
        opt.canMingGang !== exp.canMingGang ||
        opt.canPong !== exp.canPong ||
        opt.canChi !== exp.canChi ||
        !isSameChiCombos(opt.chiCombos, exp.chiCombos)
      ) {
        return false;
      }
    }

    // Validate every recorded choice in choicesBySeat against recomputed options
    const choiceKeys = Object.keys(rx.choicesBySeat);
    if (choiceKeys.length >= expectedKeys.length) return false; // Already fully decided should not be awaiting_reaction
    for (const k of choiceKeys) {
      if (!expectedOpts[k]) return false;
      const choice = rx.choicesBySeat[k];
      if (!isPlainObj(choice) || typeof choice.action !== 'string') return false;
      const exp = expectedOpts[k];
      if (choice.action === 'pass') {
        continue;
      } else if (choice.action === 'hu') {
        if (!exp.canHu) return false;
      } else if (choice.action === 'ming_gang') {
        if (!exp.canMingGang) return false;
      } else if (choice.action === 'pong') {
        if (!exp.canPong) return false;
      } else if (choice.action === 'chi') {
        if (!exp.canChi || !Array.isArray(choice.combo) || choice.combo.length !== 2) return false;
        if (!choice.combo.every(isValidTileIdInt)) return false;
        const sortedCombo = sortTiles(choice.combo);
        const match = exp.chiCombos.some((c) => c[0] === sortedCombo[0] && c[1] === sortedCombo[1]);
        if (!match) return false;
      } else {
        return false;
      }
    }
  } else if (raw.phase === 'round_over') {
    if (raw.pendingReaction !== null) return false;
    if (raw.drawnTile !== null) return false;
    const st = raw.lastSettlement;
    if (!isPlainObj(st)) return false;
    if (!['draw', 'self_draw', 'discard_win', 'multi_win', 'rob_gang'].includes(st.kind)) return false;
    if (st.roundNo !== raw.roundNo) return false;
    if (st.dealer !== raw.dealer) return false;
    if (!Number.isInteger(st.nextDealer) || st.nextDealer < 0 || st.nextDealer > 3) return false;
    if (!Array.isArray(st.winners)) return false;
    if (!Array.isArray(st.transfers)) return false;
    if (!Array.isArray(st.scoreDeltas) || st.scoreDeltas.length !== 4) return false;
    if (!st.scoreDeltas.every((n) => Number.isInteger(n))) return false;
    if (st.scoreDeltas.reduce((a, b) => a + b, 0) !== 0) return false;
    if (!Array.isArray(st.scoresAfter) || st.scoresAfter.length !== 4) return false;
    if (!st.scoresAfter.every((n, i) => Number.isInteger(n) && n === raw.scores[i])) {
      return false;
    }

    for (const tr of st.transfers) {
      if (
        !isPlainObj(tr) ||
        !Number.isInteger(tr.from) ||
        tr.from < 0 ||
        tr.from > 3 ||
        !Number.isInteger(tr.to) ||
        tr.to < 0 ||
        tr.to > 3 ||
        tr.from === tr.to ||
        !Number.isInteger(tr.amount) ||
        tr.amount < 0
      ) {
        return false;
      }
    }

    const winnerSeatSet = new Set();
    for (const w of st.winners) {
      if (!isValidSettlementWinner(w)) return false;
      if (winnerSeatSet.has(w.seat)) return false;
      winnerSeatSet.add(w.seat);
    }

    // Derive exact nextDealer from kind/dealer/winners (RULES.md §4.4)
    const expectedNextDealer =
      st.kind === 'draw'
        ? raw.dealer
        : winnerSeatSet.has(raw.dealer)
          ? raw.dealer
          : nextSeat(raw.dealer);
    if (st.nextDealer !== expectedNextDealer) return false;

    if (st.kind === 'draw') {
      if (st.winners.length !== 0 || st.transfers.length !== 0) return false;
      if (st.loserSeat !== null || st.winTile !== null || st.robbedTile !== null) return false;
      if (!st.scoreDeltas.every((d) => d === 0)) return false;
      if (raw.wall.length !== 0) return false;
      if (raw.turnFlags.afterGang || raw.turnFlags.lastDrawWasWallEmpty) return false;
      for (let s = 0; s < 4; s += 1) {
        if (raw.hands[s].length + raw.melds[s].length * 3 !== 13) return false;
      }
    } else if (st.kind === 'self_draw') {
      if (st.winners.length !== 1 || st.transfers.length !== 3) return false;
      if (st.loserSeat !== null || st.robbedTile !== null) return false;
      if (!isValidTileIdInt(st.winTile)) return false;
      const w = st.winners[0];
      const wSeat = w.seat;
      if (wSeat !== raw.currentTurn) return false;
      if (!raw.hands[wSeat].includes(st.winTile)) return false;
      if (raw.turnFlags.lastDrawWasWallEmpty !== (raw.wall.length === 0)) return false;
      if (raw.turnFlags.afterGang && !hasAnyGangMeld(raw.melds[wSeat])) return false;
      for (let s = 0; s < 4; s += 1) {
        const expected = s === wSeat ? 14 : 13;
        if (raw.hands[s].length + raw.melds[s].length * 3 !== expected) return false;
      }

      // Cross-check winner hand/melds and recompute breakdown, transfers, and scoreDeltas
      if (!sameIntArray(w.hand, sortTiles(raw.hands[wSeat]))) return false;
      if (!sameMelds(w.melds, raw.melds[wSeat])) return false;

      const isGangFlower = Boolean(raw.turnFlags.afterGang);
      const isSeaBottom = Boolean(raw.turnFlags.lastDrawWasWallEmpty) && !isGangFlower;
      const isWinnerDealer = wSeat === raw.dealer;
      const expectedBd = scoreWin({
        handTiles: raw.hands[wSeat],
        melds: raw.melds[wSeat],
        isSelfDraw: true,
        isGangFlower,
        isRobGang: false,
        isSeaBottom,
        isWinnerDealer,
        isPayerDealer: false,
      });
      if (!expectedBd || JSON.stringify(w.breakdown) !== JSON.stringify(expectedBd)) return false;

      const expectedDeltas = [0, 0, 0, 0];
      const expectedTransfers = [];
      for (let payer = 0; payer < 4; payer += 1) {
        if (payer === wSeat) continue;
        const amount = computeSinglePayment(
          expectedBd.subtotal,
          expectedBd.multiplier,
          isWinnerDealer,
          payer === raw.dealer,
        );
        expectedDeltas[payer] -= amount;
        expectedDeltas[wSeat] += amount;
        expectedTransfers.push({ from: payer, to: wSeat, amount });
      }
      if (w.totalWon !== expectedDeltas[wSeat]) return false;
      if (!sameIntArray(st.scoreDeltas, expectedDeltas)) return false;
      if (!sameTransfers(st.transfers, expectedTransfers)) return false;
    } else {
      // discard_win | multi_win | rob_gang
      if (!Number.isInteger(st.loserSeat) || st.loserSeat < 0 || st.loserSeat > 3) return false;
      if (!isValidTileIdInt(st.winTile)) return false;
      if (winnerSeatSet.has(st.loserSeat)) return false;
      if (st.kind === 'discard_win') {
        if (st.winners.length !== 1 || st.robbedTile !== null) return false;
      } else if (st.kind === 'multi_win') {
        if (st.winners.length < 2 || st.winners.length > 3 || st.robbedTile !== null) return false;
      } else {
        // rob_gang
        if (st.winners.length < 1 || st.winners.length > 3 || st.robbedTile !== st.winTile) return false;
        if (raw.wall.length === 0) return false;
        if (raw.turnFlags.lastDrawWasWallEmpty) return false;
        if (raw.turnFlags.afterGang && !hasAnyGangMeld(raw.melds[st.loserSeat])) return false;
        const hasPong = raw.melds[st.loserSeat].some((m) => m.type === 'pong' && m.tiles[0] === st.winTile);
        if (!hasPong) return false;
      }
      if (st.kind !== 'rob_gang') {
        if (raw.turnFlags.afterGang || raw.turnFlags.lastDrawWasWallEmpty) return false;
        if (raw.discards.length === 0) return false;
        const lastDiscard = raw.discards[raw.discards.length - 1];
        if (lastDiscard.seat !== st.loserSeat || lastDiscard.tile !== st.winTile) return false;
      }
      if (st.transfers.length !== st.winners.length) return false;
      for (let s = 0; s < 4; s += 1) {
        if (raw.hands[s].length + raw.melds[s].length * 3 !== 13) return false;
      }

      // Winners must be ordered counter-clockwise from loserSeat and match recomputed scoreWin
      const expectedOrder = st.winners
        .map((w) => w.seat)
        .sort((a, b) => ((a - st.loserSeat + 4) % 4) - ((b - st.loserSeat + 4) % 4));
      if (!sameIntArray(st.winners.map((w) => w.seat), expectedOrder)) return false;

      const isPayerDealer = st.loserSeat === raw.dealer;
      const expectedDeltas = [0, 0, 0, 0];
      const expectedTransfers = [];
      for (const w of st.winners) {
        const fullHand = sortTiles([...raw.hands[w.seat], st.winTile]);
        if (!sameIntArray(w.hand, fullHand)) return false;
        if (!sameMelds(w.melds, raw.melds[w.seat])) return false;
        const expectedBd = scoreWin({
          handTiles: fullHand,
          melds: raw.melds[w.seat],
          isSelfDraw: false,
          isGangFlower: false,
          isRobGang: st.kind === 'rob_gang',
          isSeaBottom: false,
          isWinnerDealer: w.seat === raw.dealer,
          isPayerDealer,
        });
        if (!expectedBd || JSON.stringify(w.breakdown) !== JSON.stringify(expectedBd)) return false;
        if (w.totalWon !== expectedBd.singlePayment) return false;
        expectedDeltas[st.loserSeat] -= expectedBd.singlePayment;
        expectedDeltas[w.seat] += expectedBd.singlePayment;
        expectedTransfers.push({ from: st.loserSeat, to: w.seat, amount: expectedBd.singlePayment });
      }
      if (!sameIntArray(st.scoreDeltas, expectedDeltas)) return false;
      if (!sameTransfers(st.transfers, expectedTransfers)) return false;
    }
  }

  try {
    assertTileConservation(raw);
    return true;
  } catch (_) {
    return false;
  }
}
