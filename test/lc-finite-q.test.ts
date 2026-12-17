import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  butterworthBandstopLc,
  butterworthLowpassLc,
  butterworthPrototypeElements,
  capacitorShuntConductanceS,
  type FiniteQLcBranch,
  inductorSeriesResistanceOhm,
  lossyLcPowerTransmission,
  lowpassLcLadder,
  RftkDomainError,
} from '../src';

interface RefCase {
  name: string;
  topology: 'lowpass' | 'bandstop';
  order: number;
  firstElement: 'series' | 'shunt';
  impedanceOhm: number;
  cornerHz: number;
  bandwidthHz: number | null;
  referenceHz: number;
  inductorQ: number;
  capacitorQ: number | null;
  branches: {
    placement: 'series' | 'shunt';
    resonator: FiniteQLcBranch['resonator'];
    inductanceH: string | null;
    capacitanceF: string | null;
  }[];
  points: { f: string; power: string }[];
}
interface Printed {
  name: string;
  printed: string;
  lastDigit: string;
  exact: string;
  roundedExact: string;
  passes: boolean;
  ratioPrintedToExact: string;
}
const reference = JSON.parse(readFileSync(new URL('../validation/reference/lc-finite-q-reference.json', import.meta.url), 'utf8')) as {
  printed: Printed[];
  insertionLoss: { lossyDb: string; idealDb: string };
  helpers: { inductanceH: string; capacitanceF: string; q: string; referenceHz: string; resistanceOhm: string; conductanceS: string }[];
  cases: RefCase[];
};

// Tolerance against the 40-digit mpmath script: relative 1e-10 (as the existing filter tests: a handful of double
// operations, the sine, and the cancellation of nearly equal reactances in the band-stop resonators).
const REL = 1e-10;
const rel = (got: number, want: number) => Math.abs(got - want) / Math.abs(want);
const robertson = { order: 5, cutoffHz: 20e6, impedanceOhm: 50, firstElement: 'shunt' as const };

