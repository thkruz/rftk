"""Independent reference for test/scintillation.test.ts: ITU-R P.618-14 section 2.4.1 eq 42-49 (steps 1-7).
Run: python -I validation/benchmarks/p618-scintillation.py   (plain Python 3 standard library, no rftk import).

Transcribed equations (math only, nothing shared with src/propagation/scintillation.ts):
  sigma_ref = 3.6e-3 + 1e-4 Nwet                                  (step 1)
  L = 2000 / (sqrt(sin^2 theta + 2.35e-4) + sin theta)            (step 2, h_L = 1000 m)
  D_eff = sqrt(eta) D ;  x = 1.22 D_eff^2 f / L                   (steps 3-4)
  g(x) = sqrt(3.86 (x^2+1)^(11/12) sin(11/6 atan(1/x)) - 7.08 x^(5/6))   (step 5)
  step 6: g = 0 (fade 0) when x >= 7.0
  sigma = sigma_ref f^(7/12) g(x) / sin^1.2 theta                 (step 6)
  a(p) = -0.061 lg(p)^3 + 0.072 lg(p)^2 - 1.71 lg(p) + 3.0 ;  A = a(p) sigma   (steps 7, eq 48-49)

Boundary points at x = 6.99, 7 (exactly, in doubles), 7.001, 7.01 use 20 GHz, 90 deg, eta 1, p 1 %, Nwet 60 and a
diameter solved from x = 1.22 D^2 f / L. With the published rounded coefficients the radicand is still positive at
x = 7.000 (+6.05e-6) and 7.001 (+1.24e-6) and turns negative only near x = 7.0013 (-4.2e-5 at 7.010), so the stated
threshold x >= 7 and the radicand sign disagree on 7.0 <= x < 7.0013; the threshold governs (rftk follows it)."""
import math

def run(f, el, D, eta, N, p):
    sr = 3.6e-3 + 1e-4 * N
    s = math.sin(math.radians(el))
    L = 2000 / (math.sqrt(s * s + 2.35e-4) + s)
    x = 1.22 * (math.sqrt(eta) * D) ** 2 * f / L
    r = 3.86 * (x * x + 1) ** (11 / 12) * math.sin(11 / 6 * math.atan(1 / x)) - 7.08 * x ** (5 / 6)
    lp = math.log10(p)
    a = -0.061 * lp ** 3 + 0.072 * lp ** 2 - 1.71 * lp + 3.0
    if x >= 7.0:
        return x, r, 0.0, 0.0  # step 6 threshold, whatever the sign of r
    g = math.sqrt(r)
    return x, r, g, a * sr * f ** (7 / 12) * g / s ** 1.2

CASES = [
    ("30 GHz", (30, 35, 1.2, 0.5, 60, 1)),
    ("50 GHz", (50, 20, 0.6, 0.65, 45, 0.1)),
    ("55 GHz upper edge", (55, 5, 1, 0.5, 60, 0.01)),
    ("x>=7 50 GHz D=11", (50, 90, 11, 1, 60, 1)),
    ("x>=7 20 GHz D=20", (20, 90, 20, 1, 60, 1)),
]
# x targets at 20 GHz, 90 deg, eta 1: D = sqrt(x L / (1.22 f)); the 7.0 diameter was chosen so doubles give x == 7.0
L90 = 2000 / (math.sqrt(1 + 2.35e-4) + 1)
for t in (6.99, 7.001, 7.01):
    CASES.append(("boundary x=%s" % t, (20, 90, math.sqrt(t * L90 / (1.22 * 20)), 1, 60, 1)))
CASES.append(("boundary x=7 exactly", (20, 90, 16.93718965394072, 1, 60, 1)))

if __name__ == "__main__":
    for name, args in CASES:
        x, r, g, fade = run(*args)
        print("%-22s D=%.17g x=%.17g radicand=%.6e g=%.17g fade=%.17g" % (name, args[2], x, r, g, fade))
