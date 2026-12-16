# Metrics, definitions and tolerances

Every tolerance below comes from the statistics or the numerics of the estimator, written down before any recording is seen. None is
fitted to data. The harness computes them from the recording's own size and measured spectrum (`harness.ts`), and prints each one
in the report next to the difference it bounds. Round 1 uses a coverage factor of K = 5 standard deviations wherever a standard
deviation is used.

Units: full scale (FS) is 1.0 for the decoded cu8 value, and a complex exponential of amplitude 1 is 0 dBFS. N = 4096 is the
production Welch segment, M = floor(L / N) the number of segments of L samples, and f_s the sample rate from the metadata.

## 1. Metrics

| Metric | Definition | Applies to |
| --- | --- | --- |
| `noise_psd_dbfs_hz` | mean(P_k) N / (ENBW f_s) over bins with 0.1 f_s/2 <= abs(f) <= 0.8 f_s/2 and abs(f) above 1.5 kHz, in dBFS/Hz. P_k = abs(FFT(w x))^2 / (sum w)^2 (Hann), ENBW = N sum w^2 / (sum w)^2. White noise of power sigma^2 per complex sample gives E[P_k] = sigma^2 ENBW / N, so the PSD is sigma^2 / f_s. | noise |
| `noise_psd_rect_dbfs_hz` | The same with the rectangular window (ENBW = 1). | noise |
| `enbw_hann_vs_rect_db` | `noise_psd_dbfs_hz` minus `noise_psd_rect_dbfs_hz`. Zero when the ENBW correction is right. | noise |
| `parseval_total_power_db` | 10 log10(sum(P_k) / ENBW) minus 10 log10(mean abs(x)^2). Zero when the spectrum scaling is right. | both |
| `dc_i`, `dc_q`, `dc_spike_db` | Mean of I and Q; power in the 5 bins around DC against 5 times the median of bins 10 to 100. | both, reported |
| `iq_gain_imbalance_db`, `iq_phase_error_deg` | 10 log10(var I / var Q) and asin(cov(I,Q) / sqrt(var I var Q)) of the mean-removed samples. Exact for circular noise; approximate for a signal. | both, reported |
| `channel_power_dbfs` | mean(P_k over the unmasked bins in the channel) times (all bins in the channel) / ENBW, channel = 200 kHz centred on the station. The bins within 1.5 kHz of DC are masked (the RTL DC spike) and replaced by the mean of the rest. | fm |
| `acr_upper_db`, `acr_lower_db` | Channel power divided by the power of the same-width channel centred 200 kHz above or below. | fm |
| `cfo_hz` | Offset of the carrier from the station frequency: the constant term of a least-squares fit of the quadrature-demodulated frequency to constant + sinusoid at the dominant modulating frequency. | fm |
| `mod_freq_hz` | The dominant modulating frequency: Hann periodogram peak of the demodulated frequency, refined. | fm |
| `peak_dev_hz` | Amplitude of that sinusoid in the demodulated frequency. For a single tone this is the peak deviation; for programme material it is the amplitude of the dominant component and is a lower bound on the peak. | fm |
| `peak_dev_empirical_hz` | 99.9th percentile of the absolute demodulated frequency about its median (NumPy only). | fm, reported |
| `fm_deviation_plausible` | `peak_dev_hz` <= 75 kHz x 1.05. | fm |

Quadrature demodulation is angle(y[n] conj(y[n-1])) / (2 pi). The channel is extracted from the 2.048 MS/s file in one documented
way, written twice (TypeScript and NumPy): subtract the complex mean, mix the station to 0 Hz, apply a 301-tap windowed-sinc
low-pass (cutoff 110 kHz, symmetric Hann window, unity DC gain), keep every 8th output once the filter is full (256 kS/s).

Not applicable: noise metrics on an FM recording (a signal is in the band) and FM metrics on a terminated input.

## 2. Backend against backend (`backend-vs-ts`), and the matched reference

Same data, same estimator: the only difference is arithmetic. The NumPy reference in matched mode (`reference-matched`) uses the
same N, window and segments in f64.

* Spectral quantities (dB): the production FFT is f32. Higham's normwise bound for a radix-2 FFT gives a relative error of order
  eps log2(N) in the transform; spread over N bins the per-bin rms error in P units is e = 4 eps32 log2(N) sqrt(T / N), where T = sum P_k
  (eps32 = 2^-24; the factor 4 covers f32 twiddles). The relative error of a band mean is bounded by 8 (2 r + r^2) with
  r = e / sqrt(mean P in the band), plus 4 eps32 x 100 for the float32 dBFS output values. That relative bound is converted to dB, doubled
  for a ratio (ACR, `enbw_hann_vs_rect_db`). For the noise recording at N = 4096 it is about 3e-4 dB.
* Frequency quantities (Hz): the decimated IQ is rounded to f32 (relative 2^-24 on each component, so at most 2 x 2^-24 rad per
  increment), and the fits sum L terms in f64. Bound: f_dec (8 eps32 + 4 L eps64), about 0.12 Hz at 256 kS/s.

