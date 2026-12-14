import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import {
  P618_RAIN_EFFECTIVE_EARTH_RADIUS_KM,
  P618_RAIN_FREQUENCY_RANGE_GHZ,
  P618_RAIN_PERCENT_RANGE,
  P838_FREQUENCY_RANGE_GHZ,
  RftkDomainError,
  rainAttenuationP618,
  rainCoefficientsP838,
  rainPolarizationCoefficientsP838,
  rainSlantPathLengthKmP618,
  specificRainAttenuationP838,
} from '../src';
import { conflictingExpectations, distinctInputs, loadFixture, type Tolerance } from '../validation/lib/fixtures';
import { recorder } from '../validation/lib/recorder';

const rec = recorder('rain');
afterAll(() => rec.flush());

// Workbook values are IEEE doubles computed by Excel from the same closed-form equations. Reordering of
// floating-point operations and differing exp/log/pow implementations perturb results by a few ulp per
// operation; the longest chain here (P.618 steps 2-10, ~40 operations incl. pow of logs) stays well below
// 1e-12 relative in practice. 1e-10 relative leaves two orders of headroom and is far tighter than any
// physically meaningful difference. Any formula error (wrong coefficient, step, branch) exceeds it by orders.
const DOUBLE_REPRO: Tolerance = { abs: 1e-12, rel: 1e-10, why: 'double-precision reproduction of closed-form SG3 workbook formulas' };

describe('P.838-3 against SG3 ValEx rev 8.3.0 (same edition)', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p838-3-specific-attenuation.json',
    { el: 'deg', f: 'GHz', R: 'mm/h', tau: 'deg', kH: '1', kV: '1', alphaH: '1', alphaV: '1', k: '1', alpha: '1', gammaR: 'dB/km' },
    64,
  );

  it('fixture has no conflicting expectations and reports distinct tuples', () => {
    expect(conflictingExpectations(fx)).toEqual([]);
    expect(distinctInputs(fx)).toBe(16);
  });

  it.each(fx.rows.map((r) => [r.sourceRow, r] as const))('row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const c = rainPolarizationCoefficientsP838({ frequencyGHz: v.f!, elevationDeg: v.el!, tiltDeg: v.tau! });
    rec.checkRow(fx, row, 'kH', c.kH, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'kV', c.kV, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'alphaH', c.alphaH, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'alphaV', c.alphaV, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'k', c.k, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'alpha', c.alpha, DOUBLE_REPRO);
    const g = specificRainAttenuationP838({ frequencyGHz: v.f!, rainRateMmPerH: v.R!, elevationDeg: v.el!, tiltDeg: v.tau! });
    rec.checkRow(fx, row, 'gammaR', g, DOUBLE_REPRO);
  });
});

describe('P.618-14 section 2.2.1.1 against SG3 ValEx rev 8.3.0 (same edition)', () => {
  const fx = loadFixture(
    'sg3-valex-8.3.0/p618-14-rain-attenuation.json',
    { lat: 'deg', hs: 'km', f: 'GHz', el: 'deg', tau: 'deg', p: '%', hR: 'km', R001: 'mm/h', Ap: 'dB', A001: 'dB' },
    64,
  );

  it('London benchmark: sheet P.618-14 A_Rain cell U29 = 6.79807226654774 dB', () => {
    const row = fx.rows.find((r) => r.sourceRow === 29);
    expect(row?.values.Ap).toBe(6.79807226654774);
    const r = rainAttenuationP618({
      frequencyGHz: 14.25,
      elevationDeg: 31.076991235657,
      tiltDeg: 0,
      latitudeDeg: 51.5,
      stationHeightKm: 0.031382983999999,
      rainHeightKm: 2.45273333333333,
      rainRate001MmPerH: 26.48052,
      percent: 0.01,
    });
    expect(Math.abs(r.attenuationDb - 6.79807226654774)).toBeLessThan(1e-9);
  });

  it('fixture has no conflicting expectations', () => {
    expect(conflictingExpectations(fx)).toEqual([]);
  });

  it.each(fx.rows.map((r) => [r.sourceRow, r] as const))('row %i', (_n, row) => {
    const v = row.values as Record<string, number>;
    const r = rainAttenuationP618({
      frequencyGHz: v.f!,
      elevationDeg: v.el!,
      tiltDeg: v.tau!,
      latitudeDeg: v.lat!,
      stationHeightKm: v.hs!,
      rainHeightKm: v.hR!,
      rainRate001MmPerH: v.R001!,
      percent: v.p!,
    });
    rec.checkRow(fx, row, 'Ls', r.slantPathKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'LG', r.horizontalProjectionKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'gammaR', r.specificAttenuationDbPerKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'r001', r.horizontalReduction001, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'nu001', r.verticalAdjustment001, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'LE', r.effectivePathKm, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'A001', r.attenuation001Db, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'beta', r.beta, DOUBLE_REPRO);
    rec.checkRow(fx, row, 'Ap', r.attenuationDb, DOUBLE_REPRO);
  });
});

