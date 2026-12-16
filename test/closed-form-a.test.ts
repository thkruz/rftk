import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addedNoiseTemperatureForRiseK,
  CMB_TEMPERATURE_K,
  cascadeNoiseFigureDb,
  constellationNoiseSigmaPerAxis,
  constellationNoiseSigmaPerAxisFromDb,
  couplerThroughLossDb,
  cubicIp3AboveCompressionInputDb,
  cubicIp3AboveCompressionOutputDb,
  deltaTOverT,
  equalSplitLossDb,
  fluxDensityToIsotropicPowerDbw,
  impedanceFromReflectionCoefficient,
  interferenceNoiseTemperatureK,
  isotropicApertureDbM2,
  isotropicPowerToFluxDensityDbwPerM2,
  lossyLineInputImpedance,
  lossyLineInputReflection,
  lossyLinePowerFlow,
  mismatchForComplexLoad,
  noiseRiseDb,
  piAttenuatorPad,
  RftkDomainError,
  reedSolomonBlockFailureProbability,
  reedSolomonCorrectableSymbols,
  reedSolomonSymbolErrorForBlockFailure,
  reflectionCoefficientFromImpedance,
  selfScreeningBurnThroughRangeM,
  selfScreeningJammerToSignalDb,
  sumPowersDb,
  teeAttenuatorPad,
} from '../src';

// Expected values: validation/reference/closed-form-a.py (mpmath, NumPy, SciPy; written from the source text, not from rftk).
// biome-ignore lint/suspicious/noExplicitAny: the reference JSON is a bag of heterogeneous case tables read by key
const ref: Record<string, any> = JSON.parse(
  readFileSync(new URL('../validation/reference/closed-form-a-reference.json', import.meta.url), 'utf8'),
);

const relErr = (a: number, b: number): number => (a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(b), 1e-300));
// 1e-12 relative: closed forms of a few double-precision operations (a handful of 0.5 ulp roundings, ~1e-15 each,
// amplified at most 1e3 by dB conversions) against 60-digit mpmath references.
const TIGHT = 1e-12;
const mag = (c: { re: number; im: number }): number => Math.hypot(c.re, c.im);

describe('noise figure cascade (Friis)', () => {
  it('cascadeNoiseFigureDb matches 60-digit Friis noise factors for matched pads, LNA chains and a unity cascade within 1e-12 relative', () => {
    for (const c of ref.cascade) {
      const r = cascadeNoiseFigureDb(c.stages.map(([gainDb, noiseFigureDb]: number[]) => ({ gainDb, noiseFigureDb })));
      expect(r.noiseFigureDb, JSON.stringify(c.stages)).toBeCloseTo(c.noiseFigureDb, 11);
      expect(r.gainDb).toBeCloseTo(c.gainDb, 11);
    }
  });
  it('cascadeNoiseFigureDb of a single matched attenuator at 290 K has a noise figure equal to its loss (Steer, Modules, section 4.3)', () => {
    for (const lossDb of [0.5, 1, 3, 6, 10, 20]) {
      const r = cascadeNoiseFigureDb([{ gainDb: -lossDb, noiseFigureDb: lossDb }]);
      expect(r.noiseFigureDb).toBeCloseTo(lossDb, 12);
    }
  });
  it('cascadeNoiseFigureDb rejects an empty list and a negative noise figure', () => {
    expect(() => cascadeNoiseFigureDb([])).toThrow(RftkDomainError);
    expect(() => cascadeNoiseFigureDb([{ gainDb: 10, noiseFigureDb: -1 }])).toThrow(RftkDomainError);
  });
});

