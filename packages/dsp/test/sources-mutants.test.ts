// In-memory, synthetic and fixture sources: framing, gaps, wire encoding, sidecar validation (hand-derived expectations).
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IqFrame, IqStreamInfo } from '@rftk/dsp-types';
import { DspError } from '@rftk/dsp-types';
import { afterAll, describe, expect, it } from 'vitest';
import { encodeIq, MemorySource, syntheticToneSource } from '../src/index.js';
import { FIXTURE_SCHEMA, FixtureSource, writeFixture } from '../src/sources/fixture.js';
import { bytesPerComplex, framesFromCuts } from '../src/sources/memory.js';

const DIR = mkdtempSync(join(tmpdir(), 'rftk-dsp-sources-')).replaceAll('\\', '/');
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

const info = (format: IqStreamInfo['format'] = 'cf32'): IqStreamInfo => ({ format, sampleRateHz: 1000, centerFrequencyHz: null });
const ramp = (n: number): Float32Array => Float32Array.from({ length: 2 * n }, (_, i) => i);
const collect = async (it: AsyncIterable<IqFrame>) => {
  const out: Array<{ start: bigint; count: number; first: number | undefined; events: string[] }> = [];
  for await (const f of it)
    out.push({ start: f.startSample, count: f.count, first: f.data[0], events: (f.events ?? []).map((e) => e.kind) });
  return out;
};
const err = (fn: () => unknown): { code: string; message: string } => {
  try {
    fn();
  } catch (e) {
    if (e instanceof DspError) return { code: e.code, message: e.message.replace(/^[A-Za-z]+: /, '') };
    throw e;
  }
  return { code: 'none', message: '' };
};
const errA = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof DspError) return { code: e.code, message: e.message.replace(/^[A-Za-z]+: /, '') };
    throw e;
  }
  return { code: 'none', message: '' };
};

