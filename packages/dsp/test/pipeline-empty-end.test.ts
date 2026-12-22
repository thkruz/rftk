// An end-only first frame (a source with no samples) ends the stream with nothing discarded, on every backend.
import { readFileSync } from 'node:fs';
import type { BackendId, GraphSpec, IqFrame } from '@rftk/dsp-types';
import { beforeAll, describe, expect, it } from 'vitest';
import { distDir, readManifest } from '../../dsp-wasm/src/node.js';
import { loadWasmBackend, Pipeline } from '../src/index.js';

beforeAll(async () => {
  for (const v of ['wasm', 'wasm-simd'] as const) {
    const a = readManifest().artifacts[v];
    await loadWasmBackend(v, { bytes: new Uint8Array(readFileSync(`${distDir}${a.file}`)), expectedSha256: a.sha256 }, { force: true });
  }
});

const g: GraphSpec = {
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

describe.each(['ts', 'wasm', 'wasm-simd'] as const)('empty stream on %s', (backend) => {
  it('an end-only first frame ends the stream with nothing discarded', () => {
    const p = new Pipeline(g, { format: 'cf32', sampleRateHz: 48000, centerFrequencyHz: 1000 }, { backend: backend as BackendId });
    const end: IqFrame = { data: new Float32Array(0), count: 0, startSample: 0n, events: [{ kind: 'end' }] };
    expect(p.push(end)).toEqual([]);
    expect(p.endReport).toEqual({ policy: 'discard', discardedFftFrames: 0, discardedWindowSamples: 0, discardedInputSamples: 0n });
    p.dispose();
  });
});
