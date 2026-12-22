/**
 * Runtime data provider for the ITU-R P.676-13 (08/2022) Annex 2 Part 2 data file: coefficients a_v, b_v, c_v, d_v of
 * the water vapour coefficient K_V, section 2.3 equation 41. rftk does not ship the file. The caller obtains it (it is an
 * integral part of the Recommendation) and supplies it through {@link parseP676Part2KvTable} or the
 * `@thkruz/rftk/itu-tables-node` loader.
 *
 * Rows are `[f GHz, a_v, b_v, c_v, d_v]`, 1 to 350 GHz in 0.5 GHz steps (699 rows) in the published file.
 * The functions accept any strictly increasing frequency grid of at least two rows and reject frequencies outside it.
 */
import { type FrequencyCoefficientTable, type FrequencyTableSpec, parseFrequencyTable, validateFrequencyTable } from './frequency-table';

/** Parsed P.676-13 Part 2 K_V file. Row layout `[f, a_v, b_v, c_v, d_v]`. */
export type P676Part2KvTable = FrequencyCoefficientTable;

/** Layout of the P.676-13 Part 2 K_V table. */
export const P676_PART2_KV_TABLE_SPEC: FrequencyTableSpec = { name: 'P.676-13 Part 2 K_V', coefficientCount: 4 };

/** Parse the Part 2 data file (ITU text layout or JSON `{ "rows": [...] }`) into a {@link P676Part2KvTable}. */
export function parseP676Part2KvTable(text: string): P676Part2KvTable {
  return parseFrequencyTable(text, P676_PART2_KV_TABLE_SPEC);
}

/** Validate a table object built by the caller. Throws `RftkDomainError` naming the table. */
export function validateP676Part2KvTable(table: unknown): P676Part2KvTable {
  return validateFrequencyTable(table, P676_PART2_KV_TABLE_SPEC);
}
