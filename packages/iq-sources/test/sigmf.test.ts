import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pipeline } from '@rftk/dsp';
import type { GraphSpec, IqStreamInfo } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { createSigmfSource, createSigmfSourceFromParts, parseDatetimeNs, parseSigmf } from '../src/index.js';
import { code, collector, cu8Ramp, drain } from './util.js';

const meta = (
  g: Record<string, unknown> = {},
  captures: unknown[] = [{ 'core:sample_start': 0 }],
  extra: Record<string, unknown> = {},
) => ({
  global: { 'core:datatype': 'cu8', 'core:version': '1.2.6', 'core:sample_rate': 1000, ...g },
  captures,
  annotations: [],
  ...extra,
});
const open = (m: unknown, bytes: Uint8Array, o = {}) => createSigmfSourceFromParts(m, bytes, o);
// 2026-01-01T00:00:00Z is 1767225600 s after the epoch (hand derivation: 56 years incl. 14 leap days).
const T0 = 1767225600n * 1_000_000_000n;

describe('SigMF reader: positions, clocks and absent fields', () => {
  it('nonzero capture start: skips the samples before it, indexes from offset + sample_start', async () => {
    const s = open(meta({ 'core:offset': 100 }, [{ 'core:sample_start': 4 }]), cu8Ramp(10));
    const c = await drain(s);
    const data = c.frames.filter((f) => f.count > 0);
    expect(data.length).toBe(1);
    expect(data[0]!.startSample).toBe(104n); // absolute stream index
    expect(data[0]!.count).toBe(6);
    expect(Array.from(data[0]!.data.slice(0, 4))).toEqual([8, 9, 10, 11]); // samples 4 and 5 of the file, not 0 and 1
    expect(c.frames.at(-1)!.events).toEqual([{ kind: 'end' }]);
    expect(c.frames.at(-1)!.startSample).toBe(110n);
  });

  it('absent centre frequency and time are explicitly unknown, never 0 or invented', async () => {
    const s = open(meta(), cu8Ramp(6));
    expect(s.info.centerFrequencyHz).toBeNull();
    expect(s.info.centerFrequencyKnown).toBe(false);
    expect(s.info.originNs).toBeUndefined();
    const c = await drain(s);
    expect(c.frames.every((f) => f.arrivalNs === undefined)).toBe(true); // no host arrival time for a file
    expect(c.events()).toEqual(['end']);
  });

  it('keeps capture time, stream index and host arrival apart: origin is the datetime minus the index time', async () => {
    // sample_start 4 at 1000 Hz: index 4 is 4 ms after index 0, so index 0 is T0 - 4 ms.
    const s = open(
      meta({}, [{ 'core:sample_start': 4, 'core:datetime': '2026-01-01T00:00:00.000000000Z', 'core:frequency': 100e6 }]),
      cu8Ramp(10),
    );
    expect(s.info.originNs).toBe(T0 - 4_000_000n);
    expect(s.info.centerFrequencyHz).toBe(100e6);
    expect(s.segments[0]!.datetimeNs).toBe(T0);
    expect(s.segments[0]!.startSample).toBe(4n);
    expect(s.segments[0]!.sampleStart).toBe(4);
  });

  it('parses datetimes with an integer parser', () => {
    expect(parseDatetimeNs('2026-01-01T00:00:00Z')).toBe(T0);
    expect(parseDatetimeNs('2026-01-01T00:00:00.123456789Z')).toBe(T0 + 123456789n);
    expect(parseDatetimeNs('2026-01-01T00:00:00.5Z')).toBe(T0 + 500_000_000n);
    for (const b of [
      '2026-01-01T00:00:00',
      '2026-01-01T00:00:00+01:00',
      '2026-13-01T00:00:00Z',
      '2026-02-30T00:00:00Z',
      '2026-01-01T24:00:00Z',
      '2026-01-01T00:00:00.1234567891Z',
      'yesterday',
    ])
      expect(() => parseDatetimeNs(b), b).toThrow(/core:datetime/);
  });

  it('flags a datetime that disagrees with the sample-index step, without changing loss', () => {
    const d = parseSigmf(
      meta({}, [
        { 'core:sample_start': 0, 'core:datetime': '2026-01-01T00:00:00Z' },
        { 'core:sample_start': 10, 'core:datetime': '2026-01-01T00:00:00.050Z' }, // index says 10 ms; datetime says 50 ms
      ]),
    );
    expect(d.info.provenance.clockMismatchNs).toEqual([{ segment: 1, ns: 40_000_000n }]);
    expect(d.segments[1]!.lostBefore).toBe(0n);
  });
});

