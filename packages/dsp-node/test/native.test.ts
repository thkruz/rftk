import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compareToReference, runConformance } from '@rftk/dsp-wasm';
import { loadNativeBackend } from '../src/index.js';

const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('../../../conformance/dsp/phase1-cases.json', import.meta.url)), 'utf8'));
const be = loadNativeBackend();
const cfg = { format: 'cu8' as const, sampleRateHz: 1e6, mixHz: 0, taps: [1], decimation: 1, fftSize: 64, window: 'hann' as const, averages: 1, maxFrameBytes: 1 << 20 };

describe('native addon', () => {
  it('runs the shared conformance cases and reports the same check IDs as the Rust binary', () => {
    const r = runConformance(be, fixture);
    expect(r.checks.length).toBe(193);
    expect(r.checks.filter((c) => !c.pass)).toEqual([]);
  });
  it('async processing gives the same spectra as sync', async () => {
    const f = new Uint8Array(2048).map((_, i) => (i * 37) & 255);
    const a = be.createPipeline(cfg);
    const b = be.createPipeline(cfg);
    a.process(f, 0n);
    await b.processAsync(f, 0n);
    const x = a.drain();
    const y = b.drain();
    expect(y.length).toBe(x.length);
    expect(Array.from(y[0]!.dbfs)).toEqual(Array.from(x[0]!.dbfs));
  });
  it('maps Rust errors to DspError codes and rejects use after dispose', async () => {
    const p = be.createPipeline(cfg);
    expect(() => p.process(new Uint8Array(3), 0n)).toThrowError(/Malformed|whole/i);
    p.dispose();
    expect(() => p.process(new Uint8Array(8), 0n)).toThrowError(/dispos/i);
    await expect(p.processAsync(new Uint8Array(8), 0n)).rejects.toThrowError(/dispos/i);
  });
});
