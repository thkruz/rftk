// Receiver mutation round 2: run lifecycle races, cleanup of the source iterator, hardware and calibration context,
// decimated-grid discard accounting across two off-grid segments, and the engine-backed path through a stub factory.
// Expected values are derived by hand from API.md 2.4 and the receiver contract, never read off the implementation.

import type { BackendCapabilities, GraphSpec, IqFrame, IqStreamInfo, StreamEvent } from '@rftk/dsp-types';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type BackendEngine,
  compileReceiver,
  type ReceiverOutput,
  registerBackend,
  type Source,
  TS_CAPABILITIES,
  unregisterBackend,
} from '../src/index.js';

afterEach(() => unregisterBackend('native'));

const info: IqStreamInfo = { format: 'cf32', sampleRateHz: 1000, centerFrequencyHz: 100, label: 'lab' };
const mkGraph = (o: { dec?: number; size?: number; precision?: 'high' | 'standard' } = {}): GraphSpec => ({
  schema: 'rftk-dsp-graph/1',
  blocks: [
    { id: 'cv', kind: 'convert' },
    { id: 'chan', kind: 'fir', taps: [1], decimation: o.dec ?? 1, ...(o.precision ? { precision: o.precision } : {}) },
    { id: 'sp', kind: 'spectrum', size: o.size ?? 4, window: 'rect', averaging: { mode: 'none' }, detector: 'power-average' },
  ],
  edges: [
    { from: 'cv.out', to: 'chan.in' },
    { from: 'chan.out', to: 'sp.in' },
  ],
  outputs: ['sp'],
});
const graph = mkGraph();
type F = { start: bigint; n: number; ev?: StreamEvent[] };
const frame = (f: F): IqFrame => ({
  data: Float32Array.from({ length: 2 * f.n }, (_, i) => (i % 2 === 0 ? 1 : 0)),
  count: f.n,
  startSample: f.start,
  ...(f.ev ? { events: f.ev } : {}),
});
const source = (frames: F[], over: Partial<Source> = {}): Source => ({
  info,
  identity: { adapter: 'test' },
  frames: (signal) =>
    (async function* () {
      for (const f of frames) {
        if (signal?.aborted) return;
        yield frame(f);
      }
    })(),
  ...over,
});
const gain = (hardware: Record<string, number>): StreamEvent => ({ kind: 'gain-change', hardware }) as StreamEvent;
const tick = (ms = 10) => new Promise<void>((r) => setTimeout(r, ms));
const codeOf = async (fn: () => unknown): Promise<string | null> => {
  try {
    await fn();
  } catch (e) {
    return (e as { code?: string }).code ?? `non-Dsp:${(e as Error).name}`;
  }
  return null;
};
/** A source whose iterator waits on a gate before delivering anything, ignoring the abort signal until released. */
const gated = (frames: F[]): { src: Source; release: () => void; cleaned: () => boolean } => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let cleaned = false;
  const src = source([], {
    frames: () =>
      (async function* () {
        try {
          await gate;
          for (const f of frames) yield frame(f);
        } finally {
          cleaned = true;
        }
      })(),
  });
  return { src, release, cleaned: () => cleaned };
};

