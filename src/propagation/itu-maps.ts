/**
 * ITU-R digital map lookups: spatial bilinear interpolation and exceedance-probability interpolation.
 *
 * rftk ships no ITU map data. The caller supplies each map as an {@link ItuMapGrid} (parsed from the ITU text files
 * with {@link parseItuMapText}, or with `readItuMapFile` from the node-only `@thkruz/rftk/itu-maps-node` subpath).
 *
 * - Spatial: the four surrounding grid points are combined by bilinear interpolation, the method that
 *   Recommendations ITU-R P.837-8 (Annex 1 step 3c and note 1), P.839-4 (recommends 2), P.840-9 (4.2.1 c and 4.2.2)
 *   and P.2145-0 (2.1 g and 2.2 f) cite as Annex 1 of Recommendation ITU-R P.1144.
 * - Statistical: between the two tabulated exceedance probabilities that bracket p, the value is interpolated on a
 *   linear value versus log10 p scale (P.840-9 4.2.1 d, P.2145-0 2.1 h).
 */
import { RftkDomainError, requireFinite } from '../core/validate';

/**
 * A regular latitude/longitude grid stored row-major: element (row, col) is `values[row * cols + col]`, at latitude
 * `latStartDeg + row * latStepDeg` and longitude `lonStartDeg + col * lonStepDeg`. Steps may be negative in latitude
 * (P.839-4 stores the north row first); the longitude step must be positive. Longitude is periodic with 360 degrees.
 */
export interface ItuMapGrid {
  readonly latStartDeg: number;
  readonly latStepDeg: number;
  readonly lonStartDeg: number;
  readonly lonStepDeg: number;
  readonly rows: number;
  readonly cols: number;
  readonly values: ArrayLike<number>;
}

const EDGE_TOLERANCE = 1e-9;

function validateGrid(grid: ItuMapGrid): void {
  if (!Number.isInteger(grid.rows) || !Number.isInteger(grid.cols) || grid.rows < 2 || grid.cols < 2) {
    throw new RftkDomainError(`grid needs at least 2 rows and 2 columns, got ${grid.rows} x ${grid.cols}`);
  }
  if (grid.values.length !== grid.rows * grid.cols) {
    throw new RftkDomainError(`grid has ${grid.values.length} values, expected rows * cols = ${grid.rows * grid.cols}`);
  }
  requireFinite('latStartDeg', grid.latStartDeg);
  requireFinite('lonStartDeg', grid.lonStartDeg);
  if (!Number.isFinite(grid.latStepDeg) || grid.latStepDeg === 0) {
    throw new RftkDomainError(`latStepDeg must be finite and non-zero, got ${grid.latStepDeg}`);
  }
  if (!Number.isFinite(grid.lonStepDeg) || !(grid.lonStepDeg > 0)) {
    throw new RftkDomainError(`lonStepDeg must be finite and > 0, got ${grid.lonStepDeg}`);
  }
}

/**
 * Reduce a longitude offset to [0, 360). An offset already in range is returned unchanged (exact); otherwise the
 * remainder is exact (`%` is exact in IEEE 754) and at most one rounding follows, from adding 360 to a negative remainder.
 */
function wrapLonOffset(offsetDeg: number): number {
  const r = offsetDeg % 360;
  if (r < 0) {
    const w = r + 360;
    return w >= 360 ? 0 : w; // a tiny negative remainder rounds to 360; that is the 0 degree edge
  }
  return r;
}

/**
 * Bilinear interpolation of a map at a location, from the four surrounding grid points, as specified by Annex 1 of
 * ITU-R P.1144 and cited by P.837-8, P.839-4, P.840-9 and P.2145-0. At a grid point the grid value is returned
 * unchanged. Longitude is taken modulo 360 degrees into the grid's own longitude span. A location outside the
 * latitude span, or outside the longitude span of a grid that does not cover 360 degrees, throws.
 *
 * @param grid map grid
 * @param latDeg latitude, degrees north
 * @param lonDeg longitude, degrees east (any value; reduced modulo 360)
 */
export function gridValueBilinearP1144(grid: ItuMapGrid, latDeg: number, lonDeg: number): number {
  validateGrid(grid);
  requireFinite('latDeg', latDeg);
  requireFinite('lonDeg', lonDeg);
  const rowF = (latDeg - grid.latStartDeg) / grid.latStepDeg;
  if (rowF < -EDGE_TOLERANCE || rowF > grid.rows - 1 + EDGE_TOLERANCE) {
    throw new RftkDomainError(`latDeg = ${latDeg} is outside the map latitude span`);
  }
  const lonRel = wrapLonOffset(lonDeg - grid.lonStartDeg);
  const colF = lonRel / grid.lonStepDeg;
  if (colF > grid.cols - 1 + EDGE_TOLERANCE) {
    throw new RftkDomainError(`lonDeg = ${lonDeg} is outside the map longitude span`);
  }
  const r0 = Math.min(Math.max(Math.floor(rowF), 0), grid.rows - 2);
  const c0 = Math.min(Math.max(Math.floor(colF), 0), grid.cols - 2);
  const fr = rowF - r0;
  const fc = colF - c0;
  const v = grid.values;
  const i00 = r0 * grid.cols + c0;
  const v00 = v[i00] as number;
  const v01 = v[i00 + 1] as number;
  const v10 = v[i00 + grid.cols] as number;
  const v11 = v[i00 + grid.cols + 1] as number;
  return v00 * (1 - fr) * (1 - fc) + v01 * (1 - fr) * fc + v10 * fr * (1 - fc) + v11 * fr * fc;
}

