//! Import commands: `import_preview_csv`, `import_csv`, `dataset_list`.

use std::path::PathBuf;

use datara_application::imports::{CsvInput, ImportService};
use datara_domain::dataset::Dataset;
use datara_domain::import::{ColumnInfo, TablePreview};
use datara_infrastructure::polars::PolarsTabularReader;
use datara_shared::ids::ProjectId;
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::{SqliteDatasetRepository, SqliteProjectRepository};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::error::IpcError;

/// The import service that the app keeps in its state.
pub type Imports = ImportService<
    SqliteProjectRepository,
    SqliteDatasetRepository,
    LocalStorageProvider,
    PolarsTabularReader,
>;

/// The CSV options from the import dialog.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CsvOptionsDto {
    pub delimiter: Option<String>,
    pub has_header: bool,
    pub decimal_comma: bool,
    pub null_values: Vec<String>,
}

impl From<CsvOptionsDto> for CsvInput {
    fn from(dto: CsvOptionsDto) -> Self {
        Self {
            delimiter: dto.delimiter,
            has_header: dto.has_header,
            decimal_comma: dto.decimal_comma,
            null_values: dto.null_values,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ColumnDto {
    pub name: String,
    pub data_type: String,
}

impl From<ColumnInfo> for ColumnDto {
    fn from(column: ColumnInfo) -> Self {
        Self {
            name: column.name,
            data_type: column.data_type,
        }
    }
}

/// The first rows of a file. A `null` cell is a null value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PreviewDto {
    pub columns: Vec<ColumnDto>,
    pub rows: Vec<Vec<Option<String>>>,
}

impl From<TablePreview> for PreviewDto {
    fn from(preview: TablePreview) -> Self {
        Self {
            columns: preview.columns.into_iter().map(ColumnDto::from).collect(),
            rows: preview.rows,
        }
    }
}

/// A dataset as the frontend receives it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DatasetDto {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub row_count: Option<u64>,
    pub column_count: u32,
    pub created_at: String,
}

impl From<Dataset> for DatasetDto {
    fn from(dataset: Dataset) -> Self {
        Self {
            id: dataset.id.to_string(),
            project_id: dataset.project_id.to_string(),
            name: dataset.name,
            row_count: dataset.row_count,
            column_count: dataset.column_count,
            created_at: dataset.created_at.to_string(),
        }
    }
}

/// Reads the first rows of a file that the user selected in the file dialog.
#[tauri::command]
pub async fn import_preview_csv(
    imports: State<'_, Imports>,
    path: PathBuf,
    options: CsvOptionsDto,
) -> Result<PreviewDto, IpcError> {
    Ok(imports.preview_csv(&path, &options.into()).await?.into())
}

#[tauri::command]
pub async fn import_csv(
    imports: State<'_, Imports>,
    project_id: ProjectId,
    path: PathBuf,
    options: CsvOptionsDto,
) -> Result<DatasetDto, IpcError> {
    Ok(imports
        .import_csv(project_id, &path, &options.into())
        .await?
        .into())
}

#[tauri::command]
pub async fn dataset_list(
    imports: State<'_, Imports>,
    project_id: ProjectId,
) -> Result<Vec<DatasetDto>, IpcError> {
    let datasets = imports.list_datasets(project_id).await?;
    Ok(datasets.into_iter().map(DatasetDto::from).collect())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use datara_storage::sqlite::open_in_memory;
    use serde_json::{Value, json};
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{
        INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets,
    };
    use tauri::webview::InvokeRequest;
    use tauri::{App, WebviewWindow};

    use super::*;
    use crate::commands::projects::{self, Projects};

    struct TestApp {
        _app: App<MockRuntime>,
        webview: WebviewWindow<MockRuntime>,
        data: tempfile::TempDir,
    }

    fn app() -> TestApp {
        let pool = tauri::async_runtime::block_on(open_in_memory()).unwrap();
        let data = tempfile::tempdir().unwrap();
        let storage = LocalStorageProvider::new(data.path());
        let app = mock_builder()
            .manage(Imports::new(
                SqliteProjectRepository::new(pool.clone()),
                SqliteDatasetRepository::new(pool.clone()),
                storage.clone(),
                PolarsTabularReader,
            ))
            .manage(Projects::new(SqliteProjectRepository::new(pool), storage))
            .invoke_handler(tauri::generate_handler![
                projects::project_create,
                import_preview_csv,
                import_csv,
                dataset_list
            ])
            .build(mock_context(noop_assets()))
            .unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        TestApp {
            _app: app,
            webview,
            data,
        }
    }

    fn invoke(app: &TestApp, cmd: &str, args: Value) -> Result<Value, Value> {
        get_ipc_response(
            &app.webview,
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

    fn options() -> Value {
        json!({ "delimiter": ";", "hasHeader": true, "decimalComma": true, "nullValues": ["NA"] })
    }

    #[test]
    fn preview_import_and_list_a_csv_file() {
        let app = app();
        let csv = app.data.path().join("Ventas.csv");
        fs::write(&csv, "producto;precio\nCafé;1,5\nTé;NA\n").unwrap();
        let project = invoke(
            &app,
            "project_create",
            json!({ "input": { "name": "Sales", "description": null } }),
        )
        .unwrap();
        let project_id = project["id"].as_str().unwrap();

        let preview = invoke(
            &app,
            "import_preview_csv",
            json!({ "path": csv, "options": options() }),
        )
        .unwrap();
        assert_eq!(preview["columns"][1]["data_type"], "Float64");
        assert_eq!(preview["rows"][1], json!(["Té", null]));

        let dataset = invoke(
            &app,
            "import_csv",
            json!({ "projectId": project_id, "path": csv, "options": options() }),
        )
        .unwrap();
        assert_eq!(dataset["name"], "Ventas");
        assert_eq!(dataset["row_count"], 2);
        assert_eq!(dataset["column_count"], 2);
        let parquet = app
            .data
            .path()
            .join("projects")
            .join(project_id)
            .join("datasets")
            .join(dataset["id"].as_str().unwrap())
            .join("v1.parquet");
        assert!(parquet.is_file());

        let list = invoke(&app, "dataset_list", json!({ "projectId": project_id })).unwrap();
        assert_eq!(list, json!([dataset]));
    }

    #[test]
    fn errors_have_codes_and_leave_no_files() {
        let app = app();
        let project = invoke(
            &app,
            "project_create",
            json!({ "input": { "name": "Sales", "description": null } }),
        )
        .unwrap();
        let project_id = project["id"].as_str().unwrap();

        let xlsx = app.data.path().join("a.xlsx");
        let err = invoke(
            &app,
            "import_preview_csv",
            json!({ "path": xlsx, "options": options() }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "INVALID_FILE_FORMAT");

        let bad = app.data.path().join("bad.csv");
        fs::write(&bad, "a;b\n1;2;3;4\n").unwrap();
        let err = invoke(
            &app,
            "import_csv",
            json!({ "projectId": project_id, "path": bad, "options": options() }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "IMPORT_FAILED");
        let datasets_dir = app
            .data
            .path()
            .join("projects")
            .join(project_id)
            .join("datasets");
        let leftovers = fs::read_dir(&datasets_dir).map_or(0, Iterator::count);
        assert_eq!(leftovers, 0);

        let err = invoke(
            &app,
            "import_csv",
            json!({ "projectId": ProjectId::new(), "path": bad, "options": options() }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "PROJECT_NOT_FOUND");
    }
}