describe('run lifecycle', () => {
  it('stop() while the source is still being awaited waits for it, and a source that then ends is not reported as completed', async () => {
    const g = gated([]);
    const h = compileReceiver(graph, info).start(g.src);
    const collecting = h.collect();
    await tick();
    const stopping = h.stop();
    const early = await Promise.race([stopping.then(() => 'settled'), tick(40).then(() => 'pending')]);
    expect(early).toBe('pending');
    g.release();
    const r = await stopping;
    expect(r.status).toBe('stopped');
    await collecting;
  });
  it('a frame that arrives after stop() was requested is dropped, not processed', async () => {
    const g = gated([{ start: 0n, n: 8 }]);
    const h = compileReceiver(graph, info).start(g.src);
    const collecting = h.collect();
    await tick();
    const stopping = h.stop();
    g.release();
    const r = await stopping;
    const { outputs } = await collecting;
    expect(outputs).toHaveLength(0);
    expect(r.counters.framesIn).toBe(0n);
    expect(r.counters.samplesIn).toBe(0n);
  });
  it('stop() while the consumer holds an output ends the run, closes the source and yields nothing more', async () => {
    const g = gated([{ start: 0n, n: 12 }]); // three spectra from one frame
    g.release();
    const h = compileReceiver(graph, info).start(g.src);
    const it = h[Symbol.asyncIterator]();
    const first = await it.next();
    expect(first.done).toBe(false);
    const r = await h.stop();
    expect(r.status).toBe('stopped');
    expect(g.cleaned()).toBe(true);
    expect((await it.next()).done).toBe(true);
    expect(r.counters.spectraEmitted).toBe(1n);
  });
  it('leaving the loop early closes the source iterator', async () => {
    const g = gated([{ start: 0n, n: 12 }]);
    g.release();
    const h = compileReceiver(graph, info).start(g.src);
    for await (const _ of h) break;
    expect(g.cleaned()).toBe(true);
    expect((await h.result).status).toBe('stopped');
  });
  it('a source iterator without a return() method is closed without error, at a yield and at the end', async () => {
    const bare = (): Source =>
      source([], {
        frames: () => ({
          [Symbol.asyncIterator]: () => {
            let k = 0;
            return {
              next: async () =>
                k++ === 0 ? { done: false as const, value: frame({ start: 0n, n: 8 }) } : { done: true as const, value: undefined },
            };
          },
        }),
      });
    const full = await compileReceiver(graph, info).run(bare());
    expect(full.result.status).toBe('completed');
    expect(full.outputs).toHaveLength(2);
    const h = compileReceiver(graph, info).start(bare());
    const it = h[Symbol.asyncIterator]();
    await it.next();
    expect(await codeOf(() => h.stop())).toBeNull();
    expect((await h.result).status).toBe('stopped');
  });
  it('a finished run is released once: stopping its handle again does not free a newer run', async () => {
    const rx = compileReceiver(graph, info);
    const h1 = rx.start(source([{ start: 0n, n: 4 }]));
    await h1.stop();
    expect(rx.state).toBe('stopped');
    const h2 = rx.start(source([{ start: 0n, n: 4 }]));
    expect(rx.state).toBe('running');
    await h1.stop();
    expect(rx.state).toBe('running');
    expect(await codeOf(() => rx.start(source([])))).toBe('ReconfigurationRequired');
    await h2.stop();
    expect(rx.state).toBe('stopped');
  });
  it("an 'end' event riding on a data frame leaves the output centre alone", async () => {
    const { outputs } = await compileReceiver(graph, info).run(
      source([
        { start: 0n, n: 4 },
        { start: 4n, n: 4, ev: [{ kind: 'end' }] },
      ]),
    );
    expect(outputs.map((o) => o.centerFrequencyHz)).toEqual([100, 100]);
  });
  // The finish-status rule: a stop or abort request relabels a run as 'stopped' or 'aborted' only when the run was neither
  // 'failed' (a source error, API.md 8.1) nor 'completed' (the source ended by itself). A request that arrives while the source
  // iterator is still unwinding must not rewrite the outcome that was already decided.
  it('a source error that surfaces after stop() was requested still reports failed', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const src = source([], {
      frames: () => ({
        [Symbol.asyncIterator]: () => ({
          next: async () => {
            await gate;
            throw new Error('device lost');
          },
        }),
      }),
    });
    const h = compileReceiver(graph, info).start(src);
    const collecting = h.collect().catch((e: unknown) => e);
    await tick();
    const stopping = h.stop();
    release();
    const r = await stopping;
    expect(r.status).toBe('failed');
    expect(r.error?.code).toBe('SourceFailed');
    expect(((await collecting) as { code?: string }).code).toBe('SourceFailed');
  });
  it('a source that ended by itself still reports completed when stop() arrives while its iterator is closing', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const src = source([], {
      frames: () => ({
        [Symbol.asyncIterator]: () => ({
          next: async () => ({ done: true, value: undefined }),
          return: async () => {
            await gate;
            return { done: true, value: undefined };
          },
        }),
      }),
    });
    const h = compileReceiver(graph, info).start(src);
    const collecting = h.collect();
    await tick();
    const stopping = h.stop();
    release();
    expect((await stopping).status).toBe('completed');
    expect((await collecting).result.status).toBe('completed');
  });
  it('a user abort that arrives while the source iterator is closing after a failure still reports failed', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const ctl = new AbortController();
    const src = source([], {
      frames: () => ({
        [Symbol.asyncIterator]: () => ({
          next: async () => {
            throw new Error('device lost');
          },
          return: async () => {
            await gate;
            return { done: true, value: undefined };
          },
        }),
      }),
    });
    const h = compileReceiver(graph, info).start(src, { signal: ctl.signal });
    const collecting = h.collect().catch((e: unknown) => e);
    await tick();
    ctl.abort();
    release();
    expect((await h.result).status).toBe('failed');
    await collecting;
  });
});

