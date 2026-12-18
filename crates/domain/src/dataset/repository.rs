use datara_shared::ids::ProjectId;

use super::{DataSource, Dataset, DatasetVersion};
use crate::error::DomainError;

/// Stores datasets with their source and versions.
pub trait DatasetRepository: Send + Sync {
    /// Saves a source, a dataset and its first version in one transaction.
    fn register(
        &self,
        source: &DataSource,
        dataset: &Dataset,
        version: &DatasetVersion,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// Returns the datasets of a project. The newest dataset is first.
    fn list(
        &self,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<Vec<Dataset>, DomainError>> + Send;
}
