# @rftk/signal-synth

**Tier: Experimental. Verification status: not verified.**

Renders a simulated FM broadcast signal as complex baseband samples (interleaved I, Q float32) that a simulator adds
into a receiver's sample stream, next to or instead of hardware samples. It is signal synthesis for simulation only.
**It is not a transmit path:** nothing here talks to a radio, a sink or a device, and no such path may be added. The
package writes numbers into a buffer the caller owns. No runtime dependencies.

Experimental means the API and numbers may change without notice, no entry in rftk's Verified matrix refers to it, and
the tolerances in `TOLERANCES.md` are test tolerances against an independent reference, not accuracy claims. The package
is private and not part of the published `rftk` build.

## Signal definition (the truth)

With `beta = deviationHz / toneHz`:

    phase(n)  = 2 pi offsetHz n / fs + beta sin(2 pi toneHz n / fs)
    sample(n) = amplitude exp(j phase(n))        I = real, Q = imag

`fmTonePhase(cfg, n)` returns that phase for absolute sample `n`, modulo 2 pi.

## Use

```ts
import { FmToneSource } from '@rftk/signal-synth';

const station = new FmToneSource({ sampleRateHz: 8e6, offsetHz: 500000, deviationHz: 75000, toneHz: 1000, amplitude: 0.5 });
station.addTo(iqBlock, firstSampleIndex); // adds; several sources and a hardware block can share iqBlock
station.setOffsetHz(-1234567); // integer Hz, applies at the next addTo
```

## Determinism

The output for sample `n` depends only on the configuration and `n`. It does not depend on how the stream is cut into
`addTo` calls or on earlier calls. Carrier and tone phases are reduced with exact BigInt modular arithmetic
(`n * offsetHz mod fs`, `n * toneHz mod fs`), so there is no precision loss at large `n` (tested at `n = 1e12 + 12345`).
Invalid parameters (non-integer or non-finite rate, offset or tone, negative deviation, `|offset| >= fs / 2`) throw
`RangeError`.

## Step-grid approximation and its bound

For speed, the exact phase is evaluated only at absolute sample indices that are multiples of 16. Inside a step the
phasor is advanced by a constant per-sample rotation (the chord of the phase between the two grid points), restarting
from the exact value at every grid point. So samples on the grid are exact and samples inside a step carry a bounded
phase error. A call that starts inside a step renders the same values as if the step had been rendered from its grid
point.

Maximum phase error inside a step (chord against a curve of curvature `phi''`, step length 16):

    (1/8) (2 pi deviationHz) (2 pi toneHz) (16 / fs)^2   radians

| fs | deviation | tone | bound | worst measured |
| --- | --- | --- | --- | --- |
| 8 MHz | 75 kHz | 1 kHz | 1.48e-3 rad | 1.480e-3 |
| 8 MHz | 22.5 kHz | 1 kHz | 4.44e-4 rad | 4.442e-4 |
| 2 MHz | 22.5 kHz | 15 kHz | 1.07e-1 rad | 1.051e-1 |

The bound grows with the product of deviation and tone and with `1 / fs^2`; the last row is large (0.1 rad, spectral
lines off by several percent). It is a property of the 16-sample grid, so choose a source configuration whose bound is
small for the stream rate in use. The magnitude of the phasor is not affected (constant envelope within 1e-6).

Performance (Node, 200 warmed-up blocks of 131072 samples, 8 MHz, 75 kHz, 1 kHz): mean 0.57 ms, worst 0.96 ms; there
is no allocation inside `addTo`.

## Reference and tests

`reference/make_fixtures.py` (NumPy and SciPy) computes samples directly from the definition with exact integer phase
reduction and no step grid, and writes `test/vectors/cases.json` together with Bessel-function line amplitudes
(`scipy.special.jv`). Run it with `python -I reference/make_fixtures.py` from this folder. Tests: `pnpm exec vitest run
--root packages/signal-synth` from the rftk root. A round trip through `@rftk/demod` is in the tests only; the package
source does not depend on it.

## FmAudioSource: audio-modulated FM

Same status (Experimental, not verified) and the same rule: signal synthesis for simulation only, **no transmit path
of any kind, and none may be added**. The class writes numbers into a buffer the caller owns.

