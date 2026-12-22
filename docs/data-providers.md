# Runtime data providers

rftk ships mathematics, not ITU data files. Some methods sum or interpolate tables that are an integral part of the
Recommendation they come from. The tables are not in the package or the repository: the caller obtains them and supplies
them. There is no default table, no bundled copy and no network fetch. A call that needs a table and does not get one
throws `RftkDomainError` naming the table.

| Table | Used by | Argument | Parser | Node loader (`@thkruz/rftk/itu-tables-node`) |
| --- | --- | --- | --- | --- |
| ITU-R P.372-18 `Tmr_approx.txt` (a_t, b_t, c_t, d_t; equations 11 and 13) | `meanRadiatingTemperatureP372` (clear weather only) | `table: P372TmrTable` | `parseP372TmrTable(text)` | `readP372TmrTable(path)` |
| ITU-R P.676-13 Part 2 data file (a_v, b_v, c_v, d_v; Annex 2 eq. 41) | `waterVapourStatisticalAttenuationP676Annex2`, `slantPathGasAttenuationStatisticalP676Annex2` | `kvTable: P676Part2KvTable` | `parseP676Part2KvTable(text)` | `readP676Part2KvTable(path)` |
| ITU-R P.676-13 Annex 2 Part 1 data file (a0, b0, c0, d0; eq. 31) | `slantPathGasAttenuationP676Annex2`, `oxygenStatisticalAttenuationP676Annex2`, `slantPathGasAttenuationStatisticalP676Annex2` | `h0Table: P676H0Table` | `parseP676H0Table(text)` | `readP676H0Table(path)` |
| ITU-R P.676-13 Annex 1 Tables 1 and 2 (44 oxygen lines f0, a1..a6; 35 water vapour lines f0, b1..b6) | `specificGasAttenuationP676`, the Annex 1 slant path functions (`slantPathGasAttenuationP676Annex1`, `prepareSlantPathP676Annex1`, negative elevation), and every Annex 2 function that evaluates gamma_o or gamma_w | `lines: P676LineTables` | `parseP676LineTables(text)`, `parseP676OxygenLines(text)`, `parseP676WaterVapourLines(text)` | `readP676LineTables(path)`, `readP676LineTableFiles(oxygenPath, waterVapourPath)` |

The parsers are pure: they take text the caller already holds. The Node loaders only read the file at the path the caller
names, then call the parser. They live under `@thkruz/rftk/itu-tables-node` so that `node:fs` stays out of the browser bundle, the
same way `@thkruz/rftk/itu-maps-node` does for the map files.

## Schema

A table is `{ "rows": [[f, c1, c2, c3, c4], ...] }`, for both tables:

- `rows`: at least 2 rows, each of 5 finite numbers.
- Column 0 is frequency in GHz, strictly increasing from row to row. The grid need not be uniform. The published files use
  0.5 GHz steps (P.372-18: 1 to 200 GHz, 399 rows; P.676-13 Part 2: 1 to 350 GHz, 699 rows).
- Columns 1 to 4 are the coefficients in the order of the equation: `a_t [K], b_t, c_t [K/hPa], d_t [K m3/g]` and
  `a_v, b_v, c_v, d_v`.
- Other JSON members (`schema`, `source`, `columns`) are allowed and ignored.

The parsers accept either that JSON, or the ITU data file as published (one row per line, whitespace-separated numbers,
CRLF or LF, blank lines ignored). `validateP372TmrTable` and `validateP676Part2KvTable` check a table object built in code.

Coefficients are interpolated linearly in frequency between the two enclosing rows. A frequency outside the range the
supplied table covers throws; the table is never extrapolated. The methods' own frequency limits (1 to 200 GHz clear and
1 to 55 GHz rain for P.372-18, 1 to 350 GHz for P.676-13 Annex 2) are still checked first.

## Line tables (Annex 1) and coefficient tables (Annex 2)

The two kinds of P.676-13 data have different schemas and are separate arguments.

- Line tables: `lines = { oxygen: [[f0, a1..a6], ...], waterVapour: [[f0, b1..b6], ...] }`. At least one row each, 7 finite numbers
  per row, positive line frequency, any order (lines are summed). Text formats: JSON `{ "oxygen": [...], "waterVapour": [...] }`
  for both tables, or per table a header line plus comma- or whitespace-separated rows, or JSON `rows`. A caller of Annex 1
  supplies only `lines`.
- Coefficient tables (`h0Table`, `kvTable`): the frequency-keyed schema above (`{ "rows": [[f, c1..c4], ...] }`, strictly
  increasing frequency). A caller of the Annex 2 water vapour term alone (`waterVapourStatisticalAttenuationP676Annex2`) supplies
  only `kvTable`.
- The Annex 2 oxygen terms and the instantaneous Annex 2 method need both: gamma_o and gamma_w (eq. 30, 33, 36) are the
  Annex 1 line-by-line values, so those functions take `lines` as well as the coefficient table.

## Example

```ts
import { meanRadiatingTemperatureP372 } from '@thkruz/rftk';
import { readP372TmrTable } from '@thkruz/rftk/itu-tables-node';

const table = readP372TmrTable('/path/to/Tmr_approx.txt');
const tmr = meanRadiatingTemperatureP372({
  frequencyGHz: 20, surfaceTemperatureK: 288, surfacePressureHPa: 1013, surfaceWaterVapourGm3: 8,
  weather: 'clear', table,
});
```

## Tests

Public tests use small synthetic tables (made-up numbers, uneven grid) with expected values from
`validation/reference/frequency-table-synthetic.py`. The tests against the real data files run in the private validation
run (`RFTK_PRIVATE_DATA`, `RFTK_REQUIRE_PRIVATE=1`) and their matrix evidence is marked `"data": "private"`.
