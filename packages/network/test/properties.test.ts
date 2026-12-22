import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type Channel,
  createNetworkTrace,
  type NetworkTrace,
  parseNetworkTraceJson,
  readTouchstone,
  serializeNetworkTrace,
  writeTouchstone,
} from '../src';
import { expectTraceClose } from './helpers';

const SEED = 20261218;
const RUNS = 300;
const cfg = { seed: SEED, numRuns: RUNS };

const mag = fc.double({ min: 1e-6, max: 1e3, noNaN: true });
const comp = fc.record({ re: fc.double({ min: -1e3, max: 1e3, noNaN: true }), im: fc.double({ min: -1e3, max: 1e3, noNaN: true }) });
const withMag = comp.filter((z) => Math.hypot(z.re, z.im) > 1e-6);

const grid = fc
  .array(fc.integer({ min: 1, max: 1e6 }), { minLength: 1, maxLength: 12 })
  .map((a) => [...new Set(a)].sort((x, y) => x - y).map((k) => k * 1000));

const trace2 = fc.tuple(grid, fc.double({ min: 1, max: 1e3, noNaN: true })).chain(([f, r]) =>
  fc
    .tuple(...(['s11', 's21', 's12', 's22'] as const).map(() => fc.array(withMag, { minLength: f.length, maxLength: f.length })))
    .map(([a, b, c2, d]) =>
      createNetworkTrace({
        frequenciesHz: f,
        referenceOhms: r,
        portCount: 2,
        presentChannels: ['s11', 's21', 's12', 's22'],
        channels: { s11: a!, s21: b!, s12: c2!, s22: d! },
      }),
    ),
);
const trace1 = fc
  .tuple(grid, fc.double({ min: 1, max: 1e3, noNaN: true }))
  .chain(([f, r]) =>
    fc
      .array(withMag, { minLength: f.length, maxLength: f.length })
      .map((a) => createNetworkTrace({ frequenciesHz: f, referenceOhms: r, portCount: 1, presentChannels: ['s11'], channels: { s11: a } })),
  );
const subsetOf = fc.subarray(['s11', 's21', 's12', 's22'] as Channel[], { minLength: 1 });
const partial = fc.tuple(grid, subsetOf).chain(([f, set]) =>
  fc.tuple(...set.map(() => fc.array(comp, { minLength: f.length, maxLength: f.length }))).map((arrs) => {
    const channels: Partial<Record<Channel, never>> = {};
    set.forEach((ch, i) => {
      (channels as any)[ch] = arrs[i];
    });
    return createNetworkTrace({
      frequenciesHz: f,
      referenceOhms: 50,
      portCount: 2,
      presentChannels: set,
      channels: channels as any,
      channelsDeclared: true,
    });
  }),
);

const allFinite = (t: NetworkTrace) =>
  [...t.frequenciesHz].every(Number.isFinite) &&
  t.presentChannels.every((ch) => (t.channels[ch] ?? []).every((z) => Number.isFinite(z.re) && Number.isFinite(z.im)));

describe('properties (seeded)', () => {
  it('write then read is identity within tolerance: 2-port, RI, MA and DB', () => {
    fc.assert(
      fc.property(trace2, fc.constantFrom('RI', 'MA', 'DB'), fc.constantFrom('Hz', 'kHz', 'MHz', 'GHz'), (t, format, unit) => {
        expectTraceClose(readTouchstone(writeTouchstone(t, { format, unit }), 2), t, 1e-12);
      }),
      cfg,
    );
  });
  it('write then read is identity within tolerance: 1-port', () => {
    fc.assert(
      fc.property(trace1, fc.constantFrom('RI', 'MA', 'DB'), (t, format) => {
        expectTraceClose(readTouchstone(writeTouchstone(t, { format }), 1), t, 1e-12);
      }),
      cfg,
    );
  });
  it('JSON round trip is exact, and absent channels stay absent', () => {
    fc.assert(
      fc.property(partial, (t) => {
        const back = parseNetworkTraceJson(serializeNetworkTrace(t));
        // JSON text has no negative zero (JSON.stringify(-0) is "0"): compare with signed zeros normalised.
        const norm = (x: NetworkTrace) => JSON.parse(JSON.stringify(x));
        expect(norm(back)).toEqual(norm(t));
        for (const ch of ['s11', 's21', 's12', 's22'] as const) {
          expect(back.channels[ch] === undefined).toBe(!t.presentChannels.includes(ch));
        }
        expect(back.channelsDeclared).toBe(true);
      }),
      cfg,
    );
  });
  it('writer output always has no non-finite text and the parser never returns non-finite values', () => {
    fc.assert(
      fc.property(trace2, (t) => {
        const text = writeTouchstone(t, { format: 'MA' });
        expect(text).not.toMatch(/nan|inf/iu);
        expect(allFinite(readTouchstone(text, 2))).toBe(true);
      }),
      cfg,
    );
  });
  it('arbitrary text either parses to finite values or throws RftkDomainError, never anything else', () => {
    const token = fc.oneof(
      fc.double(),
      fc.constantFrom('nan', 'inf', '1e999', '-0', '1e-320', '#', '!', '[', 'R', 'MHz', 'DB', 'x'),
      fc.integer(),
    );
    const line = fc.array(token.map(String), { maxLength: 11 }).map((a) => a.join(' '));
    const doc = fc.array(line, { maxLength: 8 }).map((ls) => `# Hz S RI R 50\n${ls.join('\n')}`);
    fc.assert(
      fc.property(fc.oneof(doc, fc.string({ maxLength: 120 })), fc.constantFrom(1, 2), (text, ports) => {
        try {
          expect(allFinite(readTouchstone(text, ports))).toBe(true);
        } catch (e) {
          expect((e as Error).name).toBe('RftkDomainError');
        }
      }),
      cfg,
    );
  });
  it('arbitrary JSON text either parses or throws RftkDomainError', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ maxLength: 80 }), fc.json()), (text) => {
        try {
          parseNetworkTraceJson(text);
        } catch (e) {
          expect((e as Error).name).toBe('RftkDomainError');
        }
      }),
      cfg,
    );
  });
  it('reading with measuredChannels never keeps an undeclared channel and never zero-fills', () => {
    fc.assert(
      fc.property(trace2, subsetOf, (t, set) => {
        const back = readTouchstone(writeTouchstone(t), 2, { measuredChannels: set });
        expect([...back.presentChannels].sort()).toEqual([...set].sort());
        for (const ch of ['s11', 's21', 's12', 's22'] as const) expect(back.channels[ch] === undefined).toBe(!set.includes(ch));
      }),
      cfg,
    );
  });
  void mag;
});
