import { describe, expect, it } from 'vitest';
import {
  antennaTemperatureAtReceiverInputK,
  antennaTemperatureFromRegionsK,
  brightnessTemperatureToFluxDensityJy,
  externalNoiseFigureDbToTemperatureK,
  externalNoiseTemperatureKToFigureDb,
  galacticBrightnessTemperatureK,
  galacticNoiseFigureDb,
  manMadeNoiseFigureDb,
  meanRadiatingTemperatureK,
  RftkDomainError,
  sourceAntennaTemperatureK,
} from '../src';

// Published: ITU-R P.372-16 eqs (9), (13)-(15) and Table 1 (P.372-18 eqs 9, 15-17, same constants), ITU-R P.618-14 eq. (70),
// ITU Handbook on Satellite Communications (FSS) 3rd ed. eqs (22), (23), MIT 6.661 Lecture 9.
// Expected values: validation/reference/radio-noise-p372.py (mpmath, 50 digits, from the printed equations, not from rftk).
// Tolerance for closed forms: relative 1e-12 (float64 evaluation of pow/log10 chains, about 10 ulp, against 50-digit values).

function near(actual: number, expected: number, rel = 1e-12): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(rel * Math.max(Math.abs(expected), 1e-300) + 1e-300);
}

describe('P.372 external noise factor and temperature', () => {
  it('externalNoiseFigureDbToTemperatureK: Ta = 290 10^(Fa/10), eq. (9)', () => {
    near(externalNoiseFigureDbToTemperatureK(6), 1154.510794605142);
    near(externalNoiseFigureDbToTemperatureK(-41.9), 0.018723972642005);
    near(externalNoiseFigureDbToTemperatureK(0), 290);
    near(externalNoiseFigureDbToTemperatureK(98), 1829776298992.5603);
  });
  it('externalNoiseTemperatureKToFigureDb: Fa = 10 log10(Ta/290), eq. (9)', () => {
    near(externalNoiseTemperatureKToFigureDb(1154), 5.998078109207565);
    near(externalNoiseTemperatureKToFigureDb(290), 0);
    expect(() => externalNoiseTemperatureKToFigureDb(0)).toThrow(RftkDomainError);
    expect(() => externalNoiseFigureDbToTemperatureK(Number.NaN)).toThrow(RftkDomainError);
  });
});

describe('P.372 galactic noise', () => {
  it('galacticNoiseFigureDb: Fam = 52 - 23 log10 f, eq. (13): 10 MHz 29, 30 MHz, 100 MHz 6 dB', () => {
    near(galacticNoiseFigureDb(10), 29);
    near(galacticNoiseFigureDb(30), 18.026211141447764);
    near(galacticNoiseFigureDb(100), 6);
  });
  it('galacticNoiseFigureDb: above 100 MHz, below 10 MHz, at or below 0 and NaN throw', () => {
    expect(() => galacticNoiseFigureDb(100.0001)).toThrow(RftkDomainError);
    expect(() => galacticNoiseFigureDb(9.9999)).toThrow(RftkDomainError);
    expect(() => galacticNoiseFigureDb(1)).toThrow(RftkDomainError);
    expect(() => galacticNoiseFigureDb(0)).toThrow(RftkDomainError);
    expect(() => galacticNoiseFigureDb(-1)).toThrow(RftkDomainError);
    expect(() => galacticNoiseFigureDb(Number.NaN)).toThrow(RftkDomainError);
  });
  it('galacticBrightnessTemperatureK: P.372-16 printed example, 200 K at 408 MHz to 1 GHz gives 19.7 K (printed to 0.1 K)', () => {
    const t = galacticBrightnessTemperatureK({
      referenceBrightnessAboveBackgroundK: 200,
      referenceFrequencyHz: 408e6,
      frequencyHz: 1e9,
      cosmicBackgroundK: 2.7,
    });
    expect(Math.abs(t - 19.7)).toBeLessThan(0.05);
  });
  it('galacticBrightnessTemperatureK: eq. (14) to 1 GHz, 5 GHz and 150 MHz, and f = f0 returns reference plus background', () => {
    const p = { referenceFrequencyHz: 408e6, cosmicBackgroundK: 2.7 };
    near(galacticBrightnessTemperatureK({ ...p, referenceBrightnessAboveBackgroundK: 200, frequencyHz: 1e9 }), 19.695949975849462);
    near(galacticBrightnessTemperatureK({ ...p, referenceBrightnessAboveBackgroundK: 50, frequencyHz: 5e9 }), 2.750829746164167);
    near(galacticBrightnessTemperatureK({ ...p, referenceBrightnessAboveBackgroundK: 300, frequencyHz: 150e6 }), 4703.651177918417);
    near(galacticBrightnessTemperatureK({ ...p, referenceBrightnessAboveBackgroundK: 80, frequencyHz: 408e6 }), 82.7);
  });
  it('galacticBrightnessTemperatureK: non-positive frequencies and negative temperatures throw', () => {
    const ok = { referenceBrightnessAboveBackgroundK: 1, referenceFrequencyHz: 408e6, frequencyHz: 1e9, cosmicBackgroundK: 2.7 };
    expect(() => galacticBrightnessTemperatureK({ ...ok, frequencyHz: 0 })).toThrow(RftkDomainError);
    expect(() => galacticBrightnessTemperatureK({ ...ok, referenceFrequencyHz: -1 })).toThrow(RftkDomainError);
    expect(() => galacticBrightnessTemperatureK({ ...ok, referenceBrightnessAboveBackgroundK: -1 })).toThrow(RftkDomainError);
    expect(() => galacticBrightnessTemperatureK({ ...ok, cosmicBackgroundK: Number.NaN })).toThrow(RftkDomainError);
  });
});

