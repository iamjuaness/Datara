//! Dataset use cases: list, get, delete (spec 11.4) and read pages (spec 11.6).

use datara_domain::dataset::{
    Dataset, DatasetDetail, DatasetReader, DatasetRepository, PageRequest, TablePage,
};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{DatasetId, ProjectId};

/// The maximum number of rows in one page.
pub const MAX_PAGE_ROWS: u32 = 500;

/// The maximum number of columns in one page. Wider datasets show their first columns.
pub const MAX_PAGE_COLUMNS: usize = 200;

/// Runs the dataset use cases on a [`DatasetRepository`], a [`StorageProvider`] and a [`DatasetReader`].
#[derive(Debug, Clone)]
pub struct DatasetService<D, S, R> {
    datasets: D,
    storage: S,
    reader: R,
}

impl<D: DatasetRepository, S: StorageProvider, R: DatasetReader> DatasetService<D, S, R> {
    #[must_use]
    pub fn new(datasets: D, storage: S, reader: R) -> Self {
        Self {
            datasets,
            storage,
            reader,
        }
    }

    /// Reads one page of the current version of a dataset. The UI never receives the full dataset.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND`, `VALIDATION_FAILED` for a bad limit, sort column or recipe, or `STORAGE_ERROR`.
    pub async fn page(
        &self,
        id: DatasetId,
        request: &PageRequest,
    ) -> Result<TablePage, DomainError> {
        if !(1..=MAX_PAGE_ROWS).contains(&request.limit) {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                format!("The page size must be from 1 to {MAX_PAGE_ROWS} rows."),
            ));
        }
        datara_domain::dataset::transform::validate(&request.steps)?;
        let detail = self.get(id).await?;
        let path = self
            .storage
            .project_root(detail.dataset.project_id)
            .join(&detail.version.storage_uri);
        self.reader.page(&path, request, MAX_PAGE_COLUMNS).await
    }

    /// Returns the datasets of a project, newest first.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the read fails.
    pub async fn list(&self, project_id: ProjectId) -> Result<Vec<Dataset>, DomainError> {
        self.datasets.list(project_id).await
    }

    /// Returns a dataset with its source, current version and schema.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND` or `STORAGE_ERROR`.
    pub async fn get(&self, id: DatasetId) -> Result<DatasetDetail, DomainError> {
        self.datasets.get(id).await?.ok_or_else(|| {
            DomainError::new(ErrorCode::DatasetNotFound, "The dataset does not exist.")
        })
    }

    /// Deletes the dataset records, then the dataset folder with its Parquet files.
    /// The original source file is not changed.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND`, or a storage error code. If only the folder removal
    /// fails, the dataset is already deleted and the error says so.
    pub async fn delete(&self, id: DatasetId) -> Result<(), DomainError> {
        let detail = self.get(id).await?;
        self.datasets.delete(id).await?;
        let folder = self
            .storage
            .project_root(detail.dataset.project_id)
            .join("datasets")
            .join(id.to_string());
        self.storage.delete_directory(&folder).map_err(|err| {
            let detail = err.detail().unwrap_or(err.message()).to_owned();
            DomainError::new(
                err.code(),
                "The dataset was deleted, but some of its files could not be removed.",
            )
            .with_detail(detail)
        })
    }
}
