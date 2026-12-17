# Numerical tolerances

Every tolerance asserted by `test/fm-tone.test.ts`, its value, and why. References come from
`reference/make_fixtures.py` (exact integer phase reduction, numpy float64, no step grid; Bessel lines from scipy).
`bound` below is the documented step-grid phase bound, `(1/8)(2 pi dev)(2 pi tone)(16/fs)^2` radians.

| Check | Value | Why |
| --- | --- | --- |
| Samples on the 16-grid vs reference | complex error <= 5e-7 | Float32 storage: spacing is 6e-8 to 1.2e-7 near 1, so I and Q each round by up to 6e-8; 5e-7 leaves margin for the float64 cos/sin argument error. |
| Samples inside a step vs reference | <= amplitude * bound + 1e-6 | Phase error inside a step is bounded by `bound` (measured worst equals the bound to 3 digits: 1.480e-3, 4.442e-4, 1.051e-1 against 1.480e-3, 4.441e-4, 1.066e-1); 1e-6 is float32 rounding. |
| Chunked vs whole render, off-grid samples | <= 1e-6 | Required. Measured: identical bit for bit, because the same operations run from the same grid point; 1e-6 is the stated requirement. |
| Chunked vs whole render, on-grid samples | exactly equal | Required. |
| Block at n = 1e12 + 12345 vs `fmTonePhase` | <= amplitude * bound + 1e-6 | Same reason as inside a step. |
| Constant envelope | `abs(abs(s) - amplitude) < 1e-6` everywhere | The step rotation is unit magnitude, so only float32 rounding remains (about 1e-7); the bound on phase does not affect magnitude. |
| Adds rather than overwrites | `toBeCloseTo(..., 6)` (half of 1e-6) | Float32 sum of two float32 values. |
| Spectrum line amplitude vs `amplitude * abs(Jn(beta))`, n = -3..3 | < amplitude * (0.005 + bound) | Requirement is 0.5 percent of amplitude. Phase errors of size `bound` can shift a line by up to `bound` to first order, so the allowance is widened by it. For 8 MHz cases the bound is under 1.5e-3. For the fs 2 MHz, 22.5 kHz, 15 kHz tone case the bound is 0.107 and the measured shift is 0.03 on amplitude 0.8 (carrier line 0.440 against exact 0.409, measured with the exact-phase signal as control: exact lines match Bessel to 1e-4). This is the step approximation, not a bug; it exceeds the plain 0.5 percent requirement for that configuration. |
| Far line empty (offset +/- k tone, k chosen where abs(Jk) < 1e-6) | < 1e-4 of amplitude | Requirement. Whole-period window makes lines exactly orthogonal; leftovers are float32 rounding (about 1e-7) and step-grid spurs. |
| Window length | `fs / gcd(fs, tone, offset)` samples | Holds a whole number of periods of every line, so no leakage between lines. |
| Carson fraction vs Bessel expectation | < 0.005 + 2 * bound | Power over lines within `floor((dev+tone)/tone)` of the carrier; the Bessel sum is the expectation. Power is a second-order quantity in each line, hence the factor 2. |
| Carson fraction floor | >= 0.97 | Requirement says 0.98. Bessel itself gives 0.9773 for beta = 22.5, 0.9844 for beta = 75, 0.981 for beta = 187.5, so 0.98 is not what the rule delivers there; 0.97 is below every expected value. |
| Half-deviation width holds less | < 0.6 and < Carson fraction - 0.3 | Expected fractions are 0.26 to 0.50; the floor shows that a narrower channel loses a clear share of the power. |
| Wrong deviation (+1 percent) differs from reference | max abs difference > 0.1 | 1 percent of beta = 75 is 0.75 rad of peak phase; the measured difference is far above 0.1. |
| `setOffsetHz` moves the line | new line within 1e-4 (4 decimals) of amplitude, old line < 1e-4 | 10000-sample whole-period window, float32 rounding. |
| Round trip through `ChannelReceiver` (wfm, 500 kHz, 50 kHz audio, 100 ms skipped) | SINAD >= 60 dB | Requirement. |
| Performance, fastest quarter of 200 warmed-up 131072-sample blocks | < 1.0 ms | Requirement. Measured mean 0.57 ms, worst 0.96 ms (machine dependent). |

