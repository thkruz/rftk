/**
 * ADC impairments of a demodulator front end: quantisation noise and clipping distortion, combined with the
 * carrier's own Es/N0.
 *
 * Level convention: dBFS is the RMS level relative to a full-scale sine (0 dBFS is a sine whose peak is the
 * converter's full scale). Quantisation: an ideal N-bit converter driven by a full-scale sine has
 * SQNR = 6.0206 N + 1.7609 dB (Widrow quantisation theory; IEEE Std 1241-2010 uses the same ideal figure as its
 * reference for ENOB), the noise white over fs/2 (Nyquist band).
 * Clipping: a zero-mean Gaussian composite hard-clipped at full scale. Bussgang's theorem splits the output
 * into a x + d with d uncorrelated with x, a = erf(g / sqrt 2), g = clip level / RMS; the signal-to-distortion
 * ratio is a^2 / E[d^2] / sigma^2. Independent distortion terms add as 1/SNR = sum of 1/SNR_i.
 */
import { powerSumDb } from '../core/log-sum';
import { requireFinite, requirePositive, requireRange } from '../core/validate';
import { erfc } from './error-rate';

/** Ideal SQNR (dB) of an N-bit converter for a full-scale sine: 20 log10(2) N + 10 log10(1.5). */
export function adcFullScaleSineSqnrDb(params: { bits: number }): number {
  requireRange('bits', params.bits, 1, 32, 'bit');
  return 20 * Math.log10(2) * params.bits + 10 * Math.log10(1.5);
}

/**
 * Carrier-to-quantisation-noise ratio (dB) in the carrier's own symbol-rate bandwidth: the quantisation noise is
 * white over fs/2, so the share inside Rs is Rs / (fs/2). Needs Rs <= fs/2.
 */
export function adcQuantizationSnrInBandDb(params: {
  carrierLevelDbfs: number;
  bits: number;
  symbolRateHz: number;
  sampleRateHz: number;
}): number {
  requireFinite('carrierLevelDbfs', params.carrierLevelDbfs);
  requirePositive('symbolRateHz', params.symbolRateHz, 'Hz');
  requirePositive('sampleRateHz', params.sampleRateHz, 'Hz');
  if (params.symbolRateHz > params.sampleRateHz / 2) {
    throw new RangeError('symbolRateHz exceeds the Nyquist band sampleRateHz / 2');
  }
  return (
    params.carrierLevelDbfs + adcFullScaleSineSqnrDb({ bits: params.bits }) + 10 * Math.log10(params.sampleRateHz / 2 / params.symbolRateHz)
  );
}

/**
 * SDR for clip level / RMS g <= 1 from the Maclaurin series of the same quantities, divided through by g and g^2 so that
 * the result stays finite and exact as g -> 0 (the limit is the hard limiter, 2 / (pi - 2)). With
 * a = g a', a' = sqrt(2/pi) sum (-1)^n (g^2/2)^n / (n! (2n + 1)), and
 * E[(y - a x)^2] = g^2 D', D' = 1 - g a' - a'^2 + I', I' = sqrt(2/pi) g sum (-1)^n (g^2/2)^n / (n! (2n + 3)),
 * from E[y^2] = int_{|x|<g} x^2 phi dx + g^2 (1 - a). Direct evaluation through erfc loses digits to cancellation
 * as g -> 0; this form has none.
 */
function clippingSdrSmallClip(g: number): number {
  const h = (g * g) / 2;
  let term = 1; // (-h)^n / n!
  let sumA = 0;
  let sumI = 0;
  for (let n = 0; n < 60; n++) {
    sumA += term / (2 * n + 1);
    sumI += term / (2 * n + 3);
    term *= -h / (n + 1);
    if (Math.abs(term) < 1e-18) break;
  }
  const c = Math.sqrt(2 / Math.PI);
  const aPrime = c * sumA;
  const dPrime = 1 - g * aPrime - aPrime * aPrime + c * g * sumI;
  return (aPrime * aPrime) / dPrime;
}

/**
 * Signal-to-distortion ratio (linear) of a Gaussian composite at `compositeLevelDbfs` clipped at full scale.
 * Returns Infinity when the distortion is below double-precision resolution (very low drive).
 */
export function adcClippingSdrLinear(params: { compositeLevelDbfs: number }): number {
  requireFinite('compositeLevelDbfs', params.compositeLevelDbfs);
  const g = Math.sqrt(2 * 10 ** (-params.compositeLevelDbfs / 10)); // clip level / RMS
  if (g <= 1) return clippingSdrSmallClip(g);
  const tail = erfc(g / Math.SQRT2); // P(|x| > clip level)
  const a = 1 - tail; // erf(g / sqrt 2)
  // Distortion power E[(y - a x)^2] / sigma^2 = E[y^2] - a^2 with E[y^2] = a - g sqrt(2/pi) exp(-g^2/2) + g^2 tail.
  // Using a (1 - a) = a tail, the subtraction is written without the near-equal a and a^2 so a very small
  // distortion keeps its relative precision (it does not fall to the 1e-16 floor of E[y^2] - a^2).
  const distortion = tail * (a + g * g) - g * Math.sqrt(2 / Math.PI) * Math.exp((-g * g) / 2);
  if (distortion <= 1e-300) return Number.POSITIVE_INFINITY;
  return (a * a) / distortion;
}

/** Effective Es/N0 (dB) after independent ADC distortion terms: 1/SNR_eff = 1/SNR + sum 1/SNR_i. */
export function combineSnrDb(termsDb: readonly number[]): number {
  if (termsDb.length === 0) throw new RangeError('combineSnrDb needs at least one term');
  const finite: number[] = [];
  for (const t of termsDb) {
    if (t === Number.POSITIVE_INFINITY) continue;
    requireFinite('termDb', t);
    finite.push(-t);
  }
  // 1/SNR_eff in dB, referenced to its largest term so a 4000 dB single term returns itself.
  return finite.length === 0 ? Number.POSITIVE_INFINITY : -powerSumDb(finite);
}

/** Es/N0 penalty (dB, >= 0) a carrier takes from independent distortion terms (each a SNR in dB). */
export function esN0PenaltyDb(params: { esN0Db: number; distortionSnrDb: readonly number[] }): number {
  requireFinite('esN0Db', params.esN0Db);
  return params.esN0Db - combineSnrDb([params.esN0Db, ...params.distortionSnrDb]);
}
