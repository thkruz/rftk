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

## Stereo decoder (`StereoDecoder`, `src/stereo.ts`) (Experimental)

Decodes broadcast FM stereo from the composite baseband. It is not wired into `ChannelReceiver`.

```ts
const dec = new StereoDecoder({ inputRateHz: 250000, audioRateHz: 50000 }); // 75 us de-emphasis default
const nOut = dec.process(composite, n, outL, outR); // outL / outR hold dec.maxOutputSamples(n) values
dec.pilotDetected; dec.pilotLevel; dec.lockQuality;
```

- Input: the FM discriminator output, scaled so +-75 kHz deviation is +-1 (the receiver's `FmDiscriminator`), taken
  BEFORE de-emphasis (the 38 kHz band must not be de-emphasised). Rate: integer, at least 114 kHz (`STEREO_MIN_INPUT_RATE_HZ`,
  six times the pilot; the L - R product after mixing reaches 91 kHz and must not alias), and a multiple of `audioRateHz`.
- Pilot: a band-pass biquad at 19 kHz (Q 25) then a second-order PLL (loop 50 Hz, damping 0.707) whose error is normalised by
  the measured pilot amplitude. A PLL was chosen over band-pass plus squaring because it gives a continuous clean phase,
  rides through short fades, tracks a small frequency offset and yields the lock quality; squaring doubles the noise and
  still needs a divider. 38 kHz is `2 x` the PLL phase. Lock takes about 20 to 50 ms.
- Detection: pilot amplitude (composite units, nominal 0.09) at least 0.04 with lock quality (cosine of the phase error)
  at least 0.9 turns it on; below 0.025 or lock quality below 0.5 turns it off (hysteresis 0.025 to 0.04). Without a pilot the
  difference channel is faded to zero over 10 ms, giving mono (L = R, exactly), and the `1 / (1 - p)` restoration gain is
  faded out over the same 10 ms: a mono station has no pilot, so it comes out at unity gain (it was 0.82 dB hot before).
- Signal path: composite and `2 x composite x sin(2 theta_hat)` (blended by the pilot state) each go through the
  receiver's `Deemphasis` at the input rate, then a 15 kHz Kaiser low-pass (15 to 19 kHz, 70 dB, same design as the
  receiver's audio filter) with decimation; `L = (M + S) / (1 - p)`, `R = (M - S) / (1 - p)` while a pilot is detected, nominal `p = 0.09`.
- Streaming: every output is a function of earlier samples in order, so output is bit-identical for any chunking; the
  cumulative output count is `floor(input samples / decim)`.
- Cost (Node, one core): 250 / 50 kS/s 75 ms per second of audio (7.5 percent), 192 / 48 kS/s 55 ms per second (5.5 percent).
- Wiring into `ChannelReceiver` (not done): in `process`, the `FmDiscriminator` output `d` (channel rate, at least
  200 kS/s, before `Deemphasis`) is fed to `StereoDecoder.process` instead of the mono `Deemphasis` and audio FIR. The audio worklet path
  then carries two channels at the same audio rate (for example 2 x 50000 samples per second, interleaved or as two planar
  buffers); the mono output must be unchanged when stereo is off.
- Reference: `reference/stereo_reference.py` writes `test/vectors/stereo-cases.json` (SciPy `bilinear` and `freqz` for the
  pre-warped de-emphasis, four rate and time-constant combinations).

## RDS / RBDS decoder (`src/rds.ts`)

`RdsDecoder({ sampleRateHz })` takes the FM discriminator composite (real samples, **at least 120 kHz**, so the 57 kHz
subcarrier and its 2.4 kHz sidebands are below Nyquist) in any chunk size and reports `state`: `pi`, `programmeService`
(once all four segments arrived), `programmeType`, `trafficProgramme`, `radioText` (contiguous from segment 0, with
`radioTextComplete`), `synced`, `blocksOk`, `blocksBad`, `blockErrorRate`, `groups`, `syncLosses`, `firstGroupTimeS`,
`carrierOffsetHz`. `process()` returns the groups completed in that call; `pushBit()` feeds the block layer directly.
Groups 0A and 2A fill the fields; all other groups are delivered raw. Experimental; not wired into `ChannelReceiver`.

Chain: fixed 57 kHz complex mix, Kaiser FIR low-pass (3 dB at 3.15 kHz, ~60 dB beyond 3.8 kHz, so the lower stereo
sideband edge 4 kHz away is rejected) with integer decimation to about 19 kHz, Catmull-Rom resampling to exactly 16
samples per bit, a **Costas loop** (30 Hz noise bandwidth `B_L = (wn / 2)(zeta + 1 / (4 zeta))`, damping 0.707, so `wn = 2 B_L / (zeta + 1 / (4 zeta))`; an earlier version used `pi B_L / (...)` and ran at about 47 Hz; BPSK, 180 degree ambiguity removed by differential decoding),
bit timing by a 16-phase energy search (the best phase is the argmax of the energy table, changed only when it beats the current one by 5 percent) with a one-sample-per-bit slew limit, half-bit integrate-and-dump (biphase),
differential decode, **block synchronisation by syndrome search** (two blocks 26 bits apart with a legal offset order),
then group assembly (the block that started the synchronising pair is stored, so a clean stream loses no group). **Error detection only, no correction**: a block whose remainder is not the expected offset word
is counted bad, its group is dropped, and its bits are never used (bursts up to 10 bits are always detected; an
arbitrary corruption passes with probability about 2^-10). Sync is dropped after 3 bad blocks in the first 6, or more
than 20 bad blocks of the last 40. **Limits:** a bit slip while synchronised is not noticed until that rule trips (up to 20
bad blocks of the last 40, a few seconds), and the group types decoded into fields are 0A and 2A only (everything else is
delivered raw); there is no error correction. The generator polynomial and offset words were confirmed by hand (see
signal-synth); no real broadcast has been decoded yet. Measured with the corrected loop (30 Hz): pull-in of subcarrier
offsets to at least +-70 Hz with no bad blocks (+-100 Hz with up to 6; +-150 Hz fails), time to first group 0.177 s.
Constants are repeated here, not imported from signal-synth. `reset()` keeps the whole configuration.
Cost: about 17 ms of CPU per second of 192 kHz input (1.7 percent of one core, measured once on the development machine).
Reference: `reference/make_rds_vectors.py` writes `test/vectors/rds-vectors.json` (bit stream with burst-corrupted blocks
and the expected accepted groups, computed by Python long division); the radio front end is tested against the
signal-synth encoder.
