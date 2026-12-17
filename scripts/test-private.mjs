// pnpm test:private: runs the full suite against the private validation data set and fails if any private test skipped.
import { spawnSync } from 'node:child_process';

if (!process.env.RFTK_PRIVATE_DATA) {
  console.error(
    'test:private needs RFTK_PRIVATE_DATA set to the private validation data directory (docs/validation/PRIVATE-VALIDATION.md)',
  );
  process.exit(2);
}
const r = spawnSync('pnpm', ['exec', 'vitest', 'run', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, RFTK_REQUIRE_PRIVATE: '1' },
});
process.exit(r.status ?? 1);