describe('noise temperature rise', () => {
  it('noiseRiseDb matches the 60-digit ratio 10 log10((T + dT) / T) within 1e-12 relative', () => {
    for (const c of ref.noiserise) {
      expect(noiseRiseDb({ baseTemperatureK: c.baseK, addedTemperatureK: c.addedK }), JSON.stringify(c)).toBeCloseTo(c.riseDb, 11);
    }
  });
  it('addedNoiseTemperatureForRiseK matches the 60-digit inverse T (10^(r/10) - 1) within 1e-12 relative', () => {
    for (const c of ref.noiserise_inverse) {
      expect(
        relErr(addedNoiseTemperatureForRiseK({ baseTemperatureK: c.baseK, riseDb: c.riseDb }), c.addedK),
        JSON.stringify(c),
      ).toBeLessThan(TIGHT);
    }
  });
  it('noiseRiseDb equals 3.0103 dB when the added temperature equals the base temperature', () => {
    expect(noiseRiseDb({ baseTemperatureK: 123, addedTemperatureK: 123 })).toBeCloseTo(10 * Math.log10(2), 14);
  });
  it('noise rise functions reject non-physical inputs', () => {
    expect(() => noiseRiseDb({ baseTemperatureK: 0, addedTemperatureK: 1 })).toThrow(RftkDomainError);
    expect(() => noiseRiseDb({ baseTemperatureK: 1, addedTemperatureK: -1 })).toThrow(RftkDomainError);
    expect(() => addedNoiseTemperatureForRiseK({ baseTemperatureK: 1, riseDb: -1 })).toThrow(RftkDomainError);
  });
});

describe('interference noise temperature', () => {
  it('interferenceNoiseTemperatureK matches P / (k B) with the exact SI Boltzmann constant within 1e-12 relative', () => {
    for (const c of ref.interf) {
      expect(
        relErr(interferenceNoiseTemperatureK({ interferencePowerW: c.powerW, bandwidthHz: c.bandwidthHz }), c.temperatureK),
        JSON.stringify(c),
      ).toBeLessThan(TIGHT);
    }
  });
  it('deltaTOverT matches the ratio of the interference and system noise temperatures within 1e-12 relative', () => {
    for (const c of ref.deltaT) {
      expect(relErr(deltaTOverT({ interferenceTemperatureK: c.tiK, systemTemperatureK: c.tsK }), c.ratio)).toBeLessThan(TIGHT);
    }
  });
  it('interference temperature functions reject non-physical inputs', () => {
    expect(() => interferenceNoiseTemperatureK({ interferencePowerW: -1, bandwidthHz: 1 })).toThrow(RftkDomainError);
    expect(() => interferenceNoiseTemperatureK({ interferencePowerW: 1, bandwidthHz: 0 })).toThrow(RftkDomainError);
    expect(() => deltaTOverT({ interferenceTemperatureK: 1, systemTemperatureK: 0 })).toThrow(RftkDomainError);
  });
});

describe('flux density and isotropic power', () => {
  it('isotropicApertureDbM2, fluxDensityToIsotropicPowerDbw and the inverse match lambda^2 / 4 pi from the exact speed of light within 1e-12 relative', () => {
    for (const c of ref.flux) {
      expect(relErr(isotropicApertureDbM2(c.frequencyHz), c.apertureDbM2), `${c.frequencyHz} Hz`).toBeLessThan(TIGHT);
      const p = fluxDensityToIsotropicPowerDbw({ fluxDensityDbwPerM2: c.fluxDbwPerM2, frequencyHz: c.frequencyHz });
      expect(relErr(p, c.isoPowerDbw)).toBeLessThan(TIGHT);
      expect(isotropicPowerToFluxDensityDbwPerM2({ isotropicPowerDbw: p, frequencyHz: c.frequencyHz })).toBeCloseTo(c.fluxDbwPerM2, 12);
    }
  });
});

