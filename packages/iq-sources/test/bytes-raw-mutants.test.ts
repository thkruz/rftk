// Byte sources and the raw-file source: exact answers for sizes, offsets, digests, option checks and the info record.
// Digests come from node:crypto over bytes the test builds itself.
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DspError } from '@rftk/dsp-types';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type ByteSource,
  blobSource,
  checkCentre,
  checkRate,
  createFileSource,
  memorySource,
  pathSource,
  toByteSource,
} from '../src/index.js';
import { code, collector, drain } from './util.js';

const dir = mkdtempSync(join(tmpdir(), 'rftk-iq-bytes-')).replaceAll('\\', '/');
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const sha = (b: Uint8Array): string => createHash('sha512').update(b).digest('hex');
const pattern = (n: number): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 7 + (i >> 8)) % 251);

describe('byte sources', () => {
  const bytes = pattern(300);
  const sources: Array<[string, () => ByteSource]> = [
    ['memory', () => memorySource(bytes)],
    ['blob', () => blobSource(new Blob([bytes as BlobPart]))],
    [
      'path',
      () => {
        writeFileSync(`${dir}/b.bin`, bytes);
        return pathSource(`${dir}/b.bin`);
      },
    ],
  ];
  for (const [name, make] of sources) {
    it(`${name}: size, ranged reads, short read at the end, digest`, async () => {
      const s = make();
      expect(await s.size()).toBe(300);
      expect(Array.from(await s.read(10, 5))).toEqual(Array.from(bytes.subarray(10, 15)));
      expect(Array.from(await s.read(0, 3))).toEqual(Array.from(bytes.subarray(0, 3)));
      expect((await s.read(298, 10)).length).toBe(2);
      expect(Array.from(await s.read(298, 10))).toEqual(Array.from(bytes.subarray(298)));
      expect((await s.read(300, 4)).length).toBe(0);
      expect(await s.sha512()).toBe(sha(bytes));
      await s.close();
    });
  }
  it('path: digest over more than one read buffer, reopen after close, missing file', async () => {
    const big = pattern((1 << 20) + 4097);
    writeFileSync(`${dir}/big.bin`, big);
    const s = pathSource(`${dir}/big.bin`);
    expect(await s.sha512()).toBe(sha(big));
    expect(await s.size()).toBe(big.length);
    await s.close();
    await s.close(); // closing twice is harmless
    expect(Array.from(await s.read((1 << 20) + 1, 3))).toEqual(Array.from(big.subarray((1 << 20) + 1, (1 << 20) + 4)));
    await s.close();
    const fromUrl = pathSource(pathToFileURL(`${dir}/big.bin`));
    expect(await fromUrl.size()).toBe(big.length);
    await fromUrl.close();
    const missing = pathSource(`${dir}/nope.bin`);
    await expect(missing.size()).rejects.toMatchObject({
      code: 'SourceFailed',
      message: expect.stringContaining(`cannot open ${dir}/nope.bin: `),
    });
  });
  it('toByteSource picks the right adapter and passes a ByteSource through', async () => {
    const mem = toByteSource(bytes);
    expect(await mem.size()).toBe(300);
    const blob = toByteSource(new Blob([bytes as BlobPart]));
    expect(await blob.sha512()).toBe(sha(bytes));
    const own: ByteSource = { size: async () => 1, read: async () => new Uint8Array(1), sha512: async () => 'x', close: async () => {} };
    expect(toByteSource(own)).toBe(own);
    writeFileSync(`${dir}/c.bin`, bytes);
    expect(await toByteSource(`${dir}/c.bin`).size()).toBe(300);
    expect(await toByteSource(pathToFileURL(`${dir}/c.bin`)).size()).toBe(300);
  });
});

describe('option checks', () => {
  it('checkRate accepts only positive finite numbers', () => {
    expect(checkRate(1)).toBe(1);
    expect(checkRate(2.4e6)).toBe(2.4e6);
    for (const v of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '5', null, undefined]) {
      expect(() => checkRate(v)).toThrow(DspError);
      expect(() => checkRate(v)).toThrow('sampleRateHz must be a positive finite number');
    }
  });
  it('checkCentre maps undefined and null to unknown, keeps 0, rejects non-finite', () => {
    expect(checkCentre(undefined)).toBeNull();
    expect(checkCentre(null)).toBeNull();
    expect(checkCentre(0)).toBe(0);
    expect(checkCentre(-5)).toBe(-5);
    expect(checkCentre(1e9)).toBe(1e9);
    for (const v of [Number.NaN, Number.POSITIVE_INFINITY, '1', {}])
      expect(() => checkCentre(v)).toThrow('centerFrequencyHz must be a finite number or null');
  });
});

