/**
 * Signal measurements over a whole record of interleaved f32 IQ (Experimental). Twin of crates/rftk-dsp/src/measure.rs: the same
 * algorithms (research/dsp-engine/MISSING-METRICS.md), f64 throughout, results in cycles per sample. Checked against the reference
 * fixtures and the Python-generated vectors in test/vectors/measure-vectors.json.
 */
import { DspError } from '@rftk/dsp-types';
import { bh4, estimateTones, fft64 } from './estimator.js';

const TWO_PI = 2 * Math.PI;

export const MEASURE_KIND = { tonePhase: 1, am: 2, fm: 3, jumps: 4, digital: 5, qpskCarrier: 6 } as const;
export const MAX_JUMPS = 1024;
/** Largest result vector any kind returns (jumps: 1 + 2 per event). */
export const MAX_MEASURE_OUT = 1 + 2 * MAX_JUMPS;

const bad = (m: string): never => {
  throw new DspError('InvalidParameter', m);
};

const wrapPi = (x: number): number => {
  const r = x - TWO_PI * Math.round(x / TWO_PI);
  return r >= Math.PI ? r - TWO_PI : r < -Math.PI ? r + TWO_PI : r;
};

interface Rec {
  re: Float64Array;
  im: Float64Array;
}

function load(iq: Float32Array, minSamples: number): Rec {
  if (iq.length % 2 !== 0) throw new DspError('MalformedFrame', 'interleaved IQ must hold whole complex samples');
  const n = iq.length / 2;
  if (n < minSamples) bad(`need at least ${minSamples} samples, got ${n}`);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = iq[2 * i] as number;
    const b = iq[2 * i + 1] as number;
    if (!Number.isFinite(a) || !Number.isFinite(b)) bad('samples must be finite');
    re[i] = a;
    im[i] = b;
  }
  return { re, im };
}

/** Windowed DTFT amplitude sum(x w e^{-j 2 pi f n}) / sum(w); f in cycles per sample. Phase is reduced before the trig call. */
function dtft(re: ArrayLike<number>, im: ArrayLike<number>, w: Float64Array, wsum: number, f: number): [number, number] {
  let sr = 0;
  let si = 0;
  for (let i = 0; i < w.length; i++) {
    const p = f * i;
    const a = -TWO_PI * (p - Math.round(p));
    const wc = (w[i] as number) * Math.cos(a);
    const ws = (w[i] as number) * Math.sin(a);
    sr += (re[i] as number) * wc - (im[i] as number) * ws;
    si += (re[i] as number) * ws + (im[i] as number) * wc;
  }
  return [sr / wsum, si / wsum];
}

/** Golden-section maximum of the windowed |DTFT| on [f0 - half, f0 + half]. */
function refine(re: ArrayLike<number>, im: ArrayLike<number>, w: Float64Array, wsum: number, f0: number, half: number): number {
  const gr = (Math.sqrt(5) - 1) / 2;
  const mag = (f: number): number => {
    const [a, b] = dtft(re, im, w, wsum, f);
    return a * a + b * b;
  };
  let lo = f0 - half;
  let hi = f0 + half;
  let c = hi - gr * (hi - lo);
  let d = lo + gr * (hi - lo);
  let fc = mag(c);
  let fd = mag(d);
  for (let it = 0; it < 60; it++) {
    if (fc > fd) {
      hi = d;
      d = c;
      fd = fc;
      c = hi - gr * (hi - lo);
      fc = mag(c);
    } else {
      lo = c;
      c = d;
      fc = fd;
      d = lo + gr * (hi - lo);
      fd = mag(d);
    }
  }
  return (lo + hi) / 2;
}

const nextPow2 = (n: number): number => 2 ** Math.ceil(Math.log2(n));
const sum = (v: ArrayLike<number>): number => {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] as number;
  return s;
};

/** Power spectrum of the zero-padded windowed record on m bins (m a power of two, m >= n). */
function powerSpectrum(re: ArrayLike<number>, im: ArrayLike<number>, w: Float64Array, m: number): Float64Array {
  const fr = new Float64Array(m);
  const fi = new Float64Array(m);
  for (let i = 0; i < re.length; i++) {
    fr[i] = (re[i] as number) * (w[i] as number);
    fi[i] = (im[i] as number) * (w[i] as number);
  }
  fft64(fr, fi);
  const p = new Float64Array(m);
  for (let k = 0; k < m; k++) p[k] = (fr[k] as number) ** 2 + (fi[k] as number) ** 2;
  return p;
}

