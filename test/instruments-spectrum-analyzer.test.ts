import { describe, expect, it } from 'vitest';
import {
  analyzerNoiseFloorDbm,
  channelPowerDbm,
  detectorNoiseBiasDb,
  displayedAverageNoiseLevelDbm,
  GAUSSIAN_RBW_ENBW_FACTOR,
  gaussianRbwNoiseBandwidthHz,
  gaussianRbwSignalReadingDbm,
  LOG_DETECTED_NOISE_BIAS_DB,
  LOG_DETECTED_NOISE_STD_DB,
  logDetectedNoiseStdDb,
  noiseDensityFromReadingDbmPerHz,
  RftkDomainError,
} from '../src';
import { erfc, normalIntervalProbability, normalUpperTail } from '../src/instruments/special';

// Evidence classes in names: [analytical] independent closed form or numerical integral written in the test;
// [published] a printed table value; [regression] equivalence with the SignalRange function it replaces.
// The Keysight AN 150 record in the HQ library is marked aiProcessing "excluded", so no value here is cited to it.

/** Composite Simpson rule on [a, b] with n (even) panels: an integrator independent of the code under test. */
function simpson(f: (x: number) => number, a: number, b: number, n: number): number {
  const h = (b - a) / n;
  let s = f(a) + f(b);
  for (let i = 1; i < n; i += 1) s += f(a + i * h) * (i % 2 === 1 ? 4 : 2);
  return (s * h) / 3;
}

const DB = 10 * Math.LOG10E;

/**
 * E[g(10 log10 X)] for X with CDF F(x) = (1 - e^-x)^M, by x = e^u: density in u is M e^(u - e^u) (1 - e^-e^u)^(M-1).
 * Simpson over u in [-40, 6]: the tails beyond contribute < 1e-15.
 */
function expectation(m: number, g: (db: number) => number): number {
  const pdf = (u: number) => {
    const x = Math.exp(u);
    return m * x * Math.exp(-x) * (1 - Math.exp(-x)) ** (m - 1);
  };
  return simpson((u) => g(DB * u) * pdf(u), -40, 6, 20000);
}

describe('[analytical] Gaussian RBW noise bandwidth', () => {
  it('ENBW/RBW equals the integral of the power response exp(-4 ln2 f^2 / RBW^2) over frequency', () => {
    const rbw = 1000;
    const enbw = simpson((f) => Math.exp((-4 * Math.LN2 * f * f) / (rbw * rbw)), -12 * rbw, 12 * rbw, 24000);
    // Simpson error on a smooth Gaussian over 24000 panels is far below 1e-12; the tail beyond 12 RBW is exp(-576).
    expect(GAUSSIAN_RBW_ENBW_FACTOR * rbw).toBeCloseTo(enbw, 9);
    expect(gaussianRbwNoiseBandwidthHz(10e3)).toBeCloseTo(10e3 * 1.06447, 1);
  });
  it('rejects non-positive RBW', () => {
    expect(() => gaussianRbwNoiseBandwidthHz(0)).toThrow(RftkDomainError);
    expect(() => gaussianRbwNoiseBandwidthHz(-1)).toThrow(RftkDomainError);
    expect(() => gaussianRbwNoiseBandwidthHz(Number.NaN)).toThrow(RftkDomainError);
  });
});

