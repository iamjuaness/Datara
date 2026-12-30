//! The tools of the assistant. Each one runs the command that the window uses for the same work.
//! `tools.json` describes them to the assistant.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use datara_application::datasets::{DERIVE_OPERATION, EXPORT_OPERATION, PROFILE_OPERATION};
use datara_application::imports::IMPORT_OPERATION;
use datara_application::models::TRAIN_OPERATION;
use datara_application::notebook::Cell;
use datara_application::statistics::TEST_OPERATION;
use datara_domain::dataset::ExportFormat;
use datara_domain::dataset::transform::{FillStrategy, SqlTable, Step};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::import::Area;
use datara_domain::job::{Job, JobStatus};
use datara_domain::model::{ModelSpec, PredictOptions};
use datara_domain::notebook::CellOutput;
use datara_domain::project::Project;
use datara_domain::statistics::StatTest;
use datara_shared::ids::{DatasetId, JobId, ModelId, ProjectId};
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use super::{Action, Answer, Content};
use crate::commands::datasets::{self, Datasets, PageDto, PageRequestDto};
use crate::commands::flow;
use crate::commands::imports::{self, ColumnDto, ImportOptionsDto};
use crate::commands::jobs::Jobs;
use crate::commands::models::{self, ModelDto, Models};
use crate::commands::notebook::Notebooks;
use crate::commands::projects::{self, ProjectInputDto, Projects};
use crate::commands::statistics::{self, AnalysisDto, Statistics};
use crate::error::IpcError;

/// The time that a call waits for a job. Some assistants stop a call after one minute.
const WAIT: Duration = Duration::from_secs(45);

const CHECK_JOB: Duration = Duration::from_millis(100);

const USUAL_ROWS: u32 = 50;
const MAX_ROWS: u32 = 200;

/// The maximum number of characters of one text of a cell.
const MAX_TEXT: usize = 50_000;

/// The texts that mean a blank. Keep in sync with `ImportDialog.tsx`.
const NULL_VALUES: [&str; 9] = [
    "NA", "N/A", "NaN", "nan", "null", "NULL", "None", "#N/A", "?",
];

/// The frequent values of each column in a description.
const TOP_VALUES: usize = 8;

/// A call of a tool. Keep in sync with `tools.json`: a test compares them.
#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "tool",
    content = "arguments",
    rename_all = "snake_case",
    deny_unknown_fields
)]
pub(super) enum Tool {
    ListProjects {},
    CreateProject {
        name: String,
        description: Option<String>,
    },
    ImportFile {
        project_id: ProjectId,
        path: PathBuf,
        #[serde(default)]
        parts: Vec<String>,
    },
    ListTables {
        project_id: ProjectId,
    },
    DescribeTable {
        table_id: DatasetId,
    },
    ReadRows {
        table_id: DatasetId,
        #[serde(default)]
        offset: u64,
        limit: Option<u32>,
        search: Option<String>,
    },
    RunSql {
        project_id: ProjectId,
        query: String,
        limit: Option<u32>,
    },
    ApplySteps {
        table_id: DatasetId,
        steps: Vec<Step>,
        new_table: Option<String>,
    },
    RunTest {
        table_id: DatasetId,
        test: StatTest,
        expectation: Option<String>,
    },
    TrainModel {
        table_id: DatasetId,
        name: String,
        spec: ModelSpec,
    },
    ListModels {
        project_id: ProjectId,
    },
    PredictTable {
        model_id: ModelId,
        table_id: DatasetId,
    },
    RunPython {
        project_id: ProjectId,
        code: String,
    },
    ExportTable {
        table_id: DatasetId,
        path: PathBuf,
    },
    GetJob {
        job_id: JobId,
    },
}

impl Tool {
    /// The part of the call that tells the user what the assistant asked for.
    pub(super) fn detail(&self) -> Option<String> {
        match self {
            Self::ImportFile { path, .. } | Self::ExportTable { path, .. } => {
                Some(path.display().to_string())
            }
            Self::RunSql { query: text, .. } | Self::RunPython { code: text, .. } => {
                Some(text.clone())
            }
            Self::ApplySteps { steps, .. } => serde_json::to_string(steps).ok(),
            Self::RunTest { test, .. } => Some(test.title()),
            Self::TrainModel { name, .. } => Some(name.clone()),
            Self::ReadRows { search, .. } => search.clone(),
            _ => None,
        }
    }

