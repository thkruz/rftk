/**
 * The table-driven parts of a profile (measured gain, frequency response, own-noise table, fixed and direct spurs,
 * clip selection) and two whole-chain checks, on the invented profile. Expected values are worked by formula.
 */
import { describe, expect, it } from 'vitest';
import {
  type FixedSpur,
  frontEndFloorDbfsHz,
  fullScaleDbm,
  type OwnNoiseTable,
  ownNoiseTotalDbfsHz,
  ReceiverFrontend,
  type ReceiverProfile,
  responseDbAt,
  type StageSwitches,
  spurHeightDb,
} from '../src/index.js';
import { bandMedianDb, decodeCu8, makeGauss, psd } from './helpers.js';
import { ANCHOR_DBM, INVENTED, STEPS_DB } from './invented-profile.js';

const lin = (db: number) => 10 ** (db / 10);
const db = (x: number) => 10 * Math.log10(x);
const OFF: StageSwitches = {
  gain: false,
  frequencyError: false,
  drift: false,
  spurs: false,
  frontEndNoise: false,
  adcNoise: false,
  limiter: false,
  passband: false,
  dcOffset: false,
  image: false,
  rails: false,
};

// Two frequencies, three gains over a -100 dBFS/Hz flat floor; excess over flat is -100, -90, -80 and 3 dB more.
const excess = [
  [-100, -90, -80],
  [-97, -87, -77],
];
const TABLE: OwnNoiseTable = {
  mhz: [100, 200],
  gainDb: [10, 20, 30],
  floorDbfsHz: excess.map((row) => row.map((e) => db(lin(e) + lin(-100)))),
  flatDbfsHz: -100,
  measuredAtSampleRateHz: 2e6,
  measurementEnbwHz: 250,
};
const SPUR: FixedSpur = {
  rfHz: 150.2e6,
  heightOverFloorDb: [
    { gainDb: 20, db: 20 },
    { gainDb: 30, db: 25 },
  ],
  belowRange: 'extrapolate',
  aboveRange: 'hold',
};

describe('measured gain and frequency response', () => {
  const profile: ReceiverProfile = {
    ...INVENTED,
    measuredGainDb: STEPS_DB.map((g) => 1.1 * g),
    frequencyResponse: { referenceMhz: 100, mhz: [50, 100, 200], db: [-4, 0, 2] },
  };

  it('uses the measured gain and the interpolated response in the full scale', () => {
    const r = fullScaleDbm(profile, 30, 150e6);
    expect(r.dbm).toBeCloseTo(ANCHOR_DBM - 33 - 1, 12);
    expect(r.responseExtrapolated).toBe(false);
  });

  it('holds the end values outside the table and says so', () => {
    expect(responseDbAt({ referenceMhz: 100, mhz: [50, 100], db: [-4, 0] }, 30)).toEqual({ db: -4, extrapolated: true });
    expect(fullScaleDbm(profile, 0, 400e6).responseExtrapolated).toBe(true);
    expect(fullScaleDbm(profile, 0, 400e6).dbm).toBeCloseTo(ANCHOR_DBM - 2, 12);
  });
});

