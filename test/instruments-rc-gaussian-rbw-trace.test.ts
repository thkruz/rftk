import { afterAll, describe, expect, it } from 'vitest';
import { gaussianRbwRaisedCosineReadingDbm, gaussianRbwRaisedCosineTraceDbm, gaussianRbwSignalReadingDbm, RftkDomainError } from '../src';
import type { EvidenceClass } from '../validation/lib/fixtures';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('instruments-rc-gaussian-rbw-trace');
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
        ? 'validation/benchmarks/rc-gaussian-rbw.py trace cases (mpmath, 40 digits)'
        : evidence === 'cross-edition-regression'
          ? 'rftk single-point and rectangle functions (regression, not independent)'
          : 'closed-form limit written in test',
    edition: 'rftk-rbw-rc-trace@1',
    locator: id,
    inputKey: id,
    evidence,
    expected,
    actual,
    tol: { abs, ...(rel === undefined ? {} : { rel }), why: 'bound as asserted in the test' },
  });
}

// Evidence: [numerical] mpmath 40-digit quadrature of RC times the Gaussian, bin by bin, in
// validation/benchmarks/rc-gaussian-rbw.py (TRACE_CASES; imports no rftk code); [analytical] closed-form limits typed
// here; [regression] agreement with other rftk functions (not independent); [property] seeded random cases.

const ENBW_FACTOR = Math.sqrt(Math.PI / (4 * Math.LN2));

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

const MPMATH_TRACES: {
  name: string;
  symbolRateHz: number;
  rollOff: number;
  rbwHz: number;
  offsetsHz: number[];
  expected: number[];
}[] = [
  {
    name: 'A',
    symbolRateHz: 1e6,
    rollOff: 0.35,
    rbwHz: 1e5,
    offsetsHz: [0, 1e5, 3e5, 3.25e5, 4e5, 5e5, 6.75e5, 7e5, 8e5, 1e6, -4e5, 1.5e6],
    expected: [
      -29.7286778983948, -29.7286778989556, -29.7559381291837, -29.8054308188559, -30.3639112463885, -32.7389778550346, -47.293891858416,
      -51.7648487141072, -80.1659853055746, -199.231949211471, -30.3639112463885, -903.383777507279,
    ],
  },
  {
    name: 'B',
    symbolRateHz: 1e6,
    rollOff: 0.2,
    rbwHz: 2e4,
    offsetsHz: [0, 3.9e5, 4e5, 4.1e5, 5e5, 5.9e5, 6e5, 6.1e5, 7e5, -1e6],
    expected: [
      -36.718377941755, -36.7193485046449, -36.7280080022931, -36.7633761529551, -39.7286778983948, -56.5867482364086, -63.2647450226406,
      -73.2264695094038, -394.556286121001, -4927.89705534,
    ],
  },
  {
    name: 'C',
    symbolRateHz: 1e6,
    rollOff: 1,
    rbwHz: 5e4,
    offsetsHz: [0, 1e5, 5e5, 9e5, 1e6, 1.1e6, 2e6],
    expected: [
      -32.7438062968505, -32.8512865653732, -35.7492778116745, -48.6687199267011, -65.2914648979336, -132.608590243059, -4929.93822913523,
    ],
  },
  {
    name: 'D',
    symbolRateHz: 1e6,
    rollOff: 0.25,
    rbwHz: 4e6,
    offsetsHz: [0, 1e6, 2e6, -3e6],
    expected: [-20.0645166041997, -20.794899627195, -22.9862981039238, -26.639446596761],
  },
  {
    name: 'E far tails',
    symbolRateHz: 36e6,
    rollOff: 0.35,
    rbwHz: 1e3,
    offsetsHz: [2.43e7 + 1e4, 25e6, -27e6, 3e7],
    expected: [-1397.12180029583, -5900436.22316668, -87780612.6317324, -391218857.996358],
  },
  {
    name: 'F narrow RBW',
    symbolRateHz: 1e6,
    rollOff: 0.35,
    rbwHz: 1e2,
    offsetsHz: [2e5, 3.3e5, 5e5, 6.7e5, -6e5],
    expected: [-59.7286778983948, -59.7308651348972, -62.7389778550346, -92.7086571323597, -69.3510559185464],
  },
  {
    name: 'G 36 MHz',
    symbolRateHz: 36e6,
    rollOff: 0.35,
    rbwHz: 1e5,
    offsetsHz: [0, 1e7, 1.17e7, 1.2e7, 1.8e7, 2.43e7, 2.5e7, 2.8e7],
    expected: [
      -45.2917029060677, -45.2917029060677, -45.2917637655708, -45.2979005812924, -48.3020028627075, -93.8262924258229, -718.421295390708,
      -16634.4072467154,
    ],
  },
];

