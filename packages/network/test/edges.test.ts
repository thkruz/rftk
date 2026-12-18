// Boundary and message tests that pin each guard, found by the scoped Stryker run (see MUTATIONS.md).
import { describe, expect, it } from 'vitest';
import {
  applyMatchedTone,
  cascadeTraces,
  createNetworkTrace,
  insertionLoss,
  NETWORK_MAX_POINTS,
  NETWORK_MAX_TEXT_BYTES,
  parseNetworkTraceJson,
  readTouchstone,
  reflectionView,
  sampleAt,
  writeTouchstone,
} from '../src';
import { utf8Length } from '../src/text';
import { c, forwardOnly, twoPort } from './helpers';

const msgOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  return 'DID NOT THROW';
};

describe('utf8Length equals the encoder at every boundary', () => {
  const cases = [
    '',
    'a',
    '\u007f',
    '\u0080',
    '\u07ff',
    '\u0800',
    '\u20ac',
    '\ud7ff',
    '\ue000',
    '\uffff',
    '\ud800',
    '\udbff',
    '\udc00',
    '\udfff',
    'a\ud800',
    '\ud800a',
    '\ud800\ud800',
    '\udc00\udc00',
    '\udc00\ud800',
    '\ud800\udc00',
    '\udbff\udfff',
    '\ud83d\ude00',
    'a\ud83d\ude00b',
    '\u20ac\udc00',
    'a\udc00',
    '\u07ff\udc00',
    '\u00e9\udc00',
    '\ud800\udbff',
    '\udbff\udc00',
    '\ud7ff\udc00',
    'x\ud800',
    '\ud800\ue000',
    '\ud801\udc01\ud801',
  ];
  for (const s of cases) {
    it(`U+${[...s].map((ch) => (ch.codePointAt(0) as number).toString(16)).join('+') || 'empty'}`, () => {
      expect(utf8Length(s)).toBe(new TextEncoder().encode(s).length);
    });
  }
});

describe('text and token messages', () => {
  it('names the input kind when text is oversized or not a string', () => {
    expect(msgOf(() => readTouchstone(5 as unknown as string, 1))).toMatch(/^Touchstone: input must be a string/u);
    expect(msgOf(() => readTouchstone(' '.repeat(NETWORK_MAX_TEXT_BYTES + 1), 1))).toMatch(
      /^Touchstone: input is larger than 8388608 bytes/u,
    );
    expect(msgOf(() => parseNetworkTraceJson(5 as unknown as string))).toMatch(/^network trace JSON: input must be a string/u);
    expect(msgOf(() => parseNetworkTraceJson(' '.repeat(NETWORK_MAX_TEXT_BYTES + 1)))).toMatch(
      /^network trace JSON: input is larger than/u,
    );
  });
  it('quotes a bad token whole up to 40 characters and cuts it with an ellipsis above', () => {
    const t40 = 'z'.repeat(40);
    const t41 = 'z'.repeat(41);
    expect(msgOf(() => readTouchstone(`# Hz S RI\n1 ${t40} 0\n`, 1))).toBe(`Touchstone line 2: "${t40}" is not a finite decimal number`);
    expect(msgOf(() => readTouchstone(`# Hz S RI\n1 ${t41} 0\n`, 1))).toBe(`Touchstone line 2: "${t40}..." is not a finite decimal number`);
  });
  it('the reference resistance message quotes the offending text', () => {
    expect(msgOf(() => readTouchstone('# Hz S RI R 50j\n1 0 0\n', 1))).toBe(
      'Touchstone line 1: reference resistance "50j" must be a real positive number of ohms',
    );
  });
  it('JSON unknown-key message cuts long keys at 40 characters', () => {
    const base = { schema: 'rftk.network-trace/1' };
    const k40 = 'k'.repeat(40);
    const k41 = 'k'.repeat(41);
    expect(msgOf(() => parseNetworkTraceJson(JSON.stringify({ ...base, [k40]: 1 })))).toBe(
      `network trace JSON: unknown field "${k40}" in document`,
    );
    expect(msgOf(() => parseNetworkTraceJson(JSON.stringify({ ...base, [k41]: 1 })))).toBe(
      `network trace JSON: unknown field "${k40}..." in document`,
    );
  });
  it('requireFinite messages name the quantity', () => {
    expect(msgOf(() => insertionLoss(c(Number.NaN, 0)))).toMatch(/^s21\.re must be a finite number/u);
    expect(msgOf(() => insertionLoss(c(0, Number.NaN)))).toMatch(/^s21\.im must be a finite number/u);
    expect(msgOf(() => reflectionView(c(Number.NaN, 0), 50))).toMatch(/^s11\.re must be a finite number/u);
    expect(msgOf(() => reflectionView(c(0, Number.NaN), 50))).toMatch(/^s11\.im must be a finite number/u);
    const t = forwardOnly([1e6], c(0), c(1));
    expect(msgOf(() => sampleAt(t, 's21', Number.NaN))).toMatch(/^frequencyHz must be a finite number/u);
  });
  it('the DB writer, the writer column list and the noise message are exact', () => {
    const partial = forwardOnly([1e6], c(0), c(1));
    expect(msgOf(() => writeTouchstone(partial))).toContain('needs s11, s21, s12, s22; absent: s12, s22.');
    const ok = twoPort([1e6], { s11: c(0.1), s21: c(0.2), s12: c(0.3), s22: c(0.4) });
    expect(writeTouchstone(ok)).toContain('1000000 0.1 0 0.2 0 0.3 0 0.4 0\n');
  });
});

