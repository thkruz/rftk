import { PRIVATE_ABSENT, readPrivateFile } from '../../validation/lib/private-data';

export { PRIVATE_ABSENT, PRIVATE_SKIP_REASON, PrivateDataError, readPrivateFile, readPrivateJson } from '../../validation/lib/private-data';

// Runtime tables (supplied to the library as caller input) live in `runtime/*.json` of the private data set; their digests are
// recorded in validation/private-data.sha256.json like every other private file. Returns undefined in public mode.
const RUNTIME_TABLES = {
  p372Tmr: 'runtime/p372-18-tmr.json',
  p676Part2Kv: 'runtime/p676-13-part2-kv.json',
} as const;

export function privateRuntimeTableText(name: keyof typeof RUNTIME_TABLES): string | undefined {
  if (PRIVATE_ABSENT) return undefined;
  return readPrivateFile(RUNTIME_TABLES[name]).toString('utf8');
}
