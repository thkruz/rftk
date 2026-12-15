// One command for the phase 1 DSP conformance case: Rust native runner and the TypeScript backend, same fixture.
//   pnpm conformance:dsp            (set RUSTUP_HOME / CARGO_HOME first if cargo is not on PATH)
//   pnpm conformance:dsp -- --regenerate   re-runs conformance/dsp/generate.py with PYTHON=<venv python> first
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixture = `${root}conformance/dsp/phase1-cases.json`;
const discontinuity = `${root}conformance/dsp/discontinuity-cases.json`;
const run = (cmd, args, cwd = root) => {
  console.log(`> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' && !/\.exe$/i.test(cmd) });
  return r.status ?? 1;
};
let failed = 0;
if (process.argv.includes('--regenerate')) {
  const py = process.env.PYTHON;
  if (!py || !existsSync(py)) {
    console.error('set PYTHON to the pinned venv interpreter to regenerate');
    process.exit(2);
  }
  failed += run(py, ['-I', 'conformance/dsp/generate.py']);
  failed += run(py, ['-I', 'conformance/dsp/discontinuity.py']);
}
failed += run('cargo', ['run', '--release', '-q', '--bin', 'rftk-conformance', '--', fixture], `${root}crates/rftk-dsp`);
failed += run('cargo', ['run', '--release', '-q', '--bin', 'rftk-conformance', '--', discontinuity], `${root}crates/rftk-dsp`);
failed += run('pnpm', ['exec', 'vitest', 'run', '--root', 'packages/dsp-types']);
failed += run('pnpm', ['exec', 'vitest', 'run', '--root', 'packages/dsp']);
failed += run('pnpm', ['exec', 'vitest', 'run', '--root', 'packages/iq-sources']);
console.log(failed === 0 ? 'DSP conformance: native Rust and TypeScript both pass' : 'DSP conformance: FAILED');
process.exit(failed === 0 ? 0 : 1);
