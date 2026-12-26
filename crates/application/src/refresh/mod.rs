//! Refresh use case (spec 11.18): read the source again and apply the recipe again.

use datara_domain::connection::RemoteRead;
use datara_domain::dataset::{DatasetReader, DatasetRepository, DatasetVersion};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::import::{ReadOptions, TabularReader};
use datara_domain::project::ProjectRepository;
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId};

use crate::connections::RemoteSource;
use crate::datasets::DatasetService;
use crate::imports::{ImportService, READING};
use crate::jobs::{JobContext, cancelled_error};

/// The job operation of a refresh.
pub const REFRESH_OPERATION: &str = "dataset.refresh";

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
    complete: bool,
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

    /// Checks that the dataset can be refreshed before the job starts. `complete` also reads the
    /// rows of an incremental source that Datara already has.
    ///
    /// # Errors
    ///
    /// `DATASET_NOT_FOUND`, or `VALIDATION_FAILED` if the source cannot be read again.
    pub async fn prepare(
        &self,
        dataset_id: DatasetId,
        complete: bool,
    ) -> Result<PreparedRefresh, DomainError> {
        let detail = self.datasets.get(dataset_id).await?;
        let source = &detail.source;
        let no_file = matches!(
            source.read_options,
            Some(ReadOptions::Derived { .. } | ReadOptions::Database { .. })
        );
        if !no_file && (source.read_options.is_none() || source.original_path.is_none()) {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Datara does not know how to read this source again. Import the file again.",
            ));
        }
        Ok(PreparedRefresh {
            dataset_id,
            complete,
            project_id: detail.dataset.project_id,
            label: format!(
                "Refresh {} from {}",
                detail.dataset.name, source.original_name
            ),
        })
    }

    /// Reads the source file again, applies the recipe of the current version and saves the
    /// result as the new current version. Runs in a job. The temporary file is always removed.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` if the file is not there or a step does not fit the new data,
    /// `IMPORT_FAILED`, `JOB_CANCELLED`, or a storage error code.
    pub async fn run(
        &self,
        request: PreparedRefresh,
        job: &JobContext,
    ) -> Result<DatasetVersion, DomainError> {
        let detail = self.datasets.get(request.dataset_id).await?;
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
                    let previous = match incremental {
                        Some(_) if !request.complete => {
                            Some(self.datasets.source_file(&detail).await?)
                        }
                        _ => None,
                    };
                    let read = RemoteRead {
                        query,
                        limit: None,
                        sync: incremental.as_ref(),
                        previous: previous.as_deref(),
                        output: &file,
                    };
                    tokio::select! {
                        name = self.remote.fetch(*connection_id, read) => name?,
                        () = job.cancelled() => return Err(cancelled_error()),
                    };
                }
                _ => self.imports.read_again(&detail.source, &file).await?,
            }
            job.check_cancelled()?;
            self.datasets
                .save_refresh(request.dataset_id, &file, job)
                .await
        }
        .await;
        self.datasets.remove_file(&file);
        result
    }
}
