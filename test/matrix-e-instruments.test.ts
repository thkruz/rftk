import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  adjacentChannelPowerRatioDb,
  RftkDomainError,
  rbwForSweepTimeHz,
  rbwSelectivityRatio,
  rbwSkirtAttenuationDb,
  signalPlusNoiseReadingDbm,
  signalPowerFromReadingDbm,
  sweepTimeS,
  traceOccupiedBandwidthHz,
} from '../src';

interface ObwCase {
  binPowersDbm: number[];
  binSpacingHz: number;
  percent: number;
  obwHz: number;
  continuumHz: number;
  continuumHz90: number;
}
interface Channel {
  centreHz: number;
  bandwidthHz: number;
}
interface Json {
  rbw: {
    skirt: { offsetHz: number; rbwHz: number; alpha: number; attenuationDb: number }[];
    selectivity: { alpha: number; attenuationDb: number; ratio: number }[];
    sweep: { spanHz: number; rbwHz: number; k: number; vbwHz: number | null; sweepTimeS: number }[];
  };
  obw: ObwCase[];
  acpr: {
    firstBinHz: number;
    binSpacingHz: number;
    noiseBandwidthHz: number;
    binPowersDbm: number[];
    main: Channel;
    adjacent: Channel;
    acprDb: number;
    edgeCase: { centreHz: number; bandwidthHz: number; bins: number };
  };
  noise: { signalDbm: number; noiseDbm: number; readingDbm: number }[];
}
const ref = JSON.parse(readFileSync(new URL('../validation/reference/matrix-e-reference.json', import.meta.url), 'utf8')) as Json;
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('Matrix E instruments: RBW shape and sweep time (Keysight AN 150 chapters 2 and 3)', () => {
  it('rbwSkirtAttenuationDb matches 10 log10(2) (2 |f| / RBW)^alpha from the reference script', () => {
    for (const c of ref.rbw.skirt) {
      const v = rbwSkirtAttenuationDb({ offsetHz: c.offsetHz, rbwHz: c.rbwHz, alpha: c.alpha });
      if (c.attenuationDb === 0) expect(v).toBe(0);
      else expect(rel(v, c.attenuationDb)).toBeLessThan(1e-12);
    }
  });
  it('a 3 kHz near-Gaussian RBW filter is 24.1 dB down at 4 kHz offset, the printed AN 150 example', () => {
    const v = rbwSkirtAttenuationDb({ offsetHz: 4e3, rbwHz: 3e3, alpha: 2.12 });
    expect(Math.abs(v - 24.1)).toBeLessThan(0.05);
  });
  it('the RBW filter is 3.0103 dB down at half the RBW for any alpha', () => {
    for (const alpha of [2, 2.12, 3.3]) {
      expect(Math.abs(rbwSkirtAttenuationDb({ offsetHz: 500, rbwHz: 1000, alpha }) - 10 * Math.log10(2))).toBeLessThan(1e-12);
    }
  });
  it('rbwSelectivityRatio matches the reference ratio and gives 4.1 for 60 dB at alpha = 2.12 as printed', () => {
    for (const c of ref.rbw.selectivity) {
      expect(rel(rbwSelectivityRatio({ attenuationDb: c.attenuationDb, alpha: c.alpha }), c.ratio)).toBeLessThan(1e-12);
    }
    expect(Math.abs(rbwSelectivityRatio({ attenuationDb: 60, alpha: 2.12 }) - 4.1)).toBeLessThan(0.05);
  });
  it('rbwSkirtAttenuationDb and rbwSelectivityRatio refuse non-physical inputs', () => {
    expect(() => rbwSkirtAttenuationDb({ offsetHz: 1, rbwHz: 0, alpha: 2 })).toThrow(RftkDomainError);
    expect(() => rbwSelectivityRatio({ attenuationDb: 3, alpha: 2 })).toThrow(RftkDomainError);
  });
  it('sweepTimeS equals k span / RBW^2, or k span / (RBW VBW) for VBW below RBW, as in the reference', () => {
    for (const c of ref.rbw.sweep) {
      const p: { spanHz: number; rbwHz: number; k: number; vbwHz?: number } = { spanHz: c.spanHz, rbwHz: c.rbwHz, k: c.k };
      if (c.vbwHz !== null) p.vbwHz = c.vbwHz;
      expect(rel(sweepTimeS(p), c.sweepTimeS)).toBeLessThan(1e-12);
    }
  });
  it('rbwForSweepTimeHz inverts sweepTimeS', () => {
    // hand value: k span / RBW^2 = 2.5 x 1e9 / 1e10 = 0.25 s, so 0.25 s over 1 GHz needs exactly 100 kHz.
    expect(rel(rbwForSweepTimeHz({ spanHz: 1e9, sweepTimeS: 0.25, k: 2.5 }), 1e5)).toBeLessThan(1e-12);
    expect(() => sweepTimeS({ spanHz: 1e9, rbwHz: 1e5, k: 0 })).toThrow(RftkDomainError);
  });
});