/** Strongest bin among [lo, hi), as signed cycles per sample in (-0.5, 0.5]. */
function peakCps(p: Float64Array, lo: number, hi: number): number {
  const m = p.length;
  let kb = lo;
  for (let k = lo; k < Math.min(hi, m); k++) if ((p[k] as number) > (p[kb] as number)) kb = k;
  return (kb <= m / 2 ? kb : kb - m) / m;
}

const db20 = (a: number): number => 20 * Math.log10(Math.max(a, 1e-300));

/** Frequency (cycles per sample), amplitude and phase at sample 0 of the dominant tone (joint-ml fit). */
export function tonePhase(iq: Float32Array): { freqCps: number; amplitude: number; phaseRad: number } {
  const e = estimateTones(iq, 1);
  const re = e.ampRe[0] as number;
  const im = e.ampIm[0] as number;
  return { freqCps: e.freqsCyclesPerSample[0] as number, amplitude: Math.hypot(re, im), phaseRad: Math.atan2(im, re) };
}

export interface AmMeasurement {
  carrierCps: number;
  carrierDbfs: number;
  modIndex: number;
  modFreqCps: number;
  sidebandDbc: number;
}

/** AM `A (1 + m cos(2 pi fm n)) exp(j 2 pi fc n)`: carrier line, `m` from the envelope, sidebands against the carrier. */
export function am(iq: Float32Array): AmMeasurement {
  const r = load(iq, 256);
  const n = r.re.length;
  const w = bh4(n);
  const wsum = sum(w);
  const m = nextPow2(n);
  const fc0 = peakCps(powerSpectrum(r.re, r.im, w, m), 0, m);
  const fc = refine(r.re, r.im, w, wsum, fc0, 1.5 / m);
  const env = new Float64Array(n);
  for (let i = 0; i < n; i++) env[i] = Math.hypot(r.re[i] as number, r.im[i] as number);
  const mean = sum(env) / n;
  const d = env.map((v) => v - mean);
  const zero = new Float64Array(n);
  const fm0 = peakCps(powerSpectrum(d, zero, w, m), 3, m / 2);
  const fm = refine(d, zero, w, wsum, fm0, 1.5 / m);
  const [ar, ai] = dtft(d, zero, w, wsum, fm);
  const amp = (f: number): number => {
    const [a, b] = dtft(r.re, r.im, w, wsum, f);
    return Math.hypot(a, b);
  };
  const c = amp(fc);
  const u = amp(fc + fm);
  const l = amp(fc - fm);
  return {
    carrierCps: fc,
    carrierDbfs: db20(c),
    modIndex: (2 * Math.hypot(ar, ai)) / mean,
    modFreqCps: fm,
    sidebandDbc: db20((u + l) / 2 / c),
  };
}

/** Phase increments of consecutive samples, in cycles per sample (each in [-0.5, 0.5]). */
function increments(r: Rec): Float64Array {
  const out = new Float64Array(r.re.length - 1);
  for (let k = 1; k < r.re.length; k++) {
    const a = (r.re[k] as number) * (r.re[k - 1] as number) + (r.im[k] as number) * (r.im[k - 1] as number);
    const b = (r.im[k] as number) * (r.re[k - 1] as number) - (r.re[k] as number) * (r.im[k - 1] as number);
    out[k - 1] = Math.atan2(b, a) / TWO_PI;
  }
  return out;
}

export interface FmMeasurement {
  carrierCps: number;
  modFreqCps: number;
  peakDeviationCps: number;
  beta: number;
  /** Line powers in dBFS at fc + k fm, k = -5..5. */
  linesDbfs: number[];
}

/**
 * Constant-envelope FM: sinusoid fit to the instantaneous frequency (phase increment), then the 11 lines at fc + k fm.
 *
 * Single-tone estimator: it assumes one modulating tone. On a multiplex broadcast FM signal (mono audio, 19 kHz stereo pilot,
 * 38 kHz DSB-SC stereo difference, RDS) it measures the dominant tone, which is normally the 19 kHz pilot, so `peakDeviationCps`
 * is the pilot deviation and not the peak deviation of the station.
 */