    /// What the user reads in the list of actions. `table` is the name of the table of the call.
    fn text(&self, table: &str) -> String {
        match self {
            Self::ListProjects {} => "Read the list of projects".to_owned(),
            Self::CreateProject { name, .. } => format!("Make the project {name}"),
            Self::ImportFile { .. } => "Import a file".to_owned(),
            Self::ListTables { .. } => "Read the list of tables".to_owned(),
            Self::DescribeTable { .. } => format!("Read the profile of {table}"),
            Self::ReadRows { .. } => format!("Read rows of {table}"),
            Self::RunSql { .. } => "Run a SQL query".to_owned(),
            Self::ApplySteps {
                new_table: Some(name),
                ..
            } => format!("Make the table {name} from {table}"),
            Self::ApplySteps { .. } => format!("Change {table}"),
            Self::RunTest { .. } => format!("Run a test on {table}"),
            Self::TrainModel { .. } => format!("Train a model with {table}"),
            Self::ListModels { .. } => "Read the list of models".to_owned(),
            Self::PredictTable { .. } => format!("Add predictions to {table}"),
            Self::RunPython { .. } => "Run Python code".to_owned(),
            Self::ExportTable { .. } => format!("Export {table}"),
            Self::GetJob { .. } => "Wait for a job".to_owned(),
        }
    }

    /// `true` if the answer has only the structure of the tables, for a private project.
    fn only_structure(&self) -> bool {
        matches!(
            self,
            Self::ImportFile { .. }
                | Self::ListTables { .. }
                | Self::DescribeTable { .. }
                | Self::GetJob { .. }
        )
    }
}

fn invalid(message: &str) -> IpcError {
    DomainError::new(ErrorCode::ValidationFailed, message).into()
}

fn private_project() -> IpcError {
    invalid(
        "This project is private, so an assistant gets only the names and the types of its \
         columns. The user can do this work in Datara.",
    )
}

/// The project of a call, and the name of its table.
async fn place<R: Runtime>(
    app: &AppHandle<R>,
    tool: &Tool,
) -> Result<Option<(Project, String)>, IpcError> {
    let (project_id, table) = match tool {
        Tool::ListProjects {} | Tool::CreateProject { .. } => return Ok(None),
        Tool::ImportFile { project_id, .. }
        | Tool::ListTables { project_id }
        | Tool::RunSql { project_id, .. }
        | Tool::ListModels { project_id }
        | Tool::RunPython { project_id, .. } => (*project_id, String::new()),
        Tool::DescribeTable { table_id }
        | Tool::ReadRows { table_id, .. }
        | Tool::ApplySteps { table_id, .. }
        | Tool::RunTest { table_id, .. }
        | Tool::TrainModel { table_id, .. }
        | Tool::PredictTable { table_id, .. }
        | Tool::ExportTable { table_id, .. } => {
            let table = app.state::<Datasets>().get(*table_id).await?.dataset;
            (table.project_id, table.name)
        }
        Tool::GetJob { job_id } => {
            let job = app.state::<Jobs>().get(*job_id).await?;
            (job.project_id, String::new())
        }
    };
    let project = app.state::<Projects>().get(project_id).await?;
    Ok(Some((project, table)))
}

