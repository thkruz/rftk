//! Runs the shared conformance fixture (conformance/dsp/phase1-cases.json) against this crate.
//! The expectations in that file come from conformance/dsp/generate.py (numpy float64, scipy FIR design, mpmath cross
//! check); nothing here derives an expected value from rftk output. The same file drives the TypeScript test.
use crate::convert::convert;
use crate::format::Format;
use crate::pipeline::Pipeline;
use crate::plan::Config;
use crate::window::Window;
use serde_json::Value;

pub struct Check {
    pub case: String,
    pub plan: String,
    pub name: String,
    pub pass: bool,
    pub detail: String,
}

fn hex(s: &str) -> Vec<u8> {
    let b = s.as_bytes();
    let v = |c: u8| match c {
        b'0'..=b'9' => c - b'0',
        b'a'..=b'f' => c - b'a' + 10,
        _ => panic!("bad hex"),
    };
    b.chunks(2).map(|p| v(p[0]) << 4 | v(p[1])).collect()
}
fn f64s(bytes: &[u8]) -> Vec<f64> {
    bytes.chunks_exact(8).map(|c| f64::from_le_bytes(c.try_into().unwrap())).collect()
}
fn num(v: &Value) -> f64 {
    v.as_f64().expect("number")
}
fn u(v: &Value) -> u64 {
    v.as_str().expect("string").parse().expect("u64")
}

struct Run {
    decimated: Vec<f32>,
    dbfs: Vec<f32>,
    frames: usize,
    frames_averaged: u32,
    first: u64,
    last: u64,
    phase: f64,
}

fn run_plan(cfg: &Config, bytes: &[u8], start: u64, plan: &[u64]) -> Run {
    let bps = cfg.format.bytes_per_sample();
    let mut p = Pipeline::new(cfg).expect("plan");
    let (mut off, mut s) = (0usize, start);
    for &c in plan {
        let n = c as usize * bps;
        p.process(&bytes[off..off + n], s).expect("process");
        off += n;
        s += c;
    }
    let phase = p.nco_phase();
    let decimated = p.captured().to_vec();
    let mut outs = p.take_outputs();
    let frames = outs.len();
    let o = outs.remove(0);
    Run {
        decimated,
        dbfs: o.dbfs,
        frames,
        frames_averaged: o.frames_averaged,
        first: o.first_sample,
        last: o.last_sample,
        phase,
    }
}

