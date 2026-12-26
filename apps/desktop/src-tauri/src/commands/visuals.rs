//! Report commands: `document_get` and `document_save` (spec 11.20), `chart_export_png`,
//! `report_save`, `report_save_pptx`, and `chart_list` and `dashboard_list` for the data of older versions.

use std::path::PathBuf;

use datara_application::visuals::VisualService;
use datara_domain::visual::{Chart, ChartSpec, Dashboard, DashboardLayout, DocumentKind};
use datara_shared::ids::{ChartId, DashboardId, DatasetId, DatasetVersionId, ProjectId};
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::SqliteVisualRepository;
use serde::Serialize;
use tauri::State;

use crate::error::IpcError;

/// The chart and dashboard service that the app keeps in its state.
pub type Visuals = VisualService<SqliteVisualRepository, LocalStorageProvider>;

/// A chart as the frontend receives it. Timestamps are RFC 3339 text in UTC.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ChartDto {
    pub id: ChartId,
    pub project_id: ProjectId,
    pub dataset_id: DatasetId,
    pub version_id: DatasetVersionId,
    pub name: String,
    pub spec: ChartSpec,
    pub created_at: String,
    pub updated_at: String,
}

impl From<Chart> for ChartDto {
    fn from(chart: Chart) -> Self {
        Self {
            id: chart.id,
            project_id: chart.project_id,
            dataset_id: chart.dataset_id,
            version_id: chart.version_id,
            name: chart.name,
            spec: chart.spec,
            created_at: chart.created_at.to_string(),
            updated_at: chart.updated_at.to_string(),
        }
    }
}

/// A dashboard as the frontend receives it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DashboardDto {
    pub id: DashboardId,
    pub project_id: ProjectId,
    pub name: String,
    pub layout: DashboardLayout,
    pub created_at: String,
    pub updated_at: String,
}

impl From<Dashboard> for DashboardDto {
    fn from(dashboard: Dashboard) -> Self {
        Self {
            id: dashboard.id,
            project_id: dashboard.project_id,
            name: dashboard.name,
            layout: dashboard.layout,
            created_at: dashboard.created_at.to_string(),
            updated_at: dashboard.updated_at.to_string(),
        }
    }
}

#[tauri::command]
pub async fn chart_list(
    visuals: State<'_, Visuals>,
    project_id: ProjectId,
) -> Result<Vec<ChartDto>, IpcError> {
    let list = visuals.list_charts(project_id).await?;
    Ok(list.into_iter().map(ChartDto::from).collect())
}

/// Writes the PNG bytes of a chart to `path`. `path` comes from the save dialog.
#[tauri::command]
pub async fn chart_export_png(
    visuals: State<'_, Visuals>,
    path: PathBuf,
    bytes: Vec<u8>,
) -> Result<(), IpcError> {
    Ok(visuals.write_png(&path, &bytes)?)
}

/// Writes an HTML report of a dashboard.
#[tauri::command]
pub async fn report_save(
    visuals: State<'_, Visuals>,
    path: PathBuf,
    html: String,
) -> Result<(), IpcError> {
    Ok(visuals.write_report(&path, &html)?)
}

/// Writes a notebook as a Jupyter file or as a Python script. `path` comes from the save dialog.
#[tauri::command]
pub async fn notebook_save_file(
    visuals: State<'_, Visuals>,
    path: PathBuf,
    text: String,
) -> Result<(), IpcError> {
    Ok(visuals.write_notebook(&path, &text)?)
}

/// Writes the report as a PowerPoint presentation. `path` comes from the save dialog.
#[tauri::command]
pub async fn report_save_pptx(
    visuals: State<'_, Visuals>,
    path: PathBuf,
    bytes: Vec<u8>,
) -> Result<(), IpcError> {
    Ok(visuals.write_presentation(&path, &bytes)?)
}

#[tauri::command]
pub async fn dashboard_list(
    visuals: State<'_, Visuals>,
    project_id: ProjectId,
) -> Result<Vec<DashboardDto>, IpcError> {
    let list = visuals.list_dashboards(project_id).await?;
    Ok(list.into_iter().map(DashboardDto::from).collect())
}

/// Returns the report or the data model of a project. `null` if the project has none.
#[tauri::command]
pub async fn document_get(
    visuals: State<'_, Visuals>,
    project_id: ProjectId,
    kind: DocumentKind,
) -> Result<Option<serde_json::Value>, IpcError> {
    Ok(visuals.document(project_id, kind).await?)
}

