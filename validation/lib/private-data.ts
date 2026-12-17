/**
 * Access to the private ITU-derived validation data.
 *
 * The published-source regression data (workbook extracts, map extracts, copied table rows) is not part of this
 * repository. A test that needs it reads it from the directory named by the environment variable RFTK_PRIVATE_DATA,
 * using the same relative paths the files had in this repository.
 *
 * - Variable unset: `PRIVATE_ABSENT` is true, tests gated with `describe.skipIf(PRIVATE_ABSENT)` are skipped and one
 *   line says why. Nothing is read.
 * - Variable set: every file is read through `readPrivateFile`, which FAILS (never skips) when the file is missing or its
 *   SHA-256 differs from the digest recorded in validation/private-data.sha256.json. Digests are public, the data is not.
 * - RFTK_REQUIRE_PRIVATE=1 with the variable unset also fails: a release run must not skip private tests.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PRIVATE_DATA_ENV = 'RFTK_PRIVATE_DATA';
export const REQUIRE_PRIVATE_ENV = 'RFTK_REQUIRE_PRIVATE';

export class PrivateDataError extends Error {}

const dir = process.env[PRIVATE_DATA_ENV]?.trim() || undefined;
const required = process.env[REQUIRE_PRIVATE_ENV] === '1';
if (required && !dir) {
  throw new PrivateDataError(`${REQUIRE_PRIVATE_ENV}=1 but ${PRIVATE_DATA_ENV} is not set: private validation data is required`);
}

/** True when no private data directory is configured; gate private tests with `describe.skipIf(PRIVATE_ABSENT)`. */
export const PRIVATE_ABSENT = dir === undefined;
export const PRIVATE_SKIP_REASON = `private reference data not available (${PRIVATE_DATA_ENV} is not set); see docs/validation/PRIVATE-VALIDATION.md`;

let announced = false;
if (PRIVATE_ABSENT && !announced) {
  announced = true;
  console.warn(`[rftk] ${PRIVATE_SKIP_REASON}: tests that need it are skipped`);
}

let digests: Record<string, string> | undefined;
function recordedDigests(): Record<string, string> {
  if (!digests) {
    const doc = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'private-data.sha256.json'), 'utf8')) as {
      files: Record<string, string>;
    };
    digests = doc.files;
  }
  return digests;
}

const cache = new Map<string, Buffer>();

/** Bytes of a private file, after checking presence and SHA-256. Only call when `PRIVATE_ABSENT` is false. */
export function readPrivateFile(rel: string): Buffer {
  if (dir === undefined) throw new PrivateDataError(`${rel}: ${PRIVATE_SKIP_REASON}`);
  const hit = cache.get(rel);
  if (hit) return hit;
  const want = recordedDigests()[rel];
  if (!want) throw new PrivateDataError(`${rel}: no digest recorded in validation/private-data.sha256.json`);
  const path = join(dir, rel);
  if (!existsSync(path)) throw new PrivateDataError(`${rel}: missing from ${PRIVATE_DATA_ENV}`);
  const bytes = readFileSync(path);
  const got = createHash('sha256').update(bytes).digest('hex');
  if (got !== want) throw new PrivateDataError(`${rel}: sha256 ${got} differs from the recorded ${want}`);
  cache.set(rel, bytes);
  return bytes;
}

/** Parsed JSON of a private file. When private data is absent returns `whenAbsent` so that collection can continue. */
export function readPrivateJson<T>(rel: string, whenAbsent: T): T {
  if (PRIVATE_ABSENT) return whenAbsent;
  return JSON.parse(readPrivateFile(rel).toString('utf8')) as T;
}
