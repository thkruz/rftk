import { afterAll, describe, expect, it } from 'vitest';
import { gaussianRbwRaisedCosineReadingDbm, gaussianRbwSignalReadingDbm, RftkDomainError } from '../src';
import type { EvidenceClass } from '../validation/lib/fixtures';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('instruments-rc-gaussian-rbw');
afterAll(() => rec.flush());
let n = 0;
function check(label: string, evidence: EvidenceClass, expected: number, actual: number, abs: number, rel?: number): void {
  n += 1;
  const id = `${label}-${n}`;
  rec.check({
    caseId: id,
    model: 'INST-RBW-RC',
    output: label,
    unit: 'dBm',
    sourceId:
      evidence === 'independent-benchmark'
        ? 'validation/benchmarks/rc-gaussian-rbw.py (mpmath, 40 digits)'
        : 'closed-form limit written in test',
    edition: 'rftk-rbw-rc@1',
    locator: id,
    inputKey: id,
    evidence,
    expected,
    actual,
    tol: { abs, ...(rel === undefined ? {} : { rel }), why: 'bound as asserted in the test' },
  });
}

// Evidence: [analytical] closed form written in the test; [numerical] mpmath 40-digit quadrature in
// validation/benchmarks/rc-gaussian-rbw.py, which imports no rftk code; [property] seeded random cases.

// Gaussian equivalent noise bandwidth over the -3 dB width, sqrt(pi / (4 ln 2)), typed here and not taken from the library.
const ENBW_FACTOR = Math.sqrt(Math.PI / (4 * Math.LN2));
const RS = 1e6;
const base = { signalPowerDbm: -20, symbolRateHz: RS, rollOff: 0.35, rbwHz: 1e5, offsetHz: 0 };

