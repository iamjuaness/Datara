use std::path::Path;

use crate::dataset::transform::Step;
use crate::error::DomainError;
use crate::import::ColumnInfo;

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
}

/// One page of rows. A `None` cell is a null value.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TablePage {
    pub columns: Vec<ColumnInfo>,
    pub rows: Vec<Vec<Option<String>>>,
    /// The number of rows that match the search, in all pages.
    pub total_rows: u64,
}

/// The port that reads pages of a stored dataset version.
pub trait DatasetReader: Send + Sync {
    /// Reads one page of a Parquet file. It reads only the first `max_columns` columns.
    fn page(
        &self,
        path: &Path,
        request: &PageRequest,
        max_columns: usize,
    ) -> impl Future<Output = Result<TablePage, DomainError>> + Send;
}
