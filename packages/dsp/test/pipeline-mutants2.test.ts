// Pipeline mutation round 2. Expected numbers are derived by hand from API.md 2.4 (index arithmetic, warm-up, window fill)
// and from the Pipeline contract, never read off the implementation. A registered stub engine stands in for a native addon so
// the engine path can be observed without a build: it records what the host hands it and returns what the test scripts.
import { readFileSync } from 'node:fs';
import type { BackendCapabilities, BackendId, GraphSpec, IqFrame, IqStreamInfo, StreamEvent } from '@rftk/dsp-types';
import type { WasmPipelineConfig, WireCounters, WireSegment } from '@rftk/dsp-wasm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { distDir, readManifest } from '../../dsp-wasm/src/node.js';
import { type BackendEngine, loadWasmBackend, Pipeline, registerBackend, TS_CAPABILITIES, unregisterBackend } from '../src/index.js';

const live: Pipeline[] = [];
const mk = (...a: ConstructorParameters<typeof Pipeline>): Pipeline => {
  const p = new Pipeline(...a);
  live.push(p);
  return p;
};
afterEach(() => {
  for (const p of live.splice(0)) p.dispose();
  unregisterBackend('native');
});
beforeAll(async () => {
  for (const v of ['wasm', 'wasm-simd'] as const) {
    const a = readManifest().artifacts[v];
    await loadWasmBackend(v, { bytes: new Uint8Array(readFileSync(`${distDir}${a.file}`)), expectedSha256: a.sha256 }, { force: true });
  }
});

const graph = (o: { taps: number[]; dec: number; size: number; frames?: number }): GraphSpec => ({
  schema: 'rftk-dsp-graph/1',
  blocks: [
    { id: 'cv', kind: 'convert' },
    { id: 'mix', kind: 'nco-mix', freqHz: 0 },
    { id: 'lp', kind: 'fir', taps: o.taps, decimation: o.dec },
    {
      id: 'sp',
      kind: 'spectrum',
      size: o.size,
      window: 'rect',
      averaging: o.frames ? { mode: 'linear', frames: o.frames } : { mode: 'none' },
      detector: 'power-average',
    },
  ],
  edges: [
    { from: 'cv.out', to: 'mix.in' },
    { from: 'mix.out', to: 'lp.in' },
    { from: 'lp.out', to: 'sp.in' },
  ],
  outputs: ['sp'],
});
const info: IqStreamInfo = { format: 'cf32', sampleRateHz: 48000, centerFrequencyHz: 1000 };
const ones = (n: number, start: bigint, events?: StreamEvent[]): IqFrame => {
  const data = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) data[2 * i] = 1;
  return { data, count: n, startSample: start, ...(events ? { events } : {}) };
};
const unknownLoss: StreamEvent = { kind: 'loss', count: 'unknown', cause: 'usb-drop' };
const gain: StreamEvent = { kind: 'gain-change', hardware: { gainDb: 10 } };
const endEv: StreamEvent = { kind: 'end' };
const codeOf = (fn: () => unknown): string | null => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code ?? `non-Dsp:${(e as Error).name}`;
  }
  return null;
};

// One sample per output, four-point rect FFT: spectrum k covers input samples 4k..4k+3 and is never in warm-up (1 tap).
const ID = graph({ taps: [1], dec: 1, size: 4 });

