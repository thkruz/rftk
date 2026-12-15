// Sustained, paced streaming test: RTL-SDR style uint8 blocks arrive at the sample rate; the chain
// u8->f32, NCO mix, decimating FIR, 4096-point averaged power spectrum (dB) runs once per block.
import { performance } from 'node:perf_hooks';
import { designLowpass, makeSignal, quantizeU8 } from './fixture.ts';
import { FirStream, iqU8ToF32, Nco, PowerSpectrum } from './kernels.ts';
import { GcCounter, forceGc, pct } from './measure.ts';

export interface StreamResult {
  rateMsps: number;
  blockComplex: number;
  decim: number;
  taps: number;
  seconds: number;
  blocksProcessed: number;
  blocksArrived: number;
  blockPeriodMs: number;
  procMs: { mean: number; p50: number; p99: number; p999: number; max: number; stdev: number };
  realTimeFactor: number; // mean processing time / block period; < 1 sustains real time
  throughputMsps: number; // processed samples per busy second
  lateBlocks: number; // finished more than one block period after the block was complete
  maxBacklogBlocks: number;
  schedulerJitterMs: { p50: number; p99: number; max: number }; // wake-up lateness of the paced timer
  heapUsedDeltaBytes: number;
  rssDeltaBytes: number;
  gcEvents: number;
  sustained: boolean;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function streamTest(rateMsps: number, seconds: number): Promise<StreamResult> {
  const rate = rateMsps * 1e6;
  const blockComplex = rateMsps <= 2.4 ? 131072 : rateMsps <= 8 ? 524288 : 1048576;
  const decim = rateMsps <= 2.4 ? 8 : rateMsps <= 8 ? 32 : 64;
  const taps = 16 * decim;
  const T = (blockComplex / rate) * 1000; // block period, ms
  const sig = makeSignal(blockComplex, 7);
  const ring = [0, 1, 2, 3].map((k) => quantizeU8(sig.map((v, i) => v * (1 - 0.1 * k) + (i & 1 ? 0 : 0))));
  const f32 = new Float32Array(2 * blockComplex);
  const mixed = new Float32Array(2 * blockComplex);
  const dec = new Float32Array((2 * blockComplex) / decim + 8);
  const nco = new Nco(0.0731);
  const fir = new FirStream(designLowpass(taps, 0.45 / decim), decim);
  const ps = new PowerSpectrum(4096);
  const db = new Float64Array(4096);

  const maxBlocks = Math.ceil((seconds * 1000) / T) + 4;
  const proc = new Float64Array(maxBlocks);
  const jit = new Float64Array(maxBlocks);
  // warm-up so JIT compile does not count against the first deadline
  for (let i = 0; i < 4; i++) {
    iqU8ToF32(ring[0] as Uint8Array, f32);
    nco.mixRecurrence(f32, blockComplex, mixed);
    ps.accumulate(dec, fir.process(mixed, blockComplex, dec));
    ps.finishDb(db);
  }
  fir.reset();
  nco.reset();
  forceGc();
  const m0 = process.memoryUsage();
  const gc = new GcCounter();
  gc.start();
  const t0 = performance.now();
  let k = 0;
  let late = 0;
  let maxBacklog = 0;
  let busy = 0;
  while (true) {
    const avail = t0 + (k + 1) * T; // block k is complete at this time
    const now0 = performance.now();
    if (avail > now0) {
      await sleep(Math.max(0, avail - now0 - 1));
      while (performance.now() < avail) {} // spin the last millisecond
    }
    const start = performance.now();
    if (start - t0 >= seconds * 1000 || k >= maxBlocks) break;
    jit[k] = Math.max(0, start - avail);
    iqU8ToF32(ring[k & 3] as Uint8Array, f32);
    nco.mixRecurrence(f32, blockComplex, mixed);
    const nd = fir.process(mixed, blockComplex, dec);
    ps.accumulate(dec, nd);
    ps.finishDb(db);
    const end = performance.now();
    proc[k] = end - start;
    busy += end - start;
    if (end - avail > T) late++;
    maxBacklog = Math.max(maxBacklog, Math.floor((end - t0) / T) - (k + 1));
    k++;
  }
  const wall = performance.now() - t0;
  const gcEvents = await gc.stop();
  const m1 = process.memoryUsage();
  const p = proc.slice(0, k).sort();
  const j = jit.slice(0, k).sort();
  const mean = busy / k;
  let v = 0;
  for (let i = 0; i < k; i++) v += ((proc[i] as number) - mean) ** 2;
  const arrived = Math.floor(wall / T);
  return {
    rateMsps,
    blockComplex,
    decim,
    taps,
    seconds: wall / 1000,
    blocksProcessed: k,
    blocksArrived: arrived,
    blockPeriodMs: T,
    procMs: { mean, p50: pct(p, 0.5), p99: pct(p, 0.99), p999: pct(p, 0.999), max: p[k - 1] as number, stdev: Math.sqrt(v / k) },
    realTimeFactor: mean / T,
    throughputMsps: (k * blockComplex) / (busy / 1000) / 1e6,
    lateBlocks: late,
    maxBacklogBlocks: maxBacklog,
    schedulerJitterMs: { p50: pct(j, 0.5), p99: pct(j, 0.99), max: j[k - 1] as number },
    heapUsedDeltaBytes: m1.heapUsed - m0.heapUsed,
    rssDeltaBytes: m1.rss - m0.rss,
    gcEvents,
    sustained: mean / T < 1 && late === 0 && k >= arrived - 1,
  };
}
