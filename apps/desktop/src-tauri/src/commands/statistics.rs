//! Statistics commands: `statistics_status`, `statistics_run`, `analysis_list` and
//! `analysis_delete` (spec 11.14). `statistics_run` runs in a job.

use datara_application::statistics::{StatisticsService, TEST_OPERATION};
use datara_domain::dataset::transform::Step;
use datara_domain::statistics::{Analysis, StatResult, StatTest};
use datara_infrastructure::polars::PolarsDatasetReader;
use datara_infrastructure::python::PythonWorker;
use datara_shared::ids::{AnalysisId, DatasetId, DatasetVersionId};
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::{SqliteAnalysisRepository, SqliteDatasetRepository};
use serde::Serialize;
use tauri::State;

use crate::commands::jobs::{JobDto, Jobs};
use crate::error::IpcError;

/// The statistics service that the app keeps in its state.
pub type Statistics = StatisticsService<
    SqliteDatasetRepository,
    LocalStorageProvider,
    PolarsDatasetReader,
    PythonWorker,
    SqliteAnalysisRepository,
>;

/// The state of the Python Worker on this computer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StatusDto {
    pub available: bool,
    pub version: Option<String>,
    pub message: Option<String>,
}

/// A saved analysis as the frontend receives it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AnalysisDto {
    pub id: AnalysisId,
    pub dataset_id: DatasetId,
    pub version_id: DatasetVersionId,
    pub title: String,
    pub test: StatTest,
    pub steps: Vec<Step>,
    pub result: StatResult,
    pub created_at: String,
}

impl From<Analysis> for AnalysisDto {
    fn from(analysis: Analysis) -> Self {
        Self {
            id: analysis.id,
            dataset_id: analysis.dataset_id,
            version_id: analysis.version_id,
            title: analysis.test.title(),
            test: analysis.test,
            steps: analysis.steps,
            result: analysis.result,
            created_at: analysis.created_at.to_string(),
        }
    }
}

#[tauri::command]
pub async fn statistics_status(statistics: State<'_, Statistics>) -> Result<StatusDto, IpcError> {
    let status = statistics.status().await;
    Ok(StatusDto {
        available: status.available,
        version: status.version,
        message: status.message,
    })
}

/// Starts a job that runs `test` on the recipe result of a version. `expectation` is the idea of the user.
/// `None` uses the current version.
/// The job `result_ref` is the id of the saved analysis.
#[tauri::command]
pub async fn statistics_run(
    statistics: State<'_, Statistics>,
    jobs: State<'_, Jobs>,
    dataset_id: DatasetId,
    version_id: Option<DatasetVersionId>,
    steps: Vec<Step>,
    test: StatTest,
    expectation: Option<String>,
) -> Result<JobDto, IpcError> {
    let request = statistics
        .prepare(dataset_id, version_id, &steps, test, expectation)
        .await?;
    let label = request.label().to_owned();
    let project_id = request.project_id();
    let service = statistics.inner().clone();
    let job = jobs
        .submit(project_id, TEST_OPERATION, &label, move |job| async move {
            let analysis = service.run(request, &job).await?;
            Ok(Some(analysis.id.to_string()))
        })
        .await?;
    Ok(job.into())
}

/// Returns the analyses of a dataset, newest first.
#[tauri::command]
pub async fn analysis_list(
    statistics: State<'_, Statistics>,
    dataset_id: DatasetId,
) -> Result<Vec<AnalysisDto>, IpcError> {
    let list = statistics.list(dataset_id).await?;
    Ok(list.into_iter().map(AnalysisDto::from).collect())
}

#[tauri::command]
pub async fn analysis_delete(
    statistics: State<'_, Statistics>,
    analysis_id: AnalysisId,
) -> Result<(), IpcError> {
    Ok(statistics.delete(analysis_id).await?)
}