describe('framesFromCuts and MemorySource', () => {
  it('frames are views split by frameSamples, with contiguous start indices', async () => {
    const s = new MemorySource(ramp(10), info(), { frameSamples: 4, startSample: 100n });
    expect(s.samples).toBe(10);
    expect(await collect(s.frames())).toEqual([
      { start: 100n, count: 4, first: 0, events: [] },
      { start: 104n, count: 4, first: 8, events: [] },
      { start: 108n, count: 2, first: 16, events: [] },
    ]);
    expect(await collect(s.frames())).toHaveLength(3); // frames() restarts
  });
  it('defaults: 1000 samples per frame, start 0', async () => {
    const s = new MemorySource(ramp(1500), info());
    expect((await collect(s.frames())).map((f) => [f.start, f.count])).toEqual([
      [0n, 1000],
      [1000n, 500],
    ]);
    expect(s.identity).toEqual({ adapter: 'memory' });
    expect(new MemorySource(ramp(2), info(), { identity: { device: 'd' } }).identity).toEqual({ adapter: 'memory', device: 'd' });
  });
  it('known gap: samples removed, index jumps, loss event with its cause (default overrun)', async () => {
    const s = new MemorySource(ramp(10), info(), {
      frameSamples: 100,
      gaps: [
        { atSample: 3, dropSamples: 2, announce: 'known' },
        { atSample: 7, dropSamples: 1, announce: 'known', cause: 'usb-drop' },
      ],
    });
    expect(s.samples).toBe(7);
    const out: IqFrame[] = [];
    for await (const f of s.frames()) out.push(f);
    expect(out.map((f) => [f.startSample, f.count, f.data[0]])).toEqual([
      [0n, 3, 0],
      [5n, 2, 10],
      [8n, 2, 16],
    ]);
    expect(out[0]?.events).toBeUndefined();
    expect(out[1]?.events).toEqual([{ kind: 'loss', count: 'known', lostSamples: 2n, cause: 'overrun' }]);
    expect(out[2]?.events).toEqual([{ kind: 'loss', count: 'known', lostSamples: 1n, cause: 'usb-drop' }]);
  });
  it('unknown gap: index does not advance; none: index jumps silently', async () => {
    const u = new MemorySource(ramp(10), info(), {
      frameSamples: 100,
      gaps: [{ atSample: 3, dropSamples: 2, announce: 'unknown', cause: 'ring-overflow' }],
    });
    const uo: IqFrame[] = [];
    for await (const f of u.frames()) uo.push(f);
    expect(uo.map((f) => [f.startSample, f.count])).toEqual([
      [0n, 3],
      [3n, 5],
    ]);
    expect(uo[1]?.events).toEqual([{ kind: 'loss', count: 'unknown', cause: 'ring-overflow' }]);
    const n = new MemorySource(ramp(10), info(), { frameSamples: 100, gaps: [{ atSample: 3, dropSamples: 2, announce: 'none' }] });
    const no: IqFrame[] = [];
    for await (const f of n.frames()) no.push(f);
    expect(no.map((f) => [f.startSample, f.count])).toEqual([
      [0n, 3],
      [5n, 5],
    ]);
    expect(no[1]?.events).toBeUndefined();
  });
  it('gaps given out of order are sorted; a gap at the very start is allowed', async () => {
    const s = new MemorySource(ramp(12), info(), {
      frameSamples: 100,
      gaps: [
        { atSample: 6, dropSamples: 1, announce: 'known' },
        { atSample: 0, dropSamples: 2, announce: 'known' },
      ],
    });
    const out = await collect(s.frames());
    expect(out.map((f) => [f.start, f.count, f.first])).toEqual([
      [2n, 4, 4],
      [7n, 5, 14],
    ]);
    expect(out[0]?.events).toEqual(['loss']);
  });
  it('gap validation boundaries', () => {
    const m = (gaps: ConstructorParameters<typeof MemorySource>[2]) => () => new MemorySource(ramp(10), info(), gaps);
    const g = (atSample: number, dropSamples: number) => ({ atSample, dropSamples, announce: 'known' as const });
    const msg = (a: number, d: number) => `gap at ${a} dropping ${d} is outside the recording or overlaps another gap`;
    expect(err(m({ gaps: [g(3, 0)] }))).toEqual({ code: 'InvalidParameter', message: msg(3, 0) });
    expect(err(m({ gaps: [g(3, 1)] })).code).toBe('none');
    expect(err(m({ gaps: [g(1.5, 1)] })).code).toBe('InvalidParameter');
    expect(err(m({ gaps: [g(3, 1.5)] })).code).toBe('InvalidParameter');
    expect(err(m({ gaps: [g(-1, 1)] })).code).toBe('InvalidParameter');
    expect(err(m({ gaps: [g(8, 2)] }))).toEqual({ code: 'InvalidParameter', message: msg(8, 2) }); // ends at the last sample: nothing left after it
    expect(err(m({ gaps: [g(8, 1)] })).code).toBe('none');
    expect(err(m({ gaps: [g(2, 3), g(4, 1)] }))).toEqual({ code: 'InvalidParameter', message: msg(4, 1) });
    expect(err(m({ gaps: [g(2, 3), g(5, 1)] })).code).toBe('none'); // adjacent gaps are allowed
    expect(err(m({ gaps: [g(0, 1)] })).code).toBe('none');
  });
  it('constructor checks', () => {
    for (const f of [0, -1, 1.5, Number.NaN])
      expect(err(() => new MemorySource(ramp(4), info(), { frameSamples: f }))).toEqual({
        code: 'InvalidParameter',
        message: 'frameSamples must be an integer >= 1',
      });
    expect(err(() => new MemorySource(ramp(4), info(), { frameSamples: 1 })).code).toBe('none');
    expect(err(() => new MemorySource(new Float32Array(3), info()))).toEqual({
      code: 'MalformedFrame',
      message: 'data length must be even (interleaved I,Q)',
    });
  });
  it('inputSha256 is the SHA-256 of the kept bytes, and gaps change it', () => {
    const d = ramp(6);
    expect(new MemorySource(d, info()).inputSha256).toBe(createHash('sha256').update(new Uint8Array(d.buffer)).digest('hex'));
    const g = new MemorySource(d, info(), { gaps: [{ atSample: 2, dropSamples: 1, announce: 'known' }] });
    const kept = Float32Array.from([...d.slice(0, 4), ...d.slice(6)]);
    expect(g.inputSha256).toBe(createHash('sha256').update(new Uint8Array(kept.buffer)).digest('hex'));
  });
  it('aborting stops the generator before and after the await', async () => {
    const s = new MemorySource(ramp(10), info(), { frameSamples: 2 });
    const ac = new AbortController();
    const seen: number[] = [];
    for await (const f of s.frames(ac.signal)) {
      seen.push(f.count);
      if (seen.length === 2) ac.abort();
    }
    expect(seen).toEqual([2, 2]);
    const pre = new AbortController();
    pre.abort();
    expect(await collect(s.frames(pre.signal))).toEqual([]);
    const mid = new AbortController();
    const it = framesFromCuts(ramp(4), 0n, 2, [], mid.signal)[Symbol.asyncIterator]();
    const p = it.next();
    mid.abort();
    expect((await p).done).toBe(true);
  });
  it('cuts at or before the current index apply together; cuts sorted by position', async () => {
    const out = await collect(
      framesFromCuts(ramp(6), 0n, 10, [
        { at: 4, skip: 5n, events: [{ kind: 'loss', count: 'unknown', cause: 'overrun' }] },
        { at: 2, skip: 1n, events: [{ kind: 'loss', count: 'known', lostSamples: 1n, cause: 'overrun' }] },
        { at: 2, skip: 2n, events: [] },
      ]),
    );
    expect(out).toEqual([
      { start: 0n, count: 2, first: 0, events: [] },
      { start: 5n, count: 2, first: 4, events: ['loss'] },
      { start: 12n, count: 2, first: 8, events: ['loss'] },
    ]);
  });
  it('bytesPerComplex', () => {
    expect([bytesPerComplex('cf32'), bytesPerComplex('cs16'), bytesPerComplex('cs8'), bytesPerComplex('cu8')]).toEqual([8, 4, 2, 2]);
  });
});

