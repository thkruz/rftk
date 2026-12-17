/**
 * Oscillator phase noise: integrated residual jitter and the SNR ceiling it sets.
 *
 * Single-sideband profile L(f) (linear, per Hz): flat at L0 up to a corner fc, then falling 1/f^2 (20 dB per
 * decade) above it. The jitter the receiver cannot track is the double-sideband integral over [f1, f2],
 * sigma^2 = 2 * integral L(f) df (rad^2), where f1 is the carrier-recovery loop bandwidth and f2 the upper
 * limit of the band that matters (typically half the symbol rate). The profile, loop bandwidth and limits are
 * the caller's; rftk carries no class values.
 */
import { powerSumDb } from '../core/log-sum';
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';

export interface PhaseNoiseJitterParams {
  /** Flat single-sideband level below the corner, dBc/Hz. */
  plateauDbcHz: number;
  /** Corner frequency above which the profile falls 20 dB/decade, Hz. */
  cornerHz: number;
  /** Lower integration limit f1 (tracked below this), Hz. */
  lowerHz: number;
  /** Upper integration limit f2, Hz (>= f1). */
  upperHz: number;
}

/** Integrated double-sideband phase jitter 2 * integral L(f) df over [f1, f2], rad^2. */
export function phaseNoiseResidualJitterRad2(p: PhaseNoiseJitterParams): number {
  requireFinite('plateauDbcHz', p.plateauDbcHz);
  requirePositive('cornerHz', p.cornerHz, 'Hz');
  requirePositive('lowerHz', p.lowerHz, 'Hz');
  requirePositive('upperHz', p.upperHz, 'Hz');
  if (p.upperHz < p.lowerHz) {
    throw new RftkDomainError(`upperHz = ${p.upperHz} must be >= lowerHz = ${p.lowerHz}`);
  }
  const l0 = 10 ** (p.plateauDbcHz / 10);
  let integral = 0;
  if (p.lowerHz < p.cornerHz) integral += l0 * (Math.min(p.cornerHz, p.upperHz) - p.lowerHz);
  if (p.upperHz > p.cornerHz) {
    const lo = Math.max(p.cornerHz, p.lowerHz);
    // 1/lo - 1/upper = (upper - lo)/(lo upper): the endpoint difference is exact (Sterbenz) for close endpoints.
    integral += (l0 * p.cornerHz * p.cornerHz * (p.upperHz - lo)) / (lo * p.upperHz);
  }
  return 2 * integral;
}

/** SNR ceiling set by residual jitter, dB: -10 log10(sigma^2). +Infinity when sigma^2 is 0. */
export function phaseNoiseSnrLimitDb(p: PhaseNoiseJitterParams): number {
  const sigma2 = phaseNoiseResidualJitterRad2(p);
  return sigma2 > 0 ? -10 * Math.log10(sigma2) : Number.POSITIVE_INFINITY;
}

/** Power sum of independent phase-noise levels, dBc/Hz: 10 log10(sum 10^(Li/10)). Needs at least one level. */
export function combinePhaseNoiseDbcHz(levelsDbcHz: readonly number[]): number {
  if (levelsDbcHz.length === 0) throw new RftkDomainError('at least one phase-noise level is required');
  for (const l of levelsDbcHz) requireFinite('levelsDbcHz[]', l);
  return powerSumDb(levelsDbcHz); // extremum-referenced: no overflow or underflow of 10^(L/10)
}
