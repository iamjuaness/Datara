//! Project commands: `project_create`, `project_list`, `project_get`, `project_update`, `project_delete`,
//! and the commands of the project files: `project_save_file`, `project_open_file`, `project_save_all`.

use std::path::PathBuf;

use datara_application::projects::{ProjectInput, ProjectService};
use datara_domain::project::{Project, ProjectDescription};
use datara_shared::ids::ProjectId;
use datara_storage::archive::ProjectArchive;
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::SqliteProjectRepository;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::notebook::Notebooks;
use crate::error::IpcError;

/// The project service that the app keeps in its state.
pub type Projects = ProjectService<SqliteProjectRepository, LocalStorageProvider>;

/// A project as the frontend receives it. Timestamps are RFC 3339 text in UTC.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ProjectDto {
    pub id: ProjectId,
    pub name: String,
    pub description: Option<String>,
    pub private: bool,
    pub created_at: String,
    pub updated_at: String,
}

impl From<Project> for ProjectDto {
    fn from(project: Project) -> Self {
        Self {
            id: project.id,
            name: project.name.as_str().to_owned(),
            description: project
                .description
                .as_ref()
                .map(ProjectDescription::as_str)
                .map(str::to_owned),
            private: project.private,
            created_at: project.created_at.to_string(),
            updated_at: project.updated_at.to_string(),
        }
    }
}

/// The input of `project_create` and `project_update`.
#[derive(Debug, Clone, Deserialize)]
pub struct ProjectInputDto {
    pub name: String,
    pub description: Option<String>,
    #[serde(default)]
    pub private: bool,
}

impl From<ProjectInputDto> for ProjectInput {
    fn from(input: ProjectInputDto) -> Self {
        Self {
            name: input.name,
            description: input.description,
            private: input.private,
        }
    }
}

#[tauri::command]
pub async fn project_create(
    projects: State<'_, Projects>,
    input: ProjectInputDto,
) -> Result<ProjectDto, IpcError> {
    Ok(projects.create(input.into()).await?.into())
}

#[tauri::command]
pub async fn project_list(projects: State<'_, Projects>) -> Result<Vec<ProjectDto>, IpcError> {
    let list = projects.list().await?;
    Ok(list.into_iter().map(ProjectDto::from).collect())
}

#[tauri::command]
pub async fn project_get(
    projects: State<'_, Projects>,
    project_id: ProjectId,
) -> Result<ProjectDto, IpcError> {
    Ok(projects.get(project_id).await?.into())
}

#[tauri::command]
pub async fn project_update(
    projects: State<'_, Projects>,
    project_id: ProjectId,
    input: ProjectInputDto,
) -> Result<ProjectDto, IpcError> {
    Ok(projects.update(project_id, input.into()).await?.into())
}

#[tauri::command]
pub async fn project_delete(
    projects: State<'_, Projects>,
    notebooks: State<'_, Notebooks>,
    project_id: ProjectId,
) -> Result<(), IpcError> {
    // The process of the notebook has its working folder in the project. This also stops it.
    notebooks.set_python(project_id, None).await?;
    Ok(projects.delete(project_id).await?)
}

/// Writes a complete project to a `.dtr` file that the user selected in the save dialog.
#[tauri::command]
pub async fn project_save_file(
    archive: State<'_, ProjectArchive>,
    project_id: ProjectId,
    path: PathBuf,
) -> Result<(), IpcError> {
    Ok(archive.save(project_id, &path).await?)
}

/// Makes a new project from a `.dtr` file.
#[tauri::command]
pub async fn project_open_file(
    archive: State<'_, ProjectArchive>,
    path: PathBuf,
) -> Result<ProjectDto, IpcError> {
    Ok(archive.open(&path).await?.into())
}

/// Writes each project to its own file in a folder. Returns the number of files.
#[tauri::command]
pub async fn project_save_all(
    archive: State<'_, ProjectArchive>,
    folder: PathBuf,
) -> Result<usize, IpcError> {
    Ok(archive.save_all(&folder).await?.len())
}

#[cfg(test)]
mod tests {
    use datara_storage::sqlite::open_in_memory;
    use serde_json::{Value, json};
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{
        INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets,
    };
    use tauri::webview::InvokeRequest;
    use tauri::{App, WebviewWindow};

    use super::*;

    fn app() -> (
        App<MockRuntime>,
        WebviewWindow<MockRuntime>,
        tempfile::TempDir,
    ) {
        let pool = tauri::async_runtime::block_on(open_in_memory()).unwrap();
        let data = tempfile::tempdir().unwrap();
        let app = mock_builder()
            .manage(Projects::new(
                SqliteProjectRepository::new(pool.clone()),
                LocalStorageProvider::new(data.path()),
            ))
            .manage(Notebooks::new(
                datara_application::datasets::DatasetService::new(
                    datara_storage::sqlite::SqliteDatasetRepository::new(pool),
                    LocalStorageProvider::new(data.path()),
                    datara_infrastructure::polars::PolarsDatasetReader::default(),
                ),
                datara_infrastructure::python::PythonNotebooks::new(
                    datara_infrastructure::python::PythonWorker::new(
                        data.path().join("worker"),
                        data.path().join("env"),
                    ),
                    data.path().join("packages"),
                ),
            ))
            .invoke_handler(tauri::generate_handler![
                project_create,
                project_list,
                project_get,
                project_update,
                project_delete
            ])
            .build(mock_context(noop_assets()))
            .unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        (app, webview, data)
    }

    fn invoke(
        webview: &WebviewWindow<MockRuntime>,
        cmd: &str,
        args: Value,
    ) -> Result<Value, Value> {
        get_ipc_response(
            webview,
            InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "http://tauri.localhost".parse().unwrap(),
                body: InvokeBody::Json(args),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_owned(),
            },
        )
        .map(|body| body.deserialize::<Value>().unwrap())
    }

    #[test]
    fn create_list_update_and_delete_through_ipc() {
        let (_app, webview, data) = app();

        let created = invoke(
            &webview,
            "project_create",
            json!({ "input": { "name": " Sales ", "description": null } }),
        )
        .unwrap();
        assert_eq!(created["name"], "Sales");
        let id = created["id"].clone();
        let folder = data.path().join("projects").join(id.as_str().unwrap());
        assert!(folder.is_dir());

        let list = invoke(&webview, "project_list", json!({})).unwrap();
        assert_eq!(list.as_array().unwrap().len(), 1);

        let updated = invoke(
            &webview,
            "project_update",
            json!({ "projectId": id, "input": { "name": "Sales EU", "description": "Europe" } }),
        )
        .unwrap();
        assert_eq!(updated["name"], "Sales EU");
        assert_eq!(updated["description"], "Europe");

        invoke(&webview, "project_delete", json!({ "projectId": id })).unwrap();
        assert!(!folder.exists());
        let err = invoke(&webview, "project_get", json!({ "projectId": id })).unwrap_err();
        assert_eq!(err["code"], "PROJECT_NOT_FOUND");
    }

    #[test]
    fn invalid_name_returns_a_validation_error() {
        let (_app, webview, _data) = app();
        let err = invoke(
            &webview,
            "project_create",
            json!({ "input": { "name": "", "description": null } }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "VALIDATION_FAILED");
        assert_eq!(err["message"], "The project name is required.");
        assert!(err["trace_id"].is_string());
    }
}
