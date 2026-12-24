/**
 * Runtime data provider for the ITU-R P.676-13 (08/2022) Annex 2 Part 1 coefficients a0, b0, c0, d0 of the oxygen
 * equivalent height h_o, section 1.1 equation 31. rftk does not ship them. The caller obtains the coefficient file (an
 * integral part of the Recommendation) and supplies it through {@link parseP676H0Table} or the `@thkruz/rftk/itu-tables-node`
 * loader. This is a coefficient table keyed by frequency, separate from the Annex 1 spectral line tables
 * (`p676-13-line-tables.ts`): an Annex 2 call supplies it as `h0Table`.
 *
 * Rows are `[f GHz, a0 km, b0 km/K, c0 km/hPa, d0 km/(g/m3)]`, 1 to 350.5 GHz in 0.5 GHz steps (700 rows) in the
 * published file. The functions accept any strictly increasing frequency grid of at least two rows and reject frequencies
 * outside it.
 */
import { type FrequencyCoefficientTable, type FrequencyTableSpec, parseFrequencyTable, validateFrequencyTable } from './frequency-table';

/** Parsed Part 1 h0 coefficient file. Row layout `[f, a0, b0, c0, d0]`. */
export type P676H0Table = FrequencyCoefficientTable;

/** Layout of the P.676-13 Annex 2 h0 coefficient table. */
export const P676_H0_TABLE_SPEC: FrequencyTableSpec = { name: 'P.676-13 Annex 2 h0 coefficient', coefficientCount: 4 };

/** Parse the h0 coefficient file (one row per line with an optional header line, or JSON `{ "rows": [...] }`). */
export function parseP676H0Table(text: string): P676H0Table {
  return parseFrequencyTable(text, P676_H0_TABLE_SPEC);
}

/** Validate a table object built by the caller. Throws `RftkDomainError` naming the table. */
export function validateP676H0Table(table: unknown): P676H0Table {
  return validateFrequencyTable(table, P676_H0_TABLE_SPEC);
}
