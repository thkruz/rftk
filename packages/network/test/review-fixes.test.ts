// Tests for the review findings F1 to F14 (v2-audit/physical-lab/network-review/REVIEW.md). Expected values are closed
// forms or hand-written literals, never read back from the package.
import { describe, expect, it } from 'vitest';
import {
  applyMatchedTone,
  applyTwoTones,
  cascadeTraces,
  channelsAllZero,
  createNetworkTrace,
  exactSampleIndex,
  insertionLossAt,
  isNetworkTrace,
  NETWORK_MAX_TEXT_BYTES,
  parseNetworkTraceJson,
  readTouchstone,
  reflectionView,
  reflectionViewAt,
  sampleAt,
  serializeNetworkTrace,
  twoPortSAt,
  writeTouchstone,
} from '../src';
import { c, twoPort } from './helpers';

const msgOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  return 'DID NOT THROW';
};

const ONE_PATH = '# MHz S RI R 50\n100 0.1 0 0.9 0 0 0 0 0\n200 0.2 0 0.8 0 0 0 0 0\n';
const ALL = ['s11', 's21', 's12', 's22'] as const;

describe('F1 bridge refuses undeclared channels', () => {
  it('a one-path file read without a declaration is refused by twoPortSAt and cascadeTraces', () => {
    const tr = readTouchstone(ONE_PATH, 2);
    expect(tr.channelsDeclared).toBe(false);
    expect(msgOf(() => twoPortSAt(tr, 100e6))).toMatch(/channelsDeclared is false/u);
    expect(msgOf(() => cascadeTraces(tr, tr))).toMatch(/channelsDeclared is false/u);
  });
  it('the same file read with measuredChannels s11 and s21 is refused for the missing channels', () => {
    const tr = readTouchstone(ONE_PATH, 2, { measuredChannels: ['s11', 's21'] });
    expect(msgOf(() => twoPortSAt(tr, 100e6))).toMatch(/absent: s12, s22/u);
    expect(msgOf(() => cascadeTraces(tr, tr))).toMatch(/absent: s12, s22/u);
  });
  it('the same file read with all four declared is accepted and carries the reference impedance', () => {
    const tr = readTouchstone(ONE_PATH, 2, { measuredChannels: [...ALL] });
    expect(twoPortSAt(tr, 100e6)).toEqual({ s11: c(0.1), s21: c(0.9), s12: c(0), s22: c(0), referenceOhms: 50 });
    const out = cascadeTraces(tr, tr);
    expect(out.channelsDeclared).toBe(true);
    expect(isNetworkTrace(out)).toBe(true);
  });
  it('the reference impedance follows the file, not a default', () => {
    const tr = readTouchstone('# MHz S RI R 75\n100 0 0 1 0 1 0 0 0\n', 2, { measuredChannels: [...ALL] });
    expect(twoPortSAt(tr, 100e6).referenceOhms).toBe(75);
  });
});

describe('F2 and F8 hostile number tokens', () => {
  it('a 200000-digit token followed by a bad character is rejected quickly', () => {
    const t0 = performance.now();
    const m = msgOf(() => readTouchstone(`# Hz S RI\n${'1'.repeat(200000)}x 0 0\n`, 1));
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(m).toMatch(/^Touchstone line 2: /u);
    expect(m).toMatch(/longer than 64 characters/u);
    expect(m.length).toBeLessThan(200);
  });
  it('the same hostile token as a value, as R and as a bare 8 MiB token is rejected quickly', () => {
    const big = '1'.repeat(NETWORK_MAX_TEXT_BYTES - 64);
    for (const text of [`# Hz S RI\n1 ${big}x 0\n`, `# Hz S RI R ${big}x\n1 0 0\n`, `# Hz S RI\n${big}\n`, `# Hz S RI\n1 ${big} 0\n`]) {
      const t0 = performance.now();
      const m = msgOf(() => readTouchstone(text, 1));
      expect(performance.now() - t0).toBeLessThan(15000);
      expect(m).toMatch(/^Touchstone line [12]: /u);
      expect(m.length).toBeLessThan(200);
    }
  });
  it('64 characters are accepted, 65 are not', () => {
    const ok = `1${'0'.repeat(63)}`;
    expect(ok.length).toBe(64);
    expect(readTouchstone(`# Hz S RI\n1 ${ok} 0\n`, 1).channels.s11?.[0]?.re).toBe(1e63);
    expect(readTouchstone(`# Hz S RI\n1 0 ${ok}\n`, 1).channels.s11?.[0]?.im).toBe(1e63); // at the end of the line
    expect(readTouchstone(`# Hz S RI R ${ok}\n1 0 0\n`, 1).referenceOhms).toBe(1e63);
    expect(readTouchstone(`# Hz S RI\n1 0 ${ok}   \n`, 1).channels.s11?.[0]?.im).toBe(1e63); // trailing blanks
    expect(msgOf(() => readTouchstone(`# Hz S RI\n1 ${ok}0 0\n`, 1))).toMatch(/line 2/u);
    expect(msgOf(() => readTouchstone(`# Hz S RI R ${ok}0\n1 0 0\n`, 1))).toMatch(/line 1/u);
  });
  it('a long digit run followed by a bad character below the cap is rejected linearly', () => {
    const m = msgOf(() => readTouchstone(`# Hz S RI\n1 ${'9'.repeat(60)}x 0\n`, 1));
    expect(m).toMatch(/is not a finite decimal number/u);
  });
});