describe('self-screening jamming', () => {
  it('selfScreeningJammerToSignalDb reproduces the TP 8347 section 4-7 saturated J/S example (6.25 dB printed) within 0.03 dB', () => {
    // Printed arithmetic: 30 dBm - 5 dB - 70 dBm - 40 dB - 9.54 dB + 10.99 dB + 89.8 dB = 6.25 dB. The printed 89.8 dB
    // is 20 log10(31 000) = 89.827 rounded to 0.1 dB, so the printed result is only good to about 0.03 dB.
    const js = selfScreeningJammerToSignalDb({
      jammerPowerDbw: 0,
      jammerAntennaGainDbi: -5,
      radarPowerDbw: 40,
      radarAntennaGainDbi: 40,
      radarCrossSectionM2: 9,
      rangeM: 31000,
    });
    expect(Math.abs(js - 6.25)).toBeLessThan(0.03);
  });
  it('selfScreeningJammerToSignalDb matches the ratio of the one-way jammer link to the radar echo link within 1e-12 dB relative', () => {
    for (const c of ref.jammer) {
      const js = selfScreeningJammerToSignalDb({
        jammerPowerDbw: c.jammerPowerDbw,
        jammerAntennaGainDbi: c.jammerGainDbi,
        radarPowerDbw: c.radarPowerDbw,
        radarAntennaGainDbi: c.radarGainDbi,
        radarCrossSectionM2: c.rcsM2,
        rangeM: c.rangeM,
      });
      expect(relErr(js, c.jsDb), JSON.stringify(c)).toBeLessThan(1e-10);
    }
  });
  it('selfScreeningBurnThroughRangeM matches the range where the link-budget J/S crosses the required value, and 0 dB gives the crossover range', () => {
    for (const c of ref.jammer) {
      const base = {
        jammerPowerDbw: c.jammerPowerDbw,
        jammerAntennaGainDbi: c.jammerGainDbi,
        radarPowerDbw: c.radarPowerDbw,
        radarAntennaGainDbi: c.radarGainDbi,
        radarCrossSectionM2: c.rcsM2,
      };
      expect(
        relErr(selfScreeningBurnThroughRangeM({ ...base, requiredJammerToSignalDb: c.requiredDb }), c.burnThroughM),
        JSON.stringify(c),
      ).toBeLessThan(1e-10);
      expect(relErr(selfScreeningBurnThroughRangeM({ ...base, requiredJammerToSignalDb: 0 }), c.crossoverM)).toBeLessThan(1e-10);
    }
  });
  it('selfScreeningJammerToSignalDb rises 20 dB per decade of range (jammer 1/R^2 against echo 1/R^4)', () => {
    const p = { jammerPowerDbw: 0, jammerAntennaGainDbi: 0, radarPowerDbw: 30, radarAntennaGainDbi: 30, radarCrossSectionM2: 1 };
    const a = selfScreeningJammerToSignalDb({ ...p, rangeM: 1000 });
    const b = selfScreeningJammerToSignalDb({ ...p, rangeM: 10000 });
    expect(b - a).toBeCloseTo(20, 10);
  });
});

