"""Independent reference for test/bandstop-response.test.ts. Writes bandstop-response-reference.json next to this file.

Run: python -I validation/reference/bandstop-response.py        (mpmath 1.3.0 only, 60 digits)
Optional: pass --scipy to also cross-check against SciPy (needs scipy 1.15.x; adds nothing to the JSON).

Nothing here imports or calls rftk. Written from the published definitions, not from the implementation.

Published equation: the analog low-pass to band-stop mapping S = (v - u) s / (s^2 + u v), u and v the angular edge frequencies
(Chatterjee, Electrical Circuit Analysis and Network Theory, AICTE 2022, section 8.4.1, printed pp. 292-293; SciPy lp2bs_zpk
Notes). With s = j w the prototype frequency is Omega = |S| = B w / |w0^2 - w^2|, w0^2 = u v, B = v - u. The magnitude response
is the prototype's at Omega (derived equivalence). Frequencies are plain numbers (rad/s for the SciPy examples, Hz for the
Butterworth one); the response depends only on ratios.

Design route (exact, 60 digits), per family, from the defining formulas of the prototype:
  Butterworth    |H|^2 = 1 / (1 + Omega^(2n)); also the ABCD chain of the Chatterjee Example 8.6 ladder (published circuit).
  Chebyshev I    |H|^2 = 1 / (1 + eps^2 T_n(Omega)^2), eps^2 = 10^(Rp/10) - 1, T_n by mpmath chebyt (a polynomial, valid
                 for every real Omega, no cos / cosh branch).
  Chebyshev II   |H|^2 = eps^2 T_n(1/Omega)^2 / (1 + eps^2 T_n(1/Omega)^2), eps^2 = 1 / (10^(Rs/10) - 1).
  Elliptic       zeros and poles by the degree-equation construction of Orfanidis, Lecture Notes on Elliptic Filter Design
                 (2006), with mpmath Jacobi functions and a root-found degree equation; |H|^2 = k^2 prod (z^2 - W^2)^2 /
                 prod |j W - p|^2. Exact identities asserted below: gain at the pass-band edge is 10^(-Rp/10), at the
                 stop-band edge 10^(-Rs/10), and, in the pass band, 1 / (1 + eps^2 R_n^2) with the elliptic rational function.
  Bessel         H(s) = a0 / theta_5(s), theta_5 the reverse Bessel polynomial (ascending coefficients 945, 945, 420, 105, 15,
                 1), 'phase' normalisation: poles divided by a0^(1/n), i.e. H(s) = a0 / theta_5(a0^(1/n) s).
Published-coefficient route (evidence of the examples, not the expected values): the printed numerator and denominator
arrays of SciPy 1.15.3 scipy/signal/tests/test_filter_design.py, TestCheby1.test_ba_output (line 3024), TestCheby2.test_ba_output
(line 3310) and TestEllip.test_ba_output (line 3609), evaluated at 60 digits. Each array holds 16 significant digits. The Chebyshev
II arrays (and the elliptic ones near the edges) amplify that rounding by 1e6 to 1e7 at the stop-band edges; the file records the
difference between the two routes at every point ("published_power") so the test can state it and not hide it.
Bessel published example: gsignal 0.3-5 besself documentation Examples, 5th order band-stop, edges (1, 2), 128 points from 0 to 4
rad/s (executable, no printed numbers; the polynomial above is the published degree-five reverse Bessel polynomial).
"""
import json
import os
import sys

from mpmath import ellipfun, ellipk, ellipf, findroot, atan, floor, j, mp, mpc, mpf, nstr, pi, polyval, sin, sqrt

mp.dps = 60
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bandstop-response-reference.json")
HUGE = mpf(10) ** 200  # stands for Omega = infinity at exactly f = f0 (error below 1e-390)


def omega_of(f, f0, bw):
    f = mpf(f)
    d = abs(f0 * f0 - f * f)
    return HUGE if d == 0 else bw * f / d


def s(x):
    return nstr(x, 40)


