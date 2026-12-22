# Round 2: CW tone through attenuators (tinySA to RTL-SDR)

> **Status: the TypeScript runner is historical and was never run against hardware.** The live controller, serial port code and capture runner were removed from this repository; `pnpm hw:round2` now only prints the plan and the safety verdict per point. Sections 3 (items 5 and 6), 8 and 9 describe the retired runner and are kept as a record. The tone analysis (`hw:tone`), the plan and the limits remain. See section 12 for what was observed on a real unit and what any future generator path must do.

Plan, safety limits and acceptance criteria for the second hardware round. Definitions and tolerance derivations: `TOLERANCES.md` section 9. Round 1 (terminated input and broadcast FM): `README.md`, `CAPTURE.md`.

## 1. Setup

| Item | Value |
| --- | --- |
| Generator | tinySA, SEESII V0.3.1, LOW output in `mode low output`: sine, 0.1 to 350 MHz, up to about -7 dBm; USB CDC serial control. |
| Path | tinySA LOW out, SMA cable, two 30 dB SMA attenuators in series, SMA cable, RTL-SDR (R820T) input. Cable only, never over the air. Bias tee off. |
| Receiver | `rtl_sdr`, 2.048 MS/s, fixed tuner gain, cu8, as `CAPTURE.md`. Warm up the dongle 5 minutes first. |
| Tone offset | The tuner is set 100 kHz below the tone, so the tone sits at +100 kHz and its image at -100 kHz. Both are clear of the DC spike and of each other by far more than the 5 kHz exclusion zones. |

The tinySA is not a calibrated reference: its level accuracy is unknown and its clock is not a frequency standard. Every check below is written to rely only on relative level steps and on self-consistency. Where an allowance for the generator is needed it is a stated assumption (`TOLERANCES.md` 9.4, 9.5) that stays an assumption until measured.

## 2. What round 2 can and cannot validate

Can validate:

* Relative linearity: the measured level step between two recordings equals the commanded step (level sweep), through the receiver, the converter and the DSP, within an estimator tolerance plus a stated generator allowance.
* Frequency consistency: the dongle-to-generator clock error (ppm) is the same number at every tuned frequency and level.
* Image rejection at -f and the strongest spur, as self-consistency of one recording against stated criteria.
* Headroom (clipping), the SNR against level, and that all four backends and the independent NumPy reference agree on real tone data.

Cannot validate:

* Absolute level (dBm to dBFS): the tinySA level and the attenuator values are not known to calibrated accuracy. The path calibration (section 7) gives an attenuation estimate that still contains the tinySA's own input and output errors.
* Absolute frequency or the dongle's ppm in an absolute sense: the tinySA clock is not a frequency standard. The ppm reported is the dongle against the tinySA.
* Noise figure, phase noise, intermodulation (one tone only), FM deviation.

## 3. Safety limits (checked in `tinysa.ts` on a declared plan; the check is not evidence of wiring)

1. The level at the RTL-SDR input must never exceed -40 dBm: generator level minus attenuation in line at most -40 dBm. With 60 dB in line that allows a generator level of +20 dBm, which the tinySA cannot reach (maximum about -7 dBm on LOW), so every tinySA level is safe with both attenuators fitted.
2. Settings that assume only one 30 dB attenuator keep the generator at or below -10 dBm and the tuner gain at or below 20 dB.
3. The attenuation in line is a required argument (`--attenuation-db`). The plan printer refuses to run without it, and refuses a value under 30 dB. The value is a claim by the operator; nothing measures the path.
4. Frequency 0.1 to 350 MHz (whole Hz), level -76 to -7 dBm, tuner gain 0 to 49.6 dB; anything else is refused.
5. (Historical, retired runner.) The runner checked every point of the plan before it opens the port. The output is turned off after the last point, after any error (try/finally) and on SIGINT or SIGTERM. The sequence per point is `mode low output`, `output off`, `freq`, `level`, `output on`.
6. Check the actual attenuators: if either is missing or replaced, pass the true total to `--attenuation-db`. With 30 dB the default plan is refused (gain 36.4 dB, level above -10 dBm); use a reduced plan.

