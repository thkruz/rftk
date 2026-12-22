//! Wire bytes to full-scale f32 (API.md section 2.1.1): cs8 v/128, cs16 v/32768, cu8 (b-127.5)/127.5, cf32 unchanged.
//! Output is interleaved I,Q; `dst.len()` must be at least `2 * count`.
use crate::format::Format;

pub fn convert(format: Format, src: &[u8], dst: &mut [f32]) {
    match format {
        Format::Cf32 => {
            for (d, c) in dst.iter_mut().zip(src.as_chunks::<4>().0.iter()) {
                *d = f32::from_le_bytes([c[0], c[1], c[2], c[3]]);
            }
        }
        Format::Cs16 => {
            for (d, c) in dst.iter_mut().zip(src.as_chunks::<2>().0.iter()) {
                *d = i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0;
            }
        }
        Format::Cs8 => {
            for (d, b) in dst.iter_mut().zip(src) {
                *d = (*b as i8) as f32 / 128.0;
            }
        }
        Format::Cu8 => {
            for (d, b) in dst.iter_mut().zip(src) {
                *d = (*b as f32 - 127.5) / 127.5;
            }
        }
    }
}
