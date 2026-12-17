/**
 * Low-pass to band-stop transformation of a doubly terminated LC ladder, and its ABCD response.
 *
 * Published equation (kept apart from the derived and the policy parts below). Chatterjee, Electrical Circuit Analysis
 * and Network Theory (AICTE, 2022), section 8.4.1, printed pp. 292-293: the band-stop mapping
 * Omega = BW w / (w^2 - w0^2), S = BW s / (s^2 + w0^2), and the recipe that follows from it:
 *   1. an inductor L becomes a capacitor 1 / (L BW) in parallel with an inductor BW L / w0^2;
 *   2. a capacitor C becomes an inductor 1 / (C BW) in series with a capacitor BW C / w0^2;
 *   3. impedance scaling: inductors times Z0, capacitors divided by Z0.
 * Example 8.6 (printed p. 294) prints the eight element values of a fourth-order Butterworth band-stop.
 *
 * Here w0 = 2 pi centreHz is the geometric centre of the two band edges (Omega = +/-1 at f = (+/-B + sqrt(B^2 + 4 f0^2)) / 2,
 * the convention of {@link bandpassEdges}) and BW = 2 pi bandwidthHz their separation.
 *
 * Derived, not printed: with equal terminations the ABCD chain gives |S21|^2 = |2 / (A + B/Z0 + C Z0 + D)|^2, which for the
 * Butterworth prototype is 1 / (1 + Omega^(2n)): 0 dB in the pass bands, 3.0103 dB at the two edges, a transmission zero
 * at the centre.
 *
 * Implementation policy (parameters of the call, not constants of the transform): which element of the prototype comes
 * first (`firstElement`, series by default as in Example 8.6) and the equal termination impedance.
 * The Butterworth prototype values are the full-precision g_k = 2 sin((2k - 1) pi / (2 n)), not a rounded table.
 */

import { RftkDomainError, requireFinite, requirePositive } from '../core/validate';

function requireOrder(order: number): void {
  requireFinite('order', order);
  if (!Number.isInteger(order) || order < 1) {
    throw new RftkDomainError(`order = ${order} must be an integer >= 1`);
  }
}

/** Which prototype element is the first one from the source: a series inductor or a shunt capacitor. */
export type LcFirstElement = 'series' | 'shunt';

/**
 * Normalised element values g_1 .. g_n of the Butterworth low-pass prototype with equal terminations (1 ohm, 1 rad/s):
 * g_k = 2 sin((2k - 1) pi / (2 n)). Series elements are inductors in henry, shunt elements capacitors in farad.
 */
export function butterworthPrototypeElements(order: number): number[] {
  requireOrder(order);
  const g: number[] = [];
  for (let k = 1; k <= order; k++) g.push(2 * Math.sin(((2 * k - 1) * Math.PI) / (2 * order)));
  return g;
}

/** One branch of a band-stop LC ladder. */
export interface BandstopLcBranch {
  /** 1-based position in the ladder, from the source. */
  position: number;
  /** `series`: in the signal path, a parallel LC (a series inductor of the prototype). `shunt`: to ground, a series LC. */
  placement: LcFirstElement;
  /** Resonator topology of the branch. */
  resonator: 'parallel' | 'series';
  /** Inductance of the branch, H. */
  inductanceH: number;
  /** Capacitance of the branch, F. */
  capacitanceF: number;
}

export interface BandstopLcParams {
  /** Geometric centre of the stop band, Hz (the transmission zero). */
  centreHz: number;
  /** Separation of the two -3.0103 dB edges, Hz (> 0). */
  bandwidthHz: number;
  /** Equal source and load impedance, ohm (> 0). */
  impedanceOhm: number;
  /** Prototype element that comes first, from the source. Default `series`. */
  firstElement?: LcFirstElement;
}

function requireBandstop(p: BandstopLcParams): void {
  requirePositive('centreHz', p.centreHz, 'Hz');
  requirePositive('bandwidthHz', p.bandwidthHz, 'Hz');
  requirePositive('impedanceOhm', p.impedanceOhm, 'ohm');
}

