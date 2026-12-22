/**
 * Passband roll-off across the captured span, from the measured tables, as a linear-phase FIR (real, symmetric taps
 * applied to I and Q alike, delay (taps - 1) / 2 samples).
 *
 * Design: the target magnitude (interpolated linearly in dB between the table points, symmetric about the centre) is
 * sampled on a dense grid, the zero-phase impulse response is its inverse cosine transform, truncated with a Hann
 * window and scaled so the mean power gain over +-10 % of Nyquist (the measurement's reference band) is 1.
 */
import type { PassbandTable } from './types.js';

/** Target response (dB) at a fraction of Nyquist (0..1) for a sample rate, interpolating between tables in rate. */
export function passbandTargetDb(tables: readonly PassbandTable[], sampleRateHz: number, fraction: number): number {
  if (tables.length === 0) return 0;
  const sorted = [...tables].sort((a, b) => a.sampleRateHz - b.sampleRateHz);
  const at = (t: PassbandTable) => interp(t.fractionOfNyquist, t.responseDb, Math.min(1, Math.abs(fraction)));
  const first = sorted[0] as PassbandTable;
  const last = sorted[sorted.length - 1] as PassbandTable;
  if (sampleRateHz <= first.sampleRateHz) return at(first);
  if (sampleRateHz >= last.sampleRateHz) return at(last);
  for (let i = 1; i < sorted.length; i++) {
    const b = sorted[i] as PassbandTable;
    if (sampleRateHz <= b.sampleRateHz) {
      const a = sorted[i - 1] as PassbandTable;
      const t = (sampleRateHz - a.sampleRateHz) / (b.sampleRateHz - a.sampleRateHz);
      return at(a) + t * (at(b) - at(a));
    }
  }
  return at(last);
}

function interp(xs: readonly number[], ys: readonly number[], x: number): number {
  if (x <= (xs[0] as number)) return ys[0] as number;
  for (let i = 1; i < xs.length; i++) {
    const x1 = xs[i] as number;
    if (x <= x1) {
      const x0 = xs[i - 1] as number;
      const y0 = ys[i - 1] as number;
      return y0 + ((x - x0) / (x1 - x0)) * ((ys[i] as number) - y0);
    }
  }
  return ys[ys.length - 1] as number;
}

/** Zero-phase amplitude response of symmetric taps at normalised frequency nu (cycles per sample). */
export function firResponse(taps: Float64Array, nu: number): number {
  const mid = (taps.length - 1) / 2;
  let s = 0;
  for (let k = 0; k < taps.length; k++) s += (taps[k] as number) * Math.cos(2 * Math.PI * nu * (k - mid));
  return s;
}

/** Design the passband FIR for a sample rate. `length` must be odd and at least 3. */
export function designPassbandFir(tables: readonly PassbandTable[], sampleRateHz: number, length = 63): Float64Array {
  if (!Number.isInteger(length) || length < 3 || length % 2 === 0) throw new RangeError('FIR length must be an odd integer >= 3');
  const grid = 4096;
  const amp = new Float64Array(grid);
  for (let m = 0; m < grid; m++) {
    const nu = m / grid - 0.5;
    amp[m] = 10 ** (passbandTargetDb(tables, sampleRateHz, Math.abs(nu) / 0.5) / 20);
  }
  const mid = (length - 1) / 2;
  const h = new Float64Array(length);
  for (let k = 0; k < length; k++) {
    const d = k - mid;
    let s = 0;
    for (let m = 0; m < grid; m++) s += (amp[m] as number) * Math.cos(2 * Math.PI * (m / grid - 0.5) * d);
    const w = 0.5 * (1 + Math.cos((2 * Math.PI * d) / (length + 1)));
    h[k] = (s / grid) * w;
  }
  // Reference: mean power gain over |nu| <= 0.05 (+-10 % of Nyquist).
  let p = 0;
  const nRef = 41;
  for (let i = 0; i < nRef; i++) {
    const r = firResponse(h, -0.05 + (0.1 * i) / (nRef - 1));
    p += r * r;
  }
  const scale = 1 / Math.sqrt(p / nRef);
  for (let k = 0; k < length; k++) h[k] = (h[k] as number) * scale;
  return h;
}

/** Sum of squared taps: the power gain for white noise. */
export function noisePowerGain(taps: Float64Array): number {
  let s = 0;
  for (let k = 0; k < taps.length; k++) s += (taps[k] as number) ** 2;
  return s;
}

/** Streaming complex FIR with real taps; output sample n depends only on inputs up to n, whatever the block sizes. */
export class StreamingFir {
  readonly taps: Float64Array;
  private history_: Float64Array;
  private work_: Float64Array = new Float64Array(0);

  constructor(taps: Float64Array) {
    this.taps = taps;
    this.history_ = new Float64Array(2 * (taps.length - 1));
  }

  /** Filters `n` complex samples of `input` (interleaved) into `output` (may be the same array). */
  process(input: Float64Array, output: Float64Array, n: number): void {
    const L = this.taps.length;
    const hl = 2 * (L - 1);
    const need = hl + 2 * n;
    if (this.work_.length < need) this.work_ = new Float64Array(need);
    const w = this.work_;
    w.set(this.history_, 0);
    for (let i = 0; i < 2 * n; i++) w[hl + i] = input[i] as number;
    const h = this.taps;
    for (let j = 0; j < n; j++) {
      let re = 0;
      let im = 0;
      const base = 2 * (j + L - 1);
      for (let k = 0; k < L; k++) {
        const c = h[k] as number;
        re += c * (w[base - 2 * k] as number);
        im += c * (w[base - 2 * k + 1] as number);
      }
      output[2 * j] = re;
      output[2 * j + 1] = im;
    }
    for (let i = 0; i < hl; i++) this.history_[i] = w[2 * n + i] as number;
  }

  reset(): void {
    this.history_.fill(0);
  }
}
