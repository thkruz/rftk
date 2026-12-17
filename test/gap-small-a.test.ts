import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Wire-antenna resonance, series-RLC impedance, line-loss split and S-meter reading. Expected values come from
 * validation/reference/gap-small-a.py (mpmath at 50 digits, element-level circuit and RLGC coax model) and from published
 * definitions typed here. Nothing is taken from rftk.
 */
interface Ref {
  dipole: { L: number; k: number; f0: number }[];
  rlc: { R: number; f0: number; Q: number; f: number; re: number; im: number }[];
  split: { f1: number; f2: number; f3: number; loss1: number; loss2: number; cond1: number; diel1: number; loss3: number }[];
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/gap-small-a-reference.json', import.meta.url), 'utf8')) as Ref;
const rel = (a: number, b: number): number => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

describe('wire dipole resonance', () => {
  it('halfWaveDipoleResonanceHz and halfWaveDipoleLengthM reproduce f0 = k c / (2 L) at 50 digits', () => {
    for (const c of ref.dipole) {
      expect(rel(rf.halfWaveDipoleResonanceHz({ totalLengthM: c.L, shorteningFactor: c.k }), c.f0)).toBeLessThan(1e-14);
      expect(rel(rf.halfWaveDipoleLengthM({ frequencyHz: c.f0, shorteningFactor: c.k }), c.L)).toBeLessThan(1e-14);
    }
  });
  it('k = 1 is the free-space half wavelength and k = 0.9517 (468 ft MHz over c / 2) reproduces the ARRL 468/f rule within its rounding', () => {
    // lambda / 2 at 149.896229 MHz is 1 m exactly
    expect(rel(rf.halfWaveDipoleResonanceHz({ totalLengthM: 1, shorteningFactor: 1 }), 149_896_229)).toBe(0);
    // ARRL: L(ft) = 468 / f(MHz); 14.2 MHz gives 32.958 ft = 10.046 m; the rule's 468 is rounded, so 0.5 percent
    const lengthM = rf.halfWaveDipoleLengthM({ frequencyHz: 14.2e6, shorteningFactor: 0.9517 });
    expect(rel(lengthM, (468 / 14.2) * 0.3048)).toBeLessThan(5e-3);
  });
  it('rejects non-positive and non-finite inputs', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => rf.halfWaveDipoleResonanceHz({ totalLengthM: bad, shorteningFactor: 0.95 })).toThrow(RangeError);
      expect(() => rf.halfWaveDipoleResonanceHz({ totalLengthM: 1, shorteningFactor: bad })).toThrow(RangeError);
      expect(() => rf.halfWaveDipoleLengthM({ frequencyHz: bad, shorteningFactor: 0.95 })).toThrow(RangeError);
      expect(() => rf.halfWaveDipoleLengthM({ frequencyHz: 1e8, shorteningFactor: bad })).toThrow(RangeError);
    }
  });
  it('length and resonance are inverses (seeded property)', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.01, max: 1000, noNaN: true }), fc.double({ min: 0.5, max: 1, noNaN: true }), (len, k) => {
        const f = rf.halfWaveDipoleResonanceHz({ totalLengthM: len, shorteningFactor: k });
        return rel(rf.halfWaveDipoleLengthM({ frequencyHz: f, shorteningFactor: k }), len) < 1e-13;
      }),
      { seed: 20261217, numRuns: 300 },
    );
  });
});

