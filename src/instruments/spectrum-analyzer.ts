/**
 * Swept/FFT spectrum-analyzer measurement math: noise-floor level versus resolution bandwidth, detector bias for
 * noise, integrated (channel) power from trace bins, and the reading of a signal through a Gaussian RBW filter.
 *
 * Conventions. Powers in dBm, bandwidths and offsets in Hz. "Noise bandwidth" is the equivalent noise bandwidth
 * (ENBW) of the RBW filter: the width of the rectangle with the same peak gain that passes the same white-noise
 * power. A bin reading is the power in that ENBW, so a power spectral density is reading / ENBW.
 *
 * Detector statistics assume the analyzer's detector sees noise as an exponentially distributed power (a
 * Rayleigh envelope, equal to a chi-square with 2 degrees of freedom) and that the bins combined by a detector or
 * by video averaging are statistically independent. A noise-like signal is treated the same way; a steady
 * carrier is not biased.
 */
import { BOLTZMANN_J_PER_K, REFERENCE_TEMPERATURE_K } from '../core/constants';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive, requireRange } from '../core/validate';
import { normalIntervalProbability } from './special';

/** Euler-Mascheroni constant (Abramowitz and Stegun 6.1.3). */
const EULER_GAMMA = 0.577_215_664_901_532_9;

/** 10 log10(e): converts a natural-log quantity to dB of power. */
const DB_PER_NEPER_POWER = 10 * Math.LOG10E;

/**
 * ENBW / RBW of a Gaussian RBW filter whose RBW is its -3 dB width: sqrt(pi / (4 ln 2)) = 1.0645.
 * Derivation: |H(f)|^2 = exp(-4 ln2 f^2 / RBW^2) integrates to RBW sqrt(pi / (4 ln 2)).
 */
export const GAUSSIAN_RBW_ENBW_FACTOR = Math.sqrt(Math.PI / (4 * Math.LN2));

/**
 * Mean of a log-detected (dB) exponentially distributed noise power relative to its true mean power:
 * E[10 log10 X] = -10 log10(e) gamma = -2.507 dB for X ~ Exp(1). This is the -2.51 dB log-average bias.
 */
export const LOG_DETECTED_NOISE_BIAS_DB = -DB_PER_NEPER_POWER * EULER_GAMMA;

/**
 * Standard deviation in dB of one log-detected exponential noise power:
 * 10 log10(e) pi / sqrt(6) = 5.571 dB (var of ln X is pi^2/6 for X ~ Exp(1)).
 */
export const LOG_DETECTED_NOISE_STD_DB = (DB_PER_NEPER_POWER * Math.PI) / Math.sqrt(6);

export type NoiseDetector = 'sample' | 'log-average' | 'peak' | 'power-average';

/** Noise bandwidth (ENBW) of a Gaussian RBW filter, Hz. */
export function gaussianRbwNoiseBandwidthHz(rbwHz: number): number {
  requirePositive('rbwHz', rbwHz, 'Hz');
  return rbwHz * GAUSSIAN_RBW_ENBW_FACTOR;
}

/**
 * Noise power an analyzer with noise figure NF adds at its input, in the noise bandwidth:
 * k T0 B + NF, dBm. This is the true (power) mean level, before any detector bias.
 */
export function analyzerNoiseFloorDbm(params: { noiseFigureDb: number; noiseBandwidthHz: number; temperatureK?: number }): number {
  requireNonNegative('noiseFigureDb', params.noiseFigureDb, 'dB');
  requirePositive('noiseBandwidthHz', params.noiseBandwidthHz, 'Hz');
  const temperatureK = params.temperatureK ?? REFERENCE_TEMPERATURE_K;
  requirePositive('temperatureK', temperatureK, 'K');
  const noiseW = BOLTZMANN_J_PER_K * temperatureK * params.noiseBandwidthHz;
  return 10 * Math.log10(noiseW) + 30 + params.noiseFigureDb;
}

