# Numerical tolerances

Every tolerance asserted by `test/array.test.ts`, its value, and why. References come from `reference/make_fixtures.py`
(numpy float64, `np.linalg.eigh`, `np.linalg.inv`, direct correlation sums; seed 20261217). All inputs are float64 read
from the JSON vectors, so TypeScript and numpy run the same arithmetic in a different order and differ by rounding
only. "Measured" is the worst case over the vectors at the time of writing.

| Check | Value | Why |
| --- | --- | --- |
| Delay: recovered lag | exactly equal (integer) | Delay is an argmax over integer lags; cases at +7, -12 and 0 samples, SNR 10, 10 and 0 dB per channel, N = 512, search +-20. Peak is far above sidelobes (15.8 to 20.6 dB measured). |
| Delay: peak-to-sidelobe vs numpy | < 1e-9 dB | Ratio of two correlation magnitudes, each a sum of 512 products; rounding is about 1e-15 relative. Measured 1e-14 dB. |
| Delay: correlation peak vs numpy | < 1e-12 | Same sums, normalised. Measured 8e-16. |
| Calibration: phase, amplitude ratio, coherence vs numpy | < 1e-12 | Sums over N = 1024 samples of O(1) values, rounding about 1e-15. Measured 2e-15. |
| Planted gains recovered (20 dB SNR, N = 1024) | phase < 0.02 rad, amplitude within 2 percent | Statistical, not numerical. Noise sets the error (order 1/sqrt(N snr) = 0.003 rad); limits leave a factor of about 3 over the measured worst case. Measured phase error 1e-5 to 7e-3 rad (noise is on the reference too). |
| Calibrate then re-estimate: phase, amplitude, coherence | phase < 1e-12, amplitude within 1e-12 of 1, coherence unchanged to 1e-12 | The correction is the exact inverse of the measured complex gain, so only rounding remains. |
| Coherence of identical channels | `toBeCloseTo(.., 12)` of 1; independent noise < 0.01 | Identity is exact up to rounding. Independent noise gives about 1/N = 2.5e-4 expected; 0.01 is 40 times that. |
| Covariance vs numpy (M = 4, N = 256 or 512) | abs < 1e-12 | Mean of N products with values up to about 30; rounding about 5e-14 measured. |
| Forward-backward symmetry | `toBeCloseTo(.., 14)` | Persymmetric Hermitian by construction; entries are copies and averages of two numbers. |
| Eigenvalues vs `eigh`, M = 2, 4, 6, 8 and a repeated-eigenvalue case | abs < 1e-12 x largest eigenvalue | Jacobi converges to off-diagonal norm 1e-15 of the matrix norm; measured 1e-13 absolute on eigenvalues up to about 500 (relative 3e-16 to 1e-15). |
| Eigenvectors: unitarity, `A V = V diag(values)` | abs < 1e-12 and < 1e-11 x largest eigenvalue | Phase of an eigenvector is arbitrary and eigenvectors of a repeated value are not unique, so vectors are checked by these two identities, not against numpy. Residual scales with the largest eigenvalue. |
| Matrix inverse, `A A^-1` | abs < 1e-12 | M = 4 with condition number under about 100; rounding about 1e-14. |
| Bartlett, Capon vs numpy (5 cases, ULA and UCA, 1 and 2 sources, 181 or 360 angles) | relative < 1e-9 | Same formula in float64; measured 1.4e-14 (Bartlett), 5e-14 (Capon, loading 1e-3 of trace/M). |
| MUSIC vs numpy | relative < 1e-9 | The denominator is the noise-subspace leakage, small near peaks, so rounding is amplified; measured 1.7e-13 even at peaks, so 1e-9 keeps four digits of margin. |
| Peak angles from MUSIC and Capon (SNR 10 dB 1 source N = 256; 15 dB 2 sources N = 256) | within 2 degrees of truth | Statistical. 1-degree grid, 2-source separation 35 degrees on a 4-element array. Measured error 0 degrees on every case with this seed; 2 degrees allows one-grid-step-plus-bias for a different seed. Bartlett is asserted only for 1 source (it cannot resolve two sources 35 degrees apart on 4 elements). |
| Steering: broadside ones; 30 degree gives phase pi/2 per element; UCA values at azimuth 0 | `toBeCloseTo(.., 12)` | Closed-form values; trig rounding about 1e-16. |
| Synthetic plane wave: Bartlett power = M, delay-and-sum restores the source | `toBeCloseTo(.., 12)`; abs < 1e-12 | Exact identities for a noise-free unit-power wave; the sample covariance of a pure tone is exactly `a a^H`. |
| ULA front-back: `a(theta) = a(pi - theta)` | abs < 1e-12 | `sin` symmetry. |
| UCA beamformer: steered power equals source power; 180 degrees away below 0.6 of it | `toBeCloseTo(.., 10)`; < 0.6 | On-axis is exact. The 0.6 bound is loose on purpose: the 4-element UCA at 0.5 wavelength radius has a wide main lobe (power ratio 0.028 for a source 180 degrees away in this geometry, computed from the weights). |
