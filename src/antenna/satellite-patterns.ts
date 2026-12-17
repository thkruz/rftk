/**
 * Satellite-antenna and earth-station reference radiation patterns of ITU-R Recommendations S.672-4 (design objective for
 * single-feed geostationary FSS satellite antennas), S.1528-1 (non-GSO FSS satellite antennas below 30 GHz) and S.1428-1
 * (reference FSS earth-station pattern for non-GSO interference assessment). All gains are dBi, all angles degrees.
 *
 * These are reference envelopes for interference assessment and design objectives, not patterns of a particular antenna.
 * Only the clauses whose printed text is unambiguous are implemented; S.672-4 recommends 2 (multiple-feed shaped-beam
 * antennas) is not.
 */
import { RftkDomainError, requireFinite, requirePositive, requireRange } from '../core/validate';
import { s672EdgeFactorA } from './s672-patterns';

const log10 = Math.log10;

interface SingleBeamInput {
  gmDbi: number;
  psiBDeg: number;
  lnDb: number;
  z: number;
  a: number;
  b: number;
  alpha: number;
  psiDeg: number;
}

/** Equations (1) to (4b) shared by S.672-4 recommends 1 and S.1528-1 recommends 1.2 (LF = 0 dBi in both). */
function singleBeamPatternDbi(p: SingleBeamInput): number {
  const { gmDbi, psiBDeg, lnDb, z, a, b, alpha, psiDeg } = p;
  const lf = 0;
  if (psiDeg <= a * psiBDeg) return gmDbi - 3 * (psiDeg / psiBDeg) ** alpha;
  if (psiDeg <= 0.5 * b * psiBDeg) return gmDbi + lnDb + 20 * log10(z);
  if (psiDeg <= b * psiBDeg) return gmDbi + lnDb;
  const x = gmDbi + lnDb + 25 * log10(b * psiBDeg);
  const y = b * psiBDeg * 10 ** (0.04 * (gmDbi + lnDb - lf));
  if (psiDeg <= y) return x - 25 * log10(psiDeg);
  if (psiDeg <= 90) return lf;
  return Math.max(15 + lnDb + 0.25 * gmDbi + 5 * log10(z), 0);
}

export interface S672SingleFeedParams {
  /** Maximum gain in the main lobe Gm, dBi. */
  gmDbi: number;
  /** One half of the 3 dB beamwidth in the plane of interest, degrees (> 0). */
  halfBeamwidthDeg: number;
  /** Near-in side-lobe level LN relative to the peak, dB: -20 or -25 (Table 1; -30 has no a and alpha in the Recommendation). */
  nearSidelobeLevelDb: -20 | -25;
  /** Angle from the main beam direction, degrees, 0 to 180. */
  offAxisDeg: number;
  /**
   * Edge of the main-lobe parabola, in units of the half beamwidth (the Table 1 value `a`). Omitted: 2.58 (circular beam,
   * z = 1, as printed for both levels). The Recommendation calls the Table 1 values provisional; the S.1528-1 Annex 1
   * example "Using Recommendation ITU-R S.672" uses a = sqrt(-LN / 3) so the main lobe meets the side-lobe level.
   */
  edgeFactorA?: number;
  /**
   * Axis ratio z (major over minor axis) of an elliptical beam, at least 1. Default 1 (circular). With z above 1 and no
   * `edgeFactorA`, the Table 1 factor a(LN, z) of `s672EdgeFactorA` is used; z also enters eq. 2a and L_B.
   * The Recommendation's Note 1 says elliptical-beam patterns need experimental verification.
   */
  axisRatioZ?: number;
}

/**
 * ITU-R S.672-4 Annex 1 recommends 1: reference pattern G(psi) of a single-feed circular beam satellite antenna, equations
 * (1), (2b), (3), (4a), (4b) with Table 1 (b = 6.32, alpha = 2, LF = 0 dBi, z = 1):
 * Gm - 3 (psi / psi_b)^2 to a psi_b; Gm + LN to b psi_b; X - 25 log10(psi) to Y; 0 dBi to 90 deg; LB beyond, with
 * X = Gm + LN + 25 log10(b psi_b), Y = b psi_b 10^(0.04 (Gm + LN - LF)), LB = max(15 + LN + 0.25 Gm, 0).
 *
 * Elliptical beams (axis ratio z > 1, `axisRatioZ`) use the Table 1 factor a = 2.58 sqrt(1 - log z) (-20 dB) or
 * 2.58 sqrt(1 - 0.8 log z) (-25 dB); the Recommendation says elliptical-beam values need experimental verification. The Recommendation prints the main-lobe equation from psi_b outward (outside the coverage area); the
 * expression is evaluated for any psi >= 0 here.
 */
