/**
 * Scattering matrices of ideal lossless matched four-port couplers, as printed in J. Stiles, The University of Kansas,
 * EECS 622 lecture notes, section 3G (The Directional Coupler p. 13, The 90 Degree Hybrid Coupler p. 23, The 180 Degree
 * Hybrid Coupler p. 25). Port order, phase convention and reference planes are the source's: a matrix is returned as
 * `S[row][col]` with row = output port and column = driven port, both 0-based for ports 1 to 4, entries as
 * `{ re, im }` voltage-wave coefficients.
 *
 * Only what those pages print is implemented: ideal (lossless, matched, reciprocal) devices with no frequency
 * dependence. Insertion loss, mismatch and bandwidth limits of a real part are the caller's.
 */
import type { Complex } from '../core/transmission-line';
import { RftkDomainError, requireFinite } from '../core/validate';

export type SMatrix4 = Complex[][];

const Z: Complex = { re: 0, im: 0 };
const real = (re: number): Complex => ({ re, im: 0 });
const imag = (im: number): Complex => ({ re: 0, im });

/**
 * Ideal directional coupler S matrix (Stiles p. 13): S = [[0, a, jb, 0], [a, 0, 0, jb], [jb, 0, 0, a], [0, jb, a, 0]]
 * with b = c and a = sqrt(1 - c^2). `couplingCoefficient` c is the voltage-wave coupling magnitude |S31|; port 1 drives
 * the through port 2 (amplitude a), the coupled port 3 (jc) and the isolated port 4 (0). The source restricts a directional
 * coupler to 0 <= c <= 1/sqrt(2); other values throw.
 */
export function directionalCouplerSMatrix(params: { couplingCoefficient: number }): SMatrix4 {
  const c = params.couplingCoefficient;
  requireFinite('couplingCoefficient', c);
  if (c < 0 || c > Math.SQRT1_2) throw new RftkDomainError(`couplingCoefficient = ${c} must lie in [0, 1/sqrt(2)]`);
  const a = Math.sqrt(1 - c * c);
  return [
    [Z, real(a), imag(c), Z],
    [real(a), Z, Z, imag(c)],
    [imag(c), Z, Z, real(a)],
    [Z, imag(c), real(a), Z],
  ];
}

/** 90 degree (quadrature) hybrid S matrix, Stiles p. 23: the coupler form with a = b = 1/sqrt(2). */
export function quadratureHybridSMatrix(): SMatrix4 {
  const r = Math.SQRT1_2;
  return [
    [Z, real(r), imag(r), Z],
    [real(r), Z, Z, imag(r)],
    [imag(r), Z, Z, real(r)],
    [Z, imag(r), real(r), Z],
  ];
}

/**
 * 180 degree (rat-race) hybrid S matrix, Stiles p. 25: [[0, a, b, 0], [a, 0, 0, -b], [b, 0, 0, a], [0, -b, a, 0]] with
 * a = b = 1/sqrt(2). Port 1 drives ports 2 and 3 in phase; port 4 drives them with opposite signs.
 */
export function hybrid180SMatrix(): SMatrix4 {
  const r = Math.SQRT1_2;
  return [
    [Z, real(r), real(r), Z],
    [real(r), Z, Z, real(-r)],
    [real(r), Z, Z, real(r)],
    [Z, real(-r), real(r), Z],
  ];
}
