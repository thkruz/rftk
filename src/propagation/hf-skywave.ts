/**
 * Closed-form HF sky-wave pieces of Recommendation ITU-R P.533-14 (Annex 1, Part 1 frequency availability):
 * the E-layer basic MUF (equation 1), the F2-layer mirror height (equation 2) and basic MUF (equations 3 to 6), the
 * E-layer screening frequency (equations 11 and 12), the elevation angle of a hop (equation 13), the vertical equivalent
 * frequency (equation 22) and the within-month probability of ionospheric support (equations 9 and 10).
 *
 * Every ionospheric quantity (foE, foF2, M(3000)F2, the gyrofrequency, the decile ratios) is a caller input; the
 * numerical maps of ITU-R P.1239 and P.1240 are not implemented. Control-point selection (Table 1), the choice of mode,
 * higher-order mode scaling (equations 7 and 8), the F2 mirror height of equation 14 onward, absorption and the field
 * strength method are not implemented, and the complete P.533 method is excluded from this library.
 * Frequencies are MHz, lengths km, angles degrees.
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';

/** Earth radius R0 printed in P.533-14 under equation (12), km. */
export const P533_EARTH_RADIUS_KM = 6371;
/** Upper limit on d_max for the basic MUF, printed in P.533-14 section 3.5.1.1, km. */
export const P533_BASIC_MUF_DMAX_CAP_KM = 4000;
/** Mirror-reflection height of E modes printed in P.533-14 section 5.1, km. */
export const P533_E_MODE_MIRROR_HEIGHT_KM = 110;

const DEG = Math.PI / 180;

function validateHop(hopLengthKm: number, mirrorHeightKm: number): void {
  requirePositive('hopLengthKm', hopLengthKm, 'km');
  requireFinite('mirrorHeightKm', mirrorHeightKm);
  if (mirrorHeightKm < 0) throw new RftkDomainError(`mirrorHeightKm = ${mirrorHeightKm} km must be >= 0`);
  if (hopLengthKm / (2 * P533_EARTH_RADIUS_KM) >= Math.PI / 2) {
    throw new RftkDomainError(`hopLengthKm = ${hopLengthKm} km is not below half the Earth circumference`);
  }
}

/**
 * Elevation angle (deg) of an n-hop mode for hop length d = D/n and mirror height h_r, equation (13):
 * Delta = arctan(cot(d / 2R0) - R0 / (R0 + h_r) cosec(d / 2R0)).
 */
export function hopElevationAngleDegP533(hopLengthKm: number, mirrorHeightKm: number): number {
  validateHop(hopLengthKm, mirrorHeightKm);
  const r0 = P533_EARTH_RADIUS_KM;
  const half = hopLengthKm / (2 * r0);
  return Math.atan(1 / Math.tan(half) - r0 / (r0 + mirrorHeightKm) / Math.sin(half)) / DEG;
}

/** Angle of incidence (deg) at mirror height h_r for elevation angle Delta, equation (12): i = arcsin(R0 cos Delta / (R0 + h_r)). */
export function incidenceAngleDegP533(elevationDeg: number, mirrorHeightKm: number): number {
  requireFinite('elevationDeg', elevationDeg);
  requireFinite('mirrorHeightKm', mirrorHeightKm);
  if (elevationDeg < -90 || elevationDeg > 90) throw new RftkDomainError(`elevationDeg = ${elevationDeg} deg is outside [-90, 90]`);
  if (mirrorHeightKm < 0) throw new RftkDomainError(`mirrorHeightKm = ${mirrorHeightKm} km must be >= 0`);
  const r0 = P533_EARTH_RADIUS_KM;
  return Math.asin((r0 * Math.cos(elevationDeg * DEG)) / (r0 + mirrorHeightKm)) / DEG;
}

/**
 * E-layer basic MUF of an n-hop mode, equation (1): foE sec i_110, with i_110 the incidence angle at the 110 km mirror
 * height for hop length d = D/n (equations 12 and 13). MHz.
 */
