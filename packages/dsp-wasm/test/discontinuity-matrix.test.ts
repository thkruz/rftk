import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runMatrix } from '../../../examples/dsp/discontinuity-matrix.js';
import { loadWasmBackend } from '../../dsp/src/backends/wasm.js';
import { distDir, readManifest } from '../src/node.js';

describe.each(['wasm', 'wasm-simd'] as const)('discontinuity matrix through Pipeline on %s', (variant) => {
  it('passes every check with none missing', async () => {
    const a = readManifest().artifacts[variant];
    await loadWasmBackend(
      variant,
      { bytes: new Uint8Array(readFileSync(`${distDir}${a.file}`)), expectedSha256: a.sha256 },
      { force: true },
    );
    const r = runMatrix(variant);
    expect(r.checks.filter((c) => !c.pass).map((c) => `${c.id}: ${c.detail}`)).toEqual([]);
    expect(r.missing).toBe(0);
    expect(r.passed).toBe(r.total);
  });
});
