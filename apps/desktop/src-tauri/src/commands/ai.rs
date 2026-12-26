//! AI Data Analyst commands: `ai_status`, `ai_models`, `ai_set_key`, `ai_delete_key`, `ai_ask`
//! (spec 11.16), `ai_plan` and `ai_conclude` (spec 11.21), and `ai_research` (stage 22).

use datara_application::ai::AiService;
use datara_domain::ai::{AiAnswer, AiConclusions, AiModel, AiPlan, AiResearch, Provider};
use datara_domain::dataset::transform::Step;
use datara_infrastructure::polars::PolarsDatasetReader;
use datara_shared::ids::{DatasetId, DatasetVersionId, ProjectId};
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::{SqliteDatasetRepository, SqliteProjectRepository};
use serde::Serialize;
use tauri::State;

use crate::error::IpcError;

#[cfg(not(test))]
type Analyst = datara_infrastructure::ai::Analysts;
#[cfg(not(test))]
type Store = datara_infrastructure::ai::KeyringStore;
// The tests never use the network or the credential store of the computer.
#[cfg(test)]
type Analyst = fakes::EchoAnalyst;
#[cfg(test)]
type Store = fakes::MemoryStore;

/// The AI service that the app keeps in its state.
pub type Ai = AiService<
    SqliteProjectRepository,
    SqliteDatasetRepository,
    LocalStorageProvider,
    PolarsDatasetReader,
    Analyst,
    Store,
>;

/// Makes the AI service of the app.
#[must_use]
pub fn service(
    projects: SqliteProjectRepository,
    datasets: crate::commands::datasets::Datasets,
) -> Ai {
    #[cfg(not(test))]
    let (analyst, store) = (Analyst::default(), Store::new("datara"));
    #[cfg(test)]
    let (analyst, store) = (Analyst::default(), Store::default());
    AiService::new(projects, datasets, analyst, store)
}

#[derive(Debug, Serialize)]
pub struct AiProviderDto {
    pub id: Provider,
    /// False for a provider on this computer.
    pub needs_key: bool,
    /// True if an API key is in the credential store.
    pub has_key: bool,
}

#[derive(Debug, Serialize)]
pub struct AiModelDto {
    pub id: String,
    pub name: String,
    pub free: bool,
}