describe('seriesRlcImpedance', () => {
  it('equals the impedance of the R, L and C elements built from R, f0 and Q (mpmath, 189 cases)', () => {
    for (const c of ref.rlc) {
      const z = rf.seriesRlcImpedance({ resistanceOhm: c.R, resonanceHz: c.f0, q: c.Q, frequencyHz: c.f });
      expect(z.re).toBe(c.re);
      // the reactance is a difference of two near-equal terms close to resonance, so the bound is absolute near zero
      expect(Math.abs(z.im - c.im)).toBeLessThan(1e-9 * Math.max(Math.abs(c.im), c.R));
    }
  });
  it('has zero reactance at resonance, and reactance of magnitude R at the half-power offsets f/f0 - f0/f = +-1/Q', () => {
    const base = { resistanceOhm: 50, resonanceHz: 100e6, q: 10 };
    expect(rf.seriesRlcImpedance({ ...base, frequencyHz: 100e6 })).toEqual({ re: 50, im: 0 });
    // f/f0 = x with x - 1/x = 1/Q has x = (1/Q + sqrt(1/Q^2 + 4)) / 2
    const x = (0.1 + Math.sqrt(0.01 + 4)) / 2;
    expect(Math.abs(rf.seriesRlcImpedance({ ...base, frequencyHz: x * 100e6 }).im - 50)).toBeLessThan(1e-9);
    expect(Math.abs(rf.seriesRlcImpedance({ ...base, frequencyHz: (1 / x) * 100e6 }).im + 50)).toBeLessThan(1e-9);
  });
  it('reactance is odd under f/f0 -> f0/f (seeded property)', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.1, max: 10, noNaN: true }), fc.double({ min: 1, max: 100, noNaN: true }), (ratio, q) => {
        const a = rf.seriesRlcImpedance({ resistanceOhm: 20, resonanceHz: 1e8, q, frequencyHz: 1e8 * ratio }).im;
        const b = rf.seriesRlcImpedance({ resistanceOhm: 20, resonanceHz: 1e8, q, frequencyHz: 1e8 / ratio }).im;
        return Math.abs(a + b) <= 1e-9 * (Math.abs(a) + 1e-12);
      }),
      { seed: 20261217, numRuns: 300 },
    );
  });
  it('rejects non-positive and non-finite inputs', () => {
    const ok = { resistanceOhm: 50, resonanceHz: 1e8, q: 10, frequencyHz: 1e8 };
    for (const key of ['resistanceOhm', 'resonanceHz', 'q', 'frequencyHz'] as const) {
      for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(() => rf.seriesRlcImpedance({ ...ok, [key]: bad })).toThrow(RangeError);
      }
    }
  });
});

