//! Job commands: `job_get`, `job_list`, `job_cancel`, and the job events (spec 6.1, 6.2).

use datara_application::imports::IMPORT_OPERATION;
use datara_application::jobs::{JobEvent, JobManager, JobNotifier};
use datara_domain::error::ErrorCode;
use datara_domain::job::{Job, JobStatus};
use datara_shared::ids::{JobId, ProjectId};
use datara_storage::sqlite::SqliteJobRepository;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime, State};

use crate::error::IpcError;

/// The job manager that the app keeps in its state.
pub type Jobs = JobManager<SqliteJobRepository, EventNotifier>;

/// A job as the frontend receives it. `status` is `pending`, `running`, `completed`,
/// `failed` or `cancelled`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct JobDto {
    pub id: String,
    pub project_id: String,
    pub operation: String,
    pub label: String,
    pub status: &'static str,
    pub progress: Option<f32>,
    pub message: Option<String>,
    pub error_code: Option<ErrorCode>,
    pub result_ref: Option<String>,
    pub created_at: String,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
}

impl From<Job> for JobDto {
    fn from(job: Job) -> Self {
        Self {
            id: job.id.to_string(),
            project_id: job.project_id.to_string(),
            operation: job.operation,
            label: job.label,
            status: job.status.as_str(),
            progress: job.progress,
            message: job.message,
            error_code: job.error_code,
            result_ref: job.result_ref,
            created_at: job.created_at.to_string(),
            started_at: job.started_at.map(|t| t.to_string()),
            finished_at: job.finished_at.map(|t| t.to_string()),
        }
    }
}

/// The payload of the `dataset:created` event.
#[derive(Debug, Clone, Serialize)]
struct DatasetCreated {
    project_id: String,
    dataset_id: String,
}

/// Sends job changes to the webview as Tauri events.
pub struct EventNotifier {
    emit: Box<dyn Fn(&'static str, serde_json::Value) + Send + Sync>,
}

impl EventNotifier {
    pub fn new<R: Runtime>(app: AppHandle<R>) -> Self {
        Self {
            emit: Box::new(move |event, payload| {
                if let Err(err) = app.emit(event, payload) {
                    tracing::warn!(event, %err, "an event could not be sent");
                }
            }),
        }
    }
}

impl std::fmt::Debug for EventNotifier {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("EventNotifier")
    }
}

impl JobNotifier for EventNotifier {
    fn notify(&self, event: JobEvent, job: &Job) {
        let dto = JobDto::from(job.clone());
        (self.emit)(event.name(), serde_json::to_value(&dto).unwrap_or_default());
        if let (JobStatus::Completed, IMPORT_OPERATION, Some(dataset_id)) =
            (job.status, job.operation.as_str(), &job.result_ref)
        {
            let payload = DatasetCreated {
                project_id: dto.project_id,
                dataset_id: dataset_id.clone(),
            };
            (self.emit)(
                "dataset:created",
                serde_json::to_value(payload).unwrap_or_default(),
            );
        }
    }
}

#[tauri::command]
pub async fn job_get(jobs: State<'_, Jobs>, job_id: JobId) -> Result<JobDto, IpcError> {
    Ok(jobs.get(job_id).await?.into())
}

/// Returns the newest jobs of a project, newest first.
#[tauri::command]
pub async fn job_list(
    jobs: State<'_, Jobs>,
    project_id: ProjectId,
) -> Result<Vec<JobDto>, IpcError> {
    let list = jobs.list(project_id).await?;
    Ok(list.into_iter().map(JobDto::from).collect())
}

/// Asks a pending or running job to stop. The job sends `job:cancelled` when it stops.
#[tauri::command]
pub async fn job_cancel(jobs: State<'_, Jobs>, job_id: JobId) -> Result<(), IpcError> {
    Ok(jobs.cancel(job_id).await?)
}