describe('source access and backend choice', () => {
  it('an explicitly chosen backend is used for the probe and for the run, whatever else is registered', async () => {
    registerBackend({
      id: 'native',
      available: true,
      capabilities: { ...TS_CAPABILITIES, id: 'native' },
      impl: {},
    });
    const rx = compileReceiver(graph, info, { backend: 'ts' });
    const { result } = await rx.run(source([{ start: 0n, n: 4 }]));
    expect(result.status).toBe('completed');
    expect(result.provenance.backend.id).toBe('ts');
  });
  it('a run stopped before it was iterated never opens the source', async () => {
    let opened = 0;
    const src = source([], {
      frames: () => {
        opened++;
        return (async function* () {})();
      },
    });
    const h = compileReceiver(graph, info).start(src);
    await h.stop();
    for await (const _ of h) throw new Error('no output expected');
    expect(opened).toBe(0);
  });
  it('an abort that arrives while a frame is processed stops the run before the next frame is fetched', async () => {
    const ctl = new AbortController();
    let fetched = 0;
    const src = source([], {
      frames: () =>
        (async function* () {
          fetched++;
          const f = frame({ start: 0n, n: 2 }); // no spectrum yet
          const data = f.data;
          yield Object.defineProperty({ ...f }, 'data', {
            get: () => {
              ctl.abort(); // the user cancels while this frame is being consumed
              return data;
            },
          });
          fetched++;
          yield frame({ start: 2n, n: 4 });
        })(),
    });
    const { result } = await compileReceiver(graph, info).start(src, { signal: ctl.signal }).collect();
    expect(result.status).toBe('aborted');
    expect(fetched).toBe(1);
    expect(result.counters.framesIn).toBe(1n);
  });
  it('stopping while the next frame is awaited closes the source iterator exactly once', async () => {
    let returns = 0;
    let wake!: () => void;
    const src = source([], {
      frames: (signal) => ({
        [Symbol.asyncIterator]: () => {
          let k = 0;
          return {
            next: async () => {
              if (k++ === 0) return { done: false as const, value: frame({ start: 0n, n: 4 }) };
              await new Promise<void>((r) => {
                wake = r;
                signal?.addEventListener('abort', () => r());
              });
              return { done: true as const, value: undefined };
            },
            return: async () => {
              returns++;
              wake?.();
              return { done: true as const, value: undefined };
            },
          };
        },
      }),
    });
    const h = compileReceiver(graph, info).start(src);
    const it = h[Symbol.asyncIterator]();
    expect((await it.next()).done).toBe(false);
    const pending = it.next(); // resumes the generator: it now waits for the source
    await tick();
    const r = await h.stop();
    expect((await pending).done).toBe(true);
    expect(r.status).toBe('stopped');
    expect(returns).toBe(1);
  });
});

describe('provenance and manifest inputs', () => {
  it("the run's stream info takes the source label when it has one and keeps the receiver's otherwise", async () => {
    const rxInfo: IqStreamInfo = { format: 'cf32', sampleRateHz: 1000, centerFrequencyHz: 100 };
    const a = await compileReceiver(graph, rxInfo).run(source([{ start: 0n, n: 4 }], { info: { ...rxInfo, label: 'from-source' } }));
    expect(a.result.manifest.source.label).toBe('from-source');
    const withLabel: IqStreamInfo = { ...rxInfo, label: 'from-receiver' };
    const b = await compileReceiver(graph, withLabel).run(source([{ start: 0n, n: 4 }], { info: rxInfo }));
    expect(b.result.manifest.source.label).toBe('from-receiver');
  });
  it('the input hash reaches the pipeline manifest, and is absent when the source has none', async () => {
    const a = await compileReceiver(graph, info).run(source([{ start: 0n, n: 4 }], { inputSha256: 'cd'.repeat(32) }));
    expect(a.result.manifest.source.inputSha256).toBe('cd'.repeat(32));
    const b = await compileReceiver(graph, info).run(source([{ start: 0n, n: 4 }]));
    expect('inputSha256' in b.result.manifest.source).toBe(false);
  });
  it('a high-precision FIR is recorded as such', async () => {
    const { result } = await compileReceiver(mkGraph({ precision: 'high' }), info).run(source([{ start: 0n, n: 4 }]));
    expect(result.provenance.precision.firFilter).toBe('high');
  });
});

