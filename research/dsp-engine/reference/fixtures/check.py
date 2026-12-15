"""Consumer harness: check a backend's results JSON against the fixture expectations.

Usage:
  python -I check.py RESULT.json [--manifest manifest.json] [--require-all] [--tight] [--only name ...]
  python -I check.py --list                      list fixture ids and metric names
  python -I check.py --selftest                  feed the expectations back as results (harness test)

Interface every backend implements (API-agnostic; this is not the production API):
  1. For each fixture id "<name>.<fmt>" (fmt in cf32, cs16, cs8, cu8; see manifest "files"), read the raw file,
     convert to complex samples per manifest "formats" (sample rate is in the manifest), run the backend's own
     measurement code, and report the metrics named in manifest[fixtures][name][expect][fmt].
  2. Write one JSON file:
       {"schema": "rftk-dsp-ref-result/1", "backend": "<name>",
        "results": {"tone_single.cf32": {"tone_freqs_hz": [..], "snr_db": 40.1, ...}, ...}}
     Scalars are numbers; list metrics are lists in the order the expectation uses. Metrics not reported are
     "missing" (a failure only with --require-all). Values must be finite numbers.
Also always checks the exact BER reference deterministic-ber.json (bit_errors integer match, ber = bit_errors / n_bits to 1e-15 relative), reported on its own "deterministic:" line.
Exit status 0 when no metric fails. Metric definitions are in ../README.md.
"""
import argparse
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SCHEMA = "rftk-dsp-ref-result/1"


def flat(v):
    if isinstance(v, (list, tuple)):
        out = []
        for e in v:
            out.extend(flat(e))
        return out
    return [v]


def tol_list(tol, n):
    if tol is None:
        return None
    t = flat(tol)
    return t * n if len(t) == 1 else t


def compare(exp, got, tight):
    """Return (ok, detail). exp is an expectation dict; tolerance None means informational (not checked)."""
    tol = exp["tol_tight"] if tight and "tol_tight" in exp else exp["tol"]
    if tol is None:
        return True, "info"
    ev, gv = flat(exp["value"]), flat(got)
    if len(ev) != len(gv):
        return False, "length %d, expected %d" % (len(gv), len(ev))
    tl = tol_list(tol, len(ev))
    if len(tl) != len(ev):
        return False, "bad tolerance length in manifest"
    worst = 0.0
    for e, g, t in zip(ev, gv, tl):
        if not isinstance(g, (int, float)) or isinstance(g, bool) or not math.isfinite(g):
            return False, "non-finite or non-numeric value %r" % (g,)
        d = abs(g - e)
        if d > t:
            return False, "got %.9g expected %.9g tol %.3g (err %.3g)" % (g, e, t, d)
        worst = max(worst, d / t if t > 0 else (0.0 if d == 0 else float("inf")))
    return True, "worst error %.2f of tol" % worst


def load_manifest(path):
    with open(path) as fh:
        return json.load(fh)


def expectation_table(man):
    t = {}
    for name, fx in man["fixtures"].items():
        for fmt, ex in fx["expect"].items():
            t["%s.%s" % (name, fmt)] = ex
    return t


def check(man, results, require_all=False, tight=False, only=None):
    tbl = expectation_table(man)
    rows, fails, missing = [], 0, 0
    for fid, ex in tbl.items():
        if only and fid.split(".")[0] not in only:
            continue
        res = results.get(fid)
        for metric, e in ex.items():
            if res is None or metric not in res:
                if e["tol"] is None:
                    continue
                missing += 1
                rows.append((fid, metric, "MISSING", ""))
                if require_all:
                    fails += 1
                continue
            ok, detail = compare(e, res[metric], tight)
            rows.append((fid, metric, "ok" if ok else "FAIL", detail))
            if not ok:
                fails += 1
    unknown = [k for k in results if k not in tbl]
    return rows, fails, missing, unknown


DET_REL = 1e-15  # ber == bit_errors / n_bits to 1e-15 relative (about 4.5 ULP of float64); a zero count requires exactly 0


def load_deterministic(path):
    with open(path) as fh:
        return json.load(fh)


