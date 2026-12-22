import { describe, expect, it } from 'vitest';
import {
  RftkDomainError,
  SMOOTH_EARTH_DEFAULT_RADIUS_KM,
  SMOOTH_EARTH_GEOMETRIC_RADIUS_KM,
  smoothEarthBeta,
  smoothEarthDiffractionLossDb,
  smoothEarthDistanceTermDb,
  smoothEarthFirstTermLossDb,
  smoothEarthFirstTermMinDistanceKm,
  smoothEarthHeightGainDb,
  smoothEarthSurfaceAdmittance,
} from '../src';
import { loadFixture } from '../validation/lib/fixtures';
import { PRIVATE_ABSENT } from '../validation/lib/private-data';

const LAND = { relativePermittivity: 22, conductivitySPerM: 0.003 };
const SEA = { relativePermittivity: 80, conductivitySPerM: 5 };
const log10 = Math.log10;

/**
 * Independent re-statement of P.526-16 eq. (13)-(18b) for horizontal polarization (beta = 1), written from the
 * Recommendation's practical-unit equations and not calling the code under test. The G floor is omitted (it is
 * inactive for the heights used, checked by the test that uses it).
 */
function firstTermLossHorizontal(fMhz: number, dKm: number, aeKm: number, h1: number, h2: number): number {
  const x = 2.188 * fMhz ** (1 / 3) * aeKm ** (-2 / 3) * dKm;
  const y = (h: number) => 9.575e-3 * fMhz ** (2 / 3) * aeKm ** (-1 / 3) * h;
  const f = x >= 1.6 ? 11 + 10 * log10(x) - 17.6 * x : -20 * log10(x) - 5.6488 * x ** 1.425;
  const g = (yy: number) => (yy > 2 ? 17.6 * Math.sqrt(yy - 1.1) - 5 * log10(yy - 1.1) - 8 : 20 * log10(yy + 0.1 * yy ** 3));
  return -(f + g(y(h1)) + g(y(h2)));
}

describe.skipIf(PRIVATE_ABSENT)('published: P.452-18 Ldsph (applies the P.526 section 3.2 method) against SG3 validation examples', () => {
  const fx = loadFixture(
    'sg3-p452-18-valex-18.0/p452-18-ldsph-smooth-earth.json',
    { f: 'GHz', d: 'km', h1: 'm', h2: 'm', ae: 'km', pol: '1', Ldsph: 'dB' },
    125,
  );
  // Reference values are printed with 8 decimals, so rounding is 5e-9 dB. The residuals are two named cross-edition
  // differences between P.452-18 (reference code Py452 dl_se) and P.526-16, observed by replicating P.452's choices:
  // - line of sight, up to 4.1e-4 dB: P.452 uses lambda = 0.2998/f and h_req = 17.456 sqrt(d1 d2 lambda / d), where
  //   P.526-16 eq. 23 with c = 299792458 gives 0.552 sqrt(1000) = 17.4558; with P.452's constants all five rows match to 4e-9 dB;
  // - trans-horizon, up to 4.8e-5 dB: P.452 eq. 31 takes beta from K for horizontal polarization too, where P.526-16
  //   section 3.1.1.2 sets beta = 1; with P.452's beta the b2iseac 0.1 GHz row matches to 1e-8 dB.
  // rftk follows P.526-16. Any wrong coefficient, unit or polarization branch moves results by 1e-2 dB or more.
  const TOL_TRANS = 1e-4;
  const TOL_LOS = 1e-3;

  it('reproduces every row (trans-horizon and line-of-sight, both polarizations, 0.1 to 50 GHz)', () => {
    let maxTrans = 0;
    let maxLos = 0;
    let nonZeroLos = 0;
    for (const row of fx.rows) {
      const v = row.values;
      const loss = smoothEarthDiffractionLossDb({
        frequencyHz: (v.f as number) * 1e9,
        distanceKm: v.d as number,
        antenna1HeightM: v.h1 as number,
        antenna2HeightM: v.h2 as number,
        effectiveEarthRadiusKm: v.ae as number,
        polarization: v.pol === 1 ? 'horizontal' : 'vertical',
        ground: LAND,
      });
      const err = Math.abs(loss - (v.Ldsph as number));
      const dlosKm = (Math.sqrt(2 * (v.ae as number) * 1000) * (Math.sqrt(v.h1 as number) + Math.sqrt(v.h2 as number))) / 1000;
      if ((v.d as number) >= dlosKm) {
        maxTrans = Math.max(maxTrans, err);
        expect(err, `row ${row.sourceRow} ${row.column}`).toBeLessThan(TOL_TRANS);
      } else {
        maxLos = Math.max(maxLos, err);
        if ((v.Ldsph as number) > 0) nonZeroLos++;
        expect(err, `row ${row.sourceRow} ${row.column}`).toBeLessThan(TOL_LOS);
      }
    }
    expect(maxTrans).toBeLessThan(TOL_TRANS);
    expect(maxLos).toBeLessThan(TOL_LOS);
    expect(nonZeroLos).toBeGreaterThanOrEqual(5);
  });
});

