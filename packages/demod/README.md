# @rftk/demod

**Tier: Experimental. Verification status: not verified.**

Streaming, receive-only demodulators. A `ChannelReceiver` takes a complex baseband stream (interleaved I,Q float32),
tunes a channel with a fine mixer, filters and decimates it, demodulates it, and returns mono audio. Modes: WFM, NFM,
AM, USB, LSB, CW. No runtime dependencies.

What Experimental means here:

- The API and the numerical behaviour may change without notice. Nothing outside this repository should depend on it.
- No entry in rftk's Verified matrix refers to this package. The tolerances in `TOLERANCES.md` are test tolerances
  against an independent reference, not accuracy claims.
- It has no coverage gate and no review by an independent party. Results must not be treated as authoritative.

The package is private and is not part of the published `rftk` build.

## Use

```ts
import { ChannelReceiver } from '@rftk/demod';

const rx = new ChannelReceiver({ inputRateHz: 500000, audioRateHz: 50000, mode: 'wfm', offsetHz: 100000 });
const audio = rx.process(iq); // Float32Array, may be a view reused by the next call
rx.setOffsetHz(110000); // phase continuous
rx.setMode('nfm'); // next process() call; filters restart, the mixer phase is kept
```

`inputRateHz / audioRateHz` must be an integer (RangeError otherwise). `latencyS` is the sum of the FIR group delays
(the 300 Hz NFM high-pass is not counted). `channelPowerDbfs` is the mean power of the filtered channel over the last
call.

## Signal path

Fine mixer (phase accumulator, renormalised on a sample counter) -> optional coarse decimating FIR (Kaiser, 60 dB) to the
largest rate that keeps the discriminator or channel filter well sampled (WFM: at least 200 kHz, so 250 kHz from
500 kHz) -> channel FIR (Kaiser, 70 dB, -6 dB at bandwidthHz / 2; one-sided complex band-pass for USB and LSB) ->
demodulator -> audio FIR with decimation to audioRateHz.

| Mode | Demodulator | Audio |
| --- | --- | --- |
| wfm | quadrature discriminator, 75 kHz deviation = 1.0 | 75 us de-emphasis (bilinear, matched at 3 kHz), low-pass 15 kHz pass / 19 kHz stop (rejects the pilot), mono |
| nfm | discriminator, 5 kHz deviation = 1.0 | low-pass 3 kHz, 2nd-order Butterworth high-pass 300 Hz |
| am | envelope, divided by a slow running carrier level, minus 1 (100 percent = +-1) | low-pass bandwidthHz / 2, DC blocker |
| usb, lsb | one-sided complex filter from 300 Hz to 300 Hz + bandwidthHz, real part | slow peak AGC (output peak 0.5) |
| cw | complex low-pass +-bandwidthHz / 2 around the carrier, shifted to cwPitchHz, real part | slow peak AGC |

Known behaviour: the default 12.5 kHz NFM channel distorts a full 5 kHz deviation tone (SINAD about 32 dB noise
free); use a wider bandwidthHz (16 kHz gives 42.5 dB at 30 dB SNR). A mode or bandwidth change rebuilds the filters
and restarts their state; the AGC state restarts too. CW tone phase depends on the filter delay.

## Verification

- `reference/make_fixtures.py` (numpy, scipy only) builds seeded signals and the expected audio with independent
  algorithms: FM by unwrapped phase difference, SSB and CW by FFT-domain sideband selection, filters from
  `scipy.signal`, de-emphasis and the NFM high-pass as analog complex responses. It writes `test/vectors/cases.json`
  (about 110 kB: signal specifications, reference tone amplitudes, SINAD and 600-sample excerpts). Run it with
  `.venv-hw/Scripts/python.exe -I packages/demod/reference/make_fixtures.py`.
- `test/gen.ts` regenerates the same signals from the specification (mulberry32 plus Box-Muller).
- Every mode has positive and negative fixtures; `TOLERANCES.md` lists each tolerance, the measured value and why.

Run: `pnpm exec vitest run --root packages/demod` (also in `pnpm test:dsp`). Set `DEMOD_REPORT=1` and
`--disable-console-intercept` to print the measured figures.

## Measured figures (development machine, this commit)

- WFM at 500 kHz input / 50 kHz audio: 3.8 percent of one core (10 s of signal, 20 ms blocks, Node, single run).
- `latencyS` at 500000 / 50000: wfm 0.54 ms, nfm 3.79 ms, am 1.85 ms, usb and lsb 2.76 ms, cw 4.38 ms.
- SINAD: WFM 1 kHz 78.6 dB, NFM (16 kHz channel, 30 dB SNR) 42.5 dB.
- USB and LSB opposite-sideband rejection 71.1 dB worst case over 500 Hz to 100 kHz from the carrier.