```ts
import { FmAudioSource } from '@rftk/signal-synth';

const station = new FmAudioSource({ sampleRateHz: 8e6, offsetHz: 500000, deviationHz: 75000, amplitude: 0.5, audioRateHz: 48000 });
station.setAudio(samples /* mono Float32Array in [-1, 1] at 48 kHz */, 1000n, true); // audio sample 0 plays at IQ sample 1000, looped
station.addTo(iqBlock, firstSampleIndex); // adds into interleaved I, Q float32, same contract as FmToneSource
```

Config: `sampleRateHz` and `audioRateHz` positive integers (`audioRateHz <= sampleRateHz`), `offsetHz` integer,
`deviationHz` the peak deviation at audio full scale (+-1), `preemphasisS` default 75e-6 (0 disables). Before audio
sample 0 (looping or not) and, when `loop` is false, after the clip, the carrier is unmodulated: the audio adds nothing to
the phase there. The phase is continuous at the start because the phase table begins at 0. `setAudio` throws a
`RangeError` on a NaN or infinite sample and keeps the previous audio. `setOffsetHz` changes the carrier at the next
`addTo`; the carrier phase is `2 pi offsetHz n / fs` at the absolute index `n`, so a change is a phase step (the new
carrier is not phase-aligned to the old one) unless `n * delta` is a multiple of `fs`.

Truth: the audio `y(t)` is the Catmull-Rom cubic through the pre-emphasised samples, and
`phase(n) = 2 pi offsetHz n / fs + 2 pi deviationHz * integral of y from the audio start to n / fs`.

Method. The integral of each cubic segment over its audio sample is exact (a quartic in the position inside the sample).
`setAudio` builds a table of the phase at the start of every audio sample, kept wrapped into [0, 2 pi) together with
the integer count of whole turns removed, so the table holds the full phase to double precision independent of the
clip length (error of a run of N additions is a random walk of about 1e-16 sqrt(N) rad). For a looping clip the
position is split exactly with BigInt into loop count `m` and audio index, and the phase is `table + m * (advance per
pass)`; the only inexact term is `m * advance` (relative 1e-16, so under 1e-6 rad for m below 1e9). The carrier uses
the same exact `n * offsetHz mod fs` reduction as `FmToneSource`. The audio position of a sample is an exact rational
`(n - start) * audioRateHz / fs`, so no rate drift accumulates.

Memory. `setAudio` keeps a Float32 copy of the samples (4 bytes), the wrapped phase table (Float64, 8 bytes) and the
whole-turn counts (Int32, 4 bytes): **16 bytes per audio sample** (a 3 minute clip at 48 kHz, 8.64 million samples,
is about 138 MB). The pre-emphasised values are computed on demand from the copy, not stored. A clip whose phase
would exceed 2^31 turns is rejected.

Grid step and rate ratio. The step is chosen from the configuration when the source is built (it never depends on the
block cut): 16 samples when `sampleRateHz / audioRateHz >= 128`, then 8, 4, 2 down to 1 for each halving of the ratio
(the largest power of two, at most 16, that is at most one eighth of the ratio; 1 below a ratio of 16). `gridStep`
reports it. A step therefore spans at most 1/8 of an audio sample, so the audio is not averaged: at equal rates the
step is 1 and every sample is exact. The cost is speed: below ratio 128 the exact phasor is evaluated more often.
SignalRange's 8 MS/s with 48 kHz audio (ratio 166) uses 16. Any audio rate up to the IQ rate is accepted.

Band edge. `FmAudioSource` does not clip and does not check that the signal stays inside the IQ band: frequencies
above `sampleRateHz / 2` alias. After `setAudio`, `peakDeviationHz` is the largest instantaneous deviation of the
loaded clip (deviationHz times the peak of the pre-emphasised cubic, found exactly from its extrema; 0 with no audio).
The caller keeps `|offsetHz| + peakDeviationHz < sampleRateHz / 2`. Pre-emphasis amplifies: at 48 kHz audio the gain
is 1 + 2 tau fs_audio = 8.2 at the top of the band, so a loud clip with high-frequency content can reach several times
`deviationHz`.

