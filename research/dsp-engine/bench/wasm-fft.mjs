// FFT backend microbenchmark inside a wasm module (Node V8 here; same engine family as Chromium).
// Usage: node wasm-fft.mjs <module.wasm> <hand|rustfft> <sizes csv> <seconds> <out.json>
// The module must be built with --features alloc-stats (heap readings) and, for `rustfft`, --features rustfft.
// Output schema matches `bench-native fft` so one table script reads both.
import { readFileSync, writeFileSync } from 'node:fs';

const [wasmPath, backend, sizesCsv, secsArg, outPath] = process.argv.slice(2);
const secs = Number(secsArg);
const sizes = sizesCsv.split(',').map(Number);
const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath), {});
const x = instance.exports;
const mem0 = x.memory.buffer.byteLength;

const pct = (s, p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
const stats = (v) => {
  const s = [...v].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return { p50: pct(s, 0.5), p90: pct(s, 0.9), p99: pct(s, 0.99), p999: pct(s, 0.999), max: s[s.length - 1], mean };
};
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 4294967296) * 2 - 1; };
const naive = (xs, n, bins) => bins.map((k) => {
  let re = 0, im = 0;
  for (let j = 0; j < n; j++) {
    const a = (-2 * Math.PI * ((k * j) % n)) / n; // k*j stays below 2^53 for n up to 1e6
    const c = Math.cos(a), s = Math.sin(a);
    re += xs[2 * j] * c - xs[2 * j + 1] * s;
    im += xs[2 * j] * s + xs[2 * j + 1] * c;
  }
  return [re, im];
});
const err = (y, ref, bins) => {
  let num = 0, den = 0, maxd = 0, peak = 0;
  ref.forEach((r, i) => {
    const k = bins[i];
    const dr = y[2 * k] - r[0], di = y[2 * k + 1] - r[1];
    num += dr * dr + di * di; den += r[0] * r[0] + r[1] * r[1];
    maxd = Math.max(maxd, Math.hypot(dr, di)); peak = Math.max(peak, Math.hypot(r[0], r[1]));
  });
  return { rel2: Math.sqrt(num / den), maxAbsOverPeak: maxd / peak, dbcMax: Number((20 * Math.log10(maxd / peak)).toFixed(2)) };
};
const names = backend === 'hand'
  ? { new32: 'rf_hfft32_new', run32: 'rf_hfft32', new64: 'rf_hfft64_new', run64: 'rf_hfft64', free32: 2, free64: 3 }
  : { new32: 'rf_fft32_new', run32: 'rf_fft32', new64: 'rf_fft64_new', run64: 'rf_fft64', free32: 0, free64: 1 };

function bandCase(n, bits, input) {
  const [newN, runN, freeK] = bits === 32 ? [names.new32, names.run32, names.free32] : [names.new64, names.run64, names.free64];
  const Arr = bits === 32 ? Float32Array : Float64Array;
  const bytes = input.length * (bits / 8);
  const ptr = x.rf_alloc(bytes);
  const view = () => new Arr(x.memory.buffer, ptr, input.length); // re-created each use: plan growth can detach the old view
  // planning: seven cold builds, heap numbers from the first
  const planUs = [];
  let planPeak = 0, planKept = 0;
  for (let r = 0; r < 7; r++) {
    x.rf_heap_reset_peak();
    const base = x.rf_heap_current();
    const t = performance.now();
    const h = x[newN](n);
    planUs.push((performance.now() - t) * 1000);
    if (r === 0) { planPeak = x.rf_heap_peak() - base; planKept = x.rf_heap_current() - base; }
    x.rf_fft_free(h, freeK);
  }
  const h = x[newN](n);
  const copyOnce = () => view().set(input);
  const runOnce = () => { copyOnce(); x[runN](h, ptr, n); };
  for (let i = 0; i < 3; i++) runOnce();
  // batch size so one batch lasts at least ~100 us
  let t = performance.now(); runOnce(); const one = (performance.now() - t) * 1000;
  const K = Math.max(1, Math.ceil(100 / Math.max(one, 0.05)));
  const timeBatch = (fn) => { const t0 = performance.now(); for (let i = 0; i < K; i++) fn(); return ((performance.now() - t0) * 1000) / K; };
  const minCalls = n >= 131072 ? 5 : 50;
  const copyUs = [];
  for (let i = 0; i < 30; i++) copyUs.push(timeBatch(copyOnce));
  const copy = stats(copyUs).p50;
  const lat = [];
  const t0 = performance.now();
  while ((performance.now() - t0) / 1000 < secs || lat.length < minCalls) lat.push(Math.max(0, timeBatch(runOnce) - copy));
  const e = stats(lat);
  // final accuracy run on a clean copy
  view().set(input); x[runN](h, ptr, n);
  const y = Array.from(view());
  x.rf_fft_free(h, freeK); x.rf_free(ptr, bytes);
  return { json: { planUs: stats(planUs), planPeakHeapBytes: planPeak, planRetainedBytes: planKept, calls: lat.length * K, batch: K, copyUsSubtracted: copy, execUs: e, msps: Number((n / e.mean).toFixed(2)) }, y };
}

const results = [];
for (const n of sizes) {
  const pow2 = (n & (n - 1)) === 0;
  if (backend === 'hand' && !pow2) { results.push({ n, backend, supported: false }); continue; }
  seed = 12345 + n;
  const xs = new Float64Array(2 * n);
  for (let j = 0; j < n; j++) {
    const ph = 2 * Math.PI * 0.1234 * j;
    xs[2 * j] = 0.5 * Math.cos(ph) + 5e-6 * Math.cos(2 * Math.PI * 0.3217 * j) + 0.01 * rnd();
    xs[2 * j + 1] = 0.5 * Math.sin(ph) + 0.01 * rnd();
  }
  const x32 = Float32Array.from(xs);
  const nb = n <= 4096 ? n : n <= 65536 ? 512 : 64;
  const bins = n <= 4096 ? Array.from({ length: n }, (_, i) => i) : Array.from({ length: nb }, (_, i) => (i * 7919 + 13) % n);
  const ref64 = naive(xs, n, bins);
  const ref32 = naive(Float64Array.from(x32), n, bins);
  const a = bandCase(n, 32, x32);
  const b = bandCase(n, 64, xs);
  results.push({ n, backend, supported: true, f32: a.json, f64: b.json, accBins: nb, accF32: err(a.y, ref32, bins), accF64: err(b.y, ref64, bins) });
  console.log(backend, n, 'f32 p50 us', a.json.execUs.p50.toFixed(2), 'f64', b.json.execUs.p50.toFixed(2));
}
writeFileSync(outPath, JSON.stringify({ backend, module: wasmPath.split(/[\\/]/).pop(), peakRssBytes: 0, wasmMemoryStartBytes: mem0, wasmMemoryEndBytes: x.memory.buffer.byteLength, sizes: results }));
