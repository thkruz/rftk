/**
 * Recommendation ITU-R S.1855-0 (01/2010): reference radiation pattern of earth-station antennas working with geostationary
 * satellites, 2 to 31 GHz: recommends 2.1 and 2.2, Annex 1 equations (1) and (2). Gains in dBi, angles in degrees.
 *
 * An envelope for coordination and interference assessment, not the pattern of a particular antenna.
 */
import { RftkDomainError, requireFinite, requirePositive, requireRange } from '../core/validate';

const log10 = Math.log10;

/** S.1855-0 recommends 2: the pattern is defined for D/lambda from 15 (Note 3) and the two classes split at 46.8. */
const S1855_MIN_DIAMETER_OVER_WAVELENGTH = 15;

/**
 * Minimum off-axis angle phi_min (degrees) from which the S.1855-0 pattern applies: the greater of
 * 15.85 (D/lambda)^-0.6 and 118 (D/lambda)^-1.06 (recommends 2.1). D is the aperture dimension in the plane of interest
 * (Annex 1 equation 2 gives it at a rotation angle for an elliptical aperture).
 */
export function s1855MinimumAngleDeg(diameterOverWavelength: number): number {
  requirePositive('diameterOverWavelength', diameterOverWavelength, '');
  return Math.max(15.85 * diameterOverWavelength ** -0.6, 118 * diameterOverWavelength ** -1.06);
}

/**
 * S.1855-0 Annex 1 equation (1): equivalent diameter D_eq = sqrt(Gmax / eta) lambda / pi of the equal-area circular
 * aperture. `peakGainLinear` is the boresight gain as a ratio, `apertureEfficiency` a fraction in (0, 1].
 */
export function s1855EquivalentDiameterM(peakGainLinear: number, wavelengthM: number, apertureEfficiency: number): number {
  requirePositive('peakGainLinear', peakGainLinear, '');
  requirePositive('wavelengthM', wavelengthM, 'm');
  requireRange('apertureEfficiency', apertureEfficiency, Number.MIN_VALUE, 1, '');
  return (Math.sqrt(peakGainLinear / apertureEfficiency) * wavelengthM) / Math.PI;
}

/**
 * S.1855-0 Annex 1 equation (2): dimension D (m) of an equal-area elliptical aperture at rotation angle theta from the
 * GSO plane, D = (D_GSO / K) / sqrt(sin^2 theta + (1/K)^2 cos^2 theta) with K = (D_GSO / D_eq)^2. At theta = 0 it is D_GSO.
 */
export function s1855ApertureDimensionM(dGsoM: number, dEqM: number, rotationAngleDeg: number): number {
  requirePositive('dGsoM', dGsoM, 'm');
  requirePositive('dEqM', dEqM, 'm');
  requireFinite('rotationAngleDeg', rotationAngleDeg);
  const k = (dGsoM / dEqM) ** 2;
  const t = (rotationAngleDeg * Math.PI) / 180;
  return dGsoM / k / Math.sqrt(Math.sin(t) ** 2 + (1 / k) ** 2 * Math.cos(t) ** 2);
}

export interface S1855PatternInput {
  /** D / lambda in the plane of interest, at least 15 (Note 3). 46.8 and above selects recommends 2.1, below it 2.2. */
  diameterOverWavelength: number;
  /** Off-axis angle phi between the direction of interest and the boresight, degrees, at least phi_min (Note 4), at most 180. */
  offAxisDeg: number;
  /**
   * Angle theta between the plane holding the boresight and D_GSO and the plane of interest, degrees. Omit for a circular
   * aperture with the same performance at every angle: the 3 sin^2(theta) term is then zero (footnote 2).
   */
  rotationAngleDeg?: number;
  /** Note 7: for coordination of receiving earth-station antennas, cap phi_min at 2.5 degrees. Default false. */
  receivingCoordination?: boolean;
}

/**
 * ITU-R S.1855-0 recommends 2.1 (D/lambda >= 46.8) and 2.2 (15 <= D/lambda < 46.8): earth-station reference pattern
 * G(phi) = 29 + 3 sin^2(theta) - 25 log phi for phi_min <= phi <= 7; 7.9 + 3 sin^2(theta) (9.2 - phi) / 2.2 to 9.2;
 * 32 - 25 log phi to 48 (2.1) or 30.2 (2.2); then -10 dBi to 180 (2.1), or -5 dBi to 70 and 0 dBi to 180 (2.2).
 * Throws for phi below phi_min, where the Recommendation does not apply.
 */
export function s1855EarthStationPatternDbi(input: S1855PatternInput): number {
  const r = input.diameterOverWavelength;
  const phi = input.offAxisDeg;
  requireRange('diameterOverWavelength', r, S1855_MIN_DIAMETER_OVER_WAVELENGTH, Number.POSITIVE_INFINITY, '');
  requireRange('offAxisDeg', phi, 0, 180, 'deg');
  let phiMin = s1855MinimumAngleDeg(r);
  if (input.receivingCoordination === true) phiMin = Math.min(phiMin, 2.5);
  if (phi < phiMin) throw new RftkDomainError(`offAxisDeg ${phi} is below phi_min ${phiMin} where S.1855-0 applies`);
  const theta = input.rotationAngleDeg;
  if (theta !== undefined) requireFinite('rotationAngleDeg', theta);
  const s2 = theta === undefined ? 0 : Math.sin((theta * Math.PI) / 180) ** 2;
  if (phi <= 7) return 29 + 3 * s2 - 25 * log10(phi);
  if (phi <= 9.2) return 7.9 + 3 * s2 * ((9.2 - phi) / 2.2);
  if (r >= 46.8) {
    if (phi <= 48) return 32 - 25 * log10(phi);
    return -10;
  }
  if (phi <= 30.2) return 32 - 25 * log10(phi);
  if (phi <= 70) return -5;
  return 0;
}
