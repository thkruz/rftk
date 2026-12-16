// Dedicated worker for every measurement that must not run on the main thread. Runs unchanged in Node (worker_threads) and in a
// browser Web Worker (module worker). Roles: producer, consumer (paced streaming), kernels, overhead.
import { iqU8ToF32 } from './kernels.ts';
import { blockFor, instantiateRaw, KERNELS, makeWasmImpl, SCENARIOS, tsImpl, type Fixtures, type Impl } from './impl.ts';

type Msg = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let post: (m: Msg) => void;
let onMsg: (cb: (m: Msg) => void) => void;
if (typeof (globalThis as any).WorkerGlobalScope !== 'undefined') {
  post = (m) => (globalThis as any).postMessage(m);
  onMsg = (cb) => { (globalThis as any).onmessage = (e: MessageEvent) => cb(e.data); };
} else {
  const { parentPort } = await import('node:worker_threads');
  post = (m) => parentPort!.postMessage(m);
  onMsg = (cb) => { parentPort!.on('message', cb); };
}

const now = () => performance.now();
const epoch = () => performance.timeOrigin + performance.now();
const pct = (s: Float64Array, p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))] as number;
const lat = (v: Float64Array) => {
  const s = v.slice().sort();
  let sum = 0;
  for (const x of v) sum += x;
  return { p50: pct(s, 0.5), p90: pct(s, 0.9), p99: pct(s, 0.99), p999: pct(s, 0.999), max: s[s.length - 1] as number, mean: sum / v.length };
};
const jsHeap = () => ((performance as any).memory?.usedJSHeapSize as number | undefined) ?? (typeof process !== 'undefined' ? process.memoryUsage().heapUsed : undefined);
const abBytes = () => (typeof process !== 'undefined' ? process.memoryUsage().arrayBuffers : undefined);

async function makeImpl(m: Msg): Promise<Impl & { ex?: any }> {
  if (m.impl === 'ts') return tsImpl;
  return makeWasmImpl(m.impl, await instantiateRaw(m.wasm));
}
const fixturesFrom = (m: Msg): Fixtures => ({ u8: new Uint8Array(m.fx.u8), i8: new Int8Array(m.fx.i8), f32: new Float32Array(m.fx.f32) });
const sleepArr = new Int32Array(new SharedArrayBuffer(4));
const waitUntil = (target: number) => {
  for (;;) {
    const rem = target - now();
    if (rem <= 0) return;
    if (rem > 20) Atomics.wait(sleepArr, 0, 0, rem - 18);
  }
};

async function producer(m: Msg) {
  const { slotsSab, ctlSab, arrSab, rate, block, queue, seconds } = m;
  const bytes = 2 * block;
  const slots = new Uint8Array(slotsSab);
  const ctl = new Int32Array(ctlSab);
  const arr = new Float64Array(arrSab);
  const data = new Uint8Array(m.data); // one block of fixture bytes
  const T = block / (rate * 1e3); // ms
  let arrived = 0;
  let dropped = 0;
  const t0 = now();
  for (let k = 0; ; k++) {
    const deadline = t0 + (k + 1) * T;
    if (deadline - t0 > seconds * 1000 + T) break;
    waitUntil(deadline);
    arrived++;
    const head = Atomics.load(ctl, 0);
    if (head - Atomics.load(ctl, 1) >= queue) { dropped++; continue; }
    const s = head % queue;
    slots.set(data, s * bytes);
    arr[s] = epoch();
    Atomics.store(ctl, 0, head + 1);
    Atomics.notify(ctl, 0);
  }
  Atomics.store(ctl, 3, arrived);
  Atomics.store(ctl, 4, dropped);
  Atomics.store(ctl, 2, 1);
  Atomics.notify(ctl, 0);
  post({ done: 'producer', arrived, dropped });
}

