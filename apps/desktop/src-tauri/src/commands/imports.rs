//! Import commands: `import_list_sheets`, `import_preview`, `import_dataset`.
//! `import_dataset` runs the import in a job.

use std::path::PathBuf;

use datara_application::imports::{IMPORT_OPERATION, ImportInput, ImportService};
use datara_domain::import::{Area, ColumnInfo, Layout, TablePreview, ZipEntry};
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
    #[serde(default)]
    pub area: Option<Area>,
    /// The web address of a file that `import_web` read.
    #[serde(default)]
    pub address: Option<String>,
}

impl From<ImportOptionsDto> for ImportInput {
    fn from(dto: ImportOptionsDto) -> Self {
        Self {
            delimiter: dto.delimiter,
            has_header: dto.has_header,
            decimal_comma: dto.decimal_comma,
            null_values: dto.null_values,
            sheet_name: dto.sheet_name,
            area: dto.area,
            address: dto.address,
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

/// The first rows of a sheet or of a text file as they are, and the tables that Datara found.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LayoutDto {
    pub rows: Vec<Vec<Option<String>>>,
    pub row_count: u32,
    pub tables: Vec<Area>,
    /// `true` if the file is one table with names and no other cells.
    pub clean: bool,
}

impl From<Layout> for LayoutDto {
    fn from(layout: Layout) -> Self {
        Self {
            rows: layout.rows,
            row_count: layout.row_count,
            tables: layout.tables,
            clean: layout.clean,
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

/// Reads the file at a web address into the project, and returns its path for the import dialog.
#[tauri::command]
pub async fn import_web(
    imports: State<'_, Imports>,
    project_id: ProjectId,
    address: String,
) -> Result<PathBuf, IpcError> {
    Ok(imports.download(project_id, &address).await?)
}

/// Returns the files of a ZIP file that Datara can import.
#[tauri::command]
pub async fn import_zip_files(
    imports: State<'_, Imports>,
    path: PathBuf,
) -> Result<Vec<ZipEntry>, IpcError> {
    Ok(imports.zip_files(&path).await?)
}

/// Extracts files of a ZIP file into the project, and returns their paths for the import dialog.
#[tauri::command]
pub async fn import_unzip(
    imports: State<'_, Imports>,
    project_id: ProjectId,
    path: PathBuf,
    names: Vec<String>,
) -> Result<Vec<PathBuf>, IpcError> {
    Ok(imports.unzip(project_id, &path, names).await?)
}

/// Writes the sample table to the project, and returns its path for the import dialog (stage 29).
#[tauri::command]
pub async fn import_sample(
    imports: State<'_, Imports>,
    project_id: ProjectId,
) -> Result<PathBuf, IpcError> {
    Ok(imports.sample(project_id).await?)
}

/// Finds the tables in a workbook or in a text file that the user selected (spec 11.21).
#[tauri::command]
pub async fn import_layout(
    imports: State<'_, Imports>,
    path: PathBuf,
    options: ImportOptionsDto,
) -> Result<LayoutDto, IpcError> {
    Ok(imports.layout(&path, &options.into()).await?.into())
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
    use std::path::Path;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use datara_application::refresh::RefreshService;
    use datara_domain::error::ErrorCode;
    use datara_storage::sqlite::{SqliteFlowRepository, open_in_memory};
    use serde_json::{Value, json};
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{
        INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets,
    };
    use tauri::webview::InvokeRequest;
    use tauri::{App, Listener, Manager, WebviewWindow};

    use super::*;
    use crate::commands::connections::fakes::FileServer;
    use crate::commands::connections::{self, Connections};
    use crate::commands::datasets::{self, Datasets};
    use crate::commands::flow::{self, Flows};
    use crate::commands::jobs::{self, EventNotifier};
    use crate::commands::models::{self, Models};
    use crate::commands::projects::{self, Projects};
    use crate::commands::statistics::{self, Statistics};

    struct TestApp {
        app: App<MockRuntime>,
        webview: WebviewWindow<MockRuntime>,
        data: tempfile::TempDir,
    }

    fn app() -> TestApp {
        let pool = tauri::async_runtime::block_on(open_in_memory()).unwrap();
        app_in(tempfile::tempdir().unwrap(), pool)
    }

    fn datasets_service(
        pool: &datara_storage::sqlite::SqlitePool,
        storage: &LocalStorageProvider,
    ) -> Datasets {
        Datasets::new(
            SqliteDatasetRepository::new(pool.clone()),
            storage.clone(),
            datara_infrastructure::polars::PolarsDatasetReader::default(),
        )
    }

    /// The real worker of the repository. The tests share one environment folder in
    /// `target`, so only the first test downloads the packages.
    fn worker() -> datara_infrastructure::python::PythonWorker {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
        datara_infrastructure::python::PythonWorker::new(
            root.join("runtimes/python/worker"),
            root.join("target/python-env"),
        )
    }

    /// Builds the app on a data folder and a database, like the setup of the real app.
    fn app_in(data: tempfile::TempDir, pool: datara_storage::sqlite::SqlitePool) -> TestApp {
        let storage = LocalStorageProvider::new(data.path());
        let jobs_pool = pool.clone();
        let plugins = datara_infrastructure::plugins::WasmPlugins::new(data.path().join("plugins"));
        let server = FileServer::default();
        let connections = Connections::new(
            datara_storage::sqlite::SqliteConnectionRepository::new(pool.clone()),
            Default::default(),
            server.clone(),
        );
        let app = mock_builder()
            .manage(connections.clone())
            .manage(plugins.clone())
            .manage(Imports::new(
                SqliteProjectRepository::new(pool.clone()),
                SqliteDatasetRepository::new(pool.clone()),
                storage.clone(),
                PolarsTabularReader::new(plugins.clone()),
            ))
            .manage(server)
            .manage(
                Flows::new(
                    RefreshService::new(
                        Imports::new(
                            SqliteProjectRepository::new(pool.clone()),
                            SqliteDatasetRepository::new(pool.clone()),
                            storage.clone(),
                            PolarsTabularReader::new(plugins),
                        ),
                        datasets_service(&pool, &storage),
                        connections,
                    ),
                    datasets_service(&pool, &storage),
                    SqliteFlowRepository::new(pool.clone()),
                )
                .with_waits([Duration::ZERO; 2]),
            )
            .manage(Datasets::new(
                SqliteDatasetRepository::new(pool.clone()),
                storage.clone(),
                datara_infrastructure::polars::PolarsDatasetReader::default(),
            ))
            .manage(Statistics::new(
                datasets_service(&pool, &storage),
                worker(),
                datara_storage::sqlite::SqliteAnalysisRepository::new(pool.clone()),
            ))
            .manage(crate::commands::ai::service(
                SqliteProjectRepository::new(pool.clone()),
                datasets_service(&pool, &storage),
            ))
            .manage(crate::commands::kaggle::service(datasets_service(
                &pool, &storage,
            )))
            .manage(Models::new(
                datasets_service(&pool, &storage),
                worker(),
                datara_storage::sqlite::SqliteModelRepository::new(pool.clone()),
            ))
            .manage(crate::commands::notebook::Notebooks::new(
                datasets_service(&pool, &storage),
                datara_infrastructure::python::PythonNotebooks::new(
                    worker(),
                    data.path().join("packages"),
                ),
            ))
            .manage(datara_storage::archive::ProjectArchive::new(
                pool.clone(),
                storage.clone(),
            ))
            .manage(Projects::new(SqliteProjectRepository::new(pool), storage))
            .invoke_handler(tauri::generate_handler![
                crate::commands::assistant::assistant_get,
                crate::commands::assistant::assistant_set,
                projects::project_create,
                projects::project_list,
                projects::project_update,
                projects::project_delete,
                crate::commands::kaggle::kaggle_has_key,
                crate::commands::kaggle::kaggle_set_key,
                crate::commands::kaggle::kaggle_delete_key,
                crate::commands::kaggle::kaggle_download,
                crate::commands::kaggle::kaggle_check,
                crate::commands::kaggle::kaggle_submit,
                crate::commands::kaggle::kaggle_submissions,
                projects::project_save_file,
                projects::project_open_file,
                projects::project_save_all,
                crate::commands::notebook::notebook_state,
                crate::commands::notebook::notebook_run,
                import_list_sheets,
                import_web,
                import_zip_files,
                import_unzip,
                import_sample,
                import_layout,
                import_preview,
                import_dataset,
                connections::connection_list,
                connections::connection_save,
                connections::connection_delete,
                connections::connection_tables,
                connections::connection_preview,
                connections::connection_import,
                datasets::dataset_list,
                datasets::dataset_get,
                datasets::dataset_preview,
                datasets::dataset_delete,
                datasets::dataset_versions,
                datasets::dataset_apply_recipe,
                datasets::dataset_derive,
                datasets::dataset_rename,
                datasets::dataset_export,
                datasets::dataset_rules,
                datasets::dataset_save_rules,
                datasets::dataset_catalog,
                datasets::dataset_save_catalog,
                datasets::dataset_check_rules,
                datasets::dataset_profile,
                datasets::dataset_profile_run,
                jobs::job_get,
                jobs::job_list,
                jobs::job_cancel,
                statistics::statistics_status,
                statistics::statistics_run,
                statistics::analysis_list,
                statistics::analysis_delete,
                models::model_train,
                models::model_list,
                models::model_delete,
                models::model_predict,
                models::model_predict_one,
                models::model_check,
                flow::dataset_refresh,
                flow::flow_get,
                flow::flow_refresh,
                flow::flow_save_schedule,
                crate::commands::plugins::plugin_list,
                crate::commands::plugins::plugin_install,
                crate::commands::plugins::plugin_remove,
                crate::commands::ai::ai_status,
                crate::commands::ai::ai_models,
                crate::commands::ai::ai_set_key,
                crate::commands::ai::ai_delete_key,
                crate::commands::ai::ai_ask,
                crate::commands::ai::ai_plan,
                crate::commands::ai::ai_research,
                crate::commands::ai::ai_conclude
            ])
            .build(mock_context(noop_assets()))
            .unwrap();
        app.manage(Jobs::new(
            datara_storage::sqlite::SqliteJobRepository::new(jobs_pool),
            EventNotifier::new(app.handle().clone()),
            2,
        ));
        app.manage(crate::assistant::Assistant::new(data.path()));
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
        // Without a delimiter, the backend finds it in the text.
        let preview = invoke(
            &app,
            "import_preview",
            json!({ "path": csv, "options": { "delimiter": null, "hasHeader": true, "decimalComma": true, "nullValues": ["NA"] } }),
        )
        .unwrap();
        assert_eq!(preview["columns"][1]["data_type"], "Float64");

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
        // The first import of the file already has the name `Ventas`.
        assert_eq!(dataset["name"], "Ventas (2)");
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
        assert_eq!(detail["name"], "Ventas (2)");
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

    /// A web service that gives the next answer to each request, and then the last one.
    fn service(answers: Vec<&'static str>) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for (index, stream) in listener.incoming().enumerate() {
                let mut stream = stream.unwrap();
                let _ = stream.read(&mut [0; 4096]);
                let body = answers[index.min(answers.len() - 1)];
                let head = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close";
                let length = body.len();
                let _ = write!(stream, "{head}\r\nContent-Length: {length}\r\n\r\n{body}");
            }
        });
        format!("http://{address}/api/sales?year=2024")
    }

    #[test]
    fn a_web_address_refreshes_and_its_project_goes_to_another_computer() {
        let app = app();
        let input = json!({ "input": { "name": "Web", "description": null } });
        let project = invoke(&app, "project_create", input).unwrap();
        let address = service(vec![
            r#"{"page": 1, "items": [{"code": "05001", "shop": {"city": " Cali "}, "total": 5}]}"#,
            r#"{"page": 1, "items": [{"code": "05001", "shop": {"city": " Cali "}, "total": 5}, {"code": "11001", "shop": {"city": "Bogotá "}, "total": 7}]}"#,
        ]);
        let args = json!({ "projectId": project["id"], "address": address });
        let path = invoke(&app, "import_web", args).unwrap();
        assert!(path.as_str().unwrap().ends_with("sales.json"), "{path}");
        let lists = invoke(&app, "import_list_sheets", json!({ "path": path })).unwrap();
        assert_eq!(lists, json!(["items"]));
        let options = json!({
            "delimiter": null, "hasHeader": true, "decimalComma": false, "nullValues": [], "address": address
        });
        let path = std::path::PathBuf::from(path.as_str().unwrap());
        let dataset = import(&app, project["id"].as_str().unwrap(), &path, options);
        assert_eq!(dataset["name"], "sales");
        let steps = json!([{ "op": "trim", "column": "shop.city" }]);
        let args = json!({ "datasetId": dataset["id"], "steps": steps });
        let job = invoke(&app, "dataset_apply_recipe", args).unwrap();
        assert_eq!(finished(&app, &job)["status"], "completed");

        // The refresh reads the address, not the file of the import.
        fs::remove_file(&path).unwrap();
        let args = json!({ "datasetId": dataset["id"] });
        let job = finished(
            &app,
            &invoke(&app, "dataset_refresh", args.clone()).unwrap(),
        );
        assert_eq!(job["status"], "completed", "{job}");
        let expected = json!([["05001", "Cali", "5"], ["11001", "Bogotá", "7"]]);
        assert_eq!(rows(&app, &dataset), expected);
        let detail = invoke(&app, "dataset_get", args).unwrap();
        assert_eq!(detail["source"]["source_type"], "web");

        // Another computer has another data folder and another database.
        let file = app.data.path().join("web.dtr");
        let args = json!({ "projectId": project["id"], "path": file });
        invoke(&app, "project_save_file", args).unwrap();
        let other = self::app();
        let copy = invoke(&other, "project_open_file", json!({ "path": file })).unwrap();
        assert_eq!(copy["name"], "Web");
        let list = invoke(&other, "dataset_list", json!({ "projectId": copy["id"] })).unwrap();
        assert_eq!(rows(&other, &list[0]), expected);
        let args = json!({ "datasetId": list[0]["id"] });
        let versions = invoke(&other, "dataset_versions", args.clone()).unwrap();
        assert_eq!(versions.as_array().unwrap().len(), 4);
        let job = finished(&other, &invoke(&other, "dataset_refresh", args).unwrap());
        assert_eq!(job["status"], "completed", "{job}");
        assert_eq!(rows(&other, &list[0]), expected);

        let folder = other.data.path().join("copies");
        fs::create_dir(&folder).unwrap();
        let saved = invoke(&other, "project_save_all", json!({ "folder": folder })).unwrap();
        assert_eq!(saved, 1);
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

        // The import reads the table that the layout gives.
        let messy = app.data.path().join("messy.csv");
        let text = "My report\n\ncity;sales\nCali;1\nTunja;2\nTotal;3\n";
        fs::write(&messy, text).unwrap();
        let mut options = json!({ "delimiter": null, "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let layout = invoke(
            &app,
            "import_layout",
            json!({ "path": messy, "options": options }),
        )
        .unwrap();
        assert_eq!(layout["row_count"], 6);
        assert_eq!(layout["rows"][0], json!(["My report", null]));
        options["area"] = layout["tables"][0].clone();
        assert_eq!(options["area"]["first_row"], 3);
        let dataset = import(&app, project_id, &messy, options.clone());
        assert_eq!(dataset["row_count"], 2);
        assert_eq!(rows(&app, &dataset), json!([["Cali", "1"], ["Tunja", "2"]]));
        options["area"]["first_row"] = json!(0);
        let err = invoke(
            &app,
            "import_preview",
            json!({ "path": messy, "options": options }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "VALIDATION_FAILED");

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

        let unknown = app.data.path().join("a.doc");
        let err = invoke(
            &app,
            "import_preview",
            json!({ "path": unknown, "options": options() }),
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

    #[test]
    fn the_files_of_a_zip_become_tables_with_different_names() {
        use std::io::Write;

        let app = app();
        let project_id = create_project(&app);
        let path = app.data.path().join("data.zip");
        let mut zip = zip::ZipWriter::new(fs::File::create(&path).unwrap());
        for (name, text) in [
            ("train/VS.csv", "a,b\n1,2\n"),
            ("test/VS.csv", "a,b\n3,4\n5,6\n"),
            ("horse.data", "1 2.5 ?\n2 3.5 4\n"),
            ("readme.pdf", "x"),
        ] {
            zip.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap();

        let files = invoke(&app, "import_zip_files", json!({ "path": path })).unwrap();
        let names: Vec<_> = files
            .as_array()
            .unwrap()
            .iter()
            .map(|f| f["name"].clone())
            .collect();
        assert_eq!(names, ["train/VS.csv", "test/VS.csv", "horse.data"]);
        let args = json!({ "projectId": project_id, "path": path, "names": names });
        let paths = invoke(&app, "import_unzip", args).unwrap();
        let tables: Vec<Value> = paths
            .as_array()
            .unwrap()
            .iter()
            .map(|path| {
                let path = std::path::Path::new(path.as_str().unwrap());
                let found = json!({ "delimiter": null, "hasHeader": true, "decimalComma": false, "nullValues": ["?"] });
                let table = import(&app, &project_id, path, found);
                json!([table["name"], table["row_count"], table["column_count"]])
            })
            .collect();
        // The first row of the last file has the names, because the options say it.
        assert_eq!(
            tables,
            [
                json!(["train_VS", 1, 2]),
                json!(["test_VS", 2, 2]),
                json!(["horse", 1, 3])
            ]
        );

        let bad = app.data.path().join("bad.zip");
        fs::write(&bad, "text").unwrap();
        let err = invoke(&app, "import_zip_files", json!({ "path": bad })).unwrap_err();
        assert_eq!(err["code"], "IMPORT_FAILED");
    }

    #[test]
    fn the_sample_table_has_the_usual_problems() {
        let app = app();
        let project_id = create_project(&app);
        let path = invoke(&app, "import_sample", json!({ "projectId": project_id })).unwrap();
        let path = std::path::Path::new(path.as_str().unwrap());
        let options = json!({ "delimiter": null, "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let table = import(&app, &project_id, path, options);
        assert_eq!(
            json!([table["name"], table["row_count"], table["column_count"]]),
            json!(["shop_orders", 305, 10])
        );
        // Days above 12 show the order of the day and the month, so the import makes the dates.
        let detail = invoke(&app, "dataset_get", json!({ "datasetId": table["id"] })).unwrap();
        assert_eq!(
            detail["columns"][1],
            json!({ "name": "order_date", "data_type": "Date" })
        );
        let args = json!({ "datasetId": table["id"], "versionId": null });
        finished(
            &app,
            &invoke(&app, "dataset_profile_run", args.clone()).unwrap(),
        );
        let profile = invoke(&app, "dataset_profile", args).unwrap();
        let mut kinds: Vec<&str> = profile["issues"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| i["kind"].as_str().unwrap())
            .collect();
        kinds.sort_unstable();
        kinds.dedup();
        for kind in ["duplicate_rows", "nulls", "variants", "whitespace"] {
            assert!(kinds.contains(&kind), "{kinds:?}");
        }
    }

    /// A file of `tests/fixtures` (spec 12.3).
    fn fixture(name: &str) -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../tests/fixtures")
            .join(name)
    }

    fn create_project(app: &TestApp) -> String {
        let project = invoke(
            app,
            "project_create",
            json!({ "input": { "name": "Sales", "description": null } }),
        )
        .unwrap();
        project["id"].as_str().unwrap().to_owned()
    }

    fn types(app: &TestApp, dataset: &Value) -> Vec<String> {
        let detail = invoke(app, "dataset_get", json!({ "datasetId": dataset["id"] })).unwrap();
        detail["columns"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["data_type"].as_str().unwrap().to_owned())
            .collect()
    }

    fn rows(app: &TestApp, dataset: &Value) -> Value {
        let page = invoke(
            app,
            "dataset_preview",
            json!({ "datasetId": dataset["id"], "page": { "offset": 0, "limit": 100 } }),
        )
        .unwrap();
        page["rows"].clone()
    }

    fn workbook_options(sheet: &str) -> Value {
        json!({ "delimiter": null, "hasHeader": true, "decimalComma": false, "nullValues": [], "sheetName": sheet })
    }

    /// The main end-to-end scenario of spec 12.3: create a project, preview a workbook,
    /// select a sheet, import it, read a page, close and restart the app, open the dataset again.
    #[test]
    fn end_to_end_workbook_import_survives_a_restart() {
        let data = tempfile::tempdir().unwrap();
        let db = data.path().join("app").join("metadata.db");
        let pool = tauri::async_runtime::block_on(datara_storage::sqlite::open(&db)).unwrap();
        let first = app_in(data, pool);
        let workbook = fixture("sales_multi_sheet.xlsx");
        let original = fs::read(&workbook).unwrap();
        let project_id = create_project(&first);

        let sheets = invoke(&first, "import_list_sheets", json!({ "path": workbook })).unwrap();
        assert_eq!(sheets, json!(["Summary", "Sales", "Returns"]));
        let preview = invoke(
            &first,
            "import_preview",
            json!({ "path": workbook, "options": workbook_options("Sales") }),
        )
        .unwrap();
        assert_eq!(preview["rows"][1], json!(["Tea", null, "2.25", "false"]));

        let dataset = import(&first, &project_id, &workbook, workbook_options("Sales"));
        assert_eq!(dataset["row_count"], 3);
        assert_eq!(
            types(&first, &dataset),
            ["String", "Int64", "Float64", "Boolean"]
        );
        let parquet = first
            .data
            .path()
            .join("projects")
            .join(&project_id)
            .join("datasets")
            .join(dataset["id"].as_str().unwrap())
            .join("v1.parquet");
        assert!(parquet.is_file());
        assert_eq!(
            fs::read(&workbook).unwrap(),
            original,
            "the original file stays"
        );

        // Close the app, then start it again on the same data folder and database file.
        let TestApp { app, webview, data } = first;
        drop(webview);
        drop(app);
        let pool = tauri::async_runtime::block_on(datara_storage::sqlite::open(&db)).unwrap();
        let second = app_in(data, pool);

        let projects = invoke(&second, "project_list", json!({})).unwrap();
        assert_eq!(projects[0]["id"], project_id.as_str());
        let datasets = invoke(&second, "dataset_list", json!({ "projectId": project_id })).unwrap();
        assert_eq!(datasets, json!([dataset]));
        let page = invoke(
            &second,
            "dataset_preview",
            json!({ "datasetId": dataset["id"], "page": { "offset": 0, "limit": 2, "sortColumn": "quantity", "sortDescending": true } }),
        )
        .unwrap();
        assert_eq!(page["total_rows"], 3);
        assert_eq!(
            page["rows"],
            json!([
                ["Cocoa", "5", "3.0", "true"],
                ["Coffee", "3", "4.5", "true"]
            ])
        );
        let jobs = invoke(&second, "job_list", json!({ "projectId": project_id })).unwrap();
        assert_eq!(jobs[0]["status"], "completed");
        assert_eq!(jobs[0]["result_ref"], dataset["id"]);
    }

    #[test]
    fn csv_fixtures_import_with_their_options() {
        let app = app();
        let project_id = create_project(&app);
        let csv = |delimiter: &str, decimal_comma: bool, nulls: &[&str]| json!({ "delimiter": delimiter, "hasHeader": true, "decimalComma": decimal_comma, "nullValues": nulls });

        let small = import(
            &app,
            &project_id,
            &fixture("sales_small.csv"),
            csv(",", false, &[]),
        );
        assert_eq!(small["row_count"], 5);
        // Dates in one clear format become a date column (spec 11.20).
        assert_eq!(types(&app, &small), ["String", "Int64", "Float64", "Date"]);

        let utf8 = import(
            &app,
            &project_id,
            &fixture("sales_utf8.csv"),
            csv(",", false, &[]),
        );
        let utf8_rows = rows(&app, &utf8);
        assert_eq!(
            utf8_rows[0],
            json!(["Café con leche", "São Paulo", "ñandú 🦤"])
        );
        assert_eq!(utf8_rows[1][2], "comas, y \"comillas\"");
        assert_eq!(utf8_rows[2], json!(["抹茶", "東京", "日本語"]));

        let semicolon = import(
            &app,
            &project_id,
            &fixture("sales_semicolon.csv"),
            csv(";", true, &[]),
        );
        assert_eq!(types(&app, &semicolon), ["String", "Int64", "Float64"]);
        assert_eq!(rows(&app, &semicolon)[0], json!(["Café", "3", "4.5"]));

        let missing = import(
            &app,
            &project_id,
            &fixture("sales_missing_values.csv"),
            csv(",", false, &["NA"]),
        );
        assert_eq!(types(&app, &missing), ["String", "Int64", "Float64"]);
        assert_eq!(
            rows(&app, &missing),
            json!([
                ["Coffee", "3", "4.5"],
                ["Tea", null, "2.25"],
                ["Cocoa", null, null],
                ["Juice", "2", null]
            ])
        );

        let job = invoke(
            &app,
            "import_dataset",
            json!({ "projectId": project_id, "path": fixture("sales_invalid.csv"), "options": csv(",", false, &[]) }),
        )
        .unwrap();
        let job = finished(&app, &job);
        assert_eq!(job["status"], "failed");
        assert_eq!(job["error_code"], "IMPORT_FAILED");
        let datasets = invoke(&app, "dataset_list", json!({ "projectId": project_id })).unwrap();
        assert_eq!(datasets.as_array().unwrap().len(), 4);
    }

    #[test]
    fn preview_applies_a_recipe_and_keeps_the_stored_file() {
        let app = app();
        let project_id = create_project(&app);
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let dataset = import(&app, &project_id, &fixture("sales_small.csv"), csv);
        let steps = json!([
            { "op": "filter", "column": "quantity", "condition": "greater_or_equal", "value": "3" },
            { "op": "cast", "column": "sold_on", "to": "Date" },
            { "op": "rename", "from": "product", "to": "item" },
            { "op": "select", "columns": ["item", "sold_on"] }
        ]);
        let page = invoke(
            &app,
            "dataset_preview",
            json!({ "datasetId": dataset["id"], "page": { "offset": 0, "limit": 10, "sortColumn": "item", "steps": steps } }),
        )
        .unwrap();
        assert_eq!(page["total_rows"], 3);
        assert_eq!(page["columns"][1]["data_type"], "Date");
        assert_eq!(
            page["rows"],
            json!([
                ["Cocoa", "2026-02-03"],
                ["Coffee", "2026-02-01"],
                ["Water", "2026-02-05"]
            ])
        );
        assert_eq!(
            rows(&app, &dataset).as_array().unwrap().len(),
            5,
            "the stored file stays"
        );

        let err = invoke(
            &app,
            "dataset_preview",
            json!({ "datasetId": dataset["id"], "page": { "offset": 0, "limit": 10, "steps": [{ "op": "sort", "column": "missing", "descending": false }] } }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "VALIDATION_FAILED");
        assert_eq!(
            err["message"],
            "Step 1: the column `missing` does not exist."
        );

        let summary = json!([{ "op": "aggregate", "aggregations": [
            { "function": "count" },
            { "function": "sum", "column": "quantity" },
            { "function": "max", "column": "price" }
        ] }]);
        let page = invoke(
            &app,
            "dataset_preview",
            json!({ "datasetId": dataset["id"], "page": { "offset": 0, "limit": 10, "steps": summary } }),
        )
        .unwrap();
        let names: Vec<&str> = page["columns"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, ["count", "quantity_sum", "price_max"]);
        assert_eq!(page["rows"], json!([["5", "21", "4.5"]]));
    }

    #[test]
    fn a_recipe_makes_a_new_current_version_with_its_lineage() {
        let app = app();
        let project_id = create_project(&app);
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let dataset = import(&app, &project_id, &fixture("sales_small.csv"), csv);
        let dataset_dir = app
            .data
            .path()
            .join("projects")
            .join(&project_id)
            .join("datasets")
            .join(dataset["id"].as_str().unwrap());
        let steps = json!([
            { "op": "filter", "column": "quantity", "condition": "greater_or_equal", "value": "3" },
            { "op": "select", "columns": ["product"] }
        ]);
        let apply = |steps: &Value| {
            invoke(
                &app,
                "dataset_apply_recipe",
                json!({ "datasetId": dataset["id"], "steps": steps }),
            )
        };

        let job = finished(&app, &apply(&steps).unwrap());
        assert_eq!(job["status"], "completed", "{job}");
        assert_eq!(job["operation"], "dataset.transform");
        let versions = invoke(
            &app,
            "dataset_versions",
            json!({ "datasetId": dataset["id"] }),
        )
        .unwrap();
        let (second, first) = (&versions[0], &versions[1]);
        assert_eq!(job["result_ref"], second["id"]);
        assert_eq!(second["version_number"], 2);
        assert_eq!(second["row_count"], 3);
        assert_eq!(second["parent_version_id"], first["id"]);
        assert_eq!(second["steps"], steps);
        assert_eq!(
            (first["version_number"].clone(), first["steps"].clone()),
            (json!(1), json!([]))
        );
        assert!(
            dataset_dir
                .join(format!("{}.parquet", second["id"].as_str().unwrap()))
                .is_file()
        );
        assert!(dataset_dir.join("v1.parquet").is_file());

        let detail = invoke(&app, "dataset_get", json!({ "datasetId": dataset["id"] })).unwrap();
        assert_eq!(
            (detail["row_count"].clone(), detail["column_count"].clone()),
            (json!(3), json!(1))
        );
        assert_eq!(detail["version_number"], 2);
        assert_eq!(
            rows(&app, &dataset),
            json!([["Coffee"], ["Cocoa"], ["Water"]])
        );
        let old = invoke(
            &app,
            "dataset_preview",
            json!({ "datasetId": dataset["id"], "page": { "offset": 0, "limit": 10, "versionId": first["id"] } }),
        )
        .unwrap();
        assert_eq!(old["total_rows"], 5);

        // A step that does not match the schema fails the job and leaves no new file or version.
        let bad = json!([{ "op": "sort", "column": "price", "descending": false }]);
        let job = finished(&app, &apply(&bad).unwrap());
        assert_eq!(job["status"], "failed");
        assert_eq!(job["error_code"], "VALIDATION_FAILED");
        assert_eq!(fs::read_dir(&dataset_dir).unwrap().count(), 2);
        let versions = invoke(
            &app,
            "dataset_versions",
            json!({ "datasetId": dataset["id"] }),
        )
        .unwrap();
        assert_eq!(versions.as_array().unwrap().len(), 2);

        let err = apply(&json!([])).unwrap_err();
        assert_eq!(err["code"], "VALIDATION_FAILED");
        let err = invoke(
            &app,
            "dataset_preview",
            json!({ "datasetId": dataset["id"], "page": { "offset": 0, "limit": 10, "versionId": dataset["id"] } }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "DATASET_NOT_FOUND");

        invoke(
            &app,
            "dataset_delete",
            json!({ "datasetId": dataset["id"] }),
        )
        .unwrap();
        assert!(!dataset_dir.exists());
    }

    #[test]
    fn export_writes_a_version_in_each_format() {
        let app = app();
        let project_id = create_project(&app);
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let dataset = import(&app, &project_id, &fixture("sales_small.csv"), csv);
        let filter = json!([{ "op": "filter", "column": "quantity", "condition": "greater_or_equal", "value": "3" }]);
        let job = invoke(
            &app,
            "dataset_apply_recipe",
            json!({ "datasetId": dataset["id"], "steps": filter }),
        )
        .unwrap();
        assert_eq!(finished(&app, &job)["status"], "completed");
        let versions = invoke(
            &app,
            "dataset_versions",
            json!({ "datasetId": dataset["id"] }),
        )
        .unwrap();
        let export = |version: &Value, format: &str, path: &Path| {
            invoke(
                &app,
                "dataset_export",
                json!({ "datasetId": dataset["id"], "versionId": version, "format": format, "path": path }),
            )
        };

        // The current version has 3 rows. Version 1 has 5 rows.
        let current = app.data.path().join("current.csv");
        let job = export(&Value::Null, "csv", &current).unwrap();
        assert_eq!(job["operation"], "dataset.export");
        assert_eq!(job["label"], "Export sales_small version 2 as CSV");
        assert_eq!(finished(&app, &job)["status"], "completed");
        assert_eq!(fs::read_to_string(&current).unwrap().lines().count(), 4);

        let first = app.data.path().join("first.XLSX");
        let job = export(&versions[1]["id"], "xlsx", &first).unwrap();
        assert_eq!(finished(&app, &job)["status"], "completed");
        assert!(fs::metadata(&first).unwrap().len() > 0);

        let parquet = app.data.path().join("first.parquet");
        let job = export(&versions[1]["id"], "parquet", &parquet).unwrap();
        assert_eq!(finished(&app, &job)["status"], "completed");
        assert!(fs::metadata(&parquet).unwrap().len() > 0);

        let err = export(&Value::Null, "csv", &app.data.path().join("wrong.xlsx")).unwrap_err();
        assert_eq!(err["code"], "VALIDATION_FAILED");
        assert_eq!(
            err["message"],
            "Select a full file path that ends with .csv."
        );
        let err = export(&Value::Null, "csv", Path::new("relative.csv")).unwrap_err();
        assert_eq!(err["code"], "VALIDATION_FAILED");
        let err = export(&json!(project_id), "csv", &current).unwrap_err();
        assert_eq!(err["code"], "DATASET_NOT_FOUND");
    }

    #[test]
    fn a_profile_job_saves_the_statistics_of_a_version() {
        let app = app();
        let project_id = create_project(&app);
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let dataset = import(&app, &project_id, &fixture("sales_small.csv"), csv);
        let args = json!({ "datasetId": dataset["id"], "versionId": null });
        assert_eq!(
            invoke(&app, "dataset_profile", args.clone()).unwrap(),
            Value::Null
        );

        let job = invoke(&app, "dataset_profile_run", args.clone()).unwrap();
        assert_eq!(job["operation"], "dataset.profile");
        assert_eq!(job["label"], "Profile sales_small version 1");
        let job = finished(&app, &job);
        assert_eq!(job["status"], "completed");
        let versions = invoke(
            &app,
            "dataset_versions",
            json!({ "datasetId": dataset["id"] }),
        )
        .unwrap();
        assert_eq!(job["result_ref"], versions[0]["id"]);

        let profile = invoke(&app, "dataset_profile", args).unwrap();
        assert_eq!(profile["row_count"], 5);
        let quantity = &profile["columns"][1];
        assert_eq!(quantity["name"], "quantity");
        assert_eq!(quantity["data_type"], "Int64");
        assert_eq!(quantity["distinct_count"], 5);
        assert_eq!(
            (&quantity["min"], &quantity["max"]),
            (&json!("1"), &json!("10"))
        );
        assert_eq!(quantity["numeric"]["median"], 3.0);
        assert_eq!(quantity["histogram"].as_array().unwrap().len(), 20);
        assert_eq!(
            profile["columns"][0]["top_values"]
                .as_array()
                .unwrap()
                .len(),
            5
        );
        // Quantity 10 is above the IQR fence (Q3 + 1.5 IQR = 5 + 1.5 * 3 = 9.5).
        assert_eq!(profile["duplicate_rows"], 0);
        assert_eq!(profile["issues"][0]["kind"], "outliers");
        assert_eq!(profile["issues"][0]["column"], "quantity");
        assert_eq!(profile["issues"][0]["severity"], "low");

        let err = invoke(
            &app,
            "dataset_profile_run",
            json!({ "datasetId": dataset["id"], "versionId": project_id }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "DATASET_NOT_FOUND");
    }

    #[test]
    fn a_statistics_job_saves_an_analysis() {
        let app = app();
        let project_id = create_project(&app);
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let dataset = import(&app, &project_id, &fixture("sales_small.csv"), csv);
        let test = json!({ "test": "normality", "column": "quantity" });
        let run = |test: Value| {
            invoke(
                &app,
                "statistics_run",
                json!({ "datasetId": dataset["id"], "versionId": null, "steps": [], "test": test }),
            )
        };
        let bad = run(json!({ "test": "chi_square", "left": "a", "right": "a" })).unwrap_err();
        assert_eq!(bad["code"], "VALIDATION_FAILED");

        let status = invoke(&app, "statistics_status", json!({})).unwrap();
        if status["available"] != true {
            assert!(status["message"].as_str().unwrap().contains("uv"));
            eprintln!("skipped: uv is not installed");
            return;
        }
        let job = run(test.clone()).unwrap();
        assert_eq!(job["operation"], "statistics.test");
        assert_eq!(
            job["label"],
            "Normality of quantity on sales_small version 1"
        );
        // The first run prepares the Python environment.
        let job = (0..60)
            .find_map(|_| {
                let job = invoke(&app, "job_get", json!({ "jobId": job["id"] })).unwrap();
                let done = ["completed", "failed"].contains(&job["status"].as_str().unwrap());
                std::thread::sleep(Duration::from_secs(if done { 0 } else { 5 }));
                done.then_some(job)
            })
            .expect("the statistics job did not finish");
        // 5 rows are fewer than the 8 that the normality test needs.
        assert_eq!(job["status"], "failed", "{job}");
        assert_eq!(job["error_code"], "VALIDATION_FAILED", "{job}");

        let job = run(json!({ "test": "regression", "target": "quantity", "features": ["price"] }))
            .unwrap();
        let job = finished(&app, &job);
        assert_eq!(job["status"], "completed", "{job}");
        let list = invoke(&app, "analysis_list", json!({ "datasetId": dataset["id"] })).unwrap();
        assert_eq!(list[0]["id"], job["result_ref"]);
        assert_eq!(list[0]["title"], "Regression of quantity on price");
        assert_eq!(list[0]["result"]["table"]["rows"][0][0], "Intercept");
        let tmp = app
            .data
            .path()
            .join("projects")
            .join(&*project_id)
            .join("tmp");
        assert!(
            std::fs::read_dir(tmp).unwrap().next().is_none(),
            "the temporary file stays"
        );
        invoke(
            &app,
            "analysis_delete",
            json!({ "analysisId": list[0]["id"] }),
        )
        .unwrap();
        let list = invoke(&app, "analysis_list", json!({ "datasetId": dataset["id"] })).unwrap();
        assert!(list.as_array().unwrap().is_empty());
    }

    #[test]
    fn a_forecast_becomes_a_table_for_the_report() {
        let app = app();
        let project_id = create_project(&app);
        let file = app.data.path().join("months.csv");
        let lines: Vec<String> = (0..24)
            .map(|i| format!("{}-{:02}-01;{}", 2024 + i / 12, i % 12 + 1, 10 + i))
            .collect();
        fs::write(&file, format!("day;sales\n{}\n", lines.join("\n"))).unwrap();
        let dataset = import(&app, &project_id, &file, options());

        // The frontend makes the same steps from the same table: see `forecast.test.ts`.
        let shared: Value = serde_json::from_str(include_str!(
            "../../../src/features/statistics/forecast-table.json"
        ))
        .unwrap();
        let args = json!({ "datasetId": dataset["id"], "name": "Forecast of sales", "steps": shared["steps"] });
        let job = finished(&app, &invoke(&app, "dataset_derive", args).unwrap());
        assert_eq!(job["status"], "completed", "{job}");
        let saved = json!({ "id": job["result_ref"] });
        assert_eq!(
            types(&app, &saved),
            [
                "Date", "String", "String", "Float64", "Float64", "Float64", "String"
            ]
        );
        assert_eq!(
            rows(&app, &saved)[2],
            json!([
                "2026-03-01",
                "O'Brien; Té",
                "forecast",
                "-13.0",
                "-20.0",
                "16.25",
                "holt"
            ])
        );
        assert_eq!(rows(&app, &saved)[3][1], "007");
        // A chart of the report asks for the sum of the values by date and kind.
        let chart = json!([{ "op": "aggregate", "by": ["Date", "Kind"], "aggregations": [{ "column": "Value", "function": "sum" }] }]);
        let page = json!({ "datasetId": saved["id"], "page": { "offset": 0, "limit": 10, "steps": chart } });
        let page = invoke(&app, "dataset_preview", page).unwrap();
        assert_eq!(page["rows"][1], json!(["2026-02-01", "history", "15.0"]));

        // A request of an earlier version has no settings of the forecast.
        if invoke(&app, "statistics_status", json!({})).unwrap()["available"] != true {
            eprintln!("skipped: uv is not installed");
            return;
        }
        let test = json!({ "test": "forecast", "date": "day", "value": "sales", "horizon": 2 });
        let args =
            json!({ "datasetId": dataset["id"], "versionId": null, "steps": [], "test": test });
        let job = worker_job(&app, &invoke(&app, "statistics_run", args).unwrap());
        assert_eq!(job["status"], "completed", "{job}");
        let list = invoke(&app, "analysis_list", json!({ "datasetId": dataset["id"] })).unwrap();
        assert_eq!(list[0]["test"]["level"], 95);
        let table = &list[0]["result"]["table"]["rows"];
        let last = table.as_array().unwrap().last().unwrap();
        assert_eq!(
            (&last[0], &last[1]),
            (&json!("2026-02-01"), &json!("forecast"))
        );
    }

    /// Waits up to 5 minutes for a job of the Python Worker.
    fn worker_job(app: &TestApp, job: &Value) -> Value {
        (0..3000)
            .find_map(|_| {
                let job = invoke(app, "job_get", json!({ "jobId": job["id"] })).unwrap();
                let done = ["completed", "failed"].contains(&job["status"].as_str().unwrap());
                std::thread::sleep(Duration::from_millis(if done { 0 } else { 100 }));
                done.then_some(job)
            })
            .expect("the worker job did not finish")
    }

    #[test]
    fn a_plugin_adds_a_file_type() {
        let app = app();
        let project_id = create_project(&app);
        let data = app.data.path().join("notes.words");
        fs::write(&data, "word,count\nhello,3\n").unwrap();
        let preview = |app: &TestApp| {
            invoke(
                app,
                "import_preview",
                json!({ "path": data, "options": options() }),
            )
        };
        assert_eq!(preview(&app).unwrap_err()["code"], "INVALID_FILE_FORMAT");

        // A plugin in the text format of WebAssembly. It returns the file as it is.
        let manifest =
            r#"{"abi":1,"id":"text","name":"Text","version":"1.0.0","extensions":["words"]}"#;
        let plugin = app.data.path().join("text.wasm");
        fs::write(
            &plugin,
            format!(
                r#"(module (memory (export "memory") 1) (data (i32.const 0) "{}")
                (func (export "describe") (result i64) (i64.const {}))
                (func (export "alloc") (param i32) (result i32) (i32.const 1024))
                (func (export "convert") (param i32 i32) (result i64)
                  (i64.or (i64.const 4398046511104) (i64.extend_i32_u (local.get 1)))))"#,
                manifest.replace('"', "\\\""),
                manifest.len()
            ),
        )
        .unwrap();
        let installed = invoke(&app, "plugin_install", json!({ "path": plugin })).unwrap();
        assert_eq!(installed["extensions"], json!(["words"]));
        let list = invoke(&app, "plugin_list", json!({})).unwrap();
        assert_eq!(list, json!([installed]));

        assert_eq!(preview(&app).unwrap()["rows"], json!([["hello", "3"]]));
        let dataset = import(&app, &project_id, &data, options());
        assert_eq!(dataset["row_count"], 1);

        invoke(&app, "plugin_remove", json!({ "pluginId": "text" })).unwrap();
        assert_eq!(preview(&app).unwrap_err()["code"], "INVALID_FILE_FORMAT");
        // The source needs its plugin for a refresh. The dataset stays.
        let job = invoke(
            &app,
            "dataset_refresh",
            json!({ "datasetId": dataset["id"] }),
        )
        .unwrap();
        assert_eq!(finished(&app, &job)["error_code"], "VALIDATION_FAILED");
        invoke(&app, "dataset_get", json!({ "datasetId": dataset["id"] })).unwrap();
    }

    #[test]
    fn a_rule_finds_old_data() {
        let app = app();
        let project_id = create_project(&app);
        let today = jiff::ZonedDateTime::now();
        let path = app.data.path().join("days.csv");
        let day = today.date();
        fs::write(&path, format!("old,new\n2020-01-31,2020-01-31\n,{day}\n")).unwrap();
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let dataset = import(&app, &project_id, &path, csv);
        let rules = json!([
            { "check": "recent", "column": "old", "days": 30, "blocks": false },
            { "check": "recent", "column": "new", "days": 0, "blocks": false },
            { "check": "range", "column": "old", "min": "2020-02-01", "max": null, "blocks": false },
            { "check": "range", "column": "old", "min": "x", "max": null, "blocks": false },
            { "check": "pattern", "column": "old", "pattern": "(", "blocks": false },
        ]);
        let args = json!({ "datasetId": dataset["id"], "rules": rules });
        invoke(&app, "dataset_save_rules", args.clone()).unwrap();
        let results = invoke(&app, "dataset_check_rules", args).unwrap();
        let text = |i: usize| results[i]["message"].as_str().unwrap().to_owned();
        assert!(text(0).starts_with("The newest date of `old` is 2020-01-31. It must be "));
        assert_eq!(results[1]["passed"], true, "{results}");
        assert_eq!(results[2]["examples"], json!(["2020-01-31"]));
        for i in [3, 4] {
            assert_eq!(results[i]["passed"], false);
            assert!(
                text(i).starts_with("Datara cannot check this rule: "),
                "{}",
                text(i)
            );
        }
        assert!(!text(3).contains("Step"), "{}", text(3));
    }

    #[test]
    fn a_query_of_a_server_is_imported_and_refreshed() {
        let app = app();
        let project_id = create_project(&app);
        // The fake server gives the rows of a Parquet file, and its host is the path of the file.
        let table = |text: &str, name: &str| {
            let path = app.data.path().join(format!("{name}.csv"));
            fs::write(&path, text).unwrap();
            let options = json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
            let id = import(&app, &project_id, &path, options)["id"].clone();
            app.data
                .path()
                .join("projects")
                .join(&project_id)
                .join("datasets")
                .join(id.as_str().unwrap())
                .join("v1.parquet")
        };
        let source = table("id,city\n1, north \n2,south\n", "source");
        let server = json!({
            "kind": "postgres", "host": source, "port": null,
            "database": "shop", "user": "ana", "security": "verify",
        });
        let save = |password: &str| {
            let args = json!({ "connectionId": null, "name": "Shop", "server": server, "password": password });
            invoke(&app, "connection_save", args)
        };
        let error = save("bad").unwrap_err();
        assert_eq!(error["code"], "VALIDATION_FAILED");
        assert_eq!(
            invoke(&app, "connection_list", json!({})).unwrap(),
            json!([])
        );
        let connection = save("test-1").unwrap();
        assert!(!connection.to_string().contains("test-1"));
        assert_eq!(connection["kind"], "postgres");

        let id = &connection["id"];
        let tables = invoke(&app, "connection_tables", json!({ "connectionId": id })).unwrap();
        let query = &tables[0]["query"];
        let args = json!({ "projectId": project_id, "connectionId": id, "query": query });
        let preview = invoke(&app, "connection_preview", args).unwrap();
        assert_eq!(preview["columns"][0]["data_type"], "Int64");
        assert_eq!(preview["rows"][1], json!(["2", "south"]));

        let args = json!({
            "projectId": project_id, "connectionId": id, "name": "orders", "query": query,
            "incremental": { "column": "id", "key": "id" },
        });
        let job = finished(&app, &invoke(&app, "connection_import", args).unwrap());
        assert_eq!(job["status"], "completed", "{job}");
        let get = || {
            invoke(
                &app,
                "dataset_get",
                json!({ "datasetId": job["result_ref"] }),
            )
            .unwrap()
        };
        assert_eq!(get()["name"], "orders");
        assert_eq!(get()["source"]["original_name"], "Shop");
        assert_eq!(get()["source"]["incremental"], true);

        let steps = json!([{ "op": "trim", "column": "city" }]);
        let args = json!({ "datasetId": job["result_ref"], "steps": steps });
        let applied = invoke(&app, "dataset_apply_recipe", args).unwrap();
        assert_eq!(finished(&app, &applied)["status"], "completed");
        fs::copy(
            table("id,city\n1, north \n3, east \n4,west\n", "newer"),
            &source,
        )
        .unwrap();
        for complete in [false, true] {
            let args = json!({ "datasetId": job["result_ref"], "complete": complete });
            let refresh = finished(&app, &invoke(&app, "dataset_refresh", args).unwrap());
            assert_eq!(refresh["status"], "completed", "{refresh}");
        }
        let args = json!({ "datasetId": job["result_ref"], "page": { "offset": 0, "limit": 10 } });
        let page = invoke(&app, "dataset_preview", args).unwrap();
        assert_eq!(page["total_rows"], 3);
        assert_eq!(page["rows"][1], json!(["3", "east"]));
        let tmp = app
            .data
            .path()
            .join("projects")
            .join(&project_id)
            .join("tmp");
        assert_eq!(fs::read_dir(tmp).unwrap().count(), 0, "no file stays");

        // The table stays without its connection, and a refresh tells the reason. A project file of
        // another computer has the same case, and a connection with the same name solves it.
        invoke(&app, "connection_delete", json!({ "connectionId": id })).unwrap();
        let refresh = || {
            let args = json!({ "datasetId": job["result_ref"] });
            finished(&app, &invoke(&app, "dataset_refresh", args).unwrap())
        };
        let missing = "Make one connection with the name \"Shop\"";
        assert!(refresh()["message"].as_str().unwrap().contains(missing));
        save("test-1").unwrap();
        assert_eq!(refresh()["status"], "completed");
        save("test-1").unwrap();
        assert!(refresh()["message"].as_str().unwrap().contains(missing));
        assert_eq!(get()["row_count"], 3);
    }

    /// The runs of the last refresh as `name status attempts`, oldest first.
    fn last_runs(app: &TestApp, project_id: &str, count: usize) -> Vec<String> {
        let flow = invoke(app, "flow_get", json!({ "projectId": project_id })).unwrap();
        let tables = invoke(app, "dataset_list", json!({ "projectId": project_id })).unwrap();
        let name = |id: &Value| {
            let tables = tables.as_array().unwrap();
            let table = tables.iter().find(|t| &t["id"] == id).unwrap();
            table["name"].as_str().unwrap().to_owned()
        };
        let mut runs: Vec<String> = flow["runs"].as_array().unwrap()[..count]
            .iter()
            .map(|r| {
                let status = r["status"].as_str().unwrap();
                format!("{} {status} {}", name(&r["dataset_id"]), r["attempts"])
            })
            .collect();
        runs.reverse();
        runs
    }

    #[test]
    fn a_flow_refreshes_the_tables_in_order() {
        let app = app();
        let project_id = create_project(&app);
        let file = |name: &str| app.data.path().join(format!("{name}.csv"));
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let table = |name: &str, text: &str| {
            fs::write(file(name), text).unwrap();
            import(&app, &project_id, &file(name), csv.clone())["id"].clone()
        };
        let run = |cmd: &str, args: Value| finished(&app, &invoke(&app, cmd, args).unwrap());
        // The sales read the cities with a step, but they are older. `by_city` comes from the sales.
        let sales = table("sales", "city_id,total\n1,10\n2,20\n");
        let cities = table("cities", "id,city\n1,north\n2,south\n");
        let other = table("other", "a\n1\n");
        let join = json!([{ "op": "join", "dataset_id": cities, "how": "left", "on": [{ "left": "city_id", "right": "id" }] }]);
        let job = run(
            "dataset_apply_recipe",
            json!({ "datasetId": sales, "steps": join }),
        );
        assert_eq!(job["status"], "completed", "{job}");
        let sum = json!([{ "op": "sql", "query": "SELECT city, SUM(total) AS total FROM data GROUP BY city ORDER BY city" }]);
        let job = run(
            "dataset_derive",
            json!({ "datasetId": sales, "name": "by_city", "steps": sum }),
        );
        assert_eq!(job["status"], "completed", "{job}");
        let by_city = job["result_ref"].clone();
        let rows = |id: &Value| {
            let args = json!({ "datasetId": id, "page": { "offset": 0, "limit": 10 } });
            invoke(&app, "dataset_preview", args).unwrap()["rows"].clone()
        };
        assert_eq!(rows(&by_city), json!([["north", "10"], ["south", "20"]]));

        let args = json!({ "projectId": project_id });
        let flow = invoke(&app, "flow_get", args.clone()).unwrap();
        assert_eq!(flow["inputs"][sales.as_str().unwrap()], json!([cities]));
        assert_eq!(flow["inputs"][by_city.as_str().unwrap()], json!([sales]));
        assert_eq!(flow["schedule"], Value::Null);

        // The change of the first table arrives at the last table in one refresh.
        fs::write(file("cities"), "id,city,zone\n1,NORTH,a\n2,SOUTH,b\n").unwrap();
        fs::write(file("sales"), "city_id,total\n1,11\n2,20\n").unwrap();
        assert_eq!(run("flow_refresh", args.clone())["status"], "completed");
        assert_eq!(rows(&by_city), json!([["NORTH", "11"], ["SOUTH", "20"]]));
        let runs = last_runs(&app, &project_id, 4);
        assert_eq!(
            runs,
            [
                "cities completed 1",
                "sales completed 1",
                "other unchanged 1",
                "by_city completed 1"
            ]
        );
        let flow = invoke(&app, "flow_get", args.clone()).unwrap();
        assert_eq!(
            flow["runs"][3]["changes"],
            json!([{ "change": "added", "column": "zone" }])
        );

        // One table: its dependents use the rows that Datara has, so their files are not necessary.
        fs::write(file("cities"), "id,city,zone\n1,N,a\n2,S,b\n").unwrap();
        fs::remove_file(file("sales")).unwrap();
        let one = json!({ "datasetId": cities });
        assert_eq!(run("dataset_refresh", one.clone())["status"], "completed");
        assert_eq!(rows(&by_city), json!([["N", "11"], ["S", "20"]]));
        let versions = invoke(&app, "dataset_versions", json!({ "datasetId": sales })).unwrap();
        // The source rows of the sales did not change, so the new version uses the same rows.
        assert_eq!(
            versions[0]["parent_version_id"],
            versions[1]["parent_version_id"]
        );

        // The sales have no file: the table that reads them does not change, and the others continue.
        fs::write(file("other"), "a\n1\n2\n").unwrap();
        let job = run("flow_refresh", args);
        assert_eq!(job["status"], "failed");
        let message = job["message"].as_str().unwrap();
        assert!(
            message.starts_with("1 of 4 tables failed. sales: The source file"),
            "{message}"
        );
        assert_eq!(
            last_runs(&app, &project_id, 4),
            [
                "cities unchanged 1",
                "sales failed 1",
                "other completed 1",
                "by_city skipped 0"
            ]
        );
        assert_eq!(rows(&other), json!([["1"], ["2"]]));
        assert_eq!(rows(&by_city), json!([["N", "11"], ["S", "20"]]));
    }

    /// Runs the real Python process when `uv` is installed. CI installs `uv`.
    #[test]
    fn a_notebook_reads_the_tables_and_makes_a_new_one() {
        let app = app();
        let project_id = create_project(&app);
        let status = invoke(&app, "statistics_status", json!({})).unwrap();
        if status["available"] == false {
            eprintln!("skipped: uv is not installed");
            return;
        }
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let path = app.data.path().join("ventas.csv");
        fs::write(&path, "ciudad,total\nCali,5\nPasto,7\nCali,1\n").unwrap();
        let sales = import(&app, &project_id, &path, csv.clone())["id"].clone();
        let run = |cell: Value| {
            let args =
                json!({ "projectId": project_id, "cell": cell, "onOutput": "__CHANNEL__:7" });
            invoke(&app, "notebook_run", args)
        };
        let python = |code: &str| run(json!({ "kind": "python", "code": code })).unwrap();
        let detail = |result: &Value, name: &str| {
            let variables = result["variables"].as_array().unwrap();
            let found = variables.iter().find(|v| v["name"] == name).unwrap();
            found["detail"].clone()
        };

        // The code reads the current version, also after a step in the other views.
        assert_eq!(
            detail(&python("t = table('ventas')"), "t"),
            "3 rows × 2 columns"
        );
        let steps =
            json!([{ "op": "filter", "column": "ciudad", "condition": "equals", "value": "Cali" }]);
        let args = json!({ "datasetId": sales, "versionId": null, "steps": steps });
        let job = finished(&app, &invoke(&app, "dataset_apply_recipe", args).unwrap());
        assert_eq!(job["status"], "completed", "{job}");
        assert_eq!(
            detail(&python("t = table('ventas')"), "t"),
            "2 rows × 2 columns"
        );

        // The rows of a query are a variable, and its temporary file does not stay.
        let query = "SELECT ciudad, SUM(total) AS suma FROM data GROUP BY ciudad";
        let sql = |variable: &str| {
            let steps = json!([{ "op": "sql", "query": query }]);
            json!({ "kind": "sql", "datasetId": sales, "steps": steps, "variable": variable })
        };
        assert_eq!(detail(&run(sql("r")).unwrap(), "r"), "1 rows × 2 columns");
        assert_eq!(run(sql("for")).unwrap()["ok"], false);
        let root = app.data.path().join("projects").join(&project_id);
        assert_eq!(fs::read_dir(root.join("tmp")).unwrap().count(), 0);

        // A saved DataFrame becomes a table. The next save changes the same table.
        let result = python("r['doble'] = r['suma'] * 2\nsave(r, 'resumen')");
        let saved = std::path::PathBuf::from(result["saved"][0]["path"].as_str().unwrap());
        let table = import(&app, &project_id, &saved, csv);
        assert_eq!(table["name"], "resumen");
        python("r['doble'] = 100\nsave(r, 'resumen')");
        let args = json!({ "datasetId": table["id"], "complete": null });
        let job = finished(&app, &invoke(&app, "dataset_refresh", args).unwrap());
        assert_eq!(job["status"], "completed", "{job}");
        let result = python(
            "print(int(table('resumen')['doble'].sum()))\nn = table('resumen')['doble'].sum()",
        );
        assert_eq!(result["ok"], true);
        let state = invoke(&app, "notebook_state", json!({ "projectId": project_id })).unwrap();
        assert_eq!(
            (&state["started"], &state["running"]),
            (&json!(true), &json!(false))
        );

        // The process uses the folder of the project. The delete stops it first.
        invoke(&app, "project_delete", json!({ "projectId": project_id })).unwrap();
        assert!(!root.exists());
    }

    #[test]
    fn personal_data_stays_out_of_the_ai_and_can_be_hidden() {
        let app = app();
        let project_id = create_project(&app);
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let clients = app.data.path().join("clients.csv");
        let table = |name: &str, text: &str| {
            let path = app.data.path().join(name);
            fs::write(&path, text).unwrap();
            import(&app, &project_id, &path, csv.clone())["id"].clone()
        };
        let run = |cmd: &str, args: Value| {
            let job = finished(&app, &invoke(&app, cmd, args).unwrap());
            assert_eq!(job["status"], "completed", "{job}");
            job
        };
        let first = "correo,salario,city\nana@example.com,10,Cali\nluis@example.com,20,Cali\nluis@example.com,20,Cali\n";
        let people = table("clients.csv", first);
        let orders = table(
            "orders.csv",
            "buyer,total\nANA@example.com,5\nluis@example.com,7\n",
        );
        let one = json!({ "datasetId": people });
        let dictionary = || invoke(&app, "dataset_catalog", one.clone()).unwrap();
        assert_eq!(dictionary()["catalog"]["description"], "");
        // Before the profile, the names of the columns tell the kind.
        let email = json!([{ "column": "correo", "kind": "email" }]);
        assert_eq!(dictionary()["personal"], email);
        run(
            "dataset_profile_run",
            json!({ "datasetId": people, "versionId": null }),
        );
        assert_eq!(dictionary()["personal"], email);

        // The user adds a description and marks another column.
        let catalog = json!({
            "description": "One row for each client.",
            "columns": [{ "name": "salario", "description": "Monthly, in dollars.", "personal": true }],
        });
        let save = |catalog: &Value| {
            let args = json!({ "datasetId": people, "catalog": catalog });
            invoke(&app, "dataset_save_catalog", args)
        };
        save(&catalog).unwrap();
        assert_eq!(dictionary()["catalog"], catalog);
        assert_eq!(
            dictionary()["personal"][1],
            json!({ "column": "salario", "kind": "other" })
        );
        let long = json!({ "description": "a".repeat(2_001), "columns": [] });
        assert_eq!(save(&long).unwrap_err()["code"], "VALIDATION_FAILED");

        // The analyst of the test answers with the text that leaves the app.
        invoke(
            &app,
            "ai_set_key",
            json!({ "provider": "anthropic", "key": "sk-test-1" }),
        )
        .unwrap();
        let ask = json!({
            "datasetId": people, "versionId": null, "steps": [],
            "provider": "anthropic", "model": "m", "question": "Who?",
        });
        let plan = json!({
            "datasetIds": [people], "notes": "", "provider": "anthropic", "model": "m", "goal": "Who?",
        });
        for sent in [
            invoke(&app, "ai_ask", ask).unwrap()["answer"].clone(),
            invoke(&app, "ai_plan", plan).unwrap()["summary"].clone(),
        ] {
            let sent = sent.as_str().unwrap();
            assert!(sent.contains("correo") && sent.contains("Cali"), "{sent}");
            assert!(
                !sent.contains("example.com") && !sent.contains("20"),
                "{sent}"
            );
        }

        // The codes of the two tables are equal, so the tables join. The refresh hides new rows too.
        let hide = |id: &Value, column: &str| {
            let steps = json!([{ "op": "mask", "column": column, "how": "code" }]);
            run(
                "dataset_apply_recipe",
                json!({ "datasetId": id, "steps": steps }),
            );
        };
        hide(&people, "correo");
        hide(&orders, "buyer");
        let more = format!("{first}eva@example.com,30,Pasto\n");
        fs::write(&clients, more).unwrap();
        run("dataset_refresh", one.clone());
        let page = |id: &Value, steps: Value| {
            let page = json!({ "offset": 0, "limit": 10, "steps": steps });
            let args = json!({ "datasetId": id, "page": page });
            invoke(&app, "dataset_preview", args).unwrap()["rows"].clone()
        };
        let hidden = page(&people, json!([]));
        assert_eq!(hidden.as_array().unwrap().len(), 4);
        assert!(!hidden.to_string().contains('@'), "{hidden}");
        assert_eq!(hidden[1][0], hidden[2][0]);
        assert_ne!(hidden[0][0], hidden[3][0]);
        let join = json!([{ "op": "join", "dataset_id": people, "how": "inner", "on": [{ "left": "buyer", "right": "correo" }] }]);
        assert_eq!(page(&orders, join).as_array().unwrap().len(), 3);
        // A hidden column is not personal data.
        run(
            "dataset_profile_run",
            json!({ "datasetId": people, "versionId": null }),
        );
        assert_eq!(
            dictionary()["personal"],
            json!([{ "column": "salario", "kind": "other" }])
        );
    }

    #[test]
    fn a_server_that_does_not_answer_is_tried_again_and_a_schedule_runs() {
        let app = app();
        let project_id = create_project(&app);
        let path = app.data.path().join("rows.csv");
        fs::write(&path, "id\n1\n").unwrap();
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let id = import(&app, &project_id, &path, csv)["id"].clone();
        let folder = app.data.path().join("projects").join(&project_id);
        let source = folder
            .join("datasets")
            .join(id.as_str().unwrap())
            .join("v1.parquet");
        let server = json!({
            "kind": "postgres", "host": source, "port": null,
            "database": "shop", "user": "ana", "security": "verify",
        });
        let args =
            json!({ "connectionId": null, "name": "Shop", "server": server, "password": "test-1" });
        let connection = invoke(&app, "connection_save", args).unwrap();
        let args = json!({
            "projectId": project_id, "connectionId": connection["id"], "name": "orders",
            "query": "SELECT 1", "incremental": null,
        });
        let job = finished(&app, &invoke(&app, "connection_import", args).unwrap());
        let orders = json!({ "datasetId": job["result_ref"] });
        let refresh = |errors: &[ErrorCode]| {
            let server = app.app.state::<FileServer>();
            *server.errors.lock().unwrap() = errors.to_vec();
            finished(
                &app,
                &invoke(&app, "dataset_refresh", orders.clone()).unwrap(),
            )
        };
        let gone = ErrorCode::SourceUnavailable;
        assert_eq!(refresh(&[gone])["status"], "completed");
        assert_eq!(last_runs(&app, &project_id, 1), ["orders unchanged 2"]);
        assert_eq!(
            refresh(&[gone, gone, gone])["error_code"],
            "SOURCE_UNAVAILABLE"
        );
        assert_eq!(last_runs(&app, &project_id, 1), ["orders failed 3"]);
        // A refused password has one attempt.
        assert_eq!(refresh(&[ErrorCode::ValidationFailed])["status"], "failed");
        assert_eq!(last_runs(&app, &project_id, 1), ["orders failed 1"]);

        let save = |schedule: Value| {
            let args = json!({ "projectId": project_id, "schedule": schedule });
            invoke(&app, "flow_save_schedule", args)
        };
        let bad = save(json!({ "every": "minutes", "minutes": 1 }));
        assert_eq!(bad.unwrap_err()["code"], "VALIDATION_FAILED");
        save(json!({ "every": "minutes", "minutes": 60 })).unwrap();
        let get = || invoke(&app, "flow_get", json!({ "projectId": project_id })).unwrap();
        assert_eq!(
            get()["schedule"],
            json!({ "every": "minutes", "minutes": 60 })
        );
        assert!(get()["next_at"].is_string());
        let flows = app.app.state::<Flows>();
        let after = |hours: i64| jiff::Timestamp::now() + jiff::SignedDuration::from_hours(hours);
        let due = |hours: i64| {
            let due = tauri::async_runtime::block_on(flows.take_due(after(hours))).unwrap();
            due.len()
        };
        // Three periods passed while the app was closed: one refresh starts.
        assert_eq!((due(0), due(3), due(3)), (0, 1, 0));
        let run = async {
            let project_id: ProjectId = project_id.parse().unwrap();
            let flow = flows.prepare(project_id, None, true).await?;
            flows
                .run(flow, &datara_application::jobs::JobContext::detached())
                .await
        };
        tauri::async_runtime::block_on(run).unwrap();
        assert_eq!(get()["runs"][0]["scheduled"], true);
        save(Value::Null).unwrap();
        assert_eq!(due(9), 0);
    }

    #[test]
    fn a_refresh_reads_the_source_again_and_applies_the_recipe() {
        let app = app();
        let project_id = create_project(&app);
        let path = app.data.path().join("sales.csv");
        fs::write(&path, "region,amount\n north ,10\nsouth,20\n").unwrap();
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let dataset = import(&app, &project_id, &path, csv);
        let job = invoke(
            &app,
            "dataset_apply_recipe",
            json!({ "datasetId": dataset["id"], "steps": [{ "op": "trim", "column": "region" }] }),
        )
        .unwrap();
        assert_eq!(finished(&app, &job)["status"], "completed");

        fs::write(&path, "region,amount\n north ,10\nsouth,20\n east ,30\n").unwrap();
        let refresh = |app: &TestApp| {
            let job = invoke(
                app,
                "dataset_refresh",
                json!({ "datasetId": dataset["id"] }),
            )
            .unwrap();
            finished(app, &job)
        };
        let job = refresh(&app);
        assert_eq!(job["status"], "completed", "{job}");
        let page = invoke(
            &app,
            "dataset_preview",
            json!({ "datasetId": dataset["id"], "page": { "offset": 0, "limit": 10 } }),
        )
        .unwrap();
        assert_eq!(page["total_rows"], 3);
        assert_eq!(page["rows"][2][0], "east");
        let versions = invoke(
            &app,
            "dataset_versions",
            json!({ "datasetId": dataset["id"] }),
        )
        .unwrap();
        // The refresh saves the new source data, then the result of the recipe.
        assert_eq!(versions[0]["version_number"], 4);
        assert_eq!(versions[0]["parent_version_id"], versions[1]["id"]);
        assert_eq!(versions[1]["parent_version_id"], Value::Null);
        assert_eq!(versions[1]["steps"], json!([]));
        // A second refresh does not repeat the steps. Without new data, it makes no version.
        assert_eq!(refresh(&app)["status"], "completed");
        let again = invoke(
            &app,
            "dataset_versions",
            json!({ "datasetId": dataset["id"] }),
        );
        assert_eq!(again.unwrap().as_array().unwrap().len(), 4);
        fs::write(&path, "region,amount\n north ,10\nsouth,20\n east ,31\n").unwrap();
        assert_eq!(refresh(&app)["status"], "completed");
        fs::write(&path, "region,amount\n north ,10\nsouth,20\n east ,30\n").unwrap();
        assert_eq!(refresh(&app)["status"], "completed");
        let versions = invoke(
            &app,
            "dataset_versions",
            json!({ "datasetId": dataset["id"] }),
        )
        .unwrap();
        assert_eq!(versions[0]["steps"].as_array().unwrap().len(), 1);

        // A rule that blocks stops the refresh. The other rules only show their result.
        let rules = json!([
            { "check": "not_blank", "column": "region", "blocks": false },
            { "check": "unique", "columns": ["region"], "blocks": true },
            { "check": "range", "column": "amount", "min": "10", "max": "30", "blocks": true },
            { "check": "one_of", "column": "region", "values": ["north", "south", "east"], "blocks": true },
            { "check": "pattern", "column": "region", "pattern": "^[a-z]+$", "blocks": true },
            { "check": "min_rows", "rows": 3, "blocks": true },
            { "check": "columns", "columns": ["amount", "region"], "blocks": true },
            { "check": "recent", "column": "amount", "days": 1, "blocks": false },
        ]);
        let save = |rules: &Value| {
            let args = json!({ "datasetId": dataset["id"], "rules": rules });
            invoke(&app, "dataset_save_rules", args)
        };
        save(&rules).unwrap();
        let bad = json!([{ "check": "unique", "columns": [], "blocks": true }]);
        assert_eq!(save(&bad).unwrap_err()["code"], "VALIDATION_FAILED");
        let args = json!({ "datasetId": dataset["id"] });
        assert_eq!(invoke(&app, "dataset_rules", args.clone()).unwrap(), rules);
        let check = || invoke(&app, "dataset_check_rules", args.clone()).unwrap();
        let passed = |results: &Value| -> Vec<bool> {
            let results = results.as_array().unwrap();
            results
                .iter()
                .map(|r| r["passed"].as_bool().unwrap())
                .collect()
        };
        assert_eq!(
            passed(&check()),
            [true, true, true, true, true, true, true, false]
        );
        assert_eq!(check()[7]["message"], "`amount` is not a date column.");

        fs::write(&path, "region,amount\nnorth,10\nnorth,99\nWEST,30\n").unwrap();
        let job = refresh(&app);
        assert_eq!(job["error_code"], "VALIDATION_FAILED");
        let message = job["message"].as_str().unwrap();
        for part in [
            "the table keeps its last data. 1 value is in two or more rows.",
            "1 row has a value of `amount` outside the range.",
            "1 row has a value of `region` that is not in the list.",
            "1 row has a value of `region` that does not match the pattern.",
        ] {
            assert!(message.contains(part), "{message}");
        }
        // The same data are saved when no rule blocks, and the results show what is wrong.
        let mut open = rules.clone();
        for rule in open.as_array_mut().unwrap() {
            rule["blocks"] = json!(false);
        }
        save(&open).unwrap();
        fs::write(&path, "region,amount\nnorth,10\n,5\n").unwrap();
        assert_eq!(refresh(&app)["status"], "completed");
        let results = check();
        assert_eq!(
            passed(&results),
            [false, true, false, true, true, false, true, false]
        );
        assert_eq!(results[0]["message"], "1 row has no value in `region`.");
        assert_eq!(results[0]["examples"], json!(["amount: 5"]));
        assert_eq!(results[2]["examples"], json!(["5"]));
        assert_eq!(
            results[5]["message"],
            "The table has 2 rows. The minimum is 3."
        );
        save(&json!([])).unwrap();
        let versions = invoke(&app, "dataset_versions", args.clone()).unwrap();

        // Data that do not fit the recipe leave the versions as they were.
        fs::write(&path, "area,amount\nnorth,10\n").unwrap();
        assert_eq!(refresh(&app)["error_code"], "VALIDATION_FAILED");
        let after = invoke(
            &app,
            "dataset_versions",
            json!({ "datasetId": dataset["id"] }),
        )
        .unwrap();
        assert_eq!(after, versions);

        fs::remove_file(&path).unwrap();
        let job = refresh(&app);
        assert_eq!(job["status"], "failed");
        assert_eq!(job["error_code"], "VALIDATION_FAILED");
        assert!(
            fs::read_dir(
                app.data
                    .path()
                    .join("projects")
                    .join(&*project_id)
                    .join("tmp")
            )
            .map_or(true, |mut d| d.next().is_none())
        );
    }

    #[test]
    fn the_ai_analyst_gets_a_summary_without_rows() {
        let app = app();
        let project_id = create_project(&app);
        let path = app.data.path().join("secret.csv");
        fs::write(&path, "client,amount\nAlice Private,10\nBob Private,20\n").unwrap();
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let dataset = import(&app, &project_id, &path, csv);
        let ask = |provider: &str, model: &str| {
            invoke(
                &app,
                "ai_ask",
                json!({ "datasetId": dataset["id"], "versionId": null, "steps": [{ "op": "drop_nulls", "columns": [] }], "provider": provider, "model": model, "question": " Total? " }),
            )
        };
        let set_key = |key: &str| {
            invoke(
                &app,
                "ai_set_key",
                json!({ "provider": "openrouter", "key": key }),
            )
        };
        let status = || invoke(&app, "ai_status", json!({})).unwrap();
        assert_eq!(
            status(),
            json!([
                { "id": "openrouter", "needs_key": true, "has_key": false },
                { "id": "ollama", "needs_key": false, "has_key": false },
                { "id": "anthropic", "needs_key": true, "has_key": false },
            ])
        );
        assert_eq!(
            ask("openrouter", "openrouter/free").unwrap_err()["code"],
            "VALIDATION_FAILED"
        );
        assert_eq!(set_key("bad key").unwrap_err()["code"], "VALIDATION_FAILED");
        // A provider on this computer needs no key.
        ask("ollama", "qwen3.5:latest").unwrap();

        set_key(" sk-or-test ").unwrap();
        assert_eq!(status()[0]["has_key"], true);
        assert_eq!(status()[2]["has_key"], false);
        assert_eq!(
            ask("openrouter", "two words").unwrap_err()["code"],
            "VALIDATION_FAILED"
        );
        let models = invoke(&app, "ai_models", json!({ "provider": "openrouter" })).unwrap();
        let answer = ask("openrouter", models[0]["id"].as_str().unwrap()).unwrap();
        let context: Value = serde_json::from_str(answer["answer"].as_str().unwrap()).unwrap();
        assert_eq!(context["rows"], 2);
        assert_eq!(context["columns"][0]["name"], "client");
        assert!(!answer["answer"].as_str().unwrap().contains("Private"));
        assert!(answer["sql"].as_str().unwrap().starts_with("SELECT"));

        // A plan gets the statistics and the issues, but not the values that occur one time.
        let run = json!({ "datasetId": dataset["id"], "versionId": null });
        let job = invoke(&app, "dataset_profile_run", run).unwrap();
        assert_eq!(finished(&app, &job)["status"], "completed");
        let plan = |ids: Value| {
            invoke(
                &app,
                "ai_plan",
                json!({ "datasetIds": ids, "notes": "No relationships.", "provider": "openrouter", "model": "m", "goal": "Sales?" }),
            )
        };
        let summary = plan(json!([dataset["id"]])).unwrap()["summary"].clone();
        let context: Value = serde_json::from_str(summary.as_str().unwrap()).unwrap();
        assert_eq!(context["notes"], "No relationships.");
        assert_eq!(context["tables"][0]["name"], "secret");
        assert_eq!(
            context["tables"][0]["columns"][1]["statistics"]["mean"],
            15.0
        );
        assert!(!summary.as_str().unwrap().contains("Private"));
        assert_eq!(plan(json!([])).unwrap_err()["code"], "VALIDATION_FAILED");
        let ideas = invoke(
            &app,
            "ai_research",
            json!({ "datasetId": dataset["id"], "notes": "No tests.", "provider": "openrouter", "model": "m", "goal": "Sales?" }),
        )
        .unwrap();
        let sent = ideas["ideas"][0]["hypothesis"].as_str().unwrap();
        let context: Value = serde_json::from_str(sent).unwrap();
        assert_eq!(context["notes"], "No tests.");
        assert_eq!(context["table"]["columns"][1]["statistics"]["mean"], 15.0);
        assert!(!sent.contains("Private"));
        let conclude = |results: &str| {
            invoke(
                &app,
                "ai_conclude",
                json!({ "projectId": project_id, "provider": "openrouter", "model": "m", "goal": "Sales?", "results": results }),
            )
        };
        assert_eq!(conclude("30").unwrap()["findings"][0]["text"], "30");
        assert_eq!(conclude(" ").unwrap_err()["code"], "VALIDATION_FAILED");

        // A private project uses only the models of this computer.
        let private = json!({ "projectId": project_id, "input": { "name": "Sales", "description": null, "private": true } });
        assert_eq!(
            invoke(&app, "project_update", private).unwrap()["private"],
            true
        );
        for refused in [
            ask("openrouter", "m"),
            plan(json!([dataset["id"]])),
            conclude("30"),
        ] {
            let message = refused.unwrap_err()["message"].clone();
            assert!(message.as_str().unwrap().contains("private"), "{message}");
        }
        ask("ollama", "qwen3.5:latest").unwrap();

        invoke(&app, "ai_delete_key", json!({ "provider": "openrouter" })).unwrap();
        assert_eq!(status()[0]["has_key"], false);
    }

    #[test]
    fn a_submission_goes_to_kaggle_only_if_it_agrees_with_the_sample() {
        let app = app();
        let project_id = create_project(&app);
        let options =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let table = |name: &str, text: &str| {
            let path = app.data.path().join(name);
            fs::write(&path, text).unwrap();
            import(&app, &project_id, &path, options.clone())["id"].clone()
        };
        let sample = table("sample.csv", "Id,Survived\n1,0\n2,0\n");
        let good = table("good.csv", "Survived,Id,age\n1.0,2,30\n0.0,1,20\n");
        let bad = table("bad.csv", "Id,Survived\n1,0\n1,1\n");

        assert_eq!(invoke(&app, "kaggle_has_key", json!({})).unwrap(), false);
        invoke(&app, "kaggle_set_key", json!({ "key": "wrong" })).unwrap_err();
        assert_eq!(
            invoke(&app, "kaggle_set_key", json!({ "key": "KGAT_1" })).unwrap(),
            Value::Null
        );
        assert_eq!(invoke(&app, "kaggle_has_key", json!({})).unwrap(), true);

        let file = app.data.path().join("submission.csv");
        let check = |id: &Value, path: Value| {
            let args = json!({ "datasetId": id, "sampleId": sample, "path": path });
            invoke(&app, "kaggle_check", args)
        };
        let found = check(&bad, json!(file)).unwrap();
        assert_eq!(found["problems"].as_array().unwrap().len(), 2, "{found}");
        assert!(!file.exists());
        check(&sample, Value::Null).unwrap_err();
        check(&good, json!("submission.csv")).unwrap_err();
        assert_eq!(
            check(&good, json!(file)).unwrap()["ignored"],
            json!(["age"])
        );
        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            "Id,Survived\n2,1\n1,0\n"
        );

        let submit = |id: &Value| {
            let args = json!({ "datasetId": id, "sampleId": sample, "competition": "https://www.kaggle.com/c/titanic", "note": "" });
            invoke(&app, "kaggle_submit", args)
        };
        assert_eq!(submit(&bad).unwrap_err()["code"], "VALIDATION_FAILED");
        assert_eq!(submit(&good).unwrap(), "Received");
        let sent = invoke(
            &app,
            "kaggle_submissions",
            json!({ "competition": "titanic" }),
        )
        .unwrap();
        assert_eq!(sent.as_array().unwrap().len(), 1);
        assert_eq!(sent[0]["note"], "Id,Survived\n2,1\n1,0\n");

        let args = json!({ "projectId": project_id, "address": "uciml/iris" });
        let path = invoke(&app, "kaggle_download", args).unwrap();
        let text = fs::read_to_string(path.as_str().unwrap()).unwrap();
        assert!(text.contains("iris"), "{text}");
    }

    /// Calls a tool like an assistant, through the pipe. A text that is JSON becomes a value.
    fn tool(app: &TestApp, name: &str, arguments: Value) -> Result<Value, String> {
        let file = fs::read(app.data.path().join("app").join("assistant.json")).unwrap();
        let settings: Value = serde_json::from_slice(&file).unwrap();
        let result = crate::assistant::mcp::tests::request(
            settings["pipe"].as_str().unwrap(),
            "tools/call",
            json!({ "name": name, "arguments": arguments }),
        );
        let text = result["content"][0]["text"].as_str().unwrap();
        if result["isError"] == true {
            return Err(text.to_owned());
        }
        Ok(serde_json::from_str(text).unwrap_or_else(|_| json!(text)))
    }

    fn app_with_assistant() -> TestApp {
        let app = app();
        tauri::async_runtime::spawn(crate::assistant::serve(app.app.handle().clone()));
        for _ in 0..100 {
            // The first call can come before the pipe.
            match tool(&app, "list_projects", json!({})) {
                Err(message) if message.contains("not open") => {
                    std::thread::sleep(Duration::from_millis(10));
                }
                answer => {
                    // The option is off at the start, and the message tells how to turn it on.
                    let message = answer.unwrap_err();
                    assert!(message.contains("Let an assistant use Datara"), "{message}");
                    return app;
                }
            }
        }
        panic!("the pipe did not open");
    }

    #[test]
    fn an_assistant_imports_cleans_asks_and_exports() {
        let app = app_with_assistant();
        let permit = |python: bool| {
            let args = json!({ "enabled": true, "python": python });
            invoke(&app, "assistant_set", args).unwrap();
        };
        permit(false);
        let actions = Arc::new(Mutex::new(Vec::new()));
        let events = actions.clone();
        app.app.listen_any("assistant:action", move |event| {
            events.lock().unwrap().push(event.payload().to_owned());
        });
        let project = tool(&app, "create_project", json!({ "name": "Houses" })).unwrap();
        let project_id = &project["id"];

        let zip_path = app.data.path().join("houses.zip");
        let mut zip = zip::ZipWriter::new(fs::File::create(&zip_path).unwrap());
        for (name, text) in [
            (
                "houses.csv",
                "city,price\n bogota,10\nBogota,20\nBogota,30\nCali,NA\n",
            ),
            ("cities.csv", "city,country\nBogota,Colombia\n"),
        ] {
            use std::io::Write as _;
            let options: zip::write::SimpleFileOptions = Default::default();
            zip.start_file(name, options).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        let mut args = json!({ "project_id": project_id, "path": zip_path });
        let found = tool(&app, "import_file", args.clone()).unwrap();
        assert_eq!(found["parts"], json!(["houses.csv", "cities.csv"]));
        args["parts"] = found["parts"].clone();
        let found = tool(&app, "import_file", args).unwrap();
        let table_id = &found["tables"][0]["table_id"];
        assert_eq!(found["tables"][0]["name"], "houses");
        assert_eq!(found["tables"][0]["rows"], 4);

        let args = json!({ "table_id": table_id });
        let found = tool(&app, "describe_table", args.clone()).unwrap();
        // The text NA is a blank, like in the import dialog.
        assert_eq!(found["columns"][1]["null_count"], 1, "{found}");
        assert!(!found["problems"].as_array().unwrap().is_empty());

        let steps = json!([
            { "op": "unify", "column": "city" },
            { "op": "drop_nulls", "columns": ["price"] },
        ]);
        let args = json!({ "table_id": table_id, "steps": steps });
        let found = tool(&app, "apply_steps", args).unwrap();
        assert_eq!((&found["rows"], &found["version"]), (&json!(3), &json!(2)));
        let args = json!({ "table_id": table_id, "steps": [{ "op": "limit", "rows": 1 }], "new_table": "first" });
        assert_eq!(tool(&app, "apply_steps", args).unwrap()["name"], "first");

        let query = "SELECT h.city, c.country, SUM(h.price) AS total FROM houses h JOIN cities c ON h.city = c.city GROUP BY h.city, c.country";
        let args = json!({ "project_id": project_id, "query": query });
        let found = tool(&app, "run_sql", args).unwrap();
        assert_eq!(found["rows"], json!([["Bogota", "Colombia", "60"]]));
        let args = json!({ "table_id": table_id, "limit": 1 });
        let found = tool(&app, "read_rows", args).unwrap();
        assert_eq!(found["rows"].as_array().unwrap().len(), 1);

        let path = app.data.path().join("clean.csv");
        let args = json!({ "table_id": table_id, "path": path });
        tool(&app, "export_table", args.clone()).unwrap();
        assert!(path.exists());
        // An assistant does not replace a file.
        let message = tool(&app, "export_table", args).unwrap_err();
        assert!(message.contains("exists"), "{message}");

        let args = json!({ "project_id": project_id, "code": "1 + 1" });
        let message = tool(&app, "run_python", args).unwrap_err();
        assert!(message.contains("Let it run Python code"), "{message}");
        let message = tool(&app, "read_rows", json!({ "table": 1 })).unwrap_err();
        assert!(message.contains("arguments are not correct"), "{message}");

        // The user sees each action, and the window gets an event for it.
        let state = invoke(&app, "assistant_get", json!({})).unwrap();
        assert_eq!(state["actions"][0]["text"], "Run Python code");
        assert_eq!(state["actions"][0]["project"], "Houses");
        assert_eq!(state["actions"][0]["detail"], "1 + 1");
        assert!(state["actions"][0]["error"].is_string());
        let count = state["actions"].as_array().unwrap().len();
        assert_eq!(actions.lock().unwrap().len(), count);
    }

    #[test]
    fn an_assistant_gets_only_the_structure_of_a_private_project() {
        let app = app_with_assistant();
        invoke(
            &app,
            "assistant_set",
            json!({ "enabled": true, "python": true }),
        )
        .unwrap();
        let input = json!({ "input": { "name": "Patients", "description": null, "private": true }});
        let project = invoke(&app, "project_create", input).unwrap();
        let project_id = &project["id"];
        let path = app.data.path().join("patients.csv");
        fs::write(&path, "name,age\nSECRETNAME,40\n").unwrap();
        let args = json!({ "project_id": project_id, "path": path });
        let found = tool(&app, "import_file", args).unwrap();
        let table = found["tables"][0].clone();
        let table_id = &table["table_id"];
        let args = json!({ "table_id": table_id });
        assert_eq!(tool(&app, "describe_table", args).unwrap(), table);
        let args = json!({ "project_id": project_id });
        assert_eq!(tool(&app, "list_tables", args).unwrap(), json!([table]));
        assert_eq!(
            table["columns"],
            json!([
                { "name": "name", "data_type": "String" },
                { "name": "age", "data_type": "Int64" },
            ])
        );
        assert_eq!(table.get("rows"), None);
        assert!(!table.to_string().contains("SECRETNAME"));

        let spec = json!({ "task": "segments", "algorithm": "auto", "features": ["age"] });
        let output = app.data.path().join("out.csv");
        // The user made this job, so its result is not for the assistant.
        let args = json!({ "datasetId": table_id, "versionId": null });
        let job = invoke(&app, "dataset_profile_run", args).unwrap();
        finished(&app, &job);
        for (name, args) in [
            ("read_rows", json!({ "table_id": table_id })),
            (
                "run_sql",
                json!({ "project_id": project_id, "query": "SELECT * FROM patients" }),
            ),
            (
                "apply_steps",
                json!({ "table_id": table_id, "steps": [{ "op": "promote_header" }] }),
            ),
            (
                "run_test",
                json!({ "table_id": table_id, "test": { "test": "normality", "column": "age" } }),
            ),
            (
                "train_model",
                json!({ "table_id": table_id, "name": "m", "spec": spec }),
            ),
            ("list_models", json!({ "project_id": project_id })),
            (
                "run_python",
                json!({ "project_id": project_id, "code": "1" }),
            ),
            (
                "export_table",
                json!({ "table_id": table_id, "path": output }),
            ),
            ("get_job", json!({ "job_id": job["id"] })),
        ] {
            let message = tool(&app, name, args).unwrap_err();
            assert!(
                message.starts_with("This project is private"),
                "{name}: {message}"
            );
        }
        assert!(!output.exists());
    }

    #[test]
    fn an_assistant_tests_an_idea_trains_a_model_and_runs_python() {
        use std::fmt::Write as _;

        let app = app_with_assistant();
        if invoke(&app, "statistics_status", json!({})).unwrap()["available"] != true {
            eprintln!("skipped: uv is not installed");
            return;
        }
        invoke(
            &app,
            "assistant_set",
            json!({ "enabled": true, "python": true }),
        )
        .unwrap();
        let project_id = create_project(&app);
        let path = app.data.path().join("houses.csv");
        let mut text = String::from("size,region,price\n");
        for i in 0..60_u32 {
            let region = if i % 2 == 0 { "north" } else { "south" };
            writeln!(text, "{i},{region},{}", 10 * i + 50 * (i % 2) + i % 3).unwrap();
        }
        fs::write(&path, text).unwrap();
        // A slow computer can need more than one call for a job.
        let ask = |name: &str, args: Value| {
            let mut answer = tool(&app, name, args).unwrap();
            while answer["status"] == "running" {
                answer = tool(&app, "get_job", json!({ "job_id": answer["job_id"] })).unwrap();
            }
            answer
        };
        let args = json!({ "project_id": project_id, "path": path });
        let table_id = ask("import_file", args)["tables"][0]["table_id"].clone();
        let test = json!({ "test": "compare", "column": "price", "group": "region" });
        let found = ask("run_test", json!({ "table_id": table_id, "test": test }));
        assert!(found["result"]["conclusion"].is_string(), "{found}");

        let spec = json!({ "task": "regression", "algorithm": "linear", "target": "price", "features": ["size", "region"] });
        let args = json!({ "table_id": table_id, "name": "Price", "spec": spec });
        let model = ask("train_model", args);
        assert_eq!(model["result"]["report"]["level"], "good", "{model}");
        assert_eq!(model["result"]["report"].get("points"), None);
        // The assistant gets the meaning of each chart, not its points.
        let chart = &model["result"]["report"]["charts"][0];
        assert!(chart["conclusion"].is_string() && chart.get("series").is_none());
        let args = json!({ "project_id": project_id });
        assert_eq!(ask("list_models", args)[0], model);
        let args = json!({ "model_id": model["model_id"], "table_id": table_id });
        let found = ask("predict_table", args);
        assert_eq!(found["version"], 2);
        assert_eq!(found["columns"].as_array().unwrap().len(), 4);

        let cells = Arc::new(Mutex::new(Vec::new()));
        let events = cells.clone();
        app.app.listen_any("assistant:cell", move |event| {
            events.lock().unwrap().push(event.payload().to_owned());
        });
        let code = "data = table('houses')\nsave(data.head(5), 'first five')\nprint(len(data))";
        let run = |code: &str| {
            tool(
                &app,
                "run_python",
                json!({ "project_id": project_id, "code": code }),
            )
        };
        let found = run(code).unwrap();
        assert_eq!(
            found, "60\nThe table first five is in the project.\n",
            "{found}"
        );
        // The same name changes the table, and does not make another one.
        run("save(data.head(3), 'first five')").unwrap();
        let args = json!({ "project_id": project_id });
        let tables = tool(&app, "list_tables", args).unwrap();
        let saved = tables.as_array().unwrap().iter();
        let rows: Vec<&Value> = saved
            .filter(|t| t["name"] == "first five")
            .map(|t| &t["rows"])
            .collect();
        assert_eq!(rows, [&json!(3)], "{tables}");
        let message = run("data['nothing']").unwrap_err();
        assert!(message.contains("KeyError"), "{message}");
        assert_eq!(cells.lock().unwrap().len(), 3);
    }

    #[test]
    fn a_model_is_trained_and_predicts_a_new_version() {
        use std::fmt::Write as _;

        let app = app();
        if invoke(&app, "statistics_status", json!({})).unwrap()["available"] != true {
            eprintln!("skipped: uv is not installed");
            return;
        }
        let project_id = create_project(&app);
        let path = app.data.path().join("houses.csv");
        let mut text = String::from("size,region,price\n");
        for i in 0..60_u32 {
            let region = if i % 2 == 0 { "north" } else { "south" };
            let bonus = if i % 2 == 0 { 50 } else { 0 };
            writeln!(text, "{i},{region},{}", 10 * i + bonus + i % 3).unwrap();
        }
        fs::write(&path, text).unwrap();
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let dataset = import(&app, &project_id, &path, csv);
        let spec = json!({ "task": "regression", "algorithm": "linear", "target": "price", "features": ["size", "region"] });
        let train = |name: &str, spec: Value| {
            invoke(
                &app,
                "model_train",
                json!({ "datasetId": dataset["id"], "versionId": null, "steps": [], "name": name, "spec": spec }),
            )
        };
        let err = train(" ", spec.clone()).unwrap_err();
        assert_eq!(err["code"], "VALIDATION_FAILED");

        let job = worker_job(&app, &train("Price model", spec).unwrap());
        assert_eq!(job["status"], "completed", "{job}");
        let models = invoke(&app, "model_list", json!({ "projectId": project_id })).unwrap();
        assert_eq!(models[0]["id"], job["result_ref"]);
        assert!(models[0]["result"]["metrics"][0]["value"].as_f64().unwrap() > 0.9);
        assert_eq!(models[0]["result"]["report"]["level"], "good");
        let one = invoke(
            &app,
            "model_predict_one",
            json!({ "modelId": models[0]["id"], "values": { "size": "30", "region": "north" } }),
        )
        .unwrap();
        let price: f64 = one["conclusion"].as_str().unwrap().parse().unwrap();
        assert!((price - 350.0).abs() < 5.0, "{one}");
        let file = app
            .data
            .path()
            .join("projects")
            .join(&*project_id)
            .join(format!(
                "models/{}.joblib",
                models[0]["id"].as_str().unwrap()
            ));
        assert!(file.exists());

        // The training rows are equal to the rows of the check.
        let job = invoke(
            &app,
            "model_check",
            json!({ "modelId": models[0]["id"], "datasetId": dataset["id"], "versionId": null, "steps": [] }),
        )
        .unwrap();
        let job = worker_job(&app, &job);
        assert_eq!(job["status"], "completed", "{job}");
        let checked = invoke(&app, "model_list", json!({ "projectId": project_id })).unwrap();
        let checks = &checked[0]["result"]["report"]["checks"];
        assert_eq!(checks[0]["result"]["level"], "stable", "{checks}");
        assert_eq!(checks[0]["version_number"], 1);
        assert!(one["table"]["rows"].as_array().unwrap().len() == 3, "{one}");

        let job = invoke(
            &app,
            "model_predict",
            json!({ "modelId": models[0]["id"], "datasetId": dataset["id"], "versionId": null, "steps": [], "options": { "threshold": null, "outOfFold": false } }),
        )
        .unwrap();
        let job = worker_job(&app, &job);
        assert_eq!(job["status"], "completed", "{job}");
        let detail = invoke(&app, "dataset_get", json!({ "datasetId": dataset["id"] })).unwrap();
        assert_eq!(detail["version_number"], 2);
        assert_eq!(detail["columns"][3]["name"], "prediction");

        invoke(&app, "model_delete", json!({ "modelId": models[0]["id"] })).unwrap();
        assert!(!file.exists());
        let models = invoke(&app, "model_list", json!({ "projectId": project_id })).unwrap();
        assert!(models.as_array().unwrap().is_empty());

        // A task without a target reads only the features.
        let spec =
            json!({ "task": "segments", "algorithm": "auto", "features": ["size", "region"] });
        let job = worker_job(&app, &train("Segments", spec).unwrap());
        assert_eq!(job["status"], "completed", "{job}");
    }

    #[test]
    fn cleaning_steps_make_a_clean_version() {
        let app = app();
        let project_id = create_project(&app);
        let file = app.data.path().join("messy.csv");
        fs::write(
            &file,
            "name,amount\n Ana ,10\nluis,\nEva,12\nAna,500\n,11\n",
        )
        .unwrap();
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let dataset = import(&app, &project_id, &file, csv);
        let steps = json!([
            { "op": "trim", "column": "name" },
            { "op": "change_case", "column": "name", "case": "lower" },
            { "op": "drop_nulls", "columns": ["name"] },
            { "op": "fill_null", "column": "amount", "strategy": "median" },
            { "op": "replace", "column": "name", "from": "eva", "to": "eve" },
            { "op": "remove_outliers", "column": "amount" }
        ]);
        let job = invoke(
            &app,
            "dataset_apply_recipe",
            json!({ "datasetId": dataset["id"], "steps": steps }),
        )
        .unwrap();
        assert_eq!(finished(&app, &job)["status"], "completed");
        // The median of 10, 12 and 500 is 12. The row with 500 is an outlier.
        assert_eq!(
            rows(&app, &dataset),
            json!([["ana", "10"], ["luis", "12"], ["eve", "12"]])
        );

        let bad = json!([{ "op": "trim", "column": "amount" }]);
        let err = invoke(
            &app,
            "dataset_preview",
            json!({ "datasetId": dataset["id"], "page": { "offset": 0, "limit": 10, "steps": bad } }),
        )
        .unwrap_err();
        assert_eq!(
            err["message"],
            "Step 1: the column `amount` is not a text column."
        );
    }

    #[test]
    fn a_recipe_can_start_again_from_the_source_version() {
        let app = app();
        let project_id = create_project(&app);
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let sales = import(&app, &project_id, &fixture("sales_small.csv"), csv);
        let versions = || {
            invoke(
                &app,
                "dataset_versions",
                json!({ "datasetId": sales["id"] }),
            )
            .unwrap()
        };
        let source = versions()[0]["id"].clone();
        for steps in [
            json!([{ "op": "limit", "rows": 3 }]),
            json!([{ "op": "limit", "rows": 4 }]),
            json!([]),
        ] {
            let job = invoke(
                &app,
                "dataset_apply_recipe",
                json!({ "datasetId": sales["id"], "baseVersionId": source, "steps": steps }),
            )
            .unwrap();
            assert_eq!(finished(&app, &job)["status"], "completed");
        }
        let list = versions();
        let counts: Vec<&Value> = (0..4).map(|i| &list[i]["row_count"]).collect();
        assert_eq!(counts, [5, 4, 3, 5]);
        assert_eq!(list[1]["parent_version_id"], source);
        assert_eq!(list[1]["opaque"], false);
    }

    #[test]
    fn a_query_on_two_tables_makes_a_new_table_that_can_be_refreshed() {
        let app = app();
        let project_id = create_project(&app);
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let sales = import(&app, &project_id, &fixture("sales_small.csv"), csv.clone());
        let path = app.data.path().join("categories.csv");
        fs::write(&path, "product,category\nCoffee,hot\nTea,hot\n").unwrap();
        let categories = import(&app, &project_id, &path, csv);
        let steps = json!([{ "op": "sql",
            "query": "SELECT c.category, SUM(d.quantity) AS units FROM data d JOIN categories c ON d.product = c.product GROUP BY c.category",
            "tables": [{ "name": "categories", "dataset_id": categories["id"] }] }]);
        let job = invoke(
            &app,
            "dataset_derive",
            json!({ "datasetId": sales["id"], "name": "Units", "steps": steps }),
        )
        .unwrap();
        let job = finished(&app, &job);
        assert_eq!(job["status"], "completed", "{job}");
        let table = json!({ "id": job["result_ref"] });
        let before = rows(&app, &table);
        assert_eq!(before[0][0], "hot");

        fs::write(&path, "product,category\nCoffee,warm\n").unwrap();
        for id in [&categories["id"], &table["id"]] {
            let job = invoke(&app, "dataset_refresh", json!({ "datasetId": id })).unwrap();
            let job = finished(&app, &job);
            assert_eq!(job["status"], "completed", "{job}");
        }
        assert_eq!(rows(&app, &table)[0][0], "warm");

        let rename = |name: &str| {
            invoke(
                &app,
                "dataset_rename",
                json!({ "datasetId": table["id"], "name": name }),
            )
        };
        rename(" Units by category ").unwrap();
        let detail = invoke(&app, "dataset_get", json!({ "datasetId": table["id"] })).unwrap();
        assert_eq!(detail["name"], "Units by category");
        assert_eq!(
            rename("Categories").unwrap_err()["code"],
            "VALIDATION_FAILED"
        );
        assert_eq!(rename("a[b]").unwrap_err()["code"], "VALIDATION_FAILED");
        // A second import of the same file gets another name.
        let again = import(
            &app,
            &project_id,
            &path,
            json!({ "delimiter": null, "hasHeader": true, "decimalComma": false, "nullValues": [] }),
        );
        assert_eq!(again["name"], "categories (2)");
    }

    #[test]
    fn join_and_union_read_other_datasets_and_pin_their_version() {
        let app = app();
        let project_id = create_project(&app);
        let csv =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let sales = import(&app, &project_id, &fixture("sales_small.csv"), csv.clone());
        let categories_file = app.data.path().join("categories.csv");
        fs::write(
            &categories_file,
            "product,category\nCoffee,hot\nTea,hot\nJuice,cold\n",
        )
        .unwrap();
        let categories = import(&app, &project_id, &categories_file, csv.clone());
        let preview = |steps: &Value| {
            invoke(
                &app,
                "dataset_preview",
                json!({ "datasetId": sales["id"], "page": { "offset": 0, "limit": 20, "steps": steps } }),
            )
        };
        let join = json!([{ "op": "join", "dataset_id": categories["id"], "how": "left",
            "on": [{ "left": "product", "right": "product" }] }]);

        let page = preview(&join).unwrap();
        assert_eq!(page["columns"][4]["name"], "category");
        let category: Vec<&Value> = page["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| &r[4])
            .collect();
        assert_eq!(
            category,
            [
                &json!("hot"),
                &json!("hot"),
                &Value::Null,
                &json!("cold"),
                &Value::Null
            ]
        );

        let union = json!([{ "op": "union", "dataset_id": sales["id"] }]);
        assert_eq!(preview(&union).unwrap()["total_rows"], 10);

        // The saved recipe names the version of the other dataset that it read.
        let job = invoke(
            &app,
            "dataset_apply_recipe",
            json!({ "datasetId": sales["id"], "steps": join }),
        )
        .unwrap();
        assert_eq!(finished(&app, &job)["status"], "completed");
        let versions = invoke(
            &app,
            "dataset_versions",
            json!({ "datasetId": sales["id"] }),
        )
        .unwrap();
        let other = invoke(
            &app,
            "dataset_versions",
            json!({ "datasetId": categories["id"] }),
        )
        .unwrap();
        assert_eq!(versions[0]["steps"][0]["version_id"], other[0]["id"]);

        let missing = json!([{ "op": "union", "dataset_id": project_id }]);
        let err = preview(&missing).unwrap_err();
        assert_eq!(err["code"], "DATASET_NOT_FOUND");
        assert_eq!(err["message"], "Step 1: the other dataset does not exist.");

        let other_project = invoke(
            &app,
            "project_create",
            json!({ "input": { "name": "Other", "description": null } }),
        )
        .unwrap();
        let elsewhere = import(
            &app,
            other_project["id"].as_str().unwrap(),
            &categories_file,
            csv,
        );
        let err = preview(&json!([{ "op": "union", "dataset_id": elsewhere["id"] }])).unwrap_err();
        assert_eq!(err["code"], "VALIDATION_FAILED");
        assert_eq!(
            err["message"],
            "Step 1: the other dataset is in another project."
        );
    }

    #[test]
    fn excel_fixtures_type_dates_and_reject_empty_sheets() {
        let app = app();
        let project_id = create_project(&app);
        let dates = import(
            &app,
            &project_id,
            &fixture("sales_dates.xlsx"),
            workbook_options("Dates"),
        );
        // The last column has dates in text. 15/02 shows that the day is first.
        assert_eq!(types(&app, &dates), ["Date", "Datetime", "Date"]);
        assert_eq!(
            rows(&app, &dates),
            json!([
                ["2026-02-01", "2026-02-01 09:00:00", "2026-02-01"],
                ["2026-02-15", "2026-02-15 10:30:00", "2026-02-15"]
            ])
        );

        let err = invoke(
            &app,
            "import_preview",
            json!({ "path": fixture("sales_empty.xlsx"), "options": workbook_options("Empty") }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "IMPORT_FAILED");
        assert_eq!(err["message"], "The sheet is empty.");
    }

    /// The performance check of spec 12.3 (`sales_large.csv`). The file is made at run time.
    /// Run it with `cargo test -p datara-desktop --release -- --ignored --nocapture`.
    #[test]
    #[ignore = "slow: a performance check, not a correctness test"]
    fn large_csv_imports_and_pages() {
        use std::fmt::Write as _;
        use std::time::Instant;

        let app = app();
        let project_id = create_project(&app);
        let path = app.data.path().join("sales_large.csv");
        // The last two columns are text that the import changes to dates and numbers.
        let mut text = String::from("id,product,quantity,price,day,total\n");
        for i in 0..1_000_000_u32 {
            let (day, month) = (i % 28 + 1, i % 12 + 1);
            write!(text, "{i},product {},{},{}.25", i % 997, i % 50, i % 1000).unwrap();
            writeln!(
                text,
                ",{day:02}/{month:02}/2025,\"{}.{:03},50\"",
                i % 90 + 1,
                i % 1000
            )
            .unwrap();
        }
        fs::write(&path, text).unwrap();

        let start = Instant::now();
        let comma =
            json!({ "delimiter": ",", "hasHeader": true, "decimalComma": false, "nullValues": [] });
        let dataset = import(&app, &project_id, &path, comma);
        println!("import of 1,000,000 rows: {:?}", start.elapsed());
        assert_eq!(dataset["row_count"], 1_000_000);
        let types: Vec<_> = ["day", "total"]
            .iter()
            .map(|name| {
                let columns = dataset["columns"].as_array().unwrap();
                let column = columns.iter().find(|c| c["name"] == *name).unwrap();
                column["data_type"].clone()
            })
            .collect();
        assert_eq!(types, ["Date", "Float64"]);

        let start = Instant::now();
        let page = invoke(
            &app,
            "dataset_preview",
            json!({ "datasetId": dataset["id"], "page": { "offset": 999_950, "limit": 50 } }),
        )
        .unwrap();
        println!("last page: {:?}", start.elapsed());
        assert_eq!(page["rows"].as_array().unwrap().len(), 50);

        // Stage 3 (spec 11.12): the profile of all columns, with an ID column of 1,000,000 values.
        let start = Instant::now();
        let args = json!({ "datasetId": dataset["id"], "versionId": null });
        let job = invoke(&app, "dataset_profile_run", args.clone()).unwrap();
        assert_eq!(finished(&app, &job)["status"], "completed");
        println!("profile: {:?}", start.elapsed());
        let profile = invoke(&app, "dataset_profile", args).unwrap();
        assert_eq!(profile["columns"][0]["distinct_count"], 1_000_000);
        assert_eq!(profile["columns"][1]["distinct_count"], 997);

        // Stage 2 (spec 11.11, criterion 9): a recipe preview takes less than 1 s, without search.
        let preview = |steps: Value| {
            let start = Instant::now();
            let page = invoke(
                &app,
                "dataset_preview",
                json!({ "datasetId": dataset["id"], "page": { "offset": 0, "limit": 50, "steps": steps } }),
            )
            .unwrap();
            (page, start.elapsed())
        };
        let (page, time) = preview(json!([
            { "op": "filter", "column": "quantity", "condition": "greater_or_equal", "value": "10" },
            { "op": "cast", "column": "price", "to": "String" },
            { "op": "sort", "column": "id", "descending": true },
            { "op": "select", "columns": ["id", "product", "price"] }
        ]));
        println!("recipe preview: {time:?}");
        assert_eq!(page["total_rows"], 800_000);
        assert!(time.as_secs_f64() < 1.0, "recipe preview took {time:?}");
        let (page, time) = preview(json!([{ "op": "aggregate", "by": ["product"],
            "aggregations": [{ "function": "count" }, { "function": "mean", "column": "price" }] }]));
        println!("aggregate preview: {time:?}");
        assert_eq!(page["total_rows"], 997);
        assert!(time.as_secs_f64() < 1.0, "aggregate preview took {time:?}");

        // Stage 4 (spec 11.13, criterion 6): the data of a chart. A bar chart sorts an aggregate,
        // and a scatter chart reads 5 000 rows of two columns.
        let chart = |steps: Value, limit: u64, sort: Value| {
            let start = Instant::now();
            invoke(
                &app,
                "dataset_preview",
                json!({ "datasetId": dataset["id"], "page": { "offset": 0, "limit": limit,
                    "sortColumn": sort, "sortDescending": true, "steps": steps } }),
            )
            .unwrap();
            start.elapsed()
        };
        let time = chart(
            json!([{ "op": "aggregate", "by": ["product"], "aggregations": [{ "function": "sum", "column": "price" }] }]),
            50,
            json!("price_sum"),
        );
        println!("bar chart data: {time:?}");
        assert!(time.as_secs_f64() < 1.0, "bar chart data took {time:?}");
        let time = chart(
            json!([{ "op": "select", "columns": ["price", "quantity"] }]),
            5000,
            Value::Null,
        );
        println!("scatter chart data: {time:?}");
        assert!(time.as_secs_f64() < 1.0, "scatter chart data took {time:?}");
        let sql = "SELECT product, SUM(price) AS total FROM data GROUP BY product";
        let time = chart(json!([{ "op": "sql", "query": sql }]), 50, Value::Null);
        println!("SQL step preview: {time:?}");
        assert!(time.as_secs_f64() < 1.0, "the SQL step took {time:?}");

        if invoke(&app, "statistics_status", json!({})).unwrap()["available"] == true {
            let start = Instant::now();
            let test = json!({ "test": "regression", "target": "price", "features": ["quantity"] });
            let job = invoke(
                &app,
                "statistics_run",
                json!({ "datasetId": dataset["id"], "versionId": null, "steps": [], "test": test }),
            )
            .unwrap();
            let done = (0..600).find_map(|_| {
                let job = invoke(&app, "job_get", json!({ "jobId": job["id"] })).unwrap();
                let done = ["completed", "failed"].contains(&job["status"].as_str().unwrap());
                std::thread::sleep(Duration::from_millis(if done { 0 } else { 100 }));
                done.then_some(job)
            });
            assert_eq!(done.unwrap()["status"], "completed");
            println!(
                "regression of 1 000 000 rows (with uv sync): {:?}",
                start.elapsed()
            );
        }

        let start = Instant::now();
        let filter =
            json!([{ "op": "filter", "column": "quantity", "condition": "less", "value": "5" }]);
        let job = invoke(
            &app,
            "dataset_apply_recipe",
            json!({ "datasetId": dataset["id"], "steps": filter }),
        )
        .unwrap();
        assert_eq!(finished(&app, &job)["status"], "completed");
        println!("apply recipe: {:?}", start.elapsed());

        let start = Instant::now();
        let csv = app.data.path().join("export.csv");
        let job = invoke(
            &app,
            "dataset_export",
            json!({ "datasetId": dataset["id"], "versionId": null, "format": "csv", "path": csv }),
        )
        .unwrap();
        assert_eq!(finished(&app, &job)["status"], "completed");
        println!("export 100,000 rows to CSV: {:?}", start.elapsed());
        assert_eq!(fs::read_to_string(&csv).unwrap().lines().count(), 100_001);
    }
}
