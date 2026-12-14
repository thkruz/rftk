"""Independent 40-digit references for test/amplifier*.test.ts. Run: python -I validation/benchmarks/amplifier.py
Nothing here uses rftk or the closed forms in src/amplifier: compression points are root-found on the curve
definitions, and the two-tone products are numerical Fourier integrals (mpmath quad) of the curve."""
from mpmath import mp, mpf, log10, sqrt, cos, sin, pi, findroot, quad, exp, mpc

mp.dps = 40
db = lambda p: 10 * log10(p)

# Saleh curve, unit saturation: A(r) = 2r/(1+r^2) (peak 1 at r = 1), so gain 4 (6.02 dB); AM/PM pi/3 u^2/(1+u^2)
A_saleh = lambda r: 2 * r / (1 + r * r)
phi_saleh = lambda r: (pi / 3) * r * r / (1 + r * r)
# Rapp s=2 and s=3, unit Psat, unity gain: A(r) = r/(1+r^(2s))^(1/(2s))
A_rapp = lambda s: (lambda r: r / (1 + r ** (2 * s)) ** (1 / (2 * s)))

def p1db_gap(A, gain_amp):
    # output power (dB re Psat) where gain is 1 dB below small-signal
    f = lambda r: db((A(r) / r) ** 2) - db(gain_amp ** 2) + 1
    r = findroot(f, mpf('0.5'))
    return -db(A(r) ** 2), db(r * r)

g, r1 = p1db_gap(A_saleh, 2)
print('SALEH-P1DB-GAP', g)               # dB below Psat
print('SALEH-P1DB-IBO', -r1)             # input back-off from saturating input
for s in (1, 2, 3, 5):
    print('RAPP-P1DB-GAP s=%d' % s, p1db_gap(A_rapp(s), 1)[0])

# Output back-off from saturation at input back-off 0, 3, 6, 10 dB (Saleh)
for ibo in (0, 3, 6, 10):
    r = sqrt(10 ** (-mpf(ibo) / 10))
    print('SALEH-OBO ibo=%d' % ibo, -db(A_saleh(r) ** 2))

# Two-tone C/IM3 and per-tone output through Saleh with AM/PM, tones at total input back-off ibo from saturation
def two_tone(A, phi, total_in):  # total_in: linear power (unit sat input power = 1)
    a = sqrt(total_in / 2)
    def comp(m):
        def f(t):
            x = 2 * a * cos(pi * t)
            r = abs(x); sg = 1 if x >= 0 else -1
            y = sg * A(r) * exp(mpc(0, 1) * phi(r))
            return y * exp(mpc(0, -1) * m * pi * t)
        return quad(f, [0, 0.5, 1, 1.5, 2]) / 2
    c1, c3 = comp(1), comp(3)
    return db(abs(c1) ** 2), db(abs(c3) ** 2)

for ibo in (30, 20, 10, 6, 3):
    p, i3 = two_tone(A_saleh, phi_saleh, 10 ** (-mpf(ibo) / 10))
    print('SALEH-2TONE ibo=%d perTone(dB re Psat)=' % ibo, p, ' CIM3=', p - i3)
