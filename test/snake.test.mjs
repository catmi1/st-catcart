import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  BOARD_SIZE,
  BONUS_EVERY_NORMAL_FOODS,
  BONUS_FOOD_SCORE,
  BONUS_MAX_TTL_STEPS,
  BONUS_MIN_TTL_STEPS,
  BONUS_TTL_BUFFER,
  BONUS_TTL_STEPS,
  CELL_COUNT,
  DIRECTIONS,
  MAX_DIRECTION_QUEUE,
  MIN_TICK_MS,
  NORMAL_FOOD_SCORE,
  OPPOSITE_DIRECTION,
  START_TICK_MS,
  createInitialSnakeState,
  dispatchSnakeCommand,
  enqueueDirection,
  getBonusFoodTtl,
  getFacingDirection,
  getNextHead,
  getShortestStepsToCell,
  getTickDelayMs,
  getTurnRejection,
  isBoardMode,
  isDirection,
  isOppositeDirection,
  isValidSnakeState,
  nextRandom,
  positionKey,
  spawnFood,
} from '../games/snake/engine.js';
import { snakeGame } from '../games/snake/index.js';
import {
  MODE_HINTS,
  MODE_KEY_LABELS,
  MODE_LABELS,
  modeHint,
  modeKeyLabel,
  modeLabel,
  nextMode,
  renderBoard,
  renderDock,
  renderDpad,
  renderFood,
  renderMarkup,
  renderOverlay,
  speedLabel,
  statusLabel,
} from '../games/snake/ui.js';
import { assertPureJson } from '../shell/storage.js';
import { canonicalHtml, createLiteDom } from './dom-lite.mjs';

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function readyState(overrides = {}) {
  return { ...createInitialSnakeState({ seed: 20260101 }), ...overrides };
}

function playingState(overrides = {}) {
  return {
    ...createInitialSnakeState({ seed: 20260101 }),
    status: 'playing',
    ...overrides,
  };
}

function withSnake(segments, overrides = {}) {
  return playingState({
    snake: segments.map(([x, y]) => ({ x, y })),
    ...overrides,
  });
}

function foodAt(x, y, kind = 'normal', ttl = kind === 'bonus' ? BONUS_TTL_STEPS : 0) {
  return {
    x,
    y,
    kind,
    ttl,
    value: kind === 'bonus' ? BONUS_FOOD_SCORE : NORMAL_FOOD_SCORE,
  };
}

function typeOf(events, type) {
  return events.find((event) => event.type === type) || null;
}

function snakeKeys(state) {
  return new Set(state.snake.map((segment) => positionKey(segment)));
}

function fullBoardState() {
  const path = [];
  for (let y = 0; y < BOARD_SIZE; y += 1) {
    if (y % 2 === 0) {
      for (let x = 0; x < BOARD_SIZE; x += 1) path.push({ x, y });
    } else {
      for (let x = BOARD_SIZE - 1; x >= 0; x -= 1) path.push({ x, y });
    }
  }
  assert.equal(path.length, CELL_COUNT);
  const empty = path[0];
  const snake = path.slice(1).map((segment) => ({ ...segment }));
  return playingState({
    snake,
    dir: 'left',
    food: foodAt(empty.x, empty.y, 'normal'),
    score: 0,
    bestScore: 0,
    moves: 0,
    eaten: 0,
    bonusCountdown: BONUS_EVERY_NORMAL_FOODS,
    tickMs: START_TICK_MS,
  });
}

/* ------------------------------------------------------------------ *
 * Metadata & deterministic start
 * ------------------------------------------------------------------ */

test('module metadata and cache-busted engine URL match the cartridge spec', () => {
  assert.equal(snakeGame.id, 'snake');
  assert.equal(snakeGame.name, '贪吃蛇');
  assert.equal(snakeGame.icon, '🐍');
  assert.match(snakeGame.subtitle, /缓冲|撞墙|穿墙/);
  assert.equal(typeof snakeGame.mount, 'function');
  assert.equal(snakeGame.validateState, isValidSnakeState);
  assert.match(snakeGame.engineModuleUrl, /games\/snake\/engine\.js$/);
});

test('initial state is deterministic, ready, pure JSON and valid', () => {
  const a = createInitialSnakeState({ seed: 123456 });
  const b = createInitialSnakeState({ seed: 123456 });
  assert.deepEqual(a, b);
  assert.equal(a.v, 1);
  assert.equal(a.size, BOARD_SIZE);
  assert.equal(a.status, 'ready');
  assert.equal(a.mode, 'classic');
  assert.equal(a.dir, 'right');
  assert.deepEqual(a.queue, []);
  assert.equal(a.snake.length, 3);
  assert.deepEqual(a.snake, [
    { x: 8, y: 8 },
    { x: 7, y: 8 },
    { x: 6, y: 8 },
  ]);
  assert.equal(a.food.kind, 'normal');
  assert.equal(a.food.value, NORMAL_FOOD_SCORE);
  assert.equal(a.food.ttl, 0);
  assert.equal(snakeKeys(a).has(positionKey(a.food)), false);
  assert.equal(a.score, 0);
  assert.equal(a.bestScore, 0);
  assert.equal(a.tickMs, START_TICK_MS);
  assert.equal(a.bonusCountdown, BONUS_EVERY_NORMAL_FOODS);
  assert.equal(isValidSnakeState(a), true);
  assertPureJson(a, 'snake initial state');
  assert.deepEqual(JSON.parse(JSON.stringify(a)), a);
});

test('initial state honours best score, mode and folded D-pad preferences', () => {
  const state = createInitialSnakeState({
    seed: 7,
    mode: 'wrap',
    bestScore: 420,
    dpadCollapsed: true,
  });
  assert.equal(state.mode, 'wrap');
  assert.equal(state.bestScore, 420);
  assert.equal(state.dpadCollapsed, true);
  assert.equal(isValidSnakeState(state), true);
});

test('seed normalisation and PRNG are deterministic uint32 helpers', () => {
  const first = nextRandom(0);
  const second = nextRandom(0);
  assert.deepEqual(first, second);
  assert.equal(first.rngState >>> 0, first.rngState);
  assert.ok(first.value >= 0 && first.value < 1);
  let cursor = 123;
  const values = [];
  for (let i = 0; i < 20; i += 1) {
    const roll = nextRandom(cursor);
    cursor = roll.rngState;
    values.push(roll.value);
  }
  assert.equal(new Set(values).size, values.length);
  assert.equal(isValidSnakeState(createInitialSnakeState({ seed: -5 })), true);
});

test('spawnFood is deterministic, uniform over empty cells and never overlaps the snake', () => {
  const base = playingState({
    snake: [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
    ],
  });
  const a = spawnFood({ ...base, rngState: 99 }, 'normal');
  const b = spawnFood({ ...base, rngState: 99 }, 'normal');
  assert.deepEqual(a, b);
  assert.equal(a.food.kind, 'normal');
  assert.equal(a.food.ttl, 0);
  assert.equal(a.food.value, NORMAL_FOOD_SCORE);
  assert.equal(snakeKeys(base).has(positionKey(a.food)), false);

  const bonus = spawnFood({ ...base, rngState: 100 }, 'bonus');
  assert.equal(bonus.food.kind, 'bonus');
  assert.equal(bonus.food.ttl, getBonusFoodTtl(base, bonus.food));
  assert.ok(bonus.food.ttl >= BONUS_MIN_TTL_STEPS && bonus.food.ttl <= BONUS_MAX_TTL_STEPS);
  assert.equal(bonus.food.value, BONUS_FOOD_SCORE);
  assert.equal(snakeKeys(base).has(positionKey(bonus.food)), false);
});

test('golden fruit TTL scales dynamically to shortest reachable steps in classic, wrap, and body-detour boards', () => {
  // Classic mode: far opposite corner is mathematically reachable with tight buffer (no longer stuck at 12)
  const classic = withSnake(
    [
      [1, 1],
      [0, 1],
      [0, 2],
    ],
    { dir: 'right', mode: 'classic' },
  );
  assert.equal(getShortestStepsToCell(classic, { x: 16, y: 16 }), 30);
  assert.equal(getBonusFoodTtl(classic, { x: 16, y: 16 }), 30 + BONUS_TTL_BUFFER);
  // Very close cell respects minimum reaction floor
  assert.equal(getShortestStepsToCell(classic, { x: 2, y: 1 }), 1);
  assert.equal(getBonusFoodTtl(classic, { x: 2, y: 1 }), BONUS_MIN_TTL_STEPS);
  // Directly behind neck requires turning around (2 extra steps)
  assert.equal(getShortestStepsToCell(classic, { x: 0, y: 0 }), 2);

  // Wrap mode: wall-wrap shortcut gives tighter skill-based TTL than classic long route
  const wrap = withSnake(
    [
      [1, 1],
      [0, 1],
      [0, 2],
    ],
    { dir: 'right', mode: 'wrap' },
  );
  // From (1,1) facing right, going up->up (wrap y:1->0->16) then left->left (wrap x:1->0->16) = 4 steps
  assert.equal(getShortestStepsToCell(wrap, { x: 16, y: 16 }), 4);
  assert.equal(getBonusFoodTtl(wrap, { x: 16, y: 16 }), BONUS_MIN_TTL_STEPS);
  // Mid-far wrap target (x=9, y=9): 8 right + 8 down = 16 steps -> 16 + 4 = 20
  assert.equal(getShortestStepsToCell(wrap, { x: 9, y: 9 }), 16);
  assert.equal(getBonusFoodTtl(wrap, { x: 9, y: 9 }), 16 + BONUS_TTL_BUFFER);

  // Save validator accepts a far golden fruit with dynamic TTL > 12
  const farState = { ...classic, food: foodAt(16, 16, 'bonus', 34) };
  assert.equal(isValidSnakeState(farState), true);
  assert.equal(isValidSnakeState({ ...classic, food: foodAt(16, 16, 'bonus', BONUS_MAX_TTL_STEPS + 1) }), false);
});

test('a completely full board cannot spawn food', () => {
  const path = [];
  for (let y = 0; y < BOARD_SIZE; y += 1) {
    if (y % 2 === 0) {
      for (let x = 0; x < BOARD_SIZE; x += 1) path.push({ x, y });
    } else {
      for (let x = BOARD_SIZE - 1; x >= 0; x -= 1) path.push({ x, y });
    }
  }
  const state = playingState({
    status: 'won',
    snake: path.map((segment) => ({ ...segment })),
    food: null,
  });
  assert.equal(state.snake.length, CELL_COUNT);
  assert.equal(isValidSnakeState(state), true);
  const spawned = spawnFood(state, 'normal');
  assert.equal(spawned.food, null);
  assert.equal(spawned.rngState, state.rngState);
});

/* ------------------------------------------------------------------ *
 * Speed curve
 * ------------------------------------------------------------------ */

test('speed curve starts friendly, accelerates smoothly and caps at the floor', () => {
  assert.equal(getTickDelayMs(0), START_TICK_MS);
  assert.equal(getTickDelayMs(1) < getTickDelayMs(0), true);
  assert.equal(getTickDelayMs(30), MIN_TICK_MS);
  assert.equal(getTickDelayMs(31), MIN_TICK_MS);
  assert.equal(getTickDelayMs(999), MIN_TICK_MS);
  assert.equal(getTickDelayMs(-4), START_TICK_MS);
  assert.equal(getTickDelayMs('12'), getTickDelayMs(12));

  let previous = getTickDelayMs(0);
  for (let eaten = 1; eaten <= 40; eaten += 1) {
    const next = getTickDelayMs(eaten);
    assert.ok(next <= previous, 'speed must never slow down');
    assert.ok(previous - next <= 4, 'each fruit must not accelerate too abruptly');
    assert.ok(next >= MIN_TICK_MS);
    previous = next;
  }
});

/* ------------------------------------------------------------------ *
 * Direction queue
 * ------------------------------------------------------------------ */

test('turn validation rejects duplicates, 180-degree turns and a full queue', () => {
  let state = dispatchSnakeCommand(createInitialSnakeState({ seed: 1 }), { type: 'START' }).state;
  assert.equal(state.status, 'playing');
  assert.equal(getTurnRejection(state, 'right'), 'duplicate');
  assert.equal(getTurnRejection(state, 'left'), 'reverse');
  assert.equal(getTurnRejection(state, 'diagonal'), 'invalid');

  let result = dispatchSnakeCommand(state, { type: 'TURN', direction: 'up' });
  state = result.state;
  assert.deepEqual(state.queue, ['up']);
  assert.equal(typeOf(result.events, 'TURN_QUEUED').index, 0);

  result = dispatchSnakeCommand(state, { type: 'TURN', direction: 'up' });
  assert.equal(result.state, state);
  assert.equal(typeOf(result.events, 'TURN_IGNORED').reason, 'duplicate');

  result = dispatchSnakeCommand(state, { type: 'TURN', direction: 'down' });
  assert.equal(result.state, state);
  assert.equal(typeOf(result.events, 'TURN_IGNORED').reason, 'reverse');

  result = dispatchSnakeCommand(state, { type: 'TURN', direction: 'left' });
  state = result.state;
  assert.deepEqual(state.queue, ['up', 'left']);
  assert.equal(typeOf(result.events, 'TURN_QUEUED').index, 1);

  result = dispatchSnakeCommand(state, { type: 'TURN', direction: 'down' });
  assert.equal(result.state, state);
  assert.equal(typeOf(result.events, 'TURN_IGNORED').reason, 'queue_full');
  assert.equal(state.queue.length, MAX_DIRECTION_QUEUE);
});

test('enqueueDirection is pure and never mutates the input state', () => {
  const state = dispatchSnakeCommand(createInitialSnakeState({ seed: 2 }), {
    type: 'START',
  }).state;
  const before = clone(state);
  const queued = enqueueDirection(state, 'up');
  assert.equal(queued.accepted, true);
  assert.deepEqual(state, before);
  assert.deepEqual(queued.state.queue, ['up']);
  assert.notEqual(queued.state, state);
  const rejected = enqueueDirection(state, 'left');
  assert.equal(rejected.accepted, false);
  assert.equal(rejected.reason, 'reverse');
});

