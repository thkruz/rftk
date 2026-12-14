import { describe, expect, it } from 'vitest';
import {
  dbmToDbw,
  dbmToWatts,
  dbToFieldRatio,
  dbToPowerRatio,
  dbwToDbm,
  dbwToWatts,
  dopplerShiftHz,
  fieldRatioToDb,
  freeSpacePathLossDb,
  mismatchForResistiveLoad,
  mismatchFromReflection,
  powerRatioToDb,
  RftkDomainError,
  reflectionFromVswr,
  wattsToDbm,
  wattsToDbw,
  wavelengthM,
} from '../src';

// Published values: NAWCWD TP 8347 4th ed. (decibel table p. 2-4.3, absolute power table p. 2-4.4, free-space
// loss example p. 4-3.4 and p. 4-3.9, VSWR table p. 6-2.1, Doppler section 2-6). Analytical values come from
// validation/benchmarks/link-core-p2.py (mpmath 50 digits, written from the printed equations, not from rftk).

describe('P2 core fundamentals: decibel conversions', () => {
  it('powerRatioToDb: TP 8347 decibel table prints 3 dB = 2.00, 10 dB = 10.0, 20 dB = 100 as power ratios', () => {
    expect(powerRatioToDb(2.0)).toBeCloseTo(3.0103, 4); // 10 log 2 = 3.0102999566 (mpmath); the table prints 3 dB for 2.00
    expect(Math.abs(powerRatioToDb(2.0) - 3)).toBeLessThan(0.011); // print resolution of the 3 dB row
    expect(powerRatioToDb(10)).toBe(10);
    expect(powerRatioToDb(100)).toBe(20);
    expect(powerRatioToDb(1)).toBe(0);
  });

  it('powerRatioToDb: zero ratio is -Infinity, negative and NaN ratios throw', () => {
    expect(powerRatioToDb(0)).toBe(Number.NEGATIVE_INFINITY);
    expect(() => powerRatioToDb(-1)).toThrow(RftkDomainError);
    expect(() => powerRatioToDb(Number.NaN)).toThrow(RftkDomainError);
  });

  it('dbToPowerRatio: 3 dB = 1.99526231496888, 10 dB = 10, 20 dB = 100, -10 dB = 0.1 (mpmath); table prints 2.00 for 3 dB', () => {
    expect(dbToPowerRatio(3)).toBeCloseTo(1.99526231496888, 12);
    expect(Math.abs(dbToPowerRatio(3) - 2.0)).toBeLessThan(0.005);
    expect(dbToPowerRatio(10)).toBeCloseTo(10, 12);
    expect(dbToPowerRatio(20)).toBeCloseTo(100, 10);
    expect(dbToPowerRatio(-10)).toBeCloseTo(0.1, 14);
    expect(dbToPowerRatio(0)).toBe(1);
  });

  it('dbToPowerRatio: -Infinity gives 0, +Infinity gives Infinity, NaN throws', () => {
    expect(dbToPowerRatio(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(dbToPowerRatio(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(() => dbToPowerRatio(Number.NaN)).toThrow(RftkDomainError);
  });

  it('fieldRatioToDb: 20 log scaling, table prints 3.16 = 10 dB, 10 = 20 dB, 1.41 = 3 dB; 2 = 6.0206 dB (mpmath)', () => {
    expect(fieldRatioToDb(2)).toBeCloseTo(6.02059991327962, 12);
    expect(Math.abs(fieldRatioToDb(3.16) - 10)).toBeLessThan(0.01); // table resolution 3 digits
    expect(fieldRatioToDb(10)).toBe(20);
    expect(Math.abs(fieldRatioToDb(1.41) - 3)).toBeLessThan(0.02);
    expect(fieldRatioToDb(1)).toBe(0);
  });

  it('fieldRatioToDb: sign is ignored (magnitude), zero is -Infinity, non-finite input throws', () => {
    expect(fieldRatioToDb(-10)).toBe(20);
    expect(fieldRatioToDb(0)).toBe(Number.NEGATIVE_INFINITY);
    expect(() => fieldRatioToDb(Number.POSITIVE_INFINITY)).toThrow(RftkDomainError);
    expect(() => fieldRatioToDb(Number.NaN)).toThrow(RftkDomainError);
  });

  it('dbToFieldRatio: 10 dB = 3.16227766016838, 20 dB = 10, -10 dB = 0.316227766016838 (mpmath); table prints 3.16 and 10', () => {
    expect(dbToFieldRatio(10)).toBeCloseTo(3.16227766016838, 12);
    expect(Math.abs(dbToFieldRatio(10) - 3.16)).toBeLessThan(0.005);
    expect(dbToFieldRatio(20)).toBeCloseTo(10, 12);
    expect(dbToFieldRatio(-10)).toBeCloseTo(0.316227766016838, 14);
    expect(dbToFieldRatio(3)).toBeCloseTo(1.41253754462275, 12);
    expect(dbToFieldRatio(0)).toBe(1);
    expect(() => dbToFieldRatio(Number.NaN)).toThrow(RftkDomainError);
  });

  it('wattsToDbw: TP 8347 absolute power table prints 100 W = 20 dBW, 1 W = 0 dBW, 100 mW = -10 dBW, 1 mW = -30 dBW', () => {
    expect(wattsToDbw(100)).toBeCloseTo(20, 12);
    expect(wattsToDbw(1)).toBe(0);
    expect(wattsToDbw(0.1)).toBeCloseTo(-10, 12);
    expect(wattsToDbw(0.001)).toBeCloseTo(-30, 12);
    expect(wattsToDbw(0)).toBe(Number.NEGATIVE_INFINITY);
    expect(() => wattsToDbw(-1)).toThrow(RftkDomainError);
  });

  it('dbwToWatts: 20 dBW = 100 W, 0 dBW = 1 W, -10 dBW = 100 mW, -30 dBW = 1 mW (TP 8347 absolute power table)', () => {
    expect(dbwToWatts(20)).toBeCloseTo(100, 10);
    expect(dbwToWatts(0)).toBe(1);
    expect(dbwToWatts(-10)).toBeCloseTo(0.1, 14);
    expect(dbwToWatts(-30)).toBeCloseTo(0.001, 16);
    expect(() => dbwToWatts(Number.NaN)).toThrow(RftkDomainError);
  });

  it('wattsToDbm: TP 8347 prints 1 W = 30 dBm and 10 W = 40 dBm; 1 mW = 0 dBm, 100 W = 50 dBm', () => {
    expect(wattsToDbm(1)).toBe(30);
    expect(wattsToDbm(10)).toBeCloseTo(40, 12);
    expect(wattsToDbm(0.001)).toBeCloseTo(0, 12);
    expect(wattsToDbm(100)).toBeCloseTo(50, 12);
    expect(wattsToDbm(0)).toBe(Number.NEGATIVE_INFINITY);
    expect(() => wattsToDbm(-1)).toThrow(RftkDomainError);
  });

  it('dbmToWatts: 30 dBm = 1 W, 0 dBm = 1 mW, 50 dBm = 100 W (TP 8347 p. 4-2.1 prints 100 W = 50 dBm)', () => {
    expect(dbmToWatts(30)).toBe(1);
    expect(dbmToWatts(0)).toBeCloseTo(0.001, 16);
    expect(dbmToWatts(50)).toBeCloseTo(100, 10);
    expect(() => dbmToWatts(Number.NaN)).toThrow(RftkDomainError);
  });

  it('dbmToDbw: 30 dBm = 0 dBW and 0 dBm = -30 dBW (TP 8347: 1 W = 0 dBW = 30 dBm); exact offset of 30 dB', () => {
    expect(dbmToDbw(30)).toBe(0);
    expect(dbmToDbw(0)).toBe(-30);
    expect(dbmToDbw(-174)).toBe(-204); // kT0 per Hz, TP 8347 p. 5-2.4
    expect(dbmToDbw(Number.NEGATIVE_INFINITY)).toBe(Number.NEGATIVE_INFINITY);
  });

  it('dbwToDbm: 0 dBW = 30 dBm and -204 dBW = -174 dBm (TP 8347 p. 5-2.4); exact offset of 30 dB', () => {
    expect(dbwToDbm(0)).toBe(30);
    expect(dbwToDbm(-30)).toBe(0);
    expect(dbwToDbm(-204)).toBe(-174);
    expect(dbwToDbm(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('P2 core fundamentals: wavelength and free-space loss', () => {
  it('wavelengthM: c/f with the defined c, 10 GHz = 0.0299792458 m and 1 Hz = 299792458 m; TP 8347 p. 2-3.1 prints 3 cm at 10 GHz', () => {
    expect(wavelengthM(10e9)).toBeCloseTo(0.0299792458, 14);
    expect(wavelengthM(1)).toBe(299792458);
    expect(Math.abs(wavelengthM(10e9) - 0.03)).toBeLessThan(0.0001); // 30/f(GHz) cm uses c = 3e8
    expect(wavelengthM(1e9) * 1e9).toBe(299792458);
  });

  it('wavelengthM: zero, negative and NaN frequency throw', () => {
    expect(() => wavelengthM(0)).toThrow(RftkDomainError);
    expect(() => wavelengthM(-1)).toThrow(RftkDomainError);
    expect(() => wavelengthM(Number.NaN)).toThrow(RftkDomainError);
  });

  it('freeSpacePathLossDb: TP 8347 prints 155.3 dB at 7.5 GHz and 100 NM (185 200 m); mpmath P.525-4 eq. 3 gives 155.30182814', () => {
    const l = freeSpacePathLossDb({ distanceM: 185_200, frequencyHz: 7.5e9 });
    expect(l).toBeCloseTo(155.301828136636, 9);
    expect(Math.abs(l - 155.3)).toBeLessThan(0.05);
  });

  it('freeSpacePathLossDb: TP 8347 p. 4-3.9 prints 136.25 dB at 5 GHz and 139.17 dB at 7 GHz for 31 km', () => {
    const l5 = freeSpacePathLossDb({ distanceM: 31_000, frequencyHz: 5e9 });
    const l7 = freeSpacePathLossDb({ distanceM: 31_000, frequencyHz: 7e9 });
    expect(l5).toBeCloseTo(136.254417185289, 9);
    expect(l7).toBeCloseTo(139.176977898854, 9);
    expect(Math.abs(l5 - 136.25)).toBeLessThan(0.005);
    expect(Math.abs(l7 - 139.17)).toBeLessThan(0.01);
  });

  it('freeSpacePathLossDb: P.525-4 eq. 4 (32.4 + 20 log f MHz + 20 log d km) agrees within its rounded constant at 1 GHz, 1 km', () => {
    const l = freeSpacePathLossDb({ distanceM: 1000, frequencyHz: 1e9 });
    expect(l).toBeCloseTo(92.4477832218834, 10); // mpmath eq. 3
    expect(Math.abs(l - 92.4)).toBeLessThan(0.05); // eq. 4 prints 32.4 + 60
  });

  it('freeSpacePathLossDb: adds 6.0206 dB per doubling of distance and of frequency (20 log 2, mpmath)', () => {
    const base = freeSpacePathLossDb({ distanceM: 1e5, frequencyHz: 2e9 });
    expect(freeSpacePathLossDb({ distanceM: 2e5, frequencyHz: 2e9 }) - base).toBeCloseTo(6.02059991327962, 10);
    expect(freeSpacePathLossDb({ distanceM: 1e5, frequencyHz: 4e9 }) - base).toBeCloseTo(6.02059991327962, 10);
  });

  it('freeSpacePathLossDb: zero, negative and NaN distance or frequency throw', () => {
    expect(() => freeSpacePathLossDb({ distanceM: 0, frequencyHz: 1e9 })).toThrow(RftkDomainError);
    expect(() => freeSpacePathLossDb({ distanceM: 1, frequencyHz: 0 })).toThrow(RftkDomainError);
    expect(() => freeSpacePathLossDb({ distanceM: Number.NaN, frequencyHz: 1e9 })).toThrow(RftkDomainError);
  });

  it('freeSpacePathLossDb: below lambda/(4 pi) the formula returns a negative loss with no guard (1 GHz, 0.01 m = -7.5522 dB)', () => {
    // Documents the unguarded behaviour; P.525 eq. 3 is a far-field expression, see the matrix defect entry.
    expect(freeSpacePathLossDb({ distanceM: 0.01, frequencyHz: 1e9 })).toBeCloseTo(-7.55221677811663, 9);
  });
});

describe('P2 core fundamentals: mismatch, reflection and VSWR', () => {
  it('reflectionFromVswr: TP 8347 p. 6-2.1 table prints gamma 0.333 at VSWR 2, 0.500 at 3, 0.600 at 4, 0.818 at 10, 0.905 at 20', () => {
    expect(Math.abs(reflectionFromVswr(2) - 0.333)).toBeLessThan(0.0005);
    expect(Math.abs(reflectionFromVswr(3) - 0.5)).toBeLessThan(0.0005);
    expect(Math.abs(reflectionFromVswr(4) - 0.6)).toBeLessThan(0.0005);
    expect(Math.abs(reflectionFromVswr(10) - 0.818)).toBeLessThan(0.0005);
    expect(Math.abs(reflectionFromVswr(20) - 0.905)).toBeLessThan(0.0005);
    expect(Math.abs(reflectionFromVswr(1.25) - 0.111)).toBeLessThan(0.0005);
    expect(Math.abs(reflectionFromVswr(1.5) - 0.2)).toBeLessThan(0.0005);
    expect(Math.abs(reflectionFromVswr(100) - 0.98)).toBeLessThan(0.0005);
  });

  it('reflectionFromVswr: exact values 1/3 at 2, 0.2 at 1.5, 0.6666666667 at 5 (mpmath); VSWR 1 is 0, Infinity is 1', () => {
    expect(reflectionFromVswr(2)).toBeCloseTo(0.333333333333333, 15);
    expect(reflectionFromVswr(1.5)).toBeCloseTo(0.2, 15);
    expect(reflectionFromVswr(5)).toBeCloseTo(0.666666666666667, 15);
    expect(reflectionFromVswr(1)).toBe(0);
    expect(reflectionFromVswr(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('reflectionFromVswr: VSWR below 1 and NaN throw', () => {
    expect(() => reflectionFromVswr(0.99)).toThrow(RftkDomainError);
    expect(() => reflectionFromVswr(Number.NaN)).toThrow(RftkDomainError);
  });

  it('mismatchFromReflection: TP 8347 prints VSWR 2 as gamma 0.333, mismatch loss 0.51 dB, return loss 9.54 dB (exact 0.5115252, 9.5424251)', () => {
    const m = mismatchFromReflection(1 / 3);
    expect(m.mismatchLossDb).toBeCloseTo(0.511525224473813, 12);
    expect(m.returnLossDb).toBeCloseTo(9.54242509439325, 12);
    expect(m.reflectedPowerFraction).toBeCloseTo(1 / 9, 15);
    expect(m.vswr).toBeCloseTo(2, 12);
    expect(Math.abs(m.mismatchLossDb - 0.512)).toBeLessThan(0.001); // table prints .512 at VSWR 2.0
  });

  it('mismatchFromReflection: TP 8347 mismatch-loss column at VSWR 1.25, 1.5, 3, 4, 5, 10, 20, 100 within print resolution', () => {
    const ml = (v: number) => mismatchFromReflection(reflectionFromVswr(v)).mismatchLossDb;
    expect(Math.abs(ml(1.25) - 0.054)).toBeLessThan(0.0006);
    expect(Math.abs(ml(1.5) - 0.177)).toBeLessThan(0.0006);
    expect(Math.abs(ml(3) - 1.25)).toBeLessThan(0.006);
    expect(Math.abs(ml(4) - 1.94)).toBeLessThan(0.006);
    expect(Math.abs(ml(5) - 2.55)).toBeLessThan(0.006);
    expect(Math.abs(ml(10) - 4.81)).toBeLessThan(0.006);
    expect(Math.abs(ml(20) - 7.4)).toBeLessThan(0.06);
    expect(Math.abs(ml(100) - 14.1)).toBeLessThan(0.06);
  });

  it('mismatchFromReflection: perfect match gives 0 dB loss and infinite return loss, total reflection gives infinite mismatch loss and infinite VSWR', () => {
    const match = mismatchFromReflection(0);
    expect(match.mismatchLossDb).toBe(0);
    expect(match.returnLossDb).toBe(Number.POSITIVE_INFINITY);
    expect(match.vswr).toBe(1);
    const total = mismatchFromReflection(1);
    expect(total.mismatchLossDb).toBe(Number.POSITIVE_INFINITY);
    expect(Math.abs(total.returnLossDb)).toBe(0); // returns -0 at gamma 1 (signed zero, same value)
    expect(total.vswr).toBe(Number.POSITIVE_INFINITY);
  });

  it('mismatchFromReflection: gamma outside [0, 1] and NaN throw', () => {
    expect(() => mismatchFromReflection(-0.1)).toThrow(RftkDomainError);
    expect(() => mismatchFromReflection(1.01)).toThrow(RftkDomainError);
    expect(() => mismatchFromReflection(Number.NaN)).toThrow(RftkDomainError);
  });

  it('mismatchForResistiveLoad: 100 ohm on 50 ohm gives gamma 1/3 and 11.1 percent reflected power (library extract of TP 8347)', () => {
    const m = mismatchForResistiveLoad({ loadOhms: 100, characteristicOhms: 50 });
    expect(m.reflectionCoefficient).toBeCloseTo(1 / 3, 15);
    expect(m.reflectedPowerFraction).toBeCloseTo(0.111111111111111, 15);
    expect(m.mismatchLossDb).toBeCloseTo(0.511525224473813, 12);
  });

  it('mismatchForResistiveLoad: 75 ohm on 50 ohm gives gamma 0.2 and 0.17728767 dB; 50 ohm load is a perfect match', () => {
    const m = mismatchForResistiveLoad({ loadOhms: 75, characteristicOhms: 50 });
    expect(m.reflectionCoefficient).toBeCloseTo(0.2, 15);
    expect(m.mismatchLossDb).toBeCloseTo(0.177287669604316, 12);
    expect(mismatchForResistiveLoad({ loadOhms: 50, characteristicOhms: 50 }).mismatchLossDb).toBe(0);
  });

  it('mismatchForResistiveLoad: short circuit and open circuit both reflect everything, invalid resistances throw', () => {
    expect(mismatchForResistiveLoad({ loadOhms: 0, characteristicOhms: 50 }).reflectionCoefficient).toBe(1);
    expect(mismatchForResistiveLoad({ loadOhms: Number.POSITIVE_INFINITY, characteristicOhms: 50 }).reflectionCoefficient).toBe(1);
    expect(() => mismatchForResistiveLoad({ loadOhms: -1, characteristicOhms: 50 })).toThrow(RftkDomainError);
    expect(() => mismatchForResistiveLoad({ loadOhms: 50, characteristicOhms: 0 })).toThrow(RftkDomainError);
  });
});

describe('P2 core fundamentals: Doppler', () => {
  it('dopplerShiftHz: closing at 1 m/s on 10 GHz is +33.3564 Hz one way; TP 8347 section 2-6 prints 67 Hz per m/s two-way', () => {
    const d = dopplerShiftHz({ carrierHz: 10e9, rangeRateMPerS: -1 });
    expect(d).toBeCloseTo(33.3564095198152, 10);
    expect(Math.abs(2 * d - 67)).toBeLessThan(0.5); // printed 67 is rounded from 66.7
  });

  it('dopplerShiftHz: 500 km/h closing at 10 GHz is 4632.83 Hz one way (TP 8347 sample prints about 9.2 kHz two-way)', () => {
    const d = dopplerShiftHz({ carrierHz: 10e9, rangeRateMPerS: -500 / 3.6 });
    expect(d).toBeCloseTo(4632.83465552989, 6);
    expect(Math.abs(2 * d - 9200)).toBeLessThan(100);
  });

  it('dopplerShiftHz: receding gives the negative of closing, zero range rate gives exactly zero', () => {
    const closing = dopplerShiftHz({ carrierHz: 2e9, rangeRateMPerS: -7500 });
    const receding = dopplerShiftHz({ carrierHz: 2e9, rangeRateMPerS: 7500 });
    expect(receding).toBe(-closing);
    expect(closing).toBeCloseTo(50034.6142797228, 6);
    expect(dopplerShiftHz({ carrierHz: 2e9, rangeRateMPerS: 0 }) + 0).toBe(0);
  });

  it('dopplerShiftHz: non-relativistic form differs from the exact relativistic shift by 0.63 Hz of 50 kHz at 7.5 km/s and 2 GHz (mpmath)', () => {
    const d = dopplerShiftHz({ carrierHz: 2e9, rangeRateMPerS: -7500 });
    expect(Math.abs(d - 50035.2401610371)).toBeLessThan(0.7);
    expect(Math.abs(d - 50035.2401610371)).toBeGreaterThan(0.5);
  });

  it('dopplerShiftHz: zero or negative carrier and non-finite range rate throw', () => {
    expect(() => dopplerShiftHz({ carrierHz: 0, rangeRateMPerS: 1 })).toThrow(RftkDomainError);
    expect(() => dopplerShiftHz({ carrierHz: 1e9, rangeRateMPerS: Number.NaN })).toThrow(RftkDomainError);
    expect(() => dopplerShiftHz({ carrierHz: 1e9, rangeRateMPerS: Number.POSITIVE_INFINITY })).toThrow(RftkDomainError);
  });
});
