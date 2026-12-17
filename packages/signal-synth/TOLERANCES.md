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

## noise.test.ts (`GaussianNoiseSource`)

Statistical limits are 5 sigma of the estimator unless stated, with fixed seeds, so a failure means a defect and not bad luck.

| Check | Limit | Why |
| --- | --- | --- |
| Hash words vs Python (5 seeds x 10 counters, to 2^64 - 1) | exactly equal | Integer arithmetic. |
| First 16 samples vs Python, both methods, starts near 2^32, 2^53, 2^64 | within 2e-6 relative | Float32 rounding of the output (6e-8) plus the float32 table. |
| Block cut and seek, starts 0, 1, 2^32 - 100, 3 * 2^32 + 1, 2^53 - 100, 2^53 + 7, 2^63 - 3, 2^64 - 100 (wrapping) | bytes identical | Output is a function of (seed, n). |
| Mean, variance, I/Q correlation (2^20 samples, unit variance) | mean and correlation < 5 / sqrt(N); variance within 5 sqrt(2 / N) | Estimator standard errors. Measured exact: variance 0.9982, mean 3.7e-4. |
| Autocorrelation of I, of Q, and I/Q cross-correlation, lags 1 to 64 | < 5 / sqrt(N) = 4.9e-3 | Measured worst I lag 2.7e-3 (exact), 2.0e-3 (fast). |
| Kurtosis | within 0.03 of 3 | Standard error 0.0034 over 2^21 values. Measured 2.9994 (exact), 3.0034 (fast). |
| Largest component | exact < 6.77 and fast < 4.33 sd | Documented tail limits. Measured 5.17 (exact), 4.325 (fast, the table end). |
| Chi-square, 100 equiprobable bins, 2^21 values | < 148.2 | 0.001 critical value, 99 degrees of freedom. |
| Kolmogorov-Smirnov D, 2^21 values | < 1.95 / sqrt(n) | 0.001 critical value. The test CDF is accurate to 1.5e-7. |
| Spectral flatness, 512 averaged 1024-point periodograms | > 0.995; no bin more than 25 percent off the mean | Expected 0.999; bin scatter 1 / sqrt(512) = 4.4 percent. |
| Six seeds (including seeds differing only in the high word) pairwise, 2^18 samples | correlation < 5 / sqrt(L) | Independence of streams. |
| Block starting at 2^k and 2^k + 1 (k up to 62) vs block at 0, 2^14 samples | correlation < 5 / sqrt(L) | The power-of-two weakness of the old generator. |
| Power over 2^22 samples at -3, -20, -61.7 dBFS | within 0.05 dB | Standard error is about 0.002 dB. |
| Performance, fastest quarter of 200 warmed-up 131072-sample blocks | assertion: fast < 2.5 ms; exact < 20 ms (no budget claim). Reported figure on an idle machine: fast < 1.0 ms | The 1.0 ms budget is the requirement on an idle machine; 2.5 ms in the test keeps load from failing it (the old 1.0 ms had 25 percent margin). Measured 0.75 ms and 6.5 ms. |

## AM, SSB and CW sources (`test/am-ssb-cw.test.ts`)

Fixtures from `reference/make_am_ssb_cw_fixtures.py` (1500 random indices per case, fs 480 kHz or 48 kHz).

