// Production-path performance run: IQ blocks are delivered at the real sample rate (paced by the wall clock) into
// `Pipeline` on one backend. A ring of RING blocks models the source buffer: when the pipeline falls more than RING blocks
// behind, the oldest blocks are dropped and counted as lost samples (the next frame then shows an index gap).
//   tsx --tsconfig examples/dsp/tsconfig.json scripts/dsp-perf.mjs --backend wasm-simd --rate 8e6 --mode channel --seconds 30 --out reports/dsp/perf
// Latency: `--latency 30` = 30 cold trials (one child process each: module load + first pipeline + first push) and 30 warm trials
// (new Pipeline in the loaded module); time from the first push to the first spectrum frame, blocks pushed back to back.
// `--tag run1-` prefixes the output file name (repeat runs). Backends: ts, wasm, wasm-simd, native (the addon).
// modes: channel (mix + 63-tap FIR, output ~48 kS/s, 4096-point FFT x4) and fullband (no mix or decimation, 4096-point FFT).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform, release } from 'node:os';
import { registerNative } from '../packages/dsp/src/backends/native.js';
import { loadWasmBackend } from '../packages/dsp/src/backends/wasm.js';
import { Pipeline } from '../packages/dsp/src/index.js';
import { loadNativeBackend } from '../packages/dsp-node/src/index.js';
import { distDir, readManifest } from '../packages/dsp-wasm/src/node.js';
import { summarize } from './dsp-perf-lib.mjs';

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : d;
};
const backend = arg('backend', 'wasm-simd');
const rate = Number(arg('rate', '2.4e6'));
const mode = arg('mode', 'channel');
const seconds = Number(arg('seconds', '30'));
const outDir = arg('out', 'reports/dsp/perf');
const latencyN = Number(arg('latency', '0'));
const coldOnce = process.argv.includes('--cold-once');
const tag = arg('tag', '');
const RING = 8;
const blockSeconds = 0.05;

const tLoad0 = performance.now();
if (backend === 'wasm' || backend === 'wasm-simd') {
  const a = readManifest().artifacts[backend];
  await loadWasmBackend(backend, { bytes: new Uint8Array(readFileSync(`${distDir}${a.file}`)), expectedSha256: a.sha256 }, { force: true });
} else if (backend === 'native') {
  if (!registerNative(() => loadNativeBackend())) throw new Error('addon not available');
}

const loadMs = performance.now() - tLoad0;
const n = Math.round(rate * blockSeconds);
const dec = mode === 'channel' ? Math.round(rate / 48000) : 1;
const taps = mode === 'channel' ? Array.from({ length: 63 }, () => 1 / 63) : [1];
const spec = {
  schema: 'rftk-dsp-graph/1',
  blocks: [
    { id: 'cv', kind: 'convert' },
    ...(mode === 'channel' ? [{ id: 'mix', kind: 'nco-mix', freqHz: 100000 }] : []),
    { id: 'lp', kind: 'fir', taps, decimation: dec, precision: 'standard' },
    {
      id: 'sp',
      kind: 'spectrum',
      size: 4096,
      window: 'hann',
      averaging: { mode: 'linear', frames: mode === 'channel' ? 4 : 1 },
      detector: 'power-average',
    },
  ],
  edges: [
    { from: 'cv.out', to: mode === 'channel' ? 'mix.in' : 'lp.in' },
    ...(mode === 'channel' ? [{ from: 'mix.out', to: 'lp.in' }] : []),
    { from: 'lp.out', to: 'sp.in' },
  ],
  outputs: ['sp'],
  options: { blockSamples: 65536 },
};
if (mode !== 'channel') spec.edges[0] = { from: 'cv.out', to: 'lp.in' };
const info = { format: 'cs16', sampleRateHz: rate, centerFrequencyHz: null };
const data = new Int16Array(2 * n);
let x = 12345;
for (let i = 0; i < data.length; i++) {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  data[i] = (x >>> 20) - 2048 + Math.round(8000 * Math.sin((2 * Math.PI * 0.0123 * (i >> 1)) % (2 * Math.PI)));
}

