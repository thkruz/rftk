/**
 * Hydrometeor-induced cross-polarization discrimination (XPD) from rain attenuation statistics,
 * ITU-R P.618-14 section 4.1, equations 71-78. Valid for 6 <= f <= 55 GHz and elevation <= 60 degrees.
 */
import { DEG_TO_RAD } from '../core/constants';
import { RftkDomainError, requireFinite, requirePositive, requireRange } from '../core/validate';

export const P618_XPD_FREQUENCY_RANGE_GHZ = [6, 55] as const;
export const P618_XPD_ELEVATION_RANGE_DEG = [0, 60] as const;
/** Time percentages for which section 4.1 step 5 gives the canting-angle spread: 1, 0.1, 0.01 and 0.001 %. */
export const P618_XPD_PERCENT_RANGE = [0.001, 1] as const;

/** Step 5: effective standard deviation of the raindrop canting angle, degrees, for 1, 0.1, 0.01, 0.001 % of the time. */
export function cantingAngleSigmaDegP618(percent: number): number {
  const table: readonly (readonly [number, number])[] = [
    [1, 0],
    [0.1, 5],
    [0.01, 10],
    [0.001, 15],
  ];
  for (const [p, sigma] of table) if (percent === p) return sigma;
  throw new RftkDomainError(
    `percent = ${percent} has no canting-angle sigma in P.618-14 section 4.1 (only 1, 0.1, 0.01 and 0.001 %); pass cantingSigmaDeg`,
  );
}

export interface CrossPolarizationP618Input {
  /** Co-polar rain attenuation A_p exceeded for `percent` of the time, dB, > 0 (P.618-14 eq 8). */
  rainAttenuationDb: number;
  frequencyGHz: number;
  /** Path elevation angle, degrees, 0 to 60. */
  elevationDeg: number;
  /** Polarization tilt angle against the horizontal, degrees (45 for circular). */
  tiltDeg: number;
  /** Time percentage p, 0.001 to 1. */
  percent: number;
  /**
   * Effective canting-angle standard deviation, degrees. Omit for p = 1, 0.1, 0.01, 0.001 % (0, 5, 10, 15 degrees,
   * step 5); any other percentage needs the value from the caller.
   */
  cantingSigmaDeg?: number;
}

export interface CrossPolarizationP618Result {
  /** XPD not exceeded for p percent of the time, including ice, dB (eq 78). */
  xpdDb: number;
  /** Rain-only XPD (eq 76), dB. */
  xpdRainDb: number;
  cfDb: number;
  /** V(f) of eq 72. */
  vf: number;
  /** C_A = V(f) log10(A_p), dB (eq 72); XPD_rain subtracts it. */
  caDb: number;
  ctauDb: number;
  cthetaDb: number;
  csigmaDb: number;
  ciceDb: number;
}

/**
 * Rain and ice XPD, P.618-14 section 4.1 steps 1-8 (eq 71-78). The band edges 9 and 36 GHz (and 20, 40 GHz in V(f))
 * are printed in both neighbouring ranges; this function takes the lower band for f below the edge and the upper band
 * at the edge. The two bands differ by under 0.1 dB in C_f at 9 GHz and agree at 20 and 40 GHz in V(f).
 * Throws RftkDomainError outside the domain; never clamps.
 */
export function crossPolarizationDiscriminationP618(input: CrossPolarizationP618Input): CrossPolarizationP618Result {
  const { frequencyGHz: f, elevationDeg: theta, tiltDeg: tau, percent: p } = input;
  requireRange('frequencyGHz', f, ...P618_XPD_FREQUENCY_RANGE_GHZ, 'GHz');
  requireRange('elevationDeg', theta, ...P618_XPD_ELEVATION_RANGE_DEG, 'deg');
  requireRange('percent', p, ...P618_XPD_PERCENT_RANGE, '%');
  requirePositive('rainAttenuationDb', input.rainAttenuationDb, 'dB');
  requireFinite('tiltDeg', tau);
  const sigma = input.cantingSigmaDeg ?? cantingAngleSigmaDegP618(p);
  requireFinite('cantingSigmaDeg', sigma);

  const lf = Math.log10(f);
  const cf = f < 9 ? 60 * lf - 28.3 : f < 36 ? 26 * lf + 4.1 : 35.9 * lf - 11.3; // eq 71
  const vf = f < 9 ? 30.8 * f ** -0.21 : f < 20 ? 12.8 * f ** 0.19 : f < 40 ? 22.6 : 13.0 * f ** 0.15; // eq 72
  const ca = vf * Math.log10(input.rainAttenuationDb); // eq 72
  const ctau = -10 * Math.log10(1 - 0.484 * (1 + Math.cos(4 * tau * DEG_TO_RAD))); // eq 73
  const ctheta = -40 * Math.log10(Math.cos(theta * DEG_TO_RAD)); // eq 74
  const csigma = 0.0053 * sigma * sigma; // eq 75
  const xpdRain = cf - ca + ctau + ctheta + csigma; // eq 76
  const cice = (xpdRain * (0.3 + 0.1 * Math.log10(p))) / 2; // eq 77
  return {
    xpdDb: xpdRain - cice, // eq 78
    xpdRainDb: xpdRain,
    cfDb: cf,
    vf,
    caDb: ca,
    ctauDb: ctau,
    cthetaDb: ctheta,
    csigmaDb: csigma,
    ciceDb: cice,
  };
}
