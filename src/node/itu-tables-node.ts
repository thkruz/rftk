/**
 * Node-only loaders for the ITU runtime coefficient tables. Kept out of the main entry point so the browser bundle does
 * not import `node:fs`. Import from `@thkruz/rftk/itu-tables-node`.
 *
 * rftk does not ship these tables and has no default location: the caller names the file they obtained from the
 * Recommendation (P.372-18 `Tmr_approx.txt`, P.676-13 Part 2 data file, P.676-13 Annex 1 line tables and Annex 2 h0 file) or a JSON copy of it. Nothing is fetched.
 */
import { readFileSync } from 'node:fs';
import { type P372TmrTable, parseP372TmrTable } from '../link/p372-18-tmr-table';
import { type P676H0Table, parseP676H0Table } from '../propagation/p676-13-h0-table';
import { type P676Part2KvTable, parseP676Part2KvTable } from '../propagation/p676-13-kv-table';
import {
  type P676LineRows,
  type P676LineTables,
  parseP676LineTables,
  parseP676OxygenLines,
  parseP676WaterVapourLines,
} from '../propagation/p676-13-line-tables';

/** Read and parse the P.372-18 `Tmr_approx.txt` file (or JSON `{ "rows": [...] }`) at `path`. */
export function readP372TmrTable(path: string): P372TmrTable {
  return parseP372TmrTable(readFileSync(path, 'utf8'));
}

/** Read and parse the P.676-13 Part 2 K_V data file (or JSON `{ "rows": [...] }`) at `path`. */
export function readP676Part2KvTable(path: string): P676Part2KvTable {
  return parseP676Part2KvTable(readFileSync(path, 'utf8'));
}

/** Read and parse the P.676-13 Annex 2 Part 1 h0 coefficient file (or JSON `{ "rows": [...] }`) at `path`. */
export function readP676H0Table(path: string): P676H0Table {
  return parseP676H0Table(readFileSync(path, 'utf8'));
}

/** Read and parse both P.676-13 Annex 1 line tables from one JSON file `{ "oxygen": [...], "waterVapour": [...] }`. */
export function readP676LineTables(path: string): P676LineTables {
  return parseP676LineTables(readFileSync(path, 'utf8'));
}

/** Read the oxygen (Table 1) and water vapour (Table 2) line tables from two separate files and combine them. */
export function readP676LineTableFiles(oxygenPath: string, waterVapourPath: string): P676LineTables {
  const oxygen: P676LineRows = parseP676OxygenLines(readFileSync(oxygenPath, 'utf8'));
  const waterVapour: P676LineRows = parseP676WaterVapourLines(readFileSync(waterVapourPath, 'utf8'));
  return { oxygen, waterVapour };
}
