/**
 * Pure JSON Snake engine (17x17, classic walls + wrap mode).
 *
 * The whole game is a plain JSON-serializable state object. Every command
 * returns `{ state, events }` and never mutates the input, so saves, rollback
 * and headless tests all share one deterministic model.
 *
 * Randomness is a uint32 mulberry32 state carried inside the game state;
 * identical seeds and command sequences always produce identical food drops.
 *
 * Input handling is intentionally queued: the player may buffer up to two
 * turns. A turn is validated against the last *pending* direction (or the
 * current direction when the queue is empty), which makes rapid double-taps
 * safe and prevents the classic 180-degree self-kill.
 */

export const STATE_VERSION = 1;
export const BOARD_SIZE = 17;
export const GRID_SIZE = BOARD_SIZE;
export const CELL_COUNT = BOARD_SIZE * BOARD_SIZE;
export const INITIAL_LENGTH = 3;
export const MAX_DIRECTION_QUEUE = 2;
export const MAX_QUEUE_LENGTH = MAX_DIRECTION_QUEUE;

export const START_TICK_MS = 185;
export const MIN_TICK_MS = 82;
export const SPEED_RAMP_FOODS = 30;

export const NORMAL_FOOD_SCORE = 10;
export const BONUS_FOOD_SCORE = 50;
export const BONUS_EVERY_NORMAL_FOODS = 5;
export const BONUS_TTL_STEPS = 12;
export const BONUS_MIN_TTL_STEPS = 8;
export const BONUS_TTL_BUFFER = 4;
export const BONUS_MAX_TTL_STEPS = CELL_COUNT;

export const DIRECTIONS = Object.freeze(['up', 'down', 'left', 'right']);

export const OPPOSITE_DIRECTION = Object.freeze({
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
});

export const DIRECTION_VECTORS = Object.freeze({
  up: Object.freeze({ x: 0, y: -1 }),
  down: Object.freeze({ x: 0, y: 1 }),
  left: Object.freeze({ x: -1, y: 0 }),
  right: Object.freeze({ x: 1, y: 0 }),
});

const VALID_STATUS = new Set(['ready', 'playing', 'paused', 'lost', 'won']);
const VALID_MODES = new Set(['classic', 'wrap']);
const DIRECTIONS_SET = new Set(DIRECTIONS);