describe('[analytical] analyzer noise floor kT0 B + NF', () => {
  // Expected values from python: 10 log10(1.380649e-23 * 290 * B) + 30 + NF.
  it('1 Hz, NF 0: -173.9752 dBm', () => {
    expect(analyzerNoiseFloorDbm({ noiseFigureDb: 0, noiseBandwidthHz: 1 })).toBeCloseTo(-173.975187, 5);
  });
  it('10 kHz RBW Gaussian ENBW, NF 22: -111.70387 dBm', () => {
    const enbw = gaussianRbwNoiseBandwidthHz(10e3);
    expect(analyzerNoiseFloorDbm({ noiseFigureDb: 22, noiseBandwidthHz: enbw })).toBeCloseTo(-111.703865, 5);
  });
  it('mutation: 10 log (not 20 log) in bandwidth and dBm (not dBW) offset', () => {
    const a = analyzerNoiseFloorDbm({ noiseFigureDb: 0, noiseBandwidthHz: 1 });
    const b = analyzerNoiseFloorDbm({ noiseFigureDb: 0, noiseBandwidthHz: 100 });
    expect(b - a).toBeCloseTo(20, 9); // 100x bandwidth = +20 dB; a 20 log mutant gives +40
    expect(a).toBeGreaterThan(-175); // a dBW mutant gives -203.98
  });
  it('NF adds dB for dB; temperature scales 10 log T', () => {
    const base = analyzerNoiseFloorDbm({ noiseFigureDb: 0, noiseBandwidthHz: 1e3 });
    expect(analyzerNoiseFloorDbm({ noiseFigureDb: 7, noiseBandwidthHz: 1e3 }) - base).toBeCloseTo(7, 9);
    expect(analyzerNoiseFloorDbm({ noiseFigureDb: 0, noiseBandwidthHz: 1e3, temperatureK: 580 }) - base).toBeCloseTo(10 * Math.log10(2), 9);
  });
  it('validates inputs', () => {
    expect(() => analyzerNoiseFloorDbm({ noiseFigureDb: -1, noiseBandwidthHz: 1 })).toThrow(RftkDomainError);
    expect(() => analyzerNoiseFloorDbm({ noiseFigureDb: 0, noiseBandwidthHz: 0 })).toThrow(RftkDomainError);
    expect(() => analyzerNoiseFloorDbm({ noiseFigureDb: 0, noiseBandwidthHz: 1, temperatureK: 0 })).toThrow(RftkDomainError);
    expect(() => analyzerNoiseFloorDbm({ noiseFigureDb: Number.NaN, noiseBandwidthHz: 1 })).toThrow(RftkDomainError);
  });
});

describe('log-detected noise statistics', () => {
  it('[published] the Euler-Mascheroni constant 0.5772156649 (Abramowitz and Stegun, 1964, eq. 6.1.3) gives the -2.507 dB bias', () => {
    // 10 log10(e) = 4.342944819; times 0.5772156649 = 2.50680... Source constant has 10 printed digits: abs 1e-9 relative.
    expect(LOG_DETECTED_NOISE_BIAS_DB).toBeCloseTo(-4.342944819 * 0.5772156649, 7);
    expect(LOG_DETECTED_NOISE_BIAS_DB).toBeCloseTo(-2.5068, 3);
  });
  it('[analytical] numerical mean and standard deviation of 10 log10 X, X ~ Exp(1)', () => {
    const mean = expectation(1, (db) => db);
    const variance = expectation(1, (db) => (db - mean) ** 2);
    // Simpson with 20000 panels over u in [-40, 6]: error < 1e-9 dB.
    expect(mean).toBeCloseTo(LOG_DETECTED_NOISE_BIAS_DB, 7);
    expect(Math.sqrt(variance)).toBeCloseTo(LOG_DETECTED_NOISE_STD_DB, 7);
    expect(LOG_DETECTED_NOISE_STD_DB).toBeCloseTo(5.57, 3);
  });
  it('[regression] matches the -2.51 dB / 5.57 dB constants the SignalRange analyzer reference test uses (rounded to 0.01 dB)', () => {
    expect(Math.abs(LOG_DETECTED_NOISE_BIAS_DB - -2.51)).toBeLessThan(0.005);
    expect(Math.abs(LOG_DETECTED_NOISE_STD_DB - 5.57)).toBeLessThan(0.005);
  });
  it('[analytical] video averaging of N independent samples scales sigma by 1/sqrt(N) (sum of N iid in the log domain)', () => {
    expect(logDetectedNoiseStdDb(1)).toBe(LOG_DETECTED_NOISE_STD_DB);
    expect(logDetectedNoiseStdDb(100)).toBeCloseTo(LOG_DETECTED_NOISE_STD_DB / 10, 12);
    expect(() => logDetectedNoiseStdDb(0.5)).toThrow(RftkDomainError);
    expect(() => logDetectedNoiseStdDb(Number.NaN)).toThrow(RftkDomainError);
  });
});