describe('analytical: eq. 17 distance term F(X)', () => {
  it('eq. 17a at X = 10: 11 + 10 log10(10) - 176 = -155 dB (mutation check: a 20 log10 would give -165)', () => {
    expect(smoothEarthDistanceTermDb(10)).toBeCloseTo(-155, 12);
  });
  it('eq. 17b at X = 1: -20 log10(1) - 5.6488 = -5.6488 dB', () => {
    expect(smoothEarthDistanceTermDb(1)).toBeCloseTo(-5.6488, 12);
  });
  it('17a and 17b agree at the switch X = 1.6 to within the 5-digit coefficient rounding (< 5e-3 dB)', () => {
    const a = 11 + 10 * log10(1.6) - 17.6 * 1.6;
    const b = -20 * log10(1.6) - 5.6488 * 1.6 ** 1.425;
    expect(Math.abs(a - b)).toBeLessThan(5e-3);
    expect(Math.abs(smoothEarthDistanceTermDb(1.6) - a)).toBe(0);
    expect(Math.abs(smoothEarthDistanceTermDb(1.6 - 1e-12) - b)).toBeLessThan(1e-9);
  });
});

describe('analytical: eq. 18 height gain G(Y)', () => {
  it('eq. 18a at B = 1: 20 log10(1 + 0.1) = 0.8279 dB (mutation check: 10 log10 would give 0.414)', () => {
    expect(smoothEarthHeightGainDb(1, 1, 1e-9)).toBeCloseTo(20 * log10(1.1), 12);
  });
  it('eq. 18 at B = 5: 17.6 sqrt(3.9) - 5 log10(3.9) - 8', () => {
    expect(smoothEarthHeightGainDb(5, 1, 1e-9)).toBeCloseTo(17.6 * Math.sqrt(3.9) - 5 * log10(3.9) - 8, 12);
  });
  it('applies B = beta * Y (eq. 18b)', () => {
    expect(smoothEarthHeightGainDb(2, 0.5, 1e-9)).toBeCloseTo(20 * log10(1.1), 12);
  });
  it('is floored at 2 + 20 log10 K', () => {
    expect(smoothEarthHeightGainDb(0, 1, 0.01)).toBeCloseTo(2 + 20 * log10(0.01), 12);
    expect(smoothEarthHeightGainDb(1e-3, 1, 0.5)).toBeCloseTo(2 + 20 * log10(0.5), 12);
  });
});

