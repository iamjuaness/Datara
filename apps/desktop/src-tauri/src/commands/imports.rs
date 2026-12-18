//! Import commands: `import_list_sheets`, `import_preview`, `import_dataset`.

use std::path::PathBuf;

use datara_application::imports::{ImportInput, ImportService};
use datara_domain::import::{ColumnInfo, TablePreview};
use datara_infrastructure::polars::PolarsTabularReader;
use datara_shared::ids::ProjectId;
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::{SqliteDatasetRepository, SqliteProjectRepository};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::datasets::DatasetDto;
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

#[tauri::command]
pub async fn import_dataset(
    imports: State<'_, Imports>,
    project_id: ProjectId,
    path: PathBuf,
    options: ImportOptionsDto,
) -> Result<DatasetDto, IpcError> {
    Ok(imports
        .import(project_id, &path, &options.into())
        .await?
        .into())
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
    use crate::commands::datasets::{self, Datasets};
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
            .manage(Datasets::new(
                SqliteDatasetRepository::new(pool.clone()),
                storage.clone(),
            ))
            .manage(Projects::new(SqliteProjectRepository::new(pool), storage))
            .invoke_handler(tauri::generate_handler![
                projects::project_create,
                import_list_sheets,
                import_preview,
                import_dataset,
                datasets::dataset_list,
                datasets::dataset_get,
                datasets::dataset_delete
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
            "import_preview",
            json!({ "path": csv, "options": options() }),
        )
        .unwrap();
        assert_eq!(preview["columns"][1]["data_type"], "Float64");
        assert_eq!(preview["rows"][1], json!(["Té", null]));

        let dataset = invoke(
            &app,
            "import_dataset",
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

        let dataset = invoke(
            &app,
            "import_dataset",
            json!({ "projectId": project_id, "path": xlsx, "options": options }),
        )
        .unwrap();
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
        let err = invoke(
            &app,
            "import_dataset",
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
            "import_dataset",
            json!({ "projectId": ProjectId::new(), "path": bad, "options": options() }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "PROJECT_NOT_FOUND");
    }
}
