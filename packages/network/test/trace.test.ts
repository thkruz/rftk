import { describe, expect, it } from 'vitest';
import {
  cascadeTraces,
  channelsAllZero,
  createNetworkTrace,
  FREQUENCY_MATCH_RELATIVE_TOLERANCE,
  frequenciesMatch,
  NETWORK_MAX_POINTS,
  type NetworkTraceInput,
  sampleAt,
  twoPortSAt,
} from '../src';
import { c, forwardOnly, twoPort } from './helpers';

const base = (over: Record<string, unknown> = {}): NetworkTraceInput =>
  ({
    frequenciesHz: [1e6, 2e6, 3e6],
    referenceOhms: 50,
    portCount: 2,
    presentChannels: ['s11', 's21'],
    channels: { s11: [c(0.1), c(0.2), c(0.3)], s21: [c(1), c(0.9), c(0.8)] },
    ...over,
  }) as NetworkTraceInput;
const bad = (over: Record<string, unknown>, text: RegExp) => {
  expect(() => createNetworkTrace(base(over))).toThrow(text);
  try {
    createNetworkTrace(base(over));
  } catch (e) {
    expect((e as Error).name).toBe('RftkDomainError');
  }
};

describe('createNetworkTrace validation', () => {
  it('builds a valid partial trace with an explicit present set and orientation', () => {
    const t = createNetworkTrace(base());
    expect([...t.presentChannels]).toEqual(['s11', 's21']);
    expect(t.channels.s12).toBeUndefined();
    expect(t.channels.s22).toBeUndefined();
    expect('s12' in t.channels).toBe(false);
    expect(t.orientation).toEqual({ s11: 1, s21: 1 });
    expect(t.validity.every((v) => v.valid)).toBe(true);
    expect(t.channelsDeclared).toBe(false);
  });
  it('copies its input and freezes the result', () => {
    const inp = base();
    const t = createNetworkTrace(inp);
    (inp.frequenciesHz as number[])[0] = 99;
    expect(t.frequenciesHz[0]).toBe(1e6);
    expect(Object.isFrozen(t)).toBe(true);
    expect(Object.isFrozen(t.frequenciesHz)).toBe(true);
  });
  it('rejects NaN and Infinity in frequency and in data', () => {
    bad({ frequenciesHz: [1e6, Number.NaN, 3e6] }, /frequenciesHz\[1\].*finite/);
    bad({ frequenciesHz: [1e6, 2e6, Number.POSITIVE_INFINITY] }, /finite/);
    bad({ channels: { s11: [c(Number.NaN), c(0.2), c(0.3)], s21: [c(1), c(1), c(1)] } }, /s11\[0\].re.*finite/);
    bad({ channels: { s11: [c(0), c(0, Number.NEGATIVE_INFINITY), c(0)], s21: [c(1), c(1), c(1)] } }, /s11\[1\].im.*finite/);
    bad({ referenceOhms: Number.NaN }, /finite/);
    bad({ referenceOhms: '50' }, /finite/);
  });
  it('rejects non-numeric complex parts and non-objects', () => {
    bad({ channels: { s11: [{ re: '0', im: 0 }, c(0), c(0)], s21: [c(1), c(1), c(1)] } }, /finite/);
    bad({ channels: { s11: [null, c(0), c(0)], s21: [c(1), c(1), c(1)] } }, /must be an object/);
    expect(() => createNetworkTrace(null as unknown as NetworkTraceInput)).toThrow(/object/);
    bad({ frequenciesHz: 'abc' }, /array/);
    bad({ channels: [] }, /channels must be an object/);
  });
  it('rejects frequencies that are not strictly increasing', () => {
    bad({ frequenciesHz: [1e6, 1e6, 3e6] }, /strictly increasing/);
    bad({ frequenciesHz: [1e6, 3e6, 2e6] }, /strictly increasing/);
  });
  it('rejects negative, negative-zero frequencies; accepts zero', () => {
    bad({ frequenciesHz: [-1, 2e6, 3e6] }, />= 0/);
    bad({ frequenciesHz: [-0, 2e6, 3e6] }, /negative zero/);
    expect(createNetworkTrace(base({ frequenciesHz: [0, 2e6, 3e6] })).frequenciesHz[0]).toBe(0);
  });
  it('rejects grids closer than the match tolerance (ambiguous matches)', () => {
    bad({ frequenciesHz: [1e6, 1e6 * (1 + 1e-13), 3e6] }, /closer than the match tolerance/);
    bad({ frequenciesHz: [1e6, 1e6 * (1 + 4e-12), 3e6] }, /closer/);
    expect(createNetworkTrace(base({ frequenciesHz: [1e6, 1e6 * (1 + 5e-12), 3e6] })).frequenciesHz.length).toBe(3);
  });
  it('rejects zero, negative and non-number reference impedance and bad port counts', () => {
    bad({ referenceOhms: 0 }, /> 0/);
    bad({ referenceOhms: -50 }, /> 0/);
    expect(createNetworkTrace(base({ referenceOhms: 5e-324 })).referenceOhms).toBe(5e-324);
    bad({ portCount: 3 }, /portCount/);
    bad({ portCount: '2' }, /portCount/);
  });
  it('rejects mismatched lengths, empty traces and an empty channel set', () => {
    bad({ channels: { s11: [c(0)], s21: [c(1), c(1), c(1)] } }, /1 values for 3/);
    bad({ frequenciesHz: [] }, /at least one/);
    bad({ presentChannels: [], channels: {} }, /at least one channel/);
    bad({ validity: [{ valid: true }] }, /validity has 1/);
  });
  it('keeps the present set and the data consistent, never zero-filling', () => {
    bad({ presentChannels: ['s11', 's21', 's12'] }, /s12 is listed as present but has no array/);
    bad({ presentChannels: ['s11'] }, /s21 has data but is not in presentChannels/);
    bad({ presentChannels: ['s11', 's11', 's21'] }, /twice/);
    bad({ presentChannels: ['s11', 's99'] }, /unknown channel/);
    bad({ channels: { s11: [c(0), c(0), c(0)], s21: [c(1), c(1), c(1)], s33: [] } }, /unknown channel key s33/);
    bad({ portCount: 1 }, /one-port trace cannot hold channel s21/);
  });
  it('checks orientation against the channel name', () => {
    expect(createNetworkTrace(base({ orientation: { s11: 1, s21: 1 } })).orientation).toEqual({ s11: 1, s21: 1 });
    bad({ orientation: { s21: 2 } }, /orientation of s21 must be port 1/);
    bad({ orientation: { s12: 2 } }, /absent channel s12/);
    bad({ orientation: 5 }, /orientation must be an object/);
    const full = twoPort([1e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) });
    expect(full.orientation).toEqual({ s11: 1, s21: 1, s12: 2, s22: 2 });
  });
  it('validates validity flags and reasons', () => {
    const t = createNetworkTrace(base({ validity: [{ valid: true }, { valid: false, reason: 'overload' }, { valid: true }] }));
    expect(t.validity[1]).toEqual({ valid: false, reason: 'overload' });
    bad({ validity: [{ valid: true }, { valid: false }, { valid: true }] }, /non-empty reason/);
    bad({ validity: [{ valid: true }, { valid: false, reason: '' }, { valid: true }] }, /non-empty reason/);
    bad({ validity: [{ valid: true }, { valid: false, reason: 'x'.repeat(201) }, { valid: true }] }, /longer than 200/);
    expect(
      createNetworkTrace(base({ validity: [{ valid: true }, { valid: false, reason: 'x'.repeat(200) }, { valid: true }] })).validity[1],
    ).toBeDefined();
    bad({ validity: [{ valid: 'yes' }, { valid: true }, { valid: true }] }, /valid: boolean/);
    bad({ validity: 'no' }, /validity must be an array/);
    bad({ channelsDeclared: 'yes' }, /channelsDeclared/);
  });
  it('accepts the maximum point count and rejects one more', () => {
    const mk = (n: number) =>
      createNetworkTrace({
        frequenciesHz: Array.from({ length: n }, (_, i) => 1e3 + i * 1e3),
        referenceOhms: 50,
        portCount: 1,
        presentChannels: ['s11'],
        channels: { s11: Array.from({ length: n }, () => c(0.5)) },
      });
    expect(mk(NETWORK_MAX_POINTS).frequenciesHz.length).toBe(NETWORK_MAX_POINTS);
    expect(() => mk(NETWORK_MAX_POINTS + 1)).toThrow(/exceeds the limit of 20000/);
  });
  it('accepts a single-point trace, denormal and huge values', () => {
    const t = createNetworkTrace({
      frequenciesHz: [5e-324],
      referenceOhms: 1e300,
      portCount: 1,
      presentChannels: ['s11'],
      channels: { s11: [{ re: 5e-324, im: -1e308 }] },
    });
    expect(t.frequenciesHz[0]).toBe(5e-324);
  });
});

