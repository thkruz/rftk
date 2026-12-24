/**
 * ITU-R P.2145-0 (08/2022) digital maps for gaseous attenuation: surface total pressure, surface temperature, surface
 * water vapour density and integrated water vapour content, as annual or monthly statistics.
 *
 * - Section 2.1 (steps b to h): the value exceeded for p % of the time at a location and height. Each of the four
 *   surrounding grid points of the two tabulated exceedance probabilities that bracket p is first scaled from the
 *   height of the grid point (Z_ground) to the height of the location with the scale-height map, then the scaled
 *   points are combined by P.1144 bilinear interpolation, then the two probabilities are interpolated on a linear
 *   value versus log10 p scale.
 * - Section 2.2 (steps b to f): the mean or standard deviation at a location and height, same scaling and bilinear
 *   interpolation without the exceedance step. The same section gives the Weibull scale and shape parameters of the
 *   integrated water vapour content (`surfaceWeibullWaterVapourP2145`).
 *
 * rftk ships no map data. The caller supplies the grids (`parseItuMapText`, or `readItuMapFile` from the node-only
 * `@thkruz/rftk/itu-maps-node` subpath) and the height of the location. The Recommendation takes that height from local data
 * or, if none is available, from ITU-R P.1511; neither choice is made here.
 */
import { RftkDomainError, requireFinite } from '../core/validate';
import { gridCellP1144, gridValueBilinearP1144, type ItuCcdfMapLevel, type ItuMapGrid } from './itu-maps';

/** The quantity a P.2145-0 map describes; selects the height-scaling relation of step f. */
export type P2145Quantity = 'pressure' | 'temperature' | 'waterVapourDensity' | 'integratedWaterVapour';

/** The two maps that every height scaling needs: the quantity's scale height and the topographic height Z_ground. */
export interface P2145ScalingMaps {
  /** psch (pressure, km), tsch (temperature, K/km) or vsch (water vapour density and integrated water vapour, km). */
  readonly scaleHeight: ItuMapGrid;
  /** Z_ground, surface height above mean sea level at the grid points, km. */
  readonly groundHeightKm: ItuMapGrid;
}

/**
 * P.2145-0 2.1 step f: scale the value X' of a grid point at height `gridHeightKm` to height `heightKm`.
 * Pressure, water vapour density and integrated water vapour: X = X' exp(-(alt - alt_i) / sch_i).
 * Temperature: X = X' + tsch_i (alt - alt_i).
 */
export function scaleToHeightP2145(
  quantity: P2145Quantity,
  valueAtGridPoint: number,
  scaleHeight: number,
  gridHeightKm: number,
  heightKm: number,
): number {
  const dz = heightKm - gridHeightKm;
  if (quantity === 'temperature') return valueAtGridPoint + scaleHeight * dz;
  return valueAtGridPoint * Math.exp(-dz / scaleHeight);
}

/** Scaled bilinear value of one map at the location (steps c to g of 2.1, steps b to f of 2.2). */
function scaledMapValue(
  quantity: P2145Quantity,
  grid: ItuMapGrid,
  maps: P2145ScalingMaps,
  heightKm: number,
  latDeg: number,
  lonDeg: number,
): number {
  const cell = gridCellP1144(grid, latDeg, lonDeg);
  const sch = gridCellP1144(maps.scaleHeight, latDeg, lonDeg);
  const zg = gridCellP1144(maps.groundHeightKm, latDeg, lonDeg);
  let sum = 0;
  for (let k = 0; k < 4; k++) {
    const x = grid.values[cell.indices[k] as number] as number;
    const s = maps.scaleHeight.values[sch.indices[k] as number] as number;
    const z = maps.groundHeightKm.values[zg.indices[k] as number] as number;
    sum += (cell.weights[k] as number) * scaleToHeightP2145(quantity, x, s, z, heightKm);
  }
  return sum;
}

/**
 * P.2145-0 2.2: mean (or standard deviation, Weibull parameter) of a surface quantity at a location and height from
 * the annual or monthly map `grid`. The four grid points are scaled to `heightKm` and combined by P.1144 bilinear
 * interpolation. The scale maps must share the grid layout of `grid`.
 *
 * @param heightKm height of the location above mean sea level, km (caller input: local data or P.1511)
 */
export function surfaceMeanP2145(
  quantity: P2145Quantity,
  grid: ItuMapGrid,
  maps: P2145ScalingMaps,
  heightKm: number,
  latDeg: number,
  lonDeg: number,
): number {
  requireFinite('heightKm', heightKm);
  return scaledMapValue(quantity, grid, maps, heightKm, latDeg, lonDeg);
}