impl From<AiModel> for AiModelDto {
    fn from(model: AiModel) -> Self {
        Self {
            id: model.id,
            name: model.name,
            free: model.free,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct AiAnswerDto {
    pub answer: String,
    pub sql: Option<String>,
}

impl From<AiAnswer> for AiAnswerDto {
    fn from(answer: AiAnswer) -> Self {
        Self {
            answer: answer.answer,
            sql: answer.sql,
        }
    }
}

/// Lists the providers and tells if each one has an API key. It never returns a key.
#[tauri::command]
pub fn ai_status(ai: State<'_, Ai>) -> Result<Vec<AiProviderDto>, IpcError> {
    Provider::ALL
        .into_iter()
        .map(|provider| {
            Ok(AiProviderDto {
                id: provider,
                needs_key: provider.needs_key(),
                has_key: ai.has_key(provider)?,
            })
        })
        .collect()
}

/// Lists the models of a provider. The first one is the default.
#[tauri::command]
pub async fn ai_models(ai: State<'_, Ai>, provider: Provider) -> Result<Vec<AiModelDto>, IpcError> {
    let models = ai.models(provider).await?;
    Ok(models.into_iter().map(AiModelDto::from).collect())
}

/// Stores the API key of a provider in the credential store of the operating system.
#[tauri::command]
pub fn ai_set_key(ai: State<'_, Ai>, provider: Provider, key: String) -> Result<(), IpcError> {
    Ok(ai.set_key(provider, &key)?)
}

/// Deletes the API key of a provider.
#[tauri::command]
pub fn ai_delete_key(ai: State<'_, Ai>, provider: Provider) -> Result<(), IpcError> {
    Ok(ai.delete_key(provider)?)
}

/// Answers a question about the recipe result of a version. Sends a summary, not the rows.
#[tauri::command]
pub async fn ai_ask(
    ai: State<'_, Ai>,
    dataset_id: DatasetId,
    version_id: Option<DatasetVersionId>,
    steps: Vec<Step>,
    provider: Provider,
    model: String,
    question: String,
) -> Result<AiAnswerDto, IpcError> {
    let answer = ai
        .ask(dataset_id, version_id, &steps, provider, &model, &question)
        .await?;
    Ok(answer.into())
}

/// Makes a plan for the analysis of some tables. Sends a summary, not the rows.
#[tauri::command]
pub async fn ai_plan(
    ai: State<'_, Ai>,
    dataset_ids: Vec<DatasetId>,
    notes: String,
    provider: Provider,
    model: String,
    goal: String,
) -> Result<AiPlan, IpcError> {
    Ok(ai
        .plan(&dataset_ids, &notes, provider, &model, &goal)
        .await?)
}

/// Proposes ideas for a question about one table. Sends a summary, not the rows.
#[tauri::command]
pub async fn ai_research(
    ai: State<'_, Ai>,
    dataset_id: DatasetId,
    notes: String,
    provider: Provider,
    model: String,
    goal: String,
) -> Result<AiResearch, IpcError> {
    Ok(ai
        .research(dataset_id, &notes, provider, &model, &goal)
        .await?)
}

/// Writes what the results of a dashboard say. Sends the groups and the values of the charts.
#[tauri::command]
pub async fn ai_conclude(
    ai: State<'_, Ai>,
    project_id: ProjectId,
    provider: Provider,
    model: String,
    goal: String,
    results: String,
) -> Result<AiConclusions, IpcError> {
    Ok(ai
        .conclude(project_id, provider, &model, &goal, &results)
        .await?)
}

#[cfg(test)]
pub mod fakes {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use datara_domain::ai::{
        AiAnalyst, AiAnswer, AiConclusions, AiFinding, AiIdea, AiModel, AiPlan, AiResearch,
        IdeaMethod, Provider, SecretStore,
    };
    use datara_domain::error::DomainError;

    /// Keeps the keys in memory.
    #[derive(Debug, Default)]
    pub struct MemoryStore(Mutex<HashMap<&'static str, String>>);

    impl SecretStore for MemoryStore {
        fn get(&self, provider: Provider) -> Result<Option<String>, DomainError> {
            Ok(self.0.lock().unwrap().get(provider.id()).cloned())
        }
        fn set(&self, provider: Provider, key: &str) -> Result<(), DomainError> {
            self.0.lock().unwrap().insert(provider.id(), key.to_owned());
            Ok(())
        }
        fn delete(&self, provider: Provider) -> Result<(), DomainError> {
            self.0.lock().unwrap().remove(provider.id());
            Ok(())
        }
    }

    /// Answers with the context that it received, so a test can check what leaves the app.
    #[derive(Debug, Clone, Default)]
    pub struct EchoAnalyst;

    impl AiAnalyst for EchoAnalyst {
        async fn models(&self, provider: Provider) -> Result<Vec<AiModel>, DomainError> {
            Ok(vec![AiModel {
                id: format!("{}-model", provider.id()),
                name: "Model".to_owned(),
                free: true,
            }])
        }

        async fn ask(
            &self,
            _provider: Provider,
            _key: &str,
            model: &str,
            context: &str,
            _question: &str,
        ) -> Result<AiAnswer, DomainError> {
            Ok(AiAnswer {
                answer: context.to_owned(),
                sql: Some(format!("SELECT COUNT(*) AS n FROM data -- {model}")),
            })
        }

        async fn plan(
            &self,
            _provider: Provider,
            _key: &str,
            _model: &str,
            context: &str,
            _goal: &str,
        ) -> Result<AiPlan, DomainError> {
            Ok(AiPlan {
                summary: context.to_owned(),
                cleaning: vec![],
                measures: vec![],
                pages: vec![],
            })
        }

        async fn research(
            &self,
            _provider: Provider,
            _key: &str,
            _model: &str,
            context: &str,
            _question: &str,
        ) -> Result<AiResearch, DomainError> {
            Ok(AiResearch {
                ideas: vec![AiIdea {
                    hypothesis: context.to_owned(),
                    reason: String::new(),
                    method: IdeaMethod::Sql,
                    columns: vec![],
                    code: "SELECT 1".to_owned(),
                }],
            })
        }

        async fn conclude(
            &self,
            _provider: Provider,
            _key: &str,
            _model: &str,
            results: &str,
            goal: &str,
        ) -> Result<AiConclusions, DomainError> {
            Ok(AiConclusions {
                findings: vec![AiFinding {
                    title: goal.to_owned(),
                    text: results.to_owned(),
                    chart: 1,
                }],
                next_steps: vec![],
            })
        }
    }
}