async function consumer(m: Msg) {
  const { slotsSab, ctlSab, arrSab, rate, block, queue, scenario } = m;
  const bytes = 2 * block;
  const impl = await makeImpl(m);
  const sc = SCENARIOS[scenario] as (typeof SCENARIOS)[string];
  const pipe = impl.pipeline(sc, rate, block);
  const views = Array.from({ length: queue }, (_, i) => new Uint8Array(slotsSab, i * bytes, bytes));
  const warm = new Uint8Array(m.data);
  for (let i = 0; i < 6; i++) pipe.process(warm); // JIT warm-up before the first deadline
  const ctl = new Int32Array(ctlSab);
  const arr = new Float64Array(arrSab);
  const maxN = Math.ceil((m.seconds * 1000) / (block / (rate * 1e3))) + 8;
  const proc = new Float64Array(maxN);
  const e2e = new Float64Array(maxN);
  const windows: Msg[] = [];
  const heap0 = jsHeap();
  const ab0 = abBytes();
  const wmem0 = (impl as any).ex?.memory.buffer.byteLength;
  let taken = 0;
  let n = 0;
  let maxq = 0;
  const tStart = now();
  let wStart = 0, wSum = 0, wN = 0, wMax = 0;
  for (;;) {
    const head = Atomics.load(ctl, 0);
    if (taken === head) {
      if (Atomics.load(ctl, 2) && Atomics.load(ctl, 0) === taken) break;
      Atomics.wait(ctl, 0, head, 50);
      continue;
    }
    maxq = Math.max(maxq, head - taken);
    const s = taken % queue;
    const a = arr[s] as number;
    const t = now();
    pipe.process(views[s] as Uint8Array);
    const e = now();
    Atomics.add(ctl, 1, 1);
    taken++;
    if (n < maxN) { proc[n] = e - t; e2e[n] = epoch() - a; n++; }
    wSum += e - t; wN++; wMax = Math.max(wMax, e - t);
    if (e - tStart - wStart >= 30000) {
      windows.push({ t: Math.round((e - tStart) / 1000), blocks: wN, meanProcMs: wSum / wN, maxProcMs: wMax });
      wStart = e - tStart; wSum = 0; wN = 0; wMax = 0;
    }
  }
  const wall = now() - tStart;
  const p = proc.subarray(0, n);
  const T = block / (rate * 1e3);
  const meanProc = p.reduce((x, y) => x + y, 0) / n;
  const heap1 = jsHeap();
  post({
    done: 'consumer', impl: m.impl, scenario, rateMsps: rate, block, queue, seconds: wall / 1000, blocksProcessed: n, blockPeriodMs: T,
    rtf: meanProc / T, procMs: lat(p), endToEndMs: lat(e2e.subarray(0, n)), maxQueueDepth: maxq, windows,
    mem: { jsHeapDelta: heap0 !== undefined && heap1 !== undefined ? heap1 - heap0 : null, arrayBuffersDelta: ab0 !== undefined ? (abBytes() as number) - ab0 : null, wasmMemoryGrowth: wmem0 === undefined ? null : (impl as any).ex.memory.buffer.byteLength - wmem0 },
  });
}

async function timeLoop(run: () => void, perCall: number, minMs = 1500) {
  const t0 = now();
  for (let i = 0; i < 3 || now() - t0 < 200; i++) run();
  const times = new Float64Array(100000);
  const heap0 = jsHeap();
  let n = 0, total = 0;
  while ((total < minMs || n < 20) && n < 100000) { const a = now(); run(); const d = now() - a; times[n++] = d; total += d; }
  const heap1 = jsHeap();
  return { calls: n, throughputMsps: (n * perCall) / (total / 1000) / 1e6, latencyMs: lat(times.subarray(0, n)), jsHeapDelta: heap0 !== undefined && heap1 !== undefined ? heap1 - heap0 : null };
}

async function kernels(m: Msg) {
  const impl = await makeImpl(m);
  const fx = fixturesFrom(m);
  const names = [...KERNELS, 'fir63_f32acc', 'decim_m8_f32acc', 'spectrum4096_f64'];
  const out: Msg = {};
  const wmem0 = (impl as any).ex?.memory.buffer.byteLength;
  for (const name of names) {
    for (const r of m.rates as number[]) {
      const n = blockFor(r);
      const run = impl.kernel(name, n, fx);
      if (!run) continue;
      (out[name] ??= {})[String(r)] = await timeLoop(run, n);
    }
  }
  post({ done: 'kernels', impl: m.impl, kernels: out, wasmMemoryGrowthBytes: wmem0 === undefined ? null : (impl as any).ex.memory.buffer.byteLength - wmem0 });
}

/** ns per call of fn(), median of 5 runs of >= 200 ms. */
function nsPerCall(fn: () => void, inner: number) {
  const runs: number[] = [];
  for (let r = 0; r < 5; r++) {
    const t0 = now();
    for (let i = 0; i < inner; i++) fn();
    runs.push(((now() - t0) * 1e6) / inner);
  }
  runs.sort((a, b) => a - b);
  return runs[2] as number;
}
function calibrate(fn: () => void) {
  let inner = 1000;
  for (;;) {
    const t0 = now();
    for (let i = 0; i < inner; i++) fn();
    const d = now() - t0;
    if (d > 40) return Math.max(1, Math.round((inner * 50) / d));
    inner *= 4;
  }
}
const measureNs = (fn: () => void) => { for (let i = 0; i < 2000; i++) fn(); return nsPerCall(fn, calibrate(fn)); };