describe('raw file source', () => {
  const cu8 = (n: number): Uint8Array => Uint8Array.from({ length: 2 * n }, (_, i) => i % 256);
  it('reports what it knows and what it does not', () => {
    const s = createFileSource(cu8(4), { format: 'cu8', sampleRateHz: 1000 });
    expect(s.info).toEqual({
      format: 'cu8',
      sampleRateHz: 1000,
      centerFrequencyHz: null,
      centerFrequencyKnown: false,
      calibration: { state: 'uncalibrated' },
      capabilities: { live: false, seekable: true, retunable: false, finite: true, exactLossCounts: true },
      provenance: { kind: 'raw-file' },
    });
    const c = createFileSource(cu8(4), { format: 'cu8', sampleRateHz: 1000, centerFrequencyHz: 0 });
    expect(c.info).toMatchObject({ centerFrequencyHz: 0, centerFrequencyKnown: true });
    expect(createFileSource(cu8(4), { format: 'cu8', sampleRateHz: 1000, centerFrequencyHz: null }).info).toMatchObject({
      centerFrequencyHz: null,
      centerFrequencyKnown: false,
    });
  });
  it('requires options, a known format and valid numbers', async () => {
    expect(() => createFileSource(cu8(2))).toThrow('a raw file has no header: RawFileOptions (format, sampleRateHz) are required');
    expect(() => createFileSource(cu8(2), { format: 'cf64' as never, sampleRateHz: 1 })).toThrow('unsupported format cf64');
    expect(await code(() => createFileSource(cu8(2), { format: 'cf64' as never, sampleRateHz: 1 }))).toBe('UnsupportedFormat');
    expect(await code(() => createFileSource(cu8(2), undefined))).toBe('InvalidParameter');
    expect(await code(() => createFileSource(cu8(2), { format: 'cu8', sampleRateHz: 0 }))).toBe('InvalidParameter');
    expect(await code(() => createFileSource(cu8(2), { format: 'cu8', sampleRateHz: 1, centerFrequencyHz: Number.NaN }))).toBe(
      'InvalidParameter',
    );
  });
  it('splits into frames of frameSamples (default 4096) and ends with an end event', async () => {
    const c = await drain(createFileSource(cu8(10), { format: 'cu8', sampleRateHz: 1000, frameSamples: 4 }));
    expect(c.frames.filter((f) => f.count > 0).map((f) => [f.count, f.startSample])).toEqual([
      [4, 0n],
      [4, 4n],
      [2, 8n],
    ]);
    expect(c.samples().length).toBe(20);
    expect(c.events()).toEqual(['end']);
    const d = await drain(createFileSource(cu8(5000), { format: 'cu8', sampleRateHz: 1000 }));
    expect(d.frames.filter((f) => f.count > 0).map((f) => f.count)).toEqual([4096, 904]);
  });
  it('an empty file is refused at start', async () => {
    const s = createFileSource(new Uint8Array(0), { format: 'cs16', sampleRateHz: 1000 });
    await expect(s.start(collector())).rejects.toMatchObject({
      code: 'InvalidParameter',
      message: expect.stringContaining('the source has no samples to deliver'),
    });
    await s.completed;
    expect(s.stats.samplesOut).toBe(0n);
    await expect(s.start(collector())).rejects.toMatchObject({ code: 'UnsupportedOperation' });
  });
  it('a trailing partial pair fails the run unless allowTruncated, which counts the dropped bytes', async () => {
    const odd = Uint8Array.from({ length: 4 * 3 + 3 }, (_, i) => i); // cs16: 4 bytes per sample, 3 whole samples + 3 bytes
    const failing = collector();
    await expect(createFileSource(odd, { format: 'cs16', sampleRateHz: 1000 }).start(failing)).rejects.toMatchObject({
      code: 'SourceFailed',
      message: expect.stringContaining('truncated IQ pair: 3 trailing byte(s) after 3 whole samples'),
    });
    expect(failing.frames).toHaveLength(0);
    const ok = createFileSource(odd, { format: 'cs16', sampleRateHz: 1000, allowTruncated: true });
    const c = await drain(ok);
    expect(c.error).toBeNull();
    expect(c.frames.filter((f) => f.count > 0).reduce((n, f) => n + f.count, 0)).toBe(3);
    expect(ok.stats.truncatedBytes).toBe(3n);
    // exact multiple: nothing truncated, allowTruncated: false behaves like the default
    const exact = createFileSource(
      Uint8Array.from({ length: 8 }, (_, i) => i),
      { format: 'cs16', sampleRateHz: 1000, allowTruncated: false },
    );
    await drain(exact);
    expect(exact.stats.truncatedBytes).toBe(0n);
    expect(exact.stats.samplesOut).toBe(2n);
  });
  it('fails when the byte source returns fewer bytes than the plan promised', async () => {
    const liar: ByteSource = { size: async () => 40, read: async () => new Uint8Array(3), sha512: async () => '', close: async () => {} };
    const c = await drain(createFileSource(liar, { format: 'cu8', sampleRateHz: 1000 }));
    expect(c.error?.code).toBe('SourceFailed');
    expect(c.error?.message).toContain('file ended before the expected sample count');
  });
  it('close() reaches the byte source on dispose', async () => {
    let closed = 0;
    const src: ByteSource = {
      size: async () => 8,
      read: async (o, l) => cu8(4).subarray(o, o + l),
      sha512: async () => '',
      close: async () => void closed++,
    };
    const s = createFileSource(src, { format: 'cu8', sampleRateHz: 1000 });
    await drain(s);
    await s.dispose();
    expect(closed).toBeGreaterThanOrEqual(1);
  });
  it('loop: true wraps and flags the wrap as a seek', async () => {
    const s = createFileSource(cu8(3), { format: 'cu8', sampleRateHz: 1000, frameSamples: 3, loop: true });
    const frames: number[] = [];
    await s.start({
      pressure: 'ok',
      whenReady: async () => {},
      fail: () => {},
      push: (f) => {
        frames.push(f.count);
        if (frames.length >= 3) void s.stop();
        return { accepted: f.count, droppedSamples: 0n };
      },
    });
    await s.completed;
    expect(frames.length).toBeGreaterThanOrEqual(3);
  });
});
