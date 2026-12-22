// SigMF parsing: every rejection with its exact code and message, boundaries, provenance and info fields.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DspError } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { createSigmfSource, createSigmfSourceFromParts, parseDatetimeNs, parseSigmf } from '../src/index.js';
import { collector, cu8Ramp, drain } from './util.js';

const G = { 'core:datatype': 'cu8', 'core:version': '1.2.6', 'core:sample_rate': 1000 };
const meta = (
  g: Record<string, unknown> = {},
  captures: unknown[] = [{ 'core:sample_start': 0 }],
  extra: Record<string, unknown> = {},
) => ({ global: { ...G, ...g }, captures, ...extra });
const fail = (fn: () => unknown): { code: string; message: string } => {
  try {
    fn();
  } catch (e) {
    if (e instanceof DspError) return { code: e.code, message: e.message };
    throw e;
  }
  return { code: 'none', message: '' };
};
const _badP = (m: string) => ({ code: 'InvalidParameter', message: `InvalidParameter: SigMF: ${m}` });
const _uns = (m: string) => ({ code: 'UnsupportedFormat', message: `UnsupportedFormat: SigMF: ${m}` });
const msgOf = (e: { code: string; message: string }) => ({ code: e.code, message: e.message.replace(/^[A-Za-z]+: /, '') });
const expectErr = (fn: () => unknown, code: string, message: string) => {
  const r = fail(fn);
  expect(r.code).toBe(code);
  expect(msgOf(r).message).toBe(`SigMF: ${message}`);
};
const P =
  (m: unknown, o = {}) =>
  () =>
    parseSigmf(m, o);

