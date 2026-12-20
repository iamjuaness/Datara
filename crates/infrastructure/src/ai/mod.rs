//! The AI adapters (spec 11.16): Claude through the Anthropic SDK, and the API key in the
//! credential store of the operating system.

use anthropic::Client;
use anthropic::types::beta::messages::{BetaFallbacksParam, BetaMessageParam, MessageCreateParams};
use datara_domain::ai::{AiAnalyst, AiAnswer, SecretStore};
use datara_domain::error::{DomainError, ErrorCode};
use serde::Deserialize;

/// The instructions of the analyst. It is fixed text, so the API can cache it.
const SYSTEM: &str = "You are a data analyst in Datara, a desktop app. The user asks a question about one dataset. \
You receive a summary of the dataset: the columns with their types, and statistics if the user made a profile. You do not receive the rows. \
Answer in the language of the question, in a few short sentences. Say what you cannot know from the summary. \
If a query helps, also write one SQL SELECT query that gets the answer. The app runs it with Polars SQL on one table named `data`. \
Use only the columns in the summary, with double quotes around each column name. Do not read files and do not use other tables. \
The user sees the query and its result before they keep it.";

/// The beta that lets the API run a refused request again on another model.
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";

/// The answer format that the API enforces.
#[derive(Debug, Deserialize, schemars::JsonSchema)]
struct Reply {
    /// The answer to the question.
    answer: String,
    /// One SQL SELECT query on the table `data`, or null if a query does not help.
    sql: Option<String>,
}

/// Asks Claude through the Anthropic Messages API.
#[derive(Debug, Clone, Default)]
pub struct ClaudeAnalyst;

impl AiAnalyst for ClaudeAnalyst {
    async fn ask(
        &self,
        key: &str,
        model: &str,
        context: &str,
        question: &str,
    ) -> Result<AiAnswer, DomainError> {
        let client = Client::new(key).map_err(|_| {
            DomainError::new(ErrorCode::AiProviderError, "The API key is not valid.")
        })?;
        let text = format!("<dataset>\n{context}\n</dataset>\n\n{question}");
        let mut params =
            MessageCreateParams::new(model, [BetaMessageParam::user(text)], 16_000).system(SYSTEM);
        // Claude Haiku 5.5 has no server-side fallback.
        if !model.starts_with("claude-haiku") {
            params = params
                .add_beta(FALLBACK_BETA)
                .fallbacks(BetaFallbacksParam::Default);
        }
        let reply = client
            .beta()
            .messages()
            .parse::<Reply>(params)
            .await
            .map_err(|error| {
                tracing::warn!(status = ?error.status(), "the AI request failed");
                let message = match error.status().map(|s| s.as_u16()) {
                    Some(401 | 403) => "The API key is not correct. Enter it again.",
                    Some(429) => {
                        "Too many requests, or the account has no credit. Try again later."
                    }
                    Some(_) => "The AI provider gave an error. Try again later.",
                    None => {
                        "Datara cannot connect to the AI provider. Check the internet connection."
                    }
                };
                DomainError::new(ErrorCode::AiProviderError, message)
            })?;
        let reply = reply.parsed_output.map_err(|error| {
            tracing::warn!(%error, "the AI reply has no answer");
            DomainError::new(
                ErrorCode::AiProviderError,
                "The model did not answer this question. Ask it in another way.",
            )
        })?;
        Ok(AiAnswer {
            answer: reply.answer,
            sql: reply.sql.filter(|sql| !sql.trim().is_empty()),
        })
    }
}

/// Keeps the API key in the Windows Credential Manager, the macOS Keychain or the Secret Service.
#[derive(Debug, Clone)]
pub struct KeyringStore {
    service: String,
}

impl KeyringStore {
    /// `service` names the entry, for example `datara.anthropic`.
    #[must_use]
    pub fn new(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }

    fn entry(&self) -> Result<keyring::Entry, DomainError> {
        keyring::Entry::new(&self.service, "api-key").map_err(store_error)
    }
}

impl SecretStore for KeyringStore {
    fn get(&self) -> Result<Option<String>, DomainError> {
        match self.entry()?.get_password() {
            Ok(key) => Ok(Some(key)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(store_error(error)),
        }
    }

    fn set(&self, key: &str) -> Result<(), DomainError> {
        self.entry()?.set_password(key).map_err(store_error)
    }

    fn delete(&self) -> Result<(), DomainError> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(store_error(error)),
        }
    }
}

fn store_error(error: keyring::Error) -> DomainError {
    // The error text never has the key.
    tracing::warn!(%error, "the credential store failed");
    DomainError::new(
        ErrorCode::StorageError,
        "Datara cannot use the credential store of the operating system.",
    )
}
