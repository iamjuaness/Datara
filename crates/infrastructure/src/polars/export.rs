//! Writes a stored Parquet dataset in the format of another tool (spec 11.11).

use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

use datara_domain::dataset::{ExportFormat, MAX_XLSX_ROWS};
use datara_domain::error::{DomainError, ErrorCode};
use polars::prelude::*;
use rust_xlsxwriter::{ExcelDateTime, Format, Workbook, Worksheet, XlsxError};

use super::cells::{Cell, Cells, Kind};
use super::database::Database;
use super::stata;

/// The maximum number of columns in an XLSX sheet.
const MAX_XLSX_COLUMNS: usize = 16_384;
/// The maximum number of characters in an XLSX cell.
const MAX_XLSX_CHARS: usize = 32_767;
/// Excel keeps 15 digits of a number. A longer whole number stays complete as text.
const MAX_XLSX_INT: u64 = 999_999_999_999_999;

/// Writes `source` to `target` in `format` and returns the number of rows.
/// The data goes to a temporary file first, so a failed export does not change `target`.
pub(super) fn export(
    source: &Path,
    format: ExportFormat,
    target: &Path,
) -> Result<u64, DomainError> {
    let partial = partial_path(target);
    // The database writer opens an existing file. A partial file of an old export has no value.
    let _ = fs::remove_file(&partial);
    let rows = write(source, format, &partial).and_then(|rows| {
        fs::rename(&partial, target).map_err(|e| save_error(target, &e.to_string()))?;
        Ok(rows)
    });
    if rows.is_err() {
        let _ = fs::remove_file(&partial);
    }
    rows
}

fn write(source: &Path, format: ExportFormat, partial: &Path) -> Result<u64, DomainError> {
    if format == ExportFormat::Parquet {
        // The stored file is already Parquet: a copy keeps the exact data and types.
        fs::copy(source, partial).map_err(|e| save_error(partial, &e.to_string()))?;
        let rows = super::explorer::scan(partial)?
            .select([len()])
            .collect()
            .map_err(|e| save_error(partial, &e.to_string()))?;
        return Ok(rows
            .column("len")
            .ok()
            .and_then(|c| c.get(0).ok())
            .and_then(|v| v.extract::<u64>())
            .unwrap_or(0));
    }
    // shortcut: the export loads the version in memory. Use a streaming sink if versions get bigger than memory.
    let mut df = super::explorer::scan(source)?
        .collect()
        .map_err(|e| save_error(source, &e.to_string()))?;
    write_frame(&mut df, format, partial)?;
    Ok(df.height() as u64)
}

/// Writes a table to a new file.
pub(super) fn write_frame(
    df: &mut DataFrame,
    format: ExportFormat,
    target: &Path,
) -> Result<(), DomainError> {
    let error = |detail: String| save_error(target, &detail);
    let create = || File::create(target).map_err(|e| save_error(target, &e.to_string()));
    match format {
        ExportFormat::Csv => CsvWriter::new(create()?)
            .include_header(true)
            .finish(df)
            .map_err(|e| error(e.to_string())),
        ExportFormat::Parquet => ParquetWriter::new(create()?)
            .finish(df)
            .map(|_| ())
            .map_err(|e| error(e.to_string())),
        // Old versions of the readers do not know the new text type of Arrow.
        ExportFormat::Feather => IpcWriter::new(create()?)
            .with_compat_level(CompatLevel::oldest())
            .finish(df)
            .map_err(|e| error(e.to_string())),
        ExportFormat::Json | ExportFormat::Jsonl => {
            write_json(df, format == ExportFormat::Jsonl, create()?).map_err(error)
        }
        ExportFormat::Dta => stata::write(df, target).map_err(error),
        ExportFormat::Sqlite => {
            let mut database = Database::create(target).map_err(error)?;
            database.add_table("data", df).map_err(error)?;
            database.close().map_err(error)
        }
        ExportFormat::Xlsx => {
            let mut workbook = Workbook::new();
            write_sheet(workbook.add_worksheet(), "data", df)?;
            workbook.save(target).map_err(|e| error(e.to_string()))
        }
    }
}

