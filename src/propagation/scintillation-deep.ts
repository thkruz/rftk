/**
 * Deep-fading part of the scintillation/multipath fading distribution at low elevation,
 * ITU-R P.618-14 section 2.4.2, equations 50-56 (average year and average annual worst month).
 *
 * Inputs the Recommendation takes from other sources stay the caller's: the apparent boresight elevation angle
 * (step 1, ITU-R P.834 section 4) and p_L, the percentage of time the refractivity gradient in the lowest 100 m is below
 * -100 N/km in the worst of the four seasonal months (ITU-R P.453 Figs 8-11).
 */
import { DEG_TO_RAD } from '../core/constants';
import { requireNonNegative, requirePositive, requireRange } from '../core/validate';

/** Stated range of the equations: "at least" 1 to 45 GHz. */
export const P618_DEEP_FADE_FREQUENCY_RANGE_GHZ = [1, 45] as const;
/** Stated range of the equations: "at least" 0.5 to 5 degrees apparent elevation, as mrad. */
export const P618_DEEP_FADE_ELEVATION_RANGE_MRAD = [0.5 * DEG_TO_RAD * 1000, 5 * DEG_TO_RAD * 1000] as const;
export const P618_DEEP_FADE_PERCENT_RANGE = [0.001, 50] as const;
/** The equations are valid for fades of at least this depth, dB. */
export const P618_DEEP_FADE_MIN_DB = 25;

export type DeepFadePathKind = 'land-low' | 'land-high' | 'water';

/**
 * Table 3 coefficient C0 of eq 50. `land-low`: entirely over land, earth-station antenna below 700 m: 76.
 * `land-high`: antenna above 700 m: 70. `water`: 76 + 6 r, with r the fraction (0 to 1) of the path over water or
 * adjacent coastal areas.
 */
export function deepFadeC0P618(kind: DeepFadePathKind, waterFraction = 0): number {
  if (kind === 'land-low') return 76;
  if (kind === 'land-high') return 70;
  requireRange('waterFraction', waterFraction, 0, 1, '');
  return 76 + 6 * waterFraction;
}

export interface DeepFadeP618Input {
  frequencyGHz: number;
  /** Apparent boresight elevation angle, mrad (P.834 section 4 applied to the free-space elevation). */
  apparentElevationMrad: number;
  /** Percentage of time the fade is exceeded, 0.001 to 50. */
  percent: number;
  /** Earth-station latitude, degrees, [-90, 90]; selects C_Lat (eq 51-53) and the sign in eq 55. */
  latitudeDeg: number;
  /** p_L of the worst of the four seasonal months, percent (P.453); > 0. */
  refractivityGradientPercent: number;
  /** Table 3 coefficient C0 (see `deepFadeC0P618`). */
  c0: number;
  /** `false` (default): average year, eq 54. `true`: average annual worst month, eq 56. */
  worstMonth?: boolean;
}

export interface DeepFadeP618Result {
  /** Fade depth A(p) exceeded for p percent of the time, dB. */
  fadeDepthDb: number;
  /** Geoclimatic factor K_w (eq 50). */
  kw: number;
  /** v of eq 55 (average year only; 0 for the worst-month form, which does not use it). */
  nuDb: number;
  /** True when A(p) >= 25 dB, the condition the Recommendation states for the equations. */
  withinValidFadeDepth: boolean;
}

/** Equation 51-53: latitude term C_Lat of the geoclimatic factor. */
function cLat(absLat: number): number {
  if (absLat <= 53) return 0;
  if (absLat <= 60) return -53 + absLat;
  return 7;
}

/**
 * Deep fade depth A(p), dB. Throws RftkDomainError outside the stated ranges; never clamps. Whether A(p) reached
 * 25 dB is reported in `withinValidFadeDepth`; the value is returned either way so a caller can decide.
 */
export function scintillationDeepFadeP618(input: DeepFadeP618Input): DeepFadeP618Result {
  const { frequencyGHz: f, apparentElevationMrad: theta, percent: p, latitudeDeg } = input;
  requireRange('frequencyGHz', f, ...P618_DEEP_FADE_FREQUENCY_RANGE_GHZ, 'GHz');
  requireRange('apparentElevationMrad', theta, ...P618_DEEP_FADE_ELEVATION_RANGE_MRAD, 'mrad');
  requireRange('percent', p, ...P618_DEEP_FADE_PERCENT_RANGE, '%');
  requireRange('latitudeDeg', latitudeDeg, -90, 90, 'deg');
  requirePositive('refractivityGradientPercent', input.refractivityGradientPercent, '%');
  requireNonNegative('c0', input.c0, '');
  const kw = input.refractivityGradientPercent ** 1.5 * 10 ** ((input.c0 + cLat(Math.abs(latitudeDeg))) / 10); // eq 50
  const common = 10 * Math.log10(kw) + 9 * Math.log10(f) - 10 * Math.log10(p);
  if (input.worstMonth) {
    const fade = common - 55 * Math.log10(1 + theta); // eq 56
    return { fadeDepthDb: fade, kw, nuDb: 0, withinValidFadeDepth: fade >= P618_DEEP_FADE_MIN_DB };
  }
  const sign = Math.abs(latitudeDeg) <= 45 ? 1 : -1;
  const nu = -1.8 - 5.6 * Math.log10(1.1 + sign * Math.abs(Math.cos(2 * latitudeDeg * DEG_TO_RAD)) ** 0.7); // eq 55
  const fade = common - nu - 59.5 * Math.log10(1 + theta); // eq 54
  return { fadeDepthDb: fade, kw, nuDb: nu, withinValidFadeDepth: fade >= P618_DEEP_FADE_MIN_DB };
}