describe('P.372 man-made noise', () => {
  const table: [string, number, number][] = [
    ['city', 0.3, 91.28374124426536],
    ['city', 1, 76.8],
    ['city', 10, 49.1],
    ['city', 100, 21.4],
    ['city', 250, 10.377061759784558],
    ['residential', 0.3, 86.98374124426535],
    ['residential', 1, 72.5],
    ['residential', 10, 44.8],
    ['residential', 100, 17.1],
    ['residential', 250, 6.077061759784558],
    ['rural', 0.3, 81.68374124426535],
    ['rural', 1, 67.2],
    ['rural', 10, 39.5],
    ['rural', 100, 11.8],
    ['rural', 250, 0.7770617597845583],
    ['quiet-rural', 0.3, 68.55433211501766],
    ['quiet-rural', 1, 53.6],
    ['quiet-rural', 10, 25],
    ['quiet-rural', 30, 11.354332115017654],
  ];
  it.each(table)('manMadeNoiseFigureDb: Fam = c - d log10 f, Table 1, %s at %d MHz', (environment, f, expected) => {
    near(manMadeNoiseFigureDb({ environment: environment as 'city', frequencyMhz: f }), expected);
  });
  it('manMadeNoiseFigureDb: outside 0.3 to 250 MHz, NaN and an unknown environment throw', () => {
    expect(() => manMadeNoiseFigureDb({ environment: 'city', frequencyMhz: 0.29 })).toThrow(RftkDomainError);
    expect(() => manMadeNoiseFigureDb({ environment: 'city', frequencyMhz: 250.1 })).toThrow(RftkDomainError);
    expect(() => manMadeNoiseFigureDb({ environment: 'quiet-rural', frequencyMhz: 30.001 })).toThrow(RftkDomainError);
    expect(() => manMadeNoiseFigureDb({ environment: 'quiet-rural', frequencyMhz: 100 })).toThrow(RftkDomainError);
    expect(() => manMadeNoiseFigureDb({ environment: 'rural', frequencyMhz: Number.NaN })).toThrow(RftkDomainError);
    expect(() => manMadeNoiseFigureDb({ environment: 'indoor' as 'city', frequencyMhz: 10 })).toThrow(RftkDomainError);
  });
});

