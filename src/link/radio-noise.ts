/**
 * External radio noise at the antenna: galactic and man-made noise (ITU-R P.372), mean radiating temperature
 * (ITU-R P.618-14 eq. 70), solar and lunar antenna temperature from flux density, and antenna temperature at the
 * aperture and at the receiver plane.
 *
 * Units: temperatures in K, frequencies in MHz where the Recommendation prints MHz (named `...Mhz`) and in Hz
 * elsewhere, noise figures in dB. Equation numbers are those of ITU-R P.372-16; P.372-18 prints the same equations
 * with later numbers (13 -> 15, 15 -> 17, 14 -> 16).
 *
 * rftk takes the cosmic background temperature as a parameter. It is not a constant here.
 */
import { BOLTZMANN_J_PER_K, REFERENCE_TEMPERATURE_K, SPEED_OF_LIGHT_M_PER_S } from '../core/constants';
import { RftkDomainError, requireFinite, requireNonNegative, requirePositive, requireRange } from '../core/validate';

/**
 * External noise figure Fa (dB above k T0 b) to effective antenna noise temperature, Ta = T0 fa, fa = 10^(Fa/10).
 * ITU-R P.372-16 section 1.2.3, eq. (9), T0 = 290 K. Fa may be negative (Ta below T0).
 */
export function externalNoiseFigureDbToTemperatureK(externalNoiseFigureDb: number): number {
  requireFinite('externalNoiseFigureDb', externalNoiseFigureDb);
  return REFERENCE_TEMPERATURE_K * 10 ** (externalNoiseFigureDb / 10);
}

/** Inverse of {@link externalNoiseFigureDbToTemperatureK}: Fa = 10 log10(Ta / T0), eq. (9). Ta must be > 0 K. */
export function externalNoiseTemperatureKToFigureDb(antennaTemperatureK: number): number {
  requirePositive('antennaTemperatureK', antennaTemperatureK, 'K');
  return 10 * Math.log10(antennaTemperatureK / REFERENCE_TEMPERATURE_K);
}

/**
 * Median galactic noise figure Fam = 52 - 23 log10(f), dB above k T0 b, for a vertical antenna neglecting ionospheric
 * shielding. ITU-R P.372-16 Part 4, eq. (13) (P.372-18 eq. 15); also Table 1 curve E (c = 52.0, d = 23.0).
 * Domain 10 to 100 MHz. Upper: the printed "frequencies up to about 100 MHz" (Part 4), made exact; use
 * {@link galacticBrightnessTemperatureK} to scale a sky temperature to higher frequencies. Lower: Fig. 39 draws curve E
 * from 10 MHz, and Part 4 notes galactic noise is not observed below foF2 (ionospheric shielding). Fig. 39 carries the
 * line on to about 182 MHz, where Fam reaches 0 dB at the plot floor; that end is graphical, not a stated limit.
 */
export function galacticNoiseFigureDb(frequencyMhz: number): number {
  requireFinite('frequencyMhz', frequencyMhz);
  if (!(frequencyMhz >= 10 && frequencyMhz <= 100)) {
    throw new RftkDomainError(`frequencyMhz = ${frequencyMhz} MHz is outside the supported domain [10, 100] MHz`);
  }
  return 52 - 23 * Math.log10(frequencyMhz);
}

/**
 * Galactic background brightness temperature scaled from a reference frequency:
 * Tb(fi) = (Tb(f0) - Tcosmic) (fi/f0)^-2.75 + Tcosmic, written as printed in ITU-R P.372-16 Part 4, eq. (14)
 * (P.372-18 eq. 16): Tb(fi) = Tb(f0) (fi/f0)^-2.75 + 2.7, where Tb(f0) is read from the 408 MHz sky map (Figs 11, "K
 * above 2.7 K"). The printed equation therefore takes the map value ABOVE the background and adds the background after
 * scaling. Here `referenceBrightnessAboveBackgroundK` is that map value, and `cosmicBackgroundK` (2.7 in the
 * Recommendation) is a parameter. The exponent -2.75 is printed as constant; the text says it varies with frequency and
 * sky position, so the result is approximate.
 */
export function galacticBrightnessTemperatureK(params: {
  referenceBrightnessAboveBackgroundK: number;
  referenceFrequencyHz: number;
  frequencyHz: number;
  cosmicBackgroundK: number;
}): number {
  requireNonNegative('referenceBrightnessAboveBackgroundK', params.referenceBrightnessAboveBackgroundK, 'K');
  requirePositive('referenceFrequencyHz', params.referenceFrequencyHz, 'Hz');
  requirePositive('frequencyHz', params.frequencyHz, 'Hz');
  requireNonNegative('cosmicBackgroundK', params.cosmicBackgroundK, 'K');
  return (
    params.referenceBrightnessAboveBackgroundK * (params.frequencyHz / params.referenceFrequencyHz) ** -2.75 + params.cosmicBackgroundK
  );
}

