//! Notebook use cases: run a cell on the current tables of a project, and install a package
//! (`docs/specifications/professional-evolution.md`, stage 17).

use std::collections::BTreeMap;
use std::path::PathBuf;

use datara_domain::dataset::transform::Step;
use datara_domain::dataset::{DatasetReader, DatasetRepository};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::notebook::{
    CellResult, CellWork, MAX_CELL_CHARS, NotebookEngine, NotebookState, OnOutput, PYTHON_VERSIONS,
    Packages,
};
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId};

use crate::datasets::DatasetService;

/// A cell that the user runs.
#[derive(Debug, Clone, PartialEq)]
pub enum Cell {
    Python {
        code: String,
    },
    /// A recipe with a SQL step. Its rows become the variable.
    Sql {
        dataset_id: DatasetId,
        steps: Vec<Step>,
        variable: String,
    },
    /// Saves a variable as a table of the project.
    Save {
        variable: String,
        name: String,
    },
}

/// Runs the notebook use cases.
#[derive(Debug, Clone)]
pub struct NotebookService<D, S, R, E> {
    datasets: DatasetService<D, S, R>,
    engine: E,
}

impl<D, S, R, E> NotebookService<D, S, R, E>
where
    D: DatasetRepository,
    S: StorageProvider,
    R: DatasetReader,
    E: NotebookEngine,
{
    #[must_use]
    pub fn new(datasets: DatasetService<D, S, R>, engine: E) -> Self {
        Self { datasets, engine }
    }

    /// Runs a cell. `on_output` gets each output while the cell runs. An error of the code of the
    /// user is an output, not an error of this function.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a query that is not correct, `WORKER_UNAVAILABLE` if Python does not
    /// start, `INTERNAL_ERROR` if the process stopped, or a storage error code.
    pub async fn run(
        &self,
        project_id: ProjectId,
        cell: Cell,
        on_output: OnOutput<'_>,
    ) -> Result<CellResult, DomainError> {
        let mut query = None;
        let work = match cell {
            Cell::Python { code } if code.chars().count() > MAX_CELL_CHARS => {
                return Err(DomainError::new(
                    ErrorCode::ValidationFailed,
                    format!("The cell has more than {MAX_CELL_CHARS} characters."),
                ));
            }
            Cell::Python { code } => CellWork::Code(code),
            Cell::Save { variable, name } => CellWork::Save { variable, name },
            Cell::Sql {
                dataset_id,
                steps,
                variable,
            } => {
                let extract = self
                    .datasets
                    .prepare_extract(dataset_id, None, &steps)
                    .await?;
                if extract.project_id != project_id {
                    return Err(DomainError::new(
                        ErrorCode::ValidationFailed,
                        "The table is not in this project.",
                    ));
                }
                let name = format!("{}-notebook", DatasetVersionId::new());
                let path = self.datasets.write_extract(&extract, &[], &name).await?;
                query = Some(path.clone());
                CellWork::Load { path, variable }
            }
        };
        let folder = self.folder(project_id);
        let result = match self.tables(project_id).await {
            Ok(tables) => {
                self.engine
                    .run(project_id, &folder, &tables, &work, on_output)
                    .await
            }
            Err(error) => Err(error),
        };
        if let Some(path) = query {
            self.datasets.remove_file(&path);
        }
        result
    }

    /// The files of the current versions, by the name of the table.
    async fn tables(
        &self,
        project_id: ProjectId,
    ) -> Result<BTreeMap<String, PathBuf>, DomainError> {
        let root = self.datasets.project_root(project_id);
        let mut tables = BTreeMap::new();
        for dataset in self.datasets.list(project_id).await? {
            let detail = self.datasets.get(dataset.id).await?;
            tables.insert(dataset.name, root.join(detail.version.storage_uri));
        }
        Ok(tables)
    }

    /// The working folder of the code. The files that a cell writes go there.
    #[must_use]
    pub fn folder(&self, project_id: ProjectId) -> PathBuf {
        self.datasets.project_root(project_id).join("notebook")
    }

    pub async fn interrupt(&self, project_id: ProjectId) {
        self.engine.interrupt(project_id).await;
    }

    pub async fn stop(&self, project_id: ProjectId) {
        self.engine.stop(project_id).await;
    }

    pub async fn state(&self, project_id: ProjectId) -> Option<NotebookState> {
        self.engine.state(project_id).await
    }

    pub async fn packages(&self, project_id: ProjectId) -> Packages {
        self.engine.packages(project_id).await
    }

    /// Gives a project its own Python, or goes back to the Python of all the projects with `None`.
    /// The variables are lost.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for another version, or `WORKER_UNAVAILABLE`.
    pub async fn set_python(
        &self,
        project_id: ProjectId,
        version: Option<&str>,
    ) -> Result<(), DomainError> {
        if version.is_some_and(|v| !PYTHON_VERSIONS.contains(&v)) {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                format!(
                    "Select one of these versions: {}.",
                    PYTHON_VERSIONS.join(", ")
                ),
            ));
        }
        self.engine.set_python(project_id, version).await
    }

    /// Installs a package of PyPI, for example `xgboost` or `xgboost==3.0`.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for another text or a package that does not fit, or `WORKER_UNAVAILABLE`.
    pub async fn install(&self, project_id: ProjectId, package: &str) -> Result<(), DomainError> {
        let package = package.trim();
        if !is_package(package) {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "Enter the name of one package, for example xgboost or xgboost==3.0.",
            ));
        }
        self.engine.install(project_id, package).await
    }
}

/// `true` for a name with an optional version. An option of `uv`, a path or an address is not a name.
fn is_package(text: &str) -> bool {
    let end = text.find(['=', '<', '>', '~', '!']).unwrap_or(text.len());
    let (name, version) = text.split_at(end);
    let version = version.trim_start_matches(['=', '<', '>', '~', '!']);
    let allowed = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.');
    text.len() <= 100
        && name.starts_with(|c: char| c.is_ascii_alphanumeric())
        && name.chars().all(allowed)
        && (end == text.len()) == version.is_empty()
        && version.chars().all(|c| allowed(c) || c == '*')
}

#[cfg(test)]
mod tests {
    use super::is_package;

    #[test]
    fn only_the_name_of_a_package_goes_to_the_installer() {
        for good in [
            "xgboost",
            "scikit-learn",
            "xgboost==3.0",
            "a>=1.2.*",
            "zope.interface",
        ] {
            assert!(is_package(good), "{good}");
        }
        for bad in [
            "",
            "--index-url",
            "-r",
            "a b",
            "a --pre",
            "https://x.y/z.whl",
            "a@https://x.y",
            "..\\x",
            "a==",
            "a[b]; os_name=='x'",
        ] {
            assert!(!is_package(bad), "{bad}");
        }
    }
}
