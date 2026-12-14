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

/** Result of {@link f1245Applicability}. All angles are degrees, all gains dBi, all steps dB. */
export interface F1245Applicability {
  /** True when none of the flags below is set: the printed formulas give a monotone pattern that never exceeds Gmax. */
  applicable: boolean;
  /** G1 = 2 + 15 log10(D / lambda). */
  g1Dbi: number;
  /** Gmax - G1 (negative: the pattern function throws for these inputs). */
  gmaxMinusG1Db: number;
  /** phi_m = 20 (lambda / D) sqrt(Gmax - G1); NaN when Gmax < G1. */
  phiMDeg: number;
  /** Gmax < G1: phi_m is undefined and `f1245AveragePatternDbi` throws. */
  gmaxBelowG1: boolean;
  /** D / lambda <= 100 only: the printed logarithmic segment exceeds Gmax for phi_m <= phi < `exceedsGmaxBelowDeg`. */
  exceedsGmax: boolean;
  /** Upper angle of the region above Gmax, 10^((39 - 5 log10(D / lambda) - Gmax) / 25); null when `exceedsGmax` is false. */
  exceedsGmaxBelowDeg: number | null;
  /** D / lambda <= 100: the logarithmic segment at phi_m, 39 - 5 log10(D / lambda) - 25 log10(phi_m); Infinity at phi_m = 0. */
  logSegmentAtPhiMDbi: number | null;
  /** D / lambda <= 100: logarithmic segment at phi_m minus the main lobe at phi_m (= G1); positive is an upward step. */
  stepAtPhiMDb: number | null;
  /** D / lambda <= 100 and `stepAtPhiMDb` > 0: the pattern rises at phi_m. */
  stepsUpAtPhiM: boolean;
  /** D / lambda > 100 only: the G1 plateau ends at max(phi_m, phi_r), phi_r = 12.02 (D / lambda)^-0.6. */
  plateauEndDeg: number | null;
  /** The Note 7 half-power angle printed in the Recommendation, 35 lambda / D. */
  halfPowerAngleDeg: number;
  /** D / lambda > 100, Gmax - G1 < 3 dB (the plateau is within 3 dB of Gmax) and the plateau runs past the exact -3 dB main-lobe angle 34.64 lambda / D. */
  plateauBeyondHalfPower: boolean;
  /** One sentence per set flag. */
  reasons: string[];
}

/**
 * Applicability diagnostic for {@link f1245AveragePatternDbi}. It never changes the pattern: F.1245-3 is applied as
 * printed, and this function reports where the printed formulas are physically inconsistent for the given inputs.
 * The pattern is not applicable (`applicable === false`) when
 * - Gmax < G1 (the function throws),
 * - D / lambda <= 100 and the logarithmic segment exceeds Gmax near boresight (always when Gmax = G1),
 * - D / lambda <= 100 and the pattern steps up at phi_m (Gmax - G1 below about 14.4 dB at D / lambda = 100),
 * - D / lambda > 100 and the G1 plateau lies within 3 dB of Gmax and extends past the half-power angle.
 * Numbers and thresholds: docs/validation/derivations.md#antenna-f1245-degenerate.
 */
export function f1245Applicability(dOverLambda: number, gMaxDbi: number): F1245Applicability {
  requirePositive('dOverLambda', dOverLambda, '');
  requireFinite('gMaxDbi', gMaxDbi);
  const g1Dbi = 2 + 15 * Math.log10(dOverLambda);
  const gmaxMinusG1Db = gMaxDbi - g1Dbi;
  const gmaxBelowG1 = gmaxMinusG1Db < 0;
  const phiMDeg = gmaxBelowG1 ? Number.NaN : (20 / dOverLambda) * Math.sqrt(gmaxMinusG1Db);
  const halfPowerAngleDeg = 35 / dOverLambda;
  const reasons: string[] = [];
  if (gmaxBelowG1) {
    reasons.push(`Gmax ${gMaxDbi} dBi is below G1 ${g1Dbi} dBi: phi_m is undefined and the pattern function throws`);
  }

  let exceedsGmax = false;
  let exceedsGmaxBelowDeg: number | null = null;
  let logSegmentAtPhiMDbi: number | null = null;
  let stepAtPhiMDb: number | null = null;
  let stepsUpAtPhiM = false;
  let plateauEndDeg: number | null = null;
  let plateauBeyondHalfPower = false;

  if (!gmaxBelowG1) {
    if (dOverLambda <= 100) {
      const logTerm = 39 - 5 * Math.log10(dOverLambda);
      logSegmentAtPhiMDbi = phiMDeg === 0 ? Number.POSITIVE_INFINITY : logTerm - 25 * Math.log10(phiMDeg);
      stepAtPhiMDb = logSegmentAtPhiMDbi - g1Dbi;
      stepsUpAtPhiM = stepAtPhiMDb > 0;
      exceedsGmax = logSegmentAtPhiMDbi > gMaxDbi;
      if (exceedsGmax) {
        exceedsGmaxBelowDeg = 10 ** ((logTerm - gMaxDbi) / 25);
        reasons.push(
          `the logarithmic segment exceeds Gmax ${gMaxDbi} dBi from phi_m = ${phiMDeg} deg up to ${exceedsGmaxBelowDeg} deg`,
        );
      }
      if (stepsUpAtPhiM) {
        reasons.push(`the pattern steps up by ${stepAtPhiMDb} dB at phi_m = ${phiMDeg} deg`);
      }
    } else {
      plateauEndDeg = Math.max(phiMDeg, 12.02 * dOverLambda ** -0.6);
      const exactHalfPowerDeg = Math.sqrt(1200) / dOverLambda;
      plateauBeyondHalfPower = gmaxMinusG1Db < 3 && plateauEndDeg > exactHalfPowerDeg;
      if (plateauBeyondHalfPower) {
        reasons.push(
          `the G1 plateau (${g1Dbi} dBi, within 3 dB of Gmax) runs to ${plateauEndDeg} deg, past the half-power angle ${exactHalfPowerDeg} deg`,
        );
      }
    }
  }
  return {
    applicable: reasons.length === 0,
    g1Dbi,
    gmaxMinusG1Db,
    phiMDeg,
    gmaxBelowG1,
    exceedsGmax,
    exceedsGmaxBelowDeg,
    logSegmentAtPhiMDbi,
    stepAtPhiMDb,
    stepsUpAtPhiM,
    plateauEndDeg,
    halfPowerAngleDeg,
    plateauBeyondHalfPower,
    reasons,
  };
}
