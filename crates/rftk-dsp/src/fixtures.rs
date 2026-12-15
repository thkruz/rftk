//! Native fixture runner: reads the reference fixtures (research/dsp-engine/reference/fixtures) and computes every metric the
//! Rust kernels cover, in the `rftk-dsp-ref-result/1` format that `check.py` reads. Expectations are never read here; only the
//! manifest's fixture list, sample rate and `meta` (band edges, tone count) are used as inputs.
//!
//! Every measurement below is written in Rust against the kernels (`convert`, `Spectrum`, `RustFft`, `Window`). No TypeScript or
//! NumPy output is read or copied. The line integration (peaks by repeated maximum, power over the
//! +-4 bin main lobe) is the same documented algorithm as the other backends. `tone_freqs_hz` comes from the joint-ml estimator
//! (`crate::estimator`), as in the TypeScript emitter; `RFTK_FREQ_ESTIMATOR=centroid` restores the old centroid baseline.
//!
//! Intended metric set (everything else is missing on purpose, because no kernel computes it):
//!   convert   dc_i, dc_q, clip_fraction, peak_component, zero_runs, n_zero_runs
//!   spectrum  total_power_dbfs, band_power_dbfs, mean_psd_dbfs_hz (rect), tone_freqs_hz, tone_powers_dbfs, snr_db,
//!             carrier_freq_hz, carrier_power_dbfs, freq_offset_hz, tone_power_dbfs, signal_power_dbfs, image_power_dbfs,
//!             image_freq_hz, image_rejection_db (blackman-harris-4, +-4 bin main lobe divided by the ENBW)
use crate::convert::convert;
use crate::estimator::{estimate_tones, ESTIMATOR_NAME};
use crate::fft::RustFft;
use crate::format::Format;
use crate::measure::{self, DigitalConfig};
use crate::spectrum::{enbw_bins, Spectrum};
use crate::window::Window;
use serde_json::{json, Map, Value};
use std::path::Path;

fn dbf(x: f64) -> f64 {
    10.0 * x.max(1e-300).log10()
}

struct Spec {
    p: Vec<f64>,
    enbw: f64,
}

/// One spectrum over the whole record: linear power per bin, P_k = |FFT(w x)_k|^2 / (sum w)^2.
fn spectrum_of(iq: &[f32], window: Window) -> Spec {
    let n = iq.len() / 2;
    let mut sp = Spectrum::new(Box::new(RustFft::new(n)), window, 1);
    let mut db: Option<Vec<f32>> = None;
    sp.push(iq, n, 0, |_, _, _, d| db = Some(d));
    let db = db.expect("one spectrum frame");
    Spec {
        p: db.iter().map(|&d| 10f64.powf(d as f64 / 10.0)).collect(),
        enbw: enbw_bins(&window.coefficients(n)),
    }
}

fn bin_hz(k: usize, n: usize, fs: f64) -> f64 {
    let kk = if k < n / 2 { k as f64 } else { k as f64 - n as f64 };
    kk * fs / n as f64
}

struct Line {
    f: f64,
    power: f64,
    bins: Vec<usize>,
}

fn circ(a: usize, b: usize, n: usize) -> usize {
    let d = a.abs_diff(b) % n;
    d.min(n - d)
}

fn wrap(k: i64, n: usize) -> usize {
    k.rem_euclid(n as i64) as usize
}

