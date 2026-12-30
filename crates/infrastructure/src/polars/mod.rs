//! [`TabularReader`] with Polars. CSV and Parquet files go through the Polars
//! readers, workbooks through `crate::excel`, databases through `crate::sqlite`, JSON through `crate::json` and other files
//! through a plugin of [`crate::plugins`].

mod cells;
mod database;
mod detect;
mod explorer;
mod export;
mod formula;
mod handoff;
mod mask;
mod prepare;
mod profile;
mod split;
mod stata;
mod submission;
mod transform;

pub(crate) use detect::{convert_text, read_types};
pub use explorer::PolarsDatasetReader;

use std::borrow::Cow;
use std::fs::{self, File};
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::import::{
    Area, ColumnInfo, CsvOptions, ImportSummary, Layout, ReadOptions, TablePreview, TabularReader,
    ZipEntry,
};
use datara_domain::plugin::PluginHost;
use polars::prelude::*;
use sha2::{Digest, Sha256};

use crate::layout::{self, Grid};
use crate::plugins::WasmPlugins;

/// Reads files on the blocking thread pool of Tokio. The default reader has no plugins.
#[derive(Debug, Clone, Default)]
pub struct PolarsTabularReader {
    plugins: WasmPlugins,
}

impl PolarsTabularReader {
    #[must_use]
    pub fn new(plugins: WasmPlugins) -> Self {
        Self { plugins }
    }

    async fn read(
        &self,
        path: &Path,
        options: &ReadOptions,
        n_rows: Option<usize>,
    ) -> Result<DataFrame, DomainError> {
        let path = path.to_path_buf();
        match options.clone() {
            ReadOptions::Csv(csv) => run_blocking(move || read_csv(&path, &csv, n_rows)).await,
            ReadOptions::Excel(excel) => {
                run_blocking(move || crate::excel::read_sheet(&path, &excel, n_rows)).await
            }
            ReadOptions::Parquet => run_blocking(move || read_parquet(&path, n_rows)).await,
            ReadOptions::Sqlite { table } => crate::sqlite::read_table(&path, &table, n_rows).await,
            ReadOptions::Json { list } => {
                run_blocking(move || crate::json::read_list(&path, &list, n_rows)).await
            }
            ReadOptions::Derived { .. } | ReadOptions::Database { .. } => Err(DomainError::new(
                ErrorCode::ImportFailed,
                "This source is not a file.",
            )),
            ReadOptions::Plugin { id } => {
                let plugins = self.plugins.clone();
                run_blocking(move || read_csv_bytes(plugins.convert(&id, &path)?, n_rows)).await
            }
        }
    }
}

impl TabularReader for PolarsTabularReader {
    async fn sheet_names(&self, path: &Path) -> Result<Vec<String>, DomainError> {
        let extension = path.extension().unwrap_or_default().to_ascii_lowercase();
        let path = path.to_path_buf();
        match extension.to_str() {
            Some("xlsx" | "xls") => run_blocking(move || crate::excel::sheet_names(&path)).await,
            Some("json" | "jsonl" | "ndjson" | "geojson") => {
                run_blocking(move || crate::json::list_names(&path)).await
            }
            _ => crate::sqlite::table_names(&path).await,
        }
    }

    async fn plugin_for(&self, extension: &str) -> Result<Option<String>, DomainError> {
        let plugins = self.plugins.list().await?;
        Ok(plugins
            .into_iter()
            .map(|p| p.manifest)
            .find(|m| m.extensions.iter().any(|e| e == extension))
            .map(|m| m.id))
    }

    async fn download(&self, address: &str, folder: &Path) -> Result<PathBuf, DomainError> {
        crate::web::download(address, folder).await
    }

    async fn zip_files(&self, path: &Path) -> Result<Vec<ZipEntry>, DomainError> {
        let path = path.to_path_buf();
        run_blocking(move || crate::unzip::files(&path)).await
    }

    async fn unzip(
        &self,
        path: &Path,
        names: Vec<String>,
        folder: &Path,
    ) -> Result<Vec<PathBuf>, DomainError> {
        let (path, folder) = (path.to_path_buf(), folder.to_path_buf());
        run_blocking(move || crate::unzip::unpack(&path, &names, &folder)).await
    }

    async fn detect_delimiter(&self, path: &Path) -> Result<Option<u8>, DomainError> {
        let path = path.to_path_buf();
        run_blocking(move || {
            let bytes = read_start(&path, DETECT_BYTES)?;
            Ok(detect_delimiter(&utf8(&bytes)))
        })
        .await
    }

