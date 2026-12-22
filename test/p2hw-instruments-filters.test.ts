import { describe, expect, it } from 'vitest';
import {
  bandpassTransmissionDb,
  butterworthEquivalentNoiseBandwidthHz,
  butterworthFilteredNoisePowerW,
  butterworthRolloffDbPerDecade,
  channelPowerDbm,
  detectorNoiseBiasDb,
  displayedAverageNoiseLevelDbm,
  GAUSSIAN_RBW_ENBW_FACTOR,
  gaussianRbwNoiseBandwidthHz,
  gaussianRbwSignalReadingDbm,
  LOG_DETECTED_NOISE_STD_DB,
  logDetectedNoiseStdDb,
  noiseDensityFromReadingDbmPerHz,
  RftkDomainError,
} from '../src';

// Published: Keysight AN 150 (5952-0292, Feb 2026 print) chapter 5 pp. 76-85 (noise figure, displayed average noise
// level, noise as a signal, noise marker, channel power) and p. 19 (RBW is the 3 dB bandwidth); DLMF 5.5.3, 5.12.3,
// 5.15.1, 25.6.1 (analytical derivations). Reference values: validation/benchmarks/p2hw.py (mpmath 40 digits, SciPy
// 1.15.1), written from the printed relations and not from rftk.