/** Outdoor man-made noise environment of ITU-R P.372-16 Table 1 (curves A to D). */
export type ManMadeNoiseEnvironment = 'city' | 'residential' | 'rural' | 'quiet-rural';

const MAN_MADE_CD: Readonly<Record<ManMadeNoiseEnvironment, { c: number; d: number }>> = {
  city: { c: 76.8, d: 27.7 },
  residential: { c: 72.5, d: 27.7 },
  rural: { c: 67.2, d: 27.7 },
  'quiet-rural': { c: 53.6, d: 28.6 },
};

/**
 * Median outdoor man-made noise figure Fam = c - d log10(f), dB above k T0 b, for a short vertical lossless grounded
 * monopole. ITU-R P.372-16 Part 6.1.1, eq. (15) (P.372-18 eq. 17), constants c and d from Table 1:
 * city 76.8/27.7, residential 72.5/27.7, rural 67.2/27.7, quiet rural 53.6/28.6 (Table 1 is identical in P.372-18).
 * Domain: 0.3 to 250 MHz for city, residential and rural (printed). Quiet rural (curve D) is excepted in the text and
 * drawn on Fig. 39 from 0.3 to 30 MHz, so it is limited to 0.3 to 30 MHz.
 */
export function manMadeNoiseFigureDb(params: { environment: ManMadeNoiseEnvironment; frequencyMhz: number }): number {
  const cd = MAN_MADE_CD[params.environment];
  if (cd === undefined) throw new RftkDomainError(`unknown man-made noise environment ${String(params.environment)}`);
  requireRange('frequencyMhz', params.frequencyMhz, 0.3, params.environment === 'quiet-rural' ? 30 : 250, 'MHz');
  return cd.c - cd.d * Math.log10(params.frequencyMhz);
}

/**
 * Atmospheric mean radiating temperature from surface temperature, Tmr = 37.34 + 0.81 Ts (K).
 * ITU-R P.618-14 section 3, eq. (70); valid, as printed, for clear and cloudy weather. P.618-14 also allows 275 K
 * "in the absence of local data" (for clear and rainy weather); that value is a caller choice and is not built in.
 * ITU-R P.372-18 eq. (11)/(13) instead uses frequency-dependent regression coefficients from the data file
 * Tmr_approx.txt; this function is the P.618-14 form and does not depend on frequency.
 */
export function meanRadiatingTemperatureK(surfaceTemperatureK: number): number {
  requirePositive('surfaceTemperatureK', surfaceTemperatureK, 'K');
  return 37.34 + 0.81 * surfaceTemperatureK;
}

/** 1 jansky in W m^-2 Hz^-1 (exact by definition). */
const JANSKY_W_PER_M2_HZ = 1e-26;

/**
 * Brightness temperature (Rayleigh-Jeans) of a uniform source of solid angle omega to its flux density, S = 2 k Tb
 * omega / lambda^2, in jansky (1 Jy = 1e-26 W m^-2 Hz^-1). For an unpolarised thermal source; valid for h f << k Tb
 * (Rayleigh-Jeans) and a source small compared with the wavelength-scale lobes of any receiving beam. Source: MIT
 * 6.661 (Staelin), Receivers, Antennas, and Signals, Lecture 9, I = 2 k T / lambda^2 and S = integral of I over the
 * source solid angle.
 */
export function brightnessTemperatureToFluxDensityJy(params: {
  brightnessTemperatureK: number;
  sourceSolidAngleSr: number;
  frequencyHz: number;
}): number {
  requireNonNegative('brightnessTemperatureK', params.brightnessTemperatureK, 'K');
  requireNonNegative('sourceSolidAngleSr', params.sourceSolidAngleSr, 'sr');
  requirePositive('frequencyHz', params.frequencyHz, 'Hz');
  const lambda = SPEED_OF_LIGHT_M_PER_S / params.frequencyHz;
  return (2 * BOLTZMANN_J_PER_K * params.brightnessTemperatureK * params.sourceSolidAngleSr) / (lambda * lambda) / JANSKY_W_PER_M2_HZ;
}

