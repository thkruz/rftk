"""Mutation proof for the deterministic BER check: a correct candidate passes, and setting bit_errors or ber to a
constant 0 (each alone) fails, for every fixture with a reference (bpsk, qpsk cf32 and cu8, qam16).
Usage: python -I test_deterministic.py   (exit 0 = pass)"""
import copy
import os
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # python -I drops the script directory
import check  # noqa: E402
import numpy_backend as nb  # noqa: E402


class Deterministic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import json
        cls.man = json.load(open(os.path.join(HERE, "manifest.json")))
        cls.det = check.load_deterministic(os.path.join(HERE, "deterministic-ber.json"))
        cls.good = {}
        import numpy as np
        for fid in cls.det["fixtures"]:
            name, fmt = fid.split(".")
            fx = cls.man["fixtures"][name]
            bits = np.frombuffer(open(os.path.join(HERE, fx["extra_files"]["symbols"]["file"]), "rb").read(), np.uint8)
            cls.good[fid] = nb.digital_metrics(nb.load(HERE, fx["files"][fmt]), fx["meta"], bits)

    def test_reference_covers_expected_fixtures(self):
        self.assertEqual(sorted(self.det["fixtures"]), ["bpsk.cf32", "qam16.cf32", "qpsk.cf32", "qpsk.cu8"])
        self.assertEqual(self.det["fixtures"]["qam16.cf32"]["n_bits"], 32000)
        for r in self.det["fixtures"].values():
            self.assertGreater(r["bit_errors"], 0)  # a zero count would make the constant-zero mutation vacuous

    def test_correct_candidate_passes(self):
        rows, fails = check.check_deterministic(self.det, self.good)
        self.assertEqual(fails, 0)
        self.assertEqual(len(rows), 2 * len(self.det["fixtures"]))

    def test_constant_zero_mutations_fail_independently(self):
        for fid in self.det["fixtures"]:
            for metric in ("bit_errors", "ber"):
                bad = copy.deepcopy(self.good)
                bad[fid][metric] = 0.0
                rows, fails = check.check_deterministic(self.det, bad)
                failed = [(r[0], r[1]) for r in rows if r[2] == "FAIL"]
                self.assertEqual(failed, [(fid, metric)], "%s %s=0 must fail exactly that metric" % (fid, metric))

    def test_off_by_one_and_inconsistent_ber_fail(self):
        fid = "qam16.cf32"
        bad = copy.deepcopy(self.good)
        bad[fid]["bit_errors"] += 1
        self.assertEqual(check.check_deterministic(self.det, bad)[1], 1)
        bad = copy.deepcopy(self.good)
        bad[fid]["ber"] *= 1 + 1e-9
        self.assertEqual(check.check_deterministic(self.det, bad)[1], 1)
        self.assertEqual(check.check_deterministic(self.det, {})[1], 2 * len(self.det["fixtures"]))

    def test_cli_exits_nonzero_on_mutation(self):
        import json
        import tempfile
        res = {"schema": check.SCHEMA, "backend": "mut", "results": {}}
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "r.json")
            json.dump(res, open(p, "w"))
            r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "check.py"), p, "-q"], capture_output=True, text=True)
            self.assertEqual(r.returncode, 1)
            self.assertIn("deterministic: n=8 failed=8", r.stdout)


if __name__ == "__main__":
    unittest.main()
