import json, numpy as np, math
import os
FX=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','fixtures')
M=json.load(open(FX+'/manifest.json'))
FS=M['sample_rate_hz']
def load(name,fmt):
    b=open(f'{FX}/data/{name}.{fmt}','rb').read()
    if fmt=='cf32': a=np.frombuffer(b,'<f4').astype(np.float64)
    elif fmt=='cs16': a=np.frombuffer(b,'<i2')/32768.0
    elif fmt=='cs8': a=np.frombuffer(b,'<i1')/128.0
    else: a=(np.frombuffer(b,'u1')-127.5)/127.5
    return a[0::2]+1j*a[1::2]
def expect(name,fmt='cf32'):
    return M['fixtures'][name]['expect'][fmt]['tone_freqs_hz']
def bh4(n):
    k=np.arange(n); a=(0.35875,0.48829,0.14128,0.01168)
    return sum(((-1)**m)*a[m]*np.cos(2*np.pi*m*k/n) for m in range(4))
