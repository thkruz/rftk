/**
 * Node-only loaders for the ITU runtime coefficient tables. Kept out of the main entry point so the browser bundle does
 * not import `node:fs`. Import from `rftk/itu-tables-node`.
 *
 * rftk does not ship these tables and has no default location: the caller names the file they obtained from the
 * Recommendation (P.372-18 `Tmr_approx.txt`, P.676-13 Part 2 data file) or a JSON copy of it. Nothing is fetched.
 */
import { readFileSync } from 'node:fs';
import { type P372TmrTable, parseP372TmrTable } from '../link/p372-18-tmr-table';
import { type P676Part2KvTable, parseP676Part2KvTable } from '../propagation/p676-13-kv-table';

/** Read and parse the P.372-18 `Tmr_approx.txt` file (or JSON `{ "rows": [...] }`) at `path`. */
export function readP372TmrTable(path: string): P372TmrTable {
  return parseP372TmrTable(readFileSync(path, 'utf8'));
}

/** Read and parse the P.676-13 Part 2 K_V data file (or JSON `{ "rows": [...] }`) at `path`. */
export function readP676Part2KvTable(path: string): P676Part2KvTable {
  return parseP676Part2KvTable(readFileSync(path, 'utf8'));
}
