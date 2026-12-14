"""Independent check of the Gaussian RBW noise-bandwidth factor sqrt(pi/(4 ln 2)); no rftk code (derivations.md#gaussian-rbw-enbw-factor)."""
from mpmath import mp, mpf, quad, exp, log, sqrt, pi, inf
mp.dps = 25
a = 4*log(2)
I = quad(lambda f: exp(-a*f**2), [-inf, inf])   # RBW = 1, peak = 1
print("ENBW/RBW integral =", I)
print("closed form       =", sqrt(pi/a))
print("-3 dB point (f=1/2) dB =", 10*log(exp(-a*mpf(1)/4))/log(10))
