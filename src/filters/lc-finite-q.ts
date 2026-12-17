/**
 * LC ladders with finite component Q: fixed equivalent loss per element, and the ABCD response of the lossy ladder.
 *
 * Published definitions (kept apart from the derived and the policy parts below).
 *  - Steer, Microwave and RF Design III: Networks, section 5.2.2 (Q of lumped elements, PDF p. 158): an inductor with
 *    series resistance R has Q = w L / R, and a capacitor with shunt conductance G has Q = w C / G.
 *  - Robertson, "Simple Discrete-Time Modeling of Lossy LC Filters" (DSPRelated, 2023-04-19), eqs 1 to 5 and 7: low-pass
 *    scaling C = C_norm / (2 pi fc Rs), L = L_norm Rs / (2 pi fc); inductor loss R_series = 2 pi fc L / QL taken constant
 *    over frequency, Q defined at w = wc; capacitor branch Y = j w C + G; inductor branch Z = j w L + R_series.
 *    The article gives the same model for inductors only (ideal capacitors); the capacitor conductance is Steer's G.
 *
 * Derived, not printed: R = w0 L / Q and G = w0 C / Q follow by solving the two Q definitions at the reference
 * frequency w0 (the article's eq 4 is the inductor case). The response is the ABCD chain of the lossy branches; with
 * equal terminations |S21|^2 = |2 / (A + B/Z0 + C Z0 + D)|^2 (the same relation as in lc-bandstop.ts).
 *
 * Implementation policy (parameters of the call, not constants): the model is a fixed R per inductor and a fixed G per
 * capacitor, set from the unloaded Q at a caller-given reference frequency (`referenceHz`); there is no frequency
 * dependence of the loss and no predistortion (a frequency-dependent loss model is FILT-BUTTER-01-MISSING-8). A Q of
 * Infinity means a lossless element.
 */

import { RftkDomainError, requirePositive } from '../core/validate';
import { butterworthPrototypeElements, type LcFirstElement } from './lc-bandstop';

function requireQ(name: string, q: number): void {
  if (!(q > 0)) throw new RftkDomainError(`${name} = ${q} must be > 0 (Infinity is a lossless element)`);
}

/** Equivalent series resistance of an inductor, ohm: R = w0 L / Q, from the unloaded Q at `referenceHz` (Steer 5.2.2). */
export function inductorSeriesResistanceOhm(p: { inductanceH: number; q: number; referenceHz: number }): number {
  requirePositive('inductanceH', p.inductanceH, 'H');
  requirePositive('referenceHz', p.referenceHz, 'Hz');
  requireQ('q', p.q);
  return (2 * Math.PI * p.referenceHz * p.inductanceH) / p.q;
}

/** Equivalent parallel conductance of a capacitor, S: G = w0 C / Q, from the unloaded Q at `referenceHz` (Steer 5.2.2). */
export function capacitorShuntConductanceS(p: { capacitanceF: number; q: number; referenceHz: number }): number {
  requirePositive('capacitanceF', p.capacitanceF, 'F');
  requirePositive('referenceHz', p.referenceHz, 'Hz');
  requireQ('q', p.q);
  return (2 * Math.PI * p.referenceHz * p.capacitanceF) / p.q;
}

/**
 * One branch of an LC ladder. `inductor` and `capacitor` hold one element (`capacitanceF` or `inductanceH` is ignored);
 * `parallel` and `series` are the resonators of a band-stop ladder. `BandstopLcBranch` is assignable to this type.
 */
export interface FiniteQLcBranch {
  /** `series`: in the signal path. `shunt`: to ground. */
  placement: LcFirstElement;
  resonator: 'inductor' | 'capacitor' | 'parallel' | 'series';
  inductanceH?: number;
  capacitanceF?: number;
}

/**
 * Low-pass LC ladder of a normalised prototype g_1 .. g_n (equal terminations, 1 ohm, 1 rad/s) scaled to the cut-off
 * `cutoffHz` and the termination `impedanceOhm` (Robertson eqs 1 and 2). Series elements are inductors, shunt elements
 * capacitors; `firstElement` is the first one from the source (default `series`).
 */
export function lowpassLcLadder(p: {
  prototype: readonly number[];
  cutoffHz: number;
  impedanceOhm: number;
  firstElement?: LcFirstElement;
}): FiniteQLcBranch[] {
  requirePositive('cutoffHz', p.cutoffHz, 'Hz');
  requirePositive('impedanceOhm', p.impedanceOhm, 'ohm');
  if (p.prototype.length < 1) throw new RftkDomainError('prototype must hold at least one element');
  const first = p.firstElement ?? 'series';
  if (first !== 'series' && first !== 'shunt') throw new RftkDomainError(`firstElement = ${String(first)} must be 'series' or 'shunt'`);
  const wc = 2 * Math.PI * p.cutoffHz;
  return p.prototype.map((g, i) => {
    requirePositive(`prototype[${i}]`, g, '');
    const placement: LcFirstElement = (i % 2 === 0) === (first === 'series') ? 'series' : 'shunt';
    return placement === 'series'
      ? { placement, resonator: 'inductor', inductanceH: (g * p.impedanceOhm) / wc }
      : { placement, resonator: 'capacitor', capacitanceF: g / (wc * p.impedanceOhm) };
  });
}

