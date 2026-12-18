/**
 * RTL-SDR Blog V3 (RTL2832U with R820T/R820T2) front-end profile. EXPERIMENTAL.
 *
 * Provenance: bench measurement, 2026-12-18, one RTL-SDR Blog V3 unit, signal generator through a 30 dB attenuator, about
 * +/-2 dB absolute; plus a terminated-input run (50 ohm) on 2026-12-17 on the same unit for the floor and the spurs. The
 * measured parts are the gain steps, the absolute level anchor, the frequency response 30 to 340 MHz (it includes the
 * generator's own flatness), the own-noise floor against frequency and gain, the internal spurs and the clip level
 * for a single tone. Levels are dBFS of the 8-bit samples decoded as (byte - 127.5)/127.5, full scale 1.0 per branch.
 * Measured on one unit and still modelled. Not measured: response above 340 MHz, attenuator and cable loss, generator
 * accuracy, cold start, unit-to-unit spread. The earlier antenna-connected profile of 2026-12-17 is kept as
 * `RTLSDR_BLOG_V3_ANTENNA_2026_12_17`. "Cited" facts come from the manufacturer's V3 datasheet page (rtl-sdr.com,
 * "RTL-SDR Blog V3 Datasheet": sections "Basic Information", "TCXO", "HF direct sampling circuit").
 */
import { ownNoiseTotalDbfsHz } from './noise.js';
import type { DirectSpurs, FixedSpur, GainCalibration, OwnNoiseTable, ReceiverProfile } from './types.js';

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

/**
 * Bench measurement, 2026-12-18, one RTL-SDR Blog V3 unit, signal generator through a 30 dB attenuator, about +/-2 dB
 * absolute (generator level accuracy, attenuator and cable loss not separately measured). Gain of each step relative
 * to the lowest step, dB, same order as `RTLSDR_V3_GAIN_STEPS_DB` (the labels stay the selector the driver reports).
 * Average over two to three generator levels per step, 100 MHz. Labels 43.9 and 44.5, and 48.0 and 49.6, measured the
 * same gain: kept as measured. Total range 49.96 dB. Steps are uneven against the labels (label 2.7 is +8.28 dB).
 */
export const RTLSDR_V3_MEASURED_GAIN_DB: readonly number[] = [
  0.0, 3.59, 4.63, 8.28, 9.93, 12.83, 14.22, 16.25, 17.66, 19.29, 20.75, 23.42, 24.88, 27.4, 28.74, 31.47, 32.81, 35.65, 37.1, 39.07, 40.54,
  41.78, 43.11, 44.39, 45.66, 48.03, 48.03, 49.99, 49.96,
];

/**
 * Absolute anchor, bench measurement 2026-12-18 (+/-2 dB): a CW tone of P dBm at the antenna port, 100 MHz, gain label
 * 19.7, reads P + 42.92 dBFS (0 dBFS = full-scale complex tone; two generator levels gave 42.37 and 43.47). Full scale
 * at the lowest step is therefore -42.92 + 23.42 = -19.50 dBm at 100 MHz (about -20 dBm measured), -69.5 dBm at the top
 * step (about -70 dBm measured).
 */
export const RTLSDR_V3_ANCHOR_DBFS_MINUS_DBM = 42.92;
export const RTLSDR_V3_FULL_SCALE_DBM_AT_LOWEST_STEP_100MHZ = -RTLSDR_V3_ANCHOR_DBFS_MINUS_DBM + 23.42;

/**
 * Level against tuned frequency relative to 100 MHz, dB, bench measurement 2026-12-18, gain label 19.7, 30 to 340 MHz.
 * Includes the signal generator's own flatness (not separately known), so it is the response of generator plus
 * attenuator plus cable plus radio. Linear in dB between points; held at the end values outside 30 to 340 MHz (not
 * measured: the profile reports `responseExtrapolated`). Above 350 MHz the response is not measured.
 */