## fm-audio.test.ts (`FmAudioSource`)

| Check | Value | Why |
| --- | --- | --- |
| Block-cut invariance, loop and once | exactly equal (bit for bit) | Required; every sample is built from the same grid point with the same operations. |
| Seek invariance, including start index near 1e12 | exactly equal | Same reason. |
| Loop repeat after one audio period (rotated by the measured phase advance) | < 1e-5 | Float32 rounding plus the float64 error of `m * advance`. |
| Sample-to-sample step across the loop point | < 0.05 | Largest legitimate step at 0.7 amplitude and 40 kHz deviation is about 0.02; a jump in phase would exceed it. |
| 1 kHz audio vs `FmToneSource` (fs 2 MHz, fa 48 kHz, deviation 22.5 kHz, beta 22.5, no pre-emphasis, audio is a cosine so the integral is the tone's sine) | complex difference < 5e-4 | Run at 8 MS/s so both sources use the 16-sample grid and their chord errors cancel; what is left is the Catmull-Rom error of a 1 kHz tone at 48 kHz. Measured worst 1.0e-4, so 5e-4 leaves a factor of five for platform noise and would catch a ten-fold regression (the old 0.01 would not). |
| Samples vs NumPy reference (three-tone clip, fs 8 MHz, fa 48 kHz, 75 kHz deviation, 1500 random indices per case) | <= amplitude * (bound + kink) + 2e-6 | `bound` is the curvature bound in the README using the maximum audio slope measured by the reference; `kink` applies to non-looping clips only. Measured worst: 5.2e-2 against 1.08e-1 (no pre-emphasis, once), 2.3e-1 against 5.0e-1 (pre-emphasis, once; the start step is 4.6 times larger, 1 + tau * fa at 48 kHz), 6.3e-2 against 1.29e-1 (pre-emphasis, loop). All cases are dominated by the frequency step at the clip start (looping clips start at the unmodulated carrier too) and are well inside the bound. |
| Round trip through `ChannelReceiver` (wfm, 500 kHz, 50 kHz audio, 75 kHz deviation, default pre- and de-emphasis, 100 ms skipped) | SINAD >= 50 dB | Requirement. Measured 108 dB (ratio 10, so the grid step is 1). |
| Carrier before the audio starts, loop and once (fs 2 MHz) | complex difference < 1e-5 from the exact carrier; step-to-step phase within `2 pi peakDeviationHz / fs` at the start | Float32 rounding; the second check shows no phase jump at audio sample 0. |
| Grid step at ratios 1000, 128, 127, 64, 63, 32, 16, 15, 1 | 16, 16, 8, 8, 4, 4, 2, 1, 1 | The documented rule, at its boundaries. |
| 3 kHz tone at equal IQ and audio rate (48 kHz, step 1), phase swing | peak phase between 0.32 and 0.35 rad (exact 1/3) | Averaging over 16 samples would null it; the piecewise-cubic audio at 16 samples per period is within about 3 percent. |
| `peakDeviationHz` | within [0.97, 1.001] of the largest per-sample frequency measured from the rendered phase; at least 0.99 * 8.2 * 0.1 * 75 kHz for an alternating clip | Instantaneous frequency of the cubic is bounded by the reported peak. |
| NaN and infinite audio samples | RangeError, previous audio kept | Input check. |
| Performance, fastest quarter of 200 warmed-up 131072-sample blocks at 8 MS/s | < 1.5 ms | Requirement. Measured mean 0.92 ms, worst 4.8 ms on a loaded machine (machine dependent). |
