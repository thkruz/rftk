// Synthetic source: hand-derived tone, impairment, gap and validation behaviour.

import { DspError } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { createSyntheticSource, type SyntheticSpec } from '../src/index.js';
import { collector, drain } from './util.js';

const S = (over: Partial<SyntheticSpec> = {}): SyntheticSpec => ({
  sampleRateHz: 1000,
  seed: 7,
  totalSamples: 16n,
  components: [],
  ...over,
});
const run = async (spec: SyntheticSpec, fs = 4096) => drain(createSyntheticSource(spec, { frameSamples: fs }));
const data = async (spec: SyntheticSpec) => (await run(spec)).samples();
const err = (fn: () => unknown): { code: string; message: string } => {
  try {
    fn();
  } catch (e) {
    if (e instanceof DspError) return { code: e.code, message: e.message.replace(/^[A-Za-z]+: /, '') };
    throw e;
  }
  return { code: 'none', message: '' };
};
const near = (a: number[], b: number[], d = 5) => {
  expect(a.length).toBe(b.length);
  a.forEach((x, i) => {
    expect(x).toBeCloseTo(b[i] as number, d);
  });
};
const tone = (freqHz: number, amplitude = 1, phaseRad?: number) => ({
  type: 'tone' as const,
  freqHz,
  amplitude,
  ...(phaseRad === undefined ? {} : { phaseRad }),
});
const ref = (n: number, step: number, amp = 1, ph = 0) =>
  Array.from({ length: n }, (_, k) => [
    amp * Math.cos(2 * Math.PI * (ph + step * k)),
    amp * Math.sin(2 * Math.PI * (ph + step * k)),
  ]).flat();

describe('synthetic tones', () => {
  it('a tone at fs/8 turns pi/4 per sample, amplitude scales both axes', async () => {
    near(await data(S({ totalSamples: 9n, components: [tone(125, 2)] })), ref(9, 1 / 8, 2));
  });
  it('negative frequency turns the other way; zero frequency is constant', async () => {
    near(await data(S({ totalSamples: 5n, components: [tone(-250)] })), ref(5, -0.25));
    near(await data(S({ totalSamples: 3n, components: [tone(0, 3)] })), [3, 0, 3, 0, 3, 0]);
  });
  it('phaseRad is radians: pi/2 puts a constant tone on the Q axis; two tones add', async () => {
    near(await data(S({ totalSamples: 2n, components: [tone(0, 1, Math.PI / 2)] })), [0, 1, 0, 1]);
    near(await data(S({ totalSamples: 2n, components: [tone(0, 1, Math.PI)] })), [-1, 0, -1, 0]);
    near(await data(S({ totalSamples: 4n, components: [tone(250, 1), tone(250, 2, Math.PI)] })), ref(4, 0.25, -1));
  });
  it('phase is exact far beyond 2^53 (index 2^60 + 3 at fs/8 is phase 3/8)', async () => {
    const start = (1n << 60n) + 3n;
    near(await data(S({ totalSamples: 1n, startSample: start, components: [tone(125)] })), [
      Math.cos(2 * Math.PI * 0.375),
      Math.sin(2 * Math.PI * 0.375),
    ]);
    const near64 = (1n << 64n) - 2n;
    near(await data(S({ totalSamples: 2n, startSample: near64, components: [tone(125)] })), [
      Math.cos(2 * Math.PI * 0.75),
      Math.sin(2 * Math.PI * 0.75),
      Math.cos(2 * Math.PI * 0.875),
      Math.sin(2 * Math.PI * 0.875),
    ]);
  });
  it('tiny and non-dyadic steps keep the phase in [0,1): a tone at 0.1 fs after many samples', async () => {
    const s = await data(S({ totalSamples: 3n, startSample: 1_000_000_007n, components: [tone(100)] }));
    // 1000000007 * 0.1 = 100000000.7 -> fraction 0.7 up to the rounding of 0.1 in binary (error < 1e-8)
    const th = 2 * Math.PI * 0.7;
    expect(s[0]).toBeCloseTo(Math.cos(th), 4);
    expect(s[1]).toBeCloseTo(Math.sin(th), 4);
  });
  it('negative-fraction steps wrap into [0,1): phase of -0.25 turns at n=1 is 0.75', async () => {
    near(await data(S({ totalSamples: 2n, components: [tone(-250)] })), [1, 0, 0, -1]);
  });
});

