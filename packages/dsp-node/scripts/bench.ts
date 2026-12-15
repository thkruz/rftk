// Usage: tsx bench.ts <out.json>. Measures call, copy and queue overhead of the napi addon against the pure-Rust baseline
// (cargo example bench-frame) and against the WASM backends in the same Node process.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { loadWasmNode } from '../../dsp-wasm/src/node.js';
import { loadNativeBackend } from '../src/index.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const cfg = {
  format: 'cu8' as const,
  sampleRateHz: 2.4e6,
  mixHz: 100000,
  taps: new Array(63).fill(1 / 63),
  decimation: 8,
  fftSize: 4096,
  window: 'hann' as const,
  averages: 4,
  maxFrameBytes: 64 << 20,
};
const frameOf = (n: number) => {
  const b = new Uint8Array(n * 2);
  let x = 12345;
  for (let i = 0; i < b.length; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    b[i] = x >>> 24;
  }
  return b;
};
const median = (a: number[]) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)]!;

function rustBaseline(n: number, frames: number) {
  const env = {
    ...process.env,
    RUSTUP_HOME: process.env.RUSTUP_HOME ?? 'D:\\rust\\rustup',
    CARGO_HOME: process.env.CARGO_HOME ?? 'D:\\rust\\cargo',
    PATH: `D:\\rust\\cargo\\bin;${process.env.PATH}`,
  };
  const r = spawnSync('cargo', ['run', '--release', '--quiet', '--example', 'bench-frame', '--', String(n), String(frames)], {
    cwd: `${root}crates/rftk-dsp`,
    env,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop()!) as { medianUs: number; p90Us: number; msps: number };
}

const sizes = [
  { name: 'tiny', n: 8, frames: 3000 },
  { name: 'medium', n: 16384, frames: 300 },
  { name: 'large', n: 262144, frames: 60 },
];
const native = loadNativeBackend();
const wasmSimd = await loadWasmNode('wasm-simd');
const results: Record<string, unknown> = {
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  addon: native.buildInfo,
  sizes: {},
};

async function timeSync(p: { process(b: Uint8Array, s: bigint): unknown; drain(): unknown }, f: Uint8Array, n: number, frames: number) {
  let s = 0n;
  for (let i = 0; i < Math.min(20, frames); i++) {
    p.process(f, s);
    s += BigInt(n);
    p.drain();
  }
  const t: number[] = [];
  for (let i = 0; i < frames; i++) {
    const t0 = performance.now();
    p.process(f, s);
    t.push((performance.now() - t0) * 1000);
    s += BigInt(n);
    p.drain();
  }
  return median(t);
}

for (const sz of sizes) {
  const f = frameOf(sz.n);
  const row: Record<string, number> = {};
  row.rustUs = rustBaseline(sz.n, sz.frames).medianUs;
  const np = native.createPipeline({ ...cfg, mixHz: cfg.mixHz });
  row.napiSyncUs = await timeSync(np, f, sz.n, sz.frames);
  // async, one at a time: includes copy into Rust, thread-pool hop and promise resolution
  {
    let s = 0n;
    for (let i = 0; i < 10; i++) {
      await np.processAsync(f, s);
      s += BigInt(sz.n);
      np.drain();
    }
    const t: number[] = [];
    for (let i = 0; i < sz.frames; i++) {
      const t0 = performance.now();
      await np.processAsync(f, s);
      t.push((performance.now() - t0) * 1000);
      s += BigInt(sz.n);
      np.drain();
    }
    row.napiAsyncSeqUs = median(t);
  }
  np.dispose();
  const wp = wasmSimd.createPipeline({ ...cfg, maxFrameBytes: Math.max(f.length, 64) });
  row.wasmSimdUs = await timeSync(wp, f, sz.n, sz.frames);
  wp.dispose();
  (results.sizes as Record<string, unknown>)[sz.name] = {
    samples: sz.n,
    ...row,
    callOverheadUs: row.napiSyncUs! - row.rustUs!,
    asyncMinusSyncUs: row.napiAsyncSeqUs! - row.napiSyncUs!,
  };
}

// Event-loop impact: 40 large frames back to back, sync (blocks) vs async (thread pool). Max delay of a 1 ms timer.
async function loopLag(mode: 'sync' | 'async') {
  const f = frameOf(262144);
  const p = native.createPipeline(cfg);
  const h = monitorEventLoopDelay({ resolution: 1 });
  h.enable();
  let s = 0n;
  const t0 = performance.now();
  for (let i = 0; i < 40; i++) {
    if (mode === 'sync') p.process(f, s);
    else await p.processAsync(f, s);
    s += 262144n;
    p.drain();
    await new Promise((r) => setImmediate(r));
  }
  const ms = performance.now() - t0;
  h.disable();
  p.dispose();
  return { totalMs: Math.round(ms), maxLoopDelayMs: Math.round(h.max / 1e6), p99LoopDelayMs: Math.round(h.percentile(99) / 1e6) };
}
results.eventLoop = { sync: await loopLag('sync'), async: await loopLag('async') };
writeFileSync(process.argv[2] ?? 'bench.json', `${JSON.stringify(results, null, 1)}\n`);
console.log(JSON.stringify(results));
