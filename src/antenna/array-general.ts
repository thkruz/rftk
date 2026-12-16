/**
 * Array factor of N identically oriented elements at arbitrary positions with arbitrary complex excitations, the
 * uniform rectangular (planar) array, and the pattern of an array of parallel dipoles by pattern multiplication.
 * Source: Staelin, Electromagnetics and Applications (MIT 6.013), section 10.4.3, equation 10.4.5: the far field of N
 * identically oriented, independently positioned and excited dipoles is the element factor times
 * F = sum_i I_i exp(-j k r_i), r_i the distance from element i to the observer. In the far field
 * r_i = r - rhat . p_i, so up to the common factor exp(-j k r) the array factor is F = sum_i I_i exp(+j k rhat . p_i).
 * Angles: theta from the +z axis, phi from the +x axis in the x-y plane, rhat = (sin t cos p, sin t sin p, cos t).
 * Positions are in wavelengths. An element current is amplitude and phase (rad); the phase is added to the path phase.
 */
import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';
import { dipoleFieldPattern } from './wire';

const DEG = Math.PI / 180;

export interface ArrayElement {
  /** Position x, y, z in wavelengths. */
  xWavelengths: number;
  yWavelengths: number;
  zWavelengths: number;
  /** Current amplitude (any consistent unit, >= 0). */
  amplitude: number;
  /** Current phase, rad. */
  phaseRad: number;
}

function checkElements(elements: readonly ArrayElement[]): void {
  if (elements.length < 1) throw new RftkDomainError('elements must hold at least one element');
  for (const e of elements) {
    requireFinite('xWavelengths', e.xWavelengths);
    requireFinite('yWavelengths', e.yWavelengths);
    requireFinite('zWavelengths', e.zWavelengths);
    requireFinite('phaseRad', e.phaseRad);
    requireFinite('amplitude', e.amplitude);
    if (e.amplitude < 0) throw new RftkDomainError(`amplitude = ${e.amplitude} must be >= 0`);
  }
}

/**
 * Complex array factor F = sum_i A_i exp(j (phase_i + 2 pi rhat . p_i)) of elements at positions in wavelengths
 * (Staelin eq. 10.4.5 with the common factor exp(-j k r) removed). Its squared magnitude is bounded by (sum A_i)^2.
 */
export function arrayFactor(params: { elements: readonly ArrayElement[]; thetaDeg: number; phiDeg: number }): { re: number; im: number } {
  checkElements(params.elements);
  requireFinite('thetaDeg', params.thetaDeg);
  requireFinite('phiDeg', params.phiDeg);
  const t = params.thetaDeg * DEG;
  const f = params.phiDeg * DEG;
  const ux = Math.sin(t) * Math.cos(f);
  const uy = Math.sin(t) * Math.sin(f);
  const uz = Math.cos(t);
  let re = 0;
  let im = 0;
  for (const e of params.elements) {
    const a = e.phaseRad + 2 * Math.PI * (e.xWavelengths * ux + e.yWavelengths * uy + e.zWavelengths * uz);
    re += e.amplitude * Math.cos(a);
    im += e.amplitude * Math.sin(a);
  }
  return { re, im };
}

export interface RectangularArrayParams {
  /** Elements along x and along y (integers >= 1). */
  countX: number;
  countY: number;
  /** Element spacing along x and y over wavelength (> 0). */
  spacingXWavelengths: number;
  spacingYWavelengths: number;
  /** Progressive excitation phase step along x and along y, rad. */
  phaseStepXRad: number;
  phaseStepYRad: number;
}

function ratio(n: number, psi: number): number {
  const half = psi / 2;
  const s = Math.sin(half);
  if (Math.abs(s) < 1e-12) return 1;
  const v = Math.sin(n * half) / (n * s);
  return v * v;
}

/**
 * Array-factor power pattern of a uniform rectangular array of isotropic elements in the x-y plane, relative to its peak
 * (1 at a main or grating lobe): [sin^2(Nx psix / 2) / (Nx^2 sin^2(psix / 2))] [sin^2(Ny psiy / 2) / (Ny^2 sin^2(psiy / 2))],
 * psix = deltax + 2 pi dx sin(t) cos(p), psiy = deltay + 2 pi dy sin(t) sin(p). It is the equal-amplitude form of
 * {@link arrayFactor} on a rectangular grid (the double sum factors into two geometric sums, each Staelin eq. 10.4.10).
 */
export function rectangularArrayPowerPattern(params: RectangularArrayParams & { thetaDeg: number; phiDeg: number }): number {
  for (const [name, n] of [
    ['countX', params.countX],
    ['countY', params.countY],
  ] as const) {
    if (!Number.isInteger(n) || n < 1) throw new RftkDomainError(`${name} = ${n} must be an integer >= 1`);
  }
  requirePositive('spacingXWavelengths', params.spacingXWavelengths, 'wavelengths');
  requirePositive('spacingYWavelengths', params.spacingYWavelengths, 'wavelengths');
  requireFinite('phaseStepXRad', params.phaseStepXRad);
  requireFinite('phaseStepYRad', params.phaseStepYRad);
  requireFinite('thetaDeg', params.thetaDeg);
  requireFinite('phiDeg', params.phiDeg);
  const t = params.thetaDeg * DEG;
  const f = params.phiDeg * DEG;
  const psix = params.phaseStepXRad + 2 * Math.PI * params.spacingXWavelengths * Math.sin(t) * Math.cos(f);
  const psiy = params.phaseStepYRad + 2 * Math.PI * params.spacingYWavelengths * Math.sin(t) * Math.sin(f);
  return ratio(params.countX, psix) * ratio(params.countY, psiy);
}

/**
 * Power pattern |eta(theta)|^2 |F|^2 of an array of identical z-oriented thin dipoles by pattern multiplication
 * (Staelin eq. 10.4.5), with the element factor eta from {@link dipoleFieldPattern} (peak 1 for the half-wave dipole)
 * and the caller's element currents and positions. Units: power relative to one half-wave dipole of unit current at
 * broadside; divide by the peak to normalise. A Yagi-Uda pattern follows from the currents the caller supplies
 * (no current solve); every element uses the same length, as pattern multiplication requires.
 */
export function dipoleArrayPowerPattern(params: {
  elements: readonly ArrayElement[];
  dipoleLengthWavelengths: number;
  thetaDeg: number;
  phiDeg: number;
}): number {
  requirePositive('dipoleLengthWavelengths', params.dipoleLengthWavelengths, 'wavelengths');
  const f = arrayFactor(params);
  const eta = dipoleFieldPattern({ lengthWavelengths: params.dipoleLengthWavelengths, thetaDeg: params.thetaDeg });
  return eta * eta * (f.re * f.re + f.im * f.im);
}