test('each tick consumes exactly one queued turn and keeps the rest buffered', () => {
  let state = dispatchSnakeCommand(createInitialSnakeState({ seed: 3 }), {
    type: 'START',
  }).state;
  state = dispatchSnakeCommand(state, { type: 'TURN', direction: 'up' }).state;
  state = dispatchSnakeCommand(state, { type: 'TURN', direction: 'left' }).state;

  let result = dispatchSnakeCommand(state, { type: 'TICK' });
  state = result.state;
  assert.equal(state.dir, 'up');
  assert.deepEqual(state.queue, ['left']);
  assert.deepEqual(state.snake[0], { x: 8, y: 7 });
  assert.equal(state.status, 'playing');

  result = dispatchSnakeCommand(state, { type: 'TICK' });
  state = result.state;
  assert.equal(state.dir, 'left');
  assert.deepEqual(state.queue, []);
  assert.deepEqual(state.snake[0], { x: 7, y: 7 });
  assert.equal(state.status, 'playing');
});

test('rapid opposite double-taps cannot reverse the snake into its own neck', () => {
  let state = dispatchSnakeCommand(createInitialSnakeState({ seed: 4 }), {
    type: 'START',
  }).state;

  // Up then down quickly: down is compared against the pending up, not the
  // committed right direction, and must be rejected.
  state = dispatchSnakeCommand(state, { type: 'TURN', direction: 'up' }).state;
  const blocked = dispatchSnakeCommand(state, { type: 'TURN', direction: 'down' });
  assert.equal(typeOf(blocked.events, 'TURN_IGNORED').reason, 'reverse');
  state = blocked.state;
  assert.deepEqual(state.queue, ['up']);

  const ticked = dispatchSnakeCommand(state, { type: 'TICK' });
  state = ticked.state;
  assert.equal(state.status, 'playing');
  assert.equal(state.dir, 'up');
  assert.equal(typeOf(ticked.events, 'GAME_OVER'), null);

  // Once the run is heading up, a fresh down input is a true 180 and rejected.
  const afterTickReverse = dispatchSnakeCommand(state, { type: 'TURN', direction: 'down' });
  assert.equal(afterTickReverse.state, state);
  assert.equal(typeOf(afterTickReverse.events, 'TURN_IGNORED').reason, 'reverse');

  // Right then left from an empty queue is also rejected.
  const state2 = dispatchSnakeCommand(
    dispatchSnakeCommand(createInitialSnakeState({ seed: 5 }), { type: 'START' }).state,
    { type: 'TURN', direction: 'left' },
  );
  assert.equal(state2.state, state2.state);
  assert.equal(typeOf(state2.events, 'TURN_IGNORED').reason, 'reverse');
  assert.equal(dispatchSnakeCommand(state2.state, { type: 'TICK' }).state.status, 'playing');
});

test('ready state starts from any direction without an instant neck bite', () => {
  const base = createInitialSnakeState({ seed: 6 });

  const same = dispatchSnakeCommand(base, { type: 'TURN', direction: 'right' });
  assert.equal(same.state.status, 'playing');
  assert.equal(same.state.dir, 'right');
  assert.deepEqual(same.state.queue, []);

  const perpendicular = dispatchSnakeCommand(base, { type: 'TURN', direction: 'up' });
  assert.equal(perpendicular.state.status, 'playing');
  assert.deepEqual(perpendicular.state.queue, ['up']);
  assert.equal(getFacingDirection(perpendicular.state), 'up');
  const upTick = dispatchSnakeCommand(perpendicular.state, { type: 'TICK' });
  assert.equal(upTick.state.status, 'playing');
  assert.deepEqual(upTick.state.snake[0], { x: 8, y: 7 });

  const opposite = dispatchSnakeCommand(base, { type: 'TURN', direction: 'left' });
  assert.equal(opposite.state.status, 'playing');
  assert.equal(opposite.state.dir, 'left');
  assert.deepEqual(opposite.state.snake[0], { x: 6, y: 8 });
  const leftTick = dispatchSnakeCommand(opposite.state, { type: 'TICK' });
  assert.equal(leftTick.state.status, 'playing');
  assert.deepEqual(leftTick.state.snake[0], { x: 5, y: 8 });
});

test('START begins in the current direction and paused snakes ignore turns', () => {
  const started = dispatchSnakeCommand(createInitialSnakeState({ seed: 8 }), {
    type: 'START',
  });
  assert.equal(started.state.status, 'playing');
  assert.equal(typeOf(started.events, 'STARTED').direction, 'right');

  const paused = dispatchSnakeCommand(started.state, { type: 'PAUSE' }).state;
  const attempted = dispatchSnakeCommand(paused, { type: 'TURN', direction: 'up' });
  assert.equal(attempted.state, paused);
  assert.equal(typeOf(attempted.events, 'TURN_IGNORED').reason, 'not_playing');
});

/* ------------------------------------------------------------------ *
 * Movement, food, tail vacating and collisions
 * ------------------------------------------------------------------ */

test('eating grows the snake by one, scores, updates best and accelerates', () => {
  const state = withSnake(
    [
      [3, 3],
      [2, 3],
      [1, 3],
    ],
    {
      dir: 'right',
      food: foodAt(4, 3, 'normal'),
      score: 0,
      bestScore: 5,
      eaten: 0,
      tickMs: getTickDelayMs(0),
    },
  );
  const result = dispatchSnakeCommand(state, { type: 'TICK' });
  const next = result.state;
  assert.equal(next.status, 'playing');
  assert.equal(next.snake.length, 4);
  assert.deepEqual(next.snake[0], { x: 4, y: 3 });
  assert.equal(next.score, 10);
  assert.equal(next.bestScore, 10);
  assert.equal(next.eaten, 1);
  assert.equal(next.moves, 1);
  assert.equal(next.tickMs, getTickDelayMs(1));
  assert.equal(next.bonusCountdown, BONUS_EVERY_NORMAL_FOODS - 1);
  const ate = typeOf(result.events, 'ATE_FOOD');
  assert.equal(ate.kind, 'normal');
  assert.equal(ate.value, NORMAL_FOOD_SCORE);
  assert.equal(typeOf(result.events, 'FOOD_SPAWNED').kind, 'normal');
  assert.equal(snakeKeys(next).has(positionKey(next.food)), false);
  assert.equal(isValidSnakeState(next), true);
});

test('a lower best score is preserved when the current run is still behind', () => {
  const state = withSnake(
    [
      [3, 3],
      [2, 3],
      [1, 3],
    ],
    { dir: 'right', food: foodAt(4, 3, 'normal'), bestScore: 500, score: 10 },
  );
  const next = dispatchSnakeCommand(state, { type: 'TICK' }).state;
  assert.equal(next.score, 20);
  assert.equal(next.bestScore, 500);
});

test('walking into the cell the tail vacates this tick is legal', () => {
  // 2x2 loop: head (3,3) -> (3,2) -> (4,2) -> tail (4,3). Turning right moves
  // the head straight into the old tail while that tail slides away.
  const state = withSnake(
    [
      [3, 3],
      [3, 2],
      [4, 2],
      [4, 3],
    ],
    { dir: 'right', food: foodAt(12, 12, 'normal') },
  );
  const result = dispatchSnakeCommand(state, { type: 'TICK' });
  assert.equal(result.state.status, 'playing');
  assert.equal(typeOf(result.events, 'GAME_OVER'), null);
  assert.deepEqual(result.state.snake[0], { x: 4, y: 3 });
  assert.deepEqual(result.state.snake, [
    { x: 4, y: 3 },
    { x: 3, y: 3 },
    { x: 3, y: 2 },
    { x: 4, y: 2 },
  ]);
});

test('a non-tail body collision ends the run with reason self', () => {
  const state = withSnake(
    [
      [2, 2],
      [2, 1],
      [3, 1],
      [3, 2],
      [3, 3],
    ],
    { dir: 'right', food: foodAt(12, 12, 'normal') },
  );
  const result = dispatchSnakeCommand(state, { type: 'TICK' });
  assert.equal(result.state.status, 'lost');
  assert.equal(result.state.queue.length, 0);
  const gameOver = typeOf(result.events, 'GAME_OVER');
  assert.equal(gameOver.reason, 'self');
  assert.deepEqual(gameOver.next, { x: 3, y: 2 });
  assert.equal(isValidSnakeState(result.state), true);
});

test('classic mode dies on every wall while wrap mode crosses to the far edge', () => {
  const behind = {
    right: { x: -1, y: 0 },
    left: { x: 1, y: 0 },
    up: { x: 0, y: 1 },
    down: { x: 0, y: -1 },
  };
  const snakeBehind = ([x, y], dir) => {
    const vector = behind[dir];
    return [
      { x, y },
      { x: x + vector.x, y: y + vector.y },
      { x: x + vector.x * 2, y: y + vector.y * 2 },
    ];
  };

  const wallCases = [
    [[16, 5], 'right', { x: 17, y: 5 }],
    [[0, 5], 'left', { x: -1, y: 5 }],
    [[5, 0], 'up', { x: 5, y: -1 }],
    [[5, 16], 'down', { x: 5, y: 17 }],
  ];
  for (const [head, dir, expectedNext] of wallCases) {
    const state = playingState({
      snake: snakeBehind(head, dir),
      dir,
      mode: 'classic',
      food: foodAt(12, 12, 'normal'),
    });
    assert.equal(isValidSnakeState(state), true);
    const result = dispatchSnakeCommand(state, { type: 'TICK' });
    assert.equal(result.state.status, 'lost', `classic ${dir} wall must end the run`);
    const gameOver = typeOf(result.events, 'GAME_OVER');
    assert.equal(gameOver.reason, 'wall');
    assert.deepEqual(gameOver.next, expectedNext);
  }

  const wrapCases = [
    [[16, 5], 'right', { x: 0, y: 5 }],
    [[0, 5], 'left', { x: 16, y: 5 }],
    [[5, 0], 'up', { x: 5, y: 16 }],
    [[5, 16], 'down', { x: 5, y: 0 }],
  ];
  for (const [head, dir, expected] of wrapCases) {
    const state = playingState({
      snake: snakeBehind(head, dir),
      dir,
      mode: 'wrap',
      food: foodAt(12, 12, 'normal'),
    });
    assert.equal(isValidSnakeState(state), true);
    const result = dispatchSnakeCommand(state, { type: 'TICK' });
    assert.equal(result.state.status, 'playing', `wrap ${dir} should survive`);
    assert.deepEqual(result.state.snake[0], expected);
    const moved = typeOf(result.events, 'MOVED');
    assert.equal(moved.wrapped, true);
  }
});

test('wrap mode accepts a body that is adjacent across the boundary and detects the next bite', () => {
  const across = playingState({
    mode: 'wrap',
    snake: [
      { x: 9, y: 0 },
      { x: 9, y: 16 },
      { x: 9, y: 15 },
    ],
    dir: 'up',
    food: foodAt(2, 2, 'normal'),
  });
  assert.equal(isValidSnakeState(across), true);
  const result = dispatchSnakeCommand(across, { type: 'TICK' });
  assert.equal(result.state.status, 'lost');
  assert.equal(typeOf(result.events, 'GAME_OVER').reason, 'self');

  const classic = { ...across, mode: 'classic' };
  assert.equal(isValidSnakeState(classic), false, 'classic bodies must stay flat-adjacent');
});

test('getNextHead reports walls and wraps coordinates without mutating the head', () => {
  const head = { x: 16, y: 3 };
  const classic = getNextHead(head, 'right', 'classic');
  assert.deepEqual(classic, { x: 17, y: 3, wrapped: false, outOfBounds: true });
  const wrap = getNextHead(head, 'right', 'wrap');
  assert.deepEqual(wrap, { x: 0, y: 3, wrapped: true, outOfBounds: false });
  assert.deepEqual(head, { x: 16, y: 3 });
  assert.equal(getNextHead(head, 'sideways', 'wrap'), null);
});

/* ------------------------------------------------------------------ *
 * Bonus fruit
 * ------------------------------------------------------------------ */

test('the fifth normal fruit spawns a timed golden bonus worth 50', () => {
  const state = withSnake(
    [
      [3, 3],
      [2, 3],
      [1, 3],
    ],
    {
      dir: 'right',
      food: foodAt(4, 3, 'normal'),
      score: 40,
      bestScore: 40,
      eaten: 4,
      bonusCountdown: 1,
      tickMs: getTickDelayMs(4),
    },
  );
  const result = dispatchSnakeCommand(state, { type: 'TICK' });
  const next = result.state;
  assert.equal(next.score, 50);
  assert.equal(next.bestScore, 50);
  assert.equal(next.eaten, 5);
  assert.equal(next.bonusCountdown, BONUS_EVERY_NORMAL_FOODS);
  assert.equal(next.food.kind, 'bonus');
  assert.equal(next.food.value, BONUS_FOOD_SCORE);
  assert.equal(next.food.ttl, getBonusFoodTtl(next, next.food));
  assert.ok(next.food.ttl >= BONUS_MIN_TTL_STEPS);
  const spawned = typeOf(result.events, 'BONUS_SPAWNED');
  assert.equal(spawned.kind, 'bonus');
  assert.equal(spawned.food.value, BONUS_FOOD_SCORE);
  assert.equal(snakeKeys(next).has(positionKey(next.food)), false);
});

test('golden fruit expires after its step budget and is replaced by a normal fruit', () => {
  const state = withSnake(
    [
      [3, 3],
      [2, 3],
      [1, 3],
    ],
    {
      dir: 'right',
      food: foodAt(12, 12, 'bonus', 5),
      score: 50,
      bestScore: 50,
      eaten: 5,
      bonusCountdown: BONUS_EVERY_NORMAL_FOODS,
    },
  );
  const first = dispatchSnakeCommand(state, { type: 'TICK' });
  assert.equal(first.state.food.kind, 'bonus');
  assert.equal(first.state.food.ttl, 4);
  assert.equal(typeOf(first.events, 'BONUS_EXPIRED'), null);

  let current = first.state;
  for (let i = 0; i < 3; i += 1) {
    current = dispatchSnakeCommand(current, { type: 'TICK' }).state;
    assert.equal(current.food.kind, 'bonus');
  }
  assert.equal(current.food.ttl, 1);

  const expired = dispatchSnakeCommand(current, { type: 'TICK' });
  assert.equal(expired.state.food.kind, 'normal');
  assert.equal(expired.state.food.ttl, 0);
  assert.equal(expired.state.bonusCountdown, BONUS_EVERY_NORMAL_FOODS);
  assert.ok(typeOf(expired.events, 'BONUS_EXPIRED'));
  assert.equal(snakeKeys(expired.state).has(positionKey(expired.state.food)), false);
});

