# rftk validation closeout: rows that are not Verified

Prepared 2026-12-14 against matrix `docs/validation/matrix.json` (260 rows after this branch). Every row whose status is
Implemented (9) or Unverified (3) was listed at preparation; rows 1 to 3 were verified afterwards on branch verify/imd-amp and their sections below are kept as the record; Policy and Missing rows are excluded. Nothing here is promoted: each row
below says what is needed to promote it. Sources are the matrix fields (`gaps`, `downgrade`, `limitations`) and the audit
result files under the audit scratch directory (`p2hw-result.md`, `refs-result.md`, `p2link-result.md`, `refs2-result.md`).

Rules that apply to every proposal: no tolerance is loosened, no exemption is added, and a row is promoted only with
independent numerical evidence (mpmath or a printed value) named in a test the gate can resolve. "Derivation route" means
the pattern used by `compressionDb`, `effectiveLoFrequencyHz` and the reclassified rows: `sourceClass:
independently-derived`, a derivation anchor in `derivations.md`, a stated assumption, and tests whose expected values come
from a script or hand arithmetic written from the derivation and not from rftk. That route needs no printed equation, but
it is a policy choice, so rows that depend on it are marked "needs Ted: confirm".

## Summary

| # | Row | Module | Status | Blocker | Effort | Needs Ted |
|---|-----|--------|--------|---------|--------|-----------|
| 1 | `twoToneResponse` | `src/amplifier/intermodulation.ts` | Verified 2026-12-14 (#26) | none; derivation `two-tone-envelope`, time-domain FFT reference | done | no |
| 2 | `carrierToIm3Db` | `src/amplifier/intermodulation.ts` | Verified 2026-12-14 (#26) | none | done | no |
| 3 | `amplifierFromDatasheet` | `src/amplifier/models.ts` | Verified 2026-12-14 (#26) | none; the Saleh `psatDbm` defect is resolved (inconsistent value now throws) | done | no |
| 4 | `dishPatternGainDbi` | `src/antenna/dish.ts` | Verified 2026-12-14 (verify/dish-phase3), implementation correctness only | none for the code; model validity against measured antennas is open (see section 4) | done | confirm the derivation route |
| 5 | `dishPointingLossDb` | `src/antenna/dish.ts` | Verified 2026-12-14 (verify/dish-phase3), implementation correctness only | as row 4 | done | with row 4 |
| 6 | `linearPolarizationLossWithXpdDb` | `src/antenna/polarization.ts` | Verified 2026-12-14 (#25) | none | done | no |
| 7 | `carrierToNoisePlusInterference` | `src/link/interference.ts` | Verified 2026-12-14 (#25) | none | done | no |
| 8 | `carrierToNoisePlusInterferenceDb` | `src/link/interference.ts` | Verified 2026-12-14 (#25) | none | done | no |
| 9 | `combineCarrierToNoiseDb` | `src/link/noise.ts` | Verified 2026-12-14 (#25) | none | done | no |
| 10 | `ebN0Db` | `src/link/noise.ts` | Verified 2026-12-14 (#25) | none | done | no |
| 11 | `linkCarrierToNoiseDensityDbHz` | `src/link/transponder.ts` | Verified 2026-12-14 (#25) | none | done | no |
| 12 | `transparentTransponderCn0DbHz` | `src/link/transponder.ts` | Verified 2026-12-14 (#25) | none | done | no |

Rows 1 to 3 (#26) and 6 to 12 (#25) are Verified (10 of 12); rows 4 and 5 were Verified in Phase 3 on branch verify/dish-phase3 for implementation correctness only (all 12 are now Verified). None of the 12 has an open defect (`defects` is empty for all). All 12 are held back by evidence or by a modelling
decision, not by wrong output. Rows 7 to 12 (the six link rows) share one fix and can be done in one package of about a
day; rows 1 to 6 each need a decision first.

Precedent for the "confirm" rows: decision 3 (2026-12-14) kept the seven reclassified rows Verified (BPSK, QPSK, M-PSK
and the two LO rows) on the derivation route, with the limits documented. The six link rows are the same kind of
statement (a sum of independent noise powers, a definition). If that precedent holds, no further decision is needed and
"confirm" means Ted agrees the precedent covers them.

## Amplifier

### 1. `twoToneResponse` (Implemented)

- Module: `src/amplifier/intermodulation.ts`. Quantity: per-tone output, IM3 level and C/IM3 for two equal tones through
  a memoryless curve, computed with a 512-point Fourier transform over the beat period.
- Blocks Verified: missing source and a modelling question. The method (Fourier coefficients of the output envelope at
  1/2 and 3/2 of the beat frequency) is standard, cited as Cripps, RF Power Amplifiers for Wireless Communications, but
  Cripps is not in the library and was cited without a section or equation (the downgrade reason). No readable publication
  prints two-tone values for the Saleh or Rapp curves. The row also depends on the envelope-only assumption (power =
  amplitude squared, total = 2 a^2, memoryless, no filtered harmonics), which the existing benchmark shares, so the
  benchmark checks the numerics and not the assumption (row `mathematicalDomain`).
- Tried: Phase 2 batch 3 (2026-12-14) searched for a readable source and found none. Rapp 1991 was read and verified the
  curves themselves (`envelopeResponse` and the Saleh and Rapp amplitude rows are Verified), but it covers AM/AM and AM/PM,
  not intermodulation. Independent mpmath values exist in the amplifier benchmark for IBO 3 to 30 dB with AM/PM, and the
  test exercises IBO 3 to 50 dB and a hard limiter for finiteness. `carrierToIm3FromOip3Db` (AN 150 printed example) is a
  different, Verified row.
- Proposed resolution: derivation route. Write `derivations.md#two-tone-envelope`: input `a (cos w1 t + cos w2 t)` has the
  envelope `2a cos(dw t / 2)`; the output at `2 w2 - w1` is the 3/2-harmonic Fourier coefficient of the curve applied to that
  envelope. Add three independent checks: (1) the analytic small-signal limit, where a curve `y = a g - c a^3` gives IM3
  amplitude `3 c a^3 / 4` and a C/IM3 slope of 2 dB per dB (the slope AN 150 prints for TOI), with the Saleh cubic
  coefficient taken from the printed Rapp 1991 eq. (11); (2) the existing mpmath quadrature at high drive; (3) a test that
  the discrete 512-point result converges to the quadrature (convergence study at heavy overdrive, listed in the row gaps).
  Mark the envelope-only assumption as the stated sourceException. If Ted wants a published anchor instead: obtain Cripps
  or Maas, Nonlinear Microwave and RF Circuits, add to the bibliography with the section, and compare a worked example.
- Effort: M (derivation, convergence study, tests).
- Needs Ted: yes. Decide whether a derivation with the envelope-only assumption is acceptable, or whether a printed
  source must be obtained first.

### 2. `carrierToIm3Db` (Implemented)

- Same module. Quantity: C/IM3 of the curve for two equal tones, a field of `twoToneResponse`.
- Blocks Verified: identical to row 1; it is tested as the identity with `twoToneResponse().carrierToIm3Db`.
- Tried: as row 1.
- Proposed resolution: promote with row 1 on the same derivation and analytic small-signal check; no separate work beyond
  one test that names the slope-2 limit through this function.
- Effort: S after row 1. Needs Ted: with row 1.

### 3. `amplifierFromDatasheet` (Implemented)

- Module: `src/amplifier/models.ts`. Quantity: amplifier model built from gain, P1dB and (for Rapp) Psat.
- Blocks Verified: a modelling question. This is an rftk construction, not a standard: for a Saleh model the P1dB alone fixes
  Psat 4.115 dB above P1dB, which real TWTA datasheets do not print (row limitations), and Rapp requires Psat from the
  caller. No source says how a datasheet maps to a model.
- Tried: its dependencies are Verified (`p1dbBelowPsatDb`, `rappSmoothnessForGap`, `envelopeResponse`). The existing tests
  pin the exact gap 4.115 dB (a consuming simulator had rounded it to 4.12). The gap "compare against a real SSPA or
  TWTA datasheet curve" was not done: no datasheet with printed curve points was supplied.
- Proposed resolution: two options, Ted picks one. (a) Policy row: relabel it as the documented rule "datasheet to model"
  with the Saleh 4.115 dB consequence stated, because the choice is a convention and nothing external can verify it. (b)
  Keep it as a numerical row on the derivation route: add a test that the model it returns reproduces the three input
  points (small-signal gain, 1 dB compression at the stated P1dB, Psat) to 1e-9 dB using mpmath written from Rapp eq. (11)
  and (14), plus the sourceException "construction". Option (b) verifies that the construction does what it says, not that
  it matches any real amplifier, and the row limitations must keep that. Recommended: (b), then the decision about
  naming is only a label.
- Effort: S. Needs Ted: yes (a or b).

## Antenna

### 4. `dishPatternGainDbi` (Verified for implementation correctness, 2026-12-14)

Two questions are separate. **Implementation correctness**: the code computes the composite it documents. **Experimental model
validity**: that composite matches real antennas. Only the first is claimed.

- Module: `src/antenna/dish.ts`. Composite: `G = P` at zero angle, else `min(P, max(ML, min(G1, E)))`, `ML = P - 12 (t/T3)^2` (S.672-4
  eq. 1), `G1 = 2 + 15 log10(D/lambda)` (F.699-6), `E` the S.580-6 envelope for `D/lambda >= 50` and the S.465-6 envelope below
  (S.580-6 Note 3). Full definition, branch list and findings: `derivations.md#dish-composite`.
- Implementation evidence (`test/p3dish-composite.test.ts`, reference `validation/reference/dish-composite-p3.py`, mpmath 50 digits,
  written from the ITU text and not from the code): 3315 cases over nine dishes, every branch (17 regimes), every boundary (1, 20,
  26.3, 47.863, 48 deg; D/lambda = 50 tie and one ulp either side), 160+ crossings found by bisection and checked on both sides,
  limits at 1e-300 and 1e12 deg, argument validation. Agreement within 1e-11 dB except two clamp slivers.
- Defects: none against the documented composite (no `it.fails`). Findings recorded: the S.580 +0.0257 dB step at 20 deg (in the
  standard), a 3 dB step when the default envelope switches at D/lambda = 50, envelope clamps that differ from the literal ITU text by
  at most 0.0012 dB (26.3 to 26.3027 deg) and 0.0311 dB (47.863 to 48 deg), and no validation of diameter, frequency or envelope name
  at zero angle.
- Model-validity evidence (`test/p3dish-validity.test.ts`, `validation/reference/dish-validity-p3.py`; published theory only, no measured
  data): the main lobe equals the S.672-4 eq. (1) form (PDF read), agrees with the uniform-aperture Bessel J1 pattern within 0.1 dB to
  0.58, 0.5 dB to 0.72 and 1 dB to 0.80 half-power beamwidths and is 4.2 dB high at 1.0, with no null; it is 0.34 percent below the Gaussian
  beam. The floor is smooth with no side-lobe nulls and sits 1.4 to 5.4 dB below ideal uniform-aperture side-lobe peaks.
- Still open (decisions for Ted): (a) compare with a measured or manufacturer pattern before claiming the composite represents a
  real dish; (b) whether to reword the docstring that calls the ITU envelopes a "regulatory MAXIMUM": S.580-6 gives the level not exceeded
  by 90 percent of side-lobe peaks and S.465-6 a small percentage, so it is not a strict maximum (not changed here); (c) whether
  the rule "Verified = implementation correctness" with the model-validity gap stated in `limitations` is acceptable for composite rows;
  the row `source.sourceClass` is `independently-derived`, which Ted should confirm. F.699 could not be downloaded this time (404 at
  the ITU URLs tried), so G1 rests on the earlier read recorded in the bibliography.

### 5. `dishPointingLossDb` (Verified for implementation correctness, 2026-12-14)

- Same module. Quantity: peak gain minus composite gain at the pointing error. Evidence: the same 3315 mpmath cases (peak minus
  gain), limits, non-negativity and monotonic growth inside the main lobe.
- Model validity (theory only): inside the main lobe the loss is `12 (t/T3)^2`, the S.672-4 form and the Gaussian-beam value to
  0.34 percent; within 7 percent of the uniform circular aperture up to 0.5 beamwidths and 4.2 dB low at 1.0. It scales with the chosen
  beamwidth (a 10 percent error is a 20 percent loss error), and with the sourced k = 70 it is 25 to 28 percent below the uniform
  aperture's. No published worked pointing-loss example or measured dataset was found; beyond the main lobe it inherits the composite floor.
- Defects: none.

### 6. `linearPolarizationLossWithXpdDb` (Unverified)

- Module: `src/antenna/polarization.ts`. Quantity: linear mismatch loss with finite cross-polar isolation, as an
  incoherent power sum `cos^2(psi) + L sin^2(psi)`, `L = 10^(-XPD/10)`.
- Blocks Verified: missing source and a modelling question. No readable source prints the incoherent form (Stutzman,
  Polarization in Electromagnetic Systems, is catalogued as not read). The coherent worst case differs by up to several dB
  near the null, so the incoherent value is an approximation unless it is defined as something specific.
- Tried: Phase 2 batch 3 left it Unverified. The tests check 90 deg gives XPD and 45 deg gives (1 + L)/2, both by hand.
  The related Jones-vector rows (`linearPolarizationLossDb` and others, `derivations.md#polarization-jones`) are Verified.
- Proposed resolution: derivation route with a sharper statement. The coherent co-polar plus cross-polar field coupling is
  `|cos(psi) + sqrt(L) sin(psi) e^(j phi)|^2` for a relative phase `phi`; its mean over a uniform `phi` is exactly
  `cos^2(psi) + L sin^2(psi)` (the cross term averages to zero). So the function is the phase-averaged coherent loss, which is
  a derivable statement and not an unsourced approximation. Add the derivation to `derivations.md#polarization-jones`,
  independent evidence by numerical phase integration (mpmath `quad`) at several (psi, XPD) pairs, relabel the quantity
  "phase-averaged mismatch", and optionally add the coherent best and worst case as new rows (also derivable: the
  extremes are `(cos(psi) +/- sqrt(L) sin(psi))^2`). The docstring and the Stutzman citation then become context only.
- Effort: S for the relabel and the integration tests; M if the coherent best and worst case functions are added.
- Needs Ted: yes (accept "phase-averaged" as the definition; decide whether to add the coherent bounds).

## Link

All six link rows are held back by the same fact: no readable source prints the equation in the form rftk uses.
Audit result `p2link-result.md` (2026-12-14): S.733-1 and S.738 name C/N0, C/N and G/T but print ratios (S.738 eqs. (2) and
(3) give a ratio of C/N0 values), not the reciprocal sum or the dB equations; the ITU WRS-16/18 working documents and the
DSN 810-005 module 101 were located but not opened; no textbook (Maral and Bousquet, Pratt) is in the library, and
`maral-bousquet-satellite-communications` is catalogued as not read.

The common resolution (rows 7 to 12), one package, effort S in total: use the derivation route for the reciprocal sum and
the dB definitions, as was done for `effectiveLoFrequencyHz`. The derivations are elementary and need no model choice:

- independent noise and interference powers add: `N_total = N + sum I`, so `C/(N + I) = 1 / (1/(C/N) + 1/(C/I))` and in
  dB `-10 log10(sum 10^(-x/10))` (rows 7, 8, 9);
- `Eb = C / Rb`, so `Eb/N0 = (C/N0) / Rb` and in dB `C/N0 - 10 log10(Rb)` (row 10);
- `C/N0 = Pr / (k T)` with `Pr = EIRP - L + Gr` (TP 8347 eq. [10], already read) and `G/T = Gr - 10 log10(T)` gives
  `EIRP - L + G/T - 10 log10(k)` (row 11);
- the transponder case adds the uplink, intermodulation and downlink noise densities in series (row 12).

Evidence for each: an mpmath script `validation/benchmarks/link-series.py` computing the quantity from powers (build `C`,
`N`, `I` as linear numbers, sum, take the ratio) so the test compares the rftk dB formula with a sum done in linear power,
which is independent of the dB reciprocal-sum code. A published worked example, if one is found, is an extra, not a
requirement. Opening the DSN 810-005 module 101 (JPL, public) and the WRS-16/18 documents is optional and may supply a
printed link-budget table (candidate sources, not read). The audit left a question open (Q4 in `p2link-result.md`):
whether definition rows may stay Verified on a sourceException; decision 3 answers it for the modem and LO rows.

### 7. `carrierToNoisePlusInterference` (Implemented)

- Module `src/link/interference.ts`. Quantity: C/(N + sum I), linear.
- Blocks Verified: missing source (no readable print of `1/(1/(C/N) + 1/(C/I))`). Tried: Phase 2 batch 2 search of the
  library and fetched ITU texts. Resolution: the common derivation route above, with a linear-power mpmath test for one,
  two and three interferers. Effort S. Needs Ted: confirm.

### 8. `carrierToNoisePlusInterferenceDb` (Implemented)

- Same module; the dB form of row 7. Same blocker, tried and resolution; promote with row 7. Effort S. Needs Ted: with row 7.

### 9. `combineCarrierToNoiseDb` (Implemented)

- Module `src/link/noise.ts`. Quantity: series combination `-10 log10(sum 10^(-x/10))` of C/N, C/I, C/N0 values.
- Blocks Verified: missing source; the downgrade reason is that it is a textbook relation (Friis, IRE noise-figure
  definition, Pozar) with no section or equation located. Tried: S.738 eq. (3) gives a ratio of C/N0 values, not the sum.
  Resolution: the common derivation route. Effort S. Needs Ted: confirm. State the domain: all terms must refer to the same
  carrier and the same noise bandwidth (or all be C/N0), which the row limitations should say.

### 10. `ebN0Db` (Implemented)

- Module `src/link/noise.ts`. Quantity: `Eb/N0 = C/N0 - 10 log10(Rb)`.
- Blocks Verified: missing source; no reference-library or fetched ITU text (S.733, S.738, P.372, P.525) prints it. Tried:
  two regression tests only (no independent values). Resolution: the common derivation route (`Eb = C / Rb`), plus
  an independent value check by hand at two rates (for example C/N0 = 80 dBHz at 1 Mbit/s gives 20 dB), and, for a published
  anchor, the Es/N0 versus Eb/N0 relation in `etsi-en302307-1` (already read for the DVB-S2 rows) if it prints one for a
  stated spectral efficiency (candidate, not checked), or an open CCSDS green book. Effort S. Needs Ted: confirm.

### 11. `linkCarrierToNoiseDensityDbHz` (Implemented)

- Module `src/link/transponder.ts`. Quantity: one-hop `C/N0 = EIRP - L_path - L_other + G/T - 10 log10(k)`.
- Blocks Verified: missing source and published example. Tried: TP 8347 eq. [10] prints the received-power form without
  G/T; the WRS-16/18 documents and DSN module 101 were located but not opened. Resolution: derive from TP 8347 eq. [10]
  plus the Verified `gOverTDbPerK` and `carrierToNoiseDensityDbHz` definitions (derivation route), and add one worked GEO
  budget with pinned inputs computed in mpmath; open the DSN module for a printed budget as an optional second check.
  Effort S. Needs Ted: confirm. The plane agreement between EIRP, G/T and losses stays a caller responsibility (limitation).

### 12. `transparentTransponderCn0DbHz` (Implemented)

- Module `src/link/transponder.ts`. Quantity: end-to-end C/N0 of a bent-pipe link, the reciprocal sum of uplink,
  intermodulation and downlink.
- Blocks Verified: missing source for the total. S.738 eqs. (2) and (3) print ratios of uplink, downlink and total C/N0
  without the reciprocal sum. The uplink noise referred through the transponder gain (`k / (G/T)`) is a separate Missing row
  (inventory XPDR-NOISE-01). Resolution: the common derivation route; the uplink-through-gain term is out of scope for
  promotion and stays on the Missing row; keep the stated assumption that the downlink C/N0 already includes the output
  back-off. Effort S. Needs Ted: confirm.

## What is not on this list

Rows already resolved by the 2026-12-14 decisions: the F.1245-3 degenerate-input findings (the formulas are kept as
published; `f1245Applicability` reports the cases; draft report `docs/validation/upstream/itu-r-f1245-3-discrepancy.md`),
the five modem rows and two LO rows (kept Verified, M-PSK approximation limits documented in the rows and
`modem-notes.md`), and `freeSpacePathLossDb` (now Verified, no open defect). Policy rows (4) and Missing rows (60) are inventoried in `MATRIX.md`, not here.

Sequence suggestion: rows 7 to 12 first (one package, S, only a confirmation from Ted), then rows 6 and 3 (S), then rows 1,
2 (M), then rows 4 and 5 (M, depends on whether S.672-4 can be read).