export function s672SingleFeedPatternDbi(params: S672SingleFeedParams): number {
  requireFinite('gmDbi', params.gmDbi);
  requirePositive('halfBeamwidthDeg', params.halfBeamwidthDeg, 'deg');
  requireRange('offAxisDeg', params.offAxisDeg, 0, 180, 'deg');
  if (params.nearSidelobeLevelDb !== -20 && params.nearSidelobeLevelDb !== -25) {
    throw new RftkDomainError(
      `nearSidelobeLevelDb = ${String(params.nearSidelobeLevelDb)} must be -20 or -25 (Table 1 gives no values for -30 dB)`,
    );
  }
  const z = params.axisRatioZ ?? 1;
  requireRange('axisRatioZ', z, 1, Number.POSITIVE_INFINITY, '');
  const a = params.edgeFactorA ?? (z === 1 ? 2.58 : s672EdgeFactorA(params.nearSidelobeLevelDb, z));
  requirePositive('edgeFactorA', a, '');
  return singleBeamPatternDbi({
    gmDbi: params.gmDbi,
    psiBDeg: params.halfBeamwidthDeg,
    lnDb: params.nearSidelobeLevelDb,
    z,
    a,
    b: 6.32,
    alpha: 2,
    psiDeg: params.offAxisDeg,
  });
}

export interface S1528ReferenceParams {
  /** Maximum gain in the main lobe Gm, dBi. */
  gmDbi: number;
  /** Half of the 3 dB beamwidth psi_b in the plane of interest, degrees (> 0). */
  halfBeamwidthDeg: number;
  /** Near-in side-lobe level LN, dB: -15, -20, -25 or -30 (Table 1). */
  nearSidelobeLevelDb: -15 | -20 | -25 | -30;
  /** Axis ratio z = major / minor axis of the radiated beam (>= 1); 1 for a circular beam. */
  axisRatio?: number;
  /** Angle from the main beam direction, degrees, 0 to 180. */
  offAxisDeg: number;
  /** Overrides the Table 1 edge factor a = 2.58 sqrt(1 - k log10 z), for caller-supplied data. */
  edgeFactorA?: number;
}

const S1528_K: Record<number, number> = { [-15]: 1.4, [-20]: 1.0, [-25]: 0.6, [-30]: 0.4 };

/**
 * ITU-R S.1528-1 recommends 1.2: the S.672 form with Table 1 for LN = -15, -20, -25, -30 dB, a = 2.58 sqrt(1 - k log10 z)
 * (k = 1.4, 1.0, 0.6, 0.4), b = 6.32 and alpha = 1.5, equations (1) to (4b), LF = 0 dBi. The Recommendation calls the
 * Table 1 values provisional, and says the values for LN = -30 dB require further study; they are used as printed.
 * 1 - k log10 z must be positive (z below 10^(1 / k)).
 */
export function s1528ReferencePatternDbi(params: S1528ReferenceParams): number {
  requireFinite('gmDbi', params.gmDbi);
  requirePositive('halfBeamwidthDeg', params.halfBeamwidthDeg, 'deg');
  requireRange('offAxisDeg', params.offAxisDeg, 0, 180, 'deg');
  const k = S1528_K[params.nearSidelobeLevelDb];
  if (k === undefined) {
    throw new RftkDomainError(`nearSidelobeLevelDb = ${String(params.nearSidelobeLevelDb)} must be -15, -20, -25 or -30`);
  }
  const z = params.axisRatio ?? 1;
  requireFinite('axisRatio', z);
  if (z < 1) throw new RftkDomainError(`axisRatio = ${z} must be >= 1 (major / minor axis)`);
  const root = 1 - k * log10(z);
  if (!(root > 0)) throw new RftkDomainError(`axisRatio = ${z} gives 1 - ${k} log10(z) <= 0, where Table 1 has no real a`);
  const a = params.edgeFactorA ?? 2.58 * Math.sqrt(root);
  requirePositive('edgeFactorA', a, '');
  return singleBeamPatternDbi({
    gmDbi: params.gmDbi,
    psiBDeg: params.halfBeamwidthDeg,
    lnDb: params.nearSidelobeLevelDb,
    z,
    a,
    b: 6.32,
    alpha: 1.5,
    psiDeg: params.offAxisDeg,
  });
}

