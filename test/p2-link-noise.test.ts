import { describe, expect, it } from 'vitest';
import {
  BOLTZMANN_DBW_PER_K_HZ,
  carrierToNoiseDb,
  carrierToNoiseDensityDbHz,
  cascadeNoise,
  gOverTDbPerK,
  noiseDensityDbwPerHz,
  noiseFigureDbToTemperatureK,
  noiseTemperatureKToNoiseFigureDb,
  passiveLossNoiseTemperatureK,
  REFERENCE_TEMPERATURE_K,
  RftkDomainError,
  skyNoiseTemperatureK,
  systemNoiseTemperatureK,
  thermalNoisePowerW,
} from '../src';

// Published: ITU-R P.372-16 section 1.2.1 eqs (1)-(6), (9) (T0 = 290 K, k = 1.38e-23, Pn = Fa + B - 204 dBW),
// NAWCWD TP 8347 4th ed. section 5-2 p. 5-2.4 (kT0B, -174 dBm/Hz). Analytical values come from
// validation/benchmarks/link-core-p2.py (mpmath, written from the printed equations).

describe('P2 link noise: reference temperature and Boltzmann constant', () => {
  it('REFERENCE_TEMPERATURE_K: P.372-16 section 1.2.1 prints T0 as 290 K and TP 8347 p. 5-2.4 prints the IEEE convention of 290 K', () => {
    expect(REFERENCE_TEMPERATURE_K).toBe(290);
  });

  it('BOLTZMANN_DBW_PER_K_HZ: 10 log10(1.380649e-23) = -228.599167173218 dBW/K/Hz (mpmath); P.372 prints -204 dBW at 290 K', () => {
    expect(BOLTZMANN_DBW_PER_K_HZ).toBeCloseTo(-228.599167173218, 12);
    expect(Math.abs(BOLTZMANN_DBW_PER_K_HZ + 10 * Math.log10(290) - -204)).toBeLessThan(0.03);
  });
});

describe('P2 link noise: thermal noise power and density', () => {
  it('thermalNoisePowerW: kT0 per Hz is 4.0038821e-21 W; TP 8347 table prints 4e-21 W, -204 dBW, -174 dBm', () => {
    const p = thermalNoisePowerW({ temperatureK: 290, bandwidthHz: 1 });
    expect(p).toBeCloseTo(4.0038821e-21, 27);
    expect(Math.abs(p - 4e-21) / 4e-21).toBeLessThan(0.002);
    expect(10 * Math.log10(p)).toBeCloseTo(-203.975187194228, 10);
    expect(Math.abs(10 * Math.log10(p) + 204)).toBeLessThan(0.03);
  });

  it('thermalNoisePowerW: 290 K over 1 MHz is -113.9751872 dBm and over 1 GHz -83.9751872 dBm; TP 8347 prints -114 and -84', () => {
    const dbm = (b: number) => 10 * Math.log10(thermalNoisePowerW({ temperatureK: 290, bandwidthHz: b })) + 30;
    expect(dbm(1e6)).toBeCloseTo(-113.975187194228, 10);
    expect(dbm(1e9)).toBeCloseTo(-83.9751871942281, 10);
    expect(Math.abs(dbm(1e6) + 114)).toBeLessThan(0.03);
    expect(Math.abs(dbm(1e9) + 84)).toBeLessThan(0.03);
  });

  it('thermalNoisePowerW: 100 K over 2 MHz is 2.761298e-15 W (mpmath, exact SI k)', () => {
    expect(thermalNoisePowerW({ temperatureK: 100, bandwidthHz: 2e6 })).toBeCloseTo(2.761298e-15, 21);
  });

  it('thermalNoisePowerW: zero temperature or zero bandwidth gives zero, negative and NaN inputs throw', () => {
    expect(thermalNoisePowerW({ temperatureK: 0, bandwidthHz: 1e6 })).toBe(0);
    expect(thermalNoisePowerW({ temperatureK: 290, bandwidthHz: 0 })).toBe(0);
    expect(() => thermalNoisePowerW({ temperatureK: -1, bandwidthHz: 1 })).toThrow(RftkDomainError);
    expect(() => thermalNoisePowerW({ temperatureK: 290, bandwidthHz: -1 })).toThrow(RftkDomainError);
    expect(() => thermalNoisePowerW({ temperatureK: Number.NaN, bandwidthHz: 1 })).toThrow(RftkDomainError);
  });

  it('noiseDensityDbwPerHz: 290 K is -203.97518719 dBW/Hz (P.372 eq. 6 prints -204), 100 K is -208.59916717, 2.7 K is -224.28552953', () => {
    expect(noiseDensityDbwPerHz(290)).toBeCloseTo(-203.975187194228, 10);
    expect(Math.abs(noiseDensityDbwPerHz(290) + 204)).toBeLessThan(0.03);
    expect(noiseDensityDbwPerHz(100)).toBeCloseTo(-208.599167173218, 10);
    expect(noiseDensityDbwPerHz(2.7)).toBeCloseTo(-224.285529531628, 10);
  });

  it('noiseDensityDbwPerHz: zero, negative and NaN temperature throw', () => {
    expect(() => noiseDensityDbwPerHz(0)).toThrow(RftkDomainError);
    expect(() => noiseDensityDbwPerHz(-5)).toThrow(RftkDomainError);
    expect(() => noiseDensityDbwPerHz(Number.NaN)).toThrow(RftkDomainError);
  });
});

