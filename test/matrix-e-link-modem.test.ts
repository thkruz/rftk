import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  carsonBandwidthHz,
  dopplerRateHzPerS,
  dopplerShiftHz,
  equivalentNoiseFluxDensityDbwM2Hz,
  FM_CONVENTIONAL_THRESHOLD_CN_DB,
  fdmFmLoadingFactor,
  fdmFmPeakDeviationHz,
  fdmFmSnrDb,
  fmAboveThreshold,
  imageRejectionRatioDb,
  isotropicApertureAreaDbM2,
  mixerProductFrequenciesHz,
  mixerSpurTable,
  RftkDomainError,
  relativisticDopplerShiftHz,
  transponderCarrierLevelDb,
  transponderEqualCarrierLevelDb,
  twoWayDopplerShiftHz,
  uplinkCarrierToNoiseDensityFromPfdDbHz,
} from '../src';

interface Json {
  mixerLines: { loHz: number; rfHz: number; linesByMaxOrder: Record<string, number[]> };
  irr: { gainImbalanceDb: number; phaseErrorRad: number; irrDb: number }[];
  fm: {
    snr: {
      cnDb: number;
      rfBandwidthHz: number;
      testToneRmsDeviationHz: number;
      channelLowerHz: number;
      channelUpperHz: number;
      preEmphasisDb: number;
      weightingDb: number;
      snrEq1Db: number;
      snrEq2Db: number;
      snrEq3Db: number;
    }[];
    loading: { channels: number; loading: number }[];
    peak: { testToneRmsDeviationHz: number; peakToRmsDb: number; channels: number; peakDeviationHz: number }[];
    carson: { peakDeviationHz: number; maxModulatingFrequencyHz: number; bandwidthHz: number }[];
  };
  xpdr: {
    aperture: { frequencyHz: number; dbM2: number }[];
    uplink: { pfdDbwPerM2: number; gOverTDbPerK: number; frequencyHz: number; noiseFluxDbwM2Hz: number; cn0DbHz: number }[];
    equal: { saturationLevelDb: number; backoffDb: number; carriers: number; levelDb: number }[];
    unequal: { saturationLevelDb: number; backoffDb: number; otherCarrierLevelsDb: number[]; levelDb: number }[];
  };
  doppler: {
    shift: {
      carrierHz: number;
      rangeRateMPerS: number;
      oneWayHz: number;
      twoWayHz: number;
      oneWayFirstOrderHz: number;
    }[];
    rate: {
      carrierHz: number;
      rangeRateMPerS: number;
      rangeAccelerationMPerS2: number;
      oneWayHzPerS: number;
      twoWayHzPerS: number;
      oneWayFirstOrderHzPerS: number;
    }[];
  };
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/matrix-e-reference.json', import.meta.url), 'utf8')) as Json;
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('Matrix E mixer products and image rejection (NAWCWD TP 8347 frequency plan, FFT and time-domain references)', () => {
  it('mixerProductFrequenciesHz gives the 2.5 GHz IF of the TP 8347 example (8.5 GHz RF, 6 GHz LO) and its 2 LO - RF response at 9.5 GHz', () => {
    expect(mixerProductFrequenciesHz({ m: 1, n: 1, loHz: 6e9, rfHz: 8.5e9 }).differenceHz).toBe(2.5e9);
    expect(mixerProductFrequenciesHz({ m: 2, n: 1, loHz: 6e9, rfHz: 9.5e9 }).differenceHz).toBe(2.5e9);
  });
  it('mixerSpurTable lists exactly the lines that numpy.fft finds in a polynomial nonlinearity of two tones, for orders 2, 3, 5 and 6', () => {
    const r = ref.mixerLines;
    for (const [order, lines] of Object.entries(r.linesByMaxOrder) as [string, number[]][]) {
      const set = new Set(
        mixerSpurTable({ loHz: r.loHz, rfHz: r.rfHz, maxOrder: Number(order) })
          .map((s) => s.frequencyHz)
          .filter((f) => f > 0),
      );
      expect([...set].sort((a, b) => a - b)).toEqual(lines);
    }
  });
  it('mixerSpurTable tags each line with its harmonic numbers, filters by band and sorts by frequency', () => {
    const t = mixerSpurTable({ loHz: 6e9, rfHz: 8.5e9, maxOrder: 3, minHz: 2.4e9, maxHz: 2.6e9 });
    expect(t.map((s) => [s.m, s.n, s.kind])).toEqual([[1, 1, 'difference']]);
    const all = mixerSpurTable({ loHz: 6e9, rfHz: 8.5e9, maxOrder: 4 });
    for (let i = 1; i < all.length; i++)
      expect((all[i] as { frequencyHz: number }).frequencyHz).toBeGreaterThanOrEqual((all[i - 1] as { frequencyHz: number }).frequencyHz);
  });
  it('imageRejectionRatioDb matches a time-domain I/Q mixer simulation within 1e-9 dB, and is infinite for a perfect mixer', () => {
    for (const c of ref.irr) {
      expect(
        Math.abs(imageRejectionRatioDb({ gainImbalanceDb: c.gainImbalanceDb, phaseErrorRad: c.phaseErrorRad }) - c.irrDb),
      ).toBeLessThan(1e-9);
    }
    expect(imageRejectionRatioDb({ gainImbalanceDb: 0, phaseErrorRad: 0 })).toBe(Number.POSITIVE_INFINITY);
    expect(() => imageRejectionRatioDb({ gainImbalanceDb: 0, phaseErrorRad: 2 })).toThrow(RftkDomainError);
  });
});

describe('Matrix E analog FM (ITU Handbook on Satellite Communications, FSS, 4.1.1)', () => {
  it('fdmFmSnrDb equals eq. (1) and eq. (2) of the reference, and eq. (3) when the channel is narrow against its mid-frequency', () => {
    for (const c of ref.fm.snr) {
      const v = fdmFmSnrDb({
        cnDb: c.cnDb,
        rfBandwidthHz: c.rfBandwidthHz,
        testToneRmsDeviationHz: c.testToneRmsDeviationHz,
        channelLowerHz: c.channelLowerHz,
        channelUpperHz: c.channelUpperHz,
        preEmphasisDb: c.preEmphasisDb,
        weightingDb: c.weightingDb,
      });
      expect(Math.abs(v - c.snrEq1Db)).toBeLessThan(1e-9);
      expect(Math.abs(v - c.snrEq2Db)).toBeLessThan(1e-9);
    }
    // f_m > 4 b: eq. (3) agrees with eq. (1) to 1e-6 dB for the 3.1 kHz channel at 2.2 MHz (the first and third cases).
    const first = ref.fm.snr[0];
    if (!first) throw new Error('reference has no fm.snr case');
    expect(Math.abs(first.snrEq1Db - first.snrEq3Db)).toBeLessThan(1e-6);
  });
  it('fdmFmLoadingFactor follows eqs. (6) and (7) with the step at 240 channels as printed', () => {
    for (const c of ref.fm.loading) expect(rel(fdmFmLoadingFactor({ channels: c.channels }), c.loading)).toBeLessThan(1e-12);
    expect(fdmFmLoadingFactor({ channels: 240 })).toBeGreaterThan(fdmFmLoadingFactor({ channels: 239 }));
    expect(() => fdmFmLoadingFactor({ channels: 12.5 })).toThrow(RftkDomainError);
  });
  it('fdmFmPeakDeviationHz is test-tone deviation x peak-to-r.m.s. factor x loading factor (eq. 5)', () => {
    for (const c of ref.fm.peak) {
      expect(
        rel(
          fdmFmPeakDeviationHz({ testToneRmsDeviationHz: c.testToneRmsDeviationHz, peakToRmsDb: c.peakToRmsDb, channels: c.channels }),
          c.peakDeviationHz,
        ),
      ).toBeLessThan(1e-12);
    }
    // printed: 13 dB gives g = 4.47, 10 dB gives 3.16 (tolerance: the print has three digits).
    expect(
      Math.abs(
        fdmFmPeakDeviationHz({ testToneRmsDeviationHz: 1, peakToRmsDb: 13, channels: 240 }) / fdmFmLoadingFactor({ channels: 240 }) - 4.47,
      ),
    ).toBeLessThan(0.005);
    expect(
      Math.abs(
        fdmFmPeakDeviationHz({ testToneRmsDeviationHz: 1, peakToRmsDb: 10, channels: 240 }) / fdmFmLoadingFactor({ channels: 240 }) - 3.16,
      ),
    ).toBeLessThan(0.005);
  });
  it('carsonBandwidthHz is 2 (peak deviation + top modulating frequency)', () => {
    for (const c of ref.fm.carson)
      expect(carsonBandwidthHz({ peakDeviationHz: c.peakDeviationHz, maxModulatingFrequencyHz: c.maxModulatingFrequencyHz })).toBe(
        c.bandwidthHz,
      );
  });
  it('the conventional FM threshold is C/N = 10 dB and a threshold-extension demodulator about 3 dB lower', () => {
    expect(FM_CONVENTIONAL_THRESHOLD_CN_DB).toBe(10);
    expect(fmAboveThreshold({ cnDb: 10 })).toBe(true);
    expect(fmAboveThreshold({ cnDb: 9.9 })).toBe(false);
    expect(fmAboveThreshold({ cnDb: 7, thresholdExtensionDb: 3 })).toBe(true);
  });
});

describe('Matrix E transponder uplink and carrier sharing (ITU Handbook FSS 2.3.3, 2.3.4.5, Annex AN2.1)', () => {
  it('isotropicApertureAreaDbM2 gives the printed -37.0 dB(m^2) at 6 GHz and -44.37 at 14 GHz (the Handbook rounds c to 3e8) and the exact reference', () => {
    for (const c of ref.xpdr.aperture)
      expect(Math.abs(isotropicApertureAreaDbM2({ frequencyHz: c.frequencyHz }) - c.dbM2)).toBeLessThan(1e-12);
    expect(Math.abs(isotropicApertureAreaDbM2({ frequencyHz: 6e9 }) + 37.0)).toBeLessThan(0.05);
    // c = 3e8 in the print versus 299792458: 20 log10 ratio = 0.012 dB, so 0.015 dB.
    expect(Math.abs(isotropicApertureAreaDbM2({ frequencyHz: 14e9 }) + 44.37)).toBeLessThan(0.015);
  });
  it('uplinkCarrierToNoiseDensityFromPfdDbHz reproduces the INTELSAT VI worked uplink (C/T -124.3 dBW/K, C/N0 104.3 dB-Hz, C/N 26.2 dB)', () => {
    // SFD -67.1 dBW/m^2 less 11.0 dB input back-off, G/T -9.2 dB/K, 6 GHz; 10 log b = 78.1 dB-Hz.
    const cn0 = uplinkCarrierToNoiseDensityFromPfdDbHz({ pfdDbwPerM2: -67.1 - 11.0, gOverTDbPerK: -9.2, frequencyHz: 6e9 });
    // the print has one decimal and uses 228.6 and c = 3e8: 0.05 dB for the digits plus 0.0245 dB for the aperture at 6 GHz.
    expect(Math.abs(cn0 - 104.3)).toBeLessThan(0.08);
    expect(Math.abs(cn0 - 78.1 - 26.2)).toBeLessThan(0.08);
  });
  it('uplinkCarrierToNoiseDensityFromPfdDbHz and equivalentNoiseFluxDensityDbwM2Hz match the reference arithmetic', () => {
    for (const c of ref.xpdr.uplink) {
      expect(
        Math.abs(equivalentNoiseFluxDensityDbwM2Hz({ gOverTDbPerK: c.gOverTDbPerK, frequencyHz: c.frequencyHz }) - c.noiseFluxDbwM2Hz),
      ).toBeLessThan(1e-10);
      expect(
        Math.abs(
          uplinkCarrierToNoiseDensityFromPfdDbHz({ pfdDbwPerM2: c.pfdDbwPerM2, gOverTDbPerK: c.gOverTDbPerK, frequencyHz: c.frequencyHz }) -
            c.cn0DbHz,
        ),
      ).toBeLessThan(1e-10);
    }
  });
  it('transponderEqualCarrierLevelDb is saturation - 10 log10 n - back-off (eqs. 37 and 39)', () => {
    for (const c of ref.xpdr.equal) {
      expect(
        Math.abs(
          transponderEqualCarrierLevelDb({ saturationLevelDb: c.saturationLevelDb, backoffDb: c.backoffDb, carriers: c.carriers }) -
            c.levelDb,
        ),
      ).toBeLessThan(1e-12);
    }
    expect(() => transponderEqualCarrierLevelDb({ saturationLevelDb: 0, backoffDb: -1, carriers: 2 })).toThrow(RftkDomainError);
  });
  it('transponderCarrierLevelDb subtracts the other carriers in linear power (eqs. 36 and 38) and reduces to the equal-carrier rule', () => {
    for (const c of ref.xpdr.unequal) {
      expect(
        Math.abs(
          transponderCarrierLevelDb({
            saturationLevelDb: c.saturationLevelDb,
            backoffDb: c.backoffDb,
            otherCarrierLevelsDb: c.otherCarrierLevelsDb,
          }) - c.levelDb,
        ),
      ).toBeLessThan(1e-10);
    }
    const eq = transponderEqualCarrierLevelDb({ saturationLevelDb: 40, backoffDb: 3, carriers: 4 });
    expect(
      Math.abs(transponderCarrierLevelDb({ saturationLevelDb: 40, backoffDb: 3, otherCarrierLevelsDb: [eq, eq, eq] }) - eq),
    ).toBeLessThan(1e-10);
    expect(() => transponderCarrierLevelDb({ saturationLevelDb: 0, backoffDb: 0, otherCarrierLevelsDb: [0] })).toThrow(RftkDomainError);
  });
});

describe('Matrix E Doppler beyond first order (NAWCWD TP 8347 2-6, mpmath 50-digit relativistic reference)', () => {
  it('relativisticDopplerShiftHz and twoWayDopplerShiftHz match the 50-digit exact forms', () => {
    for (const c of ref.doppler.shift) {
      const one = relativisticDopplerShiftHz({ carrierHz: c.carrierHz, rangeRateMPerS: c.rangeRateMPerS });
      const two = twoWayDopplerShiftHz({ carrierHz: c.carrierHz, rangeRateMPerS: c.rangeRateMPerS, relativistic: true });
      // Rearranged to avoid cancellation: a few ulp (1e-15 relative); 1e-12 allowed.
      expect(rel(one, c.oneWayHz)).toBeLessThan(1e-12);
      expect(rel(two, c.twoWayHz)).toBeLessThan(1e-12);
    }
  });
  it('the first-order forms are -f v / c one way and -2 f v / c two way; 10 GHz gives 67 Hz per m/s two way as TP 8347 prints', () => {
    for (const c of ref.doppler.shift) {
      expect(rel(dopplerShiftHz({ carrierHz: c.carrierHz, rangeRateMPerS: c.rangeRateMPerS }), c.oneWayFirstOrderHz)).toBeLessThan(1e-12);
      expect(
        rel(twoWayDopplerShiftHz({ carrierHz: c.carrierHz, rangeRateMPerS: c.rangeRateMPerS }), 2 * c.oneWayFirstOrderHz),
      ).toBeLessThan(1e-12);
    }
    // print is rounded to whole Hz per m/s: 0.5.
    expect(Math.abs(-twoWayDopplerShiftHz({ carrierHz: 10e9, rangeRateMPerS: 1 }) - 67)).toBeLessThan(0.5);
  });
  it('the relativistic one-way shift differs from first order by about v / (2 c) in relative terms (1.7e-5 at 10 km/s)', () => {
    const e = Math.abs(
      relativisticDopplerShiftHz({ carrierHz: 1e9, rangeRateMPerS: 1e4 }) / dopplerShiftHz({ carrierHz: 1e9, rangeRateMPerS: 1e4 }) - 1,
    );
    expect(Math.abs(e - 1e4 / (2 * 299792458))).toBeLessThan(1e-9);
  });
  it('dopplerRateHzPerS matches the numerical derivative of the exact shift (mp.diff) and the first-order rate', () => {
    for (const c of ref.doppler.rate) {
      const base = {
        carrierHz: c.carrierHz,
        rangeAccelerationMPerS2: c.rangeAccelerationMPerS2,
        rangeRateMPerS: c.rangeRateMPerS,
        relativistic: true,
      };
      expect(rel(dopplerRateHzPerS(base), c.oneWayHzPerS)).toBeLessThan(1e-10);
      expect(rel(dopplerRateHzPerS({ ...base, twoWay: true }), c.twoWayHzPerS)).toBeLessThan(1e-10);
      expect(
        rel(dopplerRateHzPerS({ carrierHz: c.carrierHz, rangeAccelerationMPerS2: c.rangeAccelerationMPerS2 }), c.oneWayFirstOrderHzPerS),
      ).toBeLessThan(1e-12);
    }
  });
  it('Doppler functions refuse a range rate at or above the speed of light', () => {
    expect(() => relativisticDopplerShiftHz({ carrierHz: 1e9, rangeRateMPerS: 299792458 })).toThrow(RftkDomainError);
    expect(() => twoWayDopplerShiftHz({ carrierHz: 1e9, rangeRateMPerS: -3e8 })).toThrow(RftkDomainError);
  });
});
