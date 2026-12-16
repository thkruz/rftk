import { DspWorkerClient } from '../../packages/dsp/src/transport/client.js';
import type { PipelineInit, TransportMode, WasmVariantId, WorkerLike } from '../../packages/dsp/src/transport/protocol.js';

interface Manifest {
  artifacts: Record<WasmVariantId, { file: string; sha256: string; bytes: number }>;
}
const get = async (u: string) => (await fetch(u)).arrayBuffer();

async function loadWasm(variant: WasmVariantId) {
  const m = (await (await fetch('manifest.json')).json()) as Manifest;
  const a = m.artifacts[variant];
  return { bytes: new Uint8Array(await get(a.file)), sha256: a.sha256 };
}

function conformanceInWorker(variant: WasmVariantId) {
  return (async () => {
    const { bytes, sha256 } = await loadWasm(variant);
    const fixture = await (await fetch('phase1-cases.json')).text();
    const w = new Worker('conf-worker.js', { type: 'module' });
    const msg = await new Promise<Record<string, unknown>>((res, rej) => {
      w.onmessage = (e) => res(e.data);
      w.onerror = (e) => rej(new Error(`worker error: ${e.message}`));
      const copy = bytes.slice().buffer;
      w.postMessage({ variant, wasm: copy, sha256, fixture }, [copy]);
    });
    w.terminate();
    return { ...msg, sha256 };
  })();
}

