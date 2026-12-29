/**
 * Dedicated Module Web Worker hosting vendored MIT dealbreaker Rust/WASM solver
 * for FreeCell (`vendor/dealbreaker-engine.mjs` + `vendor/dealbreaker_bg.wasm`).
 * Runs off the main thread so full-game solving never blocks touch/UI frames.
 */

const query = new URL(import.meta.url).search;
let enginePromise = null;
let solverInstance = null;

async function ensureSolver(wasmUrl) {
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
  if (!solverInstance) {
    solverInstance = mod.Solver.fromPreset('freecell');
  }
  return solverInstance;
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  const { id, type, stateData, options, wasmUrl } = msg;
  try {
    const solver = await ensureSolver(wasmUrl);
    if (type === 'warmup') {
      self.postMessage({ id, ok: true, result: { ready: true } });
      return;
    }
    if (type === 'solve') {
      const result = solver.solve(stateData, options || { timeout_ms: 450, max_states: 100000 });
      self.postMessage({ id, ok: true, result });
      return;
    }
    self.postMessage({ id, ok: false, error: 'unknown_type' });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
