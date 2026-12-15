import type { BackendCapabilities, BackendId } from '@rftk/dsp-types';

export interface RegisteredBackend {
  id: BackendId;
  available: boolean;
  reason?: string;
  capabilities?: BackendCapabilities;
  /** The loaded implementation (opaque here; the wasm backend stores its WasmBackend). */
  impl?: unknown;
}

const registry = new Map<BackendId, RegisteredBackend>();

/** Backends load asynchronously (WASM compile, addon load); selection stays synchronous and reads what was registered. */
export function registerBackend(b: RegisteredBackend): void {
  registry.set(b.id, b);
}
export function unregisterBackend(id: BackendId): void {
  registry.delete(id);
}
export function registeredBackend(id: BackendId): RegisteredBackend | undefined {
  return registry.get(id);
}
