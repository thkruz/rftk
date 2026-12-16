import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MEASURE_KIND, measureFlat } from '../src/measurements.js';

type Exp = Record<string, [number | number[], number]>;
interface Vec {
  id: string;
  kind: number;
  iq: number[];
  params: number[];
  expect: Exp;
}
const doc = JSON.parse(readFileSync(new URL('./vectors/measure-vectors.json', import.meta.url), 'utf8')) as { cases: Vec[] };

/** Output slots per kind (layouts in crates/rftk-dsp/src/measure.rs). */
const SLOTS: Record<number, Record<string, number>> = {
  1: { freq_cps: 0, amplitude: 1, phase_rad: 2 },
  2: { carrier_cps: 0, carrier_dbfs: 1, mod_index: 2, mod_freq_cps: 3, sideband_dbc: 4 },
  3: { carrier_cps: 0, mod_freq_cps: 1, peak_deviation_cps: 2, beta: 3 },
  5: { symbol_rate_cps: 0, n_symbols: 1, evm_rms: 2, bit_errors: 3, ber: 4 },
  6: { freq_cps: 0, phase_offset_rad: 1 },
};

describe('measurement kernels against independent synthetic vectors', () => {
  it('covers all six kinds', () => {
    expect(new Set(doc.cases.map((c) => c.kind))).toEqual(new Set([1, 2, 3, 4, 5, 6]));
  });
  for (const v of doc.cases) {
    it(`${v.id}: within the stated tolerance of the generating parameters`, () => {
      const out = measureFlat(v.kind, Float32Array.from(v.iq), v.params);
      for (const [key, [truth, tol]] of Object.entries(v.expect)) {
        if (v.kind === 4) {
          const n = out[0] as number;
          const want = truth as number[];
          if (key === 'indices') expect(Array.from(out.subarray(1, 1 + n))).toEqual(want);
          else {
            expect(n).toBe(want.length);
            want.forEach((w, i) => {
              expect(Math.abs((out[1 + n + i] as number) - w)).toBeLessThanOrEqual(tol);
            });
          }
        } else if (key === 'lines_dbfs') {
          (truth as number[]).forEach((w, i) => {
            expect(Math.abs((out[4 + i] as number) - w)).toBeLessThanOrEqual(tol);
          });
        } else {
          const slot = (SLOTS[v.kind] as Record<string, number>)[key] as number;
          expect(slot, key).toBeDefined();
          expect(Math.abs((out[slot] as number) - (truth as number)), `${key}=${out[slot]} want ${truth}`).toBeLessThanOrEqual(tol);
        }
      }
    });
  }
  it('rejects unknown kinds and malformed digital parameters', () => {
    expect(() => measureFlat(99, new Float32Array(64), [])).toThrow();
    expect(() => measureFlat(MEASURE_KIND.digital, new Float32Array(64), [1, 2])).toThrow();
    expect(() => measureFlat(MEASURE_KIND.tonePhase, new Float32Array(2), [])).toThrow();
  });
});