test('eating the golden fruit awards the extra score and counts separately', () => {
  const state = withSnake(
    [
      [3, 3],
      [2, 3],
      [1, 3],
    ],
    {
      dir: 'right',
      food: foodAt(4, 3, 'bonus', 1),
      score: 50,
      bestScore: 50,
      eaten: 5,
      bonusEaten: 0,
      bonusCountdown: BONUS_EVERY_NORMAL_FOODS,
      tickMs: getTickDelayMs(5),
    },
  );
  const result = dispatchSnakeCommand(state, { type: 'TICK' });
  const next = result.state;
  assert.equal(next.score, 100);
  assert.equal(next.bestScore, 100);
  assert.equal(next.eaten, 6);
  assert.equal(next.bonusEaten, 1);
  assert.equal(next.bonusCountdown, BONUS_EVERY_NORMAL_FOODS);
  assert.equal(next.food.kind, 'normal');
  const ate = typeOf(result.events, 'ATE_FOOD');
  assert.equal(ate.kind, 'bonus');
  assert.equal(ate.value, BONUS_FOOD_SCORE);
  assert.equal(ate.bonusEaten, 1);
  assert.equal(typeOf(result.events, 'BONUS_EXPIRED'), null);
});

/* ------------------------------------------------------------------ *
 * Win, pause and new game
 * ------------------------------------------------------------------ */

test('filling every cell triggers a perfect win and clears the food', () => {
  const state = fullBoardState();
  assert.equal(state.snake.length, CELL_COUNT - 1);
  assert.equal(isValidSnakeState(state), true);
  const result = dispatchSnakeCommand(state, { type: 'TICK' });
  assert.equal(result.state.status, 'won');
  assert.equal(result.state.snake.length, CELL_COUNT);
  assert.equal(result.state.food, null);
  assert.equal(result.state.score, NORMAL_FOOD_SCORE);
  assert.ok(typeOf(result.events, 'WON'));
  assert.equal(isValidSnakeState(result.state), true);
  assertPureJson(result.state, 'snake won state');
});

test('pause, resume and toggle_pause preserve the buffered queue', () => {
  let state = dispatchSnakeCommand(createInitialSnakeState({ seed: 9 }), {
    type: 'START',
  }).state;
  state = dispatchSnakeCommand(state, { type: 'TURN', direction: 'up' }).state;
  const paused = dispatchSnakeCommand(state, { type: 'PAUSE' });
  assert.equal(paused.state.status, 'paused');
  assert.deepEqual(paused.state.queue, ['up']);
  assert.equal(typeOf(dispatchSnakeCommand(paused.state, { type: 'TICK' }).events, 'TICK_IGNORED').reason, 'not_playing');
  const resumed = dispatchSnakeCommand(paused.state, { type: 'RESUME' });
  assert.equal(resumed.state.status, 'playing');
  assert.deepEqual(resumed.state.queue, ['up']);
  const toggled = dispatchSnakeCommand(resumed.state, { type: 'TOGGLE_PAUSE' });
  assert.equal(toggled.state.status, 'paused');
  const toggledBack = dispatchSnakeCommand(toggled.state, { type: 'TOGGLE_PAUSE' });
  assert.equal(toggledBack.state.status, 'playing');
});

test('NEW_GAME resets the run but preserves best score, mode and D-pad preference', () => {
  const state = playingState({
    mode: 'wrap',
    bestScore: 333,
    score: 120,
    moves: 12,
    eaten: 6,
    dpadCollapsed: true,
    status: 'lost',
  });
  const result = dispatchSnakeCommand(state, { type: 'NEW_GAME', seed: 42 });
  const next = result.state;
  assert.equal(next.status, 'ready');
  assert.equal(next.mode, 'wrap');
  assert.equal(next.bestScore, 333);
  assert.equal(next.score, 0);
  assert.equal(next.moves, 0);
  assert.equal(next.eaten, 0);
  assert.equal(next.dpadCollapsed, true);
  assert.equal(next.seed, 42);
  assert.equal(next.tickMs, START_TICK_MS);
  assert.ok(typeOf(result.events, 'NEW_GAME'));
});

test('SET_MODE applies while ready, refuses an active run and starts fresh after a terminal card', () => {
  const ready = dispatchSnakeCommand(createInitialSnakeState({ seed: 10 }), {
    type: 'SET_MODE',
    mode: 'wrap',
  });
  assert.equal(ready.state.mode, 'wrap');
  assert.equal(ready.state.status, 'ready');
  assert.equal(ready.state.score, 0);
  assert.equal(isValidSnakeState(ready.state), true);
  assert.ok(typeOf(ready.events, 'MODE_CHANGED'));

  const active = playingState();
  const refused = dispatchSnakeCommand(active, { type: 'SET_MODE', mode: 'wrap' });
  assert.equal(refused.state, active);
  assert.equal(typeOf(refused.events, 'SET_MODE_IGNORED').reason, 'active_run');

  const lost = playingState({ status: 'lost', mode: 'classic', bestScore: 70 });
  const switched = dispatchSnakeCommand(lost, { type: 'SET_MODE', mode: 'wrap', seed: 11 });
  assert.equal(switched.state.status, 'ready');
  assert.equal(switched.state.mode, 'wrap');
  assert.equal(switched.state.bestScore, 70);
  assert.equal(switched.state.seed, 11);
});

test('D-pad commands toggle and persist the folded preference', () => {
  const base = createInitialSnakeState({ seed: 12 });
  const folded = dispatchSnakeCommand(base, { type: 'TOGGLE_DPAD' });
  assert.equal(folded.state.dpadCollapsed, true);
  assert.equal(typeOf(folded.events, 'DPAD_TOGGLED').collapsed, true);
  const unfolded = dispatchSnakeCommand(folded.state, { type: 'SET_DPAD', collapsed: false });
  assert.equal(unfolded.state.dpadCollapsed, false);
  const invalid = dispatchSnakeCommand(unfolded.state, { type: 'SET_DPAD', collapsed: 'yes' });
  assert.equal(typeOf(invalid.events, 'SET_DPAD_IGNORED').reason, 'invalid_value');
});

/* ------------------------------------------------------------------ *
 * Validation & pure JSON
 * ------------------------------------------------------------------ */

test('isValidSnakeState accepts JSON round-trips and rejects malformed saves', () => {
  const valid = createInitialSnakeState({ seed: 20 });
  assert.equal(isValidSnakeState(valid), true);
  assert.equal(isValidSnakeState(JSON.parse(JSON.stringify(valid))), true);
  assert.equal(isValidSnakeState(null), false);
  assert.equal(isValidSnakeState([]), false);
  assert.equal(isValidSnakeState({}), false);

  const mutations = [
    ['v', (s) => ({ ...s, v: 2 })],
    ['size', (s) => ({ ...s, size: 16 })],
    ['seed', (s) => ({ ...s, seed: -1 })],
    ['rngState', (s) => ({ ...s, rngState: 1.5 })],
    ['mode', (s) => ({ ...s, mode: 'portal' })],
    ['status', (s) => ({ ...s, status: 'sleeping' })],
    ['snake empty', (s) => ({ ...s, snake: [] })],
    ['snake duplicate', (s) => ({ ...s, snake: [s.snake[0], s.snake[0], s.snake[1]] })],
    ['snake gap', (s) => ({ ...s, snake: [s.snake[0], { x: 0, y: 0 }, s.snake[1]] })],
    ['snake oob', (s) => ({ ...s, snake: [{ x: 17, y: 8 }, s.snake[1], s.snake[2]] })],
    ['snake length', (s) => ({ ...s, snake: new Array(CELL_COUNT + 1).fill({ x: 0, y: 0 }) })],
    ['dir', (s) => ({ ...s, dir: 'sideways' })],
    ['queue direction', (s) => ({ ...s, queue: ['up', 'sideways'] })],
    ['queue duplicate', (s) => ({ ...s, queue: ['right'] })],
    ['queue reverse', (s) => ({ ...s, queue: ['up', 'down'] })],
    ['queue length', (s) => ({ ...s, queue: ['up', 'left', 'down'] })],
    ['food kind', (s) => ({ ...s, food: { ...s.food, kind: 'poison' } })],
    ['food value', (s) => ({ ...s, food: { ...s.food, value: 999 } })],
    ['food ttl', (s) => ({ ...s, food: { ...s.food, ttl: 3 } })],
    ['food bonus ttl', (s) => ({ ...s, food: { ...s.food, kind: 'bonus', ttl: 0, value: BONUS_FOOD_SCORE } })],
    ['food on snake', (s) => ({ ...s, food: { ...s.food, x: s.snake[0].x, y: s.snake[0].y } })],
    ['score', (s) => ({ ...s, score: 1.5 })],
    ['best lower', (s) => ({ ...s, score: 100, bestScore: 0 })],
    ['moves', (s) => ({ ...s, moves: -1 })],
    ['eaten', (s) => ({ ...s, eaten: -1 })],
    ['bonusEaten', (s) => ({ ...s, eaten: 0, bonusEaten: 1 })],
    ['bonusCountdown', (s) => ({ ...s, bonusCountdown: 0 })],
    ['tick low', (s) => ({ ...s, tickMs: MIN_TICK_MS - 1 })],
    ['tick high', (s) => ({ ...s, tickMs: START_TICK_MS + 1 })],
    ['tick nonint', (s) => ({ ...s, tickMs: 100.5 })],
    ['dpad', (s) => ({ ...s, dpadCollapsed: 'yes' })],
  ];

  for (const [label, mutate] of mutations) {
    assert.equal(isValidSnakeState(mutate(valid)), false, `should reject ${label}`);
  }
});

test('dispatch rejects invalid states and unknown commands without throwing', () => {
  const invalid = dispatchSnakeCommand({ nope: true }, { type: 'START' });
  assert.equal(typeOf(invalid.events, 'INVALID_STATE') !== null, true);
  const invalidCommand = dispatchSnakeCommand(createInitialSnakeState({ seed: 21 }), null);
  assert.equal(typeOf(invalidCommand.events, 'INVALID_COMMAND') !== null, true);
  const unknown = dispatchSnakeCommand(createInitialSnakeState({ seed: 21 }), {
    type: 'FLY',
  });
  assert.equal(typeOf(unknown.events, 'INVALID_COMMAND').reason, 'unknown_type');
  const badTurn = dispatchSnakeCommand(createInitialSnakeState({ seed: 21 }), {
    type: 'TURN',
    direction: 'diagonal',
  });
  assert.equal(typeOf(badTurn.events, 'TURN_IGNORED').reason, 'invalid');
});

test('events and final states survive assertPureJson end-to-end', () => {
  let state = createInitialSnakeState({ seed: 22 });
  const commands = [
    { type: 'START' },
    { type: 'TURN', direction: 'up' },
    { type: 'TURN', direction: 'left' },
    { type: 'TICK' },
    { type: 'TICK' },
    { type: 'PAUSE' },
    { type: 'RESUME' },
    { type: 'NEW_GAME', seed: 23 },
    { type: 'SET_DPAD', collapsed: true },
  ];
  for (const command of commands) {
    const result = dispatchSnakeCommand(state, command);
    assertPureJson(result.events, `events for ${command.type}`);
    assertPureJson(result.state, `state after ${command.type}`);
    assert.equal(isValidSnakeState(result.state), true);
    state = result.state;
  }
});

/* ------------------------------------------------------------------ *
 * Presentation
 * ------------------------------------------------------------------ */

test('UI labels, helpers and orientation mapping are stable', () => {
  assert.deepEqual(MODE_LABELS, { classic: '经典撞墙', wrap: '穿墙无尽' });
  assert.deepEqual(MODE_KEY_LABELS, { classic: '撞墙', wrap: '穿墙' });
  assert.equal(modeLabel('classic'), '经典撞墙');
  assert.equal(modeLabel('wrap'), '穿墙无尽');
  assert.equal(modeLabel('other'), '经典撞墙');
  assert.equal(modeKeyLabel('classic'), '撞墙');
  assert.equal(modeKeyLabel('wrap'), '穿墙');
  assert.equal(nextMode('classic'), 'wrap');
  assert.equal(nextMode('wrap'), 'classic');
  assert.equal(modeHint('wrap'), MODE_HINTS.wrap);
  assert.equal(statusLabel('ready'), '待出发');
  assert.equal(statusLabel('playing'), '进行中');
  assert.equal(statusLabel('paused'), '已暂停');
  assert.equal(statusLabel('lost'), '本局结束');
  assert.equal(statusLabel('won'), '完美通关');
  assert.equal(speedLabel(185), '185ms');
  assert.equal(speedLabel('bad'), '0ms');
});

