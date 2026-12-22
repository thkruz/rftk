/**
 * Runtime data provider for the ITU-R P.676-13 (08/2022) Annex 1 spectral line tables: Table 1 (oxygen, 44 lines
 * f0, a1..a6) and Table 2 (water vapour, 35 lines f0, b1..b6). rftk does not ship them. The caller obtains the tables
 * and supplies them as `lines` to every function that evaluates the line-by-line specific attenuation (Annex 1
 * equations 1 to 9), through {@link parseP676LineTables} or the `@thkruz/rftk/itu-tables-node` loader.
 *
 * The line tables are separate from the Annex 2 coefficient tables (`p676-13-h0-table.ts`, `p676-13-kv-table.ts`):
 * different schema, parser and argument. A caller of Annex 1 supplies only these; a statistical Annex 2 function that
 * also evaluates gamma_o (equation 33) supplies the line tables too, because that equation calls Annex 1.
 *
 * Accepted text formats:
 * 1. JSON `{ "oxygen": [[f0, a1..a6], ...], "waterVapour": [[f0, b1..b6], ...] }` (other members are ignored).
 * 2. For one table at a time ({@link parseP676OxygenLines}, {@link parseP676WaterVapourLines}): a header line followed by
 *    one comma- or whitespace-separated row per line, or JSON `{ "rows": [...] }` or a JSON array of rows.
 * Line order does not matter; lines are summed.
 */
import { RftkDomainError } from '../core/validate';

/** Rows of `[f0 GHz, c1, ..., c6]`: oxygen `a1..a6` (Table 1) or water vapour `b1..b6` (Table 2). */
export type P676LineRows = readonly (readonly number[])[];

/** The two Annex 1 spectral line tables. */
export interface P676LineTables {
  /** Table 1 rows `[f0, a1, a2, a3, a4, a5, a6]`. */
  readonly oxygen: P676LineRows;
  /** Table 2 rows `[f0, b1, b2, b3, b4, b5, b6]`. */
  readonly waterVapour: P676LineRows;
}

const OXYGEN_NAME = 'P.676-13 Annex 1 oxygen line';
const WATER_NAME = 'P.676-13 Annex 1 water vapour line';

function validateRows(rows: unknown, name: string): P676LineRows {
  if (!Array.isArray(rows) || rows.length < 1) throw new RftkDomainError(`${name} table needs an array of at least 1 row`);
  rows.forEach((row: unknown, i: number) => {
    if (!Array.isArray(row) || row.length !== 7) {
      throw new RftkDomainError(`${name} table row ${i} must have 7 numbers (line frequency plus 6 coefficients)`);
    }
    for (const v of row) {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new RftkDomainError(`${name} table row ${i} has a non-finite value`);
    }
    if (!((row[0] as number) > 0)) throw new RftkDomainError(`${name} table row ${i} line frequency must be positive`);
  });
  return rows as P676LineRows;
}

/**
 * Check both line tables: each an array of at least one row of 7 finite numbers with positive line frequency. Throws
 * {@link RftkDomainError} naming the missing or malformed table.
 */
export function validateP676LineTables(tables: unknown): P676LineTables {
  if (tables === undefined || tables === null) {
    throw new RftkDomainError(
      'P.676-13 Annex 1 line tables are required: supply them as `lines` (parse them with parseP676LineTables or read them with the @thkruz/rftk/itu-tables-node loader)',
    );
  }
  const t = tables as { oxygen?: unknown; waterVapour?: unknown };
  if (t.oxygen === undefined) throw new RftkDomainError('P.676-13 Annex 1 oxygen line table (Table 1) is required in `lines.oxygen`');
  if (t.waterVapour === undefined) {
    throw new RftkDomainError('P.676-13 Annex 1 water vapour line table (Table 2) is required in `lines.waterVapour`');
  }
  validateRows(t.oxygen, OXYGEN_NAME);
  validateRows(t.waterVapour, WATER_NAME);
  return tables as P676LineTables;
}

function parseRows(text: string, name: string): P676LineRows {
  if (typeof text !== 'string') throw new RftkDomainError(`${name} table text must be a string`);
  const trimmed = text.trim();
  let rows: unknown;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new RftkDomainError(`${name} table text is not valid JSON`);
    }
    rows = Array.isArray(parsed) ? parsed : (parsed as { rows?: unknown }).rows;
  } else {
    rows = trimmed
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '')
      .filter((line, i) => !(i === 0 && /^[A-Za-z]/.test(line.trim())))
      .map((line) =>
        line
          .trim()
          .split(/[\s,]+/)
          .map(Number),
      );
  }
  return validateRows(rows, name);
}

/** Parse the oxygen line table (Table 1) from text, see the module comment for the accepted layouts. */
export function parseP676OxygenLines(text: string): P676LineRows {
  return parseRows(text, OXYGEN_NAME);
}

/** Parse the water vapour line table (Table 2) from text, see the module comment for the accepted layouts. */
export function parseP676WaterVapourLines(text: string): P676LineRows {
  return parseRows(text, WATER_NAME);
}

/** Parse both tables from one JSON text `{ "oxygen": [...], "waterVapour": [...] }`. */
export function parseP676LineTables(text: string): P676LineTables {
  if (typeof text !== 'string') throw new RftkDomainError('P.676-13 Annex 1 line table text must be a string');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    throw new RftkDomainError('P.676-13 Annex 1 line table text is not valid JSON');
  }
  const t = (parsed ?? {}) as { oxygen?: unknown; waterVapour?: unknown };
  return validateP676LineTables({ oxygen: t.oxygen, waterVapour: t.waterVapour });
}
