//! The AI adapters (spec 11.16): Claude through the Anthropic SDK, `OpenRouter` and Ollama through
//! [`chat`], and the API keys in the credential store of the operating system.

mod chat;
mod prompts;

use anthropic::Client;
use anthropic::types::beta::messages::{BetaFallbacksParam, BetaMessageParam, MessageCreateParams};
use datara_domain::ai::{
    AiAnalyst, AiAnswer, AiConclusions, AiModel, AiPlan, AiResearch, Provider, SecretStore,
};
use datara_domain::connection::PasswordStore;
use datara_domain::error::{DomainError, ErrorCode};
use datara_shared::ids::ConnectionId;
use schemars::JsonSchema;
use schemars::generate::SchemaSettings;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use chat::{Task, reply_schema};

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
            sql: reply.sql.as_deref().and_then(clean_code),
        }
    }
}

/// Removes the quotes or the Markdown block that a small model puts around a query or a code. A query
/// never starts with one of them.
fn clean_code(code: &str) -> Option<String> {
    let mut code = code.trim();
    if let Some(block) = code.strip_prefix("```") {
        code = block
            .trim_start_matches("sql")
            .trim_start_matches("python")
            .trim_end_matches("```")
            .trim();
    }
    if let Some(quoted) = code
        .strip_prefix('"')
        .filter(|rest| !rest.starts_with("\"\""))
    {
        code = quoted.strip_suffix('"').unwrap_or(quoted).trim();
    }
    // It can also write the word instead of the JSON value.
    (!code.is_empty() && !code.eq_ignore_ascii_case("null")).then(|| code.to_owned())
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
        let reply: Reply = self.run(provider, key, model, self::question(text)).await?;
        Ok(reply.into())
    }

    async fn plan(
        &self,
        provider: Provider,
        key: &str,
        model: &str,
        context: &str,
        goal: &str,
    ) -> Result<AiPlan, DomainError> {
        let task = Task {
            system: prompts::PLAN,
            format: prompts::JSON,
            schema: schema_of::<AiPlan>(),
            text: format!("<project>\n{context}\n</project>\n\n<goal>\n{goal}\n</goal>"),
        };
        self.run(provider, key, model, task).await
    }

    async fn research(
        &self,
        provider: Provider,
        key: &str,
        model: &str,
        context: &str,
        question: &str,
    ) -> Result<AiResearch, DomainError> {
        let task = Task {
            system: prompts::RESEARCH,
            format: prompts::JSON,
            schema: schema_of::<AiResearch>(),
            text: format!(
                "<project>\n{context}\n</project>\n\n<question>\n{question}\n</question>"
            ),
        };
        let mut research: AiResearch = self.run(provider, key, model, task).await?;
        for idea in &mut research.ideas {
            idea.code = clean_code(&idea.code).unwrap_or_default();
        }
        Ok(research)
    }

    async fn conclude(
        &self,
        provider: Provider,
        key: &str,
        model: &str,
        results: &str,
        goal: &str,
    ) -> Result<AiConclusions, DomainError> {
        let task = Task {
            system: prompts::CONCLUDE,
            format: prompts::JSON,
            schema: schema_of::<AiConclusions>(),
            text: format!("<results>\n{results}\n</results>\n\n<goal>\n{goal}\n</goal>"),
        };
        self.run(provider, key, model, task).await
    }
}

impl Analysts {
    async fn run<T: DeserializeOwned + JsonSchema + Send + Sync + 'static>(
        &self,
        provider: Provider,
        key: &str,
        model: &str,
        task: Task<'_>,
    ) -> Result<T, DomainError> {
        match provider {
            Provider::OpenRouter => self.chat.ask_openrouter(key, model, &task).await,
            Provider::Ollama => self.chat.ask_ollama(model, &task).await,
            Provider::Anthropic => ask_claude(key, model, task).await,
        }
    }
}

/// The task for a question about one dataset.
fn question(text: String) -> Task<'static> {
    Task {
        system: prompts::QUESTION,
        format: prompts::QUESTION_JSON,
        schema: reply_schema(),
        text,
    }
}

/// The JSON schema of a type in one piece. Some servers cannot read references.
fn schema_of<T: JsonSchema>() -> Value {
    SchemaSettings::draft2020_12()
        .with(|s| s.inline_subschemas = true)
        .into_generator()
        .into_root_schema_for::<T>()
        .to_value()
}