describe('P.618-14 mean radiating temperature', () => {
  it('meanRadiatingTemperatureK: Tmr = 37.34 + 0.81 Ts, eq. (70)', () => {
    near(meanRadiatingTemperatureK(250), 239.84);
    near(meanRadiatingTemperatureK(273.15), 258.5915);
    near(meanRadiatingTemperatureK(288.15), 270.7415);
    near(meanRadiatingTemperatureK(300), 280.34);
    near(meanRadiatingTemperatureK(1), 38.15);
  });
  it('meanRadiatingTemperatureK: zero, negative and NaN surface temperature throw', () => {
    expect(() => meanRadiatingTemperatureK(0)).toThrow(RftkDomainError);
    expect(() => meanRadiatingTemperatureK(-5)).toThrow(RftkDomainError);
    expect(() => meanRadiatingTemperatureK(Number.NaN)).toThrow(RftkDomainError);
  });
});

describe('Solar and lunar antenna temperature', () => {
  it('sourceAntennaTemperatureK: Ta = S Ae / (2 k), Ae = G lambda^2 / (4 pi), against mpmath', () => {
    near(sourceAntennaTemperatureK({ fluxDensityJy: 1e6, antennaGainDbi: 40, frequencyHz: 10e9 }), 259.0110327197652);
    near(sourceAntennaTemperatureK({ fluxDensityJy: 5e4, antennaGainDbi: 30, frequencyHz: 2e9 }), 32.37637908997065);
    near(sourceAntennaTemperatureK({ fluxDensityJy: 1, antennaGainDbi: 0, frequencyHz: 1e9 }), 0.000002590110327197652);
    near(sourceAntennaTemperatureK({ fluxDensityJy: 1e4, antennaGainDbi: 50, frequencyHz: 12e9 }), 17.986877272205916);
    expect(sourceAntennaTemperatureK({ fluxDensityJy: 0, antennaGainDbi: 40, frequencyHz: 10e9 })).toBe(0);
  });
  it('brightnessTemperatureToFluxDensityJy: S = 2 k Tb Omega / lambda^2 in Jy, against mpmath', () => {
    const omegaSun = 6.8018163e-5; // value printed by the script (0.5333 deg disc)
    const sun = brightnessTemperatureToFluxDensityJy({ brightnessTemperatureK: 1e4, sourceSolidAngleSr: omegaSun, frequencyHz: 10e9 });
    expect(Math.abs(sun - 2089761.7246019356) / 2089761.7246).toBeLessThan(1e-7); // omega typed to 8 digits
    near(
      brightnessTemperatureToFluxDensityJy({ brightnessTemperatureK: 1, sourceSolidAngleSr: 1e-6, frequencyHz: 1e9 }),
      0.030723583744807444,
    );
  });
  it('sourceAntennaTemperatureK with brightnessTemperatureToFluxDensityJy equals Tb Omega G / (4 pi) (Staelin, Lecture 9)', () => {
    const omega = Math.PI * ((0.2666 * Math.PI) / 180) ** 2;
    const s = brightnessTemperatureToFluxDensityJy({ brightnessTemperatureK: 1e4, sourceSolidAngleSr: omega, frequencyHz: 10e9 });
    near(sourceAntennaTemperatureK({ fluxDensityJy: s, antennaGainDbi: 40, frequencyHz: 10e9 }), 541.2713424273849, 1e-11);
  });
  it('source temperature functions: negative flux, temperature, solid angle or non-positive frequency throw', () => {
    expect(() => sourceAntennaTemperatureK({ fluxDensityJy: -1, antennaGainDbi: 0, frequencyHz: 1e9 })).toThrow(RftkDomainError);
    expect(() => sourceAntennaTemperatureK({ fluxDensityJy: 1, antennaGainDbi: Number.NaN, frequencyHz: 1e9 })).toThrow(RftkDomainError);
    expect(() => sourceAntennaTemperatureK({ fluxDensityJy: 1, antennaGainDbi: 0, frequencyHz: 0 })).toThrow(RftkDomainError);
    expect(() => brightnessTemperatureToFluxDensityJy({ brightnessTemperatureK: -1, sourceSolidAngleSr: 1, frequencyHz: 1e9 })).toThrow(
      RftkDomainError,
    );
    expect(() => brightnessTemperatureToFluxDensityJy({ brightnessTemperatureK: 1, sourceSolidAngleSr: -1, frequencyHz: 1e9 })).toThrow(
      RftkDomainError,
    );
    expect(() => brightnessTemperatureToFluxDensityJy({ brightnessTemperatureK: 1, sourceSolidAngleSr: 1, frequencyHz: 0 })).toThrow(
      RftkDomainError,
    );
  });
});

