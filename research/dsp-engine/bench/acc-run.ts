// Runs the accuracy cases and the long drift runs on the TS and WASM implementations (Node, main thread).
// Usage: tsx acc-run.ts <fixtureDir> <distDir> <outDir> <impl> [--skip-drift] [--drift-only]
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { readFixture, writeFixture, type TypedArray } from './fixture.ts';
import { instantiateRaw, makeWasmImpl, tsImpl, type Impl } from './impl.ts';

const [fixDir, distRel, outDir, implId] = process.argv.slice(2) as [string, string, string, string];
const dist = resolve(distRel);
const flag = (k: string) => process.argv.includes(`--${k}`);
const impl: Impl = implId === 'ts' ? tsImpl : makeWasmImpl(implId, await instantiateRaw(readFileSync(join(dist, 'wasm', implId === 'wasm-simd' ? 'raw-simd.wasm' : 'raw-scalar.wasm'))));

if (!flag('drift-only')) {
  const inp = readFixture(join(fixDir, 'acc-inputs.rfxf'));
  const out: Record<string, TypedArray> = {};
  for (const name of Object.keys(inp)) {
    if (!name.startsWith('in_')) continue;
    const c = name.slice(3);
    const meta = inp[`meta_${c}`] as Float64Array;
    for (const f64 of [false, true]) out[`${c}__${f64 ? 'f64' : 'f32'}`] = impl.spectra(inp[name] as Float32Array, meta[0] as number, meta[1] as number, f64);
  }
  writeFixture(join(outDir, `acc-${implId}.rfxf`), out);
  console.log('accuracy written');
}
if (!flag('skip-drift')) {
  const t0 = performance.now();
  const out: Record<string, TypedArray> = {};
  const secs = [1, 10, 60, 600];
  for (const mode of ['recurrence', 'exact'] as const) {
    const ss = mode === 'exact' ? [1, 10, 60] : secs;
    const r = impl.ncoDrift(mode, ss.map((s) => (s * 20_000_000) / 1_000_000));
    ss.forEach((s, i) => (out[`nco_${mode}_${s}s`] = r[i] as Float32Array));
    console.log('nco', mode, ((performance.now() - t0) / 1000).toFixed(0), 's');
  }
  const inp = readFixture(join(fixDir, 'inputs.rfxf'));
  const sig = inp.dec_in as Float32Array;
  const taps = inp.dec_taps as Float64Array;
  const P = 262144;
  const rates: [number, string][] = implId === 'ts' ? [[2.4e6, '2.4']] : [[2.4e6, '2.4'], [20e6, '20']];
  for (const [rate, tag] of rates) {
    for (const acc64 of implId === 'ts' ? [true] : [true, false]) {
      const cps = secs.map((s) => Math.round((rate * s) / P));
      const r = impl.firDrift(taps, sig, acc64, cps);
      secs.forEach((s, i) => {
        out[`fir_${tag}_${acc64 ? 'acc64' : 'acc32'}_${s}s`] = r[i] as Float32Array;
        out[`fir_${tag}_${acc64 ? 'acc64' : 'acc32'}_${s}s_blocks`] = Float64Array.from([cps[i] as number]);
      });
      console.log('fir', tag, acc64, ((performance.now() - t0) / 1000).toFixed(0), 's');
    }
  }
  writeFixture(join(outDir, `drift-${implId}.rfxf`), out);
}
