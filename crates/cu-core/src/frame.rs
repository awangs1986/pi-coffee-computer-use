use serde::Serialize;
use std::io::{self, BufRead, Read, Write};

pub const REQUEST_LIMIT: usize = 2 * 1024 * 1024;
pub const RESPONSE_LIMIT: usize = 48 * 1024 * 1024;

/// A complete UTF-8 JSON line. Oversize, truncated and invalid input are fatal
/// to this stream. A receiver must close instead of assigning subsequent bytes
/// to another request.
pub fn read_frame(
    input: &mut impl BufRead,
    buffer: &mut Vec<u8>,
    limit: usize,
) -> io::Result<bool> {
    buffer.clear();
    let received = input.take(limit as u64 + 1).read_until(b'\n', buffer)?;
    if received == 0 {
        return Ok(false);
    }
    if received > limit || buffer.pop() != Some(b'\n') || std::str::from_utf8(buffer).is_err() {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid_frame"));
    }
    Ok(true)
}

pub fn write_frame(
    output: &mut impl Write,
    message: &impl Serialize,
    limit: usize,
) -> io::Result<()> {
    let encoded = serde_json::to_vec(message)?;
    if encoded.len() >= limit {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "frame_too_large",
        ));
    }
    output.write_all(&encoded)?;
    output.write_all(b"\n")?;
    output.flush()
}