/**
 * Band-stop LC ladder from a normalised low-pass prototype by the section 8.4.1 recipe. `prototype` holds g_1 .. g_n
 * (> 0), alternating series inductor and shunt capacitor, starting with `firstElement`.
 */
export function lowpassToBandstopLc(p: BandstopLcParams & { prototype: readonly number[] }): BandstopLcBranch[] {
  requireBandstop(p);
  if (p.prototype.length < 1) throw new RftkDomainError('prototype must hold at least one element');
  const first = p.firstElement ?? 'series';
  if (first !== 'series' && first !== 'shunt') throw new RftkDomainError(`firstElement = ${String(first)} must be 'series' or 'shunt'`);
  const w0 = 2 * Math.PI * p.centreHz;
  const bw = 2 * Math.PI * p.bandwidthHz;
  const z0 = p.impedanceOhm;
  return p.prototype.map((g, i) => {
    requirePositive(`prototype[${i}]`, g, '');
    const placement: LcFirstElement = (i % 2 === 0) === (first === 'series') ? 'series' : 'shunt';
    if (placement === 'series') {
      return { position: i + 1, placement, resonator: 'parallel', inductanceH: (z0 * bw * g) / (w0 * w0), capacitanceF: 1 / (z0 * g * bw) };
    }
    return { position: i + 1, placement, resonator: 'series', inductanceH: z0 / (bw * g), capacitanceF: (bw * g) / (z0 * w0 * w0) };
  });
}

/** Band-stop LC ladder of a Butterworth low-pass prototype of the given order ({@link butterworthPrototypeElements}). */
export function butterworthBandstopLc(p: BandstopLcParams & { order: number }): BandstopLcBranch[] {
  requireOrder(p.order);
  return lowpassToBandstopLc({ ...p, prototype: butterworthPrototypeElements(p.order) });
}

/**
 * Power transmission |S21|^2 (load power over available source power, 1 in the pass band) of a band-stop LC ladder
 * between equal terminations, from the ABCD chain at `frequencyHz`. Evaluated for any ladder from
 * {@link lowpassToBandstopLc}. At the exact resonance of a branch (an open series branch or a shorted shunt branch) the result is 0.
 */
export function bandstopLcPowerTransmission(p: {
  branches: readonly BandstopLcBranch[];
  impedanceOhm: number;
  frequencyHz: number;
}): number {
  requirePositive('impedanceOhm', p.impedanceOhm, 'ohm');
  requirePositive('frequencyHz', p.frequencyHz, 'Hz');
  const w = 2 * Math.PI * p.frequencyHz;
  // Complex ABCD matrix entries as [re, im].
  type C = [number, number];
  const mul = (x: C, y: C): C => [x[0] * y[0] - x[1] * y[1], x[0] * y[1] + x[1] * y[0]];
  const add = (x: C, y: C): C => [x[0] + y[0], x[1] + y[1]];
  const inv = (x: C): C => {
    const d = x[0] * x[0] + x[1] * x[1];
    return [x[0] / d, -x[1] / d];
  };
  let a: C = [1, 0];
  let b: C = [0, 0];
  let c: C = [0, 0];
  let d: C = [1, 0];
  for (const br of p.branches) {
    const wl = w * br.inductanceH;
    const wc = w * br.capacitanceF;
    if (br.resonator === 'parallel') {
      // Susceptance B = w C - 1 / (w L); impedance z = 1 / (j B). B = 0 is an open series branch: no transmission.
      const susceptance = wc - 1 / wl;
      if (susceptance === 0) return 0;
      const z: C = [0, -1 / susceptance];
      b = add(mul(a, z), b);
      d = add(mul(c, z), d);
    } else {
      // Reactance X = w L - 1 / (w C); admittance y = 1 / (j X). X = 0 is a short to ground: no transmission.
      const reactance = wl - 1 / wc;
      if (reactance === 0) return 0;
      const y: C = [0, -1 / reactance];
      a = add(a, mul(b, y));
      c = add(c, mul(d, y));
    }
  }
  const z0 = p.impedanceOhm;
  const sum: C = add(add(a, [b[0] / z0, b[1] / z0]), add([c[0] * z0, c[1] * z0], d));
  const t = inv(sum);
  return 4 * (t[0] * t[0] + t[1] * t[1]);
}