/** Butterworth low-pass LC ladder of the given order at cut-off `cutoffHz` (the -3.0103 dB point of the lossless filter). */
export function butterworthLowpassLc(p: {
  order: number;
  cutoffHz: number;
  impedanceOhm: number;
  firstElement?: LcFirstElement;
}): FiniteQLcBranch[] {
  return lowpassLcLadder({ ...p, prototype: butterworthPrototypeElements(p.order) });
}

/**
 * Power transmission |S21|^2 (load power over available source power) of an LC ladder with finite component Q between
 * equal terminations. Every inductor has the series resistance w0 L / inductorQ and every capacitor the parallel
 * conductance w0 C / capacitorQ, with w0 = 2 pi referenceHz, constant over frequency. `capacitorQ` defaults to Infinity
 * (ideal capacitors, as in Robertson's example). A branch that is an exact short or open at `frequencyHz` (only possible
 * without loss) gives 0.
 */
export function lossyLcPowerTransmission(p: {
  branches: readonly FiniteQLcBranch[];
  impedanceOhm: number;
  frequencyHz: number;
  referenceHz: number;
  inductorQ: number;
  capacitorQ?: number;
}): number {
  requirePositive('impedanceOhm', p.impedanceOhm, 'ohm');
  requirePositive('frequencyHz', p.frequencyHz, 'Hz');
  requirePositive('referenceHz', p.referenceHz, 'Hz');
  requireQ('inductorQ', p.inductorQ);
  const qc = p.capacitorQ ?? Infinity;
  requireQ('capacitorQ', qc);
  const w = 2 * Math.PI * p.frequencyHz;
  const w0 = 2 * Math.PI * p.referenceHz;
  type C = [number, number];
  const mul = (x: C, y: C): C => [x[0] * y[0] - x[1] * y[1], x[0] * y[1] + x[1] * y[0]];
  const add = (x: C, y: C): C => [x[0] + y[0], x[1] + y[1]];
  const inv = (x: C): C => {
    const d = x[0] * x[0] + x[1] * x[1];
    return [x[0] / d, -x[1] / d];
  };
  const isZero = (x: C) => x[0] === 0 && x[1] === 0;
  const inductorImpedance = (l: number): C => [(w0 * l) / p.inductorQ, w * l];
  const capacitorAdmittance = (c: number): C => [(w0 * c) / qc, w * c];
  let a: C = [1, 0];
  let b: C = [0, 0];
  let c: C = [0, 0];
  let d: C = [1, 0];
  for (const [i, br] of p.branches.entries()) {
    const l = br.inductanceH;
    const cap = br.capacitanceF;
    const needL = br.resonator !== 'capacitor';
    const needC = br.resonator !== 'inductor';
    if (needL) requirePositive(`branches[${i}].inductanceH`, l ?? Number.NaN, 'H');
    if (needC) requirePositive(`branches[${i}].capacitanceF`, cap ?? Number.NaN, 'F');
    // Branch impedance z of the element or resonator; zero or infinite values are handled below.
    let z: C | null; // null = open (infinite impedance)
    if (br.resonator === 'inductor') z = inductorImpedance(l as number);
    else if (br.resonator === 'series') {
      const yc = capacitorAdmittance(cap as number);
      z = add(inductorImpedance(l as number), inv(yc));
    } else {
      const yc: C =
        br.resonator === 'capacitor'
          ? capacitorAdmittance(cap as number)
          : add(capacitorAdmittance(cap as number), inv(inductorImpedance(l as number)));
      z = isZero(yc) ? null : inv(yc);
    }
    if (br.placement === 'series') {
      if (z === null) return 0;
      b = add(mul(a, z), b);
      d = add(mul(c, z), d);
    } else {
      if (z === null) continue; // an open shunt branch passes the signal unchanged
      if (isZero(z)) return 0;
      const y = inv(z);
      a = add(a, mul(b, y));
      c = add(c, mul(d, y));
    }
  }
  const z0 = p.impedanceOhm;
  const sum: C = add(add(a, [b[0] / z0, b[1] / z0]), add([c[0] * z0, c[1] * z0], d));
  const t = inv(sum);
  return 4 * (t[0] * t[0] + t[1] * t[1]);
}
