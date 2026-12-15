import sys; import os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, json, math
from est2 import *
from est import centroid_est
N=4096; w=bh4(N); nn=np.arange(N)
def tone(f_bins,A,ph): return A*np.exp(1j*(TWO_PI*f_bins*nn/N+ph))
def cn(rng,s2): return math.sqrt(s2/2)*(rng.standard_normal(N)+1j*rng.standard_normal(N))
def crb_bins(A,s2): return math.sqrt(s2/(2*A*A)*12.0/(N*(N*N-1.0)))/ (1.0/N) /TWO_PI  # in bins (cycles/sample*N)
EST={'centroid':lambda x,c:np.array(centroid_est(x,w,c)),'parabolic':lambda x,c:np.array(parabolic_bh4(x,w,c)),
     'seq-newton':lambda x,c:np.sort(seq_newton(x,w,c)[0]),'joint-ml':lambda x,c:__import__('spec').estimate(x,c)[0]}
rng=np.random.default_rng(1234)
res={}
def run(label,build,trials,which=None):
    """build(rng)->(x,true_bins[sorted],crb per tone) ; returns per-estimator rms error (bins) per tone, plus crb"""
    errs={k:[] for k in EST}; crb=None
    for t in range(trials):
        x,tb,crb=build(rng)
        for k,f in EST.items():
            try: e=f(x,len(tb))*N-tb
            except Exception as ex: e=np.full(len(tb),np.nan)
            errs[k].append(e)
    out={}
    for k in EST:
        a=np.array(errs[k]); out[k]={'rms':np.sqrt(np.nanmean(a**2,axis=0)).tolist(),'bias':np.nanmean(a,axis=0).tolist()}
    out['crb']=list(np.atleast_1d(crb)); return out
# S1 fractional offset, SNR 40 dB
S1={}
for fr in np.arange(0,0.51,0.1):
    def b(rng,fr=fr):
        A=0.7; s2=A*A/1e4; kb=500+fr+rng.uniform(-0.01,0.01) if False else 500+fr
        return tone(kb,A,rng.uniform(0,6.28))+cn(rng,s2),np.array([kb]),crb_bins(A,s2)
    S1[f'{fr:.2f}']=run('S1',b,60)
res['S1_offset_snr40']=S1
# S2 amplitude ratio at sep 8 bins; weak tone fixed amp 0.005 (weak SNR vs noise 1e-11 -> very high) -> pure leakage test
S2={}
for dr in [0,10,20,30,40,50,60]:
    def b(rng,dr=dr):
        As=0.5; Aw=As*10**(-dr/20); s2=1e-11; kb=500.37; kw=kb+8
        return tone(kb,As,rng.uniform(0,6.28))+tone(kw,Aw,rng.uniform(0,6.28))+cn(rng,s2),np.array([kb,kw]),[crb_bins(As,s2),crb_bins(Aw,s2)]
    S2[str(dr)]=run('S2',b,10)
res['S2_dr_sep8']=S2
# S3 separation at DR 40
S3={}
for sep in [1.5,2,3,4,6,8,16,32,128]:
    def b(rng,sep=sep):
        As=0.5; Aw=As*0.01; s2=1e-11; kb=500.37; kw=kb+sep
        return tone(kb,As,rng.uniform(0,6.28))+tone(kw,Aw,rng.uniform(0,6.28))+cn(rng,s2),np.array([kb,kw]),[crb_bins(As,s2),crb_bins(Aw,s2)]
    S3[str(sep)]=run('S3',b,10)
res['S3_sep_dr40']=S3
# S4 SNR sweep (per-sample SNR dB), single tone A=0.5 random fraction
S4={}
for snr in [-10,-5,0,5,10,20,30,40,60]:
    def b(rng,snr=snr):
        A=0.5; s2=A*A/10**(snr/10); kb=500+rng.uniform(0,1)
        return tone(kb,A,rng.uniform(0,6.28))+cn(rng,s2),np.array([kb]),crb_bins(A,s2)
    S4[str(snr)]=run('S4',b,60)
res['S4_snr']=S4
json.dump(res,open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'sweeps.json'),'w'),indent=1)
def fmt(v): return ' '.join('%9.2e'%x for x in v)
for sk,sv in res.items():
    print('==',sk,'(rms error in bins; last row crb)')
    for kk,v in sv.items():
        print(kk.rjust(5),'|',' | '.join(f'{e}:{fmt(v[e]["rms"])}' for e in EST),'| crb',fmt(v['crb']))