Determinism. Output for sample `n` depends only on (config, audio, `n`). As in `FmToneSource` the exact phasor is
evaluated at absolute indices that are multiples of the grid step (16 at the usual ratios) and a constant rotation (the chord, built from the exact phase
difference including whole turns) advances it inside a step, so any block cut and any seek render bit-identical
samples (tested bit-exact, including a start index near 1e12).

Error bound. Inside a step the phase error is at most `(1/8) max|phi''| (16 / fs)^2` with
`phi'' = 2 pi deviationHz * dy/dt`, that is `(1/8)(2 pi deviationHz)(max|dy/dt|)(16 / fs)^2` rad; for a pure tone
this is the `FmToneSource` bound (with the grid step in place of 16). Audio starts with a frequency step of
`deviationHz * |y[0]|` (looping or not), which adds at most `4 * 2 pi deviationHz |y[0]| / fs` rad to the samples
of the step that contains the start. A clip that starts at zero has no such term. Choose `fs` so the bound is small for the audio in use (8 MS/s, 75 kHz,
a 3 kHz 0.5 amplitude audio: about 2e-3 rad).

Pre-emphasis is applied once in `setAudio`, as the first-order difference `y[j] = x[j] + tau audioRateHz (x[j] -
x[j-1])` (cyclic when looping, zero before the first sample otherwise). DC gain is 1; the gain rises with frequency
like `1 + j omega tau` and is not clipped, so pre-emphasised audio can exceed full scale and the deviation with it.
The backward difference at the audio rate is not the exact inverse of the receiver's de-emphasis, which is a
pre-warped bilinear low-pass at the receiver's channel rate. Gain against the analog `|1 + j omega tau|` at 48 kHz audio
and 75 us (computed): 1 kHz 1.1328 against 1.1055 (+0.21 dB, +2.5 percent), 3 kHz 1.8765 against 1.7316 (+0.70 dB), 5 kHz
2.8007 against 2.5596 (+0.78 dB), 15 kHz 6.8406 against 7.1390 (-0.37 dB). Pre-emphasis followed by the receiver's
de-emphasis is therefore flat only to within about 1 dB in the speech band, not exact.

Performance (Node, 200 warmed-up 131072-sample blocks, 8 MHz, 75 kHz, 48 kHz audio, looping): mean 0.92 ms, worst 4.8 ms (loaded machine); see
`TOLERANCES.md`; the test asserts under 1.5 ms on the fastest quarter of 200 blocks. `addTo` allocates nothing per sample; each call allocates a few small objects (three closures and the BigInt values for
the exact start position), not proportional to the block size.

Reference: `reference/make_fixtures.py audio` writes `test/vectors/audio-cases.json` (NumPy, no step grid: exact
per-segment integrals, `numpy.cumsum`, exact integer position) for a three-tone clip, with and without pre-emphasis, once
and looped; the script writes only the vector files named on its command line (`tone`, `audio`).

## GaussianNoiseSource: deterministic complex Gaussian noise (Experimental)

Truth: sample(n) is a function of (seed, n) alone, so any block can be rendered alone, in any cut, from any start, and
the result is bit-identical (the tests compare bytes, including starts above 2^32, 2^53 and 2^63, and across the 2^64
wrap). `addTo(iq, startSample)` adds into an interleaved float IQ buffer, `fill(iq, startSample)` overwrites it.
`powerDbfs` is the total complex power (I and Q each carry half); `setPowerDbfs()` rescales the same sequence.

Generator: a counter-based Feistel permutation on two 32-bit words. The 64-bit sample index n is split into
(L, R) = (low word, high word). The seed (a 32-bit number, or a bigint taken modulo 2^64) gives key words k0 (low) and
k1 (high; for a number seed fmix32(k0 xor 0xA5A5A5A5), so that all four round keys differ), and four round keys rk[r] = fmix32(k[r mod 2] + (r + 1) * 0x9E3779B9) mod 2^32. Four
rounds (L, R) -> (R, L xor fmix32((R + rk[r]) mod 2^32)), with fmix32 the murmur3 finaliser (xor-shift 16, multiply
0x85EBCA6B, xor-shift 13, multiply 0xC2B2AE35, xor-shift 16). The output words are (L, R) after round 4. A Feistel network
is a bijection, so all 2^64 counters give distinct word pairs: the period is 2^64 samples, and nothing is reseeded per
block. Only `Math.imul` and 32-bit operations run in the inner loop (no BigInt). It was chosen over xorshift (linear,
power-of-two offsets start alike, reseeding per block) because it is non-linear in the counter, has no state, and costs
four finaliser calls per hash. This is a statistical generator, not a cryptographic one.

