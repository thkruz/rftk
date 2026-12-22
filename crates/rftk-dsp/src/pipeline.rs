//! The phase 1 chain: convert -> nco-mix -> fir+decimate -> spectrum, with all buffers preallocated in `new`.
use crate::convert::convert;
use crate::error::DspError;
use crate::events::{Counters, Discarded, EndReport, NcoAnchor, SegmentReason, SegmentRecord, StreamEvent};
use crate::fft::RustFft;
use crate::fir::Fir;
use crate::format::Format;
use crate::nco::Nco;
use crate::plan::{validate, Config};
use crate::spectrum::{Spectrum, SpectrumFrame};

pub struct Pipeline {
    format: Format,
    block: usize,
    spectrum_size: usize,
    decimation: u64,
    scratch: Vec<f32>,
    dec_buf: Vec<f32>,
    nco: Nco,
    fir: Fir,
    spectrum: Spectrum,
    taps_len: usize,
    expected_next: Option<u64>,
    segment: u64,
    anchor: u64,
    dec_index: u64,
    centre: Option<f64>,
    seglog: Vec<SegmentRecord>,
    ended: Option<EndReport>,
    counters: Counters,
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
            spectrum_size: c.fft_size,
            decimation: c.decimation as u64,
            scratch: vec![0.0; 2 * b],
            dec_buf: vec![0.0; 2 * (b / c.decimation + 1)],
            nco: Nco::new(c.mix_hz / c.sample_rate_hz, c.mix_phase_cycles),
            fir: Fir::new(&c.taps, c.decimation, c.high_precision_fir, b),
            spectrum: Spectrum::new(fft, c.window, c.averages),
            taps_len: c.taps.len(),
            expected_next: None,
            segment: 0,
            anchor: 0,
            dec_index: 0,
            centre: None,
            seglog: Vec::new(),
            ended: None,
            counters: Counters::default(),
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
    /// Wire format of the next frames. Only `process`/`push` read it (sample count and conversion), and the conversion runs
    /// before the mixer, so filter, decimation, NCO and spectrum state carry across the change untouched. Call between frames.
    pub fn set_format(&mut self, format: Format) {
        self.format = format;
    }
    pub fn format(&self) -> Format {
        self.format
    }
    pub fn nco_phase(&self) -> f64 {
        self.nco.phase()
    }
    /// Sets the RF centre of the stream (TypeScript `IqStreamInfo.centerFrequencyHz`; `None` = unknown, the default). Call
    /// before the first frame: later changes come from `Retune` events.
    pub fn set_center_frequency_hz(&mut self, centre: Option<f64>) {
        self.centre = centre;
    }
    /// Segment log: one record per reset, in order.
    pub fn segments(&self) -> &[SegmentRecord] {
        &self.seglog
    }
    /// Set once an `End` event has been processed.
    pub fn end_report(&self) -> Option<EndReport> {
        self.ended
    }
    pub fn counters(&self) -> Counters {
        self.counters
    }
    pub fn segment(&self) -> u64 {
        self.segment
    }
    /// Decimated interleaved IQ captured so far (empty unless `capture_decimated`).
    pub fn captured(&self) -> &[f32] {
        self.captured.as_deref().unwrap_or(&[])
    }
    /// Moves the captured decimated IQ into `dst` (replacing its contents) and leaves the capture empty, so a streaming
    /// caller holds only what arrived since its last call. Returns the number of floats moved.
    pub fn take_captured(&mut self, dst: &mut Vec<f32>) -> usize {
        dst.clear();
        if let Some(c) = self.captured.as_mut() {
            dst.extend_from_slice(c);
            c.clear();
        }
        dst.len()
    }
    pub fn take_outputs(&mut self) -> Vec<SpectrumFrame> {
        std::mem::take(&mut self.outputs)
    }