describe('F7 value count is bounded before tokens are allocated', () => {
  it('one 8 MiB line of values is rejected as too many values, quickly', () => {
    const line = `1${' 1'.repeat(4_000_000)}`;
    expect(line.length).toBeLessThan(NETWORK_MAX_TEXT_BYTES);
    const t0 = performance.now();
    const m = msgOf(() => readTouchstone(`# Hz S RI\n${line}\n`, 1));
    expect(performance.now() - t0).toBeLessThan(15000);
    expect(m).toBe('Touchstone line 2: too many values on the line (more than 32): a point has 3 values');
  });
  it('an 8 MiB option line is rejected as too many tokens', () => {
    const m = msgOf(() => readTouchstone(`# ${'Hz '.repeat(2_000_000)}\n1 0 0\n`, 1));
    expect(m).toBe('Touchstone line 1: more than 16 tokens on the option line');
  });
  it('32 tokens are still counted as values and 33 are refused outright', () => {
    expect(msgOf(() => readTouchstone(`# Hz S RI\n1${' 0'.repeat(32)}\n`, 1))).toMatch(/too many values on the line \(more than 32\)/u);
    expect(msgOf(() => readTouchstone(`# Hz S RI\n1${' 0'.repeat(31)}\n`, 1))).toMatch(
      /too many values on the line: a point has 3 values/u,
    );
  });
});

describe('F8 raw input echoed in an error is cut at 40 characters', () => {
  const forty = '1'.repeat(40);
  it('non-numeric and non-finite tokens', () => {
    expect(msgOf(() => readTouchstone(`# Hz S RI\n1 ${'1'.repeat(60)}x 0\n`, 1))).toBe(
      `Touchstone line 2: "${forty}..." is not a finite decimal number`,
    );
    expect(msgOf(() => readTouchstone(`# Hz S RI\n1 1e${'9'.repeat(62)} 0\n`, 1))).toBe(
      `Touchstone line 2: "1e${'9'.repeat(38)}..." is not finite`,
    );
  });
  it('frequency tokens in the negative and not-increasing messages', () => {
    expect(msgOf(() => readTouchstone(`# Hz S RI\n-${forty}1 0 0\n`, 1))).toBe(
      `Touchstone line 2: frequency -${'1'.repeat(39)}... is negative`,
    );
    const hi = '9'.repeat(60);
    const lo = '1'.repeat(60);
    expect(msgOf(() => readTouchstone(`# Hz S RI\n${hi} 0 0\n${lo} 0 0\n`, 1))).toBe(
      `Touchstone line 3: frequency ${forty}... is not greater than the previous point (frequencies must strictly increase)`,
    );
  });
  it('option-line tokens', () => {
    expect(msgOf(() => readTouchstone(`# ${'x'.repeat(70)}\n1 0 0\n`, 1))).toBe(
      `Touchstone line 1: option-line token "${'x'.repeat(40)}..." is longer than 64 characters`,
    );
    expect(msgOf(() => readTouchstone(`# ${'x'.repeat(50)}\n1 0 0\n`, 1))).toBe(
      `Touchstone line 1: unknown option-line token "${'x'.repeat(40)}..."`,
    );
    expect(msgOf(() => readTouchstone(`# R -${'1'.repeat(59)}\n1 0 0\n`, 1))).toMatch(/must be a real positive number/u);
    expect(msgOf(() => readTouchstone(`# R -${'1'.repeat(59)}\n1 0 0\n`, 1)).length).toBeLessThan(160);
  });
});

