import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  equivalentLinkNoiseRiseK,
  f699ReferencePatternDbi,
  freeSpacePathLossDb,
  GEOSTATIONARY_ORBIT_RADIUS_M,
  geostationaryLookAngles,
  geostationaryPolarizationSkewDeg,
  geostationaryTopocentricSeparationDeg,
  interferingEmissionNoiseRiseK,
  RftkDomainError,
} from '../src/index';

type Site = { lat: number; lon: number; h: number };
const ref = JSON.parse(readFileSync(new URL('../validation/reference/geostationary-reference.json', import.meta.url), 'utf8')) as {
  radiusM: number;
  look: (Site & { sat: number; az: number | null; el: number; range: number })[];
  skew: (Site & { sat: number; skew: number })[];
  separation: (Site & { sat1: number; sat2: number; deg: number })[];
};
const at = (c: Site) => ({ latitudeDeg: c.lat, longitudeDeg: c.lon, heightM: c.h });
const DEG = Math.PI / 180;

describe('geostationary geometry', () => {
  it('orbit radius is (GM / omega^2)^(1/3) of WGS 84 to within the 10 m of its rounding', () => {
    expect(Math.abs(GEOSTATIONARY_ORBIT_RADIUS_M - ref.radiusM)).toBeLessThanOrEqual(5);
  });
  it('look angles match 40-digit vector geometry within 1e-10 degrees and 1e-6 m', () => {
    for (const c of ref.look) {
      const got = geostationaryLookAngles(at(c), c.sat);
      const label = JSON.stringify(c);
      expect(Math.abs(got.elevationDeg - c.el), label).toBeLessThan(1e-10);
      expect(Math.abs(got.rangeM - c.range), label).toBeLessThan(1e-6);
      if (c.az !== null) expect(Math.abs(((got.azimuthDeg - c.az + 540) % 360) - 180), label).toBeLessThan(1e-10);
      expect(got.azimuthDeg).toBeGreaterThanOrEqual(0);
      expect(got.azimuthDeg).toBeLessThan(360);
    }
  });
  it('topocentric separation matches the 40-digit triangle within 1e-9 degrees', () => {
    for (const c of ref.separation)
      expect(Math.abs(geostationaryTopocentricSeparationDeg(at(c), c.sat1, c.sat2) - c.deg), JSON.stringify(c)).toBeLessThan(1e-9);
  });
  it('polarization skew matches the 40-digit angle between planes within 1e-10 degrees', () => {
    for (const c of ref.skew)
      expect(Math.abs(geostationaryPolarizationSkewDeg(at(c), c.sat) - c.skew), JSON.stringify(c)).toBeLessThan(1e-10);
  });
  it('agrees with the printed spherical formulas of Appendix 8 Annexes 1 and 2 within 25 km and 0.5 percent of the angle', () => {
    for (const c of ref.separation) {
      const range = (sat: number) => 42_644 * Math.sqrt(1 - 0.2954 * Math.cos(c.lat * DEG) * Math.cos((sat - c.lon) * DEG));
      const [d1, d2] = [range(c.sat1), range(c.sat2)];
      if (c.h === 0) expect(Math.abs(geostationaryLookAngles(at(c), c.sat1).rangeM / 1000 - d1), JSON.stringify(c)).toBeLessThan(25);
      const chord = 84_332 * Math.sin(((c.sat2 - c.sat1) / 2) * DEG);
      const printed = Math.acos((d1 ** 2 + d2 ** 2 - chord ** 2) / (2 * d1 * d2)) / DEG;
      expect(Math.abs(geostationaryTopocentricSeparationDeg(at(c), c.sat1, c.sat2) / printed - 1), JSON.stringify(c)).toBeLessThan(0.005);
    }
  });
  it('rejects a latitude over 90 degrees, values that are not finite, and the skew at the zenith', () => {
    const site = { latitudeDeg: 0, longitudeDeg: 10 };
    expect(() => geostationaryLookAngles({ ...site, latitudeDeg: 90.1 }, 0)).toThrow(RftkDomainError);
    expect(() => geostationaryLookAngles({ ...site, longitudeDeg: Number.NaN }, 0)).toThrow(RftkDomainError);
    expect(() => geostationaryLookAngles({ ...site, heightM: Number.POSITIVE_INFINITY }, 0)).toThrow(RftkDomainError);
    expect(() => geostationaryTopocentricSeparationDeg(site, 0, Number.NaN)).toThrow(RftkDomainError);
    expect(() => geostationaryPolarizationSkewDeg(site, 10)).toThrow(RftkDomainError);
  });
});

