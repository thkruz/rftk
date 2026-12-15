import sys; import os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, math
TWO_PI=2*np.pi
from load import bh4

def dtft_derivs(x,w,f,nn):
    ph=np.exp(-1j*TWO_PI*np.mod(f*nn,1.0))
    y=w*x*ph if w is not None else x*ph
    X=y.sum(); X1=(-1j*TWO_PI*nn*y).sum(); X2=((-1j*TWO_PI*nn)**2*y).sum()
    return X,X1,X2

def newton_peak(x,w,f0,iters=12):
    n=len(x); nn=np.arange(n)-(n-1)/2.0   # centred index: decouples freq from phase
    # note phase factor from centring changes only the phase of X, not |X|
    f=f0
    for _ in range(iters):
        X,X1,X2=dtft_derivs(x,w,f,nn)
        g1=2*np.real(np.conj(X)*X1); g2=2*np.real(np.conj(X)*X2)+2*abs(X1)**2
        if g2>=0: break
        step=-g1/g2
        step=max(-0.5/n,min(0.5/n,step))*1.0 if abs(step)>0.5/n else step
        f+=step
        if abs(step)<1e-13/ n: break
    return f

def centroid_est(x,w,count,enbw_unused=None):
    n=len(x); p=np.abs(np.fft.fft(x*w))**2
    taken=np.zeros(n,bool); peaks=[]
    for _ in range(count):
        q=np.where(taken,-1,p); kp=int(np.argmax(q))
        for d in range(-6,7): taken[(kp+d)%n]=True
        peaks.append(kp)
    circ=lambda a,b:min(abs(a-b)%n,n-abs(a-b)%n)
    out=[]
    for kp in peaks:
        mine=lambda k:all(circ(k,q)>=circ(k,kp) or q==kp for q in peaks)
        c=kp
        for _ in range(2):
            c0=int(round(c)); s=ws=0.0
            for d in range(-4,5):
                k=(c0+d)%n
                if not mine(k): continue
                s+=p[k]; ws+=d*p[k]
            c=c0+ws/s
        kn=c%n; k0=int(round(kn))
        kk=k0 if k0<n//2 else k0-n
        out.append((kk+(kn-k0))/n)
    return sorted(out)

def refined_peak(x,w,count,sub=True,exclude=8):
    """sequential: strongest bin -> Newton on windowed DTFT -> (optionally subtract LS amplitude) -> next"""
    n=len(x); xr=x.copy(); out=[]
    nn=np.arange(n)
    for _ in range(count):
        mag=np.abs(np.fft.fft(xr*w)); k=int(np.argmax(mag))
        k0=k if k<n//2 else k-n
        f=newton_peak(xr,w,k0/n)
        a=dtft_derivs(xr,w,f,np.arange(n))[0]/w.sum()
        out.append(f)
        if sub: xr=xr-a*np.exp(1j*TWO_PI*np.mod(f*nn,1.0))
        else:
            pass
    return sorted(out)

def jacobsen_bh4(x,w,count):
    n=len(x); X=np.fft.fft(x*w); p=np.abs(X); out=[]
    taken=np.zeros(n,bool)
    for _ in range(count):
        q=np.where(taken,-1,p); k=int(np.argmax(q))
        for d in range(-6,7): taken[(k+d)%n]=True
        a,b,c=X[(k-1)%n],X[k],X[(k+1)%n]
        d=np.real((a-c)/(2*b-a-c))
        out.append(((k if k<n//2 else k-n)+d)/n)
    return sorted(out)