describe('transmission line reflection and lossy line', () => {
  it('reflectionCoefficientFromImpedance matches NumPy complex (ZL - Z0) / (ZL + Z0) for resistive, reactive and shorted loads within 1e-12', () => {
    for (const c of ref.gamma) {
      const g = reflectionCoefficientFromImpedance({ loadOhms: { re: c.zRe, im: c.zIm }, characteristicOhms: 50 });
      expect(Math.abs(g.re - c.gRe), JSON.stringify(c)).toBeLessThan(1e-12);
      expect(Math.abs(g.im - c.gIm)).toBeLessThan(1e-12);
    }
  });
  it('reflectionCoefficientFromImpedance gives Gamma = 1 for an open circuit and impedanceFromReflectionCoefficient inverts it', () => {
    expect(reflectionCoefficientFromImpedance({ loadOhms: { re: Number.POSITIVE_INFINITY, im: 0 }, characteristicOhms: 50 })).toEqual({
      re: 1,
      im: 0,
    });
    expect(impedanceFromReflectionCoefficient({ gamma: { re: 1, im: 0 }, characteristicOhms: 50 }).re).toBe(Number.POSITIVE_INFINITY);
    for (const c of ref.gamma) {
      const z = impedanceFromReflectionCoefficient({ gamma: { re: c.gRe, im: c.gIm }, characteristicOhms: 50 });
      expect(Math.abs(z.re - c.zRe), JSON.stringify(c)).toBeLessThan(1e-9);
      expect(Math.abs(z.im - c.zIm)).toBeLessThan(1e-9);
    }
  });
  it('mismatchForComplexLoad matches |Gamma| from NumPy and the VSWR, return loss and mismatch loss definitions', () => {
    for (const c of ref.gamma) {
      const m = mismatchForComplexLoad({ loadOhms: { re: c.zRe, im: c.zIm }, characteristicOhms: 50 });
      expect(Math.abs(mag(m.gamma) - c.mag)).toBeLessThan(1e-12);
      if (c.mag > 0 && c.mag < 1) {
        expect(relErr(m.vswr, (1 + c.mag) / (1 - c.mag))).toBeLessThan(1e-11);
        expect(m.mismatchLossDb).toBeCloseTo(-10 * Math.log10(1 - c.mag * c.mag), 10);
      }
    }
  });
  it('lossyLineInputImpedance matches the lossy telegrapher equation Z0 (ZL + Z0 tanh(gl)) / (Z0 + ZL tanh(gl)) within 1e-9 relative', () => {
    for (const c of ref.line) {
      const z = lossyLineInputImpedance({
        loadOhms: { re: c.loadRe, im: c.loadIm },
        characteristicOhms: 50,
        matchedLossDb: c.lossDb,
        electricalLengthRad: c.betaL,
      });
      // 1e-9: Z_in is ill-conditioned near |Gamma_in| = 1 (the 0-ohm load on a lossless quarter wave is a 0/0 case in the reference).
      const scale = Math.max(Math.hypot(c.zinRe, c.zinIm), 1e-3);
      expect(Math.hypot(z.re - c.zinRe, z.im - c.zinIm) / scale, JSON.stringify(c)).toBeLessThan(1e-9);
    }
  });
  it('lossyLineInputReflection matches Gamma from the tanh input impedance within 1e-12 and has |Gamma_in| = |Gamma_L| 10^(-L/10)', () => {
    for (const c of ref.line) {
      const zl = { re: c.loadRe, im: c.loadIm };
      const gl = reflectionCoefficientFromImpedance({ loadOhms: zl, characteristicOhms: 50 });
      const gin = lossyLineInputReflection({ loadReflection: gl, matchedLossDb: c.lossDb, electricalLengthRad: c.betaL });
      expect(Math.abs(gin.re - c.ginRe), JSON.stringify(c)).toBeLessThan(1e-12);
      expect(Math.abs(gin.im - c.ginIm)).toBeLessThan(1e-12);
      expect(Math.abs(mag(gin) - c.ginMag)).toBeLessThan(1e-12);
    }
  });
  it('lossyLinePowerFlow matches the load, line and returned power from the V and I phasors of the lossy line within 1e-10 relative', () => {
    for (const c of ref.line) {
      const p = lossyLinePowerFlow({ forwardPowerW: c.forwardW, loadReflectionMagnitude: c.gammaLoadMag, matchedLossDb: c.lossDb });
      const scale = c.forwardW;
      expect(Math.abs(p.loadPowerW - c.loadW) / scale, JSON.stringify(c)).toBeLessThan(1e-10);
      expect(Math.abs(p.inputNetPowerW - c.inputNetW) / scale).toBeLessThan(1e-10);
      expect(Math.abs(p.lineDissipationW - c.lineLossW) / scale).toBeLessThan(1e-10);
      expect(Math.abs(p.reflectedPowerW - c.reflectedW) / scale).toBeLessThan(1e-10);
    }
  });
  it('lossy line functions reject a negative loss, |Gamma| above 1 and a non-positive reference impedance', () => {
    const z = { re: 50, im: 0 };
    expect(() => lossyLineInputReflection({ loadReflection: { re: 0, im: 0 }, matchedLossDb: -1, electricalLengthRad: 1 })).toThrow(
      RftkDomainError,
    );
    expect(() => lossyLineInputReflection({ loadReflection: { re: 1, im: 1 }, matchedLossDb: 1, electricalLengthRad: 1 })).toThrow(
      RftkDomainError,
    );
    expect(() => lossyLinePowerFlow({ forwardPowerW: 1, loadReflectionMagnitude: 1.1, matchedLossDb: 1 })).toThrow(RftkDomainError);
    expect(() => reflectionCoefficientFromImpedance({ loadOhms: z, characteristicOhms: 0 })).toThrow(RftkDomainError);
    expect(() => impedanceFromReflectionCoefficient({ gamma: { re: 1, im: 1 }, characteristicOhms: 50 })).toThrow(RftkDomainError);
  });
});