export interface S1528MaskParams {
  /** Maximum gain Gm, dBi. */
  gmDbi: number;
  /** Half of the 3 dB beamwidth at the largest off-axis angle, degrees (> 0). */
  halfBeamwidthDeg: number;
  /** MEO: Ls = -12 dB; LEO: Ls = -6.75 dB (the two printed cross points). */
  orbit: 'MEO' | 'LEO';
  /** Far-out side-lobe level LF, dBi (about 0 for ideal patterns; the Annex 1 examples use 3 and 5). */
  farSidelobeDbi: number;
  /** Off-axis angle, degrees, 0 to 180. */
  offAxisDeg: number;
}

/**
 * ITU-R S.1528-1 recommends 1.3: reference pattern for non-GSO MEO and LEO multiple-beam antennas.
 * Gm - 3 (psi / psi_b)^2 up to Y; Gm + Ls - 25 log10(psi / Y) from Y to Z; LF beyond, with Y = psi_b sqrt(-Ls / 3) and
 * Z = Y 10^(0.04 (Gm + Ls - LF)). The Recommendation states the pattern "for D / lambda >= 35" but its own MEO example uses
 * D / lambda = 22.6, so no limit on D / lambda is enforced. The printed alternative expression for the middle region in
 * terms of 20 log10(D / lambda) is not implemented.
 */
export function s1528MaskPatternDbi(params: S1528MaskParams): number {
  requireFinite('gmDbi', params.gmDbi);
  requirePositive('halfBeamwidthDeg', params.halfBeamwidthDeg, 'deg');
  requireFinite('farSidelobeDbi', params.farSidelobeDbi);
  requireRange('offAxisDeg', params.offAxisDeg, 0, 180, 'deg');
  if (params.orbit !== 'MEO' && params.orbit !== 'LEO') throw new RftkDomainError(`unknown orbit ${String(params.orbit)}`);
  const ls = params.orbit === 'MEO' ? -12 : -6.75;
  const y = params.halfBeamwidthDeg * Math.sqrt(-ls / 3);
  const z = y * 10 ** (0.04 * (params.gmDbi + ls - params.farSidelobeDbi));
  const psi = params.offAxisDeg;
  if (psi <= y) return params.gmDbi - 3 * (psi / params.halfBeamwidthDeg) ** 2;
  if (psi <= z) return params.gmDbi + ls - 25 * log10(psi / y);
  return params.farSidelobeDbi;
}

/** Bessel function J1 by its integral representation. */
function besselJ1(x: number): number {
  // J1(x) = (1/pi) integral_0^pi cos(tau - x sin tau) dtau. The integrand is smooth and periodic, so the trapezoid rule
  // converges geometrically once the point count exceeds |x| plus a margin.
  const n = Math.ceil(Math.abs(x)) + 64;
  let sum = 0.5 * Math.cos(0) + 0.5 * Math.cos(Math.PI);
  for (let k = 1; k < n; k += 1) {
    const tau = (Math.PI * k) / n;
    sum += Math.cos(tau - x * Math.sin(tau));
  }
  return sum / n;
}

function besselJ0(x: number): number {
  const n = Math.ceil(Math.abs(x)) + 64;
  let sum = 0.5 + 0.5 * Math.cos(x * Math.sin(Math.PI));
  for (let k = 1; k < n; k += 1) sum += Math.cos(x * Math.sin((Math.PI * k) / n));
  return sum / n;
}

/** Roots mu_i of J1(pi mu) = 0, i = 1..count (mu_1 = 1.2197, mu_2 = 2.2330, ...), i.e. j_{1,i} / pi. */
function j1Roots(count: number): number[] {
  const roots: number[] = [];
  for (let i = 1; i <= count; i += 1) {
    // McMahon starting value for the i-th zero of J1, refined by Newton on J1'(x) = J0(x) - J1(x) / x
    let x = (i + 0.25) * Math.PI - 3 / (8 * (i + 0.25) * Math.PI);
    for (let it = 0; it < 30; it += 1) {
      const dx = besselJ1(x) / (besselJ0(x) - besselJ1(x) / x);
      x -= dx;
      if (Math.abs(dx) < 1e-15 * x) break;
    }
    roots.push(x / Math.PI);
  }
  return roots;
}