describe('Finite-Q LC ladder, Steer 5.2.2 and Robertson lossy LC filters [analytical]', () => {
  it('reproduces the printed component values of the Robertson fifth-order Butterworth example within half a printed digit, except the middle capacitor', () => {
    const br = butterworthLowpassLc(robertson);
    expect(br.map((b) => b.resonator)).toEqual(['capacitor', 'inductor', 'capacitor', 'inductor', 'capacitor']);
    const r = inductorSeriesResistanceOhm({ inductanceH: br[1]!.inductanceH!, q: 30, referenceHz: 20e6 });
    // printed: C1 = C5 = 98.4 pF, L2 = L4 = 644 nH, Rseries = 2.70 ohm; half of the last printed digit.
    expect(Math.abs(br[0]!.capacitanceF! - 98.4e-12)).toBeLessThanOrEqual(0.05e-12);
    expect(Math.abs(br[4]!.capacitanceF! - 98.4e-12)).toBeLessThanOrEqual(0.05e-12);
    expect(Math.abs(br[1]!.inductanceH! - 644e-9)).toBeLessThanOrEqual(0.5e-9);
    expect(Math.abs(br[3]!.inductanceH! - 644e-9)).toBeLessThanOrEqual(0.5e-9);
    expect(Math.abs(r - 2.7)).toBeLessThanOrEqual(0.005);
  });

  it('records the printed middle capacitor (31.8 pF) as a suspected publication error: the exact value is 318.3 pF, ten times the print', () => {
    const br = butterworthLowpassLc(robertson);
    const c3 = br[2]!.capacitanceF!;
    // 2 / (2 pi 20 MHz 50 ohm) = 318.3 pF; the print is 31.8 pF. Not within half a digit of the print, and the print is not used as expected value.
    expect(Math.abs(c3 - 31.8e-12)).toBeGreaterThan(0.05e-12);
    expect(c3 / 31.8e-12).toBeGreaterThan(10.0);
    expect(c3 / 31.8e-12).toBeLessThan(10.1);
    const p = reference.printed.find((x) => x.name === 'C3')!;
    expect(p.passes).toBe(false);
    expect(Number(p.exact)).toBeCloseTo(318.3098861837907e-12, 22);
    expect(rel(c3, Number(p.exact))).toBeLessThan(REL);
    // The other five printed values equal the exact value rounded to the printed digits.
    for (const q of reference.printed.filter((x) => x.name !== 'C3')) expect(q.passes, q.name).toBe(true);
  });

  it('gives the printed insertion loss at 20 MHz: about 3.8 dB lossy (QL = 30) and 3.01 dB ideal', () => {
    const branches = butterworthLowpassLc(robertson);
    const common = { branches, impedanceOhm: 50, frequencyHz: 20e6, referenceHz: 20e6 };
    const lossy = -10 * Math.log10(lossyLcPowerTransmission({ ...common, inductorQ: 30 }));
    const ideal = -10 * Math.log10(lossyLcPowerTransmission({ ...common, inductorQ: Infinity }));
    expect(Math.abs(lossy - 3.8)).toBeLessThanOrEqual(0.05); // "about 3.8 dB": half the printed digit
    expect(Math.abs(ideal - 3.01)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(lossy - Number(reference.insertionLoss.lossyDb))).toBeLessThan(1e-9);
    expect(Math.abs(ideal - Number(reference.insertionLoss.idealDb))).toBeLessThan(1e-9);
  });

  it('R = w0 L / Q and G = w0 C / Q match the 40-digit values', () => {
    for (const h of reference.helpers) {
      const r = inductorSeriesResistanceOhm({ inductanceH: Number(h.inductanceH), q: Number(h.q), referenceHz: Number(h.referenceHz) });
      const g = capacitorShuntConductanceS({ capacitanceF: Number(h.capacitanceF), q: Number(h.q), referenceHz: Number(h.referenceHz) });
      expect(rel(r, Number(h.resistanceOhm))).toBeLessThan(REL);
      expect(rel(g, Number(h.conductanceS))).toBeLessThan(REL);
    }
    // Q definitions of Steer 5.2.2 recovered: Q = w L / R
    const r = inductorSeriesResistanceOhm({ inductanceH: 1e-6, q: 50, referenceHz: 1e8 });
    expect(rel((2 * Math.PI * 1e8 * 1e-6) / r, 50)).toBeLessThan(1e-14);
  });

  it('builds the 40-digit element values and the response of every case: low-pass and band-stop, both first elements, inductor and capacitor loss, offset reference frequency', () => {
    for (const c of reference.cases) {
      const branches: FiniteQLcBranch[] =
        c.topology === 'lowpass'
          ? lowpassLcLadder({
              prototype: butterworthPrototypeElements(c.order),
              cutoffHz: c.cornerHz,
              impedanceOhm: c.impedanceOhm,
              firstElement: c.firstElement,
            })
          : butterworthBandstopLc({
              order: c.order,
              centreHz: c.cornerHz,
              bandwidthHz: c.bandwidthHz!,
              impedanceOhm: c.impedanceOhm,
              firstElement: c.firstElement,
            });
      expect(branches).toHaveLength(c.branches.length);
      branches.forEach((b, i) => {
        const want = c.branches[i]!;
        expect(b.placement).toBe(want.placement);
        expect(b.resonator).toBe(want.resonator);
        if (want.inductanceH !== null) expect(rel(b.inductanceH!, Number(want.inductanceH)), `${c.name} L${i + 1}`).toBeLessThan(REL);
        if (want.capacitanceF !== null) expect(rel(b.capacitanceF!, Number(want.capacitanceF)), `${c.name} C${i + 1}`).toBeLessThan(REL);
      });
      for (const pt of c.points) {
        const got = lossyLcPowerTransmission({
          branches,
          impedanceOhm: c.impedanceOhm,
          frequencyHz: Number(pt.f),
          referenceHz: c.referenceHz,
          inductorQ: c.inductorQ,
          ...(c.capacitorQ === null ? {} : { capacitorQ: c.capacitorQ }),
        });
        const want = Number(pt.power);
        expect(Math.abs(got - want), `${c.name} f=${pt.f}`).toBeLessThanOrEqual(REL * Math.max(want, 1e-3));
      }
    }
  });

  it('reduces to the lossless response (1 / (1 + (f/fc)^2n)) as Q grows without bound', () => {
    const branches = butterworthLowpassLc({ order: 4, cutoffHz: 1e8, impedanceOhm: 50 });
    for (const f of [2e7, 1e8, 3e8]) {
      const got = lossyLcPowerTransmission({ branches, impedanceOhm: 50, frequencyHz: f, referenceHz: 1e8, inductorQ: Infinity });
      expect(Math.abs(got - 1 / (1 + (f / 1e8) ** 8))).toBeLessThan(1e-12);
    }
  });

  it('rejects invalid inputs by throwing', () => {
    const branches = butterworthLowpassLc(robertson);
    const ok = { branches, impedanceOhm: 50, frequencyHz: 1e7, referenceHz: 2e7, inductorQ: 30 };
    expect(() => lossyLcPowerTransmission({ ...ok, inductorQ: 0 })).toThrow(RftkDomainError);
    expect(() => lossyLcPowerTransmission({ ...ok, capacitorQ: -1 })).toThrow(RftkDomainError);
    expect(() => lossyLcPowerTransmission({ ...ok, referenceHz: 0 })).toThrow(RftkDomainError);
    expect(() => lossyLcPowerTransmission({ ...ok, frequencyHz: 0 })).toThrow(RftkDomainError);
    expect(() => lossyLcPowerTransmission({ ...ok, branches: [{ placement: 'series', resonator: 'inductor' }] })).toThrow(RftkDomainError);
    expect(() => inductorSeriesResistanceOhm({ inductanceH: 1e-6, q: 0, referenceHz: 1e6 })).toThrow(RftkDomainError);
    expect(() => capacitorShuntConductanceS({ capacitanceF: 0, q: 10, referenceHz: 1e6 })).toThrow(RftkDomainError);
    expect(() => lowpassLcLadder({ prototype: [], cutoffHz: 1e6, impedanceOhm: 50 })).toThrow(RftkDomainError);
    expect(() => butterworthLowpassLc({ order: 0, cutoffHz: 1e6, impedanceOhm: 50 })).toThrow(RftkDomainError);
  });
});