describe('gaussianRbwRaisedCosineTraceDbm', () => {
  it('[numerical] matches the mpmath bin-by-bin quadrature (1e-9 dB, 1e-9 relative below -1e3 dB)', () => {
    for (const t of MPMATH_TRACES) {
      const got = gaussianRbwRaisedCosineTraceDbm({
        signalPowerDbm: -20,
        symbolRateHz: t.symbolRateHz,
        rollOff: t.rollOff,
        rbwHz: t.rbwHz,
        offsetsHz: t.offsetsHz,
      });
      expect(got).toBeInstanceOf(Float64Array);
      expect(got.length).toBe(t.offsetsHz.length);
      t.expected.forEach((expected, i) => {
        const tolerance = Math.max(1e-9, Math.abs(expected) * 1e-9);
        expect(Math.abs((got[i] as number) - expected)).toBeLessThan(tolerance);
        check(`MPMATH-TRACE-${t.name}`, 'independent-benchmark', expected, got[i] as number, tolerance, 1e-9);
      });
    }
  });

  it('[regression] every element equals the single-point function at the same offset (array and start/step forms)', () => {
    const next = rng(20261218);
    for (let c = 0; c < 20; c += 1) {
      const symbolRateHz = 1e3 * 10 ** (next() * 5);
      const rollOff = next();
      const rbwHz = symbolRateHz * 10 ** (next() * 3 - 2);
      const args = { signalPowerDbm: 10 * (next() - 0.5), symbolRateHz, rollOff, rbwHz };
      const startOffsetHz = -1.2 * symbolRateHz;
      const stepHz = (2.4 * symbolRateHz) / 63;
      const range = gaussianRbwRaisedCosineTraceDbm({ ...args, startOffsetHz, stepHz, count: 64 });
      const offsetsHz = Array.from({ length: 64 }, (_, i) => startOffsetHz + i * stepHz);
      const list = gaussianRbwRaisedCosineTraceDbm({ ...args, offsetsHz: Float64Array.from(offsetsHz) });
      offsetsHz.forEach((offsetHz, i) => {
        const single = gaussianRbwRaisedCosineReadingDbm({ ...args, offsetHz });
        expect(Math.abs((range[i] as number) - single)).toBeLessThan(1e-12);
        expect(list[i]).toBe(range[i]);
        if (i % 16 === 0) check('TRACE-VS-SINGLE', 'cross-edition-regression', single, range[i] as number, 1e-12);
      });
    }
  });

  it('[regression] roll-off 0 equals the flat rectangle of width Rs read through the same filter', () => {
    const RS = 1e6;
    for (const rbwHz of [5e4, 1e5, 1e6]) {
      const got = gaussianRbwRaisedCosineTraceDbm({
        signalPowerDbm: -20,
        symbolRateHz: RS,
        rollOff: 0,
        rbwHz,
        startOffsetHz: -1e6,
        stepHz: 1e5,
        count: 21,
      });
      got.forEach((value, i) => {
        const flat = gaussianRbwSignalReadingDbm({ signalPowerDbm: -20, occupiedBandwidthHz: RS, rbwHz, offsetHz: -1e6 + i * 1e5 });
        expect(Math.abs(value - flat)).toBeLessThan(1e-9);
        if (i % 10 === 0) check('TRACE-ROLLOFF-0-RECTANGLE', 'cross-edition-regression', flat, value, 1e-9);
      });
    }
  });

  it('[analytical] an RBW far below the carrier reads P ENBW / Rs across the flat top and P RC(f) ENBW / Rs at the half-power corner', () => {
    const rbwHz = 1e3;
    const flat = gaussianRbwRaisedCosineTraceDbm({
      signalPowerDbm: -20,
      symbolRateHz: 1e6,
      rollOff: 0.35,
      rbwHz,
      offsetsHz: [0, 1e5, -3e5],
    });
    const expected = -20 + 10 * Math.log10((ENBW_FACTOR * rbwHz) / 1e6);
    for (const value of flat) {
      expect(Math.abs(value - expected)).toBeLessThan(1e-9);
      check('TRACE-NARROW-FLAT-TOP', 'analytical-limit', expected, value, 1e-9);
    }
    const [half] = gaussianRbwRaisedCosineTraceDbm({ signalPowerDbm: -20, symbolRateHz: 1e6, rollOff: 0.35, rbwHz: 100, offsetsHz: [5e5] });
    const expectedHalf = -20 + 10 * Math.log10((0.5 * ENBW_FACTOR * 100) / 1e6);
    expect(Math.abs((half as number) - expectedHalf)).toBeLessThan(1e-4);
    check('TRACE-NARROW-ROLLOFF-HALF', 'analytical-limit', expectedHalf, half as number, 1e-4);
  });

  it('[analytical] an RBW far above the carrier reads the CW value P exp(-4 ln2 offset^2 / rbw^2)', () => {
    const rbwHz = 1e9;
    const offsetsHz = [0, 3e8, -5e8];
    const got = gaussianRbwRaisedCosineTraceDbm({ signalPowerDbm: -20, symbolRateHz: 1e6, rollOff: 0.35, rbwHz, offsetsHz });
    offsetsHz.forEach((offsetHz, i) => {
      const expected = -20 - (10 * Math.LOG10E * 4 * Math.LN2 * offsetHz * offsetHz) / (rbwHz * rbwHz);
      expect(Math.abs((got[i] as number) - expected)).toBeLessThan(1e-4);
      check('TRACE-WIDE-RBW-CW', 'analytical-limit', expected, got[i] as number, 1e-4);
    });
  });

  it('[property] seeded: a symmetric trace is even in offset and never exceeds the carrier power', () => {
    const next = rng(4242);
    for (let c = 0; c < 15; c += 1) {
      const symbolRateHz = 1e4 * 10 ** (next() * 3);
      const args = { signalPowerDbm: 3, symbolRateHz, rollOff: next(), rbwHz: symbolRateHz * 10 ** (next() * 3 - 2) };
      const trace = gaussianRbwRaisedCosineTraceDbm({
        ...args,
        startOffsetHz: -2 * symbolRateHz,
        stepHz: (4 * symbolRateHz) / 100,
        count: 101,
      });
      for (let i = 0; i <= 100; i += 1) {
        expect(Math.abs((trace[i] as number) - (trace[100 - i] as number))).toBeLessThan(1e-9);
        expect(trace[i] as number).toBeLessThanOrEqual(args.signalPowerDbm + 1e-12);
      }
    }
  });

  it('rejects invalid input with RftkDomainError', () => {
    const carrier = { signalPowerDbm: -20, symbolRateHz: 1e6, rollOff: 0.35, rbwHz: 1e5 };
    const range = { startOffsetHz: 0, stepHz: 1e3, count: 4 };
    for (const bad of [
      { signalPowerDbm: Number.NaN },
      { symbolRateHz: 0 },
      { rollOff: 1.5 },
      { rollOff: -0.1 },
      { rbwHz: 0 },
      { rbwHz: -1 },
    ]) {
      expect(() => gaussianRbwRaisedCosineTraceDbm({ ...carrier, ...bad, ...range })).toThrow(RftkDomainError);
    }
    for (const bad of [
      { count: 0 },
      { count: 1.5 },
      { count: -2 },
      { count: Number.NaN },
      { count: 2 ** 30 },
      { stepHz: Number.POSITIVE_INFINITY },
      { startOffsetHz: Number.NaN },
    ]) {
      expect(() => gaussianRbwRaisedCosineTraceDbm({ ...carrier, ...range, ...bad })).toThrow(RftkDomainError);
    }
    expect(() => gaussianRbwRaisedCosineTraceDbm({ ...carrier, offsetsHz: [0, Number.NaN] })).toThrow(RftkDomainError);
    expect(() => gaussianRbwRaisedCosineTraceDbm({ ...carrier, offsetsHz: [0, Number.POSITIVE_INFINITY] })).toThrow(RftkDomainError);
    expect(() => gaussianRbwRaisedCosineTraceDbm({ ...carrier, offsetsHz: [0], ...range } as never)).toThrow(RftkDomainError);
    expect(() => gaussianRbwRaisedCosineTraceDbm({ ...carrier } as never)).toThrow(RftkDomainError);
    expect(() => gaussianRbwRaisedCosineTraceDbm({ ...carrier, startOffsetHz: 0, stepHz: 1 } as never)).toThrow(RftkDomainError);
    // Past 1e7 sigma beyond the edge: the same domain error as the single-point function.
    expect(() => gaussianRbwRaisedCosineTraceDbm({ ...carrier, offsetsHz: [0, 6e13] })).toThrow(RftkDomainError);
    expect(() => gaussianRbwRaisedCosineTraceDbm({ ...carrier, startOffsetHz: 0, stepHz: 1e13, count: 10 })).toThrow(RftkDomainError);
  });

  it('an empty offsetsHz array returns an empty trace', () => {
    expect(gaussianRbwRaisedCosineTraceDbm({ signalPowerDbm: 0, symbolRateHz: 1e6, rollOff: 0.2, rbwHz: 1e4, offsetsHz: [] }).length).toBe(
      0,
    );
  });
});
