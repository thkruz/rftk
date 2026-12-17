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
