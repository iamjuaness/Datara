//! The AI Data Analyst (spec 11.16). The analyst receives a summary of a dataset, never its rows.

use std::future::Future;

use serde::{Deserialize, Serialize};

use crate::error::{DomainError, ErrorCode};

/// The service that runs the model. The user selects one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    /// Many models with one API key. Some models are free.
    OpenRouter,
    /// Models on this computer. No key and no internet connection.
    Ollama,
    /// Claude through the Anthropic API.
    Anthropic,
}

impl Provider {
    /// All the providers, in the order that the user sees.
    pub const ALL: [Self; 3] = [Self::OpenRouter, Self::Ollama, Self::Anthropic];

    /// The name in the IPC contract and in the credential store.
    #[must_use]
    pub const fn id(self) -> &'static str {
        match self {
            Self::OpenRouter => "openrouter",
            Self::Ollama => "ollama",
            Self::Anthropic => "anthropic",
        }
    }

    /// Tells if the provider needs an API key.
    #[must_use]
    pub const fn needs_key(self) -> bool {
        !matches!(self, Self::Ollama)
    }
}

/// A model that the user can select.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiModel {
    /// The name that goes to the provider.
    pub id: String,
    /// The name that the user sees.
    pub name: String,
    /// True if the model has no price.
    pub free: bool,
}

/// The maximum number of characters in the name of a model.
pub const MAX_MODEL_CHARS: usize = 200;

/// The maximum number of characters in a question.
pub const MAX_QUESTION_CHARS: usize = 2_000;

/// The maximum number of characters in an API key.
pub const MAX_KEY_CHARS: usize = 500;

/// The answer of the analyst.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiAnswer {
    /// The answer as text.
    pub answer: String,
    /// A SQL query on the table `data` that gets the answer, if a query helps.
    pub sql: Option<String>,
}

/// Trims a question and checks its length and the model.
///
/// # Errors
///
/// `VALIDATION_FAILED`.
pub fn parse_question(model: &str, question: &str) -> Result<String, DomainError> {
    if model.is_empty()
        || model.chars().count() > MAX_MODEL_CHARS
        || model.contains(char::is_whitespace)
    {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            "Select a model from the list.",
        ));
    }
    let question = question.trim();
    let count = question.chars().count();
    if count == 0 || count > MAX_QUESTION_CHARS {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            format!("The question must have 1 to {MAX_QUESTION_CHARS} characters."),
        ));
    }
    Ok(question.to_owned())
}

/// Trims an API key and checks its length.
///
/// # Errors
///
/// `VALIDATION_FAILED`.
pub fn parse_key(key: &str) -> Result<String, DomainError> {
    let key = key.trim();
    if key.is_empty() || key.chars().count() > MAX_KEY_CHARS || key.contains(char::is_whitespace) {
        return Err(DomainError::new(
            ErrorCode::ValidationFailed,
            "Enter an API key without spaces.",
        ));
    }
    Ok(key.to_owned())
}

/// The port of the AI providers.
pub trait AiAnalyst: Send + Sync {
    /// Lists the models that can answer a question. The first one is the default.
    fn models(
        &self,
        provider: Provider,
    ) -> impl Future<Output = Result<Vec<AiModel>, DomainError>> + Send;

    /// Answers a question about the dataset that `context` describes. `key` is empty for a
    /// provider without a key.
    fn ask(
        &self,
        provider: Provider,
        key: &str,
        model: &str,
        context: &str,
        question: &str,
    ) -> impl Future<Output = Result<AiAnswer, DomainError>> + Send;
}

/// The port of the operating system store for the API keys, one for each provider. A key never goes
/// to the frontend.
pub trait SecretStore: Send + Sync {
    /// Returns the key, or `None` if there is no key.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the store cannot be read.
    fn get(&self, provider: Provider) -> Result<Option<String>, DomainError>;

    /// Replaces the key.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    fn set(&self, provider: Provider, key: &str) -> Result<(), DomainError>;

    /// Deletes the key. No key is not an error.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    fn delete(&self, provider: Provider) -> Result<(), DomainError>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn questions_and_keys_are_checked() {
        assert_eq!(
            parse_question("openrouter/free", "  Which region sells most? ").unwrap(),
            "Which region sells most?"
        );
        assert!(parse_question("", "Hi").is_err());
        assert!(parse_question("two words", "Hi").is_err());
        assert!(parse_question("qwen3.5:latest", " ").is_err());
        assert!(parse_question("qwen3.5:latest", &"a".repeat(MAX_QUESTION_CHARS + 1)).is_err());
        assert_eq!(parse_key(" sk-ant-1 ").unwrap(), "sk-ant-1");
        assert!(parse_key("sk ant").is_err());
        assert!(parse_key("").is_err());
    }
}
