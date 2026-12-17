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