def check_deterministic(det, results, only=None):
    """Exact reference checks against deterministic-ber.json (independent NumPy receiver on the stored IQ files).
    Always run, reported apart from the analytical checks. Returns (rows, fails). A missing value is a failure."""
    rows, fails = [], 0
    for fid, ref in det["fixtures"].items():
        if only and fid.split(".")[0] not in only:
            continue
        res = results.get(fid) or {}
        be, ber = res.get("bit_errors"), res.get("ber")
        ok = (isinstance(be, (int, float)) and not isinstance(be, bool) and math.isfinite(be)
              and float(be).is_integer() and int(be) == ref["bit_errors"])
        rows.append((fid, "bit_errors", "ok" if ok else "FAIL", "got %r reference %d" % (be, ref["bit_errors"])))
        fails += not ok
        want = ref["bit_errors"] / ref["n_bits"]
        ok = (isinstance(ber, (int, float)) and not isinstance(ber, bool) and math.isfinite(ber)
              and abs(ber - want) <= DET_REL * want)
        rows.append((fid, "ber", "ok" if ok else "FAIL", "got %r reference %r (= %d / %d)" % (ber, want, ref["bit_errors"], ref["n_bits"])))
        fails += not ok
    return rows, fails


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("result", nargs="?")
    ap.add_argument("--manifest", default=os.path.join(HERE, "manifest.json"))
    ap.add_argument("--require-all", action="store_true")
    ap.add_argument("--tight", action="store_true", help="use tol_tight (5 sigma CRB) where defined")
    ap.add_argument("--only", nargs="*")
    ap.add_argument("--deterministic", default=os.path.join(HERE, "deterministic-ber.json"),
                    help="exact BER reference file; always checked")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("-q", "--quiet", action="store_true", help="print failures and the summary only")
    a = ap.parse_args()
    man = load_manifest(a.manifest)
    tbl = expectation_table(man)
    if a.list:
        for fid, ex in tbl.items():
            print(fid, " ".join(ex))
        return 0
    if a.selftest:
        results = {fid: {m: e["value"] for m, e in ex.items() if e["tol"] is not None} for fid, ex in tbl.items()}
        bad = {fid: {m: (e["value"] + 1e9 if isinstance(e["value"], (int, float)) else e["value"]) for m, e in ex.items() if e["tol"] is not None}
               for fid, ex in list(tbl.items())[:1]}
        rows, fails, _, _ = check(man, results, require_all=True)
        rows2, fails2, _, _ = check(man, bad)
        print("selftest: exact expectations -> %d failures (want 0); perturbed first fixture -> %d failures (want > 0)" % (fails, fails2))
        det = load_deterministic(a.deterministic)
        good = {f: {"bit_errors": r["bit_errors"], "ber": r["bit_errors"] / r["n_bits"]} for f, r in det["fixtures"].items()}
        dfails = check_deterministic(det, good)[1]
        mut = 0
        for f in good:
            for m in ("bit_errors", "ber"):
                bad = {k: dict(v) for k, v in good.items()}
                bad[f][m] = 0
                mut += check_deterministic(det, bad)[1] == 0
        print("selftest deterministic: reference -> %d failures (want 0); constant-zero mutations not caught: %d (want 0)" % (dfails, mut))
        return 0 if fails == 0 and fails2 > 0 and dfails == 0 and mut == 0 else 1
    if not a.result:
        ap.error("RESULT.json required")
    with open(a.result) as fh:
        doc = json.load(fh)
    if doc.get("schema") != SCHEMA:
        print("bad schema %r, want %s" % (doc.get("schema"), SCHEMA))
        return 2
    rows, fails, missing, unknown = check(man, doc["results"], a.require_all, a.tight, a.only)
    for r in rows:
        if not a.quiet or r[2] != "ok":
            print("%-24s %-34s %-7s %s" % r)
    for u in unknown:
        print("note: result for unknown fixture id %s ignored" % u)
    print("backend=%s checked=%d fail=%d missing=%d" % (doc.get("backend"), len(rows), fails, missing))
    drows, dfails = check_deterministic(load_deterministic(a.deterministic), doc["results"], a.only)
    for r in drows:
        if not a.quiet or r[2] != "ok":
            print("%-24s %-34s %-7s %s" % ("det:" + r[0], r[1], r[2], r[3]))
    print("deterministic: n=%d failed=%d" % (len(drows), dfails))
    return 1 if fails or dfails else 0


if __name__ == "__main__":
    sys.exit(main())
