//! Reads JSON Lines: one JSON object for each line. The keys become the columns.
//! Read `docs/development/plugins.md` for the interface.

use std::fmt::Write;

use serde_json::{Map, Value};

const MANIFEST: &str = r#"{"abi":1,"id":"json-lines","name":"JSON Lines","version":"1.0.0","extensions":["jsonl","ndjson"]}"#;

/// Gives memory for the input to Datara.
#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: u32) -> *mut u8 {
    Box::leak(vec![0_u8; len as usize].into_boxed_slice()).as_mut_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn describe() -> u64 {
    slice(MANIFEST.as_bytes())
}

/// Returns the CSV text, or an empty result if the input is not valid.
///
/// # Safety
///
/// `input` must come from [`alloc`] with the same `len`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn convert(input: *const u8, len: u32) -> u64 {
    // SAFETY: Datara calls `alloc(len)` and writes `len` bytes before this call.
    let input = unsafe { std::slice::from_raw_parts(input, len as usize) };
    let csv = std::str::from_utf8(input).ok().and_then(to_csv);
    // Datara drops the instance after the call, so the memory can leak.
    slice(Box::leak(csv.unwrap_or_default().into_boxed_str()).as_bytes())
}

/// The address in the high 32 bits and the length in the low 32 bits.
fn slice(bytes: &[u8]) -> u64 {
    ((bytes.as_ptr() as u64) << 32) | bytes.len() as u64
}

fn to_csv(text: &str) -> Option<String> {
    let rows: Vec<Map<String, Value>> = text
        .trim_start_matches('\u{feff}')
        .lines()
        .filter(|line| !line.trim().is_empty())
        .map(serde_json::from_str)
        .collect::<Result<_, _>>()
        .ok()?;
    // The columns keep the order in which the file shows them. The map finds a repeated name fast.
    let mut columns: Map<String, Value> = Map::new();
    for key in rows.iter().flat_map(Map::keys) {
        if !columns.contains_key(key) {
            columns.insert(key.clone(), Value::Null);
        }
    }
    if columns.is_empty() {
        return None;
    }
    let mut csv = String::new();
    let header: Vec<String> = columns.keys().map(|c| quote(c)).collect();
    writeln!(csv, "{}", header.join(",")).ok()?;
    for row in &rows {
        let cells: Vec<String> = columns.keys().map(|c| cell(row.get(c))).collect();
        writeln!(csv, "{}", cells.join(",")).ok()?;
    }
    Some(csv)
}

fn cell(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(text)) => quote(text),
        // Numbers and booleans have no quotes. A list or a record stays as JSON text.
        Some(Value::Array(_) | Value::Object(_)) => {
            quote(&value.map(Value::to_string).unwrap_or_default())
        }
        Some(value) => value.to_string(),
    }
}

fn quote(text: &str) -> String {
    format!("\"{}\"", text.replace('"', "\"\""))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn objects_become_rows_with_all_columns() {
        let csv = to_csv("{\"b\":1,\"a\":\"x, \\\"y\\\"\"}\n\n{\"a\":null,\"c\":[1,2]}\n").unwrap();
        assert_eq!(csv, "\"b\",\"a\",\"c\"\n1,\"x, \"\"y\"\"\",\n,,\"[1,2]\"\n");
        assert!(to_csv("{\"a\":1}\nnot json").is_none());
        assert!(to_csv("").is_none());
    }
}