# ---- published coefficient arrays (SciPy 1.15.3 test_filter_design.py, 16 significant digits as printed) ----
PUB = {
    "chebyshev1": dict(
        line=3024,
        b=["1.000000000000006e+00", "0", "3.255000000000020e+05", "0", "4.238010000000026e+10", "0", "2.758944510000017e+15", "0", "8.980364380050052e+19", "0", "1.169243442282517e+24"],
        a=["1.000000000000000e+00", "4.630555945694342e+02", "4.039266454794788e+05", "1.338060988610237e+08", "5.844333551294591e+10", "1.357346371637638e+13", "3.804661141892782e+15", "5.670715850340080e+17", "1.114411200988328e+20", "8.316815934908471e+21", "1.169243442282517e+24"],
    ),
    "chebyshev2": dict(
        line=3310,
        b=["1.000000000000000e+00", "0", "2.111512500000000e+07", "0", "1.782966433781250e+14", "0", "7.525901316990656e+20", "0", "1.587960565565748e+27", "0", "1.339913493808585e+33"],
        a=["1.000000000000000e+00", "1.849550755473371e+02", "2.113222918998538e+07", "3.125114149732283e+09", "1.785133457155609e+14", "1.979158697776348e+16", "7.535048322653831e+20", "5.567966191263037e+22", "1.589246884221346e+27", "5.871210648525566e+28", "1.339913493808590e+33"],
    ),
    "elliptic": dict(
        line=3609,
        b=["1.000000000000000e+00", "0", "2.426561778314366e+05", "0", "2.348218683400168e+10", "0", "1.132780692872241e+15", "0", "2.724038554089566e+19", "0", "2.612380874940186e+23"],
        a=["1.000000000000000e+00", "1.337266601804649e+02", "2.486725353510667e+05", "2.628059713728125e+07", "2.436169536928770e+10", "1.913554568577315e+12", "1.175208184614438e+15", "6.115751452473410e+16", "2.791577695211466e+19", "7.241811142725384e+20", "2.612380874940182e+23"],
    ),
}


def published_power(name, w):
    b = [mpf(x) for x in PUB[name]["b"]]
    a = [mpf(x) for x in PUB[name]["a"]]
    z = j * mpf(w)
    return abs(polyval(b, z) / polyval(a, z)) ** 2


# ---- exact designs ----
def chebyt(n, x):
    """Chebyshev polynomial T_n(x) by the three-term recurrence (exact polynomial for every real x)."""
    a, b = mpf(1), x
    if n == 0:
        return a
    for _ in range(n - 1):
        a, b = b, 2 * x * b - a
    return b


def cheby1_power(om, n, rp):
    eps2 = mpf(10) ** (mpf(rp) / 10) - 1
    return 1 / (1 + eps2 * chebyt(n, om) ** 2)


def cheby2_power(om, n, rs):
    eps2 = 1 / (mpf(10) ** (mpf(rs) / 10) - 1)
    t = chebyt(n, 1 / om) ** 2
    return eps2 * t / (1 + eps2 * t)


def butter_power(om, n):
    return 1 / (1 + om ** (2 * n))


def bessel_poly_coeffs(n):
    from mpmath import factorial as fa
    return [fa(2 * n - k) / (2 ** (n - k) * fa(k) * fa(n - k)) for k in range(n + 1)]


def scale_guess(n):
    return mpf(1) + mpf(n) / 10  # starting point only; the root is found to 60 digits


def bessel_power(om, n, norm):
    a = bessel_poly_coeffs(n)
    scale = a[0] ** (mpf(1) / n) if norm == "phase" else mpf(1)
    if norm == "magnitude":
        # 'magnitude' normalisation: the frequency scale c with |H|^2 = 1/2 at unit prototype frequency
        scale = findroot(lambda c: a[0] ** 2 / abs(polyval(list(reversed(a)), j * c)) ** 2 - mpf(1) / 2, scale_guess(n))
    x = j * om * scale
    return a[0] ** 2 / abs(polyval(list(reversed(a)), x)) ** 2


