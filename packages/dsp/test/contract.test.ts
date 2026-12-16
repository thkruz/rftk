import { ABI_VERSION, DspError, type GraphSpec, type IqFrame, type IqStreamInfo, parseJson, stringifyJson } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import {
  assertAbi,
  canonicalJson,
  compileGraph,
  detectBackends,
  Fft,
  graphHash,
  Pipeline,
  parseGraph,
  selectBackend,
  serializeGraph,
  sha256Text,
  TS_CAPABILITIES,
} from '../src/index.js';

const info: IqStreamInfo = { format: 'cs8', sampleRateHz: 48000, centerFrequencyHz: null };
const spec = (over: Partial<{ size: number; mix: number; taps: number[]; dec: number }> = {}): GraphSpec => ({
  schema: 'rftk-dsp-graph/1',
  blocks: [
    { id: 'cv', kind: 'convert' },
    { id: 'mix', kind: 'nco-mix', freqHz: over.mix ?? 0 },
    { id: 'lp', kind: 'fir', taps: over.taps ?? [0.25, 0.5, 0.25], decimation: over.dec ?? 2 },
    {
      id: 'sp',
      kind: 'spectrum',
      size: over.size ?? 16,
      window: 'hann',
      averaging: { mode: 'linear', frames: 1 },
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
const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof DspError) return e.code;
    throw e;
  }
  return 'no error';
};
const frame = (n: number, start: bigint, extra: Partial<IqFrame> = {}): IqFrame => ({
  data: new Int8Array(2 * n).fill(64),
  count: n,
  startSample: start,
  ...extra,
});

describe('graph contract', () => {
  it('rejects bad graph version, unknown kinds and unknown fields', () => {
    expect(code(() => compileGraph({ ...spec(), schema: 'rftk-dsp-graph/2' as never }, info))).toBe('InvalidGraph');
    const g = spec();
    (g.blocks[1] as { kind: string }).kind = 'agc';
    expect(code(() => compileGraph(g, info))).toBe('InvalidGraph');
    expect(code(() => parseGraph(JSON.stringify({ ...spec(), extra: 1 })))).toBe('InvalidGraph');
    expect(code(() => parseGraph('{'))).toBe('InvalidGraph');
    expect(code(() => parseGraph(JSON.stringify({ ...spec(), schema: 'x' })))).toBe('InvalidGraph');
  });
  it('rejects a broken chain', () => {
    const g = spec();
    g.edges.pop();
    expect(code(() => compileGraph(g, info))).toBe('InvalidGraph');
    const h = spec();
    h.outputs = ['lp'];
    expect(code(() => compileGraph(h, info))).toBe('InvalidGraph');
  });
  it('rejects unsupported formats, invalid rates and parameters', () => {
    expect(code(() => compileGraph(spec(), { ...info, format: 'cf64' as never }))).toBe('UnsupportedFormat');
    for (const r of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
      expect(code(() => compileGraph(spec(), { ...info, sampleRateHz: r }))).toBe('InvalidParameter');
    expect(code(() => compileGraph(spec(), { ...info, sampleRateHz: 1e12 }))).toBe('ResourceLimitExceeded');
    expect(code(() => compileGraph(spec({ mix: 24001 }), info))).toBe('InvalidParameter');
    expect(code(() => compileGraph(spec({ taps: [] }), info))).toBe('InvalidParameter');
    expect(code(() => compileGraph(spec({ taps: [Number.NaN] }), info))).toBe('InvalidParameter');
    expect(code(() => compileGraph(spec({ dec: 0 }), info))).toBe('InvalidParameter');
  });
  it('rejects oversized plans before allocating', () => {
    expect(code(() => compileGraph(spec({ size: 2 ** 21 }), info))).toBe('ResourceLimitExceeded');
    const g = spec();
    g.options = { limits: { maxMemoryBytes: 1024 } };
    expect(code(() => compileGraph(g, info))).toBe('ResourceLimitExceeded');
    expect(code(() => compileGraph({ ...spec(), options: { blockSamples: 2 ** 21 } }, info))).toBe('ResourceLimitExceeded');
  });
  it('rejects non power-of-two FFT sizes explicitly on the ts backend', () => {
    expect(code(() => compileGraph(spec({ size: 12 }), info))).toBe('UnsupportedOperation');
    expect(code(() => new Fft(12))).toBe('UnsupportedOperation');
    expect(code(() => new Fft(1))).toBe('UnsupportedOperation');
    expect(code(() => compileGraph(spec({ size: 12 }), info, { fftSizes: 'any' }))).toBe('no error');
  });
  it('serialises canonically and reversibly; hash is stable', () => {
    const g = spec();
    const text = serializeGraph(g);
    expect(serializeGraph(parseGraph(text))).toBe(text);
    expect(graphHash(parseGraph(text))).toBe(graphHash(g));
    expect(graphHash(g)).toMatch(/^[0-9a-f]{64}$/);
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe('{"a":[{"c":2,"d":1}],"b":1}');
    expect(code(() => canonicalJson({ a: Number.NaN }))).toBe('InvalidParameter');
  });
  it('sha256 matches known vectors', () => {
    expect(sha256Text('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Text('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Text('a'.repeat(1000))).toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
  });
});

describe('frame contract', () => {
  const mk = () => new Pipeline(spec(), info, { backend: 'ts' });
  it('rejects malformed frames before processing and leaves state untouched', () => {
    const p = mk();
    expect(code(() => p.push({ ...frame(4, 0n), data: new Int8Array(0), count: 0 }))).toBe('MalformedFrame');
    expect(code(() => p.push({ ...frame(4, 0n), data: new Int8Array(7) }))).toBe('MalformedFrame');
    expect(code(() => p.push({ ...frame(4, 0n), count: 5 }))).toBe('MalformedFrame');
    expect(code(() => p.push({ ...frame(4, 0n), data: new Float32Array(8) }))).toBe('MalformedFrame');
    expect(code(() => p.push({ ...frame(4, 0n), startSample: 5 as never }))).toBe('MalformedFrame');
    expect(code(() => p.push(frame(4, -1n)))).toBe('MalformedFrame');
    expect(code(() => p.push(frame(4, (1n << 64n) - 2n)))).toBe('MalformedFrame');
    expect(code(() => p.push(frame(4, 0n, { events: [{ kind: 'bogus' } as never] })))).toBe('MalformedFrame');
    expect(p.manifest().counters.framesProcessed).toBe(0n);
    expect(p.manifest().counters.nextSample).toBeNull();
  });
  it('rate-change needs a recompile; disposed pipelines refuse frames', () => {
    const p = mk();
    expect(code(() => p.push(frame(4, 0n, { events: [{ kind: 'rate-change', sampleRateHz: 1 }] })))).toBe('ReconfigurationRequired');
    p.dispose();
    expect(code(() => p.push(frame(4, 0n)))).toBe('Disposed');
  });
  it('calls release() on success and on failure', () => {
    const p = mk();
    let n = 0;
    p.push(frame(4, 0n, { release: () => n++ }));
    try {
      p.push({ ...frame(4, 4n), count: 99, release: () => n++ });
    } catch {}
    expect(n).toBe(2);
  });
  it('flags a gap, resets state and never emits a spectrum that spans it', () => {
    // 16-point FFT, decimation 2: a frame needs 32 input samples.
    const p = mk();
    expect(p.push(frame(20, 100n))).toEqual([]);
    expect(p.push(frame(20, 200n))).toEqual([]); // jump from 120 to 200, unexplained: inferred unknown loss
    const out = p.push(frame(20, 220n));
    expect(out.length).toBe(1);
    expect(out[0]!.segment).toBe(1);
    expect(out[0]!.firstSample).toBe(200n);
    expect(out[0]!.contiguous).toBe(true);
    const c = p.manifest().counters;
    expect(c.discontinuities).toBe(1n);
    expect(c.unknownLossEvents).toBe(1n);
    expect(c.lostSamplesKnown).toBe(0n);
  });
  it('a known loss event counts exactly and also resets', () => {
    const p = mk();
    p.push(frame(8, 0n));
    p.push(frame(8, 108n, { events: [{ kind: 'loss', count: 'known', lostSamples: 100n, cause: 'usb-drop' }] }));
    const c = p.manifest().counters;
    expect(c.lostSamplesKnown).toBe(100n);
    expect(c.discontinuities).toBe(1n);
    expect(c.unknownLossEvents).toBe(0n);
  });
});

describe('backend selection and ABI', () => {
  it('forced unavailable backends fail explicitly; no silent ts fallback', () => {
    for (const id of ['native', 'wasm', 'wasm-simd'] as const) expect(code(() => selectBackend(id))).toBe('BackendUnavailable');
    expect(code(() => new Pipeline(spec(), info, { backend: 'wasm' }))).toBe('BackendUnavailable');
  });
  it('auto records why it fell back; forced ts says forced', () => {
    const a = selectBackend('auto');
    expect(a.capabilities.id).toBe('ts');
    expect(a.reason).toMatch(/^fallback: native unavailable/);
    expect(selectBackend('ts').reason).toBe('forced');
  });
  it('rejects an ABI mismatch', () => {
    expect(code(() => assertAbi({ ...TS_CAPABILITIES, abi: ABI_VERSION + 1 }))).toBe('BackendIncompatible');
    const probes = detectBackends().map((p) => (p.id === 'ts' ? { ...p, capabilities: { ...TS_CAPABILITIES, abi: 99 } } : p));
    expect(code(() => selectBackend('ts', probes))).toBe('BackendIncompatible');
  });
  it('manifest records the backend that actually ran, serialises and restores bigints', () => {
    const p = new Pipeline(spec(), info, { backend: 'auto' });
    p.push(frame(8, (1n << 40n) + 5n));
    const m = p.manifest();
    expect(m.backend.id).toBe('ts');
    expect(m.backend.fftBackend).toBe('ts-radix2');
    expect(m.backend.selection.reason).toMatch(/^fallback:/);
    const text = stringifyJson(m);
    expect(text).toContain('{"$bigint":"1099511627781"}');
    const back = parseJson<typeof m>(text);
    expect(back.counters.firstSample).toBe((1n << 40n) + 5n);
    expect(back.counters.samplesProcessed).toBe(8n);
    expect(stringifyJson(back)).toBe(text);
    expect(JSON.stringify(m, (_k, v) => (typeof v === 'bigint' ? 'x' : v))).not.toMatch(/user|host|path|C:\\|D:\\/);
  });
});
