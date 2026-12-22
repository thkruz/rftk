// Timing, latency percentile and allocation measurement. Run under: node --expose-gc --import tsx
import { PerformanceObserver, performance } from 'node:perf_hooks';

export interface Stats {
  calls: number;
  throughputMsps: number; // complex samples per second / 1e6
  latencyMs: { p50: number; p90: number; p99: number; max: number; mean: number };
  alloc: { heapUsedDeltaBytes: number; arrayBuffersDeltaBytes: number; externalDeltaBytes: number; rssDeltaBytes: number; gcEvents: number };
}

export const pct = (sorted: Float64Array, p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] as number;

const gcFn = (globalThis as { gc?: () => void }).gc;
export function forceGc(): void {
  if (!gcFn) throw new Error('run with --expose-gc');
  gcFn();
}

/** Counts GC events (scavenge and mark-compact) in a window. */
export class GcCounter {
  private obs = new PerformanceObserver(() => {});
  count = 0;
  start(): void {
    this.obs.observe({ entryTypes: ['gc'] });
  }
  async stop(): Promise<number> {
    await new Promise((r) => setImmediate(r));
    this.count = this.obs.takeRecords().length;
    this.obs.disconnect();
    return this.count;
  }
}

export async function measure(run: () => void, samplesPerCall: number, minMs = 1500, minCalls = 20, maxCalls = 100000): Promise<Stats> {
  const t0 = performance.now();
  for (let i = 0; i < 3 || performance.now() - t0 < 200; i++) run(); // JIT warm-up
  forceGc();
  const times = new Float64Array(maxCalls);
  const m0 = process.memoryUsage();
  const gc = new GcCounter();
  gc.start();
  let n = 0;
  let total = 0;
  while ((total < minMs || n < minCalls) && n < maxCalls) {
    const a = performance.now();
    run();
    const dt = performance.now() - a;
    times[n++] = dt;
    total += dt;
  }
  const m1 = process.memoryUsage();
  const gcEvents = await gc.stop();
  const sorted = times.slice(0, n).sort();
  return {
    calls: n,
    throughputMsps: (n * samplesPerCall) / (total / 1000) / 1e6,
    latencyMs: { p50: pct(sorted, 0.5), p90: pct(sorted, 0.9), p99: pct(sorted, 0.99), max: sorted[n - 1] as number, mean: total / n },
    alloc: {
      heapUsedDeltaBytes: m1.heapUsed - m0.heapUsed,
      arrayBuffersDeltaBytes: m1.arrayBuffers - m0.arrayBuffers,
      externalDeltaBytes: m1.external - m0.external,
      rssDeltaBytes: m1.rss - m0.rss,
      gcEvents,
    },
  };
}