/**
 * Mean of 10 log10 of the largest of m independent unit-mean exponential powers (m real, >= 1; the largest has
 * CDF (1 - e^-x)^m). Composite Simpson quadrature of the log-domain density m x e^-x (1 - e^-x)^(m-1) over
 * u = ln x in [-40, 4.5]; 20000 panels, error below 1e-9 dB (checked against the exact alternating binomial sum).
 */
function peakNoiseBiasDb(m: number): number {
  const lo = -40;
  const hi = 4.5;
  const panels = 20_000;
  const h = (hi - lo) / panels;
  const integrand = (u: number): number => {
    const x = Math.exp(u);
    return DB_PER_NEPER_POWER * u * m * x * Math.exp(-x) * (1 - Math.exp(-x)) ** (m - 1);
  };
  let sum = integrand(lo) + integrand(hi);
  for (let i = 1; i < panels; i += 1) {
    sum += integrand(lo + i * h) * (i % 2 === 1 ? 4 : 2);
  }
  return (sum * h) / 3;
}

/**
 * Mean bias, dB, of a detector's reading of noise relative to the true mean noise power.
 * - sample, log-average: one log-detected bin per point, -2.507 dB (video averaging in the log domain keeps it).
 * - power-average (RMS): 0 dB.
 * - peak over M independent bins (M real, >= 1): mean of 10 log10 of the largest of M exponential powers, by
 *   quadrature; M = 1 gives the sample value, and the bias is positive from about M = 6 on.
 */
export function detectorNoiseBiasDb(params: { detector: NoiseDetector; binsPerPoint?: number | undefined }): number {
  switch (params.detector) {
    case 'sample':
    case 'log-average':
      return LOG_DETECTED_NOISE_BIAS_DB;
    case 'power-average':
      return 0;
    case 'peak': {
      const bins = params.binsPerPoint ?? 1;
      requireFinite('binsPerPoint', bins);
      if (bins < 1) throw new RftkDomainError(`binsPerPoint = ${bins} must be >= 1`);
      return peakNoiseBiasDb(bins);
    }
    default:
      throw new RftkDomainError(`unknown detector ${String(params.detector)}`);
  }
}

/** Displayed level of the analyzer's own noise: floor (kT0 B + NF) plus the detector's bias, dBm. */
export function displayedAverageNoiseLevelDbm(params: {
  noiseFigureDb: number;
  noiseBandwidthHz: number;
  detector: NoiseDetector;
  binsPerPoint?: number | undefined;
  temperatureK?: number;
}): number {
  return analyzerNoiseFloorDbm(params) + detectorNoiseBiasDb({ detector: params.detector, binsPerPoint: params.binsPerPoint });
}

/**
 * Standard deviation, dB, of log-detected noise after averaging N independent video samples: 5.571 / sqrt(N).
 * N is the caller's count of independent samples averaged (for example RBW / VBW).
 */
export function logDetectedNoiseStdDb(independentAverages: number): number {
  requireFinite('independentAverages', independentAverages);
  if (independentAverages < 1) throw new RftkDomainError(`independentAverages = ${independentAverages} must be >= 1`);
  return LOG_DETECTED_NOISE_STD_DB / Math.sqrt(independentAverages);
}

/**
 * Noise power spectral density, dBm/Hz, from a displayed noise reading: the reading is corrected for the detector's
 * bias and normalised by the noise bandwidth, as a noise marker does.
 */
export function noiseDensityFromReadingDbmPerHz(params: {
  readingDbm: number;
  noiseBandwidthHz: number;
  detector: NoiseDetector;
  binsPerPoint?: number | undefined;
}): number {
  requireFinite('readingDbm', params.readingDbm);
  requirePositive('noiseBandwidthHz', params.noiseBandwidthHz, 'Hz');
  const bias = detectorNoiseBiasDb({ detector: params.detector, binsPerPoint: params.binsPerPoint });
  return params.readingDbm - bias - 10 * Math.log10(params.noiseBandwidthHz);
}