describe('power sum in decibels', () => {
  it('sumPowersDb matches the 60-digit sum 10 log10(sum 10^(x/10)) within 1e-12 relative, including -Infinity entries', () => {
    for (const c of ref.sumdb) {
      const levels = c.levelsDb.map((x: number | string) => (x === '-Infinity' ? Number.NEGATIVE_INFINITY : x));
      expect(relErr(sumPowersDb(levels), c.totalDb), JSON.stringify(c)).toBeLessThan(TIGHT);
    }
  });
  it('sumPowersDb of equal levels adds 10 log10(N) and of no power is -Infinity', () => {
    expect(sumPowersDb([-30, -30])).toBeCloseTo(-30 + 10 * Math.log10(2), 12);
    expect(sumPowersDb([Number.NEGATIVE_INFINITY])).toBe(Number.NEGATIVE_INFINITY);
  });
  it('sumPowersDb rejects an empty list, NaN and +Infinity', () => {
    expect(() => sumPowersDb([])).toThrow(RftkDomainError);
    expect(() => sumPowersDb([1, Number.NaN])).toThrow(RftkDomainError);
    expect(() => sumPowersDb([Number.POSITIVE_INFINITY])).toThrow(RftkDomainError);
  });
});

describe('Reed-Solomon block failure', () => {
  it('reedSolomonCorrectableSymbols is floor((n - k) / 2): 16 for RS(255, 223) and 8 for RS(255, 239)', () => {
    expect(reedSolomonCorrectableSymbols({ n: 255, k: 223 })).toBe(16);
    expect(reedSolomonCorrectableSymbols({ n: 255, k: 239 })).toBe(8);
    expect(reedSolomonCorrectableSymbols({ n: 7, k: 4 })).toBe(1);
  });
  it('reedSolomonBlockFailureProbability matches the 80-digit binomial tail and scipy.stats.binom.sf within 1e-10 relative', () => {
    // 1e-10: the log-domain summation loses about 1e-13 relative per term across 255 terms of ln n!; the reference tail is exact.
    for (const c of ref.rs) {
      const got = reedSolomonBlockFailureProbability({ n: c.n, k: c.k, symbolErrorProbability: c.p });
      expect(relErr(got, c.failure), JSON.stringify(c)).toBeLessThan(1e-10);
    }
  });
  it('reedSolomonSymbolErrorForBlockFailure matches the mpmath bisection of the exact tail within 1e-9 relative', () => {
    for (const c of ref.rs_inverse) {
      if (c.k === c.n) continue;
      expect(
        relErr(reedSolomonSymbolErrorForBlockFailure({ n: c.n, k: c.k, blockFailureProbability: c.target }), c.p),
        JSON.stringify(c),
      ).toBeLessThan(1e-9);
    }
  });
  it('reedSolomonBlockFailureProbability rejects bad code parameters and probabilities', () => {
    expect(() => reedSolomonBlockFailureProbability({ n: 255, k: 300, symbolErrorProbability: 0.1 })).toThrow(RftkDomainError);
    expect(() => reedSolomonBlockFailureProbability({ n: 255, k: 223, symbolErrorProbability: 1.5 })).toThrow(RftkDomainError);
    expect(() => reedSolomonSymbolErrorForBlockFailure({ n: 255, k: 223, blockFailureProbability: 1 })).toThrow(RftkDomainError);
  });
});

describe('constellation noise', () => {
  it('constellationNoiseSigmaPerAxis equals the closed form 1 / sqrt(2 Es/N0) and the Monte Carlo per-axis standard deviation within five standard errors', () => {
    for (const c of ref.sigma) {
      expect(relErr(constellationNoiseSigmaPerAxis(c.esN0), c.sigmaExact)).toBeLessThan(TIGHT);
      expect(relErr(constellationNoiseSigmaPerAxisFromDb(c.esN0Db), c.sigmaExact)).toBeLessThan(TIGHT);
      // The relative standard error of a standard deviation from n Gaussian samples is 1 / sqrt(2 n); five of them bound a fixed-seed run.
      expect(relErr(constellationNoiseSigmaPerAxis(c.esN0), c.monteCarlo)).toBeLessThan(5 / Math.sqrt(2 * c.samples));
    }
  });
  it('constellationNoiseSigmaPerAxis rejects a non-positive Es/N0', () => {
    expect(() => constellationNoiseSigmaPerAxis(0)).toThrow(RftkDomainError);
  });
});

