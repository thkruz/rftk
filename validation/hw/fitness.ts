/**
 * Recording fitness: is the recording stationary over the sample periods a receiver's buffers can impose?
 *
 * Every tolerance of the round 1 harness assumes a stationary process. A front end that adds or gates a signal in step with its
 * own sample buffers (seen on a HackRF One compatible board: a level change once every 8192 samples) breaks that assumption, and
 * two correct Welch estimators with different segment layouts then disagree. This module finds such a level change and predicts
 * the disagreement it causes, so the report can say "recording unfit" where the checks would otherwise look like library faults.
 * It reads the recording bytes only; no backend takes part. Derivation: validation/hw/TOLERANCES.md section 11.
 */
import type { SampleFormat } from './harness.js';

/** Samples per power estimate. Every tested period, nSeg and nRef must be a multiple of it. */
export const FIT_BLOCK = 128;
/** Detection threshold in standard errors of a folded bin (about 4000 bins are examined per recording). */
export const FIT_SIGMA = 6;
/** A fold needs at least this many whole periods. */
export const FIT_MIN_PERIODS = 64;
const MIN_BINS = 4;
const MAX_PERIOD = 131_072;
const PROFILE_POINTS = 64;

export interface FitBand {
  name: string;
  /** Band edges as signed offsets from the tuned centre, Hz. */
  loHz: number;
  hiHz: number;
}
export interface FitBandResult {
  band: string;
  /** FFT bins of the block spectrum inside the band. */
  bins: number;
  /** Largest |z| over every tested period and folded bin. */
  z: number;
  significant: boolean;
  /** Period with the largest |z|, samples. */
  periodSamples: number;
  /** Highest over lowest folded bin at that period, dB. */
  depthDb: number;
  /**
   * Predicted bias of a band power from the folded profile, at the significant period where it is largest (0 when nothing is
   * significant): the production Welch layout against the reference layout, and against a plain mean over time. Signed, dB.
   */
  prodVsRefDb: number;
  prodVsMeanDb: number;
  /** Folded power at periodSamples relative to its mean, dB, at most 64 points. */
  profileDb: number[];
}
/** What a period-locked level change is predicted to do to one graded check. */
export interface FitEffect {
  metric: string;
  group: string;
  /** Predicted difference the level change alone puts into the check, dB (absolute). */
  predictedDb: number;
  tolDb: number;
}
/**
 * Share of a check's tolerance the predicted bias may use: above this the recording is marginal, above the whole tolerance (the
 * level change alone would fail the check) it is unfit.
 */
export const FIT_TOL_FRACTION = 0.5;
export interface Fitness {
  status: 'fit' | 'marginal' | 'unfit' | 'not-assessed';
  reason: string;
  blockSamples: number;
  sigma: number;
  tolFraction: number;
  periodsTested: number[];
  bands: FitBandResult[];
  effects: FitEffect[];
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(ang * k);
        const s = Math.sin(ang * k);
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b]! * c - im[b]! * s;
        const xi = re[b]! * s + im[b]! * c;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a] = re[a]! + xr;
        im[a] = im[a]! + xi;
      }
  }
}

/** Band power of every FIT_BLOCK-sample block (Hann window, no overlap). Bins 0 and +/-1 are left out of every band (DC offset). */
export function blockBandPower(
  bytes: Uint8Array,
  format: SampleFormat,
  fs: number,
  bands: FitBand[],
): { series: Float64Array[]; bins: number[] } {
  const B = FIT_BLOCK;
  const nb = Math.floor(bytes.length / 2 / B);
  const win = Float64Array.from({ length: B }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / B));
  const sel = bands.map((b) => {
    const ks: number[] = [];
    for (let k = 2; k <= B - 2; k++) {
      const f = ((k < B / 2 ? k : k - B) * fs) / B;
      if (f >= b.loHz && f <= b.hiHz) ks.push(k);
    }
    return ks;
  });
  const series = bands.map(() => new Float64Array(nb));
  const re = new Float64Array(B);
  const im = new Float64Array(B);
  const signed = format === 'cs8';
  for (let j = 0; j < nb; j++) {
    const o = 2 * j * B;
    for (let i = 0; i < B; i++) {
      const a = bytes[o + 2 * i]!;
      const b = bytes[o + 2 * i + 1]!;
      re[i] = (signed ? ((a << 24) >> 24) / 128 : (a - 127.5) / 127.5) * win[i]!;
      im[i] = (signed ? ((b << 24) >> 24) / 128 : (b - 127.5) / 127.5) * win[i]!;
    }
    fft(re, im);
    for (let s = 0; s < sel.length; s++) {
      let p = 0;
      for (const k of sel[s]!) p += re[k]! * re[k]! + im[k]! * im[k]!;
      series[s]![j] = p;
    }
  }
  return { series, bins: sel.map((k) => k.length) };
}

