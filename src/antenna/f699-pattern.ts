/**
 * Recommendation ITU-R F.699-9 (09/2021): reference radiation patterns of fixed wireless system antennas, 100 MHz to
 * 174.8 GHz: recommends 2.1.1, 2.1.2, 2.2.1, 2.2.2, 2.3 and 2.4. Gains in dBi, angles in degrees.
 *
 * An envelope for coordination and interference assessment, not the pattern of a particular antenna.
 */
import { RftkDomainError, requireFinite, requirePositive, requireRange } from '../core/validate';

const log10 = Math.log10;

export interface F699PatternInput {
  /** Frequency, GHz, 0.1 to 174.8. */
  frequencyGHz: number;
  /** Antenna diameter over wavelength (same units). Above 100 selects recommends 2.1, otherwise 2.2; below 1 GHz, 2.3 (> 0.63). */
  diameterOverWavelength: number;
  /** Main-lobe peak gain Gmax, dBi. Recommends 3 estimates it as 20 log(D/lambda) + 7.7; no value is assumed here. */
  peakGainDbi: number;
  /** Off-axis angle phi, degrees, 0 to 180. */
  offAxisDeg: number;
}

/**
 * ITU-R F.699-9 recommends 2: reference radiation pattern of a fixed wireless system antenna. With r = D/lambda,
 * G1 = 2 + 15 log r, phi_m = (20 / r) sqrt(Gmax - G1), phi_r = 15.85 r^-0.6, phi_s = 144.5 r^-0.2:
 *  - 2.1 (r > 100): Gmax - 2.5e-3 (r phi)^2 to phi_m; G1 to phi_r; 32 - 25 log phi to 48 deg; then -10 dBi (1 to 70 GHz), or
 *    32 - 25 log phi to 120 deg and -20 dBi (70 to 174.8 GHz, recommends 2.1.2, 2.4);
 *  - 2.2 (r <= 100): main lobe to phi_m; G1 to 100/r; 52 - 10 log r - 25 log phi to 48 deg; then 10 - 10 log r (1 to 70 GHz),
 *    or to 120 deg and -10 log r (70 to 174.8 GHz);
 *  - 2.3 (0.1 to under 1 GHz, r > 0.63): main lobe; G1 to 100/r; 52 - 10 log r - 25 log phi to phi_s; -2 - 5 log r.
 * Ranges are evaluated in the printed order, so where Gmax is high enough for phi_m to pass the next breakpoint the first
 * printed range applies. Exactly 70 GHz is printed in both the 1 to 70 and the 70 to 86 GHz clauses; this uses the first
 * (1 to 70 GHz), which has the higher far-side-lobe level. The pattern holds for one polarization (Note 4).
 */
export function f699ReferencePatternDbi(input: F699PatternInput): number {
  const { frequencyGHz: f, diameterOverWavelength: r, peakGainDbi: gmax, offAxisDeg: phi } = input;
  requireRange('frequencyGHz', f, 0.1, 174.8, 'GHz');
  requirePositive('diameterOverWavelength', r, '');
  requireFinite('peakGainDbi', gmax);
  requireRange('offAxisDeg', phi, 0, 180, 'deg');
  const lowBand = f < 1;
  if (lowBand && !(r > 0.63))
    throw new RftkDomainError(`diameterOverWavelength ${r} must exceed 0.63 below 1 GHz (F.699-9 recommends 2.3)`);
  const g1 = 2 + 15 * log10(r);
  if (gmax < g1) throw new RftkDomainError(`peakGainDbi ${gmax} is below the first side-lobe gain G1 ${g1}: phi_m is undefined`);
  const phiM = (20 / r) * Math.sqrt(gmax - g1);
  if (phi < phiM) return gmax - 2.5e-3 * (r * phi) ** 2;
  const above70 = f > 70;
  if (!lowBand && r > 100) {
    const phiR = 15.85 * r ** -0.6;
    if (phi < phiR) return g1;
    if (above70) return phi < 120 ? 32 - 25 * log10(phi) : -20;
    return phi < 48 ? 32 - 25 * log10(phi) : -10;
  }
  if (phi < 100 / r) return g1;
  if (lowBand) {
    const phiS = 144.5 * r ** -0.2;
    return phi < phiS ? 52 - 10 * log10(r) - 25 * log10(phi) : -2 - 5 * log10(r);
  }
  if (above70) return phi < 120 ? 52 - 10 * log10(r) - 25 * log10(phi) : -10 * log10(r);
  return phi < 48 ? 52 - 10 * log10(r) - 25 * log10(phi) : 10 - 10 * log10(r);
}
