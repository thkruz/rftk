/**
 * Annual and monthly mean surface temperature at 2 m above the surface of the Earth: Recommendation ITU-R P.1510-1,
 * Annex 1. The temperature at a location is the bilinear interpolation of the four surrounding points of the
 * digital map (P.1510-1 Annex 1 steps a to c, citing Annex 1 paragraph 1b of Recommendation ITU-R P.1144).
 *
 * rftk ships no map data: the caller supplies the grid, parsed from T_Annual.TXT or T_MonthNN.TXT with
 * `readItuMapFile` and `P1510_T_MAP_SPEC` from `@thkruz/rftk/itu-maps-node`.
 */
import { gridValueBilinearP1144, type ItuMapGrid } from './itu-maps';

/**
 * Mean surface temperature T (K) at a location from one P.1510-1 map (T_Annual.TXT for the annual mean, or one of
 * T_Month01.TXT to T_Month12.TXT for a monthly mean). Call once per month with that month's grid. The P.837-8 monthly
 * rain-rate model takes degrees Celsius: subtract 273.15.
 *
 * @param grid one P.1510-1 map (241 x 481, -90 to 90 N, -180 to 180 E, 0.75 degree; layout `P1510_T_MAP_SPEC`)
 * @param latDeg latitude, degrees north
 * @param lonDeg longitude, degrees east (reduced modulo 360)
 */
export function surfaceTemperatureMapValueP1510(grid: ItuMapGrid, latDeg: number, lonDeg: number): number {
  return gridValueBilinearP1144(grid, latDeg, lonDeg);
}
