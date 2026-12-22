/**
 * Own-noise floor and internal spurs from a terminated-input measurement table, and the measured frequency response.
 * Pure functions of the profile data. All interpolation is linear in dB.
 */
import type { FixedSpur, FrequencyResponseTable, OwnNoiseTable } from './types.js';

const ln10over10 = Math.LN10 / 10;
const lin = (db: number): number => Math.exp(db * ln10over10);
const db10 = (x: number): number => 10 * Math.log10(x);

/** A step is resolvable above the flat floor when its floor is at least this many dB above it (as in `levels.ts`). */
const RESOLVABLE_DB = 1.0;

/** Piecewise-linear interpolation with the end values held; `held` says the query was outside the table. */
export function interpolateHeld(xs: readonly number[], ys: readonly number[], x: number): { y: number; held: boolean } {
  const n = xs.length;
  if (x <= (xs[0] as number)) return { y: ys[0] as number, held: x < (xs[0] as number) };
  if (x >= (xs[n - 1] as number)) return { y: ys[n - 1] as number, held: x > (xs[n - 1] as number) };
  let i = 1;
  while (x > (xs[i] as number)) i++;
  const x0 = xs[i - 1] as number;
  const x1 = xs[i] as number;
  const t = (x - x0) / (x1 - x0);
  return { y: (ys[i - 1] as number) + t * ((ys[i] as number) - (ys[i - 1] as number)), held: false };
}

/**
 * Response of the chain at `mhz` relative to the table reference, dB. Held at the end values outside the measured
 * range, with `extrapolated` set.
 */
export function responseDbAt(table: FrequencyResponseTable, mhz: number): { db: number; extrapolated: boolean } {
  const r = interpolateHeld(table.mhz, table.db, mhz);
  return { db: r.y, extrapolated: r.held };
}

/** Excess of the measured floor over the flat floor at one frequency row, dBFS/Hz, as a function of measured gain. */
function excessAtRow(table: OwnNoiseTable, row: number, gainDb: number): number {
  const gs: number[] = [];
  const es: number[] = [];
  const floors = table.floorDbfsHz[row] as readonly number[];
  for (let k = 0; k < table.gainDb.length; k++) {
    const f = floors[k] as number;
    if (f - table.flatDbfsHz >= RESOLVABLE_DB) {
      gs.push(table.gainDb[k] as number);
      es.push(db10(lin(f) - lin(table.flatDbfsHz)));
    }
  }
  if (gs.length === 0) throw new RangeError('own-noise row never rises above the flat floor');
  const first = gs[0] as number;
  const last = gs[gs.length - 1] as number;
  // Below the lowest resolvable point the excess falls 1 dB per dB of gain (ASSUMED: tuner noise referred to the output).
  if (gainDb < first) return (es[0] as number) - (first - gainDb);
  if (gainDb > last) return (es[es.length - 1] as number) + (gainDb - last);
  return interpolateHeld(gs, es, gainDb).y;
}

/**
 * Gain-dependent floor at the output, dBFS/Hz (the total minus the converter's flat floor, in power), at a tuned
 * frequency and measured gain. `extrapolated` is true when the frequency is outside the measured rows.
 */
export function ownNoiseExcessDbfsHz(table: OwnNoiseTable, mhz: number, gainDb: number): { dbfsHz: number; extrapolated: boolean } {
  const ex = table.mhz.map((_, row) => excessAtRow(table, row, gainDb));
  const r = interpolateHeld(table.mhz, ex, mhz);
  return { dbfsHz: r.y, extrapolated: r.held };
}

/** Total output floor (excess plus the flat floor), dBFS/Hz. */
export function ownNoiseTotalDbfsHz(table: OwnNoiseTable, mhz: number, gainDb: number): { dbfsHz: number; extrapolated: boolean } {
  const e = ownNoiseExcessDbfsHz(table, mhz, gainDb);
  return { dbfsHz: db10(lin(e.dbfsHz) + lin(table.flatDbfsHz)), extrapolated: e.extrapolated };
}

/** Height of a spur over the floor at a measured gain, dB, or null when the spur is absent at that gain. */
export function spurHeightDb(spur: FixedSpur, gainDb: number): number | null {
  const pts = spur.heightOverFloorDb;
  const n = pts.length;
  const first = pts[0] as { gainDb: number; db: number };
  const last = pts[n - 1] as { gainDb: number; db: number };
  if (gainDb < first.gainDb) {
    if (spur.belowRange === 'absent') return null;
    if (spur.belowRange === 'hold' || n < 2) return first.db;
    const second = pts[1] as { gainDb: number; db: number };
    const h = first.db + ((second.db - first.db) / (second.gainDb - first.gainDb)) * (gainDb - first.gainDb);
    return h > 0 ? h : null;
  }
  if (gainDb > last.gainDb) {
    if (spur.aboveRange === 'absent') return null;
    if (spur.aboveRange === 'hold' || n < 2) return last.db;
    const prev = pts[n - 2] as { gainDb: number; db: number };
    const h = last.db + ((last.db - prev.db) / (last.gainDb - prev.gainDb)) * (gainDb - last.gainDb);
    return h > 0 ? h : null;
  }
  return interpolateHeld(
    pts.map((p) => p.gainDb),
    pts.map((p) => p.db),
    gainDb,
  ).y;
}

/**
 * Power of a fixed spur at the output, dBFS (0 dBFS = full-scale complex tone), or null when absent. The measured
 * height over the floor is a bin height: tone power = floor density x height x the measurement's noise bandwidth.
 */
export function spurPowerDbfs(table: OwnNoiseTable, spur: FixedSpur, gainDb: number): number | null {
  const h = spurHeightDb(spur, gainDb);
  if (h === null) return null;
  const floor = ownNoiseTotalDbfsHz(table, spur.rfHz / 1e6, gainDb).dbfsHz;
  return floor + h + db10(table.measurementEnbwHz);
}
