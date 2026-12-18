import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { type Channel, type Complex, createNetworkTrace, type NetworkTrace } from '../src';

export const REF = JSON.parse(
  readFileSync(new URL('../../../validation/reference/network-touchstone-reference.json', import.meta.url), 'utf8'),
) as {
  fixtures: Record<string, { ports: 1 | 2; referenceOhms: number; frequenciesHz: number[]; channels: Record<string, [number, number][]> }>;
  analytic: Record<string, any>;
};

export function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

export const c = (re: number, im = 0): Complex => ({ re, im });
export const pair = (p: [number, number]): Complex => ({ re: p[0], im: p[1] });

/** Builds a full two-port trace from per-channel constant values on a grid. */
export function twoPort(freqs: number[], v: { s11: Complex; s21: Complex; s12: Complex; s22: Complex }, z0 = 50): NetworkTrace {
  const col = (x: Complex) => freqs.map(() => ({ ...x }));
  return createNetworkTrace({
    frequenciesHz: freqs,
    referenceOhms: z0,
    portCount: 2,
    presentChannels: ['s11', 's21', 's12', 's22'],
    channels: { s11: col(v.s11), s21: col(v.s21), s12: col(v.s12), s22: col(v.s22) },
    channelsDeclared: true,
  });
}

export function forwardOnly(freqs: number[], s11: Complex, s21: Complex, z0 = 50): NetworkTrace {
  return createNetworkTrace({
    frequenciesHz: freqs,
    referenceOhms: z0,
    portCount: 2,
    presentChannels: ['s11', 's21'],
    channels: { s11: freqs.map(() => ({ ...s11 })), s21: freqs.map(() => ({ ...s21 })) },
    channelsDeclared: true,
  });
}

export function expectComplexClose(actual: Complex, expected: [number, number] | Complex, rel = 1e-12, abs = 1e-15): void {
  const e = Array.isArray(expected) ? pair(expected) : expected;
  const tol = abs + rel * Math.hypot(e.re, e.im);
  expect(Math.abs(actual.re - e.re)).toBeLessThanOrEqual(tol);
  expect(Math.abs(actual.im - e.im)).toBeLessThanOrEqual(tol);
}

export function expectTraceClose(a: NetworkTrace, b: NetworkTrace, rel = 1e-12): void {
  expect(a.frequenciesHz.length).toBe(b.frequenciesHz.length);
  expect([...a.presentChannels]).toEqual([...b.presentChannels]);
  expect(a.referenceOhms).toBe(b.referenceOhms);
  a.frequenciesHz.forEach((f, i) => {
    expect(Math.abs(f - (b.frequenciesHz[i] as number))).toBeLessThanOrEqual(rel * f);
  });
  for (const ch of a.presentChannels as Channel[]) {
    (a.channels[ch] as Complex[]).forEach((v, i) => {
      expectComplexClose(v, (b.channels[ch] as Complex[])[i] as Complex, rel, 1e-15);
    });
  }
}
