/**
 * Resolution-bandwidth filter shape and sweep time of a swept spectrum analyzer.
 *
 * Source: Keysight Application Note 150, Spectrum Analysis Basics (5952-0292, Feb 2015 print), chapter 2 (sweep time,
 * ST = k Span / RBW^2, k in the 2 to 3 range for synchronously tuned near-Gaussian filters; ST proportional to
 * 1 / (RBW VBW) when the video bandwidth is below the resolution bandwidth) and chapter 3 (digital filters: the
 * near-Gaussian selectivity model H(f) = -3.01 dB x (f / (RBW / 2))^alpha, alpha = 2 for an ideal Gaussian filter and
 * 2.12 for the swept RBW filters of the application note, giving a 60 dB to 3 dB bandwidth ratio of 4.1:1).
 *
 * The constant k, the value of alpha and the table of available RBW settings (for example the 1-3-10 sequence) are
 * instrument properties. They are parameters here; rftk fixes none of them.
 */
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from '../core/validate';

/** The -3 dB point as a power ratio of one half: 10 log10(2) = 3.0103 dB (AN 150 prints it as 3.01 dB). */
const HALF_POWER_DB = 10 * Math.log10(2);

/**
 * Skirt attenuation (dB, >= 0) of the near-Gaussian RBW filter at `offsetHz` from its centre:
 * H = 10 log10(2) x (2 |offset| / RBW)^alpha. It is 3.0103 dB at half the RBW. `alpha` = 2 is a Gaussian filter;
 * AN 150 gives 2.12 for the swept RBW filters of the Keysight analyzers. The model is a skirt description; it is
 * not claimed to hold far into the stop band of a particular instrument.
 */
export function rbwSkirtAttenuationDb(params: { offsetHz: number; rbwHz: number; alpha: number }): number {
  requireFinite('offsetHz', params.offsetHz);
  requirePositive('rbwHz', params.rbwHz, 'Hz');
  requirePositive('alpha', params.alpha, '');
  return HALF_POWER_DB * ((2 * Math.abs(params.offsetHz)) / params.rbwHz) ** params.alpha;
}

/**
 * Ratio of the bandwidth at which the near-Gaussian RBW filter is `attenuationDb` down to its 3 dB bandwidth
 * (the "selectivity", AN 150 chapter 3): (attenuationDb / 10 log10(2))^(1 / alpha). With alpha = 2.12 and 60 dB it is
 * 4.1, the 4.1:1 printed in the application note. `attenuationDb` must be above the 3.0103 dB of the RBW itself.
 */
export function rbwSelectivityRatio(params: { attenuationDb: number; alpha: number }): number {
  requirePositive('alpha', params.alpha, '');
  requireFinite('attenuationDb', params.attenuationDb);
  if (!(params.attenuationDb > HALF_POWER_DB)) {
    throw new RftkDomainError(`attenuationDb = ${params.attenuationDb} dB must exceed the ${HALF_POWER_DB} dB of the RBW`);
  }
  return (params.attenuationDb / HALF_POWER_DB) ** (1 / params.alpha);
}

/**
 * Sweep time (s) that keeps the display calibrated: ST = k span / RBW^2 (AN 150 chapter 2). With a video bandwidth
 * below the resolution bandwidth the sweep time grows inversely with it, ST = k span / (RBW VBW), which the note gives as
 * an approximation; pass `vbwHz` to use it (a VBW at or above the RBW does not change the result). `k` is the
 * dimensionless constant of the filter and detector (2 to 3 for the near-Gaussian filters of the note); the caller
 * chooses it.
 */
export function sweepTimeS(params: { spanHz: number; rbwHz: number; k: number; vbwHz?: number }): number {
  requireNonNegative('spanHz', params.spanHz, 'Hz');
  requirePositive('rbwHz', params.rbwHz, 'Hz');
  requirePositive('k', params.k, '');
  const vbwHz = params.vbwHz;
  if (vbwHz !== undefined) {
    requirePositive('vbwHz', vbwHz, 'Hz');
    if (vbwHz < params.rbwHz) return (params.k * params.spanHz) / (params.rbwHz * vbwHz);
  }
  return (params.k * params.spanHz) / (params.rbwHz * params.rbwHz);
}

/** Inverse of {@link sweepTimeS} with VBW at or above RBW: the narrowest RBW, sqrt(k span / ST), that fits `sweepTimeS`. */
export function rbwForSweepTimeHz(params: { spanHz: number; sweepTimeS: number; k: number }): number {
  requirePositive('spanHz', params.spanHz, 'Hz');
  requirePositive('sweepTimeS', params.sweepTimeS, 's');
  requirePositive('k', params.k, '');
  return Math.sqrt((params.k * params.spanHz) / params.sweepTimeS);
}
