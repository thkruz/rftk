import { DspError } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { buildGraph, loadExpect, loadRawCs16 } from '../../../examples/dsp/demo-lib.js';
import { compileReceiver, MemorySource } from '../src/index.js';

const e = loadExpect();
const graph = buildGraph(e);
const raw = loadRawCs16(e.recording.file);
const info = { format: 'cs16' as const, sampleRateHz: e.graph.sampleRateHz, centerFrequencyHz: null };
const src = () => new MemorySource(raw, info, { startSample: BigInt(e.recording.startSample), frameSamples: 4096 });

describe('backend selection and provenance', () => {
  it('a forced backend either runs or throws; it is never silently replaced by ts', () => {
    for (const id of ['native', 'wasm', 'wasm-simd'] as const) {
      try {
        compileReceiver(graph, info, { backend: id });
        throw new Error('expected a throw');
      } catch (err) {
        expect(err).toBeInstanceOf(DspError);
        expect((err as DspError).code).toBe('BackendUnavailable');
        expect((err as DspError).message).toContain(id);
      }
    }
  });
  it('forced ts reports itself as ts, forced, with no fallback reason', async () => {
    const { result, outputs } = await compileReceiver(graph, info, { backend: 'ts' }).run(src());
    const p = result.provenance;
    expect(p.backend.id).toBe('ts');
    expect(p.backend.requested).toBe('ts');
    expect(p.backend.selectionReason).toBe('forced');
    expect(p.backend.fallbackReason).toBeNull();
    expect(outputs.length).toBeGreaterThan(0);
  });
  it('auto lands on ts and says why each better backend was skipped', async () => {
    const { result } = await compileReceiver(graph, info).run(src());
    const p = result.provenance;
    expect(p.backend.id).toBe('ts');
    expect(p.backend.fallbackReason).toMatch(/native unavailable/);
    expect(p.backend.fallbackReason).toMatch(/wasm unavailable/);
  });
  it('every output records backend, precision, fft, build, input hash, graph hash, transport, counters and validity', async () => {
    const rx = compileReceiver(graph, info);
    const { outputs, result } = await rx.run(src());
    const o = outputs[0] as (typeof outputs)[0];
    expect(o.provenance).toBe(result.provenance);
    expect(o.provenance.backend.id).toBe('ts');
    expect(o.provenance.precision).toEqual({
      nco: 'f64',
      fir: 'f32',
      firHigh: 'f64',
      fft: 'f32',
      accumulator: 'f64',
      firFilter: 'standard',
    });
    expect(o.provenance.fft.implementation).toBe('ts-radix2');
    expect(o.provenance.build).toMatchObject({ package: '@rftk/dsp', implementation: 'ts-reference', abi: 1 });
    expect(o.provenance.inputSha256).toBe(e.recording.sha256); // hashlib, not rftk
    expect(o.provenance.graphSha256).toBe(rx.graphSha256);
    expect(o.provenance.transport).toBe('in-process');
    expect(typeof o.counters.samplesIn).toBe('bigint');
    expect(o.validity).toMatchObject({
      coherent: true,
      segment: 0,
      spansDiscontinuity: false,
      firstInSegment: true,
      afterDiscontinuity: null,
    });
    expect(o.counters.spectraEmitted).toBe(1n);
    expect((outputs[2] as typeof o).counters.spectraEmitted).toBe(3n);
  });
  it('the input hash is null when the source cannot state one, not a guess', async () => {
    const s = src();
    const noHash = { info: s.info, identity: s.identity, frames: (sig?: AbortSignal) => s.frames(sig) };
    const { result } = await compileReceiver(graph, info).run(noHash);
    expect(result.provenance.inputSha256).toBeNull();
  });
});