Methods (`method` in the config):

- `'exact'` (default, the reference): Box-Muller. Word A gives u = (A + 0.5) / 2^32 in (0, 1), word B the angle
  2 pi B / 2^32; I = sd sqrt(-2 ln u) cos(angle), Q = sd sqrt(-2 ln u) sin(angle), sd = sqrt(10^(powerDbfs / 10) / 2).
  Tail limit: the radius cannot exceed sqrt(-2 ln(0.5 / 2^32)) = sqrt(66 ln 2) = 6.76 sd (the smallest u is 2^-33), so no component exceeds 6.76 sd.
- `'fast'`: one hash of the pair counter n >> 1 gives four 16-bit indices into a 65536-entry table of
  Phi^-1((k + 0.5) / 65536) scaled to unit variance; sample 2c takes (I, Q) from word A, sample 2c + 1 from word B.
  Still a function of (seed, n) alone (the pair counter wraps at 2^63 because the sample index wraps at 2^64). The values
  are 16-bit quantised quantiles: tail limit 4.32 sd (a component beyond that has probability 1.6e-5 in the true
  Gaussian and never occurs), variance exactly the target by construction.
  Samples of the two methods differ for the same seed; they are two sequences, not one sequence at two accuracies.

Speed (Node, 131072 complex samples per `fill`, fastest quarter of 200 warmed-up blocks, machine dependent): `exact`
about 6.5 ms, `fast` about 0.75 ms (mean 0.86 ms) on an idle machine. Only `fast` meets a one-millisecond block budget at 8 MS/s there; the test allows 2.5 ms so that machine load does not fail it.

Reference: `reference/make_noise_fixtures.py` (NumPy and SciPy `norm.ppf`, hash re-implemented from the description above)
writes `test/vectors/noise-cases.json`: 50 hash word pairs (5 seeds, counters up to 2^64 - 1) and 16 samples of each
method at starts near 2^32, 2^53 and 2^64.

## AmAudioSource, SsbAudioSource, CwKeyedSource: AM, SSB and CW (Experimental)

Signal synthesis for a simulator only: these classes render numbers into a caller's buffer. There is no transmit path,
no hardware interface and no modulation of anything but a sample array. Same contract as the FM sources:
`addTo(iq, startSample)` adds into interleaved float IQ, and sample n depends only on (configuration, audio or keying, n),
so block cuts and seeks are bit-exact (the carrier is exact at multiples of 16 samples and rotated in between, as in
`FmToneSource`).

- **AmAudioSource**: `amplitude max(0, 1 + m x(t)) exp(j 2 pi offsetHz n / fs)`, `m` in 0 to 1 (`modulationIndex`). The envelope
  is clamped at 0 like a real envelope modulator, so over-modulation (audio beyond +-1 with m = 1, or cubic overshoot)
  pinches off at zero and never inverts the carrier phase.
  `setAudio(samples, startSample, loop)` as for `FmAudioSource`; the carrier is unmodulated before the audio and, unless
  looping, after it. Audio is interpolated with the Catmull-Rom cubic at the exact position `(n - start) fa / fs` (integer
  quotient and remainder, no drift). Interpolation error for a sinusoid up to fa / 8: at most `0.05 (2 pi f / fa)^3`
  of its amplitude (measured 0.016 of that, 3.6e-5 for 1 kHz at 48 kHz). Audio peaks above +-1 are not clipped (only the envelope floor at 0 applies). The envelope steps at audio sample 0 and at
  the end of a clip played once (no ramp): fade the audio in and out to avoid the click.
