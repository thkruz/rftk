# Numerical tolerances

Tolerances asserted by `test/stages.test.ts` (closed forms, one stage at a time) and `test/tables.test.ts` (table-driven
stages and two whole-chain checks). Both use the invented profile in `test/invented-profile.ts`; nothing here is a
measurement of a real device.

| Check | Value | Why |
| ----- | ----- | --- |
| Output change per gain step (processFloat) | 1e-9 dB | exact by construction; float rounding only |
| dBm to dBFS and back | 1e-12 dB | float rounding only |
| Quantisation error variance | 1/12 +- 5e-4 LSB^2 | standard error of the estimate is 1.2e-4 at 4e5 values |
| Quantisation error mean | +- 3e-3 LSB | standard error 4.6e-4 |
| Gaussian rail fraction | 5 sigma binomial + 1 % | closed form 2 (1 - Phi(127/127.5/sigma)); 1 % for the test generator |
| ADC noise plus DC, rms and mean per branch | 0.01 and 0.009 LSB | exact sum over the quantiser cells; 4e5 samples |
| Frequency offset | 1e-6 Hz | phase-difference estimator on a noise-free tone |
| Drift bound | 1e-12 ppm | sum of sinusoid amplitudes, exact |
| Drift rate against integral | 1e-6 ppm | central difference of the closed-form integral |
| Chunked clock phase | 1e-6 rad at chunk starts, phi''max T^2 / 8 inside | linear phase inside a 4096-sample chunk; about 1.5e-3 rad for the test profile at 1.5 GHz, 250 kS/s |
| Limiter against numeric first harmonic | 1e-6 | 20000-point quadrature of the clipped cosine |
| FIR against the table roll-off, 10 to 98 % Nyquist | 0.3 dB | 63 taps fit well inside it |
| Spur level | 1e-6 dB | coherent single-frequency correlation, noise-free |
| Image level | 1e-6 dB | coherent correlation, noise-free |
| Passband edges at 50, 75, 90 % Nyquist | 1.0 dB | FIR fit 0.3 dB, estimator on noise input |
| FIR at the 1.0 table point | 0.4 dB | the end of the span is the hardest point for the design |
| Table interpolation, spur heights, full scale with response | 1e-9 or better | the table is the model |
| Fixed and direct spur power | 1e-6 dB | coherent correlation, noise-free |
| Strongly clipped envelope | 5e-4 | tends to 4c/pi |
| Front-end noise density | 0.1 dB | 2e5 complex samples |
| Determinism | byte-identical | same seed, any block split |