describe('F9 and F10 angle and dB bounds', () => {
  it('angle magnitude above 1e6 degrees is refused naming the line, 1e6 is accepted', () => {
    expect(msgOf(() => readTouchstone('# Hz S MA\n1 1 1e308\n', 1))).toBe(
      'Touchstone line 2: angle 1e+308 degrees is beyond +-1000000 degrees',
    );
    expect(msgOf(() => readTouchstone('# Hz S MA\n1 1 1000001\n', 1))).toMatch(/line 2: angle 1000001 degrees/u);
    expect(msgOf(() => readTouchstone('# Hz S MA\n1 1 -1000001\n', 1))).toMatch(/line 2: angle -1000001 degrees/u);
    expect(readTouchstone('# Hz S MA\n1 1 1000000\n', 1).channels.s11?.length).toBe(1);
    expect(readTouchstone('# Hz S MA\n1 1 -1000000\n', 1).channels.s11?.length).toBe(1);
    expect(msgOf(() => readTouchstone('# Hz S DB\n1 0 1e7\n', 1))).toMatch(/line 2: angle/u);
  });
  it('the line named is the first line of a split point', () => {
    expect(msgOf(() => readTouchstone('# Hz S MA\n1\n1 1e9\n', 1))).toMatch(/^Touchstone line 2: angle/u);
  });
  it('dB outside [-2000, 2000] is refused, the bounds are accepted and keep a nonzero magnitude', () => {
    expect(msgOf(() => readTouchstone('# Hz S DB\n100 -8000 0\n', 1))).toBe(
      'Touchstone line 2: dB value -8000 is outside [-2000, 2000] dB',
    );
    expect(msgOf(() => readTouchstone('# Hz S DB\n100 2001 0\n', 1))).toMatch(/outside/u);
    expect(msgOf(() => readTouchstone('# Hz S DB\n100 -2001 0\n', 1))).toMatch(/outside/u);
    const lo = readTouchstone('# Hz S DB\n100 -2000 0\n', 1).channels.s11?.[0]?.re as number;
    expect(lo / 1e-100).toBeCloseTo(1, 9);
    const hi = readTouchstone('# Hz S DB\n100 2000 0\n', 1).channels.s11?.[0]?.re as number;
    expect(hi / 1e100).toBeCloseTo(1, 9);
  });
});

