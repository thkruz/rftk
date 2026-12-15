import { ABI_VERSION, type BackendCapabilities, type BackendId, DspError } from '@rftk/dsp-types';

import { registeredBackend } from './backends/registry.js';

export interface BackendProbe {
  id: BackendId;
  available: boolean;
  reason?: string;
  capabilities?: BackendCapabilities;
}

export const TS_CAPABILITIES: BackendCapabilities = {
  id: 'ts',
  abi: ABI_VERSION,
  fftBackend: 'ts-radix2',
  fftSizes: 'pow2',
  maxFftSize: 1 << 20,
  precision: { nco: 'f64', fir: 'f32', firHigh: 'f64', fft: 'f32', accumulator: 'f64' },
};

const AUTO_ORDER: BackendId[] = ['native', 'wasm-simd', 'wasm', 'ts'];

/**
 * 'ts' always runs from this package. 'wasm' and 'wasm-simd' are available once `loadWasmBackend` (backends/wasm.ts) loaded
 * and verified them; 'native' once an addon registers itself. Anything not registered reports why it is unavailable.
 */
export function detectBackends(): BackendProbe[] {
  const probe = (id: BackendId, hint: string): BackendProbe => {
    const r = registeredBackend(id);
    if (!r) return { id, available: false, reason: hint };
    return {
      id,
      available: r.available,
      ...(r.reason ? { reason: r.reason } : {}),
      ...(r.capabilities ? { capabilities: r.capabilities } : {}),
    };
  };
  return [
    probe('native', 'no native addon registered'),
    probe('wasm-simd', 'wasm-simd not loaded (call loadWasmBackend)'),
    probe('wasm', 'wasm not loaded (call loadWasmBackend)'),
    { id: 'ts', available: true, capabilities: TS_CAPABILITIES },
  ];
}

export function assertAbi(c: BackendCapabilities): void {
  if (c.abi !== ABI_VERSION) throw new DspError('BackendIncompatible', `backend '${c.id}' has ABI ${c.abi}, host requires ${ABI_VERSION}`);
}

export interface BackendSelection {
  readonly capabilities: BackendCapabilities;
  readonly requested: string;
  /** 'forced' or the visible chain of unavailable candidates that led to this choice. */
  readonly reason: string;
}

/**
 * A forced backend either is the one returned or throws; there is no silent fallback. 'auto' walks native, wasm-simd, wasm, ts
 * and records why each earlier candidate was skipped, so TS fallback can never be mistaken for WASM or native evidence.
 */
export function selectBackend(
  request: 'auto' | BackendId | BackendId[] = 'auto',
  probes: BackendProbe[] = detectBackends(),
): BackendSelection {
  const order = request === 'auto' ? AUTO_ORDER : Array.isArray(request) ? request : [request];
  const notes: string[] = [];
  for (const id of order) {
    const p = probes.find((x) => x.id === id);
    if (p?.available && p.capabilities) {
      assertAbi(p.capabilities);
      const forced = typeof request === 'string' && request !== 'auto';
      return {
        capabilities: p.capabilities,
        requested: Array.isArray(request) ? request.join(',') : request,
        reason: forced ? 'forced' : notes.length ? `fallback: ${notes.join('; ')}` : 'first available',
      };
    }
    if (typeof request === 'string' && request !== 'auto')
      throw new DspError('BackendUnavailable', `backend '${id}' is unavailable: ${p?.reason ?? 'unknown backend'}`);
    notes.push(`${id} unavailable (${p?.reason ?? 'unknown backend'})`);
  }
  throw new DspError('BackendUnavailable', `no requested backend is available: ${notes.join('; ')}`);
}