describe('constructor messages and defaults', () => {
  const base = {
    frequenciesHz: [1, 2],
    referenceOhms: 50,
    portCount: 1 as const,
    presentChannels: ['s11' as const],
    channels: { s11: [c(0), c(0)] },
  };
  it('names the field that is wrong', () => {
    expect(msgOf(() => createNetworkTrace({ ...base, referenceOhms: Number.NaN }))).toMatch(/referenceOhms must be a finite number/u);
    expect(msgOf(() => createNetworkTrace({ ...base, presentChannels: 's11' as never }))).toMatch(/presentChannels must be an array/u);
    expect(msgOf(() => createNetworkTrace({ ...base, presentChannels: ['s33'] as never }))).toMatch(/unknown channel/u);
    expect(msgOf(() => createNetworkTrace({ ...base, presentChannels: [5] as never }))).toMatch(/unknown channel/u);
    expect(msgOf(() => createNetworkTrace({ ...base, channelsDeclared: 'yes' as never }))).toMatch(/channelsDeclared must be a boolean/u);
    expect(msgOf(() => createNetworkTrace({ ...base, frequenciesHz: '12' as never }))).toMatch(/frequenciesHz must be an array/u);
    expect(msgOf(() => createNetworkTrace({ ...base, frequenciesHz: [1, Number.NaN] }))).toMatch(
      /frequenciesHz\[1\] must be a finite number/u,
    );
    expect(msgOf(() => createNetworkTrace({ ...base, frequenciesHz: ['1', 2] as never }))).toMatch(
      /frequenciesHz\[0\] must be a finite number/u,
    );
  });
  it('defaults: validity has exactly one valid entry per point, undeclared flag defaults true', () => {
    const t = createNetworkTrace(base);
    expect(t.validity.length).toBe(2);
    expect(t.validity.every((v) => v.valid)).toBe(true);
    expect(t.channelsDeclared).toBe(true);
    expect(Object.isFrozen(t.validity)).toBe(true);
  });
  it('frequency spacing at the match tolerance: 4 tolerances apart is refused, 8 is accepted', () => {
    const tol = 1e-12;
    const mk = (gap: number) => () => createNetworkTrace({ ...base, frequenciesHz: [1e9, 1e9 * (1 + gap)] });
    expect(mk(3 * tol)).toThrow(/closer than the match tolerance/u);
    expect(mk(8 * tol)).not.toThrow();
  });
  it('the match tolerance is relative to the LARGER of the two frequencies', () => {
    // f and g differ by n ulp where the tolerance times max accepts and the tolerance times min would not
    const f = 1.000088900581341;
    const g = 1.000088900582341;
    const t = createNetworkTrace({ ...base, frequenciesHz: [g], channels: { s11: [c(0.5)] } });
    expect(sampleAt(t, 's11', f)).toEqual(c(0.5));
  });
  it('a request a hair above an interior sample still finds it (lower neighbour)', () => {
    const t = createNetworkTrace({ ...base, frequenciesHz: [1e6, 2e6, 3e6], channels: { s11: [c(1), c(2), c(3)] } });
    for (const f of [1e6, 2e6, 3e6]) {
      expect(sampleAt(t, 's11', f * (1 + 5e-13)).re).toBe(f / 1e6);
      expect(sampleAt(t, 's11', f * (1 - 5e-13)).re).toBe(f / 1e6);
    }
    expect(() => sampleAt(t, 's11', 2e6 * (1 + 2e-12))).toThrow(/not a sample/u);
    expect(() => sampleAt(t, 's11', 2e6 * (1 - 2e-12))).toThrow(/not a sample/u);
  });
});