describe('P2 link noise: noise figure, noise temperature and passive loss', () => {
  it('noiseFigureDbToTemperatureK: 0.8 dB = 58.6566860390497 K, 1 dB = 75.08836942 K, 10 dB = 2610 K, 0 dB = 0 K (T0 (F - 1), mpmath)', () => {
    expect(noiseFigureDbToTemperatureK(0.8)).toBeCloseTo(58.6566860390497, 10);
    expect(noiseFigureDbToTemperatureK(1)).toBeCloseTo(75.0883694203085, 10);
    expect(noiseFigureDbToTemperatureK(10)).toBeCloseTo(2610, 9);
    expect(noiseFigureDbToTemperatureK(0)).toBe(0);
  });

  it('noiseFigureDbToTemperatureK: 3.0103 dB (factor 2) equals T0 = 290 K, the P.372 eq. 9 relation f = Ta/T0 read at f = 2', () => {
    expect(noiseFigureDbToTemperatureK(3.01029995663981)).toBeCloseTo(290, 9);
  });

  it('noiseFigureDbToTemperatureK: negative or NaN noise figure throws', () => {
    expect(() => noiseFigureDbToTemperatureK(-0.1)).toThrow(RftkDomainError);
    expect(() => noiseFigureDbToTemperatureK(Number.NaN)).toThrow(RftkDomainError);
  });

  it('noiseTemperatureKToNoiseFigureDb: 290 K = 3.0102999566 dB, 50 K = 0.6908091914 dB, 870 K = 6.0205999133 dB, 0 K = 0 dB', () => {
    expect(noiseTemperatureKToNoiseFigureDb(290)).toBeCloseTo(3.01029995663981, 12);
    expect(noiseTemperatureKToNoiseFigureDb(50)).toBeCloseTo(0.69080919143299, 12);
    expect(noiseTemperatureKToNoiseFigureDb(870)).toBeCloseTo(6.02059991327962, 12);
    expect(noiseTemperatureKToNoiseFigureDb(0)).toBe(0);
  });

  it('noiseTemperatureKToNoiseFigureDb: negative or NaN temperature throws', () => {
    expect(() => noiseTemperatureKToNoiseFigureDb(-1)).toThrow(RftkDomainError);
    expect(() => noiseTemperatureKToNoiseFigureDb(Number.NaN)).toThrow(RftkDomainError);
  });

  it('passiveLossNoiseTemperatureK: P.372 eq. 3 (fc = 1 + (lc - 1) Tc/T0) gives (l - 1) Tc: 1 dB at 290 K = 75.0883694 K, 3 dB = 288.6260713 K, 10 dB = 2610 K', () => {
    expect(passiveLossNoiseTemperatureK({ lossDb: 1, physicalTemperatureK: 290 })).toBeCloseTo(75.0883694203085, 10);
    expect(passiveLossNoiseTemperatureK({ lossDb: 3, physicalTemperatureK: 290 })).toBeCloseTo(288.626071340975, 10);
    expect(passiveLossNoiseTemperatureK({ lossDb: 10, physicalTemperatureK: 290 })).toBeCloseTo(2610, 9);
    expect(passiveLossNoiseTemperatureK({ lossDb: 0.5, physicalTemperatureK: 270 })).toBeCloseTo(32.9449826615301, 10);
  });

  it('passiveLossNoiseTemperatureK: zero loss or a 0 K load gives zero, negative loss or temperature and NaN throw', () => {
    expect(passiveLossNoiseTemperatureK({ lossDb: 0, physicalTemperatureK: 290 })).toBe(0);
    expect(passiveLossNoiseTemperatureK({ lossDb: 3, physicalTemperatureK: 0 })).toBe(0);
    expect(() => passiveLossNoiseTemperatureK({ lossDb: -1, physicalTemperatureK: 290 })).toThrow(RftkDomainError);
    expect(() => passiveLossNoiseTemperatureK({ lossDb: 1, physicalTemperatureK: -1 })).toThrow(RftkDomainError);
    expect(() => passiveLossNoiseTemperatureK({ lossDb: Number.NaN, physicalTemperatureK: 290 })).toThrow(RftkDomainError);
  });
});

