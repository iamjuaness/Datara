//! Writes a Stata file, format 118 (Stata 14 and later). The format is in `help dta_118`.

use std::collections::HashSet;
use std::fs::File;
use std::io::{BufWriter, Seek, Write};
use std::path::Path;

use polars::prelude::DataFrame;

use super::cells::{Cell, Cells, Kind};

/// A longer text goes to the block of long texts.
const MAX_SHORT_TEXT: usize = 2_045;
/// The largest `long` of Stata. The numbers above are its missing values.
const MAX_LONG: i64 = 2_147_483_620;
const MIN_LONG: i64 = -2_147_483_647;
/// A `double` keeps each whole number up to this one.
const MAX_WHOLE: i64 = 1 << 53;
/// The missing values `.` of `byte`, `long` and `double`.
const MISSING_BYTE: i8 = 101;
const MISSING_LONG: i32 = 2_147_483_621;
const MISSING_DOUBLE: f64 = f64::from_bits(0x7FE0_0000_0000_0000);
/// The largest `double` of Stata.
const MAX_DOUBLE: f64 = f64::from_bits(0x7FDF_FFFF_FFFF_FFFF);
/// The days from 1960-01-01, the day 0 of Stata, to 1970-01-01.
const EPOCH_DAYS: i64 = 3_653;

/// Words that cannot be the name of a variable.
const RESERVED: [&str; 31] = [
    "_all",
    "_b",
    "_coef",
    "_cons",
    "_n",
    "_N",
    "_pi",
    "_pred",
    "_rc",
    "_skip",
    "aggregate",
    "array",
    "boolean",
    "break",
    "byte",
    "complex",
    "const",
    "double",
    "float",
    "if",
    "in",
    "int",
    "long",
    "lower",
    "numeric",
    "real",
    "strL",
    "str",
    "using",
    "void",
    "with",
];

#[derive(Clone, Copy, PartialEq)]
enum Storage {
    Byte,
    Long,
    Double,
    /// The number of bytes.
    Text(u16),
    LongText,
}

impl Storage {
    fn code(self) -> u16 {
        match self {
            Self::Byte => 65_530,
            Self::Long => 65_528,
            Self::Double => 65_526,
            Self::Text(bytes) => bytes,
            Self::LongText => 32_768,
        }
    }
}

struct Variable {
    name: String,
    cells: Cells,
    storage: Storage,
}

/// Writes the table. Stata has no empty text different from a blank, and no NaN.
pub(super) fn write(df: &DataFrame, target: &Path) -> Result<(), String> {
    let rows = df.height();
    let mut used = HashSet::new();
    let variables: Vec<Variable> = Cells::of(df)
        .map_err(|e| e.to_string())?
        .into_iter()
        .map(|cells| Variable {
            name: name(&cells.name, &mut used),
            storage: storage(&cells, rows),
            cells,
        })
        .collect();
    save(&variables, rows, target).map_err(|e| e.to_string())
}

/// The smallest storage that keeps all the values.
fn storage(cells: &Cells, rows: usize) -> Storage {
    match cells.kind() {
        Kind::Bool => Storage::Byte,
        Kind::Float | Kind::Date | Kind::Datetime => Storage::Double,
        Kind::Int => {
            let (mut low, mut high) = (0, 0);
            for row in 0..rows {
                if let Cell::Int(value) = cells.get(row) {
                    (low, high) = (low.min(value), high.max(value));
                }
            }
            if low >= MIN_LONG && high <= MAX_LONG {
                Storage::Long
            } else if low >= -MAX_WHOLE && high <= MAX_WHOLE {
                Storage::Double
            } else {
                Storage::Text(20)
            }
        }
        Kind::Text => {
            let longest = (0..rows)
                .map(|row| match cells.get(row) {
                    Cell::Text(text) => text.len(),
                    _ => 0,
                })
                .max()
                .unwrap_or(0);
            match u16::try_from(longest) {
                Ok(bytes) if longest <= MAX_SHORT_TEXT => Storage::Text(bytes.max(1)),
                _ => Storage::LongText,
            }
        }
    }
}