/**
 * P.2145-0 2.1: value of a surface quantity exceeded for `percent` % of the time at a location and height, from the
 * set of CCDF maps `levels` (annual: 0.01 to 99 %; monthly: 0.1 to 99 %). When `percent` equals a tabulated
 * probability that map's scaled value is returned; otherwise the values of the two bracketing probabilities are
 * interpolated on a linear value versus log10 p scale (step h). A `percent` outside the tabulated range throws.
 *
 * @param heightKm height of the location above mean sea level, km (caller input: local data or P.1511)
 */
export function surfaceStatisticP2145(
  quantity: P2145Quantity,
  levels: readonly ItuCcdfMapLevel[],
  maps: P2145ScalingMaps,
  heightKm: number,
  percent: number,
  latDeg: number,
  lonDeg: number,
): number {
  requireFinite('percent', percent);
  requireFinite('heightKm', heightKm);
  if (levels.length === 0) throw new RftkDomainError('levels must hold at least one map');
  const sorted = [...levels].sort((a, b) => a.exceedancePercent - b.exceedancePercent);
  for (const l of sorted) {
    if (!(l.exceedancePercent > 0) || !Number.isFinite(l.exceedancePercent)) {
      throw new RftkDomainError(`exceedancePercent must be finite and > 0, got ${l.exceedancePercent}`);
    }
  }
  const first = sorted[0] as ItuCcdfMapLevel;
  const last = sorted[sorted.length - 1] as ItuCcdfMapLevel;
  if (!(percent >= first.exceedancePercent && percent <= last.exceedancePercent)) {
    throw new RftkDomainError(
      `percent = ${percent} is outside the tabulated range [${first.exceedancePercent}, ${last.exceedancePercent}] %`,
    );
  }
  let hi = sorted.findIndex((l) => l.exceedancePercent >= percent);
  if (hi === 0) hi = Math.min(1, sorted.length - 1);
  const above = sorted[hi] as ItuCcdfMapLevel;
  const below = sorted[hi - 1] ?? above;
  if (percent === above.exceedancePercent) return scaledMapValue(quantity, above.grid, maps, heightKm, latDeg, lonDeg);
  if (percent === below.exceedancePercent) return scaledMapValue(quantity, below.grid, maps, heightKm, latDeg, lonDeg);
  const xAbove = scaledMapValue(quantity, above.grid, maps, heightKm, latDeg, lonDeg);
  const xBelow = scaledMapValue(quantity, below.grid, maps, heightKm, latDeg, lonDeg);
  const t =
    (Math.log10(percent) - Math.log10(below.exceedancePercent)) /
    (Math.log10(above.exceedancePercent) - Math.log10(below.exceedancePercent));
  return xBelow + t * (xAbove - xBelow);
}

/** Weibull parameters of the integrated water vapour content at a location (P.2145-0 section 2.2). */
export interface P2145WeibullWaterVapour {
  /** lambda_V, kg/m2, scaled to the location height. */
  scaleKgM2: number;
  /** k_V, dimensionless, not height-scaled. */
  shape: number;
}

/**
 * P.2145-0 2.2 steps b to f for the Weibull water vapour parameters (maps lambdaV.TXT and kV.TXT of Weibull_Annual.zip).
 * The scale parameter lambda_V of each of the four grid points is scaled to the location height like the integrated water
 * vapour content, X = X' exp(-(alt - alt_i) / vsch_i), before the P.1144 bilinear interpolation. The shape parameter k_V
 * is interpolated unscaled (X_i = X_i'). No frequency or reference-height conversion is applied. `maps.scaleHeight` is the
 * vsch map and `maps.groundHeightKm` the Z_ground map; both share the grid layout of the Weibull maps.
 *
 * @param heightKm height of the location above mean sea level, km (caller input: local data or P.1511)
 */
export function surfaceWeibullWaterVapourP2145(
  scaleGrid: ItuMapGrid,
  shapeGrid: ItuMapGrid,
  maps: P2145ScalingMaps,
  heightKm: number,
  latDeg: number,
  lonDeg: number,
): P2145WeibullWaterVapour {
  requireFinite('heightKm', heightKm);
  return {
    scaleKgM2: scaledMapValue('integratedWaterVapour', scaleGrid, maps, heightKm, latDeg, lonDeg),
    shape: gridValueBilinearP1144(shapeGrid, latDeg, lonDeg),
  };
}