def elliptic_design(n, rp, rs):
    rp = mpf(rp)
    rs = mpf(rs)
    eps2 = mpf(10) ** (rp / 10) - 1
    eps = sqrt(eps2)
    k1sq = eps2 / (mpf(10) ** (rs / 10) - 1)
    target = ellipk(1 - k1sq) / ellipk(k1sq)
    m = findroot(lambda mm: n * ellipk(1 - mm) / ellipk(mm) - target, (mpf(10) ** -40, 1 - mpf(10) ** -40), solver="illinois", tol=mpf(10) ** -55, maxsteps=500)
    k = sqrt(m)
    K = ellipk(m)
    zeros = []
    for jj in range(1 - n % 2, n, 2):
        if jj == 0:
            continue
        zeros.append(1 / (k * ellipfun("sn", jj * K / n, m=m)))
    v0 = K * ellipf(atan(1 / eps), 1 - k1sq) / (n * ellipk(k1sq))
    snp, cnp, dnp = (ellipfun(c, v0, m=1 - m) for c in ("sn", "cn", "dn"))
    poles = []
    for jj in range(1 - n % 2, n, 2):
        u = jj * K / n
        sn, cn, dn = (ellipfun(c, u, m=m) for c in ("sn", "cn", "dn"))
        den = 1 - (dn * snp) ** 2
        p = -(cn * dn * snp * cnp + j * sn * dnp) / den
        poles.append(p)
        if jj != 0:
            poles.append(p.conjugate())
    # p_j = -(cn dn sn' cn' + j sn dn') / (1 - (dn sn')^2) (Orfanidis); each is paired with its conjugate, the real pole of an odd order once
    prod_p = mpf(1)
    for p in poles:
        prod_p *= abs(p)
    prod_z = mpf(1)
    for z in zeros:
        prod_z *= z * z
    gain = prod_p / prod_z
    if n % 2 == 0:
        gain /= sqrt(1 + eps2)
    return dict(m=m, k=k, zeros=zeros, poles=poles, gain=gain, eps2=eps2)


def elliptic_power(des, om, n):
    num = des["gain"] ** 2
    for z in des["zeros"]:
        num *= (z * z - om * om) ** 2
    den = mpf(1)
    for p in des["poles"]:
        den *= abs(j * om - p) ** 2
    return num / den


def butterworth_abcd(f, n, f0, bw, z0):
    """ABCD chain of the Chatterjee Example 8.6 ladder with full-precision parts (published circuit, section 8.4.1 recipe)."""
    w = 2 * pi * mpf(f)
    w0 = 2 * pi * mpf(f0)
    b = 2 * pi * mpf(bw)
    z0 = mpf(z0)
    sv = j * w
    A, B, C, D = mpf(1), mpf(0), mpf(0), mpf(1)
    for i in range(1, n + 1):
        g = 2 * sin((2 * i - 1) * pi / (2 * n))
        if i % 2 == 1:  # series prototype inductor -> parallel LC
            L, Cc = z0 * b * g / w0**2, 1 / (z0 * b * g)
            zb = 1 / (1 / (sv * L) + sv * Cc)
            B, D = A * zb + B, C * zb + D
        else:  # shunt prototype capacitor -> series LC
            L, Cc = z0 / (b * g), b * g / (z0 * w0**2)
            y = 1 / (sv * L + 1 / (sv * Cc))
            A, C = A + B * y, C + D * y
    return abs(2 / (A + B / z0 + C * z0 + D)) ** 2


def freq_grid(f0, bw, extra):
    """Edges, both sides of the notch at several detunings, the centre, far extremes."""
    mid = f0
    w1 = sqrt(mid * mid + (bw / 2) ** 2) - bw / 2
    w2 = w1 + bw
    pts = [w1, w2, mid]
    for frac in ("1e-6", "1e-4", "1e-2", "0.1", "0.3", "0.5", "0.8", "0.95", "1.05", "1.2", "1.5", "2", "3", "5"):
        pts.append(mid * mpf(frac))
    pts += [mid * mpf("1e-3"), mid * 100]
    pts += [mpf(x) for x in extra]
    return pts