describe.each(['ts', 'wasm', 'wasm-simd'] as const)('pipeline accounting, round 2, on %s', (backend) => {
  const p0 = (g = ID) => mk(g, info, { backend: backend as BackendId });

  it('a spectrum whose first output is the first valid output is not warm-up, and the first such spectrum is recorded', () => {
    const p = p0();
    // 1 tap: firstValidOutputSample = firstOutputSample = 0, so the spectrum starting at sample 0 is valid, as is the one at 4
    const out = p.push(ones(8, 0n));
    expect(out.map((s) => [s.firstSample, s.lastSample, s.warmup])).toEqual([
      [0n, 3n, false],
      [4n, 7n, false],
    ]);
    expect(p.segments[0]?.firstValidOutputSample).toBe(0n);
    expect(p.segments[0]?.firstValidSpectrumSample).toBe(0n); // the first valid one, not the latest
  });
  it('the first frame is not a discontinuity even when it carries an event', () => {
    const p = p0();
    const out = p.push(ones(4, 0n, [gain]));
    expect(out).toHaveLength(1);
    expect(out[0]?.contiguous).toBe(true);
    expect(p.segments).toHaveLength(1);
    expect(p.segments[0]?.reason).toBe('start');
  });
  it('several events in one frame resolve to the strongest reason, in either order', () => {
    for (const evs of [
      [gain, unknownLoss],
      [unknownLoss, gain],
    ]) {
      const p = p0();
      p.push(ones(4, 0n));
      p.push(ones(4, 4n, evs));
      expect(p.segments[1]?.reason).toBe('unknown-loss');
    }
  });
  it("an 'end' event riding on a data frame opens no segment and does not end the stream", () => {
    const p = p0();
    p.push(ones(4, 0n));
    const out = p.push(ones(4, 4n, [endEv]));
    expect(out).toHaveLength(1);
    expect(out[0]?.contiguous).toBe(true);
    expect(p.segments).toHaveLength(1);
    expect(p.manifest().counters.discontinuities).toBe(0n);
    expect(p.manifest().counters.samplesProcessed).toBe(8n);
  });
  it('a frame with one non-end event and data is processed, not taken for the end of the stream', () => {
    const p = p0();
    p.push(ones(4, 0n));
    expect(p.push(ones(4, 4n, [gain]))).toHaveLength(1);
    expect(p.manifest().counters.samplesProcessed).toBe(8n);
    expect(p.endReport).toBeNull();
  });
  it('an end-only frame is accepted, empty frames without exactly one end event are refused', () => {
    const empty = (events?: StreamEvent[], count = 0): IqFrame => ({
      data: new Float32Array(0),
      count,
      startSample: 4n,
      ...(events ? { events } : {}),
    });
    const p = p0();
    p.push(ones(4, 0n));
    expect(codeOf(() => p.push(empty()))).toBe('MalformedFrame');
    expect(codeOf(() => p.push(empty([gain])))).toBe('MalformedFrame');
    expect(codeOf(() => p.push(empty([endEv, endEv])))).toBe('MalformedFrame');
    expect(codeOf(() => p.push(empty([endEv], 3)))).toBe('MalformedFrame');
    expect(codeOf(() => p.push({ ...empty([endEv]), data: undefined as never }))).toBe('MalformedFrame');
    expect(p.endReport).toBeNull();
    expect(codeOf(() => p.push(empty([endEv])))).toBeNull();
    expect(p.endReport).toMatchObject({ policy: 'discard' });
  });
  it('a null frame reports the missing frame, not a second error from the cleanup', () => {
    const p = p0();
    expect(() => p.push(null as never)).toThrow(/events/);
  });
  it('an open average counts as one discarded spectrum when only whole FFT frames are pending', () => {
    // 2-frame average over 4-point FFTs: after 4 samples one FFT frame is pending and the window is empty
    const p = p0(graph({ taps: [1], dec: 1, size: 4, frames: 2 }));
    p.push(ones(4, 0n));
    p.push(ones(4, 100n, [unknownLoss]));
    expect(p.segments[1]?.discarded).toEqual({ spectra: 1, fftFrames: 1, windowSamples: 0, inputSamples: 4n });
  });
});

describe('Pipeline on the TS path', () => {
  it('decimated is empty unless the capture option is set', () => {
    const p = mk(ID, info, { backend: 'ts' });
    p.push(ones(8, 0n));
    expect(p.decimated.length).toBe(0);
    const q = mk(ID, info, { backend: 'ts', captureDecimated: true });
    q.push(ones(8, 0n));
    expect(Array.from(q.decimated)).toEqual([1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0]);
  });
});

