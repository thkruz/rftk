/**
 * Rain attenuation on a terrestrial line-of-sight path: ITU-R P.530-17 section 2.4.1 (long-term statistics of rain
 * attenuation), equations 32 to 36, with the changes of P.530-19 selectable.
 *
 * The method: specific attenuation gamma_R from P.838 at R_0.01, an effective path length d r with the distance factor r
 * of equation 32, A_0.01 = gamma_R d r (equation 33), and the power law of equations 34 to 36 for other time
 * percentages. R_0.01 (mm/h, 1 min integration) is a caller input; the P.837 map lookup is not implemented.
 *
 * What P.530-19 changed in this section, read from both texts: equation 32 is unchanged, but the limits are different.
 * P.530-17 caps r at 2.5 (use r = 2.5 when the denominator is below 0.4) and is stated valid to 100 GHz; P.530-19 drops
 * the cap, instead evaluates equation 32 with f no lower than 6 GHz, d no higher than 30 km and R_0.01 no lower than
 * 3 mm/h (gamma_R and the effective path A = gamma_R d r still use the actual values), and is stated valid to 175 GHz.
 * Equations 33 to 36 are unchanged. The revision is a required parameter because it is a policy choice.
 */
import { RftkDomainError, requireFinite, requirePositive, requireRange } from '../core/validate';
import { rainPolarizationCoefficientsP838, specificRainAttenuationP838 } from './rain';

const log10 = Math.log10;

/** Revision of Recommendation ITU-R P.530 whose section 2.4.1 limits apply. */
export type P530Revision = 'P.530-17' | 'P.530-19';

export interface TerrestrialRainDistanceFactorInput {
  frequencyGHz: number;
  /** Actual path length d, km, above 0. */
  pathLengthKm: number;
  /** Rain rate exceeded for 0.01 percent of the time (1 min integration), mm/h, above 0. */
  rainRate001MmPerH: number;
  /** Exponent alpha of the specific attenuation model (P.838), above 0. */
  alpha: number;
  revision: P530Revision;
}

/**
 * Distance factor r of equation 32: r = 1 / (0.477 d^0.633 R_0.01^(0.073 alpha) f^0.123 - 10.579 (1 - exp(-0.024 d))).
 * P.530-17: r = 2.5 when the denominator is below 0.4. P.530-19: f, d and R_0.01 are limited to at least 6 GHz, at most
 * 30 km and at least 3 mm/h inside this equation, with no cap on r. Throws when the denominator is not positive.
 */
export function terrestrialRainDistanceFactorP530(input: TerrestrialRainDistanceFactorInput): number {
  requirePositive('frequencyGHz', input.frequencyGHz, 'GHz');
  requirePositive('pathLengthKm', input.pathLengthKm, 'km');
  requirePositive('rainRate001MmPerH', input.rainRate001MmPerH, 'mm/h');
  requirePositive('alpha', input.alpha, '');
  let { frequencyGHz: f, pathLengthKm: d, rainRate001MmPerH: r001 } = input;
  if (input.revision === 'P.530-19') {
    f = Math.max(f, 6);
    d = Math.min(d, 30);
    r001 = Math.max(r001, 3);
  }
  const denominator = 0.477 * d ** 0.633 * r001 ** (0.073 * input.alpha) * f ** 0.123 - 10.579 * (1 - Math.exp(-0.024 * d));
  if (input.revision === 'P.530-17' && denominator < 0.4) return 2.5;
  if (!(denominator > 0)) throw new RftkDomainError(`equation 32 denominator ${denominator} is not positive`);
  return 1 / denominator;
}

/**
 * Ratio A_p / A_0.01 from equations 34 to 36 for annual time percentage p (0.001 to 1 percent):
 * C1 p^-(C2 + C3 log10 p), with C0 = 0.12 + 0.4 (log10 (f/10))^0.8 for f of 10 GHz or more and 0.12 below.
 */
export function terrestrialRainTimeScalingP530(frequencyGHz: number, percent: number): number {
  requirePositive('frequencyGHz', frequencyGHz, 'GHz');
  requireRange('percent', percent, 0.001, 1, '%');
  const c0 = frequencyGHz >= 10 ? 0.12 + 0.4 * log10(frequencyGHz / 10) ** 0.8 : 0.12;
  const c1 = 0.07 ** c0 * 0.12 ** (1 - c0);
  const c2 = 0.855 * c0 + 0.546 * (1 - c0);
  const c3 = 0.139 * c0 + 0.043 * (1 - c0);
  return c1 * percent ** -(c2 + c3 * log10(percent));
}

export interface TerrestrialRainAttenuationInput {
  frequencyGHz: number;
  /** Polarization tilt relative to horizontal, degrees: 0 horizontal, 90 vertical, 45 circular. The path is horizontal. */
  tiltDeg: number;
  pathLengthKm: number;
  /** R_0.01, mm/h, above 0. */
  rainRate001MmPerH: number;
  /** Annual time percentage p, 0.001 to 1. */
  percent: number;
  revision: P530Revision;
}

export interface TerrestrialRainAttenuationResult {
  /** gamma_R at R_0.01, dB/km (P.838-3, zero path elevation). */
  specificAttenuationDbPerKm: number;
  alpha: number;
  /** Distance factor r of equation 32. */
  distanceFactor: number;
  /** d_eff = d r, km. */
  effectivePathKm: number;
  /** A_0.01, dB (equation 33). */
  attenuation001Db: number;
  /** A_p, dB (equation 34). */
  attenuationDb: number;
}

/** P.530 section 2.4.1 steps 1 to 5: attenuation exceeded for p percent of an average year on a terrestrial path. */
export function terrestrialRainAttenuationP530(input: TerrestrialRainAttenuationInput): TerrestrialRainAttenuationResult {
  requireFinite('tiltDeg', input.tiltDeg);
  const base = { frequencyGHz: input.frequencyGHz, elevationDeg: 0, tiltDeg: input.tiltDeg };
  const { alpha } = rainPolarizationCoefficientsP838(base);
  const specificAttenuationDbPerKm = specificRainAttenuationP838({ ...base, rainRateMmPerH: input.rainRate001MmPerH });
  const distanceFactor = terrestrialRainDistanceFactorP530({
    frequencyGHz: input.frequencyGHz,
    pathLengthKm: input.pathLengthKm,
    rainRate001MmPerH: input.rainRate001MmPerH,
    alpha,
    revision: input.revision,
  });
  const effectivePathKm = input.pathLengthKm * distanceFactor;
  const attenuation001Db = specificAttenuationDbPerKm * effectivePathKm;
  return {
    specificAttenuationDbPerKm,
    alpha,
    distanceFactor,
    effectivePathKm,
    attenuation001Db,
    attenuationDb: attenuation001Db * terrestrialRainTimeScalingP530(input.frequencyGHz, input.percent),
  };
}
