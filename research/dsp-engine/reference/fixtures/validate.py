"""Regenerate every fixture twice and verify determinism and the committed manifest.

Usage: python -I validate.py [--scratch DIR] [--keep]
Checks, in order:
  1. generate.py into two fresh directories; every file byte-identical between the runs (and the manifests);
  2. every file's SHA-256 equals the manifest entry, and equals the committed file in data/ (if present);
  3. the regenerated manifest equals the committed manifest.json.
Exit status 0 only if all hold. Environment pins are in the manifest (numpy, mpmath versions); a different NumPy
may legitimately change float64 sin/cos by an ulp, which float32 rounding hides except at rare rounding boundaries.
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))


def sha_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def tree(d):
    out = {}
    for root, _, files in os.walk(d):
        for f in files:
            p = os.path.join(root, f)
            out[os.path.relpath(p, d).replace("\\", "/")] = sha_file(p)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--scratch", default=None)
    ap.add_argument("--keep", action="store_true")
    a = ap.parse_args()
    base = a.scratch or tempfile.mkdtemp(prefix="rftk-fixtures-")
    runs = []
    for i in (1, 2):
        d = os.path.join(base, "run%d" % i)
        shutil.rmtree(d, ignore_errors=True)
        subprocess.run([sys.executable, "-I", os.path.join(HERE, "generate.py"), "--out", d], check=True, stdout=subprocess.DEVNULL)
        runs.append(tree(d))
    ok = True
    if runs[0] != runs[1]:
        ok = False
        print("FAIL determinism: runs differ in", sorted(k for k in set(runs[0]) | set(runs[1]) if runs[0].get(k) != runs[1].get(k)))
    else:
        print("ok   determinism: two runs byte-identical (%d files)" % len(runs[0]))
    man = json.load(open(os.path.join(base, "run1", "manifest.json")))
    n_checked = 0
    for name, fx in man["fixtures"].items():
        for ent in list(fx["files"].values()) + list(fx.get("extra_files", {}).values()):
            n_checked += 1
            if runs[0][ent["file"]] != ent["sha256"]:
                ok = False
                print("FAIL manifest hash mismatch", ent["file"])
            cp = os.path.join(HERE, ent["file"])
            if not os.path.exists(cp):
                ok = False
                print("FAIL committed file missing", ent["file"])
            elif sha_file(cp) != ent["sha256"]:
                ok = False
                print("FAIL committed file differs from manifest hash", ent["file"])
    print("%s   %d data files match manifest SHA-256 and the committed copies" % ("ok" if ok else "FAIL", n_checked))
    cm = os.path.join(HERE, "manifest.json")
    if not os.path.exists(cm) or open(cm, "rb").read() != open(os.path.join(base, "run1", "manifest.json"), "rb").read():
        ok = False
        print("FAIL committed manifest.json differs from regenerated")
    else:
        print("ok   committed manifest.json identical to regenerated")
    committed = set(tree(os.path.join(HERE, "data")))
    produced = {k[5:] for k in runs[0] if k.startswith("data/")}
    extra = {c for c in committed - produced if c != ".gitattributes"}
    if extra:
        ok = False
        print("FAIL committed data files not produced by the generator:", sorted(extra))
    if not a.keep and not a.scratch:
        shutil.rmtree(base, ignore_errors=True)
    print("VALIDATION", "PASSED" if ok else "FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
