# validation/

Independent reference data and the scripts that make it. Python is a dev-only tool here: it is not part of
the TypeScript runtime, it is not imported by `src/`, and it does not ship. `package.json` `"files"` lists only
`dist`, `LICENSE`, `NOTICE` and `README.md`, and `pnpm verify:pack` (part of `pnpm run ci`) checks the tarball.

| Path | Content |
| --- | --- |
| `reference/` | Scripts that write JSON read by the tests (SciPy, NumPy, mpmath). See `reference/README.md`. |
| `benchmarks/` | Older closed-form scripts (mpmath) that print values pasted into tests. They commit no fixture. |
| `fixtures/` | Synthetic and measured fixtures that carry no ITU data. The extracted ITU-R workbook fixtures (written by `scripts/extract_valex.py`) are in the private validation data set, see `docs/validation/PRIVATE-VALIDATION.md`. |
| `lib/` | TypeScript helpers for the tests. |
| `requirements.txt`, `requirements.lock` | Pinned Python environment (below). |

## Python environment

SciPy and mpmath are independent implementations and a capability catalog. They are never the authoritative
source of a formula: a row is Verified only with a located publication (`docs/validation/README.md`).

```
python -m venv .venv                       # Python 3.12 tested
.venv/Scripts/python -m pip install --require-hashes -r validation/requirements.lock   # POSIX: .venv/bin/python
```

`requirements.txt` holds the readable pins (scipy 1.15.1, numpy 2.2.6, mpmath 1.3.0, openpyxl 3.1.5, the last
only for `scripts/extract_valex.py`). `requirements.lock` is the same set with sha256 hashes
(`pip-compile --generate-hashes --allow-unsafe --strip-extras --output-file=requirements.lock requirements.txt`,
pip-tools 7.7.0). SciPy 1.15.1 matches <https://docs.scipy.org/doc/scipy-1.15.1/reference/signal.html>, the
reference for `docs/validation/SCIPY-COVERAGE.md`.

## Regenerate fixtures

Run from the repository root, with `-I` so no module is imported from the working directory:

```
python -I validation/reference/filters.py    # -> validation/reference/filters-reference.json
python -I validation/reference/modem.py      # -> validation/reference/modem-reference.json
```

Fixtures are deterministic: no random numbers (an experiment that needs noise uses a fixed integer seed and
`numpy.random.default_rng(seed)`), keys sorted, floats written with Python's shortest round-trip `repr`, LF
line endings. Regenerating with the locked environment must leave `git diff` empty; the `scipy`/`numpy` version
strings inside a fixture change only when the pins change. Regenerate and commit a fixture only when its script
changes, and cite the script by name in the test.

Reproduction record (2026-12-14, Python 3.12.4, Windows): both reference scripts reproduce their fixtures
byte-for-byte in the hashed-lock environment on a second run; `filters-reference.json` differs from the version
committed before this change only in its `scipy` and `numpy` version fields (1.13.1/1.26.4 to 1.15.1/2.2.6), every
number identical. The `benchmarks/` scripts run and print identical output on repeat.

Benchmark values checked against the tests (2026-12-14). Each `benchmarks/` script was run (Python 3.12.4, pinned
environment) and every printed number with 5 or more significant digits (97 values; an earlier looser parse counted 99) was searched for in `test/` by value: a test literal of 6 or more significant digits matches when
the printed value rounds to it. 66 of 97 match. The 31 that do not match were then read against the tests by hand:

- Asserted by other means (8): G1 at D/lambda = 10 and 1000 (exact 17 and 47, the G1 test in `antenna.test.ts`);
  Rapp P1dB gap at s = 5000 (true value 8.7e-504 underflows; the test asserts the limit 0, `amplifier.test.ts`, the s = 5000 test);
  the p618 inputs echoed by the script (D = 0.6 m; x = 6.99, 7.001, 7.01 from the boundary diameters, x = 9.76 checked as
  greater than 9.7).
- Not asserted anywhere (23 values in 16 cases). These are the Phase 2 gaps for this directory:
  1. `amplifier-rapp-large-s.py`: Rapp P1dB gap at s = 20000 (2.17e-2004, underflows; the s = 5000 limit test covers the
     same behaviour, but this case is not run).
  2. `antenna-misc.py`: first-sidelobe gain G1 at D/lambda = 100 (32 dBi); circular-polarization efficiency, loss and
     opposite-hand values at axial ratio 0 dB, 1 dB (r = 1.122018454302: matched 0.996704516423494, loss 0.014335737914741 dB,
     opposite 0.003295483576506) and 6 dB (r = 1.995262314969: matched 0.900568880137128, loss 0.454830644997062 dB, opposite
     0.099431119862872). Only the 3 dB row is asserted (`antenna.test.ts`, the AR 3 dB test).
  3. `dvbs2-framing.py`: Eb/N0 for 8PSK 2/3 (3.651953314866 dB) and 16APSK 3/4 (5.487222694951 dB), computed from the
     printed spectral efficiency. The test for the same modes uses the nominal bits per symbol times code rate
     (6.62 - 3.0103 dB); the two definitions differ and the script's one is not tested.
  4. `p618-scintillation.py`: the radicand of the step-6 square root at 30, 50 and 55 GHz and at the boundary cases
     (8.869583e-01, 9.484562e-01, 9.640794e-01, -1.765524e-03, -1.079049e-02, 5.418132e-05, 1.239127e-06,
     -4.199541e-05, 6.047502e-06). Three of them are quoted in test comments but no test asserts a radicand.

The tests whose values did match were not individually re-derived; a match proves the number was pasted, not that the
script still prints it today for the same inputs (the second point is shown by the identical re-run above). Converting
the scripts to committed fixtures, with a test per printed value, would close both gaps. No expectation was loosened and
no source file changed.