/// Runs a call. It writes in `action` what the user reads in the list of actions.
pub(super) async fn run<R: Runtime>(
    app: &AppHandle<R>,
    tool: Tool,
    python: bool,
    action: &mut Action,
) -> Result<Answer, IpcError> {
    action.text = tool.text("a table");
    let place = place(app, &tool).await?;
    if let Some((project, table)) = &place {
        action.project_id = Some(project.id);
        action.project = Some(project.name.as_str().to_owned());
        action.text = tool.text(table);
    }
    let private = place.is_some_and(|(project, _)| project.private);
    if private && !tool.only_structure() {
        return Err(private_project());
    }
    let deadline = Instant::now() + WAIT;
    let wait = Wait {
        app,
        private,
        deadline,
    };
    let value = match tool {
        Tool::ListProjects {} => json!(projects::project_list(app.state()).await?),
        Tool::CreateProject { name, description } => {
            let input = ProjectInputDto {
                name,
                description,
                private: false,
            };
            json!(projects::project_create(app.state(), input).await?)
        }
        Tool::ImportFile {
            project_id,
            path,
            parts,
        } => import(&wait, project_id, path, parts).await?,
        Tool::ListTables { project_id } => {
            let mut tables = Vec::new();
            for dataset in app.state::<Datasets>().list(project_id).await? {
                tables.push(wait.table(dataset.id).await?);
            }
            json!(tables)
        }
        Tool::DescribeTable { table_id } if private => wait.table(table_id).await?,
        Tool::DescribeTable { table_id } => {
            let profile = datasets::dataset_profile(app.state(), table_id, None).await?;
            if profile.is_some() {
                wait.description(table_id).await?
            } else {
                let job =
                    datasets::dataset_profile_run(app.state(), app.state(), table_id, None).await?;
                wait.result(&job.id).await?
            }
        }
        Tool::ReadRows {
            table_id,
            offset,
            limit,
            search,
        } => {
            let page = page(offset, limit, search, Vec::new());
            json!(datasets::dataset_preview(app.state(), table_id, page).await?)
        }
        Tool::RunSql {
            project_id,
            query,
            limit,
        } => json!(sql(app, project_id, query, limit).await?),
        Tool::ApplySteps {
            table_id,
            steps,
            new_table: Some(name),
        } => {
            let steps = rounded(steps);
            let job =
                datasets::dataset_derive(app.state(), app.state(), table_id, name, steps).await?;
            wait.result(&job.id).await?
        }
        Tool::ApplySteps {
            table_id, steps, ..
        } => {
            let steps = rounded(steps);
            let job =
                datasets::dataset_apply_recipe(app.state(), app.state(), table_id, None, steps)
                    .await?;
            wait.result(&job.id).await?
        }
        Tool::RunTest {
            table_id,
            test,
            expectation,
        } => {
            let job = statistics::statistics_run(
                app.state(),
                app.state(),
                table_id,
                None,
                Vec::new(),
                test,
                expectation,
            )
            .await?;
            wait.result(&job.id).await?
        }
        Tool::TrainModel {
            table_id,
            name,
            spec,
        } => {
            let job = models::model_train(
                app.state(),
                app.state(),
                table_id,
                None,
                Vec::new(),
                name,
                spec,
            )
            .await?;
            wait.result(&job.id).await?
        }
        Tool::ListModels { project_id } => {
            let models = models::model_list(app.state(), project_id).await?;
            models.into_iter().map(model).collect()
        }
        Tool::PredictTable { model_id, table_id } => {
            let options = PredictOptions::default();
            let job = models::model_predict(
                app.state(),
                app.state(),
                model_id,
                table_id,
                None,
                Vec::new(),
                options,
            )
            .await?;
            wait.result(&job.id).await?
        }
        Tool::RunPython { .. } if !python => {
            return Err(invalid(
                "The user does not let an assistant run Python code. Ask the user to turn on \
                 \"Let it run Python code\" in the Settings of Datara.",
            ));
        }
        Tool::RunPython { project_id, code } => return cell(&wait, project_id, code).await,
        Tool::ExportTable { table_id, path } => {
            let job = export(app, table_id, &path).await?;
            wait.result(&job).await?
        }
        Tool::GetJob { job_id } => wait.result(&job_id.to_string()).await?,
    };
    Ok(value.into())
}

/// Waits for the jobs of a call, and reads their results.
struct Wait<'a, R: Runtime> {
    app: &'a AppHandle<R>,
    private: bool,
    deadline: Instant,
}

