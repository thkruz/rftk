/**
 * Recommendation ITU-R S.672-4 (09/1997): multiple-feed shaped-beam satellite antennas (recommends 2.1 to 2.3) and the
 * Table 1 edge factor `a` of the single-feed pattern. Gains in dBi, angles in degrees. A design objective, not a measured
 * antenna pattern; equipment values (edge gain, scan ratio, focal ratio) are caller inputs.
 */
import { RftkDomainError, requireFinite, requirePositive, requireRange } from '../core/validate';

const log10 = Math.log10;

export type S672MultiFeedInput =
  | {
      /** recommends 2.1: class A antenna, scan ratio delta (centre of coverage to edge of coverage over component beamwidth) of at most 3.5. */
      method: 'classA-delta';
      scanRatioDelta: number;
      /** F / Dp: focal length over the parent parabola diameter, Dp = 2 (d + h). */
      focalOverParentDiameter: number;
      /** Coverage-edge gain Ge, dBi (the equivalent peak gain is Ge + 3.0). */
      edgeGainDbi: number;
      reflectorDiameterM: number;
      wavelengthM: number;
      /** Angle from the convex coverage contour, degrees, 0 to 18. */
      offContourDeg: number;
    }
  | {
      /** recommends 2.2 (class A, scan ratio S of at least 5) or 2.3 (class B, S of at least 0). */
      method: 'classA-S' | 'classB';
      scanRatioS: number;
      /** F / D: focal length over the physical diameter. */
      focalOverDiameter: number;
      edgeGainDbi: number;
      reflectorDiameterM: number;
      wavelengthM: number;
      offContourDeg: number;
    };

/**
 * ITU-R S.672-4 recommends 2: design-objective pattern of a multiple-feed shaped-beam satellite antenna outside the
 * coverage area, in dBi, against the angle from the convex coverage contour (0 to 18 degrees).
 * With D/lambda and Delta psi the angle off the contour:
 *  - 2.1 (class A, delta <= 3.5): psi_0 = 72 lambda/D, Gep = Ge + 3, Q = 10^(0.000075 (delta - 1/2)^2 / ((F/Dp)^2 + 0.02)^2);
 *    Gep + 0.256 - 13.065 (x + 0.5)^2 for x = Delta psi / (Q psi_0) <= 0.8904; Gep - 25 to 1.9244; then
 *    Gep - 25 + 20 log(1.9244 Q psi_0 / Delta psi) to 18 degrees;
 *  - 2.2 (class A, S >= 5) and 2.3 (class B, S >= 0): psi_b = 36 lambda/D, B = B0 - (S - 1.25) dB with
 *    B0 = 2.05 + 0.5 (F/D - 1) + 0.0025 D/lambda and dB = 1.65 (D/lambda)^-0.55, C = sqrt(1 + 22/B) - 1 (2.2) or
 *    sqrt(1 + 17/B) - 1 (2.3); Ge - B [(1 + x)^2 - 1] with x = Delta psi / psi_b to x = C; 2.2 then Ge - 22 to C + 4.5; 2.3 has
 *    Ge - 17 + 18.7012 log cos(x - C) (argument in radians, as the continuity at x = C + 1 requires) to C + 1, then
 *    Ge - 22 to C + 4.5; both end with Ge - 22 + 20 log((C + 4.5) psi_b / Delta psi) to 18 degrees.
 * Recommends 2.4: scan ratios delta > 3.5 with S < 5 are still under study and throw.
 */
export function s672MultiFeedPatternDbi(input: S672MultiFeedInput): number {
  requireFinite('edgeGainDbi', input.edgeGainDbi);
  requirePositive('reflectorDiameterM', input.reflectorDiameterM, 'm');
  requirePositive('wavelengthM', input.wavelengthM, 'm');
  requireRange('offContourDeg', input.offContourDeg, 0, 18, 'deg');
  const dl = input.reflectorDiameterM / input.wavelengthM;
  const dpsi = input.offContourDeg;
  if (input.method === 'classA-delta') {
    requireRange('scanRatioDelta', input.scanRatioDelta, 0, 3.5, '');
    requirePositive('focalOverParentDiameter', input.focalOverParentDiameter, '');
    const gep = input.edgeGainDbi + 3.0;
    const psi0 = 72 / dl;
    const q = 10 ** ((0.000075 * (input.scanRatioDelta - 0.5) ** 2) / (input.focalOverParentDiameter ** 2 + 0.02) ** 2);
    const x = dpsi / psi0;
    if (x <= 0.8904 * q) return gep + 0.256 - 13.065 * (dpsi / (q * psi0) + 0.5) ** 2;
    if (x <= 1.9244 * q) return gep - 25;
    return gep - 25 + 20 * log10((1.9244 * q * psi0) / dpsi);
  }
  const s = input.scanRatioS;
  if (input.method === 'classA-S') requireRange('scanRatioS', s, 5, Number.POSITIVE_INFINITY, '');
  else requireRange('scanRatioS', s, 0, Number.POSITIVE_INFINITY, '');
  requirePositive('focalOverDiameter', input.focalOverDiameter, '');
  const ge = input.edgeGainDbi;
  const psiB = 36 / dl;
  const b0 = 2.05 + 0.5 * (input.focalOverDiameter - 1) + 0.0025 * dl;
  const db = 1.65 * dl ** -0.55;
  const b = b0 - (s - 1.25) * db;
  if (!(b > 0)) throw new RftkDomainError(`B = ${b} is not positive for this scan ratio and D/lambda: C is undefined`);
  const classB = input.method === 'classB';
  const c = Math.sqrt(1 + (classB ? 17 : 22) / b) - 1;
  const x = dpsi / psiB;
  if (x <= c) return ge - b * ((1 + x) ** 2 - 1);
  if (classB && x <= c + 1) return ge - 17 + 18.7012 * log10(Math.cos(x - c));
  if (x <= c + 4.5) return ge - 22;
  return ge - 22 + 20 * log10(((c + 4.5) * psiB) / dpsi);
}

/**
 * ITU-R S.672-4 recommends 1, Table 1: the main-lobe edge factor a of the single-feed pattern for an axis ratio z (major
 * over minor axis, at least 1): a = 2.58 sqrt(1 - log z) for LN = -20 dB and 2.58 sqrt(1 - 0.8 log z) for LN = -25 dB.
 * The Table 1 values are provisional (Note 1) and elliptical beams need experimental verification. Throws when the
 * radicand is not positive (z of 10 or more at -20 dB, 17.78 or more at -25 dB). No value exists for LN = -30 dB.
 */
export function s672EdgeFactorA(nearSidelobeLevelDb: -20 | -25, axisRatioZ: number): number {
  requireRange('axisRatioZ', axisRatioZ, 1, Number.POSITIVE_INFINITY, '');
  if (nearSidelobeLevelDb !== -20 && nearSidelobeLevelDb !== -25)
    throw new RftkDomainError(`nearSidelobeLevelDb = ${String(nearSidelobeLevelDb)} must be -20 or -25 (Table 1 has no a for -30 dB)`);
  const radicand = 1 - (nearSidelobeLevelDb === -20 ? 1 : 0.8) * log10(axisRatioZ);
  if (!(radicand > 0)) throw new RftkDomainError(`axisRatioZ ${axisRatioZ} makes the Table 1 radicand ${radicand} non-positive`);
  return 2.58 * Math.sqrt(radicand);
}