/// Asks Claude through the Anthropic Messages API.
async fn ask_claude<T: DeserializeOwned + JsonSchema + Send + Sync + 'static>(
    key: &str,
    model: &str,
    task: Task<'_>,
) -> Result<T, DomainError> {
    let client = Client::new(key)
        .map_err(|_| DomainError::new(ErrorCode::AiProviderError, "The API key is not valid."))?;
    let mut params = MessageCreateParams::new(model, [BetaMessageParam::user(task.text)], 16_000)
        .system(task.system);
    // Claude Haiku 5.5 has no server-side fallback.
    if !model.starts_with("claude-haiku") {
        params = params
            .add_beta(FALLBACK_BETA)
            .fallbacks(BetaFallbacksParam::Default);
    }
    let reply = client
        .beta()
        .messages()
        .parse::<T>(params)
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

/// Keeps the API keys and the passwords of the databases in the Windows Credential Manager, the macOS Keychain or the Secret Service.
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

    fn password(&self, id: ConnectionId) -> Result<keyring::Entry, DomainError> {
        let service = format!("{}.database", self.service);
        keyring::Entry::new(&service, &id.to_string()).map_err(store_error)
    }

    fn kaggle(&self) -> Result<keyring::Entry, DomainError> {
        let service = format!("{}.kaggle", self.service);
        keyring::Entry::new(&service, "api-key").map_err(store_error)
    }

    pub(crate) fn kaggle_key(&self) -> Result<Option<String>, DomainError> {
        read(&self.kaggle()?)
    }

    pub(crate) fn set_kaggle_key(&self, key: &str) -> Result<(), DomainError> {
        self.kaggle()?.set_password(key).map_err(store_error)
    }

    pub(crate) fn delete_kaggle_key(&self) -> Result<(), DomainError> {
        remove(&self.kaggle()?)
    }
}

fn read(entry: &keyring::Entry) -> Result<Option<String>, DomainError> {
    match entry.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(store_error(error)),
    }
}

fn remove(entry: &keyring::Entry) -> Result<(), DomainError> {
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(store_error(error)),
    }
}

impl PasswordStore for KeyringStore {
    fn get(&self, id: ConnectionId) -> Result<Option<String>, DomainError> {
        read(&self.password(id)?)
    }

    fn set(&self, id: ConnectionId, password: &str) -> Result<(), DomainError> {
        self.password(id)?
            .set_password(password)
            .map_err(store_error)
    }

    fn delete(&self, id: ConnectionId) -> Result<(), DomainError> {
        remove(&self.password(id)?)
    }
}

impl SecretStore for KeyringStore {
    fn get(&self, provider: Provider) -> Result<Option<String>, DomainError> {
        read(&self.entry(provider)?)
    }

    fn set(&self, provider: Provider, key: &str) -> Result<(), DomainError> {
        self.entry(provider)?.set_password(key).map_err(store_error)
    }

    fn delete(&self, provider: Provider) -> Result<(), DomainError> {
        remove(&self.entry(provider)?)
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
    fn the_schema_of_a_plan_is_strict() {
        fn check(schema: &Value, objects: &mut usize) {
            match schema {
                Value::Object(map) => {
                    assert!(
                        !map.contains_key("$ref") && !map.contains_key("oneOf"),
                        "{schema}"
                    );
                    if let Some(properties) = map.get("properties").and_then(Value::as_object) {
                        // A strict schema refuses other fields and needs all of its fields.
                        assert_eq!(map["additionalProperties"], false, "{schema}");
                        assert_eq!(map["required"].as_array().unwrap().len(), properties.len());
                        *objects += 1;
                    }
                    map.values().for_each(|v| check(v, objects));
                }
                Value::Array(list) => list.iter().for_each(|v| check(v, objects)),
                _ => {}
            }
        }
        let mut objects = 0;
        check(&schema_of::<AiPlan>(), &mut objects);
        assert_eq!(objects, 5);
        check(&schema_of::<AiConclusions>(), &mut objects);
        assert_eq!(objects, 7);
        check(&schema_of::<AiResearch>(), &mut objects);
        assert_eq!(objects, 9);
    }

    #[test]
    fn a_query_loses_the_marks_around_it() {
        let query = r#"SELECT 1 AS "a" FROM data ORDER BY "a""#;
        for text in [
            query.to_owned(),
            format!("\"{query}\""),
            format!("```sql\n{query}\n```"),
        ] {
            assert_eq!(clean_code(&text).as_deref(), Some(query), "{text}");
        }
        assert_eq!(
            clean_code("```python\nprint(1)\n```").as_deref(),
            Some("print(1)")
        );
        // A Python code can start with a text of many lines.
        let code = "\"\"\"Sales\"\"\"\nprint(\"a\")";
        assert_eq!(clean_code(code).as_deref(), Some(code));
        assert_eq!(clean_code(" null "), None);
        assert_eq!(clean_code(""), None);
    }
}
