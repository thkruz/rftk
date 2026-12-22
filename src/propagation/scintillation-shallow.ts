/**
 * Shallow-fading part of the scintillation/multipath fading distribution at free-space elevation angles below 5
 * degrees, ITU-R P.618-14 section 2.4.3, equations 57 to 64: a cubic exponential interpolation of the fade depth between
 * the deep-fade law of section 2.4.2 at A = 25 dB (apparent elevation theta_1) and the section 2.4.1 scintillation fade at
 * 5 degrees free-space elevation (apparent elevation theta_2 from ITU-R P.834-9 equations 13 and 14).
 *
 * Caller inputs (the Recommendation takes them from other sources): p_L (ITU-R P.453), the Table 3 coefficient C0, the
 * median wet refractivity N_wet (P.453), the antenna, and the station altitude above mean sea level in km (for P.834).
 * Notes on the printed text: the sentence under equation 57 cites equation 56 for nu; nu is defined in equation 55 and
 * this module uses that. h_L = 1000 m (section 2.4.1 step 3).
 */
import { DEG_TO_RAD } from '../core/constants';
import { RftkDomainError, requireFinite, requireRange } from '../core/validate';
import { apparentElevationP834 } from './refraction-p834';
import { SCINTILLATION_TURBULENCE_HEIGHT_M, scintillationFadeP618 } from './scintillation';
import { scintillationDeepFadeP618 } from './scintillation-deep';

/** Free-space elevation of the upper end point of the interpolation, degrees (eq 59). */
export const P618_SHALLOW_UPPER_ELEVATION_DEG = 5;
/** Frequency range: intersection of section 2.4.1 (4 to 55 GHz) and section 2.4.2 (1 to 45 GHz). */
const P618_SHALLOW_FREQUENCY_RANGE_GHZ = [4, 45] as const;

export interface ShallowFadeP618Input {
  frequencyGHz: number;
  /** Desired apparent elevation angle theta, mrad; must lie in [theta_1, theta_2]. */
  apparentElevationMrad: number;
  /** Percentage of time the fade is exceeded, 0.01 to 50. */
  percent: number;
  /** Earth-station latitude, degrees (eq 50 to 55). */
  latitudeDeg: number;
  /** p_L of the worst of the four seasonal months, percent (P.453). */
  refractivityGradientPercent: number;
  /** Table 3 coefficient C0 (`deepFadeC0P618`). */
  c0: number;
  /** `false` (default): average year. `true`: average annual worst month. */
  worstMonth?: boolean;
  antennaDiameterM: number;
  antennaEfficiency: number;
  /** Median wet term of surface radio refractivity, N-units (P.453). */
  nWet: number;
  /** Earth-station altitude above mean sea level, km (0 to 3), for the P.834 apparent elevation at 5 degrees. */
  stationAltitudeKm: number;
}

export interface ShallowFadeP618Result {
  /** Fade depth A(p) at the requested apparent elevation, dB (eq 64). */
  fadeDepthDb: number;
  /** theta_1, mrad (eq 57): apparent elevation where the deep-fade law gives 25 dB. */
  theta1Mrad: number;
  /** theta_2, mrad: apparent elevation for 5 degrees free-space elevation (P.834 eq 13, 14). */
  theta2Mrad: number;
  /** A_1' of eq 58, dB/mrad. */
  a1PrimeDbPerMrad: number;
  /** A_2 of eq 59, dB. */
  a2Db: number;
  /** A_2' of eq 60, dB/mrad. */
  a2PrimeDbPerMrad: number;
  /** g'(x)/g(x) of eq 61 at 5 degrees. */
  gPrimeOverG: number;
  /** dx/d(theta) of eq 62, per radian. */
  dxDtheta: number;
  alpha: number;
  beta: number;
  gamma: number;
}

