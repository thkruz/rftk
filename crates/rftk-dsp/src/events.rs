//! Stream events and the records the pipeline keeps about them (API.md section 2.1 and 2.4). Mirrors the TypeScript
//! `StreamEvent`, `SegmentRecord` and `EndReport` in `@rftk/dsp-types`. Indices are u64: a stream longer than 2^64 samples is
//! outside the supported range, and `Pipeline::push` rejects a frame that would pass it.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KnownLossCause {
    Overrun,
    UsbDrop,
    FileGap,
    RingOverflow,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UnknownLossCause {
    Overrun,
    UsbDrop,
    RingOverflow,
    Unknown,
}

/// Everything that happened immediately before a frame, applied in array order at one boundary.
#[derive(Debug, Clone, PartialEq)]
pub enum StreamEvent {
    /// Exactly `lost_samples` are missing and the sample clock stayed continuous: `start_sample - previous end == lost_samples`.
    LossKnown { lost_samples: u64, cause: KnownLossCause },
    /// Samples are missing, count unknown. The frame's index continues the previous one.
    LossUnknown {
        min_lost_samples: Option<u64>,
        cause: UnknownLossCause,
    },
    /// New epoch. `to_sample` must equal the frame's `start_sample`. Authoritative: the index defines the signal exactly.
    Seek { to_sample: u64, index_authoritative: bool },
    /// Effective from this frame's first sample; `None` = unknown centre.
    Retune { center_frequency_hz: Option<f64> },
    /// A level discontinuity. The hardware settings do not affect the DSP and are not carried.
    GainChange,
    /// Always `ReconfigurationRequired`: build a new pipeline for the new rate.
    RateChange { sample_rate_hz: f64 },
    /// End of stream, on a frame with no samples. An unfinished spectrum is discarded and counted.
    End,
}

impl StreamEvent {
    /// The TypeScript `kind` string.
    pub fn kind(&self) -> &'static str {
        match self {
            StreamEvent::LossKnown { .. } | StreamEvent::LossUnknown { .. } => "loss",
            StreamEvent::Seek { .. } => "seek",
            StreamEvent::Retune { .. } => "retune",
            StreamEvent::GainChange => "gain-change",
            StreamEvent::RateChange { .. } => "rate-change",
            StreamEvent::End => "end",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SegmentReason {
    Start,
    KnownLoss,
    UnknownLoss,
    Seek,
    Retune,
    GainChange,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NcoAnchor {
    /// Re-anchored: phase0 at the segment's first sample.
    Phase0,
    /// Phase is the exact function of the distance from the anchor (R2).
    Index,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Discarded {
    pub spectra: u32,
    pub fft_frames: u32,
    pub window_samples: usize,
    pub input_samples: u64,
}

/// One processing segment: a run of samples between two resets.
#[derive(Debug, Clone, PartialEq)]
pub struct SegmentRecord {
    pub segment: u64,
    pub reason: SegmentReason,
    /// Every event at the opening boundary, in order (the reset happens once).
    pub events: Vec<StreamEvent>,
    pub start_sample: u64,
    pub nco_anchor: NcoAnchor,
    pub center_frequency_hz: Option<f64>,
    /// Input index of the first decimated output of this segment (decimation grid resynchronised).
    pub first_output_sample: u64,
    /// Input index of the first output computed from a full FIR history.
    pub first_valid_output_sample: u64,
    /// `first_sample` of the first non-warmup spectrum; `None` until one is emitted.
    pub first_valid_spectrum_sample: Option<u64>,
    /// What the opening boundary threw away from the previous segment.
    pub discarded: Discarded,
}

/// Result of the end event: the partial-frame policy is `discard` (nothing is invented or zero-padded).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EndReport {
    pub discarded_fft_frames: u32,
    pub discarded_window_samples: usize,
    pub discarded_input_samples: u64,
}

/// Run counters, same names as the TypeScript manifest counters.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Counters {
    pub frames_processed: u64,
    pub samples_processed: u64,
    pub first_sample: Option<u64>,
    pub next_sample: Option<u64>,
    pub discontinuities: u64,
    pub lost_samples_known: u64,
    pub unknown_loss_events: u64,
    pub spectra_emitted: u64,
}
