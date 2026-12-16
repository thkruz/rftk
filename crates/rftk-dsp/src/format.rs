//! Wire formats (API.md section 2.1.1).
use crate::error::DspError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Cf32,
    Cs16,
    Cs8,
    Cu8,
}

impl Format {
    pub fn parse(s: &str) -> Result<Format, DspError> {
        match s {
            "cf32" => Ok(Format::Cf32),
            "cs16" => Ok(Format::Cs16),
            "cs8" => Ok(Format::Cs8),
            "cu8" => Ok(Format::Cu8),
            other => Err(DspError::UnsupportedFormat(format!("unknown IQ format '{other}'"))),
        }
    }
    /// Bytes of one real component.
    pub fn component_bytes(self) -> usize {
        match self {
            Format::Cf32 => 4,
            Format::Cs16 => 2,
            Format::Cs8 | Format::Cu8 => 1,
        }
    }
    pub fn bytes_per_sample(self) -> usize {
        2 * self.component_bytes()
    }
    /// Complex sample count of a wire buffer, or `MalformedFrame` when the length is not a whole number of I,Q pairs
    /// or the buffer is empty.
    pub fn sample_count(self, byte_len: usize) -> Result<usize, DspError> {
        let b = self.bytes_per_sample();
        if byte_len == 0 {
            return Err(DspError::MalformedFrame("empty frame".into()));
        }
        if !byte_len.is_multiple_of(b) {
            return Err(DspError::MalformedFrame(format!(
                "{byte_len} bytes is not a whole number of {b}-byte IQ pairs"
            )));
        }
        Ok(byte_len / b)
    }
}