impl<R: Runtime> Wait<'_, R> {
    /// Waits for the end of a job. `None` if it needs more time than the call has.
    async fn job(&self, id: &str) -> Result<Option<Job>, IpcError> {
        let id: JobId = serde_json::from_value(json!(id))
            .map_err(|_| invalid("The identifier of the job is not correct."))?;
        loop {
            let job = self.app.state::<Jobs>().get(id).await?;
            match job.status {
                JobStatus::Completed => return Ok(Some(job)),
                JobStatus::Failed | JobStatus::Cancelled => {
                    // The cause can have a value of the data.
                    let cause = job.message.filter(|_| !self.private);
                    return Err(invalid(cause.as_deref().unwrap_or("The job stopped.")));
                }
                _ if Instant::now() > self.deadline => return Ok(None),
                _ => tokio::time::sleep(CHECK_JOB).await,
            }
        }
    }

    /// The result of a job, in the form that the tool of the job promises.
    async fn result(&self, id: &str) -> Result<Value, IpcError> {
        let Some(job) = self.job(id).await? else {
            return Ok(json!({
                "job_id": id,
                "status": "running",
                "next": "The job continues in Datara. Call get_job with this job_id.",
            }));
        };
        if self.private && job.operation != IMPORT_OPERATION {
            return Err(private_project());
        }
        let result = job.result_ref.unwrap_or_default();
        match job.operation.as_str() {
            IMPORT_OPERATION | DERIVE_OPERATION => match serde_json::from_value(json!(result)) {
                Ok(table_id) => self.table(table_id).await,
                Err(_) => Err(invalid("The result of the job is not a table.")),
            },
            EXPORT_OPERATION => Ok(json!({ "status": "completed", "file": job.label })),
            TRAIN_OPERATION => {
                let models = self.app.state::<Models>().list(job.project_id).await?;
                let trained = models.into_iter().find(|m| m.id.to_string() == result);
                let trained = trained.ok_or_else(|| invalid("The model is not there."))?;
                Ok(model(trained.into()))
            }
            TEST_OPERATION => self.analysis(job.project_id, &result).await,
            operation => {
                // The other jobs give a version of a table.
                for dataset in self.app.state::<Datasets>().list(job.project_id).await? {
                    let detail = self.app.state::<Datasets>().get(dataset.id).await?;
                    if detail.version.id.to_string() == result {
                        return if operation == PROFILE_OPERATION {
                            self.description(dataset.id).await
                        } else {
                            self.table(dataset.id).await
                        };
                    }
                }
                Ok(json!({ "status": "completed" }))
            }
        }
    }

    async fn analysis(&self, project_id: ProjectId, id: &str) -> Result<Value, IpcError> {
        for dataset in self.app.state::<Datasets>().list(project_id).await? {
            let analyses = self.app.state::<Statistics>().list(dataset.id).await?;
            if let Some(found) = analyses.into_iter().find(|a| a.id.to_string() == id) {
                let found = AnalysisDto::from(found);
                return Ok(json!({ "title": found.title, "result": found.result }));
            }
        }
        Err(invalid("The analysis is not there."))
    }

    /// The structure of a table. A private project gives no number of rows.
    async fn table(&self, id: DatasetId) -> Result<Value, IpcError> {
        let detail = self.app.state::<Datasets>().get(id).await?;
        let columns: Vec<ColumnDto> = detail.columns.into_iter().map(ColumnDto::from).collect();
        let mut table = json!({
            "table_id": detail.dataset.id,
            "name": detail.dataset.name,
            "columns": columns,
        });
        if self.private {
            table["note"] = json!("The project is private, so you get only the structure.");
        } else {
            table["rows"] = json!(detail.dataset.row_count);
            table["version"] = json!(detail.version.version_number);
        }
        Ok(table)
    }

    /// The profile of a table without the histograms, which are only for the charts of the window.
    async fn description(&self, id: DatasetId) -> Result<Value, IpcError> {
        let profile = datasets::dataset_profile(self.app.state(), id, None).await?;
        let catalog = datasets::dataset_catalog(self.app.state(), id).await?;
        let mut table = self.table(id).await?;
        let mut profile = json!(profile);
        for column in profile["columns"].as_array_mut().into_iter().flatten() {
            if let Some(column) = column.as_object_mut() {
                column.remove("histogram");
            }
            if let Some(values) = column["top_values"].as_array_mut() {
                values.truncate(TOP_VALUES);
            }
        }
        table["columns"] = profile["columns"].take();
        table["duplicate_rows"] = profile["duplicate_rows"].take();
        table["correlations"] = profile["correlations"].take();
        table["problems"] = profile["issues"].take();
        table["dictionary"] = json!(catalog);
        Ok(table)
    }
}

