# Numerical tolerances

Every tolerance asserted by `test/*.test.ts`, its value, and why. Nothing was loosened to make a test pass. Where a
number below is a floor taken from a measurement, the measurement is quoted. Reference values come from
`reference/make_fixtures.py` (numpy and scipy, algorithms independent of the TypeScript); signals are regenerated in
the test from the seeded generator in `test/gen.ts`, which matches the Python one (mulberry32 plus Box-Muller).

Noise convention: "channel SNR" is carrier power over noise power in the stated noise bandwidth (12.5 kHz for NFM,
200 kHz for WFM, 10 kHz for AM, 2.7 kHz for SSB, 500 Hz for CW), the noise being white across the whole input rate.

## Tone recovery (positive fixtures)

| Check | Value | Why |
| --- | --- | --- |
| WFM 1 kHz, 75 kHz deviation, 40 dB SNR: SINAD | >= 40 dB (measured 78.6, reference 79.1) | Requirement. The margin is large because 40 dB SNR in 200 kHz is worth about 90 dB after FM improvement. |
| WFM 1 kHz amplitude vs reference | within 2 percent (measured 0.00 percent) | Discriminator gain error plus de-emphasis response at 1 kHz; the pre-warped bilinear is exact at 3 kHz and a fraction of a percent off at 1 kHz. |
| WFM 15 kHz, 75 kHz deviation: SINAD | >= 40 dB (measured 100.7) | Under 1 percent distortion: 1 percent amplitude is -40 dB. The deviation-to-tone ratio of 5 puts sidebands out to about 90 kHz, inside the 200 kHz channel. |
| WFM 15 kHz amplitude vs reference | within 3 percent (measured -1.6 percent) | The reference applies the exact analog 75 us response; the receiver's bilinear form is 1.1 percent high in frequency at 15 kHz, which is 1.1 percent in gain at that point, plus the audio low-pass edge. |
| NFM 1 kHz, 5 kHz deviation, 16 kHz channel, 30 dB SNR in 12.5 kHz: SINAD | >= 40 dB (measured 42.5, reference 40.7) | Requirement. The 12.5 kHz default channel cannot carry 5 kHz deviation cleanly (see below), so this fixture sets bandwidthHz 16000 (Carson bandwidth is about 12 kHz plus margin). |
| NFM 48000/48000, 33 dB SNR: SINAD | >= 40 dB (measured 44.0, reference 41.2) | 33 dB rather than 30 because the reference itself reaches only 39.6 dB at 30 dB in this configuration: the requirement is for the 500 kHz configuration, this case checks the no-decimation path. |
| NFM default 12.5 kHz channel, 3 kHz deviation, noise free: SINAD | >= 40 dB (measured 55.0, reference 48.7) | Within-channel signal; only filter and audio-band distortion remain. |
| NFM 2.5 kHz deviation, 12.5 kHz channel, noise free: SINAD | >= 40 dB (measured 64.8, reference 57.8) | Deviation a 12.5 kHz channel carries (Carson bandwidth 2 x (2.5 + 3) = 11 kHz). Amplitude within 2 percent of the reference. |
| NFM 5 kHz deviation, 16 kHz channel, noise free: SINAD | >= 40 dB (measured 50.3, reference 44.1) | Carson bandwidth 16 kHz. Amplitude within 2 percent. |
| NFM 5 kHz deviation, 25 kHz channel, noise free: SINAD | >= 40 dB (measured 83.2, reference 82.4) | Wide channel, only audio filter distortion remains. Amplitude within 2 percent. |
| NFM 5 kHz deviation, 12.5 kHz channel, noise free: SINAD | between 30 and 40 dB (measured 31.9, reference 25.8) | Documented limit: the 12.5 kHz default does not carry 5 kHz deviation at 40 dB. The reference is also below 40 dB, so this is the channel width, not a receiver defect. |
| NFM amplitude vs reference | within 2 percent (measured under 0.1 percent) | Discriminator scaling error, HP biquad gain at 1 kHz (0.996), audio low-pass ripple. |
| AM 100 percent: amplitude | 1.0 within 3 percent (measured 1.005) | Carrier-level AGC running mean over a finite window plus envelope filtering. |
| AM SINAD | >= 40 dB (measured 48.4, reference 50.3) | Requirement-style floor. |
| USB, LSB, CW SINAD | >= 35 dB and within 3 dB of the reference (measured 38.1, 38.6, 41.0 vs 40.1, 39.9, 39.2) | The receiver's channel filter is wider than the reference brick wall (about 3.5 kHz against 2.7 kHz), so it admits about 1 dB more noise; 35 dB leaves room for that and for the seeded noise realisation. |
| SSB and CW amplitude | 0.5 within 10 percent (measured 0.496 to 0.500) | AGC target is 0.5 peak; noise peaks raise the tracked level slightly. |
| CW carrier +100 Hz heard at 800 Hz: SINAD >= 40 dB, 700 Hz component under 2 percent of 800 Hz | measured 63.9 dB | Pitch plus offset arithmetic. |

