/**
 * Independent TypeScript reference kernels. Written from API.md section 4.2 and the fixtures, not ported from the Rust crate.
 * Float32 processing is emulated with Math.fround at every storage and arithmetic step so results are f32-faithful;
 * NCO phase, spectrum accumulation and the optional high-precision FIR use f64.
 */
import { DspError, type IqData, type IqFormat, type WindowName } from '@rftk/dsp-types';

const f = Math.fround;

/** cs8 v/128, cs16 v/32768, cu8 (b-127.5)/127.5, cf32 unchanged. `out` holds interleaved I,Q, length >= data.length. */
export function convertIq(format: IqFormat, data: IqData, out: Float32Array): void {
  const n = data.length;
  switch (format) {
    case 'cf32':
      for (let i = 0; i < n; i++) out[i] = data[i] as number;
      return;
    case 'cs16':
      for (let i = 0; i < n; i++) out[i] = (data[i] as number) / 32768;
      return;
    case 'cs8':
      for (let i = 0; i < n; i++) out[i] = (data[i] as number) / 128;
      return;
    case 'cu8':
      for (let i = 0; i < n; i++) out[i] = ((data[i] as number) - 127.5) / 127.5;
      return;
  }
}

/** A finite double as [mantissa, exponent] with value = mantissa * 2^exponent exactly. */
function decompose(x: number): [bigint, number] {
  if (x === 0) return [0n, 0];
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, x);
  const hi = dv.getUint32(0);
  const lo = dv.getUint32(4);
  const sign = hi >>> 31 ? -1n : 1n;
  const e = (hi >>> 20) & 0x7ff;
  const frac = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  return e === 0 ? [sign * frac, -1074] : [sign * (frac | (1n << 52n)), e - 1075];
}

/** frac(phase0 + step * offset) with no rounding until the final conversion to a double in [0,1). */
export function exactPhase(phase0: number, step: number, offset: bigint): number {
  const [m0, e0] = decompose(phase0);
  const [m1, e1] = decompose(step);
  const s = Math.max(0, -e0, -e1);
  const one = 1n << BigInt(s);
  const a = m0 * (1n << BigInt(e0 + s));
  const b = m1 * (1n << BigInt(e1 + s)) * offset;
  let r = (a + b) % one;
  if (r < 0n) r += one;
  // Number(r) and 2 ** s overflow to Infinity for s > 1023 (subnormal steps): keep the top 60 bits instead.
  const v = s > 1000 ? Number(r >> BigInt(s - 60)) / 2 ** 60 : Number(r) / 2 ** s;
  return v >= 1 ? 0 : v;
}

/** y[n] = x[n] exp(+j 2 pi f n): f64 phase in cycles, wrapped to [0,1). To move +F Hz to DC use -F. */
export class Nco {
  private phase: number;
  constructor(
    private readonly step: number,
    private readonly phase0: number,
  ) {
    this.phase = phase0 - Math.floor(phase0);
  }
  reset(): void {
    this.phase = this.phase0 - Math.floor(this.phase0);
  }
  /**
   * Index-anchored phase: sets the phase to frac(phase0 + step * offset) in exact integer-rational arithmetic, where
   * `offset` is the sample distance from the phase reference (may be negative, may exceed 2^53). The result is what an
   * uninterrupted run would hold at that sample, free of the n*2^-53 accumulation drift.
   */
  setOffset(offset: bigint): void {
    this.phase = exactPhase(this.phase0, this.step, offset);
  }
  get phaseCycles(): number {
    return this.phase;
  }
  mix(buf: Float32Array, n: number): void {
    for (let i = 0; i < n; i++) {
      const th = 2 * Math.PI * this.phase;
      const c = Math.cos(th);
      const s = Math.sin(th);
      const xr = buf[2 * i] as number;
      const xi = buf[2 * i + 1] as number;
      buf[2 * i] = xr * c - xi * s;
      buf[2 * i + 1] = xr * s + xi * c;
      const p = this.phase + this.step;
      this.phase = p - Math.floor(p);
    }
  }
}

/** Streaming FIR + decimation, output m = y[m*D], zero history at segment start, phase carried across chunks. */
export class Fir {
  private readonly taps32: Float32Array;
  private readonly taps64: Float64Array;
  private readonly histLen: number;
  private readonly work: Float32Array;
  private untilNext = 0;
  constructor(
    taps: readonly number[],
    private readonly decimation: number,
    private readonly highPrecision: boolean,
    maxBlock: number,
  ) {
    this.taps32 = Float32Array.from(taps);
    this.taps64 = Float64Array.from(taps);
    this.histLen = taps.length - 1;
    this.work = new Float32Array(2 * (this.histLen + maxBlock));
  }
  /** Zeroes the history. `untilNext` is the index in the next input block of the first output (decimation resync). */
  reset(untilNext = 0): void {
    this.work.fill(0, 0, 2 * this.histLen);
    this.untilNext = untilNext;
  }
  process(input: Float32Array, n: number, out: Float32Array): number {
    const hl = this.histLen;
    const w = this.work;
    w.set(input.subarray(0, 2 * n), 2 * hl);
    const nt = hl + 1;
    let j = this.untilNext;
    let m = 0;
    while (j < n) {
      const base = hl + j;
      if (this.highPrecision) {
        let ar = 0;
        let ai = 0;
        for (let k = 0; k < nt; k++) {
          const h = this.taps64[k] as number;
          ar += h * (w[2 * (base - k)] as number);
          ai += h * (w[2 * (base - k) + 1] as number);
        }
        out[2 * m] = ar;
        out[2 * m + 1] = ai;
      } else {
        let ar = 0;
        let ai = 0;
        for (let k = 0; k < nt; k++) {
          const h = this.taps32[k] as number;
          ar = f(ar + f(h * (w[2 * (base - k)] as number)));
          ai = f(ai + f(h * (w[2 * (base - k) + 1] as number)));
        }
        out[2 * m] = ar;
        out[2 * m + 1] = ai;
      }
      m++;
      j += this.decimation;
    }
    this.untilNext = j - n;
    w.copyWithin(0, 2 * n, 2 * (n + hl));
    return m;
  }
}