- **SsbAudioSource**: `sideband` `'usb'` or `'lsb'`, suppressed carrier at `offsetHz`, band `audioLowHz` to `audioHighHz`
  (default 300 to 2700). `setAudio` precomputes the analytic signal once (complex Kaiser band-pass of 90 dB stopband,
  transition `audioLowHz / 2`, 1829 taps at 48 kHz, taps doubled so the filter is the analytic signal; applied once by
  overlap-save FFT convolution in blocks of at least 8 times the tap count, filter spectrum computed once; cyclic when
  looping, zero padded and with the filter tail otherwise). `audioLowHz` must be at least 50 Hz (the tap count grows as
  1 / audioLowHz; more than 262144 taps is refused). Peak memory: 8 bytes per audio sample (two float32 tables, nothing
  else grows with the clip) plus a fixed transform work space of about 4 MiB at the defaults, so a 10 minute 48 kHz clip
  needs about 230 MB (the caller's own input array not counted), not the 1 GiB of a whole-clip FFT. Output delay is the group delay `groupDelayAudioSamples` (914 samples, 19 ms at 48 kHz); a full-scale in-band tone
  gives amplitude `amplitude` (measured 1.00). Output is zero before the audio, with an abrupt start (fade in). Measured at 400, 1000 and 2500 Hz (fs 480 kHz, fa 48 kHz):
  opposite sideband at least 121 dB and carrier at least 114 dB below the wanted tone (requirement 50 dB). The
  interpolation images of the cubic are the limit, not the filter.
- **CwKeyedSource**: on-off keying with raised-cosine edges (`riseS`, `fallS`, default 5 ms; 0 is hard keying).
  `setText(text, wpm, startSample, loop)` uses Morse and PARIS timing (unit 1.2 / wpm s, so PARIS is 50 units); `setKeying`
  takes `{ on, seconds }` elements. Boundaries are whole samples (`round(cumulative * fs)`), `keyDownIntervals` reports them,
  and a looped text ends with a 7-unit word gap. For a non-zero `riseS` the envelope is 0 at the first
  sample of an element and 1 from `riseS` later until the last key-down sample, then falls over `fallS`; with `riseS` 0 it
  is 1 at the first sample. `riseS` and `fallS` are at most 10 s; the envelope is the maximum over all intervals, so a fall
  longer than the gaps is exact. A looped key-down that crosses the period boundary is one interval (no dip); a loop that
  is key-down throughout is a steady carrier. Keying sidebands: with 5 ms edges at 20 wpm,
  1.4e-6 of the power lies beyond 2 / T (400 Hz) from the carrier, against 2.8e-3 for hard keying.

`startSample` must be a `bigint` in all four noise and AM, SSB, CW sources (a number throws a TypeError at once; `FmToneSource`
still fails later with a mixing error).

Round trips through `@rftk/demod` `ChannelReceiver` (480 kHz, 48 kHz audio): am SINAD 55 dB, usb and lsb 70 dB (the wrong
sideband receiver 62 dB lower), cw keying durations within 10 ms. Performance: see `TOLERANCES.md`.

Reference: `reference/make_am_ssb_cw_fixtures.py write` writes only `test/vectors/am-ssb-cw-cases.json` (NumPy and SciPy:
exact integer positions, `scipy.signal.firwin` and `fftconvolve` for the analytic signal, the envelope as a maximum over all keyed intervals).

## FM stereo multiplex (`stereoMultiplex`, `src/fm-stereo.ts`) (Experimental)

Builds the composite baseband of a broadcast FM stereo station from left and right audio, for use as the audio of
`FmAudioSource`. Pure function, no transmit path. With `m = (L + R) / 2`, `s = (L - R) / 2` (each low-passed to 15 kHz and
pre-emphasised per channel first), `theta(n) = 2 pi 19000 n / outputRateHz` and pilot injection `p` (default 0.09):

    composite(n) = (1 - p) (m + s sin(2 theta)) + p sin(theta)

The 38 kHz suppressed carrier is `2 theta`, so it is phase locked to the pilot. `theta` uses the exact integer residue
`19000 ((startSample mod outputRateHz) + j) mod outputRateHz` (the start is reduced first, so the product stays exact for any
start). `startSample` keeps the **pilot** (and the 38 kHz carrier) phase-continuous across separately rendered pieces; the
audio is not: the 15 kHz low-pass and the pre-emphasis treat samples outside a clip as silence, so each piece fades at its
ends. For a clip that repeats use `loop: true`. A composite value of 1 is full-scale deviation.

```ts
import { FmAudioSource, stereoMultiplex } from '@rftk/signal-synth'; // stereoLoopQuantum is exported too

// loop: true because the clip is looped below; left.length must then be a multiple of stereoLoopQuantum(48000) = 48 samples
// (1 ms; 441 at 44.1 kHz) so that it holds a whole number of pilot periods, otherwise the pilot phase jumps at every wrap.
const composite = stereoMultiplex(left, right, 48000, { outputRateHz: 384000, loop: true }); // Float32Array, 384 kS/s
const station = new FmAudioSource({
  sampleRateHz: 8e6, offsetHz: 500000, deviationHz: 75000, amplitude: 0.5,
  audioRateHz: 384000,
  preemphasisS: 0, // REQUIRED: pre-emphasis is already applied per channel; FmAudioSource would pre-emphasise the 38 kHz band too
});
station.setAudio(composite, 0n, true); // looped
```

- Audio: integer `audioRateHz` of at least 32 kHz, nominal range [-1, 1] (1 = 100 percent modulation). Low-pass: Kaiser
  FIR, passband 15 kHz, stopband 18.5 kHz (70 dB), applied after interpolation to the output rate (zero phase).
- Output rate: an integer multiple of the audio rate, at least 114 kHz; default the smallest multiple at least 192 kHz.
  `FmAudioSource` interpolates the audio with a Catmull-Rom cubic whose response is about `1 - (pi nu)^4 / 5` at
  `nu = f / compositeRate`: -0.24 dB at 38 kHz for 192 kS/s and -0.02 dB for 384 kS/s. That alone leaves a residue in the
  other channel, but most of the separation floor measured through IQ belongs to the test receiver: its discriminator takes
  one phase difference per sample (250 kS/s), which droops as `sinc(f / fs)`, -0.33 dB at 38 kHz. Together the two predict
  29.6 dB (192 kS/s) and 34.4 dB (384 kS/s); measured 29.2 to 30.2 dB and 33.2 to 34.7 dB. With the IQ decimated to 1 MS/s
  instead (droop -0.02 dB) the same chain measures 35.5 to 37.7 dB at 192 kS/s and 47.9 to 70.5 dB at 384 kS/s. Use
  384 kS/s with `FmAudioSource`. Encoder then decoder directly: 56 dB.
- `loop: true` filters and pre-emphasises circularly and requires the audio length to be a multiple of
  `stereoLoopQuantum(audioRateHz)` (`audioRateHz / gcd(19000, audioRateHz)`), so that the output holds a whole number of pilot
  periods; otherwise it throws a RangeError naming the nearest valid lengths (rounding was rejected: it would cut the audio
  or break the circular filtering). Two renders end to end then equal one render of twice the audio (under 1e-6).
- Pre-emphasis (75 us default, 50 us or 0): the backward difference `y = x + tau fs (x[j] - x[j-1])` at the output rate
  (gain 1 at DC, +0.2 dB against analog at 15 kHz), applied per channel before matrixing, so `FmAudioSource` must have
  `preemphasisS: 0`. Pre-emphasised audio and so the composite can exceed full scale; nothing is clipped (full-scale
  deviation then exceeds 75 kHz).
- `pilotInjection: 0` gives a mono composite `(L + R) / 2` with no pilot and no subcarrier.
- A mono receiver hears `(1 - p) (L + R) / 2`; the pilot is more than 60 dB below the audio after a 15 kHz low-pass.
- Cost (Node, 48 kS/s audio, 192 kS/s composite, 75 us): about 32 ms per second of audio (3 percent of one core); the
  encoder is offline (whole arrays), so this is paid once per clip.
- Reference: `reference/stereo_reference.py` writes `test/vectors/stereo-cases.json` (NumPy and SciPy: `firwin` Kaiser
  design, `upfirdn`, `lfilter`); 1500 random samples of each of three cases agree to better than 1e-7.

## RDS / RBDS subcarrier (`src/rds.ts`)

`rdsBaseband(stationOrGroups, outputRateHz, durationS, opts)` returns the 57 kHz data subcarrier as a `Float32Array`, to
be summed into a stereo multiplex or a mono composite before FM modulation. Simulation only. Deterministic. Group
types 0A (programme service name, 8 characters, programme type, TP) and 2A (radio text, up to 64 ASCII characters); raw
four-word groups can be passed instead. The output rate must exceed 2 x (57 kHz + 2.4 kHz).

Parameters, written from the public specification (IEC 62106 / NRSC-4), not copied from any table. **No real broadcast has
been decoded with this chain yet.** Checked: the generator polynomial and the five offset words (by hand, and against the
commonly tabulated syndromes: offset = syndrome x^16 mod g, test). Still unchecked: biphase polarity, injection level,
quadrature relation to the pilot, transmit/receive split of the shaping, and the 0xE0CD filler.

`startSample` (default 0) is the absolute sample index of output sample 0: the output is a function of the absolute sample
index (subcarrier phase from the integer residue, bit position, and the pulse tails of earlier bits back to bit `startBit`),
so consecutive calls with `startSample` equal to the samples already rendered join to under 1e-6 (tested at five cuts).
`stereo: true` on the station sets the decoder identification bit d0 (stereo) in the segment 3 group 0A; the default is mono.

- Subcarrier 57 kHz, the third harmonic of the 19 kHz pilot; bit rate 57000 / 48 = 1187.5 bit/s (the bit clock follows
  `subcarrierHz / 48` when the subcarrier is offset).
- Block: 16 information bits + 10-bit checkword = 26 bits (clause "Baseband coding"). Checkword = remainder of
  `info(x) x^10` modulo `x^10 + x^8 + x^7 + x^5 + x^4 + x^3 + 1`, then XOR an offset word. Group = four blocks (104 bits).
- Generator `x^10 + x^8 + x^7 + x^5 + x^4 + x^3 + 1` (0x5B9) and offset words A 0x0FC, B 0x198, C 0x168, C' 0x350, D 0x1B4,
  confirmed by hand; the tabulated syndromes A 0x3D8, B 0x3D4, C 0x25C, C' 0x3CC, D 0x258 relate to them by
  `offset = syndrome x^16 mod g` (asserted in the tests, with the hand-worked checkwords: information word 0x0000 with
  offset A gives 0x0FC, 0x0001 gives 0x145).
- Differential encoding `out[k] = in[k] xor out[k-1]` (initial 0), then biphase: bit 1 = (+, -), bit 0 = (-, +)
  half-bits (**polarity unchecked**; a receiver using differential decoding does not depend on it).
- Pulse shaping: each half-bit is an impulse shaped by the cosine spectrum `cos(pi f Td / 4)`, `|f| <= 2 / Td`
  (Td = 1 / 1187.5 s), impulse response truncated at five bit periods (tail below 5e-4 of the peak). The exact split of the
  shaping between transmitter and receiver is **unchecked**; here the whole spectrum is applied at the transmitter.
- Amplitude modulation: `injection * baseband(t) * cos(2 pi fsc t + carrierPhaseRad)`. `injection` scales the unit-peak
  pulse; for the default 0.02 the measured signal peak is 0.0227 and RMS 0.0111 (1.13 x and 0.55 x the setting). A
  value of 0.02 of a full-scale (75 kHz) composite is about 1.5 kHz deviation; the standard's injection figure and the
  quadrature relation to the pilot (`carrierPhaseRad`) are **unchecked**.
- Group 0A: block C carries 0xE0CD (alternative-frequency filler, **unchecked**); M/S flag set to music; TA 0; DI d0 per `stereo`.
  Group 2A: text A/B flag 0, terminator 0x0D when shorter than 64 characters; only the printable ASCII subset is
  supported (the RDS character table differs from ASCII outside it).
- Reference: `reference/make_rds_vectors.py` (NumPy; long-division checkwords, numerical inverse transform of the
  spectrum) writes `test/vectors/rds-vectors.json`. The TypeScript encoder agrees on every checkword, block and
  differential bit, and on subcarrier samples to under 1e-4 (injection 0.02).
