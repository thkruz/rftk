import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { aboveMufLossDbP533, groundReflectionLossDbP533, RftkDomainError } from '../src/index';

type Am = { mode: 'E' | 'F2'; f: number; fb: number; lossDb: string };
const ref = JSON.parse(readFileSync(new URL('../validation/reference/p533-hf-loss-reference.json', import.meta.url), 'utf8')) as {
  aboveMuf: Am[];
  ground: { n: number; lossDb: string }[];
};
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

describe('ITU-R P.533-14 above-the-MUF loss (equations 24 to 26)', () => {
  it('matches the 40-digit transcription (82 cases: below, at, above the MUF, uncapped and at the printed caps)', () => {
    let zero = 0;
    let capped = 0;
    let free = 0;
    for (const c of ref.aboveMuf) {
      const got = aboveMufLossDbP533({ mode: c.mode, frequencyMHz: c.f, basicMufMHz: c.fb });
      const want = Number(c.lossDb);
      if (want === 0) {
        expect(got).toBe(0);
        zero++;
      } else {
        expect(rel(got, want)).toBeLessThan(1e-12);
        if (want === 81 || want === 62) capped++;
        else free++;
      }
    }
    expect(zero).toBeGreaterThan(10);
    expect(capped).toBeGreaterThan(10);
    expect(free).toBeGreaterThan(20);
  });

  it('hand values: f = 1.5 f_b gives 130 x 0.25 = 32.5 dB (E) and 36 x sqrt(0.5) dB (F2); f = f_b gives 0', () => {
    expect(aboveMufLossDbP533({ mode: 'E', frequencyMHz: 15, basicMufMHz: 10 })).toBeCloseTo(32.5, 12);
    expect(aboveMufLossDbP533({ mode: 'F2', frequencyMHz: 15, basicMufMHz: 10 })).toBeCloseTo(36 * Math.SQRT1_2, 12);
    expect(aboveMufLossDbP533({ mode: 'E', frequencyMHz: 10, basicMufMHz: 10 })).toBe(0);
    expect(aboveMufLossDbP533({ mode: 'F2', frequencyMHz: 7, basicMufMHz: 10 })).toBe(0);
  });

  it('caps at 81 dB (E) and 62 dB (F2)', () => {
    expect(aboveMufLossDbP533({ mode: 'E', frequencyMHz: 40, basicMufMHz: 10 })).toBe(81);
    expect(aboveMufLossDbP533({ mode: 'F2', frequencyMHz: 120, basicMufMHz: 10 })).toBe(62);
  });

  it('rejects a non-positive frequency or MUF and an unknown mode', () => {
    expect(() => aboveMufLossDbP533({ mode: 'E', frequencyMHz: 0, basicMufMHz: 10 })).toThrow(RftkDomainError);
    expect(() => aboveMufLossDbP533({ mode: 'F2', frequencyMHz: 10, basicMufMHz: -1 })).toThrow(RftkDomainError);
    expect(() => aboveMufLossDbP533({ mode: 'X' as 'E', frequencyMHz: 10, basicMufMHz: 10 })).toThrow(RftkDomainError);
  });
});

describe('ITU-R P.533-14 ground-reflection loss (equation 27)', () => {
  it('L_g = 2 (n - 1) dB for 1 to 12 hops', () => {
    for (const c of ref.ground) expect(groundReflectionLossDbP533(c.n)).toBe(Number(c.lossDb));
  });
  it('rejects zero, negative and fractional hop counts', () => {
    for (const n of [0, -1, 1.5, Number.NaN]) expect(() => groundReflectionLossDbP533(n)).toThrow(RftkDomainError);
  });
});