describe('[analytical] detector bias of noise', () => {
  it('sample and log-average read -2.507 dB; power-average reads 0 dB', () => {
    expect(detectorNoiseBiasDb({ detector: 'sample' })).toBe(LOG_DETECTED_NOISE_BIAS_DB);
    expect(detectorNoiseBiasDb({ detector: 'log-average' })).toBe(LOG_DETECTED_NOISE_BIAS_DB);
    expect(detectorNoiseBiasDb({ detector: 'power-average' })).toBe(0);
  });
  it('peak over integer M equals the exact alternating binomial sum -10 log10(e)(gamma + sum (-1)^(k+1) C(M,k) ln k)', () => {
    const gamma = 0.5772156649015329;
    // E ln max = integral of ln x times sum_k (-1)^(k+1) C(M,k) k e^(-kx), and the integral of ln x k e^(-kx) is -(gamma + ln k).
    const exact = (m: number) => {
      let c = 1;
      let acc = 0;
      for (let k = 1; k <= m; k += 1) {
        c = (c * (m - k + 1)) / k;
        acc += (k % 2 === 1 ? 1 : -1) * c * Math.log(k);
      }
      return -DB * (gamma + acc);
    };
    // Binomial cancellation in doubles at M <= 20 costs about 1e-9 absolute.
    for (const m of [1, 2, 3, 5, 10, 20]) {
      expect(detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: m })).toBeCloseTo(exact(m), 6);
    }
  });
  it('[analytical] peak with M = 2 has the closed form 10 log10(e)(ln 2 - gamma)', () => {
    // M = 2: -(gamma + 2 ln 1 - ln 2) = ln 2 - gamma = 0.1159315.
    expect(detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: 2 })).toBeCloseTo(DB * (Math.LN2 - 0.5772156649015329), 7);
  });
  it('peak with fractional and large M is monotonic and continuous', () => {
    const b = (m: number) => detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: m });
    expect(b(2.5)).toBeGreaterThan(b(2));
    expect(b(2.5)).toBeLessThan(b(3));
    expect(b(300)).toBeGreaterThan(b(10));
  });
  it('mutation: peak bias grows with bins and exceeds the sample bias; a sign-flip would fail the first', () => {
    expect(detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: 1 })).toBeCloseTo(LOG_DETECTED_NOISE_BIAS_DB, 6);
    expect(detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: 10 })).toBeGreaterThan(
      detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: 2 }),
    );
    expect(detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: 1000 })).toBeGreaterThan(0);
  });
  it('rejects peak with fewer than one bin and unknown detectors', () => {
    expect(() => detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: 0.5 })).toThrow(RftkDomainError);
    expect(() => detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: Number.POSITIVE_INFINITY })).toThrow(RftkDomainError);
    expect(() => detectorNoiseBiasDb({ detector: 'quasi' as never })).toThrow(RftkDomainError);
  });
  it('displayed average noise level = floor + bias; noise-marker density inverts it', () => {
    const enbw = gaussianRbwNoiseBandwidthHz(1e3);
    const floor = analyzerNoiseFloorDbm({ noiseFigureDb: 22, noiseBandwidthHz: enbw });
    const shown = displayedAverageNoiseLevelDbm({ noiseFigureDb: 22, noiseBandwidthHz: enbw, detector: 'log-average' });
    expect(shown - floor).toBeCloseTo(-2.5068, 3);
    // Density of the true noise: floor - 10 log(ENBW) = kT0 + NF = -173.975 + 22 dBm/Hz.
    expect(noiseDensityFromReadingDbmPerHz({ readingDbm: shown, noiseBandwidthHz: enbw, detector: 'log-average' })).toBeCloseTo(
      -173.975187 + 22,
      5,
    );
  });
});

