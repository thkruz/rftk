# rftk numerical accuracy report

Version 0.0.0-development, revision 1d77971-dirty, 2026-12-14T23:05:00.503Z, Node v24.22.1. 10107 recorded checks.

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
| PROP-GAS-P676-A2-INST | partially-validated | ITU-R P.676-13 Annex 2 sections 1.1 and 2.1 | 9 | 90 | 0 | h0 interpolated between nodes, C and Ku band | Annex 2 statistical method (needs P.2145 maps); elevation < 5 deg |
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

## Outputs

| Model | Output | Unit | Checks | Distinct inputs | Pass | Fail | Max abs err | Max rel err | Mean signed | p95 abs | Evidence | Domain covered |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| AMP-IM3 | IM3-CIM3-10 | dB | 1 | 1 | 1 | 0 | 7.11e-15 | 2.95e-16 | 7.11e-15 | 7.11e-15 | independent-benchmark |  |
| AMP-IM3 | IM3-CIM3-20 | dB | 1 | 1 | 1 | 0 | 6.39e-14 | 1.49e-15 | 6.39e-14 | 6.39e-14 | independent-benchmark |  |
| AMP-IM3 | IM3-CIM3-3 | dB | 1 | 1 | 1 | 0 | 5.33e-15 | 3.90e-16 | 5.33e-15 | 5.33e-15 | independent-benchmark |  |
| AMP-IM3 | IM3-CIM3-30 | dB | 1 | 1 | 1 | 0 | 2.28e-12 | 3.63e-14 | -2.28e-12 | 2.28e-12 | independent-benchmark |  |
| AMP-IM3 | IM3-CIM3-6 | dB | 1 | 1 | 1 | 0 | 3.55e-15 | 2.01e-16 | -3.55e-15 | 3.55e-15 | independent-benchmark |  |
| AMP-IM3 | IM3-CUBIC-40 | dB | 1 | 1 | 1 | 0 | 8.69e-4 | 1.01e-5 | 8.69e-4 | 8.69e-4 | analytical-limit |  |
| AMP-IM3 | IM3-CUBIC-50 | dB | 1 | 1 | 1 | 0 | 8.69e-5 | 8.19e-7 | 8.69e-5 | 8.69e-5 | analytical-limit |  |
| AMP-IM3 | IM3-CUBIC-PM-40 | dB | 1 | 1 | 1 | 0 | 1.44e-3 | 1.73e-5 | 1.44e-3 | 1.44e-3 | analytical-limit |  |
| AMP-IM3 | IM3-PERTONE-10 | dB | 1 | 1 | 1 | 0 | 3.55e-15 | 4.34e-16 | -3.55e-15 | 3.55e-15 | independent-benchmark |  |
| AMP-IM3 | IM3-PERTONE-20 | dB | 1 | 1 | 1 | 0 | 3.55e-15 | 2.08e-16 | -3.55e-15 | 3.55e-15 | independent-benchmark |  |
| AMP-IM3 | IM3-PERTONE-3 | dB | 1 | 1 | 1 | 0 | 8.88e-16 | 1.89e-16 | 8.88e-16 | 8.88e-16 | independent-benchmark |  |
| AMP-IM3 | IM3-PERTONE-30 | dB | 1 | 1 | 1 | 0 | 1.78e-14 | 6.58e-16 | 1.78e-14 | 1.78e-14 | independent-benchmark |  |
| AMP-IM3 | IM3-PERTONE-6 | dB | 1 | 1 | 1 | 0 | 2.66e-15 | 4.66e-16 | -2.66e-15 | 2.66e-15 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--10-cim3 | dB | 1 | 1 | 1 | 0 | 2.67e-11 | 5.11e-13 | 2.67e-11 | 2.67e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--10-im3 | dB | 1 | 1 | 1 | 0 | 2.68e-11 | 7.61e-13 | -2.68e-11 | 2.68e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--10-pertone | dB | 1 | 1 | 1 | 0 | 1.31e-13 | 7.77e-15 | -1.31e-13 | 1.31e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--20-cim3 | dB | 1 | 1 | 1 | 0 | 2.67e-10 | 3.70e-12 | 2.67e-10 | 2.67e-10 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--20-im3 | dB | 1 | 1 | 1 | 0 | 2.67e-10 | 4.10e-12 | -2.67e-10 | 2.67e-10 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--20-pertone | dB | 1 | 1 | 1 | 0 | 1.57e-13 | 2.25e-14 | -1.57e-13 | 1.57e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--30-cim3 | dB | 1 | 1 | 1 | 0 | 2.62e-9 | 2.85e-11 | 2.62e-9 | 2.62e-9 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--30-im3 | dB | 1 | 1 | 1 | 0 | 2.62e-9 | 2.76e-11 | -2.62e-9 | 2.62e-9 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--30-pertone | dB | 1 | 1 | 1 | 0 | 1.44e-13 | 4.78e-14 | -1.44e-13 | 1.44e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--40-cim3 | dB | 1 | 1 | 1 | 0 | 2.66e-8 | 2.37e-10 | 2.66e-8 | 2.66e-8 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--40-im3 | dB | 1 | 1 | 1 | 0 | 2.66e-8 | 2.12e-10 | -2.66e-8 | 2.66e-8 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--40-pertone | dB | 1 | 1 | 1 | 0 | 1.53e-13 | 1.17e-14 | -1.53e-13 | 1.53e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--5-cim3 | dB | 1 | 1 | 1 | 0 | 8.73e-12 | 2.06e-13 | 8.73e-12 | 8.73e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--5-im3 | dB | 1 | 1 | 1 | 0 | 8.87e-12 | 4.31e-13 | -8.87e-12 | 8.87e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--5-pertone | dB | 1 | 1 | 1 | 0 | 1.46e-13 | 6.69e-15 | -1.46e-13 | 1.46e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--50-cim3 | dB | 1 | 1 | 1 | 0 | 2.66e-7 | 2.02e-9 | 2.66e-7 | 2.66e-7 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--50-im3 | dB | 1 | 1 | 1 | 0 | 2.66e-7 | 1.72e-9 | -2.66e-7 | 2.66e-7 | independent-benchmark |  |
| AMP-IM3 | rapp-s1--50-pertone | dB | 1 | 1 | 1 | 0 | 1.42e-13 | 6.18e-15 | -1.42e-13 | 1.42e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-0-cim3 | dB | 1 | 1 | 1 | 0 | 2.98e-12 | 9.06e-14 | 2.98e-12 | 2.98e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-0-im3 | dB | 1 | 1 | 1 | 0 | 3.10e-12 | 4.72e-13 | -3.10e-12 | 3.10e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-0-pertone | dB | 1 | 1 | 1 | 0 | 1.14e-13 | 4.31e-15 | -1.14e-13 | 1.14e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-10-cim3 | dB | 1 | 1 | 1 | 0 | 3.87e-13 | 2.14e-14 | 3.87e-13 | 3.87e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-10-im3 | dB | 1 | 1 | 1 | 0 | 4.46e-13 | 2.95e-14 | -4.46e-13 | 4.46e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-10-pertone | dB | 1 | 1 | 1 | 0 | 5.68e-14 | 1.71e-15 | -5.68e-14 | 5.68e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-14-cim3 | dB | 1 | 1 | 1 | 0 | 1.39e-13 | 9.53e-15 | 1.39e-13 | 1.39e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-14-im3 | dB | 1 | 1 | 1 | 0 | 1.81e-13 | 9.06e-15 | -1.81e-13 | 1.81e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-14-pertone | dB | 1 | 1 | 1 | 0 | 4.26e-14 | 1.23e-15 | -4.26e-14 | 4.26e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-20-cim3 | dB | 1 | 1 | 1 | 0 | 7.11e-15 | 6.14e-16 | 7.11e-15 | 7.11e-15 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-20-im3 | dB | 1 | 1 | 1 | 0 | 2.13e-14 | 8.89e-16 | -2.13e-14 | 2.13e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-20-pertone | dB | 1 | 1 | 1 | 0 | 1.42e-14 | 4.00e-16 | -1.42e-14 | 1.42e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-3-cim3 | dB | 1 | 1 | 1 | 0 | 1.58e-12 | 5.71e-14 | 1.58e-12 | 1.58e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-3-im3 | dB | 1 | 1 | 1 | 0 | 1.70e-12 | 1.50e-12 | -1.70e-12 | 1.70e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-3-pertone | dB | 1 | 1 | 1 | 0 | 1.10e-13 | 3.81e-15 | -1.10e-13 | 1.10e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-6-cim3 | dB | 1 | 1 | 1 | 0 | 8.74e-13 | 3.78e-14 | 8.74e-13 | 8.74e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-6-im3 | dB | 1 | 1 | 1 | 0 | 9.77e-13 | 1.23e-13 | -9.77e-13 | 9.77e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-6-pertone | dB | 1 | 1 | 1 | 0 | 1.03e-13 | 3.32e-15 | -1.03e-13 | 1.03e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-8-cim3 | dB | 1 | 1 | 1 | 0 | 5.90e-13 | 2.89e-14 | 5.90e-13 | 5.90e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-8-im3 | dB | 1 | 1 | 1 | 0 | 6.73e-13 | 5.70e-14 | -6.73e-13 | 6.73e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s1-8-pertone | dB | 1 | 1 | 1 | 0 | 8.53e-14 | 2.65e-15 | -8.53e-14 | 8.53e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--10-cim3 | dB | 1 | 1 | 1 | 0 | 2.11e-9 | 2.34e-11 | 2.11e-9 | 2.11e-9 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--10-im3 | dB | 1 | 1 | 1 | 0 | 2.11e-9 | 2.88e-11 | -2.11e-9 | 2.11e-9 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--10-pertone | dB | 1 | 1 | 1 | 0 | 1.35e-13 | 7.95e-15 | -1.35e-13 | 1.35e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--20-cim3 | dB | 1 | 1 | 1 | 0 | 2.16e-7 | 1.66e-9 | 2.16e-7 | 2.16e-7 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--20-im3 | dB | 1 | 1 | 1 | 0 | 2.16e-7 | 1.76e-9 | -2.16e-7 | 2.16e-7 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--20-pertone | dB | 1 | 1 | 1 | 0 | 1.36e-13 | 1.94e-14 | -1.36e-13 | 1.36e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--5-cim3 | dB | 1 | 1 | 1 | 0 | 2.14e-10 | 3.06e-12 | 2.14e-10 | 2.14e-10 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--5-im3 | dB | 1 | 1 | 1 | 0 | 2.14e-10 | 4.45e-12 | -2.14e-10 | 2.14e-10 | independent-benchmark |  |
| AMP-IM3 | rapp-s2--5-pertone | dB | 1 | 1 | 1 | 0 | 1.46e-13 | 6.63e-15 | -1.46e-13 | 1.46e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-0-cim3 | dB | 1 | 1 | 1 | 0 | 2.16e-11 | 4.30e-13 | 2.16e-11 | 2.16e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-0-im3 | dB | 1 | 1 | 1 | 0 | 2.18e-11 | 9.33e-13 | -2.18e-11 | 2.18e-11 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-0-pertone | dB | 1 | 1 | 1 | 0 | 1.46e-13 | 5.41e-15 | -1.46e-13 | 1.46e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-10-cim3 | dB | 1 | 1 | 1 | 0 | 5.19e-13 | 2.82e-14 | 5.19e-13 | 5.19e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-10-im3 | dB | 1 | 1 | 1 | 0 | 5.97e-13 | 3.70e-14 | -5.97e-13 | 5.97e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-10-pertone | dB | 1 | 1 | 1 | 0 | 7.82e-14 | 2.26e-15 | -7.82e-14 | 7.82e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-14-cim3 | dB | 1 | 1 | 1 | 0 | 9.59e-14 | 7.20e-15 | 9.59e-14 | 9.59e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-14-im3 | dB | 1 | 1 | 1 | 0 | 1.24e-13 | 5.61e-15 | -1.24e-13 | 1.24e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-14-pertone | dB | 1 | 1 | 1 | 0 | 2.84e-14 | 8.01e-16 | -2.84e-14 | 2.84e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-20-cim3 | dB | 1 | 1 | 1 | 0 | 4.26e-14 | 4.04e-15 | -4.26e-14 | 4.26e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-20-im3 | dB | 1 | 1 | 1 | 0 | 4.26e-14 | 1.68e-15 | 4.26e-14 | 4.26e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-20-pertone | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-3-cim3 | dB | 1 | 1 | 1 | 0 | 6.03e-12 | 1.55e-13 | 6.03e-12 | 6.03e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-3-im3 | dB | 1 | 1 | 1 | 0 | 6.16e-12 | 6.86e-13 | -6.16e-12 | 6.16e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-3-pertone | dB | 1 | 1 | 1 | 0 | 1.28e-13 | 4.29e-15 | -1.28e-13 | 1.28e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-6-cim3 | dB | 1 | 1 | 1 | 0 | 1.93e-12 | 6.79e-14 | 1.93e-12 | 1.93e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-6-im3 | dB | 1 | 1 | 1 | 0 | 2.03e-12 | 5.16e-13 | -2.03e-12 | 2.03e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-6-pertone | dB | 1 | 1 | 1 | 0 | 1.07e-13 | 3.30e-15 | -1.07e-13 | 1.07e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-8-cim3 | dB | 1 | 1 | 1 | 0 | 9.95e-13 | 4.38e-14 | 9.95e-13 | 9.95e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-8-im3 | dB | 1 | 1 | 1 | 0 | 1.09e-12 | 9.96e-14 | -1.09e-12 | 1.09e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s2-8-pertone | dB | 1 | 1 | 1 | 0 | 9.24e-14 | 2.75e-15 | -9.24e-14 | 9.24e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-0-cim3 | dB | 1 | 1 | 1 | 0 | 6.41e-9 | 6.43e-11 | 6.41e-9 | 6.41e-9 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-0-im3 | dB | 1 | 1 | 1 | 0 | 6.41e-9 | 8.82e-11 | -6.41e-9 | 6.41e-9 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-0-pertone | dB | 1 | 1 | 1 | 0 | 1.53e-13 | 5.66e-15 | -1.53e-13 | 1.53e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-10-cim3 | dB | 1 | 1 | 1 | 0 | 6.96e-13 | 3.83e-14 | 6.96e-13 | 6.96e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-10-im3 | dB | 1 | 1 | 1 | 0 | 7.60e-13 | 4.49e-14 | -7.60e-13 | 7.60e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-10-pertone | dB | 1 | 1 | 1 | 0 | 6.39e-14 | 1.82e-15 | -6.39e-14 | 6.39e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-14-cim3 | dB | 1 | 1 | 1 | 0 | 2.84e-14 | 2.30e-15 | 2.84e-14 | 2.84e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-14-im3 | dB | 1 | 1 | 1 | 0 | 4.26e-14 | 1.82e-15 | -4.26e-14 | 4.26e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-14-pertone | dB | 1 | 1 | 1 | 0 | 1.42e-14 | 3.98e-16 | -1.42e-14 | 1.42e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-20-cim3 | dB | 1 | 1 | 1 | 0 | 6.39e-14 | 6.27e-15 | -6.39e-14 | 6.39e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-20-im3 | dB | 1 | 1 | 1 | 0 | 7.11e-14 | 2.75e-15 | 7.11e-14 | 7.11e-14 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-20-pertone | dB | 1 | 1 | 1 | 0 | 7.11e-15 | 1.97e-16 | 7.11e-15 | 7.11e-15 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-3-cim3 | dB | 1 | 1 | 1 | 0 | 2.05e-10 | 2.94e-12 | 2.05e-10 | 2.05e-10 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-3-im3 | dB | 1 | 1 | 1 | 0 | 2.05e-10 | 5.16e-12 | -2.05e-10 | 2.05e-10 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-3-pertone | dB | 1 | 1 | 1 | 0 | 1.28e-13 | 4.27e-15 | -1.28e-13 | 1.28e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-6-cim3 | dB | 1 | 1 | 1 | 0 | 8.18e-12 | 2.00e-13 | 8.18e-12 | 8.18e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-6-im3 | dB | 1 | 1 | 1 | 0 | 8.31e-12 | 1.05e-12 | -8.31e-12 | 8.31e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-6-pertone | dB | 1 | 1 | 1 | 0 | 1.35e-13 | 4.11e-15 | -1.35e-13 | 1.35e-13 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-8-cim3 | dB | 1 | 1 | 1 | 0 | 1.79e-12 | 6.88e-14 | 1.79e-12 | 1.79e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-8-im3 | dB | 1 | 1 | 1 | 0 | 1.90e-12 | 2.30e-13 | -1.90e-12 | 1.90e-12 | independent-benchmark |  |
| AMP-IM3 | rapp-s5-8-pertone | dB | 1 | 1 | 1 | 0 | 1.07e-13 | 3.10e-15 | -1.07e-13 | 1.07e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--10-cim3 | dB | 1 | 1 | 1 | 0 | 2.55e-11 | 4.65e-13 | 2.55e-11 | 2.55e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--10-im3 | dB | 1 | 1 | 1 | 0 | 2.57e-11 | 6.77e-13 | -2.57e-11 | 2.57e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--10-pertone | dB | 1 | 1 | 1 | 0 | 1.46e-13 | 8.59e-15 | -1.46e-13 | 1.46e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--20-cim3 | dB | 1 | 1 | 1 | 0 | 2.74e-10 | 3.66e-12 | 2.74e-10 | 2.74e-10 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--20-im3 | dB | 1 | 1 | 1 | 0 | 2.74e-10 | 4.04e-12 | -2.74e-10 | 2.74e-10 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--20-pertone | dB | 1 | 1 | 1 | 0 | 1.50e-13 | 2.15e-14 | -1.50e-13 | 1.50e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--30-cim3 | dB | 1 | 1 | 1 | 0 | 2.60e-9 | 2.74e-11 | 2.60e-9 | 2.60e-9 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--30-im3 | dB | 1 | 1 | 1 | 0 | 2.60e-9 | 2.66e-11 | -2.60e-9 | 2.60e-9 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--30-pertone | dB | 1 | 1 | 1 | 0 | 1.41e-13 | 4.68e-14 | -1.41e-13 | 1.41e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--40-cim3 | dB | 1 | 1 | 1 | 0 | 2.72e-8 | 2.37e-10 | 2.72e-8 | 2.72e-8 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--40-im3 | dB | 1 | 1 | 1 | 0 | 2.72e-8 | 2.13e-10 | -2.72e-8 | 2.72e-8 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--40-pertone | dB | 1 | 1 | 1 | 0 | 1.44e-13 | 1.11e-14 | -1.44e-13 | 1.44e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--5-cim3 | dB | 1 | 1 | 1 | 0 | 8.63e-12 | 1.92e-13 | 8.63e-12 | 8.63e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--5-im3 | dB | 1 | 1 | 1 | 0 | 8.77e-12 | 3.80e-13 | -8.77e-12 | 8.77e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--5-pertone | dB | 1 | 1 | 1 | 0 | 1.39e-13 | 6.33e-15 | -1.39e-13 | 1.39e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--50-cim3 | dB | 1 | 1 | 1 | 0 | 2.74e-7 | 2.03e-9 | 2.74e-7 | 2.74e-7 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--50-im3 | dB | 1 | 1 | 1 | 0 | 2.74e-7 | 1.74e-9 | -2.74e-7 | 2.74e-7 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm--50-pertone | dB | 1 | 1 | 1 | 0 | 1.46e-13 | 6.33e-15 | -1.46e-13 | 1.46e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-0-cim3 | dB | 1 | 1 | 1 | 0 | 2.78e-12 | 7.89e-14 | 2.78e-12 | 2.78e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-0-im3 | dB | 1 | 1 | 1 | 0 | 2.90e-12 | 3.40e-13 | -2.90e-12 | 2.90e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-0-pertone | dB | 1 | 1 | 1 | 0 | 1.24e-13 | 4.66e-15 | -1.24e-13 | 1.24e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-10-cim3 | dB | 1 | 1 | 1 | 0 | 3.20e-13 | 1.80e-14 | 3.20e-13 | 3.20e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-10-im3 | dB | 1 | 1 | 1 | 0 | 4.05e-13 | 2.45e-14 | -4.05e-13 | 4.05e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-10-pertone | dB | 1 | 1 | 1 | 0 | 8.53e-14 | 2.49e-15 | -8.53e-14 | 8.53e-14 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-14-cim3 | dB | 1 | 1 | 1 | 0 | 7.11e-14 | 5.67e-15 | 7.11e-14 | 7.11e-14 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-14-im3 | dB | 1 | 1 | 1 | 0 | 1.07e-13 | 4.65e-15 | -1.07e-13 | 1.07e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-14-pertone | dB | 1 | 1 | 1 | 0 | 3.55e-14 | 1.00e-15 | -3.55e-14 | 3.55e-14 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-20-cim3 | dB | 1 | 1 | 1 | 0 | 7.11e-14 | 9.92e-15 | -7.11e-14 | 7.11e-14 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-20-im3 | dB | 1 | 1 | 1 | 0 | 1.28e-13 | 4.70e-15 | 1.28e-13 | 1.28e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-20-pertone | dB | 1 | 1 | 1 | 0 | 5.68e-14 | 1.65e-15 | 5.68e-14 | 5.68e-14 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-3-cim3 | dB | 1 | 1 | 1 | 0 | 1.43e-12 | 4.84e-14 | 1.43e-12 | 1.43e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-3-im3 | dB | 1 | 1 | 1 | 0 | 1.55e-12 | 9.61e-12 | -1.55e-12 | 1.55e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-3-pertone | dB | 1 | 1 | 1 | 0 | 1.24e-13 | 4.23e-15 | -1.24e-13 | 1.24e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-6-cim3 | dB | 1 | 1 | 1 | 0 | 7.67e-13 | 3.18e-14 | 7.67e-13 | 7.67e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-6-im3 | dB | 1 | 1 | 1 | 0 | 8.87e-13 | 1.16e-13 | -8.87e-13 | 8.87e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-6-pertone | dB | 1 | 1 | 1 | 0 | 1.21e-13 | 3.80e-15 | -1.21e-13 | 1.21e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-8-cim3 | dB | 1 | 1 | 1 | 0 | 4.90e-13 | 2.36e-14 | 4.90e-13 | 4.90e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-8-im3 | dB | 1 | 1 | 1 | 0 | 5.97e-13 | 4.82e-14 | -5.97e-13 | 5.97e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-ampm-8-pertone | dB | 1 | 1 | 1 | 0 | 1.07e-13 | 3.21e-15 | -1.07e-13 | 1.07e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--10-cim3 | dB | 1 | 1 | 1 | 0 | 5.38e-11 | 9.26e-13 | 5.38e-11 | 5.38e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--10-im3 | dB | 1 | 1 | 1 | 0 | 5.40e-11 | 1.31e-12 | -5.40e-11 | 5.40e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--10-pertone | dB | 1 | 1 | 1 | 0 | 1.49e-13 | 8.80e-15 | -1.49e-13 | 1.49e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--20-cim3 | dB | 1 | 1 | 1 | 0 | 5.38e-10 | 6.89e-12 | 5.38e-10 | 5.38e-10 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--20-im3 | dB | 1 | 1 | 1 | 0 | 5.38e-10 | 7.57e-12 | -5.38e-10 | 5.38e-10 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--20-pertone | dB | 1 | 1 | 1 | 0 | 1.57e-13 | 2.25e-14 | -1.57e-13 | 1.57e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--30-cim3 | dB | 1 | 1 | 1 | 0 | 5.43e-9 | 5.54e-11 | 5.43e-9 | 5.43e-9 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--30-im3 | dB | 1 | 1 | 1 | 0 | 5.43e-9 | 5.38e-11 | -5.43e-9 | 5.43e-9 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--30-pertone | dB | 1 | 1 | 1 | 0 | 1.52e-13 | 5.04e-14 | -1.52e-13 | 1.52e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--40-cim3 | dB | 1 | 1 | 1 | 0 | 5.27e-8 | 4.46e-10 | 5.27e-8 | 5.27e-8 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--40-im3 | dB | 1 | 1 | 1 | 0 | 5.27e-8 | 4.02e-10 | -5.27e-8 | 5.27e-8 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--40-pertone | dB | 1 | 1 | 1 | 0 | 1.31e-13 | 1.01e-14 | -1.31e-13 | 1.31e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--5-cim3 | dB | 1 | 1 | 1 | 0 | 1.68e-11 | 3.49e-13 | 1.68e-11 | 1.68e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--5-im3 | dB | 1 | 1 | 1 | 0 | 1.69e-11 | 6.45e-13 | -1.69e-11 | 1.69e-11 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--5-pertone | dB | 1 | 1 | 1 | 0 | 1.42e-13 | 6.49e-15 | -1.42e-13 | 1.42e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--50-cim3 | dB | 1 | 1 | 1 | 0 | 5.28e-7 | 3.82e-9 | 5.28e-7 | 5.28e-7 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--50-im3 | dB | 1 | 1 | 1 | 0 | 5.28e-7 | 3.28e-9 | -5.28e-7 | 5.28e-7 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm--50-pertone | dB | 1 | 1 | 1 | 0 | 1.42e-13 | 6.18e-15 | -1.42e-13 | 1.42e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-0-cim3 | dB | 1 | 1 | 1 | 0 | 5.54e-12 | 1.45e-13 | 5.54e-12 | 5.54e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-0-im3 | dB | 1 | 1 | 1 | 0 | 5.66e-12 | 4.88e-13 | -5.66e-12 | 5.66e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-0-pertone | dB | 1 | 1 | 1 | 0 | 1.31e-13 | 4.93e-15 | -1.31e-13 | 1.31e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-10-cim3 | dB | 1 | 1 | 1 | 0 | 5.86e-13 | 2.94e-14 | 5.86e-13 | 5.86e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-10-im3 | dB | 1 | 1 | 1 | 0 | 6.71e-13 | 4.67e-14 | -6.71e-13 | 6.71e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-10-pertone | dB | 1 | 1 | 1 | 0 | 8.53e-14 | 2.49e-15 | -8.53e-14 | 8.53e-14 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-14-cim3 | dB | 1 | 1 | 1 | 0 | 2.03e-13 | 1.45e-14 | 2.03e-13 | 2.03e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-14-im3 | dB | 1 | 1 | 1 | 0 | 2.38e-13 | 1.10e-14 | -2.38e-13 | 2.38e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-14-pertone | dB | 1 | 1 | 1 | 0 | 3.55e-14 | 1.00e-15 | -3.55e-14 | 3.55e-14 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-20-cim3 | dB | 1 | 1 | 1 | 0 | 2.13e-14 | 2.83e-15 | -2.13e-14 | 2.13e-14 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-20-im3 | dB | 1 | 1 | 1 | 0 | 9.24e-14 | 3.43e-15 | 9.24e-14 | 9.24e-14 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-20-pertone | dB | 1 | 1 | 1 | 0 | 7.11e-14 | 2.06e-15 | 7.11e-14 | 7.11e-14 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-3-cim3 | dB | 1 | 1 | 1 | 0 | 2.82e-12 | 8.68e-14 | 2.82e-12 | 2.82e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-3-im3 | dB | 1 | 1 | 1 | 0 | 2.95e-12 | 9.47e-13 | -2.95e-12 | 2.95e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-3-pertone | dB | 1 | 1 | 1 | 0 | 1.28e-13 | 4.36e-15 | -1.28e-13 | 1.28e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-6-cim3 | dB | 1 | 1 | 1 | 0 | 1.44e-12 | 5.36e-14 | 1.44e-12 | 1.44e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-6-im3 | dB | 1 | 1 | 1 | 0 | 1.56e-12 | 3.16e-13 | -1.56e-12 | 1.56e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-6-pertone | dB | 1 | 1 | 1 | 0 | 1.21e-13 | 3.80e-15 | -1.21e-13 | 1.21e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-8-cim3 | dB | 1 | 1 | 1 | 0 | 9.24e-13 | 3.97e-14 | 9.24e-13 | 9.24e-13 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-8-im3 | dB | 1 | 1 | 1 | 0 | 1.04e-12 | 1.05e-13 | -1.04e-12 | 1.04e-12 | independent-benchmark |  |
| AMP-IM3 | saleh-noampm-8-pertone | dB | 1 | 1 | 1 | 0 | 1.21e-13 | 3.64e-15 | -1.21e-13 | 1.21e-13 | independent-benchmark |  |
| AMP-MODEL | HPA01-FROM-P1DB | dB | 1 | 1 | 1 | 0 | 1.78e-15 | n/a | 1.78e-15 | 1.78e-15 | analytical-limit |  |
| AMP-MODEL | HPA01-FROM-SAT | dB | 1 | 1 | 1 | 0 | 4.44e-15 | 1.08e-15 | 4.44e-15 | 4.44e-15 | independent-benchmark |  |
| AMP-MODEL | OBO-SAT-IBO-0 | dB | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | independent-benchmark |  |
| AMP-MODEL | OBO-SAT-IBO-10 | dB | 1 | 1 | 1 | 0 | 8.88e-16 | 1.85e-16 | 8.88e-16 | 8.88e-16 | independent-benchmark |  |
| AMP-MODEL | OBO-SAT-IBO-3 | dB | 1 | 1 | 1 | 0 | 1.11e-16 | 2.19e-16 | -1.11e-16 | 1.11e-16 | independent-benchmark |  |
| AMP-MODEL | OBO-SAT-IBO-6 | dB | 1 | 1 | 1 | 0 | 2.22e-16 | 1.15e-16 | 2.22e-16 | 2.22e-16 | independent-benchmark |  |
| AMP-MODEL | P1DB-COMPRESSION-rapp-1 | dB | 1 | 1 | 1 | 0 | 1.78e-15 | 1.78e-15 | 1.78e-15 | 1.78e-15 | analytical-limit |  |
| AMP-MODEL | P1DB-COMPRESSION-rapp-2 | dB | 1 | 1 | 1 | 0 | 6.66e-16 | 6.66e-16 | -6.66e-16 | 6.66e-16 | analytical-limit |  |
| AMP-MODEL | P1DB-COMPRESSION-rapp-3.5 | dB | 1 | 1 | 1 | 0 | 4.44e-16 | 4.44e-16 | 4.44e-16 | 4.44e-16 | analytical-limit |  |
| AMP-MODEL | P1DB-COMPRESSION-rapp-5 | dB | 1 | 1 | 1 | 0 | 3.55e-15 | 3.55e-15 | 3.55e-15 | 3.55e-15 | analytical-limit |  |
| AMP-MODEL | P1DB-COMPRESSION-saleh-1 | dB | 1 | 1 | 1 | 0 | 8.88e-16 | 8.88e-16 | 8.88e-16 | 8.88e-16 | analytical-limit |  |
| AMP-MODEL | P1DB-GAP-RAPP-1 | dB | 1 | 1 | 1 | 0 | 1.78e-15 | 2.59e-16 | -1.78e-15 | 1.78e-15 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-1000 | dB | 1 | 1 | 1 | 0 | 4.86e-117 | 1.12e-14 | -4.86e-117 | 4.86e-117 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-2 | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-200 | dB | 1 | 1 | 1 | 0 | 1.88e-37 | 8.66e-16 | -1.88e-37 | 1.88e-37 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-3 | dB | 1 | 1 | 1 | 0 | 2.22e-16 | 2.21e-16 | 2.22e-16 | 2.22e-16 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-3000 | dB | 1 | 1 | 1 | 0 | 1.30e-316 | 8.99e-14 | -1.30e-316 | 1.30e-316 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-5 | dB | 1 | 1 | 1 | 0 | 2.22e-16 | 6.73e-16 | -2.22e-16 | 2.22e-16 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-50 | dB | 1 | 1 | 1 | 0 | 3.18e-22 | 3.66e-16 | -3.18e-22 | 3.18e-22 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-RAPP-5000 | dB | 1 | 1 | 1 | 0 | 0 | n/a | 0 | 0 | independent-benchmark |  |
| AMP-MODEL | P1DB-GAP-SALEH | dB | 1 | 1 | 1 | 0 | 2.66e-15 | 6.47e-16 | 2.66e-15 | 2.66e-15 | independent-benchmark |  |
| AMP-MODEL | P1DB-IBO-SALEH | dB | 1 | 1 | 1 | 0 | 3.55e-15 | 3.89e-16 | -3.55e-15 | 3.55e-15 | independent-benchmark |  |
| AMP-MODEL | RAPP-S-FOR-GAP-2 | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| AMP-MODEL | RAPP-S-FOR-GAP-3 | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| AMP-MODEL | SALEH-PEAK-R | sqrt(mW) | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| AMP-MODEL | SALEH-PM-HALF | rad | 1 | 1 | 1 | 0 | 2.78e-17 | 1.26e-16 | 2.78e-17 | 2.78e-17 | analytical-limit |  |
| AMP-MODEL | SALEH-PSAT | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | analytical-limit |  |
| AMP-MODEL | SALEH-SS-GAIN | dB | 1 | 1 | 1 | 0 | 8.64e-11 | 2.16e-12 | -8.64e-11 | 8.64e-11 | analytical-limit |  |
| AMP-MODEL | SR-RAPP-IM3--10 | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-IM3--30 | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-IM3-0 | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-OUT--10 | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-OUT-0 | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-OUT-10 | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-OUT-20 | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-OUT-30 | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-RAPP-S | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-SALEH-OUT--10 | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-SALEH-OUT--20 | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-SALEH-OUT--30 | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-SALEH-OUT--40 | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-SALEH-OUT-0 | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| AMP-MODEL | SR-SALEH-OUT-10 | dBm | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | cross-edition-regression |  |
| ANT-GAIN-01 | apertureGainDbi | dBi | 1 | 1 | 1 | 0 | 1.64e-2 | 3.28e-4 | -1.64e-2 | 1.64e-2 | manufacturer-datasheet |  |
| ANT-PAT-01 | s580EnvelopeDbi | dBi | 1 | 1 | 1 | 0 | 2.57e-2 | 7.36e-3 | -2.57e-2 | 2.57e-2 | published-vector |  |
| FUND-FSPL | fsplDb | dB | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| FUND-MISMATCH | gamma | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| FUND-MISMATCH | reflectedFraction | 1 | 1 | 1 | 1 | 0 | 6.94e-18 | 1.73e-16 | 6.94e-18 | 6.94e-18 | independent-benchmark |  |
| FUND-MISMATCH | vswr | 1 | 1 | 1 | 1 | 0 | 2.22e-16 | 1.48e-16 | -2.22e-16 | 2.22e-16 | independent-benchmark |  |
| LINK-COMBINE | CNI | dB | 1 | 1 | 1 | 0 | 1.78e-15 | 1.29e-16 | 1.78e-15 | 1.78e-15 | independent-benchmark |  |
| NOISE-CASCADE | Te | K | 2 | 2 | 2 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| NOISE-NF | Te | K | 1 | 1 | 1 | 0 | 1.42e-14 | 2.42e-16 | 1.42e-14 | 1.42e-14 | independent-benchmark |  |
| NOISE-SKY | Tsky | K | 1 | 1 | 1 | 0 | 2.84e-14 | 2.05e-16 | 2.84e-14 | 2.84e-14 | independent-benchmark |  |
| NOISE-THERMAL | kDb | dBW/K/Hz | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | independent-benchmark |  |
| NOISE-THERMAL | kTB | dBm | 1 | 1 | 1 | 0 | 1.42e-14 | 1.25e-16 | -1.42e-14 | 1.42e-14 | independent-benchmark |  |
| PROP-GAS-P676-A1-SLANT | Agas | dB | 1 | 1 | 1 | 0 | 7.74e-13 | 1.64e-12 | 7.74e-13 | 7.74e-13 | published-vector | f 28..28; el 30..30; h 0..0 |
| PROP-GAS-P676-A1-SLANT | Agas_dB | dB | 2 | 2 | 2 | 0 | 1.76e-13 | 6.33e-13 | 8.98e-14 | 1.76e-13 | published-vector | f_GHz 28..28; hLower_km 1.3..1.3; hUpper_km 8..100; el_deg 30..30 |
| PROP-GAS-P676-A1-SLANT | bending | rad | 1 | 1 | 1 | 0 | 3.77e-15 | 6.89e-12 | 3.77e-15 | 3.77e-15 | published-vector | f 28..28; el 30..30; h 0..0 |
| PROP-GAS-P676-A1-SLANT | bending_rad | rad | 2 | 2 | 2 | 0 | 1.48e-13 | 3.25e-10 | -4.35e-14 | 1.48e-13 | published-vector | f_GHz 28..28; hLower_km 1.3..1.3; hUpper_km 8..100; el_deg 30..30 |
| PROP-GAS-P676-A1-SLANT | e | hPa | 922 | 922 | 922 | 0 | 1.36e-20 | 5.69e-14 | -4.80e-24 | 6.62e-24 | published-vector | hMid 0.00005..99.96 |
| PROP-GAS-P676-A1-SLANT | gammaO | dB/km | 922 | 922 | 922 | 0 | 3.12e-17 | 1.99e-15 | 1.11e-19 | 1.39e-17 | published-vector | hMid 0.00005..99.96 |
| PROP-GAS-P676-A1-SLANT | gammaW | dB/km | 922 | 922 | 922 | 0 | 4.16e-17 | 5.76e-16 | -3.44e-19 | 1.39e-17 | published-vector | hMid 0.00005..99.96 |
| PROP-GAS-P676-A1-SLANT | iLower | 1 | 2 | 2 | 2 | 0 | 0 | 0 | 0 | 0 | published-vector | f_GHz 28..28; hLower_km 1.3..1.3; hUpper_km 8..100; el_deg 30..30 |
| PROP-GAS-P676-A1-SLANT | iUpper | 1 | 2 | 2 | 2 | 0 | 0 | 0 | 0 | 0 | published-vector | f_GHz 28..28; hLower_km 1.3..1.3; hUpper_km 8..100; el_deg 30..30 |
| PROP-GAS-P676-A1-SLANT | m | km | 2 | 2 | 2 | 0 | 7.59e-19 | 7.67e-15 | -7.12e-19 | 7.59e-19 | published-vector | f_GHz 28..28; hLower_km 1.3..1.3; hUpper_km 8..100; el_deg 30..30 |
| PROP-GAS-P676-A1-SLANT | n | 1 | 922 | 922 | 922 | 0 | 2.22e-16 | 2.22e-16 | -2.41e-19 | 0 | published-vector | hMid 0.00005..99.96 |
| PROP-GAS-P676-A1-SLANT | P | hPa | 922 | 922 | 922 | 0 | 1.14e-13 | 5.69e-14 | -6.94e-16 | 5.92e-17 | published-vector | hMid 0.00005..99.96 |
| PROP-GAS-P676-A1-SLANT | p_dry | hPa | 922 | 922 | 922 | 0 | 1.14e-13 | 5.69e-14 | -6.94e-16 | 5.92e-17 | published-vector | hMid 0.00005..99.96 |
| PROP-GAS-P676-A1-SLANT | rho | g/m3 | 922 | 922 | 922 | 0 | 1.36e-20 | 5.69e-14 | -6.12e-24 | 1.32e-23 | published-vector | hMid 0.00005..99.96 |
| PROP-GAS-P676-A1-SLANT | T | K | 922 | 922 | 922 | 0 | 0 | 0 | 0 | 0 | published-vector | hMid 0.00005..99.96 |
| PROP-GAS-P676-A2-INST | Agas | dB | 10 | 10 | 10 | 0 | 4.44e-16 | 7.42e-16 | 4.44e-17 | 4.44e-16 | published-vector | Ps 1007..1011; Ts 294.4..304.1; f 38.5..39.5; rhoWs 12.93..15.94; el 45..45 |
| PROP-GAS-P676-A2-INST | AOzenith | dB | 10 | 10 | 10 | 0 | 2.50e-16 | 1.24e-15 | 6.11e-17 | 2.50e-16 | published-vector | Ps 1007..1011; Ts 294.4..304.1; f 38.5..39.5; rhoWs 12.93..15.94; el 45..45 |
| PROP-GAS-P676-A2-INST | AWzenith | dB | 10 | 10 | 10 | 0 | 1.67e-16 | 7.19e-16 | -2.78e-17 | 1.67e-16 | published-vector | Ps 1007..1011; Ts 294.4..304.1; f 38.5..39.5; rhoWs 12.93..15.94; el 45..45 |
| PROP-GAS-P676-A2-INST | es | hPa | 10 | 10 | 10 | 0 | 3.55e-15 | 1.84e-16 | 3.55e-16 | 3.55e-15 | published-vector | Ps 1007..1011; Ts 294.4..304.1; f 38.5..39.5; rhoWs 12.93..15.94; el 45..45 |
| PROP-GAS-P676-A2-INST | gammaO | dB/km | 10 | 10 | 10 | 0 | 4.86e-17 | 1.32e-15 | 6.25e-18 | 4.86e-17 | published-vector | Ps 1007..1011; Ts 294.4..304.1; f 38.5..39.5; rhoWs 12.93..15.94; el 45..45 |
| PROP-GAS-P676-A2-INST | gammaW | dB/km | 10 | 10 | 10 | 0 | 8.33e-17 | 6.64e-16 | -1.39e-17 | 8.33e-17 | published-vector | Ps 1007..1011; Ts 294.4..304.1; f 38.5..39.5; rhoWs 12.93..15.94; el 45..45 |
| PROP-GAS-P676-A2-INST | hO | km | 10 | 10 | 10 | 0 | 0 | 0 | 0 | 0 | published-vector | Ps 1007..1011; Ts 294.4..304.1; f 38.5..39.5; rhoWs 12.93..15.94; el 45..45 |
| PROP-GAS-P676-A2-INST | hW | km | 10 | 10 | 10 | 0 | 2.22e-16 | 1.20e-16 | 2.22e-17 | 2.22e-16 | published-vector | Ps 1007..1011; Ts 294.4..304.1; f 38.5..39.5; rhoWs 12.93..15.94; el 45..45 |
| PROP-GAS-P676-A2-INST | ps | hPa | 10 | 10 | 10 | 0 | 0 | 0 | 0 | 0 | published-vector | Ps 1007..1011; Ts 294.4..304.1; f 38.5..39.5; rhoWs 12.93..15.94; el 45..45 |
| PROP-GAS-P676-SPECIFIC | d | GHz | 5 | 5 | 5 | 0 | 2.22e-16 | 3.75e-16 | -2.22e-16 | 2.22e-16 | published-vector | f 12..130; p_dry 1013..1013; T 288.1..288.1; rho 7.5..7.5 |
| PROP-GAS-P676-SPECIFIC | e | hPa | 5 | 5 | 5 | 0 | 3.55e-15 | 3.56e-16 | 3.55e-15 | 3.55e-15 | published-vector | f 12..130; p_dry 1013..1013; T 288.1..288.1; rho 7.5..7.5 |
| PROP-GAS-P676-SPECIFIC | gamma | dB/km | 350 | 350 | 350 | 0 | 5.15e-14 | 4.68e-15 | 1.50e-16 | 2.84e-14 | published-vector | f 1..350 |
| PROP-GAS-P676-SPECIFIC | gammaO | dB/km | 355 | 355 | 355 | 0 | 4.97e-14 | 1.25e-14 | 8.78e-17 | 8.88e-16 | published-vector | f 1..350; p_dry 1013..1013; T 288.1..288.1; rho 7.5..7.5 |
| PROP-GAS-P676-SPECIFIC | gammaW | dB/km | 355 | 355 | 355 | 0 | 5.15e-14 | 4.81e-15 | -7.19e-16 | 2.13e-14 | published-vector | f 1..350; p_dry 1013..1013; T 288.1..288.1; rho 7.5..7.5 |
| PROP-GAS-P676-SPECIFIC | NppOxygen | 1 | 5 | 5 | 5 | 0 | 4.88e-15 | 3.65e-15 | 9.78e-16 | 4.88e-15 | published-vector | f 12..130; p_dry 1013..1013; T 288.1..288.1; rho 7.5..7.5 |
| PROP-GAS-P676-SPECIFIC | NppWater | 1 | 5 | 5 | 5 | 0 | 4.86e-17 | 1.84e-15 | -2.60e-18 | 4.86e-17 | published-vector | f 12..130; p_dry 1013..1013; T 288.1..288.1; rho 7.5..7.5 |
| PROP-RAIN-P618 | A001 | dB | 64 | 64 | 64 | 0 | 8.53e-14 | 3.90e-15 | 9.55e-15 | 8.53e-14 | published-vector | lat 3.133..51.5; hs 0..2.54; f 14.25..29; el 20.14..85.8; tau 0..90; p 0.001..1; hR 2.453..5.258; R001 26.48..99.15 |
| PROP-RAIN-P618 | Ap | dB | 64 | 64 | 64 | 0 | 1.14e-13 | 6.26e-15 | 5.15e-15 | 8.53e-14 | published-vector | lat 3.133..51.5; hs 0..2.54; f 14.25..29; el 20.14..85.8; tau 0..90; p 0.001..1; hR 2.453..5.258; R001 26.48..99.15 |
| PROP-RAIN-P618 | beta | 1 | 64 | 64 | 64 | 0 | 1.17e-15 | 4.58e-15 | -9.51e-17 | 1.17e-15 | published-vector | lat 3.133..51.5; hs 0..2.54; f 14.25..29; el 20.14..85.8; tau 0..90; p 0.001..1; hR 2.453..5.258; R001 26.48..99.15 |
| PROP-RAIN-P618 | gammaR | dB/km | 64 | 64 | 64 | 0 | 4.97e-14 | 3.05e-15 | 8.74e-16 | 4.97e-14 | published-vector | lat 3.133..51.5; hs 0..2.54; f 14.25..29; el 20.14..85.8; tau 0..90; p 0.001..1; hR 2.453..5.258; R001 26.48..99.15 |
| PROP-RAIN-P618 | LE | km | 64 | 64 | 64 | 0 | 8.88e-15 | 1.89e-15 | 1.25e-15 | 8.88e-15 | published-vector | lat 3.133..51.5; hs 0..2.54; f 14.25..29; el 20.14..85.8; tau 0..90; p 0.001..1; hR 2.453..5.258; R001 26.48..99.15 |
| PROP-RAIN-P618 | LG | km | 64 | 64 | 64 | 0 | 3.38e-14 | 1.20e-14 | -4.29e-15 | 3.38e-14 | published-vector | lat 3.133..51.5; hs 0..2.54; f 14.25..29; el 20.14..85.8; tau 0..90; p 0.001..1; hR 2.453..5.258; R001 26.48..99.15 |
| PROP-RAIN-P618 | Ls | km | 64 | 64 | 64 | 0 | 4.09e-14 | 3.72e-15 | -4.66e-15 | 4.09e-14 | published-vector | lat 3.133..51.5; hs 0..2.54; f 14.25..29; el 20.14..85.8; tau 0..90; p 0.001..1; hR 2.453..5.258; R001 26.48..99.15 |
| PROP-RAIN-P618 | nu001 | 1 | 64 | 64 | 64 | 0 | 4.66e-15 | 4.46e-15 | 4.09e-16 | 4.66e-15 | published-vector | lat 3.133..51.5; hs 0..2.54; f 14.25..29; el 20.14..85.8; tau 0..90; p 0.001..1; hR 2.453..5.258; R001 26.48..99.15 |
| PROP-RAIN-P618 | r001 | 1 | 64 | 64 | 64 | 0 | 7.77e-16 | 9.16e-16 | -3.82e-17 | 7.77e-16 | published-vector | lat 3.133..51.5; hs 0..2.54; f 14.25..29; el 20.14..85.8; tau 0..90; p 0.001..1; hR 2.453..5.258; R001 26.48..99.15 |
| PROP-RAIN-P838 | alpha | 1 | 64 | 16 | 64 | 0 | 4.66e-15 | 4.13e-15 | 1.73e-16 | 4.66e-15 | published-vector | el 20.14..85.8; f 14.25..29; R 26.48..99.14; tau 0..90 |
| PROP-RAIN-P838 | alphaH | 1 | 64 | 16 | 64 | 0 | 1.33e-15 | 1.17e-15 | -6.66e-16 | 1.33e-15 | published-vector | el 20.14..85.8; f 14.25..29; R 26.48..99.14; tau 0..90 |
| PROP-RAIN-P838 | alphaV | 1 | 64 | 16 | 64 | 0 | 6.66e-16 | 6.29e-16 | -3.33e-16 | 6.66e-16 | published-vector | el 20.14..85.8; f 14.25..29; R 26.48..99.14; tau 0..90 |
| PROP-RAIN-P838 | gammaR | dB/km | 64 | 16 | 64 | 0 | 6.39e-14 | 3.92e-15 | 4.51e-15 | 6.39e-14 | published-vector | el 20.14..85.8; f 14.25..29; R 26.48..99.14; tau 0..90 |
| PROP-RAIN-P838 | k | 1 | 64 | 16 | 64 | 0 | 5.83e-16 | 2.65e-15 | -2.60e-17 | 5.83e-16 | published-vector | el 20.14..85.8; f 14.25..29; R 26.48..99.14; tau 0..90 |
| PROP-RAIN-P838 | kH | 1 | 64 | 16 | 64 | 0 | 1.11e-16 | 5.31e-16 | -4.51e-17 | 1.11e-16 | published-vector | el 20.14..85.8; f 14.25..29; R 26.48..99.14; tau 0..90 |
| PROP-RAIN-P838 | kV | 1 | 64 | 16 | 64 | 0 | 2.78e-16 | 1.31e-15 | 1.28e-16 | 2.78e-16 | published-vector | el 20.14..85.8; f 14.25..29; R 26.48..99.14; tau 0..90 |
| PROP-SCINT-P618 | As | dB | 48 | 48 | 48 | 0 | 4.66e-15 | 4.21e-15 | 2.01e-16 | 1.67e-15 | published-vector | f 14.25..20; el 20.14..85.8; D 1..1; eta 0.65..0.65; p 0.01..1; Nwet 50.39..128.1 |
| PROP-SCINT-P618 | gx | 1 | 48 | 48 | 48 | 0 | 5.55e-16 | 5.77e-16 | -1.53e-16 | 5.55e-16 | published-vector | f 14.25..20; el 20.14..85.8; D 1..1; eta 0.65..0.65; p 0.01..1; Nwet 50.39..128.1 |
| PROP-SCINT-P618 | L | m | 48 | 48 | 48 | 0 | 6.82e-12 | 4.54e-15 | 1.28e-12 | 6.82e-12 | published-vector | f 14.25..20; el 20.14..85.8; D 1..1; eta 0.65..0.65; p 0.01..1; Nwet 50.39..128.1 |
| PROP-SCINT-P618 | sigma | dB | 48 | 48 | 48 | 0 | 3.61e-16 | 3.37e-15 | 1.91e-17 | 3.61e-16 | published-vector | f 14.25..20; el 20.14..85.8; D 1..1; eta 0.65..0.65; p 0.01..1; Nwet 50.39..128.1 |
| PROP-SCINT-P618 | sigmaRef | dB | 48 | 48 | 48 | 0 | 3.99e-17 | 3.44e-15 | 8.67e-19 | 3.99e-17 | published-vector | f 14.25..20; el 20.14..85.8; D 1..1; eta 0.65..0.65; p 0.01..1; Nwet 50.39..128.1 |
| PROP-SCINT-P618 | x | 1 | 48 | 48 | 48 | 0 | 4.86e-17 | 4.31e-15 | 3.06e-18 | 4.86e-17 | published-vector | f 14.25..20; el 20.14..85.8; D 1..1; eta 0.65..0.65; p 0.01..1; Nwet 50.39..128.1 |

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
- itu-r-sg3-valex-8.3.0 CG-3M3J-13-ValEx-Rev8.3.0
