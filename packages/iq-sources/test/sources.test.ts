import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pipeline } from '@rftk/dsp';
import type { GraphSpec, IqFrame, IqStreamInfo } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { createFileSource, createSyntheticSource, decodeBytes, encodeBytes, type IqSink, rint } from '../src/index.js';
import { code, collector, drain } from './util.js';

const tone = (over: Record<string, unknown> = {}) => ({
  sampleRateHz: 8000,
  seed: 1,
  totalSamples: 16n,
  components: [{ type: 'tone' as const, freqHz: 1000, amplitude: 0.5 }],
  ...over,
});
const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol);

describe('synthetic source', () => {
  it('tone values follow the hand derivation (1 kHz at 8 kHz: a quarter turn every 2 samples)', async () => {
    const c = await drain(createSyntheticSource(tone()));
    const d = c.frames[0]!.data as Float32Array;
    [
      [0, 0.5, 0],
      [2, 0, 0.5],
      [4, -0.5, 0],
      [6, 0, -0.5],
    ].forEach(([n, re, im]) => {
      near(d[2 * n!]!, re!);
      near(d[2 * n! + 1]!, im!);
    });
    expect(c.frames.at(-1)!.events).toEqual([{ kind: 'end' }]);
  });

  it('encodes with the API 2.1.1 rules: rint(128x) clipped, rint(32768x) clipped, midpoint cu8, ties to even', async () => {
    const full = (format: 'cs8' | 'cs16' | 'cu8') =>
      drain(createSyntheticSource(tone({ format, components: [{ type: 'tone', freqHz: 1000, amplitude: 1 }] })));
    const s8 = (await full('cs8')).frames[0]!.data;
    expect([s8[0], s8[1], s8[8], s8[9]]).toEqual([127, 0, -128, 0]); // +1.0 clips to 127; -1.0 is exact
    const s16 = (await full('cs16')).frames[0]!.data;
    expect([s16[0], s16[8]]).toEqual([32767, -32768]);
    const u8 = (await full('cu8')).frames[0]!.data;
    expect([u8[0], u8[1], u8[8]]).toEqual([255, 128, 0]); // 127.5 ties to even 128
    expect([rint(0.5), rint(1.5), rint(2.5), rint(-0.5), rint(-1.5)]).toEqual([0, 2, 2, -0, -2]);
  });

  it('is a pure function of the stream index: frame size does not change a sample', async () => {
    const spec = {
      sampleRateHz: 48000,
      seed: 7,
      totalSamples: 200n,
      format: 'cs16' as const,
      components: [
        { type: 'tone' as const, freqHz: 1234.5, amplitude: 0.3 },
        { type: 'noise' as const, sigma: 0.05 },
      ],
    };
    const a = (await drain(createSyntheticSource(spec, { frameSamples: 7 }))).samples();
    const b = (await drain(createSyntheticSource(spec, { frameSamples: 200 }))).samples();
    expect(a).toEqual(b);
    const other = (await drain(createSyntheticSource({ ...spec, seed: 8 }))).samples();
    expect(other).not.toEqual(a);
    expect(a.length).toBe(400);
  });

  it('noise has the requested sigma per axis and no mean', async () => {
    const x = (
      await drain(createSyntheticSource({ sampleRateHz: 1000, seed: 3, totalSamples: 40000n, components: [{ type: 'noise', sigma: 0.1 }] }))
    ).samples();
    const mean = x.reduce((s, v) => s + v, 0) / x.length;
    const sd = Math.sqrt(x.reduce((s, v) => s + (v - mean) ** 2, 0) / x.length);
    expect(Math.abs(mean)).toBeLessThan(0.002);
    expect(Math.abs(sd - 0.1)).toBeLessThan(0.003);
  });

  it('known removed gap: a known loss event, the signal continues at its own index, loss is counted', async () => {
    const ref = (await drain(createSyntheticSource(tone({ totalSamples: 40n })))).samples();
    const s = createSyntheticSource(tone({ totalSamples: 20n, injectGaps: [{ atSample: 10n, lostSamples: 5n, fill: 'remove' }] }));
    const c = await drain(s);
    const data = c.frames.filter((f) => f.count > 0);
    expect(data.map((f) => [f.startSample, f.count])).toEqual([
      [0n, 10],
      [15n, 10],
    ]);
    expect(data[1]!.events).toEqual([{ kind: 'loss', count: 'known', lostSamples: 5n, cause: 'file-gap' }]);
    expect(Array.from(data[1]!.data)).toEqual(ref.slice(30, 50)); // sample 15 onward of the uninterrupted signal
    expect(s.stats.samplesLost).toBe(5n);
  });

  it("a 'zero' gap writes real zero samples and NO event", async () => {
    const c = await drain(
      createSyntheticSource(tone({ totalSamples: 16n, injectGaps: [{ atSample: 4n, lostSamples: 6n, fill: 'zero' }] })),
    );
    expect(c.events()).toEqual(['end']);
    const d = c.samples();
    expect(d.slice(8, 20).every((v) => v === 0)).toBe(true);
    expect(d.slice(0, 8).some((v) => v !== 0)).toBe(true);
    expect(d.length).toBe(32);
  });

  it('runs beyond 2^53 with short frames: indices stay exact bigints and the tone phase is exact', async () => {
    const base = (1n << 60n) + 3n;
    const c = await drain(createSyntheticSource(tone({ startSample: base, totalSamples: 6n }), { frameSamples: 2 }));
    expect(c.frames.filter((f) => f.count > 0).map((f) => f.startSample)).toEqual([base, base + 2n, base + 4n]);
    expect(c.frames.at(-1)!.startSample).toBe(base + 6n);
    // 0.125 cycles per sample: frac(0.125 * (2^60 + 3)) = 0.375 turns: cos = -sqrt(.5), sin = sqrt(.5), times 0.5
    const d = c.frames[0]!.data as Float32Array;
    near(d[0]!, -0.5 * Math.SQRT1_2);
    near(d[1]!, 0.5 * Math.SQRT1_2);
  });

  it('seek is index-authoritative and returns the same samples as an uninterrupted run; retune relabels only', async () => {
    const ref = (await drain(createSyntheticSource(tone({ totalSamples: 40n })))).samples();
    const s = createSyntheticSource(tone({ totalSamples: 40n, centerFrequencyHz: 100e6 }), { frameSamples: 8 });
    await s.seek!(24n);
    await s.retune!(101e6);
    const c = await drain(s);
    expect(c.frames[0]!.events).toEqual([
      { kind: 'seek', toSample: 24n, indexAuthoritative: true },
      { kind: 'retune', centerFrequencyHz: 101e6 },
    ]);
    expect(c.samples()).toEqual(ref.slice(48));
  });

  it('refuses a missing seed, unimplemented component types and bad gaps explicitly', () => {
    expect(() => createSyntheticSource({ ...tone(), seed: undefined as never })).toThrow(/seed/);
    expect(() => createSyntheticSource(tone({ components: [{ type: 'fm' }] }))).toThrow(/not implemented/);
    expect(() => createSyntheticSource(tone({ components: [{ type: 'impairment', kind: 'iq-imbalance' }] }))).toThrow(/not implemented/);
    expect(() => createSyntheticSource(tone({ totalSamples: 0n }))).toThrow(/totalSamples/);
    expect(() =>
      createSyntheticSource(
        tone({
          injectGaps: [
            { atSample: 4n, lostSamples: 4n, fill: 'zero' },
            { atSample: 6n, lostSamples: 1n, fill: 'zero' },
          ],
        }),
      ),
    ).toThrow(/overlap/);
    expect(() => createSyntheticSource(tone({ sampleRateHz: 0 }))).toThrow(/sampleRateHz/);
  });

  it('start rejects a removed gap outside the delivered samples', async () => {
    const s = createSyntheticSource(tone({ totalSamples: 8n, injectGaps: [{ atSample: 20n, lostSamples: 2n, fill: 'remove' }] }));
    expect(await code(() => s.start(collector()))).toBe('InvalidParameter');
  });

  it('honours a short accept by waiting and re-pushing the rest, and stop() ends an unbounded source', async () => {
    const got: IqFrame[] = [];
    const src = createSyntheticSource(
      { sampleRateHz: 1000, seed: 1, components: [{ type: 'tone', freqHz: 10, amplitude: 1 }] },
      { frameSamples: 10 },
    );
    const sink: IqSink = {
      pressure: 'slow',
      whenReady: async () => {},
      fail: () => {},
      push(f) {
        const a = Math.min(f.count, 4);
        got.push({ ...f, count: a });
        if (got.length >= 9) void src.stop();
        return { accepted: a, droppedSamples: 0n };
      },
    };
    await src.start(sink);
    await src.completed;
    // Each frame of 10 arrived as 4 + 4 + 2 with contiguous indices and no events on the retries.
    expect(got.slice(0, 3).map((f) => [f.startSample, f.count])).toEqual([
      [0n, 4],
      [4n, 4],
      [8n, 2],
    ]);
    expect(got[1]!.events).toBeUndefined();
    expect(got.at(-1)!.events?.some((e) => e.kind === 'end')).not.toBe(true);
  });

  it('realtime pacing stamps host arrival time, monotonic', async () => {
    const c = await drain(
      createSyntheticSource(
        { sampleRateHz: 20000, seed: 1, totalSamples: 600n, components: [{ type: 'noise', sigma: 0.1 }] },
        { realtime: true, frameSamples: 200 },
      ),
    );
    const t = c.frames.filter((f) => f.count > 0).map((f) => f.arrivalNs!);
    expect(t.length).toBe(3);
    expect(t[1]! > t[0]! && t[2]! > t[1]!).toBe(true);
  });
});