/// Writes an object for each row. A NaN or an infinity is null, because JSON has none.
fn write_json(df: &DataFrame, lines: bool, file: File) -> Result<(), String> {
    fn save(df: &DataFrame, lines: bool, file: File) -> Result<(), Box<dyn std::error::Error>> {
        let mut out = BufWriter::new(file);
        let columns = Cells::of(df)?;
        let keys: Vec<String> = columns
            .iter()
            .map(|c| serde_json::to_string(&c.name))
            .collect::<Result<_, _>>()?;
        out.write_all(if lines { b"" } else { b"[" })?;
        for row in 0..df.height() {
            out.write_all(match (row, lines) {
                (0, true) => b"",
                (0, false) | (_, true) => b"\n",
                _ => b",\n",
            })?;
            for (index, (column, key)) in columns.iter().zip(&keys).enumerate() {
                write!(out, "{}{key}:", if index == 0 { '{' } else { ',' })?;
                match column.get(row) {
                    Cell::Null => out.write_all(b"null")?,
                    Cell::Int(value) => write!(out, "{value}")?,
                    Cell::Float(value) => serde_json::to_writer(&mut out, &value)?,
                    Cell::Bool(value) => write!(out, "{value}")?,
                    Cell::Text(value) => serde_json::to_writer(&mut out, value)?,
                    Cell::Date(value) => write!(out, "\"{value}\"")?,
                    Cell::Datetime(value) => write!(out, "\"{value}\"")?,
                }
            }
            out.write_all(b"}")?;
        }
        out.write_all(if lines { b"\n" } else { b"\n]\n" })?;
        out.flush()?;
        Ok(())
    }
    save(df, lines, file).map_err(|e| e.to_string())
}

/// Writes one sheet with its names in the first row. Numbers, dates and booleans keep their cell
/// type. A text is always a text cell, so `=1+1` is not a formula.
pub(super) fn write_sheet(
    sheet: &mut Worksheet,
    table: &str,
    df: &DataFrame,
) -> Result<(), DomainError> {
    let limit = |message: String| DomainError::new(ErrorCode::ValidationFailed, message);
    if df.height() as u64 > MAX_XLSX_ROWS {
        return Err(limit(format!(
            "An XLSX sheet holds a maximum of {MAX_XLSX_ROWS} rows. The table {table} has {} rows. Export it as CSV or Parquet.",
            df.height()
        )));
    }
    if df.width() > MAX_XLSX_COLUMNS {
        return Err(limit(format!(
            "An XLSX sheet holds a maximum of {MAX_XLSX_COLUMNS} columns. The table {table} has {} columns. Export it as CSV or Parquet.",
            df.width()
        )));
    }
    let xlsx_error = |e: XlsxError| match e {
        XlsxError::MaxStringLengthExceeded => limit(format!(
            "An XLSX cell holds a maximum of {MAX_XLSX_CHARS} characters. The table {table} has a longer text. Export it as CSV or Parquet."
        )),
        e => save_error(Path::new(table), &e.to_string()),
    };
    let day = Format::new().set_num_format("yyyy-mm-dd");
    let moment = Format::new().set_num_format("yyyy-mm-dd hh:mm:ss");
    let head = Format::new().set_bold().set_background_color("DDE3EA");
    let columns = Cells::of(df).map_err(|e| save_error(Path::new(table), &e.to_string()))?;
    // The limits above keep each index in range.
    for (col, column) in (0_u16..).zip(&columns) {
        sheet
            .write_string_with_format(0, col, &column.name, &head)
            .map_err(xlsx_error)?;
        let width = match column.kind() {
            Kind::Datetime => 20,
            Kind::Text => 24,
            _ => 12,
        };
        let width = width.max(column.name.chars().count().min(40) + 2);
        sheet
            .set_column_width(col, u16::try_from(width).unwrap_or(24))
            .map_err(xlsx_error)?;
        for (row, index) in (1_u32..).zip(0..df.height()) {
            let written = match column.get(index) {
                Cell::Null => continue,
                #[expect(
                    clippy::cast_precision_loss,
                    reason = "the number has 15 digits or less"
                )]
                Cell::Int(value) if value.unsigned_abs() <= MAX_XLSX_INT => {
                    sheet.write_number(row, col, value as f64)
                }
                Cell::Int(value) => sheet.write_string(row, col, value.to_string()),
                Cell::Float(value) if value.is_finite() => sheet.write_number(row, col, value),
                // Excel has no NaN or infinity: write them as text.
                Cell::Float(value) => sheet.write_string(row, col, value.to_string()),
                Cell::Bool(value) => sheet.write_boolean(row, col, value),
                Cell::Text(value) => sheet.write_string(row, col, value),
                // The first day of Excel is in 1900. An older date is text.
                Cell::Date(value) => match excel_date(value.at(0, 0, 0, 0)) {
                    Some(date) => sheet.write_datetime_with_format(row, col, date, &day),
                    None => sheet.write_string(row, col, value.to_string()),
                },
                Cell::Datetime(value) => match excel_date(value) {
                    Some(date) => sheet.write_datetime_with_format(row, col, date, &moment),
                    None => sheet.write_string(row, col, value.to_string()),
                },
            };
            written.map_err(xlsx_error)?;
        }
    }
    sheet.set_freeze_panes(1, 0).map_err(xlsx_error)?;
    Ok(())
}

