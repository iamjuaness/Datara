//! Model commands: `model_train`, `model_list`, `model_delete`, `model_predict`,
//! `model_predict_one` and `model_check` (spec 11.15 and stage 19).
//! `model_train`, `model_predict` and `model_check` run in a job.

use std::collections::BTreeMap;

use datara_application::models::{
    CHECK_OPERATION, ModelService, PREDICT_OPERATION, TRAIN_OPERATION,
};
use datara_domain::dataset::transform::Step;
use datara_domain::model::{Model, ModelSpec};
use datara_domain::statistics::StatResult;
use datara_infrastructure::polars::PolarsDatasetReader;
use datara_infrastructure::python::PythonWorker;
use datara_shared::ids::{DatasetId, DatasetVersionId, ModelId, ProjectId};
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::{SqliteDatasetRepository, SqliteModelRepository};
use serde::Serialize;
use tauri::State;

use crate::commands::jobs::{JobDto, Jobs};
use crate::error::IpcError;

/// The model service that the app keeps in its state.
pub type Models = ModelService<
    SqliteDatasetRepository,
    LocalStorageProvider,
    PolarsDatasetReader,
    PythonWorker,
    SqliteModelRepository,
>;

/// A model as the frontend receives it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ModelDto {
    pub id: ModelId,
    pub project_id: ProjectId,
    pub dataset_id: DatasetId,
    pub version_id: DatasetVersionId,
    pub name: String,
    pub spec: ModelSpec,
    pub steps: Vec<Step>,
    pub result: StatResult,
    pub created_at: String,
}

impl From<Model> for ModelDto {
    fn from(model: Model) -> Self {
        Self {
            id: model.id,
            project_id: model.project_id,
            dataset_id: model.dataset_id,
            version_id: model.version_id,
            name: model.name,
            spec: model.spec,
            steps: model.steps,
            result: model.result,
            created_at: model.created_at.to_string(),
        }
    }
}

/// Starts a job that trains a model on the recipe result of a version. `None` uses the
/// current version. The job `result_ref` is the id of the saved model.
#[tauri::command]
pub async fn model_train(
    models: State<'_, Models>,
    jobs: State<'_, Jobs>,
    dataset_id: DatasetId,
    version_id: Option<DatasetVersionId>,
    steps: Vec<Step>,
    name: String,
    spec: ModelSpec,
) -> Result<JobDto, IpcError> {
    let request = models
        .prepare_train(dataset_id, version_id, &steps, &name, spec)
        .await?;
    let label = request.label().to_owned();
    let project_id = request.project_id();
    let service = models.inner().clone();
    let job = jobs
        .submit(project_id, TRAIN_OPERATION, &label, move |job| async move {
            let model = service.train(request, &job).await?;
            Ok(Some(model.id.to_string()))
        })
        .await?;
    Ok(job.into())
}

/// Returns the models of a project, newest first.
#[tauri::command]
pub async fn model_list(
    models: State<'_, Models>,
    project_id: ProjectId,
) -> Result<Vec<ModelDto>, IpcError> {
    let list = models.list(project_id).await?;
    Ok(list.into_iter().map(ModelDto::from).collect())
}

/// Deletes a model and its file.
#[tauri::command]
pub async fn model_delete(models: State<'_, Models>, model_id: ModelId) -> Result<(), IpcError> {
    Ok(models.delete(model_id).await?)
}

/// Uses a model with one row that the user wrote. The conclusion is the prediction.
#[tauri::command]
pub async fn model_predict_one(
    models: State<'_, Models>,
    model_id: ModelId,
    values: BTreeMap<String, String>,
) -> Result<StatResult, IpcError> {
    Ok(models.predict_one(model_id, &values).await?)
}

/// Starts a job that adds the columns of the model to the recipe result of a version and saves
/// it as the new current version. `threshold` is the limit of the chance for the value to find.
/// The job `result_ref` is the id of the new version.
#[tauri::command]
pub async fn model_predict(
    models: State<'_, Models>,
    jobs: State<'_, Jobs>,
    model_id: ModelId,
    dataset_id: DatasetId,
    version_id: Option<DatasetVersionId>,
    steps: Vec<Step>,
    threshold: Option<f64>,
) -> Result<JobDto, IpcError> {
    let request = models
        .prepare_use("Predict with", model_id, dataset_id, version_id, &steps)
        .await?;
    let label = request.label().to_owned();
    let project_id = request.project_id();
    let service = models.inner().clone();
    let job = jobs
        .submit(
            project_id,
            PREDICT_OPERATION,
            &label,
            move |job| async move {
                let version = service.predict(request, threshold, &job).await?;
                Ok(Some(version.id.to_string()))
            },
        )
        .await?;
    Ok(job.into())
}

/// Starts a job that compares the recipe result of a version with the training data of a model.
/// The result is the first of the `checks` of the model. The job `result_ref` is the model id.
#[tauri::command]
pub async fn model_check(
    models: State<'_, Models>,
    jobs: State<'_, Jobs>,
    model_id: ModelId,
    dataset_id: DatasetId,
    version_id: Option<DatasetVersionId>,
    steps: Vec<Step>,
) -> Result<JobDto, IpcError> {
    let request = models
        .prepare_use("Check", model_id, dataset_id, version_id, &steps)
        .await?;
    let label = request.label().to_owned();
    let project_id = request.project_id();
    let service = models.inner().clone();
    let job = jobs
        .submit(project_id, CHECK_OPERATION, &label, move |job| async move {
            service.check(request, &job).await?;
            Ok(Some(model_id.to_string()))
        })
        .await?;
    Ok(job.into())
}