| Check | Value | Why |
| --- | --- | --- |
| Block-cut and seek invariance, loop and once, start near 1e12, all three sources | exactly equal | Required; same carrier grid and integer positions. |
| Samples vs reference, AM (2 cases) | complex difference < 2e-6 | Float32 output; measured 6e-8. |
| Samples vs reference, SSB (usb, lsb, loop, once), amplitude 0.6 | < 2e-6 | Float32 table and output rounding; measured 3.0e-8, so about 70 times margin (the old 1e-5 was 600 times the measurement). |
| SSB level of a full-scale in-band tone | between 0.95 and 1.05 (measured 1.00) | The analytic signal has unit gain; the old 0.45 to 0.55 passed a filter that was 6 dB low. |
| SSB overlap-save over several blocks vs direct convolution, once and looped, at block seams | < 2e-6 | Float64 sums against float32 output. |
| Samples vs reference, CW (8 cases, including a loop-boundary key-down, a steady loop and a 0.2 s fall) and the key-down intervals | < 2e-6, intervals identical | Measured 4e-8. |
| CW fall of 0.2 s vs the maximum over all intervals (text EEE, 25 wpm) | < 2e-6 | Float32 output. |
| AM envelope clamp (audio -1.5, m = 1) | output exactly 0 | An inverted carrier would give a non-zero output. |
| `startSample` not a bigint, `audioLowHz` < 50, `riseS` or `fallS` > 10 s | TypeError, RangeError, RangeError | Input checks. |
| AM interpolation error, 1 kHz at 48 kHz | < 0.05 (2 pi f / fa)^3 = 1.1e-4 | Third-order cubic; measured 3.6e-5. |
| Loop repeat after one audio period (AM, SSB), rotated by the carrier | < 1e-5 | Float32 rounding. |
| SSB opposite-sideband and carrier suppression, 400, 1000, 2500 Hz, usb and lsb | >= 50 dB | Requirement. Measured 121 and 114 dB or better. |
| Round trip am (m 0.5 and 1) | SINAD >= 40 dB, level ratio 0.48 to 0.52 | Measured 55 dB, ratio 0.5. |
| Round trip usb, lsb | SINAD >= 40 dB, wrong sideband < -40 dB | Measured 70 dB and -62 dB. |
| CW element timing, PARIS 20 wpm at 48 kHz | exact sample indices | 2880 samples per unit. |
| CW power beyond 2 / T of the carrier (T = rise = fall, 5 ms and 10 ms, PARIS PARIS 20 wpm) | < 1e-5, and hard keying > 100 times larger | Measured 1.4e-6, 2.8e-6 and 2.8e-3. |
| Round trip cw (default pitch 700 Hz) | run count equal, durations within 10 ms | Receiver AGC and 500 Hz filter smear edges up to about 6 ms; measured 6 ms worst. |
| Performance, fastest quarter of 200 warmed-up 131072-sample blocks at 8 MS/s | < 4 ms each | Measured 1.25 ms (AM), 2.18 ms (SSB), 2.30 ms (CW), a loaded shared machine; limits are loose because the file runs beside others. |

## fm-stereo.test.ts (`stereoMultiplex` with `StereoDecoder`)

