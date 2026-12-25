//! The port that reads tabular files and writes Parquet (spec 5.5, 11.5).

use std::path::Path;

use datara_shared::ids::DatasetId;
use serde::{Deserialize, Serialize};

use crate::dataset::transform::Step;
use crate::error::DomainError;

/// The options to read a delimited text file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CsvOptions {
    /// One ASCII byte, for example `b','` or `b'\t'`.
    pub delimiter: u8,
    pub has_header: bool,
    /// `true` reads `1,5` as one and a half.
    pub decimal_comma: bool,
    /// Text values to read as null in all columns. An empty field is always null.
    pub null_values: Vec<String>,
}

impl Default for CsvOptions {
    fn default() -> Self {
        Self {
            delimiter: b',',
            has_header: true,
            decimal_comma: false,
            null_values: Vec::new(),
        }
    }
}

/// A column name and its detected type, for example `Int64` or `String`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ColumnInfo {
    pub name: String,
    pub data_type: String,
}

/// The first rows of a file. A `None` cell is a null value.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TablePreview {
    pub columns: Vec<ColumnInfo>,
    pub rows: Vec<Vec<Option<String>>>,
}

/// The result of a file conversion to Parquet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportSummary {
    pub columns: Vec<ColumnInfo>,
    pub row_count: u64,
    /// `sha256:<hex>` of the column names and types, in order.
    pub schema_hash: String,
}

/// The options to read one sheet of a workbook (XLSX or XLS).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExcelOptions {
    pub sheet: String,
    pub has_header: bool,
}

/// The options for one file format. The source of a dataset keeps them, so a refresh reads the
/// file in the same way.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "format", rename_all = "snake_case")]
pub enum ReadOptions {
    Csv(CsvOptions),
    Excel(ExcelOptions),
    Parquet,
    /// One table or view of a SQLite database.
    Sqlite {
        table: String,
    },
    /// The plugin that reads the file (spec 11.19).
    Plugin {
        id: String,
    },
    /// The current version of another dataset with a recipe (spec 11.20). No file reader uses it.
    Derived {
        dataset_id: DatasetId,
        steps: Vec<Step>,
    },
}

/// Reads tabular files. The implementation runs the file work outside the async runtime.
pub trait TabularReader: Send + Sync {
    /// Returns the sheet names of a workbook in workbook order, or the tables and views of a
    /// SQLite database in name order.
    fn sheet_names(
        &self,
        path: &Path,
    ) -> impl Future<Output = Result<Vec<String>, DomainError>> + Send;

    /// Returns the id of the installed plugin that reads files with this lowercase extension.
    fn plugin_for(
        &self,
        extension: &str,
    ) -> impl Future<Output = Result<Option<String>, DomainError>> + Send;

    /// Finds the delimiter of a text file from its first lines. `None` if no delimiter fits.
    fn detect_delimiter(
        &self,
        path: &Path,
    ) -> impl Future<Output = Result<Option<u8>, DomainError>> + Send;

    /// Reads the first `max_rows` data rows of a file.
    fn preview(
        &self,
        path: &Path,
        options: &ReadOptions,
        max_rows: usize,
    ) -> impl Future<Output = Result<TablePreview, DomainError>> + Send;

    /// Reads a whole file and writes it to `target` as Parquet. Creates the folder of `target`.
    fn to_parquet(
        &self,
        source: &Path,
        options: &ReadOptions,
        target: &Path,
    ) -> impl Future<Output = Result<ImportSummary, DomainError>> + Send;
}
