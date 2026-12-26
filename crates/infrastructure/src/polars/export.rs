//! Writes a stored Parquet dataset as CSV, Parquet or XLSX (spec 11.11).

use std::ffi::OsString;
use std::fs::{self, File};
use std::path::{Path, PathBuf};

use datara_domain::dataset::{ExportFormat, MAX_XLSX_ROWS};
use datara_domain::error::{DomainError, ErrorCode};
use polars::prelude::*;
use rust_xlsxwriter::Workbook;

/// The maximum number of columns in an XLSX sheet.
const MAX_XLSX_COLUMNS: usize = 16_384;

/// Writes `source` to `target` in `format` and returns the number of rows.
/// The data goes to a temporary file first, so a failed export does not change `target`.
pub(super) fn export(
    source: &Path,
    format: ExportFormat,
    target: &Path,
) -> Result<u64, DomainError> {
    let partial = partial_path(target);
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
    match format {
        ExportFormat::Csv => {
            let file = File::create(partial).map_err(|e| save_error(partial, &e.to_string()))?;
            CsvWriter::new(file)
                .include_header(true)
                .finish(&mut df)
                .map_err(|e| save_error(partial, &e.to_string()))?;
        }
        ExportFormat::Xlsx => write_xlsx(&df, partial)?,
        ExportFormat::Parquet => unreachable!("handled above"),
    }
    Ok(df.height() as u64)
}

/// Writes one sheet. Numbers and booleans keep their cell type. Other values are text.
fn write_xlsx(df: &DataFrame, partial: &Path) -> Result<(), DomainError> {
    if df.height() as u64 > MAX_XLSX_ROWS {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!(
                "An XLSX sheet holds a maximum of {MAX_XLSX_ROWS} rows. This version has {} rows. Export it as CSV or Parquet.",
                df.height()
            ),
        ));
    }
    if df.width() > MAX_XLSX_COLUMNS {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!(
                "An XLSX sheet holds a maximum of {MAX_XLSX_COLUMNS} columns. This version has {} columns. Export it as CSV or Parquet.",
                df.width()
            ),
        ));
    }
    let xlsx_error = |e: &dyn std::fmt::Display| save_error(partial, &e.to_string());
    let polars_error = |e: PolarsError| save_error(partial, &e.to_string());
    let mut workbook = Workbook::new();
    let sheet = workbook.add_worksheet();
    // The limits above keep each index in range.
    for (index, column) in df.columns().iter().enumerate() {
        let col = u16::try_from(index).map_err(|e| xlsx_error(&e))?;
        sheet
            .write_string(0, col, column.name().as_str())
            .map_err(|e| xlsx_error(&e))?;
        let series = column.as_materialized_series();
        let dtype = series.dtype();
        if dtype.is_primitive_numeric() {
            let values = series.cast(&DataType::Float64).map_err(polars_error)?;
            for (row, value) in values.f64().map_err(polars_error)?.iter().enumerate() {
                let row = u32::try_from(row + 1).map_err(|e| xlsx_error(&e))?;
                match value {
                    // Excel has no NaN or infinity: write them as text.
                    Some(v) if v.is_finite() => sheet.write_number(row, col, v),
                    Some(v) => sheet.write_string(row, col, v.to_string()),
                    None => continue,
                }
                .map_err(|e| xlsx_error(&e))?;
            }
        } else if dtype == &DataType::Boolean {
            for (row, value) in series.bool().map_err(polars_error)?.iter().enumerate() {
                let row = u32::try_from(row + 1).map_err(|e| xlsx_error(&e))?;
                if let Some(v) = value {
                    sheet
                        .write_boolean(row, col, v)
                        .map_err(|e| xlsx_error(&e))?;
                }
            }
        } else {
            // Dates become ISO text, like the CSV export.
            let values = series.cast(&DataType::String).map_err(polars_error)?;
            for (row, value) in values.str().map_err(polars_error)?.iter().enumerate() {
                let row = u32::try_from(row + 1).map_err(|e| xlsx_error(&e))?;
                if let Some(v) = value {
                    sheet
                        .write_string(row, col, v)
                        .map_err(|e| xlsx_error(&e))?;
                }
            }
        }
    }
    workbook.save(partial).map_err(|e| xlsx_error(&e))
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
