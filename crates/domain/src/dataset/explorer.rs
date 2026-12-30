use std::path::Path;

use crate::dataset::profile::DatasetProfile;
use crate::dataset::transform::{Step, StepInputs};
use crate::error::DomainError;
use crate::import::{ColumnInfo, ImportSummary};
use crate::kaggle::SubmissionCheck;
use serde::{Deserialize, Serialize};

/// The file format of an export (spec 11.11).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExportFormat {
    Csv,
    Parquet,
    Xlsx,
    /// Stata. SPSS, SAS and R also open this file.
    Dta,
    /// One JSON list with an object for each row.
    Json,
    /// One JSON object in each line.
    Jsonl,
    /// Feather, the file form of Apache Arrow.
    Feather,
    Sqlite,
}

impl ExportFormat {
    /// The file extension, without the dot.
    #[must_use]
    pub fn extension(self) -> &'static str {
        match self {
            Self::Csv => "csv",
            Self::Parquet => "parquet",
            Self::Xlsx => "xlsx",
            Self::Dta => "dta",
            Self::Json => "json",
            Self::Jsonl => "jsonl",
            Self::Feather => "feather",
            Self::Sqlite => "sqlite",
        }
    }

    /// The name of the format in a message.
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::Csv => "CSV",
            Self::Parquet => "Parquet",
            Self::Xlsx => "XLSX",
            Self::Dta => "Stata",
            Self::Json => "JSON",
            Self::Jsonl => "JSON Lines",
            Self::Feather => "Feather",
            Self::Sqlite => "SQLite",
        }
    }
}

/// The maximum number of data rows in an XLSX sheet. The header uses one more row.
pub const MAX_XLSX_ROWS: u64 = 1_048_575;

/// A sort on one column.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sort {
    pub column: String,
    pub descending: bool,
}

/// One page of a dataset, with an optional recipe, sort and text search (spec 11.6, 11.11).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PageRequest {
    /// The number of rows to skip, after the search and the sort.
    pub offset: u64,
    /// The maximum number of rows in the page.
    pub limit: u32,
    pub sort: Option<Sort>,
    /// Keeps the rows that contain this text in one or more cells. Case is ignored.
    pub search: Option<String>,
    /// The recipe to apply before the search and the sort. The stored file does not change.
    pub steps: Vec<Step>,
    /// The files of the other datasets that the steps read. The service fills it.
    pub inputs: StepInputs,
}

/// One page of rows. A `None` cell is a null value.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TablePage {
    pub columns: Vec<ColumnInfo>,
    pub rows: Vec<Vec<Option<String>>>,
    /// The number of rows that match the search, in all pages.
    pub total_rows: u64,
}

/// The port that reads pages of stored dataset versions and writes new versions.
pub trait DatasetReader: Send + Sync {
    /// Reads one page of a Parquet file. It reads only the first `max_columns` columns.
    fn page(
        &self,
        path: &Path,
        request: &PageRequest,
        max_columns: usize,
    ) -> impl Future<Output = Result<TablePage, DomainError>> + Send;

    /// Applies a recipe to a Parquet file and writes the result to `target`.
    /// A failed write leaves no file at `target`.
    fn write_version(
        &self,
        source: &Path,
        steps: &[Step],
        inputs: &StepInputs,
        target: &Path,
    ) -> impl Future<Output = Result<ImportSummary, DomainError>> + Send;

    /// Returns `true` if two Parquet files have the same columns and the same rows in the same order.
    fn same_data(
        &self,
        left: &Path,
        right: &Path,
    ) -> impl Future<Output = Result<bool, DomainError>> + Send;

    /// Writes a Parquet file in another format and returns the number of rows.
    /// A failed write leaves no file at `target`, and an existing file there does not change.
    fn export(
        &self,
        source: &Path,
        format: ExportFormat,
        target: &Path,
    ) -> impl Future<Output = Result<u64, DomainError>> + Send;

    /// Compares a table with the sample file of a competition. With `target`, it writes the CSV file
    /// if there is no problem.
    fn submission(
        &self,
        source: &Path,
        sample: &Path,
        target: Option<&Path>,
    ) -> impl Future<Output = Result<SubmissionCheck, DomainError>> + Send;

    /// Computes the statistics of the first `max_columns` columns of a Parquet file.
    fn profile(
        &self,
        path: &Path,
        max_columns: usize,
    ) -> impl Future<Output = Result<DatasetProfile, DomainError>> + Send;
}
