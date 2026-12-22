//! IQ byte to float32 conversion. u8: (b - 127.5) / 127.5 (RTL-SDR offset binary). i8: b / 128 (HackRF).
pub fn iq_u8_to_f32(src: &[u8], dst: &mut [f32]) {
    const K: f32 = 1.0 / 127.5;
    for (d, s) in dst.iter_mut().zip(src) {
        *d = (*s as f32 - 127.5) * K;
    }
}
pub fn iq_i8_to_f32(src: &[i8], dst: &mut [f32]) {
    for (d, s) in dst.iter_mut().zip(src) {
        *d = *s as f32 * 0.0078125;
    }
}
