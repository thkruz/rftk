import { describe, expect, it } from 'vitest';
import { BOLTZMANN_J_PER_K, DEG_TO_RAD, DVB_S2_KBCH_NORMAL, SPEED_OF_LIGHT_M_PER_S } from '../src';

// Every expected value below is typed from the publication, not taken from rftk.
describe('printed constants', () => {
  it('SI Brochure 9th edition Table 1: k = 1.380649e-23 J/K and c = 299792458 m/s exactly', () => {
    expect(BOLTZMANN_J_PER_K).toBe(1.380649e-23);
    expect(SPEED_OF_LIGHT_M_PER_S).toBe(299792458);
  });

  it('SI Brochure 9th edition Table 8: the degree is pi/180 rad', () => {
    expect(DEG_TO_RAD).toBe(Math.PI / 180);
    expect(DEG_TO_RAD * 180).toBeCloseTo(Math.PI, 15);
  });

  it('ETSI EN 302 307-1 V1.4.1 Table 5a: Kbch for the eleven normal-FECFRAME code rates', () => {
    expect({ ...DVB_S2_KBCH_NORMAL }).toEqual({
      '1/4': 16008,
      '1/3': 21408,
      '2/5': 25728,
      '1/2': 32208,
      '3/5': 38688,
      '2/3': 43040,
      '3/4': 48408,
      '4/5': 51648,
      '5/6': 53840,
      '8/9': 57472,
      '9/10': 58192,
    });
  });
});
