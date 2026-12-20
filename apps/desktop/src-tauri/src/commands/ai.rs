//! AI Data Analyst commands: `ai_status`, `ai_set_key`, `ai_delete_key` and `ai_ask` (spec 11.16).

use datara_application::ai::AiService;
use datara_domain::ai::{AiAnswer, MODELS};
use datara_domain::dataset::transform::Step;
use datara_infrastructure::polars::PolarsDatasetReader;
use datara_shared::ids::{DatasetId, DatasetVersionId};
use datara_storage::local::LocalStorageProvider;
use datara_storage::sqlite::SqliteDatasetRepository;
use serde::Serialize;
use tauri::State;

use crate::error::IpcError;

#[cfg(not(test))]
type Analyst = datara_infrastructure::ai::ClaudeAnalyst;
#[cfg(not(test))]
type Store = datara_infrastructure::ai::KeyringStore;
// The tests never use the network or the credential store of the computer.
#[cfg(test)]
type Analyst = fakes::EchoAnalyst;
#[cfg(test)]
type Store = fakes::MemoryStore;

/// The AI service that the app keeps in its state.
pub type Ai =
    AiService<SqliteDatasetRepository, LocalStorageProvider, PolarsDatasetReader, Analyst, Store>;

/// Makes the AI service of the app.
#[must_use]
pub fn service(datasets: crate::commands::datasets::Datasets) -> Ai {
    #[cfg(not(test))]
    let (analyst, store) = (Analyst::default(), Store::new("datara.anthropic"));
    #[cfg(test)]
    let (analyst, store) = (Analyst::default(), Store::default());
    AiService::new(datasets, analyst, store)
}

#[derive(Debug, Serialize)]
pub struct AiStatusDto {
    /// True if an API key is in the credential store.
    pub has_key: bool,
    /// The models that the user can select. The first one is the default.
    pub models: Vec<&'static str>,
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

/// Tells if an API key is stored. It never returns the key.
#[tauri::command]
pub fn ai_status(ai: State<'_, Ai>) -> Result<AiStatusDto, IpcError> {
    Ok(AiStatusDto {
        has_key: ai.has_key()?,
        models: MODELS.to_vec(),
    })
}

/// Stores the Anthropic API key in the credential store of the operating system.
#[tauri::command]
pub fn ai_set_key(ai: State<'_, Ai>, key: String) -> Result<(), IpcError> {
    Ok(ai.set_key(&key)?)
}

/// Deletes the API key.
#[tauri::command]
pub fn ai_delete_key(ai: State<'_, Ai>) -> Result<(), IpcError> {
    Ok(ai.delete_key()?)
}

/// Answers a question about the recipe result of a version. Sends a summary, not the rows.
#[tauri::command]
pub async fn ai_ask(
    ai: State<'_, Ai>,
    dataset_id: DatasetId,
    version_id: Option<DatasetVersionId>,
    steps: Vec<Step>,
    model: String,
    question: String,
) -> Result<AiAnswerDto, IpcError> {
    let answer = ai
        .ask(dataset_id, version_id, &steps, &model, &question)
        .await?;
    Ok(answer.into())
}

#[cfg(test)]
pub mod fakes {
    use std::sync::Mutex;

    use datara_domain::ai::{AiAnalyst, AiAnswer, SecretStore};
    use datara_domain::error::DomainError;

    /// Keeps the key in memory.
    #[derive(Debug, Default)]
    pub struct MemoryStore(Mutex<Option<String>>);

    impl SecretStore for MemoryStore {
        fn get(&self) -> Result<Option<String>, DomainError> {
            Ok(self.0.lock().unwrap().clone())
        }
        fn set(&self, key: &str) -> Result<(), DomainError> {
            *self.0.lock().unwrap() = Some(key.to_owned());
            Ok(())
        }
        fn delete(&self) -> Result<(), DomainError> {
            *self.0.lock().unwrap() = None;
            Ok(())
        }
    }

    /// Answers with the context that it received, so a test can check what leaves the app.
    #[derive(Debug, Clone, Default)]
    pub struct EchoAnalyst;

    impl AiAnalyst for EchoAnalyst {
        async fn ask(
            &self,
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
    }
}
