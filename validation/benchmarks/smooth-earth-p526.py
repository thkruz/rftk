"""Independent reference for the P.526-16 section 3.1.1 smooth-earth functions in test/smooth-earth.test.ts.
Run: python -I validation/benchmarks/smooth-earth-p526.py   (standard library only, no rftk import).

Transcribed from the Recommendation, practical units (f MHz, ae km, d km, h m):
  K_H = 0.36 (ae f)^(-1/3) [(eps-1)^2 + (18000 sigma/f)^2]^(-1/4)          eq 11a
  K_V = K_H [eps^2 + (18000 sigma/f)^2]^(1/2)                              eq 12a
  beta = (1 + 1.6 K^2 + 0.67 K^4) / (1 + 4.5 K^2 + 1.53 K^4)               eq 16 (beta = 1 for horizontal here)
  X = 2.188 beta f^(1/3) ae^(-2/3) d ;  Y = 9.575e-3 beta f^(2/3) ae^(-1/3) h    eq 14a, 15a
  F(X) eq 17a/17b ; G(Y) eq 18/18a with B = beta Y (18b) and floor 2 + 20 lg K ; loss = -(F + G1 + G2)   eq 13
  Xlim = 1.096 - 1.28 (1 - beta) ; Delta(Y,0), Delta(Y,inf) eq 19c, 19d ; Delta(Y,K) eq 19b ;
  Xmin = Xlim + (beta Y1)^(1/2) Delta(Y1,K) + (beta Y2)^(1/2) Delta(Y2,K) ; dmin = Xmin / (2.188 beta f^(1/3) ae^(-2/3))   eq 19e, 14a.
Equation text was read against the P.526-16 PDF page images (eq 11a to 19e). The printed rows are pasted
into test/smooth-earth.test.ts."""
import math

GROUNDS = {"land": (22.0, 0.003), "sea": (80.0, 5.0), "dry": (3.0, 1e-4)}


def kfactor(f, ae, pol, eps, sig):
    loss = 18000 * sig / f
    kh = 0.36 * (ae * f) ** (-1 / 3) * ((eps - 1) ** 2 + loss ** 2) ** -0.25
    return kh if pol == "H" else kh * math.sqrt(eps * eps + loss * loss)


def beta_of(k):
    return (1 + 1.6 * k ** 2 + 0.67 * k ** 4) / (1 + 4.5 * k ** 2 + 1.53 * k ** 4)


def fx(x):
    return 11 + 10 * math.log10(x) - 17.6 * x if x >= 1.6 else -20 * math.log10(x) - 5.6488 * x ** 1.425


def gy(y, beta, k):
    b = beta * y
    g = 17.6 * math.sqrt(b - 1.1) - 5 * math.log10(b - 1.1) - 8 if b > 2 else 20 * math.log10(b + 0.1 * b ** 3)
    return max(g, 2 + 20 * math.log10(k))


def delta(y, beta):
    by = beta * y
    d0 = 0.5 * (1 + math.tanh((0.5 * math.log10(by) - 0.255) / 0.3))
    di = 0.5 * (1 + math.tanh((0.5 * math.log10(by) + 0.255) / 0.25))
    return d0 + 1.779 * (1 - beta) * (di - d0)


def row(ground, pol, f, d, h1, h2, ae=8500.0):
    eps, sig = GROUNDS[ground]
    k = kfactor(f, ae, pol, eps, sig)
    beta = 1.0 if pol == "H" else beta_of(k)
    # horizontal: eq 16 as well (rftk returns 1 for horizontal; for K_H < 0.01 the two agree to 1e-4)
    cx = 2.188 * beta * f ** (1 / 3) * ae ** (-2 / 3)
    cy = 9.575e-3 * beta * f ** (2 / 3) * ae ** (-1 / 3)
    x, y1, y2 = cx * d, cy * h1, cy * h2
    loss = -(fx(x) + gy(y1, beta, k) + gy(y2, beta, k))
    xlim = 1.096 - 1.28 * (1 - beta)
    xmin = xlim + math.sqrt(beta * y1) * delta(y1, beta) + math.sqrt(beta * y2) * delta(y2, beta)
    return k, beta, x, y1, y2, loss, xmin / cx


CASES = [
    ("land", "H", 100, 120, 30, 50),
    ("land", "V", 100, 120, 30, 50),
    ("sea", "H", 100, 120, 30, 50),
    ("sea", "V", 100, 120, 30, 50),
    ("sea", "V", 10, 200, 20, 20),
    ("sea", "V", 30, 300, 10, 100),
    ("land", "V", 10, 150, 40, 5),
    ("dry", "H", 3000, 200, 200, 300),
    ("dry", "V", 3000, 200, 200, 300),
    ("land", "H", 1000, 60, 10, 10),
    ("sea", "H", 14250, 80, 25, 25),
]
for c in CASES:
    k, b, x, y1, y2, loss, dmin = row(*c)
    print(f"{c} K={k:.10g} beta={b:.10g} X={x:.10g} Y1={y1:.10g} Y2={y2:.10g} loss={loss:.10g} dmin={dmin:.10g}")
