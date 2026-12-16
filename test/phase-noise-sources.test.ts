import { describe, expect, it } from 'vitest';
import {
  phaseNoiseProfileLevelDbcHz,
  phaseNoiseProfileResidualJitterRad2,
  phaseNoiseProfileSsbPowerDbc,
  phaseNoiseResidualJitterRad2,
  phaseNoiseSnrLimitDb,
} from '../src';

// Expected values: validation/reference/phase-noise-sources.py (mpmath, 50 digits), written from the printed text of
//   IEEE Std 1139-2022 Table A.1 (with the January 2023 correction sheet) and NIST SP 1065 section 5.2.19, eqs. (38)-(41).
// Tolerance: rel 1e-12 on variances and ceilings, abs 1e-10 dB on levels; a few double-precision operations leave
// errors below 1e-14 relative, so nothing is loosened.
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);
const profile = [
  { offsetHz: 100, levelDbcHz: -70 },
  { offsetHz: 1000, levelDbcHz: -90 },
  { offsetHz: 10000, levelDbcHz: -90 },
  { offsetHz: 100000, levelDbcHz: -120 },
];
const bands = [
  { lowerHz: 100, upperHz: 1000, variance: 1.8e-5, ssb: -50.45757490560675, snr: 47.44727494896694 },
  { lowerHz: 200, upperHz: 700, variance: 7.142857142857143e-6, ssb: -54.471580313422194, snr: 51.46128035678238 },
  { lowerHz: 1000, upperHz: 10000, variance: 1.8e-5, ssb: -50.45757490560675, snr: 47.44727494896694 },
  { lowerHz: 3000, upperHz: 50000, variance: 2.36e-5, ssb: -49.28117992693875, snr: 46.270879970298935 },
  { lowerHz: 100, upperHz: 100000, variance: 4.59e-5, ssb: -46.3921731012672, snr: 43.381873144627384 },
  { lowerHz: 1000, upperHz: 100000, variance: 2.79e-5, ssb: -48.55425792390383, snr: 45.54395796726403 },
];

describe('IEEE Std 1139-2022 Table A.1: L(f) = S_phi(f)/2, classical variance int 2 L df', () => {
  it('a plateau of -90 dBc/Hz is S_phi = 2e-9 rad^2/Hz, so 100 to 5000 Hz gives 9.8e-6 rad^2', () => {
    expect(rel(phaseNoiseResidualJitterRad2({ plateauDbcHz: -90, cornerHz: 1e9, lowerHz: 100, upperHz: 5000 }), 9.8e-6)).toBeLessThan(
      1e-12,
    );
  });
});

describe('NIST SP 1065 section 5.2.19, eqs. (38)-(41): power-law segments of a tabulated profile', () => {
  it('levels follow the straight line of eqs. (39)-(40) in dB against log f', () => {
    const cases = [
      [100, -70],
      [316.2277660168379, -80],
      [1000, -90],
      [5000, -90],
      [10000, -90],
      [20000, -99.03089986991944],
      [100000, -120],
    ] as const;
    for (const [offsetHz, levelDbcHz] of cases) {
      expect(Math.abs(phaseNoiseProfileLevelDbcHz({ points: profile, offsetHz }) - levelDbcHz)).toBeLessThan(1e-10);
    }
  });
  it('the variance of x = -2, 0 and -3 segments matches the sum of eq. (41) integrals', () => {
    for (const b of bands) {
      const v = phaseNoiseProfileResidualJitterRad2({ points: profile, lowerHz: b.lowerHz, upperHz: b.upperHz });
      expect(rel(v, b.variance)).toBeLessThan(1e-12);
    }
  });
  it('the SSB power is half the variance of eq. (41) with S_phi = 2 L', () => {
    for (const b of bands) {
      expect(Math.abs(phaseNoiseProfileSsbPowerDbc({ points: profile, lowerHz: b.lowerHz, upperHz: b.upperHz }) - b.ssb)).toBeLessThan(
        1e-10,
      );
    }
  });
  it('a -10 dB/decade segment (x = -1) integrates to K ln(f2/f1)', () => {
    const pts = [
      { offsetHz: 1000, levelDbcHz: -90 },
      { offsetHz: 10000, levelDbcHz: -100 },
    ];
    expect(rel(phaseNoiseProfileResidualJitterRad2({ points: pts, lowerHz: 1000, upperHz: 10000 }), 4.605170185988091e-6)).toBeLessThan(
      1e-12,
    );
    expect(rel(phaseNoiseProfileResidualJitterRad2({ points: pts, lowerHz: 2000, upperHz: 5000 }), 1.8325814637483102e-6)).toBeLessThan(
      1e-12,
    );
  });
});

describe('NIST SP 1065 page 35: noise-to-signal ratio 10 log (delta phi^2)', () => {
  it('the SNR ceiling is minus the printed ratio for the eq. (41) variances', () => {
    for (const b of bands) {
      const snr = -10 * Math.log10(phaseNoiseProfileResidualJitterRad2({ points: profile, lowerHz: b.lowerHz, upperHz: b.upperHz }));
      expect(Math.abs(snr - b.snr)).toBeLessThan(1e-10);
    }
    // plateau form: 100 to 5000 Hz at -90 dBc/Hz is 9.8e-6 rad^2, ratio 10 log 9.8e-6 = -50.0877...
    const plateau = phaseNoiseSnrLimitDb({ plateauDbcHz: -90, cornerHz: 1e9, lowerHz: 100, upperHz: 5000 });
    expect(Math.abs(plateau - 50.08773924307505)).toBeLessThan(1e-10);
  });
});