describe('parseSigmf rejections', () => {
  it('top level shapes', () => {
    expectErr(
      P('{nope'),
      'InvalidParameter',
      'metadata is not valid JSON (' +
        (() => {
          try {
            JSON.parse('{nope');
          } catch (e) {
            return (e as Error).message;
          }
          return '';
        })() +
        ')',
    );
    expectErr(P([]), 'InvalidParameter', 'metadata must be a JSON object');
    expectErr(P(null), 'InvalidParameter', 'metadata must be a JSON object');
    expectErr(P({ captures: [] }), 'InvalidParameter', "required object 'global' is missing");
    expectErr(P({ global: [], captures: [] }), 'InvalidParameter', "required object 'global' is missing");
    expectErr(P({ global: G }), 'InvalidParameter', "required array 'captures' is missing");
    expectErr(P(meta({}, [], { annotations: {} })), 'InvalidParameter', "'annotations' must be an array");
    expect(parseSigmf(JSON.stringify(meta())).sampleRateHz).toBe(1000);
  });
  it('version', () => {
    expectErr(P(meta({ 'core:version': undefined })), 'InvalidParameter', 'core:version is required');
    expectErr(P(meta({ 'core:version': 1 })), 'InvalidParameter', 'core:version is required');
    for (const v of ['1.2', '1.2.x', 'v1.2.3', '1.2.3 ', 'x1.2.3', '1..3', '1.2.3-', '1.2.3+'])
      expectErr(P(meta({ 'core:version': v })), 'InvalidParameter', `core:version '${v}' is not X.Y.Z`);
    for (const v of ['1.2.3', '1.0.0-rc.1', '1.0.0+build.5', '1.10.20', '1.0.0-a+b'])
      expect(parseSigmf(meta({ 'core:version': v })).info.provenance).toMatchObject({ sigmfVersion: v });
    expectErr(P(meta({ 'core:version': '2.0.0' })), 'UnsupportedFormat', 'SigMF major version 2 (only 1.x is read)');
    expectErr(P(meta({ 'core:version': '11.0.0' })), 'UnsupportedFormat', 'SigMF major version 11 (only 1.x is read)');
    expect(() => parseSigmf(meta({ 'core:version': '1.1.0' }))).not.toThrow();
    expect(() => parseSigmf(meta({ 'core:version': '1.2.10' }))).not.toThrow();
  });
  it('datatype', () => {
    expectErr(P(meta({ 'core:datatype': undefined })), 'InvalidParameter', 'core:datatype is required and must be a string');
    expectErr(P(meta({ 'core:datatype': 5 })), 'InvalidParameter', 'core:datatype is required and must be a string');
    for (const d of ['cu9', 'xu8', 'cu8x', ' cu8', 'cf16_le', 'ci16_xx', 'CU8'])
      expectErr(P(meta({ 'core:datatype': d })), 'InvalidParameter', `core:datatype '${d}' does not match the SigMF pattern`);
    expectErr(P(meta({ 'core:datatype': 'ru8' })), 'UnsupportedFormat', "real datatype 'ru8' (only complex IQ is read)");
    expectErr(P(meta({ 'core:datatype': 'cf32_be' })), 'UnsupportedFormat', "big-endian datatype 'cf32_be'");
    expectErr(P(meta({ 'core:datatype': 'ci16' })), 'InvalidParameter', "core:datatype 'ci16' needs an endianness suffix above 8 bits");
    expectErr(P(meta({ 'core:datatype': 'cf32' })), 'InvalidParameter', "core:datatype 'cf32' needs an endianness suffix above 8 bits");
    expectErr(
      P(meta({ 'core:datatype': 'cu16_le' })),
      'UnsupportedFormat',
      "datatype 'cu16_le' has no pipeline format (read: cf32_le, ci16_le, ci8, cu8)",
    );
    expectErr(
      P(meta({ 'core:datatype': 'cf64_le' })),
      'UnsupportedFormat',
      "datatype 'cf64_le' has no pipeline format (read: cf32_le, ci16_le, ci8, cu8)",
    );
    expectErr(
      P(meta({ 'core:datatype': 'ci32_le' })),
      'UnsupportedFormat',
      "datatype 'ci32_le' has no pipeline format (read: cf32_le, ci16_le, ci8, cu8)",
    );
    expectErr(
      P(meta({ 'core:datatype': 'cu8_le' })),
      'UnsupportedFormat',
      "datatype 'cu8_le' has no pipeline format (read: cf32_le, ci16_le, ci8, cu8)",
    );
    expect(parseSigmf(meta({ 'core:datatype': 'ci8' })).format).toBe('cs8');
    expect(parseSigmf(meta({ 'core:datatype': 'ci16_le' })).format).toBe('cs16');
    expect(parseSigmf(meta({ 'core:datatype': 'cf32_le' })).format).toBe('cf32');
    expect(parseSigmf(meta({ 'core:datatype': 'cu8' })).format).toBe('cu8');
  });
  it('overrides', () => {
    expectErr(P(meta(), { overrides: { format: 'cx' as never } }), 'UnsupportedFormat', "override format 'cx'");
    expect(parseSigmf(meta(), { overrides: { format: 'cf32' } }).format).toBe('cf32');
    expect(parseSigmf(meta({ 'core:sample_rate': undefined }), { overrides: { sampleRateHz: 2000 } }).sampleRateHz).toBe(2000);
    expect(parseSigmf(meta(), { overrides: { sampleRateHz: 2000 } }).sampleRateHz).toBe(2000);
    expect(
      parseSigmf(
        meta({}, [
          { 'core:sample_start': 0, 'core:frequency': 5 },
          { 'core:sample_start': 5, 'core:frequency': 6 },
        ]),
        { overrides: { centerFrequencyHz: 77 } },
      ).segments.map((s) => s.centerFrequencyHz),
    ).toEqual([77, 77]);
    const nul = parseSigmf(meta({}, [{ 'core:sample_start': 0, 'core:frequency': 5 }]), { overrides: { centerFrequencyHz: null } });
    expect(nul.segments[0]?.centerFrequencyHz).toBeNull();
    expect(nul.info.centerFrequencyKnown).toBe(false);
    expect(nul.info.centerFrequencyHz).toBeNull();
    expectErr(
      P(meta(), { overrides: { centerFrequencyHz: Number.NaN } }),
      'InvalidParameter',
      'override centerFrequencyHz must be finite or null',
    );
    expectErr(
      P(meta(), { overrides: { centerFrequencyHz: Infinity } }),
      'InvalidParameter',
      'override centerFrequencyHz must be finite or null',
    );
    expect(parseSigmf(meta(), { overrides: { centerFrequencyHz: 0 } }).segments[0]?.centerFrequencyHz).toBe(0);
  });
  it('channels, dataset, header and trailing bytes, extensions', () => {
    for (const n of [0, -1, 1.5, '1', null])
      expectErr(P(meta({ 'core:num_channels': n })), 'InvalidParameter', 'core:num_channels must be an integer >= 1');
    expectErr(
      P(meta({ 'core:num_channels': 2 })),
      'UnsupportedFormat',
      'core:num_channels 2 (multi-channel files are not read; use Collections)',
    );
    expect(() => parseSigmf(meta({ 'core:num_channels': 1 }))).not.toThrow();
    expectErr(P(meta({ 'core:dataset': 'x' })), 'UnsupportedFormat', 'non-conforming dataset (core:dataset)');
    for (const k of ['core:header_bytes', 'core:trailing_bytes']) {
      for (const v of [1, -1, '0', 0.5]) expectErr(P(meta({ [k]: v })), 'UnsupportedFormat', `non-conforming dataset (${k})`);
      expect(() => parseSigmf(meta({ [k]: 0 }))).not.toThrow();
    }
    expectErr(P(meta({ 'core:extensions': {} })), 'InvalidParameter', 'core:extensions must be an array');
    expectErr(P(meta({ 'core:extensions': [5] })), 'InvalidParameter', 'each extension needs a name');
    expectErr(P(meta({ 'core:extensions': [{ name: 5 }] })), 'InvalidParameter', 'each extension needs a name');
    expectErr(P(meta({ 'core:extensions': [{}] })), 'InvalidParameter', 'each extension needs a name');
    expectErr(
      P(meta({ 'core:extensions': [{ name: 'x', optional: false }] })),
      'UnsupportedFormat',
      "required extension 'x' is not supported",
    );
    const ok = parseSigmf(meta({ 'core:extensions': [{ name: 'x', optional: true }] }));
    expect(ok.info.provenance).toMatchObject({ extensions: [{ name: 'x', optional: true }] });
    expect('extensions' in ok.info.provenance).toBe(true);
    expect('extensions' in parseSigmf(meta({ 'core:extensions': [] })).info.provenance).toBe(false);
    expect('extensions' in parseSigmf(meta()).info.provenance).toBe(false);
  });
  it('sample rate, offset, sha512', () => {
    expectErr(P(meta({ 'core:sample_rate': undefined })), 'InvalidParameter', 'core:sample_rate is absent: pass overrides.sampleRateHz');
    for (const r of [0, -5, Infinity, Number.NaN, '1000'])
      expectErr(P(meta({ 'core:sample_rate': r })), 'InvalidParameter', 'core:sample_rate must be a positive number');
    expect(parseSigmf(meta({ 'core:sample_rate': 0.5 })).sampleRateHz).toBe(0.5);
    for (const o of [-1, 1.5, '3', null])
      expectErr(P(meta({ 'core:offset': o })), 'InvalidParameter', 'core:offset must be a non-negative integer');
    expect(parseSigmf(meta({ 'core:offset': 0 })).offset).toBe(0);
    expect(parseSigmf(meta({ 'core:offset': 7 })).segments[0]?.startSample).toBe(7n);
    for (const s of [5, 'abc', 'a'.repeat(127), 'a'.repeat(129), 'g'.repeat(128), ` ${'a'.repeat(128)}`, `${'a'.repeat(128)} `])
      expectErr(P(meta({ 'core:sha512': s })), 'InvalidParameter', 'core:sha512 must be 128 hex digits');
    expect(parseSigmf(meta({ 'core:sha512': 'A'.repeat(64) + 'f'.repeat(64) })).sha512).toBe('a'.repeat(64) + 'f'.repeat(64));
    expect(parseSigmf(meta({ 'core:sha512': '0123456789abcdef'.repeat(8) })).sha512).toBe('0123456789abcdef'.repeat(8));
    expect(parseSigmf(meta()).sha512).toBeNull();
    expect(parseSigmf(meta({ 'core:metadata_only': true })).metadataOnly).toBe(true);
    expect(parseSigmf(meta({ 'core:metadata_only': 'true' })).metadataOnly).toBe(false);
    expect(parseSigmf(meta()).metadataOnly).toBe(false);
  });
  it('captures', () => {
    expectErr(P(meta({}, [5])), 'InvalidParameter', 'captures[0] must be an object');
    expectErr(P(meta({}, [null])), 'InvalidParameter', 'captures[0] must be an object');
    expectErr(P(meta({}, [{}])), 'InvalidParameter', 'captures[0] needs an integer core:sample_start >= 0');
    for (const v of [-1, 1.5, '0'])
      expectErr(P(meta({}, [{ 'core:sample_start': v }])), 'InvalidParameter', 'captures[0] needs an integer core:sample_start >= 0');
    expectErr(
      P(meta({}, [{ 'core:sample_start': 0 }, { 'core:sample_start': 0 }])),
      'InvalidParameter',
      'captures[1] core:sample_start must ascend strictly',
    );
    expectErr(
      P(meta({}, [{ 'core:sample_start': 3 }, { 'core:sample_start': 2 }])),
      'InvalidParameter',
      'captures[1] core:sample_start must ascend strictly',
    );
    expect(parseSigmf(meta({}, [{ 'core:sample_start': 0 }, { 'core:sample_start': 1 }])).segments).toHaveLength(2);
    for (const f of ['1', Number.NaN, Infinity])
      expectErr(
        P(meta({}, [{ 'core:sample_start': 0, 'core:frequency': f }])),
        'InvalidParameter',
        'captures[0] core:frequency must be a finite number',
      );
    expectErr(
      P(meta({}, [{ 'core:sample_start': 0 }, { 'core:sample_start': 1, 'core:frequency': 'x' }])),
      'InvalidParameter',
      'captures[1] core:frequency must be a finite number',
    );
    for (const v of [-1, 1.5, '1'])
      expectErr(
        P(meta({}, [{ 'core:sample_start': 0, 'core:global_index': v }])),
        'InvalidParameter',
        'captures[0] core:global_index must be a non-negative integer',
      );
    expectErr(
      P(
        meta({}, [
          { 'core:sample_start': 0, 'core:global_index': 10 },
          { 'core:sample_start': 5, 'core:global_index': 14 },
        ]),
      ),
      'InvalidParameter',
      'captures[1] core:global_index goes backwards (14 after 10)',
    );
    expect(
      parseSigmf(
        meta({}, [
          { 'core:sample_start': 0, 'core:global_index': 10 },
          { 'core:sample_start': 5, 'core:global_index': 15 },
        ]),
      ).segments[1]?.lostBefore,
    ).toBe(0n);
  });
  it('empty captures array means one segment at 0, frequency unknown', () => {
    const d = parseSigmf(meta({}, []));
    expect(d.segments).toEqual([{ index: 0, sampleStart: 0, startSample: 0n, centerFrequencyHz: null, datetimeNs: null, lostBefore: 0n }]);
    expect(d.info.centerFrequencyKnown).toBe(false);
  });
  it('annotations pass through; absent means empty', () => {
    expect(parseSigmf(meta({}, [{ 'core:sample_start': 0 }], { annotations: [{ a: 1 }] })).annotations).toEqual([{ a: 1 }]);
    expect(parseSigmf(meta()).annotations).toEqual([]);
    const d = parseSigmf(meta());
    expect(d.annotations).not.toContain('Stryker was here');
    expect(d.annotations.length).toBe(0);
  });
});

