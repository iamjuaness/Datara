//! The AI Data Analyst (spec 11.16). The analyst receives a summary of a dataset, never its rows.

use std::future::Future;

use serde::{Deserialize, Serialize};

use crate::error::{DomainError, ErrorCode};

/// The models that the user can select. The first one is the default.
pub const MODELS: [&str; 3] = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];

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
    if !MODELS.contains(&model) {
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

/// The port of the AI provider.
pub trait AiAnalyst: Send + Sync {
    /// Answers a question about the dataset that `context` describes.
    fn ask(
        &self,
        key: &str,
        model: &str,
        context: &str,
        question: &str,
    ) -> impl Future<Output = Result<AiAnswer, DomainError>> + Send;
}

/// The port of the operating system store for the API key. The key never goes to the frontend.
pub trait SecretStore: Send + Sync {
    /// Returns the key, or `None` if there is no key.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the store cannot be read.
    fn get(&self) -> Result<Option<String>, DomainError>;

    /// Replaces the key.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    fn set(&self, key: &str) -> Result<(), DomainError>;

    /// Deletes the key. No key is not an error.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    fn delete(&self) -> Result<(), DomainError>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn questions_and_keys_are_checked() {
        assert_eq!(
            parse_question(MODELS[0], "  Which region sells most? ").unwrap(),
            "Which region sells most?"
        );
        assert!(parse_question("gpt-5", "Hi").is_err());
        assert!(parse_question(MODELS[1], " ").is_err());
        assert!(parse_question(MODELS[2], &"a".repeat(MAX_QUESTION_CHARS + 1)).is_err());
        assert_eq!(parse_key(" sk-ant-1 ").unwrap(), "sk-ant-1");
        assert!(parse_key("sk ant").is_err());
        assert!(parse_key("").is_err());
    }
}