### Where the R820T saturates, and the ladder levels

The ADC clips when the complex tone amplitude reaches 1.0 (0 dBFS: each of I and Q peaks at 127.5 counts). The tuner front end compresses only for strong signals; its compression point is not measured here (an assumption: far above the -75 dBm largest level this plan puts at the input), so ADC clipping is taken as the first limit and the rule is a headroom rule. A compressing front end would show as a failing top step in the level sweep.

Full-scale input level per gain, estimated from the round-1 terminated noise (thermal floor kTB at 2.048 MHz is -110.9 dBm; the R820T noise figure is assumed to be 5 dB, so the floor is about -106 dBm). The terminated noise RMS was about 0.5 counts per component at 20.7 dB (part of it is the 1/12 count^2 quantisation floor) and about 1.7 counts per component at 36.4 dB, which is -34.5 dBFS of complex noise power at 36.4 dB and about -47 dBFS (analogue part) at 20.7 dB. Hence 0 dBFS corresponds to about -59 dBm at 20.7 dB and -72 dBm at 36.4 dB. These are estimates to about +-6 dB (the noise figure is assumed), and the first top-of-ladder recording replaces them.

Ladder tops are chosen to put the top tone near -15 dBFS (15 dB of headroom, a factor of 5.6 in amplitude; at 36.4 dB the noise peaks add about 7 counts, 5 % of full scale):

| Tuner gain | Generator top level | At the RTL input (60 dB) | Expected tone |
| --- | --- | --- | --- |
| 20.7 dB | -15 dBm | -75 dBm | about -16 dBFS (32 counts amplitude) |
| 36.4 dB | -27 dBm | -87 dBm | about -15 dBFS |

The 40 dB ladder puts the lowest tone near -55 dBFS, 0.23 counts amplitude, below the 0.5 to 1.7 count noise but with 56 dB of processing gain from the fit (2^22 samples), well detectable, and dithered by the noise so that quantisation does not bend the step. The levels stay within the tinySA `level` range (-76 to -7 dBm): the lowest generator level is -55 dBm at 20.7 dB and -67 dBm at 36.4 dB. Before the full run, record the top step alone and check `clipped_fraction` and the tone near -15 dBFS; if it is more than 6 dB away, edit `topLevelDbm` in `round2.ts` and say so in the report.

## 4. Plan

`pnpm hw:round2 -- --attenuation-db 60 --dry-run` prints it (43 points, 214 s of recording, plus 2 s settle and start-up per point, about 8 minutes).

| Dimension | Values |
| --- | --- |
| Frequencies | 50, 100, 145, 300 MHz (all at or below 350 MHz; 300 MHz is also inside the tinySA HIGH input range for the path calibration). |
| Tuner gains | 20.7 and 36.4 dB (values the tuner reports; the same two gains as round 1). The full ladder runs at both gains at 100 MHz; the other frequencies run the short ladder at 20.7 dB. |
| Full ladder (100 MHz) | 0, -1, -2, -3, -4, -5, -10, -15, -20, -25, -30, -35, -40 dB below the top level: 1 dB steps for the first five, then 5 dB steps. |
| Short ladder (50, 145, 300 MHz) | 0, -5, -10, -20, -40 dB. |
| Durations | 10 s (20.48 M samples) at the top step of each frequency and gain, the long reference for ppm and spurs; 4 s (8.19 M samples) at every other step. The tone fit uses the first 2^22 samples (2.05 s); the spectrum uses everything. |
| Noise controls | Output off, 10 s, at each gain: kind `noise`, run through the round-1 harness; its gain-sweep check applies. |
| Settle | 2 s between `output on` and the recording (the tinySA PLL and the level are steady in well under a second; the margin is cheap). |