describe('segment arithmetic and provenance', () => {
  it('lost samples come from the global_index jump and accumulate into later start indices', () => {
    const d = parseSigmf(
      meta({ 'core:offset': 3 }, [
        { 'core:sample_start': 0, 'core:global_index': 0 },
        { 'core:sample_start': 10, 'core:global_index': 14 },
        { 'core:sample_start': 12, 'core:global_index': 20 },
      ]),
    );
    // second: delta = 14 - 0 - 10 = 4; third: delta = 20 - 14 - 2 = 4
    expect(d.segments.map((s) => [s.sampleStart, s.startSample, s.lostBefore])).toEqual([
      [0, 3n, 0n],
      [10, 17n, 4n],
      [12, 23n, 4n],
    ]);
  });
  it('global_index defaults to sample_start, so no loss', () => {
    const d = parseSigmf(meta({}, [{ 'core:sample_start': 0 }, { 'core:sample_start': 9 }, { 'core:sample_start': 20 }]));
    expect(d.segments.map((s) => s.lostBefore)).toEqual([0n, 0n, 0n]);
    expect(d.segments.map((s) => s.startSample)).toEqual([0n, 9n, 20n]);
  });
  it('inheritCaptureFields: an absent frequency takes the previous one, flagged inferred; off by default', () => {
    const caps = [{ 'core:sample_start': 0, 'core:frequency': 9 }, { 'core:sample_start': 5 }, { 'core:sample_start': 8 }];
    const off = parseSigmf(meta({}, caps));
    expect(off.segments.map((s) => s.centerFrequencyHz)).toEqual([9, null, null]);
    expect('inferred' in off.info.provenance).toBe(false);
    const on = parseSigmf(meta({}, caps), { inheritCaptureFields: true });
    expect(on.segments.map((s) => s.centerFrequencyHz)).toEqual([9, 9, 9]);
    expect(on.info.provenance).toMatchObject({ inferred: true });
    const first = parseSigmf(meta({}, [{ 'core:sample_start': 0 }, { 'core:sample_start': 5 }]), { inheritCaptureFields: true });
    expect(first.segments.map((s) => s.centerFrequencyHz)).toEqual([null, null]);
    expect('inferred' in first.info.provenance).toBe(false);
    const truthy = parseSigmf(meta({}, caps), { inheritCaptureFields: 1 as never });
    expect(truthy.segments[1]?.centerFrequencyHz).toBeNull();
    const own = parseSigmf(
      meta({}, [
        { 'core:sample_start': 0, 'core:frequency': 1 },
        { 'core:sample_start': 5, 'core:frequency': 2 },
      ]),
      { inheritCaptureFields: true },
    );
    expect(own.segments.map((s) => s.centerFrequencyHz)).toEqual([1, 2]);
    expect('inferred' in own.info.provenance).toBe(false);
  });
  it('clock mismatches compare datetime with the sample count at the stated rate (tolerance one sample period)', () => {
    const t = (ns: number) => `2026-01-01T00:00:00.${String(ns).padStart(9, '0')}Z`;
    // rate 1000 Hz: 10 samples = 10 ms = 10_000_000 ns, period 1_000_000 ns
    const mk = (ns2: number) =>
      parseSigmf(
        meta({}, [
          { 'core:sample_start': 0, 'core:datetime': t(0) },
          { 'core:sample_start': 10, 'core:datetime': t(ns2) },
        ]),
      );
    expect('clockMismatchNs' in mk(10_000_000).info.provenance).toBe(false);
    expect('clockMismatchNs' in mk(11_000_000).info.provenance).toBe(false); // exactly one period late
    expect('clockMismatchNs' in mk(9_000_000).info.provenance).toBe(false); // exactly one period early
    expect(mk(11_000_001).info.provenance).toMatchObject({ clockMismatchNs: [{ segment: 1, ns: 1_000_001n }] });
    expect(mk(8_999_999).info.provenance).toMatchObject({ clockMismatchNs: [{ segment: 1, ns: -1_000_001n }] });
    // a gap in the dataset index counts: 4 samples lost -> expected 14 ms
    const lost = parseSigmf(
      meta({}, [
        { 'core:sample_start': 0, 'core:datetime': t(0) },
        { 'core:sample_start': 10, 'core:global_index': 14, 'core:datetime': t(14_000_000) },
      ]),
    );
    expect('clockMismatchNs' in lost.info.provenance).toBe(false);
    // datetime only on the second capture: nothing to compare with
    const single = parseSigmf(meta({}, [{ 'core:sample_start': 0 }, { 'core:sample_start': 10, 'core:datetime': t(99) }]));
    expect('clockMismatchNs' in single.info.provenance).toBe(false);
    // non-integer rate: nanoseconds are rounded from n * 1e9 / rate
    const odd = parseSigmf(
      meta({ 'core:sample_rate': 3 }, [
        { 'core:sample_start': 0, 'core:datetime': t(0) },
        { 'core:sample_start': 1, 'core:datetime': t(333_333_333) },
      ]),
    );
    expect('clockMismatchNs' in odd.info.provenance).toBe(false);
    const oddBad = parseSigmf(
      meta({ 'core:sample_rate': 3 }, [
        { 'core:sample_start': 0, 'core:datetime': t(0) },
        { 'core:sample_start': 3, 'core:datetime': t(999_999_999) },
      ]),
    );
    expect('clockMismatchNs' in oddBad.info.provenance).toBe(false);
    const fracRate = parseSigmf(
      meta({ 'core:sample_rate': 2.5 }, [
        { 'core:sample_start': 0, 'core:datetime': t(0) },
        { 'core:sample_start': 5, 'core:datetime': '2026-01-01T00:00:02.000000000Z' },
      ]),
    );
    expect('clockMismatchNs' in fracRate.info.provenance).toBe(false);
    // 1 sample at 2.5 Hz = 400 ms; 2.5 s of samples = 2 s; datetime 2.5 s late
    const fracLate = parseSigmf(
      meta({ 'core:sample_rate': 2.5 }, [
        { 'core:sample_start': 0, 'core:datetime': t(0) },
        { 'core:sample_start': 5, 'core:datetime': '2026-01-01T00:00:03.000000000Z' },
      ]),
    );
    expect(fracLate.info.provenance).toMatchObject({ clockMismatchNs: [{ segment: 1, ns: 1_000_000_000n }] });
  });
  it('originNs is the first datetime minus the nanoseconds of the samples before it', () => {
    const d = parseSigmf(meta({ 'core:offset': 500 }, [{ 'core:sample_start': 0, 'core:datetime': '2026-01-01T00:00:01Z' }]));
    // 500 samples at 1000 Hz = 0.5 s
    expect(d.info.originNs).toBe(1767225601n * 1_000_000_000n - 500_000_000n);
    const neg = parseSigmf(
      meta({ 'core:sample_rate': 3, 'core:offset': 0 }, [{ 'core:sample_start': 0, 'core:datetime': '2026-01-01T00:00:00Z' }]),
    );
    expect(neg.info.originNs).toBe(1767225600n * 1_000_000_000n);
    expect('originNs' in parseSigmf(meta()).info).toBe(false);
    // 2 samples at 3 Hz = 666666666.67 ns -> 666666667
    const r = parseSigmf(
      meta({ 'core:sample_rate': 3, 'core:offset': 2 }, [{ 'core:sample_start': 0, 'core:datetime': '2026-01-01T00:00:01Z' }]),
    );
    expect(r.info.originNs).toBe(1767225601n * 1_000_000_000n - 666_666_667n);
  });
  it('info and provenance fields', () => {
    const d = parseSigmf(
      meta(
        {
          'core:hw': 'rig',
          'core:recorder': 'rec',
          'core:author': 'au',
          'core:description': 'de',
          'core:license': 'li',
          'core:other': 'zz',
        },
        [{ 'core:sample_start': 0, 'core:frequency': 123 }],
      ),
    );
    expect(d.info).toEqual({
      format: 'cu8',
      sampleRateHz: 1000,
      centerFrequencyHz: 123,
      centerFrequencyKnown: true,
      label: 'sigmf',
      calibration: { state: 'uncalibrated' },
      capabilities: { live: false, seekable: true, retunable: false, finite: true, exactLossCounts: true },
      provenance: {
        kind: 'sigmf',
        sigmfVersion: '1.2.6',
        meta: { 'core:hw': 'rig', 'core:recorder': 'rec', 'core:author': 'au', 'core:description': 'de', 'core:license': 'li' },
      },
    });
    const n = parseSigmf(meta({ 'core:hw': 5 }));
    expect(n.info.provenance).toEqual({ kind: 'sigmf', sigmfVersion: '1.2.6', meta: {} });
  });
});