export function eLayerBasicMufMHzP533(foEMHz: number, hopLengthKm: number): number {
  requirePositive('foEMHz', foEMHz, 'MHz');
  const elevation = hopElevationAngleDegP533(hopLengthKm, P533_E_MODE_MIRROR_HEIGHT_KM);
  return foEMHz / Math.cos(incidenceAngleDegP533(elevation, P533_E_MODE_MIRROR_HEIGHT_KM) * DEG);
}

/**
 * E-layer maximum screening frequency, equation (11): f_s = 1.05 foE sec i, with i the incidence angle at 110 km for the
 * elevation angle Delta_F of the F2-layer mode (equations 12 and 13). MHz.
 */
export function eLayerScreeningFrequencyMHzP533(foEMHz: number, f2ElevationDeg: number): number {
  requirePositive('foEMHz', foEMHz, 'MHz');
  return (1.05 * foEMHz) / Math.cos(incidenceAngleDegP533(f2ElevationDeg, P533_E_MODE_MIRROR_HEIGHT_KM) * DEG);
}

/** Vertical equivalent frequency f_v = f cos i, equation (22), with i the angle of incidence at 110 km. MHz. */
export function verticalEquivalentFrequencyMHzP533(frequencyMHz: number, incidenceDeg: number): number {
  requirePositive('frequencyMHz', frequencyMHz, 'MHz');
  requireFinite('incidenceDeg', incidenceDeg);
  if (incidenceDeg < 0 || incidenceDeg > 90) throw new RftkDomainError(`incidenceDeg = ${incidenceDeg} deg is outside [0, 90]`);
  return frequencyMHz * Math.cos(incidenceDeg * DEG);
}

/** F2 mirror-reflection height of the lowest-order mode, equation (2): 1490 / M(3000)F2 - 176 km, or 500 km if smaller. */
export function f2MirrorHeightKmP533(m3000F2: number): number {
  requirePositive('m3000F2', m3000F2, '');
  return Math.min(1490 / m3000F2 - 176, 500);
}

export interface F2BasicMufParamsP533 {
  /** Monthly median foF2 at the control point, MHz. */
  foF2MHz: number;
  /** Monthly median foE at the control point, MHz. */
  foEMHz: number;
  /** M(3000)F2 at the control point. */
  m3000F2: number;
  /** Electron gyrofrequency at 300 km height at the control point, MHz. */
  gyrofrequencyMHz: number;
  /** Hop length d = D/n, km, in [0, d_max]. */
  hopLengthKm: number;
  /**
   * Optional upper limit on d_max, km. P.533-14 section 3.5.1.1 restricts d_max to 4 000 km "for the calculation of the
   * basic MUF"; pass P533_BASIC_MUF_DMAX_CAP_KM for that case. The limited value replaces d_max in equations (3) and
   * (4) and in the range check on the hop length. Omitted: d_max is used as computed by equation (5).
   */
  dMaxLimitKm?: number;
}

export interface F2BasicMufP533 {
  /** nF2(D)MUF, equation (3), MHz. */
  mufMHz: number;
  /** B, equation (6). */
  b: number;
  /** d_max used in equations (3) and (4), km: equation (5), or the caller's dMaxLimitKm when that is smaller. */
  dMaxKm: number;
  /** C_d, equation (4). */
  cd: number;
  /** C_3000 (C_d at d = 3 000 km). */
  c3000: number;
}

function distanceFactor(d: number, dMax: number): number {
  const z = 1 - (2 * d) / dMax;
  return 0.74 - 0.591 * z - 0.424 * z ** 2 - 0.09 * z ** 3 + 0.088 * z ** 4 + 0.181 * z ** 5 + 0.096 * z ** 6;
}

/**
 * F2-layer basic MUF of an n-hop mode, equations (3) to (6):
 * nF2(D)MUF = [1 + (C_d / C_3000)(B - 1)] foF2 + (f_H / 2)(1 - d / d_max), with
 * x = max(foF2 / foE, 2), B = M - 0.124 + (M^2 - 4)(0.0215 + 0.005 sin(7.854 / x - 1.9635)), M = M(3000)F2 (sine argument in
 * radians) and d_max = 4780 + (12610 + 2140 / x^2 - 49720 / x^4 + 688900 / x^6)(1 / B - 0.303).
 * C_3000 is C_d at d = 3 000 km, evaluated with the same d_max of the control point.
 */
