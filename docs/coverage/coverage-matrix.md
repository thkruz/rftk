# rftk reference coverage matrix

> Superseded for function-level validation status by `docs/validation/matrix.json` (see `docs/validation/README.md`). This file only records which reference sources cover which model area; it does not state what rftk has validated.

Generated from `hq/references/rf/source-manifest.json` (147 records) plus two validation sources not yet in the manifest. Per-record dispositions: `dispositions.json` (149 entries). Excluded records were classified from metadata only; no excluded or review-only source file was opened.

## Model area by source

| Area | Numerical validation | Independent derivation | Hardware performance | Qualitative / standards | Test methodology |
|---|---|---|---|---|---|
| FUND (dB, units, VSWR, FSPL, Doppler) | none | hq-standing-wave-ratio, kuphaldt-dc/ac/ref, steer-2 (human), nawcwd-tp8347 (human), neets-10/-02 | none | neets glossaries, neets-20, fcc-part97 (constants), openstax-physics | ncvec pools (sanity only) |
| ANT (gain, beamwidth, pattern, pointing, polarization, antenna noise temp) | none | steer-1 (human), mit-ocw-6.013/6.630/res.ll-001 (human) | nasa-soa-2026 (typical gains) | neets-10/-11/-18 | none |
| NOISE/LINK (kTB, NF, Friis, G/T, EIRP, C/N0, Eb/N0, margin) | none (only P.618 lesson prose) | steer-1/-5, mit-ocw-16.851, nawcwd-tp8347 (human) | nasa-soa-2026 | itu-r-p618-14-lesson, satcom primers (excluded) | none |
| COMP (amplifier, compression, filter, mixer, coupler) | none | steer-3/-4/-5, adi-mt080, mit-ocw-6.776 (human) | mini-circuits (human selects), nasa-soa-2026 | neets-08/-09/-11, kuphaldt-semi | rs (EVM/ACPR/compression notes, excluded) |
| MOD/INSTR (modulation, BER, spectrum analyzer) | none | none | none | neets-12/-17, ncvec pools | keysight-an150 (human), neets-16/-21, rs |
| PROP (rain P.838/P.618, gas P.676, clouds P.840, sky noise) | itu-rpy, itupm-jl-valex-8.3.0 | none | none | itu-r-p618-14 (excluded, human only), nps-ec3630-* (human) | ValEx workbook |

Shared lineage: `itu-rpy` (MIT, commit f739993c) and `itupm-jl` (MIT, commit cc49deb0) both take their vectors from the ITU SG3 validation examples workbook CG-3M3J-13-ValEx-Rev8.3.0.xlsx (sha256 5d2f4b6789de111de50b2be0cc91d9518c873d0e97299e4328abce55088af768). Agreement between them counts as one source, not two. The workbook is also the only numeric oracle for the standards. Neither is in the manifest yet.

Counts: unrelated 53, qualitative-explanation 53, human-only-review 46, independent-derivation 23, test-methodology 10, standards-implementation 7, hardware-performance 2, numerical-validation 2, missing-or-insufficient 0 per record (gaps below). 30 records carry a human review task.

## Gaps (missing authoritative references, by priority)

1. **ITU-R P.676 edition PDFs (gas attenuation)** for human conformance review of the line-by-line and approximate methods; only P.618-14 is in the catalog. Candidate: https://www.itu.int/rec/R-REC-P.676/en
2. **ITU-R P.838 (rain specific attenuation coefficients) and P.839, P.837 (rain rate/height)**, needed to review the P.618 chain. Candidates: https://www.itu.int/rec/R-REC-P.838/en , https://www.itu.int/rec/R-REC-P.839/en , https://www.itu.int/rec/R-REC-P.837/en
3. **ITU-R P.840 (cloud and fog attenuation)** and P.1511/P.453/P.836 digital map and refractivity products. Candidates: https://www.itu.int/rec/R-REC-P.840/en , https://www.itu.int/rec/R-REC-P.453/en
4. **ITU-R P.372 (radio noise, sky/galactic/man-made)** for antenna and sky noise temperature. Candidate: https://www.itu.int/rec/R-REC-P.372/en
5. **Manufacturer antenna patterns and datasheets** (dish gain, sidelobe envelopes, feed patterns); also ITU-R S.465 / S.580 / S.1428 reference patterns. Candidate: https://www.itu.int/rec/R-REC-S.465/en ; manufacturer pattern files are vendor specific.
6. **Modem BER curves and coding gain** (DVB-S2/S2X ETSI EN 302 307, CCSDS 131.0-B). Candidates: https://www.etsi.org/deliver/etsi_en/302300_302399/30230701/ , https://public.ccsds.org/Pubs/131x0b5.pdf
7. **Rigorous noise and link references**: IEEE noise-figure definitions (IRE 57 IRE 7.S2), Friis/system-temperature texts with worked numbers; steer-1/-5 exist but are excluded, so independent derivation depends on human reading.
8. **Component datasheet vectors** (P1dB, IP3, NF, coupler directivity) with published numbers, e.g. Mini-Circuits per-part datasheets (https://www.minicircuits.com); current record is a collection, excluded.
9. **Spectrum analyzer behavior**: RBW noise bandwidth and detector definitions with numeric examples; only excluded AN 150 covers it. Candidate: https://www.keysight.com (AN 150 Spectrum Analysis Basics).
10. **Adopt approved-use ITU text** (licensing): ITU Recommendations are excluded from AI; a human review process must be defined rather than a source.