/** The four grid points surrounding a location and their bilinear weights (P.1144 Annex 1). */
export interface ItuGridCell {
  /** Indices into `grid.values` of the points (r0,c0), (r0,c0+1), (r0+1,c0), (r0+1,c0+1). */
  readonly indices: readonly [number, number, number, number];
  /** Bilinear weights of those points; they sum to 1. */
  readonly weights: readonly [number, number, number, number];
}

/**
 * The four surrounding grid points and weights used by {@link gridValueBilinearP1144}, for maps whose points need a
 * per-point correction before they are combined (ITU-R P.2145-0 2.1 step f before step g). Same domain rules as
 * {@link gridValueBilinearP1144}.
 */
export function gridCellP1144(grid: ItuMapGrid, latDeg: number, lonDeg: number): ItuGridCell {
  validateGrid(grid);
  requireFinite('latDeg', latDeg);
  requireFinite('lonDeg', lonDeg);
  const rowF = (latDeg - grid.latStartDeg) / grid.latStepDeg;
  if (rowF < -EDGE_TOLERANCE || rowF > grid.rows - 1 + EDGE_TOLERANCE) {
    throw new RftkDomainError(`latDeg = ${latDeg} is outside the map latitude span`);
  }
  const lonRel = wrapLonOffset(lonDeg - grid.lonStartDeg);
  const colF = lonRel / grid.lonStepDeg;
  if (colF > grid.cols - 1 + EDGE_TOLERANCE) {
    throw new RftkDomainError(`lonDeg = ${lonDeg} is outside the map longitude span`);
  }
  const r0 = Math.min(Math.max(Math.floor(rowF), 0), grid.rows - 2);
  const c0 = Math.min(Math.max(Math.floor(colF), 0), grid.cols - 2);
  const fr = rowF - r0;
  const fc = colF - c0;
  const i00 = r0 * grid.cols + c0;
  return {
    indices: [i00, i00 + 1, i00 + grid.cols, i00 + grid.cols + 1],
    weights: [(1 - fr) * (1 - fc), (1 - fr) * fc, fr * (1 - fc), fr * fc],
  };
}

/** One tabulated exceedance probability of a CCDF map set and its map. */
export interface ItuCcdfMapLevel {
  /** Exceedance probability of this map, percent. */
  readonly exceedancePercent: number;
  readonly grid: ItuMapGrid;
}

/**
 * Value of a map quantity at a location and exceedance probability p from a set of maps tabulated at fixed
 * probabilities: bilinear interpolation (P.1144 Annex 1) of the four surrounding grid points on the maps for the two
 * tabulated probabilities p_below and p_above that bracket p, then linear interpolation of the two values against
 * log10 p (ITU-R P.840-9 4.2.1 steps a to d; ITU-R P.2145-0 2.1 steps b, c, g and h without the height scaling of
 * steps d to f). When p equals a tabulated probability that map's value is returned. A p outside the tabulated
 * range throws: the Recommendations only define the method within the range of the maps.
 *
 * @param levels the maps, in any order, with their exceedance probabilities (percent, > 0)
 * @param percent exceedance probability to evaluate, percent
 * @param latDeg latitude, degrees north
 * @param lonDeg longitude, degrees east
 */
export function ccdfMapValueP840(levels: readonly ItuCcdfMapLevel[], percent: number, latDeg: number, lonDeg: number): number {
  requireFinite('percent', percent);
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
  const vAbove = gridValueBilinearP1144(above.grid, latDeg, lonDeg);
  if (percent === above.exceedancePercent) return vAbove;
  const vBelow = gridValueBilinearP1144(below.grid, latDeg, lonDeg);
  if (percent === below.exceedancePercent) return vBelow;
  const t =
    (Math.log10(percent) - Math.log10(below.exceedancePercent)) /
    (Math.log10(above.exceedancePercent) - Math.log10(below.exceedancePercent));
  return vBelow + t * (vAbove - vBelow);
}

/** Expected file layout of an ITU map text file. */
export interface ItuMapTextSpec {
  readonly latStartDeg: number;
  readonly latStepDeg: number;
  readonly lonStartDeg: number;
  readonly lonStepDeg: number;
  readonly rows: number;
  readonly cols: number;
}

/**
 * Parse an ITU map text file (rows on lines, values separated by spaces or tabs, as in the P.837-8, P.839-4, P.840-9
 * and P.2145-0 supplements) into a grid. Throws when the number of values differs from rows * cols or a value is not
 * a finite number.
 */
export function parseItuMapText(text: string, spec: ItuMapTextSpec): ItuMapGrid {
  const out = new Float64Array(spec.rows * spec.cols);
  let n = 0;
  let i = 0;
  const len = text.length;
  while (i < len) {
    while (i < len && text.charCodeAt(i) <= 32) i++;
    if (i >= len) break;
    const start = i;
    while (i < len && text.charCodeAt(i) > 32) i++;
    const x = Number(text.slice(start, i));
    if (!Number.isFinite(x)) throw new RftkDomainError(`map file value ${n + 1} is not a finite number: ${text.slice(start, i)}`);
    if (n >= out.length) throw new RftkDomainError(`map file holds more than rows * cols = ${out.length} values`);
    out[n++] = x;
  }
  if (n !== out.length) throw new RftkDomainError(`map file holds ${n} values, expected rows * cols = ${out.length}`);
  return { ...spec, values: out };
}
