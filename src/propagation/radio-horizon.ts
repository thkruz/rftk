/**
 * Radio horizon over a smooth spherical Earth with an effective Earth radius.
 *
 * Refraction is handled by the effective Earth radius R_e = k a (ITU-R P.834-9 section 2, eq. 3), which straightens the
 * rays. The effective Earth radius factor k is a required input with no default: k = 4/3 is a convention for a standard
 * atmosphere, not a physical constant, and the Recommendations state other values (ITU-R P.452-18 eq. 5 gives the median
 * from the surface refractivity, and 3 for 0 % of the time). The geometric Earth radius a defaults to 6371 km, the
 * average value ITU-R P.452-18 (section 4.3) and P.526-16 (section 4.4) use.
 *
 * Distance to the radio horizon: d = sqrt(2 R_e h), one terminal term of the marginal line-of-sight distance
 * d_los = sqrt(2 a_p) (sqrt(0.001 h_tep) + sqrt(0.001 h_rep)) km, a_p in km and heights in m (ITU-R P.2001-6, Attachment A,
 * eq. A.2, with a_p = R_e). It is the small-height form of the exact tangent length
 * sqrt(2 R_e h + h^2); the relative difference is at most h / (4 R_e), under 1e-3 for heights up to a few tens of km
 * with k = 4/3. Heights are above the smooth Earth surface that carries the radius; terrain is not modelled.
 */
import { requireFinite, requireNonNegative, requirePositive } from '../core/validate';
import { SMOOTH_EARTH_GEOMETRIC_RADIUS_KM } from './smooth-earth';

export interface RadioHorizonParams {
  /** Antenna height above the smooth Earth surface, m (>= 0). */
  antennaHeightM: number;
  /** Effective Earth radius factor k, > 0. Required: no default is supplied. */
  effectiveEarthRadiusFactor: number;
  /** Geometric Earth radius a, km. Default 6371. */
  earthRadiusKm?: number;
}

/** Effective Earth radius R_e = k a, m (ITU-R P.834-9 section 2, eq. 3). */
export function effectiveEarthRadiusM(params: { effectiveEarthRadiusFactor: number; earthRadiusKm?: number }): number {
  const a = params.earthRadiusKm ?? SMOOTH_EARTH_GEOMETRIC_RADIUS_KM;
  requirePositive('effectiveEarthRadiusFactor', params.effectiveEarthRadiusFactor, '');
  requirePositive('earthRadiusKm', a, 'km');
  return params.effectiveEarthRadiusFactor * a * 1e3;
}

/** Distance from an antenna to its radio horizon, m: d = sqrt(2 k a h). */
export function radioHorizonDistanceM(params: RadioHorizonParams): number {
  requireFinite('antennaHeightM', params.antennaHeightM);
  requireNonNegative('antennaHeightM', params.antennaHeightM, 'm');
  return Math.sqrt(2 * effectiveEarthRadiusM(params) * params.antennaHeightM);
}

/**
 * Longest line-of-sight distance between two antennas over the smooth effective Earth, m: the sum of the two horizon
 * distances, d_max = sqrt(2 k a h1) + sqrt(2 k a h2) (ITU-R P.2001-6, Attachment A, eq. A.2).
 */
export function maxLineOfSightDistanceM(params: {
  antenna1HeightM: number;
  antenna2HeightM: number;
  effectiveEarthRadiusFactor: number;
  earthRadiusKm?: number;
}): number {
  const { antenna1HeightM, antenna2HeightM, ...common } = params;
  return (
    radioHorizonDistanceM({ ...common, antennaHeightM: antenna1HeightM }) +
    radioHorizonDistanceM({ ...common, antennaHeightM: antenna2HeightM })
  );
}