/// The assistant does not send a fraction to a whole-number column: a mean of 3.99 is 4, not 3.
/// The engine ignores `round` for the other columns.
fn rounded(mut steps: Vec<Step>) -> Vec<Step> {
    for step in &mut steps {
        if let Step::FillNull {
            strategy: FillStrategy::Mean | FillStrategy::Median,
            round,
            ..
        } = step
        {
            *round = true;
        }
    }
    steps
}

fn page(
    offset: u64,
    limit: Option<u32>,
    search: Option<String>,
    steps: Vec<Step>,
) -> PageRequestDto {
    PageRequestDto {
        offset,
        limit: limit.unwrap_or(USUAL_ROWS).clamp(1, MAX_ROWS),
        sort_column: None,
        sort_descending: false,
        search,
        steps,
        version_id: None,
    }
}

/// Runs a query on the tables that it names, like the SQL view.
async fn sql<R: Runtime>(
    app: &AppHandle<R>,
    project_id: ProjectId,
    query: String,
    limit: Option<u32>,
) -> Result<PageDto, IpcError> {
    let text = query.to_lowercase();
    let datasets = app.state::<Datasets>().list(project_id).await?;
    let tables: Vec<SqlTable> = datasets
        .into_iter()
        .filter(|d| text.contains(&d.name.to_lowercase()))
        .map(|d| SqlTable {
            name: d.name,
            dataset_id: d.id,
            version_id: None,
        })
        .collect();
    let first = tables
        .first()
        .map(|t| t.dataset_id)
        .ok_or_else(|| invalid("The query must name a table of the project. See list_tables."))?;
    let page = page(0, limit, None, vec![Step::Sql { query, tables }]);
    datasets::dataset_preview(app.state(), first, page).await
}

/// The parts of a model that help to select and to explain it. The others are for the charts.
fn model(model: ModelDto) -> Value {
    let mut result = json!(model.result);
    if let Some(report) = result["report"].as_object_mut() {
        for key in ["points", "curve", "inputs", "test_rows"] {
            report.remove(key);
        }
        // The conclusion of a chart is a text, and its points are for the window.
        let charts = report.get_mut("charts").and_then(Value::as_array_mut);
        for chart in charts.into_iter().flatten() {
            if let Some(chart) = chart.as_object_mut() {
                chart.retain(|key, _| key == "title" || key == "conclusion");
            }
        }
    }
    json!({ "model_id": model.id, "name": model.name, "spec": model.spec, "result": result })
}

fn options(sheet_name: Option<String>, area: Option<Area>) -> ImportOptionsDto {
    ImportOptionsDto {
        delimiter: None,
        has_header: true,
        decimal_comma: false,
        null_values: NULL_VALUES.map(str::to_owned).to_vec(),
        sheet_name,
        area,
        address: None,
    }
}

/// Imports a file, or the `parts` of a ZIP file, a workbook or a database. Without `parts`, a file
/// with many parts gives their names.
async fn import<R: Runtime>(
    wait: &Wait<'_, R>,
    project_id: ProjectId,
    path: PathBuf,
    parts: Vec<String>,
) -> Result<Value, IpcError> {
    let app = wait.app;
    let is_zip = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("zip"));
    let names = if is_zip {
        let files = imports::import_zip_files(app.state(), path.clone()).await?;
        files.into_iter().map(|f| f.name).collect()
    } else {
        // A file without sheets gives an error here.
        let sheets = imports::import_list_sheets(app.state(), path.clone()).await;
        sheets.unwrap_or_default()
    };
    if parts.is_empty() && names.len() > 1 {
        return Ok(json!({
            "parts": names,
            "next": "Nothing is imported yet. Call import_file again with the `parts` to import.",
        }));
    }
    let parts = if parts.is_empty() { names } else { parts };
    let files: Vec<(PathBuf, Option<String>)> = if is_zip {
        let paths = imports::import_unzip(app.state(), project_id, path, parts).await?;
        paths.into_iter().map(|p| (p, None)).collect()
    } else if parts.is_empty() {
        vec![(path, None)]
    } else {
        let sheets = parts.into_iter();
        sheets.map(|s| (path.clone(), Some(s))).collect()
    };
    let mut jobs = Vec::new();
    for (path, sheet) in files {
        // Only a text file or a workbook has a layout.
        let layout =
            imports::import_layout(app.state(), path.clone(), options(sheet.clone(), None));
        let area = layout.await.ok().filter(|l| !l.clean);
        let area = area.and_then(|l| l.tables.into_iter().next());
        let options = options(sheet, area);
        let job =
            imports::import_dataset(app.state(), app.state(), project_id, path, options).await?;
        jobs.push(job.id);
    }
    let mut tables = Vec::new();
    for job in jobs {
        tables.push(wait.result(&job).await?);
    }
    Ok(json!({ "tables": tables }))
}

