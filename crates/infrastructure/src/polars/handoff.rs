//! Writes the export of a project for another tool (stage 33).

use std::fs;
use std::path::{Path, PathBuf};

use datara_domain::dataset::ExportFormat;
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::handoff::{Extract, HandoffWriter, Index, Output, Progress, Sheet, TextFile};
use datara_domain::import::ColumnInfo;
use polars::prelude::*;
use rust_xlsxwriter::{Format, FormatAlign, Workbook, Worksheet};

use super::database::Database;
use super::explorer::{PolarsDatasetReader, scan};
use super::export::{partial_path, save_error, write_frame, write_sheet};
use super::{run_blocking, transform, type_name};

/// The longest path that most programs of Windows open.
const MAX_PATH: usize = 259;

impl HandoffWriter for PolarsDatasetReader {
    async fn schemas(&self, rows: &Extract) -> Result<Vec<Vec<ColumnInfo>>, DomainError> {
        let rows = rows.clone();
        run_blocking(move || {
            (0..=rows.steps.len())
                .map(|count| {
                    let mut frame =
                        transform::apply(scan(&rows.source)?, &rows.steps[..count], &rows.inputs)?;
                    let schema = frame
                        .collect_schema()
                        .map_err(|e| save_error(&rows.source, &e.to_string()))?;
                    let column = |(name, data_type): (&PlSmallStr, &DataType)| ColumnInfo {
                        name: name.to_string(),
                        data_type: type_name(data_type),
                    };
                    Ok(schema.iter().map(column).collect())
                })
                .collect()
        })
        .await
    }

    async fn is_key(&self, file: &Path, column: &str) -> Result<bool, DomainError> {
        let (file, column) = (file.to_owned(), column.to_owned());
        run_blocking(move || is_key(&file, &column)).await
    }

    async fn write(
        &self,
        output: Output,
        target: &Path,
        progress: Progress,
    ) -> Result<(), DomainError> {
        let target = target.to_owned();
        run_blocking(move || write(&output, &target, &progress)).await
    }
}

fn is_key(file: &Path, column: &str) -> Result<bool, DomainError> {
    let error = |e: PolarsError| save_error(file, &e.to_string());
    let text = col(column).cast(DataType::String);
    let plain = text
        .clone()
        .str()
        .to_lowercase()
        .str()
        .strip_chars_end(lit(NULL));
    let found = scan(file)?
        .select([
            len().cast(DataType::UInt64).alias("rows"),
            plain.n_unique().cast(DataType::UInt64).alias("different"),
            text.is_null().sum().cast(DataType::UInt64).alias("blank"),
        ])
        .collect()
        .map_err(error)?;
    let read =
        |name: &str| -> PolarsResult<u64> { Ok(found.column(name)?.u64()?.get(0).unwrap_or(0)) };
    Ok(read("blank").map_err(error)? == 0
        && read("rows").map_err(error)? == read("different").map_err(error)?)
}

fn read(rows: &Extract) -> Result<DataFrame, DomainError> {
    // shortcut: a table is complete in memory. Use a streaming sink if tables get bigger than memory.
    transform::apply(scan(&rows.source)?, &rows.steps, &rows.inputs)?
        .collect()
        .map_err(|e| save_error(&rows.source, &e.to_string()))
}

/// Writes to a partial file or folder first, so a failure or a cancelled job leaves nothing.
fn write(output: &Output, target: &Path, progress: &Progress) -> Result<(), DomainError> {
    // A name that a user does not use for their own files, because the next line removes it.
    let mut name = target.as_os_str().to_owned();
    name.push(".datara");
    let partial = partial_path(Path::new(&name));
    remove(&partial);
    let result = match output {
        Output::Folder { files, data } => {
            if target.exists() {
                return Err(DomainError::new(
                    ErrorCode::ValidationFailed,
                    "The folder already exists. Datara does not replace it.",
                ));
            }
            folder(files, data, &partial, target, progress)
        }
        Output::Workbook(sheets) => workbook(sheets, &partial, progress),
        Output::Database { tables, indexes } => database(tables, indexes, &partial, progress),
    };
    let result = result.and_then(|()| {
        progress(1.0, "Saving")?;
        fs::rename(&partial, target).map_err(|e| save_error(target, &e.to_string()))
    });
    if result.is_err() {
        remove(&partial);
    }
    result
}

fn remove(path: &Path) {
    let _ = if path.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    };
}

/// The part of the work that is done before the table at `index`.
#[expect(clippy::cast_precision_loss, reason = "the numbers are small")]
fn share(index: usize, count: usize) -> f32 {
    index as f32 / count.max(1) as f32
}

