//! Statistics use cases (spec 11.14): run a test on a dataset version in a job, and keep the result.

use datara_domain::dataset::transform::Step;
use datara_domain::dataset::{DatasetReader, DatasetRepository};
use datara_domain::error::DomainError;
use datara_domain::statistics::{
    self, Analysis, AnalysisRepository, EngineStatus, StatTest, StatisticsEngine,
};
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{AnalysisId, DatasetId, DatasetVersionId, ProjectId};

use crate::datasets::{DatasetService, PreparedExtract};
use crate::jobs::JobContext;

/// The job operation of a statistics test.
pub const TEST_OPERATION: &str = "statistics.test";

/// Runs the statistics use cases.
#[derive(Debug, Clone)]
pub struct StatisticsService<D, S, R, E, A> {
    datasets: DatasetService<D, S, R>,
    engine: E,
    analyses: A,
}

/// A test that [`StatisticsService::prepare`] checked.
#[derive(Debug, Clone)]
pub struct PreparedAnalysis {
    extract: PreparedExtract,
    test: StatTest,
    label: String,
}

impl PreparedAnalysis {
    #[must_use]
    pub fn project_id(&self) -> ProjectId {
        self.extract.project_id
    }

    /// The job label, for example "t-test of price by region on sales version 2".
    #[must_use]
    pub fn label(&self) -> &str {
        &self.label
    }
}

impl<D, S, R, E, A> StatisticsService<D, S, R, E, A>
where
    D: DatasetRepository,
    S: StorageProvider,
    R: DatasetReader,
    E: StatisticsEngine,
    A: AnalysisRepository,
{
    #[must_use]
    pub fn new(datasets: DatasetService<D, S, R>, engine: E, analyses: A) -> Self {
        Self {
            datasets,
            engine,
            analyses,
        }
    }

    /// Tells if the statistics engine can run on this computer.
    pub async fn status(&self) -> EngineStatus {
        self.engine.status().await
    }

    /// Checks a test before its job starts. `None` uses the current version.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED`, `DATASET_NOT_FOUND`, or `STORAGE_ERROR`.
    pub async fn prepare(
        &self,
        dataset_id: DatasetId,
        version: Option<DatasetVersionId>,
        steps: &[Step],
        test: StatTest,
    ) -> Result<PreparedAnalysis, DomainError> {
        statistics::validate(&test, steps)?;
        let extract = self
            .datasets
            .prepare_extract(dataset_id, version, steps)
            .await?;
        let label = format!(
            "{} on {} version {}",
            test.title(),
            extract.dataset_name,
            extract.version_number
        );
        Ok(PreparedAnalysis {
            extract,
            test,
            label,
        })
    }

    /// Writes the columns of the test to a temporary file, runs the test and saves the result.
    /// Runs in a job. A cancel stops the engine. The temporary file is always removed.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for data that do not fit the test, `JOB_CANCELLED`,
    /// `WORKER_UNAVAILABLE`, or `STORAGE_ERROR`.
    pub async fn run(
        &self,
        request: PreparedAnalysis,
        job: &JobContext,
    ) -> Result<Analysis, DomainError> {
        let id = AnalysisId::new();
        job.report(0.05, "Preparing the data");
        let select = Step::Select {
            columns: request.test.columns(),
        };
        let path = self
            .datasets
            .write_extract(&request.extract, &[select], &id.to_string())
            .await?;
        let result = async {
            job.check_cancelled()?;
            job.report(
                0.3,
                "Running the test. The first test also installs Python packages",
            );
            let result = tokio::select! {
                result = self.engine.run(&path, &request.test) => result?,
                () = job.cancelled() => return Err(crate::jobs::cancelled_error()),
            };
            job.report(0.9, "Saving the result");
            let analysis = Analysis {
                id,
                project_id: request.extract.project_id,
                dataset_id: request.extract.dataset_id,
                version_id: request.extract.version_id,
                test: request.test,
                steps: request.extract.steps,
                result,
                created_at: crate::now(),
            };
            self.analyses.save(&analysis).await?;
            Ok(analysis)
        }
        .await;
        self.datasets.remove_extract(&path);
        result
    }

    /// Returns the analyses of a dataset, newest first.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn list(&self, dataset_id: DatasetId) -> Result<Vec<Analysis>, DomainError> {
        self.analyses.list(dataset_id).await
    }

    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn get(&self, id: AnalysisId) -> Result<Option<Analysis>, DomainError> {
        self.analyses.get(id).await
    }

    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn delete(&self, id: AnalysisId) -> Result<(), DomainError> {
        self.analyses.delete(id).await
    }
}
