import { describe, expect, it } from 'vitest';
import { combinePhaseNoiseDbcHz, phaseNoiseResidualJitterRad2, phaseNoiseSnrLimitDb, RftkDomainError } from '../src';

// Float allowance: a handful of multiplications and one power of ten, < 1e-14 relative; 1e-12 used.
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-12 * Math.abs(b);

describe('phase noise integration [analytical]', () => {
  it('flat profile entirely below the corner: sigma^2 = 2 L0 (f2 - f1)', () => {
    // L0 = 1e-9 /Hz (-90 dBc/Hz), 100 Hz to 5 kHz, corner 10 kHz: 2e-9 * 4900.
    const s = phaseNoiseResidualJitterRad2({ plateauDbcHz: -90, cornerHz: 10e3, lowerHz: 100, upperHz: 5e3 });
    expect(close(s, 2 * 1e-9 * 4900)).toBe(true);
  });
  it('1/f^2 profile entirely above the corner: sigma^2 = 2 L0 fc^2 (1/f1 - 1/f2)', () => {
    const s = phaseNoiseResidualJitterRad2({ plateauDbcHz: -90, cornerHz: 10e3, lowerHz: 20e3, upperHz: 2e6 });
    expect(close(s, 2 * 1e-9 * 1e8 * (1 / 20e3 - 1 / 2e6))).toBe(true);
  });
  it('spanning the corner: sigma^2 = 2 L0 (2 fc - f1 - fc^2/f2)', () => {
    const s = phaseNoiseResidualJitterRad2({ plateauDbcHz: -75, cornerHz: 10e3, lowerHz: 100, upperHz: 18e6 });
    const l0 = 10 ** -7.5;
    expect(close(s, 2 * l0 * (2 * 10e3 - 100 - 1e8 / 18e6))).toBe(true);
  });
  it('is continuous across the corner (split integral equals the sum of the two halves)', () => {
    const a = phaseNoiseResidualJitterRad2({ plateauDbcHz: -80, cornerHz: 1e4, lowerHz: 50, upperHz: 1e4 });
    const b = phaseNoiseResidualJitterRad2({ plateauDbcHz: -80, cornerHz: 1e4, lowerHz: 1e4, upperHz: 1e6 });
    const whole = phaseNoiseResidualJitterRad2({ plateauDbcHz: -80, cornerHz: 1e4, lowerHz: 50, upperHz: 1e6 });
    expect(Math.abs(a + b - whole) / whole).toBeLessThan(1e-12);
  });
  it('SNR limit is -10 log10 sigma^2, and a 10 dB lower plateau raises it by exactly 10 dB', () => {
    const p = { plateauDbcHz: -75, cornerHz: 10e3, lowerHz: 100, upperHz: 1e6 };
    const s = phaseNoiseResidualJitterRad2(p);
    expect(Math.abs(phaseNoiseSnrLimitDb(p) - -10 * Math.log10(s))).toBeLessThan(1e-12);
    expect(Math.abs(phaseNoiseSnrLimitDb({ ...p, plateauDbcHz: -85 }) - phaseNoiseSnrLimitDb(p) - 10)).toBeLessThan(1e-10);
  });
  it('mutation check: 20 log10 for the SNR limit would double it', () => {
    const p = { plateauDbcHz: -95, cornerHz: 10e3, lowerHz: 100, upperHz: 1e6 };
    const lim = phaseNoiseSnrLimitDb(p);
    const s = phaseNoiseResidualJitterRad2(p);
    expect(Math.abs(lim - -10 * Math.log10(s))).toBeLessThan(1e-9);
    expect(Math.abs(lim - -20 * Math.log10(s))).toBeGreaterThan(5);
  });
  it('zero-width band gives zero jitter and an infinite SNR limit', () => {
    const p = { plateauDbcHz: -90, cornerHz: 10e3, lowerHz: 500, upperHz: 500 };
    expect(phaseNoiseResidualJitterRad2(p)).toBe(0);
    expect(phaseNoiseSnrLimitDb(p)).toBe(Number.POSITIVE_INFINITY);
  });
  it('rejects invalid input', () => {
    const ok = { plateauDbcHz: -90, cornerHz: 10e3, lowerHz: 100, upperHz: 1e6 };
    expect(() => phaseNoiseResidualJitterRad2({ ...ok, upperHz: 50 })).toThrow(RftkDomainError);
    expect(() => phaseNoiseResidualJitterRad2({ ...ok, lowerHz: 0 })).toThrow(RftkDomainError);
    expect(() => phaseNoiseResidualJitterRad2({ ...ok, cornerHz: -1 })).toThrow(RftkDomainError);
    expect(() => phaseNoiseResidualJitterRad2({ ...ok, plateauDbcHz: Number.NaN })).toThrow(RftkDomainError);
  });
});

describe('phase-noise combination [analytical]', () => {
  it('two equal levels add 3.0103 dB; -95 and -75 combine to 10 log10(10^-9.5 + 10^-7.5)', () => {
    expect(Math.abs(combinePhaseNoiseDbcHz([-90, -90]) - (-90 + 10 * Math.log10(2)))).toBeLessThan(1e-12);
    expect(Math.abs(combinePhaseNoiseDbcHz([-95, -75]) - 10 * Math.log10(10 ** -9.5 + 10 ** -7.5))).toBeLessThan(1e-12);
    expect(combinePhaseNoiseDbcHz([-70])).toBeCloseTo(-70, 12);
  });
  it('mutation check: adding dB values arithmetically (-95 + -75) is not a power sum', () => {
    expect(combinePhaseNoiseDbcHz([-95, -75])).toBeGreaterThan(-75);
    expect(combinePhaseNoiseDbcHz([-95, -75])).toBeLessThan(-74.9);
  });
  it('rejects empty and non-finite input', () => {
    expect(() => combinePhaseNoiseDbcHz([])).toThrow(RftkDomainError);
    expect(() => combinePhaseNoiseDbcHz([-90, Number.NaN])).toThrow(RftkDomainError);
  });
});

describe('combinePhaseNoiseDbcHz: Spectrum Control worked examples [published]', () => {
  // Spectrum Control, "System Phase Noise Calculations", page 1, calculations A and B (printed to 0.001 dB).
  // Allowance: half the last printed digit, 5e-4 dB.
  it('reproduces printed calculations A (-154.586) and B (-147.924)', () => {
    expect(Math.abs(combinePhaseNoiseDbcHz([-155, -165]) - -154.586)).toBeLessThanOrEqual(5e-4);
    expect(Math.abs(combinePhaseNoiseDbcHz([-155 + 20 * Math.log10(2), -155, -165]) - -147.924)).toBeLessThanOrEqual(5e-4);
  });
});