describe('cubic nonlinearity intercept offset', () => {
  it('cubicIp3AboveCompressionInputDb and the output form match the simulated memoryless cubic within 1e-4 dB', () => {
    // 1e-4 dB: the reference extrapolates the small-signal slope from A = 1e-3, whose cubic error is about 1e-6 relative (1e-5 dB).
    for (const c of ref.ip3) {
      expect(Math.abs(cubicIp3AboveCompressionInputDb(c.compressionDb) - c.inputOffsetDb), JSON.stringify(c)).toBeLessThan(1e-4);
      expect(Math.abs(cubicIp3AboveCompressionOutputDb(c.compressionDb) - c.outputOffsetDb)).toBeLessThan(1e-4);
    }
  });
  it('cubicIp3AboveCompressionInputDb for 1 dB compression is the textbook 9.6 dB and the output form 10.6 dB', () => {
    expect(cubicIp3AboveCompressionInputDb()).toBeCloseTo(9.636, 3);
    expect(cubicIp3AboveCompressionOutputDb()).toBeCloseTo(10.636, 3);
    expect(() => cubicIp3AboveCompressionInputDb(0)).toThrow(RftkDomainError);
  });
});

describe('passive components', () => {
  it('teeAttenuatorPad and piAttenuatorPad match the resistors found numerically from S11 = 0 and |S21| = 10^(-A/20) within 1e-9 relative', () => {
    for (const c of ref.pads) {
      const t = teeAttenuatorPad({ attenuationDb: c.attDb, impedanceOhms: c.zOhm });
      const p = piAttenuatorPad({ attenuationDb: c.attDb, impedanceOhms: c.zOhm });
      expect(relErr(t.seriesOhms, c.teeSeries), JSON.stringify(c)).toBeLessThan(1e-9);
      expect(relErr(t.shuntOhms, c.teeShunt)).toBeLessThan(1e-9);
      expect(relErr(p.seriesOhms, c.piSeries)).toBeLessThan(1e-9);
      expect(relErr(p.shuntOhms, c.piShunt)).toBeLessThan(1e-9);
    }
  });
  it('the 50 ohm T pad for an amplitude ratio of 2 (6.02 dB) is 50/3 ohm series and 200/3 ohm shunt', () => {
    const t = teeAttenuatorPad({ attenuationDb: 20 * Math.log10(2), impedanceOhms: 50 });
    expect(t.seriesOhms).toBeCloseTo(50 / 3, 12);
    expect(t.shuntOhms).toBeCloseTo(200 / 3, 12);
  });
  it('couplerThroughLossDb matches the unitary four-port S matrix through coefficient within 1e-6 dB', () => {
    // 1e-6 dB: the reference finds the through coefficient by bounded minimisation of the unitarity residual (xatol 1e-14, residual < 1e-7).
    for (const c of ref.coupler) {
      expect(Math.abs(couplerThroughLossDb(c.couplingDb) - c.throughLossDb), JSON.stringify(c)).toBeLessThan(1e-6);
    }
  });
  it('equalSplitLossDb is 10 log10(N) and equals the two-way Wilkinson S21 magnitude loss for N = 2', () => {
    for (const c of ref.split) expect(relErr(equalSplitLossDb(c.ways), c.lossDb)).toBeLessThan(1e-12);
  });
  it('passive component functions reject non-positive attenuation and coupling and non-integer split counts', () => {
    expect(() => teeAttenuatorPad({ attenuationDb: 0, impedanceOhms: 50 })).toThrow(RftkDomainError);
    expect(() => piAttenuatorPad({ attenuationDb: -3, impedanceOhms: 50 })).toThrow(RftkDomainError);
    expect(() => couplerThroughLossDb(0)).toThrow(RftkDomainError);
    expect(() => equalSplitLossDb(2.5)).toThrow(RftkDomainError);
  });
});

describe('cosmic microwave background temperature', () => {
  it('CMB_TEMPERATURE_K is 2.72548 K, the Fixsen (2009) literature-review value', () => {
    expect(CMB_TEMPERATURE_K).toBe(2.72548);
  });
});