const firstFrame = () => {
  const a = performance.now();
  const q = new Pipeline(spec, info, { backend });
  const b = performance.now();
  let pushes = 0;
  let out = [];
  while (out.length === 0 && pushes < 1000) {
    out = q.push({ data, count: n, startSample: BigInt(pushes) * BigInt(n) });
    pushes++;
  }
  const c = performance.now();
  q.dispose();
  return { constructMs: b - a, firstFrameMs: c - b, pushes };
};
const machine = { cpu: cpus()[0].model, cores: cpus().length, os: `${platform()} ${release()}`, node: process.version };
if (coldOnce) {
  console.log(JSON.stringify({ loadMs, ...firstFrame() }));
  process.exit(0);
}
if (latencyN > 0) {
  const cold = [];
  for (let i = 0; i < latencyN; i++) {
    const r = spawnSync(
      process.execPath,
      [...process.execArgv, process.argv[1], '--backend', backend, '--rate', String(rate), '--mode', mode, '--cold-once'],
      { encoding: 'utf8' },
    );
    if (r.status !== 0) throw new Error(`cold trial failed: ${r.stderr}`);
    cold.push(JSON.parse(r.stdout.trim().split('\n').pop()));
  }
  const warm = [];
  for (let i = 0; i < latencyN; i++) warm.push(firstFrame());
  const col = (a, k) => a.map((t) => t[k]);
  const res = {
    kind: 'first-sample-latency',
    backend,
    mode,
    rateSps: rate,
    blockSamples: n,
    blockPeriodMs: blockSeconds * 1000,
    trials: latencyN,
    pushesToFirstFrame: warm[0].pushes,
    cold: {
      loadMs: summarize(col(cold, 'loadMs')),
      constructMs: summarize(col(cold, 'constructMs')),
      firstFrameMs: summarize(col(cold, 'firstFrameMs')),
      totalMs: summarize(cold.map((t) => t.loadMs + t.constructMs + t.firstFrameMs)),
    },
    warm: {
      constructMs: summarize(col(warm, 'constructMs')),
      firstFrameMs: summarize(col(warm, 'firstFrameMs')),
      totalMs: summarize(warm.map((t) => t.constructMs + t.firstFrameMs)),
    },
    machine,
  };
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    `${outDir}/${tag}latency-${backend}-${mode}-${(rate / 1e6).toString().replace('.', 'p')}Msps.json`,
    `${JSON.stringify(res, null, 2)}\n`,
  );
  console.log(JSON.stringify(res));
  process.exit(0);
}
const p = new Pipeline(spec, info, { backend });
const blocks = Math.floor(seconds / blockSeconds);
const periodMs = blockSeconds * 1000;
const proc = new Float64Array(blocks);
let done = 0;
let late = 0;
let lostBlocks = 0;
let spectra = 0;
let peakRss = 0;
const rss0 = process.memoryUsage().rss;
const t0 = performance.now();
let next = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
while (next < blocks) {
  const now = performance.now() - t0;
  const arrived = Math.min(blocks, Math.floor(now / periodMs) + 1);
  if (arrived - next > RING) {
    lostBlocks += arrived - next - RING;
    next = arrived - RING;
  }
  if (next >= arrived) {
    await sleep(Math.max(0, (next * periodMs - now) | 0));
    continue;
  }
  const a = performance.now();
  const out = p.push({ data, count: n, startSample: BigInt(next) * BigInt(n) });
  const b = performance.now();
  spectra += out.length;
  proc[done++] = b - a;
  if (b - t0 > (next + 1) * periodMs + periodMs) late++; // finished more than one period after its deadline
  if ((done & 15) === 0) peakRss = Math.max(peakRss, process.memoryUsage().rss);
  next++;
}
const wall = (performance.now() - t0) / 1000;
peakRss = Math.max(peakRss, process.memoryUsage().rss);
const ps = Array.from(proc.subarray(0, done)).sort((u, v) => u - v);
const sum = ps.reduce((u, v) => u + v, 0);
const res = {
  backend,
  mode,
  rateSps: rate,
  decimation: dec,
  blockSamples: n,
  blockPeriodMs: periodMs,
  secondsRequested: seconds,
  wallSeconds: Number(wall.toFixed(2)),
  blocksProcessed: done,
  blocksLost: lostBlocks,
  lostSamples: lostBlocks * n,
  blocksLate: late,
  rtfMean: Number((sum / done / periodMs).toFixed(4)),
  procMeanMs: Number((sum / done).toFixed(3)),
  procP50Ms: Number(ps[Math.floor(ps.length * 0.5)].toFixed(3)),
  procP99Ms: Number(ps[Math.floor(ps.length * 0.99)].toFixed(3)),
  procMaxMs: Number(ps[ps.length - 1].toFixed(3)),
  p99OverPeriod: Number((ps[Math.floor(ps.length * 0.99)] / periodMs).toFixed(4)),
  spectra,
  peakRssMB: Number((peakRss / 1048576).toFixed(1)),
  rssGrowthMB: Number(((peakRss - rss0) / 1048576).toFixed(1)),
  node: process.version,
  machine,
};
p.dispose();
mkdirSync(outDir, { recursive: true });
const name = `${tag}${backend}-${mode}-${(rate / 1e6).toString().replace('.', 'p')}Msps-${seconds}s.json`;
writeFileSync(`${outDir}/${name}`, `${JSON.stringify(res, null, 2)}\n`);
console.log(JSON.stringify(res));