export function fm(iq: Float32Array): FmMeasurement {
  const r = load(iq, 256);
  const n = r.re.length;
  const inc = increments(r);
  const mean = sum(inc) / inc.length;
  const d = inc.map((v) => v - mean);
  const zero = new Float64Array(d.length);
  const wd = bh4(d.length);
  const wdsum = sum(wd);
  const m = nextPow2(d.length);
  const fm0 = peakCps(powerSpectrum(d, zero, wd, m), 3, m / 2);
  const fmod = refine(d, zero, wd, wdsum, fm0, 1.5 / m);
  const [fc, dev] = fitSinusoid(inc, fmod);
  const w = bh4(n);
  const wsum = sum(w);
  const lines: number[] = [];
  for (let k = -5; k <= 5; k++) {
    const [a, b] = dtft(r.re, r.im, w, wsum, fc + k * fmod);
    lines.push(db20(Math.hypot(a, b)));
  }
  return { carrierCps: fc, modFreqCps: fmod, peakDeviationCps: dev, beta: dev / fmod, linesDbfs: lines };
}

/** Least-squares fit of offset + a cos + b sin at frequency f (cycles per sample): [offset, amplitude]. Unbiased for non-integer periods. */
function fitSinusoid(x: ArrayLike<number>, f: number): [number, number] {
  const n = x.length;
  let c = 0,
    s = 0,
    cc = 0,
    ss = 0,
    cs = 0,
    x0 = 0,
    xc = 0,
    xs = 0;
  for (let i = 0; i < n; i++) {
    const ph = 2 * Math.PI * f * i;
    const ci = Math.cos(ph),
      si = Math.sin(ph),
      xi = x[i] as number;
    c += ci;
    s += si;
    cc += ci * ci;
    ss += si * si;
    cs += ci * si;
    x0 += xi;
    xc += xi * ci;
    xs += xi * si;
  }
  const a = [
    [n, c, s],
    [c, cc, cs],
    [s, cs, ss],
  ];
  const b = [x0, xc, xs];
  const sol = solve3(a, b);
  return [sol[0] as number, Math.hypot(sol[1] as number, sol[2] as number)];
}

function solve3(a: number[][], b: number[]): number[] {
  const m = a.map((r, i) => [...r, b[i] as number]);
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs((m[r] as number[])[i] as number) > Math.abs((m[p] as number[])[i] as number)) p = r;
    [m[i], m[p]] = [m[p] as number[], m[i] as number[]];
    const mi = m[i] as number[];
    for (let r = i + 1; r < 3; r++) {
      const mr = m[r] as number[];
      const k = (mr[i] as number) / (mi[i] as number);
      for (let c2 = i; c2 < 4; c2++) mr[c2] = (mr[c2] as number) - k * (mi[c2] as number);
    }
  }
  const x = [0, 0, 0];
  for (let i = 2; i >= 0; i--) {
    const mi = m[i] as number[];
    let v = mi[3] as number;
    for (let c2 = i + 1; c2 < 3; c2++) v -= (mi[c2] as number) * (x[c2] as number);
    x[i] = v / (mi[i] as number);
  }
  return x;
}

function median(v: Float64Array): number {
  const s = Float64Array.from(v).sort();
  const n = s.length;
  return n % 2 === 1 ? (s[(n - 1) / 2] as number) : ((s[n / 2 - 1] as number) + (s[n / 2] as number)) / 2;
}

export interface Jump {
  /** First sample after the break. */
  index: number;
  /** Phase step in radians, wrapped to [-pi, pi). */
  stepRad: number;
}

/**
 * Phase steps in a tone. An increment is flagged when it departs from the median increment by more than
 * max(0.1 rad, 10 robust sigma) (or `thresholdRad` when positive); consecutive flagged increments form one event whose step is their
 * sum. Steps below the threshold are not detected.
 */
export function jumps(iq: Float32Array, thresholdRad = 0): Jump[] {
  const r = load(iq, 8);
  const inc = increments(r);
  const med = median(inc);
  const res = inc.map((v) => wrapPi(TWO_PI * (v - med)));
  const sigma = 1.4826 * median(res.map(Math.abs));
  const thr = thresholdRad > 0 ? thresholdRad : Math.max(10 * sigma, 0.1);
  const out: Jump[] = [];
  let k = 0;
  while (k < res.length) {
    if (Math.abs(res[k] as number) > thr) {
      const start = k;
      let s = 0;
      while (k < res.length && Math.abs(res[k] as number) > thr) s += res[k++] as number;
      out.push({ index: start + 1, stepRad: wrapPi(s) });
    } else k++;
  }
  if (out.length > MAX_JUMPS) throw new DspError('ResourceLimitExceeded', `more than ${MAX_JUMPS} discontinuities`);
  return out;
}

