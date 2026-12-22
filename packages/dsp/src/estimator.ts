/**
 * Frequency estimator for stationary complex tones ("joint-ml"). Specification and evidence: research/dsp-engine/ESTIMATOR.md.
 * The Rust twin is crates/rftk-dsp/src/estimator.rs; both follow the executable specification the test vectors were made with.
 *
 *   1. Coarse: per tone, the strongest bin of a 4-term Blackman-Harris FFT of the residual (largest power-of-two prefix),
 *      Newton refinement of the windowed |DTFT|^2 over all samples, least-squares amplitude, subtraction.
 *   2. Joint: Gauss-Newton on the rectangular-window nonlinear least-squares cost sum |x - sum a_k exp(j 2 pi f_k n)|^2 over
 *      all frequencies and complex amplitudes together, from the coarse result. This is the maximum-likelihood estimator for
 *      tones in white Gaussian noise; it reaches the Cramer-Rao bound and removes the strong tone's leakage from the weak tone
 *      because all tones are fitted at once.
 *
 * Everything runs in f64 over the f32 samples. Frequencies are cycles per sample in (-0.5, 0.5], sorted ascending. Amplitudes
 * refer to sample index 0.
 */
import { DspError } from '@rftk/dsp-types';

/** The estimator names a measurement can report; `centroid` is the previous power-centroid method kept for baseline runs. */
export type ToneEstimatorName = 'joint-ml' | 'centroid';

export interface ToneEstimate {
  estimator: 'joint-ml';
  /** Cycles per sample, ascending. */
  freqsCyclesPerSample: Float64Array;
  /** Complex amplitude of each tone at sample 0 (full-scale units of the input). */
  ampRe: Float64Array;
  ampIm: Float64Array;
  /** Gauss-Newton iterations used and whether the joint stage reached its step threshold (false: the coarse result is returned). */
  iterations: number;
  converged: boolean;
}

export const MAX_TONES = 16;
const TWO_PI = 2 * Math.PI;
const GN_MAX_ITER = 20;
const GN_STEP_BINS = 1e-12;

export function bh4(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const t = (TWO_PI * k) / n;
    w[k] = 0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
  }
  return w;
}

/** In-place radix-2 FFT in f64 (forward, unnormalised). */
export function fft64(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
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
    for (let k = 0; k < half; k++) {
      const ang = (-TWO_PI * k) / size;
      const wr = Math.cos(ang);
      const wi = Math.sin(ang);
      for (let a = k; a < n; a += size) {
        const b = a + half;
        const tr = (re[b] as number) * wr - (im[b] as number) * wi;
        const ti = (re[b] as number) * wi + (im[b] as number) * wr;
        re[b] = (re[a] as number) - tr;
        im[b] = (im[a] as number) - ti;
        re[a] = (re[a] as number) + tr;
        im[a] = (im[a] as number) + ti;
      }
    }
  }
}

/** Real Gaussian elimination with partial pivoting. Solves A s = g in place (A is n x n row major); returns null when singular. */
function solve(a: Float64Array, g: Float64Array, n: number): Float64Array | null {
  for (let c = 0; c < n; c++) {
    let p = c;
    let best = Math.abs(a[c * n + c] as number);
    for (let r = c + 1; r < n; r++) {
      const v = Math.abs(a[r * n + c] as number);
      if (v > best) {
        best = v;
        p = r;
      }
    }
    if (!(best > 1e-300)) return null;
    if (p !== c) {
      for (let k = 0; k < n; k++) {
        const t = a[c * n + k] as number;
        a[c * n + k] = a[p * n + k] as number;
        a[p * n + k] = t;
      }
      const t = g[c] as number;
      g[c] = g[p] as number;
      g[p] = t;
    }
    const piv = a[c * n + c] as number;
    for (let r = c + 1; r < n; r++) {
      const m = (a[r * n + c] as number) / piv;
      if (m === 0) continue;
      for (let k = c; k < n; k++) a[r * n + k] = (a[r * n + k] as number) - m * (a[c * n + k] as number);
      g[r] = (g[r] as number) - m * (g[c] as number);
    }
  }
  const s = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let v = g[r] as number;
    for (let k = r + 1; k < n; k++) v -= (a[r * n + k] as number) * (s[k] as number);
    s[r] = v / (a[r * n + r] as number);
  }
  for (let r = 0; r < n; r++) if (!Number.isFinite(s[r])) return null;
  return s;
}

/** angle 2 pi frac(f t) with round-to-nearest reduction */
const phase = (f: number, t: number): number => {
  const p = f * t;
  return TWO_PI * (p - Math.round(p));
};

