"""Executable specification of the production joint-ml estimator (TS and Rust must reproduce this)."""
import sys; import os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, math
TWO_PI=2*math.pi
def bh4(n):
    k=np.arange(n); a=(0.35875,0.48829,0.14128,0.01168)
    return sum(((-1)**m)*a[m]*np.cos(TWO_PI*m*k/n) for m in range(4))
def frac_phase(f,t):  # angle 2*pi*frac(f*t) with round-to-nearest reduction
    p=f*t; return TWO_PI*(p-np.round(p))
def solve(H,g):
    return np.linalg.solve(H,g)

def newton_peak(r,w,f0,iters=12):
    n=len(r); t=np.arange(n)-(n-1)/2.0; f=f0
    for _ in range(iters):
        ang=-frac_phase(f,t); y=w*r*(np.cos(ang)+1j*np.sin(ang))
        X=y.sum(); X1=(-1j*TWO_PI*t*y).sum(); X2=((-1j*TWO_PI*t)**2*y).sum()
        g1=2*(X.conjugate()*X1).real; g2=2*(X.conjugate()*X2).real+2*abs(X1)**2
        if not (g2<0): break
        step=-g1/g2; lim=0.5/n
        if abs(step)>lim: step=math.copysign(lim,step)
        f+=step
        if abs(step)<1e-13/n: break
    return f

def estimate(x,count,max_iter=20):
    n=len(x); M=1<<int(math.floor(math.log2(n))); wM=bh4(M); wN=bh4(n); t0=np.arange(n)
    r=x.copy(); f0=[]
    for _ in range(count):
        P=np.abs(np.fft.fft(r[:M]*wM))**2; k=int(np.argmax(P)); k0=k if k<M//2 else k-M
        f=newton_peak(r,wN,k0/M)
        ang=-frac_phase(f,t0); a=(wN*r*(np.cos(ang)+1j*np.sin(ang))).sum()/wN.sum()
        ang=frac_phase(f,t0); r=r-a*(np.cos(ang)+1j*np.sin(ang))
        f0.append(f)
    f0=np.sort(np.array(f0)); K=count; m=np.arange(n)-(n-1)/2.0
    def E_of(f):
        ang=frac_phase(f[None,:],m[:,None]); return np.cos(ang)+1j*np.sin(ang)
    E=E_of(f0); G=E.conj().T@E; b=E.conj().T@x
    A=np.block([[G.real,-G.imag],[G.imag,G.real]]); s=solve(A,np.concatenate([b.real,b.imag])); a=s[:K]+1j*s[K:]
    f=f0.copy(); res=x-E@a; cost=float(np.vdot(res,res).real); conv=False; it=0
    for it in range(1,max_iter+1):
        D=np.concatenate([E,1j*E,1j*TWO_PI*m[:,None]*E*a[None,:]/n],axis=1)  # last K cols: d/d(bins)
        H=np.real(D.conj().T@D); g=np.real(D.conj().T@res)
        try: st=solve(H,g)
        except np.linalg.LinAlgError: break
        if not np.all(np.isfinite(st)): break
        lam=1.0; ok=False
        for _ in range(10):
            fn=f+lam*st[2*K:]/n; an=a+lam*(st[:K]+1j*st[K:2*K]); En=E_of(fn); rn=x-En@an; cn=float(np.vdot(rn,rn).real)
            if cn<=cost: ok=True; break
            lam/=2
        if not ok: conv=True; break
        f,a,E,res,cost=fn,an,En,rn,cn
        if np.max(np.abs(lam*st[2*K:]))<1e-12: conv=True; break
    a0=a*np.exp(-1j*TWO_PI*f*(n-1)/2.0)
    o=np.argsort(f)
    return f[o],a0[o],f0[o],it,conv