// ---- a stub engine behind a registered backend ----
interface Stub {
  cfgs: WasmPipelineConfig[];
  pushes: Array<{ wire: Uint8Array; start: bigint; events: readonly StreamEvent[] | undefined }>;
  disposed: number;
  centres: Array<number | null>;
  discontinuities: bigint;
  segs: WireSegment[];
  spectra: Array<ReturnType<BackendEngine['drain']>[number]>;
}
const caps = (over: Partial<BackendCapabilities> = {}): BackendCapabilities => ({ ...TS_CAPABILITIES, id: 'native', ...over });
const register = (over: Partial<BackendCapabilities> = {}, impl?: unknown): Stub => {
  const st: Stub = { cfgs: [], pushes: [], disposed: 0, centres: [], discontinuities: 0n, segs: [], spectra: [] };
  const engine: BackendEngine = {
    push: (wire, start, events) => {
      st.pushes.push({ wire, start, events });
      if (events?.some((e) => e.kind !== 'end')) st.discontinuities++;
    },
    drain: () => st.spectra.splice(0),
    decimated: () => new Float32Array(0),
    setCenterFrequencyHz: (hz) => void st.centres.push(hz),
    segments: () => st.segs,
    counters: (): WireCounters => ({
      framesProcessed: 0n,
      samplesProcessed: 0n,
      firstSample: null,
      nextSample: null,
      discontinuities: st.discontinuities,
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
    capabilities: caps(over),
    impl: impl ?? {
      createPipeline: (cfg: WasmPipelineConfig) => {
        st.cfgs.push(cfg);
        return engine;
      },
    },
  });
  return st;
};
const wireSeg = (segment: number, eventKinds: string[]): WireSegment => ({
  segment,
  reason: segment === 0 ? 'start' : 'unknown-loss',
  startSample: BigInt(segment * 10),
  ncoAnchor: 'phase0',
  centerFrequencyHz: null,
  firstOutputSample: 0n,
  firstValidOutputSample: 0n,
  firstValidSpectrumSample: null,
  discarded: { spectra: 0, fftFrames: 0, windowSamples: 0, inputSamples: 0n },
  eventKinds,
});

describe('Pipeline on a registered engine factory', () => {
  const nat = (g = ID) => mk(g, info, { backend: 'native' });

  it('hands the engine the compiled plan and the stream centre, and nothing else runs in TS', () => {
    const st = register();
    const p = mk(graph({ taps: [0.25, 0.5, 0.25], dec: 2, size: 8, frames: 3 }), info, { backend: 'native', captureDecimated: true });
    expect(st.cfgs).toHaveLength(1);
    expect(st.cfgs[0]).toMatchObject({
      format: 'cf32',
      sampleRateHz: 48000,
      mixHz: 0,
      taps: [0.25, 0.5, 0.25],
      decimation: 2,
      fftSize: 8,
      window: 'rect',
      averages: 3,
      blockSamples: 4096,
      captureDecimated: true,
      maxFrameBytes: 32 * 1024 * 1024,
    });
    expect(st.centres).toEqual([1000]);
    p.push(ones(4, 0n));
    expect(st.pushes).toHaveLength(1);
    expect(p.decimated.length).toBe(0); // the engine's answer, not a TS capture
  });
  it('a registered backend with no usable engine factory is unavailable, with the reason', () => {
    for (const impl of [{}, { createPipeline: 7 }]) {
      unregisterBackend('native');
      register({}, impl);
      const e = (() => {
        try {
          nat();
        } catch (x) {
          return x as { code: string; message: string };
        }
        return null;
      })();
      expect(e?.code).toBe('BackendUnavailable');
      expect(e?.message).toContain("backend 'native' is registered without an engine factory");
    }
    unregisterBackend('native');
    registerBackend({ id: 'native', available: true, capabilities: caps() });
    expect(codeOf(() => nat())).toBe('BackendUnavailable');
  });
  it('sends the raw sample bytes of a data frame and an empty wire for an end-only frame', () => {
    const st = register();
    const p = nat();
    p.push(ones(2, 5n, [gain]));
    p.push({ data: new Float32Array(0), count: 0, startSample: 7n, events: [endEv] });
    expect(st.pushes[0]?.wire.byteLength).toBe(16); // 2 samples * 2 floats * 4 bytes
    expect(st.pushes[0]?.start).toBe(5n);
    expect(st.pushes[0]?.events).toEqual([gain]);
    expect(st.pushes[1]?.wire.byteLength).toBe(0);
  });
  it('validates frames before the engine sees them, except an end-only frame', () => {
    const st = register();
    const p = nat();
    const bad: IqFrame = { data: new Float32Array(3), count: 1, startSample: 0n };
    expect(codeOf(() => p.push(bad))).toBe('MalformedFrame');
    expect(codeOf(() => p.push({ ...ones(2, 0n, [gain]), count: 5 }))).toBe('MalformedFrame');
    expect(codeOf(() => p.push({ data: new Float32Array(0), count: 0, startSample: 0n }))).toBe('MalformedFrame');
    expect(codeOf(() => p.push({ data: new Float32Array(0), count: 0, startSample: 0n, events: [gain] }))).toBe('MalformedFrame');
    expect(st.pushes).toHaveLength(0);
    expect(codeOf(() => p.push({ data: new Float32Array(0), count: 0, startSample: 0n, events: [endEv] }))).toBeNull();
    expect(st.pushes).toHaveLength(1);
    // one end event with data is an ordinary frame
    expect(codeOf(() => p.push(ones(2, 0n, [endEv])))).toBeNull();
    expect(st.pushes[1]?.wire.byteLength).toBe(16);
    // a single non-end event with data is an ordinary frame too
    expect(codeOf(() => p.push(ones(2, 2n, [gain])))).toBeNull();
    expect(st.pushes[2]?.wire.byteLength).toBe(16);
  });
  it('refuses frames after dispose without reaching the engine', () => {
    const st = register();
    const p = nat();
    p.dispose();
    expect(codeOf(() => p.push(ones(2, 0n)))).toBe('Disposed');
    expect(st.pushes).toHaveLength(0);
  });
  it('disposes the engine exactly once however often dispose() is called', () => {
    const st = register();
    const p = nat();
    p.dispose();
    p.dispose();
    expect(st.disposed).toBe(1);
  });
  it('spectra take warm-up and centre from the engine, defaulting to steady state and unknown', () => {
    const st = register();
    const p = nat();
    const mkS = (over: object) => ({ segment: 0n, firstSample: 0n, lastSample: 3n, framesAveraged: 1, dbfs: new Float32Array(4), ...over });
    st.spectra.push(mkS({}), mkS({ warmup: true, centerFrequencyHz: 123 }));
    const out = p.push(ones(4, 0n));
    expect(out.map((s) => [s.warmup, s.centerFrequencyHz])).toEqual([
      [false, null],
      [true, 123],
    ]);
  });
  it('marks spectra contiguous unless the engine counted a new discontinuity in that push', () => {
    const st = register();
    const p = nat();
    const s = { segment: 0n, firstSample: 0n, lastSample: 3n, framesAveraged: 1, dbfs: new Float32Array(4) };
    st.spectra.push(s);
    expect(p.push(ones(4, 0n))[0]?.contiguous).toBe(true);
    st.spectra.push(s);
    expect(p.push(ones(4, 4n))[0]?.contiguous).toBe(true); // no new discontinuity
    st.spectra.push(s);
    expect(p.push(ones(4, 8n, [gain]))[0]?.contiguous).toBe(false);
    st.spectra.push(s);
    expect(p.push(ones(4, 12n))[0]?.contiguous).toBe(true); // the counter did not move again
  });
  it('attaches each boundary push its events to the segment it opened, and none to segments without event kinds', () => {
    const st = register();
    const p = nat();
    st.discontinuities = 0n;
    p.push(ones(2, 0n));
    p.push(ones(2, 2n, [gain])); // boundary 1 -> segment 1
    p.push(ones(2, 4n, [unknownLoss])); // boundary 2 -> segment 2
    st.segs = [wireSeg(0, ['gain']), wireSeg(1, []), wireSeg(2, ['loss'])];
    // segment 0 has event kinds but no boundary precedes it; segment 1 reports none; segment 2 got boundary 2's events
    expect(p.segments.map((s) => s.events)).toEqual([[], [], [unknownLoss]]);
    st.segs = [wireSeg(0, []), wireSeg(1, ['gain']), wireSeg(2, [])];
    expect(p.segments.map((s) => s.events)).toEqual([[], [gain], []]);
  });
  it('the manifest names the engine fft version when the backend has one, and omits it otherwise', () => {
    register({ fftBackend: 'rustfft', fftVersion: '6.2.0' });
    expect(nat().manifest().backend).toMatchObject({ id: 'native', fftBackend: 'rustfft', fftVersion: '6.2.0' });
    unregisterBackend('native');
    register({ fftBackend: 'rustfft' });
    expect('fftVersion' in nat().manifest().backend).toBe(false);
  });
});
