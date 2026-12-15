//! Error type. Codes match `DspErrorCode` in `@rftk/dsp-types`.
use std::fmt;

#[derive(Debug, Clone, PartialEq)]
pub enum DspError {
    InvalidParameter(String),
    UnsupportedFormat(String),
    ResourceLimitExceeded(String),
    MalformedFrame(String),
    AbiMismatch { expected: u32, got: u32 },
}

impl DspError {
    pub fn code(&self) -> &'static str {
        match self {
            DspError::InvalidParameter(_) => "InvalidParameter",
            DspError::UnsupportedFormat(_) => "UnsupportedFormat",
            DspError::ResourceLimitExceeded(_) => "ResourceLimitExceeded",
            DspError::MalformedFrame(_) => "MalformedFrame",
            DspError::AbiMismatch { .. } => "BackendIncompatible",
        }
    }
}

impl fmt::Display for DspError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DspError::InvalidParameter(m)
            | DspError::UnsupportedFormat(m)
            | DspError::ResourceLimitExceeded(m)
            | DspError::MalformedFrame(m) => write!(f, "{}: {}", self.code(), m),
            DspError::AbiMismatch { expected, got } => write!(f, "BackendIncompatible: ABI {got} loaded, {expected} required"),
        }
    }
}
impl std::error::Error for DspError {}