export function f2BasicMufP533(params: F2BasicMufParamsP533): F2BasicMufP533 {
  const { foF2MHz, foEMHz, m3000F2, gyrofrequencyMHz, hopLengthKm: d } = params;
  requirePositive('foF2MHz', foF2MHz, 'MHz');
  requirePositive('foEMHz', foEMHz, 'MHz');
  requirePositive('m3000F2', m3000F2, '');
  requirePositive('gyrofrequencyMHz', gyrofrequencyMHz, 'MHz');
  requireFinite('hopLengthKm', d);
  const x = Math.max(foF2MHz / foEMHz, 2);
  const b = m3000F2 - 0.124 + (m3000F2 ** 2 - 4) * (0.0215 + 0.005 * Math.sin(7.854 / x - 1.9635));
  if (!(b > 0)) throw new RftkDomainError(`B = ${b} from equation (6) must be > 0`);
  const dMaxUnlimited = 4780 + (12610 + 2140 / x ** 2 - 49720 / x ** 4 + 688900 / x ** 6) * (1 / b - 0.303);
  if (!(dMaxUnlimited > 0)) throw new RftkDomainError(`d_max = ${dMaxUnlimited} km from equation (5) must be > 0`);
  if (params.dMaxLimitKm !== undefined) requirePositive('dMaxLimitKm', params.dMaxLimitKm, 'km');
  const dMaxKm = params.dMaxLimitKm === undefined ? dMaxUnlimited : Math.min(dMaxUnlimited, params.dMaxLimitKm);
  if (d < 0 || d > dMaxKm) throw new RftkDomainError(`hopLengthKm = ${d} km is outside [0, d_max = ${dMaxKm} km]`);
  const cd = distanceFactor(d, dMaxKm);
  const c3000 = distanceFactor(3000, dMaxKm);
  const mufMHz = (1 + (cd / c3000) * (b - 1)) * foF2MHz + (gyrofrequencyMHz / 2) * (1 - d / dMaxKm);
  return { mufMHz, b, dMaxKm, cd, c3000 };
}

export interface IonosphericSupportParamsP533 {
  frequencyMHz: number;
  /** Median basic MUF, MUF(50), MHz. */
  mufMedianMHz: number;
  /** Lower decile ratio delta_l = MUF(90) / MUF(50), < 1 (F2 modes: P.1239 Table 2; E modes: 0.95). Required. */
  lowerDecileRatio: number;
  /** Upper decile ratio delta_u = MUF(10) / MUF(50), > 1 (F2 modes: P.1239 Table 3; E modes: 1.05). Required. */
  upperDecileRatio: number;
}

/**
 * Within-month probability that the MUF exceeds the working frequency, equations (9) and (10):
 * f < MUF(50): min(1, 1.3 - 0.8 / (1 + (1 - f/MUF(50)) / (1 - delta_l)));
 * f > MUF(50): max(0, 0.8 / (1 + (f/MUF(50) - 1) / (delta_u - 1)) - 0.3). At f = MUF(50) both give 0.5.
 * The numerator of equation (10) is read as (f/MUF(50) - 1), the reading under which the equation returns 0.1 at
 * f = delta_u MUF(50), the stated definition of the upper decile (see the matrix row).
 */
export function ionosphericSupportProbabilityP533(params: IonosphericSupportParamsP533): number {
  const { frequencyMHz: f, mufMedianMHz: muf, lowerDecileRatio: dl, upperDecileRatio: du } = params;
  requirePositive('frequencyMHz', f, 'MHz');
  requirePositive('mufMedianMHz', muf, 'MHz');
  requireFinite('lowerDecileRatio', dl);
  requireFinite('upperDecileRatio', du);
  if (!(dl < 1)) throw new RftkDomainError(`lowerDecileRatio = ${dl} must be < 1`);
  if (!(du > 1)) throw new RftkDomainError(`upperDecileRatio = ${du} must be > 1`);
  const r = f / muf;
  if (r <= 1) return Math.min(1.3 - 0.8 / (1 + (1 - r) / (1 - dl)), 1);
  return Math.max(0.8 / (1 + (r - 1) / (du - 1)) - 0.3, 0);
}
