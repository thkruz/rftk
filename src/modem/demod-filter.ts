/**
 * Decision-point SNR of a root-raised-cosine carrier through filters between the noise input and the
 * demodulator, for a matched-filter-and-sampler receiver and for an infinite-length MMSE linear equaliser.
 *
 * Model. With transmit and receive RRC filters and nothing else, the end-to-end pulse spectrum is the raised
 * cosine RC(f) and there is no ISI at the sampling instants. A filter with power response F(f) in the path makes
 * the pulse spectrum G(f) = RC(f) sqrt(F(f)) and the noise spectrum at the decision point N0 RC(f) F(f).
 * Sampling once a symbol folds both into the Nyquist zone [-Rs/2, Rs/2]:
 *   Gf(f) = sum_m G(f + m Rs),  Nf(f) = sum_m RC(f + m Rs) F(f + m Rs).
 * With unfiltered values 1 and means taken over the zone: desired sample S = mean(Gf)^2, noise N = mean(Nf),
 * ISI = mean(Gf^2) - mean(Gf)^2 (Parseval).
 *  - 'none': SNR = S / (N / (Es/N0) + ISI).
 *  - 'mmse': SNR = mean(SNR(f)/(1 + SNR(f))) / mean(1/(1 + SNR(f))) = 1 / mean(1 / (1 + SNR(f))) - 1 with SNR(f) = (Es/N0) Gf^2 / Nf, the unbiased output SNR
 *    (1 - Jmin) / Jmin of the infinite linear equaliser (Proakis and Salehi, Digital Communications, 5th ed.,
 *    sec. 9.4-2).
 * Amplitude response only: group delay is not modelled. The Nyquist zone is sampled at `zonePoints` midpoints
 * (numerical integration of a smooth function; the default resolves the RC skirt to better than 1e-6).
 * Domain: zonePoints must be an integer; a power response that is zero over the whole zone (no signal, no noise, no
 * ISI) makes the SNR 0/0 and throws RftkDomainError for both equalisers.
 */
import { RftkDomainError, requirePositive, requireRange } from '../core/validate';

export type DemodEqualizer = 'mmse' | 'none';

export interface DemodFilterDistortionResult {
  /** Decision-point SNR, linear. */
  snrLinear: number;
  /** Desired-sample power relative to the unfiltered carrier. */
  signalRel: number;
  /** Noise power at the decision point relative to unfiltered. */
  noiseRel: number;
  /** ISI power relative to the unfiltered desired sample. */
  isiRel: number;
}

function raisedCosineUnit(u: number, rollOff: number): number {
  const a = Math.abs(u);
  const inner = (1 - rollOff) / 2;
  const outer = (1 + rollOff) / 2;
  if (a <= inner) return 1;
  if (a >= outer || rollOff === 0) return 0;
  return 0.5 * (1 + Math.cos((Math.PI / rollOff) * (a - inner)));
}

export function demodFilterDistortion(params: {
  /** Es/N0 with no filter, linear, referred to the unfiltered matched-filter noise. */
  esN0Linear: number;
  /** Power response F of the filters at an offset from the carrier centre, Hz (>= 0, 1 = unfiltered). */
  powerResponse: (offsetHz: number) => number;
  symbolRateHz: number;
  rollOff: number;
  equalizer: DemodEqualizer;
  /** Nyquist-zone sample count (default 2048). */
  zonePoints?: number;
}): DemodFilterDistortionResult {
  const { esN0Linear, powerResponse, symbolRateHz, rollOff, equalizer } = params;
  const zonePoints = params.zonePoints ?? 2048;
  requirePositive('esN0Linear', esN0Linear, '');
  requirePositive('symbolRateHz', symbolRateHz, 'Hz');
  requireRange('rollOff', rollOff, 0, 1, '');
  requireRange('zonePoints', zonePoints, 16, 1_000_000, 'points');
  if (!Number.isInteger(zonePoints)) throw new RftkDomainError(`zonePoints = ${zonePoints} must be an integer`);
  const gs = new Float64Array(zonePoints);
  let sumG = 0;
  let sumN = 0;
  let sumInv = 0; // mean of 1 / (1 + SNR(f))
  let sumMmseNum = 0; // mean of SNR(f) / (1 + SNR(f))
  for (let i = 0; i < zonePoints; i++) {
    const u = -0.5 + (i + 0.5) / zonePoints;
    let g = 0;
    let n = 0;
    for (let m = -1; m <= 1; m++) {
      const rc = raisedCosineUnit(u + m, rollOff);
      if (rc === 0) continue;
      const f = powerResponse((u + m) * symbolRateHz);
      if (!Number.isFinite(f) || f < 0) throw new RangeError('powerResponse must return a finite value >= 0');
      g += rc * Math.sqrt(f);
      n += rc * f;
    }
    gs[i] = g;
    sumG += g;
    sumN += n;
    const snrF = n > 0 ? (esN0Linear * g * g) / n : 0;
    sumInv += 1 / (1 + snrF);
    sumMmseNum += snrF / (1 + snrF);
  }
  if (sumG === 0 && sumN === 0) {
    throw new RftkDomainError(
      'powerResponse is zero over the whole Nyquist zone: signal, noise and ISI are all zero and the decision-point SNR is 0/0',
    );
  }
  const meanG = sumG / zonePoints;
  const signalRel = meanG * meanG;
  const noiseRel = sumN / zonePoints;
  // ISI is the variance of Gf over the zone, summed as centred squares: E[G^2] - E[G]^2 cancels catastrophically
  // when Gf is nearly flat, and a flat filter has exactly zero ISI.
  let sumDev2 = 0;
  for (let i = 0; i < zonePoints; i++) {
    const d = (gs[i] as number) - meanG;
    sumDev2 += d * d;
  }
  const isiRel = sumDev2 / zonePoints;

  let snrLinear: number;
  if (equalizer === 'mmse') {
    // 1 / mean(1 / (1 + s)) - 1 = mean(s / (1 + s)) / mean(1 / (1 + s)): the ratio form has no subtraction of 1
    snrLinear = sumMmseNum / sumInv;
  } else {
    const denominator = noiseRel / esN0Linear + isiRel;
    snrLinear = denominator > 0 ? signalRel / denominator : esN0Linear;
  }
  return { snrLinear, signalRel, noiseRel, isiRel };
}