    async fn layout(
        &self,
        path: &Path,
        options: &ReadOptions,
        max_rows: usize,
    ) -> Result<Layout, DomainError> {
        let path = path.to_path_buf();
        match options.clone() {
            ReadOptions::Csv(csv) => {
                run_blocking(move || csv_layout(&path, csv.delimiter, max_rows)).await
            }
            ReadOptions::Excel(excel) => {
                run_blocking(move || crate::excel::layout(&path, &excel.sheet, max_rows)).await
            }
            _ => Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Only text files and workbooks have titles and notes around a table.",
            )),
        }
    }

    async fn preview(
        &self,
        path: &Path,
        options: &ReadOptions,
        max_rows: usize,
    ) -> Result<TablePreview, DomainError> {
        let df = self.read(path, options, Some(max_rows)).await?;
        let path = path.to_path_buf();
        run_blocking(move || {
            Ok(TablePreview {
                columns: columns(&df),
                rows: rows(&df).map_err(|e| {
                    DomainError::new(ErrorCode::ImportFailed, "The file could not be read.")
                        .with_detail(format!("{}: {e}", path.display()))
                })?,
            })
        })
        .await
    }

    async fn to_parquet(
        &self,
        source: &Path,
        options: &ReadOptions,
        target: &Path,
    ) -> Result<ImportSummary, DomainError> {
        // shortcut: the whole file is in memory. Use a streaming sink for big files with the Job Manager (S1.7).
        let mut df = self.read(source, options, None).await?;
        let target = target.to_path_buf();
        run_blocking(move || {
            write_parquet(&mut df, &target)?;
            let columns = columns(&df);
            Ok(ImportSummary {
                schema_hash: schema_hash(&columns),
                row_count: df.height() as u64,
                columns,
            })
        })
        .await
    }
}

/// Reads the CSV text of a plugin. The text has a header and uses commas.
fn read_csv_bytes(csv: Vec<u8>, n_rows: Option<usize>) -> Result<DataFrame, DomainError> {
    CsvReadOptions::default()
        .with_n_rows(n_rows)
        .into_reader_with_file_handle(std::io::Cursor::new(csv))
        .finish()
        .map_err(|e| {
            DomainError::new(
                ErrorCode::ImportFailed,
                "The plugin did not return a valid table.",
            )
            .with_detail(e.to_string())
        })
}

fn read_parquet(path: &Path, n_rows: Option<usize>) -> Result<DataFrame, DomainError> {
    let file = File::open(path).map_err(|e| open_error(path, &e))?;
    let df = ParquetReader::new(file)
        .with_slice(n_rows.map(|n| (0, n)))
        .finish()
        .map_err(|e| {
            DomainError::new(
                ErrorCode::ImportFailed,
                "The file could not be read as Parquet.",
            )
            .with_detail(format!("{}: {e}", path.display()))
        })?;
    if let Some(column) = df.columns().iter().find(|c| c.dtype().is_nested()) {
        return Err(DomainError::new(
            ErrorCode::ImportFailed,
            format!(
                "The column {} holds lists or records. Datara reads flat tables only.",
                column.name()
            ),
        ));
    }
    Ok(df)
}

/// The number of columns in memory at the same time.
const WORKERS: usize = 4;

/// Runs `work` on each item with some threads. The results keep the order of the items.
fn in_parallel<I: Sync, T: Send>(
    items: &[I],
    work: impl Fn(&I) -> PolarsResult<T> + Sync,
) -> PolarsResult<Vec<T>> {
    let next = AtomicUsize::new(0);
    let worker = || {
        let mut done = Vec::new();
        while let Some((index, item)) = {
            let index = next.fetch_add(1, Ordering::Relaxed);
            items.get(index).map(|item| (index, item))
        } {
            done.push((index, work(item)));
        }
        done
    };
    let mut done: Vec<(usize, PolarsResult<T>)> = std::thread::scope(|scope| {
        let threads: Vec<_> = (1..WORKERS.min(items.len()))
            .map(|_| scope.spawn(worker))
            .collect();
        let mut done = worker();
        for thread in threads {
            match thread.join() {
                Ok(part) => done.extend(part),
                Err(panic) => std::panic::resume_unwind(panic),
            }
        }
        done
    });
    done.sort_by_key(|(index, _)| *index);
    done.into_iter().map(|(_, result)| result).collect()
}

pub(crate) async fn run_blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, DomainError> + Send + 'static,
) -> Result<T, DomainError> {
    tokio::task::spawn_blocking(work).await.map_err(|e| {
        DomainError::new(ErrorCode::InternalError, "The file work stopped.")
            .with_detail(e.to_string())
    })?
}

/// The bytes that the delimiter check reads.
const DETECT_BYTES: usize = 64 * 1024;

/// The bytes that the detection of tables reads. A larger file does not show its last rows, so
/// Datara does not find the totals below the data.
/// shortcut: read the end of the file too when users have large files with totals.
const LAYOUT_BYTES: usize = 32 * 1024 * 1024;

/// The bytes that a preview reads. 100 rows of a normal file need much less.
const PREVIEW_BYTES: usize = 8 * 1024 * 1024;