describe('rain: analytical limits, properties and invalid input', () => {
  const base = {
    frequencyGHz: 14.25,
    elevationDeg: 31,
    tiltDeg: 0,
    latitudeDeg: 51.5,
    stationHeightKm: 0.03,
    rainHeightKm: 2.45,
    rainRate001MmPerH: 26.5,
    percent: 0.01,
  };

  it('zero rain rate gives exactly zero', () => {
    expect(specificRainAttenuationP838({ frequencyGHz: 12, rainRateMmPerH: 0, elevationDeg: 30, tiltDeg: 45 })).toBe(0);
    expect(rainAttenuationP618({ ...base, rainRate001MmPerH: 0 }).attenuationDb).toBe(0);
  });

  it('station at or above rain height gives exactly zero', () => {
    expect(rainAttenuationP618({ ...base, stationHeightKm: 2.45 }).attenuationDb).toBe(0);
    expect(rainAttenuationP618({ ...base, stationHeightKm: 3 }).attenuationDb).toBe(0);
  });

  it('vertical path (90 deg) is independent of tilt; tilt 45 lies between H and V', () => {
    const at = (tiltDeg: number, elevationDeg: number) =>
      specificRainAttenuationP838({ frequencyGHz: 20, rainRateMmPerH: 25, elevationDeg, tiltDeg });
    expect(at(0, 90)).toBeCloseTo(at(90, 90), 12);
    const h = at(0, 0);
    const v = at(90, 0);
    const c = at(45, 0);
    expect(c).toBeGreaterThan(Math.min(h, v));
    expect(c).toBeLessThan(Math.max(h, v));
    expect(h).toBeGreaterThan(v); // horizontal attenuates more than vertical for oblate drops
  });

  it('tilt 0 at 0 deg elevation reproduces pure horizontal coefficients; tilt 90 pure vertical', () => {
    const c = rainCoefficientsP838(30);
    const h = rainPolarizationCoefficientsP838({ frequencyGHz: 30, elevationDeg: 0, tiltDeg: 0 });
    const v = rainPolarizationCoefficientsP838({ frequencyGHz: 30, elevationDeg: 0, tiltDeg: 90 });
    expect(h.k).toBeCloseTo(c.kH, 15);
    expect(h.alpha).toBeCloseTo(c.alphaH, 15);
    expect(v.k).toBeCloseTo(c.kV, 14);
    expect(v.alpha).toBeCloseTo(c.alphaV, 14);
  });

  it('attenuation grows monotonically with rain rate and decreasing exceedance percent (seeded)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 55, noNaN: true }),
        fc.double({ min: 5, max: 90, noNaN: true }),
        fc.double({ min: 1, max: 150, noNaN: true }),
        (f, el, r) => {
          const a = rainAttenuationP618({ ...base, frequencyGHz: f, elevationDeg: el, rainRate001MmPerH: r }).attenuationDb;
          const b = rainAttenuationP618({ ...base, frequencyGHz: f, elevationDeg: el, rainRate001MmPerH: r * 1.1 }).attenuationDb;
          const lessOften = rainAttenuationP618({ ...base, frequencyGHz: f, elevationDeg: el, rainRate001MmPerH: r, percent: 0.001 });
          return a > 0 && b > a && lessOften.attenuationDb > a;
        },
      ),
      { seed: 51, numRuns: 500 },
    );
  });

  it("low-elevation branch (theta < 5 deg): curved-Earth slant length, with the method's known step at 5 deg", () => {
    // P.618-14 step 2 switches from the curved-Earth expression to (hR-hs)/sin(theta) at 5 deg. The two are not
    // continuous: with hR-hs = 2.42 km the curved form is about 1.8 % shorter at 5 deg. This step belongs to the
    // Recommendation, not to the implementation; it is pinned here so a change in either branch is detected.
    const t = 2.45 - 0.03;
    const s = Math.sin((4.999999 * Math.PI) / 180);
    const expectedCurved = (2 * t) / (Math.sqrt(s * s + (2 * t) / 8500) + s);
    expect(rainAttenuationP618({ ...base, elevationDeg: 4.999999 }).slantPathKm).toBeCloseTo(expectedCurved, 12);
    expect(rainAttenuationP618({ ...base, elevationDeg: 5 }).slantPathKm).toBeCloseTo(t / Math.sin((5 * Math.PI) / 180), 12);
    expect(rainAttenuationP618({ ...base, elevationDeg: 2 }).attenuationDb).toBeGreaterThan(
      rainAttenuationP618({ ...base, elevationDeg: 10 }).attenuationDb,
    );
  });

  it('beta branch boundaries: |lat| = 36, p = 1 %, elevation 25 deg', () => {
    const at = (latitudeDeg: number, percent: number, elevationDeg: number) =>
      rainAttenuationP618({ ...base, latitudeDeg, percent, elevationDeg }).beta;
    expect(at(36, 0.1, 30)).toBe(0);
    expect(at(35, 1, 30)).toBe(0);
    expect(at(35, 0.1, 30)).toBeCloseTo(0.005, 15);
    expect(at(35, 0.1, 20)).toBeCloseTo(0.005 + 1.8 - 4.25 * Math.sin((20 * Math.PI) / 180), 14);
    expect(at(-35, 0.1, 30)).toBe(at(35, 0.1, 30)); // southern hemisphere symmetric
  });

  it('rejects invalid inputs instead of clamping', () => {
    const bad: Partial<typeof base>[] = [
      { frequencyGHz: 0.5 },
      { frequencyGHz: 56 },
      { percent: 0.0001 },
      { percent: 6 },
      { percent: 50 }, // percent vs fraction slip
      { elevationDeg: 0 },
      { elevationDeg: 91 },
      { latitudeDeg: 91 },
      { rainRate001MmPerH: -1 },
      { frequencyGHz: Number.NaN },
      { rainHeightKm: Number.POSITIVE_INFINITY },
    ];
    for (const b of bad) expect(() => rainAttenuationP618({ ...base, ...b }), JSON.stringify(b)).toThrow(RftkDomainError);
    expect(() => rainCoefficientsP838(1001)).toThrow(RftkDomainError);
    expect(() => specificRainAttenuationP838({ frequencyGHz: 12, rainRateMmPerH: -1, elevationDeg: 30, tiltDeg: 0 })).toThrow(
      RftkDomainError,
    );
  });
});

