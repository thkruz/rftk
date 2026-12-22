import { DspError, type GraphSpec, type IqFrame } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { buildGraph, compareSpectra, flatSpectra, loadExpect, loadRawCs16 } from '../../../examples/dsp/demo-lib.js';
import { compileReceiver, MemorySource, type Source } from '../src/index.js';
import { tamper } from './api-helpers.js';

const e = loadExpect();
const graph = buildGraph(e);
const raw = loadRawCs16(e.recording.file);
const BASE = BigInt(e.recording.startSample);
const info = { format: 'cs16' as const, sampleRateHz: e.graph.sampleRateHz, centerFrequencyHz: null };
const mem = (frameSamples = 1000) => new MemorySource(raw, info, { frameSamples, startSample: BASE });
const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    if (err instanceof DspError) return err.code;
    throw err;
  }
  return 'no error';
};
const asyncCode = async (fn: () => Promise<unknown>): Promise<string> => {
  try {
    await fn();
  } catch (err) {
    if (err instanceof DspError) return err.code;
    throw err;
  }
  return 'no error';
};

describe('compile', () => {
  it('accepts the demo graph and exposes its canonical text and hash', () => {
    const rx = compileReceiver(graph, info);
    expect(rx.state).toBe('compiled');
    expect(rx.graphSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(rx.graphJson).schema).toBe('rftk-dsp-graph/1');
  });
  it('rejects unsupported nodes and options explicitly, never ignores them', () => {
    const withBlock = (patch: (g: GraphSpec) => void): GraphSpec => {
      const g = JSON.parse(JSON.stringify(graph)) as GraphSpec;
      patch(g);
      return g;
    };
    const kind = withBlock((g) => {
      (g.blocks[1] as { kind: string }).kind = 'agc';
    });
    expect(code(() => compileReceiver(kind, info))).toBe('InvalidGraph');
    const extra = withBlock((g) => {
      (g.blocks[1] as unknown as Record<string, unknown>).gainDb = 3;
    });
    expect(code(() => compileReceiver(extra, info))).toBe('InvalidGraph');
    const topExtra = { ...graph, plugin: 'x' } as unknown as GraphSpec;
    expect(code(() => compileReceiver(topExtra, info))).toBe('InvalidGraph');
    const det = withBlock((g) => {
      (g.blocks[3] as { detector: string }).detector = 'peak';
    });
    expect(code(() => compileReceiver(det, info))).toBe('UnsupportedOperation');
    const avg = withBlock((g) => {
      (g.blocks[3] as { averaging: unknown }).averaging = { mode: 'peak-hold' };
    });
    expect(code(() => compileReceiver(avg, info))).toBe('UnsupportedOperation');
    const npow = withBlock((g) => {
      (g.blocks[3] as { size: number }).size = 300;
    });
    expect(code(() => compileReceiver(npow, info))).toBe('UnsupportedOperation');
    const order = withBlock((g) => {
      g.blocks.reverse();
    });
    expect(code(() => compileReceiver(order, info))).toBe('InvalidGraph');
  });
  it('rejects a source whose stream does not match the compiled receiver', () => {
    const rx = compileReceiver(graph, info);
    const other = new MemorySource(Int8Array.from([1, 2, 3, 4]), {
      format: 'cs8',
      sampleRateHz: e.graph.sampleRateHz,
      centerFrequencyHz: null,
    });
    expect(code(() => rx.start(other))).toBe('ReconfigurationRequired');
    const rate = new MemorySource(raw, { ...info, sampleRateHz: 96000 });
    expect(code(() => rx.start(rate))).toBe('ReconfigurationRequired');
  });
});

