/** FIR design (Kaiser windowed sinc) and streaming decimating FIR filters. */

function bessel0(x: number): number {
  let sum = 1;
  let term = 1;
  const q = (x * x) / 4;
  for (let k = 1; k < 80; k++) {
    term *= q / (k * k);
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return sum;
}

/** Kaiser beta for a stopband attenuation in dB (Kaiser 1974). */
export function kaiserBeta(attenDb: number): number {
  if (attenDb > 50) return 0.1102 * (attenDb - 8.7);
  if (attenDb > 21) return 0.5842 * (attenDb - 21) ** 0.4 + 0.07886 * (attenDb - 21);
  return 0;
}

/** Odd tap count for a Kaiser design with the given attenuation and transition width (Hz) at rateHz. */
export function kaiserTapCount(attenDb: number, transitionHz: number, rateHz: number): number {
  const dw = (2 * Math.PI * transitionHz) / rateHz;
  const n = Math.ceil((attenDb - 7.95) / (2.285 * dw)) + 1;
  return Math.max(3, n % 2 === 0 ? n + 1 : n);
}

/**
 * Low-pass windowed-sinc FIR with unity DC gain. cutoffHz is the -6 dB point; transitionHz is the width
 * between the passband edge and the stopband edge that the Kaiser window is sized for; attenDb the stopband
 * attenuation. Linear phase, odd length, group delay (length - 1) / 2 samples.
 */
export function designLowpass(cutoffHz: number, transitionHz: number, rateHz: number, attenDb: number): Float64Array {
  if (!(cutoffHz > 0) || !(transitionHz > 0) || !(rateHz > 0)) throw new RangeError('designLowpass: positive arguments required');
  const n = kaiserTapCount(attenDb, transitionHz, rateHz);
  const beta = kaiserBeta(attenDb);
  const m = (n - 1) / 2;
  const i0b = bessel0(beta);
  const fc = cutoffHz / rateHz;
  const h = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const t = i - m;
    const s = t === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * t) / (Math.PI * t);
    const r = m === 0 ? 0 : t / m;
    const w = bessel0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / i0b;
    h[i] = s * w;
    sum += h[i]!;
  }
  for (let i = 0; i < n; i++) h[i] = h[i]! / sum;
  return h;
}

export interface ComplexTaps {
  re: Float64Array;
  im: Float64Array;
}

/**
 * Complex band-pass FIR: a low-pass prototype with -6 dB half-width halfWidthHz shifted to centreHz. Unity gain at
 * the centre. Use a negative centre for the mirrored (lower) sideband.
 */
export function designComplexBandpass(
  centreHz: number,
  halfWidthHz: number,
  transitionHz: number,
  rateHz: number,
  attenDb: number,
): ComplexTaps {
  const h = designLowpass(halfWidthHz, transitionHz, rateHz, attenDb);
  const m = (h.length - 1) / 2;
  const re = new Float64Array(h.length);
  const im = new Float64Array(h.length);
  const w = (2 * Math.PI * centreHz) / rateHz;
  for (let i = 0; i < h.length; i++) {
    re[i] = h[i]! * Math.cos(w * (i - m));
    im[i] = h[i]! * Math.sin(w * (i - m));
  }
  return { re, im };
}

/** Complex frequency response magnitude of real taps at fHz. */
export function responseMagnitude(taps: ArrayLike<number>, fHz: number, rateHz: number): number {
  let re = 0;
  let im = 0;
  const w = (2 * Math.PI * fHz) / rateHz;
  for (let i = 0; i < taps.length; i++) {
    re += taps[i]! * Math.cos(w * i);
    im -= taps[i]! * Math.sin(w * i);
  }
  return Math.hypot(re, im);
}

/** Complex frequency response magnitude of complex taps at fHz. */
export function responseMagnitudeComplex(taps: ComplexTaps, fHz: number, rateHz: number): number {
  let re = 0;
  let im = 0;
  const w = (2 * Math.PI * fHz) / rateHz;
  for (let i = 0; i < taps.re.length; i++) {
    const c = Math.cos(w * i);
    const s = Math.sin(w * i);
    // (hr + j hi) * (c - j s)
    re += taps.re[i]! * c + taps.im[i]! * s;
    im += taps.im[i]! * c - taps.re[i]! * s;
  }
  return Math.hypot(re, im);
}

/** Grows buf to hold at least n values, keeping its contents (the filter state is stored at the front). */
function ensure(buf: Float64Array, n: number): Float64Array {
  if (buf.length >= n) return buf;
  const grown = new Float64Array(Math.max(n, buf.length * 2));
  grown.set(buf);
  return grown;
}