describe('Antenna noise temperature', () => {
  it('antennaTemperatureFromRegionsK: TA = sum f_i T_i, Handbook eq. (22) discretised', () => {
    const t = antennaTemperatureFromRegionsK([
      { gainFraction: 0.9, brightnessTemperatureK: 20 },
      { gainFraction: 0.06, brightnessTemperatureK: 290 },
      { gainFraction: 0.02, brightnessTemperatureK: 3 },
    ]);
    near(t, 35.46);
  });
  it('antennaTemperatureFromRegionsK: a single region with fraction 1 returns its temperature; fractions above 1, empty list and bad values throw', () => {
    expect(antennaTemperatureFromRegionsK([{ gainFraction: 1, brightnessTemperatureK: 290 }])).toBe(290);
    expect(() => antennaTemperatureFromRegionsK([])).toThrow(RftkDomainError);
    expect(() =>
      antennaTemperatureFromRegionsK([
        { gainFraction: 0.7, brightnessTemperatureK: 1 },
        { gainFraction: 0.4, brightnessTemperatureK: 1 },
      ]),
    ).toThrow(RftkDomainError);
    expect(() => antennaTemperatureFromRegionsK([{ gainFraction: -0.1, brightnessTemperatureK: 1 }])).toThrow(RftkDomainError);
    expect(() => antennaTemperatureFromRegionsK([{ gainFraction: 0.5, brightnessTemperatureK: -1 }])).toThrow(RftkDomainError);
    expect(() => antennaTemperatureFromRegionsK([{ gainFraction: Number.NaN, brightnessTemperatureK: 1 }])).toThrow(RftkDomainError);
  });
  it('antennaTemperatureAtReceiverInputK: T = TA/a + Tp (1 - 1/a), Handbook eq. (23) without TR', () => {
    near(
      antennaTemperatureAtReceiverInputK({ antennaTemperatureK: 50, feedLossDb: 0.5, feedPhysicalTemperatureK: 290 }),
      76.09977484790107,
    );
    near(antennaTemperatureAtReceiverInputK({ antennaTemperatureK: 100, feedLossDb: 1, feedPhysicalTemperatureK: 290 }), 139.0776354023865);
    near(antennaTemperatureAtReceiverInputK({ antennaTemperatureK: 25, feedLossDb: 3, feedPhysicalTemperatureK: 270 }), 147.20912776131829);
    near(antennaTemperatureAtReceiverInputK({ antennaTemperatureK: 0, feedLossDb: 0.1, feedPhysicalTemperatureK: 290 }), 6.601205922814902);
    expect(antennaTemperatureAtReceiverInputK({ antennaTemperatureK: 50, feedLossDb: 0, feedPhysicalTemperatureK: 290 })).toBe(50);
  });
  it('antennaTemperatureAtReceiverInputK: the Handbook states a 0.1 dB feed adds "about 7 K" (printed rounded; 6.6 K computed)', () => {
    const t = antennaTemperatureAtReceiverInputK({ antennaTemperatureK: 0, feedLossDb: 0.1, feedPhysicalTemperatureK: 290 });
    expect(Math.abs(t - 7)).toBeLessThan(0.5);
  });
  it('antennaTemperatureAtReceiverInputK: negative loss or temperature and NaN throw', () => {
    const ok = { antennaTemperatureK: 1, feedLossDb: 1, feedPhysicalTemperatureK: 290 };
    expect(() => antennaTemperatureAtReceiverInputK({ ...ok, feedLossDb: -0.1 })).toThrow(RftkDomainError);
    expect(() => antennaTemperatureAtReceiverInputK({ ...ok, antennaTemperatureK: -1 })).toThrow(RftkDomainError);
    expect(() => antennaTemperatureAtReceiverInputK({ ...ok, feedPhysicalTemperatureK: Number.NaN })).toThrow(RftkDomainError);
  });
});