Naming: `tone-f<MHz>-g<gain>-l<step>` (for example `tone-f100-g20p7-l005` is 100 MHz, 20.7 dB, 5 dB below the top). The runner writes a SigMF pair per point with kind `tone`, the commanded tone frequency (`rftk:tone_hz`), commanded level (`rftk:generator_level_dbm`), attenuation in line (`rftk:attenuation_db`) and the tuner gain.

Run order: the runner records in plan order (all gain 20.7 points, then gain 36.4 at 100 MHz, then the noise controls). Drift between points is part of what the ppm check allows for (`TOLERANCES.md` 9.5).

## 5. Acceptance criteria

All through `pnpm hw:tone -- --meta <each tone .sigmf-meta> --out <dir>`; exit 0 only when all pass. Tolerances: `TOLERANCES.md` section 9; the harness prints each next to the difference it bounds.

| Test | Pass when | Group |
| --- | --- | --- |
| Backend agreement | Frequency, tone power, spectral quantities of `wasm`, `wasm-simd` and `native` agree with `ts` within the numeric and CRLB tolerances. | backend-vs-ts |
| NumPy reference | Independent periodogram-maximum frequency and amplitude, same-estimator spectral values, exact-periodogram image agree with production. | reference-independent, reference-matched |
| Level sweep (100 MHz at each gain: 13 levels; other frequencies at 20.7 dB: 5 levels) | Every measured step against the top level equals the commanded step within K sqrt(sd_i^2 + sd_0^2) + 0.3 dB + 0.03 dB per dB of step. The allowance is an assumption about the generator. Steps that fail are listed with their position: failures at the top suggest receiver compression, at the bottom quantisation or noise, in the middle the generator. | consistency (group check `level-sweep`) |
| Frequency (ppm) consistency | Every recording's ppm is within K sd + 10 Hz / f + 0.3 ppm of the median over all four frequencies and all levels. Needs two or more frequencies. | consistency (group check `ppm-consistency`) |
| Image rejection | At least 30 dB (assumption) at every recording whose image is resolvable; the shortfall must exceed K sd of the line to fail. At the bottom of the ladder the image is below the noise: the estimate only bounds and the tolerance reflects it. | consistency |
| Spurs | SFDR at least 35 dB (assumption) where the tone is strong enough to show it (not applicable otherwise, with the reason printed). The spur frequency is reported: a spur at a multiple of the sample rate or at a reference harmonic is the dongle, not the generator. | consistency |
| Headroom | Clipped fraction at most 1e-4 at every point. | consistency |
| Noise floor, gain | The round-1 noise checks and gain sweep on the two controls. | round 1 |
| SNR | Reported (`snr_db`), not graded; it is the reference for judging the ladder bottom. | reported |

Report the 30 dB and 35 dB criteria and the generator allowances as assumptions in the write-up, together with the measured values, so that round 3 can replace them.

## 6. Reading the result

* A failing level step that is also visible at the same commanded step in the other frequencies and gain is the receiver or the DSP; a failing step at one frequency only is the generator or the path (flatness of the attenuators).
* A ppm outlier at one frequency with all levels agreeing is a frequency-dependent effect (PLL step size of the tuner or generator); an outlier at one level only is a low SNR point (the estimator sd grows) or a drifting clock.
* The generator allowances can only be tightened after this round: record the spread of the measured step errors and of the ppm values, and replace the assumption by a bound from the data.

## 7. One-time path calibration (before the plan)

Goal: the actual total attenuation of the two attenuators and cables, so that `--attenuation-db` is a measured number. A tinySA cannot be both generator and an independent reference: its output level and its input level are each uncalibrated. What it does give is the difference between two paths, in which the tinySA's own input error cancels.

