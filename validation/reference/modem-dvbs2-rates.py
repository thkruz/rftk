"""Independent references for test/modem-dvbs2-rates.test.ts. Writes modem-dvbs2-rates-reference.json.
Run: python -I validation/reference/modem-dvbs2-rates.py

Source: ETSI EN 302 307-1 V1.4.1 (2014-11), Table 5a (page 22, normal FECFRAME n_ldpc 64 800), Table 5b (page 23,
short FECFRAME n_ldpc 16 200, incl. the printed "Effective LDPC Rate" column), clauses 5.5 (PLFRAMING, Figure 13),
5.5.2 (PLHEADER = one 90-symbol slot) and 5.5.3 (pilot block of 36 symbols after every 16 slots, not sent where it
would meet the next SOF). The integers below were typed from the PDF text; nothing is taken from rftk.

Pilot count is found by laying the frame out symbol block by block (a loop), not by the int((S-1)/16) closed form
the library uses, so the two agree only if the closed form is right. Rates are exact Fractions converted to double.
"""
import json
import os
from fractions import Fraction

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "modem-dvbs2-rates-reference.json")
# rate: (Kbch, kldpc)
NORMAL = {"1/4": (16008, 16200), "1/3": (21408, 21600), "2/5": (25728, 25920), "1/2": (32208, 32400),
          "3/5": (38688, 38880), "2/3": (43040, 43200), "3/4": (48408, 48600), "4/5": (51648, 51840),
          "5/6": (53840, 54000), "8/9": (57472, 57600), "9/10": (58192, 58320)}
SHORT = {"1/4": (3072, 3240), "1/3": (5232, 5400), "2/5": (6312, 6480), "1/2": (7032, 7200),
         "3/5": (9552, 9720), "2/3": (10632, 10800), "3/4": (11712, 11880), "4/5": (12432, 12600),
         "5/6": (13152, 13320), "8/9": (14232, 14400)}
SHORT_EFFECTIVE_PRINTED = {"1/4": "1/5", "1/3": "1/3", "2/5": "2/5", "1/2": "4/9", "3/5": "3/5", "2/3": "2/3",
                           "3/4": "11/15", "4/5": "7/9", "5/6": "37/45", "8/9": "8/9"}
BITS = {"QPSK": 2, "8PSK": 3, "16APSK": 4, "32APSK": 5}
# MODCODs of Table 12 / Table 13
MODCODS = {
    "QPSK": ["1/4", "1/3", "2/5", "1/2", "3/5", "2/3", "3/4", "4/5", "5/6", "8/9", "9/10"],
    "8PSK": ["3/5", "2/3", "3/4", "5/6", "8/9", "9/10"],
    "16APSK": ["2/3", "3/4", "4/5", "5/6", "8/9", "9/10"],
    "32APSK": ["3/4", "4/5", "5/6", "8/9", "9/10"],
}


def plframe_symbols(nldpc, bps, pilots):
    """Lay the PLFRAME out: PLHEADER slot, then data slots, a 36-symbol pilot block after each full group of 16
    slots unless that was the last slot (it would meet the next SOF)."""
    s = nldpc // (bps * 90)
    assert s * bps * 90 == nldpc
    total = 90  # PLHEADER
    for slot in range(1, s + 1):
        total += 90
        if pilots and slot % 16 == 0 and slot != s:
            total += 36
    return s, total


frames = {"normal": (64800, NORMAL), "short": (16200, SHORT)}
out = {"rates": {}, "eta": [], "nominalDiffers": []}
for fname, (nldpc, tab) in frames.items():
    for rate, (kbch, kldpc) in tab.items():
        ldpc = Fraction(kldpc, nldpc)
        out["rates"][fname + " " + rate] = {"ldpc": float(ldpc), "fec": float(Fraction(kbch, nldpc)),
                                             "ldpcFraction": str(ldpc), "nominal": float(Fraction(rate))}
        if ldpc != Fraction(rate):
            out["nominalDiffers"].append(fname + " " + rate)
        if fname == "short":
            assert str(ldpc) == SHORT_EFFECTIVE_PRINTED[rate], (rate, ldpc)
    for fam, rates in MODCODS.items():
        for rate in rates:
            if rate not in tab:
                continue
            kbch = tab[rate][0]
            for pilots in (False, True):
                s, pl = plframe_symbols(nldpc, BITS[fam], pilots)
                out["eta"].append({"frame": fname, "family": fam, "codeRate": rate, "pilots": pilots, "slots": s,
                                   "plframe": pl, "eta": (kbch - 80) / pl})
with open(OUT, "w", encoding="utf-8") as fh:
    json.dump(out, fh, indent=1, sort_keys=True)
    fh.write("\n")
print("wrote", OUT, len(out["eta"]), "eta cases; nominal differs:", out["nominalDiffers"])
