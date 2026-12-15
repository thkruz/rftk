import { DspError } from '@rftk/dsp-types';
import { WasmBackend, type WasmVariant } from '@rftk/dsp-wasm';
import { registerBackend, registeredBackend } from './registry.js';

export interface WasmSource {
  bytes: Uint8Array;
  expectedSha256?: string;
}

/**
 * Loads one WASM variant and registers it with backend selection. A load failure registers the variant as unavailable with the
 * reason (so 'auto' can report why it skipped it) and throws when `force` is set: a forced wasm backend never degrades silently.
 */
export async function loadWasmBackend(variant: WasmVariant, src: WasmSource, opts: { force?: boolean } = {}): Promise<WasmBackend> {
  try {
    const be = await WasmBackend.load(variant, src.bytes, src.expectedSha256 ? { expectedSha256: src.expectedSha256 } : {});
    registerBackend({ id: variant, available: true, capabilities: be.capabilities, impl: be });
    return be;
  } catch (e) {
    registerBackend({ id: variant, available: false, reason: e instanceof Error ? e.message : String(e) });
    if (opts.force) throw e;
    throw e;
  }
}

/** The loaded implementation behind a wasm id, or a thrown BackendUnavailable that carries the recorded reason. */
export function getWasmBackend(variant: WasmVariant): WasmBackend {
  const r = registeredBackend(variant);
  if (!r?.available || !(r.impl instanceof WasmBackend))
    throw new DspError('BackendUnavailable', `backend '${variant}' is not loaded: ${r?.reason ?? 'call loadWasmBackend first'}`);
  return r.impl;
}
