/**
 * ITU-R F.1245-3 (01/2019) average radiation pattern of point-to-point fixed wireless system antennas, 1 GHz to
 * 86 GHz, in the Recommendation's own electrical-aperture formulation: the pattern depends on D / lambda (the
 * antenna diameter in wavelengths), the maximum gain and the off-axis angle, not on a frequency or a diameter in
 * metres. It is a statistical interference-assessment model for one co-polarization of a rotationally symmetric
 * antenna, not the pattern of a particular antenna. Recommends 2.1 (D / lambda > 100) and 2.2 (D / lambda <= 100).
 */
import { RftkDomainError, requireFinite, requirePositive, requireRange } from '../core/validate';

/** Frequency range of the Recommendation: 2.1.1 / 2.2.1 apply to 1 to 70 GHz, 2.1.2 / 2.2.2 to 70 to 86 GHz. */
export type F1245Band = 'to70GHz' | 'from70To86GHz';

export interface F1245PatternParams {
  /** Antenna diameter over wavelength, D / lambda (> 0). */
  diameterOverWavelength: number;
  /** Maximum gain Gmax, dBi. Omitted: 20 log10(D / lambda) + 7.7 (Note 2 of the Recommendation). */
  gmaxDbi?: number;
  /** Off-axis angle, degrees, 0 to 180. */
  offAxisDeg: number;
  /** Frequency range; default 'to70GHz'. */
  band?: F1245Band;
}

/**
 * F.1245-3 average co-polar gain, dBi, at `offAxisDeg`.
 *
 * Main lobe: Gmax - 2.5e-3 (D / lambda * phi)^2 up to phi_m = 20 (lambda / D) sqrt(Gmax - G1), G1 = 2 + 15 log10(D / lambda).
 * D / lambda > 100: G1 up to max(phi_m, phi_r), phi_r = 12.02 (D / lambda)^-0.6; then 29 - 25 log10(phi) to 48 deg
 * (120 deg above 70 GHz); then -13 dBi (-23 dBi above 70 GHz).
 * D / lambda <= 100: 39 - 5 log10(D / lambda) - 25 log10(phi) from phi_m to 48 deg (120 deg); then
 * -3 - 5 log10(D / lambda) (-13 - 5 log10(D / lambda)).
 *
 * One polarization only (Note 4). The polarization advantage of Note 7 is not applied. The Recommendation gives no
 * rule for Gmax - G1 < 0, where phi_m would be undefined; that case throws.
 *
 * Boresight (phi = 0) returns Gmax, the main-lobe term at phi = 0, after the inputs are validated. This also covers
 * Gmax = G1 (phi_m = 0), where the printed main-lobe interval 0 <= phi < phi_m is empty. For Gmax = G1 and phi > 0 the
 * formulas are applied as printed and are physically inconsistent: with D / lambda <= 100 the logarithmic segment
 * exceeds Gmax for 0 < phi < 30.2 (D / lambda)^-0.8 degrees (0.759 deg at D / lambda = 100) and diverges as phi
 * approaches 0; with D / lambda > 100 the gain is a flat G1 out to phi_r, wider than the 35 lambda / D half-power
 * angle. Nothing is clamped; see docs/validation/derivations.md#antenna-f1245-degenerate.
 */
export function f1245AveragePatternDbi(params: F1245PatternParams): number {
  const dOverLambda = params.diameterOverWavelength;
  requirePositive('diameterOverWavelength', dOverLambda, '');
  requireRange('offAxisDeg', params.offAxisDeg, 0, 180, 'deg');
  const gmax = params.gmaxDbi ?? 20 * Math.log10(dOverLambda) + 7.7;
  requireFinite('gmaxDbi', gmax);
  const phi = params.offAxisDeg;
  const high = params.band === 'from70To86GHz';
  const edgeDeg = high ? 120 : 48;

  const g1 = 2 + 15 * Math.log10(dOverLambda);
  const mainLobe = gmax - 2.5e-3 * (dOverLambda * phi) ** 2;
  if (gmax < g1) {
    throw new RftkDomainError(`gmaxDbi = ${gmax} is below the first side-lobe gain G1 = ${g1}; phi_m is undefined`);
  }
  if (phi === 0) return gmax;
  const phiM = (20 / dOverLambda) * Math.sqrt(gmax - g1);
  if (phi < phiM) return mainLobe;

  if (dOverLambda > 100) {
    const phiR = 12.02 * dOverLambda ** -0.6;
    if (phi < Math.max(phiM, phiR)) return g1;
    if (phi < edgeDeg) return 29 - 25 * Math.log10(phi);
    return high ? -23 : -13;
  }
  if (phi < edgeDeg) return 39 - 5 * Math.log10(dOverLambda) - 25 * Math.log10(phi);
  return (high ? -13 : -3) - 5 * Math.log10(dOverLambda);
}
