//! Small self-checks for the kernels. The full accuracy study is in bench/acc-compare.ts against SciPy float64.
use rftk_dsp::fft::{FftF32, FftF64};
use rftk_dsp::nco::Nco;

fn naive_dft(x: &[f64]) -> Vec<f64> {
    let n = x.len() / 2;
    let mut out = vec![0.0; 2 * n];
    for k in 0..n {
        let (mut re, mut im) = (0.0, 0.0);
        for t in 0..n {
            let ph = -2.0 * std::f64::consts::PI * ((k * t) % n) as f64 / n as f64;
            re += x[2 * t] * ph.cos() - x[2 * t + 1] * ph.sin();
            im += x[2 * t] * ph.sin() + x[2 * t + 1] * ph.cos();
        }
        out[2 * k] = re;
        out[2 * k + 1] = im;
    }
    out
}

fn signal(n: usize) -> Vec<f64> {
    (0..2 * n)
        .map(|i| ((i * 7919 % 101) as f64 - 50.0) / 50.0)
        .collect()
}

#[test]
fn fft_f64_matches_naive_dft() {
    let x = signal(64);
    let mut y = x.clone();
    FftF64::new(64).forward(&mut y);
    let r = naive_dft(&x);
    for (a, b) in y.iter().zip(&r) {
        assert!((a - b).abs() < 1e-10, "{a} vs {b}");
    }
}

#[test]
fn fft_f32_matches_naive_dft() {
    let x = signal(128);
    let mut y: Vec<f32> = x.iter().map(|&v| v as f32).collect();
    FftF32::new(128).forward(&mut y);
    let r = naive_dft(&x);
    for (a, b) in y.iter().zip(&r) {
        assert!((f64::from(*a) - b).abs() < 1e-3, "{a} vs {b}");
    }
}

#[test]
fn nco_exact_and_recurrence_agree_after_one_block() {
    let n = 4096;
    let src: Vec<f32> = (0..2 * n)
        .map(|i| if i % 2 == 0 { 1.0 } else { 0.0 })
        .collect();
    let (mut a, mut b) = (vec![0.0f32; 2 * n], vec![0.0f32; 2 * n]);
    Nco::new(0.0731).mix_recurrence(&src, n, &mut a);
    Nco::new(0.0731).mix_exact(&src, n, &mut b);
    for (x, y) in a.iter().zip(&b) {
        assert!((x - y).abs() < 1e-5);
    }
}