export const RTLSDR_V3_FREQUENCY_RESPONSE = {
  referenceMhz: 100,
  mhz: [30, 50, 72, 89.7, 100, 120, 146, 162.475, 200, 222, 250, 300, 340],
  db: [-3.65, -4.7, 0.34, 0.16, 0, -0.67, -0.87, -0.34, 1.07, 1.8, 3.14, 3.93, 3.81],
} as const;

const OWN_NOISE_LABELS_DB = [12.5, 19.7, 28.0, 36.4, 42.1, 49.6] as const;

/**
 * Own noise, 50-ohm terminator on the SMA input, 2.048 MS/s, 1.5 s per point, Welch PSD (Hann, 8192 points, effective
 * noise bandwidth 375 Hz), median over the central 80 % of the band, bench measurement 2026-12-17 night (the lowest
 * gain step from the corrected run). Total output floor dBFS/Hz, one row per tuned frequency, one column per gain
 * label in `OWN_NOISE_LABELS_DB` (axis converted to the measured gain). At the lowest step the floor is -108.0 dBFS/Hz
 * (0.49 to 0.50 LSB rms) at every frequency 30 to 1700 MHz: the 8-bit converter, not the tuner. Not measured: other
 * sample rates (the floor is a density; the model scales it), cold start, other units.
 */
export const RTLSDR_V3_OWN_NOISE_MHZ: readonly number[] = [
  30, 50, 72.762, 89.7, 100, 146, 162.475, 222, 315, 435, 446, 868, 915, 1090, 1420, 1575, 1700,
];
export const RTLSDR_V3_OWN_NOISE_FLOOR_DBFS_HZ: readonly (readonly number[])[] = [
  [-107.13, -106.05, -103.96, -100.95, -97.27, -97.24],
  [-107.66, -107.14, -105.84, -103.33, -100.24, -99.37],
  [-107.7, -107.17, -105.47, -102.13, -98.55, -96.47],
  [-107.76, -107.32, -105.86, -102.77, -99.43, -96.97],
  [-107.79, -107.39, -106.04, -103.07, -99.84, -97.27],
  [-107.85, -107.52, -106.37, -103.7, -100.75, -98.02],
  [-107.85, -107.52, -106.36, -103.65, -100.7, -97.94],
  [-107.82, -107.37, -105.67, -102.16, -98.8, -95.64],
  [-107.86, -107.44, -105.55, -101.67, -97.99, -94.59],
  [-107.87, -107.46, -105.57, -101.71, -97.97, -94.54],
  [-107.88, -107.48, -105.62, -101.79, -98.13, -94.83],
  [-107.89, -107.51, -105.75, -103.19, -100.99, -99],
  [-107.9, -107.53, -105.8, -103.46, -101.43, -99.45],
  [-107.92, -107.6, -106.17, -104.46, -102.83, -100.88],
  [-107.97, -107.75, -106.9, -105.77, -104.21, -102.98],
  [-107.96, -107.77, -107.04, -106.13, -104.72, -103.92],
  [-107.97, -107.78, -107.14, -106.39, -105.13, -104.47],
];

function measuredGainOfLabel(label: number): number {
  return RTLSDR_V3_MEASURED_GAIN_DB[RTLSDR_V3_GAIN_STEPS_DB.indexOf(label)] as number;
}

export const RTLSDR_V3_OWN_NOISE: OwnNoiseTable = {
  mhz: RTLSDR_V3_OWN_NOISE_MHZ,
  gainDb: OWN_NOISE_LABELS_DB.map(measuredGainOfLabel),
  floorDbfsHz: RTLSDR_V3_OWN_NOISE_FLOOR_DBFS_HZ,
  flatDbfsHz: -108.0,
  measuredAtSampleRateHz: 2.048e6,
  measurementEnbwHz: (1.5 * 2.048e6) / 8192,
};

const spurAxis = (labels: readonly number[], db: readonly number[]) =>
  labels.map((l, i) => ({ gainDb: measuredGainOfLabel(l), db: db[i] as number }));

