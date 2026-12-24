# @rftk/rx-frontend

**Tier: Experimental. Verification status: not verified.**

A simulated receiver front end. It takes an ideal complex-baseband scene referenced to the antenna port and returns the
8-bit unsigned IQ stream (cu8) a real receiver would deliver: stepped tuner gain, front-end noise, ADC clipping,
crystal frequency error with drift, passband roll-off, the centre spike, an internal spur, an optional IQ image, the
8-bit quantiser and the direct-sampling input. A device is described by a `ReceiverProfile` (plain data) that the
caller supplies.
Deterministic: the output depends only on the seed, the settings and the input, never on the block sizes.

Experimental means the API and numbers may change without notice, no entry in rftk's Verified matrix refers to it, and
the tolerances in `TOLERANCES.md` are test tolerances, not accuracy claims. The package is private and not part of the
published `rftk` build. TypeScript only.

The package holds no device profile. The RTL-SDR Blog V3 and HackRF One receive profiles, and their tests and
provenance, are kept in KLGS.

## Usage

```ts
import { ReceiverFrontend, type ReceiverProfile } from '@rftk/rx-frontend';

declare const profile: ReceiverProfile;
const rx = new ReceiverFrontend({
  profile,
  sampleRateHz: 2.4e6,
  centreHz: 100.1e6,
  gainDb: 30, // snapped to the nearest step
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

## Chain and conventions

Input is interleaved complex float at the stated sample rate, centred on the tuned frequency, scaled by the
`reference`: `{ kind: 'dbm', fullScaleDbm }` (input amplitude 1.0 is that many dBm at the antenna) or
`{ kind: 'scale', scale }` (multiplier to output full-scale units at the 0 dB step). Output byte `b` decodes as
`(b - 127.5) / 127.5`; full scale is `|z| = 1`, so 0 dBFS is a complex tone at that amplitude.

| # | Stage | Model |
| - | ----- | ----- |
| 1 | Frequency error | scene shifted by e(t) fc; e = offset + the profile's drift sinusoids |
| 2 | Tuner gain | snap to the nearest step; full scale = anchor - step gain (measured when given) - frequency response, or calibration points |
| 3 | Internal spurs | offset lines (`spurs`), fixed RF lines with height over the own-noise floor (`fixedSpurs`), direct-sampling lines (`directSpurs`) |
| 4 | Front-end noise | own-noise table over frequency and gain (`ownNoise`), else the floor per step (`receiverFloorDbfsHz`), excess over the flat floor in power |
| 5 | ADC-input noise | white, gain-independent |
| 6 | Clip | envelope limiter (first zone of a hard clip of a real IF signal), then the byte rails; `clip` selects the level |
| 7 | Passband | linear-phase FIR (63 taps by default) from the tables per rate |
| 8 | DC offset | constant on I and Q |
| 9 | IQ image | y + b conj(y); off when the rejection is infinite |
| 10 | 8-bit ADC | floor(127.5 y + 128 + dc), clamped to 0..255 |

Direct sampling (`mode: 'direct-q'`, the profile's `directRangeHz`): no tuner gain (full scale `directFullScaleDbm`),
no front-end noise (antenna noise belongs to the scene), same DC, clip and passband. The second argument to `process`
is the scene around `adcClock - centre`; it folds in spectrally inverted. With the frequency error on, a direct tone
moves by +e * fc and a folded one by -e * (adcClock - fc), where e is the apparent error.

## Not modelled

- Intermodulation, IF-image products of out-of-band signals, out-of-band overload, AGC, IF filter selection, settling
  transients after a gain or frequency change.
- The sample-clock part of the frequency error: output sample n is input sample n.
- Temperature drift beyond the profile's drift sinusoids.
- USB sample drops, bias tee, EEPROM settings.
- Harmonic zones of the clipped IF (only the first zone is kept).