describe('P2 link noise: cascade, system temperature, G/T and sky noise', () => {
  const feed1dB = { gainDb: -1, noiseTemperatureK: 75.0883694203085 }; // (l - 1) T0 for 1 dB at 290 K

  it('cascadeNoise: P.372 eq. 5 for a 1 dB feeder at T0 then a 50 K LNA gives Te = T0 (lc fr - 1) = 138.03464001 K', () => {
    const r = cascadeNoise([feed1dB, { gainDb: 20, noiseTemperatureK: 50 }]);
    expect(r.noiseTemperatureK).toBeCloseTo(138.034640010017, 9);
    expect(r.gainDb).toBeCloseTo(19, 12);
  });

  it('cascadeNoise: P.372 eq. 5 for 1 dB and 0.5 dB feeders at T0 then a 50 K receiver gives Te = T0 (lc lt fr - 1) = 190.26276517 K', () => {
    const r = cascadeNoise([
      { gainDb: -1, noiseTemperatureK: 75.0883694203085 },
      { gainDb: -0.5, noiseTemperatureK: 290 * (10 ** 0.05 - 1) },
      { gainDb: 0, noiseTemperatureK: 50 },
    ]);
    expect(r.noiseTemperatureK).toBeCloseTo(190.262765171736, 9);
    expect(r.gainDb).toBeCloseTo(-1.5, 12);
  });

  it('cascadeNoise: P.372 eq. 1 (noise-factor form) for feeder, 50 K / 20 dB LNA, 400 K receiver gives 143.0703416572 K and 19 dB', () => {
    const r = cascadeNoise([feed1dB, { gainDb: 20, noiseTemperatureK: 50 }, { gainDb: 0, noiseTemperatureK: 400 }]);
    expect(r.noiseTemperatureK).toBeCloseTo(143.070341657194, 9);
    expect(r.gainDb).toBeCloseTo(19, 12);
  });

  it('cascadeNoise: Friis for a 30 K / 15 dB stage then a 120 K stage gives 33.7947331922 K', () => {
    expect(
      cascadeNoise([
        { gainDb: 15, noiseTemperatureK: 30 },
        { gainDb: 0, noiseTemperatureK: 120 },
      ]).noiseTemperatureK,
    ).toBeCloseTo(33.7947331922021, 9);
  });

  it('cascadeNoise: a single stage returns itself, an empty list and negative stage temperatures throw', () => {
    const one = cascadeNoise([{ gainDb: 12, noiseTemperatureK: 77 }]);
    expect(one.noiseTemperatureK).toBe(77);
    expect(one.gainDb).toBeCloseTo(12, 12);
    expect(() => cascadeNoise([])).toThrow(RftkDomainError);
    expect(() => cascadeNoise([{ gainDb: 0, noiseTemperatureK: -1 }])).toThrow(RftkDomainError);
    expect(() => cascadeNoise([{ gainDb: Number.NaN, noiseTemperatureK: 1 }])).toThrow(RftkDomainError);
  });

  it('systemNoiseTemperatureK: Ts = Ta + Te (P.372 eq. 1 with eq. 9, T0 f = Ta + receiver part): 50 K + 138.03464 K = 188.03464 K', () => {
    expect(systemNoiseTemperatureK({ antennaTemperatureK: 50, receiverTemperatureK: 138.034640010017 })).toBeCloseTo(188.034640010017, 12);
    expect(systemNoiseTemperatureK({ antennaTemperatureK: 0, receiverTemperatureK: 0 })).toBe(0);
  });

  it('systemNoiseTemperatureK: negative or NaN antenna or receiver temperature throws', () => {
    expect(() => systemNoiseTemperatureK({ antennaTemperatureK: -1, receiverTemperatureK: 10 })).toThrow(RftkDomainError);
    expect(() => systemNoiseTemperatureK({ antennaTemperatureK: 10, receiverTemperatureK: Number.NaN })).toThrow(RftkDomainError);
  });

  it('gOverTDbPerK: 40 dBi over 100 K is 20 dB/K and 30 dBi over 290 K is 5.37602002 dB/K; S.733-1 defines G/T as antenna gain over system temperature', () => {
    expect(gOverTDbPerK({ gainDbi: 40, systemTemperatureK: 100 })).toBeCloseTo(20, 12);
    expect(gOverTDbPerK({ gainDbi: 30, systemTemperatureK: 290 })).toBeCloseTo(5.37602002101044, 12);
  });

  it('gOverTDbPerK: zero or negative temperature and non-finite gain throw', () => {
    expect(() => gOverTDbPerK({ gainDbi: 40, systemTemperatureK: 0 })).toThrow(RftkDomainError);
    expect(() => gOverTDbPerK({ gainDbi: 40, systemTemperatureK: -1 })).toThrow(RftkDomainError);
    expect(() => gOverTDbPerK({ gainDbi: Number.NaN, systemTemperatureK: 100 })).toThrow(RftkDomainError);
  });

  it('skyNoiseTemperatureK: P.618-14 eq. 69 at A = 0 dB returns the background 2.7 K exactly', () => {
    expect(skyNoiseTemperatureK({ attenuationDb: 0, mediumTemperatureK: 275, backgroundTemperatureK: 2.7 })).toBeCloseTo(2.7, 12);
  });

  it('skyNoiseTemperatureK: P.618-14 eq. 69 at A = 30 dB gives 274.7277 K and at A = 10 dB with Tm = 260 K gives 234.27 K', () => {
    expect(skyNoiseTemperatureK({ attenuationDb: 30, mediumTemperatureK: 275, backgroundTemperatureK: 2.7 })).toBeCloseTo(274.7277, 10);
    expect(skyNoiseTemperatureK({ attenuationDb: 10, mediumTemperatureK: 260, backgroundTemperatureK: 2.7 })).toBeCloseTo(234.27, 10);
  });

  it('skyNoiseTemperatureK: large attenuation tends to the medium temperature, negative attenuation and NaN throw', () => {
    expect(skyNoiseTemperatureK({ attenuationDb: 400, mediumTemperatureK: 275, backgroundTemperatureK: 2.7 })).toBeCloseTo(275, 12);
    expect(() => skyNoiseTemperatureK({ attenuationDb: -1, mediumTemperatureK: 275, backgroundTemperatureK: 2.7 })).toThrow(
      RftkDomainError,
    );
    expect(() => skyNoiseTemperatureK({ attenuationDb: Number.NaN, mediumTemperatureK: 275, backgroundTemperatureK: 2.7 })).toThrow(
      RftkDomainError,
    );
  });
});