describe('P2 hardware: spectrum analyzer noise display', () => {
  it('displayedAverageNoiseLevelDbm: AN 150 p. 80 prints -174 + 40.2 + 8 - 2.5 = -128.3 dBm for NF 8 dB, noise bandwidth 10^4.02 Hz, log averaging', () => {
    const level = displayedAverageNoiseLevelDbm({ noiseFigureDb: 8, noiseBandwidthHz: 10 ** 4.02, detector: 'log-average' });
    expect(level).toBeCloseTo(-128.3, 1);
  });

  it('displayedAverageNoiseLevelDbm: AN 150 p. 77 prints NF 24 dB for -110 dBm in 10 kHz, so NF 24 dB with power averaging displays about -110 dBm', () => {
    const level = displayedAverageNoiseLevelDbm({ noiseFigureDb: 24, noiseBandwidthHz: 10000, detector: 'power-average' });
    expect(level).toBeCloseTo(-110, 1);
  });

  it('displayedAverageNoiseLevelDbm: sample detection with NF 26.5 dB in 10 kHz displays -110 dBm (AN 150 p. 85, NF 26.5 dB from -110 dBm and the 2.5 dB bias)', () => {
    const level = displayedAverageNoiseLevelDbm({ noiseFigureDb: 26.5, noiseBandwidthHz: 10000, detector: 'sample' });
    expect(level).toBeCloseTo(-110, 1);
  });

  it('noiseDensityFromReadingDbmPerHz: AN 150 p. 85 prints NF 26.5 dB from -110 dBm in 10 kHz with a sample detector, a density of -147.5 dBm/Hz', () => {
    const density = noiseDensityFromReadingDbmPerHz({ readingDbm: -110, noiseBandwidthHz: 10000, detector: 'sample' });
    expect(density).toBeCloseTo(-147.5, 1);
  });

  it('noiseDensityFromReadingDbmPerHz: the sample bias of 2.5068157813 dB (mpmath) gives -147.4931842187 dBm/Hz; power averaging gives -150 dBm/Hz', () => {
    expect(noiseDensityFromReadingDbmPerHz({ readingDbm: -110, noiseBandwidthHz: 10000, detector: 'sample' })).toBeCloseTo(
      -147.4931842187,
      9,
    );
    expect(noiseDensityFromReadingDbmPerHz({ readingDbm: -110, noiseBandwidthHz: 10000, detector: 'power-average' })).toBeCloseTo(-150, 12);
  });

  it('noiseDensityFromReadingDbmPerHz: a non-positive bandwidth, NaN reading and a peak detector with fewer than one bin throw', () => {
    expect(() => noiseDensityFromReadingDbmPerHz({ readingDbm: -110, noiseBandwidthHz: 0, detector: 'sample' })).toThrow(RftkDomainError);
    expect(() => noiseDensityFromReadingDbmPerHz({ readingDbm: Number.NaN, noiseBandwidthHz: 1, detector: 'sample' })).toThrow(
      RftkDomainError,
    );
    expect(() => noiseDensityFromReadingDbmPerHz({ readingDbm: -110, noiseBandwidthHz: 1, detector: 'peak', binsPerPoint: 0.5 })).toThrow(
      RftkDomainError,
    );
  });

  it('detectorNoiseBiasDb: AN 150 p. 84 prints log detection of noise reads 2.5 dB too low (1.05 Rayleigh plus 1.45 log), mpmath gives -2.5068157813 dB for sample and log-average', () => {
    expect(detectorNoiseBiasDb({ detector: 'sample' })).toBeCloseTo(-2.5068157813485, 9);
    expect(detectorNoiseBiasDb({ detector: 'log-average' })).toBeCloseTo(-2.5068157813485, 9);
    expect(detectorNoiseBiasDb({ detector: 'sample' })).toBeCloseTo(-2.5, 1);
  });

  it('detectorNoiseBiasDb: power averaging reads true noise power, a bias of exactly 0 dB (AN 150 p. 84, power averaging distribution term 0.00 dB)', () => {
    expect(detectorNoiseBiasDb({ detector: 'power-average' })).toBe(0);
  });

  it('detectorNoiseBiasDb: peak detector over 1, 2, 3, 6.5 and 10 bins gives the mean of 10 log10 of the maximum of exponential powers (mpmath quadrature)', () => {
    expect(detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: 1 })).toBeCloseTo(-2.5068157813485, 8);
    expect(detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: 2 })).toBeCloseTo(0.5034841752912896, 8);
    expect(detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: 3 })).toBeCloseTo(1.752871541374289, 8);
    expect(detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: 6.5 })).toBeCloseTo(3.532915816863622, 8);
    expect(detectorNoiseBiasDb({ detector: 'peak', binsPerPoint: 10 })).toBeCloseTo(4.29896845678728, 8);
  });

  it('logDetectedNoiseStdDb: one log-detected exponential power has sigma 10/ln10 sqrt(psi1(1)) = 5.5700431400525 dB (DLMF 5.15.1, 25.6.1; mpmath quadrature of Var ln X = 1.6449340668)', () => {
    expect(LOG_DETECTED_NOISE_STD_DB).toBeCloseTo(5.570043140052504, 12);
    expect(logDetectedNoiseStdDb(1)).toBeCloseTo(5.570043140052504, 12);
  });

  it('logDetectedNoiseStdDb: N = 4 and N = 100 independent averages give 2.78502157003 dB and 0.557004314005 dB (sigma over sqrt N)', () => {
    expect(logDetectedNoiseStdDb(4)).toBeCloseTo(2.785021570026252, 12);
    expect(logDetectedNoiseStdDb(100)).toBeCloseTo(0.5570043140052504, 12);
  });

  it('logDetectedNoiseStdDb: fewer than one average and NaN throw', () => {
    expect(() => logDetectedNoiseStdDb(0.5)).toThrow(RftkDomainError);
    expect(() => logDetectedNoiseStdDb(Number.NaN)).toThrow(RftkDomainError);
  });

  it('channelPowerDbm: AN 150 p. 85 prints "add 10 log(4,000,000 / 1) = 66 dB" to the density for a 4 MHz channel, so 400 bins of -100 dBm at 10 kHz give -140 + 66.0206 dBm', () => {
    const bins = new Array<number>(400).fill(-100);
    expect(channelPowerDbm({ binPowersDbm: bins, binSpacingHz: 10000, noiseBandwidthHz: 10000 })).toBeCloseTo(-140 + 66.02059991327963, 9);
    expect(channelPowerDbm({ binPowersDbm: bins, binSpacingHz: 10000, noiseBandwidthHz: 10000 })).toBeCloseTo(-140 + 66, 1);
  });

  it('channelPowerDbm: a single bin whose spacing equals the noise bandwidth reads its own power; spacing twice the bandwidth adds 3.0103 dB', () => {
    expect(channelPowerDbm({ binPowersDbm: [-50], binSpacingHz: 1000, noiseBandwidthHz: 1000 })).toBeCloseTo(-50, 12);
    expect(channelPowerDbm({ binPowersDbm: [-50], binSpacingHz: 2000, noiseBandwidthHz: 1000 })).toBeCloseTo(-46.98970004336019, 12);
  });

  it('channelPowerDbm: bins add in linear power, two equal bins give +3.0103 dB; an empty list and a non-positive spacing throw', () => {
    expect(channelPowerDbm({ binPowersDbm: [-60, -60], binSpacingHz: 1000, noiseBandwidthHz: 1000 })).toBeCloseTo(
      -60 + 3.010299956639812,
      12,
    );
    expect(() => channelPowerDbm({ binPowersDbm: [], binSpacingHz: 1000, noiseBandwidthHz: 1000 })).toThrow(RftkDomainError);
    expect(() => channelPowerDbm({ binPowersDbm: [-60], binSpacingHz: 0, noiseBandwidthHz: 1000 })).toThrow(RftkDomainError);
  });

  it('gaussianRbwNoiseBandwidthHz: the integral of the 3 dB-width Gaussian response is 1.0644670194 RBW (mpmath), inside the 1.05 to 1.13 range AN 150 p. 84 prints', () => {
    expect(gaussianRbwNoiseBandwidthHz(10000)).toBeCloseTo(10644.670194312263, 6);
    expect(gaussianRbwNoiseBandwidthHz(3000)).toBeCloseTo(3193.4010582936785, 6);
    expect(GAUSSIAN_RBW_ENBW_FACTOR).toBeGreaterThan(1.05);
    expect(GAUSSIAN_RBW_ENBW_FACTOR).toBeLessThan(1.13);
  });

  it('gaussianRbwNoiseBandwidthHz: a non-positive resolution bandwidth throws', () => {
    expect(() => gaussianRbwNoiseBandwidthHz(0)).toThrow(RftkDomainError);
    expect(() => gaussianRbwNoiseBandwidthHz(-1)).toThrow(RftkDomainError);
  });

  it('gaussianRbwSignalReadingDbm: a CW line at half the RBW reads -3.0103 dB (AN 150 p. 19, RBW is the 3 dB width) and at one RBW reads -12.0412 dB', () => {
    expect(gaussianRbwSignalReadingDbm({ signalPowerDbm: -30, occupiedBandwidthHz: 0, rbwHz: 1000, offsetHz: 500 })).toBeCloseTo(
      -33.01029995663981,
      10,
    );
    expect(gaussianRbwSignalReadingDbm({ signalPowerDbm: -30, occupiedBandwidthHz: 0, rbwHz: 1000, offsetHz: 1000 })).toBeCloseTo(
      -42.04119982655925,
      10,
    );
  });

  it('gaussianRbwSignalReadingDbm: a CW line reads its full power at the centre and the sign of the offset does not matter', () => {
    expect(gaussianRbwSignalReadingDbm({ signalPowerDbm: -30, occupiedBandwidthHz: 0, rbwHz: 1000 })).toBe(-30);
    expect(gaussianRbwSignalReadingDbm({ signalPowerDbm: -30, occupiedBandwidthHz: 0, rbwHz: 1000, offsetHz: -500 })).toBeCloseTo(
      -33.01029995663981,
      10,
    );
  });

  it('gaussianRbwSignalReadingDbm: a flat 0.5 RBW wide signal centred reads -20.2451271004 dBm for -20 dBm total (mpmath integral of the Gaussian over the rectangle)', () => {
    expect(gaussianRbwSignalReadingDbm({ signalPowerDbm: -20, occupiedBandwidthHz: 500, rbwHz: 1000 })).toBeCloseTo(-20.245127100384657, 9);
  });

  it('gaussianRbwSignalReadingDbm: flat 3 RBW and 100 RBW wide signals centred read -24.5016804145 and -39.7286778984 dBm; the wide limit is 10 log(ENBW / width) below the total', () => {
    expect(gaussianRbwSignalReadingDbm({ signalPowerDbm: -20, occupiedBandwidthHz: 3000, rbwHz: 1000 })).toBeCloseTo(-24.50168041463752, 9);
    expect(gaussianRbwSignalReadingDbm({ signalPowerDbm: -20, occupiedBandwidthHz: 100000, rbwHz: 1000 })).toBeCloseTo(
      -39.728677898394835,
      9,
    );
  });

  it('gaussianRbwSignalReadingDbm: a 3 RBW wide signal offset by 1 RBW reads -25.0526755031 dBm and a 2 RBW signal offset 2.5 RBW reads -59.5995606706 dBm (mpmath)', () => {
    expect(gaussianRbwSignalReadingDbm({ signalPowerDbm: -20, occupiedBandwidthHz: 3000, rbwHz: 1000, offsetHz: 1000 })).toBeCloseTo(
      -25.0526755030549,
      8,
    );
    expect(gaussianRbwSignalReadingDbm({ signalPowerDbm: -20, occupiedBandwidthHz: 2000, rbwHz: 1000, offsetHz: 2500 })).toBeCloseTo(
      -59.59956067057587,
      6,
    );
  });

  it('gaussianRbwSignalReadingDbm: a non-positive RBW, a negative occupied bandwidth and NaN power throw', () => {
    expect(() => gaussianRbwSignalReadingDbm({ signalPowerDbm: -20, occupiedBandwidthHz: 0, rbwHz: 0 })).toThrow(RftkDomainError);
    expect(() => gaussianRbwSignalReadingDbm({ signalPowerDbm: -20, occupiedBandwidthHz: -1, rbwHz: 1000 })).toThrow(RftkDomainError);
    expect(() => gaussianRbwSignalReadingDbm({ signalPowerDbm: Number.NaN, occupiedBandwidthHz: 0, rbwHz: 1000 })).toThrow(RftkDomainError);
  });
});

