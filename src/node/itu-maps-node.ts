/**
 * Node-only loader for ITU map text files. Kept out of the main entry point so the browser bundle does not import
 * `node:fs`. Import from `@thkruz/rftk/itu-maps-node`.
 *
 * rftk does not ship ITU map data: the caller points these functions at a directory of files they have obtained
 * from the ITU supplements of the Recommendations.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ItuMapGrid, type ItuMapTextSpec, parseItuMapText } from '../propagation/itu-maps';

/** Read and parse one ITU map text file. `directory` and `fileName` are joined. */
export function readItuMapFile(directory: string, fileName: string, spec: ItuMapTextSpec): ItuMapGrid {
  return parseItuMapText(readFileSync(join(directory, fileName), 'utf8'), spec);
}

/** Layout of the P.840-9 maps (Table 1 of the readme): 721 x 1441, -90 to 90 N, -180 to 180 E, 0.25 degree. */
export const P840_MAP_SPEC: ItuMapTextSpec = {
  latStartDeg: -90,
  latStepDeg: 0.25,
  lonStartDeg: -180,
  lonStepDeg: 0.25,
  rows: 721,
  cols: 1441,
};
/** Layout of the P.839-4 h0.txt map: 121 x 241, 90 to -90 N, 0 to 360 E, 1.5 degree. */
export const P839_MAP_SPEC: ItuMapTextSpec = { latStartDeg: 90, latStepDeg: -1.5, lonStartDeg: 0, lonStepDeg: 1.5, rows: 121, cols: 241 };
/** Layout of the P.837-8 R001.TXT map: 1441 x 2881, -90 to 90 N, -180 to 180 E, 0.125 degree. */
export const P837_R001_MAP_SPEC: ItuMapTextSpec = {
  latStartDeg: -90,
  latStepDeg: 0.125,
  lonStartDeg: -180,
  lonStepDeg: 0.125,
  rows: 1441,
  cols: 2881,
};
/** Layout of the P.837-8 MT_MonthNN.TXT maps: 722 x 1442, -90.125 to 90.125 N, -180.125 to 180.125 E, 0.25 degree. */
export const P837_MT_MAP_SPEC: ItuMapTextSpec = {
  latStartDeg: -90.125,
  latStepDeg: 0.25,
  lonStartDeg: -180.125,
  lonStepDeg: 0.25,
  rows: 722,
  cols: 1442,
};
/** Layout of the P.1510-1 T_Annual.TXT and T_Month01..12.TXT maps: 241 x 481, -90 to 90 N, -180 to 180 E, 0.75 degree, K. */
export const P1510_T_MAP_SPEC: ItuMapTextSpec = {
  latStartDeg: -90,
  latStepDeg: 0.75,
  lonStartDeg: -180,
  lonStepDeg: 0.75,
  rows: 241,
  cols: 481,
};

/** Exceedance probabilities of the P.840-9 L(p) annual maps, percent, with the file name stems L_<stem>.TXT. */
export const P840_ANNUAL_LEVELS: readonly { readonly percent: number; readonly file: string }[] = [
  [0.01, '001'],
  [0.02, '002'],
  [0.03, '003'],
  [0.05, '005'],
  [0.1, '01'],
  [0.2, '02'],
  [0.3, '03'],
  [0.5, '05'],
  [1, '1'],
  [2, '2'],
  [3, '3'],
  [5, '5'],
  [10, '10'],
  [20, '20'],
  [30, '30'],
  [50, '50'],
  [60, '60'],
  [70, '70'],
  [80, '80'],
  [90, '90'],
  [95, '95'],
  [99, '99'],
  [100, '100'],
].map(([percent, stem]) => ({ percent: percent as number, file: `L_${stem}.TXT` }));
