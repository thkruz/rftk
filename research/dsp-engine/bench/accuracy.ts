// Runs the TS kernels on the fixture inputs and compares with the float64 SciPy/NumPy reference.
// Usage: tsx accuracy.ts <fixtureDir> <out.json>
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readFixture } from './fixture.ts';
import { Fft, FirStream, iqI8ToF32, iqU8ToF32, Nco, PowerSpectrum } from './kernels.ts';

type A = ArrayLike<number>;
export interface ErrRow {
  kernel: string;
  n: number;
  maxAbs: number;
  maxRelToPeak: number; // max abs error / max |ref|
  rmsRel: number; // ||e||_2 / ||ref||_2
  maxDb?: number; // power kernels: max |dB error| over bins
}

function cplxErr(kernel: string, got: A, ref: A): ErrRow {
  let maxAbs = 0;
  let peak = 0;
  let e2 = 0;
  let r2 = 0;
  const n = ref.length / 2;
  for (let i = 0; i < n; i++) {
    const er = (got[2 * i] as number) - (ref[2 * i] as number);
    const ei = (got[2 * i + 1] as number) - (ref[2 * i + 1] as number);
    const rr = ref[2 * i] as number;
    const ri = ref[2 * i + 1] as number;
    const ea = Math.hypot(er, ei);
    if (ea > maxAbs) maxAbs = ea;
    const ra = Math.hypot(rr, ri);
    if (ra > peak) peak = ra;
    e2 += er * er + ei * ei;
    r2 += rr * rr + ri * ri;
  }
  return { kernel, n, maxAbs, maxRelToPeak: maxAbs / peak, rmsRel: Math.sqrt(e2 / r2) };
}
function realErr(kernel: string, got: A, ref: A): ErrRow {
  let maxAbs = 0;
  let peak = 0;
  let e2 = 0;
  let r2 = 0;
  for (let i = 0; i < ref.length; i++) {
    const e = (got[i] as number) - (ref[i] as number);
    maxAbs = Math.max(maxAbs, Math.abs(e));
    peak = Math.max(peak, Math.abs(ref[i] as number));
    e2 += e * e;
    r2 += (ref[i] as number) ** 2;
  }
  return { kernel, n: ref.length, maxAbs, maxRelToPeak: maxAbs / peak, rmsRel: Math.sqrt(e2 / r2) };
}

export function runAccuracy(dir: string): ErrRow[] {
  const inp = readFixture(join(dir, 'inputs.rfxf'));
  const ref = readFixture(join(dir, 'expected.rfxf'));
  const g = <T>(o: Record<string, unknown>, k: string) => o[k] as T;
  const prm = g<Float64Array>(inp, 'params');
  const f0 = prm[1] as number;
  const M = prm[2] as number;
  const N = prm[3] as number;
  const rows: ErrRow[] = [];

  for (const n of [4096, 65536]) {
    const src = g<Float64Array>(inp, `fft${n}_in`);
    const r = g<Float64Array>(ref, `fft${n}_out`);
    const d64 = Float64Array.from(src);
    new Fft(n, false).forward(d64);
    rows.push(cplxErr(`fft-f64 N=${n}`, d64, r));
    const d32 = Float32Array.from(src);
    new Fft(n, true).forward(d32);
    rows.push(cplxErr(`fft-f32 N=${n}`, d32, r));
  }

  const u8 = g<Uint8Array>(inp, 'iq_u8_in');
  const o8 = new Float32Array(u8.length);
  iqU8ToF32(u8, o8);
  rows.push(realErr('iq-u8 (RTL-SDR)', o8, g<Float64Array>(ref, 'iq_u8_out')));
  const i8 = g<Int8Array>(inp, 'iq_i8_in');
  iqI8ToF32(i8, o8);
  rows.push(realErr('iq-i8 (HackRF)', o8, g<Float64Array>(ref, 'iq_i8_out')));

  const fin = g<Float32Array>(inp, 'fir_in');
  const fo = new Float32Array(fin.length);
  new FirStream(g<Float64Array>(inp, 'fir_taps')).process(fin, fin.length / 2, fo);
  rows.push(cplxErr('fir-f32 63 taps', fo, g<Float64Array>(ref, 'fir_out')));
  // streaming in odd-sized blocks must equal one-shot processing
  const fs = new FirStream(g<Float64Array>(inp, 'fir_taps'));
  const fo2 = new Float32Array(fin.length);
  for (let s = 0, o = 0; s < fin.length / 2; ) {
    const nb = Math.min(1000 + 37 * (s % 7), fin.length / 2 - s);
    o += fs.process(fin.subarray(2 * s), nb, fo2.subarray(2 * o));
    s += nb;
  }
  rows.push(cplxErr('fir-f32 chunked==oneshot-ref', fo2, g<Float64Array>(ref, 'fir_out')));

  const din = g<Float32Array>(inp, 'dec_in');
  const dref = g<Float64Array>(ref, 'dec_out');
  const dout = new Float32Array(din.length / M);
  const nd = new FirStream(g<Float64Array>(inp, 'dec_taps'), M).process(din, din.length / 2, dout);
  if (nd * 2 !== dref.length) throw new Error(`decimator length ${nd} vs ${dref.length / 2}`);
  rows.push(cplxErr(`decim-f32 M=${M} ${g<Float64Array>(inp, 'dec_taps').length} taps`, dout, dref));

  const nin = g<Float32Array>(inp, 'nco_in');
  const nref = g<Float64Array>(ref, 'nco_out');
  const no = new Float32Array(nin.length);
  const nco = new Nco(f0);
  const blk = 131072;
  for (let s = 0; s < nin.length / 2; s += blk) nco.mixRecurrence(nin.subarray(2 * s, 2 * (s + blk)), blk, no.subarray(2 * s));
  rows.push(cplxErr('nco-recurrence f32 (resync per 131072)', no, nref));
  const nco2 = new Nco(f0);
  for (let s = 0; s < nin.length / 2; s += blk) nco2.mixExact(nin.subarray(2 * s, 2 * (s + blk)), blk, no.subarray(2 * s));
  rows.push(cplxErr('nco-exact f32', no, nref));

  const sin = g<Float32Array>(inp, 'spec_in');
  const ps = new PowerSpectrum(N);
  ps.accumulate(sin, sin.length / 2);
  const lin = new Float64Array(N);
  const db = new Float64Array(N);
  ps.finishLinear(lin);
  const ps2 = new PowerSpectrum(N);
  ps2.accumulate(sin, sin.length / 2);
  ps2.finishDb(db);
  const rl = realErr('spectrum linear', lin, g<Float64Array>(ref, 'spec_lin'));
  const rd = realErr('spectrum dB', db, g<Float64Array>(ref, 'spec_db'));
  rd.maxDb = rd.maxAbs;
  rows.push(rl, rd);
  return rows;
}

if (process.argv[1]?.endsWith('accuracy.ts')) {
  const rows = runAccuracy(process.argv[2] as string);
  writeFileSync(process.argv[3] as string, JSON.stringify(rows, null, 1));
  for (const r of rows) console.log(r.kernel.padEnd(44), r.maxAbs.toExponential(2), r.maxRelToPeak.toExponential(2), r.rmsRel.toExponential(2));
}