describe('calibration context', () => {
  const cal = (hardware: Record<string, number>, expiresUtc?: string) =>
    ({
      state: 'calibrated',
      offsetDb: -3,
      provenance: {
        method: 'signal generator',
        referencePlane: 'antenna port',
        uncertaintyDb: 0.5,
        coverageFactor: 2,
        performedUtc: '2019-01-01T00:00:00Z',
        ...(expiresUtc ? { expiresUtc } : {}),
      },
      validity: { hardware, centerFrequencyHz: { min: 50, max: 150 } },
    }) as never;
  const withHardware = (hardware: Record<string, number>): Partial<Source> => ({ identity: { adapter: 'test', hardware } as never });

  it('gain changes merge into the hardware the calibration is judged against', async () => {
    const rx = compileReceiver(graph, info, { calibration: cal({ gainDb: 10, lnaDb: 3 }) });
    const { outputs } = await rx.run(
      source(
        [
          { start: 0n, n: 4 },
          { start: 4n, n: 4, ev: [gain({ lnaDb: 3 })] },
          { start: 8n, n: 4, ev: [gain({ gainDb: 10 })] },
        ],
        withHardware({ gainDb: 10 }),
      ),
    );
    const states = outputs.map((o: ReceiverOutput) =>
      o.calibration.state === 'out-of-validity' ? o.calibration.reason : o.calibration.state,
    );
    // before the lna setting is known the record does not apply; afterwards gain 10 and lna 3 both hold, also after a repeat of gain 10
    expect(states).toEqual(['gain-changed', 'applied', 'applied']);
    const applied = outputs[1] as ReceiverOutput & { dbm?: Float64Array };
    expect(applied.dbm).toBeDefined();
    expect(applied.dbm?.length).toBe(4);
    expect(applied.dbm?.[0]).toBeCloseTo((applied.values[0] as number) - 3, 12);
  });
  it('the default clock decides expiry', async () => {
    const rx = compileReceiver(graph, info, { calibration: cal({}, '2020-01-01T00:00:00Z') });
    const { outputs } = await rx.run(source([{ start: 0n, n: 4 }], withHardware({})));
    expect(outputs[0]?.calibration).toEqual({ state: 'out-of-validity', reason: 'expired' });
    const live = compileReceiver(graph, info, { calibration: cal({}, '2999-01-01T00:00:00Z') });
    const r = await live.run(source([{ start: 0n, n: 4 }], withHardware({})));
    expect(r.outputs[0]?.calibration.state).toBe('applied');
  });
});

describe('decimated-grid accounting over two off-grid segments', () => {
  // D = 2, one tap, 4-point FFT: a spectrum needs 4 outputs (8 inputs on the grid). The anchor stays at 0 across gain changes,
  // so a segment starting at an odd index has its first output one sample later.
  it('counts discards and tails from each segment on its own grid', async () => {
    const rx = compileReceiver(mkGraph({ dec: 2 }), info);
    const { outputs, result } = await rx.run(
      source([
        { start: 0n, n: 11 }, // outputs at 0,2,..,10 = 6: one spectrum (outputs 0..3), 2 pending
        { start: 21n, n: 7, ev: [gain({ gainDb: 1 })] }, // seg 1: first output 22; outputs 22,24,26 = 3, none emitted
        { start: 35n, n: 9, ev: [gain({ gainDb: 2 })] }, // seg 2: first output 36; outputs 36,38,40,42 = 4: one spectrum
      ]),
    );
    expect(outputs).toHaveLength(2);
    expect(result.discontinuities.map((d) => [d.segment, d.samplesDiscarded, d.framesDiscarded])).toEqual([
      [1, 2n, 1n],
      [2, 3n, 1n],
    ]);
    expect(result.counters).toMatchObject({
      framesIn: 3n,
      samplesIn: 27n,
      samplesOut: 8n,
      spectraEmitted: 2n,
      samplesDiscarded: 5n,
      framesDiscarded: 2n,
      windowsDiscarded: 2n,
      discontinuities: 2n,
      tailSamples: 0n,
      tailFrames: 0n,
    });
    expect(outputs[1]?.validity.afterDiscontinuity).toMatchObject({ segment: 2, firstValidOutputSample: 36n });
  });
  it('a run that ends inside an off-grid segment reports the outputs still pending there', async () => {
    const { result } = await compileReceiver(mkGraph({ dec: 2 }), info).run(
      source([
        { start: 0n, n: 11 },
        { start: 21n, n: 7, ev: [gain({ gainDb: 1 })] },
      ]),
    );
    // segment 1 holds 3 outputs (22, 24, 26) and no spectrum: tail 3, one frame
    expect(result.counters).toMatchObject({ tailSamples: 3n, tailFrames: 1n });
  });
});

