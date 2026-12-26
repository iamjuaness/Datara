//! AI Data Analyst use cases (spec 11.16). The provider receives a summary of the dataset,
//! never its rows.

use datara_domain::ai::{
    self, AiAnalyst, AiAnswer, AiConclusions, AiModel, AiPlan, AiResearch, MAX_NOTES_CHARS,
    MAX_PLAN_TABLES, Provider, SecretStore,
};
use datara_domain::dataset::PageRequest;
use datara_domain::dataset::quality;
use datara_domain::dataset::transform::{Step, StepInputs};
use datara_domain::dataset::{DatasetReader, DatasetRepository};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::project::ProjectRepository;
use datara_domain::storage::StorageProvider;
use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId};
use serde_json::{Value, json};

use crate::datasets::DatasetService;

/// The limits of the summary of one table in a plan. A small model reads a short text better.
const PLAN_COLUMNS: usize = 80;
const PLAN_VALUES: usize = 6;
const PLAN_VALUE_CHARS: usize = 40;

fn check_length(text: &str) -> Result<(), DomainError> {
    if text.chars().count() > MAX_NOTES_CHARS {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            "The project has too much text for one request. Remove some charts or tables.",
        ));
    }
    Ok(())
}

/// Runs the AI use cases.
#[derive(Debug, Clone)]
pub struct AiService<P, D, S, R, A, K> {
    projects: P,
    datasets: DatasetService<D, S, R>,
    analyst: A,
    secrets: K,
}