// ---- transport scenarios ------------------------------------------------------------------------------------------------
const FFT = 256;
const SAMPLES = 1024;
const pipeline: PipelineInit = {
  format: 'cs8',
  sampleRateHz: 48000,
  mixHz: 0,
  taps: [1],
  decimation: 1,
  fftSize: FFT,
  window: 'hann',
  averages: 2,
  maxFrameBytes: SAMPLES * 2,
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** cs8 tone at fs/8 (bin FFT/8), continuous phase across frames. */
function toneFrame(index: number): Uint8Array {
  const out = new Uint8Array(SAMPLES * 2);
  for (let n = 0; n < SAMPLES; n++) {
    const k = index * SAMPLES + n;
    const ph = (2 * Math.PI * k) / 8;
    out[2 * n] = Math.round(100 * Math.cos(ph)) & 0xff;
    out[2 * n + 1] = Math.round(100 * Math.sin(ph)) & 0xff;
  }
  return out;
}

async function makeClient(
  mode: TransportMode,
  variant: WasmVariantId,
  extra: {
    slots?: number;
    debug?: { delayMs?: number; skipOutputEvery?: number; crashAfterFrames?: number };
    ringStartSeq?: number;
    wasm?: Uint8Array;
  } = {},
) {
  const { bytes, sha256 } = await loadWasm(variant);
  return new DspWorkerClient({
    mode,
    variant,
    wasmBytes: extra.wasm ?? bytes,
    ...(extra.wasm ? {} : { expectedSha256: sha256 }),
    pipeline,
    createWorker: () => new Worker('worker.js', { type: 'module' }) as unknown as WorkerLike,
    ...(extra.slots ? { slots: extra.slots } : {}),
    ...(extra.debug ? { debug: extra.debug } : {}),
    ...(extra.ringStartSeq !== undefined ? { ringStartSeq: extra.ringStartSeq } : {}),
  });
}

type Scenario = (mode: TransportMode, variant: WasmVariantId, t: T) => Promise<void>;
interface T {
  check(name: string, pass: boolean, detail?: unknown): void;
}

const scenarios: Record<string, Scenario> = {
  async 'steady stream: nothing lost, spectrum correct'(mode, variant, t) {
    const c = await makeClient(mode, variant, { slots: 8 });
    const info = await c.start();
    t.check('ready reports the requested variant and simd flag', info.variant === variant && info.simd === (variant === 'wasm-simd'), info);
    const win = c.beginMeasurement();
    // A pausable (file-like) source: waits for a free slot or buffer, so no machine load can make it lose a frame.
    for (let i = 0; i < 40; i++) {
      if (!(await c.pushWait(toneFrame(i), BigInt(i * SAMPLES)))) throw new Error('pushWait refused a frame');
      if (i % 4 === 3) await sleep(10);
    }
    await c.stop();
    const r = c.endMeasurement(win);
    const s = c.stats();
    t.check('every frame processed', s.processedFrames === 40 && s.inputLostFrames === 0 && s.accepted === 40, s);
    t.check('outputs: 40 frames x 1024 / 256 FFTs / 2 averages', s.outputsReceived === 80, s.outputsReceived);
    t.check('no output gaps', s.outputGaps === 0, s);
    const f = r.frames[0]!;
    let pk = 0;
    f.dbfs.forEach((v, i) => {
      if (v > f.dbfs[pk]!) pk = i;
    });
    t.check('tone peaks at bin 32', pk === FFT / 8, pk);
    t.check('measurement valid', r.valid, r);
  },

  async 'overflow: slow worker, burst larger than the queue'(mode, variant, t) {
    const c = await makeClient(mode, variant, { slots: 4, debug: { delayMs: 30 } });
    await c.start();
    const win = c.beginMeasurement();
    const N = 40;
    let accepted = 0;
    for (let i = 0; i < N; i++) if (c.push(toneFrame(i), BigInt(i * SAMPLES))) accepted++;
    await c.stop(15000);
    const r = c.endMeasurement(win);
    const s = c.stats();
    t.check('some frames were refused', s.inputLostFrames > 0 && accepted < N, { accepted, s });
    t.check('accepted + lost == pushed, exactly', s.accepted + s.inputLostFrames === N && accepted === s.accepted, s);
    t.check('processed == accepted (nothing counted twice or dropped silently)', s.processedFrames === s.accepted, s);
    t.check(
      'lost samples == lost frames x 1024',
      s.inputLostSamples === BigInt(s.inputLostFrames * SAMPLES),
      s.inputLostSamples.toString(),
    );
    t.check(
      'display drops are separate: not part of the input loss count',
      s.displayDropped >= 0 && s.inputLostFrames === N - s.processedFrames,
      s,
    );
    t.check('measurement invalidated by input loss', !r.valid && r.reasons.includes('input-loss'), r.reasons);
  },

  async 'slow display consumer: display drops, no input loss, measurement stays valid'(mode, variant, t) {
    const c = await makeClient(mode, variant, { slots: 8 });
    await c.start();
    const win = c.beginMeasurement();
    let read = 0;
    const reader = setInterval(() => {
      if (c.display.take()) read++;
    }, 120);
    for (let i = 0; i < 60; i++) {
      if (!(await c.pushWait(toneFrame(i), BigInt(i * SAMPLES)))) throw new Error('pushWait refused a frame');
      await sleep(8);
    }
    await c.stop();
    clearInterval(reader);
    const r = c.endMeasurement(win);
    const s = c.stats();
    t.check('display dropped frames', s.displayDropped > 0, s);
    t.check(
      'display delivered + dropped + still pending == outputs',
      c.display.delivered + s.displayDropped + (c.display.take() ? 1 : 0) === s.outputsReceived,
      { delivered: c.display.delivered, s },
    );
    t.check('input loss is zero', s.inputLostFrames === 0 && s.inputLostSamples === 0n, s);
    t.check('measurement valid despite display drops', r.valid && r.frames.length === s.outputsReceived, {
      valid: r.valid,
      n: r.frames.length,
    });
    void read;
  },

  async 'slot wrap: 200 frames through 4 slots, counters near 2^32'(mode, variant, t) {
    const c = await makeClient(mode, variant, { slots: 4, ringStartSeq: -20 });
    await c.start();
    for (let i = 0; i < 200; i++) {
      if (!(await c.pushWait(toneFrame(i), BigInt(i * SAMPLES)))) throw new Error('pushWait refused a frame');
      await sleep(3);
    }
    await c.stop();
    const s = c.stats();
    t.check('all 200 processed in order, none lost', s.processedFrames === 200 && s.inputLostFrames === 0, s);
    t.check('no output gaps (stream stayed contiguous)', s.outputGaps === 0, s);
  },

  async 'abort while the worker is waiting for data'(mode, variant, t) {
    const c = await makeClient(mode, variant, { slots: 4 });
    await c.start();
    for (let i = 0; i < 3; i++) c.push(toneFrame(i), BigInt(i * SAMPLES));
    await sleep(300);
    const t0 = performance.now();
    const reason = await c.abort(3000);
    const ms = performance.now() - t0;
    t.check('worker reported its stop (did not need terminating)', reason === 'abort' || reason === 'stop', reason);
    t.check('stopped promptly (well inside the 100 ms wait slice x 10)', ms < 1000, ms);
    t.check('3 frames processed, none lost', c.stats().processedFrames === 3 && c.stats().inputLostFrames === 0, c.stats());
    let threw = false;
    try {
      c.push(toneFrame(0), 0n);
    } catch {
      threw = true;
    }
    t.check('push after abort throws instead of queueing', threw);
  },

  async 'restart: in-flight frames counted once, open measurement invalidated'(mode, variant, t) {
    const c = await makeClient(mode, variant, { slots: 8, debug: { delayMs: 40 } });
    await c.start();
    const win = c.beginMeasurement();
    for (let i = 0; i < 6; i++) c.push(toneFrame(i), BigInt(i * SAMPLES));
    await sleep(150);
    await c.restart();
    const mid = c.stats();
    for (let i = 6; i < 12; i++) c.push(toneFrame(i), BigInt(i * SAMPLES));
    await c.stop(10000);
    const r = c.endMeasurement(win);
    const s = c.stats();
    t.check('two generations', s.generations === 2 && s.generation === 2, s);
    t.check('pushed == processed + lost across the restart', s.pushed === 12 && s.processedFrames + s.inputLostFrames === 12, { s, mid });
    t.check(
      'frames stranded by the restart were counted, once, as input loss',
      s.strandedFrames > 0 && s.strandedFrames === s.inputLostFrames,
      s,
    );
    t.check('open measurement invalid with worker-restart', !r.valid && r.reasons.includes('worker-restart'), r.reasons);
    const win2 = c.beginMeasurement();
    t.check('a measurement opened after the restart starts clean', c.endMeasurement(win2).valid);
  },

  async 'worker crash mid-stream, then restart'(mode, variant, t) {
    const c = await makeClient(mode, variant, { slots: 16, debug: { crashAfterFrames: 4 } });
    await c.start();
    const win = c.beginMeasurement();
    for (let i = 0; i < 10; i++) {
      c.push(toneFrame(i), BigInt(i * SAMPLES));
      await sleep(10);
    }
    await sleep(200);
    t.check('crash surfaced as a worker error', !!c.workerError, c.workerError);
    await c.restart();
    for (let i = 10; i < 14; i++) c.push(toneFrame(i), BigInt(i * SAMPLES));
    await c.stop(5000);
    const r = c.endMeasurement(win);
    const s = c.stats();
    t.check('accounting exact: pushed == processed + lost', s.pushed === 14 && s.processedFrames + s.inputLostFrames === 14, s);
    t.check('measurement invalid', !r.valid, r.reasons);
  },

  async 'missing output invalidates the measurement'(mode, variant, t) {
    const c = await makeClient(mode, variant, { slots: 8, debug: { skipOutputEvery: 5 } });
    await c.start();
    const win = c.beginMeasurement();
    for (let i = 0; i < 20; i++) {
      c.push(toneFrame(i), BigInt(i * SAMPLES));
      await sleep(6);
    }
    await c.stop();
    const r = c.endMeasurement(win);
    const s = c.stats();
    t.check('gaps seen from output sequence numbers', s.outputGaps > 0 && r.missingOutputs > 0, {
      gaps: s.outputGaps,
      missing: r.missingOutputs,
    });
    t.check(
      'measurement invalid because of output-gap, not input loss',
      !r.valid && r.reasons.includes('output-gap') && !r.reasons.includes('input-loss'),
      r.reasons,
    );
    t.check('input loss stays zero', s.inputLostFrames === 0, s);
  },

  async 'a forced backend that cannot load throws'(mode, variant, t) {
    const { bytes } = await loadWasm(variant);
    const bad = bytes.slice(0, 200);
    const c = await makeClient(mode, variant, { wasm: bad });
    let err: Error | null = null;
    try {
      await c.start();
    } catch (e) {
      err = e as Error;
    }
    t.check(
      'start rejects with a DspError and nothing falls back',
      !!err && /BackendUnavailable|BackendIncompatible/.test(String(err.message)),
      String(err?.message),
    );
  },
};

async function runTransport(mode: TransportMode, variant: WasmVariantId) {
  const out: { scenario: string; name: string; pass: boolean; detail: string }[] = [];
  for (const [scenario, fn] of Object.entries(scenarios)) {
    const t: T = {
      check: (name, pass, detail) =>
        out.push({
          scenario,
          name,
          pass,
          detail: detail === undefined ? '' : JSON.stringify(detail, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v)).slice(0, 400),
        }),
    };
    try {
      await fn(mode, variant, t);
    } catch (e) {
      out.push({ scenario, name: 'scenario threw', pass: false, detail: String((e as Error).stack ?? e).slice(0, 400) });
    }
  }
  return out;
}

async function sabInNonIsolatedPage() {
  try {
    await makeClient('sab', 'wasm');
    return { threw: false, message: '' };
  } catch (e) {
    return { threw: true, message: String((e as Error).message) };
  }
}

(window as unknown as { rftk: unknown }).rftk = {
  env: () => ({
    crossOriginIsolated: self.crossOriginIsolated,
    sab: typeof SharedArrayBuffer !== 'undefined',
    userAgent: navigator.userAgent,
  }),
  conformanceInWorker,
  runTransport,
  sabInNonIsolatedPage,
};
