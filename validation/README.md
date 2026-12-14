# validation/

Independent reference data and the scripts that make it. Python is a dev-only tool here: it is not part of
the TypeScript runtime, it is not imported by `src/`, and it does not ship. `package.json` `"files"` lists only
`dist`, `LICENSE`, `NOTICE` and `README.md`, and `pnpm verify:pack` (part of `pnpm run ci`) checks the tarball.

| Path | Content |
| --- | --- |
| `reference/` | Scripts that write JSON read by the tests (SciPy, NumPy, mpmath). See `reference/README.md`. |
| `benchmarks/` | Older closed-form scripts (mpmath) that print values pasted into tests. They commit no fixture. |
| `fixtures/` | Extracted ITU-R validation workbook data, written by `scripts/extract_valex.py`. |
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

Not established: whether the values pasted into tests from the `benchmarks/` scripts still match what the scripts
print. A heuristic search (first 8 digits of each printed value against `test/*.ts`) did not find 32 of 99 values
(amplifier-rapp-large-s 1 of 6, antenna-misc 15 of 21, dvbs2-framing 2 of 15, p618-scintillation 14 of 30,
amplifier 0 of 19, fundamentals 0 of 8). Tests round differently, so this is inconclusive; converting these
scripts to committed fixtures would settle it.