/** What a receiver is told about the transmission (reference README, "Result interface"). */
export interface DigitalConfig {
  bitsPerSymbol: number;
  /** Amplitude and Gray-coded bit-group label (most significant bit first) of each per-axis level. */
  levels: { amp: number; label: number }[];
  samplesPerSymbol: number;
  /** Index into the full convolution conv(rx, taps) of symbol 0. */
  firstSymbolIndex: number;
  nSymbols: number;
  /** Known transmit gain: amplitude of a unit-power constellation point at the symbol instant. */
  txGain: number;
  taps: ArrayLike<number>;
  /** One 0/1 per transmitted bit (nSymbols x bitsPerSymbol). Absent for the carrier kernel. */
  bits?: ArrayLike<number>;
}

/** Flat layout shared with the Rust crate: [bps, nLevels, (amp, label) x nLevels, sps, firstIndex, nSymbols, gain, nTaps, taps.., bits..]. */
export function packDigitalConfig(c: DigitalConfig): Float64Array {
  const v: number[] = [c.bitsPerSymbol, c.levels.length];
  for (const l of c.levels) v.push(l.amp, l.label);
  v.push(c.samplesPerSymbol, c.firstSymbolIndex, c.nSymbols, c.txGain, c.taps.length);
  for (let i = 0; i < c.taps.length; i++) v.push(c.taps[i] as number);
  const bits = c.bits ?? [];
  for (let i = 0; i < bits.length; i++) v.push(bits[i] as number);
  return Float64Array.from(v);
}

export function unpackDigitalConfig(p: ArrayLike<number>): DigitalConfig {
  const take = (i: number): number => {
    const v = p[i];
    if (v === undefined || !Number.isFinite(v)) return bad('digital parameters are truncated or not finite');
    return v;
  };
  const int = (i: number): number => {
    const v = take(i);
    if (v < 0 || !Number.isInteger(v) || v > 1e9) return bad('digital parameter must be a non-negative integer');
    return v;
  };
  const bps = int(0);
  const nl = int(1);
  if (bps < 1 || bps > 8 || nl < 2 || nl > 16) bad('bitsPerSymbol must be 1..8 and levels 2..16');
  const levels: { amp: number; label: number }[] = [];
  for (let i = 0; i < nl; i++) levels.push({ amp: take(2 + 2 * i), label: int(3 + 2 * i) });
  const b = 2 + 2 * nl;
  const sps = int(b);
  const first = int(b + 1);
  const nsym = int(b + 2);
  const g = take(b + 3);
  const nt = int(b + 4);
  if (sps < 2 || nsym < 1 || nt < 1 || !(g > 0) || p.length < b + 5 + nt) bad('invalid samplesPerSymbol, nSymbols, txGain or taps');
  const taps = Array.from({ length: nt }, (_, i) => p[b + 5 + i] as number);
  const bits = Array.from({ length: p.length - (b + 5 + nt) }, (_, i) => ((p[b + 5 + nt + i] as number) !== 0 ? 1 : 0));
  return { bitsPerSymbol: bps, levels, samplesPerSymbol: sps, firstSymbolIndex: first, nSymbols: nsym, txGain: g, taps, bits };
}

/** Matched-filter outputs at the symbol instants: y[first + k sps] of the full convolution with the taps. */
function matchedSymbols(r: Rec, c: DigitalConfig): { re: Float64Array; im: Float64Array } {
  const n = r.re.length;
  const nt = c.taps.length;
  const last = c.firstSymbolIndex + (c.nSymbols - 1) * c.samplesPerSymbol;
  if (last >= n + nt - 1) bad('record is shorter than the configured symbols');
  const re = new Float64Array(c.nSymbols);
  const im = new Float64Array(c.nSymbols);
  for (let k = 0; k < c.nSymbols; k++) {
    const i = c.firstSymbolIndex + k * c.samplesPerSymbol;
    let yr = 0;
    let yi = 0;
    for (let j = 0; j < nt; j++) {
      if (i >= j && i - j < n) {
        yr += (c.taps[j] as number) * (r.re[i - j] as number);
        yi += (c.taps[j] as number) * (r.im[i - j] as number);
      }
    }
    re[k] = yr;
    im[k] = yi;
  }
  return { re, im };
}

function nearestLabel(levels: { amp: number; label: number }[], v: number): number {
  let best = levels[0] as { amp: number; label: number };
  for (const l of levels) if (Math.abs(v - l.amp) < Math.abs(v - best.amp)) best = l;
  return best.label;
}

