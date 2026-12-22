// Per-PR local mutation run on the src files changed against a base ref (report-only unless --enforce).
// usage: node research/mutation/changed.mjs [--base origin/develop] [--enforce]
import { execFileSync, spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const base = args.includes('--base') ? args[args.indexOf('--base') + 1] : 'origin/develop';
const changed = execFileSync('git', ['diff', '--name-only', '--diff-filter=AM', `${base}...HEAD`, '--', 'src'], { encoding: 'utf8' })
  .split('\n')
  .filter((f) => /^src\/.*\.ts$/u.test(f) && !f.endsWith('.d.ts') && !f.startsWith('src/private/'));
if (changed.length === 0) {
  console.log('no changed src files; nothing to mutate');
  process.exit(0);
}
console.log(`mutating ${changed.length} file(s): ${changed.join(', ')}`);
const run = (cmd, a) => spawnSync(cmd, a, { stdio: 'inherit', shell: process.platform === 'win32' });
const s = run('pnpm', ['exec', 'stryker', 'run', '--mutate', changed.join(',')]);
if (s.status !== 0) process.exit(s.status ?? 1);
const c = run('node', ['research/mutation/summarize.mjs', 'research/mutation/out/report.json', ...(args.includes('--enforce') ? ['--check'] : [])]);
process.exit(c.status ?? 0);
