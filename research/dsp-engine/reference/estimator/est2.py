import sys; import os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, math
from est import newton_peak, dtft_derivs, centroid_est, TWO_PI
from load import bh4

def peaks_bh4(x,w,count,excl=6):
    n=len(x); p=np.abs(np.fft.fft(x*w))**2; taken=np.zeros(n,bool); ks=[]
    for _ in range(count):
        q=np.where(taken,-1,p); k=int(np.argmax(q))
        for d in range(-excl,excl+1): taken[(k+d)%n]=True
        ks.append(k)
    return ks,p

# ---- window-aware parabolic on log magnitude with bias inversion from the exact window kernel
_tab={}
def _kernel_tab(n,w):
    key=(n,w[1]);
    if key in _tab: return _tab[key]
    nn=np.arange(n); ds=np.linspace(0,0.5,201)
    est=[]
    for d in ds:
        s=[abs(np.sum(w*np.exp(2j*np.pi*(d-m)*nn/n))) for m in (-1,0,1)]
        l=np.log(s); est.append(0.5*(l[0]-l[2])/(l[0]-2*l[1]+l[2]))
    _tab[key]=(np.array(est),ds); return _tab[key]
def parabolic_bh4(x,w,count):
    n=len(x); ks,p=peaks_bh4(x,w,count); est,ds=_kernel_tab(n,w); out=[]
    for k in ks:
        l=np.log(np.sqrt(p[[(k-1)%n,k,(k+1)%n]])); e=0.5*(l[0]-l[2])/(l[0]-2*l[1]+l[2])
        # est is monotone in true delta; e positive means peak to the right of k.. sign: l0-l2 <0 when right  -> e<0 ; flip
        d=np.interp(abs(e),np.abs(est),ds)*np.sign(e)
        out.append(((k if k<n//2 else k-n)+d)/n)
    return sorted(out)

def seq_newton(x,w,count):
    n=len(x); xr=x.copy(); out=[]; amps=[]
    nn=np.arange(n)
    for _ in range(count):
        mag=np.abs(np.fft.fft(xr*w)); k=int(np.argmax(mag)); k0=k if k<n//2 else k-n
        f=newton_peak(xr,w,k0/n); a=dtft_derivs(xr,w,f,nn)[0]/w.sum()
        out.append(f); amps.append(a); xr=xr-a*np.exp(1j*TWO_PI*np.mod(f*nn,1.0))
    return np.array(out),np.array(amps)

def joint_ml(x,f0,iters=15):
    """Gauss-Newton on rect-window nonlinear LS: params f_k, a_k. centred index. returns f (cyc/sample), converged"""
    n=len(x); m=np.arange(n)-(n-1)/2.0; K=len(f0)
    f=np.array(f0,float).copy()
    def amps_for(f):
        E=np.exp(1j*TWO_PI*np.outer(m,f))
        G=E.conj().T@E; b=E.conj().T@x
        return np.linalg.solve(G,b),E
    a,E=amps_for(f); r=x-E@a; cost=np.vdot(r,r).real
    for it in range(iters):
        D=[]
        for k in range(K): D.append(E[:,k])            # d/dRe a_k
        for k in range(K): D.append(1j*E[:,k])         # d/dIm a_k
        for k in range(K): D.append(1j*TWO_PI*m*a[k]*E[:,k])  # d/df_k
        D=np.array(D).T
        H=np.real(D.conj().T@D); g=np.real(D.conj().T@r)
        step=np.linalg.solve(H,g)
        lam=1.0
        while lam>1e-4:
            fn=f+lam*step[2*K:]; an=a+lam*(step[:K]+1j*step[K:2*K])
            En=np.exp(1j*TWO_PI*np.outer(m,fn)); rn=x-En@an; cn=np.vdot(rn,rn).real
            if cn<=cost: break
            lam/=2
        else:
            break
        f,a,E,r,cost=fn,an,En,rn,cn
        if np.max(np.abs(lam*step[2*K:]))<1e-12/n*n*1e-3: break
    return f,a

def proposed(x,count,w=None):
    n=len(x); w=bh4(n) if w is None else w
    f0,_=seq_newton(x,w,count)
    order=np.argsort(f0); f0=f0[order]
    f,a=joint_ml(x,f0)
    return np.sort(f), np.sort(f0)