describe('P2 link noise: carrier to noise ratios', () => {
  it('carrierToNoiseDensityDbHz: -150 dBW over 100 K is 58.59916717 dB-Hz and -120 dBW over 290 K is 83.97518719 dB-Hz (C / kT, mpmath)', () => {
    expect(carrierToNoiseDensityDbHz({ carrierDbw: -150, systemTemperatureK: 100 })).toBeCloseTo(58.5991671732177, 10);
    expect(carrierToNoiseDensityDbHz({ carrierDbw: -120, systemTemperatureK: 290 })).toBeCloseTo(83.9751871942281, 10);
  });

  it('carrierToNoiseDensityDbHz: raising the temperature tenfold lowers C/N0 by exactly 10 dB, zero temperature and NaN carrier throw', () => {
    const a = carrierToNoiseDensityDbHz({ carrierDbw: -140, systemTemperatureK: 50 });
    const b = carrierToNoiseDensityDbHz({ carrierDbw: -140, systemTemperatureK: 500 });
    expect(a - b).toBeCloseTo(10, 12);
    expect(() => carrierToNoiseDensityDbHz({ carrierDbw: -140, systemTemperatureK: 0 })).toThrow(RftkDomainError);
    expect(() => carrierToNoiseDensityDbHz({ carrierDbw: Number.NaN, systemTemperatureK: 100 })).toThrow(RftkDomainError);
  });

  it('carrierToNoiseDb: 70 dB-Hz in 36 MHz is -5.563025008 dB (C / kTB, mpmath); a 1 Hz bandwidth leaves C/N0 unchanged', () => {
    expect(carrierToNoiseDb({ cn0DbHz: 70, noiseBandwidthHz: 36e6 })).toBeCloseTo(-5.56302500767287, 10);
    expect(carrierToNoiseDb({ cn0DbHz: 70, noiseBandwidthHz: 1 })).toBe(70);
  });

  it('carrierToNoiseDb: zero or negative bandwidth and non-finite C/N0 throw', () => {
    expect(() => carrierToNoiseDb({ cn0DbHz: 70, noiseBandwidthHz: 0 })).toThrow(RftkDomainError);
    expect(() => carrierToNoiseDb({ cn0DbHz: 70, noiseBandwidthHz: -1 })).toThrow(RftkDomainError);
    expect(() => carrierToNoiseDb({ cn0DbHz: Number.NaN, noiseBandwidthHz: 1e6 })).toThrow(RftkDomainError);
  });
});
