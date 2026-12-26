//! Flow commands: `flow_get`, `flow_refresh`, `flow_save_schedule` and `dataset_refresh`, and the
//! work that runs the schedules (`professional-evolution.md`, stage 15).

use std::collections::HashMap;
use std::time::Duration;

use datara_application::flow::{FlowService, PreparedFlow};
use datara_domain::error::DomainError;
use datara_domain::flow::{RefreshRun, Schedule};
use datara_infrastructure::polars::{PolarsDatasetReader, PolarsTabularReader};
use datara_shared::ids::{DatasetId, ProjectId};
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::{
    SqliteDatasetRepository, SqliteFlowRepository, SqliteProjectRepository,
};
use serde::Serialize;
use tauri::State;

use crate::commands::connections::Connections;
use crate::commands::datasets::Datasets;
use crate::commands::jobs::{JobDto, Jobs};
use crate::error::IpcError;

/// The time between two checks of the schedules.
const CHECK_SCHEDULES: Duration = Duration::from_secs(30);

/// The flow service that the app keeps in its state.
pub type Flows = FlowService<
    SqliteProjectRepository,
    SqliteDatasetRepository,
    LocalStorageProvider,
    PolarsTabularReader,
    PolarsDatasetReader,
    Connections,
    SqliteFlowRepository,
>;

/// The tables of a project with their dependencies, the last refreshes and the schedule.
#[derive(Debug, Serialize)]
pub struct FlowDto {
    /// For each table, the tables that it reads.
    pub inputs: HashMap<DatasetId, Vec<DatasetId>>,
    /// Newest first.
    pub runs: Vec<RefreshRun>,
    pub schedule: Option<Schedule>,
    pub next_at: Option<String>,
}

#[tauri::command]
pub async fn flow_get(flows: State<'_, Flows>, project_id: ProjectId) -> Result<FlowDto, IpcError> {
    let flow = flows.flow(project_id).await?;
    Ok(FlowDto {
        inputs: flow
            .links
            .into_iter()
            .map(|l| (l.dataset_id, l.inputs))
            .collect(),
        runs: flow.runs,
        schedule: flow.schedule,
        next_at: flow.next.map(|t| t.to_string()),
    })
}

/// Starts a job that refreshes all the tables of a project in the order of their dependencies.
#[tauri::command]
pub async fn flow_refresh(
    flows: State<'_, Flows>,
    jobs: State<'_, Jobs>,
    project_id: ProjectId,
) -> Result<JobDto, IpcError> {
    let flow = flows.prepare(project_id, None, false).await?;
    Ok(start(&flows, &jobs, flow).await?)
}

/// Starts a job that reads the source of a dataset again and applies the recipe of the current
/// version again (spec 11.18). Then it calculates the tables that read this dataset. With
/// `complete`, an incremental source also reads its old rows. The job result is the id of the
/// current version.
#[tauri::command]
pub async fn dataset_refresh(
    flows: State<'_, Flows>,
    datasets: State<'_, Datasets>,
    jobs: State<'_, Jobs>,
    dataset_id: DatasetId,
    complete: Option<bool>,
) -> Result<JobDto, IpcError> {
    let project_id = datasets.get(dataset_id).await?.dataset.project_id;
    let root = Some((dataset_id, complete.unwrap_or_default()));
    let flow = flows.prepare(project_id, root, false).await?;
    Ok(start(&flows, &jobs, flow).await?)
}

/// Changes the schedule of a project. `null` removes it.
#[tauri::command]
pub async fn flow_save_schedule(
    flows: State<'_, Flows>,
    project_id: ProjectId,
    schedule: Option<Schedule>,
) -> Result<(), IpcError> {
    Ok(flows.save_schedule(project_id, schedule).await?)
}

async fn start(flows: &Flows, jobs: &Jobs, flow: PreparedFlow) -> Result<JobDto, DomainError> {
    let service = flows.clone();
    let (project_id, operation, label) =
        (flow.project_id(), flow.operation(), flow.label().to_owned());
    let job = jobs
        .submit(project_id, operation, &label, move |job| async move {
            service.run(flow, &job).await
        })
        .await?;
    Ok(job.into())
}

/// Starts the scheduled refreshes while the app is open.
pub async fn run_schedules(flows: Flows, jobs: Jobs) {
    loop {
        // The first check waits too, so the window opens before the work starts.
        tokio::time::sleep(CHECK_SCHEDULES).await;
        let due = flows.take_due(jiff::Timestamp::now()).await;
        let due = due.inspect_err(warn).unwrap_or_default();
        // A project that cannot start does not stop the other projects.
        for project_id in due {
            let started = async {
                let flow = flows.prepare(project_id, None, true).await?;
                start(&flows, &jobs, flow).await
            };
            let _ = started.await.inspect_err(warn);
        }
    }
}

fn warn(err: &DomainError) {
    let detail = err.detail().unwrap_or_else(|| err.message());
    tracing::warn!(%detail, "a scheduled refresh could not start");
}