/* ------------------------------------------------------------------ *
 * Low-level helpers
 * ------------------------------------------------------------------ */

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isUint32(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function isNonNegativeInt(value) {
  return Number.isInteger(value) && value >= 0;
}

export function isDirection(value) {
  return typeof value === 'string' && DIRECTIONS_SET.has(value);
}

export function isBoardMode(value) {
  return typeof value === 'string' && VALID_MODES.has(value);
}

export function isSamePosition(a, b) {
  return Boolean(a && b && a.x === b.x && a.y === b.y);
}

export function positionKey(position) {
  return `${position.x},${position.y}`;
}

export function cellIndex(x, y) {
  return y * BOARD_SIZE + x;
}

export function isInsideBoard(x, y) {
  return x >= 0 && x < BOARD_SIZE && y >= 0 && y < BOARD_SIZE;
}

function normalizeSeed(seed) {
  if (seed === undefined || seed === null || !Number.isFinite(Number(seed))) {
    return Date.now() >>> 0;
  }
  return Number(seed) >>> 0;
}

function normalizeMode(mode, fallback = 'classic') {
  return isBoardMode(mode) ? mode : fallback;
}

/* ------------------------------------------------------------------ *
 * Deterministic PRNG (mulberry32) carried inside the JSON state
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

/* ------------------------------------------------------------------ *
 * Geometry
 * ------------------------------------------------------------------ */

/**
 * Returns the next head cell for `direction`. In classic mode an out-of-bounds
 * result is flagged; in wrap mode it is folded to the opposite edge.
 */
export function getNextHead(position, direction, mode = 'classic') {
  const vector = DIRECTION_VECTORS[direction];
  if (!vector) return null;
  const rawX = position.x + vector.x;
  const rawY = position.y + vector.y;
  if (isInsideBoard(rawX, rawY)) {
    return { x: rawX, y: rawY, wrapped: false, outOfBounds: false };
  }
  if (mode !== 'wrap') {
    return { x: rawX, y: rawY, wrapped: false, outOfBounds: true };
  }
  const x = (rawX + BOARD_SIZE) % BOARD_SIZE;
  const y = (rawY + BOARD_SIZE) % BOARD_SIZE;
  return { x, y, wrapped: true, outOfBounds: false };
}

export function isOppositeDirection(a, b) {
  return OPPOSITE_DIRECTION[a] === b;
}

/**
 * Direction the head should visually face before the next tick: the first
 * buffered turn wins, otherwise the committed direction.
 */
export function getFacingDirection(state) {
  return state.queue.length > 0 ? state.queue[0] : state.dir;
}

/* ------------------------------------------------------------------ *
 * Speed curve
 * ------------------------------------------------------------------ */

/**
 * Friendly opening pace (~185ms/step) that accelerates smoothly with every
 * fruit eaten and never gets faster than the ~82ms ceiling.
 */
export function getTickDelayMs(foodEaten) {
  const eaten = Math.max(0, Math.floor(Number(foodEaten) || 0));
  const progress = Math.min(1, eaten / SPEED_RAMP_FOODS);
  return Math.round(START_TICK_MS - (START_TICK_MS - MIN_TICK_MS) * progress);
}

/* ------------------------------------------------------------------ *
 * State copying / food placement
 * ------------------------------------------------------------------ */

function copyPosition(position) {
  return { x: position.x, y: position.y };
}

function copySnakeState(state) {
  return {
    ...state,
    snake: state.snake.map(copyPosition),
    queue: state.queue.slice(),
    food: state.food ? { ...state.food } : null,
  };
}

function occupiedKeys(snake, skipHead = 0) {
  const keys = new Set();
  for (let i = skipHead; i < snake.length; i += 1) {
    keys.add(positionKey(snake[i]));
  }
  return keys;
}

function computeDistanceMapFromHead(state) {
  const dist = new Int16Array(CELL_COUNT).fill(-1);
  const snake = state.snake;
  if (!Array.isArray(snake) || snake.length === 0) return dist;

  // Segment `i` (i >= 1) vacates once the snake has advanced (snake.length - i) steps.
  const unlockAt = new Int16Array(CELL_COUNT);
  for (let i = 1; i < snake.length; i += 1) {
    unlockAt[cellIndex(snake[i].x, snake[i].y)] = snake.length - i;
  }

  const head = snake[0];
  const headIdx = cellIndex(head.x, head.y);
  dist[headIdx] = 0;
  const queueX = new Int16Array(CELL_COUNT);
  const queueY = new Int16Array(CELL_COUNT);
  const queueD = new Int16Array(CELL_COUNT);
  let qHead = 0;
  let qTail = 0;

  // Step 1 cannot reverse 180 degrees into the neck.
  for (const dir of DIRECTIONS) {
    if (isOppositeDirection(dir, state.dir)) continue;
    const nxt = getNextHead(head, dir, state.mode);
    if (!nxt || nxt.outOfBounds) continue;
    const idx = cellIndex(nxt.x, nxt.y);
    if (dist[idx] !== -1 || 1 < unlockAt[idx]) continue;
    dist[idx] = 1;
    queueX[qTail] = nxt.x;
    queueY[qTail] = nxt.y;
    queueD[qTail] = 1;
    qTail += 1;
  }

  while (qHead < qTail) {
    const cx = queueX[qHead];
    const cy = queueY[qHead];
    const nextStep = queueD[qHead] + 1;
    qHead += 1;

    for (const dir of DIRECTIONS) {
      const nxt = getNextHead({ x: cx, y: cy }, dir, state.mode);
      if (!nxt || nxt.outOfBounds) continue;
      const idx = cellIndex(nxt.x, nxt.y);
      if (dist[idx] !== -1 || nextStep < unlockAt[idx]) continue;
      dist[idx] = nextStep;
      queueX[qTail] = nxt.x;
      queueY[qTail] = nxt.y;
      queueD[qTail] = nextStep;
      qTail += 1;
    }
  }

  return dist;
}

/**
 * Shortest legal step count from the snake head to `target`, accounting for
 * classic walls vs wrap edges, non-reversal on step 1, and body segments that
 * vacate as the snake moves forward. Returns null if currently unreachable.
 */
export function getShortestStepsToCell(state, target) {
  if (!target || !isInsideBoard(target.x, target.y)) return null;
  const distMap = computeDistanceMapFromHead(state);
  const steps = distMap[cellIndex(target.x, target.y)];
  return steps >= 0 ? steps : null;
}

/**
 * Computes the timed Golden Fruit step budget from the snake head's shortest
 * reachable path: always reachable with a tight skill buffer (`dist + 4`),
 * never below `BONUS_MIN_TTL_STEPS`, so far drops test clean routing instead
 * of being mathematically impossible.
 */
export function getBonusFoodTtl(state, cell, precomputedDist = null) {
  let steps = precomputedDist;
  if (steps === null || steps === undefined || steps < 0) {
    steps = getShortestStepsToCell(state, cell);
  }
  if (steps === null || steps < 0) {
    const head = state.snake?.[0];
    if (!head || !cell) return BONUS_TTL_STEPS;
    const dx = Math.abs(cell.x - head.x);
    const dy = Math.abs(cell.y - head.y);
    const geo =
      state.mode === 'wrap'
        ? Math.min(dx, BOARD_SIZE - dx) + Math.min(dy, BOARD_SIZE - dy)
        : dx + dy;
    steps = geo + 2;
  }
  return Math.min(BONUS_MAX_TTL_STEPS, Math.max(BONUS_MIN_TTL_STEPS, steps + BONUS_TTL_BUFFER));
}

/**
 * Picks a uniformly random empty cell using the state's PRNG. Returns
 * `{ food, rngState }`; `food` is null when the board has no free cell.
 * For timed bonus fruit, prefers currently reachable empty cells and scales
 * TTL to the shortest legal path from the snake head.
 */
export function spawnFood(state, kind = 'normal') {
  const foodKind = kind === 'bonus' ? 'bonus' : 'normal';
  const occupied = occupiedKeys(state.snake);
  const empty = [];
  for (let y = 0; y < BOARD_SIZE; y += 1) {
    for (let x = 0; x < BOARD_SIZE; x += 1) {
      if (!occupied.has(`${x},${y}`)) empty.push({ x, y });
    }
  }
  if (empty.length === 0) {
    return { food: null, rngState: state.rngState };
  }

  let distMap = null;
  let pool = empty;
  if (foodKind === 'bonus') {
    distMap = computeDistanceMapFromHead(state);
    const reachable = empty.filter((c) => distMap[cellIndex(c.x, c.y)] > 0);
    if (reachable.length > 0) pool = reachable;
  }

  const roll = nextRandom(state.rngState);
  const index = Math.min(pool.length - 1, Math.floor(roll.value * pool.length));
  const cell = pool[index];
  const bonusTtl =
    foodKind === 'bonus'
      ? getBonusFoodTtl(state, cell, distMap ? distMap[cellIndex(cell.x, cell.y)] : null)
      : 0;
  return {
    food: {
      x: cell.x,
      y: cell.y,
      kind: foodKind,
      ttl: bonusTtl,
      value: foodKind === 'bonus' ? BONUS_FOOD_SCORE : NORMAL_FOOD_SCORE,
    },
    rngState: roll.rngState,
  };
}

/* ------------------------------------------------------------------ *
 * Creation
 * ------------------------------------------------------------------ */

export function createInitialSnakeState(options = {}) {
  const seed = normalizeSeed(options.seed);
  const mode = normalizeMode(options.mode);
  const bestScore = isNonNegativeInt(options.bestScore) ? options.bestScore : 0;
  const dpadCollapsed = Boolean(options.dpadCollapsed);

  const base = {
    v: STATE_VERSION,
    seed,
    rngState: seed,
    size: BOARD_SIZE,
    mode,
    status: 'ready',
    snake: [
      { x: 8, y: 8 },
      { x: 7, y: 8 },
      { x: 6, y: 8 },
    ],
    dir: 'right',
    queue: [],
    food: null,
    score: 0,
    bestScore,
    moves: 0,
    eaten: 0,
    bonusEaten: 0,
    bonusCountdown: BONUS_EVERY_NORMAL_FOODS,
    tickMs: getTickDelayMs(0),
    dpadCollapsed,
  };

  const spawned = spawnFood(base, 'normal');
  base.food = spawned.food;
  base.rngState = spawned.rngState;
  return base;
}

/* ------------------------------------------------------------------ *
 * Direction queue
 * ------------------------------------------------------------------ */

/**
 * Returns null when `direction` can be buffered, otherwise a short reason:
 * `invalid` | `not_playing` | `duplicate` | `reverse` | `queue_full`.
 *
 * Validation always uses the *tail* of the pending queue as the reference so
 * two fast taps can never combine into a 180-degree reversal.
 */
export function getTurnRejection(state, direction) {
  if (!isDirection(direction)) return 'invalid';
  if (state.status !== 'playing') return 'not_playing';
  const reference = state.queue.length
    ? state.queue[state.queue.length - 1]
    : state.dir;
  if (direction === reference) return 'duplicate';
  if (isOppositeDirection(direction, reference)) return 'reverse';
  if (state.queue.length >= MAX_DIRECTION_QUEUE) return 'queue_full';
  return null;
}

/**
 * Appends a validated turn. Never mutates the input state.
 */
export function enqueueDirection(state, direction) {
  const reason = getTurnRejection(state, direction);
  if (reason) return { state, accepted: false, reason };
  const next = copySnakeState(state);
  next.queue.push(direction);
  return { state: next, accepted: true, reason: null };
}

/* ------------------------------------------------------------------ *
 * Validation
 * ------------------------------------------------------------------ */

function isValidPosition(position) {
  return (
    isPlainObject(position) &&
    Number.isInteger(position.x) &&
    Number.isInteger(position.y) &&
    position.x >= 0 &&
    position.x < BOARD_SIZE &&
    position.y >= 0 &&
    position.y < BOARD_SIZE
  );
}

function isValidFood(food, snakeKeys) {
  if (food === null) return true;
  if (!isPlainObject(food)) return false;
  if (!Number.isInteger(food.x) || !Number.isInteger(food.y)) return false;
  if (food.x < 0 || food.x >= BOARD_SIZE || food.y < 0 || food.y >= BOARD_SIZE) {
    return false;
  }
  if (snakeKeys.has(`${food.x},${food.y}`)) return false;
  if (food.kind === 'normal') {
    return food.value === NORMAL_FOOD_SCORE && food.ttl === 0;
  }
  if (food.kind === 'bonus') {
    return (
      food.value === BONUS_FOOD_SCORE &&
      Number.isInteger(food.ttl) &&
      food.ttl > 0 &&
      food.ttl <= BONUS_MAX_TTL_STEPS
    );
  }
  return false;
}

/**
 * Strict serialization guard used by the controller before loading a save.
 * Booleans, numbers, strings, arrays and plain objects only - no timestamps,
 * functions, class instances or `undefined`.
 */
export function isValidSnakeState(raw) {
  try {
    if (!isPlainObject(raw)) return false;
    if (raw.v !== STATE_VERSION) return false;
    if (raw.size !== BOARD_SIZE) return false;
    if (!isUint32(raw.seed) || !isUint32(raw.rngState)) return false;
    if (!isBoardMode(raw.mode)) return false;
    if (!VALID_STATUS.has(raw.status)) return false;

    if (!Array.isArray(raw.snake) || raw.snake.length < 1 || raw.snake.length > CELL_COUNT) {
      return false;
    }
    const snakeKeys = new Set();
    for (let i = 0; i < raw.snake.length; i += 1) {
      const segment = raw.snake[i];
      if (!isValidPosition(segment)) return false;
      const key = `${segment.x},${segment.y}`;
      if (snakeKeys.has(key)) return false;
      snakeKeys.add(key);
      if (i > 0) {
        const previous = raw.snake[i - 1];
        const dx = Math.abs(segment.x - previous.x);
        const dy = Math.abs(segment.y - previous.y);
        const adjacent =
          raw.mode === 'wrap'
            ? Math.min(dx, BOARD_SIZE - dx) + Math.min(dy, BOARD_SIZE - dy) === 1
            : dx + dy === 1;
        if (!adjacent) return false;
      }
    }

    if (!isDirection(raw.dir)) return false;
    if (!Array.isArray(raw.queue) || raw.queue.length > MAX_DIRECTION_QUEUE) return false;
    for (let i = 0; i < raw.queue.length; i += 1) {
      const direction = raw.queue[i];
      if (!isDirection(direction)) return false;
      const reference = i === 0 ? raw.dir : raw.queue[i - 1];
      if (direction === reference || isOppositeDirection(direction, reference)) {
        return false;
      }
    }

    if (!isValidFood(raw.food, snakeKeys)) return false;
    if (raw.status === 'won') {
      if (raw.snake.length !== CELL_COUNT || raw.food !== null) return false;
    } else if (raw.food === null) {
      return false;
    }

    if (!isNonNegativeInt(raw.score)) return false;
    if (!isNonNegativeInt(raw.bestScore)) return false;
    if (raw.bestScore < raw.score) return false;
    if (raw.modeBests !== undefined) {
      if (!raw.modeBests || typeof raw.modeBests !== 'object' || Array.isArray(raw.modeBests)) return false;
      for (const [mode, row] of Object.entries(raw.modeBests)) {
        if (!isBoardMode(mode) || !isNonNegativeInt(row?.score) || row.score > raw.bestScore
          || !isNonNegativeInt(row.length) || row.length > CELL_COUNT) return false;
      }
    }
    if (!isNonNegativeInt(raw.moves)) return false;
    if (!isNonNegativeInt(raw.eaten)) return false;
    if (!isNonNegativeInt(raw.bonusEaten)) return false;
    if (raw.bonusEaten > raw.eaten) return false;
    if (
      !Number.isInteger(raw.bonusCountdown) ||
      raw.bonusCountdown < 1 ||
      raw.bonusCountdown > BONUS_EVERY_NORMAL_FOODS
    ) {
      return false;
    }
    if (
      !Number.isInteger(raw.tickMs) ||
      raw.tickMs < MIN_TICK_MS ||
      raw.tickMs > START_TICK_MS
    ) {
      return false;
    }
    if (typeof raw.dpadCollapsed !== 'boolean') return false;
    return true;
  } catch (_) {
    return false;
  }
}

/* ------------------------------------------------------------------ *
 * Command dispatch
 * ------------------------------------------------------------------ */

function ignoredCommand(state, type, reason) {
  return { state, events: [{ type, reason }] };
}

function turnAppliedEvent(from, to) {
  return { type: 'DIRECTION_APPLIED', from, to };
}

function startReadyState(state, direction) {
  const next = copySnakeState(state);
  // The run has not started yet, so reversing the body is fair: this lets the
  // player begin with any of the four directions without an instant neck bite.
  if (isOppositeDirection(direction, next.dir)) {
    next.snake.reverse();
    next.dir = direction;
    next.queue = [];
  } else if (direction === next.dir) {
    next.queue = [];
  } else {
    // Perpendicular start: keep the body geometry intact and buffer the chosen
    // direction for the very first tick. This makes "up then left" before the
    // first tick move up first instead of biting the neck.
    next.queue = [direction];
  }
  next.status = 'playing';
  next.tickMs = getTickDelayMs(next.eaten);
  return next;
}

function moveSnake(state, direction) {
  const head = state.snake[0];
  const nextHead = getNextHead(head, direction, state.mode);

  if (!nextHead || nextHead.outOfBounds) {
    const lost = copySnakeState(state);
    lost.dir = direction;
    lost.queue = [];
    lost.status = 'lost';
    return {
      state: lost,
      events: [
        {
          type: 'GAME_OVER',
          reason: 'wall',
          head: copyPosition(head),
          next: { x: nextHead?.x ?? head.x, y: nextHead?.y ?? head.y },
        },
      ],
    };
  }

  const willEat = Boolean(
    state.food && nextHead.x === state.food.x && nextHead.y === state.food.y,
  );

  // The tail vacates this cell on a normal step, so walking into the current
  // tail is legal (the classic "follow your own tail" manoeuvre). When the
  // snake is growing this tick, the tail stays put and the cell is occupied.
  const bodyToCheck = willEat ? state.snake : state.snake.slice(0, -1);
  const hitsBody = bodyToCheck.some((segment) => isSamePosition(segment, nextHead));
  if (hitsBody) {
    const lost = copySnakeState(state);
    lost.dir = direction;
    lost.queue = [];
    lost.status = 'lost';
    return {
      state: lost,
      events: [
        {
          type: 'GAME_OVER',
          reason: 'self',
          head: copyPosition(head),
          next: { x: nextHead.x, y: nextHead.y },
        },
      ],
    };
  }

  const snake = [{ x: nextHead.x, y: nextHead.y }, ...state.snake.map(copyPosition)];
  if (!willEat) snake.pop();

  const next = {
    ...state,
    snake,
    dir: direction,
    queue: state.queue.slice(),
    moves: state.moves + 1,
    food: state.food ? { ...state.food } : null,
  };

  const events = [];
  if (direction !== state.dir) events.push(turnAppliedEvent(state.dir, direction));
  events.push({
    type: 'MOVED',
    head: { x: nextHead.x, y: nextHead.y },
    length: snake.length,
    ate: willEat,
    wrapped: Boolean(nextHead.wrapped),
  });

  if (willEat && state.food) {
    const eatenFood = { ...state.food };
    const nextEaten = state.eaten + 1;
    const nextScore = state.score + eatenFood.value;
    next.score = nextScore;
    next.bestScore = Math.max(state.bestScore, nextScore);
    next.eaten = nextEaten;
    next.bonusEaten = state.bonusEaten + (eatenFood.kind === 'bonus' ? 1 : 0);
    next.bonusCountdown = state.bonusCountdown;
    next.tickMs = getTickDelayMs(nextEaten);

    events.push({
      type: 'ATE_FOOD',
      kind: eatenFood.kind,
      value: eatenFood.value,
      score: next.score,
      eaten: next.eaten,
      length: snake.length,
      bonusEaten: next.bonusEaten,
    });

    if (snake.length >= CELL_COUNT) {
      next.status = 'won';
      next.food = null;
      next.queue = [];
      events.push({ type: 'WON', score: next.score, length: snake.length });
      return { state: next, events };
    }

    let nextKind = 'normal';
    if (eatenFood.kind === 'normal') {
      next.bonusCountdown -= 1;
      if (next.bonusCountdown <= 0) {
        nextKind = 'bonus';
        next.bonusCountdown = BONUS_EVERY_NORMAL_FOODS;
      }
    } else {
      next.bonusCountdown = BONUS_EVERY_NORMAL_FOODS;
    }

    const spawned = spawnFood(next, nextKind);
    next.food = spawned.food;
    next.rngState = spawned.rngState;
    if (next.food) {
      events.push({
        type: nextKind === 'bonus' ? 'BONUS_SPAWNED' : 'FOOD_SPAWNED',
        kind: nextKind,
        food: { ...next.food },
      });
    }
    return { state: next, events };
  }

  if (next.food && next.food.kind === 'bonus') {
    const ttl = next.food.ttl - 1;
    if (ttl <= 0) {
      next.food = null;
      next.bonusCountdown = BONUS_EVERY_NORMAL_FOODS;
      const spawned = spawnFood(next, 'normal');
      next.food = spawned.food;
      next.rngState = spawned.rngState;
      events.push({ type: 'BONUS_EXPIRED' });
      if (next.food) {
        events.push({ type: 'FOOD_SPAWNED', kind: 'normal', food: { ...next.food } });
      }
    } else {
      next.food = { ...next.food, ttl };
    }
  }

  return { state: next, events };
}

// A restart can replace the only save before the next records refresh.
function carryModeBests(state, fresh) {
  const bests = { ...state.modeBests };
  if (state.score > 0) {
    const prior = bests[state.mode];
    bests[state.mode] = {
      score: Math.max(prior?.score || 0, state.score),
      length: Math.max(prior?.length || 0, state.snake.length),
    };
  }
  if (Object.keys(bests).length) fresh.modeBests = bests;
}

/**
 * The single entry point for every player/system action.
 * Commands never mutate `state`.
 */
export function dispatchSnakeCommand(state, command) {
  if (!isValidSnakeState(state)) {
    return {
      state,
      events: [{ type: 'INVALID_STATE' }],
    };
  }
  if (!isPlainObject(command) || typeof command.type !== 'string') {
    return { state, events: [{ type: 'INVALID_COMMAND' }] };
  }

  switch (command.type) {
    case 'TURN': {
      const direction = command.direction;
      if (!isDirection(direction)) {
        return ignoredCommand(state, 'TURN_IGNORED', 'invalid');
      }
      if (state.status === 'ready') {
        const next = startReadyState(state, direction);
        const events = [{ type: 'STARTED', direction }];
        if (next.dir !== state.dir) {
          events.push(turnAppliedEvent(state.dir, next.dir));
        }
        if (next.queue.length > 0) {
          events.push({
            type: 'TURN_QUEUED',
            direction,
            index: next.queue.length - 1,
            queue: next.queue.slice(),
          });
        }
        return { state: next, events };
      }
      if (state.status !== 'playing') {
        return ignoredCommand(state, 'TURN_IGNORED', 'not_playing');
      }
      const queued = enqueueDirection(state, direction);
      if (!queued.accepted) {
        return ignoredCommand(state, 'TURN_IGNORED', queued.reason);
      }
      return {
        state: queued.state,
        events: [
          {
            type: 'TURN_QUEUED',
            direction,
            index: queued.state.queue.length - 1,
            queue: queued.state.queue.slice(),
          },
        ],
      };
    }

    case 'START': {
      if (state.status !== 'ready') {
        return ignoredCommand(state, 'START_IGNORED', 'not_ready');
      }
      const next = copySnakeState(state);
      next.status = 'playing';
      next.tickMs = getTickDelayMs(next.eaten);
      return {
        state: next,
        events: [{ type: 'STARTED', direction: next.dir }],
      };
    }

    case 'TICK': {
      if (state.status !== 'playing') {
        return ignoredCommand(state, 'TICK_IGNORED', 'not_playing');
      }
      let direction = state.dir;
      const queue = state.queue.slice();
      if (queue.length > 0) direction = queue.shift();
      const source = { ...state, queue };
      return moveSnake(source, direction);
    }

    case 'PAUSE': {
      if (state.status !== 'playing') {
        return ignoredCommand(state, 'PAUSE_IGNORED', 'not_playing');
      }
      const next = copySnakeState(state);
      next.status = 'paused';
      return { state: next, events: [{ type: 'PAUSED' }] };
    }

    case 'RESUME': {
      if (state.status !== 'paused') {
        return ignoredCommand(state, 'RESUME_IGNORED', 'not_paused');
      }
      const next = copySnakeState(state);
      next.status = 'playing';
      next.tickMs = getTickDelayMs(next.eaten);
      return { state: next, events: [{ type: 'RESUMED' }] };
    }

    case 'TOGGLE_PAUSE': {
      if (state.status === 'playing') {
        return dispatchSnakeCommand(state, { type: 'PAUSE' });
      }
      if (state.status === 'paused') {
        return dispatchSnakeCommand(state, { type: 'RESUME' });
      }
      return ignoredCommand(state, 'TOGGLE_PAUSE_IGNORED', 'not_running');
    }

    case 'NEW_GAME': {
      const mode = command.mode === undefined ? state.mode : command.mode;
      if (!isBoardMode(mode)) {
        return ignoredCommand(state, 'NEW_GAME_IGNORED', 'invalid_mode');
      }
      const seed = command.seed === undefined ? Date.now() : command.seed;
      const fresh = createInitialSnakeState({
        seed,
        mode,
        bestScore: state.bestScore,
        dpadCollapsed: state.dpadCollapsed,
      });
      carryModeBests(state, fresh);
      return {
        state: fresh,
        events: [{ type: 'NEW_GAME', mode: fresh.mode, seed: fresh.seed }],
      };
    }

    case 'SET_MODE': {
      const mode = command.mode;
      if (!isBoardMode(mode)) {
        return ignoredCommand(state, 'SET_MODE_IGNORED', 'invalid_mode');
      }
      if (mode === state.mode) {
        return ignoredCommand(state, 'SET_MODE_IGNORED', 'same_mode');
      }
      if (state.status === 'playing' || state.status === 'paused') {
        // Mode changes during a live run must go through an explicit NEW_GAME
        // confirmation in the controller.
        return ignoredCommand(state, 'SET_MODE_IGNORED', 'active_run');
      }
      // Ready card or terminal card: switching mode starts a fresh, unstarted
      // run. Resetting also guarantees the body geometry matches the new
      // boundary topology (a wrapped body is not valid in classic mode).
      const fresh = createInitialSnakeState({
        seed: command.seed === undefined ? Date.now() : command.seed,
        mode,
        bestScore: state.bestScore,
        dpadCollapsed: state.dpadCollapsed,
      });
      carryModeBests(state, fresh);
      return {
        state: fresh,
        events: [
          { type: 'MODE_CHANGED', mode },
          { type: 'NEW_GAME', mode: fresh.mode, seed: fresh.seed },
        ],
      };
    }

    case 'TOGGLE_DPAD': {
      const next = copySnakeState(state);
      next.dpadCollapsed = !state.dpadCollapsed;
      return {
        state: next,
        events: [{ type: 'DPAD_TOGGLED', collapsed: next.dpadCollapsed }],
      };
    }

    case 'SET_DPAD': {
      if (typeof command.collapsed !== 'boolean') {
        return ignoredCommand(state, 'SET_DPAD_IGNORED', 'invalid_value');
      }
      const next = copySnakeState(state);
      next.dpadCollapsed = command.collapsed;
      return {
        state: next,
        events: [{ type: 'DPAD_TOGGLED', collapsed: next.dpadCollapsed }],
      };
    }

    default:
      return ignoredCommand(state, 'INVALID_COMMAND', 'unknown_type');
  }
}
