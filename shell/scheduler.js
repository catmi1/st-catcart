/**
 * Epoch-based cancellable scheduler.
 * Prevents stale timers from firing after pause/resume or hot-reload.
 */

export function createScheduler({ now = () => Date.now(), setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout } = {}) {
  let epoch = 0;
  let paused = false;
  let nextId = 1;
  /** @type {Map<number, { id: number, epoch: number, fn: Function, remainingMs: number, startedAt: number | null, handle: any, tag: string }>} */
  const tasks = new Map();

  function armTask(task) {
    if (paused || task.handle !== null) return;
    task.startedAt = now();
    const wait = Math.max(0, Math.round(task.remainingMs));
    task.handle = setTimeoutFn(() => {
      task.handle = null;
      if (paused || task.epoch !== epoch || !tasks.has(task.id)) return;
      tasks.delete(task.id);
      task.fn();
    }, wait);
  }

  function schedule(fn, delayMs = 0, tag = 'timer') {
    if (typeof fn !== 'function') {
      throw new TypeError('Scheduler.schedule requires a callback function');
    }
    const id = nextId++;
    const task = {
      id,
      epoch,
      fn,
      remainingMs: Math.max(0, Number(delayMs) || 0),
      startedAt: null,
      handle: null,
      tag,
    };
    tasks.set(id, task);
    if (!paused) {
      armTask(task);
    }
    return id;
  }

  function cancel(id) {
    const task = tasks.get(id);
    if (!task) return false;
    if (task.handle !== null) {
      clearTimeoutFn(task.handle);
      task.handle = null;
    }
    tasks.delete(id);
    return true;
  }

  function cancelAll() {
    epoch += 1;
    for (const task of tasks.values()) {
      if (task.handle !== null) {
        clearTimeoutFn(task.handle);
        task.handle = null;
      }
    }
    tasks.clear();
  }

  function pause() {
    if (paused) return;
    paused = true;
    const t = now();
    for (const task of tasks.values()) {
      if (task.handle !== null) {
        clearTimeoutFn(task.handle);
        task.handle = null;
      }
      if (task.startedAt !== null) {
        const elapsed = Math.max(0, t - task.startedAt);
        task.remainingMs = Math.max(0, task.remainingMs - elapsed);
        task.startedAt = null;
      }
    }
  }

  function resume() {
    if (!paused) return;
    paused = false;
    for (const task of [...tasks.values()]) {
      if (task.epoch === epoch && tasks.has(task.id)) {
        armTask(task);
      }
    }
  }

  function getRemainingMs(id) {
    const task = tasks.get(id);
    if (!task) return 0;
    if (paused || task.startedAt === null) {
      return Math.max(0, Math.round(task.remainingMs));
    }
    return Math.max(0, Math.round(task.remainingMs - Math.max(0, now() - task.startedAt)));
  }

  function isPaused() {
    return paused;
  }

  function pendingCount() {
    return tasks.size;
  }

  function getEpoch() {
    return epoch;
  }

  return {
    schedule,
    cancel,
    cancelAll,
    pause,
    resume,
    getRemainingMs,
    isPaused,
    pendingCount,
    getEpoch,
  };
}