describe('[analytical] channel power from bins', () => {
  it('N equal bins one ENBW apart sum to N times the bin power', () => {
    const p = channelPowerDbm({ binPowersDbm: Array(10).fill(-50), binSpacingHz: 1000, noiseBandwidthHz: 1000 });
    expect(p).toBeCloseTo(-40, 9);
  });
  it('bins closer than the ENBW are overlapped: spacing = ENBW / 2 halves the sum (-3.0103 dB)', () => {
    const p = channelPowerDbm({ binPowersDbm: Array(10).fill(-50), binSpacingHz: 500, noiseBandwidthHz: 1000 });
    expect(p).toBeCloseTo(-40 + 10 * Math.log10(0.5), 9);
  });
  it('mutation: summing in dB or in dBW offsets would fail; unequal bins add in linear power', () => {
    expect(channelPowerDbm({ binPowersDbm: [-30, -30], binSpacingHz: 10, noiseBandwidthHz: 10 })).toBeCloseTo(-30 + 3.0103, 4);
    expect(channelPowerDbm({ binPowersDbm: [-30, -40], binSpacingHz: 10, noiseBandwidthHz: 10 })).toBeCloseTo(
      10 * Math.log10(1e-3 + 1e-4),
      9,
    );
  });
  it('recovers the total power of a rectangular signal swept through a Gaussian RBW (Riemann sum of the smoothed spectrum)', () => {
    // Signal power -20 dBm over 5 kHz flat, RBW 1 kHz. Reading per bin from the filter integral, written here by
    // Simpson integration of the rectangular density times the filter power response (independent of the library).
    const rbw = 1000;
    const bandwidth = 5000;
    const signalMw = 10 ** (-20 / 10);
    const enbw = rbw * Math.sqrt(Math.PI / (4 * Math.LN2));
    const spacing = rbw / 4;
    const bins: number[] = [];
    for (let f = -8000; f <= 8000; f += spacing) {
      const reading =
        simpson((g) => Math.exp((-4 * Math.LN2 * (f - g) * (f - g)) / (rbw * rbw)), -bandwidth / 2, bandwidth / 2, 2000) *
        (signalMw / bandwidth);
      bins.push(10 * Math.log10(reading));
    }
    // Poisson-summation aliasing at spacing RBW/4 is below exp(-50); the +/-8 kHz span truncates the Gaussian skirt
    // beyond 5.5 kHz at 4.7 sigma_f... tolerance 1e-4 dB covers the truncated tail (Q(5.3) ~ 6e-8 of power).
    expect(channelPowerDbm({ binPowersDbm: bins, binSpacingHz: spacing, noiseBandwidthHz: enbw })).toBeCloseTo(-20, 4);
  });
  it('validates inputs', () => {
    expect(() => channelPowerDbm({ binPowersDbm: [], binSpacingHz: 1, noiseBandwidthHz: 1 })).toThrow(RftkDomainError);
    expect(() => channelPowerDbm({ binPowersDbm: [-50, Number.NaN], binSpacingHz: 1, noiseBandwidthHz: 1 })).toThrow(RftkDomainError);
    expect(() => channelPowerDbm({ binPowersDbm: [-50], binSpacingHz: 0, noiseBandwidthHz: 1 })).toThrow(RftkDomainError);
    expect(() => channelPowerDbm({ binPowersDbm: [-50], binSpacingHz: 1, noiseBandwidthHz: -1 })).toThrow(RftkDomainError);
  });
});

describe('Gaussian RBW reading of a signal', () => {
  it('[analytical] a CW line: -3.0103 dB at RBW/2 and -12.0412 dB at RBW (response 2^(-4 (f/RBW)^2))', () => {
    const r = (offsetHz: number) => gaussianRbwSignalReadingDbm({ signalPowerDbm: -50, occupiedBandwidthHz: 0, rbwHz: 10e3, offsetHz });
    expect(r(0)).toBe(-50);
    expect(r(5e3)).toBeCloseTo(-50 - 10 * Math.log10(2), 9);
    expect(r(10e3)).toBeCloseTo(-50 - 10 * Math.log10(16), 9);
    expect(r(-10e3)).toBeCloseTo(r(10e3), 12);
  });
  it('[analytical] a flat signal narrower than the RBW reads its full power; one far wider reads power x ENBW / bandwidth', () => {
    const rbw = 10e3;
    const enbw = rbw * GAUSSIAN_RBW_ENBW_FACTOR;
    // B = RBW/1000: loss is 1 - (B/sigma)^2 / 24 -> 4.7e-8 relative, i.e. < 1e-6 dB.
    expect(gaussianRbwSignalReadingDbm({ signalPowerDbm: -30, occupiedBandwidthHz: rbw / 1000, rbwHz: rbw })).toBeCloseTo(-30, 5);
    // B = 200 RBW: centre of the rectangle; edge effects exp(-(100 RBW)^2 ...) vanish.
    expect(gaussianRbwSignalReadingDbm({ signalPowerDbm: -30, occupiedBandwidthHz: 200 * rbw, rbwHz: rbw })).toBeCloseTo(
      -30 + 10 * Math.log10(enbw / (200 * rbw)),
      9,
    );
  });
  it('[analytical] matches direct numerical integration of the rectangle through the filter, centred and at 3 RBW offset', () => {
    const rbw = 1000;
    const bandwidth = 1500;
    for (const offset of [0, 400, 3000, 6000]) {
      const dens = 1 / bandwidth;
      const mw =
        simpson((g) => Math.exp((-4 * Math.LN2 * (offset - g) * (offset - g)) / (rbw * rbw)), -bandwidth / 2, bandwidth / 2, 4000) * dens;
      const got = gaussianRbwSignalReadingDbm({ signalPowerDbm: 0, occupiedBandwidthHz: bandwidth, rbwHz: rbw, offsetHz: offset });
      // Tail values (offset 6 kHz: reading ~ 1e-9 of peak) keep relative accuracy because the tail is built from erfc.
      expect(got).toBeCloseTo(10 * Math.log10(mw), 6);
    }
  });
  it('[analytical] limits join continuously: width -> 0 matches the CW value', () => {
    const cw = gaussianRbwSignalReadingDbm({ signalPowerDbm: 0, occupiedBandwidthHz: 0, rbwHz: 1000, offsetHz: 700 });
    const tiny = gaussianRbwSignalReadingDbm({ signalPowerDbm: 0, occupiedBandwidthHz: 1e-3, rbwHz: 1000, offsetHz: 700 });
    expect(tiny).toBeCloseTo(cw, 5);
  });
  it('mutation: narrower RBW lowers a wide signal by 10 log (not 20 log) of the RBW ratio', () => {
    const wide = (rbwHz: number) => gaussianRbwSignalReadingDbm({ signalPowerDbm: 0, occupiedBandwidthHz: 1e6, rbwHz });
    expect(wide(1e3) - wide(1e4)).toBeCloseTo(-10, 9);
  });
  it('validates inputs', () => {
    expect(() => gaussianRbwSignalReadingDbm({ signalPowerDbm: 0, occupiedBandwidthHz: -1, rbwHz: 1 })).toThrow(RftkDomainError);
    expect(() => gaussianRbwSignalReadingDbm({ signalPowerDbm: 0, occupiedBandwidthHz: 1, rbwHz: 0 })).toThrow(RftkDomainError);
    expect(() => gaussianRbwSignalReadingDbm({ signalPowerDbm: Number.NaN, occupiedBandwidthHz: 1, rbwHz: 1 })).toThrow(RftkDomainError);
    expect(() =>
      gaussianRbwSignalReadingDbm({ signalPowerDbm: 0, occupiedBandwidthHz: 1, rbwHz: 1, offsetHz: Number.POSITIVE_INFINITY }),
    ).toThrow(RftkDomainError);
  });
});