fn folder(
    files: &[TextFile],
    data: &[datara_domain::handoff::DataFile],
    partial: &Path,
    target: &Path,
    progress: &Progress,
) -> Result<(), DomainError> {
    let paths = files
        .iter()
        .map(|f| &f.path)
        .chain(data.iter().map(|d| &d.path));
    for path in paths {
        let length = target.join(path).display().to_string().chars().count();
        if length > MAX_PATH {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                format!(
                    "A path of the export has {length} characters. Windows opens a maximum of {MAX_PATH}. Select a folder with a shorter path or write a shorter name."
                ),
            ));
        }
    }
    let create = |path: &str| -> Result<PathBuf, DomainError> {
        let path = path
            .split('/')
            .fold(partial.to_owned(), |p, part| p.join(part));
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| save_error(parent, &e.to_string()))?;
        }
        Ok(path)
    };
    for file in files {
        let path = create(&file.path)?;
        fs::write(&path, &file.text).map_err(|e| save_error(&path, &e.to_string()))?;
    }
    for (index, file) in data.iter().enumerate() {
        progress(share(index, data.len()), &format!("Writing {}", file.path))?;
        let path = create(&file.path)?;
        let mut df = read(&file.rows)?;
        if file.format == ExportFormat::Csv {
            write_csv(&mut df, &path)?;
        } else {
            write_frame(&mut df, file.format, &path)?;
        }
    }
    Ok(())
}

/// Writes a CSV file for Power BI and Tableau. They read a NaN as a text, so it is blank here.
fn write_csv(df: &mut DataFrame, path: &Path) -> Result<(), DomainError> {
    let error = |e: PolarsError| save_error(path, &e.to_string());
    let numbers: Vec<Expr> = df
        .schema()
        .iter()
        .filter(|(_, data_type)| data_type.is_float())
        .map(|(name, _)| {
            let x = col(name.clone());
            when(x.clone().is_finite())
                .then(x)
                .otherwise(lit(NULL))
                .alias(name.clone())
        })
        .collect();
    let mut df = std::mem::take(df)
        .lazy()
        .with_columns(numbers)
        .collect()
        .map_err(error)?;
    let file = fs::File::create(path).map_err(|e| save_error(path, &e.to_string()))?;
    CsvWriter::new(file)
        .include_header(true)
        .with_datetime_format(Some("%Y-%m-%d %H:%M:%S%.f".to_owned()))
        .finish(&mut df)
        .map_err(error)
}

fn workbook(
    sheets: &[(String, Sheet)],
    partial: &Path,
    progress: &Progress,
) -> Result<(), DomainError> {
    let mut book = Workbook::new();
    let error = |e: rust_xlsxwriter::XlsxError| save_error(partial, &e.to_string());
    for (index, (name, content)) in sheets.iter().enumerate() {
        progress(share(index, sheets.len()), &format!("Writing {name}"))?;
        let sheet = book.add_worksheet();
        sheet.set_name(name).map_err(error)?;
        match content {
            Sheet::Table(rows) => write_sheet(sheet, name, &read(rows)?)?,
            Sheet::Texts(rows) => write_texts(sheet, rows).map_err(error)?,
        }
    }
    book.save(partial).map_err(error)
}

fn write_texts(
    sheet: &mut Worksheet,
    rows: &[Vec<String>],
) -> Result<(), rust_xlsxwriter::XlsxError> {
    let head = Format::new().set_bold().set_background_color("DDE3EA");
    let body = Format::new().set_text_wrap().set_align(FormatAlign::Top);
    for (row, cells) in (0_u32..).zip(rows) {
        for (column, cell) in (0_u16..).zip(cells) {
            let format = if row == 0 { &head } else { &body };
            sheet.write_string_with_format(row, column, cell, format)?;
        }
    }
    for column in 0..rows.first().map_or(0, Vec::len) {
        let widest = rows
            .iter()
            .filter_map(|r| r.get(column))
            .map(|c| c.chars().count())
            .max()
            .unwrap_or(0);
        let width = u16::try_from(widest.clamp(8, 70) + 2).unwrap_or(72);
        sheet.set_column_width(u16::try_from(column).unwrap_or(0), width)?;
    }
    sheet.set_freeze_panes(1, 0)?;
    Ok(())
}

fn database(
    tables: &[(String, Extract)],
    indexes: &[Index],
    partial: &Path,
    progress: &Progress,
) -> Result<(), DomainError> {
    let error = |detail: String| save_error(partial, &detail);
    let mut database = Database::create(partial).map_err(error)?;
    let written = tables
        .iter()
        .enumerate()
        .try_for_each(|(index, (name, rows))| {
            progress(share(index, tables.len()), &format!("Writing {name}"))?;
            database.add_table(name, &read(rows)?).map_err(error)
        })
        .and_then(|()| {
            indexes.iter().try_for_each(|index| {
                database
                    .add_index(&index.table, &index.column, index.unique)
                    .map_err(error)
            })
        });
    // Windows cannot remove an open file, so close it also after a failure.
    let closed = database.close().map_err(error);
    written.and(closed)
}
