import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DspError } from '@rftk/dsp-types';
import { WasmBackend, type WasmVariant } from './runtime.js';

export const distDir = fileURLToPath(new URL('../dist/', import.meta.url));
interface Manifest {
  builtWith: string;
  artifacts: Record<WasmVariant, { file: string; bytes: number; sha256: string }>;
}

export function readManifest(dir = distDir): Manifest {
  try {
    return JSON.parse(readFileSync(`${dir}manifest.json`, 'utf8')) as Manifest;
  } catch (e) {
    throw new DspError(
      'BackendUnavailable',
      `WASM artifacts are not built (${(e as Error).message}); run 'pnpm --dir packages/dsp-wasm build:wasm'`,
    );
  }
}

/** Loads a built artifact in Node, verifying it against dist/manifest.json. Throws when it is missing or does not match. */
export async function loadWasmNode(variant: WasmVariant, dir = distDir): Promise<WasmBackend> {
  const a = readManifest(dir).artifacts[variant];
  if (!a) throw new DspError('BackendUnavailable', `manifest has no '${variant}' artifact`);
  const bytes = new Uint8Array(readFileSync(`${dir}${a.file}`));
  return WasmBackend.load(variant, bytes, { expectedSha256: a.sha256 });
}
