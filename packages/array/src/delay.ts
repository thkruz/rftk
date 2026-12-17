import { type ComplexBuffer, checkChannels, complexLength } from './types.js';

export interface DelayEstimate {
  /** Integer lag. Positive means `ch` is late relative to `ref`: ch[n] = ref[n - lag]. */
  lagSamples: number;
  /** 20 log10 (peak magnitude / largest magnitude outside +-1 lag of the peak). Infinity if no other lag exists. */
  peakToSidelobeDb: number;
  /** Peak |c(lag)| normalised by sqrt(energy(ref overlap) energy(ch overlap)); 1 for an exact delayed copy, 0..1. */
  correlationPeak: number;
}

/**
 * Direct cross-correlation c(L) = sum_n ch[n + L] conj(ref[n]) for L in [-maxLag, maxLag] (O(N maxLag)).
 * The lag with the largest |c| wins. Throws when ref and ch lengths differ or maxLag is not in 0..N-1.
 */
export function estimateSampleDelay(ref: ComplexBuffer, ch: ComplexBuffer, maxLag: number): DelayEstimate {
  const n = complexLength(ref, 'ref');
  if (ch.length !== ref.length) throw new RangeError(`ref has length ${ref.length}, ch has ${ch.length}`);
  if (!Number.isInteger(maxLag) || maxLag < 0 || maxLag >= n) {
    throw new RangeError(`maxLag must be an integer in 0..${n - 1}, got ${maxLag}`);
  }
  const mags: number[] = [];
  const norms: number[] = [];
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    const start = Math.max(0, -lag);
    const end = Math.min(n, n - lag);
    let re = 0;
    let im = 0;
    let er = 0;
    let ec = 0;
    for (let i = start; i < end; i++) {
      const ar = ref[2 * i] as number;
      const ai = ref[2 * i + 1] as number;
      const br = ch[2 * (i + lag)] as number;
      const bi = ch[2 * (i + lag) + 1] as number;
      re += br * ar + bi * ai;
      im += bi * ar - br * ai;
      er += ar * ar + ai * ai;
      ec += br * br + bi * bi;
    }
    mags.push(Math.hypot(re, im));
    norms.push(Math.sqrt(er * ec));
  }
  let best = 0;
  for (let k = 1; k < mags.length; k++) if ((mags[k] as number) > (mags[best] as number)) best = k;
  let side = 0;
  for (let k = 0; k < mags.length; k++) {
    if (Math.abs(k - best) > 1 && (mags[k] as number) > side) side = mags[k] as number;
  }
  const peak = mags[best] as number;
  const norm = norms[best] as number;
  return {
    lagSamples: best - maxLag,
    peakToSidelobeDb: mags.length > 3 && side > 0 ? 20 * Math.log10(peak / side) : Number.POSITIVE_INFINITY,
    correlationPeak: norm > 0 ? peak / norm : 0,
  };
}

/**
 * Trims channels so sample n of every output is the same instant. lags[k] is the lag of channel k relative to the
 * reference (positive = late, as returned by estimateSampleDelay), so out_k[n] = in_k[n + lags[k]] for n >= n0.
 * Returns subarray views (no copy) of equal length. Throws if the lags leave no overlap.
 */
export function alignChannels<T extends ComplexBuffer>(channels: readonly T[], lags: readonly number[]): T[] {
  checkChannels(channels);
  if (lags.length !== channels.length) throw new RangeError(`${lags.length} lags for ${channels.length} channels`);
  const n = channels[0] ? channels[0].length / 2 : 0;
  let n0 = 0;
  let n1 = n;
  for (const lag of lags) {
    if (!Number.isInteger(lag)) throw new RangeError(`lag must be an integer, got ${lag}`);
    n0 = Math.max(n0, -lag);
    n1 = Math.min(n1, n - lag);
  }
  if (n1 <= n0) throw new RangeError('lags leave no overlapping samples');
  return channels.map((c, k) => {
    const s = n0 + (lags[k] as number);
    return c.subarray(2 * s, 2 * (s + n1 - n0)) as T;
  });
}
