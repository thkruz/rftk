import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as rf from '../src';

/**
 * Matrix batch AN1: analyzer averaging statistics and preamplifier displayed noise.
 * Printed values: Keysight 5966-4008E p. 20 (1.64, 4.35 dB, 5.57 dB, 0.56 dB at 100 cells) and Keysight AN 150 pp. 78-79
 * (preamplifier example). Reference: validation/reference/analyzer-averaging-an1.py (scipy polygamma/digamma, linear Friis, numpy).
 */
interface Ref {
  ratio: number;
  std: { n: number; first: number; exact: number }[];
  preamp: { nfPre: number; gPre: number; nfSa: number; nbw: number; nfSys: number; floorDbm: number; logDbm: number }[];
  trace: { values: number[]; mean: number }[];
}
const ref = JSON.parse(
  readFileSync(new URL('../validation/reference/analyzer-averaging-an1-reference.json', import.meta.url), 'utf8'),
) as Ref;

describe('analyzer averaging (batch AN1)', () => {
  it('log-to-power variance ratio equals scipy polygamma(1, 1) and the printed 1.64', () => {
    expect(Math.abs(rf.LOG_TO_POWER_AVERAGING_VARIANCE_RATIO - ref.ratio)).toBeLessThan(1e-14);
    expect(Math.abs(rf.LOG_TO_POWER_AVERAGING_VARIANCE_RATIO - 1.64)).toBeLessThan(0.005 + 1e-9); // print rounds to 0.01
  });

  it('powerAveragedNoiseStdDb equals the first-order reference and the exact polygamma value within its stated 1/(4N) bound', () => {
    for (const c of ref.std) {
      expect(Math.abs(rf.powerAveragedNoiseStdDb(c.n) - c.first), `n ${c.n}`).toBeLessThan(1e-12);
      if (c.n >= 10) expect(Math.abs(rf.powerAveragedNoiseStdDb(c.n) / c.exact - 1), `n ${c.n}`).toBeLessThan(1 / (4 * c.n) + 1e-4);
    }
  });

  it('reproduces the printed 4.35 dB, 5.57 dB, 0.56 dB (100 cells) and the 1.64 variance relation', () => {
    // 4.35 is printed as 5.57 / sqrt(1.64) = 4.349; the exact 4.343 differs by the rounding of the printed 5.57 and 1.64 (0.007 dB).
    expect(Math.abs(rf.powerAveragedNoiseStdDb(1) - 4.35)).toBeLessThan(0.01);
    expect(Math.abs(rf.logDetectedNoiseStdDb(1) - 5.57)).toBeLessThan(0.005);
    expect(Math.abs(rf.logDetectedNoiseStdDb(100) - 0.56)).toBeLessThan(0.005);
    expect(rf.logDetectedNoiseStdDb(7) / rf.powerAveragedNoiseStdDb(7)).toBeCloseTo(
      Math.sqrt(rf.LOG_TO_POWER_AVERAGING_VARIANCE_RATIO),
      12,
    );
  });

  it('traceAverageUpdate recursion over n sweeps equals the arithmetic mean (numpy.mean)', () => {
    for (const c of ref.trace) {
      let avg = 0;
      c.values.forEach((v, i) => {
        avg = rf.traceAverageUpdate({ priorAverage: avg, measured: v, sweepIndex: i + 1 });
      });
      expect(Math.abs(avg - c.mean)).toBeLessThan(1e-12);
    }
    expect(rf.traceAverageUpdate({ priorAverage: 99, measured: 5, sweepIndex: 1 })).toBe(5);
  });

  it('preampDisplayedNoiseLevelDbm equals the linear Friis cascade plus kT0 B plus log bias', () => {
    for (const c of ref.preamp) {
      const got = rf.preampDisplayedNoiseLevelDbm({
        preampGainDb: c.gPre,
        preampNoiseFigureDb: c.nfPre,
        analyzerNoiseFigureDb: c.nfSa,
        noiseBandwidthHz: c.nbw,
        detector: 'log-average',
      });
      expect(Math.abs(got - c.logDbm), JSON.stringify(c)).toBeLessThan(1e-9);
      const power = rf.preampDisplayedNoiseLevelDbm({
        preampGainDb: c.gPre,
        preampNoiseFigureDb: c.nfPre,
        analyzerNoiseFigureDb: c.nfSa,
        noiseBandwidthHz: c.nbw,
        detector: 'power-average',
      });
      expect(Math.abs(power - c.floorDbm), JSON.stringify(c)).toBeLessThan(1e-9);
    }
  });

  it('reproduces the printed AN 150 preamplifier example (8 dB NF, 36 dB gain, 24 dB analyzer NF, 10 kHz RBW): -128.3 dBm', () => {
    // Printed: -174 dBm + 40.2 dB (noise bandwidth 0.2 dB above the RBW) + 8 dB (NF_sys = NF_pre) - 2.5 dB = -128.3 dBm.
    // The printed arithmetic rounds kTB (-173.98 dBm at 290 K, 0.02 dB), takes NF_sys = NF_pre (the cascade gives 8.04 dB)
    // and rounds the log correction (-2.507 dB): the three together are 0.07 dB, so the tolerance is 0.1 dB.
    const got = rf.preampDisplayedNoiseLevelDbm({
      preampGainDb: 36,
      preampNoiseFigureDb: 8,
      analyzerNoiseFigureDb: 24,
      noiseBandwidthHz: 1e4 * 10 ** 0.02,
      detector: 'log-average',
    });
    expect(Math.abs(got - -128.3)).toBeLessThan(0.1);
  });

  it('the two printed limiting cases of AN 150 p. 78 hold within the spacing the print gives (0.15 dB and 0.45 dB)', () => {
    // NF_pre + G_pre >= NF_SA + 15: system NF about NF_pre. The cascade exceeds NF_pre by at most 10 log10(1 + 10^-1.5) = 0.14 dB.
    // NF_pre + G_pre <= NF_SA - 10: system NF about NF_SA - G_pre. The cascade exceeds it by at most 10 log10(1 + 0.1) = 0.41 dB.
    const sys = (nfPre: number, g: number, nfSa: number) =>
      rf.cascadeNoiseFigureDb([
        { gainDb: g, noiseFigureDb: nfPre },
        { gainDb: 0, noiseFigureDb: nfSa },
      ]).noiseFigureDb;
    expect(sys(8, 36, 24) - 8).toBeGreaterThan(0);
    expect(sys(8, 36, 24) - 8).toBeLessThan(0.15);
    // the printed 30 dB attenuator example: NF_SA 24 + 30 = 54 dB, system NF 54 - 36 = 18 dB
    expect(Math.abs(sys(8, 36, 54) - 18)).toBeLessThan(0.45);
    expect(sys(8, 36, 54) - 18).toBeGreaterThan(0);
  });

  it('rejects invalid arguments', () => {
    expect(() => rf.powerAveragedNoiseStdDb(0.5)).toThrow(rf.RftkDomainError);
    expect(() => rf.traceAverageUpdate({ priorAverage: 0, measured: 1, sweepIndex: 0 })).toThrow(rf.RftkDomainError);
    expect(() => rf.traceAverageUpdate({ priorAverage: 0, measured: 1, sweepIndex: 1.5 })).toThrow(rf.RftkDomainError);
    expect(() =>
      rf.preampDisplayedNoiseLevelDbm({
        preampGainDb: 10,
        preampNoiseFigureDb: 3,
        analyzerNoiseFigureDb: 20,
        noiseBandwidthHz: 0,
        detector: 'sample',
      }),
    ).toThrow(rf.RftkDomainError);
  });
});