/**
 * Fold a block power series over m blocks. Each period is divided by its own mean first, so slow level changes (fading, programme)
 * do not enter. Returns the folded mean per bin (mean 1) and its standard error from the spread over the periods.
 */
export function fold(s: Float64Array, m: number): { mean: Float64Array; sem: Float64Array; periods: number } {
  const periods = Math.floor(s.length / m);
  const sum = new Float64Array(m);
  const sq = new Float64Array(m);
  let used = 0;
  for (let q = 0; q < periods; q++) {
    let t = 0;
    for (let b = 0; b < m; b++) t += s[q * m + b]!;
    if (!(t > 0)) continue;
    const inv = m / t;
    for (let b = 0; b < m; b++) {
      const r = s[q * m + b]! * inv;
      sum[b] = sum[b]! + r;
      sq[b] = sq[b]! + r * r;
    }
    used++;
  }
  const mean = new Float64Array(m);
  const sem = new Float64Array(m);
  for (let b = 0; b < m; b++) {
    mean[b] = sum[b]! / used;
    sem[b] = Math.sqrt(Math.max(sq[b]! / used - mean[b]! * mean[b]!, 0) / Math.max(used - 1, 1));
  }
  return { mean, sem, periods: used };
}

/**
 * Weight each folded bin receives from a Welch estimator with Hann segments of n samples every hop samples, the first segment
 * starting at sample 0 of the recording (both the production pipeline and hwref.py start there). Normalised to sum 1.
 */
export function welchFoldWeights(n: number, hop: number, m: number): Float64Array {
  const B = FIT_BLOCK;
  const nBlk = n / B;
  const hopBlk = hop / B;
  // Squared Hann window summed over each block.
  const wBlk = new Float64Array(nBlk);
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    wBlk[Math.floor(i / B)] = wBlk[Math.floor(i / B)]! + w * w;
  }
  const out = new Float64Array(m);
  // The layout repeats every lcm(hop, period); both are powers of two times B, so that is the larger of the two.
  const span = Math.max(hopBlk, m);
  for (let start = 0; start < span; start += hopBlk) for (let j = 0; j < nBlk; j++) out[(start + j) % m] = out[(start + j) % m]! + wBlk[j]!;
  let t = 0;
  for (const v of out) t += v;
  return out.map((v) => v / t);
}

const db10 = (x: number) => 10 * Math.log10(x);
const isPow2 = (x: number) => Number.isInteger(x) && x > 0 && (x & (x - 1)) === 0;

export interface FitnessOptions {
  bytes: Uint8Array;
  format: SampleFormat;
  fs: number;
  bands: FitBand[];
  /** Production Welch segment (no overlap) and reference Welch segment (50 % overlap). */
  nSeg: number;
  nRef: number;
}

