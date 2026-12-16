# Reference data from independent implementations

Scripts here produce expected values from SciPy (not from rftk) and write them to a JSON file that the tests read.
Run with `python -I validation/reference/<script>.py` in the pinned environment of `validation/README.md` (SciPy 1.15.1, NumPy 2.2.6, mpmath 1.3.0; before 2026-12-14: SciPy 1.13.1, NumPy 1.26, same numbers; SciPy 1.12 with NumPy 2
does not import). Regenerate and commit the JSON only when the script changes. The tests cite the script by name.

- `matrix-e.py` -> `matrix-e-reference.json`: RBW skirt and sweep time (AN 150), trace OBW and ACPR (numpy, scipy.stats), phase-noise profile integrals and exact Gaussian-phase EVM (mpmath), Butterworth band-pass phase and delay (scipy zpk), mixer line sets (numpy.fft) and image rejection (time-domain simulation), FDM-FM and transponder relations (ITU Handbook FSS), relativistic Doppler (mpmath).
- `filters.py` -> `filters-reference.json`: Butterworth band-pass |H|^2 (scipy.signal.butter analog zpk) and its
  numerically integrated equivalent noise bandwidth; ideal and finite-depth second-order notch (scipy.signal.freqs). Derivations: `docs/validation/filters-notes.md`.

The older closed-form benchmarks in `validation/benchmarks/` print values that are pasted into the tests.
- `modem.py` -> `modem-reference.json`: mpmath 40-digit erfc, Q, exact M-PSK (Craig) and square-QAM (PAM enumeration) symbol error rates, the ETSI EN 302 307-1 sec. 5.6 root-raised-cosine transfer function, inverse-Fourier-transform RC and RRC impulses (mpmath quad), RRC taps by `scipy.fft.irfft` with `scipy.signal.correlate` autocorrelation, and partial RC integrals. Read by `test/modem-scipy-crosscheck.test.ts`.
- `modem-error-rate-p2.py` -> `modem-error-rate-p2-reference.json` (Phase 2 modem batch): mpmath 60-digit Q, BPSK/QPSK/M-PSK/square-QAM error rates at 1e-1 to 1e-12, exact M-PSK SER (Craig) and Gray BER (phase density wedges), exact square-QAM SER and Gray BER (PAM-region enumeration). Derivations: `docs/validation/modem-notes.md`. Read by `test/p2modem-error-rate.test.ts`.
- modem-pulse-shaping-p2.py: ETSI 5.6 printed H(f) spectra, mpmath inverse-FT impulses, quadratures, dB relations.
- modem-dvbs2-p2.py: code-rate ratios and required C/N (mpmath); Table 13 literals are typed in the test.
- modem-adc-p2.py: ADC SQNR, in-band share, clipped-Gaussian SDR by quadrature, SNR combination (mpmath).
- modem-demod-filter-p2.py: time-domain pulse, ISI and Wiener-Hopf equaliser reference for demodFilterDistortion.
- modem-precision-p3.py: 50 to 120 digit mpmath references for the QAM low-error-rate and RC/RRC near-singularity precision fixes.
- `closed-form-a.py` -> `closed-form-a-reference.json`: independent references for the closed-form batch A (`test/closed-form-a.test.ts`): 60-digit Friis noise factors, noise rise, interference temperature, flux density, jammer-to-signal from separate one-way and echo link budgets with a root-found burn-through range, NumPy complex reflection and tanh lossy-line impedance and phasor powers, dB power sums, exact Reed-Solomon binomial tails (cross-checked with `scipy.stats.binom.sf`), a Monte Carlo constellation noise sigma, a simulated cubic IP3 versus compression, numerically solved T and Pi pads and a unitary coupler S matrix.
- `ip3-cascade.py` -> `ip3-cascade-reference.json`: 60-digit mpmath cascade third-order intercept in the input-referred form of Steer eqs. 7.2.13 and 7.2.16, with the printed Example 7.2.3 values. Read by `test/ip3-cascade.test.ts`.
- `radio-horizon.py` -> `radio-horizon-reference.json`: 60-digit mpmath effective Earth radius and radio-horizon distance from ITU-R P.2001-6 eq. A.2 (per terminal and summed), and the exact tangent length and arc of the sphere (error bound h/(4 R_e)). Read by `test/radio-horizon.test.ts`.
- `itu-maps-p840.py` -> `validation/fixtures/itu-maps/p840-9-l-tiles.json`: 2 x 2 grid-cell excerpts of the P.840-9 L(p) maps at the SG3 ValEx locations, ValEx expected values and scipy probes for `test/itu-maps-p840.test.ts` (needs the ITU map files locally).
- `itu-maps-p839.py` -> `validation/fixtures/itu-maps/p839-4-h0-tiles.json`: 2 x 2 cell excerpts of h0.txt at the SG3 ValEx sites, ValEx expected values and scipy probes for `test/itu-maps-p839.test.ts`.
- `itu-maps-p837.py` -> `validation/fixtures/itu-maps/p837-8-tiles.json`: 2 x 2 cell excerpts of MT_Month01..12.TXT and R001.TXT at the SG3 ValEx sites, ValEx expected values and scipy probes for `test/itu-maps-p837.test.ts`.
