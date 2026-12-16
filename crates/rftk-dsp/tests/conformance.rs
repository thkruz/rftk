//! Runs the shared fixture (same file and expectations as the TypeScript test).
use rftk_dsp::conformance::run;

#[test]
fn phase1_fixture() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../conformance/dsp/phase1-cases.json");
    let checks = run(&std::fs::read_to_string(path).unwrap());
    assert!(checks.len() > 150, "fixture produced only {} checks", checks.len());
    let failures: Vec<String> = checks
        .iter()
        .filter(|c| !c.pass)
        .map(|c| format!("{} [{}] {}: {}", c.case, c.plan, c.name, c.detail))
        .collect();
    assert!(failures.is_empty(), "{failures:#?}");
}

#[test]
fn high_precision_fir_matches_numpy_to_f32_rounding() {
    use rftk_dsp::{format::Format, pipeline::Pipeline, plan::Config, window::Window};
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../conformance/dsp/phase1-cases.json");
    let doc: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let c = &doc["cases"][0];
    let taps: Vec<f64> = doc["params"]["taps"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_f64().unwrap())
        .collect();
    let hexs = c["inputHex"].as_str().unwrap();
    let bytes: Vec<u8> = (0..hexs.len() / 2)
        .map(|i| u8::from_str_radix(&hexs[2 * i..2 * i + 2], 16).unwrap())
        .collect();
    let eh = c["expect"]["decimatedF64Hex"].as_str().unwrap();
    let exp: Vec<f64> = (0..eh.len() / 16)
        .map(|i| {
            let mut b = [0u8; 8];
            for (k, bb) in b.iter_mut().enumerate() {
                *bb = u8::from_str_radix(&eh[16 * i + 2 * k..16 * i + 2 * k + 2], 16).unwrap();
            }
            f64::from_le_bytes(b)
        })
        .collect();
    let mut cfg = Config::new(Format::Cf32, 48000.0, taps, 4, 256, Window::Hann, 8);
    cfg.high_precision_fir = true;
    cfg.capture_decimated = true;
    let mut p = Pipeline::new(&cfg).unwrap();
    p.process(&bytes, 1u64 << 40).unwrap();
    let max = p
        .captured()
        .iter()
        .zip(&exp)
        .map(|(a, b)| (*a as f64 - b).abs())
        .fold(0.0, f64::max);
    assert!(max <= 1e-7, "max diff {max}");
}
