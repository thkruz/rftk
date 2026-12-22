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
import { erfcxLargeArgument, normalIntervalProbability } from './special';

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

/** Points of the Gauss-Legendre rule used on each quadrature panel of the raised-cosine reading. */
const GAUSS_LEGENDRE_ORDER = 10;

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
 * Largest distance beyond the carrier's outer edge, in Gaussian standard deviations, that the raised-cosine reading
 * evaluates. Past it the reading is below -1e13 dB, and the support points can no longer be told apart in double
 * precision across the integration window.
 */
const MAX_OFFSET_BEYOND_EDGE_SIGMAS = 1e7;
/** The integrand is dropped where the Gaussian, relative to its value at the support point nearest the offset, is below exp(-40). */
const WINDOW_EXPONENT = 80;
/** Beyond this many sigma from the carrier edge the flat-top term switches to the scaled form erfcx, which cannot overflow. */
const SCALED_FLAT_TOP_SIGMAS = 20;
/** Panels are no wider than this many sigma (10-point Gauss-Legendre error below 1e-15 relative at 2 sigma). */
const MAX_PANEL_SIGMAS = 2;

interface RaisedCosineRbwContext {
  signalPowerDbm: number;
  symbolRateHz: number;
  rollOff: number;
  sigmaHz: number;
  innerHz: number;
  outerHz: number;
  /** Roll-off width rollOff Rs, Hz. */
  widthHz: number;
  /** Angular wavenumber of the roll-off cosine, pi / width, rad/Hz. */
  k: number;
  /** exp(-k^2 sigma^2 / 2): the Gaussian-filtered amplitude of the roll-off cosine. */
  cosineGain: number;
}

function raisedCosineRbwContext(params: {
  signalPowerDbm: number;
  symbolRateHz: number;
  rollOff: number;
  rbwHz: number;
}): RaisedCosineRbwContext {
  const { signalPowerDbm, symbolRateHz, rollOff, rbwHz } = params;
  requireFinite('signalPowerDbm', signalPowerDbm);
  requirePositive('symbolRateHz', symbolRateHz, 'Hz');
  requireRange('rollOff', rollOff, 0, 1, '');
  requirePositive('rbwHz', rbwHz, 'Hz');
  const sigmaHz = rbwHz / (2 * Math.sqrt(2 * Math.LN2));
  const widthHz = rollOff * symbolRateHz;
  const k = widthHz > 0 ? Math.PI / widthHz : 0;
  return {
    signalPowerDbm,
    symbolRateHz,
    rollOff,
    sigmaHz,
    innerHz: ((1 - rollOff) * symbolRateHz) / 2,
    outerHz: ((1 + rollOff) * symbolRateHz) / 2,
    widthHz,
    k,
    cosineGain: Math.exp(-0.5 * k * k * sigmaHz * sigmaHz),
  };
}

/**
 * Scaled integral over the upper roll-off band [inner, outer] of RC(f) exp(-((f - centre)^2 - nearest^2) / (2 sigma^2)),
 * RC = sin^2(k (outer - f) / 2) (equal to (1 + cos(k (f - inner))) / 2, but exact at the outer edge where RC -> 0).
 * Only the window [centre - reach, centre + reach] matters. A window wholly inside the band uses the whole-line closed
 * form sigma sqrt(2 pi) (1 + exp(-k^2 sigma^2 / 2) cos(k (centre - inner))) / 2; otherwise composite 10-point
 * Gauss-Legendre over the window clipped to the band.
 */
function rollOffBandIntegral(c: RaisedCosineRbwContext, centre: number, nearestHz: number, reachHz: number, panelHz: number): number {
  const { sigmaHz, innerHz, outerHz, k } = c;
  const lo = Math.max(innerHz, centre - reachHz);
  const hi = Math.min(outerHz, centre + reachHz);
  if (!(hi > lo)) return 0;
  if (centre - reachHz >= innerHz && centre + reachHz <= outerHz) {
    return 0.5 * sigmaHz * Math.sqrt(2 * Math.PI) * (1 + c.cosineGain * Math.cos(k * (centre - innerHz)));
  }
  const exponentScale = 1 / (2 * sigmaHz * sigmaHz);
  const panels = Math.max(1, Math.ceil((hi - lo) / panelHz));
  const panelWidth = (hi - lo) / panels;
  const halfWidth = panelWidth / 2;
  let sum = 0;
  for (let p = 0; p < panels; p += 1) {
    const mid = lo + (p + 0.5) * panelWidth;
    let panelSum = 0;
    for (let q = 0; q < GAUSS_LEGENDRE_ORDER; q += 1) {
      const f = mid + halfWidth * (GAUSS_LEGENDRE.nodes[q] as number);
      const d = Math.abs(f - centre);
      const s = Math.sin(0.5 * k * (outerHz - f));
      panelSum += (GAUSS_LEGENDRE.weights[q] as number) * s * s * Math.exp(-exponentScale * ((d - nearestHz) * (d + nearestHz)));
    }
    sum += panelSum * halfWidth;
  }
  return sum;
}