## Waveform agreement after delay alignment (relative rms error against the reference excerpt)

The receiver's audio is shifted by a fitted fractional delay (Lanczos-8 interpolation, 0.05 sample grid, search
window +-1.5 audio samples around the delay predicted from `latencyS`; CW searches a full pitch period because its
tone phase depends on the filter delay). AGC modes (AM, SSB, CW) are scaled to equal rms first.

| Case | Tolerance | Measured | Why |
| --- | --- | --- | --- |
| WFM 1 kHz, NFM x3, AM, CW +100 Hz | 1 percent | 0.08 to 0.34 percent | Residual filter shape differences and the noise differing through different filters. |
| WFM 15 kHz | 3 percent | 1.61 percent | The gain difference above. |
| USB, LSB, CW 700 Hz | 2 percent | 0.53 to 0.75 percent | Noise at 40 dB in 2.7 kHz passes a slightly different band. |
| Fitted delay vs predicted delay | < 0.1 audio sample for WFM and NFM, < 0.5 for AM and SSB (CW is excluded, its phase depends on the delay) | WFM 0.00, NFM 0.00 (500 kHz and 48 kHz) on the 0.05 sample search grid; AM 0.20, USB and LSB 0.00 | Predicted = `latencyS` x audioRate - (ratio - 1) / ratio + (FM only) 0.5 x audioRate / channelRateHz + 0.5 / ratio. The first term is the FIR group delays; the second the first output using the last input of its group; the third the receiver's discriminator being a backward difference at the channel rate (the value at n is the frequency at n - 1/2); the fourth the reference being a forward difference at the input rate. This replaces the earlier allowance of 1.1 samples and its "unexplained 0.45 sample": at 500 kHz the receiver's half sample is 0.5 and the reference's 0.05, so the lag is 0.55, not 1.0. An absolute stepped-tone probe (FM tone 600 to 2000 Hz at 48000/48000, 500000/50000 and 250000/50000, receiver phase against the known modulation, analytic high-pass phase removed) gave delay = `latencyS` + 0.5 audio sample x audioRate / channelRateHz - (ratio - 1) / ratio to 0.01 sample in all cases. |

## Negative fixtures

| Check | Value | Measured | Why |
| --- | --- | --- | --- |
| USB / LSB opposite-sideband tone (two-tone, equal input amplitude, 700 vs 1300 Hz) | >= 50 dB | 77.5 dB | Requirement. A two-tone test is needed because the AGC would otherwise raise a lone weak tone. |
| USB / LSB channel filter response, -500 Hz to -100 kHz relative to a +1 kHz tone | >= 50 dB | 71.1 dB worst | Requirement for tones 500 Hz or more from the carrier; designed 70 dB, Kaiser formula within 3 dB. |
| CW carrier outside passband (2 kHz, two-tone with the wanted carrier) | >= 50 dB | 85.3 dB | Requirement. |
| WFM adjacent channel 200 kHz away, same power, 2.3 kHz tone against 1 kHz wanted, de-emphasis removed | >= 40 dB | 112.6 dB | Standard two-signal selectivity measurement; FM demodulators are amplitude independent, so a lone interferer cannot measure rejection. |
| NFM adjacent channel 12.5 kHz away, same | >= 40 dB | 56.1 dB | The same measurement. |
| WFM / NFM given AM-only carrier (50 percent, 1 kHz) | tone < 0.001 of full deviation (-60 dB) | 1.7e-6, 2.3e-4 | Requirement for "must not produce the tone"; the NFM figure is set by noise (30 dB SNR). |
| AM given constant-envelope FM (1.5 kHz deviation, 1 kHz tone) | tone < 0.01 of 100 percent modulation (-40 dB) | 1.1e-6 | Residual envelope ripple of the channel filter. |

## Channel bandwidth

| Check | Value | Measured |
| --- | --- | --- |
| Measured -6 dB (amplitude half) bandwidth against bandwidthHz, WFM 150 and 200 kHz, NFM 8, 12.5 and 25 kHz, AM 6 and 10 kHz, CW 250 and 500 Hz | within 10 percent | within 0.03 percent |

The channel filter is designed with its -6 dB point at bandwidthHz / 2 (windowed-sinc property), so agreement is
expected to be tight; 10 percent is the requirement.

## Streaming and state