1. Fit the tinySA with its own spectrum analyser, in `mode low input` on the LOW port and `mode high input` on the HIGH port. The basic SEESII model has two ports: use LOW as the generator and HIGH as the analyser input. HIGH covers about 240 to 960 MHz, so calibrate at 300 MHz.
2. Set the generator to 300 MHz at -7 dBm and connect LOW directly to HIGH through a short cable (a single 30 dB attenuator if the direct level exceeds the input's safe maximum; read the input's limit from the device documentation first). Note the level the analyser reports, with a narrow RBW (3 kHz), averaging on: L_ref.
3. Insert the first attenuator and note L_1, then both: L_2. The attenuation of the first is L_ref - L_1, of the second L_1 - L_2, and the total L_ref - L_2. The analyser's input error cancels in these differences as long as its response is linear over the range; keep L_2 above the analyser's noise floor (-7 dBm minus 60 dB is -67 dBm, which is above the tinySA floor at 3 kHz RBW) and say so.
4. Repeat at one more frequency in the HIGH range (for example 500 MHz) to see how the attenuators vary with frequency; below 240 MHz the same measurement is not possible with this unit, so the ladder at 50, 100 and 145 MHz relies on the attenuators being flat to 300 MHz (SMA attenuators of this kind are specified to a few tenths of a dB over DC to 3 GHz; record the nominal value).
5. Use the total for `--attenuation-db`; it changes the plan's input levels, never the level-step check (relative).

If the unit cannot do step 1 (no usable HIGH input), use the nominal 60 dB and say so.

## 8. tinySA serial commands (source; historical, no code sends these any more)

From the tinySA wiki, page "USB interface", https://tinysa.org/wiki/pmwiki.php?n=Main.USBInterface (read 2026-12-16):

| Command | Documented usage |
| --- | --- |
| `mode low\|high input\|output` | Sets the mode; `mode low output` is the LOW-port generator. |
| `freq {frequency}` | Zero span at the frequency (same as `sweep cw`); integer Hz with optional k, M, G suffix. Before V1.4311 it only paused the sweep. |
| `level -76..13` | dBm, "not all values in the range are available". |
| `output on\|off` | Output switch. |
| `version` | Prints the version text. |

The page does not document the line terminator, echo or prompt. The runner assumes the firmware's shell behaviour (CR-terminated lines, echo, `ch> ` prompt after every reply) and reads until the prompt. The link is an interface (`tinysa.ts: SerialLink`); the stand-in adapter (`tinysa-port.ts`) reads and writes the device node as a file. The `serialport` package is not in the lockfile and is not added: installing it, to get baud and flow-control settings and robust Windows COM handling, is pending the owner's OK. Not run against hardware yet: the first live run starts with `--only 'tone-f100-g20p7-l000'`.

## 9. Commands

```
pnpm hw:round2 -- --attenuation-db 60                                # print the plan and the safety verdict per point, no device touched
pnpm hw:tone -- --meta <dir>/tone-f100-g20p7-l000.sigmf-meta --meta ... --out <dir>/report
pnpm hw:validate -- --meta <dir>/noise-g20p7.sigmf-meta --meta <dir>/noise-g36p4.sigmf-meta --out <dir>/report-noise
pnpm hw:tone-selftest                                                 # synthetic tone self-test (RFTK_PY required)
```

The old options `--port`, `--rtl-sdr`, `--out`, `--settle-ms` and the environment variable `RTL_SDR_BIN` were removed with the live runner; the first four are refused with a message. Recording and generator control are manual steps outside this repository.

## 10. Clock error cross-check against broadcast references (receive only)

Independent of the tinySA: the dongle's sample-clock error (ppm) read from transmissions whose frequency is held tightly. Use it to cross-check the tinySA tone measurement. Sign convention: positive means the dongle clock is fast (tones read low).

