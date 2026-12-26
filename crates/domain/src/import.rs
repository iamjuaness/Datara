//! The port that reads tabular files and writes Parquet (spec 5.5, 11.5).

use std::path::{Path, PathBuf};

use datara_shared::ids::{ConnectionId, DatasetId};
use serde::{Deserialize, Serialize};

use crate::connection::Incremental;
use crate::dataset::transform::Step;
use crate::error::DomainError;

/// The part of a sheet or of a text file that holds one table (spec 11.21). Rows and columns start
/// at 1, like the row numbers of Excel. Without a last row or a last column, the table goes to the
/// end of the file. Then a refresh also finds the new rows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Area {
    pub first_row: u32,
    pub last_row: Option<u32>,
    pub first_column: u32,
    pub last_column: Option<u32>,
    /// The rows at the top that hold the column names. 0 if the table has no names.
    pub header_rows: u32,
}

/// The cells of a file before Datara reads them as a table, and the tables that Datara found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Layout {
    /// The text of the first rows, from row 1 and column 1.
    pub rows: Vec<Vec<Option<String>>>,
    /// The number of rows that Datara examined.
    pub row_count: u32,
    /// The tables, the largest first.
    pub tables: Vec<Area>,
    /// `true` if the file is one table with names and no other cells.
    pub clean: bool,
}

/// The options to read a delimited text file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CsvOptions {
    /// One ASCII byte, for example `b','` or `b'\t'`. A space reads one or more spaces as one
    /// delimiter.
    pub delimiter: u8,
    pub has_header: bool,
    /// `true` reads `1,5` as one and a half.
    pub decimal_comma: bool,
    /// Text values to read as null in all columns. An empty field is always null.
    pub null_values: Vec<String>,
    /// The table to read. `None` reads the whole file, and `has_header` tells if it has names.
    #[serde(default)]
    pub area: Option<Area>,
}

impl Default for CsvOptions {
    fn default() -> Self {
        Self {
            delimiter: b',',
            has_header: true,
            decimal_comma: false,
            null_values: Vec::new(),
            area: None,
        }
    }
}

/// A file in a ZIP file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ZipEntry {
    /// The name with its folders, as the ZIP file gives it. Do not use it as a path.
    pub name: String,
    /// The number of bytes after the extraction.
    pub size: u64,
}

/// A column name and its detected type, for example `Int64` or `String`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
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
    /// The table to read. `None` reads all used cells, and `has_header` tells if they have names.
    #[serde(default)]
    pub area: Option<Area>,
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
    /// One list of records of a JSON file.
    Json {
        list: String,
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
    /// A query of a database server. No file reader uses it.
    Database {
        connection_id: ConnectionId,
        query: String,
        /// `None` reads all the rows in each refresh.
        incremental: Option<Incremental>,
    },
}

/// Reads tabular files. The implementation runs the file work outside the async runtime.
pub trait TabularReader: Send + Sync {
    /// Returns the sheet names of a workbook in workbook order, or the tables and views of a
    /// SQLite database in name order, or the lists of a JSON file, the longest first.
    fn sheet_names(
        &self,
        path: &Path,
    ) -> impl Future<Output = Result<Vec<String>, DomainError>> + Send;

    /// Returns the id of the installed plugin that reads files with this lowercase extension.
    fn plugin_for(
        &self,
        extension: &str,
    ) -> impl Future<Output = Result<Option<String>, DomainError>> + Send;

    /// Reads the file at a web address into `folder`, and returns its path. The extension of the
    /// file agrees with its format.
    fn download(
        &self,
        address: &str,
        folder: &Path,
    ) -> impl Future<Output = Result<PathBuf, DomainError>> + Send;

    /// Returns the files of a ZIP file, without the hidden ones.
    fn zip_files(
        &self,
        path: &Path,
    ) -> impl Future<Output = Result<Vec<ZipEntry>, DomainError>> + Send;

    /// Extracts the files with these names into `folder`, and returns their paths in the same
    /// order. Each file gets a different name.
    fn unzip(
        &self,
        path: &Path,
        names: Vec<String>,
        folder: &Path,
    ) -> impl Future<Output = Result<Vec<PathBuf>, DomainError>> + Send;

    /// Finds the delimiter of a text file from its first lines. `None` if no delimiter fits.
    fn detect_delimiter(
        &self,
        path: &Path,
    ) -> impl Future<Output = Result<Option<u8>, DomainError>> + Send;

    /// Reads the first `max_rows` rows of a sheet or of a text file as they are, and finds the
    /// tables between the titles, the notes and the totals. Other formats have no layout.
    fn layout(
        &self,
        path: &Path,
        options: &ReadOptions,
        max_rows: usize,
    ) -> impl Future<Output = Result<Layout, DomainError>> + Send;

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