fn lines(s: &Spec, fs: f64, count: usize) -> Vec<Line> {
    let n = s.p.len();
    let mut taken = vec![false; n];
    let mut peaks: Vec<usize> = Vec::new();
    for _ in 0..count {
        let mut kp: Option<usize> = None;
        for k in 0..n {
            if !taken[k] && kp.is_none_or(|b| s.p[k] > s.p[b]) {
                kp = Some(k);
            }
        }
        let kp = kp.expect("peak");
        for d in -6i64..=6 {
            taken[wrap(kp as i64 + d, n)] = true;
        }
        peaks.push(kp);
    }
    let mut out: Vec<Line> = peaks
        .iter()
        .map(|&kp| {
            let mine = |k: usize| peaks.iter().all(|&q| q == kp || circ(k, q, n) >= circ(k, kp, n));
            let mut centre = kp as f64;
            for _ in 0..2 {
                let c0 = centre.round() as i64;
                let (mut sum, mut wsum) = (0.0, 0.0);
                for d in -4i64..=4 {
                    let k = wrap(c0 + d, n);
                    if !mine(k) {
                        continue;
                    }
                    sum += s.p[k];
                    wsum += d as f64 * s.p[k];
                }
                centre = c0 as f64 + wsum / sum;
            }
            let c0 = centre.round() as i64;
            let mut sum = 0.0;
            let mut bins = Vec::new();
            for d in -4i64..=4 {
                let k = wrap(c0 + d, n);
                if mine(k) {
                    sum += s.p[k];
                    bins.push(k);
                }
            }
            let kn = centre.rem_euclid(n as f64);
            let kr = kn.round();
            Line {
                f: bin_hz(kr as usize % n, n, fs) + (kn - kr) * (fs / n as f64),
                power: sum / s.enbw,
                bins,
            }
        })
        .collect();
    out.sort_by(|a, b| a.f.total_cmp(&b.f));
    out
}

fn sum_bins(p: &[f64], lo: i64, hi: i64) -> f64 {
    (lo..hi).map(|b| p[wrap(b, p.len())]).sum()
}

fn arr(v: impl IntoIterator<Item = f64>) -> Value {
    Value::Array(v.into_iter().map(|x| json!(x)).collect())
}

