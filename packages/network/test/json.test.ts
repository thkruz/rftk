import { describe, expect, it } from 'vitest';
import {
  createNetworkTrace,
  NETWORK_MAX_POINTS,
  NETWORK_TRACE_SCHEMA,
  parseNetworkTraceJson,
  readTouchstone,
  sampleAt,
  serializeNetworkTrace,
} from '../src';
import { c, expectTraceClose, fixture, forwardOnly } from './helpers';

const doc = (over: Record<string, unknown> = {}) => ({
  schema: NETWORK_TRACE_SCHEMA,
  referenceOhms: 50,
  portCount: 2,
  presentChannels: ['s11', 's21'],
  channelsDeclared: true,
  frequenciesHz: [1e6, 2e6],
  channels: {
    s11: [
      [0.1, 0.2],
      [0.3, 0.4],
    ],
    s21: [
      [0, 0],
      [1, 0],
    ],
  },
  ...over,
});
const rej = (d: unknown, re: RegExp) => {
  expect(() => parseNetworkTraceJson(typeof d === 'string' ? d : JSON.stringify(d))).toThrow(re);
  try {
    parseNetworkTraceJson(typeof d === 'string' ? d : JSON.stringify(d));
  } catch (e) {
    expect((e as Error).name).toBe('RftkDomainError');
  }
};

