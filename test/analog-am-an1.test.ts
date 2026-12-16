import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Matrix batch AN1: AM and DSB-SC powers. Printed values: Couch, Digital and Analog Communication Systems, 8th ed., Student
 * Solutions Manual chapter 5 (problem 5-1 on printed p. 64, 5-10 on p. 68 to 69) and Stanford EE 179 lecture 6 pp. 20 to 21.
 * Reference: validation/reference/analog-am-an1.py (time means of the sampled waveforms).
 */
interface Case {
  a: number;
  ms: number;
  mp: number;
  mpos: number;
  r: number;
  am_avg: number;
  car: number;
  dsb_avg: number;
  am_pep: number;
  dsb_pep: number;
  eta: number;
  nonneg: boolean;
}
const cases = JSON.parse(readFileSync(new URL('../validation/reference/analog-am-an1-reference.json', import.meta.url), 'utf8')) as Case[];
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('AM and DSB-SC powers (batch AN1)', () => {
  it('amAveragePowerW, dsbScAveragePowerW and amPowerEfficiency equal the time mean of the sampled waveform', () => {
    for (const c of cases) {
      expect(rel(rf.amAveragePowerW({ carrierAmplitudeV: c.a, messageMeanSquareV2: c.ms, loadOhm: c.r }), c.am_avg)).toBeLessThan(1e-9);
      expect(rel(rf.dsbScAveragePowerW({ messageMeanSquareV2: c.ms, loadOhm: c.r }), c.dsb_avg)).toBeLessThan(1e-9);
      expect(Math.abs(rf.amPowerEfficiency({ carrierAmplitudeV: c.a, messageMeanSquareV2: c.ms }) - c.eta)).toBeLessThan(1e-9);
    }
  });

  it('amPeakEnvelopePowerW and dsbScPeakEnvelopePowerW equal the maximum envelope squared', () => {
    for (const c of cases) {
      expect(rel(rf.dsbScPeakEnvelopePowerW({ messagePeakV: c.mp, loadOhm: c.r }), c.dsb_pep)).toBeLessThan(1e-12);
      if (c.nonneg) {
        expect(rel(rf.amPeakEnvelopePowerW({ carrierAmplitudeV: c.a, messagePositivePeakV: c.mpos, loadOhm: c.r }), c.am_pep)).toBeLessThan(
          1e-12,
        );
      }
    }
  });

  it('reproduces Couch problem 5-1: 5 kW carrier, 90 % tone, 50 ohm (6.99 dBk, 707 V, -6.94 dBc, 7.021 kW, PEP 18.045 kW)', () => {
    expect(Math.abs(10 * Math.log10(5000 / 1000) - 6.99)).toBeLessThan(0.005);
    const a = Math.sqrt(2 * 5000 * 50);
    expect(Math.abs(a - 707)).toBeLessThan(0.5);
    expect(Math.abs(rf.amToneSidebandLevelDbc({ modulationIndex: 0.9 }) - -6.94)).toBeLessThan(0.005);
    // The manual rounds to 707 V and 318 V (two sidebands of 318 V make a 636 V message amplitude) before squaring: 7.021 kW.
    expect(Math.abs(rf.amAveragePowerW({ carrierAmplitudeV: 707, messageMeanSquareV2: 636 ** 2 / 2, loadOhm: 50 }) - 7021)).toBeLessThan(
      0.5,
    );
    // With unrounded inputs the same relation gives 5 kW (1 + 0.9^2 / 2) = 7.025 kW: the 4 W difference is the manual's rounding.
    expect(
      Math.abs(rf.amAveragePowerW({ carrierAmplitudeV: a, messageMeanSquareV2: (0.9 * a) ** 2 / 2, loadOhm: 50 }) - 7025),
    ).toBeLessThan(1e-9);
    // PEP printed 18.045 kW from (707 x 1.9)^2 / (2 x 50).
    expect(
      Math.abs(rf.amPeakEnvelopePowerW({ carrierAmplitudeV: 707, messagePositivePeakV: 0.9 * 707, loadOhm: 50 }) - 18045),
    ).toBeLessThan(1);
  });

  it('reproduces Couch problem 5-10: DSB-SC two-tone message, 1.25 W average, 4.5 W PEP (normalised load)', () => {
    // m = cos(w1 t) + 2 cos(2 w1 t): mean square 1/2 + 4/2 = 2.5, peak 3 (printed A_max = 3).
    expect(Math.abs(rf.dsbScAveragePowerW({ messageMeanSquareV2: 0.5 + 2, loadOhm: 1 }) - 1.25)).toBeLessThan(0.005);
    expect(Math.abs(rf.dsbScPeakEnvelopePowerW({ messagePeakV: 3, loadOhm: 1 }) - 4.5)).toBeLessThan(0.05);
  });

  it('reproduces the Stanford EE 179 efficiencies: 1/9 at mu = 0.5, at most 1/3, equal to the general form for a tone', () => {
    expect(Math.abs(rf.amToneEfficiency({ modulationIndex: 0.5 }) - 1 / 9)).toBeLessThan(1e-15);
    expect(Math.abs(rf.amToneEfficiency({ modulationIndex: 1 }) - 1 / 3)).toBeLessThan(1e-15);
    for (const mu of [0.1, 0.5, 0.9, 1]) {
      const eta = rf.amPowerEfficiency({ carrierAmplitudeV: 2, messageMeanSquareV2: (mu * 2) ** 2 / 2 });
      expect(Math.abs(eta - rf.amToneEfficiency({ modulationIndex: mu }))).toBeLessThan(1e-15);
    }
  });

  it('rejects invalid arguments', () => {
    expect(() => rf.amPowerEfficiency({ carrierAmplitudeV: 0, messageMeanSquareV2: 1 })).toThrow(rf.RftkDomainError);
    expect(() => rf.amAveragePowerW({ carrierAmplitudeV: 1, messageMeanSquareV2: -1, loadOhm: 50 })).toThrow(rf.RftkDomainError);
    expect(() => rf.amPeakEnvelopePowerW({ carrierAmplitudeV: 1, messagePositivePeakV: -2, loadOhm: 50 })).toThrow(rf.RftkDomainError);
    expect(() => rf.dsbScAveragePowerW({ messageMeanSquareV2: 1, loadOhm: 0 })).toThrow(rf.RftkDomainError);
    expect(() => rf.amToneSidebandLevelDbc({ modulationIndex: 0 })).toThrow(rf.RftkDomainError);
  });
});
