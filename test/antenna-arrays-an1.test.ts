import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Matrix batch AN1: array factor of arbitrary elements, uniform rectangular array, dipole array by pattern multiplication.
 * Expected values come from validation/reference/antenna-arrays-an1.py (mpmath sum of exp(-j k r_i) over the exact distances
 * of Staelin 6.013 eq. 10.4.5, scipy radiation integral for the element factor). Nothing is taken from rftk.
 */
type El = [number, number, number, number, number];
interface Ref {
  general: { elements: El[]; theta: number; phi: number; re: number; im: number }[];
  rect: { nx: number; ny: number; dx: number; dy: number; ax: number; ay: number; theta: number; phi: number; p: number }[];
  dipole: { L: number; elements: El[]; theta: number; phi: number; p: number }[];
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/antenna-arrays-an1-reference.json', import.meta.url), 'utf8')) as Ref;
const toEls = (e: El[]): rf.ArrayElement[] =>
  e.map(([x, y, z, a, ph]) => ({ xWavelengths: x, yWavelengths: y, zWavelengths: z, amplitude: a, phaseRad: ph }));

describe('antenna arrays batch AN1', () => {
  it('arrayFactor equals the exact-distance sum of Staelin eq. 10.4.5 for arbitrary positions and excitations', () => {
    for (const c of ref.general) {
      const f = rf.arrayFactor({ elements: toEls(c.elements), thetaDeg: c.theta, phiDeg: c.phi });
      expect(Math.abs(f.re - c.re), JSON.stringify(c)).toBeLessThan(1e-9);
      expect(Math.abs(f.im - c.im), JSON.stringify(c)).toBeLessThan(1e-9);
    }
  });

  it('rectangularArrayPowerPattern equals the exact-distance double sum over the rectangular grid', () => {
    for (const c of ref.rect) {
      const p = rf.rectangularArrayPowerPattern({
        countX: c.nx,
        countY: c.ny,
        spacingXWavelengths: c.dx,
        spacingYWavelengths: c.dy,
        phaseStepXRad: c.ax,
        phaseStepYRad: c.ay,
        thetaDeg: c.theta,
        phiDeg: c.phi,
      });
      expect(Math.abs(p - c.p), JSON.stringify(c)).toBeLessThan(1e-9);
    }
  });

  it('rectangularArrayPowerPattern is 1 at the broadside main lobe', () => {
    const base = { countX: 4, countY: 5, spacingXWavelengths: 0.5, spacingYWavelengths: 0.5, phaseStepXRad: 0, phaseStepYRad: 0 };
    expect(rf.rectangularArrayPowerPattern({ ...base, thetaDeg: 0, phiDeg: 0 })).toBe(1);
  });

  it('dipoleArrayPowerPattern equals the element radiation integral times the exact-distance array sum (Yagi-like currents)', () => {
    for (const c of ref.dipole) {
      const p = rf.dipoleArrayPowerPattern({
        elements: toEls(c.elements),
        dipoleLengthWavelengths: c.L,
        thetaDeg: c.theta,
        phiDeg: c.phi,
      });
      expect(Math.abs(p - c.p), JSON.stringify(c)).toBeLessThan(1e-9 * Math.max(1, c.p));
    }
  });

  it('rejects empty element lists and non-integer counts', () => {
    expect(() => rf.arrayFactor({ elements: [], thetaDeg: 0, phiDeg: 0 })).toThrow();
    expect(() =>
      rf.rectangularArrayPowerPattern({
        countX: 2.5,
        countY: 2,
        spacingXWavelengths: 0.5,
        spacingYWavelengths: 0.5,
        phaseStepXRad: 0,
        phaseStepYRad: 0,
        thetaDeg: 1,
        phiDeg: 1,
      }),
    ).toThrow();
  });
});