/// Starts the export of a table to a new file, and gives the identifier of the job.
async fn export<R: Runtime>(
    app: &AppHandle<R>,
    table_id: DatasetId,
    path: &Path,
) -> Result<String, IpcError> {
    let extension = path.extension().unwrap_or_default();
    let format = [ExportFormat::Csv, ExportFormat::Parquet, ExportFormat::Xlsx]
        .into_iter()
        .find(|f| extension.eq_ignore_ascii_case(f.extension()))
        .ok_or_else(|| invalid("The name of the file must end with .csv, .parquet or .xlsx."))?;
    if path.exists() {
        return Err(invalid("This file exists. Select another name."));
    }
    let path = path.display().to_string();
    let job =
        datasets::dataset_export(app.state(), app.state(), table_id, None, format, path).await?;
    Ok(job.id)
}

/// Runs a cell of Python, and saves the tables that it made. The window adds the cell to the notebook
/// if the project is open.
///
/// shortcut: the cell of a project that is not open is only in the list of actions. Write the notebook
/// document here if the user needs to keep it.
async fn cell<R: Runtime>(
    wait: &Wait<'_, R>,
    project_id: ProjectId,
    code: String,
) -> Result<Answer, IpcError> {
    let app = wait.app;
    let outputs = Mutex::new(Vec::new());
    let source = code.clone();
    let notebooks = app.state::<Notebooks>();
    let result = notebooks
        .run(project_id, Cell::Python { code }, &|output| {
            let mut outputs = outputs.lock().unwrap_or_else(PoisonError::into_inner);
            outputs.push(output);
        })
        .await?;
    let mut outputs = outputs.into_inner().unwrap_or_else(PoisonError::into_inner);
    for table in result.saved {
        publish(wait, project_id, &table.path).await?;
        outputs.push(CellOutput::Text {
            stream: "stdout".to_owned(),
            text: format!("The table {} is in the project.\n", table.name),
        });
    }
    let event = json!({
        "project_id": project_id,
        "source": source,
        "ok": result.ok,
        "milliseconds": result.milliseconds,
        "outputs": outputs,
    });
    if let Err(err) = app.emit("assistant:cell", event) {
        tracing::warn!(%err, "an event could not be sent");
    }
    Ok(Answer {
        content: contents(outputs),
        is_error: !result.ok,
    })
}

/// Makes a table from a file that the code saved. If the project has the table, a refresh reads the
/// file again. Keep in sync with `publish` in `features/notebook/api.ts`.
async fn publish<R: Runtime>(
    wait: &Wait<'_, R>,
    project_id: ProjectId,
    path: &Path,
) -> Result<(), IpcError> {
    let app = wait.app;
    let file = path.display().to_string();
    for dataset in app.state::<Datasets>().list(project_id).await? {
        let detail = app.state::<Datasets>().get(dataset.id).await?;
        if detail.source.original_path.as_deref() == Some(file.as_str()) {
            let job =
                flow::dataset_refresh(app.state(), app.state(), app.state(), dataset.id, None);
            wait.job(&job.await?.id).await?;
            return Ok(());
        }
    }
    let options = options(None, None);
    let job = imports::import_dataset(app.state(), app.state(), project_id, path.into(), options);
    wait.job(&job.await?.id).await?;
    Ok(())
}

