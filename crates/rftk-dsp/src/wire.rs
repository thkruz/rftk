//! Fixed-width wire codec for the WASM and Node wrappers: stream events in, segment records, counters and the end report out.
//! Everything is little-endian u64 words so a host can view it as a `BigUint64Array`; f64 values travel as their IEEE bits.
//! The TypeScript side of the same layout lives in `packages/dsp-wasm/src/wire.ts`; the word positions here are the contract.
use crate::error::DspError;
use crate::events::{Counters, EndReport, KnownLossCause, NcoAnchor, SegmentReason, SegmentRecord, StreamEvent, UnknownLossCause};

/// Words per encoded event: `[kind, a, b, c]`.
pub const EVENT_WORDS: usize = 4;
/// Words per encoded segment record.
pub const SEGMENT_WORDS: usize = 32;
/// Event kinds listed inside one segment record.
pub const SEGMENT_MAX_EVENTS: usize = 16;
pub const COUNTER_WORDS: usize = 10;
pub const END_WORDS: usize = 4;
/// Words per spectrum meta: segment, firstSample, lastSample, framesAveraged, bins, warmup, hasCentre, centreBits.
pub const SPECTRUM_META_WORDS: usize = 8;
/// A frame carries at most this many events (the pipeline never sees more than a handful at one boundary).
pub const MAX_EVENTS: usize = 64;

pub const KIND_LOSS_KNOWN: u64 = 0;
pub const KIND_LOSS_UNKNOWN: u64 = 1;
pub const KIND_SEEK: u64 = 2;
pub const KIND_RETUNE: u64 = 3;
pub const KIND_GAIN_CHANGE: u64 = 4;
pub const KIND_RATE_CHANGE: u64 = 5;
pub const KIND_END: u64 = 6;

fn bad(m: impl Into<String>) -> DspError {
    DspError::MalformedFrame(m.into())
}

/// Decodes `bytes` (a whole number of 32-byte events) into events.
pub fn decode_events(bytes: &[u8]) -> Result<Vec<StreamEvent>, DspError> {
    if !bytes.len().is_multiple_of(EVENT_WORDS * 8) {
        return Err(bad("event buffer is not a whole number of events"));
    }
    let n = bytes.len() / (EVENT_WORDS * 8);
    if n > MAX_EVENTS {
        return Err(DspError::ResourceLimitExceeded(format!(
            "{n} events in one frame; the limit is {MAX_EVENTS}"
        )));
    }
    let word = |i: usize| u64::from_le_bytes(bytes[i * 8..i * 8 + 8].try_into().unwrap());
    let mut out = Vec::with_capacity(n);
    for e in 0..n {
        let (k, a, b, c) = (word(e * 4), word(e * 4 + 1), word(e * 4 + 2), word(e * 4 + 3));
        out.push(match k {
            KIND_LOSS_KNOWN => StreamEvent::LossKnown {
                lost_samples: a,
                cause: match b {
                    0 => KnownLossCause::Overrun,
                    1 => KnownLossCause::UsbDrop,
                    2 => KnownLossCause::FileGap,
                    3 => KnownLossCause::RingOverflow,
                    _ => return Err(bad("unknown loss cause code")),
                },
            },
            KIND_LOSS_UNKNOWN => StreamEvent::LossUnknown {
                min_lost_samples: match b {
                    0 => None,
                    1 => Some(c),
                    _ => return Err(bad("bad min-lost flag")),
                },
                cause: match a {
                    0 => UnknownLossCause::Overrun,
                    1 => UnknownLossCause::UsbDrop,
                    2 => UnknownLossCause::RingOverflow,
                    3 => UnknownLossCause::Unknown,
                    _ => return Err(bad("unknown loss cause code")),
                },
            },
            KIND_SEEK => StreamEvent::Seek {
                to_sample: a,
                index_authoritative: match b {
                    0 => false,
                    1 => true,
                    _ => return Err(bad("bad authoritative flag")),
                },
            },
            KIND_RETUNE => StreamEvent::Retune {
                center_frequency_hz: match a {
                    0 => None,
                    1 => Some(f64::from_bits(b)),
                    _ => return Err(bad("bad centre flag")),
                },
            },
            KIND_GAIN_CHANGE => StreamEvent::GainChange,
            KIND_RATE_CHANGE => StreamEvent::RateChange {
                sample_rate_hz: f64::from_bits(a),
            },
            KIND_END => StreamEvent::End,
            _ => return Err(bad("unknown event kind code")),
        });
    }
    Ok(out)
}

