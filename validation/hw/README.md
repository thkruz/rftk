# Hardware validation harness (RTL-SDR, cu8)

Takes a recording from an RTL-SDR dongle, runs it through rftk's DSP pipeline on every available backend (`ts`, `wasm`,
`wasm-simd`, native `addon`) through the production measurement API, runs an independent NumPy reference on the same file, and
compares. Receive-only: the harness reads files and never touches a radio.

| File | Content |
| --- | --- |
| `SETUP-WINDOWS.md`, `setup-windows.ps1` | Windows machine setup: driver, Windows Update policy, tools, Python, with a check-only mode. |
| `CAPTURE.md` | How to record each signal (rtl_sdr settings, SigMF metadata). |
| `TOLERANCES.md` | Metric definitions and the derivation of every tolerance. |
| `reference/hwref.py` | The NumPy reference (NumPy only, no rftk code). |
| `harness.ts`, `run.ts` | The harness library and command line. |
| `fitness.ts` | Recording fitness: finds a level change locked to a buffer-length sample period and predicts what it does to each power check. |
| `synth.ts`, `selftest.ts` | Synthetic cu8 generator with known truth, and the self-test with injected errors. |
| `ROUND2.md`, `tone.ts`, `reference/toneref.py`, `tone-synth.ts`, `tone-selftest.ts`, `tone-run.ts` | Round 2 (CW tone, generator through attenuators): plan, safety limits, acceptance criteria, the tone harness with its NumPy reference and self-test. |
| `tinysa.ts`, `round2.ts`, `round2-run.ts` | Round 2 safety limits and check (declared plan only), the measurement plan and the plan printer (`pnpm hw:round2` prints the plan and the safety verdict per point; it drives no device). The TypeScript runner that did is historical, was never run against hardware, and was removed. |
| `coverage.ts` | Estimator coverage test (section 10 of `TOLERANCES.md`): repeated recordings against the predicted one-recording standard deviation (`pnpm hw:coverage`). |
| `clockmap.ts` | Clock error (ppm) from ATSC pilots and FM stations, with a per-reference table and a fit against frequency (`pnpm hw:clockmap`, `ROUND2.md` section 10). |
| `drift.ts` | One analysis record per FM plus quiet recording pair, and a summary over many (`pnpm hw:drift`, `ROUND2.md` section 11). |
| `out/` | Reports (git-ignored). |

## Run

Needs the pinned Python environment (`validation/README.md`) with `RFTK_PY` pointing at its interpreter, and, for the
non-TypeScript backends, the wasm and addon builds (`node packages/dsp-wasm/scripts/build.mjs`,
`node packages/dsp-node/scripts/build.mjs`). A backend that is not built is listed under "not run" in the report.

```
pnpm hw:selftest                                  # synthetic self-test: baseline passes, every injected error fails
pnpm hw:validate -- --meta <noise-g20.sigmf-meta> --meta <noise-g36.sigmf-meta> --meta <fm.sigmf-meta> --out validation/hw/out/round1
```

Each recording writes `<name>.report.json` and `<name>.report.md`; several noise recordings also write `gain-sweep.json`. The exit
code is 0 only when every graded check passes. The vitest wrapper is `test/hw-validation.test.ts` (skipped when `RFTK_PY` is unset).

## Report

Per metric: pass, fail, not applicable, or reported (front-end artefacts: DC spike, IQ imbalance, which are measured and shown, never graded).
Per recording: pass, fail, or unfit. Unfit means the recording is not stationary over a buffer-length sample period, so its checks cannot judge the library; a recording can also be named marginal, which keeps the verdict of its checks (TOLERANCES.md section 11).
Checks are grouped, and the groups are read separately:

* `backend-vs-ts`: every backend against the TypeScript backend on the same samples (numerical agreement of the implementations).
* `reference-matched`: the same estimator in NumPy (agreement of the arithmetic with an independent implementation).
* `reference-independent`: a different Welch configuration in NumPy (statistical agreement, tolerance from the Welch variance).
* `consistency`: the recording agrees with itself (Hann against rectangular window, Parseval, the ITU-R BS.450-4 pilot rule on stereo broadcasts, gain sweep).
* `truth`: only for synthetic recordings with a `.truth.json`.

## Sample rate

The channel extraction follows the sample rate. The configured decimation (8) is a ceiling: it is reduced so that the decimated rate stays at
or above 2.32 x the 110 kHz filter cutoff (255.2 kHz), so 2.048 MS/s and above decimate by 8 as before and 1.024 MS/s decimates by 4.
With a fixed 8 at 1.024 MS/s the decimated rate is 128 kHz, below the 220 kHz the filter passes, the pass band folds onto itself, and
the measured stereo pilot deviation read 4402 Hz against 7252 Hz at 2.048 MS/s on a live 107.9 MHz station (6141 Hz on a second capture
the next day; the size of the loss depends on how much of the signal lies outside plus or minus 64 kHz). After the change, the same
recordings read 7314 Hz at 1.024 and 7306 Hz at 2.048 MS/s, and the peak swing 88.0 kHz against 88.8 kHz.