describe('sampleAt', () => {
  const t = createNetworkTrace(base({ validity: [{ valid: true }, { valid: false, reason: 'bad cal' }, { valid: true }] }));
  it('returns an exact sample and a copy', () => {
    const v = sampleAt(t, 's21', 3e6);
    expect(v).toEqual(c(0.8));
    v.re = 7;
    expect(sampleAt(t, 's21', 3e6)).toEqual(c(0.8));
    expect(sampleAt(t, 's11', 1e6)).toEqual(c(0.1));
  });
  it('throws between samples: no interpolation, no nearest substitution', () => {
    expect(() => sampleAt(t, 's21', 1.5e6)).toThrow(/not a sample.*no interpolation/);
    expect(() => sampleAt(t, 's21', 2.5e6)).toThrow(/not a sample/);
    expect(() => sampleAt(t, 's21', 1e6 + 1)).toThrow(/not a sample/);
  });
  it('throws outside the grid on both sides: no extrapolation', () => {
    expect(() => sampleAt(t, 's21', 0.5e6)).toThrow(/below the grid/);
    expect(() => sampleAt(t, 's21', 5e6)).toThrow(/above the grid/);
    expect(() => sampleAt(t, 's21', 0)).toThrow(/below the grid/);
  });
  it('throws for an absent channel, even at a valid frequency', () => {
    expect(() => sampleAt(t, 's12', 1e6)).toThrow(/channel s12 is absent/);
    expect(() => sampleAt(t, 's22', 1e6)).toThrow(/absent/);
  });
  it('throws for an invalid-flagged point and names the reason', () => {
    expect(() => sampleAt(t, 's11', 2e6)).toThrow(/flagged invalid: bad cal/);
    expect(sampleAt(t, 's11', 3e6)).toEqual(c(0.3));
  });
  it('rejects a non-finite request', () => {
    expect(() => sampleAt(t, 's11', Number.NaN)).toThrow(/finite/);
    expect(() => sampleAt(t, 's11', Number.POSITIVE_INFINITY)).toThrow(/finite/);
  });
  it('frequency one ulp off a sample matches; beyond the tolerance does not', () => {
    const up = (x: number) => x + 2 ** (Math.floor(Math.log2(x)) - 52);
    const g = 3e6;
    expect(sampleAt(t, 's21', up(g))).toEqual(c(0.8));
    expect(sampleAt(t, 's21', g - 2 ** (Math.floor(Math.log2(g)) - 52))).toEqual(c(0.8));
    expect(() => sampleAt(t, 's21', g * (1 + 3 * FREQUENCY_MATCH_RELATIVE_TOLERANCE))).toThrow();
    expect(() => sampleAt(t, 's21', g * (1 - 3 * FREQUENCY_MATCH_RELATIVE_TOLERANCE))).toThrow();
    expect(sampleAt(t, 's21', g * (1 + 0.5 * FREQUENCY_MATCH_RELATIVE_TOLERANCE))).toEqual(c(0.8));
    expect(sampleAt(t, 's21', g * (1 - 0.5 * FREQUENCY_MATCH_RELATIVE_TOLERANCE))).toEqual(c(0.8));
  });
  it('grid edges: first and last sample match, just outside by tolerance still matches the edge', () => {
    expect(sampleAt(t, 's21', 1e6)).toEqual(c(1));
    expect(sampleAt(t, 's21', 1e6 * (1 - 0.5e-12))).toEqual(c(1));
    expect(sampleAt(t, 's21', 3e6 * (1 + 0.5e-12))).toEqual(c(0.8));
    expect(() => sampleAt(t, 's21', 1e6 * (1 - 3e-12))).toThrow(/below the grid/);
    expect(() => sampleAt(t, 's21', 3e6 * (1 + 3e-12))).toThrow(/above the grid/);
  });
  it('a single-point trace works at its sample only', () => {
    const one = createNetworkTrace({
      frequenciesHz: [7e6],
      referenceOhms: 50,
      portCount: 1,
      presentChannels: ['s11'],
      channels: { s11: [c(0.5, 0.5)] },
    });
    expect(sampleAt(one, 's11', 7e6)).toEqual(c(0.5, 0.5));
    expect(() => sampleAt(one, 's11', 8e6)).toThrow(/above/);
    expect(() => sampleAt(one, 's11', 6e6)).toThrow(/below/);
  });
  it('a measured zero is a valid present value; a zero frequency grid point matches only zero', () => {
    const z = createNetworkTrace({
      frequenciesHz: [0, 1e6],
      referenceOhms: 50,
      portCount: 2,
      presentChannels: ['s11', 's21'],
      channels: { s11: [c(0), c(0)], s21: [c(0), c(0)] },
    });
    expect(sampleAt(z, 's21', 0)).toEqual(c(0));
    expect(() => sampleAt(z, 's21', 1e-300)).toThrow(/not a sample/);
  });
  it('frequenciesMatch is symmetric and relative', () => {
    expect(frequenciesMatch(1e9, 1e9 + 1e-4)).toBe(true);
    expect(frequenciesMatch(1e9, 1e9 + 1)).toBe(false);
    expect(frequenciesMatch(1e9 + 1e-4, 1e9)).toBe(true);
    expect(frequenciesMatch(0, 0)).toBe(true);
  });
  it('picks the right neighbour among many points', () => {
    const f = Array.from({ length: 50 }, (_, i) => (i + 1) * 1e6);
    const m = createNetworkTrace({
      frequenciesHz: f,
      referenceOhms: 50,
      portCount: 1,
      presentChannels: ['s11'],
      channels: { s11: f.map((_, i) => c(i)) },
    });
    for (let i = 0; i < 50; i++) expect(sampleAt(m, 's11', f[i] as number).re).toBe(i);
  });
});

