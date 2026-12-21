/**
 * Dedicated Web Worker hosting vendored MIT GNU Go 3.8 (`vendor/gnugo.js`).
 * Lazy-loaded ONLY when the user opens the Go cartridge — zero lobby overhead
 * and zero main-thread UI freeze while GNU Go thinks.
 */

let moduleReady = null;

function ensureGnugoLoaded(gnugoUrl) {
  if (moduleReady) return moduleReady;
  moduleReady = new Promise((resolve, reject) => {
    try {
      self.Module = {
        print() {},
        printErr() {},
        onRuntimeInitialized() {
          resolve(self.Module);
        },
        onAbort(err) {
          reject(new Error(`gnugo abort: ${err}`));
        },
      };
      self.importScripts(gnugoUrl);
    } catch (err) {
      moduleReady = null;
      reject(err);
    }
  });
  return moduleReady;
}

function runGenMove(M, payload) {
  const { size, komi = 7, moves = [], seed = 1337 } = payload;
  // GNU Go wrapper's _moveTo alternates Black -> White strictly without pass support.
  // If history contains any pass, signal fallback so main thread uses tactical solver.
  for (const m of moves) {
    if (m.pass) return { fallback: true, reason: 'has_pass' };
  }

  M._initializeGoGame(size, Math.round(komi), 0, seed >>> 0);
  try {
    for (const m of moves) {
      const rc = M._moveTo(m.row, m.col);
      if (rc !== 0) {
        return { fallback: true, reason: `sync_failed_${rc}` };
      }
    }
    M._genNextStep();
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (M._isLastMove(r, c)) {
          return { row: r, col: c, pass: false, engine: 'gnugo' };
        }
      }
    }
    return { row: -1, col: -1, pass: true, engine: 'gnugo' };
  } finally {
    try {
      M._finalizeGoGame();
    } catch (_) {}
  }
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  const { id, type, gnugoUrl, payload } = msg;
  try {
    if (type === 'warmup') {
      await ensureGnugoLoaded(gnugoUrl);
      self.postMessage({ id, ok: true, result: { ready: true } });
      return;
    }
    if (type === 'genmove') {
      const M = await ensureGnugoLoaded(gnugoUrl);
      const result = runGenMove(M, payload);
      self.postMessage({ id, ok: true, result });
      return;
    }
    self.postMessage({ id, ok: false, error: 'unknown_type' });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
