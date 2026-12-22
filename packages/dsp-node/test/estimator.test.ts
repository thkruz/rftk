import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { registerNative } from '../../dsp/src/backends/native.js';
import { measureToneFrequencies } from '../../dsp/src/measure-tones.js';
import { loadNativeBackend } from '../src/index.js';

interface Vec {
  id: string;
  count: number;
  iq: number[];
  truthCyclesPerSample: number[];
  truthTolCyclesPerSample: number[];
  specFreqsCyclesPerSample: number[];
}
const doc = JSON.parse(readFileSync(new URL('../../dsp/test/vectors/estimator-vectors.json', import.meta.url), 'utf8')) as { cases: Vec[] };

describe('joint-ml estimator in the Rust napi addon against the numpy vectors', () => {
  it('every vector is within 5 sigma of the generating frequency and matches the specification', () => {
    expect(registerNative(() => loadNativeBackend())).not.toBeNull();
    for (const v of doc.cases) {
      const r = measureToneFrequencies('native', Float32Array.from(v.iq), v.count, 1);
      expect(r.estimator, v.id).toBe('joint-ml');
      expect(r.converged, v.id).toBe(true);
      v.truthCyclesPerSample.forEach((t, i) => {
        expect(Math.abs((r.freqsHz[i] as number) - t), `${v.id} truth ${i}`).toBeLessThanOrEqual(v.truthTolCyclesPerSample[i] as number);
      });
      v.specFreqsCyclesPerSample.forEach((t, i) => {
        expect(Math.abs((r.freqsHz[i] as number) - t), `${v.id} spec ${i}`).toBeLessThan(1e-11);
      });
    }
  });
});