export interface S1528TaylorParams {
  /** Side-lobe ratio SLR, dB (> 0): gain at the maximum minus gain at the peak of the first side lobe. */
  sideLobeRatioDb: number;
  /** Number of secondary lobes l to consider (integer >= 2). */
  sideLobeCount: number;
}

export interface S1528TaylorCoefficients {
  /** A = arccosh(10^(SLR / 20)) / pi. */
  a: number;
  /** sigma = mu_l / sqrt(A^2 + (l - 1/2)^2). */
  sigma: number;
}

/** Largest sideLobeCount: the Bessel root search is quadratic in it (about 0.2 s at 1000). */
const MAX_TAYLOR_SIDELOBES = 1000;

/** ITU-R S.1528-1 recommends 1.4: the constants A and sigma of the circular Taylor illumination pattern. */
export function s1528TaylorCoefficients(params: S1528TaylorParams): S1528TaylorCoefficients {
  requirePositive('sideLobeRatioDb', params.sideLobeRatioDb, 'dB');
  const l = params.sideLobeCount;
  if (!Number.isInteger(l) || l < 2 || l > MAX_TAYLOR_SIDELOBES) {
    throw new RftkDomainError(`sideLobeCount = ${l} must be an integer from 2 to ${MAX_TAYLOR_SIDELOBES}`);
  }
  const a = Math.acosh(10 ** (params.sideLobeRatioDb / 20)) / Math.PI;
  const mu = j1Roots(l);
  return { a, sigma: (mu[l - 1] as number) / Math.sqrt(a * a + (l - 0.5) ** 2) };
}

export interface S1528TaylorPatternParams extends S1528TaylorParams {
  /** Maximum gain of the diagram Gmax, dB. */
  gmaxDb: number;
  /** Pattern argument u, rad (>= 0). See {@link s1528TaylorArgument}. */
  u: number;
}

/**
 * ITU-R S.1528-1 recommends 1.4: gain of the circular Taylor illumination pattern
 * G(u) = Gmax + 20 log10 | 2 J1(u) / u * prod_{i=1}^{l-1} [1 - u^2 / (pi^2 sigma^2 (A^2 + (i - 1/2)^2))] / prod_{i=1}^{l-1} [1 - (u / (pi mu_i))^2] |.
 * G(0) = Gmax. The pattern has true nulls where -Infinity is returned only if an evaluation lands exactly on one; the
 * Recommendation notes that bounds for the nulls need further study.
 */
export function s1528TaylorPatternDb(params: S1528TaylorPatternParams): number {
  requireFinite('gmaxDb', params.gmaxDb);
  requireFinite('u', params.u);
  if (params.u < 0) throw new RftkDomainError(`u = ${params.u} rad must be >= 0`);
  const { a, sigma } = s1528TaylorCoefficients(params);
  const l = params.sideLobeCount;
  const u = params.u;
  if (u === 0) return params.gmaxDb;
  const mu = j1Roots(l - 1);
  let ratio = (2 * besselJ1(u)) / u;
  for (let i = 1; i <= l - 1; i += 1) {
    ratio *= 1 - (u * u) / (Math.PI ** 2 * sigma ** 2 * (a * a + (i - 0.5) ** 2));
    ratio /= 1 - (u / (Math.PI * (mu[i - 1] as number))) ** 2;
  }
  return params.gmaxDb + 20 * log10(Math.abs(ratio));
}

export interface S1528TaylorArgumentParams {
  /** Radial size Lr of the effective radiating area, m. */
  radialSizeM: number;
  /** Transverse size Lt of the effective radiating area, m. */
  transverseSizeM: number;
  wavelengthM: number;
  /** Angle theta from the centre of the illuminated beam, degrees. */
  thetaDeg: number;
  /** Azimuth phi about the beam centre, degrees. */
  phiDeg: number;
}

