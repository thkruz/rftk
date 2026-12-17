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
| NFM default 12.5 kHz channel, 5 kHz deviation, noise free: SINAD | > 30 dB (measured 31.9) | Informational. Sidebands beyond about 6 kHz are cut by the channel filter, so full 5 kHz deviation in 12.5 kHz distorts. |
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
| Fitted delay vs `latencyS` | < 0.5 audio sample (< 1.1 for WFM and NFM) | 0.15 and 0.55 (WFM, NFM at 500 kHz), 1.00 at 48 kHz | The receiver's discriminator is a backward difference, the reference a forward one: one discriminator-rate sample, which is up to 1 audio sample. The NFM 500 kHz residual (0.45 sample after that offset) has no verified cause. |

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

## Cost and latency

| Check | Value | Why |
| --- | --- | --- |
| WFM at 500 kHz input / 50 kHz audio, 10 s of signal in 20 ms blocks, one core | < 5 percent of real time (measured 3.8 percent on the development machine) | Requirement. The figure depends on the machine; see README. |
| `latencyS`, every mode at 500000 / 50000 | between 0 and 150 ms | The planned antenna-to-speaker budget; receiver filters are a small part of it. |