/// Encodes events (used by tests and by hosts written in Rust).
pub fn encode_events(events: &[StreamEvent]) -> Vec<u8> {
    let mut w: Vec<u64> = Vec::with_capacity(events.len() * EVENT_WORDS);
    for e in events {
        match e {
            StreamEvent::LossKnown { lost_samples, cause } => {
                let c = match cause {
                    KnownLossCause::Overrun => 0,
                    KnownLossCause::UsbDrop => 1,
                    KnownLossCause::FileGap => 2,
                    KnownLossCause::RingOverflow => 3,
                };
                w.extend([KIND_LOSS_KNOWN, *lost_samples, c, 0]);
            }
            StreamEvent::LossUnknown { min_lost_samples, cause } => {
                let c = match cause {
                    UnknownLossCause::Overrun => 0,
                    UnknownLossCause::UsbDrop => 1,
                    UnknownLossCause::RingOverflow => 2,
                    UnknownLossCause::Unknown => 3,
                };
                w.extend([
                    KIND_LOSS_UNKNOWN,
                    c,
                    min_lost_samples.is_some() as u64,
                    min_lost_samples.unwrap_or(0),
                ]);
            }
            StreamEvent::Seek {
                to_sample,
                index_authoritative,
            } => w.extend([KIND_SEEK, *to_sample, *index_authoritative as u64, 0]),
            StreamEvent::Retune { center_frequency_hz } => w.extend([
                KIND_RETUNE,
                center_frequency_hz.is_some() as u64,
                center_frequency_hz.unwrap_or(0.0).to_bits(),
                0,
            ]),
            StreamEvent::GainChange => w.extend([KIND_GAIN_CHANGE, 0, 0, 0]),
            StreamEvent::RateChange { sample_rate_hz } => w.extend([KIND_RATE_CHANGE, sample_rate_hz.to_bits(), 0, 0]),
            StreamEvent::End => w.extend([KIND_END, 0, 0, 0]),
        }
    }
    w.iter().flat_map(|x| x.to_le_bytes()).collect()
}

fn kind_code(e: &StreamEvent) -> u64 {
    match e {
        StreamEvent::LossKnown { .. } => KIND_LOSS_KNOWN,
        StreamEvent::LossUnknown { .. } => KIND_LOSS_UNKNOWN,
        StreamEvent::Seek { .. } => KIND_SEEK,
        StreamEvent::Retune { .. } => KIND_RETUNE,
        StreamEvent::GainChange => KIND_GAIN_CHANGE,
        StreamEvent::RateChange { .. } => KIND_RATE_CHANGE,
        StreamEvent::End => KIND_END,
    }
}