describe('erfc and normal tails (module-private helper)', () => {
  it('[published] Phi(1), Phi(2), Phi(3) from Abramowitz and Stegun (1964) Table 26.1, 7 printed decimals', () => {
    // Printed to 7 decimals: abs tolerance 5e-8 (half a unit in the last place) plus 1e-9 float allowance.
    expect(1 - normalUpperTail(1)).toBeCloseTo(0.8413447, 7);
    expect(1 - normalUpperTail(2)).toBeCloseTo(0.9772499, 7);
    expect(1 - normalUpperTail(3)).toBeCloseTo(0.9986501, 7);
  });
  it('[published] erf(1) = 0.8427007929 (A&S Table 7.1, 10 decimals) and erfc(3) = 2.209049699858544e-5 (series check across the 2.5 branch)', () => {
    expect(1 - erfc(1)).toBeCloseTo(0.8427007929, 9);
    // erfc(3) = 2.209049699858544e-5 is the value printed in A&S Table 7.1 (to 9 significant figures: 2.20904970e-5).
    expect(erfc(3) / 2.2090497e-5).toBeCloseTo(1, 7);
    expect(erfc(-1) + erfc(1)).toBeCloseTo(2, 14);
  });
  it('[analytical] both branches agree across x = 2.5', () => {
    // erfc(2.4999999) vs erfc(2.5000001): derivative is -2/sqrt(pi) exp(-6.25) = -2.17e-3 per unit; step 2e-7 -> 4.3e-10.
    const jump = erfc(2.4999999) - erfc(2.5000001);
    expect(jump).toBeCloseTo((2 / Math.sqrt(Math.PI)) * Math.exp(-6.25) * 2e-7, 12);
  });
  it('[analytical] interval probability is symmetric and sums to one', () => {
    expect(normalIntervalProbability(-1, 1)).toBeCloseTo(0.6826894921, 9);
    expect(normalIntervalProbability(-40, 40)).toBeCloseTo(1, 14);
    expect(normalIntervalProbability(2, 3)).toBeCloseTo(normalIntervalProbability(-3, -2), 15);
  });
  it('[analytical] input guards: NaN erfc and an interval with lo > hi or NaN bounds throw RangeError; infinite bounds are the limits', () => {
    expect(() => erfc(Number.NaN)).toThrow(RangeError);
    expect(() => normalIntervalProbability(1, 0)).toThrow(RangeError);
    expect(() => normalIntervalProbability(Number.NaN, 1)).toThrow(RangeError);
    expect(() => normalIntervalProbability(0, Number.NaN)).toThrow(RangeError);
    expect(erfc(Number.POSITIVE_INFINITY)).toBe(0);
    expect(erfc(Number.NEGATIVE_INFINITY)).toBe(2);
    expect(normalIntervalProbability(Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(1);
    expect(normalIntervalProbability(0.5, 0.5)).toBe(0);
  });
});
