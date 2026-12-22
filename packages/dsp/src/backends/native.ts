import { DspError } from '@rftk/dsp-types';
import { registerBackend } from './registry.js';

/** Minimal shape of `@rftk/dsp-node`'s NativeBackend; passed in so this package does not depend on the addon package. */
export interface NativeLike {
  capabilities: import('@rftk/dsp-types').BackendCapabilities;
}

/** Registers an already-loaded native backend with selection; a load failure is recorded as unavailable with the reason. */
export function registerNative(load: () => NativeLike): NativeLike | null {
  try {
    const n = load();
    registerBackend({ id: 'native', available: true, capabilities: n.capabilities, impl: n });
    return n;
  } catch (e) {
    registerBackend({ id: 'native', available: false, reason: e instanceof Error ? e.message : String(e) });
    if (e instanceof DspError) return null;
    throw e;
  }
}
