//! Discontinuity matrix runner: `conformance/dsp/discontinuity-cases.json` (rftk-dsp-discontinuity/1) plus the hand-derived
//! rows of `packages/iq-sources/test/discontinuity.test.ts`. Check names are the TypeScript test titles, keyed by case id, so
//! the two matrices line up one to one. Every expected value comes from the Python model, never from rftk output.
use crate::conformance::Check;
use crate::events::{Discarded, KnownLossCause, NcoAnchor, SegmentReason, StreamEvent, UnknownLossCause};
use crate::format::Format;
use crate::pipeline::Pipeline;
use crate::plan::Config;
use crate::window::Window;
use serde_json::Value;

pub const N_COUNTERS: &str = "counters match: loss known and unknown, discontinuities, index range";
pub const N_SEGMENTS: &str = "segments: one per boundary, anchoring, first output, first valid output and discards";
pub const N_SPECTRA: &str = "spectra: only whole in-segment windows, power, warmup flag and the centre they were measured at";
pub const N_DECIMATED: &str = "decimated samples equal the model: NCO phase is index-anchored or re-anchored exactly as the rules say";
pub const N_END: &str = "end: the declared partial-frame policy discards the unfinished window and counts it";
pub const N_FILE: &str = "the case file has both the small and the beyond-2^53 variants";

pub struct Report {
    pub checks: Vec<Check>,
    /// Every check id the matrix defines, as `case :: name`. A defined id with no result is `missing`.
    pub expected: Vec<String>,
}

impl Report {
    pub fn id(c: &Check) -> String {
        format!("{} :: {}", c.case, c.name)
    }
    pub fn passed(&self) -> usize {
        self.checks
            .iter()
            .filter(|c| c.pass && self.expected.contains(&Self::id(c)))
            .count()
    }
    pub fn failed(&self) -> usize {
        self.checks.iter().filter(|c| !c.pass).count()
    }
    pub fn missing(&self) -> usize {
        self.expected
            .iter()
            .filter(|e| !self.checks.iter().any(|c| &Self::id(c) == *e))
            .count()
    }
}

fn big(v: &Value) -> u64 {
    if let Some(o) = v.get("$bigint") {
        o.as_str().expect("bigint string").parse().expect("u64")
    } else {
        v.as_u64().unwrap_or_else(|| panic!("integer expected, got {v}"))
    }
}
fn opt_big(v: &Value) -> Option<u64> {
    if v.is_null() {
        None
    } else {
        Some(big(v))
    }
}

fn event(e: &Value) -> StreamEvent {
    match (e["kind"].as_str().unwrap(), e["count"].as_str()) {
        ("loss", Some("known")) => StreamEvent::LossKnown {
            lost_samples: big(&e["lostSamples"]),
            cause: KnownLossCause::FileGap,
        },
        ("loss", _) => StreamEvent::LossUnknown {
            min_lost_samples: None,
            cause: UnknownLossCause::UsbDrop,
        },
        ("seek", _) => StreamEvent::Seek {
            to_sample: big(&e["toSample"]),
            index_authoritative: e["indexAuthoritative"].as_bool().unwrap(),
        },
        ("retune", _) => StreamEvent::Retune {
            center_frequency_hz: e["centerFrequencyHz"].as_f64(),
        },
        ("gain-change", _) => StreamEvent::GainChange,
        (k, _) => panic!("unknown event kind {k}"),
    }
}

struct Graph {
    sample_rate_hz: f64,
    centre: f64,
    mix_hz: f64,
    phase_cycles: f64,
    taps: Vec<f64>,
    decimation: usize,
    fft: usize,
}

fn pipeline(g: &Graph, avg: u32, window: Window) -> Pipeline {
    let mut c = Config::new(Format::Cs16, g.sample_rate_hz, g.taps.clone(), g.decimation, g.fft, window, avg);
    c.mix_hz = g.mix_hz;
    c.mix_phase_cycles = g.phase_cycles;
    c.high_precision_fir = true;
    c.capture_decimated = true;
    let mut p = Pipeline::new(&c).expect("plan");
    p.set_center_frequency_hz(Some(g.centre));
    p
}