/** Streaming decimating FIR for a real stream. Output k uses the newest input sample index k * decim + decim - 1. */
export class DecimatingFir {
  readonly taps: number;
  readonly decim: number;
  private readonly hr: Float64Array;
  private buf: Float64Array;
  private cnt = 0;

  constructor(h: ArrayLike<number>, decim: number) {
    if (!Number.isInteger(decim) || decim < 1) throw new RangeError('decim must be a positive integer');
    this.taps = h.length;
    this.decim = decim;
    this.hr = new Float64Array(h.length);
    for (let i = 0; i < h.length; i++) this.hr[i] = h[h.length - 1 - i]!;
    this.buf = new Float64Array(h.length - 1 + 1024);
  }

  /** Group delay in input samples. */
  get delaySamples(): number {
    return (this.taps - 1) / 2;
  }

  reset(): void {
    this.buf.fill(0);
    this.cnt = 0;
  }

  /** Sets the decimation phase as if p input samples had already been consumed (the next output is at the end of a group). */
  setStreamPosition(p: number): void {
    this.cnt = ((p % this.decim) + this.decim) % this.decim;
  }

  /** Filters n input samples into out (which must hold ceil(n / decim) + 1 values). Returns the output count. */
  process(inp: ArrayLike<number>, n: number, out: Float64Array): number {
    const nt = this.taps;
    const h = this.hr;
    this.buf = ensure(this.buf, nt - 1 + n);
    const b = this.buf;
    for (let i = 0; i < n; i++) b[nt - 1 + i] = inp[i]!;
    let o = 0;
    for (let j = this.decim - 1 - this.cnt; j < n; j += this.decim) {
      let acc = 0;
      for (let m = 0; m < nt; m++) acc += h[m]! * b[j + m]!;
      out[o++] = acc;
    }
    this.cnt = (this.cnt + n) % this.decim;
    b.copyWithin(0, n, n + nt - 1);
    return o;
  }
}

/**
 * Streaming decimating FIR for an interleaved complex stream (I,Q pairs). Taps are real, or complex when imag is given.
 */
export class ComplexDecimatingFir {
  readonly taps: number;
  readonly decim: number;
  private readonly hr: Float64Array;
  private readonly hi: Float64Array | null;
  private buf: Float64Array;
  private cnt = 0;

  constructor(h: ArrayLike<number> | ComplexTaps, decim: number) {
    if (!Number.isInteger(decim) || decim < 1) throw new RangeError('decim must be a positive integer');
    const re = 're' in h ? h.re : h;
    const im = 're' in h ? h.im : null;
    this.taps = re.length;
    this.decim = decim;
    this.hr = new Float64Array(re.length);
    for (let i = 0; i < re.length; i++) this.hr[i] = re[re.length - 1 - i]!;
    if (im) {
      this.hi = new Float64Array(im.length);
      for (let i = 0; i < im.length; i++) this.hi[i] = im[im.length - 1 - i]!;
    } else this.hi = null;
    this.buf = new Float64Array(2 * (re.length - 1 + 1024));
  }

  get delaySamples(): number {
    return (this.taps - 1) / 2;
  }

  reset(): void {
    this.buf.fill(0);
    this.cnt = 0;
  }

  /** Sets the decimation phase as if p input samples had already been consumed (the next output is at the end of a group). */
  setStreamPosition(p: number): void {
    this.cnt = ((p % this.decim) + this.decim) % this.decim;
  }

  /** Filters n complex input samples (2n values) into out (2 * (ceil(n / decim) + 1) values). Returns the output count. */
  process(inp: Float64Array, n: number, out: Float64Array): number {
    const nt = this.taps;
    const hr = this.hr;
    const hi = this.hi;
    this.buf = ensure(this.buf, 2 * (nt - 1 + n));
    const b = this.buf;
    const base = 2 * (nt - 1);
    for (let i = 0; i < 2 * n; i++) b[base + i] = inp[i]!;
    let o = 0;
    for (let j = this.decim - 1 - this.cnt; j < n; j += this.decim) {
      let ar = 0;
      let ai = 0;
      let p = 2 * j;
      if (hi) {
        for (let m = 0; m < nt; m++, p += 2) {
          const xr = b[p]!;
          const xi = b[p + 1]!;
          const cr = hr[m]!;
          const ci = hi[m]!;
          ar += cr * xr - ci * xi;
          ai += cr * xi + ci * xr;
        }
      } else {
        for (let m = 0; m < nt; m++, p += 2) {
          const c = hr[m]!;
          ar += c * b[p]!;
          ai += c * b[p + 1]!;
        }
      }
      out[2 * o] = ar;
      out[2 * o + 1] = ai;
      o++;
    }
    this.cnt = (this.cnt + n) % this.decim;
    b.copyWithin(0, 2 * n, 2 * (n + nt - 1));
    return o;
  }
}
