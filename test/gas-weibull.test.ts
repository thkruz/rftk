import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type ItuMapGrid,
  type P676Part2KvTable,
  parseP676Part2KvTable,
  RftkDomainError,
  surfaceWeibullWaterVapourP2145,
  waterVapourWeibullAttenuationP676Annex2,
} from '../src/index';
import { PRIVATE_ABSENT, readPrivateJson } from '../validation/lib/private-data';
import { privateRuntimeTableText } from './helpers/private-data';

// Public tests: synthetic maps and coefficients with expected values from validation/reference/p676-weibull-synthetic.py
// (40-digit mpmath, written from P.2145-0 section 2.2 steps e-f and P.676-13 Annex 2 eq 42-43; no ITU values).
// Private tests: SG3 ValEx rev 8.3.1, sheet "P.2145 CLIMATIC_MAPS_GAS_ATT" case 2 (79 locations, 2 x 2 cells of the P.2145-0
// Weibull_Annual maps, built by validation/scripts/extract_p2145_weibull_tiles.py) and sheet "P.676-13 A_Gas_A2_Weib" (11 rows).
const synth = JSON.parse(
  readFileSync(new URL('../validation/reference/p676-weibull-synthetic-reference.json', import.meta.url), 'utf8'),
) as {
  kvRows: number[][];
  mapCases: {
    latStartDeg: number;
    lonStartDeg: number;
    lat: number;
    lon: number;
    heightKm: number;
    scale: number[];
    shape: number[];
    scaleHeightKm: number[];
    groundHeightKm: number[];
    expectedScale: string;
    expectedShape: string;
    wrongShapeScaled: string;
    wrongScaleUnscaled: string;
  }[];
  attenuationCases: {
    frequencyGHz: number;
    elevationDeg: number;
    mean: { pressureHPa: number; temperatureK: number; waterVapourDensityGm3: number };
    percent: number;
    weibullScaleKgM2: number;
    weibullShape: number;
    kv: string;
    integratedWaterVapour: string;
    zenithDb: string;
    attenuationDb: string;
  }[];
};
const SYNTH_KV: P676Part2KvTable = { rows: synth.kvRows };
const grid = (latStartDeg: number, lonStartDeg: number, values: number[]): ItuMapGrid => ({
  latStartDeg,
  latStepDeg: 0.25,
  lonStartDeg,
  lonStepDeg: 0.25,
  rows: 2,
  cols: 2,
  values,
});
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

// Public synthetic eq 42-43: double-precision arithmetic against 40-digit values, bound 1e-13 as in the neighbouring Annex 2
// statistical tests. Public synthetic maps: 1e-12, because gridCellP1144 wraps the longitude offset as ((x % 360) + 360) % 360,
// which adds up to 1e-13 (cells) of rounding to the bilinear weight (observed 4.1e-13 worst relative error on lambda_V).
const TOL_PUBLIC = 1e-13;
const TOL_PUBLIC_MAP = 1e-12;

