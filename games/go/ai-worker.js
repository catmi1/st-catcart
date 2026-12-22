/**
 * Dedicated Module Web Worker hosting vendored MIT KataGo neural-net + MCTS
 * (`vendor/katago-engine.mjs` + `vendor/katago-b6c96.bin.gz`).
 * Single-threaded WASM SIMD — zero SharedArrayBuffer / COOP / COEP required,
 * zero UI jank while KataGo analyzes or plays.
 */

const query = new URL(import.meta.url).search;
let enginePromise = null;

function loadEngine() {
  if (!enginePromise) {
    enginePromise = import(
      new URL(`../../vendor/katago-engine.mjs${query}`, import.meta.url).href
    ).catch((err) => {
      enginePromise = null;
      throw err;
    });
  }
  return enginePromise;
}

function buildAssetUrls(msg) {
  const modelUrl = msg?.modelUrl || new URL(`../../vendor/katago-b6c96.bin.gz${query}`, import.meta.url).href;
  const wasmUrl = msg?.wasmUrl || new URL(`../../vendor/tfjs-backend-wasm.wasm${query}`, import.meta.url).href;
  const wasmSimdUrl = msg?.wasmSimdUrl || new URL(`../../vendor/tfjs-backend-wasm-simd.wasm${query}`, import.meta.url).href;
  return {
    modelUrl,
    wasmPaths: {
      'tfjs-backend-wasm.wasm': wasmUrl,
      'tfjs-backend-wasm-simd.wasm': wasmSimdUrl,
      'tfjs-backend-wasm-threaded-simd.wasm': wasmSimdUrl,
    },
  };
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  const { id, type, payload } = msg;
  try {
    const engine = await loadEngine();
    const assets = buildAssetUrls(msg);
    if (type === 'warmup') {
      const info = await engine.initKataGo(assets);
      self.postMessage({ id, ok: true, result: { ready: true, ...info } });
      return;
    }
    if (type === 'analyze' || type === 'genmove') {
      await engine.initKataGo(assets);
      const analysis = await engine.analyzeGoPosition(payload);
      const top = analysis.moves?.[0] || null;
      self.postMessage({
        id,
        ok: true,
        result: {
          ...analysis,
          row: top && !top.pass ? top.row : -1,
          col: top && !top.pass ? top.col : -1,
          pass: !top || Boolean(top.pass),
          engine: 'katago',
        },
      });
      return;
    }
    self.postMessage({ id, ok: false, error: 'unknown_type' });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