/// A name with letters, digits and `_`, with a maximum of 32 characters, that no other variable has.
fn name(text: &str, used: &mut HashSet<String>) -> String {
    let mut clean: String = text
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { '_' })
        .collect();
    let typed = clean
        .strip_prefix("str")
        .is_some_and(|rest| !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()));
    if typed
        || RESERVED.contains(&clean.as_str())
        || !clean.starts_with(|c: char| c == '_' || c.is_alphabetic())
    {
        clean.insert(0, '_');
    }
    let cut = |limit: usize| clean.chars().take(limit).collect::<String>();
    let mut found = cut(32);
    let mut number = 2;
    while !used.insert(found.clone()) {
        let end = format!("_{number}");
        found = format!("{}{end}", cut(32 - end.len()));
        number += 1;
    }
    found
}

/// A text in a field with a fixed number of bytes. A character is never cut.
fn field(text: &str, bytes: usize) -> Vec<u8> {
    let mut end = text.len().min(bytes - 1);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    let mut field = text.as_bytes()[..end].to_vec();
    field.resize(bytes, 0);
    field
}

/// The label of a variable has a maximum of 80 characters.
fn label(text: &str) -> String {
    text.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(80)
        .collect()
}

fn save(variables: &[Variable], rows: usize, target: &Path) -> std::io::Result<()> {
    let mut out = BufWriter::new(File::create(target)?);
    let count = u16::try_from(variables.len())
        .ok()
        .filter(|count| *count <= 32_767)
        .ok_or_else(|| std::io::Error::other("Stata holds a maximum of 32767 variables."))?;
    let mut places: Vec<u64> = vec![0];

    write!(
        out,
        "<stata_dta><header><release>118</release><byteorder>LSF</byteorder><K>"
    )?;
    out.write_all(&count.to_le_bytes())?;
    write!(out, "</K><N>")?;
    out.write_all(&(rows as u64).to_le_bytes())?;
    write!(out, "</N><label>")?;
    out.write_all(&0_u16.to_le_bytes())?;
    write!(out, "</label><timestamp>")?;
    out.write_all(&[0])?;
    write!(out, "</timestamp></header>")?;

    // The map has the place of each part. The real numbers go in at the end.
    places.push(out.stream_position()?);
    write!(out, "<map>")?;
    let map = out.stream_position()?;
    out.write_all(&[0; 14 * 8])?;
    write!(out, "</map>")?;

    places.push(out.stream_position()?);
    write!(out, "<variable_types>")?;
    for variable in variables {
        out.write_all(&variable.storage.code().to_le_bytes())?;
    }
    write!(out, "</variable_types>")?;
    places.push(out.stream_position()?);
    write!(out, "<varnames>")?;
    for variable in variables {
        out.write_all(&field(&variable.name, 129))?;
    }
    write!(out, "</varnames>")?;
    places.push(out.stream_position()?);
    write!(out, "<sortlist>")?;
    out.write_all(&vec![0; (variables.len() + 1) * 2])?;
    write!(out, "</sortlist>")?;
    places.push(out.stream_position()?);
    write!(out, "<formats>")?;
    for variable in variables {
        let format = match (variable.cells.kind(), variable.storage) {
            (Kind::Date, _) => "%td".to_owned(),
            (Kind::Datetime, _) => "%tc".to_owned(),
            (_, Storage::Byte) => "%8.0g".to_owned(),
            (_, Storage::Long) => "%12.0g".to_owned(),
            (_, Storage::Double) => "%16.0g".to_owned(),
            (_, Storage::Text(bytes)) => format!("%{bytes}s"),
            (_, Storage::LongText) => "%9s".to_owned(),
        };
        out.write_all(&field(&format, 57))?;
    }
    write!(out, "</formats>")?;
    places.push(out.stream_position()?);
    write!(out, "<value_label_names>")?;
    out.write_all(&vec![0; variables.len() * 129])?;
    write!(out, "</value_label_names>")?;
    places.push(out.stream_position()?);
    write!(out, "<variable_labels>")?;
    for variable in variables {
        out.write_all(&field(&label(&variable.cells.name), 321))?;
    }
    write!(out, "</variable_labels>")?;
    places.push(out.stream_position()?);
    write!(out, "<characteristics></characteristics>")?;

    places.push(out.stream_position()?);
    write!(out, "<data>")?;
    for row in 0..rows {
        for (index, variable) in variables.iter().enumerate() {
            cell(&mut out, variable, index, row)?;
        }
    }
    write!(out, "</data>")?;
    places.push(out.stream_position()?);
    write!(out, "<strls>")?;
    for row in 0..rows {
        for (index, variable) in variables.iter().enumerate() {
            if let (Storage::LongText, Cell::Text(text)) =
                (variable.storage, variable.cells.get(row))
                && !text.is_empty()
            {
                let bytes = u32::try_from(text.len() + 1).map_err(std::io::Error::other)?;
                write!(out, "GSO")?;
                out.write_all(&(index as u32 + 1).to_le_bytes())?;
                out.write_all(&(row as u64 + 1).to_le_bytes())?;
                out.write_all(&[130])?;
                out.write_all(&bytes.to_le_bytes())?;
                out.write_all(text.as_bytes())?;
                out.write_all(&[0])?;
            }
        }
    }
    write!(out, "</strls>")?;
    places.push(out.stream_position()?);
    write!(out, "<value_labels></value_labels>")?;
    places.push(out.stream_position()?);
    write!(out, "</stata_dta>")?;
    places.push(out.stream_position()?);

    out.seek(std::io::SeekFrom::Start(map))?;
    for place in places {
        out.write_all(&place.to_le_bytes())?;
    }
    out.flush()
}