fn le16(d: &[i16]) -> Vec<u8> {
    d.iter().flat_map(|v| v.to_le_bytes()).collect()
}

/// First mismatch as a message, or None.
type Res = Result<(), String>;
fn eq<T: PartialEq + std::fmt::Debug>(what: &str, got: T, want: T) -> Res {
    if got == want {
        Ok(())
    } else {
        Err(format!("{what}: got {got:?}, want {want:?}"))
    }
}
fn reason_name(r: SegmentReason) -> &'static str {
    match r {
        SegmentReason::Start => "start",
        SegmentReason::KnownLoss => "known-loss",
        SegmentReason::UnknownLoss => "unknown-loss",
        SegmentReason::Seek => "seek",
        SegmentReason::Retune => "retune",
        SegmentReason::GainChange => "gain-change",
    }
}

fn run_case(g: &Graph, c: &Value, add: &mut dyn FnMut(&str, &str, Res)) {
    let id = c["id"].as_str().unwrap();
    let window = if c["window"] == "hann" { Window::Hann } else { Window::Rect };
    let mut p = pipeline(g, c["avg"].as_u64().unwrap() as u32, window);
    let mut spectra = Vec::new();
    for f in c["frames"].as_array().unwrap() {
        let data: Vec<i16> = f["data"].as_array().unwrap().iter().map(|v| v.as_i64().unwrap() as i16).collect();
        let events: Vec<StreamEvent> = f["events"].as_array().unwrap().iter().map(event).collect();
        p.push(&le16(&data), big(&f["start"]), &events).expect("push");
        spectra.extend(p.take_outputs());
    }
    let has_end = !c["end"].is_null();
    if has_end {
        p.push(&[], big(&c["counters"]["nextSample"]), &[StreamEvent::End]).expect("end");
    }

    let k = &c["counters"];
    let m = p.counters();
    add(
        id,
        N_COUNTERS,
        (|| {
            eq("discontinuities", m.discontinuities, big(&k["discontinuities"]))?;
            eq("lostSamplesKnown", m.lost_samples_known, big(&k["lostSamplesKnown"]))?;
            eq("unknownLossEvents", m.unknown_loss_events, big(&k["unknownLossEvents"]))?;
            eq("samplesProcessed", m.samples_processed, big(&k["samplesProcessed"]))?;
            eq("firstSample", m.first_sample, opt_big(&k["firstSample"]))?;
            eq("nextSample", m.next_sample, opt_big(&k["nextSample"]))?;
            eq("spectraEmitted", m.spectra_emitted, big(&k["spectraEmitted"]))
        })(),
    );

    add(
        id,
        N_SEGMENTS,
        (|| {
            let want = c["segments"].as_array().unwrap();
            eq("segment count", p.segments().len(), want.len())?;
            for (i, e) in want.iter().enumerate() {
                let s = &p.segments()[i];
                let d = &e["discarded"];
                let w = |what: &str| format!("segment {i} {what}");
                eq(&w("segment"), s.segment, e["segment"].as_u64().unwrap())?;
                eq(&w("startSample"), s.start_sample, big(&e["startSample"]))?;
                let anchor = if e["ncoAnchor"] == "phase0" {
                    NcoAnchor::Phase0
                } else {
                    NcoAnchor::Index
                };
                eq(&w("ncoAnchor"), s.nco_anchor, anchor)?;
                eq(&w("centre"), s.center_frequency_hz, e["centre"].as_f64())?;
                eq(&w("firstOutputSample"), s.first_output_sample, big(&e["firstOutputSample"]))?;
                eq(
                    &w("firstValidOutputSample"),
                    s.first_valid_output_sample,
                    big(&e["firstValidOutputSample"]),
                )?;
                eq(
                    &w("firstValidSpectrumSample"),
                    s.first_valid_spectrum_sample,
                    opt_big(&e["firstValidSpectrumSample"]),
                )?;
                let want_d = Discarded {
                    spectra: d["spectra"].as_u64().unwrap() as u32,
                    fft_frames: d["fftFrames"].as_u64().unwrap() as u32,
                    window_samples: d["windowSamples"].as_u64().unwrap() as usize,
                    input_samples: big(&d["inputSamples"]),
                };
                eq(&w("discarded"), s.discarded, want_d)?;
                let kinds: Vec<&str> = s.events.iter().map(|x| x.kind()).collect();
                let wk: Vec<&str> = e["eventKinds"].as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
                eq(&w("event kinds"), kinds, wk)?;
            }
            Ok(())
        })(),
    );

    add(
        id,
        N_SPECTRA,
        (|| {
            let want = c["spectra"].as_array().unwrap();
            eq("spectra count", spectra.len(), want.len())?;
            for (i, e) in want.iter().enumerate() {
                let s = &spectra[i];
                let w = |what: &str| format!("spectrum {i} {what}");
                eq(&w("segment"), s.segment, e["segment"].as_u64().unwrap())?;
                eq(&w("first"), s.first_sample, big(&e["first"]))?;
                eq(&w("last"), s.last_sample, big(&e["last"]))?;
                eq(&w("warmup"), s.warmup, e["warmup"].as_bool().unwrap())?;
                eq(&w("centre"), s.center_frequency_hz, e["centre"].as_f64())?;
                let power: Vec<f64> = e["power"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
                let peak = power.iter().cloned().fold(f64::MIN, f64::max);
                eq(&w("bins"), s.dbfs.len(), power.len())?;
                for (k, pw) in power.iter().enumerate() {
                    let lin = 10f64.powf(s.dbfs[k] as f64 / 10.0);
                    if (lin - pw).abs() > 2e-5 * peak + 1e-12 {
                        return Err(format!("spectrum {i} bin {k}: power {lin} vs model {pw}"));
                    }
                }
            }
            // No spectrum spans a boundary.
            for s in &spectra {
                let seg = &p.segments()[s.segment as usize];
                if s.first_sample < seg.start_sample {
                    return Err(format!("spectrum starts before its segment {}", s.segment));
                }
                if let Some(next) = p.segments().get(s.segment as usize + 1) {
                    if !(s.last_sample < next.start_sample || next.start_sample < seg.start_sample) {
                        return Err(format!("spectrum spans the boundary into segment {}", next.segment));
                    }
                }
            }
            Ok(())
        })(),
    );

    add(
        id,
        N_DECIMATED,
        (|| {
            let want = c["decimated"].as_array().unwrap();
            let got = p.captured();
            eq("decimated sample count", got.len(), 2 * want.len())?;
            for (i, w) in want.iter().enumerate() {
                let (re, im) = (w[0].as_f64().unwrap(), w[1].as_f64().unwrap());
                if (got[2 * i] as f64 - re).abs() >= 2e-6 || (got[2 * i + 1] as f64 - im).abs() >= 2e-6 {
                    return Err(format!("decimated {i}: ({}, {}) vs model ({re}, {im})", got[2 * i], got[2 * i + 1]));
                }
            }
            Ok(())
        })(),
    );

    if has_end {
        let e = &c["end"];
        add(
            id,
            N_END,
            (|| {
                let r = p.end_report().ok_or("no end report")?;
                eq(
                    "discardedFftFrames",
                    r.discarded_fft_frames,
                    e["fftFrames"].as_u64().unwrap() as u32,
                )?;
                eq(
                    "discardedWindowSamples",
                    r.discarded_window_samples,
                    e["windowSamples"].as_u64().unwrap() as usize,
                )?;
                eq("discardedInputSamples", r.discarded_input_samples, big(&e["inputSamples"]))
            })(),
        );
    }
}

const HAND: [&str; 6] = [
    "hand: seek backward: new epoch, loss counters stay zero (no negative loss), index is recomputed",
    "hand: a backward index jump with no seek event is an inferred unknown loss, not a negative loss",
    "hand: a seek whose toSample disagrees with the frame is malformed and leaves state untouched",
    "hand: a known loss count that disagrees with the index is rejected rather than silently advancing the NCO",
    "hand: rate change requires reconfiguration, leaves buffered state alone and the old pipeline keeps the old rate",
    "hand: retune plus overflow at one boundary: one reset, both events kept, centre relabelled, no blend across centres",
];

fn hand_rows(g: &Graph, add: &mut dyn FnMut(&str, &str, Res)) {
    let frame = |n: usize| le16(&vec![1000i16; 2 * n]);
    let known = |n: u64| StreamEvent::LossKnown {
        lost_samples: n,
        cause: KnownLossCause::Overrun,
    };
    let seek = |to: u64| StreamEvent::Seek {
        to_sample: to,
        index_authoritative: true,
    };
    let case = "hand-derived";

    add(
        case,
        HAND[0],
        (|| {
            let mut p = pipeline(g, 1, Window::Rect);
            p.push(&frame(100), 1000, &[]).unwrap();
            p.push(&frame(100), 50, &[seek(50)]).unwrap();
            let c = p.counters();
            eq("lostSamplesKnown", c.lost_samples_known, 0)?;
            eq("unknownLossEvents", c.unknown_loss_events, 0)?;
            eq("discontinuities", c.discontinuities, 1)?;
            eq("nextSample", c.next_sample, Some(150))?;
            eq(
                "reasons",
                p.segments().iter().map(|s| reason_name(s.reason)).collect::<Vec<_>>(),
                vec!["start", "seek"],
            )
        })(),
    );
    add(
        case,
        HAND[1],
        (|| {
            let mut p = pipeline(g, 1, Window::Rect);
            p.push(&frame(100), 1000, &[]).unwrap();
            p.push(&frame(100), 50, &[]).unwrap();
            let c = p.counters();
            eq("lostSamplesKnown", c.lost_samples_known, 0)?;
            eq("unknownLossEvents", c.unknown_loss_events, 1)
        })(),
    );
    add(
        case,
        HAND[2],
        (|| {
            let mut p = pipeline(g, 1, Window::Rect);
            p.push(&frame(10), 0, &[]).unwrap();
            let e = p.push(&frame(10), 0, &[seek(5)]).unwrap_err();
            eq("code", e.code(), "MalformedFrame")?;
            if !e.to_string().contains("seek to_sample") {
                return Err(format!("message {e}"));
            }
            eq("framesProcessed", p.counters().frames_processed, 1)
        })(),
    );
    add(
        case,
        HAND[3],
        (|| {
            let mut p = pipeline(g, 1, Window::Rect);
            p.push(&frame(10), 0, &[]).unwrap();
            let e = p.push(&frame(10), 30, &[known(5)]).unwrap_err();
            eq("code", e.code(), "MalformedFrame")?;
            if !e.to_string().contains("known loss count") {
                return Err(format!("message {e}"));
            }
            eq("next", p.counters().next_sample, Some(10))
        })(),
    );
    add(
        case,
        HAND[4],
        (|| {
            let mut p = pipeline(g, 1, Window::Rect);
            p.push(&frame(10), 0, &[]).unwrap();
            let e = p
                .push(&frame(10), 10, &[StreamEvent::RateChange { sample_rate_hz: 96000.0 }])
                .unwrap_err();
            eq("code", e.code(), "ReconfigurationRequired")?;
            let c = p.counters();
            eq("framesProcessed", c.frames_processed, 1)?;
            eq("nextSample", c.next_sample, Some(10))?;
            p.push(&frame(10), 10, &[]).unwrap();
            eq("discontinuities", p.counters().discontinuities, 0)
        })(),
    );
    add(
        case,
        HAND[5],
        (|| {
            let mut p = pipeline(g, 2, Window::Rect);
            // 8-point FFT, decimation 3, average of 2: a spectrum needs 48 input samples. 30 before the boundary, 60 after.
            p.push(&frame(30), 0, &[]).unwrap();
            let before = p.take_outputs();
            eq("before", before.len(), 0)?;
            p.push(
                &frame(60),
                40,
                &[
                    known(10),
                    StreamEvent::Retune {
                        center_frequency_hz: Some(101e6),
                    },
                ],
            )
            .unwrap();
            let after = p.take_outputs();
            eq("segments", p.segments().len(), 2)?;
            eq(
                "kinds",
                p.segments()[1].events.iter().map(|e| e.kind()).collect::<Vec<_>>(),
                vec!["loss", "retune"],
            )?;
            eq("anchor", p.segments()[1].nco_anchor, NcoAnchor::Phase0)?;
            eq("discontinuities", p.counters().discontinuities, 1)?;
            eq("spectra", after.len(), 1)?;
            eq(
                "centre/segment",
                after.iter().all(|s| s.center_frequency_hz == Some(101e6) && s.segment == 1),
                true,
            )
        })(),
    );
}

pub fn run(json: &str) -> Report {
    let doc: Value = serde_json::from_str(json).expect("discontinuity fixture json");
    assert_eq!(doc["schema"], "rftk-dsp-discontinuity/1", "not a discontinuity fixture");
    let gj = &doc["graph"];
    let g = Graph {
        sample_rate_hz: gj["sampleRateHz"].as_f64().unwrap(),
        centre: gj["centerFrequencyHz"].as_f64().unwrap(),
        mix_hz: gj["mixHz"].as_f64().unwrap(),
        phase_cycles: gj["phaseRad"].as_f64().unwrap() / (2.0 * std::f64::consts::PI),
        taps: gj["taps"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect(),
        decimation: gj["decimation"].as_u64().unwrap() as usize,
        fft: gj["fftSize"].as_u64().unwrap() as usize,
    };
    let cases = doc["cases"].as_array().unwrap();
    let mut expected = vec![format!("cases :: {N_FILE}")];
    for c in cases {
        let id = c["id"].as_str().unwrap();
        for n in [N_COUNTERS, N_SEGMENTS, N_SPECTRA, N_DECIMATED] {
            expected.push(format!("{id} :: {n}"));
        }
        if !c["end"].is_null() {
            expected.push(format!("{id} :: {N_END}"));
        }
    }
    for h in HAND {
        expected.push(format!("hand-derived :: {h}"));
    }
    let mut checks = Vec::new();
    let mut add = |case: &str, name: &str, r: Res| {
        checks.push(Check {
            case: case.into(),
            plan: String::new(),
            name: name.into(),
            pass: r.is_ok(),
            detail: r.err().unwrap_or_default(),
        });
    };
    let beyond = cases.iter().any(|c| {
        c["frames"][0]["start"]
            .get("$bigint")
            .is_some_and(|s| s.as_str().unwrap().parse::<u64>().unwrap() > 1 << 60)
    });
    let huge = cases.iter().any(|c| {
        c["frames"].as_array().unwrap().iter().any(|f| {
            f["events"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e["kind"] == "loss" && e.get("lostSamples").is_some_and(|l| big(l) > 1 << 53))
        })
    });
    add(
        "cases",
        N_FILE,
        if cases.len() == 38 && beyond && huge {
            Ok(())
        } else {
            Err(format!("{} cases, beyond-2^60 {beyond}, huge loss {huge}", cases.len()))
        },
    );
    for c in cases {
        run_case(&g, c, &mut add);
    }
    hand_rows(&g, &mut add);
    Report { checks, expected }
}