/// The outputs of a cell in the form of MCP. The parts of a text become one.
fn contents(outputs: Vec<CellOutput>) -> Vec<Content> {
    let mut contents = vec![Content::Text {
        text: String::new(),
    }];
    for output in outputs {
        let part = match output {
            CellOutput::Image { data } => {
                contents.push(Content::Image {
                    data,
                    mime_type: "image/png".to_owned(),
                });
                continue;
            }
            CellOutput::Text { text, .. } => text,
            CellOutput::Error { trace, .. } if !trace.is_empty() => trace,
            CellOutput::Error { name, message, .. } => format!("{name}: {message}"),
            table @ CellOutput::Table { .. } => format!("{}\n", json!(table)),
        };
        match contents.last_mut() {
            Some(Content::Text { text }) => text.push_str(&part),
            _ => contents.push(Content::Text { text: part }),
        }
    }
    for content in &mut contents {
        if let Content::Text { text } = content
            && let Some((end, _)) = text.char_indices().nth(MAX_TEXT)
        {
            text.truncate(end);
            text.push_str("\n(Datara removed the end of this text.)");
        }
    }
    if contents.len() == 1
        && contents[0]
            == (Content::Text {
                text: String::new(),
            })
    {
        return vec![Content::Text {
            text: "The code ran. It has no output.".to_owned(),
        }];
    }
    contents.retain(|c| {
        *c != Content::Text {
            text: String::new(),
        }
    });
    contents
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mean_or_median_fill_of_the_assistant_rounds() {
        let steps: Vec<Step> = serde_json::from_value(json!([
            {"op": "fill_null", "column": "a", "strategy": "mean"},
            {"op": "fill_null", "column": "a", "strategy": "mode"},
        ]))
        .unwrap();
        let steps = serde_json::to_value(rounded(steps)).unwrap();
        assert_eq!(steps[0]["round"], true);
        assert_eq!(steps[1].get("round"), None);
    }

    /// The examples of `tools.json` are the only description of the steps and the tests that the
    /// assistant has, so each one must be a call that Datara reads.
    #[test]
    fn the_examples_of_the_tools_are_correct_calls() {
        let id = "019b2c4e-0000-7000-8000-000000000001";
        for tool in super::super::mcp::tools() {
            let (name, schema) = (&tool["name"], &tool["inputSchema"]);
            let mut arguments = json!({});
            let mut others = Vec::new();
            for (key, property) in schema["properties"].as_object().unwrap() {
                let examples = property["examples"].as_array().cloned();
                let examples = examples.unwrap_or_else(|| {
                    assert!(key.ends_with("_id"), "{name} {key} needs an example");
                    vec![json!(id)]
                });
                arguments[key] = examples[0].clone();
                others.extend(examples.into_iter().skip(1).map(|e| (key.clone(), e)));
            }
            let read = |arguments: &Value| {
                let call = json!({ "tool": name, "arguments": arguments });
                serde_json::from_value::<Tool>(call).unwrap_or_else(|e| panic!("{name}: {e}"));
            };
            read(&arguments);
            for (key, example) in others {
                let mut arguments = arguments.clone();
                arguments[&key] = example;
                read(&arguments);
            }
            // The names of the required arguments are correct too.
            let mut required = json!({});
            for key in schema["required"].as_array().into_iter().flatten() {
                required[key.as_str().unwrap()] = arguments[key.as_str().unwrap()].clone();
            }
            read(&required);
        }
        let unknown = json!({ "tool": "read_rows", "arguments": { "table_id": id, "rows": 5 } });
        assert!(serde_json::from_value::<Tool>(unknown).is_err());
    }

    #[test]
    fn the_outputs_of_a_cell_become_texts_and_images() {
        let text = |text: &str| CellOutput::Text {
            stream: "stdout".into(),
            text: text.into(),
        };
        let image = CellOutput::Image {
            data: "aGk=".into(),
        };
        let found = contents(vec![text("a"), text("b\n"), image, text("c")]);
        let found = serde_json::to_value(found).unwrap();
        assert_eq!(
            found,
            json!([
                { "type": "text", "text": "ab\n" },
                { "type": "image", "data": "aGk=", "mimeType": "image/png" },
                { "type": "text", "text": "c" },
            ])
        );
        assert_eq!(contents(vec![]).len(), 1);
        let long = contents(vec![text(&"é".repeat(MAX_TEXT + 1))]);
        assert!(matches!(&long[0], Content::Text { text } if text.ends_with("this text.)")));
    }
}