describe('P2 hardware: Butterworth band-pass remaining rows', () => {
  it('butterworthEquivalentNoiseBandwidthHz: one pole gives pi/2 B = 1.5707963268 B (mpmath integral of the exact band-pass response, DLMF 5.12.3 and 5.5.3)', () => {
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 1 })).toBeCloseTo(1.5707963267948966, 12);
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 0.2, order: 1 })).toBeCloseTo(0.2 * 1.5707963267948966, 12);
  });

  it('butterworthEquivalentNoiseBandwidthHz: orders 2, 3, 4 and 6 give 1.1107207345, 1.0471975512, 1.0261721530 and 1.0115151599 times B (mpmath integral)', () => {
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 2 })).toBeCloseTo(1.1107207345395915, 12);
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 3 })).toBeCloseTo(1.0471975511965976, 12);
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 4 })).toBeCloseTo(1.026172152977031, 12);
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 6 })).toBeCloseTo(1.0115151599274625, 12);
  });

  it('butterworthEquivalentNoiseBandwidthHz: scales linearly with the edge separation, 36 MHz at order 4 gives 36.94 MHz', () => {
    expect(butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 36e6, order: 4 })).toBeCloseTo(36e6 * 1.026172152977031, 3);
  });

  it('butterworthEquivalentNoiseBandwidthHz: a non-positive bandwidth and a non-integer or zero order throw', () => {
    expect(() => butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 0, order: 2 })).toThrow(RftkDomainError);
    expect(() => butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 0 })).toThrow(RftkDomainError);
    expect(() => butterworthEquivalentNoiseBandwidthHz({ bandwidthHz: 1, order: 2.5 })).toThrow(RftkDomainError);
  });

  it('butterworthFilteredNoisePowerW: k T ENBW G with k = 1.380649e-23 J/K, T = 290 K, 36 MHz, order 4 and gain 0.5 (P.372-16 noise power kTb with the mpmath ENBW)', () => {
    const expected = 1.380649e-23 * 290 * 36e6 * 1.026172152977031 * 0.5;
    expect(butterworthFilteredNoisePowerW({ temperatureK: 290, bandwidthHz: 36e6, order: 4, passbandGainLinear: 0.5 })).toBeCloseTo(
      expected,
      26,
    );
    expect(
      butterworthFilteredNoisePowerW({ temperatureK: 290, bandwidthHz: 36e6, order: 4, passbandGainLinear: 0.5 }) / expected,
    ).toBeCloseTo(1, 12);
  });

  it('butterworthFilteredNoisePowerW: unit gain default, one pole at 1 MHz and 100 K gives k 100 1e6 pi/2', () => {
    const expected = 1.380649e-23 * 100 * 1e6 * 1.5707963267948966;
    expect(butterworthFilteredNoisePowerW({ temperatureK: 100, bandwidthHz: 1e6, order: 1 }) / expected).toBeCloseTo(1, 12);
  });

  it('butterworthFilteredNoisePowerW: a negative temperature or gain throws and zero temperature gives zero power', () => {
    expect(() => butterworthFilteredNoisePowerW({ temperatureK: -1, bandwidthHz: 1e6, order: 2 })).toThrow(RftkDomainError);
    expect(() => butterworthFilteredNoisePowerW({ temperatureK: 290, bandwidthHz: 1e6, order: 2, passbandGainLinear: -0.1 })).toThrow(
      RftkDomainError,
    );
    expect(butterworthFilteredNoisePowerW({ temperatureK: 0, bandwidthHz: 1e6, order: 2 })).toBe(0);
  });

  it('butterworthRolloffDbPerDecade: SciPy analog Butterworth low-pass attenuation slope over a stop-band decade is 40, 60, 80, 120 and 160 dB for orders 2, 3, 4, 6 and 8', () => {
    expect(butterworthRolloffDbPerDecade(2)).toBeCloseTo(39.999999999996, 9);
    expect(butterworthRolloffDbPerDecade(3)).toBeCloseTo(60, 9);
    expect(butterworthRolloffDbPerDecade(4)).toBeCloseTo(80, 9);
    expect(butterworthRolloffDbPerDecade(6)).toBeCloseTo(120, 9);
    expect(butterworthRolloffDbPerDecade(8)).toBeCloseTo(160, 9);
  });

  it('butterworthRolloffDbPerDecade: one pole gives 20 dB per decade (SciPy 19.9999957 at finite 1e3 to 1e4 offsets, asymptote 20)', () => {
    expect(butterworthRolloffDbPerDecade(1)).toBeCloseTo(19.999995700487, 4);
  });

  it('butterworthRolloffDbPerDecade: order zero and a non-integer order throw', () => {
    expect(() => butterworthRolloffDbPerDecade(0)).toThrow(RftkDomainError);
    expect(() => butterworthRolloffDbPerDecade(1.5)).toThrow(RftkDomainError);
  });

  it('bandpassTransmissionDb: order 4, 1.5 GHz centre, 36 MHz edge separation, 1.5 dB loss gives -1.5, -4.40822712, -39.06150369 and -103.34010177 dB at the centre, +18 MHz, +54 MHz and 1.2 GHz (SciPy 1.15.1 band-pass)', () => {
    const p = { centreHz: 1.5e9, bandwidthHz: 36e6, order: 4, insertionLossDb: 1.5 };
    expect(bandpassTransmissionDb({ ...p, frequencyHz: 1.5e9 })).toBeCloseTo(-1.5, 6);
    expect(bandpassTransmissionDb({ ...p, frequencyHz: 1.518e9 })).toBeCloseTo(-4.4082271259, 6);
    expect(bandpassTransmissionDb({ ...p, frequencyHz: 1.554e9 })).toBeCloseTo(-39.0615036886, 5);
    expect(bandpassTransmissionDb({ ...p, frequencyHz: 1.2e9 })).toBeCloseTo(-103.3401017654, 4);
  });

  it('bandpassTransmissionDb: order 2, 70 MHz centre, 14 MHz edge separation, 0.8 dB loss gives -0.8, -3.4250024145, -17.0943342848 and -35.8038229038 dB at 70, 77, 90 and 35 MHz (SciPy 1.15.1)', () => {
    const p = { centreHz: 70e6, bandwidthHz: 14e6, order: 2, insertionLossDb: 0.8 };
    expect(bandpassTransmissionDb({ ...p, frequencyHz: 70e6 })).toBeCloseTo(-0.8, 6);
    expect(bandpassTransmissionDb({ ...p, frequencyHz: 77e6 })).toBeCloseTo(-3.4250024145, 6);
    expect(bandpassTransmissionDb({ ...p, frequencyHz: 90e6 })).toBeCloseTo(-17.0943342848, 6);
    expect(bandpassTransmissionDb({ ...p, frequencyHz: 35e6 })).toBeCloseTo(-35.8038229038, 6);
  });

  it('bandpassTransmissionDb: order 6, 10 GHz centre, 2 GHz edge separation, 2 dB loss gives -2, -3.9651198232, -44.2621601505 and -89.2398473606 dB at 10, 11, 12.5 and 6 GHz (SciPy 1.15.1)', () => {
    const p = { centreHz: 10e9, bandwidthHz: 2e9, order: 6, insertionLossDb: 2 };
    expect(bandpassTransmissionDb({ ...p, frequencyHz: 10e9 })).toBeCloseTo(-2, 6);
    expect(bandpassTransmissionDb({ ...p, frequencyHz: 11e9 })).toBeCloseTo(-3.9651198232, 6);
    expect(bandpassTransmissionDb({ ...p, frequencyHz: 12.5e9 })).toBeCloseTo(-44.2621601505, 5);
    expect(bandpassTransmissionDb({ ...p, frequencyHz: 6e9 })).toBeCloseTo(-89.2398473606, 4);
  });

  it('bandpassTransmissionDb: a negative insertion loss and a non-positive centre frequency throw', () => {
    expect(() => bandpassTransmissionDb({ frequencyHz: 1e9, centreHz: 1e9, bandwidthHz: 1e6, order: 2, insertionLossDb: -1 })).toThrow(
      RftkDomainError,
    );
    expect(() => bandpassTransmissionDb({ frequencyHz: 1e9, centreHz: 0, bandwidthHz: 1e6, order: 2, insertionLossDb: 1 })).toThrow(
      RftkDomainError,
    );
  });
});