/** mulberry32 seeded generator. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('gaussianRbwRaisedCosineReadingDbm', () => {
  it('[numerical] matches the mpmath quadrature of RC times the Gaussian (1e-9 dB)', () => {
    const cases: [number, number, number, number, number, number][] = [
      // signalPowerDbm, rollOff, rbwHz, offsetHz, expected, symbolRateHz
      [-20, 0.35, 1e5, 0, -29.7286778983948, RS],
      [-20, 0.35, 1e6, 4e5, -22.14595493848, RS],
      [-20, 0.2, 2e5, 1e6, -100.81610134306, RS],
      [-20, 1.0, 5e5, 3e5, -24.074552032811, RS],
      [-20, 0.35, 3e4, 6e5, -44.479585237638, RS],
      [-20, 0.5, 2e4, -7e5, -52.7132818424529, RS],
      [-10, 0.25, 4e6, 1.5e6, -11.7079370504094, RS],
    ];
    for (const [signalPowerDbm, rollOff, rbwHz, offsetHz, expected, symbolRateHz] of cases) {
      const got = gaussianRbwRaisedCosineReadingDbm({ signalPowerDbm, symbolRateHz, rollOff, rbwHz, offsetHz });
      expect(Math.abs(got - expected)).toBeLessThan(1e-9);
      check('QUADRATURE', 'independent-benchmark', expected, got, 1e-9);
    }
  });

  it('[numerical] a far tail stays finite and matches the scaled quadrature (a 300 sigma offset)', () => {
    const got = gaussianRbwRaisedCosineReadingDbm({ ...base, rbwHz: 1e4, offsetHz: 2e6 });
    expect(Number.isFinite(got)).toBe(true);
    expect(Math.abs(got - -211548.247325925) / 211548.247325925).toBeLessThan(1e-9);
    check('FAR-TAIL', 'independent-benchmark', -211548.247325925, got, 211548.247325925 * 1e-9, 1e-9);
  });

  it('[regression] roll-off 0 equals the flat rectangle of width Rs read through the same filter', () => {
    for (const [rbwHz, offsetHz] of [
      [1e5, 0],
      [1e6, 3e5],
      [2e5, 9e5],
      [5e4, -4e5],
    ] as const) {
      const got = gaussianRbwRaisedCosineReadingDbm({ ...base, rollOff: 0, rbwHz, offsetHz });
      const flat = gaussianRbwSignalReadingDbm({ signalPowerDbm: -20, occupiedBandwidthHz: RS, rbwHz, offsetHz });
      expect(Math.abs(got - flat)).toBeLessThan(1e-9);
      check('ROLLOFF-0-RECTANGLE', 'cross-edition-regression', flat, got, 1e-9);
    }
  });

  it('[analytical] an RBW far below the carrier reads the flat-top density times the ENBW at the centre', () => {
    const rbwHz = 1e3;
    const expected = -20 + 10 * Math.log10((ENBW_FACTOR * rbwHz) / RS);
    for (const rollOff of [0, 0.2, 0.35, 0.8]) {
      const got = gaussianRbwRaisedCosineReadingDbm({ ...base, rollOff, rbwHz });
      expect(Math.abs(got - expected)).toBeLessThan(1e-9);
      check('NARROW-RBW-CENTRE', 'analytical-limit', expected, got, 1e-9);
    }
  });

  it('[analytical] an RBW far below the carrier reads P RC(f) ENBW / Rs inside a roll-off band', () => {
    // Half-way up the 0.35 roll-off (RC = 0.5 at |f| = Rs / 2): the density is smooth over the 100 Hz filter.
    const rbwHz = 100;
    const expected = -20 + 10 * Math.log10((0.5 * ENBW_FACTOR * rbwHz) / RS);
    const gotHalf = gaussianRbwRaisedCosineReadingDbm({ ...base, rbwHz, offsetHz: RS / 2 });
    expect(Math.abs(gotHalf - expected)).toBeLessThan(1e-4);
    check('NARROW-RBW-ROLLOFF-HALF', 'analytical-limit', expected, gotHalf, 1e-4);
  });

  it('[analytical] an RBW far above the carrier reads the CW value P exp(-4 ln2 offset^2 / rbw^2)', () => {
    const rbwHz = 1e9;
    for (const offsetHz of [0, 3e8, -5e8]) {
      const expected = -20 - (10 * Math.LOG10E * 4 * Math.LN2 * offsetHz * offsetHz) / (rbwHz * rbwHz);
      const got = gaussianRbwRaisedCosineReadingDbm({ ...base, rbwHz, offsetHz });
      // The carrier's width (0.7 Rs rms-order) leaves a relative error of order (Rs / rbw)^2 = 1e-6.
      expect(Math.abs(got - expected)).toBeLessThan(1e-4);
      check('WIDE-RBW-CW', 'analytical-limit', expected, got, 1e-4);
    }
  });

  it('[analytical] a roll-off 1 carrier (no flat top) reads the centre density P ENBW / Rs with a narrow RBW', () => {
    // RC(0) = 1 for any roll-off; the curvature correction at rbw = 100 Hz is about (pi sigma / Rs)^2 / 4 = 1e-8.
    const got = gaussianRbwRaisedCosineReadingDbm({ ...base, rollOff: 1, rbwHz: 100 });
    const exp1 = -20 + 10 * Math.log10((ENBW_FACTOR * 100) / RS);
    expect(Math.abs(got - exp1)).toBeLessThan(1e-6);
    check('ROLLOFF-1-NARROW-RBW', 'analytical-limit', exp1, got, 1e-6);
  });

  it('[property] seeded: even in offset, never above the carrier power, falls with |offset|', () => {
    const next = rng(20261217);
    for (let i = 0; i < 60; i += 1) {
      const symbolRateHz = 1e3 * 10 ** (next() * 4);
      const rollOff = next();
      const rbwHz = symbolRateHz * 10 ** (next() * 3 - 2);
      const offsetHz = next() * 2 * symbolRateHz;
      const args = { signalPowerDbm: 5 * (next() - 0.5), symbolRateHz, rollOff, rbwHz };
      const a = gaussianRbwRaisedCosineReadingDbm({ ...args, offsetHz });
      const b = gaussianRbwRaisedCosineReadingDbm({ ...args, offsetHz: -offsetHz });
      const farther = gaussianRbwRaisedCosineReadingDbm({ ...args, offsetHz: offsetHz + 0.1 * symbolRateHz });
      expect(a).toBe(b);
      expect(a).toBeLessThanOrEqual(args.signalPowerDbm + 1e-12);
      expect(farther).toBeLessThanOrEqual(a + 1e-9);
    }
  });

  it('[property] seeded: roll-off 0 and a vanishing roll-off agree (continuity in rollOff)', () => {
    const next = rng(77);
    for (let i = 0; i < 20; i += 1) {
      const rbwHz = 1e4 * 10 ** (next() * 2);
      const offsetHz = (next() - 0.5) * 2e6;
      const a = gaussianRbwRaisedCosineReadingDbm({ ...base, rollOff: 0, rbwHz, offsetHz });
      const b = gaussianRbwRaisedCosineReadingDbm({ ...base, rollOff: 1e-9, rbwHz, offsetHz });
      expect(Math.abs(a - b)).toBeLessThan(1e-5);
      check('ROLLOFF-CONTINUITY', 'physical-property', a, b, 1e-5);
    }
  });

  it('[numerical] an offset beyond 1e7 sigma past the carrier edge throws instead of returning -Infinity or hanging (6e13 Hz and 1e140 Hz)', () => {
    const t0 = Date.now();
    for (const offsetHz of [6e13, -6e13, 1e140, 1e160, 1e300]) {
      expect(() => gaussianRbwRaisedCosineReadingDbm({ ...base, offsetHz })).toThrow(RftkDomainError);
    }
    expect(() => gaussianRbwRaisedCosineReadingDbm({ ...base, rbwHz: 1, offsetHz: 1e9 })).toThrow(RftkDomainError);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('[numerical] an offset just inside the limit (3e6 sigma) stays finite and very negative', () => {
    // sigma = 1e5 / (2 sqrt(2 ln 2)) = 42466 Hz, so 1e11 Hz is 2.4e6 sigma and the level is about -2.17 z^2 dB.
    const got = gaussianRbwRaisedCosineReadingDbm({ ...base, offsetHz: 1e11 });
    const sigma = base.rbwHz / (2 * Math.sqrt(2 * Math.LN2));
    const z = (1e11 - ((1 + base.rollOff) * RS) / 2) / sigma;
    // Leading term of the Gaussian exponent, 10 log10(e) z^2 / 2; the carrier's width and band shape add a few dB only.
    const lead = (-10 * Math.LOG10E * z * z) / 2;
    expect(Number.isFinite(got)).toBe(true);
    expect(Math.abs((got - lead) / lead)).toBeLessThan(1e-9);
    check('FAR-TAIL-1E11', 'analytical-limit', lead, got, Math.abs(lead) * 1e-9, 1e-9);
  });

  it('rejects invalid input with RftkDomainError', () => {
    const bad = [
      { signalPowerDbm: Number.NaN },
      { symbolRateHz: 0 },
      { symbolRateHz: -1 },
      { rollOff: -0.01 },
      { rollOff: 1.01 },
      { rbwHz: 0 },
      { rbwHz: Number.NaN },
      { offsetHz: Number.POSITIVE_INFINITY },
    ];
    for (const override of bad) {
      expect(() => gaussianRbwRaisedCosineReadingDbm({ ...base, ...override })).toThrow(RftkDomainError);
    }
  });
});
