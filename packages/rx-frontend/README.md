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

## HackRF One (provisional)

`src/hackrf-one.ts` models the receive path of a HackRF One (MAX2837 revisions, not r9) from published documents. No unit
has been measured. Absolute levels carry about +/-10 dB; use it for how the controls act.

```ts
import { hackrfOneInputLimits, hackrfOneProfile, RtlSdrFrontend } from '@rftk/rx-frontend';

const setting = { centreHz: 100e6, sampleRateHz: 10e6, ampOn: false, lnaDb: 16 };
const rx = new RtlSdrFrontend({
  profile: hackrfOneProfile(setting),
  sampleRateHz: setting.sampleRateHz,
  centreHz: setting.centreHz,
  gainDb: 16, // the VGA ("baseband") gain
  seed: 1234,
  reference: { kind: 'dbm', fullScaleDbm: -30 },
});
hackrfOneInputLimits(setting.centreHz, { ampOn: false, lnaDb: 16, vgaDb: 16 }).first; // { stage, dbm }
```

- The profile holds for one tuning, rate, amplifier, LNA and filter setting. Build a new one after changing any of them;
  only the VGA gain changes on a running front end (`setGainDb`).
- The output is cu8. The radio delivers signed bytes: XOR each byte with 0x80.
- Each number names its document and section in the source. `HACKRF_ONE_ESTIMATES` lists the numbers that no document
  gives, each with a value, a range and the reason.
- Overload ahead of the converter (transceiver, mixer, amplifier) is reported by `hackrfOneInputLimits`, not applied to the
  samples. Above -5 dBm the real radio can be damaged.
- Not modelled: internal spurs, mixer images and harmonics, intermodulation, oscillator leakage, phase noise, filter
  ripple, the notch around 0 Hz, crystal drift, aliasing through the baseband filter.

## Chain and conventions

Input is interleaved complex float at the stated sample rate, centred on the tuned frequency, scaled by the
`reference`: `{ kind: 'dbm', fullScaleDbm }` (input amplitude 1.0 is that many dBm at the antenna) or
`{ kind: 'scale', scale }` (multiplier to output full-scale units at the 0 dB step). Output byte `b` decodes as
`(b - 127.5) / 127.5`; full scale is `|z| = 1`, so 0 dBFS is a complex tone at that amplitude.

| # | Stage | Model | Parameters from | Confidence |
| - | ----- | ----- | --------------- | ---------- |
| 1 | Frequency error | scene shifted by e(t) fc; e = offset + three sinusoids | offset: one weather-radio carrier (dongle plus transmitter error); drift: assumed amplitudes and periods bounded by the observed spread | low |
| 2 | Tuner gain | 29 labels, snap to nearest; full scale = anchor - measured gain - frequency response | measured gain per label (bench, 2026-12-18; labels 43.9/44.5 and 48.0/49.6 measure equal); anchor: a tone of P dBm at 100 MHz, label 19.7 reads P + 42.9 dBFS (about +/-2 dB); response: 30 to 340 MHz table, linear in dB, end values held outside (reported as extrapolated) | measured, one unit |
| 3 | Internal spurs | four fixed lines (446.400, 445.503, 1419.51, 1699.2 MHz), height over the floor per gain from the terminated run, only inside the passband, seeded phase; direct sampling: lines at +/- one eighth of the sample rate | terminated measurement, one unit |
| 4 | Front-end noise | own-noise floor table over frequency (30 to 1700 MHz) and measured gain, interpolated in dB; excess over the flat converter floor is added in power | terminated measurement, one unit |
| 5 | ADC-input noise | white, 0.323 LSB, gain-independent | derived (fitted to the 0.49 LSB floor through the quantiser); the excess may be antenna noise | medium |
| 6 | Clip | envelope limiter (first zone of a hard clip of the real IF signal), c = 1.17 by default (`clip: 'single-tone'`), then the byte rails | default: fitted to the bench level sweep of a single tone (saturates at +1.35 dBFS, 0.537 of bytes on the rails). `clip: 'broadband'` selects c = 0.9, the earlier fit to one FM station plus assumed-white content on an antenna | measured, one unit |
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

Every number in `src/rtlsdr-blog-v3.ts` carries a comment. The calibrated numbers are a bench measurement, 2026-12-18,
one RTL-SDR Blog V3 unit, signal generator through a 30 dB attenuator, about +/-2 dB absolute, and a terminated-input
run on the same unit; the status stays Experimental. The frequency response table includes the generator's own
flatness (it was not separated). No vendor or driver table is copied.

## Measured, still modelled, not measured

- Measured on one unit: gain per label, level anchor (+/-2 dB), frequency response 30 to 340 MHz, own noise 30 to
  1700 MHz at six gains, four internal spurs, direct-sampling spurs, clip behaviour of a single tone.
- Modelled from those: interpolation between gains and frequencies (linear in dB; the end values are held and flagged
  `responseExtrapolated` outside 30 to 340 MHz), the spur height at gains in between, the clip shape.
- Not measured: response above 340 MHz, attenuator and cable loss, generator accuracy, cold start, unit-to-unit spread,
  the direct-sampling noise floor and DC, the 89.7 and 100.8 MHz lines (8 to 9 dB, not modelled), intermodulation.
- Clip: a single tone and the earlier broadband scene do not clip alike. With c = 1.17 the single-tone sweep is
  reproduced (tone within 0.8 dB and rails within 0.17 at every row above -3 dBFS, saturation within 0.03 dB and 0.001).
  With c = 0.9 (the earlier fit) the single tone saturates at +0.7 dBFS with a third of the bytes on the rails, where the
  measurement has +1.35 and 54 %. The earlier broadband fit stays selectable and tested.
- Frequency drift amplitudes and periods are assumed (bounded by the observed spread), not a measured spectrum.
- The passband roll-off is measured at 1.024, 2.048 and 2.4 MS/s only; it is held at the 2.4 MS/s shape above that.

## Not modelled

- Tuner intermodulation, IF-image products of out-of-band signals, out-of-band overload (the 146 MHz floor rise),
  AGC (`-g 0`), the tuner's own IF filter selection, settling transients after a gain or frequency change.
- The sample-clock part of the frequency error (baseband scaling of at most 2.1 Hz at 2.4 MS/s and the slow sample
  slip): output sample n is input sample n.
- Temperature: cold-start drift is not in the drift model; the dongle was warm for every measurement.
- The direct-sampling noise floor (0.20 to 0.24 LSB) and its DC offset.
- USB sample drops, bias tee, EEPROM settings.
- Harmonic zones of the clipped IF (only the first zone is kept).
