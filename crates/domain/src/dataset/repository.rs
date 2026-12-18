use datara_shared::ids::{DatasetId, ProjectId};

use super::{DataSource, Dataset, DatasetDetail, DatasetVersion};
use crate::error::DomainError;
use crate::import::ColumnInfo;

/// Stores datasets with their source, versions and schema.
pub trait DatasetRepository: Send + Sync {
    /// Saves a source, a dataset, its first version and the version schema in one transaction.
    fn register(
        &self,
        source: &DataSource,
        dataset: &Dataset,
        version: &DatasetVersion,
        columns: &[ColumnInfo],
    ) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// Saves a new version and its schema, then makes it the current version of its dataset.
    /// The dataset gets the row count, column count and schema hash of the version.
    /// A version number that already exists is a `STORAGE_ERROR`.
    fn add_version(
        &self,
        version: &DatasetVersion,
        columns: &[ColumnInfo],
        schema_hash: &str,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// Returns the versions of a dataset. The newest version is first.
    fn versions(
        &self,
        id: DatasetId,
    ) -> impl Future<Output = Result<Vec<DatasetVersion>, DomainError>> + Send;

    /// Returns the datasets of a project. The newest dataset is first.
    fn list(
        &self,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<Vec<Dataset>, DomainError>> + Send;

    /// Returns a dataset with its source, current version and schema.
    fn get(
        &self,
        id: DatasetId,
    ) -> impl Future<Output = Result<Option<DatasetDetail>, DomainError>> + Send;

    /// Deletes a dataset with its versions and schema. Deletes its source record
    /// if no other dataset uses it. Returns `DATASET_NOT_FOUND` if it does not exist.
    fn delete(&self, id: DatasetId) -> impl Future<Output = Result<(), DomainError>> + Send;
}
