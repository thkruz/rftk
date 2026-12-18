# @rftk/rx-frontend

**Tier: Experimental. Verification status: not verified.**

A simulated receiver front end. It takes an ideal complex-baseband scene referenced to the antenna port and returns the
8-bit unsigned IQ stream (cu8) a real receiver would deliver: stepped tuner gain, front-end noise, ADC clipping,
crystal frequency error with drift, passband roll-off, the centre spike, an internal spur, an optional IQ image, the
8-bit quantiser and the direct-sampling input. The first profile is the RTL-SDR Blog V3 (R820T tuner, RTL2832U).
Deterministic: the output depends only on the seed, the settings and the input, never on the block sizes.

Experimental means the API and numbers may change without notice, no entry in rftk's Verified matrix refers to it, and
the tolerances in `TOLERANCES.md` are test tolerances, not accuracy claims. The package is private and not part of the
published `rftk` build. TypeScript only.

## Usage

```ts
import { RtlSdrFrontend, RTLSDR_BLOG_V3 } from '@rftk/rx-frontend';

const rx = new RtlSdrFrontend({
  profile: RTLSDR_BLOG_V3,
  sampleRateHz: 2.4e6,
  centreHz: 100.1e6,
  gainDb: 29.7, // snapped to the nearest step
  seed: 1234,
  // Input amplitude 1.0 (|z| = 1) means -30 dBm at the antenna port.
  reference: { kind: 'dbm', fullScaleDbm: -30 },
});
const bytes: Uint8Array = rx.process(sceneBlock); // interleaved I/Q float input, cu8 out
rx.dbfsOf(-80); // where a -80 dBm carrier lands now, dBFS
rx.fullScale(); // { dbm, source: 'nominal' | 'calibrated' | 'assumed', anchor: 'assumed' | 'calibrated' }
rx.setGainDb(40); // takes effect from the next block
```

`processFloat()` runs the same chain without the quantiser. `stages` switches each stage off for tests or for
comparing one effect at a time. `calibration` replaces the nominal full scale per step and frequency; a step with no
calibration point is held to the nearest calibrated step plus the nominal step difference. `fullScale().anchor` says
what the absolute level rests on: `'assumed'` for the profile's anchor (also under a relative calibration),
`'calibrated'` for an absolute calibration.

The 435 MHz noise floor was measured with an antenna connected, so it already contains that antenna's noise. A scene
that also renders sky or thermal noise counts it twice: render the scene without it or lower the floor accordingly.

## Chain and conventions

Input is interleaved complex float at the stated sample rate, centred on the tuned frequency, scaled by the
`reference`: `{ kind: 'dbm', fullScaleDbm }` (input amplitude 1.0 is that many dBm at the antenna) or
`{ kind: 'scale', scale }` (multiplier to output full-scale units at the 0 dB step). Output byte `b` decodes as
`(b - 127.5) / 127.5`; full scale is `|z| = 1`, so 0 dBFS is a complex tone at that amplitude.

| # | Stage | Model | Parameters from | Confidence |
| - | ----- | ----- | --------------- | ---------- |
| 1 | Frequency error | scene shifted by e(t) fc; e = offset + three sinusoids | offset: one weather-radio carrier (dongle plus transmitter error); drift: assumed amplitudes and periods bounded by the observed spread | low |
| 2 | Tuner gain | 29 steps, snap to nearest, full scale = anchor - step | steps: the driver's nominal table as `rtl_test` listed it (actual step sizes differ, see calibration); anchor: assumed 6 dB system NF | step list nominal, absolute level assumed |
| 3 | Internal spur | 216.2 kHz line near 50 MHz, scales with gain | one observation at 49.6 dB | low |
| 4 | Front-end noise | white, per-step level from the 435 MHz floor | measured floor (antenna connected) | medium at 435 MHz, unknown elsewhere |
| 5 | ADC-input noise | white, 0.323 LSB, gain-independent | derived (fitted to the 0.49 LSB floor through the quantiser); the excess may be antenna noise | medium |
| 6 | Clip | envelope limiter (first zone of a hard clip of the real IF signal), c = 0.9 | fitted to rail fraction and median envelope on one FM station (medians re-derived from the recordings, not in the stage 0 report) | medium |
| 7 | Passband | 63-tap linear-phase FIR per rate | measured at 1.024, 2.048, 2.4 MS/s | high in shape, one unit |
| 8 | DC offset | -0.102 LSB on I and Q | measured mean, 12 captures, all gains and both modes | high |
| 9 | IQ image | y + b conj(y) | off by default (measurement floor-limited) | not modelled by default |
| 10 | 8-bit ADC | floor(127.5 y + 128 + dc), clamped to 0..255 | definition | exact |

Direct sampling (`mode: 'direct-q'`, 0.5 to 24 MHz): no tuner gain (full scale `directFullScaleDbm`, assumed
-30 dBm), no front-end noise (antenna noise belongs to the scene), same DC, clip and passband (assumed). The second
argument to `process` is the scene around `adcClock - centre` (28.8 MHz minus the tuned frequency); it folds in
spectrally inverted, which is how a 14.4 MHz-mirrored signal appears. With the frequency error on, a direct tone moves
by +e * fc and a folded one by -e * (28.8 MHz - fc), where e is the apparent error.

## Provenance

Every number in `src/rtlsdr-blog-v3.ts` carries a comment: measured on one unit, 2026-12-17, antenna connected,
uncalibrated, with the method; or assumed, with the reason. No vendor or driver table is copied: the gain list is the
`rtl_test` output of that unit (the driver's nominal table, not measured step sizes).

## Provisional

- Absolute level. The full scale per step is the assumed anchor (-40.6 dBm at 0 dB) minus the nominal step. The unit's
  measured station level rose 0.7 to 3.8 dB per step more than nominal; `RTLSDR_V3_FM897_RELATIVE_CALIBRATION` holds
  those relative steps (up to 29.7 dB) as an opt-in calibration. A signal-generator calibration replaces both.
- Noise floor per step comes from 435 MHz only, antenna connected, so antenna noise is in it and it does not change
  with frequency. The same unit measured 18 to 25 dB lower floors at 915 to 1575 MHz, not separated into gain and
  antenna noise.
- The clip level is fitted on one station at one frequency.
- The passband roll-off is measured at 1.024, 2.048 and 2.4 MS/s only; it is held at the 2.4 MS/s shape above that
  (2.56 and 3.2 MS/s, ASSUMED) and at the 1.024 MS/s shape below.
- The profile is flagged `provisional: true`: one unit, uncalibrated, antenna connected. Gain steps are the driver's
  nominal table; measured relative steps (0.9 to 29.7 dB, one station) are in the opt-in calibration, and steps with no
  point are held to the nearest calibrated step plus the nominal difference.
- Frequency drift amplitudes and periods are assumed (bounded by the observed spread), not a measured spectrum.

## Not modelled

- Tuner intermodulation, IF-image products of out-of-band signals, out-of-band overload (the 146 MHz floor rise),
  AGC (`-g 0`), the tuner's own IF filter selection, settling transients after a gain or frequency change.
- The sample-clock part of the frequency error (baseband scaling of at most 2.1 Hz at 2.4 MS/s and the slow sample
  slip): output sample n is input sample n.
- Temperature: cold-start drift is not in the drift model; the dongle was warm for every measurement.
- USB sample drops, bias tee, EEPROM settings.
- Harmonic zones of the clipped IF (only the first zone is kept).