fn read_csv(
    path: &Path,
    options: &CsvOptions,
    n_rows: Option<usize>,
) -> Result<DataFrame, DomainError> {
    let bytes = match n_rows {
        Some(_) => read_start(path, PREVIEW_BYTES)?,
        None => fs::read(path).map_err(|e| open_error(path, &e))?,
    };
    let mut bytes = one_space(to_utf8(bytes), options.delimiter);
    let mut names = None;
    if let Some(area) = &options.area {
        (bytes, names) = cut_area(&bytes, area, options.delimiter)?;
    }
    let null_values = (!options.null_values.is_empty()).then(|| {
        NullValues::AllColumns(
            options
                .null_values
                .iter()
                .map(|v| v.as_str().into())
                .collect(),
        )
    });
    let parse_options = CsvParseOptions::default()
        .with_separator(options.delimiter)
        .with_null_values(null_values)
        // The user sees the cells of an area. The cells after its last column are not data.
        .with_truncate_ragged_lines(options.area.is_some());
    CsvReadOptions::default()
        .with_has_header(options.has_header || options.area.is_some())
        .with_n_rows(n_rows)
        // All columns are text here, because Polars changes a code such as `05001` to 5001.
        // `read_types` then uses all rows to find the types.
        .with_infer_schema_length(Some(0))
        .with_parse_options(parse_options)
        .into_reader_with_file_handle(Cursor::new(bytes))
        .finish()
        .and_then(|df| match (&options.area, names) {
            (Some(area), Some(names)) => {
                let first = area.first_column as usize - 1;
                let columns: Vec<Column> = df.columns().iter().skip(first).cloned().collect();
                let mut df = DataFrame::new(df.height(), columns)?;
                df.set_column_names(&names)?;
                Ok(df)
            }
            _ => clean_names(df),
        })
        .and_then(without_blank_rows)
        .and_then(|df| detect::read_types(&df, options.decimal_comma))
        .map_err(|e| read_error(path, &e))
}

/// Files of Excel and old systems are often not UTF-8.
fn to_utf8(bytes: Vec<u8>) -> Vec<u8> {
    match utf8(&bytes) {
        Cow::Borrowed(_) => bytes,
        Cow::Owned(text) => text.into_bytes(),
    }
}

/// Some files align their columns with spaces. Makes one space of each group of spaces that is not
/// in quotes, and removes the ones at the ends of a line. Other delimiters keep their text.
fn one_space(bytes: Vec<u8>, delimiter: u8) -> Vec<u8> {
    if delimiter != b' ' {
        return bytes;
    }
    let mut text = Vec::with_capacity(bytes.len());
    let (mut quoted, mut waiting) = (false, false);
    for byte in bytes {
        match byte {
            b' ' | b'\t' | b'\r' if !quoted => waiting = true,
            _ => {
                if waiting && byte != b'\n' && text.last().is_some_and(|b| *b != b'\n') {
                    text.push(b' ');
                }
                waiting = false;
                quoted ^= byte == b'"';
                text.push(byte);
            }
        }
    }
    text
}

/// Removes the rows without values. They are not data, for example `;;;` below the last row.
fn without_blank_rows(df: DataFrame) -> PolarsResult<DataFrame> {
    if df.width() == 0 || df.columns().iter().any(|c| c.null_count() == 0) {
        return Ok(df);
    }
    let mut filled = df.columns()[0].is_not_null();
    for column in &df.columns()[1..] {
        filled = &filled | &column.is_not_null();
    }
    df.filter(&filled)
}

/// Reads the first record of a CSV text. Returns its fields and the position after it. A quote
/// starts a quoted field only at the start of the field, so `5" pipe` is text.
fn record(bytes: &[u8], delimiter: u8) -> (Vec<Cow<'_, str>>, usize) {
    let mut fields = Vec::new();
    let mut at = 0;
    loop {
        if bytes.get(at) == Some(&b'"') {
            let mut text = Vec::new();
            at += 1;
            while let Some(byte) = bytes.get(at) {
                if *byte == b'"' {
                    if bytes.get(at + 1) != Some(&b'"') {
                        at += 1;
                        break;
                    }
                    at += 1;
                }
                text.push(*byte);
                at += 1;
            }
            fields.push(Cow::Owned(String::from_utf8_lossy(&text).into_owned()));
            while bytes
                .get(at)
                .is_some_and(|b| *b != delimiter && *b != b'\n')
            {
                at += 1;
            }
        } else {
            let end = bytes[at..]
                .iter()
                .position(|b| *b == delimiter || *b == b'\n')
                .map_or(bytes.len(), |n| at + n);
            let field = bytes[at..end]
                .strip_suffix(b"\r")
                .unwrap_or(&bytes[at..end]);
            fields.push(String::from_utf8_lossy(field));
            at = end;
        }
        match bytes.get(at) {
            Some(b) if *b == delimiter => at += 1,
            Some(_) => return (fields, at + 1),
            None => return (fields, at),
        }
    }
}

