# Noise environment notes (matrix batch C)

Derivations and decisions for `src/link/radio-noise.ts`. Reference values: `validation/reference/radio-noise-p372.py`.

## Solar flux to antenna temperature

Published starting points (MIT OCW 6.661, Staelin, Lecture 9; ITU Handbook on Satellite Communications (FSS), 3rd ed.,
section 2.1.4.3 eq. 22):

- Rayleigh-Jeans radiation intensity of a thermal source, both polarisations: I = 2 k Tb / lambda^2 (W m^-2 Hz^-1 sr^-1).
- Flux density of a source: S = integral of I over its solid angle, so S = 2 k Tb Omega / lambda^2 for a uniform source.
- Antenna temperature: Ta = (1 / 4 pi) integral g(Omega) T(Omega) dOmega (Handbook eq. 22); for a small source of
  uniform brightness Tb in the main beam, Ta = G Tb Omega / (4 pi) (Staelin, T_AS = G0 Tb_S Omega_S / 4 pi).

Derivation of Ta from S. A single-polarisation antenna of effective area Ae receives half of an unpolarised flux, so the
power per hertz is P = (1/2) S Ae, and P = k Ta. Hence Ta = S Ae / (2 k). With Ae = G lambda^2 / (4 pi) (reciprocity),
Ta = S G lambda^2 / (8 pi k).

Independent check. Substituting S = 2 k Tb Omega / lambda^2 gives Ta = Tb Omega G / (4 pi), the published small-source
limit of eq. 22. `radio-noise-p372.py` evaluates both paths in mpmath (541.27134242738485638 K for a 1e4 K, 0.5333 degree
disc seen at 10 GHz by a 40 dBi antenna) and they agree to all printed digits.

Limits: the source must be small against the beam (G constant over it); Rayleigh-Jeans (h f << k Tb); source
brightness, solid angle and the gain toward the source are caller inputs.

## Decisions

- Cosmic background temperature (2.7 K printed in P.372 eq. 14, 2.73 K in P.372-18 eq. 10, 2.725 K in the
  FUND-CONST-01 audit row) is a parameter of `galacticBrightnessTemperatureK`, not a constant of this module.
- `meanRadiatingTemperatureK` is the P.618-14 eq. 70 form. P.372-18 section 3.1.1 uses a different, frequency-dependent
  method that needs the data file Tmr_approx.txt, which is not in the library.
- Quiet-rural man-made noise (curve D) uses the same 0.3 to 250 MHz bound as curves A to C because the narrower range is
  only drawn on Fig. 39.