describe('SigMF reader: several captures', () => {
  const two = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    meta({}, [
      { 'core:sample_start': 0, ...a },
      { 'core:sample_start': 5, ...b },
    ]);

  it('unchanged tuning: a metadata boundary alone is not a retune and not a discontinuity', async () => {
    const s = open(two({ 'core:frequency': 100e6 }, { 'core:frequency': 100e6 }), cu8Ramp(10));
    const c = await drain(s);
    expect(c.events()).toEqual(['end']);
    expect(c.frames.filter((f) => f.count > 0).map((f) => f.startSample)).toEqual([0n, 5n]);
    // End to end: the pipeline sees one contiguous segment.
    const info: IqStreamInfo = { format: 'cu8', sampleRateHz: 1000, centerFrequencyHz: 100e6 };
    const spec: GraphSpec = {
      schema: 'rftk-dsp-graph/1',
      blocks: [
        { id: 'cv', kind: 'convert' },
        { id: 'mix', kind: 'nco-mix', freqHz: 0 },
        { id: 'lp', kind: 'fir', taps: [1], decimation: 1 },
        { id: 'sp', kind: 'spectrum', size: 4, window: 'rect', averaging: { mode: 'none' }, detector: 'power-average' },
      ],
      edges: [
        { from: 'cv.out', to: 'mix.in' },
        { from: 'mix.out', to: 'lp.in' },
        { from: 'lp.out', to: 'sp.in' },
      ],
      outputs: ['sp'],
    };
    const p = new Pipeline(spec, info, { backend: 'ts' });
    const spectra = c.frames.flatMap((f) => p.push(f));
    expect(p.manifest().counters.discontinuities).toBe(0n);
    expect(p.segments.length).toBe(1);
    expect(spectra.length).toBe(2);
    expect(spectra.every((x) => x.contiguous)).toBe(true);
  });

  it('changed tuning is a retune; absent to present and present to absent count as changes', async () => {
    const a = await drain(open(two({ 'core:frequency': 100e6 }, { 'core:frequency': 101e6 }), cu8Ramp(10)));
    expect(a.frames[1]!.events).toEqual([{ kind: 'retune', centerFrequencyHz: 101e6 }]);
    const b = await drain(open(two({}, { 'core:frequency': 101e6 }), cu8Ramp(10)));
    expect(b.frames[1]!.events).toEqual([{ kind: 'retune', centerFrequencyHz: 101e6 }]);
    const c = await drain(open(two({ 'core:frequency': 100e6 }, {}), cu8Ramp(10)));
    expect(c.frames[1]!.events).toEqual([{ kind: 'retune', centerFrequencyHz: null }]); // not inherited by default
  });

  it('inheritCaptureFields is an opt-in and marks the provenance as inferred', async () => {
    const m = two({ 'core:frequency': 100e6 }, {});
    const s = open(m, cu8Ramp(10), { inheritCaptureFields: true });
    expect(s.segments[1]!.centerFrequencyHz).toBe(100e6);
    expect(s.info.provenance.inferred).toBe(true);
    expect(await drain(s).then((c) => c.events())).toEqual(['end']);
    expect(open(m, cu8Ramp(10)).info.provenance.inferred).toBeUndefined();
  });

  it('a global_index jump is a known file-gap loss; with a retune both are kept in order', async () => {
    const m = meta({}, [
      { 'core:sample_start': 0, 'core:frequency': 1 },
      { 'core:sample_start': 5, 'core:global_index': 505, 'core:frequency': 2 },
    ]);
    const c = await drain(open(m, cu8Ramp(10)));
    const second = c.frames[1]!;
    expect(second.startSample).toBe(505n);
    expect(second.events).toEqual([
      { kind: 'loss', count: 'known', lostSamples: 500n, cause: 'file-gap' },
      { kind: 'retune', centerFrequencyHz: 2 },
    ]);
    const s = open(m, cu8Ramp(10));
    await drain(s);
    expect(s.stats.samplesLost).toBe(500n);
  });

  it('a global_index that goes backwards is invalid', () => {
    expect(() =>
      parseSigmf(
        meta({}, [
          { 'core:sample_start': 0, 'core:global_index': 100 },
          { 'core:sample_start': 5, 'core:global_index': 102 },
        ]),
      ),
    ).toThrow(/backwards/);
  });

  it('seek into a later capture and backward; a seek into a lost gap is refused', async () => {
    const m = meta({}, [
      { 'core:sample_start': 0, 'core:frequency': 1 },
      { 'core:sample_start': 5, 'core:global_index': 505, 'core:frequency': 2 },
    ]);
    const s = open(m, cu8Ramp(10), { frameSamples: 3 });
    await s.seek!(507n);
    const c = await drain(s);
    expect(c.frames[0]!.startSample).toBe(507n);
    expect(c.frames[0]!.events).toEqual([
      { kind: 'seek', toSample: 507n, indexAuthoritative: true },
      { kind: 'retune', centerFrequencyHz: 2 },
    ]);
    const bad = open(m, cu8Ramp(10));
    await bad.seek!(300n);
    expect((await drain(bad)).error?.code).toBe('InvalidParameter');
  });
});

