import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  bandpassEdges,
  bandstopLcPowerTransmission,
  butterworthBandstopLc,
  butterworthPrototypeElements,
  lowpassToBandstopLc,
  RftkDomainError,
} from '../src';

interface RefCase {
  name: string;
  order: number;
  firstElement: 'series' | 'shunt';
  impedanceOhm: number;
  centreHz: number;
  bandwidthHz: number;
  prototype: string[];
  branches: { branch: string; inductanceH: string; capacitanceF: string }[];
  points: { f: string; power: string }[];
}
interface PrintedValue {
  position: number;
  branch: string;
  quantity: 'L' | 'C';
  printed: string;
  lastDigit: string;
  exact: string;
  roundedExact: string;
  passes: boolean;
}
const reference = JSON.parse(readFileSync(new URL('../validation/reference/lc-bandstop-reference.json', import.meta.url), 'utf8')) as {
  printed: PrintedValue[];
  cases: RefCase[];
};

// Tolerance against the 40-digit mpmath script: relative 1e-10 (a handful of double operations, a few 1e-16, plus the
// sine and the cancellation of two nearly equal susceptances in the response, which loses at most about 1e-12).
const REL = 1e-10;
const rel = (got: number, want: number) => Math.abs(got - want) / Math.abs(want);

describe('Band-stop LC ladder, Chatterjee section 8.4.1 [analytical]', () => {
  it('reproduces the eight element values of Example 8.6 (printed p. 294) within half a printed digit from full-precision prototype values', () => {
    // Example 8.6: n = 4 Butterworth, 50 ohm, f0 = 900 MHz, BW = 5 MHz, series element first. Printed values in SI:
    // pH, pF, nH, fF, pH, pF, uH, fF as written in the schematic.
    const printed = [37.6e-12, 832e-12, 861e-9, 36.3e-15, 90.8e-12, 345e-12, 2.08e-6, 15e-15];
    const halfDigit = [0.05e-12, 0.5e-12, 0.5e-9, 0.05e-15, 0.05e-12, 0.5e-12, 0.005e-6, 0.5e-15];
    const br = butterworthBandstopLc({ order: 4, centreHz: 900e6, bandwidthHz: 5e6, impedanceOhm: 50 });
    const got = br.flatMap((b) => [b.inductanceH, b.capacitanceF]);
    expect(got).toHaveLength(8);
    got.forEach((v, i) => {
      expect(Math.abs(v - printed[i]!)).toBeLessThanOrEqual(halfDigit[i]!);
    });
    expect(br.map((b) => b.placement)).toEqual(['series', 'shunt', 'series', 'shunt']);
    expect(br.map((b) => b.resonator)).toEqual(['parallel', 'series', 'parallel', 'series']);
  });

  it('the independent script finds every printed Example 8.6 value equal to the exact value rounded to its printed digits (no print errors)', () => {
    expect(reference.printed).toHaveLength(8);
    for (const p of reference.printed) {
      expect(p.passes, `${p.position} ${p.branch} ${p.quantity}`).toBe(true);
      expect(Number(p.roundedExact)).toBeCloseTo(Number(p.printed), 25);
    }
  });

  it('butterworthPrototypeElements reproduces the 5th and 6th order values printed in section 8.1.1 (pp. 283-284) within half a printed digit', () => {
    // Fig. 8.5(c) structure, first element a series inductor: 0.618, 1.618, 2, 1.618, 0.618 and 0.5176, 1.4142, 1.9319, 1.9319, 1.4142, 0.5176.
    const n5 = ['0.618', '1.618', '2', '1.618', '0.618'].map(Number);
    const n6 = ['0.5176', '1.4142', '1.9319', '1.9319', '1.4142', '0.5176'].map(Number);
    for (const [order, want, half] of [
      [5, n5, 0.0005],
      [6, n6, 0.00005],
    ] as const) {
      const got = butterworthPrototypeElements(order);
      for (let i = 0; i < want.length; i++) expect(Math.abs(got[i]! - want[i]!)).toBeLessThanOrEqual(half);
    }
  });

  it('matches the 40-digit mpmath prototype values and element values in every case, both first-element orders, orders 1 to 6', () => {
    for (const c of reference.cases) {
      const g = butterworthPrototypeElements(c.order);
      for (let i = 0; i < g.length; i++) expect(rel(g[i]!, Number(c.prototype[i]))).toBeLessThan(REL);
      const br = butterworthBandstopLc({
        order: c.order,
        centreHz: c.centreHz,
        bandwidthHz: c.bandwidthHz,
        impedanceOhm: c.impedanceOhm,
        firstElement: c.firstElement,
      });
      expect(br).toHaveLength(c.branches.length);
      br.forEach((b, i) => {
        const want = c.branches[i]!;
        expect(b.placement).toBe(want.branch);
        expect(b.position).toBe(i + 1);
        expect(rel(b.inductanceH, Number(want.inductanceH)), `${c.name} L${i + 1}`).toBeLessThan(REL);
        expect(rel(b.capacitanceF, Number(want.capacitanceF)), `${c.name} C${i + 1}`).toBeLessThan(REL);
      });
    }
  });

  it('the ABCD response equals the independent 40-digit ladder response at the band edges, in band, in the stop band and at the extremes', () => {
    for (const c of reference.cases) {
      const branches = butterworthBandstopLc({ ...c, order: c.order });
      for (const pt of c.points) {
        const got = bandstopLcPowerTransmission({ branches, impedanceOhm: c.impedanceOhm, frequencyHz: Number(pt.f) });
        const want = Number(pt.power);
        // Relative where the response is not vanishing, absolute 1e-10 below that (deep in the stop band).
        expect(Math.abs(got - want), `${c.name} f=${pt.f}`).toBeLessThanOrEqual(REL * Math.max(want, 1));
      }
    }
  });

  it('is -3.0103 dB (power 1/2) at the two band edges, derived 1 / (1 + Omega^2n), and has a transmission zero at the centre', () => {
    const p = { centreHz: 900e6, bandwidthHz: 5e6, impedanceOhm: 50 };
    const branches = butterworthBandstopLc({ ...p, order: 4 });
    const { lowerHz, upperHz } = bandpassEdges(p);
    for (const f of [lowerHz, upperHz]) {
      expect(Math.abs(bandstopLcPowerTransmission({ branches, impedanceOhm: 50, frequencyHz: f }) - 0.5)).toBeLessThan(1e-10);
    }
    expect(bandstopLcPowerTransmission({ branches, impedanceOhm: 50, frequencyHz: 900e6 })).toBeLessThan(1e-20);
    expect(Math.abs(bandstopLcPowerTransmission({ branches, impedanceOhm: 50, frequencyHz: 1e6 }) - 1)).toBeLessThan(1e-12);
  });

  it('a first-order band-stop (Example 8.5 topology) is one parallel LC of 1 / (L BW) and BW L / w0^2 scaled by Z0', () => {
    // Example 8.5 as printed (p. 293): prototype L = 0.1 H into 0.1 ohm, i.e. g = 1 after scaling; w0 = 2 pi 150, BW = 2 pi.
    // The printed 707 nH is 2 pi 0.1 / (2 pi 150)^2 and 1.59 F is 1 / (0.1 2 pi).
    const [b] = lowpassToBandstopLc({ prototype: [1], centreHz: 150, bandwidthHz: 1, impedanceOhm: 0.1 });
    expect(Math.abs(b!.inductanceH - 707e-9)).toBeLessThan(0.5e-9);
    expect(Math.abs(b!.capacitanceF - 1.59)).toBeLessThan(0.005);
  });

  it('rejects invalid inputs by throwing', () => {
    const p = { centreHz: 1e9, bandwidthHz: 1e7, impedanceOhm: 50 };
    expect(() => butterworthBandstopLc({ ...p, order: 0 })).toThrow(RftkDomainError);
    expect(() => butterworthBandstopLc({ ...p, order: 2.5 })).toThrow(RftkDomainError);
    expect(() => butterworthBandstopLc({ ...p, centreHz: 0, order: 2 })).toThrow(RftkDomainError);
    expect(() => butterworthBandstopLc({ ...p, bandwidthHz: -1, order: 2 })).toThrow(RftkDomainError);
    expect(() => butterworthBandstopLc({ ...p, impedanceOhm: 0, order: 2 })).toThrow(RftkDomainError);
    expect(() => lowpassToBandstopLc({ ...p, prototype: [] })).toThrow(RftkDomainError);
    expect(() => lowpassToBandstopLc({ ...p, prototype: [1, -1] })).toThrow(RftkDomainError);
    expect(() => bandstopLcPowerTransmission({ branches: [], impedanceOhm: 50, frequencyHz: 0 })).toThrow(RftkDomainError);
  });
});
