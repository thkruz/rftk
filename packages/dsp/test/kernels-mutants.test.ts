import { describe, expect, it } from 'vitest';
import { convertIq, enbwBins, exactPhase, isPow2, Nco, windowCoefficients } from '../src/kernels.js';

// Expected values below are closed forms or exact rational arithmetic worked out by hand, not outputs of the code under test.
describe('kernel mutation dispositions', () => {
  it('enbwBins of known windows: rect 1, hann 1.5, blackman-harris-4 2.0044 (closed form)', () => {
    expect(enbwBins(windowCoefficients('rect', 64))).toBeCloseTo(1, 12);
    expect(enbwBins(windowCoefficients('hann', 64))).toBeCloseTo(1.5, 12);
    // N * sum(w^2) / sum(w)^2 = (a0^2 + (a1^2 + a2^2 + a3^2)/2) / a0^2 for a cosine-sum window
    const a = [0.35875, 0.48829, 0.14128, 0.01168] as [number, number, number, number];
    const expected = (a[0] ** 2 + (a[1] ** 2 + a[2] ** 2 + a[3] ** 2) / 2) / a[0] ** 2;
    expect(enbwBins(windowCoefficients('blackman-harris-4', 64))).toBeCloseTo(expected, 12);
  });

  it('isPow2 boundaries', () => {
    expect(isPow2(2 ** 30)).toBe(true);
    expect(isPow2(2 ** 31)).toBe(false);
    expect(isPow2(1)).toBe(false);
    expect(isPow2(0)).toBe(false);
    expect(isPow2(6)).toBe(false);
    expect(isPow2(2.5)).toBe(false);
  });

  it('exactPhase: exact rationals, negative remainders, subnormal step', () => {
    // 0.25 + 0.5 * 3 = 1.75 -> 0.75
    expect(exactPhase(0.25, 0.5, 3n)).toBe(0.75);
    // 0.25 + 0.5 * (-1) = -0.25 -> 0.75 (negative remainder wraps up)
    expect(exactPhase(0.25, 0.5, -1n)).toBe(0.75);
    expect(exactPhase(0.25, -0.5, 1n)).toBe(0.75);
    // 2^-3 * 8 = 1 -> exactly 0
    expect(exactPhase(0, 0.125, 8n)).toBe(0);
    // exact zero remainder from negative arithmetic
    expect(exactPhase(0.5, 0.25, -2n)).toBe(0);
    // subnormal step 2^-1074 times 2^1074 is one full cycle
    expect(exactPhase(0, 5e-324, 2n ** 1074n)).toBe(0);
    expect(exactPhase(0, 5e-324, 2n ** 1073n)).toBe(0.5);
    // a negative phase0 behaves as its fractional part
    expect(exactPhase(-0.25, 0.5, 0n)).toBe(0.75);
  });

  it('Nco wraps phase0 into [0,1) at construction and reset', () => {
    const n = new Nco(0.25, 1.25);
    expect(n.phaseCycles).toBe(0.25);
    const m = new Nco(0.25, -0.75);
    expect(m.phaseCycles).toBe(0.25);
    n.setOffset(1n);
    expect(n.phaseCycles).toBe(0.5);
    n.reset();
    expect(n.phaseCycles).toBe(0.25);
    m.setOffset(2n);
    m.reset();
    expect(m.phaseCycles).toBe(0.25);
  });

  it('convertIq touches exactly n entries and scales each format', () => {
    const sentinel = () => new Float32Array(6).fill(7);
    let o = sentinel();
    convertIq('cf32', new Float32Array([1, 2, 3, 4]), o);
    expect(Array.from(o)).toEqual([1, 2, 3, 4, 7, 7]);
    o = sentinel();
    convertIq('cs16', new Int16Array([16384, -32768, 0, 8192]), o);
    expect(Array.from(o)).toEqual([0.5, -1, 0, 0.25, 7, 7]);
    o = sentinel();
    convertIq('cs8', new Int8Array([64, -128, 0, 32]), o);
    expect(Array.from(o)).toEqual([0.5, -1, 0, 0.25, 7, 7]);
    o = sentinel();
    convertIq('cu8', new Uint8Array([255, 0, 127, 128]), o);
    expect(Array.from(o).slice(0, 4)).toEqual([1, -1, Math.fround(-0.5 / 127.5), Math.fround(0.5 / 127.5)]);
    expect(Array.from(o).slice(4)).toEqual([7, 7]);
  });
});