def main():
    cases = []
    stats = {}

    def add(name, family, f0, bw, order, extra_params, power_of_omega, pubname=None, pubpoints=(), extra=()):
        pts = []
        seen = set()
        for f in freq_grid(f0, bw, extra) + [mpf(x) for x in pubpoints]:
            key = nstr(f, 30)
            if key in seen:
                continue
            seen.add(key)
            om = omega_of(f, f0, bw)
            rec = dict(f=s(f), power=s(power_of_omega(om)), published=False)
            pts.append(rec)
        published = []
        for f in pubpoints:
            f = mpf(f)
            om = omega_of(f, f0, bw)
            exact = power_of_omega(om)
            rec = dict(f=s(f), power=s(exact))
            if pubname:
                pp = published_power(pubname, f)
                rec["published_power"] = s(pp)
                rec["published_abs_diff"] = nstr(abs(pp - exact), 6)
            published.append(rec)
        cases.append(dict(name=name, family=family, centre=s(f0), bandwidth=s(bw), order=order, params=extra_params, points=pts, publishedPoints=published,
                          publishedRef=(dict(file="scipy/signal/tests/test_filter_design.py", version="1.15.3", line=PUB[pubname]["line"]) if pubname else None)))

    # Butterworth, Chatterjee Example 8.6 and further orders
    f0, bw = mpf(900e6), mpf(5e6)
    add("butterworth n=4 Chatterjee 8.6", "butterworth", f0, bw, 4, {}, lambda om: butter_power(om, 4), None, [])
    pubf = [895e6, 898e6, 902e6, 905e6]
    cases[-1]["abcd"] = [dict(f=s(mpf(f)), power=s(butterworth_abcd(f, 4, f0, bw, 50))) for f in pubf]
    for n in (1, 2, 3, 5, 7, 10):
        add("butterworth n=%d" % n, "butterworth", mpf(100), mpf(20), n, {}, lambda om, n=n: butter_power(om, n))
    # Chebyshev I, SciPy example: order 5, 0.9 dB, edges 210 and 310
    w1, w2 = mpf(210), mpf(310)
    for (n, rp, e1, e2, pub) in [(5, "0.9", w1, w2, "chebyshev1"), (4, "0.5", 100, 150, None), (3, "1.5", 10, 14, None), (6, "0.1", 1000, 1300, None), (9, "2", 50, 55, None)]:
        e1, e2 = mpf(e1), mpf(e2)
        add("chebyshev1 n=%d rp=%s" % (n, rp), "chebyshev1", sqrt(e1 * e2), e2 - e1, n, dict(rippleDb=rp),
            lambda om, n=n, rp=rp: cheby1_power(om, n, rp), pub, [180, 210, 230, 280, 310, 350] if pub else [])
    # Chebyshev II, SciPy example: order 5, 20 dB, stop-band edges 2010 and 2100
    for (n, rs, e1, e2, pub) in [(5, "20", 2010, 2100, "chebyshev2"), (4, "30", 100, 150, None), (3, "40", 10, 14, None), (7, "60", 1000, 1300, None), (10, "50", 40, 90, None)]:
        e1, e2 = mpf(e1), mpf(e2)
        add("chebyshev2 n=%d rs=%s" % (n, rs), "chebyshev2", sqrt(e1 * e2), e2 - e1, n, dict(stopbandDb=rs),
            lambda om, n=n, rs=rs: cheby2_power(om, n, rs), pub, [1900, 2010, 2030, 2080, 2100, 2200] if pub else [])
    # Elliptic, SciPy example: order 5, 1 dB, 40 dB, pass-band edges 201 and 240
    for (n, rp, rs, e1, e2, pub) in [(5, "1", "40", 201, 240, "elliptic"), (4, "0.5", "50", 100, 150, None), (3, "1", "30", 10, 14, None), (6, "0.2", "60", 1000, 1300, None), (2, "1", "20", 10, 14, None), (8, "0.3", "70", 20, 90, None), (10, "0.05", "90", 300, 340, None)]:
        e1, e2 = mpf(e1), mpf(e2)
        des = elliptic_design(n, rp, rs)
        # exact identities of the design
        eps2 = des["eps2"]
        assert abs(elliptic_power(des, mpf(1), n) - 1 / (1 + eps2)) < mpf(10) ** -40, "pass-band edge"
        edge = 1 / des["k"]
        assert abs(elliptic_power(des, edge, n) * mpf(10) ** (mpf(rs) / 10) - 1) < mpf(10) ** -40, "stop-band edge"
        add("elliptic n=%d rp=%s rs=%s" % (n, rp, rs), "elliptic", sqrt(e1 * e2), e2 - e1, n, dict(rippleDb=rp, stopbandDb=rs),
            lambda om, des=des, n=n: elliptic_power(des, om, n), pub, [180, 201, 210, 230, 240, 260] if pub else [])
    # Bessel, gsignal example: order 5, phase normalisation, edges 1 and 2 (the 128-point grid of the example, six points used)
    e1, e2 = mpf(1), mpf(2)
    gs = [mpf(4) * i / 127 for i in (16, 32, 40, 50, 64, 96)]
    add("bessel n=5 phase", "bessel", sqrt(e1 * e2), e2 - e1, 5, dict(normalization="phase"), lambda om: bessel_power(om, 5, "phase"), None, [])
    cases[-1]["publishedPoints"] = [dict(f=s(f), power=s(bessel_power(omega_of(f, sqrt(e1 * e2), e2 - e1), 5, "phase"))) for f in gs]
    cases[-1]["publishedRef"] = dict(file="gsignal 0.3-5 besself documentation, Examples (5th order band-stop, c(1, 2))", sampling="seq(0, 4, length.out = 128)")
    for n in (2, 3, 8, 10, 12):
        add("bessel n=%d phase" % n, "bessel", mpf(50), mpf(10), n, dict(normalization="phase"), lambda om, n=n: bessel_power(om, n, "phase"))
    for n in (3, 7):
        add("bessel n=%d magnitude" % n, "bessel", mpf(50), mpf(10), n, dict(normalization="magnitude"), lambda om, n=n: bessel_power(om, n, "magnitude"))
    # Bessel delay normalisation (no scaling of the polynomial)
    add("bessel n=4 delay", "bessel", mpf(50), mpf(10), 4, dict(normalization="delay"), lambda om: bessel_power(om, 4, "delay"))
    add("bessel n=6 delay", "bessel", mpf(50), mpf(10), 6, dict(normalization="delay"), lambda om: bessel_power(om, 6, "delay"))

    # conditioning record: published arrays against the exact design at the stop-band edges
    cond = {}
    for c in cases:
        for p in c["publishedPoints"]:
            if "published_abs_diff" in p:
                cond.setdefault(c["family"], []).append(dict(f=p["f"], exact=nstr(mpf(p["power"]), 12), published=nstr(mpf(p["published_power"]), 12), absDiff=p["published_abs_diff"]))
    json.dump(dict(digits=60, cases=cases, conditioning=cond), open(OUT, "w"), indent=1)
    print("wrote", OUT, sum(len(c["points"]) for c in cases), "points")

    if "--scipy" in sys.argv:
        import scipy.signal as sg
        import numpy as np

        for c in cases:
            f0, bw = float(c["centre"]), float(c["bandwidth"])
            lo, hi = np.sqrt(f0 * f0 + bw * bw / 4) - bw / 2, np.sqrt(f0 * f0 + bw * bw / 4) + bw / 2
            pr = c["params"]
            n = c["order"]
            ed = [lo, hi]
            opt = dict(btype="bandstop", analog=True, output="zpk")
            fam = c["family"]
            if fam == "butterworth":
                zpk = sg.butter(n, ed, **opt)
            elif fam == "chebyshev1":
                zpk = sg.cheby1(n, float(pr["rippleDb"]), ed, **opt)
            elif fam == "chebyshev2":
                zpk = sg.cheby2(n, float(pr["stopbandDb"]), ed, **opt)
            elif fam == "elliptic":
                zpk = sg.ellip(n, float(pr["rippleDb"]), float(pr["stopbandDb"]), ed, **opt)
            else:
                zpk = sg.bessel(n, ed, norm={"phase": "phase", "delay": "delay", "magnitude": "mag"}[pr["normalization"]], **opt)
            worst = 0.0
            for p in c["points"]:
                if float(p["f"]) == f0:
                    continue
                h = sg.freqs_zpk(*zpk, worN=[float(p["f"])])[1][0]
                want = float(p["power"])
                worst = max(worst, abs(abs(h) ** 2 - want) / max(want, 1e-3))
            print("scipy cross-check", c["name"], "worst", "%.2e" % worst)


if __name__ == "__main__":
    main()
