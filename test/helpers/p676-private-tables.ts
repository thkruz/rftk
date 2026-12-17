import { type P676H0Table, type P676LineTables, parseP676H0Table, parseP676LineTables } from '../../src';
import { PRIVATE_ABSENT, privateRuntimeTableText } from './private-data';

/**
 * The real P.676-13 Annex 1 line tables and Annex 2 h0 coefficients, read from the private validation set.
 * In a public run (no RFTK_PRIVATE_DATA) these are placeholders that only the skipped private tests would use.
 */
export const PRIVATE_P676_LINES: P676LineTables = PRIVATE_ABSENT
  ? (undefined as unknown as P676LineTables)
  : parseP676LineTables(privateRuntimeTableText('p676Lines') as string);

export const PRIVATE_P676_H0: P676H0Table = PRIVATE_ABSENT
  ? (undefined as unknown as P676H0Table)
  : parseP676H0Table(privateRuntimeTableText('p676H0') as string);