describe('rainSlantPathLengthKmP618 [analytical] P.618-14 2.2.1.1 step 2', () => {
  // Expected values from an independent python evaluation of the P.618-14 step 2 equations, h = 2.5 km,
  // Re = 8500 km. Tolerance 1e-12 relative: both sides are double evaluations of the same closed form.
  const cases: readonly (readonly [number, number])[] = [
    [0.1, 191.85308752379356],
    [1, 105.63559562969917],
    [3, 45.4468600187375],
    [4.99, 28.203680717765565],
    [5, 28.68428311417464],
    [5.01, 28.627174614029276],
    [30, 5.000000000000001],
    [90, 2.5],
  ];
  it.each(cases)('elevation %f deg', (el, expected) => {
    const got = rainSlantPathLengthKmP618({ rainHeightAboveStationKm: 2.5, elevationDeg: el });
    expect(Math.abs(got - expected)).toBeLessThanOrEqual(1e-12 * expected);
  });

  it('step at 5 deg between curved form just below and flat form at 5 is 0.5% to 2% of the path', () => {
    // python: curved form at exactly 5 deg = 28.149477750639484 km, flat form = 28.68428311417464 km, step 0.5348 km.
    const flat = rainSlantPathLengthKmP618({ rainHeightAboveStationKm: 2.5, elevationDeg: 5 });
    const curvedAt5 = 28.149477750639484;
    expect(flat - curvedAt5).toBeCloseTo(0.534805363535156, 9);
    const just = rainSlantPathLengthKmP618({ rainHeightAboveStationKm: 2.5, elevationDeg: 4.999999 });
    expect(Math.abs(just - curvedAt5)).toBeLessThan(1e-4);
  });

  it('throws outside the domain and never clamps', () => {
    for (const elevationDeg of [0, -1, 90.001, Number.NaN]) {
      expect(() => rainSlantPathLengthKmP618({ rainHeightAboveStationKm: 2.5, elevationDeg })).toThrow(RftkDomainError);
    }
    for (const rainHeightAboveStationKm of [0, -0.1, Number.NaN]) {
      expect(() => rainSlantPathLengthKmP618({ rainHeightAboveStationKm, elevationDeg: 30 })).toThrow(RftkDomainError);
    }
  });

  it('mutation guards: a 4 deg threshold, deg-as-rad or a different Re would fail the table above', () => {
    // 3 deg is on the curved branch: the flat form would give 47.768 km, not 45.447 km.
    const l = rainSlantPathLengthKmP618({ rainHeightAboveStationKm: 2.5, elevationDeg: 3 });
    expect(l).toBeLessThan(46);
    expect(l).toBeGreaterThan(45);
  });
});

