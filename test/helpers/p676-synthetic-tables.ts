import { readFileSync } from 'node:fs';
import type { P676H0Table, P676LineTables } from '../../src';

/**
 * SYNTHETIC P.676-13 line and h0 tables (made-up numbers, not ITU data) and the expected values computed from them by
 * validation/reference/p676-line-synthetic.py in 40-digit arithmetic.
 */
export interface SyntheticP676Reference {
  oxygen: number[][];
  waterVapour: number[][];
  h0: number[][];
  specific: {
    f: number;
    p: number;
    T: number;
    rho: number;
    e: string;
    d: string;
    nppOxygen: string;
    nppWater: string;
    gammaO: string;
    gammaW: string;
  }[];
  annex2: {
    f: number;
    el: number;
    Ps: number;
    T: number;
    rho: number;
    dryPressure: string;
    gammaO: string;
    gammaW: string;
    hO: string;
    hW: string;
    oxygenZenith: string;
    waterZenith: string;
    attenuation: string;
  }[];
  statistical: {
    f: number;
    el: number;
    mean: number[];
    exceed: number[];
    gammaO: string;
    hO: string;
    zenith: string;
    attenuation: string;
  }[];
}

export const SYNTHETIC_P676 = JSON.parse(
  readFileSync(new URL('../../validation/reference/p676-line-synthetic-reference.json', import.meta.url), 'utf8'),
) as SyntheticP676Reference;

export const SYNTHETIC_LINES: P676LineTables = { oxygen: SYNTHETIC_P676.oxygen, waterVapour: SYNTHETIC_P676.waterVapour };
export const SYNTHETIC_H0: P676H0Table = { rows: SYNTHETIC_P676.h0 };