describe('native JSON', () => {
  it('parses a forward-only trace: absent is absent, a measured zero is present', () => {
    const t = parseNetworkTraceJson(JSON.stringify(doc()));
    expect([...t.presentChannels]).toEqual(['s11', 's21']);
    expect(t.channels.s12).toBeUndefined();
    expect(sampleAt(t, 's21', 1e6)).toEqual(c(0, 0));
    expect(t.channelsDeclared).toBe(true);
    expect(t.orientation).toEqual({ s11: 1, s21: 1 });
  });
  it('round trip keeps absent channels absent and exact values', () => {
    const t = forwardOnly([1e6, 2e6, 3e6], c(0.1234567890123456, -1e-300), c(0, 0));
    const text = serializeNetworkTrace(t);
    expect(text).not.toContain('"s12"');
    expect(text).not.toContain('"s22"');
    const back = parseNetworkTraceJson(text);
    expect(back).toEqual(t);
    expect(back.channels.s12).toBeUndefined();
    expect(back.channels.s21?.[0]).toEqual(c(0, 0));
  });
  it('round trip of a full trace with invalid flags, undeclared channels and reference', () => {
    const t = createNetworkTrace({
      ...(readTouchstone(fixture('asym-ma.s2p'), 2) as any),
      channels: readTouchstone(fixture('asym-ma.s2p'), 2).channels as any,
      presentChannels: ['s11', 's21', 's12', 's22'],
      referenceOhms: 75,
      validity: [{ valid: true }, { valid: false, reason: 'cal drift' }, { valid: true }],
      channelsDeclared: false,
    });
    const back = parseNetworkTraceJson(serializeNetworkTrace(t));
    expect(back).toEqual(t);
    expect(back.validity[1]).toEqual({ valid: false, reason: 'cal drift' });
    expect(back.channelsDeclared).toBe(false);
    expectTraceClose(back, t, 0);
  });
  it('rejects unknown and future schema versions and missing schema', () => {
    rej(doc({ schema: 'rftk.network-trace/2' }), /unsupported schema "rftk.network-trace\/2"/);
    rej(doc({ schema: 'rftk.network-trace/0' }), /unsupported schema/);
    rej(doc({ schema: undefined }), /unsupported schema/);
    rej(doc({ schema: 1 }), /unsupported schema/);
  });
  it('rejects unknown fields at every level, including executable-looking ones', () => {
    rej(doc({ command: 'rm -rf /' }), /unknown field "command" in document/);
    rej(doc({ script: 'alert(1)' }), /unknown field "script"/);
    rej(doc({ instrument: { port: 'COM3' } }), /unknown field "instrument"/);
    rej(
      doc({
        channels: {
          s11: [
            [0, 0],
            [0, 0],
          ],
          s21: [
            [1, 0],
            [1, 0],
          ],
          exec: [],
        },
      }),
      /unknown field "exec" in channels/,
    );
    rej(doc({ orientation: { s11: 1, send: 1 } }), /unknown field "send" in orientation/);
    rej(doc({ invalid: [{ index: 0, reason: 'x', run: 'y' }] }), /unknown field "run" in invalid entry/);
    rej('{"schema":"rftk.network-trace/1","__proto__":{"x":1}}', /unknown field "__proto__"/);
    rej(doc({ [`k${'z'.repeat(100)}`]: 1 }), /unknown field "kz+\.\.\./);
  });
  it('rejects malformed documents', () => {
    rej('not json', /not valid JSON/);
    rej('', /not valid JSON/);
    rej('[]', /document must be an object/);
    rej('null', /document must be an object/);
    rej('"x"', /document must be an object/);
    rej(doc({ presentChannels: undefined }), /missing field presentChannels/);
    rej(doc({ channels: undefined }), /missing field channels/);
    rej(doc({ referenceOhms: undefined }), /missing field referenceOhms/);
    rej(doc({ portCount: undefined }), /missing field portCount/);
    rej(doc({ frequenciesHz: undefined }), /missing field frequenciesHz/);
    rej(doc({ frequenciesHz: 5 }), /frequenciesHz must be an array/);
    rej(doc({ channels: { s11: 'x', s21: [] } }), /channel s11 must be an array/);
    rej(
      doc({
        channels: {
          s11: [[0, 0], [0]],
          s21: [
            [0, 0],
            [0, 0],
          ],
        },
      }),
      /s11\[1\] must be a \[re, im\] pair/,
    );
    rej(
      doc({
        channels: {
          s11: [
            [0, 0],
            [0, 0, 0],
          ],
          s21: [
            [0, 0],
            [0, 0],
          ],
        },
      }),
      /pair/,
    );
    rej(doc({ channelsDeclared: 'yes' }), /channelsDeclared must be a boolean/);
    rej(doc({ channels: [] }), /channels must be an object/);
    rej(doc({ orientation: [] }), /orientation must be an object/);
    rej(doc({ invalid: 'x' }), /invalid must be an array/);
  });
  it('rejects non-finite numbers (JSON cannot hold them, strings and nulls are not numbers)', () => {
    rej(
      doc({
        channels: {
          s11: [
            [null, 0],
            [0, 0],
          ],
          s21: [
            [0, 0],
            [0, 0],
          ],
        },
      }),
      /finite/,
    );
    rej(
      doc({
        channels: {
          s11: [
            ['0', 0],
            [0, 0],
          ],
          s21: [
            [0, 0],
            [0, 0],
          ],
        },
      }),
      /finite/,
    );
    rej(doc({ frequenciesHz: [1e6, null] }), /finite/);
    rej(
      '{"schema":"rftk.network-trace/1","referenceOhms":1e999,"portCount":1,"presentChannels":["s11"],"frequenciesHz":[1],"channels":{"s11":[[0,0]]}}',
      /finite/,
    );
  });
  it('rejects inconsistent present sets and absent-as-zero attempts', () => {
    rej(doc({ presentChannels: ['s11', 's21', 's12'] }), /s12 is listed as present but has no array/);
    rej(doc({ presentChannels: ['s11'] }), /s21 has data but is not in presentChannels/);
    rej(
      doc({
        channels: {
          s11: [
            [0, 0],
            [0, 0],
          ],
          s21: [
            [1, 0],
            [1, 0],
          ],
          s12: null,
        },
      }),
      /channel s12 must be an array/,
    );
  });
  it('validates invalid-point entries', () => {
    const ok = parseNetworkTraceJson(JSON.stringify(doc({ invalid: [{ index: 1, reason: 'overload' }] })));
    expect(ok.validity).toEqual([{ valid: true }, { valid: false, reason: 'overload' }]);
    rej(doc({ invalid: [{ index: 2, reason: 'x' }] }), /index is out of range/);
    rej(doc({ invalid: [{ index: -1, reason: 'x' }] }), /index is out of range/);
    rej(doc({ invalid: [{ index: 0.5, reason: 'x' }] }), /index is out of range/);
    rej(doc({ invalid: [{ index: '0', reason: 'x' }] }), /index is out of range/);
    rej(
      doc({
        invalid: [
          { index: 0, reason: 'x' },
          { index: 0, reason: 'y' },
        ],
      }),
      /listed twice/,
    );
    rej(doc({ invalid: [{ index: 0 }] }), /non-empty reason/);
    rej(doc({ invalid: [5] }), /invalid entry must be an object/);
  });
  it('enforces the same orientation, size and point limits', () => {
    rej(doc({ orientation: { s21: 2 } }), /orientation of s21 must be port 1/);
    const n = NETWORK_MAX_POINTS + 1;
    rej(doc({ frequenciesHz: Array.from({ length: n }, (_, i) => i + 1), channels: { s11: [], s21: [] } }), /exceeds the limit of 20000/);
    rej(
      doc({
        channels: {
          s11: new Array(n).fill([0, 0]),
          s21: [
            [0, 0],
            [0, 0],
          ],
        },
      }),
      /channel s11 exceeds the point limit/,
    );
    rej(' '.repeat(9 * 1024 * 1024), /larger than 8388608 bytes/);
    expect(() => parseNetworkTraceJson(5 as unknown as string)).toThrow(/must be a string/);
    rej(doc({ frequenciesHz: [2e6, 1e6] }), /strictly increasing/);
  });
  it('serialises the schema version first and is plain JSON', () => {
    const text = serializeNetworkTrace(forwardOnly([1e6], c(0), c(1)));
    expect(JSON.parse(text).schema).toBe('rftk.network-trace/1');
    expect(text.indexOf('schema')).toBeLessThan(text.indexOf('frequenciesHz'));
    expect(JSON.parse(text).invalid).toBeUndefined();
  });
});
