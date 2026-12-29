/**
 * Dedicated Module Web Worker hosting vendored MIT dealbreaker Rust/WASM solver
 * for Spider Solitaire (1/2/4 suits). Runs fair determinized Monte Carlo hints
 * off the main thread without peeking at face-down cards.
 */

const query = new URL(import.meta.url).search;
let enginePromise = null;
const solverCache = new Map();

async function ensureSolver(presetId, wasmUrl) {
  if (!enginePromise) {
    enginePromise = import(
      new URL(`../../vendor/dealbreaker-engine.mjs${query}`, import.meta.url).href
    ).catch((err) => {
      enginePromise = null;
      throw err;
    });
  }
  const mod = await enginePromise;
  const resolvedWasm = wasmUrl || new URL(`../../vendor/dealbreaker_bg.wasm${query}`, import.meta.url).href;
  await mod.init(resolvedWasm);
  if (!solverCache.has(presetId)) {
    solverCache.set(presetId, mod.Solver.fromPreset(presetId));
  }
  return solverCache.get(presetId);
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  const { id, type, presetId, stateData, options, wasmUrl } = msg;
  try {
    const solver = await ensureSolver(presetId || 'spider-1suit', wasmUrl);
    if (type === 'warmup') {
      self.postMessage({ id, ok: true, result: { ready: true } });
      return;
    }
    if (type === 'hints') {
      const result = solver.hints(stateData, options || {
        samples: 4,
        max_candidates: 3,
        solve: { timeout_ms: 140, max_states: 16000 },
      });
      self.postMessage({ id, ok: true, result });
      return;
    }
    self.postMessage({ id, ok: false, error: 'unknown_type' });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