describe('synthetic noise', () => {
  const noise = (sigma: number, over: Partial<SyntheticSpec> = {}) =>
    S({ totalSamples: 20000n, components: [{ type: 'noise', sigma }], ...over });
  it('is zero-mean, unit-variance scaled by sigma, per axis and uncorrelated', async () => {
    const d = await data(noise(1));
    let mi = 0,
      mq = 0,
      vi = 0,
      vq = 0,
      c = 0;
    const n = d.length / 2;
    for (let k = 0; k < n; k++) {
      mi += d[2 * k]!;
      mq += d[2 * k + 1]!;
    }
    mi /= n;
    mq /= n;
    for (let k = 0; k < n; k++) {
      const a = d[2 * k]! - mi,
        b = d[2 * k + 1]! - mq;
      vi += a * a;
      vq += b * b;
      c += a * b;
    }
    vi /= n;
    vq /= n;
    c /= n;
    expect(Math.abs(mi)).toBeLessThan(0.03);
    expect(Math.abs(mq)).toBeLessThan(0.03);
    expect(vi).toBeGreaterThan(0.95);
    expect(vi).toBeLessThan(1.05);
    expect(vq).toBeGreaterThan(0.95);
    expect(vq).toBeLessThan(1.05);
    expect(Math.abs(c)).toBeLessThan(0.03);
  });
  it('sigma scales the same sequence linearly; two noises add in quadrature (3 and 4 make 5)', async () => {
    const one = await data(noise(1, { totalSamples: 64n }));
    const two = await data(noise(2, { totalSamples: 64n }));
    near(
      two,
      one.map((x) => 2 * x),
      5,
    );
    const five = await data(
      S({
        totalSamples: 64n,
        components: [
          { type: 'noise', sigma: 3 },
          { type: 'noise', sigma: 4 },
        ],
      }),
    );
    near(
      five,
      one.map((x) => 5 * x),
      4,
    );
    expect((await data(noise(0, { totalSamples: 4n }))).every((x) => x === 0)).toBe(true);
  });
  it('the seed changes the sequence, the same seed repeats it, and it adds to a tone without disturbing it', async () => {
    const a = await data(noise(1, { totalSamples: 32n, seed: 1 }));
    const b = await data(noise(1, { totalSamples: 32n, seed: 2 }));
    const a2 = await data(noise(1, { totalSamples: 32n, seed: 1 }));
    expect(a2).toEqual(a);
    expect(b).not.toEqual(a);
    const t = await data(S({ totalSamples: 32n, seed: 1, components: [tone(125)] }));
    const tn = await data(S({ totalSamples: 32n, seed: 1, components: [tone(125), { type: 'noise', sigma: 1 }] }));
    near(
      tn.map((x, i) => x - (t[i] as number)),
      a,
      4,
    );
  });
  it('the noise at an index does not depend on where the stream was started or how it is framed', async () => {
    const all = await data(noise(1, { totalSamples: 40n }));
    const tail = await data(noise(1, { totalSamples: 10n, startSample: 30n }));
    near(tail, all.slice(60), 6);
    const framed = (await run(noise(1, { totalSamples: 40n }), 7)).samples();
    near(framed, all, 6);
    // the high 32 bits of the index feed the generator too
    const hi = await data(noise(1, { totalSamples: 4n, startSample: 1n << 32n }));
    const lo = await data(noise(1, { totalSamples: 4n }));
    expect(hi).not.toEqual(lo);
    const hi2 = await data(noise(1, { totalSamples: 4n, startSample: 2n << 32n }));
    expect(hi2).not.toEqual(hi);
  });
  it('sign of the noise is consistent between samples of different index', async () => {
    const d = await data(noise(1, { totalSamples: 200n }));
    const iPos = d.filter((_, i) => i % 2 === 0).filter((x) => x > 0).length;
    expect(iPos).toBeGreaterThan(70);
    expect(iPos).toBeLessThan(130);
    const first = d.slice(0, 2);
    const second = d.slice(2, 4);
    expect(first).not.toEqual(second);
  });
});