describe('lifecycle', () => {
  it('runs a recording, matches the independent expectation and returns to stopped', async () => {
    const rx = compileReceiver(graph, info);
    const h = rx.start(mem());
    expect(rx.state).toBe('running');
    const { outputs, result } = await h.collect();
    expect(rx.state).toBe('stopped');
    expect(result.status).toBe('completed');
    expect(compareSpectra(outputs, flatSpectra(e.clean.segments), e)).toEqual([]);
    expect(result.counters.samplesIn).toBe(BigInt(e.clean.samplesIn));
    expect(result.counters.samplesOut).toBe(BigInt(e.clean.samplesOut));
    expect(result.counters.spectraEmitted).toBe(BigInt(e.clean.spectraEmitted));
    expect(result.counters.tailSamples).toBe(BigInt(e.clean.tailSamples));
    expect(result.counters.samplesDiscarded).toBe(0n);
    expect(result.counters.framesDiscarded).toBe(0n);
    expect(result.discontinuities).toEqual([]);
  });
  it('is repeatable: a second start begins from scratch and gives identical bytes', async () => {
    const rx = compileReceiver(graph, info);
    const a = await rx.run(mem());
    const b = await rx.run(mem(777)); // different frame size, same samples
    expect(b.outputs.length).toBe(a.outputs.length);
    for (let i = 0; i < a.outputs.length; i++) {
      const x = (a.outputs[i] as (typeof a.outputs)[0]).values;
      const y = (b.outputs[i] as (typeof a.outputs)[0]).values;
      expect(Buffer.from(y.buffer, y.byteOffset, y.byteLength).equals(Buffer.from(x.buffer, x.byteOffset, x.byteLength))).toBe(true);
    }
    expect(b.result.runId).toBe(a.result.runId + 1);
    expect(b.result.counters.samplesIn).toBe(a.result.counters.samplesIn);
  });
  it('refuses a second concurrent run', async () => {
    const rx = compileReceiver(graph, info);
    const h = rx.start(mem());
    expect(code(() => rx.start(mem()))).toBe('ReconfigurationRequired');
    await h.stop();
    expect(rx.state).toBe('stopped');
    const again = await rx.run(mem());
    expect(again.result.status).toBe('completed');
  });
  it('stop() ends a started-but-never-iterated run without reading the source', async () => {
    const rx = compileReceiver(graph, info);
    let opened = 0;
    const src: Source = {
      ...mem(),
      info,
      identity: { adapter: 'probe' },
      frames: () => {
        opened++;
        return mem().frames();
      },
    };
    const h = rx.start(src);
    const r = await h.stop();
    expect(r.status).toBe('stopped');
    expect(opened).toBe(0);
    expect(r.counters.samplesIn).toBe(0n);
  });
  it('stop() in the middle of a run keeps what was emitted and stops reading', async () => {
    const rx = compileReceiver(graph, info);
    const h = rx.start(mem());
    const seen: unknown[] = [];
    for await (const o of h) {
      seen.push(o);
      if (seen.length === 1) {
        const r = await h.stop();
        expect(r.status).toBe('stopped');
      }
    }
    expect(seen.length).toBe(1);
    const r = await h.result;
    expect(r.status).toBe('stopped');
    expect(r.counters.samplesIn).toBeLessThan(BigInt(e.recording.samples));
  });
  it('breaking out of the loop stops the run and frees the receiver', async () => {
    const rx = compileReceiver(graph, info);
    const h = rx.start(mem());
    for await (const _ of h) break;
    expect((await h.result).status).toBe('stopped');
    expect(rx.state).toBe('stopped');
  });
  it('honours an AbortSignal fired mid-run and a signal that is already aborted', async () => {
    const rx = compileReceiver(graph, info);
    const ctl = new AbortController();
    const src = tamper(mem(), (f, i) => {
      if (i === 5) ctl.abort();
      return f;
    });
    const a = await rx.run(src, { signal: ctl.signal });
    expect(a.result.status).toBe('aborted');
    expect(a.result.counters.framesIn).toBeLessThanOrEqual(5n);
    expect(a.outputs.length).toBe(0);
    const pre = AbortSignal.abort();
    const b = await rx.run(mem(), { signal: pre });
    expect(b.result.status).toBe('aborted');
    expect(b.result.counters.framesIn).toBe(0n);
    expect(rx.state).toBe('stopped');
    expect((await rx.run(mem())).result.status).toBe('completed');
  });
  it('dispose() stops an active run, is idempotent and blocks further use', async () => {
    const rx = compileReceiver(graph, info);
    const h = rx.start(mem());
    await rx.dispose();
    expect((await h.result).status).toBe('stopped');
    expect(rx.state).toBe('disposed');
    await rx.dispose();
    expect(code(() => rx.start(mem()))).toBe('Disposed');
  });
  it('reports a failing source and a malformed frame as failed runs with the error code', async () => {
    const rx = compileReceiver(graph, info);
    const boom: Source = {
      info,
      identity: { adapter: 'boom' },
      frames: () =>
        (async function* (): AsyncGenerator<IqFrame> {
          yield { data: new Int16Array(8), count: 4, startSample: 0n };
          throw new Error('usb unplugged');
        })(),
    };
    const h = rx.start(boom);
    expect(await asyncCode(() => h.collect())).toBe('SourceFailed');
    const r = await h.result;
    expect(r.status).toBe('failed');
    expect(r.error?.code).toBe('SourceFailed');
    expect(rx.state).toBe('stopped');
    const wrong = tamper(mem(), (f) => ({ ...f, data: new Float32Array(f.data.length) }));
    const h2 = rx.start(wrong);
    expect(await asyncCode(() => h2.collect())).toBe('MalformedFrame');
    expect((await h2.result).status).toBe('failed');
  });
  it('a run can be iterated once', async () => {
    const rx = compileReceiver(graph, info);
    const h = rx.start(mem());
    await h.collect();
    expect(
      await asyncCode(async () => {
        for await (const _ of h) void _;
      }),
    ).toBe('ReconfigurationRequired');
  });
});
