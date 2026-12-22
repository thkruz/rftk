/**
 * Mean annual rain height: ITU-R P.839-4 recommends 2, h_R = h_0 + 0.36 km.
 *
 * h_0 is the mean annual 0 C isotherm height above mean sea level from the P.839-4 digital map file (h0.txt in the
 * ITU supplement, bilinear interpolation of the four nearest grid points). {@link isothermHeightKmP839} does the lookup
 * on a caller-supplied grid; rftk ships no map data.
 */
import { requireFinite } from '../core/validate';
import { gridValueBilinearP1144, type ItuMapGrid } from './itu-maps';

/** Offset between the 0 C isotherm height and the rain height, km (P.839-4 recommends 2). */
const P839_RAIN_HEIGHT_OFFSET_KM = 0.36;

/** Rain height above mean sea level, km, from the mean annual 0 C isotherm height h_0, km. */
export function rainHeightKmP839(isothermHeightKm: number): number {
  requireFinite('isothermHeightKm', isothermHeightKm);
  return isothermHeightKm + P839_RAIN_HEIGHT_OFFSET_KM;
}

/**
 * Mean annual 0 C isotherm height above mean sea level, km, at a location: bilinear interpolation of the four closest
 * grid points of the P.839-4 map (h0.txt, 1.5 degree, latitude 90 to -90, longitude 0 to 360). Longitude may be given
 * as any value (reduced modulo 360).
 *
 * @param grid the h0.txt map as an {@link ItuMapGrid} (layout `P839_MAP_SPEC` in `@thkruz/rftk/itu-maps-node`)
 * @param latDeg latitude, degrees north
 * @param lonDeg longitude, degrees east
 */
export function isothermHeightKmP839(grid: ItuMapGrid, latDeg: number, lonDeg: number): number {
  return gridValueBilinearP1144(grid, latDeg, lonDeg);
}
