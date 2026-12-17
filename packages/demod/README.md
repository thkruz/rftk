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
rx.setMode('nfm'); // next process() call; 10 ms crossfade to a new chain, the mixer phase is kept
```

`inputRateHz / audioRateHz` must be an integer (RangeError otherwise). `latencyS` is the sum of the FIR group delays
(the 300 Hz NFM high-pass and the FM discriminator's half sample, 0.5 / `channelRateHz`, are not counted). `channelPowerDbfs` is the mean power of the filtered channel over the last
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

## Choosing the NFM width

A narrow-FM channel carries only the deviation that fits inside it. Noise-free SINAD of a 1 kHz tone, receiver against
the independent Python reference (`reference/make_fixtures.py`):

| Deviation | bandwidthHz | Receiver SINAD | Reference SINAD | 40 dB SINAD |
| --- | --- | --- | --- | --- |
| 2.5 kHz | 12500 (default) | 64.8 dB | 57.8 dB | yes |
| 5 kHz | 12500 (default) | 31.9 dB | 25.8 dB | no |
| 5 kHz | 16000 | 50.3 dB | 44.1 dB | yes |
| 5 kHz | 25000 | 83.2 dB | 82.4 dB | yes |

The default 12.5 kHz channel carries 2.5 kHz deviation (the usual 12.5 kHz channel plan); 5 kHz deviation, which maps
to full scale (1.0), needs at least about 16 kHz. This is a property of the channel width, not a defect: the reference
also falls below 40 dB at 5 kHz in 12.5 kHz. `DEFAULT_BANDWIDTH_HZ.nfm` stays 12500.

## Mode and bandwidth changes

`setMode` and `setBandwidthHz` take effect at the next `process()` call; a call with the settings already in use does
nothing, and the `latencyS` and `channelRateHz` getters build nothing live (they report the pending settings). The new chain is
built, aligned to the global input count (same decimation phases, so the audio sample count and timing are exactly those of
an unchanged receiver) and primed with the last input samples held in a ring (4 x the chain delay plus 10 ms, read in
chunks of 4096 input samples). The ring keeps 50 ms of the mixer output in single precision (8 bytes per input sample, 25 MB at
61.44 MS/s). That covers wfm, usb, lsb, nfm of 1.5 kHz and above, am of 2 kHz and above and cw of 250 Hz and above; narrower
settings are primed with the 50 ms that exist, so the new chain starts with a short filter transient inside the fade (nfm
at 500 Hz wants 92 ms, cw at 50 Hz 183 ms).

The old chain keeps running for `MODE_CROSSFADE_S` = 10 ms and the two outputs are mixed. While a fade runs, further
changes are held (at most 10 ms) and coalesced into the latest, so the outgoing chain is never dropped while it still
carries weight. Sample count and timing are exact; the audio content shifts by the latency difference of the two chains
(for a bandwidth change, up to a few tens of audio samples, for example 27 samples between nfm at 16 and 8 kHz).

- Mode change: equal-power law (sin and cos), because the audio is unrelated. If the two modes carry related audio (nfm to wfm
  of the same signal) the sum peaks at 1.41 times full scale at the middle of the fade: a fixed-point sink must allow for an
  overshoot above full scale. There is no cheap correct alternative: the correlation of the two outputs is not known.
- Bandwidth change: the lower-latency chain is delayed during the fade so that both carry the same audio at the same time,
  then the linear law is used. Equal power does not help here: two copies of a tone that are 180 degrees apart cancel with
  any positive weights, the delay difference of 27 samples is near that for a 1 kHz tone. The delay is ramped to zero (or from
  zero) in the half of the fade where the delayed chain has the small weight, which makes the pitch move by a few percent
  for about 5 ms but leaves no jump in the waveform.
- AGC: when the old and new chains have the same AGC (usb, lsb and cw: peak AGC; am: carrier AGC), the new chain takes the
  old chain's level (and, for am, the sample count) after priming, because the AGCs decay over 0.5 s and the priming history
  is shorter. A change between types (for example nfm to usb, usb to am) has no old state to carry: the new AGC
  starts from the 20 to 50 ms of priming history, so its first gain can differ from a chain that always ran, and the
  level can step during the fade. The tests show a quiet-part bandwidth change after a loud burst within 3 dB (usb 0.8 dB, cw 1.1 dB, am 1.1 dB).

`reset()` and construction do not fade. CW tone phase depends on the filter delay.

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
