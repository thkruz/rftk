import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { independentChecks } from '../../../examples/dsp/independent-checks.js';
import { loadWasmBackend } from '../../dsp/src/backends/wasm.js';
import { distDir, readManifest } from '../src/node.js';

describe.each(['wasm', 'wasm-simd'] as const)('independent property checks on %s', (variant) => {
  it('every check passes', async () => {
    const a = readManifest().artifacts[variant];
    await loadWasmBackend(
      variant,
      { bytes: new Uint8Array(readFileSync(`${distDir}${a.file}`)), expectedSha256: a.sha256 },
      { force: true },
    );
    const bad = independentChecks(variant).filter((c) => !c.pass);
    expect(bad.map((c) => `${c.name}: ${c.detail}`)).toEqual([]);
  });
});
