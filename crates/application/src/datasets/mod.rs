//! Dataset use cases: list, get and delete (spec 11.4).

use datara_domain::dataset::{Dataset, DatasetDetail, DatasetRepository};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{DatasetId, ProjectId};

/// Runs the dataset use cases on a [`DatasetRepository`] and a [`StorageProvider`].
#[derive(Debug, Clone)]
pub struct DatasetService<D, S> {
    datasets: D,
    storage: S,
}

impl<D: DatasetRepository, S: StorageProvider> DatasetService<D, S> {
    #[must_use]
    pub fn new(datasets: D, storage: S) -> Self {
        Self { datasets, storage }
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