impl<P, D, S, R, A, K> AiService<P, D, S, R, A, K>
where
    P: ProjectRepository,
    D: DatasetRepository,
    S: StorageProvider,
    R: DatasetReader,
    A: AiAnalyst,
    K: SecretStore,
{
    #[must_use]
    pub fn new(projects: P, datasets: DatasetService<D, S, R>, analyst: A, secrets: K) -> Self {
        Self {
            projects,
            datasets,
            analyst,
            secrets,
        }
    }

    /// Tells if an API key is in the store. The key itself never leaves the backend.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub fn has_key(&self, provider: Provider) -> Result<bool, DomainError> {
        Ok(self.secrets.get(provider)?.is_some())
    }

    /// Lists the models of a provider. The first one is the default.
    ///
    /// # Errors
    ///
    /// `AI_PROVIDER_ERROR` if the provider does not answer.
    pub async fn models(&self, provider: Provider) -> Result<Vec<AiModel>, DomainError> {
        self.analyst.models(provider).await
    }

    /// Checks and stores the API key.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` or `STORAGE_ERROR`.
    pub fn set_key(&self, provider: Provider, key: &str) -> Result<(), DomainError> {
        self.secrets.set(provider, &ai::parse_key(key)?)
    }

    /// Deletes the API key.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub fn delete_key(&self, provider: Provider) -> Result<(), DomainError> {
        self.secrets.delete(provider)
    }

    /// Answers a question about the recipe result of a version. `None` uses the current version.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` without a key or for a bad question, `DATASET_NOT_FOUND`,
    /// `AI_PROVIDER_ERROR`, or a storage error code.
    pub async fn ask(
        &self,
        dataset_id: DatasetId,
        version: Option<DatasetVersionId>,
        steps: &[Step],
        provider: Provider,
        model: &str,
        question: &str,
    ) -> Result<AiAnswer, DomainError> {
        let question = ai::parse_question(model, question)?;
        let key = self.key_for_table(dataset_id, provider).await?;
        let context = self.context(dataset_id, version, steps).await?;
        self.analyst
            .ask(provider, &key, model, &context, &question)
            .await
    }

    /// Makes a plan for the current versions of some tables: corrections, measures and a dashboard.
    /// `notes` has the texts that the app adds, for example the relationships. It never has rows.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` without a key or for a bad goal, `DATASET_NOT_FOUND`,
    /// `AI_PROVIDER_ERROR`, or a storage error code.
    pub async fn plan(
        &self,
        dataset_ids: &[DatasetId],
        notes: &str,
        provider: Provider,
        model: &str,
        goal: &str,
    ) -> Result<AiPlan, DomainError> {
        let goal = ai::parse_question(model, goal)?;
        if dataset_ids.is_empty() || dataset_ids.len() > MAX_PLAN_TABLES {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                format!("Select 1 to {MAX_PLAN_TABLES} tables."),
            ));
        }
        check_length(notes)?;
        let mut key = String::new();
        let mut tables = Vec::with_capacity(dataset_ids.len());
        for &id in dataset_ids {
            key = self.key_for_table(id, provider).await?;
            tables.push(self.table_summary(id).await?);
        }
        let context = json!({ "tables": tables, "notes": notes }).to_string();
        self.analyst
            .plan(provider, &key, model, &context, &goal)
            .await
    }

    /// Proposes ideas for a question about the current version of a table. `notes` has the texts that
    /// the app adds: the results of the earlier tests and the errors of the earlier ideas.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` without a key or for a bad question, `DATASET_NOT_FOUND`,
    /// `AI_PROVIDER_ERROR`, or a storage error code.
    pub async fn research(
        &self,
        dataset_id: DatasetId,
        notes: &str,
        provider: Provider,
        model: &str,
        question: &str,
    ) -> Result<AiResearch, DomainError> {
        let question = ai::parse_question(model, question)?;
        check_length(notes)?;
        let key = self.key_for_table(dataset_id, provider).await?;
        let table = self.table_summary(dataset_id).await?;
        let context = json!({ "table": table, "notes": notes }).to_string();
        self.analyst
            .research(provider, &key, model, &context, &question)
            .await
    }

    /// Writes what the results of a dashboard say. `results` has the groups and the values of the
    /// charts. The user approves this, because the results go to the provider.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` without a key, without results or for a bad goal, or
    /// `AI_PROVIDER_ERROR`.
    pub async fn conclude(
        &self,
        project_id: ProjectId,
        provider: Provider,
        model: &str,
        goal: &str,
        results: &str,
    ) -> Result<AiConclusions, DomainError> {
        let goal = ai::parse_question(model, goal)?;
        if results.trim().is_empty() {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "The dashboard has no results.",
            ));
        }
        check_length(results)?;
        let key = self.key(project_id, provider).await?;
        self.analyst
            .conclude(provider, &key, model, results, &goal)
            .await
    }

    async fn key_for_table(
        &self,
        id: DatasetId,
        provider: Provider,
    ) -> Result<String, DomainError> {
        let project_id = self.datasets.get(id).await?.dataset.project_id;
        self.key(project_id, provider).await
    }

    /// Gives the key of the provider, if the project can use that provider.
    async fn key(&self, project_id: ProjectId, provider: Provider) -> Result<String, DomainError> {
        let project = self.projects.get(project_id).await?.ok_or_else(|| {
            DomainError::new(ErrorCode::ProjectNotFound, "The project does not exist.")
        })?;
        if project.private && !provider.is_local() {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "This project is private. Its data go only to a model on this computer, with Ollama.",
            ));
        }
        if !provider.needs_key() {
            return Ok(String::new());
        }
        self.secrets.get(provider)?.ok_or_else(|| {
            DomainError::new(
                ErrorCode::ValidationFailed,
                "Add an API key for this provider first.",
            )
        })
    }

    /// The columns of a table with short statistics and the problems that the rules found.
    async fn table_summary(&self, id: DatasetId) -> Result<Value, DomainError> {
        let detail = self.datasets.get(id).await?;
        let profile = self.datasets.profile(id, None).await?;
        let (_, personal) = self.datasets.catalog(id).await?;
        let kind = |name: &str| personal.iter().find(|p| p.column == name).map(|p| p.kind);
        let statistics = |name: &str| {
            let column = profile.as_ref()?.columns.iter().find(|c| c.name == name)?;
            if let Some(kind) = kind(name) {
                return Some(json!({
                    "blanks": column.null_count,
                    "different": column.distinct_count,
                    "personal_data": kind,
                }));
            }
            let bounds = column.data_type != "String";
            let values: Vec<String> = column
                .top_values
                .iter()
                // A value that occurs one time can be the name of a person. It does not help the plan.
                .filter(|v| v.count > 1)
                .take(PLAN_VALUES)
                .map(|v| v.value.chars().take(PLAN_VALUE_CHARS).collect())
                .collect();
            Some(json!({
                "blanks": column.null_count,
                "different": column.distinct_count,
                "min": column.min.as_ref().filter(|_| bounds),
                "max": column.max.as_ref().filter(|_| bounds),
                "mean": column.numeric.as_ref().and_then(|n| n.mean),
                "median": column.numeric.as_ref().and_then(|n| n.median),
                "frequent": values,
            }))
        };
        let columns: Vec<_> = detail
            .columns
            .iter()
            .take(PLAN_COLUMNS)
            .map(|c| json!({ "name": c.name, "type": c.data_type, "statistics": statistics(&c.name) }))
            .collect();
        let issues: Vec<_> = profile
            .iter()
            .flat_map(quality::issues)
            // The message of an issue can have examples of the values.
            .filter(|i| i.column.as_deref().and_then(kind).is_none())
            .map(|i| json!({ "kind": i.kind, "column": i.column, "message": i.message, "hint": i.hint }))
            .collect();
        Ok(json!({
            "name": detail.dataset.name,
            "rows": detail.version.row_count,
            "columns": columns,
            "issues": issues,
        }))
    }

    /// The summary that goes to the provider: the columns after the recipe and the row count.
    /// The profile statistics go too, but only without a recipe, because they describe the
    /// stored version.
    async fn context(
        &self,
        dataset_id: DatasetId,
        version: Option<DatasetVersionId>,
        steps: &[Step],
    ) -> Result<String, DomainError> {
        let request = PageRequest {
            offset: 0,
            limit: 1,
            sort: None,
            search: None,
            steps: steps.to_vec(),
            inputs: StepInputs::new(),
        };
        let page = self.datasets.page(dataset_id, version, &request).await?;
        let columns: Vec<_> = page
            .columns
            .iter()
            .map(|c| json!({ "name": c.name, "type": c.data_type }))
            .collect();
        let profile = if steps.is_empty() {
            self.datasets.profile(dataset_id, version).await?
        } else {
            None
        };
        let (catalog, _) = self.datasets.catalog(dataset_id).await?;
        let personal = profile
            .as_ref()
            .map(|p| catalog.personal(p.columns.iter().map(Into::into)))
            .unwrap_or_default();
        let statistics: Vec<_> = profile
            .iter()
            .flat_map(|p| &p.columns)
            .map(|c| {
                if let Some(found) = personal.iter().find(|p| p.column == c.name) {
                    return json!({
                        "name": c.name,
                        "nulls": c.null_count,
                        "distinct": c.distinct_count,
                        "personal_data": found.kind,
                    });
                }
                json!({
                    "name": c.name,
                    "nulls": c.null_count,
                    "distinct": c.distinct_count,
                    "min": c.min,
                    "max": c.max,
                    "numeric": c.numeric,
                    "top_values": c.top_values,
                })
            })
            .collect();
        Ok(json!({
            "rows": page.total_rows,
            "columns": columns,
            "statistics": statistics,
        })
        .to_string())
    }
}
