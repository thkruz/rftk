import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import * as rf from '../src';
import type { EvidenceClass, Tolerance } from '../validation/lib/fixtures';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('fundamentals');
afterAll(() => rec.flush());

// Expected values computed independently with mpmath at 40 digits (validation/benchmarks/fundamentals.py),
// not with rftk. Tolerance: double precision of a short closed-form chain (< 1e-12 relative).
const TIGHT: Tolerance = { abs: 1e-10, rel: 1e-12, why: 'closed form, independent 40-digit mpmath reference' };
function bench(
  id: string,
  model: string,
  output: string,
  unit: string,
  expected: number,
  actual: number,
  evidence: EvidenceClass = 'independent-benchmark',
) {
  rec.check({
    caseId: id,
    model,
    output,
    unit,
    sourceId: 'rftk-mpmath-benchmarks',
    edition: 'validation/benchmarks/fundamentals.py@1',
    locator: id,
    inputKey: id,
    evidence,
    expected,
    actual,
    tol: TIGHT,
  });
}

describe('independent benchmarks', () => {
  it('FSPL: 4 GHz at 35,786 km in vacuum = 195.5632462 dB (HQ README; mpmath 195.5632462003662)', () => {
    bench(
      'FUND-FSPL-01',
      'FUND-FSPL',
      'fsplDb',
      'dB',
      195.5632462003662,
      rf.freeSpacePathLossDb({ distanceM: 35_786_000, frequencyHz: 4e9 }),
    );
  });
  it('mismatch: 75 ohm resistive load on lossless 50 ohm line (HQ concepts/standing-wave-ratio.md, NEETS 10 ch. 3)', () => {
    const m = rf.mismatchForResistiveLoad({ loadOhms: 75, characteristicOhms: 50 });
    bench('FUND-MISMATCH-01:gamma', 'FUND-MISMATCH', 'gamma', '1', 0.2, m.reflectionCoefficient);
    bench('FUND-MISMATCH-01:fraction', 'FUND-MISMATCH', 'reflectedFraction', '1', 0.04, m.reflectedPowerFraction);
    bench('FUND-MISMATCH-01:vswr', 'FUND-MISMATCH', 'vswr', '1', 1.5, m.vswr);
  });
  it('Boltzmann in dB and kTB at 290 K, 1 MHz', () => {
    bench('NOISE-K-01', 'NOISE-THERMAL', 'kDb', 'dBW/K/Hz', -228.59916717321767, rf.BOLTZMANN_DBW_PER_K_HZ);
    bench(
      'NOISE-KTB-01',
      'NOISE-THERMAL',
      'kTB',
      'dBm',
      -113.9751871942281,
      rf.wattsToDbm(rf.thermalNoisePowerW({ temperatureK: 290, bandwidthHz: 1e6 })),
    );
  });
  it('noise figure 0.8 dB = 58.6566860390497 K', () => {
    bench('NOISE-NF-01', 'NOISE-NF', 'Te', 'K', 58.65668603904974, rf.noiseFigureDbToTemperatureK(0.8));
  });
  it('cascades: 1 dB feed at 290 K before a 50 K LNA; three-stage receiver', () => {
    const feed = { gainDb: -1, noiseTemperatureK: rf.passiveLossNoiseTemperatureK({ lossDb: 1, physicalTemperatureK: 290 }) };
    bench(
      'NOISE-CASCADE-01',
      'NOISE-CASCADE',
      'Te',
      'K',
      138.03464001001686,
      rf.cascadeNoise([feed, { gainDb: 60, noiseTemperatureK: 50 }]).noiseTemperatureK,
    );
    bench(
      'NOISE-CASCADE-02',
      'NOISE-CASCADE',
      'Te',
      'K',
      50.01102374467254,
      rf.cascadeNoise([
        { gainDb: 60, noiseTemperatureK: 50 },
        { gainDb: -7, noiseTemperatureK: 1000 },
        { gainDb: 30, noiseTemperatureK: 2000 },
      ]).noiseTemperatureK,
    );
  });
  it('interference combination 15 dB and 20 dB = 13.806689519339 dB', () => {
    bench('LINK-COMBINE-01', 'LINK-COMBINE', 'CNI', 'dB', 13.806689519339054, rf.combineCarrierToNoiseDb([15, 20]));
  });
  it('sky temperature through 3 dB of medium at 275 K over 2.7 K background', () => {
    bench(
      'NOISE-SKY-01',
      'NOISE-SKY',
      'Tsky',
      'K',
      138.52671628329375,
      rf.skyNoiseTemperatureK({ attenuationDb: 3, mediumTemperatureK: 275, backgroundTemperatureK: 2.7 }),
    );
  });
});

