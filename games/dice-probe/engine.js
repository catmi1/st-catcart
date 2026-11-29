/**
 * Phase 0 vertical-slice game engine (Dice Duel Probe).
 * Demonstrates strict Command -> (nextState, events) purity, JSON-only state,
 * strict state validation, and remainingMs persistence for timed AI turns.
 */

export const DICE_STATE_VERSION = 1;
export const AI_THINK_MS = 600;
const VALID_PHASES = new Set(['idle', 'ai_thinking', 'settled']);
const VALID_WINNERS = new Set(['player', 'ai', 'draw']);

export function createSeededRng(seed = 123456789) {
  let s = (Number(seed) >>> 0) || 1;
  return function next() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createInitialDiceState({ seed = Date.now() & 0x7fffffff } = {}) {
  return {
    v: DICE_STATE_VERSION,
    seed: Number(seed) >>> 0,
    step: 0,
    phase: 'idle', // 'idle' | 'ai_thinking' | 'settled'
    round: 1,
    playerScore: 0,
    aiScore: 0,
    streak: 0,
    playerRoll: null,
    aiRoll: null,
    lastWinner: null, // 'player' | 'ai' | 'draw' | null
    pendingAction: null, // { type: 'ai_roll', remainingMs: number } | null
    history: [],
  };
}

function rollDie(seed, step) {
  const rng = createSeededRng((seed ^ Math.imul(step + 1, 2654435761)) >>> 0);
  return Math.floor(rng() * 6) + 1;
}

export function dispatchDiceCommand(state, command) {
  if (!state || typeof state !== 'object') {
    throw new Error('Invalid dice state');
  }
  if (!command || typeof command !== 'object' || typeof command.type !== 'string') {
    throw new Error('Invalid dice command');
  }

  const next = JSON.parse(JSON.stringify(state));
  const events = [];

  switch (command.type) {
    case 'PLAYER_ROLL': {
      if (next.phase === 'ai_thinking') {
        return { state: next, events: [{ type: 'IGNORED', reason: 'ai_thinking' }] };
      }
      next.step += 1;
      const roll = rollDie(next.seed, next.step);
      next.playerRoll = roll;
      next.aiRoll = null;
      next.lastWinner = null;
      next.phase = 'ai_thinking';
      next.pendingAction = {
        type: 'ai_roll',
        remainingMs: AI_THINK_MS,
      };
      events.push({ type: 'PLAYER_ROLLED', value: roll });
      events.push({ type: 'SCHEDULE_AI', delayMs: AI_THINK_MS });
      return { state: next, events };
    }

    case 'UPDATE_PENDING_MS': {
      if (next.pendingAction) {
        next.pendingAction.remainingMs = Math.max(0, Math.round(Number(command.remainingMs) || 0));
      }
      return { state: next, events };
    }

    case 'AI_RESOLVE': {
      if (next.phase !== 'ai_thinking') {
        return { state: next, events: [{ type: 'IGNORED', reason: 'not_ai_thinking' }] };
      }
      next.step += 1;
      const aiRoll = rollDie(next.seed, next.step);
      next.aiRoll = aiRoll;
      next.pendingAction = null;
      next.phase = 'settled';

      let winner = 'draw';
      if (next.playerRoll > aiRoll) {
        winner = 'player';
        next.playerScore += 1;
        next.streak += 1;
      } else if (aiRoll > next.playerRoll) {
        winner = 'ai';
        next.aiScore += 1;
        next.streak = 0;
      }
      next.lastWinner = winner;
      next.history.unshift({
        round: next.round,
        playerRoll: next.playerRoll,
        aiRoll,
        winner,
      });
      if (next.history.length > 10) {
        next.history.length = 10;
      }
      next.round += 1;

      events.push({ type: 'AI_ROLLED', value: aiRoll });
      events.push({ type: 'ROUND_SETTLED', winner, playerRoll: next.playerRoll, aiRoll });
      return { state: next, events };
    }

    case 'RESET': {
      const fresh = createInitialDiceState({
        seed: Number.isFinite(Number(command.seed)) ? Number(command.seed) : (next.seed + 97) >>> 0,
      });
      events.push({ type: 'GAME_RESET' });
      return { state: fresh, events };
    }

    default:
      throw new Error(`Unknown dice command: ${command.type}`);
  }
}

function isDieOrNull(v) {
  return v === null || (Number.isInteger(v) && v >= 1 && v <= 6);
}

export function isValidDiceState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  if (raw.v !== DICE_STATE_VERSION) return false;
  if (!VALID_PHASES.has(raw.phase)) return false;
  if (!Number.isInteger(raw.seed) || raw.seed < 0) return false;
  if (!Number.isInteger(raw.step) || raw.step < 0) return false;
  if (!Number.isInteger(raw.round) || raw.round < 1) return false;
  if (!Number.isInteger(raw.playerScore) || raw.playerScore < 0) return false;
  if (!Number.isInteger(raw.aiScore) || raw.aiScore < 0) return false;
  if (!Number.isInteger(raw.streak) || raw.streak < 0) return false;
  if (!isDieOrNull(raw.playerRoll) || !isDieOrNull(raw.aiRoll)) return false;
  if (raw.lastWinner !== null && !VALID_WINNERS.has(raw.lastWinner)) return false;

  if (raw.phase === 'ai_thinking') {
    if (
      !raw.pendingAction ||
      typeof raw.pendingAction !== 'object' ||
      raw.pendingAction.type !== 'ai_roll' ||
      !Number.isFinite(raw.pendingAction.remainingMs) ||
      raw.pendingAction.remainingMs < 0 ||
      raw.playerRoll === null
    ) {
      return false;
    }
  } else if (raw.pendingAction !== null) {
    return false;
  }

  if (!Array.isArray(raw.history)) return false;
  for (const item of raw.history) {
    if (
      !item ||
      typeof item !== 'object' ||
      !Number.isInteger(item.round) ||
      !Number.isInteger(item.playerRoll) ||
      item.playerRoll < 1 ||
      item.playerRoll > 6 ||
      !Number.isInteger(item.aiRoll) ||
      item.aiRoll < 1 ||
      item.aiRoll > 6 ||
      !VALID_WINNERS.has(item.winner)
    ) {
      return false;
    }
  }
  return true;
}