function levelOf(levels: { amp: number; label: number }[], bits: ArrayLike<number>, from: number, to: number): number {
  let v = 0;
  for (let i = from; i < to; i++) v = v * 2 + ((bits[i] as number) !== 0 ? 1 : 0);
  const l = levels.find((x) => x.label === v);
  if (!l) return bad('bit group has no constellation level');
  return l.amp;
}

/** Blind symbol rate (cycles per sample): strongest line of the spectrum of |x|^2 between 0.01 and 0.5 cycles per sample. */
export function symbolRate(iq: Float32Array): number {
  const r = load(iq, 256);
  const n = r.re.length;
  const p = new Float64Array(n);
  for (let i = 0; i < n; i++) p[i] = (r.re[i] as number) ** 2 + (r.im[i] as number) ** 2;
  const mean = sum(p) / n;
  const d = p.map((v) => v - mean);
  const zero = new Float64Array(n);
  const w = bh4(n);
  const wsum = sum(w);
  const m = nextPow2(n);
  const f0 = peakCps(powerSpectrum(d, zero, w, m), Math.ceil(0.01 * m), m / 2);
  return refine(d, zero, w, wsum, f0, 1.5 / m);
}

export interface DigitalMeasurement {
  symbolRateCps: number;
  nSymbols: number;
  evmRms: number;
  bitErrors: number;
  ber: number;
}

/** Digital receiver, data-aided: EVM and BER against the transmitted bits; the symbol rate is estimated blind. */
export function digital(iq: Float32Array, c: DigitalConfig): DigitalMeasurement {
  const bits = c.bits ?? [];
  const nb = c.nSymbols * c.bitsPerSymbol;
  if (bits.length !== nb) bad(`expected ${nb} bits, got ${bits.length}`);
  const twoAxis = c.bitsPerSymbol > 1;
  if (twoAxis && c.bitsPerSymbol % 2 !== 0) bad('two-axis constellations need an even number of bits per symbol');
  const bpa = twoAxis ? c.bitsPerSymbol / 2 : 1;
  const r = load(iq, 256);
  const y = matchedSymbols(r, c);
  const ns = c.nSymbols;
  const ar = new Float64Array(ns);
  const ai = new Float64Array(ns);
  for (let k = 0; k < ns; k++) {
    const o = k * c.bitsPerSymbol;
    if (twoAxis) {
      ar[k] = levelOf(c.levels, bits, o, o + bpa);
      ai[k] = levelOf(c.levels, bits, o + bpa, o + c.bitsPerSymbol);
    } else ar[k] = levelOf(c.levels, bits, o, o + 1);
  }
  let num = 0;
  let den = 0;
  for (let k = 0; k < ns; k++) {
    y.re[k] = (y.re[k] as number) / c.txGain;
    y.im[k] = (y.im[k] as number) / c.txGain;
    num += (y.re[k] as number) * (ar[k] as number) + (y.im[k] as number) * (ai[k] as number);
    den += (ar[k] as number) ** 2 + (ai[k] as number) ** 2;
  }
  const gh = num / den;
  let err = 0;
  let pow = 0;
  let errors = 0;
  const count = (v: number, from: number, to: number, o: number): void => {
    const lab = nearestLabel(c.levels, v);
    for (let j = from; j < to; j++) if ((lab >> (to - 1 - j)) & 1 ? (bits[o + j] as number) === 0 : (bits[o + j] as number) !== 0) errors++;
  };
  for (let k = 0; k < ns; k++) {
    const vr = (y.re[k] as number) / gh;
    const vi = (y.im[k] as number) / gh;
    err += (vr - (ar[k] as number)) ** 2 + (vi - (ai[k] as number)) ** 2;
    pow += (ar[k] as number) ** 2 + (ai[k] as number) ** 2;
    const o = k * c.bitsPerSymbol;
    if (twoAxis) {
      count(vr, 0, bpa, o);
      count(vi, bpa, c.bitsPerSymbol, o);
    } else count(vr, 0, 1, o);
  }
  return { symbolRateCps: symbolRate(iq), nSymbols: ns, evmRms: Math.sqrt(err / pow), bitErrors: errors, ber: errors / nb };
}

/**
 * QPSK carrier: frequency (cycles per sample) and the phase at sample 0 of the rotation exp(j (2 pi f n + phi0)), phi0 wrapped to
 * [-pi/4, pi/4) because QPSK is blind to quarter turns. 4th-power estimate, decision-directed derotation, joint-ml tone fit to the
 * symbol-rate sequence.
 */