describe('F3 and F11 one definition of |S11| for the passivity decision', () => {
  it('exactly 1 is passive: SWR infinite, open for +1, reactive for a unit-magnitude phase', () => {
    const open = reflectionView(c(1, 0), 50);
    expect(open.nonPassive).toBe(false);
    expect(open.swr).toEqual({ kind: 'infinite' });
    expect(open.impedance).toEqual({ kind: 'open' });
    const short = reflectionView(c(-1, 0), 50);
    expect(short.swr).toEqual({ kind: 'infinite' });
    expect(short.impedance).toEqual({ kind: 'value', ohms: { re: 0, im: 0 } });
    const reactive = reflectionView(c(0, 1), 50);
    expect(reactive.nonPassive).toBe(false);
    expect(reactive.swr).toEqual({ kind: 'infinite' });
    const z = reactive.impedance as { kind: 'value'; ohms: { re: number; im: number } };
    expect(z.ohms.re).toBeCloseTo(0, 12);
    expect(z.ohms.im).toBeCloseTo(50, 9); // Z = Z0 (1 + j)/(1 - j) = j Z0
  });
  it.each([2.5, 2.6, 5.5, 8, 10.2])('MA line "100 1 %s" (unit magnitude, lossless reactance) is the |Gamma| = 1 case', (deg) => {
    const tr = readTouchstone(`# MHz S MA R 50\n100 1 ${deg}\n`, 1);
    const v = reflectionViewAt(tr, 100e6);
    expect(v.nonPassive).toBe(false);
    expect(v.swr).toEqual({ kind: 'infinite' });
    const z = v.impedance as { kind: 'value'; ohms: { re: number; im: number } };
    expect(z.kind).toBe('value');
    // Z = Z0 j cot(theta/2) for Gamma = exp(j theta)
    const expected = 50 / Math.tan((deg * Math.PI) / 360);
    expect(Math.abs(z.ohms.re)).toBeLessThan(1e-6 * expected);
    expect(Math.abs(z.ohms.im - expected)).toBeLessThan(1e-9 * expected);
  });
  it('one ulp below 1 is passive with a finite SWR near 2^54', () => {
    const below = 1 - 2 ** -53;
    const v = reflectionView(c(below, 0), 50);
    expect(v.nonPassive).toBe(false);
    const swr = v.swr as { kind: 'value'; swr: number };
    expect(swr.kind).toBe('value');
    expect(swr.swr / 2 ** 54).toBeCloseTo(1, 9);
  });
  it('one ulp above 1 is non-passive and is not clamped (the core refuses it too)', () => {
    const above = 1 + 2 ** -52;
    for (const g of [c(above, 0), c(0, above), c(0.7071067811865476, 0.7071067811865476)]) {
      const v = reflectionView(g, 50);
      expect(v.nonPassive).toBe(true);
      expect(v.swr).toEqual({ kind: 'non-passive' });
      expect(v.impedance).toEqual({ kind: 'non-passive' });
      expect(v.magnitude).toBeGreaterThan(1);
    }
  });
  it('z0Ohms is validated on the non-passive branch as well', () => {
    expect(msgOf(() => reflectionView(c(2, 0), -50))).toBe('z0Ohms = -50 ohm must be > 0');
    expect(msgOf(() => reflectionView(c(0.1, 0), 0))).toBe('z0Ohms = 0 ohm must be > 0');
  });
  it('exactly |S11|^2 = 1 in floating point uses the core formula, not the unit-circle shortcut', () => {
    // 0.8^2 + 0.6^2 === 1 exactly; the closed form (Z0 (1+g)/(1-g)) gives 150 for Z0 = 50 (hand calculation:
    // (1.8 + 0.6j)/(0.2 - 0.6j) = 3j, times 50)
    const z = reflectionView(c(0.8, 0.6), 50).impedance as { kind: 'value'; ohms: { re: number; im: number } };
    expect(z.ohms.im).toBe(150);
    expect(Math.abs(z.ohms.re)).toBeLessThan(1e-12);
  });
  it('unit-circle form: purely reactive, exact real part, open when Re = 1', () => {
    const v = reflectionView(c(Math.cos((2.5 * Math.PI) / 180), Math.sin((2.5 * Math.PI) / 180)), 75);
    expect(v.nonPassive).toBe(false);
    const re = Math.cos((2.5 * Math.PI) / 180);
    const im = Math.sin((2.5 * Math.PI) / 180);
    expect(re * re + im * im).toBeGreaterThan(1); // the case under test: the core would throw
    const z = v.impedance as { kind: 'value'; ohms: { re: number; im: number } };
    expect(z.ohms.re).toBe(0);
    expect(Math.abs(z.ohms.im / (75 / Math.tan((1.25 * Math.PI) / 180)) - 1)).toBeLessThan(1e-12);
    // hypot rounds to exactly 1, the sum of squares to 1 + 2^-52, and Re = 1: an open circuit, not a division by zero
    const nearOpen = reflectionView(c(1, 1.1e-8), 50);
    expect(1 * 1 + 1.1e-8 * 1.1e-8).toBeGreaterThan(1);
    expect(nearOpen.nonPassive).toBe(false);
    expect(nearOpen.impedance).toEqual({ kind: 'open' });
    expect(nearOpen.swr).toEqual({ kind: 'infinite' });
  });
});

describe('F4 an omitted channelsDeclared is false', () => {
  it('createNetworkTrace and the JSON parser default to undeclared', () => {
    const t = twoPort([1e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) });
    expect(t.channelsDeclared).toBe(true);
    const doc = JSON.parse(serializeNetworkTrace(t)) as Record<string, unknown>;
    delete doc.channelsDeclared;
    const back = parseNetworkTraceJson(JSON.stringify(doc));
    expect(back.channelsDeclared).toBe(false);
    expect(msgOf(() => twoPortSAt(back, 1e6))).toMatch(/channelsDeclared is false/u);
    doc.channelsDeclared = true;
    expect(parseNetworkTraceJson(JSON.stringify(doc)).channelsDeclared).toBe(true);
    const built = createNetworkTrace({
      frequenciesHz: [1e6],
      referenceOhms: 50,
      portCount: 1,
      presentChannels: ['s11'],
      channels: { s11: [c(0)] },
    });
    expect(built.channelsDeclared).toBe(false);
  });
});

