//! Block pipeline used by the benchmark scenarios: IQ bytes -> f32, optional full-bandwidth waterfall spectrum, and C
//! independently tuned channels (own NCO, decimating FIR, 4096-point spectrum on the decimated stream).
use crate::conv::{iq_i8_to_f32, iq_u8_to_f32};
use crate::fir::FirStream;
use crate::nco::Nco;
use crate::spectrum::{PowerSpectrum, Window};

pub const SPEC_N: usize = 4096;

pub struct Channel {
    nco: Nco,
    fir: FirStream,
    ps: PowerSpectrum,
    mixed: Vec<f32>,
    dec: Vec<f32>,
    pub db: Vec<f64>,
}
pub struct Pipeline {
    signed: bool,
    block: usize,
    f32buf: Vec<f32>,
    full: Option<(PowerSpectrum, Vec<f64>)>,
    pub chans: Vec<Channel>,
}
impl Pipeline {
    /// `block` complex samples per call. `full`: run a full-rate waterfall spectrum on every block.
    pub fn new(
        signed: bool,
        block: usize,
        n_chan: usize,
        decim: usize,
        full: bool,
        acc64: bool,
    ) -> Self {
        let taps = crate::design_lowpass(16 * decim, 0.45 / decim as f64);
        let chans = (0..n_chan)
            .map(|c| Channel {
                nco: Nco::new(0.0731 + 0.0113 * c as f64),
                fir: FirStream::new(&taps, decim, acc64),
                ps: PowerSpectrum::new(SPEC_N, Window::Hann, false),
                mixed: vec![0.0; 2 * block],
                dec: vec![0.0; 2 * block / decim + 8],
                db: vec![0.0; SPEC_N],
            })
            .collect();
        Pipeline {
            signed,
            block,
            f32buf: vec![0.0; 2 * block],
            full: full.then(|| {
                (
                    PowerSpectrum::new(SPEC_N, Window::Hann, false),
                    vec![0.0; SPEC_N],
                )
            }),
            chans,
        }
    }
    pub fn full_db(&self) -> Option<&[f64]> {
        self.full.as_ref().map(|f| f.1.as_slice())
    }
    /// Processes one block of 2*block bytes; returns the number of spectrum frames computed.
    pub fn process(&mut self, bytes: &[u8]) -> usize {
        let n = self.block;
        let mut frames = 0;
        if self.signed {
            // SAFETY: i8 and u8 have identical size and alignment.
            let s = unsafe { std::slice::from_raw_parts(bytes.as_ptr() as *const i8, bytes.len()) };
            iq_i8_to_f32(&s[..2 * n], &mut self.f32buf);
        } else {
            iq_u8_to_f32(&bytes[..2 * n], &mut self.f32buf);
        }
        if let Some((ps, db)) = &mut self.full {
            frames += ps.accumulate(&self.f32buf, n);
            ps.finish_db(db);
        }
        for ch in &mut self.chans {
            ch.nco.mix_recurrence(&self.f32buf, n, &mut ch.mixed);
            let nd = ch.fir.process(&ch.mixed, n, &mut ch.dec);
            frames += ch.ps.accumulate(&ch.dec, nd);
            ch.ps.finish_db(&mut ch.db);
        }
        frames
    }
}