describe('own-noise table', () => {
  it('returns the table at its points and interpolates the excess linearly in dB between them', () => {
    expect(ownNoiseTotalDbfsHz(TABLE, 100, 20).dbfsHz).toBeCloseTo(TABLE.floorDbfsHz[0]?.[1] as number, 9);
    expect(ownNoiseTotalDbfsHz(TABLE, 150, 25).dbfsHz).toBeCloseTo(db(lin(-83.5) + lin(-100)), 9);
    expect(ownNoiseTotalDbfsHz(TABLE, 300, 20).extrapolated).toBe(true);
  });

  it('gives spur heights by the rule below and above the measured gains', () => {
    expect(spurHeightDb(SPUR, 25)).toBeCloseTo(22.5, 12);
    expect(spurHeightDb(SPUR, 10)).toBeCloseTo(15, 12);
    expect(spurHeightDb(SPUR, -30)).toBeNull();
    expect(spurHeightDb(SPUR, 40)).toBe(25);
    expect(spurHeightDb({ ...SPUR, belowRange: 'absent' }, 10)).toBeNull();
  });

  it('puts a fixed spur at its RF frequency with power floor + height + bandwidth', () => {
    const profile: ReceiverProfile = { ...INVENTED, ownNoise: TABLE, fixedSpurs: [SPUR] };
    const n = 2 ** 14;
    const fs = 2e6;
    const f = new ReceiverFrontend({
      profile,
      sampleRateHz: fs,
      centreHz: 150e6,
      gainDb: 30,
      seed: 1,
      reference: { kind: 'scale', scale: 1 },
      stages: { ...OFF, gain: true, spurs: true },
    });
    const y = f.processFloat(new Float64Array(2 * n));
    let re = 0;
    let im = 0;
    for (let j = 0; j < n; j++) {
      const ph = (-2 * Math.PI * 200e3 * j) / fs;
      re += (y[2 * j] as number) * Math.cos(ph) - (y[2 * j + 1] as number) * Math.sin(ph);
      im += (y[2 * j] as number) * Math.sin(ph) + (y[2 * j + 1] as number) * Math.cos(ph);
    }
    const at = ownNoiseTotalDbfsHz(TABLE, 150.2, 30).dbfsHz;
    expect(db((re * re + im * im) / (n * n))).toBeCloseTo(at + 25 + db(250), 6);
  });

  it('puts direct-sampling spurs at their fractions of the sample rate', () => {
    const n = 2 ** 12;
    const fs = 2e6;
    const f = new ReceiverFrontend({
      profile: { ...INVENTED, directSpurs: { offsetFractionOfSampleRate: [0.25], powerDbfs: -50 } },
      sampleRateHz: fs,
      centreHz: 7e6,
      mode: 'direct-q',
      seed: 1,
      reference: { kind: 'scale', scale: 1 },
      stages: { ...OFF, spurs: true },
    });
    const y = f.processFloat(new Float64Array(2 * n));
    let re = 0;
    let im = 0;
    for (let j = 0; j < n; j++) {
      const ph = (-Math.PI * j) / 2;
      re += (y[2 * j] as number) * Math.cos(ph) - (y[2 * j + 1] as number) * Math.sin(ph);
      im += (y[2 * j] as number) * Math.sin(ph) + (y[2 * j + 1] as number) * Math.cos(ph);
    }
    expect(db((re * re + im * im) / (n * n))).toBeCloseTo(-50, 6);
  });
});

describe('clip selection', () => {
  it('takes the broadband clip level only when asked', () => {
    const peak = (clip: 'single-tone' | 'broadband') => {
      const f = new ReceiverFrontend({
        profile: INVENTED,
        sampleRateHz: 2e6,
        centreHz: 435e6,
        seed: 1,
        clip,
        reference: { kind: 'scale', scale: 1 },
        stages: { ...OFF, limiter: true },
      });
      return f.processFloat(new Float64Array([100, 0]))[0] as number;
    };
    // A strongly clipped envelope tends to 4c / pi.
    expect(peak('single-tone')).toBeCloseTo((4 * 1.05) / Math.PI, 3);
    expect(peak('broadband')).toBeCloseTo((4 * 0.85) / Math.PI, 3);
  });
});

describe('whole chain', () => {
  it('adds front-end noise at the density of the floor table', () => {
    const n = 200_000;
    const fs = 2e6;
    for (const gain of [15, 30, 45]) {
      const f = new ReceiverFrontend({
        profile: INVENTED,
        sampleRateHz: fs,
        centreHz: 435e6,
        gainDb: gain,
        seed: 5,
        reference: { kind: 'scale', scale: 1 },
        stages: { ...OFF, frontEndNoise: true },
      });
      const y = f.processFloat(new Float64Array(2 * n));
      let p = 0;
      for (const v of y) p += v * v;
      expect(Math.abs(db(p / n / fs) - frontEndFloorDbfsHz(INVENTED, STEPS_DB.indexOf(gain)))).toBeLessThan(0.1);
    }
  });

  it('reproduces the passband edges at three sample rates within 1 dB', () => {
    const n = 1 << 19;
    const g = makeGauss(3);
    const x = new Float64Array(2 * n);
    for (let i = 0; i < x.length; i++) x[i] = 0.1 * g();
    for (const t of INVENTED.passband) {
      const fs = t.sampleRateHz;
      const f = new ReceiverFrontend({
        profile: INVENTED,
        sampleRateHz: fs,
        centreHz: 435e6,
        seed: 1,
        reference: { kind: 'scale', scale: 1 },
        stages: { ...OFF, passband: true },
      });
      const p = psd(decodeCu8(f.process(x)), 1024, fs);
      const ref = bandMedianDb(p, fs, -0.05 * fs, 0.05 * fs);
      for (const [frac, want] of [
        [0.5, t.responseDb[3]],
        [0.75, t.responseDb[4]],
        [0.9, t.responseDb[5]],
      ] as const) {
        const hz = (frac * fs) / 2;
        const got = bandMedianDb(p, fs, hz - 0.01 * fs, hz + 0.01 * fs) - ref;
        expect(Math.abs(got - (want as number)), `${fs} ${frac}`).toBeLessThan(1);
      }
    }
  });
});