/**
 * Integrated power, dBm, of trace bins covering a channel: each bin reading P_i is the power in one ENBW, so the
 * density is P_i / ENBW and the integral over bins spaced binSpacingHz apart is sum(P_i) binSpacingHz / ENBW.
 * Bins are summed in linear power. The caller selects the bins inside the channel and passes true power readings
 * (an RMS/power-average detector, or log-detected noise already corrected for its bias).
 */
export function channelPowerDbm(params: { binPowersDbm: readonly number[]; binSpacingHz: number; noiseBandwidthHz: number }): number {
  const { binPowersDbm, binSpacingHz, noiseBandwidthHz } = params;
  if (binPowersDbm.length === 0) throw new RftkDomainError('binPowersDbm must contain at least one bin');
  requirePositive('binSpacingHz', binSpacingHz, 'Hz');
  requirePositive('noiseBandwidthHz', noiseBandwidthHz, 'Hz');
  let sumMw = 0;
  for (const power of binPowersDbm) {
    requireFinite('binPowersDbm[]', power);
    sumMw += 10 ** (power / 10);
  }
  return 10 * Math.log10((sumMw * binSpacingHz) / noiseBandwidthHz);
}

/**
 * Power, dBm, a Gaussian RBW filter (peak-normalised, -3 dB width = rbwHz) reads at offsetHz from the centre of a
 * signal of total power signalPowerDbm whose spectrum is flat over occupiedBandwidthHz (a rectangle; zero width is
 * a CW line). A line reads signalPower x exp(-4 ln2 offset^2 / RBW^2). A flat signal reads its density times the
 * filter's noise bandwidth over the part of the rectangle the filter covers, so a signal wider than the RBW reads
 * signalPower ENBW / occupiedBandwidth (down by 10 log(occupied / ENBW)) and one narrower than the RBW reads
 * its full power. The sign of offsetHz does not matter.
 */
export function gaussianRbwSignalReadingDbm(params: {
  signalPowerDbm: number;
  occupiedBandwidthHz: number;
  rbwHz: number;
  offsetHz?: number;
}): number {
  const { signalPowerDbm, occupiedBandwidthHz, rbwHz } = params;
  const offsetHz = params.offsetHz ?? 0;
  requireFinite('signalPowerDbm', signalPowerDbm);
  requireNonNegative('occupiedBandwidthHz', occupiedBandwidthHz, 'Hz');
  requirePositive('rbwHz', rbwHz, 'Hz');
  requireFinite('offsetHz', offsetHz);
  const sigmaHz = rbwHz / (2 * Math.sqrt(2 * Math.LN2));
  if (occupiedBandwidthHz === 0) {
    return signalPowerDbm - (DB_PER_NEPER_POWER * offsetHz * offsetHz) / (2 * sigmaHz * sigmaHz);
  }
  const half = occupiedBandwidthHz / 2;
  const fraction = normalIntervalProbability((-half - offsetHz) / sigmaHz, (half - offsetHz) / sigmaHz);
  const enbwHz = sigmaHz * Math.sqrt(2 * Math.PI);
  return signalPowerDbm + 10 * Math.log10((fraction * enbwHz) / occupiedBandwidthHz);
}

/** Points per Gauss-Legendre panel used by gaussianRbwRaisedCosineReadingDbm. */
const GAUSS_LEGENDRE_ORDER = 16;

/**
 * Nodes and weights of the n-point Gauss-Legendre rule on [-1, 1], found by Newton iteration on the Legendre
 * polynomial P_n (recurrence (k + 1) P_{k+1} = (2k + 1) x P_k - k P_{k-1}); weights 2 / ((1 - x^2) P_n'(x)^2).
 */
