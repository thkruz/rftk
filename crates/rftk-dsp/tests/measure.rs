//! Measurement kernels against the independent numpy vectors (packages/dsp/test/vectors/measure-vectors.json).
use rftk_dsp::measure::measure;

fn arr(v: &serde_json::Value) -> Vec<f64> {
    v.as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect()
}

fn slot(kind: u64, key: &str) -> Option<usize> {
    let names: &[&str] = match kind {
        1 => &["freq_cps", "amplitude", "phase_rad"],
        2 => &["carrier_cps", "carrier_dbfs", "mod_index", "mod_freq_cps", "sideband_dbc"],
        3 => &["carrier_cps", "mod_freq_cps", "peak_deviation_cps", "beta"],
        5 => &["symbol_rate_cps", "n_symbols", "evm_rms", "bit_errors", "ber"],
        6 => &["freq_cps", "phase_offset_rad"],
        _ => &[],
    };
    names.iter().position(|n| *n == key)
}

#[test]
fn matches_vectors() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../packages/dsp/test/vectors/measure-vectors.json");
    let doc: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 14);
    for c in cases {
        let id = c["id"].as_str().unwrap();
        let kind = c["kind"].as_u64().unwrap();
        let iq: Vec<f32> = arr(&c["iq"]).iter().map(|&v| v as f32).collect();
        let out = measure(kind as u32, &iq, &arr(&c["params"])).unwrap_or_else(|e| panic!("{id}: {e:?}"));
        for (key, pair) in c["expect"].as_object().unwrap() {
            let tol = pair[1].as_f64().unwrap();
            if kind == 4 {
                let n = out[0] as usize;
                let want = arr(&pair[0]);
                assert_eq!(n, want.len(), "{id} count");
                for (i, w) in want.iter().enumerate() {
                    if key == "indices" {
                        assert_eq!(out[1 + i], *w, "{id} index");
                    } else {
                        assert!((out[1 + n + i] - w).abs() <= tol, "{id} step {i}");
                    }
                }
            } else if key == "lines_dbfs" {
                for (i, w) in arr(&pair[0]).iter().enumerate() {
                    assert!((out[4 + i] - w).abs() <= tol, "{id} line {i}: {} vs {w}", out[4 + i]);
                }
            } else {
                let s = slot(kind, key).unwrap();
                let w = pair[0].as_f64().unwrap();
                assert!((out[s] - w).abs() <= tol, "{id} {key}: {} vs {w} (tol {tol})", out[s]);
            }
        }
    }
}

#[test]
fn rejects_bad_input() {
    assert!(measure(99, &[0.0; 64], &[]).is_err());
    assert!(measure(5, &[0.0; 64], &[1.0, 2.0]).is_err());
    assert!(measure(1, &[0.0; 2], &[]).is_err());
}
