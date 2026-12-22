// Builds crates/rftk-dsp-node (napi-rs, no JS CLI needed: a cdylib renamed to .node) into packages/dsp-node/dist and writes
// dist/manifest.json with the sha256. dist/ is git-ignored.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const crate = `${root}crates/rftk-dsp-node`;
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
mkdirSync(dist, { recursive: true });
const env = { ...process.env };
if (process.platform === 'win32') {
  env.RUSTUP_HOME ??= 'D:\\rust\\rustup';
  env.CARGO_HOME ??= 'D:\\rust\\cargo';
  env.PATH = `D:\\rust\\cargo\\bin;${env.PATH}`;
}
const sh = process.platform === 'win32';
const r = spawnSync('cargo', ['build', '--release', '--locked'], { cwd: crate, env, stdio: ['ignore', 'inherit', 'inherit'], shell: sh });
if (r.status !== 0) throw new Error(`cargo build failed (${r.status})`);
const lib =
  process.platform === 'win32' ? 'rftk_dsp_node.dll' : process.platform === 'darwin' ? 'librftk_dsp_node.dylib' : 'librftk_dsp_node.so';
copyFileSync(`${crate}/target/release/${lib}`, `${dist}rftk-dsp.node`);
const bytes = readFileSync(`${dist}rftk-dsp.node`);
const rustc = spawnSync('rustc', ['--version'], { env, encoding: 'utf8', shell: sh }).stdout.trim();
const manifest = {
  builtWith: rustc,
  platform: `${process.platform}-${process.arch}`,
  file: 'rftk-dsp.node',
  bytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
};
writeFileSync(`${dist}manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify(manifest));