// P.838-3 Table 5 as printed: f GHz, kH, alphaH, kV, alphaV (strings keep the printed digits, so the precision of
// every entry is known). 116 rows, 1 to 1000 GHz.
const TABLE5: readonly (readonly [string, string, string, string, string])[] = [
  ['1', '0.0000259', '0.9691', '0.0000308', '0.8592'],
  ['1.5', '0.0000443', '1.0185', '0.0000574', '0.8957'],
  ['2', '0.0000847', '1.0664', '0.0000998', '0.9490'],
  ['2.5', '0.0001321', '1.1209', '0.0001464', '1.0085'],
  ['3', '0.0001390', '1.2322', '0.0001942', '1.0688'],
  ['3.5', '0.0001155', '1.4189', '0.0002346', '1.1387'],
  ['4', '0.0001071', '1.6009', '0.0002461', '1.2476'],
  ['4.5', '0.0001340', '1.6948', '0.0002347', '1.3987'],
  ['5', '0.0002162', '1.6969', '0.0002428', '1.5317'],
  ['5.5', '0.0003909', '1.6499', '0.0003115', '1.5882'],
  ['6', '0.0007056', '1.5900', '0.0004878', '1.5728'],
  ['7', '0.001915', '1.4810', '0.001425', '1.4745'],
  ['8', '0.004115', '1.3905', '0.003450', '1.3797'],
  ['9', '0.007535', '1.3155', '0.006691', '1.2895'],
  ['10', '0.01217', '1.2571', '0.01129', '1.2156'],
  ['11', '0.01772', '1.2140', '0.01731', '1.1617'],
  ['12', '0.02386', '1.1825', '0.02455', '1.1216'],
  ['13', '0.03041', '1.1586', '0.03266', '1.0901'],
  ['14', '0.03738', '1.1396', '0.04126', '1.0646'],
  ['15', '0.04481', '1.1233', '0.05008', '1.0440'],
  ['16', '0.05282', '1.1086', '0.05899', '1.0273'],
  ['17', '0.06146', '1.0949', '0.06797', '1.0137'],
  ['18', '0.07078', '1.0818', '0.07708', '1.0025'],
  ['19', '0.08084', '1.0691', '0.08642', '0.9930'],
  ['20', '0.09164', '1.0568', '0.09611', '0.9847'],
  ['21', '0.1032', '1.0447', '0.1063', '0.9771'],
  ['22', '0.1155', '1.0329', '0.1170', '0.9700'],
  ['23', '0.1286', '1.0214', '0.1284', '0.9630'],
  ['24', '0.1425', '1.0101', '0.1404', '0.9561'],
  ['25', '0.1571', '0.9991', '0.1533', '0.9491'],
  ['26', '0.1724', '0.9884', '0.1669', '0.9421'],
  ['27', '0.1884', '0.9780', '0.1813', '0.9349'],
  ['28', '0.2051', '0.9679', '0.1964', '0.9277'],
  ['29', '0.2224', '0.9580', '0.2124', '0.9203'],
  ['30', '0.2403', '0.9485', '0.2291', '0.9129'],
  ['31', '0.2588', '0.9392', '0.2465', '0.9055'],
  ['32', '0.2778', '0.9302', '0.2646', '0.8981'],
  ['33', '0.2972', '0.9214', '0.2833', '0.8907'],
  ['34', '0.3171', '0.9129', '0.3026', '0.8834'],
  ['35', '0.3374', '0.9047', '0.3224', '0.8761'],
  ['36', '0.3580', '0.8967', '0.3427', '0.8690'],
  ['37', '0.3789', '0.8890', '0.3633', '0.8621'],
  ['38', '0.4001', '0.8816', '0.3844', '0.8552'],
  ['39', '0.4215', '0.8743', '0.4058', '0.8486'],
  ['40', '0.4431', '0.8673', '0.4274', '0.8421'],
  ['41', '0.4647', '0.8605', '0.4492', '0.8357'],
  ['42', '0.4865', '0.8539', '0.4712', '0.8296'],
  ['43', '0.5084', '0.8476', '0.4932', '0.8236'],
  ['44', '0.5302', '0.8414', '0.5153', '0.8179'],
  ['45', '0.5521', '0.8355', '0.5375', '0.8123'],
  ['46', '0.5738', '0.8297', '0.5596', '0.8069'],
  ['47', '0.5956', '0.8241', '0.5817', '0.8017'],
  ['48', '0.6172', '0.8187', '0.6037', '0.7967'],
  ['49', '0.6386', '0.8134', '0.6255', '0.7918'],
  ['50', '0.6600', '0.8084', '0.6472', '0.7871'],
  ['51', '0.6811', '0.8034', '0.6687', '0.7826'],
  ['52', '0.7020', '0.7987', '0.6901', '0.7783'],
  ['53', '0.7228', '0.7941', '0.7112', '0.7741'],
  ['54', '0.7433', '0.7896', '0.7321', '0.7700'],
  ['55', '0.7635', '0.7853', '0.7527', '0.7661'],
  ['56', '0.7835', '0.7811', '0.7730', '0.7623'],
  ['57', '0.8032', '0.7771', '0.7931', '0.7587'],
  ['58', '0.8226', '0.7731', '0.8129', '0.7552'],
  ['59', '0.8418', '0.7693', '0.8324', '0.7518'],
  ['60', '0.8606', '0.7656', '0.8515', '0.7486'],
  ['61', '0.8791', '0.7621', '0.8704', '0.7454'],
  ['62', '0.8974', '0.7586', '0.8889', '0.7424'],
  ['63', '0.9153', '0.7552', '0.9071', '0.7395'],
  ['64', '0.9328', '0.7520', '0.9250', '0.7366'],
  ['65', '0.9501', '0.7488', '0.9425', '0.7339'],
  ['66', '0.9670', '0.7458', '0.9598', '0.7313'],
  ['67', '0.9836', '0.7428', '0.9767', '0.7287'],
  ['68', '0.9999', '0.7400', '0.9932', '0.7262'],
  ['69', '1.0159', '0.7372', '1.0094', '0.7238'],
  ['70', '1.0315', '0.7345', '1.0253', '0.7215'],
  ['71', '1.0468', '0.7318', '1.0409', '0.7193'],
  ['72', '1.0618', '0.7293', '1.0561', '0.7171'],
  ['73', '1.0764', '0.7268', '1.0711', '0.7150'],
  ['74', '1.0908', '0.7244', '1.0857', '0.7130'],
  ['75', '1.1048', '0.7221', '1.1000', '0.7110'],
  ['76', '1.1185', '0.7199', '1.1139', '0.7091'],
  ['77', '1.1320', '0.7177', '1.1276', '0.7073'],
  ['78', '1.1451', '0.7156', '1.1410', '0.7055'],
  ['79', '1.1579', '0.7135', '1.1541', '0.7038'],
  ['80', '1.1704', '0.7115', '1.1668', '0.7021'],
  ['81', '1.1827', '0.7096', '1.1793', '0.7004'],
  ['82', '1.1946', '0.7077', '1.1915', '0.6988'],
  ['83', '1.2063', '0.7058', '1.2034', '0.6973'],
  ['84', '1.2177', '0.7040', '1.2151', '0.6958'],
  ['85', '1.2289', '0.7023', '1.2265', '0.6943'],
  ['86', '1.2398', '0.7006', '1.2376', '0.6929'],
  ['87', '1.2504', '0.6990', '1.2484', '0.6915'],
  ['88', '1.2607', '0.6974', '1.2590', '0.6902'],
  ['89', '1.2708', '0.6959', '1.2694', '0.6889'],
  ['90', '1.2807', '0.6944', '1.2795', '0.6876'],
  ['91', '1.2903', '0.6929', '1.2893', '0.6864'],
  ['92', '1.2997', '0.6915', '1.2989', '0.6852'],
  ['93', '1.3089', '0.6901', '1.3083', '0.6840'],
  ['94', '1.3179', '0.6888', '1.3175', '0.6828'],
  ['95', '1.3266', '0.6875', '1.3265', '0.6817'],
  ['96', '1.3351', '0.6862', '1.3352', '0.6806'],
  ['97', '1.3434', '0.6850', '1.3437', '0.6796'],
  ['98', '1.3515', '0.6838', '1.3520', '0.6785'],
  ['99', '1.3594', '0.6826', '1.3601', '0.6775'],
  ['100', '1.3671', '0.6815', '1.3680', '0.6765'],
  ['120', '1.4866', '0.6640', '1.4911', '0.6609'],
  ['150', '1.5823', '0.6494', '1.5896', '0.6466'],
  ['200', '1.6378', '0.6382', '1.6443', '0.6343'],
  ['300', '1.6286', '0.6296', '1.6286', '0.6262'],
  ['400', '1.5860', '0.6262', '1.5820', '0.6256'],
  ['500', '1.5418', '0.6253', '1.5366', '0.6272'],
  ['600', '1.5013', '0.6262', '1.4967', '0.6293'],
  ['700', '1.4654', '0.6284', '1.4622', '0.6315'],
  ['800', '1.4335', '0.6315', '1.4321', '0.6334'],
  ['900', '1.4050', '0.6353', '1.4056', '0.6351'],
  ['1000', '1.3795', '0.6396', '1.3822', '0.6365'],
];
const halfUlp = (printed: string): number => {
  const sig = printed.replace(/^0\.?0*/u, '').replace('.', '').length;
  return 0.5 * 10 ** (Math.floor(Math.log10(Number(printed))) - sig + 1);
};