describe('raw file source', () => {
  it('decodes each wire format little-endian (hand-built bytes)', async () => {
    const cases = [
      ['cs16', new Int16Array([-32768, 32767, 1, -1])],
      ['cs8', new Int8Array([-128, 127, 0, 5])],
      ['cu8', new Uint8Array([0, 255, 127, 128])],
      ['cf32', new Float32Array([1.5, -0.25, 0, 3])],
    ] as const;
    for (const [format, v] of cases) {
      const bytes = encodeBytes(format, v as never);
      expect(Array.from(decodeBytes(format, bytes) as never)).toEqual(Array.from(v as never));
      const c = await drain(createFileSource(bytes, { format, sampleRateHz: 1000 }));
      expect(Array.from(c.frames[0]!.data)).toEqual(Array.from(v as never));
      expect(c.frames[0]!.startSample).toBe(0n);
    }
    expect(Array.from(encodeBytes('cs16', new Int16Array([258])))).toEqual([2, 1]); // little-endian
  });

  it('an omitted centre is unknown, not 0; options are required', () => {
    const s = createFileSource(new Uint8Array(4), { format: 'cu8', sampleRateHz: 1000 });
    expect(s.info.centerFrequencyHz).toBeNull();
    expect(s.info.centerFrequencyKnown).toBe(false);
    expect(createFileSource(new Uint8Array(4), { format: 'cu8', sampleRateHz: 1000, centerFrequencyHz: 7 }).info.centerFrequencyHz).toBe(7);
    expect(() => createFileSource(new Uint8Array(4))).toThrow(/RawFileOptions/);
    expect(() => createFileSource(new Uint8Array(4), { format: 'cs12' as never, sampleRateHz: 1 })).toThrow(/unsupported/);
    expect(() => createFileSource(new Uint8Array(4), { format: 'cu8', sampleRateHz: 0 })).toThrow(/sampleRateHz/);
  });

  it('truncated IQ pair fails before any frame; an empty file is invalid; allowTruncated counts what it drops', async () => {
    const c = collector();
    await expect(createFileSource(new Uint8Array(6), { format: 'cs16', sampleRateHz: 1 }).start(c)).rejects.toMatchObject({
      code: 'SourceFailed',
    });
    expect(c.frames.length).toBe(0);
    expect(await code(() => createFileSource(new Uint8Array(0), { format: 'cu8', sampleRateHz: 1 }).start(collector()))).toBe(
      'InvalidParameter',
    );
    const s = createFileSource(new Uint8Array([1, 2, 3, 4, 5, 6]), { format: 'cs16', sampleRateHz: 1, allowTruncated: true });
    expect((await drain(s)).samples()).toEqual([0x0201, 0x0403]);
    expect(s.stats.truncatedBytes).toBe(2n);
  });

  it('loop is a backward authoritative seek: the index restarts, no loss', async () => {
    const src = createFileSource(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), { format: 'cu8', sampleRateHz: 1, loop: true, frameSamples: 4 });
    const got: IqFrame[] = [];
    const sink: IqSink = {
      pressure: 'ok',
      whenReady: async () => {},
      fail: () => {},
      push(f) {
        got.push({ ...f, data: f.data.slice() as never });
        if (got.length === 3) void src.stop();
        return { accepted: f.count, droppedSamples: 0n };
      },
    };
    await src.start(sink);
    await src.completed;
    expect(got.map((f) => f.startSample)).toEqual([0n, 0n, 0n]);
    expect(got[1]!.events).toEqual([{ kind: 'seek', toSample: 0n, indexAuthoritative: true }]);
    expect(src.stats.samplesLost).toBe(0n);
  });

  it('seek, including past the end; retune and rate change are not offered', async () => {
    const s = createFileSource(
      encodeBytes(
        'cu8',
        Uint8Array.from({ length: 20 }, (_, i) => i),
      ),
      { format: 'cu8', sampleRateHz: 1, frameSamples: 3 },
    );
    await s.seek!(6n);
    const c = await drain(s);
    expect(c.frames[0]!.startSample).toBe(6n);
    expect(c.frames[0]!.events).toEqual([{ kind: 'seek', toSample: 6n, indexAuthoritative: true }]);
    expect(c.samples()).toEqual(Array.from({ length: 8 }, (_, i) => 12 + i));
    expect((s as { retune?: unknown }).retune).toBeUndefined();
    const t = createFileSource(new Uint8Array(8), { format: 'cu8', sampleRateHz: 1 });
    await t.seek!(99n);
    expect((await drain(t)).error?.code).toBe('InvalidParameter');
  });

  it('reads a file from disk and fails cleanly when it is missing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rftk-raw-disk-')).replaceAll('\\', '/');
    try {
      writeFileSync(`${dir}/a.cu8`, Uint8Array.from([10, 20, 30, 40]));
      const s = createFileSource(`${dir}/a.cu8`, { format: 'cu8', sampleRateHz: 1 });
      expect((await drain(s)).samples()).toEqual([10, 20, 30, 40]);
      await s.dispose();
      expect(await code(() => createFileSource(`${dir}/missing.cu8`, { format: 'cu8', sampleRateHz: 1 }).start(collector()))).toBe(
        'SourceFailed',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('sources into the pipeline', () => {
  const info: IqStreamInfo = { format: 'cf32', sampleRateHz: 8000, centerFrequencyHz: null };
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
  const through = async (s: ReturnType<typeof createSyntheticSource>) => {
    const c = await drain(s);
    const p = new Pipeline(spec, info, { backend: 'ts', captureDecimated: true });
    const spectra = c.frames.flatMap((f) => p.push(f));
    return { p, spectra };
  };

  it('a removed gap is a counted known loss and one reset; a zero-filled gap is data, not loss', async () => {
    const lost = await through(
      createSyntheticSource(tone({ totalSamples: 20n, injectGaps: [{ atSample: 10n, lostSamples: 5n, fill: 'remove' }] }), {
        frameSamples: 5,
      }),
    );
    const m = lost.p.manifest().counters;
    expect([m.discontinuities, m.lostSamplesKnown, m.unknownLossEvents]).toEqual([1n, 5n, 0n]);
    expect(lost.p.segments.map((s) => s.reason)).toEqual(['start', 'known-loss']);

    const zero = await through(
      createSyntheticSource(tone({ totalSamples: 20n, injectGaps: [{ atSample: 8n, lostSamples: 4n, fill: 'zero' }] }), {
        frameSamples: 5,
      }),
    );
    const z = zero.p.manifest().counters;
    expect([z.discontinuities, z.lostSamplesKnown, z.unknownLossEvents]).toEqual([0n, 0n, 0n]);
    const d = Array.from(zero.p.decimated);
    expect(d.slice(16, 24).every((v) => v === 0)).toBe(true); // samples 8..11 are exactly zero and still in the stream
    expect(d.slice(0, 16).some((v) => v !== 0)).toBe(true);
    expect(zero.spectra.every((s) => s.contiguous)).toBe(true);
  });

  it('indices beyond 2^53 with short frames survive the pipeline exactly', async () => {
    const base = (1n << 62n) + 1n;
    const { p, spectra } = await through(
      createSyntheticSource(
        tone({ startSample: base, totalSamples: 12n, injectGaps: [{ atSample: base + 6n, lostSamples: 1n << 55n, fill: 'remove' }] }),
        { frameSamples: 3 },
      ),
    );
    expect(p.manifest().counters.lostSamplesKnown).toBe(1n << 55n);
    expect(p.manifest().counters.nextSample).toBe(base + 12n + (1n << 55n));
    expect(spectra.map((s) => s.firstSample)).toEqual([base, base + 6n + (1n << 55n)]);
  });

  it('end of stream with an incomplete FFT discards and counts, and nothing is invented', async () => {
    const { p, spectra } = await through(createSyntheticSource(tone({ totalSamples: 10n }), { frameSamples: 4 }));
    expect(spectra.length).toBe(2); // 10 samples, FFT 4: two whole windows
    expect(p.endReport).toEqual({ policy: 'discard', discardedFftFrames: 0, discardedWindowSamples: 2, discardedInputSamples: 2n });
  });
});
