import { describe, expect, it } from 'vitest';
import { combinePhaseNoiseDbcHz, phaseNoiseResidualJitterRad2, phaseNoiseSnrLimitDb } from '../src';

// Independent values: validation/benchmarks/phase-noise-refs.py (mpmath, 40 digits). The variance is the
// numerical integral of L(f); the SNR relation is the TI eq. (2) form with sigma_phi = 2 pi f t_jitter.
// Double-precision allowance: a few arithmetic operations, below 1e-14 relative; 1e-12 is used.
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('NIST phase-noise definitions: L(f) = S_phi(f)/2 and sigma_phi^2 = 2 integral L df (NIST SP 250-90 eq. 4, NIST 1840 eq. 12)', () => {
  it('residual phase variance matches the numerical integral of L(f) for flat, 1/f^2 and corner-spanning ranges', () => {
    expect(rel(phaseNoiseResidualJitterRad2({ plateauDbcHz: -90, cornerHz: 10000, lowerHz: 100, upperHz: 5000 }), 0.0000098)).toBeLessThan(
      1e-12,
    );
    expect(
      rel(phaseNoiseResidualJitterRad2({ plateauDbcHz: -90, cornerHz: 10000, lowerHz: 20000, upperHz: 2000000 }), 0.0000099),
    ).toBeLessThan(1e-12);
    expect(
      rel(phaseNoiseResidualJitterRad2({ plateauDbcHz: -75, cornerHz: 10000, lowerHz: 100, upperHz: 18000000 }), 0.0012582351445625517),
    ).toBeLessThan(1e-12);
    expect(rel(phaseNoiseResidualJitterRad2({ plateauDbcHz: -80, cornerHz: 10000, lowerHz: 50, upperHz: 1000000 }), 0.000397)).toBeLessThan(
      1e-12,
    );
    expect(rel(phaseNoiseResidualJitterRad2({ plateauDbcHz: -110, cornerHz: 3000, lowerHz: 10, upperHz: 100000 }), 1.18e-7)).toBeLessThan(
      1e-12,
    );
    expect(
      rel(phaseNoiseResidualJitterRad2({ plateauDbcHz: -100, cornerHz: 100000, lowerHz: 1000, upperHz: 10000000 }), 0.0000396),
    ).toBeLessThan(1e-12);
  });
  it('a larger plateau of 10 dB scales the variance by exactly 10 (variance is linear in L)', () => {
    const a = phaseNoiseResidualJitterRad2({ plateauDbcHz: -90, cornerHz: 1e4, lowerHz: 100, upperHz: 1e6 });
    const b = phaseNoiseResidualJitterRad2({ plateauDbcHz: -80, cornerHz: 1e4, lowerHz: 100, upperHz: 1e6 });
    expect(rel(b / a, 10)).toBeLessThan(1e-12);
  });
});

describe('phase-noise SNR limit: SNR = -20 log10(2 pi f t_jitter) (TI SLYT379 eq. 2) with sigma_phi = 2 pi f t_jitter', () => {
  it('SNR limit equals -10 log10 of the numerically integrated variance', () => {
    expect(
      Math.abs(phaseNoiseSnrLimitDb({ plateauDbcHz: -90, cornerHz: 10000, lowerHz: 100, upperHz: 5000 }) - 50.08773924307505),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(phaseNoiseSnrLimitDb({ plateauDbcHz: -90, cornerHz: 10000, lowerHz: 20000, upperHz: 2000000 }) - 50.0436480540245),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(phaseNoiseSnrLimitDb({ plateauDbcHz: -75, cornerHz: 10000, lowerHz: 100, upperHz: 18000000 }) - 29.002381884274218),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(phaseNoiseSnrLimitDb({ plateauDbcHz: -80, cornerHz: 10000, lowerHz: 50, upperHz: 1000000 }) - 34.012094932368846),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(phaseNoiseSnrLimitDb({ plateauDbcHz: -110, cornerHz: 3000, lowerHz: 10, upperHz: 100000 }) - 69.28117992693875),
    ).toBeLessThan(1e-10);
    expect(
      Math.abs(phaseNoiseSnrLimitDb({ plateauDbcHz: -100, cornerHz: 100000, lowerHz: 1000, upperHz: 10000000 }) - 44.023048140744876),
    ).toBeLessThan(1e-10);
  });
  it('timing jitter sigma_phi/(2 pi f0) fed to the TI relation returns the same SNR limit', () => {
    // f0 = 10000000 Hz, t_jitter = 4.98233780392024e-11 s
    expect(
      Math.abs(phaseNoiseSnrLimitDb({ plateauDbcHz: -90, cornerHz: 10000, lowerHz: 100, upperHz: 5000 }) - 50.08773924307505),
    ).toBeLessThan(1e-10);
    // f0 = 100000000 Hz, t_jitter = 5.007693376343903e-12 s
    expect(
      Math.abs(phaseNoiseSnrLimitDb({ plateauDbcHz: -90, cornerHz: 10000, lowerHz: 20000, upperHz: 2000000 }) - 50.0436480540245),
    ).toBeLessThan(1e-10);
    // f0 = 1000000000 Hz, t_jitter = 5.6454821350232285e-12 s
    expect(
      Math.abs(phaseNoiseSnrLimitDb({ plateauDbcHz: -75, cornerHz: 10000, lowerHz: 100, upperHz: 18000000 }) - 29.002381884274218),
    ).toBeLessThan(1e-10);
    // f0 = 50000000 Hz, t_jitter = 6.342279551234563e-11 s
    expect(
      Math.abs(phaseNoiseSnrLimitDb({ plateauDbcHz: -80, cornerHz: 10000, lowerHz: 50, upperHz: 1000000 }) - 34.012094932368846),
    ).toBeLessThan(1e-10);
    // f0 = 10000000 Hz, t_jitter = 5.467151833860995e-12 s
    expect(
      Math.abs(phaseNoiseSnrLimitDb({ plateauDbcHz: -110, cornerHz: 3000, lowerHz: 10, upperHz: 100000 }) - 69.28117992693875),
    ).toBeLessThan(1e-10);
    // f0 = 2000000000 Hz, t_jitter = 5.007693376343903e-13 s
    expect(
      Math.abs(phaseNoiseSnrLimitDb({ plateauDbcHz: -100, cornerHz: 100000, lowerHz: 1000, upperHz: 10000000 }) - 44.023048140744876),
    ).toBeLessThan(1e-10);
  });
  it('a zero-width band gives an infinite ceiling', () => {
    expect(phaseNoiseSnrLimitDb({ plateauDbcHz: -90, cornerHz: 1e4, lowerHz: 1e3, upperHz: 1e3 })).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('combinePhaseNoiseDbcHz: densities of independent sources add (power sum)', () => {
  it('matches the 40-digit power sum of the dBc/Hz levels', () => {
    expect(Math.abs(combinePhaseNoiseDbcHz([-100]) - -100)).toBeLessThan(1e-10);
    expect(Math.abs(combinePhaseNoiseDbcHz([-100, -100]) - -96.98970004336019)).toBeLessThan(1e-10);
    expect(Math.abs(combinePhaseNoiseDbcHz([-90, -100, -110]) - -89.54677021213342)).toBeLessThan(1e-10);
    expect(Math.abs(combinePhaseNoiseDbcHz([-120, -80]) - -79.99956572723137)).toBeLessThan(1e-10);
    expect(Math.abs(combinePhaseNoiseDbcHz([-95.5, -101.25, -99, -130]) - -93.16214518702999)).toBeLessThan(1e-10);
  });
});
