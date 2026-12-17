/**
 * Tabulated single-sideband phase-noise profile L(f) and the quantities integrated from it.
 *
 * Profile model. The caller gives measured or specified points (offset Hz, L dBc/Hz), offsets strictly increasing.
 * Between two points L(f) is a straight line in dBc versus log10(f), that is a power law L = La (f/fa)^s with
 * s = ln(Lb/La) / ln(fb/fa). That is how phase-noise masks are drawn and read (slopes of -20, -30 dB/decade, flat).
 * The profile is not extrapolated: an offset outside the table throws.
 *
 * Integrals. SSB power relative to the carrier in [f1, f2] is the integral of L(f) df (the quantity read by an
 * analyzer integrating the skirt, or a noise marker times a bandwidth). The double-sideband phase variance is
 * sigma^2 = 2 integral L(f) df, as in {@link phaseNoiseResidualJitterRad2} (NIST SP 250-90 eq. 4; NIST 1840 eq. 12).
 * Each power-law segment is integrated exactly in closed form; no numerical quadrature is used.
 *
 * Beyond small angle. For a Gaussian phase error with variance sigma^2 about the mean phase, the coherent carrier keeps
 * the fraction exp(-sigma^2) of its power and the rms error vector magnitude against the mean-phase reference is
 * EVM = sqrt(2 - 2 exp(-sigma^2 / 2)); the small-angle limit is EVM = sigma. Derivation in
 * docs/validation/derivations.md#phase-noise-profile-and-exact-evm. The definitions are IEEE Std 1139-2022 Table A.1
 * and NIST SP 1065 section 5.2.19 (eqs. 38-41).
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';

export interface PhaseNoisePoint {
  /** Offset from the carrier, Hz. */
  offsetHz: number;
  /** Single-sideband level L(f), dBc/Hz. */
  levelDbcHz: number;
}

function checkProfile(points: readonly PhaseNoisePoint[]): void {
  if (points.length < 2) throw new RftkDomainError('a phase-noise profile needs at least two points');
  for (let i = 0; i < points.length; i++) {
    const p = points[i] as PhaseNoisePoint;
    requirePositive('offsetHz', p.offsetHz, 'Hz');
    requireFinite('levelDbcHz', p.levelDbcHz);
    if (i > 0 && !(p.offsetHz > (points[i - 1] as PhaseNoisePoint).offsetHz)) {
      throw new RftkDomainError('profile offsets must be strictly increasing');
    }
  }
}

function checkBand(points: readonly PhaseNoisePoint[], lowerHz: number, upperHz: number): void {
  checkProfile(points);
  requirePositive('lowerHz', lowerHz, 'Hz');
  requirePositive('upperHz', upperHz, 'Hz');
  if (upperHz < lowerHz) throw new RftkDomainError(`upperHz = ${upperHz} must be >= lowerHz = ${lowerHz}`);
  const first = (points[0] as PhaseNoisePoint).offsetHz;
  const last = (points[points.length - 1] as PhaseNoisePoint).offsetHz;
  if (lowerHz < first || upperHz > last) {
    throw new RftkDomainError(`band ${lowerHz} to ${upperHz} Hz is outside the profile ${first} to ${last} Hz`);
  }
}

/** ln(y/x) from the endpoint difference, log1p((y - x)/x): exact for close endpoints (y - x is exact within a factor of two). */
function logRatio(x: number, y: number): number {
  return Math.log1p((y - x) / x);
}

/** L(f) in dBc/Hz at `offsetHz`, linear in dB against log10(offset) between points. Throws outside the table. */
export function phaseNoiseProfileLevelDbcHz(params: { points: readonly PhaseNoisePoint[]; offsetHz: number }): number {
  const { points, offsetHz } = params;
  checkBand(points, offsetHz, offsetHz);
  let i = 1;
  while (i < points.length - 1 && offsetHz > (points[i] as PhaseNoisePoint).offsetHz) i++;
  const a = points[i - 1] as PhaseNoisePoint;
  const b = points[i] as PhaseNoisePoint;
  return a.levelDbcHz + ((b.levelDbcHz - a.levelDbcHz) * logRatio(a.offsetHz, offsetHz)) / logRatio(a.offsetHz, b.offsetHz);
}