fn cell(
    out: &mut impl Write,
    variable: &Variable,
    index: usize,
    row: usize,
) -> std::io::Result<()> {
    let cell = variable.cells.get(row);
    match variable.storage {
        Storage::Byte => {
            let value = match cell {
                Cell::Bool(value) => i8::from(value),
                _ => MISSING_BYTE,
            };
            out.write_all(&value.to_le_bytes())
        }
        Storage::Long => {
            let value = match cell {
                Cell::Int(value) => i32::try_from(value).unwrap_or(MISSING_LONG),
                _ => MISSING_LONG,
            };
            out.write_all(&value.to_le_bytes())
        }
        Storage::Double => out.write_all(&double(cell).to_le_bytes()),
        Storage::Text(bytes) => {
            let number;
            let text = match cell {
                Cell::Text(text) => text,
                Cell::Int(value) => {
                    number = value.to_string();
                    &number
                }
                _ => "",
            };
            // The storage has the length of the longest text, so the text always fits.
            out.write_all(text.as_bytes())?;
            out.write_all(&vec![0; usize::from(bytes) - text.len()])
        }
        Storage::LongText => {
            let used = matches!(cell, Cell::Text(text) if !text.is_empty());
            // Two bytes for the variable and six bytes for the row. An empty text has zeros.
            let (variable, row) = if used {
                (index as u64 + 1, row as u64 + 1)
            } else {
                (0, 0)
            };
            out.write_all(&(variable | (row << 16)).to_le_bytes())
        }
    }
}

#[expect(
    clippy::cast_precision_loss,
    reason = "the storage check keeps the numbers exact"
)]
fn double(cell: Cell<'_>) -> f64 {
    let epoch = jiff::civil::date(1970, 1, 1);
    match cell {
        Cell::Int(value) => value as f64,
        Cell::Float(value) if value.is_finite() && value.abs() <= MAX_DOUBLE => value,
        Cell::Date(date) => (date.duration_since(epoch).as_hours() / 24 + EPOCH_DAYS) as f64,
        Cell::Datetime(at) => {
            let millis = at.duration_since(epoch.at(0, 0, 0, 0)).as_millis() as f64;
            millis + (EPOCH_DAYS * 86_400_000) as f64
        }
        _ => MISSING_DOUBLE,
    }
}
