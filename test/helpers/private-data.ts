import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export { PRIVATE_ABSENT, PRIVATE_SKIP_REASON, PrivateDataError, readPrivateFile, readPrivateJson } from '../../validation/lib/private-data';

// Compatibility with the runtime-table access added on the Part B branch: tables live in `runtime/*.json` of the private data
// set and are verified against the hash recorded here. Returns undefined in public mode.
const RUNTIME_TABLES = {
  p372Tmr: { path: 'runtime/p372-18-tmr.json', sha256: 'b462bb1dbbb994804fe585513b9662986dc1fb46d1f654bcb33451269eac3ccf' },
  p676Part2Kv: { path: 'runtime/p676-13-part2-kv.json', sha256: '0350e7facfa142734a76be3103bfbc8881d9efa0565500791200dfc7a975d242' },
} as const;

export function privateRuntimeTableText(name: keyof typeof RUNTIME_TABLES): string | undefined {
  const root = process.env.RFTK_PRIVATE_DATA;
  if (!root) return undefined;
  const t = RUNTIME_TABLES[name];
  const bytes = readFileSync(join(root, t.path));
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== t.sha256) throw new Error(`private data ${t.path}: sha256 ${actual} does not match the expected ${t.sha256}`);
  return bytes.toString('utf8');
}