pub fn run(json: &str) -> Vec<Check> {
    let doc: Value = serde_json::from_str(json).expect("fixture json");
    let mut out: Vec<Check> = Vec::new();
    let mut add = |case: &str, plan: &str, name: &str, pass: bool, detail: String| {
        out.push(Check {
            case: case.into(),
            plan: plan.into(),
            name: name.into(),
            pass,
            detail,
        });
    };
    let p = &doc["params"];
    let tol = &doc["tolerances"];
    let taps: Vec<f64> = p["taps"].as_array().unwrap().iter().map(num).collect();
    let (dec, nfft, avg) = (
        num(&p["decimation"]) as usize,
        num(&p["fftSize"]) as usize,
        num(&p["averages"]) as u32,
    );
    let fs = num(&p["sampleRateHz"]);

    // ---- conversion tables ------------------------------------------------------------------------------------------
    for (fmt, t) in doc["formats"].as_object().unwrap() {
        let f = Format::parse(fmt).unwrap();
        let codes = hex(t["codesHex"].as_str().unwrap());
        let exp: Vec<f64> = t["decodedF64"].as_array().unwrap().iter().map(num).collect();
        let mut dst = vec![0f32; exp.len()];
        convert(f, &codes, &mut dst);
        let bad = dst.iter().zip(&exp).filter(|(a, b)| **a != **b as f32).count();
        add(
            "formats",
            fmt,
            "rails/zero/clipping decode exactly",
            bad == 0,
            format!("{bad} of {} differ", exp.len()),
        );
    }
    for (fmt, t) in doc["allCodes"].as_object().unwrap() {
        let f = Format::parse(fmt).unwrap();
        let codes = hex(t["codesHex"].as_str().unwrap());
        let exp: Vec<f64> = t["decodedF64"].as_array().unwrap().iter().map(num).collect();
        let mut dst = vec![0f32; exp.len()];
        convert(f, &codes, &mut dst);
        let bad = dst.iter().zip(&exp).filter(|(a, b)| **a != **b as f32).count();
        add(
            "allCodes",
            fmt,
            "sweep decodes exactly",
            bad == 0,
            format!("{bad} of {} differ", exp.len()),
        );
    }

    // ---- full cases, three chunk plans ----------------------------------------------------------------------------
    let plans: Vec<(String, Vec<u64>)> = ["single", "irregular", "small"]
        .iter()
        .map(|k| {
            (
                k.to_string(),
                doc["chunkPlans"][*k]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|v| v.as_u64().unwrap())
                    .collect(),
            )
        })
        .collect();
    for case in doc["cases"].as_array().unwrap() {
        let id = case["id"].as_str().unwrap();
        let fmt = Format::parse(case["format"].as_str().unwrap()).unwrap();
        let bytes = hex(case["inputHex"].as_str().unwrap());
        let start = u(&case["startSample"]);
        let mut cfg = Config::new(
            fmt,
            fs,
            taps.clone(),
            dec,
            nfft,
            Window::parse(case["window"].as_str().unwrap()).unwrap(),
            avg,
        );
        cfg.mix_hz = num(&case["mixHz"]);
        cfg.capture_decimated = true;
        let e = &case["expect"];
        let exp_dec = f64s(&hex(e["decimatedF64Hex"].as_str().unwrap()));
        let exp_db: Vec<f64> = e["dbfs"].as_array().unwrap().iter().map(num).collect();
        let mut first_run: Option<Run> = None;
        for (pname, plan) in &plans {
            let r = run_plan(&cfg, &bytes, start, plan);
            add(id, pname, "one spectrum frame", r.frames == 1, format!("{}", r.frames));
            add(
                id,
                pname,
                "decimated count",
                r.decimated.len() == exp_dec.len(),
                format!("{} vs {}", r.decimated.len() / 2, exp_dec.len() / 2),
            );
            let maxd = r
                .decimated
                .iter()
                .zip(&exp_dec)
                .map(|(a, b)| (*a as f64 - b).abs())
                .fold(0.0, f64::max);
            add(
                id,
                pname,
                "decimated IQ vs numpy (sign, phase, decimation phase)",
                maxd <= num(&tol["decimatedAbs"]),
                format!("max abs diff {maxd:.3e}"),
            );
            add(
                id,
                pname,
                "framesAveraged",
                r.frames_averaged as u64 == e["framesAveraged"].as_u64().unwrap(),
                format!("{}", r.frames_averaged),
            );
            add(
                id,
                pname,
                "first/last input sample (bigint range)",
                r.first == u(&e["firstSample"]) && r.last == u(&e["lastSample"]),
                format!("{}..{} vs {}..{}", r.first, r.last, e["firstSample"], e["lastSample"]),
            );
            let pk = r
                .dbfs
                .iter()
                .enumerate()
                .fold(0usize, |b, (i, v)| if *v > r.dbfs[b] { i } else { b });
            add(
                id,
                pname,
                "peak bin",
                pk as u64 == e["peakBin"].as_u64().unwrap(),
                format!("{pk} vs {}", e["peakBin"]),
            );
            add(
                id,
                pname,
                "peak level",
                (r.dbfs[pk] as f64 - num(&e["peakDbfs"])).abs() <= num(&tol["dbfsAbs"]),
                format!("{:.4} vs {:.4}", r.dbfs[pk], num(&e["peakDbfs"])),
            );
            let (above, below) = (num(&tol["dbfsCompareAbove"]), num(&tol["dbfsBelowCeiling"]));
            let mut worst = 0.0f64;
            let mut viol = 0;
            for (a, b) in r.dbfs.iter().zip(&exp_db) {
                if *b > above {
                    worst = worst.max((*a as f64 - b).abs());
                    if (*a as f64 - b).abs() > num(&tol["dbfsAbs"]) {
                        viol += 1;
                    }
                } else if (*a as f64) > below {
                    viol += 1;
                }
            }
            add(
                id,
                pname,
                "spectrum vs numpy (all bins, floor ceiling)",
                viol == 0,
                format!("{viol} violations, worst compared diff {worst:.4} dB"),
            );
            add(
                id,
                pname,
                "nco phase",
                (r.phase - num(&e["finalNcoPhaseCycles"])).abs() <= num(&tol["ncoPhaseAbs"]),
                format!("{:.12} vs {:.12}", r.phase, num(&e["finalNcoPhaseCycles"])),
            );
            if let Some(a) = e.get("analytic") {
                add(
                    id,
                    pname,
                    "analytic bin",
                    pk as u64 == a["bin"].as_u64().unwrap(),
                    format!("{pk} vs {}", a["bin"]),
                );
                if let Some(d) = a.get("dbfs") {
                    add(
                        id,
                        pname,
                        "analytic level",
                        (r.dbfs[pk] as f64 - num(d)).abs() <= num(&tol["analyticAbsDb"]),
                        format!("{:.4} vs {:.4}", r.dbfs[pk], num(d)),
                    );
                }
            }
            match &first_run {
                None => first_run = Some(r),
                Some(f) => {
                    let same_iq = f.decimated.len() == r.decimated.len()
                        && f.decimated.iter().zip(&r.decimated).all(|(a, b)| a.to_bits() == b.to_bits());
                    let same_db = f.dbfs.iter().zip(&r.dbfs).all(|(a, b)| a.to_bits() == b.to_bits());
                    add(
                        id,
                        pname,
                        "chunk invariance: decimated IQ bit-identical to single block",
                        same_iq,
                        String::new(),
                    );
                    add(
                        id,
                        pname,
                        "chunk invariance: spectrum bit-identical",
                        same_db && f.first == r.first && f.last == r.last,
                        String::new(),
                    );
                    add(
                        id,
                        pname,
                        "chunk invariance: NCO phase bit-identical",
                        f.phase.to_bits() == r.phase.to_bits(),
                        format!("{} vs {}", f.phase, r.phase),
                    );
                }
            }
        }
    }
    out
}