/// Metrics for one fixture file. `meta` is the manifest's `meta` object for the fixture.
pub fn metrics_for(name: &str, fmt: Format, bytes: &[u8], meta: &Value, fs: f64, centroid: bool) -> Result<Map<String, Value>, String> {
    let n = fmt.sample_count(bytes.len()).map_err(|e| e.to_string())?;
    let mut iq = vec![0f32; 2 * n];
    convert(fmt, bytes, &mut iq);
    let mut m = Map::new();
    let (mut si, mut sq, mut peak, mut clipped) = (0f64, 0f64, 0f64, 0usize);
    let (rail, low_rail) = match fmt {
        Format::Cs16 => (1.0 - 1.0 / 32768.0, -1.0),
        Format::Cs8 => (1.0 - 1.0 / 128.0, -1.0),
        Format::Cf32 | Format::Cu8 => (1.0 - 1e-6, -(1.0 - 1e-6)),
    };
    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut run_start: Option<usize> = None;
    for i in 0..n {
        let (a, b) = (iq[2 * i] as f64, iq[2 * i + 1] as f64);
        si += a;
        sq += b;
        peak = peak.max(a.abs()).max(b.abs());
        if a >= rail - 1e-9 || a <= low_rail + 1e-9 || b >= rail - 1e-9 || b <= low_rail + 1e-9 {
            clipped += 1;
        }
        let zero = a == 0.0 && b == 0.0;
        match (zero, run_start) {
            (true, None) => run_start = Some(i),
            (false, Some(s)) => {
                runs.push((s, i - s));
                run_start = None;
            }
            _ => {}
        }
    }
    if let Some(s) = run_start {
        runs.push((s, n - s));
    }
    let (dc_i, dc_q) = (si / n as f64, sq / n as f64);
    m.insert("dc_i".into(), json!(dc_i));
    m.insert("dc_q".into(), json!(dc_q));
    m.insert("clip_fraction".into(), json!(clipped as f64 / n as f64));
    m.insert("peak_component".into(), json!(peak));
    m.insert("zero_runs".into(), Value::Array(runs.iter().map(|&(s, l)| json!([s, l])).collect()));
    m.insert("n_zero_runs".into(), json!(runs.len()));

    let rect = spectrum_of(&iq, Window::Rect);
    let tot: f64 = rect.p.iter().sum();
    m.insert("total_power_dbfs".into(), json!(dbf(tot)));
    m.insert("mean_psd_dbfs_hz".into(), json!(dbf(tot / fs)));
    if let Some(bands) = meta.get("bands_bins").and_then(Value::as_array) {
        let v = bands.iter().map(|b| {
            let e = b.as_array().expect("band");
            dbf(sum_bins(&rect.p, e[0].as_i64().expect("lo"), e[1].as_i64().expect("hi")))
        });
        m.insert("band_power_dbfs".into(), arr(v));
    }

    let tones = meta
        .get("tones")
        .and_then(Value::as_array)
        .map(Vec::len)
        .unwrap_or(if name.starts_with("ws_") { 2 } else { 1 });
    let wants = ["tone_single", "tone_multi", "am", "dc_offset", "tone_cfo_phase"].contains(&name)
        || name.starts_with("ws_")
        || name.starts_with("iq_");
    if wants {
        // dc_offset: the tone is measured after removing the mean (as the measurement definition says).
        let tone_iq: Vec<f32> = if name == "dc_offset" {
            iq.as_chunks::<2>()
                .0
                .iter()
                .flat_map(|c| [(c[0] as f64 - dc_i) as f32, (c[1] as f64 - dc_q) as f32])
                .collect()
        } else {
            iq.clone()
        };
        let bh = spectrum_of(&tone_iq, Window::BlackmanHarris4);
        if name.starts_with("iq_") {
            let l = lines(&bh, fs, 2);
            let sig = if l[1].power > l[0].power { &l[1] } else { &l[0] };
            let img = if std::ptr::eq(sig, &l[0]) { &l[1] } else { &l[0] };
            m.insert("signal_power_dbfs".into(), json!(dbf(sig.power)));
            m.insert("image_power_dbfs".into(), json!(dbf(img.power)));
            m.insert("image_freq_hz".into(), json!(img.f));
            m.insert("image_rejection_db".into(), json!(dbf(sig.power) - dbf(img.power)));
        } else if name == "am" {
            let c = &lines(&bh, fs, 1)[0];
            m.insert("carrier_freq_hz".into(), json!(c.f));
            m.insert("carrier_power_dbfs".into(), json!(dbf(c.power)));
        } else if name == "dc_offset" {
            m.insert("tone_power_dbfs".into(), json!(dbf(lines(&bh, fs, 1)[0].power)));
        } else if name == "tone_cfo_phase" {
            m.insert("freq_offset_hz".into(), json!(lines(&bh, fs, 1)[0].f));
        } else {
            let l = lines(&bh, fs, tones);
            if centroid {
                m.insert("tone_freqs_hz".into(), arr(l.iter().map(|x| x.f)));
            } else {
                let est = estimate_tones(&iq, tones).map_err(|e| format!("estimator: {e}"))?;
                m.insert("tone_freqs_hz".into(), arr(est.freqs_cycles_per_sample.iter().map(|f| f * fs)));
            }
            m.insert("tone_powers_dbfs".into(), arr(l.iter().map(|x| dbf(x.power))));
            // Noise per bin from bins more than 8 away from any line, scaled to the whole band: sigma^2 = mean(P) * N / ENBW.
            let len = bh.p.len();
            let mut near = vec![false; len];
            for x in &l {
                for &k in &x.bins {
                    for d in -8i64..=8 {
                        near[wrap(k as i64 + d, len)] = true;
                    }
                }
            }
            let (mut ns, mut nc) = (0.0, 0usize);
            for k in 0..len {
                if !near[k] {
                    ns += bh.p[k];
                    nc += 1;
                }
            }
            let noise = (ns / nc as f64) * len as f64 / bh.enbw;
            m.insert("snr_db".into(), json!(dbf(l.iter().map(|x| x.power).sum()) - dbf(noise)));
        }
    }
    Ok(m)
}

fn meta_f64(meta: &Value, key: &str) -> Result<f64, String> {
    meta.get(key).and_then(Value::as_f64).ok_or_else(|| format!("meta.{key} missing"))
}

