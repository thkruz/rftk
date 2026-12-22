// Node driver. Usage: node bench/node-main.mjs <fixtureDir> <distDir> <outDir> <job> [options]
//   jobs: kernels | overhead | stream | matrix | sweep | sustained
//   options: --impl ts,wasm,wasm-simd --rates 2.4,8,20 --scenarios a,b --seconds 10 --queue 4 --block N --label name
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { cpus } from 'node:os';
import { parseRfxf } from './rfxf.ts';
import { blockFor } from './impl.ts';
import { runOnce, runStream, type Spawn, type WorkerLike } from './orchestrate.ts';

const [fixDir, distRel, outDir, job] = process.argv.slice(2) as [string, string, string, string];
const dist = resolve(distRel);
const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? (process.argv[i + 1] as string) : d; };
mkdirSync(outDir, { recursive: true });
const sb = readFileSync(join(fixDir, 'stream.rfxf'));
const fx = parseRfxf(sb.buffer.slice(sb.byteOffset, sb.byteOffset + sb.byteLength) as ArrayBuffer);
const wasmFile = (impl: string) => join(dist, 'wasm', impl === 'wasm-simd' ? 'raw-simd.wasm' : 'raw-scalar.wasm');
const wasmBytes = (impl: string) => (impl === 'ts' ? undefined : (() => { const b = readFileSync(wasmFile(impl)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; })());
const spawn: Spawn = async () => {
  const w = new Worker(join(dist, 'worker.mjs'));
  const cbs: ((m: Record<string, any>) => void)[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const ready = new Promise<void>((r) => w.on('message', (m) => { if (m.ready) r(); cbs.forEach((c) => c(m)); }));
  w.on('error', (e) => cbs.forEach((c) => c({ done: 'consumer', error: String(e) })));
  await ready;
  const lw: WorkerLike = { post: (m) => w.postMessage(m), onMessage: (c) => cbs.push(c), terminate: () => void w.terminate() };
  return lw;
};
const impls = arg('impl', 'ts,wasm,wasm-simd').split(',');
const rates = arg('rates', '2.4,8,20').split(',').map(Number);
const env = { date: new Date().toISOString(), runtime: `node ${process.version}`, v8: process.versions.v8, cpu: cpus()[0]?.model, logicalCpus: cpus().length };
const fxMsg = () => ({ u8: (fx.stream_u8 as Uint8Array).slice().buffer, i8: (fx.stream_i8 as Int8Array).slice().buffer, f32: (fx.stream_f32 as Float32Array).slice().buffer });
const dataFor = (scenario: string) => (scenario === 'chain_i8' ? new Uint8Array((fx.stream_i8 as Int8Array).buffer, (fx.stream_i8 as Int8Array).byteOffset, (fx.stream_i8 as Int8Array).byteLength) : (fx.stream_u8 as Uint8Array));
const save = (name: string, obj: unknown) => writeFileSync(join(outDir, name), JSON.stringify({ env, ...(obj as object) }, null, 1));
const streamOne = (impl: string, scenario: string, rate: number, queue: number, seconds: number, block = blockFor(rate)) =>
  runStream(spawn, { impl, wasm: wasmBytes(impl), scenario, rate, block, queue, seconds, data: dataFor(scenario) });

const label = arg('label', job);
if (job === 'kernels') {
  const res: Record<string, unknown> = {};
  for (const impl of impls) { res[impl] = await runOnce(spawn, 'kernels', { cmd: 'kernels', impl, wasm: wasmBytes(impl), rates, fx: fxMsg() }); console.log('kernels', impl); }
  save(`${label}.json`, { results: res });
} else if (job === 'overhead') {
  const res: Record<string, unknown> = {};
  for (const impl of impls.filter((i) => i !== 'ts')) {
    const bgDir = join(dist, 'wasm', impl === 'wasm-simd' ? 'bg-simd' : 'bg-scalar');
    const bgb = readFileSync(join(bgDir, 'rftk_bg_bg.wasm'));
    res[impl] = await runOnce(spawn, 'overhead', { cmd: 'overhead', impl, wasm: wasmBytes(impl), bgUrl: pathToFileURL(join(bgDir, 'rftk_bg.js')).href, bgWasm: bgb.buffer.slice(bgb.byteOffset, bgb.byteOffset + bgb.byteLength), fx: fxMsg() });
    console.log('overhead', impl);
  }
  save(`${label}.json`, { results: res });
} else if (job === 'stream' || job === 'matrix') {
  const scen = arg('scenarios', 'chain_u8,chain_i8,full,wf_chan,ch4,ch8').split(',');
  const seconds = Number(arg('seconds', '10'));
  const queue = Number(arg('queue', '4'));
  const out: unknown[] = [];
  for (const impl of impls) for (const rate of rates) for (const scenario of scen) {
    const r = await streamOne(impl, scenario, rate, queue, seconds, arg('block', '') ? Number(arg('block', '')) : blockFor(rate));
    out.push(r);
    console.log(impl, rate, scenario, 'rtf', (r.rtf as number).toFixed(3), 'p99', ((r.procMs as { p99: number }).p99).toFixed(2), 'lost', r.samplesLost);
    save(`${label}.json`, { results: out });
  }
} else if (job === 'sweep') {
  const scenario = arg('scenarios', 'wf_chan');
  const seconds = Number(arg('seconds', '6'));
  const out: unknown[] = [];
  for (const impl of impls) for (const rate of rates) for (const block of [262144, 524288, 1048576]) for (const queue of [2, 4, 8]) {
    const r = await streamOne(impl, scenario, rate, queue, seconds, block);
    out.push(r);
    console.log(impl, rate, block, queue, 'rtf', (r.rtf as number).toFixed(3), 'lost', r.samplesLost);
    save(`${label}.json`, { results: out });
  }
} else if (job === 'sustained') {
  const r = await streamOne(impls[0] as string, arg('scenarios', 'wf_chan'), rates[0] as number, Number(arg('queue', '4')), Number(arg('seconds', '600')));
  console.log(impls[0], rates[0], 'rtf', r.rtf, 'lost', r.samplesLost);
  save(`${label}.json`, { results: [r] });
}
process.exit(0);
