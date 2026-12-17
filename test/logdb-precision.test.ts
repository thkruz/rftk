import { describe, expect, it } from 'vitest';
import {
  combinePhaseNoiseDbcHz,
  combineSnrDb,
  couplerThroughLossDb,
  freeSpacePathLossDb,
  imageRejectionRatioDb,
  mismatchFromReflection,
  noiseFigureDbToTemperatureK,
  noiseRiseDb,
  noiseTemperatureKToNoiseFigureDb,
  phaseNoiseProfileResidualJitterRad2,
  phaseNoiseResidualJitterRad2,
  piAttenuatorPad,
  ruzeLossDb,
  signalPlusNoiseReadingDbm,
  signalPowerFromReadingDbm,
  teeAttenuatorPad,
} from '../src';

// Expected values: mpmath at 60 digits from the defining equations (script evaluated outside rftk); 17 significant digits.
const rel = (a: number, b: number): number => Math.abs(a - b) / Math.abs(b);
const tol = 1e-13;

describe('small dB differences keep their precision (expm1 / log1p)', () => {
  it('T and pi pads at 1e-16 dB, 50 ohm', () => {
    const t = teeAttenuatorPad({ attenuationDb: 1e-16, impedanceOhms: 50 });
    const p = piAttenuatorPad({ attenuationDb: 1e-16, impedanceOhms: 50 });
    expect(rel(t.seriesOhms, 2.878231366242557e-16)).toBeLessThan(tol);
    expect(rel(t.shuntOhms, 4.342944819032518e18)).toBeLessThan(tol);
    expect(rel(p.seriesOhms, 5.756462732485114e-16)).toBeLessThan(tol);
    expect(rel(p.shuntOhms, 8.685889638065036e18)).toBeLessThan(tol);
  });
  it('equivalent noise temperature of a 1e-16 dB noise figure and its inverse', () => {
    expect(rel(noiseFigureDbToTemperatureK(1e-16), 6.677496769682732e-15)).toBeLessThan(tol);
    expect(rel(noiseTemperatureKToNoiseFigureDb(1e-20), 1.49756717897673e-22)).toBeLessThan(tol);
    expect(rel(noiseRiseDb({ baseTemperatureK: 1, addedTemperatureK: 1e-20 }), 4.342944819032518e-20)).toBeLessThan(tol);
  });
  it('image rejection at zero phase error and 1e-16 dB gain imbalance', () => {
    expect(rel(imageRejectionRatioDb({ gainImbalanceDb: 1e-16, phaseErrorRad: 0 }), 344.79688605256)).toBeLessThan(tol);
    expect(imageRejectionRatioDb({ gainImbalanceDb: 0, phaseErrorRad: 0 })).toBe(Number.POSITIVE_INFINITY);
  });
  it('signal recovered from a reading 1e-16 dB over the noise', () => {
    const s = signalPowerFromReadingDbm({ readingDbm: 1e-16, noiseDbm: 0 });
    expect(rel(s, -166.377843113)).toBeLessThan(tol);
  });
  it('mismatch loss at |Gamma| = 1e-9 and coupler loss at 160 dB coupling', () => {
    expect(rel(mismatchFromReflection(1e-9).mismatchLossDb, 4.342944819032518e-18)).toBeLessThan(tol);
    expect(rel(couplerThroughLossDb(160), 4.342944819032518e-16)).toBeLessThan(tol);
  });
});

describe('log-domain outputs do not pass through overflowing linear values', () => {
  it('single terms return themselves', () => {
    expect(combinePhaseNoiseDbcHz([-4000])).toBe(-4000);
    expect(combineSnrDb([4000])).toBe(4000);
  });
  it('two -4000 dBm powers sum to -4000 + 10 log10 2', () => {
    expect(rel(signalPlusNoiseReadingDbm({ signalDbm: -4000, noiseDbm: -4000 }), -3996.98970004336)).toBeLessThan(tol);
    expect(rel(combinePhaseNoiseDbcHz([-4000, -4000]), -3996.98970004336)).toBeLessThan(tol);
  });
  it('free-space path loss at 1e155 m and 1e155 Hz', () => {
    expect(rel(freeSpacePathLossDb({ distanceM: 1e155, frequencyHz: 1e155 }), 6052.44778322188)).toBeLessThan(tol);
  });
  it('Ruze loss at 100 GHz and 0.01 m rms', () => {
    expect(rel(ruzeLossDb({ surfaceRmsM: 0.01, frequencyHz: 100e9 }), 7630.66931928757)).toBeLessThan(tol);
  });
});

describe('narrow-interval phase-noise integration', () => {
  const upper = 1e6 + 1e-9; // binary64 value 1000000.000000001
  it('1/f^2 integral over a 1e-9 Hz band at the corner', () => {
    const s = phaseNoiseResidualJitterRad2({ plateauDbcHz: -80, cornerHz: 1e6, lowerHz: 1e6, upperHz: upper });
    expect(rel(s, 2.095475792884824e-17)).toBeLessThan(tol);
  });
  it('flat two-point profile over the same band', () => {
    const points = [
      { offsetHz: 1e6, levelDbcHz: -80 },
      { offsetHz: upper, levelDbcHz: -80 },
    ];
    const s = phaseNoiseProfileResidualJitterRad2({ points, lowerHz: 1e6, upperHz: upper });
    expect(rel(s, 2.095475792884826e-17)).toBeLessThan(tol);
  });
});