describe('encodeIq and syntheticToneSource', () => {
  it('cs16 scales by 32768, rounds half to even, clips to [-32768, 32767]', () => {
    const x = Float64Array.from([0, 1, -1, 0.5, 1 / 65536, 3 / 65536, -1 / 65536, -3 / 65536, 2, -2]);
    expect(Array.from(encodeIq('cs16', x))).toEqual([0, 32767, -32768, 16384, 0, 2, 0, -2, 32767, -32768]);
  });
  it('cs8 scales by 128, cu8 maps 127.5 + 127.5 v, both half-to-even and clipped', () => {
    expect(Array.from(encodeIq('cs8', Float64Array.from([0, 1, -1, 0.5, 1 / 256, 3 / 256, 5 / 256, -3 / 256, 2, -2])))).toEqual([
      0, 127, -128, 64, 0, 2, 2, -2, 127, -128,
    ]);
    // 127.5 + 127.5 v: v=0 -> 127.5 -> 128 (even); v=-1 -> 0; v=1 -> 255; v=-1/255 -> 127 ; v=1/255 -> 128.5 -> 128
    expect(Array.from(encodeIq('cu8', Float64Array.from([0, 1, -1, -1 / 255, 1 / 255, 3, -3])))).toEqual([128, 255, 0, 127, 128, 255, 0]);
    expect(Array.from(encodeIq('cu8', Float64Array.from([1 / 85, -1 / 85])))).toEqual([129, 126]); // 127.5 +- 1.5 = 129, 126 exactly
    expect(Array.from(encodeIq('cu8', Float64Array.from([-0.5 / 127.5 - 1 / 127.5])))).toEqual([126]); // 127.5 - 1.5
  });
  it('cf32 narrows to float32', () => {
    const o = encodeIq('cf32', Float64Array.from([0.1, -2.5]));
    expect(o).toBeInstanceOf(Float32Array);
    expect(Array.from(o)).toEqual([Math.fround(0.1), -2.5]);
    expect(encodeIq('cs16', Float64Array.from([0]))).toBeInstanceOf(Int16Array);
    expect(encodeIq('cs8', Float64Array.from([0]))).toBeInstanceOf(Int8Array);
    expect(encodeIq('cu8', Float64Array.from([0]))).toBeInstanceOf(Uint8Array);
  });
  it('tones: a tone at fs/4 steps through 1, j, -1, -j; phase and two tones add; info and identity are filled', async () => {
    const s = syntheticToneSource({ format: 'cf32', sampleRateHz: 1000, samples: 4, tones: [{ freqHz: 250, amp: 2 }] });
    const f: IqFrame[] = [];
    for await (const x of s.frames()) f.push(x);
    const d = Array.from(f[0]!.data);
    [2, 0, 0, 2, -2, 0, 0, -2].forEach((v, i) => {
      expect(d[i]).toBeCloseTo(v, 5);
    });
    expect(s.info).toEqual({ format: 'cf32', sampleRateHz: 1000, centerFrequencyHz: null, label: 'synthetic-tones' });
    expect(s.identity).toEqual({ adapter: 'synthetic' });
    const p = syntheticToneSource({
      format: 'cf32',
      sampleRateHz: 1000,
      samples: 1,
      tones: [
        { freqHz: 0, amp: 1, phaseRad: Math.PI / 2 },
        { freqHz: 0, amp: 0.5 },
      ],
      centerFrequencyHz: 7,
      label: 'x',
      identity: { device: 'q' },
    });
    const pf: IqFrame[] = [];
    for await (const x of p.frames()) pf.push(x);
    expect(pf[0]?.data[0]).toBeCloseTo(0.5, 5);
    expect(pf[0]?.data[1]).toBeCloseTo(1, 5);
    expect(p.info).toEqual({ format: 'cf32', sampleRateHz: 1000, centerFrequencyHz: 7, label: 'x' });
    expect(p.identity).toEqual({ adapter: 'synthetic', device: 'q' });
    expect(syntheticToneSource({ format: 'cs8', sampleRateHz: 1000, samples: 2, tones: [{ freqHz: 0, amp: 0.5 }], gaps: [] }).samples).toBe(
      2,
    );
    const q = syntheticToneSource({
      format: 'cs16',
      sampleRateHz: 1000,
      samples: 3,
      tones: [{ freqHz: 0, amp: 0.5 }],
      frameSamples: 2,
      startSample: 9n,
    });
    const qf: IqFrame[] = [];
    for await (const x of q.frames()) qf.push(x);
    expect(qf.map((x) => [x.startSample, x.count])).toEqual([
      [9n, 2],
      [11n, 1],
    ]);
    expect(Array.from(qf[0]!.data)).toEqual([16384, 0, 16384, 0]);
  });
});