export function windowCoefficients(name: WindowName, n: number): Float64Array {
  const w = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const t = (2 * Math.PI * k) / n;
    w[k] =
      name === 'rect'
        ? 1
        : name === 'hann'
          ? 0.5 - 0.5 * Math.cos(t)
          : 0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
  }
  return w;
}
export function enbwBins(w: Float64Array): number {
  let s = 0;
  let s2 = 0;
  for (const v of w) {
    s += v;
    s2 += v * v;
  }
  return (w.length * s2) / (s * s);
}

export const isPow2 = (n: number): boolean => Number.isInteger(n) && n >= 2 && (n & (n - 1)) === 0 && n <= 2 ** 30;

/** Independent radix-2 decimation-in-time FFT, f32-emulated. Rejects every non power-of-two size explicitly. */
export class Fft {
  private readonly n: number;
  private readonly cos: Float32Array;
  private readonly sin: Float32Array;
  private readonly rev: Uint32Array;
  constructor(n: number) {
    if (!isPow2(n)) throw new DspError('UnsupportedOperation', `ts radix-2 FFT supports power-of-two sizes only, got ${n}`);
    this.n = n;
    this.cos = new Float32Array(n / 2);
    this.sin = new Float32Array(n / 2);
    for (let k = 0; k < n / 2; k++) {
      this.cos[k] = Math.cos((2 * Math.PI * k) / n);
      this.sin[k] = -Math.sin((2 * Math.PI * k) / n);
    }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
  }
  /** In place forward transform, natural order, unnormalised. */
  forward(re: Float32Array, im: Float32Array): void {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i] as number;
      if (j > i) {
        const tr = re[i] as number;
        const ti = im[i] as number;
        re[i] = re[j] as number;
        im[i] = im[j] as number;
        re[j] = tr;
        im[j] = ti;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const stride = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * stride] as number;
          const wi = this.sin[k * stride] as number;
          const a = start + k;
          const b = a + half;
          const br = re[b] as number;
          const bi = im[b] as number;
          const tr = f(f(br * wr) - f(bi * wi));
          const ti = f(f(br * wi) + f(bi * wr));
          const ar = re[a] as number;
          const ai = im[a] as number;
          re[b] = f(ar - tr);
          im[b] = f(ai - ti);
          re[a] = f(ar + tr);
          im[a] = f(ai + ti);
        }
      }
    }
  }
}

export interface SpectrumOut {
  framesAveraged: number;
  firstIndex: bigint;
  lastIndex: bigint;
  dbfs: Float32Array;
}

/** Windowed FFT, P_k = |FFT(w x)|^2/(sum w)^2, f64 linear accumulation over `averages` frames, one conversion to dBFS. */
export class Spectrum {
  private readonly fft: Fft;
  private readonly win: Float32Array;
  private readonly invSumW2: number;
  private readonly re: Float32Array;
  private readonly im: Float32Array;
  private readonly acc: Float64Array;
  private fill = 0;
  private frames = 0;
  private firstDec = 0n;
  constructor(
    private readonly n: number,
    window: WindowName,
    private readonly averages: number,
  ) {
    this.fft = new Fft(n);
    const w = windowCoefficients(window, n);
    let sw = 0;
    for (const v of w) sw += v;
    this.invSumW2 = 1 / (sw * sw);
    this.win = Float32Array.from(w);
    this.re = new Float32Array(n);
    this.im = new Float32Array(n);
    this.acc = new Float64Array(n);
  }
  reset(): void {
    this.fill = 0;
    this.frames = 0;
    this.acc.fill(0);
  }
  /** Unfinished work that a reset would discard: complete FFT frames accumulated toward an average, and samples of the open window. */
  pending(): { fftFrames: number; windowSamples: number } {
    return { fftFrames: this.frames, windowSamples: this.fill };
  }
  /** `firstIndex` is the decimated index of data's first sample. */
  push(data: Float32Array, count: number, firstIndex: bigint, emit: (o: SpectrumOut) => void): void {
    for (let i = 0; i < count; i++) {
      const idx = firstIndex + BigInt(i);
      if (this.fill === 0 && this.frames === 0) this.firstDec = idx;
      const w = this.win[this.fill] as number;
      this.re[this.fill] = f((data[2 * i] as number) * w);
      this.im[this.fill] = f((data[2 * i + 1] as number) * w);
      this.fill++;
      if (this.fill === this.n) {
        this.fft.forward(this.re, this.im);
        for (let k = 0; k < this.n; k++) {
          const a = this.re[k] as number;
          const b = this.im[k] as number;
          this.acc[k] = (this.acc[k] as number) + (a * a + b * b) * this.invSumW2;
        }
        this.fill = 0;
        this.frames++;
        if (this.frames === this.averages) {
          const db = new Float32Array(this.n);
          for (let k = 0; k < this.n; k++) db[k] = 10 * Math.log10(Math.max((this.acc[k] as number) / this.frames, 1e-30));
          emit({ framesAveraged: this.frames, firstIndex: this.firstDec, lastIndex: idx, dbfs: db });
          this.frames = 0;
          this.acc.fill(0);
        }
      }
    }
  }
}
