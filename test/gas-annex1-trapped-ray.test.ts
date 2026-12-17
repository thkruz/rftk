import { describe, expect, it } from 'vitest';
import { RftkDomainError, slantPathGasAttenuationP676Annex1 } from '../src/index';
import { PRIVATE_ABSENT } from '../validation/lib/private-data';
import { PRIVATE_P676_LINES } from './helpers/p676-private-tables';
import { SYNTHETIC_LINES } from './helpers/p676-synthetic-tables';

// Audit item 8. At 0 degrees elevation and a high surface water-vapour density the refractive index of the P.835 layers
// drops fast enough that sin(beta_{k+1}) = (n_k / n_{k+1}) sin(alpha_k) of eq. 19 exceeds 1 (first observed excess
// 1.0000000012641748 at 50 g/m3). The refraction angle does not exist, the ray is totally reflected, and the integral is
// undefined. The function must refuse instead of propagating NaN into attenuation and bending.
const geometry = {
  frequencyGHz: 22.5,
  elevationDeg: 0,
  lowerHeightKm: 0,
  upperHeightKm: 100,
  layering: 'scaled' as const,
};

describe('P.676-13 Annex 1 ray that cannot traverse the next layer (synthetic lines)', () => {
  it('50 g/m3 at 0 deg throws RftkDomainError naming eq. 19', () => {
    expect(() => slantPathGasAttenuationP676Annex1({ ...geometry, surfaceWaterVapourDensityGm3: 50, lines: SYNTHETIC_LINES })).toThrow(
      RftkDomainError,
    );
    expect(() => slantPathGasAttenuationP676Annex1({ ...geometry, surfaceWaterVapourDensityGm3: 50, lines: SYNTHETIC_LINES })).toThrow(
      /eq\. 19/,
    );
  });
  it('45 and 7.5 g/m3 at 0 deg and 50 g/m3 at 5 deg stay finite', () => {
    for (const [rho, el] of [
      [7.5, 0],
      [45, 0],
      [50, 5],
    ] as const) {
      const r = slantPathGasAttenuationP676Annex1({
        ...geometry,
        elevationDeg: el,
        surfaceWaterVapourDensityGm3: rho,
        lines: SYNTHETIC_LINES,
      });
      expect(Number.isFinite(r.attenuationDb) && Number.isFinite(r.bendingRad), `${rho} g/m3, ${el} deg`).toBe(true);
    }
  });
});

describe.skipIf(PRIVATE_ABSENT)('P.676-13 Annex 1 ray that cannot traverse the next layer (private 44/35 line tables)', () => {
  it('50 g/m3 at 0 deg throws; 7.5 and 45 g/m3 stay finite', () => {
    const run = (rho: number) =>
      slantPathGasAttenuationP676Annex1({ ...geometry, surfaceWaterVapourDensityGm3: rho, lines: PRIVATE_P676_LINES });
    expect(() => run(50)).toThrow(RftkDomainError);
    for (const rho of [7.5, 45]) {
      const r = run(rho);
      expect(Number.isFinite(r.attenuationDb) && Number.isFinite(r.bendingRad)).toBe(true);
    }
  });
});
