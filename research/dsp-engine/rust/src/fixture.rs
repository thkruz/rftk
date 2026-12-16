//! RFXF v1 reader and writer. Format: research/dsp-engine/DESIGN.md, section "Fixture format". Little-endian.
//! Header: magic "RFXF", u32 version = 1, u32 count, u32 reserved. Per entry: u32 name_len, u32 dtype, u64 count,
//! name bytes padded to 8, data padded to 8.
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Dtype {
    U8 = 0,
    I8 = 1,
    I16 = 2,
    U32 = 3,
    F32 = 4,
    F64 = 5,
}
impl Dtype {
    pub fn size(self) -> usize {
        match self {
            Dtype::U8 | Dtype::I8 => 1,
            Dtype::I16 => 2,
            Dtype::U32 | Dtype::F32 => 4,
            Dtype::F64 => 8,
        }
    }
    fn from_code(c: u32) -> Result<Dtype, String> {
        Ok(match c {
            0 => Dtype::U8,
            1 => Dtype::I8,
            2 => Dtype::I16,
            3 => Dtype::U32,
            4 => Dtype::F32,
            5 => Dtype::F64,
            _ => return Err(format!("bad dtype {c}")),
        })
    }
}
pub struct Entry {
    pub dtype: Dtype,
    pub count: usize,
    pub bytes: Vec<u8>,
}
impl Entry {
    pub fn f32(&self) -> Vec<f32> {
        self.bytes
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect()
    }
    pub fn f64(&self) -> Vec<f64> {
        self.bytes
            .chunks_exact(8)
            .map(|b| f64::from_le_bytes(b.try_into().unwrap()))
            .collect()
    }
}
fn pad8(n: usize) -> usize {
    (n + 7) & !7
}
pub fn parse(b: &[u8]) -> Result<BTreeMap<String, Entry>, String> {
    if b.len() < 16 || &b[0..4] != b"RFXF" {
        return Err("bad magic".into());
    }
    let u32at = |o: usize| u32::from_le_bytes(b[o..o + 4].try_into().unwrap());
    if u32at(4) != 1 {
        return Err("bad version".into());
    }
    let count = u32at(8);
    let mut o = 16;
    let mut out = BTreeMap::new();
    for _ in 0..count {
        let nb = u32at(o) as usize;
        let dtype = Dtype::from_code(u32at(o + 4))?;
        let n = u64::from_le_bytes(b[o + 8..o + 16].try_into().unwrap()) as usize;
        let name = String::from_utf8_lossy(&b[o + 16..o + 16 + nb]).to_string();
        o += 16 + pad8(nb);
        let len = n * dtype.size();
        out.insert(
            name,
            Entry {
                dtype,
                count: n,
                bytes: b[o..o + len].to_vec(),
            },
        );
        o += pad8(len);
    }
    Ok(out)
}
pub fn read(path: &str) -> Result<BTreeMap<String, Entry>, String> {
    parse(&std::fs::read(path).map_err(|e| e.to_string())?)
}
pub fn write(path: &str, entries: &[(&str, Dtype, &[u8], usize)]) -> Result<(), String> {
    let mut out = Vec::new();
    out.extend_from_slice(b"RFXF");
    out.extend_from_slice(&1u32.to_le_bytes());
    out.extend_from_slice(&(entries.len() as u32).to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    for (name, dt, data, count) in entries {
        out.extend_from_slice(&(name.len() as u32).to_le_bytes());
        out.extend_from_slice(&(*dt as u32).to_le_bytes());
        out.extend_from_slice(&(*count as u64).to_le_bytes());
        out.extend_from_slice(name.as_bytes());
        out.resize(out.len() + pad8(name.len()) - name.len(), 0);
        out.extend_from_slice(data);
        out.resize(out.len() + pad8(data.len()) - data.len(), 0);
    }
    std::fs::write(path, out).map_err(|e| e.to_string())
}
