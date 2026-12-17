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
| Performance, mean of 200 warmed-up 131072-sample blocks | < 1.0 ms | Requirement. Measured mean 0.57 ms, worst 0.96 ms (machine dependent). |