describe('bridge and cascade refuse partial or mismatched traces', () => {
  const fwd = forwardOnly([1e6, 2e6], c(0.1), c(0.9));
  const full = twoPort([1e6, 2e6], { s11: c(0.1), s21: c(0.9), s12: c(0.05), s22: c(0.2) });
  it('partial traces throw, naming the absent channels, and nothing is inferred', () => {
    expect(() => twoPortSAt(fwd, 1e6)).toThrow(/absent: s12, s22.*no symmetry or reciprocity/);
    const s21only = createNetworkTrace({
      frequenciesHz: [1e6],
      referenceOhms: 50,
      portCount: 2,
      presentChannels: ['s11', 's21', 's12'],
      channels: { s11: [c(0)], s21: [c(1)], s12: [c(1)] },
    });
    expect(() => twoPortSAt(s21only, 1e6)).toThrow(/absent: s22/);
  });
  it('one-port traces have no two-port matrix', () => {
    const one = createNetworkTrace({
      frequenciesHz: [1e6],
      referenceOhms: 50,
      portCount: 1,
      presentChannels: ['s11'],
      channels: { s11: [c(0)] },
    });
    expect(() => twoPortSAt(one, 1e6)).toThrow(/one-port/);
  });
  it('a full trace gives all four terms, invalid points throw', () => {
    expect(twoPortSAt(full, 2e6)).toEqual({ s11: c(0.1), s21: c(0.9), s12: c(0.05), s22: c(0.2), referenceOhms: 50 });
    const flagged = createNetworkTrace({
      frequenciesHz: [1e6, 2e6],
      referenceOhms: 50,
      portCount: 2,
      presentChannels: ['s11', 's21', 's12', 's22'],
      channels: { s11: [c(0), c(0)], s21: [c(1), c(1)], s12: [c(1), c(1)], s22: [c(0), c(0)] },
      validity: [{ valid: true }, { valid: false, reason: 'x' }],
      channelsDeclared: true,
    });
    expect(() => twoPortSAt(flagged, 2e6)).toThrow(/flagged invalid/);
    expect(() => cascadeTraces(flagged, flagged)).toThrow(/flagged invalid/);
  });
  it('cascade needs equal grids and equal reference impedance and full traces', () => {
    expect(() => cascadeTraces(full, twoPort([1e6, 2.5e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) }))).toThrow(
      /identical frequency grids/,
    );
    expect(() => cascadeTraces(full, twoPort([1e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) }))).toThrow(/identical frequency grids/);
    expect(() => cascadeTraces(full, twoPort([1e6, 2e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) }, 75))).toThrow(/equal reference/);
    expect(() => cascadeTraces(full, fwd)).toThrow(/absent/);
  });
  it('cascade with an ideal through returns the same trace values', () => {
    const through = twoPort([1e6, 2e6], { s11: c(0), s21: c(1), s12: c(1), s22: c(0) });
    const out = cascadeTraces(full, through);
    expect(out.channels.s21?.[0]?.re).toBeCloseTo(0.9, 12);
    expect(out.channels.s12?.[1]?.re).toBeCloseTo(0.05, 12);
    expect(out.channels.s22?.[0]?.re).toBeCloseTo(0.2, 12);
    expect(out.channels.s11?.[0]?.re).toBeCloseTo(0.1, 12);
    expect(out.channelsDeclared).toBe(true);
    const undeclared = createNetworkTrace({ ...(base() as object), channelsDeclared: false } as NetworkTraceInput);
    expect(undeclared.channelsDeclared).toBe(false);
  });
});

describe('channelsAllZero warns without altering data', () => {
  it('reports per channel and leaves the trace untouched', () => {
    const t = createNetworkTrace({
      frequenciesHz: [1e6, 2e6],
      referenceOhms: 50,
      portCount: 2,
      presentChannels: ['s11', 's21', 's12', 's22'],
      channels: { s11: [c(0.1), c(0)], s21: [c(1), c(1)], s12: [c(0), c(-0, 0)], s22: [c(0), c(0, 1e-300)] },
    });
    expect(channelsAllZero(t)).toEqual({ s11: false, s21: false, s12: true, s22: false });
    expect(t.channels.s12).toEqual([c(0), c(-0, 0)]);
    const p = createNetworkTrace(base());
    expect(channelsAllZero(p)).toEqual({ s11: false, s21: false });
    expect('s12' in channelsAllZero(p)).toBe(false);
  });
});