/** Integral of L(f) df (linear, 1/Hz x Hz) over [lowerHz, upperHz], exact per power-law segment. */
function integralLinear(points: readonly PhaseNoisePoint[], lowerHz: number, upperHz: number): number {
  checkBand(points, lowerHz, upperHz);
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as PhaseNoisePoint;
    const b = points[i] as PhaseNoisePoint;
    const x = Math.max(lowerHz, a.offsetHz);
    const y = Math.min(upperHz, b.offsetHz);
    if (!(y > x)) continue;
    // slope s of L = La (f/fa)^s: dB/decade / 10 is the exponent of f.
    const s = ((b.levelDbcHz - a.levelDbcHz) / 10) * (Math.LN10 / logRatio(a.offsetHz, b.offsetHz));
    const lx = 10 ** ((a.levelDbcHz + (10 * s * logRatio(a.offsetHz, x)) / Math.LN10) / 10);
    const ratio = logRatio(x, y);
    const t = (s + 1) * ratio;
    const factor = t === 0 ? 1 : Math.expm1(t) / t; // expm1(t)/t is accurate to rounding for tiny t
    total += lx * x * ratio * factor;
  }
  return total;
}

/** SSB phase-noise power relative to the carrier in [lowerHz, upperHz], dBc: 10 log10(integral L df). */
export function phaseNoiseProfileSsbPowerDbc(params: { points: readonly PhaseNoisePoint[]; lowerHz: number; upperHz: number }): number {
  const v = integralLinear(params.points, params.lowerHz, params.upperHz);
  if (!(v > 0)) throw new RftkDomainError('the band has no width');
  return 10 * Math.log10(v);
}

/** Double-sideband residual phase variance 2 integral L df over [lowerHz, upperHz], rad^2. */
export function phaseNoiseProfileResidualJitterRad2(params: {
  points: readonly PhaseNoisePoint[];
  lowerHz: number;
  upperHz: number;
}): number {
  return 2 * integralLinear(params.points, params.lowerHz, params.upperHz);
}

/** Fraction exp(-sigma^2) of the carrier power that stays coherent for a Gaussian phase error of variance sigma^2 rad^2. */
export function phaseNoiseCarrierRetentionFraction(phaseVarianceRad2: number): number {
  requireFinite('phaseVarianceRad2', phaseVarianceRad2);
  if (phaseVarianceRad2 < 0) throw new RftkDomainError('phaseVarianceRad2 must be >= 0');
  return Math.exp(-phaseVarianceRad2);
}

/** RMS error vector magnitude (fraction of the unit carrier) for Gaussian phase error: sqrt(2 - 2 exp(-sigma^2 / 2)). */
export function phaseNoiseEvmRms(phaseVarianceRad2: number): number {
  requireFinite('phaseVarianceRad2', phaseVarianceRad2);
  if (phaseVarianceRad2 < 0) throw new RftkDomainError('phaseVarianceRad2 must be >= 0');
  return Math.sqrt(-2 * Math.expm1(-phaseVarianceRad2 / 2));
}

/** SNR set by phase noise alone, -10 log10(EVM^2) dB, exact for Gaussian phase error (equals -10 log10 sigma^2 at small angle). */
export function phaseNoiseSnrExactDb(phaseVarianceRad2: number): number {
  const evm = phaseNoiseEvmRms(phaseVarianceRad2);
  if (!(evm > 0)) throw new RftkDomainError('phaseVarianceRad2 must be > 0 for a finite SNR');
  return -20 * Math.log10(evm);
}