function gaussLegendreRule(n: number): { nodes: number[]; weights: number[] } {
  const nodes: number[] = new Array<number>(n).fill(0);
  const weights: number[] = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    let x = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5));
    let derivative = 1;
    for (let iteration = 0; iteration < 100; iteration += 1) {
      let previous = 1;
      let current = x;
      for (let k = 1; k < n; k += 1) {
        const next = ((2 * k + 1) * x * current - k * previous) / (k + 1);
        previous = current;
        current = next;
      }
      derivative = (n * (x * current - previous)) / (x * x - 1);
      const step = current / derivative;
      x -= step;
      if (Math.abs(step) < 1e-16) break;
    }
    nodes[i] = x;
    weights[i] = 2 / ((1 - x * x) * derivative * derivative);
  }
  return { nodes, weights };
}

const GAUSS_LEGENDRE = gaussLegendreRule(GAUSS_LEGENDRE_ORDER);

/**
 * Largest distance beyond the carrier's outer edge, in Gaussian standard deviations, that
 * gaussianRbwRaisedCosineReadingDbm evaluates. Past it the reading is below -1e13 dB, and the support points can no
 * longer be told apart in double precision across the panel width (tail width 80 sigma / z against an ulp of o).
 */
const MAX_OFFSET_BEYOND_EDGE_SIGMAS = 1e7;
/** Most Gauss-Legendre panels for one band, so an extreme symbol-rate-to-RBW ratio throws instead of running for hours. */
const MAX_PANELS = 20_000_000;

/**
 * Power, dBm, that a Gaussian RBW filter (peak-normalised, -3 dB width = rbwHz) reads at offsetHz from the centre
 * of a raised-cosine carrier of total power signalPowerDbm, symbol rate symbolRateHz and roll-off rollOff.
 *
 * Model. The carrier's power spectral density is S(f) = P RC(f) / Rs, where RC is the unit-peak raised cosine
 * (raisedCosineSpectrum) and the integral of RC over f is Rs (the Nyquist sum is 1), so S integrates to P. The
 * reading is the filter-weighted power
 *   P_read = integral S(f) exp(-4 ln2 (f - offset)^2 / rbw^2) df.
 * The integral is evaluated by composite 16-point Gauss-Legendre quadrature over the flat top and the two
 * roll-off bands separately (RC has continuous value but a kink in slope at the corner frequencies), with panels
 * sized so the Gaussian falls by at most e^4 across a panel (and no wider than its standard deviation
 * sigma = rbw / (2 sqrt(2 ln 2))). Only the part of the support where the Gaussian, relative to its value at the
 * support point nearest the offset, is above exp(-80) is integrated, and the Gaussian is scaled by that nearest-point
 * value, so a far-off offset returns a very negative but finite dB value instead of underflowing to -Infinity.
 * Domain limit: an offset more than 1e7 sigma beyond the carrier's outer edge (a reading below -1e13 dB), or a
 * symbol-rate-to-RBW ratio needing over 2e7 panels, throws RftkDomainError (double precision cannot resolve the tail there).
 *
 * Limits: roll-off 0 equals gaussianRbwSignalReadingDbm with a flat bandwidth of symbolRateHz; an RBW much
 * narrower than the carrier reads the flat-top level P ENBW / Rs at the centre (ENBW = 1.0645 rbw); an RBW much
 * wider than the carrier reads the CW value P exp(-4 ln2 offset^2 / rbw^2). The sign of offsetHz does not matter.
 * Reference: derivation in docs/validation/derivations.md#raised-cosine-through-gaussian-rbw; RC spectrum per
 * ETSI EN 302 307-1 clause 5.6 (see raisedCosineSpectrum).
 */
