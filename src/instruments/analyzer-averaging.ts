/**
 * Spectrum-analyzer averaging statistics and preamplifier effect on displayed noise (matrix batch AN1).
 *
 * Sources: Keysight 5966-4008E, Spectrum and Signal Analyzer Measurements and Noise, p. 20 (log averaging versus
 * power averaging of noise); Keysight AN 150, Spectrum Analysis Basics (5952-0292), chapter 2 (trace averaging) and
 * chapter 5 (preamplifiers). Composition only: the Friis cascade is `cascadeNoiseFigureDb`, the detector bias is
 * `detectorNoiseBiasDb`.
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';
import { cascadeNoiseFigureDb } from '../link/noise';
import { displayedAverageNoiseLevelDbm, type NoiseDetector } from './spectrum-analyzer';

/**
 * Variance of log-averaged noise over the variance of power-averaged noise for the same independent samples:
 * pi^2 / 6 = 1.645 (the variance of ln x for a unit exponential power x is polygamma(1, 1), and the variance of x is 1).
 * Keysight 5966-4008E p. 20 prints 1.64.
 */
export const LOG_TO_POWER_AVERAGING_VARIANCE_RATIO = Math.PI ** 2 / 6;

/**
 * Standard deviation, dB, of a noise level obtained by averaging the POWER of N independent samples (first order,
 * large N): (10 / ln 10) / sqrt(N) = 4.343 / sqrt(N). Equals the log-averaged value logDetectedNoiseStdDb(N) divided
 * by sqrt(pi^2 / 6). Keysight 5966-4008E p. 20 prints 4.35 dB for one sample. The first-order form is the one that
 * page prints for results made of many cells ("the log scale is linear enough"); the exact value is
 * (10 / ln 10) sqrt(polygamma(1, N)), larger by about 1 / (4 N) in relative terms, so N should be 10 or more.
 */
export function powerAveragedNoiseStdDb(independentAverages: number): number {
  requireFinite('independentAverages', independentAverages);
  if (independentAverages < 1) throw new RftkDomainError(`independentAverages = ${independentAverages} must be >= 1`);
  return (10 * Math.LOG10E) / Math.sqrt(independentAverages);
}

/**
 * Trace averaging, one sweep: A_avg = A_n / n + (n - 1) / n A_prior_avg (Keysight AN 150 chapter 2). `sweepIndex` is
 * n, the 1-based number of the current sweep; sweep 1 returns the measured value. Quantities are in whatever linear
 * or dB unit the caller averages in.
 */
export function traceAverageUpdate(params: { priorAverage: number; measured: number; sweepIndex: number }): number {
  requireFinite('priorAverage', params.priorAverage);
  requireFinite('measured', params.measured);
  requireFinite('sweepIndex', params.sweepIndex);
  if (!Number.isInteger(params.sweepIndex) || params.sweepIndex < 1) {
    throw new RftkDomainError(`sweepIndex = ${params.sweepIndex} must be an integer >= 1`);
  }
  const n = params.sweepIndex;
  return params.measured / n + ((n - 1) / n) * params.priorAverage;
}

/**
 * Displayed average noise level, dBm, of a preamplifier in front of a spectrum analyzer: the Friis cascade of the
 * preamplifier (gain, noise figure) and the analyzer (noise figure) referred to the preamplifier input, kT0 B plus that
 * system noise figure, plus the detector bias (-2.51 dB for log detection). Valid for any preamplifier; Keysight AN 150
 * p. 78 gives its two limiting cases (system NF about NF_pre when NF_pre + G_pre >= NF_SA + 15 dB, NF_SA - G_pre when
 * NF_pre + G_pre <= NF_SA - 10 dB), which this exact cascade contains.
 */
export function preampDisplayedNoiseLevelDbm(params: {
  preampGainDb: number;
  preampNoiseFigureDb: number;
  analyzerNoiseFigureDb: number;
  noiseBandwidthHz: number;
  detector: NoiseDetector;
  binsPerPoint?: number | undefined;
  temperatureK?: number;
}): number {
  requirePositive('noiseBandwidthHz', params.noiseBandwidthHz, 'Hz');
  const system = cascadeNoiseFigureDb([
    { gainDb: params.preampGainDb, noiseFigureDb: params.preampNoiseFigureDb },
    { gainDb: 0, noiseFigureDb: params.analyzerNoiseFigureDb },
  ]);
  return displayedAverageNoiseLevelDbm({
    noiseFigureDb: system.noiseFigureDb,
    noiseBandwidthHz: params.noiseBandwidthHz,
    detector: params.detector,
    binsPerPoint: params.binsPerPoint,
    ...(params.temperatureK === undefined ? {} : { temperatureK: params.temperatureK }),
  });
}
