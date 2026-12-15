//! Streaming FIR low-pass plus decimation on interleaved complex f32.
//!
//! y[n] = sum_k h[k] x[n-k], with zero history before the first sample of a segment. Output m is y[m * D]: the decimation
//! phase is 0 at the first sample of the segment and carries across chunks, so any chunking (including chunks shorter
//! than the filter history) gives bit-identical output: every output sums the same terms in the same order.
//! Default accumulation is f32; `high_precision` accumulates in f64.
pub struct Fir {
    taps32: Vec<f32>,
    taps64: Vec<f64>,
    high_precision: bool,
    decimation: usize,
    hist_len: usize, // taps - 1, in complex samples
    work: Vec<f32>,  // history then input, interleaved
    until_next: usize,
}

impl Fir {
    pub fn new(taps: &[f64], decimation: usize, high_precision: bool, max_block: usize) -> Fir {
        let hist_len = taps.len() - 1;
        Fir {
            taps32: taps.iter().map(|&t| t as f32).collect(),
            taps64: taps.to_vec(),
            high_precision,
            decimation,
            hist_len,
            work: vec![0.0; 2 * (hist_len + max_block)],
            until_next: 0,
        }
    }
    pub fn reset(&mut self) {
        self.reset_until(0);
    }
    /// Zeroes the history; `until_next` is the index in the next input block of the first output (decimation resync).
    pub fn reset_until(&mut self, until_next: usize) {
        self.work[..2 * self.hist_len].fill(0.0);
        self.until_next = until_next;
    }
    pub fn memory_bytes(taps: usize, max_block: usize) -> usize {
        taps * 12 + 4 * 2 * (taps - 1 + max_block)
    }
    /// Filters `n` interleaved samples from `input`, writing decimated outputs to `out`; returns the output count.
    /// `out` must hold at least `n / decimation + 1` samples.
    pub fn process(&mut self, input: &[f32], n: usize, out: &mut [f32]) -> usize {
        let hl = self.hist_len;
        self.work[2 * hl..2 * (hl + n)].copy_from_slice(&input[..2 * n]);
        let nt = hl + 1;
        let mut j = self.until_next;
        let mut m = 0;
        while j < n {
            let base = hl + j; // work index of x[j]
            if self.high_precision {
                let (mut ar, mut ai) = (0.0f64, 0.0f64);
                for k in 0..nt {
                    let h = self.taps64[k];
                    ar += h * self.work[2 * (base - k)] as f64;
                    ai += h * self.work[2 * (base - k) + 1] as f64;
                }
                out[2 * m] = ar as f32;
                out[2 * m + 1] = ai as f32;
            } else {
                let (mut ar, mut ai) = (0.0f32, 0.0f32);
                for k in 0..nt {
                    let h = self.taps32[k];
                    ar += h * self.work[2 * (base - k)];
                    ai += h * self.work[2 * (base - k) + 1];
                }
                out[2 * m] = ar;
                out[2 * m + 1] = ai;
            }
            m += 1;
            j += self.decimation;
        }
        self.until_next = j - n;
        // new history = last `hl` samples of (history + input)
        self.work.copy_within(2 * n..2 * (n + hl), 0);
        m
    }
}
