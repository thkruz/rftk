/**
 * Runtime data provider for the ITU-R P.372-18 data file `Tmr_approx.txt`: coefficients a_t, b_t, c_t, d_t of the mean
 * radiating temperature regression, equations (11) and (13). rftk does not ship the file. The caller obtains it (it is an
 * integral part of the Recommendation) and supplies it through {@link parseP372TmrTable} or the `@thkruz/rftk/itu-tables-node`
 * loader.
 *
 * Rows are `[f GHz, a_t K, b_t, c_t K/hPa, d_t K m^3/g]`, 1 to 200 GHz in 0.5 GHz steps (399 rows) in the published file.
 * The functions accept any strictly increasing frequency grid of at least two rows and reject frequencies outside it.
 */
import {
  type FrequencyCoefficientTable,
  type FrequencyTableSpec,
  parseFrequencyTable,
  validateFrequencyTable,
} from '../propagation/frequency-table';

/** Parsed `Tmr_approx.txt`. Row layout `[f, a_t, b_t, c_t, d_t]`. */
export type P372TmrTable = FrequencyCoefficientTable;

/** Layout of the P.372-18 `Tmr_approx.txt` table. */
export const P372_TMR_TABLE_SPEC: FrequencyTableSpec = { name: 'P.372-18 Tmr_approx', coefficientCount: 4 };

/** Parse `Tmr_approx.txt` (ITU text layout or JSON `{ "rows": [...] }`) into a {@link P372TmrTable}. */
export function parseP372TmrTable(text: string): P372TmrTable {
  return parseFrequencyTable(text, P372_TMR_TABLE_SPEC);
}

/** Validate a table object built by the caller. Throws `RftkDomainError` naming the table. */
export function validateP372TmrTable(table: unknown): P372TmrTable {
  return validateFrequencyTable(table, P372_TMR_TABLE_SPEC);
}