describe('P.2145-0 section 2.2 Weibull water vapour maps and P.676-13 Annex 2 section 2.4 (eq 42-43)', () => {
  it('scales lambda_V by vsch and leaves k_V unscaled before bilinear interpolation (synthetic maps, 30 cells)', () => {
    let worstScale = 0;
    let worstShape = 0;
    for (const c of synth.mapCases) {
      const r = surfaceWeibullWaterVapourP2145(
        grid(c.latStartDeg, c.lonStartDeg, c.scale),
        grid(c.latStartDeg, c.lonStartDeg, c.shape),
        {
          scaleHeight: grid(c.latStartDeg, c.lonStartDeg, c.scaleHeightKm),
          groundHeightKm: grid(c.latStartDeg, c.lonStartDeg, c.groundHeightKm),
        },
        c.heightKm,
        c.lat,
        c.lon,
      );
      worstScale = Math.max(worstScale, rel(r.scaleKgM2, Number(c.expectedScale)));
      worstShape = Math.max(worstShape, rel(r.shape, Number(c.expectedShape)));
    }
    expect(worstScale).toBeLessThan(TOL_PUBLIC_MAP);
    expect(worstShape).toBeLessThan(TOL_PUBLIC_MAP);
    const differing = synth.mapCases.filter((c) => rel(Number(c.expectedScale), Number(c.wrongScaleUnscaled)) > 1e-3).length;
    expect(differing).toBeGreaterThan(20);
    expect(synth.mapCases.filter((c) => rel(Number(c.expectedShape), Number(c.wrongShapeScaled)) > 1e-3).length).toBeGreaterThan(20);
  });

  it('eq 42-43 matches the 40-digit reference (synthetic K_V rows, 40 cases including p = 100)', () => {
    let worst = 0;
    for (const c of synth.attenuationCases) {
      const r = waterVapourWeibullAttenuationP676Annex2({ ...c, kvTable: SYNTH_KV });
      worst = Math.max(
        worst,
        rel(r.kv, Number(c.kv)),
        rel(r.zenithDb, Number(c.zenithDb)) || 0,
        rel(r.attenuationDb, Number(c.attenuationDb)) || 0,
      );
      if (c.percent === 100) expect(r.attenuationDb).toBe(0);
    }
    expect(worst).toBeLessThan(TOL_PUBLIC);
  });

  it('rejects p outside (0, 100], non-positive Weibull parameters and out-of-range elevation (eq 42)', () => {
    const base = { ...(synth.attenuationCases[0] as (typeof synth.attenuationCases)[number]), percent: 1, kvTable: SYNTH_KV };
    expect(() => waterVapourWeibullAttenuationP676Annex2({ ...base, percent: 0 })).toThrow(RftkDomainError);
    expect(() => waterVapourWeibullAttenuationP676Annex2({ ...base, percent: 100.5 })).toThrow(RftkDomainError);
    expect(() => waterVapourWeibullAttenuationP676Annex2({ ...base, weibullScaleKgM2: 0 })).toThrow(RftkDomainError);
    expect(() => waterVapourWeibullAttenuationP676Annex2({ ...base, weibullShape: -1 })).toThrow(RftkDomainError);
    expect(() => waterVapourWeibullAttenuationP676Annex2({ ...base, elevationDeg: 4 })).toThrow(RftkDomainError);
  });

  // ---- private ValEx rev 8.3.1 ----
  interface Site {
    lat: number;
    lon: number;
    latStartDeg: number;
    lonStartDeg: number;
    groundHeightKm: number[];
    scaleHeightKm: number[];
    shape: number[];
    scale: number[];
  }
  interface MapCase {
    sheetRow: number;
    lat: number;
    lon: number;
    heightKm: number;
    expected: { shape: number; scale: number };
  }
  const maps = readPrivateJson<{ sites: Site[]; cases: MapCase[]; mapValueCount: number }>(
    'validation/fixtures/itu-maps/p2145-0-weibull-tiles.json',
    { sites: [], cases: [], mapValueCount: 0 },
  );
  interface Row {
    sourceRow: number;
    values: Record<string, number>;
  }
  const weib = readPrivateJson<{ rows: Row[] }>('validation/fixtures/sg3-valex-8.3.1/p676-13-annex2-weibull.json', { rows: [] }).rows;
  const kvText = privateRuntimeTableText('p676Part2Kv');
  const privateKv = kvText === undefined ? undefined : parseP676Part2KvTable(kvText);

  it.skipIf(PRIVATE_ABSENT)('Weibull maps (P.2145-0 2.2) match SG3 ValEx P.2145 case 2 for lambda_V and k_V at 79 locations', () => {
    expect(maps.cases.length).toBe(79);
    let worstScale = 0;
    let worstShape = 0;
    for (const c of maps.cases) {
      const s = maps.sites.find((x) => x.lat === c.lat && x.lon === c.lon) as Site;
      const g = (v: number[]) => grid(s.latStartDeg, s.lonStartDeg, v);
      const r = surfaceWeibullWaterVapourP2145(
        g(s.scale),
        g(s.shape),
        { scaleHeight: g(s.scaleHeightKm), groundHeightKm: g(s.groundHeightKm) },
        c.heightKm,
        c.lat,
        c.lon,
      );
      worstScale = Math.max(worstScale, rel(r.scaleKgM2, c.expected.scale));
      worstShape = Math.max(worstShape, rel(r.shape, c.expected.shape));
    }
    expect(worstScale).toBeLessThan(1e-12);
    expect(worstShape).toBeLessThan(1e-12);
  });

  it.skipIf(PRIVATE_ABSENT)('eq 42-43 match SG3 ValEx A_Gas_A2_Weib for K_V, zenith and slant attenuation (11 rows)', () => {
    expect(weib.length).toBe(11);
    let wk = 0;
    let wz = 0;
    let wa = 0;
    for (const { values: v } of weib) {
      const r = waterVapourWeibullAttenuationP676Annex2({
        frequencyGHz: v.f as number,
        elevationDeg: v.el as number,
        mean: { pressureHPa: v.Pmean as number, temperatureK: v.Tmean as number, waterVapourDensityGm3: v.rhoMean as number },
        percent: v.p as number,
        weibullScaleKgM2: v.lambda as number,
        weibullShape: v.kappa as number,
        kvTable: privateKv as P676Part2KvTable,
      });
      wk = Math.max(wk, rel(r.kv, v.Kv as number));
      wz = Math.max(wz, rel(r.zenithDb, v.AwZenith as number));
      wa = Math.max(wa, rel(r.attenuationDb, v.Aw as number));
    }
    expect(wk).toBeLessThan(1e-13);
    expect(wz).toBeLessThan(1e-13);
    expect(wa).toBeLessThan(1e-13);
  });
});