describe('Matrix E instruments: channel measurements (definition and numpy/scipy references)', () => {
  const cases = ref.obw;
  it('traceOccupiedBandwidthHz of a flat trace is 99 percent of its span', () => {
    const c = cases[0] as ObwCase;
    const v = traceOccupiedBandwidthHz({ binPowersDbm: c.binPowersDbm, binSpacingHz: c.binSpacingHz, percent: c.percent });
    expect(rel(v, 0.99 * 200 * 1e3)).toBeLessThan(1e-12);
  });
  it('traceOccupiedBandwidthHz of a Gaussian trace matches numpy.interp on the cumulative power, and the normal quantile to the bin resolution', () => {
    const c = cases[1] as ObwCase;
    const v = traceOccupiedBandwidthHz({ binPowersDbm: c.binPowersDbm, binSpacingHz: c.binSpacingHz, percent: 99 });
    expect(rel(v, c.obwHz)).toBeLessThan(1e-9);
    // 2 sigma z(0.995) from scipy.stats.norm.ppf; bin width 0.01 sigma and the uniform-in-bin model bound the difference to 2.5e-5.
    expect(rel(v, c.continuumHz)).toBeLessThan(2.5e-5);
    const v90 = traceOccupiedBandwidthHz({ binPowersDbm: c.binPowersDbm, binSpacingHz: c.binSpacingHz, percent: 90 });
    expect(rel(v90, c.continuumHz90)).toBeLessThan(2.5e-5);
  });
  it('traceOccupiedBandwidthHz with 99 percent of the power in one bin returns the interpolated width', () => {
    const c = cases[2] as ObwCase;
    const v = traceOccupiedBandwidthHz({ binPowersDbm: c.binPowersDbm, binSpacingHz: c.binSpacingHz, percent: 99 });
    expect(rel(v, c.obwHz)).toBeLessThan(1e-12);
  });
  it('traceOccupiedBandwidthHz refuses an empty trace or a percentage outside 0 to 100', () => {
    expect(() => traceOccupiedBandwidthHz({ binPowersDbm: [], binSpacingHz: 1, percent: 99 })).toThrow(RftkDomainError);
    expect(() => traceOccupiedBandwidthHz({ binPowersDbm: [-60, -60], binSpacingHz: 1, percent: 100 })).toThrow(RftkDomainError);
  });
  it('adjacentChannelPowerRatioDb equals the numpy channel-power difference (exactly -15 dB for a 15 dB step)', () => {
    const a = ref.acpr;
    const v = adjacentChannelPowerRatioDb({
      binPowersDbm: a.binPowersDbm,
      firstBinHz: a.firstBinHz,
      binSpacingHz: a.binSpacingHz,
      noiseBandwidthHz: a.noiseBandwidthHz,
      mainChannel: a.main,
      adjacentChannel: a.adjacent,
    });
    expect(Math.abs(v - a.acprDb)).toBeLessThan(1e-9);
    expect(Math.abs(v + 15)).toBeLessThan(1e-9);
  });
  it('adjacentChannelPowerRatioDb counts a bin on the lower channel edge and not one on the upper edge', () => {
    const a = ref.acpr;
    expect(a.edgeCase.bins).toBe(20);
    // 100 bins of -50 dBm; main channel [30, 50) kHz holds 20 bins, a channel of 10 kHz holds 10: ratio is -10 log10(2).
    const flat = new Array(100).fill(-50);
    const v = adjacentChannelPowerRatioDb({
      binPowersDbm: flat,
      firstBinHz: 0,
      binSpacingHz: 1e3,
      noiseBandwidthHz: 1e3,
      mainChannel: { centreHz: 40e3, bandwidthHz: 20e3 },
      adjacentChannel: { centreHz: 75e3, bandwidthHz: 10e3 },
    });
    expect(Math.abs(v + 10 * Math.log10(2))).toBeLessThan(1e-12);
  });
  it('signalPlusNoiseReadingDbm and signalPowerFromReadingDbm match the reference and a signal at the noise level reads 3 dB high', () => {
    for (const c of ref.noise) {
      expect(Math.abs(signalPlusNoiseReadingDbm({ signalDbm: c.signalDbm, noiseDbm: c.noiseDbm }) - c.readingDbm)).toBeLessThan(1e-11);
      expect(Math.abs(signalPowerFromReadingDbm({ readingDbm: c.readingDbm, noiseDbm: c.noiseDbm }) - c.signalDbm)).toBeLessThan(1e-9);
    }
    // AN 150 chapter 5 prints "3 dB"; 10 log10(2) = 3.0103, so 0.05 dB covers the print.
    expect(Math.abs(signalPlusNoiseReadingDbm({ signalDbm: -90, noiseDbm: -90 }) + 90 - 3)).toBeLessThan(0.05);
    expect(() => signalPowerFromReadingDbm({ readingDbm: -90, noiseDbm: -90 })).toThrow(RftkDomainError);
  });
});
