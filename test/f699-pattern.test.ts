import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { f699ReferencePatternDbi, RftkDomainError } from '../src/index';

const ref = JSON.parse(readFileSync(new URL('../validation/reference/f699-pattern-reference.json', import.meta.url), 'utf8')) as {
  f699: { f: number; r: number; gmax: number; phi: number; gain: number }[];
};

// 1e-10 dB absolute: a handful of float64 operations (logs, powers) against 40-digit mpmath; the largest magnitudes are tens of dB.
const TOL = 1e-10;

describe('ITU-R F.699-9 fixed wireless reference pattern', () => {
  it('recommends 2.1 to 2.3 match the printed ranges in 40 digits within 1e-10 dB across 1 768 points', () => {
    expect(ref.f699.length).toBeGreaterThan(1000);
    for (const c of ref.f699) {
      const g = f699ReferencePatternDbi({ frequencyGHz: c.f, diameterOverWavelength: c.r, peakGainDbi: c.gmax, offAxisDeg: c.phi });
      expect(Math.abs(g - c.gain), JSON.stringify(c)).toBeLessThan(TOL);
    }
  });
  it('rejects out-of-range inputs and a peak gain below the first side lobe', () => {
    const ok = { frequencyGHz: 6, diameterOverWavelength: 50, peakGainDbi: 40, offAxisDeg: 5 };
    expect(() => f699ReferencePatternDbi({ ...ok, frequencyGHz: 0.05 })).toThrow(RftkDomainError);
    expect(() => f699ReferencePatternDbi({ ...ok, frequencyGHz: 175 })).toThrow(RftkDomainError);
    expect(() => f699ReferencePatternDbi({ ...ok, frequencyGHz: 0.5, diameterOverWavelength: 0.6 })).toThrow(RftkDomainError);
    expect(() => f699ReferencePatternDbi({ ...ok, peakGainDbi: 10 })).toThrow(RftkDomainError);
    expect(() => f699ReferencePatternDbi({ ...ok, offAxisDeg: 181 })).toThrow(RftkDomainError);
  });
});
