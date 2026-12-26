//! The notebook: cells of Python and SQL on the tables of a project
//! (`docs/specifications/professional-evolution.md`, stage 17).

use std::collections::BTreeMap;
use std::future::Future;
use std::path::{Path, PathBuf};

use datara_shared::ids::ProjectId;
use serde::{Deserialize, Serialize};

use crate::error::DomainError;
use crate::import::ColumnInfo;

/// The maximum number of characters in a cell.
pub const MAX_CELL_CHARS: usize = 200_000;

/// The work that the Python process does for one cell.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CellWork {
    /// Runs Python code.
    Code(String),
    /// Reads a Parquet file into a variable.
    Load { path: PathBuf, variable: String },
    /// Saves a variable as a table of the project.
    Save { variable: String, name: String },
}

/// A variable of the Python process.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Variable {
    pub name: String,
    /// The Python type, for example `DataFrame`.
    pub kind: String,
    /// The size or the value.
    pub detail: String,
    /// `true` if the user can save it as a table.
    pub table: bool,
    pub columns: Vec<String>,
}

/// A file that the code saved as a table of the project.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SavedTable {
    pub name: String,
    pub path: PathBuf,
}

/// The result of a model that the code logged with `log_model`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LoggedModel {
    pub name: String,
    /// The name of the score.
    pub metric: String,
    /// The score of the validation.
    pub score: f64,
    pub train: Option<f64>,
    pub test: Option<f64>,
    pub lower_is_better: bool,
    /// The column that the model predicts.
    pub target: String,
    /// The number of columns that the model uses.
    pub columns: Option<u32>,
    pub settings: Vec<(String, String)>,
}

/// The end of a cell.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CellResult {
    /// `false` if the code gave an error. An output tells it.
    pub ok: bool,
    pub milliseconds: u64,
    pub variables: Vec<Variable>,
    pub saved: Vec<SavedTable>,
    #[serde(default)]
    pub logged: Vec<LoggedModel>,
}

/// The Python process of a project.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NotebookState {
    /// `true` while a cell runs.
    pub running: bool,
    pub variables: Vec<Variable>,
}

/// The versions for a project with its own Python.
pub const PYTHON_VERSIONS: [&str; 3] = ["3.12", "3.13", "3.14"];

/// The packages of the notebooks of a project.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Packages {
    /// The version, if the project has its own Python.
    pub python: Option<String>,
    /// The packages that the user installed, with their versions and without their dependencies.
    pub packages: Vec<String>,
}

/// One output of a cell.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum CellOutput {
    /// A part of the text of `print`. `stream` is `stdout` or `stderr`.
    Text { stream: String, text: String },
    /// The first rows of a table. A `None` cell is a blank.
    Table {
        columns: Vec<ColumnInfo>,
        rows: Vec<Vec<Option<String>>>,
        total_rows: u64,
        total_columns: u64,
    },
    /// A PNG image in Base64.
    Image { data: String },
    /// An error of the code. `line` is the line of the cell.
    Error {
        name: String,
        message: String,
        line: Option<u32>,
        trace: String,
    },
}

/// Gets each output while the cell runs.
pub type OnOutput<'a> = &'a (dyn Fn(CellOutput) + Send + Sync);

/// Runs the cells. Each project has its own process, which keeps the variables.
pub trait NotebookEngine: Send + Sync {
    /// Runs a cell after the cells that wait. It starts the process if there is none. `folder` is
    /// the working folder, and `tables` has the files that `table()` reads.
    fn run(
        &self,
        project_id: ProjectId,
        folder: &Path,
        tables: &BTreeMap<String, PathBuf>,
        work: &CellWork,
        on_output: OnOutput<'_>,
    ) -> impl Future<Output = Result<CellResult, DomainError>> + Send;

    /// Stops the cell that runs. The variables stay.
    fn interrupt(&self, project_id: ProjectId) -> impl Future<Output = ()> + Send;

    /// Stops the process. The variables are lost.
    fn stop(&self, project_id: ProjectId) -> impl Future<Output = ()> + Send;

    /// `None` if the project has no process.
    fn state(&self, project_id: ProjectId) -> impl Future<Output = Option<NotebookState>> + Send;

    fn packages(&self, project_id: ProjectId) -> impl Future<Output = Packages> + Send;

    /// Installs a package of PyPI for the notebooks only. A project with its own Python gets the
    /// package alone.
    fn install(
        &self,
        project_id: ProjectId,
        package: &str,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;

    /// Makes a Python of this version for one project, or goes back to the Python of all the
    /// projects with `None`. It stops the process.
    fn set_python(
        &self,
        project_id: ProjectId,
        version: Option<&str>,
    ) -> impl Future<Output = Result<(), DomainError>> + Send;
}
