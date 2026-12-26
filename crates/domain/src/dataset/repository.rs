use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId};

use super::catalog::Catalog;
use super::rules::QualityRule;
use super::{DataSource, Dataset, DatasetDetail, DatasetProfile, DatasetVersion};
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

    /// Returns the saved profile of a version, or `None` if there is no profile.
    fn profile(
        &self,
        version_id: DatasetVersionId,
    ) -> impl Future<Output = Result<Option<DatasetProfile>, DomainError>> + Send;

    /// Saves the profile of a version. It replaces an older profile of the same version.
    fn save_profile(
        &self,
        version_id: DatasetVersionId,
        profile: &DatasetProfile,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// Returns the quality rules of a dataset in the order of the user.
    fn rules(
        &self,
        id: DatasetId,
    ) -> impl Future<Output = Result<Vec<QualityRule>, DomainError>> + Send;

    /// Replaces the quality rules of a dataset.
    fn save_rules(
        &self,
        id: DatasetId,
        rules: &[QualityRule],
    ) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// Returns the data dictionary of a dataset. It is empty if the user wrote nothing.
    fn catalog(&self, id: DatasetId) -> impl Future<Output = Result<Catalog, DomainError>> + Send;

    /// Replaces the data dictionary of a dataset.
    fn save_catalog(
        &self,
        id: DatasetId,
        catalog: &Catalog,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// Gives a dataset a new name.
    fn rename(
        &self,
        id: DatasetId,
        name: &str,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// Deletes a dataset with its versions and schema. Deletes its source record
    /// if no other dataset uses it. Returns `DATASET_NOT_FOUND` if it does not exist.
    fn delete(&self, id: DatasetId) -> impl Future<Output = Result<(), DomainError>> + Send;
}