describe('SigMF reader: rejected input', () => {
  const need = (g: Record<string, unknown>) => ({ global: g, captures: [{ 'core:sample_start': 0 }], annotations: [] });
  it('missing required fields', () => {
    expect(() => parseSigmf({ captures: [] })).toThrow(/global/);
    expect(() => parseSigmf({ global: {} })).toThrow(/captures/);
    expect(() => parseSigmf(need({ 'core:datatype': 'cu8' }))).toThrow(/core:version/);
    expect(() => parseSigmf(need({ 'core:version': '1.2.6' }))).toThrow(/core:datatype/);
    expect(() => parseSigmf(need({ 'core:version': '1.2.6', 'core:datatype': 'cu8' }))).toThrow(/sample_rate/);
    expect(() => parseSigmf(meta({}, [{ 'core:frequency': 1 }]))).toThrow(/sample_start/);
    expect(parseSigmf(need({ 'core:version': '1.2.6', 'core:datatype': 'cu8' }), { overrides: { sampleRateHz: 2e6 } }).sampleRateHz).toBe(
      2e6,
    );
  });
  it('invalid metadata', () => {
    const t = (m: unknown, re: RegExp, o = {}) => expect(() => parseSigmf(m, o)).toThrow(re);
    t('{not json', /not valid JSON/);
    t('[]', /JSON object/);
    t(meta({ 'core:version': 'one' }), /X\.Y\.Z/);
    t(meta({ 'core:datatype': 'ci16' }), /endianness/);
    t(meta({ 'core:datatype': 'zz' }), /pattern/);
    t(meta({ 'core:sample_rate': 0 }), /positive/);
    t(meta({ 'core:sample_rate': '1000' }), /positive/);
    t(meta({ 'core:offset': -1 }), /core:offset/);
    t(meta({ 'core:sha512': 'abc' }), /sha512/);
    t(meta({}, [{ 'core:sample_start': 5 }, { 'core:sample_start': 5 }]), /ascend/);
    t(meta({}, [{ 'core:sample_start': -1 }]), /sample_start/);
    t(meta({}, [{ 'core:sample_start': 0, 'core:frequency': 'x' }]), /core:frequency/);
    t(meta({}, [{ 'core:sample_start': 0, 'core:datetime': '2026-01-01' }]), /core:datetime/);
    t(meta({}, ['x']), /object/);
  });
  it('unsupported formats carry UnsupportedFormat', () => {
    const c = (g: Record<string, unknown>) => code(() => parseSigmf(meta(g)));
    return Promise.all([
      c({ 'core:version': '2.0.0' }),
      c({ 'core:datatype': 'rf32_le' }),
      c({ 'core:datatype': 'cf64_le' }),
      c({ 'core:datatype': 'ci32_le' }),
      c({ 'core:datatype': 'cu16_le' }),
      c({ 'core:datatype': 'cf32_be' }),
      c({ 'core:datatype': 'cu32_le' }),
      c({ 'core:num_channels': 2 }),
      c({ 'core:dataset': 'x.bin' }),
      c({ 'core:header_bytes': 4 }),
      c({ 'core:extensions': [{ name: 'x', version: '1', optional: false }] }),
    ]).then((r) => expect(r).toEqual(Array(11).fill('UnsupportedFormat')));
  });
  it('maps the four readable datatypes and keeps optional extensions in the provenance', () => {
    for (const [dt, f] of [
      ['cf32_le', 'cf32'],
      ['ci16_le', 'cs16'],
      ['ci8', 'cs8'],
      ['cu8', 'cu8'],
    ] as const)
      expect(parseSigmf(meta({ 'core:datatype': dt })).format).toBe(f);
    const d = parseSigmf(meta({ 'core:extensions': [{ name: 'x', version: '1', optional: true }], 'core:hw': 'rig' }));
    expect(d.info.provenance.extensions?.length).toBe(1);
    expect(d.info.provenance.meta).toEqual({ 'core:hw': 'rig' });
  });
  it('truncated IQ pair fails before any frame; allowTruncated drops the stray byte and counts it', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const s = open(meta(), bytes);
    const c = collector();
    await expect(s.start(c)).rejects.toMatchObject({ code: 'SourceFailed' });
    expect(c.frames.length).toBe(0);
    const t = open(meta(), bytes, { allowTruncated: true });
    const got = await drain(t);
    expect(got.samples()).toEqual([1, 2, 3, 4]);
    expect(t.stats.truncatedBytes).toBe(1n);
  });
  it('captures past the end of the data are invalid; metadata_only has no samples to read', async () => {
    expect(
      await code(() => open(meta({}, [{ 'core:sample_start': 0 }, { 'core:sample_start': 50 }]), cu8Ramp(10)).start(collector())),
    ).toBe('InvalidParameter');
    expect(await code(() => open(meta({ 'core:metadata_only': true }), cu8Ramp(10)).start(collector()))).toBe('UnsupportedOperation');
  });
  it('verifies core:sha512 on request', async () => {
    const bytes = cu8Ramp(8);
    const h = createHash('sha512').update(bytes).digest('hex');
    expect((await drain(open(meta({ 'core:sha512': h }), bytes, { verifySha512: true }))).error).toBeNull();
    expect(
      await code(() =>
        open(meta({ 'core:sha512': h.replace(/^./, h[0] === '0' ? '1' : '0') }), bytes, { verifySha512: true }).start(collector()),
      ),
    ).toBe('SourceFailed');
    expect(await code(() => open(meta(), bytes, { verifySha512: true }).start(collector()))).toBe('InvalidParameter');
  });
});

describe('SigMF reader: files on disk', () => {
  it('opens a .sigmf-meta and finds the sibling .sigmf-data', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rftk-sigmf-disk-')).replaceAll('\\', '/');
    try {
      writeFileSync(
        `${dir}/cap.sigmf-meta`,
        JSON.stringify(meta({ 'core:datatype': 'ci8' }, [{ 'core:sample_start': 0, 'core:frequency': 433.92e6 }])),
      );
      writeFileSync(`${dir}/cap.sigmf-data`, Uint8Array.from([0x80, 0x7f, 0x00, 0x01]));
      const s = await createSigmfSource(`${dir}/cap.sigmf-meta`);
      const c = await drain(s);
      expect(Array.from(c.frames[0]!.data)).toEqual([-128, 127, 0, 1]);
      expect(s.info.format).toBe('cs8');
      await s.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