describe('lineLossSplitFromTwoPointsDb', () => {
  it('recovers the conductor and dielectric terms of an RLGC coax from two sums, and predicts a third frequency', () => {
    for (const c of ref.split) {
      const s = rf.lineLossSplitFromTwoPointsDb({ f1Hz: c.f1, loss1Db: c.loss1, f2Hz: c.f2, loss2Db: c.loss2 });
      expect(s.referenceFrequencyHz).toBe(c.f1);
      expect(rel(s.conductorLossDb, c.cond1)).toBeLessThan(1e-9);
      expect(rel(s.dielectricLossDb, c.diel1)).toBeLessThan(1e-9);
      const l3 = rf.scaleLineLossDb({
        frequencyHz: c.f3,
        referenceFrequencyHz: s.referenceFrequencyHz,
        referenceConductorLossDb: s.conductorLossDb,
        referenceDielectricLossDb: s.dielectricLossDb,
      });
      expect(rel(l3, c.loss3)).toBeLessThan(1e-9);
    }
  });
  it('hand case: 1.5 sqrt(f/100 MHz) + 0.25 f/100 MHz through 100 MHz and 400 MHz', () => {
    // L(100 MHz) = 1.75 dB; L(400 MHz) = 1.5 * 2 + 0.25 * 4 = 4 dB
    const s = rf.lineLossSplitFromTwoPointsDb({ f1Hz: 100e6, loss1Db: 1.75, f2Hz: 400e6, loss2Db: 4 });
    expect(rel(s.conductorLossDb, 1.5)).toBeLessThan(1e-12);
    expect(rel(s.dielectricLossDb, 0.25)).toBeLessThan(1e-12);
  });
  it('limits: pure sqrt(f) and pure f lines give a zero other term', () => {
    const c = rf.lineLossSplitFromTwoPointsDb({ f1Hz: 1e8, loss1Db: 2, f2Hz: 4e8, loss2Db: 4 });
    expect(c.conductorLossDb).toBeCloseTo(2, 12);
    expect(Math.abs(c.dielectricLossDb)).toBeLessThan(1e-12);
    const d = rf.lineLossSplitFromTwoPointsDb({ f1Hz: 1e8, loss1Db: 2, f2Hz: 4e8, loss2Db: 8 });
    expect(Math.abs(d.conductorLossDb)).toBeLessThan(1e-12);
    expect(d.dielectricLossDb).toBeCloseTo(2, 12);
  });
  it('rounding noise: 14 MHz and 450 MHz on a pure 1.1 sqrt(f / 100 MHz) line gives zero dielectric term, not a throw', () => {
    const L = (f: number): number => 1.1 * Math.sqrt(f / 1e8);
    const s = rf.lineLossSplitFromTwoPointsDb({ f1Hz: 14e6, loss1Db: L(14e6), f2Hz: 450e6, loss2Db: L(450e6) });
    expect(s.dielectricLossDb).toBe(0);
    expect(rel(s.conductorLossDb, L(14e6))).toBeLessThan(1e-12);
  });
  it('seeded property: pure k sqrt(f) and pure k f inputs never throw and return a zero other term', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1e6, max: 1e9, noNaN: true }),
        fc.double({ min: 1.01, max: 100, noNaN: true }),
        fc.double({ min: 0.01, max: 10, noNaN: true }),
        (f1, ratio, k) => {
          const f2 = f1 * ratio;
          const sq = rf.lineLossSplitFromTwoPointsDb({
            f1Hz: f1,
            loss1Db: k * Math.sqrt(f1 / 1e8),
            f2Hz: f2,
            loss2Db: k * Math.sqrt(f2 / 1e8),
          });
          const lin = rf.lineLossSplitFromTwoPointsDb({
            f1Hz: f1,
            loss1Db: k * (f1 / 1e8),
            f2Hz: f2,
            loss2Db: k * (f2 / 1e8),
          });
          return (
            sq.dielectricLossDb === 0 &&
            rel(sq.conductorLossDb, k * Math.sqrt(f1 / 1e8)) < 1e-9 &&
            lin.conductorLossDb === 0 &&
            rel(lin.dielectricLossDb, k * (f1 / 1e8)) < 1e-9
          );
        },
      ),
      { seed: 20261217, numRuns: 500 },
    );
  });
  it('a genuinely negative term still throws', () => {
    expect(() => rf.lineLossSplitFromTwoPointsDb({ f1Hz: 1e8, loss1Db: 2, f2Hz: 4e8, loss2Db: 3 })).toThrow();
  });
  it('is symmetric in the order of the two points (seeded property)', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.1, max: 5, noNaN: true }), fc.double({ min: 0.01, max: 5, noNaN: true }), (a, b) => {
        const L = (f: number): number => a * Math.sqrt(f / 1e8) + b * (f / 1e8);
        const x = rf.lineLossSplitFromTwoPointsDb({ f1Hz: 1e8, loss1Db: L(1e8), f2Hz: 9e8, loss2Db: L(9e8) });
        const y = rf.lineLossSplitFromTwoPointsDb({ f1Hz: 9e8, loss1Db: L(9e8), f2Hz: 1e8, loss2Db: L(1e8) });
        const l = (s: typeof x, f: number): number =>
          rf.scaleLineLossDb({
            frequencyHz: f,
            referenceFrequencyHz: s.referenceFrequencyHz,
            referenceConductorLossDb: s.conductorLossDb,
            referenceDielectricLossDb: s.dielectricLossDb,
          });
        return rel(x.conductorLossDb, a) < 1e-9 && rel(l(x, 3e8), l(y, 3e8)) < 1e-9;
      }),
      { seed: 20261217, numRuns: 300 },
    );
  });
  it('rejects bad inputs and points that need a negative term', () => {
    const ok = { f1Hz: 1e8, loss1Db: 1, f2Hz: 4e8, loss2Db: 2.5 };
    expect(() => rf.lineLossSplitFromTwoPointsDb({ ...ok, f2Hz: 1e8 })).toThrow(RangeError);
    expect(() => rf.lineLossSplitFromTwoPointsDb({ ...ok, f1Hz: 0 })).toThrow(RangeError);
    expect(() => rf.lineLossSplitFromTwoPointsDb({ ...ok, f2Hz: Number.NaN })).toThrow(RangeError);
    expect(() => rf.lineLossSplitFromTwoPointsDb({ ...ok, loss1Db: -1 })).toThrow(RangeError);
    expect(() => rf.lineLossSplitFromTwoPointsDb({ ...ok, loss2Db: Number.NaN })).toThrow(RangeError);
    // loss growing slower than sqrt(f) needs a negative dielectric term; faster than f needs a negative conductor term
    expect(() => rf.lineLossSplitFromTwoPointsDb({ f1Hz: 1e8, loss1Db: 2, f2Hz: 4e8, loss2Db: 3 })).toThrow(RangeError);
    expect(() => rf.lineLossSplitFromTwoPointsDb({ f1Hz: 1e8, loss1Db: 1, f2Hz: 4e8, loss2Db: 5 })).toThrow(RangeError);
  });
});

