/**
 * RTL-SDR Blog V3 (RTL2832U with R820T/R820T2) front-end profile. PROVISIONAL.
 *
 * Provenance of the measured numbers: one unit (RTL-SDR Blog V3, R820T reported by the driver), measured by the
 * owner on 2026-12-17 with the rtl-sdr command-line tools (rtl_test, rtl_sdr), antenna connected (unknown antenna,
 * not a terminated input), dongle already warm. Levels are dBFS of the 8-bit samples decoded as (byte - 127.5)/127.5,
 * full scale 1.0 per branch; PSD from a Hann-windowed averaged periodogram divided by the sample rate. Nothing here is
 * traceable to a calibrated power: every level-dependent parameter is provisional until a signal-generator
 * calibration (see `GainCalibration`) replaces it. "Cited" facts come from the manufacturer's V3 datasheet page
 * (rtl-sdr.com, "RTL-SDR Blog V3 Datasheet": sections "Basic Information", "TCXO", "HF direct sampling circuit").
 */
import type { GainCalibration, ReceiverProfile } from './types.js';

/**
 * Tuner gain steps (dB): the driver's NOMINAL table, as `rtl_test` listed it on the measured unit ("Supported gain
 * values (29)"); it matches the table in `iq-sources/src/rtlsdr-webusb.ts`. These are the steps the device accepts, not
 * measured step sizes: on the same unit the measured station level differed from the nominal steps by 0.7 to 3.8 dB
 * (see `RTLSDR_V3_FM897_STATION_DBFS`, provisional, 0.9 to 29.7 dB only, one frequency).
 */
export const RTLSDR_V3_GAIN_STEPS_DB: readonly number[] = [
  0.0, 0.9, 1.4, 2.7, 3.7, 7.7, 8.7, 12.5, 14.4, 15.7, 16.6, 19.7, 20.7, 22.9, 25.4, 28.0, 29.7, 32.8, 33.8, 36.4, 37.2, 38.6, 40.2, 42.1,
  43.4, 43.9, 44.5, 48.0, 49.6,
];

/**
 * Output floor, dBFS/Hz, per gain step, tuned to 435 MHz, 2.4 MS/s, mean PSD over +450 to +650 kHz (the quietest
 * window, 0.375 to 0.54 of Nyquist, where the passband is about 0.27 dB below its reference, see
 * `floorWindowResponseDb`). MEASURED, antenna
 * connected: the floor includes the antenna's noise at 435 MHz. The 0.0 dB entry is ASSUMED equal to the 0.9 dB entry
 * (the tool's `-g 0` selects automatic gain, so the 0.0 dB manual step was never measured).
 * The 146 MHz series of the same day is not used: it sits 9 to 11 dB higher and clips above 43 dB, suspected to be
 * FM-broadcast overload of the front end, i.e. a property of the antenna and location, not of the device.
 */
export const RTLSDR_V3_FLOOR_435MHZ_DBFS_HZ: readonly number[] = [
  -108.8, -108.8, -108.8, -108.7, -108.7, -108.4, -108.1, -107.5, -106.9, -106.1, -105.3, -103.5, -102.2, -100.1, -98.8, -96.1, -94.8,
  -92.1, -90.7, -88.6, -87.2, -85.7, -84.2, -82.9, -81.5, -80.0, -79.6, -78.0, -77.8,
];

/**
 * Nominal full scale at 0 dB gain, dBm at the antenna port. ASSUMED anchor, derived: at the 49.6 dB step the
 * gain-dependent floor is -77.80 dBFS/Hz (floor minus the -108.8 dBFS/Hz flat floor, in power). Setting the noise at
 * the antenna port at that step to kT0 (-173.98 dBm/Hz at 290 K) plus an assumed 6 dB system noise figure (tuner
 * noise figure not obtained from a primary source; antenna noise at 435 MHz not measured) gives full scale
 * -90.2 dBm at 49.6 dB, so -40.6 dBm at 0 dB with nominal steps. Replace with a calibration.
 */