/**
 * Antenna temperature contributed by a small source (Sun, Moon, radio star) of flux density S, for a single-polarisation
 * antenna of gain G pointed at it: Ta = S Ae / (2 k), Ae = G lambda^2 / (4 pi). The factor 1/2 is the unpolarised source
 * seen by one polarisation. Equivalent to Ta = S lambda^2 G / (8 pi k). Valid when the source is small against the beam,
 * so that G is constant across it; the result is the temperature rise at the aperture, before feed loss.
 * Source: MIT 6.661 (Staelin), Lecture 9, T_AS = G0 Tb_S Omega_S / (4 pi) and S = 2 k Tb_S Omega_S / lambda^2.
 */
export function sourceAntennaTemperatureK(params: { fluxDensityJy: number; antennaGainDbi: number; frequencyHz: number }): number {
  requireNonNegative('fluxDensityJy', params.fluxDensityJy, 'Jy');
  requireFinite('antennaGainDbi', params.antennaGainDbi);
  requirePositive('frequencyHz', params.frequencyHz, 'Hz');
  const lambda = SPEED_OF_LIGHT_M_PER_S / params.frequencyHz;
  const gain = 10 ** (params.antennaGainDbi / 10);
  const effectiveAreaM2 = (gain * lambda * lambda) / (4 * Math.PI);
  return (params.fluxDensityJy * JANSKY_W_PER_M2_HZ * effectiveAreaM2) / (2 * BOLTZMANN_J_PER_K);
}

/** One region of the antenna's surroundings (sky, ground, a spillover direction) for {@link antennaTemperatureFromRegionsK}. */
export interface AntennaNoiseRegion {
  /** Gain-weighted solid-angle fraction of the region, (1 / 4 pi) integral of g over the region. Dimensionless, 0 to 1. */
  gainFraction: number;
  /** Brightness temperature of the region seen by that part of the pattern, K. */
  brightnessTemperatureK: number;
}

/**
 * Antenna noise temperature at the aperture as a sum over regions of the pattern:
 * TA = (1 / 4 pi) integral g(Omega) T(Omega) dOmega = sum_i f_i T_i, where f_i = (1 / 4 pi) integral over region i of g
 * and T_i the brightness temperature of region i (taken uniform inside it). ITU Handbook on Satellite Communications
 * (FSS), 3rd ed., section 2.1.4.3, eq. (22). The gain g includes the radiation efficiency, so the fractions sum to the
 * radiation efficiency, at most 1; the ohmic share 1 - sum f_i is not in this temperature and belongs to the feed-loss
 * stage ({@link antennaTemperatureAtReceiverInputK}). Fractions sum to at most 1 + 1e-9 (float summation slack).
 */
export function antennaTemperatureFromRegionsK(regions: readonly AntennaNoiseRegion[]): number {
  if (regions.length === 0) throw new RftkDomainError('need at least one region');
  let sumFraction = 0;
  let temperature = 0;
  for (const r of regions) {
    requireRange('gainFraction', r.gainFraction, 0, 1, '');
    requireNonNegative('brightnessTemperatureK', r.brightnessTemperatureK, 'K');
    sumFraction += r.gainFraction;
    temperature += r.gainFraction * r.brightnessTemperatureK;
  }
  if (sumFraction > 1 + 1e-9) throw new RftkDomainError(`gain fractions sum to ${sumFraction}, must be <= 1`);
  return temperature;
}

/**
 * Antenna noise temperature referred to the receiver (LNA) input through an attenuating feed of loss a (power ratio)
 * at physical temperature Tp: T = TA / a + Tp (1 - 1 / a). ITU Handbook on Satellite Communications (FSS), 3rd ed.,
 * section 2.1.4.4, eq. (23) with the receiver term TR removed. Add the receiver noise temperature at the same plane
 * ({@link systemNoiseTemperatureK}) to obtain the system temperature.
 */
export function antennaTemperatureAtReceiverInputK(params: {
  antennaTemperatureK: number;
  feedLossDb: number;
  feedPhysicalTemperatureK: number;
}): number {
  requireNonNegative('antennaTemperatureK', params.antennaTemperatureK, 'K');
  requireNonNegative('feedLossDb', params.feedLossDb, 'dB');
  requireNonNegative('feedPhysicalTemperatureK', params.feedPhysicalTemperatureK, 'K');
  const x = (params.feedLossDb * Math.LN10) / 10;
  // 1 - 1/a = -expm1(-x) keeps full precision for tiny losses; 1/a = exp(-x).
  return params.antennaTemperatureK * Math.exp(-x) + params.feedPhysicalTemperatureK * -Math.expm1(-x);
}