/** Reading, dBm, of the raised-cosine carrier at one offset; the shared core of the single-point and trace functions. */
function raisedCosineRbwReadingDbm(c: RaisedCosineRbwContext, offsetHz: number): number {
  const { sigmaHz, innerHz, outerHz } = c;
  const o = Math.abs(offsetHz); // RC is even, so fold to a non-negative offset
  const nearestHz = Math.max(0, o - outerHz);
  const zNearest = nearestHz / sigmaHz;
  if (zNearest > MAX_OFFSET_BEYOND_EDGE_SIGMAS)
    throw new RftkDomainError(
      `offsetHz = ${offsetHz} Hz is ${zNearest.toExponential(2)} sigma beyond the carrier edge, more than ${MAX_OFFSET_BEYOND_EDGE_SIGMAS} sigma (rbwHz = ${(sigmaHz * 2 * Math.sqrt(2 * Math.LN2)).toPrecision(6)} Hz)`,
    );
  // Distance beyond the nearest support point after which the Gaussian, relative to its value there, is below exp(-40);
  // the cancellation-free form of sigma (sqrt(z^2 + 80) - z).
  const tailHz = (WINDOW_EXPONENT * sigmaHz) / (Math.sqrt(zNearest * zNearest + WINDOW_EXPONENT) + zNearest);
  const reachHz = nearestHz + tailHz;
  const panelHz = Math.min(MAX_PANEL_SIGMAS * sigmaHz, tailHz / 6);
  const sqrt2Pi = Math.sqrt(2 * Math.PI);
  const scale = 0.5 * zNearest * zNearest; // the Gaussian is multiplied by exp(scale) throughout

  // Flat top: sigma sqrt(2 pi) times the probability that a normal centred on the offset lies in [-inner, inner].
  let flat: number;
  if (o + reachHz <= innerHz) {
    flat = sigmaHz * sqrt2Pi; // the Gaussian's whole window lies inside the flat top
  } else if (zNearest <= SCALED_FLAT_TOP_SIGMAS) {
    flat = sigmaHz * sqrt2Pi * normalIntervalProbability((-innerHz - o) / sigmaHz, (innerHz - o) / sigmaHz) * Math.exp(scale);
  } else {
    // Both support ends lie on the same side of the offset: difference of two scaled upper tails.
    const root2Sigma = Math.SQRT2 * sigmaHz;
    const d1 = o - innerHz;
    const d2 = o + innerHz;
    const t1 = erfcxLargeArgument(d1 / root2Sigma) * Math.exp(-((d1 - nearestHz) * (d1 + nearestHz)) / (2 * sigmaHz * sigmaHz));
    const t2 = erfcxLargeArgument(d2 / root2Sigma) * Math.exp(-((d2 - nearestHz) * (d2 + nearestHz)) / (2 * sigmaHz * sigmaHz));
    flat = sigmaHz * Math.sqrt(Math.PI / 2) * (t1 - t2);
  }

  let weighted = flat;
  if (c.widthHz > 0) {
    weighted += rollOffBandIntegral(c, o, nearestHz, reachHz, panelHz);
    weighted += rollOffBandIntegral(c, -o, nearestHz, reachHz, panelHz);
  }
  return c.signalPowerDbm + 10 * Math.log10(weighted / c.symbolRateHz) - DB_PER_NEPER_POWER * scale;
}