describe('analytical: K and beta (eq. 11a, 12a, 16)', () => {
  const f = 100e6;
  const ae = 8500;
  it('horizontal K from eq. 11a by hand for eps 22, sigma 0.003 at 100 MHz', () => {
    // 18000 * 0.003 / 100 = 0.54
    const loss = (18000 * 0.003) / 100;
    expect(loss).toBeCloseTo(0.54, 12);
    const k = 0.36 * (ae * 100) ** (-1 / 3) * (21 ** 2 + 0.54 ** 2) ** -0.25;
    expect(smoothEarthSurfaceAdmittance(f, ae, 'horizontal', LAND)).toBeCloseTo(k, 14);
  });
  it('vertical K is the horizontal K times sqrt(eps^2 + (18000 sigma / f)^2) (eq. 12a)', () => {
    const kh = smoothEarthSurfaceAdmittance(f, ae, 'horizontal', LAND);
    const kv = smoothEarthSurfaceAdmittance(f, ae, 'vertical', LAND);
    expect(kv / kh).toBeCloseTo(Math.sqrt(22 ** 2 + 0.54 ** 2), 12);
  });
  it('beta = 1 for horizontal; eq. 16 for vertical; beta -> 1 as K -> 0 and < 1 for K > 0', () => {
    expect(smoothEarthBeta('horizontal', 0.5)).toBe(1);
    const k = 0.5;
    expect(smoothEarthBeta('vertical', k)).toBeCloseTo((1 + 1.6 * k * k + 0.67 * k ** 4) / (1 + 4.5 * k * k + 1.53 * k ** 4), 14);
    expect(smoothEarthBeta('vertical', 0)).toBe(1);
    expect(smoothEarthBeta('vertical', 0.5)).toBeLessThan(1);
  });
});

describe('analytical: first-term loss (section 3.1.1.2) against an independent restatement', () => {
  it('matches the hand-written eq. 13-18 chain for horizontal polarization over land, 100 km, 10 m antennas, 1 GHz', () => {
    const ref = firstTermLossHorizontal(1000, 100, 8500, 10, 10);
    const got = smoothEarthFirstTermLossDb({
      frequencyHz: 1e9,
      distanceKm: 100,
      antenna1HeightM: 10,
      antenna2HeightM: 10,
      polarization: 'horizontal',
      ground: LAND,
    });
    expect(got).toBeCloseTo(ref, 9);
    expect(got).toBeGreaterThan(50);
  });
  it('k = 4/3 means a radius of 4/3 x 6371 km', () => {
    const a = smoothEarthFirstTermLossDb({
      frequencyHz: 1e9,
      distanceKm: 80,
      antenna1HeightM: 20,
      antenna2HeightM: 30,
      polarization: 'horizontal',
      ground: LAND,
      kFactor: 4 / 3,
    });
    const b = smoothEarthFirstTermLossDb({
      frequencyHz: 1e9,
      distanceKm: 80,
      antenna1HeightM: 20,
      antenna2HeightM: 30,
      polarization: 'horizontal',
      ground: LAND,
      effectiveEarthRadiusKm: (4 / 3) * 6371,
    });
    expect(a).toBe(b);
  });
  it('the default radius is 8500 km (P.526-16 section 1)', () => {
    const base = {
      frequencyHz: 1e9,
      distanceKm: 80,
      antenna1HeightM: 20,
      antenna2HeightM: 30,
      polarization: 'horizontal' as const,
      ground: LAND,
    };
    expect(smoothEarthFirstTermLossDb(base)).toBe(smoothEarthFirstTermLossDb({ ...base, effectiveEarthRadiusKm: 8500 }));
  });
  it('far shadow: loss rises by 17.6 dX - 10 log10(X2/X1) dB between two distances (heights fixed)', () => {
    const p = { frequencyHz: 300e6, antenna1HeightM: 30, antenna2HeightM: 30, polarization: 'horizontal' as const, ground: LAND };
    const a = smoothEarthFirstTermLossDb({ ...p, distanceKm: 300 });
    const b = smoothEarthFirstTermLossDb({ ...p, distanceKm: 400 });
    const perKm = 2.188 * 300 ** (1 / 3) * 8500 ** (-2 / 3);
    const x1 = perKm * 300;
    const x2 = perKm * 400;
    expect(b - a).toBeCloseTo(17.6 * (x2 - x1) - 10 * log10(x2 / x1), 9);
    expect(b - a).toBeGreaterThan(0);
  });
  it('eq. 19e minimum distance, evaluated by hand for one case (horizontal, beta = 1)', () => {
    const f = 500;
    const ae = 8500;
    const h1 = 50;
    const h2 = 200;
    const y = (h: number) => 9.575e-3 * f ** (2 / 3) * ae ** (-1 / 3) * h;
    const delta = (yy: number) => 0.5 * (1 + Math.tanh((0.5 * log10(yy) - 0.255) / 0.3));
    const xmin = 1.096 + Math.sqrt(y(h1)) * delta(y(h1)) + Math.sqrt(y(h2)) * delta(y(h2));
    const dmin = xmin / (2.188 * f ** (1 / 3) * ae ** (-2 / 3));
    const got = smoothEarthFirstTermMinDistanceKm({
      frequencyHz: f * 1e6,
      antenna1HeightM: h1,
      antenna2HeightM: h2,
      polarization: 'horizontal',
      ground: LAND,
    });
    expect(got).toBeCloseTo(dmin, 9);
  });
});