export function qpskCarrier(iq: Float32Array, c: DigitalConfig): { freqCps: number; phaseOffsetRad: number } {
  const r = load(iq, 256);
  const y = matchedSymbols(r, c);
  const ns = c.nSymbols;
  if (ns < 64) bad('need at least 64 symbols');
  const qr = new Float64Array(ns);
  const qi = new Float64Array(ns);
  for (let k = 0; k < ns; k++) {
    const a = y.re[k] as number;
    const b = y.im[k] as number;
    const sr = a * a - b * b;
    const si = 2 * a * b;
    qr[k] = sr * sr - si * si;
    qi[k] = 2 * sr * si;
  }
  const w = bh4(ns);
  const wsum = sum(w);
  const m = nextPow2(4 * ns);
  const nu0 = peakCps(powerSpectrum(qr, qi, w, m), 0, m);
  const nu = refine(qr, qi, w, wsum, nu0, 1.5 / m);
  const w0 = nu / 4;
  const derot = (wk: number, phi: number, k: number): [number, number] => {
    const p = wk * k;
    const a = -TWO_PI * (p - Math.round(p)) - phi;
    const cc = Math.cos(a);
    const s = Math.sin(a);
    return [(y.re[k] as number) * cc - (y.im[k] as number) * s, (y.re[k] as number) * s + (y.im[k] as number) * cc];
  };
  let sr = 0;
  let si = 0;
  for (let k = 0; k < ns; k++) {
    const z = derot(w0, 0, k);
    const z2r = z[0] * z[0] - z[1] * z[1];
    const z2i = 2 * z[0] * z[1];
    sr += z2r * z2r - z2i * z2i;
    si += 2 * z2r * z2i;
  }
  const phi0 = (Math.atan2(si, sr) - Math.PI) / 4;
  const zs = new Float32Array(2 * ns);
  for (let k = 0; k < ns; k++) {
    const z = derot(w0, phi0, k);
    const s0 = (z[0] >= 0 ? 1 : -1) / Math.SQRT2;
    const s1 = (z[1] >= 0 ? 1 : -1) / Math.SQRT2;
    zs[2 * k] = z[0] * s0 + z[1] * s1;
    zs[2 * k + 1] = z[1] * s0 - z[0] * s1;
  }
  const e = estimateTones(zs, 1);
  const fSym = w0 + (e.freqsCyclesPerSample[0] as number);
  const phiSym0 = phi0 + Math.atan2(e.ampIm[0] as number, e.ampRe[0] as number);
  const fCps = fSym / c.samplesPerSymbol;
  const centre = c.firstSymbolIndex - (c.taps.length - 1) / 2;
  const phi = phiSym0 - TWO_PI * fCps * centre;
  const q = Math.PI / 2;
  const x = phi + q / 2;
  return { freqCps: fCps, phaseOffsetRad: x - q * Math.floor(x / q) - q / 2 };
}

/** Flat entry point shared with the wasm export and the addon; layouts match `measure` in crates/rftk-dsp/src/measure.rs. */
export function measureFlat(kind: number, iq: Float32Array, params: ArrayLike<number>): Float64Array {
  switch (kind) {
    case MEASURE_KIND.tonePhase: {
      const t = tonePhase(iq);
      return Float64Array.of(t.freqCps, t.amplitude, t.phaseRad);
    }
    case MEASURE_KIND.am: {
      const a = am(iq);
      return Float64Array.of(a.carrierCps, a.carrierDbfs, a.modIndex, a.modFreqCps, a.sidebandDbc);
    }
    case MEASURE_KIND.fm: {
      const f = fm(iq);
      return Float64Array.of(f.carrierCps, f.modFreqCps, f.peakDeviationCps, f.beta, ...f.linesDbfs);
    }
    case MEASURE_KIND.jumps: {
      const j = jumps(iq, params.length > 0 ? (params[0] as number) : 0);
      return Float64Array.of(j.length, ...j.map((e) => e.index), ...j.map((e) => e.stepRad));
    }
    case MEASURE_KIND.digital: {
      const d = digital(iq, unpackDigitalConfig(params));
      return Float64Array.of(d.symbolRateCps, d.nSymbols, d.evmRms, d.bitErrors, d.ber);
    }
    case MEASURE_KIND.qpskCarrier: {
      const q = qpskCarrier(iq, unpackDigitalConfig(params));
      return Float64Array.of(q.freqCps, q.phaseOffsetRad);
    }
    default:
      return bad(`unknown measurement kind ${kind}`);
  }
}