/// Reads the first records of a text file as they are and finds the tables.
fn csv_layout(path: &Path, delimiter: u8, max_rows: usize) -> Result<Layout, DomainError> {
    let bytes = one_space(to_utf8(read_start(path, LAYOUT_BYTES)?), delimiter);
    let (mut records, mut at) = (Vec::new(), 0);
    while at < bytes.len() {
        let (fields, length) = record(&bytes[at..], delimiter);
        records.push(fields);
        at += length;
    }
    let width = records.iter().map(Vec::len).max().unwrap_or(0);
    let text = |row: usize, column: usize| {
        let text = records[row].get(column)?.trim();
        (!text.is_empty()).then(|| text.to_owned())
    };
    let grid = Grid {
        width,
        kinds: records
            .iter()
            .flat_map(|fields| {
                (0..width).map(|column| {
                    fields
                        .get(column)
                        .map_or(layout::Kind::Empty, |text| layout::text_kind(text))
                })
            })
            .collect(),
        text: Box::new(text),
    };
    let tables = grid.tables();
    // A record with more fields than the names stops the usual reader.
    let names = records.first().map_or(0, Vec::len);
    Ok(Layout {
        clean: width == names && layout::is_clean(&tables, 1, 1),
        rows: (0..records.len().min(max_rows))
            .map(|row| (0..width).map(|column| text(row, column)).collect())
            .collect(),
        row_count: u32::try_from(records.len()).unwrap_or(u32::MAX),
        tables,
    })
}

/// Cuts the records of an area from a CSV text and gives the names of its columns. The new text
/// starts with a record of temporary names, because the first record gives the number of columns.
fn cut_area(
    bytes: &[u8],
    area: &Area,
    delimiter: u8,
) -> Result<(Vec<u8>, Option<Vec<String>>), DomainError> {
    let (mut at, mut row, mut width) = (0, 1, 0);
    let mut header: Vec<Vec<Option<String>>> = Vec::new();
    let (mut start, first_data) = (None, area.first_row + area.header_rows);
    while at < bytes.len() && area.last_row.is_none_or(|last| row <= last) {
        let (fields, length) = record(&bytes[at..], delimiter);
        if row >= first_data {
            start.get_or_insert(at);
        } else if row >= area.first_row {
            header.push(fields.iter().map(|f| Some(f.to_string())).collect());
        }
        if row >= area.first_row {
            width = width.max(fields.len());
        }
        at += length;
        row += 1;
    }
    let first = area.first_column as usize - 1;
    let width = area.last_column.map_or(width, |last| last as usize);
    if start.is_none() && header.is_empty() || first >= width {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            "The selected rows and columns have no cells.",
        ));
    }
    let header: Vec<Vec<Option<String>>> = header
        .into_iter()
        .map(|cells| cells.into_iter().skip(first).collect())
        .collect();
    let mut text = (0..width)
        .map(|n| format!("c{n}"))
        .collect::<Vec<_>>()
        .join(&char::from(delimiter).to_string())
        .into_bytes();
    text.push(b'\n');
    text.extend_from_slice(&bytes[start.unwrap_or(at)..at]);
    Ok((text, Some(layout::names(&header, width - first))))
}

/// The first bytes of a file, up to the end of the last full line.
fn read_start(path: &Path, limit: usize) -> Result<Vec<u8>, DomainError> {
    let mut bytes = Vec::new();
    File::open(path)
        .and_then(|file| file.take(limit as u64).read_to_end(&mut bytes))
        .map_err(|e| open_error(path, &e))?;
    if bytes.len() == limit
        && let Some(end) = bytes.iter().rposition(|b| *b == b'\n')
    {
        bytes.truncate(end + 1);
    }
    Ok(bytes)
}

/// The text of a file. A byte order mark selects UTF-16. Other bytes that are not UTF-8 are
/// Windows-1252, the usual encoding of Excel in Europe and America.
pub(crate) fn utf8(bytes: &[u8]) -> Cow<'_, str> {
    let marked = encoding_rs::Encoding::for_bom(bytes).map(|(encoding, _)| encoding);
    let encoding = marked.unwrap_or_else(|| {
        if std::str::from_utf8(bytes).is_ok() {
            encoding_rs::UTF_8
        } else {
            encoding_rs::WINDOWS_1252
        }
    });
    encoding.decode(bytes).0
}

/// The delimiter that splits most of the first lines into the same number of fields. A title or a
/// note above the table has a different number. `None` if no line has a delimiter.
fn detect_delimiter(text: &str) -> Option<u8> {
    let lines: Vec<&str> = text
        .lines()
        .filter(|l| !l.trim().is_empty())
        .take(50)
        .collect();
    let score = |delimiter: u8| {
        let counts: Vec<usize> = lines.iter().map(|line| fields(line, delimiter)).collect();
        // A delimiter that is only in some lines is part of the text, so it has fewer equal lines.
        // With an equal score, the lines of a table follow each other.
        counts
            .chunk_by(|a, b| a == b)
            .filter(|run| run[0] > 0)
            .map(|run| {
                let same = counts.iter().filter(|c| **c == run[0]).count();
                (same, run.len(), run[0])
            })
            .max()
    };
    // With an equal score, the last delimiter of the list wins.
    b"|\t;,"
        .iter()
        .copied()
        .filter_map(|d| score(d).map(|s| (s, d)))
        .max_by_key(|(s, _)| *s)
        .map(|(_, d)| d)
        .or_else(|| has_spaced_columns(&lines).then_some(b' '))
}