export const RTLSDR_V3_NOMINAL_FULL_SCALE_DBM_AT_0DB = -40.6;

export const RTLSDR_BLOG_V3: ReceiverProfile = {
  id: 'rtlsdr-blog-v3',
  description: 'RTL-SDR Blog V3 (RTL2832U, R820T/R820T2), one measured unit, uncalibrated. PROVISIONAL.',
  provisional: true,
  // Cited: tuner tunes down to about 24 MHz; 500 kHz to 1766 MHz overall; direct sampling 500 kHz to about 24 MHz.
  tunerRangeHz: [24e6, 1766e6],
  directRangeHz: [0.5e6, 24e6],
  // Cited: the RTL2832U samples at 28.8 MHz in direct sampling; images mirror about 14.4 MHz.
  adcClockHz: 28.8e6,
  // Measured: no lost samples in 60 s at 1.024, 2.048, 2.4, 2.56 and 3.2 MS/s. Lower limit: the driver refuses
  // rates at or below 225 kHz; the passband is only measured from 1.024 MS/s (held constant below) and up to 2.4 MS/s
  // (ASSUMED: the 2.4 MS/s roll-off is held above, so 2.56 and 3.2 MS/s use it unchanged).
  maxSampleRateHz: 3.2e6,
  minSampleRateHz: 225001,
  gainStepsDb: RTLSDR_V3_GAIN_STEPS_DB,
  nominalFullScaleDbmAtZeroGain: RTLSDR_V3_NOMINAL_FULL_SCALE_DBM_AT_0DB,
  receiverFloorDbfsHz: RTLSDR_V3_FLOOR_435MHZ_DBFS_HZ,
  // Measured: flat floor at gains 0.9 to 3.7 (435 MHz), 0.49 LSB rms per branch.
  adcFloorDbfsHz: -108.8,
  // Derived from the passband table below at 2.4 MS/s: power mean of the response over 0.375 to 0.54 of Nyquist (the
  // +450 to +650 kHz window of the floor table) = -0.265 dB (probe, 2026-12-17). The floor table is the level in that
  // window, so the model sets its front-end noise this much higher at the reference.
  floorWindowResponseDb: -0.265,
  // Derived: the analogue noise at the ADC input that, with the 8-bit quantiser and the DC offset below, gives the
  // measured 0.49 LSB rms (ideal quantisation alone: 0.29 LSB). Solved exactly over the 256 quantiser cells for a
  // Gaussian input: sigma = 0.323 LSB gives std 0.490 and mean -0.126 LSB (the 435 MHz, 0.9 dB capture: mean
  // -0.128 LSB, which the model reproduces without being fitted to it). Modelled as analogue noise at the ADC
  // input; its source is not identified (antenna noise below the first gain steps is a candidate).
  adcInputNoiseLsbRms: 0.323,
  // FITTED jointly to the clipped 89.7 MHz station of the same unit. Targets: byte rail fraction 1.48 % at 32.8 dB and
  // 27.8 % at 49.6 dB (stage 0 report, fm_f89.7 captures); median output envelope |z| (decoded, full scale 1) of those
  // captures 0.760, 0.967 and 1.042 at 32.8, 36.4 and 49.6 dB, and 0.568 at 29.7 dB, total power -4.66 dBFS at 29.7 dB.
  // The medians and the total power are NOT in the stage 0 report: re-derived on 2026-12-17 from the recordings
  // (median of hypot of the decoded I/Q over the whole 3.6 M-sample capture; mean of |z|^2). An earlier version
  // of this comment quoted 0.764, 0.973, 1.042 and 0.566; the re-derivation differs by up to 0.6 %.
  // Scene (regression test, nominal steps): the report's station level -5.4 dBFS at 29.7 dB plus white Gaussian content
  // for the rest of the total power, -4.66 dBFS total minus the station = -12.7 dBFS (ASSUMED white: the real other
  // content is not white and not separated). Swept c = 0.86 to 0.96; c = 0.9 gives 0.28 %, 6.96 % and 26.7 % rails at
  // 32.8, 36.4 and 49.6 dB (measured 1.48 %, 11.7 %, 27.8 %: low at the first two, since the real station rose faster
  // than nominal steps) and medians 0.772, 0.983, 1.059 (1.6 to 1.7 % high) and 0.542 at 29.7 dB (4.6 % low). The
  // earlier scene value -12.9 dBFS gave 0.25 %, 26.9 % and medians 0.771, 0.983, 1.061: no refit was needed.
  // (c = 0.818 matched the 49.6 dB median alone, 4c/pi = 1.042, but gave only 7 % rails: the per-branch rails pull the
  // measured median down.)
  // Shows where the 8-bit output saturates relative to the analogue clip; see limiter.ts.
  adcClipLevel: 0.9,
  // Measured: mean byte - 127.5 is -0.100 to -0.106 LSB on I and Q alike in 12 captures from 89.7 to 1575 MHz, gains
  // 0.9 to 49.6, and in direct sampling. That one constant gives the centre spike: -59 dBFS, i.e. 11 to 17 dB over
  // the floor at 915 to 1575 MHz and hidden in the floor at 30 to 600 MHz, as observed.
  dcOffsetLsb: { i: -0.102, q: -0.102 },
  // The table is held below 1.024 MS/s and above 2.4 MS/s (ASSUMED, not measured at 2.56 or 3.2 MS/s).
  // Measured at 1420 MHz, gain 49.6 dB, 10 s, median per band, reference the mean of +-10 % of Nyquist, average of
  // the + and - sides (they differ by less than 0.2 dB). Values carry about +-0.3 dB of estimation noise. The value at
  // 1.0 is ASSUMED: linear extrapolation of the 0.9 to 0.98 slope.
  passband: [
    {
      sampleRateHz: 1.024e6,
      fractionOfNyquist: [0, 0.1, 0.25, 0.5, 0.75, 0.9, 0.98, 1],
      responseDb: [0, 0, -0.425, -0.175, -0.265, -1.885, -2.67, -2.866],
    },
    {
      sampleRateHz: 2.048e6,
      fractionOfNyquist: [0, 0.1, 0.25, 0.5, 0.75, 0.9, 0.98, 1],
      responseDb: [0, 0, -0.395, -0.205, -0.665, -3.045, -4.09, -4.351],
    },
    {
      sampleRateHz: 2.4e6,
      fractionOfNyquist: [0, 0.1, 0.25, 0.5, 0.75, 0.9, 0.98, 1],
      responseDb: [0, 0, -0.38, -0.22, -1.025, -3.89, -5.21, -5.54],
    },
  ],
  // ASSUMED off. The R820T is a low-IF tuner and the RTL2832U forms I and Q digitally, so a mirror about the centre
  // is not expected (suspected, not observed). The measured "image" 250 kHz below the 89.7 MHz station (-20 to
  // -28 dBc) was floor-limited: at 0.9 dB gain the image band held -56.5 dBFS while the noise floor over the same
  // 200 kHz was about -54 dBFS. It is an upper bound under a strong signal, not a small-signal rejection figure.
  imageRejectionDb: Number.POSITIVE_INFINITY,
  imagePhaseRad: 0,
  // Measured: the only line that stayed at the same baseband offset when retuned. Seen at 50 MHz, 49.6 dB:
  // +216.2 kHz, 5.3 dB over a local floor of -67.0 dBFS/Hz (4096-point Hann, ENBW 879 Hz), i.e. a tone of
  // -33.8 dBFS. Not seen at 50 MHz, 28.0 dB, where a fixed output level would have stood 9 dB over the floor, so
  // it does not stay at a fixed output level; scaling 1:1 with gain is ASSUMED. Absent at 30 and 100 MHz; the
  // +-1 MHz window is ASSUMED.
  spurs: [{ observedCentreHz: 50e6, windowHz: 1e6, offsetHz: 216.2e3, powerDbfs: -33.8, atGainDb: 49.6 }],
  // Measured (dongle plus transmitter, NOAA 162.475 MHz, 30 min, warm): mean +0.41 ppm; 5-minute means 0.07 to
  // 0.61 ppm. The drift is ASSUMED to be three slow sinusoids whose amplitudes sum to 0.27 ppm (half the observed
  // 0.54 ppm swing of the 5-minute means); the periods are assumed. Cited: TCXO initial offset 0 to 2 ppm,
  // temperature drift about 0.5 to 1 ppm.
  clock: {
    offsetPpm: 0.41,
    drift: [
      { amplitudePpm: 0.15, periodS: 1800 },
      { amplitudePpm: 0.08, periodS: 660 },
      { amplitudePpm: 0.04, periodS: 170 },
    ],
  },
  // ASSUMED placeholder: no measurement or cited figure for the direct-sampling full scale.
  directFullScaleDbm: -30,
  // 'measured' below means measured on one unit, uncalibrated, antenna connected (see `provisional`); 'nominal' is the
  // driver's table, not a measurement.
  sources: {
    gainSteps: 'nominal',
    fullScale: 'nominal',
    fullScaleAnchor: 'assumed',
    receiverFloor: 'measured',
    adcInputNoise: 'derived',
    adcClipLevel: 'fitted',
    dcOffset: 'measured',
    passband: 'measured',
    imageRejection: 'assumed',
    spurs: 'measured',
    // Dongle plus transmitter error, one NOAA carrier, 30 min.
    clockOffset: 'measured',
    clockDrift: 'assumed',
    tuningRange: 'cited',
    directFullScale: 'assumed',
  },
};