describe('synthetic impairments', () => {
  it('dc-offset adds i and q after the tone', async () => {
    near(
      await data(S({ totalSamples: 2n, components: [tone(0, 1), { type: 'impairment', kind: 'dc-offset', i: 0.25, q: -0.5 }] })),
      [1.25, -0.5, 1.25, -0.5],
    );
  });
  it('clip limits both axes to +-level, in component order', async () => {
    near(
      await data(S({ totalSamples: 2n, components: [tone(0, 3, Math.PI / 4), { type: 'impairment', kind: 'clip', level: 1 }] })),
      [1, 1, 1, 1],
    );
    near(await data(S({ totalSamples: 1n, components: [tone(0, 3, Math.PI), { type: 'impairment', kind: 'clip', level: 1 }] })), [-1, 0]);
    near(await data(S({ totalSamples: 1n, components: [{ type: 'impairment', kind: 'clip', level: 1 }, tone(0, 3)] })), [1, 0]); // impairments act after every tone, whatever the listing order
    near(
      await data(S({ totalSamples: 1n, components: [tone(0, 0.25, Math.PI / 2), { type: 'impairment', kind: 'clip', level: 1 }] })),
      [0, 0.25],
    );
    near(
      await data(S({ totalSamples: 1n, components: [tone(0, 3, -Math.PI / 2), { type: 'impairment', kind: 'clip', level: 1 }] })),
      [0, -1],
    );
  });
  it('cfo rotates by hz/fs turns per sample from the stream index (a DC tone with cfo = a tone at that frequency)', async () => {
    near(await data(S({ totalSamples: 9n, components: [tone(0, 1), { type: 'impairment', kind: 'cfo', hz: 125 }] })), ref(9, 1 / 8));
    near(
      await data(S({ totalSamples: 9n, components: [tone(0, 2, 0.5), { type: 'impairment', kind: 'cfo', hz: -250 }] })),
      ref(9, -0.25, 2, 0.5 / (2 * Math.PI)),
    );
    near(
      await data(S({ totalSamples: 3n, startSample: 5n, components: [tone(0, 1), { type: 'impairment', kind: 'cfo', hz: 125 }] })),
      ref(8, 1 / 8).slice(10),
    );
  });
  it('cfo uses the sample rate: hz/fs, not hz*fs', async () => {
    near(
      await data(S({ sampleRateHz: 2000, totalSamples: 5n, components: [tone(0, 1), { type: 'impairment', kind: 'cfo', hz: 250 }] })),
      ref(5, 1 / 8),
    );
  });
  it('unknown impairment and component kinds are refused with their names', () => {
    expect(err(() => createSyntheticSource(S({ components: [{ type: 'impairment', kind: 'iq-imbalance' } as never] })))).toEqual({
      code: 'UnsupportedOperation',
      message: "impairment 'iq-imbalance' is not implemented",
    });
    expect(err(() => createSyntheticSource(S({ components: [{ type: 'burst' } as never] })))).toEqual({
      code: 'UnsupportedOperation',
      message: "component type 'burst' is not implemented (tone, noise, impairment dc-offset|clip|cfo only)",
    });
  });
});