describe('published: P.838-3 Table 5 and eq 4-5 (validation/benchmarks/rain-p838-p618.py)', () => {
  it('Table 5: every printed row from 1 to 1000 GHz agrees with eq 2 and 3 within half a unit of the last printed digit', () => {
    for (const row of TABLE5) {
      const c = rainCoefficientsP838(Number(row[0]));
      const got = [c.kH, c.alphaH, c.kV, c.alphaV];
      for (let i = 0; i < 4; i++) {
        const printed = row[i + 1]!;
        // 1.02 allows the three entries (4, 37 and 66 GHz alphaV) that sit 1.6% of a unit beyond the rounding half-unit
        expect(Math.abs(got[i]! - Number(printed))).toBeLessThanOrEqual(1.02 * halfUlp(printed));
      }
    }
  });

  it('P838_FREQUENCY_RANGE_GHZ is 1 to 1000 GHz (P.838-3 section 1); both Table 5 edge rows are met and outside throws', () => {
    expect([...P838_FREQUENCY_RANGE_GHZ]).toEqual([1, 1000]);
    expect(TABLE5[0]![0]).toBe('1');
    expect(TABLE5[TABLE5.length - 1]![0]).toBe('1000');
    expect(() => rainCoefficientsP838(1)).not.toThrow();
    expect(() => rainCoefficientsP838(1000)).not.toThrow();
    expect(() => rainCoefficientsP838(0.99)).toThrow(RftkDomainError);
    expect(() => rainCoefficientsP838(1000.1)).toThrow(RftkDomainError);
  });

  it('rainPolarizationCoefficientsP838: eq 4 and 5 on Table 5 inputs at oblique tilt and elevations below 20 deg', () => {
    // [f, elevation, tilt, k, alpha] from the script; inputs are printed 4-digit table values, so 1e-3 relative.
    const cases: readonly (readonly [number, number, number, number, number])[] = [
      [20, 30, 45, 0.093875, 1.019891712],
      [20, 10, 45, 0.093875, 1.019891712],
      [20, 5, 0, 0.09165697734, 1.056512856],
      [10, 0, 30, 0.01195, 1.247298013],
      [30, 60, 45, 0.2347, 0.9311247124],
      [50, 15, 90, 0.6476287187, 0.7878270427],
      [50, 45, 20, 0.6560513422, 0.801917839],
      [10, 20, 45, 0.01173, 1.237128346],
    ];
    for (const [f, el, tau, k, alpha] of cases) {
      const r = rainPolarizationCoefficientsP838({ frequencyGHz: f, elevationDeg: el, tiltDeg: tau });
      expect(Math.abs(r.k - k) / k).toBeLessThan(1e-3);
      expect(Math.abs(r.alpha - alpha) / alpha).toBeLessThan(1e-3);
    }
  });
});