/**
 * Power, dBm, that a Gaussian RBW filter (peak-normalised, -3 dB width = rbwHz) reads at offsetHz from the centre
 * of a raised-cosine carrier of total power signalPowerDbm, symbol rate symbolRateHz and roll-off rollOff.
 *
 * Model. The carrier's power spectral density is S(f) = P RC(f) / Rs, where RC is the unit-peak raised cosine
 * (raisedCosineSpectrum) and the integral of RC over f is Rs (the Nyquist sum is 1), so S integrates to P. The
 * reading is the filter-weighted power
 *   P_read = integral S(f) exp(-4 ln2 (f - offset)^2 / rbw^2) df.
 * Method. The flat top is a closed form, sigma sqrt(2 pi) times a normal-interval probability (sigma = rbw /
 * (2 sqrt(2 ln 2))). Each roll-off band, RC = sin^2(pi (outer - f) / (2 rollOff Rs)), is integrated against the
 * Gaussian only over the window where the Gaussian, relative to its value at the support point nearest the offset,
 * exceeds exp(-40); where that window lies wholly inside a band the integral is the closed form
 * sigma sqrt(2 pi) (1 + exp(-k^2 sigma^2 / 2) cos(k (offset - inner))) / 2 (k = pi / (rollOff Rs)), and elsewhere it is
 * composite 10-point Gauss-Legendre over panels no wider than 2 sigma. The Gaussian is scaled by its value at the
 * nearest support point, so a far-off offset returns a very negative but finite dB value instead of underflowing to
 * -Infinity. gaussianRbwRaisedCosineTraceDbm runs the same code over many offsets.
 * Domain limit: an offset more than 1e7 sigma beyond the carrier's outer edge (a reading below -1e13 dB) throws
 * RftkDomainError (double precision cannot resolve the tail there).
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
  const offsetHz = params.offsetHz ?? 0;
  const context = raisedCosineRbwContext(params);
  requireFinite('offsetHz', offsetHz);
  return raisedCosineRbwReadingDbm(context, offsetHz);
}

/** Most bins one gaussianRbwRaisedCosineTraceDbm call accepts (a 64-bit array of this size is 1 GB). */
const MAX_TRACE_BINS = 1 << 27;

/**
 * Readings, dBm, of a raised-cosine carrier through a Gaussian RBW at many offsets: element i equals
 * gaussianRbwRaisedCosineReadingDbm at offsetsHz[i] (or startOffsetHz + i stepHz) to better than 1e-9 dB, computed
 * by the same code with the carrier constants set up once, so a display trace of thousands of bins costs about a
 * millisecond (bins well inside the flat top or inside a roll-off band cost O(1); only bins within about 9 sigma of a
 * corner frequency run the short Gauss-Legendre quadrature). Give either offsetsHz or startOffsetHz, stepHz and count
 * (count a positive integer, stepHz finite and may be negative or zero), not both. Offsets are from the carrier centre,
 * Hz. A bin more than 1e7 sigma beyond the carrier edge throws RftkDomainError, as the single-point function does.
 */
export function gaussianRbwRaisedCosineTraceDbm(
  params: {
    signalPowerDbm: number;
    symbolRateHz: number;
    rollOff: number;
    rbwHz: number;
  } & (
    | { offsetsHz: ArrayLike<number>; startOffsetHz?: undefined; stepHz?: undefined; count?: undefined }
    | { startOffsetHz: number; stepHz: number; count: number; offsetsHz?: undefined }
  ),
): Float64Array {
  const context = raisedCosineRbwContext(params);
  if (params.offsetsHz !== undefined) {
    if (params.startOffsetHz !== undefined || params.stepHz !== undefined || params.count !== undefined)
      throw new RftkDomainError('give offsetsHz or startOffsetHz, stepHz and count, not both');
    const { offsetsHz } = params;
    const out = new Float64Array(offsetsHz.length);
    for (let i = 0; i < offsetsHz.length; i += 1) {
      const offsetHz = offsetsHz[i] as number;
      requireFinite('offsetsHz[]', offsetHz);
      out[i] = raisedCosineRbwReadingDbm(context, offsetHz);
    }
    return out;
  }
  const { startOffsetHz, stepHz, count } = params;
  if (startOffsetHz === undefined || stepHz === undefined || count === undefined)
    throw new RftkDomainError('give offsetsHz or all of startOffsetHz, stepHz and count');
  requireFinite('startOffsetHz', startOffsetHz);
  requireFinite('stepHz', stepHz);
  requireFinite('count', count);
  if (!Number.isInteger(count) || count < 1 || count > MAX_TRACE_BINS)
    throw new RftkDomainError(`count must be an integer from 1 to ${MAX_TRACE_BINS}, got ${count}`);
  const out = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    const offsetHz = startOffsetHz + i * stepHz;
    requireFinite('startOffsetHz + i stepHz', offsetHz);
    out[i] = raisedCosineRbwReadingDbm(context, offsetHz);
  }
  return out;
}