describe('cascade guards', () => {
  const a = twoPort([1e6, 2e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) });
  it('refuses different lengths and different values of the grid', () => {
    expect(msgOf(() => cascadeTraces(a, twoPort([1e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) })))).toMatch(
      /identical frequency grids/u,
    );
    expect(msgOf(() => cascadeTraces(a, twoPort([1e6, 2e6, 3e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) })))).toMatch(
      /identical frequency grids/u,
    );
    expect(msgOf(() => cascadeTraces(twoPort([1e6, 2e6, 3e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) }), a))).toMatch(
      /identical frequency grids/u,
    );
    expect(msgOf(() => cascadeTraces(a, twoPort([1e6, 2.5e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) })))).toMatch(
      /identical frequency grids/u,
    );
    expect(msgOf(() => cascadeTraces(a, twoPort([1e6, 2e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) }, 75)))).toMatch(
      /equal reference impedances/u,
    );
  });
  it('channelsDeclared of the result is declared only when both inputs are declared', () => {
    const mk = (declared: boolean) =>
      createNetworkTrace({
        frequenciesHz: [1e6],
        referenceOhms: 50,
        portCount: 2,
        presentChannels: ['s11', 's21', 's12', 's22'],
        channels: { s11: [c(0)], s21: [c(1)], s12: [c(1)], s22: [c(0)] },
        channelsDeclared: declared,
      });
    expect(cascadeTraces(mk(true), mk(true)).channelsDeclared).toBe(true);
    expect(cascadeTraces(mk(true), mk(false)).channelsDeclared).toBe(false);
    expect(cascadeTraces(mk(false), mk(true)).channelsDeclared).toBe(false);
    expect(cascadeTraces(mk(false), mk(false)).channelsDeclared).toBe(false);
  });
});

describe('reader syntax edges', () => {
  it('decimal forms', () => {
    const v = (s: string) => readTouchstone(`# Hz S RI\n1 ${s} 0\n`, 1).channels.s11?.[0]?.re;
    expect(v('.25')).toBe(0.25);
    expect(v('5.')).toBe(5);
    expect(v('+.5e+1')).toBe(5);
    expect(v('-1E2')).toBe(-100);
    expect(v('12.34')).toBe(12.34);
    expect(v('0.5e-3')).toBe(0.0005);
    expect(() => v('.')).toThrow();
    expect(() => v('e5')).toThrow();
    expect(() => v('1e+')).toThrow();
  });
  it('runs of spaces and tabs separate values; leading and trailing blanks are ignored', () => {
    const t = readTouchstone('#  Hz   S\t\tRI  \n  1 \t 0.5    0.25\t \n', 1);
    expect(t.channels.s11?.[0]).toEqual(c(0.5, 0.25));
    expect(readTouchstone('# Hz S RI\n\t\t 1 \t\t 2  3 \t \n', 1).channels.s11?.[0]).toEqual(c(2, 3));
  });
  it('a zero magnitude is legal in MA, a tilde is a bad token and not a non-ASCII character', () => {
    expect(readTouchstone('# Hz S MA\n1 0 45\n', 1).channels.s11?.[0]).toEqual(c(0, 0));
    expect(msgOf(() => readTouchstone('# Hz S RI\n1 ~ 0\n', 1))).toBe('Touchstone line 2: "~" is not a finite decimal number');
    expect(msgOf(() => readTouchstone('# Hz S RI\n1 \u007f 0\n', 1))).toMatch(/control character 0x7f/u);
    expect(msgOf(() => readTouchstone('# Hz S RI\n1 \u0080 0\n', 1))).toMatch(/non-ASCII/u);
  });
  it('five tokens are a noise block only in a two-port file with a falling frequency', () => {
    const two = '# Hz S RI\n2 0 0 0 0 0 0 0 0\n';
    expect(msgOf(() => readTouchstone(`${two}1 1 2 3 4\n`, 2))).toMatch(/noise parameter block/u);
    expect(msgOf(() => readTouchstone(`${two}1 0 0 0 0 0 0 0 0\n`, 2))).toMatch(/not greater than the previous point/u);
    expect(msgOf(() => readTouchstone('# Hz S RI\n2 0 0\n1 1 2\n', 1))).toMatch(/not greater than the previous point/u);
    expect(msgOf(() => readTouchstone('# Hz S RI\n2 0 0\n1 1 2 3 4\n', 1))).toMatch(/not greater than the previous point/u);
    expect(msgOf(() => readTouchstone(`${two}2 1 2 3 4\n`, 2))).toMatch(/noise parameter block/u);
  });
  it('line numbers of end-of-file errors count the final empty line', () => {
    expect(msgOf(() => readTouchstone('# Hz S RI\n', 1))).toBe('Touchstone line 2: no data points');
    expect(msgOf(() => readTouchstone('# Hz S RI', 1))).toBe('Touchstone line 1: no data points');
    expect(msgOf(() => readTouchstone('', 1))).toBe('Touchstone line 1: no option line');
  });
  it('a flagged first point is refused by the writer', () => {
    const t = createNetworkTrace({
      frequenciesHz: [1, 2],
      referenceOhms: 50,
      portCount: 1,
      presentChannels: ['s11'],
      channels: { s11: [c(0.1), c(0.1)] },
      validity: [{ valid: false, reason: 'r' }, { valid: true }],
    });
    expect(msgOf(() => writeTouchstone(t))).toMatch(/point 0 is flagged invalid/u);
  });
});

