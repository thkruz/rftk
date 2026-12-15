// Stale-artifact guard for `pnpm fixtures:dsp`. The wasm and addon builds in packages/dsp-wasm/dist and packages/dsp-node/dist are
// git-ignored build outputs. A run that scores an artifact older than the Rust it was built from reports metrics as missing and
// prints a misleading score (the 44/0/61 incident), so a stale or absent artifact is an error, never a score.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface Artifact {
  /** Label used in messages. */
  name: string;
  /** Built file(s); the oldest one decides. */
  files: string[];
  /** Directories (searched recursively) and files whose newest mtime is the source time. */
  sources: string[];
  /** Command that rebuilds it. */
  rebuild: string;
}

/** Newest mtime (ms) of any file under the given paths; skips target/, node_modules and dist. Returns 0 when nothing exists. */
export function newestMtime(paths: string[]): number {
  let newest = 0;
  const walk = (p: string): void => {
    if (!existsSync(p)) return;
    const st = statSync(p);
    if (st.isDirectory()) {
      for (const e of readdirSync(p)) {
        if (e === 'target' || e === 'target-simd' || e === 'node_modules' || e === 'dist' || e === '.git') continue;
        walk(join(p, e));
      }
    } else if (st.mtimeMs > newest) newest = st.mtimeMs;
  };
  for (const p of paths) walk(p);
  return newest;
}

/** One line per problem; an empty list means every artifact exists and is at least as new as its sources. */
export function findStaleArtifacts(artifacts: Artifact[]): string[] {
  const problems: string[] = [];
  for (const a of artifacts) {
    const missing = a.files.filter((f) => !existsSync(f));
    if (missing.length) {
      problems.push(`${a.name}: not built (missing ${missing.join(', ')}); run: ${a.rebuild}`);
      continue;
    }
    const built = Math.min(...a.files.map((f) => statSync(f).mtimeMs));
    const src = newestMtime(a.sources);
    if (src > built) {
      problems.push(
        `${a.name}: stale, built ${new Date(built).toISOString()} but sources changed ${new Date(src).toISOString()}; run: ${a.rebuild}`,
      );
    }
  }
  return problems;
}

/** The three build outputs `fixtures:dsp` scores, for a repo root ending in '/'. The core crate feeds all of them. */
export function fixtureArtifacts(root: string): Artifact[] {
  const core = [`${root}crates/rftk-dsp/src`, `${root}crates/rftk-dsp/Cargo.toml`];
  return [
    {
      name: 'wasm and wasm-simd',
      files: [
        `${root}packages/dsp-wasm/dist/manifest.json`,
        `${root}packages/dsp-wasm/dist/rftk-dsp.wasm`,
        `${root}packages/dsp-wasm/dist/rftk-dsp-simd.wasm`,
      ],
      sources: [...core, `${root}crates/rftk-dsp-wasm/src`, `${root}crates/rftk-dsp-wasm/Cargo.toml`],
      rebuild: 'node packages/dsp-wasm/scripts/build.mjs (or pnpm fixtures:dsp --rebuild)',
    },
    {
      name: 'native addon',
      files: [`${root}packages/dsp-node/dist/manifest.json`, `${root}packages/dsp-node/dist/rftk-dsp.node`],
      sources: [
        ...core,
        `${root}crates/rftk-dsp-node/src`,
        `${root}crates/rftk-dsp-node/Cargo.toml`,
        `${root}crates/rftk-dsp-node/build.rs`,
      ],
      rebuild: 'node packages/dsp-node/scripts/build.mjs (or pnpm fixtures:dsp --rebuild)',
    },
  ];
}