/** Shallow-fade depth A(p) of ITU-R P.618-14 section 2.4.3. Throws RftkDomainError outside the stated ranges. */
export function scintillationShallowFadeP618(input: ShallowFadeP618Input): ShallowFadeP618Result {
  const { frequencyGHz: f, apparentElevationMrad: theta, percent: p } = input;
  requireRange('frequencyGHz', f, ...P618_SHALLOW_FREQUENCY_RANGE_GHZ, 'GHz');
  requireRange('percent', p, 0.01, 50, '%');
  requireFinite('apparentElevationMrad', theta);

  // K_w and nu are those of the deep-fade section; any in-range elevation returns them.
  const deep = scintillationDeepFadeP618({
    frequencyGHz: f,
    apparentElevationMrad: 10,
    percent: p,
    latitudeDeg: input.latitudeDeg,
    refractivityGradientPercent: input.refractivityGradientPercent,
    c0: input.c0,
    worstMonth: input.worstMonth === true,
  });
  const kw = deep.kw;
  const worst = input.worstMonth === true;
  const a1 = 25;
  const ratio = (kw * f ** 0.9) / (p * 10 ** (a1 / 10));
  // Eq 57
  const theta1 = worst ? ratio ** (1 / 5.5) - 1 : ((kw * 10 ** (-deep.nuDb / 10) * f ** 0.9) / (p * 10 ** (a1 / 10))) ** (1 / 5.95) - 1;
  // Eq 58
  const log10e = Math.LOG10E;
  const a1p = worst ? (-55 / (1 + theta1)) * log10e : (-59.5 / (1 + theta1)) * log10e;

  // Eq 59: section 2.4.1 at 5 degrees free-space elevation
  const sc = scintillationFadeP618({
    frequencyGHz: f,
    elevationDeg: P618_SHALLOW_UPPER_ELEVATION_DEG,
    antennaDiameterM: input.antennaDiameterM,
    antennaEfficiency: input.antennaEfficiency,
    nWet: input.nWet,
    percent: p,
  });
  const a2 = sc.fadeDepthDb;
  // Equation 64 interpolates ln(A2 / A1). Section 2.4.1 sets g(x) = 0 for x >= 7, which makes A2 = 0 and ln(A2 / A1)
  // = -Infinity; the Recommendation gives no limiting form, so the interpolation is refused instead of returning NaN.
  if (!(a2 > 0 && Number.isFinite(a2))) {
    throw new RftkDomainError(
      `A_2 = ${a2} dB (the 5 degree scintillation fade of equation 59) must be > 0: equation 64 interpolates ln(A_2 / A_1) and the section 2.4.1 model gives A_2 = 0 for x >= 7 (x = ${sc.x})`,
    );
  }
  const x = sc.x;
  const th = P618_SHALLOW_UPPER_ELEVATION_DEG * DEG_TO_RAD;
  // Eq 63, 61
  const zeta = (11 / 6) * Math.atan(1 / x);
  const base = (x * x + 1) ** (11 / 12);
  const gPrimeOverG =
    (1770 * (x * x + 1) + 2123 * x ** (1 / 6) * base * (Math.cos(zeta) - x * Math.sin(zeta))) /
    (12 * x ** (1 / 6) * (x * x + 1) * (354 * x ** (5 / 6) - 193 * base * Math.sin(zeta)));
  // Eq 62
  const hL = SCINTILLATION_TURBULENCE_HEIGHT_M;
  const dEff2 = input.antennaEfficiency * input.antennaDiameterM ** 2;
  const sinTh = Math.sin(th);
  const dxDtheta = ((1.22 * dEff2 * f) / (2 * hL)) * (sinTh / Math.sqrt(sinTh ** 2 + 2.35e-4) + 1) * Math.cos(th);
  // Eq 60
  const a2p = (a2 * (gPrimeOverG * dxDtheta - 1.2 / Math.tan(th))) / 1000;

  // Step 5: P.834 apparent elevation for 5 degrees free-space elevation, mrad
  const theta2 = apparentElevationP834(input.stationAltitudeKm, P618_SHALLOW_UPPER_ELEVATION_DEG).apparentElevationDeg * DEG_TO_RAD * 1000;

  if (!(theta1 < theta2)) throw new RftkDomainError(`theta_1 = ${theta1} mrad is not below theta_2 = ${theta2} mrad: no transition region`);
  if (theta < theta1 || theta > theta2) {
    throw new RftkDomainError(
      `apparentElevationMrad = ${theta} mrad is outside the transition region [${theta1}, ${theta2}] mrad of P.618-14 section 2.4.3`,
    );
  }
  // Eq 64
  const delta = theta2 - theta1;
  const alpha = a1p / a1;
  const beta = (Math.log(a2 / a1) - alpha * delta) / (delta * delta);
  const gamma = (a2p - a2 * (alpha + 2 * beta * delta)) / (a2 * delta * delta);
  const d1 = theta - theta1;
  const fade = a1 * Math.exp(alpha * d1 + beta * d1 * d1 + gamma * d1 * d1 * (theta - theta2));
  return {
    fadeDepthDb: fade,
    theta1Mrad: theta1,
    theta2Mrad: theta2,
    a1PrimeDbPerMrad: a1p,
    a2Db: a2,
    a2PrimeDbPerMrad: a2p,
    gPrimeOverG,
    dxDtheta,
    alpha,
    beta,
    gamma,
  };
}
