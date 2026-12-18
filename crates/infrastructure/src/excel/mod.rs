//! Reads one sheet of an XLSX or XLS workbook with Calamine into a Polars DataFrame (spec 11.5).
//!
//! Calamine finds the used range of the sheet. Empty cells and Excel errors such as
//! `#N/A` become null. A column gets the narrowest type that fits all its values.
//! Cells with a date format become `Date`, or `Datetime` if one of them has a time.

use std::path::Path;

use calamine::{Data, Range, Reader, open_workbook_auto};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::import::ExcelOptions;
use jiff::SignedDuration;
use jiff::civil::{Date, DateTime};
use polars::prelude::*;

use crate::polars::open_error;

/// Returns the sheet names of a workbook, in workbook order.
pub(crate) fn sheet_names(path: &Path) -> Result<Vec<String>, DomainError> {
    Ok(open(path)?.sheet_names())
}

/// Reads a sheet. `n_rows` limits the data rows, without the header.
pub(crate) fn read_sheet(
    path: &Path,
    options: &ExcelOptions,
    n_rows: Option<usize>,
) -> Result<DataFrame, DomainError> {
    let range = open(path)?.worksheet_range(&options.sheet).map_err(|e| {
        DomainError::new(ErrorCode::ImportFailed, "The sheet could not be read.")
            .with_detail(format!("{} [{}]: {e}", path.display(), options.sheet))
    })?;
    if range.is_empty() {
        return Err(DomainError::new(
            ErrorCode::ImportFailed,
            "The sheet is empty.",
        ));
    }
    to_dataframe(&range, options.has_header, n_rows).map_err(|e| {
        DomainError::new(ErrorCode::ImportFailed, "The sheet could not be read.")
            .with_detail(format!("{} [{}]: {e}", path.display(), options.sheet))
    })
}

fn open(path: &Path) -> Result<calamine::Sheets<std::io::BufReader<std::fs::File>>, DomainError> {
    std::fs::File::open(path).map_err(|e| open_error(path, &e))?;
    open_workbook_auto(path).map_err(|e| {
        DomainError::new(
            ErrorCode::InvalidFileFormat,
            "The file is not a valid Excel workbook.",
        )
        .with_detail(format!("{}: {e}", path.display()))
    })
}

fn to_dataframe(
    range: &Range<Data>,
    has_header: bool,
    n_rows: Option<usize>,
) -> PolarsResult<DataFrame> {
    let mut rows = range.rows();
    let header = if has_header { rows.next() } else { None };
    let data: Vec<&[Data]> = rows.take(n_rows.unwrap_or(usize::MAX)).collect();
    let names = column_names(header, range.width());
    let columns = names
        .into_iter()
        .enumerate()
        .map(|(index, name)| {
            let cells: Vec<&Data> = data
                .iter()
                .map(|row| row.get(index).unwrap_or(&Data::Empty))
                .collect();
            to_column(name, &cells)
        })
        .collect::<PolarsResult<_>>()?;
    DataFrame::new(data.len(), columns)
}

/// Header texts, or `column_1`, `column_2`… for empty cells and for sheets without a header.
/// A repeated name gets a suffix, for example `price_2`, because a DataFrame needs unique names.
fn column_names(header: Option<&[Data]>, width: usize) -> Vec<String> {
    let mut names: Vec<String> = Vec::with_capacity(width);
    for index in 0..width {
        let text = header
            .and_then(|h| h.get(index))
            .and_then(cell_text)
            .map(|t| t.trim().to_owned())
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| format!("column_{}", index + 1));
        let mut name = text.clone();
        let mut suffix = 2;
        while names.contains(&name) {
            name = format!("{text}_{suffix}");
            suffix += 1;
        }
        names.push(name);
    }
    names
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Bool,
    Int,
    Float,
    Date,
    DateTime,
    Text,
}

