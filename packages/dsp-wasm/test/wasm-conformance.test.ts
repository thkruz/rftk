import { readFileSync } from 'node:fs';
import { DspError } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { compareToReference, runConformance, WasmBackend } from '../src/index.js';
import { distDir, loadWasmNode } from '../src/node.js';

const fixture = JSON.parse(readFileSync(new URL('../../../conformance/dsp/phase1-cases.json', import.meta.url), 'utf8'));
const nativePath = process.env.RFTK_NATIVE_RESULT;
const native = nativePath ? JSON.parse(readFileSync(nativePath, 'utf8')) : null;

describe.each(['wasm', 'wasm-simd'] as const)('%s in Node', (variant) => {
  it('passes every fixture check', async () => {
    const be = await loadWasmNode(variant);
    const r = runConformance(be, fixture);
    const bad = r.checks.filter((c) => !c.pass);
    expect(bad.map((c) => `${c.case}|${c.plan}|${c.name}: ${c.detail}`)).toEqual([]);
    expect(be.simd).toBe(variant === 'wasm-simd');
    if (native) {
      const cmp = compareToReference(r, native);
      expect(cmp.missing).toBe(0);
      expect(cmp.failed).toBe(0);
    }
  });

  it('rejects a wrong hash, a wrong ABI request and a corrupt module without falling back', async () => {
    const m = JSON.parse(readFileSync(`${distDir}manifest.json`, 'utf8'));
    const bytes = new Uint8Array(readFileSync(`${distDir}${m.artifacts[variant].file}`));
    await expect(WasmBackend.load(variant, bytes, { expectedSha256: '0'.repeat(64) })).rejects.toMatchObject({
      code: 'BackendIncompatible',
    });
    await expect(WasmBackend.load(variant, bytes.subarray(0, 100))).rejects.toBeInstanceOf(DspError);
    const be = await loadWasmNode(variant);
    expect(() => be.checkAbi(99)).toThrow(/BackendIncompatible/);
  });

  it('refuses the other variant: a scalar module cannot be loaded as simd and the reverse', async () => {
    const other = variant === 'wasm' ? 'wasm-simd' : 'wasm';
    const m = JSON.parse(readFileSync(`${distDir}manifest.json`, 'utf8'));
    const bytes = new Uint8Array(readFileSync(`${distDir}${m.artifacts[other].file}`));
    await expect(WasmBackend.load(variant, bytes)).rejects.toMatchObject({ code: 'BackendIncompatible' });
  });

  it('checks lengths: oversized, ragged and disposed use throw typed errors', async () => {
    const be = await loadWasmNode(variant);
    const p = be.createPipeline({
      format: 'cs8',
      sampleRateHz: 48000,
      mixHz: 0,
      taps: [1],
      decimation: 1,
      fftSize: 8,
      window: 'rect',
      averages: 1,
      maxFrameBytes: 64,
    });
    expect(() => p.process(new Uint8Array(65 * 2), 0n)).toThrow(/ResourceLimitExceeded/);
    expect(() => p.process(new Uint8Array(3), 0n)).toThrow(/MalformedFrame/);
    expect(() => p.process(new Uint8Array(0), 0n)).toThrow(/MalformedFrame/);
    expect(p.process(new Uint8Array(32), 0n)).toBeGreaterThan(0);
    p.dispose();
    expect(() => p.process(new Uint8Array(4), 0n)).toThrow(/Disposed/);
    expect(() =>
      be.createPipeline({ format: 'cs8', sampleRateHz: 48000, mixHz: 0, taps: [], decimation: 1, fftSize: 8, window: 'rect', averages: 1 }),
    ).toThrow(/InvalidParameter/);
    expect(() =>
      be
        .createPipeline({
          format: 'cs8',
          sampleRateHz: 48000,
          mixHz: 0,
          taps: [1],
          decimation: 1,
          fftSize: 8,
          window: 'rect',
          averages: 1,
          maxFrameBytes: 1 << 30,
        })
        .dispose(),
    ).not.toThrow();
  });
});
