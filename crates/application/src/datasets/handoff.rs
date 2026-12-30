//! Takes the tables of a project to another tool (stage 33).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use datara_domain::dataset::transform::{Step, StepInputs};
use datara_domain::dataset::{
    DatasetDetail, DatasetReader, DatasetRepository, DatasetVersion, ExportFormat,
};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::handoff::{
    self, Applied, Extract, HandoffRequest, HandoffWriter, Input, InputTable, Plan, Project, Table,
    Tool,
};
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId};

use super::DatasetService;
use crate::jobs::JobContext;

/// The job operation of an export to another tool.
pub const HANDOFF_OPERATION: &str = "project.handoff";

/// The maximum number of tables in one export.
const MAX_TABLES: usize = 100;

/// The maximum number of names that Datara tries for the folder of an export.
const MAX_NAMES: u32 = 1_000;

/// An export that [`DatasetService::prepare_handoff`] checked.
#[derive(Debug, Clone)]
pub struct PreparedHandoff {
    pub label: String,
    /// The new folder or the file. A check without a path has none.
    pub target: Option<PathBuf>,
    pub plan: Plan,
}

impl<D: DatasetRepository, S: StorageProvider, R: DatasetReader + HandoffWriter>
    DatasetService<D, S, R>
{
    /// Makes the plan of an export and finds what has no translation. It writes nothing.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a bad name, path or table, `DATASET_NOT_FOUND`, or `STORAGE_ERROR`.
    pub async fn prepare_handoff(
        &self,
        project_id: ProjectId,
        request: HandoffRequest,
    ) -> Result<PreparedHandoff, DomainError> {
        let invalid = |message: &str| DomainError::new(ErrorCode::ValidationFailed, message);
        if request.tables.is_empty() || request.tables.len() > MAX_TABLES {
            return Err(invalid("Select from 1 to 100 tables."));
        }
        if request.name.trim().is_empty() {
            return Err(invalid("Write a name for the export."));
        }
        if request.tool == Tool::Files && request.format.is_none() {
            return Err(invalid("Select the format of the files."));
        }
        let file_name = handoff::file_names([request.name.trim()]).remove(0);
        let target = request
            .path
            .as_deref()
            .map(|path| target(request.tool, path, &file_name))
            .transpose()?;

        let mut details = Vec::new();
        for id in &request.tables {
            let detail = self.get(*id).await?;
            if detail.dataset.project_id != project_id {
                return Err(invalid("A table is in another project."));
            }
            if !details
                .iter()
                .any(|d: &DatasetDetail| d.dataset.id == *id)
            {
                details.push(detail);
            }
        }
        let names = handoff::file_names(details.iter().map(|d| d.dataset.name.as_str()));
        let mut inputs = HashMap::new();
        let mut tables = Vec::new();
        for (detail, file_name) in details.into_iter().zip(names) {
            tables.push(
                self.table(detail, file_name, &request.texts, &mut inputs)
                    .await?,
            );
        }
        let mut unique = Vec::with_capacity(request.relationships.len());
        for link in &request.relationships {
            let to = tables.iter().find(|t: &&Table| {
                t.id == link.to && t.columns.iter().any(|c| c.name == link.to_column)
            });
            unique.push(match to {
                Some(table) => self.reader.is_key(&table.current, &link.to_column).await?,
                None => false,
            });
        }
        let label = format!("Export {} to {}", request.name.trim(), request.tool.label());
        let project = Project {
            name: request.name.trim().to_owned(),
            file_name,
            target: target.clone().unwrap_or_default(),
            tables,
            inputs,
            relationships: request.relationships,
            unique,
            measures: request.measures,
            document: request.document,
            format: request.format.unwrap_or(ExportFormat::Csv),
        };
        Ok(PreparedHandoff {
            label,
            target,
            plan: handoff::plan(request.tool, &project),
        })
    }

    /// Writes an export. Runs in a job. A failed or cancelled job leaves no new file.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` if the data does not fit the format, `JOB_CANCELLED`, or `STORAGE_ERROR`.
    pub async fn write_handoff(
        &self,
        request: PreparedHandoff,
        job: &JobContext,
    ) -> Result<(), DomainError> {
        let target = request.target.ok_or_else(|| {
            DomainError::new(
                ErrorCode::ValidationFailed,
                "Select where the export goes.",
            )
        })?;
        let job = job.part(0.0, 1.0, "");
        let progress = Arc::new(move |done: f32, message: &str| {
            job.check_cancelled()?;
            job.report(done, message);
            Ok(())
        });
        self.reader
            .write(request.plan.output, &target, progress)
            .await
    }

    /// Reads a table with the steps that made it.
    async fn table(
        &self,
        detail: DatasetDetail,
        file_name: String,
        texts: &HashMap<DatasetVersionId, Vec<String>>,
        inputs: &mut HashMap<DatasetVersionId, InputTable>,
    ) -> Result<Table, DomainError> {
        let project_id = detail.dataset.project_id;
        let root = self.storage.project_root(project_id);
        let mut chain = self.chain(&detail).await?;
        // The steps before a version that the steps cannot make again are not useful.
        if let Some(first) = chain.iter().position(|v| v.opaque) {
            chain.truncate(first + 1);
        }
        chain.reverse();
        let base = chain.first().unwrap_or(&detail.version).clone();
        let mut steps = Vec::new();
        let mut sentences = Vec::new();
        for version in chain.iter().skip(1) {
            let known = texts.get(&version.id);
            for (index, step) in version.steps.iter().enumerate() {
                let text = known.and_then(|t| t.get(index)).cloned();
                sentences.push(text.unwrap_or_else(|| format!("Step {}", index + 1)));
                steps.push(step.clone());
            }
        }
        let (steps, files) = match self.resolve(project_id, &steps).await {
            Ok(found) => found,
            // A step reads a table that is not in the project now. The script stops there.
            Err(e) if e.code() == ErrorCode::DatasetNotFound => (steps, StepInputs::new()),
            Err(e) => return Err(e),
        };
        let mut private = Vec::with_capacity(steps.len());
        for step in &steps {
            private.push(self.read_inputs(step, &files, inputs).await?);
        }
        let current = root.join(&detail.version.storage_uri);
        let base_file = root.join(&base.storage_uri);
        let schemas = if steps.is_empty() {
            vec![]
        } else {
            let rows = Extract {
                source: base_file.clone(),
                steps: steps.clone(),
                inputs: files,
            };
            match self.reader.schemas(&rows).await {
                Ok(schemas) => schemas,
                // An old step that the engine refuses now has no code, so the types are not
                // necessary.
                Err(e) if e.code() == ErrorCode::ValidationFailed => vec![],
                Err(e) => return Err(e),
            }
        };
        let hidden = steps
            .iter()
            .rposition(|s| matches!(s, Step::Mask { .. }))
            .map_or(0, |last| last + 1);
        let recipe = steps
            .into_iter()
            .zip(sentences)
            .zip(private)
            .enumerate()
            .map(|(index, ((step, text), private_input))| Applied {
                text: if index < hidden {
                    handoff::safe_text(&step, &text)
                } else {
                    text
                },
                before: schemas.get(index).cloned().unwrap_or_default(),
                step,
                private_input,
            })
            .collect();
        let catalog = self.datasets.catalog(detail.dataset.id).await?;
        Ok(Table {
            id: detail.dataset.id,
            name: detail.dataset.name.clone(),
            description: catalog.description,
            file_name,
            source: detail.source.original_name,
            rows: detail.version.row_count,
            columns: detail.columns,
            meanings: catalog
                .columns
                .into_iter()
                .map(|c| (c.name, c.description))
                .collect(),
            current,
            base: base_file,
            recipe,
            hidden,
        })
    }

    /// Adds the versions of the other tables that a step reads. Tells if one of them has values
    /// that a later version of its table hides.
    async fn read_inputs(
        &self,
        step: &Step,
        files: &StepInputs,
        inputs: &mut HashMap<DatasetVersionId, InputTable>,
    ) -> Result<bool, DomainError> {
        let mut private = false;
        for (dataset_id, version_id) in step.clone().inputs() {
            let Some((version_id, path)) =
                version_id.and_then(|id| Some((id, files.get(&id)?.clone())))
            else {
                continue;
            };
            let other = self.get(dataset_id).await?;
            private |= other.version.id != version_id && {
                let versions = self.datasets.versions(dataset_id).await?;
                let masks = |v: &DatasetVersion| {
                    v.steps.iter().any(|s| matches!(s, Step::Mask { .. }))
                };
                versions.iter().any(masks)
            };
            if inputs.contains_key(&version_id) {
                continue;
            }
            let columns = self.columns(&path).await?;
            let number = inputs.len() + 1;
            let name = handoff::file_names([other.dataset.name.as_str()]).remove(0);
            inputs.insert(
                version_id,
                InputTable {
                    input: Input {
                        file: format!("data/input_{number}_{name}.parquet"),
                        columns,
                    },
                    path,
                },
            );
        }
        Ok(private)
    }
}

/// The new folder in the folder of the user, or the file that the user selected.
fn target(tool: Tool, path: &Path, name: &str) -> Result<PathBuf, DomainError> {
    let invalid = |message: String| DomainError::new(ErrorCode::ValidationFailed, message);
    if let Some(extension) = tool.extension() {
        let matches = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case(extension));
        return if path.is_absolute() && matches {
            Ok(path.to_owned())
        } else {
            Err(invalid(format!(
                "Select a full file path that ends with .{extension}."
            )))
        };
    }
    if !path.is_absolute() || !path.is_dir() {
        return Err(invalid("Select a folder that exists.".to_owned()));
    }
    // An export never replaces a folder. The next free name has a number.
    std::iter::once(path.join(name))
        .chain((2..MAX_NAMES).map(|number| path.join(format!("{name} {number}"))))
        .find(|path| !path.exists())
        .ok_or_else(|| invalid(format!("The folder has too many exports of {name}.")))
}