/// The only fixture `meta` fields an emitter may read: what a receiver is told (band edges and tone count of the analysis setup,
/// constellation, bits per symbol, pulse taps, samples per symbol, matched-filter timing offset, transmit gain). Everything else in
/// `meta` (symbol count, offsets, noise variance, modulation indices, steps, drops, ...) is an answer or close to one and is stripped.
/// The sample rate comes from the manifest, not from `meta`. The transmitted bits come from the declared test-pattern file.
pub const RECEIVER_META: &[&str] = &[
    "bands_bins",
    "tones",
    "bits_per_symbol",
    "constellation",
    "samples_per_symbol",
    "rrc_taps",
    "first_symbol_index_after_matched_filter",
    "tx_gain_g",
];

/// A copy of `meta` holding only the `RECEIVER_META` fields.
pub fn receiver_meta(meta: &Value) -> Value {
    let mut out = Map::new();
    for k in RECEIVER_META {
        if let Some(v) = meta.get(*k) {
            out.insert((*k).to_string(), v.clone());
        }
    }
    Value::Object(out)
}

/// What a receiver is told about a digital fixture: constellation, pulse, timing and the transmitted bits (data-aided metrics).
/// The symbol count is the length of the known test pattern (`bits.len() / bits_per_symbol`), not a `meta` field.
fn digital_config(meta: &Value, bits: Vec<u8>) -> Result<DigitalConfig, String> {
    let bps = meta.get("bits_per_symbol").and_then(Value::as_u64).unwrap_or(2) as usize;
    let levels = match meta.pointer("/constellation/levels_per_axis").and_then(Value::as_array) {
        Some(l) => l
            .iter()
            .map(|e| {
                let amp = e[0].as_f64().ok_or("level amplitude")?;
                let label = e[1]
                    .as_array()
                    .ok_or("level bits")?
                    .iter()
                    .fold(0u32, |a, b| (a << 1) | b.as_u64().unwrap_or(0) as u32);
                Ok((amp, label))
            })
            .collect::<Result<Vec<_>, String>>()?,
        // QPSK carrier fixtures carry no constellation: the carrier kernel only needs the pulse and timing.
        None => vec![(1.0, 0), (-1.0, 1)],
    };
    let taps: Vec<f64> = meta["rrc_taps"]
        .as_array()
        .ok_or("meta.rrc_taps missing")?
        .iter()
        .filter_map(Value::as_f64)
        .collect();
    Ok(DigitalConfig {
        bits_per_symbol: bps,
        levels,
        samples_per_symbol: meta_f64(meta, "samples_per_symbol")? as usize,
        first_symbol_index: meta_f64(meta, "first_symbol_index_after_matched_filter")? as usize,
        n_symbols: bits.len() / bps,
        tx_gain: meta.get("tx_gain_g").and_then(Value::as_f64).unwrap_or(1.0),
        taps,
        bits,
    })
}

fn read_bits(symbols_path: Option<&Path>) -> Result<Vec<u8>, String> {
    std::fs::read(symbols_path.ok_or("symbols file missing")?).map_err(|x| x.to_string())
}