/** Newton maximisation of the windowed |DTFT|^2 around f0 (cycles/sample). */
function newtonPeak(rr: Float64Array, ri: Float64Array, w: Float64Array, f0: number): number {
  const n = w.length;
  const c = (n - 1) / 2;
  let f = f0;
  const lim = 0.5 / n;
  for (let it = 0; it < 12; it++) {
    let xr = 0;
    let xi = 0;
    let x1r = 0;
    let x1i = 0;
    let x2r = 0;
    let x2i = 0;
    for (let i = 0; i < n; i++) {
      const t = i - c;
      const ang = -phase(f, t);
      const wc = (w[i] as number) * Math.cos(ang);
      const ws = (w[i] as number) * Math.sin(ang);
      const yr = (rr[i] as number) * wc - (ri[i] as number) * ws;
      const yi = (rr[i] as number) * ws + (ri[i] as number) * wc;
      xr += yr;
      xi += yi;
      // (-j 2 pi t) y
      const k1 = TWO_PI * t;
      x1r += k1 * yi;
      x1i -= k1 * yr;
      // (-j 2 pi t)^2 y = -(2 pi t)^2 y
      const k2 = k1 * k1;
      x2r -= k2 * yr;
      x2i -= k2 * yi;
    }
    const g1 = 2 * (xr * x1r + xi * x1i);
    const g2 = 2 * (xr * x2r + xi * x2i) + 2 * (x1r * x1r + x1i * x1i);
    if (!(g2 < 0)) break;
    let step = -g1 / g2;
    if (Math.abs(step) > lim) step = Math.sign(step) * lim;
    f += step;
    if (Math.abs(step) < 1e-13 / n) break;
  }
  return f;
}

/** Residual x - sum a_k exp(j 2 pi f_k (i - ref)); returns its energy. Tones with index reference `ref` (centred or zero). */
function residual(
  xr: Float64Array,
  xi: Float64Array,
  f: Float64Array,
  ar: Float64Array,
  ai: Float64Array,
  ref: number,
  outR: Float64Array,
  outI: Float64Array,
): number {
  const n = xr.length;
  const k = f.length;
  let cost = 0;
  for (let i = 0; i < n; i++) {
    let rr = xr[i] as number;
    let ri = xi[i] as number;
    const t = i - ref;
    for (let q = 0; q < k; q++) {
      const ang = phase(f[q] as number, t);
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      rr -= (ar[q] as number) * c - (ai[q] as number) * s;
      ri -= (ar[q] as number) * s + (ai[q] as number) * c;
    }
    outR[i] = rr;
    outI[i] = ri;
    cost += rr * rr + ri * ri;
  }
  return cost;
}

/**
 * Estimates `count` tone frequencies in interleaved f32 complex samples (I, Q, I, Q, ...).
 * Preconditions: count in 1..MAX_TONES and at least 16 samples per tone; throws DspError otherwise. Non-finite input is rejected.
 * The tones must be present in the data: an unmodelled tone near a modelled one biases the result (see ESTIMATOR.md).
 */