describe('synthetic validation', () => {
  it('spec checks with exact messages', () => {
    expect(err(() => createSyntheticSource(S({ format: 'cx' as never })))).toEqual({
      code: 'UnsupportedFormat',
      message: 'unsupported format cx',
    });
    expect(err(() => createSyntheticSource(S({ seed: 1.5 })))).toEqual({
      code: 'InvalidParameter',
      message: 'seed is mandatory and must be an integer',
    });
    expect(err(() => createSyntheticSource(S({ seed: undefined as never })))).toEqual({
      code: 'InvalidParameter',
      message: 'seed is mandatory and must be an integer',
    });
    expect(err(() => createSyntheticSource(S({ seed: '3' as never })))).toEqual({
      code: 'InvalidParameter',
      message: 'seed is mandatory and must be an integer',
    });
    expect(err(() => createSyntheticSource(S({ seed: 0 }))).code).toBe('none');
    expect(err(() => createSyntheticSource(S({ seed: -3 }))).code).toBe('none');
    for (const st of [-1n, 1n << 64n])
      expect(err(() => createSyntheticSource(S({ startSample: st })))).toEqual({
        code: 'InvalidParameter',
        message: 'startSample outside the u64 range',
      });
    expect(err(() => createSyntheticSource(S({ startSample: (1n << 64n) - 1n }))).code).toBe('none');
    expect(err(() => createSyntheticSource(S({ startSample: 0n }))).code).toBe('none');
    for (const t of [0n, -1n, BigInt(Number.MAX_SAFE_INTEGER) + 1n])
      expect(err(() => createSyntheticSource(S({ totalSamples: t })))).toEqual({
        code: 'InvalidParameter',
        message: 'totalSamples must be 1 to 2^53-1',
      });
    expect(err(() => createSyntheticSource(S({ totalSamples: 1n }))).code).toBe('none');
    expect(err(() => createSyntheticSource(S({ totalSamples: BigInt(Number.MAX_SAFE_INTEGER) }))).code).toBe('none');
    expect(err(() => createSyntheticSource({ sampleRateHz: 1000, seed: 1, components: [] })).code).toBe('none');
  });
  it('tone and noise parameters', () => {
    for (const bad of [
      { freqHz: Number.NaN, amplitude: 1 },
      { freqHz: 1, amplitude: Infinity },
      { freqHz: Infinity, amplitude: 1 },
      { freqHz: 1, amplitude: Number.NaN },
    ])
      expect(err(() => createSyntheticSource(S({ components: [{ type: 'tone', ...bad }] })))).toEqual({
        code: 'InvalidParameter',
        message: 'tone needs finite freqHz and amplitude',
      });
    for (const sg of [-1, Number.NaN, Infinity])
      expect(err(() => createSyntheticSource(S({ components: [{ type: 'noise', sigma: sg }] })))).toEqual({
        code: 'InvalidParameter',
        message: 'noise sigma must be finite and >= 0',
      });
    expect(err(() => createSyntheticSource(S({ components: [{ type: 'noise', sigma: 0 }] }))).code).toBe('none');
  });
  it('gap rules', () => {
    const g = (atSample: bigint, lostSamples: bigint, fill: 'remove' | 'zero' = 'remove') => ({ atSample, lostSamples, fill });
    const mk =
      (gaps: ReturnType<typeof g>[], over: Partial<SyntheticSpec> = {}) =>
      () =>
        createSyntheticSource(S({ injectGaps: gaps, ...over }));
    const e1 = { code: 'InvalidParameter', message: 'gap needs lostSamples >= 1 and atSample >= startSample' };
    expect(err(mk([g(5n, 0n)]))).toEqual(e1);
    expect(err(mk([g(4n, 1n)], { startSample: 5n }))).toEqual(e1);
    expect(err(mk([g(5n, 1n)], { startSample: 5n })).code).toBe('none');
    expect(err(mk([g(5n, 1n, 'x' as never)]))).toEqual({ code: 'InvalidParameter', message: "gap fill must be 'remove' or 'zero'" });
    const ov = { code: 'InvalidParameter', message: 'gaps overlap or touch' };
    expect(err(mk([g(2n, 3n, 'zero'), g(4n, 1n, 'zero')]))).toEqual(ov);
    expect(err(mk([g(2n, 3n, 'zero'), g(5n, 1n, 'zero')])).code).toBe('none'); // zero fills may touch
    expect(err(mk([g(2n, 3n, 'remove'), g(5n, 1n, 'zero')]))).toEqual(ov); // a removal must not touch
    expect(err(mk([g(2n, 3n, 'zero'), g(5n, 1n, 'remove')]))).toEqual(ov);
    expect(err(mk([g(2n, 3n, 'remove'), g(6n, 1n, 'zero')])).code).toBe('none');
    expect(err(mk([g(2n, 3n, 'remove'), g(6n, 1n, 'remove')])).code).toBe('none');
    // given out of order they are sorted first
    expect(err(mk([g(9n, 1n, 'remove'), g(2n, 3n, 'remove')])).code).toBe('none');
    expect(err(mk([g(5n, 1n, 'remove'), g(2n, 3n, 'zero')]))).toEqual(ov);
  });
  it('a removed gap must lie inside the delivered samples and not at a run start', async () => {
    const m = 'a removed gap must fall inside the delivered samples and not at a run start';
    const start = (spec: SyntheticSpec) => createSyntheticSource(spec).start(collector());
    await expect(start(S({ totalSamples: 10n, injectGaps: [{ atSample: 0n, lostSamples: 2n, fill: 'remove' }] }))).rejects.toMatchObject({
      code: 'InvalidParameter',
      message: expect.stringContaining(m),
    });
    await expect(start(S({ totalSamples: 10n, injectGaps: [{ atSample: 10n, lostSamples: 2n, fill: 'remove' }] }))).rejects.toMatchObject({
      code: 'InvalidParameter',
    });
    await expect(start(S({ totalSamples: 10n, injectGaps: [{ atSample: 11n, lostSamples: 2n, fill: 'remove' }] }))).rejects.toMatchObject({
      code: 'InvalidParameter',
    });
    const ok1 = await run(S({ totalSamples: 10n, injectGaps: [{ atSample: 1n, lostSamples: 2n, fill: 'remove' }] }));
    expect(ok1.error).toBeNull();
    const ok2 = await run(S({ totalSamples: 10n, injectGaps: [{ atSample: 9n, lostSamples: 2n, fill: 'remove' }] }));
    expect(ok2.error).toBeNull();
    // a removed gap right after another run (second gap one sample into the second run) is fine
    const ok3 = await run(
      S({
        totalSamples: 10n,
        injectGaps: [
          { atSample: 3n, lostSamples: 2n, fill: 'remove' },
          { atSample: 6n, lostSamples: 1n, fill: 'remove' },
        ],
      }),
    );
    expect(ok3.error).toBeNull();
    await expect(
      start(
        S({
          totalSamples: 10n,
          injectGaps: [
            { atSample: 3n, lostSamples: 2n, fill: 'remove' },
            { atSample: 6n, lostSamples: 1n, fill: 'zero' },
            { atSample: 8n, lostSamples: 1n, fill: 'remove' },
            { atSample: 20n, lostSamples: 1n, fill: 'remove' },
          ],
        }),
      ),
    ).rejects.toMatchObject({ code: 'InvalidParameter' });
  });
  it('retune: finite numbers only; relabels from the next frame and reports the current centre', async () => {
    const s = createSyntheticSource(S({ centerFrequencyHz: 100, totalSamples: 8n }), { frameSamples: 4 });
    for (const v of [Number.NaN, Infinity, '1' as never]) {
      await expect(s.retune(v)).rejects.toMatchObject({
        code: 'InvalidParameter',
        message: expect.stringContaining('retune needs a finite frequency'),
      });
    }
    expect(s.currentCentre).toBe(100);
    await s.retune(0);
    expect(s.currentCentre).toBe(0);
    await s.retune(250);
    expect(s.currentCentre).toBe(250);
    const c = await drain(s);
    expect(c.frames[0]?.events).toEqual([
      { kind: 'retune', centerFrequencyHz: 0 },
      { kind: 'retune', centerFrequencyHz: 250 },
    ]);
    const un = createSyntheticSource(S());
    expect(un.currentCentre).toBeNull();
  });
});