/// Metrics of the measurement kernels (`crate::measure`): tone phase, AM, FM, discontinuities, digital receiver, QPSK carrier.
/// The fixture's `meta` and the transmitted-bits file are the receiver's side information; expectations are never read.
fn measure_metrics(
    name: &str,
    fmt: Format,
    bytes: &[u8],
    meta: &Value,
    symbols_path: Option<&Path>,
    fs: f64,
    m: &mut Map<String, Value>,
) -> Result<(), String> {
    let n = fmt.sample_count(bytes.len()).map_err(|e| e.to_string())?;
    let mut iq = vec![0f32; 2 * n];
    convert(fmt, bytes, &mut iq);
    let e = |x: crate::error::DspError| format!("{name}: {x}");
    match name {
        "tone_cfo_phase" => {
            let t = measure::tone_phase(&iq).map_err(e)?;
            m.insert("initial_phase_rad".into(), json!(t[2]));
        }
        "am" => {
            let a = measure::am(&iq).map_err(e)?;
            m.insert("am_mod_index".into(), json!(a[2]));
            m.insert("am_mod_freq_hz".into(), json!(a[3] * fs));
            m.insert("sideband_dbc".into(), json!(a[4]));
        }
        "fm" => {
            let f = measure::fm(&iq).map_err(e)?;
            m.insert("carrier_freq_hz".into(), json!(f[0] * fs));
            m.insert("fm_mod_freq_hz".into(), json!(f[1] * fs));
            m.insert("fm_peak_deviation_hz".into(), json!(f[2] * fs));
            m.insert("fm_beta".into(), json!(f[3]));
            m.insert("bessel_lines_dbfs_k_minus5_to_5".into(), arr(f[4..].iter().copied()));
        }
        "phase_step" | "drop_removed" => {
            let j = measure::jumps(&iq, 0.0).map_err(e)?;
            m.insert("discontinuity_indices".into(), arr(j.iter().map(|x| x.0 as f64)));
            m.insert("phase_jump_rad".into(), arr(j.iter().map(|x| x.1)));
        }
        "bpsk" | "qpsk" | "qam16" => {
            let bits = read_bits(symbols_path)?;
            let r = measure::digital(&iq, &digital_config(meta, bits)?).map_err(e)?;
            m.insert("symbol_rate_hz".into(), json!(r[0] * fs));
            m.insert("n_symbols".into(), json!(r[1]));
            m.insert("evm_rms".into(), json!(r[2]));
            m.insert("bit_errors".into(), json!(r[3]));
            m.insert("ber".into(), json!(r[4]));
        }
        "qpsk_cfo_phase" => {
            let bits = read_bits(symbols_path)?;
            let r = measure::qpsk_carrier(&iq, &digital_config(meta, bits)?).map_err(e)?;
            m.insert("freq_offset_hz".into(), json!(r[0] * fs));
            m.insert("phase_offset_mod_quarter_turn_rad".into(), json!(r[1]));
        }
        _ => {}
    }
    Ok(())
}

/// Builds the whole result document. Returns the document and any per-fixture errors.
pub fn emit_results(manifest: &Value, data_dir: &Path) -> (Value, Vec<String>) {
    let fs = manifest["sample_rate_hz"].as_f64().expect("sample_rate_hz");
    let centroid = std::env::var("RFTK_FREQ_ESTIMATOR").is_ok_and(|v| v == "centroid");
    let mut results = Map::new();
    let mut errors = Vec::new();
    for (name, fx) in manifest["fixtures"].as_object().expect("fixtures") {
        for fmt_name in fx["expect"].as_object().expect("expect").keys() {
            let id = format!("{name}.{fmt_name}");
            let r = Format::parse(fmt_name)
                .map_err(|e| e.to_string())
                .and_then(|fmt| std::fs::read(data_dir.join(&id)).map_err(|e| e.to_string()).map(|b| (fmt, b)))
                .and_then(|(fmt, b)| {
                    let meta = receiver_meta(&fx["meta"]);
                    let sym = fx["extra_files"]["symbols"]["file"]
                        .as_str()
                        .map(|rel| data_dir.join("..").join(rel));
                    let mut m = metrics_for(name, fmt, &b, &meta, fs, centroid)?;
                    measure_metrics(name, fmt, &b, &meta, sym.as_deref(), fs, &mut m)?;
                    Ok(m)
                });
            match r {
                Ok(m) => {
                    results.insert(id, Value::Object(m));
                }
                Err(e) => errors.push(format!("{id}: {e}")),
            }
        }
    }
    (
        json!({
            "schema": "rftk-dsp-ref-result/1",
            "backend": "rftk-native-binary",
            "estimators": {"tone_freqs_hz": if centroid { "centroid" } else { ESTIMATOR_NAME }},
            "results": results
        }),
        errors,
    )
}