/// The narrowest type for all non-null cells. A column with no values is text.
fn kind(cells: &[&Data]) -> Kind {
    let mut result: Option<Kind> = None;
    for cell in cells {
        let cell_kind = match cell {
            Data::Empty | Data::Error(_) => continue,
            Data::Bool(_) => Kind::Bool,
            Data::Int(_) => Kind::Int,
            Data::Float(f) if as_integer(*f).is_some() => Kind::Int,
            Data::Float(_) => Kind::Float,
            Data::DateTime(dt) if dt.is_datetime() => match excel_micros(dt.as_f64()) {
                Some(micros) if micros % MICROS_PER_DAY == 0 => Kind::Date,
                Some(_) => Kind::DateTime,
                None => Kind::Text,
            },
            _ => Kind::Text,
        };
        result = Some(match (result, cell_kind) {
            (None, k) => k,
            (Some(a), b) if a == b => a,
            (Some(Kind::Int | Kind::Float), Kind::Int | Kind::Float) => Kind::Float,
            (Some(Kind::Date | Kind::DateTime), Kind::Date | Kind::DateTime) => Kind::DateTime,
            _ => Kind::Text,
        });
    }
    result.unwrap_or(Kind::Text)
}

fn to_column(name: String, cells: &[&Data]) -> PolarsResult<Column> {
    let name = PlSmallStr::from(name);
    Ok(match kind(cells) {
        Kind::Bool => Column::new(
            name,
            cells
                .iter()
                .map(|c| match c {
                    Data::Bool(b) => Some(*b),
                    _ => None,
                })
                .collect::<Vec<_>>(),
        ),
        Kind::Int => Column::new(
            name,
            cells
                .iter()
                .map(|c| match c {
                    Data::Int(i) => Some(*i),
                    Data::Float(f) => as_integer(*f),
                    _ => None,
                })
                .collect::<Vec<_>>(),
        ),
        Kind::Float => Column::new(
            name,
            cells
                .iter()
                .map(|c| match c {
                    #[expect(clippy::cast_precision_loss, reason = "Excel keeps numbers as f64")]
                    Data::Int(i) => Some(*i as f64),
                    Data::Float(f) => Some(*f),
                    _ => None,
                })
                .collect::<Vec<_>>(),
        ),
        Kind::Date => {
            let days: Vec<Option<i32>> = cells
                .iter()
                .map(|c| match c {
                    Data::DateTime(dt) => excel_micros(dt.as_f64())
                        .and_then(|micros| i32::try_from(micros.div_euclid(MICROS_PER_DAY)).ok()),
                    _ => None,
                })
                .collect();
            Column::new(name, days).cast(&DataType::Date)?
        }
        Kind::DateTime => {
            let micros: Vec<Option<i64>> = cells
                .iter()
                .map(|c| match c {
                    Data::DateTime(dt) => excel_micros(dt.as_f64()),
                    _ => None,
                })
                .collect();
            Column::new(name, micros).cast(&DataType::Datetime(TimeUnit::Microseconds, None))?
        }
        Kind::Text => Column::new(name, cells.iter().map(|c| cell_text(c)).collect::<Vec<_>>()),
    })
}

const MICROS_PER_DAY: i64 = 86_400_000_000;

/// The Excel date serial of 1970-01-01. Serials count days after 1899-12-30.
const UNIX_EPOCH_SERIAL: f64 = 25_569.0;

/// Converts an Excel date serial to microseconds after 1970-01-01, rounded to milliseconds,
/// because Excel keeps times as a fraction of a day. `None` outside the `i64` range.
fn excel_micros(serial: f64) -> Option<i64> {
    let millis = ((serial - UNIX_EPOCH_SERIAL) * 86_400_000.0).round();
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the range is checked before the cast"
    )]
    (millis.is_finite() && millis.abs() < 9.0e15).then(|| millis as i64 * 1000)
}

/// `Some` if the float is a whole number in the `i64` range.
fn as_integer(value: f64) -> Option<i64> {
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the range and the fraction are checked"
    )]
    let integer = value as i64;
    (value.fract() == 0.0 && value.abs() < 9.0e15).then_some(integer)
}

