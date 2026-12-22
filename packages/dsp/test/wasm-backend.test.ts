import { readFileSync } from 'node:fs';
import { DspError } from '@rftk/dsp-types';
import { describe, expect, it } from 'vitest';
import { readManifest } from '../../dsp-wasm/src/node.js';
import { detectBackends, getWasmBackend, loadWasmBackend, selectBackend, unregisterBackend } from '../src/index.js';

const m = readManifest();
const bytesOf = (v: 'wasm' | 'wasm-simd') =>
  new Uint8Array(readFileSync(new URL(`../../dsp-wasm/dist/${m.artifacts[v].file}`, import.meta.url)));

describe('wasm backends in selection', () => {
  it('are unavailable until loaded, then selectable; a forced load that fails throws and records why', async () => {
    unregisterBackend('wasm');
    unregisterBackend('wasm-simd');
    expect(() => selectBackend('wasm')).toThrow(/BackendUnavailable/);
    expect(selectBackend('auto').capabilities.id).toBe('ts');

    await loadWasmBackend('wasm', { bytes: bytesOf('wasm'), expectedSha256: m.artifacts.wasm.sha256 });
    expect(selectBackend('wasm').capabilities).toMatchObject({ id: 'wasm', fftBackend: 'rustfft', fftSizes: 'any' });
    expect(selectBackend('auto').capabilities.id).toBe('wasm');
    expect(selectBackend('auto').reason).toContain('wasm-simd unavailable');

    await loadWasmBackend('wasm-simd', { bytes: bytesOf('wasm-simd') });
    expect(selectBackend('auto').capabilities.id).toBe('wasm-simd');
    expect(getWasmBackend('wasm-simd').simd).toBe(true);
    expect(getWasmBackend('wasm').simd).toBe(false);

    // a corrupt module cannot become the wasm backend, and forcing it throws instead of using ts
    unregisterBackend('wasm');
    await expect(loadWasmBackend('wasm', { bytes: bytesOf('wasm').subarray(0, 64) }, { force: true })).rejects.toBeInstanceOf(DspError);
    expect(() => selectBackend('wasm')).toThrow(/BackendUnavailable/);
    expect(detectBackends().find((p) => p.id === 'wasm')?.reason).toBeTruthy();
    // a scalar module registered as simd is refused
    await expect(loadWasmBackend('wasm-simd', { bytes: bytesOf('wasm') })).rejects.toMatchObject({ code: 'BackendIncompatible' });
    expect(() => selectBackend('wasm-simd')).toThrow(/BackendUnavailable/);
  });
});
