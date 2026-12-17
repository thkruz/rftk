//! `Pipeline::set_format` switches the wire format between frames without touching filter, decimation or NCO state, and the
//! NCO mixer bypasses mix 0 without changing the output.
use rftk_dsp::format::Format;
use rftk_dsp::nco::Nco;
use rftk_dsp::pipeline::Pipeline;
use rftk_dsp::plan::Config;
use rftk_dsp::window::Window;

fn cfg(format: Format, mix_hz: f64) -> Config {
    let taps: Vec<f64> = (0..31)
        .map(|i| {
            let m = i as f64 - 15.0;
            let s = if m == 0.0 { 1.0 } else { (std::f64::consts::PI * m / 8.0).sin() / (std::f64::consts::PI * m / 8.0) };
            s * (0.54 - 0.46 * (2.0 * std::f64::consts::PI * i as f64 / 30.0).cos()) / 8.0
        })
        .collect();
    let mut c = Config::new(format, 2_000_000.0, taps, 8, 64, Window::Hann, 1);
    c.mix_hz = mix_hz;
    c.capture_decimated = true;
    c
}

/// Seeded cs8 samples (interleaved i, q).
fn cs8(samples: usize) -> Vec<i8> {
    let mut x = 12345u32;
    (0..2 * samples)
        .map(|_| {
            x = x.wrapping_mul(1664525).wrapping_add(1013904223);
            ((x >> 24) as i8).wrapping_sub(3)
        })
        .collect()
}

/// The same samples as cf32 wire bytes, using the cs8 format table (value / 128, exact in f32).
fn as_cf32(s: &[i8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len() * 4);
    for &v in s {
        out.extend_from_slice(&(v as f32 / 128.0).to_le_bytes());
    }
    out
}
fn as_bytes(s: &[i8]) -> Vec<u8> {
    s.iter().map(|&v| v as u8).collect()
}

fn run(mix_hz: f64, plan: &[(usize, bool)]) -> Vec<f32> {
    // plan: (samples in this frame, send as cf32)
    let total: usize = plan.iter().map(|p| p.0).sum();
    let data = cs8(total);
    let mut p = Pipeline::new(&cfg(Format::Cs8, mix_hz)).unwrap();
    let mut at = 0usize;
    for &(n, cf) in plan {
        let part = &data[2 * at..2 * (at + n)];
        if cf {
            p.set_format(Format::Cf32);
            p.process(&as_cf32(part), at as u64).unwrap();
        } else {
            p.set_format(Format::Cs8);
            p.process(&as_bytes(part), at as u64).unwrap();
        }
        at += n;
    }
    p.captured().to_vec()
}

#[test]
fn half_cs8_half_cf32_is_bit_identical_to_all_cs8() {
    for mix in [0.0, -100_000.0] {
        let whole = run(mix, &[(4000, false)]);
        let split = run(mix, &[(2000, false), (2000, true)]);
        assert_eq!(whole.len(), split.len());
        assert!(whole.iter().zip(&split).all(|(a, b)| a.to_bits() == b.to_bits()), "mix {mix}: outputs differ");
    }
}

#[test]
fn switching_at_arbitrary_block_boundaries_is_bit_identical() {
    // Odd sizes: boundaries fall inside decimation phases and filter history.
    let plan = [(1, true), (7, false), (1023, true), (3, false), (1, true), (2500, false), (13, true), (999, true)];
    let total: usize = plan.iter().map(|p| p.0).sum();
    for mix in [0.0, 123_456.0] {
        let whole = run(mix, &[(total, false)]);
        let split = run(mix, &plan);
        assert_eq!(whole.len(), split.len());
        assert!(whole.iter().zip(&split).all(|(a, b)| a.to_bits() == b.to_bits()), "mix {mix}: outputs differ");
    }
}

#[test]
fn frame_size_is_checked_against_the_current_format() {
    let mut p = Pipeline::new(&cfg(Format::Cs8, 0.0)).unwrap();
    p.process(&[1, 2, 3, 4], 0).unwrap();
    p.set_format(Format::Cf32);
    // 4 bytes is two cs8 samples but not a whole cf32 sample
    assert_eq!(p.process(&[1, 2, 3, 4], 2).unwrap_err().code(), "MalformedFrame");
    assert_eq!(p.format(), Format::Cf32);
    p.process(&[0u8; 8], 2).unwrap();
}

#[test]
fn invalid_format_text_is_rejected() {
    assert!(Format::parse("cs12").is_err());
    assert!(Format::parse("").is_err());
}

#[test]
fn mix_zero_bypass_returns_the_input_bits() {
    let mut buf: Vec<f32> = cs8(500).iter().map(|&v| v as f32 / 128.0).collect();
    let before: Vec<u32> = buf.iter().map(|v| v.to_bits()).collect();
    let mut n = Nco::new(0.0, 0.0);
    n.mix(&mut buf, 500);
    assert_eq!(before, buf.iter().map(|v| v.to_bits()).collect::<Vec<_>>());
    assert_eq!(n.phase(), 0.0);
}

#[test]
fn mix_zero_multiply_equals_the_bypass() {
    // The pre-bypass arithmetic for step 0, phase 0: (xr * 1 - xi * 0) as f32 and (xr * 0 + xi * 1) as f32.
    let data: Vec<f32> = cs8(500).iter().map(|&v| v as f32 / 128.0).chain([f32::MIN_POSITIVE, 1e30, -1e-30, 0.0]).collect();
    for pair in data.chunks(2) {
        let (xr, xi) = (pair[0] as f64, pair[1] as f64);
        let (s, c) = (2.0 * std::f64::consts::PI * 0.0f64).sin_cos();
        assert_eq!((c, s), (1.0, 0.0));
        assert_eq!(((xr * c - xi * s) as f32).to_bits(), pair[0].to_bits());
        assert_eq!(((xr * s + xi * c) as f32).to_bits(), pair[1].to_bits());
    }
}
