//! Import commands: `import_list_sheets`, `import_preview`, `import_dataset`.
//! `import_dataset` runs the import in a job.

use std::path::PathBuf;

use datara_application::imports::{IMPORT_OPERATION, ImportInput, ImportService};
use datara_domain::import::{ColumnInfo, TablePreview};
use datara_infrastructure::polars::PolarsTabularReader;
use datara_shared::ids::ProjectId;
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::{SqliteDatasetRepository, SqliteProjectRepository};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::jobs::{JobDto, Jobs};
use crate::error::IpcError;

/// The import service that the app keeps in its state.
pub type Imports = ImportService<
    SqliteProjectRepository,
    SqliteDatasetRepository,
    LocalStorageProvider,
    PolarsTabularReader,
>;

/// The import options from the import dialog. The file extension selects the format.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportOptionsDto {
    pub delimiter: Option<String>,
    pub has_header: bool,
    pub decimal_comma: bool,
    pub null_values: Vec<String>,
    #[serde(default)]
    pub sheet_name: Option<String>,
}

impl From<ImportOptionsDto> for ImportInput {
    fn from(dto: ImportOptionsDto) -> Self {
        Self {
            delimiter: dto.delimiter,
            has_header: dto.has_header,
            decimal_comma: dto.decimal_comma,
            null_values: dto.null_values,
            sheet_name: dto.sheet_name,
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

/// Returns the sheet names of a workbook that the user selected in the file dialog.
#[tauri::command]
pub async fn import_list_sheets(
    imports: State<'_, Imports>,
    path: PathBuf,
) -> Result<Vec<String>, IpcError> {
    Ok(imports.list_sheets(&path).await?)
}

/// Reads the first rows of a file that the user selected in the file dialog.
#[tauri::command]
pub async fn import_preview(
    imports: State<'_, Imports>,
    path: PathBuf,
    options: ImportOptionsDto,
) -> Result<PreviewDto, IpcError> {
    Ok(imports.preview(&path, &options.into()).await?.into())
}

/// Checks the request, then starts an import job. The job result is the dataset ID.
#[tauri::command]
pub async fn import_dataset(
    imports: State<'_, Imports>,
    jobs: State<'_, Jobs>,
    project_id: ProjectId,
    path: PathBuf,
    options: ImportOptionsDto,
) -> Result<JobDto, IpcError> {
    let request = imports.prepare(project_id, &path, &options.into()).await?;
    let label = format!("Import {}", request.file_name());
    let service = imports.inner().clone();
    let job = jobs
        .submit(
            project_id,
            IMPORT_OPERATION,
            &label,
            move |job| async move {
                let dataset = service.run(request, &job).await?;
                Ok(Some(dataset.id.to_string()))
            },
        )
        .await?;
    Ok(job.into())
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use datara_storage::sqlite::open_in_memory;
    use serde_json::{Value, json};
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{
        INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets,
    };
    use tauri::webview::InvokeRequest;
    use tauri::{App, Listener, Manager, WebviewWindow};

    use super::*;
    use crate::commands::datasets::{self, Datasets};
    use crate::commands::jobs::{self, EventNotifier};
    use crate::commands::projects::{self, Projects};

    struct TestApp {
        app: App<MockRuntime>,
        webview: WebviewWindow<MockRuntime>,
        data: tempfile::TempDir,
    }

    fn app() -> TestApp {
        let pool = tauri::async_runtime::block_on(open_in_memory()).unwrap();
        let data = tempfile::tempdir().unwrap();
        let storage = LocalStorageProvider::new(data.path());
        let jobs_pool = pool.clone();
        let app = mock_builder()
            .manage(Imports::new(
                SqliteProjectRepository::new(pool.clone()),
                SqliteDatasetRepository::new(pool.clone()),
                storage.clone(),
                PolarsTabularReader,
            ))
            .manage(Datasets::new(
                SqliteDatasetRepository::new(pool.clone()),
                storage.clone(),
                datara_infrastructure::polars::PolarsDatasetReader,
            ))
            .manage(Projects::new(SqliteProjectRepository::new(pool), storage))
            .invoke_handler(tauri::generate_handler![
                projects::project_create,
                import_list_sheets,
                import_preview,
                import_dataset,
                datasets::dataset_list,
                datasets::dataset_get,
                datasets::dataset_preview,
                datasets::dataset_delete,
                jobs::job_get,
                jobs::job_list,
                jobs::job_cancel
            ])
            .build(mock_context(noop_assets()))
            .unwrap();
        app.manage(Jobs::new(
            datara_storage::sqlite::SqliteJobRepository::new(jobs_pool),
            EventNotifier::new(app.handle().clone()),
            2,
        ));
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        TestApp { app, webview, data }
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

    /// Waits until the job is finished and returns it.
    fn finished(app: &TestApp, job: &Value) -> Value {
        for _ in 0..1000 {
            let job = invoke(app, "job_get", json!({ "jobId": job["id"] })).unwrap();
            if ["completed", "failed", "cancelled"].contains(&job["status"].as_str().unwrap()) {
                return job;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("the job did not finish");
    }

    /// Starts an import job, waits for it and returns the imported dataset.
    fn import(app: &TestApp, project_id: &str, path: &std::path::Path, options: Value) -> Value {
        let job = invoke(
            app,
            "import_dataset",
            json!({ "projectId": project_id, "path": path, "options": options }),
        )
        .unwrap();
        let job = finished(app, &job);
        assert_eq!(job["status"], "completed", "{job}");
        let list = invoke(app, "dataset_list", json!({ "projectId": project_id })).unwrap();
        let dataset = list[0].clone();
        assert_eq!(job["result_ref"], dataset["id"]);
        dataset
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
            "import_preview",
            json!({ "path": csv, "options": options() }),
        )
        .unwrap();
        assert_eq!(preview["columns"][1]["data_type"], "Float64");
        assert_eq!(preview["rows"][1], json!(["Té", null]));

        let created = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&created);
        app.app.listen_any("dataset:created", move |event| {
            sink.lock().unwrap().push(event.payload().to_owned());
        });
        let job = invoke(
            &app,
            "import_dataset",
            json!({ "projectId": project_id, "path": csv, "options": options() }),
        )
        .unwrap();
        assert_eq!(job["status"], "pending");
        assert_eq!(job["operation"], "dataset.import");
        assert_eq!(job["label"], "Import Ventas.csv");
        assert_eq!(finished(&app, &job)["status"], "completed");
        let dataset = import(&app, project_id, &csv, options());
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
        assert_eq!(
            list.as_array().unwrap().len(),
            2,
            "the first job also imported the file"
        );
        let history = invoke(&app, "job_list", json!({ "projectId": project_id })).unwrap();
        assert_eq!(history.as_array().unwrap().len(), 2);
        assert_eq!(history[0]["status"], "completed");
        assert_eq!(history[0]["progress"], 1.0);
        let created = created.lock().unwrap();
        assert_eq!(created.len(), 2);
        assert!(
            created
                .iter()
                .any(|payload| payload.contains(dataset["id"].as_str().unwrap()))
        );
        drop(created);

        let id = dataset["id"].clone();
        let detail = invoke(&app, "dataset_get", json!({ "datasetId": id })).unwrap();
        assert_eq!(detail["name"], "Ventas");
        assert_eq!(detail["version_number"], 1);
        assert_eq!(detail["source"]["source_type"], "local.csv");
        assert_eq!(detail["source"]["original_name"], "Ventas.csv");
        assert_eq!(
            detail["columns"],
            json!([{ "name": "producto", "data_type": "String" }, { "name": "precio", "data_type": "Float64" }])
        );

        let page = invoke(
            &app,
            "dataset_preview",
            json!({ "datasetId": id, "page": { "offset": 0, "limit": 1, "sortColumn": "precio", "sortDescending": false, "search": "é" } }),
        )
        .unwrap();
        assert_eq!(page["total_rows"], 2);
        assert_eq!(page["rows"], json!([["Café", "1.5"]]), "nulls sort last");
        let err = invoke(
            &app,
            "dataset_preview",
            json!({ "datasetId": id, "page": { "offset": 0, "limit": 0 } }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "VALIDATION_FAILED");

        invoke(&app, "dataset_delete", json!({ "datasetId": id })).unwrap();
        assert!(!parquet.exists());
        assert!(csv.is_file(), "the original file stays");
        let err = invoke(&app, "dataset_get", json!({ "datasetId": id })).unwrap_err();
        assert_eq!(err["code"], "DATASET_NOT_FOUND");
    }

    #[test]
    fn lists_sheets_and_imports_the_selected_sheet() {
        let app = app();
        let xlsx = app.data.path().join("libro.xlsx");
        let mut workbook = rust_xlsxwriter::Workbook::new();
        workbook.add_worksheet().set_name("Empty").unwrap();
        let sheet = workbook.add_worksheet().set_name("Data").unwrap();
        sheet.write(0, 0, "name").unwrap();
        sheet.write(0, 1, "age").unwrap();
        sheet.write(1, 0, "Ana").unwrap();
        sheet.write(1, 1, 30).unwrap();
        workbook.save(&xlsx).unwrap();
        let project = invoke(
            &app,
            "project_create",
            json!({ "input": { "name": "Sales", "description": null } }),
        )
        .unwrap();
        let project_id = project["id"].as_str().unwrap();

        let sheets = invoke(&app, "import_list_sheets", json!({ "path": xlsx })).unwrap();
        assert_eq!(sheets, json!(["Empty", "Data"]));

        let options = json!({ "delimiter": null, "hasHeader": true, "decimalComma": false, "nullValues": [], "sheetName": "Data" });
        let preview = invoke(
            &app,
            "import_preview",
            json!({ "path": xlsx, "options": options }),
        )
        .unwrap();
        assert_eq!(preview["columns"][1]["data_type"], "Int64");

        let dataset = import(&app, project_id, &xlsx, options);
        assert_eq!(dataset["name"], "libro");
        assert_eq!(dataset["row_count"], 1);

        let csv = app.data.path().join("a.csv");
        fs::write(&csv, "a\n1\n").unwrap();
        let err = invoke(&app, "import_list_sheets", json!({ "path": csv })).unwrap_err();
        assert_eq!(err["code"], "INVALID_FILE_FORMAT");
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

        let json_file = app.data.path().join("a.json");
        let err = invoke(
            &app,
            "import_preview",
            json!({ "path": json_file, "options": options() }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "INVALID_FILE_FORMAT");

        let bad = app.data.path().join("bad.csv");
        fs::write(&bad, "a;b\n1;2;3;4\n").unwrap();
        let job = invoke(
            &app,
            "import_dataset",
            json!({ "projectId": project_id, "path": bad, "options": options() }),
        )
        .unwrap();
        let job = finished(&app, &job);
        assert_eq!(job["status"], "failed");
        assert_eq!(job["error_code"], "IMPORT_FAILED");
        let err = invoke(&app, "job_cancel", json!({ "jobId": job["id"] })).unwrap_err();
        assert_eq!(err["code"], "VALIDATION_FAILED");
        let err = invoke(&app, "job_get", json!({ "jobId": ProjectId::new() })).unwrap_err();
        assert_eq!(err["code"], "JOB_NOT_FOUND");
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
            "import_dataset",
            json!({ "projectId": ProjectId::new(), "path": bad, "options": options() }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "PROJECT_NOT_FOUND");
    }
}