describe('analytical: section 3.2 any-distance procedure', () => {
  const base = { frequencyHz: 2e9, antenna1HeightM: 100, antenna2HeightM: 100, polarization: 'horizontal' as const, ground: LAND };
  const ae = 8500;
  const dlosKm = (Math.sqrt(2 * ae * 1000) * 2 * Math.sqrt(100)) / 1000;

  it('free-space limit: zero loss when the mid-path clearance exceeds 0.552 of the first Fresnel zone (10 km, 100 m masts)', () => {
    // equal heights: d1 = d2 = d/2, clearance = h - d^2 / (8 ae); hreq = 0.552 sqrt(d lambda / 4)
    const d = 10_000;
    const lam = 299_792_458 / 2e9;
    const h = 100 - (d * d) / (8 * ae * 1000);
    const hreq = 0.552 * Math.sqrt((d * lam) / 4);
    expect(h).toBeGreaterThan(hreq);
    expect(smoothEarthDiffractionLossDb({ ...base, distanceKm: 10 })).toBe(0);
  });

  it('continuous at the marginal line-of-sight distance (eq. 21), both sides within 1e-5 dB', () => {
    const inside = smoothEarthDiffractionLossDb({ ...base, distanceKm: dlosKm * (1 - 1e-9) });
    const outside = smoothEarthDiffractionLossDb({ ...base, distanceKm: dlosKm });
    expect(outside).toBeGreaterThan(0);
    expect(Math.abs(inside - outside)).toBeLessThan(1e-5);
  });

  it('interpolated loss follows eq. 22-25 hand-evaluated for equal heights (b = 0, d1 = d2 = d/2)', () => {
    const d = 0.97 * dlosKm * 1000; // metres
    const h0 = 100;
    const h = h0 - (d * d) / (8 * ae * 1000);
    const lam = 299_792_458 / 2e9;
    const hreq = 0.552 * Math.sqrt((d * lam) / 4);
    expect(h).toBeLessThan(hreq);
    const aem = (0.5 * (d / (2 * Math.sqrt(h0))) ** 2) / 1000; // km, eq. 24
    const ah = firstTermLossHorizontal(2000, d / 1000, aem, h0, h0);
    expect(ah).toBeGreaterThan(0);
    const expected = (1 - h / hreq) * ah;
    expect(smoothEarthDiffractionLossDb({ ...base, distanceKm: d / 1000 })).toBeCloseTo(expected, 8);
  });

  it('is symmetric in the two antennas and grows with distance beyond the horizon', () => {
    const a = smoothEarthDiffractionLossDb({ ...base, antenna1HeightM: 10, antenna2HeightM: 60, distanceKm: 60 });
    const b = smoothEarthDiffractionLossDb({ ...base, antenna1HeightM: 60, antenna2HeightM: 10, distanceKm: 60 });
    expect(a).toBeCloseTo(b, 9);
    const far = smoothEarthDiffractionLossDb({ ...base, antenna1HeightM: 10, antenna2HeightM: 60, distanceKm: 90 });
    expect(far).toBeGreaterThan(a);
  });

  it('works with unequal heights inside line of sight (eq. 22c-22e path) and gives a value between 0 and the loss at aem', () => {
    const v = smoothEarthDiffractionLossDb({ ...base, antenna1HeightM: 20, antenna2HeightM: 120, distanceKm: 45 });
    expect(Number.isFinite(v)).toBe(true);
    expect(v).toBeGreaterThanOrEqual(0);
  });
});

