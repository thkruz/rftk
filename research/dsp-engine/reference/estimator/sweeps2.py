import sys; import os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, json
from est2 import *
from est import centroid_est
N=4096; w=bh4(N); nn=np.arange(N)
def tone(fb,A,ph): return A*np.exp(1j*(TWO_PI*fb*nn/N+ph))
def cn(rng,s2): return math.sqrt(s2/2)*(rng.standard_normal(N)+1j*rng.standard_normal(N))
rng=np.random.default_rng(99); out={}
# S5: close separations, two tones equal amplitude 40 dB SNR
rows={}
for sep in [0.5,0.75,1.0,1.25,1.5,2.0]:
    e={'centroid':[],'seq-newton':[],'joint-ml':[]}
    for t in range(20):
        kb=500.37; x=tone(kb,0.5,rng.uniform(0,6.28))+tone(kb+sep,0.5,rng.uniform(0,6.28))+cn(rng,0.25e-4)
        tb=np.array([kb,kb+sep])
        try:
            e['centroid'].append(np.array(centroid_est(x,w,2))*N-tb)
            e['seq-newton'].append(np.sort(seq_newton(x,w,2)[0])*N-tb)
            e['joint-ml'].append(__import__('spec').estimate(x,2)[0]*N-tb)
        except Exception as ex: pass
    rows[str(sep)]={k:np.sqrt(np.mean(np.array(v)**2,axis=0)).tolist() for k,v in e.items()}
out['S5_close_equal_snr40']=rows
# S6: unmodelled interferer: ask for 1 tone, strong tone 0.5 + interferer at DR dB, separation sep bins
rows={}
for dr in [20,40,60]:
  for sep in [3,8,32,200]:
    e={'centroid':[],'seq-newton':[],'joint-ml':[]}
    for t in range(15):
        kb=500.37; x=tone(kb,0.5,rng.uniform(0,6.28))+tone(kb+sep,0.5*10**(-dr/20),rng.uniform(0,6.28))+cn(rng,0.25e-6)
        tb=np.array([kb])
        e['centroid'].append(np.array(centroid_est(x,w,1))*N-tb)
        e['seq-newton'].append(np.sort(seq_newton(x,w,1)[0])*N-tb)
        e['joint-ml'].append(__import__('spec').estimate(x,1)[0]*N-tb)
    rows[f'dr{dr}_sep{sep}']={k:float(np.sqrt(np.mean(np.array(v)**2))) for k,v in e.items()}
out['S6_unmodelled_interferer_rms_bins']=rows
json.dump(out,open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'sweeps2.json'),'w'),indent=1)
for k,v in out.items():
    print('==',k)
    for kk,vv in v.items(): print(kk,json.dumps({a:(np.round(b,6).tolist() if not isinstance(b,float) else float('%.3g'%b)) for a,b in vv.items()}))