/**
 * Internal spurs seen with the terminated input (bench measurement 2026-12-17 night): height over the floor in the
 * measurement's bins, at the gain labels where they were seen (a spur was only listed above 8 dB). Below and above the
 * measured gains the rule in each entry applies: `extrapolate` continues the first or last slope (not below 0 dB),
 * `hold` repeats the end value, `absent` means not seen. The 1699.2 MHz line was only seen at the two highest steps,
 * measured with the tuner at 1700 MHz. 89.7 and 100.8 MHz lines of 8 to 9 dB at the top step were not modelled (they
 * may be broadcast leakage through the terminator).
 */
export const RTLSDR_V3_FIXED_SPURS: readonly FixedSpur[] = [
  {
    rfHz: 446.4003e6,
    heightOverFloorDb: spurAxis([12.5, 19.7, 28.0, 36.4, 42.1, 49.6], [8.8, 14.8, 21.2, 25.4, 27.7, 30]),
    belowRange: 'extrapolate',
    aboveRange: 'hold',
  },
  {
    rfHz: 445.5027e6,
    heightOverFloorDb: spurAxis([19.7, 28.0, 36.4, 42.1, 49.6], [9.1, 15.1, 19.1, 21.3, 23.6]),
    belowRange: 'extrapolate',
    aboveRange: 'hold',
  },
  {
    rfHz: 1419.5115e6,
    heightOverFloorDb: spurAxis([12.5, 19.7, 28.0, 36.4, 42.1], [12, 11.7, 10.3, 9.3, 8]),
    belowRange: 'hold',
    aboveRange: 'extrapolate',
  },
  {
    rfHz: 1699.2e6,
    heightOverFloorDb: spurAxis([42.1, 49.6], [13.5, 9.3]),
    belowRange: 'absent',
    aboveRange: 'hold',
  },
];

/**
 * HF direct sampling (bench measurement 2026-12-17 night, 3.5 to 21.2 MHz, 2.048 MS/s): lines at +/- one eighth of the
 * sample rate (+/-256 kHz) 14.4 to 17.1 dB over the floor of about -115.6 dBFS/Hz in the 375 Hz bins, i.e. a tone of
 * -115.6 + 15.6 + 25.7 = -74.3 dBFS each (mean of five tuned frequencies). The direct-sampling floor itself
 * (0.20 to 0.24 LSB rms, -115 to -116 dBFS/Hz, below one converter step) and its DC offset (-0.45 LSB) are not modelled.
 */
export const RTLSDR_V3_DIRECT_SPURS: DirectSpurs = { offsetFractionOfSampleRate: [-0.125, 0.125], powerDbfs: -74.3 };