/// `true` if spaces divide the lines into columns. A list of names also has spaces, so most of the
/// values must be numbers or `?`, which is a blank in many public datasets.
fn has_spaced_columns(lines: &[&str]) -> bool {
    let width = |line: &str| line.split_ascii_whitespace().count();
    let columns = lines.first().map_or(0, |line| width(line));
    // The first line can have the names of the columns.
    let values: Vec<&str> = lines
        .iter()
        .skip(1)
        .flat_map(|line| line.split_ascii_whitespace())
        .collect();
    let numbers = values
        .iter()
        .filter(|v| **v == "?" || v.parse::<f64>().is_ok());
    columns >= 3
        && lines.iter().all(|line| width(line) == columns)
        && numbers.count() * 2 > values.len()
}

/// The number of delimiters in a line that are not in quotes.
fn fields(line: &str, delimiter: u8) -> usize {
    let mut quoted = false;
    line.bytes()
        .filter(|b| {
            quoted ^= *b == b'"';
            *b == delimiter && !quoted
        })
        .count()
}

/// Removes the white space around the column names and gives a name to a column without one,
/// for example the index column that pandas writes.
pub(crate) fn clean_names(mut df: DataFrame) -> PolarsResult<DataFrame> {
    let mut names: Vec<String> = Vec::with_capacity(df.width());
    for (index, name) in df.get_column_names().iter().enumerate() {
        let trimmed = name.trim();
        let base = if trimmed.is_empty() {
            format!("column_{}", index + 1)
        } else {
            trimmed.to_owned()
        };
        let mut unique = base.clone();
        let mut number = 2;
        while names.contains(&unique) {
            unique = format!("{base}_{number}");
            number += 1;
        }
        names.push(unique);
    }
    df.set_column_names(&names)?;
    Ok(df)
}

/// The error for a file that cannot be opened.
pub(crate) fn open_error(path: &Path, err: &std::io::Error) -> DomainError {
    let code = if err.kind() == std::io::ErrorKind::PermissionDenied {
        ErrorCode::FileAccessDenied
    } else {
        ErrorCode::ImportFailed
    };
    DomainError::new(code, "Datara cannot open the file.")
        .with_detail(format!("{}: {err}", path.display()))
}

fn write_parquet(df: &mut DataFrame, target: &Path) -> Result<(), DomainError> {
    let write_error = |detail: String| {
        DomainError::new(
            ErrorCode::StorageError,
            "The dataset file could not be saved.",
        )
        .with_detail(detail)
    };
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| write_error(format!("{}: {e}", parent.display())))?;
    }
    let file =
        File::create(target).map_err(|e| write_error(format!("{}: {e}", target.display())))?;
    ParquetWriter::new(file)
        .finish(df)
        .map(|_| ())
        .map_err(|e| write_error(format!("{}: {e}", target.display())))
}

fn read_error(path: &Path, err: &PolarsError) -> DomainError {
    DomainError::new(
        ErrorCode::ImportFailed,
        "The file could not be read as CSV. Check the delimiter and the header.",
    )
    .with_detail(format!("{}: {err}", path.display()))
}

fn columns(df: &DataFrame) -> Vec<ColumnInfo> {
    df.columns()
        .iter()
        .map(|c| ColumnInfo {
            name: c.name().to_string(),
            data_type: type_name(c.dtype()),
        })
        .collect()
}

/// The type name for the UI and the stored schema, for example `Int64`. Polars prints
/// `Datetime('μs')`: the time unit is an internal detail, so it is left out.
fn type_name(dtype: &DataType) -> String {
    match dtype {
        DataType::Datetime(_, _) => "Datetime".to_owned(),
        other => format!("{other:?}"),
    }
}

fn rows(df: &DataFrame) -> PolarsResult<Vec<Vec<Option<String>>>> {
    (0..df.height())
        .map(|row| {
            df.columns()
                .iter()
                .map(|c| Ok(cell(&c.get(row)?)))
                .collect()
        })
        .collect()
}

/// A value as text for the UI. A null value is `None`.
fn cell(value: &AnyValue) -> Option<String> {
    match value.get_str() {
        // Text values come as borrowed or owned strings. Both print without quotes.
        Some(text) => Some(text.to_owned()),
        None if value.is_null() => None,
        // Polars prints large floats as `2.5000e6`. Debug prints `2500000.0`.
        None => Some(match value {
            AnyValue::Float64(f) => format!("{f:?}"),
            AnyValue::Float32(f) => format!("{f:?}"),
            value => value.to_string(),
        }),
    }
}

