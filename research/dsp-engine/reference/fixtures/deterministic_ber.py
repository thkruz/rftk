"""Build or verify deterministic-ber.json: exact bit-error counts from the independent NumPy receiver
(numpy_backend.py) on the exact stored IQ recordings. Independent of the analytical (erfc) expectations in manifest.json.

Usage: python -I deterministic_ber.py --write   regenerate deterministic-ber.json
       python -I deterministic_ber.py           verify the committed file against a fresh run (exit 0 = identical)
"""
import hashlib
import json
import os
import sys

import numpy as np
import scipy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # python -I drops the script directory
import numpy_backend as nb  # noqa: E402
OUT = os.path.join(HERE, "deterministic-ber.json")


def sha(path):
    return hashlib.sha256(open(path, "rb").read()).hexdigest()


def build():
    man = json.load(open(os.path.join(HERE, "manifest.json")))
    entries = {}
    for name, fx in man["fixtures"].items():
        if "ber" not in next(iter(fx["expect"].values()), {}):
            continue
        sym_path = os.path.join(HERE, fx["extra_files"]["symbols"]["file"])
        bits = np.frombuffer(open(sym_path, "rb").read(), np.uint8)
        for fmt, ent in fx["files"].items():
            x = nb.load(HERE, ent)
            r = nb.digital_metrics(x, fx["meta"], bits)
            errs = int(r["bit_errors"])
            entries["%s.%s" % (name, fmt)] = {
                "bit_errors": errs,
                "n_bits": int(len(bits)),
                "ber": errs / len(bits),
                "iq_file": ent["file"],
                "iq_sha256": sha(os.path.join(HERE, ent["file"])),
                "symbols_sha256": sha(sym_path),
            }
    return {
        "schema": "rftk-dsp-deterministic-ber/1",
        "description": "Exact bit_errors of the independent NumPy receiver (numpy_backend.digital_metrics) on the stored IQ files. "
                       "check.py requires bit_errors to match exactly and ber == bit_errors / n_bits.",
        "script": "deterministic_ber.py",
        "script_sha256": sha(os.path.join(HERE, "deterministic_ber.py")),
        "receiver": "numpy_backend.py",
        "receiver_sha256": sha(os.path.join(HERE, "numpy_backend.py")),
        "numpy": np.__version__,
        "scipy": scipy.__version__,
        "command": "python -I deterministic_ber.py --write   (venv D:/code/tmp/rftk-audit/scipy-scratch)",
        "fixtures": entries,
    }


if __name__ == "__main__":
    doc = build()
    if "--write" in sys.argv:
        json.dump(doc, open(OUT, "w"), indent=1)
        open(OUT, "a").write("\n")
        print("wrote", OUT)
        sys.exit(0)
    old = json.load(open(OUT))
    same = old["fixtures"] == doc["fixtures"]
    print("deterministic-ber.json counts %s a fresh run" % ("match" if same else "DIFFER FROM"))
    sys.exit(0 if same else 1)
