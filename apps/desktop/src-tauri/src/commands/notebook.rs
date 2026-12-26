//! Notebook commands: `notebook_run` runs a cell and sends each output to a channel. The other
//! commands stop the cell or the process, and install a package.

use datara_application::notebook::{Cell, NotebookService};
use datara_domain::dataset::transform::Step;
use datara_domain::notebook::{CellOutput, CellResult, Packages, Variable};
use datara_infrastructure::polars::PolarsDatasetReader;
use datara_infrastructure::python::PythonNotebooks;
use datara_shared::ids::{DatasetId, ProjectId};
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::SqliteDatasetRepository;
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::Channel;

use crate::error::IpcError;

/// The notebook service that the app keeps in its state.
pub type Notebooks = NotebookService<
    SqliteDatasetRepository,
    LocalStorageProvider,
    PolarsDatasetReader,
    PythonNotebooks,
>;

/// A cell as the frontend sends it.
#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum CellDto {
    Python {
        code: String,
    },
    Sql {
        dataset_id: DatasetId,
        steps: Vec<Step>,
        variable: String,
    },
    Save {
        variable: String,
        name: String,
    },
}

impl From<CellDto> for Cell {
    fn from(cell: CellDto) -> Self {
        match cell {
            CellDto::Python { code } => Self::Python { code },
            CellDto::Sql {
                dataset_id,
                steps,
                variable,
            } => Self::Sql {
                dataset_id,
                steps,
                variable,
            },
            CellDto::Save { variable, name } => Self::Save { variable, name },
        }
    }
}

/// The notebook process of a project.
#[derive(Debug, Clone, Serialize)]
pub struct NotebookDto {
    /// `false` if the next cell starts a new process.
    pub started: bool,
    pub running: bool,
    pub variables: Vec<Variable>,
    /// The working folder of the code.
    pub folder: String,
}

#[tauri::command]
pub async fn notebook_state(
    notebooks: State<'_, Notebooks>,
    project_id: ProjectId,
) -> Result<NotebookDto, IpcError> {
    let state = notebooks.state(project_id).await;
    Ok(NotebookDto {
        started: state.is_some(),
        running: state.as_ref().is_some_and(|s| s.running),
        variables: state.map(|s| s.variables).unwrap_or_default(),
        folder: notebooks.folder(project_id).display().to_string(),
    })
}

/// Runs a cell and returns its end. `on_output` gets each output while the cell runs, and `None`
/// after the last one: a large output can arrive after the answer of the command.
#[tauri::command]
pub async fn notebook_run(
    notebooks: State<'_, Notebooks>,
    project_id: ProjectId,
    cell: CellDto,
    on_output: Channel<Option<CellOutput>>,
) -> Result<CellResult, IpcError> {
    let send = |output| {
        // The window can close while the cell runs.
        let _ = on_output.send(output);
    };
    let result = notebooks
        .run(project_id, cell.into(), &|output| send(Some(output)))
        .await;
    send(None);
    Ok(result?)
}

/// Stops the cell that runs. The variables stay.
#[tauri::command]
pub async fn notebook_interrupt(
    notebooks: State<'_, Notebooks>,
    project_id: ProjectId,
) -> Result<(), IpcError> {
    notebooks.interrupt(project_id).await;
    Ok(())
}

/// Stops the process. The next cell starts a new one without variables.
#[tauri::command]
pub async fn notebook_stop(
    notebooks: State<'_, Notebooks>,
    project_id: ProjectId,
) -> Result<(), IpcError> {
    notebooks.stop(project_id).await;
    Ok(())
}

/// The packages that the user installed for the notebooks of a project.
#[tauri::command]
pub async fn notebook_packages(
    notebooks: State<'_, Notebooks>,
    project_id: ProjectId,
) -> Result<Packages, IpcError> {
    Ok(notebooks.packages(project_id).await)
}

/// Gives a project its own Python of this version. `null` goes back to the Python of all the projects.
#[tauri::command]
pub async fn notebook_set_python(
    notebooks: State<'_, Notebooks>,
    project_id: ProjectId,
    version: Option<String>,
) -> Result<(), IpcError> {
    Ok(notebooks.set_python(project_id, version.as_deref()).await?)
}

/// Installs a package of PyPI for the notebooks.
#[tauri::command]
pub async fn notebook_install(
    notebooks: State<'_, Notebooks>,
    project_id: ProjectId,
    package: String,
) -> Result<(), IpcError> {
    Ok(notebooks.install(project_id, &package).await?)
}