describe('Radio Regulations Appendix 8, noise rise between geostationary networks', () => {
  // Annex 4, "Example of an application of Appendix 8": two identical networks 5 degrees apart.
  const uplink = { powerDensityDbWPerHz: -37, transmitGainDbi: 14.5, receiveGainDbi: 15.5, pathLossDb: 200 };
  const downlink = { powerDensityDbWPerHz: -57, transmitGainDbi: 15.5, receiveGainDbi: 14.5, pathLossDb: 196 };
  it('Annex 4 example: 145 K at the satellite and 3.6 K at the earth station', () => {
    expect(Math.abs(interferingEmissionNoiseRiseK(uplink) - 145)).toBeLessThan(0.5);
    expect(Math.abs(interferingEmissionNoiseRiseK(downlink) - 3.6)).toBeLessThan(0.05);
  });
  it('Annex 4 example: 8.2 K for the whole link, which is 7.8 percent of 105 K', () => {
    const rise = equivalentLinkNoiseRiseK({
      satelliteRiseK: interferingEmissionNoiseRiseK(uplink),
      earthStationRiseK: interferingEmissionNoiseRiseK(downlink),
      transmissionGain: 10 ** -1.5,
    });
    expect(Math.abs(rise - 8.2)).toBeLessThan(0.05);
    expect(Math.abs((rise / 105) * 100 - 7.8)).toBeLessThan(0.05);
  });
  it('Annex 4 example: the dish gain of 14.5 dBi at 5 degrees is that of the F.699-9 pattern', () => {
    const gain = f699ReferencePatternDbi({ frequencyGHz: 6.175, diameterOverWavelength: 200, peakGainDbi: 53.7, offAxisDeg: 5 });
    expect(Math.abs(gain - 14.5)).toBeLessThan(0.05);
  });
  it('the path loss of the example is that of a geostationary range, to the 1 dB of its print', () => {
    const { rangeM } = geostationaryLookAngles({ latitudeDeg: 45, longitudeDeg: 0 }, 0);
    expect(Math.abs(freeSpacePathLossDb({ distanceM: rangeM, frequencyHz: 6.175e9 }) - 200)).toBeLessThan(0.5);
    expect(Math.abs(freeSpacePathLossDb({ distanceM: rangeM, frequencyHz: 3.95e9 }) - 196)).toBeLessThan(0.5);
  });
  it('section 2.2.3: isolation divides its own part only', () => {
    const parts = { satelliteRiseK: 40, earthStationRiseK: 6, transmissionGain: 0.1 };
    expect(equivalentLinkNoiseRiseK(parts)).toBeCloseTo(10, 12);
    expect(equivalentLinkNoiseRiseK({ ...parts, uplinkIsolation: 4 })).toBeCloseTo(7, 12);
    expect(equivalentLinkNoiseRiseK({ ...parts, downlinkIsolation: 1.5 })).toBeCloseTo(8, 12);
  });
  it('rejects negative rises, an isolation of 0 and values that are not finite', () => {
    const parts = { satelliteRiseK: 40, earthStationRiseK: 6, transmissionGain: 0.1 };
    expect(() => equivalentLinkNoiseRiseK({ ...parts, satelliteRiseK: -1 })).toThrow(RftkDomainError);
    expect(() => equivalentLinkNoiseRiseK({ ...parts, earthStationRiseK: -1 })).toThrow(RftkDomainError);
    expect(() => equivalentLinkNoiseRiseK({ ...parts, transmissionGain: -1 })).toThrow(RftkDomainError);
    expect(() => equivalentLinkNoiseRiseK({ ...parts, uplinkIsolation: 0 })).toThrow(RftkDomainError);
    expect(() => equivalentLinkNoiseRiseK({ ...parts, downlinkIsolation: 0 })).toThrow(RftkDomainError);
    for (const key of ['powerDensityDbWPerHz', 'transmitGainDbi', 'receiveGainDbi', 'pathLossDb'])
      expect(() => interferingEmissionNoiseRiseK({ ...uplink, [key]: Number.NaN }), key).toThrow(RftkDomainError);
  });
});