describe('parseDatetimeNs', () => {
  it('accepts only integer RFC 3339 Z stamps', () => {
    expect(parseDatetimeNs('1970-01-01T00:00:00Z')).toBe(0n);
    expect(parseDatetimeNs('1970-01-01T00:00:00.5Z')).toBe(500_000_000n);
    expect(parseDatetimeNs('1970-01-01T00:00:00.123456789Z')).toBe(123_456_789n);
    expect(parseDatetimeNs('2026-01-01T00:00:00Z')).toBe(1767225600n * 1_000_000_000n);
    expect(parseDatetimeNs('2024-02-29T23:59:59Z')).toBe(1709251199n * 1_000_000_000n);
    expect(parseDatetimeNs('1969-12-31T23:59:59Z')).toBe(-1_000_000_000n);
    expectErr(() => parseDatetimeNs(5), 'InvalidParameter', 'core:datetime must be a string');
    for (const s of [
      '1970-01-01T00:00:00',
      '1970-01-01 00:00:00Z',
      '1970-01-01T00:00:00+00:00',
      '1970-01-01T00:00:00.Z',
      '1970-01-01T00:00:00.1234567890Z',
      '70-01-01T00:00:00Z',
      ' 1970-01-01T00:00:00Z',
      '1970-01-01T00:00:00Z ',
      'x1970-01-01T00:00:00Z',
      '1970-1-01T00:00:00Z',
      '1970-01-01T0:00:00Z',
    ])
      expectErr(() => parseDatetimeNs(s), 'InvalidParameter', `core:datetime '${s}' is not an ISO 8601 UTC ('Z') timestamp`);
  });
  it('rejects impossible calendar fields', () => {
    for (const s of [
      '2025-02-29T00:00:00Z',
      '2026-13-01T00:00:00Z',
      '2026-00-10T00:00:00Z',
      '2026-04-31T00:00:00Z',
      '2026-01-00T00:00:00Z',
      '2026-01-01T24:00:00Z',
      '2026-01-01T00:60:00Z',
      '2026-01-01T00:00:60Z',
    ])
      expect(fail(() => parseDatetimeNs(s)).code, s).toBe('InvalidParameter');
    expect(() => parseDatetimeNs('2026-01-01T23:59:59Z')).not.toThrow();
    expect(() => parseDatetimeNs('2026-12-31T23:59:59Z')).not.toThrow();
    expect(parseDatetimeNs('2026-01-31T00:00:00Z')).toBe(1769817600n * 1_000_000_000n);
  });
});

