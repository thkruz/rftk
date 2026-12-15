//! joint-ml estimator against the independent numpy vectors (packages/dsp/test/vectors/estimator-vectors.json).
use rftk_dsp::estimator::{estimate_tones, ESTIMATOR_NAME};

fn arr(v: &serde_json::Value) -> Vec<f64> {
    v.as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect()
}

#[test]
fn matches_vectors() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/dsp/test/vectors/estimator-vectors.json"
    );
    let doc: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 10);
    assert_eq!(ESTIMATOR_NAME, "joint-ml");
    for c in cases {
        let id = c["id"].as_str().unwrap();
        let iq: Vec<f32> = arr(&c["iq"]).iter().map(|&v| v as f32).collect();
        let count = c["count"].as_u64().unwrap() as usize;
        let r = estimate_tones(&iq, count).unwrap();
        assert!(r.converged, "{id} converged");
        let (truth, tol, spec) = (
            arr(&c["truthCyclesPerSample"]),
            arr(&c["truthTolCyclesPerSample"]),
            arr(&c["specFreqsCyclesPerSample"]),
        );
        let (sre, sim, amps) = (arr(&c["specAmpRe"]), arr(&c["specAmpIm"]), arr(&c["amps"]));
        for i in 0..count {
            assert!((r.freqs_cycles_per_sample[i] - truth[i]).abs() <= tol[i], "{id} tone {i} vs truth");
            assert!(
                (r.freqs_cycles_per_sample[i] - spec[i]).abs() < 1e-11,
                "{id} tone {i} vs numpy spec"
            );
            assert!(
                (r.amp_re[i] - sre[i]).abs() < 1e-9 && (r.amp_im[i] - sim[i]).abs() < 1e-9,
                "{id} amp {i}"
            );
            assert!(
                (r.amp_re[i].hypot(r.amp_im[i]) - amps[i]).abs() < 0.05 * amps[i],
                "{id} amp magnitude {i}"
            );
        }
        assert_eq!(r.pack().len(), 3 * count + 2);
    }
}

#[test]
fn rejects_bad_parameters() {
    assert!(estimate_tones(&[0.0; 64], 0).is_err());
    assert!(estimate_tones(&[0.0; 64], 3).is_err());
    assert!(estimate_tones(&[0.0; 63], 1).is_err());
    let mut bad = vec![0.0f32; 64];
    bad[3] = f32::NAN;
    assert!(estimate_tones(&bad, 1).is_err());
}