| Check | Value | Why |
| --- | --- | --- |
| Output for 1, 3, 7, 13, 999, 1000, 4097 sample chunks against one call, all modes | bit-identical (difference exactly 0) | Every stage computes each output from the same inputs in the same order; the mixer renormalises on a sample counter, not a block boundary. |
| `reset()` against a fresh receiver (offset 0) | bit-identical | State returns to zeros; the mixer phase is kept by design and is 1 at offset 0. |
| Phase-continuous `setOffsetHz` (USB, 0.3 amplitude tone retuned by 100 Hz) | maximum sample step < 0.15 (measured 0.0631, the steady-state step of a 0.5-peak 1 kHz tone at 50 kHz is 0.063) | A phase jump would give steps of the order of the amplitude (0.5); 0.15 is 2.4 times the steady-state step. Tail SINAD > 40 dB at the new 900 Hz. |
| sinad helper against synthetic tone plus noise | within 0.3 dB of 36.99 dB, amplitude within 0.5 percent, phase within 0.005 rad | Finite-length estimate with 40 000 samples of seeded noise. |
| Filter design: DC gain 1 to 1e-12, -6 dB point 0.5 within 0.005, stopband < -67 dB for a 70 dB design | | Kaiser's formula predicts attenuation within about 3 dB. |

## Crossfade at a mode or bandwidth change

| Check | Value | Measured | Why |
| --- | --- | --- | --- |
| Largest sample-to-sample step across the change, 11 mode and bandwidth pairs, 1 kHz FM input at 500000 / 50000, change at an input count that is not a multiple of the ratio | < 1.5 x the larger steady-state step of the two modes on the same input | 0.0045 to 0.145 against bounds of 0.0068 to 0.20 | Equal-power mixing of two unrelated waveforms reaches 1.41 x either one; 1.5 leaves a margin. A cold start (no priming) gave steps of 0.015 in WFM, 3.4 x its steady state. |
| Audio sample count across changes, random chunk sizes and a mode change every third call, 500000/50000, 240000/48000, 48000/48000 | cumulative count equals floor(input samples / ratio) after every call | exact | The incoming chain's decimation phases are set from the global input count, so no sample is added or lost. |
| Output after the fade against a receiver that ran the new bandwidth from the start (NFM 12.5 to 16 kHz) | < 1e-4 | 0 | The incoming chain is primed with stored input (single precision, 4 x the chain delay plus 10 ms), so for filters of the supported range its state matches a chain that always ran. AGC state is carried over only for the same AGC type (see below). |
| 2 and 10 changes in consecutive 2 ms blocks (nfm, usb), 500000 / 50000 | cumulative count exact, largest step < 1.5 x the largest steady-state step of the settings involved | step 0.083 and 0.052 against a bound of 0.108 | Changes made during a fade are held and coalesced, so the outgoing chain is never dropped while it carries weight. |
| Level across a bandwidth change in the quiet part after a loud burst (burst 0.3, noise 0.003; usb and cw 10 percent narrower, am 10 to 8 kHz): RMS 50 ms before against 10 to 60 ms after | within 3 dB | usb 0.8, cw 1.1, am 1.1 dB (without the AGC carry-over: usb 50.8, am 12.4 dB) | The AGC state of the old chain is copied. Between different AGC types nothing is carried and the level can step. |
| Minimum 1 ms envelope of a steady 1 kHz tone across an NFM bandwidth change 16 to 8 kHz (27 samples of latency difference) | > -4 dB against the steady level | -2.7 dB | The lower-latency chain is delayed during the fade. Without the alignment the two copies nearly cancel (about -18 dB for a few ms). The -2.7 dB includes the level difference of the two bandwidths. |
| Peak of an equal-power fade between two correlated signals (nfm to wfm of one signal) | up to 1.41 x full scale | by construction | Not limited; a fixed-point sink must allow for the overshoot. |
| `setMode` / `setBandwidthHz` with unchanged values; `latencyS` and `channelRateHz` read while a change is pending | no rebuild, prime or fade; the live chain object is unchanged | exact | Tested through the live chain identity. |
| Irregular chunks including a small block followed by blocks above 6000 samples | bit-identical | exact | Regression test for filter state lost when an internal buffer grew. |

## Cost and latency

| Check | Value | Why |
| --- | --- | --- |
| WFM at 500 kHz input / 50 kHz audio, 20 ms blocks, one core | < 5 percent of real time, asserted on the mean of the fastest quarter of 500 blocks (measured 2.6 percent; the mean over all blocks was 3.8 percent on the development machine) | Requirement. The figure depends on the machine; see README. |
| `latencyS`, every mode at 500000 / 50000 | between 0 and 150 ms | The planned antenna-to-speaker budget; receiver filters are a small part of it. |

## stereo.test.ts (`StereoDecoder`)