test('ready markup renders the 4-cell HUD, one mode key, LCD board, D-pad and overlay', () => {
  const state = createInitialSnakeState({ seed: 30, mode: 'classic' });
  const html = renderMarkup(state);
  assert.match(html, /spa-sn-hud/);
  assert.match(html, /data-role="score"/);
  assert.match(html, /data-role="best"/);
  assert.match(html, /data-role="length"/);
  assert.match(html, /data-role="speed"/);
  assert.match(html, />0</);
  assert.match(html, /spa-sn-board/);
  assert.match(html, /--sn-size:17/);
  assert.equal((html.match(/class="spa-sn-seg/g) || []).length, 3);
  assert.match(html, /spa-sn-food is-normal/);
  assert.equal((html.match(/spa-sn-petal/g) || []).length, 4, 'food is a 4-petal pixel cross');
  assert.match(html, /spa-sn-food-pip/);
  assert.match(html, /data-overlay="ready"/);
  assert.match(html, /开始游戏/);
  assert.match(html, /data-dir="up"/);
  assert.match(html, /data-dir="down"/);
  assert.match(html, /data-dir="left"/);
  assert.match(html, /data-dir="right"/);
  assert.match(html, /data-act="start"/);
  assert.match(html, /盘内滑动 18px/);
  assert.doesNotMatch(html, /undefined|NaN|\[object Object\]/);
  // The old fruit/leaf artwork and the second-row rails are fully retired.
  assert.doesNotMatch(html, /spa-sn-fruit|spa-sn-leaf|spa-sn-modebar|spa-sn-deck|spa-sn-side/);
});

test('one unified dock holds reset, a segmented boundary switch, fold and run', () => {
  const classic = renderDock(
    { status: 'ready', mode: 'classic', queue: [], dpadCollapsed: false },
    {},
  );
  assert.match(classic, /class="spa-sn-dock spa-dock"/);
  assert.equal(
    (classic.match(/data-mode=/g) || []).length,
    2,
    'both boundary states live inside one segmented well',
  );
  assert.match(classic, /class="spa-sn-mode-seg" role="group" aria-label="边界模式"/);
  assert.match(classic, /spa-sn-mode-opt is-active is-soft" data-mode="classic"/);
  assert.match(classic, /data-mode="wrap"/);
  assert.match(classic, />撞墙</);
  assert.match(classic, />穿墙</);
  assert.doesNotMatch(classic, /spa-sn-mode-opt[^"]*is-on/);
  assert.doesNotMatch(classic, /spa-sn-armed/);
  assert.doesNotMatch(classic, /spa-dock-spacer/);
  assert.equal(
    (classic.match(/class="spa-key spa-sn-dock-key/g) || []).length,
    3,
    'restart, fold and run keys share the row',
  );
  assert.ok(classic.indexOf('data-act="restart"') < classic.indexOf('spa-sn-mode-seg'));
  assert.ok(classic.indexOf('spa-sn-mode-seg') < classic.indexOf('data-act="toggle-dpad"'));
  assert.ok(classic.indexOf('data-act="toggle-dpad"') < classic.indexOf('data-act="start"'));
  assert.doesNotMatch(classic, /再点一次/);

  const wrap = renderDock(
    { status: 'playing', mode: 'wrap', queue: [], dpadCollapsed: true },
    { modeArmed: 'classic' },
  );
  assert.equal((wrap.match(/data-mode=/g) || []).length, 2);
  assert.match(wrap, /spa-sn-mode-opt is-active is-on" data-mode="wrap"/);
  assert.match(wrap, />穿墙</);
  assert.match(wrap, /spa-sn-mode-opt is-armed" data-mode="classic"/);
  assert.match(wrap, />确认\?</);
  assert.doesNotMatch(wrap, /spa-sn-armed/, 'arming never inserts a second row');
  assert.match(wrap, /data-act="toggle-dpad" aria-pressed="true"/);
  assert.match(wrap, /data-act="pause"/);
});

test('head facing follows the first buffered turn and tail gets its own class', () => {
  let state = playingState();
  state = dispatchSnakeCommand(state, { type: 'TURN', direction: 'up' }).state;
  assert.equal(getFacingDirection(state), 'up');
  const html = renderBoard(state);
  assert.match(html, /is-head is-dir-up/);
  assert.match(html, /is-tail/);
  assert.match(html, /data-role="head"/);
  assert.equal((html.match(/spa-sn-eye/g) || []).length, 2, 'two square pixel eyes');
  assert.equal((html.match(/spa-sn-tongue/g) || []).length, 1, 'one protruding tongue');
  const headOpen = html.indexOf('data-role="head"');
  const headClose = html.indexOf('</div>', html.indexOf('spa-sn-face'));
  assert.ok(headOpen >= 0 && headClose > headOpen, 'tongue belongs to the head element');
});

test('the tongue keeps pointing along every travel direction', () => {
  for (const dir of ['up', 'down', 'left', 'right']) {
    const state = withSnake(
      [
        [5, 5],
        [4, 5],
        [3, 5],
      ],
      { dir, queue: [] },
    );
    const html = renderBoard(state);
    assert.match(html, new RegExp(`is-head is-dir-${dir}`), dir);
    assert.equal((html.match(/spa-sn-tongue/g) || []).length, 1, dir);
    assert.equal((html.match(/spa-sn-eye/g) || []).length, 2, dir);
  }
});

test('food markup is a pixel cross and the golden fruit carries its TTL chip', () => {
  const normal = renderFood(foodAt(2, 3, 'normal'));
  assert.match(normal, /is-normal/);
  assert.match(normal, /data-kind="normal"/);
  assert.match(normal, /data-ttl="0"/);
  assert.equal((normal.match(/spa-sn-petal/g) || []).length, 4);
  assert.match(normal, /spa-sn-food-pip/);
  assert.doesNotMatch(normal, /spa-sn-ttl/);
  assert.doesNotMatch(normal, /spa-sn-fruit|spa-sn-leaf/);
  assert.match(normal, /aria-label="果子，价值 10 分"/);

  const bonus = renderFood(foodAt(4, 5, 'bonus', 8));
  assert.match(bonus, /is-bonus/);
  assert.match(bonus, /data-kind="bonus"/);
  assert.match(bonus, /data-ttl="8"/);
  assert.match(bonus, /spa-sn-ttl/);
  assert.match(bonus, />8</);
  assert.equal((bonus.match(/spa-sn-petal/g) || []).length, 4);
  assert.doesNotMatch(bonus, /spa-sn-fruit|spa-sn-leaf/);

  const expiring = renderFood(foodAt(4, 5, 'bonus', 2));
  assert.match(expiring, /is-expiring/);
  assert.match(expiring, /还剩 2 步/);
  assert.equal(renderFood(null), '');
});

test('overlays cover ready, paused, lost and won states with useful actions', () => {
  const ready = renderOverlay(createInitialSnakeState({ seed: 31 }));
  assert.match(ready, /data-overlay="ready"/);
  assert.match(ready, /开始游戏/);

  const paused = renderOverlay(playingState({ status: 'paused', queue: ['up'] }));
  assert.match(paused, /data-overlay="paused"/);
  assert.match(paused, /继续/);
  assert.match(paused, /重开一局/);

  const lost = renderOverlay(playingState({ status: 'lost', score: 120, bestScore: 300 }));
  assert.match(lost, /data-overlay="lost"/);
  assert.match(lost, /本局 120 分/);
  assert.match(lost, /最高分 300/);
  assert.match(lost, /再来一局/);

  const won = renderOverlay(playingState({ status: 'won', score: 2890, bestScore: 2890 }));
  assert.match(won, /data-overlay="won"/);
  assert.match(won, /完美通关/);
  assert.match(won, /17×17/);
  assert.match(won, /data-act="restart"/);
  assert.equal(renderOverlay(playingState()), '');
});

test('queue pips, score flash and collapsed D-pad reflect transient state', () => {
  let state = playingState({ queue: ['up', 'left'] });
  let html = renderMarkup(state, { scoreFlash: { value: 50, kind: 'bonus' } });
  assert.equal((html.match(/spa-sn-queue-pip is-on/g) || []).length, 2);
  assert.match(html, /spa-sn-gain is-bonus/);
  assert.match(html, /\+50/);
  assert.match(html, /data-count="2"/);

  state = { ...state, dpadCollapsed: true };
  html = renderMarkup(state, { modeArmed: 'wrap' });
  assert.match(html, /spa-sn-dpad-wrap is-collapsed/);
  assert.match(html, /spa-sn-mode-opt is-armed" data-mode="wrap"/);
  assert.match(html, />确认\?</);
  assert.doesNotMatch(html, /spa-sn-armed|再点一次/);
  assert.doesNotMatch(html, /data-dir=/);
  assert.equal(
    renderDpad(state),
    '<div class="spa-sn-dpad-wrap is-collapsed" aria-hidden="true"></div>',
  );
});

test('wrap mode switches the board frame to dashed and marks the mode', () => {
  const classic = renderBoard(createInitialSnakeState({ seed: 41, mode: 'classic' }));
  assert.doesNotMatch(classic, /spa-sn-board is-wrap/);
  assert.match(classic, /data-mode="classic"/);

  const wrap = renderBoard(createInitialSnakeState({ seed: 41, mode: 'wrap' }));
  assert.match(wrap, /spa-sn-board is-wrap/);
  assert.match(wrap, /data-mode="wrap"/);
  assert.match(wrap, /穿墙模式/);
});

test('style sheet is scoped, four-skin, dot-matrix and touch-sized for 360px', () => {
  const css = fs.readFileSync(
    new URL('../games/snake/styles/snake.css', import.meta.url),
    'utf8',
  );
  assert.ok(css.length > 12000);
  assert.doesNotMatch(css, /@import|url\(/i);

  const selectorLines = css.split('\n').filter((line) => {
    const trimmed = line.trim();
    if (!trimmed.endsWith('{')) return false;
    if (trimmed.startsWith('@')) return false;
    if (/^(from|to|\d+%)/.test(trimmed)) return false;
    return true;
  });
  assert.ok(selectorLines.length > 80);
  for (const line of selectorLines) {
    assert.ok(line.includes('.spa-sn'), `unscoped selector: ${line.trim()}`);
  }
  assert.doesNotMatch(
    css,
    /(^|\n)\s*(?:html|body|:root|\*|button|input|textarea|select|a|div|span)\s*[,{]/,
  );

  // Dark G3 dot-matrix tokens.
  assert.match(css, /--sn-cell-a:\s*#15151a/);
  assert.match(css, /--sn-cell-b:\s*#1a1a21/);
  assert.match(css, /--sn-ink:\s*#ebd08c/);
  assert.match(css, /--sn-ink-mid:\s*#bfa05a/);
  assert.match(css, /--sn-head-bg:\s*#f7e4b2/);
  assert.match(css, /--sn-eye:\s*#18140e/);
  assert.match(css, /--sn-tongue:\s*#e63e54/);
  assert.match(css, /--sn-food-a:\s*#e03e52/);
  assert.match(css, /--sn-food-b:\s*#b22e46/);
  assert.match(css, /--sn-food-hi:\s*#ffadb7/);
  assert.match(css, /--sn-bonus:\s*#f2c75c/);

  // Light DMG olive LCD tokens.
  assert.match(css, /--sn-well-bg:\s*#9ca384/);
  assert.match(css, /--sn-well-border:\s*#494f3c/);
  assert.match(css, /--sn-cell-a:\s*#c7ccb0/);
  assert.match(css, /--sn-cell-b:\s*#bec4a6/);
  assert.match(css, /--sn-head-bg:\s*#1f2518/);
  assert.match(css, /--sn-tongue:\s*#b8293d/);
  assert.match(css, /--sn-dkey-bg:\s*#f1eee5/);
  assert.match(css, /--sn-dkey-shadow:\s*#8e8b80/);

  // 17x17 LCD stage, pixel snake, tongue and food.
  assert.match(css, /\.spa-sn-board/);
  assert.match(css, /\.spa-sn-board\.is-wrap\s*\{[^}]*border-style:\s*dashed/);
  assert.match(css, /\.spa-sn-field/);
  assert.match(css, /grid-template-columns: repeat\(var\(--sn-size/);
  assert.match(css, /conic-gradient\(/);
  assert.match(css, /aspect-ratio: 1 \/ 1/);
  assert.match(css, /touch-action: none/);
  assert.match(css, /\.spa-sn-seg\.is-body::before/);
  assert.match(css, /\.spa-sn-seg\.is-tail/);
  assert.match(css, /\.spa-sn-seg\.is-dir-up \.spa-sn-face\s*\{[^}]*rotate\(270deg\)/);
  assert.match(css, /\.spa-sn-seg\.is-dir-left \.spa-sn-face\s*\{[^}]*rotate\(180deg\)/);
  assert.match(css, /\.spa-sn-tongue\s*\{[^}]*right:\s*-10%/);
  assert.match(css, /\.spa-sn-petal\.is-top/);
  assert.match(css, /\.spa-sn-food\.is-bonus \.spa-sn-food-core::before\s*\{[^}]*dashed/);
  assert.match(css, /\.spa-sn-ttl\s*\{/);

  // One shared dock + Option 4 wide-spaced anti-mistap D-pad.
  assert.match(css, /\.spa-sn-dock\s*\{[^}]*display:\s*flex;[^}]*align-items:\s*stretch;[^}]*gap:\s*4px/);
  assert.match(css, /\.spa-sn-mode-seg\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*1fr 1fr/);
  assert.match(css, /\.spa-sn-mode-opt\.is-active\.is-soft\s*\{[^}]*var\(--spa-key-soft-bg\)/);
  assert.match(css, /\.spa-sn-mode-opt\.is-active\.is-on\s*\{[^}]*var\(--spa-accent\)/);
  assert.match(css, /\.spa-sn-mode-opt\.is-armed\s*\{[^}]*var\(--spa-warn-bg\)/);
  assert.doesNotMatch(css, /\.spa-sn-armed\b/);
  assert.doesNotMatch(css, /\.spa-sn-dock-spacer/);
  assert.match(css, /\.spa-sn-ribbon\s*\{[^}]*position:\s*absolute/);
  assert.match(css, /grid-template-columns:\s*74px 58px 74px/);
  assert.match(css, /grid-template-rows:\s*40px 40px 40px/);
  assert.match(css, /gap:\s*8px 10px/);
  assert.match(css, /box-shadow:\s*0 2px 0 var\(--sn-dkey-shadow\)/);
  assert.match(css, /\.spa-sn-dkey\.is-center/);
  assert.doesNotMatch(css, /spa-sn-modebar|spa-sn-deck\b|spa-sn-side\b|spa-sn-key\b/);

  // Four complete skins: explicit light, auto light (never tavern), tavern.
  assert.match(css, /data-theme="light"/);
  assert.match(css, /spa-theme-light/);
  assert.match(
    css,
    /\.spa-root:not\(\[data-theme="dark"\]\):not\(\.spa-theme-dark\):not\(\[data-theme-pref="tavern"\]\) \.spa-sn/,
  );
  assert.match(css, /\.spa-root\[data-theme-pref="tavern"\] \.spa-sn/);
  assert.match(
    css,
    /\.spa-root\[data-theme-pref="tavern"\]\[data-theme="dark"\] \.spa-sn/,
  );
  assert.match(
    css,
    /\.spa-root\[data-theme-pref="tavern"\]\[data-theme="light"\] \.spa-sn/,
  );
  assert.match(css, /color-mix\(in srgb, var\(--spa-gold/);

  // Victory card is gold, never fluorescent green.
  assert.match(css, /\.spa-sn-overlay\.is-won \.spa-sn-overlay-title\s*\{[^}]*var\(--spa-gold\)/);
  assert.match(css, /\.spa-sn-overlay-btns \.spa-btn-primary\s*\{[^}]*var\(--spa-accent\)/);
  assert.doesNotMatch(css, /spa-good/);

  assert.match(css, /@media \(max-width: 380px\)/);
  assert.match(css, /@media \(max-width: 330px\)/);
  assert.match(css, /@media \(max-height: 700px\)/);
  assert.match(css, /@media \(max-height: 620px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@keyframes spaSn/);
});

test('both snake eyes are pinned by ordinal symmetry, never by :last-child', () => {
  const css = fs.readFileSync(
    new URL('../games/snake/styles/snake.css', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(
    css,
    /\.spa-sn-eye:last-child/,
    'the tongue is :last-child, so eye:last-child can never match',
  );
  const top = css.match(/\.spa-sn-eye:nth-child\(1\)\s*\{([^}]*)\}/)?.[1] || '';
  const bottom = css.match(/\.spa-sn-eye:nth-child\(2\)\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(top, /top:\s*22%/);
  assert.match(bottom, /bottom:\s*22%/);
  assert.equal(
    top.match(/(?:top|bottom):\s*([\d.]+)%/)?.[1],
    bottom.match(/(?:top|bottom):\s*([\d.]+)%/)?.[1],
    'the two eyes use the same symmetric offset from opposite edges',
  );

  // Every swipe-friendly surface, including the collapsed thumb zone, must
  // opt out of browser panning so a thumb drag never becomes a page scroll.
  for (const selector of [
    '.spa-sn-stage',
    '.spa-sn-overlay-card',
    '.spa-sn-tip',
    '.spa-sn.is-dpad-collapsed',
  ]) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const body = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] || '';
    assert.match(body, /touch-action:\s*none/, selector);
  }
  assert.match(
    css,
    /\.spa-sn\.is-dpad-collapsed\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-height:\s*100%/,
  );
});

/* ------------------------------------------------------------------ *
 * Headless controller harness
 * ------------------------------------------------------------------ */

function createFakeDomEnv({ drawerOpen = false } = {}) {
  const originalDocument = globalThis.document;
  const docListeners = new Map();

  function makeEl(tag) {
    const listeners = new Map();
    const classSet = new Set();
    const children = [];
    const element = {
      tagName: String(tag || 'div').toUpperCase(),
      className: '',
      style: {},
      dataset: {},
      disabled: false,
      hidden: false,
      parentNode: null,
      children,
      _html: '',
      classList: {
        add(...names) {
          for (const name of names) classSet.add(name);
        },
        remove(...names) {
          for (const name of names) classSet.delete(name);
        },
        contains(name) {
          return classSet.has(name) || element.className.split(/\s+/).includes(name);
        },
        toggle(name, force) {
          const on = force === undefined ? !element.classList.contains(name) : Boolean(force);
          if (on) classSet.add(name);
          else classSet.delete(name);
          return on;
        },
      },
      set innerHTML(value) {
        element._html = String(value);
        for (const child of children) child.parentNode = null;
        children.length = 0;
      },
      get innerHTML() {
        return element._html;
      },
      appendChild(child) {
        child.parentNode = element;
        children.push(child);
        return child;
      },
      remove() {
        if (!element.parentNode) return;
        const index = element.parentNode.children.indexOf(element);
        if (index >= 0) element.parentNode.children.splice(index, 1);
        element.parentNode = null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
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
      setPointerCapture() {},
      releasePointerCapture() {},
    };
    return element;
  }

  const documentMock = {
    createElement: (tag) => makeEl(tag),
    querySelector(selector) {
      if (selector === '.spa-drawer:not([hidden])') {
        return drawerOpen ? makeEl('div') : null;
      }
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

  globalThis.document = documentMock;
  return {
    container: makeEl('div'),
    document: documentMock,
    restore() {
      globalThis.document = originalDocument;
    },
  };
}

function createSchedulerMock() {
  let nextId = 1;
  const tasks = new Map();
  const history = [];
  function schedule(fn, delay, tag = 'timer') {
    const id = nextId++;
    tasks.set(id, { id, fn, delay, tag });
    history.push({ id, delay, tag });
    return id;
  }
  function cancel(id) {
    return tasks.delete(id);
  }
  function cancelAll() {
    tasks.clear();
  }
  function runNext() {
    const entry = tasks.entries().next();
    if (entry.done) return null;
    const [id, task] = entry.value;
    tasks.delete(id);
    task.fn();
    return task;
  }
  function runAll(limit = 200) {
    let count = 0;
    while (tasks.size > 0 && count < limit) {
      runNext();
      count += 1;
    }
    return count;
  }
  return {
    schedule,
    cancel,
    cancelAll,
    runNext,
    runAll,
    pendingCount: () => tasks.size,
    history,
  };
}

function boardTarget() {
  const target = {
    tagName: 'DIV',
    classList: { contains: (name) => name === 'spa-sn-board' || name === 'spa-sn-stage' },
    closest(selector) {
      if (selector === '.spa-sn-board' || selector === '.spa-sn-stage') return target;
      return null;
    },
  };
  return target;
}

function modeBoardTarget(mode = 'classic') {
  const target = {
    tagName: 'DIV',
    dataset: { role: 'board', mode },
    classList: { contains: (name) => name === 'spa-sn-board' || name === 'spa-sn-stage' },
    closest(selector) {
      if (selector === '[data-mode]') return target;
      if (selector === '.spa-sn-board' || selector === '.spa-sn-stage') return target;
      return null;
    },
  };
  return target;
}

function fieldTarget(board) {
  const target = {
    tagName: 'DIV',
    classList: { contains: (name) => name === 'spa-sn-field' },
    closest(selector) {
      if (selector === '.spa-sn-field') return target;
      if (selector === '[data-mode]' || selector === '.spa-sn-board') return board;
      return null;
    },
  };
  return target;
}

function buttonTarget(dataset) {
  const target = {
    tagName: 'BUTTON',
    dataset,
    disabled: false,
    closest(selector) {
      if (selector === 'button') return target;
      if (selector === '[data-act]' && dataset.act !== undefined) return target;
      if (selector === '[data-mode]' && dataset.mode !== undefined) return target;
      if (selector === '[data-dir]' && dataset.dir !== undefined) return target;
      return null;
    },
  };
  return target;
}

function mountSnake(env, initialSave = null, options = {}) {
  let stored = initialSave === null ? null : clone(initialSave);
  const writes = [];
  const toasts = [];
  const sounds = [];
  const backups = [];
  const titles = [];
  const scheduler = createSchedulerMock();

  const storage = {
    getGameData(id) {
      assert.equal(id, 'snake');
      if (options.getThrows) throw new Error('storage read failed');
      return stored === null ? null : clone(stored);
    },
    setGameData(id, data, writeOptions = {}) {
      assert.equal(id, 'snake');
      if (options.setThrows) throw new Error('storage write failed');
      stored = clone(data);
      writes.push({ data: clone(data), immediate: Boolean(writeOptions.immediate) });
    },
    backupCrashSnapshot(reason) {
      backups.push(reason);
      if (options.backupThrows) throw new Error('backup failed');
      return options.backupReturns ?? true;
    },
  };

  const ctx = {
    container: env.container,
    storage,
    scheduler,
    sound: { play: (kind) => sounds.push(kind) },
    toast: (message, kind = 'info') => toasts.push({ message, kind }),
    setHeaderTitle: (title) => titles.push(title),
    getPrefs: () => ({}),
  };

  const instance = snakeGame.mount(ctx);
  const root = env.container.children[0];
  assert.ok(root, 'controller must append its root');

  function pointer(type, x, y, target = boardTarget(), extra = {}) {
    root.dispatch(type, {
      pointerId: 1,
      clientX: x,
      clientY: y,
      target,
      preventDefault() {},
      ...extra,
    });
  }

  return {
    instance,
    root,
    scheduler,
    getStored: () => (stored === null ? null : clone(stored)),
    writes,
    toasts,
    sounds,
    backups,
    titles,
    pointerDown: (x, y, target = boardTarget()) => pointer('pointerdown', x, y, target),
    pointerMove: (x, y, target = boardTarget()) => pointer('pointermove', x, y, target),
    pointerUp: (x, y, target = boardTarget()) => pointer('pointerup', x, y, target),
    touchStart: (x, y, target = boardTarget()) =>
      root.dispatch('touchstart', {
        target,
        touches: [{ clientX: x, clientY: y }],
        changedTouches: [{ clientX: x, clientY: y }],
        preventDefault() {},
      }),
    touchMove: (x, y, target = boardTarget()) =>
      root.dispatch('touchmove', {
        target,
        touches: [{ clientX: x, clientY: y }],
        preventDefault() {},
      }),
    touchEnd: (x, y, target = boardTarget()) =>
      root.dispatch('touchend', {
        target,
        touches: [],
        changedTouches: [{ clientX: x, clientY: y }],
      }),
    click(dataset, detail = 1) {
      const target = buttonTarget(dataset);
      root.dispatch('click', { target, detail, preventDefault() {} });
    },
    key(value, keyOptions = {}) {
      env.document.dispatch('keydown', {
        key: value,
        target: keyOptions.target || { tagName: 'DIV' },
        ctrlKey: Boolean(keyOptions.ctrlKey),
        metaKey: Boolean(keyOptions.metaKey),
        altKey: Boolean(keyOptions.altKey),
        repeat: Boolean(keyOptions.repeat),
        preventDefault() {},
      });
    },
  };
}

function withFakeWindow(matches) {
  const original = globalThis.window;
  const listeners = new Map();
  const win = {
    matchMedia(query) {
      return { media: query, matches, addEventListener() {}, removeEventListener() {} };
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of [...(listeners.get(type) || [])]) fn({ type });
    },
  };
  globalThis.window = win;
  return {
    win,
    restore() {
      if (original === undefined) delete globalThis.window;
      else globalThis.window = original;
    },
  };
}

test('fine-pointer window blur auto-pauses Snake; a coarse pointer keeps playing', () => {
  const fineEnv = createFakeDomEnv();
  const fineWindow = withFakeWindow(true);
  try {
    const view = mountSnake(fineEnv);
    const started = view.instance.__test.dispatch({ type: 'START' });
    assert.equal(started.status, 'playing');
    assert.equal(view.instance.__test.isTickScheduled(), true);
    fineWindow.win.dispatch('blur');
    assert.equal(
      view.instance.__test.getState().status,
      'paused',
      'desktop Alt-Tab pauses instead of steering the snake into a wall',
    );
    assert.equal(view.instance.__test.isTickScheduled(), false, 'the tick is cancelled while blurred');
    view.instance.unmount();
  } finally {
    fineWindow.restore();
    fineEnv.restore();
  }

  const touchEnv = createFakeDomEnv();
  const touchWindow = withFakeWindow(false);
  try {
    const view = mountSnake(touchEnv);
    view.instance.__test.dispatch({ type: 'START' });
    touchWindow.win.dispatch('blur');
    assert.equal(
      view.instance.__test.getState().status,
      'playing',
      'a coarse pointer (Android rotation / system dialog blur) never auto-pauses',
    );
    assert.equal(view.instance.__test.isTickScheduled(), true);
    view.instance.unmount();
  } finally {
    touchWindow.restore();
    touchEnv.restore();
  }
});

function pausedFixture(overrides = {}) {
  return {
    ...createInitialSnakeState({ seed: 777 }),
    status: 'paused',
    ...overrides,
  };
}

/* ------------------------------------------------------------------ *
 * Controller: mount, persistence and lifecycle
 * ------------------------------------------------------------------ */

test('controller metadata, fresh mount, title, save seed and listener wiring', () => {
  assert.equal(snakeGame.id, 'snake');
  assert.equal(typeof snakeGame.mount, 'function');
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env);
    assert.deepEqual(view.titles, ['贪吃蛇']);
    assert.equal(view.root.className, 'spa-sn');
    assert.equal(view.instance.__test.getState().status, 'ready');
    assert.equal(isValidSnakeState(view.getStored()), true);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, false);
    assert.equal(view.scheduler.pendingCount(), 0, 'ready state must not arm a tick');
    assert.equal(env.document.listenerCount('keydown'), 1);
    assert.ok(view.instance.__test.listenerCount() >= 1);
    assert.match(view.instance.__test.getHtml(), /data-overlay="ready"/);
    assert.match(view.instance.__test.getHtml(), /spa-sn-board/);

    view.instance.flush();
    assert.equal(view.writes.at(-1).immediate, true);
    assert.deepEqual(view.getStored(), view.instance.__test.getState());

    view.instance.unmount();
    assert.equal(env.document.listenerCount('keydown'), 0);
    assert.equal(view.root.listenerCount(), 0);
    assert.equal(env.container.children.length, 0);
    assert.equal(view.scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('unmount pauses a live run before its final save', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env, pausedFixture());
    view.instance.__test.resumeGame();
    assert.equal(view.instance.__test.getState().status, 'playing');
    view.instance.unmount();
    const stored = view.getStored();
    assert.equal(stored.status, 'paused');
    assert.equal(isValidSnakeState(stored), true);
    assert.equal(view.writes.at(-1).immediate, true);
  } finally {
    env.restore();
  }
});

test('controller loads a valid ready save without rewriting it', () => {
  const env = createFakeDomEnv();
  try {
    const saved = createInitialSnakeState({ seed: 1234, bestScore: 88, mode: 'wrap' });
    const view = mountSnake(env, saved);
    assert.equal(view.writes.length, 0);
    const state = view.instance.__test.getState();
    assert.equal(state.mode, 'wrap');
    assert.equal(state.bestScore, 88);
    assert.match(
      view.instance.__test.getHtml(),
      /spa-sn-mode-opt is-active is-on" data-mode="wrap"/,
    );
    assert.match(view.instance.__test.getHtml(), /data-mode="classic"/);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller converts a saved playing run to paused and writes it immediately', () => {
  const env = createFakeDomEnv();
  try {
    const saved = playingState({ score: 70, bestScore: 70, moves: 7 });
    const view = mountSnake(env, saved);
    const state = view.instance.__test.getState();
    assert.equal(state.status, 'paused');
    assert.equal(state.score, 70);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, true);
    assert.equal(view.scheduler.pendingCount(), 0);
    assert.match(view.instance.__test.getHtml(), /data-overlay="paused"/);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller backs up corrupt saves, warns and starts a valid run', () => {
  const env = createFakeDomEnv();
  try {
    const corrupt = { ...createInitialSnakeState({ seed: 2 }), v: 99 };
    const view = mountSnake(env, corrupt);
    assert.deepEqual(view.backups, ['snake:invalid_save']);
    assert.equal(view.writes.length, 1);
    assert.equal(view.writes[0].immediate, true);
    assert.equal(view.toasts.length, 1);
    assert.match(view.toasts[0].message, /损坏/);
    assert.equal(view.toasts[0].kind, 'warning');
    assert.equal(isValidSnakeState(view.getStored()), true);
    view.instance.unmount();

    const noBackup = mountSnake(env, corrupt, { backupReturns: false });
    assert.match(noBackup.toasts[0].message, /备份失败/);
    noBackup.instance.unmount();

    const backupThrows = mountSnake(env, corrupt, { backupThrows: true });
    assert.match(backupThrows.toasts[0].message, /备份失败/);
    backupThrows.instance.unmount();

    const unreadable = mountSnake(env, null, { getThrows: true });
    assert.equal(isValidSnakeState(unreadable.getStored()), true);
    unreadable.instance.unmount();

    const unwritable = mountSnake(env, corrupt, { setThrows: true });
    assert.equal(unwritable.writes.length, 0);
    assert.ok(unwritable.root);
    unwritable.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller auto-pauses on pause(), keeps paused on resume() and only a player input restarts play', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env, pausedFixture({ queue: ['up'] }));
    assert.equal(view.instance.__test.getState().status, 'paused');

    view.instance.resume();
    assert.equal(view.instance.__test.getState().status, 'paused');
    assert.equal(view.scheduler.pendingCount(), 0);

    view.instance.onResume();
    assert.equal(view.instance.__test.getState().status, 'paused');

    view.instance.__test.resumeGame();
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.equal(view.scheduler.pendingCount(), 1);

    view.instance.pause();
    assert.equal(view.instance.__test.getState().status, 'paused');
    assert.equal(view.scheduler.pendingCount(), 0);
    assert.equal(view.writes.at(-1).immediate, true);

    view.instance.onPause();
    assert.equal(view.instance.__test.getState().status, 'paused');

    view.instance.__test.turn('up');
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.equal(view.scheduler.pendingCount(), 1);
    assert.deepEqual(view.instance.__test.getState().queue, ['up']);

    view.instance.unmount();
    assert.equal(view.scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

/* ------------------------------------------------------------------ *
 * Controller: gestures
 * ------------------------------------------------------------------ */

test('pointer swipes use an 18px threshold, the dominant axis and prevent board scroll', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env);
    let prevented = 0;

    view.root.dispatch('pointerdown', {
      pointerId: 1,
      clientX: 100,
      clientY: 100,
      target: boardTarget(),
      preventDefault: () => {
        prevented += 1;
      },
    });
    view.root.dispatch('pointermove', {
      pointerId: 1,
      clientX: 110,
      clientY: 110,
      target: boardTarget(),
      preventDefault: () => {
        prevented += 1;
      },
    });
    view.root.dispatch('pointerup', {
      pointerId: 1,
      clientX: 110,
      clientY: 110,
      target: boardTarget(),
    });
    assert.equal(view.instance.__test.getState().status, 'playing', 'sub-threshold tap starts on release');
    assert.deepEqual(view.instance.__test.getState().queue, []);
    assert.ok(prevented >= 1);

    view.root.dispatch('pointerdown', {
      pointerId: 1,
      clientX: 100,
      clientY: 100,
      target: boardTarget(),
      preventDefault: () => {},
    });
    view.root.dispatch('pointermove', {
      pointerId: 1,
      clientX: 108,
      clientY: 130,
      target: boardTarget(),
      preventDefault: () => {
        prevented += 1;
      },
    });
    view.root.dispatch('pointerup', {
      pointerId: 1,
      clientX: 108,
      clientY: 130,
      target: boardTarget(),
    });
    assert.deepEqual(view.instance.__test.getState().queue, ['down'], 'dominant vertical axis wins');

    view.root.dispatch('pointerdown', {
      pointerId: 1,
      clientX: 200,
      clientY: 200,
      target: boardTarget(),
      preventDefault: () => {},
    });
    view.root.dispatch('pointermove', {
      pointerId: 1,
      clientX: 160,
      clientY: 205,
      target: boardTarget(),
      preventDefault: () => {},
    });
    view.root.dispatch('pointerup', {
      pointerId: 1,
      clientX: 160,
      clientY: 205,
      target: boardTarget(),
    });
    assert.deepEqual(view.instance.__test.getState().queue, ['down', 'left']);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('the data-mode board still accepts pointer and touch swipes, and mode keys keep switching', () => {
  const env = createFakeDomEnv();
  try {
    const board = modeBoardTarget('classic');
    const field = fieldTarget(board);

    // A real board carries data-mode/role=board; its field child must swipe.
    const pointerView = mountSnake(env, pausedFixture());
    pointerView.pointerDown(100, 100, field);
    pointerView.pointerMove(100, 60, field);
    pointerView.pointerUp(100, 60, field);
    assert.equal(pointerView.instance.__test.getState().status, 'playing');
    assert.deepEqual(pointerView.instance.__test.getState().queue, ['up']);
    pointerView.instance.unmount();

    const boardView = mountSnake(env, pausedFixture());
    boardView.pointerDown(100, 100, board);
    boardView.pointerMove(100, 60, board);
    boardView.pointerUp(100, 60, board);
    assert.deepEqual(boardView.instance.__test.getState().queue, ['up']);
    boardView.instance.unmount();

    // No PointerEvent: the touch fallback must steer from the same targets.
    const touchView = mountSnake(env, pausedFixture());
    touchView.touchStart(100, 100, field);
    touchView.touchMove(100, 60, field);
    touchView.touchEnd(100, 60, field);
    assert.equal(touchView.instance.__test.getState().status, 'playing');
    assert.deepEqual(touchView.instance.__test.getState().queue, ['up']);
    touchView.instance.unmount();

    const touchBoardView = mountSnake(env, pausedFixture());
    touchBoardView.touchStart(100, 100, board);
    touchBoardView.touchMove(100, 60, board);
    touchBoardView.touchEnd(100, 60, board);
    assert.deepEqual(touchBoardView.instance.__test.getState().queue, ['up']);
    touchBoardView.instance.unmount();

    // The real mode control is still a control, not a swipe surface.
    const modeView = mountSnake(env);
    modeView.click({ mode: 'wrap' });
    assert.equal(modeView.instance.__test.getState().mode, 'wrap');
    modeView.instance.unmount();
  } finally {
    env.restore();
  }
});

test('pointer tap starts a ready run; swipes resume a paused run', () => {
  const env = createFakeDomEnv();
  try {
    const ready = mountSnake(env);
    ready.pointerDown(50, 50);
    ready.pointerUp(50, 50);
    assert.equal(ready.instance.__test.getState().status, 'playing');
    assert.equal(ready.scheduler.pendingCount(), 1);
    ready.instance.unmount();

    const paused = mountSnake(env, pausedFixture());
    paused.pointerDown(50, 50);
    paused.pointerUp(50, 50);
    assert.equal(paused.instance.__test.getState().status, 'playing');
    paused.instance.unmount();
  } finally {
    env.restore();
  }
});

test('continuous folded swipes queue two turns without lifting the finger', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env, pausedFixture());
    view.pointerDown(100, 100);
    view.pointerMove(100, 60); // up
    view.pointerMove(140, 60); // right, no pointerup in between
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.deepEqual(view.instance.__test.getState().queue, ['up', 'right']);
    view.pointerMove(140, 20); // up again but the queue is already full
    assert.deepEqual(view.instance.__test.getState().queue, ['up', 'right']);
    view.pointerMove(180, 20); // right again while full
    assert.deepEqual(view.instance.__test.getState().queue, ['up', 'right']);
    view.pointerUp(180, 20);
    assert.equal(view.instance.__test.getState().status, 'playing');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('a reverse swipe is rejected while a legal perpendicular swipe starts from ready', () => {
  const env = createFakeDomEnv();
  try {
    const playing = mountSnake(env, pausedFixture());
    playing.pointerDown(100, 100);
    playing.pointerMove(100, 60); // up
    playing.pointerUp(100, 60);
    assert.deepEqual(playing.instance.__test.getState().queue, ['up']);
    playing.pointerDown(100, 100);
    playing.pointerMove(100, 140); // down: 180 from pending up
    playing.pointerUp(100, 140);
    assert.deepEqual(playing.instance.__test.getState().queue, ['up']);
    playing.instance.unmount();

    const ready = mountSnake(env);
    ready.pointerDown(100, 100);
    ready.pointerMove(100, 60); // up from ready
    ready.pointerUp(100, 60);
    assert.equal(ready.instance.__test.getState().status, 'playing');
    assert.deepEqual(ready.instance.__test.getState().queue, ['up']);
    ready.instance.unmount();
  } finally {
    env.restore();
  }
});

test('touch fallback swipe and D-pad touch work when PointerEvent is unavailable', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env);
    let prevented = 0;
    view.root.dispatch('touchstart', {
      target: boardTarget(),
      touches: [{ clientX: 100, clientY: 100 }],
      changedTouches: [{ clientX: 100, clientY: 100 }],
    });
    view.root.dispatch('touchmove', {
      target: boardTarget(),
      touches: [{ clientX: 100, clientY: 60 }],
      preventDefault: () => {
        prevented += 1;
      },
    });
    view.root.dispatch('touchend', {
      target: boardTarget(),
      touches: [],
      changedTouches: [{ clientX: 100, clientY: 60 }],
    });
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.deepEqual(view.instance.__test.getState().queue, ['up']);
    assert.ok(prevented >= 1);

    view.root.dispatch('touchstart', {
      target: buttonTarget({ dir: 'left' }),
      touches: [{ clientX: 100, clientY: 100 }],
      changedTouches: [{ clientX: 100, clientY: 100 }],
      preventDefault() {},
    });
    assert.deepEqual(view.instance.__test.getState().queue, ['up', 'left']);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

function surfaceTarget(className) {
  const target = {
    tagName: 'DIV',
    classList: { contains: (name) => name === className },
    closest(selector) {
      if (selector === `.${className}` || selector === '.spa-sn') return target;
      return null;
    },
  };
  return target;
}

test('ticks patch the live board in place and stay structurally identical to renderMarkup', () => {
  const env = createLiteDom();
  try {
    const initial = withSnake(
      [
        [8, 8],
        [7, 8],
        [6, 8],
      ],
      { dir: 'right', food: foodAt(0, 0, 'normal'), status: 'paused' },
    );
    const view = mountSnake(env, initial);
    const board = view.root.querySelector('.spa-sn-board');
    const field = board?.querySelector('.spa-sn-field');
    assert.ok(board, 'the board node exists after mount');
    assert.ok(field, 'the field node exists after mount');

    view.instance.__test.resumeGame();
    assert.equal(view.root.querySelector('.spa-sn-board'), board, 'resume keeps the board node');
    assert.equal(board.querySelector('.spa-sn-field'), field, 'resume keeps the field node');
    const dock = view.root.querySelector('.spa-sn-dock');
    const dpad = view.root.querySelector('.spa-sn-dpad-wrap');
    assert.ok(dock, 'the dock node exists after resume');
    assert.ok(dpad, 'the D-pad node exists after resume');

    view.scheduler.runNext();
    assert.equal(view.root.querySelector('.spa-sn-board'), board, 'a 185ms tick keeps the board node');
    assert.equal(board.querySelector('.spa-sn-field'), field, 'a tick keeps the field node');
    assert.equal(view.root.querySelector('.spa-sn-dock'), dock, 'a movement tick keeps the interactive dock');
    assert.equal(view.root.querySelector('.spa-sn-dpad-wrap'), dpad, 'a movement tick keeps the interactive D-pad');
    view.scheduler.runNext();
    assert.equal(view.root.querySelector('.spa-sn-dock'), dock, 'the next tick still keeps the dock');
    assert.equal(view.root.querySelector('.spa-sn-dpad-wrap'), dpad, 'the next tick still keeps the D-pad');
    assert.equal(
      canonicalHtml(view.root.innerHTML, env),
      canonicalHtml(renderMarkup(view.instance.__test.getState()), env),
      'in-place patching matches the pure markup structure',
    );

    view.instance.__test.toggleDpad();
    assert.equal(view.root.classList.contains('is-dpad-collapsed'), true);
    assert.equal(view.root.querySelector('.spa-sn-board'), board, 'folding keeps the board node');
    assert.equal(
      canonicalHtml(view.root.innerHTML, env),
      canonicalHtml(renderMarkup(view.instance.__test.getState()), env),
      'the collapsed shell still matches renderMarkup',
    );
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('arming a boundary switch patches one dock row without a toast strip', () => {
  const env = createLiteDom();
  try {
    const initial = withSnake(
      [
        [8, 8],
        [7, 8],
        [6, 8],
      ],
      { dir: 'right', food: foodAt(0, 0, 'normal'), status: 'paused' },
    );
    const view = mountSnake(env, initial);
    const board = view.root.querySelector('.spa-sn-board');
    const dock = view.root.querySelector('.spa-sn-dock');
    assert.ok(board, 'the board node exists after mount');
    assert.ok(dock, 'the dock node exists after mount');
    const toastsBefore = view.toasts.length;

    view.instance.__test.resumeGame();
    view.click({ mode: 'wrap' });
    assert.equal(view.instance.__test.isModeArmed(), 'wrap');
    assert.equal(view.toasts.length, toastsBefore, 'arming never fires a toast');
    const html = view.root.innerHTML;
    assert.equal(
      (html.match(/class="spa-sn-dock spa-dock"/g) || []).length,
      1,
      'the dock stays a single row',
    );
    assert.equal(view.root.querySelector('.spa-sn-armed'), null, 'no second confirm strip');
    assert.match(html, /spa-sn-mode-opt is-armed" data-mode="wrap"/);
    assert.match(html, />确认\?</);
    assert.equal(view.root.querySelector('.spa-sn-board'), board, 'the board survives the dock patch');
    assert.notEqual(view.root.querySelector('.spa-sn-dock'), dock, 'only the dock node is replaced');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('blank tip, overlay card, collapsed D-pad and container gutter all start swipes', () => {
  const env = createFakeDomEnv();
  try {
    for (const className of ['spa-sn-tip', 'spa-sn-overlay-card', 'spa-sn-dpad-wrap']) {
      const view = mountSnake(env, pausedFixture());
      view.pointerDown(100, 100, surfaceTarget(className));
      view.pointerMove(100, 60, surfaceTarget(className));
      view.pointerUp(100, 60, surfaceTarget(className));
      assert.deepEqual(
        view.instance.__test.getState().queue,
        ['up'],
        `${className} must accept a swipe`,
      );
      view.instance.unmount();
    }

    const rootView = mountSnake(env, pausedFixture());
    rootView.pointerDown(100, 100, rootView.root);
    rootView.pointerMove(100, 60, rootView.root);
    rootView.pointerUp(100, 60, rootView.root);
    assert.deepEqual(rootView.instance.__test.getState().queue, ['up']);
    rootView.instance.unmount();

    const gutter = mountSnake(env, pausedFixture());
    gutter.root.dispatch('pointerdown', {
      pointerId: 1,
      clientX: 100,
      clientY: 100,
      target: env.container,
      preventDefault() {},
    });
    gutter.pointerMove(100, 60);
    gutter.pointerUp(100, 60);
    assert.deepEqual(
      gutter.instance.__test.getState().queue,
      ['up'],
      'the container gutter starts a board gesture too',
    );
    gutter.instance.unmount();
  } finally {
    env.restore();
  }
});

test('container gutter touch swipes end the gesture and teardown leaves no container listeners', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env, pausedFixture());
    env.container.dispatch('touchstart', {
      target: env.container,
      touches: [{ clientX: 100, clientY: 100 }],
      changedTouches: [{ clientX: 100, clientY: 100 }],
      preventDefault() {},
    });
    env.container.dispatch('touchmove', {
      target: env.container,
      touches: [{ clientX: 100, clientY: 60 }],
      preventDefault() {},
    });
    env.container.dispatch('touchend', {
      target: env.container,
      touches: [],
      changedTouches: [{ clientX: 100, clientY: 60 }],
    });
    assert.deepEqual(
      view.instance.__test.getState().queue,
      ['up'],
      'the gutter swipe must steer the board',
    );

    // A live gesture would queue another turn; touchend must have cleared it.
    env.container.dispatch('touchmove', {
      target: env.container,
      touches: [{ clientX: 40, clientY: 60 }],
      preventDefault() {},
    });
    assert.deepEqual(
      view.instance.__test.getState().queue,
      ['up'],
      'touchend on the container must end the in-flight gesture',
    );

    view.instance.unmount();
    assert.equal(env.container.listenerCount('touchstart'), 0);
    assert.equal(env.container.listenerCount('touchmove'), 0);
    assert.equal(env.container.listenerCount('touchend'), 0);
    assert.equal(env.container.listenerCount('touchcancel'), 0);
    assert.equal(env.container.children.length, 0);
  } finally {
    env.restore();
  }
});

test('window-level pointer tracking survives leaving the board and teardown leaves no listeners', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env, pausedFixture());
    view.root.dispatch('pointerdown', {
      pointerId: 1,
      clientX: 100,
      clientY: 100,
      target: boardTarget(),
      preventDefault() {},
    });
    let prevented = 0;
    env.document.dispatch('pointermove', {
      pointerId: 1,
      clientX: 100,
      clientY: 60,
      target: { tagName: 'DIV' },
      preventDefault: () => {
        prevented += 1;
      },
    });
    assert.equal(prevented, 1);
    assert.deepEqual(view.instance.__test.getState().queue, ['up']);
    env.document.dispatch('pointerup', {
      pointerId: 1,
      clientX: 100,
      clientY: 60,
      target: { tagName: 'DIV' },
    });
    assert.equal(view.instance.__test.getState().status, 'playing');

    view.instance.unmount();
    assert.equal(view.instance.__test.listenerCount(), 0);
    assert.equal(env.container.listenerCount('pointerdown'), 0);
    assert.equal(env.container.listenerCount('touchmove'), 0);
    assert.equal(env.document.listenerCount('pointermove'), 0);
    assert.equal(env.document.listenerCount('pointerup'), 0);
    assert.equal(env.document.listenerCount('pointercancel'), 0);
  } finally {
    env.restore();
  }
});

test('a live gesture blocks touch scrolling and pointercancel hands over to touch', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env, pausedFixture());
    let prevented = 0;
    let stopped = 0;
    view.root.dispatch('pointerdown', {
      pointerId: 1,
      pointerType: 'touch',
      clientX: 100,
      clientY: 100,
      target: boardTarget(),
      preventDefault() {},
    });
    view.root.dispatch('pointercancel', { pointerId: 1, pointerType: 'touch' });
    view.root.dispatch('touchstart', {
      target: surfaceTarget('spa-sn-tip'),
      touches: [{ clientX: 100, clientY: 100 }],
      changedTouches: [{ clientX: 100, clientY: 100 }],
      preventDefault() {},
    });
    view.root.dispatch('touchmove', {
      target: surfaceTarget('spa-sn-tip'),
      touches: [{ clientX: 100, clientY: 60 }],
      preventDefault: () => {
        prevented += 1;
      },
      stopPropagation: () => {
        stopped += 1;
      },
    });
    assert.deepEqual(view.instance.__test.getState().queue, ['up']);
    assert.ok(prevented >= 1, 'touchmove must prevent the page scroll');
    assert.ok(stopped >= 1, 'touchmove must stop host chat swipe propagation');
    view.root.dispatch('touchend', {
      target: surfaceTarget('spa-sn-tip'),
      touches: [],
      changedTouches: [{ clientX: 100, clientY: 60 }],
    });
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('PointerEvent plus TouchEvent never double-fires a swipe or a D-pad key', () => {
  const env = createFakeDomEnv();
  const originalPointerEvent = globalThis.PointerEvent;
  globalThis.PointerEvent = function PointerEvent() {};
  try {
    const view = mountSnake(env, pausedFixture());
    view.root.dispatch('pointerdown', {
      pointerId: 1,
      clientX: 100,
      clientY: 100,
      target: boardTarget(),
      preventDefault() {},
    });
    view.root.dispatch('touchstart', {
      target: boardTarget(),
      touches: [{ clientX: 100, clientY: 100 }],
      changedTouches: [{ clientX: 100, clientY: 100 }],
      preventDefault() {},
    });
    view.root.dispatch('touchmove', {
      target: boardTarget(),
      touches: [{ clientX: 100, clientY: 60 }],
      preventDefault() {},
      stopPropagation() {},
    });
    view.root.dispatch('pointermove', {
      pointerId: 1,
      clientX: 100,
      clientY: 60,
      target: boardTarget(),
      preventDefault() {},
    });
    assert.deepEqual(view.instance.__test.getState().queue, ['up']);
    view.root.dispatch('pointerup', { pointerId: 1, clientX: 100, clientY: 60 });
    view.root.dispatch('touchend', {
      touches: [],
      changedTouches: [{ clientX: 100, clientY: 60 }],
    });
    view.instance.unmount();

    const pad = mountSnake(env, pausedFixture());
    pad.root.dispatch('pointerdown', {
      pointerId: 1,
      clientX: 10,
      clientY: 10,
      target: buttonTarget({ dir: 'up' }),
      preventDefault() {},
    });
    pad.root.dispatch('touchstart', {
      target: buttonTarget({ dir: 'up' }),
      touches: [{ clientX: 10, clientY: 10 }],
      changedTouches: [{ clientX: 10, clientY: 10 }],
      preventDefault() {},
    });
    assert.deepEqual(
      pad.instance.__test.getState().queue,
      ['up'],
      'the touchstart must not replay the pointerdown D-pad turn',
    );
    pad.instance.unmount();
  } finally {
    globalThis.PointerEvent = originalPointerEvent;
    env.restore();
  }
});

/* ------------------------------------------------------------------ *
 * Controller: D-pad, keyboard, pause, mode, persistence
 * ------------------------------------------------------------------ */

test('D-pad responds on pointerdown immediately and ignores the following click', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env);
    view.pointerDown(10, 10, buttonTarget({ dir: 'up' }));
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.deepEqual(view.instance.__test.getState().queue, ['up']);
    assert.ok(view.sounds.includes('sn_turn'));
    // A browser click (detail 1) must not enqueue twice.
    view.click({ dir: 'up' }, 1);
    assert.deepEqual(view.instance.__test.getState().queue, ['up']);
    // Keyboard activation (detail 0) still works.
    view.click({ dir: 'left' }, 0);
    assert.deepEqual(view.instance.__test.getState().queue, ['up', 'left']);
    // Centre pause key responds on pointerdown and suppresses the trailing click.
    const center = buttonTarget({ act: 'pause' });
    center.classList = { contains: (name) => name === 'is-center' };
    view.pointerDown(10, 10, center);
    assert.equal(view.instance.__test.getState().status, 'paused');
    assert.equal(view.scheduler.pendingCount(), 0);
    view.click({ act: 'pause' });
    assert.equal(view.instance.__test.getState().status, 'paused');
    view.click({ act: 'resume' });
    assert.equal(view.instance.__test.getState().status, 'playing');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('D-pad pointerdown then a re-rendered synthetic click cannot double-fire', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env);
    // A pure click without a preceding pointerdown still starts the game.
    view.click({ act: 'start' }, 1);
    assert.equal(view.instance.__test.getState().status, 'playing');

    // Pause via the centre key on pointerdown, exactly like a real touch.
    const pauseCenter = buttonTarget({ act: 'pause' });
    pauseCenter.classList = { contains: (name) => name === 'is-center' };
    view.pointerDown(10, 10, pauseCenter);
    assert.equal(view.instance.__test.getState().status, 'paused');

    // The re-render swapped the same centre key back to start; the browser's
    // synthetic click now carries the *other* act and must still be swallowed.
    const startCenter = buttonTarget({ act: 'start' });
    startCenter.classList = { contains: (name) => name === 'is-center' };
    view.root.dispatch('click', { target: startCenter, detail: 1, preventDefault() {} });
    assert.equal(
      view.instance.__test.getState().status,
      'paused',
      'the trailing synthetic click must not resume/pause unexpectedly',
    );

    // Keyboard activation (detail === 0) is still honoured.
    view.click({ act: 'resume' }, 0);
    assert.equal(view.instance.__test.getState().status, 'playing');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('pauseInternal abandons an in-flight gesture and destroy() tears down', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env);
    view.pointerDown(100, 100);
    assert.equal(view.instance.__test.getState().status, 'ready');
    view.instance.pause();
    // Without clearing gesture, this tap would resume/start the game.
    view.pointerUp(100, 100);
    assert.equal(view.instance.__test.getState().status, 'ready');

    view.instance.destroy();
    assert.equal(env.container.children.length, 0);
    assert.equal(view.instance.__test.listenerCount(), 0);
    assert.equal(view.scheduler.pendingCount(), 0);
  } finally {
    env.restore();
  }
});

test('keyboard arrows/WASD queue turns, Space/P pause, R restarts, editable targets ignored', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env);
    view.key('ArrowUp');
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.deepEqual(view.instance.__test.getState().queue, ['up']);
    view.key('a');
    assert.deepEqual(view.instance.__test.getState().queue, ['up', 'left']);
    view.key('ArrowDown');
    assert.deepEqual(view.instance.__test.getState().queue, ['up', 'left']);

    view.key(' ');
    assert.equal(view.instance.__test.getState().status, 'paused');
    assert.equal(view.scheduler.pendingCount(), 0);
    view.key(' ');
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.equal(view.scheduler.pendingCount(), 1);
    view.key('p');
    assert.equal(view.instance.__test.getState().status, 'paused');

    const beforeEditable = view.instance.__test.getState();
    view.key('ArrowRight', { target: { tagName: 'INPUT' } });
    view.key('w', { target: { tagName: 'TEXTAREA' } });
    view.key('d', { target: { tagName: 'DIV', isContentEditable: true } });
    view.key('ArrowLeft', { target: { tagName: 'SPAN', getAttribute: () => 'true' } });
    assert.deepEqual(view.instance.__test.getState(), beforeEditable);

    view.key('r');
    assert.equal(view.instance.__test.getState().status, 'ready');
    assert.equal(view.scheduler.pendingCount(), 0);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller runs ticks through the scheduler, maps eat sounds and stops at game over', () => {
  const env = createFakeDomEnv();
  try {
    const state = withSnake(
      [
        [3, 3],
        [2, 3],
        [1, 3],
      ],
      {
        dir: 'right',
        food: foodAt(4, 3, 'normal'),
        score: 0,
        bestScore: 0,
        status: 'paused',
      },
    );
    const view = mountSnake(env, state);
    view.instance.__test.resumeGame();
    assert.equal(view.scheduler.pendingCount(), 1);
    assert.equal(view.scheduler.history.at(-1).tag, 'snake-tick');
    assert.ok(view.scheduler.history.at(-1).delay >= MIN_TICK_MS);

    const task = view.scheduler.runNext();
    assert.equal(task.tag, 'snake-tick');
    assert.equal(view.instance.__test.getState().score, 10);
    assert.ok(view.sounds.includes('sn_eat'));
    assert.equal(view.scheduler.pendingCount(), 1, 'a living run keeps ticking');
    assert.ok(view.instance.__test.pendingUiTimers() >= 1, 'score flash still pending');

    view.instance.unmount();
    assert.equal(view.scheduler.pendingCount(), 0);
    assert.equal(view.instance.__test.pendingUiTimers(), 0);
  } finally {
    env.restore();
  }
});

test('controller stops at a wall and persists the terminal state immediately', () => {
  const env = createFakeDomEnv();
  try {
    const state = withSnake(
      [
        [16, 5],
        [15, 5],
        [14, 5],
      ],
      {
        dir: 'right',
        food: foodAt(2, 2, 'normal'),
        status: 'paused',
      },
    );
    const view = mountSnake(env, state);
    view.instance.__test.resumeGame();
    view.scheduler.runNext();
    const next = view.instance.__test.getState();
    assert.equal(next.status, 'lost');
    assert.ok(view.sounds.includes('sn_gameover'));
    assert.equal(view.scheduler.pendingCount(), 0);
    assert.equal(view.writes.at(-1).immediate, true);
    assert.match(view.instance.__test.getHtml(), /data-overlay="lost"/);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('mode switch confirms mid-run and restarts with the new mode while keeping best score', () => {
  const env = createFakeDomEnv();
  try {
    const saved = createInitialSnakeState({ seed: 55, mode: 'classic', bestScore: 90 });
    const view = mountSnake(env, saved);
    view.key('ArrowUp');
    assert.equal(view.instance.__test.getState().status, 'playing');

    const toastsBeforeArm = view.toasts.length;
    view.click({ mode: 'wrap' });
    assert.equal(view.instance.__test.isModeArmed(), 'wrap');
    assert.equal(view.instance.__test.getState().mode, 'classic');
    assert.equal(view.instance.__test.getState().status, 'playing');
    assert.match(view.instance.__test.getHtml(), /spa-sn-mode-opt is-armed" data-mode="wrap"/);
    assert.match(view.instance.__test.getHtml(), />确认\?</);
    assert.doesNotMatch(view.instance.__test.getHtml(), /spa-sn-armed|再点一次/);
    assert.equal(view.toasts.length, toastsBeforeArm, 'arming a mode switch never toasts');

    view.click({ mode: 'wrap' });
    const next = view.instance.__test.getState();
    assert.equal(next.mode, 'wrap');
    assert.equal(next.status, 'ready');
    assert.equal(next.bestScore, 90);
    assert.equal(view.instance.__test.isModeArmed(), null);
    assert.equal(view.scheduler.pendingCount(), 0);
    assert.match(view.instance.__test.getHtml(), /data-overlay="ready"/);
    assert.equal(view.getStored().mode, 'wrap');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('the segmented boundary switch toggles both ways instantly while ready or ended', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env);
    view.click({ mode: 'wrap' });
    let state = view.instance.__test.getState();
    assert.equal(state.mode, 'wrap');
    assert.equal(state.status, 'ready');
    assert.equal(view.instance.__test.isModeArmed(), null, 'ready taps never arm a confirm');
    assert.match(view.instance.__test.getHtml(), /spa-sn-mode-opt is-active is-on" data-mode="wrap"/);
    assert.match(view.instance.__test.getHtml(), /data-mode="classic"/);
    const writesAfterWrap = view.writes.length;

    view.click({ mode: 'classic' });
    state = view.instance.__test.getState();
    assert.equal(state.mode, 'classic');
    assert.equal(state.status, 'ready');
    assert.equal(view.instance.__test.isModeArmed(), null);
    assert.match(
      view.instance.__test.getHtml(),
      /spa-sn-mode-opt is-active is-soft" data-mode="classic"/,
    );
    assert.match(view.instance.__test.getHtml(), /data-mode="wrap"/);
    assert.ok(view.writes.length > writesAfterWrap, 'the toggle starts a fresh run');
    view.instance.unmount();

    const lost = mountSnake(
      env,
      playingState({ status: 'lost', mode: 'classic', score: 80, bestScore: 80 }),
    );
    lost.click({ mode: 'wrap' });
    const terminal = lost.instance.__test.getState();
    assert.equal(terminal.mode, 'wrap');
    assert.equal(terminal.status, 'ready');
    assert.equal(lost.instance.__test.isModeArmed(), null);
    assert.equal(terminal.bestScore, 80);
    assert.equal(lost.getStored().mode, 'wrap');
    lost.instance.unmount();
  } finally {
    env.restore();
  }
});

test('controller perfect win sounds the win cue and leaves the overlay to speak', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env, fullBoardState());
    assert.equal(view.instance.__test.getState().snake.length, CELL_COUNT - 1);
    view.instance.__test.resumeGame();
    view.scheduler.runNext();
    const won = view.instance.__test.getState();
    assert.equal(won.status, 'won');
    assert.equal(won.snake.length, CELL_COUNT);
    assert.ok(view.sounds.includes('sn_win'));
    assert.match(view.instance.__test.getHtml(), /data-overlay="won"/);
    assert.deepEqual(view.toasts, [], 'the victory overlay replaces the redundant win toast');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('D-pad fold toggles the compact layout and persists the preference', () => {
  const env = createFakeDomEnv();
  try {
    const view = mountSnake(env);
    assert.match(view.instance.__test.getHtml(), /data-dir="up"/);
    view.click({ act: 'toggle-dpad' });
    assert.equal(view.instance.__test.getState().dpadCollapsed, true);
    assert.match(view.instance.__test.getHtml(), /spa-sn-dpad-wrap is-collapsed/);
    assert.doesNotMatch(view.instance.__test.getHtml(), /data-dir="up"/);
    assert.equal(view.getStored().dpadCollapsed, true);
    view.click({ act: 'toggle-dpad' });
    assert.equal(view.instance.__test.getState().dpadCollapsed, false);
    assert.match(view.instance.__test.getHtml(), /data-dir="up"/);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('restart via overlay button resets a lost run and keeps the best score', () => {
  const env = createFakeDomEnv();
  try {
    const saved = playingState({ status: 'lost', score: 120, bestScore: 500, moves: 20 });
    const view = mountSnake(env, saved);
    view.click({ act: 'restart' });
    const next = view.instance.__test.getState();
    assert.equal(next.status, 'ready');
    assert.equal(next.score, 0);
    assert.equal(next.bestScore, 500);
    assert.equal(view.scheduler.pendingCount(), 0);
    assert.match(view.instance.__test.getHtml(), /data-overlay="ready"/);
    view.instance.unmount();
  } finally {
    env.restore();
  }
});

test('unmount clears the tick, mode-confirm and score-flash timers and removes listeners', () => {
  const env = createFakeDomEnv();
  try {
    const state = withSnake(
      [
        [3, 3],
        [2, 3],
        [1, 3],
      ],
      {
        dir: 'right',
        food: foodAt(4, 3, 'normal'),
        status: 'paused',
        bestScore: 10,
      },
    );
    const view = mountSnake(env, state);
    view.instance.__test.resumeGame();
    view.scheduler.runNext(); // eat -> score flash timer
    assert.equal(view.scheduler.pendingCount(), 1);
    assert.ok(view.instance.__test.pendingUiTimers() >= 1);

    view.click({ mode: 'wrap' }); // arm a mode-confirm timer while playing
    assert.equal(view.instance.__test.isModeArmed(), 'wrap');
    assert.ok(view.instance.__test.pendingUiTimers() >= 2);

    view.instance.unmount();
    assert.equal(view.scheduler.pendingCount(), 0);
    assert.equal(view.instance.__test.pendingUiTimers(), 0);
    assert.equal(env.document.listenerCount('keydown'), 0);
    assert.equal(view.root.listenerCount(), 0);
    assert.equal(env.container.children.length, 0);
  } finally {
    env.restore();
  }
});

test('drawer-open and hidden-backdrop guards suppress keyboard input', () => {
  const openEnv = createFakeDomEnv({ drawerOpen: true });
  try {
    const view = mountSnake(openEnv);
    view.key('ArrowUp');
    assert.equal(view.instance.__test.getState().status, 'ready');
    view.instance.unmount();
  } finally {
    openEnv.restore();
  }
});

/* ------------------------------------------------------------------ *
 * Purity & API edge coverage
 * ------------------------------------------------------------------ */

test('validity helpers cover directions, modes and opposites', () => {
  for (const dir of DIRECTIONS) {
    assert.equal(isDirection(dir), true);
    assert.equal(isDirection(OPPOSITE_DIRECTION[dir]), true);
    assert.equal(isOppositeDirection(dir, OPPOSITE_DIRECTION[dir]), true);
    assert.equal(isOppositeDirection(dir, dir), false);
  }
  assert.equal(isDirection(''), false);
  assert.equal(isBoardMode('classic'), true);
  assert.equal(isBoardMode('wrap'), true);
  assert.equal(isBoardMode('portal'), false);
});

test('spawned food is always inside the board across many seeds', () => {
  for (let seed = 0; seed < 40; seed += 1) {
    const state = createInitialSnakeState({ seed });
    assert.equal(isValidSnakeState(state), true);
    assert.ok(state.food.x >= 0 && state.food.x < BOARD_SIZE);
    assert.ok(state.food.y >= 0 && state.food.y < BOARD_SIZE);
    assert.equal(snakeKeys(state).has(positionKey(state.food)), false);
  }
});

test('v0.13.8.2 score gain badge does not re-mount HUD on normal movement ticks and is not clipped', () => {
  const css = fs.readFileSync(new URL('../games/snake/styles/snake.css', import.meta.url), 'utf8');
  assert.match(css, /\.spa-sn-hud\s*\{[^}]*overflow:\s*visible/, 'HUD must not clip floating score gain badge');
  assert.match(css, /\.spa-sn-gain\s*\{[^}]*left:\s*calc\(100%\s*\+\s*3px\)/, 'score gain badge sits cleanly beside score digits');

  const env = createLiteDom();
  const scheduled = [];
  const scheduler = {
    schedule(fn, delay) {
      const id = scheduled.length + 1;
      scheduled.push({ id, fn, delay, cancelled: false });
      return id;
    },
    cancel(id) {
      const hit = scheduled.find((item) => item.id === id);
      if (hit) hit.cancelled = true;
    },
  };
  let saved = playingState({
    snake: [{ x: 8, y: 8 }, { x: 7, y: 8 }, { x: 6, y: 8 }],
    dir: 'right',
    food: foodAt(9, 8, 'normal'),
    bonusCountdown: 1, rngState: 10, // next bonus spawns at (11,8)
  });
  // Mount as paused, resume, then step into food and move one extra step while flash is active
  saved.status = 'paused';
  try {
    const inst = snakeGame.mount({
      container: env.container,
      storage: {
        getGameData: () => clone(saved),
        setGameData: (_id, next) => { saved = clone(next); },
      },
      scheduler,
      sound: { play() {} },
      toast() {},
      setHeaderTitle() {},
    });
    inst.__test.resumeGame();
    // Tick 1: eats food at (9,8) -> triggers +10 flash
    scheduled.filter((s) => !s.cancelled).at(-1).fn();
    const hudAfterEat = env.container.querySelector('.spa-sn-hud');
    assert.ok(hudAfterEat, 'HUD element exists after eating');
    assert.match(hudAfterEat.innerHTML, /spa-sn-gain is-normal/);
    // Tick 2: normal movement step while scoreFlash is still active must NOT replace HUD node
    scheduled.filter((s) => !s.cancelled).at(-1).fn();
    const hudAfterMove = env.container.querySelector('.spa-sn-hud');
    assert.strictEqual(hudAfterMove, hudAfterEat, 'normal tick must keep the exact same HUD DOM node so +10 animation does not restart');
    scheduled.filter((s) => !s.cancelled).at(-1).fn();
    const hudAfterBonus = env.container.querySelector('.spa-sn-hud');
    assert.match(hudAfterBonus.innerHTML, /data-role="score">60<span class="spa-sn-gain is-bonus"[^>]*>\+50/);
    assert.match(hudAfterBonus.innerHTML, /data-role="best">60</);
    assert.doesNotMatch(hudAfterBonus.innerHTML, /is-normal/);
    inst.unmount();
  } finally {
    env.restore();
  }
});

test('v0.13.18.92 audit fixes: null food rejected unless won, two-finger tap ignores secondary pointer, and mid-run restart requires two taps', () => {
  // 1. Playing state with null food must be rejected
  const noFood = playingState({ mode: 'wrap', food: null });
  assert.equal(isValidSnakeState(noFood), false, 'non-won save with null food must be rejected');

  // 2. Two stationary fingers at different coordinates must NOT synthesize a swipe turn
  const env = createFakeDomEnv();
  try {
    const start = playingState({ moves: 5, score: 10, bestScore: 10, dir: 'right', status: 'paused' });
    const view = mountSnake(env, start);
    view.instance.__test.resumeGame();
    view.root.dispatch('pointerdown', { pointerId: 1, clientX: 100, clientY: 200, target: view.root, preventDefault() {} });
    view.root.dispatch('pointerdown', { pointerId: 2, clientX: 100, clientY: 80, target: view.root, preventDefault() {} });
    view.root.dispatch('pointerup', { pointerId: 2, clientX: 100, clientY: 80, target: view.root, preventDefault() {} });
    view.root.dispatch('pointerup', { pointerId: 1, clientX: 100, clientY: 200, target: view.root, preventDefault() {} });
    assert.deepEqual(view.instance.__test.getState().queue, [], 'second finger must not create a phantom swipe turn');

    // 3. Toolbar restart while playing with moves > 0 requires two taps
    view.click({ act: 'restart' });
    assert.equal(view.instance.__test.getState().status, 'playing', 'first tap on restart only arms confirmation');
    assert.match(view.root.innerHTML, /确认\?/);
    view.click({ act: 'restart' });
    assert.equal(view.instance.__test.getState().status, 'ready', 'second tap confirms restart');
    view.instance.unmount();
  } finally {
    env.restore();
  }
});