/// The text form of a cell, for header cells and for columns with mixed types.
/// Dates become ISO 8601 text.
fn cell_text(cell: &Data) -> Option<String> {
    match cell {
        Data::Empty | Data::Error(_) => None,
        Data::String(s) | Data::DateTimeIso(s) | Data::DurationIso(s) => Some(s.clone()),
        Data::Bool(b) => Some(b.to_string()),
        Data::Int(i) => Some(i.to_string()),
        Data::Float(f) => Some(as_integer(*f).map_or_else(|| f.to_string(), |i| i.to_string())),
        Data::DateTime(dt) if dt.is_datetime() => Some(excel_date_text(dt.as_f64())),
        Data::DateTime(dt) => Some(dt.as_f64().to_string()),
    }
}

/// Converts an Excel date serial (days after 1899-12-30) to ISO 8601 text.
/// A value at midnight gives only the date, for example `2026-02-01`.
fn excel_date_text(serial: f64) -> String {
    const EPOCH: DateTime = Date::constant(1899, 12, 30).at(0, 0, 0, 0);
    // Round to milliseconds: Excel keeps times as a fraction of a day.
    #[expect(
        clippy::cast_possible_truncation,
        reason = "Excel dates are far inside the i64 range"
    )]
    let millis = (serial * 86_400_000.0).round() as i64;
    match EPOCH.checked_add(SignedDuration::from_millis(millis)) {
        Ok(value) if value.time() == jiff::civil::Time::midnight() => value.date().to_string(),
        Ok(value) => value.to_string(),
        Err(_) => serial.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use rust_xlsxwriter::{ExcelDateTime, Format, Workbook};

    use super::*;

    fn workbook(dir: &tempfile::TempDir) -> std::path::PathBuf {
        let path = dir.path().join("ventas.xlsx");
        let mut workbook = Workbook::new();
        workbook
            .add_worksheet()
            .set_name("Notes")
            .unwrap()
            .write(0, 0, "nothing here")
            .unwrap();
        let sheet = workbook.add_worksheet().set_name("Sales").unwrap();
        let date = Format::new().set_num_format("yyyy-mm-dd");
        // The used range starts at B2: the reader must find it.
        for (col, header) in ["name", "age", "price", "active", "date", "name"]
            .iter()
            .enumerate()
        {
            sheet
                .write(1, u16::try_from(col).unwrap() + 1, *header)
                .unwrap();
        }
        sheet.write(2, 1, "Ana").unwrap();
        sheet.write(2, 2, 30).unwrap();
        sheet.write(2, 3, 1.5).unwrap();
        sheet.write(2, 4, true).unwrap();
        sheet
            .write_datetime_with_format(2, 5, ExcelDateTime::from_ymd(2026, 2, 1).unwrap(), &date)
            .unwrap();
        sheet.write(2, 6, "x").unwrap();
        sheet.write(3, 1, "Luis").unwrap();
        sheet.write(3, 3, 2).unwrap();
        sheet.write(3, 4, false).unwrap();
        workbook.save(&path).unwrap();
        path
    }

    fn options(sheet: &str, has_header: bool) -> ExcelOptions {
        ExcelOptions {
            sheet: sheet.into(),
            has_header,
        }
    }

    #[test]
    fn lists_sheets_in_order() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(sheet_names(&workbook(&dir)).unwrap(), ["Notes", "Sales"]);
    }

    #[test]
    fn reads_the_used_range_with_types_and_nulls() {
        let dir = tempfile::tempdir().unwrap();
        let df = read_sheet(&workbook(&dir), &options("Sales", true), None).unwrap();
        assert_eq!(df.shape(), (2, 6));
        let names: Vec<_> = df
            .get_column_names()
            .iter()
            .map(|n| n.to_string())
            .collect();
        assert_eq!(names, ["name", "age", "price", "active", "date", "name_2"]);
        let types: Vec<_> = df.dtypes().iter().map(|t| format!("{t:?}")).collect();
        assert_eq!(
            types,
            ["String", "Int64", "Float64", "Boolean", "Date", "String"]
        );
        assert_eq!(
            df.column("date").unwrap().get(0).unwrap().to_string(),
            "2026-02-01"
        );
        assert!(df.column("date").unwrap().get(1).unwrap().is_null());
        assert!(df.column("age").unwrap().get(1).unwrap().is_null());
    }

    #[test]
    fn without_header_the_first_row_is_data() {
        let dir = tempfile::tempdir().unwrap();
        let df = read_sheet(&workbook(&dir), &options("Sales", false), Some(1)).unwrap();
        assert_eq!(df.shape(), (1, 6));
        assert_eq!(df.get_column_names()[0].as_str(), "column_1");
        assert_eq!(
            df.column("column_1").unwrap().get(0).unwrap(),
            AnyValue::String("name")
        );
    }

    #[test]
    fn errors_have_codes() {
        let dir = tempfile::tempdir().unwrap();
        let err = read_sheet(&workbook(&dir), &options("Missing", true), None).unwrap_err();
        assert_eq!(err.code(), ErrorCode::ImportFailed);

        let fake = dir.path().join("fake.xlsx");
        std::fs::write(&fake, "not a workbook").unwrap();
        assert_eq!(
            sheet_names(&fake).unwrap_err().code(),
            ErrorCode::InvalidFileFormat
        );
    }

    #[test]
    fn a_time_makes_a_datetime_column_and_mixed_cells_make_text() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dates.xlsx");
        let mut workbook = Workbook::new();
        let sheet = workbook.add_worksheet().set_name("Dates").unwrap();
        let format = Format::new().set_num_format("yyyy-mm-dd hh:mm");
        for (col, header) in ["when", "mixed"].iter().enumerate() {
            sheet
                .write(0, u16::try_from(col).unwrap(), *header)
                .unwrap();
        }
        let day = ExcelDateTime::from_ymd(2026, 2, 1).unwrap();
        let time = ExcelDateTime::parse_from_str("2026-02-15 10:30:00").unwrap();
        sheet
            .write_datetime_with_format(1, 0, &day, &format)
            .unwrap();
        sheet
            .write_datetime_with_format(2, 0, &time, &format)
            .unwrap();
        sheet
            .write_datetime_with_format(1, 1, &day, &format)
            .unwrap();
        sheet.write(2, 1, "01/02/2026").unwrap();
        workbook.save(&path).unwrap();

        let df = read_sheet(&path, &options("Dates", true), None).unwrap();
        let types: Vec<_> = df.dtypes().iter().map(|t| format!("{t:?}")).collect();
        assert_eq!(types, ["Datetime('μs')", "String"]);
        assert_eq!(
            df.column("when").unwrap().get(1).unwrap().to_string(),
            "2026-02-15 10:30:00"
        );
        // Text that looks like a date stays text: `01/02/2026` is ambiguous (spec 11.5).
        assert_eq!(
            df.column("mixed").unwrap().get(1).unwrap(),
            AnyValue::String("01/02/2026")
        );
    }

    #[test]
    fn an_empty_sheet_is_an_import_error() {
        let dir = tempfile::tempdir().unwrap();
        let err = read_sheet(&workbook(&dir), &options("Notes", true), None);
        assert!(err.is_ok(), "a sheet with one cell is not empty");
        let path = dir.path().join("empty.xlsx");
        let mut workbook = Workbook::new();
        workbook.add_worksheet().set_name("Empty").unwrap();
        workbook.save(&path).unwrap();
        let err = read_sheet(&path, &options("Empty", true), None).unwrap_err();
        assert_eq!(err.code(), ErrorCode::ImportFailed);
        assert_eq!(err.message(), "The sheet is empty.");
    }

    #[test]
    fn excel_serials_become_iso_text() {
        assert_eq!(excel_date_text(46_054.0), "2026-02-01");
        assert_eq!(excel_date_text(46_054.5), "2026-02-01T12:00:00");
    }
}
