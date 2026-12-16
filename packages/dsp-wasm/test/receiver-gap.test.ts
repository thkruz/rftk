import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGraph, CONFORMANCE_DIR, compareSpectra, flatSpectra, loadExpect } from '../../../examples/dsp/demo-lib.js';
import { loadWasmBackend } from '../../dsp/src/backends/wasm.js';
import { compileReceiver } from '../../dsp/src/index.js';
import { FixtureSource } from '../../dsp/src/sources/fixture.js';
import { distDir, readManifest } from '../src/node.js';

// A forced engine backend must give the receiver the same counters and spectra as the independent Python expectation,
// including the known-gap case where the second segment starts off the decimation grid, and must stay queryable until the run ends.
const e = loadExpect();
describe.each(['wasm', 'wasm-simd'] as const)('receiver on %s with a recorded gap', (variant) => {
  it('matches the independent expectation and counters', async () => {
    const a = readManifest().artifacts[variant];
    await loadWasmBackend(
      variant,
      { bytes: new Uint8Array(readFileSync(`${distDir}${a.file}`)), expectedSha256: a.sha256 },
      { force: true },
    );
    const f = await FixtureSource.open(`${CONFORMANCE_DIR}${e.gapRecording.file}`);
    const { outputs, result } = await compileReceiver(buildGraph(e), f.info, { backend: variant }).run(f);
    expect(result.provenance.backend.id).toBe(variant);
    expect(compareSpectra(outputs, flatSpectra(e.gaps.known.segments), e)).toEqual([]);
    expect(result.counters.samplesDiscarded).toBe(BigInt(e.gaps.known.samplesDiscardedAtGap));
    expect(result.counters.tailSamples).toBe(BigInt(e.gaps.known.tailSamples));
    expect(result.counters.discontinuities).toBe(1n);
  });
});