#[tauri::command]
pub async fn document_save(
    visuals: State<'_, Visuals>,
    project_id: ProjectId,
    kind: DocumentKind,
    body: serde_json::Value,
) -> Result<(), IpcError> {
    Ok(visuals.save_document(project_id, kind, &body).await?)
}

#[cfg(test)]
mod tests {
    use datara_domain::project::{Project, ProjectName, ProjectRepository};
    use datara_storage::sqlite::{SqliteProjectRepository, open_in_memory};
    use serde_json::{Value, json};
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{
        INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets,
    };
    use tauri::webview::InvokeRequest;

    use super::*;

    fn invoke(
        webview: &tauri::WebviewWindow<MockRuntime>,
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
    fn documents_and_report_files_are_saved_through_ipc() {
        let pool = tauri::async_runtime::block_on(open_in_memory()).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let project = Project::new(
            ProjectName::parse("Sales").unwrap(),
            None,
            "2026-12-18T10:00:00Z".parse().unwrap(),
        );
        tauri::async_runtime::block_on(SqliteProjectRepository::new(pool.clone()).create(&project))
            .unwrap();
        let app = mock_builder()
            .manage(Visuals::new(
                SqliteVisualRepository::new(pool),
                // The exports of the test are outside the data folder, like the files of a user.
                LocalStorageProvider::new(dir.path().join("data")),
            ))
            .invoke_handler(tauri::generate_handler![
                document_get,
                document_save,
                chart_export_png,
                report_save,
                report_save_pptx,
                notebook_save_file
            ])
            .build(mock_context(noop_assets()))
            .unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let args = |kind: &str| json!({ "projectId": project.id, "kind": kind });
        assert_eq!(
            invoke(&webview, "document_get", args("report")).unwrap(),
            Value::Null
        );
        let body = json!({ "version": 1, "pages": [{ "name": "Overview" }] });
        let save =
            |body: &Value| json!({ "projectId": project.id, "kind": "report", "body": body });
        invoke(&webview, "document_save", save(&body)).unwrap();
        assert_eq!(
            invoke(&webview, "document_get", args("report")).unwrap(),
            body
        );
        let err = invoke(&webview, "document_save", save(&json!([1]))).unwrap_err();
        assert_eq!(err["code"], "VALIDATION_FAILED");

        let png = dir.path().join("chart.png");
        let bytes = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2];
        invoke(
            &webview,
            "chart_export_png",
            json!({ "path": png, "bytes": bytes }),
        )
        .unwrap();
        assert_eq!(std::fs::read(&png).unwrap(), bytes);
        let err = invoke(
            &webview,
            "chart_export_png",
            json!({ "path": dir.path().join("chart.txt"), "bytes": bytes }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "VALIDATION_FAILED");

        let report = dir.path().join("report.html");
        let html = "<!DOCTYPE html><title>Overview</title>";
        invoke(
            &webview,
            "report_save",
            json!({ "path": report, "html": html }),
        )
        .unwrap();
        assert_eq!(std::fs::read_to_string(&report).unwrap(), html);
        for (path, html) in [
            (dir.path().join("report.txt"), html),
            (report.clone(), "<script>alert(1)</script>"),
        ] {
            let err = invoke(
                &webview,
                "report_save",
                json!({ "path": path, "html": html }),
            )
            .unwrap_err();
            assert_eq!(err["code"], "VALIDATION_FAILED");
        }

        let slides = dir.path().join("report.pptx");
        // A notebook is a Jupyter file or a script.
        let folder = std::path::absolute(dir.path()).unwrap();
        let save = |name: &str, text: &str| {
            let args = json!({ "path": folder.join(name), "text": text });
            invoke(&webview, "notebook_save_file", args)
        };
        save("a.ipynb", r#"{"cells":[]}"#).unwrap();
        save("a.py", "print(1)").unwrap();
        assert_eq!(
            std::fs::read_to_string(folder.join("a.py")).unwrap(),
            "print(1)"
        );
        for (name, text) in [("b.ipynb", "print(1)"), ("b.exe", "x"), ("b", "x")] {
            assert_eq!(save(name, text).unwrap_err()["code"], "VALIDATION_FAILED");
        }

        let zip = b"PK\x03\x04slides".to_vec();
        let save = |path: &std::path::Path, bytes: &[u8]| {
            let args = json!({ "path": path, "bytes": bytes });
            invoke(&webview, "report_save_pptx", args)
        };
        save(&slides, &zip).unwrap();
        assert_eq!(std::fs::read(&slides).unwrap(), zip);
        for (path, bytes) in [(&report, zip.as_slice()), (&slides, b"slides")] {
            assert_eq!(save(path, bytes).unwrap_err()["code"], "VALIDATION_FAILED");
        }
    }
}
