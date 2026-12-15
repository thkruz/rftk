import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findStaleArtifacts, fixtureArtifacts, newestMtime } from '../scripts/dsp-stale-guard.js';

const scratch = 'D:/code/tmp/rftk-audit/mutcov';
mkdirSync(scratch, { recursive: true });
const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(`${scratch}/guard-`).replaceAll('\\', '/');
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const put = (p: string, secondsSinceEpoch: number): void => {
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, 'x');
  utimesSync(p, secondsSinceEpoch, secondsSinceEpoch);
};
/** Lays out a fake repo: sources at time `src`, built outputs at time `built`. */
function fakeRepo(src: number, built: number, skip: string[] = []): string {
  const r = `${tmp()}/`;
  for (const f of ['crates/rftk-dsp/src/lib.rs', 'crates/rftk-dsp-wasm/src/lib.rs', 'crates/rftk-dsp-node/src/lib.rs'])
    put(`${r}${f}`, src);
  for (const f of [
    'packages/dsp-wasm/dist/manifest.json',
    'packages/dsp-wasm/dist/rftk-dsp.wasm',
    'packages/dsp-wasm/dist/rftk-dsp-simd.wasm',
    'packages/dsp-node/dist/manifest.json',
    'packages/dsp-node/dist/rftk-dsp.node',
  ]) {
    if (!skip.includes(f)) put(`${r}${f}`, built);
  }
  return r;
}

describe('fixtures:dsp stale-artifact guard', () => {
  it('passes when every artifact is newer than its sources', () => {
    expect(findStaleArtifacts(fixtureArtifacts(fakeRepo(1_000_000, 2_000_000)))).toEqual([]);
  });
  it('passes when sources and artifacts share a timestamp', () => {
    expect(findStaleArtifacts(fixtureArtifacts(fakeRepo(1_000_000, 1_000_000)))).toEqual([]);
  });
  it('reports both artifacts stale when the core crate changed after the build', () => {
    const p = findStaleArtifacts(fixtureArtifacts(fakeRepo(2_000_000, 1_000_000)));
    expect(p).toHaveLength(2);
    expect(p[0]).toMatch(/^wasm and wasm-simd: stale/);
    expect(p[1]).toMatch(/^native addon: stale/);
    expect(p[0]).toContain('build.mjs');
  });
  it('flags only the addon when only its crate changed', () => {
    const r = fakeRepo(1_000_000, 2_000_000);
    put(`${r}crates/rftk-dsp-node/src/lib.rs`, 3_000_000);
    const p = findStaleArtifacts(fixtureArtifacts(r));
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/^native addon: stale/);
  });
  it('a variant older than the sources is stale even when the other variant is fresh', () => {
    const r = fakeRepo(1_500_000, 2_000_000);
    utimesSync(`${r}packages/dsp-wasm/dist/rftk-dsp-simd.wasm`, 1_000_000, 1_000_000);
    const p = findStaleArtifacts(fixtureArtifacts(r));
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/^wasm and wasm-simd: stale/);
  });
  it('reports a missing artifact as not built', () => {
    const p = findStaleArtifacts(fixtureArtifacts(fakeRepo(1_000_000, 2_000_000, ['packages/dsp-node/dist/rftk-dsp.node'])));
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/^native addon: not built \(missing .*rftk-dsp\.node\)/);
  });
  it('newestMtime ignores target and dist directories and handles absent paths', () => {
    const r = tmp();
    put(`${r}/a/real.rs`, 1_000_000);
    put(`${r}/a/target/huge.rs`, 9_000_000);
    put(`${r}/a/dist/huge.rs`, 9_000_000);
    expect(newestMtime([`${r}/a`, `${r}/absent`]) / 1000).toBe(1_000_000);
    expect(newestMtime([`${r}/absent`])).toBe(0);
  });

  const script = 'scripts/dsp-fixtures.mjs';
  const run = (guardRoot: string, out: string) =>
    spawnSync('pnpm', ['exec', 'tsx', '--tsconfig', 'examples/dsp/tsconfig.json', script, '--out', out], {
      encoding: 'utf8',
      shell: process.platform === 'win32',
      env: { ...process.env, RFTK_GUARD_ROOT: guardRoot, RFTK_PY: '' },
    });
  it('the runner exits 2 with a clear message and writes no score for a stale build', () => {
    const out = tmp();
    const r = run(fakeRepo(2_000_000, 1_000_000), out);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('refusing to score stale or missing artifacts');
    expect(r.stderr).toContain('wasm and wasm-simd: stale');
    expect(existsSync(`${out}/fixtures-summary.json`)).toBe(false);
    expect(existsSync(`${out}/fixtures-ts.json`)).toBe(false);
    expect(`${r.stdout}`).not.toMatch(/checked=|passed/);
  }, 120_000);
  it('the runner exits 2 for a missing build', () => {
    const out = tmp();
    const r = run(fakeRepo(1_000_000, 2_000_000, ['packages/dsp-wasm/dist/manifest.json']), out);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('wasm and wasm-simd: not built');
    expect(existsSync(`${out}/fixtures-summary.json`)).toBe(false);
  }, 120_000);
});