describe('analytical limits and properties', () => {
  it('FSPL: doubling distance or frequency adds 20 log10 2 = 6.0206 dB (seeded)', () => {
    fc.assert(
      fc.property(fc.double({ min: 1, max: 1e9, noNaN: true }), fc.double({ min: 1e6, max: 1e12, noNaN: true }), (d, f) => {
        const a = rf.freeSpacePathLossDb({ distanceM: d, frequencyHz: f });
        return (
          Math.abs(rf.freeSpacePathLossDb({ distanceM: 2 * d, frequencyHz: f }) - a - 20 * Math.log10(2)) < 1e-9 &&
          Math.abs(rf.freeSpacePathLossDb({ distanceM: d, frequencyHz: 2 * f }) - a - 20 * Math.log10(2)) < 1e-9
        );
      }),
      { seed: 51, numRuns: 300 },
    );
  });
  it('matched, open and short loads', () => {
    const matched = rf.mismatchForResistiveLoad({ loadOhms: 50, characteristicOhms: 50 });
    expect(matched).toMatchObject({ reflectionCoefficient: 0, vswr: 1, returnLossDb: Number.POSITIVE_INFINITY, mismatchLossDb: 0 });
    expect(rf.mismatchForResistiveLoad({ loadOhms: 0, characteristicOhms: 50 }).vswr).toBe(Number.POSITIVE_INFINITY);
    expect(rf.mismatchForResistiveLoad({ loadOhms: Number.POSITIVE_INFINITY, characteristicOhms: 50 }).mismatchLossDb).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(rf.reflectionFromVswr(1.5)).toBeCloseTo(0.2, 15);
  });
  it('power vs field ratios: 10 log vs 20 log', () => {
    expect(rf.powerRatioToDb(100)).toBe(20);
    expect(rf.fieldRatioToDb(100)).toBe(40);
    expect(rf.dbToPowerRatio(3)).toBeCloseTo(1.9952623149688795, 15);
    expect(rf.dbToFieldRatio(6)).toBeCloseTo(1.9952623149688795, 15);
    expect(rf.powerRatioToDb(0)).toBe(Number.NEGATIVE_INFINITY);
    expect(() => rf.powerRatioToDb(-1)).toThrow(rf.RftkDomainError);
  });
  it('dBm vs dBW: 1 W = 0 dBW = 30 dBm', () => {
    expect(rf.wattsToDbw(1)).toBe(0);
    expect(rf.wattsToDbm(1)).toBe(30);
    expect(rf.dbmToWatts(0)).toBeCloseTo(1e-3, 18);
    expect(rf.dbmToDbw(30)).toBe(0);
  });
  it('fixed C/N0: doubling noise bandwidth lowers C/N by 3.0103 dB; 1 dB more loss removes exactly 1 dB of C/N', () => {
    const cn0 = rf.carrierToNoiseDensityDbHz({ carrierDbw: -120, systemTemperatureK: 150 });
    const a = rf.carrierToNoiseDb({ cn0DbHz: cn0, noiseBandwidthHz: 1e6 });
    expect(a - rf.carrierToNoiseDb({ cn0DbHz: cn0, noiseBandwidthHz: 2e6 })).toBeCloseTo(10 * Math.log10(2), 12);
    const cn0Lossy = rf.carrierToNoiseDensityDbHz({ carrierDbw: -121, systemTemperatureK: 150 });
    expect(cn0 - cn0Lossy).toBeCloseTo(1, 12);
  });
  it('cascade ordering matters: LNA first beats lossy stage first', () => {
    const lna = { gainDb: 50, noiseTemperatureK: 50 };
    const loss = { gainDb: -3, noiseTemperatureK: rf.passiveLossNoiseTemperatureK({ lossDb: 3, physicalTemperatureK: 290 }) };
    expect(rf.cascadeNoise([lna, loss]).noiseTemperatureK).toBeLessThan(rf.cascadeNoise([loss, lna]).noiseTemperatureK);
  });
  it('zero-loss sky limit returns the background; infinite loss approaches the medium temperature', () => {
    expect(rf.skyNoiseTemperatureK({ attenuationDb: 0, mediumTemperatureK: 275, backgroundTemperatureK: 2.7 })).toBe(2.7);
    expect(rf.skyNoiseTemperatureK({ attenuationDb: 300, mediumTemperatureK: 275, backgroundTemperatureK: 2.7 })).toBeCloseTo(275, 9);
  });
  it('Doppler sign: approaching raises, receding lowers, stationary zero', () => {
    expect(rf.dopplerShiftHz({ carrierHz: 2.2e9, rangeRateMPerS: -7000 })).toBeGreaterThan(0);
    expect(rf.dopplerShiftHz({ carrierHz: 2.2e9, rangeRateMPerS: 7000 })).toBeLessThan(0);
    expect(rf.dopplerShiftHz({ carrierHz: 2.2e9, rangeRateMPerS: 0 })).toBe(-0);
  });
  it('invalid inputs throw', () => {
    expect(() => rf.freeSpacePathLossDb({ distanceM: 0, frequencyHz: 1e9 })).toThrow(rf.RftkDomainError);
    expect(() => rf.mismatchFromReflection(1.2)).toThrow(rf.RftkDomainError);
    expect(() => rf.cascadeNoise([])).toThrow(rf.RftkDomainError);
    expect(() => rf.carrierToNoiseDb({ cn0DbHz: 80, noiseBandwidthHz: 0 })).toThrow(rf.RftkDomainError);
  });
});