describe('FixtureSource', () => {
  const base = { schema: FIXTURE_SCHEMA, format: 'cs8', sampleRateHz: 2000, centerFrequencyHz: 5 };
  const write = (name: string, bytes: Uint8Array, side: Record<string, unknown> | string, ext = 'bin') => {
    writeFileSync(`${DIR}/${name}.${ext}`, bytes);
    writeFileSync(`${DIR}/${name}.json`, typeof side === 'string' ? side : JSON.stringify(side));
    return `${DIR}/${name}.${ext}`;
  };
  const b = (n: number) => Uint8Array.from({ length: 2 * n }, (_, i) => i);
  it('reads the sidecar next to the file, typed by format, and reports identity, sha and options', async () => {
    const raw = write('a', b(5), { ...base, label: 'lab', startSample: '1000', identity: { device: 'dev', serial: 's1' } });
    const f = await FixtureSource.open(raw, { frameSamples: 2 });
    expect(f.info).toEqual({ format: 'cs8', sampleRateHz: 2000, centerFrequencyHz: 5, label: 'lab' });
    expect(f.identity).toEqual({ adapter: 'fixture', device: 'dev', serial: 's1' });
    expect(f.samples).toBe(5);
    expect(f.inputSha256).toBe(createHash('sha256').update(b(5)).digest('hex'));
    const out: IqFrame[] = [];
    for await (const x of f.frames()) out.push(x);
    expect(out.map((x) => [x.startSample, x.count, Array.from(x.data)])).toEqual([
      [1000n, 2, [0, 1, 2, 3]],
      [1002n, 2, [4, 5, 6, 7]],
      [1004n, 1, [8, 9]],
    ]);
    expect(out[0]?.data).toBeInstanceOf(Int8Array);
    expect((await FixtureSource.open(raw)).info.label).toBe('lab');
    const noLabel = write('nolabel', b(2), { ...base, label: '' });
    expect('label' in (await FixtureSource.open(noLabel)).info).toBe(false);
    expect((await FixtureSource.open(write('nolabel2', b(2), base))).identity).toEqual({ adapter: 'fixture' });
  });
  it('each wire format opens as its typed array and counts samples by bytes per complex', async () => {
    for (const [fmt, ctor, bytes] of [
      ['cf32', Float32Array, 16],
      ['cs16', Int16Array, 8],
      ['cs8', Int8Array, 4],
      ['cu8', Uint8Array, 4],
    ] as const) {
      const f = await FixtureSource.open(write(`fmt-${fmt}`, new Uint8Array(bytes), { ...base, format: fmt }));
      expect(f.samples).toBe(bytes / bytesPerComplex(fmt));
      expect(f.samples).toBe(fmt === 'cf32' ? 2 : fmt === 'cs16' ? 2 : 2);
      for await (const x of f.frames()) expect(x.data).toBeInstanceOf(ctor);
    }
  });
  it('default sidecar path replaces only the last extension; explicit sidecarPath wins', async () => {
    const raw = write('dotted.v1', b(2), { ...base, label: 'dot' }, 'iq');
    writeFileSync(`${DIR}/dotted.v1.json`, JSON.stringify({ ...base, label: 'dot' }));
    expect((await FixtureSource.open(raw)).info.label).toBe('dot');
    writeFileSync(`${DIR}/other.json`, JSON.stringify({ ...base, label: 'other' }));
    expect((await FixtureSource.open(raw, { sidecarPath: `${DIR}/other.json` })).info.label).toBe('other');
    const noext = `${DIR}/noext`;
    writeFileSync(noext, b(2));
    writeFileSync(`${DIR}/noext.json`, JSON.stringify({ ...base, label: 'ne' }));
    expect((await FixtureSource.open(noext)).info.label).toBe('ne');
  });
  it('sidecar rejections with exact messages', async () => {
    const o = (name: string, side: Record<string, unknown> | string, bytes = b(4)) => FixtureSource.open(write(name, bytes, side));
    const missing = await errA(FixtureSource.open(`${DIR}/nothing.bin`));
    expect(missing.code).toBe('SourceFailed');
    expect(missing.message.startsWith(`cannot read sidecar ${DIR}/nothing.json: `)).toBe(true);
    expect((await errA(o('bad1', '{nope'))).message.startsWith('cannot read sidecar ')).toBe(true);
    expect(await errA(o('bad2', { ...base, schema: 'x' }))).toEqual({
      code: 'SourceFailed',
      message: `sidecar schema must be ${FIXTURE_SCHEMA}`,
    });
    expect(await errA(o('bad3', { ...base, format: 'cx' }))).toEqual({
      code: 'UnsupportedFormat',
      message: "unsupported IQ format 'cx' in sidecar",
    });
    for (const r of [0, -1, '5', null])
      expect(await errA(o('bad4', { ...base, sampleRateHz: r }))).toEqual({
        code: 'SourceFailed',
        message: 'sidecar sampleRateHz must be a positive number',
      });
    expect(await errA(o('bad5', { ...base, centerFrequencyHz: '5' }))).toEqual({
      code: 'SourceFailed',
      message: 'sidecar centerFrequencyHz must be a number or null',
    });
    expect((await FixtureSource.open(write('ok1', b(2), { ...base, centerFrequencyHz: null }))).info.centerFrequencyHz).toBeNull();
    const nodata = await errA(FixtureSource.open(`${DIR}/ghost.bin`, { sidecarPath: `${DIR}/ok1.json` }));
    expect(nodata.code).toBe('SourceFailed');
    expect(nodata.message.startsWith(`cannot read ${DIR}/ghost.bin: `)).toBe(true);
    expect(await errA(o('bad6', base, new Uint8Array(0)))).toEqual({
      code: 'SourceFailed',
      message: 'file size 0 is not a whole number of cs8 samples',
    });
    expect(await errA(FixtureSource.open(write('bad7', new Uint8Array(5), { ...base, format: 'cs16' })))).toEqual({
      code: 'SourceFailed',
      message: 'file size 5 is not a whole number of cs16 samples',
    });
    expect(await errA(FixtureSource.open(write('bad7b', new Uint8Array(6), { ...base, format: 'cf32' })))).toEqual({
      code: 'SourceFailed',
      message: 'file size 6 is not a whole number of cf32 samples',
    });
    const sha = createHash('sha256').update(b(4)).digest('hex');
    expect((await FixtureSource.open(write('sha1', b(4), { ...base, sha256: sha.toUpperCase() }))).inputSha256).toBe(sha);
    expect(await errA(o('sha2', { ...base, sha256: '0'.repeat(64) }))).toEqual({
      code: 'SourceFailed',
      message: `file hash ${sha} does not match the sidecar hash ${'0'.repeat(64)}`,
    });
  });
  it('gaps: decimal strings, inside the file, produce a known loss with cause file-gap', async () => {
    const raw = write('gap1', b(10), { ...base, startSample: '5', gaps: [{ atSample: '4', lostSamples: '3' }] });
    const f = await FixtureSource.open(raw, { frameSamples: 100 });
    const out: IqFrame[] = [];
    for await (const x of f.frames()) out.push(x);
    expect(out.map((x) => [x.startSample, x.count])).toEqual([
      [5n, 4],
      [12n, 6],
    ]);
    expect(out[1]?.events).toEqual([{ kind: 'loss', count: 'known', lostSamples: 3n, cause: 'file-gap' }]);
    const gapMsg = 'sidecar gaps need decimal-string atSample and lostSamples';
    expect(
      (await errA(FixtureSource.open(write('gapbad2', b(10), { ...base, gaps: [{ atSample: '4', lostSamples: 'a' }] })))).message,
    ).toBe(gapMsg);
    expect(
      (await errA(FixtureSource.open(write('gapbad3', b(10), { ...base, gaps: [{ atSample: 'a', lostSamples: '1' }] })))).message,
    ).toBe(gapMsg);
    expect(await errA(FixtureSource.open(write('gapbad4', b(10), { ...base, gaps: [{ atSample: '0', lostSamples: '1' }] })))).toEqual({
      code: 'SourceFailed',
      message: 'sidecar gap at 0 is outside the file',
    });
    expect(await errA(FixtureSource.open(write('gapbad5', b(10), { ...base, gaps: [{ atSample: '10', lostSamples: '1' }] })))).toEqual({
      code: 'SourceFailed',
      message: 'sidecar gap at 10 is outside the file',
    });
    expect((await errA(FixtureSource.open(write('gapok1', b(10), { ...base, gaps: [{ atSample: '1', lostSamples: '1' }] })))).code).toBe(
      'none',
    );
    expect((await errA(FixtureSource.open(write('gapok2', b(10), { ...base, gaps: [{ atSample: '9', lostSamples: '1' }] })))).code).toBe(
      'none',
    );
    expect(await errA(FixtureSource.open(write('gapbad6', b(10), { ...base, startSample: '-1' })))).toEqual({
      code: 'SourceFailed',
      message: 'sidecar startSample must be a decimal string',
    });
    expect((await errA(FixtureSource.open(write('gapbad8', b(10), { ...base, startSample: '5x' })))).message).toBe(
      'sidecar startSample must be a decimal string',
    );
    expect((await errA(FixtureSource.open(write('gapbad9', b(10), { ...base, startSample: 'x5' })))).message).toBe(
      'sidecar startSample must be a decimal string',
    );
  });
  it('writeFixture writes the data, a sidecar with schema and sha, and returns it', async () => {
    const data = Int16Array.from([1, -2, 3, -4]);
    const path = `${DIR}/w.bin`;
    const side = await writeFixture(path, data, { format: 'cs16', sampleRateHz: 8000, centerFrequencyHz: null, label: 'w' });
    expect(side).toEqual({
      schema: FIXTURE_SCHEMA,
      format: 'cs16',
      sampleRateHz: 8000,
      centerFrequencyHz: null,
      label: 'w',
      sha256: createHash('sha256').update(new Uint8Array(data.buffer)).digest('hex'),
    });
    const f = await FixtureSource.open(path);
    expect(f.samples).toBe(2);
    expect(f.inputSha256).toBe(side.sha256);
    const dotted = `${DIR}/w2.v1.iq`;
    await writeFixture(dotted, data, { format: 'cs16', sampleRateHz: 8000, centerFrequencyHz: 1 });
    expect((await FixtureSource.open(dotted)).info.centerFrequencyHz).toBe(1);
    const text = (await import('node:fs')).readFileSync(`${DIR}/w2.v1.json`, 'utf8');
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).toContain('\n  "schema"');
  });
});