1. Find ATSC pilots. A pilot sits 309.441 kHz above the lower channel edge (channel 2 starts at 54 MHz, channel 7 at 174 MHz, channel 14 at 470 MHz, 6 MHz spacing). Scan the broadcast bands with `rtl_power -f 54M:216M:5k -g 29.7 -i 30 -1 vhf.csv` and `rtl_power -f 470M:608M:5k -g 29.7 -i 30 -1 uhf.csv`, then list bins that stand 8 dB or more above both neighbours 50 kHz away at the pilot offset. The scan bins are about 2.7 kHz wide, so it only finds candidates; it does not measure ppm.
2. Capture each candidate for 4 s with the centre 100 kHz below the pilot, so the pilot is at +100 kHz and well away from the DC spike: `rtl_sdr -f <edge + 209441> -s 2048000 -g 29.7 -n 8192000 <name>.cu8`.
3. Capture FM stations the same way (centre 250 kHz below the station, gain 20.7 or 29.7) with a SigMF meta carrying `rftk:kind` `fm`, `rftk:channel_hz` the station frequency, `core:frequency` the capture centre and `core:sample_rate` 2048000.
4. Run `pnpm hw:clockmap -- --atsc <name>.cu8:<centreHz>:<lowerEdgeHz> ... --fm <meta> ... --out <dir>`. It prints a per-reference table and `clockmap.json`: ppm per ATSC pilot, a least-squares fit of the deviation (Hz) against frequency (slope = ppm, intercept = a fixed offset), and per-station FM carrier ppm and pilot ppm.
5. Reading it. The slope is the clock error if the references are accurate, because a sample-clock error scales with frequency while a transmitter offset does not. Compare it with the tinySA result at the same dongle: both should agree within the combined uncertainty. Treat a reference as precise only if its rule is tight: the FM carrier rule is 2 kHz (about 19 ppm at 107.9 MHz) and the FM pilot rule is 2 Hz (105 ppm), so single FM stations are weak references and only their agreement across stations counts; ATSC pilots are not precise by rule (see "ATSC pilot tolerance: what the primary text says" below): no current FCC rule sets a DTV pilot tolerance, so the spread across several transmitters is the only uncertainty basis, and an observed offset much smaller than the loosest applicable limit is an observation, not a guarantee.

**ATSC pilot tolerance: what the primary text says.** Checked 2026-12-16 against eCFR (ecfr.gov, 47 CFR Part 73, version of 2024-01-01 and 2019-01-01) and the FCC order that changed the rule.

* Pilot position: ATSC A/53 Part 2 puts the pilot 309.440559 kHz above the lower channel edge (this figure is from secondary sources and the nominal value used by the code; the A/53 Part 2 PDF at atsc.org returned 403 and was not read, so its clause number and any tolerance it states are unverified). 47 CFR 73.682(d) incorporates A/53 (Parts 1 to 4 and 6: 2007, Part 5: 2010) by reference.
* 47 CFR 73.622(g)(1) (2019 text): a DTV station on a channel marked "c" in 73.622(b) had to hold its pilot 5.082138 MHz above the visual carrier of an analog station on the lower adjacent channel within 88 km, "within a tolerance of ±3 Hz". That is the only precise-offset rule and it applied to those stations only. It was removed by FCC 21-111 (adopted 2021-10-22, Order, GN Docket 12-268, amendment 10 "Remove § 73.622(b), (f)(1), (g), and (i)"); in the 2024 eCFR text (g)(1) is "[Reserved]". Paragraph (g)(2) (precise carrier maintenance, locking to a common reference when a lower-adjacent LPTV or translator within 32 km asks) is also gone.
* 47 CFR 73.1545(c)(1): "The departure of the visual carrier frequency of a TV station may not exceed ±1000 Hz from the assigned visual carrier frequency." (c)(2): aural carrier ±1000 Hz from the visual carrier plus exactly 4.5 MHz. The text speaks of a visual carrier (an analog notion) and does not mention the DTV pilot, so whether it binds a DTV pilot is not stated. If read as applying, ±1 kHz is 18.5 ppm at 54 MHz, 5.7 ppm at 174 MHz, 2.1 ppm at 470 MHz and 1.6 ppm at 608 MHz.
* 47 CFR 73.1545(b)(1) (FM, more than 10 W): ±2000 Hz from the assigned frequency, 18.5 ppm at 107.9 MHz, as in the paragraph above.

