import type { GraphSpec, IqFrame, IqStreamInfo } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { exactPhase, Pipeline } from '../src/index.js';

// Hand derivation: fs 48 kHz, mix 12 kHz => step 0.25 cycle/sample, taps [1], decimation 1, constant input 1+0j.
// y[n] = exp(j 2 pi 0.25 n) = i^n, so n=5 gives (0,1) and n=6 gives (-1,0).
const info: IqStreamInfo = { format: 'cf32', sampleRateHz: 48000, centerFrequencyHz: null };
const spec: GraphSpec = {
  schema: 'rftk-dsp-graph/1',
  blocks: [
    { id: 'cv', kind: 'convert' },
    { id: 'mix', kind: 'nco-mix', freqHz: 12000 },
    { id: 'lp', kind: 'fir', taps: [1], decimation: 1 },
    { id: 'sp', kind: 'spectrum', size: 2, window: 'rect', averaging: { mode: 'none' }, detector: 'power-average' },
  ],
  edges: [
    { from: 'cv.out', to: 'mix.in' },
    { from: 'mix.out', to: 'lp.in' },
    { from: 'lp.out', to: 'sp.in' },
  ],
  outputs: ['sp'],
};
const ones = (n: number, start: bigint, events?: IqFrame['events']): IqFrame => {
  const data = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) data[2 * i] = 1;
  return { data, count: n, startSample: start, ...(events ? { events } : {}) };
};

describe('NCO phase across a gap (API.md 2.4 R2)', () => {
  it('exact known loss: the output after the gap equals the uninterrupted stream at that index', () => {
    const p = new Pipeline(spec, info, { backend: 'ts', captureDecimated: true });
    p.push(ones(4, 0n));
    p.push(ones(4, 5n, [{ kind: 'loss', count: 'known', lostSamples: 1n, cause: 'file-gap' }]));
    const d = Array.from(p.decimated);
    const expected = [1, 0, 0, 1, -1, 0, 0, -1, /* n=5.. */ 0, 1, -1, 0, 0, -1, 1, 0];
    expect(d.length).toBe(expected.length);
    d.forEach((v, i) => {
      expect(Math.abs(v - expected[i]!)).toBeLessThan(1e-9);
    });
  });
  it('unknown loss re-anchors: phase0 again at the first sample after the gap', () => {
    const p = new Pipeline(spec, info, { backend: 'ts', captureDecimated: true });
    p.push(ones(2, 0n));
    p.push(ones(2, 5n, [{ kind: 'loss', count: 'unknown', cause: 'usb-drop' }]));
    const d = Array.from(p.decimated);
    [1, 0, 0, 1, 1, 0, 0, 1].forEach((v, i) => {
      expect(Math.abs(d[i]! - v)).toBeLessThan(1e-9);
    });
  });
  it('exactPhase is exact beyond 2^53 and for negative offsets', () => {
    expect(exactPhase(0, 0.25, 2n ** 60n + 1n)).toBe(0.25);
    expect(exactPhase(0.125, 0.0625, 3n)).toBe(0.3125);
    expect(exactPhase(0.125, 0.0625, -2n)).toBe(0);
    expect(exactPhase(0.25, 0.0625, -(2n ** 70n) - 4n)).toBe(0);
  });
});