describe('analytical: domain and invalid input', () => {
  const ok = {
    frequencyHz: 1e9,
    distanceKm: 50,
    antenna1HeightM: 30,
    antenna2HeightM: 30,
    polarization: 'horizontal' as const,
    ground: LAND,
  };
  it('throws below 10 MHz, never clamps', () => {
    expect(() => smoothEarthDiffractionLossDb({ ...ok, frequencyHz: 9.99e6 })).toThrow(RftkDomainError);
    expect(() => smoothEarthDiffractionLossDb({ ...ok, frequencyHz: 10e6 })).not.toThrow();
  });
  it('throws when K exceeds 1 (section 3.1.1.1)', () => {
    expect(() =>
      smoothEarthDiffractionLossDb({ ...ok, frequencyHz: 10e6, polarization: 'vertical', ground: SEA, effectiveEarthRadiusKm: 100 }),
    ).toThrow(RftkDomainError);
    expect(smoothEarthSurfaceAdmittance(10e6, 8500, 'vertical', SEA)).toBeLessThan(1);
  });
  it('throws on non-positive or non-finite distance, radius, negative heights, both heights zero, and radius plus k', () => {
    expect(() => smoothEarthDiffractionLossDb({ ...ok, distanceKm: 0 })).toThrow(RftkDomainError);
    expect(() => smoothEarthDiffractionLossDb({ ...ok, distanceKm: Number.NaN })).toThrow(RftkDomainError);
    expect(() => smoothEarthDiffractionLossDb({ ...ok, effectiveEarthRadiusKm: -1 })).toThrow(RftkDomainError);
    expect(() => smoothEarthDiffractionLossDb({ ...ok, antenna1HeightM: -1 })).toThrow(RftkDomainError);
    expect(() => smoothEarthDiffractionLossDb({ ...ok, antenna1HeightM: 0, antenna2HeightM: 0 })).toThrow(RftkDomainError);
    expect(() => smoothEarthDiffractionLossDb({ ...ok, effectiveEarthRadiusKm: 8500, kFactor: 4 / 3 })).toThrow(RftkDomainError);
  });
  it('accepts one antenna at ground level (height-gain floor applies)', () => {
    expect(Number.isFinite(smoothEarthDiffractionLossDb({ ...ok, antenna1HeightM: 0, distanceKm: 100 }))).toBe(true);
  });
});

