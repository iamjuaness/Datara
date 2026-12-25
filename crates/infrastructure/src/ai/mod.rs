//! The AI adapters (spec 11.16): Claude through the Anthropic SDK, `OpenRouter` and Ollama through
//! [`chat`], and the API keys in the credential store of the operating system.

mod chat;

use anthropic::Client;
use anthropic::types::beta::messages::{BetaFallbacksParam, BetaMessageParam, MessageCreateParams};
use datara_domain::ai::{AiAnalyst, AiAnswer, AiModel, Provider, SecretStore};
use datara_domain::error::{DomainError, ErrorCode};
use serde::Deserialize;

/// The instructions of the analyst. It is fixed text, so the API can cache it.
const SYSTEM: &str = "You are a data analyst in Datara, a desktop app. The user asks a question about one dataset. \
You receive a summary of the dataset: the columns with their types, and statistics if the user made a profile. You do not receive the rows. \
Answer in the language of the question, in a few short sentences. \
If the answer needs the rows, write one SQL SELECT query that gets it. The app runs the query at once and shows its result below your answer. \
In that case, say what the result shows and how to read it. Do not invent its numbers. \
The app uses Polars SQL on one table named `data`. Use only the columns in the summary, with double quotes around each column name. \
Do not read files and do not use other tables.";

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

impl From<Reply> for AiAnswer {
    fn from(reply: Reply) -> Self {
        Self {
            answer: reply.answer,
            sql: reply.sql.as_deref().and_then(clean_sql),
        }
    }
}

/// Removes the quotes or the Markdown block that a small model puts around a query. A query never
/// starts with one of them.
fn clean_sql(sql: &str) -> Option<String> {
    let mut sql = sql.trim();
    if let Some(block) = sql.strip_prefix("```") {
        sql = block
            .trim_start_matches("sql")
            .trim_end_matches("```")
            .trim();
    }
    if let Some(quoted) = sql.strip_prefix('"') {
        sql = quoted.strip_suffix('"').unwrap_or(quoted).trim();
    }
    // It can also write the word instead of the JSON value.
    (!sql.is_empty() && !sql.eq_ignore_ascii_case("null")).then(|| sql.to_owned())
}

/// The Claude models. The first one is the default.
const CLAUDE_MODELS: [(&str, &str); 3] = [
    ("claude-opus-5-6", "Claude Opus 5.6"),
    ("claude-sonnet-5-6", "Claude Sonnet 5.6"),
    ("claude-haiku-5-5", "Claude Haiku 5.5"),
];

/// Sends each question to the provider that the user selected.
#[derive(Debug, Clone, Default)]
pub struct Analysts {
    chat: chat::ChatApi,
}

impl AiAnalyst for Analysts {
    async fn models(&self, provider: Provider) -> Result<Vec<AiModel>, DomainError> {
        match provider {
            Provider::OpenRouter => self.chat.openrouter_models().await,
            Provider::Ollama => self.chat.ollama_models().await,
            Provider::Anthropic => Ok(CLAUDE_MODELS
                .into_iter()
                .map(|(id, name)| AiModel {
                    id: id.to_owned(),
                    name: name.to_owned(),
                    free: false,
                })
                .collect()),
        }
    }

    async fn ask(
        &self,
        provider: Provider,
        key: &str,
        model: &str,
        context: &str,
        question: &str,
    ) -> Result<AiAnswer, DomainError> {
        let text = format!("<dataset>\n{context}\n</dataset>\n\n{question}");
        let reply = match provider {
            Provider::OpenRouter => self.chat.ask_openrouter(key, model, &text).await?,
            Provider::Ollama => self.chat.ask_ollama(model, &text).await?,
            Provider::Anthropic => ask_claude(key, model, text).await?,
        };
        Ok(reply.into())
    }
}

/// Asks Claude through the Anthropic Messages API.
async fn ask_claude(key: &str, model: &str, text: String) -> Result<Reply, DomainError> {
    let client = Client::new(key)
        .map_err(|_| DomainError::new(ErrorCode::AiProviderError, "The API key is not valid."))?;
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
                Some(429) => "Too many requests, or the account has no credit. Try again later.",
                Some(_) => "The AI provider gave an error. Try again later.",
                None => "Datara cannot connect to the AI provider. Check the internet connection.",
            };
            DomainError::new(ErrorCode::AiProviderError, message)
        })?;
    reply.parsed_output.map_err(|error| {
        tracing::warn!(%error, "the AI reply has no answer");
        no_answer()
    })
}

fn no_answer() -> DomainError {
    DomainError::new(
        ErrorCode::AiProviderError,
        "The model did not answer this question. Ask it in another way.",
    )
}

/// Keeps the API keys in the Windows Credential Manager, the macOS Keychain or the Secret Service.
#[derive(Debug, Clone)]
pub struct KeyringStore {
    service: String,
}

impl KeyringStore {
    /// `service` starts the name of each entry, for example `datara` for `datara.anthropic`.
    #[must_use]
    pub fn new(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }

    fn entry(&self, provider: Provider) -> Result<keyring::Entry, DomainError> {
        let service = format!("{}.{}", self.service, provider.id());
        keyring::Entry::new(&service, "api-key").map_err(store_error)
    }
}

impl SecretStore for KeyringStore {
    fn get(&self, provider: Provider) -> Result<Option<String>, DomainError> {
        match self.entry(provider)?.get_password() {
            Ok(key) => Ok(Some(key)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(store_error(error)),
        }
    }

    fn set(&self, provider: Provider, key: &str) -> Result<(), DomainError> {
        self.entry(provider)?.set_password(key).map_err(store_error)
    }

    fn delete(&self, provider: Provider) -> Result<(), DomainError> {
        match self.entry(provider)?.delete_credential() {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_query_loses_the_marks_around_it() {
        let query = r#"SELECT 1 AS "a" FROM data ORDER BY "a""#;
        for text in [
            query.to_owned(),
            format!("\"{query}\""),
            format!("```sql\n{query}\n```"),
        ] {
            assert_eq!(clean_sql(&text).as_deref(), Some(query), "{text}");
        }
        assert_eq!(clean_sql(" null "), None);
        assert_eq!(clean_sql(""), None);
    }
}
