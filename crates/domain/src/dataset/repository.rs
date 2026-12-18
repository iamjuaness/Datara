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
