/**
 * Frequency-keyed coefficient tables supplied by the caller (runtime data provider).
 *
 * rftk does not ship the ITU coefficient data files that some methods interpolate at run time (the P.372-18
 * `Tmr_approx.txt` file and the P.676-13 Part 2 `K_V` file). The caller obtains them and hands them to the functions
 * that need them, either as a parsed {@link FrequencyCoefficientTable} or as text through {@link parseFrequencyTable}.
 * `@thkruz/rftk/itu-tables-node` reads a table from a file path the caller names. There is no default table and nothing is
 * fetched.
 *
 * Accepted text formats (one table per text):
 * 1. The ITU data file as published: one row per line, whitespace- or comma-separated numbers, frequency first, with an
 *    optional header line that starts with a letter.
 * 2. JSON `{ "rows": [[f, c1, ..., cn], ...] }`. Other members (`schema`, `source`, `columns`) are allowed and ignored.
 */
import { RftkDomainError } from '../core/validate';

/** Rows of `[f GHz, c1, ..., cn]`, strictly increasing in frequency. All rows have the same length. */
export interface FrequencyCoefficientTable {
  readonly rows: readonly (readonly number[])[];
}

/** Layout a table must have: its name for error messages and the number of coefficient columns after frequency. */
export interface FrequencyTableSpec {
  /** Table name used in error messages, for example `P.372-18 Tmr_approx`. */
  readonly name: string;
  /** Coefficient columns after the frequency column. */
  readonly coefficientCount: number;
}

/**
 * Check a table against a layout: an array of at least two rows, each of `1 + coefficientCount` finite numbers, with
 * strictly increasing frequency. Throws {@link RftkDomainError} naming the table.
 */
export function validateFrequencyTable(table: unknown, spec: FrequencyTableSpec): FrequencyCoefficientTable {
  const { name, coefficientCount } = spec;
  if (table === undefined || table === null) {
    throw new RftkDomainError(
      `${name} table is required: supply it (parse the data file with parseFrequencyTable or read it with the @thkruz/rftk/itu-tables-node loader)`,
    );
  }
  const rows = (table as { rows?: unknown }).rows;
  if (!Array.isArray(rows) || rows.length < 2) throw new RftkDomainError(`${name} table needs a 'rows' array of at least 2 rows`);
  let previous = Number.NEGATIVE_INFINITY;
  rows.forEach((row: unknown, i: number) => {
    if (!Array.isArray(row) || row.length !== 1 + coefficientCount) {
      throw new RftkDomainError(
        `${name} table row ${i} must have ${1 + coefficientCount} numbers (frequency plus ${coefficientCount} coefficients)`,
      );
    }
    for (const v of row) {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new RftkDomainError(`${name} table row ${i} has a non-finite value`);
    }
    if (!((row[0] as number) > previous)) throw new RftkDomainError(`${name} table frequencies must be strictly increasing (row ${i})`);
    previous = row[0] as number;
  });
  return table as FrequencyCoefficientTable;
}

/** Parse table text (ITU data file or JSON, see the module comment) and validate it against `spec`. */
export function parseFrequencyTable(text: string, spec: FrequencyTableSpec): FrequencyCoefficientTable {
  if (typeof text !== 'string') throw new RftkDomainError(`${spec.name} table text must be a string`);
  const trimmed = text.trim();
  let rows: number[][];
  if (trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new RftkDomainError(`${spec.name} table text is not valid JSON`);
    }
    rows = (parsed as { rows: number[][] }).rows;
  } else {
    rows = trimmed
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '')
      .filter((line, i) => !(i === 0 && /^[A-Za-z]/.test(line.trim()))) // optional header line, e.g. "f, a0, b0, c0, d0"
      .map((line) =>
        line
          .trim()
          .split(/[\s,]+/)
          .map(Number),
      );
  }
  return validateFrequencyTable({ rows }, spec);
}

/**
 * Linear interpolation of the coefficients of a validated table at frequency `f`, between the two rows that enclose it.
 * Throws {@link RftkDomainError} when `f` is outside the frequency range the table covers (no extrapolation).
 */
export function interpolateFrequencyTable(table: FrequencyCoefficientTable, f: number, spec: FrequencyTableSpec): number[] {
  const rows = table.rows;
  const first = rows[0] as readonly number[];
  const last = rows[rows.length - 1] as readonly number[];
  if (!(f >= (first[0] as number) && f <= (last[0] as number))) {
    throw new RftkDomainError(
      `frequency ${f} GHz is outside the ${first[0]} to ${last[0]} GHz range covered by the supplied ${spec.name} table`,
    );
  }
  let lo = 0;
  let hi = rows.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((rows[mid] as readonly number[])[0]! <= f) lo = mid;
    else hi = mid;
  }
  const a = rows[lo] as readonly number[];
  const b = rows[hi] as readonly number[];
  const w = (f - (a[0] as number)) / ((b[0] as number) - (a[0] as number));
  const out: number[] = [];
  for (let k = 1; k <= spec.coefficientCount; k++) out.push((a[k] as number) + w * ((b[k] as number) - (a[k] as number)));
  return out;
}
