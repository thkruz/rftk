/**
 * Apparent elevation angle of a space station on a slant path, ITU-R P.834-9 section 4 (refraction correction at the
 * Earth's surface): visibility check (equations 8 to 11) and the explicit solution of equation 12 (equations 13 and 14).
 *
 * The station altitude `h` is the height of the Earth station above mean sea level in km; where it comes from (ITU-R
 * P.1511 or a survey) is the caller's choice. Nothing is clamped: outside the stated domain the functions throw.
 */

import { RftkDomainError, requireRange } from '../core/validate';

/** Stated range of the fits: station altitude 0 to 3 km (section 4.2). */
export const P834_ALTITUDE_RANGE_KM = [0, 3] as const;
/** Upper free-space elevation bound of the fits, degrees (section 4.2: theta_m <= theta <= 10 degrees). */
export const P834_MAX_ELEVATION_DEG = 10;
/** Earth radius used by section 4.2, km. */
export const P834_EARTH_RADIUS_KM = 6370;

/** Equation 14: refraction correction tau_s(h, theta_0) in degrees as a function of the free-space elevation. */
export function refractionCorrectionP834(altitudeKm: number, freeSpaceElevationDeg: number): number {
  const h = altitudeKm;
  const t = freeSpaceElevationDeg;
  return 1 / (1.728 + 0.5411 * t + 0.03723 * t * t + h * (0.1815 + 0.06272 * t + 0.0138 * t * t) + h * h * (0.01727 + 0.008288 * t));
}

/** Equation 9: refraction correction tau(h, theta) in degrees as a function of the apparent elevation. */
function refractionCorrectionApparent(h: number, theta: number): number {
  return (
    1 / (1.314 + 0.6437 * theta + 0.02869 * theta * theta + h * (0.2305 + 0.09428 * theta + 0.01096 * theta * theta) + 0.008583 * h * h)
  );
}

/** Equation 8: n(x) = 1 + a exp(-b x), x in km. */
function refractiveIndex(xKm: number): number {
  return 1 + 0.000315 * Math.exp(-0.1361 * xKm);
}

/**
 * Smallest free-space elevation, degrees, at which the space station is visible (equations 10 and 11): the beam grazing
 * the Earth at apparent angle theta_m = -acos(r n(0) / ((r + h) n(h))) is bent by tau(h, theta_m) of equation 9.
 */
export function minimumVisibleElevationP834(altitudeKm: number): number {
  requireRange('altitudeKm', altitudeKm, ...P834_ALTITUDE_RANGE_KM, 'km');
  const r = P834_EARTH_RADIUS_KM;
  const thetaM = -Math.acos((r / (r + altitudeKm)) * (refractiveIndex(0) / refractiveIndex(altitudeKm))) * (180 / Math.PI);
  return thetaM - refractionCorrectionApparent(altitudeKm, thetaM);
}

export interface ApparentElevationP834 {
  /** Refraction correction tau_s, degrees (equation 14). */
  refractionDeg: number;
  /** Apparent elevation angle theta = theta_0 + tau_s, degrees (equation 13). */
  apparentElevationDeg: number;
}

/**
 * Apparent elevation angle (equations 13 and 14) from the free-space elevation `freeSpaceElevationDeg` for a station at
 * `altitudeKm`. Throws RftkDomainError when the station is not visible (equation 11), when the altitude is outside 0 to
 * 3 km or when the free-space elevation is above 10 degrees.
 */
export function apparentElevationP834(altitudeKm: number, freeSpaceElevationDeg: number): ApparentElevationP834 {
  requireRange('altitudeKm', altitudeKm, ...P834_ALTITUDE_RANGE_KM, 'km');
  requireRange('freeSpaceElevationDeg', freeSpaceElevationDeg, -90, P834_MAX_ELEVATION_DEG, 'deg');
  if (freeSpaceElevationDeg < minimumVisibleElevationP834(altitudeKm)) {
    throw new RftkDomainError(`freeSpaceElevationDeg = ${freeSpaceElevationDeg} deg: space station not visible (P.834-9 equation 11)`);
  }
  const refractionDeg = refractionCorrectionP834(altitudeKm, freeSpaceElevationDeg);
  return { refractionDeg, apparentElevationDeg: freeSpaceElevationDeg + refractionDeg };
}