Metrics that the rate cannot support are reported as not applicable with the reason, never graded: the adjacent-channel ratios when the
adjacent channel (offset plus 1.5 channel widths) lies outside the band (550 kHz against 512 kHz at 1.024 MS/s with the 250 kHz offset),
and every FM metric when the channel plus filter cutoff does not fit in the band or no decimation holds the channel (below 255.2 kS/s,
or offset plus cutoff above fs/2; 512 kS/s with a 250 kHz offset).

The receiver noise floor is not independent of the rate. Eight-second terminated-style captures at one gain (20.7 dB, quiet frequency,
dipole) read, in the harness band (0.1 to 0.8 of fs/2), -104.01 and -104.00 dBFS/Hz at 1.024 MS/s (two captures), -104.45 and -104.61 at
2.048, and -104.71 at 2.4 MS/s. At equal normalised frequency the 1.024 MS/s floor sits 0.3 dB (at 0.2 of fs/2) to 0.6 dB (at 0.73 of
fs/2) above the 2.048 MS/s floor and rises toward the edge before the decimator roll-off (from about 0.73 of fs/2), which is the signature of
out-of-band noise folded in by the finite stop band of the RTL2832 decimator (suspected mechanism; the folded path was not isolated with a
generator). On synthetic white noise at 1.024, 2.048 and 2.4 MS/s the harness reads the known PSD to within 0.012 dB, so the 0.4 to 0.6 dB
is in the hardware, not in the harness. A gain sweep therefore compares only recordings of one sample rate. The noise floor is not graded across rates.

## What round 1 can and cannot validate

Round 1 records broadcast FM and a terminated input. Neither has an exact ground truth.

Can validate:

* The ENBW correction and the scaling of the Welch PSD, on the terminated input: the same noise must give the same PSD with two windows, and the sum of the
  bins must equal the time-domain power. These do not need the true noise power.
* That all backends agree with each other and with an independent NumPy implementation on real, quantised, non-ideal data (DC spike, IQ
  imbalance, clipping, drifting gain) and not only on the clean analytical fixtures.
* That the FM measurements (channel power, adjacent-channel ratio, carrier offset, dominant modulation frequency and deviation) are
  self-consistent and agree with a separately written demodulator, and that a stereo broadcast pilot is 19 kHz +/- 2 Hz at 8 to 10 % of 75 kHz (a rule, graded only when a pilot line is detected). The pilot is measured directly: a least-squares sinusoid fit to the production demodulator increments in a +/-50 Hz window around 19 kHz (`pilot_frequency_hz`, `pilot_deviation_hz`), so a strong low-frequency programme tone cannot hide it; the single-tone estimator's dominant tone is kept as `tone_deviation_hz` and `mod_freq_hz`. The empirical swing `peak_dev_empirical_hz` is graded for agreement, never against 75 kHz (TOLERANCES.md section 6 gives what it reads on a limited multiplex).
* The noise floor against gain: that it rises with gain and by how much.
* That the harness itself detects errors: the synthetic self-test injects a wrong sample rate, +10 % noise power, a 10 % deviation error, a stereo multiplex with the pilot 10 % high, 5 Hz off and the programme swing scaled, a
  carrier offset error, a scaled production input and one biased backend, and each must fail.

Cannot validate:

* Absolute accuracy. A broadcast station's true carrier power, deviation and frequency are not known, so the FM metrics show agreement and
  consistency, not correctness. The receiver's absolute level is uncalibrated: dBFS is relative to the ADC full scale, not to dBm.
* The noise floor in dBm or a noise figure: the termination's noise temperature is nominal and the dongle gain is not calibrated.
* Dynamic range, linearity, intermodulation, image rejection of a known tone, phase noise and sample-clock accuracy.
* The sample rate: the metadata value is taken as true. A wrong rate scales every Hz quantity consistently in the reference and the
  production run, so only the truth group of a synthetic file (or a later signal-generator round) catches it. The pilot frequency and
  injection rules are the only real-data hint.

## What a later round with a calibrated signal generator adds

A calibrated source (known frequency to the generator's reference accuracy, known level in dBm, known FM deviation and modulating tone,
a clean tone generator) replaces self-consistency with truth on real hardware:

* Absolute level: a CW tone at a stated dBm through a calibrated attenuator calibrates the dBFS-to-dBm scale per gain setting, and tests the PSD and channel-power scaling against a known power.
* Frequency: carrier offset against the generator reference separates dongle clock error (ppm) from the estimator.
* FM deviation and modulating frequency: a single-tone FM source with a stated deviation gives the exact truth the synthetic file has, so `tone_deviation_hz` and
  `mod_freq_hz` become accuracy checks.
* Linearity and image rejection: a swept level and a tone off-centre test compression, the IQ image level against the injected tone, and the DC spike handling.
* Noise figure: a calibrated noise source (hot and cold) turns the terminated-input floor into a noise figure.

The harness already accepts a `.truth.json` per recording, so a generator round only needs a truth file written from the generator settings.