describe('SigMF source delivery', () => {
  it('reports capture starting at or past the data end, and a segment overrunning the next', async () => {
    const at = createSigmfSourceFromParts(meta({}, [{ 'core:sample_start': 4 }]), cu8Ramp(4));
    const c = collector();
    await expect(at.start(c)).rejects.toMatchObject({
      code: expect.any(String),
      message: expect.stringContaining('captures[0] starts at sample 4 but the data'),
    });
    const past = createSigmfSourceFromParts(
      meta({}, [{ 'core:sample_start': 0 }, { 'core:sample_start': 2 }, { 'core:sample_start': 6 }]),
      cu8Ramp(4),
    );
    await expect(past.start(collector())).rejects.toMatchObject({
      message: expect.stringContaining('captures[2] starts at sample 6 but the dataset holds 4'),
    });
    const ok = createSigmfSourceFromParts(meta({}, [{ 'core:sample_start': 0 }, { 'core:sample_start': 3 }]), cu8Ramp(4));
    const d = await drain(ok);
    expect(d.frames.filter((f) => f.count > 0).map((f) => [f.startSample, f.count])).toEqual([
      [0n, 3],
      [3n, 1],
    ]);
    expect(d.frames.filter((f) => f.events?.length).map((f) => f.events?.map((e) => e.kind))).toContainEqual(['end']);
  });
  it('a missing dataset is refused, metadata_only is refused, sha verification mismatch is refused', async () => {
    const none = createSigmfSourceFromParts(meta(), undefined);
    await expect(none.start(collector())).rejects.toMatchObject({
      code: 'InvalidParameter',
      message: expect.stringContaining('SigMF: no dataset path was given'),
    });
    const nosha = createSigmfSourceFromParts(meta(), cu8Ramp(4), { verifySha512: true });
    await expect(nosha.start(collector())).rejects.toMatchObject({
      message: expect.stringContaining('verifySha512 asked but the metadata has no core:sha512'),
    });
    const wrong = createSigmfSourceFromParts(meta({ 'core:sha512': '0'.repeat(128) }), cu8Ramp(4), { verifySha512: true });
    await expect(wrong.start(collector())).rejects.toBeInstanceOf(DspError);
  });
  it('a dataset shorter than the segment says is a SourceFailed during delivery', async () => {
    const s = createSigmfSourceFromParts(meta({}, [{ 'core:sample_start': 0 }]), cu8Ramp(8), { frameSamples: 4 });
    const c = await drain(s);
    expect(c.error).toBeNull();
    expect(c.frames.filter((f) => f.count > 0).map((f) => f.count)).toEqual([4, 4]);
    expect(c.frames.filter((f) => f.count > 0).map((f) => Array.from(f.data.slice(0, 2)))).toEqual([
      [0, 1],
      [8, 9],
    ]);
  });
  it('multi-segment: reads each from its dataset position; annotations and info are exposed', async () => {
    const s = createSigmfSourceFromParts(
      meta(
        {},
        [
          { 'core:sample_start': 0, 'core:frequency': 10 },
          { 'core:sample_start': 4, 'core:frequency': 20, 'core:global_index': 6 },
        ],
        { annotations: [{ x: 1 }] },
      ),
      cu8Ramp(8),
      { frameSamples: 100 },
    );
    expect(s.annotations).toEqual([{ x: 1 }]);
    expect(s.description.segments).toHaveLength(2);
    const c = await drain(s);
    const data = c.frames.filter((f) => f.count > 0);
    expect(data.map((f) => [f.startSample, f.count, f.data[0]])).toEqual([
      [0n, 4, 0],
      [6n, 4, 8],
    ]);
    expect(data[1]?.events).toEqual(
      [
        { kind: 'loss', count: 'known', lostSamples: 2n, cause: expect.any(String) },
        { kind: 'retune', centerFrequencyHz: 20 },
      ].map((e) => (e.kind === 'loss' ? expect.objectContaining({ kind: 'loss', lostSamples: 2n }) : e)),
    );
  });
  it('createSigmfSource reads a metadata file, derives the data path, and reports an unreadable metadata path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rftk-sigmf-files-')).replaceAll('\\', '/');
    writeFileSync(`${dir}/a.sigmf-meta`, JSON.stringify(meta()));
    writeFileSync(`${dir}/a.sigmf-data`, cu8Ramp(4));
    const c = await drain(await createSigmfSource(`${dir}/a.sigmf-meta`));
    expect(c.frames.filter((f) => f.count > 0).reduce((a, f) => a + f.count, 0)).toBe(4);
    const u = await drain(await createSigmfSource(pathToFileURL(`${dir}/a.sigmf-meta`)));
    expect(u.frames.filter((f) => f.count > 0).reduce((a, f) => a + f.count, 0)).toBe(4);
    const explicit = await drain(await createSigmfSource(`${dir}/a.sigmf-meta`, `${dir}/a.sigmf-data`));
    expect(explicit.error).toBeNull();
    const blob = await drain(await createSigmfSource(new Blob([JSON.stringify(meta())]), cu8Ramp(4)));
    expect(blob.frames.filter((f) => f.count > 0)).toHaveLength(1);
    await expect(createSigmfSource(`${dir}/missing.sigmf-meta`)).rejects.toMatchObject({
      code: 'SourceFailed',
      message: expect.stringContaining('cannot read SigMF metadata: '),
    });
    rmSync(dir, { recursive: true, force: true });
  });
  it('close() closes the byte source', async () => {
    const s = createSigmfSourceFromParts(meta(), cu8Ramp(4));
    await drain(s);
    await s.dispose();
    await s.dispose();
  });
});
