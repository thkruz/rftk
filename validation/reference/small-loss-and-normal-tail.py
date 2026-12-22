from mpmath import mp, mpf, erfc, erf, sqrt, expm1, log
mp.dps=50
for z in [1,3,5,6,-2]:
    print('Q',z,mp.nstr(erfc(mpf(z)/sqrt(2))/2,17))
for a,b in [(-1,1),(-2,2),(-3,3),(1,2),(4,5)]:
    print('P',a,b,mp.nstr((erf(mpf(b)/sqrt(2))-erf(mpf(a)/sqrt(2)))/2,17))
for x in ['1e-12','1e-9','1e-6','1e-3','0.1','1','10','60']:
    xp=mpf(x)*log(10)/10
    print('L',x,mp.nstr(-expm1(-xp),17), mp.nstr(expm1(xp),17))
print('Q 97.5th percentile',mp.nstr(erfc(mpf('1.959963984540054')/sqrt(2))/2,17))
