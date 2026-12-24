/**
 * A receiver profile for the general tests. Every number is invented: it describes no product and no measurement.
 * Expected values in the tests are worked from these numbers by formula.
 */
import type { GainCalibration, ReceiverProfile } from '../src/index.js';

export const STEPS_DB: readonly number[] = [0, 1, 2, 4, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 40, 45];
export const ANCHOR_DBM = -30;
export const FLAT_FLOOR_DBFS_HZ = -105;

const lin = (db: number) => 10 ** (db / 10);

export const INVENTED: ReceiverProfile = {
  id: 'invented-test-receiver',
  description: 'Invented receiver for tests.',
  provisional: true,
  tunerRangeHz: [30e6, 1.5e9],
  directRangeHz: [0.5e6, 30e6],
  adcClockHz: 40e6,
  maxSampleRateHz: 3e6,
  minSampleRateHz: 200001,
  gainStepsDb: STEPS_DB,
  nominalFullScaleDbmAtZeroGain: ANCHOR_DBM,
  // Flat floor plus a part that rises 1 dB per dB of gain.
  receiverFloorDbfsHz: STEPS_DB.map((g) => 10 * Math.log10(lin(FLAT_FLOOR_DBFS_HZ) + lin(-122 + g))),
  adcFloorDbfsHz: FLAT_FLOOR_DBFS_HZ,
  floorWindowResponseDb: -0.3,
  adcInputNoiseLsbRms: 0.4,
  adcClipLevel: 1.05,
  adcClipLevelBroadband: 0.85,
  dcOffsetLsb: { i: -0.2, q: -0.2 },
  // The value at 1.0 of Nyquist is the linear extrapolation of the 0.9 to 0.98 slope.
  passband: [
    {
      sampleRateHz: 1e6,
      fractionOfNyquist: [0, 0.1, 0.25, 0.5, 0.75, 0.9, 0.98, 1],
      responseDb: [0, 0, -0.3, -0.5, -0.8, -1.8, -2.6, -2.8],
    },
    {
      sampleRateHz: 2e6,
      fractionOfNyquist: [0, 0.1, 0.25, 0.5, 0.75, 0.9, 0.98, 1],
      responseDb: [0, 0, -0.3, -0.6, -1.2, -2.8, -3.8, -4.05],
    },
    {
      sampleRateHz: 2.5e6,
      fractionOfNyquist: [0, 0.1, 0.25, 0.5, 0.75, 0.9, 0.98, 1],
      responseDb: [0, 0, -0.35, -0.7, -1.5, -3.6, -4.9, -5.225],
    },
  ],
  imageRejectionDb: Number.POSITIVE_INFINITY,
  imagePhaseRad: 0,
  spurs: [{ observedCentreHz: 60e6, windowHz: 1e6, offsetHz: 150e3, powerDbfs: -40, atGainDb: 45 }],
  clock: {
    offsetPpm: 0.7,
    drift: [
      { amplitudePpm: 0.2, periodS: 1200 },
      { amplitudePpm: 0.1, periodS: 500 },
      { amplitudePpm: 0.05, periodS: 130 },
    ],
  },
  directFullScaleDbm: -25,
  sources: { gainSteps: 'nominal', fullScale: 'nominal', fullScaleAnchor: 'assumed' },
};

/** Station level of an invented carrier: 1.2 dB of output per labelled dB, -4 dBFS at the 30 dB step. */
export const stationDbfs = (gainDb: number) => -4 + 1.2 * (gainDb - 30);

/** Relative calibration over the steps 1 to 30 dB (0 dB and above 30 dB have no point), anchored at 30 dB. */
export const INVENTED_RELATIVE_CALIBRATION: GainCalibration = {
  id: 'invented-relative',
  provenance: 'Invented for tests.',
  kind: 'relative',
  points: STEPS_DB.filter((g) => g >= 1 && g <= 30).map((g) => ({
    centreHz: 100e6,
    gainDb: g,
    fullScaleDbm: ANCHOR_DBM - 30 + (stationDbfs(30) - stationDbfs(g)),
  })),
};