## 3. Reference with an independent estimator (`reference-independent`)

The statistical comparison. The reference runs a different Welch configuration on the same samples: N = 8192, Hann, 50 % overlap.
Both are unbiased for the band mean of the PSD, so the difference has a random part and an edge part.

* Variance of a band mean of a Welch estimate of a Gaussian process with PSD S over bins k in the band, M effective segments:
  `sd = sqrt(c sum(S_k^2) / M) / sum(S_k)`. The data's own P_k stands in for S_k. c is the bin-correlation factor of the window,
  c = 1 + 2 (rho1^2 + rho2^2) = 1.944 for Hann (rho1 = 2/3, rho2 = 1/6 are the Fourier coefficients of w^2 at lags 1 and 2 over
  the zero-lag coefficient), and 1 for the rectangular window. For white noise this is 1 / sqrt(M K / 1.944) for K bins.
* The reference has M0 = L / 8192 non-overlapped segments, 2 M0 - 1 overlapped ones, and the effective count is
  (2 M0 - 1) / (1 + 2 rho) with rho = 1/6, the power correlation of neighbouring 50 % overlapped Hann segments.
* Tolerance (relative): K sqrt(sd_prod^2 + sd_ref^2) plus the edge term (bin_prod + bin_ref) / band width: at most one bin of each
  estimator moves in or out at each end of the band. The two estimators use the same samples, so they are positively correlated and
  the independent-sum is conservative. ACR adds the same for the second channel (and the edge term twice).
* For `mod_freq_hz` the independent peak search must agree within one Rayleigh cell of the demodulated record, f_dec / L_dec (1 Hz for 1 s).

The reference fits the deviation and the carrier offset at the modulating frequency the production run found (handed over as a
parameter), because a fit at a different frequency measures a different component of programme audio. It finds its own modulating
frequency independently and the two are compared as above.

## 4. Self-consistency (`consistency`)

* ENBW: Hann and rectangular PSD of the same noise agree. Tolerance K sqrt(sd_hann^2 + sd_rect^2), converted to dB (independent-sum, conservative).
* Parseval: sum(P_k)/ENBW equals the time-domain mean power. For a Gaussian process, the variance of a mean power over L samples is
  (1/L) N sum(S^2) / (sum S)^2; tolerance K sqrt(2) times its square root (two estimators).
* Gain sweep (several noise recordings): the floor does not fall when the gain rises, to K sqrt(2) sd of the band means.

## 5. Known truth (`truth`, synthetic recordings only)

A synthetic file carries a `.truth.json` with the generator's parameters.

* Noise PSD: truth is (sigma^2 (1 + g^2) + 2 q^2/12) / f_s, with sigma the analogue noise per component, g the Q gain error, q = 1/127.5 the LSB
  (Sheppard's correction for rounding to the 8-bit grid). Tolerance K sd_prod, converted to dB.
* Channel power: truth is carrier power times the Bessel-line fraction inside the channel, sum of J_k(beta)^2 over lines inside it, plus the noise
  density times the channel's bin count times the bin width. The carrier power is A^2 (1 + g^2) / 2 after the IQ imbalance. Tolerance K sd_prod
  (Gaussian-process variance of the whole band, conservative for a constant-envelope signal).
* ACR: truth is that channel power over the noise power in a noise-only channel; tolerance K sqrt(sd_ch^2 + sd_adj^2).
* Carrier offset: sample noise on the demodulated frequency is bounded by white phase noise, sigma_phi = sqrt(Pn / (2 A^2)) rad per sample
  (Pn is the noise power in the filter's noise bandwidth), increment noise sqrt(2) sigma_phi / (2 pi) f_dec. The mean over L_dec increments
  has K sd / sqrt(L_dec); the sinusoid amplitude has K sd sqrt(2 / L_dec) plus the filter's gain error over the signal extent
  (computed from the taps) times the deviation. These ignore the low-pass correlation of the noise, so they are conservative.
* Modulating frequency: one Rayleigh cell, f_dec / L_dec.
* DC, imbalance: reported, compared in the self-test with the injected values (not graded by the harness).

## 6. What each synthetic mutation tests

The self-test (`selftest.ts`) injects each of these and requires the named group to fail while a group the error does not touch stays green:

| Mutation | Fails | Stays green |
| --- | --- | --- |
| Metadata sample rate 2.0 MS/s instead of 2.048 | truth | |
| Noise power +10 % | truth (noise PSD) | backend-vs-ts (all backends see the same file) |
| Deviation 27.5 kHz instead of 25 kHz | truth (`peak_dev_hz`) | backend-vs-ts |
| Carrier offset 1 kHz off | truth (`cfo_hz`) | backend-vs-ts |
| Production input scaled 5 % (reference keeps the original) | reference-matched, reference-independent, truth | backend-vs-ts |
| One backend biased by 0.01 dB | backend-vs-ts | consistency |
