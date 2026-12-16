// Optimized pure-TypeScript kernels. All complex data is interleaved [re, im, re, im, ...].
// Hot loops take preallocated outputs; nothing here allocates per call.

/** RTL-SDR offset-binary uint8 to float32: (b - 127.5) / 127.5. Output length = input length (interleaved I,Q). */
const U8_LUT = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) t[i] = (i - 127.5) / 127.5;
  return t;
})();
export function iqU8ToF32(src: Uint8Array, dst: Float32Array, n: number = src.length): void {
  const lut = U8_LUT;
  for (let i = 0; i < n; i++) dst[i] = lut[src[i] as number] as number;
}
/** HackRF signed int8 to float32: b / 128. */
export function iqI8ToF32(src: Int8Array, dst: Float32Array, n: number = src.length): void {
  for (let i = 0; i < n; i++) dst[i] = (src[i] as number) * 0.0078125;
}

type CArr = Float32Array | Float64Array;

/** In-place radix-2 decimation-in-time complex FFT, X[k] = sum x[n] exp(-j 2 pi k n / N). Per-stage contiguous twiddles. */
export class Fft {
  readonly n: number;
  private rev: Uint32Array;
  private tw: CArr;
  private stageOff: number[] = [];
  constructor(n: number, readonly isF32: boolean) {
    if (n < 2 || (n & (n - 1)) !== 0) throw new Error('n must be a power of two');
    this.n = n;
    const bits = Math.log2(n);
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r >>> 0;
    }
    this.tw = isF32 ? new Float32Array(2 * n) : new Float64Array(2 * n);
    let off = 0;
    for (let size = 2; size <= n; size <<= 1) {
      this.stageOff.push(off);
      const half = size >> 1;
      for (let j = 0; j < half; j++) {
        const a = (-2 * Math.PI * j) / size;
        this.tw[off + 2 * j] = Math.cos(a);
        this.tw[off + 2 * j + 1] = Math.sin(a);
      }
      off += 2 * half;
    }
  }
  /** d has length >= 2n; transforms the first n complex values in place. */
  forward(d: CArr, base = 0): void {
    const n = this.n;
    const rev = this.rev;
    for (let i = 0; i < n; i++) {
      const j = rev[i] as number;
      if (j > i) {
        const a = base + 2 * i;
        const b = base + 2 * j;
        const tr = d[a] as number;
        const ti = d[a + 1] as number;
        d[a] = d[b] as number;
        d[a + 1] = d[b + 1] as number;
        d[b] = tr;
        d[b + 1] = ti;
      }
    }
    // stage 1 (size 2): twiddle is 1
    for (let i = 0; i < n; i += 2) {
      const a = base + 2 * i;
      const ar = d[a] as number;
      const ai = d[a + 1] as number;
      const br = d[a + 2] as number;
      const bi = d[a + 3] as number;
      d[a] = ar + br;
      d[a + 1] = ai + bi;
      d[a + 2] = ar - br;
      d[a + 3] = ai - bi;
    }
    const tw = this.tw;
    let s = 1;
    for (let size = 4; size <= n; size <<= 1, s++) {
      const half = size >> 1;
      const off = this.stageOff[s] as number;
      for (let i = 0; i < n; i += size) {
        for (let j = 0; j < half; j++) {
          const a = base + 2 * (i + j);
          const b = a + size;
          const wr = tw[off + 2 * j] as number;
          const wi = tw[off + 2 * j + 1] as number;
          const xr = d[b] as number;
          const xi = d[b + 1] as number;
          const tr = xr * wr - xi * wi;
          const ti = xr * wi + xi * wr;
          const ar = d[a] as number;
          const ai = d[a + 1] as number;
          d[a] = ar + tr;
          d[a + 1] = ai + ti;
          d[b] = ar - tr;
          d[b + 1] = ai - ti;
        }
      }
    }
  }
}

/** Streaming FIR with real taps on complex float32 data, optional decimation. Doubled circular buffer: the newest T samples are always contiguous. */
export class FirStream {
  readonly decim: number;
  private rtaps: Float64Array; // reversed, zero padded at the oldest end to a multiple of 4
  private t: number;
  private buf: Float32Array;
  private p = 0;
  private ph = 0;
  constructor(taps: ArrayLike<number>, decim = 1) {
    this.decim = decim;
    const t0 = taps.length;
    this.t = (t0 + 3) & ~3;
    this.rtaps = new Float64Array(this.t);
    for (let j = 0; j < t0; j++) this.rtaps[this.t - t0 + j] = taps[t0 - 1 - j] as number;
    this.buf = new Float32Array(4 * this.t);
  }
  reset(): void {
    this.buf.fill(0);
    this.p = 0;
    this.ph = 0;
  }
  /** Processes nIn complex samples; returns the number of complex outputs written. Output n is at input index n*decim (matches lfilter()[::decim]). */
  process(src: Float32Array, nIn: number, dst: Float32Array): number {
    const t = this.t;
    const buf = this.buf;
    const r = this.rtaps;
    const m = this.decim;
    let p = this.p;
    let ph = this.ph;
    let o = 0;
    for (let i = 0; i < nIn; i++) {
      p = p + 1 === t ? 0 : p + 1;
      const re = src[2 * i] as number;
      const im = src[2 * i + 1] as number;
      buf[2 * p] = re;
      buf[2 * p + 1] = im;
      buf[2 * (p + t)] = re;
      buf[2 * (p + t) + 1] = im;
      if (ph === 0) {
        let sr0 = 0;
        let si0 = 0;
        let sr1 = 0;
        let si1 = 0;
        let idx = 2 * (p + 1);
        for (let j = 0; j < t; j += 4) {
          const c0 = r[j] as number;
          const c1 = r[j + 1] as number;
          const c2 = r[j + 2] as number;
          const c3 = r[j + 3] as number;
          sr0 += c0 * (buf[idx] as number) + c2 * (buf[idx + 4] as number);
          si0 += c0 * (buf[idx + 1] as number) + c2 * (buf[idx + 5] as number);
          sr1 += c1 * (buf[idx + 2] as number) + c3 * (buf[idx + 6] as number);
          si1 += c1 * (buf[idx + 3] as number) + c3 * (buf[idx + 7] as number);
          idx += 8;
        }
        dst[2 * o] = sr0 + sr1;
        dst[2 * o + 1] = si0 + si1;
        o++;
      }
      ph = ph + 1 === m ? 0 : ph + 1;
    }
    this.p = p;
    this.ph = ph;
    return o;
  }
}