| Check | Value | Why |
| --- | --- | --- |
| Pilot amplitude, 1 kHz left-only line 0.91 * 0.25, sidebands at 37 and 39 kHz 0.91 * 0.125, 38 kHz carrier | within 0.002 / 0.001 / < 0.002 | Definition of the composite; whole-period window at 192 kS/s. |
| `startSample` | pilot term shifts by exactly the phase difference; same index modulo the pilot period gives equal output (< 1e-6) | Determinism in the absolute index. |
| Encoder then decoder, 1 kHz at 0.5, 75 us both ends, one channel only | separation >= 40 dB; level within 3 percent | Requirement. Measured 56.0 and 55.7 dB, level 0.502 and 0.504. |
| Same, per-channel response at 100 Hz to 15 kHz with 75 us pre- and de-emphasis, against 100 Hz | within 0.5 dB | Backward difference at 192 kS/s against the receiver's pre-warped bilinear de-emphasis. Measured +0.05, +0.19, +0.23, +0.17, +0.07, -0.09 dB at 1, 3, 6, 10, 13, 15 kHz (both channels equal). |
| Pre- and de-emphasis off | within 0.15 dB to 15 kHz | FIR passband ripple of the two 15 kHz filters. |
| Mono receiver chain (de-emphasis, 15 kHz low-pass) on a stereo composite | 1 and 3 kHz within 3 and 4 percent of `0.91 (L + R) / 2`; 19 kHz residue < 1 percent of that | Mono compatibility. |
| Through `FmAudioSource` at 8 MS/s (500 kHz offset, 75 kHz deviation, `preemphasisS: 0`), 32x decimation to 250 kS/s, quadrature discriminator, composite at 384 kS/s | separation >= 30 dB | Requirement. Measured 33.2 and 34.7 dB. |
| Same, composite at 192 kS/s | separation >= 25 dB | Measured 29.2 and 30.2 dB. Cause: Catmull-Rom response about `1 - (pi nu)^4 / 5` is -0.24 dB at 38 kHz (192 kS/s) and -0.02 dB (384 kS/s), and the test discriminator (one phase difference per sample at 250 kS/s) droops as `sinc(f / fs)`, -0.33 dB; together they predict 29.6 dB and 34.4 dB. The floor is mostly the test receiver. |
| Same, IQ decimated to 1 MS/s (discriminator droop -0.02 dB), composite at 384 and 192 kS/s | separation >= 40 and >= 33 dB | Measured 47.9 and 70.5 dB at 384 kS/s, 35.5 and 37.7 dB at 192 kS/s. |
| `loop: true`, 4800 samples at 48 kHz | two renders end to end equal one render of twice the audio (< 1e-6); seam step no larger than the largest step inside; length 4805 throws naming 4800 and 4848 | Circular filter and pre-emphasis plus a whole number of pilot periods. |
| `startSample` = 2^40 + 123 | identical to `startSample` modulo the output rate; pilot equals an exact BigInt phase (< 1e-7) | Start reduced before the product with 19000. |
| Mono `ChannelReceiver` (wfm, 500 kS/s, 50 kS/s) on a stereo station | level within 5 percent of `0.91 (L + R) / 2` | Measured 0.2747 against 0.2730. |
| Composite against the NumPy / SciPy reference, three cases | < 1e-5 of full scale at 1500 random indices | Different code, same definition and filter design; measured 7e-8. |
| Encoder cost, 2 s of audio | < 0.5 s per second | Measured 32 ms per second of audio. |

## rds.test.ts (`rdsBaseband`)

| Check | Value | Why |
| --- | --- | --- |
| Syndrome of valid blocks, 2000 random words x 5 offsets | equals the offset word exactly | Self-consistency of the checkword arithmetic. |
| Every burst error of 1 to 10 bits | never a valid block of the original type | Property of a degree-10 generator; guards the polynomial constant. |
| Tabulated syndromes 0x3D8, 0x3D4, 0x25C, 0x3CC, 0x258 | `rdsPolyMod(syndrome, 10, 16)` equals the offset word, all five | Offset = syndrome x^16 mod g (checked by hand). |
| Checkwords of information words 0x0000 and 0x0001 with offset A | 0x0FC and 0x145 | Hand worked: x^10 mod g = 0x1B9, XOR 0x0FC. |
| Stereo flag | DI bit d0 set in segment 3 of group 0A only, nothing else changes | Decoder identification. |
| Pieces rendered with `startSample` at cuts 1, 777, 40000, 40001, 100123 | join to the single render within 1e-6 | Measured 4.7e-10 (float rounding). Needed the pulse truncation edge widened by 1e-6 bit periods: a sample exactly on the edge was in or out depending on rounding, an error of 2.5e-5 of full scale. |
| Checkwords, 26-bit blocks, differential bits vs Python | identical | Integer arithmetic, no tolerance. |
| Subcarrier samples vs Python (fs 192 kHz, 0.02 injection) | < 1e-4 | Pulse tail truncation and float32 rounding; measured well below. |
| Peak and RMS at injection 0.02 | peak in (0.02, 0.06), RMS in (0.004, 0.02) | Measured 0.0227 and 0.0111. |
| Energy outside 54.6 to 59.4 kHz (50 to 64 kHz scan) / inside | < 0.01 | Cosine spectrum is zero beyond 2.4 kHz; truncation leaks a little. |
