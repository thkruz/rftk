// Part 2 fixtures. Usage: tsx gen-part2.ts <dir>
//   stream.rfxf     : stream_f32 (1 Mi complex, same signal as inputs.rfxf nco_in), stream_u8, stream_i8
//   acc-inputs.rfxf : accuracy cases (in_<case> f32 complex frames, meta_<case> f64 [N, windowCode, frames]) and acc-meta.json
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeRng, makeSignal, quantizeI8, quantizeU8, writeFixture, type TypedArray } from './fixture.ts';

const dir = process.argv[2] ?? 'fixtures';
mkdirSync(dir, { recursive: true });
const SEED = 20261214;
const sig = makeSignal(1 << 20, SEED);
writeFixture(join(dir, 'stream.rfxf'), { stream_f32: sig, stream_u8: quantizeU8(sig), stream_i8: quantizeI8(sig) });

const N = 4096;
const WIN = { hann: 0, bh4: 1 } as const;
const inputs: Record<string, TypedArray> = {};
const meta: { name: string; n: number; window: string; frames: number; kind: string; params: Record<string, unknown> }[] = [];
const cis = (bin: number, amp: number, phase: number, out: Float64Array) => {
  for (let i = 0; i < N; i++) {
    const w = 2 * Math.PI * (((bin * i) % N) / N) + phase;
    out[2 * i] += amp * Math.cos(w);
    out[2 * i + 1] += amp * Math.sin(w);
  }
};
const add = (name: string, window: keyof typeof WIN, frames: Float64Array[], kind: string, params: Record<string, unknown>) => {
  const x = new Float32Array(frames.length * 2 * N);
  frames.forEach((f, k) => x.set(f, k * 2 * N));
  inputs[`in_${name}`] = x;
  inputs[`meta_${name}`] = Float64Array.from([N, WIN[window], frames.length]);
  meta.push({ name, n: N, window, frames: frames.length, kind, params });
};
const STRONG_BIN = 1000.31;
const STRONG_AMP = 0.5;
for (const window of ['hann', 'bh4'] as const) {
  // weak tone beside a strong one: frame 0 strong only, then (level dBc, offset bins) combinations
  const frames: Float64Array[] = [];
  const combos: [number, number][] = [];
  const f0 = new Float64Array(2 * N);
  cis(STRONG_BIN, STRONG_AMP, 0.3, f0);
  frames.push(f0);
  for (const lvl of [80, 100, 120, 140, 160]) {
    for (const off of [4.37, 12.37, 100.37]) {
      const f = new Float64Array(2 * N);
      cis(STRONG_BIN, STRONG_AMP, 0.3, f);
      cis(STRONG_BIN + off, STRONG_AMP * 10 ** (-lvl / 20), 1.1, f);
      frames.push(f);
      combos.push([lvl, off]);
    }
  }
  add(`weak_${window}`, window, frames, 'weak', { strongBin: STRONG_BIN, strongAmp: STRONG_AMP, combos });
  // leakage: one tone at integer, quarter and half-bin offsets
  const lf: Float64Array[] = [];
  for (const fr of [0, 0.25, 0.5]) {
    const f = new Float64Array(2 * N);
    cis(1000 + fr, STRONG_AMP, 0.7, f);
    lf.push(f);
  }
  add(`leak_${window}`, window, lf, 'leak', { bins: [1000, 1000.25, 1000.5], amp: STRONG_AMP });
  // AWGN, sigma 0.1 per component (complex variance 0.02), 256 frames
  const rng = makeRng(SEED + 1);
  const nf: Float64Array[] = [];
  for (let k = 0; k < 256; k++) {
    const f = new Float64Array(2 * N);
    for (let i = 0; i < 2 * N; i++) f[i] = 0.1 * rng.gauss();
    nf.push(f);
  }
  add(`noise_${window}`, window, nf, 'noise', { sigmaPerComponent: 0.1 });
  // channel power: out-of-band strong tone, in-band AWGN sigma 0.0005 per component, 16 frames
  const rng2 = makeRng(SEED + 2);
  const bf: Float64Array[] = [];
  for (let k = 0; k < 16; k++) {
    const f = new Float64Array(2 * N);
    for (let i = 0; i < 2 * N; i++) f[i] = 0.0005 * rng2.gauss();
    cis(STRONG_BIN, STRONG_AMP, 0.3, f);
    bf.push(f);
  }
  add(`band_${window}`, window, bf, 'band', { sigmaPerComponent: 0.0005, strongBin: STRONG_BIN, strongAmp: STRONG_AMP, bandStart: 2000, bandWidths: [64, 1024] });
}
writeFixture(join(dir, 'acc-inputs.rfxf'), inputs);
writeFileSync(join(dir, 'acc-meta.json'), JSON.stringify(meta, null, 1));
const sha = ['inputs.rfxf', 'expected.rfxf', 'stream.rfxf', 'acc-inputs.rfxf'].flatMap((f) => {
  try {
    return [`${createHash('sha256').update(readFileSync(join(dir, f))).digest('hex')}  ${f}`];
  } catch {
    return [];
  }
});
writeFileSync(join(dir, 'SHA256SUMS'), sha.join('\n') + '\n');
console.log(sha.join('\n'));
