/**
 * General polarization efficiency between two polarization ellipses, and the coherent loss of a linear antenna receiving a
 * wave with finite cross-polar discrimination.
 * Polarization efficiency and the Poincare sphere: Stutzman, Polarization in Electromagnetic Systems, chapter 4 and
 * Ludwig (1973); IEEE Std 145 (polarization efficiency). The phase-averaged form is linearPolarizationLossWithXpdDb.
 */
import { RftkDomainError, requireFinite, requireNonNegative } from '../core/validate';

const DEG = Math.PI / 180;

export interface PolarizationEllipse {
  /** Linear axial ratio r >= 1 (1 circular, +Infinity linear). */
  axialRatio: number;
  /** Tilt angle tau of the major axis, degrees, in a plane and orientation common to both ellipses. */
  tiltDeg: number;
  /** Sense of rotation; the two ellipses must be given in the same viewing convention. */
  hand: 'left' | 'right';
}

/** Unit vector (Stokes parameters normalised by S0) of an ellipse on the Poincare sphere: (cos2e cos2t, cos2e sin2t, sin2e). */
function poincarePoint(e: PolarizationEllipse): [number, number, number] {
  const r = e.axialRatio;
  if (Number.isNaN(r) || r < 1) throw new RftkDomainError(`axialRatio = ${r} must be >= 1 (linear)`);
  if (e.hand !== 'left' && e.hand !== 'right') throw new RftkDomainError(`unknown hand ${String(e.hand)}`);
  requireFinite('tiltDeg', e.tiltDeg);
  // ellipticity angle epsilon: tan(epsilon) = 1 / r, sign by hand; 2 epsilon is the latitude
  const eps = (e.hand === 'left' ? 1 : -1) * Math.atan(1 / r);
  const tau = e.tiltDeg * DEG;
  return [Math.cos(2 * eps) * Math.cos(2 * tau), Math.cos(2 * eps) * Math.sin(2 * tau), Math.sin(2 * eps)];
}

/**
 * Polarization efficiency (0..1) between an incident wave and a receiving antenna, each described by an ellipse, as the
 * Poincare-sphere form (1 + p_wave . p_antenna) / 2 = cos^2(gamma / 2), gamma the great-circle angle between the two points.
 * It equals |e_wave^H e_antenna|^2 for unit Jones vectors. The antenna ellipse is the polarization of the wave the antenna
 * would transmit in that direction (IEEE Std 145 definition), described in the same viewing convention as the wave, so two
 * identical ellipses give 1, and orthogonal ellipses (same axial ratio, opposite hand, tilt differing by 90 degrees) give 0.
 */
export function polarizationEfficiency(params: { wave: PolarizationEllipse; antenna: PolarizationEllipse }): number {
  const a = poincarePoint(params.wave);
  const b = poincarePoint(params.antenna);
  // (1 + a.b) / 2 = |a + b|^2 / (|a + b|^2 + |a - b|^2) for unit a, b. The ratio of non-negative terms stays in [0, 1]
  // in floating point without a clamp; (1 + dot) / 2 can land a few ulp outside it.
  const s2 = (a[0] + b[0]) ** 2 + (a[1] + b[1]) ** 2 + (a[2] + b[2]) ** 2;
  const d2 = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  return s2 / (s2 + d2);
}

/** Loss, dB (positive), of {@link polarizationEfficiency}; +Infinity when the efficiency is 0. */
export function polarizationLossDb(params: { wave: PolarizationEllipse; antenna: PolarizationEllipse }): number {
  return -10 * Math.log10(polarizationEfficiency(params)) + 0;
}

export interface CoherentXpdParams {
  /** Linear skew angle psi between the wave's co-polar axis and the receiving antenna, degrees. */
  skewDeg: number;
  /** Cross-polar discrimination, dB (>= 0), lumping both ends: L = 10^(-xpd/10) is the cross-polar power over the co-polar power. */
  xpdDb: number;
}

/**
 * Coherent loss, dB, of a linear antenna receiving a wave whose co-polar and cross-polar components are cos(psi) and
 * sqrt(L) sin(psi) e^(j phi): -10 log10 |cos(psi) + sqrt(L) sin(psi) e^(j phi)|^2, with `crossPhaseDeg` = phi. Referenced to
 * the co-polar power, as linearPolarizationLossWithXpdDb is (docs/validation/derivations.md, polarization-xpd-phase-average),
 * so it can be negative when the cross-polar component adds. +Infinity at an exact null.
 */
export function linearPolarizationCoherentXpdLossDb(params: CoherentXpdParams & { crossPhaseDeg: number }): number {
  requireFinite('skewDeg', params.skewDeg);
  requireNonNegative('xpdDb', params.xpdDb, 'dB');
  requireFinite('crossPhaseDeg', params.crossPhaseDeg);
  const psi = params.skewDeg * DEG;
  const phi = params.crossPhaseDeg * DEG;
  const sl = 10 ** (-params.xpdDb / 20);
  const re = Math.cos(psi) + sl * Math.sin(psi) * Math.cos(phi);
  const im = sl * Math.sin(psi) * Math.sin(phi);
  const p = re * re + im * im;
  return p === 0 ? Number.POSITIVE_INFINITY : -10 * Math.log10(p) + 0;
}

/**
 * Coherent best and worst case losses, dB, over the unknown cross-polar phase: coupling (cos psi +/- sqrt(L) sin psi)^2 at
 * phi = 0 and 180 degrees, same reference as {@link linearPolarizationCoherentXpdLossDb}. The worst case is +Infinity where
 * |tan psi| sqrt(L) = 1.
 */
export function linearPolarizationXpdLossBoundsDb(params: CoherentXpdParams): { bestDb: number; worstDb: number } {
  const at0 = linearPolarizationCoherentXpdLossDb({ ...params, crossPhaseDeg: 0 });
  const at180 = linearPolarizationCoherentXpdLossDb({ ...params, crossPhaseDeg: 180 });
  return { bestDb: Math.min(at0, at180), worstDb: Math.max(at0, at180) };
}