/**
 * Station level (dBFS, +-100 kHz) of the 89.7 MHz FM station against gain step, same unit and day, tuned 89.45 MHz,
 * 2.4 MS/s, below the clipping onset. MEASURED (provisional: one station, one frequency, 0.9 to 29.7 dB). Relative
 * to the nominal steps the measured gain is 0.7 to 3.8 dB higher than nominal above the 0.9 dB step.
 */
export const RTLSDR_V3_FM897_STATION_DBFS: ReadonlyArray<readonly [gainDb: number, dbfs: number]> = [
  [0.9, -36.1],
  [1.4, -34.9],
  [2.7, -31.2],
  [3.7, -29.5],
  [7.7, -26.1],
  [8.7, -24.5],
  [12.5, -22.1],
  [14.4, -20.8],
  [15.7, -19.3],
  [16.6, -18.0],
  [19.7, -15.1],
  [20.7, -13.6],
  [22.9, -10.9],
  [25.4, -9.6],
  [28.0, -6.8],
  [29.7, -5.4],
];

/**
 * Relative calibration from the 89.7 MHz station: per-step full scale so that differences between steps follow the
 * measured station level, anchored to the nominal value at 29.7 dB. PROVISIONAL, relative only (the station power is
 * unknown), one frequency (applied at all frequencies by the hold rule). Steps without a point (0.0 dB and above
 * 29.7 dB) are held to the nearest calibrated step plus the nominal step difference (see `fullScaleDbm`): the 0.0 dB
 * step is the 0.9 dB value plus 0.9 dB, and steps above 29.7 dB keep their nominal offsets from the 29.7 dB point.
 */
export const RTLSDR_V3_FM897_RELATIVE_CALIBRATION: GainCalibration = {
  id: 'rtlsdr-v3-unit1-fm89.7-relative-2026-12-17',
  provenance:
    'One FM station (89.7 MHz) at 16 gain steps, one unit, 2026-12-17, antenna connected; station power unknown, so only step differences are measured.',
  kind: 'relative',
  points: RTLSDR_V3_FM897_STATION_DBFS.map(([g, dbfs]) => ({
    centreHz: 89.7e6,
    gainDb: g,
    // Full scale at g = station dBm - station dBFS; station dBm fixed by the anchor at 29.7 dB.
    fullScaleDbm: RTLSDR_V3_NOMINAL_FULL_SCALE_DBM_AT_0DB - 29.7 + (-5.4 - dbfs),
  })),
};