export function gaussianRbwRaisedCosineReadingDbm(params: {
  signalPowerDbm: number;
  symbolRateHz: number;
  rollOff: number;
  rbwHz: number;
  offsetHz?: number;
}): number {
  const { signalPowerDbm, symbolRateHz, rollOff, rbwHz } = params;
  const offsetHz = params.offsetHz ?? 0;
  requireFinite('signalPowerDbm', signalPowerDbm);
  requirePositive('symbolRateHz', symbolRateHz, 'Hz');
  requireRange('rollOff', rollOff, 0, 1, '');
  requirePositive('rbwHz', rbwHz, 'Hz');
  requireFinite('offsetHz', offsetHz);

  const sigmaHz = rbwHz / (2 * Math.sqrt(2 * Math.LN2));
  const innerHz = ((1 - rollOff) * symbolRateHz) / 2;
  const outerHz = ((1 + rollOff) * symbolRateHz) / 2;
  const o = Math.abs(offsetHz); // RC is even, so fold to a non-negative offset
  const nearestHz = Math.max(0, o - outerHz);
  // Distance beyond the nearest support point after which exp(-(x^2 + 2 z sigma x) / (2 sigma^2)) < exp(-80), z = nearest / sigma.
  const zNearest = nearestHz / sigmaHz;
  if (zNearest > MAX_OFFSET_BEYOND_EDGE_SIGMAS)
    throw new RftkDomainError(
      `offsetHz = ${offsetHz} Hz is ${zNearest.toExponential(2)} sigma beyond the carrier edge, more than ${MAX_OFFSET_BEYOND_EDGE_SIGMAS} sigma (rbwHz = ${rbwHz} Hz)`,
    );
  // Cancellation-free form of sigma (sqrt(z^2 + 160) - z).
  const tailHz = (160 * sigmaHz) / (Math.sqrt(zNearest * zNearest + 160) + zNearest);
  const reachHz = nearestHz + tailHz;
  const panelHz = Math.min(sigmaHz, tailHz / 20);
  const exponentScale = 1 / (2 * sigmaHz * sigmaHz);
  const rollOffWidthHz = rollOff * symbolRateHz;

  const rc = (f: number): number => (f <= innerHz ? 1 : 0.5 * (1 + Math.cos((Math.PI / rollOffWidthHz) * (f - innerHz))));
  // Integral over [lo, hi] of weight(f) exp(-exponentScale ((f - o)^2 - nearest^2)) df.
  const integrate = (loIn: number, hiIn: number, weight: (f: number) => number): number => {
    const lo = Math.max(loIn, o - reachHz);
    const hi = Math.min(hiIn, o + reachHz);
    if (!(hi > lo)) return 0;
    const panels = Math.max(1, Math.ceil((hi - lo) / panelHz));
    if (!Number.isFinite(panels) || panels > MAX_PANELS)
      throw new RftkDomainError(
        `symbolRateHz = ${symbolRateHz} Hz over rbwHz = ${rbwHz} Hz needs more than ${MAX_PANELS} quadrature panels`,
      );
    const panelWidth = (hi - lo) / panels;
    let sum = 0;
    for (let p = 0; p < panels; p += 1) {
      const centre = lo + (p + 0.5) * panelWidth;
      const halfWidth = panelWidth / 2;
      for (let q = 0; q < GAUSS_LEGENDRE_ORDER; q += 1) {
        const f = centre + halfWidth * (GAUSS_LEGENDRE.nodes[q] as number);
        const d = f - o;
        sum +=
          (GAUSS_LEGENDRE.weights[q] as number) *
          halfWidth *
          weight(f) *
          Math.exp(-exponentScale * ((Math.abs(d) - nearestHz) * (Math.abs(d) + nearestHz)));
      }
    }
    return sum;
  };

  // Flat top [-inner, inner], then the two roll-off bands (RC is even, so the weight uses |f|).
  const positiveHalf = integrate(-innerHz, innerHz, () => 1) + (rollOff > 0 ? integrate(innerHz, outerHz, rc) : 0);
  const mirrorHalf = rollOff > 0 ? integrate(-outerHz, -innerHz, (f) => rc(-f)) : 0;
  const weighted = positiveHalf + mirrorHalf;
  return signalPowerDbm + 10 * Math.log10(weighted / symbolRateHz) - DB_PER_NEPER_POWER * exponentScale * nearestHz * nearestHz;
}