Conclusion: the claim that ATSC pilots are precise references does not hold from the rules. The tightest rule ever written (±3 Hz) applied only to offset-pilot stations and is repealed; the general rule is, at most, ±1 kHz. Measured pilot offsets (night report) are tighter, but that is an observation of the transmitters measured. Use the spread across transmitters as the uncertainty and never as a calibration standard on its own.

## 11. Overnight drift loop

Short repeated recordings on a fixed schedule show how the noise PSD, FM channel power, pilot and the DC spike move over hours. The RTL-SDR has no temperature readout, so wall time is the axis.

- Run it with the committed runner (no shell script): `pnpm hw:drift-loop -- --rtl-sdr <path to rtl_sdr> --until HH:MM --interval <minutes> --out <dir>`. The rtl_sdr path can also come from the `RTL_SDR` environment variable. Other options: `--max-open-failures` (default 3), `--fm-centre` (107650000), `--fm-channel` (107900000), `--quiet-centre` (195000000), `--gain` (20.7), `--capture-timeout` (seconds, default 60).
- Each cycle (slots at start + k x interval; the loop sleeps to the next slot and exits when the next slot is at or after the end time): read the Windows driver service of the dongle (read-only `Get-PnpDeviceProperty DEVPKEY_Device_Service` for VID_0BDA PID 2832/2838; skipped on other OSes) and stop if it is not WinUSB; capture 2 s of FM and 2 s at the quiet frequency, each under a timeout; analyse with `drift.ts` and append to `records.jsonl`; delete the raw files. Progress goes to `loop.log`.
- Stops with a `FAILED` marker file (reason inside) after N consecutive failed captures or a wrong driver; never keeps retrying. A normal end writes `DONE` last. The two markers are removed at start. Exit code 0 for done, 1 for failed.
- Unattended run, 2026-12-16 night: 10-minute interval until 07:00. Windows Update driver exclusion is enabled by policy on the test machine, so the driver should not be replaced again (last run it was replaced by RTL2832UUSB and every capture failed with `usb_open error -12`); the driver check stays in as the guard. Command: `pnpm hw:drift-loop -- --rtl-sdr <path to rtl_sdr> --until 07:00 --interval 10 --out <dir>`.
- Manual single cycle, if you want one: `rtl_sdr -f <FM centre> -s 2048000 -g 20.7 -n 4096000 fm.cu8` and the same at a quiet frequency, then `pnpm hw:drift -- analyse --fm fm.cu8 --quiet quiet.cu8 --fm-centre <Hz> --fm-channel <station Hz> --quiet-centre <Hz> --gain 20.7 --append records.jsonl`.
- Summary: `pnpm hw:drift -- summary records.jsonl --out summary.md` gives mean, sd, range, linear trend per hour (with its standard error) and first-third against last-third means for every field, and the predicted one-recording sd for the noise PSD to compare with the observed sd.

## 12. Generator behaviour observed on a real unit (historical)

On firmware tinySA_v1.4-175 the `freq` command was accepted but did not retune the generator. The output stayed at the previous sweep centre until `sweep center`, `sweep span 0` and `resume` were sent, and output only ran while the sweep was resumed. The retired runner sent only `freq`, so on this firmware it would have recorded tones labelled with a frequency the generator was not producing (suspected from the code and this observation; the runner was never run against hardware).

Rules for any future generator path:

* Read the instrument's state back (mode, frequency, level, output) and compare it with the request. A prompt or an echoed command is not confirmation.
* Do not treat the software's idea of the output state as the device's state; the unit may start with the output on and with settings left from an earlier session.
* Select the generator mode only after the output is confirmed off, and gate on the reported firmware version.
* The attenuation is declared by a person. `checkSafety` validates a declared plan only; it is not evidence of wiring.