/// Segment record words: segment, reason(0 start,1 known-loss,2 unknown-loss,3 seek,4 retune,5 gain-change), startSample,
/// anchor(0 phase0,1 index), hasCentre, centreBits, firstOutput, firstValidOutput, hasFirstValidSpectrum, firstValidSpectrum,
/// discarded spectra, fftFrames, windowSamples, inputSamples, event count, then up to 16 event kind codes (rest zero).
pub fn encode_segment(s: &SegmentRecord) -> [u64; SEGMENT_WORDS] {
    let mut w = [0u64; SEGMENT_WORDS];
    w[0] = s.segment;
    w[1] = match s.reason {
        SegmentReason::Start => 0,
        SegmentReason::KnownLoss => 1,
        SegmentReason::UnknownLoss => 2,
        SegmentReason::Seek => 3,
        SegmentReason::Retune => 4,
        SegmentReason::GainChange => 5,
    };
    w[2] = s.start_sample;
    w[3] = matches!(s.nco_anchor, NcoAnchor::Index) as u64;
    w[4] = s.center_frequency_hz.is_some() as u64;
    w[5] = s.center_frequency_hz.unwrap_or(0.0).to_bits();
    w[6] = s.first_output_sample;
    w[7] = s.first_valid_output_sample;
    w[8] = s.first_valid_spectrum_sample.is_some() as u64;
    w[9] = s.first_valid_spectrum_sample.unwrap_or(0);
    w[10] = s.discarded.spectra as u64;
    w[11] = s.discarded.fft_frames as u64;
    w[12] = s.discarded.window_samples as u64;
    w[13] = s.discarded.input_samples;
    w[14] = s.events.len() as u64;
    for (i, e) in s.events.iter().take(SEGMENT_MAX_EVENTS).enumerate() {
        w[15 + i] = kind_code(e);
    }
    w
}

/// Counter words: framesProcessed, samplesProcessed, hasFirst, firstSample, hasNext, nextSample, discontinuities,
/// lostSamplesKnown, unknownLossEvents, spectraEmitted.
pub fn encode_counters(c: &Counters) -> [u64; COUNTER_WORDS] {
    [
        c.frames_processed,
        c.samples_processed,
        c.first_sample.is_some() as u64,
        c.first_sample.unwrap_or(0),
        c.next_sample.is_some() as u64,
        c.next_sample.unwrap_or(0),
        c.discontinuities,
        c.lost_samples_known,
        c.unknown_loss_events,
        c.spectra_emitted,
    ]
}

/// End report words: present, discardedFftFrames, discardedWindowSamples, discardedInputSamples.
pub fn encode_end(r: Option<EndReport>) -> [u64; END_WORDS] {
    match r {
        None => [0; END_WORDS],
        Some(r) => [
            1,
            r.discarded_fft_frames as u64,
            r.discarded_window_samples as u64,
            r.discarded_input_samples,
        ],
    }
}

pub fn words_to_bytes(w: &[u64]) -> Vec<u8> {
    w.iter().flat_map(|x| x.to_le_bytes()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn events_round_trip_every_kind() {
        let e = vec![
            StreamEvent::LossKnown {
                lost_samples: u64::MAX - 3,
                cause: KnownLossCause::FileGap,
            },
            StreamEvent::LossUnknown {
                min_lost_samples: Some(7),
                cause: UnknownLossCause::UsbDrop,
            },
            StreamEvent::LossUnknown {
                min_lost_samples: None,
                cause: UnknownLossCause::Unknown,
            },
            StreamEvent::Seek {
                to_sample: 1 << 60,
                index_authoritative: true,
            },
            StreamEvent::Retune {
                center_frequency_hz: Some(101.5e6),
            },
            StreamEvent::Retune { center_frequency_hz: None },
            StreamEvent::GainChange,
            StreamEvent::RateChange { sample_rate_hz: 96000.0 },
            StreamEvent::End,
        ];
        assert_eq!(decode_events(&encode_events(&e)).unwrap(), e);
    }

    #[test]
    fn malformed_event_buffers_are_rejected() {
        assert!(decode_events(&[0u8; 31]).is_err());
        assert!(decode_events(&words_to_bytes(&[99, 0, 0, 0])).is_err());
        assert!(decode_events(&words_to_bytes(&[KIND_LOSS_KNOWN, 1, 9, 0])).is_err());
        assert!(decode_events(&words_to_bytes(&[KIND_SEEK, 1, 2, 0])).is_err());
        assert!(decode_events(&vec![0u8; (MAX_EVENTS + 1) * 32]).is_err());
    }
}