fn schema_hash(columns: &[ColumnInfo]) -> String {
    let mut hasher = Sha256::new();
    for column in columns {
        hasher.update(column.name.as_bytes());
        hasher.update(b"\t");
        hasher.update(column.data_type.as_bytes());
        hasher.update(b"\n");
    }
    let hex: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    format!("sha256:{hex}")
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    fn csv(options: CsvOptions) -> ReadOptions {
        ReadOptions::Csv(options)
    }

    fn write(dir: &tempfile::TempDir, name: &str, text: &str) -> PathBuf {
        let path = dir.path().join(name);
        fs::write(&path, text).unwrap();
        path
    }

    #[test]
    fn type_names_leave_out_the_time_unit() {
        assert_eq!(
            type_name(&DataType::Datetime(TimeUnit::Microseconds, None)),
            "Datetime"
        );
        assert_eq!(type_name(&DataType::Date), "Date");
        assert_eq!(type_name(&DataType::Int64), "Int64");
    }

    #[test]
    fn floats_print_without_exponent() {
        let df = df!("x" => [2_500_000.0_f64, 1.25, 5.0]).unwrap();
        assert_eq!(
            rows(&df).unwrap(),
            [
                [Some("2500000.0".to_owned())],
                [Some("1.25".to_owned())],
                [Some("5.0".to_owned())]
            ]
        );
    }

    #[tokio::test]
    async fn preview_detects_types_and_nulls() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            &dir,
            "a.csv",
            "name,age,price,active\nAna,30,1.5,true\nLuis,,2.25,false\n",
        );
        let preview = PolarsTabularReader::default()
            .preview(&path, &csv(CsvOptions::default()), 10)
            .await
            .unwrap();
        let types: Vec<_> = preview
            .columns
            .iter()
            .map(|c| c.data_type.as_str())
            .collect();
        assert_eq!(types, ["String", "Int64", "Float64", "Boolean"]);
        assert_eq!(preview.rows[1][1], None);
        assert_eq!(preview.rows[0][0].as_deref(), Some("Ana"));
    }

    #[tokio::test]
    async fn preview_reads_only_max_rows() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(&dir, "a.csv", "n\n1\n2\n3\n");
        let preview = PolarsTabularReader::default()
            .preview(&path, &csv(CsvOptions::default()), 2)
            .await
            .unwrap();
        assert_eq!(preview.rows.len(), 2);
    }

    #[tokio::test]
    async fn options_change_the_parse() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(&dir, "a.csv", "x;y\n1,5;NA\n2,5;b\n");
        let options = CsvOptions {
            delimiter: b';',
            decimal_comma: true,
            null_values: vec!["NA".into()],
            ..CsvOptions::default()
        };
        let preview = PolarsTabularReader::default()
            .preview(&path, &csv(options), 10)
            .await
            .unwrap();
        assert_eq!(preview.columns[0].data_type, "Float64");
        assert_eq!(preview.rows[0][0].as_deref(), Some("1.5"));
        assert_eq!(preview.rows[0][1], None);
    }

    #[tokio::test]
    async fn without_header_columns_get_generated_names() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(&dir, "a.csv", "1,2\n3,4\n");
        let options = CsvOptions {
            has_header: false,
            ..CsvOptions::default()
        };
        let preview = PolarsTabularReader::default()
            .preview(&path, &csv(options), 10)
            .await
            .unwrap();
        assert_eq!(preview.rows.len(), 2);
        assert_eq!(preview.columns.len(), 2);
    }

    #[tokio::test]
    async fn a_late_decimal_or_text_changes_the_type_of_the_column() {
        let dir = tempfile::tempdir().unwrap();
        let mut text = "price,code\n".to_owned();
        for i in 0..500 {
            text.push_str(&format!("{i},{i}\n"));
        }
        text.push_str("1.5,A7\n");
        let source = write(&dir, "late.csv", &text);
        let summary = PolarsTabularReader::default()
            .to_parquet(
                &source,
                &csv(CsvOptions::default()),
                &dir.path().join("v1.parquet"),
            )
            .await
            .unwrap();
        let types: Vec<_> = summary.columns.iter().map(|c| &c.data_type).collect();
        assert_eq!(types, ["Float64", "String"]);
    }

    #[tokio::test]
    async fn a_code_keeps_its_zeros_and_its_digits() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            &dir,
            "a.csv",
            "town,card,n,big,flag,x\n05001,12345678901234567890, 7 ,1e3,TRUE,nan\n76001,2,-8,,False,2\n",
        );
        let preview = PolarsTabularReader::default()
            .preview(&path, &csv(CsvOptions::default()), 10)
            .await
            .unwrap();
        let types: Vec<_> = preview
            .columns
            .iter()
            .map(|c| c.data_type.as_str())
            .collect();
        assert_eq!(
            types,
            ["String", "String", "Int64", "Float64", "Boolean", "Float64"]
        );
        let row: Vec<_> = preview.rows[0].iter().map(Option::as_deref).collect();
        assert_eq!(
            row,
            [
                Some("05001"),
                Some("12345678901234567890"),
                Some("7"),
                Some("1000.0"),
                Some("true"),
                None
            ]
        );
    }

    #[tokio::test]
    async fn files_that_are_not_utf8_are_read() {
        let dir = tempfile::tempdir().unwrap();
        let latin = dir.path().join("latin.csv");
        fs::write(&latin, b" city ,\nBogot\xe1,1\n").unwrap();
        let utf16 = dir.path().join("utf16.csv");
        let mut bytes = vec![0xFF, 0xFE];
        bytes.extend(
            "city,\nBogotá,1\n"
                .encode_utf16()
                .flat_map(u16::to_le_bytes),
        );
        fs::write(&utf16, bytes).unwrap();
        for path in [latin, utf16] {
            let preview = PolarsTabularReader::default()
                .preview(&path, &csv(CsvOptions::default()), 10)
                .await
                .unwrap();
            assert_eq!(preview.rows[0][0].as_deref(), Some("Bogotá"), "{path:?}");
            // The names have no white space, and a column without a name gets one.
            let names: Vec<_> = preview.columns.iter().map(|c| c.name.as_str()).collect();
            assert_eq!(names, ["city", "column_2"]);
        }
    }

    #[test]
    fn the_delimiter_comes_from_the_first_lines() {
        assert_eq!(detect_delimiter("a;b;c\n1,5;2;3\n"), Some(b';'));
        assert_eq!(detect_delimiter("a,b\n\"x;y\",2\n"), Some(b','));
        assert_eq!(detect_delimiter("a\tb\n1\t2\n"), Some(b'\t'));
        assert_eq!(detect_delimiter("a|b\n1|2\n"), Some(b'|'));
        assert_eq!(detect_delimiter("name\nAna\n"), None);
        assert_eq!(
            detect_delimiter("My report, 2025\n\na;b\n1,5;2\n3,5;4\n"),
            Some(b';')
        );
    }

    #[tokio::test]
    async fn columns_with_spaces_between_them_are_read() {
        // The file `horse-colic.data` of UCI has this form: no names, and `?` for a blank.
        let text = "2 1 530101 38.50 66 ?  \r\n1  1 534817 39.2  88 20 \n2 9 530334 ? 40 24\n";
        assert_eq!(detect_delimiter(text), Some(b' '));
        assert_eq!(
            detect_delimiter("Ana Maria Gil\nLuis Paz Rey\nEva Sol Mar\n"),
            None
        );
        assert_eq!(
            one_space(b"a  \"b  c\"\t d\n".to_vec(), b' '),
            b"a \"b  c\" d\n"
        );
        assert_eq!(one_space(b"a  b".to_vec(), b','), b"a  b");

        let dir = tempfile::tempdir().unwrap();
        let path = write(&dir, "horse-colic.data", text);
        let options = CsvOptions {
            delimiter: b' ',
            has_header: false,
            null_values: vec!["?".into()],
            ..CsvOptions::default()
        };
        let reader = PolarsTabularReader::default();
        let found = reader.preview(&path, &csv(options), 10).await.unwrap();
        let types: Vec<_> = found.columns.iter().map(|c| c.data_type.as_str()).collect();
        assert_eq!(
            types,
            ["Int64", "Int64", "Int64", "Float64", "Int64", "Int64"]
        );
        assert_eq!(found.rows.len(), 3);
        assert_eq!((&found.rows[0][5], &found.rows[2][3]), (&None, &None));
    }

    #[test]
    fn a_record_has_quoted_fields_and_lines_in_a_field() {
        let (fields, length) = record(b"a,\"b \"\"c\"\",\nd\",5\" pipe\r\nnext", b',');
        assert_eq!(fields, ["a", "b \"c\",\nd", "5\" pipe"]);
        assert_eq!(length, 24);
        assert_eq!(record(b"a;", b';'), (vec!["a".into(), "".into()], 2));
    }

    #[tokio::test]
    async fn a_table_between_titles_and_totals_is_found_and_read() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            &dir,
            "report.csv",
            "Sales report\nPrepared by, the team\n\nCity;Day;Sales\nCali;2025-01-01;10,5\n;;\nBogotá;2025-01-02;20\nTotal;;30,5\nSource: finance\n",
        );
        let reader = PolarsTabularReader::default();
        let options = CsvOptions {
            delimiter: b';',
            decimal_comma: true,
            ..CsvOptions::default()
        };
        let found = reader
            .layout(&path, &csv(options.clone()), 100)
            .await
            .unwrap();
        assert_eq!((found.rows.len(), found.row_count), (9, 9));
        assert_eq!((found.tables.len(), found.clean), (1, false));
        let area = found.tables[0];
        assert_eq!(
            (area.first_row, area.last_row, area.header_rows),
            (4, Some(7), 1)
        );

        let with = |area| {
            csv(CsvOptions {
                area: Some(area),
                ..options.clone()
            })
        };
        let preview = reader.preview(&path, &with(area), 10).await.unwrap();
        let types: Vec<_> = preview
            .columns
            .iter()
            .map(|c| (c.name.as_str(), c.data_type.as_str()))
            .collect();
        assert_eq!(
            types,
            [("City", "String"), ("Day", "Date"), ("Sales", "Float64")]
        );
        assert_eq!(preview.rows.len(), 2);

        // The user can select fewer columns.
        let last = Area {
            first_column: 3,
            ..area
        };
        let preview = reader.preview(&path, &with(last), 10).await.unwrap();
        assert_eq!(preview.columns.len(), 1);
        assert_eq!(preview.columns[0].name, "Sales");

        let after = Area {
            first_row: 90,
            last_row: None,
            ..area
        };
        let err = reader.preview(&path, &with(after), 10).await.unwrap_err();
        assert_eq!(err.code(), ErrorCode::ValidationFailed);
    }

    #[tokio::test]
    async fn a_file_with_different_numbers_of_fields_is_read() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(&dir, "ragged.csv", "a,b\n1,2,extra\n3\n4,5\n");
        let reader = PolarsTabularReader::default();
        let found = reader
            .layout(&path, &csv(CsvOptions::default()), 100)
            .await
            .unwrap();
        assert!(!found.clean);
        let options = CsvOptions {
            area: Some(found.tables[0]),
            ..CsvOptions::default()
        };
        let preview = reader.preview(&path, &csv(options), 10).await.unwrap();
        let names: Vec<_> = preview.columns.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, ["a", "b", "column_3"]);
        assert_eq!(preview.rows.len(), 3);
        assert_eq!(preview.rows[0][2].as_deref(), Some("extra"));
    }

    #[tokio::test]
    async fn clear_dates_become_dates_on_import() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            &dir,
            "a.csv",
            "d,m\n2026-02-01,10/31/2016\n2026-02-02,1/2/2016\n",
        );
        let preview = PolarsTabularReader::default()
            .preview(&path, &csv(CsvOptions::default()), 10)
            .await
            .unwrap();
        assert_eq!(preview.columns[0].data_type, "Date");
        assert_eq!(preview.rows[0][1].as_deref(), Some("2016-10-31"));
    }

    #[tokio::test]
    async fn dates_with_two_meanings_stay_text() {
        // Spec 11.5: do not guess the meaning of 01/02/2026.
        let dir = tempfile::tempdir().unwrap();
        let path = write(&dir, "a.csv", "d\n01/02/2026\n");
        let preview = PolarsTabularReader::default()
            .preview(&path, &csv(CsvOptions::default()), 10)
            .await
            .unwrap();
        assert_eq!(preview.columns[0].data_type, "String");
    }

    #[tokio::test]
    async fn csv_to_parquet_writes_a_readable_file() {
        let dir = tempfile::tempdir().unwrap();
        let source = write(&dir, "a.csv", "name,age\nAna,30\nLuis,41\n");
        let target = dir.path().join("out").join("v1.parquet");
        let summary = PolarsTabularReader::default()
            .to_parquet(&source, &csv(CsvOptions::default()), &target)
            .await
            .unwrap();
        assert_eq!(summary.row_count, 2);
        assert_eq!(summary.columns.len(), 2);
        assert!(summary.schema_hash.starts_with("sha256:"));
        let df = ParquetReader::new(File::open(&target).unwrap())
            .finish()
            .unwrap();
        assert_eq!(df.shape(), (2, 2));
    }

    #[tokio::test]
    async fn invalid_input_is_an_import_error() {
        let dir = tempfile::tempdir().unwrap();
        let bad = write(&dir, "bad.csv", "a,b\n1,2,3,4\n");
        let err = PolarsTabularReader::default()
            .preview(&bad, &csv(CsvOptions::default()), 10)
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::ImportFailed);

        let missing = dir.path().join("missing.csv");
        let err = PolarsTabularReader::default()
            .preview(&missing, &csv(CsvOptions::default()), 10)
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::ImportFailed);
    }

    #[tokio::test]
    async fn parquet_files_are_read_and_checked() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.parquet");
        let mut df = df!("x" => [1_i64, 2, 3], "t" => ["a", "b", "c"]).unwrap();
        write_parquet(&mut df, &path).unwrap();
        let reader = PolarsTabularReader::default();
        let preview = reader
            .preview(&path, &ReadOptions::Parquet, 2)
            .await
            .unwrap();
        assert_eq!(preview.rows.len(), 2);
        assert_eq!(preview.columns[0].data_type, "Int64");

        fs::write(&path, "x").unwrap();
        let err = reader
            .preview(&path, &ReadOptions::Parquet, 2)
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::ImportFailed);
    }
}