describe('sMeterFromDbm', () => {
  it('follows IARU Region 1 R.1: S9 at -73 dBm below 30 MHz and -93 dBm above, 6 dB per unit, dB over S9 above', () => {
    expect(rf.sMeterFromDbm({ powerDbm: -73, band: 'hf' })).toEqual({ sUnits: 9, dbOverS9: 0 });
    expect(rf.sMeterFromDbm({ powerDbm: -93, band: 'vhf' })).toEqual({ sUnits: 9, dbOverS9: 0 });
    // published HF table: S8 -79, S7 -85, S1 -121 dBm
    expect(rf.sMeterFromDbm({ powerDbm: -79, band: 'hf' }).sUnits).toBeCloseTo(8, 12);
    expect(rf.sMeterFromDbm({ powerDbm: -85, band: 'hf' }).sUnits).toBeCloseTo(7, 12);
    expect(rf.sMeterFromDbm({ powerDbm: -121, band: 'hf' }).sUnits).toBeCloseTo(1, 12);
    expect(rf.sMeterFromDbm({ powerDbm: -141, band: 'vhf' }).sUnits).toBeCloseTo(1, 12);
    expect(rf.sMeterFromDbm({ powerDbm: -96, band: 'vhf' }).sUnits).toBeCloseTo(8.5, 12);
    expect(rf.sMeterFromDbm({ powerDbm: -53, band: 'hf' })).toEqual({ sUnits: 9, dbOverS9: 20 });
    expect(rf.sMeterFromDbm({ powerDbm: -83, band: 'vhf' })).toEqual({ sUnits: 9, dbOverS9: 10 });
  });
  it('the two bands differ by exactly 20 dB (50 uV against 5 uV) and the scale is monotonic (seeded property)', () => {
    fc.assert(
      fc.property(fc.double({ min: -160, max: 0, noNaN: true }), (p) => {
        const hf = rf.sMeterFromDbm({ powerDbm: p + 20, band: 'hf' });
        const vhf = rf.sMeterFromDbm({ powerDbm: p, band: 'vhf' });
        const up = rf.sMeterFromDbm({ powerDbm: p + 1, band: 'vhf' });
        return (
          Math.abs(hf.sUnits - vhf.sUnits) < 1e-12 && hf.dbOverS9 === vhf.dbOverS9 && up.sUnits + up.dbOverS9 >= vhf.sUnits + vhf.dbOverS9
        );
      }),
      { seed: 20261217, numRuns: 300 },
    );
  });
  it('rejects non-finite power and an unknown band', () => {
    expect(() => rf.sMeterFromDbm({ powerDbm: Number.NaN, band: 'hf' })).toThrow(RangeError);
    expect(() => rf.sMeterFromDbm({ powerDbm: Number.POSITIVE_INFINITY, band: 'hf' })).toThrow(RangeError);
    expect(() => rf.sMeterFromDbm({ powerDbm: -80, band: 'uhf' as 'hf' })).toThrow(RangeError);
  });
});
