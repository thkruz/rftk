// Engine backends advertise fftSizes 'any'; the pipeline must not build the power-of-two TS spectrum kernel for them.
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

const g = (size: number): GraphSpec => ({
  schema: 'rftk-dsp-graph/1',
  blocks: [
    { id: 'cv', kind: 'convert' },
    { id: 'lp', kind: 'fir', taps: [1], decimation: 1 },
    { id: 'sp', kind: 'spectrum', size, window: 'rect', averaging: { mode: 'none' }, detector: 'power-average' },
  ],
  edges: [
    { from: 'cv.out', to: 'lp.in' },
    { from: 'lp.out', to: 'sp.in' },
  ],
  outputs: ['sp'],
});
const info = { format: 'cf32' as const, sampleRateHz: 1000, centerFrequencyHz: 0 };
const ones = (n: number): IqFrame => ({
  data: Float32Array.from({ length: 2 * n }, (_, i) => (i % 2 === 0 ? 1 : 0)),
  count: n,
  startSample: 0n,
});

describe.each(['wasm', 'wasm-simd'] as const)('a non-power-of-two FFT size on %s', (backend) => {
  it('builds and produces spectra of that size, with the DC input in bin 0', () => {
    const p = new Pipeline(g(6), info, { backend: backend as BackendId });
    const out = p.push(ones(12));
    p.dispose();
    expect(out).toHaveLength(2);
    expect(out[0]?.binCount).toBe(6);
    expect(out[0]?.dbfs.length).toBe(6);
    const d = Array.from(out[0]?.dbfs ?? []);
    expect(d.slice(1).every((x) => x < (d[0] as number) - 60)).toBe(true);
  });
  it('the TS backend still refuses it', () => {
    expect(() => new Pipeline(g(6), info, { backend: 'ts' })).toThrow(/power-of-two/);
  });
});
