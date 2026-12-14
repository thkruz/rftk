import { describe, expect, it } from 'vitest';
import { combineCarrierToNoiseDb, intermodCarrierToNoiseDensityDbHz, transparentTransponderCn0DbHz } from '../src';

// Expected values: validation/benchmarks/link-b2dec.py (mpmath, 50 digits; numerical integration of a flat PSD for
// the interference cases). Sources: ITU-R SM.337-6 eq. (2); ITU Handbook on Satellite Communications (FSS), 3rd ed.
// 2002, sections 2.1.5.2, 2.3.4.1 to 2.3.4.3, relations (34) and (35). Derivations: docs/validation/derivations.md.

describe('B2 decision 3a: IM power to C/IM0 conversion (uniform intermodulation spectral density)', () => {
  const im = (carrierEirpDbw: number, intermodEirpDbw: number, bandwidthHz: number) =>
    intermodCarrierToNoiseDensityDbHz({ carrierEirpDbw, intermodEirpDbw, bandwidthHz });

  it('intermodCarrierToNoiseDensityDbHz: carrier 10 dBW, IM total -20 dBW over 36 MHz gives 105.563025008 dB-Hz', () => {
    expect(im(10, -20, 36e6)).toBeCloseTo(105.5630250076729, 9);
  });

  it('intermodCarrierToNoiseDensityDbHz: carrier -10.6 dBW with IM -33.0 dBW per 4 kHz (Handbook Table AN2-3d input value) gives 58.4205999133 dB-Hz', () => {
    expect(im(-10.6, -33, 4000)).toBeCloseTo(58.42059991327962, 9);
  });

  it('intermodCarrierToNoiseDensityDbHz: equal carrier and IM power over 1 Hz gives 0 dB-Hz; 25.3 dBW against -8.7 dBW over 2.5 MHz gives 97.9794000867 dB-Hz', () => {
    expect(im(0, 0, 1)).toBeCloseTo(0, 12);
    expect(im(25.3, -8.7, 2.5e6)).toBeCloseTo(97.97940008672037, 9);
  });
});

describe('B2 decision 3b: reciprocal combination 1/(C/N0)total = sum of 1/(C/X0) (Handbook relations 34 and 35)', () => {
  it('combineCarrierToNoiseDb: two equal 80 dB-Hz terms combine to 76.98970004 dB-Hz (3.0103 dB down)', () => {
    expect(combineCarrierToNoiseDb([80, 80])).toBeCloseTo(76.98970004336019, 9);
  });

  it('combineCarrierToNoiseDb: uplink 85 and downlink 80 dB-Hz combine to 78.80668952 dB-Hz (relation 34)', () => {
    expect(combineCarrierToNoiseDb([85, 80])).toBeCloseTo(78.80668951933905, 9);
  });

  it('combineCarrierToNoiseDb: four terms 85.5, 79.2, 91.7 and 88.4 dB-Hz combine to 77.70508859 dB-Hz (relation 35); one term is unchanged; a dominant 60 dB-Hz term stays at 59.99956573', () => {
    expect(combineCarrierToNoiseDb([85.5, 79.2, 91.7, 88.4])).toBeCloseTo(77.70508858569866, 9);
    expect(combineCarrierToNoiseDb([72.3])).toBeCloseTo(72.3, 12);
    expect(combineCarrierToNoiseDb([60, 100])).toBeCloseTo(59.99956572723137, 9);
  });

  it('transparentTransponderCn0DbHz: uplink 85, downlink 80 and IM 90 dB-Hz combine to 78.48866895 dB-Hz', () => {
    expect(transparentTransponderCn0DbHz({ uplinkCn0DbHz: 85, downlinkCn0DbHz: 80, intermodCn0DbHz: 90 })).toBeCloseTo(
      78.48866895255286,
      9,
    );
  });
});
