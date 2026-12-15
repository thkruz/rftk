//! The phase 1 chain: convert -> nco-mix -> fir+decimate -> spectrum, with all buffers preallocated in `new`.
use crate::convert::convert;
use crate::error::DspError;
use crate::fft::RustFft;
use crate::fir::Fir;
use crate::format::Format;
use crate::nco::Nco;
use crate::plan::{validate, Config};
use crate::spectrum::{Spectrum, SpectrumFrame};

pub struct Pipeline {
    format: Format,
    block: usize,
    decimation: u64,
    scratch: Vec<f32>,
    dec_buf: Vec<f32>,
    nco: Nco,
    fir: Fir,
    spectrum: Spectrum,
    expected_next: Option<u64>,
    segment: u64,
    segment_start: u64,
    local_index: u64,
    dec_index: u64,
    outputs: Vec<SpectrumFrame>,
    captured: Option<Vec<f32>>,
    memory: usize,
}

/// Result of one `process` call.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProcessInfo {
    /// The frame did not continue the previous one; all stateful blocks were reset and a new segment began.
    pub discontinuity: bool,
    pub segment: u64,
}

impl Pipeline {
    pub fn memory_estimate(c: &Config) -> usize {
        let b = c.block_samples;
        8 * b + 8 * (b / c.decimation.max(1) + 1) + Fir::memory_bytes(c.taps.len().max(1), b) + Spectrum::memory_bytes(c.fft_size)
    }

    pub fn new(c: &Config) -> Result<Pipeline, DspError> {
        let memory = validate(c)?;
        let b = c.block_samples;
        let fft = Box::new(RustFft::new(c.fft_size));
        Ok(Pipeline {
            format: c.format,
            block: b,
            decimation: c.decimation as u64,
            scratch: vec![0.0; 2 * b],
            dec_buf: vec![0.0; 2 * (b / c.decimation + 1)],
            nco: Nco::new(c.mix_hz / c.sample_rate_hz, c.mix_phase_cycles),
            fir: Fir::new(&c.taps, c.decimation, c.high_precision_fir, b),
            spectrum: Spectrum::new(fft, c.window, c.averages),
            expected_next: None,
            segment: 0,
            segment_start: 0,
            local_index: 0,
            dec_index: 0,
            outputs: Vec::new(),
            captured: if c.capture_decimated { Some(Vec::new()) } else { None },
            memory,
        })
    }

    pub fn memory_bytes(&self) -> usize {
        self.memory
    }
    pub fn fft_backend(&self) -> (&'static str, &'static str) {
        self.spectrum.fft_name()
    }
    pub fn nco_phase(&self) -> f64 {
        self.nco.phase()
    }
    pub fn segment(&self) -> u64 {
        self.segment
    }
    /// Decimated interleaved IQ captured so far (empty unless `capture_decimated`).
    pub fn captured(&self) -> &[f32] {
        self.captured.as_deref().unwrap_or(&[])
    }
    pub fn take_outputs(&mut self) -> Vec<SpectrumFrame> {
        std::mem::take(&mut self.outputs)
    }

    fn reset_state(&mut self) {
        self.nco.reset();
        self.fir.reset();
        self.spectrum.reset();
        self.local_index = 0;
        self.dec_index = 0;
    }

    /// Processes one wire frame whose first sample has stream index `start_sample`.
    /// A frame that does not start where the previous ended is a discontinuity: state is reset, nothing is carried across
    /// it and a new segment starts (no spectrum spans a gap). Malformed frames are rejected before any state changes.
    pub fn process(&mut self, bytes: &[u8], start_sample: u64) -> Result<ProcessInfo, DspError> {
        let count = self.format.sample_count(bytes.len())?;
        let end = start_sample
            .checked_add(count as u64)
            .ok_or_else(|| DspError::MalformedFrame("sample index overflows u64".into()))?;
        let mut disc = false;
        if let Some(e) = self.expected_next {
            if e != start_sample {
                disc = true;
                self.reset_state();
                self.segment += 1;
                self.segment_start = start_sample;
            }
        } else {
            self.segment_start = start_sample;
        }
        self.expected_next = Some(end);

        let bps = self.format.bytes_per_sample();
        let mut done = 0usize;
        while done < count {
            let n = (count - done).min(self.block);
            convert(self.format, &bytes[done * bps..(done + n) * bps], &mut self.scratch[..2 * n]);
            self.nco.mix(&mut self.scratch, n);
            let m = self.fir.process(&self.scratch, n, &mut self.dec_buf);
            if let Some(c) = self.captured.as_mut() {
                c.extend_from_slice(&self.dec_buf[..2 * m]);
            }
            let (seg, seg_start, dec) = (self.segment, self.segment_start, self.decimation);
            let outs = &mut self.outputs;
            self.spectrum.push(&self.dec_buf, m, self.dec_index, |frames, first, last, dbfs| {
                outs.push(SpectrumFrame {
                    segment: seg,
                    first_sample: seg_start + first * dec,
                    last_sample: seg_start + last * dec,
                    frames_averaged: frames,
                    dbfs,
                });
            });
            self.dec_index += m as u64;
            self.local_index += n as u64;
            done += n;
        }
        Ok(ProcessInfo {
            discontinuity: disc,
            segment: self.segment,
        })
    }
}
