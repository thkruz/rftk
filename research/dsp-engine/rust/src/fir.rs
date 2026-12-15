//! Streaming FIR with real taps on interleaved complex f32, with decimation (outputs are computed only at every M-th input,
//! which is the cost of a polyphase decimator). Doubled circular buffer so the newest T samples are contiguous.
pub struct FirStream {
    decim: usize,
    t: usize,
    rtaps64: Vec<f64>, // reversed, padded to a multiple of 4 taps
    td32: Vec<f32>,    // reversed taps, each duplicated for the re/im lanes: [c0,c0,c1,c1,...]
    acc64: bool,
    buf: Vec<f32>,
    p: usize,
    ph: usize,
}
impl FirStream {
    /// `acc64 = true` accumulates in f64 like the TS kernel; false uses f32 lanes (fast path).
    pub fn new(taps: &[f64], decim: usize, acc64: bool) -> Self {
        let t0 = taps.len();
        let t = (t0 + 3) & !3;
        let mut rtaps64 = vec![0.0; t];
        for j in 0..t0 {
            rtaps64[t - t0 + j] = taps[t0 - 1 - j];
        }
        let mut td32 = vec![0.0f32; 2 * t];
        for j in 0..t {
            td32[2 * j] = rtaps64[j] as f32;
            td32[2 * j + 1] = rtaps64[j] as f32;
        }
        FirStream {
            decim,
            t,
            rtaps64,
            td32,
            acc64,
            buf: vec![0.0; 4 * t],
            p: 0,
            ph: 0,
        }
    }
    pub fn reset(&mut self) {
        self.buf.fill(0.0);
        self.p = 0;
        self.ph = 0;
    }
    /// Returns complex outputs written. Output n is at input index n*decim (matches lfilter()[::decim]).
    pub fn process(&mut self, src: &[f32], n_in: usize, dst: &mut [f32]) -> usize {
        let t = self.t;
        let mut p = self.p;
        let mut ph = self.ph;
        let mut o = 0;
        for i in 0..n_in {
            p = if p + 1 == t { 0 } else { p + 1 };
            let re = src[2 * i];
            let im = src[2 * i + 1];
            self.buf[2 * p] = re;
            self.buf[2 * p + 1] = im;
            self.buf[2 * (p + t)] = re;
            self.buf[2 * (p + t) + 1] = im;
            if ph == 0 {
                let base = 2 * (p + 1);
                let (r, im) = if self.acc64 {
                    self.dot64(base)
                } else {
                    self.dot32(base)
                };
                dst[2 * o] = r;
                dst[2 * o + 1] = im;
                o += 1;
            }
            ph = if ph + 1 == self.decim { 0 } else { ph + 1 };
        }
        self.p = p;
        self.ph = ph;
        o
    }
    #[inline(always)]
    fn dot64(&self, base: usize) -> (f32, f32) {
        let b = &self.buf[base..base + 2 * self.t];
        let (mut sr0, mut si0, mut sr1, mut si1) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
        for (x, c) in b.chunks_exact(8).zip(self.rtaps64.chunks_exact(4)) {
            sr0 += c[0] * x[0] as f64 + c[2] * x[4] as f64;
            si0 += c[0] * x[1] as f64 + c[2] * x[5] as f64;
            sr1 += c[1] * x[2] as f64 + c[3] * x[6] as f64;
            si1 += c[1] * x[3] as f64 + c[3] * x[7] as f64;
        }
        ((sr0 + sr1) as f32, (si0 + si1) as f32)
    }
    #[inline(always)]
    fn dot32(&self, base: usize) -> (f32, f32) {
        let b = &self.buf[base..base + 2 * self.t];
        let mut a = [0.0f32; 8];
        for (x, c) in b.chunks_exact(8).zip(self.td32.chunks_exact(8)) {
            for k in 0..8 {
                a[k] += x[k] * c[k];
            }
        }
        (a[0] + a[2] + a[4] + a[6], a[1] + a[3] + a[5] + a[7])
    }
}
