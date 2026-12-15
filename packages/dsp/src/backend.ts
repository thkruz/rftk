import { ABI_VERSION, type BackendCapabilities, type BackendId, DspError } from '@rftk/dsp-types';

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

/** Phase 1: only the TypeScript reference runs from this package. The Rust crate is exercised by its own conformance binary. */
export function detectBackends(): BackendProbe[] {
  return [
    { id: 'native', available: false, reason: 'no napi addon in phase 1; the Rust crate is verified through the rftk-conformance binary' },
    { id: 'wasm-simd', available: false, reason: 'WASM build not part of phase 1' },
    { id: 'wasm', available: false, reason: 'WASM build not part of phase 1' },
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
export function selectBackend(request: 'auto' | BackendId | BackendId[] = 'auto', probes: BackendProbe[] = detectBackends()): BackendSelection {
  const order = request === 'auto' ? AUTO_ORDER : Array.isArray(request) ? request : [request];
  const notes: string[] = [];
  for (const id of order) {
    const p = probes.find((x) => x.id === id);
    if (p?.available && p.capabilities) {
      assertAbi(p.capabilities);
      const forced = typeof request === 'string' && request !== 'auto';
      return { capabilities: p.capabilities, requested: Array.isArray(request) ? request.join(',') : request, reason: forced ? 'forced' : notes.length ? `fallback: ${notes.join('; ')}` : 'first available' };
    }
    if (typeof request === 'string' && request !== 'auto') throw new DspError('BackendUnavailable', `backend '${id}' is unavailable: ${p?.reason ?? 'unknown backend'}`);
    notes.push(`${id} unavailable (${p?.reason ?? 'unknown backend'})`);
  }
  throw new DspError('BackendUnavailable', `no requested backend is available: ${notes.join('; ')}`);
}
