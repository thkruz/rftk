/**
 * Reflection from complex impedances and the lossy terminated line.
 * Impedances in ohm, reference (characteristic) impedance real and positive. Complex numbers are plain
 * `{ re, im }` objects. Line loss is stated as the one-way matched loss in dB, which the caller takes from the
 * cable data sheet or from a model (frequency dependence and velocity factor are not rftk's); the electrical
 * length is beta l in radians. The line is treated as low-loss with a real characteristic impedance, as in the
 * source (Steer section 2.5.5); Z0 is the reference for every reflection coefficient.
 * Source: M. Steer, Microwave and RF Design II: Transmission Lines, sections 2.3.1 (reflection coefficient),
 * 2.5.1 (input reflection coefficient of a lossy line), 2.5.3 (lossy telegrapher's equation) and 2.5.5 (power flow).
 */

import { type MismatchResult, mismatchFromReflection } from './fundamentals';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive } from './validate';

export interface Complex {
  re: number;
  im: number;
}

export interface ComplexMismatchResult extends MismatchResult {
  /** Complex voltage reflection coefficient. */
  gamma: Complex;
}

const OPEN: Complex = { re: Number.POSITIVE_INFINITY, im: 0 };

/**
 * Reflection coefficient of a load: Gamma = (ZL - Z0) / (ZL + Z0). The load must be passive (Re ZL >= 0) with
 * finite reactance; Re ZL = +Infinity is an open circuit (Gamma = 1).
 */
export function reflectionCoefficientFromImpedance(params: { loadOhms: Complex; characteristicOhms: number }): Complex {
  const { loadOhms: z, characteristicOhms: z0 } = params;
  requirePositive('characteristicOhms', z0, 'ohm');
  requireFinite('loadOhms.im', z.im);
  if (z.re === Number.POSITIVE_INFINITY) return { re: 1, im: 0 };
  requireNonNegative('loadOhms.re', z.re, 'ohm');
  const nr = z.re - z0;
  const dr = z.re + z0;
  const d = dr * dr + z.im * z.im;
  return { re: (nr * dr + z.im * z.im) / d, im: (z.im * dr - nr * z.im) / d };
}

/**
 * Impedance of a one-port from its reflection coefficient: Z = Z0 (1 + Gamma) / (1 - Gamma). |Gamma| must not
 * exceed 1 (passive one-port); Gamma = 1 is an open circuit and returns Re Z = +Infinity.
 */
export function impedanceFromReflectionCoefficient(params: { gamma: Complex; characteristicOhms: number }): Complex {
  const { gamma: g, characteristicOhms: z0 } = params;
  requirePositive('characteristicOhms', z0, 'ohm');
  requireFinite('gamma.re', g.re);
  requireFinite('gamma.im', g.im);
  const m2 = g.re * g.re + g.im * g.im;
  if (m2 > 1) throw new RftkDomainError(`|Gamma| = ${Math.sqrt(m2)} must be <= 1`);
  const dr = 1 - g.re;
  const d = dr * dr + g.im * g.im;
  if (d === 0) return OPEN;
  return { re: (z0 * ((1 + g.re) * dr - g.im * g.im)) / d, im: (z0 * (g.im * dr + (1 + g.re) * g.im)) / d };
}

/** VSWR, return loss and mismatch loss of a complex load on a real reference impedance, with the complex Gamma. */
export function mismatchForComplexLoad(params: { loadOhms: Complex; characteristicOhms: number }): ComplexMismatchResult {
  const gamma = reflectionCoefficientFromImpedance(params);
  const magnitude = Math.min(1, Math.hypot(gamma.re, gamma.im)); // rounding can put |Gamma| 1 ulp above 1 for a pure reactance
  return { ...mismatchFromReflection(magnitude), gamma };
}

export interface LossyLine {
  /** One-way matched loss of the line, dB (>= 0): the power ratio between the two ends when matched. */
  matchedLossDb: number;
  /** Electrical length beta l, rad (>= 0). */
  electricalLengthRad: number;
}

