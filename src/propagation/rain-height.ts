/**
 * Mean annual rain height: ITU-R P.839-4 recommends 2, h_R = h_0 + 0.36 km.
 *
 * h_0 is the mean annual 0 C isotherm height above mean sea level from the P.839-4 digital map file (H0.txt in the
 * ITU supplement, bilinear interpolation of the four nearest grid points). The map lookup is not implemented;
 * h_0 is a caller input.
 */
import { requireFinite } from '../core/validate';

/** Offset between the 0 C isotherm height and the rain height, km (P.839-4 recommends 2). */
const P839_RAIN_HEIGHT_OFFSET_KM = 0.36;

/** Rain height above mean sea level, km, from the mean annual 0 C isotherm height h_0, km. */
export function rainHeightKmP839(isothermHeightKm: number): number {
  requireFinite('isothermHeightKm', isothermHeightKm);
  return isothermHeightKm + P839_RAIN_HEIGHT_OFFSET_KM;
}
