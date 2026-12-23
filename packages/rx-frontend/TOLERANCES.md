# Numerical tolerances

Every tolerance asserted by `test/stages.test.ts` (closed forms, one stage at a time) and
`test/regression-v3.test.ts` (whole chain against one unit's measurements, synthetic input), its value, and why.
Measurements: one RTL-SDR Blog V3. `test/stages.test.ts` and `test/regression-v3.test.ts` use the earlier antenna-connected profile of 2026-12-17 (`RTLSDR_BLOG_V3_ANTENNA_2026_12_17`). `test/bench-calibration-v3.test.ts` checks the current profile against the bench measurement of 2026-12-18 (signal generator through a 30 dB attenuator, about +/-2 dB absolute) and the terminated run.

| Check | Value | Why |
| ----- | ----- | --- |
| Output change per gain step (processFloat) | 1e-9 dB | exact by construction; float rounding only |
| dBm to dBFS and back | 1e-12 dB | float rounding only |
| Quantisation error variance | 1/12 +- 5e-4 LSB^2 | standard error of the estimate is 1.2e-4 at 4e5 values |
| Quantisation error mean | +- 3e-3 LSB | standard error 4.6e-4 |
| Gaussian rail fraction | 5 sigma binomial + 1 % | closed form 2 (1 - Phi(127/127.5/sigma)); 1 % for the test generator |
| Low-gain rms per branch | 0.48 to 0.50 LSB | closed form 0.490 for sigma 0.323 through the quantiser; measured 0.49 |
| Low-gain mean per branch | -0.135 to -0.117 LSB | closed form -0.126; measured -0.128 |
| Frequency offset | 1e-6 Hz | phase-difference estimator on a noise-free tone |
| Drift bound | 1e-12 ppm | sum of sinusoid amplitudes, exact |
| Drift rate against integral | 1e-6 ppm | central difference of the closed-form integral |
| Chunked clock phase | 1e-6 rad at chunk starts, 9e-4 rad inside | linear phase inside a 4096-sample chunk: error <= phi''max T^2 / 8 = 8.8e-4 rad at 1.5 GHz, 250 kS/s (1.4e-5 at 2.4 MS/s) |
| Limiter against numeric first harmonic | 1e-6 | 20000-point quadrature of the clipped cosine |
| FIR against measured roll-off, 25 to 90 % Nyquist | 0.3 dB | the measurement carries +-0.3 dB; 63 taps fit well inside it |
| Spur level | 1e-6 dB | coherent single-frequency correlation, noise-free |
| Image level | 1e-6 dB | coherent correlation, noise-free |
| Floor per step, 435 MHz | 0.1 dB from 28 dB up, 0.6 dB below | model built from the same table (a bookkeeping check, not independent); window response -0.265 dB applied; residual is the 8-bit quantiser (+0.15) and -0.5 dB at 8.7 to 19.7 dB (suspected quantiser interplay, not isolated) |
| rms per branch at 0.9 and 49.6 dB | 10 % | 49.6 dB capture includes unseparated antenna content |
| Clipping onset (byte rails > 0.1 %) | 32.8 dB +- one step | clip fitted on one station, nominal step sizes; measured steps differ by 0.7 to 3.8 dB |
| Byte rail fraction at 49.6 dB | 10 % to 45 % (measured 27.8, model 26.7) | depends on the unknown spectrum of the other content |
| Median envelope at 29.7 dB (scene-fit check) | 10 % (re-derived from the recording 0.568, model 0.542) | scene fitted to station and total power only; not in the stage 0 report |
| Median envelope at 32.8, 36.4, 49.6 dB (clip fit) | 4 % (re-derived 0.760, 0.967, 1.042; model 0.772, 0.983, 1.059) | pins the fit of c = 0.9 to one station; not in the stage 0 report, re-derived 2026-12-17 |
| Passband edges at 50, 75, 90 % Nyquist | 1.0 dB | FIR fit 0.3 dB, measurement noise 0.3 dB, estimator on noise input |

## Bench calibration (`test/bench-calibration-v3.test.ts`)

| Check | Value | Why |
| ----- | ----- | --- |
| Gain table | exact | 29 measured values, copied; equal pairs stay equal |
| Anchor, tone P dBm at 100 MHz, label 19.7 | P + 42.9 dBFS within 0.2 dB | the measurement itself carries about +/-2 dB absolute; 0.2 dB checks the model against its own anchor |
| Frequency response at table points and between | 1e-6 dB | table is the model; linear in dB |
| Own noise, six spot values | 1.5 dB | brief; estimator is a Hann periodogram median over 0.8 fs, 128 averages of 8192 points |
| Converter-limited rms per branch, lowest step | 0.47 to 0.52 LSB | measured 0.49 |
| Clip sweep (gains 19.7, 28, 49.6), tone | 0.8 dB | the knee rows (just below the rails) differ by up to 0.7 dB; anchor uncertainty +/-2 dB is larger |
| Clip sweep, rail fraction | 0.17 | knee rows: the model has no rails where the measurement has 0.16 at label 49.6, -70 dBm |
| Saturation +1.35 dBFS and 0.537 rails | 0.1 dB, 0.02 | the plateau is where the clip is best determined |
| Broadband clip, median envelope at 32.8, 36.4, 49.6 dB | 4 % | earlier fit, scene assumed white |
| Spur lines | 0.7 to 2.5 dB | coherent projection over 65536 samples of a noisy floor; absent lines below -75 dBFS (noise level there is about -80) |
| Direct-sampling spurs | 2.5 dB | single line, -74.3 dBFS each side |
| Determinism | byte-identical | same seed, any block split |

## HackRF One (`test/hackrf-one.test.ts`)

Checks of the model against hand arithmetic and documents. None of them is a measurement of a HackRF One.

| Check | Value | Why |
| ----- | ----- | --- |
| Gain steps, filter choice, RF path boundaries | exact | integer rules of the driver and firmware |
| Noise figure and full scale, hand-worked cascades | 0.005 dB | rounding of the hand arithmetic (three decimals) |
| Filter against the data-sheet points, 10 MHz setting | 3 dB | the points are typical or rounded; a fit of one order and one corner ratio |
| Filter against the documentation, 1.75 MHz setting | 3 dB at 1 MHz, 6.5 dB at 2 MHz | the real narrowest filter is less steep than the fit (2.5 and 6.2 dB off) |
| Tone, image and center spike level | 0.005 dB | noise-free correlation |
| Noise density at VGA 40 | 0.5 dB | periodogram mean over 1.2 MHz, filter ripple of the 63-tap FIR |
| Converter noise per branch | 0.005 LSB | data-sheet signal-to-noise ratio is 0.316 LSB; averaged over 16 dither offsets |
| Rail fraction, tone 20 dB over full scale | 0.005 | closed form 1 - (2/pi) asin(0.1) |
