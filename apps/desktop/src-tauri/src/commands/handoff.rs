//! `project_handoff`: takes the tables of a project to another tool (stage 33).

use datara_application::datasets::HANDOFF_OPERATION;
use datara_domain::handoff::{HandoffRequest, Untranslated};
use datara_shared::ids::ProjectId;
use serde::Serialize;
use tauri::State;

use crate::commands::datasets::Datasets;
use crate::commands::jobs::{JobDto, Jobs};
use crate::error::IpcError;

/// The plan of an export.
#[derive(Debug, Clone, Serialize)]
pub struct HandoffDto {
    /// The job that writes the export. A check has no job.
    pub job: Option<JobDto>,
    /// The new folder or the file. It is `null` if the request has no path.
    pub path: Option<String>,
    pub untranslated: Vec<Untranslated>,
    pub notes: Vec<String>,
}

/// Finds what an export cannot translate. With `start`, it also starts the job that writes the
/// export. The job makes a new folder, or the file that the user selected.
#[tauri::command]
pub async fn project_handoff(
    datasets: State<'_, Datasets>,
    jobs: State<'_, Jobs>,
    project_id: ProjectId,
    request: HandoffRequest,
    start: bool,
) -> Result<HandoffDto, IpcError> {
    let prepared = datasets.prepare_handoff(project_id, request).await?;
    let path = prepared.target.as_ref().map(|p| p.display().to_string());
    let untranslated = prepared.plan.untranslated.clone();
    let notes = prepared.plan.notes.clone();
    let job = if start {
        let service = datasets.inner().clone();
        let label = prepared.label.clone();
        let job = jobs
            .submit(
                project_id,
                HANDOFF_OPERATION,
                &label,
                move |job| async move {
                    service.write_handoff(prepared, &job).await?;
                    Ok(None)
                },
            )
            .await?;
        Some(job.into())
    } else {
        None
    };
    Ok(HandoffDto {
        job,
        path,
        untranslated,
        notes,
    })
}
