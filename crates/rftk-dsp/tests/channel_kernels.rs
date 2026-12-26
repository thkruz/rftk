//! The fast paths of the mixer and the filter against plain definitions written out here.
use rftk_dsp::fir::Fir;
use rftk_dsp::nco::{exact_phase, Nco};
use std::f64::consts::PI;

fn noise(floats: usize, seed: u32) -> Vec<f32> {
    let mut x = seed;
    (0..floats)
        .map(|_| {
            x = x.wrapping_mul(1664525).wrapping_add(1013904223);
            (x >> 8) as f32 / 8_388_608.0 - 1.0
        })
        .collect()
}
/// Block lengths that repeat until `n` samples are used.
fn blocks(plan: &[usize], n: usize) -> Vec<usize> {
    let mut left = n;
    plan.iter()
        .cycle()
        .map_while(|&b| {
            let take = b.min(left);
            left -= take;
            (take > 0).then_some(take)
        })
        .collect()
}
fn bits(x: &[f32]) -> Vec<u32> {
    x.iter().map(|v| v.to_bits()).collect()
}

/// y[m] = sum over k = 0, 1, ... of h[k] x[mD - k], one f32 addition per term in that order, zeros before the start.
fn plain_filter(taps: &[f64], decimation: usize, x: &[f32]) -> Vec<f32> {
    let n = x.len() / 2;
    let mut out = Vec::new();
    for j in (0..n).step_by(decimation) {
        for part in 0..2 {
            let mut a = 0.0f32;
            for (k, &h) in taps.iter().enumerate() {
                let v = if k <= j { x[2 * (j - k) + part] } else { 0.0 };
                a += h as f32 * v;
            }
            out.push(a);
        }
    }
    out
}

#[test]
fn filter_is_bit_identical_to_the_plain_sum_for_every_length_decimation_and_chunking() {
    let n = 3000;
    let x = noise(2 * n, 7);
    for taps_len in [1usize, 2, 5, 31, 161] {
        let taps: Vec<f64> = noise(taps_len, 99).iter().map(|&t| t as f64 / 3.0).collect();
        for decimation in [1usize, 2, 3, 4, 7, 200] {
            let want = bits(&plain_filter(&taps, decimation, &x));
            for plan in [&[3000usize][..], &[7], &[1, 512, 3, 161, 160, 64], &[13, 800]] {
                let mut f = Fir::new(&taps, decimation, false, 3000);
                let mut out = vec![0.0f32; 2 * (n / decimation + 1)];
                let (mut at, mut m) = (0, 0);
                for b in blocks(plan, n) {
                    m += f.process(&x[2 * at..2 * (at + b)], b, &mut out[2 * m..]);
                    at += b;
                }
                assert_eq!(m, n.div_ceil(decimation));
                assert_eq!(
                    bits(&out[..2 * m]),
                    want,
                    "{taps_len} taps, decimation {decimation}, blocks {plan:?}"
                );
            }
        }
    }
}

const OFFSETS: [f64; 6] = [-0.175, 0.35, -0.35, 1.0 / 3.0, 1.234e-7, -0.4999];

/// Largest distance between the mixed samples and x * exp(j 2 pi phase), with the phase of each sample from exact integer
/// arithmetic. `first` is the distance of the first sample from the phase reference.
fn worst_error(step: f64, phase0: f64, first: i128, x: &[f32], y: &[f32]) -> f64 {
    let mut worst = 0.0f64;
    for (i, (a, b)) in x.as_chunks::<2>().0.iter().zip(y.as_chunks::<2>().0).enumerate() {
        let (s, c) = (2.0 * PI * exact_phase(phase0, step, first + i as i128)).sin_cos();
        let (xr, xi) = (a[0] as f64, a[1] as f64);
        worst = worst
            .max((xr * c - xi * s - b[0] as f64).abs())
            .max((xr * s + xi * c - b[1] as f64).abs());
    }
    worst
}
/// Inputs are below 1 in each part, so outputs are below 2: half an f32 step there is 2^-24. The rest is room for the f64 work.
const ROUNDING: f64 = 5.97e-8;

#[test]
fn mixer_stays_exact_to_f32_rounding_over_a_long_stream() {
    let (block, count) = (100_003usize, 40usize); // four million samples; the length shares no factor with the group
    let x = noise(2 * block, 3);
    for step in OFFSETS {
        let mut nco = Nco::new(step, 0.3);
        let mut y = Vec::new();
        for _ in 0..count {
            y.clone_from(&x);
            nco.mix(&mut y, block);
        }
        let e = worst_error(step, 0.3, (block * (count - 1)) as i128, &x, &y);
        assert!(e <= ROUNDING, "offset {step}: error {e:e} in the last block");
        let p = nco.phase() - exact_phase(0.3, step, (block * count) as i128);
        assert!((p - p.round()).abs() < 2e-12, "offset {step}: phase error {p:e} cycles");
    }
}

#[test]
fn mixer_is_bit_identical_for_every_chunking() {
    let n = 5000;
    let x = noise(2 * n, 21);
    for step in OFFSETS {
        let mut whole = x.clone();
        let mut a = Nco::new(step, 0.1);
        a.mix(&mut whole, n);
        for plan in [&[1usize][..], &[7], &[255, 1, 256, 257], &[1000, 3]] {
            let mut y = x.clone();
            let mut b = Nco::new(step, 0.1);
            let mut at = 0;
            for len in blocks(plan, n) {
                b.mix(&mut y[2 * at..], len);
                at += len;
            }
            assert_eq!(bits(&y), bits(&whole), "offset {step}, blocks {plan:?}");
            assert_eq!(a.phase().to_bits(), b.phase().to_bits(), "phase, offset {step}, blocks {plan:?}");
        }
    }
}

#[test]
fn mixer_restarts_mid_group_at_the_right_phase() {
    let x = noise(2 * 700, 5);
    for step in OFFSETS {
        let mut nco = Nco::new(step, 0.6);
        let mut fresh = x.clone();
        nco.mix(&mut fresh, 700); // ends part of the way through a group
        for offset in [1i128, 255, 700, 123_456_789_012, -5] {
            nco.set_offset(offset);
            assert_eq!(nco.phase(), exact_phase(0.6, step, offset));
            let mut y = x.clone();
            nco.mix(&mut y, 700);
            let e = worst_error(step, 0.6, offset, &x, &y);
            assert!(e <= ROUNDING, "offset {step}, restart at {offset}: error {e:e}");
        }
        nco.reset();
        let mut y = x.clone();
        nco.mix(&mut y, 700);
        assert_eq!(bits(&y), bits(&fresh), "a reset repeats the first run");
    }
}
