// Browser page driver: fetches jobs from the local server, runs them in dedicated module Workers, posts results back.
import { parseRfxf } from './rfxf.ts';
import { blockFor } from './impl.ts';
import { runOnce, runStream, type Spawn, type WorkerLike } from './orchestrate.ts';

type Job = { type: 'kernels' | 'overhead' | 'stream'; impl: string; rates?: number[]; scenario?: string; rate?: number; block?: number; queue?: number; seconds?: number; tag?: string };
const post = (path: string, body: unknown) => fetch(path, { method: 'POST', body: JSON.stringify(body) });
const bytes = async (u: string) => (await fetch(u)).arrayBuffer();
const spawn: Spawn = async () => {
  const w = new Worker('/dist/worker.mjs', { type: 'module' });
  const cbs: ((m: Record<string, any>) => void)[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const ready = new Promise<void>((r) => { w.onmessage = (e) => { if (e.data.ready) r(); cbs.forEach((c) => c(e.data)); }; });
  w.onerror = (e) => { void post('/log', { workerError: String(e.message), file: e.filename, line: e.lineno }); cbs.forEach((c) => c({ done: 'consumer', error: String(e.message) })); };
  w.onmessageerror = () => void post('/log', 'messageerror');
  await ready;
  const lw: WorkerLike = { post: (m) => w.postMessage(m), onMessage: (c) => cbs.push(c), terminate: () => w.terminate() };
  return lw;
};
self.addEventListener('error', (e) => void post('/log', { error: String(e.message) }));
self.addEventListener('unhandledrejection', (e) => void post('/log', { rejection: String(e.reason) }));
const main = async () => {
  const env = { userAgent: navigator.userAgent, crossOriginIsolated: self.crossOriginIsolated, hardwareConcurrency: navigator.hardwareConcurrency, sab: typeof SharedArrayBuffer !== 'undefined' };
  await post('/env', env);
  const jobs: Job[] = await (await fetch('/jobs')).json();
  const fxAb = await bytes('/fx/stream.rfxf');
  const fx = parseRfxf(fxAb);
  const wasmCache: Record<string, ArrayBuffer> = {};
  const wasmFor = async (impl: string) => (impl === 'ts' ? undefined : (wasmCache[impl] ??= await bytes(`/dist/wasm/raw-${impl === 'wasm-simd' ? 'simd' : 'scalar'}.wasm`)));
  const fxMsg = () => ({ u8: (fx.stream_u8 as Uint8Array).slice().buffer, i8: (fx.stream_i8 as Int8Array).slice().buffer, f32: (fx.stream_f32 as Float32Array).slice().buffer });
  for (const j of jobs) {
    try {
      let res: Record<string, unknown>;
      if (j.type === 'kernels') res = await runOnce(spawn, 'kernels', { cmd: 'kernels', impl: j.impl, wasm: await wasmFor(j.impl), rates: j.rates, fx: fxMsg() });
      else if (j.type === 'overhead') {
        const d = j.impl === 'wasm-simd' ? 'bg-simd' : 'bg-scalar';
        res = await runOnce(spawn, 'overhead', { cmd: 'overhead', impl: j.impl, wasm: await wasmFor(j.impl), bgUrl: `${location.origin}/dist/wasm/${d}/rftk_bg.js`, bgWasm: await bytes(`/dist/wasm/${d}/rftk_bg_bg.wasm`), fx: fxMsg() });
      } else {
        const rate = j.rate as number;
        const data = j.scenario === 'chain_i8' ? new Uint8Array((fx.stream_i8 as Int8Array).buffer.slice((fx.stream_i8 as Int8Array).byteOffset, (fx.stream_i8 as Int8Array).byteOffset + (fx.stream_i8 as Int8Array).byteLength)) : (fx.stream_u8 as Uint8Array);
        res = await runStream(spawn, { impl: j.impl, wasm: await wasmFor(j.impl), scenario: j.scenario as string, rate, block: j.block ?? blockFor(rate), queue: j.queue ?? 4, seconds: j.seconds ?? 10, data });
      }
      await post('/result', { job: j, result: res });
    } catch (e) {
      await post('/result', { job: j, error: String((e as Error).stack ?? e) });
    }
  }
  await post('/done', {});
};
main().catch((e) => post('/done', { error: String(e) }));
