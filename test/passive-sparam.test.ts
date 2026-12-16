import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { directionalCouplerSMatrix, hybrid180SMatrix, quadratureHybridSMatrix } from '../src';

type Pair = [number, number];
interface Ref {
  coupler: Array<{ c: number; s: Pair[][] }>;
  hybrid90: Pair[][];
  hybrid180: Pair[][];
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/passive-sparam-reference.json', import.meta.url), 'utf8')) as Ref;

type M = Array<Array<{ re: number; im: number }>>;
const expectMatrix = (s: M, want: Pair[][], tol: number): void => {
  for (let i = 0; i < 4; i++)
    for (let k = 0; k < 4; k++) {
      expect(Math.abs(s[i][k].re - want[i][k][0])).toBeLessThanOrEqual(tol);
      expect(Math.abs(s[i][k].im - want[i][k][1])).toBeLessThanOrEqual(tol);
    }
};
// Unitarity and reciprocity written out here (S^H S = I, S = S^T), not taken from the implementation.
const expectLosslessReciprocalMatched = (s: M): void => {
  for (let i = 0; i < 4; i++) {
    expect(s[i][i].re).toBe(0);
    expect(s[i][i].im).toBe(0);
    for (let k = 0; k < 4; k++) {
      expect(s[i][k].re).toBe(s[k][i].re);
      expect(s[i][k].im).toBe(s[k][i].im);
      let re = 0;
      let im = 0;
      for (let r = 0; r < 4; r++) {
        // (S^H S)[i][k] = sum_r conj(S[r][i]) S[r][k]
        re += s[r][i].re * s[r][k].re + s[r][i].im * s[r][k].im;
        im += s[r][i].re * s[r][k].im - s[r][i].im * s[r][k].re;
      }
      expect(Math.abs(re - (i === k ? 1 : 0))).toBeLessThan(1e-14);
      expect(Math.abs(im)).toBeLessThan(1e-14);
    }
  }
};

describe('ideal passive four-port S matrices (J. Stiles, Univ. of Kansas, section 3G pp. 13, 23, 25)', () => {
  it('quadrature hybrid equals the printed p. 23 matrix, entry by entry (1/sqrt2 and j/sqrt2)', () => {
    const r = 1 / Math.sqrt(2);
    const printed: Pair[][] = [
      [
        [0, 0],
        [r, 0],
        [0, r],
        [0, 0],
      ],
      [
        [r, 0],
        [0, 0],
        [0, 0],
        [0, r],
      ],
      [
        [0, r],
        [0, 0],
        [0, 0],
        [r, 0],
      ],
      [
        [0, 0],
        [0, r],
        [r, 0],
        [0, 0],
      ],
    ];
    expectMatrix(quadratureHybridSMatrix(), printed, 2.5e-16);
    expectMatrix(quadratureHybridSMatrix(), ref.hybrid90, 2.5e-16);
  });
  it('180 degree hybrid equals the printed p. 25 matrix including the two minus signs', () => {
    const r = 1 / Math.sqrt(2);
    const printed: Pair[][] = [
      [
        [0, 0],
        [r, 0],
        [r, 0],
        [0, 0],
      ],
      [
        [r, 0],
        [0, 0],
        [0, 0],
        [-r, 0],
      ],
      [
        [r, 0],
        [0, 0],
        [0, 0],
        [r, 0],
      ],
      [
        [0, 0],
        [-r, 0],
        [r, 0],
        [0, 0],
      ],
    ];
    expectMatrix(hybrid180SMatrix(), printed, 2.5e-16);
    expectMatrix(hybrid180SMatrix(), ref.hybrid180, 2.5e-16);
  });
  it('directional coupler equals the p. 13 form sqrt(1-c^2), jc for the NumPy reference couplings', () => {
    for (const k of ref.coupler) expectMatrix(directionalCouplerSMatrix({ couplingCoefficient: k.c }), k.s, 2.5e-16);
  });
  it('are matched, reciprocal and unitary (the properties the source states)', () => {
    expectLosslessReciprocalMatched(quadratureHybridSMatrix());
    expectLosslessReciprocalMatched(hybrid180SMatrix());
    for (const c of [0, 0.1, 0.25, 0.5, Math.SQRT1_2])
      expectLosslessReciprocalMatched(directionalCouplerSMatrix({ couplingCoefficient: c }));
  });
  it('port 1 of the directional coupler: through sqrt(1-c^2) at 2, +jc at 3, isolation at 4', () => {
    const s = directionalCouplerSMatrix({ couplingCoefficient: 0.1 });
    expect(s[1][0].re).toBeCloseTo(Math.sqrt(0.99), 15);
    expect(s[2][0]).toEqual({ re: 0, im: 0.1 });
    expect(s[3][0]).toEqual({ re: 0, im: 0 });
  });
  it('rejects a coupling coefficient outside 0 to 1/sqrt(2) and non-finite input', () => {
    expect(() => directionalCouplerSMatrix({ couplingCoefficient: -0.01 })).toThrow(RangeError);
    expect(() => directionalCouplerSMatrix({ couplingCoefficient: 0.71 })).toThrow(RangeError);
    expect(() => directionalCouplerSMatrix({ couplingCoefficient: Number.NaN })).toThrow(RangeError);
  });
});
