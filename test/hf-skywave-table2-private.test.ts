import { describe, expect, it } from 'vitest';
import { buildTable, checkEdges, checkMeans, checkSelection, checkZero, type LhCases, type TableCell } from './helpers/p533-lh';
import { PRIVATE_ABSENT, readPrivateJson } from './helpers/private-data';

// The printed Table 2 of ITU-R P.533-14 is third-party data kept outside the repository (docs/validation/PRIVATE-VALIDATION.md).
// These tests run the L_h selection against the 22 transcribed printed cells; every other cell of the table holds a marker
// that a correct lookup never returns.
describe.skipIf(PRIVATE_ABSENT)('ITU-R P.533-14 L_h lookup on the printed Table 2 cells (private data)', () => {
  const fx = (): { cells: TableCell[] } => readPrivateJson('test/fixtures/p533-14-table2-cells.json', { cells: [] });
  const cases = (): LhCases =>
    readPrivateJson('validation/reference/p533-hf-table2-private-reference.json', { points: [], edge: [], zero: [], means: [] });

  it('printed Table 2: 22 transcribed cells select the printed value (range class, season by geographic hemisphere, band by geomagnetic latitude, time wrap)', () => {
    expect(fx().cells.length).toBe(22);
    checkSelection(buildTable(fx().cells), cases());
  });

  it('printed Table 2: bin edges, equator as north, geographic and geomagnetic hemisphere disagreeing', () => {
    checkEdges(buildTable(fx().cells), cases());
  });

  it('printed Table 2: 0 dB below 42.5 deg geomagnetic latitude whatever the geographic latitude', () => {
    checkZero(buildTable(fx().cells), cases());
  });

  it('printed Table 2: mean over control points with one mid-path local time, points below 42.5 deg kept as 0 dB: relative 1e-14', () => {
    expect(checkMeans(buildTable(fx().cells), cases())).toBeGreaterThan(10);
  });
});