/** Frequency translation y[n] = x[n] exp(j 2 pi f n), f in cycles per sample. Phase kept in float64. */
export class Nco {
  private phase = 0; // cycles, [0,1)
  private readonly f: number;
  private readonly cd: number;
  private readonly sd: number;
  constructor(freqCyclesPerSample: number) {
    this.f = freqCyclesPerSample;
    this.cd = Math.cos(2 * Math.PI * this.f);
    this.sd = Math.sin(2 * Math.PI * this.f);
  }
  reset(): void {
    this.phase = 0;
  }
  /** Recurrence rotator, resynchronised to exact sin/cos at the start of each call. */
  mixRecurrence(src: Float32Array, nIn: number, dst: Float32Array): void {
    const w = 2 * Math.PI * this.phase;
    let c = Math.cos(w);
    let s = Math.sin(w);
    const cd = this.cd;
    const sd = this.sd;
    for (let i = 0; i < nIn; i++) {
      const xr = src[2 * i] as number;
      const xi = src[2 * i + 1] as number;
      dst[2 * i] = xr * c - xi * s;
      dst[2 * i + 1] = xr * s + xi * c;
      const nc = c * cd - s * sd;
      s = c * sd + s * cd;
      c = nc;
    }
    this.advance(nIn);
  }
  /** Exact Math.cos/Math.sin per sample (accuracy reference path). */
  mixExact(src: Float32Array, nIn: number, dst: Float32Array): void {
    for (let i = 0; i < nIn; i++) {
      let ph = this.phase + this.f * i;
      ph -= Math.floor(ph);
      const w = 2 * Math.PI * ph;
      const c = Math.cos(w);
      const s = Math.sin(w);
      const xr = src[2 * i] as number;
      const xi = src[2 * i + 1] as number;
      dst[2 * i] = xr * c - xi * s;
      dst[2 * i + 1] = xr * s + xi * c;
    }
    this.advance(nIn);
  }
  private advance(n: number): void {
    const ph = this.phase + this.f * n;
    this.phase = ph - Math.floor(ph);
  }
}

/** Windowed power spectrum, averaged over frames. P[k] = mean_frames |FFT(w x)[k]|^2 / (sum w)^2, FFT bin order. */
export class PowerSpectrum {
  readonly n: number;
  private fft: Fft;
  private win: Float32Array;
  private work: Float32Array;
  readonly acc: Float64Array;
  private frames = 0;
  private sumW = 0;
  constructor(n: number) {
    this.n = n;
    this.fft = new Fft(n, true);
    this.win = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); // periodic Hann (scipy get_window('hann'))
      this.sumW += this.win[i] as number;
    }
    this.work = new Float32Array(2 * n);
    this.acc = new Float64Array(n);
  }
  reset(): void {
    this.acc.fill(0);
    this.frames = 0;
  }
  /** Consumes floor(nIn / n) frames from src. */
  accumulate(src: Float32Array, nIn: number): void {
    const n = this.n;
    const w = this.win;
    const wk = this.work;
    const acc = this.acc;
    for (let f = 0; f + n <= nIn; f += n) {
      const b = 2 * f;
      for (let i = 0; i < n; i++) {
        const wi = w[i] as number;
        wk[2 * i] = (src[b + 2 * i] as number) * wi;
        wk[2 * i + 1] = (src[b + 2 * i + 1] as number) * wi;
      }
      this.fft.forward(wk);
      for (let i = 0; i < n; i++) {
        const re = wk[2 * i] as number;
        const im = wk[2 * i + 1] as number;
        acc[i] = (acc[i] as number) + re * re + im * im;
      }
      this.frames++;
    }
  }
  /** Writes the averaged spectrum in dB (10 log10, floor 1e-30) and resets the accumulator. */
  finishDb(dst: Float64Array): void {
    const k = 1 / (this.frames * this.sumW * this.sumW);
    for (let i = 0; i < this.n; i++) dst[i] = 10 * Math.log10(Math.max((this.acc[i] as number) * k, 1e-30));
    this.reset();
  }
  /** Linear averaged power into dst (same normalisation as finishDb). */
  finishLinear(dst: Float64Array): void {
    const k = 1 / (this.frames * this.sumW * this.sumW);
    for (let i = 0; i < this.n; i++) dst[i] = (this.acc[i] as number) * k;
    this.reset();
  }
}