describe('engine-backed receiver through a stub factory', () => {
  interface Stub {
    disposed: number;
    spectra: Array<{ segment: bigint; firstSample: bigint; lastSample: bigint; framesAveraged: number; dbfs: Float32Array }>;
  }
  const register = (over: Partial<BackendCapabilities> = {}, impl?: unknown): Stub => {
    const st: Stub = { disposed: 0, spectra: [] };
    const engine: BackendEngine = {
      push: () => undefined,
      drain: () => st.spectra.splice(0),
      decimated: () => new Float32Array(0),
      setCenterFrequencyHz: () => undefined,
      segments: () => [],
      counters: () => ({
        framesProcessed: 0n,
        samplesProcessed: 0n,
        firstSample: null,
        nextSample: null,
        discontinuities: 0n,
        lostSamplesKnown: 0n,
        unknownLossEvents: 0n,
        spectraEmitted: 0n,
      }),
      endReport: () => null,
      ncoPhaseCycles: 0,
      dispose: () => void st.disposed++,
    };
    registerBackend({
      id: 'native',
      available: true,
      capabilities: { ...TS_CAPABILITIES, id: 'native', ...over },
      impl: impl ?? { createPipeline: () => engine },
    });
    return st;
  };
  const spec = (segment: bigint, firstSample: bigint) => ({
    segment,
    firstSample,
    lastSample: firstSample + 3n,
    framesAveraged: 1,
    dbfs: new Float32Array(4),
  });

  it('compiles with the backend fft size rule and refuses a registered backend that has no engine factory', async () => {
    register({ fftSizes: 'any' });
    expect(() => compileReceiver(mkGraph({ size: 6 }), info, { backend: 'native' })).not.toThrow();
    unregisterBackend('native');
    register({}, {});
    expect(await codeOf(() => compileReceiver(graph, info, { backend: 'native' }))).toBe('BackendUnavailable');
  });
  it('records the engine fft version in the provenance and disposes the run pipeline when the run ends', async () => {
    const st = register({ fftBackend: 'rustfft', fftVersion: '6.2.0' });
    const rx = compileReceiver(graph, info, { backend: 'native' });
    expect(st.disposed).toBe(1); // the construction probe
    const { result } = await rx.run(source([{ start: 0n, n: 4 }]));
    expect(result.provenance.fft).toEqual({ implementation: 'rustfft', version: '6.2.0' });
    expect(st.disposed).toBe(2);
  });
  it('without a reported segment the decimated tail is counted from the input length, rounded up', async () => {
    register();
    const { result } = await compileReceiver(mkGraph({ dec: 2 }), info, { backend: 'native' }).run(source([{ start: 0n, n: 10 }]));
    expect(result.counters).toMatchObject({ tailSamples: 5n, tailFrames: 2n });
    const odd = await compileReceiver(mkGraph({ dec: 2 }), info, { backend: 'native' }).run(source([{ start: 0n, n: 11 }]));
    expect(odd.result.counters).toMatchObject({ tailSamples: 6n, tailFrames: 2n });
  });
  it('a spectrum from the wrong segment or from before the segment start is an internal error', async () => {
    const st = register();
    const rx = () => compileReceiver(graph, info, { backend: 'native' });
    st.spectra.push(spec(1n, 10n));
    const wrongSegment = await rx()
      .start(source([{ start: 10n, n: 4 }]))
      .collect()
      .catch((e: { code: string }) => e.code);
    expect(wrongSegment).toBe('InternalError');
    st.spectra.push(spec(0n, 5n));
    const tooEarly = await rx()
      .start(source([{ start: 10n, n: 4 }]))
      .collect()
      .catch((e: { code: string }) => e.code);
    expect(tooEarly).toBe('InternalError');
    st.spectra.push(spec(0n, 10n));
    const fine = await rx()
      .start(source([{ start: 10n, n: 4 }]))
      .collect();
    expect((fine as { outputs: unknown[] }).outputs).toHaveLength(1);
  });
});