describe('analytical: P.618-14 section 2.2.1.1 constants and step 2 below 5 degrees (rain-p838-p618.py)', () => {
  it('rainSlantPathLengthKmP618: eq 2 below 5 deg agrees with the independent spherical-shell geometry within 5e-4', () => {
    // [h km, elevation deg, eq 2 evaluated by the script, exact law-of-cosines slant length]
    const cases: readonly (readonly [number, number, number, number])[] = [
      [2.5, 0.1, 191.8530875, 191.8682064],
      [2.5, 0.5, 144.918064, 144.9323269],
      [2.5, 1, 105.6355956, 105.6478994],
      [2.5, 2, 64.60029443, 64.60894494],
      [2.5, 3, 45.44686002, 45.45323359],
      [2.5, 4.99, 28.20368072, 28.20775211],
      [4.0, 0.1, 246.3544596, 246.3850869],
      [4.0, 0.5, 196.936994, 196.9665005],
      [4.0, 1, 151.6651683, 151.6918329],
      [4.0, 2, 98.32096569, 98.34122005],
      [4.0, 3, 70.79593047, 70.81144459],
      [4.0, 4.99, 44.63902223, 44.64922644],
      [0.8, 0.1, 102.7235702, 102.7262922],
      [0.8, 0.5, 64.03447856, 64.03679386],
      [0.8, 1, 40.35105806, 40.3527539],
      [0.8, 2, 22.09976327, 22.10076721],
      [0.8, 3, 15.0318906, 15.03258642],
      [0.8, 4.99, 9.140812993, 9.141240522],
    ];
    for (const [h, el, eq2, exact] of cases) {
      const got = rainSlantPathLengthKmP618({ rainHeightAboveStationKm: h, elevationDeg: el });
      expect(Math.abs(got - eq2)).toBeLessThan(1e-9 * eq2);
      expect(Math.abs(got - exact) / exact).toBeLessThan(5e-4);
    }
  });

  it('P618_RAIN_EFFECTIVE_EARTH_RADIUS_KM is 8500 km (P.618-14 section 2.2.1.1 parameter list)', () => {
    expect(P618_RAIN_EFFECTIVE_EARTH_RADIUS_KM).toBe(8500);
  });

  it('P618_RAIN_FREQUENCY_RANGE_GHZ and P618_RAIN_PERCENT_RANGE are 1 to 55 GHz and 0.001 to 5 percent, edges accepted and outside rejected', () => {
    expect([...P618_RAIN_FREQUENCY_RANGE_GHZ]).toEqual([1, 55]);
    expect([...P618_RAIN_PERCENT_RANGE]).toEqual([0.001, 5]);
    const base = {
      frequencyGHz: 20,
      elevationDeg: 30,
      tiltDeg: 45,
      latitudeDeg: 40,
      stationHeightKm: 0.1,
      rainHeightKm: 3,
      rainRate001MmPerH: 30,
      percent: 0.01,
    };
    for (const o of [{ frequencyGHz: 1 }, { frequencyGHz: 55 }, { percent: 0.001 }, { percent: 5 }]) {
      expect(() => rainAttenuationP618({ ...base, ...o })).not.toThrow();
    }
    for (const o of [{ frequencyGHz: 0.99 }, { frequencyGHz: 55.1 }, { percent: 0.0009 }, { percent: 5.1 }]) {
      expect(() => rainAttenuationP618({ ...base, ...o })).toThrow(RftkDomainError);
    }
  });
});
