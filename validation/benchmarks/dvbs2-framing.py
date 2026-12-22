"""Independent DVB-S2 total spectral efficiency (eta_tot) for test/modem-dvbs2-modcod.test.ts and
test/modem-pulse-shaping.test.ts. Run: python -I validation/benchmarks/dvbs2-framing.py
Source: ETSI EN 302 307-1 V1.4.1 (2014-11), Table 5a (Kbch, normal FECFRAME), clause 5.5 and Table 11 (PLFRAME:
90 (S+1) + P int((S-1)/16) symbols with pilots, P = 36; 90 (S+1) without), Table 13 (printed eta_tot, no pilots).
eta_tot = (Kbch - 80) / PLFRAME symbols (80 bits of BBHEADER, 90-symbol PLHEADER, optional pilot blocks).
Nothing here uses rftk. The script asserts that the formula reproduces every printed Table 13 value to its six decimals."""
from fractions import Fraction
from math import log10

KBCH = {'1/4': 16008, '1/3': 21408, '2/5': 25728, '1/2': 32208, '3/5': 38688, '2/3': 43040,
        '3/4': 48408, '4/5': 51648, '5/6': 53840, '8/9': 57472, '9/10': 58192}
BITS = {'QPSK': 2, '8PSK': 3, '16APSK': 4, '32APSK': 5}
# Table 13 printed eta_tot (6 decimals) and ideal Es/N0 (dB)
T13 = {
 ('QPSK','1/4'):(0.490243,-2.35),('QPSK','1/3'):(0.656448,-1.24),('QPSK','2/5'):(0.789412,-0.30),
 ('QPSK','1/2'):(0.988858,1.00),('QPSK','3/5'):(1.188304,2.23),('QPSK','2/3'):(1.322253,3.10),
 ('QPSK','3/4'):(1.487473,4.03),('QPSK','4/5'):(1.587196,4.68),('QPSK','5/6'):(1.654663,5.18),
 ('QPSK','8/9'):(1.766451,6.20),('QPSK','9/10'):(1.788612,6.42),
 ('8PSK','3/5'):(1.779991,5.50),('8PSK','2/3'):(1.980636,6.62),('8PSK','3/4'):(2.228124,7.91),
 ('8PSK','5/6'):(2.478562,9.35),('8PSK','8/9'):(2.646012,10.69),('8PSK','9/10'):(2.679207,10.98),
 ('16APSK','2/3'):(2.637201,8.97),('16APSK','3/4'):(2.966728,10.21),('16APSK','4/5'):(3.165623,11.03),
 ('16APSK','5/6'):(3.300184,11.61),('16APSK','8/9'):(3.523143,12.89),('16APSK','9/10'):(3.567342,13.13),
 ('32APSK','3/4'):(3.703295,12.73),('32APSK','4/5'):(3.951571,13.64),('32APSK','5/6'):(4.119540,14.28),
 ('32APSK','8/9'):(4.397854,15.69),('32APSK','9/10'):(4.453027,16.05),
}

def eta(fam, rate, pilots=False):
    S = Fraction(64800, BITS[fam] * 90)
    assert S.denominator == 1
    S = int(S)
    plframe = 90 * (S + 1) + (36 * ((S - 1) // 16) if pilots else 0)
    return (KBCH[rate] - 80) / plframe, plframe

for (fam, rate), (printed, esn0) in T13.items():
    e, _ = eta(fam, rate)
    assert abs(e - printed) < 5e-7, (fam, rate, e, printed)
print('table 13 eta_tot reproduced for', len(T13), 'modes')
for fam, rate in (('QPSK','1/2'), ('QPSK','9/10'), ('32APSK','9/10'), ('8PSK','2/3'), ('16APSK','3/4')):
    e, n = eta(fam, rate, True)
    printed, esn0 = T13[(fam, rate)]
    print('PILOTS %s %s eta=%.12f plframe=%d' % (fam, rate, e, n))
    print('EBN0 %s %s printed_eta=%.6f EsN0=%.2f EbN0=%.12f' % (fam, rate, printed, esn0, esn0 - 10 * log10(printed)))
