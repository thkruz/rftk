import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  emitterRangeM,
  emitterRangeRateMPerS,
  fdoaHz,
  type KinematicState,
  RftkDomainError,
  rangeDifferenceM,
  rangeRateDifferenceMPerS,
  SPEED_OF_LIGHT_M_PER_S,
  tdoaS,
} from '../src/index';

type V = [number, number, number];
type Case = {
  pe: V;
  ve: V;
  r1: V;
  v1: V;
  r2: V;
  v2: V;
  f0: number;
  rangeDifferenceM: string;
  tdoaS: string;
  rangeRate1: string;
  rangeRate2: string;
  rangeRateDifference: string;
  fdoaHz: string;
};
const ref = JSON.parse(readFileSync(new URL('../validation/reference/tdoa-fdoa-reference.json', import.meta.url), 'utf8')) as {
  cases: Case[];
};
const st = (p: V, v: V): KinematicState => ({ positionM: p, velocityMPerS: v });

describe('TDOA / FDOA straight-line forward model', () => {
  it('range difference and TDOA match 40-digit evaluation (30 LEO and airborne geometries)', () => {
    for (const [i, c] of ref.cases.entries()) {
      expect(Math.abs(rangeDifferenceM(c.pe, c.r1, c.r2) - Number(c.rangeDifferenceM)), `case ${i}`).toBeLessThan(2e-9);
      expect(Math.abs(tdoaS(c.pe, c.r1, c.r2) - Number(c.tdoaS)), `tdoa ${i}`).toBeLessThan(1e-17);
    }
  });
  it('analytic range rate matches the 40-digit numerical derivative of the range, and so do the difference and FDOA', () => {
    for (const [i, c] of ref.cases.entries()) {
      const e = st(c.pe, c.ve);
      expect(Math.abs(emitterRangeRateMPerS(e, st(c.r1, c.v1)) - Number(c.rangeRate1)), `rr1 ${i}`).toBeLessThan(1e-11);
      expect(Math.abs(emitterRangeRateMPerS(e, st(c.r2, c.v2)) - Number(c.rangeRate2)), `rr2 ${i}`).toBeLessThan(1e-11);
      expect(
        Math.abs(rangeRateDifferenceMPerS(e, st(c.r1, c.v1), st(c.r2, c.v2)) - Number(c.rangeRateDifference)),
        `rrd ${i}`,
      ).toBeLessThan(2e-9);
      expect(Math.abs(fdoaHz(c.f0, e, st(c.r1, c.v1), st(c.r2, c.v2)) - Number(c.fdoaHz)), `fdoa ${i}`).toBeLessThan(1e-9);
    }
  });
  it('points on a hyperboloid of two sheets with foci at the receivers have |R1 - R2| = 2a exactly (TP 8347 hyperbola of constant time difference)', () => {
    const a = 3e5;
    const cc = 5e5;
    const b = Math.sqrt(cc * cc - a * a);
    for (const u of [0.1, 0.4, 0.9, 1.4, 2.0]) {
      for (const phi of [0, 0.7, 2.1, 4.0]) {
        const rho = b * Math.sinh(u);
        const p: V = [a * Math.cosh(u), rho * Math.cos(phi), rho * Math.sin(phi)];
        expect(Math.abs(rangeDifferenceM(p, [-cc, 0, 0], [cc, 0, 0]) - 2 * a), `u=${u} phi=${phi}`).toBeLessThan(1e-8);
        expect(Math.abs(tdoaS(p, [-cc, 0, 0], [cc, 0, 0]) - (2 * a) / SPEED_OF_LIGHT_M_PER_S)).toBeLessThan(1e-16);
      }
    }
  });
  it('closed-form positions: on the baseline extension R1 - R2 equals the baseline, on the bisector plane it is exactly zero', () => {
    expect(rangeDifferenceM([9e5, 0, 0], [0, 0, 0], [4e5, 0, 0])).toBeCloseTo(4e5, 8);
    expect(rangeDifferenceM([-9e5, 0, 0], [0, 0, 0], [4e5, 0, 0])).toBeCloseTo(-4e5, 8);
    expect(rangeDifferenceM([0, 7e5, -3e5], [-2e5, 0, 0], [2e5, 0, 0])).toBe(0);
    expect(emitterRangeM([3, 4, 12], [0, 0, 0])).toBe(13);
  });
  it('closed-form velocities: approach gives -v, a tangential velocity gives 0, a common velocity cancels, swapping receivers flips the sign', () => {
    const e = st([0, 0, 0], [0, 0, 0]);
    expect(emitterRangeRateMPerS(e, st([1e6, 0, 0], [-7000, 0, 0]))).toBeCloseTo(-7000, 9);
    expect(emitterRangeRateMPerS(e, st([1e6, 0, 0], [0, 7000, 0]))).toBe(0);
    const r1 = st([1e6, 2e5, 0], [-6000, 500, 100]);
    const r2 = st([-8e5, 4e5, 3e5], [2000, -4000, 900]);
    const f = 1.2e9;
    const shift = (s: KinematicState, w: V): KinematicState => ({
      positionM: s.positionM,
      velocityMPerS: [s.velocityMPerS[0] + w[0], s.velocityMPerS[1] + w[1], s.velocityMPerS[2] + w[2]],
    });
    const w: V = [120, -80, 40];
    expect(Math.abs(rangeRateDifferenceMPerS(shift(e, w), shift(r1, w), shift(r2, w)) - rangeRateDifferenceMPerS(e, r1, r2))).toBeLessThan(
      1e-9,
    );
    expect(fdoaHz(f, e, r2, r1)).toBeCloseTo(-fdoaHz(f, e, r1, r2), 6);
    expect(tdoaS(e.positionM, r2.positionM, r1.positionM)).toBe(-tdoaS(e.positionM, r1.positionM, r2.positionM));
  });
  it('hand value: receiver 1 closing and receiver 2 opening at 7 km/s on a 1 GHz carrier give FDOA = 2 x 7000 x 1e9 / c', () => {
    const e = st([0, 0, 0], [0, 0, 0]);
    const got = fdoaHz(1e9, e, st([1e6, 0, 0], [-7000, 0, 0]), st([-1e6, 0, 0], [-7000, 0, 0]));
    // receiver 2 at -x moving -x (away from the emitter at the origin): dR2/dt = +7000
    expect(Math.abs(got - (2 * 7000 * 1e9) / SPEED_OF_LIGHT_M_PER_S)).toBeLessThan(1e-9);
  });
  it('rejects coincident positions, non-finite components and a non-positive carrier', () => {
    const e = st([0, 0, 0], [0, 0, 0]);
    expect(() => emitterRangeM([1, 1, 1], [1, 1, 1])).toThrow(RftkDomainError);
    expect(() => emitterRangeRateMPerS(e, e)).toThrow(RftkDomainError);
    expect(() => rangeDifferenceM([Number.NaN, 0, 0], [1, 0, 0], [2, 0, 0])).toThrow(RftkDomainError);
    expect(() => fdoaHz(0, e, st([1, 0, 0], [0, 0, 0]), st([2, 0, 0], [0, 0, 0]))).toThrow(RftkDomainError);
  });
});