    /// What a reset throws away right now.
    fn discard_pending(&self) -> Discarded {
        let (frames, fill) = self.spectrum.pending();
        let open = frames > 0 || fill > 0;
        let pend_dec = frames as u64 * self.spectrum_size as u64 + fill as u64;
        let first_out = self.seglog.last().map_or(0, |s| s.first_output_sample);
        let first_input = first_out.saturating_add(self.dec_index.saturating_sub(pend_dec).saturating_mul(self.decimation));
        Discarded {
            spectra: open as u32,
            fft_frames: frames,
            window_samples: fill,
            input_samples: match (open, self.expected_next) {
                (true, Some(e)) => e.saturating_sub(first_input),
                _ => 0,
            },
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn open_segment(
        &mut self,
        reason: SegmentReason,
        events: &[StreamEvent],
        start: u64,
        reanchor: bool,
        centre: Option<f64>,
        d: Discarded,
    ) {
        let dec = self.decimation;
        if reason != SegmentReason::Start {
            self.segment += 1;
        }
        if reanchor {
            self.anchor = start;
            self.nco.reset();
        } else {
            // R2: exact function of the distance from the anchor.
            self.nco.set_offset(start as i128 - self.anchor as i128);
        }
        // R1: decimation phase 0 at the anchor, so the first output of this segment is the next grid index at or after start.
        let since = start.wrapping_sub(self.anchor);
        let until = (dec - since % dec) % dec;
        self.fir.reset_until(until as usize);
        self.spectrum.reset();
        self.dec_index = 0;
        let first_out = start.saturating_add(until);
        let warm = start.saturating_add(self.taps_len as u64 - 1);
        let first_valid = if warm <= first_out {
            first_out
        } else {
            first_out.saturating_add((warm - first_out).div_ceil(dec) * dec)
        };
        self.seglog.push(SegmentRecord {
            segment: self.segment,
            reason,
            events: events.to_vec(),
            start_sample: start,
            nco_anchor: if reanchor { NcoAnchor::Phase0 } else { NcoAnchor::Index },
            center_frequency_hz: centre,
            first_output_sample: first_out,
            first_valid_output_sample: first_valid,
            first_valid_spectrum_sample: None,
            discarded: d,
        });
    }

    /// Processes one wire frame whose first sample has stream index `start_sample`, with no events. A frame that does not
    /// start where the previous ended is an unexplained gap: an inferred unknown loss (state re-anchored, new segment).
    pub fn process(&mut self, bytes: &[u8], start_sample: u64) -> Result<ProcessInfo, DspError> {
        self.push(bytes, start_sample, &[])
    }

    /// Processes one wire frame with the events that happened immediately before it (API.md 2.1 and 2.4); same semantics
    /// as the TypeScript `Pipeline.push`. The end of a stream is a frame with no bytes and exactly `[StreamEvent::End]`.
    /// A rejected frame (malformed, inconsistent event, rate change) leaves every state untouched.
    pub fn push(&mut self, bytes: &[u8], start_sample: u64, events: &[StreamEvent]) -> Result<ProcessInfo, DspError> {
        if self.ended.is_some() {
            return Err(DspError::SourceFailed("frame after the end event".into()));
        }
        let end_only = bytes.is_empty() && events.len() == 1 && events[0] == StreamEvent::End;
        let count = if end_only { 0 } else { self.format.sample_count(bytes.len())? };
        let end = start_sample
            .checked_add(count as u64)
            .ok_or_else(|| DspError::MalformedFrame("sample index overflows u64".into()))?;

        let mut reanchor = false;
        let mut reason: Option<SegmentReason> = None;
        let (mut lost_now, mut unknown_now) = (0u64, 0u64);
        let mut centre = self.centre;
        let want = |r: SegmentReason, reason: &mut Option<SegmentReason>| {
            let rank = |x: SegmentReason| match x {
                SegmentReason::Start | SegmentReason::GainChange => 0,
                SegmentReason::KnownLoss => 1,
                SegmentReason::Seek => 2,
                SegmentReason::Retune => 3,
                SegmentReason::UnknownLoss => 4,
            };
            if reason.is_none_or(|c| rank(r) > rank(c)) {
                *reason = Some(r);
            }
        };
        for e in events {
            match e {
                StreamEvent::RateChange { .. } => {
                    return Err(DspError::ReconfigurationRequired(
                        "sample rate changed; compile a new pipeline".into(),
                    ))
                }
                StreamEvent::End => {}
                StreamEvent::LossKnown { lost_samples, .. } => {
                    if let Some(prev) = self.expected_next {
                        if start_sample.checked_sub(prev) != Some(*lost_samples) {
                            return Err(DspError::MalformedFrame(
                                "known loss count disagrees with the frame start index".into(),
                            ));
                        }
                    }
                    lost_now = lost_now.saturating_add(*lost_samples);
                    want(SegmentReason::KnownLoss, &mut reason);
                }
                StreamEvent::LossUnknown { .. } => {
                    unknown_now += 1;
                    reanchor = true;
                    want(SegmentReason::UnknownLoss, &mut reason);
                }
                StreamEvent::Seek {
                    to_sample,
                    index_authoritative,
                } => {
                    if *to_sample != start_sample {
                        return Err(DspError::MalformedFrame("seek to_sample must equal the frame start_sample".into()));
                    }
                    if !index_authoritative {
                        reanchor = true;
                    }
                    want(SegmentReason::Seek, &mut reason);
                }
                StreamEvent::Retune { center_frequency_hz } => {
                    reanchor = true;
                    centre = *center_frequency_hz;
                    want(SegmentReason::Retune, &mut reason);
                }
                StreamEvent::GainChange => want(SegmentReason::GainChange, &mut reason),
            }
        }
        if end_only {
            let d = self.discard_pending();
            self.ended = Some(EndReport {
                discarded_fft_frames: d.fft_frames,
                discarded_window_samples: d.window_samples,
                discarded_input_samples: d.input_samples,
            });
            return Ok(ProcessInfo {
                discontinuity: false,
                segment: self.segment,
            });
        }
        if let Some(e) = self.expected_next {
            if reason.is_none() && start_sample != e {
                unknown_now += 1; // inferred: nobody explained the jump (also a backward jump without a seek)
                reanchor = true;
                reason = Some(SegmentReason::UnknownLoss);
            }
        }
        let boundary = self.expected_next.is_some() && reason.is_some();
        if self.expected_next.is_none() {
            let c = self.centre;
            self.open_segment(SegmentReason::Start, &[], start_sample, true, c, Discarded::default());
            self.counters.first_sample = Some(start_sample);
        } else if let (true, Some(r)) = (boundary, reason) {
            let d = self.discard_pending();
            self.counters.lost_samples_known = self.counters.lost_samples_known.saturating_add(lost_now);
            self.counters.unknown_loss_events += unknown_now;
            self.centre = centre;
            self.counters.discontinuities += 1;
            self.open_segment(r, events, start_sample, reanchor, centre, d);
        }
        self.expected_next = Some(end);
        self.counters.next_sample = Some(end);
        self.counters.frames_processed += 1;
        self.counters.samples_processed += count as u64;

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
            let (seg_no, dec, centre) = (self.segment, self.decimation, self.centre);
            let seg = self.seglog.last_mut().expect("segment open");
            let outs = &mut self.outputs;
            let emitted = &mut self.counters.spectra_emitted;
            self.spectrum.push(&self.dec_buf, m, self.dec_index, |frames, first, last, dbfs| {
                *emitted += 1;
                let first_s = seg.first_output_sample + first * dec;
                let warmup = first_s < seg.first_valid_output_sample;
                if !warmup && seg.first_valid_spectrum_sample.is_none() {
                    seg.first_valid_spectrum_sample = Some(first_s);
                }
                outs.push(SpectrumFrame {
                    segment: seg_no,
                    first_sample: first_s,
                    last_sample: seg.first_output_sample + last * dec,
                    frames_averaged: frames,
                    warmup,
                    center_frequency_hz: centre,
                    dbfs,
                });
            });
            self.dec_index += m as u64;
            done += n;
        }
        Ok(ProcessInfo {
            discontinuity: boundary,
            segment: self.segment,
        })
    }
}