/// Excel has the wrong day 1900-02-29, so the dates before March of 1900 are not exact.
fn excel_date(at: jiff::civil::DateTime) -> Option<ExcelDateTime> {
    if at.date() < jiff::civil::date(1900, 3, 1) {
        return None;
    }
    let part = |value: i8| u8::try_from(value).ok();
    ExcelDateTime::from_ymd(
        u16::try_from(at.year()).ok()?,
        part(at.month())?,
        part(at.day())?,
    )
    .ok()?
    .and_hms_milli(
        u16::try_from(at.hour()).ok()?,
        part(at.minute())?,
        part(at.second())?,
        u16::try_from(at.millisecond()).ok()?,
    )
    .ok()
}

/// `target` with `.partial` after its full name, for example `sales.csv.partial`.
pub(super) fn partial_path(target: &Path) -> PathBuf {
    let mut name = OsString::from(target.as_os_str());
    name.push(".partial");
    PathBuf::from(name)
}

pub(super) fn save_error(path: &Path, detail: &str) -> DomainError {
    DomainError::new(
        ErrorCode::StorageError,
        "The export file could not be saved.",
    )
    .with_detail(format!("{}: {detail}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use calamine::{Data, Reader, Xlsx, open_workbook};

    fn stored(dir: &tempfile::TempDir) -> PathBuf {
        let path = dir.path().join("v1.parquet");
        let mut df = df!(
            "product" => [Some("Coffee"), Some("Tea"), None],
            "quantity" => [Some(3_i64), None, Some(5)],
            "price" => [4.5, f64::NAN, 1.0],
            "paid" => [true, false, true],
        )
        .unwrap();
        ParquetWriter::new(File::create(&path).unwrap())
            .finish(&mut df)
            .unwrap();
        path
    }

    #[test]
    fn exports_each_format_with_the_same_rows() {
        let dir = tempfile::tempdir().unwrap();
        let source = stored(&dir);

        let csv = dir.path().join("out.csv");
        assert_eq!(export(&source, ExportFormat::Csv, &csv).unwrap(), 3);
        assert_eq!(
            fs::read_to_string(&csv).unwrap(),
            "product,quantity,price,paid\nCoffee,3,4.5,true\nTea,,NaN,false\n,5,1.0,true\n"
        );

        let parquet = dir.path().join("out.parquet");
        assert_eq!(export(&source, ExportFormat::Parquet, &parquet).unwrap(), 3);
        assert_eq!(fs::read(&parquet).unwrap(), fs::read(&source).unwrap());

        let xlsx = dir.path().join("out.xlsx");
        assert_eq!(export(&source, ExportFormat::Xlsx, &xlsx).unwrap(), 3);
        let mut book: Xlsx<_> = open_workbook(&xlsx).unwrap();
        let range = book.worksheet_range_at(0).unwrap().unwrap();
        let cells: Vec<Vec<Data>> = range.rows().map(<[Data]>::to_vec).collect();
        assert_eq!(cells[0][0], Data::String("product".into()));
        assert_eq!(cells[1][1], Data::Float(3.0));
        assert_eq!(cells[2][1], Data::Empty);
        assert_eq!(cells[2][2], Data::String("NaN".into()));
        assert_eq!(cells[2][3], Data::Bool(false));
        assert_eq!(cells[3][0], Data::Empty);

        assert!(fs::read_dir(dir.path()).unwrap().all(|e| {
            !e.unwrap()
                .file_name()
                .to_string_lossy()
                .ends_with(".partial")
        }));
    }

    #[test]
    fn a_failed_export_keeps_the_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("out.csv");
        fs::write(&target, "old").unwrap();
        let err = export(&dir.path().join("none.parquet"), ExportFormat::Csv, &target).unwrap_err();
        assert_eq!(fs::read_to_string(&target).unwrap(), "old");
        assert!(!partial_path(&target).exists());
        assert_ne!(err.code(), ErrorCode::InternalError);
    }
}