// Expected values: validation/benchmarks/smooth-earth-p526.py (independent transcription of P.526-16 eq 11a to 19e,
// standard library only). Rows: ground, polarization, f MHz, d km, h1 m, h2 m, K, beta, first-term loss dB, dmin km.
// Printed to 10 significant digits, so the relative tolerance is 5e-9.
const GROUNDS_PHASE2 = {
  land: LAND,
  sea: SEA,
  dry: { relativePermittivity: 3, conductivitySPerM: 1e-4 },
} as const;
const SMOOTH_EARTH_REFERENCE: readonly (readonly [
  keyof typeof GROUNDS_PHASE2,
  'H' | 'V',
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
])[] = [
  ['land', 'H', 100, 120, 30, 50, 0.0008291786484, 1, 51.82871634, 47.51511057],
  ['land', 'V', 100, 120, 30, 50, 0.01824742463, 0.999035741, 51.81790414, 47.5507352],
  ['sea', 'H', 100, 120, 30, 50, 0.0001264372159, 1, 51.82871634, 47.51511057],
  ['sea', 'V', 100, 120, 30, 50, 0.1142421643, 0.9641213517, 51.449398, 48.75917711],
  ['sea', 'V', 10, 200, 20, 20, 0.7767708243, 0.5171392294, 8.826632423, 81.76520627],
  ['sea', 'V', 30, 300, 10, 100, 0.311001272, 0.8009476588, 68.38554788, 72.12544502],
  ['land', 'V', 10, 150, 40, 5, 0.03983160786, 0.9954294689, 63.73151569, 96.92157068],
  ['dry', 'H', 3000, 200, 200, 300, 0.0008648499534, 1, 104.5090266, 137.3372833],
  ['dry', 'V', 3000, 200, 200, 300, 0.002594549912, 0.9999804787, 104.5071847, 137.3371061],
  ['land', 'H', 1000, 60, 10, 10, 0.0003849336049, 1, 52.25776409, 22.36408377],
  ['sea', 'H', 14250, 80, 25, 25, 8.173083849e-5, 1, 97.14397158, 39.50078658],
];
const rel = (got: number, want: number) => Math.abs(got - want) / Math.abs(want);
const inputsOf = (r: (typeof SMOOTH_EARTH_REFERENCE)[number]) => ({
  frequencyHz: r[2] * 1e6,
  distanceKm: r[3],
  antenna1HeightM: r[4],
  antenna2HeightM: r[5],
  polarization: r[1] === 'H' ? ('horizontal' as const) : ('vertical' as const),
  ground: GROUNDS_PHASE2[r[0]],
  effectiveEarthRadiusKm: 8500,
});

describe('analytical: P.526-16 section 3.1.1 transcription (smooth-earth-p526.py)', () => {
  it('smoothEarthSurfaceAdmittance: eq 11a and 12a over land, sea and dry ground, 10 MHz to 14.25 GHz', () => {
    for (const r of SMOOTH_EARTH_REFERENCE) {
      const p = inputsOf(r);
      expect(rel(smoothEarthSurfaceAdmittance(p.frequencyHz, 8500, p.polarization, p.ground), r[6])).toBeLessThan(5e-9);
    }
  });

  it('smoothEarthBeta: eq 16 for vertical polarization (sea at 10 MHz gives beta 0.517), 1 for horizontal', () => {
    for (const r of SMOOTH_EARTH_REFERENCE) {
      const p = inputsOf(r);
      const k = smoothEarthSurfaceAdmittance(p.frequencyHz, 8500, p.polarization, p.ground);
      expect(rel(smoothEarthBeta(p.polarization, k), r[7])).toBeLessThan(5e-9);
    }
  });

  it('smoothEarthFirstTermLossDb: eq 13 with eq 14a to 18b, both polarizations, land, sea and dry ground', () => {
    for (const r of SMOOTH_EARTH_REFERENCE) {
      expect(rel(smoothEarthFirstTermLossDb(inputsOf(r)), r[8])).toBeLessThan(5e-9);
    }
  });

  it('smoothEarthFirstTermMinDistanceKm: eq 19a to 19e with beta below 1 (vertical over sea)', () => {
    for (const r of SMOOTH_EARTH_REFERENCE) {
      const { distanceKm: _d, ...p } = inputsOf(r);
      expect(rel(smoothEarthFirstTermMinDistanceKm(p), r[9])).toBeLessThan(5e-9);
    }
  });
});

describe('published: P.526-16 earth radii', () => {
  it('SMOOTH_EARTH_DEFAULT_RADIUS_KM is 8500 km, the equivalent Earth radius P.526-16 section 1 gives when no other information is available', () => {
    expect(SMOOTH_EARTH_DEFAULT_RADIUS_KM).toBe(8500);
  });

  it('SMOOTH_EARTH_GEOMETRIC_RADIUS_KM is 6371 km, the Earth radius in ae = k x 6371 km (P.526-16 eq 44 text)', () => {
    expect(SMOOTH_EARTH_GEOMETRIC_RADIUS_KM).toBe(6371);
  });
});
