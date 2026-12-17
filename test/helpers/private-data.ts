/**
 * Access to the private validation data set (ITU runtime tables and validation inputs that are not published with rftk).
 *
 * Environment:
 * - `RFTK_PRIVATE_DATA`: directory holding the private data set. Unset means public mode: tests that need it skip.
 * - `RFTK_REQUIRE_PRIVATE=1`: an unset `RFTK_PRIVATE_DATA` is a failure instead of a skip (use in the private run).
 *
 * Every file is checked against the sha256 recorded here. A missing file or a hash mismatch throws, so a wrong or edited
 * data set fails the run instead of passing on different data. A skipped test is reported as skipped, never as passed.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Directory of the private data set, or undefined in public mode. Throws when it is required but unset. */
export function privateDataRoot(): string | undefined {
  const root = process.env.RFTK_PRIVATE_DATA;
  if (root) return root;
  if (process.env.RFTK_REQUIRE_PRIVATE === '1') throw new Error('RFTK_REQUIRE_PRIVATE=1 but RFTK_PRIVATE_DATA is not set');
  return undefined;
}

/** Read a file of the private data set and verify its sha256. Returns undefined in public mode. */
export function readPrivateFile(relativePath: string, sha256: string): string | undefined {
  const root = privateDataRoot();
  if (root === undefined) return undefined;
  const bytes = readFileSync(join(root, relativePath));
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== sha256) throw new Error(`private data ${relativePath}: sha256 ${actual} does not match the expected ${sha256}`);
  return bytes.toString('utf8');
}

/** Runtime tables in the private data set (JSON form; the schema is documented in docs/data-providers.md). */
export const PRIVATE_RUNTIME_TABLES = {
  p372Tmr: { path: 'runtime/p372-18-tmr.json', sha256: 'b462bb1dbbb994804fe585513b9662986dc1fb46d1f654bcb33451269eac3ccf' },
  p676Part2Kv: { path: 'runtime/p676-13-part2-kv.json', sha256: '0350e7facfa142734a76be3103bfbc8881d9efa0565500791200dfc7a975d242' },
} as const;

/** Text of a private runtime table, or undefined in public mode. */
export function privateRuntimeTableText(key: keyof typeof PRIVATE_RUNTIME_TABLES): string | undefined {
  const t = PRIVATE_RUNTIME_TABLES[key];
  return readPrivateFile(t.path, t.sha256);
}
