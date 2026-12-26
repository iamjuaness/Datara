//! Refresh use case (spec 11.18): read the source again and apply the recipe again.

use datara_domain::connection::RemoteRead;
use datara_domain::dataset::{DatasetReader, DatasetRepository, DatasetVersion};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::flow::{ColumnChange, column_changes};
use datara_domain::import::{ReadOptions, TabularReader};
use datara_domain::project::ProjectRepository;
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId};

use crate::connections::RemoteSource;
use crate::datasets::DatasetService;
use crate::imports::{ImportService, READING};
use crate::jobs::{JobContext, cancelled_error};

/// The rows that a refresh reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Read {
    /// The source. An incremental source gives only its new rows.
    Source,
    /// The source with all its rows.
    Complete,
    /// The rows of the last read. The refresh only applies the recipe again, because a table that
    /// the recipe reads has new data.
    Saved,
}

/// Runs the refresh of a dataset.
#[derive(Debug, Clone)]
pub struct RefreshService<P, D, S, T, R, C> {
    imports: ImportService<P, D, S, T>,
    datasets: DatasetService<D, S, R>,
    remote: C,
}

/// A refresh that [`RefreshService::prepare`] checked.
#[derive(Debug, Clone)]
pub struct PreparedRefresh {
    dataset_id: DatasetId,
    project_id: ProjectId,
    label: String,
    read: Read,
}

impl PreparedRefresh {
    #[must_use]
    pub fn project_id(&self) -> ProjectId {
        self.project_id
    }

    #[must_use]
    pub fn label(&self) -> &str {
        &self.label
    }
}

impl<P, D, S, T, R, C> RefreshService<P, D, S, T, R, C>
where
    P: ProjectRepository,
    D: DatasetRepository,
    S: StorageProvider + Clone + 'static,
    T: TabularReader,
    R: DatasetReader,
    C: RemoteSource,
{
    #[must_use]
    pub fn new(
        imports: ImportService<P, D, S, T>,
        datasets: DatasetService<D, S, R>,
        remote: C,
    ) -> Self {
        Self {
            imports,
            datasets,
            remote,
        }
    }

    /// Checks that the dataset can be refreshed before the job starts.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND`, or `VALIDATION_FAILED` if the source cannot be read again.
    pub async fn prepare(
        &self,
        dataset_id: DatasetId,
        read: Read,
    ) -> Result<PreparedRefresh, DomainError> {
        let detail = self.datasets.get(dataset_id).await?;
        let source = &detail.source;
        let no_file = matches!(
            source.read_options,
            Some(ReadOptions::Derived { .. } | ReadOptions::Database { .. })
        );
        if read != Read::Saved
            && !no_file
            && (source.read_options.is_none() || source.original_path.is_none())
        {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Datara does not know how to read this source again. Import the file again.",
            ));
        }
        Ok(PreparedRefresh {
            dataset_id,
            read,
            project_id: detail.dataset.project_id,
            label: format!(
                "Refresh {} from {}",
                detail.dataset.name, source.original_name
            ),
        })
    }

    /// Reads the source again, applies the recipe of the current version and saves the result as the
    /// new current version. `None` if the data did not change. `changes` gets the differences of the
    /// columns of the source, also after an error. Runs in a job. The temporary file is always removed.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` if the file is not there or a step does not fit the new data,
    /// `IMPORT_FAILED`, `JOB_CANCELLED`, or a storage error code.
    pub async fn run(
        &self,
        request: &PreparedRefresh,
        job: &JobContext,
        changes: &mut Vec<ColumnChange>,
    ) -> Result<Option<DatasetVersion>, DomainError> {
        let detail = self.datasets.get(request.dataset_id).await?;
        let saved = self.datasets.source_file(&detail).await?;
        let derived = matches!(
            detail.source.read_options,
            Some(ReadOptions::Derived { .. })
        );
        if request.read == Read::Saved && !derived {
            return self
                .datasets
                .save_refresh(request.dataset_id, &saved, job)
                .await;
        }
        let file = self
            .datasets
            .project_root(request.project_id)
            .join("tmp")
            .join(format!("{}-refresh.parquet", DatasetVersionId::new()));
        job.report(0.05, "Reading the source file");
        let result = async {
            match &detail.source.read_options {
                Some(ReadOptions::Derived { dataset_id, steps }) => {
                    self.datasets
                        .write_derived(*dataset_id, steps, &file)
                        .await?;
                }
                Some(ReadOptions::Database {
                    connection_id,
                    query,
                    incremental,
                }) => {
                    job.report(0.05, READING);
                    let only_new = incremental.is_some() && request.read == Read::Source;
                    let read = RemoteRead {
                        query,
                        limit: None,
                        sync: incremental.as_ref(),
                        previous: only_new.then_some(saved.as_path()),
                        output: &file,
                    };
                    let name = Some(detail.source.original_name.as_str());
                    tokio::select! {
                        name = self.remote.fetch(*connection_id, name, read) => name?,
                        () = job.cancelled() => return Err(cancelled_error()),
                    };
                }
                _ => tokio::select! {
                    read = self.imports.read_again(&detail.source, &file) => read?,
                    () = job.cancelled() => return Err(cancelled_error()),
                },
            }
            job.check_cancelled()?;
            let (old, new) = (
                self.datasets.columns(&saved).await?,
                self.datasets.columns(&file).await?,
            );
            *changes = column_changes(&old, &new);
            self.datasets
                .save_refresh(request.dataset_id, &file, job)
                .await
        }
        .await;
        self.datasets.remove_file(&file);
        result
    }
}
