// Builds the scalar and simd128 WASM from crates/rftk-dsp-wasm into packages/dsp-wasm/dist and writes dist/manifest.json
// (sha256 per artifact + toolchain). dist/ is git-ignored; run this instead of committing binaries.
// Needs RUSTUP_HOME / CARGO_HOME / PATH for cargo, as for the rest of the Rust work (see crates/rftk-dsp/README.md).

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const crate = `${root}crates/rftk-dsp-wasm`;
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
mkdirSync(dist, { recursive: true });
const env0 = { ...process.env };
if (process.platform === 'win32') {
  env0.RUSTUP_HOME ??= 'D:\\rust\\rustup';
  env0.CARGO_HOME ??= 'D:\\rust\\cargo';
  env0.PATH = `D:\\rust\\cargo\\bin;${env0.PATH}`;
}

function cargo(args, extra) {
  const r = spawnSync('cargo', args, {
    cwd: crate,
    env: { ...env0, ...extra },
    stdio: ['ignore', 'inherit', 'inherit'],
    shell: process.platform === 'win32',
  });
  if (r.status !== 0) throw new Error(`cargo ${args.join(' ')} failed (${r.status})`);
}
const builds = [
  {
    id: 'wasm',
    file: 'rftk-dsp.wasm',
    args: ['build', '--release', '--target', 'wasm32-unknown-unknown', '--locked'],
    env: { RUSTFLAGS: '' },
    out: `${crate}/target/wasm32-unknown-unknown/release/rftk_dsp_wasm.wasm`,
  },
  {
    id: 'wasm-simd',
    file: 'rftk-dsp-simd.wasm',
    args: ['build', '--release', '--target', 'wasm32-unknown-unknown', '--features', 'simd', '--target-dir', 'target-simd', '--locked'],
    env: { RUSTFLAGS: '-C target-feature=+simd128' },
    out: `${crate}/target-simd/wasm32-unknown-unknown/release/rftk_dsp_wasm.wasm`,
  },
];
const rustc = spawnSync('rustc', ['--version'], { env: env0, encoding: 'utf8', shell: process.platform === 'win32' }).stdout.trim();
const manifest = { builtWith: rustc, artifacts: {} };
for (const b of builds) {
  cargo(b.args, b.env);
  copyFileSync(b.out, `${dist}${b.file}`);
  const bytes = readFileSync(`${dist}${b.file}`);
  manifest.artifacts[b.id] = { file: b.file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}
writeFileSync(`${dist}manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify(manifest.artifacts));
