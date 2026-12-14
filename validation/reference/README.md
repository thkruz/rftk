# Reference data from independent implementations

Scripts here produce expected values from SciPy (not from rftk) and write them to a JSON file that the tests read.
Run with `python -I validation/reference/<script>.py` (SciPy 1.13.1, NumPy 1.26, mpmath; SciPy 1.12 with NumPy 2
does not import). Regenerate and commit the JSON only when the script changes. The tests cite the script by name.

- `filters.py` -> `filters-reference.json`: Butterworth band-pass |H|^2 (scipy.signal.butter analog zpk) and its
  numerically integrated equivalent noise bandwidth; ideal and finite-depth second-order notch (scipy.signal.freqs). Derivations: `docs/validation/filters-notes.md`.

The older closed-form benchmarks in `validation/benchmarks/` print values that are pasted into the tests.