describe('synthetic gaps and info', () => {
  it('a removed gap skips the indices, reports a known loss, and the samples after it continue the tone at their own index', async () => {
    const c = await run(S({ totalSamples: 6n, components: [tone(125)], injectGaps: [{ atSample: 4n, lostSamples: 3n, fill: 'remove' }] }));
    const d = c.frames.filter((f) => f.count > 0);
    expect(d.map((f) => [f.startSample, f.count])).toEqual([
      [0n, 4],
      [7n, 2],
    ]);
    expect(d[1]?.events).toEqual([{ kind: 'loss', count: 'known', lostSamples: 3n, cause: 'file-gap' }]);
    near(Array.from(d[1]!.data), ref(9, 1 / 8).slice(14));
    expect(c.frames.at(-1)?.startSample).toBe(9n);
  });
  it('a zero-fill gap writes zeros and no event', async () => {
    const c = await run(S({ totalSamples: 6n, components: [tone(0, 1)], injectGaps: [{ atSample: 2n, lostSamples: 2n, fill: 'zero' }] }));
    expect(c.samples()).toEqual([1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 1, 0]);
    expect(c.events()).toEqual(['end']);
    // zero fill is half open: index at+lost is live again, index at-1 live
    const e = await run(
      S({
        totalSamples: 3n,
        components: [tone(0, 1), { type: 'noise', sigma: 1 }],
        injectGaps: [{ atSample: 1n, lostSamples: 1n, fill: 'zero' }],
      }),
    );
    expect(e.samples().slice(2, 4)).toEqual([0, 0]);
    expect(e.samples()[0]).not.toBe(0);
    expect(e.samples()[4]).not.toBe(0);
  });
  it('info: finite flag, origin, centre and capabilities', () => {
    const a = createSyntheticSource(S({ centerFrequencyHz: 1e6, originNs: 123n })).info;
    expect(a).toEqual({
      format: 'cf32',
      sampleRateHz: 1000,
      centerFrequencyHz: 1e6,
      centerFrequencyKnown: true,
      originNs: 123n,
      calibration: { state: 'uncalibrated' },
      capabilities: { live: false, seekable: true, retunable: true, finite: true, exactLossCounts: true },
      provenance: { kind: 'synthetic' },
    });
    const b = createSyntheticSource({ sampleRateHz: 1000, seed: 1, components: [] }).info;
    expect(b.capabilities.finite).toBe(false);
    expect('originNs' in b).toBe(false);
    expect(b.centerFrequencyKnown).toBe(false);
    expect(b.centerFrequencyHz).toBeNull();
    expect(createSyntheticSource(S({ centerFrequencyHz: 0 })).info.centerFrequencyKnown).toBe(true);
    expect('originNs' in createSyntheticSource(S({ originNs: 0n })).info).toBe(true);
  });
  it('realtime option paces by the sample rate; format option encodes', async () => {
    const t0 = Date.now();
    await drain(
      createSyntheticSource(S({ sampleRateHz: 1000, totalSamples: 60n, components: [tone(0, 1)] }), { realtime: true, frameSamples: 20 }),
    );
    expect(Date.now() - t0).toBeGreaterThanOrEqual(30);
    const q = await data(S({ format: 'cs16', totalSamples: 2n, components: [tone(0, 0.5)] }));
    expect(q).toEqual([16384, 0, 16384, 0]);
    const u = await data(S({ format: 'cu8', totalSamples: 1n, components: [] }));
    expect(u).toEqual([128, 128]);
  });
});
