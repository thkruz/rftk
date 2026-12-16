import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  RftkDomainError,
  rainPolarizationCoefficientsP838,
  specificRainAttenuationP838,
  terrestrialRainAttenuationP530,
  terrestrialRainDistanceFactorP530,
  terrestrialRainTimeScalingP530,
} from '../src/index';

const ref = JSON.parse(readFileSync(new URL('../validation/reference/p530-rain-reference.json', import.meta.url), 'utf8')) as {
  factor: { rev: 'P.530-17' | 'P.530-19'; f: number; d: number; r001: number; alpha: number; r: number }[];
  timeScaling: { f: number; p: number; ratio: number }[];
};

// relative 1e-12: powers, one exponential and a reciprocal in double precision against 40-digit mpmath. The reciprocal
// of a small denominator (down to 0.03 for P.530-19) amplifies the rounding of the difference, so the bound is relative.
const REL = 1e-12;

describe('ITU-R P.530 terrestrial rain attenuation (section 2.4.1)', () => {
  it('equation 32 distance factor matches 40-digit mpmath for P.530-17 and P.530-19 over 1 680 cases', () => {
    expect(ref.factor.length).toBe(1680);
    for (const c of ref.factor) {
      const r = terrestrialRainDistanceFactorP530({
        frequencyGHz: c.f,
        pathLengthKm: c.d,
        rainRate001MmPerH: c.r001,
        alpha: c.alpha,
        revision: c.rev,
      });
      expect(Math.abs(r / c.r - 1), JSON.stringify(c)).toBeLessThan(REL);
    }
  });
  it('P.530-17 caps r at 2.5 when the denominator is below 0.4 and P.530-19 does not', () => {
    const input = { frequencyGHz: 6, pathLengthKm: 30, rainRate001MmPerH: 3, alpha: 0.8 };
    expect(terrestrialRainDistanceFactorP530({ ...input, revision: 'P.530-17' })).toBe(2.5);
    expect(terrestrialRainDistanceFactorP530({ ...input, revision: 'P.530-19' })).toBeGreaterThan(2.5);
  });
  it('P.530-19 limits f, d and R0.01 inside equation 32 to 6 GHz, 30 km and 3 mm/h', () => {
    const base = { frequencyGHz: 6, pathLengthKm: 30, rainRate001MmPerH: 3, alpha: 1, revision: 'P.530-19' as const };
    const r = terrestrialRainDistanceFactorP530(base);
    expect(terrestrialRainDistanceFactorP530({ ...base, frequencyGHz: 2 })).toBe(r);
    expect(terrestrialRainDistanceFactorP530({ ...base, pathLengthKm: 50 })).toBe(r);
    expect(terrestrialRainDistanceFactorP530({ ...base, rainRate001MmPerH: 1 })).toBe(r);
    const r17 = { ...base, revision: 'P.530-17' as const, pathLengthKm: 10, rainRate001MmPerH: 20 };
    expect(terrestrialRainDistanceFactorP530({ ...r17, frequencyGHz: 8 })).not.toBe(
      terrestrialRainDistanceFactorP530({ ...r17, frequencyGHz: 4 }),
    );
  });
  it('equations 34 to 36 time-percentage scaling matches 40-digit mpmath around the 10 GHz switch of C0', () => {
    for (const c of ref.timeScaling) {
      expect(Math.abs(terrestrialRainTimeScalingP530(c.f, c.p) / c.ratio - 1), JSON.stringify(c)).toBeLessThan(REL);
    }
  });
  it('A_p equals A_0.01 at p = 0.01 within the rounding of the printed coefficients (2e-3 relative)', () => {
    // The printed C1, C2, C3 are rounded to 2 to 3 digits, so C1 0.01^-(C2 - 2 C3) is 1 only approximately; this is a
    // property of the Recommendation, checked here as a consistency of the transcribed coefficients, not a fit.
    for (const f of [1, 6, 10, 11, 18, 38, 100, 175]) expect(Math.abs(terrestrialRainTimeScalingP530(f, 0.01) - 1)).toBeLessThan(2e-3);
  });
  it('the composite is gamma_R d r times the time scaling, with gamma_R and alpha from P.838-3 at zero elevation', () => {
    for (const rev of ['P.530-17', 'P.530-19'] as const) {
      for (const [f, tilt, d, r001, p] of [
        [11, 0, 12, 42, 0.1],
        [18, 90, 5, 25, 0.01],
        [38, 45, 3, 60, 1],
        [7, 0, 40, 28, 0.003],
      ] as const) {
        const out = terrestrialRainAttenuationP530({
          frequencyGHz: f,
          tiltDeg: tilt,
          pathLengthKm: d,
          rainRate001MmPerH: r001,
          percent: p,
          revision: rev,
        });
        const k = rainPolarizationCoefficientsP838({ frequencyGHz: f, elevationDeg: 0, tiltDeg: tilt });
        const gamma = specificRainAttenuationP838({ frequencyGHz: f, elevationDeg: 0, tiltDeg: tilt, rainRateMmPerH: r001 });
        const r = terrestrialRainDistanceFactorP530({
          frequencyGHz: f,
          pathLengthKm: d,
          rainRate001MmPerH: r001,
          alpha: k.alpha,
          revision: rev,
        });
        expect(out.alpha).toBe(k.alpha);
        expect(out.specificAttenuationDbPerKm).toBe(gamma);
        expect(out.distanceFactor).toBe(r);
        expect(Math.abs(out.effectivePathKm / (d * r) - 1)).toBeLessThan(1e-15);
        expect(Math.abs(out.attenuation001Db / (gamma * d * r) - 1)).toBeLessThan(1e-15);
        expect(Math.abs(out.attenuationDb / (out.attenuation001Db * terrestrialRainTimeScalingP530(f, p)) - 1)).toBeLessThan(1e-15);
      }
    }
  });
  it('rejects non-positive inputs and percentages outside 0.001 to 1', () => {
    const ok = { frequencyGHz: 11, tiltDeg: 0, pathLengthKm: 10, rainRate001MmPerH: 30, percent: 0.1, revision: 'P.530-17' as const };
    expect(() => terrestrialRainAttenuationP530({ ...ok, percent: 0.0005 })).toThrow(RftkDomainError);
    expect(() => terrestrialRainAttenuationP530({ ...ok, percent: 2 })).toThrow(RftkDomainError);
    expect(() => terrestrialRainAttenuationP530({ ...ok, pathLengthKm: 0 })).toThrow(RftkDomainError);
    expect(() => terrestrialRainAttenuationP530({ ...ok, rainRate001MmPerH: 0 })).toThrow(RftkDomainError);
  });
});