describe('JSON structure edges', () => {
  it('a non-array frequency list is a domain error even when an invalid list is present', () => {
    const d = {
      schema: 'rftk.network-trace/1',
      referenceOhms: 50,
      portCount: 1,
      presentChannels: ['s11'],
      frequenciesHz: 5,
      channels: { s11: [] },
      invalid: [{ index: 0, reason: 'x' }],
    };
    expect(msgOf(() => parseNetworkTraceJson(JSON.stringify(d)))).toBe('network trace JSON: frequenciesHz must be an array');
  });
});

describe('JSON channelsDeclared type is refused by the JSON layer itself', () => {
  it('uses the JSON message, not the constructor message', () => {
    const d = {
      schema: 'rftk.network-trace/1',
      referenceOhms: 50,
      portCount: 1,
      presentChannels: ['s11'],
      frequenciesHz: [1],
      channels: { s11: [[0, 0]] },
      channelsDeclared: 'yes',
    };
    expect(msgOf(() => parseNetworkTraceJson(JSON.stringify(d)))).toBe('network trace JSON: channelsDeclared must be a boolean');
  });
});

describe('return loss and tone inputs', () => {
  it('return loss is a value of the right kind unless matched', () => {
    expect(reflectionView(c(0.5), 50).returnLoss).toEqual({ kind: 'value', db: -20 * Math.log10(0.5) });
    expect(reflectionView(c(0), 50).returnLoss).toEqual({ kind: 'matched' });
  });
  it('a non-finite input level is refused by name', () => {
    const t = forwardOnly([1e6], c(0), c(1));
    expect(msgOf(() => applyMatchedTone(t, { frequencyHz: 1e6, inputDbm: Number.NaN }))).toMatch(/^inputDbm must be a finite number/u);
  });
});

describe('JSON limits at the boundary', () => {
  const doc = (n: number) => ({
    schema: 'rftk.network-trace/1',
    referenceOhms: 50,
    portCount: 1,
    presentChannels: ['s11'],
    frequenciesHz: Array.from({ length: n }, (_, i) => i + 1),
    channels: { s11: Array.from({ length: n }, () => [0.5, 0]) },
  });
  it('accepts exactly the maximum point count', () => {
    expect(parseNetworkTraceJson(JSON.stringify(doc(NETWORK_MAX_POINTS))).frequenciesHz.length).toBe(NETWORK_MAX_POINTS);
  });
  it('refuses one more, naming the limit, and a channel longer than the limit', () => {
    expect(msgOf(() => parseNetworkTraceJson(JSON.stringify(doc(NETWORK_MAX_POINTS + 1))))).toMatch(
      /20001 points exceeds the limit of 20000/u,
    );
    const d = doc(3);
    (d.channels as { s11: unknown[] }).s11 = Array.from({ length: NETWORK_MAX_POINTS + 1 }, () => [0, 0]);
    expect(msgOf(() => parseNetworkTraceJson(JSON.stringify(d)))).toMatch(/channel s11 exceeds the point limit/u);
  });
});