| Check | Value | Why |
| --- | --- | --- |
| Separation at 1 kHz, 0.5 amplitude, one channel at a time, 192/48, 250/50, 114/38, 500/50 kS/s (formula composite, no de-emphasis) | >= 40 dB, level within 0.1 dB | Requirement. Measured 54 to 77 dB, level 0.499 to 0.501 (the small left-right difference is the PLL's residual phase error). |
| Flat response, 100 Hz to 15 kHz, no de-emphasis | within 0.1 dB at 192/48; 0.3 dB at 114/38 | Filter passband ripple plus the 15 kHz edge. |
| Pilot level and detection with a 0.09 pilot | level within 0.005, lock quality > 0.99, detected | Level estimator. |
| No pilot | not detected, level < 0.005, L and R identical sample for sample | Mono fallback. |
| True mono composite (no pilot, 1 kHz at 0.3) | amplitude 0.3 within 0.0005; a pilotless composite scaled by 0.91 comes out at 0.91 x 0.3 | The `1 / (1 - p)` gain applies only with a detected pilot (it was 0.82 dB hot before). |
| Pilot fading in over 0.1 s on a 100 Hz tone | largest output step < 0.0045 (tone's own maximum 0.0039); final amplitude 0.3 within 0.005 | The gain follows the 10 ms blend, no click. |
| 0.03 pilot (between 0.025 and 0.04) | stays detected if already detected; not detected from a fresh decoder; 0.01 drops it; 0.09 regains it | Hysteresis. |
| Pilot removed mid-stream | L = R exactly 150 ms later | The difference channel fades in 10 ms. |
| Chunking 1, 3, 7+13, 999, 1000+4097, 8192+8193+5, 20000 | output bit-identical to one call; count `floor(n / 5)`; cumulative count exact after every call | Requirement. |
| Tone amplitude against the SciPy pre-warped de-emphasis response, 4 cases (192/48 75 us, 250/50 75 us, 240/48 50 us, 228/38 none) | within 0.5 percent (measured 0.19 percent at most), phase within 0.02 rad (measured 3e-4), other channel < -40 dB | 0.16 to 0.19 percent is the stereo gain being `1 / 0.91` exactly against a residual PLL phase error; the phase comparison uses the filter's known linear-phase delay. |
| Cost, 2 s of composite | < 0.25 s per second | Measured 75 ms (250/50) and 55 ms (192/48) per second of audio. |

## rds.test.ts (`RdsDecoder`)

| Check | Value | Why |
| --- | --- | --- |
| Clean encoder to decoder, 6 s at 192 kHz | zero bad blocks; PI, name, PTY, radio text exact | Requirement. |
| Time to first valid group | < 1.0 s | Measured 0.177 s (Costas pull-in plus two blocks plus a group), unchanged after the loop bandwidth fix. |
| `reset()` after a decode with `loopBandwidthHz: 8` | same state as a fresh decoder with that configuration; callback still called | Configuration is kept. |
| Clean stream group stream | first group words[0] = PI and bitIndex < 120, then every group exactly 104 bits after the last | The block that started the sync pair is stored: no group is lost. |
| Chunk sizes 1, 7, 333, 4097 vs one call | groups and state exactly equal | All state advances per sample. Chunk 1 uses the first 40000 samples. |
| Subcarrier SNR 12 dB (noise power in 4.75 kHz band) | block error rate < 0.01 | Measured 0 over 20 s. Measured elsewhere with the corrected 30 Hz loop (argmax timing): 3 dB 0.000, 1 dB 0.024, 0 dB 0.060, -2 dB 0.325, -4 dB 46 sync losses. Before the fixes (loop actually 47 Hz): 3 dB 0.001, 1 dB 0.018, 0 dB 0.066, -2 dB 0.32, -4 dB 45 losses. |
| SNR 0 dB, 12 s | rate < 0.15, name assembled | Measured 0.060 over 20 s (0.066 before the loop fix). |
| SNR -2 dB, 15 s | every delivered group equals a transmitted group | Error detection; at -4 dB sync is lost 45 times in 20 s. |
| Subcarrier offset -6, -3, 2, 5 Hz (bit clock follows) | name assembled, at most 2 bad blocks, loop estimate within 1.5 Hz | Measured offsets exact to 0.01 Hz. Pull-in measured separately: +-70 Hz clean, +-100 Hz with up to 6 bad blocks, +-150 Hz fails. |
| 19 kHz pilot + 1 kHz audio + 38 kHz DSB tone in the composite | error rate < 0.05 | Front-end filter rejection. |
| Bit-level vectors vs Python | each accepted group equals an expected one (index and words); count exactly equal to expected | Measured: exactly the expected number (the first group is no longer lost at sync). False groups are never allowed. |
| Cost, 6 s of composite | < 50 percent of real time | Measured 1.7 percent per second of audio on one core; generous for loaded machines. |