function checkLine(line: LossyLine): void {
  requireNonNegative('matchedLossDb', line.matchedLossDb, 'dB');
  requireNonNegative('electricalLengthRad', line.electricalLengthRad, 'rad');
}

/**
 * Reflection coefficient seen at the input of a lossy line terminated by a load of reflection coefficient Gamma_L:
 * Gamma_in = Gamma_L exp(-2 alpha l) exp(-j 2 beta l) (section 2.5.1), with exp(-2 alpha l) = 10^(-L/10) for a
 * one-way matched loss of L dB. First order in the sense that Gamma_L is the only reflection on the line.
 */
export function lossyLineInputReflection(params: { loadReflection: Complex } & LossyLine): Complex {
  checkLine(params);
  const g = params.loadReflection;
  requireFinite('loadReflection.re', g.re);
  requireFinite('loadReflection.im', g.im);
  if (g.re * g.re + g.im * g.im > 1) throw new RftkDomainError('|loadReflection| must be <= 1');
  const a = 10 ** (-params.matchedLossDb / 10);
  const c = Math.cos(2 * params.electricalLengthRad);
  const s = Math.sin(2 * params.electricalLengthRad);
  // (gr + j gi) a (c - j s)
  return { re: a * (g.re * c + g.im * s), im: a * (g.im * c - g.re * s) };
}

/**
 * Input impedance of a lossy line (real Z0) terminated in a complex load: Z_in = Z0 (1 + Gamma_in) / (1 - Gamma_in)
 * with Gamma_in from {@link lossyLineInputReflection}; the same value as the lossy telegrapher's equation
 * Z0 (ZL + Z0 tanh(gamma l)) / (Z0 + ZL tanh(gamma l)) (section 2.5.3). Re Z_in = +Infinity for a lossless line
 * that transforms the load to an open circuit.
 */
export function lossyLineInputImpedance(params: { loadOhms: Complex; characteristicOhms: number } & LossyLine): Complex {
  const loadReflection = reflectionCoefficientFromImpedance(params);
  const gamma = lossyLineInputReflection({ ...params, loadReflection });
  return impedanceFromReflectionCoefficient({ gamma, characteristicOhms: params.characteristicOhms });
}

export interface LinePowerResult {
  /** Power delivered to the load, W: Pf 10^(-L/10) (1 - |Gamma_L|^2). */
  loadPowerW: number;
  /** Net power entering the line at its input, W: Pf (1 - |Gamma_in|^2). */
  inputNetPowerW: number;
  /** Power dissipated in the line, W: inputNetPowerW - loadPowerW. */
  lineDissipationW: number;
  /** Power returned toward the source at the line input, W: Pf |Gamma_in|^2. */
  reflectedPowerW: number;
}

/**
 * Power flow on a terminated lossy line (section 2.5.5) for a forward wave of power `forwardPowerW` at the line
 * input (a matched source: no re-reflection of the returned wave at the source). `loadReflectionMagnitude` is
 * |Gamma_L| of the load on the line's characteristic impedance.
 */
export function lossyLinePowerFlow(
  params: { forwardPowerW: number; loadReflectionMagnitude: number } & Pick<LossyLine, 'matchedLossDb'>,
): LinePowerResult {
  requireNonNegative('forwardPowerW', params.forwardPowerW, 'W');
  requireNonNegative('matchedLossDb', params.matchedLossDb, 'dB');
  const gl = params.loadReflectionMagnitude;
  requireFinite('loadReflectionMagnitude', gl);
  if (gl < 0 || gl > 1) throw new RftkDomainError(`|Gamma_L| = ${gl} must be in [0, 1]`);
  const a = 10 ** (-params.matchedLossDb / 10);
  const pf = params.forwardPowerW;
  const loadPowerW = pf * a * (1 - gl * gl);
  const gin = gl * a;
  const reflectedPowerW = pf * gin * gin;
  const inputNetPowerW = pf - reflectedPowerW;
  return { loadPowerW, inputNetPowerW, lineDissipationW: inputNetPowerW - loadPowerW, reflectedPowerW };
}