export function estimateTones(iq: Float32Array, count: number): ToneEstimate {
  if (!Number.isInteger(count) || count < 1 || count > MAX_TONES)
    throw new DspError('InvalidParameter', `tone count must be an integer in 1..${MAX_TONES}, got ${count}`);
  if (iq.length % 2 !== 0) throw new DspError('MalformedFrame', 'interleaved IQ must hold whole complex samples');
  const n = iq.length / 2;
  if (n < 16 * count) throw new DspError('InvalidParameter', `need at least ${16 * count} samples for ${count} tone(s), got ${n}`);
  const xr = new Float64Array(n);
  const xi = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = iq[2 * i] as number;
    const b = iq[2 * i + 1] as number;
    if (!Number.isFinite(a) || !Number.isFinite(b)) throw new DspError('InvalidParameter', 'samples must be finite');
    xr[i] = a;
    xi[i] = b;
  }
  // ---- stage 1: coarse, sequential, windowed
  const m = 2 ** Math.floor(Math.log2(n));
  const wM = bh4(m);
  const wN = bh4(n);
  let wsum = 0;
  for (let i = 0; i < n; i++) wsum += wN[i] as number;
  const rr = Float64Array.from(xr);
  const ri = Float64Array.from(xi);
  const f0 = new Float64Array(count);
  const fr = new Float64Array(m);
  const fi = new Float64Array(m);
  for (let q = 0; q < count; q++) {
    for (let i = 0; i < m; i++) {
      fr[i] = (rr[i] as number) * (wM[i] as number);
      fi[i] = (ri[i] as number) * (wM[i] as number);
    }
    fft64(fr, fi);
    let kbest = 0;
    let pbest = -1;
    for (let k = 0; k < m; k++) {
      const p = (fr[k] as number) ** 2 + (fi[k] as number) ** 2;
      if (p > pbest) {
        pbest = p;
        kbest = k;
      }
    }
    const k0 = kbest < m / 2 ? kbest : kbest - m;
    const f = newtonPeak(rr, ri, wN, k0 / m);
    let sr = 0;
    let si = 0;
    for (let i = 0; i < n; i++) {
      const ang = -phase(f, i);
      const wc = (wN[i] as number) * Math.cos(ang);
      const ws = (wN[i] as number) * Math.sin(ang);
      sr += (rr[i] as number) * wc - (ri[i] as number) * ws;
      si += (rr[i] as number) * ws + (ri[i] as number) * wc;
    }
    const ar = sr / wsum;
    const ai = si / wsum;
    for (let i = 0; i < n; i++) {
      const ang = phase(f, i);
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      rr[i] = (rr[i] as number) - (ar * c - ai * s);
      ri[i] = (ri[i] as number) - (ar * s + ai * c);
    }
    f0[q] = f;
  }
  f0.sort();
  // ---- stage 2: joint least squares on the rectangular window, centred time index for conditioning
  const k = count;
  const ref = (n - 1) / 2;
  let f = Float64Array.from(f0);
  // linear least squares for the amplitudes: G a = b with G_pq = sum conj(e_p) e_q, b_p = sum conj(e_p) x
  const gr = new Float64Array(k * k);
  const gi = new Float64Array(k * k);
  const br = new Float64Array(k);
  const bi = new Float64Array(k);
  const ec = new Float64Array(k);
  const es = new Float64Array(k);
  for (let i = 0; i < n; i++) {
    const t = i - ref;
    for (let q = 0; q < k; q++) {
      const ang = phase(f[q] as number, t);
      ec[q] = Math.cos(ang);
      es[q] = Math.sin(ang);
    }
    for (let p = 0; p < k; p++) {
      br[p] = (br[p] as number) + (ec[p] as number) * (xr[i] as number) + (es[p] as number) * (xi[i] as number);
      bi[p] = (bi[p] as number) + (ec[p] as number) * (xi[i] as number) - (es[p] as number) * (xr[i] as number);
      for (let q = 0; q < k; q++) {
        gr[p * k + q] = (gr[p * k + q] as number) + (ec[p] as number) * (ec[q] as number) + (es[p] as number) * (es[q] as number);
        gi[p * k + q] = (gi[p * k + q] as number) + (ec[p] as number) * (es[q] as number) - (es[p] as number) * (ec[q] as number);
      }
    }
  }
  const big = new Float64Array(4 * k * k);
  for (let p = 0; p < k; p++)
    for (let q = 0; q < k; q++) {
      big[p * 2 * k + q] = gr[p * k + q] as number;
      big[p * 2 * k + k + q] = -(gi[p * k + q] as number);
      big[(k + p) * 2 * k + q] = gi[p * k + q] as number;
      big[(k + p) * 2 * k + k + q] = gr[p * k + q] as number;
    }
  const rhs = new Float64Array(2 * k);
  for (let p = 0; p < k; p++) {
    rhs[p] = br[p] as number;
    rhs[k + p] = bi[p] as number;
  }
  const amps = solve(big, rhs, 2 * k);
  let ar = new Float64Array(k);
  let ai = new Float64Array(k);
  let iterations = 0;
  let converged = false;
  let usable = amps !== null;
  const resR = new Float64Array(n);
  const resI = new Float64Array(n);
  if (amps) {
    for (let p = 0; p < k; p++) {
      ar[p] = amps[p] as number;
      ai[p] = amps[k + p] as number;
    }
    let cost = residual(xr, xi, f, ar, ai, ref, resR, resI);
    const np = 3 * k;
    const dRe = new Float64Array(np);
    const dIm = new Float64Array(np);
    const trialR = new Float64Array(n);
    const trialI = new Float64Array(n);
    for (let it = 1; it <= GN_MAX_ITER; it++) {
      iterations = it;
      const h = new Float64Array(np * np);
      const g = new Float64Array(np);
      for (let i = 0; i < n; i++) {
        const t = i - ref;
        for (let q = 0; q < k; q++) {
          const ang = phase(f[q] as number, t);
          const c = Math.cos(ang);
          const s = Math.sin(ang);
          dRe[q] = c;
          dIm[q] = s;
          dRe[k + q] = -s;
          dIm[k + q] = c;
          // j 2 pi t a e / n
          const er = (ar[q] as number) * c - (ai[q] as number) * s;
          const ei = (ar[q] as number) * s + (ai[q] as number) * c;
          const sc = (TWO_PI * t) / n;
          dRe[2 * k + q] = -sc * ei;
          dIm[2 * k + q] = sc * er;
        }
        const r0 = resR[i] as number;
        const r1 = resI[i] as number;
        for (let p = 0; p < np; p++) {
          const pr = dRe[p] as number;
          const pi = dIm[p] as number;
          g[p] = (g[p] as number) + pr * r0 + pi * r1;
          for (let q = p; q < np; q++) h[p * np + q] = (h[p * np + q] as number) + pr * (dRe[q] as number) + pi * (dIm[q] as number);
        }
      }
      for (let p = 0; p < np; p++) for (let q = 0; q < p; q++) h[p * np + q] = h[q * np + p] as number;
      const st = solve(h, g, np);
      if (!st) {
        converged = false;
        break;
      }
      let lam = 1;
      let ok = false;
      let fn = f;
      let an = ar;
      let ain = ai;
      let cn = cost;
      for (let tr = 0; tr < 10; tr++) {
        fn = new Float64Array(k);
        an = new Float64Array(k);
        ain = new Float64Array(k);
        for (let q = 0; q < k; q++) {
          fn[q] = (f[q] as number) + (lam * (st[2 * k + q] as number)) / n;
          an[q] = (ar[q] as number) + lam * (st[q] as number);
          ain[q] = (ai[q] as number) + lam * (st[k + q] as number);
        }
        cn = residual(xr, xi, fn, an, ain, ref, trialR, trialI);
        if (cn <= cost) {
          ok = true;
          break;
        }
        lam /= 2;
      }
      if (!ok) {
        converged = true;
        break;
      }
      let maxStep = 0;
      for (let q = 0; q < k; q++) maxStep = Math.max(maxStep, Math.abs(lam * (st[2 * k + q] as number)));
      f = fn;
      ar = an;
      ai = ain;
      cost = cn;
      resR.set(trialR);
      resI.set(trialI);
      if (maxStep < GN_STEP_BINS) {
        converged = true;
        break;
      }
    }
    for (let q = 0; q < k; q++)
      if (!Number.isFinite(f[q] as number) || !Number.isFinite(ar[q] as number) || !Number.isFinite(ai[q] as number)) usable = false;
  }
  if (!usable) {
    // joint stage failed numerically: return the coarse frequencies with least-squares-free zero amplitudes flagged unconverged
    f = f0;
    ar = new Float64Array(k);
    ai = new Float64Array(k);
    converged = false;
  } else {
    // amplitudes from the centred reference back to sample 0
    for (let q = 0; q < k; q++) {
      const ang = -phase(f[q] as number, ref);
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const a0 = (ar[q] as number) * c - (ai[q] as number) * s;
      const a1 = (ar[q] as number) * s + (ai[q] as number) * c;
      ar[q] = a0;
      ai[q] = a1;
    }
  }
  // sort ascending by frequency, carrying amplitudes
  const order = Array.from({ length: k }, (_, i) => i).sort((p, q) => (f[p] as number) - (f[q] as number));
  return {
    estimator: 'joint-ml',
    freqsCyclesPerSample: Float64Array.from(order, (i) => f[i] as number),
    ampRe: Float64Array.from(order, (i) => ar[i] as number),
    ampIm: Float64Array.from(order, (i) => ai[i] as number),
    iterations,
    converged,
  };
}

/** Flat wire layout shared by the WASM export and the addon: [f_0..f_{k-1}, ampRe_0.., ampIm_0.., iterations, converged]. */
export function packEstimate(e: ToneEstimate): Float64Array {
  const k = e.freqsCyclesPerSample.length;
  const out = new Float64Array(3 * k + 2);
  out.set(e.freqsCyclesPerSample, 0);
  out.set(e.ampRe, k);
  out.set(e.ampIm, 2 * k);
  out[3 * k] = e.iterations;
  out[3 * k + 1] = e.converged ? 1 : 0;
  return out;
}

export function unpackEstimate(w: Float64Array, count: number): ToneEstimate {
  if (w.length !== 3 * count + 2)
    throw new DspError('MalformedFrame', `estimator result has ${w.length} values, expected ${3 * count + 2}`);
  return {
    estimator: 'joint-ml',
    freqsCyclesPerSample: w.slice(0, count),
    ampRe: w.slice(count, 2 * count),
    ampIm: w.slice(2 * count, 3 * count),
    iterations: w[3 * count] as number,
    converged: w[3 * count + 1] === 1,
  };
}