async function overhead(m: Msg) {
  const res: Msg = { impl: m.impl };
  const ex = (await instantiateRaw(m.wasm)) as any;
  const fx = fixturesFrom(m);
  // 1. empty and argument-passing call cost
  res.rawNoopNs = measureNs(() => ex.rf_noop());
  res.rawArgs4Ns = measureNs(() => ex.rf_args4(1, 2, 3.5, 4.5));
  res.jsNoopNs = measureNs(() => void 0);
  const bgm = await import(m.bgUrl);
  const bgw = bgm.initSync({ module: m.bgWasm });
  res.bgNoopNs = measureNs(() => bgm.bg_noop());
  res.bgArgs4Ns = measureNs(() => bgm.bg_args4(1, 2, 3.5, 4.5));
  // 2. kernel call: raw pointer vs bindgen pointer vs bindgen slices vs plain JS
  const sizes = [64, 1024, 16384, 262144];
  res.iqU8 = [];
  for (const n of sizes) {
    const src = ex.rf_alloc(n), dst = ex.rf_alloc(4 * n);
    new Uint8Array(ex.memory.buffer, src, n).set(fx.u8.subarray(0, n));
    const bg = bgw.memory as WebAssembly.Memory;
    const s2 = bgw.__wbindgen_malloc(n, 1), d2 = bgw.__wbindgen_malloc(4 * n, 4);
    new Uint8Array(bg.buffer, s2, n).set(fx.u8.subarray(0, n));
    const jsIn = fx.u8.slice(0, n), jsOut = new Float32Array(n), jsIn2 = fx.u8.slice(0, n), jsOut2 = new Float32Array(n);
    res.iqU8.push({
      n,
      rawPtrNs: measureNs(() => ex.rf_iq_u8(src, dst, n)),
      bgPtrNs: measureNs(() => bgm.bg_iq_u8_ptr(s2, d2, n)),
      bgSlicesNs: measureNs(() => bgm.bg_iq_u8_slices(jsIn2, jsOut2)),
      jsKernelNs: measureNs(() => iqU8ToF32(jsIn, jsOut, n)),
    });
  }
  // 3. FFT 4096 f32: raw ptr, bindgen ptr, bindgen slice, TS
  {
    const hRaw = ex.rf_fft32_new(4096), w = ex.rf_alloc(8192 * 4);
    const bf = new bgm.BgFft(4096), wb = bgw.__wbindgen_malloc(8192 * 4, 4);
    const arr = new Float32Array(8192);
    for (let i = 0; i < 8192; i++) arr[i] = fx.f32[i] as number;
    const ts = tsImpl.kernel('fft4096_f32', 4096, fx) as () => void;
    res.fft4096 = {
      rawPtrNs: measureNs(() => ex.rf_fft32(hRaw, w, 4096)),
      bgPtrNs: measureNs(() => bf.forward_ptr(wb)),
      bgSliceNs: measureNs(() => bf.forward_slice(arr)),
      tsNs: measureNs(ts),
    };
  }
  // 4. memory boundary: copy into wasm, copy out, view creation, SAB source, kernel over a wasm view
  res.boundary = [];
  for (const kib of [64, 1024, 8192]) {
    const n = kib * 1024;
    const big = ex.rf_alloc(n), big2 = ex.rf_alloc(n);
    const heapSrc = new Uint8Array(n); for (let i = 0; i < n; i++) heapSrc[i] = i & 255;
    const sabSrc = new Uint8Array(new SharedArrayBuffer(n)); sabSrc.set(heapSrc);
    const gb = (ns: number) => n / ns; // bytes per ns = GB/s
    const inNs = measureNs(() => new Uint8Array(ex.memory.buffer, big, n).set(heapSrc));
    const sabNs = measureNs(() => new Uint8Array(ex.memory.buffer, big, n).set(sabSrc));
    const outNs = measureNs(() => heapSrc.set(new Uint8Array(ex.memory.buffer, big, n)));
    const w2wNs = measureNs(() => new Uint8Array(ex.memory.buffer).copyWithin(big2, big, big + n));
    const viewNs = measureNs(() => void new Float32Array(ex.memory.buffer, big, n / 4));
    const wv = new Uint8Array(ex.memory.buffer, big, n);
    const f32a = new Float32Array(n), f32b = new Float32Array(n);
    const heapKernel = measureNs(() => iqU8ToF32(heapSrc, f32a, n));
    const wasmViewKernel = measureNs(() => iqU8ToF32(wv, f32b, n));
    const sabKernel = measureNs(() => iqU8ToF32(sabSrc, f32b, n));
    res.boundary.push({ kib, copyIntoWasmNs: inNs, copyIntoWasmGBs: gb(inNs), copySabIntoWasmNs: sabNs, copyOutOfWasmNs: outNs, wasmToWasmNs: w2wNs, viewCreateNs: viewNs, tsKernelOnHeapNs: heapKernel, tsKernelOnWasmViewNs: wasmViewKernel, tsKernelOnSabNs: sabKernel });
  }
  // 5. memory.grow: view detachment
  {
    const mem = ex.memory as WebAssembly.Memory;
    const v = new Uint8Array(mem.buffer, 0, 16);
    mem.grow(1);
    res.growDetachesViews = v.byteLength === 0;
  }
  res.sabAvailable = typeof SharedArrayBuffer !== 'undefined';
  post({ done: 'overhead', ...res });
}

onMsg(async (m) => {
  try {
    if (m.cmd === 'producer') await producer(m);
    else if (m.cmd === 'consumer') await consumer(m);
    else if (m.cmd === 'kernels') await kernels(m);
    else if (m.cmd === 'overhead') await overhead(m);
  } catch (e) {
    post({ done: m.cmd, error: String((e as Error).stack ?? e) });
  }
});
post({ ready: true });