export const RTLSDR_BLOG_V3: ReceiverProfile = {
  id: 'rtlsdr-blog-v3',
  description: 'RTL-SDR Blog V3 (RTL2832U, R820T/R820T2), one unit, bench-measured 2026-12-18 (about +/-2 dB absolute). EXPERIMENTAL.',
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
  measuredGainDb: RTLSDR_V3_MEASURED_GAIN_DB,
  frequencyResponse: RTLSDR_V3_FREQUENCY_RESPONSE,
  nominalFullScaleDbmAtZeroGain: RTLSDR_V3_FULL_SCALE_DBM_AT_LOWEST_STEP_100MHZ,
  ownNoise: RTLSDR_V3_OWN_NOISE,
  fixedSpurs: RTLSDR_V3_FIXED_SPURS,
  directSpurs: RTLSDR_V3_DIRECT_SPURS,
  // Terminated own-noise floor at 435 MHz per step (derived from `ownNoise`; the earlier antenna-connected table is
  // still exported as RTLSDR_V3_FLOOR_435MHZ_DBFS_HZ). Not used by the model while `ownNoise` is present.
  receiverFloorDbfsHz: RTLSDR_V3_MEASURED_GAIN_DB.map((g) => ownNoiseTotalDbfsHz(RTLSDR_V3_OWN_NOISE, 435, g).dbfsHz),
  // Measured: flat floor at gains 0.9 to 3.7 (435 MHz), 0.49 LSB rms per branch.
  adcFloorDbfsHz: -108.0,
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
  // FITTED to the bench level sweep, 2026-12-18 (one unit, CW tone, generator through a 30 dB attenuator, gain labels
  // 19.7, 28.0, 49.6): c = 1.17, with the per-branch 8-bit rail clamp that follows. The tone reads linear to the rails
  // (0 dBFS), then hard clipping puts half the samples on the rails (0.537 at saturation) and the fundamental stops at
  // +1.35 dBFS. Both are reproduced by an envelope limiter that saturates at 4c/pi = 1.49 (the converter input stops
  // growing, c = 1.17) followed by the clamp at +-1 (rail fraction (2/pi) acos(1/1.49) = 0.537, fundamental
  // (2/pi)(1.49 asin(1/1.49) + sqrt(1 - 1/1.49^2)) = +1.34 dBFS). Model against the sweep: tone within 0.8 dB and rail
  // fraction within 0.07 for every row above -3 dBFS (test fixture). This is the DEFAULT (`clip: 'single-tone'`).
  // The earlier fit below (0.9) is a different condition and stays selectable as `clip: 'broadband'`: a single tone and
  // an FM station plus assumed-white content do not clip alike, and with c = 1.17 the broadband scene reads 5 to 9 % too
  // high in median envelope at 36.4 and 49.6 dB and 49.6 % rails (measured 27.8 %); with c = 0.9 the single tone
  // saturates at +1.2 dBFS and 0.32 rails (measured +1.35, 0.537).
  adcClipLevel: 1.17,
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
  adcClipLevelBroadband: 0.9,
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
  // The earlier 216.2 kHz line near 50 MHz (antenna connected, 2026-12-17) is removed: the terminated run at 50 MHz and
  // 49.6 dB shows no line there (it came from the antenna side or the environment). The radio's own spurs are the
  // fixed-RF-frequency `fixedSpurs` and `directSpurs` above. This field stays for profiles with observed-offset lines.
  spurs: [],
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
    gainSteps: 'measured',
    fullScale: 'calibrated',
    fullScaleAnchor: 'calibrated',
    frequencyResponse: 'measured',
    receiverFloor: 'measured',
    adcInputNoise: 'derived',
    adcClipLevel: 'fitted',
    dcOffset: 'measured',
    passband: 'measured',
    imageRejection: 'assumed',
    spurs: 'measured',
    directSpurs: 'measured',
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

const MEASURED_2026_12_18_ONLY = ['measuredGainDb', 'frequencyResponse', 'ownNoise', 'fixedSpurs', 'directSpurs', 'adcClipLevelBroadband'];

/**
 * The profile before the 2026-12-18 bench calibration, kept so both conditions stay covered by tests: one unit,
 * 2026-12-17, antenna connected, uncalibrated. Nominal driver gain steps used as dB, assumed anchor (-40.6 dBm at 0 dB),
 * 435 MHz antenna-connected floor that does not vary with frequency, 216.2 kHz line near 50 MHz, and the clip level
 * (0.9) fitted to one FM station plus assumed-white content recorded with the antenna connected. PROVISIONAL.
 */
export const RTLSDR_BLOG_V3_ANTENNA_2026_12_17: ReceiverProfile = {
  ...(Object.fromEntries(
    Object.entries(RTLSDR_BLOG_V3).filter(([k]) => !MEASURED_2026_12_18_ONLY.includes(k)),
  ) as unknown as ReceiverProfile),
  id: 'rtlsdr-blog-v3-antenna-2026-12-17',
  description: 'RTL-SDR Blog V3, one unit, 2026-12-17, antenna connected, uncalibrated. PROVISIONAL (superseded by RTLSDR_BLOG_V3).',
  nominalFullScaleDbmAtZeroGain: RTLSDR_V3_NOMINAL_FULL_SCALE_DBM_AT_0DB,
  receiverFloorDbfsHz: RTLSDR_V3_FLOOR_435MHZ_DBFS_HZ,
  adcFloorDbfsHz: -108.8,
  adcClipLevel: 0.9,
  spurs: [{ observedCentreHz: 50e6, windowHz: 1e6, offsetHz: 216.2e3, powerDbfs: -33.8, atGainDb: 49.6 }],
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
    clockOffset: 'measured',
    clockDrift: 'assumed',
    tuningRange: 'cited',
    directFullScale: 'assumed',
  },
};
