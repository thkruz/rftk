import { runConformance, WasmBackend, type WasmVariant } from '@rftk/dsp-wasm';

// Runs the shared fixture inside a dedicated Worker, through the WASM module that was fetched by the page.
self.onmessage = async (ev: MessageEvent<{ variant: WasmVariant; wasm: ArrayBuffer; sha256: string; fixture: string }>) => {
  try {
    const { variant, wasm, sha256, fixture } = ev.data;
    const be = await WasmBackend.load(variant, new Uint8Array(wasm), { expectedSha256: sha256 });
    const t0 = performance.now();
    const result = runConformance(be, JSON.parse(fixture));
    (self as unknown as Worker).postMessage({
      ok: true,
      result,
      ms: performance.now() - t0,
      env: {
        crossOriginIsolated: self.crossOriginIsolated,
        userAgent: navigator.userAgent,
        inWorker: typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope,
      },
    });
  } catch (e) {
    (self as unknown as Worker).postMessage({ ok: false, code: (e as { code?: string }).code, message: String((e as Error).message ?? e) });
  }
};
