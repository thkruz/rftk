/**
 * Tropospheric amplitude scintillation, ITU-R P.618 section 2.4.1: long-term statistics of scintillation fade
 * depth on Earth-space paths at elevation angles of 5 degrees and above.
 * Domain stated by the method: 4 GHz <= f <= 55 GHz, elevation 5..90 deg, time percentage 0.01..50 %.
 * Outside it the functions throw; they never clamp.
 * Step 6: for x >= 7.0 the fade depth is zero for any time percentage (the stated threshold, applied explicitly).
 */
import { DEG_TO_RAD } from '../core/constants';
import { requireNonNegative, requirePositive, requireRange } from '../core/validate';

/** Height of the turbulent layer used by the method, m. */
export const SCINTILLATION_TURBULENCE_HEIGHT_M = 1000;

export interface ScintillationParams {
  /** Carrier frequency, GHz (4..55). */
  frequencyGHz: number;
  /** Elevation angle of the path, deg (5..90). */
  elevationDeg: number;
  /** Earth-station antenna physical diameter, m. */
  antennaDiameterM: number;
  /** Antenna aperture efficiency, 0 < eta <= 1 (the method recommends 0.5 when unknown). */
  antennaEfficiency: number;
  /** Median wet term of surface radio refractivity at the site, N-units (P.453 map value). */
  nWet: number;
  /** Percentage of an average year (or month) the fade depth is exceeded, % (0.01..50). */
  percent: number;
}

export interface ScintillationResult {
  /** Reference standard deviation of signal amplitude, dB: 3.6e-3 + 1e-4 Nwet. */
  sigmaRefDb: number;
  /** Effective turbulent path length, m. */
  effectivePathLengthM: number;
  /** Antenna averaging argument x = 1.22 D_eff^2 f / L. */
  x: number;
  /** Antenna averaging factor g(x). */
  antennaAveragingFactor: number;
  /** Standard deviation of the signal amplitude, dB. */
  sigmaDb: number;
  /** Time-percentage factor a(p). */
  percentFactor: number;
  /** Scintillation fade depth exceeded for `percent` of the time, dB. */
  fadeDepthDb: number;
}

/** Time-percentage factor a(p) = -0.061 (log p)^3 + 0.072 (log p)^2 - 1.71 log p + 3.0, log base 10, p in %. */
export function scintillationPercentFactor(percent: number): number {
  requireRange('percent', percent, 0.01, 50, '%');
  const lp = Math.log10(percent);
  return -0.061 * lp ** 3 + 0.072 * lp ** 2 - 1.71 * lp + 3.0;
}

/** Scintillation fade depth (dB) and its intermediates, ITU-R P.618 section 2.4.1 steps 1 to 7. */
export function scintillationFadeP618(params: ScintillationParams): ScintillationResult {
  requireRange('frequencyGHz', params.frequencyGHz, 4, 55, 'GHz');
  requireRange('elevationDeg', params.elevationDeg, 5, 90, 'deg');
  requirePositive('antennaDiameterM', params.antennaDiameterM, 'm');
  requireRange('antennaEfficiency', params.antennaEfficiency, Number.MIN_VALUE, 1, '');
  requireNonNegative('nWet', params.nWet, 'N-units');
  const a = scintillationPercentFactor(params.percent);

  const sinTheta = Math.sin(params.elevationDeg * DEG_TO_RAD);
  const sigmaRefDb = 3.6e-3 + 1e-4 * params.nWet;
  const h = SCINTILLATION_TURBULENCE_HEIGHT_M;
  const effectivePathLengthM = (2 * h) / (Math.sqrt(sinTheta ** 2 + 2.35e-4) + sinTheta);
  const dEff = Math.sqrt(params.antennaEfficiency) * params.antennaDiameterM;
  const x = (1.22 * dEff ** 2 * params.frequencyGHz) / effectivePathLengthM;
  // Step 6: x >= 7.0 gives zero fade depth for any time percentage. The Recommendation states this as "negative
  // square-root argument (x >= 7.0)", but with the published rounded coefficients the radicand is still positive at
  // x = 7.000 (+6.05e-6) and x = 7.001 (+1.24e-6) and turns negative only near x = 7.0013 (-4.2e-5 at x = 7.010).
  // The explicit threshold governs; g(x) is evaluated only below 7.
  let g = 0;
  if (x < 7) {
    const radicand = 3.86 * (x ** 2 + 1) ** (11 / 12) * Math.sin((11 / 6) * Math.atan(1 / x)) - 7.08 * x ** (5 / 6);
    // Cannot happen below 7 (the radicand is positive there); a negative value would mean the coefficients are wrong.
    if (radicand < 0) throw new RangeError(`scintillation g(x) radicand ${radicand} is negative at x = ${x} < 7`);
    g = Math.sqrt(radicand);
  }
  const sigmaDb = (sigmaRefDb * params.frequencyGHz ** (7 / 12) * g) / sinTheta ** 1.2;
  return {
    sigmaRefDb,
    effectivePathLengthM,
    x,
    antennaAveragingFactor: g,
    sigmaDb,
    percentFactor: a,
    fadeDepthDb: a * sigmaDb,
  };
}
