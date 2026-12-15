import sys; import os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import os, numpy as np, json, math, spec
TWO_PI=2*math.pi
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','..','..','packages','dsp','test','vectors','estimator-vectors.json')
def crb_cyc(A,s2,n): return math.sqrt(s2/(2*A*A)*12.0/(n*(n*n-1.0)))/TWO_PI
cases=[]
def add(cid,n,tones,s2,seed,note):
    rng=np.random.default_rng(seed); t=np.arange(n)
    x=np.zeros(n,complex)
    for f_bins,A,ph in tones: x+=A*np.exp(1j*(TWO_PI*f_bins*t/n+ph))
    x+=math.sqrt(s2/2)*(rng.standard_normal(n)+1j*rng.standard_normal(n))
    x32=np.stack([x.real,x.imag],1).astype(np.float32).reshape(-1)
    xin=x32[0::2].astype(float)+1j*x32[1::2].astype(float)
    order=sorted(range(len(tones)),key=lambda i:tones[i][0]); tt=[tones[i] for i in order]
    f,a,f0,it,conv=spec.estimate(xin,len(tones))
    truth=[b/n for b,_,_ in tt]
    tol=[5*crb_cyc(A,s2,n) for _,A,_ in tt]
    err=[abs(fe-ft) for fe,ft in zip(f,truth)]
    ok=all(e<=t for e,t in zip(err,tol))
    cases.append({'id':cid,'note':note,'n':n,'count':len(tones),'iq':[float(v) for v in x32],'truthCyclesPerSample':truth,'truthTolCyclesPerSample':tol,
      'specFreqsCyclesPerSample':[float(v) for v in f],'specAmpRe':[float(v.real) for v in a],'specAmpIm':[float(v.imag) for v in a],'specIterations':it,'specConverged':bool(conv),
      'amps':[A for _,A,_ in tt]})
    print(cid,'ok' if ok else 'OUTSIDE 5 sigma',[round(e/t*5,2) for e,t in zip(err,tol)],'sigma-units',it,conv)
add('single-frac0.00',512,[(100.0,0.5,0.3)],0.25e-4,11,'single tone on a bin centre, 40 dB')
add('single-frac0.25',512,[(100.25,0.5,0.3)],0.25e-4,12,'single tone, quarter bin')
add('single-frac0.50',512,[(100.5,0.5,0.3)],0.25e-4,13,'single tone, half bin (scalloping worst case)')
add('single-negative',512,[(-153.37,0.7,-1.0)],4.9e-5,14,'negative frequency')
add('single-nonpow2',500,[(77.43,0.6,0.9)],3.6e-5,15,'non power-of-two length (coarse stage uses the largest power-of-two prefix)')
add('single-snr0',512,[(60.31,0.5,0.1)],0.25,16,'0 dB per-sample SNR')
add('two-sep8-dr40',512,[(100.37,0.5,0.3),(108.37,0.005,1.1)],1e-11,17,'strong tone plus a weak tone 40 dB down, 8 bins away (ws_sep8_dr40 geometry)')
add('two-sep32-dr60',512,[(100.37,0.5,0.3),(132.37,0.0005,1.1)],1e-11,18,'60 dB down, 32 bins')
add('two-sep1.5-equal',512,[(100.37,0.5,0.3),(101.87,0.5,1.1)],0.25e-4,19,'equal tones 1.5 bins apart')
add('three-tone',1024,[(-240.025,0.4,1.0),(60.05,0.25,-0.5),(400.081,0.1,2.0)],1e-6,20,'tone_multi geometry at N=1024')
json.dump({'schema':'rftk-estimator-vectors/1','generator':'D:/code/tmp/rftk-audit/freq/spec.py (numpy float64)','cases':cases},open(OUT,'w'))