/** ITU-R S.1528-1 recommends 1.4: u = (pi / lambda) sqrt((Lr sin(theta) cos(phi))^2 + (Lt sin(theta) sin(phi))^2), rad. */
export function s1528TaylorArgument(params: S1528TaylorArgumentParams): number {
  requirePositive('radialSizeM', params.radialSizeM, 'm');
  requirePositive('transverseSizeM', params.transverseSizeM, 'm');
  requirePositive('wavelengthM', params.wavelengthM, 'm');
  requireFinite('thetaDeg', params.thetaDeg);
  requireFinite('phiDeg', params.phiDeg);
  const th = (params.thetaDeg * Math.PI) / 180;
  const ph = (params.phiDeg * Math.PI) / 180;
  return (
    (Math.PI / params.wavelengthM) *
    Math.hypot(params.radialSizeM * Math.sin(th) * Math.cos(ph), params.transverseSizeM * Math.sin(th) * Math.sin(ph))
  );
}

export interface S1428PatternParams {
  /** Antenna diameter over wavelength D / lambda (>= 20). */
  diameterOverWavelength: number;
  /** Off-axis angle, degrees, 0 to 180. */
  offAxisDeg: number;
}

/**
 * ITU-R S.1428-1 recommends 1: reference FSS earth-station pattern for interference involving non-GSO systems, 10.7 to
 * 30 GHz. Three ranges of D / lambda: 20 to 25, above 25 to 100, and above 100.
 *
 * D / lambda <= 100: Gmax = 20 log10(D / lambda) + 7.7, G1 = 29 - 25 log10(95 lambda / D), psi_m = 20 (lambda / D) sqrt(Gmax - G1);
 * Gmax - 2.5e-3 (D psi / lambda)^2 up to psi_m; G1 to 95 lambda / D; 29 - 25 log10(psi) to 33.1 deg; -9 dBi to 80 deg; then
 * -5 dBi to 180 deg (D / lambda <= 25) or -4 dBi to 120 deg and -9 dBi to 180 deg (D / lambda > 25).
 * D / lambda > 100: Gmax = 20 log10(D / lambda) + 8.4, G1 = -1 + 15 log10(D / lambda), psi_r = 15.85 (D / lambda)^-0.6;
 * main lobe to psi_m, G1 to psi_r, 29 - 25 log10(psi) to 10 deg, 34 - 30 log10(psi) to 34.1 deg, -12 dBi to 80 deg,
 * -7 dBi to 120 deg, -12 dBi to 180 deg.
 *
 * Interval ends are read from the library copy of the Recommendation, whose inequality glyphs are partly lost: the lower end
 * of each region is inclusive except at 33.1, 80 and 120 degrees in the D / lambda <= 100 ranges, where the upper end is
 * inclusive. The patterns are continuous at every other joint. One polarization only; the Notes' cross-polar statement is
 * not applied.
 */
export function s1428PatternDbi(params: S1428PatternParams): number {
  const dl = params.diameterOverWavelength;
  requireFinite('diameterOverWavelength', dl);
  if (dl < 20) throw new RftkDomainError(`diameterOverWavelength = ${dl} must be >= 20 (S.1428-1 ranges start at 20)`);
  requireRange('offAxisDeg', params.offAxisDeg, 0, 180, 'deg');
  const psi = params.offAxisDeg;
  if (dl <= 100) {
    const gmax = 20 * log10(dl) + 7.7;
    const g1 = 29 - 25 * log10(95 / dl);
    if (gmax < g1) throw new RftkDomainError(`Gmax = ${gmax} dBi is below G1 = ${g1} dBi: psi_m is undefined`);
    const psim = (20 / dl) * Math.sqrt(gmax - g1);
    if (psi < psim) return gmax - 2.5e-3 * (dl * psi) ** 2;
    if (psi < 95 / dl) return g1;
    if (psi < 33.1) return 29 - 25 * log10(psi);
    if (psi <= 80) return -9;
    if (dl <= 25) return -5;
    if (psi <= 120) return -4;
    return -9;
  }
  const gmax = 20 * log10(dl) + 8.4;
  const g1 = -1 + 15 * log10(dl);
  const psim = (20 / dl) * Math.sqrt(gmax - g1);
  const psir = 15.85 * dl ** -0.6;
  if (psi < psim) return gmax - 2.5e-3 * (dl * psi) ** 2;
  if (psi < psir) return g1;
  if (psi < 10) return 29 - 25 * log10(psi);
  if (psi < 34.1) return 34 - 30 * log10(psi);
  if (psi < 80) return -12;
  if (psi < 120) return -7;
  return -12;
}
