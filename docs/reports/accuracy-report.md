# rftk numerical accuracy report

Version 0.0.0-development, revision b7dd179-dirty, 2026-12-17T12:22:33.716Z, Node v24.22.1. 12235 recorded checks.

Numerical agreement with a published standard shows implementation fidelity only. It says nothing about how well the
standard predicts real links; see the "Physical model uncertainty" column in docs/models/*.md.

**Problems:** none.

## Models

| Model | Status | Method | Outputs | Checks | Failed | Uncovered branches | Unsupported |
| --- | --- | --- | ---: | ---: | ---: | --- | --- |
| PROP-RAIN-P838 | validated | ITU-R P.838-3 | 7 | 448 | 0 | oblique tilt (e.g. 45 circular) | none |
| PROP-RAIN-P618 | partially-validated | ITU-R P.618-14 section 2.2.1.1 | 9 | 576 | 0 | elevation < 5 deg curved-Earth slant length, elevation < 25 deg beta term | P.837 rain-rate and P.839 rain-height maps (caller supplies R0.01 and hR); frequency scaling, site diversity |
| PROP-GAS-P676-SPECIFIC | validated | ITU-R P.676-13 Annex 1 eq. 1-9 | 7 | 1080 | 0 | none | none |
| PROP-GAS-P676-A1-SLANT | validated | ITU-R P.676-13 Annex 1 section 2.2.1 with P.835-6 mean annual global atmosphere and P.453 | 15 | 7388 | 0 | none | negative apparent elevation (section 2.2.2); seasonal/latitude P.835 profiles |
| PROP-GAS-P676-A2-INST | partially-validated | ITU-R P.676-13 Annex 2 sections 1.1 and 2.1 | 9 | 90 | 0 | h0 interpolated between nodes, C and Ku band | Annex 2 Weibull approximation (section 2.4); elevation < 5 deg |
| PROP-GAS-P676-A2-STAT | partially-validated | ITU-R P.676-13 Annex 2 sections 1.2 and 2.3 (eq 32-34, 40-41); ITU-R P.2145-0 sections 2.1 and 2.2 map interpolation with height scaling | 0 | 0 | 0 | P.2145-0 monthly maps | Weibull approximation (Annex 2 section 2.4); monthly P.2145-0 maps are untested (same code path) |
| FUND-FSPL | validated | 20 log10(4 pi d f / c) | 1 | 1 | 0 | none | none |
| FUND-MISMATCH | validated | lossless line, resistive load | 3 | 3 | 0 | none | complex loads; lossy lines |
| NOISE-THERMAL | validated | SI exact k | 2 | 2 | 0 | none | quantum noise correction |
| NOISE-NF | validated | T0 = 290 K | 1 | 1 | 0 | none | none |
| NOISE-CASCADE | validated | Friis | 1 | 2 | 0 | none | mismatch between stages |
| NOISE-SKY | validated | uniform slab radiative transfer | 1 | 1 | 0 | none | none |
| LINK-COMBINE | validated | reciprocal sum | 1 | 1 | 0 | none | none |
| AMP-MODEL | validated | Saleh 1981 closed forms; Rapp smooth-limiter; datasheet P1dB/Psat conversion | 43 | 43 | 0 | none | memory polynomial and Volterra models; temperature and frequency dependence |
| AMP-IM3 | validated | two-tone Fourier projection of the AM/AM and AM/PM curve; OIP3 line | 181 | 181 | 0 | none | unequal tones; modulated multi-carrier loading |
| ANT-GAIN-01 | partially-validated | G = eta (pi D / lambda)^2; Ruze surface error; blockage efficiency | 1 | 1 | 0 | Ruze and blockage | shaped reflectors; near-field gain |
| ANT-PAT-01 | partially-validated | parabolic main lobe, G1 plateau, ITU-R S.580-6 and S.465-6 envelopes | 1 | 1 | 0 | S.465-6 envelope | cross-polar patterns (S.1428, S.731); Recommendation F.1245 fixed-wireless patterns beyond the implemented envelope |
| PROP-SCINT-P618 | validated | ITU-R P.618-14 section 2.4.1 | 6 | 288 | 0 | elevation < 20 deg or other antenna sizes | P.453 Nwet map; frequencies outside 4-20 GHz |
| PROP-CLOUD-P840 | validated | ITU-R P.840-9 Annex 1 eq. (2)-(13) | 5 | 160 | 0 | none | L_red digital map lookup (caller supplies L_red) |
| PROP-CLOUD-P840-LN | validated | ITU-R P.840-9 Annex 1 eq. (15) | 1 | 32 | 0 | none | m_L, sigma_L, P_L digital map lookup (caller supplies them) |
| PROP-RAIN-P837 | validated | ITU-R P.837-8 Annex 1 steps 1-8 (checked against P.837-7 workbook) | 2 | 70 | 0 | none | MT and temperature digital map lookup (caller supplies monthly values); P.837-8 monthly-statistics variant |
| PROP-RAIN-P839 | validated | ITU-R P.839-4 hR = h0 + 0.36 km | 1 | 8 | 0 | none | h0 digital map lookup (caller supplies h0) |
| PROP-TOTAL-P618 | validated | ITU-R P.618-14 section 2.5, eq 65-66 | 1 | 68 | 0 | none | none |
| PROP-DEPOL-P618 | validated | ITU-R P.618-14 section 4.1, eq 71-78 | 9 | 504 | 0 | none | none |
| PROP-SCINT-DEEP-P618 | validated | ITU-R P.618-14 section 2.4.2, eq 50-56 | 3 | 162 | 0 | none | none |
| PROP-SCINT-SHALLOW-P618 | validated | ITU-R P.618-14 section 2.4.3, eq 57-64, with ITU-R P.834-9 eq 13-14 apparent elevation | 11 | 594 | 0 | none | none |
| LINK-AVAIL-P618 | validated | ITU-R P.618-14 section 2.2.1.1 eq 8 solved numerically for p | 1 | 60 | 0 | none | none |
| LINK-LOSSY-LINE-ABCD | validated | Telegrapher's solution, chain matrix [[cosh gl, Z0 sinh gl], [sinh gl / Z0, cosh gl]]; derived in derivations.md#lossy-line-abcd and checked against Steer, Microwave and RF Design II: Transmission Lines, section 2.5.3 (input impedance of a lossy line) | 127 | 127 | 0 | none | Complex characteristic impedance; Frequency dependence of alpha and beta |
| PROP-TDOA-FDOA-RELAYED | validated | In-repo derivation (derivations.md#relayed-tdoa-fdoa): path L = |p_e - p_k| + |p_k - p_s|, TDOA = (L1 - L2) / c, FDOA = -(1/c)[f_up (dU1/dt - dU2/dt) + f_dn (dD1/dt - dD2/dt)] with U the uplink leg, D the downlink leg, f_up and f_dn the uplink and downlink carrier frequencies (a transponder translates the carrier) | 155 | 155 | 0 | none | Unequal relay frequency translation offsets; Earth blockage of a leg |
| INST-RBW-RC | validated | closed-form flat top plus roll-off bands (whole-line closed form inside a band, short Gauss-Legendre quadrature near the corner frequencies) of the unit-peak raised-cosine power spectrum against the Gaussian RBW power response; single-point and trace functions share the code (derivations.md#raised-cosine-through-gaussian-rbw) | 21 | 188 | 0 | none | non-Nyquist or regrown spectra |

## Outputs

| Model | Output | Data | Unit | Checks | Distinct inputs | Pass | Fail | Max abs err | Max rel err | Mean signed | p95 abs | Evidence | Domain covered |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| AMP-IM3 | IM3-CIM3-10 | public | dB | 1 | 1 | 1 | 0 | 7.11e-15 | 2.95e-16 | 7.11e-15 | 7.11e-15 | independent-benchmark |  |
| AMP-IM3 | IM3-CIM3-20 | public | dB | 1 | 1 | 1 | 0 | 6.39e-14 | 1.49e-15 | 6.39e-14 | 6.39e-14 | independent-benchmark |  |
| AMP-IM3 | IM3-CIM3-3 | public | dB | 1 | 1 | 1 | 0 | 5.33e-15 | 3.90e-16 | 5.33e-15 | 5.33e-15 | independent-benchmark |  |
| AMP-IM3 | IM3-CIM3-30 | public | dB | 1 | 1 | 1 | 0 | 2.28e-12 | 3.63e-14 | -2.28e-12 | 2.28e-12 | independent-benchmark |  |
| AMP-IM3 | IM3-CIM3-6 | public | dB | 1 | 1 | 1 | 0 | 3.55e-15 | 2.01e-16 | -3.55e-15 | 3.55e-15 | independent-benchmark |  |
| AMP-IM3 | IM3-CUBIC-40 | public | dB | 1 | 1 | 1 | 0 | 8.69e-4 | 1.01e-5 | 8.69e-4 | 8.69e-4 | analytical-limit |  |
| AMP-IM3 | IM3-CUBIC-50 | public | dB | 1 | 1 | 1 | 0 | 8.69e-5 | 8.19e-7 | 8.69e-5 | 8.69e-5 | analytical-limit |  |
| AMP-IM3 | IM3-CUBIC-PM-40 | public | dB | 1 | 1 | 1 | 0 | 1.44e-3 | 1.73e-5 | 1.44e-3 | 1.44e-3 | analytical-limit |  |
| AMP-IM3 | IM3-PERTONE-10 | public | dB | 1 | 1 | 1 | 0 | 3.55e-15 | 4.34e-16 | -3.55e-15 | 3.55e-15 | independent-benchmark |  |
| AMP-IM3 | IM3-PERTONE-20 | public | dB | 1 | 1 | 1 | 0 | 3.55e-15 | 2.08e-16 | -3.55e-15 | 3.55e-15 | independent-benchmark |  |
| AMP-IM3 | IM3-PERTONE-3 | public | dB | 1 | 1 | 1 | 0 | 8.88e-16 | 1.89e-16 | 8.88e-16 | 8.88e-16 | independent-benchmark |  |
| AMP-IM3 | IM3-PERTONE-30 | public | dB | 1 | 1 | 1 | 0 | 1.78e-14 | 6.58e-16 | 1.78e-14 | 1.78e-14 | independent-benchmark |  |
| AMP-IM3 | IM3-PERTONE-6 | public | dB | 1 | 1 | 1 | 0 | 2.66e-15 | 4.66e-16 | -2.66e-15 | 2.66e-15 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--10-cim3 | public | dB | 1 | 1 | 1 | 0 | 1.39e-11 | 2.67e-13 | 1.39e-11 | 1.39e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--10-im3 | public | dB | 1 | 1 | 1 | 0 | 1.92e-11 | 5.44e-13 | -1.92e-11 | 1.92e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--10-pertone | public | dB | 1 | 1 | 1 | 0 | 5.23e-12 | 3.09e-13 | -5.23e-12 | 5.23e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--20-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.40e-10 | 3.33e-12 | 2.40e-10 | 2.40e-10 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--20-im3 | public | dB | 1 | 1 | 1 | 0 | 3.08e-10 | 4.73e-12 | -3.08e-10 | 3.08e-10 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--20-pertone | public | dB | 1 | 1 | 1 | 0 | 2.71e-12 | 3.89e-13 | 2.71e-12 | 2.71e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--30-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.66e-9 | 2.89e-11 | 2.66e-9 | 2.66e-9 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--30-im3 | public | dB | 1 | 1 | 1 | 0 | 2.59e-9 | 2.73e-11 | -2.59e-9 | 2.59e-9 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--30-pertone | public | dB | 1 | 1 | 1 | 0 | 1.64e-12 | 5.44e-13 | -1.64e-12 | 1.64e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--40-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.68e-8 | 2.39e-10 | 2.68e-8 | 2.68e-8 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--40-im3 | public | dB | 1 | 1 | 1 | 0 | 2.66e-8 | 2.13e-10 | -2.66e-8 | 2.66e-8 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--40-pertone | public | dB | 1 | 1 | 1 | 0 | 4.20e-11 | 3.22e-12 | 4.20e-11 | 4.20e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--5-cim3 | public | dB | 1 | 1 | 1 | 0 | 5.53e-11 | 1.31e-12 | 5.53e-11 | 5.53e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--5-im3 | public | dB | 1 | 1 | 1 | 0 | 2.93e-11 | 1.42e-12 | 2.93e-11 | 2.93e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--5-pertone | public | dB | 1 | 1 | 1 | 0 | 1.55e-11 | 7.10e-13 | -1.55e-11 | 1.55e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--50-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.67e-7 | 2.02e-9 | 2.67e-7 | 2.67e-7 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--50-im3 | public | dB | 1 | 1 | 1 | 0 | 2.67e-7 | 1.72e-9 | -2.67e-7 | 2.67e-7 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--50-pertone | public | dB | 1 | 1 | 1 | 0 | 4.88e-11 | 2.12e-12 | -4.88e-11 | 4.88e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-0-cim3 | public | dB | 1 | 1 | 1 | 0 | 3.85e-11 | 1.17e-12 | -3.85e-11 | 3.85e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-0-im3 | public | dB | 1 | 1 | 1 | 0 | 3.47e-13 | 5.29e-14 | 3.47e-13 | 3.47e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-0-pertone | public | dB | 1 | 1 | 1 | 0 | 4.18e-11 | 1.58e-12 | 4.18e-11 | 4.18e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-10-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.47e-11 | 1.37e-12 | -2.47e-11 | 2.47e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-10-im3 | public | dB | 1 | 1 | 1 | 0 | 1.29e-11 | 8.56e-13 | -1.29e-11 | 1.29e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-10-pertone | public | dB | 1 | 1 | 1 | 0 | 3.76e-11 | 1.13e-12 | -3.76e-11 | 3.76e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-14-cim3 | public | dB | 1 | 1 | 1 | 0 | 4.36e-11 | 2.99e-12 | 4.36e-11 | 4.36e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-14-im3 | public | dB | 1 | 1 | 1 | 0 | 2.96e-12 | 1.48e-13 | 2.96e-12 | 2.96e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-14-pertone | public | dB | 1 | 1 | 1 | 0 | 4.65e-11 | 1.35e-12 | 4.65e-11 | 4.65e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-20-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.11e-11 | 1.82e-12 | -2.11e-11 | 2.11e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-20-im3 | public | dB | 1 | 1 | 1 | 0 | 2.69e-11 | 1.12e-12 | -2.69e-11 | 2.69e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-20-pertone | public | dB | 1 | 1 | 1 | 0 | 4.80e-11 | 1.35e-12 | -4.80e-11 | 4.80e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-3-cim3 | public | dB | 1 | 1 | 1 | 0 | 1.61e-11 | 5.80e-13 | -1.61e-11 | 1.61e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-3-im3 | public | dB | 1 | 1 | 1 | 0 | 6.51e-12 | 5.77e-12 | -6.51e-12 | 6.51e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-3-pertone | public | dB | 1 | 1 | 1 | 0 | 2.74e-11 | 9.48e-13 | 2.74e-11 | 2.74e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-6-cim3 | public | dB | 1 | 1 | 1 | 0 | 9.41e-12 | 4.08e-13 | -9.41e-12 | 9.41e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-6-im3 | public | dB | 1 | 1 | 1 | 0 | 6.22e-14 | 7.85e-15 | 6.22e-14 | 6.22e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-6-pertone | public | dB | 1 | 1 | 1 | 0 | 6.47e-13 | 2.08e-14 | 6.47e-13 | 6.47e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-8-cim3 | public | dB | 1 | 1 | 1 | 0 | 3.98e-11 | 1.95e-12 | 3.98e-11 | 3.98e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-8-im3 | public | dB | 1 | 1 | 1 | 0 | 4.21e-11 | 3.57e-12 | 4.21e-11 | 4.21e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-8-pertone | public | dB | 1 | 1 | 1 | 0 | 1.81e-11 | 5.61e-13 | -1.81e-11 | 1.81e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--10-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.10e-9 | 2.33e-11 | 2.10e-9 | 2.10e-9 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--10-im3 | public | dB | 1 | 1 | 1 | 0 | 2.15e-9 | 2.94e-11 | -2.15e-9 | 2.15e-9 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--10-pertone | public | dB | 1 | 1 | 1 | 0 | 4.92e-11 | 2.89e-12 | -4.92e-11 | 4.92e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--20-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.16e-7 | 1.66e-9 | 2.16e-7 | 2.16e-7 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--20-im3 | public | dB | 1 | 1 | 1 | 0 | 2.16e-7 | 1.75e-9 | -2.16e-7 | 2.16e-7 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--20-pertone | public | dB | 1 | 1 | 1 | 0 | 1.70e-12 | 2.44e-13 | 1.70e-12 | 1.70e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--5-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.12e-10 | 3.02e-12 | 2.12e-10 | 2.12e-10 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--5-im3 | public | dB | 1 | 1 | 1 | 0 | 2.41e-10 | 5.01e-12 | -2.41e-10 | 2.41e-10 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--5-pertone | public | dB | 1 | 1 | 1 | 0 | 2.92e-11 | 1.33e-12 | -2.92e-11 | 2.92e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-0-cim3 | public | dB | 1 | 1 | 1 | 0 | 6.66e-11 | 1.32e-12 | 6.66e-11 | 6.66e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-0-im3 | public | dB | 1 | 1 | 1 | 0 | 5.92e-12 | 2.54e-13 | -5.92e-12 | 5.92e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-0-pertone | public | dB | 1 | 1 | 1 | 0 | 3.93e-11 | 1.46e-12 | -3.93e-11 | 3.93e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-10-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.77e-11 | 1.51e-12 | -2.77e-11 | 2.77e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-10-im3 | public | dB | 1 | 1 | 1 | 0 | 3.32e-11 | 2.06e-12 | -3.32e-11 | 3.32e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-10-pertone | public | dB | 1 | 1 | 1 | 0 | 3.91e-11 | 1.13e-12 | 3.91e-11 | 3.91e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-14-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.40e-11 | 1.80e-12 | 2.40e-11 | 2.40e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-14-im3 | public | dB | 1 | 1 | 1 | 0 | 4.06e-12 | 1.83e-13 | 4.06e-12 | 4.06e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-14-pertone | public | dB | 1 | 1 | 1 | 0 | 2.80e-11 | 7.90e-13 | 2.80e-11 | 2.80e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-20-cim3 | public | dB | 1 | 1 | 1 | 0 | 3.51e-12 | 3.33e-13 | 3.51e-12 | 3.51e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-20-im3 | public | dB | 1 | 1 | 1 | 0 | 1.11e-11 | 4.38e-13 | -1.11e-11 | 1.11e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-20-pertone | public | dB | 1 | 1 | 1 | 0 | 7.63e-12 | 2.12e-13 | -7.63e-12 | 7.63e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-3-cim3 | public | dB | 1 | 1 | 1 | 0 | 1.97e-11 | 5.08e-13 | 1.97e-11 | 1.97e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-3-im3 | public | dB | 1 | 1 | 1 | 0 | 2.78e-12 | 3.10e-13 | -2.78e-12 | 2.78e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-3-pertone | public | dB | 1 | 1 | 1 | 0 | 3.69e-11 | 1.24e-12 | 3.69e-11 | 3.69e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-6-cim3 | public | dB | 1 | 1 | 1 | 0 | 1.43e-11 | 5.04e-13 | 1.43e-11 | 1.43e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-6-im3 | public | dB | 1 | 1 | 1 | 0 | 3.84e-12 | 9.76e-13 | -3.84e-12 | 3.84e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-6-pertone | public | dB | 1 | 1 | 1 | 0 | 2.05e-11 | 6.33e-13 | 2.05e-11 | 2.05e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-8-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.06e-12 | 9.06e-14 | 2.06e-12 | 2.06e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-8-im3 | public | dB | 1 | 1 | 1 | 0 | 2.55e-11 | 2.34e-12 | 2.55e-11 | 2.55e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-8-pertone | public | dB | 1 | 1 | 1 | 0 | 2.76e-11 | 8.20e-13 | 2.76e-11 | 2.76e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-0-cim3 | public | dB | 1 | 1 | 1 | 0 | 6.40e-9 | 6.42e-11 | 6.40e-9 | 6.40e-9 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-0-im3 | public | dB | 1 | 1 | 1 | 0 | 6.38e-9 | 8.77e-11 | -6.38e-9 | 6.38e-9 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-0-pertone | public | dB | 1 | 1 | 1 | 0 | 2.42e-11 | 8.98e-13 | 2.42e-11 | 2.42e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-10-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.39e-11 | 1.32e-12 | 2.39e-11 | 2.39e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-10-im3 | public | dB | 1 | 1 | 1 | 0 | 9.83e-12 | 5.81e-13 | -9.83e-12 | 9.83e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-10-pertone | public | dB | 1 | 1 | 1 | 0 | 1.41e-11 | 4.02e-13 | 1.41e-11 | 1.41e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-14-cim3 | public | dB | 1 | 1 | 1 | 0 | 3.61e-11 | 2.92e-12 | -3.61e-11 | 3.61e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-14-im3 | public | dB | 1 | 1 | 1 | 0 | 1.88e-11 | 8.06e-13 | -1.88e-11 | 1.88e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-14-pertone | public | dB | 1 | 1 | 1 | 0 | 4.50e-11 | 1.26e-12 | 4.50e-11 | 4.50e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-20-cim3 | public | dB | 1 | 1 | 1 | 0 | 1.18e-11 | 1.15e-12 | 1.18e-11 | 1.18e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-20-im3 | public | dB | 1 | 1 | 1 | 0 | 4.45e-11 | 1.72e-12 | -4.45e-11 | 4.45e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-20-pertone | public | dB | 1 | 1 | 1 | 0 | 3.27e-11 | 9.10e-13 | -3.27e-11 | 3.27e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-3-cim3 | public | dB | 1 | 1 | 1 | 0 | 1.63e-10 | 2.34e-12 | 1.63e-10 | 1.63e-10 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-3-im3 | public | dB | 1 | 1 | 1 | 0 | 2.45e-10 | 6.16e-12 | -2.45e-10 | 2.45e-10 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-3-pertone | public | dB | 1 | 1 | 1 | 0 | 1.82e-11 | 6.08e-13 | 1.82e-11 | 1.82e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-6-cim3 | public | dB | 1 | 1 | 1 | 0 | 4.74e-11 | 1.16e-12 | 4.74e-11 | 4.74e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-6-im3 | public | dB | 1 | 1 | 1 | 0 | 1.25e-11 | 1.57e-12 | -1.25e-11 | 1.25e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-6-pertone | public | dB | 1 | 1 | 1 | 0 | 2.51e-11 | 7.64e-13 | -2.51e-11 | 2.51e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-8-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.72e-11 | 1.04e-12 | 2.72e-11 | 2.72e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-8-im3 | public | dB | 1 | 1 | 1 | 0 | 3.03e-12 | 3.67e-13 | -3.03e-12 | 3.03e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-8-pertone | public | dB | 1 | 1 | 1 | 0 | 5.79e-12 | 1.69e-13 | -5.79e-12 | 5.79e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--10-cim3 | public | dB | 1 | 1 | 1 | 0 | 7.08e-11 | 1.29e-12 | 7.08e-11 | 7.08e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--10-im3 | public | dB | 1 | 1 | 1 | 0 | 3.72e-11 | 9.82e-13 | -3.72e-11 | 3.72e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--10-pertone | public | dB | 1 | 1 | 1 | 0 | 3.36e-11 | 1.98e-12 | 3.36e-11 | 3.36e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--20-cim3 | public | dB | 1 | 1 | 1 | 0 | 3.10e-10 | 4.14e-12 | 3.10e-10 | 3.10e-10 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--20-im3 | public | dB | 1 | 1 | 1 | 0 | 2.31e-10 | 3.40e-12 | -2.31e-10 | 2.31e-10 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--20-pertone | public | dB | 1 | 1 | 1 | 0 | 7.42e-13 | 1.06e-13 | -7.42e-13 | 7.42e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--30-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.64e-9 | 2.78e-11 | 2.64e-9 | 2.64e-9 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--30-im3 | public | dB | 1 | 1 | 1 | 0 | 2.56e-9 | 2.62e-11 | -2.56e-9 | 2.56e-9 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--30-pertone | public | dB | 1 | 1 | 1 | 0 | 9.68e-13 | 3.21e-13 | 9.68e-13 | 9.68e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--40-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.72e-8 | 2.37e-10 | 2.72e-8 | 2.72e-8 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--40-im3 | public | dB | 1 | 1 | 1 | 0 | 2.75e-8 | 2.15e-10 | -2.75e-8 | 2.75e-8 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--40-pertone | public | dB | 1 | 1 | 1 | 0 | 4.14e-11 | 3.18e-12 | -4.14e-11 | 4.14e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--5-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.41e-11 | 5.35e-13 | 2.41e-11 | 2.41e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--5-im3 | public | dB | 1 | 1 | 1 | 0 | 2.56e-11 | 1.11e-12 | 2.56e-11 | 2.56e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--5-pertone | public | dB | 1 | 1 | 1 | 0 | 4.97e-11 | 2.27e-12 | 4.97e-11 | 4.97e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--50-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.73e-7 | 2.03e-9 | 2.73e-7 | 2.73e-7 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--50-im3 | public | dB | 1 | 1 | 1 | 0 | 2.74e-7 | 1.73e-9 | -2.74e-7 | 2.74e-7 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--50-pertone | public | dB | 1 | 1 | 1 | 0 | 4.76e-11 | 2.07e-12 | 4.76e-11 | 4.76e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-0-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.02e-11 | 5.73e-13 | 2.02e-11 | 2.02e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-0-im3 | public | dB | 1 | 1 | 1 | 0 | 4.96e-12 | 5.82e-13 | -4.96e-12 | 4.96e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-0-pertone | public | dB | 1 | 1 | 1 | 0 | 4.52e-11 | 1.69e-12 | 4.52e-11 | 4.52e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-10-cim3 | public | dB | 1 | 1 | 1 | 0 | 3.67e-11 | 2.07e-12 | -3.67e-11 | 3.67e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-10-im3 | public | dB | 1 | 1 | 1 | 0 | 3.97e-11 | 2.40e-12 | 3.97e-11 | 3.97e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-10-pertone | public | dB | 1 | 1 | 1 | 0 | 2.97e-12 | 8.67e-14 | 2.97e-12 | 2.97e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-14-cim3 | public | dB | 1 | 1 | 1 | 0 | 3.41e-12 | 2.72e-13 | 3.41e-12 | 3.41e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-14-im3 | public | dB | 1 | 1 | 1 | 0 | 2.57e-11 | 1.12e-12 | 2.57e-11 | 2.57e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-14-pertone | public | dB | 1 | 1 | 1 | 0 | 2.91e-11 | 8.22e-13 | 2.91e-11 | 2.91e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-20-cim3 | public | dB | 1 | 1 | 1 | 0 | 5.59e-13 | 7.80e-14 | -5.59e-13 | 5.59e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-20-im3 | public | dB | 1 | 1 | 1 | 0 | 3.19e-11 | 1.17e-12 | -3.19e-11 | 3.19e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-20-pertone | public | dB | 1 | 1 | 1 | 0 | 2.25e-11 | 6.54e-13 | -2.25e-11 | 2.25e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-3-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.22e-11 | 7.53e-13 | -2.22e-11 | 2.22e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-3-im3 | public | dB | 1 | 1 | 1 | 0 | 1.97e-12 | 1.22e-11 | -1.97e-12 | 1.97e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-3-pertone | public | dB | 1 | 1 | 1 | 0 | 2.58e-11 | 8.78e-13 | 2.58e-11 | 2.58e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-6-cim3 | public | dB | 1 | 1 | 1 | 0 | 4.57e-11 | 1.89e-12 | -4.57e-11 | 4.57e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-6-im3 | public | dB | 1 | 1 | 1 | 0 | 3.75e-12 | 4.90e-13 | 3.75e-12 | 3.75e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-6-pertone | public | dB | 1 | 1 | 1 | 0 | 2.19e-11 | 6.90e-13 | -2.19e-11 | 2.19e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-8-cim3 | public | dB | 1 | 1 | 1 | 0 | 4.31e-11 | 2.07e-12 | 4.31e-11 | 4.31e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-8-im3 | public | dB | 1 | 1 | 1 | 0 | 3.91e-11 | 3.16e-12 | -3.91e-11 | 3.91e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-8-pertone | public | dB | 1 | 1 | 1 | 0 | 3.92e-12 | 1.18e-13 | 3.92e-12 | 3.92e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--10-cim3 | public | dB | 1 | 1 | 1 | 0 | 9.98e-11 | 1.72e-12 | 9.98e-11 | 9.98e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--10-im3 | public | dB | 1 | 1 | 1 | 0 | 3.75e-11 | 9.11e-13 | -3.75e-11 | 3.75e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--10-pertone | public | dB | 1 | 1 | 1 | 0 | 3.76e-11 | 2.22e-12 | -3.76e-11 | 3.76e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--20-cim3 | public | dB | 1 | 1 | 1 | 0 | 5.27e-10 | 6.76e-12 | 5.27e-10 | 5.27e-10 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--20-im3 | public | dB | 1 | 1 | 1 | 0 | 5.80e-10 | 8.16e-12 | -5.80e-10 | 5.80e-10 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--20-pertone | public | dB | 1 | 1 | 1 | 0 | 2.28e-12 | 3.26e-13 | -2.28e-12 | 2.28e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--30-cim3 | public | dB | 1 | 1 | 1 | 0 | 5.47e-9 | 5.58e-11 | 5.47e-9 | 5.47e-9 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--30-im3 | public | dB | 1 | 1 | 1 | 0 | 5.33e-9 | 5.28e-11 | -5.33e-9 | 5.33e-9 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--30-pertone | public | dB | 1 | 1 | 1 | 0 | 3.10e-12 | 1.03e-12 | -3.10e-12 | 3.10e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--40-cim3 | public | dB | 1 | 1 | 1 | 0 | 5.23e-8 | 4.43e-10 | 5.23e-8 | 5.23e-8 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--40-im3 | public | dB | 1 | 1 | 1 | 0 | 5.26e-8 | 4.01e-10 | -5.26e-8 | 5.26e-8 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--40-pertone | public | dB | 1 | 1 | 1 | 0 | 4.88e-11 | 3.75e-12 | -4.88e-11 | 4.88e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--5-cim3 | public | dB | 1 | 1 | 1 | 0 | 1.27e-11 | 2.65e-13 | -1.27e-11 | 1.27e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--5-im3 | public | dB | 1 | 1 | 1 | 0 | 3.07e-11 | 1.17e-12 | -3.07e-11 | 3.07e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--5-pertone | public | dB | 1 | 1 | 1 | 0 | 4.34e-11 | 1.98e-12 | -4.34e-11 | 4.34e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--50-cim3 | public | dB | 1 | 1 | 1 | 0 | 5.28e-7 | 3.82e-9 | 5.28e-7 | 5.28e-7 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--50-im3 | public | dB | 1 | 1 | 1 | 0 | 5.28e-7 | 3.28e-9 | -5.28e-7 | 5.28e-7 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--50-pertone | public | dB | 1 | 1 | 1 | 0 | 4.75e-11 | 2.07e-12 | 4.75e-11 | 4.75e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-0-cim3 | public | dB | 1 | 1 | 1 | 0 | 1.49e-11 | 3.90e-13 | -1.49e-11 | 1.49e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-0-im3 | public | dB | 1 | 1 | 1 | 0 | 5.52e-11 | 4.76e-12 | -5.52e-11 | 5.52e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-0-pertone | public | dB | 1 | 1 | 1 | 0 | 2.98e-11 | 1.12e-12 | 2.98e-11 | 2.98e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-10-cim3 | public | dB | 1 | 1 | 1 | 0 | 1.30e-11 | 6.51e-13 | -1.30e-11 | 1.30e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-10-im3 | public | dB | 1 | 1 | 1 | 0 | 3.14e-12 | 2.18e-13 | -3.14e-12 | 3.14e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-10-pertone | public | dB | 1 | 1 | 1 | 0 | 1.61e-11 | 4.70e-13 | -1.61e-11 | 1.61e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-14-cim3 | public | dB | 1 | 1 | 1 | 0 | 7.45e-12 | 5.34e-13 | 7.45e-12 | 7.45e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-14-im3 | public | dB | 1 | 1 | 1 | 0 | 2.94e-11 | 1.36e-12 | 2.94e-11 | 2.94e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-14-pertone | public | dB | 1 | 1 | 1 | 0 | 3.69e-11 | 1.04e-12 | 3.69e-11 | 3.69e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-20-cim3 | public | dB | 1 | 1 | 1 | 0 | 4.21e-12 | 5.60e-13 | -4.21e-12 | 4.21e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-20-im3 | public | dB | 1 | 1 | 1 | 0 | 3.18e-11 | 1.18e-12 | -3.18e-11 | 3.18e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-20-pertone | public | dB | 1 | 1 | 1 | 0 | 6.03e-12 | 1.75e-13 | -6.03e-12 | 6.03e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-3-cim3 | public | dB | 1 | 1 | 1 | 0 | 2.05e-11 | 6.30e-13 | -2.05e-11 | 2.05e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-3-im3 | public | dB | 1 | 1 | 1 | 0 | 4.44e-12 | 1.43e-12 | -4.44e-12 | 4.44e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-3-pertone | public | dB | 1 | 1 | 1 | 0 | 3.51e-11 | 1.20e-12 | 3.51e-11 | 3.51e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-6-cim3 | public | dB | 1 | 1 | 1 | 0 | 5.72e-12 | 2.13e-13 | -5.72e-12 | 5.72e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-6-im3 | public | dB | 1 | 1 | 1 | 0 | 1.19e-12 | 2.41e-13 | -1.19e-12 | 1.19e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-6-pertone | public | dB | 1 | 1 | 1 | 0 | 4.69e-11 | 1.48e-12 | -4.69e-11 | 4.69e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-8-cim3 | public | dB | 1 | 1 | 1 | 0 | 1.48e-11 | 6.36e-13 | 1.48e-11 | 1.48e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-8-im3 | public | dB | 1 | 1 | 1 | 0 | 1.50e-12 | 1.52e-13 | -1.50e-12 | 1.50e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-8-pertone | public | dB | 1 | 1 | 1 | 0 | 3.30e-12 | 9.94e-14 | 3.30e-12 | 3.30e-12 | independent-benchmark |  |
| AMP-MODEL | HPA01-FROM-P1DB | public | dB | 1 | 1 | 1 | 0 | 1.78e-15 | n/a | -1.78e-15 | 1.78e-15 | analytical-limit |  |
| AMP-MODEL | HPA01-FROM-SAT | public | dB | 1 | 1 | 1 | 0 | 8.88e-16 | 2.16e-16 | 8.88e-16 | 8.88e-16 | independent-benchmark |  |
| AMP-MODEL | OBO-SAT-IBO-0 | public | dB | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | independent-benchmark |  |
| AMP-MODEL | OBO-SAT-IBO-10 | public | dB | 1 | 1 | 1 | 0 | 8.88e-16 | 1.85e-16 | 8.88e-16 | 8.88e-16 | independent-benchmark |  |
| AMP-MODEL | OBO-SAT-IBO-3 | public | dB | 1 | 1 | 1 | 0 | 1.11e-16 | 2.19e-16 | -1.11e-16 | 1.11e-16 | independent-benchmark |  |
| AMP-MODEL | OBO-SAT-IBO-6 | public | dB | 1 | 1 | 1 | 0 | 2.22e-16 | 1.15e-16 | 2.22e-16 | 2.22e-16 | independent-benchmark |  |
| AMP-MODEL | P1DB-COMPRESSION-rapp-1 | public | dB | 1 | 1 | 1 | 0 | 1.78e-15 | 1.78e-15 | 1.78e-15 | 1.78e-15 | analytical-limit |  |
| AMP-MODEL | P1DB-COMPRESSION-rapp-2 | public | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| AMP-MODEL | P1DB-COMPRESSION-rapp-3.5 | public | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| AMP-MODEL | P1DB-COMPRESSION-rapp-5 | public | dB | 1 | 1 | 1 | 0 | 3.55e-15 | 3.55e-15 | 3.55e-15 | 3.55e-15 | analytical-limit |  |
| AMP-MODEL | P1DB-COMPRESSION-saleh-1 | public | dB | 1 | 1 | 1 | 0 | 8.88e-16 | 8.88e-16 | -8.88e-16 | 8.88e-16 | analytical-limit |  |
| AMP-MODEL | P1DB-GAP-RAPP-1 | public | dB | 1 | 1 | 1 | 0 | 1.78e-15 | 2.59e-16 | -1.78e-15 | 1.78e-15 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-1000 | public | dB | 1 | 1 | 1 | 0 | 4.86e-117 | 1.12e-14 | -4.86e-117 | 4.86e-117 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-2 | public | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-200 | public | dB | 1 | 1 | 1 | 0 | 1.88e-37 | 8.66e-16 | -1.88e-37 | 1.88e-37 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-3 | public | dB | 1 | 1 | 1 | 0 | 2.22e-16 | 2.21e-16 | 2.22e-16 | 2.22e-16 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-3000 | public | dB | 1 | 1 | 1 | 0 | 1.30e-316 | 8.99e-14 | -1.30e-316 | 1.30e-316 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-5 | public | dB | 1 | 1 | 1 | 0 | 2.22e-16 | 6.73e-16 | -2.22e-16 | 2.22e-16 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-50 | public | dB | 1 | 1 | 1 | 0 | 3.18e-22 | 3.66e-16 | -3.18e-22 | 3.18e-22 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-5000 | public | dB | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-SALEH | public | dB | 1 | 1 | 1 | 0 | 2.66e-15 | 6.47e-16 | 2.66e-15 | 2.66e-15 | independent-benchmark |  |
| AMP-MODEL | P1DB-IBO-SALEH | public | dB | 1 | 1 | 1 | 0 | 1.78e-15 | 1.94e-16 | -1.78e-15 | 1.78e-15 | independent-benchmark |  |
| AMP-MODEL | RAPP-S-FOR-GAP-2 | public | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| AMP-MODEL | RAPP-S-FOR-GAP-3 | public | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| AMP-MODEL | SALEH-PEAK-R | public | sqrt(mW) | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| AMP-MODEL | SALEH-PM-HALF | public | rad | 1 | 1 | 1 | 0 | 2.78e-17 | 1.26e-16 | 2.78e-17 | 2.78e-17 | analytical-limit |  |
| AMP-MODEL | SALEH-PSAT | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| AMP-MODEL | SALEH-SS-GAIN | public | dB | 1 | 1 | 1 | 0 | 8.64e-11 | 2.16e-12 | -8.64e-11 | 8.64e-11 | analytical-limit |  |
| AMP-MODEL | SR-RAPP-IM3--10 | public | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-IM3--30 | public | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-IM3-0 | public | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-OUT--10 | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-OUT-0 | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-OUT-10 | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-OUT-20 | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-OUT-30 | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-S | public | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-SALEH-OUT--10 | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-SALEH-OUT--20 | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-SALEH-OUT--30 | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-SALEH-OUT--40 | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-SALEH-OUT-0 | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-SALEH-OUT-10 | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| ANT-GAIN-01 | apertureGainDbi | public | dBi | 1 | 1 | 1 | 0 | 1.64e-2 | 3.28e-4 | -1.64e-2 | 1.64e-2 | manufacturer-datasheet |  |
| ANT-PAT-01 | s580EnvelopeDbi | public | dBi | 1 | 1 | 1 | 0 | 2.57e-2 | 7.36e-3 | -2.57e-2 | 2.57e-2 | published-vector |  |
| FUND-FSPL | fsplDb | public | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| FUND-MISMATCH | gamma | public | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| FUND-MISMATCH | reflectedFraction | public | 1 | 1 | 1 | 1 | 0 | 6.94e-18 | 1.73e-16 | 6.94e-18 | 6.94e-18 | independent-benchmark |  |
| FUND-MISMATCH | vswr | public | 1 | 1 | 1 | 1 | 0 | 2.22e-16 | 1.48e-16 | -2.22e-16 | 2.22e-16 | independent-benchmark |  |
| INST-RBW-RC | FAR-TAIL | public | dBm | 1 | 1 | 1 | 0 | 3.49e-10 | 1.65e-15 | -3.49e-10 | 3.49e-10 | independent-benchmark |  |
| INST-RBW-RC | FAR-TAIL-1E11 | public | dBm | 1 | 1 | 1 | 0 | 2.36e+2 | 1.96e-11 | -2.36e+2 | 2.36e+2 | analytical-limit |  |
| INST-RBW-RC | MPMATH-TRACE-A | public | dBm | 12 | 12 | 12 | 0 | 5.68e-13 | 1.52e-15 | -3.94e-14 | 5.68e-13 | independent-benchmark |  |
| INST-RBW-RC | MPMATH-TRACE-B | public | dBm | 10 | 10 | 10 | 0 | 3.64e-12 | 1.55e-15 | 3.10e-13 | 3.64e-12 | independent-benchmark |  |
| INST-RBW-RC | MPMATH-TRACE-C | public | dBm | 7 | 7 | 7 | 0 | 9.09e-13 | 2.14e-15 | -8.32e-14 | 9.09e-13 | independent-benchmark |  |
| INST-RBW-RC | MPMATH-TRACE-D | public | dBm | 4 | 4 | 4 | 0 | 4.62e-14 | 2.12e-15 | 6.22e-15 | 4.62e-14 | independent-benchmark |  |
| INST-RBW-RC | MPMATH-TRACE-E far tails | public | dBm | 4 | 4 | 4 | 0 | 3.58e-7 | 5.01e-14 | 1.05e-7 | 3.58e-7 | independent-benchmark |  |
| INST-RBW-RC | MPMATH-TRACE-F narrow RBW | public | dBm | 5 | 5 | 5 | 0 | 2.27e-13 | 2.45e-15 | 3.55e-14 | 2.27e-13 | independent-benchmark |  |
| INST-RBW-RC | MPMATH-TRACE-G 36 MHz | public | dBm | 8 | 8 | 8 | 0 | 3.41e-13 | 2.27e-15 | 6.48e-14 | 3.41e-13 | independent-benchmark |  |
| INST-RBW-RC | NARROW-RBW-CENTRE | public | dBm | 4 | 4 | 4 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| INST-RBW-RC | NARROW-RBW-ROLLOFF-HALF | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| INST-RBW-RC | QUADRATURE | public | dBm | 7 | 7 | 7 | 0 | 4.97e-13 | 4.93e-15 | -7.56e-14 | 4.97e-13 | independent-benchmark |  |
| INST-RBW-RC | ROLLOFF-0-RECTANGLE | public | dBm | 4 | 4 | 4 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| INST-RBW-RC | ROLLOFF-1-NARROW-RBW | public | dBm | 1 | 1 | 1 | 0 | 1.93e-8 | 3.24e-10 | -1.93e-8 | 1.93e-8 | analytical-limit |  |
| INST-RBW-RC | ROLLOFF-CONTINUITY | public | dBm | 20 | 20 | 20 | 0 | 4.55e-12 | 2.22e-15 | 5.52e-13 | 4.55e-12 | physical-property |  |
| INST-RBW-RC | TRACE-NARROW-FLAT-TOP | public | dBm | 3 | 3 | 3 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| INST-RBW-RC | TRACE-NARROW-ROLLOFF-HALF | public | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| INST-RBW-RC | TRACE-ROLLOFF-0-RECTANGLE | public | dBm | 9 | 9 | 9 | 0 | 3.55e-15 | 1.23e-16 | -7.89e-16 | 3.55e-15 | cross-edition-regression |  |
| INST-RBW-RC | TRACE-VS-SINGLE | public | dBm | 80 | 80 | 80 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| INST-RBW-RC | TRACE-WIDE-RBW-CW | public | dBm | 3 | 3 | 3 | 0 | 1.07e-6 | 5.37e-8 | -3.99e-7 | 1.07e-6 | analytical-limit |  |
| INST-RBW-RC | WIDE-RBW-CW | public | dBm | 3 | 3 | 3 | 0 | 1.07e-6 | 5.37e-8 | -3.99e-7 | 1.07e-6 | analytical-limit |  |
| LINK-AVAIL-P618 | p | private | % | 60 | 60 | 60 | 0 | 6.22e-15 | 1.65e-14 | 8.89e-17 | 4.66e-15 | published-vector | documented model domain: margin between A(5 %) and A(0.001 %) |
| LINK-COMBINE | CNI | public | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| LINK-LOSSY-LINE-ABCD | CASCADE-a-IM | public |  | 1 | 1 | 1 | 0 | 2.78e-17 | 1.58e-16 | -2.78e-17 | 2.78e-17 | cross-edition-regression |  |
| LINK-LOSSY-LINE-ABCD | CASCADE-a-RE | public |  | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| LINK-LOSSY-LINE-ABCD | CASCADE-b-IM | public |  | 1 | 1 | 1 | 0 | 7.11e-15 | 1.40e-16 | 7.11e-15 | 7.11e-15 | cross-edition-regression |  |
| LINK-LOSSY-LINE-ABCD | CASCADE-b-RE | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | 3.36e-16 | 1.11e-16 | 1.11e-16 | cross-edition-regression |  |
| LINK-LOSSY-LINE-ABCD | CASCADE-c-IM | public |  | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| LINK-LOSSY-LINE-ABCD | CASCADE-c-RE | public |  | 1 | 1 | 1 | 0 | 2.71e-20 | 2.05e-16 | 2.71e-20 | 2.71e-20 | cross-edition-regression |  |
| LINK-LOSSY-LINE-ABCD | CASCADE-d-IM | public |  | 1 | 1 | 1 | 0 | 2.78e-17 | 1.58e-16 | -2.78e-17 | 2.78e-17 | cross-edition-regression |  |
| LINK-LOSSY-LINE-ABCD | CASCADE-d-RE | public |  | 1 | 1 | 1 | 0 | 1.39e-17 | 3.63e-16 | 1.39e-17 | 1.39e-17 | cross-edition-regression |  |
| LINK-LOSSY-LINE-ABCD | EIGHTH-WAVE-IM | public | ohm | 1 | 1 | 1 | 0 | 7.11e-15 | 2.37e-16 | -7.11e-15 | 7.11e-15 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | EIGHTH-WAVE-RE | public | ohm | 1 | 1 | 1 | 0 | 7.11e-15 | 1.78e-16 | 7.11e-15 | 7.11e-15 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | HALF-WAVE-IM | public | ohm | 1 | 1 | 1 | 0 | 7.11e-15 | 1.78e-16 | -7.11e-15 | 7.11e-15 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | HALF-WAVE-RE | public | ohm | 1 | 1 | 1 | 0 | 3.55e-15 | 1.18e-16 | -3.55e-15 | 3.55e-15 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | LOSSYLINE-DB-A-IM | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | 3.35e-16 | 2.22e-16 | 2.22e-16 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | LOSSYLINE-DB-A-RE | public |  | 1 | 1 | 1 | 0 | 4.44e-16 | 3.49e-16 | 4.44e-16 | 4.44e-16 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | MATCHED-a0.05-b1.3-l7-IM | public | ohm | 1 | 1 | 1 | 0 | 1.76e-15 | n/a | -1.76e-15 | 1.76e-15 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | MATCHED-a0.05-b1.3-l7-RE | public | ohm | 1 | 1 | 1 | 0 | 1.42e-14 | 2.84e-16 | -1.42e-14 | 1.42e-14 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | MATCHED-a0.4-b0.2-l2.5-IM | public | ohm | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | MATCHED-a0.4-b0.2-l2.5-RE | public | ohm | 1 | 1 | 1 | 0 | 7.11e-15 | 1.42e-16 | -7.11e-15 | 7.11e-15 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | MATCHED-a2-b9-l1-IM | public | ohm | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | MATCHED-a2-b9-l1-RE | public | ohm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | QUARTER-WAVE-IM | public | ohm | 1 | 1 | 1 | 0 | 2.30e-15 | n/a | -2.30e-15 | 2.30e-15 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | QUARTER-WAVE-RE | public | ohm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | QUARTER-WAVE-TRANSFORMER-GAMMA | public |  | 1 | 1 | 1 | 0 | 7.94e-17 | n/a | 7.94e-17 | 7.94e-17 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-0-IM | public |  | 1 | 1 | 1 | 0 | 3.47e-18 | n/a | -3.47e-18 | 3.47e-18 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-0-RE | public |  | 1 | 1 | 1 | 0 | 3.33e-16 | 3.33e-16 | -3.33e-16 | 3.33e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-1-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-1-RE | public |  | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-10-IM | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | n/a | 2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-10-RE | public |  | 1 | 1 | 1 | 0 | 1.33e-15 | 1.33e-15 | 1.33e-15 | 1.33e-15 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-11-IM | public |  | 1 | 1 | 1 | 0 | 2.78e-17 | n/a | 2.78e-17 | 2.78e-17 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-11-RE | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | 2.22e-16 | 2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-12-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-12-RE | public |  | 1 | 1 | 1 | 0 | 1.78e-15 | 1.78e-15 | -1.78e-15 | 1.78e-15 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-13-IM | public |  | 1 | 1 | 1 | 0 | 2.78e-17 | n/a | 2.78e-17 | 2.78e-17 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-13-RE | public |  | 1 | 1 | 1 | 0 | 3.33e-16 | 3.33e-16 | -3.33e-16 | 3.33e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-14-IM | public |  | 1 | 1 | 1 | 0 | 8.88e-16 | n/a | -8.88e-16 | 8.88e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-14-RE | public |  | 1 | 1 | 1 | 0 | 4.44e-15 | 4.44e-15 | 4.44e-15 | 4.44e-15 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-15-IM | public |  | 1 | 1 | 1 | 0 | 3.47e-18 | n/a | 3.47e-18 | 3.47e-18 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-15-RE | public |  | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-16-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-16-RE | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | 2.22e-16 | 2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-17-IM | public |  | 1 | 1 | 1 | 0 | 2.78e-17 | n/a | -2.78e-17 | 2.78e-17 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-17-RE | public |  | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-18-IM | public |  | 1 | 1 | 1 | 0 | 5.55e-17 | n/a | 5.55e-17 | 5.55e-17 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-18-RE | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | 2.22e-16 | 2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-19-IM | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | n/a | 1.11e-16 | 1.11e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-19-RE | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | 2.22e-16 | 2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-2-IM | public |  | 1 | 1 | 1 | 0 | 8.88e-16 | n/a | 8.88e-16 | 8.88e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-2-RE | public |  | 1 | 1 | 1 | 0 | 8.88e-16 | 8.88e-16 | 8.88e-16 | 8.88e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-20-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-20-RE | public |  | 1 | 1 | 1 | 0 | 2.66e-15 | 2.66e-15 | -2.66e-15 | 2.66e-15 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-21-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-21-RE | public |  | 1 | 1 | 1 | 0 | 3.55e-15 | 3.55e-15 | -3.55e-15 | 3.55e-15 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-22-IM | public |  | 1 | 1 | 1 | 0 | 2.78e-17 | n/a | 2.78e-17 | 2.78e-17 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-22-RE | public |  | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-23-IM | public |  | 1 | 1 | 1 | 0 | 1.39e-17 | n/a | 1.39e-17 | 1.39e-17 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-23-RE | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | 2.22e-16 | -2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-24-IM | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | n/a | 2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-24-RE | public |  | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-25-IM | public |  | 1 | 1 | 1 | 0 | 5.55e-17 | n/a | 5.55e-17 | 5.55e-17 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-25-RE | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | 2.22e-16 | 2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-26-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-26-RE | public |  | 1 | 1 | 1 | 0 | 2.66e-15 | 2.66e-15 | -2.66e-15 | 2.66e-15 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-27-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-27-RE | public |  | 1 | 1 | 1 | 0 | 8.88e-16 | 8.88e-16 | -8.88e-16 | 8.88e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-28-IM | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | n/a | -1.11e-16 | 1.11e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-28-RE | public |  | 1 | 1 | 1 | 0 | 4.44e-16 | 4.44e-16 | 4.44e-16 | 4.44e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-29-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-29-RE | public |  | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-3-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-3-RE | public |  | 1 | 1 | 1 | 0 | 3.33e-16 | 3.33e-16 | -3.33e-16 | 3.33e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-30-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-30-RE | public |  | 1 | 1 | 1 | 0 | 4.44e-16 | 4.44e-16 | 4.44e-16 | 4.44e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-31-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-31-RE | public |  | 1 | 1 | 1 | 0 | 5.55e-16 | 5.55e-16 | -5.55e-16 | 5.55e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-32-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-32-RE | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | 1.11e-16 | -1.11e-16 | 1.11e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-33-IM | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | n/a | 1.11e-16 | 1.11e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-33-RE | public |  | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-34-IM | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | n/a | 1.11e-16 | 1.11e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-34-RE | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | 1.11e-16 | -1.11e-16 | 1.11e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-35-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-35-RE | public |  | 1 | 1 | 1 | 0 | 3.33e-16 | 3.33e-16 | -3.33e-16 | 3.33e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-36-IM | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | n/a | -1.11e-16 | 1.11e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-36-RE | public |  | 1 | 1 | 1 | 0 | 4.44e-16 | 4.44e-16 | 4.44e-16 | 4.44e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-37-IM | public |  | 1 | 1 | 1 | 0 | 2.78e-17 | n/a | 2.78e-17 | 2.78e-17 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-37-RE | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | 1.11e-16 | -1.11e-16 | 1.11e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-38-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-38-RE | public |  | 1 | 1 | 1 | 0 | 3.33e-16 | 3.33e-16 | -3.33e-16 | 3.33e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-39-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-39-RE | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | 1.11e-16 | -1.11e-16 | 1.11e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-4-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-4-RE | public |  | 1 | 1 | 1 | 0 | 1.42e-14 | 1.42e-14 | -1.42e-14 | 1.42e-14 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-40-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-40-RE | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | 2.22e-16 | 2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-41-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-41-RE | public |  | 1 | 1 | 1 | 0 | 7.11e-15 | 7.11e-15 | -7.11e-15 | 7.11e-15 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-42-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-42-RE | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | 2.22e-16 | 2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-43-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-43-RE | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | 2.22e-16 | -2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-44-IM | public |  | 1 | 1 | 1 | 0 | 2.78e-17 | n/a | -2.78e-17 | 2.78e-17 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-44-RE | public |  | 1 | 1 | 1 | 0 | 4.44e-16 | 4.44e-16 | -4.44e-16 | 4.44e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-45-IM | public |  | 1 | 1 | 1 | 0 | 1.39e-17 | n/a | -1.39e-17 | 1.39e-17 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-45-RE | public |  | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-46-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-46-RE | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | 2.22e-16 | -2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-47-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-47-RE | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | 2.22e-16 | -2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-48-IM | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | n/a | -1.11e-16 | 1.11e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-48-RE | public |  | 1 | 1 | 1 | 0 | 5.55e-16 | 5.55e-16 | -5.55e-16 | 5.55e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-49-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-49-RE | public |  | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-5-IM | public |  | 1 | 1 | 1 | 0 | 1.39e-17 | n/a | 1.39e-17 | 1.39e-17 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-5-RE | public |  | 1 | 1 | 1 | 0 | 4.44e-16 | 4.44e-16 | 4.44e-16 | 4.44e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-6-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-6-RE | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | 1.11e-16 | -1.11e-16 | 1.11e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-7-IM | public |  | 1 | 1 | 1 | 0 | 2.17e-19 | n/a | -2.17e-19 | 2.17e-19 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-7-RE | public |  | 1 | 1 | 1 | 0 | 2.22e-16 | 2.22e-16 | -2.22e-16 | 2.22e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-8-IM | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | n/a | 1.11e-16 | 1.11e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-8-RE | public |  | 1 | 1 | 1 | 0 | 1.11e-16 | 1.11e-16 | -1.11e-16 | 1.11e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-9-IM | public |  | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | RECIPROCITY-9-RE | public |  | 1 | 1 | 1 | 0 | 4.44e-16 | 4.44e-16 | 4.44e-16 | 4.44e-16 | physical-property |  |
| LINK-LOSSY-LINE-ABCD | SHORTED-LOSSY-IM | public | ohm | 1 | 1 | 1 | 0 | 3.55e-15 | 1.55e-16 | 3.55e-15 | 3.55e-15 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | SHORTED-LOSSY-RE | public | ohm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | SHUNT-QUARTER-WAVE-IM | public | ohm | 1 | 1 | 1 | 0 | 2.04e-15 | n/a | -2.04e-15 | 2.04e-15 | analytical-limit |  |
| LINK-LOSSY-LINE-ABCD | SHUNT-QUARTER-WAVE-RE | public | ohm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| NOISE-CASCADE | Te | public | K | 2 | 2 | 2 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| NOISE-NF | Te | public | K | 1 | 1 | 1 | 0 | 1.42e-14 | 2.42e-16 | 1.42e-14 | 1.42e-14 | independent-benchmark |  |
| NOISE-SKY | Tsky | public | K | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| NOISE-THERMAL | kDb | public | dBW/K/Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| NOISE-THERMAL | kTB | public | dBm | 1 | 1 | 1 | 0 | 1.42e-14 | 1.25e-16 | -1.42e-14 | 1.42e-14 | independent-benchmark |  |
| PROP-CLOUD-P840-LN | Ac | private | dB | 32 | 32 | 32 | 0 | 1.11e-16 | 1.15e-15 | 4.66e-18 | 1.11e-16 | published-vector | documented model domain: 1-200 GHz, elevation 5-90 deg, 0 < p < 100 % |
| PROP-CLOUD-P840 | Ac | private | dB | 32 | 28 | 32 | 0 | 2.78e-17 | 2.19e-16 | 4.12e-18 | 2.78e-17 | published-vector | documented model domain: 1-200 GHz, elevation 5-90 deg (validated vectors at 6, 15, 30, 45 GHz, elevation 15-90 deg) |
| PROP-CLOUD-P840 | epsIm | private | 1 | 32 | 28 | 32 | 0 | 3.55e-15 | 1.55e-16 | 8.88e-16 | 3.55e-15 | published-vector | documented model domain: 1-200 GHz, elevation 5-90 deg (validated vectors at 6, 15, 30, 45 GHz, elevation 15-90 deg) |
| PROP-CLOUD-P840 | epsRe | private | 1 | 32 | 28 | 32 | 0 | 0 | 0 | 0 | 0 | published-vector | documented model domain: 1-200 GHz, elevation 5-90 deg (validated vectors at 6, 15, 30, 45 GHz, elevation 15-90 deg) |
| PROP-CLOUD-P840 | eta | private | 1 | 32 | 28 | 32 | 0 | 1.11e-16 | 1.72e-16 | -2.78e-17 | 1.11e-16 | published-vector | documented model domain: 1-200 GHz, elevation 5-90 deg (validated vectors at 6, 15, 30, 45 GHz, elevation 15-90 deg) |
| PROP-CLOUD-P840 | KL | private | dB/(kg/m2) | 32 | 28 | 32 | 0 | 0 | 0 | 0 | 0 | published-vector | documented model domain: 1-200 GHz, elevation 5-90 deg (validated vectors at 6, 15, 30, 45 GHz, elevation 15-90 deg) |
| PROP-DEPOL-P618 | CA | private | dB | 56 | 56 | 56 | 0 | 4.80e-14 | 3.06e-15 | -3.82e-15 | 4.26e-14 | published-vector | documented model domain: 6-55 GHz, elevation up to 60 deg, 0.001-1 % |
| PROP-DEPOL-P618 | Cf | private | dB | 56 | 56 | 56 | 0 | 4.26e-14 | 1.25e-15 | -4.26e-14 | 4.26e-14 | published-vector | documented model domain: 6-55 GHz, elevation up to 60 deg, 0.001-1 % |
| PROP-DEPOL-P618 | Cice | private | dB | 56 | 56 | 56 | 0 | 8.88e-15 | 2.08e-15 | 4.96e-17 | 5.33e-15 | published-vector | documented model domain: 6-55 GHz, elevation up to 60 deg, 0.001-1 % |
| PROP-DEPOL-P618 | Csigma | private | dB | 56 | 56 | 56 | 0 | 2.22e-16 | 1.86e-16 | 5.55e-17 | 2.22e-16 | published-vector | documented model domain: 6-55 GHz, elevation up to 60 deg, 0.001-1 % |
| PROP-DEPOL-P618 | Ctau | private | dB | 56 | 56 | 56 | 0 | 3.73e-14 | 2.50e-15 | 3.73e-14 | 3.73e-14 | published-vector | documented model domain: 6-55 GHz, elevation up to 60 deg, 0.001-1 % |
| PROP-DEPOL-P618 | Ctheta | private | dB | 56 | 56 | 56 | 0 | 1.42e-14 | 4.46e-15 | 2.22e-15 | 1.42e-14 | published-vector | documented model domain: 6-55 GHz, elevation up to 60 deg, 0.001-1 % |
| PROP-DEPOL-P618 | Vf | private | 1 | 56 | 56 | 56 | 0 | 3.55e-15 | 1.68e-16 | 1.78e-15 | 3.55e-15 | published-vector | documented model domain: 6-55 GHz, elevation up to 60 deg, 0.001-1 % |
| PROP-DEPOL-P618 | XPDp | private | dB | 56 | 56 | 56 | 0 | 4.97e-14 | 1.91e-15 | 5.71e-16 | 4.26e-14 | published-vector | documented model domain: 6-55 GHz, elevation up to 60 deg, 0.001-1 % |
| PROP-DEPOL-P618 | XPDrain | private | dB | 56 | 56 | 56 | 0 | 5.68e-14 | 1.96e-15 | 8.88e-16 | 4.97e-14 | published-vector | documented model domain: 6-55 GHz, elevation up to 60 deg, 0.001-1 % |
| PROP-GAS-P676-A1-SLANT | Agas_dB | private | dB | 2 | 2 | 2 | 0 | 1.76e-13 | 6.33e-13 | 8.98e-14 | 1.76e-13 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | Agas | private | dB | 1 | 1 | 1 | 0 | 7.74e-13 | 1.64e-12 | 7.74e-13 | 7.74e-13 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | bending_rad | private | rad | 2 | 2 | 2 | 0 | 1.48e-13 | 3.25e-10 | -4.35e-14 | 1.48e-13 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | bending | private | rad | 1 | 1 | 1 | 0 | 3.77e-15 | 6.89e-12 | 3.77e-15 | 3.77e-15 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | e | private | hPa | 922 | 922 | 922 | 0 | 1.36e-20 | 5.69e-14 | -4.80e-24 | 6.62e-24 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | gammaO | private | dB/km | 922 | 922 | 922 | 0 | 3.12e-17 | 1.99e-15 | 1.11e-19 | 1.39e-17 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | gammaW | private | dB/km | 922 | 922 | 922 | 0 | 4.16e-17 | 5.76e-16 | -3.44e-19 | 1.39e-17 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | iLower | private | 1 | 2 | 2 | 2 | 0 | 0 | 0 | 0 | 0 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | iUpper | private | 1 | 2 | 2 | 2 | 0 | 0 | 0 | 0 | 0 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | m | private | km | 2 | 2 | 2 | 0 | 7.59e-19 | 7.67e-15 | -7.12e-19 | 7.59e-19 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | n | private | 1 | 922 | 922 | 922 | 0 | 2.22e-16 | 2.22e-16 | -2.41e-19 | 0 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | p_dry | private | hPa | 922 | 922 | 922 | 0 | 1.14e-13 | 5.69e-14 | -6.94e-16 | 5.92e-17 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | P | private | hPa | 922 | 922 | 922 | 0 | 1.14e-13 | 5.69e-14 | -6.94e-16 | 5.92e-17 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | rho | private | g/m3 | 922 | 922 | 922 | 0 | 1.36e-20 | 5.69e-14 | -6.12e-24 | 1.32e-23 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A1-SLANT | T | private | K | 922 | 922 | 922 | 0 | 0 | 0 | 0 | 0 | published-vector | documented model domain: non-negative apparent elevation; heights 0-100 km; validated at 28 GHz, 30 deg |
| PROP-GAS-P676-A2-INST | Agas | private | dB | 10 | 10 | 10 | 0 | 4.44e-16 | 7.42e-16 | 4.44e-17 | 4.44e-16 | published-vector | documented model domain: 1-350 GHz, 5-90 deg; validated only at 38.5 and 39.5 GHz, 45 deg |
| PROP-GAS-P676-A2-INST | AOzenith | private | dB | 10 | 10 | 10 | 0 | 2.50e-16 | 1.24e-15 | 6.11e-17 | 2.50e-16 | published-vector | documented model domain: 1-350 GHz, 5-90 deg; validated only at 38.5 and 39.5 GHz, 45 deg |
| PROP-GAS-P676-A2-INST | AWzenith | private | dB | 10 | 10 | 10 | 0 | 1.67e-16 | 7.19e-16 | -2.78e-17 | 1.67e-16 | published-vector | documented model domain: 1-350 GHz, 5-90 deg; validated only at 38.5 and 39.5 GHz, 45 deg |
| PROP-GAS-P676-A2-INST | es | private | hPa | 10 | 10 | 10 | 0 | 3.55e-15 | 1.84e-16 | 3.55e-16 | 3.55e-15 | published-vector | documented model domain: 1-350 GHz, 5-90 deg; validated only at 38.5 and 39.5 GHz, 45 deg |
| PROP-GAS-P676-A2-INST | gammaO | private | dB/km | 10 | 10 | 10 | 0 | 4.86e-17 | 1.32e-15 | 6.25e-18 | 4.86e-17 | published-vector | documented model domain: 1-350 GHz, 5-90 deg; validated only at 38.5 and 39.5 GHz, 45 deg |
| PROP-GAS-P676-A2-INST | gammaW | private | dB/km | 10 | 10 | 10 | 0 | 8.33e-17 | 6.64e-16 | -1.39e-17 | 8.33e-17 | published-vector | documented model domain: 1-350 GHz, 5-90 deg; validated only at 38.5 and 39.5 GHz, 45 deg |
| PROP-GAS-P676-A2-INST | hO | private | km | 10 | 10 | 10 | 0 | 0 | 0 | 0 | 0 | published-vector | documented model domain: 1-350 GHz, 5-90 deg; validated only at 38.5 and 39.5 GHz, 45 deg |
| PROP-GAS-P676-A2-INST | hW | private | km | 10 | 10 | 10 | 0 | 2.22e-16 | 1.20e-16 | 2.22e-17 | 2.22e-16 | published-vector | documented model domain: 1-350 GHz, 5-90 deg; validated only at 38.5 and 39.5 GHz, 45 deg |
| PROP-GAS-P676-A2-INST | ps | private | hPa | 10 | 10 | 10 | 0 | 0 | 0 | 0 | 0 | published-vector | documented model domain: 1-350 GHz, 5-90 deg; validated only at 38.5 and 39.5 GHz, 45 deg |
| PROP-GAS-P676-SPECIFIC | d | private | GHz | 5 | 5 | 5 | 0 | 2.22e-16 | 3.75e-16 | -2.22e-16 | 2.22e-16 | published-vector | documented model domain: 1-1000 GHz; validated 1-350 GHz at one surface atmosphere and 2.8e-4 to 1013 hPa along the P.835 profile at 28 GHz |
| PROP-GAS-P676-SPECIFIC | e | private | hPa | 5 | 5 | 5 | 0 | 3.55e-15 | 3.56e-16 | 3.55e-15 | 3.55e-15 | published-vector | documented model domain: 1-1000 GHz; validated 1-350 GHz at one surface atmosphere and 2.8e-4 to 1013 hPa along the P.835 profile at 28 GHz |
| PROP-GAS-P676-SPECIFIC | gammaO | private | dB/km | 355 | 355 | 355 | 0 | 4.97e-14 | 1.25e-14 | 8.78e-17 | 8.88e-16 | published-vector | documented model domain: 1-1000 GHz; validated 1-350 GHz at one surface atmosphere and 2.8e-4 to 1013 hPa along the P.835 profile at 28 GHz |
| PROP-GAS-P676-SPECIFIC | gamma | private | dB/km | 350 | 350 | 350 | 0 | 5.15e-14 | 4.68e-15 | 1.50e-16 | 2.84e-14 | published-vector | documented model domain: 1-1000 GHz; validated 1-350 GHz at one surface atmosphere and 2.8e-4 to 1013 hPa along the P.835 profile at 28 GHz |
| PROP-GAS-P676-SPECIFIC | gammaW | private | dB/km | 355 | 355 | 355 | 0 | 5.15e-14 | 4.81e-15 | -7.19e-16 | 2.13e-14 | published-vector | documented model domain: 1-1000 GHz; validated 1-350 GHz at one surface atmosphere and 2.8e-4 to 1013 hPa along the P.835 profile at 28 GHz |
| PROP-GAS-P676-SPECIFIC | NppOxygen | private | 1 | 5 | 5 | 5 | 0 | 4.88e-15 | 3.65e-15 | 9.78e-16 | 4.88e-15 | published-vector | documented model domain: 1-1000 GHz; validated 1-350 GHz at one surface atmosphere and 2.8e-4 to 1013 hPa along the P.835 profile at 28 GHz |
| PROP-GAS-P676-SPECIFIC | NppWater | private | 1 | 5 | 5 | 5 | 0 | 4.86e-17 | 1.84e-15 | -2.60e-18 | 4.86e-17 | published-vector | documented model domain: 1-1000 GHz; validated 1-350 GHz at one surface atmosphere and 2.8e-4 to 1013 hPa along the P.835 profile at 28 GHz |
| PROP-RAIN-P618 | A001 | private | dB | 64 | 64 | 64 | 0 | 8.53e-14 | 3.90e-15 | 9.55e-15 | 8.53e-14 | published-vector | documented model domain: 1-55 GHz, p 0.001-5 %, elevation (0, 90] deg |
| PROP-RAIN-P618 | Ap | private | dB | 64 | 64 | 64 | 0 | 1.14e-13 | 6.26e-15 | 5.15e-15 | 8.53e-14 | published-vector | documented model domain: 1-55 GHz, p 0.001-5 %, elevation (0, 90] deg |
| PROP-RAIN-P618 | beta | private | 1 | 64 | 64 | 64 | 0 | 1.17e-15 | 4.58e-15 | -9.51e-17 | 1.17e-15 | published-vector | documented model domain: 1-55 GHz, p 0.001-5 %, elevation (0, 90] deg |
| PROP-RAIN-P618 | gammaR | private | dB/km | 64 | 64 | 64 | 0 | 4.97e-14 | 3.05e-15 | 8.74e-16 | 4.97e-14 | published-vector | documented model domain: 1-55 GHz, p 0.001-5 %, elevation (0, 90] deg |
| PROP-RAIN-P618 | LE | private | km | 64 | 64 | 64 | 0 | 8.88e-15 | 1.89e-15 | 1.25e-15 | 8.88e-15 | published-vector | documented model domain: 1-55 GHz, p 0.001-5 %, elevation (0, 90] deg |
| PROP-RAIN-P618 | LG | private | km | 64 | 64 | 64 | 0 | 3.38e-14 | 1.20e-14 | -4.29e-15 | 3.38e-14 | published-vector | documented model domain: 1-55 GHz, p 0.001-5 %, elevation (0, 90] deg |
| PROP-RAIN-P618 | Ls | private | km | 64 | 64 | 64 | 0 | 4.09e-14 | 3.72e-15 | -4.66e-15 | 4.09e-14 | published-vector | documented model domain: 1-55 GHz, p 0.001-5 %, elevation (0, 90] deg |
| PROP-RAIN-P618 | nu001 | private | 1 | 64 | 64 | 64 | 0 | 4.66e-15 | 4.46e-15 | 4.09e-16 | 4.66e-15 | published-vector | documented model domain: 1-55 GHz, p 0.001-5 %, elevation (0, 90] deg |
| PROP-RAIN-P618 | r001 | private | 1 | 64 | 64 | 64 | 0 | 7.77e-16 | 9.16e-16 | -3.82e-17 | 7.77e-16 | published-vector | documented model domain: 1-55 GHz, p 0.001-5 %, elevation (0, 90] deg |
| PROP-RAIN-P837 | P0annual | private | % | 35 | 35 | 35 | 0 | 6.22e-15 | 2.26e-15 | -9.20e-16 | 6.22e-15 | cross-edition-regression | documented model domain: 0 < p <= 100 % |
| PROP-RAIN-P837 | Rp | private | mm/h | 35 | 35 | 35 | 0 | 2.97e-4 | 8.92e-6 | 4.10e-6 | 2.73e-4 | cross-edition-regression | documented model domain: 0 < p <= 100 % |
| PROP-RAIN-P838 | alphaH | private | 1 | 64 | 16 | 64 | 0 | 1.33e-15 | 1.17e-15 | -6.66e-16 | 1.33e-15 | published-vector | documented model domain: 1-1000 GHz (validated vectors at 14.25 and 29 GHz only; coefficient curves otherwise unverified against a second source) |
| PROP-RAIN-P838 | alpha | private | 1 | 64 | 16 | 64 | 0 | 4.66e-15 | 4.13e-15 | 1.73e-16 | 4.66e-15 | published-vector | documented model domain: 1-1000 GHz (validated vectors at 14.25 and 29 GHz only; coefficient curves otherwise unverified against a second source) |
| PROP-RAIN-P838 | alphaV | private | 1 | 64 | 16 | 64 | 0 | 6.66e-16 | 6.29e-16 | -3.33e-16 | 6.66e-16 | published-vector | documented model domain: 1-1000 GHz (validated vectors at 14.25 and 29 GHz only; coefficient curves otherwise unverified against a second source) |
| PROP-RAIN-P838 | gammaR | private | dB/km | 64 | 16 | 64 | 0 | 6.39e-14 | 3.92e-15 | 4.51e-15 | 6.39e-14 | published-vector | documented model domain: 1-1000 GHz (validated vectors at 14.25 and 29 GHz only; coefficient curves otherwise unverified against a second source) |
| PROP-RAIN-P838 | kH | private | 1 | 64 | 16 | 64 | 0 | 1.11e-16 | 5.31e-16 | -4.51e-17 | 1.11e-16 | published-vector | documented model domain: 1-1000 GHz (validated vectors at 14.25 and 29 GHz only; coefficient curves otherwise unverified against a second source) |
| PROP-RAIN-P838 | k | private | 1 | 64 | 16 | 64 | 0 | 5.83e-16 | 2.65e-15 | -2.60e-17 | 5.83e-16 | published-vector | documented model domain: 1-1000 GHz (validated vectors at 14.25 and 29 GHz only; coefficient curves otherwise unverified against a second source) |
| PROP-RAIN-P838 | kV | private | 1 | 64 | 16 | 64 | 0 | 2.78e-16 | 1.31e-15 | 1.28e-16 | 2.78e-16 | published-vector | documented model domain: 1-1000 GHz (validated vectors at 14.25 and 29 GHz only; coefficient curves otherwise unverified against a second source) |
| PROP-RAIN-P839 | hR | private | km | 8 | 8 | 8 | 0 | 9.77e-15 | 2.14e-15 | -2.39e-15 | 9.77e-15 | published-vector | documented model domain: any finite h0 |
| PROP-SCINT-DEEP-P618 | As | private | dB | 54 | 54 | 54 | 0 | 9.95e-14 | 3.52e-15 | 3.36e-15 | 8.88e-14 | published-vector | documented model domain: 1-45 GHz, apparent elevation 0.5-5 deg, 0.001-50 %, fade of 25 dB or more |
| PROP-SCINT-DEEP-P618 | Kw | private | 1 | 54 | 54 | 54 | 0 | 2.29e-5 | 2.20e-15 | 9.30e-6 | 2.29e-5 | published-vector | documented model domain: 1-45 GHz, apparent elevation 0.5-5 deg, 0.001-50 %, fade of 25 dB or more |
| PROP-SCINT-DEEP-P618 | nu | private | dB | 54 | 54 | 54 | 0 | 4.44e-15 | 1.74e-15 | -1.11e-15 | 4.44e-15 | published-vector | documented model domain: 1-45 GHz, apparent elevation 0.5-5 deg, 0.001-50 %, fade of 25 dB or more |
| PROP-SCINT-P618 | As | private | dB | 48 | 48 | 48 | 0 | 4.66e-15 | 4.21e-15 | 2.01e-16 | 1.67e-15 | published-vector | documented model domain: 14.25-20 GHz, elevation 20-86 deg, D = 1 m, eta = 0.65, p 0.01-1 % (validated vectors only; P.618 states 4-20 GHz, el >= 5 deg) |
| PROP-SCINT-P618 | gx | private | 1 | 48 | 48 | 48 | 0 | 5.55e-16 | 5.77e-16 | -1.53e-16 | 5.55e-16 | published-vector | documented model domain: 14.25-20 GHz, elevation 20-86 deg, D = 1 m, eta = 0.65, p 0.01-1 % (validated vectors only; P.618 states 4-20 GHz, el >= 5 deg) |
| PROP-SCINT-P618 | L | private | m | 48 | 48 | 48 | 0 | 6.82e-12 | 4.54e-15 | 1.28e-12 | 6.82e-12 | published-vector | documented model domain: 14.25-20 GHz, elevation 20-86 deg, D = 1 m, eta = 0.65, p 0.01-1 % (validated vectors only; P.618 states 4-20 GHz, el >= 5 deg) |
| PROP-SCINT-P618 | sigma | private | dB | 48 | 48 | 48 | 0 | 3.61e-16 | 3.37e-15 | 1.91e-17 | 3.61e-16 | published-vector | documented model domain: 14.25-20 GHz, elevation 20-86 deg, D = 1 m, eta = 0.65, p 0.01-1 % (validated vectors only; P.618 states 4-20 GHz, el >= 5 deg) |
| PROP-SCINT-P618 | sigmaRef | private | dB | 48 | 48 | 48 | 0 | 3.99e-17 | 3.44e-15 | 8.67e-19 | 3.99e-17 | published-vector | documented model domain: 14.25-20 GHz, elevation 20-86 deg, D = 1 m, eta = 0.65, p 0.01-1 % (validated vectors only; P.618 states 4-20 GHz, el >= 5 deg) |
| PROP-SCINT-P618 | x | private | 1 | 48 | 48 | 48 | 0 | 4.86e-17 | 4.31e-15 | 3.06e-18 | 4.86e-17 | published-vector | documented model domain: 14.25-20 GHz, elevation 20-86 deg, D = 1 m, eta = 0.65, p 0.01-1 % (validated vectors only; P.618 states 4-20 GHz, el >= 5 deg) |
| PROP-SCINT-SHALLOW-P618 | A1p | private | dB/mrad | 54 | 54 | 54 | 0 | 3.18e-11 | 2.17e-11 | -1.56e-11 | 3.18e-11 | published-vector | documented model domain: 4-45 GHz, 0.01-50 %, station altitude 0-3 km, theta_1 <= apparent elevation <= theta_2; validated at three ValEx sites (14.5 and 20 GHz, average year) and 119 reference cases |
| PROP-SCINT-SHALLOW-P618 | A2p | private | dB/mrad | 54 | 54 | 54 | 0 | 4.16e-16 | 3.10e-15 | 3.93e-17 | 4.16e-16 | published-vector | documented model domain: 4-45 GHz, 0.01-50 %, station altitude 0-3 km, theta_1 <= apparent elevation <= theta_2; validated at three ValEx sites (14.5 and 20 GHz, average year) and 119 reference cases |
| PROP-SCINT-SHALLOW-P618 | A2 | private | dB | 54 | 54 | 54 | 0 | 7.11e-15 | 1.82e-15 | 1.52e-15 | 7.11e-15 | published-vector | documented model domain: 4-45 GHz, 0.01-50 %, station altitude 0-3 km, theta_1 <= apparent elevation <= theta_2; validated at three ValEx sites (14.5 and 20 GHz, average year) and 119 reference cases |
| PROP-SCINT-SHALLOW-P618 | alpha | private | 1/mrad | 54 | 54 | 54 | 0 | 1.27e-12 | 2.17e-11 | -6.25e-13 | 1.27e-12 | published-vector | documented model domain: 4-45 GHz, 0.01-50 %, station altitude 0-3 km, theta_1 <= apparent elevation <= theta_2; validated at three ValEx sites (14.5 and 20 GHz, average year) and 119 reference cases |
| PROP-SCINT-SHALLOW-P618 | As | private | dB | 54 | 54 | 54 | 0 | 8.67e-11 | 1.29e-11 | -1.78e-11 | 7.35e-11 | published-vector | documented model domain: 4-45 GHz, 0.01-50 %, station altitude 0-3 km, theta_1 <= apparent elevation <= theta_2; validated at three ValEx sites (14.5 and 20 GHz, average year) and 119 reference cases |
| PROP-SCINT-SHALLOW-P618 | beta | private | 1/mrad2 | 54 | 54 | 54 | 0 | 3.00e-14 | 2.04e-10 | 1.39e-14 | 3.00e-14 | published-vector | documented model domain: 4-45 GHz, 0.01-50 %, station altitude 0-3 km, theta_1 <= apparent elevation <= theta_2; validated at three ValEx sites (14.5 and 20 GHz, average year) and 119 reference cases |
| PROP-SCINT-SHALLOW-P618 | dxdtheta | private | 1/rad | 54 | 54 | 54 | 0 | 5.03e-17 | 4.43e-15 | -4.60e-17 | 5.03e-17 | published-vector | documented model domain: 4-45 GHz, 0.01-50 %, station altitude 0-3 km, theta_1 <= apparent elevation <= theta_2; validated at three ValEx sites (14.5 and 20 GHz, average year) and 119 reference cases |
| PROP-SCINT-SHALLOW-P618 | gamma | private | 1/mrad3 | 54 | 54 | 54 | 0 | 3.29e-15 | 4.37e-9 | -5.00e-16 | 3.29e-15 | published-vector | documented model domain: 4-45 GHz, 0.01-50 %, station altitude 0-3 km, theta_1 <= apparent elevation <= theta_2; validated at three ValEx sites (14.5 and 20 GHz, average year) and 119 reference cases |
| PROP-SCINT-SHALLOW-P618 | theta1 | private | mrad | 54 | 54 | 54 | 0 | 7.11e-14 | 2.03e-15 | 3.75e-15 | 7.11e-14 | published-vector | documented model domain: 4-45 GHz, 0.01-50 %, station altitude 0-3 km, theta_1 <= apparent elevation <= theta_2; validated at three ValEx sites (14.5 and 20 GHz, average year) and 119 reference cases |
| PROP-SCINT-SHALLOW-P618 | theta2 | private | mrad | 54 | 54 | 54 | 0 | 0 | 0 | 0 | 0 | published-vector | documented model domain: 4-45 GHz, 0.01-50 %, station altitude 0-3 km, theta_1 <= apparent elevation <= theta_2; validated at three ValEx sites (14.5 and 20 GHz, average year) and 119 reference cases |
| PROP-SCINT-SHALLOW-P618 | theta | private | deg | 54 | 54 | 54 | 0 | 6.22e-15 | 2.59e-15 | -1.34e-16 | 5.33e-15 | published-vector | documented model domain: 4-45 GHz, 0.01-50 %, station altitude 0-3 km, theta_1 <= apparent elevation <= theta_2; validated at three ValEx sites (14.5 and 20 GHz, average year) and 119 reference cases |
| PROP-TDOA-FDOA-RELAYED | CBAND-GEO-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | CBAND-GEO-FDOA-EQUAL-FREQUENCY | public | Hz | 1 | 1 | 1 | 0 | 1.42e-14 | 1.69e-16 | 1.42e-14 | 1.42e-14 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | FDOA-CENTRAL-DIFFERENCE | public | Hz | 1 | 1 | 1 | 0 | 3.52e-6 | 1.04e-10 | 3.52e-6 | 3.52e-6 | cross-edition-regression |  |
| PROP-TDOA-FDOA-RELAYED | HAND-345-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| PROP-TDOA-FDOA-RELAYED | HAND-345-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| PROP-TDOA-FDOA-RELAYED | HAND-345-TDOA | public | s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| PROP-TDOA-FDOA-RELAYED | HAND-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| PROP-TDOA-FDOA-RELAYED | LIMIT-SINGLE-HOP-TDOA | public | s | 1 | 1 | 1 | 0 | 2.60e-18 | 4.28e-16 | -2.60e-18 | 2.60e-18 | cross-edition-regression |  |
| PROP-TDOA-FDOA-RELAYED | REF0-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF0-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 1.49e-8 | 2.21e-16 | 1.49e-8 | 1.49e-8 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF0-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF0-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 2.27e-13 | 1.61e-16 | -2.27e-13 | 2.27e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF0-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 5.68e-14 | 1.47e-16 | -5.68e-14 | 5.68e-14 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF0-TDOA | public | s | 1 | 1 | 1 | 0 | 6.16e-17 | 1.37e-14 | -6.16e-17 | 6.16e-17 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF1-FDOA | public | Hz | 1 | 1 | 1 | 0 | 1.16e-10 | 2.14e-16 | -1.16e-10 | 1.16e-10 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF1-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF1-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF1-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 1.82e-12 | 1.28e-16 | -1.82e-12 | 1.82e-12 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF1-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 9.09e-13 | 1.79e-16 | -9.09e-13 | 9.09e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF1-TDOA | public | s | 1 | 1 | 1 | 0 | 9.08e-19 | 8.19e-15 | 9.08e-19 | 9.08e-19 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF10-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF10-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF10-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 1.49e-8 | 2.16e-16 | -1.49e-8 | 1.49e-8 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF10-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 4.55e-13 | 2.01e-16 | -4.55e-13 | 4.55e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF10-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 4.55e-13 | 1.69e-16 | 4.55e-13 | 4.55e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF10-TDOA | public | s | 1 | 1 | 1 | 0 | 6.16e-17 | 1.18e-14 | -6.16e-17 | 6.16e-17 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF11-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF11-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF11-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 4.66e-10 | 2.21e-16 | 4.66e-10 | 4.66e-10 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF11-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 5.68e-13 | 8.13e-16 | 5.68e-13 | 5.68e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF11-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 1.82e-12 | 2.08e-16 | 1.82e-12 | 1.82e-12 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF11-TDOA | public | s | 1 | 1 | 1 | 0 | 1.30e-18 | 5.39e-16 | 1.30e-18 | 1.30e-18 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF12-FDOA | public | Hz | 1 | 1 | 1 | 0 | 1.46e-11 | 1.16e-16 | 1.46e-11 | 1.46e-11 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF12-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF12-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF12-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF12-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 8.53e-14 | 4.36e-16 | -8.53e-14 | 8.53e-14 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF12-TDOA | public | s | 1 | 1 | 1 | 0 | 1.30e-18 | 5.41e-16 | -1.30e-18 | 1.30e-18 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF13-FDOA | public | Hz | 1 | 1 | 1 | 0 | 4.91e-11 | 3.58e-15 | 4.91e-11 | 4.91e-11 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF13-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF13-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF13-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF13-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 1.82e-12 | 1.96e-16 | -1.82e-12 | 1.82e-12 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF13-TDOA | public | s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF14-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF14-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF14-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF14-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF14-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF14-TDOA | public | s | 1 | 1 | 1 | 0 | 1.13e-17 | 4.22e-15 | 1.13e-17 | 1.13e-17 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF15-FDOA | public | Hz | 1 | 1 | 1 | 0 | 6.55e-11 | 1.79e-15 | -6.55e-11 | 6.55e-11 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF15-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF15-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF15-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 9.09e-13 | 4.72e-16 | -9.09e-13 | 9.09e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF15-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 4.55e-13 | 4.22e-16 | 4.55e-13 | 4.55e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF15-TDOA | public | s | 1 | 1 | 1 | 0 | 2.17e-19 | 3.09e-16 | -2.17e-19 | 2.17e-19 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF16-FDOA | public | Hz | 1 | 1 | 1 | 0 | 3.64e-12 | 6.90e-16 | -3.64e-12 | 3.64e-12 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF16-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 1.49e-8 | 2.20e-16 | 1.49e-8 | 1.49e-8 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF16-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF16-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 5.68e-14 | 1.41e-16 | -5.68e-14 | 5.68e-14 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF16-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF16-TDOA | public | s | 1 | 1 | 1 | 0 | 5.38e-17 | 1.49e-14 | -5.38e-17 | 5.38e-17 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF17-FDOA | public | Hz | 1 | 1 | 1 | 0 | 5.37e-11 | 1.75e-14 | -5.37e-11 | 5.37e-11 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF17-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF17-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 4.66e-10 | 2.21e-16 | -4.66e-10 | 4.66e-10 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF17-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 1.82e-12 | 1.38e-16 | -1.82e-12 | 1.82e-12 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF17-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 1.82e-12 | 1.35e-16 | 1.82e-12 | 1.82e-12 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF17-TDOA | public | s | 1 | 1 | 1 | 0 | 1.30e-18 | 8.52e-16 | -1.30e-18 | 1.30e-18 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF18-FDOA | public | Hz | 1 | 1 | 1 | 0 | 4.55e-13 | 1.45e-16 | 4.55e-13 | 4.55e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF18-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF18-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF18-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF18-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 9.09e-13 | 2.12e-16 | -9.09e-13 | 9.09e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF18-TDOA | public | s | 1 | 1 | 1 | 0 | 4.25e-17 | 7.05e-15 | -4.25e-17 | 4.25e-17 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF19-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF19-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF19-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF19-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF19-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF19-TDOA | public | s | 1 | 1 | 1 | 0 | 4.34e-19 | 1.48e-16 | -4.34e-19 | 4.34e-19 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF2-FDOA | public | Hz | 1 | 1 | 1 | 0 | 1.09e-11 | 8.33e-16 | -1.09e-11 | 1.09e-11 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF2-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF2-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 1.49e-8 | 2.15e-16 | -1.49e-8 | 1.49e-8 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF2-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 4.55e-13 | 2.74e-16 | -4.55e-13 | 4.55e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF2-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 4.55e-13 | 1.92e-16 | 4.55e-13 | 4.55e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF2-TDOA | public | s | 1 | 1 | 1 | 0 | 3.21e-17 | 7.38e-15 | -3.21e-17 | 3.21e-17 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF20-FDOA | public | Hz | 1 | 1 | 1 | 0 | 3.64e-12 | 1.67e-16 | 3.64e-12 | 3.64e-12 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF20-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF20-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 1.49e-8 | 2.16e-16 | -1.49e-8 | 1.49e-8 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF20-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 9.09e-13 | 1.85e-16 | 9.09e-13 | 9.09e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF20-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 1.14e-13 | 1.79e-16 | -1.14e-13 | 1.14e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF20-TDOA | public | s | 1 | 1 | 1 | 0 | 1.99e-17 | 5.17e-15 | -1.99e-17 | 1.99e-17 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF21-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF21-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 4.66e-10 | 1.93e-16 | 4.66e-10 | 4.66e-10 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF21-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 2.33e-10 | 1.12e-16 | 2.33e-10 | 2.33e-10 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF21-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF21-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF21-TDOA | public | s | 1 | 1 | 1 | 0 | 2.17e-19 | 1.90e-16 | -2.17e-19 | 2.17e-19 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF22-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF22-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF22-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF22-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF22-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 2.84e-14 | 2.13e-16 | 2.84e-14 | 2.84e-14 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF22-TDOA | public | s | 1 | 1 | 1 | 0 | 1.91e-17 | 4.53e-15 | -1.91e-17 | 1.91e-17 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF23-FDOA | public | Hz | 1 | 1 | 1 | 0 | 3.64e-12 | 5.18e-16 | -3.64e-12 | 3.64e-12 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF23-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 4.66e-10 | 1.69e-16 | 4.66e-10 | 4.66e-10 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF23-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF23-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF23-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 9.09e-13 | 1.63e-16 | 9.09e-13 | 9.09e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF23-TDOA | public | s | 1 | 1 | 1 | 0 | 8.67e-19 | 3.45e-16 | -8.67e-19 | 8.67e-19 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF3-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF3-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF3-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF3-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 1.82e-12 | 1.38e-16 | 1.82e-12 | 1.82e-12 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF3-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF3-TDOA | public | s | 1 | 1 | 1 | 0 | 8.67e-19 | 3.31e-16 | -8.67e-19 | 8.67e-19 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF4-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF4-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF4-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 1.49e-8 | 2.17e-16 | -1.49e-8 | 1.49e-8 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF4-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF4-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 9.09e-13 | 1.72e-16 | -9.09e-13 | 9.09e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF4-TDOA | public | s | 1 | 1 | 1 | 0 | 3.64e-17 | 1.08e-14 | -3.64e-17 | 3.64e-17 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF5-FDOA | public | Hz | 1 | 1 | 1 | 0 | 4.37e-11 | 4.24e-16 | -4.37e-11 | 4.37e-11 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF5-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF5-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 2.33e-10 | 1.24e-16 | 2.33e-10 | 2.33e-10 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF5-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF5-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF5-TDOA | public | s | 1 | 1 | 1 | 0 | 8.67e-19 | 2.89e-16 | 8.67e-19 | 8.67e-19 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF6-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF6-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF6-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 1.49e-8 | 2.16e-16 | -1.49e-8 | 1.49e-8 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF6-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF6-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 4.55e-13 | 1.24e-16 | -4.55e-13 | 4.55e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF6-TDOA | public | s | 1 | 1 | 1 | 0 | 1.65e-17 | 3.80e-15 | -1.65e-17 | 1.65e-17 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF7-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF7-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF7-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF7-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 9.09e-13 | 1.93e-16 | -9.09e-13 | 9.09e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF7-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 4.55e-13 | 2.13e-16 | -4.55e-13 | 4.55e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF7-TDOA | public | s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF8-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF8-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF8-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF8-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 4.55e-13 | 1.26e-16 | 4.55e-13 | 4.55e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF8-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 1.14e-13 | 1.81e-16 | -1.14e-13 | 1.14e-13 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF8-TDOA | public | s | 1 | 1 | 1 | 0 | 6.94e-18 | 1.42e-15 | 6.94e-18 | 6.94e-18 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF9-FDOA | public | Hz | 1 | 1 | 1 | 0 | 1.46e-11 | 1.31e-16 | -1.46e-11 | 1.46e-11 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF9-PATH-ADJACENT | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF9-PATH-PRIMARY | public | m | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF9-RATE-ADJACENT | public | m/s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF9-RATE-PRIMARY | public | m/s | 1 | 1 | 1 | 0 | 1.82e-12 | 1.34e-16 | 1.82e-12 | 1.82e-12 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | REF9-TDOA | public | s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| PROP-TDOA-FDOA-RELAYED | SYMMETRY-COMMON-VELOCITY-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| PROP-TDOA-FDOA-RELAYED | SYMMETRY-SWAP-FDOA | public | Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| PROP-TDOA-FDOA-RELAYED | SYMMETRY-SWAP-TDOA | public | s | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| PROP-TOTAL-P618 | AT | private | dB | 68 | 68 | 68 | 0 | 7.11e-15 | 2.16e-16 | 3.71e-16 | 3.55e-15 | published-vector | documented model domain: 0.001-50 %, components supplied by the caller |

## Physical model validity

Verified in docs/validation/matrix.json means the implementation matches its stated model. It does not mean the model
matches real hardware. Rows below carry a separate model validity property; a row not listed has not been assessed.

| Row | Verification status | Model validity | Basis |
| --- | --- | --- | --- |
| apertureGainDbi | Verified | unvalidated | Agreement is with independent references for the stated textbook formula, which shows the implementation matches its stated model. The model has not been compared with measurements of real antennas, so how well it predicts real dishes is unvalidated. |
| blockageEfficiency | Verified | unvalidated | Agreement is with independent references for the stated textbook formula, which shows the implementation matches its stated model. The model has not been compared with measurements of real antennas, so how well it predicts real dishes is unvalidated. |
| cascadeThirdOrderInterceptCoherent | Verified | unvalidated | A cascade intercept formula is an approximation of the combined distortion; no comparison with measured cascades was made. |
| cascadeThirdOrderInterceptIncoherent | Verified | unvalidated | A cascade intercept formula is an approximation of the combined distortion; no comparison with measured cascades was made. |
| dishMainLobeGainDbi | Verified | unvalidated | Agreement is with independent references for the stated textbook formula, which shows the implementation matches its stated model. The model has not been compared with measurements of real antennas, so how well it predicts real dishes is unvalidated. |
| dishPatternGainDbi | Verified | unvalidated | Agreement is with independent mathematics (mpmath reference values for the dish composite pattern), which shows the implementation matches its stated model. It has not been compared with measured antenna patterns, so how well the model predicts real dishes is unvalidated. |
| dishPointingLossDb | Verified | unvalidated | Agreement is with independent mathematics (mpmath reference values for the dish composite pattern), which shows the implementation matches its stated model. It has not been compared with measured antenna patterns, so how well the model predicts real dishes is unvalidated. |
| firstSidelobeLevelDbi | Verified | unvalidated | Agreement is with independent references for the stated textbook formula, which shows the implementation matches its stated model. The model has not been compared with measurements of real antennas, so how well it predicts real dishes is unvalidated. |
| halfPowerBeamwidthDeg | Verified | unvalidated | Agreement is with independent references for the stated textbook formula, which shows the implementation matches its stated model. The model has not been compared with measurements of real antennas, so how well it predicts real dishes is unvalidated. |
| ruzeEfficiency | Verified | unvalidated | Agreement is with independent references for the stated textbook formula, which shows the implementation matches its stated model. The model has not been compared with measurements of real antennas, so how well it predicts real dishes is unvalidated. |
| ruzeLossDb | Verified | unvalidated | Agreement is with independent references for the stated textbook formula, which shows the implementation matches its stated model. The model has not been compared with measurements of real antennas, so how well it predicts real dishes is unvalidated. |
| s465EnvelopeDbi | Verified | unvalidated | Agreement is with the ITU-R recommendation text, which shows the implementation matches the published envelope. The envelope is a regulatory reference pattern, not a prediction for a particular antenna, and has not been compared with measured patterns. |
| s580EnvelopeDbi | Verified | unvalidated | Agreement is with the ITU-R recommendation text, which shows the implementation matches the published envelope. The envelope is a regulatory reference pattern, not a prediction for a particular antenna, and has not been compared with measured patterns. |

## Sources

- amplifier.py rftk-amplifier@1
- hand derivation rftk-amplifier@1
- two-tone-timedomain.py rftk-amplifier@1
- definition rftk-amplifier@1
- amplifier-rapp-large-s.py rftk-amplifier@1
- SignalRange twoToneResponse rftk-amplifier@1
- SignalRange amplifier-models.ts rftk-amplifier@1
- SignalRange rappSmoothnessForGap rftk-amplifier@1
- cpi-655-0025c 655-0025C 10-2023
- itu-r-s580-6 S.580-6
- rftk-mpmath-benchmarks validation/benchmarks/fundamentals.py@1
- validation/benchmarks/rc-gaussian-rbw.py (mpmath, 40 digits) rftk-rbw-rc@1
- closed-form limit written in test rftk-rbw-rc@1
- validation/benchmarks/rc-gaussian-rbw.py trace cases (mpmath, 40 digits) rftk-rbw-rc-trace@1
- closed-form limit written in test rftk-rbw-rc-trace@1
- rftk single-point and rectangle functions (regression, not independent) rftk-rbw-rc-trace@1
- itu-r-sg3-valex-8.3.0 CG-3M3J-13-ValEx-Rev8.3.0
- Steer, Microwave and RF Design II: Transmission Lines section 2.5.3
- itu-r-sg3-valex-8.3.1 CG-3M3J-13-ValEx-Rev8.3.1
- validation/reference/tdoa-fdoa-relayed-reference.json (mpmath, 40 digits) rftk-relayed@1
- central difference of relayed TDOA rftk-relayed@1
- hand 3-4-5 geometry rftk-relayed@1
- hand derivation rftk-relayed@1
- single-hop tdoaS limit rftk-relayed@1
- Galilean invariance rftk-relayed@1
- antisymmetry under relay swap rftk-relayed@1