export function assessFitness(o: FitnessOptions): Fitness {
  const B = FIT_BLOCK;
  const base = { blockSamples: B, sigma: FIT_SIGMA, tolFraction: FIT_TOL_FRACTION, effects: [] as FitEffect[] };
  if (!isPow2(o.nSeg / B) || !isPow2(o.nRef / B))
    return {
      ...base,
      status: 'not-assessed',
      reason: `nSeg ${o.nSeg} or nRef ${o.nRef} is not a power-of-two multiple of ${B} samples`,
      periodsTested: [],
      bands: [],
    };
  const { series, bins } = blockBandPower(o.bytes, o.format, o.fs, o.bands);
  const nb = series[0]?.length ?? 0;
  const periods: number[] = [];
  for (let p = B * MIN_BINS; p <= MAX_PERIOD; p *= 2) if (Math.floor(nb / (p / B)) >= FIT_MIN_PERIODS) periods.push(p);
  if (periods.length === 0) return { ...base, status: 'not-assessed', reason: 'recording too short to fold', periodsTested: [], bands: [] };
  const results: FitBandResult[] = [];
  for (const [i, band] of o.bands.entries()) {
    if (bins[i] === 0) continue;
    let best = { z: 0, period: periods[0]!, depth: 0, profile: [] as number[] };
    let pr = 0;
    let pm = 0;
    for (const p of periods) {
      const m = p / B;
      const f = fold(series[i]!, m);
      let z = 0;
      let lo = Infinity;
      let hi = 0;
      for (let b = 0; b < m; b++) {
        if (f.sem[b]! > 0) z = Math.max(z, Math.abs(f.mean[b]! - 1) / f.sem[b]!);
        lo = Math.min(lo, f.mean[b]!);
        hi = Math.max(hi, f.mean[b]!);
      }
      if (z >= FIT_SIGMA) {
        const wp = welchFoldWeights(o.nSeg, o.nSeg, m);
        const wr = welchFoldWeights(o.nRef, o.nRef / 2, m);
        let ep = 0;
        let er = 0;
        for (let b = 0; b < m; b++) {
          ep += wp[b]! * f.mean[b]!;
          er += wr[b]! * f.mean[b]!;
        }
        // The plain mean of the folded profile is 1 by construction.
        if (Math.max(Math.abs(db10(ep / er)), Math.abs(db10(ep))) > Math.max(Math.abs(pr), Math.abs(pm))) {
          pr = db10(ep / er);
          pm = db10(ep);
        }
      }
      if (z > best.z) {
        const step = Math.max(1, m / PROFILE_POINTS);
        const profile: number[] = [];
        for (let b = 0; b < m; b += step) {
          let t = 0;
          for (let k = 0; k < step; k++) t += f.mean[b + k]!;
          profile.push(Number(db10(t / step).toFixed(3)));
        }
        best = { z, period: p, depth: db10(hi / lo), profile };
      }
    }
    results.push({
      band: band.name,
      bins: bins[i]!,
      z: best.z,
      significant: best.z >= FIT_SIGMA,
      periodSamples: best.period,
      depthDb: best.depth,
      prodVsRefDb: pr,
      prodVsMeanDb: pm,
      profileDb: best.profile,
    });
  }
  return judgeFitness({ ...base, status: 'fit', reason: '', periodsTested: periods, bands: results }, []);
}

/** Decide fit or unfit from the predicted effect on each graded check (the harness knows which band feeds which check). */
export function judgeFitness(f: Fitness, effects: FitEffect[]): Fitness {
  if (f.status === 'not-assessed') return f;
  const sig = f.bands.filter((r) => r.significant);
  const found = sig.map((r) => `${r.band}: ${r.depthDb.toFixed(2)} dB at ${r.periodSamples} samples`).join('; ');
  const worst = effects
    .filter((e) => e.predictedDb > FIT_TOL_FRACTION * e.tolDb)
    .sort((a, b) => b.predictedDb / b.tolDb - a.predictedDb / a.tolDb)[0];
  const status = !worst ? 'fit' : worst.predictedDb > worst.tolDb ? 'unfit' : 'marginal';
  const reason = worst
    ? `period-locked level change (${found}); it alone is predicted to put ${worst.predictedDb.toFixed(3)} dB into the ${worst.group} check of ${worst.metric}, whose tolerance is ${worst.tolDb.toFixed(3)} dB (${((100 * worst.predictedDb) / worst.tolDb).toFixed(0)} %)`
    : sig.length
      ? `period-locked level change found (${found}); its predicted effect is under ${FIT_TOL_FRACTION * 100} % of the tolerance of every check it acts on`
      : 'no period-locked level change found';
  return { ...f, status, reason, effects };
}