describe('F5 grid spacing exactly at 4 tolerances is refused', () => {
  it('[4503749999981985, 4503750000000000] Hz differ by exactly 4e-12 times the larger', () => {
    const lo = 4503749999981985;
    const hi = 4503750000000000;
    expect(hi - lo).toBe(4 * 1e-12 * hi); // 18015, exact in doubles
    const m = msgOf(() =>
      createNetworkTrace({
        frequenciesHz: [lo, hi],
        referenceOhms: 50,
        portCount: 1,
        presentChannels: ['s11'],
        channels: { s11: [c(0), c(0)] },
      }),
    );
    expect(m).toBe(`network trace: frequencies ${lo} and ${hi} are closer than the match tolerance`);
  });
});

describe('F12 only the validating constructor makes a trace', () => {
  const real = twoPort([1e6, 2e6], { s11: c(0.1), s21: c(0.9), s12: c(0.05), s22: c(0.2) });
  const lookalikes: [string, unknown][] = [
    ['spread copy', { ...real }],
    ['JSON clone', JSON.parse(JSON.stringify(real))],
    ['short validity', { ...real, validity: [] }],
    ['null', null],
    ['string', 'trace'],
  ];
  it.each(lookalikes)('every public function refuses a %s', (_name, fake) => {
    const f = fake as never;
    const calls: (() => unknown)[] = [
      () => sampleAt(f, 's11', 1e6),
      () => exactSampleIndex(f, 1e6),
      () => channelsAllZero(f),
      () => insertionLossAt(f, 1e6),
      () => reflectionViewAt(f, 1e6),
      () => applyMatchedTone(f, { frequencyHz: 1e6, inputDbm: 0 }),
      () => applyTwoTones(f, { wantedHz: 1e6, wantedDbm: 0, interfererHz: 2e6, interfererDbm: 0 }),
      () => writeTouchstone(f),
      () => serializeNetworkTrace(f),
      () => twoPortSAt(f, 1e6),
      () => cascadeTraces(f, real),
      () => cascadeTraces(real, f),
    ];
    for (const call of calls) expect(msgOf(call)).toMatch(/^network trace: not a NetworkTrace/u);
  });
  it('real traces from every source are recognised', () => {
    expect(isNetworkTrace(real)).toBe(true);
    expect(isNetworkTrace(readTouchstone(ONE_PATH, 2))).toBe(true);
    expect(isNetworkTrace(parseNetworkTraceJson(serializeNetworkTrace(real)))).toBe(true);
    expect(isNetworkTrace({})).toBe(false);
    expect(isNetworkTrace(null)).toBe(false);
    expect(isNetworkTrace(0)).toBe(false);
    expect(isNetworkTrace('a')).toBe(false);
    expect(isNetworkTrace(undefined)).toBe(false);
  });
});

describe('blanks around tokens', () => {
  it('leading and trailing spaces and tabs are ignored on every kind of line', () => {
    const t = readTouchstone(' \t# Hz S RI R 50 \t\n\t1 \t 0.5 \t0.25\t \n  \t \n \t2 0.5 0.75  \n', 1);
    expect([...t.frequenciesHz]).toEqual([1, 2]);
    expect(t.channels.s11).toEqual([c(0.5, 0.25), c(0.5, 0.75)]);
  });
  it('a blank-only line between the values of a split point is skipped, one after the point too', () => {
    const t = readTouchstone('# Hz S RI\n1 0.5\n   \t\n0.25\n \n', 1);
    expect(t.channels.s11).toEqual([c(0.5, 0.25)]);
  });
  it('a blank-only line before the option line is skipped', () => {
    expect(readTouchstone('   \n# Hz S RI\n1 0 0\n', 1).frequenciesHz.length).toBe(1);
  });
  it('a data line with exactly the needed values and trailing blanks is not "too many"', () => {
    expect(readTouchstone('# Hz S RI\n1 0 0 \n', 1).frequenciesHz.length).toBe(1);
    expect(readTouchstone('# Hz S RI\n1 0 0 0 0 0 0 0 0   \n', 2).frequenciesHz.length).toBe(1);
  });
});
